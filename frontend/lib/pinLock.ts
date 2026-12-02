/**
 * App lock PIN rules, pure (unit-tested in __tests__/pinLock.test.ts).
 *
 * The app lock is PIN-only. The distress wipe is a second PIN (the distress
 * PIN) that unlocks exactly like the real one and runs the wipe first. RULE:
 * nothing a person can see or time may differ between the two, or between a
 * phone with and without a distress PIN. Everything here is the same for both.
 */

export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 8;

/** Wrong PINs before the first wait. */
export const FREE_ATTEMPTS = 5;
/** First wait after FREE_ATTEMPTS wrong PINs; doubles per further wrong PIN. */
export const BASE_COOLDOWN_MS = 30_000;
export const MAX_COOLDOWN_MS = 15 * 60_000;

export type PinProblem = 'too_short' | 'too_long' | 'not_digits' | 'same_as_app_pin' | 'same_as_distress_pin' | 'mismatch';

/** Why a new PIN cannot be used (null = fine). */
export function pinProblem(pin: string, opts: { confirm?: string; mustDifferFrom?: string } = {}): PinProblem | null {
    if (!/^\d*$/.test(pin)) return 'not_digits';
    if (pin.length < PIN_MIN_LENGTH) return 'too_short';
    if (pin.length > PIN_MAX_LENGTH) return 'too_long';
    if (opts.mustDifferFrom !== undefined && pin === opts.mustDifferFrom) return 'same_as_app_pin';
    if (opts.confirm !== undefined && opts.confirm !== pin) return 'mismatch';
    return null;
}

export const PIN_PROBLEM_COPY: Record<PinProblem, string> = {
    too_short: `Use at least ${PIN_MIN_LENGTH} digits.`,
    too_long: `Use at most ${PIN_MAX_LENGTH} digits.`,
    not_digits: 'Use digits only.',
    same_as_app_pin: 'The distress PIN must be different from your app PIN.',
    same_as_distress_pin: 'The app PIN must be different from your distress PIN.',
    mismatch: "The PINs don't match. Try again.",
};

/** How long to wait before the next try, after `failures` wrong PINs in a row. */
export function cooldownMs(failures: number): number {
    if (failures < FREE_ATTEMPTS) return 0;
    const steps = failures - FREE_ATTEMPTS;
    return Math.min(MAX_COOLDOWN_MS, BASE_COOLDOWN_MS * 2 ** steps);
}

/**
 * WHICH CLOCK times the wait, and why (the wait is the only thing between a
 * 4 to 8 digit PIN and someone typing all of them):
 *
 * The phone's clock alone is not enough. Whoever holds the unlocked phone can
 * set it forward in Android's settings and every wait is over at once: 10 000
 * four-digit PINs then take about a day of patient typing instead of about 100
 * days of 15-minute waits. So:
 *
 *   - from the first wait (FREE_ATTEMPTS wrong PINs) the app asks the internet
 *     for the time (lib/trustedTime.ts, over HTTPS) and times the wait with
 *     it whenever it gets an answer;
 *   - from VERIFIED_TIME_FROM wrong PINs on, ONLY that time counts: without
 *     internet the wait does not run out. Offline guessing with a changed
 *     clock (or a phone kept in airplane mode on purpose) stops there;
 *   - below that, offline, the phone's clock is used, and a clock set BACK
 *     restarts the wait instead of stretching it backwards.
 *
 * Why not simply count the wait down while the lock screen is open (a clock
 * nobody can change)? Because then a wait only passes with SoulSync open in
 * front of you, so an owner who mistyped would have to stare at the lock
 * screen for 15 minutes. Why not always require internet? Because the first
 * few waits must work on a plane. The threshold keeps both: an owner never
 * mistypes their PIN 10 times, someone guessing always does.
 *
 * What it does not cover: this protects the lock screen. Someone who can read
 * the phone's storage directly (a rooted or forensically unlocked phone) is
 * stopped by the Android Keystore, not by this wait.
 */
export const VERIFIED_TIME_FROM = 10;

export type WaitStatus = { kind: 'none' } | { kind: 'wait'; ms: number } | { kind: 'offline' };

/**
 * Whether a PIN may be tried now. `trustedNowMs`: the internet time, or null
 * when it could not be fetched. `state.trustedAt` is the internet time when
 * the current wait started (null while none was fetched yet: the caller
 * stores the first one it gets, and the wait counts from then).
 */
export function waitStatus(
    state: { failures: number; lastFailureAt: number; trustedAt: number | null },
    wallNowMs: number,
    trustedNowMs: number | null
): WaitStatus {
    const wait = cooldownMs(state.failures);
    if (!wait) return { kind: 'none' };
    let left: number;
    if (trustedNowMs !== null && state.trustedAt !== null) {
        left = state.trustedAt + wait - trustedNowMs;
    } else if (state.failures >= VERIFIED_TIME_FROM) {
        return { kind: 'offline' };
    } else {
        // A clock set back must not stretch the wait into the past.
        const start = Math.min(state.lastFailureAt, wallNowMs);
        left = start + wait - wallNowMs;
    }
    return left > 0 ? { kind: 'wait', ms: left } : { kind: 'none' };
}

/** Milliseconds left by the phone's clock alone (the on-screen countdown; 0 = may try now). */
export function remainingWaitMs(state: { failures: number; lastFailureAt: number }, nowMs: number): number {
    const wait = cooldownMs(state.failures);
    if (!wait) return 0;
    return Math.max(0, Math.min(state.lastFailureAt, nowMs) + wait - nowMs);
}

/**
 * Lock-screen text when the internet time is required but could not be had:
 * what is needed, why, and what went wrong (`detail`, lib/trustedTime.ts).
 */
export function timeNeededMessage(detail: string): string {
    return (
        "Too many wrong PINs. To let you try again, SoulSync needs the time from the internet, " +
        "so that changing the phone's clock can't skip the wait. " + detail
    );
}

/** Appended to a wait timed by the phone's clock because the internet time failed. */
export function phoneClockNote(detail: string): string {
    return `Timed by this phone's clock: ${detail}`;
}

/** The countdown on the lock screen moves in steps of this many seconds. */
export const WAIT_STEP_S = 5;

/** "Try again in 25 s" / "in 2 min". */
export function waitMessage(ms: number): string {
    const s = Math.ceil(ms / 1000);
    // Seconds count down in steps of WAIT_STEP_S (rounded up, so it never
    // promises less than the real wait): the text changes every few seconds,
    // not every second, which keeps screen readers (and UI tooling that waits
    // for an idle screen) from being flooded with updates.
    if (s < 60) return `Too many wrong PINs. Try again in ${Math.ceil(s / WAIT_STEP_S) * WAIT_STEP_S} s.`;
    return `Too many wrong PINs. Try again in ${Math.ceil(s / 60)} min.`;
}

/**
 * Whether an AppState change should (re)lock the app: on the move to the
 * BACKGROUND only ('inactive' is iOS's app-switcher peek and the moment a
 * system sheet opens over us; Android goes straight to 'background'), and not
 * while our own system unlock prompt is open (its PIN screen is a separate
 * activity, so the app goes to the background for it).
 */
export function shouldLockOnAppStateChange(
    next: string,
    opts: { lockEnabled: boolean; authInFlight?: boolean }
): boolean {
    return opts.lockEnabled && !opts.authInFlight && next === 'background';
}

/** Shortest time the "Unlocking…" state shows, so a distress unlock (which wipes first) looks the same. */
export const MIN_UNLOCK_MS = 900;
