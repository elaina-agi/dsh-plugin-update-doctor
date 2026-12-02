import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { ProxySettings, createProxyFetch, parseProxyUrl, proxyRequest, responseFromNode, testProxyConnectivity, PROXY_TEST_URL } from '../lib/proxy.js';
import { createHandler } from '../lib/http.js';
import { RegistryStager } from '../lib/staging.js';
import { serviceFixture, tar } from './helpers/service-fixture.mjs';

async function owned(t) {
    const root = await mkdtemp(join(tmpdir(), 'dsh-proxy-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const file = join(root, 'proxy.json');
    return { root, file, settings: new ProxySettings(file) };
}

test('only a loopback http proxy address is accepted and normalized', () => {
    assert.deepEqual(parseProxyUrl('http://127.0.0.1:7890'), { url: 'http://127.0.0.1:7890', hostname: '127.0.0.1', port: 7890 });
    assert.equal(parseProxyUrl('http://localhost:1080/').url, 'http://localhost:1080');
    assert.equal(parseProxyUrl('http://[::1]:7890').url, 'http://[::1]:7890');
    assert.equal(parseProxyUrl('http://127.0.0.1').port, 80);
    const refused = (value, code) => assert.throws(() => parseProxyUrl(value), error => error.code === code, value);
    refused('https://127.0.0.1:7890', 'proxy-scheme-unsupported');
    refused('socks5://127.0.0.1:7890', 'proxy-scheme-unsupported');
    refused('http://user:pass@127.0.0.1:7890', 'proxy-credentials-unsupported');
    refused('http://127.0.0.1:7890/proxy', 'proxy-path-unsupported');
    refused('http://127.0.0.1:7890?x=1', 'proxy-path-unsupported');
    refused('http://10.0.0.2:7890', 'proxy-host-not-local');
    refused('http://example.invalid:7890', 'proxy-host-not-local');
    refused('http://127.0.0.1:0', 'proxy-port-invalid');
    refused('http://127.0.0.1:70000', 'proxy-url-invalid');
    refused('', 'proxy-url-invalid');
    refused('not a url', 'proxy-url-invalid');
    refused('http://127.0.0.1:7890/' + 'x'.repeat(300), 'proxy-url-invalid');
});

test('proxy settings persist atomically, stay bounded and keep no secret', async t => {
    const { settings, file, root } = await owned(t);
    assert.equal((await settings.load()).enabled, false);
    const saved = await settings.update({ enabled: true, url: 'http://127.0.0.1:7890' });
    assert.equal(saved.enabled, true);
    assert.equal(saved.url, 'http://127.0.0.1:7890');
    assert.deepEqual(await readdir(root), ['proxy.json']);
    const stored = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(Object.keys(stored).sort(), ['enabled', 'schemaVersion', 'updatedAt', 'url']);
    const reloaded = new ProxySettings(file);
    assert.deepEqual(await reloaded.load(), saved);
    assert.equal(reloaded.active.port, 7890);
    await assert.rejects(() => settings.update({ enabled: true, url: 'http://10.1.2.3:8080' }), error => error.code === 'proxy-host-not-local');
    assert.equal(settings.active.url, 'http://127.0.0.1:7890');
    await assert.rejects(() => settings.update({ enabled: true, url: '' }), error => error.code === 'proxy-url-invalid');
    await assert.rejects(() => settings.update({ enabled: 'yes', url: 'http://127.0.0.1:7890' }), error => error.code === 'proxy-settings-invalid');
    const cleared = await settings.update({ enabled: false, url: null });
    assert.equal(cleared.enabled, false); assert.equal(cleared.url, null); assert.equal(settings.active, null);
});

test('an unreadable or oversized proxy file stays disabled instead of guessing', async t => {
    const { root } = await owned(t);
    const corrupt = join(root, 'corrupt.json');
    await writeFile(corrupt, '{"schemaVersion":1,"enabled":true,"url":"http://10.0.0.1:8080"}');
    const refused = new ProxySettings(corrupt);
    assert.equal((await refused.load()).enabled, false);
    assert.equal(refused.warning, 'proxy-settings-unreadable');
    const huge = join(root, 'huge.json');
    await writeFile(huge, 'x'.repeat(9000));
    const bounded = new ProxySettings(huge);
    assert.equal((await bounded.load()).enabled, false);
    assert.equal(bounded.warning, 'proxy-settings-unreadable');
});

test('downloads use the proxy only while it is enabled', async t => {
    const { settings } = await owned(t);
    const calls = [];
    const baseFetch = async (url, options) => { calls.push(['direct', String(url), options]); return new Response('direct'); };
    const transport = async (proxy, url, options) => { calls.push(['proxy', proxy.url, String(url), options]); return new Response('proxied'); };
    const doctorFetch = createProxyFetch({ settings, baseFetch, transport });
    await doctorFetch('https://registry.npmjs.org/sample');
    assert.equal(calls.length, 1); assert.equal(calls[0][0], 'direct');
    await settings.update({ enabled: true, url: 'http://127.0.0.1:7890' });
    const response = await doctorFetch(new URL('https://registry.npmjs.org/sample'));
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].slice(0, 3), ['proxy', 'http://127.0.0.1:7890', 'https://registry.npmjs.org/sample']);
    assert.equal(await response.text(), 'proxied');
});

test('a node response becomes a usable Response with its own url', async () => {
    const stream = Readable.from([Buffer.from('{"ok":true}')]);
    Object.assign(stream, { statusCode: 200, statusMessage: 'OK', headers: { 'content-type': 'application/json', 'set-cookie': ['a=1', 'b=2'] } });
    const response = await responseFromNode(stream, new URL('https://registry.npmjs.org/-/ping'));
    assert.equal(response.ok, true); assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.equal(response.headers.get('set-cookie'), 'a=1, b=2');
    assert.equal(response.url, 'https://registry.npmjs.org/-/ping');
    assert.deepEqual(await response.json(), { ok: true });
    const empty = Readable.from([]);
    Object.assign(empty, { statusCode: 304, statusMessage: 'Not Modified', headers: {} });
    assert.equal((await responseFromNode(empty, new URL('https://registry.npmjs.org/-/ping'))).status, 304);
    const invalid = Readable.from([]);
    Object.assign(invalid, { statusCode: 700, statusMessage: '', headers: {} });
    await assert.rejects(() => responseFromNode(invalid, new URL('https://registry.npmjs.org/')), TypeError);
});

test('the proxied transport refuses non-https targets and reports a refused CONNECT', async t => {
    await assert.rejects(() => proxyRequest(parseProxyUrl('http://127.0.0.1:7890'), new URL('http://registry.npmjs.org/')), error => error.message === 'fetch failed');
    const server = createServer();
    server.on('connect', (request, socket) => { socket.write('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n'); socket.destroy(); });
    t.after(() => new Promise(resolve => server.close(resolve)));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const proxy = parseProxyUrl(`http://127.0.0.1:${server.address().port}`);
    await assert.rejects(() => proxyRequest(proxy, new URL('https://registry.npmjs.org/-/ping')), error => error.code === 'proxy-connect-refused');
    await assert.rejects(() => proxyRequest(parseProxyUrl('http://127.0.0.1:1'), new URL('https://registry.npmjs.org/-/ping')), error => error.code === 'proxy-connect-failed');
});

test('connectivity compares a direct and a proxied leg without leaking messages', async () => {
    const proxy = parseProxyUrl('http://127.0.0.1:7890');
    const ok = await testProxyConnectivity({ candidate: proxy, baseFetch: async () => Response.json({}), transport: async () => Response.json({}) });
    assert.equal(ok.target, PROXY_TEST_URL);
    assert.equal(ok.direct.status, 'ok'); assert.equal(ok.viaProxy.status, 'ok');
    assert.equal(ok.proxy, 'http://127.0.0.1:7890');
    assert(Number.isSafeInteger(ok.direct.ms) && ok.direct.ms >= 0);
    const failed = await testProxyConnectivity({ candidate: proxy,
        baseFetch: async () => { throw Object.assign(Error('C:\\private\\path password=hidden'), { code: 'proxy-connect-refused' }); },
        transport: async () => { throw Object.assign(Error('raw detail /secret'), { code: 'proxy-tls-failed' }); } });
    assert.equal(failed.direct.status, 'failed'); assert.equal(failed.direct.code, 'proxy-connect-refused');
    assert.equal(failed.viaProxy.code, 'proxy-tls-failed');
    assert(!JSON.stringify(failed).includes('private') && !JSON.stringify(failed).includes('secret'));
    const skipped = await testProxyConnectivity({ candidate: null, baseFetch: async () => new Response('') });
    assert.equal(skipped.viaProxy.status, 'skipped'); assert.equal(skipped.direct.status, 'ok');
    const unknown = await testProxyConnectivity({ candidate: proxy, baseFetch: async () => new Response(''), transport: async () => { throw Error('plain'); } });
    assert.equal(unknown.viaProxy.code, 'network');
});

test('version discovery and archive staging use the configured proxy instead of direct fetch', async t => {
    const { root, settings } = await owned(t);
    await settings.update({ enabled: true, url: 'http://127.0.0.1:7890' });
    const manifest = { name: 'sample-plugin', version: '1.1.0', type: 'module', exports: { '.': './index.js' }, dsh: { bundle: { patch: 'cordis.patch.yml' } } };
    const bytes = tar([['package/package.json', JSON.stringify(manifest)], ['package/cordis.patch.yml', '- insert:\n    - id: sample-plugin\n      name: sample-plugin\n'], ['package/index.js', 'export function apply(){}']]);
    const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
    const registry = async input => {
        const url = input instanceof URL ? input : new URL(String(input));
        if (url.pathname.endsWith('.tgz')) return new Response(bytes);
        if (url.pathname === '/sample-plugin') return Response.json({ name: 'sample-plugin', versions: {
            '1.0.0': { ...manifest, version: '1.0.0' }, '1.1.0': manifest } });
        return Response.json({ ...manifest, dist: { tarball: 'https://registry.npmjs.org/sample-plugin/-/sample-plugin-1.1.0.tgz', integrity } });
    };
    const through = [];
    const stager = new RegistryStager(join(root, 'staged'), { fetcher: createProxyFetch({ settings,
        baseFetch: async () => { throw Error('the direct path must not be used'); },
        transport: async (proxy, url) => { through.push(proxy.url + ' ' + url.href); return registry(url); } }) });
    const listed = await stager.listVersions('sample-plugin', '1.0.0');
    assert.equal(listed.status, 'listed');
    assert.deepEqual(listed.versions.map(item => item.version), ['1.1.0']);
    const staged = await stager.stage('sample-plugin', '1.1.0');
    assert.equal(staged.originalSha256, createHash('sha256').update(bytes).digest('hex'));
    assert.deepEqual(through, [
        'http://127.0.0.1:7890 https://registry.npmjs.org/sample-plugin',
        'http://127.0.0.1:7890 https://registry.npmjs.org/sample-plugin/1.1.0',
        'http://127.0.0.1:7890 https://registry.npmjs.org/sample-plugin/-/sample-plugin-1.1.0.tgz',
    ]);
});

test('the installed bundle routes every doctor download through the proxy-aware fetch', async () => {
    const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
    assert.match(source, /new ProxySettings\(/);
    assert.match(source, /await proxy\.load\(\)/);
    assert.match(source, /createProxyFetch\(\{ settings: proxy \}\)/);
    assert.equal((source.match(/fetcher:\s*doctorFetch/g) ?? []).length, 4, 'registry stager, union stager, self preflight and GitHub preflight');
    assert.match(source, /manualContext:[^\n]*\n\s*proxy,/);
    assert(!/undici/.test(source), 'no new download dependency is introduced');
});

test('proxy settings and the connectivity check are panel-only and refuse while busy', async t => {
    const { settings } = await owned(t);
    const calls = [];
    const f = await serviceFixture(t, { proxy: settings, proxyBaseFetch: async () => Response.json({}),
        proxyTransport: async (proxy, url) => { calls.push([proxy.url, String(url)]); return Response.json({}); } });
    const handler = createHandler(f.service);
    const url = 'http://dsh.internal/api/plugin-update-doctor';
    const read = await handler(new Request(url + '?action=proxy'));
    assert.equal(read.status, 200);
    assert.equal((await read.json()).enabled, false);
    const headers = { 'content-type': 'application/json', 'x-dsh-plugin-update-doctor': 'panel-v1' };
    const body = payload => ({ method: 'POST', headers, body: JSON.stringify(payload) });
    const unmarked = await handler(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'save-proxy', enabled: true, url: 'http://127.0.0.1:7890' }) }));
    assert.equal(unmarked.status, 403);
    assert.equal(settings.active, null);
    const saved = await handler(new Request(url, body({ action: 'save-proxy', enabled: true, url: 'http://127.0.0.1:7890' })));
    const savedBody = await saved.json();
    assert.equal(saved.status, 200);
    assert.equal(savedBody.enabled, true); assert.equal(savedBody.url, 'http://127.0.0.1:7890');
    assert.equal(savedBody.appliesTo, 'doctor-downloads'); assert.equal(savedBody.local, true);
    const tested = await handler(new Request(url, body({ action: 'test-proxy', enabled: true, url: 'http://127.0.0.1:7890' })));
    const result = await tested.json();
    assert.equal(tested.status, 200);
    assert.equal(result.viaProxy.status, 'ok'); assert.equal(result.direct.status, 'ok');
    assert.deepEqual(calls, [['http://127.0.0.1:7890', PROXY_TEST_URL]]);
    const refused = await handler(new Request(url, body({ action: 'save-proxy', enabled: true, url: 'http://10.0.0.9:7890' })));
    assert.equal(refused.status, 400); assert.equal((await refused.json()).code, 'proxy-host-not-local');
    const extra = await handler(new Request(url, body({ action: 'test-proxy', command: 'curl' })));
    assert.equal(extra.status, 400);
    const wrongType = await handler(new Request(url, body({ action: 'save-proxy', enabled: 'true', url: 'http://127.0.0.1:7890' })));
    assert.equal(wrongType.status, 400);
    f.service.busy = { id: 'owned' };
    try {
        await assert.rejects(() => f.service.saveProxy({ enabled: false, url: null }), error => error.code === 'busy');
        await assert.rejects(() => f.service.testProxy({}), error => error.code === 'busy');
    } finally { f.service.busy = null; }
});
