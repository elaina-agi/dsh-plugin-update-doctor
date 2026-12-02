import test from 'node:test';
import { mkdtemp, readFile, rm, stat, writeFile as writeFileText } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createHandler } from '../lib/http.js';
import { buildReport, reportOperation, REPORT_SCHEMA } from '../lib/report.js';
import { serviceFixture } from './helpers/service-fixture.mjs';
import { FailureLog } from '../lib/failure-log.js';
import { makeRedactor } from '../lib/redact.js';

test('the report builder bounds operations, steps and oversized diagnostics', () => {
    const operations = Array.from({ length: 10 }, (_, index) => reportOperation({
        id: 'op-' + index, operation: 'batch-update', origin: 'doctor', phase: 'finished', outcome: 'failed',
        startedAt: new Date().toISOString(),
        steps: Array.from({ length: 80 }, (_, step) => ({ step: 'step-' + step, time: new Date().toISOString() })),
        items: [{ name: 'owned-plugin', from: '1.0.0', to: '2.0.0', status: 'failed',
            result: { application: 'failed', stage: 'enable', error: { code: 'activation-failed', diagnostic: 'x'.repeat(50_000) } } }],
    }, { name: 'owned-plugin' }));
    const report = buildReport({ generatedAt: new Date().toISOString(), doctorVersion: '1.2.3', runtimeVersion: '0.2.2-rc.5',
        host: { node: '24.21.0', electron: '44.7.0', platform: 'win32', arch: 'x64' }, profile: 'desktop',
        subject: { name: 'owned-plugin', version: '1.0.0' }, operations });
    assert.equal(report.schema, REPORT_SCHEMA);
    assert(report.operations.length <= 6);
    assert(report.operations[0].steps.length <= 60);
    assert(Buffer.byteLength(JSON.stringify(report), 'utf8') <= 200_000);
    assert.match(JSON.stringify(report), /<report-truncated>/);
});

test('operation reports retain only safe stage timings and ignore arbitrary timing fields', () => {
    const operation = reportOperation({ id: 'timed-op', operation: 'batch-update', phase: 'finished', outcome: 'applied',
        timings: { scanMs: 12, planningMs: 34, prepareMs: 56, waitMs: 0, executionMs: 78, commitMs: 78, totalMs: 134,
            secret: 'C:\\private\\path', negative: -1, fractional: 2.5 } });
    assert.deepEqual(operation.timings, { scanMs: 12, planningMs: 34, prepareMs: 56, waitMs: 0, executionMs: 78, commitMs: 78, totalMs: 134 });
    assert(!JSON.stringify(operation).includes('private'));
});

test('the service report is sanitized, bounded and exposed by the read-only panel route', async t => {
    const f = await serviceFixture(t);
    const time = new Date().toISOString();
    await f.service.store.put({
        id: 'owned-failure', package: 'sample-plugin', operation: 'batch-update', origin: 'doctor', phase: 'finished', outcome: 'failed',
        time, startedAt: time, finishedAt: time,
        steps: [{ step: 'preparing-sample-plugin', time }, { step: 'updating-sample-plugin', time }],
        items: [{ name: 'sample-plugin', from: '1.0.0', to: '1.1.0', status: 'failed', installMode: 'registry-spec',
            result: { application: 'failed', stage: 'enable',
                error: { code: 'activation-failed', diagnostic: `activation failed in ${f.root}\\sample-plugin password=hidden` } } }],
    });
    await f.service.rememberFailure({ id: 'owned-job', record: { operation: 'batch-update', phase: 'finished', steps: [{ step: 'updating-sample-plugin', time }] } }, {
        name: 'sample-plugin', from: '1.0.0', to: '1.1.0', status: 'failed', installMode: 'registry-spec',
        result: { application: 'failed', error: { code: 'activation-failed', diagnostic: 'retained failure detail' } },
        verification: { package: { status: 'verified' } },
    });
    const report = await f.service.report('sample-plugin');
    assert.equal(report.schema, REPORT_SCHEMA);
    assert.equal(report.subject.name, 'sample-plugin');
    assert.equal(report.doctor.version, JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version);
    assert.equal(report.operations[0].id, 'owned-failure');
    assert.equal(report.failures[0].error.code, 'activation-failed');
    assert.match(report.failures[0].error.diagnostic, /retained failure detail/);
    assert.deepEqual(report.failures[0].verification, { package: 'verified', source: null, host: null, runtime: null });
    const error = report.operations[0].items[0].result.error;
    assert.equal(error.code, 'activation-failed');
    assert.match(error.diagnostic, /activation failed/);
    const text = JSON.stringify(report);
    assert(!text.includes(f.root), 'the profile path is redacted');
    assert(!text.includes('password=hidden'), 'credential text is redacted');
    assert(text.includes('failure') || text.includes('failed'));

    const handler = createHandler(f.service);
    const named = await handler(new Request('http://dsh.internal/api/plugin-update-doctor?action=report&name=sample-plugin'));
    assert.equal(named.status, 200);
    assert.equal((await named.json()).schema, REPORT_SCHEMA);
    const all = await handler(new Request('http://dsh.internal/api/plugin-update-doctor?action=report'));
    assert.equal(all.status, 200);
    assert.equal((await all.json()).schema, REPORT_SCHEMA);
});

test('an invalid report subject is refused instead of returning a partial report', async t => {
    const f = await serviceFixture(t);
    const handler = createHandler(f.service);
    const response = await handler(new Request('http://dsh.internal/api/plugin-update-doctor?action=report&name=../escape'));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'invalid-name');
});

test('otherwise recent reports prefer the real in-flight copy, deduplicate, and can pin an older matching operation', async t => {
    const f = await serviceFixture(t), name = f.bundles[0].name;
    const record = (id, finishedAt, items = [{ name, status: 'failed' }]) => ({ id, finishedAt, phase: 'finished', outcome: 'failed', operation: 'batch-update', items });
    await f.service.store.put({ ...record('requested', '2026-01-01T00:00:00.000Z', [
        { name, status: 'failed', diagnostic: 'matching-row' }, { name: 'unrelated-plugin', status: 'failed', diagnostic: 'unrelated-diagnostic' },
    ]), steps: [{ step: 'preparing-unrelated-plugin' }, { step: 'updating-sample-plugin' }, { step: 'install' }] });
    for (let day = 10; day > 1; day--) await f.service.store.put(record('day-' + day, `2026-01-${String(day).padStart(2, '0')}T00:00:00.000Z`));
    await f.service.store.put(record('unrelated-operation', '2026-01-14T00:00:00.000Z', [{ name: 'unrelated-plugin', status: 'failed' }]));
    const finished = f.service.store.records.find(entry => entry.id === 'day-2');
    f.service.jobs.set(finished.id, { phase: 'finished', record: finished });
    f.service.jobs.set('live-operation', { phase: 'waiting', record: { ...record('live-operation', null), startedAt: '2025-01-01T00:00:00.000Z',
        phase: 'waiting', outcome: undefined, items: [{ name, status: 'preparing' }] } });
    await f.service.store.put({ ...record('live-operation', null), startedAt: '2025-01-01T00:00:00.000Z', phase: 'waiting', items: [{ name, status: 'waiting' }] });
    const report = await f.service.report(name);
    assert.deepEqual(report.operations.map(entry => entry.id), ['live-operation', 'day-10', 'day-9', 'day-8', 'day-7', 'day-6']);
    assert.deepEqual(report.operations.map(entry => entry.live), [true, false, false, false, false, false]);
    assert.equal(report.operations[0].items[0].status, 'preparing', 'choose live contents over stale retained copy');

    const handler = createHandler(f.service);
    const requested = async id => {
        const response = await handler(new Request(`http://dsh.internal/api/plugin-update-doctor?action=report&name=${name}&id=${id}`));
        assert.equal(response.status, 200);
        return response.json();
    };
    const selected = await requested('requested');
    assert.equal(selected.operations[0].id, 'requested');
    assert.equal(selected.operations[0].live, false);
    assert.equal(selected.operations[0].items[0].diagnostic, 'matching-row');
    assert.equal(selected.operations[0].items.length, 1);
    assert.deepEqual(selected.operations[0].steps.map(step => step.step), ['updating-sample-plugin', 'install']);
    assert.equal(selected.operations[1].id, 'live-operation');
    assert.equal((await requested('day-2')).operations[0].live, false, 'finished jobs left in memory are not live');
    for (const id of ['unrelated-operation', 'missing', 'requested%3Asample-plugin']) {
        const result = await requested(id);
        assert.equal(result.operations[0].id, 'live-operation');
        assert(!JSON.stringify(result).includes('unrelated'));
    }
});

test('the report distinguishes current installed facts from the last complete full scan and omits raw preflight evidence', async t => {
    const f = await serviceFixture(t, { names: ['sample-plugin', 'local-mcp', 'metadata-plugin'] });
    const [ordinary, local] = f.bundles;
    Object.assign(local, { source: 'link:' + join(f.root, 'local-mcp'), update: undefined });
    const base = Date.parse('2026-01-01T00:00:00.000Z');
    let now = base;
    f.service.now = () => now;
    const original = f.stager.inspectPackage.bind(f.stager);
    f.stager.inspectPackage = async (name, version, ...args) => {
        if (name === ordinary.name && version === '1.1.0') throw Object.assign(Error('owned fixture /var/private/package.js password=hidden'), {
            code: 'archive-identity-mismatch', path: 'package/private.js', kind: 'changed-file', preflight: { phase: 'archive' },
        });
        return original(name, version, ...args);
    };
    const listVersions = f.manager.listVersions;
    f.manager.listVersions = async (name, ...args) => name === 'metadata-plugin' ? { status: 'refused', problem: 'network' } : listVersions(name, ...args);
    assert.equal((await f.service.report(ordinary.name)).scan, null);
    const scan = await f.service.scan();
    assert.equal(scan.checkedAt, new Date(base).toISOString());
    const named = await f.service.report(ordinary.name);
    assert.equal(named.subject.version, '1.0.0');
    assert.equal(named.subject.installed, true);
    assert.equal(named.subject.state, 'active');
    assert.equal(named.subject.canUpdate, false, 'current eligibility must not contradict a same-version failed scan');
    assert.equal(named.scan.checkedAt, scan.checkedAt);
    assert.deepEqual(named.scan.items.map(row => row.name), [ordinary.name]);
    const row = named.scan.items[0];
    assert.equal(row.installedVersion, '1.0.0');
    assert.equal(row.latestVersion, '1.1.0');
    assert.equal(row.latestPublishedVersion, '2.0.0');
    assert.equal(row.versionStatus, 'available');
    assert.equal(row.updateStatus, 'blocked');
    assert(row.reasons.includes('archive-identity-mismatch'));
    assert.deepEqual(row.packagePreflight, { status: 'failed', phase: 'archive', code: 'archive-identity-mismatch', registry: 'https://registry.npmjs.org',
        message: 'owned fixture <path> password=<credential>' });
    assert(!/private\.js|password=hidden|<profile>|digest|fingerprint|manifest/.test(JSON.stringify(named.scan)));
    const full = (await f.service.report()).scan;
    assert(Number.isSafeInteger(full.durationMs) && full.durationMs >= 0);
    assert.equal(full.items.find(entry => entry.name === local.name).versionStatus, 'skipped');
    assert.deepEqual(full.items.find(entry => entry.name === 'metadata-plugin').preflightError, { retryable: true, code: 'version-query-failed' });

    now += 1_000;
    await f.service.scan(undefined, { selectedNames: new Set([local.name]) });
    const controller = new AbortController(); controller.abort(new Error('owned cancellation'));
    await assert.rejects(() => f.service.scan(controller.signal), /owned cancellation/);
    ordinary.version = '1.1.0';
    const after = await f.service.report(ordinary.name);
    assert.equal(after.subject.version, '1.1.0');
    assert.equal(after.scan.checkedAt, scan.checkedAt);
    assert.equal(after.scan.items[0].installedVersion, '1.0.0');
    assert.equal(after.scan.items[0].canUpdate, false, 'the previous preflight is a dated fact, not a check of the current installed version');
    assert.deepEqual(f.calls, []);
});

test('the retained failure log is bounded, sanitized and reloadable after history compaction', async t => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-failure-log-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const path = join(root, 'failures.json');
    const redact = makeRedactor({ home: root, profileDir: join(root, 'profile') });
    const log = new FailureLog(path, redact, { maxEntries: 3, maxBytes: 192_000 });
    const time = new Date().toISOString();
    for (let index = 0; index < 5; index++) {
        await log.remember({ id: 'op-' + index, time, package: index % 2 ? 'a-plugin' : 'b-plugin',
            operation: 'batch-update', phase: 'finished', status: 'failed', from: '1.0.0', to: '1.1.0',
            error: { code: 'activation-failed', diagnostic: join(root, 'profile') + ' password=hidden ' + 'x'.repeat(40_000) },
            steps: [{ step: 'updating', time }] });
    }
    assert.equal(log.entries.length, 3);
    assert.equal(log.entries[0].id, 'op-4');
    const text = JSON.stringify(log.entries);
    assert(!text.includes('password=hidden'));
    assert(!text.includes(join(root, 'profile')));
    assert(text.includes('<profile>'));
    assert((await stat(path)).size <= 256_000);
    const fresh = new FailureLog(path, redact, { maxEntries: 3, maxBytes: 192_000 });
    await fresh.load();
    assert.equal(fresh.entries.length, 3);
    assert.equal(fresh.list('a-plugin').length, 1);
    assert.equal(fresh.warning, null);
});
