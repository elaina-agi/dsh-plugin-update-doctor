import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { observeDesktopStartup, UnionOnlineCompaction } from '../lib/union-online-compaction.js';

const original = { hostPid: 101, desktopPid: 102 };
const fresh = { hostPid: 201, desktopPid: 202 };
const later = { hostPid: 301, desktopPid: 302 };
const reference = (digit, name = 'owned-union') => ({
    name, sha256: digit.repeat(64), archiveKey: `${digit.repeat(8)}-1111-4111-8111-111111111111/package.tgz`,
    runtimeGeneration: { kind: 'union-dependency', routePolicy: 2, evidenceSha256: digit.repeat(64) },
});

async function fixture(t) {
    const root = await mkdtemp(join(tmpdir(), 'doctor-desktop-epoch-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const file = join(root, 'epoch.json');
    const gone = new Set();
    const create = (runtime, withProfileLock = fn => fn()) => new UnionOnlineCompaction(file, {
        runtime, isGone: pid => gone.has(pid), withProfileLock,
    });
    const exit = runtime => { gone.add(runtime.hostPid); gone.add(runtime.desktopPid); };
    return { file, create, exit, gone };
}

const start = (observer, refs, startup = true) => observer.initialize(async () => refs, { startup });

test('early and late application-ready subscribers cannot be confused', () => {
    const observations = [];
    const dispose = () => {};
    let onBoot;
    const early = observeDesktopStartup({ onReady(fn) { onBoot = fn; return dispose; } }, value => observations.push(value));
    const late = observeDesktopStartup({ onReady(fn) { fn(); return dispose; } }, value => observations.push(value));
    assert.equal(early, dispose);
    assert.equal(late, dispose);
    onBoot();
    assert.deepEqual(observations, [false, true]);
    assert.doesNotThrow(observeDesktopStartup(null, () => assert.fail()));
});

test('an exact earlier baseline is eligible after the first real Desktop exit and only once', async t => {
    const { file, create, exit } = await fixture(t);
    const current = reference('a'), next = reference('b');
    const first = create(original);
    await start(first, [current], false);
    assert.equal(first.canCompact(current), false);
    exit(original);
    const second = create(fresh);
    await start(second, [current]);
    assert.equal(second.canCompact(current), true);
    assert.equal(second.canCompact({ ...current, sha256: 'e'.repeat(64) }), false);
    assert.equal(second.canCompact({ ...current, runtimeGeneration: { ...current.runtimeGeneration, evidenceSha256: 'e'.repeat(64) } }), false);
    assert.equal(second.canCompact(next), false);
    const valid = await second.beforeDispatch(current.name, current);
    assert.equal(valid(), true);
    assert.equal(second.canCompact(current), false);
    assert.equal(JSON.parse(await readFile(file, 'utf8')).bindings.length, 0, 'the bound receipt is removed before official dispatch');
    await assert.rejects(second.beforeDispatch(current.name, current), { code: 'union-compaction-evidence-changed' });
    await second.remember(next);
    const hot = create(fresh);
    await start(hot, [next], false);
    assert.equal(hot.canCompact(next), false);
    exit(fresh);
    const third = create(later);
    await start(third, [next]);
    assert.equal(third.canCompact(next), true);
});

test('a Host-only replacement or a late mount cannot authorize compaction', async t => {
    const { create, exit, gone } = await fixture(t);
    const current = reference('a');
    await start(create(original), [current]);
    gone.add(original.hostPid);
    const hostOnly = { hostPid: 111, desktopPid: original.desktopPid };
    const second = create(hostOnly);
    await start(second, [current]);
    assert.equal(second.canCompact(current), false);
    assert.deepEqual((await second.read()).runtime, hostOnly);
    exit(hostOnly);
    const late = create(fresh);
    await start(late, [current], false);
    assert.equal(late.canCompact(current), false);
    assert.deepEqual((await late.read()).runtime, fresh);
});

test('missing, corrupt, busy, revoked or changed evidence cannot authorize a compact plan', async t => {
    const { file, create, exit } = await fixture(t);
    const current = reference('a');
    const missing = create(original);
    await start(missing, []);
    assert.equal(await missing.read(), null);
    assert.equal(missing.canCompact(current), false);
    await missing.remember(current);
    exit(original);
    const busy = create(fresh, async () => { throw Error('busy'); });
    await start(busy, [current]);
    assert.equal(busy.canCompact(current), false);
    const second = create(fresh);
    await start(second, [current]);
    assert.equal(second.canCompact(current), true);
    const valid = await second.beforeDispatch(current.name, current);
    second.invalidate('other-plugin');
    assert.equal(valid(), false);
    await writeFile(file, '{"schemaVersion":999}');
    exit(fresh);
    const invalid = create(later);
    await start(invalid, [current]);
    assert.equal(invalid.canCompact(current), false);
    assert.equal(await readFile(file, 'utf8'), '{"schemaVersion":999}');
});

test('an installer notification during startup never publishes active eligibility', async t => {
    const { create, exit } = await fixture(t);
    const current = reference('a');
    await start(create(original), [current]);
    exit(original);
    const second = create(fresh);
    await second.initialize(async () => { second.invalidate(current.name); return [current]; }, { startup: true });
    assert.equal(second.canCompact(current), false);
    assert.deepEqual((await second.read()).bindings, []);
});
