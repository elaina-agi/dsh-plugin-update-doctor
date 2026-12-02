export const OPERATION_TIMING_KEYS = Object.freeze(['scanMs', 'planningMs', 'prepareMs', 'waitMs', 'executionMs', 'commitMs', 'totalMs']);

export function elapsedMs(startedAt, finishedAt) {
    const value = finishedAt - startedAt;
    return Number.isFinite(value) ? Math.max(0, Math.round(value)) : undefined;
}

export function validDurationMs(value) {
    return Number.isSafeInteger(value) && value >= 0;
}

export function timingFacts(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const result = {};
    for (const key of OPERATION_TIMING_KEYS) if (validDurationMs(value[key])) result[key] = value[key];
    return Object.keys(result).length ? result : undefined;
}
