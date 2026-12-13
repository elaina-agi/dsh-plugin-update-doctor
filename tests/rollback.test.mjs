import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHandler, PANEL_HEADER, PANEL_MARKER, ROUTE } from '../lib/http.js';
import { IdentityStore } from '../lib/identity.js';
import { readPendingRestart } from '../lib/restart-lane.js';
import { serviceFixture } from './helpers/service-fixture.mjs';

async function runUpdate(f, name = 'sample-plugin', version = '1.1.0') {
    const plan = await f.service.prepareBatch([{ name, version }]);
    const started = await f.service.commit(plan.ticket);
    await f.service.jobs.get(started.operationId).work;
    return f.service.operation(started.operationId).record;
}

test('successful ordinary update retains one previous-version rollback entry and clears it after confirmed rollback', async t => {
    const f = await serviceFixture(t);
    const updated = await runUpdate(f);
    assert.equal(updated.outcome, 'applied');

    const listed = (await f.service.list()).bundles.find(b => b.name === 'sample-plugin');
    assert.equal(listed.version, '1.1.0');
    assert.equal(listed.canRollback, true);
    assert.equal(listed.rollbackVersion, '1.0.0');
    assert(listed.rollbackId);
    assert.equal(listed.canRestore, false);

    // Persisted in IdentityStore and protected by references()
    const reloaded = new IdentityStore(f.service.identities.path);
    await reloaded.load();
    assert.equal(reloaded.warning, null);
    assert.equal(reloaded.rollback('sample-plugin')?.from, '1.0.0');
    assert(reloaded.references().has(reloaded.rollback('sample-plugin').previous.archiveKey));

    // Read-only agent plan omits ticket and rejects mismatched version
    const readOnlyPlan = await f.service.prepare({ name: 'sample-plugin', version: '1.0.0', operation: 'rollback' });
    assert.equal(readOnlyPlan.ticket, undefined);
    assert.equal(readOnlyPlan.operation, 'batch-rollback');
    await assert.rejects(() => f.service.prepare({ name: 'sample-plugin', version: '0.9.0', operation: 'rollback' }), error => error.code === 'no-rollback-target');

    // Authenticated panel HTTP endpoint issues ticket
    const handler = createHandler(f.service);
    const unauth = await handler(new Request('http://dsh.internal' + ROUTE, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'prepare-rollback', name: 'sample-plugin' }),
    }));
    assert.equal(unauth.status, 403);

    const auth = await handler(new Request('http://dsh.internal' + ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [PANEL_HEADER]: PANEL_MARKER, 'sec-fetch-site': 'same-origin' },
        body: JSON.stringify({ action: 'prepare-rollback', name: 'sample-plugin' }),
    }));
    assert.equal(auth.status, 200);
    const plan = await auth.json();
    assert.equal(plan.operation, 'batch-rollback');
    assert.equal(plan.items[0].from, '1.1.0');
    assert.equal(plan.items[0].to, '1.0.0');
    assert.equal(plan.items[0].installMode, 'registry-spec');
    assert(plan.warnings.some(w => /settings, state, or data/i.test(w)));

    const started = await f.service.commit(plan.ticket);
    await f.service.jobs.get(started.operationId).work;
    const result = f.service.operation(started.operationId).record;
    assert.equal(result.outcome, 'applied');
    assert.equal(result.items[0].status, 'restored');
    assert.equal(f.bundles[0].version, '1.0.0');
    assert.equal(f.bundles[0].update, 'registry');

    const after = (await f.service.list()).bundles.find(b => b.name === 'sample-plugin');
    assert.equal(after.canRollback, false);
    assert.equal(after.rollbackVersion, null);
    assert.equal(f.service.rollbackFor('sample-plugin'), undefined);
});

test('ordinary rollback falls back to the verified local archive when registry reinstall fails', async t => {
    const f = await serviceFixture(t);
    await runUpdate(f);

    const origInstall = f.manager.installBundle;
    f.manager.installBundle = async (spec, opts) => {
        if (spec === 'sample-plugin@1.0.0') return { application: 'failed', stage: 'install', error: { code: 'network-error' } };
        return origInstall(spec, opts);
    };

    const plan = await f.service.prepareRollback('sample-plugin');
    const started = await f.service.commit(plan.ticket);
    await f.service.jobs.get(started.operationId).work;
    const record = f.service.operation(started.operationId).record;
    assert.equal(record.outcome, 'applied');
    assert.equal(record.items[0].status, 'restored');
    assert.equal(record.items[0].localArchiveFallback, true);
    assert.equal(f.bundles[0].version, '1.0.0');
    // Local archive identity is recorded so the user can still migrate back to npm
    assert(f.service.lineageOf(f.bundles[0]), 'local archive identity retained after fallback');
    assert.equal(f.service.rollbackFor('sample-plugin'), undefined);
});

test('structural registry update rolls back by npm spec first and falls back to local archive when npm fails', async t => {
    const f = await serviceFixture(t, { patchSuffix: '- id: base-row\n  disabled: true\n' });
    await writeFile(join(f.root, 'sample-plugin', 'cordis.patch.yml'), '- insert:\n    - id: sample-plugin-feature\n      name: sample-plugin\n- id: base-row\n  disabled: true\n');
    const updated = await runUpdate(f);
    assert.equal(updated.outcome, 'applied');
    assert.equal(updated.items[0].installMode, 'registry-spec');
    assert.equal(f.bundles[0].update, 'registry');
    assert.equal(f.service.rollbackFor('sample-plugin')?.structural, true);
    assert.equal(f.service.rollbackFor('sample-plugin')?.installMode, 'registry-spec');

    // Happy path: structural registry rollback restores via npm spec and preserves registry source.
    const plan = await f.service.prepareRollback('sample-plugin');
    assert.equal(plan.items[0].structural, true);
    assert.equal(plan.items[0].installMode, 'registry-spec');
    const started = await f.service.commit(plan.ticket);
    await f.service.jobs.get(started.operationId).work;
    const record = f.service.operation(started.operationId).record;
    assert.equal(record.outcome, 'applied');
    assert.equal(record.items[0].status, 'restored');
    assert.equal(f.bundles[0].version, '1.0.0');
    assert.equal(f.bundles[0].update, 'registry');

    // Upgrade again, then fail npm rollback so it falls back to the staged local archive.
    assert.equal((await runUpdate(f)).outcome, 'applied');
    const origInstall = f.manager.installBundle;
    f.manager.installBundle = async (spec, opts) => {
        if (spec === 'sample-plugin@1.0.0') return { application: 'failed', stage: 'install', error: { code: 'network-error' } };
        return origInstall(spec, opts);
    };
    const fallbackPlan = await f.service.prepareRollback('sample-plugin');
    assert.equal(fallbackPlan.items[0].installMode, 'registry-spec');
    const fbStart = await f.service.commit(fallbackPlan.ticket);
    await f.service.jobs.get(fbStart.operationId).work;
    const fbRecord = f.service.operation(fbStart.operationId).record;
    assert.equal(fbRecord.outcome, 'applied');
    assert.equal(fbRecord.items[0].localArchiveFallback, true);
    assert.equal(f.bundles[0].version, '1.0.0');
    assert(f.service.lineageOf(f.bundles[0]), 'fallback local archive identity is retained');
});

test('rollback preserves registry source when exact old npm bytes installed cleanly and only in-process activation failed', async t => {
    const f = await serviceFixture(t);
    await runUpdate(f);

    const origInstall = f.manager.installBundle;
    const installSpecs = [];
    f.manager.installBundle = async (spec, opts) => {
        installSpecs.push(spec);
        const result = await origInstall(spec, opts);
        if (spec === 'sample-plugin@1.0.0') {
            f.bundles[0].failed = true;
            return { ...result, application: 'failed', stage: 'enable', error: { code: 'operation-error', diagnostic: 'circular CJS reload error' } };
        }
        return result;
    };

    const plan = await f.service.prepareRollback('sample-plugin');
    const started = await f.service.commit(plan.ticket);
    await f.service.jobs.get(started.operationId).work;
    const record = f.service.operation(started.operationId).record;
    assert.equal(record.outcome, 'failed');
    assert.equal(record.items[0].verification.package.status, 'verified');
    assert.equal(record.items[0].verification.source.status, 'verified');
    assert.equal(record.items[0].localArchiveFallback, undefined);
    assert.deepEqual(installSpecs, ['sample-plugin@1.0.0'], 'must not overwrite verified npm rollback with a local file: archive');
    assert.equal(f.bundles[0].update, 'registry');
    assert.equal(f.bundles[0].source, 'sample-plugin@1.0.0');
});

test('local-archive structural rollback overwrites without removeBundle and hands off on restart-required', async t => {
    const f = await serviceFixture(t, { patchSuffix: '- id: base-row\n  disabled: true\n' });
    await writeFile(join(f.root, 'sample-plugin', 'cordis.patch.yml'), '- insert:\n    - id: sample-plugin-feature\n      name: sample-plugin\n- id: base-row\n  disabled: true\n');
    const initial = await f.stager.stage('sample-plugin', '1.0.0');
    Object.assign(f.bundles[0], { source: 'file:' + initial.archivePath, update: undefined });
    await f.service.identities.remember(f.stager.reference(initial));
    const updated = await runUpdate(f);
    assert.equal(updated.outcome, 'applied');
    assert.equal(updated.items[0].installMode, 'archive');
    assert.equal(f.service.rollbackFor('sample-plugin')?.structural, true);
    assert.equal(f.service.rollbackFor('sample-plugin')?.installMode, 'archive');

    const calls = [];
    const origRemove = f.manager.removeBundle;
    const origInstall = f.manager.installBundle;
    f.manager.removeBundle = async (...args) => { calls.push('remove'); return origRemove(...args); };
    f.manager.installBundle = async (spec, opts) => {
        calls.push('install:' + opts.expected?.version);
        const answer = await origInstall(spec, opts);
        return { ...answer, application: 'restart-required', changed: true };
    };

    const plan = await f.service.prepareRollback('sample-plugin');
    assert.equal(plan.items[0].structural, true);
    assert.equal(plan.items[0].installMode, 'archive');
    const started = await f.service.commit(plan.ticket);
    await f.service.jobs.get(started.operationId).work;

    assert.deepEqual(calls, ['install:1.0.0'], 'local-archive structural rollback overwrites without removing first');
    const record = f.service.operation(started.operationId).record;
    assert.equal(record.outcome, 'restart-required');
    assert.equal(record.items[0].restartHandoff, true);
    const pending = await readPendingRestart(f.service.restartRoot);
    assert.equal(pending?.kind, 'rollback');
    assert.equal(pending?.structural, true);
    assert.equal(pending?.to, '1.0.0');
    assert.equal(f.service.rollbackFor('sample-plugin'), undefined, 'rollback entry cleared once restart handoff takes ownership');
});

test('external state change invalidates rollback eligibility and refuses prepareRollback', async t => {
    const f = await serviceFixture(t);
    await runUpdate(f);
    assert.equal((await f.service.list()).bundles.find(b => b.name === 'sample-plugin').canRollback, true);

    f.bundles[0].version = '1.2.0';
    f.bundles[0].source = 'sample-plugin@1.2.0';
    assert.equal((await f.service.list()).bundles.find(b => b.name === 'sample-plugin').canRollback, false);
    await assert.rejects(() => f.service.prepareRollback('sample-plugin'), error => error.code === 'rollback-source-changed');
});

test('schema 7 identity file without rollbacks loads read-only with no warning', async t => {
    const f = await serviceFixture(t);
    await writeFile(f.service.identities.path, JSON.stringify({ schemaVersion: 7, installed: [], recoveries: [] }));
    const store = new IdentityStore(f.service.identities.path);
    await store.load();
    assert.equal(store.warning, null);
    assert.equal(store.rollbacks.size, 0);
    assert.equal(JSON.parse(await readFile(f.service.identities.path, 'utf8')).schemaVersion, 7);
});
