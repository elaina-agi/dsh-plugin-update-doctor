import { randomUUID } from 'node:crypto';
import { PUBLIC_REGISTRY } from './source.js';
import { completeWslReply, unknownWsl } from './wsl-outcome.js';

function makeError(code, message) {
    return Object.assign(new Error(message), { code });
}

/**
 * Reapply the still-selected WSL bundle generation once to settle active rows without
 * exposing the base-provider gap caused by deselecting WSL.
 */
export async function verifyWslGeneration(service, item, staged, installed) {
    const admittedRestart = installed.application === 'restart-required' && installed.restartReason === 'unmanaged-plugin';
    if (installed.application !== 'applied' && !admittedRestart) return installed;
    const reapplied = await service.hostStep(item, () => service.manager.setBundleEnabled(item.name, item.enabled));
    if (item.name === 'dsh-plugin-wsl-env' && !completeWslReply(reapplied)) {
        throw makeError('wsl-generation-outcome-unknown', 'The WSL reapply did not return a complete known Host result.');
    }
    if (reapplied.application !== 'applied') return { ...reapplied, initialResult: installed };
    const initialWarnings = Array.isArray(installed.warnings) ? installed.warnings : [];
    const addedWarnings = (reapplied.warnings ?? []).filter(warning => !initialWarnings.includes(warning));
    if (addedWarnings.length) {
        return {
            ...reapplied,
            application: 'failed',
            initialResult: installed,
            error: { code: 'new-generation-warnings', diagnostic: addedWarnings.join('\n') },
        };
    }
    const { bundles, rows } = await service.snapshot();
    const bundle = bundles.find(candidate => candidate.name === item.name);
    if (!bundle || bundle.version !== item.to || bundle.enabled !== item.enabled) {
        throw makeError('generation-version-mismatch', 'Generation package version or enabled selection is not the expected target.');
    }
    const aliases = new Map(staged.runtimeGeneration.moduleAliases);
    const host = service.expectedHostState(bundle, rows, staged.rows.map(row => ({ ...row, name: aliases.get(row.name) ?? row.name })));
    if (!host.verified) {
        throw makeError('generation-row-not-active', 'An expected plugin generation row did not activate consistently with its identity or disabled state.');
    }
    if (installed.application === 'applied' && staged.archivePath) {
        const reference = service.stager.reference(staged);
        await service.stager.verifyInstalledArchive(reference, await service.resolvePackage(item.name));
    }
    return { ...reapplied, initialResult: installed, generationVerified: true, verifiedVersion: item.to };
}

/**
 * Execute one WSL runtime-generation update and, on known target failure, attempt
 * independent old-generation restoration without deselecting the bundle.
 * Returns `true` when the batch should stop after this item.
 */
export async function performWslUpdate(service, job, item, next, previous) {
    // Never deselect WSL: doing so restores base providers and causes the
    // observed duplicate-service registration failure on reinstallation.
    item.origin = PUBLIC_REGISTRY;
    item.archivePath = next.archivePath;
    item.runtimeGeneration = next.runtimeGeneration;
    item.originalSha256 = next.originalSha256;
    job.activeInstall = { name: item.name, requestId: job.id, recovery: false };
    await service.identities.prepare({ ...service.recoveryFor(item.name), dispatchStarted: true });
    if (service.fingerprint((await service.snapshot()).bundles.find(value => value.name === item.name)) !== item.fingerprint) {
        item.status = 'skipped';
        item.diagnostic = 'state-changed';
        return true;
    }

    try {
        item.wslDispatchStarted = true;
        const installed = await service.hostStep(item, () => service.manager.installBundle(next.archivePath, {
            enabled: item.enabled,
            saveExact: true,
            expected: { name: item.name, version: item.to },
            requestId: job.id,
        }));
        if (!completeWslReply(installed)) {
            item.result = unknownWsl(item);
            return true;
        }
        const checked = await service.verifyInstalled(item, item.nextReference, await verifyWslGeneration(service, item, next, installed));
        if (checked.application === 'unknown' || checked.error?.code === 'installed-state-mismatch') {
            item.result = unknownWsl(item, 'Applied WSL source/files or Host state could not be verified');
            return true;
        }
        item.result = await service.completeResult(checked);
        if (checked.application === 'applied') {
            item.status = 'updated';
            return false;
        }
    } catch (error) {
        item.result = unknownWsl(item, service.redact(String(error.message ?? error)));
        return true;
    }

    item.status = item.result.application === 'restart-required' ? 'restart-required' : 'failed';
    // Recovery also uses an independent old-generation path and does not
    // expose the base-provider gap created by removing the selected bundle.
    try {
        const observed = (await service.snapshot()).bundles.find(bundle => bundle.name === item.name);
        if (observed?.installed && !await service.ownedTarget(item) && service.fingerprint(observed) !== item.fingerprint) {
            item.restore = { application: 'failed', diagnostic: 'external-target-not-restored' };
            return true;
        }
        job.activeInstall = { name: item.name, requestId: randomUUID(), recovery: true };
        if (observed?.installed && await service.ownedTarget(item)) {
            await service.stager.verifyInstalledArchive(item.nextReference, await service.resolvePackage(item.name));
        }
        const targetVerification = item.verification;
        const restored = await service.hostStep(item, () => service.manager.installBundle(previous.archivePath, {
            enabled: item.enabled,
            saveExact: true,
            expected: { name: item.name, version: item.from },
            requestId: job.activeInstall.requestId,
        }));
        if (!completeWslReply(restored)) {
            item.restore = unknownWsl(item);
            return true;
        }
        item.restore = await service.completeResult(await service.verifyInstalled(
            item,
            item.previousReference,
            await verifyWslGeneration(service, { ...item, to: item.from }, previous, restored),
        ));
        if (item.restore.error?.code === 'installed-state-mismatch') {
            item.restore = unknownWsl(item, 'Applied WSL recovery identity was not verified');
        }
        item.restoreVerification = item.verification;
        item.verification = targetVerification;
    } catch (error) {
        item.restore = unknownWsl(item, service.redact(String(error.message ?? error)));
    }
    return true;
}
