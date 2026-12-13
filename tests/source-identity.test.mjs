import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readFile } from 'node:fs/promises';
import { IdentityStore } from '../lib/identity.js';
import { scanUpdates } from '../lib/online.js';
import { PUBLIC_REGISTRY } from '../lib/source.js';
import { serviceFixture } from './helpers/service-fixture.mjs';

test('private and missing origins remain blocked; fixed public mirror is not relabelled as official', async () => {
    for (const registry of ['https://private.example.invalid', 'https://registry.npmmirror.com', undefined]) {
        const [result] = await scanUpdates({ listVersions: async () => ({ status: 'listed', registry, versions: [{ version: '1.1.0', bundle: true }] }) }, [{ name: 'sample', canUpdate: true, sourceKind: 'registry', reasons: [] }]);
        assert.equal(result.canUpdate,registry==='https://registry.npmmirror.com');
        assert.equal(result.registry, registry ?? null, 'A safe origin is displayed, never promoted to public npm');
    }
});
test('query-origin changes during confirmation preparation stop before plugin mutation', async t => {
    const { service, state, calls } = await serviceFixture(t); state.registry = 'https://private.example.invalid';
    await assert.rejects(() => service.prepareBatch([{ name: 'sample-plugin', version: '1.1.0' }]), /Selection changed/); assert.deepEqual(calls, []);
});
test('a tampered prepared archive never reaches task stopping or plugin removal', async t => {
    const { service, stager, calls } = await serviceFixture(t); const plan = await service.prepareBatch([{ name: 'sample-plugin', version: '1.1.0' }]);
    const real = service.tickets.get(plan.ticket).plan.items[0]; const staged = await stager.reopen(real.nextReference); await writeFile(staged.archivePath, 'tampered');
    const start = await service.commit(plan.ticket); await service.jobs.get(start.operationId).work; assert.deepEqual(calls, []); assert.notEqual(service.operation(start.operationId).record.outcome, 'applied');
});
test('an external package appearing after removal is not overwritten or automatically removed', async t => {
    const { service, state, calls, bundles } = await serviceFixture(t); state.afterRemove = b => Object.assign(b, { installed: true, version: '9.0.0', source: 'external@9.0.0' });
    const plan = await service.prepareBatch([{ name: 'sample-plugin', version: '1.1.0' }]); const start = await service.commit(plan.ticket); await service.jobs.get(start.operationId).work;
    assert.equal(bundles[0].version, '9.0.0'); assert.deepEqual(calls.map(call=>call.slice(0,2)), [['update','sample-plugin@1.1.0'],['remove','sample-plugin']]); assert.equal(service.recoveryFor('sample-plugin'), undefined);
});
test('registry updates do not become local archive identities after history rotation or reload', async t => {
    const { service } = await serviceFixture(t); const plan = await service.prepareBatch([{ name: 'sample-plugin', version: '1.1.0' }]); const start = await service.commit(plan.ticket); await service.jobs.get(start.operationId).work;
    const raw = (await service.snapshot()).bundles[0]; assert.equal(raw.update,'registry');assert.equal(raw.source,'sample-plugin@1.1.0');assert.equal(service.lineageOf(raw),null);
    for (let i = 0; i < 90; i++) await service.store.put({ id: 'noise-' + i, package: 'other', phase: 'settled' });
    const reload = new IdentityStore(service.identities.path); await reload.load(); assert.equal(reload.get(raw.name),undefined);
    assert.equal((await service.list()).bundles[0].canUpdate,true);
    const serialized = await readFile(service.identities.path, 'utf8'); assert(!serialized.includes(service.profile.home));
});

test('persisted policy metadata and source integrity are rechecked against archive bytes', async t => {
    const { stager } = await serviceFixture(t); const staged = await stager.stage('sample-plugin', '1.0.0');
    const reference = stager.reference(staged);
    await assert.rejects(() => stager.reopen({ ...reference, manifest: { ...reference.manifest, description: 'invented' } }), /metadata-changed/);
    await assert.rejects(() => stager.reopen({ ...reference, rows: [{ id: 'other', name: 'sample-plugin' }] }), /metadata-changed/);
    await writeFile(staged.sourceArchivePath, 'corrupt'); await assert.rejects(() => stager.reopen(reference), /integrity/);
});
test('a rewritten-generation record is read as a legacy published-archive reference', async t => {
    const f = await serviceFixture(t, { names: ['owned-plugin'] });
    const staged = await f.stager.stage('owned-plugin', '1.0.0');
    const published = f.stager.reference(staged);
    Object.assign(f.bundles[0], { source: 'file:' + staged.archivePath, update: undefined });
    // The record an older build wrote: a rewritten generation whose bytes no longer exist.
    await writeFile(f.service.identities.path, JSON.stringify({ schemaVersion: 5, installed: [{
        ...published, sha256: 'a'.repeat(64), originalSha256: 'b'.repeat(64), integrity: 'sha512-' + 'A'.repeat(86) + '==',
        runtimeGeneration: { kind: 'wsl-structural-v1', generation: 'g/legacy' },
    }], recoveries: [] }));
    await f.service.identities.load();
    assert.equal(f.service.identities.warning, null);
    const legacy = f.service.identities.get('owned-plugin');
    assert.equal(legacy.legacy, true, 'the install keeps its published identity');
    assert.equal(legacy.runtimeGeneration, undefined, 'the vanished generation itself is not kept');
    assert.equal(f.service.isLegacyGeneration(legacy), true);
    assert.equal(f.service.lineageOf(f.bundles[0])?.archiveKey, published.archiveKey);
    assert.equal(await f.service.sourceFor('owned-plugin'), PUBLIC_REGISTRY, 'a verified record answers the origin without a version query');
    const row = (await f.service.list()).bundles.find(bundle => bundle.name === 'owned-plugin');
    assert.equal(row.sourceKind, 'registry');
    assert.equal(row.doctorArchive, true);
    assert.equal(row.canUpdate, true);
    assert.equal(row.canMigrate, true);
    // The next write migrates the store to the current shape instead of dropping the record.
    await f.service.identities.settle('owned-plugin', legacy, null);
    const disk = JSON.parse(await readFile(f.service.identities.path, 'utf8'));
    assert.equal(disk.schemaVersion, 8);
    assert.equal(disk.installed[0].runtimeGeneration, undefined);
    assert.equal(disk.installed[0].legacy, true);
});
test('an interrupted prepared update is unknown after restart and offers no recovery', async t => {
    const { service, bundles } = await serviceFixture(t); const plan = await service.prepareBatch([{ name: 'sample-plugin', version: '1.1.0' }]);
    const item = service.tickets.get(plan.ticket).plan.items[0];
    await service.identities.prepare({ id: 'crash-recovery', failedBatchId: 'crashed-batch', name: item.name, from: item.from, to: item.to, enabled: item.enabled,
        previous: item.previousReference, next: item.nextReference, status: 'prepared', expectedFingerprint: item.fingerprint });
    bundles[0].installed = false; await service.initialize();
    assert.equal(service.recoveryFor(item.name).status, 'unknown');
    // The batch was interrupted before the Host was called, but the installed state moved:
    // nothing proves which version is on disk, so neither an update nor a restore is offered.
    const listed = (await service.list()).bundles.find(b => b.name === item.name);
    assert.equal(listed.canRestore, false);
    assert.equal(listed.restoreVersion, null);
    assert(listed.reasons.includes('update-outcome-unknown'));
    await assert.rejects(() => service.prepareRestore(item.name), /cannot authorize recovery/);
});
test('changed installed bytes do not block preparation or trigger byte-for-byte comparison before update', async t => {
    const { service, stager, root, calls } = await serviceFixture(t);
    let compared = 0;
    const origVerify = stager.verifyInstalledOriginal.bind(stager);
    stager.verifyInstalledOriginal = async (...args) => { compared++; return origVerify(...args); };
    await writeFile(root + '/sample-plugin/index.js', 'private implementation');
    const plan = await service.prepareBatch([{ name: 'sample-plugin', version: '1.1.0' }]);
    assert.equal(plan.items[0].to, '1.1.0');
    assert.equal(compared, 0, 'preparation stages the verified public previous archive instead of reading every installed file');
    assert.deepEqual(calls, [], 'no Host mutation happens before the authenticated confirmation');
});
