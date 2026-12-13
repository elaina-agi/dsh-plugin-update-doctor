import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { manualCandidate, manualCommands, sameLocalSource } from '../lib/manual-update.js';
import { PUBLIC_REGISTRY, PUBLIC_MIRROR } from '../lib/source.js';
import { serviceFixture } from './helpers/service-fixture.mjs';

const context = { cli: join(process.cwd(), 'owned carrier', 'dsh.cmd'), home: join(process.cwd(), 'owned home'), name: 'desktop' };
const name = 'owned-plugin';
const blocked = { canUpdate: false, updateStatus: 'blocked', latestVersion: '1.1.0', versionStatus: 'available', registry: PUBLIC_REGISTRY, reasons: ['package-preflight-failed'] };
const archiveProof = 'a'.repeat(64);

/** The read-only scan is the only source of eligibility, so the guide is fed one exact item. */
async function guidedFixture(t) {
    const f = await serviceFixture(t, { names: [name] });
    f.service.manualContext = context;
    const items = [{ name, version: '1.0.0', ...blocked,
        manualUpdate: { status: 'candidate', from: '1.0.0', to: '1.1.0', source: 'registry' } }];
    f.service.scan = async () => ({ items });
    // Reports read the completed scan evidence, so the fixture publishes the same item.
    f.service.scanCache = { at: Date.now(), checkedAt: new Date().toISOString(), items };
    return f;
}

test('a manual plan is offered for any blocked public-npm candidate, never for a healthy one', () => {
    const bundle = { name, version: '1.0.0', installed: true, removable: true, availability: 'profile', update: 'registry' };
    assert.deepEqual(manualCandidate(blocked, bundle, null, context), { status: 'candidate', from: '1.0.0', to: '1.1.0', source: 'registry' });
    // Anything that makes the ordinary lane usable removes the need for a manual plan.
    for (const patch of [{ canUpdate: true }, { versionStatus: 'unknown' }, { latestVersion: '1.0.0' }, { registry: PUBLIC_MIRROR },
        { latestVersion: '0.9.0' }, { latestVersion: '1.1.0-beta.1' }])
        assert.equal(manualCandidate({ ...blocked, ...patch }, bundle, null, context), null);
    // Only a registry-installed bundle can be described with an npm spec.
    for (const patch of [{ update: undefined }, { removable: false }, { official: true }, { availability: 'shipped' }])
        assert.equal(manualCandidate(blocked, { ...bundle, ...patch }, null, context), null);
});

test('the manual guide verifies both archives and prints commands without a ticket or an install', async t => {
    const f = await guidedFixture(t);
    const guide = await f.service.manualUpdateGuide(name, '1.1.0');
    assert.equal(guide.status, 'verified');
    assert.equal(guide.source, 'registry');
    assert.match(guide.install, /owned-plugin@1\.1\.0/);
    assert.match(guide.rollback, /owned-plugin@1\.0\.0/);
    assert.match(guide.targetSha256, /^[0-9a-f]{64}$/);
    assert.match(guide.previousSha256, /^[0-9a-f]{64}$/);
    assert.equal(guide.ticket, undefined);
    assert.equal(f.service.tickets.size, 0);
    assert.deepEqual(f.calls, []);
    const report = JSON.stringify(await f.service.report(name));
    assert(report.includes('"manualUpdate"'));
    assert(!report.includes('dsh.cmd'));
});

test('the manual guide stops on a stale version, unverified rollback bytes, or a concurrent replacement', async t => {
    const f = await guidedFixture(t);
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
