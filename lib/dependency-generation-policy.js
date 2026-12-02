import { parseDocument } from 'yaml';
import { inspectPatches } from './patch-safety.js';
import { assertUnionDependencyPolicy, unionDigest, safeWinArchivePath } from './union-generation.js';

export const ISOLATED_DEPENDENCIES = 'isolated-js-v1';
const HTML_STACK = ['cheerio', 'turndown', '@joplin/turndown-plugin-gfm'];
const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const check = (ok, code) => { if (!ok) throw Object.assign(Error(code), { code }); };
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function isIsolatedPackageName(name) {
    return typeof name === 'string' && name.length <= 214 && NAME.test(name) && !name.startsWith('@deepseek-ai/')
        && !['dsh-plugin-update-doctor', 'dsh-plugin-wsl-env'].includes(name);
}
export function isIsolatedStableVersion(version) {
    return typeof version === 'string' && version.length <= 48 && VERSION.test(version) && version.split('.').map(Number).every(Number.isSafeInteger);
}

/** Selection is based on the installed dependency class, never a package-name exemption.
 * Already isolated packages are selected by their recorded lineage in DoctorService. */
export function needsDependencyIsolation(name, manifest) {
    return isIsolatedPackageName(name) && manifest?.name === name
        && HTML_STACK.every(dependency => Object.hasOwn(manifest.dependencies ?? {}, dependency));
}
export function canInspectIsolatedPair(name, from, to) {
    if (!isIsolatedPackageName(name) || !isIsolatedStableVersion(from) || !isIsolatedStableVersion(to)) return false;
    const a = from.split('.').map(Number), b = to.split('.').map(Number);
    return (b[0] - a[0] || b[1] - a[1] || b[2] - a[2]) > 0;
}

function patchContract(texts, name) {
    const rows = inspectPatches(texts, name);
    check(rows.length === 1 && rows[0].name === name, 'union-host-row-contract');
    const parsed = texts.map(text => parseDocument(text, { schema: 'core', uniqueKeys: true }).toJS({ maxAliasCount: 0 }));
    const row = parsed.flatMap(patch => patch.flatMap(insertion => insertion.insert))[0];
    check(Object.keys(row).every(key => ['id', 'name', 'disabled', 'config'].includes(key))
        && (row.disabled === undefined || typeof row.disabled === 'boolean')
        && (row.config === undefined || plain(row.config)), 'union-host-row-contract');
    return { rows, parsed };
}

/** A package-owned path, possibly one npm export pattern, with exact case and inventory. */
function targetPath(target, files, { pattern = false, code = 'union-export-route' } = {}) {
    check(typeof target === 'string' && target.startsWith('./') && target.length <= 512, code);
    const relative = target.slice(2), stars = [...relative].filter(char => char === '*').length;
    check(stars <= (pattern ? 1 : 0) && !relative.includes('\\')
        && !relative.split('/').some(part => part === '..' || part === '.' || !part), code);
    safeWinArchivePath('package/' + relative.replace('*', 'wildcard'));
    if (stars) {
        const regex = new RegExp('^package/' + relative.split('*').map(escapeRegex).join('[^/]+') + '$');
        check([...files].some(path => regex.test(path)), code);
    } else check(files.has('package/' + relative), code);
    return target;
}
function binContract(manifest, files) {
    if (manifest.bin === undefined) return undefined;
    const raw = typeof manifest.bin === 'string' ? { [manifest.name.split('/').at(-1)]: manifest.bin } : manifest.bin;
    check(plain(raw) && Object.keys(raw).length <= 32, 'union-entry-contract');
    const result = {}, commands = new Set();
    for (const [command, target] of Object.entries(raw)) {
        const folded = command.toLowerCase();
        check(command.length <= 214 && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(command)
            && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(command)
            && !/[. ]$/.test(command) && !commands.has(folded) && typeof target === 'string', 'union-entry-contract');
        commands.add(folded);
        const path = './' + target.replace(/^\.\//, '');
        check(/\.(?:js|mjs|cjs)$/.test(path), 'union-entry-contract');
        result[command] = targetPath(path, files, { code: 'union-entry-contract' });
    }
    return result;
}
function exportTargets(value, depth = 0) {
    check(depth <= 8, 'union-export-route');
    if (typeof value === 'string') return [value];
    if (value === null) return [];
    check(plain(value) && Object.keys(value).length > 0 && Object.keys(value).length <= 16, 'union-export-route');
    return Object.values(value).flatMap(child => exportTargets(child, depth + 1));
}

/** Static single-row ESM packages remain the relocatable class. New bins, exports,
 * entry locations, patches, clients and pure-JS dependency declarations are not pinned
 * to the first release; installed bytes and actual running namespace are verified later. */
export function inspectIsolatedRoot(manifest, entries, patchTexts) {
    check(isIsolatedPackageName(manifest.name) && isIsolatedStableVersion(manifest.version), 'union-package-contract');
    assertUnionDependencyPolicy(manifest, { root: true });
    check(manifest.type === 'module' && plain(manifest.exports) && typeof manifest.main === 'string'
        && !manifest.imports && !manifest.pnpm && !manifest.workspaces, 'union-entry-contract');
    const files = new Set(entries.map(entry => entry.name));
    const bin = binContract(manifest, files);
    const main = './' + manifest.main.replace(/^\.\//, '');
    check(/\.(?:js|mjs)$/.test(main), 'union-entry-contract');
    targetPath(main, files, { code: 'union-entry-contract' });
    const rootTargets = exportTargets(manifest.exports['.']);
    // Conditional type/import/default declarations are valid, but the Host main must
    // still be a declared export so namespace verification can identify the actual entry.
    check(rootTargets.includes(main), 'union-entry-contract');
    for (const [key, value] of Object.entries(manifest.exports)) {
        check(key === '.' || key.startsWith('./') && key.length <= 256, 'union-export-route');
        if (key === './package.json') check(value === './package.json', 'union-export-route');
        for (const target of exportTargets(value)) targetPath(target, files, { pattern: true });
    }
    if (manifest.types !== undefined) targetPath('./' + manifest.types.replace(/^\.\//, ''), files);
    if (manifest.icon !== undefined) targetPath(manifest.icon, files);
    check(plain(manifest.dsh?.bundle) && (!manifest.dsh.client || manifest.dsh.client.platform === 'web' && manifest.exports['./client'])
        && (!manifest.exports['./client'] || manifest.dsh.client), 'union-client-contract');
    const { rows, parsed } = patchContract(patchTexts, manifest.name);
    const { compatibility: _discoveryMetadata, ...dsh } = manifest.dsh;
    const peers = Object.fromEntries(Object.entries(manifest.peerDependencies ?? {}).map(([name, range]) => {
        check(typeof range === 'string', 'union-peer-contract');
        return [name, name.startsWith('@deepseek-ai/dsh-') ? true : range];
    }));
    // Retain the exact old field order/values when bin and types are absent so saved
    // schema1/2 source contract digests remain readable by this version.
    const declaration = { name: manifest.name, main, exports: manifest.exports, ...(bin ? { bin } : {}), icon: manifest.icon, dsh,
        node: manifest.engines?.node, os: manifest.os, cpu: manifest.cpu, libc: manifest.libc,
        peers, peerMetadata: manifest.peerDependenciesMeta ?? {}, patches: parsed,
        ...(manifest.types === undefined ? {} : { types: manifest.types }) };
    return { rows, contractDigest: unionDigest(declaration) };
}
