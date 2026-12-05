/// ALL SETTINGS HERE SO JUST ADD/CHANGE HERE...
import {
    DATE_FORMAT_OPTION_LABELS,
    DATE_FORMAT_PREFS,
    type DateFormatPref,
} from '@/lib/dateFormat';
import type { Timeframe } from '@/components/visualisations/transforms/periodWindow';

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
    activity_per_entry: {
        key: 'activity_per_entry',
        default: false,
        type: 'switch',
        label: 'Per Entry Activity Correlation',
        description:
            'Count activities toward your mood for single mood entries instead of daily averages',
    },
    default_timeframe: {
        key: 'default_timeframe',
        // The period length the app opens with. 'alltime' keeps the behaviour
        // from before the period picker existed (and before this setting).
        default: 'alltime' as Timeframe,
        type: 'select',
        label: 'Default Time Period',
        description: 'The period all charts open with when the app starts',
        options: [
            { label: 'Week', value: 'week' },
            { label: 'Month', value: 'month' },
            { label: '3 Months', value: '3months' },
            { label: 'Year', value: 'year' },
            { label: 'All Time', value: 'alltime' },
        ],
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
    }
} as const;

// Define possible values for each setting
export type SettingValues = {
    fab_position: 'left' | 'right';
    theme_mode: 'light' | 'dark';  // Kept for backward compatibility
    theme: '' | 'light' | 'dark' | 'cherry' | 'midnight' | 'forest';  // Empty string means use theme_mode
    mood_precision: 'high' | 'low';
    show_mood_benchmarks: boolean;
    activity_carryover: boolean;
    activity_per_entry: boolean;
    default_timeframe: Timeframe; // 'week' | 'month' | '3months' | 'year' | 'alltime'
    date_format: DateFormatPref;  // 'system' | 'mdy' | 'dmy' | 'ymd', see lib/dateFormat.ts
    reminders: string;  // JSON-encoded Reminder[] — parse with lib/reminders.parseReminders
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