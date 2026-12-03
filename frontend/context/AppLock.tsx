import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, AppStateStatus, BackHandler, StyleSheet, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { setSecureWindow } from '@/modules/secure-window';
import { usePathname, useRouter } from 'expo-router';

import { useSettings } from '@/context/SettingsContext';
import { bumpDataVersion } from '@/context/dataRefreshStore';
import { LockScreen } from '@/components/LockScreen';
import {
    MAX_COOLDOWN_MS,
    MIN_UNLOCK_MS,
    WaitStatus,
    phoneClockNote,
    timeNeededMessage,
    cooldownMs,
    shouldLockOnAppStateChange,
    waitMessage,
    waitStatus,
} from '@/lib/pinLock';
import {
    FailureState,
    LockState,
    NO_FAILURES,
    checkPin,
    clearDistressPin,
    readFailures,
    readLock,
    writeFailures,
} from '@/lib/pinStore';
import { TIME_FAILURE_COPY, TimeFailure, fetchTrustedTime } from '@/lib/trustedTime';
import { runDistressCleanup, runDistressWipe } from '@/databases/distressWipe';
import { parseDistressMode, scopeFor } from '@/lib/distressScope';
import { APP_LOCK_COPY } from '@/lib/appLock';
import { hasDeviceLock, promptDeviceAuth } from '@/lib/deviceAuth';
import { now } from '@/lib/clock';
import { useThemeColors } from '@/styles/global';
import { externalScreenOpen, withinGrace } from '@/lib/externalScreen';

/**
 * The app lock gate: on every cold start and every return from the background
 * (opt-in, Settings > App lock), either the phone's own unlock ('device') or
 * SoulSync's PIN ('pin'). Which one is on lives with the PINs in SecureStore
 * (lib/pinStore.ts), read here and handed to Settings through this context.
 *
 * Placement: app/(tabs)/_layout.tsx, INSIDE SQLite/Settings (it reads both) and
 * AROUND the OverlayProvider, so the lock screen paints above every overlay
 * (an entry form left open included) and the overlays reset with the subtree.
 * The app content stays MOUNTED under the lock screen, hidden from touch and
 * from accessibility services while locked. Until the lock is read, an opaque
 * cover hides it.
 *
 * 'device': the system prompt opens by itself when the lock screen appears,
 * and again from its Unlock button. While a prompt is open (the phone's PIN
 * screen is a separate activity, so SoulSync briefly goes to the background)
 * the app does not lock itself again. A phone without any screen lock cannot
 * prompt: then the lock opens rather than lock the user out for good.
 *
 * 'pin' and the distress PIN (the whole design rule): it must be impossible to
 * tell from the lock screen whether one is set or was just used. So both PINs
 * go through ONE path: the same "Unlocking…" for at least MIN_UNLOCK_MS, the
 * same opening on the same screen. Inside that window the distress PIN runs
 * only the FAST half of the wipe (one SQL transaction + the backup key),
 * remounts the app under the lock screen (no screen or open form keeps wiped
 * data in memory), returns to the screen that was open and deletes itself.
 * The slow, invisible half (photo files, caches, VACUUM) runs after the app is
 * open, and finishes on the next start if the app is killed first. Wrong PINs
 * are counted and delayed the same way whatever is set; which clock times that
 * wait is explained in lib/pinLock.ts.
 *
 * There is no "forgot PIN" way in: any recovery path would also be a way past
 * the distress PIN. A forgotten PIN means clearing the app data and restoring
 * a backup, and the PIN setup says so.
 */

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type AppLockContextValue = {
    /** The current lock; null until it is read. */
    lock: LockState | null;
    /** Read the lock again after Settings changed it (lib/pinStore.ts). */
    reloadLock: () => Promise<void>;
    /**
     * One system prompt outside the lock screen (Settings: confirm the phone's
     * unlock works before switching to it). The app does not lock itself while
     * it is open. Resolves 'no_lock' when the phone has no screen lock.
     */
    confirmDeviceAuth: () => Promise<'ok' | 'failed' | 'no_lock'>;
};

const AppLockContext = createContext<AppLockContextValue>({
    lock: null,
    reloadLock: async () => {},
    confirmDeviceAuth: async () => 'failed',
});

export function useAppLock(): AppLockContextValue {
    return useContext(AppLockContext);
}

export function AppLockProvider({ children }: { children: React.ReactNode }) {
    const db = useSQLiteContext();
    const colors = useThemeColors();
    const { settings, updateSetting } = useSettings();

    const [lock, setLock] = useState<LockState | null>(null);
    const method = lock?.method ?? 'off';
    const lockEnabled = method !== 'off';

    // Locked from the first frame; the first read of the lock opens it if off.
    const [locked, setLocked] = useState(true);
    const [pin, setPin] = useState('');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const [waitUntil, setWaitUntil] = useState(0);
    // Bumped after a wipe: remounts the app subtree so no screen or open form
    // keeps wiped notes in memory.
    const [generation, setGeneration] = useState(0);

    // The screen to come back to after the remount (the app PIN keeps it too).
    const pathname = usePathname();
    const router = useRouter();
    const pathnameRef = useRef(pathname);
    const returnTo = useRef<string | null>(null);
    useEffect(() => {
        if (locked) pathnameRef.current = pathname;
    }, [locked, pathname]);

    const lockEnabledRef = useRef(lockEnabled);
    const methodRef = useRef(method);
    const settingsRef = useRef(settings);
    lockEnabledRef.current = lockEnabled;
    methodRef.current = method;
    settingsRef.current = settings;
    // A system prompt is open: its PIN screen sends the app to the background,
    // which must not lock it again.
    const authInFlight = useRef(false);
    // The app went to the background while a prompt was open.
    const backgroundedDuringAuth = useRef(false);
    // When the app left for one of its own screens (share sheet, photo picker,
    // lib/externalScreen.ts): back within the grace, nothing locks.
    const leftForOwnScreenAt = useRef<number | null>(null);
    // Prompt by itself on the next 'active' (cold start, return from background).
    const autoPromptPending = useRef(false);
    const appStateRef = useRef<AppStateStatus>(AppState.currentState);

    const reloadLock = useCallback(async () => {
        setLock(await readLock());
    }, []);

    // Why the internet time failed, if it did: said on the lock screen, never hidden.
    const [timeFailure, setTimeFailure] = useState<TimeFailure | null>(null);

    /** Show a wait (or why no PIN can be tried) on the lock screen. */
    const showWait = useCallback((status: WaitStatus, failure: TimeFailure | null) => {
        setTimeFailure(failure);
        if (status.kind === 'wait') {
            setWaitUntil(now().getTime() + status.ms);
            setMessage(waitMessage(status.ms));
        } else if (status.kind === 'offline') {
            setWaitUntil(0);
            setMessage(timeNeededMessage(TIME_FAILURE_COPY[failure ?? 'unreachable']));
        }
    }, []);

    /** The internet time as ms, plus why it failed (null when it did not). */
    const trustedNow = useCallback(async (): Promise<{ ms: number | null; failure: TimeFailure | null }> => {
        const t = await fetchTrustedTime();
        return t.ok ? { ms: t.ms, failure: null } : { ms: null, failure: t.reason };
    }, []);

    /**
     * Whether a PIN may be tried now, with the internet time once a wait is
     * due (lib/pinLock.ts). The first internet time seen starts the wait's
     * trusted clock.
     */
    const currentWait = useCallback(async (): Promise<{
        state: FailureState;
        status: WaitStatus;
        failure: TimeFailure | null;
    }> => {
        let state = await readFailures();
        if (!cooldownMs(state.failures)) return { state, status: { kind: 'none' }, failure: null };
        const { ms, failure } = await trustedNow();
        if (ms !== null && state.trustedAt === null) {
            state = { ...state, trustedAt: ms };
            await writeFailures(state);
        }
        return { state, status: waitStatus(state, now().getTime(), ms), failure };
    }, [trustedNow]);

    // Cold start: read the lock, then lock or open, and restore a running wait.
    useEffect(() => {
        let alive = true;
        readLock().then(async state => {
            if (!alive) return;
            setLock(state);
            if (state.method === 'off') {
                setLocked(false);
                return;
            }
            if (state.method === 'device') {
                autoPromptPending.current = true;
                if (appStateRef.current === 'active') {
                    autoPromptPending.current = false;
                    void deviceUnlockRef.current();
                }
                return;
            }
            if (state.unreadable) return;
            const { status, failure } = await currentWait();
            if (alive) showWait(status, failure);
        });
        return () => {
            alive = false;
        };
        // Only on mount: later changes come through reloadLock.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Turning the lock OFF releases it at once. Turning it ON does not lock the
    // current session (the user is setting it up right now).
    useEffect(() => {
        if (lock && !lockEnabled) {
            setLocked(false);
            setPin('');
            setMessage(null);
        }
    }, [lock, lockEnabled]);

    // While the lock is on, no screenshots and no app-switcher preview (Android
    // FLAG_SECURE). The preview is taken as the app goes to the background,
    // BEFORE the lock screen can render, so without this the last screen (a
    // note, say) stayed visible in the app switcher to whoever holds the phone,
    // and after a distress unlock an old preview could still show what was
    // wiped. Off again when the lock is turned off. Our own module
    // (modules/secure-window, README there says why not a package).
    useEffect(() => {
        if (lock) void setSecureWindow(lockEnabled);
    }, [lock, lockEnabled]);

    // A wipe whose file cleanup the app did not live to finish: finish it now.
    useEffect(() => {
        void runDistressCleanup(db);
    }, [db]);

    // After the remount the navigator starts at its first tab: go back to the
    // screen that was under the lock, still under the lock.
    useEffect(() => {
        const to = returnTo.current;
        returnTo.current = null;
        // Navigating to the screen already shown is a no-op.
        if (to) router.navigate(to as never);
    }, [generation, router]);

    // Count the wait down on screen (the phone's clock; the real check is the
    // one in submit, see currentWait).
    useEffect(() => {
        if (!waitUntil) return;
        const t = setInterval(() => {
            // Only a changed message re-renders (React skips an identical state).
            const n = now().getTime();
            // A clock set back after the wait started would stretch the
            // countdown past any real wait: let submit check again instead.
            if (n >= waitUntil || waitUntil - n > MAX_COOLDOWN_MS) {
                setWaitUntil(0);
                setMessage(null);
            } else {
                setMessage(waitMessage(waitUntil - n));
            }
        }, 1000);
        return () => clearInterval(t);
    }, [waitUntil]);

    /** The distress wipe, run by the distress PIN before the app opens. */
    const wipe = useCallback(async () => {
        try {
            const summary = await runDistressWipe(
                db,
                scopeFor(parseDistressMode(settingsRef.current.distress_wipe_scope)),
                { background: true }
            );
            if (typeof summary.reminders === 'string') {
                await updateSetting('reminders', summary.reminders).catch(() => {});
            }
        } catch (e) {
            console.warn('[unlock] cleanup failed:', e);
        }
        await clearDistressPin().catch(() => {});
        await reloadLock();
        // The choice is reset in the wipe transaction; keep the in-memory settings in step.
        await updateSetting('distress_wipe_scope', 'private').catch(() => {});
        returnTo.current = pathnameRef.current;
        setGeneration(g => g + 1);
        bumpDataVersion();
    }, [db, updateSetting, reloadLock]);

    // One check at a time: a double tap on OK (faster than the render that
    // shows "Unlocking…") must not count a wrong PIN twice or run a wipe twice.
    const submitting = useRef(false);
    // `typedPin` comes from the pad (the PIN as typed, ahead of any render).
    const submit = useCallback(async (typedPin?: string) => {
        const typed = typedPin ?? pin;
        if (submitting.current || busy || typed.length === 0) return;
        if (waitUntil && now().getTime() < waitUntil) return;
        submitting.current = true;
        setBusy(true);
        setMessage(null);
        const started = now().getTime();
        try {
            // The countdown on screen follows the phone's clock; this is the real check.
            const before = await currentWait();
            if (before.status.kind !== 'none') {
                showWait(before.status, before.failure);
                setPin('');
                return;
            }
            const result = await checkPin(typed);
            if (result === 'unreadable') {
                // Not a wrong PIN: nothing is counted, the lock screen says what is wrong.
                await reloadLock();
                setPin('');
                return;
            }
            if (result === 'wrong') {
                const failures = before.state.failures + 1;
                // A wait starts with this wrong PIN: time it with the internet from here.
                const { ms: trustedAt, failure } = cooldownMs(failures)
                    ? await trustedNow()
                    : { ms: null, failure: null };
                const next: FailureState = { failures, lastFailureAt: now().getTime(), trustedAt };
                await writeFailures(next);
                const status = waitStatus(next, now().getTime(), trustedAt);
                if (status.kind === 'none') setMessage('Wrong PIN. Try again.');
                else showWait(status, failure);
                setPin('');
                return;
            }
            await writeFailures(NO_FAILURES);
            if (result === 'distress') await wipe();
            // The same minimum "Unlocking…" for both PINs.
            const elapsed = now().getTime() - started;
            if (elapsed < MIN_UNLOCK_MS) await sleep(MIN_UNLOCK_MS - elapsed);
            setPin('');
            setLocked(false);
        } finally {
            submitting.current = false;
            setBusy(false);
        }
    }, [busy, pin, waitUntil, wipe, currentWait, showWait, trustedNow, reloadLock]);

    /** 'unreadable': read the lock again (Keystore errors are often passing). */
    const retryRead = useCallback(async () => {
        setBusy(true);
        try {
            const state = await readLock();
            setLock(state);
            if (state.method === 'off') setLocked(false);
        } finally {
            setBusy(false);
        }
    }, []);

    /** 'device': one system prompt from the lock screen. */
    const deviceUnlock = useCallback(async () => {
        if (authInFlight.current) return;
        authInFlight.current = true;
        setBusy(true);
        try {
            // No screen lock left on the phone: nothing could ever unlock it.
            if (!(await hasDeviceLock()) || (await promptDeviceAuth(APP_LOCK_COPY.confirmDevicePrompt))) {
                setLocked(false);
            }
        } finally {
            authInFlight.current = false;
            setBusy(false);
        }
    }, []);
    const deviceUnlockRef = useRef(deviceUnlock);
    deviceUnlockRef.current = deviceUnlock;

    const confirmDeviceAuth = useCallback(async (): Promise<'ok' | 'failed' | 'no_lock'> => {
        if (authInFlight.current) return 'failed';
        if (!(await hasDeviceLock())) return 'no_lock';
        authInFlight.current = true;
        backgroundedDuringAuth.current = false;
        let ok = false;
        try {
            ok = await promptDeviceAuth(APP_LOCK_COPY.confirmDevicePrompt);
            return ok ? 'ok' : 'failed';
        } finally {
            authInFlight.current = false;
            // Left the app with the prompt open (Home instead of a finger): the
            // background did not lock it then, so lock now, like any return.
            if (!ok && backgroundedDuringAuth.current && lockEnabledRef.current) {
                setLocked(true);
                setPin('');
            }
        }
    }, []);

    // AppState: lock on background; 'device' prompts by itself on return.
    useEffect(() => {
        const sub = AppState.addEventListener('change', (next: AppStateStatus) => {
            appStateRef.current = next;
            if (next === 'background' && authInFlight.current) backgroundedDuringAuth.current = true;
            const lockNow = () => {
                setLocked(true);
                setPin('');
                autoPromptPending.current = true;
            };
            if (
                shouldLockOnAppStateChange(next, {
                    lockEnabled: lockEnabledRef.current,
                    authInFlight: authInFlight.current,
                })
            ) {
                if (externalScreenOpen()) {
                    // Decided on return: within the grace nothing locks.
                    leftForOwnScreenAt.current = now().getTime();
                } else {
                    lockNow();
                }
            } else if (next === 'active' && leftForOwnScreenAt.current !== null) {
                const leftAt = leftForOwnScreenAt.current;
                leftForOwnScreenAt.current = null;
                if (!withinGrace(leftAt)) {
                    lockNow();
                    autoPromptPending.current = false;
                    if (methodRef.current === 'device') void deviceUnlock();
                }
            } else if (next === 'active' && autoPromptPending.current && !authInFlight.current) {
                autoPromptPending.current = false;
                if (methodRef.current === 'device') void deviceUnlock();
            }
        });
        return () => sub.remove();
    }, [deviceUnlock]);

    // Hardware back on the lock screen leaves the app instead of navigating the
    // hidden screens underneath it.
    useEffect(() => {
        if (!locked) return;
        const sub = BackHandler.addEventListener('hardwareBackPress', () => {
            BackHandler.exitApp();
            return true;
        });
        return () => sub.remove();
    }, [locked]);

    const waiting = waitUntil > 0;
    const value = useMemo(() => ({ lock, reloadLock, confirmDeviceAuth }), [lock, reloadLock, confirmDeviceAuth]);

    return (
        <AppLockContext.Provider value={value}>
            <View
                key={generation}
                style={styles.fill}
                pointerEvents={locked ? 'none' : 'auto'}
                importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
                accessibilityElementsHidden={locked}
            >
                {children}
            </View>
            {locked && lock === null ? (
                <View style={[styles.cover, { backgroundColor: colors.background }]} testID="app-lock-loading" />
            ) : null}
            {locked && lock !== null ? (
                <LockScreen
                    method={lock.unreadable ? 'unreadable' : method === 'device' ? 'device' : 'pin'}
                    onDeviceUnlock={deviceUnlock}
                    onRetry={retryRead}
                    note={waitUntil > 0 && timeFailure ? phoneClockNote(TIME_FAILURE_COPY[timeFailure]) : null}
                    pin={pin}
                    onPinChange={setPin}
                    onSubmit={submit}
                    busy={busy}
                    waiting={waiting}
                    message={message}
                />
            ) : null}
        </AppLockContext.Provider>
    );
}

const styles = StyleSheet.create({
    fill: { flex: 1 },
    cover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
});
