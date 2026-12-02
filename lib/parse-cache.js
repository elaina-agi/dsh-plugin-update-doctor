import { createHash } from 'node:crypto';

/**
 * Content-addressed parse cache, shared by every staging route.
 *
 * Verifying one update re-reads the same archives several times: the preparation pass,
 * the pre-dispatch pass and the pass immediately before installation all open the same
 * staged bytes. Hashing those bytes is cheap and stays mandatory; decompressing and
 * re-parsing them is not.
 *
 * This cache stores only the result of parsing a byte string, keyed by that string's own
 * SHA-256. Every caller still computes the hash of the bytes it is about to use, so any
 * change on disk produces a different key, misses, and is parsed and verified from
 * scratch. No package name, version or route appears in a key: identical bytes are simply
 * parsed once in this process.
 *
 * Cached values are shared and must be treated as read-only by every caller.
 */
const ESTIMATE_DEPTH = 8;

function estimateBytes(value, depth = 0) {
    if (depth > ESTIMATE_DEPTH) return 64;
    if (Buffer.isBuffer(value)) return value.length + 64;
    if (typeof value === 'string') return value.length * 2 + 64;
    if (Array.isArray(value)) { let total = 64; for (const item of value) total += estimateBytes(item, depth + 1); return total; }
    if (value instanceof Map) { let total = 64; for (const [key, item] of value) total += estimateBytes(key, depth + 1) + estimateBytes(item, depth + 1); return total; }
    if (value && typeof value === 'object') { let total = 64; for (const item of Object.values(value)) total += estimateBytes(item, depth + 1); return total; }
    return 32;
}

export class ParseCache {
    constructor({ maxBytes = 96 * 1024 * 1024, maxEntries = 256 } = {}) {
        if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Number.isSafeInteger(maxEntries) || maxEntries < 1) throw new RangeError('Invalid parse cache limits');
        this.maxBytes = maxBytes; this.maxEntries = maxEntries;
        this.entries = new Map(); this.bytes = 0;
        this.hits = 0; this.misses = 0; this.evictions = 0;
    }
    /** Key for one parser's view of exact content: the same bytes read by two different
     * parsers are two values, so the parser kind is part of the key. */
    static key(kind, bytes) { return kind + ':' + createHash('sha256').update(bytes).digest('hex'); }
    stats() {
        return { hits: this.hits, misses: this.misses, evictions: this.evictions, entries: this.entries.size, bytes: this.bytes, maxBytes: this.maxBytes };
    }
    get(key) {
        const hit = this.entries.get(key);
        if (hit === undefined) { this.misses++; return undefined; }
        // Refresh recency for the least-recently-used eviction below.
        this.entries.delete(key); this.entries.set(key, hit); this.hits++;
        return hit.value;
    }
    set(key, value) {
        const existing = this.entries.get(key);
        if (existing !== undefined) return existing.value;
        const cost = Math.max(1, estimateBytes(value));
        this.entries.set(key, { value, cost }); this.bytes += cost;
        while ((this.bytes > this.maxBytes || this.entries.size > this.maxEntries) && this.entries.size > 1) {
            const oldest = this.entries.keys().next().value;
            const entry = this.entries.get(oldest);
            this.entries.delete(oldest); this.bytes -= entry.cost; this.evictions++;
        }
        return value;
    }
    /** Parse once per distinct content and parser. The hash is recomputed for every call. */
    memo(kind, bytes, parse) {
        const key = ParseCache.key(kind, bytes);
        const hit = this.get(key);
        if (hit !== undefined) return hit;
        return this.set(key, parse());
    }
    clear() { this.entries.clear(); this.bytes = 0; }
}
