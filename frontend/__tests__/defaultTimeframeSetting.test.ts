/**
 * The "Default Time Period" setting and the timeframe guard agree.
 *
 * The setting is stored as TEXT and restored verbatim from a backup, so the
 * provider reads it through normalizeTimeframe. These pin the contract both
 * ways: every option the Settings screen offers survives the guard unchanged
 * (or picking it would silently do nothing), and anything else falls back.
 */
import { SETTINGS_REGISTRY } from '@/databases/settings';
import {
    normalizeTimeframe,
    PERIOD_LENGTH_DAYS,
    TIMEFRAMES,
} from '@/components/visualisations/transforms/periodWindow';

const config = SETTINGS_REGISTRY.default_timeframe;

describe('Default Time Period setting', () => {
    it('offers every timeframe exactly once', () => {
        const values = config.options.map((o) => o.value);
        expect([...values].sort()).toEqual([...TIMEFRAMES].sort());
    });

    it.each(config.options.map((o) => o.value))('keeps option %s through the guard', (value) => {
        expect(normalizeTimeframe(value, 'week')).toBe(value);
    });

    it('defaults to All Time, a valid timeframe', () => {
        expect(config.default).toBe('alltime');
        expect(normalizeTimeframe(config.default, 'week')).toBe('alltime');
    });
});

describe('normalizeTimeframe', () => {
    it('lists every bounded length plus All Time', () => {
        expect(TIMEFRAMES).toEqual([...Object.keys(PERIOD_LENGTH_DAYS), 'alltime']);
    });

    it.each([['decade'], [''], ['custom'], ['Week'], [null], [undefined], [7], [{}]])(
        'falls back for %j',
        (raw) => {
            expect(normalizeTimeframe(raw, 'alltime')).toBe('alltime');
            expect(normalizeTimeframe(raw, 'month')).toBe('month');
        },
    );
});
