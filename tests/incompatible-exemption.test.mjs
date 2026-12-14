import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RegistryStager } from '../lib/staging.js';
import { DoctorService, SELF } from '../lib/service.js';
import { TaskGate } from '../lib/task-gate.js';
import { createHandler } from '../lib/http.js';
import { archiveEntries } from '../lib/tar.js';
import { tar } from './helpers/service-fixture.mjs';

const PUBLIC = 'https://registry.npmjs.org';

async function exemptionFixture(t, {
    name = 'sample-incompatible',
    installedVersion = '1.0.0',
    versions = ['1.0.0', '2.0.0'],
    incompatibleVersions = new Set(['2.0.0']),
    initialExemptions = {},
    runtimeVersion = '0.3.0-rc.1',
    exposeExemptionApi = true,
    failTarget = false,
    restartRequired = false,
    failExemptionGrant = false,
    installKind = 'registry',
    overrides = [],
} = {}) {
    const root = await mkdtemp(join(tmpdir(), 'dsh-exempt-test-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const exemptions = structuredClone(initialExemptions);
    const exemptionCalls = [];
    const calls = [];
    const patchSuffix = overrides.length
        ? '\n' + overrides.map(id => `- id: ${id}\n  disabled: true`).join('\n') + '\n'
        : '';

    const isExempted = (pkg, ver) => Array.isArray(exemptions[`${pkg}@${ver}`]) && exemptions[`${pkg}@${ver}`].includes(runtimeVersion);
    const compatibility = manifest => {
        if (!incompatibleVersions.has(manifest.version)) return undefined;
        return {
            name: manifest.name,
            version: manifest.version,
            runtimeVersion,
            requirements: { 'engines.dsh': '>=0.1.0-rc.2 <0.3.0-0' },
            exempted: isExempted(manifest.name, manifest.version),
        };
    };

    const stager = new RegistryStager(join(root, 'cache', 'dsh-plugin-update-doctor', 'test', 'staged'), {
        compatibility,
        fetcher: async url => {
            const parsed = new URL(url);
            const segments = parsed.pathname.split('/').filter(Boolean);
            const pkg = decodeURIComponent(segments[0]);
            if (segments.length === 1 && !parsed.pathname.endsWith('.tgz')) {
                const entry = ver => ({
                    name: pkg,
                    version: ver,
                    type: 'module',
                    exports: { '.': './index.js' },
                    ...(incompatibleVersions.has(ver) ? { engines: { dsh: '>=0.1.0-rc.2 <0.3.0-0' } } : {}),
                    dsh: { bundle: { patch: 'cordis.patch.yml' } },
                });
                return Response.json({ name: pkg, versions: Object.fromEntries(versions.map(ver => [ver, entry(ver)])) });
            }
            const ver = parsed.pathname.endsWith('.tgz') ? /-(\d+\.\d+\.\d+)\.tgz$/.exec(parsed.pathname)[1] : segments[1];
            const manifest = {
                name: pkg,
                version: ver,
                type: 'module',
                exports: { '.': './index.js' },
                ...(incompatibleVersions.has(ver) ? { engines: { dsh: '>=0.1.0-rc.2 <0.3.0-0' } } : {}),
                dsh: { bundle: { patch: 'cordis.patch.yml' } },
            };
            const bytes = tar([
                ['package/package.json', JSON.stringify(manifest)],
                ['package/cordis.patch.yml', '- insert:\n    - id: ' + pkg + '-feature\n      name: ' + pkg + '\n' + patchSuffix],
                ['package/index.js', 'export function apply(){}'],
            ]);
            return parsed.pathname.endsWith('.tgz')
                ? new Response(bytes)
                : Response.json({
                    ...manifest,
                    dist: {
                        tarball: `${PUBLIC}/${pkg}/-/${pkg}-${ver}.tgz`,
                        integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
                    },
                });
        },
    });

    const initialStaged = await stager.stage(name, installedVersion, { allowIncompatible: true });
    await mkdir(join(root, name), { recursive: true });
    for (const entry of archiveEntries(initialStaged.sourceBytes ?? await (await import('node:fs/promises')).readFile(initialStaged.sourceArchivePath))) {
        const target = join(root, name, entry.name.slice(8));
        await mkdir(join(target, '..'), { recursive: true });
        await writeFile(target, entry.bytes);
    }

    const bundles = [{
        name,
        version: installedVersion,
        source: installKind === 'registry' ? `${name}@${installedVersion}` : `file:${initialStaged.archivePath}`,
        installed: true,
        enabled: true,
        removable: true,
        availability: 'profile',
        update: installKind === 'registry' ? 'registry' : undefined,
        ...(overrides.length ? { overrides: overrides.map(id => ({ id, enabled: false })) } : {}),
        rows: [{ rowId: `${name}-feature`, moduleName: name, entryId: `include:${name}-feature` }],
    }];

    const manager = {
        registries: async () => ({ registry: PUBLIC, resolved: PUBLIC, fallbackRegistries: [] }),
        listBundles: async () => structuredClone(bundles),
        listPlugins: async () => bundles.filter(b => b.installed && b.enabled).map(b => ({
            entryId: `include:${b.name}-feature`,
            patchId: `${b.name}-feature`,
            moduleName: b.name,
            enabled: true,
            fiberPhase: b.failed ? 'failed' : 'active',
        })),
        listVersions: async pkg => {
            const current = bundles.find(b => b.name === pkg);
            const newer = versions.filter(ver => ver !== current.version && Number(ver.split('.')[0]) * 10000 + Number(ver.split('.')[1]) * 100 + Number(ver.split('.')[2]) > Number(current.version.split('.')[0]) * 10000 + Number(current.version.split('.')[1]) * 100 + Number(current.version.split('.')[2]));
            return {
                status: 'listed',
                registry: PUBLIC,
                installed: current.version,
                omitted: 0,
                versions: newer.reverse().map(ver => {
                    const issue = compatibility({ name: pkg, version: ver });
                    return {
                        version: ver,
                        bundle: true,
                        prerelease: false,
                        ...(issue && !issue.exempted ? { incompatible: issue } : {}),
                    };
                }),
            };
        },
        removeBundle: async pkg => {
            calls.push(['remove', pkg]);
            const b = bundles.find(item => item.name === pkg);
            b.installed = false; b.enabled = false; b.rows = [];
            return { application: 'applied', stage: 'remove' };
        },
        installBundle: async (spec, options) => {
            const targetVer = options.expected.version;
            calls.push(['install', `${options.expected.name}@${targetVer}`]);
            const issue = compatibility({ name: options.expected.name, version: targetVer });
            if (issue && !issue.exempted) {
                return { application: 'failed', stage: 'install', target: options.expected.name, error: { code: 'incompatible-version', diagnostic: 'Plugin is incompatible without exemption.' } };
            }
            const b = bundles.find(item => item.name === options.expected.name);
            const isReg = spec === `${b.name}@${targetVer}`;
            Object.assign(b, {
                installed: true,
                version: targetVer,
                enabled: options.enabled,
                source: isReg ? spec : `file:${spec}`,
                update: isReg ? 'registry' : undefined,
                rows: [{ rowId: `${b.name}-feature`, moduleName: b.name, entryId: `include:${b.name}-feature` }],
            });
            const staged = await stager.stage(b.name, targetVer);
            const { readFile } = await import('node:fs/promises');
            for (const entry of archiveEntries(await readFile(staged.sourceArchivePath))) {
                const target = join(root, b.name, entry.name.slice(8));
                await mkdir(join(target, '..'), { recursive: true });
                await writeFile(target, entry.bytes);
            }
            const isTarget = targetVer !== installedVersion;
            b.failed = isTarget && failTarget;
            if (isTarget && restartRequired) {
                return { application: 'restart-required', stage: 'enable', changed: true, version: targetVer, bundle: b.name };
            }
            return {
                application: b.failed ? 'failed' : 'applied',
                stage: 'enable',
                version: targetVer,
                bundle: b.name,
                ...(b.failed ? { error: { code: 'operation-error', diagnostic: 'target activation failed' } } : {}),
            };
        },
        updateBundle: async (pkg, ver, options) => {
            calls.push(['update', `${pkg}@${ver}`]);
            const issue = compatibility({ name: pkg, version: ver });
            if (issue && !issue.exempted) {
                return { from: bundles.find(b => b.name === pkg).version, to: ver, step: 'check', result: { application: 'failed', stage: 'install', target: pkg, error: { code: 'incompatible-version' } } };
            }
            const before = structuredClone(bundles.find(b => b.name === pkg));
            await manager.removeBundle(pkg);
            const result = await manager.installBundle(`${pkg}@${ver}`, { ...options, expected: { name: pkg, version: ver }, enabled: before.enabled, saveExact: true });
            let restore;
            if (result.application === 'failed') {
                await manager.removeBundle(pkg);
                restore = await manager.installBundle(`${pkg}@${before.version}`, { expected: { name: pkg, version: before.version }, enabled: before.enabled, saveExact: true });
            }
            return { from: before.version, to: ver, step: 'install', result, ...(restore ? { restore } : {}) };
        },
    };
    if (exposeExemptionApi) {
        manager.listVersionExemptions = () => ({ exemptions: structuredClone(exemptions), warnings: [] });
        manager.setVersionExemption = async (packageVersion, targetRuntime, enabled, acceptRisk) => {
            exemptionCalls.push({ packageVersion, runtimeVersion: targetRuntime, enabled, acceptRisk });
            if (enabled && failExemptionGrant) {
                return { changed: false, application: 'failed', stage: 'enable', target: packageVersion, error: { code: 'operation-error', diagnostic: 'grant refused' } };
            }
            if (enabled && acceptRisk !== true) {
                return { changed: false, application: 'failed', stage: 'enable', target: packageVersion, error: { code: 'invalid-spec', diagnostic: 'acceptRisk required' } };
            }
            if (enabled) {
                const list = exemptions[packageVersion] ?? [];
                if (!list.includes(targetRuntime)) list.push(targetRuntime);
                exemptions[packageVersion] = list;
            } else if (exemptions[packageVersion]) {
                exemptions[packageVersion] = exemptions[packageVersion].filter(v => v !== targetRuntime);
                if (!exemptions[packageVersion].length) delete exemptions[packageVersion];
            }
            return { changed: true, application: 'applied', stage: 'enable', target: packageVersion, enabled };
        };
    }

    const service = new DoctorService({
        manager,
        profile: { dir: root, home: root, name: 'test' },
        runtimeVersion,
        resolvePackage: async pkg => join(root, pkg),
        probeLocks: async () => ({ status: 'checked', files: [] }),
        statePath: join(root, 'cache', 'dsh-plugin-update-doctor', 'test', 'history.json'),
        taskGate: new TaskGate({ list: () => [] }),
        stager,
    });
    await service.initialize();
    if (installKind === 'archive') {
        await service.identities.settle(name, stager.reference(initialStaged), null);
    }
    t.after(() => service.dispose());
    return { root, service, manager, stager, bundles, calls, exemptions, exemptionCalls };
}

test('layer 1: stager respects exempted versions, refuses unexempted versions, and isolates allowIncompatible cache', async t => {
    const f = await exemptionFixture(t, {
        versions: ['1.0.0', '2.0.0', '3.0.0'],
        incompatibleVersions: new Set(['2.0.0', '3.0.0']),
        initialExemptions: { 'sample-incompatible@2.0.0': ['0.3.0-rc.1'] },
    });
    // Exempted 2.0.0 is accepted in listVersions, stage, and reopen.
    const listed = await f.stager.listVersions('sample-incompatible', '1.0.0');
    const v2 = listed.versions.find(v => v.version === '2.0.0');
    const v3 = listed.versions.find(v => v.version === '3.0.0');
    assert.equal(v2.incompatible, undefined);
    assert.deepEqual(v3.incompatible.requirements, { 'engines.dsh': '>=0.1.0-rc.2 <0.3.0-0' });

    const staged2 = await f.stager.stage('sample-incompatible', '2.0.0');
    const reopened2 = await f.stager.reopen(f.stager.reference(staged2));
    assert.equal(reopened2.version, '2.0.0');

    // Unexempted 3.0.0 is still rejected by default, even after an allowIncompatible inspection.
    const inspected3 = await f.stager.inspectPackage('sample-incompatible', '3.0.0', { allowIncompatible: true });
    assert.equal(inspected3.version, '3.0.0');
    assert.deepEqual(inspected3.incompatible.requirements, { 'engines.dsh': '>=0.1.0-rc.2 <0.3.0-0' });
    await assert.rejects(() => f.stager.inspectPackage('sample-incompatible', '3.0.0'), /staged-version-incompatible/);
    await assert.rejects(() => f.stager.stage('sample-incompatible', '3.0.0'), /staged-version-incompatible/);
});

test('layer 1: an already-exempted installed version can upgrade normally when a compatible release arrives', async t => {
    const f = await exemptionFixture(t, {
        installedVersion: '1.0.0',
        versions: ['1.0.0', '1.1.0'],
        incompatibleVersions: new Set(['1.0.0']),
        initialExemptions: { 'sample-incompatible@1.0.0': ['0.3.0-rc.1'] },
    });
    const scan = await f.service.scan();
    assert.equal(scan.items[0].canUpdate, true);
    assert.equal(scan.items[0].latestVersion, '1.1.0');
    const plan = await f.service.prepareBatch([{ name: 'sample-incompatible', version: '1.1.0' }]);
    const { operationId } = await f.service.commit(plan.ticket);
    await f.service.jobs.get(operationId).work;
    const record = f.service.operation(operationId).record;
    assert.equal(record.outcome, 'applied');
    assert.equal(record.items[0].status, 'updated');
    assert.equal(f.bundles[0].version, '1.1.0');
});

test('layer 2: incompatible update stays out of batch selection and requires explicit confirmation to grant exemption and update', async t => {
    const f = await exemptionFixture(t);
    const scan = await f.service.scan();
    const item = scan.items[0];
    assert.equal(item.canUpdate, false);
    assert.equal(item.versionStatus, 'no-compatible-version');
    assert.equal(item.latestVersion, null);
    assert.equal(item.latestPublishedVersion, '2.0.0');
    assert.equal(item.incompatibleUpdate.version, '2.0.0');
    assert.deepEqual(item.incompatibleUpdate.incompatible.requirements, { 'engines.dsh': '>=0.1.0-rc.2 <0.3.0-0' });

    // Ordinary batch preparation still refuses incompatible targets.
    await assert.rejects(() => f.service.prepareBatch([{ name: 'sample-incompatible', version: '2.0.0' }]), /version-not-admitted|compatible/);

    // Explicit incompatible preparation issues a single-item plan.
    const plan = await f.service.prepareIncompatibleUpdate('sample-incompatible', '2.0.0');
    assert.equal(plan.operation, 'incompatible-update');
    assert.equal(plan.incompatibleRiskRequiresAcknowledgement, true);
    assert.equal(plan.items.length, 1);
    assert.equal(plan.items[0].exemptionTarget, 'sample-incompatible@2.0.0');
    assert.equal(plan.items[0].exemptionRuntime, '0.3.0-rc.1');

    // Committing without explicit risk acknowledgement is rejected and mutates nothing.
    await assert.rejects(() => f.service.commit(plan.ticket), /acknowledgement/i);
    assert.deepEqual(f.exemptionCalls, []);
    assert.deepEqual(f.calls, []);

    // Re-prepare and commit with explicit acknowledgement.
    const confirmedPlan = await f.service.prepareIncompatibleUpdate('sample-incompatible', '2.0.0');
    const { operationId } = await f.service.commit(confirmedPlan.ticket, { confirmIncompatibleExemption: true });
    await f.service.jobs.get(operationId).work;
    const record = f.service.operation(operationId).record;
    assert.equal(record.outcome, 'applied');
    assert.equal(record.items[0].status, 'updated');
    assert.equal(record.items[0].exemption.granted, true);
    assert.equal(record.items[0].exemption.previouslyExempted, false);
    assert.equal(f.bundles[0].version, '2.0.0');
    assert.deepEqual(f.exemptionCalls, [{
        packageVersion: 'sample-incompatible@2.0.0',
        runtimeVersion: '0.3.0-rc.1',
        enabled: true,
        acceptRisk: true,
    }]);

    // Rollback to previous version 1.0.0 is retained immediately after the update.
    const listed = await f.service.list();
    assert.equal(listed.bundles[0].canRollback, true);
    assert.equal(listed.bundles[0].rollbackVersion, '1.0.0');
});

test('layer 2: failed incompatible update rolls back and automatically revokes the newly granted exemption', async t => {
    const f = await exemptionFixture(t, { failTarget: true });
    const plan = await f.service.prepareIncompatibleUpdate('sample-incompatible', '2.0.0');
    const { operationId } = await f.service.commit(plan.ticket, { confirmIncompatibleExemption: true });
    await f.service.jobs.get(operationId).work;
    const record = f.service.operation(operationId).record;
    assert.equal(record.outcome, 'failed');
    assert.equal(record.items[0].status, 'failed');
    assert.equal(record.items[0].restore.application, 'applied');
    assert.equal(record.items[0].exemption.revokedOnFailure, true);
    assert.equal(f.bundles[0].version, '1.0.0');
    assert.equal(f.exemptions['sample-incompatible@2.0.0'], undefined);
    assert.deepEqual(f.exemptionCalls, [
        { packageVersion: 'sample-incompatible@2.0.0', runtimeVersion: '0.3.0-rc.1', enabled: true, acceptRisk: true },
        { packageVersion: 'sample-incompatible@2.0.0', runtimeVersion: '0.3.0-rc.1', enabled: false, acceptRisk: undefined },
    ]);
});

test('layer 2: restart-required keeps the newly granted exemption so the next DSH start can load the target', async t => {
    const f = await exemptionFixture(t, { restartRequired: true });
    const plan = await f.service.prepareIncompatibleUpdate('sample-incompatible', '2.0.0');
    const { operationId } = await f.service.commit(plan.ticket, { confirmIncompatibleExemption: true });
    await f.service.jobs.get(operationId).work;
    const record = f.service.operation(operationId).record;
    assert.equal(record.outcome, 'restart-required');
    assert.equal(record.items[0].status, 'restart-required');
    assert.deepEqual(f.exemptions['sample-incompatible@2.0.0'], ['0.3.0-rc.1']);
    assert.equal(f.exemptionCalls.length, 1);
});

test('layer 2: failed exemption grant aborts before touching the installed plugin', async t => {
    const f = await exemptionFixture(t, { failExemptionGrant: true });
    const plan = await f.service.prepareIncompatibleUpdate('sample-incompatible', '2.0.0');
    const { operationId } = await f.service.commit(plan.ticket, { confirmIncompatibleExemption: true });
    await f.service.jobs.get(operationId).work;
    const record = f.service.operation(operationId).record;
    assert.equal(record.outcome, 'failed');
    assert.equal(record.items[0].exemption.granted, false);
    assert.deepEqual(f.calls, []);
    assert.equal(f.bundles[0].version, '1.0.0');
});

test('layer 2: security boundaries refuse SELF, already-compatible versions, missing API, and malformed HTTP requests', async t => {
    // Missing setVersionExemption API hides incompatibleUpdate and refuses prepare.
    const noApi = await exemptionFixture(t, { exposeExemptionApi: false });
    const noApiScan = await noApi.service.scan();
    assert.equal(noApiScan.items[0].incompatibleUpdate, undefined);
    await assert.rejects(() => noApi.service.prepareIncompatibleUpdate('sample-incompatible', '2.0.0'), /unavailable/);

    // Already compatible version is refused by prepareIncompatibleUpdate.
    const compat = await exemptionFixture(t, { incompatibleVersions: new Set() });
    await assert.rejects(() => compat.service.prepareIncompatibleUpdate('sample-incompatible', '2.0.0'), /already compatible/);

    // Updater self is never permitted to bypass compatibility.
    const selfFixture = await exemptionFixture(t, { name: SELF });
    await assert.rejects(() => selfFixture.service.prepareIncompatibleUpdate(SELF, '2.0.0'), /cannot bypass/);

    // HTTP route rejects extra fields and missing confirmIncompatibleExemption.
    const f = await exemptionFixture(t);
    const handler = createHandler(f.service);
    const headers = { 'content-type': 'application/json', 'x-dsh-plugin-update-doctor': 'panel-v1' };
    const extraField = await handler(new Request('http://localhost/api/plugin-update-doctor', {
        method: 'POST', headers,
        body: JSON.stringify({ action: 'prepare-incompatible-update', name: 'sample-incompatible', version: '2.0.0', extra: true }),
    }));
    assert.equal(extraField.status, 400);

    const preparedResp = await handler(new Request('http://localhost/api/plugin-update-doctor', {
        method: 'POST', headers,
        body: JSON.stringify({ action: 'prepare-incompatible-update', name: 'sample-incompatible', version: '2.0.0' }),
    }));
    assert.equal(preparedResp.status, 200);
    const prepared = await preparedResp.json();
    const unconfirmedCommit = await handler(new Request('http://localhost/api/plugin-update-doctor', {
        method: 'POST', headers,
        body: JSON.stringify({ action: 'commit', ticket: prepared.ticket }),
    }));
    assert.equal(unconfirmedCommit.status, 400);
    assert.equal((await unconfirmedCommit.json()).code, 'incompatible-exemption-confirmation-required');
});

test('layer 2: generic mechanism also works for local-archive structural plugins without package-name special cases', async t => {
    const f = await exemptionFixture(t, {
        name: 'any-structural-plugin',
        installKind: 'archive',
        overrides: ['sandbox'],
    });
    const scan = await f.service.scan();
    assert.equal(scan.items[0].incompatibleUpdate.version, '2.0.0');
    const plan = await f.service.prepareIncompatibleUpdate('any-structural-plugin', '2.0.0');
    assert.equal(plan.items[0].installMode, 'archive');
    assert.equal(plan.items[0].structural, true);
    const { operationId } = await f.service.commit(plan.ticket, { confirmIncompatibleExemption: true });
    await f.service.jobs.get(operationId).work;
    const record = f.service.operation(operationId).record;
    assert.equal(record.outcome, 'applied');
    assert.equal(f.bundles[0].version, '2.0.0');
    assert.equal(f.calls.some(([op]) => op === 'remove'), false, 'structural local-archive overwrite does not remove first');
});

test('layer 2: failed incompatible update never revokes an exemption that already existed before the attempt', async t => {
    const f = await exemptionFixture(t, { failTarget: true });
    // User prepares while 2.0.0 is unexempted, then manually grants the exemption before confirming.
    const plan = await f.service.prepareIncompatibleUpdate('sample-incompatible', '2.0.0');
    f.exemptions['sample-incompatible@2.0.0'] = ['0.3.0-rc.1'];
    const { operationId } = await f.service.commit(plan.ticket, { confirmIncompatibleExemption: true });
    await f.service.jobs.get(operationId).work;
    const record = f.service.operation(operationId).record;
    assert.equal(record.outcome, 'failed');
    assert.equal(record.items[0].exemption.previouslyExempted, true);
    assert.deepEqual(f.exemptionCalls, [], 'must neither re-grant nor revoke a preexisting exemption');
    assert.deepEqual(f.exemptions['sample-incompatible@2.0.0'], ['0.3.0-rc.1']);
});

test('installed version incompatible after DSH upgrade still scans as updatable, prepares, and updates to compatible target', async t => {
    const f = await exemptionFixture(t, {
        name: 'sample-installed-incompat',
        incompatibleVersions: new Set(['1.0.0']),
    });
    const scan = await f.service.scan();
    assert.equal(scan.items[0].canUpdate, true);
    assert.equal(scan.items[0].latestVersion, '2.0.0');
    assert.deepEqual(scan.items[0].reasons, []);
    assert.equal(scan.items[0].installedIncompatible?.requirements?.['engines.dsh'], '>=0.1.0-rc.2 <0.3.0-0');

    const plan = await f.service.prepareBatch([{ name: 'sample-installed-incompat', version: '2.0.0' }]);
    assert.equal(plan.items[0].from, '1.0.0');
    assert.equal(plan.items[0].to, '2.0.0');
    const { operationId } = await f.service.commit(plan.ticket, {});
    await f.service.jobs.get(operationId).work;
    const record = f.service.operation(operationId).record;
    assert.equal(record.outcome, 'applied');
    assert.equal(f.bundles[0].version, '2.0.0');

    // Rolling back from compatible 2.0.0 to still-incompatible 1.0.0 fails with an explicit
    // incompatibility DoctorError instead of claiming the archive is missing or corrupted.
    await assert.rejects(
        () => f.service.prepareRollback('sample-installed-incompat'),
        error => error?.code === 'rollback-target-incompatible'
            && /sample-installed-incompat@1\.0\.0/.test(error.message)
            && /engines\.dsh/.test(error.message)
            && /0\.3\.0-rc\.1/.test(error.message),
    );
});

test('prepareIncompatibleUpdate succeeds when both installed previous and target versions are incompatible', async t => {
    const f = await exemptionFixture(t, {
        name: 'sample-both-incompat',
        incompatibleVersions: new Set(['1.0.0', '2.0.0']),
    });
    const scan = await f.service.scan();
    assert.equal(scan.items[0].installedIncompatible?.requirements?.['engines.dsh'], '>=0.1.0-rc.2 <0.3.0-0');
    assert.equal(scan.items[0].incompatibleUpdate?.version, '2.0.0');
    const plan = await f.service.prepareIncompatibleUpdate('sample-both-incompat', '2.0.0');
    assert.equal(plan.items[0].from, '1.0.0');
    assert.equal(plan.items[0].to, '2.0.0');
    const { operationId } = await f.service.commit(plan.ticket, { confirmIncompatibleExemption: true });
    await f.service.jobs.get(operationId).work;
    assert.equal(f.service.operation(operationId).record.outcome, 'applied');
    assert.equal(f.bundles[0].version, '2.0.0');
});

test('prepareBatch wraps unexpected target staged-version-incompatible as a readable DoctorError', async t => {
    const f = await exemptionFixture(t, {
        name: 'sample-target-turns-incompat',
        incompatibleVersions: new Set(),
    });
    await f.service.scan();
    // Simulate compatibility changing after scan so staging the target rejects it.
    f.stager.compatibility = manifest => manifest.version === '2.0.0'
        ? { name: manifest.name, version: manifest.version, runtimeVersion: '0.3.0-rc.2', requirements: { 'engines.dsh': '>=0.1.0-rc.2 <0.3.0-0' }, exempted: false }
        : undefined;
    await assert.rejects(
        () => f.service.prepareBatch([{ name: 'sample-target-turns-incompat', version: '2.0.0' }]),
        error => error?.code === 'staged-version-incompatible'
            && /sample-target-turns-incompat@2\.0\.0/.test(error.message)
            && /engines\.dsh/.test(error.message)
            && /0\.3\.0-rc\.2/.test(error.message),
    );
});
