import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pruneUnionArchive } from '../lib/union-archive-prune.js';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const dep = 'dependency-' + digest('dependency') + '.tgz';
const files = new Map([
    ['package.tgz', 'archive'], ['source-package.tgz', 'source'], ['union-evidence.json', 'evidence'],
    ['source-0.41.2.tgz', 'original'], [dep, 'dependency'],
]);
const expected = () => new Map([...files].map(([name, value]) => [name, digest(value)]));
const inventory = [...files.keys()].sort();

async function makeStage(dir, key) {
    const stage = join(dir, key);
    await mkdir(stage);
    await Promise.all([...files].map(([name, value]) => writeFile(join(stage, name), value)));
    return stage;
}

async function fixture(t) {
    const home = await mkdtemp(join(tmpdir(), 'doctor-prune-'));
    t.after(() => rm(home, { recursive: true, force: true })); // Own temporary fixture only.
    const root = join(home, 'union-staged');
    await mkdir(root);
    const key = randomUUID(), stage = await makeStage(root, key);
    return { home, root, key, stage };
}

const permit = async () => true;

test('verified stage removal is nonrecursive, does not touch siblings, and is idempotent if absent', async t => {
    const { home, root, key, stage } = await fixture(t);
    const adjacent = await makeStage(root, randomUUID());
    const other = await makeStage(home, key);
    let calls = 0;
    const guard = async () => { calls += 1; assert.deepEqual((await readdir(stage)).sort(), inventory); return true; };
    assert.equal(await pruneUnionArchive(root, key, expected(), guard), true);
    await assert.rejects(lstat(stage), { code: 'ENOENT' });
    assert.deepEqual((await readdir(adjacent)).sort(), inventory);
    assert.deepEqual((await readdir(other)).sort(), inventory);
    assert.equal(await pruneUnionArchive(root, key, expected(), guard), true);
    assert.equal(calls, 1);
});

test('guard must positively permit deletion and guard errors preserve the stage', async t => {
    const { root, key, stage } = await fixture(t);
    assert.equal(await pruneUnionArchive(root, key, expected(), async () => false), false);
    assert.equal(await pruneUnionArchive(root, key, expected(), async () => 'true'), false);
    await assert.rejects(pruneUnionArchive(root, key, expected(), async () => { throw new Error('inventory unavailable'); }), /inventory unavailable/);
    assert.deepEqual((await readdir(stage)).sort(), inventory);
});

test('rejects non-UUID and roaming archive keys and forged proof basenames before deletion', async t => {
    const { root, key, stage } = await fixture(t);
    const local = expected();
    for (const bad of ['..', '../' + key, key + '/package.tgz', '\\?' + key, key.toUpperCase(), key + '\n', 'abc', '12345678-1111-1111-aaaa-123456789012']) {
        await assert.rejects(pruneUnionArchive(root, bad, local, permit), { code: 'union-archive-prune-invalid' });
    }
    await assert.rejects(pruneUnionArchive(root, stage, local, permit), { code: 'union-archive-prune-invalid' });
    await assert.rejects(pruneUnionArchive('relative', key, local, permit), { code: 'union-archive-prune-invalid' });
    await assert.rejects(pruneUnionArchive(root, key, new Map(local).set('package.tgz', digest('archive') + '\n'), permit), { code: 'union-archive-prune-invalid' });
    for (const name of ['../foreign.tgz', 'source-../foreign.tgz', 'source-0.01.2.tgz', 'source-0.41.2.tgz\n', 'foreign.txt', dep]) {
        const hashes = new Map(local).set(name, digest('not the basename hash'));
        await assert.rejects(pruneUnionArchive(root, key, hashes, permit), { code: 'union-archive-prune-invalid' });
    }
    assert.deepEqual((await readdir(stage)).sort(), inventory);
});

test('unexpected data and an unexpected directory prevent all deletion', async t => {
    const { root, key, stage } = await fixture(t);
    const foreign = join(stage, 'foreign.txt');
    await writeFile(foreign, 'user data');
    await assert.rejects(pruneUnionArchive(root, key, expected(), permit), { code: 'union-archive-prune-inventory' });
    assert.equal(await readFile(foreign, 'utf8'), 'user data');
    await rm(foreign);
    const path = join(stage, dep);
    await rm(path);
    await mkdir(path);
    await writeFile(join(path, 'foreign'), 'user data');
    await assert.rejects(pruneUnionArchive(root, key, expected(), permit), { code: 'union-archive-prune-inventory' });
    assert.equal(await readFile(join(path, 'foreign'), 'utf8'), 'user data');
    assert.deepEqual((await readdir(stage)).sort(), inventory);
});

test('missing expected bytes or changed content prevents all deletion before calling the guard', async t => {
    const { root, key, stage } = await fixture(t);
    await rm(join(stage, dep));
    await assert.rejects(pruneUnionArchive(root, key, expected(), assert.fail), { code: 'union-archive-prune-inventory' });
    await writeFile(join(stage, dep), 'wrong dependency');
    await assert.rejects(pruneUnionArchive(root, key, expected(), assert.fail), { code: 'union-archive-prune-hash-mismatch' });
    assert.deepEqual((await readdir(stage)).sort(), inventory);
});

test('refuses linked files even when their content and basenames are correct', async t => {
    const { home, root, key, stage } = await fixture(t);
    const external = join(home, 'archive.tgz');
    await rename(join(stage, 'package.tgz'), external);
    await link(external, join(stage, 'package.tgz'));
    await assert.rejects(pruneUnionArchive(root, key, expected(), permit), { code: 'union-archive-prune-untrusted-path' });
    assert.equal(await readFile(external, 'utf8'), files.get('package.tgz'));
    assert.deepEqual((await readdir(stage)).sort(), inventory);
});

test('refuses stage and root junctions or symlinks', async t => {
    const { home, root, key, stage } = await fixture(t);
    const type = process.platform === 'win32' ? 'junction' : 'dir';
    const linkedRoot = join(home, 'linked-root');
    await symlink(root, linkedRoot, type);
    await assert.rejects(pruneUnionArchive(linkedRoot, key, expected(), permit), { code: 'union-archive-prune-untrusted-path' });
    const newKey = randomUUID();
    await symlink(stage, join(root, newKey), type);
    await assert.rejects(pruneUnionArchive(root, newKey, expected(), permit), { code: 'union-archive-prune-untrusted-path' });
    assert.deepEqual((await readdir(stage)).sort(), inventory);
});

test('guard-time membership changes block deletion', async t => {
    const { root, key, stage } = await fixture(t);
    await assert.rejects(pruneUnionArchive(root, key, expected(), async () => {
        await mkdir(join(stage, 'new-directory'));
        return true;
    }), { code: 'union-archive-prune-inventory' });
    assert.deepEqual((await readdir(stage)).sort(), [...inventory, 'new-directory'].sort());
});

test('guard-time file and directory identity replacements are refused even with matching bytes', async t => {
    const { home, root, key, stage } = await fixture(t);
    const file = join(stage, 'source-package.tgz');
    await assert.rejects(pruneUnionArchive(root, key, expected(), async () => {
        await rename(file, join(home, 'held.tgz'));
        await writeFile(file, files.get('source-package.tgz'));
        return true;
    }), { code: 'union-archive-prune-path-changed' });
    assert.deepEqual((await readdir(stage)).sort(), inventory);
    const heldStage = join(home, 'held-stage');
    await assert.rejects(pruneUnionArchive(root, key, expected(), async () => {
        await rename(stage, heldStage);
        await makeStage(root, key);
        return true;
    }), { code: 'union-archive-prune-path-changed' });
    assert.deepEqual((await readdir(stage)).sort(), inventory);
    assert.deepEqual((await readdir(heldStage)).sort(), inventory);
});
