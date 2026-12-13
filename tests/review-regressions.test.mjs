import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DoctorService } from '../lib/service.js';
import { archiveKey } from '../lib/source.js';
import { serviceFixture } from './helpers/service-fixture.mjs';
import { PUBLIC_REGISTRY } from '../lib/source.js';

test('a legacy derived-generation record is re-staged from the published archive instead of reopened', async t => {
    const f = await serviceFixture(t, { names: ['owned-plugin'] });
    const [bundle] = f.bundles;
    // A record written by a build that stored a rewritten generation: it has a
    // runtimeGeneration and no matching bytes on disk any more.
    const legacy = { name: bundle.name, version: bundle.version, origin: PUBLIC_REGISTRY,
        archiveKey: 'aaaaaaaa-legacy/package.tgz', sha256: 'a'.repeat(64), originalSha256: 'b'.repeat(64),
        integrity: 'sha512-' + 'A'.repeat(86) + '==', manifest: { name: bundle.name, version: bundle.version },
        rows: [], overrides: [], runtimeGeneration: { kind: 'wsl-structural-v1', generation: 'g/legacy' } };
    f.service.identities.installed.set(bundle.name, legacy);
    assert.equal(f.service.isLegacyGeneration(legacy), true);

    // `openArchive` must not touch the vanished derived bytes; it re-stages the published one.
    const opened = await f.service.openArchive(legacy);
    assert.equal(opened.version, bundle.version);
    assert.equal(opened.originalSha256, opened.originalSha256.toLowerCase());
    assert.match(opened.originalSha256, /^[0-9a-f]{64}$/);
    assert.notEqual(opened.archivePath, undefined);

    // The source lookup that previously threw `source-identity-unverified` now resolves.
    assert.equal(await f.service.sourceFor(bundle.name), PUBLIC_REGISTRY);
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
