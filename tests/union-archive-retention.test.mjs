import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { IdentityStore } from '../lib/identity.js';
import { pendingRestartPath } from '../lib/restart-lane.js';
import { PUBLIC_REGISTRY } from '../lib/source.js';
import { UnionArchiveRetention } from '../lib/union-archive-retention.js';

const sha = 'a'.repeat(64);
const name = 'owned-plugin';
function reference(version, digit) {
    const stageKey = `${digit.repeat(8)}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
    return { name, version, archiveKey: `${stageKey}/package.tgz`, sha256: sha, originalSha256: sha, integrity: 'sha512-aa==',
        origin: PUBLIC_REGISTRY, originalRegistry: PUBLIC_REGISTRY, installMode: 'union-generation', manifest: { name, version }, rows: [{ name, id: name }], overrides: [],
        runtimeGeneration: { kind: 'union-dependency', policy: 'isolated-js-v1', source: 'derived-local-generation-not-npm',
            generation: `g/${digit.repeat(32)}`, stageKey, evidenceKey: `${stageKey}/union-evidence.json`, evidenceSha256: sha,
            originalRuntimeBytesPreserved: true, legacyRootResourcesPreserved: true, moduleAliases: [], routePolicy: 2,
            contractDigest: sha, rootOriginalSha256: sha, rootOriginalVersion: version, retained: [], inventoryDigest: sha,
            layoutDigest: sha, dependencyEvidence: { digest: sha, publicProofDigest: sha, topDigest: sha, layoutDigest: sha, packageCount: 0, fileCount: 0 } } };
}

async function fixture(t) {
    const directory = await mkdtemp(join(tmpdir(), 'doctor-retention-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const root = join(directory, 'union'), profile = { dir: join(directory, 'profile'), home: directory };
    await mkdir(root); await mkdir(profile.dir);
    const identities = new IdentityStore(join(directory, 'identities.json'));
    const deleted = [], specs = [], bundles = [{ name, installed: true }];
    const state = { locked: false, available: true, queue: null };
    const service = { profile, identities, restartRoot: directory, tickets: new Map(), jobs: new Map(), external: new Set(), now: Date.now,
        snapshot: async () => ({ bundles }), lineageOf: bundle => bundle && identities.get(bundle.name),
        unionRestart: { queue: { read: async () => state.queue } }, unionStager: {
            root,
            reopen: async () => { if (!state.available) throw Error('changed-rollback'); },
            retire: async (ref, canDelete) => {
                assert.equal(state.locked, true);
                if (!await canDelete()) return false;
                deleted.push(ref.archiveKey);
                return true;
            },
        },
    };
    const retention = new UnionArchiveRetention(service, { dependencySpecs: () => specs,
        withProfileLock: async work => { state.locked = true; try { await work(); } finally { state.locked = false; } } });
    return { directory, root, profile, identities, deleted, specs, bundles, state, service, retention };
}

const installed = reference('1.3.0', '4'), rollback = reference('1.2.0', '3');
const prior = reference('1.2.0', '2'), older = reference('1.1.0', '1');

test('verified success rotates one durable rollback and prunes only explicitly retired stages', async t => {
    const { retention, identities, deleted } = await fixture(t);
    await retention.remember(prior, older);
    await retention.remember(installed, rollback, prior);
    const reload = new IdentityStore(identities.path);
    await reload.load();
    assert.equal(reload.warning, null);
    assert.deepEqual(reload.get(name), installed);
    assert.deepEqual(reload.unionRetention.get(name), { name, rollback, retired: [older, prior] });
    assert.deepEqual([...reload.references()].sort(), [installed.archiveKey, rollback.archiveKey].sort());
    await retention.collect();
    assert.deepEqual(deleted, [older.archiveKey, prior.archiveKey]);
    assert.deepEqual(identities.unionRetention.get(name), { name, rollback, retired: [] });
});

test('profile aliases, live bundle paths, and pending plans protect retired stages', async t => {
    const { root, profile, specs, bundles, retention, state, service, deleted } = await fixture(t);
    await retention.remember(prior, older);
    await retention.remember(installed, rollback, prior);
    specs.push(`alias@file:${relative(profile.dir, join(root, older.archiveKey))}`);
    bundles.push({ name: 'external', source: `file:${join(root, prior.archiveKey)}` });
    await retention.collect();
    assert.deepEqual(deleted, []);
    specs.length = 0; bundles.pop();
    service.tickets.set('ticket', { plan: { expiresAt: new Date(Date.now() + 60000).toISOString(), items: [{ previousReference: older }] } });
    state.queue = { phase: 'queued', plan: { baseline: { reference: prior } } };
    await retention.collect();
    assert.deepEqual(deleted, []);
    state.queue = null; service.tickets.clear();
    await retention.collect();
    assert.deepEqual(deleted, [older.archiveKey, prior.archiveKey]);
});

test('corrupt handoff and unverifiable replacement rollback never authorize cleanup', async t => {
    const { directory, identities, retention, state, service, deleted } = await fixture(t);
    await retention.remember(prior, older);
    state.available = false;
    await retention.remember(installed, rollback, prior);
    assert.equal(service.retentionWarning, 'union-retention-unverified');
    assert.deepEqual(identities.unionRetention.get(name), { name, rollback: older, retired: [] });
    assert.deepEqual(deleted, []);
    state.available = true;
    await retention.remember(installed, rollback, prior);
    await writeFile(pendingRestartPath(directory), 'not a verified handoff');
    await retention.collect();
    assert.equal(service.retentionWarning, 'union-retention-cleanup-deferred');
    assert.deepEqual(deleted, []);
});
