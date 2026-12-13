import test from 'node:test';
import assert from 'node:assert/strict';
import { performRegistryUpdate, persistRegistryOutcome } from '../lib/ordinary-lane.js';
import { DoctorService } from '../lib/service.js';
import { PUBLIC_REGISTRY } from '../lib/source.js';

const reference = (version, archiveKey) => ({ name: 'sample', version, origin: PUBLIC_REGISTRY, archiveKey,
    sha256: 'a'.repeat(64), originalSha256: 'b'.repeat(64), integrity: 'sha512-' + 'A'.repeat(86) + '==',
    manifest: { name: 'sample', version }, rows: [], overrides: [], runtimeGeneration: null });
const item = () => ({ name: 'sample', from: '1.0.0', to: '1.1.0', enabled: true, fingerprint: 'fp',
    registry: 'https://registry.npmjs.org', nextReference: reference('1.1.0', 'n/package.tgz'), previousReference: reference('1.0.0', 'p/package.tgz') });

function fake({ hostRestore = { application: 'failed' }, fallback = { application: 'applied' }, target = { application: 'failed' } } = {}) {
    const calls = [];
    const identity = { settled: null };
    let bundle = { name: 'sample', version: '1.0.0', installed: true, enabled: true, removable: true, availability: 'profile', update: 'registry', source: 'sample@1.0.0' };
    const service = {
        redact: value => String(value),
        fingerprint: () => 'fp',
        recoveryFor: () => null,
        identities: {
            prepare: async () => {},
            settle: async (name, installed, recovery) => { identity.settled = { name, installed, recovery }; },
        },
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
                return { from: '1.0.0', to: '1.1.0', result: target, restore: hostRestore };
            },
            installBundle: async (path, options) => {
                calls.push(['install', path, options.expected.version]);
                if (fallback.application === 'applied') bundle = { ...bundle, version: options.expected.version, source: 'file:' + path, update: undefined };
                return fallback;
            },
        },
    };
    return { service, calls, identity, current: () => bundle, job: { id: 'job-1', activeInstall: null, controller: new AbortController() } };
}

const next = { name: 'sample', version: '1.1.0', archivePath: 'staged/n/package.tgz', manifest: { name: 'sample', version: '1.1.0' } };
const previous = { name: 'sample', version: '1.0.0', archivePath: 'staged/p/package.tgz', manifest: { name: 'sample', version: '1.0.0' } };

test('a failed Host rollback falls back to installing the staged previous archive', async () => {
    const { service, calls, job } = fake();
    const plan = item();
    await performRegistryUpdate(service, job, plan, next, previous);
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
    await performRegistryUpdate(service, job, plan, next, previous);
    assert.deepEqual(calls, [['update']]);
    assert.equal(plan.restore.application, 'applied');
    assert.notEqual(plan.restore.source, 'local-archive-restore');
});

test('a fallback that cannot verify leaves the outcome unknown instead of claiming success', async () => {
    const { service, job } = fake({ fallback: { application: 'failed' } });
    const plan = item();
    await performRegistryUpdate(service, job, plan, next, previous);
    assert.equal(plan.restore.application, 'failed');
    assert.equal(plan.registryOutcomeUnknown, true);
});

test('a restart-required target is finished at the next start, not replaced by a fallback', async () => {
    const { service, calls, job } = fake({ target: { application: 'restart-required' } });
    const plan = item();
    await performRegistryUpdate(service, job, plan, next, previous);
    assert.equal(plan.status, 'restart-required');
    assert.deepEqual(calls, [['update']], 'the Host asked to finish after restart; nothing is installed over that target');
    assert.notEqual(plan.restore?.source, 'local-archive-restore');
});

test('a verified local fallback records the old identity so the package can migrate back', async () => {
    const { service, job, identity, current } = fake();
    const plan = item();
    plan.installMode = 'registry-spec';
    await performRegistryUpdate(service, job, plan, next, previous);
    assert.equal(plan.restore.source, 'local-archive-restore');
    await persistRegistryOutcome(service, plan, current(), { id: 'r1', failedBatchId: 'b1', name: 'sample', from: '1.0.0', to: '1.1.0',
        enabled: true, status: 'prepared', expectedFingerprint: 'fp', installMode: 'registry-spec',
        previous: plan.previousReference, next: plan.nextReference, registry: PUBLIC_REGISTRY });
    assert.deepEqual(identity.settled.installed, plan.previousReference, 'the exact restored archive is remembered');
    assert.equal(identity.settled.recovery, null, 'a known restore leaves no failed recovery target behind');

    // The recorded identity is what makes the local package governable again: it names the
    // public origin, so the panel offers the migration back to the npm spec.
    const host = Object.create(DoctorService.prototype);
    Object.assign(host, { identities: { get: () => identity.settled.installed, warning: null }, stager: { root: 'staged' },
        structural: new Map(), derived: new Map(), manifests: new Map(), sourceWarnings: new Map(), fingerprint: () => 'fp', recoveryFor: () => undefined });
    const installed = current();
    assert.equal(installed.version, '1.0.0');
    assert.equal(host.lineageOf(installed)?.archiveKey, 'p/package.tgz');
    const summary = host.summary(installed, []);
    assert.equal(summary.sourceKind, 'registry');
    assert.equal(summary.canMigrate, true);
    assert.equal(summary.canUpdate, true, 'the recorded published archive keeps its update path');
    assert.deepEqual(summary.reasons, []);
});
