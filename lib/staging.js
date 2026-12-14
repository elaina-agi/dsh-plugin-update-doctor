import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, lstat, realpath } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { archiveEntries } from './tar.js';
import { guardArchive, patchFilesOf } from './archive-guard.js';
import { PUBLIC_REGISTRY, approvedPublicRegistry, registryOrigin, archiveKey, archivePath } from './source.js';
import { boundedFile } from './file-read.js';
import { fetchRegistryMetadata, fetchRegistryArchive } from './registry-download.js';
import { retryingFetch } from './fetch-retry.js';
import { boundedStreamBody, sameResolvedPath } from './fs-safe.js';
import { parseTarGzip } from './tar.js';

const MAX_ARCHIVE = 64 * 1024 * 1024;
const MAX_CONTENT = 256 * 1024 * 1024;
const MAX_PATCH = 256_000;
const abortSignal = signal => signal ? AbortSignal.any([signal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000);
const activeIncompatibility = (check, manifest) => {
    const issue = check(manifest);
    return issue && issue.exempted !== true ? issue : undefined;
};
const incompatibleArchiveError = (name, version, issue) => {
    const error = new Error('staged-version-incompatible');
    error.code = 'staged-version-incompatible';
    const requirements = issue?.requirements && typeof issue.requirements === 'object'
        ? Object.fromEntries(Object.entries(issue.requirements).filter(([key, value]) => typeof key === 'string' && typeof value === 'string'))
        : null;
    error.incompatible = {
        name: typeof name === 'string' ? name : (typeof issue?.name === 'string' ? issue.name : null),
        version: typeof version === 'string' ? version : (typeof issue?.version === 'string' ? issue.version : null),
        runtimeVersion: typeof issue?.runtimeVersion === 'string' ? issue.runtimeVersion : null,
        requirements: requirements && Object.keys(requirements).length ? requirements : null,
    };
    return error;
};

/**
 * Stage public registry bytes before touching the installed version. Never executes
 * staged code. Every package follows one path: identity, integrity, archive hygiene
 * and the minimal guard. Nothing here depends on which package or version it is.
 */
export class RegistryStager {
    constructor(root, { fetcher = fetch, registry = 'https://registry.npmjs.org', compatibility = () => undefined, parseCache = null } = {}) {
        this.root = root; this.fetcher = retryingFetch(fetcher); this.parseCache = parseCache; this.registry = registry;
        this.compatibility = compatibility; this.inspections = new Map();
    }
    async listVersions(name, current, signal, { origin = PUBLIC_REGISTRY } = {}) {
        if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(name)) throw new Error('invalid-registry-package');
        if (registryOrigin(this.registry) !== PUBLIC_REGISTRY) throw new Error('registry-origin-unsupported');
        const targetOrigin = registryOrigin(origin);
        if (!approvedPublicRegistry(targetOrigin)) throw new Error('registry-origin-unsupported');
        const parts = value => /^\d+\.\d+\.\d+$/.test(value ?? '') ? value.split('.').map(Number) : [];
        const currentParts = parts(current);
        if (currentParts.length !== 3 || !currentParts.every(Number.isSafeInteger)) throw new Error('invalid-installed-version');
        signal?.throwIfAborted();
        const response = await this.fetcher(new URL(encodeURIComponent(name), targetOrigin + '/'), {
            signal: abortSignal(signal), redirect: 'error', credentials: 'omit', headers: { accept: 'application/json' },
        });
        if (!response.ok) throw new Error('registry-versions-unavailable');
        const data = JSON.parse((await boundedBody(response, 10 * 1024 * 1024)).toString('utf8'));
        if (!data || data.name !== name || !data.versions || typeof data.versions !== 'object' || Array.isArray(data.versions)
            || !Object.hasOwn(data.versions,current)) throw new Error('registry-versions-invalid');
        const compare = (a,b) => { const aa=parts(a),bb=parts(b); for(let i=0;i<3;i++) if(aa[i]!==bb[i]) return aa[i]-bb[i]; return 0; };
        const newer = [];
        for (const [version, manifest] of Object.entries(data.versions)) {
            const numbers = parts(version);
            if (!numbers.length) continue;
            if (!numbers.every(Number.isSafeInteger) || !manifest || typeof manifest !== 'object' || Array.isArray(manifest)
                || manifest.name !== name || manifest.version !== version) throw new Error('registry-version-identity-invalid');
            if (compare(version,current) > 0) newer.push(manifest);
        }
        newer.sort((a,b)=>compare(b.version,a.version));
        const versions = newer.slice(0,20).map(manifest => {
            const patch = manifest.dsh?.bundle?.patch;
            const bundle = typeof patch === 'string' && !!patch || Array.isArray(patch) && patch.length > 0 && patch.every(value => typeof value === 'string' && !!value);
            return { version:manifest.version, bundle, prerelease:false, deprecated:manifest.deprecated,
                incompatible:activeIncompatibility(this.compatibility, manifest), metadataIncomplete: !bundle };
        });
        // Missing custom metadata cannot turn a visible newer version into "up to date".
        return { status:'listed', installed:current, versions, omitted:newer.length-versions.length, registry:targetOrigin };
    }
    async stage(name, version, { signal, origin = PUBLIC_REGISTRY, inspectOnly = false, allowIncompatible = false } = {}) {
        if (!approvedPublicRegistry(origin) || registryOrigin(this.registry) !== PUBLIC_REGISTRY) throw new Error('registry-origin-unsupported');
        if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(name) || !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?$/.test(version)) throw new Error('invalid-staging-target');
        const url = new URL(encodeURIComponent(name) + '/' + encodeURIComponent(version), this.registry.endsWith('/') ? this.registry : this.registry + '/');
        if (url.protocol !== 'https:') throw new Error('insecure-registry');
        const metadata = await fetchRegistryMetadata(this.fetcher, url, { signal: abortSignal(signal) });
        if (!metadata.ok) throw new Error('registry-metadata-unavailable');
        const text = await boundedBody(metadata, 2 * 1024 * 1024);
        const manifest = JSON.parse(text.toString('utf8'));
        if (manifest.name !== name || manifest.version !== version || !manifest.dsh?.bundle?.patch) throw new Error('unexpected-staged-package');
        const tarball = new URL(manifest.dist?.tarball ?? '');
        // Only same-registry HTTPS resources; do not forward cookies or discover private URLs.
        if (tarball.protocol !== 'https:' || tarball.origin !== url.origin || tarball.username || tarball.password || tarball.search || tarball.hash
            || tarball.pathname!==`/${name}/-/${name.split('/').at(-1)}-${version}.tgz`) throw new Error('untrusted-tarball-origin');
        const fetched = await fetchRegistryArchive(this.fetcher, tarball, { signal: abortSignal(signal) }, { name, version });
        if (!fetched.ok) throw new Error('archive-unavailable');
        const bytes = await boundedBody(fetched, MAX_ARCHIVE);
        verifyIntegrity(bytes, manifest.dist.integrity);
        const originalSha256 = createHash('sha256').update(bytes).digest('hex');
        const contents = readPackedContents(bytes, this.parseCache);
        const packed = contents.manifest;
        const incompatible = activeIncompatibility(this.compatibility, packed);
        if (incompatible && !allowIncompatible) throw incompatibleArchiveError(name, version, incompatible);
        if (packed.dsh.bundle.platforms && !packed.dsh.bundle.platforms.includes(process.platform)) throw new Error('staged-platform-unsupported');
        const declared = patchFilesOf(packed);
        if (declared.error) throw new Error(declared.error);
        const patches = declared.files.map(file => {
            const value = contents.files.get(file);
            if (!value) throw new Error('bundle-patch-missing');
            return { file, text: value.toString('utf8') };
        });
        const footprint = guardArchive(packed, { patches, names: contents.paths });
        if (packed.name !== name || packed.version !== version || !packed.dsh?.bundle?.patch) throw new Error('archive-manifest-mismatch');
        if (inspectOnly) return { name, version, manifest: packed, originalSha256, sha256: originalSha256, integrity: manifest.dist.integrity,
            rows: footprint.rows, overrides: footprint.overrides, structural: footprint.structural, modules: footprint.modules,
            ...(incompatible ? { incompatible } : {}),
            origin: PUBLIC_REGISTRY, queryRegistry: registryOrigin(origin), sourceBytes: bytes, runtimeGeneration: null };
        const directory = join(this.root, randomUUID()); await mkdir(directory, { recursive: true, mode: 0o700 });
        const sourceArchivePath = join(directory, 'source-package.tgz'); await writeFile(sourceArchivePath, bytes, { mode: 0o600 });
        const archivePath = join(directory, 'package.tgz'); await writeFile(archivePath, bytes, { mode: 0o600 });
        return { name, version, origin: PUBLIC_REGISTRY, queryRegistry: registryOrigin(origin), archivePath, sourceArchivePath,
            manifest: packed, rows: footprint.rows, overrides: footprint.overrides, structural: footprint.structural, modules: footprint.modules,
            ...(incompatible ? { incompatible } : {}),
            runtimeGeneration: null, originalSha256, sha256: createHash('sha256').update(bytes).digest('hex'),
            integrity: manifest.dist.integrity, size: bytes.length };
    }
    /** Immutable public bytes: reuse a verified read-only inspection for a short window. */
    /** A cached inspection stays valid only while the published integrity is unchanged. */
    async inspectionStillCurrent(name, version, origin, integrity, signal) {
        try {
            const base = origin.endsWith('/') ? origin : origin + '/';
            const response = await fetchRegistryMetadata(this.fetcher, new URL(encodeURIComponent(name) + '/' + encodeURIComponent(version), base), { signal: abortSignal(signal) });
            if (!response?.ok) return false;
            const manifest = JSON.parse((await boundedBody(response, 2 * 1024 * 1024)).toString('utf8'));
            return manifest?.name === name && manifest?.version === version && manifest?.dist?.integrity === integrity;
        } catch { return false; }
    }
    cachedInspection(key) {
        const hit = this.inspections.get(key);
        if (!hit) return null;
        if (Date.now() - hit.at > 10 * 60_000) { this.inspections.delete(key); return null; }
        return { ...hit.value };
    }
    rememberInspection(key, value) {
        if (this.inspections.size >= 6) this.inspections.delete(this.inspections.keys().next().value);
        this.inspections.set(key, { at: Date.now(), value });
        return value;
    }
    /** Fully inspect an original archive without writing stage files or installing it. */
    async inspectPackage(name, version, { signal, origin = PUBLIC_REGISTRY, allowIncompatible = false } = {}) {
        const key = (allowIncompatible ? 'incompat|' : '') + registryOrigin(origin) + '|' + name + '|' + version;
        const cached = this.cachedInspection(key);
        if (cached && await this.inspectionStillCurrent(name, version, origin, cached.integrity, signal)) return cached;
        const inspected = await this.stage(name, version, { signal, origin, inspectOnly: true, allowIncompatible });
        return this.rememberInspection(key, { ...inspected, status: 'passed',
            source: 'canonical-public-archive-and-declared-structure', runtimeInstallationTested: false });
    }
    async verifyInstalledArchive(reference, packageDirectory) {
        const staged = await this.reopen(reference), bytes = await boundedFile(staged.archivePath, MAX_CONTENT), entries = archiveEntries(bytes);
        const rootInfo = await lstat(packageDirectory); if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw Error('installed-original-unverified');
        const root = await realpath(packageDirectory);
        for (const entry of entries) {
            let path = root;
            for (const part of entry.name.slice(8).split('/')) { path = join(path, part); const info = await lstat(path); if (info.isSymbolicLink() || !info.isDirectory() && !info.isFile()) throw Error('installed-generation-unverified'); }
            if (!(await boundedFile(path, MAX_CONTENT)).equals(entry.bytes)) throw Error('installed-generation-unverified');
        }
        return { verified: true, files: entries.length };
    }
    async verifyInstalledOriginal(staged, packageDirectory) {
        const rootInfo = await lstat(packageDirectory);
        if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('installed-original-unverified');
        const root = await realpath(packageDirectory);
        const original = staged.sourceBytes ?? await boundedFile(staged.sourceArchivePath, MAX_ARCHIVE);
        if (!Buffer.isBuffer(original) || createHash('sha256').update(original).digest('hex') !== staged.originalSha256) throw Error('verified-source-archive-changed');
        verifyIntegrity(original, staged.integrity);
        const entries = archiveEntries(original);
        let vendored = 0;
        for (const entry of entries) {
            const relative = entry.name.slice('package/'.length);
            // The package manager owns a vendored subtree: it may relocate or deduplicate it,
            // so those entries are recorded instead of compared byte for byte.
            if (relative.split('/').includes('node_modules')) { vendored += 1; continue; }
            const parts = relative.split('/');
            let path = root;
            try {
                for (const part of parts) {
                    path = join(path, part); const info = await lstat(path);
                    if (info.isSymbolicLink() || !info.isFile() && !info.isDirectory()) throw new Error('installed-original-unverified');
                }
                const bytes = await boundedFile(path, MAX_CONTENT);
                if (!bytes.equals(entry.bytes)) throw new Error('installed-original-unverified');
            } catch (error) {
                // Keep the first offending relative path so the panel can explain a mismatch
                // without exposing the profile directory.
                if (error?.code === 'ENOENT' || /installed-original-unverified/.test(String(error?.message))) {
                    throw Object.assign(new Error('installed-original-unverified'), {
                        path: relative.slice(0, 160),
                        kind: error?.code === 'ENOENT' ? 'missing' : 'differs',
                    });
                }
                throw error;
            }
        }
        staged.vendoredEntries = vendored;
    }
    reference(staged) {
        const key = archiveKey(this.root, staged.archivePath);
        if (!key || staged.origin !== PUBLIC_REGISTRY) throw new Error('source-identity-unverified');
        return { name: staged.name, version: staged.version, origin: PUBLIC_REGISTRY, archiveKey: key,
            sha256: staged.sha256, originalSha256: staged.originalSha256, integrity: staged.integrity,
            manifest: staged.manifest, rows: staged.rows, overrides: staged.overrides ?? [],
            structural: staged.structural === true, runtimeGeneration: null };
    }
    async reopen(reference, { allowIncompatible = false } = {}) {
        if (reference.origin !== PUBLIC_REGISTRY) throw new Error('registry-origin-unsupported');
        if (reference.runtimeGeneration) throw new Error('legacy-generation-reference-unsupported');
        const path = archivePath(this.root, reference.archiveKey);
        const staged = { ...reference, archivePath: path, sourceArchivePath: join(dirname(path), 'source-package.tgz') };
        await this.verify(staged);
        const sourceInfo = await lstat(staged.sourceArchivePath);
        if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink() || sourceInfo.size > MAX_ARCHIVE) throw new Error('verified-source-archive-untrusted');
        const source = await boundedFile(staged.sourceArchivePath, MAX_ARCHIVE);
        verifyIntegrity(source, reference.integrity);
        if (createHash('sha256').update(source).digest('hex') !== reference.originalSha256) throw new Error('verified-source-archive-changed');
        const contents = readPackedContents(source, this.parseCache);
        const manifest = contents.manifest;
        const declared = patchFilesOf(manifest);
        if (declared.error) throw new Error(declared.error);
        const patches = declared.files.map(file => {
            const entry = contents.files.get(file);
            if (!entry) throw new Error('bundle-patch-missing');
            return { file, text: entry.toString('utf8') };
        });
        const footprint = guardArchive(manifest, { patches, names: contents.paths });
        if (JSON.stringify(manifest) !== JSON.stringify(reference.manifest)
            || JSON.stringify(footprint.rows) !== JSON.stringify(reference.rows)
            || JSON.stringify(footprint.overrides) !== JSON.stringify(reference.overrides)) throw new Error('identity-metadata-changed');
        const incompatible = activeIncompatibility(this.compatibility, manifest);
        if (!allowIncompatible && incompatible) throw incompatibleArchiveError(reference.name, reference.version, incompatible);
        if (manifest.name !== reference.name || manifest.version !== reference.version) throw new Error('archive-manifest-mismatch');
        const install = await boundedFile(staged.archivePath, MAX_CONTENT);
        if (!source.equals(install)) throw new Error('source-identity-unverified');
        return staged;
    }
    async verify(staged) {
        const key = archiveKey(this.root, staged.archivePath);
        if (!key) throw new Error('untrusted-archive-reference');
        const root = resolve(this.root), directory = dirname(resolve(staged.archivePath));
        for (const path of [root, directory, resolve(staged.archivePath)]) {
            const info = await lstat(path);
            if (info.isSymbolicLink() || (path === resolve(staged.archivePath) ? !info.isFile() || info.size > MAX_CONTENT : !info.isDirectory())) throw new Error('staged-package-untrusted');
            if (!sameResolvedPath(await realpath(path), path)) throw new Error('staged-package-untrusted');
        }
        const bytes = await boundedFile(staged.archivePath, MAX_CONTENT);
        if (createHash('sha256').update(bytes).digest('hex') !== staged.sha256) throw new Error('staged-package-changed');
    }
}
async function boundedBody(response, maximum) {
    return boundedStreamBody(response, maximum, { limitError: 'download-size-limit', emptyError: 'empty-response' });
}
function verifyIntegrity(bytes, integrity) {
    if (typeof integrity !== 'string') throw new Error('integrity-missing');
    const hashes = integrity.split(/\s+/).filter(value => value.startsWith('sha512-'));
    const expected = createHash('sha512').update(bytes).digest('base64');
    if (!hashes.some(value => value.slice(7).split('?')[0] === expected)) throw new Error('integrity-mismatch');
}
export function readPackedManifest(compressed) { return readPackedContents(compressed).manifest; }
export function readPackedContents(compressed, cache = null) {
    if (cache) return cache.memo('packed', compressed, () => readPackedContents(compressed));
    const files = new Map();
    const paths = new Set();
    let found;
    const entries = parseTarGzip(compressed, {
        maxContent: MAX_CONTENT,
        maxFile: MAX_CONTENT,
        maxEntries: 50_000,
        maxFiles: 50_000,
        allowPrefix: false,
        allowPaxHeaders: true,
        rejectLinksCode: 'archive-links-unsupported',
        rejectExtendedCode: 'extended-archive-entry-unsupported',
        validateEntry({ name, isDirectory, size, type }) {
            if (name.startsWith('/') || name.split('/').includes('..') || name.includes('\\')) throw new Error('unsafe-archive-path');
            if (paths.has(name)) throw new Error('duplicate-archive-path');
            paths.add(name);
            if (!isDirectory && (name.endsWith('.yml') || name.endsWith('.yaml') || name === 'package/package.json')) {
                if (size > MAX_PATCH) throw new Error('archive-config-size-limit');
            }
            if (name === 'package/package.json' && (found || size > MAX_PATCH || ![0, 48].includes(type))) {
                throw new Error('invalid-packed-manifest');
            }
        },
        keepFile({ name }) {
            return name.endsWith('.yml') || name.endsWith('.yaml') || name === 'package/package.json';
        },
    });
    for (const entry of entries) {
        files.set(entry.name, entry.bytes);
        if (entry.name === 'package/package.json') {
            if (found) throw new Error('invalid-packed-manifest');
            found = JSON.parse(entry.bytes.toString('utf8'));
        }
    }
    if (!found) throw new Error('packed-manifest-missing');
    return { manifest: found, files, paths };
}
