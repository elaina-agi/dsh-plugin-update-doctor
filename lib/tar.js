import { gunzipSync, gzipSync } from 'node:zlib';

/**
 * Unified strict TAR/GZIP reader and writer.
 *
 * Security invariants enforced before accepting any entry:
 * - Range and size bounds are validated BEFORE advancing past PAX/GNU extended headers,
 *   preventing oversized headers from truncating the walk and hiding trailing entries.
 * - PAX `path=` and GNU LongName (`L`) metadata are decoded and applied to the next
 *   entry rather than silently ignored, so audited paths match extracted paths.
 * - Optional strict padding and trailing zero-block verification match the stricter
 *   isolated-generation policy while preserving caller-specific error codes.
 */

const MAX_EXTENDED_HEADER_BYTES = 64 * 1024;
const PAX_TYPES = new Set([120, 103, 76, 75]); // 'x', 'g', 'L', 'K'

function parsePaxRecords(buffer) {
    const text = buffer.toString('utf8');
    const records = new Map();
    let index = 0;
    while (index < text.length) {
        const space = text.indexOf(' ', index);
        if (space <= index) break;
        const byteLength = Number(text.slice(index, space));
        if (!Number.isSafeInteger(byteLength) || byteLength <= 0) break;
        const remaining = Buffer.from(text.slice(index), 'utf8');
        if (byteLength > remaining.length) break;
        const line = remaining.subarray(0, byteLength).toString('utf8');
        if (!line.endsWith('\n')) break;
        const body = line.slice(line.indexOf(' ') + 1, -1);
        const eq = body.indexOf('=');
        if (eq > 0) records.set(body.slice(0, eq), body.slice(eq + 1));
        index += line.length;
    }
    return records;
}

function readUstarField(header, start, length, strict, invalidCode) {
    const slice = header.subarray(start, start + length);
    const zero = slice.indexOf(0);
    if (strict && zero >= 0 && !slice.subarray(zero).every(byte => byte === 0)) {
        throw Object.assign(new Error(invalidCode), { code: invalidCode });
    }
    const used = zero < 0 ? slice : slice.subarray(0, zero);
    if (!strict) return used.toString('utf8');
    try { return new TextDecoder('utf-8', { fatal: true }).decode(used); }
    catch { throw Object.assign(new Error(invalidCode), { code: invalidCode }); }
}

function readOctal(header, start, length, strict, invalidCode) {
    const text = header.subarray(start, start + length).toString('ascii');
    const trimmed = text.replace(/\0/g, '').trim();
    const valid = strict ? /^[ 0-7]+[\0 ]*$/.test(text) && /^[0-7]+$/.test(trimmed) : /^[0-7]+$/.test(trimmed);
    if (!valid) throw Object.assign(new Error(invalidCode), { code: invalidCode });
    const value = parseInt(trimmed, 8);
    if (!Number.isSafeInteger(value) || value < 0) throw Object.assign(new Error(invalidCode), { code: invalidCode });
    return value;
}

function fail(code) {
    throw Object.assign(new Error(code), { code });
}

const ARCHIVE_CONTENT_LIMIT = 128 * 1024 * 1024;

/**
 * Strict ordinary-file TAR reader; never extracts or executes files.
 * `cache` reuses the parse of identical content inside one process; the caller's
 * own hash check still decides which bytes are being read.
 */
export function archiveEntries(compressed, cache = null) {
    if (cache) return cache.memo('tar', compressed, () => archiveEntries(compressed));
    const seen = new Set();
    return parseTarGzip(compressed, {
        maxContent: ARCHIVE_CONTENT_LIMIT,
        maxFile: ARCHIVE_CONTENT_LIMIT,
        maxEntries: 2000,
        maxFiles: 2000,
        allowPrefix: true,
        allowPaxHeaders: true,
        validateEntry({ name }) {
            const parts = name.split('/');
            const invalidPart = parts.some((part, index) => part === '..' || part === '.' || (!part && index !== parts.length - 1));
            if (!name.startsWith('package/') || name.includes('\\') || name.startsWith('/') || invalidPart || seen.has(name)) {
                throw new Error('unsafe-or-duplicate-archive-path');
            }
            seen.add(name);
        },
    });
}

export function parseTarGzip(compressed, {
    maxCompressed = null,
    maxContent = 128 * 1024 * 1024,
    maxFile = maxContent,
    maxEntries = 2000,
    maxFiles = maxEntries,
    maxDirectories = null,
    allowPrefix = true,
    allowPaxHeaders = true,
    strictFields = false,
    strictPadding = false,
    strictTerminator = false,
    rejectLinksCode = 'archive-links-or-extensions-unsupported',
    rejectExtendedCode = 'archive-links-or-extensions-unsupported',
    checksumCode = 'invalid-tar-checksum',
    sizeCode = 'invalid-tar-size',
    rangeCode = 'invalid-tar-range',
    fieldCode = 'invalid-tar-field',
    prefixCode = 'prefixed-archive-entry-unsupported',
    paddingCode = 'invalid-tar-padding',
    terminatorCode = 'invalid-tar-terminator',
    entryLimitCode = 'archive-entry-limit',
    fileLimitCode = entryLimitCode,
    directoryLimitCode = entryLimitCode,
    compressedBoundCode = 'invalid-tar-range',
    gzipCode = null,
    archiveBoundCode = rangeCode,
    validateEntry = null,
    keepFile = null,
} = {}) {
    if (!Buffer.isBuffer(compressed) || compressed.length === 0 || (maxCompressed !== null && compressed.length > maxCompressed)) {
        fail(compressedBoundCode);
    }
    let data;
    try { data = gunzipSync(compressed, { maxOutputLength: maxContent }); }
    catch (error) {
        if (gzipCode) fail(gzipCode);
        throw error;
    }
    if (data.length > maxContent || (strictTerminator && data.length % 512 !== 0)) fail(archiveBoundCode);

    const entries = [];
    let offset = 0;
    let totalCount = 0;
    let directoryCount = 0;
    let pendingPath = null;
    let pendingSize = null;

    while (offset + 512 <= data.length) {
        const header = data.subarray(offset, offset + 512);
        if (header.every(byte => byte === 0)) break;

        if (!allowPrefix) {
            const rawPrefix = header.subarray(345, 500).toString('utf8').split('\0')[0];
            if (rawPrefix) fail(prefixCode);
        }

        const expectedChecksum = readOctal(header, 148, 8, strictFields, checksumCode);
        const computedChecksum = [...header].reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
        if (expectedChecksum !== computedChecksum) fail(checksumCode);

        const leaf = readUstarField(header, 0, 100, strictFields, fieldCode);
        const prefix = allowPrefix ? readUstarField(header, 345, 155, strictFields, fieldCode) : '';
        const ustarName = prefix ? `${prefix}/${leaf}` : leaf;
        const size = readOctal(header, 124, 12, strictFields, sizeCode);
        const type = header[156];

        // Validate bounds BEFORE skipping PAX/GNU extended headers so an oversized
        // metadata header can never jump past remaining entries and hide files.
        const paddedSize = Math.ceil(size / 512) * 512;
        const nextOffset = offset + 512 + paddedSize;
        if (size > maxContent || offset + 512 + size > data.length || nextOffset > data.length) fail(rangeCode);
        if (strictPadding && !data.subarray(offset + 512 + size, nextOffset).every(byte => byte === 0)) fail(paddingCode);

        if (PAX_TYPES.has(type)) {
            if (!allowPaxHeaders) fail(rejectExtendedCode);
            if (size > MAX_EXTENDED_HEADER_BYTES) fail(rangeCode);
            const body = data.subarray(offset + 512, offset + 512 + size);
            if (type === 120) { // PAX per-file extended header ('x')
                const records = parsePaxRecords(body);
                if (records.has('path')) pendingPath = records.get('path');
                if (records.has('size')) {
                    const parsedSize = Number(records.get('size'));
                    if (!Number.isSafeInteger(parsedSize) || parsedSize < 0) fail(sizeCode);
                    pendingSize = parsedSize;
                }
            } else if (type === 76) { // GNU LongName ('L')
                pendingPath = body.toString('utf8').replace(/\0+$/, '');
            }
            offset = nextOffset;
            continue;
        }

        const effectiveName = pendingPath ?? ustarName;
        const effectiveSize = pendingSize ?? size;
        pendingPath = null;
        pendingSize = null;
        if (effectiveSize !== size) fail(rangeCode);

        if (type === 49 || type === 50) fail(rejectLinksCode);
        if (![0, 48, 53].includes(type)) fail(rejectExtendedCode);

        const mode = strictFields
            ? readOctal(header, 100, 8, true, sizeCode)
            : (header.subarray(100, 108).toString('ascii').replace(/\0/g, '').trim() || '644');
        if (strictFields && (mode > 0o777 || size > maxFile)) fail(rangeCode);
        if (!strictFields && size > maxFile) fail(rangeCode);

        if (++totalCount > maxEntries) fail(entryLimitCode);

        const isDirectory = type === 53;
        if (isDirectory && strictFields && (size !== 0 || (maxDirectories !== null && ++directoryCount > maxDirectories))) {
            fail(directoryLimitCode);
        }

        if (validateEntry) validateEntry({ name: effectiveName, isDirectory, size, type, mode });

        if (!isDirectory) {
            if (entries.length >= maxFiles) fail(fileLimitCode);
            if (!keepFile || keepFile({ name: effectiveName, size, type })) {
                entries.push({
                    name: effectiveName,
                    bytes: Buffer.from(data.subarray(offset + 512, offset + 512 + size)),
                    mode: typeof mode === 'number' ? mode.toString(8) : mode,
                });
            }
        }
        offset = nextOffset;
    }

    if (pendingPath !== null || pendingSize !== null) fail(rangeCode);
    if (strictTerminator && (offset + 1024 > data.length || !data.subarray(offset).every(byte => byte === 0))) {
        fail(terminatorCode);
    }
    return entries;
}

export function packTarGzip(entries, {
    maxFiles = null,
    maxFile = null,
    maxArchive = null,
    maxCompressed = null,
    fileLimitCode = 'archive-entry-limit',
    fileBoundCode = 'invalid-tar-range',
    archiveBoundCode = 'invalid-tar-range',
    compressedBoundCode = 'invalid-tar-range',
    pathTooLongCode = 'generation-path-too-long',
    invalidModeCode = 'invalid-tar-mode',
    validateEntry = null,
} = {}) {
    if (!Array.isArray(entries) || (maxFiles !== null && entries.length > maxFiles)) fail(fileLimitCode);
    const parts = [];
    let total = 1024;
    for (const entry of entries) {
        if (validateEntry) validateEntry(entry);
        if (!Buffer.isBuffer(entry.bytes) || (maxFile !== null && entry.bytes.length > maxFile)) fail(fileBoundCode);
        total += 512 + Math.ceil(entry.bytes.length / 512) * 512;
        if (maxArchive !== null && total > maxArchive) fail(archiveBoundCode);

        const header = Buffer.alloc(512);
        let name = entry.name;
        let prefix = '';
        if (Buffer.byteLength(name) > 100) {
            let split = name.lastIndexOf('/');
            while (split > 0 && (Buffer.byteLength(name.slice(split + 1)) > 100 || Buffer.byteLength(name.slice(0, split)) > 155)) {
                split = name.lastIndexOf('/', split - 1);
            }
            if (split <= 0) fail(pathTooLongCode);
            prefix = name.slice(0, split);
            name = name.slice(split + 1);
        }
        const mode = entry.mode ?? '644';
        if (!/^[0-7]{1,7}$/.test(mode)) fail(invalidModeCode);
        header.write(name, 0, 100);
        header.write(mode.padStart(7, '0') + '\0', 100, 8);
        header.write('0000000\0', 108, 8);
        header.write('0000000\0', 116, 8);
        header.write(entry.bytes.length.toString(8).padStart(11, '0') + '\0', 124, 12);
        header.fill(32, 148, 156);
        header[156] = 48;
        header.write('ustar\0', 257, 6);
        header.write('00', 263, 2);
        if (prefix) header.write(prefix, 345, 155);
        const checksum = [...header].reduce((sum, byte) => sum + byte, 0);
        header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
        parts.push(header, entry.bytes, Buffer.alloc((512 - entry.bytes.length % 512) % 512));
    }
    parts.push(Buffer.alloc(1024));
    const compressed = gzipSync(Buffer.concat(parts));
    if (maxCompressed !== null && compressed.length > maxCompressed) fail(compressedBoundCode);
    return compressed;
}
