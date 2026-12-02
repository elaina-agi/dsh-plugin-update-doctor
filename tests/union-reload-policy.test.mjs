import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { serviceFixture } from './helpers/service-fixture.mjs';

test('the HTML dependency class is refused on the ordinary hot route, with no package-name exemption', async t => {
    const name = 'owned-html-tools';
    const f = await serviceFixture(t, { names: [name] });
    // The installed manifest declares the reviewed HTML stack. Route selection reads this
    // structure; no package name is special-cased any more.
    const manifest = { name, version: '1.0.0', dependencies: { cheerio: '^1.2.0', turndown: '^7.2.4', '@joplin/turndown-plugin-gfm': '^1.0.68' } };
    await writeFile(join(f.root, name, 'package.json'), JSON.stringify(manifest));
    f.service.manifests.set(name, manifest);
    const row = (await f.service.list()).bundles[0];
    assert.equal(row.canUpdate, false);
    assert(row.reasons.includes('dependency-runtime-reload-unverified'));
    await assert.rejects(() => f.service.prepareBatch([{ name, version: '1.1.0' }]), e => e.code === 'dependency-runtime-reload-unverified');
    assert.deepEqual(f.calls, []);
});

test('non-HMR profile can discover registry candidate without falsely claiming new code is active', async t => {
    const f = await serviceFixture(t, { names: ['dsh-union-search'] });
    f.service.hmrAvailable = false;
    const row = (await f.service.list()).bundles[0];
    assert(!row.reasons.includes('dependency-runtime-reload-unverified'));
    assert.equal(row.canUpdate, true);
});

test('a recognized local Union generation discovers published versions without HMR or changing update admission', async t => {
    const name = 'dsh-union-search', version = '0.11.1';
    const f = await serviceFixture(t, { names: [name, 'local-mcp'] });
    f.service.hmrAvailable = false;
    f.service.unionStager = { root: join(f.root, 'union-staged') };
    const archiveKey = 'owned-generation/package.tgz';
    const [union, mcp] = f.bundles;
    Object.assign(union, { version, update: 'local', source: 'file:' + join(f.service.unionStager.root, 'owned-generation', 'package.tgz') });
    Object.assign(mcp, { update: undefined, source: 'link:' + join(f.root, 'local-mcp') });
    // Fixture supplies the already identified lineage; discovery must never reopen, stage or install it.
    f.service.identities.installed.set(name, { name, version, origin: 'https://registry.npmjs.org', archiveKey,
        runtimeGeneration: { kind: 'union-dependency' } });
    const calls = [];
    f.manager.listVersions = async (...args) => assert.fail('the manager cannot query local installation: ' + args[0]);
    f.stager.listVersions = async (...args) => {
        calls.push(args);
        return { status: 'listed', registry: 'https://registry.npmjs.org', installed: version, versions: [{ version: '0.11.2', bundle: true }] };
    };
    const listed = (await f.service.list()).bundles.find(row => row.name === name);
    assert.equal(listed.sourceKind, 'local');
    assert.equal(listed.doctorArchive, true);
    assert.equal(listed.runtimePackaging, 'union-dependency-generation');
    assert.equal(listed.unionGeneration, false);
    assert.equal(listed.canUpdate, false);
    assert(listed.reasons.includes('dependency-runtime-reload-unverified'));
    const signal = new AbortController().signal;
    const { items } = await f.service.scan(signal);
    const checked = items.find(row => row.name === name);
    assert.deepEqual(calls, [[name, version, signal]]);
    assert.equal(checked.latestVersion, '0.11.2');
    assert.equal(checked.versionStatus, 'available');
    assert.equal(checked.updateStatus, 'blocked');
    assert.equal(checked.canUpdate, false);
    assert(checked.reasons.includes('dependency-runtime-reload-unverified'));
    assert(!checked.reasons.includes('registry-updates-only'), 'the public origin is recognized independently of the hot-reload gate');
    const skipped = items.find(row => row.name === mcp.name);
    assert.equal(skipped.versionStatus, 'skipped');
    assert.equal(skipped.updateStatus, 'blocked');
    assert.equal(skipped.canUpdate, false);
    assert.equal(skipped.versionChecked, false);
    assert(skipped.reasons.includes('registry-updates-only'));
    assert.deepEqual(f.calls, []);
});
