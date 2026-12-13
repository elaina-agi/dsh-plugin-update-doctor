import { randomUUID } from 'node:crypto';
import { PUBLIC_REGISTRY } from './source.js';

const KNOWN = ['applied', 'failed', 'cancelled', 'restart-required', 'overridden'];
const known = result => result && typeof result === 'object' && KNOWN.includes(result.application);

/**
 * Replace a structural bundle — one whose patch disables or reshapes existing
 * Host rows — without deselecting it first. The Host's remove-then-install path
 * restores the base providers such a bundle suppresses, and their concurrent
 * re-registration is the duplicate-service race. Installing the exact new
 * archive over the running one keeps that gap closed.
 *
 * Nothing is judged about the new version here: the archive was identified,
 * integrity-checked and minimally guarded while staging. A failure is undone by
 * installing the exact previous archive over the target.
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
        await restore(service, job, item, previous);
        return true;
    }
    if (!known(installed)) {
        item.result = { application: 'unknown', error: { code: 'structural-outcome-unknown', diagnostic: 'The Host returned no complete result for the structural install.' } };
        item.status = 'unknown';
        await restore(service, job, item, previous);
        return true;
    }
    const checked = await service.verifyInstalled(item, item.nextReference, installed);
    item.result = await service.completeResult(checked);
    if (checked.application === 'applied') { item.status = 'updated'; job.activeInstall = null; return false; }
    item.status = checked.application === 'restart-required' ? 'restart-required' : 'failed';
    await restore(service, job, item, previous);
    return true;
}

/** Undo by installing the exact previous archive over the target; never remove first. */
async function restore(service, job, item, previous) {
    try {
        job.activeInstall = { name: item.name, requestId: randomUUID(), recovery: true };
        const restored = await service.hostStep(item, () => service.manager.installBundle(previous.archivePath, {
            enabled: item.enabled,
            saveExact: true,
            expected: { name: item.name, version: item.from },
            requestId: job.activeInstall.requestId,
        }));
        const result = await service.verifyInstalled({ ...item, to: item.from }, item.previousReference, restored);
        item.restore = await service.completeResult(result);
        if (item.restore.application === 'applied') item.status = item.status === 'restart-required' ? 'restart-required' : 'failed';
    } catch (error) {
        item.restore = { application: 'unknown', error: { code: 'structural-restore-unknown', diagnostic: service.redact(String(error?.message ?? error)) } };
    } finally { job.activeInstall = null; }
}
