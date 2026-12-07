import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';
import { archiveEntries } from '../lib/generation.js';
import { readPackedContents } from '../lib/staging.js';
import { unionRangeMatches, verifyUnionPublicSnapshot, packUnionArchive } from '../lib/union-generation.js';
import { rangeMatches } from '../lib/semver.js';
import { resolveMissingClosure, resolveClosure } from '../lib/dependency-closure.js';
import { TaskGate } from '../lib/task-gate.js';
import { parseProxyUrl, proxyRequest, testProxyConnectivity } from '../lib/proxy.js';
import { retryingFetch } from '../lib/fetch-retry.js';
import { makeRedactor } from '../lib/redact.js';
import { IdentityStore } from '../lib/identity.js';
import { FailureLog } from '../lib/failure-log.js';
import { buildReport } from '../lib/report.js';
import { RESTART_MAX_ATTEMPTS, resumePendingRestart, writePendingRestart, writeRestartResult } from '../lib/restart-lane.js';
import { probeLocks } from '../lib/locks.js';
import { archiveKey } from '../lib/source.js';
import { SelfUpdateStore } from '../lib/self-update-store.js';
import { serviceFixture } from './helpers/service-fixture.mjs';

function buildRawTar(entries) {
    const parts = [];
    for (const { name, body = '', type = '0', declaredSize } of entries) {
        const content = Buffer.from(body);
        const header = Buffer.alloc(512);
        const size = declaredSize ?? content.length;
        header.write(name, 0, 100);
        header.write('0000644\0', 100);
        header.write('0000000\0', 108);
        header.write('0000000\0', 116);
        header.write(size.toString(8).padStart(11, '0') + '\0', 124);
        header.fill(32, 148, 156);
        header[156] = type.charCodeAt(0);
        header.write('ustar\0', 257);
        header.write('00', 263);
        const sum = [...header].reduce((a, b) => a + b, 0);
        header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
        parts.push(header, content, Buffer.alloc((512 - content.length % 512) % 512));
    }
    parts.push(Buffer.alloc(1024));
    return gzipSync(Buffer.concat(parts));
}

function paxLine(key, value) {
    const body = ` ${key}=${value}\n`;
    let length = Buffer.byteLength(body) + 1;
    while (String(length).length + Buffer.byteLength(body) !== length) {
        length = String(length).length + Buffer.byteLength(body);
    }
    return `${length}${body}`;
}

test('TAR parser rejects oversized PAX header truncation and enforces PAX path override', () => {
    const manifest = JSON.stringify({ name: 'sample', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } });
    // Oversized PAX declared size must fail range check before skipping.
    const truncated = buildRawTar([
        { name: 'PaxHeaders/x', type: 'x', body: 'x', declaredSize: 1024 * 1024 },
        { name: 'package/package.json', body: manifest },
    ]);
    assert.throws(() => archiveEntries(truncated), /invalid-tar-range/);
    assert.throws(() => readPackedContents(truncated), /invalid-tar-range/);

    // PAX path override pointing outside package/ must be caught even when ustar name looks safe.
    const spoofed = buildRawTar([
        { name: 'PaxHeaders/spoof', type: 'x', body: paxLine('path', '../evil.js') },
        { name: 'package/safe.js', body: 'console.log(1);' },
    ]);
    assert.throws(() => archiveEntries(spoofed), /unsafe-or-duplicate-archive-path/);
    assert.throws(() => readPackedContents(spoofed), /unsafe-archive-path/);

    // Valid PAX long path is decoded and preserved verbatim.
    const longPath = 'package/' + 'segment/'.repeat(16) + 'file.js';
    const validLong = buildRawTar([
        { name: 'PaxHeaders/long', type: 'x', body: paxLine('path', longPath) },
        { name: 'package/short.js', body: 'export const ok = true;\n' },
        { name: 'package/package.json', body: manifest },
    ]);
    const entries = archiveEntries(validLong);
    assert(entries.some(entry => entry.name === longPath), 'decoded PAX path is retained');
});

test('shared semver matcher handles partial ranges, strict mode rejects ^1, and cache eviction never skips byte verification', async () => {
    assert.equal(rangeMatches('0.12.5', '^0.12'), true);
    assert.equal(rangeMatches('0.13.0', '^0.12'), false);
    assert.equal(rangeMatches('1.2.9', '~1.2'), true);
    assert.equal(rangeMatches('1.3.0', '~1.2'), false);
    assert.equal(unionRangeMatches('1.0.0', '^1'), false);
    assert.equal(unionRangeMatches('1.2.3', '^1.0.0'), true);

    const pkgManifest = { name: 'dep-a', version: '1.0.0', dependencies: {} };
    const archive = packUnionArchive([
        { name: 'package/package.json', bytes: Buffer.from(JSON.stringify(pkgManifest)) },
        { name: 'package/index.js', bytes: Buffer.from('export const ok = 1;\n') },
    ]);
    const integrity = 'sha512-' + createHash('sha512').update(archive).digest('base64');
    // Simulate a cache that evicts immediately after being read so the second pass cannot rely on it.
    const evictingCache = {
        store: new Map([['dep-a@1.0.0', {
            at: Date.now(),
            archive,
            proof: {
                name: 'dep-a',
                version: '1.0.0',
                sha256: createHash('sha256').update(archive).digest('hex'),
                integrity,
                files: 2,
                inventoryDigest: 'wrong-digest',
                installedOriginalBytes: true,
            },
        }]]),
        get(key) {
            const value = this.store.get(key);
            this.store.delete(key);
            return value;
        },
        set(key, value) { this.store.set(key, value); },
        get size() { return this.store.size; },
        keys() { return this.store.keys(); },
        values() { return this.store.values(); },
        delete(key) { return this.store.delete(key); },
    };
    const snapshot = {
        manifest: { name: 'dsh-union-search', version: '1.0.0', dependencies: { 'dep-a': '^1.0.0' } },
        top: [{ name: 'dep-a', range: '^1.0.0', target: 'dep-a@1.0.0' }],
        digest: 'a'.repeat(64),
        layoutDigest: 'b'.repeat(64),
        packages: [{
            name: 'dep-a',
            version: '1.0.0',
            key: 'dep-a@1.0.0',
            files: [
                { name: 'package.json', bytes: Buffer.from(JSON.stringify(pkgManifest)) },
                { name: 'index.js', bytes: Buffer.from('export const ok = 999; // tampered\n') },
            ],
        }],
    };
    await assert.rejects(
        () => verifyUnionPublicSnapshot(snapshot, { cache: evictingCache, fetcher: async () => { throw new Error('unexpected-network'); } }),
        /union-public-exact-inventory|union-public-original-bytes/,
    );
});

test('dependency-closure returns child edge targets, skips replaced subtrees, and enforces stream limits', async () => {
    const makeTar = (name, version, deps = {}) => buildRawTar([
        { name: 'package/package.json', body: JSON.stringify({ name, version, dependencies: deps }) },
        { name: 'package/index.js', body: `export const v = '${version}';\n` },
    ]);
    const depAV2 = makeTar('dep-a', '2.0.0', { 'dep-b': '^1.0.0' });
    const depBV1 = makeTar('dep-b', '1.2.0');
    const sriOf = bytes => 'sha512-' + createHash('sha512').update(bytes).digest('base64');
    const fetcher = async url => {
        const href = String(url);
        if (href.endsWith('/dep-a')) return Response.json({
            name: 'dep-a',
            versions: { '2.0.0': { name: 'dep-a', version: '2.0.0', dependencies: { 'dep-b': '^1.0.0' }, dist: { integrity: sriOf(depAV2), tarball: 'https://registry.npmjs.org/dep-a/-/dep-a-2.0.0.tgz' } } },
        });
        if (href.endsWith('/dep-b')) return Response.json({
            name: 'dep-b',
            versions: { '1.2.0': { name: 'dep-b', version: '1.2.0', dependencies: {}, dist: { integrity: sriOf(depBV1), tarball: 'https://registry.npmjs.org/dep-b/-/dep-b-1.2.0.tgz' } } },
        });
        if (href.endsWith('dep-a-2.0.0.tgz')) return new Response(depAV2);
        if (href.endsWith('dep-b-1.2.0.tgz')) return new Response(depBV1);
        return new Response('', { status: 404 });
    };
    const snapshot = {
        packages: [{ key: 'dep-a@1.0.0', name: 'dep-a', version: '1.0.0', manifest: { name: 'dep-a', version: '1.0.0', dependencies: { 'dep-old': '^1.0.0' } } }],
        layout: [{ path: 'node_modules/dep-a', key: 'dep-a@1.0.0' }],
        portableFiles: [],
    };
    const resolved = await resolveMissingClosure({ name: 'root', version: '2.0.0', dependencies: { 'dep-a': '^2.0.0' } }, snapshot, { fetcher, download: false });
    const nodeA = resolved.nodes.find(node => node.key === 'dep-a@2.0.0');
    assert(nodeA);
    assert.deepEqual(nodeA.edges, [{ name: 'dep-b', range: '^1.0.0', target: 'dep-b@1.2.0' }], 'child edge target is preserved and old replaced dep-old is skipped');

    // Stream without Content-Length exceeding packageBytes is rejected before buffering unbounded memory.
    const hugeStreamFetcher = async url => {
        const href = String(url);
        if (href.endsWith('/big-pkg')) {
            return Response.json({
                name: 'big-pkg',
                versions: { '1.0.0': { name: 'big-pkg', version: '1.0.0', dependencies: {}, dist: { integrity: sriOf(Buffer.from('x')), tarball: 'https://registry.npmjs.org/big-pkg/-/big-pkg-1.0.0.tgz' } } },
            });
        }
        let sent = 0;
        const stream = new ReadableStream({
            pull(controller) {
                if (sent > 20 * 1024 * 1024) { controller.close(); return; }
                const chunk = new Uint8Array(1024 * 1024);
                sent += chunk.length;
                controller.enqueue(chunk);
            },
        });
        return new Response(stream, { status: 200 });
    };
    await assert.rejects(
        () => resolveClosure({ name: 'root', version: '1.0.0', dependencies: { 'big-pkg': '^1.0.0' } }, { fetcher: hugeStreamFetcher }),
        /dependency-closure-too-large/,
    );
});

test('TaskGate retries on async runMaintenance rejection and cancels remaining agents when one cancel throws', async () => {
    let attempts = 0;
    const agent = {
        status: 'idle',
        whenIdle: async () => {},
        runMaintenance(fn) {
            attempts++;
            if (attempts === 1) return Promise.reject(new Error('busy-async'));
            return Promise.resolve(fn(new AbortController().signal));
        },
    };
    const gate = new TaskGate({ list: () => [agent] });
    let ran = false;
    await gate.run(async () => { ran = true; assert.equal(attempts, 2); });
    assert.equal(ran, true);

    const cancelled = [];
    const failingAgent = { status: 'running', cancel() { cancelled.push('a'); throw new Error('queue-write-failed'); }, whenIdle: async () => {}, runMaintenance: fn => fn(new AbortController().signal) };
    const secondAgent = { status: 'running', cancel() { cancelled.push('b'); }, whenIdle: async () => {}, runMaintenance: fn => fn(new AbortController().signal) };
    const cancelGate = new TaskGate({ list: () => [failingAgent, secondAgent] });
    await assert.rejects(
        () => cancelGate.run(async () => {}, { taskPolicy: 'cancel-active', confirmCancel: true }),
        /queue-write-failed/,
    );
    assert.deepEqual(cancelled, ['a', 'b']);
});

test('testProxyConnectivity respects abort signal and retryingFetch never retries deterministic redirect refusals', async () => {
    const controller = new AbortController();
    controller.abort(new Error('user-cancelled'));
    let called = 0;
    await assert.rejects(
        () => testProxyConnectivity({ baseFetch: async () => { called++; return new Response(''); }, signal: controller.signal }),
        /user-cancelled/,
    );
    assert.equal(called, 0);

    let fetchCount = 0;
    const wrapped = retryingFetch(async () => {
        fetchCount++;
        const err = new TypeError('fetch failed', { cause: new Error('unexpected redirect') });
        err.nonRetryable = true;
        throw err;
    }, { attempts: 3, delayMs: 1 });
    await assert.rejects(() => wrapped('https://registry.npmjs.org/pkg'), /fetch failed/);
    assert.equal(fetchCount, 1);
});

test('DoctorService distinguishes own manager calls from externalBusy and resolves localized bundle titles', async t => {
    const f = await serviceFixture(t);
    f.bundles[0].meta = { title: { en: 'Sample Plugin', zh: '示例插件' } };
    const listed = await f.service.list();
    assert.equal(listed.bundles[0].title, '示例插件');

    const item = {};
    await f.service.hostStep(item, async () => {
        await f.service.observe({ id: 'own-op-1', phase: 'started', reason: 'install', target: 'sample-plugin', time: new Date().toISOString() });
        assert.equal(f.service.external.size, 0, 'own operation must not flag externalBusy');
    });
    await f.service.observe({ id: 'own-op-1', phase: 'settled', reason: 'install', target: 'sample-plugin', application: 'applied', time: new Date().toISOString() });
    assert.equal(f.service.external.size, 0);

    await f.service.observe({ id: 'ext-op-1', phase: 'started', reason: 'install', target: 'other-plugin', time: new Date().toISOString() });
    assert.equal(f.service.external.size, 1, 'true external operation still sets externalBusy');
    await f.service.observe({ id: 'ext-op-1', phase: 'settled', reason: 'install', target: 'other-plugin', application: 'applied', time: new Date().toISOString() });
    assert.equal(f.service.external.size, 0);
});

test('official detail section candidate supports real DSH subject.pkg without source field', async () => {
    const code = await readFile(new URL('../client.js', import.meta.url), 'utf8');
    const from = code.indexOf('    const hasVersionStates =');
    const to = code.indexOf('    const request =', from);
    const prelude = "const array=v=>Array.isArray(v)?v:[];const string=v=>typeof v==='string'?v:'';const NS='pluginUpdateDoctor';const localText=(t,k,f)=>f;";
    const { detailSubjectCandidate } = vm.runInNewContext(`${prelude}${code.slice(from, to)} ({ detailSubjectCandidate });`, { URL });
    // Real DSH plugins.detail.section omits `source` from subject.pkg.
    assert.equal(detailSubjectCandidate({ kind: 'bundle', pkg: { name: 'dsh-union-search', version: '0.24.0', installed: true, availability: 'profile', official: false } }), true);
    assert.equal(detailSubjectCandidate({ kind: 'bundle', pkg: { name: 'dsh-plugin-update-doctor', version: '0.6.19', installed: true, availability: 'profile', official: false } }), false);
    assert.equal(detailSubjectCandidate({ kind: 'bundle', pkg: { name: '@deepseek-ai/dsh-official', version: '0.2.3', installed: true, availability: 'profile', official: true } }), false);
    assert.equal(detailSubjectCandidate({ kind: 'bundle', pkg: { name: 'owned-plugin', version: '1.0.0', installed: true, source: 'owned-plugin@1.0.0' } }), false);
    assert.equal(detailSubjectCandidate({ kind: 'bundle', pkg: { name: 'owned-plugin', version: '1.0.0', installed: true, source: 'file:C:/owned/package.tgz' } }), true);
});

test('redactor scrubs npm tokens, JWT, AWS keys, PEM keys and keeps prerelease package names intact', () => {
    const redact = makeRedactor({ home: 'C:\\Users\\Alice' });
    const sample = redact({
        msg: 'npm_1234567890abcdefghijklmnop eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature12345 AKIA1234567890ABCDEF https://secretToken@example.com/pkg dsh-pkg@1.2.3-beta.rc',
        pem: '-----BEGIN RSA PRIVATE KEY-----\nabc123\n-----END RSA PRIVATE KEY-----',
        apiKey: 'plain-api-key',
        cookie: 'sid=abc',
    });
    assert(!sample.msg.includes('npm_1234567890'));
    assert(!sample.msg.includes('eyJhbGciOiJIUzI1NiJ9'));
    assert(!sample.msg.includes('AKIA1234567890ABCDEF'));
    assert(!sample.msg.includes('secretToken'));
    assert(sample.msg.includes('dsh-pkg@1.2.3-beta.rc'), 'prerelease semver is not mangled as an email');
    assert.equal(sample.pem, '<private-key>');
    assert.equal(sample.apiKey, '<credential>');
    assert.equal(sample.cookie, '<credential>');
});

test('IdentityStore recovers from transient write failure, FailureLog fits envelope budget, and report preserves restart facts', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-hardening-test-'));
    t.after(() => rm(dir, { recursive: true, force: true }));

    const store = new IdentityStore(join(dir, 'identities.json'));
    store.warning = 'identity-write-failed';
    await store.change(() => {});
    assert.equal(store.warning, null, 'transient write failure recovers on subsequent write');

    store.warning = 'identity-read-failed';
    await assert.rejects(() => store.change(() => {}), /identity-store-unverified/);

    const log = new FailureLog(join(dir, 'failures.json'), value => value, { maxBytes: 300 });
    await log.remember({ id: 'f1', time: new Date().toISOString(), package: 'p', status: 'failed', error: { code: 'e', diagnostic: 'x'.repeat(20) } });
    assert.equal(log.warning, null);

    // Restart attempt-limit preserves previous failure evidence and report exposes real restart fields.
    await writeRestartResult(dir, { name: 'dsh-union-search', from: '0.10.25', to: '0.11.0', outcome: 'unknown', reason: 'target-identity-mismatch', target: { status: 'failed', reason: 'target-identity-mismatch' }, rollback: { application: 'failed', stage: 'install', detail: 'boom' } });
    await writePendingRestart(dir, {
        name: 'dsh-union-search', from: '0.10.25', to: '0.11.0', installMode: 'union-generation', enabled: true,
        registry: 'https://registry.npmjs.org', rows: [], nextReference: { name: 'dsh-union-search', version: '0.11.0', archiveKey: 'a/package.tgz' },
        previousReference: { name: 'dsh-union-search', version: '0.10.25', archiveKey: 'b/package.tgz' }, attempts: RESTART_MAX_ATTEMPTS,
    });
    const service = { restartRoot: dir, restartEvidence: null };
    const settled = await resumePendingRestart(service);
    assert.equal(settled.reason, 'attempt-limit');
    assert.equal(settled.previousReason, 'target-identity-mismatch');
    assert.equal(settled.previousRollback.detail, 'boom');

    const report = buildReport({
        generatedAt: new Date().toISOString(),
        doctorVersion: '0.6.19',
        runtimeVersion: '0.2.3-alpha.3',
        restart: {
            pending: { name: 'dsh-union-search', from: '0.10.25', to: '0.11.0', installMode: 'union-generation', attempts: 1, registry: 'https://registry.npmjs.org' },
            last: { name: 'dsh-union-search', from: '0.10.25', to: '0.11.0', outcome: 'unknown', reason: 'target-identity-mismatch', at: new Date().toISOString(), target: { status: 'failed', reason: 'target-identity-mismatch' }, rollback: { application: 'failed', stage: 'install', detail: 'boom' } },
        },
    });
    assert.equal(report.restart.pending.attempts, 1);
    assert.equal(report.restart.pending.registry, 'https://registry.npmjs.org');
    assert.equal(report.restart.last.reason, 'target-identity-mismatch');
    assert.equal(report.restart.last.rollback.detail, 'boom');
});

test('proxy tunnel enforces timeout and clean failure across stalled or dropped TLS handshakes', async t => {
    const sockets = new Set();
    let mode = 'stall';
    const server = createServer();
    server.on('connect', (_req, socket) => {
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (mode === 'drop') socket.end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(async () => {
        for (const socket of sockets) socket.destroy();
        await new Promise(resolve => server.close(resolve));
    });
    const proxy = parseProxyUrl(`http://127.0.0.1:${server.address().port}`);

    // Stalled TLS after CONNECT 200 must abort cleanly via the signal/timeout instead of hanging forever.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('tls-stalled')), 150);
    try {
        await assert.rejects(
            () => proxyRequest(proxy, 'https://registry.npmjs.org/-/ping', {
                headers: new Headers({ accept: 'application/json' }),
                signal: controller.signal,
                timeoutMs: 500,
            }),
            error => error?.code === 'proxy-connect-cancelled' || error?.code === 'proxy-connect-timeout',
        );
    } finally { clearTimeout(timer); }

    // Proxy closing the socket immediately after CONNECT 200 fails promptly without hanging.
    mode = 'drop';
    await assert.rejects(
        () => proxyRequest(proxy, 'https://registry.npmjs.org/-/ping', { timeoutMs: 2000 }),
        error => error?.code === 'proxy-connect-failed' || error?.code === 'proxy-tls-failed',
    );
});

test('restart-lane archive mode settles identities on success and refuses to delete unowned external targets', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-restart-archive-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const stageRoot = join(dir, 'staged');
    const nextRef = { name: 'sample-plugin', version: '1.1.0', archiveKey: 'next-id/package.tgz', originalSha256: 'a'.repeat(64), rows: [{ id: 'sample-row', name: 'sample-plugin' }] };
    const prevRef = { name: 'sample-plugin', version: '1.0.0', archiveKey: 'prev-id/package.tgz', originalSha256: 'b'.repeat(64), rows: [{ id: 'sample-row', name: 'sample-plugin' }] };

    // Verified archive target settles identity lineage.
    const settledCalls = [];
    await writePendingRestart(dir, {
        name: 'sample-plugin', from: '1.0.0', to: '1.1.0', installMode: 'archive', enabled: true,
        rows: nextRef.rows, nextReference: nextRef, previousReference: prevRef,
    });
    const okService = {
        restartRoot: dir,
        stager: { root: stageRoot, verifyInstalledArchive: async () => {}, reopen: async ref => ({ ...ref, archivePath: join(stageRoot, ref.archiveKey) }) },
        snapshot: async () => ({
            bundles: [{ name: 'sample-plugin', version: '1.1.0', installed: true, enabled: true, source: 'file:' + join(stageRoot, nextRef.archiveKey) }],
            rows: [{ patchId: 'sample-row', moduleName: 'sample-plugin', enabled: true, fiberPhase: 'active' }],
        }),
        resolvePackage: async () => join(dir, 'pkg'),
        expectedHostState: () => ({ verified: true, status: 'active', activeRows: 1, totalRows: 1 }),
        identities: { settle: async (name, ref, rec) => settledCalls.push([name, ref?.version, rec]) },
        manager: { removeBundle: async () => { throw new Error('unexpected-remove'); }, installBundle: async () => { throw new Error('unexpected-install'); } },
    };
    const okOutcome = await resumePendingRestart(okService);
    assert.equal(okOutcome.outcome, 'applied');
    assert.deepEqual(settledCalls, [['sample-plugin', '1.1.0', null]]);

    // Unowned same-version archive is refused and never removed.
    let removeCalled = false;
    await writePendingRestart(dir, {
        name: 'sample-plugin', from: '1.0.0', to: '1.1.0', installMode: 'archive', enabled: true,
        rows: nextRef.rows, nextReference: nextRef, previousReference: prevRef,
    });
    const externalService = {
        ...okService,
        snapshot: async () => ({
            bundles: [{ name: 'sample-plugin', version: '1.1.0', installed: true, enabled: true, source: 'file:' + join(stageRoot, 'foreign-id/package.tgz') }],
            rows: [{ patchId: 'sample-row', moduleName: 'sample-plugin', enabled: true, fiberPhase: 'active' }],
        }),
        manager: {
            removeBundle: async () => { removeCalled = true; return { application: 'applied' }; },
            installBundle: async () => ({ application: 'applied' }),
        },
    };
    const blockedOutcome = await resumePendingRestart(externalService);
    assert.equal(blockedOutcome.outcome, 'unknown');
    assert.equal(blockedOutcome.reason, 'target-identity-mismatch');
    assert.equal(blockedOutcome.rollback.detail, 'external-target-not-restored');
    assert.equal(removeCalled, false);
});

test('locks distinguishes missing package directory from missing native helper, archiveKey decodes file:// URI, and SelfUpdateStore cleans empty dirs on failure', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-misc-hardening-'));
    t.after(() => rm(dir, { recursive: true, force: true }));

    // Missing package directory must report status 'failed', not 'unsupported' (missing helper).
    const missingLock = await probeLocks(join(dir, 'does-not-exist'));
    assert.equal(missingLock.status, 'failed');

    // file:///C:/... URI resolves cleanly to the same archiveKey as file:C:\...
    const stageRoot = join(dir, 'staged');
    const tgzPath = join(stageRoot, 'abc-123', 'package.tgz');
    assert.equal(archiveKey(stageRoot, pathToFileURL(tgzPath).href), 'abc-123/package.tgz');
    assert.equal(archiveKey(stageRoot, 'file:' + tgzPath), 'abc-123/package.tgz');

    // SelfUpdateStore.start removes its newly created UUID directory if publish() fails, keeping root clean.
    const receiptsRoot = join(dir, 'receipts');
    const store = new SelfUpdateStore(receiptsRoot, value => value, { maxBytes: 1024 });
    const hugeFiles = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`lib/f${i}.js`, 'a'.repeat(64)]));
    await assert.rejects(
        () => store.start({ from: '0.6.18', to: '0.6.19', registry: 'https://registry.npmjs.org', taskPolicy: 'wait-for-idle', confirmCancel: false, nextFiles: hugeFiles }),
        /self-update-byte-limit/,
    );
    const remaining = (await readdir(receiptsRoot)).filter(name => name !== '.start.lock');
    assert.deepEqual(remaining, [], 'failed start leaves no orphaned empty attempt directory');
    assert.equal(await store.latest(), null, 'store remains readable and unblocked after failed start');
});
