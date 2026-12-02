import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { safeWinArchivePath } from './union-generation.js';

/**
 * Build the verifier that proves a freshly generated package is the code the Loader
 * actually runs. Construction reads nothing and executes no package code.
 * @param entries Current Loader entries, read at verification time.
 * @param resolveShared Resolve a Host-provided shared runtime package from a module URL.
 * @returns A verifier returning true only for the exact running generation namespace.
 */
export function createRunningGenerationVerifier({ entries, resolveShared }) {
    return async function verifyRunningGeneration(directory, reference, { enabled, packageName } = {}) {
        const entry = [...entries()].find(value => value.options.name === packageName);
        if (enabled === false) return !entry?.fiber || entry.disabled === true;
        if (!entry?.moduleNamespace) return false;
        const main = reference.manifest?.main, generation = reference.runtimeGeneration?.generation;
        if (typeof main !== 'string' || !/\.(?:m?js)$/.test(main) || !/^g\/[a-f0-9]{32}$/.test(generation ?? '')) return false;
        const entryPath = main.replace(/^\.\//, '');
        try { safeWinArchivePath('package/' + entryPath); } catch { return false; }
        const originalEntry = pathToFileURL(join(directory, generation, entryPath)).href;
        const namespace = await import(originalEntry);
        if (entry.moduleNamespace !== namespace) return false;
        if (typeof namespace.Config === 'function') {
            const sharedPath = resolveShared('@deepseek-ai/schemastery', originalEntry);
            if (typeof sharedPath !== 'string' || sharedPath.replaceAll('\\', '/').includes(generation + '/node_modules/')) return false;
            const shared = await import(pathToFileURL(sharedPath).href);
            if (Object.getPrototypeOf(namespace.Config) !== shared.default.prototype) return false;
        }
        return true;
    };
}
