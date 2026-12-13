import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DoctorService } from '../lib/service.js';
import { archiveKey } from '../lib/source.js';
import { serviceFixture } from './helpers/service-fixture.mjs';
import { PUBLIC_REGISTRY } from '../lib/source.js';

test('a verified local-archive lineage answers the source lookup without a version query', async t => {
    const f = await serviceFixture(t, { names: ['owned-plugin'] });
    const [bundle] = f.bundles;
    // The real shape of a legacy derived generation: installed from a local archive, which
    // the official manager answers `not-updatable` for. Only the recorded lineage knows
    // that this exact version came from public npm.
    const staged = await f.stager.stage(bundle.name, bundle.version);
    const published = f.stager.reference(staged);
    bundle.source = 'file:' + staged.archivePath;
    let queries = 0;
    f.manager.listVersions = async () => { queries += 1; return { status: 'refused', problem: 'not-updatable' }; };
    f.service.identities.installed.set(bundle.name, { ...published, runtimeGeneration: { kind: 'wsl-structural-v1', generation: 'g/legacy' } });
    assert.equal(f.service.lineageOf(bundle)?.archiveKey, published.archiveKey, 'lineage matches by version and installed archive key');
    assert.equal(f.service.isLegacyGeneration(f.service.identities.get(bundle.name)), true);

    assert.equal(await f.service.sourceFor(bundle.name), PUBLIC_REGISTRY, 'a legacy record still names the public origin');
    assert.equal(queries, 0, 'no official version query is needed for a verified record');

    // The same holds for a current published-archive record, which is reopened as evidence.
    f.service.identities.installed.set(bundle.name, published);
    assert.equal(await f.service.sourceFor(bundle.name), PUBLIC_REGISTRY);
    assert.equal(queries, 0);
});

test('a legacy derived-generation record is re-staged from the published archive instead of reopened', async t => {
    const f = await serviceFixture(t, { names: ['owned-plugin'] });
    const [bundle] = f.bundles;
    const staged = await f.stager.stage(bundle.name, bundle.version);
    const published = f.stager.reference(staged);
    // A record written by a build that stored a rewritten generation: it has a
    // runtimeGeneration and no matching bytes on disk any more.
    const legacy = { ...published, sha256: 'a'.repeat(64), originalSha256: 'b'.repeat(64), integrity: 'sha512-' + 'A'.repeat(86) + '==',
        runtimeGeneration: { kind: 'wsl-structural-v1', generation: 'g/legacy' } };
    assert.equal(f.service.isLegacyGeneration(legacy), true);

    // `openArchive` must not touch the vanished derived bytes; it re-stages the published one.
    const opened = await f.service.openArchive(legacy);
    assert.equal(opened.version, bundle.version);
    assert.equal(opened.originalSha256, opened.originalSha256.toLowerCase());
    assert.match(opened.originalSha256, /^[0-9a-f]{64}$/);
    assert.notEqual(opened.archivePath, undefined);
    assert.equal(opened.originalSha256, published.originalSha256, 'the published archive is what gets staged');
});

test('a structural bundle is restored by installing over it, never by removing it first', async t => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-review-recovery-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const previousPath = join(root, 'prev', 'package.tgz');
    const installedDir = join(root, 'installed');
    await mkdir(installedDir, { recursive: true });
    await writeFile(join(installedDir, 'package.json'), JSON.stringify({ name: 'sample', version: '1.0.0' }));
    const calls = [];
    let installedNow = { name: 'sample', version: '2.0.0', installed: true, enabled: true, update: 'registry', source: 'file:' + previousPath,
        rows: [{ rowId: 'sample-row', moduleName: 'sample', entryId: 'include:sample-row' }] };
    const recovery = { id: 'r1', failedBatchId: 'b1', name: 'sample', from: '1.0.0', to: '2.0.0', enabled: true,
        status: 'failed', expectedFingerprint: 'fp', installMode: 'archive', previous: { version: '1.0.0' }, next: { version: '2.0.0' } };
    const service = Object.create(DoctorService.prototype);
    Object.assign(service, {
        redact: value => String(value), fingerprint: () => 'fp', now: () => Date.now(),
        stager: { root, reopen: async () => ({ archivePath: previousPath, version: '1.0.0', manifest: { name: 'sample', version: '1.0.0' } }) },
        snapshot: async () => ({ bundles: [installedNow], rows: [{ patchId: 'sample-row', entryId: 'include:sample-row', moduleName: 'sample', enabled: true, fiberPhase: 'active' }] }),
        hostStep: async (_item, work) => work(),
        completeResult: async result => result,
        step: () => {},
        expectedHostState: () => ({ verified: true, status: 'active', activeRows: 1, totalRows: 1 }),
        resolvePackage: async () => installedDir,
        identities: { prepare: async () => {} },
        recoveryFor: () => recovery,
        manager: {
            removeBundle: async () => { calls.push('remove'); installedNow = { ...installedNow, installed: false }; return { application: 'applied' }; },
            installBundle: async (path, options) => {
                calls.push('install:' + options.expected.version);
                installedNow = { ...installedNow, installed: true, version: options.expected.version, source: 'file:' + path };
                return { application: 'applied' };
            },
        },
    });
    const item = { name: 'sample', from: '2.0.0', to: '1.0.0', enabled: true, fingerprint: 'fp', recoveryId: 'r1',
        structural: true, installMode: 'archive',
        nextReference: { archiveKey: archiveKey(root, previousPath), version: '1.0.0', manifest: { name: 'sample', version: '1.0.0' } } };
    const job = { id: 'j1', activeInstall: null, controller: new AbortController() };
    await service.performRecovery(job, item, { archivePath: previousPath, version: '1.0.0', manifest: { name: 'sample', version: '1.0.0' } }, installedNow);
    assert.deepEqual(calls, ['install:1.0.0'], 'overwrite instead of remove-then-install');
    assert.equal(item.status, 'restored');
});

test('a structural manual restore that returns restart-required hands off instead of staying failed', async t => {
    const f = await serviceFixture(t, { names: ['owned-plugin'] });
    const prev = await f.stager.stage('owned-plugin', '1.0.0');
    const next = await f.stager.stage('owned-plugin', '1.1.0');
    const prevRef = f.stager.reference(prev), nextRef = f.stager.reference(next);
    Object.assign(f.bundles[0], { version: '1.1.0', source: 'file:' + next.archivePath, update: undefined });
    const fp = f.service.fingerprint(f.bundles[0]);
    const recovery = { id: 'r-restart', failedBatchId: 'b1', name: 'owned-plugin', from: '1.0.0', to: '1.1.0', enabled: true,
        status: 'failed', expectedFingerprint: fp, installMode: 'archive', previous: prevRef, next: nextRef };
    await f.service.identities.prepare(recovery);
    f.service.structural.set('owned-plugin', true);
    f.manager.installBundle = async path => {
        Object.assign(f.bundles[0], { version: '1.0.0', source: 'file:' + path });
        return { application: 'restart-required', stage: 'enable', changed: true };
    };
    const origVerify = f.stager.verifyInstalledOriginal.bind(f.stager);
    f.stager.verifyInstalledOriginal = async () => {};
    t.after(() => { f.stager.verifyInstalledOriginal = origVerify; });

    const plan = await f.service.prepareRestore('owned-plugin');
    const started = await f.service.commit(plan.ticket);
    await f.service.jobs.get(started.operationId).work;
    const resultItem = f.service.operation(started.operationId).record.items[0];
    assert.equal(resultItem.status, 'restart-required');
    assert.equal(resultItem.restartHandoff, true);
    assert.equal(f.service.recoveryFor('owned-plugin')?.status, 'unknown', 'pending restart handoff is not left as a failed recovery');
    const { readPendingRestart } = await import('../lib/restart-lane.js');
    const pending = await readPendingRestart(f.service.restartRoot);
    assert.equal(pending?.kind, 'restore');
    assert.equal(pending?.to, '1.0.0');
    assert.equal(pending?.structural, true);
});

test('archive recovery exception stays unknown instead of leaking as failed', async t => {
    const f = await serviceFixture(t, { names: ['owned-plugin'] });
    const prev = await f.stager.stage('owned-plugin', '1.0.0');
    const next = await f.stager.stage('owned-plugin', '1.1.0');
    const prevRef = f.stager.reference(prev), nextRef = f.stager.reference(next);
    Object.assign(f.bundles[0], { version: '1.1.0', source: 'file:' + next.archivePath, update: undefined });
    const recovery = { id: 'r-throw', failedBatchId: 'b1', name: 'owned-plugin', from: '1.0.0', to: '1.1.0', enabled: true,
        status: 'failed', expectedFingerprint: f.service.fingerprint(f.bundles[0]), installMode: 'archive', previous: prevRef, next: nextRef };
    await f.service.identities.prepare(recovery);
    f.service.structural.set('owned-plugin', true);
    f.manager.installBundle = async () => { throw new Error('transport dropped'); };

    const plan = await f.service.prepareRestore('owned-plugin');
    const started = await f.service.commit(plan.ticket);
    await f.service.jobs.get(started.operationId).work;
    const record = f.service.operation(started.operationId).record;
    assert.equal(record.outcome, 'unknown');
    assert.equal(record.items[0].status, 'unknown');
    assert.equal(f.service.recoveryFor('owned-plugin')?.status, 'unknown');
});
