import { dirname, isAbsolute, join, resolve } from 'node:path';
import { lstat, realpath } from 'node:fs/promises';
import { PUBLIC_REGISTRY, registryOrigin } from './source.js';
import { canInspectIsolatedPair } from './dependency-generation-policy.js';
import { sameResolvedPath } from './fs-safe.js';

const COLD_REASONS = new Set([
    'dependency-runtime-reload-unverified',
    'union-entry-contract', 'union-export-route', 'union-client-contract', 'union-host-row-contract', 'union-retention-limit',
]);
const PROFILE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const SHA = /^[a-f0-9]{64}$/;
const lifecycle = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare'];

// The Windows Desktop carrier is a .cmd file. Refuse paths containing expansion or
// command metacharacters instead of trying to quote through two Windows shells.
const safePath = value => typeof value === 'string' && value.length <= 768 && isAbsolute(value)
    && !/[\x00-\x1f\x7f\u2018-\u201f\u2028\u2029%!'"`^&|<>()[\]$]/.test(value);

export async function desktopManualUpdateContext(profile, resolveProfileDir) {
    if (process.platform !== 'win32' || profile.name !== 'desktop' || !process.versions.electron
        || !safePath(process.execPath) || !safePath(profile.home) || !safePath(profile.dir)) return null;
    const cli = join(dirname(process.execPath), 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd');
    try {
        const info = await lstat(cli);
        if (!safePath(cli) || !info.isFile() || info.isSymbolicLink()
            || !sameResolvedPath(await realpath(resolveProfileDir(profile.name, profile.home)), await realpath(profile.dir))
            || !sameResolvedPath(await realpath(join(profile.home, 'profiles', profile.name)), await realpath(profile.dir))) return null;
        return { cli, home: profile.home, name: profile.name };
    } catch { return null; }
}

/** Only established hot-route restrictions can offer a separate manual check.
 * This never authorizes a mutation or converts a failed integrity check into an offer. */
export function manualCandidate(item, bundle, known, context) {
    if (!context || !bundle?.installed || !bundle.removable || bundle.readOnlyReason || bundle.error || bundle.official
        || bundle.availability !== 'profile' || item?.canUpdate !== false || item?.updateStatus !== 'blocked'
        || item?.versionStatus !== 'available' || registryOrigin(item.registry) !== PUBLIC_REGISTRY
        || !canInspectIsolatedPair(bundle.name, bundle.version, item.latestVersion)
        || !Array.isArray(item.reasons) || item.reasons.length === 0 || !item.reasons.every(reason => COLD_REASONS.has(reason))) return null;
    const source = bundle.update === 'registry' ? 'registry' : known?.runtimeGeneration?.kind === 'union-dependency' ? 'derived-archive' : null;
    return source ? { status: 'candidate', from: bundle.version, to: item.latestVersion, source } : null;
}

export function archiveIsOriginal(archive, name, version) {
    return archive?.name === name && archive.version === version && archive.manifest?.name === name && archive.manifest?.version === version
        && archive.origin === PUBLIC_REGISTRY && !archive.runtimeGeneration && SHA.test(archive.sha256 ?? '')
        && archive.sha256 === archive.originalSha256 && Buffer.isBuffer(archive.sourceBytes);
}

export function manualArchiveSupported(archive) {
    const m = archive?.manifest;
    if (!m || m.gypfile || m.pnpm || m.workspaces || m.overrides || m.resolutions
        || lifecycle.some(key => m.scripts?.[key])) return false;
    return ['dependencies', 'optionalDependencies'].every(field => Object.values(m[field] ?? {}).every(range =>
        typeof range === 'string' && range.length <= 256 && /^[\d\s.*xX~^<>=|+-]+$/.test(range)));
}

/** Produces literal instructions only. This module has no shell or Host mutation API. */
export function manualCommands(context, name, from, to, rollbackArchive) {
    if (!PROFILE.test(context?.name ?? '') || !safePath(context?.cli) || !safePath(context?.home)
        || !canInspectIsolatedPair(name, from, to) || name.includes('..')
        || (rollbackArchive !== undefined && (!safePath(rollbackArchive?.path) || !SHA.test(rollbackArchive.sha256 ?? '')))) return null;
    const command = spec => `& '${context.cli}' plugin --profile '${context.name}' add '${spec}' --save-exact --registry=${PUBLIC_REGISTRY} --ignore-scripts`;
    const rollback = rollbackArchive
        ? `if ((Get-FileHash -LiteralPath '${rollbackArchive.path}' -Algorithm SHA256 -ErrorAction Stop).Hash -eq '${rollbackArchive.sha256}') { ${command(rollbackArchive.path)} } else { throw 'Rollback archive SHA-256 mismatch' }`
        : command(`${name}@${from}`);
    return { setup: `$env:DSH_HOME = '${context.home}'`, install: command(`${name}@${to}`), rollback };
}

/** Never present a path returned by a verifier outside the archive actually in use. */
export function sameLocalSource(source, expectedPath) {
    return source?.startsWith('file:') === true && safePath(expectedPath) && isAbsolute(source.slice(5))
        && sameResolvedPath(source.slice(5), expectedPath);
}
