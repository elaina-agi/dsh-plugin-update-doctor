import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { IdentityStore } from '../lib/identity.js';
import { readPendingRestart, resumePendingRestart, writePendingRestart } from '../lib/restart-lane.js';
import { archiveKey, archivePath, PUBLIC_REGISTRY } from '../lib/source.js';
import { UnionRestartQueue } from '../lib/union-restart-queue.js';
import { UnionRestartCoordinator } from '../lib/union-restart.js';

const NAME = 'dsh-union-search', FROM = '0.40.0', TO = '0.41.2';
const ORIGINAL = { hostPid: 310001, desktopPid: 310002 };
const FRESH = { hostPid: 310003, desktopPid: 310004 };
const LATER = { hostPid: 310005, desktopPid: 310006 };
const hash = (value, algorithm = 'sha256', encoding = 'hex') => createHash(algorithm).update(value).digest(encoding);
const digest = value => value.repeat(64);
const error = code => Object.assign(new Error(code), { code });
const rows = [{ id: 'web-search-free', name: NAME }];
const clone = structuredClone;

// Synthetic staged resources with real digests over owned temporary bytes. The
// production queue and identity validators still inspect every archive reference.
function reference(version, digit) {
    const stageKey = `${digit.repeat(8)}-1111-4111-8111-111111111111`;
    const bytes = Buffer.from(`installed fixture ${version}:${digit}`), original = Buffer.from(`published fixture ${version}`);
    return { bytes, ref: {
        name: NAME, version, origin: PUBLIC_REGISTRY, originalRegistry: PUBLIC_REGISTRY, installMode: 'union-generation',
        archiveKey: `${stageKey}/package.tgz`, sha256: hash(bytes), originalSha256: hash(original),
        integrity: 'sha512-' + hash(original, 'sha512', 'base64'), manifest: { name: NAME, version }, rows, overrides: [],
        runtimeGeneration: { kind: 'union-dependency', source: 'derived-local-generation-not-npm', policy: 'isolated-js-v1', routePolicy: 2,
            generation: 'g/' + digit.repeat(32), contractDigest: digest('a'), moduleAliases: [], originalRuntimeBytesPreserved: true,
            legacyRootResourcesPreserved: true, stageKey, evidenceKey: `${stageKey}/union-evidence.json`, evidenceSha256: digest('e'),
            rootOriginalVersion: '0.11.0', rootOriginalSha256: digest('d'), retained: [], inventoryDigest: digest('b'), layoutDigest: digest('c'),
            dependencyEvidence: { digest: digest('5'), publicProofDigest: digest('6'), topDigest: digest('7'), layoutDigest: digest('c'), packageCount: 0, fileCount: 0 },
        },
    } };
}
function retained(ref) {
    const runtime = ref.runtimeGeneration;
    return { version: ref.version, generation: runtime.generation, originalSha256: ref.originalSha256,
        dependencyDigest: runtime.dependencyEvidence.digest, layoutDigest: runtime.layoutDigest, inventoryDigest: runtime.inventoryDigest };
}
async function fixture(t, { removeOutcome = 'applied', installOutcome = 'applied' } = {}) {
    const restartRoot = await mkdtemp(join(tmpdir(), 'doctor-union-coordinator-'));
    t.after(() => rm(restartRoot, { recursive: true, force: true }));
    const root = join(restartRoot, 'union-staged'), queueRoot = join(restartRoot, 'union-restart');
    const installed = join(restartRoot, 'installed.fixture'), identitiesFile = join(restartRoot, 'identities.json');
    const current = reference(FROM, '1'), next = reference(TO, '2'), previous = reference(FROM, '3');
    next.ref.runtimeGeneration.retained = [retained(current.ref)];
    previous.ref.runtimeGeneration.retained = [retained(current.ref), retained(next.ref)];
    const fixtures = [current, next, previous];
    for (const { ref, bytes } of fixtures) {
        const path = archivePath(root, ref.archiveKey);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, bytes);
    }
    await writeFile(installed, current.bytes);
    const seed = new IdentityStore(identitiesFile);
    await seed.remember(current.ref);
    const calls = [], maintenance = [], gone = new Set();
    const state = {
        runtimeVersion: '0.2.2-rc.5', generation: current.ref.runtimeGeneration.generation,
        bundle: bundleOf(current.ref), verifyNextRuntime: true, reasons: ['union-retention-limit'], now: Date.UTC(2026, 0, 1),
    };
    function bundleOf(ref) {
        return { name: ref.name, version: ref.version, source: 'file:' + archivePath(root, ref.archiveKey), enabled: true,
            availability: 'profile', removable: true, installed: true, update: null, rows: [{ rowId: 'web-search-free' }] };
    }
    const fileMatches = async (path, sha256, code) => {
        if (hash(await readFile(path)) !== sha256) throw error(code);
    };
    const reopen = async ref => {
        const path = archivePath(root, ref.archiveKey);
        await fileMatches(path, ref.sha256, 'union-staged-package-changed');
        return { ...clone(ref), archivePath: path };
    };
    async function start(runtime = ORIGINAL) {
        const queue = new UnionRestartQueue(queueRoot, { runtime, now: () => state.now, isGone: pid => gone.has(pid) });
        const identities = new IdentityStore(identitiesFile);
        await identities.load();
        assert.equal(identities.warning, null);
        const service = {
            restartRoot, identities, tickets: new Map(), external: new Set(), hmrAvailable: true, now: () => state.now,
            get runtimeVersion() { return state.runtimeVersion; },
            validateName(name) { if (name !== NAME) throw error('invalid-name'); },
            resolvePackage: async () => installed,
            scan: async () => ({ items: [{ name: NAME, versionStatus: 'available', updateStatus: 'blocked', registry: PUBLIC_REGISTRY,
                latestVersion: TO, reasons: state.reasons }] }),
            snapshot: async () => ({ bundles: state.bundle ? [clone(state.bundle)] : [], rows: state.bundle ? [{ patchId: rows[0].id }] : [] }),
            fingerprint: bundle => bundle ? hash(JSON.stringify(bundle)) : '<missing>',
            lineageOf(bundle) {
                const ref = identities.get(NAME);
                return ref && bundle?.version === ref.version && archiveKey(root, bundle.source) === ref.archiveKey ? ref : null;
            },
            archiveRoot(bundle, reference) { return archiveKey(root, bundle?.source) === reference.archiveKey ? root : null; },
            expectedHostState: bundle => ({ verified: !!bundle?.enabled, status: 'active', activeRows: 1, totalRows: 1 }),
            verifyRunningGeneration: async (_, ref) => state.generation === ref.runtimeGeneration.generation
                && (ref.version !== TO || state.verifyNextRuntime),
            unionPair: (bundle, version) => bundle?.version === FROM && version === TO,
            taskGate: { run: (work, { signal }) => work(signal) },
            probeLocks: async () => ({ files: [] }),
            hostStep: (_, work) => work(),
            completeResult: async value => value,
            ownedTarget: async item => state.bundle?.version === item.to && archiveKey(root, state.bundle.source) === item.nextReference.archiveKey,
            recoveryFor: name => identities.recovery(name),
            async recordRestartHandoff(item, ref, installMode) {
                // Synthetic process lifetimes are held by the queue. No real process PID is probed.
                await writePendingRestart(restartRoot, { name: item.name, from: item.from, to: item.to, enabled: item.enabled,
                    registry: item.registry, nextReference: item.nextReference, previousReference: item.previousReference,
                    rows: ref.rows, installMode, queueId: item.queueId, superseded: item.baseline.reference });
                item.restartHandoff = true;
            },
            unionStager: {
                root, reopen, verify: reopen,
                reference: ({ archivePath: _discard, ...ref }) => ref,
                async verifyBaseline(baseline) {
                    await fileMatches(installed, baseline.reference.sha256, 'union-current-dependency-changed');
                },
                async verifyInstalledArchive(ref) {
                    await fileMatches(installed, ref.sha256, 'union-installed-bytes');
                },
                async stageCompactPair(options) {
                    assert.equal(options.name, NAME);
                    assert.equal(options.from, FROM);
                    assert.equal(options.to, TO);
                    assert.deepEqual(options.knownReference, current.ref);
                    return { next: await reopen(next.ref), previous: await reopen(previous.ref), baseline: { kind: 'union', reference: clone(current.ref),
                        dependencyEvidence: { digest: digest('5'), layoutDigest: digest('c') } } };
                },
            },
            unionRetention: {
                async remember(...refs) { maintenance.push(refs.map(ref => ref.archiveKey)); await identities.recordUnionSuccess(...refs); },
                async collect() {},
            },
            manager: {
                async removeBundle(name) {
                    assert.equal((await queue.read()).phase, 'running');
                    assert.equal(identities.recovery(NAME)?.dispatchStarted, true);
                    calls.push(['remove', name]);
                    if (removeOutcome === 'missing') return undefined;
                    state.bundle = null;
                    return { application: removeOutcome, changed: true, ...(removeOutcome === 'restart-required' ? { restartReason: 'unmanaged-plugin' } : {}) };
                },
                async installBundle(path, options) {
                    const target = fixtures.find(({ ref }) => archivePath(root, ref.archiveKey) === path);
                    assert(target);
                    assert.equal(options.saveExact, true);
                    assert.equal(options.enabled, true);
                    assert.deepEqual(options.expected, { name: NAME, version: target.ref.version });
                    calls.push(['install', target.ref.version]);
                    if (installOutcome === 'missing') return undefined;
                    await writeFile(installed, await readFile(path));
                    state.bundle = bundleOf(target.ref);
                    if (removeOutcome !== 'restart-required' && installOutcome === 'applied') state.generation = target.ref.runtimeGeneration.generation;
                    return { application: installOutcome, changed: true };
                },
            },
        };
        const coordinator = new UnionRestartCoordinator(service, queue);
        const resume = () => coordinator.resume((record, beforeClear, signal) => resumePendingRestart(service, record, beforeClear, signal));
        async function schedule() {
            const offer = await coordinator.prepare(NAME, TO);
            return coordinator.confirm(offer.ticket);
        }
        return { coordinator, service, resume, schedule, queue, identities };
    }
    const markGone = runtime => { gone.add(runtime.hostPid); gone.add(runtime.desktopPid); };
    return { start, markGone, gone, state, calls, maintenance, current, next, previous, installed, restartRoot,
        tamperTarget: () => writeFile(archivePath(root, next.ref.archiveKey), 'corrupt staged bytes') };
}

test('schedule requires a reviewed exact offer; only a fresh Desktop and Host dispatch once', async t => {
    const f = await fixture(t), origin = await f.start();
    f.state.reasons = ['union-retention-limit', 'identity-store-unverified'];
    await assert.rejects(origin.coordinator.prepare(NAME, TO), { code: 'version-not-admitted' });
    f.state.reasons = ['union-retention-limit'];
    await assert.rejects(origin.coordinator.prepare(NAME, '0.41.1'), { code: 'version-not-admitted' });
    const offer = await origin.coordinator.prepare(NAME, TO);
    assert.equal(await origin.queue.read(), null, 'review is not durable authorization');
    assert.deepEqual(f.calls, []);
    const scheduled = await origin.coordinator.confirm(offer.ticket);
    assert.equal(scheduled.phase, 'queued');
    assert.equal(scheduled.to, TO);
    assert.deepEqual(await readFile(f.installed), f.current.bytes);
    await assert.rejects(origin.coordinator.confirm(offer.ticket), { code: 'stale-confirmation' });
    await origin.resume();
    f.gone.add(ORIGINAL.hostPid);
    await (await f.start({ ...FRESH, desktopPid: ORIGINAL.desktopPid })).resume();
    await (await f.start(FRESH)).resume();
    assert.deepEqual(f.calls, []);
    assert.equal((await origin.queue.read()).phase, 'queued');
    f.markGone(ORIGINAL);
    const fresh = await f.start(FRESH);
    await fresh.resume();
    assert.deepEqual(f.calls, [['remove', NAME], ['install', TO]]);
    assert.equal((await fresh.coordinator.status()).outcome, 'applied');
    assert.equal(fresh.identities.get(NAME).archiveKey, f.next.ref.archiveKey);
    assert.equal(fresh.identities.recovery(NAME), undefined);
    assert.deepEqual(f.maintenance, [[f.next.ref.archiveKey, f.previous.ref.archiveKey, f.current.ref.archiveKey]]);
    await fresh.resume();
    assert.equal(f.calls.length, 2, 'applied authorization never repeats');
});

test('expired and cancelled confirmations cannot write an installation', async t => {
    const f = await fixture(t), origin = await f.start();
    const offer = await origin.coordinator.prepare(NAME, TO);
    f.state.now = Date.parse(offer.expiresAt);
    await assert.rejects(origin.coordinator.confirm(offer.ticket), { code: 'stale-confirmation' });
    assert.equal(await origin.queue.read(), null);
    const scheduled = await origin.schedule();
    const cancelled = await origin.coordinator.cancel(scheduled.id);
    assert.equal(cancelled.outcome, 'cancelled');
    f.markGone(ORIGINAL);
    await (await f.start(FRESH)).resume();
    assert.deepEqual(f.calls, []);
    assert.deepEqual(await readFile(f.installed), f.current.bytes);
});

test('any Host/runtime/version/archive drift aborts before the official manager', async t => {
    for (const [label, reason, alter] of [
        ['runtime', 'union-restart-runtime-changed', async f => { f.state.runtimeVersion = '0.2.2-rc.6'; }],
        ['installed version', 'state-changed', async f => { f.state.bundle.version = '0.40.1'; }],
        ['installed bytes', 'union-current-dependency-changed', f => writeFile(f.installed, 'corrupt installed bytes')],
        ['staged target bytes', 'union-staged-package-changed', f => f.tamperTarget()],
        ['current namespace', 'union-restart-current-unverified', async f => { f.state.generation = 'g/' + 'f'.repeat(32); }],
    ]) await t.test(label, async t => {
        const f = await fixture(t), origin = await f.start();
        await origin.schedule();
        await alter(f);
        f.markGone(ORIGINAL);
        const fresh = await f.start(FRESH);
        await fresh.resume();
        const result = await fresh.coordinator.status();
        assert.equal(result.outcome, 'failed');
        assert.equal(result.reason, reason);
        assert.deepEqual(f.calls, []);
        assert.deepEqual(f.maintenance, []);
        assert.equal(fresh.identities.recovery(NAME), undefined);
    });
});

test('a lost remove/install response or unverified applied response stays unknown without cleanup or resend', async t => {
    for (const [label, options, calls, reason] of [
        ['remove response missing', { removeOutcome: 'missing' }, [['remove', NAME]], 'union-generation-outcome-unknown'],
        ['install response missing', { installOutcome: 'missing' }, [['remove', NAME], ['install', TO]], 'union-generation-outcome-unknown'],
        ['new namespace not verified', {}, [['remove', NAME], ['install', TO]], 'union-generation-state-unverified'],
    ]) await t.test(label, async t => {
        const f = await fixture(t, options), origin = await f.start();
        const requested = await origin.schedule();
        f.markGone(ORIGINAL);
        f.state.verifyNextRuntime = label !== 'new namespace not verified';
        const fresh = await f.start(FRESH);
        await fresh.resume();
        assert.deepEqual(f.calls, calls);
        const result = await fresh.coordinator.status();
        assert.equal(result.id, requested.id);
        assert.equal(result.outcome, 'unknown');
        assert.equal(result.reason, reason);
        assert.deepEqual(f.maintenance, []);
        assert.equal(fresh.identities.recovery(NAME)?.status, 'unknown');
        f.markGone(FRESH);
        const later = await f.start(LATER);
        await later.resume();
        assert.deepEqual(f.calls, calls);
        await assert.rejects(later.coordinator.prepare(NAME, TO), { code: 'union-restart-pending' });
    });
});

test('an unmanaged removal writes the target but only the second fresh Desktop can verify it', async t => {
    const f = await fixture(t, { removeOutcome: 'restart-required' }), origin = await f.start();
    const requested = await origin.schedule();
    f.markGone(ORIGINAL);
    const fresh = await f.start(FRESH);
    await fresh.resume();
    assert.deepEqual(f.calls, [['remove', NAME], ['install', TO]]);
    assert.deepEqual(await readFile(f.installed), f.next.bytes);
    assert.deepEqual(f.maintenance, []);
    assert.equal((await fresh.coordinator.status()).outcome, 'restart-required');
    assert.equal((await readPendingRestart(f.restartRoot, { strict: true })).queueId, requested.id);
    f.state.generation = f.next.ref.runtimeGeneration.generation;
    await fresh.resume();
    f.gone.add(FRESH.hostPid);
    await (await f.start(LATER)).resume();
    assert.equal((await fresh.coordinator.status()).outcome, 'restart-required');
    f.markGone(FRESH);
    const later = await f.start(LATER);
    await later.resume();
    assert.equal((await later.coordinator.status()).outcome, 'applied');
    assert.equal(await readPendingRestart(f.restartRoot, { strict: true }), null);
    assert.equal(later.identities.recovery(NAME), undefined);
    assert.deepEqual(f.maintenance, [[f.next.ref.archiveKey, f.previous.ref.archiveKey, f.current.ref.archiveKey]]);
    assert.deepEqual(f.calls, [['remove', NAME], ['install', TO]], 'verification must not reinstall or remove a verified target');
});
