import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

// Executes the real panel function and helper predicates with a tiny element
// constructor. This is a render-tree check, not a browser, CSS or DOM check.
const code = await readFile(new URL('../client.js', import.meta.url), 'utf8');
const slice = (start, end) => {
    const from = code.indexOf(start), to = code.indexOf(end, from);
    assert(from >= 0 && to > from, `Client slice ${start}`);
    return code.slice(from, to);
};
const labels = vm.runInNewContext(`${slice('    const EN = {', '    const CSS = `')} ({EN, ZH});`);

const element = (type, props, ...children) => typeof type === 'function'
    ? type({ ...props, children: children.flat(Infinity) })
    : { type, props: props ?? {}, children: children.flat(Infinity).filter(value => value !== null && value !== undefined && value !== false) };
const descendants = value => !value || typeof value !== 'object' ? [] : Array.isArray(value) ? value.flatMap(descendants) : [value, ...value.children.flatMap(descendants)];
const text = value => typeof value === 'string' || typeof value === 'number' ? String(value) : Array.isArray(value) ? value.map(text).join('') : value?.children?.map(text).join('') ?? '';
const find = (tree, predicate) => descendants(tree).find(predicate);

async function renderPanel(state = {}, props = {}) {
    const slots = [], setters = [];
    const language = state.language ?? 'zh';
    const dictionary = language === 'en' ? labels.EN : labels.ZH;
    const t = key => dictionary[key] ?? key;
    let index = 0;
    const context = {
        h: element,
        useState, useEffect: () => {}, useRef: value => ({ current: value }), useCallback: fn => fn, useMemo: fn => fn(), useSyncExternalStore: (_s, get) => get(),
        React: { Fragment: 'fragment', createElement: element, Component: class { constructor(p) { this.props = p; this.state = {}; } },
            useState, useEffect: () => {}, useRef: value => ({ current: value }), useCallback: fn => fn },
        NS: 'pluginUpdateDoctor', EN: labels.EN, ZH: labels.ZH,
        array: value => Array.isArray(value) ? value : [],
        string: value => typeof value === 'string' ? value : '',
        JSON, Date, Number, Set, Map, Math, Object, Array, String, Boolean, Intl, URL, URLSearchParams,
        navigator: { clipboard: { writeText: state.copy ?? (async () => {}) } },
        AbortController, fetch: state.fetch ?? (async () => Response.json({})), setTimeout, clearTimeout, API: '/api/plugin-update-doctor',
        t,
    };
    function useState(initial) {
        const slot = index++;
        if (!(slot in slots)) slots[slot] = typeof initial === 'function' ? initial() : initial;
        const set = next => { slots[slot] = typeof next === 'function' ? next(slots[slot]) : next; };
        setters[slot] = set;
        return [slots[slot], set];
    }
    // Seed snapshot, scan, selection, confirmation, and the last operation.
    slots[0] = state.snapshot ?? null;
    slots[1] = state.scanResult ?? null;
    slots[2] = new Set(state.checked ?? []);
    slots[8] = state.plan ?? null;
    slots[10] = state.operation ?? null;
    const code = `${slice('    const githubReasonAliases =', '    return {\n      inject:')}
      ({ DoctorPanel });`;
    const { DoctorPanel } = vm.runInNewContext(code, context);
    const render = () => {
        index = 0;
        return DoctorPanel({ t, retryClient: () => {},
            useLocale: selector => selector({ active: language }), useClientSync: selector => selector({ syncing: false, failures: [] }), ...props });
    };
    return { tree: render(), render, slots, setters };
}

const bundle = (name, version, extra = {}) => ({ name, version, installed: true, enabled: true, sourceKind: 'registry', state: 'active',
    activeRows: 1, totalRows: 1, canUpdate: false, ...extra });

test('the first render keeps only the list, progress, results and a closed diagnostics section', async () => {
    const { tree } = await renderPanel({
        snapshot: { profile: 'desktop', runtimeVersion: '0.2.2-rc.5', bundles: [bundle('dsh-union-search', '0.10.25'), bundle('dsh-better-sidebar', '0.33.0')], history: [], limitations: ['owned limitation text'] },
        scanResult: { checkedAt: new Date().toISOString(), items: [
            { name: 'dsh-union-search', version: '0.10.25', latestVersion: '0.11.0', versionStatus: 'available', updateStatus: 'blocked', canUpdate: false, reasons: ['generation-preflight-failed'] },
            { name: 'dsh-better-sidebar', version: '0.33.0', versionStatus: 'up-to-date', updateStatus: 'no-update', canUpdate: false }] },
    });
    const diagnostics = find(tree, node => node.type === 'details' && node.props['data-testid'] === 'pud-diagnostics');
    assert(diagnostics, 'the diagnostics section exists');
    assert.equal(diagnostics.props.open, undefined, 'diagnostics stays closed on the normal path');
    const safety = find(tree, node => node.children?.some(child => typeof child === 'string' && child.includes('DSH 保持打开')));
    assert(safety, 'the safety paragraph still exists for troubleshooting');
    assert(descendants(diagnostics).includes(safety), 'the safety paragraph only lives inside diagnostics');
    const sync = find(tree, node => node.props['data-testid'] === 'pud-client-sync');
    if (sync) assert(descendants(diagnostics).includes(sync), 'sync state stays inside diagnostics without a real failure');
    const table = find(tree, node => node.props['data-testid'] === 'pud-plugin-table');
    assert(table, 'the plugin list is part of the main flow');
    assert(text(diagnostics).includes('owned limitation text'));
    const limitationsInside = descendants(diagnostics).some(node => text(node).includes('owned limitation text'));
    assert(limitationsInside, 'limitations stay inside diagnostics');
});

test('the diagnostics section carries one localized feedback entry pointing at the issue tracker', async () => {
    const { tree } = await renderPanel({ snapshot: { profile: 'desktop', runtimeVersion: '0.2.2-rc.5', bundles: [], history: [] } });
    const diagnostics = find(tree, node => node.type === 'details' && node.props['data-testid'] === 'pud-diagnostics');
    assert(diagnostics, 'the diagnostics section exists');
    const link = find(tree, node => node.type === 'a' && node.props.href === 'https://github.com/elaina-agi/dsh-plugin-update-doctor/issues');
    assert(link, 'the feedback link exists');
    assert.equal(link.props.target, '_blank');
    assert.equal(link.props.rel, 'noreferrer noopener');
    assert(descendants(diagnostics).includes(link), 'the link stays inside diagnostics, off the normal reading path');
    assert(text(link).includes('诊断 JSON'), 'the link label is localized');
    const note = find(tree, node => node.props['data-testid'] === 'pud-feedback');
    assert(note && text(note).includes('无法安全更新'), 'the note says when to use it');
    assert.equal(descendants(tree).filter(node => node.type === 'a' && node.props.href?.includes('/issues')).length, 1, 'exactly one feedback entry is rendered');
});

test('each row shows one short status before the evidence disclosure', async () => {
    const { tree } = await renderPanel({
        snapshot: { profile: 'desktop', runtimeVersion: '0.2.2-rc.5', bundles: [bundle('dsh-union-search', '0.10.25'), bundle('dsh-plugin-wsl-env', '0.29.0', { sourceKind: 'local' })], history: [] },
        scanResult: { checkedAt: new Date().toISOString(), items: [
            { name: 'dsh-union-search', version: '0.10.25', latestVersion: '0.11.0', versionStatus: 'available', updateStatus: 'blocked', canUpdate: false, reasons: ['restart-required'] },
            { name: 'dsh-plugin-wsl-env', version: '0.29.0', versionStatus: 'available', updateStatus: 'blocked', canUpdate: false, reasons: ['registry-updates-only'] }] },
    });
    const statuses = descendants(tree).filter(node => node.props?.['data-quick-status']).map(node => node.props['data-quick-status']);
    assert.deepEqual(statuses, ['needs-restart', 'local-source']);
    const row = find(tree, node => node.type === 'tr' && node.props['data-package'] === 'dsh-union-search');
    const rowText = text(row);
    assert(rowText.includes('需重启 DSH 后更新'), 'the short label is rendered');
    assert(rowText.indexOf('需重启 DSH 后更新') < rowText.indexOf('详情'), 'the short label precedes the disclosure');
    const evidence = find(row, node => node.type === 'details' && text(node).includes('版本检查'));
    assert(evidence, 'the version evidence sits inside a collapsed disclosure');
});

test('a pending restart handoff is stated in one line and a failure is visible', async () => {
    const pending = await renderPanel({ snapshot: { profile: 'desktop', runtimeVersion: '0.2.2-rc.5', bundles: [], history: [],
        restart: { pending: { name: 'dsh-union-search', from: '0.10.25', to: '0.11.0' }, last: null } } });
    const pendingNotice = find(pending.tree, node => node.props['data-testid'] === 'pud-restart');
    assert(pendingNotice, 'the pending handoff is announced');
    assert(text(pendingNotice).includes('等待下次启动 DSH 完成更新'));
    const rolled = await renderPanel({ snapshot: { profile: 'desktop', runtimeVersion: '0.2.2-rc.5', bundles: [], history: [],
        restart: { pending: null, last: { outcome: 'rolled-back', name: 'dsh-union-search', from: '0.10.25', to: '0.11.0' } } } });
    const rolledNotice = find(rolled.tree, node => node.props['data-testid'] === 'pud-restart');
    assert(text(rolledNotice).includes('重启后已回滚原版本'));
    assert(String(rolledNotice.props.className).includes('pud-warning'), 'a rollback is not styled as success');
});

test('the confirmation renders the task policy and only the special consents', async () => {
    const { tree } = await renderPanel({
        snapshot: { profile: 'desktop', runtimeVersion: '0.2.2-rc.5', bundles: [], history: [] },
    }, {});
    // The dialog itself is covered by the dialog harness; this asserts the panel does not
    // render it without a prepared plan.
    assert(!find(tree, node => node.type === 'dialog'), 'no dialog without a plan');
});

test('diagnostic reports can be copied from the toolbar and from a failed result row', async () => {
    const { tree } = await renderPanel({ snapshot: { profile: 'desktop', runtimeVersion: '0.2.2-rc.5', bundles: [], limitations: [],
        history: [{ id: 'owned-history', package: 'sample-plugin', operation: 'batch-update', phase: 'finished', outcome: 'failed',
            items: [{ name: 'sample-plugin', from: '1.0.0', to: '1.1.0', status: 'failed', result: { application: 'failed', error: { code: 'activation-failed' } } }] }] } });
    const all = find(tree, node => node.props?.['data-testid'] === 'pud-copy-report-all');
    assert(all, 'the toolbar exposes a report copy action');
    const row = find(tree, node => node.props?.['data-testid'] === 'pud-copy-report');
    assert(row, 'a failed item exposes its own report action');
    assert.equal(row.props.type, 'button');
});

const batch = (outcome, extra = {}, items = []) => ({ phase: 'finished', record: { id: 'owned-batch', operation: 'batch-update', outcome, items, ...extra } });
const tableState = operation => ({ snapshot: { profile: 'desktop', bundles: [], history: [] }, operation });
const byTestId = (tree, id) => find(tree, node => node.props?.['data-testid'] === id);

test('Chinese and English dictionaries have the same keys and interpolation variables', () => {
    assert.deepEqual(Object.keys(labels.EN).sort(), Object.keys(labels.ZH).sort());
    const placeholders = message => [...message.matchAll(/\{([a-zA-Z0-9_-]+)\}/g)].map(match => match[1]).sort();
    for (const [key, message] of Object.entries(labels.EN)) {
        assert(message.trim() && labels.ZH[key].trim(), `${key} has non-empty copy in both languages`);
        assert.deepEqual(placeholders(message), placeholders(labels.ZH[key]), key);
    }
});

test('English update flow exposes scan, confirmation, failure and report labels', async () => {
    const installed = bundle('sample-plugin', '1.0.0');
    const snapshot = { profile: 'desktop', bundles: [installed] };
    const scanned = { ...installed, latestVersion: '1.1.0', versionStatus: 'available', updateStatus: 'available', canUpdate: true };
    const planned = { name: installed.name, from: installed.version, to: scanned.latestVersion, installMode: 'registry-spec' };
    const plan = { profile: 'desktop', operation: 'batch-update', expiresAt: new Date(Date.now() + 60000).toISOString(),
        timings: { scanMs: 42, planningMs: 19 }, items: [planned], taskPolicies: ['wait-for-idle', 'cancel-active'] };
    const { tree } = await renderPanel({ language: 'en', snapshot, scanResult: { items: [scanned] }, checked: [installed.name], plan });
    assert.equal(text(byTestId(tree, 'pud-scan')), 'Check all updates');
    assert.equal(text(byTestId(tree, 'pud-update-selected')), 'Update selected (1)');
    assert.equal(text(byTestId(tree, 'pud-copy-report-all')), 'Copy diagnostics report');
    const dialog = find(tree, node => node.type === 'dialog');
    assert(dialog);
    assert(text(dialog).includes('Confirm selected online updates'));
    assert(text(dialog).includes('Compatibility scan') && text(dialog).includes('42'));
    assert(text(dialog).includes('Prepare update plan') && text(dialog).includes('19'));
    assert(text(dialog).includes('Wait for current tasks to finish naturally (Default)'));
    assert(find(dialog, node => node.type === 'input' && node.props.value === 'wait-for-idle').props.checked);
    assert(find(dialog, node => node.type === 'button' && text(node) === 'Confirm and wait for idle'));

    const result = await renderPanel({ language: 'en', snapshot,
        operation: batch('failed', {}, [{ ...planned, status: 'failed', result: { error: { code: 'activation-failed' } } }]) });
    assert(find(result.tree, node => node.type === 'h2' && text(node) === 'Per-plugin results'));
    assert(text(byTestId(result.tree, 'pud-batch-outcome')).includes('The batch did not complete'));
    assert.equal(text(byTestId(result.tree, 'pud-copy-report')), 'Copy error report');
    assert(!text(result.tree).includes('Batch completed'));
});

test('the batch summary distinguishes cancellation, blocked preparation, a known failure and unknown results', async () => {
    const cases = [
        [batch('cancelled', { error: 'waiting-cancelled' }), '批次已取消', 'waiting-cancelled'],
        [batch('failed', { failurePhase: 'preflight', error: 'fixture preflight issue' }), '没有开始安装', null],
        [batch('failed', {}, [{ name: 'sample-plugin', status: 'failed', diagnostic: 'file-sharing-conflict-observed' }]), '批次未全部完成', null],
        [batch('unknown'), '结果未知', '没有开始安装'],
        [batch('restart-required'), '重启后请重新检查安装状态', '以完成'],
    ];
    for (const [operation, expected, excluded] of cases) {
        const { tree } = await renderPanel(tableState(operation));
        const summary = byTestId(tree, 'pud-batch-outcome');
        assert(text(summary).includes(expected));
        if (excluded) assert(!text(summary).includes(excluded));
        if (operation.record.error === 'fixture preflight issue') assert(text(summary).includes('fixture preflight issue'));
        if (operation.record.items[0]?.diagnostic) assert(text(byTestId(tree, 'pud-item-reason')).includes('正在被占用'));
    }
});

test('expanded batch details use a full-width row, separate from verification and timing', async () => {
    const item = { name: 'dsh-plugin-wsl-env', from: '0.29.2', to: '0.31.0', status: 'updated', ms: 14000,
        verification: { package: { status: 'verified', version: '0.31.0' }, host: { status: 'active', activeRows: 16, totalRows: 16 } } };
    const { tree, render } = await renderPanel(tableState(batch('applied', {}, [item])));
    const toggle = byTestId(tree, 'pud-result-detail-toggle');
    assert.equal(toggle.props['aria-expanded'], false);
    assert.equal(text(byTestId(tree, 'pud-item-duration')), '14 s');
    toggle.props.onClick();
    const expanded = render();
    const row = find(expanded, node => node.props.className === 'pud-result-details');
    assert.equal(row.children[0].props.colSpan, 6);
    assert(text(row).includes('dsh-plugin-wsl-env'));
    assert.equal(byTestId(expanded, 'pud-result-detail-toggle').props['aria-expanded'], true);
});

test('a failed report request clears stale JSON; clipboard denial keeps only the requested report', async () => {
    const requests = [];
    let refuse = false;
    const item = { name: 'sample-plugin', status: 'failed' };
    const { render, tree } = await renderPanel({ ...tableState(batch('failed', {}, [item])),
        fetch: async raw => {
            const query = new URL(raw, 'http://dsh.test').searchParams;
            requests.push([query.get('action'), query.get('name'), query.get('id')]);
            return refuse ? Response.json({ error: 'fixture failed' }, { status: 400 }) : Response.json({ subject: 'sample-plugin' });
        }, copy: async () => { throw new Error('fixture clipboard denied'); } });
    await byTestId(tree, 'pud-copy-report').props.onClick();
    assert.deepEqual(requests[0], ['report', 'sample-plugin', 'owned-batch']);
    const manual = render();
    assert.equal(byTestId(manual, 'pud-report-view').props.open, true);
    assert(text(byTestId(manual, 'pud-report-json')).includes('sample-plugin'));
    refuse = true;
    await byTestId(manual, 'pud-copy-report-all').props.onClick();
    const unavailable = render();
    assert(!byTestId(unavailable, 'pud-report-json'));
    assert(text(byTestId(unavailable, 'pud-report-notice')).includes('未能获取诊断报告'));
});

test('operation history renders safe stage durations in the diagnostics panel', async () => {
    const { tree } = await renderPanel({ snapshot: { profile: 'desktop', runtimeVersion: '0.2.2-rc.5', bundles: [bundle('sample-plugin', '1.0.0')],
        history: [{ id: 'timed-operation', operation: 'batch-update', phase: 'finished', outcome: 'applied', items: [],
            timings: { scanMs: 120, planningMs: 340, waitMs: 0, totalMs: 460, arbitrary: 'must-not-render' } }] },
        scanResult: { items: [] } });
    const timing = find(tree, node => node.props?.['data-testid'] === 'pud-operation-timings');
    assert(timing); assert(text(timing).includes('兼容性扫描')); assert(text(timing).includes('120'));
    assert(text(timing).includes('准备更新方案')); assert(!text(timing).includes('must-not-render'));
});

test('the local proxy setting lives in diagnostics and reports the checked connectivity result', async () => {
    const requests = [];
    const { render, tree } = await renderPanel({
        snapshot: { profile: 'desktop', runtimeVersion: '0.2.2-rc.5', bundles: [bundle('sample-plugin', '1.0.0')], history: [], limitations: [] },
        scanResult: { items: [] },
        fetch: async (url, options) => {
            const body = options?.body ? JSON.parse(options.body) : {};
            requests.push([body.action ?? new URL(url, 'http://dsh.test').searchParams.get('action'), body, options?.headers]);
            if (body.action === 'save-proxy') return Response.json({ schemaVersion: 1, enabled: true, url: 'http://127.0.0.1:7890', local: true, appliesTo: 'doctor-downloads' });
            if (body.action === 'test-proxy') return Response.json({ target: 'https://registry.npmjs.org/-/ping', proxy: 'http://127.0.0.1:7890',
                direct: { status: 'ok', ms: 40, statusCode: 200 }, viaProxy: { status: 'failed', ms: 12, code: 'proxy-connect-refused' } });
            return Response.json({ enabled: false, url: null });
        },
    });
    const diagnostics = find(tree, node => node.type === 'details' && node.props['data-testid'] === 'pud-diagnostics');
    const section = find(tree, node => node.props['data-testid'] === 'pud-proxy');
    assert(section, 'the proxy section exists');
    assert(descendants(diagnostics).includes(section), 'the proxy setting stays inside diagnostics');
    assert.equal(find(section, node => node.props['data-testid'] === 'pud-proxy-url').props.type, 'text');
    assert.equal(find(section, node => node.props['data-testid'] === 'pud-proxy-enabled').props.type, 'checkbox');
    await find(section, node => node.props['data-testid'] === 'pud-proxy-save').props.onClick();
    const saved = render();
    assert(text(find(saved, node => node.props['data-testid'] === 'pud-proxy-notice')).includes('已保存'));
    assert.equal(find(saved, node => node.props['data-testid'] === 'pud-proxy-url').props.value, 'http://127.0.0.1:7890');
    await find(saved, node => node.props['data-testid'] === 'pud-proxy-test').props.onClick();
    const tested = render();
    const result = find(tested, node => node.props['data-testid'] === 'pud-proxy-result');
    assert(text(result).includes('直连') && text(result).includes('已连通'));
    assert(text(result).includes('经代理') && text(result).includes('代理拒绝了 CONNECT'));
    assert(requests.every(([, , headers]) => !headers || headers['x-dsh-plugin-update-doctor'] === 'panel-v1'));
    assert.deepEqual(requests.map(([action]) => action), ['save-proxy', 'test-proxy']);
});

test('a scanned local MCP and a checked but blocked Union generation render distinct states', async () => {
    const search = bundle('dsh-union-search', '0.11.1', { sourceKind: 'local', runtimePackaging: 'union-dependency-generation', doctorArchive: true });
    const local = bundle('@local/dbhub-mcp', '1.0.0', { sourceKind: 'local' });
    const { tree } = await renderPanel({ snapshot: { bundles: [search, local] }, scanResult: { items: [
        { ...search, latestVersion: '0.11.2', versionStatus: 'available', updateStatus: 'blocked', reasons: ['dependency-runtime-reload-unverified'] },
        { ...local, versionStatus: 'skipped', updateStatus: 'blocked', reasons: ['registry-updates-only'] },
    ] } });
    const localRow = find(tree, node => node.props['data-package'] === local.name);
    const searchRow = find(tree, node => node.props['data-package'] === search.name);
    assert(text(localRow).includes('本地安装 · 不参与在线更新'));
    assert(!text(localRow).includes('尚未检查'));
    assert(text(searchRow).includes('0.11.2') && text(searchRow).includes('当前宿主无法在线替换'));
    assert(find(localRow, node => node.type === 'input').props.disabled);
    assert(find(searchRow, node => node.type === 'input').props.disabled);
});

test('manual update check is separate from online selection and shows two independently copyable commands', async () => {
    const blocked = bundle('owned-blocked-plugin', '1.0.0', { sourceKind: 'local', doctorArchive: true });
    const normal = bundle('owned-normal-plugin', '2.0.0');
    const requests = [], copies = [];
    const { render, tree } = await renderPanel({ snapshot: { bundles: [blocked, normal] }, checked: [blocked.name],
        scanResult: { items: [
            { ...blocked, latestVersion: '1.1.0', versionStatus: 'available', updateStatus: 'blocked', manualUpdate: { status: 'candidate', from: '1.0.0', to: '1.1.0' } },
            { ...normal, latestVersion: '2.1.0', versionStatus: 'available', updateStatus: 'available', canUpdate: true },
        ] }, fetch: async (url, options) => {
            requests.push([url, options.method, JSON.parse(options.body)]);
            return Response.json({ status: 'verified', name: blocked.name, from: '1.0.0', to: '1.1.0', source: 'derived-archive',
                setup: '$env:DSH_HOME = "owned fixture"', install: 'owned-install-command', rollback: 'owned-rollback-command',
                previousSha256: 'a'.repeat(64), targetSha256: 'b'.repeat(64) });
        }, copy: async value => { copies.push(value); } });
    assert(!byTestId(tree, 'pud-manual-update-steps'));
    assert(byTestId(tree, 'pud-update-selected').props.disabled, 'a stale checked manual candidate is not eligible');
    const check = byTestId(tree, 'pud-manual-update-check');
    assert(text(check).includes('核验手动更新'));
    await check.props.onClick();
    assert.deepEqual(requests, [['/api/plugin-update-doctor', 'POST', { action: 'manual-update-guide', name: blocked.name, version: '1.1.0' }]]);
    const ready = render();
    const steps = byTestId(ready, 'pud-manual-update-steps');
    assert(text(steps).includes('未安装插件，也未安排重启') && text(steps).includes('切换为 npm 安装'));
    assert(find(ready, el => el.props['data-quick-status'] === 'manual-update-verified'));
    assert(find(ready, el => el.props['data-update-status'] === 'blocked'));
    assert(!byTestId(ready, 'pud-restart'));
    for (const label of ['复制安装命令', '复制回退命令']) {
        const button = find(steps, node => node.type === 'button' && text(node) === label);
        await button.props.onClick();
    }
    assert.deepEqual(copies, ['$env:DSH_HOME = "owned fixture"\nowned-install-command', '$env:DSH_HOME = "owned fixture"\nowned-rollback-command']);
    byTestId(ready, 'pud-select-all').props.onClick();
    const all = render();
    for (const [item, checked] of [[blocked, false], [normal, true]]) {
        const row = find(all, node => node.props['data-package'] === item.name);
        assert.equal(find(row, node => node.type === 'input').props.checked, checked);
    }
});

test('a fresh Desktop compaction remains a selectable online update', async () => {
    const item = bundle('owned-isolated', '1.0.0', {
        canUpdate: true, versionStatus: 'available', updateStatus: 'available', latestVersion: '1.1.0',
        generationPreflight: { status: 'passed', compaction: 'fresh-desktop' },
    });
    const { tree } = await renderPanel({ snapshot: { bundles: [item] }, scanResult: { items: [item] }, checked: [item.name] });
    assert.equal(byTestId(tree, 'pud-update-selected').props.disabled, false);
    assert.match(text(byTestId(tree, 'pud-online-compaction')), /精简不再使用的旧运行文件/);
    assert.equal(byTestId(tree, 'pud-restart-update-prepare'), undefined);
});

test('the panel header shows the actual updater build and does not invent a version', async () => {
    const version = '0.6.20-restart-test.2';
    const shown = (await renderPanel({ snapshot: { doctorVersion: version, bundles: [] } })).tree;
    const unknown = (await renderPanel({ snapshot: { bundles: [] } })).tree;
    assert.match(text(find(shown, node => node.type === 'h1')), /v0\.6\.20-restart-test\.2/);
    assert.doesNotMatch(text(find(unknown, node => node.type === 'h1')), /v\d/);
});

test('a page sync failure names the failed web plugin separately from the installed result', async () => {
    const operation = batch('applied', {}, [{ name: 'dsh-plugin-wsl-env', status: 'updated' }]);
    const { tree } = await renderPanel(tableState(operation), { useClientSync: select => select({ syncing: false,
        failures: [{ id: 'dsh-plugin-wsl-env', message: 'loaded without registering' }] }) });
    const affected = byTestId(tree, 'pud-client-sync-affected');
    assert(text(affected).includes('dsh-plugin-wsl-env'));
    assert(text(byTestId(tree, 'pud-client-sync')).includes('请先刷新当前页面'));
    assert(text(byTestId(tree, 'pud-client-sync')).includes('不会重装插件'));
    assert(text(byTestId(tree, 'pud-batch-outcome')).includes('所选项目均已完成'));
});

test('a recently updated plugin offers a rollback button and warns that settings and data are not reverted', async () => {
    const item = bundle('sample-plugin', '1.1.0', {
        canRollback: true, rollbackVersion: '1.0.0', rollbackId: 'rb-1',
    });
    const requests = [];
    const fetcher = async (url, init = {}) => {
        const body = init.body ? JSON.parse(init.body) : null;
        requests.push([url, init.method ?? 'GET', body]);
        if (body?.action === 'prepare-rollback') {
            return Response.json({
                id: 'plan-rb-1', operation: 'batch-rollback', profile: 'desktop', ticket: 'ticket-rb-1',
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
                taskPolicy: 'wait-for-idle', taskPolicies: ['wait-for-idle', 'cancel-active'],
                items: [{ name: 'sample-plugin', from: '1.1.0', to: '1.0.0', version: '1.0.0', rollbackId: 'rb-1', installMode: 'registry-spec' }],
                warnings: ['Only the plugin package code is rolled back.'],
            });
        }
        return Response.json({ profile: 'desktop', runtimeVersion: '0.3.0-rc.1', bundles: [item], history: [] });
    };
    const { tree, render } = await renderPanel({ snapshot: { bundles: [item] }, fetch: fetcher });
    const button = byTestId(tree, 'pud-rollback');
    assert(button, 'rollback button must render when canRollback is true');
    assert.match(text(button), /1\.0\.0/);
    button.props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    assert(requests.some(([, method, body]) => method === 'POST' && body?.action === 'prepare-rollback' && body.name === 'sample-plugin'));
    const opened = render();
    const safety = byTestId(opened, 'pud-rollback-safety');
    assert(safety, 'confirmation dialog must show rollback data warning');
    assert(text(safety).includes('仅还原插件代码'));
    assert(text(safety).includes('配置、状态或数据'));
});

test('an incompatible newer release stays out of batch selection and requires explicit checkbox confirmation in its own dialog', async () => {
    const item = bundle('sample-incompatible', '0.41.2', {
        canUpdate: false,
        status: 'no-compatible-version',
        versionStatus: 'no-compatible-version',
        updateStatus: 'no-update',
        latestVersion: null,
        latestPublishedVersion: '0.41.4',
        incompatibleUpdate: { version: '0.41.4', incompatible: { runtimeVersion: '0.3.0-rc.1', requirements: { 'engines.dsh': '>=0.1.0-rc.2 <0.3.0-0' } } },
    });
    const requests = [];
    const fetcher = async (url, init = {}) => {
        const body = init.body ? JSON.parse(init.body) : null;
        requests.push([url, init.method ?? 'GET', body]);
        if (body?.action === 'prepare-incompatible-update') {
            return Response.json({
                id: 'plan-incompat-1', operation: 'incompatible-update', profile: 'desktop', runtimeVersion: '0.3.0-rc.1', ticket: 'ticket-incompat-1',
                incompatibleRiskRequiresAcknowledgement: true,
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
                taskPolicy: 'wait-for-idle', taskPolicies: ['wait-for-idle', 'cancel-active'],
                items: [{
                    name: 'sample-incompatible', from: '0.41.2', to: '0.41.4', version: '0.41.4',
                    installMode: 'registry-spec', incompatibleExemption: true,
                    exemptionTarget: 'sample-incompatible@0.41.4', exemptionRuntime: '0.3.0-rc.1',
                    incompatible: { runtimeVersion: '0.3.0-rc.1', requirements: { 'engines.dsh': '>=0.1.0-rc.2 <0.3.0-0' } },
                }],
                warnings: ['Incompatible DSH requirements.'],
            });
        }
        if (body?.action === 'commit') return Response.json({ operationId: 'op-incompat-1' });
        return Response.json({ profile: 'desktop', runtimeVersion: '0.3.0-rc.1', bundles: [item], history: [] });
    };
    const { tree, render } = await renderPanel({ snapshot: { bundles: [item] }, scanResult: { items: [item] }, fetch: fetcher });
    const row = find(tree, node => node.props['data-package'] === 'sample-incompatible');
    assert.equal(find(row, node => node.type === 'input').props.disabled, true, 'incompatible plugin cannot be batch-selected');
    const button = byTestId(tree, 'pud-incompatible-update');
    assert(button && text(button).includes('0.41.4'));
    button.props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    assert(requests.some(([, method, body]) => method === 'POST' && body?.action === 'prepare-incompatible-update' && body.name === 'sample-incompatible' && body.version === '0.41.4'));

    const opened = render();
    const safety = byTestId(opened, 'pud-incompatible-safety');
    assert(safety, 'confirmation dialog must show incompatible risk warning');
    assert(text(safety).includes('engines.dsh: >=0.1.0-rc.2 <0.3.0-0'));
    assert(text(safety).includes('sample-incompatible@0.41.4'));
    const confirmButtonBefore = find(opened, node => node.type === 'button' && text(node).includes('确认授予豁免'));
    assert.equal(confirmButtonBefore.props.disabled, true, 'confirm button must stay disabled until checkbox is ticked');

    const checkbox = byTestId(opened, 'pud-confirm-incompatible-checkbox');
    checkbox.props.onChange({ target: { checked: true } });
    const ticked = render();
    const confirmButtonAfter = find(ticked, node => node.type === 'button' && text(node).includes('确认授予豁免'));
    assert.equal(confirmButtonAfter.props.disabled, false);
    confirmButtonAfter.props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    assert(requests.some(([, method, body]) => method === 'POST' && body?.action === 'commit' && body.ticket === 'ticket-incompat-1' && body.confirmIncompatibleExemption === true));
});

test('multiple pending or settled restart handoffs are all listed in the restart banner', async () => {
    const pending = await renderPanel({ snapshot: { profile: 'desktop', runtimeVersion: '0.3.0-rc.2', bundles: [], history: [],
        restart: {
            pending: { name: 'plugin-a', from: '1.0.0', to: '1.1.0' },
            pendingItems: [
                { name: 'plugin-a', from: '1.0.0', to: '1.1.0' },
                { name: 'plugin-b', from: '2.0.0', to: '2.1.0' },
            ],
            last: null,
        } } });
    const notice = byTestId(pending.tree, 'pud-restart');
    assert(notice);
    assert(text(notice).includes('plugin-a 1.0.0 → 1.1.0'));
    assert(text(notice).includes('plugin-b 2.0.0 → 2.1.0'));

    const done = await renderPanel({ snapshot: { profile: 'desktop', runtimeVersion: '0.3.0-rc.2', bundles: [], history: [],
        restart: {
            pending: null,
            last: {
                outcome: 'applied', name: 'plugin-a', from: '1.0.0', to: '1.1.0',
                items: [
                    { name: 'plugin-a', from: '1.0.0', to: '1.1.0', outcome: 'applied' },
                    { name: 'plugin-b', from: '2.0.0', to: '2.1.0', outcome: 'applied' },
                ],
            },
        } } });
    const doneNotice = byTestId(done.tree, 'pud-restart');
    assert(doneNotice);
    assert(text(doneNotice).includes('重启后已完成'));
    assert(text(doneNotice).includes('plugin-a 1.1.0'));
    assert(text(doneNotice).includes('plugin-b 2.1.0'));
});
