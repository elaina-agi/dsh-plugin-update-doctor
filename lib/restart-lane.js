import { randomUUID } from 'node:crypto';
import { lstat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { PUBLIC_REGISTRY, archiveKey } from './source.js';
import { boundedFile } from './file-read.js';
import { atomicWriteFile } from './fs-safe.js';
import { desktopProcessGone } from './desktop-process.js';

/**
 * Restart handoff: the running Host sometimes refuses to unplug a plugin in-process
 * (`restart-required` with `changed: true`). The update can still be completed, but only
 * across a fresh process: the target is written to disk now, verified at the next start,
 * and rolled back to the staged previous archive when that verification fails.
 *
 * The pending record is bounded, sanitized evidence. It never carries paths, registry
 * credentials or command output, and a corrupt or unknown record is ignored rather than
 * acted on.
 */
export const RESTART_PENDING_SCHEMA = 1;
export const RESTART_MAX_ATTEMPTS = 2;
const PENDING_FILE = 'restart-pending.json';
const RESULT_FILE = 'restart-result.json';
const MAX_RESTART_DOC_BYTES = 2 * 1024 * 1024;

const identifier = value => typeof value === 'string' && /^(?:@[a-z0-9._~-]+\/)?[a-z0-9][a-z0-9._~-]{0,213}$/i.test(value) ? value : null;
const version = value => typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value) ? value : null;
const rowsOf = value => Array.isArray(value)
    ? value.filter(row => row && typeof row.id === 'string' && typeof row.name === 'string').slice(0, 64).map(row => ({ id: row.id, name: row.name }))
    : [];

export const pendingRestartPath = root => join(root, PENDING_FILE);
export const restartResultPath = root => join(root, RESULT_FILE);

const writeDocument = async (path, document) => {
    await atomicWriteFile(path, JSON.stringify(document) + '\n', { mode: 0o600, sync: true });
    return document;
};

const readDocument = async path => {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_RESTART_DOC_BYTES) return null;
    return JSON.parse((await boundedFile(path, MAX_RESTART_DOC_BYTES)).toString('utf8'));
};

export async function readPendingRestart(root, { strict = false } = {}) {
    try {
        const parsed = await readDocument(pendingRestartPath(root));
        if (parsed?.schema !== RESTART_PENDING_SCHEMA || !identifier(parsed.name) || !version(parsed.from) || !version(parsed.to)
            || parsed.installMode !== 'archive' || !parsed.nextReference || !parsed.previousReference) {
            throw Error('restart-record-unverified');
        }
        return {
            ...parsed,
            rows: rowsOf(parsed.rows),
            structural: parsed.structural === true,
            ...(parsed.kind === 'restore' || parsed.kind === 'rollback' ? { kind: parsed.kind } : {}),
            attempts: Number.isSafeInteger(parsed.attempts) ? Math.max(0, Math.min(parsed.attempts, RESTART_MAX_ATTEMPTS)) : 0,
        };
    } catch (error) {
        if (strict && error?.code !== 'ENOENT') throw error;
        return null;
    }
}

export async function writePendingRestart(root, record) {
    return writeDocument(pendingRestartPath(root), {
        schema: RESTART_PENDING_SCHEMA,
        name: identifier(record.name), from: version(record.from), to: version(record.to),
        installMode: 'archive',
        enabled: record.enabled !== false, registry: typeof record.registry === 'string' ? record.registry : null,
        rows: rowsOf(record.rows), nextReference: record.nextReference, previousReference: record.previousReference,
        ...(record.structural === true ? { structural: true } : {}),
        ...(record.kind === 'restore' || record.kind === 'rollback' ? { kind: record.kind } : {}),
        ...(record.queueId ? { queueId: record.queueId } : {}),
        ...(record.superseded ? { superseded: record.superseded } : {}),
        ...(Number.isSafeInteger(record.originPid) ? { originPid: record.originPid } : {}),
        attempts: Number.isSafeInteger(record.attempts) ? record.attempts : 0, recordedAt: new Date().toISOString(),
    });
}

export async function clearPendingRestart(root) {
    await rm(pendingRestartPath(root), { force: true });
}

export async function writeRestartResult(root, result) {
    return writeDocument(restartResultPath(root), { schema: RESTART_PENDING_SCHEMA, ...result, at: new Date().toISOString() });
}

export async function readRestartResult(root) {
    try {
        const parsed = await readDocument(restartResultPath(root));
        return parsed?.schema === RESTART_PENDING_SCHEMA ? parsed : null;
    } catch { return null; }
}

function ownsStagedInstall(service, bundle, reference) {
    const root = service.stager?.root;
    if (!root) return false;
    return Boolean(bundle?.installed && bundle.update !== 'registry' && bundle.name === reference?.name
        && bundle.version === reference.version && archiveKey(root, bundle.source) === reference.archiveKey);
}

/** Compare the installed target with the staged archive, expected Host rows and running namespace. */
export async function verifyRestartTarget(service, record, { signal } = {}) {
    const { bundles, rows } = await service.snapshot();
    const bundle = bundles.find(value => value.name === record.name);
    if (!bundle?.installed) return { status: 'failed', reason: 'target-not-installed', bytes: false, host: { verified: false, activeRows: 0, totalRows: 0 }, runtime: false };
    if (bundle.version !== record.to) return { status: 'failed', reason: 'target-version-mismatch', installedVersion: bundle.version, bytes: false, host: { verified: false, activeRows: 0, totalRows: 0 }, runtime: false };
    if (!ownsStagedInstall(service, bundle, record.nextReference) || bundle.enabled !== record.enabled) {
        return { status: 'failed', reason: 'target-identity-mismatch', bytes: false, host: { verified: false, activeRows: 0, totalRows: 0 }, runtime: false };
    }
    let directory = null;
    try { directory = await service.resolvePackage(record.name); } catch { /* reported as unverified bytes */ }
    let bytes = false;
    if (directory) {
        try { await service.stager.verifyInstalledArchive(record.nextReference, directory); bytes = true; }
        catch { /* kept false */ }
    }
    const host = service.expectedHostState(bundle, rows, rowsOf(record.rows));
    const verified = bytes && host.verified;
    return { status: verified ? 'verified' : 'failed', bytes, host: { verified: host.verified, activeRows: host.activeRows, totalRows: host.totalRows } };
}

/** Restore the staged previous archive after a fresh process rejected the target. */
export async function rollbackRestartTarget(service, record, { signal, requestId } = {}) {
    let staged;
    try {
        staged = await service.stager.reopen(record.previousReference);
        if (staged.name !== record.name || staged.version !== record.from) throw new Error('previous-archive-identity');
    } catch { return { application: 'failed', stage: 'prepare', detail: 'previous-archive-unavailable' }; }
    const lookup = async () => (await service.snapshot()).bundles.find(value => value.name === record.name);
    const observed = await lookup();
    if (observed?.installed) {
        if (!ownsStagedInstall(service, observed, record.nextReference, record.installMode) || observed.enabled !== record.enabled) {
            return { application: 'unknown', stage: 'prepare', detail: 'external-target-not-restored' };
        }
        // A structural bundle suppresses base providers; removing it first restores them
        // and races their re-registration, so the previous archive is installed over it.
        if (record.structural !== true) {
            let removed;
            try { removed = await service.manager.removeBundle(record.name); }
            catch (error) { return { application: 'failed', stage: 'remove', detail: String(error?.message ?? error) }; }
            if (removed?.application !== 'applied') return { application: 'failed', stage: 'remove', detail: String(removed?.application ?? 'unknown') };
            if ((await lookup())?.installed) return { application: 'unknown', stage: 'remove', detail: 'external-target-not-restored' };
        }
    }
    let installed;
    try {
        installed = await service.manager.installBundle(staged.archivePath, {
            enabled: record.enabled !== false,
            saveExact: true,
            expected: { name: record.name, version: record.from },
            requestId: requestId ?? `restart-rollback-${record.name}`,
        });
    } catch (error) { return { application: 'unknown', stage: 'install', detail: String(error?.message ?? error) }; }
    if (!installed || !['applied', 'restart-required'].includes(installed.application)) {
        return { application: installed?.application === 'failed' ? 'failed' : 'unknown', stage: 'install', detail: String(installed?.application ?? 'missing') };
    }
    let bytes = false;
    try { await service.stager.verifyInstalledArchive(record.previousReference, await service.resolvePackage(record.name)); bytes = true; }
    catch { /* reported below */ }
    return { application: installed.application, stage: 'install', bytesVerified: bytes, signal: signal?.aborted === true };
}

/**
 * Run at start-up: finish or roll back a pending handoff, and keep one bounded result for
 * the panel. Unknown states are retained as unknown instead of being presented as success.
 */
export async function resumePendingRestart(service, existing = null, beforeClear = null, signal) {
    const record = existing ?? await readPendingRestart(service.restartRoot);
    if (!record || (record.queueId && !beforeClear) || (record.originPid && !desktopProcessGone(record.originPid))) return null;
    const publish = async (result, clear = true) => {
        if (record.queueId) result.queueId = record.queueId;
        await writeRestartResult(service.restartRoot, result);
        await beforeClear?.(result);
        if (clear) await clearPendingRestart(service.restartRoot);
        service.restartEvidence = result;
        return result;
    };
    if (record.attempts >= RESTART_MAX_ATTEMPTS) {
        const prior = await readRestartResult(service.restartRoot);
        const result = {
            name: record.name,
            from: record.from,
            to: record.to,
            outcome: 'unknown',
            reason: 'attempt-limit',
            target: null,
            rollback: null,
            ...(prior && prior.name === record.name ? {
                previousReason: prior.reason ?? null,
                previousTarget: prior.target ?? null,
                previousRollback: prior.rollback ?? null,
            } : {}),
        };
        return publish(result);
    }
    signal?.throwIfAborted();
    const attempt = { ...record, attempts: record.queueId ? RESTART_MAX_ATTEMPTS : record.attempts + 1 };
    await writePendingRestart(service.restartRoot, attempt);
    let target;
    try { target = await verifyRestartTarget(service, attempt, { signal }); }
    catch (error) { target = { status: 'failed', reason: String(error?.message ?? error).slice(0, 200), bytes: false, host: { verified: false }, runtime: false }; }
    if (target.status === 'verified') {
        if (record.kind === 'restore' || record.kind === 'rollback') {
            await service.identities?.settle?.(attempt.name, attempt.nextReference, null, null);
        } else {
            let rollback;
            if (typeof service.fingerprint === 'function' && attempt.from !== attempt.to && attempt.previousReference) {
                try {
                    const bundle = (await service.snapshot()).bundles.find(value => value.name === attempt.name);
                    if (bundle?.installed) {
                        rollback = {
                            id: randomUUID(),
                            batchId: 'restart-handoff',
                            name: attempt.name,
                            from: attempt.from,
                            to: attempt.to,
                            enabled: attempt.enabled !== false,
                            installMode: 'archive',
                            structural: attempt.structural === true,
                            registry: attempt.registry ?? PUBLIC_REGISTRY,
                            previous: attempt.previousReference,
                            expectedFingerprint: service.fingerprint(bundle),
                            updatedAt: new Date(typeof service.now === 'function' ? service.now() : Date.now()).toISOString(),
                        };
                    }
                } catch { /* rollback retention is best-effort after verified handoff */ }
            }
            if (rollback) await service.identities?.settle?.(attempt.name, attempt.nextReference, null, rollback);
            else await service.identities?.settle?.(attempt.name, attempt.nextReference, null);
        }
        return publish({ name: attempt.name, from: attempt.from, to: attempt.to, outcome: 'applied', reason: null, target, rollback: null });
    }
    signal?.throwIfAborted();
    // A pending restore/rollback that still does not verify after restart must stay unknown
    // rather than reinstalling the rejected version the user explicitly asked to leave.
    if (record.kind === 'restore' || record.kind === 'rollback') {
        return publish({
            name: attempt.name,
            from: attempt.from,
            to: attempt.to,
            outcome: 'unknown',
            reason: target.reason ?? null,
            target,
            rollback: { application: 'unknown', detail: 'restore-target-unverified' },
        });
    }
    // A queued compaction may have lost its target to a separate official operation.
    // Never reinstall over that decision or retry a rollback after an interrupted attempt.
    const rollback = record.queueId && !target.bytes
        ? { application: 'unknown', detail: 'external-target-not-restored' }
        : await rollbackRestartTarget(service, attempt, { signal, requestId: `restart-rollback-${attempt.attempts}` });
    const settled = rollback.bytesVerified === true ? (rollback.application === 'applied' ? 'applied' : 'restart-required') : 'unknown';
    if (settled === 'applied') {
        await service.identities?.settle?.(attempt.name, attempt.previousReference, null);
    }
    const result = {
        name: attempt.name,
        from: attempt.from,
        to: attempt.to,
        outcome: settled === 'applied' ? 'rolled-back' : 'unknown',
        reason: target.reason ?? null,
        target,
        rollback,
    };
    if (!record.queueId && settled !== 'applied' && attempt.attempts < RESTART_MAX_ATTEMPTS) {
        await writePendingRestart(service.restartRoot, { ...attempt, attempts: RESTART_MAX_ATTEMPTS });
        return publish(result, false);
    }
    return publish(result);
}
