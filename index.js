import { join } from 'node:path';
import { realpath, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { SelfUpdateCoordinator } from './lib/self-update.js';
import { SelfUpdatePreflight } from './lib/self-update-policy.js';
import { GithubSelfUpdatePreflight } from './lib/self-update-github.js';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { readProfileManifest, getDshRuntimeVersion, resolveBundleDir, resolveProfileDir, evaluatePluginCompatibility, resolvePluginResource } from '@deepseek-ai/dsh-app-boot';
import { DoctorService } from './lib/service.js';
import { probeLocks } from './lib/locks.js';
import { createHandler, ROUTE } from './lib/http.js';
import { TaskGate } from './lib/task-gate.js';
import { RegistryStager } from './lib/staging.js';
import { UnionGenerationStager } from './lib/union-staging.js';
import { createRunningGenerationVerifier } from './lib/running-generation.js';
import { desktopManualUpdateContext } from './lib/manual-update.js';
import { ProxySettings, createProxyFetch } from './lib/proxy.js';
import { ParseCache } from './lib/parse-cache.js';
import { UnionArchiveRetention } from './lib/union-archive-retention.js';
import { desktopUnionRestartRuntime, UnionRestartQueue } from './lib/union-restart-queue.js';
import { UnionRestartCoordinator } from './lib/union-restart.js';
import { observeDesktopStartup, UnionOnlineCompaction } from './lib/union-online-compaction.js';

async function profileArchiveGuard(profile) {
    try {
        const require = createRequire(profile.installAnchor);
        const { withFileLock } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-atomic-write')).href);
        return {
            withProfileLock: work => withFileLock(join(profile.dir, 'package.json'), work, { waitMs: 1000 }),
            dependencySpecs: () => {
                const manifest = readProfileManifest('dsh', profile.dir);
                return ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
                    .flatMap(key => Object.values(manifest[key] ?? {}));
            },
        };
    } catch { return null; }
}

export const name = 'plugin-update-doctor';
export const inject = ['pluginManager', 'profileContext', 'agents'];

export async function apply(ctx) {
    const profile = ctx.profileContext;
    const taskGate = new TaskGate(ctx.agents);
    // An optional loopback proxy only changes this updater's own transport. The
    // Host manager and pnpm keep their own network configuration.
    const proxy = new ProxySettings(join(profile.home, 'cache', 'dsh-plugin-update-doctor', profile.name, 'proxy.json'));
    await proxy.load();
    const doctorFetch = createProxyFetch({ settings: proxy });
    // One process-wide parse cache: every staging route re-reads the same archives, and
    // identical bytes are parsed once. Hash checks are unaffected and still per-read.
    const parseCache = new ParseCache();
    const stager = new RegistryStager(join(profile.home, 'cache', 'dsh-plugin-update-doctor', profile.name, 'staged'), {
        fetcher: doctorFetch, parseCache,
        compatibility: manifest => evaluatePluginCompatibility(manifest, {}),
    });
    // Use the public manager Service. Its updateBundle implementation owns package operations
    // on the manager's providing context; teardown independence is verified by an isolated Host proof.
    const manager = ctx.get('pluginManager');
    const runtime = desktopUnionRestartRuntime(profile);
    const archiveGuard = runtime ? await profileArchiveGuard(profile) : null;
    const cacheRoot = join(profile.home, 'cache', 'dsh-plugin-update-doctor', profile.name);
    const unionCompaction = archiveGuard && new UnionOnlineCompaction(join(cacheRoot, 'union-host-observation.json'), {
        runtime, withProfileLock: archiveGuard.withProfileLock,
    });
    const unionStager = new UnionGenerationStager(join(cacheRoot, 'union-staged'), {
        registryStager: stager, fetcher: doctorFetch, parseCache,
        resolveOnlineCompaction: reference => unionCompaction?.canCompact(reference),
    });
    // The exact running Loader namespace is the only proof that the fresh generation
    // actually executed; ordinary installs keep the shared Host Schemastery identity.
    const verifyRunningGeneration = createRunningGenerationVerifier({
        entries: () => ctx.loader.entries(),
        resolveShared: (name, from) => resolvePluginResource(name, from),
    });
    const service = new DoctorService({
        manager, profile, runtimeVersion: getDshRuntimeVersion(),
        resolvePackage: async packageName => resolveBundleDir('dsh', packageName, profile.installAnchor, profile.dir),
        probeLocks, statePath: join(profile.home, 'cache', 'dsh-plugin-update-doctor', profile.name, 'history.json'), taskGate, stager, unionStager, verifyRunningGeneration, hmrAvailable:() => !!ctx.get('hmr'),
        manualContext: await desktopManualUpdateContext(profile, resolveProfileDir),
        proxy,
    });
    if (profile.name === 'desktop') {
        service.unionCompaction = unionCompaction;
        service.unionRetention = new UnionArchiveRetention(service, archiveGuard);
        service.unionRestart = new UnionRestartCoordinator(service, new UnionRestartQueue(join(cacheRoot, 'union-restart'), { runtime }));
    }
    await service.initialize();
    // Finish the previous handoff (or claim a compact update) after Host rows settle.
    const resumeTimer = setTimeout(() => {
        service.resumePendingRestart().catch(() => {
            if (!service.unionRestart) service.restartEvidence = { outcome: 'unknown', reason: 'resume-failed' };
        });
    }, 4000);
    resumeTimer.unref?.();
    ctx.effect(() => () => clearTimeout(resumeTimer), 'plugin-update-doctor: restart handoff');
    const selfUpdate = new SelfUpdateCoordinator({ manager, profile, taskGate,
        preflight: new SelfUpdatePreflight({ fetcher: doctorFetch, compatibility: manifest => evaluatePluginCompatibility(manifest, {}) }),
        githubPreflight: new GithubSelfUpdatePreflight({ fetcher: doctorFetch, compatibility: manifest => evaluatePluginCompatibility(manifest, {}) }),
        resolvePackage: async packageName => realpath(resolveBundleDir('dsh', packageName, profile.installAnchor, profile.dir)),
        resolveYamlVersion: async () => {
            const directory = await realpath(resolveBundleDir('dsh', 'dsh-plugin-update-doctor', profile.installAnchor, profile.dir));
            const require = createRequire(join(directory, 'package.json'));
            return JSON.parse(await readFile(require.resolve('yaml/package.json'), 'utf8')).version;
        },
        fingerprint: bundle => service.fingerprint(bundle), redact: service.redact,
        storeRoot: join(profile.home, 'cache', 'dsh-plugin-update-doctor', profile.name, 'self-updates'),
        unavailable: () => service.closed || !!service.busy || service.external.size > 0,
        guard: () => service.unionRestart?.assertNoPending(),
    });
    service.selfUpdate = selfUpdate;
    ctx.on('agent/status', payload => taskGate.observeStatus(payload));
    ctx.on('agent/pre-step', async (payload, next) => { await taskGate.beforeStep(payload); return next(); });
    ctx.on('plugin-manager/operation', value => service.observe(value));
    ctx.on('plugin-manager/update-state', value => service.onUpdateState(value));
    ctx.on('plugin-manager/install-state', value => service.onInstallProgress(value));
    ctx.on('plugin-manager/install-log', value => service.onInstallLog(value));
    if (unionCompaction) ctx.effect(() => observeDesktopStartup(ctx.get('appReady'), startup => {
        service.compactionReady = service.initializeUnionCompaction(startup);
    }), 'plugin-update-doctor: observe the Desktop startup for Union retention');
    ctx.effect(() => async () => { taskGate.dispose(); await selfUpdate.dispose(); await service.dispose(); }, 'plugin-update-doctor: history, self handoff and operations');
    ctx.inject(['connection'], scope => {
        scope.effect(() => scope.connection.fetch.register({
            path: ROUTE, methods: ['GET', 'POST'], requestBody: 'buffered', fetch: createHandler(service),
        }), 'plugin-update-doctor: authenticated panel API');
    });
    // Diagnostics are available to agents; confirming an update remains a user-only UI action.
    ctx.inject(['tools'], scope => {
        scope.tools.register(defineTool({
            name: 'plugin_update_doctor',
            description: 'Diagnose plugin update failures, inspect current Host activation, check read-only Windows file-use evidence, or prepare an update plan. It never installs, restores, kills processes or confirms updates; actual changes require the user in the Plugin update doctor panel.',
            parameters: {
                action: { type: 'string', required: true, enum: ['list', 'scan', 'diagnose', 'versions', 'locks', 'history', 'plan'] },
                name: { type: 'string', description: 'Exact profile-installed package name; required except list/history.' },
                version: { type: 'string', description: 'Exact offered semantic version for plan.' },
                operation: { type: 'string', enum: ['update', 'restore'], description: 'Plan only; restore requires a recorded failed update.' },
            },
            output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
            async execute(args, exec) {
                exec.signal.throwIfAborted();
                let answer;
                switch (args.action) {
                    case 'list': answer = await service.list(); break;
                    case 'scan': answer = await service.scan(exec.signal); break;
                    case 'diagnose': answer = await service.diagnose(args.name); break;
                    case 'versions': answer = await service.versions(args.name, exec.signal); break;
                    case 'locks': answer = await service.locks(args.name, exec.signal); break;
                    case 'history': answer = { records: service.store.list(args.name).slice(0, 20) }; break;
                    case 'plan': answer = await service.prepare({ name: args.name, version: args.version, operation: args.operation ?? 'update' }, { issueTicket: false, signal: exec.signal }); break;
                    default: throw new Error('Unknown diagnostic action.');
                }
                return JSON.stringify(service.redact(answer));
            },
            presentCall: args => ({ card: 'generic', title: 'Diagnose plugin update', kind: 'read', rawInput: args }),
        }));
    });
}
