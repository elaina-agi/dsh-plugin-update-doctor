import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    RESTART_MAX_ATTEMPTS, appendPendingRestart, clearPendingRestart, pendingRestartPath, readPendingRestart,
    readPendingRestarts, readRestartResult, resumePendingRestart, writePendingRestart,
} from '../lib/restart-lane.js';

const stageKey = version => version.replaceAll('.', '-');
const reference = (version, rows = [{ id: 'web-search-free', name: 'dsh-union-search' }]) => ({
    name: 'dsh-union-search', version, archiveKey: `${stageKey(version)}/package.tgz`, originalSha256: 'a'.repeat(64), rows,
});

async function fixture({ verified = true, rollback = { application: 'applied', stage: 'install', bytesVerified: true }, installed = true,
    version = '0.11.0', external = false, archiveAvailable = true } = {}) {
    const root = await mkdtemp(join(tmpdir(), 'dsh-restart-lane-'));
    const calls = [];
    const sourceOf = version => 'file:' + join(root, stageKey(version), 'package.tgz');
    const reopen = async ref => {
        if (!archiveAvailable) throw Error('missing rollback fixture');
        return { name: ref.name, version: ref.version, archivePath: join(root, 'previous.tgz') };
    };
    let bundle = { name: 'dsh-union-search', version, installed, enabled: true, source: sourceOf(external ? 'other' : version) };
    const service = {
        restartRoot: root,
        snapshot: async () => ({ bundles: [bundle], rows: [{ patchId: 'web-search-free', moduleName: 'dsh-union-search', enabled: true, fiberPhase: 'active' }] }),
        resolvePackage: async () => join(root, 'package'),
        expectedHostState: () => ({ verified: true, status: 'active', activeRows: 1, totalRows: 1 }),
        stager: {
            root,
            verifyInstalledArchive: async ref => { if (!verified && ref?.version === '0.11.0') throw Error('owned bytes differ'); },
            reopen,
        },
        manager: {
            removeBundle: async () => { calls.push(['remove']); bundle = { ...bundle, installed: false }; return { application: 'applied', changed: true }; },
            installBundle: async (path, options) => {
                calls.push(['install', path, options.expected.version]);
                if (rollback?.application === 'applied' || rollback?.application === 'restart-required') bundle = { ...bundle, installed: true, version: options.expected.version, source: sourceOf(options.expected.version) };
                return rollback;
            },
        },
        identities: { settle: async (...args) => calls.push(['settle', ...args.slice(0, 1)]) },
    };
    const cleanup = () => rm(root, { recursive: true, force: true });
    return { root, service, calls, cleanup };
}

const record = (overrides = {}) => ({ name: 'dsh-union-search', from: '0.10.25', to: '0.11.0', installMode: 'archive',
    enabled: true, rows: [{ id: 'web-search-free', name: 'dsh-union-search' }], nextReference: reference('0.11.0'), previousReference: reference('0.10.25'), ...overrides });

test('a pending handoff round-trips, is bounded and ignores a corrupt record', async () => {
    const { root, service, cleanup } = await fixture();
    try {
        await assert.equal(await readPendingRestart(root), null);
        await writePendingRestart(root, record({ attempts: 9 }));
        const pending = await readPendingRestart(root);
        assert.equal(pending.name, 'dsh-union-search');
        assert.equal(pending.structural, false, 'a record without the field is an ordinary replacement');
        assert.equal(pending.attempts, RESTART_MAX_ATTEMPTS, 'attempts never exceed the bound');
        assert.deepEqual(pending.rows, [{ id: 'web-search-free', name: 'dsh-union-search' }]);
        await writeFile(pendingRestartPath(root), '{"schema":99}');
        assert.equal(await readPendingRestart(root), null, 'an unknown schema is not acted on');
        await writeFile(pendingRestartPath(root), 'not json');
        assert.equal(await readPendingRestart(root), null);
        await clearPendingRestart(root);
        assert.equal(await readPendingRestart(root), null);
        assert.equal(await readRestartResult(root), null);
        void service;
    } finally { await cleanup(); }
});

test('a verified target settles as applied and clears the pending record', async () => {
    const { root, service, calls, cleanup } = await fixture({ verified: true });
    try {
        await writePendingRestart(root, record());
        const result = await resumePendingRestart(service);
        assert.equal(result.outcome, 'applied');
        assert.equal(result.target.status, 'verified');
        assert.equal(await readPendingRestart(root), null);
        assert.equal((await readRestartResult(root)).outcome, 'applied');
        assert.deepEqual(calls, [['settle', record().name]], 'a verified target only settles lineage; no package operation');
    } finally { await cleanup(); }
});

test('a target that fails verification is rolled back to the staged previous archive', async () => {
    const { root, service, calls, cleanup } = await fixture({ verified: false });
    try {
        await writePendingRestart(root, record());
        const result = await resumePendingRestart(service);
        assert.equal(result.outcome, 'rolled-back');
        assert.equal(result.rollback.bytesVerified, true);
        assert.deepEqual(calls[0], ['remove']);
        assert.deepEqual(calls[1], ['install', join(root, 'previous.tgz'), '0.10.25']);
        assert.equal(await readPendingRestart(root), null);
        assert.equal((await readRestartResult(root)).outcome, 'rolled-back');
    } finally { await cleanup(); }
});

test('a structural bundle is rolled back by installing over it, never by removing it first', async () => {
    const { root, service, calls, cleanup } = await fixture({ verified: false });
    try {
        await writePendingRestart(root, record({ structural: true }));
        assert.equal((await readPendingRestart(root)).structural, true, 'the handoff keeps the lane it was written from');
        const result = await resumePendingRestart(service);
        assert.equal(result.outcome, 'rolled-back');
        assert.deepEqual(calls[0], ['install', join(root, 'previous.tgz'), '0.10.25']);
        assert(!calls.some(call => call[0] === 'remove'), 'its suppressed base providers must stay selected during the rollback');
    } finally { await cleanup(); }
});

test('an external same-version archive or a missing old archive is never removed at restart', async () => {
    for (const options of [{ external: true, verified: true }, { archiveAvailable: false, verified: false }]) {
        const { root, service, calls, cleanup } = await fixture(options);
        try {
            await writePendingRestart(root, record());
            const result = await resumePendingRestart(service);
            assert.equal(result.outcome, 'unknown');
            assert.equal(result.rollback.detail, options.external ? 'external-target-not-restored' : 'previous-archive-unavailable');
            assert.deepEqual(calls, []);
        } finally { await cleanup(); }
    }
});

test('an unverified rollback stays unknown and reaches the attempt limit without retrying writes', async () => {
    const { root, service, cleanup } = await fixture({ verified: false, rollback: { application: 'failed', stage: 'install' } });
    try {
        await writePendingRestart(root, record());
        const result = await resumePendingRestart(service);
        assert.equal(result.outcome, 'unknown');
        assert.equal(result.rollback.application, 'failed');
        const pending = await readPendingRestart(root);
        assert.equal(pending.attempts, RESTART_MAX_ATTEMPTS, 'the next start retries once, then stops');
        assert.equal((await readRestartResult(root)).outcome, 'unknown');
    } finally { await cleanup(); }
});

test('a missing target is reported as not installed and rolled back, never as success', async () => {
    const { root, service, cleanup } = await fixture({ installed: false });
    try {
        await writePendingRestart(root, record());
        const result = await resumePendingRestart(service);
        assert.equal(result.target.reason, 'target-not-installed');
        assert.equal(result.outcome, 'rolled-back');
    } finally { await cleanup(); }
});

test('the attempt limit stops the loop without touching the profile', async () => {
    const { root, service, calls, cleanup } = await fixture();
    try {
        await writePendingRestart(root, record({ attempts: RESTART_MAX_ATTEMPTS }));
        const result = await resumePendingRestart(service);
        assert.equal(result.outcome, 'unknown');
        assert.equal(result.reason, 'attempt-limit');
        assert.deepEqual(calls, []);
        assert.equal(await readPendingRestart(root), null);
        const stored = await readRestartResult(root);
        assert.equal(stored.outcome, 'unknown');
        assert(String(await readFile(pendingRestartPath(root), 'utf8').catch(() => 'gone')) === 'gone');
    } finally { await cleanup(); }
});

test('a pending restore handoff that fails verification stays unknown and does not reinstall the rejected version', async () => {
    const { root, service, calls, cleanup } = await fixture({ verified: false });
    try {
        await writePendingRestart(root, record({ from: '0.11.0', to: '0.10.25', kind: 'restore', structural: true,
            nextReference: reference('0.10.25'), previousReference: reference('0.11.0') }));
        const pending = await readPendingRestart(root);
        assert.equal(pending.kind, 'restore');
        const result = await resumePendingRestart(service);
        assert.equal(result.outcome, 'unknown');
        assert.equal(result.rollback.detail, 'restore-target-unverified');
        assert.deepEqual(calls, [], 'must not reinstall the rejected version when a restore fails verification');
        assert.equal(await readPendingRestart(root), null);
    } finally { await cleanup(); }
});

test('multiple pending registry-spec handoffs verify and settle independently after restart', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-restart-multi-'));
    try {
        const calls = [];
        const settled = [];
        const bundles = [
            { name: 'plugin-a', version: '1.1.0', installed: true, enabled: true, update: 'registry', source: 'plugin-a@1.1.0' },
            { name: 'plugin-b', version: '1.1.0', installed: true, enabled: true, update: 'registry', source: 'plugin-b@1.1.0' },
        ];
        const refOf = (name, ver) => ({
            name, version: ver, archiveKey: `${name}-${stageKey(ver)}/package.tgz`, originalSha256: 'a'.repeat(64),
            rows: [{ id: `${name}-row`, name }],
        });
        const service = {
            restartRoot: root,
            fingerprint: bundle => `${bundle.name}@${bundle.version}:${bundle.source}`,
            snapshot: async () => ({
                bundles,
                rows: [
                    { patchId: 'plugin-a-row', moduleName: 'plugin-a', enabled: true, fiberPhase: 'active' },
                    { patchId: 'plugin-b-row', moduleName: 'plugin-b', enabled: true, fiberPhase: 'inactive' },
                ],
            }),
            resolvePackage: async name => join(root, name),
            expectedHostState: (bundle, rows, expectedRows) => {
                const ok = expectedRows.every(row => rows.some(live => live.patchId === row.id && live.fiberPhase === 'active'));
                return { verified: ok, status: ok ? 'active' : 'inactive', activeRows: ok ? 1 : 0, totalRows: 1 };
            },
            stager: {
                root,
                reopen: async ref => ({ name: ref.name, version: ref.version, archivePath: join(root, `${ref.name}-${ref.version}.tgz`) }),
                verifyInstalledOriginal: async () => {},
            },
            manager: {
                removeBundle: async name => {
                    calls.push(['remove', name]);
                    const target = bundles.find(b => b.name === name);
                    if (target) target.installed = false;
                    return { application: 'applied', changed: true };
                },
                installBundle: async (spec, options) => {
                    calls.push(['install', spec, options.expected.version]);
                    const target = bundles.find(b => b.name === options.expected.name);
                    if (target) Object.assign(target, { installed: true, version: options.expected.version, update: 'registry', source: `${options.expected.name}@${options.expected.version}` });
                    return { application: 'applied', changed: true };
                },
            },
            identities: {
                settle: async (name, installed, recovery, rollback) => { settled.push({ name, installed, recovery, rollback }); },
            },
        };
        await appendPendingRestart(root, {
            name: 'plugin-a', from: '1.0.0', to: '1.1.0', installMode: 'registry-spec', enabled: true,
            registry: 'https://registry.npmjs.org', rows: [{ id: 'plugin-a-row', name: 'plugin-a' }],
            nextReference: refOf('plugin-a', '1.1.0'), previousReference: refOf('plugin-a', '1.0.0'),
        });
        await appendPendingRestart(root, {
            name: 'plugin-b', from: '1.0.0', to: '1.1.0', installMode: 'registry-spec', enabled: true,
            registry: 'https://registry.npmjs.org', rows: [{ id: 'plugin-b-row', name: 'plugin-b' }],
            nextReference: refOf('plugin-b', '1.1.0'), previousReference: refOf('plugin-b', '1.0.0'),
        });
        assert.equal((await readPendingRestarts(root)).length, 2);

        const result = await resumePendingRestart(service);
        assert.equal(result.outcome, 'rolled-back');
        assert.deepEqual(result.items.map(item => [item.name, item.outcome]), [
            ['plugin-a', 'applied'],
            ['plugin-b', 'rolled-back'],
        ]);
        assert.deepEqual(calls, [['remove', 'plugin-b'], ['install', 'plugin-b@1.0.0', '1.0.0']]);
        assert.equal(settled.find(entry => entry.name === 'plugin-a').installed, null, 'registry-spec stays npm-managed');
        assert.equal(settled.find(entry => entry.name === 'plugin-a').rollback.installMode, 'registry-spec');
        assert.equal(settled.find(entry => entry.name === 'plugin-b').installed, null, 'registry rollback preserves npm identity');
        assert.deepEqual(await readPendingRestarts(root), []);
        assert.equal((await readRestartResult(root)).items.length, 2);
    } finally { await rm(root, { recursive: true, force: true }); }
});
