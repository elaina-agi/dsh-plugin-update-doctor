// Local preview only. No installation, profile writes or publish commands.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archiveEntries } from '../lib/generation.js';
import { inspectSelfFiles, SELF_UPDATE_HELPER_SHA256 } from '../lib/self-update-policy.js';

const version = '0.6.16-preview.4';
const pnpm = await realpath(process.argv[2]);
assert.equal(basename(pnpm), 'pnpm.mjs');
const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const artifactRoot = await realpath(join(root, 'artifacts'));
assert.equal(artifactRoot, join(root, 'artifacts'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pack = (cwd, ...args) => JSON.parse(execFileSync(process.execPath,
    [pnpm, '--config.ignore-scripts=true', 'pack', '--json', ...args], { cwd, encoding: 'utf8', timeout: 45_000 }));
const current = pack(root, '--dry-run');
assert.equal(current.name, 'dsh-plugin-update-doctor');
assert.equal(current.version, '0.6.19');
const outputName = `${current.name}-${version}.tgz`;
const previous = {
    'release-0.6.15': ['0.6.15', '5bfcad74b1e235033b172fdd7520f0e36c07aaebb8b0ee28f78748ac47b8c83e'],
    'preview-0.6.16-preview.1': ['0.6.16-preview.1', 'd0f86b8065b690ee43d66748b36664129803910dc0b19ecf3a43c251efe45e90'],
    'preview-0.6.16-preview.2': ['0.6.16-preview.2', '4bbfe2264381d2942a858f40262c06078a2a175974cc4b126446032b158b7e7b'],
    'preview-0.6.16-preview.3': ['0.6.16-preview.3', 'd028cf091af857ad39d1454a751a9ddb08a899f4297aa13eb9bc1a9a05a0a55c'],
};
async function verifyPrevious() {
    for (const [directory, [release, digest]] of Object.entries(previous)) {
        const file = join(artifactRoot, directory, `${current.name}-${release}.tgz`);
        assert.equal(sha(await readFile(file)), digest, directory);
    }
}
await verifyPrevious();
const stage = await mkdtemp(join(artifactRoot, 'owned-preview-staging-'));
try {
    const source = join(stage, 'source'), packed = join(stage, 'out');
    await mkdir(source); await mkdir(packed);
    const names = current.files.map(file => file.path);
    assert(names.every(name => /^(?:[\w.-]+\/)*[\w.-]+$/.test(name) && !name.split('/').some(part => part === '..' || part === '.')));
    for (const name of names) {
        const path = join(source, name);
        await mkdir(dirname(path), { recursive: true });
        await copyFile(join(root, name), path);
    }
    const manifestPath = join(source, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.version = version;
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    const clientPath = join(source, 'client.js');
    const client = await readFile(clientPath, 'utf8');
    assert.equal(client.split("'v0.6.18'").length, 2);
    await writeFile(clientPath, client.replace("'v0.6.18'", `'v${version}'`));

    const info = pack(source, '--pack-destination', packed);
    assert.equal(info.version, version);
    const bytes = await readFile(join(packed, outputName));
    const files = new Map(archiveEntries(bytes).map(entry => [entry.name.slice(8), entry.bytes]));
    assert.deepEqual([...files.keys()].sort(), [...names].sort());
    let checkedJs = 0, checkedLinks = 0;
    for (const [name, value] of files) {
        if (name === 'package.json') assert.deepEqual(JSON.parse(value), manifest);
        else assert(value.equals(await readFile(join(source, name))), name);
        if (name.endsWith('.js')) {
            execFileSync(process.execPath, ['--check', join(source, name)], { timeout: 10_000 });
            checkedJs++;
        }
        if (name.endsWith('.json')) JSON.parse(value);
        if (name.endsWith('.md')) for (const link of value.toString().matchAll(/\]\(<([^>]+)>\)/g)) {
            const destination = link[1];
            if (/^[a-z][a-z0-9+.-]*:/i.test(destination) || destination.startsWith('#')) continue;
            assert(files.has(posix.normalize(posix.join(posix.dirname(name), destination.split('#')[0]))), `${name}: ${destination}`);
            checkedLinks++;
        }
    }
    assert(files.has('lib/manual-update.js') && files.has('lib/union-staging.js') && files.has('docs/README.en.md'));
    assert(files.get('client.js').includes(Buffer.from('manual-update-guide')));
    assert.equal(sha(files.get('native/win-x64/lock-probe.exe')), SELF_UPDATE_HELPER_SHA256);
    // Audit the file/policy shape of the same set with a stable version substituted;
    // prerelease previews themselves are intentionally ineligible for stable self-update.
    const stable = new Map(files);
    stable.set('package.json', Buffer.from(JSON.stringify({ ...manifest, version: '0.6.19' })));
    inspectSelfFiles(stable, { version: '0.6.19', resolvedYamlVersion: '2.9.1', compatibility: () => undefined });
    const out = join(artifactRoot, 'preview-' + version);
    await mkdir(out);
    const finalPath = join(out, outputName);
    await writeFile(finalPath, bytes, { flag: 'wx' });
    assert.equal(sha(await readFile(finalPath)), sha(bytes));
    const evidence = { version, archive: outputName, files: files.size, bytes: bytes.length, sha256: sha(bytes),
        checkedJs, checkedLinks, priorArchivesUnchanged: true, stablePolicyShapeChecked: true, installed: false, published: false };
    await writeFile(join(out, 'SHA256SUMS.txt'), `${evidence.sha256}  ${outputName}\n`, { flag: 'wx' });
    await writeFile(join(out, 'archive-verification.json'), JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
    await verifyPrevious();
    console.log(JSON.stringify(evidence));
} finally {
    const actual = await realpath(stage);
    assert.equal(actual, resolve(stage));
    assert.equal(dirname(actual), artifactRoot);
    assert(basename(actual).startsWith('owned-preview-staging-'));
    await rm(actual, { recursive: true, force: true });
}
