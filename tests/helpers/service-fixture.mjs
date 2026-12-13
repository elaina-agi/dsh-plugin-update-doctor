import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { mkdir, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { RegistryStager } from '../../lib/staging.js';
import { DoctorService } from '../../lib/service.js';
import { TaskGate } from '../../lib/task-gate.js';
import { archiveEntries } from '../../lib/tar.js';

export function tar(entries) {
    const parts = [];
    for (const [name, text] of entries) {
        const bytes = Buffer.from(text), h = Buffer.alloc(512);
        h.write(name, 0, 100); h.write('0000644\0', 100); h.write(bytes.length.toString(8).padStart(11, '0') + '\0', 124); h.fill(32, 148, 156); h[156] = 48; h.write('ustar\0', 257);
        h.write([...h].reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148); parts.push(h, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
    }
    parts.push(Buffer.alloc(1024)); return gzipSync(Buffer.concat(parts));
}
export async function serviceFixture(t, { names = ['sample-plugin'], failTarget = false, failRestore = false, gate, patchSuffix = '', overrides = [], proxy = null, proxyTransport = undefined, proxyBaseFetch = undefined } = {}) {
    const root = await mkdtemp(join(tmpdir(), 'dsh-v3-test-')); t.after(() => rm(root, { recursive: true, force: true }));
    const bundles = names.map(name => ({ name, version: '1.0.0', source: name + '@1.0.0', installed: true, enabled: true, removable: true, availability: 'profile', update: 'registry', ...(overrides.length ? { overrides: [...overrides] } : {}), rows: [{ rowId: name + '-feature', moduleName: name, entryId: 'include:' + name + '-feature' }] }));
    const calls = []; const state = { failTarget, failRestore, registry: 'https://registry.npmjs.org', afterRemove: null, afterInstall: null };
    for (const bundle of bundles) { await mkdir(join(root, bundle.name)); await writeFile(join(root, bundle.name, 'package.json'), JSON.stringify({ name: bundle.name, version: bundle.version, dsh: { bundle: { patch: 'cordis.patch.yml' } } })); }
    const stager = new RegistryStager(join(root, 'cache', 'dsh-plugin-update-doctor', 'test', 'staged'), { fetcher: async url => {
        const parsed = new URL(url), segments = parsed.pathname.split('/').filter(Boolean), name = decodeURIComponent(segments[0]);
        // The stager's own version query reads the packument; the manager path never asks for it.
        if (segments.length === 1 && !parsed.pathname.endsWith('.tgz')) {
            const entry = value => ({ name, version: value, type: 'module', exports: { '.': './index.js' }, dsh: { bundle: { patch: 'cordis.patch.yml' } } });
            return Response.json({ name, versions: Object.fromEntries(['1.0.0', '1.1.0'].map(value => [value, entry(value)])) });
        }
        const version = parsed.pathname.endsWith('.tgz') ? /-(\d+\.\d+\.\d+)\.tgz$/.exec(parsed.pathname)[1] : segments[1];
        const manifest = { name, version, type: 'module', exports: { '.': './index.js' }, dsh: { bundle: { patch: 'cordis.patch.yml' } } };
        const bytes = tar([['package/package.json', JSON.stringify(manifest)], ['package/cordis.patch.yml', '- insert:\n    - id: ' + name + '-feature\n      name: ' + name + '\n' + patchSuffix], ['package/index.js', 'export function apply(){}']]);
        return parsed.pathname.endsWith('.tgz') ? new Response(bytes) : Response.json({ ...manifest, dist: { tarball: 'https://registry.npmjs.org/' + name + '/-/' + name + '-' + version + '.tgz', integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64') } });
    } });
    for (const bundle of bundles) {
        const original = await stager.stage(bundle.name, bundle.version);
        await writeFile(join(root, bundle.name, 'package.json'), JSON.stringify(original.manifest));
        await writeFile(join(root, bundle.name, 'cordis.patch.yml'), '- insert:\n    - id: ' + bundle.name + '-feature\n      name: ' + bundle.name + '\n' + patchSuffix);
        await writeFile(join(root, bundle.name, 'index.js'), 'export function apply(){}');
    }
    const manager = {
        registries:async()=>({registry:state.registry,resolved:state.registry,fallbackRegistries:[]}),
        listBundles: async () => structuredClone(bundles),
        listPlugins: async () => bundles.filter(b => b.installed && b.enabled).map(b => ({ entryId: 'include:' + b.name + '-feature', patchId: b.name + '-feature', moduleName: b.name, enabled: true, fiberPhase: b.failed ? 'failed' : 'active' })),
        listVersions: async name => ({ status: 'listed', registry: state.registry, installed: bundles.find(b => b.name === name).version, versions: [{ version: '1.1.0', bundle: true }, { version: '2.0.0', bundle: true, incompatible: { requirements: { dsh: '99' } } }] }),
        removeBundle: async name => { calls.push(['remove', name]); const b = bundles.find(b => b.name === name); b.installed = false; b.enabled = false; b.rows = []; state.afterRemove?.(b); return { application: 'applied', stage: 'remove' }; },
        installBundle: async (path, options) => {
            calls.push(['install', options.expected.name + '@' + options.expected.version, options.requestId]);
            const b = bundles.find(b => b.name === options.expected.name), registrySpec=path===`${b.name}@${options.expected.version}`;
            Object.assign(b, { installed:true, version:options.expected.version, enabled:options.enabled, source:registrySpec?path:'file:'+path, update:registrySpec?'registry':undefined, rows:[{rowId:b.name+'-feature',moduleName:b.name,entryId:'include:'+b.name+'-feature'}] });
            const staged=await stager.stage(b.name,b.version);
            const {readFile}=await import('node:fs/promises');
            for (const entry of archiveEntries(await readFile(staged.sourceArchivePath))) {
                const target=join(root,b.name,entry.name.slice(8));await mkdir(join(target,'..'),{recursive:true});await writeFile(target,entry.bytes);
            }
            b.failed=options.expected.version==='1.1.0'?state.failTarget:state.failRestore;state.afterInstall?.(b);
            return {application:b.failed?'failed':'applied',stage:'enable',version:b.version,bundle:b.name,error:b.failed?{code:'operation-error',diagnostic:'fixture activation failed password=hidden'}:undefined};
        },
        updateBundle:async(name,version,options)=>{
            calls.push(['update',`${name}@${version}`,options.requestId]);
            const before=structuredClone(bundles.find(value=>value.name===name));
            const removed=await manager.removeBundle(name);
            if(removed.application!=='applied')return {from:before.version,to:version,step:'remove',result:removed};
            if(bundles.find(value=>value.name===name).installed)return {from:before.version,to:version,step:'install',result:{application:'failed',stage:'install',error:{code:'external-target-appeared'}}};
            const result=await manager.installBundle(`${name}@${version}`,{...options,expected:{name,version},enabled:before.enabled,saveExact:true});
            let restore;
            if(result.application==='failed') {
                await manager.removeBundle(name);
                restore=await manager.installBundle(`${name}@${before.version}`,{expected:{name,version:before.version},enabled:before.enabled,saveExact:true,requestId:'owned-host-restore'});
            }
            return {from:before.version,to:version,step:'install',result,...restore?{restore}:{}};
        },
    };
    const taskGate = gate ?? new TaskGate({ list: () => [] });
    const service = new DoctorService({ manager, profile: { dir: root, home: root, name: 'test' }, runtimeVersion: '0.2.2-rc.3', resolvePackage: async name => join(root, name), probeLocks: async () => ({ status: 'checked', files: [] }), statePath: join(root, 'cache', 'dsh-plugin-update-doctor', 'test', 'history.json'), taskGate, stager,
        ...(proxy ? { proxy, ...(proxyTransport ? { proxyTransport } : {}), ...(proxyBaseFetch ? { proxyBaseFetch } : {}) } : {}) });
    await service.initialize(); t.after(() => service.dispose());
    return { root, service, manager, stager, bundles, calls, state };
}
