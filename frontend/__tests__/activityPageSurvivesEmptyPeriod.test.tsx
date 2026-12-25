/**
 * An open activity page survives a period change, including to a period with NO
 * entries (2.21.0 device bug, reported on Statistics > Month).
 *
 * Swiping inside the page steps the shared period. The screen behind it can then
 * (a) drop the activity from the card it opened from, or (b) swap its whole body
 * for the "No entries for <period>" state. A page owned by the card dies in both;
 * `useActivityPage` hosts it at the screen, above those branches.
 *
 * Real Statistics and Insights screens, real TimeframeProvider and OverlayProvider,
 * real chart / "What lifts your mood" card and a real migrated SQLite database (for
 * the entry count that drives the empty state). Only the period's correlation
 * result is scripted, and the page itself is a stub (its own behaviour is covered
 * by activityInsightsDetailEdit.test.tsx).
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { describeSqlite, openMigratedSqlite, type SqliteAdapter } from '@/testing/realSqlite';
import { freezeNow, unfreezeNow } from '@/testing/clock';
import { FIXED_DAY, FIXED_NOW, addDays, localIso } from '@/testing/builders';
import type { Activity } from '@/components/types';
import type { ActivityCorrelationResult } from '@/components/visualisations/transforms/activityCorrelation';

let mockDb: SqliteAdapter;
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));

jest.mock('expo-router', () => {
    const ReactLocal = require('react');
    return { useFocusEffect: (cb: () => void) => ReactLocal.useEffect(cb, [cb]) };
});

jest.mock('@/styles/global', () => require('@/testing/theme').mockThemeModule('dark'));

jest.mock('@/context/SettingsContext', () => ({
    useSettings: () => ({
        settings: {
            fab_position: 'right',
            theme_mode: 'dark',
            theme: 'dark',
            mood_precision: 'low',
            show_mood_benchmarks: true,
            activity_carryover: false,
            activity_per_entry: false,
            default_timeframe: 'alltime',
            date_format: 'system',
            reminders: '[]',
        },
        updateSetting: jest.fn(),
    }),
}));

// The page: a stub that proves it is mounted (and for which activity).
jest.mock('@/components/ActivityInsightsDetail', () => {
    const ReactActual = require('react') as typeof React;
    const { Text } = require('react-native');
    return {
        __esModule: true,
        default: ({ activity }: { activity: { name: string } }) =>
            ReactActual.createElement(Text, { testID: 'activity-detail' }, `detail:${activity.name}`),
    };
});

jest.mock('@/databases/activities', () => ({
    getActivity: async (_db: unknown, id: number) =>
        ({ id, name: id === 1 ? 'Walk' : 'Read', group_id: 1, position: id }) as Activity,
}));

// What the period "computes" for the correlation cards.
let mockMeaningful: ActivityCorrelationResult[] = [];
jest.mock('@/components/visualisations/transforms/activityCorrelation', () => ({
    ...jest.requireActual('@/components/visualisations/transforms/activityCorrelation'),
    aggregateActivityCorrelation: () => [],
    computeActivityCorrelation: () => ({ items: mockMeaningful, meaningful: mockMeaningful }),
}));

// Everything else on the two screens: stubbed (own tests).
jest.mock('@/components/visualisations/StatSummaryCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/MoodTrendChart', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/DailyMoodBar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/Scatterplot', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/CustomHeatMap', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/MoodCalendar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/TimeOfDayChart', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/MonthOverMonthCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/MoodDriversCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/RecoveryPatterns', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/HealthMoodPagerCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/MoodMetricOverlayCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ActivityExplorer', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/AddEntryButton', () => ({ AddEntryButton: () => null }));

import Stats from '@/app/(tabs)/stats';
import Insights from '@/app/(tabs)/insights';
import { TimeframeProvider } from '@/context/TimeframeContext';
import { OverlayProvider } from '@/context/OverlayHost';

const result = (id: number, name: string, delta: number): ActivityCorrelationResult => ({
    activity_id: id,
    activity_name: name,
    avg_with: 7 + delta,
    avg_without: 7,
    delta,
    count_with: 9,
    count_without: 9,
    isMeaningful: true,
});

const addEntry = (day: string, hour: number) =>
    mockDb.runAsync('INSERT INTO entries (mood, notes, date) VALUES (?, ?, ?)', [6, '', localIso(day, hour)]);

describeSqlite('the open activity page survives period changes', () => {
    beforeEach(async () => {
        freezeNow(FIXED_NOW);
        mockDb = await openMigratedSqlite();
        mockMeaningful = [result(1, 'Walk', 1.5), result(2, 'Read', 0.8)];
        // History exists, but nothing in the last week.
        await addEntry(addDays(FIXED_DAY, -60), 12);
    });
    afterEach(() => unfreezeNow());

    describe.each([
        ['Statistics', Stats, 'Open Walk insights'],
        ['Insights', Insights, 'Show activity details for Walk.'],
    ] as const)('%s', (_name, Screen, openLabel) => {
        const renderAndOpenWalk = async () => {
            await render(
                <OverlayProvider>
                    <TimeframeProvider>
                        <Screen />
                    </TimeframeProvider>
                </OverlayProvider>,
            );
            await act(async () => {});
            await waitFor(() => expect(screen.getByLabelText(openLabel)).toBeTruthy());
            await act(async () => {
                fireEvent.press(screen.getByLabelText(openLabel));
            });
            await waitFor(() => expect(screen.getByTestId('activity-detail')).toBeTruthy());
        };

        it('stays open when the period has no entries and the screen shows "No entries for ..."', async () => {
            await renderAndOpenWalk();
            expect(screen.getByText('detail:Walk')).toBeTruthy();

            // What a swipe inside the page does: step the shared period, here to an empty one.
            await fireEvent.press(screen.getByText('Week'));

            await waitFor(() => expect(screen.getByText(/^No entries for /)).toBeTruthy());
            expect(screen.queryByLabelText(openLabel)).toBeNull();
            expect(screen.getByTestId('activity-detail')).toBeTruthy();
            expect(screen.getByText('detail:Walk')).toBeTruthy();
        });

        it('stays open when the activity drops out of the new period', async () => {
            await renderAndOpenWalk();

            mockMeaningful = [result(2, 'Read', 0.8), result(3, 'Cook', 0.4)];
            await addEntry(addDays(FIXED_DAY, -2), 12);
            await fireEvent.press(screen.getByText('Week'));

            await waitFor(() => expect(screen.queryByLabelText(openLabel)).toBeNull());
            expect(screen.getByTestId('activity-detail')).toBeTruthy();
        });
    });
});
