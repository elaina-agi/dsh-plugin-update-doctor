import { randomUUID } from 'node:crypto';
import { capabilityDelta } from './online.js';
import { PUBLIC_REGISTRY } from './source.js';
import { canonicalJsonValue } from './fs-safe.js';
import { clearPendingRestart, readPendingRestart, readRestartResult } from './restart-lane.js';
import { performUnionGeneration, persistUnionOutcome } from './union-service.js';

const fail = code => { throw Object.assign(new Error(code), { code }); };
const pending = status => status && (['queued', 'running', 'unknown'].includes(status.phase) || ['restart-required', 'unknown'].includes(status.outcome));
const reasonOf = (error, fallback) => /^[a-z][a-z0-9-]{0,95}$/.test(error?.code ?? error?.message ?? '')
    ? error.code ?? error.message : fallback;
const same = (a, b) => JSON.stringify(canonicalJsonValue(a)) === JSON.stringify(canonicalJsonValue(b));

/** Owns confirmation and fresh-Host dispatch. The journal never calls the manager,
 * and the ordinary hot-update lane never admits a compacted pair. */
export class UnionRestartCoordinator {
    constructor(service, queue) {
        Object.assign(this, { service, queue, ticket: null });
    }
    async status() {
        if (this.resumeWarning) return { phase: 'unknown', reason: this.resumeWarning };
        try { return await this.queue.status(); }
        catch { return { phase: 'unknown', reason: 'union-restart-record-invalid' }; }
    }
    async assertNoPending() {
        if (pending(await this.status())) fail('union-restart-pending');
    }
    assertIdle() {
        const { service } = this;
        if (service.closed || service.busy || service.external.size) fail('busy');
        if (service.identities.warning) fail('identity-store-unverified');
    }
    candidate(item, bundle, reference) {
        if (!this.queue.runtime || !this.service.taskGate || !this.service.hmrAvailable
            || typeof this.service.verifyRunningGeneration !== 'function' || !bundle?.installed || !bundle.removable
            || bundle.error || bundle.official || bundle.readOnlyReason || bundle.availability !== 'profile'
            || item?.updateStatus !== 'blocked' || item.versionStatus !== 'available' || item.registry !== PUBLIC_REGISTRY
            || item.reasons?.length !== 1 || item.reasons[0] !== 'union-retention-limit'
            || reference?.runtimeGeneration?.routePolicy !== 2 || this.service.recoveryFor(bundle.name)) return null;
        return { from: bundle.version, to: item.latestVersion };
    }
    async prepare(name, version, signal) {
        if (this.preparing) fail('busy');
        this.preparing = true;
        try { return await this.prepareExactOffer(name, version, signal); }
        finally { this.preparing = false; }
    }
    async prepareExactOffer(name, version, signal) {
        const { service } = this;
        service.validateName(name);
        if (!this.queue.runtime) fail('union-restart-unavailable');
        this.ticket = null;
        this.assertIdle();
        await this.assertNoPending();
        await service.selfUpdate?.assertNoPending();
        if (await readPendingRestart(service.restartRoot, { strict: true })) fail('restart-handoff-pending');
        const scan = await service.scan(signal, { selectedNames: new Set([name]) });
        const { bundles } = await service.snapshot();
        const bundle = bundles.find(value => value.name === name);
        const current = service.lineageOf(bundle);
        const offer = this.candidate(scan.items.find(value => value.name === name), bundle, current);
        if (!offer || offer.to !== version) fail('version-not-admitted');
        const fingerprint = service.fingerprint(bundle);
        let pair;
        try {
            pair = await service.unionStager.stageCompactPair({ name, from: offer.from, to: offer.to,
                origin: PUBLIC_REGISTRY, packageDirectory: await service.resolvePackage(name), knownReference: current, signal });
        } catch (error) {
            if (signal?.aborted) throw error;
            throw service.transferFailure?.(error, 'archive') ?? error;
        }
        const nextReference = service.unionStager.reference(pair.next), previousReference = service.unionStager.reference(pair.previous);
        const plan = { name, from: offer.from, to: offer.to, enabled: bundle.enabled === true, fingerprint,
            baseline: pair.baseline, nextReference, previousReference, contractDigest: nextReference.runtimeGeneration.contractDigest,
            runtimeVersion: service.runtimeVersion };
        await this.validateCurrent(plan, signal);
        await this.assertNoPending();
        this.assertIdle();
        const ticket = randomUUID(), expiresAt = service.now() + 120_000;
        this.ticket = { ticket, expiresAt, plan };
        return { name, ...offer, ticket, expiresAt: new Date(expiresAt).toISOString() };
    }
    async validateCurrent(plan, signal) {
        const { service } = this;
        if (service.closed || service.external.size || service.identities.warning) fail('state-changed');
        if (plan.runtimeVersion !== service.runtimeVersion || !service.hmrAvailable) fail('union-restart-runtime-changed');
        const { bundles, rows } = await service.snapshot();
        const bundle = bundles.find(value => value.name === plan.name);
        const current = service.lineageOf(bundle);
        if (!bundle?.installed || !bundle.removable || bundle.error || bundle.readOnlyReason || bundle.official
            || bundle.availability !== 'profile' || service.fingerprint(bundle) !== plan.fingerprint
            || current?.archiveKey !== plan.baseline.reference.archiveKey || current.sha256 !== plan.baseline.reference.sha256
            || service.recoveryFor(plan.name)) fail('state-changed');
        const ownedRows = new Set((bundle.rows ?? []).map(row => row.rowId));
        if (plan.nextReference.rows.some(row => rows.some(live => live.patchId === row.id && !ownedRows.has(row.id)))) fail('row-id-collision');
        if (capabilityDelta(current, plan.nextReference).length) fail('unsafe-runtime-update');
        const directory = await service.resolvePackage(plan.name);
        await service.unionStager.verifyBaseline(plan.baseline, directory, signal);
        if (!service.expectedHostState(bundle, rows, current.rows).verified
            || await service.verifyRunningGeneration(directory, current, { enabled: plan.enabled, packageName: plan.name }) !== true) {
            fail('union-restart-current-unverified');
        }
        signal?.throwIfAborted();
        return directory;
    }
    async confirm(ticket, signal) {
        const { service } = this;
        const prepared = this.ticket;
        if (!prepared || ticket !== prepared.ticket) fail('stale-confirmation');
        this.ticket = null;
        if (service.now() >= prepared.expiresAt) fail('stale-confirmation');
        await service.selfUpdate?.assertNoPending();
        await this.assertNoPending();
        this.assertIdle();
        const gate = { package: prepared.plan.name, phase: 'preparing' };
        service.busy = gate;
        try {
            if (await readPendingRestart(service.restartRoot, { strict: true })) fail('restart-handoff-pending');
            await this.validateCurrent(prepared.plan, signal);
            if (service.closed || service.external.size) fail('state-changed');
            const status = await this.queue.enqueue(prepared.plan);
            service.tickets.clear();
            return status;
        } finally { if (service.busy === gate) service.busy = null; }
    }
    cancel(id) { return this.queue.cancel(id); }
    async resume(verifyHandoff) {
        const { service } = this;
        if (service.closed) return;
        this.assertIdle();
        const job = { package: '(restart)', phase: 'running', controller: new AbortController(), record: { operation: 'union-restart' } };
        service.busy = job;
        job.work = (async () => {
            const marker = await readPendingRestart(service.restartRoot, { strict: true });
            if (marker) {
                let result;
                if (marker.queueId) {
                    const saved = await this.queue.read();
                    const plan = saved?.id === marker.queueId ? saved.plan : null;
                    if (!plan || marker.installMode !== 'union-generation' || plan.name !== marker.name || plan.from !== marker.from
                        || plan.to !== marker.to || plan.enabled !== marker.enabled || !same(plan.nextReference, marker.nextReference)
                        || !same(plan.previousReference, marker.previousReference) || !same(plan.baseline.reference, marker.superseded)
                        || !same(plan.nextReference.rows, marker.rows)) fail('union-restart-record-invalid');
                    const settled = await readRestartResult(service.restartRoot);
                    if (saved.phase === 'finished' && ['applied', 'rolled-back', 'unknown'].includes(saved.outcome)
                        && settled?.queueId === marker.queueId && settled.outcome === saved.outcome) {
                        await clearPendingRestart(service.restartRoot);
                        result = settled;
                    } else {
                        if (!await this.queue.canVerifyHandoff(marker.queueId)) return;
                        const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(240_000)]);
                        result = await service.taskGate.run(async gateSignal => {
                            gateSignal.throwIfAborted();
                            if (service.closed || service.external.size) fail('busy');
                            return verifyHandoff(marker, evidence => this.queue.finish(marker.queueId, {
                                outcome: evidence.outcome, reason: evidence.reason, verifiedHandoff: true,
                            }), gateSignal);
                        }, { signal });
                    }
                } else result = await verifyHandoff(marker);
                if (result?.outcome === 'applied') await service.unionRetention?.collect();
                return result;
            }
            const request = await this.queue.claim();
            if (request) await this.execute(job, request);
            else if ((await this.status())?.outcome !== 'unknown') await service.unionRetention?.collect();
        })();
        try {
            const result = await job.work;
            this.resumeWarning = null;
            return result;
        } catch (error) {
            this.resumeWarning = reasonOf(error, 'union-restart-resume-failed');
            throw error;
        } finally { if (service.busy === job) service.busy = null; }
    }
    async execute(job, { id, plan }) {
        const { service } = this;
        job.id = id;
        job.package = plan.name;
        const item = { ...plan, status: 'preparing', registry: PUBLIC_REGISTRY, installMode: 'union-generation', queueId: id };
        let outcome = 'failed', reason;
        try {
            await service.selfUpdate?.assertNoPending();
            const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(240_000)]);
            const [next, previous] = await Promise.all([
                service.unionStager.reopen(plan.nextReference, signal), service.unionStager.reopen(plan.previousReference, signal),
            ]);
            await service.taskGate.run(async gateSignal => {
                const directory = await this.validateCurrent(plan, gateSignal);
                const locks = await service.probeLocks(directory, { signal: gateSignal });
                if (locks.files?.some(file => file.probe === 'sharing-violation')) fail('file-sharing-conflict-observed');
                gateSignal.throwIfAborted();
                if (service.closed || service.external.size) fail('state-changed');
                const recovery = { id: randomUUID(), failedBatchId: id, name: plan.name, from: plan.from, to: plan.to,
                    enabled: plan.enabled, previous: plan.previousReference, next: plan.nextReference, registry: PUBLIC_REGISTRY,
                    installMode: 'union-generation', status: 'prepared', expectedFingerprint: plan.fingerprint };
                await service.identities.prepare(recovery);
                try { await performUnionGeneration(service, job, item, next, previous, gateSignal); }
                catch (error) {
                    if (!item.unionDispatchStarted) item.status = 'skipped';
                    else { item.status = 'unknown'; item.unionOutcomeUnknown = true; }
                    reason = reasonOf(error, 'union-restart-update-failed');
                }
                const { bundles } = await service.snapshot();
                await persistUnionOutcome(service, job, item, bundles.find(bundle => bundle.name === plan.name), service.recoveryFor(plan.name));
                outcome = item.restartHandoff ? 'restart-required' : item.status === 'updated' && item.unionIdentityVerified ? 'applied'
                    : item.status === 'updated' || item.status === 'unknown' || item.unionOutcomeUnknown ? 'unknown' : 'failed';
                reason ??= reasonOf(item.result?.error, outcome === 'failed' ? 'union-restart-update-failed' : undefined);
            }, { signal, taskPolicy: 'wait-for-idle' });
        } catch (error) {
            outcome = item.restartHandoff ? 'restart-required' : item.unionDispatchStarted ? 'unknown' : 'failed';
            reason = reasonOf(error, 'union-restart-update-failed');
        }
        await this.queue.finish(id, { outcome, reason });
        if (outcome === 'applied') await service.unionRetention?.collect();
    }
}
