import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';

/**
 * Shared filesystem, bounded HTTP body, and canonicalization primitives.
 * Centralizes atomic writes, symlink/realpath verification, and streaming limits
 * so every store and stager enforces the same invariants.
 */

export function sameResolvedPath(left, right) {
    if (typeof left !== 'string' || typeof right !== 'string') return false;
    return relative(resolve(left), resolve(right)) === '';
}

export async function assertRealPath(targetPath, { kind = 'any', maxBytes = null, code = 'path-untrusted' } = {}) {
    const resolved = resolve(targetPath);
    const info = await lstat(resolved);
    if (info.isSymbolicLink()) throw Object.assign(new Error(code), { code });
    if (kind === 'directory' && !info.isDirectory()) throw Object.assign(new Error(code), { code });
    if (kind === 'file' && !info.isFile()) throw Object.assign(new Error(code), { code });
    if (kind === 'file' && maxBytes !== null && info.size > maxBytes) throw Object.assign(new Error(code), { code });
    const actual = await realpath(resolved);
    if (!sameResolvedPath(resolved, actual)) throw Object.assign(new Error(code), { code });
    return { path: resolved, actual, info };
}

export async function atomicWriteFile(targetPath, payload, { mode = 0o600, sync = true } = {}) {
    const resolved = resolve(targetPath);
    const temporary = `${resolved}.${process.pid}.${randomUUID()}.tmp`;
    let created = false;
    let handle;
    try {
        await mkdir(dirname(resolved), { recursive: true, mode: 0o700 });
        handle = await open(temporary, 'wx', mode);
        created = true;
        await handle.writeFile(payload, typeof payload === 'string' ? 'utf8' : undefined);
        if (sync) await handle.sync();
        await handle.close();
        handle = undefined;
        await rename(temporary, resolved);
        created = false;
    } finally {
        if (handle) await handle.close().catch(() => {});
        if (created) {
            try {
                const info = await lstat(temporary);
                if (info.isFile() && !info.isSymbolicLink()) await unlink(temporary);
            } catch { /* best-effort cleanup of our own unique sibling */ }
        }
    }
}

export async function boundedStreamBody(response, maximum, { signal, limitError = 'download-size-limit', emptyError = 'empty-response' } = {}) {
    const fail = code => { throw Object.assign(new Error(code), { code }); };
    if (!response) fail(emptyError);
    const declared = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(declared) && declared > maximum) fail(limitError);
    if (!response.body) {
        if (typeof response.arrayBuffer === 'function') {
            const bytes = Buffer.from(await response.arrayBuffer());
            if (bytes.length > maximum) fail(limitError);
            return bytes;
        }
        fail(emptyError);
    }
    const reader = response.body.getReader();
    const parts = [];
    let length = 0;
    try {
        while (true) {
            signal?.throwIfAborted();
            const { done, value } = await reader.read();
            if (done) break;
            length += value.length;
            if (length > maximum) fail(limitError);
            parts.push(Buffer.from(value));
        }
    } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
    return Buffer.concat(parts);
}

export function canonicalJsonValue(value) {
    if (Array.isArray(value)) return value.map(canonicalJsonValue);
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJsonValue(value[key])]));
    }
    return value;
}
