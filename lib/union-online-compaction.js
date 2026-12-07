import { dirname, resolve } from 'node:path';
import { assertRealPath, atomicWriteFile } from './fs-safe.js';
import { boundedFile } from './file-read.js';
import { desktopProcessGone, desktopRuntimeExited, sameDesktopRuntime, validDesktopRuntime } from './desktop-process.js';

const MAX_BYTES = 192 * 1024;
const MAX_ENTRIES = 256;
const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const ARCHIVE = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\/package\.tgz$/;
const SHA = /^[a-f0-9]{64}$/;

function validBinding(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 4
        && Object.hasOwn(value, 'name') && typeof value.name === 'string' && value.name.length <= 214 && NAME.test(value.name)
        && Object.hasOwn(value, 'archiveKey') && typeof value.archiveKey === 'string' && value.archiveKey.length === 48 && ARCHIVE.test(value.archiveKey)
        && Object.hasOwn(value, 'sha256') && typeof value.sha256 === 'string' && value.sha256.length === 64 && SHA.test(value.sha256)
        && Object.hasOwn(value, 'evidenceSha256') && typeof value.evidenceSha256 === 'string' && value.evidenceSha256.length === 64 && SHA.test(value.evidenceSha256);
}

function bindingOf(reference) {
    const runtime = reference?.runtimeGeneration;
    if (runtime?.kind !== 'union-dependency' || runtime.routePolicy !== 2) return null;
    const { name, archiveKey, sha256 } = reference;
    const binding = { name, archiveKey, sha256, evidenceSha256: runtime.evidenceSha256 };
    return validBinding(binding) ? binding : null;
}

const matches = (binding, other) => Boolean(binding && other && binding.name === other.name && binding.archiveKey === other.archiveKey
    && binding.sha256 === other.sha256 && binding.evidenceSha256 === other.evidenceSha256);

/** The installed launcher invokes late subscribers synchronously. Only a deferred
 * call is evidence that this updater was already mounted before the Host became ready. */
export function observeDesktopStartup(appReady, onReady) {
    if (typeof appReady?.onReady !== 'function') return () => {};
    let subscribing = true;
    const unsubscribe = appReady.onReady(() => onReady(!subscribing));
    subscribing = false;
    return unsubscribe;
}

/** Remember the exact plugin archives observed by this Desktop/Host pair. A matching
 * receipt from a proven-dead pair can qualify the *next* online replacement, not an
 * in-place deletion. In-memory admission is deliberately lost on updater hot reload. */
export class UnionOnlineCompaction {
    constructor(path, { runtime, withProfileLock, isGone = desktopProcessGone }) {
        if (!validDesktopRuntime(runtime) || typeof withProfileLock !== 'function') throw Error('union-compaction-runtime-invalid');
        this.path = resolve(path);
        this.runtime = Object.freeze({ ...runtime });
        this.withProfileLock = withProfileLock;
        this.isGone = isGone;
        this.admitted = new Map();
        this.revision = 0;
        this.ready = false;
    }

    async read() {
        try { await assertRealPath(this.path, { kind: 'file', maxBytes: MAX_BYTES }); }
        catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
        const record = JSON.parse((await boundedFile(this.path, MAX_BYTES)).toString('utf8'));
        if (record?.schemaVersion !== 1 || !validDesktopRuntime(record.runtime) || !Array.isArray(record.bindings)
            || record.bindings.length > MAX_ENTRIES || !record.bindings.every(validBinding)
            || new Set(record.bindings.map(binding => binding.name)).size !== record.bindings.length) throw Error('union-compaction-record-invalid');
        return record;
    }

    async write(bindings) {
        await assertRealPath(dirname(this.path), { kind: 'directory' });
        const contents = JSON.stringify({ schemaVersion: 1, runtime: this.runtime, bindings: [...bindings.values()] });
        if (bindings.size > MAX_ENTRIES || Buffer.byteLength(contents) > MAX_BYTES) throw Error('union-compaction-record-limit');
        await atomicWriteFile(this.path, contents);
    }

    async initialize(readCurrentReferences, { startup = false } = {}) {
        const revision = this.revision;
        try {
            await this.withProfileLock(async () => {
                const previous = await this.read();
                const exited = previous && desktopRuntimeExited(previous.runtime, this.runtime, this.isGone);
                if (previous && !exited && !sameDesktopRuntime(previous.runtime, this.runtime)
                    && !(previous.runtime.desktopPid === this.runtime.desktopPid && this.isGone(previous.runtime.hostPid) === true)) return;
                const refs = await readCurrentReferences();
                const bindings = refs.map(bindingOf).filter(Boolean);
                const current = new Map(bindings.map(binding => [binding.name, binding]));
                if (revision !== this.revision) current.clear();
                // Publish the current epoch first. If the write fails or a reload
                // follows, don't keep treating the previous epoch as today's proof.
                if (!previous && !current.size) { this.ready = true; return; }
                await this.write(current);
                this.ready = true;
                this.admitted.clear();
                if (startup !== true || !exited || revision !== this.revision) return;
                this.admitted = new Map(previous.bindings.filter(binding => matches(binding, current.get(binding.name)))
                    .map(binding => [binding.name, binding]));
            });
        } catch { this.ready = false; this.invalidate(); }
    }

    canCompact(reference) {
        const binding = bindingOf(reference);
        return Boolean(this.ready && binding && matches(binding, this.admitted.get(binding.name)));
    }

    invalidate(name) {
        this.revision++;
        if (name) this.admitted.delete(name);
        else this.admitted.clear();
    }

    async beforeDispatch(name, requiredReference) {
        const required = requiredReference !== undefined;
        const available = !required || this.canCompact(requiredReference);
        this.invalidate(name);
        if (!available) throw Object.assign(Error('union-compaction-evidence-changed'), { code: 'union-compaction-evidence-changed' });
        if (!this.ready) return;
        const revision = this.revision;
        try {
            await this.withProfileLock(async () => {
                const record = await this.read();
                if (!sameDesktopRuntime(record?.runtime, this.runtime)) {
                    if (required || record) throw Error('union-compaction-record-invalid');
                    return;
                }
                const bindings = new Map(record.bindings.map(binding => [binding.name, binding]));
                if (required && !matches(bindings.get(name), bindingOf(requiredReference))) throw Error('union-compaction-record-invalid');
                const changed = name === undefined ? bindings.size > 0 : bindings.delete(name);
                if (name === undefined) bindings.clear();
                if (changed) await this.write(bindings);
            });
            if (required && revision !== this.revision) throw Error('union-compaction-evidence-changed');
            return required ? () => revision === this.revision : undefined;
        } catch (cause) {
            if (required) throw Object.assign(Error('union-compaction-evidence-changed', { cause }), { code: 'union-compaction-evidence-changed' });
        }
    }

    async remember(reference) {
        const binding = bindingOf(reference);
        if (!this.ready || !binding) return;
        this.invalidate(binding.name);
        try {
            await this.withProfileLock(async () => {
                const record = await this.read();
                if (record && !sameDesktopRuntime(record.runtime, this.runtime)) return;
                const bindings = new Map(record?.bindings.map(value => [value.name, value]));
                bindings.set(binding.name, binding);
                await this.write(bindings);
            });
        } catch { /* Unavailable evidence must not change the observed update outcome. */ }
    }
}
