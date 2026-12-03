/**
 * Settings > App lock (components/AppLockSection.tsx): Off, the phone's own
 * unlock, or SoulSync's PIN (typed twice). Only the PIN offers the distress
 * PIN, a second PIN behind a short confirmation; what it erases is one choice
 * behind Technical details.
 *
 * Real: the card, PinSetupDialog, PinPad, lib/pinStore (in-memory SecureStore). Fake: the settings store.
 * RNTL v14: render / fireEvent are awaited (tasks/lessons.md 2026-08-29).
 */
import React, { useState } from 'react';
import { Alert, StyleSheet } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { APP_LOCK_COPY } from '@/lib/appLock';
import { LockState, checkPin, readLock, setAppPin, setDeviceLock } from '@/lib/pinStore';
import { findNodes } from '@/testing/rntl';

const store = SecureStore as unknown as { __reset: () => void };

type S = { distress_wipe_scope: string; backup_made_at: string; theme: string; theme_mode: string };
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

let mockDeviceAuth: 'ok' | 'failed' | 'no_lock' = 'ok';
const mockConfirmDeviceAuth = jest.fn(async () => mockDeviceAuth);
// The gate's context, backed by the real pin store (the lock's single source).
let mockLockState: unknown = null;
let mockReloadLock: () => Promise<void> = async () => {};
jest.mock('@/context/AppLock', () => ({
    useAppLock: () => ({ lock: mockLockState, reloadLock: () => mockReloadLock(), confirmDeviceAuth: mockConfirmDeviceAuth }),
}));

import { AppLockSection } from '@/components/AppLockSection';
import { OverlayProvider } from '@/context/OverlayHost';

type View = Awaited<ReturnType<typeof render>>;

/** Type a PIN on the pad and press the arrow. */
const typePin = async (view: View, pin: string) => {
    for (const d of pin) await fireEvent.press(view.getByTestId(`pin-key-${d}`));
    await fireEvent.press(view.getByTestId('pin-key-ok'));
};
/** Choose a PIN in the setup dialog (typed twice). */
const choosePin = async (view: View, pin: string) => {
    await waitFor(() => expect(view.getByTestId('pin-setup')).toBeTruthy());
    await typePin(view, pin);
    await waitFor(() => expect(view.getByTestId('pin-setup-title').props.children).toMatch(/again/));
    await typePin(view, pin);
    await waitFor(() => expect(view.queryByTestId('pin-setup')).toBeNull());
};
const openDetails = async (view: View) => {
    await fireEvent.press(view.getByTestId('distress-details-toggle'));
    await waitFor(() => expect(view.getByTestId('distress-details')).toBeTruthy());
};

function Harness({ initial }: { initial: Partial<S> }) {
    const [s, setS] = useState<S>({
        distress_wipe_scope: 'private',
        // A backup was made here (the SoulSync PIN needs one; see its own tests).
        backup_made_at: '2026-11-01T09:00:00.000Z',
        theme: 'dark',
        theme_mode: 'dark',
        ...initial,
    });
    mockSettingsState = s;
    mockSetSettings = setS;
    const [lock, setLock] = useState<LockState | null>(null);
    mockLockState = lock;
    mockReloadLock = async () => setLock(await readLock());
    React.useEffect(() => {
        void mockReloadLock();
    }, []);
    return (
        <OverlayProvider>
            <AppLockSection />
        </OverlayProvider>
    );
}

/** Set up the lock in the store (default PIN 2468, distress 9999 unless the test set its own), render, let it read. */
const renderCard = async ({ app_lock, distress_wipe_enabled: _d, ...initial }: Partial<S> & { app_lock?: string; distress_wipe_enabled?: boolean } = {}) => {
    if (app_lock === 'device') await setDeviceLock();
    if (app_lock === 'pin' && (await readLock()).method !== 'pin') await setAppPin('2468');
    if (_d && !(await readLock()).distress) await jest.requireActual('@/lib/pinStore').setDistressPin('9999');
    const view = await render(<Harness initial={initial} />);
    await act(async () => {});
    return view;
};
const lockNow = () => readLock();

type AlertButton = { text: string; onPress?: () => void };
let alertSpy: jest.SpyInstance;
/** The button the NEXT Alert presses as soon as it opens. */
let alertAnswer: string | null = null;

beforeEach(() => {
    store.__reset();
    mockUpdateSetting.mockClear();
    mockConfirmDeviceAuth.mockClear();
    mockDeviceAuth = 'ok';
    alertAnswer = null;
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(((_t: string, _m: string, buttons?: AlertButton[]) => {
        if (alertAnswer) buttons?.find(b => b.text === alertAnswer)?.onPress?.();
    }) as never);
});
afterEach(() => jest.restoreAllMocks());

describe('AppLockSection', () => {
    const selected = (view: View, m: string) =>
        view.getByTestId(`app-lock-method-${m}`).props.accessibilityState.selected;

    it('defaults: Off selected, no PIN links, no distress option', async () => {
        const view = await renderCard({});
        expect(view.getByText(APP_LOCK_COPY.title)).toBeTruthy();
        expect(selected(view, 'off')).toBe(true);
        expect(view.queryByTestId('app-lock-change-pin')).toBeNull();
        expect(view.queryByTestId('distress-wipe-switch')).toBeNull();
    });

    it('the choice says the SoulSync PIN comes with an optional distress PIN', async () => {
        const view = await renderCard({});
        expect(view.getByText(APP_LOCK_COPY.methods.pin.detail)).toBeTruthy();
        expect(APP_LOCK_COPY.methods.pin.detail).toMatch(/optional distress PIN/);
    });

    it('without a backup on this phone the SoulSync PIN cannot be chosen, and the card says why', async () => {
        const view = await renderCard({ backup_made_at: '' });
        expect(view.getByTestId('app-lock-backup-first').props.children).toBe(APP_LOCK_COPY.backupFirst);
        await fireEvent.press(view.getByTestId('app-lock-method-pin'));
        expect(alertSpy).toHaveBeenCalledWith(APP_LOCK_COPY.backupFirstTitle, APP_LOCK_COPY.backupFirstMessage);
        expect(view.queryByTestId('pin-setup')).toBeNull();
        expect((await lockNow()).method).toBe('off');
        // Phone unlock needs no backup: the phone's own unlock has its own recovery.
        await fireEvent.press(view.getByTestId('app-lock-method-device'));
        await waitFor(async () => expect((await lockNow()).method).toBe('device'));
    });

    it('SoulSync PIN asks for a PIN twice, stores it, and only then turns on', async () => {
        const view = await renderCard({});
        await fireEvent.press(view.getByTestId('app-lock-method-pin'));
        expect(mockUpdateSetting).not.toHaveBeenCalled();
        await choosePin(view, '2468');
        await waitFor(async () => expect((await lockNow()).method).toBe('pin'));
        await waitFor(() => expect(selected(view, 'pin')).toBe(true));
        expect(await checkPin('2468')).toBe('app');
        expect(view.getByTestId('distress-wipe-switch')).toBeTruthy();
    });

    it('a mismatched confirmation starts over and turns nothing on', async () => {
        const view = await renderCard({});
        await fireEvent.press(view.getByTestId('app-lock-method-pin'));
        await waitFor(() => expect(view.getByTestId('pin-setup')).toBeTruthy());
        await typePin(view, '2468');
        await typePin(view, '1357');
        await waitFor(() => expect(view.getByTestId('pin-setup-error').props.children).toMatch(/don't match/));
        expect(mockUpdateSetting).not.toHaveBeenCalled();
    });

    it('cancelling the PIN setup keeps the previous choice', async () => {
        const view = await renderCard({});
        await fireEvent.press(view.getByTestId('app-lock-method-pin'));
        await waitFor(() => expect(view.getByTestId('pin-setup')).toBeTruthy());
        await fireEvent.press(view.getByTestId('pin-setup-close'));
        await waitFor(() => expect(view.queryByTestId('pin-setup')).toBeNull());
        expect(selected(view, 'off')).toBe(true);
    });

    it('setting the PIN says a forgotten PIN cannot be reset', async () => {
        const view = await renderCard({});
        await fireEvent.press(view.getByTestId('app-lock-method-pin'));
        await waitFor(() => expect(view.getByTestId('pin-setup')).toBeTruthy());
        expect(view.getByTestId('pin-setup-note').props.children).toMatch(/can't be reset/);
    });

    it('Phone unlock turns on only after a successful system prompt, and shows no distress option', async () => {
        const view = await renderCard({});
        await fireEvent.press(view.getByTestId('app-lock-method-device'));
        await waitFor(async () => expect((await lockNow()).method).toBe('device'));
        await waitFor(() => expect(selected(view, 'device')).toBe(true));
        expect(mockConfirmDeviceAuth).toHaveBeenCalledTimes(1);
        expect(selected(view, 'device')).toBe(true);
        expect(view.queryByTestId('distress-wipe-switch')).toBeNull();
        expect(view.queryByTestId('distress-details-toggle')).toBeNull();
        expect(view.queryByTestId('app-lock-change-pin')).toBeNull();
    });

    it('a cancelled system prompt keeps the previous choice', async () => {
        mockDeviceAuth = 'failed';
        const view = await renderCard({});
        await fireEvent.press(view.getByTestId('app-lock-method-device'));
        await waitFor(() => expect(mockConfirmDeviceAuth).toHaveBeenCalled());
        expect(mockUpdateSetting).not.toHaveBeenCalled();
        expect(selected(view, 'off')).toBe(true);
    });

    it('a phone without a screen lock says so and keeps the previous choice', async () => {
        mockDeviceAuth = 'no_lock';
        const view = await renderCard({});
        await fireEvent.press(view.getByTestId('app-lock-method-device'));
        await waitFor(() => expect(alertSpy).toHaveBeenCalledWith(APP_LOCK_COPY.noDeviceLockTitle, APP_LOCK_COPY.noDeviceLock));
        expect(mockUpdateSetting).not.toHaveBeenCalled();
    });

    it('switching from the PIN to Phone unlock forgets both PINs and the distress PIN', async () => {
        await setAppPin('2468');
        const { setDistressPin } = jest.requireActual('@/lib/pinStore');
        await setDistressPin('9999');
        const view = await renderCard({ app_lock: 'pin', distress_wipe_enabled: true });
        await fireEvent.press(view.getByTestId('app-lock-method-device'));
        await waitFor(async () => expect((await lockNow()).method).toBe('device'));
        await waitFor(() => expect(selected(view, 'device')).toBe(true));
        expect((await lockNow()).distress).toBe(false);
        expect(await checkPin('2468')).toBe('wrong');
        expect(await checkPin('9999')).toBe('wrong');
    });

    it('switching from Phone unlock to the PIN needs a new PIN first', async () => {
        const view = await renderCard({ app_lock: 'device' });
        await fireEvent.press(view.getByTestId('app-lock-method-pin'));
        await choosePin(view, '2468');
        await waitFor(async () => expect((await lockNow()).method).toBe('pin'));
        await waitFor(() => expect(selected(view, 'pin')).toBe(true));
        expect(await checkPin('2468')).toBe('app');
    });

    it('Off forgets both PINs and turns distress off', async () => {
        await setAppPin('2468');
        const view = await renderCard({ app_lock: 'pin', distress_wipe_enabled: true });
        await fireEvent.press(view.getByTestId('app-lock-method-off'));
        await waitFor(async () => expect((await lockNow()).method).toBe('off'));
        expect((await lockNow()).distress).toBe(false);
        expect(await checkPin('2468')).toBe('wrong');
    });

    it('distress PIN: short confirmation, then a second PIN that must differ from the PIN', async () => {
        await setAppPin('2468');
        alertAnswer = 'Choose PIN';
        const view = await renderCard({ app_lock: 'pin' });
        await fireEvent(view.getByTestId('distress-wipe-switch'), 'valueChange', true);
        await waitFor(() => expect(alertSpy).toHaveBeenCalled());
        const [title, message] = alertSpy.mock.calls.at(-1)!;
        expect(title).toBe(APP_LOCK_COPY.distressWarningTitle);
        expect(message).toBe(APP_LOCK_COPY.distressWarning);

        await waitFor(() => expect(view.getByTestId('pin-setup')).toBeTruthy());
        await typePin(view, '2468'); // the app PIN: refused
        await waitFor(() => expect(view.getByTestId('pin-setup-error').props.children).toMatch(/different/));
        await choosePin(view, '9999');
        await waitFor(async () => expect((await lockNow()).distress).toBe(true));
        expect(await checkPin('9999')).toBe('distress');
        expect(await checkPin('2468')).toBe('app');
    });

    it('Cancel on the confirmation sets no distress PIN', async () => {
        await setAppPin('2468');
        alertAnswer = 'Cancel';
        const view = await renderCard({ app_lock: 'pin' });
        await fireEvent(view.getByTestId('distress-wipe-switch'), 'valueChange', true);
        await waitFor(() => expect(alertSpy).toHaveBeenCalled());
        expect(view.queryByTestId('pin-setup')).toBeNull();
        expect(mockUpdateSetting).not.toHaveBeenCalled();
    });

    it('switching the distress PIN off forgets it', async () => {
        await setAppPin('2468');
        const { setDistressPin } = jest.requireActual('@/lib/pinStore');
        await setDistressPin('9999');
        const view = await renderCard({ app_lock: 'pin', distress_wipe_enabled: true });
        await fireEvent(view.getByTestId('distress-wipe-switch'), 'valueChange', false);
        await waitFor(async () => expect((await lockNow()).distress).toBe(false));
        expect(await checkPin('9999')).toBe('wrong');
    });

    it('Change PIN replaces the PIN', async () => {
        await setAppPin('2468');
        const view = await renderCard({ app_lock: 'pin' });
        await fireEvent.press(view.getByTestId('app-lock-change-pin'));
        await choosePin(view, '1357');
        await waitFor(async () => expect(await checkPin('1357')).toBe('app'));
        expect(await checkPin('2468')).toBe('wrong');
    });

    it('each PIN has its own change link, under its own row', async () => {
        await setAppPin('2468');
        const { setDistressPin } = jest.requireActual('@/lib/pinStore');
        await setDistressPin('9999');
        const view = await renderCard({ app_lock: 'pin', distress_wipe_enabled: true });
        const ids = findNodes(view.toJSON(), n => typeof n.props?.testID === 'string').map(n => n.props!.testID as string);
        const at = (id: string) => ids.indexOf(id);
        expect(at('app-lock-method-pin')).toBeLessThan(at('app-lock-change-pin'));
        expect(at('app-lock-change-pin')).toBeLessThan(at('distress-wipe-switch'));
        expect(at('distress-wipe-switch')).toBeLessThan(at('distress-change-pin'));
    });

    it('without a distress PIN there is nothing to change but the PIN', async () => {
        await setAppPin('2468');
        const view = await renderCard({ app_lock: 'pin' });
        expect(view.getByTestId('app-lock-change-pin')).toBeTruthy();
        expect(view.queryByTestId('distress-change-pin')).toBeNull();
    });

    it('Change distress PIN replaces only the distress PIN and must differ from the PIN', async () => {
        await setAppPin('2468');
        const { setDistressPin } = jest.requireActual('@/lib/pinStore');
        await setDistressPin('9999');
        const view = await renderCard({ app_lock: 'pin', distress_wipe_enabled: true });
        await fireEvent.press(view.getByTestId('distress-change-pin'));
        await waitFor(() => expect(view.getByTestId('pin-setup')).toBeTruthy());
        await typePin(view, '2468'); // the app PIN: refused
        await waitFor(() => expect(view.getByTestId('pin-setup-error').props.children).toMatch(/different from your app PIN/));
        await choosePin(view, '7777');
        await waitFor(async () => expect(await checkPin('7777')).toBe('distress'));
        expect(await checkPin('9999')).toBe('wrong');
        expect(await checkPin('2468')).toBe('app');
        // no confirmation, no setting change: the distress PIN just moved
        expect(alertSpy).not.toHaveBeenCalled();
        expect(mockUpdateSetting).not.toHaveBeenCalled();
    });

    it('Change PIN refuses the distress PIN', async () => {
        await setAppPin('2468');
        const { setDistressPin } = jest.requireActual('@/lib/pinStore');
        await setDistressPin('9999');
        const view = await renderCard({ app_lock: 'pin', distress_wipe_enabled: true });
        await fireEvent.press(view.getByTestId('app-lock-change-pin'));
        await waitFor(() => expect(view.getByTestId('pin-setup')).toBeTruthy());
        await typePin(view, '9999');
        await waitFor(() => expect(view.getByTestId('pin-setup-error').props.children).toMatch(/different from your distress PIN/));
        expect(await checkPin('2468')).toBe('app');
        expect(await checkPin('9999')).toBe('distress');
    });

    it('what it erases is one choice behind Technical details, private details by default', async () => {
        const view = await renderCard({ app_lock: 'pin', distress_wipe_enabled: true });
        expect(view.queryByTestId('distress-scope')).toBeNull();
        await openDetails(view);
        expect(view.getByTestId('distress-mode-private').props.accessibilityState.selected).toBe(true);
        expect(view.getByTestId('distress-mode-everything').props.accessibilityState.selected).toBe(false);
        await fireEvent.press(view.getByTestId('distress-mode-everything'));
        await waitFor(() => expect(mockUpdateSetting).toHaveBeenCalledWith('distress_wipe_scope', 'everything'));
        await waitFor(() => expect(view.getByTestId('distress-mode-everything').props.accessibilityState.selected).toBe(true));
    });

    it('Technical details scrolls under a real finger: its body takes the touch (#43 pattern)', async () => {
        const view = await renderCard({ app_lock: 'pin', distress_wipe_enabled: true });
        await openDetails(view);
        const body = view.getByTestId('distress-details-body');
        // Without this, a drag starting on text went to the overlay card's Pressable, not the list.
        expect(body.props.onStartShouldSetResponder?.()).toBe(true);
        const scroll = view.getByTestId('distress-details-scroll');
        expect(scroll.props.persistentScrollbar).toBe(true);
        // The card shrinks to the window, the list inside it. A percentage maxHeight
        // resolved against the overlay wrapper that hugs the card and cut off its end (#56).
        const card = StyleSheet.flatten(view.getByTestId('distress-details').props.style);
        expect(card.maxHeight).toBeUndefined();
        expect(card.flexShrink).toBe(1);
        expect(StyleSheet.flatten(scroll.props.style)).toMatchObject({ flexGrow: 0, flexShrink: 1 });
    });
});
