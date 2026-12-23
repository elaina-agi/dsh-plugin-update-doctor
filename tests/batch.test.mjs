import test from 'node:test';
import assert from 'node:assert/strict';
import { serviceFixture } from './helpers/service-fixture.mjs';
import { TaskGate } from '../lib/task-gate.js';
import { readPendingRestarts, readRestartResult, writePendingRestarts } from '../lib/restart-lane.js';

test('batch confirmation binds preflight archives before one official registry handoff per plugin', async t => {
    const { service, calls } = await serviceFixture(t, { names: ['plugin-a', 'plugin-b'] });
    const plan = await service.prepareBatch(['plugin-a', 'plugin-b'].map(name => ({ name, version: '1.1.0' })));
    assert.deepEqual(calls, []); assert(plan.items.every(item => item.registry === 'https://registry.npmjs.org' && item.nextReference.sha256 && item.previousReference.sha256));
    const started = await service.commit(plan.ticket); await service.jobs.get(started.operationId).work;
    const result = service.operation(started.operationId).record;
    assert.equal(result.outcome, 'applied'); assert(result.items.every(item => item.status === 'updated' && item.verification.package.status === 'verified' && item.verification.host.status === 'active'));
    for (const item of result.items) {
        for (const key of ['verifyBeforeMs', 'hostMs', 'verifyAfterMs']) assert(Number.isSafeInteger(item[key]) && item[key] >= 0, `missing ${key}`);
        assert.equal(item.verifyBeforeMs + item.hostMs + item.verifyAfterMs, item.ms, 'phases add up to the item duration');
        assert.equal(item.hostStartedAt, undefined, 'internal markers are not persisted');
    }
    for (const key of ['scanMs', 'planningMs', 'prepareMs', 'waitMs', 'executionMs', 'commitMs', 'totalMs']) assert(Number.isSafeInteger(result.timings[key]) && result.timings[key] >= 0, `missing safe timing ${key}`);
    assert(result.timings.totalMs >= result.timings.commitMs);
    const report = await service.report('plugin-a', started.operationId);
    assert.equal(report.operations[0].timings.scanMs, result.timings.scanMs);
    assert.deepEqual(calls.filter(call=>call[0]==='update').map(call=>call.slice(0,2)),[['update','plugin-a@1.1.0'],['update','plugin-b@1.1.0']]);
    assert(result.items.every(item=>item.installMode==='registry-spec' && item.verification.source.officialVersionCheckEligible));
});
test('Host activation failure restores old registry spec, keeps first failure and skips later targets', async t => {
    const { service, calls } = await serviceFixture(t, { names: ['plugin-a', 'plugin-b'], failTarget: true });
    const plan = await service.prepareBatch(['plugin-a', 'plugin-b'].map(name => ({ name, version: '1.1.0' })));
    const started = await service.commit(plan.ticket); await service.jobs.get(started.operationId).work;
    const result = service.operation(started.operationId).record;
    assert.equal(result.outcome, 'failed'); assert.equal(result.items[0].status, 'failed'); assert.equal(result.items[0].restore.application, 'applied'); assert.equal(result.items[1].status, 'skipped');
    assert(!calls.some(call => call[1]?.includes('plugin-b')));
    const restore = calls.find(call => call[1] === 'plugin-a@1.0.0'); assert(restore); assert.notEqual(restore[2], started.operationId);
    assert.equal(service.recoveryFor('plugin-a'), undefined);
    assert.equal(service.store.list('plugin-a')[0].result.application, 'failed');
});

test('user cancel while waiting is cancelled, not a preflight failure or a Host claim', async t => {
    const waiting = Promise.withResolvers(), held = Promise.withResolvers();
    const gate = new TaskGate({ list: () => [{ status: 'running', whenIdle: () => held.promise }] }, { timeoutMs: 5000 });
    const run = gate.run.bind(gate);
    gate.run = (operation, options) => run(operation, { ...options, onWaiting: state => { options.onWaiting(state); waiting.resolve(); } });
    const { service, calls } = await serviceFixture(t, { gate });
    const plan = await service.prepareBatch([{ name: 'sample-plugin', version: '1.1.0' }]);
    const { operationId } = await service.commit(plan.ticket);
    try {
        await waiting.promise;
        assert.deepEqual(service.cancelWait(operationId), { cancelled: true });
        await service.jobs.get(operationId).work;
        const record = service.operation(operationId).record;
        assert.equal(record.outcome, 'cancelled');
        assert.equal(record.failurePhase, undefined);
        assert.equal(record.errorCode, 'waiting-cancelled');
        assert(Number.isFinite(Date.parse(record.finishedAt)));
        assert.equal(record.items[0].status, 'skipped');
        assert.deepEqual(calls, []);
        assert.equal((await service.report('sample-plugin', operationId)).operations[0].outcome, 'cancelled');
    } finally { held.resolve(); }
});

test('a failure after task handoff is not called a completed preflight refusal or retried', async t => {
    const { service, calls } = await serviceFixture(t, { gate: { run: async () => { throw Error('task-gate-disposed'); } } });
    const plan = await service.prepareBatch([{ name: 'sample-plugin', version: '1.1.0' }]);
    const { operationId } = await service.commit(plan.ticket);
    await service.jobs.get(operationId).work;
    const record = service.operation(operationId).record;
    assert.equal(record.outcome, 'unknown');
    assert.equal(record.failurePhase, undefined);
    assert.equal(record.errorCode, 'task-gate-disposed');
    assert(Number.isFinite(Date.parse(record.finishedAt)));
    assert.deepEqual(calls, []);
});

test('each completed item measures only its own work; the lock failure retains a safe diagnostic', async t => {
    const { service, manager, calls } = await serviceFixture(t, { names: ['plugin-a', 'plugin-b', 'plugin-c'] });
    let now = Date.parse('2026-01-01T00:00:00.000Z');
    service.now = () => now;
    const update = manager.updateBundle.bind(manager);
    manager.updateBundle = async (...args) => { now += 27; return update(...args); };
    service.probeLocks = async dir => {
        if (!dir.endsWith('plugin-b')) return { files: [] };
        now += 413;
        return { status: 'checked', files: [{ path: 'C:\\owned-sensitive\\bundle.js', probe: 'sharing-violation' }] };
    };
    const plan = await service.prepareBatch(['plugin-a', 'plugin-b', 'plugin-c'].map(name => ({ name, version: '1.1.0' })));
    const { operationId } = await service.commit(plan.ticket);
    await service.jobs.get(operationId).work;
    const record = service.operation(operationId).record;
    assert.equal(record.outcome, 'failed');
    assert.deepEqual(record.items.map(item => [item.status, item.ms]), [['updated', 27], ['failed', 413], ['skipped', undefined]]);
    assert.deepEqual(calls.filter(call => call[0] === 'update').map(call => call[1]), ['plugin-a@1.1.0']);
    const report = await service.report('plugin-b', operationId);
    assert.equal(report.operations[0].items[0].diagnostic, 'file-sharing-conflict-observed');
    assert.equal(report.operations[0].items[0].ms, 413);
    assert(!JSON.stringify(report).includes('owned-sensitive'));
});

test('verified restart-required updates continue the remaining batch and settle together after restart', async t => {
    const { service, manager, calls } = await serviceFixture(t, { names: ['plugin-a', 'plugin-b', 'plugin-c'] });
    const update = manager.updateBundle.bind(manager);
    manager.updateBundle = async (name, version, options) => {
        const answer = await update(name, version, options);
        if (name === 'plugin-a' || name === 'plugin-b') {
            return { ...answer, result: { ...answer.result, application: 'restart-required', changed: true, restartReason: 'unmanaged-plugin' } };
        }
        return answer;
    };
    const plan = await service.prepareBatch(['plugin-a', 'plugin-b', 'plugin-c'].map(name => ({ name, version: '1.1.0' })));
    const { operationId } = await service.commit(plan.ticket);
    await service.jobs.get(operationId).work;
    const record = service.operation(operationId).record;

    assert.equal(record.outcome, 'restart-required');
    assert.deepEqual(record.items.map(item => [item.name, item.status]), [
        ['plugin-a', 'restart-required'],
        ['plugin-b', 'restart-required'],
        ['plugin-c', 'updated'],
    ]);
    assert.deepEqual(calls.filter(call => call[0] === 'update').map(call => call[1]), ['plugin-a@1.1.0', 'plugin-b@1.1.0', 'plugin-c@1.1.0']);
    assert.equal(record.items[0].recoveryId, undefined, 'a verified restart handoff must not offer failure recovery');
    assert.equal(record.items[1].recoveryId, undefined);

    const pending = await readPendingRestarts(service.restartRoot);
    assert.deepEqual(pending.map(entry => [entry.name, entry.installMode]), [
        ['plugin-a', 'registry-spec'],
        ['plugin-b', 'registry-spec'],
    ]);
    const listedBeforeRestart = await service.list();
    assert.equal(listedBeforeRestart.restart.pendingItems.length, 2);
    for (const name of ['plugin-a', 'plugin-b']) {
        const entry = listedBeforeRestart.bundles.find(bundle => bundle.name === name);
        assert.equal(entry.canUpdate, false);
        assert.equal(entry.canRestore, false);
        assert(entry.reasons.includes('restart-handoff-pending'), `${name} should explain pending restart, not unknown error`);
    }

    // Simulate a fresh DSH process by removing originPid from the persisted pending records.
    await writePendingRestarts(service.restartRoot, pending.map(({ originPid: _pid, ...entry }) => entry));
    const resumed = await service.resumePendingRestart();
    assert.equal(resumed.outcome, 'applied');
    assert.deepEqual(resumed.items.map(entry => [entry.name, entry.outcome]), [
        ['plugin-a', 'applied'],
        ['plugin-b', 'applied'],
    ]);
    assert.deepEqual(await readPendingRestarts(service.restartRoot), []);
    assert.equal((await readRestartResult(service.restartRoot)).items.length, 2);

    const listedAfterRestart = await service.list();
    for (const name of ['plugin-a', 'plugin-b']) {
        const entry = listedAfterRestart.bundles.find(bundle => bundle.name === name);
        assert.equal(entry.canUpdate, true);
        assert.equal(entry.canRollback, true);
        assert.equal(entry.rollbackVersion, '1.0.0');
    }
});

test('a real failure after an earlier restart-required still stops later targets and marks the batch failed', async t => {
    const { service, manager, calls } = await serviceFixture(t, { names: ['plugin-a', 'plugin-b', 'plugin-c'] });
    const update = manager.updateBundle.bind(manager);
    manager.updateBundle = async (name, version, options) => {
        if (name === 'plugin-a') {
            const answer = await update(name, version, options);
            return { ...answer, result: { ...answer.result, application: 'restart-required', changed: true, restartReason: 'unmanaged-plugin' } };
        }
        if (name === 'plugin-b') {
            calls.push(['update', `${name}@${version}`, options?.requestId]);
            return {
                from: '1.0.0', to: version,
                result: { application: 'failed', stage: 'enable', changed: true, error: { code: 'operation-error', diagnostic: 'activation crashed' } },
                restore: { application: 'applied', stage: 'install', changed: true },
            };
        }
        return update(name, version, options);
    };
    const plan = await service.prepareBatch(['plugin-a', 'plugin-b', 'plugin-c'].map(name => ({ name, version: '1.1.0' })));
    const { operationId } = await service.commit(plan.ticket);
    await service.jobs.get(operationId).work;
    const record = service.operation(operationId).record;

    assert.equal(record.outcome, 'failed', 'a failed item must never be masked by an earlier restart-required item');
    assert.deepEqual(record.items.map(item => [item.name, item.status]), [
        ['plugin-a', 'restart-required'],
        ['plugin-b', 'failed'],
        ['plugin-c', 'skipped'],
    ]);
    assert(!calls.some(call => call[1]?.includes('plugin-c')));
    const pending = await readPendingRestarts(service.restartRoot);
    assert.deepEqual(pending.map(entry => entry.name), ['plugin-a']);
});

test('an unapplied restart-required result (changed: false) still stops remaining items', async t => {
    const { service, manager, calls } = await serviceFixture(t, { names: ['plugin-a', 'plugin-b'] });
    const update = manager.updateBundle.bind(manager);
    manager.updateBundle = async (name, version, options) => {
        if (name === 'plugin-a') {
            calls.push(['update', `${name}@${version}`, options?.requestId]);
            return { from: '1.0.0', to: version, result: { application: 'restart-required', stage: 'remove', changed: false, restartReason: 'no-hmr' } };
        }
        return update(name, version, options);
    };
    const plan = await service.prepareBatch(['plugin-a', 'plugin-b'].map(name => ({ name, version: '1.1.0' })));
    const { operationId } = await service.commit(plan.ticket);
    await service.jobs.get(operationId).work;
    const record = service.operation(operationId).record;

    assert.equal(record.outcome, 'restart-required');
    assert.deepEqual(record.items.map(item => [item.name, item.status]), [
        ['plugin-a', 'restart-required'],
        ['plugin-b', 'skipped'],
    ]);
    assert.deepEqual(await readPendingRestarts(service.restartRoot), []);
});
