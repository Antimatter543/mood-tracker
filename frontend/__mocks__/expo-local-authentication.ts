/**
 * expo-local-authentication for jest. Plain functions over mutable state (not
 * jest.fn), so suites that call jest.resetAllMocks() keep a working module.
 *
 *   __setLevel(SecurityLevel.NONE)    // the phone has no screen lock
 *   __queueResult(false)              // the next prompt is cancelled
 *   __holdNextPrompt() / __releasePrompt()  // keep a prompt open
 *   __calls()                         // every authenticateAsync options object
 */
export enum SecurityLevel { NONE = 0, SECRET = 1, BIOMETRIC_WEAK = 2, BIOMETRIC_STRONG = 3 }

let level: SecurityLevel = SecurityLevel.BIOMETRIC_STRONG;
let queue: boolean[] = [];
let calls: unknown[] = [];
let pending: Array<() => void> = [];
let holdNext = false;

export const getEnrolledLevelAsync = async () => level;
export const hasHardwareAsync = async () => true;
export const isEnrolledAsync = async () => level >= SecurityLevel.BIOMETRIC_WEAK;

export const authenticateAsync = async (options: unknown) => {
    calls.push(options);
    const success = queue.length ? queue.shift()! : true;
    if (holdNext) {
        holdNext = false;
        await new Promise<void>(resolve => pending.push(resolve));
    }
    return success ? { success: true } : { success: false, error: 'user_cancel' };
};

export const cancelAuthenticate = async () => {};

export function __setLevel(next: SecurityLevel) {
    level = next;
}
export function __queueResult(success: boolean) {
    queue.push(success);
}
export function __holdNextPrompt() {
    holdNext = true;
}
export function __releasePrompt() {
    pending.splice(0).forEach(r => r());
}
export function __calls() {
    return calls;
}
export function __reset() {
    level = SecurityLevel.BIOMETRIC_STRONG;
    queue = [];
    calls = [];
    pending = [];
    holdNext = false;
}
