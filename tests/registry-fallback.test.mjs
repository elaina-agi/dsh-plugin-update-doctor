import test from 'node:test';
import assert from 'node:assert/strict';
import { performRegistryUpdate } from '../lib/ordinary-lane.js';

const item = () => ({ name: 'sample', from: '1.0.0', to: '1.1.0', enabled: true, fingerprint: 'fp',
    registry: 'https://registry.npmjs.org', nextReference: { archiveKey: 'n/package.tgz' }, previousReference: { archiveKey: 'p/package.tgz' } });

function fake({ hostRestore = { application: 'failed' }, fallback = { application: 'applied' } } = {}) {
    const calls = [];
    let bundle = { name: 'sample', version: '1.0.0', installed: true, enabled: true, update: 'registry', source: 'sample@1.0.0' };
    const service = {
        redact: value => String(value),
        fingerprint: () => 'fp',
        recoveryFor: () => null,
        identities: { prepare: async () => {} },
        snapshot: async () => ({ bundles: [bundle] }),
        hostStep: async (_item, work) => work(),
        assertRegistryTransport: async () => {},
        completeResult: async result => result,
        stager: { root: 'staged', verify: async () => {}, verifyInstalledOriginal: async () => {} },
        resolvePackage: async () => 'installed-dir',
        expectedHostState: () => ({ verified: true, status: 'active', activeRows: 1, totalRows: 1 }),
        verifyInstalled: async (current, _reference, result) => {
            current.verification = { package: { status: 'verified' }, host: { status: 'active' } };
            return result;
        },
        manager: {
            listPlugins: async () => [{ patchId: 'sample-row', moduleName: 'sample', enabled: true, fiberPhase: 'active' }],
            updateBundle: async () => {
                calls.push(['update']);
                // The Host installs the target first; a failed activation leaves it in place.
                bundle = { ...bundle, version: '1.1.0', source: 'sample@1.1.0' };
                // A Host restore that reports success has already put the old spec back.
                if (hostRestore.application === 'applied') bundle = { ...bundle, version: '1.0.0', source: 'sample@1.0.0' };
                return { from: '1.0.0', to: '1.1.0', result: { application: 'failed' }, restore: hostRestore };
            },
            installBundle: async (path, options) => {
                calls.push(['install', path, options.expected.version]);
                if (fallback.application === 'applied') bundle = { ...bundle, version: options.expected.version, source: 'file:' + path, update: undefined };
                return fallback;
            },
        },
    };
    return { service, calls, job: { id: 'job-1', activeInstall: null, controller: new AbortController() } };
}

test('a failed Host rollback falls back to installing the staged previous archive', async () => {
    const { service, calls, job } = fake();
    const plan = item();
    await performRegistryUpdate(service, job, plan, { name: 'sample', version: '1.1.0', archivePath: 'staged/n/package.tgz', manifest: { name: 'sample', version: '1.1.0' } },
        { name: 'sample', version: '1.0.0', archivePath: 'staged/p/package.tgz', manifest: { name: 'sample', version: '1.0.0' } });
    assert.deepEqual(calls[0], ['update']);
    assert.deepEqual(calls[1], ['install', 'staged/p/package.tgz', '1.0.0'], 'the exact previous archive, not an npm refetch');
    assert.equal(plan.restore.application, 'applied');
    assert.equal(plan.restore.source, 'local-archive-restore');
    assert.equal(plan.restoreVerification.package.status, 'verified');
    assert.equal(plan.registryOutcomeUnknown, undefined, 'a verified local restore is a known outcome');
    assert.equal(job.activeInstall, null);
});

test('a Host rollback that already applied is not replaced by the local fallback', async () => {
    const { service, calls, job } = fake({ hostRestore: { application: 'applied' } });
    const plan = item();
    await performRegistryUpdate(service, job, plan, { name: 'sample', version: '1.1.0', archivePath: 'staged/n/package.tgz', manifest: { name: 'sample', version: '1.1.0' } },
        { name: 'sample', version: '1.0.0', archivePath: 'staged/p/package.tgz', manifest: { name: 'sample', version: '1.0.0' } });
    assert.deepEqual(calls, [['update']]);
    assert.equal(plan.restore.application, 'applied');
    assert.notEqual(plan.restore.source, 'local-archive-restore');
});

test('a fallback that cannot verify leaves the outcome unknown instead of claiming success', async () => {
    const { service, job } = fake({ fallback: { application: 'failed' } });
    const plan = item();
    await performRegistryUpdate(service, job, plan, { name: 'sample', version: '1.1.0', archivePath: 'staged/n/package.tgz', manifest: { name: 'sample', version: '1.1.0' } },
        { name: 'sample', version: '1.0.0', archivePath: 'staged/p/package.tgz', manifest: { name: 'sample', version: '1.0.0' } });
    assert.equal(plan.restore.application, 'failed');
    assert.equal(plan.registryOutcomeUnknown, true);
});
