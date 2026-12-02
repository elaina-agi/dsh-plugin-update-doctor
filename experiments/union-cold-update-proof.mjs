// Stock DSH comparison for a previously isolated local bundle and an intact npm target.
// This is a proof, not an alternate production profile writer. The controller creates
// one owned temporary root and runs each mode in a different Electron process.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RegistryStager } from '../lib/staging.js';
import { UnionGenerationStager } from '../lib/union-staging.js';
import { inspectUnionArchive, verifyUnionInstalledEntries } from '../lib/union-generation.js';

const name = 'dsh-union-search', from = '0.11.1', to = '0.22.1';
const baselineDigest = '1fa6124447efdd74de065e90b6761b39c5933ac3895e39ec74b10f24521a648a';
const origin = 'https://registry.npmjs.org';
const [rootArg, mode, report, node, pnpm] = process.argv.slice(2);
const anchor = process.env.DSH_INSTALL_DIR;
assert(anchor?.includes('app.asar') && process.versions.electron && !process.env.NODE_OPTIONS);
assert(['seed', 'old-start', 'write-target', 'new-start', 'write-rollback', 'restored-start'].includes(mode));
const root = await fs.realpath(resolve(rootArg));
assert.equal(dirname(root), await fs.realpath(tmpdir()));
assert.match(basename(root), /^dsh-cold-update-proof-[a-f0-9]{32}$/);
const maintenance = ['seed', 'write-target', 'write-rollback'].includes(mode);
const data = { mode, pid: process.pid, electron: process.versions.electron, node: process.versions.node, result: 'unverified' };
const profileName = 'cold-update-proof';
const profileDir = join(root, 'profiles', profileName);
const file = join(root, 'baseline.tgz');
let ctx;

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
    data.dsh = app.getDshRuntimeVersion();
    const baseline = await fs.readFile(file);
    assert.equal(createHash('sha256').update(baseline).digest('hex'), baselineDigest);
    const baselineEntries = inspectUnionArchive(baseline);
    const manifests = new RegistryStager(join(root, 'registry'), { compatibility: manifest => app.evaluatePluginCompatibility(manifest, {}) });
    const signal = AbortSignal.timeout(45000);
    const inspect = version => manifests.inspectPackage(name, version, { origin, signal });
    const locate = async () => fs.realpath(app.resolveBundleDir(profileName, name, join(anchor, 'package.json'), profileDir));

    // Only initialize the empty, owned fixture. All package mutations below go through pluginManager.
    const layers = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'];
    const patchPath = join(profileDir, 'cordis.patch.yml');
    const configPath = join(profileDir, 'cordis.yml');
    const context = { name: profileName, dir: profileDir, cwd: root, home: root, patchPath,
        installAnchor: join(anchor, 'package.json'), overlays: maintenance ? [{ id: 'hmr', disabled: true }, { id: 'web-search-free', disabled: true }] : [],
        startedBundles: [], telemetryDisabledEnv: '1', packageManager: { command: node, args: [pnpm], env: { CI: 'true', ...npmEnv } } };
    if (mode === 'seed') {
        await fs.mkdir(profileDir, { recursive: true });
        await fs.writeFile(emptyConfig, '# owned fixture; no credentials\n', { flag: 'wx' });
        await fs.writeFile(join(profileDir, 'package.json'), JSON.stringify({ name: 'owned-cold-update-proof', private: true, type: 'module', dependencies: {}, dsh: { profile: { bundles: layers } } }), { flag: 'wx' });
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
    const entries = () => [...ctx.loader.entries()].filter(entry => entry.options.name === name && entry.options.id === 'web-search-free');
    async function state() {
        const b = (await manager.listBundles()).find(entry => entry.name === name);
        const rows = (await manager.listPlugins()).filter(row => row.moduleName === name);
        return { version: b?.version ?? null, installed: b?.installed === true, enabled: b?.enabled === true,
            source: b?.source?.startsWith('file:') ? 'fixture-local-archive' : b?.source ?? null,
            registryUpdate: b?.update === 'registry', rows: rows.map(({ enabled, fiberPhase }) => ({ enabled, fiberPhase })),
            namespaceLoaded: entries().some(entry => !!entry.moduleNamespace) };
    }
    const assertPackage = (actual, version, source) => {
        assert.equal(actual.version, version);
        assert.equal(actual.installed, true);
        assert.equal(actual.enabled, true);
        assert.equal(actual.source, source);
        assert.equal(actual.registryUpdate, source === `${name}@${to}`);
    };
    const verifyOld = async () => { await verifyUnionInstalledEntries(baselineEntries, await locate()); return baselineEntries.length; };
    const verifyNew = async original => {
        await manifests.verifyInstalledOriginal(original, await locate());
        return inspectUnionArchive(original.sourceBytes).length;
    };
    const install = async (spec, version) => {
        const result = await manager.installBundle(spec, { registry: origin, enabled: true, saveExact: true, expected: { name, version } });
        data.install = { application: result.application, restartReason: result.restartReason ?? null, changed: result.changed,
            error: result.error?.code ?? null, exitCode: result.packageResult?.exitCode ?? null };
        assert.equal(result.application, 'restart-required', JSON.stringify(result));
        assert.equal(result.restartReason, 'no-hmr', JSON.stringify(result));
        assert.equal(result.packageResult?.exitCode, 0, JSON.stringify(result));
        assert(!entries().some(entry => entry.fiber || entry.moduleNamespace), 'maintenance never loads the affected bundle');
    };
    console.log('PHASE ' + mode + ' Host ready');
    if (maintenance) {
        data.before = await state();
        assert.equal(data.before.namespaceLoaded, false);
        if (mode === 'seed') {
            assert.equal(data.before.installed, false);
            const oldPublic = await inspect(from);
            const newPublic = await inspect(to);
            const isolated = new UnionGenerationStager(join(root, 'generation'), { registryStager: manifests });
            await isolated._canonical(name, from, signal, { origin, inspectOnly: true });
            const isolatedTarget = await isolated._canonical(name, to, signal, { origin, inspectOnly: true });
            assert.equal(isolatedTarget.manifest.version, to);
            data.preflight = { oldSHA256: oldPublic.originalSha256, newSHA256: newPublic.originalSha256, derivedBaselineSHA256: baselineDigest,
                isolatedTargetContract: 'passed', bin: newPublic.manifest.bin, undici: newPublic.manifest.dependencies.undici };
        } else if (mode === 'write-target') {
            assertPackage(data.before, from, 'fixture-local-archive');
            await verifyOld();
        } else {
            assertPackage(data.before, to, `${name}@${to}`);
            await verifyNew(await inspect(to));
        }
        const target = mode === 'write-target';
        await install(target ? `${name}@${to}` : file, target ? to : from);
        data.after = await state();
        assertPackage(data.after, target ? to : from, target ? `${name}@${to}` : 'fixture-local-archive');
        data.verifiedFiles = target ? await verifyNew(await inspect(to)) : await verifyOld();
        data.result = 'written-awaiting-fresh-host';
    } else {
        const target = mode === 'new-start';
        data.state = await state();
        assertPackage(data.state, target ? to : from, target ? `${name}@${to}` : 'fixture-local-archive');
        assert.deepEqual(data.state.rows, [{ enabled: true, fiberPhase: 'active' }]);
        const directory = await locate();
        const manifest = JSON.parse(await fs.readFile(join(directory, 'package.json'), 'utf8'));
        data.verifiedFiles = target ? await verifyNew(await inspect(to)) : await verifyOld();
        const [entry] = entries();
        assert(entry?.moduleNamespace);
        const originalEntry = pathToFileURL(await fs.realpath(join(directory, manifest.exports['.']))).href;
        assert.equal(entry.moduleNamespace, await import(originalEntry), 'verify the exact loaded namespace, not merely the active row');
        data.namespaceExact = true;
        if (target) {
            const command = Object.keys(manifest.bin)[0];
            const shim = await fs.readFile(join(profileDir, 'node_modules', '.bin', command + '.cmd'), 'utf8');
            assert.match(shim, /bin[\\/]restore\.js/i);
            data.commandShim = 'verified without executing the restore command';
        }
        const html = createServer((_request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8');
            response.end('<!doctype html><html><body><article><h1>Owned cold update fixture</h1></article></body></html>'); });
        try {
            html.listen(0, '127.0.0.1'); await once(html, 'listening');
            const url = `http://127.0.0.1:${html.address().port}/proof`;
            const reply = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: randomUUID(), name: 'advance_fetch',
                arguments: JSON.stringify({ url, fields: 'title=article h1' }) }], signal: AbortSignal.timeout(15000) });
            const response = reply.results[0]?.result;
            data.localFunction = response?.isError === false && response.value?.extracted?.[0]?.value === 'Owned cold update fixture';
            if (!data.localFunction) data.functionDiagnostic = JSON.stringify(response ?? null).slice(0, 1500);
        } finally { if (html.listening) { html.closeAllConnections(); await new Promise(done => html.close(done)); } }
        data.result = 'active-exact-namespace';
    }
    assert((await fs.readFile(patchPath)).equals(originalPatch), 'profile patch changed unexpectedly');
} catch (error) {
    data.error = String(error?.stack ?? error).split(root).join('<fixture>').slice(0, 9500);
    process.exitCode = 1;
} finally {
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
