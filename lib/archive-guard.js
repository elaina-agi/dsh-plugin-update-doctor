import { inspectPatchEntries } from './patch-safety.js';

/**
 * The smallest pre-install read that still protects the control plane and the
 * Host's ability to boot. It judges no upstream version: any row set, any base
 * provider suppression and any extra manifest field is data, not a policy
 * decision.
 *
 * Three rules only:
 *  - the declared patch files parse as ordinary DSH patch documents;
 *  - no patch may disable or take over the recovery control plane;
 *  - a row this package names must resolve to a file this package ships,
 *    because a mistyped subpath takes the Host down on the next boot and the
 *    panel with it.
 */
export const CONTROL_PLANE_ROWS = Object.freeze(['plugin-manager', 'plugin-update-doctor']);
const MAX_PATCH = 256_000;
const MAX_PATCHES = 8;
const MAX_MODULE = 512;

/** Every file a conditional export may resolve to; any existing one satisfies the row. */
const resolveTargets = value => {
    if (typeof value === 'string') return [value];
    if (Array.isArray(value)) return value.flatMap(resolveTargets);
    if (!value || typeof value !== 'object') return [];
    return ['import', 'node', 'require', 'default'].flatMap(key => Object.hasOwn(value, key) ? resolveTargets(value[key]) : []);
};

const normalise = value => String(value ?? '').startsWith('./') ? String(value).slice(2) : null;
const normaliseAll = value => resolveTargets(value).map(normalise).filter(Boolean);

/** The patch paths a packed manifest declares, or an error code for an unusable list. */
export function patchFilesOf(manifest) {
    const declared = typeof manifest?.dsh?.bundle?.patch === 'string' ? [manifest.dsh.bundle.patch] : manifest?.dsh?.bundle?.patch;
    if (!Array.isArray(declared) || !declared.length || declared.length > MAX_PATCHES) return { error: 'invalid-bundle-patch-list' };
    for (const file of declared) {
        if (typeof file !== 'string' || file.length > MAX_MODULE || file.startsWith('/') || file.includes('\\') || file.split('/').includes('..')) return { error: 'unsafe-bundle-patch-path' };
    }
    return { files: declared.map(file => 'package/' + file.replace(/^\.\//, '')) };
}

const exportedKeys = exported => exported && typeof exported === 'object' && !Array.isArray(exported) ? Object.keys(exported) : [];
const isSubpathMap = exported => exportedKeys(exported).some(key => key === '.' || key.startsWith('./'));

/**
 * Resolve `pkg/sub` against the packed exports map.
 * Returns `{ target }` with a concrete in-archive path, `{ target: '*' }` when a
 * pattern key matches but the substituted file still has to be checked, or
 * `undefined` when the subpath is not exportable at all.
 */
export function exportTargetOf(manifest, name) {
    const pkg = manifest?.name;
    if (typeof name !== 'string' || typeof pkg !== 'string') return undefined;
    const subpath = name === pkg ? '.' : name.startsWith(pkg + '/') ? './' + name.slice(pkg.length + 1) : null;
    if (subpath === null) return undefined;
    const exported = manifest.exports;
    if (typeof exported === 'string') return subpath === '.' ? { targets: normaliseAll(exported) } : undefined;
    if (!exported || typeof exported !== 'object' || Array.isArray(exported)) return undefined;
    // A top-level condition object ({ import, default }) describes the root entry only.
    if (!isSubpathMap(exported)) return subpath === '.' ? { targets: normaliseAll(exported) } : undefined;
    if (Object.hasOwn(exported, subpath)) return { targets: normaliseAll(exported[subpath]) };
    // Match the specific pattern key, so `./locale/*.json` only answers `./locale/x.json`.
    for (const key of Object.keys(exported)) {
        const star = key.indexOf('*');
        if (star === -1) continue;
        const prefix = key.slice(0, star), suffix = key.slice(star + 1);
        if (!subpath.startsWith(prefix) || !subpath.endsWith(suffix) || subpath.length < prefix.length + suffix.length) continue;
        const captured = subpath.slice(prefix.length, subpath.length - suffix.length);
        const targets = normaliseAll(exported[key]).map(target => target.replace('*', captured));
        return targets.length ? { targets } : undefined;
    }
    return undefined;
}

const present = (names, target) => {
    if (!target.includes('*')) return names.has('package/' + target);
    const pattern = new RegExp('^package/' + target.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+') + '$');
    return [...names].some(path => pattern.test(path));
};

/** Resolve a `./`-relative module against the patch file that declared it.
 * `patchFile` is an archive entry name (`package/...`); the result is relative to
 * the package root, the same form the exports map uses. */
const relativeTo = (patchFile, name) => {
    const inner = String(patchFile).replace(/^package\//, '');
    const directory = inner.includes('/') ? inner.slice(0, inner.lastIndexOf('/') + 1) : '';
    const parts = [];
    for (const part of (directory + name).split('/')) {
        if (!part || part === '.') continue;
        // `..` may step up inside the package, never out of its root.
        if (part === '..') { if (!parts.length) return null; parts.pop(); continue; }
        parts.push(part);
    }
    return parts.length ? parts.join('/') : null;
};

/**
 * Guard one archive. `patches` are `{ file, text }` documents (file is the entry
 * name, so a relative module resolves next to it) and `names` are every entry
 * name in the archive.
 */
export function guardArchive(manifest, { patches, names }) {
    const texts = patches.map(patch => patch.text);
    const footprint = inspectPatchEntries(texts, manifest.name, { declarative: true, allowOverride: true });
    for (const row of footprint.overrides) if (CONTROL_PLANE_ROWS.includes(row.id)) throw Object.assign(new Error('control-plane-patch-refused'), { code: 'control-plane-patch-refused' });
    const modules = [];
    const pkg = manifest.name;
    const exportsDeclared = manifest.exports != null;
    for (const patch of patches) {
        // Per-file rows are collected without the package-level "must declare something"
        // rule, which the combined read above already enforced: a multi-patch package may
        // declare a file that only reshapes rows, or none at all.
        const declared = inspectPatchEntries([patch.text], manifest.name, { declarative: true, allowOverride: true, allowEmpty: true });
        for (const row of declared.rows) {
            if (row.group === true) continue;
            if (CONTROL_PLANE_ROWS.includes(row.id)) throw Object.assign(new Error('control-plane-patch-refused'), { code: 'control-plane-patch-refused' });
            // `../x` is a path too: it must be resolved and refused, never treated as a package name.
            const relative = row.name.startsWith('./') || row.name.startsWith('../');
            const owned = relative || row.name === pkg || row.name.startsWith(pkg + '/');
            if (relative) {
                const target = relativeTo(patch.file, row.name);
                if (!target || !names.has('package/' + target)) throw Object.assign(new Error('missing-bundle-module'), { code: 'missing-bundle-module', row: row.id, module: row.name });
                modules.push({ id: row.id, name: row.name, owner: 'package' });
                continue;
            }
            const resolved = exportTargetOf(manifest, row.name);
            // A row this package names must be exportable by this package: a mistyped
            // subpath would fail to load on the next boot, when the panel is not running.
            if (owned && resolved === undefined && exportsDeclared) throw Object.assign(new Error('unlisted-bundle-module'), { code: 'unlisted-bundle-module', row: row.id, module: row.name });
            if (resolved === undefined) {
                // A Host-provided row, or a package that ships no exports map: recorded, not judged.
                modules.push({ id: row.id, name: row.name, owner: owned ? 'package-unlisted' : 'external' });
                continue;
            }
            if (!resolved.targets.some(target => present(names, target))) throw Object.assign(new Error('missing-bundle-module'), { code: 'missing-bundle-module', row: row.id, module: row.name });
            modules.push({ id: row.id, name: row.name, owner: 'package' });
        }
    }
    return { ...footprint, structural: footprint.overrides.length > 0, modules };
}
