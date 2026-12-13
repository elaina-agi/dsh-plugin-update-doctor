import { readFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { inspectPatchEntries } from './patch-safety.js';

/**
 * A bundle is *structural* when its patch disables or reshapes an existing Host
 * row. Structural bundles cannot use the Host's remove-then-install update path:
 * deselecting one restores the base providers it suppresses, and the concurrent
 * re-registration of those services is the duplicate-registration race. They are
 * replaced by installing the exact new archive over the running one.
 */
const MAX_PATCH = 256_000;
const MAX_PATCHES = 8;

export function bundlePatchFiles(manifest) {
    const declared = typeof manifest?.dsh?.bundle?.patch === 'string' ? [manifest.dsh.bundle.patch] : manifest?.dsh?.bundle?.patch;
    if (!Array.isArray(declared) || !declared.length || declared.length > MAX_PATCHES) return null;
    return declared.every(file => typeof file === 'string' && file.length <= 512 && !file.startsWith('/')
        && !file.includes('\\') && !file.split('/').includes('..')) ? declared : null;
}

/** Read the installed bundle's declared footprint; `null` when it cannot be read. */
export async function installedFootprint(directory, manifest) {
    const files = bundlePatchFiles(manifest);
    if (!files) return null;
    try {
        const texts = [];
        for (const file of files) {
            const path = join(directory, file.replace(/^\.\//, ''));
            const info = await lstat(path);
            if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_PATCH) return null;
            texts.push(await readFile(path, 'utf8'));
        }
        return inspectPatchEntries(texts, manifest.name, { declarative: true, allowOverride: true });
    } catch { return null; }
}

export const isStructural = footprint => Array.isArray(footprint?.overrides) && footprint.overrides.length > 0;

/**
 * A derived generation is an install an older updater rewrote: its patch names each
 * row as `<package>/_g/<sha12>/<module>` and the files live under `g/<sha12>/`, so a
 * module is not the published one. Replacing the directory with the published package
 * removes the files those running entries were loaded from, and the Host reports the
 * in-process activation as failed. The installed footprint says so without trusting
 * any stored record.
 */
export const isDerivedGeneration = footprint =>
    (footprint?.rows ?? []).some(row => typeof row?.name === 'string' && row.name.includes('/_g/'));
