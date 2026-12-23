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
const MAX_PENDING_ITEMS = 20;
const INSTALL_MODES = new Set(['archive', 'registry-spec']);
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

function normalizePendingRecord(parsed) {
    if (!parsed || typeof parsed !== 'object' || !identifier(parsed.name) || !version(parsed.from) || !version(parsed.to)
        || !INSTALL_MODES.has(parsed.installMode) || !parsed.nextReference || !parsed.previousReference) {
        return null;
    }
    return {
        ...parsed,
        installMode: parsed.installMode === 'registry-spec' ? 'registry-spec' : 'archive',
        rows: rowsOf(parsed.rows),
        structural: parsed.structural === true,
        ...(parsed.kind === 'restore' || parsed.kind === 'rollback' ? { kind: parsed.kind } : {}),
        attempts: Number.isSafeInteger(parsed.attempts) ? Math.max(0, Math.min(parsed.attempts, RESTART_MAX_ATTEMPTS)) : 0,
    };
}

function formatPendingRecord(record) {
    return {
        name: identifier(record.name), from: version(record.from), to: version(record.to),
        installMode: record.installMode === 'registry-spec' ? 'registry-spec' : 'archive',
        enabled: record.enabled !== false, registry: typeof record.registry === 'string' ? record.registry : null,
        rows: rowsOf(record.rows), nextReference: record.nextReference, previousReference: record.previousReference,
        ...(record.structural === true ? { structural: true } : {}),
        ...(record.kind === 'restore' || record.kind === 'rollback' ? { kind: record.kind } : {}),
        ...(record.queueId ? { queueId: record.queueId } : {}),
        ...(record.superseded ? { superseded: record.superseded } : {}),
        ...(Number.isSafeInteger(record.originPid) ? { originPid: record.originPid } : {}),
        attempts: Number.isSafeInteger(record.attempts) ? record.attempts : 0,
        recordedAt: typeof record.recordedAt === 'string' ? record.recordedAt : new Date().toISOString(),
    };
}

export async function readPendingRestarts(root, { strict = false } = {}) {
    try {
        const parsed = await readDocument(pendingRestartPath(root));
        if (parsed?.schema !== RESTART_PENDING_SCHEMA) throw Error('restart-record-unverified');
        if (Array.isArray(parsed.items)) {
            if (parsed.items.length === 0 || parsed.items.length > MAX_PENDING_ITEMS) throw Error('restart-record-unverified');
            const items = [];
            const seen = new Set();
            for (const entry of parsed.items) {
                const normalized = normalizePendingRecord(entry);
                if (!normalized || seen.has(normalized.name)) throw Error('restart-record-unverified');
                seen.add(normalized.name);
                items.push({ schema: RESTART_PENDING_SCHEMA, ...normalized });
            }
            return items;
        }
        const single = normalizePendingRecord(parsed);
        if (!single) throw Error('restart-record-unverified');
        return [single];
    } catch (error) {
        if (strict && error?.code !== 'ENOENT') throw error;
        return [];
    }
}

export async function readPendingRestart(root, { strict = false } = {}) {
    const items = await readPendingRestarts(root, { strict });
    return items[0] ?? null;
}

export async function writePendingRestart(root, record) {
    return writeDocument(pendingRestartPath(root), {
        schema: RESTART_PENDING_SCHEMA,
        ...formatPendingRecord({ ...record, recordedAt: new Date().toISOString() }),
    });
}

export async function writePendingRestarts(root, records) {
    const list = Array.isArray(records) ? records.slice(0, MAX_PENDING_ITEMS) : [];
    if (list.length === 0) {
        await clearPendingRestart(root);
        return [];
    }
    if (list.length === 1) {
        const single = await writeDocument(pendingRestartPath(root), {
            schema: RESTART_PENDING_SCHEMA,
            ...formatPendingRecord(list[0]),
        });
        return [single];
    }
    const items = list.map(formatPendingRecord);
    await writeDocument(pendingRestartPath(root), { schema: RESTART_PENDING_SCHEMA, items });
    return items;
}

export async function appendPendingRestart(root, record) {
    const existing = await readPendingRestarts(root);
    const nextEntry = formatPendingRecord({ ...record, recordedAt: new Date().toISOString() });
    const merged = existing.filter(entry => entry.name !== nextEntry.name);
    merged.push(nextEntry);
    return writePendingRestarts(root, merged.slice(-MAX_PENDING_ITEMS));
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

function ownsInstall(service, bundle, reference, installMode = 'archive') {
    if (installMode === 'registry-spec') {
        return Boolean(bundle?.installed && bundle.update === 'registry' && bundle.name === reference?.name
            && bundle.version === reference.version && bundle.source === `${reference.name}@${reference.version}`);
    }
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
    if (!ownsInstall(service, bundle, record.nextReference, record.installMode) || bundle.enabled !== record.enabled) {
        return { status: 'failed', reason: 'target-identity-mismatch', bytes: false, host: { verified: false, activeRows: 0, totalRows: 0 }, runtime: false };
    }
    let directory = null;
    try { directory = await service.resolvePackage(record.name); } catch { /* reported as unverified bytes */ }
    let bytes = false;
    if (directory) {
        try {
            if (record.installMode === 'registry-spec') {
                const staged = await service.stager.reopen(record.nextReference, { allowIncompatible: true });
                await service.stager.verifyInstalledOriginal(staged, directory);
            } else {
                await service.stager.verifyInstalledArchive(record.nextReference, directory);
            }
            bytes = true;
        } catch { /* kept false */ }
    }
    const host = service.expectedHostState(bundle, rows, rowsOf(record.rows));
    const verified = bytes && host.verified;
    return { status: verified ? 'verified' : 'failed', bytes, host: { verified: host.verified, activeRows: host.activeRows, totalRows: host.totalRows } };
}

/** Restore the previous version after a fresh process rejected the target. */
export async function rollbackRestartTarget(service, record, { signal, requestId } = {}) {
    let staged;
    try {
        staged = await service.stager.reopen(record.previousReference, { allowIncompatible: true });
        if (staged.name !== record.name || staged.version !== record.from) throw new Error('previous-archive-identity');
    } catch { return { application: 'failed', stage: 'prepare', detail: 'previous-archive-unavailable' }; }
    const lookup = async () => (await service.snapshot()).bundles.find(value => value.name === record.name);
    const observed = await lookup();
    const useRegistry = record.installMode === 'registry-spec';
    if (observed?.installed) {
        if (!ownsInstall(service, observed, record.nextReference, record.installMode) || observed.enabled !== record.enabled) {
            return { application: 'unknown', stage: 'prepare', detail: 'external-target-not-restored' };
        }
        // A local-archive structural bundle suppresses base providers; removing it first restores them
        // and races their re-registration, so the previous archive is installed over it.
        if (useRegistry || record.structural !== true) {
            let removed;
            try { removed = await service.manager.removeBundle(record.name); }
            catch (error) { return { application: 'failed', stage: 'remove', detail: String(error?.message ?? error) }; }
            if (removed?.application !== 'applied') return { application: 'failed', stage: 'remove', detail: String(removed?.application ?? 'unknown') };
            if ((await lookup())?.installed) return { application: 'unknown', stage: 'remove', detail: 'external-target-not-restored' };
        }
    }
    if (useRegistry) {
        let installed;
        try {
            installed = await service.manager.installBundle(`${record.name}@${record.from}`, {
                registry: record.registry ?? PUBLIC_REGISTRY,
                enabled: record.enabled !== false,
                saveExact: true,
                expected: { name: record.name, version: record.from },
                requestId: requestId ?? `restart-rollback-${record.name}`,
            });
        } catch (error) { return { application: 'unknown', stage: 'install', detail: String(error?.message ?? error) }; }
        if (installed && ['applied', 'restart-required'].includes(installed.application)) {
            let bytes = false;
            try {
                const after = await lookup();
                if (ownsInstall(service, after, record.previousReference, 'registry-spec')) {
                    await service.stager.verifyInstalledOriginal(staged, await service.resolvePackage(record.name));
                    bytes = true;
                }
            } catch { /* reported below */ }
            return { application: installed.application, stage: 'install', installMode: 'registry-spec', bytesVerified: bytes, signal: signal?.aborted === true };
        }
        // If reinstalling the old npm spec fails (offline or mirror drop) after removal,
        // fall back to the verified staged previous archive rather than leaving the plugin missing.
        if ((installed?.application === 'failed' || installed?.application === 'cancelled') && !(await lookup())?.installed) {
            try {
                const fallback = await service.manager.installBundle(staged.archivePath, {
                    enabled: record.enabled !== false,
                    saveExact: true,
                    expected: { name: record.name, version: record.from },
                    requestId: `${requestId ?? `restart-rollback-${record.name}`}-fallback`,
                });
                if (fallback && ['applied', 'restart-required'].includes(fallback.application)) {
                    let bytes = false;
                    try {
                        await service.stager.verifyInstalledOriginal(staged, await service.resolvePackage(record.name));
                        bytes = true;
                    } catch { /* reported below */ }
                    return { application: fallback.application, stage: 'install', installMode: 'archive', source: 'local-archive-restore', bytesVerified: bytes, signal: signal?.aborted === true };
                }
            } catch { /* fall through and report the original failure */ }
        }
        return { application: installed?.application === 'failed' ? 'failed' : 'unknown', stage: 'install', detail: String(installed?.application ?? 'missing') };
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
    return { application: installed.application, stage: 'install', installMode: 'archive', bytesVerified: bytes, signal: signal?.aborted === true };
}

async function settleOnePendingRestart(service, record, { signal, saveAttempt, priorResult }) {
    if (record.attempts >= RESTART_MAX_ATTEMPTS) {
        const prior = priorResult && priorResult.name === record.name ? priorResult : null;
        return {
            keep: null,
            result: {
                name: record.name,
                from: record.from,
                to: record.to,
                outcome: 'unknown',
                reason: 'attempt-limit',
                target: null,
                rollback: null,
                ...(prior ? {
                    previousReason: prior.reason ?? null,
                    previousTarget: prior.target ?? null,
                    previousRollback: prior.rollback ?? null,
                } : {}),
                ...(record.queueId ? { queueId: record.queueId } : {}),
            },
        };
    }
    signal?.throwIfAborted();
    const attempt = { ...record, attempts: record.queueId ? RESTART_MAX_ATTEMPTS : record.attempts + 1 };
    await saveAttempt(attempt);
    let target;
    try { target = await verifyRestartTarget(service, attempt, { signal }); }
    catch (error) { target = { status: 'failed', reason: String(error?.message ?? error).slice(0, 200), bytes: false, host: { verified: false }, runtime: false }; }
    if (target.status === 'verified') {
        const settledArchive = attempt.installMode === 'archive' ? attempt.nextReference : null;
        if (record.kind === 'restore' || record.kind === 'rollback') {
            await service.identities?.settle?.(attempt.name, settledArchive, null, null);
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
                            installMode: attempt.installMode,
                            structural: attempt.structural === true,
                            registry: attempt.registry ?? PUBLIC_REGISTRY,
                            previous: attempt.previousReference,
                            expectedFingerprint: service.fingerprint(bundle),
                            updatedAt: new Date(typeof service.now === 'function' ? service.now() : Date.now()).toISOString(),
                        };
                    }
                } catch { /* rollback retention is best-effort after verified handoff */ }
            }
            if (rollback) await service.identities?.settle?.(attempt.name, settledArchive, null, rollback);
            else await service.identities?.settle?.(attempt.name, settledArchive, null);
        }
        return {
            keep: null,
            result: {
                name: attempt.name, from: attempt.from, to: attempt.to, outcome: 'applied', reason: null, target, rollback: null,
                ...(record.queueId ? { queueId: record.queueId } : {}),
            },
        };
    }
    signal?.throwIfAborted();
    // A pending restore/rollback that still does not verify after restart must stay unknown
    // rather than reinstalling the rejected version the user explicitly asked to leave.
    if (record.kind === 'restore' || record.kind === 'rollback') {
        return {
            keep: null,
            result: {
                name: attempt.name,
                from: attempt.from,
                to: attempt.to,
                outcome: 'unknown',
                reason: target.reason ?? null,
                target,
                rollback: { application: 'unknown', detail: 'restore-target-unverified' },
                ...(record.queueId ? { queueId: record.queueId } : {}),
            },
        };
    }
    // A queued compaction may have lost its target to a separate official operation.
    // Never reinstall over that decision or retry a rollback after an interrupted attempt.
    const rollback = record.queueId && !target.bytes
        ? { application: 'unknown', detail: 'external-target-not-restored' }
        : await rollbackRestartTarget(service, attempt, { signal, requestId: `restart-rollback-${attempt.name}-${attempt.attempts}` });
    const settled = rollback.bytesVerified === true ? (rollback.application === 'applied' ? 'applied' : 'restart-required') : 'unknown';
    if (settled === 'applied') {
        const restoredArchive = rollback.installMode === 'archive' ? attempt.previousReference : null;
        await service.identities?.settle?.(attempt.name, restoredArchive, null);
    }
    const result = {
        name: attempt.name,
        from: attempt.from,
        to: attempt.to,
        outcome: settled === 'applied' ? 'rolled-back' : 'unknown',
        reason: target.reason ?? null,
        target,
        rollback,
        ...(record.queueId ? { queueId: record.queueId } : {}),
    };
    const keep = !record.queueId && settled !== 'applied' && attempt.attempts < RESTART_MAX_ATTEMPTS
        ? { ...attempt, attempts: RESTART_MAX_ATTEMPTS }
        : null;
    return { keep, result };
}

/**
 * Run at start-up: finish or roll back pending handoffs, and keep one bounded result for
 * the panel. Unknown states are retained as unknown instead of being presented as success.
 */
export async function resumePendingRestart(service, existing = null, beforeClear = null, signal) {
    const records = existing ? [existing] : await readPendingRestarts(service.restartRoot);
    if (!records.length) return null;
    const isRunnable = record => !((record.queueId && !beforeClear) || (record.originPid && !desktopProcessGone(record.originPid)));
    if (records.length === 1) {
        const record = records[0];
        if (!isRunnable(record)) return null;
        const prior = await readRestartResult(service.restartRoot);
        const { keep, result } = await settleOnePendingRestart(service, record, {
            signal,
            priorResult: prior,
            saveAttempt: attempt => writePendingRestart(service.restartRoot, attempt),
        });
        if (keep) await writePendingRestart(service.restartRoot, keep);
        await writeRestartResult(service.restartRoot, result);
        await beforeClear?.(result);
        if (!keep) await clearPendingRestart(service.restartRoot);
        service.restartEvidence = result;
        return result;
    }
    const runnable = records.filter(isRunnable);
    if (!runnable.length) return null;
    const prior = await readRestartResult(service.restartRoot);
    const priorByName = new Map(Array.isArray(prior?.items) ? prior.items.map(item => [item.name, item]) : prior?.name ? [[prior.name, prior]] : []);
    let remaining = [...records];
    const results = [];
    for (const record of runnable) {
        signal?.throwIfAborted();
        const { keep, result } = await settleOnePendingRestart(service, record, {
            signal,
            priorResult: priorByName.get(record.name) ?? null,
            saveAttempt: async attempt => {
                remaining = remaining.map(entry => entry.name === record.name ? attempt : entry);
                await writePendingRestarts(service.restartRoot, remaining);
            },
        });
        remaining = keep
            ? remaining.map(entry => entry.name === record.name ? keep : entry)
            : remaining.filter(entry => entry.name !== record.name);
        await writePendingRestarts(service.restartRoot, remaining);
        results.push(result);
    }
    const outcome = results.some(item => item.outcome === 'unknown') ? 'unknown'
        : results.some(item => item.outcome === 'rolled-back') ? 'rolled-back' : 'applied';
    const lead = results.find(item => item.outcome === outcome) ?? results[0];
    const summary = { ...lead, outcome, items: results };
    await writeRestartResult(service.restartRoot, summary);
    await beforeClear?.(summary);
    service.restartEvidence = summary;
    return summary;
}
