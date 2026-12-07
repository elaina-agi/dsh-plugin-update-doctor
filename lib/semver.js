/**
 * Single shared semver comparator and range matcher used across installed-tree
 * inspection, isolated-generation validation, and dependency closure resolution.
 */

const STABLE_VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

export function isStableVersion(value) {
    return typeof value === 'string' && STABLE_VERSION.test(value);
}

export function compareStable(left, right) {
    const a = left.split('.').map(Number);
    const b = right.split('.').map(Number);
    for (let index = 0; index < 3; index++) {
        if (a[index] !== b[index]) return a[index] - b[index];
    }
    return 0;
}

/**
 * Evaluate a stable version against an npm-style comparator range.
 * Supports `||`, compound comparators, `*`, partial versions (`^0.12`, `~1.2`, `>=18`),
 * and exact versions. Rejects prerelease/source ranges and overlong input.
 */
export function rangeMatches(version, range, { strictOperatorTriplet = false } = {}) {
    if (!isStableVersion(version) || typeof range !== 'string' || !range.trim() || range.length > 256) return false;
    const value = version.split('.').map(Number);
    if (!value.every(Number.isSafeInteger)) return false;
    const compare = (a, b) => {
        for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] - b[index];
        return 0;
    };
    return range.split('||').some(branch => {
        const tokens = branch.trim().match(/(?:\^|~|>=|<=|>|<|=)?\s*(?:\d+(?:\.\d+|\.\*){0,2}|\*)/g);
        if (!tokens || tokens.join('').replace(/\s/g, '') !== branch.replace(/\s/g, '')) return false;
        return tokens.every(token => {
            const match = /^(\^|~|>=|<=|>|<|=)?\s*(\d+(?:\.\d+|\.\*){0,2}|\*)$/.exec(token);
            if (!match) return false;
            if (match[2] === '*') return !match[1];
            const nums = match[2].split('.');
            const minimum = nums.map(part => part === '*' ? 0 : Number(part));
            const op = match[1];
            if (!minimum.every(Number.isSafeInteger)) return false;
            if (op && (nums.includes('*') || (strictOperatorTriplet && nums.length !== 3))) return false;
            while (minimum.length < 3) minimum.push(0);
            const cmp = compare(value, minimum);
            if (op === '>') {
                if (nums.length === 1) return compare(value, [minimum[0] + 1, 0, 0]) >= 0;
                if (nums.length === 2) return compare(value, [minimum[0], minimum[1] + 1, 0]) >= 0;
                return cmp > 0;
            }
            if (op === '<=') {
                if (nums.length === 1) return compare(value, [minimum[0] + 1, 0, 0]) < 0;
                if (nums.length === 2) return compare(value, [minimum[0], minimum[1] + 1, 0]) < 0;
                return cmp <= 0;
            }
            if (op === '>=') return cmp >= 0;
            if (op === '<') return cmp < 0;
            if (op === '^' || op === '~') {
                let upper;
                if (op === '~') upper = nums.length === 1 ? [minimum[0] + 1, 0, 0] : [minimum[0], minimum[1] + 1, 0];
                else if (nums.length === 1 || minimum[0] !== 0) upper = [minimum[0] + 1, 0, 0];
                else if (nums.length === 2 || minimum[1] !== 0) upper = [0, minimum[1] + 1, 0];
                else upper = [0, 0, minimum[2] + 1];
                return cmp >= 0 && compare(value, upper) < 0;
            }
            if (nums.length < 3 || nums.includes('*')) return nums.every((part, index) => part === '*' || Number(part) === value[index]);
            return cmp === 0;
        });
    });
}
