import { createHash } from 'node:crypto';
import { lstat, opendir, realpath, rmdir, unlink } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { boundedFile } from './file-read.js';
import { sameResolvedPath } from './fs-safe.js';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SOURCE = /^source-(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.tgz$/;
const REQUIRED = ['package.tgz', 'source-package.tgz', 'union-evidence.json'];
const MIB = 1024 * 1024;
const fail = (code) => { throw Object.assign(new Error(code), { code }); };

function fileBound(name, hash) {
    if (name === 'union-evidence.json') return 12 * MIB;
    if (REQUIRED.includes(name) || name.length <= 59 && name.endsWith('.tgz') && SOURCE.test(name)) return 64 * MIB;
    if (name === `dependency-${hash}.tgz`) return 16 * MIB;
    return 0;
}

const sameIdentity = (a, b) => a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;
const sameFile = (a, b) => sameIdentity(a, b) && a.nlink === b.nlink && a.size === b.size
    && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

async function pin(path, kind, maximum) {
    const info = await lstat(path, { bigint: true });
    if (info.isSymbolicLink() || info.ino === 0n
        || (kind === 'directory' ? !info.isDirectory() : !info.isFile() || info.nlink !== 1n || info.size > BigInt(maximum))
        || !sameResolvedPath(path, await realpath(path))) fail('union-archive-prune-untrusted-path');
    return info;
}

async function verifyInventory(directory, expected) {
    const names = new Set();
    const handle = await opendir(directory);
    for await (const entry of handle) {
        if (!expected.has(entry.name) || names.has(entry.name) || !entry.isFile() || entry.isSymbolicLink()) {
            fail('union-archive-prune-inventory');
        }
        names.add(entry.name);
    }
    if (names.size !== expected.size) fail('union-archive-prune-inventory');
}

/** Retire one exact stage. Only supply hashes from the stager's verified evidence, not
 * from a directory scan. The caller must serialize with profile/Doctor operations and
 * recheck live references in canDelete immediately before filesystem revalidation. */
export async function pruneUnionArchive(root, stageKey, expectedHashes, canDelete) {
    if (typeof root !== 'string' || !isAbsolute(root) || typeof stageKey !== 'string' || stageKey.length !== 36 || !UUID.test(stageKey)
        || !(expectedHashes instanceof Map) || expectedHashes.size > 138 || !REQUIRED.every(name => expectedHashes.has(name))
        || typeof canDelete !== 'function') fail('union-archive-prune-invalid');
    const expected = new Map();
    for (const [name, hash] of expectedHashes) {
        const maximum = typeof name === 'string' && typeof hash === 'string' && hash.length === 64 && SHA256.test(hash) && fileBound(name, hash);
        if (!maximum) fail('union-archive-prune-invalid');
        expected.set(name, { hash, maximum });
    }

    root = resolve(root);
    const directory = join(root, stageKey);
    const pinnedRoot = await pin(root, 'directory');
    const checkRoot = async () => {
        if (!sameIdentity(pinnedRoot, await pin(root, 'directory'))) fail('union-archive-prune-path-changed');
    };
    let pinnedDirectory;
    try { pinnedDirectory = await pin(directory, 'directory'); }
    catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await checkRoot();
        // A true absence is idempotent. In particular, a dangling junction is not absence.
        if (await lstat(directory).catch(cause => { if (cause.code !== 'ENOENT') throw cause; return null; })) {
            fail('union-archive-prune-path-changed');
        }
        return true;
    }
    const checkParents = async () => {
        await checkRoot();
        if (!sameIdentity(pinnedDirectory, await pin(directory, 'directory'))) fail('union-archive-prune-path-changed');
    };

    await checkParents();
    await verifyInventory(directory, expected);
    for (const [name, record] of expected) {
        const path = join(directory, name);
        const pinned = await pin(path, 'file', record.maximum);
        const bytes = await boundedFile(path, record.maximum);
        if (!sameFile(pinned, await pin(path, 'file', record.maximum))) fail('union-archive-prune-path-changed');
        if (createHash('sha256').update(bytes).digest('hex') !== record.hash) fail('union-archive-prune-hash-mismatch');
        record.pinned = pinned;
    }
    if (await canDelete() !== true) return false;

    // Complete all post-guard checks before the first unlink. Only remove explicitly
    // verified files; a concurrent foreign entry will never be traversed or removed.
    const checkFile = async (name, record) => {
        if (!sameFile(record.pinned, await pin(join(directory, name), 'file', record.maximum))) fail('union-archive-prune-path-changed');
    };
    await checkParents();
    await verifyInventory(directory, expected);
    for (const [name, record] of expected) await checkFile(name, record);
    for (const [name, record] of expected) {
        await checkParents();
        await checkFile(name, record);
        await unlink(join(directory, name));
    }
    await checkParents();
    await rmdir(directory);
    return true;
}
