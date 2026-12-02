import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { ParseCache } from '../lib/parse-cache.js';
import { inspectUnionArchive } from '../lib/union-generation.js';
import { archiveEntries } from '../lib/generation.js';
import { RegistryStager, readPackedContents } from '../lib/staging.js';
import { tar } from './helpers/service-fixture.mjs';

const sri = bytes => 'sha512-' + createHash('sha512').update(bytes).digest('base64');

/** Minimal ordinary bundle archive: manifest, patch and one runtime file. */
function ordinaryArchive(version = '1.0.0', body = 'export function apply(){}') {
    const manifest = { name: 'sample-plugin', version, dsh: { bundle: { patch: 'cordis.patch.yml' } } };
    return tar([['package/package.json', JSON.stringify(manifest)],
        ['package/cordis.patch.yml', '- insert:\n    - id: sample-plugin\n      name: sample-plugin\n'],
        ['package/index.js', body]]);
}

test('the same bytes are parsed once and reused, whatever the route', () => {
    const cache = new ParseCache();
    const bytes = ordinaryArchive();
    const first = archiveEntries(bytes, cache);
    const second = archiveEntries(bytes, cache);
    assert.equal(first, second, 'the identical archive is not parsed twice');
    assert.equal(cache.stats().hits, 1);
    assert.equal(cache.stats().misses, 1);
    const packed = readPackedContents(bytes, cache);
    assert.equal(readPackedContents(bytes, cache), packed);
    assert.equal(cache.stats().misses, 2);
    assert.equal(cache.stats().hits, 2);
});

test('a single changed byte misses the cache and is parsed again', () => {
    const cache = new ParseCache();
    const bytes = ordinaryArchive('1.0.0', 'export function apply(){}');
    const first = archiveEntries(bytes, cache);
    const changed = ordinaryArchive('1.0.0', 'export function apply(){throw 1}');
    const second = archiveEntries(changed, cache);
    assert.notEqual(first, second);
    assert.notDeepEqual(first.map(entry => entry.bytes.toString('base64')), second.map(entry => entry.bytes.toString('base64')));
    assert.equal(cache.stats().hits, 0);
});

test('the cache is bounded by both entry count and estimated bytes', () => {
    const cache = new ParseCache({ maxBytes: 8 * 1024, maxEntries: 2 });
    for (let index = 0; index < 5; index++) archiveEntries(ordinaryArchive('1.0.' + index), cache);
    const stats = cache.stats();
    assert(stats.entries <= 2);
    assert(stats.bytes <= cache.maxBytes);
    assert(stats.evictions > 0);
    assert.throws(() => new ParseCache({ maxBytes: 0 }), RangeError);
    assert.throws(() => new ParseCache({ maxEntries: 0 }), RangeError);
});

test('identical content is shared across routes without any package-name key', () => {
    const cache = new ParseCache();
    const bytes = ordinaryArchive();
    const key = ParseCache.key('tar', bytes);
    archiveEntries(bytes, cache);
    assert(cache.get(key) !== undefined, 'the key is the content hash itself');
    // A second, unrelated stager reading the same bytes reuses the same parse.
    const stager = new RegistryStager('owned-unused-root', { parseCache: cache });
    assert.equal(stager.parseCache, cache);
    const before = cache.stats().hits;
    archiveEntries(bytes, stager.parseCache);
    assert.equal(cache.stats().hits, before + 1);
});

test('a tampered staged archive still fails even when its parse is cached', async t => {
    const { mkdtemp, writeFile, readFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const root = await mkdtemp(join(tmpdir(), 'dsh-parse-cache-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const cache = new ParseCache();
    const fetcher = async input => {
        const url = new URL(String(input));
        const manifest = JSON.parse((await readFile(join(root, 'manifest.json'), 'utf8')));
        return url.pathname.endsWith('.tgz') ? new Response(await readFile(join(root, 'package.tgz')))
            : Response.json({ ...manifest, dist: { tarball: 'https://registry.npmjs.org/sample-plugin/-/sample-plugin-1.0.0.tgz', integrity: sri(await readFile(join(root, 'package.tgz'))) } });
    };
    const bytes = ordinaryArchive();
    await writeFile(join(root, 'package.tgz'), bytes);
    await writeFile(join(root, 'manifest.json'), JSON.stringify({ name: 'sample-plugin', version: '1.0.0', type: 'module', exports: { '.': './index.js' }, dsh: { bundle: { patch: 'cordis.patch.yml' } } }));
    const stager = new RegistryStager(root, { fetcher, parseCache: cache });
    const staged = await stager.stage('sample-plugin', '1.0.0');
    await stager.reopen(stager.reference(staged));
    assert(cache.stats().hits > 0, 'the second pass reused the parse');
    await writeFile(staged.sourceArchivePath, Buffer.concat([bytes.subarray(0, bytes.length - 1), Buffer.from([(bytes.at(-1) + 1) & 0xff])]));
    await assert.rejects(() => stager.reopen(stager.reference(staged)), error => /changed|untrusted|checksum|invalid|integrity/.test(String(error?.message ?? error)));
});

test('union archives parse once per distinct content', () => {
    const cache = new ParseCache();
    const manifest = { name: 'dsh-union-search', version: '0.10.25', dsh: { bundle: { patch: 'cordis.patch.yml' } } };
    const bytes = tar([['package/package.json', JSON.stringify(manifest)], ['package/cordis.patch.yml', '- insert:\n    - id: web-search-free\n      name: dsh-union-search\n'], ['package/lib/index.js', 'export function apply(){}']]);
    const first = inspectUnionArchive(bytes, cache);
    const second = inspectUnionArchive(bytes, cache);
    assert.equal(first, second);
    assert.equal(cache.stats().hits, 1);
    const altered = gzipSync(Buffer.concat([Buffer.from('')]));
    assert.throws(() => inspectUnionArchive(altered, cache));
});
