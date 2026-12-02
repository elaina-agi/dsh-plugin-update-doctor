// Observation only. Package writes in this experiment are all made by the installed dsh.cmd.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RegistryStager } from '../lib/staging.js';
import { inspectUnionArchive, verifyUnionInstalledEntries } from '../lib/union-generation.js';

const [rootArg, label, report, name, version, kind, rowId] = process.argv.slice(2);
const root = await fs.realpath(rootArg);
assert.equal(dirname(root), await fs.realpath(tmpdir()));
assert.match(basename(root), /^dsh-desktop-cli-proof-[a-f0-9]{32}$/);
assert.equal(await fs.realpath(process.env.DSH_HOME), root, 'pass only fixture home to the installed runtime');
assert.equal(await fs.readFile(join(root, 'owner'), 'utf8'), basename(root));
const profileDir = join(root, 'profiles', 'desktop');
const anchor = process.env.DSH_INSTALL_DIR;
assert(anchor?.includes('app.asar') && process.versions.electron);
const require = createRequire(join(anchor, 'package.json'));
const load = spec => import(pathToFileURL(require.resolve(spec)).href);
const app = await load('@deepseek-ai/dsh-app-boot');
const data = { label, pid: process.pid, dsh: app.getDshRuntimeVersion(), node: process.versions.node, electron: process.versions.electron };
let ctx;
try {
    assert.equal(data.dsh, '0.2.2-rc.5');
    assert.equal(resolve(app.resolveProfileDir('desktop')), profileDir);
    assert.equal(await fs.realpath(profileDir), profileDir);
    data.binding = 'installed AppBoot resolves desktop under the unique DSH_HOME fixture';
    if (label !== 'binding') {
        const configPath = join(profileDir, 'cordis.yml'), patchPath = join(profileDir, 'cordis.patch.yml');
        const profileManifest = JSON.parse(await fs.readFile(join(profileDir, 'package.json'), 'utf8'));
        assert.equal(profileManifest.name, 'owned-desktop-cli-proof');
        const saved = profileManifest.dependencies?.[name];
        assert(saved);
        if (kind === 'npm') assert.equal(saved, version);
        else {
            assert(saved.startsWith('file:'));
            const path = saved.slice(5);
            assert.equal(await fs.realpath(resolve(profileDir, path)), join(root, 'rollback fixture.tgz'));
        }
        assert(profileManifest.dsh.profile.bundles.includes(name));
        const modules = await fs.realpath(join(profileDir, 'node_modules'));
        assert.equal(modules, join(profileDir, 'node_modules'));
        const directory = await fs.realpath(app.resolveBundleDir('desktop', name, join(anchor, 'package.json'), profileDir));
        assert.equal(directory, join(modules, name));
        const manifest = JSON.parse(await fs.readFile(join(directory, 'package.json'), 'utf8'));
        assert.equal(manifest.name, name);
        assert.equal(manifest.version, version);
        data.disk = { name, version, source: kind, enabled: true };
        if (kind === 'archive') {
            const bytes = await fs.readFile(join(root, 'rollback fixture.tgz'));
            assert.equal(createHash('sha256').update(bytes).digest('hex'), '1fa6124447efdd74de065e90b6761b39c5933ac3895e39ec74b10f24521a648a');
            data.disk.verifiedFiles = (await verifyUnionInstalledEntries(inspectUnionArchive(bytes), directory)).files;
        } else {
            const stager = new RegistryStager(join(root, 'unused-readonly-stage'), { compatibility: m => app.evaluatePluginCompatibility(m, {}) });
            const original = await stager.inspectPackage(name, version, { origin: 'https://registry.npmjs.org', signal: AbortSignal.timeout(30000) });
            await stager.verifyInstalledOriginal(original, directory);
            data.disk.verifiedFiles = inspectUnionArchive(original.sourceBytes).length - original.vendoredEntries;
        }
        for (const [bin, target] of Object.entries(manifest.bin ?? {})) {
            assert(/^[a-z0-9-]+$/i.test(bin));
            const shim = await fs.readFile(join(modules, '.bin', bin + '.cmd'), 'utf8');
            assert(shim.replaceAll('\\', '/').includes(target.replace(/^\.\//, '')), 'Windows command shim points to the installed script');
        }
        data.disk.verifiedWindowsShims = Object.keys(manifest.bin ?? {});
        const { provideCmdline } = await load('@deepseek-ai/dsh-cmdline');
        const context = { name: 'desktop', dir: profileDir, cwd: root, home: root, patchPath, installAnchor: join(anchor, 'package.json'),
            overlays: [], startedBundles: profileManifest.dsh.profile.bundles, telemetryDisabledEnv: '1' };
        const patch = await fs.readFile(patchPath);
        const profile = app.loadProfileDirectory('desktop', profileDir, context.installAnchor);
        const resolution = await app.createRuntimeResolution({ installAnchor: context.installAnchor, profile, home: root });
        let ready = false;
        const listeners = new Set();
        ctx = await app.boot('desktop', configPath, app.readProfilePatches('desktop', context, profile), async c => {
            c.provide('profileContext', context);
            await c.plugin(app.PluginPackages, { resolution });
            provideCmdline(c, { args: ['--no-open', '--port', '0'], exit(code) { throw Error('Unexpected fixture exit: ' + code); },
                ready: { onReady(fn) { if (ready) fn(); else listeners.add(fn); return () => listeners.delete(fn); } } });
        }, pathToFileURL(join(profileDir, 'package.json')).href);
        ready = true;
        for (const fn of listeners) fn();
        listeners.clear();
        assert(ctx.get('hmr') && ctx.get('agents').list().length === 0);
        const manager = ctx.get('pluginManager');
        const bundle = (await manager.listBundles()).find(entry => entry.name === name);
        assert(bundle?.installed && bundle.enabled && !bundle.error);
        assert.equal(bundle.version, version);
        assert.equal(bundle.update, kind === 'npm' ? 'registry' : undefined);
        const rows = (await manager.listPlugins()).filter(row => row.moduleName === name);
        assert.deepEqual(rows.map(({ enabled, fiberPhase }) => ({ enabled, fiberPhase })), [{ enabled: true, fiberPhase: 'active' }]);
        const entry = [...ctx.loader.entries()].find(row => row.options.name === name && row.options.id === rowId);
        assert(entry?.moduleNamespace);
        const exported = manifest.exports?.['.'];
        const js = typeof exported === 'string' ? exported : exported?.import ?? exported?.default ?? manifest.main;
        assert.equal(entry.moduleNamespace, await import(pathToFileURL(await fs.realpath(join(directory, js))).href));
        data.host = { active: rows.length, namespace: 'exact', registryUpdate: bundle.update === 'registry' };
        if (name === 'dsh-union-search') {
            const html = createServer((_req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end('<!doctype html><html><body><article><h1>Owned CLI fixture</h1></article></body></html>'); });
            try {
                html.listen(0, '127.0.0.1');
                await once(html, 'listening');
                const url = `http://127.0.0.1:${html.address().port}/proof`;
                const reply = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: randomUUID(), name: 'advance_fetch', arguments: JSON.stringify({ url, fields: 'title=article h1' }) }], signal: AbortSignal.timeout(15000) });
                const response = reply.results[0]?.result;
                assert(response?.isError === false && response.value?.extracted?.[0]?.value === 'Owned CLI fixture', JSON.stringify(response));
                data.host.loopbackFields = 'passed';
            } finally { if (html.listening) { html.closeAllConnections(); await new Promise(done => html.close(done)); } }
        }
        assert((await fs.readFile(patchPath)).equals(patch), 'patch must remain intact');
    }
} catch (error) {
    data.error = String(error?.stack ?? error).replaceAll(root, '<fixture>').slice(0, 4500);
    process.exitCode = 1;
} finally {
    if (ctx) {
        let timeout;
        try { await Promise.race([ctx.fiber.dispose(), new Promise((_,fail) => { timeout = setTimeout(() => fail(Error('owned Host disposal deadline')), 12000); })]); }
        catch (error) { data.disposalError = error.message; process.exitCode = 1; }
        finally { clearTimeout(timeout); }
    }
    await fs.writeFile(report, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
    await new Promise(done => process.stdout.write(JSON.stringify(data) + '\n', done));
    process.exit(process.exitCode ?? 0);
}
