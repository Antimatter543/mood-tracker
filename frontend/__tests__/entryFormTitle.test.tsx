/**
 * The entry form's title and its Add / Save labels (#54).
 *
 * The overlay header says whether the user is adding a new entry or editing an
 * existing one, and names the entry's date and time; the submit button says
 * "Add" for a new entry and "Save" for an edit. Pinned here:
 *   - new entry: "New Entry <date> <time>" for the draft's date, button "Add";
 *   - edit: "Editing <date> <time>" for the entry's own date, button "Save";
 *   - changing the date in the picker updates the title;
 *   - the date follows the user's date-format setting (dmy here: a 9/2 label
 *     for 2 September would fail the edit test).
 */
import { render, act, fireEvent } from '@testing-library/react-native';
import { formatDate } from '@/lib/dateFormat';
import { formatEntryTime } from '@/components/visualisations/transforms/latestEntry';
import { freezeNow, unfreezeNow } from '@/testing/clock';

const mockSettings = { mood_precision: 'integer', show_mood_benchmarks: false, fab_position: 'right', date_format: 'dmy' };

jest.mock('@/styles/global', () => require('@/testing/theme').mockThemeModule());
jest.mock('@/context/SettingsContext', () => ({
    useSettings: () => ({ settings: mockSettings }),
}));
jest.mock('../components/forms/MoodSelector', () => {
    const ReactActual = require('react');
    const { Text } = require('react-native');
    return { __esModule: true, default: () => ReactActual.createElement(Text, null, 'mood-selector') };
});
// The picker is a button that moves the date to a fixed instant, so the test can
// change the date the way the real picker does (through onDateChange).
const PICKED = new Date('2026-03-07T21:15:00');
jest.mock('../components/forms/DatePicker', () => {
    const ReactActual = require('react');
    const { Pressable, Text } = require('react-native');
    return {
        DatePicker: ({ onDateChange }: { onDateChange: (d: Date) => void }) =>
            ReactActual.createElement(
                Pressable,
                { onPress: () => onDateChange(new Date('2026-03-07T21:15:00')), accessibilityLabel: 'pick-date' },
                ReactActual.createElement(Text, null, 'date-picker')
            ),
    };
});
jest.mock('../components/forms/ActivitySelector', () => {
    const ReactActual = require('react');
    const { Text } = require('react-native');
    return { ActivitySelector: () => ReactActual.createElement(Text, null, 'activity-selector') };
});

import { OverlayProvider } from '@/context/OverlayHost';
import { EntryFormModal, type EntryFormData } from '@/components/forms/EntryForm';

const label = (d: Date) => `${formatDate(d, 'dmy', 'numericShort')} ${formatEntryTime(d)}`;

async function renderOverlay(initialData?: EntryFormData) {
    const view = await render(
        <OverlayProvider>
            <EntryFormModal visible onClose={jest.fn()} onSubmit={jest.fn(async () => {})} initialData={initialData} />
        </OverlayProvider>
    );
    await act(async () => {});
    return view;
}

async function toDetails(view: any) {
    await act(async () => {
        await fireEvent.press(view.getByText('Continue'));
    });
}

const EDITED: EntryFormData = {
    mood: 6,
    activities: [],
    notes: 'old entry',
    date: new Date('2026-09-02T08:05:00'),
    photos: [],
};

describe('EntryForm title (#54)', () => {
    afterEach(() => unfreezeNow());

    it('a new entry is titled "New Entry" with the draft date and time, and its button says Add', async () => {
        // The draft starts at the app clock's "now": the title names it.
        const at = freezeNow(new Date('2026-11-03T10:00:00Z'));
        const view = await renderOverlay();
        expect(view.getByText(`New Entry ${label(at)}`)).toBeTruthy();
        await toDetails(view);
        expect(view.getByText('Add')).toBeTruthy();
        expect(view.queryByText('Save')).toBeNull();
        expect(view.queryByText('Submit')).toBeNull();
    });

    it('an edit is titled "Editing" with the entry\'s own date and time, and its button says Save', async () => {
        const view = await renderOverlay(EDITED);
        expect(view.getByText(`Editing ${label(EDITED.date)}`)).toBeTruthy();
        expect(view.queryByText(/^New Entry/)).toBeNull();
        await toDetails(view);
        expect(view.getByText('Save')).toBeTruthy();
        expect(view.queryByText('Add')).toBeNull();
    });

    it('follows the date picker', async () => {
        const view = await renderOverlay(EDITED);
        await act(async () => {
            await fireEvent.press(view.getByLabelText('pick-date'));
        });
        expect(view.getByText(`Editing ${label(PICKED)}`)).toBeTruthy();
    });
});
