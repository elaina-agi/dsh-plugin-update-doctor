import { createHash } from 'node:crypto';
import { publicRegistry, approvedPublicRegistry, registryOrigin, readRegistryVersions } from './source.js';
import { CORE_SERVICE_ROW } from './patch-safety.js';
import { canonicalJsonValue } from './fs-safe.js';

/** Keep only bounded, safe fields from Host/stager incompatibility details. */
export function sanitizeIncompatible(value) {
    if (!value) return null;
    if (typeof value === 'string') return { reason: value.slice(0, 200) };
    if (typeof value !== 'object' || Array.isArray(value)) return { requirements: {} };
    const result = {};
    if (typeof value.runtimeVersion === 'string' && value.runtimeVersion.length <= 128) result.runtimeVersion = value.runtimeVersion;
    if (value.requirements && typeof value.requirements === 'object' && !Array.isArray(value.requirements)) {
        const requirements = {};
        for (const [key, requirement] of Object.entries(value.requirements)) {
            if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
            if (typeof key !== 'string' || typeof requirement !== 'string') continue;
            if (Object.keys(requirements).length >= 12) break;
            requirements[key.slice(0, 120)] = requirement.slice(0, 160);
        }
        result.requirements = requirements;
    } else if (typeof value.reason === 'string' && value.reason) {
        result.reason = value.reason.slice(0, 200);
    } else if (typeof value.message === 'string' && value.message) {
        result.reason = value.message.slice(0, 200);
    } else {
        result.requirements = {};
    }
    return result;
}

/** Version discovery is independent of installation admission and always scoped to the queried source. */
export function versionDiscovery(result) {
    if (result?.status !== 'listed' || !Array.isArray(result.versions)) return { versionStatus: 'error', latestVersion: null, latestPublishedVersion: null };
    const versions = result.versions;
    const malformed = versions.some(value => !value || typeof value.version !== 'string' || value.version.length > 128 || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value.version)
        || !value.version.split(/[.+-]/).slice(0,3).map(Number).every(Number.isSafeInteger));
    const stable = versions.filter(value => /^\d+\.\d+\.\d+$/.test(value?.version ?? '') && !value.prerelease)
        .sort((a,b) => { const aa=a.version.split('.').map(Number),bb=b.version.split('.').map(Number); for (let i=0;i<3;i++) if(aa[i]!==bb[i]) return bb[i]-aa[i]; return 0; });
    const offered = stable.find(value => value.bundle && !value.incompatible && !value.metadataIncomplete && !value.deprecated);
    const incomplete = malformed || stable.some(value => value.metadataIncomplete) || result.queryReasons?.length > 0;
    const versionStatus = incomplete ? 'unknown' : offered ? 'available' : result.omitted > 0 ? 'unknown' : stable.length ? 'no-compatible-version' : 'up-to-date';
    const incompatibleEntry = versionStatus === 'no-compatible-version'
        ? stable.find(value => value.bundle && !!value.incompatible && !value.metadataIncomplete && !value.deprecated)
        : null;
    const incompatibleCandidate = incompatibleEntry
        ? { version: incompatibleEntry.version, incompatible: sanitizeIncompatible(incompatibleEntry.incompatible) }
        : null;
    return {
        versionStatus,
        latestVersion: offered?.version ?? null,
        latestPublishedVersion: stable[0]?.version ?? null,
        ...(incompatibleCandidate ? { incompatibleCandidate } : {}),
    };
}

/** Query via the official manager; discovery never grants permission to replace a package. */
export async function scanUpdates(manager, summaries, { signal, concurrency = 6 } = {}) {
    const items = new Array(summaries.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, summaries.length)) }, async () => {
        while (next < summaries.length) {
            signal?.throwIfAborted();
            const index = next++; const bundle = summaries[index];
            const isolatedArchive = bundle.doctorArchive === true && bundle.runtimePackaging === 'union-dependency-generation';
            const queryable = bundle.sourceKind === 'registry' || bundle.canUpdate || bundle.unionGeneration || isolatedArchive;
            if (!queryable) { items[index] = { ...bundle, canUpdate:false, latestVersion:null, latestPublishedVersion:null, status:'blocked', versionStatus:'skipped', updateStatus:'blocked', versionChecked:false }; continue; }
            try {
                const result = await readRegistryVersions(manager, bundle.name, signal);
                const discovery = versionDiscovery(result);
                if (discovery.versionStatus === 'error') { items[index] = { ...bundle, ...discovery, canUpdate:false, updateStatus:'blocked', status:'error', versionChecked:false, reasons:[...new Set([...bundle.reasons ?? [], 'version-query-failed'])] }; continue; }
                const sourceAllowed = approvedPublicRegistry(result.registry);
                const reasons = [...bundle.reasons ?? [], ...result.queryReasons ?? [], ...sourceAllowed ? [] : [result.registry == null ? 'registry-origin-unverified' : 'registry-origin-unsupported']];
                if (discovery.versionStatus === 'unknown') reasons.push('version-metadata-incomplete');
                const uniqueReasons = [...new Set(reasons)];
                const canUpdate = bundle.canUpdate && sourceAllowed && uniqueReasons.length === 0 && discovery.versionStatus === 'available';
                const incompatibleUpdate = !canUpdate && bundle.canUpdate && sourceAllowed && uniqueReasons.length === 0
                    && discovery.versionStatus === 'no-compatible-version' && discovery.incompatibleCandidate
                    ? discovery.incompatibleCandidate : null;
                const updateStatus = canUpdate ? 'available' : uniqueReasons.length || !bundle.canUpdate ? 'blocked' : 'no-update';
                const { incompatibleCandidate: _candidate, ...versionFields } = discovery;
                items[index] = { ...bundle, ...versionFields, ...(incompatibleUpdate ? { incompatibleUpdate } : {}),
                    registry:registryOrigin(result.registry), canUpdate, versionChecked:true, updateStatus,
                    status:updateStatus === 'blocked' ? 'blocked' : discovery.versionStatus, reasons:uniqueReasons };
            } catch (error) {
                if (signal?.aborted) throw error;
                items[index] = { ...bundle, latestVersion:null, latestPublishedVersion:null, canUpdate:false, status:'error', versionStatus:'error', updateStatus:'blocked', versionChecked:false,
                    reasons:[...new Set([...bundle.reasons ?? [], 'version-query-failed'])] };
            }
        }
    }));
    return items;
}

/** Deliberately blocks changes capable of replacing the Host or this manager's runtime dependencies. */
export function onlineSafety(bundle, manifest) {
    const reasons = [];
    // Declared dependencies and native payloads are recorded by the caller; the install
    // either loads in the Host or fails and is rolled back.
    if (bundle.name === 'dsh-plugin-update-doctor') reasons.push('self-update-blocked');
    if (!bundle.removable || bundle.availability !== 'profile' || bundle.readOnlyReason) reasons.push('management-or-shipped-bundle');
    if (bundle.update !== 'registry') reasons.push('registry-updates-only');
    if (!manifest || manifest.name !== bundle.name || manifest.version !== bundle.version) reasons.push('package-version-unverified');
    return { permitted: reasons.length === 0, reasons };
}
/**
 * A plugin that already rewires a core Host row keeps it across ordinary updates;
 * only a *new* core row or a *changed* core override is a capability change. Everything
 * else about the patch shape (groups, suite rows, relative paths) is recorded, not judged.
 */
export function capabilityDelta(previous, next) {
    const coreRows = footprint => (footprint?.rows ?? []).filter(row => CORE_SERVICE_ROW.test(row?.id ?? '')).map(row => row.id).sort();
    const coreOverrides = footprint => (footprint?.overrides ?? [])
        .filter(entry => CORE_SERVICE_ROW.test(entry?.id ?? ''))
        .map(entry => JSON.stringify(canonicalJsonValue(entry)))
        .sort();
    const before = coreRows(previous), after = coreRows(next);
    const gainedRow = after.some(id => !before.includes(id));
    const overridesChanged = JSON.stringify(coreOverrides(previous)) !== JSON.stringify(coreOverrides(next));
    return gainedRow || overridesChanged ? ['core-service-takeover'] : [];
}
export function snapshotDigest(value) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
