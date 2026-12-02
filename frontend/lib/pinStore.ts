import * as SecureStore from 'expo-secure-store';

/**
 * The app lock's single source of truth: which method is on, and the PINs.
 *
 * ONE record in expo-secure-store (encrypted with a key in the Android
 * Keystore, *_THIS_DEVICE_ONLY: never in a device backup, never in SQLite, so
 * never in a SoulSync backup either):
 *
 *   no record                          -> the lock is off
 *   { method: 'device' }               -> the phone's own unlock
 *   { method: 'pin', app, distress }   -> SoulSync's PIN, distress PIN or null
 *
 * Method and PINs change together in one write, so "lock on, but no PIN" can
 * not exist. A database brought to a new phone (Android's device backup)
 * arrives without this record, so the lock is simply off there.
 *
 * PINs are stored as they are: hashing would add nothing, a 4 to 8 digit PIN
 * is brute-forced offline in seconds whatever the hash. What protects it is
 * the Keystore and the wait after wrong PINs (lib/pinLock.ts).
 *
 * Indistinguishability (see lib/pinLock.ts): every check compares the typed
 * PIN with BOTH slots, in constant time per slot. Without a distress PIN the
 * second slot is empty and simply never matches.
 */

const LOCK_KEY = 'app_lock_v3';
const FAILURES_KEY = 'app_lock_failures_v1';
const OPTIONS: SecureStore.SecureStoreOptions = {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

type Stored =
    | { v: 3; method: 'device' }
    | { v: 3; method: 'pin'; app: string; distress: string | null };

export type LockMethod = 'off' | 'device' | 'pin';
/** What the app shows and enforces. `unreadable`: a record exists but cannot be read. */
export type LockState = { method: LockMethod; distress: boolean; unreadable?: boolean };

export const LOCK_OFF: LockState = { method: 'off', distress: false };

/** 'unreadable': the record exists but cannot be read; no PIN can be checked, none is counted. */
export type PinCheck = 'app' | 'distress' | 'wrong' | 'unreadable';

/** Longest PIN the pad accepts (lib/pinLock.ts PIN_MAX_LENGTH), the comparison window. */
const COMPARE_LENGTH = 8;

/** Equal, in time that does not depend on where the two first differ. */
export function samePin(a: string, b: string): boolean {
    let diff = a.length ^ b.length;
    for (let i = 0; i < COMPARE_LENGTH; i++) {
        diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
    }
    return diff === 0;
}

/**
 * null = no record (lock off). THROWS when a record exists but cannot be read
 * (a Keystore error, a broken value): that must keep the app locked, never
 * read as "off".
 */
async function readStored(): Promise<Stored | null> {
    const raw = await SecureStore.getItemAsync(LOCK_KEY, OPTIONS);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored;
    if (parsed?.v === 3 && parsed.method === 'device') return parsed;
    if (parsed?.v === 3 && parsed.method === 'pin' && typeof parsed.app === 'string' && parsed.app) return parsed;
    throw new Error('Unreadable app lock.');
}

async function writeStored(stored: Stored): Promise<void> {
    await SecureStore.setItemAsync(LOCK_KEY, JSON.stringify(stored), OPTIONS);
}

/** The current lock. Fails CLOSED: an unreadable record is a PIN lock that stays shut. */
export async function readLock(): Promise<LockState> {
    try {
        const stored = await readStored();
        if (!stored) return LOCK_OFF;
        if (stored.method === 'device') return { method: 'device', distress: false };
        return { method: 'pin', distress: !!stored.distress };
    } catch {
        return { method: 'pin', distress: false, unreadable: true };
    }
}

export async function hasAppPin(): Promise<boolean> {
    const lock = await readLock();
    return lock.method === 'pin' && !lock.unreadable;
}

/** Lock with the phone's own unlock. Forgets both PINs. */
export async function setDeviceLock(): Promise<void> {
    await writeStored({ v: 3, method: 'device' });
    await writeFailures(NO_FAILURES);
}

/**
 * Set (or replace) the app PIN; turns the PIN lock on if it was not. Keeps an
 * existing distress PIN, which it must not equal.
 */
export async function setAppPin(pin: string): Promise<void> {
    const stored = await readStored();
    const distress = stored?.method === 'pin' ? stored.distress : null;
    if (distress && samePin(pin, distress)) throw new Error('Same as the distress PIN.');
    await writeStored({ v: 3, method: 'pin', app: pin, distress });
}

/** Set (or replace) the distress PIN. Needs the PIN lock, whose PIN it must not equal. */
export async function setDistressPin(pin: string): Promise<void> {
    const stored = await readStored();
    if (stored?.method !== 'pin') throw new Error('Set a PIN first.');
    if (samePin(pin, stored.app)) throw new Error('Same as the PIN.');
    await writeStored({ ...stored, distress: pin });
}

/** Forget the distress PIN, leaving no trace that there was one. */
export async function clearDistressPin(): Promise<void> {
    const stored = await readStored().catch(() => null);
    if (stored?.method === 'pin') await writeStored({ ...stored, distress: null });
}

/** Lock off: forget the method, both PINs and the failure count. */
export async function disableLock(): Promise<void> {
    await SecureStore.deleteItemAsync(LOCK_KEY, OPTIONS);
    await SecureStore.deleteItemAsync(FAILURES_KEY, OPTIONS);
}

/** Which slot `pin` opens. Both slots are always compared. */
export async function checkPin(pin: string): Promise<PinCheck> {
    let stored: Stored | null;
    try {
        stored = await readStored();
    } catch {
        return 'unreadable';
    }
    const app = stored?.method === 'pin' ? stored.app : '';
    const distress = stored?.method === 'pin' ? stored.distress : null;
    const isApp = samePin(pin, app);
    const isDistress = samePin(pin, distress ?? '');
    if (app && isApp) return 'app';
    if (distress && isDistress) return 'distress';
    return 'wrong';
}

/**
 * Whether `pin` is already taken by the OTHER slot (Settings: the two PINs
 * must always differ, whichever one is being chosen or changed).
 */
export async function isOtherPin(pin: string, slot: 'app' | 'distress'): Promise<boolean> {
    const stored = await readStored().catch(() => null);
    if (stored?.method !== 'pin') return false;
    const other = slot === 'app' ? stored.distress : stored.app;
    return !!other && samePin(pin, other);
}

/**
 * Wrong PINs in a row, persisted so a restart cannot skip the wait.
 * `lastFailureAt`: the phone's clock at the last wrong PIN. `trustedAt`: the
 * internet time when the current wait started, null while none could be
 * fetched (lib/trustedTime.ts; why: lib/pinLock.ts).
 */
export type FailureState = { failures: number; lastFailureAt: number; trustedAt: number | null };

export const NO_FAILURES: FailureState = { failures: 0, lastFailureAt: 0, trustedAt: null };

export async function readFailures(): Promise<FailureState> {
    try {
        const raw = await SecureStore.getItemAsync(FAILURES_KEY, OPTIONS);
        const parsed = raw ? (JSON.parse(raw) as Partial<FailureState>) : null;
        if (parsed && Number.isFinite(parsed.failures) && Number.isFinite(parsed.lastFailureAt)) {
            return {
                failures: parsed.failures as number,
                lastFailureAt: parsed.lastFailureAt as number,
                trustedAt: Number.isFinite(parsed.trustedAt) ? (parsed.trustedAt as number) : null,
            };
        }
    } catch {
        // fall through
    }
    return NO_FAILURES;
}

export async function writeFailures(state: FailureState): Promise<void> {
    try {
        if (state.failures === 0) await SecureStore.deleteItemAsync(FAILURES_KEY, OPTIONS);
        else await SecureStore.setItemAsync(FAILURES_KEY, JSON.stringify(state), OPTIONS);
    } catch {
        // a failed write must never block unlocking
    }
}
