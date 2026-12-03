/**
 * App lock: the methods and all Settings copy, kept here so the tests can pin
 * every promise the copy makes against what the code does.
 *
 *   - 'device': the phone's own unlock (fingerprint, face or screen lock),
 *     through expo-local-authentication (lib/deviceAuth.ts).
 *   - 'pin': SoulSync's own PIN (lib/pinStore.ts), with an optional distress
 *     PIN that unlocks exactly like it and quietly runs the distress wipe
 *     first (databases/distressWipe.ts). The distress PIN needs SoulSync's own
 *     PIN: a phone's unlock cannot tell two fingers or two PINs apart.
 *
 * Gate: context/AppLock.tsx. Card: components/AppLockSection.tsx.
 */
import type { DistressMode } from '@/lib/distressScope';

export const APP_LOCK_METHODS = ['off', 'device', 'pin'] as const;
export type AppLockMethod = (typeof APP_LOCK_METHODS)[number];

export function parseAppLockMethod(raw: unknown): AppLockMethod {
    return raw === 'device' || raw === 'pin' ? raw : 'off';
}

export const APP_LOCK_COPY = {
    title: 'App lock',
    description: 'Asked every time SoulSync opens. Screenshots are blocked while it is on.',
    methods: {
        off: { label: 'Off', detail: '' },
        device: { label: 'Phone unlock', detail: "Fingerprint, face or your phone's screen lock." },
        pin: { label: 'SoulSync PIN', detail: 'A PIN only for SoulSync, with an optional distress PIN.' },
    } satisfies Record<AppLockMethod, { label: string; detail: string }>,
    backupFirst: 'Needs a backup on this phone first.',
    backupFirstTitle: 'Make a backup first',
    backupFirstMessage:
        "A forgotten SoulSync PIN can't be reset, and the distress PIN erases your notes, so a backup is the " +
        'only way back. Make a backup (or restore one) under Data Management, then choose the PIN.',
    noDeviceLockTitle: 'No screen lock',
    noDeviceLock: 'Set a screen lock in your phone settings first.',
    confirmDevicePrompt: 'Unlock SoulSync',
    changePin: 'Change PIN',
    distressLabel: 'Distress PIN',
    distressDescription: 'A second PIN that opens SoulSync but first erases your private details.',
    changeDistressPin: 'Change distress PIN',
    details: 'Technical details',
    distressWarningTitle: 'Turn on the distress PIN?',
    distressWarning:
        'Unlocking with it silently erases your notes, photos and other private details. This cannot be undone, ' +
        'so keep a backup somewhere other than this phone.',
} as const;

/** Titles for the PIN setup dialog. */
const FORGOT_NOTE = "A forgotten PIN can't be reset: you would have to clear SoulSync's data and restore a backup.";
export const PIN_SETUP_COPY = {
    app: { title: 'Choose a PIN', confirm: 'Enter the PIN again', note: FORGOT_NOTE },
    change: { title: 'Choose a new PIN', confirm: 'Enter the new PIN again', note: FORGOT_NOTE },
    distress: {
        title: 'Choose a distress PIN',
        confirm: 'Enter the distress PIN again',
        note: 'Must be different from your PIN.',
    },
    changeDistress: {
        title: 'Choose a new distress PIN',
        confirm: 'Enter the new distress PIN again',
        note: 'Must be different from your PIN.',
    },
} as const;

/** "Technical details" for the distress PIN: what's erased, what's out of reach, no forgot-PIN. */
export const DISTRESS_TECH_DETAILS: readonly string[] = [
    'The distress PIN opens SoulSync like your PIN, with nothing on the lock screen to tell them apart. ' +
        'Before the app shows anything, it erases what you chose below, then switches itself off.',
    "Out of its reach: backups saved elsewhere, Android's device backup, data inside Health Connect, " +
        'notification history and words your keyboard learned.',
    "There is no \"forgot PIN\": any way back in would also be a way past the distress PIN.",
];

export const DISTRESS_MODE_COPY: Record<DistressMode, { label: string; detail: string }> = {
    private: {
        label: 'Private details (recommended)',
        detail: 'Notes, photos, stars, your own activities, health data and more. Days and mood scores stay, so the journal still looks used.',
    },
    everything: {
        label: 'Everything',
        detail: 'Every entry and score too. SoulSync looks like a fresh install.',
    },
};
