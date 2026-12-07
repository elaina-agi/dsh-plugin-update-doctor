import { createHash } from 'node:crypto';
import { packTarGzip, parseTarGzip } from './tar.js';

const MAX_CONTENT = 128 * 1024 * 1024;
const UNREWRITTEN_EXPORT = /^\.\/(?:package\.json|icon(?:\.svg)?|locale(?:\/.*)?)$/;

/**
 * Strict ordinary-file TAR reader; never extracts or executes files.
 * `cache` reuses the parse of identical content inside one process; the caller's
 * own hash check still decides which bytes are being read.
 */
export function archiveEntries(compressed, cache = null) {
    if (cache) return cache.memo('tar', compressed, () => archiveEntries(compressed));
    const seen = new Set();
    return parseTarGzip(compressed, {
        maxContent: MAX_CONTENT,
        maxFile: MAX_CONTENT,
        maxEntries: 2000,
        maxFiles: 2000,
        allowPrefix: true,
        allowPaxHeaders: true,
        validateEntry({ name }) {
            const parts = name.split('/');
            const invalidPart = parts.some((part, index) => part === '..' || part === '.' || (!part && index !== parts.length - 1));
            if (!name.startsWith('package/') || name.includes('\\') || name.startsWith('/') || invalidPart || seen.has(name)) {
                throw new Error('unsafe-or-duplicate-archive-path');
            }
            seen.add(name);
        },
    });
}

function pack(entries) {
    return packTarGzip(entries, { pathTooLongCode: 'generation-path-too-long' });
}

function rewriteExportTargets(value, generationPrefix) {
    if (typeof value === 'string' && value.startsWith('./')) {
        return './' + generationPrefix + '/' + value.slice(2);
    }
    if (Array.isArray(value)) return value.map(item => rewriteExportTargets(item, generationPrefix));
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewriteExportTargets(item, generationPrefix)]));
    }
    return value;
}

/** Use a fresh module path without editing any original JS or asset byte. */
export function generationArchive(original, { legacyOriginal, retainedOriginal = [] } = {}) {
    const entries = archiveEntries(original);
    const identity = createHash('sha256').update(original).digest('hex');
    const generation = 'g/' + identity.slice(0, 12);
    const metadata = entries.find(entry => entry.name === 'package/package.json');
    if (!metadata) throw new Error('packed-manifest-missing');
    const manifest = JSON.parse(metadata.bytes.toString('utf8'));
    if (manifest.name !== 'dsh-plugin-wsl-env') throw new Error('generation-package-not-admitted');

    const rewrite = value => rewriteExportTargets(value, generation);
    const exports = Object.fromEntries(
        Object.entries(manifest.exports ?? {}).map(([key, value]) => [key, UNREWRITTEN_EXPORT.test(key) ? value : rewrite(value)]),
    );
    const aliases = new Map();
    for (const [key, value] of Object.entries(manifest.exports ?? {})) {
        if (UNREWRITTEN_EXPORT.test(key)) continue;
        const alias = './_g/' + identity.slice(0, 12) + '/' + (key === '.' ? 'root' : key.slice(2));
        exports[alias] = rewrite(value);
        // Preserve the bare no-op Host anchor so DSH discovers the package's Client bundle.
        if (key !== '.') aliases.set(manifest.name + key.slice(1), manifest.name + alias.slice(1));
    }

    const patchFiles = typeof manifest.dsh?.bundle?.patch === 'string'
        ? [manifest.dsh.bundle.patch]
        : manifest.dsh?.bundle?.patch;
    if (!Array.isArray(patchFiles) || patchFiles.length > 8) throw new Error('invalid-generation-patches');

    const changedPatches = new Map();
    for (const file of patchFiles) {
        if (typeof file !== 'string' || file.split('/').includes('..')) throw new Error('unsafe-generation-patch');
        const entry = entries.find(item => item.name === 'package/' + file.replace(/^\.\//, ''));
        if (!entry) throw new Error('bundle-patch-missing');
        const text = entry.bytes.toString('utf8').replace(
            /(\bname:\s*)(['"]?)([^\s'"#,}\]]+)\2/g,
            (whole, before, quote, value) => (aliases.has(value) ? before + quote + aliases.get(value) + quote : whole),
        );
        changedPatches.set(entry.name, Buffer.from(text));
    }

    for (const retained of retainedOriginal) {
        const retainedEntries = archiveEntries(retained);
        const retainedManifestEntry = retainedEntries.find(entry => entry.name === 'package/package.json');
        if (!retainedManifestEntry) throw new Error('packed-manifest-missing');
        const retainedManifest = JSON.parse(retainedManifestEntry.bytes.toString('utf8'));
        if (retainedManifest.name !== manifest.name) throw new Error('foreign-retained-generation');
        const retainedId = createHash('sha256').update(retained).digest('hex').slice(0, 12);
        for (const [key, value] of Object.entries(retainedManifest.exports ?? {})) {
            if (UNREWRITTEN_EXPORT.test(key)) continue;
            const alias = './_g/' + retainedId + '/' + (key === '.' ? 'root' : key.slice(2));
            if (!Object.hasOwn(exports, alias)) exports[alias] = rewriteExportTargets(value, 'g/' + retainedId);
        }
    }

    const next = { ...manifest, exports, main: rewrite(manifest.main), types: rewrite(manifest.types) };
    const copied = entries.map(entry => ({ ...entry, name: 'package/' + generation + '/' + entry.name.slice(8) }));
    const legacy = legacyOriginal ? archiveEntries(legacyOriginal) : entries;
    const legacyMap = new Map(legacy.map(entry => [entry.name, entry]));
    const output = entries.map(entry => (
        entry.name === 'package/package.json'
            ? { ...entry, bytes: Buffer.from(JSON.stringify(next, null, 2)) }
            : changedPatches.has(entry.name)
                ? { ...entry, bytes: changedPatches.get(entry.name) }
                : legacyMap.get(entry.name) ?? entry
    )).concat(copied);

    // Preserve root paths used by already-cached old modules and immutable resources
    // from earlier generations. Metadata/patch describe the new declaration only.
    const outputNames = new Set(output.map(entry => entry.name));
    for (const entry of legacy) {
        if (!outputNames.has(entry.name)) {
            output.push(entry);
            outputNames.add(entry.name);
        }
    }
    for (const retained of retainedOriginal) {
        const retainedId = createHash('sha256').update(retained).digest('hex').slice(0, 12);
        for (const entry of archiveEntries(retained)) {
            const name = 'package/g/' + retainedId + '/' + entry.name.slice(8);
            if (!outputNames.has(name)) {
                output.push({ ...entry, name });
                outputNames.add(name);
            }
        }
    }

    const preserved = entries
        .filter(entry => entry.name !== 'package/package.json' && !changedPatches.has(entry.name))
        .every(entry => copied.find(item => item.name === 'package/' + generation + '/' + entry.name.slice(8))?.bytes.equals(entry.bytes));
    if (!preserved) throw new Error('generation-runtime-content-changed');

    return {
        bytes: pack(output),
        manifest: next,
        generation,
        originalSha256: identity,
        moduleAliases: [...aliases.entries()],
        changedPatchFiles: [...changedPatches.keys()],
        preservedOriginalRuntimeBytes: preserved,
        legacyRootResourcesPreserved: !!legacyOriginal,
    };
}
