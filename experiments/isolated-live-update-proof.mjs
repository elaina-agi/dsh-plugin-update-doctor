// End-to-end proof for the widened isolated-dependency update route.
// The production DoctorService is constructed exactly as index.js does, inside a real
// installed DSH Host. Package mutations go through the official pluginManager only.
// Each mode runs in its own Electron process over one owned temporary profile.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DoctorService } from '../lib/service.js';
import { RegistryStager } from '../lib/staging.js';
import { UnionGenerationStager } from '../lib/union-staging.js';
import { createRunningGenerationVerifier } from '../lib/running-generation.js';
import { inspectUnionArchive, verifyUnionInstalledEntries } from '../lib/union-generation.js';
import { readPendingRestart } from '../lib/restart-lane.js';
import { TaskGate } from '../lib/task-gate.js';

const name = 'dsh-union-search', from = '0.11.1';
let to;
const baselineDigest = '1fa6124447efdd74de065e90b6761b39c5933ac3895e39ec74b10f24521a648a';
const origin = 'https://registry.npmjs.org';
const [rootArg, mode, report, file, stageSource, identityFile, targetVersion = 'latest'] = process.argv.slice(2);
assert(['latest', '0.22.1'].includes(targetVersion));
const anchor = process.env.DSH_INSTALL_DIR;
assert(anchor?.includes('app.asar') && process.versions.electron && !process.env.NODE_OPTIONS);
assert(['seed', 'update', 'rollback', 'restart', 'restart-rollback', 'verify'].includes(mode));
const root = await fs.realpath(resolve(rootArg));
assert.equal(dirname(root), await fs.realpath(tmpdir()));
assert.match(basename(root), /^dsh-isolated-live-proof-[a-f0-9]{32}$/);
// Capture the installation-provided package manager before isolating DSH_* variables.
const NODE_BIN = process.env.DSH_NODE_EXECUTABLE, PNPM_BIN = process.env.DSH_PNPM;
assert(NODE_BIN && PNPM_BIN, 'the launcher must pass its own Node and pnpm');
const maintenance = mode === 'seed';
const data = { mode, pid: process.pid, electron: process.versions.electron, node: process.versions.node, result: 'unverified' };
const profileName = 'live-update-proof';
const profileDir = join(root, 'profiles', profileName);
const restartRoot = join(root, 'state', 'plugin-update-doctor');
let ctx, service;

try {
    process.chdir(root);
    for (const key of Object.keys(process.env)) if (/^DSH_|(?:API_KEY|AUTH_TOKEN|ACCESS_TOKEN|SECRET|PASSWORD)|^npm_config_|^PNPM_/i.test(key)) delete process.env[key];
    const emptyConfig = join(root, 'empty-npm-config');
    const npmEnv = { NPM_CONFIG_USERCONFIG: emptyConfig, NPM_CONFIG_GLOBALCONFIG: emptyConfig };
    Object.assign(process.env, { DSH_HOME: root, DSH_TELEMETRY_DISABLED: '1', HOME: root, USERPROFILE: root,
        APPDATA: join(root, 'AppData', 'Roaming'), LOCALAPPDATA: join(root, 'AppData', 'Local'), CI: 'true', ...npmEnv });
    const require = createRequire(join(anchor, 'package.json'));
    const load = spec => import(pathToFileURL(require.resolve(spec)).href);
    const app = await load('@deepseek-ai/dsh-app-boot');
    const { provideCmdline } = await load('@deepseek-ai/dsh-cmdline');
    const { resolvePluginResource, evaluatePluginCompatibility } = app;
    data.dsh = app.getDshRuntimeVersion();
    const baseline = await fs.readFile(file);
    assert.equal(createHash('sha256').update(baseline).digest('hex'), baselineDigest);
    const baselineEntries = inspectUnionArchive(baseline);
    const stager = new RegistryStager(join(root, 'staged'), { compatibility: manifest => evaluatePluginCompatibility(manifest, {}) });
    if (targetVersion !== 'latest') {
        // Bound the experiment's version list to the requested public release, since
        // production deliberately only offers the latest compatible result it sees.
        // Exact-version metadata, tarballs, closure, Host and verification stay real.
        const list = stager.listVersions.bind(stager);
        stager.listVersions = async (packageName, current, signal) => {
            const result = await list(packageName, current, signal);
            if (packageName !== name || current !== from) return result;
            assert.equal(result.status, 'listed');
            assert.equal(result.registry, origin);
            const selected = result.versions.filter(value => value.version === targetVersion);
            assert.equal(selected.length, 1, 'the requested release must exist in the real npm answer');
            return { ...result, versions: selected, omitted: 0 };
        };
        data.discovery = 'real npm version list narrowed by the test runner';
    }
    const unionStager = new UnionGenerationStager(join(root, 'union-staged'), { registryStager: stager });

    const layers = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'];
    const patchPath = join(profileDir, 'cordis.patch.yml');
    const configPath = join(profileDir, 'cordis.yml');
    if (mode === 'seed') {
        await fs.mkdir(profileDir, { recursive: true });
        await fs.writeFile(emptyConfig, '# owned fixture; no credentials\n', { flag: 'wx' });        await fs.writeFile(join(profileDir, 'package.json'), JSON.stringify({ name: 'owned-live-update-proof', private: true, type: 'module', dependencies: {}, dsh: { profile: { bundles: layers } } }), { flag: 'wx' });
        await fs.writeFile(join(profileDir, 'pnpm-workspace.yaml'), `autoInstallPeers: false\nstrictPeerDependencies: false\nnodeLinker: hoisted\nignoreScripts: true\nregistry: ${origin}\nstoreDir: ${JSON.stringify(join(root, 'pnpm-store'))}\ncacheDir: ${JSON.stringify(join(root, 'pnpm-cache'))}\npackageImportMethod: copy\nminimumReleaseAge: 0\n`, { flag: 'wx' });
        await fs.writeFile(configPath, '[]\n', { flag: 'wx' });
        await fs.writeFile(patchPath, JSON.stringify([
            ...['webserver', 'web-runtime', 'harness-dev-context', 'open-in-app', 'directory-picker', 'client-hmr',
                'session-title-llm', 'llm-deepseek', 'llm-deepseek-account', 'llm-pi-ai', 'session-telemetry-otel',
                'desktop-product-telemetry', 'product-analytics'].map(id => ({ id, disabled: true })),
            { id: 'credentials', config: { path: join(root, 'owned-empty-store.yaml'), dshHome: root, watch: false } },
            { id: 'agent-loop', config: { agents: [] } },
            { id: 'web', config: { searchProvider: 'ddg', fetchProvider: 'http' } },
            { id: 'web-search-free', name, config: { provider: 'bing', blockSystemSearch: true, legacyYamlMigrated: true, advanceFetchAllowPrivate: true, disabledEngines: [] } },
            { id: 'plugin-manager', config: { registry: origin, fallbackRegistries: [], inspectTimeoutMs: 45000, lockWaitMs: 10000, idleTimeoutMs: 90000 } },
        ]), { flag: 'wx' });
    }
    const originalPatch = await fs.readFile(patchPath);
    const context = { name: profileName, dir: profileDir, cwd: root, home: root, patchPath,
        installAnchor: join(anchor, 'package.json'), overlays: maintenance ? [{ id: 'hmr', disabled: true }, { id: 'web-search-free', disabled: true }] : [],
        startedBundles: [], telemetryDisabledEnv: '1',
        packageManager: { command: NODE_BIN, args: [PNPM_BIN],
            env: { CI: 'true', ...npmEnv } } };
    const profile = app.loadProfileDirectory(profileName, profileDir, context.installAnchor);
    context.startedBundles = profile.manifest?.dsh?.profile?.bundles ?? layers;
    const resolution = await app.createRuntimeResolution({ installAnchor: context.installAnchor, profile, home: root });
    let ready = false;
    const listeners = new Set();
    ctx = await app.boot(profileName, configPath, app.readProfilePatches(profileName, context, profile), async c => {
        c.provide('profileContext', context);
        await c.plugin(app.PluginPackages, { resolution });
        provideCmdline(c, { args: ['--no-open', '--port', '0'], exit(code) { throw Error('Unexpected fixture exit ' + code); },
            ready: { onReady(fn) { if (ready) fn(); else listeners.add(fn); return () => listeners.delete(fn); } } });
    }, pathToFileURL(join(profileDir, 'package.json')).href);
    ready = true;
    for (const fn of listeners) fn();
    listeners.clear();
    const manager = ctx.get('pluginManager');
    assert(manager && ctx.get('agents').list().length === 0);
    data.hmr = Boolean(ctx.get('hmr'));
    assert.equal(data.hmr, !maintenance);
    const locate = async () => fs.realpath(app.resolveBundleDir(profileName, name, context.installAnchor, profileDir));
    const entryRows = () => [...ctx.loader.entries()].filter(entry => entry.options.name === name && entry.options.id === 'web-search-free');
    async function state() {
        const b = (await manager.listBundles()).find(entry => entry.name === name);
        const rows = (await manager.listPlugins()).filter(row => row.moduleName === name);
        return { version: b?.version ?? null, installed: b?.installed === true, enabled: b?.enabled === true,
            source: b?.source?.startsWith('file:') ? 'local-generation-archive' : b?.source ?? null,
            registryUpdate: b?.update === 'registry', rows: rows.map(({ enabled, fiberPhase }) => ({ enabled, fiberPhase })),
            namespaceLoaded: entryRows().some(entry => !!entry.moduleNamespace) };
    }
    service = new DoctorService({ manager, profile, runtimeVersion: data.dsh,
        resolvePackage: async packageName => app.resolveBundleDir(profileName, packageName, context.installAnchor, profileDir),
        probeLocks: async () => ({ status: 'checked', evidence: 'unknown', files: [] }),
        statePath: join(restartRoot, 'history.json'), taskGate: new TaskGate(ctx.get('agents')),
        stager, unionStager, verifyRunningGeneration: createRunningGenerationVerifier({
            entries: () => ctx.loader.entries(),
            resolveShared: (specifier, fromUrl) => resolvePluginResource(specifier, fromUrl),
        }), hmrAvailable: Boolean(ctx.get('hmr')), manualContext: null });
    await service.initialize();
    console.log('PHASE ' + mode + ' Host ready');

    if (mode === 'seed') {
        data.before = await state();
        assert.equal(data.before.installed, false);
        // Reproduce the user's real starting state: the doctor's own derived generation
        // archive plus the identity record that named it, copied into this owned profile.
        const identity = JSON.parse(await fs.readFile(identityFile, 'utf8'));
        const record = identity.installed.find(value => value.name === name && value.version === from);
        assert(record && record.sha256 === baselineDigest, 'the fixture must start from the recorded derived baseline');
        const stageKey = record.runtimeGeneration.stageKey;
        assert.equal(basename(stageSource), stageKey);
        await fs.cp(stageSource, join(root, 'union-staged', stageKey), { recursive: true, errorOnExist: true, force: false });
        await fs.mkdir(restartRoot, { recursive: true });
        await fs.writeFile(join(restartRoot, 'identities.json'), JSON.stringify({ schemaVersion: 4, installed: [record], recoveries: [] }));
        const installed = await manager.installBundle(join(root, 'union-staged', stageKey, 'package.tgz'),
            { registry: origin, enabled: true, saveExact: true, expected: { name, version: from } });
        data.install = { application: installed.application, restartReason: installed.restartReason ?? null, changed: installed.changed,
            error: installed.error?.code ?? null, diagnostic: String(installed.error?.diagnostic ?? '').slice(0, 600),
            exitCode: installed.packageResult?.exitCode ?? null };
        assert.equal(installed.application, 'restart-required', JSON.stringify(data.install));
        data.after = await state();
        assert.equal(data.after.version, from);
        assert.equal(data.after.source, 'local-generation-archive');
        assert(!entryRows().some(entry => entry.moduleNamespace), 'maintenance Host never loads the seeded bundle');
        data.verifiedFiles = (await verifyUnionInstalledEntries(baselineEntries, await locate())).files;
        data.result = 'baseline-seeded';
    } else if (mode !== 'verify') {
        data.before = await state();
        assert.equal(data.before.version, from);
        const scan = await service.scan(AbortSignal.timeout(180000));
        const item = scan.items.find(value => value.name === name);
        data.scan = { versionStatus: item.versionStatus, updateStatus: item.updateStatus, canUpdate: item.canUpdate,
            latestVersion: item.latestVersion, reasons: item.reasons,
            generationPreflight: item.generationPreflight?.status ?? null,
            closurePackages: item.generationPreflight?.closurePackages ?? null };
        to = item.latestVersion;
        if (targetVersion !== 'latest') assert.equal(to, targetVersion);
        data.from = from; data.to = to;
        assert(/^\d+\.\d+\.\d+$/.test(to ?? ''), 'the check must offer a stable target');
        assert.equal(item.versionStatus, 'available');
        assert.deepEqual(item.reasons, [], 'the widened admission leaves no blanket refusal');
        assert.equal(item.canUpdate, true, 'the isolated route is now offered for this class');
        assert.equal(item.generationPreflight?.status, 'download-required');
        const plan = await service.prepareBatch([{ name, version: to }], AbortSignal.timeout(240000));
        data.plan = { installMode: plan.items[0].installMode, acknowledged: plan.unionGenerationRequiresAcknowledgement === true,
            contractDigest: plan.items[0].contractDigest, closure: plan.items[0].dependencyClosure ?? null };
        assert.equal(plan.items[0].installMode, 'union-generation');
        assert.equal(plan.unionGenerationRequiresAcknowledgement, true);
        assert(plan.items[0].dependencyClosure?.packages >= 1, 'the new dependency is embedded');
        const simulateRestart = mode === 'restart' || mode === 'restart-rollback';
        if (mode === 'rollback' || simulateRestart) {
            const targetArchive = resolve(join(unionStager.root, ...plan.items[0].nextReference.archiveKey.split('/')));
            let injected = false;
            const actual = service.manager;
            service.manager = new Proxy(actual, { get(target, key) {
                if (key === 'installBundle') return async (spec, options) => {
                    if (!injected && typeof spec === 'string' && resolve(spec) === targetArchive) {
                        injected = true;
                        if (simulateRestart) {
                            const real = await target.installBundle(spec, options);
                            assert.equal(real.application, 'applied');
                            data.injectedRestart = { actual: real.application, reported: 'restart-required' };
                            return { ...real, application: 'restart-required', changed: true, restartReason: 'fixture-handoff' };
                        }
                        data.injectedTargetRejection = 'observed';
                        return { application: 'failed', stage: 'install', changed: false,
                            error: { code: 'fixture-target-install-rejected', diagnostic: 'Owned proof injects one target-install rejection.' } };
                    }
                    const value = Reflect.get(target, key, target);
                    return value.call(target, spec, options);
                };
                const value = Reflect.get(target, key, target);
                return typeof value === 'function' ? value.bind(target) : value;
            } });
            if (mode === 'rollback') data.injectedTargetRejection = 'armed';
        }
        const committed = await service.commit(plan.ticket, { taskPolicy: 'wait-for-idle', confirmUnionGeneration: true });
        assert.equal(typeof committed.operationId, 'string');
        let operation;
        for (let attempt = 0; attempt < 120; attempt++) {
            operation = service.operation(committed.operationId);
            if (['finished', 'unknown', 'interrupted'].includes(operation.phase)) break;
            await new Promise(done => setTimeout(done, 1000));
        }
        const record = operation?.record ?? {};
        const outcome = record.items?.find(value => value.name === name) ?? {};
        data.operation = { phase: operation?.phase ?? null, status: outcome.status ?? null,
            diagnostic: outcome.diagnostic ?? null, restartHandoff: outcome.restartHandoff === true,
            verification: outcome.verification ?? null,
            errorCode: outcome.result?.error?.code ?? null, application: outcome.result?.application ?? null,
             result: outcome.result ?? null, restore: outcome.restore ?? null,
             restoreVerification: outcome.restoreVerification ?? null,
             unionDispatchStarted: outcome.unionDispatchStarted === true, unionUntouched: outcome.unionUntouched === true,
            outcome: record.outcome ?? null, recordErrorCode: record.errorCode ?? null, recordError: record.error ?? null,
            failurePhase: record.failurePhase ?? null,
            steps: (operation?.steps ?? []).slice(-6).map(step => step.step ?? step.name ?? String(step)) };
        assert.notEqual(operation?.phase, 'unknown', JSON.stringify(data.operation));
        const pending = await readPendingRestart(service.restartRoot);
        data.restartPending = pending ? { from: pending.from, to: pending.to, installMode: pending.installMode } : null;
        data.after = await state();
        if (simulateRestart) {
            assert.equal(data.injectedRestart?.actual, 'applied');
            assert.equal(outcome.status, 'restart-required');
            assert.equal(outcome.restartHandoff, true);
            assert(pending);
        } else if (mode === 'update') {
            const applied = outcome.status === 'updated' && outcome.verification?.runtime?.status === 'verified' && data.after.namespaceLoaded;
            assert(data.after.version === to && (applied || pending && outcome.status === 'restart-required'),
                JSON.stringify({ after: data.after, operation: data.operation }));
        } else {
            assert.equal(pending, null, 'the injected failure must restore in-process');
            assert.equal(data.injectedTargetRejection, 'observed', 'the target install rejection must be injected once');
            assert.equal(outcome.status, 'failed');
            assert.equal(outcome.result?.error?.code, 'fixture-target-install-rejected');
            assert.equal(outcome.restore?.application, 'applied', 'the exact old archive must be restored');
            assert.equal(outcome.restoreVerification?.runtime?.status, 'verified');
            assert.equal(data.after.version, from);
            assert.equal(data.after.namespaceLoaded, true);
        }
        if (pending) {
            assert.equal(pending.to, to);
            assert.equal(data.after.version, to, 'the verified target is already written before the restart');
            const staged = await unionStager.reopen(pending.nextReference);
            const entries = inspectUnionArchive(await fs.readFile(staged.archivePath));
            assert(entries.some(entry => /\/bin\/restore\.js$/.test(entry.name)), 'the new generation carries bin/restore.js');
            data.binInGeneration = true;
            // The next process re-verifies exactly this staged target and rollback pair.
            await fs.writeFile(join(root, 'proof-references.json'), JSON.stringify({ to, next: pending.nextReference, previous: pending.previousReference,
                expected: mode === 'restart-rollback' ? from : to, pending: true, rejectTarget: mode === 'restart-rollback' }));
        } else {
            // HMR-capable Hosts may apply the generation in-process. The operation record
            // still owns the exact pair, so the fresh process can verify it and exercise
            // the same startup/rollback path without requiring a restart handoff.
            assert(outcome.nextReference && outcome.previousReference, 'the completed operation must retain both generation references');
            if (mode === 'update') assert.equal(outcome.status, 'updated');
            else assert.equal(outcome.restoreVerification?.runtime?.status, 'verified');
            const staged = await unionStager.reopen(outcome.nextReference);
            const entries = inspectUnionArchive(await fs.readFile(staged.archivePath));
            assert(entries.some(entry => /\/bin\/restore\.js$/.test(entry.name)), 'the new generation carries bin/restore.js');
            data.binInGeneration = true;
            await fs.writeFile(join(root, 'proof-references.json'), JSON.stringify({ to, next: outcome.nextReference, previous: outcome.previousReference, expected: mode === 'rollback' ? from : to, pending: false }));
        }
        data.result = mode === 'rollback' ? 'failed-update-rolled-back' : pending ? 'restart-handoff-recorded' : 'update-dispatched';
    } else {
        // Fresh process: finish the recorded handoff exactly like index.js does at startup.
        const references = JSON.parse(await fs.readFile(join(root, 'proof-references.json'), 'utf8'));
        to = references.to;
        data.from = from; data.to = to;
        if (references.rejectTarget) {
            const verify = service.verifyRunningGeneration;
            service.verifyRunningGeneration = async (directory, reference, options) => {
                if (reference.archiveKey === references.next.archiveKey) {
                    data.injectedFreshStartFailure = 'target-runtime-verification';
                    return false;
                }
                return verify(directory, reference, options);
            };
        }
        const resumed = await service.resumePendingRestart();
        data.restartResult = resumed ? { outcome: resumed.outcome, reason: resumed.reason ?? null,
            target: resumed.target?.status ?? null, rollback: resumed.rollback ? { application: resumed.rollback.application, bytesVerified: resumed.rollback.bytesVerified === true } : null } : null;
        if (references.pending) {
            assert.equal(resumed?.outcome, references.rejectTarget ? 'rolled-back' : 'applied', JSON.stringify(data.restartResult));
            const tracked = service.identities.get(name);
            assert.equal(tracked?.archiveKey, (references.rejectTarget ? references.previous : references.next).archiveKey);
            assert.equal(service.recoveryFor(name), undefined, 'a completed handoff clears stale recovery');
        } else assert.equal(resumed, null);
        const deadline = Date.now() + 60000;
        let current = await state();
        while (!current.namespaceLoaded && Date.now() < deadline) {
            await new Promise(done => setTimeout(done, 1000));
            current = await state();
        }
        data.state = current;
        const expected = references.expected;
        assert(expected === to || expected === from);
        assert.equal(current.version, expected, JSON.stringify({ resumed: data.restartResult, state: current }));
        assert.equal(current.source, 'local-generation-archive');
        assert.deepEqual(current.rows, [{ enabled: true, fiberPhase: 'active' }]);
        const directory = await locate();
        const manifest = JSON.parse(await fs.readFile(join(directory, 'package.json'), 'utf8'));
        const [entry] = entryRows();
        assert(entry?.moduleNamespace);
        const originalEntry = pathToFileURL(await fs.realpath(join(directory, manifest.main))).href;
        assert.equal(entry.moduleNamespace, await import(originalEntry), 'the exact loaded namespace, not merely an active row');
        data.namespaceExact = true;
        if (expected === to) {
            data.verifiedFiles = (await unionStager.verifyInstalledArchive(references.next, directory)).files;
            data.rollbackReferenceVerified = (await unionStager.reopen(references.previous)).version;
        } else {
            data.verifiedFiles = (await unionStager.verifyInstalledArchive(references.previous, directory)).files;
        }
        const html = createServer((_request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8');
            response.end('<!doctype html><html><body><article><h1>Owned live update fixture</h1></article></body></html>'); });
        try {
            html.listen(0, '127.0.0.1'); await once(html, 'listening');
            const url = `http://127.0.0.1:${html.address().port}/proof`;
            const reply = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: randomUUID(), name: 'advance_fetch',
                arguments: JSON.stringify({ url, fields: 'title=article h1' }) }], signal: AbortSignal.timeout(15000) });
            const response = reply.results[0]?.result;
            data.localFunction = response?.isError === false && response.value?.extracted?.[0]?.value === 'Owned live update fixture';
            if (!data.localFunction) data.functionDiagnostic = JSON.stringify(response ?? null).slice(0, 1200);
        } finally { if (html.listening) { html.closeAllConnections(); await new Promise(done => html.close(done)); } }
        assert.equal(data.localFunction, true, data.functionDiagnostic);
        if (expected === to) {
            const command = Object.keys(manifest.bin ?? {})[0];
            assert(command, 'the new manifest declares a command entry');
            const shim = await fs.readFile(join(profileDir, 'node_modules', '.bin', command + '.cmd'), 'utf8');
            assert.match(shim, /restore\.js/i);
            data.commandShim = 'verified without executing the restore command';
        }
        data.result = 'fresh-start-observed';
    }
    assert((await fs.readFile(patchPath)).equals(originalPatch), 'the profile patch changed unexpectedly');
} catch (error) {
    data.error = String(error?.stack ?? error).split(root).join('<fixture>').slice(0, 9500);
    process.exitCode = 1;
} finally {
    if (service) { try { await service.dispose(); } catch { /* reported through the page, not the exit code */ } }
    if (ctx) {
        let timeout;
        try { await Promise.race([ctx.fiber.dispose(), new Promise((_, fail) => { timeout = setTimeout(() => fail(Error('owned Host disposal deadline')), 12000); })]); }
        catch (error) { data.disposalError = error.message; process.exitCode = 1; }
        finally { clearTimeout(timeout); }
    }
    await fs.writeFile(report, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
    await new Promise(done => process.stdout.write(JSON.stringify(data) + '\n', done));
    process.exit(process.exitCode ?? 0);
}
