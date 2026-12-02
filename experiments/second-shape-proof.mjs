// Owned synthetic root package; production staging and an unmodified installed DSH Host.
// Host setup follows union-structural-proof-runner.mjs. No package is published.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { needsDependencyIsolation } from '../lib/dependency-generation-policy.js';
import { createRunningGenerationVerifier } from '../lib/running-generation.js';
import { RegistryStager } from '../lib/staging.js';
import { inspectUnionArchive, packUnionArchive } from '../lib/union-generation.js';
import { UnionGenerationStager } from '../lib/union-staging.js';

const [rootArg, pnpm, node, outputArg] = process.argv.slice(2);
const anchor = process.env.DSH_INSTALL_DIR;
assert(anchor?.includes('app.asar') && process.versions.electron && !process.env.NODE_OPTIONS);
assert(rootArg && pnpm && node && outputArg);
const root = await fs.realpath(resolve(rootArg)), output = resolve(outputArg);
assert.equal(dirname(root), await fs.realpath(tmpdir()));
assert.match(basename(root), /^dsh-second-shape-proof-[a-f0-9]{32}$/);
assert.equal(await fs.readFile(join(root, '.owned'), 'utf8'), basename(root));
const name = 'dsh-owned-html-shape-proof', from = '1.0.0', to = '1.1.0';
const origin = 'https://registry.npmjs.org';
const id = 'owned-html-shape-proof';
const digest = (algorithm, value, encoding = 'hex') => createHash(algorithm).update(value).digest(encoding);
const archives = new Map();
const result = { name, from, to, status: 'unverified', electron: process.versions.electron,
    node: process.versions.node, pid: process.pid, steps: [], rootSources: {}, dependencies: [] };
let ctx;

function ownedRelease(version) {
    const next = version === to;
    const host = next ? 'dist/backend/runtime.mjs' : 'host/entry.js';
    const patch = next ? 'config/releases/host.yml' : 'bundle.yml';
    const declarations = { cheerio: '1.0.0', turndown: next ? '^7.2.0' : '7.2.0', '@joplin/turndown-plugin-gfm': '1.0.62',
        ...(next ? { 'escape-html': '1.0.3' } : {}) };
    const manifest = { name, version, private: true, type: 'module', main: host, dependencies: declarations,
        exports: { '.': next ? { types: './dist/backend/runtime.d.ts', import: './' + host, default: './dist/backend/fallback.mjs' } : './' + host,
            './package.json': './package.json',
            ...(next ? { './format/*': { node: './dist/format/*.mjs', default: './dist/format/*.mjs' } } : {}) },
        ...(next ? { bin: { 'owned-html-shape': 'tools/html-shape.cjs' } } : {}),
        dsh: { bundle: { patch: './' + patch } } };
    const source = `import { load } from 'cheerio';
import Turndown from 'turndown';
import gfm from '@joplin/turndown-plugin-gfm';
${next ? `import escape from 'escape-html';\nimport { stamp } from '${name}/format/stamp';` : ''}
export const name = ${JSON.stringify(id)};
export const marker = '${version}:${host}';
export const origin = import.meta.url;
export let active = false;
export function apply(ctx) {
    ctx.effect(() => { active = true; return () => { active = false; }; });
}
export function exercise(html) {
    const $ = load(html);
    const formatter = new Turndown().use(gfm.gfm);
    return { title: $('h1').text(), markdown: formatter.turndown($('article').html()),
        ${next ? `escaped: stamp(escape('<tag> & "quoted"')),` : ''}
        depUrls: ${JSON.stringify(Object.keys(declarations))}.map(spec => import.meta.resolve(spec)) };
}
`;
    const files = { 'package.json': JSON.stringify(manifest, null, 2), [patch]: JSON.stringify([{ insert: [{ id, name, config: {} }] }]),
        [host]: source, ...(next ? { 'dist/backend/runtime.d.ts': 'export declare const marker: string;\n',
            'dist/backend/fallback.mjs': 'export const marker = "default-fallback-not-host";\nexport function apply() {}\n',
            'dist/format/stamp.mjs': 'export const stamp = value => `new:${value}`;\n',
            'tools/html-shape.cjs': '#!/usr/bin/env node\nprocess.stdout.write("owned HTML sample bin 1.1.0\\n");\n' } : {}) };
    const bytes = packUnionArchive(Object.entries(files).map(([path, text]) => ({ name: 'package/' + path, bytes: Buffer.from(text) })));
    const integrity = 'sha512-' + digest('sha512', bytes, 'base64');
    const archiveUrl = `${origin}/${name}/-/${name}-${version}.tgz`;
    const info = { ...manifest, dist: { tarball: archiveUrl, integrity } };
    result.rootSources[version] = { provenance: 'owned-synthetic-not-published', sha256: digest('sha256', bytes), integrity,
        host, hostSha256: digest('sha256', source), patch, dependencies: declarations, exports: manifest.exports, bin: manifest.bin ?? null };
    archives.set(`${origin}/${name}/${version}`, () => Response.json(info));
    archives.set(archiveUrl, () => new Response(bytes));
    return { bytes, declarations, host, manifest };
}

async function step(label, work) {
    console.log('START ' + label);
    const started = Date.now();
    try { const value = await work(); result.steps.push({ label, status: 'complete', ms: Date.now() - started }); return value; }
    catch (error) { result.steps.push({ label, status: 'failed', ms: Date.now() - started, error: String(error) }); throw error; }
}

function contained(base, path) {
    const rel = relative(base, path);
    return rel !== '' && !isAbsolute(rel) && rel.split(/[\\/]/)[0] !== '..';
}

try {
    process.chdir(root);
    for (const key of Object.keys(process.env)) if (/^DSH_|API_KEY|AUTH_TOKEN|ACCESS_TOKEN|SECRET|PASSWORD|^NPM_CONFIG_|^PNPM_/i.test(key)) delete process.env[key];
    const emptyConfig = join(root, 'empty-npm-config');
    await fs.writeFile(emptyConfig, '# owned; no credentials\n', { flag: 'wx' });
    const npmEnv = { NPM_CONFIG_USERCONFIG: emptyConfig, NPM_CONFIG_GLOBALCONFIG: emptyConfig };
    Object.assign(process.env, { DSH_HOME: root, DSH_TELEMETRY_DISABLED: '1', HOME: root, USERPROFILE: root,
        APPDATA: join(root, 'AppData', 'Roaming'), LOCALAPPDATA: join(root, 'AppData', 'Local'), CI: 'true', ...npmEnv });
    const require = createRequire(join(anchor, 'package.json'));
    const load = pkg => import(pathToFileURL(require.resolve(pkg)).href);
    const app = await load('@deepseek-ai/dsh-app-boot');
    const { provideCmdline } = await load('@deepseek-ai/dsh-cmdline');
    result.dsh = app.getDshRuntimeVersion();
    assert.equal(result.dsh, '0.2.2-rc.5');
    const [baseline, target] = [ownedRelease(from), ownedRelease(to)];
    assert.equal(needsDependencyIsolation(name, baseline.manifest), true);
    assert.equal(needsDependencyIsolation(name, target.manifest), true);
    result.structuralSelection = true;
    const fixtureArchive = join(root, `${name}-${from}.tgz`);
    await fs.writeFile(fixtureArchive, baseline.bytes, { flag: 'wx' });
    const fetchRoot = (address, options) => {
        options.signal.throwIfAborted();
        assert.equal(options.credentials, 'omit');
        const produce = archives.get(new URL(address).href);
        assert(produce, `Unexpected synthetic root request: ${address}`);
        return produce();
    };
    const registryStager = new RegistryStager(join(root, 'registry-stage'), { fetcher: fetchRoot,
        compatibility: manifest => app.evaluatePluginCompatibility(manifest, {}) });
    // Deliberately do not inject a dependency fetcher: closure/proof requests go to actual npm.
    const stager = new UnionGenerationStager(join(root, 'isolated-stage'), { registryStager });

    const profileName = 'owned-second-shape-proof';
    const profileDir = join(root, 'profiles', profileName);
    const bundles = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'];
    const profileContext = { name: profileName, dir: profileDir, cwd: root, home: root, patchPath: join(profileDir, 'cordis.patch.yml'),
        installAnchor: join(anchor, 'package.json'), startedBundles: bundles, overlays: [], telemetryDisabledEnv: '1',
        packageManager: { command: node, args: [pnpm], env: { CI: 'true', ...npmEnv } } };
    const config = join(profileDir, 'cordis.yml');
    await fs.mkdir(profileDir, { recursive: true });
    await fs.writeFile(join(profileDir, 'package.json'), JSON.stringify({ name: profileName, private: true, type: 'module',
        dependencies: {}, dsh: { profile: { bundles } } }), { flag: 'wx' });
    await fs.writeFile(join(profileDir, 'pnpm-workspace.yaml'), `autoInstallPeers: false\nstrictPeerDependencies: false\nnodeLinker: hoisted\nignoreScripts: true\nregistry: ${origin}\nstoreDir: ${JSON.stringify(join(root, 'pnpm-store'))}\ncacheDir: ${JSON.stringify(join(root, 'pnpm-cache'))}\npackageImportMethod: copy\nminimumReleaseAge: 0\n`, { flag: 'wx' });
    const disabled = ['webserver', 'web-runtime', 'web-search-free', 'harness-dev-context', 'open-in-app', 'directory-picker', 'client-hmr',
        'session-title-llm', 'llm-deepseek', 'llm-deepseek-account', 'llm-pi-ai', 'session-telemetry-otel', 'desktop-product-telemetry', 'product-analytics'];
    const patch = JSON.stringify([
        ...disabled.map(id => ({ id, disabled: true })),
        { id: 'credentials', config: { path: join(root, 'owned-empty-store.yaml'), dshHome: root, watch: false } },
        { id: 'agent-loop', config: { agents: [] } },
        { id: 'plugin-manager', config: { registry: origin, fallbackRegistries: [], inspectTimeoutMs: 45000, lockWaitMs: 10000, idleTimeoutMs: 120000 } },
    ]);
    await fs.writeFile(profileContext.patchPath, patch, { flag: 'wx' });
    await fs.writeFile(config, '[]\n', { flag: 'wx' });
    const profile = app.loadProfileDirectory(profileName, profileDir, profileContext.installAnchor);
    const resolution = await app.createRuntimeResolution({ installAnchor: profileContext.installAnchor, profile, home: root });
    let ready = false;
    const listeners = new Set();
    await step('boot-stock-host', async () => {
        ctx = await app.boot(profileName, config, app.readProfilePatches(profileName, profileContext, profile), async c => {
            c.provide('profileContext', profileContext);
            await c.plugin(app.PluginPackages, { resolution });
            provideCmdline(c, { args: ['--no-open', '--port', '0'], exit: code => { throw Error('Unexpected owned Host exit: ' + code); },
                ready: { onReady(fn) { if (ready) fn(); else listeners.add(fn); return () => listeners.delete(fn); } } });
        }, pathToFileURL(join(profileDir, 'package.json')).href);
        ready = true; for (const listener of listeners) listener(); listeners.clear();
        assert(ctx.get('hmr') && ctx.get('pluginManager'));
        assert.equal(ctx.get('agents').list().length, 0);
    });
    const manager = ctx.get('pluginManager');
    const locate = () => app.resolveBundleDir(profileName, name, profileContext.installAnchor, profileDir);
    const install = async (path, version) => {
        const operation = await manager.installBundle(path, { registry: origin, saveExact: true, enabled: true, expected: { name, version } });
        assert.equal(operation.application, 'applied', JSON.stringify(operation));
        const bundle = (await manager.listBundles()).find(entry => entry.name === name);
        assert.equal(bundle?.version, version);
        assert.equal(bundle?.enabled, true);
        assert.equal(bundle?.update, undefined);
        assert(bundle.source.startsWith('file:'));
        assert.equal(resolve(bundle.source.slice(5)), path);
        const rows = (await manager.listPlugins()).filter(row => row.moduleName === name);
        assert.deepEqual(rows.map(row => ({ enabled: row.enabled, phase: row.fiberPhase })), [{ enabled: true, phase: 'active' }]);
        return { application: operation.application, source: 'file:' + relative(root, path).replaceAll('\\', '/'), activeRows: rows.length };
    };
    const entries = () => ctx.loader.entries();
    const namespace = () => [...entries()].find(value => value.options.name === name)?.moduleNamespace;
    const verifyRunning = createRunningGenerationVerifier({ entries, resolveShared: (spec, from) => app.resolvePluginResource(spec, from) });
    async function observe(original, generation) {
        const directory = await fs.realpath(locate());
        assert(contained(profileDir, directory));
        const sourceRoot = generation ? join(directory, generation) : directory;
        const ns = namespace();
        assert(ns?.active);
        const source = await fs.realpath(join(sourceRoot, original.host));
        assert.equal(ns.origin, pathToFileURL(source).href);
        assert.equal(ns, await import(ns.origin), 'actual Loader namespace equals the exact entry namespace');
        assert.equal(ns.marker, `${original.manifest.version}:${original.host}`);
        const input = '<article><h1>Owned HTML proof</h1><p><del>old</del> <a href="https://example.org/proof">link</a></p></article>';
        const { title, markdown, escaped, depUrls } = ns.exercise(input);
        assert.equal(title, 'Owned HTML proof');
        assert(markdown.includes('~old~') && markdown.includes('[link](https://example.org/proof)'), markdown);
        if (generation) assert.equal(escaped, 'new:&lt;tag&gt; &amp; &quot;quoted&quot;');
        const depPaths = depUrls.map(fileURLToPath);
        const depRoot = generation ? join(sourceRoot, 'node_modules') : join(profileDir, 'node_modules');
        assert(depPaths.every(path => contained(depRoot, path)));
        return { marker: ns.marker, modulePath: relative(directory, source).replaceAll('\\', '/'), namespaceExact: true, sideEffectActive: ns.active,
            title, markdown, ...(escaped ? { escaped } : {}), dependencyEntryPaths: Object.fromEntries(Object.keys(original.declarations)
                .map((spec, i) => [spec, relative(depRoot, depPaths[i]).replaceAll('\\', '/')])) };
    }

    result.baseline = await step('official-manager-install-owned-old-archive', () => install(fixtureArchive, from));
    result.baseline.runtime = await step('read-old-host-namespace-and-exercise-html-stack', () => observe(baseline));
    const oldNamespace = namespace();
    const options = { name, from, to, origin, packageDirectory: locate(), signal: AbortSignal.timeout(230000) };
    result.admission = await step('inspect-pair-using-real-dependency-closure', () => stager.inspectPair(options));
    assert.equal(result.admission.status, 'download-required');
    const pair = await step('stage-and-reopen-target-and-recovery', async () => {
        const pair = await stager.stagePair({ ...options, expected: result.admission });
        const next = stager.reference(pair.next), previous = stager.reference(pair.previous);
        assert.equal(next.runtimeGeneration.policy, 'isolated-js-v1');
        assert.equal(next.runtimeGeneration.routePolicy, 2);
        assert.equal(next.originalSha256, result.rootSources[to].sha256);
        assert.equal(previous.originalSha256, result.rootSources[from].sha256);
        assert.notEqual(next.runtimeGeneration.generation, previous.runtimeGeneration.generation);
        await stager.reopen(next); await stager.reopen(previous);
        await stager.verifyBaseline(pair.baseline, locate());
        const document = JSON.parse(await fs.readFile(join(dirname(pair.next.archivePath), 'union-evidence.json'), 'utf8'));
        const active = document.generations.find(value => value.generation === next.runtimeGeneration.generation);
        assert.equal(active.dependencies.proof.canonical, true);
        assert.equal(active.dependencies.proof.registry, origin);
        assert(active.dependencies.proof.packages.some(value => value.name === 'escape-html' && value.version === '1.0.3'));
        for (const { name, version, sha256, integrity, files } of active.dependencies.proof.packages) {
            const bytes = await fs.readFile(join(dirname(pair.next.archivePath), `dependency-${sha256}.tgz`));
            assert.equal(digest('sha256', bytes), sha256);
            assert.equal('sha512-' + digest('sha512', bytes, 'base64'), integrity);
            result.dependencies.push({ name, version, sha256, integrity, files });
        }
        result.stage = { policy: next.runtimeGeneration.policy, routePolicy: next.runtimeGeneration.routePolicy, closure: pair.closure,
            archiveSha256: next.sha256, recoveryArchiveSha256: previous.sha256, recoveryReopened: true,
            generation: next.runtimeGeneration.generation, recoveryGeneration: previous.runtimeGeneration.generation,
            dependencyEvidence: next.runtimeGeneration.dependencyEvidence };
        return { ...pair, nextReference: next };
    });
    const generation = pair.nextReference.runtimeGeneration.generation;
    const stagedEntries = inspectUnionArchive(await fs.readFile(pair.next.archivePath));
    assert(stagedEntries.some(entry => entry.name === `package/${generation}/tools/html-shape.cjs`));
    assert.equal(namespace(), oldNamespace);
    assert.equal(oldNamespace.active, true);
    result.oldNamespaceUnchangedDuringStaging = true;
    result.removed = await step('official-manager-remove-owned-old-bundle', async () => {
        const operation = await manager.removeBundle(name);
        assert.equal(operation.application, 'applied', JSON.stringify(operation));
        assert.equal(oldNamespace.active, false);
        assert.equal(namespace(), undefined);
        return operation.application;
    });
    result.target = await step('official-manager-install-derived-target', () => install(pair.next.archivePath, to));
    await step('verify-new-host-namespace-original-bytes-and-routes', async () => {
        const directory = await fs.realpath(locate());
        result.target.installedBytes = await stager.verifyInstalledArchive(pair.nextReference, directory);
        assert.notEqual(namespace(), oldNamespace);
        assert.equal(await verifyRunning(directory, pair.nextReference, { enabled: true, packageName: name }), true);
        result.target.productionNamespaceVerifier = true;
        result.target.runtime = await observe(target, generation);
        const manifest = JSON.parse(await fs.readFile(join(directory, 'package.json'), 'utf8'));
        const { exports, main, bin, dsh } = manifest;
        assert.equal(main, `${generation}/dist/backend/runtime.mjs`);
        assert.deepEqual(exports['.'], { types: `./${generation}/dist/backend/runtime.d.ts`, import: `./${generation}/dist/backend/runtime.mjs`, default: `./${generation}/dist/backend/fallback.mjs` });
        assert.deepEqual(exports['./format/*'], { node: `./${generation}/dist/format/*.mjs`, default: `./${generation}/dist/format/*.mjs` });
        assert.equal(bin['owned-html-shape'], `./${generation}/tools/html-shape.cjs`);
        assert.equal(dsh.bundle.patch, `./${generation}/config/releases/host.yml`);
        const binPath = join(directory, bin['owned-html-shape']);
        const { execFileSync } = await import('node:child_process');
        const binOutput = execFileSync(node, [binPath], { encoding: 'utf8', timeout: 10000, windowsHide: true }).trim();
        assert.equal(binOutput, 'owned HTML sample bin 1.1.0');
        assert.equal(digest('sha256', await fs.readFile(join(directory, main))), result.rootSources[to].hostSha256);
        result.target.routes = { main, exports, bin, patch: dsh.bundle.patch, directBinOutput: binOutput, originalHostBytes: true };
    });
    assert.equal(await fs.readFile(profileContext.patchPath, 'utf8'), patch);
    result.status = 'old-to-new-staged-installed-and-running';
} catch (error) {
    result.fatal = String(error?.stack ?? error).slice(0, 18000);
    process.exitCode = 1;
} finally {
    if (ctx) {
        let timer;
        try { await Promise.race([ctx.fiber.dispose(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Host disposal deadline')), 12000); })]); result.hostDisposed = true; }
        catch (error) { result.disposalError = String(error); process.exitCode = 1; }
        finally { clearTimeout(timer); }
    }
    await fs.writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    await new Promise(done => process.stdout.write(JSON.stringify({ status: result.status, fatal: result.fatal ?? null }) + '\n', done));
    process.exit(process.exitCode ?? 0);
}
