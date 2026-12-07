import { randomUUID } from 'node:crypto';
import { link, mkdir, open, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { boundedFile } from './file-read.js';
import { assertRealPath, atomicWriteFile, sameResolvedPath } from './fs-safe.js';
import { canInspectIsolatedPair } from './dependency-generation-policy.js';
import { validateUnionReference } from './union-staging.js';
import { desktopProcessGone, desktopRuntimeExited, distinctDesktopRuntimes, sameDesktopRuntime, validDesktopRuntime } from './desktop-process.js';

export { desktopProcessGone as unionRestartProcessGone } from './desktop-process.js';

export const UNION_RESTART_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_BYTES = 1024 * 1024;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA = /^[a-f0-9]{64}$/;
const RUNTIME_VERSION = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?(?:\+[a-zA-Z0-9.-]+)?$/;
const REASON = /^[a-z][a-z0-9-]{0,95}$/;
const OUTCOMES = new Set(['applied', 'failed', 'unknown', 'cancelled', 'restart-required', 'rolled-back']);
const VERIFIED_OUTCOMES = new Set(['applied', 'failed', 'unknown', 'rolled-back']);
const fail = code => { throw Object.assign(new Error(code), { code }); };
const requireFact = (ok, code = 'union-restart-record-invalid') => { if (!ok) fail(code); };
const pid = value => Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
const timestamp = value => Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
const fields = (value, required, optional = []) => value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype && required.every(key => Object.hasOwn(value, key))
    && Object.keys(value).every(key => required.includes(key) || optional.includes(key));

/** Windows packaged Desktop's rc.5 launch contract. Not the CLI, a browser tab, or a development Host. */
export function desktopUnionRestartRuntime(profile, host = process) {
    if (host.platform !== 'win32' || !host.versions?.electron || !host.connected || typeof host.send !== 'function'
        || profile?.name !== 'desktop' || !Array.isArray(host.argv)
        || ![host.execPath, host.argv[1], host.argv[2], host.argv[3], profile.home, profile.dir, profile.installAnchor]
            .every(value => typeof value === 'string' && isAbsolute(value))) return null;
    const appRuntime = join(dirname(host.execPath), 'resources', 'app.asar', 'dsh');
    const modules = join(appRuntime, 'node_modules', '@deepseek-ai');
    if (!sameResolvedPath(host.argv[1], join(modules, 'dsh-desktop-host', 'lib', 'index.js'))
        || !sameResolvedPath(host.argv[2], appRuntime) || !sameResolvedPath(host.argv[3], profile.dir)
        || !sameResolvedPath(profile.installAnchor, join(modules, 'dsh', 'package.json'))
        || !sameResolvedPath(profile.dir, join(profile.home, 'profiles', 'desktop'))) return null;
    const value = { hostPid: host.pid, desktopPid: host.ppid };
    return validDesktopRuntime(value) ? value : null;
}

function view(record) {
    if (!record) return null;
    const displayTime = value => new Date(value).toISOString();
    return {
        id: record.id, phase: record.phase, name: record.plan.name, from: record.plan.from, to: record.plan.to,
        queuedAt: displayTime(record.queuedAt), expiresAt: displayTime(record.queuedAt + UNION_RESTART_MAX_AGE_MS),
        ...(record.startedAt === undefined ? {} : { startedAt: displayTime(record.startedAt) }),
        ...(record.finishedAt === undefined ? {} : { finishedAt: displayTime(record.finishedAt) }),
        ...(record.outcome ? { outcome: record.outcome } : {}), ...(record.reason ? { reason: record.reason } : {}),
    };
}

function validateCompactedPlan(plan, validateReference) {
    const code = 'union-restart-plan-invalid';
    requireFact(fields(plan, ['name', 'from', 'to', 'enabled', 'nextReference', 'previousReference', 'baseline', 'fingerprint', 'contractDigest', 'runtimeVersion'])
        && canInspectIsolatedPair(plan.name, plan.from, plan.to) && typeof plan.enabled === 'boolean'
        && SHA.test(plan.fingerprint ?? '') && SHA.test(plan.contractDigest ?? '')
        && typeof plan.runtimeVersion === 'string' && plan.runtimeVersion.length <= 64 && RUNTIME_VERSION.test(plan.runtimeVersion), code);
    const { baseline, nextReference, previousReference } = plan;
    requireFact(fields(baseline, ['kind', 'reference', 'dependencyEvidence']) && baseline.kind === 'union'
        && fields(baseline.dependencyEvidence, ['digest', 'layoutDigest'])
        && SHA.test(baseline.dependencyEvidence.digest ?? '') && SHA.test(baseline.dependencyEvidence.layoutDigest ?? ''), code);
    const refs = [baseline.reference, nextReference, previousReference];
    for (const [index, ref] of refs.entries()) {
        requireFact(fields(ref, ['name', 'version', 'origin', 'originalRegistry', 'installMode', 'archiveKey', 'sha256', 'originalSha256', 'integrity', 'manifest', 'rows', 'overrides', 'runtimeGeneration'])
            && ref.name === plan.name && ref.version === (index === 1 ? plan.to : plan.from)
            && validateReference(ref) !== false, code);
    }
    const [current, next, previous] = refs.map(ref => ref.runtimeGeneration);
    const sameRoot = value => value.rootOriginalVersion === current.rootOriginalVersion && value.rootOriginalSha256 === current.rootOriginalSha256;
    const retains = (record, ref) => record?.generation === ref.runtimeGeneration.generation && record.version === ref.version
        && record.originalSha256 === ref.originalSha256 && record.dependencyDigest === ref.runtimeGeneration.dependencyEvidence.digest
        && record.layoutDigest === ref.runtimeGeneration.dependencyEvidence.layoutDigest;
    requireFact(new Set(refs.map(ref => ref.archiveKey)).size === refs.length
        && new Set([current.generation, next.generation, previous.generation]).size === refs.length
        && baseline.reference.originalSha256 === previousReference.originalSha256
        && next.routePolicy === 2 && previous.routePolicy === 2 && sameRoot(next) && sameRoot(previous)
        && next.contractDigest === plan.contractDigest
        && current.dependencyEvidence.digest === baseline.dependencyEvidence.digest
        && current.dependencyEvidence.layoutDigest === baseline.dependencyEvidence.layoutDigest
        && previous.dependencyEvidence.digest === baseline.dependencyEvidence.digest
        && previous.dependencyEvidence.layoutDigest === baseline.dependencyEvidence.layoutDigest
        && next.retained.length === 1 && retains(next.retained[0], baseline.reference)
        && previous.retained.length === 2 && retains(previous.retained.find(record => record.generation === current.generation), baseline.reference)
        && retains(previous.retained.find(record => record.generation === next.generation), nextReference), code);
}

/** One app-owned durable request. No shell, install, process termination or profile writes. */
export class UnionRestartQueue {
    constructor(root, { runtime = null, validatePlan = null, validateReference = validateUnionReference,
        isGone = desktopProcessGone, now = Date.now } = {}) {
        requireFact(runtime === null || validDesktopRuntime(runtime), 'union-restart-runtime-invalid');
        Object.assign(this, { root: resolve(root), runtime: runtime && Object.freeze({ ...runtime }), validatePlan, validateReference, isGone, now });
        this.file = join(this.root, 'request.json');
        this.lockFile = join(this.root, 'request.lock');
    }
    _time() {
        const value = this.now();
        requireFact(timestamp(value) && value + UNION_RESTART_MAX_AGE_MS <= 8_640_000_000_000_000, 'union-restart-clock-invalid');
        return value;
    }
    _readPlan(plan) {
        validateCompactedPlan(plan, this.validateReference);
        requireFact(!this.validatePlan || this.validatePlan(plan) !== false, 'union-restart-plan-invalid');
    }
    _validate(record) {
        requireFact(fields(record, ['schemaVersion', 'id', 'phase', 'origin', 'queuedAt', 'plan'], ['executor', 'startedAt', 'finishedAt', 'outcome', 'reason'])
            && record.schemaVersion === 1 && typeof record.id === 'string' && UUID.test(record.id)
            && validDesktopRuntime(record.origin) && timestamp(record.queuedAt) && timestamp(record.queuedAt + UNION_RESTART_MAX_AGE_MS));
        const started = validDesktopRuntime(record.executor) && distinctDesktopRuntimes(record.executor, record.origin)
            && timestamp(record.startedAt) && record.startedAt >= record.queuedAt && record.startedAt < record.queuedAt + UNION_RESTART_MAX_AGE_MS;
        const unstarted = !Object.hasOwn(record, 'executor') && !Object.hasOwn(record, 'startedAt');
        const unfinished = !['finishedAt', 'outcome', 'reason'].some(key => Object.hasOwn(record, key));
        requireFact(record.phase === 'queued' && unstarted && unfinished || record.phase === 'running' && started && unfinished
            || record.phase === 'finished' && timestamp(record.finishedAt) && record.finishedAt >= (record.startedAt ?? record.queuedAt)
                && OUTCOMES.has(record.outcome) && (started || unstarted && record.outcome === 'cancelled')
                && (!Object.hasOwn(record, 'reason') || typeof record.reason === 'string' && REASON.test(record.reason)));
        this._readPlan(record.plan);
        return record;
    }
    async _checkedRoot(create = false) {
        if (create) {
            await assertRealPath(dirname(this.root), { kind: 'directory', code: 'union-restart-store-untrusted' });
            try { await mkdir(this.root, { mode: 0o700 }); }
            catch (error) { if (error?.code !== 'EEXIST') throw error; }
        }
        await assertRealPath(this.root, { kind: 'directory', code: 'union-restart-store-untrusted' });
    }
    async read() {
        try { await this._checkedRoot(); }
        catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
        try { await assertRealPath(this.file, { kind: 'file', maxBytes: MAX_BYTES, code: 'union-restart-store-untrusted' }); }
        catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
        try { return this._validate(JSON.parse((await boundedFile(this.file, MAX_BYTES)).toString('utf8'))); }
        catch { fail('union-restart-record-invalid'); }
    }
    _expired(record, now = this._time()) { return now >= record.queuedAt + UNION_RESTART_MAX_AGE_MS; }
    _finished(record, outcome, reason, at = this._time()) {
        return { ...record, phase: 'finished', finishedAt: Math.max(at, record.startedAt ?? record.queuedAt), outcome, ...(reason ? { reason } : {}) };
    }
    async status() {
        const record = await this.read();
        if (record?.phase === 'queued' && this._expired(record)) return view(this._finished(record, 'cancelled', 'union-restart-expired'));
        if (record?.phase === 'running' && this.isGone(record.executor.hostPid) === true) return view(this._finished(record, 'unknown', 'union-restart-interrupted'));
        return view(record);
    }
    async _publish(record) {
        this._validate(record);
        const payload = JSON.stringify(record);
        requireFact(Buffer.byteLength(payload) <= MAX_BYTES, 'union-restart-record-too-large');
        await this._checkedRoot();
        await atomicWriteFile(this.file, payload, { mode: 0o600, sync: true });
        return record;
    }
    async _withLock(operation) {
        await this._checkedRoot(true);
        const owner = { pid: process.pid, nonce: randomUUID() };
        const candidate = join(this.root, `lock-${owner.nonce}.json`);
        await atomicWriteFile(candidate, JSON.stringify(owner));
        let acquired = false;
        try {
            const { info: pinned } = await assertRealPath(candidate, { kind: 'file', maxBytes: 128, code: 'union-restart-lock-untrusted' });
            for (let attempt = 0; attempt < 16; attempt++) {
                try { await link(candidate, this.lockFile); acquired = true; break; }
                catch (error) {
                    if (error?.code !== 'EEXIST' && error?.code !== 'EPERM') throw error;
                    await this._recoverLock();
                    if (attempt < 15) await delay(Math.min(8 + attempt * 4, 40));
                }
            }
            if (!acquired) fail('union-restart-store-busy');
            try { return await operation(); }
            finally {
                const { info: named } = await assertRealPath(this.lockFile, { kind: 'file', maxBytes: 128, code: 'union-restart-lock-untrusted' });
                requireFact(pinned.dev === named.dev && pinned.ino === named.ino, 'union-restart-lock-changed');
                await unlink(this.lockFile);
            }
        } finally { await unlink(candidate).catch(() => {}); }
    }
    async _recoverLock() {
        const owner = async () => {
            try { return JSON.parse((await boundedFile(this.lockFile, 128)).toString('utf8')); }
            catch { return null; }
        };
        const observed = await owner();
        if (!fields(observed, ['pid', 'nonce']) || !pid(observed.pid) || !UUID.test(observed.nonce)
            || !desktopProcessGone(observed.pid)) return;
        // A contender that read the same dead owner can't unlink a newly acquired lock.
        // If recovery itself is interrupted, fail closed rather than steal that claim.
        const path = join(this.root, `recover-${observed.nonce}.lock`);
        let claim;
        try { claim = await open(path, 'wx', 0o600); }
        catch (error) { if (['EEXIST', 'EPERM'].includes(error?.code)) return; throw error; }
        try {
            const current = await owner();
            if (current?.pid === observed.pid && current.nonce === observed.nonce && desktopProcessGone(observed.pid)) await unlink(this.lockFile);
        } finally { try { await claim.close(); } finally { await unlink(path); } }
    }
    async enqueue(plan) {
        requireFact(this.runtime, 'union-restart-unavailable');
        plan = structuredClone(plan);
        this._readPlan(plan);
        return this._withLock(async () => {
            const record = await this.read();
            const now = this._time();
            if (record && !(record.phase === 'finished' && !['unknown', 'restart-required'].includes(record.outcome)
                || record.phase === 'queued' && this._expired(record, now))) fail('union-restart-pending');
            return view(await this._publish({ schemaVersion: 1, id: randomUUID(), phase: 'queued', origin: this.runtime, queuedAt: now, plan }));
        });
    }
    async cancel(id) {
        requireFact(this.runtime, 'union-restart-unavailable');
        return this._withLock(async () => {
            const record = await this.read();
            requireFact(record?.id === id && record.phase === 'queued', 'union-restart-not-queued');
            return view(await this._publish(this._finished(record, 'cancelled', this._expired(record) ? 'union-restart-expired' : 'union-restart-cancelled')));
        });
    }
    async claim() {
        if (!this.runtime || !await this.read()) return null;
        return this._withLock(async () => {
            const record = await this.read();
            if (record?.phase === 'running' && this.isGone(record.executor.hostPid) === true) {
                await this._publish(this._finished(record, 'unknown', 'union-restart-interrupted'));
                return null;
            }
            if (record?.phase !== 'queued') return null;
            const now = this._time();
            if (this._expired(record, now)) {
                await this._publish(this._finished(record, 'cancelled', 'union-restart-expired', now));
                return null;
            }
            if (now < record.queuedAt || !desktopRuntimeExited(record.origin, this.runtime, this.isGone)) return null;
            return this._publish({ ...record, phase: 'running', executor: this.runtime, startedAt: now });
        });
    }
    _mayVerifyHandoff(record) {
        return Boolean(this.runtime && record?.executor
            && (record.phase === 'running' || record.phase === 'finished' && record.outcome === 'restart-required')
            && desktopRuntimeExited(record.executor, this.runtime, this.isGone));
    }
    /** Read-only process guard. The caller must independently verify the matching handoff marker. */
    async canVerifyHandoff(id) {
        const record = await this.read();
        return record?.id === id && this._mayVerifyHandoff(record);
    }
    async finish(id, { outcome, reason, verifiedHandoff = false } = {}) {
        requireFact(this.runtime && OUTCOMES.has(outcome), 'union-restart-outcome-invalid');
        return this._withLock(async () => {
            const record = await this.read();
            const executing = record?.phase === 'running' && sameDesktopRuntime(record.executor, this.runtime);
            const settling = VERIFIED_OUTCOMES.has(outcome) && this._mayVerifyHandoff(record)
                && (record.phase === 'finished' || verifiedHandoff === true);
            requireFact(record?.id === id && (executing || settling), 'union-restart-not-running');
            const { reason: _oldReason, ...withoutReason } = record;
            return view(await this._publish(this._finished(withoutReason, outcome, typeof reason === 'string' && REASON.test(reason) ? reason : null)));
        });
    }
}
