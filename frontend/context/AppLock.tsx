import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, AppStateStatus, BackHandler, StyleSheet, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { setSecureWindow } from '@/modules/secure-window';
import { usePathname, useRouter } from 'expo-router';

import { useSettings } from '@/context/SettingsContext';
import { bumpDataVersion } from '@/context/dataRefreshStore';
import { LockScreen } from '@/components/LockScreen';
import { MIN_UNLOCK_MS, remainingWaitMs, shouldLockOnAppStateChange, waitMessage } from '@/lib/pinLock';
import {
    checkPin,
    clearDistressPin,
    appPinState,
    readFailures,
    writeFailures,
} from '@/lib/pinStore';
import { runDistressCleanup, runDistressWipe } from '@/databases/distressWipe';
import { parseDistressMode, scopeFor } from '@/lib/distressScope';
import { parseAppLockMethod, APP_LOCK_COPY } from '@/lib/appLock';
import { hasDeviceLock, promptDeviceAuth } from '@/lib/deviceAuth';
import { now } from '@/lib/clock';

/**
 * The app lock gate: on every cold start and every return from the background
 * (opt-in, Settings > App lock), either the phone's own unlock ('device') or
 * SoulSync's PIN ('pin', lib/appLock.ts).
 *
 * Placement: app/(tabs)/_layout.tsx, INSIDE SQLite/Settings (it reads both) and
 * AROUND the OverlayProvider, so the lock screen paints above every overlay
 * (an entry form left open included) and the overlays reset with the subtree.
 * The app content stays MOUNTED under the lock screen, hidden from touch and
 * from accessibility services while locked.
 *
 * 'device': the system prompt opens by itself when the lock screen appears,
 * and again from its Unlock button. While a prompt is open (the phone's PIN
 * screen is a separate activity, so SoulSync briefly goes to the background)
 * the app does not lock itself again. A phone without any screen lock cannot
 * prompt: then the lock opens rather than lock the user out for good.
 *
 * 'pin' and the distress PIN (the whole design rule): it must be impossible to tell from
 * the lock screen whether one is set or was just used. So both PINs go through
 * ONE path: the same "Unlocking…" for at least MIN_UNLOCK_MS, the same opening
 * on the same screen. Inside that window the distress PIN runs only the FAST
 * half of the wipe (one SQL transaction + the backup key), remounts the app
 * under the lock screen (no screen or open form keeps wiped data in memory),
 * returns to the screen that was open, deletes itself and turns the option
 * off. The slow, invisible half (photo files, caches, VACUUM) runs after the
 * app is open, and finishes on the next start if the app is killed first.
 * Wrong PINs are counted and delayed the same way whatever is set.
 *
 * There is no "forgot PIN" way in: any recovery path would also be a way past
 * the distress PIN. A forgotten PIN means clearing the app data and restoring
 * a backup, and the PIN setup says so.
 */

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type AppLockContextValue = {
    /**
     * One system prompt outside the lock screen (Settings: confirm the phone's
     * unlock works before switching to it). The app does not lock itself while
     * it is open. Resolves 'no_lock' when the phone has no screen lock.
     */
    confirmDeviceAuth: () => Promise<'ok' | 'failed' | 'no_lock'>;
};

const AppLockContext = createContext<AppLockContextValue>({
    confirmDeviceAuth: async () => 'failed',
});

export function useAppLock(): AppLockContextValue {
    return useContext(AppLockContext);
}

export function AppLockProvider({ children }: { children: React.ReactNode }) {
    const db = useSQLiteContext();
    const { settings, updateSetting } = useSettings();
    const method = parseAppLockMethod(settings.app_lock);
    const lockEnabled = method !== 'off';

    const [locked, setLocked] = useState<boolean>(lockEnabled);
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
    // Prompt by itself on the next 'active' (cold start, return from background).
    const autoPromptPending = useRef(lockEnabled);
    const appStateRef = useRef<AppStateStatus>(AppState.currentState);

    // Turning the lock OFF releases it at once. Turning it ON does not lock the
    // current session (the user is setting it up right now).
    useEffect(() => {
        if (!lockEnabled) {
            setLocked(false);
            setPin('');
            setMessage(null);
        }
    }, [lockEnabled]);

    // A PIN lock without a stored PIN (Android's device backup can bring the
    // database to a new phone, the Keystore never travels) would be
    // unpassable: open and turn it off. Only when the PIN is really MISSING:
    // a PIN that cannot be read right now keeps the app locked.
    useEffect(() => {
        if (method !== 'pin') return;
        appPinState().then(state => {
            if (state === 'missing') {
                setLocked(false);
                updateSetting('app_lock', 'off').catch(() => {});
                updateSetting('distress_wipe_enabled', false).catch(() => {});
            }
        });
    }, [method, updateSetting]);

    // While the lock is on, no screenshots and no app-switcher preview (Android
    // FLAG_SECURE). The preview is taken as the app goes to the background,
    // BEFORE the lock screen can render, so without this the last screen (a
    // note, say) stayed visible in the app switcher to whoever holds the phone,
    // and after a distress unlock an old preview could still show what was
    // wiped. Off again when the lock is turned off. Our own module
    // (modules/secure-window, README there says why not a package).
    useEffect(() => {
        void setSecureWindow(lockEnabled);
    }, [lockEnabled]);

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

    // Restore a running wait after a restart (wrong PINs are persisted).
    useEffect(() => {
        readFailures().then(state => {
            const left = remainingWaitMs(state, now().getTime());
            if (left > 0) {
                setWaitUntil(now().getTime() + left);
                setMessage(waitMessage(left));
            }
        });
    }, []);

    // Count the wait down on screen.
    useEffect(() => {
        if (!waitUntil) return;
        const t = setInterval(() => {
            // Only a changed message re-renders (React skips an identical state).
            const n = now().getTime();
            if (n >= waitUntil) {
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
        await updateSetting('distress_wipe_enabled', false).catch(() => {});
        // The selection is reset in the wipe transaction; keep the in-memory settings in step.
        await updateSetting('distress_wipe_scope', 'private').catch(() => {});
        returnTo.current = pathnameRef.current;
        setGeneration(g => g + 1);
        bumpDataVersion();
    }, [db, updateSetting]);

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
            const result = await checkPin(typed);
            if (result === 'wrong') {
                const prev = await readFailures();
                const next = { failures: prev.failures + 1, lastFailureAt: now().getTime() };
                await writeFailures(next);
                const left = remainingWaitMs(next, now().getTime());
                if (left > 0) {
                    setWaitUntil(now().getTime() + left);
                    setMessage(waitMessage(left));
                } else {
                    setMessage('Wrong PIN. Try again.');
                }
                setPin('');
                return;
            }
            await writeFailures({ failures: 0, lastFailureAt: 0 });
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
    }, [busy, pin, waitUntil, wipe]);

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
            if (
                shouldLockOnAppStateChange(next, {
                    lockEnabled: lockEnabledRef.current,
                    authInFlight: authInFlight.current,
                })
            ) {
                setLocked(true);
                setPin('');
                autoPromptPending.current = true;
            } else if (next === 'active' && autoPromptPending.current && !authInFlight.current) {
                autoPromptPending.current = false;
                if (methodRef.current === 'device') void deviceUnlock();
            }
        });
        return () => sub.remove();
    }, [deviceUnlock]);

    // Cold start: the app is already active when this mounts locked.
    useEffect(() => {
        if (autoPromptPending.current && appStateRef.current === 'active') {
            autoPromptPending.current = false;
            if (methodRef.current === 'device') void deviceUnlock();
        }
        // Only on mount: later locks are prompted by the AppState listener.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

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
    const value = useMemo(() => ({ confirmDeviceAuth }), [confirmDeviceAuth]);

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
            {locked ? (
                <LockScreen
                    method={method === 'device' ? 'device' : 'pin'}
                    onDeviceUnlock={deviceUnlock}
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
});
