import { randomUUID, createHash } from 'node:crypto';
import { readFile, lstat, realpath } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join, relative, isAbsolute, sep, basename, dirname, normalize } from 'node:path';
import { makeRedactor } from './redact.js';
import { HistoryStore } from './history.js';
import { bundleState, classify } from './diagnosis.js';
import { scanUpdates, onlineSafety, capabilityDelta, sanitizeIncompatible } from './online.js';
import { IdentityStore } from './identity.js';
import { PUBLIC_REGISTRY, PUBLIC_MIRROR, publicRegistry, approvedPublicRegistry, registryOrigin, archiveKey, readRegistryVersions } from './source.js';
import { dependencyDeclaration, inspectDependencyGraph, assertSameDependencyGraph } from './dependency-policy.js';
import { verifyRegistryInstalled, performRegistryUpdate, performMigration, performRegistryRecovery, persistRegistryOutcome } from './ordinary-lane.js';
import { installedFootprint, isDerivedGeneration, isStructural } from './structural.js';
import { performStructuralUpdate } from './structural-lane.js';
import { appendPendingRestart, readPendingRestart, readPendingRestarts, readRestartResult, resumePendingRestart } from './restart-lane.js';
import { buildReport, diagnosticText, reportOperations } from './report.js';
import { FailureLog } from './failure-log.js';
import { archiveIsOriginal, manualArchiveSupported, manualCandidate, manualCommands, sameLocalSource } from './manual-update.js';
import { elapsedMs, timingFacts } from './timings.js';
import { parseProxyUrl, testProxyConnectivity } from './proxy.js';

const DOCTOR_VERSION = (() => { try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version; } catch { return 'unknown'; } })();

const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ERROR_CODE = /^[a-z][a-z0-9_-]{0,100}$/i;
const COMPLETE_APPLICATIONS = new Set(['applied', 'failed', 'cancelled', 'restart-required', 'overridden']);
const WAIT_CANCELLED = new Error('waiting-cancelled');
export const SELF = 'dsh-plugin-update-doctor';

function bundleTitle(bundle) {
    const title = bundle?.meta?.title;
    if (typeof title === 'string' && title.trim()) return title;
    if (title && typeof title === 'object' && !Array.isArray(title)) {
        for (const preferred of ['zh', 'en']) {
            if (typeof title[preferred] === 'string' && title[preferred].trim()) return title[preferred];
        }
        const first = Object.values(title).find(value => typeof value === 'string' && value.trim());
        if (first) return first;
    }
    return bundle?.name ?? '';
}

export class DoctorService {
    constructor({ manager, profile, runtimeVersion, resolvePackage, probeLocks, statePath, taskGate, stager, manualContext = null, proxy = null, proxyBaseFetch = fetch, proxyTransport = undefined, fastRegistryScan = false, now = () => Date.now() }) {
        Object.assign(this, { manager, profile, runtimeVersion, resolvePackage, probeLocks, now, taskGate, stager, manualContext, proxy, proxyBaseFetch, proxyTransport, fastRegistryScan: fastRegistryScan === true });
        this.redact = makeRedactor({ profileDir: profile.dir, installDir: process.env.DSH_INSTALL_DIR });
        this.store = new HistoryStore(statePath, this.redact);
        this.identities = new IdentityStore(join(dirname(statePath), 'identities.json'));
        this.failureLog = new FailureLog(join(dirname(statePath), 'failures.json'), this.redact);
        this.sourceWarnings = new Map();
        this.manifests = new Map();
        this.structural = new Map();
        this.derived = new Map();
        this.tickets = new Map(); this.jobs = new Map(); this.external = new Set(); this.ownOperations = 0; this.ownOperationIds = new Set(); this.busy = null; this.closed = false;
        this.scanProgress = new Map(); this.scanSequence = 0; this.scanCache = null;
        this.restartRoot = dirname(statePath); this.restartEvidence = null;
    }
    async initialize() {
        await this.store.load(); await this.identities.load(); await this.failureLog.load();
        if (!this.identities.warning && this.identities.recoveries.size) {
            const { bundles } = await this.snapshot();
            for (const recovery of [...this.identities.recoveries.values()]) {
                if (recovery.status !== 'prepared') continue;
                const bundle = bundles.find(value => value.name === recovery.name);
                const key = this.stager?.root ? archiveKey(this.stager.root, bundle?.source) : null;
                if (['registry-spec','registry-migration'].includes(recovery.installMode)) {
                    // A Host result lost across restart is not proof that its registry
                    // update or rollback completed, even when version labels match.
                    if (recovery.dispatchStarted || this.fingerprint(bundle) !== recovery.expectedFingerprint) {
                        await this.identities.settle(recovery.name,null,{...recovery,status:'unknown',expectedFingerprint:this.fingerprint(bundle)});
                    } else await this.identities.settle(recovery.name, recovery.installMode === 'registry-migration' ? this.lineageOf(bundle) : null, null);
                    continue;
                }
                const touched = !bundle?.installed || key === recovery.next.archiveKey || key === recovery.previous.archiveKey;
                if (touched) {
                    try { await this.stager.reopen(recovery.previous); await this.identities.settle(recovery.name, null, { ...recovery, status: 'unknown', expectedFingerprint: this.fingerprint(bundle) }); }
                    catch { this.sourceWarnings.set(recovery.name, 'recovery-archive-unavailable'); }
                } else if (this.fingerprint(bundle) === recovery.expectedFingerprint) await this.identities.settle(recovery.name, this.lineageOf(bundle), null);
            }
        }
    }
    async snapshot() {
        const [bundles, rows] = await Promise.all([this.manager.listBundles(), this.manager.listPlugins()]);
        return { bundles, rows };
    }
    /** Time one official-manager call so the batch can separate our checks from the Host's own work.
     * The first call marks where validation ended; the last completion marks where it resumes. */
    async hostStep(item, operation) {
        const clock = () => typeof this.now === 'function' ? this.now() : Date.now();
        if (item && item.hostStartedAt === undefined) item.hostStartedAt = clock();
        this.ownOperations += 1;
        try { return await operation(); }
        finally {
            this.ownOperations = Math.max(0, this.ownOperations - 1);
            if (item) item.hostFinishedAt = clock();
        }
    }
    async reopenReference(reference, options) { return this.stager.reopen(reference, options); }
    async verifyReference(reference, directory) { return this.stager.verifyInstalledArchive(reference, directory); }
    /** Read whether this profile already grants an exact-version exemption for the runtime. */
    async hasVersionExemption(name, version, runtimeVersion = this.runtimeVersion) {
        if (typeof this.manager?.listVersionExemptions !== 'function') return false;
        try {
            const listed = await this.manager.listVersionExemptions();
            const key = `${name}@${version}`;
            const runtimes = listed?.exemptions && Object.hasOwn(listed.exemptions, key) ? listed.exemptions[key] : null;
            return Array.isArray(runtimes) && runtimes.includes(runtimeVersion);
        } catch {
            return false;
        }
    }
    /** A record written by a build that stored a rewritten generation cannot match the
     * published bytes any more, because that rewrite is gone. It is still usable as a
     * rollback *target* (the published archive is re-downloaded), but it is no longer
     * evidence about the installed tree. */
    isLegacyGeneration(reference) { return reference?.runtimeGeneration != null || reference?.legacy === true; }
    /** Open an archive reference for use as a rollback target. A record from a build that
     * stored a rewritten generation is re-staged from the public registry, because that
     * rewrite no longer exists; its version identifies the published archive. */
    async openArchive(reference, signal, { allowIncompatible = false } = {}) {
        if (!this.isLegacyGeneration(reference)) return this.stager.reopen(reference, { allowIncompatible });
        return this.stager.stage(reference.name, reference.version, { signal, origin: PUBLIC_REGISTRY, allowIncompatible });
    }
    lineageOf(bundle) {
        if(!bundle)return null;
        const known = this.identities.get(bundle.name), root = this.stager?.root;
        if (!known || !root || known.version !== bundle.version || known.origin !== PUBLIC_REGISTRY) return null;
        return archiveKey(root, bundle.source) === known.archiveKey ? known : null;
    }
    /** A recorded published archive is replaced by the exact archive the panel reviewed,
     * even though the Host itself cannot refetch an npm spec over it. */
    admissionUpdate(bundle) { return this.lineageOf(bundle) ? 'registry' : bundle?.update; }
    recoveryFor(name) { return this.identities.recovery(name); }
    rollbackFor(name) { return this.identities.rollback?.(name); }
    summary(bundle, rows, manifest = this.manifests.get(bundle?.name), pendingRestartNames = null) {
        const observed = bundleState(bundle, rows);
        let sourceKind = bundle.update ?? (bundle.source?.startsWith('link:') || bundle.source?.startsWith('file:') ? 'local' : 'other');
        const lineage = this.lineageOf(bundle);
        if (lineage) sourceKind = 'registry';
        const reasons = [];
        if(this.identities.warning)reasons.push('identity-store-unverified');
        // A recorded published-archive identity keeps the install updatable even though its
        // source is a staged archive, not an npm spec: the update installs the exact published
        // archive the panel reviewed, and migration back to the npm spec stays available.
        // The one install this cannot reach is an older updater's rewritten generation: its
        // running entries were loaded from generated files the published package does not
        // ship, so replacing the directory fails to activate them in this process.
        const derivedInstall = this.derived.get(bundle.name) === true;
        if (derivedInstall) reasons.push('legacy-derived-generation-requires-reinstall');
        if (bundle.name === SELF) reasons.push('self-update-blocked');
        if (!bundle.removable || bundle.readOnlyReason) reasons.push('management-or-shipped-bundle');
        if (sourceKind !== 'registry') reasons.push('registry-updates-only');
        if (!bundle.installed) reasons.push('not-profile-installed');
        const recovery = this.recoveryFor(bundle.name);
        // A lost result is never ambiguous evidence for one lane only: whatever wrote the
        // package, an unknown outcome blocks another update and offers no recovery target.
        const registryRecovery = ['registry-spec','registry-migration'].includes(recovery?.installMode);
        const unknownRecovery = recovery?.status === 'unknown';
        const pendingRestart = pendingRestartNames?.has(bundle.name) === true;
        if (unknownRecovery || (registryRecovery && recovery.status === 'prepared' && recovery.dispatchStarted)) {
            reasons.push(pendingRestart ? 'restart-handoff-pending' : registryRecovery ? 'registry-update-outcome-unknown' : 'update-outcome-unknown');
        } else if (pendingRestart) {
            reasons.push('restart-handoff-pending');
        }
        const matchesRecovery = !!recovery && !['prepared','unknown'].includes(recovery.status) && recovery.expectedFingerprint === this.fingerprint(bundle);
        if (this.sourceWarnings.has(bundle.name)) reasons.push(this.sourceWarnings.get(bundle.name));
        const recoveryAdmitted = matchesRecovery && !this.identities.warning;
        const rollback = this.rollbackFor(bundle.name);
        const rollbackAdmitted = !!rollback && !recovery && !this.identities.warning
            && bundle.name !== SELF && !!bundle.removable && !bundle.readOnlyReason
            && bundle.installed === true && bundle.version === rollback.to
            && rollback.expectedFingerprint === this.fingerprint(bundle);
        return {
            name: bundle.name, title: bundleTitle(bundle), version: bundle.version ?? null,
            sourceKind, registry: lineage?.origin ?? null, doctorArchive:!!lineage, structural: this.structural.get(bundle.name) === true,
            derivedGeneration: derivedInstall,
            installed: bundle.installed, enabled: bundle.enabled,
            state: observed.state, activeRows: observed.activeRows, totalRows: observed.totalRows,
            canUpdate: reasons.length === 0 && sourceKind === 'registry',
            canMigrate: !!lineage && bundle.name !== SELF && !derivedInstall && bundle.removable && !bundle.readOnlyReason && !bundle.error && bundle.availability === 'profile' && !recovery && !this.identities.warning,
            canRestore: bundle.name !== SELF && !!bundle.removable && recoveryAdmitted,
            restoreVersion: recoveryAdmitted ? recovery.from : null, recoveryId: recoveryAdmitted ? recovery.id : null,
            canRollback: rollbackAdmitted,
            rollbackVersion: rollbackAdmitted ? rollback.from : null, rollbackId: rollbackAdmitted ? rollback.id : null,
            reasons,
        };
    }
    /** Read one installed manifest for route selection only; never executes package code. */
    async rememberManifest(name) {
        try {
            const directory = await this.resolvePackage(name);
            const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
            if (manifest?.name === name) {
                this.manifests.set(name, manifest);
                // Whether the installed bundle reshapes existing Host rows decides which
                // update path may be used. Read from the installed patch, not a version list.
                const footprint = await installedFootprint(directory, manifest).catch(() => null);
                this.structural.set(name, isStructural(footprint));
                // An older updater's rewritten generation cannot be replaced in place: the
                // running entries were loaded from files the published package does not ship.
                this.derived.set(name, isDerivedGeneration(footprint));
                return manifest;
            }
        } catch { /* Route selection stays unavailable when the manifest cannot be read. */ }
        return this.manifests.get(name);
    }
    async restartState() {
        const pendingItems = this.restartRoot ? await readPendingRestarts(this.restartRoot) : [];
        return {
            pending: pendingItems[0] ?? null,
            ...(pendingItems.length > 1 ? { pendingItems } : {}),
            last: this.restartEvidence ?? (this.restartRoot ? await readRestartResult(this.restartRoot) : null),
        };
    }
    async list() {
        const { bundles, rows } = await this.snapshot();
        const restart = await this.restartState();
        const pendingNames = new Set((restart.pendingItems ?? (restart.pending ? [restart.pending] : [])).map(entry => entry.name));
        for (const bundle of bundles.filter(item => item.installed)) await this.rememberManifest(bundle.name);
        const visible = bundles.filter(bundle => bundle.installed || bundle.name === SELF).map(bundle => this.summary(bundle, rows, this.manifests.get(bundle?.name), pendingNames));
        for (const [name, recovery] of this.identities.recoveries) if (!visible.some(bundle => bundle.name === name)) {
            const raw = bundles.find(bundle => bundle.name === name);
            const unknownRegistry = ['registry-spec','registry-migration'].includes(recovery.installMode);
            const unknown = recovery.status === 'unknown';
            const matches = recovery.status !== 'prepared' && recovery.expectedFingerprint === this.fingerprint(raw);
            const recoveryBlocked = unknown || this.identities.warning;
            if (matches) visible.push({ name, title: name, version: raw?.version ?? null, installed: false, enabled: false, sourceKind: 'registry', state: 'missing',
                activeRows: 0, totalRows: 0, canUpdate: false, canRestore: name !== SELF && !recoveryBlocked, restoreVersion:recoveryBlocked?null:recovery.from, recoveryId:recoveryBlocked?null:recovery.id,
                reasons:[unknown ? (unknownRegistry?'registry-update-outcome-unknown':'update-outcome-unknown') : 'recorded-recovery-only', ...(this.identities.warning ? ['identity-store-unverified'] : [])] });
        }
        const selfUpdate = await this.selfUpdate?.state();
        return this.redact({ profile: this.profile.name, runtimeVersion: this.runtimeVersion, doctorVersion: DOCTOR_VERSION, selfUpdate, restart,
            bundles: visible,
            busy: this.busy ? { id: this.busy.id, package: this.busy.package, phase: this.busy.phase } : null,
            externalBusy: this.external.size > 0, history: this.store.list().slice(0, 20),
            persistenceWarning: this.store.warning ?? this.identities.warning ?? this.failureLog.warning ?? this.retentionWarning, truncationWarning: this.store.truncationWarning,
            limitations: ['Host activation, package identity and this page\'s synchronization are separate observations.', 'The gate defers new formal steps; Agent setup, tool resolution, prompt assembly and independent workers are not a global execution freeze.', 'Normal registry updates preserve the npm spec through the official Host updater; the Host refetches and uses its existing fallback plan. Preflight archives do not form an exact-archive or atomic replacement.', 'Local archive installations are not silently migrated; recovery uses the exact recorded public archive.', 'Task stopping is optional and requires an additional explicit user confirmation; no process termination, forced unlocking, automatic script approvals or batch version exemptions. Single-plugin incompatible updates require explicit per-version risk confirmation in this panel.', 'Only public npm archives are prepared as evidence; a verified source claim does not prove all Host refetch/dependency transport bytes.'] });
    }
    async diagnose(name) {
        this.validateName(name);
        const { bundles, rows } = await this.snapshot();
        const raw = bundles.find(bundle => bundle.name === name);
        if (!raw) {
            const listed = await this.list(); const bundle = listed.bundles.find(item => item.name === name);
            if (!bundle) throw new DoctorError('unknown-bundle', 'Unknown bundle.');
            return this.redact({ bundle, rows: [], classification: classify({ bundle, record: this.store.list(name)[0] }), history: this.store.list(name).slice(0,12), locks: null });
        }
        const restart = await this.restartState();
        const pendingNames = new Set((restart.pendingItems ?? (restart.pending ? [restart.pending] : [])).map(entry => entry.name));
        const bundle = this.summary(raw, rows, await this.rememberManifest(name), pendingNames);
        const history = this.store.list(name);
        return this.redact({ bundle, rows: bundleState(raw, rows).rows,
            classification: classify({ bundle, record: history[0], restart }), history: history.slice(0, 12), locks: null,
            currentStateIndependentOfHistory: true });
    }
    /** Sanitized diagnostic report a user can paste when reporting a problem. */
    async report(name, operationId) {
        if (name !== undefined && name !== null && name !== '') this.validateName(name);
        const selected = name || null;
        const { bundles, rows } = await this.snapshot();
        const raw = selected ? bundles.find(bundle => bundle.name === selected) : null;
        const restart = await this.restartState();
        const pendingNames = new Set((restart.pendingItems ?? (restart.pending ? [restart.pending] : [])).map(entry => entry.name));
        const subject = raw ? this.summary(raw, rows, await this.rememberManifest(selected), pendingNames) : null;
        const scan = this.scanCache;
        const checked = subject && scan?.items.find(item => item.name === selected);
        // Eligibility from the installed state alone is not a successful check.
        // Old scan evidence stays separate if a different version is now installed.
        if (checked && checked.version === subject.version && checked.canUpdate === false) subject.canUpdate = false;
        const operations = reportOperations(this.store.records, this.jobs.values(), { name: selected, id: operationId });
        const latest = operations[0];
        const recovery = selected ? this.recoveryFor(selected) : null;
        const identity = selected ? this.identities.get(selected) : null;
        const classification = subject ? classify({ bundle: subject, result: latest?.items[0]?.result, record: latest, restart }) : null;
        return this.redact(buildReport({
            generatedAt: new Date(this.now()).toISOString(), doctorVersion: DOCTOR_VERSION, runtimeVersion: this.runtimeVersion,
            host: { node: process.versions.node, electron: process.versions.electron ?? null, platform: process.platform, arch: process.arch },
            profile: this.profile.name,
            persistence: { warning: this.store.warning, truncationWarning: this.store.truncationWarning, failureLogWarning: this.failureLog.warning },
            restart, subject, classification,
            recovery: recovery ? { status: recovery.status, from: recovery.from, to: recovery.to, installMode: recovery.installMode } : null,
            identity: identity ? { version: identity.version, installMode: identity.installMode, status: identity.status } : null,
            scan, name: selected, operations,
            failures: this.failureLog.list(selected ?? undefined).slice(0, 6),
            notes: ['Sanitized diagnostic report; paste it with your feedback. It contains versions, error codes and bounded messages, not package contents, tokens or session data.'],
        }));
    }
    /** Query published versions for one installed bundle. When fastRegistryScan is enabled
     * and the Host's configured registry is an approved public npm origin, fetch the packument
     * directly over HTTP (1 request, honors local proxy, zero pnpm child processes) and still
     * verify before/after Host registry stability. Private or unverified origins fall back to
     * the official Host manager query so existing refusals stay intact. */
    async queryBundleVersions(bundle, signal) {
        if (!bundle) return { status: 'refused', problem: 'not-updatable' };
        if (bundle.update !== 'registry') {
            return this.stager.listVersions(bundle.name, bundle.version, signal, { origin: PUBLIC_REGISTRY });
        }
        if (this.fastRegistryScan && typeof this.stager?.listVersions === 'function' && typeof this.manager?.registries === 'function') {
            const readOrigin = async () => {
                try {
                    const info = await this.manager.registries();
                    return registryOrigin(info?.registry ?? info?.resolved);
                } catch (error) {
                    if (signal?.aborted) throw error;
                    return null;
                }
            };
            const origin = await readOrigin();
            if (approvedPublicRegistry(origin)) {
                let answer;
                try {
                    answer = await this.stager.listVersions(bundle.name, bundle.version, signal, { origin });
                } catch (error) {
                    if (signal?.aborted) throw error;
                    if (this.networkPreflightError(error)) return { status: 'refused', problem: 'network' };
                    return { status: 'refused', problem: 'unknown' };
                }
                const afterOrigin = await readOrigin();
                if (afterOrigin !== origin) return { ...answer, queryReasons: ['registry-origin-changed'] };
                return { ...answer, queryReasons: [] };
            }
        }
        return readRegistryVersions(this.manager, bundle.name, signal);
    }
    async versions(name, signal) {
        this.validateName(name);
        if (name === SELF && this.selfUpdate) return this.redact(await this.selfUpdate.versions(signal));
        const { bundles, rows } = await this.snapshot();
        const bundle = bundles.find(bundle => bundle.name === name);
        if (!bundle || !this.summary(bundle, rows, await this.rememberManifest(name)).canUpdate) throw new DoctorError('not-updatable', 'Only removable profile registry bundles can be updated here.');
        const query = await this.queryBundleVersions(bundle, signal);
        if (query.status === 'listed' && !approvedPublicRegistry(query.registry)) throw new DoctorError('registry-origin-unsupported', 'Only approved public npm query origins are supported; private sources are not migrated.');
        return this.redact(query);
    }
    async locks(name, signal) {
        this.validateName(name);
        const { bundles } = await this.snapshot();
        const bundle = bundles.find(bundle => bundle.name === name);
        if (!bundle?.installed || bundle.availability !== 'profile') throw new DoctorError('not-profile-package', 'File-use checks only inspect an installed profile package.');
        const dir = await this.resolvePackage(name);
        if (!dir) return { status: 'unsupported', evidence: 'unknown', files: [], processes: [], limitations: ['Package directory unavailable.'] };
        const result = await this.probeLocks(dir, { signal });
        const safe = this.redact(result);
        return { ...safe, classification: classify({ locks: safe }) };
    }
    /** Read-only view of the local proxy preference; it never exposes a stored secret. */
    proxyState() {
        const state = this.proxy?.state?.() ?? { schemaVersion: 1, enabled: false, url: null, local: true };
        return this.redact({ ...state, appliesTo: 'doctor-downloads', canTest: Boolean(this.proxy) });
    }
    assertProxyIdle() {
        if (!this.proxy) throw new DoctorError('proxy-unavailable', 'Local proxy settings are unavailable in this profile.');
        if (this.closed || this.busy || this.external.size) throw new DoctorError('busy', 'Another plugin operation is running.');
    }
    /** Persist a loopback-only proxy used by this updater's own downloads. */
    async saveProxy(input = {}, signal) {
        this.assertProxyIdle(); signal?.throwIfAborted();
        let state;
        try { state = await this.proxy.update({ enabled: input.enabled, url: input.url }); }
        catch (error) {
            if (error instanceof DoctorError) throw error;
            throw new DoctorError(typeof error?.code === 'string' ? error.code : 'proxy-settings-invalid', 'The proxy setting was refused.');
        }
        return this.redact({ ...state, appliesTo: 'doctor-downloads' });
    }
    /** Compare a direct and a proxied request to one fixed public endpoint. */
    async testProxy(input = {}, signal) {
        this.assertProxyIdle(); signal?.throwIfAborted();
        let candidate;
        if (typeof input.url === 'string' && input.url.trim()) {
            try { candidate = parseProxyUrl(input.url); }
            catch (error) { throw new DoctorError(typeof error?.code === 'string' ? error.code : 'proxy-url-invalid', 'The proxy address was refused.'); }
        } else if (input.enabled === false) candidate = null;
        const result = await testProxyConnectivity({ settings: this.proxy, candidate,
            baseFetch: this.proxyBaseFetch, transport: this.proxyTransport, signal });
        return this.redact(result);
    }
    async prepare({ name, version, operation = 'update' }, { issueTicket = false, signal } = {}) {
        if (issueTicket) throw new DoctorError('use-batch-flow', 'User-only batch confirmation is required; agent plans cannot mutate plugins.');
        this.validateName(name);
        if (name === SELF && operation === 'update' && this.selfUpdate) return this.selfUpdate.prepare(version, signal, { issueTicket: false });
        if (operation === 'restore') {
            const plan = await this.prepareRestore(name, signal, { issueTicket: false });
            if (version !== plan.items[0].to) throw new DoctorError('no-recovery-target', 'The exact recorded old version is required.');
            return plan;
        }
        if (operation === 'rollback') {
            const plan = await this.prepareRollback(name, signal, { issueTicket: false });
            if (version !== plan.items[0].to) throw new DoctorError('no-rollback-target', 'The exact recorded previous version is required.');
            return plan;
        }
        if (operation !== 'update' || !VERSION.test(version ?? '')) throw new DoctorError('invalid-version', 'An exact supported version is required.');
        if (this.closed || this.busy || this.external.size) throw new DoctorError('busy', 'Another plugin operation is running.');
        const { bundles, rows } = await this.snapshot(); const raw = bundles.find(item => item.name === name);
        if (!raw || !this.summary(raw, rows).canUpdate) throw new DoctorError('not-updatable', 'This bundle cannot be safely updated by this plugin.');
        const query = await this.versions(name, signal);
        if (query.status !== 'listed' || !query.versions.some(item => item.version === version && item.bundle && !item.incompatible && !item.prerelease && !item.deprecated)) throw new DoctorError('version-not-admitted', 'Choose an offered compatible stable version.');
        const preflight = await this.stager.inspectPackage(name, version, { signal, origin: registryOrigin(query.registry) });
        return { operation: 'update', package: name, from: raw.version, to: version, registry: PUBLIC_REGISTRY, blocked: false, reasons: [], packagePreflight: preflight, warnings: ['Diagnostic plan only; the authenticated panel prepares exact archives and binds installed state before user confirmation.'] };
    }
    networkPreflightError(error) {
        // Downloads are wrapped in a policy message; the transport evidence is in the cause chain.
        const chain = []; let current = error;
        for (let depth = 0; current && depth < 4; depth++, current = current.cause) chain.push(current);
        const message = chain.map(item => item?.message ?? '').join(' | ');
        const codes = new Set(chain.map(item => item?.code).filter(code => typeof code === 'string'));
        return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|other side closed|terminated|UND_ERR|network/i.test(message)
            || ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_SOCKET'].some(code => codes.has(code));
    }
    /** A dropped download is retryable, never a statement about the user's selection. */
    transferFailure(error, phase, registry = null) {
        if (!this.networkPreflightError(error)) return null;
        const failure = new DoctorError('preflight-network-failed', 'A public download failed while preparing the exact archives; check the network and prepare again.');
        failure.preflight = { phase, ...(registry ? { registry: registryOrigin(registry) } : {}), causeKind: 'network' };
        return failure;
    }
    /** Convert an internal stager incompatibility error into a readable DoctorError with safe details. */
    incompatibleFailure(error, code = 'staged-version-incompatible', suffix = '') {
        if (error?.message !== 'staged-version-incompatible' && error?.code !== 'staged-version-incompatible') return null;
        const info = error?.incompatible ?? null;
        const pkg = info?.name && info?.version ? `${info.name}@${info.version}` : 'This package version';
        const reqs = info?.requirements && typeof info.requirements === 'object'
            ? Object.entries(info.requirements).map(([key, value]) => `${key}: "${value}"`).join(', ')
            : '';
        const runtime = info?.runtimeVersion ?? this.runtimeVersion ?? 'the current DSH runtime';
        const core = reqs
            ? `${pkg} declares ${reqs}, which is incompatible with DSH ${runtime}.`
            : `${pkg} is incompatible with DSH ${runtime}.`;
        const failure = new DoctorError(code, suffix ? `${core} ${suffix}` : core);
        if (info) failure.incompatible = sanitizeIncompatible(info);
        return failure;
    }
    /** Real scan progress so the panel can show which package is being checked. */
    scanProgressOf(id) {
        const record = this.scanProgress.get(id);
        if (!record) throw new DoctorError('unknown-operation', 'No such scan is running.');
        return this.redact(record);
    }
    async scan(signal, { selectedNames, progressId } = {}) {
        const startedAt = this.now();
        const progress = typeof progressId === 'string' && progressId.length >= 8 && progressId.length <= 80
            ? { id: progressId, phase: 'versions', done: 0, total: 0, current: null, startedAt: new Date(this.now()).toISOString() } : null;
        if (progress) this.scanProgress.set(progress.id, progress);
        const result = await this._scan(signal, { selectedNames, progress });
        signal?.throwIfAborted();
        const at = this.now(), checkedAt = new Date(at).toISOString(), durationMs = elapsedMs(startedAt, at);
        // Only a completed full check replaces the evidence in reports. Preparation can
        // reuse it for two minutes, but still re-checks installed state and archive bytes.
        if (!selectedNames) this.scanCache = { at, checkedAt, durationMs, items: result.items };
        if (progress) {
            progress.phase = 'complete'; progress.current = null; progress.done = progress.total;
            setTimeout(() => { if (this.scanProgress.get(progress.id) === progress) this.scanProgress.delete(progress.id); }, 60_000).unref?.();
        }
        return { ...result, checkedAt, durationMs };
    }
    async _scan(signal, { selectedNames, progress } = {}) {
        const { bundles, rows } = await this.snapshot();
        const manifests = new Map();
        for (const raw of bundles.filter(bundle => bundle.installed && (!selectedNames || selectedNames.has(bundle.name)))) {
            manifests.set(raw.name, await this.rememberManifest(raw.name));
        }
        const pendingNames = new Set((this.restartRoot ? await readPendingRestarts(this.restartRoot) : []).map(entry => entry.name));
        const summaries = [];
        for (const raw of bundles.filter(bundle => bundle.installed && (!selectedNames || selectedNames.has(bundle.name)))) {
            const manifest = manifests.get(raw.name);
            const summary = this.summary(raw, rows, manifest, pendingNames);
            const safety = onlineSafety({ ...raw, update: this.admissionUpdate(raw) }, manifest);
            if (!this.taskGate || !this.stager) safety.reasons.push('online-update-gate-unavailable');
            let installedIncompatible = null;
            if (manifest && typeof this.stager?.compatibility === 'function') {
                try {
                    const issue = this.stager.compatibility(manifest);
                    if (issue && !issue.exempted) installedIncompatible = sanitizeIncompatible(issue);
                } catch {}
            }
            summaries.push({
                ...summary,
                ...(installedIncompatible ? { installedIncompatible } : {}),
                canUpdate: summary.canUpdate && safety.reasons.length === 0,
                reasons: [...new Set([...summary.reasons, ...safety.reasons])],
            });
        }
        let queriedCount = 0;
        const queryManager = { registries: () => this.manager.registries?.(), listVersions: async (name, options, signal) => {
            const raw = bundles.find(bundle => bundle.name === name);
            if (progress) { progress.current = name; }
            try {
                if (raw?.update !== 'registry') return await this.stager.listVersions(name, raw.version, signal, { origin: PUBLIC_REGISTRY });
                if (this.fastRegistryScan) return await this.queryBundleVersions(raw, signal);
                return await this.manager.listVersions(name, options, signal);
            } finally {
                queriedCount += 1;
                if (progress) { progress.done = queriedCount; }
            }
        } };
        if (progress) { progress.total = summaries.filter(bundle => bundle.sourceKind === 'registry' || bundle.canUpdate).length; }
        const items = await scanUpdates(queryManager, summaries, { signal });
        // A failed version query is a retryable transport condition, not a policy
        // verdict; the panel shows the same retry affordance as other preflight drops.
        for (const item of items) if (item.versionStatus === 'error' && !item.preflightError) item.preflightError = { code: 'version-query-failed', retryable: true };
        // Scan stays lightweight: do not download tarballs, compare installed bytes, or walk
        // node_modules just to discover newer versions. Full archive verification, guard checks,
        // native-payload checks, and rollback staging run in prepareBatch/prepareIncompatibleUpdate
        // for the packages the user actually selects.
        for (const item of items) {
            if (!item.canUpdate || !item.latestVersion || item.name === SELF) continue;
            const raw = bundles.find(bundle => bundle.name === item.name);
            let blockCode = null;
            if (raw?.update === 'registry' && typeof this.manager.updateBundle !== 'function') blockCode = 'registry-handoff-unavailable';
            else if (typeof this.stager?.stage !== 'function') blockCode = 'package-preflight-unavailable';
            if (blockCode) {
                item.canUpdate = false; item.updateStatus = 'blocked'; item.status = 'blocked';
                item.reasons = [...new Set([...item.reasons, blockCode])];
            }
        }
        const canGrantExemption = typeof this.manager?.setVersionExemption === 'function';
        for (const item of items) {
            if (item.incompatibleUpdate && (!canGrantExemption || item.name === SELF || item.derivedGeneration || this.identities.warning || this.sourceWarnings.has(item.name))) {
                delete item.incompatibleUpdate;
            }
            const raw = bundles.find(bundle => bundle.name === item.name);
            const current = this.lineageOf(raw);
            const manual = manualCandidate(item, raw, current, this.manualContext);
            if (manual && !this.identities.warning && !this.sourceWarnings.has(item.name) && !this.busy && !this.external.size) item.manualUpdate = manual;
        }
        const selfIndex = items.findIndex(item => item.name === SELF);
        if (this.selfUpdate && selfIndex !== -1) items[selfIndex] = { ...items[selfIndex], ...await this.selfUpdate.scan(signal) };
        return this.redact({ profile: this.profile.name, runtimeVersion: this.runtimeVersion, items, taskPolicy: 'wait-for-idle' });
    }
    /** Recheck a blocked hot update and return instructions only. Never installs, stages a
     * replacement, issues a confirmation ticket, or writes a restart operation. */
    async manualUpdateGuide(name, version, signal) {
        this.validateName(name);
        const unavailable = (code = 'manual-update-unavailable') => new DoctorError(code, 'Cannot verify a manual update for the current package. Recheck plugin status.');
        const assertIdle = async () => {
            if (this.closed || this.busy || this.external.size) throw unavailable('busy');
            if (this.identities.warning || this.recoveryFor(name)?.status === 'prepared' || await readPendingRestart(this.restartRoot, { strict: true })) throw unavailable();
            await this.selfUpdate?.assertNoPending();
        };
        if (!this.manualContext || typeof this.stager?.inspectPackage !== 'function' || !/^\d+\.\d+\.\d+$/.test(version ?? '')) throw unavailable();
        await assertIdle();
        const before = (await this.snapshot()).bundles.find(bundle => bundle.name === name);
        const fingerprint = this.fingerprint(before);
        const scan = await this.scan(signal, { selectedNames: new Set([name]) });
        const offered = scan.items.find(item => item.name === name);
        const known = this.lineageOf(before);
        const manual = manualCandidate(offered, before, known, this.manualContext);
        if (!manual || manual.to !== version || !offered.manualUpdate) throw unavailable('manual-update-selection-changed');
        const directory = await this.resolvePackage(name);
        // Only use the official public archive, regardless of the caller's input or cache.
        const inspect = async (requested, { allowIncompatible = false } = {}) => {
            const archive = await this.stager.inspectPackage(name, requested, { origin: PUBLIC_REGISTRY, signal, allowIncompatible });
            if (!archiveIsOriginal(archive, name, requested) || !manualArchiveSupported(archive)) throw unavailable('manual-update-archive-unsupported');
            return archive;
        };
        const next = await inspect(version);
        if (capabilityDelta({ rows: (before.rows ?? []).map(row => ({ id: row.rowId })), overrides: [] }, { rows: next.rows, overrides: [] }).length
            || next.overrides?.length || [...Object.keys(next.manifest.dependencies ?? {}), ...Object.keys(next.manifest.optionalDependencies ?? {})]
                .some(key => key.startsWith('@deepseek-ai/') && key !== '@deepseek-ai/schemastery')) throw unavailable('manual-update-archive-unsupported');
        const { rows } = await this.snapshot();
        const ownedRows = new Set((before.rows ?? []).map(row => row.rowId));
        if (next.rows.some(row => rows.some(live => live.patchId === row.id && !ownedRows.has(row.id)))) throw unavailable('row-id-collision');
        let rollbackPath, previousSha256;
        try {
            const previous = await inspect(before.version, { allowIncompatible: true });
            await this.stager.verifyInstalledOriginal(previous, directory);
            previousSha256 = previous.sha256;
        } catch (error) {
            if (signal?.aborted) throw error;
            throw this.transferFailure(error, 'archive') ?? unavailable('manual-update-rollback-unverified');
        }
        signal?.throwIfAborted();
        await assertIdle();
        if (this.fingerprint((await this.snapshot()).bundles.find(bundle => bundle.name === name)) !== fingerprint) throw unavailable('state-changed');
        const restoreArchive = rollbackPath ? { path: rollbackPath, sha256: previousSha256 } : undefined;
        const commands = manualCommands(this.manualContext, name, manual.from, manual.to, restoreArchive);
        if (!commands) throw unavailable('manual-update-cli-unavailable');
        // The authenticated panel needs exact paths to display the commands. Never put
        // them into scan results, logs, diagnostic reports, history, or agent output.
        return { ...manual, status: 'verified', name, checkedAt: new Date(this.now()).toISOString(),
            registry: PUBLIC_REGISTRY, enabled: before.enabled === true, previousSha256, targetSha256: next.sha256, ...commands };
    }
    async sourceFor(name, signal, expectedRegistry) {
        const { bundles } = await this.snapshot(); const bundle = bundles.find(item => item.name === name);
        if (!bundle) throw new DoctorError('unknown-bundle', 'Unknown bundle.');
        const known = this.lineageOf(bundle);
        // A verified record already proves the installed origin, so no version query is
        // needed: a local-archive install has no official update path to list, and the
        // Host answers `not-updatable` for it. Only the reopened bytes differ — a legacy
        // derived generation no longer exists and is re-staged from the public registry.
        if (known) {
            if (!this.isLegacyGeneration(known)) await this.reopenReference(known, { allowIncompatible: true });
            return PUBLIC_REGISTRY;
        }
        if (this.fastRegistryScan && typeof this.manager?.registries === 'function') {
            let reg;
            try { reg = await this.manager.registries(); }
            catch (error) { if (signal?.aborted) throw error; reg = null; }
            const origin = registryOrigin(reg?.registry ?? reg?.resolved);
            if (!approvedPublicRegistry(origin)) {
                throw new DoctorError(origin == null ? 'registry-origin-unverified' : 'registry-origin-unsupported', 'The installed query source must be approved public npm; no private source is migrated.');
            }
            if (expectedRegistry && origin !== registryOrigin(expectedRegistry)) {
                throw new DoctorError('registry-origin-changed', 'The query source changed after confirmation; check and prepare again.');
            }
            return origin;
        }
        const query = await readRegistryVersions(this.manager, name, signal);
        if (query.status === 'refused' && query.problem === 'network') {
            // A dropped metadata query says nothing about the installed source origin.
            const failure = new DoctorError('version-query-failed', 'The published version query failed; check the network and prepare again.');
            failure.preflight = { phase: 'metadata', causeKind: 'network' }; throw failure;
        }
        if (query.status !== 'listed' || !approvedPublicRegistry(query.registry)) throw new DoctorError(query.registry == null ? 'registry-origin-unverified' : 'registry-origin-unsupported', 'The installed query source must be approved public npm; no private source is migrated.');
        if(expectedRegistry&&registryOrigin(query.registry)!==registryOrigin(expectedRegistry))throw new DoctorError('registry-origin-changed','The query source changed after confirmation; check and prepare again.');
        return registryOrigin(query.registry);
    }
    async prepareBatch(items, signal) {
        if(this.identities.warning)throw new DoctorError('identity-store-unverified','Installation and recovery identities cannot be verified; inspect the official manager before any update.');
        if (this.busy || this.external.size || this.closed) throw new DoctorError('busy', 'Another plugin operation is running.');
        if (!Array.isArray(items) || items.length === 0 || items.length > 20) throw new DoctorError('invalid-batch', 'Select between 1 and 20 compatible plugin updates.');
        if (items.some(item => item?.name === SELF)) throw new DoctorError('self-update-separate-confirmation', 'Self-updates require a separate Host handoff; never mix them with normal batches.');
        await this.selfUpdate?.assertNoPending();
        const seen = new Set();
        for (const item of items) {
            this.validateName(item.name);
            if (seen.has(item.name) || !VERSION.test(item.version ?? '')) throw new DoctorError('invalid-batch', 'Duplicate package or invalid exact version.');
            seen.add(item.name);
        }
        const planningStarted = this.now();
        // Reuse the read-only check the user just reviewed when it still covers every selected
        // package. Preparation re-reads the installed state and re-stages both exact archives,
        // so the cached evidence is compared again instead of being trusted on its own.
        const cached = this.scanCache && this.now() - this.scanCache.at <= 120_000
            && items.every(item => this.scanCache.items.some(candidate => candidate.name === item.name)) ? this.scanCache : null;
        if (cached) {
            // A cached check must not hide a transport drop: query the published metadata once per
            // selected package so a network failure stays the same retryable error it was.
            const { bundles: cachedBundles } = await this.snapshot();
            await Promise.all(items.map(async item => {
                const raw = cachedBundles.find(bundle => bundle.name === item.name);
                let query;
                try {
                    query = await this.queryBundleVersions(raw, signal);
                }
                catch (error) {
                    if (signal?.aborted) throw error;
                    const failure = new DoctorError('version-query-failed', 'The published version query failed; check the network and prepare again.');
                    failure.preflight = { phase: 'metadata', causeKind: 'network' }; throw failure;
                }
                if (query.status === 'refused' && query.problem === 'network') {
                    const failure = new DoctorError('version-query-failed', 'The published version query failed; check the network and prepare again.');
                    failure.preflight = { phase: 'metadata', causeKind: 'network' }; throw failure;
                }
            }));
        }
        const scan = cached ?? await this.scan(signal, { selectedNames: seen });
        const { bundles } = await this.snapshot();
        const prepareItem = async item => {
            const offered = scan.items.find(candidate => candidate.name === item.name);
            const raw = bundles.find(candidate => candidate.name === item.name);
            if(this.identities.warning)throw new DoctorError('identity-store-unverified','Migration/recovery records cannot be verified.');
            if (offered?.latestVersion === item.version && offered.packagePreflight?.status === 'failed') {
                const error = new DoctorError(offered.packagePreflight.code, offered.packagePreflight.message);
                error.preflight = offered.packagePreflight; throw error;
            }
            // A transient version-query failure in the re-check is a retryable network
            // condition, not evidence that the user's selection changed.
            if (offered && (offered.versionStatus === 'error' || offered.reasons?.includes('version-query-failed'))) {
                const failure = new DoctorError('version-query-failed', 'The version query failed during preparation; check the network and prepare again.');
                failure.preflight = { phase: 'metadata', causeKind: 'network' }; throw failure;
            }
            if (!offered?.canUpdate || offered.latestVersion !== item.version || !raw) throw new DoctorError('version-not-admitted', 'Selection changed or is not the latest compatible stable version.');
            const fingerprint = this.fingerprint(raw);
            const registry = await this.sourceFor(item.name, signal);
            const stageArchive = async (version, { allowIncompatible = false } = {}) => {
                try { return await this.stager.stage(item.name, version, { signal, origin: registry, allowIncompatible }); }
                catch (error) {
                    if (signal?.aborted) throw error;
                    throw this.incompatibleFailure(error, 'staged-version-incompatible') ?? this.transferFailure(error, 'archive', registry) ?? error;
                }
            };
            // The already-installed version is staged only for identity verification and rollback
            // evidence; gating it on current DSH compatibility would trap users on an outdated
            // incompatible version after a DSH upgrade when they try to update to a compatible one.
            const [next, previous] = await Promise.all([
                stageArchive(item.version),
                stageArchive(raw.version, { allowIncompatible: true }),
            ]);
            const targetSafety = onlineSafety({ ...raw, version: item.version, update: this.admissionUpdate(raw) }, next.manifest);
            if (targetSafety.reasons.length) throw new DoctorError(targetSafety.reasons[0], 'The original target archive does not meet online update requirements.');
            const known = this.lineageOf(raw);
            if (known && !this.isLegacyGeneration(known) && known.originalSha256 !== previous.originalSha256) throw new DoctorError('source-identity-unverified', 'The old public archive no longer matches the installed identity.');
            const directory = await this.resolvePackage(item.name);
            let dependencyGraph = null;
            try {
                let installedManifest = previous.manifest;
                try { const value = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')); if (value?.name === previous.manifest.name) installedManifest = value; } catch {}
                dependencyGraph = await inspectDependencyGraph(directory, installedManifest, signal);
            } catch (error) { if (signal?.aborted) throw error; }
            // The only case where "roll back on failure" cannot work: a native binary that the Host
            // has loaded cannot be renamed over, so an update would leave the plugin uninstalled.
            if (dependencyGraph?.native?.length) throw new DoctorError('native-payload-not-hot-replaceable', 'The installed tree has loaded native binaries that cannot be replaced or restored while the Host holds them.');
            const current = await this.snapshot();
            const actual = current.bundles.find(candidate => candidate.name === item.name);
            if (this.fingerprint(actual) !== fingerprint || this.closed || this.busy || this.external.size) {
                throw new DoctorError('state-changed', 'The installed package changed during preparation.');
            }
            const ownedRows = new Set((raw.rows ?? []).map(row => row.rowId));
            if (next.rows.some(row => current.rows.some(live => live.patchId === row.id && !ownedRows.has(row.id)))) {
                throw new DoctorError('row-id-collision', 'The target declares a Host row used by another plugin.');
            }
            const coreWiring = capabilityDelta(previous, next);
            const hostDependencies = [...new Set([...Object.keys(next.manifest.dependencies ?? {}), ...Object.keys(next.manifest.optionalDependencies ?? {})]
                .filter(dep => /^@deepseek-ai\//.test(dep)))].slice(0, 24);
            const nextReference = this.stager.reference(next), previousReference = this.stager.reference(previous);
            let observed;
            try {observed=await this.manager.registries();}catch{}
            const hostRegistryTransport = { scope:'Host owns package refetch and fallback; staged bytes are preflight evidence',
                fallbackConfigured:Array.isArray(observed?.fallbackRegistries) ? observed.fallbackRegistries.length > 0 : null };
            const installMode = raw.update === 'registry' ? 'registry-spec' : 'archive';
            // Keep the plugin's original install mode: registry installs update and roll back
            // through the Host registry spec first, falling back to the verified staged archive
            // only if the network/registry path fails. Local-archive structural installs still
            // overwrite in place without removing first.
            const structural = this.structural.get(item.name) === true || next.structural === true;
            const mode = installMode;
            if (mode === 'registry-spec' && typeof this.manager.updateBundle !== 'function') throw new DoctorError('registry-handoff-unavailable', 'The public Host registry update path is unavailable.');
            if (mode === 'registry-spec') await this.assertRegistryTransport(registry,signal);
            return { name: item.name, from: raw.version, to: item.version, version: item.version, enabled: raw.enabled, ...(coreWiring.length ? { coreWiring: true } : {}), ...(hostDependencies.length ? { hostDependencies } : {}),
                fingerprint, registry, nextReference, previousReference, installMode: mode, hostRegistryTransport, dependencyGraph,
                structural,
                highImpact: structural };
        };
        // Staging both generations is network and disk bound, so a small pool shortens the wait
        // without changing what is verified; plan order still follows the user's selection.
        const plans = new Array(items.length);
        let cursor = 0;
        await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
            while (cursor < items.length) { const position = cursor++; plans[position] = await prepareItem(items[position]); }
        }));
        const ticket = randomUUID();
        const plan = { id: randomUUID(), operation: 'batch-update', profile: this.profile.name, items: plans,
            timings: timingFacts({ scanMs: scan.durationMs, planningMs: elapsedMs(planningStarted, this.now()) }),
            mirrorRiskRequiresAcknowledgement:plans.some(item=>item.registry===PUBLIC_MIRROR),
            expiresAt: new Date(this.now() + 120_000).toISOString(), taskPolicy: 'wait-for-idle', taskPolicies: ['wait-for-idle','cancel-active'],
            warnings: ['Choose whether to wait or explicitly stop the running Agent tasks captured at confirmation. Stopping clears their queued input and cannot undo completed tool effects.', 'Normal npm updates use the official Host exact-version update path and keep registry source identity. Prepared archives are verified evidence and local fallback rollback copies; the Host downloads again using its existing registry fallback settings, not an atomic exact-archive replacement.', 'New task steps and idle-agent input wait during replacement.', 'GUI terminals and independent background workers are not automatically terminated.', 'A failure or unknown outcome stops the remaining batch; verified updates that only need a Host restart continue so you can restart DSH once at the end. DSH is never exited automatically.', ...(plans.some(item=>item.structural) ? ['A bundle that reshapes existing Host rows is a high-impact update. If a registry rollback fails, the verified previous local archive is installed as a fallback.'] : [])] };
        this.tickets.clear(); this.tickets.set(ticket, { batch: true, plan });
        return this.redact({ ...plan, ticket });
    }
    /** Prepare a single-plugin update to a published stable version that declares
     * incompatible DSH requirements. Never runs automatically or inside a batch:
     * requires explicit per-version risk acknowledgement in the authenticated panel
     * before calling the official Host setVersionExemption API. */
    async prepareIncompatibleUpdate(name, version, signal, { issueTicket = true } = {}) {
        if (this.identities.warning) throw new DoctorError('identity-store-unverified', 'Installation and recovery identities cannot be verified; inspect the official manager before any update.');
        this.validateName(name);
        if (name === SELF) throw new DoctorError('self-update-separate-confirmation', 'Updater self-updates cannot bypass DSH compatibility.');
        if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new DoctorError('invalid-version', 'An exact published stable version is required.');
        if (typeof this.manager?.setVersionExemption !== 'function') throw new DoctorError('version-exemption-unavailable', 'The Host version-exemption API is unavailable.');
        await this.selfUpdate?.assertNoPending();
        if (this.busy || this.external.size || this.closed) throw new DoctorError('busy', 'Another plugin operation is running.');
        if (this.restartRoot && await readPendingRestart(this.restartRoot, { strict: true })) {
            throw new DoctorError('restart-handoff-pending', 'A plugin update still needs verification after restart. Restart DSH first.');
        }
        const planningStarted = this.now();
        const { bundles, rows } = await this.snapshot();
        const raw = bundles.find(item => item.name === name);
        const manifest = raw ? await this.rememberManifest(name) : null;
        const summary = raw ? this.summary(raw, rows, manifest) : null;
        const safety = raw ? onlineSafety({ ...raw, update: this.admissionUpdate(raw) }, manifest) : null;
        if (!raw || !summary?.canUpdate || safety?.reasons.length || !this.taskGate || !this.stager) {
            throw new DoctorError('not-updatable', 'This bundle cannot be updated here.');
        }
        let query;
        try {
            query = await this.queryBundleVersions(raw, signal);
        } catch (error) {
            if (signal?.aborted) throw error;
            const failure = new DoctorError('version-query-failed', 'The published version query failed; check the network and try again.');
            failure.preflight = { phase: 'metadata', causeKind: 'network' };
            throw failure;
        }
        if (query.status === 'refused' && query.problem === 'network') {
            const failure = new DoctorError('version-query-failed', 'The published version query failed; check the network and try again.');
            failure.preflight = { phase: 'metadata', causeKind: 'network' };
            throw failure;
        }
        if (query.status !== 'listed' || !approvedPublicRegistry(query.registry) || query.queryReasons?.length) {
            throw new DoctorError(query.registry == null ? 'registry-origin-unverified' : 'registry-origin-unsupported', 'Only approved public npm query origins are supported.');
        }
        const candidate = (query.versions ?? []).find(item => item?.version === version);
        if (!candidate || !candidate.bundle || candidate.prerelease || candidate.deprecated || candidate.metadataIncomplete) {
            throw new DoctorError('version-not-admitted', 'Choose an offered published stable plugin version.');
        }
        if (!candidate.incompatible) {
            throw new DoctorError('version-already-compatible', 'This version is already compatible; use the normal update flow.');
        }
        const registry = await this.sourceFor(name, signal, query.registry);
        const stageArchive = async (targetVersion, { allowIncompatible = false } = {}) => {
            try { return await this.stager.stage(name, targetVersion, { signal, origin: registry, allowIncompatible }); }
            catch (error) {
                if (signal?.aborted) throw error;
                throw this.incompatibleFailure(error, 'staged-version-incompatible') ?? this.transferFailure(error, 'archive', registry) ?? error;
            }
        };
        const [next, previous] = await Promise.all([
            stageArchive(version, { allowIncompatible: true }),
            stageArchive(raw.version, { allowIncompatible: true }),
        ]);
        const targetSafety = onlineSafety({ ...raw, version, update: this.admissionUpdate(raw) }, next.manifest);
        if (targetSafety.reasons.length) throw new DoctorError(targetSafety.reasons[0], 'The target archive does not meet online update requirements.');
        const known = this.lineageOf(raw);
        if (known && !this.isLegacyGeneration(known) && known.originalSha256 !== previous.originalSha256) {
            throw new DoctorError('source-identity-unverified', 'The old public archive no longer matches the installed identity.');
        }
        const directory = await this.resolvePackage(name);
        let dependencyGraph = null;
        try {
            let installedManifest = previous.manifest;
            try { const value = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')); if (value?.name === previous.manifest.name) installedManifest = value; } catch {}
            dependencyGraph = await inspectDependencyGraph(directory, installedManifest, signal);
        } catch (error) { if (signal?.aborted) throw error; }
        if (dependencyGraph?.native?.length) {
            throw new DoctorError('native-payload-not-hot-replaceable', 'The installed tree has loaded native binaries that cannot be replaced or restored while the Host holds them.');
        }
        const current = await this.snapshot();
        const actual = current.bundles.find(item => item.name === name);
        const fingerprint = this.fingerprint(raw);
        if (this.fingerprint(actual) !== fingerprint || this.closed || this.busy || this.external.size) {
            throw new DoctorError('state-changed', 'The installed package changed during preparation.');
        }
        const ownedRows = new Set((raw.rows ?? []).map(row => row.rowId));
        if (next.rows.some(row => current.rows.some(live => live.patchId === row.id && !ownedRows.has(row.id)))) {
            throw new DoctorError('row-id-collision', 'The target declares a Host row used by another plugin.');
        }
        const installMode = raw.update === 'registry' ? 'registry-spec' : 'archive';
        const structural = this.structural.get(name) === true || next.structural === true;
        if (installMode === 'registry-spec' && typeof this.manager.updateBundle !== 'function') {
            throw new DoctorError('registry-handoff-unavailable', 'The public Host registry update path is unavailable.');
        }
        if (installMode === 'registry-spec') await this.assertRegistryTransport(registry, signal);
        const nextReference = this.stager.reference(next), previousReference = this.stager.reference(previous);
        let observed;
        try { observed = await this.manager.registries(); } catch {}
        const hostRegistryTransport = {
            scope: 'Host owns package refetch and fallback; staged bytes are preflight evidence',
            fallbackConfigured: Array.isArray(observed?.fallbackRegistries) ? observed.fallbackRegistries.length > 0 : null,
        };
        const hostDependencies = [...new Set([...Object.keys(next.manifest.dependencies ?? {}), ...Object.keys(next.manifest.optionalDependencies ?? {})]
            .filter(dep => /^@deepseek-ai\//.test(dep)))].slice(0, 24);
        const incompatible = sanitizeIncompatible(next.incompatible ?? candidate.incompatible);
        const plan = {
            id: randomUUID(),
            operation: 'incompatible-update',
            profile: this.profile.name,
            runtimeVersion: this.runtimeVersion,
            items: [{
                name, from: raw.version, to: version, version, enabled: raw.enabled,
                ...(hostDependencies.length ? { hostDependencies } : {}),
                fingerprint, registry, nextReference, previousReference,
                installMode, hostRegistryTransport, dependencyGraph,
                structural, highImpact: true,
                incompatibleExemption: true,
                exemptionTarget: `${name}@${version}`,
                exemptionRuntime: this.runtimeVersion,
                incompatible,
            }],
            timings: timingFacts({ planningMs: elapsedMs(planningStarted, this.now()) }),
            incompatibleRiskRequiresAcknowledgement: true,
            mirrorRiskRequiresAcknowledgement: registry === PUBLIC_MIRROR,
            expiresAt: new Date(this.now() + 120_000).toISOString(),
            taskPolicy: 'wait-for-idle',
            taskPolicies: ['wait-for-idle', 'cancel-active'],
            warnings: [
                `This version declares incompatible DSH requirements for ${this.runtimeVersion}. Running it may cause crashes, broken features, or data loss.`,
                `With your explicit confirmation, this panel calls the official Host pluginManager.setVersionExemption API for ${name}@${version} on DSH ${this.runtimeVersion} only.`,
                'If installation or activation fails, the previous version is restored and a newly granted exemption is revoked automatically. If the plugin runs poorly afterward, you can roll back its code to the previous version, though settings or data already modified by the new version are not reverted.',
                'If the bundle contains nested components that are also incompatible, the Host may still refuse the update and roll back.',
            ],
        };
        if (!issueTicket) return this.redact(plan);
        const ticket = randomUUID(); this.tickets.clear(); this.tickets.set(ticket, { batch: true, plan });
        return this.redact({ ...plan, ticket });
    }
    async prepareMigration(name, signal, {issueTicket=true}={}) {
        this.validateName(name);await this.selfUpdate?.assertNoPending();
        if(name===SELF)throw new DoctorError('migration-not-admitted','Self sources require their independent update path.');
        if(this.identities.warning||this.busy||this.external.size||this.closed)throw new DoctorError('busy','Migration cannot begin while state is unavailable or another operation is running.');
        const {bundles}=await this.snapshot(),raw=bundles.find(value=>value.name===name),known=raw&&this.lineageOf(raw);
        if(!raw?.installed||!raw.removable||raw.readOnlyReason||raw.error||raw.availability!=='profile'||raw.update==='registry'||!known||this.recoveryFor(name))throw new DoctorError('migration-not-admitted','Only an identified ordinary Doctor archive without pending recovery can migrate.');
        let previous, next;
        try {
            previous = await this.stager.reopen(known);
            await this.stager.verifyInstalledOriginal(previous, await this.resolvePackage(name));
            next = await this.stager.stage(name, raw.version, { signal, origin: PUBLIC_REGISTRY });
        } catch (error) {
            if (signal?.aborted) throw error;
            throw this.incompatibleFailure(error, 'installed-version-incompatible', 'Update to a compatible version instead of migrating this incompatible version.')
                ?? this.transferFailure(error, 'archive', PUBLIC_REGISTRY) ?? error;
        }
        if(next.originalSha256!==known.originalSha256)throw new DoctorError('source-identity-unverified','Migration must reinstall the identical public original version.');
        const dependencyGraph=await inspectDependencyGraph(await this.resolvePackage(name),previous.manifest,signal);
        const plan={id:randomUUID(),operation:'source-migration',profile:this.profile.name,items:[{name,from:raw.version,to:raw.version,version:raw.version,enabled:raw.enabled,fingerprint:this.fingerprint(raw),registry:PUBLIC_REGISTRY,
            previousReference:known,nextReference:this.stager.reference(next),installMode:'registry-migration',dependencyGraph}],expiresAt:new Date(this.now()+120000).toISOString(),taskPolicy:'wait-for-idle',taskPolicies:['wait-for-idle','cancel-active'],
            warnings:['This is an explicit source migration, not a newer-version update. The same reviewed version is reinstalled by npm spec to restore official Versions eligibility.','The Host downloads again; installation and recovery may fail. The previous exact local archive is retained for failure recovery.']};
        if(!issueTicket)return this.redact(plan);const ticket=randomUUID();this.tickets.clear();this.tickets.set(ticket,{batch:true,plan});return this.redact({...plan,ticket});
    }
    async prepareRestore(name, signal, { issueTicket = true } = {}) {
        if(this.identities.warning)throw new DoctorError('identity-store-unverified','Recovery identities cannot be verified; do not overwrite unknown records.');
        this.validateName(name);
        if (name === SELF) throw new DoctorError('self-update-separate-confirmation', 'Self recovery is owned by the official Host manager, not ordinary recovery batches.');
        await this.selfUpdate?.assertNoPending();
        if (this.busy || this.external.size || this.closed) throw new DoctorError('busy', 'Another plugin operation is running.');
        const recovery = this.recoveryFor(name);
        if (!recovery || recovery.status === 'prepared') throw new DoctorError('no-recovery-target', 'Only a recorded failed update authorizes recovery.');
        const { bundles } = await this.snapshot(); const raw = bundles.find(item => item.name === name);
        // Any lane: a lost result may have applied, so reinstalling over it is not recovery.
        if (recovery.status === 'unknown') {
            const registryMode = ['registry-spec','registry-migration'].includes(recovery.installMode);
            throw new DoctorError(registryMode ? 'registry-update-outcome-unknown' : 'update-outcome-unknown',
                registryMode ? 'A lost registry update result cannot authorize recovery; inspect the official manager.'
                    : 'A lost archive update result cannot authorize recovery; inspect the official manager.');
        }
        if (recovery.expectedFingerprint !== this.fingerprint(raw)) throw new DoctorError('recovery-source-changed', 'The installed state no longer matches this failed update.');
        if (raw?.installed && (!raw.removable || raw.readOnlyReason)) throw new DoctorError('not-updatable', 'This target is protected.');
        let recovered;
        try { recovered = await this.openArchive(recovery.previous, signal); }
        catch (error) {
            if (signal?.aborted) throw error;
            throw this.incompatibleFailure(error, 'recovery-target-incompatible', 'The recorded recovery version is not compatible with the current DSH runtime without an active exemption.')
                ?? new DoctorError('recovery-archive-unavailable', 'The exact recorded recovery archive is missing or changed.');
        }
        if (recovery.installMode === 'registry-spec') {
            await this.verifyRegistryRecoverySource({name,registry:PUBLIC_REGISTRY},recovered,signal);
            await this.assertRegistryTransport(recovery.registry??PUBLIC_REGISTRY,signal);
        }
        const plan = { id: randomUUID(), operation: 'batch-restore', profile: this.profile.name,
            items: [{ name, from: raw?.version ?? null, to: recovery.from, version: recovery.from, enabled: recovery.enabled,
                fingerprint: this.fingerprint(raw), registry: recovery.registry??PUBLIC_REGISTRY, previousReference: recovery.previous, nextReference: recovery.previous,
                installMode: recovery.installMode === 'registry-migration' ? 'archive' : recovery.installMode ?? 'archive', originRecoveryMode:recovery.installMode, dependencyGraph:recovery.dependencyGraph,
                recoveryId: recovery.id, structural: this.structural.get(name) === true }],
            expiresAt: new Date(this.now() + 120_000).toISOString(), taskPolicy: 'wait-for-idle', taskPolicies: ['wait-for-idle', 'cancel-active'],
            warnings: [recovery.installMode === 'registry-spec' ? 'Recovery reinstalls only the recorded old npm version by registry spec; the Host downloads again, and actual source/files/Host are verified afterward.' : 'Recovery uses only the exact archived old version from this failed update; it is not an arbitrary downgrade.', 'Waiting is the default. Stopping tasks requires an additional explicit confirmation.', 'Changes affect this profile. Other manager or CLI operations can still intervene between removal and installation.'] };
        if (!issueTicket) return this.redact(plan);
        const ticket = randomUUID(); this.tickets.clear(); this.tickets.set(ticket, { batch: true, plan });
        return this.redact({ ...plan, ticket });
    }
    async prepareRollback(name, signal, { issueTicket = true } = {}) {
        if (this.identities.warning) throw new DoctorError('identity-store-unverified', 'Rollback identities cannot be verified; inspect the official manager first.');
        this.validateName(name);
        if (name === SELF) throw new DoctorError('self-update-separate-confirmation', 'Self rollback is owned by the official Host manager.');
        await this.selfUpdate?.assertNoPending();
        if (this.busy || this.external.size || this.closed) throw new DoctorError('busy', 'Another plugin operation is running.');
        if (this.restartRoot && await readPendingRestart(this.restartRoot, { strict: true })) {
            throw new DoctorError('restart-handoff-pending', 'A plugin update still needs verification after restart. Restart DSH first.');
        }
        if (this.recoveryFor(name)) throw new DoctorError('recovery-pending', 'Finish or clear the pending recovery before rolling back.');
        const rollback = this.rollbackFor(name);
        if (!rollback) throw new DoctorError('no-rollback-target', 'No recorded previous version is available to roll back.');
        const { bundles } = await this.snapshot(); const raw = bundles.find(item => item.name === name);
        if (!raw?.installed || !raw.removable || raw.readOnlyReason) throw new DoctorError('not-updatable', 'This target is protected.');
        if (raw.version !== rollback.to || rollback.expectedFingerprint !== this.fingerprint(raw)) {
            throw new DoctorError('rollback-source-changed', 'The installed state no longer matches the recorded update.');
        }
        let previous;
        try { previous = await this.openArchive(rollback.previous, signal); }
        catch (error) {
            if (signal?.aborted) throw error;
            throw this.incompatibleFailure(error, 'rollback-target-incompatible', 'The recorded previous version is not compatible with the current DSH runtime without an active exemption.')
                ?? new DoctorError('rollback-archive-unavailable', 'The exact recorded previous archive is missing or changed.');
        }
        const structural = rollback.structural === true || this.structural.get(name) === true || previous.structural === true;
        let installMode = rollback.installMode === 'registry-spec' && raw.update === 'registry' ? 'registry-spec' : 'archive';
        const registry = rollback.registry ?? PUBLIC_REGISTRY;
        if (installMode === 'registry-spec') {
            try {
                await this.verifyRegistryRecoverySource({ name, registry: PUBLIC_REGISTRY }, previous, signal);
                await this.assertRegistryTransport(registry, signal);
            } catch (error) {
                if (signal?.aborted) throw error;
                if (error?.code === 'recovery-archive-changed' || error?.code === 'registry-origin-unsupported') throw error;
                // Fall back to the already verified local archive if the registry is unreachable.
                installMode = 'archive';
            }
        }
        const previousReference = this.isLegacyGeneration(rollback.previous) ? this.stager.reference(previous) : rollback.previous;
        const plan = {
            id: randomUUID(), operation: 'batch-rollback', profile: this.profile.name,
            items: [{
                name, from: raw.version, to: rollback.from, version: rollback.from, enabled: raw.enabled,
                fingerprint: this.fingerprint(raw), registry,
                previousReference, nextReference: previousReference,
                installMode, rollbackId: rollback.id, structural,
            }],
            expiresAt: new Date(this.now() + 120_000).toISOString(),
            taskPolicy: 'wait-for-idle', taskPolicies: ['wait-for-idle', 'cancel-active'],
            warnings: [
                'Only the plugin package code is rolled back to the exact previous version recorded before the last update. Settings, state, or data changed by the newer version are not reverted.',
                installMode === 'registry-spec'
                    ? 'The Host removes the current version and reinstalls the recorded previous npm version, falling back to the verified local archive if the registry download fails.'
                    : structural
                        ? 'This structural plugin is rolled back by installing the verified previous archive directly over the running copy so suppressed base providers do not race.'
                        : 'This installs the exact verified previous archive recorded before the last update.',
                'Waiting is the default. Stopping tasks requires an additional explicit confirmation.',
            ],
        };
        if (!issueTicket) return this.redact(plan);
        const ticket = randomUUID(); this.tickets.clear(); this.tickets.set(ticket, { batch: true, plan });
        return this.redact({ ...plan, ticket });
    }
    async commitBatch(ticket, prepared, { taskPolicy = 'wait-for-idle', confirmCancel = false, confirmPublicMirror=false, confirmIncompatibleExemption=false } = {}) {
                if(prepared.plan.mirrorRiskRequiresAcknowledgement || prepared.plan.items.some(item=>item.registry===PUBLIC_MIRROR)) {
            if(confirmPublicMirror!==true)throw new DoctorError('self-public-mirror-confirmation-required','Explicit public mirror acknowledgement is required.');
        }
        const requiresIncompatibleAck = prepared.plan.operation === 'incompatible-update'
            || prepared.plan.incompatibleRiskRequiresAcknowledgement === true
            || prepared.plan.items.some(item => item.incompatibleExemption === true);
        if (requiresIncompatibleAck) {
            if (confirmIncompatibleExemption !== true) {
                throw new DoctorError('incompatible-exemption-confirmation-required', 'Explicit incompatible-version risk acknowledgement is required.');
            }
            if (prepared.plan.operation !== 'incompatible-update' || prepared.plan.items.length !== 1) {
                throw new DoctorError('incompatible-update-single-only', 'Incompatible updates must be confirmed one plugin at a time.');
            }
        }
        if(this.identities.warning)throw new DoctorError('identity-store-unverified','Installation and recovery identities cannot be verified.');
        await this.selfUpdate?.assertNoPending();
        if (this.restartRoot && await readPendingRestart(this.restartRoot, { strict: true })) {
            throw new DoctorError('restart-handoff-pending', 'A plugin update still needs verification after restart. Restart DSH before confirming another batch.');
        }
        if (!['wait-for-idle','cancel-active'].includes(taskPolicy) || (taskPolicy === 'cancel-active' && confirmCancel !== true)) throw new DoctorError('task-confirmation-required', 'Stopping tasks requires explicit user confirmation.');
        if (!this.taskGate || !this.stager) throw new DoctorError('online-unavailable', 'Online replacement support is unavailable.');
        const { bundles } = await this.snapshot();
        for (const item of prepared.plan.items) {
            const current = bundles.find(bundle => bundle.name === item.name);
            if (this.fingerprint(current) !== item.fingerprint) throw new DoctorError('state-changed', 'Plugin state changed; check again.');
            if (prepared.plan.operation === 'batch-restore' && this.recoveryFor(item.name)?.id !== item.recoveryId) throw new DoctorError('state-changed', 'Recovery changed; prepare again.');
            if (prepared.plan.operation === 'batch-rollback' && this.rollbackFor(item.name)?.id !== item.rollbackId) throw new DoctorError('state-changed', 'Rollback changed; prepare again.');
        }
        if (this.busy || this.external.size || this.closed) throw new DoctorError('busy', 'Another plugin operation started.');
        const id = randomUUID(); const controller = new AbortController();
        const record = { id, origin: 'doctor', operation: prepared.plan.operation, taskPolicy, confirmCancel: taskPolicy === 'cancel-active' && confirmCancel === true, ...(requiresIncompatibleAck ? { confirmIncompatibleExemption: true } : {}), phase: 'waiting', startedAt: new Date(this.now()).toISOString(), items: prepared.plan.items.map(item => ({ ...item, status: 'waiting' })), steps: [], timings: timingFacts(prepared.plan.timings) ?? {} };
        const job = { id, package: '(batch)', phase: 'waiting', record, steps: record.steps, controller,
            cancelTargets: taskPolicy === 'cancel-active' ? this.taskGate.cancellationTargets?.() ?? [] : [] };
        this.busy = job; this.jobs.set(id, job);
        job.work = this.runBatch(job).catch(async error => {
            const cancelled = job.controller.signal.reason === WAIT_CANCELLED;
            const preflight = !job.controller.signal.aborted && !job.taskGateInvoked;
            const code = error?.code ?? error?.message;
            const errorCode = cancelled ? 'waiting-cancelled' : typeof code === 'string' && ERROR_CODE.test(code) ? code
                : preflight ? 'batch-preflight-failed' : 'operation-error';
            const message = cancelled ? 'The user cancelled the batch before it ran.'
                : error instanceof DoctorError ? diagnosticText(this.redact(error.message), 500)
                : preflight ? 'The batch failed its final checks before task handling.' : 'The batch has no confirmed result.';
            for (const item of job.record.items) if (['waiting', 'preparing'].includes(item.status)) item.status = 'skipped';
            const finishedAt = this.now();
            const timings = timingFacts({ ...job.record.timings, totalMs: elapsedMs(Date.parse(job.record.startedAt), finishedAt) }) ?? {};
            job.phase = 'finished';
            job.record = { ...job.record, phase: 'finished', finishedAt: new Date(finishedAt).toISOString(), timings,
                outcome: cancelled ? 'cancelled' : preflight ? 'failed' : 'unknown',
                ...(preflight ? { failurePhase: 'preflight' } : {}), errorCode, error: message };
            await this.store.put(job.record);
        }).finally(async () => {
            if (this.busy === job) this.busy = null;
            const stored = this.store.records.find(value => value.id === id);
            job.record = stored ?? { id, phase: 'finished', outcome: 'unknown', summary: 'bounded-history-unavailable' };
            job.steps = job.record.steps ?? []; job.boundedlogs = []; job.cancelTargets = []; job.activeInstall = null;
            this.trimJobs();
        });
        return { operationId: id };
    }
    async runBatch(job) {
        if(this.identities.warning)throw new DoctorError('identity-store-unverified','Refuse replacement with unverifiable identity records.');
        await this.store.put(job.record);
        const prepareStarted = this.now();
        const staged = [];
        try {
        // Download+validate both generations before any running plugin stops.
        for (const item of job.record.items) {
            item.status = 'preparing'; this.step(job, 'preparing-' + item.name);
            const migration=job.record.operation==='source-migration';
            const restoring = job.record.operation === 'batch-restore';
            const rollingBack = job.record.operation === 'batch-rollback';
            if (item.registry != null && !approvedPublicRegistry(item.registry)) throw new DoctorError('registry-origin-unsupported', 'The confirmed query source is not approved public npm.');
            if (!item.nextReference || !item.previousReference) throw new DoctorError('missing-prepared-archive', 'All exact archives must be prepared before user confirmation.');
            // The prepared query origin is already approved and bound to this plan; re-querying
            // the registry here only adds a network round trip per plugin.
            if (!restoring && !rollingBack && !migration && !approvedPublicRegistry(item.registry)) throw new DoctorError('registry-origin-unsupported', 'The prepared query source is not approved public npm.');
            const allowNextIncompatible = item.incompatibleExemption === true && job.record.operation === 'incompatible-update';
            const next = await this.openArchive(item.nextReference, job.controller.signal, { allowIncompatible: allowNextIncompatible });
            const previous = await this.openArchive(item.previousReference, job.controller.signal, { allowIncompatible: !restoring && !rollingBack && !migration });
            const { bundles } = await this.snapshot(); const raw = bundles.find(bundle => bundle.name === item.name);
            const admission = raw ?? { name: item.name, version: item.to, removable: true, availability: 'profile', installed: false, update: 'registry' };
            if (onlineSafety({ ...admission, update: 'registry', version: item.to }, next.manifest).reasons.length || (!restoring && !rollingBack && onlineSafety({ ...admission, update:'registry', version: item.from }, previous.manifest).reasons.length)) throw new DoctorError('unsafe-runtime-update', 'Staged package changes Host/shared/native dependencies; online replacement is blocked.');
            item.coreWiringChanged = capabilityDelta(previous, next).length > 0;
            const liveRows = (await this.manager.listPlugins());
            const currentIds = new Set((raw?.rows ?? []).map(row=>row.rowId));
            for (const row of next.rows ?? []) if (liveRows.some(live=>live.patchId === row.id && !currentIds.has(row.id))) throw new DoctorError('row-id-collision', 'Target bundle conflicts with another existing Host row.');
            staged.push({ item, next, previous }); item.status = 'waiting';
            item.nextReference = this.stager.reference(next); item.previousReference = this.stager.reference(previous);
        }
        // Revalidate before the irreversible user-confirmed task cancellation.
        if (this.closed || this.external.size) throw new DoctorError('busy','Plugin state changed before task handling.');
        const currentSnapshot = await this.snapshot();
        for (const { item, next, previous } of staged) {
            const current = currentSnapshot.bundles.find(bundle=>bundle.name===item.name);
            if (this.fingerprint(current)!==item.fingerprint) throw new DoctorError('state-changed','Plugin state changed before stopping tasks.');
            await this.stager.verify(next); await this.stager.verify(previous);
            if(job.record.operation==='source-migration')await this.stager.verifyInstalledArchive(item.previousReference,await this.resolvePackage(item.name));
                        // A dependency-graph walk and a native lock probe per plugin are re-done right
            // before dispatch; repeating them here only delays the confirmation.
            if (job.record.operation !== 'batch-restore' && job.record.operation !== 'batch-rollback') {
                const unresolved=this.recoveryFor(item.name);
                if(unresolved?.status==='unknown')throw new DoctorError(['registry-spec','registry-migration'].includes(unresolved.installMode)?'registry-update-outcome-unknown':'update-outcome-unknown','The previous update has no final result.');
                const recovery = { id: randomUUID(), failedBatchId: job.id, name: item.name, from: item.from, to: item.to, enabled: item.enabled,
                    previous: item.previousReference, next: item.nextReference, registry:item.registry, dependencyGraph:item.dependencyGraph, installMode:item.installMode ?? 'archive', status: 'prepared', expectedFingerprint: item.fingerprint };
                await this.identities.prepare(recovery); item.recoveryId = recovery.id;
            }
        }
        if (job.record.operation !== 'batch-restore' && job.record.operation !== 'batch-rollback' && job.record.operation!=='source-migration') for (const { item } of staged) {
            await this.sourceFor(item.name,job.controller.signal,item.registry);
            if (item.installMode === 'registry-spec') await this.assertRegistryTransport(item.registry,job.controller.signal);
        }
        else if (job.record.operation === 'batch-restore') for (const {item,next} of staged) if(item.installMode==='registry-spec') {
            await this.verifyRegistryRecoverySource(item,next,job.controller.signal);
            await this.assertRegistryTransport(item.registry,job.controller.signal);
        }
        else if (job.record.operation === 'batch-rollback') for (const {item} of staged) if(item.installMode==='registry-spec') {
            await this.assertRegistryTransport(item.registry,job.controller.signal);
        }
        } finally { job.record.timings.prepareMs = elapsedMs(prepareStarted, this.now()); }
        const commitStarted = this.now();
        let executionStarted;
        job.controller.signal.throwIfAborted();
        job.taskGateInvoked = true;
        try {
        await this.taskGate.run(async signal => {
            if (this.external.size) throw new DoctorError('busy', 'Another manager operation is running.');
            executionStarted = this.now();
            job.phase = 'running'; job.record.phase = 'running';
            let stopped = false;
            try { for (const { item, next, previous } of staged) {
                if (stopped) { item.status = 'skipped'; continue; }
                if (this.closed) { item.status='skipped'; item.diagnostic='updater-unloading'; stopped=true; continue; }
                signal.throwIfAborted();
                const itemStarted = this.now();
                item.startedAt = new Date(itemStarted).toISOString();
                let exemptionState = null;
                try {
                const { bundles } = await this.snapshot(); const current = bundles.find(bundle => bundle.name === item.name);
                if (this.fingerprint(current) !== item.fingerprint) { item.status = 'skipped'; item.diagnostic = 'state-changed'; stopped = true; continue; }
                await this.stager.verify(next); await this.stager.verify(previous);
                if (current?.installed) {
                    const locks = await this.probeLocks(await this.resolvePackage(item.name), { signal });
                    if (locks.files?.some(file=>file.probe==='sharing-violation')) { item.status='failed'; item.diagnostic='file-sharing-conflict-observed'; item.locks=this.redact(locks); stopped=true; continue; }
                }
                if (job.record.operation === 'batch-restore') {
                    try {await this.performRecovery(job,item,next,current);}
                    catch(error) {
                        if (true) {
                        if(item.installMode!=='registry-spec'&&item.originRecoveryMode!=='registry-migration')throw error;
                        item.status='unknown';item.registryOutcomeUnknown=true;item.result={application:'unknown',error:{code:'registry-update-outcome-unknown',diagnostic:this.redact(String(error?.message??error))}};
                        }
                    }
                    stopped = item.status !== 'restored'; continue;
                }
                if (job.record.operation === 'batch-rollback') {
                    await this.performRollback(job, item, next, current);
                    stopped = item.status !== 'restored'; continue;
                }
                if (job.record.operation !== 'batch-restore' && job.record.operation !== 'batch-rollback' && job.record.operation!=='source-migration') await this.sourceFor(item.name, signal,item.registry);
                if (item.incompatibleExemption === true && job.record.operation === 'incompatible-update') {
                    exemptionState = await this.grantIncompatibleExemption(job, item);
                    if (!exemptionState.ok) { stopped = true; continue; }
                }
                item.status = 'updating'; this.step(job, 'updating-' + item.name);
                if (item.installMode === 'registry-migration') {
                    try{await this.performMigration(job,item,next,previous);}catch(error){item.status='unknown';item.registryOutcomeUnknown=true;const issue={application:'unknown',error:{code:'migration-outcome-unknown',diagnostic:this.redact(String(error))}};if(item.result)item.restore=issue;else item.result=issue;}
                    stopped=item.status!=='updated';continue;
                }
                if (item.installMode === 'registry-spec') {
                    try {await this.performRegistryUpdate(job,item,next,previous);}
                    catch(error) {
                        item.status='unknown';item.registryOutcomeUnknown=true;
                        item.result={application:'unknown',error:{code:'registry-update-outcome-unknown',diagnostic:this.redact(String(error?.message??error))}};
                    }
                    const restartVerified = item.status === 'restart-required'
                        && item.registryOutcomeUnknown !== true
                        && item.result?.changed !== false
                        && item.verification?.package?.status === 'verified'
                        && item.verification?.source?.status === 'verified';
                    if (restartVerified && this.restartRoot) {
                        await this.recordRestartHandoff(item, next, 'registry-spec');
                    }
                    // Continue remaining items when the Host wrote and verified the new target
                    // on disk and only needs a restart to load it, so multi-plugin batches need
                    // only one DSH restart instead of one per plugin.
                    stopped = item.status !== 'updated' && !restartVerified;
                    continue;
                }
                // A local-archive structural bundle is replaced by installing the exact new
                // archive over it without deselecting it first.
                if (item.structural === true && job.record.operation !== 'batch-restore') {
                    stopped = await performStructuralUpdate(this, job, item, next, previous);
                    continue;
                }                let removed;
                try { removed = await this.hostStep(item, () => this.manager.removeBundle(item.name)); }
                catch (error) {
                    item.status = 'unknown';
                    item.result = { application: 'unknown', stage: 'remove', error: { code: 'archive-outcome-unknown', diagnostic: this.redact(String(error?.message ?? error)) } };
                    stopped = true; continue;
                }
                if (!removed || !COMPLETE_APPLICATIONS.has(removed.application)) {
                    item.status = 'unknown';
                    item.result = { application: 'unknown', stage: 'remove', error: { code: 'archive-outcome-unknown', diagnostic: 'The Host returned no complete removal result.' } };
                    stopped = true; continue;
                }
                let handoff = false;
                if (removed.application !== 'applied') {
                    item.result = await this.completeResult(removed);
                    // `restart-required` with `changed: true` means the Host altered the
                    // profile but kept the plugin running. Keep the verified target on disk
                    // and finish at the next start instead of leaving the package removed.
                    if (removed.application === 'restart-required' && removed.changed !== false) handoff = true;
                    else {
                        item.status = removed.application === 'restart-required' ? 'restart-required' : 'failed';
                        stopped = true; continue;
                    }
                }
                const afterRemoval = (await this.snapshot()).bundles.find(bundle => bundle.name === item.name);
                if (afterRemoval?.installed) { item.status = 'failed'; item.diagnostic = 'external-target-appeared'; stopped = true; continue; }
                item.origin = PUBLIC_REGISTRY; item.archivePath = next.archivePath;
                job.activeInstall = { name: item.name, requestId: job.id, recovery: false };
                let result;
                try { result = await this.hostStep(item, () => this.manager.installBundle(next.archivePath, { enabled: item.enabled, saveExact: true, expected: { name: item.name, version: item.to }, requestId: job.id })); }
                catch (error) {
                    item.status = 'unknown';
                    item.result = { application: 'unknown', stage: 'install', error: { code: 'archive-outcome-unknown', diagnostic: this.redact(String(error?.message ?? error)) } };
                    job.activeInstall = null; stopped = true; continue;
                }
                if (!result || !COMPLETE_APPLICATIONS.has(result.application)) {
                    item.status = 'unknown';
                    item.result = { application: 'unknown', stage: 'install', error: { code: 'archive-outcome-unknown', diagnostic: 'The Host returned no complete install result.' } };
                    job.activeInstall = null; stopped = true; continue;
                }
                if (handoff) {
                    if (result.application === 'failed' || result.application === 'cancelled') {
                        await this.restoreAfterRemoval(job, item, previous, 'restart-handoff-unverified');
                        item.status = 'failed'; stopped = true; continue;
                    }
                    const directory = await this.resolvePackage(item.name);
                    let bytes = false; try { await this.stager.verifyInstalledOriginal(next, directory); bytes = true; } catch { /* reported below */ }
                    item.result = bytes ? { application: 'restart-required', stage: 'install', changed: true, restartRequired: true, restartReason: removed.restartReason ?? null }
                        : { application: 'unknown', error: { code: 'restart-handoff-unverified', diagnostic: 'The target bytes could not be verified after a restart-required removal.' } };
                    item.status = bytes ? 'restart-required' : 'unknown';
                    if (bytes) {
                        await this.recordRestartHandoff(item, next, 'archive');
                        continue;
                    }
                    stopped = true; continue;
                }
                result = await this.verifyInstalled(item, item.nextReference, result);
                item.result = await this.completeResult(result);
                if (result.application === 'applied') { item.status = 'updated'; continue; }
                if (result.application === 'restart-required') {
                    let bytes = false;
                    try { await this.stager.verifyInstalledOriginal(next, await this.resolvePackage(item.name)); bytes = true; } catch { /* reported below */ }
                    if (bytes) {
                        item.status = 'restart-required';
                        await this.recordRestartHandoff(item, next, 'archive');
                        if (result.changed !== false) continue;
                    } else {
                        item.status = 'unknown';
                        item.result = { application: 'unknown', error: { code: 'restart-handoff-unverified', diagnostic: 'The target bytes could not be verified after a restart-required install.' } };
                    }
                    stopped = true; continue;
                }
                item.status = 'failed'; stopped = true;
                // Failed target cleanup must succeed before recovery, never swallow its result.
                const after = (await this.snapshot()).bundles.find(bundle => bundle.name === item.name);
                let cleanup;
                if (after?.installed) {
                    if (!await this.ownedTarget(item)) { item.restore = { application: 'failed', diagnostic: 'external-target-not-removed' }; continue; }
                    try { cleanup = await this.hostStep(item, () => this.manager.removeBundle(item.name)); }
                    catch (error) { cleanup = { application: 'failed', stage: 'remove', error: { code: 'operation-exception', diagnostic: String(error?.message ?? error) } }; }
                }
                if (cleanup && cleanup.application !== 'applied') { item.restore = { application: 'failed', stage: 'remove', diagnostic: 'target-cleanup-failed', result: await this.completeResult(cleanup) }; continue; }
                if ((await this.snapshot()).bundles.find(bundle => bundle.name === item.name)?.installed) { item.restore = { application: 'failed', diagnostic: 'external-target-appeared' }; continue; }
                try {
                    job.activeInstall = { name: item.name, requestId: randomUUID(), recovery: true };
                    const targetVerification = item.verification;
                    const restored = await this.hostStep(item, () => this.manager.installBundle(previous.archivePath, { enabled: item.enabled, saveExact: true, expected: { name: item.name, version: item.from }, requestId: job.activeInstall.requestId }));
                    item.restore = await this.completeResult(await this.verifyInstalled(item, item.previousReference, restored));
                    item.restoreVerification = item.verification; item.verification = targetVerification;
                } catch (error) { item.restore = { application: 'failed', stage: 'install', error: { code: 'operation-exception', diagnostic: this.redact(String(error?.message ?? error)) } }; }
                } finally {
                    await this.cleanupIncompatibleExemption(job, item, exemptionState);
                    item.ms = Math.max(0, this.now() - itemStarted);
                    // Our own checks before and after the official manager's work, kept apart
                    // from the Host's remove/install/reload so the panel can show where time went.
                    if (item.hostStartedAt !== undefined && item.hostFinishedAt !== undefined) {
                        item.verifyBeforeMs = Math.max(0, item.hostStartedAt - itemStarted);
                        item.hostMs = Math.max(0, item.hostFinishedAt - item.hostStartedAt);
                        item.verifyAfterMs = Math.max(0, item.ms - item.verifyBeforeMs - item.hostMs);
                    }
                    delete item.hostStartedAt; delete item.hostFinishedAt;
                }
            } } finally {
                for (const { item } of staged) {
                    await this.persistItemOutcome(job, item); await this.rememberFailure(job, item);
                }
            }
        }, { signal: job.controller.signal, taskPolicy: job.record.taskPolicy ?? 'wait-for-idle', confirmCancel: job.record.confirmCancel, cancelTargets: job.cancelTargets,
            onCancelled: state => { job.record.taskCancellation = state; this.step(job, 'user-confirmed-task-stop'); },
            onWaiting: state => { job.waiting = state; } });
        } finally {
            const gateFinished = this.now();
            job.record.timings.waitMs = elapsedMs(commitStarted, executionStarted ?? gateFinished);
            job.record.timings.executionMs = executionStarted === undefined ? 0 : elapsedMs(executionStarted, gateFinished);
            job.record.timings.commitMs = elapsedMs(commitStarted, gateFinished);
        }
        const finishedAt = this.now();
        job.phase = 'finished'; job.record.phase = 'finished'; job.record.finishedAt = new Date(finishedAt).toISOString();
        job.record.timings = timingFacts({ ...job.record.timings, totalMs: elapsedMs(Date.parse(job.record.startedAt), finishedAt) }) ?? {};
        job.record.outcome = job.record.items.every(item => ['updated', 'restored'].includes(item.status)) ? 'applied'
            : job.record.items.some(item => item.status === 'unknown') ? 'unknown'
            : job.record.items.some(item => item.status === 'failed') ? 'failed'
            : job.record.items.some(item => item.status === 'restart-required') ? 'restart-required' : 'failed';
        await this.store.put(job.record);
    }
    async assertRegistryTransport(registry, signal) {
        // The chosen query must be public npm, but the Host owns its existing
        // fallback/dependency transport. Preflight bytes do not constrain refetch.
        if (!approvedPublicRegistry(registry)) throw new DoctorError('registry-origin-unsupported','The confirmed query origin is not an approved public npm source.');
        signal?.throwIfAborted();
    }
    /** Grant an exact-version Host exemption immediately before an explicitly confirmed incompatible update. */
    async grantIncompatibleExemption(job, item) {
        const target = item.exemptionTarget ?? `${item.name}@${item.to}`;
        const runtimeVersion = item.exemptionRuntime ?? this.runtimeVersion;
        if (typeof this.manager?.setVersionExemption !== 'function') {
            item.status = 'failed';
            item.exemption = { target, runtimeVersion, granted: false, previouslyExempted: false };
            item.result = { application: 'failed', stage: 'enable', error: { code: 'version-exemption-unavailable', diagnostic: 'The Host version-exemption API is unavailable.' } };
            return { ok: false, grantedNew: false, target, runtimeVersion };
        }
        const previouslyExempted = await this.hasVersionExemption(item.name, item.to, runtimeVersion);
        if (previouslyExempted) {
            item.exemption = { target, runtimeVersion, granted: true, previouslyExempted: true };
            return { ok: true, grantedNew: false, target, runtimeVersion };
        }
        this.step(job, 'granting-exemption-' + item.name);
        let result;
        try {
            result = await this.hostStep(item, () => this.manager.setVersionExemption(target, runtimeVersion, true, true));
        } catch (error) {
            item.status = 'unknown';
            item.exemption = { target, runtimeVersion, granted: 'unknown', previouslyExempted: false };
            item.result = { application: 'unknown', stage: 'enable', error: { code: 'version-exemption-outcome-unknown', diagnostic: this.redact(String(error?.message ?? error)) } };
            return { ok: false, grantedNew: false, target, runtimeVersion };
        }
        if (!result || !COMPLETE_APPLICATIONS.has(result.application)) {
            item.status = 'unknown';
            item.exemption = { target, runtimeVersion, granted: 'unknown', previouslyExempted: false };
            item.result = { application: 'unknown', stage: 'enable', error: { code: 'version-exemption-outcome-unknown', diagnostic: 'The Host returned no complete exemption result.' } };
            return { ok: false, grantedNew: false, target, runtimeVersion };
        }
        if (result.application !== 'applied' && result.application !== 'restart-required') {
            item.status = 'failed';
            item.exemption = { target, runtimeVersion, granted: false, previouslyExempted: false };
            item.result = await this.completeResult(result);
            return { ok: false, grantedNew: false, target, runtimeVersion };
        }
        item.exemption = { target, runtimeVersion, granted: true, previouslyExempted: false };
        return { ok: true, grantedNew: true, target, runtimeVersion };
    }
    /** Revoke a newly granted exemption when the incompatible update clearly failed and did not leave the target installed. */
    async cleanupIncompatibleExemption(job, item, exemptionState) {
        if (!exemptionState?.grantedNew || item.status !== 'failed') return;
        try {
            const observed = (await this.snapshot()).bundles.find(value => value.name === item.name);
            if (observed?.installed && observed.version === item.to) return;
            this.step(job, 'revoking-exemption-' + item.name);
            const revoked = await this.hostStep(item, () => this.manager.setVersionExemption(exemptionState.target, exemptionState.runtimeVersion, false));
            item.exemption = {
                ...item.exemption,
                revokedOnFailure: revoked?.application === 'applied' || revoked?.application === 'restart-required',
                revokeApplication: revoked?.application ?? 'unknown',
            };
        } catch (error) {
            item.exemption = {
                ...item.exemption,
                revokedOnFailure: false,
                revokeError: this.redact(String(error?.message ?? error)),
            };
        }
    }
    expectedHostState(bundle, rows, expectedRows = []) {
        // A deselected bundle contributes no live Loader rows. Selected bundles
        // may retain independently disabled rows; only enabled rows must be active.
        const observations = expectedRows.map(expected => ({ expected, live: rows.find(row =>
            row.patchId === expected.id || row.entryId === 'include:' + expected.id) }));
        const identityMatches = expectedRows.length > 0 && observations.every(({ expected, live }) =>
            !live ? bundle?.enabled === false : live.moduleName === expected.name
                && typeof live.enabled === 'boolean' && (live.enabled ? bundle?.enabled === true : live.fiberPhase !== 'active'));
        const enabled = observations.filter(({ live }) => live?.enabled === true);
        const activeRows = enabled.filter(({ live }) => live.fiberPhase === 'active').length;
        const verified = identityMatches && activeRows === enabled.length;
        return { verified, status: verified ? enabled.length ? 'active' : 'disabled' : 'unknown', activeRows, totalRows:expectedRows.length };
    }
    async verifyRegistryInstalled(item, staged, result, field = 'verification') {
        return verifyRegistryInstalled(this, item, staged, result, field);
    }
    async performMigration(job, item, next, previous) {
        return performMigration(this, job, item, next, previous);
    }
    async performRegistryUpdate(job, item, next, previous) {
        return performRegistryUpdate(this, job, item, next, previous);
    }
    async verifyInstalled(item, staged, result) {
        const { bundles, rows } = await this.snapshot(); const bundle = bundles.find(value => value.name === item.name);
        const state = bundle ? bundleState(bundle, rows) : { state: 'missing', activeRows: 0, totalRows: 0 };
        let exact = bundle?.version === staged.version && archiveKey(this.stager.root, bundle.source) === staged.archiveKey;
        let dependency = null;
        if(exact&&result.application==='applied'){
            try{
                const directory=await this.resolvePackage(item.name);
                if(item.installMode==='registry-migration'||item.originRecoveryMode==='registry-migration')await this.stager.verifyInstalledArchive(staged,directory);
                const graph=await inspectDependencyGraph(directory,staged.manifest,undefined,{tolerant:true});
                dependency={packages:graph.packageCount,files:graph.fileCount,unresolved:graph.unresolved.length,digest:graph.digest};
            }catch{exact=false;}
        }
        const expectedRows=staged.rows?.map(row=>({...row}));
        const host=expectedRows?.length ? this.expectedHostState(bundle,rows,expectedRows) : null;
        item.verification = { package: { status: exact ? 'verified' : 'failed', version: bundle?.version ?? null },
            host: host ? {status:host.status,activeRows:host.activeRows,totalRows:host.totalRows} : { status: !bundle?.enabled ? 'disabled' : state.state === 'active' ? 'active' : state.state === 'inactive' || state.state === 'partial' ? 'inactive' : 'unknown', activeRows: state.activeRows, totalRows: state.totalRows },
            ...(dependency ? { dependency } : {}) };
        const hostMatches=host ? host.verified && bundle?.enabled===item.enabled : !item.enabled || state.state==='active';
        if (result.application === 'applied' && (!exact || !hostMatches)) return { ...result, application: 'failed', error: { code: 'installed-state-mismatch', diagnostic: 'Exact archive/version and enabled Host rows were not verified after installation.' } };
        return result;
    }
    async ownedTarget(item) {
        const bundle = (await this.snapshot()).bundles.find(value => value.name === item.name);
        return bundle?.installed && bundle.version === item.to && archiveKey(this.stager.root, bundle.source) === item.nextReference.archiveKey ? bundle : null;
    }
    async performRecovery(job, item, staged, current) {
        const recovery = this.recoveryFor(item.name);
        if (!recovery || recovery.id !== item.recoveryId || this.fingerprint(current) !== recovery.expectedFingerprint) throw new DoctorError('recovery-source-changed', 'Recovery target changed.');
        if (item.installMode === 'registry-spec') {
            await this.performRegistryRecovery(job,item,staged,current,recovery);
            return;
        }
        if(item.originRecoveryMode==='registry-migration'){
            if(current?.installed){
                if(current.update==='registry'){const reference=[recovery.previous,recovery.next].find(value=>value.version===current.version);if(!reference||current.source!==`${item.name}@${current.version}`)throw new DoctorError('recovery-source-changed','The current source is not the recorded registry target.');await this.stager.verifyInstalledOriginal(await this.stager.reopen(reference),await this.resolvePackage(item.name));}
                else if (!this.isLegacyGeneration(recovery.previous)) await this.stager.verifyInstalledArchive(recovery.previous,await this.resolvePackage(item.name));
            }
            await this.identities.prepare({...recovery,status:'prepared',dispatchStarted:true});
            if(this.fingerprint((await this.snapshot()).bundles.find(value=>value.name===item.name))!==item.fingerprint)throw new DoctorError('recovery-source-changed','Recovery target changed before mutation.');
        }
        // A structural bundle is restored by installing the recorded archive over it.
        // Removing it first would restore the base providers it suppresses and race
        // their re-registration, which is the duplicate-service failure.
        if (current?.installed && item.structural !== true) {
            let removed;
            try { removed = await this.hostStep(item, () => this.manager.removeBundle(item.name)); }
            catch (error) {
                item.status = 'unknown';
                if (item.originRecoveryMode === 'registry-migration') item.registryOutcomeUnknown = true;
                item.result = { application: 'unknown', stage: 'remove', error: { code: 'recovery-outcome-unknown', diagnostic: this.redact(String(error?.message ?? error)) } };
                return;
            }
            if (!removed || !COMPLETE_APPLICATIONS.has(removed.application)) {
                item.status = 'unknown';
                if (item.originRecoveryMode === 'registry-migration') item.registryOutcomeUnknown = true;
                item.result = { application: 'unknown', stage: 'remove', error: { code: 'recovery-outcome-unknown', diagnostic: 'The Host returned no complete removal result.' } };
                return;
            }
            if (removed.application !== 'applied') { item.result = await this.completeResult(removed); item.status = removed.application==='restart-required'?'restart-required':'failed'; return; }
        }
        const afterRemove = (await this.snapshot()).bundles.find(value => value.name === item.name);
        // A structural restore intentionally overwrites the installed copy, so the
        // presence of a target here is the expected state, not an external override.
        if (item.structural !== true && afterRemove?.installed) { item.status = 'failed'; item.diagnostic = 'external-target-appeared'; return; }
        // Overwriting is only allowed while the installed copy is still the recorded
        // target of this recovery; anything else is another party's decision.
        if (item.structural === true && afterRemove?.installed
            && !(afterRemove.version === recovery.next?.version || afterRemove.version === recovery.previous?.version)) {
            item.status = 'failed'; item.diagnostic = 'external-target-not-restored'; return;
        }
        item.status = 'updating'; this.step(job, 'restoring-' + item.name);
        // Restoration has a separate request id; cancelling an update id cannot cancel recovery.
        job.activeInstall = { name: item.name, requestId: randomUUID(), recovery: true };
        let result;
        try {
            result = await this.hostStep(item, () => this.manager.installBundle(staged.archivePath, { enabled: item.enabled, saveExact: true, expected: { name: item.name, version: item.to }, requestId: job.activeInstall.requestId }));
        } catch (error) {
            item.status = 'unknown';
            if (item.originRecoveryMode === 'registry-migration') item.registryOutcomeUnknown = true;
            item.result = { application: 'unknown', stage: 'install', error: { code: 'recovery-outcome-unknown', diagnostic: this.redact(String(error?.message ?? error)) } };
            job.activeInstall = null;
            return;
        }
        if (!result || !COMPLETE_APPLICATIONS.has(result.application)) {
            item.status = 'unknown';
            if (item.originRecoveryMode === 'registry-migration') item.registryOutcomeUnknown = true;
            item.result = { application: 'unknown', stage: 'install', error: { code: 'recovery-outcome-unknown', diagnostic: 'The Host returned no complete recovery install result.' } };
            job.activeInstall = null;
            return;
        }
        const observedArchiveApplication=result.application;
        result = await this.verifyInstalled(item, item.nextReference, result);
        if(item.originRecoveryMode==='registry-migration'&&observedArchiveApplication==='applied'&&result.application!=='applied')item.registryOutcomeUnknown=true;
        item.result = await this.completeResult(result);
        if (result.application === 'applied') item.status = 'restored';
        else if (result.application === 'restart-required') {
            item.status = 'restart-required';
            if (result.changed !== false && this.restartRoot) {
                let bytes = false;
                try { await this.stager.verifyInstalledOriginal(staged, await this.resolvePackage(item.name)); bytes = true; } catch { /* keep without handoff if disk does not match */ }
                if (bytes) {
                    const handoffItem = { ...item, from: item.from ?? recovery.to, previousReference: recovery.next ?? item.previousReference };
                    await this.recordRestartHandoff(handoffItem, staged, 'archive', 'restore');
                    item.restartHandoff = true;
                }
            }
        } else item.status = 'failed';
        job.activeInstall = null;
    }
    async performRegistryRecovery(job, item, staged, current, recovery) {
        return performRegistryRecovery(this, job, item, staged, current, recovery);
    }
    /** Roll back a previously succeeded update to its exact recorded previous version. */
    async performRollback(job, item, staged, current) {
        const rollback = this.rollbackFor(item.name);
        if (!rollback || rollback.id !== item.rollbackId || this.fingerprint(current) !== rollback.expectedFingerprint) {
            item.status = 'failed'; item.diagnostic = 'rollback-source-changed'; return;
        }
        item.status = 'updating'; this.step(job, 'rolling-back-' + item.name);
        const useRegistry = item.installMode === 'registry-spec';
        if (current?.installed && (useRegistry || item.structural !== true)) {
            let removed;
            try { removed = await this.hostStep(item, () => this.manager.removeBundle(item.name)); }
            catch (error) {
                item.status = 'unknown';
                item.result = { application: 'unknown', stage: 'remove', error: { code: 'rollback-outcome-unknown', diagnostic: this.redact(String(error?.message ?? error)) } };
                return;
            }
            if (!removed || !COMPLETE_APPLICATIONS.has(removed.application)) {
                item.status = 'unknown';
                item.result = { application: 'unknown', stage: 'remove', error: { code: 'rollback-outcome-unknown', diagnostic: 'The Host returned no complete removal result.' } };
                return;
            }
            if (removed.application !== 'applied') {
                item.result = await this.completeResult(removed);
                item.status = removed.application === 'restart-required' ? 'restart-required' : 'failed';
                return;
            }
            if ((await this.snapshot()).bundles.find(value => value.name === item.name)?.installed) {
                item.status = 'failed'; item.diagnostic = 'external-target-appeared'; return;
            }
        }
        job.activeInstall = { name: item.name, requestId: randomUUID(), recovery: true };
        try {
            if (useRegistry) {
                let result;
                try {
                    result = await this.hostStep(item, () => this.manager.installBundle(`${item.name}@${item.to}`, {
                        registry: item.registry, enabled: item.enabled, saveExact: true,
                        expected: { name: item.name, version: item.to }, requestId: job.activeInstall.requestId,
                    }));
                } catch (error) {
                    item.status = 'unknown';
                    item.result = { application: 'unknown', stage: 'install', error: { code: 'rollback-outcome-unknown', diagnostic: this.redact(String(error?.message ?? error)) } };
                    return;
                }
                if (!result || !COMPLETE_APPLICATIONS.has(result.application)) {
                    item.status = 'unknown';
                    item.result = { application: 'unknown', stage: 'install', error: { code: 'rollback-outcome-unknown', diagnostic: 'The Host returned no complete rollback install result.' } };
                    return;
                }
                const verified = await this.verifyRegistryInstalled(item, staged, result);
                item.result = await this.completeResult(verified);
                if (verified.application === 'applied') { item.status = 'restored'; return; }
                if (verified.application === 'restart-required') {
                    item.status = 'restart-required';
                    if (verified.changed !== false && this.restartRoot
                        && item.verification?.package?.status === 'verified' && item.verification?.source?.status === 'verified') {
                        await this.recordRestartHandoff(item, staged, 'registry-spec', 'rollback');
                    }
                    return;
                }
                // If reinstalling the old npm spec failed before placing verified bytes on disk
                // (offline, mirror drop, or package refusal), fall back to the verified local
                // previous archive. When the exact npm package is already verified on disk and
                // only in-process activation failed, reinstalling identical bytes from a local
                // archive would not fix module reload and would needlessly lose registry identity.
                const exactNpmOnDisk = item.verification?.package?.status === 'verified' && item.verification?.source?.status === 'verified';
                if ((verified.application === 'failed' || verified.application === 'cancelled') && !exactNpmOnDisk) {
                    const observed = (await this.snapshot()).bundles.find(value => value.name === item.name);
                    const ownedLeftover = !observed?.installed
                        || (observed.version === item.to && observed.source === `${item.name}@${item.to}`)
                        || (observed.version === item.from && observed.source === `${item.name}@${item.from}`);
                    if (ownedLeftover) {
                        if (observed?.installed && item.structural !== true) {
                            let cleanup;
                            try { cleanup = await this.hostStep(item, () => this.manager.removeBundle(item.name)); }
                            catch { cleanup = null; }
                            if (cleanup?.application !== 'applied') { item.status = 'failed'; return; }
                        }
                        const targetVerification = item.verification;
                        let fallback;
                        try {
                            await this.stager.verify(staged);
                            job.activeInstall = { name: item.name, requestId: randomUUID(), recovery: true };
                            fallback = await this.hostStep(item, () => this.manager.installBundle(staged.archivePath, {
                                enabled: item.enabled, saveExact: true,
                                expected: { name: item.name, version: item.to }, requestId: job.activeInstall.requestId,
                            }));
                        } catch (error) {
                            item.status = 'unknown';
                            item.restore = { application: 'unknown', source: 'local-archive-restore', error: { code: 'local-archive-restore-unknown', diagnostic: this.redact(String(error?.message ?? error)) } };
                            return;
                        }
                        if (!fallback || !COMPLETE_APPLICATIONS.has(fallback.application)) {
                            item.status = 'unknown';
                            item.restore = { application: 'unknown', source: 'local-archive-restore', error: { code: 'local-archive-restore-unknown' } };
                            return;
                        }
                        const checked = await this.verifyInstalled(item, item.nextReference, fallback);
                        item.restoreVerification = item.verification;
                        item.verification = targetVerification;
                        item.restore = await this.completeResult({ ...checked, source: 'local-archive-restore' });
                        if (checked.application === 'applied') {
                            item.localArchiveFallback = true;
                            item.status = 'restored';
                            return;
                        }
                        if (checked.application === 'restart-required') {
                            item.localArchiveFallback = true;
                            item.status = 'restart-required';
                            if (checked.changed !== false && this.restartRoot) {
                                let bytes = false;
                                try { await this.stager.verifyInstalledOriginal(staged, await this.resolvePackage(item.name)); bytes = true; } catch { /* ignore */ }
                                if (bytes) await this.recordRestartHandoff(item, staged, 'archive', 'rollback');
                            }
                            return;
                        }
                        item.status = 'failed';
                        return;
                    }
                }
                item.status = 'failed';
                return;
            }
            let result;
            try {
                result = await this.hostStep(item, () => this.manager.installBundle(staged.archivePath, {
                    enabled: item.enabled, saveExact: true,
                    expected: { name: item.name, version: item.to }, requestId: job.activeInstall.requestId,
                }));
            } catch (error) {
                item.status = 'unknown';
                item.result = { application: 'unknown', stage: 'install', error: { code: 'rollback-outcome-unknown', diagnostic: this.redact(String(error?.message ?? error)) } };
                return;
            }
            if (!result || !COMPLETE_APPLICATIONS.has(result.application)) {
                item.status = 'unknown';
                item.result = { application: 'unknown', stage: 'install', error: { code: 'rollback-outcome-unknown', diagnostic: 'The Host returned no complete rollback install result.' } };
                return;
            }
            const verified = await this.verifyInstalled(item, item.nextReference, result);
            item.result = await this.completeResult(verified);
            if (verified.application === 'applied') { item.status = 'restored'; return; }
            if (verified.application === 'restart-required') {
                item.status = 'restart-required';
                if (verified.changed !== false && this.restartRoot) {
                    let bytes = false;
                    try { await this.stager.verifyInstalledOriginal(staged, await this.resolvePackage(item.name)); bytes = true; } catch { /* keep without handoff if disk does not match */ }
                    if (bytes) {
                        await this.recordRestartHandoff(item, staged, 'archive', 'rollback');
                    }
                }
                return;
            }
            item.status = 'failed';
        } finally { job.activeInstall = null; }
    }
    async verifyRegistryRecoverySource(item,staged,signal) {
        const fetched=await this.stager.stage(item.name,staged.version,{signal,origin:item.registry??PUBLIC_REGISTRY});
        if (fetched.originalSha256 !== staged.originalSha256) throw new DoctorError('recovery-archive-changed','The recorded public old version changed.');
        signal?.throwIfAborted();
    }
    /** Finish or undo a restart handoff recorded by an earlier process. */
    async resumePendingRestart() {
        return resumePendingRestart(this);
    }
    async recordRestartHandoff(item, reference, installMode, kind) {
        await appendPendingRestart(this.restartRoot, { name: item.name, from: item.from, to: item.to, installMode,
            enabled: item.enabled, registry: item.registry, rows: reference?.rows, nextReference: item.nextReference, previousReference: item.previousReference,
            structural: item.structural === true, ...(kind ? { kind } : {}), originPid: process.pid });
        item.restartHandoff = true;
    }
    /**
     * Undo a removal the running Host could not complete in-process. A `restart-required`
     * removal reports `changed: true`: the profile has already lost the package while this
     * process still executes it, so the original archive is reinstalled and its bytes are
     * verified before the failure is reported.
     */
    async restoreAfterRemoval(job, item, previous, reason) {
        try {
            await this.stager.verify(previous);
            job.activeInstall = { name: item.name, requestId: job.id + '-rollback', recovery: true };
            const restored = await this.hostStep(item, () => this.manager.installBundle(previous.archivePath, { enabled: item.enabled, saveExact: true,
                expected: { name: item.name, version: item.from }, requestId: job.activeInstall.requestId }));
            if (!restored || !['applied', 'failed', 'cancelled', 'restart-required', 'overridden'].includes(restored.application)) {
                item.restore = { application: 'unknown', error: { code: 'restart-rollback-unknown' } };
                item.status = 'unknown';
                return;
            }
            item.restore = { ...restored, stage: restored.stage ?? 'install' };
            item.restoreKind = reason;
            let bytes = false;
            try { await this.stager.verifyInstalledOriginal(previous, await this.resolvePackage(item.name)); bytes = true; } catch { /* reported below */ }
            item.restoreInstalledBytes = bytes ? 'verified' : 'unverified';
            if (!bytes) item.status = 'unknown';
            else item.diagnostic = reason;
        } catch (error) {
            item.status = 'unknown';
            item.restore = { application: 'unknown', error: { code: 'restart-rollback-failed', diagnostic: this.redact(String(error?.message ?? error)) } };
        }
    }
    /** Keep the bounded last-failure detail even after history compaction. */
    async rememberFailure(job, item) {
        const failed = ['failed', 'unknown', 'restart-required'].includes(item?.status)
            || ['failed', 'unknown'].includes(item?.result?.application)
            || ['failed', 'unknown'].includes(item?.restore?.application);
        if (!failed) return;
        try {
            await this.failureLog.remember({
                id: (job.id ?? 'operation') + ':' + item.name,
                time: new Date(this.now()).toISOString(),
                package: item.name, from: item.from, to: item.to, installMode: item.installMode ?? null,
                operation: job.record?.operation ?? null, phase: job.record?.phase ?? null,
                status: item.status ?? null, outcome: item.result?.application ?? null,
                error: item.result?.error ?? null,
                restore: item.restore ? { application: item.restore.application, error: item.restore.error ?? null } : null,
                verification: item.verification ?? null,
                steps: (job.record?.steps ?? []).slice(-20),
            });
        } catch { /* bounded diagnostic retention never turns an outcome into success */ }
    }
    async persistItemOutcome(job, item) {
        if (job.record?.operation === 'batch-rollback') {
            if (['preparing', 'waiting', 'skipped'].includes(item.status)) return;
            const bundle = (await this.snapshot()).bundles.find(value => value.name === item.name);
            const rollback = this.rollbackFor(item.name);
            try {
                if (item.status === 'restored') {
                    const installedArchive = (item.installMode === 'archive' || item.localArchiveFallback) ? item.nextReference : null;
                    await this.identities.settle(item.name, installedArchive, null, null);
                } else if (item.restartHandoff === true) {
                    await this.identities.settle(item.name, this.lineageOf(bundle ?? { name: item.name }), null, null);
                } else if (item.status === 'unknown') {
                    await this.identities.settle(item.name, this.lineageOf(bundle ?? { name: item.name }), null, null);
                    this.sourceWarnings.set(item.name, 'update-outcome-unknown');
                } else if (rollback && this.fingerprint(bundle) !== rollback.expectedFingerprint) {
                    await this.identities.settle(item.name, this.lineageOf(bundle ?? { name: item.name }), null, null);
                }
            } catch {
                job.record.identityPersistenceWarning = 'identity-write-failed';
            }
            return;
        }
        const recovery = this.recoveryFor(item.name);
        if (!recovery) return;
        const bundle = (await this.snapshot()).bundles.find(value => value.name === item.name);
        if (['registry-spec', 'registry-migration'].includes(item.installMode) || item.originRecoveryMode === 'registry-migration') {
            return persistRegistryOutcome(this, item, bundle, recovery);
        }
        const key = this.stager?.root ? archiveKey(this.stager.root, bundle?.source) : null;
        if (['preparing','waiting'].includes(item.status)) { await this.identities.settle(item.name, this.lineageOf(bundle ?? {name:item.name}), null); return; }
        const references = [item.nextReference, item.previousReference].filter(Boolean);
        const installed = references.find(value => value.version === bundle?.version && value.archiveKey === key) ?? this.lineageOf(bundle ?? { name: item.name });
        const isRestored = item.status === 'restored' || item.restore?.application === 'applied';
        const ours = !bundle?.installed || this.fingerprint(bundle) === item.fingerprint || references.some(value => value.version === bundle.version && value.archiveKey === key);
        // An unknown result may already have applied, and a restart handoff is finished at
        // the next start. Neither is a failure, and neither may offer a recovery target.
        const unknown = item.status === 'unknown' || item.restartHandoff === true;
        const failed = !unknown && ours && !['updated', 'restored', 'waiting', 'skipped'].includes(item.status) && !isRestored;
        const rollbackRecord = !unknown && !failed && item.status === 'updated'
            && item.from && item.to && item.from !== item.to && item.previousReference && bundle?.installed
            ? {
                id: randomUUID(),
                batchId: recovery.failedBatchId,
                name: item.name,
                from: item.from,
                to: item.to,
                enabled: item.enabled,
                installMode: 'archive',
                structural: item.structural === true,
                registry: item.registry ?? PUBLIC_REGISTRY,
                previous: item.previousReference,
                expectedFingerprint: this.fingerprint(bundle),
                updatedAt: new Date(this.now()).toISOString(),
            }
            : isRestored ? null : undefined;
        try {
            await this.identities.settle(item.name, installed ?? null, unknown ? { ...recovery, status: 'unknown', expectedFingerprint: this.fingerprint(bundle) } : failed ? { ...recovery, status: 'failed', expectedFingerprint: this.fingerprint(bundle) } : null, rollbackRecord);
            if (failed) { item.recoveryId = recovery.id; item.restoreVersion = recovery.from; }
            else { delete item.recoveryId; delete item.restoreVersion; }
        } catch {
            job.record.identityPersistenceWarning = 'identity-write-failed';
            // Actual management outcomes remain as observed. Durable recovery is unavailable
            // until the separate identity record can be committed.
        }
    }
    cancelWait(id) {
        if (this.selfUpdate?.job?.id === id) return this.selfUpdate.cancelWait(id);
        const job = this.jobs.get(id);
        if (!job || job.phase !== 'waiting') throw new DoctorError('too-late', 'Only a not-yet-started batch can be cancelled.');
        job.controller.abort(WAIT_CANCELLED); return { cancelled: true };
    }
    async commit(ticket, choices = {}) {
        if (this.selfUpdate?.hasTicket(ticket)) return this.selfUpdate.commit(ticket, choices);
        const prepared = this.tickets.get(ticket);
        this.tickets.delete(ticket);
        if (!prepared || this.now() > Date.parse(prepared.plan.expiresAt)) throw new DoctorError('stale-confirmation', 'Confirmation expired; prepare again.');
        if (!prepared.batch) throw new DoctorError('use-batch-flow', 'Only guarded batch confirmations can change plugins.');
        return this.commitBatch(ticket, prepared, choices);
    }
    trimJobs() {
        const snapshots = new Map(this.store.records.map(value => [value.id, value]));
        const retained = new Set(snapshots.keys());
        for (const [id, job] of this.jobs) if (job !== this.busy && job.phase === 'finished') {
            if (!retained.has(id)) this.jobs.delete(id);
            else { job.record = snapshots.get(id); job.steps = job.record.steps ?? []; job.boundedlogs = []; job.controller = null; job.cancelTargets = []; }
        }
        while (this.jobs.size > 81) {
            const entry = [...this.jobs].find(([, job]) => job !== this.busy && job.phase === 'finished');
            if (!entry) break; this.jobs.delete(entry[0]);
        }
    }
    step(job, value) { job.steps.push({ step: value, time: new Date(this.now()).toISOString() }); if (job.steps.length > 100) job.steps.splice(0, job.steps.length - 100); }
    onInstallProgress(value) {
        const job = this.busy;
        if (!job?.activeInstall || value.requestId !== job.activeInstall.requestId) return;
        job.installProgress = { phase: value.phase, name: job.activeInstall.name, requestId: value.requestId };
    }
    onInstallLog(value) {
        const job = this.busy;
        if (!job?.activeInstall || value.requestId !== job.activeInstall.requestId || typeof value.text !== 'string') return;
        const chunk = this.redact({ name: job.activeInstall.name, stream: value.stream, text: value.text.slice(0, 4000) });
        job.boundedlogs = [...job.boundedlogs ?? [], chunk].slice(-40);
    }
    onUpdateState(value) {
        const job = this.jobs.get(value.requestId);
        if (job?.phase === 'running') this.step(job, value.step);
    }
    async observe(value) {
        if (!value || !['started', 'settled', 'unknown'].includes(value.phase)) return;
        if (value.phase === 'started' && value.target === SELF && (value.reason === 'remove' || (value.reason === 'bundle' && value.enabled === false))) {
            this.closed = true;
            if (this.busy?.phase === 'waiting') this.busy.controller?.abort(new Error('updater-unloading'));
        }
        if (value.phase === 'started') {
            // Distinguish our own in-flight manager calls from external manager/CLI operations
            // so parallel operation events do not spuriously flag this service as externalBusy.
            const ownDispatch = this.ownOperations > 0 || (this.selfUpdate?.job?.dispatched === true && value.target === SELF);
            if (ownDispatch) this.ownOperationIds.add(value.id);
            else {
                this.external.add(value.id);
                // A name-less install or a row-level operation may affect any
                // candidate. Revoke the in-memory proof before any async work.
            }
        } else {
            this.ownOperationIds.delete(value.id);
            this.external.delete(value.id);
        }
        // The public event deliberately excludes exception text. Capture only its whitelist.
        const event = Object.fromEntries(['id', 'time', 'reason', 'target', 'stage', 'enabled', 'version', 'phase', 'application', 'changed', 'errorCode', 'restartReason'].filter(key => value[key] !== undefined).map(key => [key, value[key]]));
        await this.store.put({ id: 'event-' + value.id, package: value.target, phase: value.phase === 'started' ? 'running' : value.phase,
            operation: value.reason, origin: 'official-event', time: value.time, event,
            detailedDiagnosticAvailable: false, diagnosticNotice: 'Official operation events retain error codes only; use this panel for complete results.' });
    }
    async completeResult(result) {
        if (!result) return { application: 'failed', error: { code: 'missing-result' } };
        const copy = { ...result };
        const logPath = result.packageResult?.logPath;
        if (logPath) {
            try {
                const root = await realpath(join(this.profile.dir, '.plugin-manager', 'logs'));
                const candidate = await realpath(logPath);
                const rel = relative(root, candidate);
                if (!rel || isAbsolute(rel) || rel.split(sep).includes('..')) throw new Error('untrusted-log');
                const info = await lstat(candidate);
                if (!info.isFile() || info.isSymbolicLink() || info.size > 256_000) throw new Error('log-limit');
                copy.completeInstallLog = await readFile(candidate, 'utf8');
            } catch { copy.completeInstallLogUnavailable = true; }
        }
        return this.redact(copy);
    }
    operation(id) {
        const job = this.jobs.get(id);
        if (job) return this.redact({ phase: job.phase, steps: job.steps.slice(-100), waiting: job.waiting, record: job.record, after: job.after,
            installProgress: job.installProgress ?? null, boundedlogs: job.boundedlogs ?? [] });
        const record = this.store.records.find(item => item.id === id);
        if (record) return { phase: ['running','waiting','interrupted'].includes(record.phase) ? 'unknown' : 'finished', steps: record.steps ?? [], record };
        throw new DoctorError('unknown-operation', 'Operation not found; recheck current state.');
    }
    // Order of the Host's override/row lists is not an install identity; only their content is.
    fingerprint(bundle) { const canonical = list => [...list].map(value => JSON.stringify(value)).sort();
        return bundle ? createHash('sha256').update(JSON.stringify([bundle.name, bundle.version, bundle.source, bundle.enabled, bundle.installed, bundle.availability,
            canonical(bundle.overrides ?? []), canonical((bundle.rows ?? []).map(row => [row.rowId, row.moduleName, row.entryId]))])).digest('hex') : '<missing>'; }
    validateName(name) { if (typeof name !== 'string' || name.length > 214 || !NAME.test(name)) throw new DoctorError('invalid-name', 'An exact installed package name is required.'); }
    async dispose() {
        this.closed = true; this.tickets.clear();
        if (this.busy?.phase === 'waiting') this.busy.controller?.abort(new Error('updater-unloading'));
        // External disable/removal may already hold the official writer/HMR lock.
        // Never indefinitely await a job that needs that same lock from this disposer.
        if (this.busy?.work) {
            let timer;
            await Promise.race([this.busy.work, new Promise(resolve => { timer=setTimeout(resolve,5000); })]);
            clearTimeout(timer);
            if (this.busy) await this.store.put({ ...this.busy.record, phase:'interrupted', outcome:'unknown', summary:'updater-unloaded-before-result' });
        }
        await this.store.chain;
    }
}
export class DoctorError extends Error { constructor(code, message) { super(message); this.code = code; } }
