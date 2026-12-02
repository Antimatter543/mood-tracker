/**
 * Statistics and Insights with the shared time period (PR #44), against a real
 * SQLite database at the shipped schema.
 *
 * Guards the review points that are about the SCREENS rather than a transform:
 *   1. A new user's entries from TODAY count. Statistics once ended its range at
 *      the START of the last day, so a first-day user saw "No data yet" all day.
 *   2. An empty period is not a dead end: both screens say which period is
 *      empty AND keep the period picker on screen, so another length (or All
 *      Time) is one tap away.
 *   3. The picker (length pills + range) sits at the top of BOTH screens.
 *   4. The app opens on All Time, so a user who stopped logging for weeks sees
 *      their history, not "No entries for <last month>".
 *   5. A brand-new install (empty database, so empty All Time) keeps the
 *      first-run empty state the smoke flow 01 checks, with no picker.
 *
 * Chart cards are stubbed: each has its own tests, and this file is about the
 * screen's gate and header, which only read the entry count and the period.
 */
import React from 'react';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react-native';

import { describeSqlite, openMigratedSqlite, type SqliteAdapter } from '@/testing/realSqlite';
import { freezeNow, unfreezeNow } from '@/testing/clock';
import { FIXED_DAY, FIXED_NOW, addDays, localIso } from '@/testing/builders';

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
            date_format: 'system',
            reminders: '[]',
        },
        updateSetting: jest.fn(),
    }),
}));

// Chart and insight cards: stubbed (own tests). Default exports only.
jest.mock('@/components/visualisations/StatSummaryCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/MoodTrendChart', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/DailyMoodBar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/Scatterplot', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/CustomHeatMap', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/MoodCalendar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/TimeOfDayChart', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/ActivityCorrelationChart', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/MonthOverMonthCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/TopActivitiesCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/MoodDriversCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/RecoveryPatterns', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/HealthMoodPagerCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/visualisations/MoodMetricOverlayCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ActivityExplorer', () => ({ __esModule: true, default: () => null }));

// Health Connect: off unless a test turns it on; the range read is spied so a
// test can check WHICH bounds Insights asks for (health_metrics.date is a local
// 'YYYY-MM-DD' key, so the bounds must be day keys, not UTC instants).
let mockShowHealth = false;
jest.mock('@/lib/healthConnectConfig', () => ({
    ...jest.requireActual('@/lib/healthConnectConfig'),
    shouldShowHealthConnect: () => mockShowHealth,
}));
const mockHealthRange = jest.fn(async () => []);
jest.mock('@/databases/health-metrics', () => ({
    ...jest.requireActual('@/databases/health-metrics'),
    getHealthMetricsRange: (...args: unknown[]) => mockHealthRange(...(args as [])),
}));

// The FAB owns the entry form (activity grid, sortables): chrome, not under test.
jest.mock('@/components/AddEntryButton', () => ({ AddEntryButton: () => null }));

import Stats from '@/app/(tabs)/stats';
import Insights from '@/app/(tabs)/insights';
import { TimeframeProvider } from '@/context/TimeframeContext';
import { OverlayProvider } from '@/context/OverlayHost';

const addEntry = (day: string, hour: number, mood = 6) =>
    mockDb.runAsync('INSERT INTO entries (mood, notes, date) VALUES (?, ?, ?)', [
        mood,
        '',
        localIso(day, hour),
    ]);

const renderScreen = async (Screen: React.ComponentType) => {
    const view = await render(
        <OverlayProvider>
            <TimeframeProvider>
                <Screen />
            </TimeframeProvider>
        </OverlayProvider>,
    );
    // Let the earliest-entry query and the screen's own loads settle.
    await act(async () => {});
    return view;
};

describeSqlite('Statistics and Insights follow the shared period', () => {
    beforeEach(async () => {
        freezeNow(FIXED_NOW);
        mockDb = await openMigratedSqlite();
    });
    afterEach(() => unfreezeNow());

    describe.each([
        ['Statistics', Stats, 'No data yet'],
        ['Insights', Insights, 'No Entries Yet'],
    ] as const)('%s', (_name, Screen, firstRunTitle) => {
        it('shows the first-run empty state, without a picker, on an empty database', async () => {
            await renderScreen(Screen);

            await waitFor(() => expect(screen.getByText(firstRunTitle)).toBeTruthy());
            // All Time is everything there is: no other period to pick.
            expect(screen.queryByTestId('timeframe-selector')).toBeNull();
            expect(screen.queryByText(/^No entries for/)).toBeNull();
        });

        it("counts a brand-new user's entries from today, on the default (All Time) period", async () => {
            // Morning and late evening of the frozen "today": both inside the
            // range, which must end at the END of today, not its start.
            await addEntry(FIXED_DAY, 8);
            await addEntry(FIXED_DAY, 23);

            await renderScreen(Screen);

            await waitFor(() => expect(screen.getByTestId('period-nav-label-text')).toHaveTextContent('All time'));
            expect(screen.queryByText(/^No entries for/)).toBeNull();
            expect(screen.queryByText('No data yet')).toBeNull();
        });

        it('keeps the period picker at the top, with data', async () => {
            await addEntry(addDays(FIXED_DAY, -2), 12);
            await renderScreen(Screen);

            await waitFor(() => expect(screen.getByTestId('timeframe-selector')).toBeTruthy());
            expect(screen.getByTestId('period-navigator')).toBeTruthy();
        });

        it('names an empty period and keeps the picker that leaves it', async () => {
            // History exists, but nothing in the last week.
            await addEntry(addDays(FIXED_DAY, -60), 12);
            await renderScreen(Screen);
            await waitFor(() => expect(screen.getByTestId('period-nav-label-text')).toHaveTextContent('All time'));

            await fireEvent.press(screen.getByText('Week'));

            await waitFor(() => expect(screen.getByText(/^No entries for /)).toBeTruthy());
            // The way out is still on screen: pills + the back chevron.
            expect(screen.getByTestId('timeframe-selector')).toBeTruthy();
            expect(screen.getByTestId('period-nav-back')).toBeTruthy();

            // ...and it works: back to All Time shows the data again.
            await fireEvent.press(screen.getByText('All Time'));
            await waitFor(() => expect(screen.queryByText(/^No entries for /)).toBeNull());
        });
    });

    describe('Insights health read', () => {
        afterEach(() => {
            mockShowHealth = false;
        });

        it('asks for the period as local day keys, both edges included', async () => {
            mockShowHealth = true;
            await addEntry(addDays(FIXED_DAY, -1), 12);
            await renderScreen(Insights);
            await waitFor(() => expect(screen.getByTestId('timeframe-selector')).toBeTruthy());

            mockHealthRange.mockClear();
            await fireEvent.press(screen.getByText('Week'));

            // Week = the 7 days ending today. Instants here would drop the first
            // day west of UTC and add the day after east of it.
            await waitFor(() =>
                expect(mockHealthRange).toHaveBeenLastCalledWith(
                    mockDb,
                    addDays(FIXED_DAY, -6),
                    FIXED_DAY,
                ),
            );
        });
    });
});
