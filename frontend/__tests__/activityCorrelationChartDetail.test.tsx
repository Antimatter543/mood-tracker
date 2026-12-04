/**
 * The open activity page must survive a period change (2.21.0 device bug).
 *
 * Swiping inside ActivityInsightsDetail steps the shared period, so the chart
 * behind it refetches. When the open activity is absent from the new period's
 * list (out of the top-N, or the whole card falls to "Not enough data"), the
 * page used to close, because it was rendered by the row that just unmounted.
 * The page is now owned by ActivityCorrelationChart itself.
 *
 * Real chart + real selectCorrelationView; the period's meaningful list is
 * scripted through the compute step, and the detail page is a stub (its own
 * behaviour is covered by activityInsightsDetailEdit.test.tsx).
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import type { Activity } from '@/components/types';
import type { ActivityCorrelationResult } from '@/components/visualisations/transforms/activityCorrelation';
import { makeDb, type MockDb } from '@/testing/fakeDb';

jest.mock('@/components/OverlayModal', () => {
    const ReactActual = require('react') as typeof React;
    const { View } = require('react-native');
    return {
        OverlayModal: ({ children, visible }: { children: React.ReactNode; visible: boolean }) =>
            visible ? ReactActual.createElement(View, null, children) : null,
    };
});

jest.mock('@/components/ActivityInsightsDetail', () => {
    const ReactActual = require('react') as typeof React;
    const { Text } = require('react-native');
    return {
        __esModule: true,
        default: ({ activity }: { activity: { name: string } }) =>
            ReactActual.createElement(Text, { testID: 'activity-detail' }, `detail:${activity.name}`),
    };
});

jest.mock('expo-router', () => {
    const ReactLocal = require('react');
    return { useFocusEffect: (cb: () => void) => ReactLocal.useEffect(cb, [cb]) };
});

jest.mock('@/styles/global', () => require('@/testing/theme').mockThemeModule('dark'));

let mockCurrentDb: MockDb;
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockCurrentDb }));

jest.mock('@/context/SettingsContext', () => ({
    useSettings: () => ({ settings: { activity_per_entry: false, activity_carryover: false } }),
}));

// A new periodWindow identity per period, like the real context, so the chart refetches.
let mockWindow = { start: '2026-11-01', end: '2026-11-30' };
jest.mock('@/context/TimeframeContext', () => ({
    useTimeframe: () => ({ periodWindow: mockWindow, periodLabel: 'this period' }),
}));

// What each period "computes": set before the period changes.
let mockMeaningful: ActivityCorrelationResult[] = [];
jest.mock('@/components/visualisations/transforms/activityCorrelation', () => ({
    ...jest.requireActual('@/components/visualisations/transforms/activityCorrelation'),
    aggregateActivityCorrelation: () => [],
    computeActivityCorrelation: () => ({ items: mockMeaningful, meaningful: mockMeaningful }),
}));

import ActivityCorrelationChart from '@/components/visualisations/ActivityCorrelationChart';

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

const ACTIVITIES: Record<number, Activity> = {
    1: { id: 1, name: 'Walk', group_id: 1, position: 1 } as Activity,
    2: { id: 2, name: 'Read', group_id: 1, position: 2 } as Activity,
};

const walk = result(1, 'Walk', 1.5);
const read = result(2, 'Read', 0.8);

async function openWalk() {
    mockWindow = { start: '2026-11-01', end: '2026-11-30' };
    mockMeaningful = [walk, read];
    const view = await render(<ActivityCorrelationChart />);
    await waitFor(() => expect(screen.getByLabelText('Open Walk insights')).toBeTruthy());
    await act(async () => {
        fireEvent.press(screen.getByLabelText('Open Walk insights'));
    });
    await waitFor(() => expect(screen.getByTestId('activity-detail')).toBeTruthy());
    return view;
}

/** Swipe to another period: new window identity + new data, then re-render. */
async function changePeriod(view: Awaited<ReturnType<typeof openWalk>>, next: ActivityCorrelationResult[]) {
    mockWindow = { start: '2026-10-01', end: '2026-10-31' };
    mockMeaningful = next;
    await act(async () => {
        view.rerender(<ActivityCorrelationChart />);
    });
}

describe('ActivityCorrelationChart: open activity page across period changes', () => {
    beforeEach(() => {
        mockCurrentDb = makeDb();
        mockCurrentDb.getFirstAsync.mockImplementation(async (_sql: string, params: unknown[] = []) =>
            ACTIVITIES[Number(params[0])] ?? null,
        );
    });

    it('opens the page for the tapped activity', async () => {
        await openWalk();
        expect(screen.getByText('detail:Walk')).toBeTruthy();
    });

    it('stays open when the activity drops out of the new period list', async () => {
        const view = await openWalk();
        await changePeriod(view, [read, result(3, 'Cook', -0.9)]);
        await waitFor(() => expect(screen.queryByLabelText('Open Walk insights')).toBeNull());
        expect(screen.getByTestId('activity-detail')).toBeTruthy();
        expect(screen.getByText('detail:Walk')).toBeTruthy();
    });

    it('stays open when the whole card falls to "Not enough data"', async () => {
        const view = await openWalk();
        await changePeriod(view, [read]);
        await waitFor(() => expect(screen.getByText(/Not enough data/)).toBeTruthy());
        expect(screen.getByTestId('activity-detail')).toBeTruthy();
    });
});
