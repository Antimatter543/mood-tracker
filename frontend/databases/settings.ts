/// ALL SETTINGS HERE SO JUST ADD/CHANGE HERE...
import {
    DATE_FORMAT_OPTION_LABELS,
    DATE_FORMAT_PREFS,
    type DateFormatPref,
} from '@/lib/dateFormat';
import type { AppLockMethod } from '@/lib/appLock';
import type { DistressMode } from '@/lib/distressScope';

export const SETTINGS_REGISTRY = {
    fab_position: {
        key: 'fab_position',
        default: 'right' as 'left' | 'right',  // Be explicit about possible values
        type: 'switch',
        label: 'Change Button Position',
        description: 'Controls which side the add entry button appears',
        valueLabels: { true: 'left', false: 'right' }
    },
    theme_mode: {
        key: 'theme_mode',
        default: 'dark' as 'light' | 'dark',  // Be explicit about possible values
        type: 'switch',
        label: 'Dark Theme',
        description: 'Toggle between light and dark mode',
        valueLabels: { true: 'dark', false: 'light' }
    },
    theme: {
        key: 'theme',
        default: '' as '',  // Empty string means use theme_mode (for backward compatibility)
        type: 'select',
        label: 'App Theme',
        description: 'Choose a color theme for the app',
        options: [
            { label: 'System Default', value: '' },
            { label: 'Light', value: 'light' },
            { label: 'Dark', value: 'dark' },
            { label: 'Cherry Blossom', value: 'cherry' },
            { label: 'Midnight Blue', value: 'midnight' },
            { label: 'Forest', value: 'forest' }
        ]
    },
    mood_precision: {
        key: 'mood_precision',
        default: 'low' as 'high' | 'low',  // Be explicit about possible values
        type: 'switch',
        label: 'Detailed Mood Scale',
        description: 'Use decimal points in mood ratings',
        valueLabels: { true: 'high', false: 'low' }
    },
    show_mood_benchmarks: {
        key: 'show_mood_benchmarks',
        default: true,
        type: 'switch',
        label: 'Show Mood Benchmarks',
        description: 'Show emoji indicators on the mood scale',
    },
    activity_carryover: {
        key: 'activity_carryover',
        default: false,
        type: 'switch',
        label: 'Activity Carryover',
        description:
            'Count activities toward your mood for the next ~36 hours, with fading weight — not just the day you log them',
    },
    date_format: {
        key: 'date_format',
        // The user's numeric-date ordering. Raised by a Play reviewer ("is there
        // a way I can change the MM/DD format to DD/MM? I'm from a different
        // country"). 'system' = follow the device locale, i.e. the behaviour the
        // app had before the setting existed, so it is the default and existing
        // users see no change. Values + the formatting policy: lib/dateFormat.ts.
        //
        // `options` here are the plain labels; the Settings card swaps in
        // `dateFormatOptions(now())` so each row shows today's date as a
        // live example. Seeded by migration 15.
        default: 'system' as DateFormatPref,
        type: 'select',
        label: 'Date format',
        description: 'How dates are written across the app',
        options: DATE_FORMAT_PREFS.map(value => ({
            label: DATE_FORMAT_OPTION_LABELS[value],
            value,
        })),
    },
    reminders: {
        key: 'reminders',
        // A JSON-encoded Reminder[] (see lib/reminders.ts) — the user's list of
        // named reminders, each with its own time + enabled flag. type:'text'
        // means the generic SettingRow renderer skips it; the whole list is
        // owned by the custom Reminders card (components/RemindersSection.tsx).
        //
        // This REPLACED the single `reminder_enabled` + `reminder_time` pair in
        // v2.10 (migration 14 folds those legacy rows into the list). The legacy
        // rows still exist in user_settings as that migration's source of truth,
        // but nothing reads them any more, so they are no longer registry keys.
        default: '[]',
        type: 'text',
        label: 'Reminders',
        description: 'Times you want to be nudged to log your mood',
    },
    app_lock: {
        key: 'app_lock',
        // Opt-in (default 'off'): 'device' = the phone's own unlock (fingerprint,
        // face or screen lock), 'pin' = SoulSync's own PIN (lib/pinStore.ts),
        // asked on every cold start AND every return from the background.
        // type:'text' so the generic SettingRow renderer skips it: only the
        // bespoke card (components/AppLockSection.tsx) can turn it on, after a
        // PIN was chosen or the phone's unlock succeeded. Methods + copy:
        // lib/appLock.ts. Gate: context/AppLock.tsx. Seeded by migration 16.
        default: 'off' as AppLockMethod,
        type: 'text',
        label: 'App lock',
        description: 'How SoulSync is unlocked',
    },
    distress_wipe_enabled: {
        key: 'distress_wipe_enabled',
        // Opt-in (default OFF), only while app_lock is 'pin'. On while a
        // DISTRESS PIN is set (lib/pinStore.ts): a second PIN that unlocks like
        // the app PIN and silently runs the distress wipe first
        // (databases/distressWipe.ts). Switches itself off once used.
        // Bespoke card only (type:'text'). Seeded by migration 16.
        default: false,
        type: 'text',
        label: 'Distress PIN',
        description: 'A second PIN that unlocks normally and quietly clears private journal content',
    },
    distress_wipe_scope: {
        key: 'distress_wipe_scope',
        // What the distress wipe erases: 'private' (default) or 'everything',
        // model in lib/distressScope.ts. Bespoke card only. Seeded by migration 16.
        default: 'private' as DistressMode,
        type: 'text',
        label: 'Distress wipe scope',
        description: 'What the distress wipe erases',
    }
} as const;

/**
 * Settings that belong to THIS phone, not to the journal: a backup restore never
 * applies them (databases/data-export.ts). Restoring a backup made before a
 * distress wipe must not quietly re-arm the wipe, and a lock copied from
 * another phone would ask for a PIN this phone does not store. They are not
 * written into backups either: a backup file shows nothing about the lock.
 */
export const DEVICE_ONLY_SETTING_KEYS: readonly string[] = [
    'app_lock',
    'distress_wipe_enabled',
    'distress_wipe_scope',
    // databases/distressWipe.ts DISTRESS_CLEANUP_KEY: a wipe's unfinished file cleanup.
    'distress_cleanup_pending',
];

// Define possible values for each setting
export type SettingValues = {
    fab_position: 'left' | 'right';
    theme_mode: 'light' | 'dark';  // Kept for backward compatibility
    theme: '' | 'light' | 'dark' | 'cherry' | 'midnight' | 'forest';  // Empty string means use theme_mode
    mood_precision: 'high' | 'low';
    show_mood_benchmarks: boolean;
    activity_carryover: boolean;
    date_format: DateFormatPref;  // 'system' | 'mdy' | 'dmy' | 'ymd', see lib/dateFormat.ts
    reminders: string;  // JSON-encoded Reminder[] — parse with lib/reminders.parseReminders
    app_lock: AppLockMethod;  // 'off' | 'device' | 'pin', see lib/appLock.ts
    distress_wipe_enabled: boolean;
    distress_wipe_scope: DistressMode;  // 'private' | 'everything', see lib/distressScope.ts
};

export type SettingKey = keyof typeof SETTINGS_REGISTRY;
export type SettingType = 'switch' | 'select' | 'text';

export type SettingConfig = {
    key: string;
    default: any;
    type: SettingType;
    label: string;
    description?: string;
    valueLabels?: Record<string, string>;
    options?: Array<{ label: string; value: string }>;
};

// Use SettingValues to define the Settings type
export type Settings = SettingValues;

export type SettingsContextType = {
    settings: Settings;
    updateSetting: (key: SettingKey, value: SettingValues[SettingKey]) => Promise<void>;
};