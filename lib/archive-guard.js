import { inspectPatchEntries } from './patch-safety.js';

/**
 * The smallest pre-install read that still protects the control plane and the
 * Host's ability to boot. It judges no upstream version: any row set, any base
 * provider suppression and any extra manifest field is data, not a policy
 * decision.
 *
 * Three rules only:
 *  - the declared patch files parse as ordinary DSH patch documents;
 *  - a structural patch (one that overrides existing rows) may not touch the
 *    recovery control plane, so a broken update can still be undone from here;
 *  - a row named by this package must resolve to a file this package ships,
 *    because a mistyped subpath takes the Host down on the next boot and the
 *    panel with it.
 */
export const CONTROL_PLANE_ROWS = Object.freeze(['plugin-manager', 'plugin-update-doctor']);
const MAX_PATCH = 256_000;
const MAX_PATCHES = 8;
const MAX_MODULE = 512;

const resolveTarget = value => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) { for (const item of value) { const target = resolveTarget(item); if (target) return target; } return null; }
    if (!value || typeof value !== 'object') return null;
    for (const key of ['default', 'import', 'node', 'require']) if (Object.hasOwn(value, key)) { const target = resolveTarget(value[key]); if (target) return target; }
    return null;
};

const normalise = value => {
    const text = String(value ?? '');
    return text.startsWith('./') ? text.slice(2) : null;
};

/** The patch paths a packed manifest declares, or an error code for an unusable list. */
export function patchFilesOf(manifest) {
    const declared = typeof manifest?.dsh?.bundle?.patch === 'string' ? [manifest.dsh.bundle.patch] : manifest?.dsh?.bundle?.patch;
    if (!Array.isArray(declared) || !declared.length || declared.length > MAX_PATCHES) return { error: 'invalid-bundle-patch-list' };
    for (const file of declared) {
        if (typeof file !== 'string' || file.length > MAX_MODULE || file.startsWith('/') || file.includes('\\') || file.split('/').includes('..')) return { error: 'unsafe-bundle-patch-path' };
    }
    return { files: declared.map(file => 'package/' + file.replace(/^\.\//, '')) };
}

/** Resolve `pkg/sub` against the packed exports map; `undefined` when it is not exportable. */
export function exportTargetOf(manifest, name) {
    const pkg = manifest?.name;
    if (typeof name !== 'string' || typeof pkg !== 'string') return undefined;
    const own = name === pkg ? '.' : name.startsWith(pkg + '/') ? './' + name.slice(pkg.length + 1) : null;
    if (own === null) return undefined;
    const exported = manifest.exports;
    if (typeof exported === 'string') return own === '.' ? normalise(exported) ?? undefined : undefined;
    if (!exported || typeof exported !== 'object' || Array.isArray(exported)) return undefined;
    if (Object.hasOwn(exported, own)) return normalise(resolveTarget(exported[own])) ?? undefined;
    // A pattern key such as `./*` keeps the honest answer: exportable, exact target unknown.
    if (own !== '.' && Object.keys(exported).some(key => key.includes('*'))) return '*';
    return undefined;
}

const present = (names, target) => {
    if (target === '*') return names.size > 0;
    if (!target.includes('*')) return names.has('package/' + target);
    const pattern = new RegExp('^package/' + target.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+') + '$');
    return [...names].some(path => pattern.test(path));
};

/**
 * Guard one archive. `texts` are the declared patch documents and `names` are
 * every entry name in the archive.
 */
export function guardArchive(manifest, { texts, names }) {
    const footprint = inspectPatchEntries(texts, manifest.name, { declarative: true, allowOverride: true });
    for (const row of footprint.overrides) if (CONTROL_PLANE_ROWS.includes(row.id)) throw Object.assign(new Error('control-plane-patch-refused'), { code: 'control-plane-patch-refused' });
    const modules = [];
    const pkg = manifest.name;
    const exportsDeclared = manifest.exports != null;
    for (const row of footprint.rows) {
        if (row.group === true) continue;
        if (CONTROL_PLANE_ROWS.includes(row.id)) throw Object.assign(new Error('control-plane-patch-refused'), { code: 'control-plane-patch-refused' });
        const owned = row.name === pkg || row.name.startsWith(pkg + '/');
        const target = exportTargetOf(manifest, row.name);
        // A row this package names must be exportable by this package: a mistyped
        // subpath would fail to load on the next boot, when the panel is not running.
        if (owned && target === undefined && exportsDeclared) throw Object.assign(new Error('unlisted-bundle-module'), { code: 'unlisted-bundle-module', row: row.id, module: row.name });
        if (target === undefined) {
            // A Host-provided row, or a package that ships no exports map: recorded, not judged.
            modules.push({ id: row.id, name: row.name, owner: owned ? 'package-unlisted' : 'external' });
            continue;
        }
        if (!present(names, target)) throw Object.assign(new Error('missing-bundle-module'), { code: 'missing-bundle-module', row: row.id, module: row.name });
        modules.push({ id: row.id, name: row.name, owner: 'package' });
    }
    return { ...footprint, structural: footprint.overrides.length > 0, modules };
}
