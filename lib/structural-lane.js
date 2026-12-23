import { randomUUID } from 'node:crypto';
import { PUBLIC_REGISTRY } from './source.js';

const KNOWN = ['applied', 'failed', 'cancelled', 'restart-required', 'overridden'];
const known = result => result && typeof result === 'object' && KNOWN.includes(result.application);
/** Only these two say the replacement did not happen. Unknown and restart-required do not. */
const rejected = result => result === 'failed' || result === 'cancelled';

/**
 * Replace a structural bundle — one whose patch disables or reshapes existing
 * Host rows — without deselecting it first. The Host's remove-then-install path
 * restores the base providers such a bundle suppresses, and their concurrent
 * re-registration is the duplicate-service race. Installing the exact new
 * archive over the running one keeps that gap closed.
 *
 * Nothing is judged about the new version here: the archive was identified,
 * integrity-checked and minimally guarded while staging.
 *
 * Only a *known rejection* is undone. An unknown result is never overwritten
 * (it may have applied), and `restart-required` is finished at the next start by
 * the existing restart handoff instead of being rolled back in this process.
 */
export async function performStructuralUpdate(service, job, item, next, previous) {
    item.origin = PUBLIC_REGISTRY;
    item.archivePath = next.archivePath;
    job.activeInstall = { name: item.name, requestId: job.id, recovery: false };
    const recovery = service.recoveryFor(item.name);
    if (recovery) await service.identities.prepare({ ...recovery, dispatchStarted: true });
    const before = (await service.snapshot()).bundles.find(bundle => bundle.name === item.name);
    if (service.fingerprint(before) !== item.fingerprint) { item.status = 'skipped'; item.diagnostic = 'state-changed'; return true; }
    item.structuralDispatchStarted = true;
    let installed;
    try {
        installed = await service.hostStep(item, () => service.manager.installBundle(next.archivePath, {
            enabled: item.enabled,
            saveExact: true,
            expected: { name: item.name, version: item.to },
            requestId: job.id,
        }));
    } catch (error) {
        item.result = { application: 'unknown', error: { code: 'structural-outcome-unknown', diagnostic: service.redact(String(error?.message ?? error)) } };
        item.status = 'unknown';
        job.activeInstall = null;
        return true;
    }
    if (!known(installed)) {
        item.result = { application: 'unknown', error: { code: 'structural-outcome-unknown', diagnostic: 'The Host returned no complete result for the structural install.' } };
        item.status = 'unknown';
        job.activeInstall = null;
        return true;
    }
    const checked = await service.verifyInstalled(item, item.nextReference, installed);
    item.result = await service.completeResult(checked);
    if (checked.application === 'applied') { item.status = 'updated'; job.activeInstall = null; return false; }
    item.status = checked.application === 'restart-required' ? 'restart-required' : 'failed';
    job.activeInstall = null;
    if (item.status === 'restart-required') {
        // The Host wrote the target and asks for a new process; verify there instead
        // of undoing work the Host says is already in place. Continue the remaining
        // batch when disk bytes verified so multi-plugin batches need only one restart.
        await service.recordRestartHandoff(item, next, 'archive');
        const verifiedOnDisk = checked.changed !== false && item.verification?.package?.status === 'verified';
        return !verifiedOnDisk;
    }
    if (rejected(checked.application)) await restore(service, job, item, previous);
    return true;
}

/** Undo by installing the exact previous archive over the target; never remove first. */
async function restore(service, job, item, previous) {
    // The target's own verification belongs to the target; the restore gets its own slot.
    const targetVerification = item.verification;
    try {
        job.activeInstall = { name: item.name, requestId: randomUUID(), recovery: true };
        const restored = await service.hostStep(item, () => service.manager.installBundle(previous.archivePath, {
            enabled: item.enabled,
            saveExact: true,
            expected: { name: item.name, version: item.from },
            requestId: job.activeInstall.requestId,
        }));
        // `verifyInstalled` writes its evidence onto the item it is given, so the restore
        // needs its own copy: reading `item.verification` here would keep the target's.
        const restoredItem = { ...item, to: item.from };
        const verified = await service.verifyInstalled(restoredItem, item.previousReference, restored);
        item.restoreVerification = restoredItem.verification;
        item.verification = targetVerification;
        item.restore = await service.completeResult(verified);
    } catch (error) {
        item.verification = targetVerification;
        item.restore = { application: 'unknown', error: { code: 'structural-restore-unknown', diagnostic: service.redact(String(error?.message ?? error)) } };
    } finally { job.activeInstall = null; }
}
