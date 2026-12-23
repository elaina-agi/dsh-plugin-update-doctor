/** Bounded user-facing diagnostics, not a dump of installed packages or staged evidence. */
import { approvedPublicRegistry, registryOrigin } from './source.js';
import { timingFacts, validDurationMs } from './timings.js';

export const REPORT_SCHEMA = 'dsh-plugin-update-doctor/report/v1';
const MAX_OPERATIONS = 6;
const MAX_SCAN_ITEMS = 40;
const MAX_ITEMS = 20;
const MAX_STEPS = 60;
const MAX_TEXT = 8_000;
const MAX_INSTALL_LOG = 24_000;
const MAX_REPORT_BYTES = 200_000;
const TRUNCATED = '\n<report-truncated>';
const ACTIVE = new Set(['waiting', 'preparing', 'running', 'updating', 'restoring']);
const CODE = /^[a-z][a-z0-9_-]{0,100}$/i;
const PATH_START = String.raw`(?:[a-z]:[\\/]|\\\\|\/|<(?:(?:user|linux)-home|dsh-install|profile)>[\\/]|\.{1,2}[\\/]|(?:https?|file):\/\/)`;
const PATH_TEXT = new RegExp(String.raw`(["'])${PATH_START}[^\r\n]*?\1|(?<![\w.@-])${PATH_START}[^\s"'<>|,;]+`, 'gi');
const clip = (value, limit = MAX_TEXT) => typeof value === 'string' && value.length > limit ? value.slice(0, limit) + TRUNCATED : (typeof value === 'string' ? value : undefined);
const codeOf = value => typeof value === 'string' && CODE.test(value) ? value : undefined;

/** Also scrub paths outside the profile/home prefixes known to the service redactor. */
export function diagnosticText(value, limit = MAX_TEXT) {
    return typeof value === 'string' ? clip(value.replace(PATH_TEXT, '<path>'), limit) : undefined;
}

const pick = (value, keys, limit = 120) => {
    const result = {};
    for (const key of keys) {
        const item = value?.[key];
        if (typeof item === 'string') result[key] = clip(item, limit);
        else if (typeof item === 'boolean' || Number.isFinite(item)) result[key] = item;
    }
    return result;
};
const reasonsOf = value => Array.isArray(value) ? value.map(codeOf).filter(Boolean).slice(0, 12) : [];
const publicOriginOf = value => approvedPublicRegistry(value) ? registryOrigin(value) : null;
const preflightOf = value => value && typeof value === 'object' ? {
    ...pick(value, ['status', 'phase', 'causeKind', 'from', 'to', 'version', 'retryable', 'runtimeInstallationTested']),
    ...(value.compaction === 'fresh-desktop' ? { compaction: value.compaction } : {}),
    ...(codeOf(value.code) ? { code: value.code } : {}),
    ...(publicOriginOf(value.registry) ? { registry: publicOriginOf(value.registry) } : {}),
    ...(typeof value.message === 'string' ? { message: diagnosticText(value.message, 400) } : {}),
} : undefined;
const scanItemOf = value => ({
    ...pick(value, ['name', 'sourceKind', 'doctorArchive', 'structural', 'versionStatus', 'updateStatus', 'versionChecked', 'canUpdate'], 214),
    installedVersion: clip(value.version, 128) ?? null,
    latestVersion: clip(value.latestVersion, 128) ?? null,
    latestPublishedVersion: clip(value.latestPublishedVersion, 128) ?? null,
    registry: publicOriginOf(value.registry),
    reasons: reasonsOf(value.reasons),
    ...(value.preflightError ? { preflightError: preflightOf(value.preflightError) } : {}),
    ...(value.packagePreflight ? { packagePreflight: preflightOf(value.packagePreflight) } : {}),
    ...(value.generationPreflight ? { generationPreflight: preflightOf(value.generationPreflight) } : {}),
    ...(value.manualUpdate?.status === 'candidate' ? { manualUpdate: pick(value.manualUpdate, ['status', 'from', 'to', 'source']) } : {}),
    ...(value.wslPreflight ? { wslPreflight: preflightOf(value.wslPreflight) } : {}),
});
const scanOf = (value, name) => {
    if (!value?.checkedAt || !Array.isArray(value.items)) return null;
    const items = value.items.filter(item => item && (!name || item.name === name));
    return { checkedAt: clip(value.checkedAt, 40), ...(validDurationMs(value.durationMs) ? { durationMs: value.durationMs } : {}), items: items.slice(0, MAX_SCAN_ITEMS).map(scanItemOf),
        ...(items.length > MAX_SCAN_ITEMS ? { truncated: true } : {}) };
};
const errorOf = value => value && typeof value === 'object' ? {
    code: codeOf(value.code), diagnostic: diagnosticText(value.diagnostic),
} : undefined;
const resultOf = value => {
    if (!value || typeof value !== 'object') return undefined;
    return {
        ...pick(value, ['application', 'stage', 'observedApplication', 'changed', 'restartReason']),
        ...(value.diagnostic ? { diagnostic: diagnosticText(value.diagnostic) } : {}),
        ...(value.error ? { error: errorOf(value.error) } : {}),
        ...(value.packageResult ? { packageResult: { ...pick(value.packageResult, ['exitCode', 'kind', 'timedOut', 'truncated']),
            output: diagnosticText(value.packageResult.output) } } : {}),
    };
};
const itemOf = (value, { withLog = false } = {}) => {
    const item = {
        ...pick(value, ['name', 'from', 'to', 'status', 'installMode', 'sourceMode', 'runtimePackaging', 'startedAt', 'ms', 'verifyBeforeMs', 'hostMs', 'verifyAfterMs'], 214),
        ...(publicOriginOf(value.origin) ? { origin: publicOriginOf(value.origin) } : {}),
        ...(value.diagnostic ? { diagnostic: diagnosticText(value.diagnostic) } : {}),
        ...(value.result ? { result: resultOf(value.result) } : {}),
        ...(value.restore ? { restore: resultOf(value.restore) } : {}),
        ...(value.verification ? { verification: verificationOf(value.verification) } : {}),
        ...(value.restoreVerification ? { restoreVerification: verificationOf(value.restoreVerification) } : {}),
        ...(['registryOutcomeUnknown', 'interrupted'].reduce((flags, key) => {
            if (value[key] === true) flags[key] = true;
            return flags;
        }, {})),
    };
    // Preserve the existing installer excerpt, not an archive, raw file, or log path.
    if (withLog && typeof value.result?.completeInstallLog === 'string') item.installLog = diagnosticText(value.result.completeInstallLog, MAX_INSTALL_LOG);
    if (withLog && value.result?.completeInstallLogUnavailable === true) item.installLogUnavailable = true;
    return item;
};
const verificationOf = (value, flat = false) => {
    const statuses = {};
    for (const key of ['package', 'source', 'host', 'runtime', 'dependency']) {
        const status = flat ? value?.[key] : value?.[key]?.status;
        if (codeOf(status) || flat && status === null) statuses[key] = status;
        else if (!flat && value?.[key] && typeof value[key] === 'object') statuses[key] = 'unknown';
    }
    return statuses;
};
const stepsOf = (value, limit = MAX_STEPS, name) => {
    if (!Array.isArray(value)) return [];
    const matches = step => {
        const item = /^(?:preparing|updating|restoring)-(.+)$/.exec(typeof step === 'string' ? step : step?.step);
        return !item || item[1] === name;
    };
    return (name ? value.filter(matches) : value).slice(-limit).map(step => typeof step === 'string'
        ? diagnosticText(step, 200) : { step: diagnosticText(step?.step, 200), time: clip(step?.time, 40) });
};

/** Compact one stored or live operation for the report. */
export function reportOperation(record, { name, live = false } = {}) {
    if (!record || typeof record !== 'object') return null;
    const items = Array.isArray(record.items) ? record.items.filter(item => item && (!name || item.name === name)) : [];
    if (!items.length && record.item && (!name || record.item.name === name)) items.push(record.item);
    return {
        id: clip(record.id, 80), operation: clip(record.operation, 40), origin: clip(record.origin, 40),
        phase: clip(record.phase, 40), outcome: clip(record.outcome, 40), live,
        ...(record.taskPolicy ? { taskPolicy: clip(record.taskPolicy, 40) } : {}),
        ...(timingFacts(record.timings) ? { timings: timingFacts(record.timings) } : {}),
        ...(record.failurePhase === 'preflight' ? { failurePhase: record.failurePhase } : {}),
        ...(codeOf(record.errorCode) ? { errorCode: record.errorCode } : {}),
        ...pick(record, ['startedAt', 'finishedAt', 'time'], 40),
        steps: stepsOf(record.steps, MAX_STEPS, name),
        items: items.slice(0, MAX_ITEMS).map((value, index) => itemOf(value, { withLog: index === 0 })),
        ...(record.result ? { result: resultOf(record.result) } : {}),
        ...(record.event ? { event: { ...pick(record.event, ['application', 'stage', 'restartReason', 'changed']), errorCode: codeOf(record.event.errorCode) } } : {}),
        ...(record.error ? { error: diagnosticText(record.error) } : {}),
        ...(record.diagnostic ? { diagnostic: diagnosticText(record.diagnostic) } : {}),
        ...(record.summary ? { summary: diagnosticText(record.summary) } : {}),
        ...(record.truncation ? { truncated: true } : {}),
    };
}

/** Filter and deduplicate before projection/limits, always preferring the in-flight copy. */
export function reportOperations(records, jobs, { name, id } = {}) {
    const byId = new Map();
    const add = (record, live) => {
        if (typeof record?.id !== 'string' || !record.id || (name && record.package !== name && record.item?.name !== name
            && !record.items?.some?.(item => item?.name === name))) return;
        const time = Date.parse(record.finishedAt ?? record.time ?? record.startedAt) || 0;
        const prior = byId.get(record.id);
        if (!prior || live && !prior.live || live === prior.live && time > prior.time) byId.set(record.id, { record, live, time });
    };
    for (const record of records) add(record, false);
    for (const job of jobs) add(job.record, ACTIVE.has(job.phase));
    const ordered = [...byId.values()].sort((a, b) => Number(b.live) - Number(a.live) || b.time - a.time);
    const requested = typeof id === 'string' && id.length <= 80 ? byId.get(id) : null;
    return (requested ? [requested, ...ordered.filter(entry => entry !== requested)] : ordered)
        .slice(0, MAX_OPERATIONS).map(({ record, live }) => reportOperation(record, { name, live }));
}

/** Assemble the bounded report. Callers redact before serializing to users. */
export function buildReport({ generatedAt, doctorVersion, runtimeVersion, host, profile, persistence, restart, subject, classification, recovery, identity, scan, name, operations = [], failures = [], notes = [] } = {}) {
    const report = {
        schema: REPORT_SCHEMA,
        generatedAt: clip(generatedAt, 40),
        doctor: { version: clip(doctorVersion, 40), runtimeVersion: clip(runtimeVersion, 80) },
        host: pick(host, ['node', 'electron', 'platform', 'arch']),
        profile: clip(profile, 80),
        persistence: pick(persistence, ['warning', 'truncationWarning', 'failureLogWarning']),
        restart: restart ? (() => {
            const pendingProjection = entry => ({
                ...pick(entry, ['name', 'from', 'to', 'installMode', 'attempts', 'recordedAt'], 214),
                ...(publicOriginOf(entry.registry) ? { registry: publicOriginOf(entry.registry) } : {}),
            });
            const lastProjection = entry => ({
                ...pick(entry, ['name', 'from', 'to', 'outcome', 'reason', 'previousReason', 'at'], 214),
                ...(entry.target ? { target: pick(entry.target, ['status', 'reason', 'installedVersion', 'bytes', 'runtime'], 120) } : {}),
                ...(entry.rollback ? { rollback: pick(entry.rollback, ['application', 'stage', 'detail', 'bytesVerified', 'runtimeVerified'], 120) } : {}),
            });
            const pendingList = Array.isArray(restart.pendingItems)
                ? restart.pendingItems.filter(entry => entry && (!name || entry.name === name)).slice(0, MAX_ITEMS)
                : restart.pending && (!name || restart.pending.name === name) ? [restart.pending] : [];
            const lastList = Array.isArray(restart.last?.items)
                ? restart.last.items.filter(entry => entry && (!name || entry.name === name)).slice(0, MAX_ITEMS)
                : [];
            const singleLast = lastList.length === 1 && name ? lastList[0]
                : restart.last && (!name || restart.last.name === name) ? restart.last : null;
            return {
                pending: pendingList[0] ? pendingProjection(pendingList[0]) : null,
                ...(pendingList.length > 1 ? { pendingItems: pendingList.map(pendingProjection) } : {}),
                last: singleLast ? {
                    ...lastProjection(singleLast),
                    ...(lastList.length > 1 ? { items: lastList.map(lastProjection) } : {}),
                } : null,
            };
        })() : undefined,
        subject: subject ? { ...pick(subject, ['name', 'version', 'sourceKind', 'installed', 'enabled', 'state', 'activeRows', 'totalRows', 'canUpdate', 'doctorArchive', 'structural'], 214),
            reasons: reasonsOf(subject.reasons) } : null,
        classification: classification ? {
            code: clip(classification.code, 80), title: clip(classification.title, 200),
            detail: diagnosticText(classification.detail, 2_000),
            nextSteps: Array.isArray(classification.nextSteps) ? classification.nextSteps.slice(0, 8).map(step => diagnosticText(step, 300)) : [],
        } : null,
        recovery: recovery ? pick(recovery, ['status', 'from', 'to', 'installMode']) : null,
        identity: identity ? pick(identity, ['version', 'installMode', 'status']) : null,
        scan: scanOf(scan, name),
        operations: operations.filter(Boolean).slice(0, MAX_OPERATIONS),
        failures: failures.filter(Boolean).slice(0, MAX_OPERATIONS).map(failure => ({
            ...pick(failure, ['id', 'time', 'package', 'operation', 'phase', 'status', 'outcome', 'from', 'to', 'installMode'], 214),
            error: errorOf(failure.error) ?? null, result: resultOf(failure.result) ?? null,
            restore: resultOf(failure.restore) ?? null,
            verification: failure.verification ? verificationOf(failure.verification, true) : null,
            steps: stepsOf(failure.steps, 20, name),
        })),
        notes: notes.slice(0, 8).map(note => clip(note, 500)),
    };
    const size = () => Buffer.byteLength(JSON.stringify(report), 'utf8');
    while (size() > MAX_REPORT_BYTES && report.operations.length > 1) report.operations.pop();
    if (size() > MAX_REPORT_BYTES) for (const operation of report.operations) {
        operation.truncated = true;
        for (const key of ['diagnostic', 'summary', 'error']) if (typeof operation[key] === 'string') operation[key] = clip(operation[key], 500);
        for (const item of operation.items ?? []) {
            delete item.installLog;
            if (item.diagnostic) item.diagnostic = clip(item.diagnostic, 500);
            for (const result of [item.result, item.restore]) {
                if (result?.diagnostic) result.diagnostic = clip(result.diagnostic, 500);
                if (result?.error?.diagnostic) result.error.diagnostic = clip(result.error.diagnostic, 500);
                if (result?.packageResult) delete result.packageResult.output;
            }
        }
    }
    while (size() > MAX_REPORT_BYTES && report.failures.length) report.failures.pop();
    while (size() > MAX_REPORT_BYTES && report.scan?.items.length > 1) {
        report.scan.items.pop(); report.scan.truncated = true;
    }
    return report;
}
