import { lstat } from 'node:fs/promises';
import { PUBLIC_REGISTRY, approvedPublicRegistry } from './source.js';
import { boundedFile } from './file-read.js';
import { atomicWriteFile } from './fs-safe.js';

const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?$/;
const SHA = /^[a-f0-9]{64}$/;
const KEY = /^[A-Za-z0-9-]+\/package\.tgz$/;
const SCHEMA = 8;
const encode = value => JSON.stringify(value, null, 2);

/**
 * Current install/recovery identities are separate from the rotating diagnostic log.
 *
 * Only published-archive references are stored. A record written by an earlier
 * build that described a rewritten local generation cannot be re-verified — those
 * bytes no longer exist — so it is read as a legacy reference: the version and the
 * staged published archive still identify the install, but its bytes are never
 * compared with the installed tree.
 */
export class IdentityStore {
    constructor(path, { maxBytes = 2_000_000, maxPackages = 256, maxRecoveries = 80 } = {}) {
        Object.assign(this, { path, maxBytes, maxPackages, maxRecoveries });
        this.installed = new Map(); this.recoveries = new Map(); this.rollbacks = new Map();
        this.warning = null; this.chain = Promise.resolve();
    }
    async load() {
        try {
            const info = await lstat(this.path);
            if (!info.isFile() || info.isSymbolicLink() || info.size > this.maxBytes) throw Error('identity-file-untrusted');
            const parsed = JSON.parse((await boundedFile(this.path, this.maxBytes)).toString('utf8'));
            if (![1, 2, 3, 4, 5, 6, 7, 8].includes(parsed.schemaVersion) || !Array.isArray(parsed.installed) || !Array.isArray(parsed.recoveries)) throw Error('identity-format');
            if (parsed.rollbacks !== undefined && !Array.isArray(parsed.rollbacks)) throw Error('identity-format');
            if (parsed.installed.length > this.maxPackages || parsed.recoveries.length > this.maxRecoveries || (parsed.rollbacks?.length ?? 0) > this.maxPackages) throw Error('identity-count-limit');
            for (const item of parsed.installed) {
                const value = this.legacyArchive(item) ?? item;
                if (this.admissible(value)) this.installed.set(value.name, value);
            }
            for (const item of parsed.recoveries) if (this.admissibleRecovery(item)) this.recoveries.set(item.name, item);
            for (const item of parsed.rollbacks ?? []) if (this.admissibleRollback(item)) this.rollbacks.set(item.name, item);
        } catch (error) { if (error.code !== 'ENOENT') this.warning = 'identity-read-failed'; }
    }
    /** A rewritten generation from an older build becomes a legacy published-archive reference. */
    legacyArchive(value) {
        if (!value || value.runtimeGeneration == null) return null;
        const { runtimeGeneration, ...rest } = value;
        const legacy = { ...rest, legacy: true };
        try { this.validateArchive(legacy); return legacy; } catch { return null; }
    }
    admissible(value) {
        try { this.validateArchive(value); return true; } catch { return false; }
    }
    admissibleRecovery(value) {
        try { this.validateRecovery(value); return true; } catch { return false; }
    }
    admissibleRollback(value) {
        try { this.validateRollback(value); return true; } catch { return false; }
    }
    validateArchive(value) {
        if (!value || !NAME.test(value.name ?? '') || !VERSION.test(value.version ?? '') || value.origin !== PUBLIC_REGISTRY
            || !KEY.test(value.archiveKey ?? '') || !SHA.test(value.sha256 ?? '') || !SHA.test(value.originalSha256 ?? '')
            || typeof value.integrity !== 'string' || !value.integrity.startsWith('sha512-')) throw Error('identity-archive-invalid');
        if (value.runtimeGeneration != null) throw Error('identity-generation-unsupported');
        if (value.legacy !== undefined && value.legacy !== true) throw Error('identity-generation-unsupported');
        if (!value.manifest || value.manifest.name !== value.name || value.manifest.version !== value.version || !Array.isArray(value.rows) || value.rows.length > 200) throw Error('identity-archive-manifest');
    }
    validateInstalled(value) { this.validateArchive(value); }
    validateRecovery(value) {
        if (!value || !NAME.test(value.name ?? '') || typeof value.id !== 'string' || value.id.length > 128 || typeof value.failedBatchId !== 'string' || value.failedBatchId.length > 128
            || !VERSION.test(value.from ?? '') || !VERSION.test(value.to ?? '') || typeof value.enabled !== 'boolean'
            || !['prepared', 'failed', 'unknown'].includes(value.status) || typeof value.expectedFingerprint !== 'string' || value.expectedFingerprint.length > 200_000) throw Error('identity-recovery-invalid');
        if (value.installMode !== undefined && !['archive','registry-spec','registry-migration'].includes(value.installMode)) throw Error('identity-recovery-mode-invalid');
        if(value.registry!==undefined&&!approvedPublicRegistry(value.registry))throw Error('identity-recovery-mode-invalid');
        // Absent and explicitly-unavailable graph evidence are both legitimate: a package
        // whose installed tree could not be inspected records `null`, not a broken object.
        if(value.dependencyGraph!=null&&(!SHA.test(value.dependencyGraph.digest??'')||!Array.isArray(value.dependencyGraph.packages)||value.dependencyGraph.packages.length>64||!Array.isArray(value.dependencyGraph.edges)||value.dependencyGraph.edges.length>256))throw Error('identity-recovery-mode-invalid');
        if (value.dispatchStarted !== undefined && typeof value.dispatchStarted !== 'boolean') throw Error('identity-recovery-mode-invalid');
        this.validateArchive(value.previous); this.validateArchive(value.next);
        if (value.previous.name !== value.name || value.next.name !== value.name || value.previous.version !== value.from || value.next.version !== value.to) throw Error('identity-recovery-target');
    }
    validateRollback(value) {
        if (!value || !NAME.test(value.name ?? '') || typeof value.id !== 'string' || !value.id || value.id.length > 128
            || typeof value.batchId !== 'string' || !value.batchId || value.batchId.length > 128
            || !VERSION.test(value.from ?? '') || !VERSION.test(value.to ?? '') || value.from === value.to
            || typeof value.enabled !== 'boolean' || typeof value.structural !== 'boolean'
            || !['archive', 'registry-spec'].includes(value.installMode)
            || typeof value.expectedFingerprint !== 'string' || !value.expectedFingerprint || value.expectedFingerprint.length > 200_000
            || typeof value.updatedAt !== 'string' || value.updatedAt.length > 64) throw Error('identity-rollback-invalid');
        if (value.registry !== undefined && !approvedPublicRegistry(value.registry)) throw Error('identity-rollback-mode-invalid');
        this.validateArchive(value.previous);
        if (value.previous.name !== value.name || value.previous.version !== value.from) throw Error('identity-rollback-target');
    }
    document(installed = this.installed, recoveries = this.recoveries, rollbacks = this.rollbacks) {
        return { schemaVersion: SCHEMA, installed: [...installed.values()], recoveries: [...recoveries.values()], rollbacks: [...rollbacks.values()] };
    }
    async change(fn) {
        // Refuse writes when the persisted store could not be read (unverified disk state),
        // but allow recovery from a transient write failure where in-memory state stays intact.
        if (this.warning && this.warning !== 'identity-write-failed') throw Error('identity-store-unverified');
        const work = this.chain.then(async () => {
            const installed = new Map(this.installed), recoveries = new Map(this.recoveries), rollbacks = new Map(this.rollbacks);
            fn(installed, recoveries, rollbacks);
            if (installed.size > this.maxPackages || recoveries.size > this.maxRecoveries || rollbacks.size > this.maxPackages) throw Error('identity-capacity-reached');
            const payload = encode(this.document(installed, recoveries, rollbacks));
            if (Buffer.byteLength(payload) > this.maxBytes) throw Error('identity-byte-limit');
            try {
                await atomicWriteFile(this.path, payload, { mode: 0o600, sync: true });
            } catch (error) {
                this.warning = 'identity-write-failed';
                throw error;
            }
            this.installed = installed; this.recoveries = recoveries; this.rollbacks = rollbacks; this.warning = null;
        });
        this.chain = work.catch(() => {}); await work;
    }
    async remember(value) { this.validateInstalled(value); await this.change(installed => installed.set(value.name, structuredClone(value))); }
    async prepare(value) { this.validateRecovery(value); await this.change((_, recoveries) => recoveries.set(value.name, structuredClone(value))); }
    async settle(name, installed, recovery, rollback = undefined) {
        if (installed) this.validateInstalled(installed);
        if (recovery) this.validateRecovery(recovery);
        if (rollback) this.validateRollback(rollback);
        await this.change((current, failed, previous) => {
            if (installed) current.set(name, structuredClone(installed)); else current.delete(name);
            if (recovery) { failed.set(name, structuredClone(recovery)); previous.delete(name); }
            else failed.delete(name);
            if (rollback) previous.set(name, structuredClone(rollback));
            else if (rollback === null) previous.delete(name);
        });
    }
    get(name) { return this.installed.get(name); }
    recovery(name) { return this.recoveries.get(name); }
    rollback(name) { return this.rollbacks.get(name); }
    references() {
        return new Set([
            ...this.installed.values(),
            ...[...this.recoveries.values()].flatMap(value => [value.previous, value.next]),
            ...[...this.rollbacks.values()].map(value => value.previous),
        ].map(value => value.archiveKey));
    }
}
