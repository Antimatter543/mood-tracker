/**
 * The app lock gate (context/AppLock.tsx): PIN on cold start and on every
 * return from the background, wrong-PIN waits, the distress PIN.
 *
 * The design rule under test: NOTHING on the lock screen may differ with or
 * without a distress PIN, before or after it is typed.
 *
 * Real: the gate, LockScreen, PinPad, lib/pinStore (in-memory SecureStore), lib/pinLock. Fake: AppState (a captured listener),
 * settings (a stateful stand-in), the wipe itself (its SQL is proven in
 * distressWipe*.integration.test.ts; here only WHEN and with WHAT it runs).
 */
import React, { useState } from 'react';
import { AppState, Text } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';

const store = SecureStore as unknown as { __reset: () => void };
const auth = LocalAuthentication as unknown as {
    __reset: () => void;
    __setLevel: (l: number) => void;
    __queueResult: (ok: boolean) => void;
    __holdNextPrompt: () => void;
    __releasePrompt: () => void;
    __calls: () => unknown[];
};

type S = {
    distress_wipe_scope: string;
    theme: string;
    theme_mode: string;
};
const mockUpdateSetting = jest.fn();
let mockSettingsState: S;
let mockSetSettings: (s: S) => void;
jest.mock('@/context/SettingsContext', () => ({
    useSettings: () => ({
        settings: mockSettingsState,
        updateSetting: async (key: keyof S, value: never) => {
            mockUpdateSetting(key, value);
            mockSettingsState = { ...mockSettingsState, [key]: value };
            mockSetSettings(mockSettingsState);
        },
    }),
}));

const mockRunDistressWipe = jest.fn(async (_db: unknown, _scope?: unknown, _opts?: unknown) => ({} as never));
const mockRunDistressCleanup = jest.fn(async (_db: unknown) => {});
jest.mock('@/databases/distressWipe', () => ({
    runDistressWipe: (db: unknown, scope: unknown, opts: unknown) => mockRunDistressWipe(db, scope, opts),
    runDistressCleanup: (db: unknown) => mockRunDistressCleanup(db),
}));

// The internet time (lib/trustedTime.ts): offline unless a test sets it.
let mockTrustedNow: number | null = null;
jest.mock('@/lib/trustedTime', () => ({
    ...jest.requireActual('@/lib/trustedTime'),
    fetchTrustedTime: async () =>
        mockTrustedNow === null ? { ok: false, reason: 'unreachable' } : { ok: true, ms: mockTrustedNow },
}));

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => ({ mock: 'db' }) }));

const mockSetSecureWindow = jest.fn(async (_secure: boolean) => {});
jest.mock('@/modules/secure-window', () => ({ setSecureWindow: (s: boolean) => mockSetSecureWindow(s) }));

const mockNavigate = jest.fn();
let mockPathname = '/timeline';
jest.mock('expo-router', () => ({
    usePathname: () => mockPathname,
    useRouter: () => ({ navigate: mockNavigate }),
}));

import { AppLockProvider } from '@/context/AppLock';
import { findNodes } from '@/testing/rntl';
import { FREE_ATTEMPTS, MIN_UNLOCK_MS } from '@/lib/pinLock';
import {
    checkPin,
    readFailures,
    disableLock,
    readLock,
    setAppPin,
    setDeviceLock,
    setDistressPin,
    writeFailures,
} from '@/lib/pinStore';
import { VERIFIED_TIME_FROM } from '@/lib/pinLock';
import { UNREADABLE_COPY } from '@/components/LockScreen';
import { freezeNow, unfreezeNow } from '@/testing/clock';

// Each unlock waits out the real minimum "Unlocking…" time (MIN_UNLOCK_MS).
jest.setTimeout(20_000);

let appStateListener: ((s: string) => void) | null = null;

beforeEach(async () => {
    store.__reset();
    auth.__reset();
    mockUpdateSetting.mockClear();
    mockRunDistressWipe.mockClear();
    mockRunDistressCleanup.mockClear();
    mockNavigate.mockClear();
    mockPathname = '/timeline';
    mockTrustedNow = null;
    appStateListener = null;
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, cb: (s: string) => void) => {
        appStateListener = cb;
        return { remove: () => {} };
    }) as never);
    await setAppPin('2468');
});
afterEach(() => {
    jest.restoreAllMocks();
    unfreezeNow();
});

const goBackground = () => act(async () => appStateListener?.('background'));
const goActive = () => act(async () => appStateListener?.('active'));

let mountCount = 0;
function Journal() {
    React.useEffect(() => {
        mountCount += 1;
    }, []);
    return <Text testID="journal">my journal</Text>;
}

function Harness({ initial, extra }: { initial: Partial<S>; extra?: React.ReactNode }) {
    const [s, setS] = useState<S>({
        distress_wipe_scope: 'private',
        theme: 'dark',
        theme_mode: 'dark',
        ...initial,
    });
    mockSettingsState = s;
    mockSetSettings = setS;
    return (
        <AppLockProvider>
            <Journal />
            {extra}
        </AppLockProvider>
    );
}

type View = Awaited<ReturnType<typeof render>>;
/**
 * Render, then let the gate's mount checks (the lock, a running wait) settle.
 * `app_lock` / `distress_wipe_enabled` set up the lock in SecureStore (the
 * PIN 2468 is there from beforeEach), the rest are settings.
 */
type GateSetup = Partial<S> & { app_lock?: 'off' | 'device' | 'pin'; distress_wipe_enabled?: boolean };
const renderGate = async ({ app_lock, distress_wipe_enabled: _d, ...initial }: GateSetup = {}) => {
    if (app_lock === 'off') await disableLock();
    if (app_lock === 'device') await setDeviceLock();
    const view = await render(<Harness initial={initial} />);
    await act(async () => {});
    return view;
};

const typePin = async (view: View, pin: string) => {
    for (const d of pin) await fireEvent.press(view.getByTestId(`pin-key-${d}`));
    await fireEvent.press(view.getByTestId('pin-key-ok'));
};
/** Wait out the minimum "Unlocking…" time inside act, then expect the app open. */
const unlocked = async (view: View) => {
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, MIN_UNLOCK_MS + 150));
    });
    await waitFor(() => expect(view.queryByTestId('app-lock-screen')).toBeNull());
};

describe('app lock gate (PIN)', () => {
    it('lock OFF: no lock screen, ever', async () => {
        const view = await renderGate({ app_lock: 'off' });
        expect(view.queryByTestId('app-lock-screen')).toBeNull();
        await goBackground();
        await goActive();
        expect(view.queryByTestId('app-lock-screen')).toBeNull();
    });

    it('cold start: locked from the first frame; the app PIN unlocks', async () => {
        const view = await renderGate();
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();
        await typePin(view, '2468');
        await unlocked(view);
        expect(mockRunDistressWipe).not.toHaveBeenCalled();
    });

    it('a wrong PIN stays locked and says so', async () => {
        const view = await renderGate();
        await typePin(view, '1111');
        await waitFor(() => expect(view.getByTestId('app-lock-message').props.children).toBe('Wrong PIN. Try again.'));
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();
        expect((await readFailures()).failures).toBe(1);
    });

    it(`after ${FREE_ATTEMPTS} wrong PINs it makes you wait, and the right PIN is not accepted meanwhile`, async () => {
        const view = await renderGate();
        for (let i = 0; i < FREE_ATTEMPTS; i++) await typePin(view, '1111');
        await waitFor(() => expect(view.getByTestId('app-lock-message').props.children).toMatch(/Try again in \d+ s/));
        await typePin(view, '2468');
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();
    });

    it('minimise -> reopen locks again, every time', async () => {
        const view = await renderGate();
        await typePin(view, '2468');
        await unlocked(view);
        for (let i = 0; i < 3; i++) {
            await goBackground();
            expect(view.getByTestId('app-lock-screen')).toBeTruthy();
            await goActive();
            expect(view.getByTestId('app-lock-screen')).toBeTruthy();
            await typePin(view, '2468');
            await unlocked(view);
        }
    });

    it('the app content stays mounted but hidden from touch and a11y while locked', async () => {
        const view = await renderGate();
        const hidden = findNodes(view.toJSON(), n =>
            n.props?.importantForAccessibility === 'no-hide-descendants' && n.props?.pointerEvents === 'none'
        );
        expect(hidden).toHaveLength(1);
        expect(findNodes(hidden[0], n => n.props?.testID === 'journal')).toHaveLength(1);
        expect(findNodes(hidden[0], n => n.props?.testID === 'app-lock-screen')).toHaveLength(0);
    });

    it('every start finishes a wipe cleanup the app did not live to finish', async () => {
        await renderGate({ app_lock: 'off' });
        expect(mockRunDistressCleanup).toHaveBeenCalledWith({ mock: 'db' });
    });

    it('a PIN that cannot be read keeps the app locked and the lock on', async () => {
        await SecureStore.setItemAsync('app_lock_v3', 'not json');
        const view = await renderGate();
        await act(async () => {});
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();
        // It says what is wrong instead of offering a pad that answers "Wrong PIN".
        expect(view.getByTestId('app-lock-unreadable').props.children).toBe(UNREADABLE_COPY);
        expect(view.queryByTestId('pin-key-1')).toBeNull();
        expect((await readFailures()).failures).toBe(0);
        // Try again once the storage reads again: the normal lock screen is back.
        store.__reset();
        await setAppPin('2468');
        await fireEvent.press(view.getByTestId('app-lock-retry'));
        await waitFor(() => expect(view.getByTestId('pin-key-1')).toBeTruthy());
        await typePin(view, '2468');
        await unlocked(view);
    });

    it('below the internet-only threshold, a failed internet time is said under the wait', async () => {
        const view = await renderGate();
        for (let i = 0; i < FREE_ATTEMPTS; i++) await typePin(view, '1111');
        await waitFor(() => expect(view.getByTestId('app-lock-note').props.children)
            .toMatch(/Timed by this phone's clock: Couldn't reach the time server/));
    });

    it('no lock record (e.g. the database restored on a new phone): the lock is off', async () => {
        store.__reset();
        const view = await renderGate();
        await waitFor(() => expect(view.queryByTestId('app-lock-screen')).toBeNull());
    });

    it('nothing of the journal shows before the lock is read', async () => {
        // The lock read hangs: the cover stays, the journal stays hidden.
        jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(() => new Promise(() => {}));
        const view = await render(<Harness initial={{}} />);
        await act(async () => {});
        expect(view.getByTestId('app-lock-loading')).toBeTruthy();
        const hidden = findNodes(view.toJSON(), n => n.props?.importantForAccessibility === 'no-hide-descendants');
        expect(findNodes(hidden[0], n => n.props?.testID === 'journal')).toHaveLength(1);
        expect(view.queryByTestId('app-lock-screen')).toBeNull();
    });

    describe('distress PIN', () => {
        beforeEach(async () => {
            await setDistressPin('9999');
        });

        it('the lock screen is IDENTICAL with and without a distress PIN', async () => {
            const withDistress = (await renderGate({ distress_wipe_enabled: true })).toJSON();
            store.__reset();
            await setAppPin('2468');
            const without = (await renderGate({ distress_wipe_enabled: false })).toJSON();
            expect(JSON.stringify(withDistress)).toBe(JSON.stringify(without));
        });

        it('unlocks like the app PIN, wipes first with the stored selection, then forgets itself', async () => {
            mountCount = 0;
            const view = await renderGate({ distress_wipe_enabled: true, distress_wipe_scope: 'everything' });
            await typePin(view, '9999');
            await unlocked(view);
            expect(mockRunDistressWipe).toHaveBeenCalledTimes(1);
            const [, scope, opts] = mockRunDistressWipe.mock.calls[0] as [unknown, Record<string, boolean>, { background: boolean }];
            expect(scope.entries).toBe(true);
            expect(scope.notes).toBe(true);
            // Only the fast SQL half is awaited; files and VACUUM run after the app opens.
            expect(opts.background).toBe(true);
            expect((await readLock()).distress).toBe(false);
            // the choice in Technical details is back to the default too
            expect(mockUpdateSetting).toHaveBeenCalledWith('distress_wipe_scope', 'private');
            expect(await checkPin('9999')).toBe('wrong'); // deleted
            expect(await checkPin('2468')).toBe('app'); // the app PIN still works
            expect(mountCount).toBe(2); // the subtree was remounted
            // ...and sent back to the screen that was under the lock, like the app PIN.
            expect(mockNavigate).toHaveBeenCalledWith('/timeline');
        });

        it('the app PIN neither remounts nor navigates', async () => {
            mountCount = 0;
            const view = await renderGate({ distress_wipe_enabled: true });
            await typePin(view, '2468');
            await unlocked(view);
            expect(mountCount).toBe(1);
            expect(mockNavigate).not.toHaveBeenCalled();
        });

        it('the app PIN with a distress PIN set wipes nothing', async () => {
            const view = await renderGate({ distress_wipe_enabled: true });
            await typePin(view, '2468');
            await unlocked(view);
            expect(mockRunDistressWipe).not.toHaveBeenCalled();
        });

        it('both PINs show "Unlocking…" for at least the same minimum time', async () => {
            for (const pin of ['2468', '9999']) {
                const view = await renderGate({ distress_wipe_enabled: true });
                const t0 = Date.now();
                await typePin(view, pin);
                await waitFor(() => expect(view.getByText('Unlocking…')).toBeTruthy());
                await unlocked(view);
                expect(Date.now() - t0).toBeGreaterThanOrEqual(MIN_UNLOCK_MS - 50);
                view.unmount();
                await setDistressPin('9999');
            }
        });

        it('wrong PINs never wipe', async () => {
            const view = await renderGate({ distress_wipe_enabled: true });
            for (let i = 0; i < FREE_ATTEMPTS; i++) await typePin(view, '1111');
            expect(mockRunDistressWipe).not.toHaveBeenCalled();
        });
    });
});

describe('screenshots and the app-switcher preview (FLAG_SECURE)', () => {
    beforeEach(() => mockSetSecureWindow.mockClear());

    it('blocked while a PIN is set, with or without a distress PIN', async () => {
        await renderGate({ distress_wipe_enabled: false });
        expect(mockSetSecureWindow).toHaveBeenCalledWith(true);
        mockSetSecureWindow.mockClear();
        await setDistressPin('9999');
        await renderGate({ distress_wipe_enabled: true });
        expect(mockSetSecureWindow).toHaveBeenCalledWith(true);
        expect(mockSetSecureWindow).not.toHaveBeenCalledWith(false);
    });

    it('allowed while the lock is off', async () => {
        await renderGate({ app_lock: 'off' });
        expect(mockSetSecureWindow).toHaveBeenCalledWith(false);
        expect(mockSetSecureWindow).not.toHaveBeenCalledWith(true);
    });
});

describe('no way past the PIN', () => {
    it('the lock screen offers nothing but the number pad (no "forgot PIN" bypass)', async () => {
        const view = await renderGate();
        const pressables = findNodes(view.toJSON(), n => typeof n.props?.testID === 'string' && n.props?.accessibilityRole === 'button')
            .map(n => n.props!.testID as string);
        expect(pressables.every(id => id.startsWith('pin-key-'))).toBe(true);
    });
});

describe('app lock gate (phone unlock)', () => {
    it('cold start: locked, the system prompt opens by itself and unlocks', async () => {
        auth.__holdNextPrompt();
        const view = await renderGate({ app_lock: 'device' });
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();
        expect(view.queryByTestId('pin-key-1')).toBeNull();
        expect(auth.__calls()).toHaveLength(1);
        await act(async () => auth.__releasePrompt());
        await waitFor(() => expect(view.queryByTestId('app-lock-screen')).toBeNull());
    });

    it('a cancelled prompt stays locked; the Unlock button prompts again', async () => {
        auth.__queueResult(false);
        const view = await renderGate({ app_lock: 'device' });
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();
        await fireEvent.press(view.getByTestId('app-lock-unlock'));
        await waitFor(() => expect(view.queryByTestId('app-lock-screen')).toBeNull());
        expect(auth.__calls()).toHaveLength(2);
    });

    it('locks on background and prompts by itself on return', async () => {
        const view = await renderGate({ app_lock: 'device' });
        await waitFor(() => expect(view.queryByTestId('app-lock-screen')).toBeNull());
        auth.__queueResult(false);
        await goBackground();
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();
        await goActive();
        expect(auth.__calls()).toHaveLength(2);
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();
    });

    it("the phone's PIN screen sending the app to the background does not lock it again", async () => {
        auth.__holdNextPrompt();
        const view = await renderGate({ app_lock: 'device' });
        await goBackground(); // the system credential activity on top
        await goActive();
        expect(auth.__calls()).toHaveLength(1); // no second prompt stacked on the first
        await act(async () => auth.__releasePrompt());
        await waitFor(() => expect(view.queryByTestId('app-lock-screen')).toBeNull());
    });

    it('a phone without any screen lock left opens rather than locking the user out', async () => {
        auth.__setLevel(0);
        const view = await renderGate({ app_lock: 'device' });
        await waitFor(() => expect(view.queryByTestId('app-lock-screen')).toBeNull());
        expect(auth.__calls()).toHaveLength(0);
    });

    it('never runs the distress wipe and needs no stored PIN', async () => {
        store.__reset();
        const view = await renderGate({ app_lock: 'device', distress_wipe_enabled: true });
        await waitFor(() => expect(view.queryByTestId('app-lock-screen')).toBeNull());
        expect(mockRunDistressWipe).not.toHaveBeenCalled();
    });

    it('leaving the app with the Settings prompt open locks it once that prompt is cancelled', async () => {
        let confirm: (() => Promise<string>) | null = null;
        const { useAppLock } = jest.requireActual('@/context/AppLock');
        function Grab() {
            confirm = useAppLock().confirmDeviceAuth;
            return null;
        }
        const view = await render(
            <Harness initial={{}} extra={<Grab />} />
        );
        await act(async () => {});
        await typePin(view, '2468');
        await unlocked(view);
        auth.__holdNextPrompt();
        auth.__queueResult(false);
        let result: Promise<string> | null = null;
        await act(async () => {
            result = confirm!();
        });
        await goBackground(); // Home instead of a finger: not locked yet, a prompt is open
        expect(view.queryByTestId('app-lock-screen')).toBeNull();
        await act(async () => auth.__releasePrompt());
        await act(async () => {
            expect(await result).toBe('failed');
        });
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();
    });

    it('screenshots are blocked with the phone unlock too', async () => {
        mockSetSecureWindow.mockClear();
        await renderGate({ app_lock: 'device' });
        expect(mockSetSecureWindow).toHaveBeenCalledWith(true);
    });
});

describe('the wait after wrong PINs is timed by the internet, not the phone clock (lib/pinLock.ts)', () => {
    const T0 = new Date('2026-11-03T10:00:00Z');
    const NET = 1_900_000_000_000;
    /** The phone clock moves; the on-screen countdown notices on its next 1 s tick. */
    const clockTo = async (ms: number) => {
        freezeNow(new Date(ms));
        await act(async () => {
            await new Promise(r => setTimeout(r, 1100));
        });
    };

    it('setting the phone clock forward does not end a wait timed by the internet', async () => {
        freezeNow(T0);
        mockTrustedNow = NET;
        const view = await renderGate();
        for (let i = 0; i < FREE_ATTEMPTS; i++) await typePin(view, '1111');
        await waitFor(() => expect(view.getByTestId('app-lock-message').props.children).toMatch(/Try again in 30 s/));
        expect((await readFailures()).trustedAt).toBe(NET);

        await clockTo(T0.getTime() + 24 * 3600_000); // a day later, by the phone
        await typePin(view, '2468');
        await waitFor(() => expect(view.getByTestId('app-lock-message').props.children).toMatch(/Try again in 30 s/));
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();

        mockTrustedNow = NET + 31_000; // the wait is really over
        await clockTo(T0.getTime() + 48 * 3600_000);
        await typePin(view, '2468');
        await unlocked(view);
    });

    it(`from ${VERIFIED_TIME_FROM} wrong PINs on, offline means no way in, whatever the clock says`, async () => {
        freezeNow(T0);
        await writeFailures({ failures: VERIFIED_TIME_FROM, lastFailureAt: T0.getTime() - 7 * 24 * 3600_000, trustedAt: null });
        const view = await renderGate();
        await waitFor(() => expect(view.getByTestId('app-lock-message').props.children).toMatch(/needs the time from the internet.*Couldn't reach the time server/));
        await typePin(view, '2468');
        await waitFor(() => expect(view.getByTestId('app-lock-message').props.children).toMatch(/needs the time from the internet.*Couldn't reach the time server/));
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();

        // Online again: the wait starts at the first internet time seen.
        mockTrustedNow = NET;
        await typePin(view, '2468');
        await waitFor(() => expect(view.getByTestId('app-lock-message').props.children).toMatch(/Try again in 15 min/));
        mockTrustedNow = NET + 15 * 60_000 + 1000;
        await clockTo(T0.getTime() + 16 * 60_000);
        await typePin(view, '2468');
        await unlocked(view);
    });

    it('below the threshold, offline, the phone clock times the wait', async () => {
        freezeNow(T0);
        const view = await renderGate();
        for (let i = 0; i < FREE_ATTEMPTS; i++) await typePin(view, '1111');
        await waitFor(() => expect(view.getByTestId('app-lock-message').props.children).toMatch(/Try again in 30 s/));
        await clockTo(T0.getTime() + 31_000);
        await typePin(view, '2468');
        await unlocked(view);
    });

    it('a clock set back does not freeze the pad for days: the real check decides', async () => {
        freezeNow(T0);
        mockTrustedNow = NET;
        const view = await renderGate();
        for (let i = 0; i < FREE_ATTEMPTS; i++) await typePin(view, '1111');
        await waitFor(() => expect(view.getByTestId('app-lock-message').props.children).toMatch(/Try again in 30 s/));
        await clockTo(T0.getTime() - 24 * 3600_000);
        mockTrustedNow = NET + 31_000;
        await typePin(view, '2468');
        await unlocked(view);
    });

    it('no internet request at all while no wait is due', async () => {
        const spy = jest.fn(async () => ({ ok: false, reason: 'unreachable' }));
        jest.requireMock('@/lib/trustedTime').fetchTrustedTime = spy;
        const view = await renderGate();
        await typePin(view, '1111');
        await typePin(view, '2468');
        await unlocked(view);
        expect(spy).not.toHaveBeenCalled();
    });
});

describe('the 30 s grace for screens SoulSync opens itself (lib/externalScreen.ts)', () => {
    const T0 = new Date('2026-11-03T10:00:00Z');
    /** Open an own screen (share sheet, photo picker) that stays open until `close()`. */
    const openOwnScreen = () => {
        let close: () => void = () => {};
        const { withExternalScreen } = jest.requireActual('@/lib/externalScreen');
        const done = withExternalScreen(() => new Promise<void>(r => (close = r)));
        return { close: async () => { close(); await done; } };
    };

    it('back within 30 s from the share sheet or photo picker: still open', async () => {
        freezeNow(T0);
        const view = await renderGate();
        await typePin(view, '2468');
        await unlocked(view);
        const screen = openOwnScreen();
        await goBackground();
        freezeNow(new Date(T0.getTime() + 25_000));
        await goActive();
        await act(async () => screen.close());
        expect(view.queryByTestId('app-lock-screen')).toBeNull();
    });

    it('back after more than 30 s: locked, like any return', async () => {
        freezeNow(T0);
        const view = await renderGate();
        await typePin(view, '2468');
        await unlocked(view);
        const screen = openOwnScreen();
        await goBackground();
        freezeNow(new Date(T0.getTime() + 31_000));
        await goActive();
        await act(async () => screen.close());
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();
    });

    it('leaving for anything else locks at once', async () => {
        freezeNow(T0);
        const view = await renderGate();
        await typePin(view, '2468');
        await unlocked(view);
        await goBackground();
        expect(view.getByTestId('app-lock-screen')).toBeTruthy();
    });

    it('a clock set back while away gives no grace', () => {
        const { withinGrace, EXTERNAL_SCREEN_GRACE_MS } = jest.requireActual('@/lib/externalScreen');
        expect(withinGrace(1_000_000, 1_000_000 + EXTERNAL_SCREEN_GRACE_MS)).toBe(true);
        expect(withinGrace(1_000_000, 1_000_000 + EXTERNAL_SCREEN_GRACE_MS + 1)).toBe(false);
        expect(withinGrace(1_000_000, 999_000)).toBe(false);
    });
});
