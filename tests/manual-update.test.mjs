import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { manualCandidate, manualCommands, sameLocalSource } from '../lib/manual-update.js';
import { PUBLIC_REGISTRY, PUBLIC_MIRROR } from '../lib/source.js';
import { serviceFixture } from './helpers/service-fixture.mjs';

const context = { cli: join(process.cwd(), 'owned carrier', 'dsh.cmd'), home: join(process.cwd(), 'owned home'), name: 'desktop' };
const name = 'owned-html-tools';
const block = { canUpdate: false, updateStatus: 'blocked', latestVersion: '1.1.0', versionStatus: 'available', registry: PUBLIC_REGISTRY, reasons: ['union-entry-contract'] };
const archiveProof = 'a'.repeat(64);

async function registryFixture(t) {
    const f = await serviceFixture(t, { names: [name, 'ordinary-plugin'] });
    f.service.manualContext = context;
    f.service.unionStager = { inspectPair: async () => { throw Error('union-entry-contract'); } };
    f.service.verifyRunningGeneration = () => false;
    const remember = f.service.rememberManifest.bind(f.service);
    f.service.rememberManifest = async key => {
        const manifest = await remember(key);
        // Only the hot-route selector is driven by the HTML dependency class in this
        // fixture. Both old and new returned packages are verified real fixture bytes.
        return key !== name ? manifest : { ...manifest, dependencies: { cheerio: '^1.0.0', turndown: '^7.0.0', '@joplin/turndown-plugin-gfm': '^1.0.0' } };
    };
    return f;
}

test('manual admission is based on observed route constraints, not a name or a bin entry', () => {
    const bundle = { name, version: '1.0.0', installed: true, removable: true, availability: 'profile', update: 'registry' };
    assert.deepEqual(manualCandidate(block, bundle, null, context), { status: 'candidate', from: '1.0.0', to: '1.1.0', source: 'registry' });
    for (const patch of [{ canUpdate: true }, { versionStatus: 'unknown' }, { latestVersion: '1.0.0' }, { registry: PUBLIC_MIRROR },
        { reasons: [] }, { reasons: ['union-entry-contract', 'identity-store-unverified'] }, { reasons: ['integrity-mismatch'] }, { reasons: ['native-payload-not-hot-replaceable'] }])
        assert.equal(manualCandidate({ ...block, ...patch }, bundle, null, context), null);
    for (const patch of [{ update: undefined }, { removable: false }, { official: true }, { name: 'dsh-plugin-update-doctor' }, { name: 'dsh-plugin-wsl-env' }])
        assert.equal(manualCandidate(block, { ...bundle, ...patch }, null, context), null);
});

test('non-Union hot-blocked target gets an on-demand checked manual plan, but no ticket or install', async t => {
    const f = await registryFixture(t);
    const { items } = await f.service.scan();
    const item = items.find(item => item.name === name);
    assert.equal(item.manualUpdate.status, 'candidate');
    assert.equal(item.canUpdate, false);
    assert.equal(item.manualUpdate.install, undefined);
    assert.equal(items.find(item => item.name === 'ordinary-plugin').canUpdate, true);
    assert.equal(items.find(item => item.name === 'ordinary-plugin').manualUpdate, undefined);
    const guide = await f.service.manualUpdateGuide(name, '1.1.0');
    assert.equal(guide.status, 'verified');
    assert.match(guide.install, /owned-html-tools@1\.1\.0/);
    assert.match(guide.rollback, /owned-html-tools@1\.0\.0/);
    assert.match(guide.targetSha256, /^[0-9a-f]{64}$/);
    assert.match(guide.previousSha256, /^[0-9a-f]{64}$/);
    assert.equal(guide.ticket, undefined);
    assert.equal(f.service.tickets.size, 0);
    assert.deepEqual(f.calls, []);
    const report = JSON.stringify(await f.service.report(name));
    assert(report.includes('"manualUpdate"'));
    assert(!report.includes('dsh.cmd'));
    await assert.rejects(f.service.prepareBatch([{ name, version: '1.1.0' }]), { code: 'version-not-admitted' });
    assert.deepEqual(f.calls, []);
});

test('manual guide stops on stale version, unverified rollback, and a concurrent replacement', async t => {
    const f = await registryFixture(t);
    await assert.rejects(f.service.manualUpdateGuide(name, '1.2.0'), { code: 'manual-update-selection-changed' });
    await assert.rejects(f.service.manualUpdateGuide('ordinary-plugin', '1.1.0'), { code: 'manual-update-selection-changed' });
    await writeFile(join(f.root, name, 'index.js'), '// local edits');
    await assert.rejects(f.service.manualUpdateGuide(name, '1.1.0'), { code: 'manual-update-rollback-unverified' });
    await writeFile(join(f.root, name, 'index.js'), 'export function apply(){}');
    const verify = f.stager.verifyInstalledOriginal.bind(f.stager);
    f.stager.verifyInstalledOriginal = async (...args) => {
        await verify(...args);
        f.bundles[0].source = name + '@latest';
    };
    await assert.rejects(f.service.manualUpdateGuide(name, '1.1.0'), { code: 'state-changed' });
    assert.deepEqual(f.calls, []);
});

test('identified local generation uses the exact current archive for rollback, not a same-version npm package', async t => {
    const f = await serviceFixture(t, { names: [name] });
    f.service.manualContext = context;
    f.service.hmrAvailable = false;
    const root = join(f.root, 'staged generations');
    const path = join(root, 'owned-generation', 'package.tgz');
    const [bundle] = f.bundles;
    Object.assign(bundle, { update: undefined, source: 'file:' + path });
    f.service.identities.installed.set(name, { name, version: bundle.version, origin: PUBLIC_REGISTRY, archiveKey: 'owned-generation/package.tgz',
        sha256: archiveProof, runtimeGeneration: { kind: 'union-dependency' } });
    const verified = [];
    f.service.unionStager = { root,
        reopen: async reference => ({ archivePath: path, manifest: { name, version: reference.version } }),
        verifyInstalledArchive: async (reference, directory) => { verified.push([reference.sha256, directory]); },
    };
    f.stager.listVersions = async () => ({ status: 'listed', registry: PUBLIC_REGISTRY, versions: [{ version: '1.1.0', bundle: true }] });
    const guide = await f.service.manualUpdateGuide(name, '1.1.0');
    assert.equal(guide.source, 'derived-archive');
    assert.equal(guide.previousSha256, archiveProof);
    assert(guide.rollback.includes("'" + path + "'"));
    assert(guide.rollback.includes('Get-FileHash') && guide.rollback.includes(archiveProof));
    assert.deepEqual(verified, [[archiveProof, join(f.root, name)]]);
    f.service.unionStager.reopen = async () => ({ archivePath: join(root, 'wrong.tgz'), manifest: { name } });
    await assert.rejects(f.service.manualUpdateGuide(name, '1.1.0'), { code: 'manual-update-rollback-unverified' });
    assert.deepEqual(f.calls, []);
});

test('manual CLI text refuses ambiguous Windows command arguments', () => {
    const path = join(context.home, 'backup file.tgz');
    const archive = path => ({ path, sha256: archiveProof });
    assert.match(manualCommands(context, name, '1.0.0', '1.1.0', archive(path)).setup, /^\$env:DSH_HOME = '/);
    for (const value of ['%TEMP%.tgz', "o'neil.tgz", 'a!b.tgz', 'a&b.tgz', 'a$b.tgz', 'a\nb.tgz'])
        assert.equal(manualCommands(context, name, '1.0.0', '1.1.0', archive(join(context.home, value))), null);
    assert.equal(manualCommands(context, name, '1.0.0', '1.1.0', archive('relative.tgz')), null);
    assert.equal(manualCommands(context, name, '1.0.0', '1.1.0', { path, sha256: 'wrong' }), null);
    assert(!sameLocalSource('file:' + join(context.home, 'other.tgz'), path));
    assert(sameLocalSource('file:' + path, path));
});
