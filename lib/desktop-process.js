const isPid = value => Number.isInteger(value) && value > 0 && value <= 0x7fff_ffff;

function desktopPids(runtime) {
    if (runtime === null || typeof runtime !== 'object') return null;
    try {
        if (Object.getPrototypeOf(runtime) !== Object.prototype || Reflect.ownKeys(runtime).length !== 2) return null;
        const host = Object.getOwnPropertyDescriptor(runtime, 'hostPid');
        const desktop = Object.getOwnPropertyDescriptor(runtime, 'desktopPid');
        if (!host?.enumerable || !desktop?.enumerable || !isPid(host.value) || !isPid(desktop.value) || host.value === desktop.value) return null;
        return [host.value, desktop.value];
    } catch {
        return null;
    }
}

export function validDesktopRuntime(runtime) {
    return desktopPids(runtime) !== null;
}

export function sameDesktopRuntime(a, b) {
    const first = desktopPids(a), second = desktopPids(b);
    return Boolean(first && second && first[0] === second[0] && first[1] === second[1]);
}

function disjointPids(first, second) {
    return Boolean(first && second && !first.some(pid => second.includes(pid)));
}

export function distinctDesktopRuntimes(a, b) {
    return disjointPids(desktopPids(a), desktopPids(b));
}

/** Signal zero only probes liveness. A reused PID, access denied, and any other uncertainty are not proof of exit. */
export function desktopProcessGone(pid, probe = process.kill) {
    if (!isPid(pid)) return false;
    try {
        probe(pid, 0);
        return false;
    } catch (error) {
        return error?.code === 'ESRCH';
    }
}

/** Recognize a full Desktop restart, not a plugin reload or a new Host under the same Desktop process. */
export function desktopRuntimeExited(previous, current, isGone = desktopProcessGone) {
    const former = desktopPids(previous), active = desktopPids(current);
    if (!disjointPids(former, active)) return false;
    try {
        return isGone(former[0]) === true && isGone(former[1]) === true;
    } catch {
        return false;
    }
}
