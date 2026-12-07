import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { request as httpRequest } from 'node:http';
import { Agent, request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { connect as tlsConnect } from 'node:tls';
import { atomicWriteFile } from './fs-safe.js';

/**
 * A deliberately small, local-only HTTP proxy path for the update doctor's own
 * downloads. Node's built-in fetch cannot be pointed at a proxy at runtime, and
 * adding an undici dependency would change this package's reviewed dependency
 * graph (its own self-update refuses such a change), so the tunnel is built on
 * node:https: a CONNECT request to the loopback proxy, then TLS inside it.
 *
 * Scope and limits:
 * - loopback HTTP proxies only (no SOCKS, no TLS-to-proxy, no credentials);
 * - https targets only, GET/HEAD only, bounded redirects;
 * - the Host, pnpm and the official plugin manager keep their own networking.
 */
export const PROXY_SCHEMA_VERSION = 1;
export const PROXY_TEST_URL = 'https://registry.npmjs.org/-/ping';
const MAX_SETTINGS_BYTES = 8 * 1024;
const MAX_URL_LENGTH = 200;
const MAX_REDIRECTS = 10;
const DEFAULT_TIMEOUT_MS = 90_000;
const TEST_TIMEOUT_MS = 10_000;
const CONNECT_TIMEOUT_MS = 20_000;
const CODE = /^[a-z][a-z0-9-]{0,60}$/;

export function proxyError(code, message) {
    const error = new Error(message ?? code);
    error.code = code;
    return error;
}

const LOOPBACK = /^(?:127(?:\.\d{1,3}){3}|::1|localhost)$/i;
const bareHost = value => value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value;

/**
 * Accept only `http://loopback[:port]`. Credentials, paths, queries and remote
 * hosts are refused: this setting must not become a general traffic router.
 */
export function parseProxyUrl(value) {
    if (typeof value !== 'string' || !value.length || value.length > MAX_URL_LENGTH) throw proxyError('proxy-url-invalid', 'A proxy address such as http://127.0.0.1:7890 is required.');
    let parsed;
    try { parsed = new URL(value.trim()); } catch { throw proxyError('proxy-url-invalid', 'The proxy address is not a valid URL.'); }
    if (parsed.protocol !== 'http:') throw proxyError('proxy-scheme-unsupported', 'Only a local http:// proxy is supported; SOCKS and https proxies are not.');
    if (parsed.username || parsed.password) throw proxyError('proxy-credentials-unsupported', 'Proxy credentials are not stored; use a proxy without authentication.');
    if (parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) throw proxyError('proxy-path-unsupported', 'The proxy address must not contain a path, query or fragment.');
    const hostname = bareHost(parsed.hostname);
    if (!LOOPBACK.test(hostname)) throw proxyError('proxy-host-not-local', 'Only a proxy on this machine (127.0.0.1, ::1 or localhost) is accepted.');
    const port = parsed.port === '' ? 80 : Number(parsed.port);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw proxyError('proxy-port-invalid', 'The proxy port is invalid.');
    const host = hostname.includes(':') ? '[' + hostname + ']' : hostname;
    return { url: `http://${host}:${port}`, hostname, port };
}

function boundedInteger(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/** Plugin-owned proxy preference. Never stored in the user's profile files. */
export class ProxySettings {
    constructor(path, { now = () => Date.now() } = {}) {
        this.path = resolve(path); this.now = now;
        this.warning = null; this.enabled = false; this.raw = null; this.updatedAt = null;
    }
    get active() {
        if (!this.enabled || typeof this.raw !== 'string') return null;
        try { return parseProxyUrl(this.raw); } catch { return null; }
    }
    state() {
        return { schemaVersion: PROXY_SCHEMA_VERSION, enabled: this.enabled === true, url: this.active ? this.active.url : null,
            local: true, updatedAt: this.updatedAt, ...(this.warning ? { warning: this.warning } : {}) };
    }
    async load() {
        let text;
        try {
            const file = await open(this.path, 'r');
            try {
                const info = await file.stat();
                if (!info.isFile() || info.size > MAX_SETTINGS_BYTES) { this.warning = 'proxy-settings-unreadable'; return this.state(); }
                const buffer = Buffer.alloc(info.size);
                let length = 0;
                while (length < buffer.length) {
                    const read = await file.read(buffer, length, buffer.length - length, null);
                    if (!read.bytesRead) break;
                    length += read.bytesRead;
                }
                text = buffer.subarray(0, length).toString('utf8');
            } finally { await file.close().catch(() => { this.warning = 'proxy-settings-unreadable'; }); }
        } catch (error) {
            if (error?.code !== 'ENOENT') this.warning = 'proxy-settings-unreadable';
            return this.state();
        }
        try {
            const value = JSON.parse(text);
            if (!value || typeof value !== 'object' || Array.isArray(value) || value.schemaVersion !== PROXY_SCHEMA_VERSION) throw Error('proxy-settings-invalid');
            if (typeof value.enabled !== 'boolean') throw Error('proxy-settings-invalid');
            if (value.url !== null && value.url !== undefined && parseProxyUrl(value.url)) this.raw = parseProxyUrl(value.url).url;
            this.enabled = value.enabled === true && typeof this.raw === 'string';
            this.updatedAt = typeof value.updatedAt === 'string' && value.updatedAt.length <= 40 ? value.updatedAt : null;
            if (value.enabled === true && typeof this.raw !== 'string') this.warning = 'proxy-settings-unreadable';
        } catch { this.warning = 'proxy-settings-unreadable'; this.enabled = false; this.raw = null; }
        return this.state();
    }
    /** Validate first, then replace the file atomically; a failure leaves the old setting. */
    async update({ enabled, url } = {}) {
        if (typeof enabled !== 'boolean') throw proxyError('proxy-settings-invalid', 'Choose whether the proxy is enabled.');
        const proxy = url === null || url === undefined || url === '' ? null : parseProxyUrl(url);
        if (enabled && !proxy) throw proxyError('proxy-url-invalid', 'Enabling the proxy requires a local proxy address.');
        const next = { schemaVersion: PROXY_SCHEMA_VERSION, enabled, url: proxy ? proxy.url : null, updatedAt: new Date(this.now()).toISOString() };
        const payload = Buffer.from(JSON.stringify(next), 'utf8');
        try {
            await atomicWriteFile(this.path, payload, { mode: 0o600, sync: true });
        } catch {
            this.warning = 'proxy-settings-write-failed';
            throw proxyError('proxy-settings-write-failed', 'The proxy setting could not be saved.');
        }
        this.enabled = enabled; this.raw = proxy ? proxy.url : null; this.updatedAt = next.updatedAt; this.warning = null;
        return this.state();
    }
}

function tunnelAgent(socket) {
    return new class TunnelAgent extends Agent {
        constructor() { super({ keepAlive: false, maxSockets: 1, maxFreeSockets: 0 }); this.tunnel = socket; }
        createConnection() { return this.tunnel; }
        destroy() { try { this.tunnel.destroy(); } catch { /* already closed */ } return super.destroy(); }
    }();
}

/** One CONNECT handshake to the local proxy, then TLS to the target inside it. */
function openTunnel(proxy, target, { signal, timeoutMs = CONNECT_TIMEOUT_MS } = {}) {
    return new Promise((resolveTunnel, rejectTunnel) => {
        let settled = false;
        let request;
        let rawSocket;
        let secureSocket;
        const authority = `${target.hostname}:${target.port || 443}`;
        const destroyPending = keep => {
            if (request && !request.destroyed) request.destroy();
            if (rawSocket && rawSocket !== keep && !rawSocket.destroyed) rawSocket.destroy();
            if (secureSocket && secureSocket !== keep && !secureSocket.destroyed) secureSocket.destroy();
        };
        const cleanup = () => {
            clearTimeout(timer);
            signal?.removeEventListener?.('abort', abort);
        };
        const finish = (error, socket) => {
            if (settled) { socket?.destroy(); return; }
            settled = true;
            cleanup();
            if (error) {
                destroyPending(null);
                rejectTunnel(error);
            } else {
                resolveTunnel(socket);
            }
        };
        const abort = () => finish(proxyError('proxy-connect-cancelled', 'The proxy connection was cancelled.'));
        const timer = setTimeout(() => finish(proxyError('proxy-connect-timeout', 'The proxy did not answer in time.')), timeoutMs);
        if (signal?.aborted) return finish(proxyError('proxy-connect-cancelled', 'The proxy connection was cancelled.'));
        signal?.addEventListener?.('abort', abort, { once: true });
        try {
            request = httpRequest({
                host: proxy.hostname, port: proxy.port, method: 'CONNECT', path: authority,
                headers: { host: authority, 'proxy-connection': 'keep-alive' }, agent: false, timeout: timeoutMs,
            });
        } catch { return finish(proxyError('proxy-connect-failed', 'The proxy connection could not be started.')); }
        request.once('connect', (response, socket, head) => {
            rawSocket = socket;
            if (settled) { socket?.destroy(); return; }
            if (response.statusCode !== 200) {
                socket?.destroy();
                return finish(proxyError('proxy-connect-refused', 'The proxy refused the CONNECT request.'));
            }
            if (head?.length) socket.unshift(head);
            const secure = tlsConnect({ socket, servername: target.hostname, ALPNProtocols: ['http/1.1'] });
            secureSocket = secure;
            // Keep the shared timeout active across the TLS handshake as well.
            secure.once('secureConnect', () => finish(null, secure));
            secure.once('close', () => {
                if (!settled) finish(proxyError('proxy-connect-failed', 'The proxy closed the connection during TLS setup.'));
            });
            secure.once('error', error => {
                secure.destroy();
                finish(proxyError(error?.code === 'CERT_HAS_EXPIRED' || error?.code?.startsWith('ERR_TLS') || error?.code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
                    ? 'proxy-tls-failed' : 'proxy-connect-failed', 'The secure connection through the proxy failed.'));
            });
        });
        request.once('timeout', () => { request.destroy(); finish(proxyError('proxy-connect-timeout', 'The proxy did not answer in time.')); });
        request.once('error', () => { finish(proxyError('proxy-connect-failed', 'The proxy connection failed.')); });
        request.end();
    });
}

const REDIRECT = new Set([301, 302, 303, 307, 308]);
const BODYLESS = new Set([204, 205, 304]);

function headersOf(headers) {
    const result = new Headers();
    for (const [key, value] of Object.entries(headers)) {
        if (value === undefined || value === null) continue;
        if (Array.isArray(value)) for (const item of value) result.append(key, String(item));
        else result.set(key, String(value));
    }
    return result;
}
function plainHeaders(headers) {
    if (!headers) return {};
    if (headers instanceof Headers || typeof headers.entries === 'function') {
        return Object.fromEntries(headers.entries());
    }
    return { ...headers };
}
function fetchFailure(cause, { nonRetryable = false } = {}) {
    const error = new TypeError('fetch failed', { cause });
    if (nonRetryable) error.nonRetryable = true;
    return error;
}

/** Convert a node IncomingMessage into a real Response so downstream checks keep working. */
export async function responseFromNode(res, url, agent = null) {
    const status = res.statusCode ?? 0;
    if (!Number.isInteger(status) || status < 200 || status > 599) {
        agent?.destroy();
        throw fetchFailure(new Error('unexpected response status'));
    }
    if (agent) {
        const release = () => agent.destroy();
        res.once('close', release);
        res.once('error', release);
    }
    const body = BODYLESS.has(status) ? null : Readable.toWeb(res);
    if (body === null && agent) agent.destroy();
    const response = new Response(body, { status, statusText: res.statusMessage ?? '', headers: headersOf(res.headers) });
    Object.defineProperty(response, 'url', { value: url.href, enumerable: true, configurable: true });
    return response;
}

async function once(proxy, url, options, signal) {
    const socket = await openTunnel(proxy, url, { signal });
    const agent = tunnelAgent(socket);
    try {
        const response = await new Promise((resolveResponse, rejectResponse) => {
            const request = httpsRequest({
                protocol: url.protocol, hostname: url.hostname, port: url.port || 443,
                path: url.pathname + url.search, method: options.method ?? 'GET',
                headers: plainHeaders(options.headers), agent, signal,
            });
            request.once('response', response => resolveResponse(response));
            request.once('error', error => rejectResponse(signal?.aborted ? (signal.reason ?? error) : fetchFailure(error)));
            if (options.signal?.aborted) request.destroy(options.signal.reason ?? new Error('aborted'));
            request.end();
        });
        return { response, agent };
    } catch (error) { agent.destroy(); throw error; }
}

/** Minimal fetch-compatible request through the local proxy: https GET/HEAD only. */
export async function proxyRequest(proxy, input, options = {}) {
    const signal = options.signal;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const deadline = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
    let url;
    try { url = input instanceof URL ? new URL(input.href) : new URL(String(input)); } catch { throw fetchFailure(new Error('invalid url'), { nonRetryable: true }); }
    if (url.protocol !== 'https:') throw fetchFailure(new Error('proxy target must be https'), { nonRetryable: true });
    if (!['GET', 'HEAD'].includes(String(options.method ?? 'GET').toUpperCase())) throw fetchFailure(new Error('proxy request method unsupported'), { nonRetryable: true });
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        combined.throwIfAborted();
        const { response, agent } = await once(proxy, url, { ...options, signal: combined }, combined);
        if (!REDIRECT.has(response.statusCode)) return responseFromNode(response, url, agent);
        if (options.redirect === 'manual') return responseFromNode(response, url, agent);
        if (options.redirect === 'error') {
            response.destroy?.();
            agent.destroy();
            throw fetchFailure(new Error('unexpected redirect'), { nonRetryable: true });
        }
        const location = response.headers.location;
        response.destroy?.(); agent.destroy();
        if (typeof location !== 'string' || !location) throw fetchFailure(new Error('unexpected redirect'), { nonRetryable: true });
        let next;
        try { next = new URL(location, url); } catch { throw fetchFailure(new Error('unexpected redirect'), { nonRetryable: true }); }
        if (next.protocol !== 'https:' || next.username || next.password) throw fetchFailure(new Error('unexpected redirect'), { nonRetryable: true });
        url = next;
    }
    throw fetchFailure(new Error('too many redirects'), { nonRetryable: true });
}

/**
 * A fetch replacement used by every doctor-controlled download. It only
 * changes transport; callers keep their own origin, integrity and redirect policy.
 */
export function createProxyFetch({ settings, baseFetch = fetch, transport = proxyRequest } = {}) {
    return async function doctorFetch(input, options = {}) {
        const proxy = settings?.active ?? null;
        if (!proxy) return baseFetch(input, options);
        const url = input instanceof URL ? input : new URL(String(typeof input === 'object' && input?.url ? input.url : input));
        return transport(proxy, url, options);
    };
}

function legResult(startedAt, value) { return { status: 'ok', ms: elapsed(startedAt), ...value }; }
function elapsed(startedAt) { return Math.max(0, Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6)); }

async function runLeg(operation) {
    const startedAt = process.hrtime.bigint();
    try { return legResult(startedAt, await operation()); }
    catch (error) {
        const code = typeof error?.code === 'string' && CODE.test(error.code) ? error.code : 'network';
        return { status: 'failed', ms: elapsed(startedAt), code };
    }
}

/**
 * Compare direct and proxied requests to one fixed public endpoint so a user can
 * tell a network problem from a policy problem. No request body or package data.
 */
export async function testProxyConnectivity({ settings, candidate = undefined, baseFetch = fetch, transport = proxyRequest,
    timeoutMs = TEST_TIMEOUT_MS, signal } = {}) {
    signal?.throwIfAborted();
    const proxy = candidate === undefined ? settings?.active ?? null : candidate;
    const overall = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs * 4)]) : AbortSignal.timeout(timeoutMs * 4);
    const direct = await runLeg(async () => {
        const response = await baseFetch(PROXY_TEST_URL, { signal: AbortSignal.any([overall, AbortSignal.timeout(timeoutMs)]),
            redirect: 'error', credentials: 'omit', headers: { accept: 'application/json' } });
        await response.body?.cancel?.().catch?.(() => {});
        return { statusCode: response.status };
    });
    signal?.throwIfAborted();
    const viaProxy = proxy ? await runLeg(async () => {
        const response = await transport(proxy, new URL(PROXY_TEST_URL), { signal: AbortSignal.any([overall, AbortSignal.timeout(timeoutMs)]),
            redirect: 'error', headers: { accept: 'application/json' }, timeoutMs });
        await response.body?.cancel?.().catch?.(() => {});
        return { statusCode: response.status };
    }) : { status: 'skipped' };
    return { target: PROXY_TEST_URL, proxy: proxy ? proxy.url : null, direct, viaProxy, checkedAt: new Date().toISOString() };
}

export const PROXY_LIMITS = Object.freeze({ maxSettingsBytes: MAX_SETTINGS_BYTES, maxUrlLength: MAX_URL_LENGTH, maxRedirects: MAX_REDIRECTS });
