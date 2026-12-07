import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
    UnionRestartQueue, UNION_RESTART_MAX_AGE_MS, desktopUnionRestartRuntime, unionRestartProcessGone,
} from '../lib/union-restart-queue.js';

const registry = 'https://registry.npmjs.org';
const name = 'dsh-union-search';
const sha = value => value.repeat(64);
const OLD = Object.freeze({ hostPid: 300101, desktopPid: 300102 });
const FRESH = Object.freeze({ hostPid: 300103, desktopPid: 300104 });
const LATER = Object.freeze({ hostPid: 300105, desktopPid: 300106 });
const when = Date.UTC(2026, 0, 2);

function reference(version, number) {
    const digit = String(number);
    const stageKey = `${digit.repeat(8)}-1111-4111-8111-111111111111`;
    return {
        name, version, origin: registry, originalRegistry: registry, installMode: 'union-generation',
        archiveKey: stageKey + '/package.tgz', sha256: sha(digit), originalSha256: sha(version === '0.41.2' ? 'c' : 'b'),
        integrity: 'sha512-' + Buffer.alloc(64, number).toString('base64'),
        manifest: { name, version, description: 'private fixture detail' }, rows: [{ id: 'web-search-free', name }], overrides: [],
        runtimeGeneration: {
            policy: 'isolated-js-v1', kind: 'union-dependency', source: 'derived-local-generation-not-npm',
            generation: 'g/' + digit.repeat(32), moduleAliases: [], originalRuntimeBytesPreserved: true,
            legacyRootResourcesPreserved: true, stageKey, evidenceKey: stageKey + '/union-evidence.json', evidenceSha256: sha('1'),
            routePolicy: 2, contractDigest: sha('a'), rootOriginalVersion: '0.11.0', rootOriginalSha256: sha('d'),
            retained: [], inventoryDigest: sha('7'), layoutDigest: sha('8'),
            dependencyEvidence: { digest: sha('6'), publicProofDigest: sha('5'), topDigest: sha('9'), layoutDigest: sha('8'), packageCount: 0, fileCount: 0 },
        },
    };
}
function plan() {
    const current = reference('0.40.0', 1), nextReference = reference('0.41.2', 2), previousReference = reference('0.40.0', 3);
    const retained = ref => ({ generation: ref.runtimeGeneration.generation, version: ref.version, originalSha256: ref.originalSha256,
        dependencyDigest: ref.runtimeGeneration.dependencyEvidence.digest, layoutDigest: ref.runtimeGeneration.layoutDigest, inventoryDigest: sha('2') });
    nextReference.runtimeGeneration.retained.push(retained(current));
    previousReference.runtimeGeneration.retained.push(retained(current), retained(nextReference));
    return {
        name, from: '0.40.0', to: '0.41.2', enabled: true, nextReference, previousReference,
        baseline: { kind: 'union', reference: current, dependencyEvidence: { digest: sha('6'), layoutDigest: sha('8') } },
        fingerprint: sha('f'), contractDigest: sha('a'), runtimeVersion: '0.2.2-rc.5',
    };
}
async function fixture(t) {
    const path = await mkdtemp(join(tmpdir(), 'doctor-union-restart-test-'));
    t.after(() => rm(path, { recursive: true, force: true }));
    const gone = new Set(), root = join(path, 'union-restart');
    const clock = { value: when };
    return { root, gone, clock, queue: (runtime = OLD, options = {}) => new UnionRestartQueue(root, {
        runtime, isGone: pid => gone.has(pid), now: () => clock.value, ...options,
    }) };
}
function assertNoPrivateKeys(value) {
    const json = JSON.stringify(value);
    assert.doesNotMatch(json, /Pid|fingerprint|archiveKey|runtimeGeneration|fixture detail|baseline|originalRegistry|previousReference/);
}

test('installed Desktop launch shape is required, and liveness probes use only signal zero', () => {
    const exe = join(tmpdir(), 'installed-desktop-fixture', 'DeepSeek Harness.exe');
    const runtime = join(exe, '..', 'resources', 'app.asar', 'dsh');
    const modules = join(runtime, 'node_modules', '@deepseek-ai');
    const home = join(tmpdir(), 'doctor-profile-fixture');
    const profile = { name: 'desktop', home, dir: join(home, 'profiles', 'desktop'), installAnchor: join(modules, 'dsh', 'package.json') };
    const host = { platform: 'win32', versions: { electron: '44.7.0' }, connected: true, send() {}, pid: OLD.hostPid, ppid: OLD.desktopPid,
        execPath: exe, argv: [exe, join(modules, 'dsh-desktop-host', 'lib', 'index.js'), runtime, profile.dir] };
    assert.deepEqual(desktopUnionRestartRuntime(profile, host), OLD);
    for (const no of [{ ...host, connected: false }, { ...host, platform: 'darwin' }, { ...host, argv: [exe, join(modules, 'dsh-desktop-host', 'lib', 'cli.js'), runtime, profile.dir] }]) {
        assert.equal(desktopUnionRestartRuntime(profile, no), null);
    }
    assert.equal(desktopUnionRestartRuntime({ ...profile, installAnchor: join(home, 'package.json') }, host), null);
    for (const code of ['ESRCH', 'EPERM', 'EINVAL']) {
        assert.equal(unionRestartProcessGone(OLD.hostPid, (pid, signal) => {
            assert.equal(pid, OLD.hostPid);
            assert.equal(signal, 0);
            throw Object.assign(new Error(code), { code });
        }), code === 'ESRCH');
    }
    assert.equal(unionRestartProcessGone(0, () => assert.fail('invalid PID probed')), false);
    assert.equal(unionRestartProcessGone(OLD.hostPid, () => {}), false);
});

test('claim needs both original processes proven gone and a distinct Desktop plus Host', async t => {
    const { queue, gone } = await fixture(t);
    const initial = await queue().enqueue(plan());
    assert.equal(initial.phase, 'queued');
    assertNoPrivateKeys(initial);
    assert.equal(await queue().claim(), null);
    assert.equal(await queue(null).claim(), null);
    gone.add(OLD.hostPid);
    assert.equal(await queue(FRESH).claim(), null);
    gone.add(OLD.desktopPid);
    assert.equal(await queue({ ...FRESH, desktopPid: OLD.desktopPid }).claim(), null);
    assert.equal(await queue({ hostPid: OLD.desktopPid, desktopPid: FRESH.desktopPid }).claim(), null);
    const [one, two] = await Promise.all([queue(FRESH).claim(), queue(FRESH).claim()]);
    assert.equal([one, two].filter(Boolean).length, 1);
    const claimed = one ?? two;
    assert.equal(claimed.id, initial.id);
    assert.equal(claimed.phase, 'running');
    assert.deepEqual(claimed.executor, FRESH);
    assert.equal((await queue().read()).plan.nextReference.version, '0.41.2');
    await assert.rejects(queue(FRESH).cancel(initial.id), { code: 'union-restart-not-queued' });
    await assert.rejects(queue(LATER).finish(initial.id, { outcome: 'applied' }), { code: 'union-restart-not-running' });
    const final = await queue(FRESH).finish(initial.id, { outcome: 'applied', reason: '\\server\\private data' });
    assert.equal(final.outcome, 'applied');
    assert.equal(final.reason, undefined);
    assertNoPrivateKeys(final);
});

test('racing enqueue calls are exclusive and cancel never touches an unknown ID', async t => {
    const { queue, root } = await fixture(t);
    const results = await Promise.allSettled([queue().enqueue(plan()), queue().enqueue(plan())]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.find(result => result.status === 'rejected').reason.code, 'union-restart-pending');
    const req = await queue().status();
    await assert.rejects(queue().cancel('other'), { code: 'union-restart-not-queued' });
    assert.equal((await queue().cancel(req.id)).outcome, 'cancelled');
    assert.notEqual((await queue().enqueue(plan())).id, req.id);
    assert.deepEqual(await readdir(root), ['request.json']);
});

test('stale confirmation expires exactly at 24h; cancellation and expiry never dispatch', async t => {
    const { queue, gone, clock } = await fixture(t);
    const req = await queue().enqueue(plan());
    clock.value += UNION_RESTART_MAX_AGE_MS;
    gone.add(OLD.hostPid);
    gone.add(OLD.desktopPid);
    assert.equal((await queue().status()).reason, 'union-restart-expired');
    assert.equal(await queue(FRESH).claim(), null);
    const expired = await queue().read();
    assert.equal(expired.id, req.id);
    assert.equal(expired.outcome, 'cancelled');
    assert.equal(expired.executor, undefined);
    assert.equal(expired.reason, 'union-restart-expired');
    assert.notEqual((await queue(FRESH).enqueue(plan())).id, req.id);
});

test('crash after claiming never resends and retained evidence cannot be overwritten', async t => {
    const { queue, gone } = await fixture(t);
    const req = await queue().enqueue(plan());
    gone.add(OLD.hostPid);
    gone.add(OLD.desktopPid);
    await queue(FRESH).claim();
    gone.add(FRESH.hostPid);
    assert.equal((await queue(LATER).status()).outcome, 'unknown');
    assert.equal(await queue(LATER).claim(), null);
    const interrupted = await queue(LATER).read();
    assert.equal(interrupted.id, req.id);
    assert.deepEqual(interrupted.plan, plan());
    assert.equal(interrupted.outcome, 'unknown');
    assert.equal(interrupted.reason, 'union-restart-interrupted');
    await assert.rejects(queue(LATER).enqueue(plan()), { code: 'union-restart-pending' });
});

test('disk-written restart-required can be settled only after another verified restart', async t => {
    const { queue, gone } = await fixture(t);
    const req = await queue().enqueue(plan());
    gone.add(OLD.hostPid);
    gone.add(OLD.desktopPid);
    await queue(FRESH).claim();
    await queue(FRESH).finish(req.id, { outcome: 'restart-required', reason: 'unmanaged-plugin' });
    await assert.rejects(queue(FRESH).enqueue(plan()), { code: 'union-restart-pending' });
    assert.equal(await queue(FRESH).canVerifyHandoff(req.id), false);
    await assert.rejects(queue(FRESH).finish(req.id, { outcome: 'applied' }), { code: 'union-restart-not-running' });
    gone.add(FRESH.hostPid);
    assert.equal(await queue(LATER).canVerifyHandoff(req.id), false);
    await assert.rejects(queue(LATER).finish(req.id, { outcome: 'applied' }), { code: 'union-restart-not-running' });
    gone.add(FRESH.desktopPid);
    assert.equal(await queue(LATER).canVerifyHandoff('other'), false);
    assert.equal(await queue(LATER).canVerifyHandoff(req.id), true);
    assert.equal((await queue(LATER).read()).outcome, 'restart-required');
    const done = await queue(LATER).finish(req.id, { outcome: 'applied' });
    assert.equal(done.outcome, 'applied');
    assert.equal(done.reason, undefined);
});

test('a dead running executor can settle an independently verified disk handoff, never resend it', async t => {
    const { queue, gone } = await fixture(t);
    const req = await queue().enqueue(plan());
    gone.add(OLD.hostPid);
    gone.add(OLD.desktopPid);
    await queue(FRESH).claim();
    gone.add(FRESH.hostPid);
    gone.add(FRESH.desktopPid);
    assert.equal(await queue(LATER).canVerifyHandoff(req.id), true);
    assert.equal((await queue(LATER).read()).phase, 'running');
    await assert.rejects(queue(LATER).finish(req.id, { outcome: 'applied' }), { code: 'union-restart-not-running' });
    const done = await queue(LATER).finish(req.id, { outcome: 'rolled-back', verifiedHandoff: true });
    assert.equal(done.outcome, 'rolled-back');
    assert.equal(await queue(LATER).claim(), null);
});

test('journal refuses unbound plans, untrusted refs and corrupt or oversized persisted records', async t => {
    const { queue, root } = await fixture(t);
    await assert.rejects(queue(null).enqueue(plan()), { code: 'union-restart-unavailable' });
    for (const edit of [
        value => { value.arbitraryPath = 'C:/outside'; }, value => { value.to = '0.39.0'; },
        value => { value.previousReference.archiveKey = value.baseline.reference.archiveKey; },
        value => { value.baseline.dependencyEvidence.digest = sha('2'); }, value => { value.nextReference.version = '0.42.0'; },
        value => { value.fingerprint = 'fingerprint in raw clear text'; }, value => { value.contractDigest = sha('e'); },
    ]) {
        const next = plan(); edit(next);
        await assert.rejects(queue().enqueue(next), /union-/);
    }
    await assert.rejects(queue(OLD, { validatePlan: () => false }).enqueue(plan()), { code: 'union-restart-plan-invalid' });
    assert.equal(await queue().status(), null);
    await queue().enqueue(plan());
    const file = join(root, 'request.json');
    const altered = JSON.parse(await readFile(file, 'utf8'));
    altered.plan.nextReference.version = '0.42.0';
    await writeFile(file, JSON.stringify(altered));
    await assert.rejects(queue(FRESH).claim(), { code: 'union-restart-record-invalid' });
    await assert.rejects(queue().enqueue(plan()), { code: 'union-restart-record-invalid' });
    await writeFile(file, Buffer.alloc(1024 * 1024 + 1));
    await assert.rejects(queue().status(), { code: 'union-restart-store-untrusted' });
});
