import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPendingRestart } from './restart-lane.js';

function localPath(spec, directory, home) {
    if (typeof spec !== 'string') return null;
    const match = /(?:^|@)(file:|link:)(.*)$/s.exec(spec);
    if (!match) return isAbsolute(spec) ? spec : null;
    const [, protocol, path] = match;
    if (protocol === 'file:' && path.startsWith('//')) return fileURLToPath('file:' + path);
    return /^~[\\/]/.test(path) ? resolve(home, path.slice(2)) : resolve(directory, path);
}

function protectPath(root, location, keys) {
    const local = relative(root, location);
    if (isAbsolute(local) || local.split(sep).includes('..')) return true;
    if (!local) return false; // A link to the archive root may expose every stage.
    const [stage] = local.split(sep);
    keys.add(`${stage.toLowerCase()}/package.tgz`);
    return true;
}

function planReferences(plan) {
    return [plan?.nextReference, plan?.previousReference, plan?.currentReference, plan?.baseline?.reference];
}

/** Retention only works from identities positively superseded by a verified Union
 * update. A stage not in that ledger is not a delete candidate, even if it looks old. */
export class UnionArchiveRetention {
    constructor(service, guard) {
        this.service = service;
        this.guard = guard;
    }
    async remember(installed, rollback, superseded) {
        const { service } = this;
        try {
            await service.unionStager.reopen(rollback);
            await service.identities.recordUnionSuccess(installed, rollback, superseded);
        } catch {
            // Maintenance must not change the observed installation outcome. The old
            // archives remain untouched when the new rollback cannot be recorded.
            service.retentionWarning = 'union-retention-unverified';
            await service.identities.settle(installed.name, installed, null);
        }
    }
    async collect() {
        const { service, guard } = this;
        if (!guard || service.closed || service.external.size || service.identities.warning
            || !service.identities.unionRetention.size) return;
        try {
            await guard.withProfileLock(async () => {
                if (service.closed || service.external.size || await readPendingRestart(service.restartRoot, { strict: true })) return;
                const queue = await service.unionRestart?.queue.read();
                const protectedKeys = service.identities.references();
                const protect = reference => { if (reference?.archiveKey) protectedKeys.add(reference.archiveKey); };
                if (queue && (queue.phase !== 'finished' || ['unknown', 'restart-required'].includes(queue.outcome))) {
                    for (const reference of planReferences(queue.plan)) protect(reference);
                }
                for (const { plan } of service.tickets.values()) {
                    if (Date.parse(plan.expiresAt) > service.now()) for (const item of plan.items ?? []) {
                        for (const reference of planReferences(item)) protect(reference);
                    }
                }
                for (const job of service.jobs.values()) if (job.phase !== 'finished') {
                    for (const item of job.record.items ?? []) for (const reference of planReferences(item)) protect(reference);
                }
                const { root } = service.unionStager;
                if (service.retentionWarning === 'union-retention-cleanup-deferred') service.retentionWarning = null;
                // The official bundle list doesn't include all saved dependencies.
                // Use both that API and the profile manifest while its writer lock is held.
                const { bundles } = await service.snapshot();
                const specs = [...guard.dependencySpecs(), ...bundles.map(bundle => bundle.source)];
                for (const spec of specs) {
                    const path = localPath(spec, service.profile.dir, service.profile.home);
                    if (!path) continue;
                    for (const location of [path, await realpath(path).catch(error => {
                        if (error.code === 'ENOENT') return path;
                        throw error;
                    })]) {
                        if (!protectPath(root, location, protectedKeys)) return;
                    }
                }
                for (const { name, retired } of service.identities.unionRetention.values()) {
                    const bundle = bundles.find(value => value.name === name);
                    if (!bundle?.installed || service.identities.recovery(name) || !service.lineageOf(bundle)) continue;
                    for (const reference of retired) {
                        if (protectedKeys.has(reference.archiveKey)) continue;
                        try {
                            const pruned = await service.unionStager.retire(reference, () => !service.closed && !service.external.size
                                && !service.identities.warning && !service.identities.references().has(reference.archiveKey));
                            if (pruned) await service.identities.forgetRetiredUnionArchive(name, reference.archiveKey);
                        } catch {
                            service.retentionWarning = 'union-retention-cleanup-deferred';
                        }
                    }
                }
            });
        } catch {
            service.retentionWarning = 'union-retention-cleanup-deferred';
        }
    }
}
