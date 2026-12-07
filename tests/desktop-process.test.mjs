import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopProcessGone, desktopRuntimeExited, distinctDesktopRuntimes, sameDesktopRuntime, validDesktopRuntime } from '../lib/desktop-process.js';

const original = Object.freeze({ hostPid: 101, desktopPid: 102 });
const fresh = Object.freeze({ hostPid: 201, desktopPid: 202 });

function osError(code) {
    return Object.assign(new Error(code), { code });
}

test('runtime facts are exactly two distinct positive int32 PIDs in a plain data object', () => {
    assert.equal(validDesktopRuntime(original), true);
    assert.equal(validDesktopRuntime({ hostPid: 1, desktopPid: 0x7fff_ffff }), true);
    const invalid = [null, undefined, [], '101,102', { hostPid: 101 }, { ...original, version: 1 }, { ...original, [Symbol()]: 1 },
        { ...original, desktopPid: 101 }, { ...original, hostPid: '101' }, { ...original, hostPid: -101 },
        { ...original, hostPid: 0 }, { ...original, hostPid: 0x8000_0000 }, { ...original, hostPid: 1.5 },
        { ...original, hostPid: NaN }, { ...original, hostPid: Infinity }, Object.create(original),
        Object.assign(Object.create(null), original), Object.defineProperty({ hostPid: 101 }, 'desktopPid', { value: 102 }),
        { hostPid: 101, get desktopPid() { assert.fail('validation must not run a getter'); } }];
    for (const value of invalid) assert.equal(validDesktopRuntime(value), false);
    const { proxy, revoke } = Proxy.revocable(original, {});
    revoke();
    assert.equal(validDesktopRuntime(proxy), false);
});

test('same runtime compares both role-specific PIDs, never two invalid facts', () => {
    assert.equal(sameDesktopRuntime(original, { desktopPid: 102, hostPid: 101 }), true);
    assert.equal(sameDesktopRuntime(original, { hostPid: 102, desktopPid: 101 }), false);
    assert.equal(sameDesktopRuntime(original, { hostPid: 101, desktopPid: 201 }), false);
    assert.equal(sameDesktopRuntime(null, null), false);
});

test('liveness probe uses signal zero; only ESRCH proves a valid PID is gone', () => {
    const calls = [];
    const probe = (pid, signal) => { calls.push([pid, signal]); throw osError('ESRCH'); };
    for (const pid of [0, -2, '101', 1.5, NaN, 0x8000_0000]) assert.equal(desktopProcessGone(pid, probe), false);
    assert.deepEqual(calls, []);
    assert.equal(desktopProcessGone(101, probe), true);
    assert.deepEqual(calls, [[101, 0]]);
    assert.equal(desktopProcessGone(101, () => true), false);
    for (const code of ['EPERM', 'EACCES', 'EINVAL', 'ERR_INVALID_ARG_TYPE', undefined]) {
        assert.equal(desktopProcessGone(101, () => { throw osError(code); }), false);
    }
});

test('a full restart requires disjoint runtime facts and both old processes definitely gone', () => {
    const calls = [];
    const gone = pid => { calls.push(pid); return true; };
    for (const [previous, current] of [[null, fresh], [original, null], [original, original],
        [original, { hostPid: 201, desktopPid: 102 }], [original, { hostPid: 101, desktopPid: 202 }],
        [original, { hostPid: 102, desktopPid: 202 }], [original, { hostPid: 201, desktopPid: 101 }]]) {
        assert.equal(distinctDesktopRuntimes(previous, current), false);
        assert.equal(desktopRuntimeExited(previous, current, gone), false);
    }
    assert.deepEqual(calls, []);
    assert.equal(distinctDesktopRuntimes(original, fresh), true);
    assert.equal(desktopRuntimeExited(original, fresh, gone), true);
    assert.deepEqual(calls, [101, 102]);
    assert.equal(desktopRuntimeExited(original, fresh, pid => pid === 102), false);
    assert.equal(desktopRuntimeExited(original, fresh, pid => pid === 101), false);
    assert.equal(desktopRuntimeExited(original, fresh, () => 1), false);
    assert.equal(desktopRuntimeExited(original, fresh, () => { throw osError('EPERM'); }), false);
});
