import { randomUUID } from 'node:crypto';
import { PUBLIC_REGISTRY, archiveKey } from './source.js';
import { inspectDependencyGraph, assertSameDependencyGraph } from './dependency-policy.js';

const COMPLETE_APPLICATIONS = new Set(['applied', 'failed', 'cancelled', 'restart-required', 'overridden']);

function makeError(code, message) {
    return Object.assign(new Error(message), { code });
}

export async function verifyRegistryInstalled(service, item, staged, result, field = 'verification') {
    const { bundles, rows } = await service.snapshot();
    const bundle = bundles.find(value => value.name === item.name);
    const sourceMatches = bundle?.installed === true && bundle.update === 'registry' && bundle.version === staged.version
        && bundle.source === `${item.name}@${staged.version}` && bundle.enabled === item.enabled;
    let bytesMatch = false;
    let bytesError = null;
    let dependency = null;
    let dependencyWarning = null;
    if (sourceMatches) {
        let directory = null;
        try {
            directory = await service.resolvePackage(item.name);
            await service.stager.verifyInstalledOriginal(staged, directory);
            bytesMatch = true;
        } catch (error) {
            bytesError = (String(error?.code ?? error?.message ?? error) + (typeof error?.path === 'string' ? ':' + error.path : '')).slice(0, 200);
        }
        // Installed-tree evidence is advisory: the Host row activation below and exact bytes decide.
        if (bytesMatch && directory) {
            try {
                const graph = await inspectDependencyGraph(directory, staged.manifest, undefined, { tolerant: true });
                dependency = { packages: graph.packageCount, files: graph.fileCount, unresolved: graph.unresolved.length, digest: graph.digest };
            } catch (error) {
                dependencyWarning = String(error?.code ?? error?.message ?? error).slice(0, 200);
            }
        }
    }
    const expectedRows = staged.rows ?? [];
    const host = service.expectedHostState(bundle, rows, expectedRows);
    const hostMatches = sourceMatches && host.verified;
    item[field] = {
        package: { status: bytesMatch ? 'verified' : 'failed', version: bundle?.version ?? null, expectedVersion: staged.version, ...(bytesError ? { bytesError } : {}) },
        source: { status: sourceMatches ? 'verified' : 'failed', expectedKind: 'registry', kind: bundle?.update ?? 'unknown', officialVersionCheckEligible: sourceMatches },
        host: { status: hostMatches ? host.status : 'unknown', activeRows: host.activeRows, totalRows: host.totalRows },
        ...(dependency ? { dependency } : {}),
        ...(dependencyWarning ? { dependencyWarning } : {}),
    };
    if (result?.application === 'applied' && (!bytesMatch || !hostMatches)) {
        return {
            ...result,
            observedApplication: 'applied',
            application: 'failed',
            error: {
                code: 'registry-installed-state-mismatch',
                diagnostic: 'Registry source, exact version, original file bytes and expected Host rows were not all verified.' + (bytesError ? ' (' + bytesError + ')' : ''),
            },
        };
    }
    return result;
}

export async function performRegistryUpdate(service, job, item, next, previous) {
    const current = (await service.snapshot()).bundles.find(value => value.name === item.name);
    if (current?.update !== 'registry' || service.fingerprint(current) !== item.fingerprint) {
        throw makeError('state-changed', 'The registry installation changed before Host handoff.');
    }
    if (typeof service.manager.updateBundle !== 'function') {
        throw makeError('registry-handoff-unavailable', 'The public Host update path is unavailable.');
    }
    const recovery = service.recoveryFor(item.name);
    if (item.dependencyGraph) {
        assertSameDependencyGraph(item.dependencyGraph, await inspectDependencyGraph(await service.resolvePackage(item.name), previous.manifest, job.controller.signal));
    }
    if (recovery) await service.identities.prepare({ ...recovery, dispatchStarted: true });
    await service.assertRegistryTransport(item.registry, job.controller.signal);
    const finalCurrent = (await service.snapshot()).bundles.find(value => value.name === item.name);
    if (service.identities.warning || service.fingerprint(finalCurrent) !== item.fingerprint || finalCurrent?.update !== 'registry') {
        throw makeError('state-changed', 'The registry target changed during final preparation.');
    }

    job.activeInstall = { name: item.name, requestId: job.id, recovery: false };
    item.origin = PUBLIC_REGISTRY;
    item.management = 'official-registry-update';
    let official;
    try {
        official = await service.hostStep(item, () => service.manager.updateBundle(item.name, item.to, { registry: item.registry, requestId: job.id }));
    } catch (error) {
        item.status = 'unknown';
        item.registryOutcomeUnknown = true;
        item.result = { application: 'unknown', stage: 'install', error: { code: 'registry-update-outcome-unknown', diagnostic: service.redact(String(error?.message ?? error)) } };
        job.activeInstall = null;
        return;
    }

    const validResult = official && official.from === item.from && official.to === item.to && official.result
        && (!official.result.target || official.result.target === item.name || official.result.target === `${item.name}@${item.to}`)
        && COMPLETE_APPLICATIONS.has(official.result.application);
    if (!validResult) {
        item.status = 'unknown';
        item.registryOutcomeUnknown = true;
        item.result = { application: 'unknown', error: { code: 'registry-update-outcome-unknown', diagnostic: 'The Host did not return a complete matching update result.' } };
        job.activeInstall = null;
        return;
    }

    item.officialUpdate = service.redact(official);
    item.result = await service.completeResult(await verifyRegistryInstalled(service, item, next, official.result));
    item.status = item.result.application === 'applied' ? 'updated' : item.result.application === 'restart-required' ? 'restart-required' : 'failed';

    // The Host may already have restored old bytes before returning. Target and
    // restore checks observe current disk independently, not an invented intermediate state.
    if (official.restore !== undefined) {
        const validRestore = official.restore
            && (!official.restore.target || official.restore.target === item.name || official.restore.target === `${item.name}@${item.from}`)
            && COMPLETE_APPLICATIONS.has(official.restore.application);
        if (!validRestore) {
            item.restore = { application: 'unknown', error: { code: 'registry-update-outcome-unknown' } };
            item.registryOutcomeUnknown = true;
        } else {
            item.restore = await service.completeResult(await verifyRegistryInstalled(service, item, previous, official.restore, 'restoreVerification'));
            if (official.restore.application === 'applied' && item.restore.application !== 'applied') item.registryOutcomeUnknown = true;
        }
    }
    // The Host restores its own failed update by reinstalling the npm spec, which fails
    // again when the network or the mirror is the reason the update failed. The exact
    // previous archive is already staged and verified, so install it locally as a last
    // resort. The source becomes a local archive and an explicit migration moves it back.
    // Only a rejection of the target is undone here. `restart-required` writes the target
    // on purpose and an unknown result may already have applied; neither is a fallback case.
    const targetRejected = item.result.application === 'failed' || item.result.application === 'cancelled';
    const hostHandled = item.restore?.application === 'applied' || item.restore?.application === 'restart-required';
    if (targetRejected && !hostHandled) {
        const targetVerification = item.verification;
        const fallback = await restoreFromStagedArchive(service, job, item, previous);
        if (fallback) {
            const { verification: restoreVerification, ...result } = fallback;
            item.restore = await service.completeResult(result);
            item.restoreVerification = restoreVerification;
            item.verification = targetVerification;
            if (item.restore.application !== 'applied') item.registryOutcomeUnknown = true;
        }
    }
    if (official.result.application === 'applied' && item.result.application !== 'applied') item.registryOutcomeUnknown = true;
    job.activeInstall = null;
}

/** Install the staged previous archive without the Host's npm refetch. */
async function restoreFromStagedArchive(service, job, item, previous) {
    try { await service.stager.verify(previous); } catch { return null; }
    // Never overwrite a target this batch does not own: an external manager operation,
    // a manual install or a user edit after the failure is that party's decision.
    const observed = (await service.snapshot()).bundles.find(value => value.name === item.name);
    const owned = !observed?.installed
        || observed.version === item.to && observed.source === `${item.name}@${item.to}`;
    if (!owned) return null;
    job.activeInstall = { name: item.name, requestId: randomUUID(), recovery: true };
    try {
        const installed = await service.hostStep(item, () => service.manager.installBundle(previous.archivePath, {
            enabled: item.enabled,
            saveExact: true,
            expected: { name: item.name, version: item.from },
            requestId: job.activeInstall.requestId,
        }));
        const current = { ...item, to: item.from };
        const verified = await service.verifyInstalled(current, item.previousReference, installed);
        return { ...verified, source: 'local-archive-restore', verification: current.verification };
    } catch (error) {
        return { application: 'unknown', source: 'local-archive-restore', error: { code: 'local-archive-restore-unknown', diagnostic: service.redact(String(error?.message ?? error)) } };
    } finally { job.activeInstall = null; }
}

export async function performMigration(service, job, item, next, previous) {
    const current = (await service.snapshot()).bundles.find(value => value.name === item.name);
    const known = current && service.lineageOf(current);
    if (!known || service.fingerprint(current) !== item.fingerprint || known.sha256 !== item.previousReference.sha256) {
        throw makeError('migration-state-changed', 'The identified archive changed before migration.');
    }
    await service.stager.verifyInstalledOriginal(previous, await service.resolvePackage(item.name));
    if (item.dependencyGraph) {
        assertSameDependencyGraph(item.dependencyGraph, await inspectDependencyGraph(await service.resolvePackage(item.name), previous.manifest, job.controller.signal));
    }
    const recovery = service.recoveryFor(item.name);
    await service.identities.prepare({ ...recovery, dispatchStarted: true });
    if (service.fingerprint((await service.snapshot()).bundles.find(value => value.name === item.name)) !== item.fingerprint) {
        throw makeError('migration-state-changed', 'Archive target changed before migration dispatch.');
    }

    job.activeInstall = { name: item.name, requestId: job.id, recovery: false };
    let removed;
    try {
        removed = await service.hostStep(item, () => service.manager.removeBundle(item.name));
    } catch (error) {
        item.status = 'unknown';
        item.registryOutcomeUnknown = true;
        item.result = { application: 'unknown', error: { code: 'migration-outcome-unknown', diagnostic: service.redact(String(error)) } };
        return;
    }
    if (!removed || !COMPLETE_APPLICATIONS.has(removed.application)) {
        item.result = { application: 'unknown' };
        item.status = 'unknown';
        item.registryOutcomeUnknown = true;
        return;
    }
    if (removed.application !== 'applied') {
        item.result = removed;
        item.status = removed.application === 'restart-required' ? 'restart-required' : 'failed';
        return;
    }
    if ((await service.snapshot()).bundles.find(value => value.name === item.name)?.installed) {
        item.status = 'failed';
        item.diagnostic = 'external-target-appeared';
        return;
    }

    let result;
    try {
        result = await service.hostStep(item, () => service.manager.installBundle(`${item.name}@${item.to}`, {
            registry: item.registry,
            expected: { name: item.name, version: item.to },
            enabled: item.enabled,
            saveExact: true,
            requestId: job.id,
        }));
    } catch (error) {
        item.status = 'unknown';
        item.registryOutcomeUnknown = true;
        item.result = { application: 'unknown', error: { code: 'migration-outcome-unknown', diagnostic: service.redact(String(error)) } };
        return;
    }
    if (!result || !COMPLETE_APPLICATIONS.has(result.application)) {
        item.status = 'unknown';
        item.registryOutcomeUnknown = true;
        item.result = { application: 'unknown' };
        return;
    }

    item.result = await service.completeResult(await verifyRegistryInstalled(service, item, next, result));
    item.status = item.result.application === 'applied' ? 'updated' : item.result.application === 'restart-required' ? 'restart-required' : 'failed';
    if (result.application === 'applied' && item.result.application !== 'applied') {
        item.registryOutcomeUnknown = true;
        return;
    }

    if (item.status === 'failed') {
        const now = (await service.snapshot()).bundles.find(value => value.name === item.name);
        if (now?.installed) {
            if (now.update !== 'registry' || now.source !== `${item.name}@${item.to}`) {
                item.diagnostic = 'external-target-not-restored';
                return;
            }
            await service.stager.verifyInstalledOriginal(next, await service.resolvePackage(item.name));
            const cleanup = await service.hostStep(item, () => service.manager.removeBundle(item.name));
            if (!cleanup || !COMPLETE_APPLICATIONS.has(cleanup.application)) {
                item.restore = { application: 'unknown' };
                item.registryOutcomeUnknown = true;
                return;
            }
            if (cleanup.application !== 'applied') {
                item.restore = cleanup;
                return;
            }
        }
        if ((await service.snapshot()).bundles.find(value => value.name === item.name)?.installed) {
            item.diagnostic = 'external-target-not-restored';
            return;
        }
        const verification = item.verification;
        const restored = await service.hostStep(item, () => service.manager.installBundle(previous.archivePath, {
            expected: { name: item.name, version: item.from },
            enabled: item.enabled,
            saveExact: true,
            requestId: randomUUID(),
        }));
        if (!restored || !COMPLETE_APPLICATIONS.has(restored.application)) {
            item.restore = { application: 'unknown' };
            item.registryOutcomeUnknown = true;
            return;
        }
        item.restore = await service.completeResult(await service.verifyInstalled(item, item.previousReference, restored));
        item.restoreVerification = item.verification;
        item.verification = verification;
        if (restored.application === 'applied' && item.restore.application !== 'applied') item.registryOutcomeUnknown = true;
    }
    job.activeInstall = null;
}

export async function performRegistryRecovery(service, job, item, staged, current, recovery) {
    if (recovery.status !== 'failed' || staged.runtimeGeneration || staged.name !== item.name || staged.version !== recovery.from) {
        throw makeError('registry-recovery-unavailable', 'Only a known failed registry update admits its recorded old version.');
    }
    if (current?.installed) {
        const reference = [recovery.previous, recovery.next].find(value => value.version === current.version);
        if (current.update !== 'registry' || current.source !== `${item.name}@${current.version}` || !reference) {
            throw makeError('recovery-source-changed', 'The registry recovery target is not the recorded package.');
        }
        await service.stager.verifyInstalledOriginal(await service.stager.reopen(reference), await service.resolvePackage(item.name));
    }
    await service.verifyRegistryRecoverySource(item, staged, job.controller.signal);
    await service.assertRegistryTransport(item.registry, job.controller.signal);
    item.status = 'updating';
    service.step(job, 'restoring-' + item.name);
    await service.identities.prepare({ ...recovery, status: 'prepared', dispatchStarted: true });
    const finalCurrent = (await service.snapshot()).bundles.find(value => value.name === item.name);
    if (service.identities.warning || service.fingerprint(finalCurrent) !== item.fingerprint) {
        throw makeError('recovery-source-changed', 'Recovery target changed during final preparation.');
    }
    if (current?.installed) {
        let removed;
        try {
            removed = await service.hostStep(item, () => service.manager.removeBundle(item.name));
        } catch (error) {
            item.status = 'unknown';
            item.registryOutcomeUnknown = true;
            item.result = { application: 'unknown', error: { code: 'registry-update-outcome-unknown', diagnostic: service.redact(String(error?.message ?? error)) } };
            return;
        }
        if (!removed || !COMPLETE_APPLICATIONS.has(removed.application)) {
            item.status = 'unknown';
            item.registryOutcomeUnknown = true;
            item.result = { application: 'unknown', error: { code: 'registry-update-outcome-unknown' } };
            return;
        }
        if (removed.application !== 'applied') {
            item.result = await service.completeResult(removed);
            item.status = removed.application === 'restart-required' ? 'restart-required' : 'failed';
            return;
        }
    }
    if ((await service.snapshot()).bundles.find(value => value.name === item.name)?.installed) {
        item.status = 'failed';
        item.diagnostic = 'external-target-appeared';
        return;
    }
    job.activeInstall = { name: item.name, requestId: randomUUID(), recovery: true };
    let result;
    try {
        result = await service.hostStep(item, () => service.manager.installBundle(`${item.name}@${item.to}`, {
            registry: item.registry,
            enabled: item.enabled,
            saveExact: true,
            expected: { name: item.name, version: item.to },
            requestId: job.activeInstall.requestId,
        }));
    } catch (error) {
        item.status = 'unknown';
        item.registryOutcomeUnknown = true;
        item.result = { application: 'unknown', error: { code: 'registry-update-outcome-unknown', diagnostic: service.redact(String(error?.message ?? error)) } };
        job.activeInstall = null;
        return;
    }
    if (!result || !COMPLETE_APPLICATIONS.has(result.application)) {
        item.status = 'unknown';
        item.registryOutcomeUnknown = true;
        item.result = { application: 'unknown', error: { code: 'registry-update-outcome-unknown', diagnostic: 'The Host returned no complete registry recovery result.' } };
        job.activeInstall = null;
        return;
    }
    const observed = result.application;
    result = await verifyRegistryInstalled(service, item, staged, result);
    if (observed === 'applied' && result.application !== 'applied') item.registryOutcomeUnknown = true;
    item.result = await service.completeResult(result);
    if (result.application === 'applied') {
        item.status = 'restored';
        job.activeInstall = null;
        return;
    }
    if (result.application === 'restart-required') {
        item.status = 'restart-required';
        job.activeInstall = null;
        return;
    }
    // If reinstalling the old npm spec fails (offline or mirror drop), fall back to the
    // already staged and verified local archive rather than leaving the plugin removed.
    if (result.application === 'failed' || result.application === 'cancelled') {
        const afterInstall = (await service.snapshot()).bundles.find(value => value.name === item.name);
        if (!afterInstall?.installed) {
            const targetVerification = item.verification;
            try {
                await service.stager.verify(staged);
                job.activeInstall = { name: item.name, requestId: randomUUID(), recovery: true };
                const fallback = await service.hostStep(item, () => service.manager.installBundle(staged.archivePath, {
                    enabled: item.enabled,
                    saveExact: true,
                    expected: { name: item.name, version: item.to },
                    requestId: job.activeInstall.requestId,
                }));
                if (fallback && COMPLETE_APPLICATIONS.has(fallback.application)) {
                    const checked = await service.verifyInstalled(item, item.nextReference, fallback);
                    item.restoreVerification = item.verification;
                    item.verification = targetVerification;
                    item.restore = await service.completeResult({ ...checked, source: 'local-archive-restore' });
                    if (checked.application === 'applied') {
                        item.localArchiveFallback = true;
                        item.status = 'restored';
                        job.activeInstall = null;
                        return;
                    }
                    item.status = checked.application === 'restart-required' ? 'restart-required' : 'failed';
                    job.activeInstall = null;
                    return;
                }
            } catch { /* fall through and report the original registry recovery failure */ }
        }
    }
    item.status = 'failed';
    job.activeInstall = null;
}

export async function persistRegistryOutcome(service, item, bundle, recovery) {
    let retainedArchive = null;
    if (item.installMode === 'registry-migration' && bundle) {
        const known = service.lineageOf(bundle);
        if (known) {
            try {
                await service.stager.verifyInstalledArchive(known, await service.resolvePackage(item.name));
                retainedArchive = known;
            } catch { /* archive verification failed; do not retain */ }
        }
    }
    if (item.registryOutcomeUnknown || item.status === 'unknown' || item.restartHandoff === true) {
        await service.identities.settle(item.name, null, { ...recovery, status: 'unknown', expectedFingerprint: service.fingerprint(bundle) });
        delete item.recoveryId;
        delete item.restoreVersion;
        return;
    }
    if ((item.installMode === 'registry-migration' && item.restore?.application === 'applied')
        || (item.originRecoveryMode === 'registry-migration' && item.status === 'restored')) {
        const oldKey = archiveKey(service.stager.root, bundle?.source);
        if (bundle?.version === item.previousReference.version && oldKey === item.previousReference.archiveKey) {
            await service.identities.settle(item.name, item.previousReference, null);
            delete item.recoveryId;
            delete item.restoreVersion;
            return;
        }
    }
    // A local-archive fallback put the recorded old version back, but as a local package:
    // without its identity it could neither migrate back to npm nor be checked again.
    if (((item.restore?.source === 'local-archive-restore' && item.restore.application === 'applied'
        && item.restoreVerification?.package.status === 'verified') || (item.localArchiveFallback && item.status === 'restored'))
        && item.previousReference) {
        await service.identities.settle(item.name, item.previousReference, null, null);
        delete item.recoveryId;
        delete item.restoreVersion;
        return;
    }
    if (['preparing', 'waiting', 'skipped'].includes(item.status)) {
        await service.identities.settle(item.name, retainedArchive, null);
        delete item.recoveryId;
        delete item.restoreVersion;
        return;
    }
    if (item.status === 'updated' || item.status === 'restored'
        || (item.restore?.application === 'applied' && item.restoreVerification?.package.status === 'verified' && item.restoreVerification?.source?.status === 'verified')) {
        const rollback = item.status === 'updated' && item.installMode === 'registry-spec'
            && item.from && item.to && item.from !== item.to && item.previousReference && bundle?.installed
            ? {
                id: randomUUID(),
                batchId: recovery.failedBatchId,
                name: item.name,
                from: item.from,
                to: item.to,
                enabled: item.enabled,
                installMode: 'registry-spec',
                structural: item.structural === true,
                registry: item.registry ?? PUBLIC_REGISTRY,
                previous: item.previousReference,
                expectedFingerprint: service.fingerprint(bundle),
                updatedAt: new Date(service.now()).toISOString(),
            }
            : item.status === 'restored' ? null : undefined;
        await service.identities.settle(item.name, retainedArchive, null, rollback);
        delete item.recoveryId;
        delete item.restoreVersion;
        return;
    }
    const knownCurrent = bundle?.update === 'registry' && [item.to, item.from].includes(bundle.version) && bundle.source === `${item.name}@${bundle.version}`;
    let verifiedCurrent = !bundle?.installed;
    if (knownCurrent) {
        const reference = [item.nextReference, item.previousReference].find(value => value.version === bundle.version);
        try {
            const staged = await service.stager.reopen(reference);
            await service.stager.verifyInstalledOriginal(staged, await service.resolvePackage(item.name));
            verifiedCurrent = true;
        } catch { /* disk differs from known reference */ }
    }
    const untouched = service.fingerprint(bundle) === item.fingerprint;
    await service.identities.settle(item.name, retainedArchive, verifiedCurrent || untouched ? { ...recovery, status: 'failed', expectedFingerprint: service.fingerprint(bundle) } : null);
    if (verifiedCurrent || untouched) {
        item.recoveryId = recovery.id;
        item.restoreVersion = recovery.from;
    } else {
        delete item.recoveryId;
        delete item.restoreVersion;
    }
}
