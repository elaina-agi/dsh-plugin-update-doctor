import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guardArchive, exportTargetOf, CONTROL_PLANE_ROWS } from '../lib/archive-guard.js';
import { installedFootprint, isStructural } from '../lib/structural.js';
import { RegistryStager } from '../lib/staging.js';
import { performStructuralUpdate } from '../lib/structural-lane.js';

const tar = entries => {
    const parts = [];
    for (const [name, body] of entries) {
        const content = Buffer.from(body), header = Buffer.alloc(512);
        header.write(name, 0, 100, 'utf8'); header.write('0000644\0', 100, 8, 'ascii');
        header.write('0000000\0', 108, 8, 'ascii'); header.write('0000000\0', 116, 8, 'ascii');
        header.write(content.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
        header.fill(32, 148, 156); header[156] = 48; header.write('ustar\0', 257, 6, 'ascii');
        const sum = [...header].reduce((a, b) => a + b, 0); header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
        parts.push(header, content, Buffer.alloc((512 - content.length % 512) % 512));
    }
    parts.push(Buffer.alloc(1024));
    return gzipSync(Buffer.concat(parts));
};
const namesOf = entries => new Set(entries.map(([name]) => name));
const manifestOf = (version, exports = { './feature': './lib/feature.js' }, extra = {}) => ({
    name: 'sample', version, exports, dsh: { bundle: { patch: 'cordis.patch.yml' } }, ...extra,
});

test('an insert-only patch records its rows and only checks that they can load', () => {
    const manifest = manifestOf('1.0.0');
    const guarded = guardArchive(manifest, { texts: ['- insert:\n    - id: sample-feature\n      name: sample/feature\n'], names: namesOf([['package/lib/feature.js', 'x']]) });
    assert.equal(guarded.structural, false);
    assert.deepEqual(guarded.rows, [{ id: 'sample-feature', name: 'sample/feature' }]);
    assert.deepEqual(guarded.modules, [{ id: 'sample-feature', name: 'sample/feature', owner: 'package' }]);
    // A package that ships no exports map is recorded instead of being refused.
    const legacy = { name: 'sample', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } };
    assert.deepEqual(guardArchive(legacy, { texts: ['- insert:\n    - id: legacy\n      name: sample/main\n'], names: namesOf([]) }).modules,
        [{ id: 'legacy', name: 'sample/main', owner: 'package-unlisted' }]);
});

test('a structural patch is guarded, not judged: any base row may be reshaped', () => {
    // A future upstream may suppress a provider this build never heard of, drop a
    // suppression it used to need, and add rows: none of that is a refusal reason.
    const manifest = manifestOf('2.0.0', { './sandbox-provider': './lib/sandbox-provider.js' }, { bin: { sample: './scripts/doctor.mjs' } });
    const names = namesOf([
        ['package/package.json', '{}'],
        ['package/lib/sandbox-provider.js', 'export {}'],
        ['package/scripts/doctor.mjs', '#!/usr/bin/env node'],
    ]);
    const guarded = guardArchive(manifest, { texts: [
        '- id: sandbox\n  disabled: true\n- insert:\n    - id: sample-sandbox\n      name: sample/sandbox-provider\n',
    ], names });
    assert.equal(guarded.structural, true);
    assert.deepEqual(guarded.overrides, [{ id: 'sandbox', disabled: true }]);
    assert.deepEqual(guarded.modules, [{ id: 'sample-sandbox', name: 'sample/sandbox-provider', owner: 'package' }]);
});

test('the control plane stays out of reach of any structural patch', () => {
    for (const id of CONTROL_PLANE_ROWS) {
        assert.throws(() => guardArchive(manifestOf('2.0.0'), { texts: [`- id: ${id}\n  disabled: true\n`], names: namesOf([]) }), /control-plane-patch-refused/);
        assert.throws(() => guardArchive(manifestOf('2.0.0'), { texts: [`- insert:\n    - id: ${id}\n      name: sample\n`], names: namesOf([]) }), /control-plane-patch-refused/);
    }
});

test('a row this package names must resolve to a file this package ships', () => {
    const manifest = manifestOf('2.0.0');
    const base = ['- insert:\n    - id: sample-feature\n      name: sample/missing\n'];
    assert.throws(() => guardArchive(manifest, { texts: base, names: namesOf([['package/lib/feature.js', 'x']]) }), /unlisted-bundle-module/);
    const exported = { ...manifest, exports: { './missing': './lib/missing.js' } };
    assert.throws(() => guardArchive(exported, { texts: base, names: namesOf([['package/lib/feature.js', 'x']]) }), /missing-bundle-module/);
    assert.equal(guardArchive(exported, { texts: base, names: namesOf([['package/lib/missing.js', 'x']]) }).modules[0].owner, 'package');
    // A Host-owned row is recorded, never resolved inside this package.
    const foreign = guardArchive(manifest, { texts: ['- insert:\n    - id: preset\n      name: "@deepseek-ai/dsh-agent-preset"\n'], names: namesOf([]) });
    assert.deepEqual(foreign.modules, [{ id: 'preset', name: '@deepseek-ai/dsh-agent-preset', owner: 'external' }]);
    assert.equal(exportTargetOf(manifest, 'sample/feature'), 'lib/feature.js');
    assert.equal(exportTargetOf(manifest, 'sample/other'), undefined);
});

test('staging keeps structural archives byte-identical and records the guard evidence', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-guard-stage-')); t.after(() => rm(dir, { recursive: true, force: true }));
    const manifest = manifestOf('2.0.0');
    const bytes = tar([
        ['package/package.json', JSON.stringify(manifest)],
        ['package/cordis.patch.yml', '- id: sandbox\n  disabled: true\n- insert:\n    - id: sample-feature\n      name: sample/feature\n'],
        ['package/lib/feature.js', 'export {}'],
    ]);
    const dist = { tarball: 'https://registry.npmjs.org/sample/-/sample-2.0.0.tgz', integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64') };
    const stager = new RegistryStager(dir, { fetcher: async url => String(url).endsWith('.tgz') ? new Response(bytes) : Response.json({ ...manifest, dist }) });
    const staged = await stager.stage('sample', '2.0.0');
    assert.equal(staged.structural, true);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), staged.sha256, 'no derived rewrite: installed bytes are the published bytes');
    assert.equal(staged.runtimeGeneration, null);
    assert.equal(stager.reference(staged).structural, true);
    assert.equal((await stager.reopen(stager.reference(staged))).structural, true);
});

test('the installed footprint decides the route, from the installed patch files', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-guard-installed-')); t.after(() => rm(dir, { recursive: true, force: true }));
    const manifest = manifestOf('1.0.0');
    await mkdir(join(dir, 'lib'), { recursive: true });
    await writeFile(join(dir, 'cordis.patch.yml'), '- insert:\n    - id: sample-feature\n      name: sample/feature\n');
    assert.equal(isStructural(await installedFootprint(dir, manifest)), false);
    await writeFile(join(dir, 'cordis.patch.yml'), '- id: subprocess\n  disabled: true\n- insert:\n    - id: sample-feature\n      name: sample/feature\n');
    assert.equal(isStructural(await installedFootprint(dir, manifest)), true);
    assert.equal(await installedFootprint(join(dir, 'missing'), manifest), null);
});

test('a structural update installs over the target and restores by installing the old archive', async () => {
    const calls = [];
    const replies = [
        { application: 'applied' },
        { application: 'failed', error: { code: 'activation-failed' } },
        { application: 'applied' },
    ];
    const service = {
        redact: value => String(value),
        identities: { prepare: async () => {} },
        recoveryFor: () => null,
        fingerprint: () => 'fp',
        snapshot: async () => ({ bundles: [{ name: 'sample', version: '1.0.0' }] }),
        hostStep: async (_item, work) => work(),
        verifyInstalled: async (_item, _reference, result) => result,
        completeResult: async result => result,
        manager: {
            removeBundle: async () => { calls.push('remove'); return { application: 'applied' }; },
            installBundle: async (path, options) => { calls.push('install:' + options.expected.version); return replies.shift(); },
        },
    };
    const item = { name: 'sample', from: '1.0.0', to: '2.0.0', enabled: true, fingerprint: 'fp', nextReference: { archiveKey: 'n/package.tgz' }, previousReference: { archiveKey: 'p/package.tgz' } };
    const job = { id: 'job-1' };
    const next = { archivePath: 'staged/next/package.tgz', version: '2.0.0' };
    const previous = { archivePath: 'staged/previous/package.tgz', version: '1.0.0' };
    const stopped = await performStructuralUpdate(service, job, item, next, previous);
    assert.equal(stopped, false);
    assert.equal(item.status, 'updated');
    assert.deepEqual(calls, ['install:2.0.0'], 'never deselects the bundle that suppresses base providers');

    calls.length = 0; item.status = undefined;
    const failing = await performStructuralUpdate(service, job, item, next, previous);
    assert.equal(failing, true);
    assert.deepEqual(calls, ['install:2.0.0', 'install:1.0.0'], 'failure is undone by installing the exact previous archive');
    assert.equal(item.restore.application, 'applied');
});
