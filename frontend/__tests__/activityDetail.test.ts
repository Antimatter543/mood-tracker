import { MIN_SAMPLES } from '@/components/visualisations/transforms/activityCorrelation';
import {
    activityMoodStats,
    classifyVariability,
    activityMoodImpact,
    moodTrendForActivity,
    sparklinePoints,
    topCoOccurring,
    withEntryCounts,
    filterActivitiesByQuery,
    visibleActivities,
    canToggleSeeAll,
    DEFAULT_ACTIVITY_BROWSE_CAP,
    MIN_VARIABILITY_SAMPLES,
    LOW_THIRD,
    HIGH_THIRD,
    POLAR_TAIL_SHARE,
    POSITIVE_MEAN,
    LOW_MEAN,
    type CoOccurringRow,
} from '@/components/visualisations/transforms/activityDetail';
import { localDateTimeIso, localIso } from '@/testing/builders';

let nextId = 1;

// A local-noon instant for a given 'YYYY-MM-DD', so day-keying is TZ-robust under the
// non-UTC jest pin (jest.globalSetup.js = Australia/Brisbane). Mirrors dailyAverages tests.
const at = (day: string, mood: number, activity_id: number | null = null) => (
    {
        entry_id: nextId++,
        date: localIso(day),
        mood,
        activity_id,
        activity_name: activity_id ? "Activity" : null
    });

// A local instant for a given 'YYYY-MM-DD('T'HH:mm:ss)?', so day-keying is TZ-robust under the
// non-UTC jest pin (jest.globalSetup.js = Australia/Brisbane).
const atTime = (date: string, mood: number, activity_id: number | null = null) => (
    {
        entry_id: nextId++,
        date: localDateTimeIso(date),
        mood,
        activity_id,
        activity_name: activity_id ? "Activity" : null
    });

describe('activityMoodStats', () => {
    it('is all-zeros (never NaN) on empty input', () => {
        expect(activityMoodStats([])).toEqual({
            count: 0,
            mean: 0,
            stdev: 0,
            min: 0,
            max: 0,
            median: 0,
        });
    });

    it('handles a single value (stdev 0, median = the value)', () => {
        expect(activityMoodStats([7])).toEqual({
            count: 1,
            mean: 7,
            stdev: 0,
            min: 7,
            max: 7,
            median: 7,
        });
    });

    it('computes mean/min/max over a spread', () => {
        const s = activityMoodStats([1, 3, 5, 9]);
        expect(s.count).toBe(4);
        expect(s.mean).toBe(4.5);
        expect(s.min).toBe(1);
        expect(s.max).toBe(9);
    });

    it('computes population stdev correctly (√5 → 2.2)', () => {
        // moods [2,4,6,8]: mean 5, variance (9+1+1+9)/4 = 5, stdev √5 ≈ 2.236 → 2.2
        expect(activityMoodStats([2, 4, 6, 8]).stdev).toBe(2.2);
    });

    it('median = average of the two middles on an even count', () => {
        expect(activityMoodStats([2, 4, 6, 8]).median).toBe(5); // (4+6)/2
    });

    it('median = the middle value on an odd count', () => {
        expect(activityMoodStats([1, 2, 9]).median).toBe(2);
    });

    it('ignores non-finite moods', () => {
        const s = activityMoodStats([NaN, 5, Infinity, 5]);
        expect(s.count).toBe(2);
        expect(s.mean).toBe(5);
        expect(s.stdev).toBe(0);
    });
});

describe('classifyVariability', () => {
    const label = 'Gym';

    it('is insufficient below the sample gate, with calm low-data copy', () => {
        const r = classifyVariability([5, 5, 5, 5], { label }); // 4 < 5
        expect(r.kind).toBe('insufficient');
        expect(r.headline).toBe('Not enough entries');
        expect(r.detail).toContain('Gym');
    });

    it('detects a polarizing / bimodal set (some very low, some very high)', () => {
        const r = classifyVariability([0, 1, 9, 10, 5], { label });
        expect(r.kind).toBe('polarizing');
        expect(r.headline).toBe('Hit or miss');
        expect(r.detail).toContain('swings');
    });

    it('classifies a consistently high set as reliably good', () => {
        const r = classifyVariability([7, 7, 8, 8, 9], { label });
        expect(r.kind).toBe('consistent_positive');
        expect(r.headline).toBe('Reliably good');
    });

    it('classifies a consistently low set as consistently tough', () => {
        const r = classifyVariability([1, 2, 2, 3, 3], { label });
        expect(r.kind).toBe('consistent_low');
        expect(r.headline).toBe('Consistently tough');
    });

    it('classifies a steady mid set as steady middle', () => {
        const r = classifyVariability([4, 5, 5, 5, 6], { label });
        expect(r.kind).toBe('consistent_neutral');
        expect(r.headline).toBe('Steady middle');
    });

    it('falls back to "this activity" when no label is given', () => {
        expect(classifyVariability([1, 2, 3], {}).detail).toContain('this activity');
    });

    // --- boundary thresholds ---

    it('POLAR_TAIL_SHARE boundary: exactly 2 low + 2 high of 8 (share 0.25 each) is polarizing', () => {
        // 8 entries: low={0,1}, high={9,10}, mid={5,5,5,5}. Each tail share = 2/8 = 0.25.
        expect(classifyVariability([0, 1, 9, 10, 5, 5, 5, 5]).kind).toBe('polarizing');
    });

    it('below POLAR_TAIL_SHARE on one tail is NOT polarizing (only one extreme populated)', () => {
        // 8 entries: only 1 low, 2 high → lowShare 0.125 < 0.25 → not bimodal.
        // mean = (1+9+10+6+6+6+6+6)/8 = 6.25 → neutral (between LOW_MEAN and POSITIVE_MEAN).
        const r = classifyVariability([1, 9, 10, 6, 6, 6, 6, 6]);
        expect(r.kind).not.toBe('polarizing');
    });

    it('POSITIVE_MEAN boundary: mean exactly 6.5 (not bimodal) is consistent_positive', () => {
        // [6, 6.5, 6.5, 6.5, 7]: sum 32.5, mean 6.5. Only 7 is ≥ HIGH_THIRD (1/5=0.2<0.25),
        // no lows → not polarizing → mean ≥ 6.5 → consistent_positive.
        expect(classifyVariability([6, 6.5, 6.5, 6.5, 7]).kind).toBe('consistent_positive');
    });

    it('LOW_MEAN boundary: mean exactly 4.0 (not bimodal) is consistent_low', () => {
        // [3, 3, 4, 5, 5]: sum 20, mean 4.0. Lows {3,3}, no highs (5 < HIGH_THIRD 6.667)
        // → not polarizing → mean ≤ 4 → consistent_low.
        expect(classifyVariability([3, 3, 4, 5, 5]).kind).toBe('consistent_low');
    });

    it('just above LOW_MEAN (not bimodal) is neutral, not low', () => {
        // [3, 4, 4, 5, 5]: mean 4.2 (> 4.0), no highs, lows {3} share 0.2 → neutral.
        expect(classifyVariability([3, 4, 4, 5, 5]).kind).toBe('consistent_neutral');
    });

    it('honours a custom minSamples gate', () => {
        expect(classifyVariability([5, 5], { minSamples: 3 }).kind).toBe('insufficient');
        expect(classifyVariability([5, 5, 5], { minSamples: 3 }).kind).not.toBe('insufficient');
    });

    it('exports sane threshold constants', () => {
        expect(MIN_VARIABILITY_SAMPLES).toBe(5);
        expect(LOW_THIRD).toBeCloseTo(3.333, 2);
        expect(HIGH_THIRD).toBeCloseTo(6.667, 2);
        expect(POLAR_TAIL_SHARE).toBe(0.25);
        expect(POSITIVE_MEAN).toBe(6.5);
        expect(LOW_MEAN).toBe(4.0);
    });
});

describe('activityMoodImpact', () => {
    it('splits with-vs-without by local date and gates on sample size', () => {
        // 12 days total. Activity logged on 6 of them, all high (8); the other 6 low (2).
        const all = [
            at('2026-01-01', 8, 1),
            at('2026-01-02', 8, 1),
            at('2026-01-03', 8, 1),
            at('2026-01-04', 8, 1),
            at('2026-01-05', 8, 1),
            at('2026-01-06', 8, 1),
            at('2026-01-07', 2),
            at('2026-01-08', 2),
            at('2026-01-09', 2),
            at('2026-01-10', 2),
            at('2026-01-11', 2),
            at('2026-01-12', 2),
        ];
        const r = activityMoodImpact(1, all);
        expect(r.withAvg).toBe(8);
        expect(r.withoutAvg).toBe(2);
        expect(r.delta).toBe(6);
        expect(r.withCount).toBe(6);
        expect(r.withoutCount).toBe(6);
        expect(r.isMeaningful).toBe(true);
    });

    it('reports whole logged days, even when carryover makes the weights fractional', () => {
        // Logged on ONE day; carryover spreads part of its weight onto the next
        // day's entries, so count_with is fractional (it was shown as "1.65 days").
        const all = [
            atTime('2026-04-01T09:00:00', 7, 1),
            atTime('2026-04-01T20:00:00', 6),
            atTime('2026-04-02T09:00:00', 5),
            atTime('2026-04-03T09:00:00', 4),
        ];
        const r = activityMoodImpact(1, all, MIN_SAMPLES, true);
        expect(Number.isInteger(r.withCount)).toBe(false); // the weighted gate input
        expect(r.withDays).toBe(1); // what the copy says
    });

    it('returns per-DAY averages (a busy day counts once)', () => {
        const all = [
            atTime('2026-02-01T09:00:00', 3),
            atTime('2026-02-01T12:00:00', 4),
            atTime('2026-02-01T15:00:00', 2),
            atTime('2026-02-02T09:00:00', 8, 1),
            atTime('2026-02-02T18:00:00', 10, 1)
        ];
        const r = activityMoodImpact(1, all);
        expect(r.withAvg).toBe(9);
        expect(r.withoutAvg).toBe(3); // (2+4)/2, one day
        expect(r.withCount).toBe(1);
        expect(r.withoutCount).toBe(1);
        expect(r.isMeaningful).toBe(false); // < MIN_SAMPLES on each side
    });

    it('compares single entries when perEntry is true', () => {
        const all = [
            // Activity not logged
            atTime('2026-02-01T09:00:00', 3),
            atTime('2026-02-01T12:00:00', 4),
            atTime('2026-02-01T15:00:00', 2),
            // Activity logged
            atTime('2026-02-02T09:00:00', 8, 1),
            atTime('2026-02-02T18:00:00', 10, 1)
        ];
        const r = activityMoodImpact(1, all, MIN_SAMPLES, false, undefined, true);
        expect(r.withAvg).toBe(9);
        expect(r.withoutAvg).toBe(3);
        expect(r.withCount).toBe(2);
        expect(r.withoutCount).toBe(3);
        expect(r.withEntries).toBe(2); // what the per-entry copy says
        expect(r.isMeaningful).toBe(false); // < MIN_SAMPLES on each side
    });

    it('is null-safe when a side is empty', () => {
        const only = [at('2026-03-01', 7, 1)];
        let r = activityMoodImpact(1, only); // every day is a "with" day
        expect(r.withAvg).toBe(7);
        expect(r.withoutAvg).toBeNull();
        expect(r.delta).toBeNull();
        expect(r.isMeaningful).toBe(false);

        // (minSamples, carryover, windowStart, perEntry)
        r = activityMoodImpact(1, only, MIN_SAMPLES, false, undefined, true); // every entry is a "with" entry
        expect(r.withAvg).toBe(7);
        expect(r.withoutAvg).toBeNull();
        expect(r.delta).toBeNull();
        expect(r.isMeaningful).toBe(false);

        r = activityMoodImpact(1, only, MIN_SAMPLES, true, undefined, true);
        expect(r.withAvg).toBe(7);
        expect(r.withoutAvg).toBeNull();
        expect(r.delta).toBeNull();
        expect(r.isMeaningful).toBe(false);
    });    

    it('does not throw on empty input', () => {
        expect(() => activityMoodImpact(1, [])).not.toThrow();
        expect(activityMoodImpact(1, []).withAvg).toBeNull();

        expect(() => activityMoodImpact(1, [], MIN_SAMPLES, true)).not.toThrow();
        expect(activityMoodImpact(1, []).withAvg).toBeNull();
        expect(() => activityMoodImpact(1, [], MIN_SAMPLES, false, undefined, true)).not.toThrow();
        expect(() => activityMoodImpact(1, [], MIN_SAMPLES, true, undefined, true)).not.toThrow();
        expect(activityMoodImpact(1, [], MIN_SAMPLES, false, undefined, true).withAvg).toBeNull();
    });

    it('delta is calculated from the rounded averages, with enough decimals', () => {
        // withAvg 6.25, withoutAvg 5.04: printed 6.3/5.0, so delta = round1(6.3 - 5.0) = +1.3.
        const all = [
            // 4 "with" days averaging 6.25 (6+6+6+7 = 25)
            at('2026-04-01', 6, 1),
            at('2026-04-02', 6, 1),
            at('2026-04-03', 6, 1),
            at('2026-04-04', 7, 1),
            // 25 "without" days averaging 5.04 (24×5 + 6 = 126)
            ...Array.from({ length: 25 }, (_, i) =>
                at(`2026-05-${String(i + 1).padStart(2, '0')}`, i === 24 ? 6 : 5)),
        ];
        const r = activityMoodImpact(1, all);
        expect(r.withAvg).toBe(6.3);
        expect(r.withoutAvg).toBe(5.0);
        expect(r.delta).toBe(1.3);
    });

    it('skips null rows without throwing', () => {
        const all = [
            null as any,
            at('2026-06-01', 8, 1),
            at('2026-06-02', 4),
        ];
        let r: ReturnType<typeof activityMoodImpact>;
        expect(() => (r = activityMoodImpact(1, all))).not.toThrow();
        expect(r!.withAvg).toBe(8);
        expect(r!.withoutAvg).toBe(4);
    });
});

describe('moodTrendForActivity', () => {
    it('returns per-local-day averages oldest→newest when perEntry is false or missing', () => {
        const rows = [
            at('2026-04-02', 6),
            at('2026-04-01', 4),
            at('2026-04-01', 8), // day 1 avg = 6
        ];
        expect(moodTrendForActivity(rows)).toEqual([
            { day: '2026-04-01', avg: 6 },
            { day: '2026-04-02', avg: 6 },
        ]);
        expect(moodTrendForActivity(rows, false)).toEqual([
            { day: '2026-04-01', avg: 6 },
            { day: '2026-04-02', avg: 6 },
        ]);
    });

    it('returns sigle entry values oldest→newest when perEntry is true', () => {
        const rows = [
            atTime('2026-04-02T09:00:00', 6),
            atTime('2026-04-01T09:00:00', 4),
            atTime('2026-04-01T21:00:00', 8),
        ];
        expect(moodTrendForActivity(rows, true)).toEqual([
            { day: '2026-04-01T09:00:00', avg: 4 },
            { day: '2026-04-01T21:00:00', avg: 8 },
            { day: '2026-04-02T09:00:00', avg: 6 },
        ]);
    });

    it('is empty on empty input', () => {
        expect(moodTrendForActivity([])).toEqual([]);
    });

    it('skips null rows and non-string dates in the per-entry trend', () => {
        const rows = [
            null,
            { entry_id: 98, date: null, mood: 5 },
            { entry_id: 99, date: 'not-a-date', mood: 5 },
            atTime('2026-04-02T09:00:00', 6),
        ] as any;
        expect(moodTrendForActivity(rows, true)).toEqual([
            { day: '2026-04-02T09:00:00', avg: 6 },
        ]);
    });
});

describe('sparklinePoints', () => {
    it('is empty on empty values or non-positive dims', () => {
        expect(sparklinePoints([], 100, 40)).toEqual([]);
        expect(sparklinePoints([5], 0, 40)).toEqual([]);
        expect(sparklinePoints([5], 100, 0)).toEqual([]);
    });

    it('centres a single point and maps mood→y (10=top, 0=bottom)', () => {
        expect(sparklinePoints([10], 100, 40)).toEqual([{ x: 50, y: 0 }]);
        expect(sparklinePoints([0], 100, 40)).toEqual([{ x: 50, y: 40 }]);
    });

    it('spreads points to both ends and never overshoots [0, height]', () => {
        const pts = sparklinePoints([0, 5, 10, 12, -3], 100, 40);
        expect(pts[0].x).toBe(0);
        expect(pts[pts.length - 1].x).toBe(100);
        for (const p of pts) {
            expect(p.y).toBeGreaterThanOrEqual(0);
            expect(p.y).toBeLessThanOrEqual(40);
        }
    });
});

describe('topCoOccurring', () => {
    const rows: CoOccurringRow[] = [
        { id: 3, group_id: 1, name: 'Gym', icon_family: 'Feather', icon_name: 'activity', n: 5, position: 1 },
        { id: 2, group_id: 1, name: 'Work', icon_family: 'Feather', icon_name: 'briefcase', n: 2, position: 2 },
        { id: 9, group_id: 1, name: 'Empty', icon_family: 'Feather', icon_name: 'circle', n: 0, position: 3 },
    ];

    it('drops zero-count rows and caps to the limit', () => {
        expect(topCoOccurring(rows, 1)).toEqual([rows[0]]);
        expect(topCoOccurring(rows).map((r) => r.id)).toEqual([3, 2]); // n=0 dropped
    });

    it('is empty-safe', () => {
        expect(topCoOccurring([])).toEqual([]);
        expect(topCoOccurring(rows, 0)).toEqual([]);
    });
});

describe('withEntryCounts', () => {
    const groups = [
        { id: 1, name: 'Group 1', sort_order: 1, },
        { id: 2, name: 'Group 2', sort_order: 2, },
        { id: 3, name: 'Group 3', sort_order: 3, },
    ];
    const activities = [
        { id: 1, name: 'Running', group_id: 2 },
        { id: 2, name: 'Work', group_id: 1 },
        { id: 3, name: 'Aardvark', group_id: 3 },
    ];

    it('decorates with counts and group, and sorts most-logged first, then name', () => {
        const out = withEntryCounts(activities, groups, [
            { activity_id: 1, n: 3 },
            { activity_id: 2, n: 3 },
            // id 3 has no count row → 0
        ]);
        // ties (Running 3, Work 3) resolve by name; Aardvark (0) last.
        expect(out.map((a) => a.name)).toEqual(['Running', 'Work', 'Aardvark']);
        expect(out.map((a) => a.group)).toEqual(['Group 2', 'Group 1', 'Group 3']);
        expect(out.map((a) => a.entryCount)).toEqual([3, 3, 0]);
    });

    it('decorates undefined group, if group is not found or groups is empty ', () => {
        // Unknown group
        let out = withEntryCounts(activities.map((a) => ({...a, group_id: 18 })), groups, [
            { activity_id: 1, n: 3 },
            { activity_id: 2, n: 3 },
        ]);
        expect(out.map((a) => a.group)).toEqual([undefined, undefined, undefined]);

        // Empty groups parameter
        out = withEntryCounts(activities, [], [
            { activity_id: 1, n: 3 },
            { activity_id: 2, n: 3 },
        ]);
        expect(out.map((a) => a.group)).toEqual([undefined, undefined, undefined]);
    });

    it('defaults missing counts to 0 and never throws on nullish input', () => {
        expect(withEntryCounts(activities, groups, [])[0].entryCount).toBe(0);
        expect(() => withEntryCounts([], [], [])).not.toThrow();
    });
});

describe('filterActivitiesByQuery', () => {
    const activities = [
        { name: 'Running', group: 'Activity' },
        { name: 'Reading', group: 'Activity' },
        { name: 'Gym', group: 'Emotions' }
    ];

    it('returns all on an empty / whitespace query', () => {
        expect(filterActivitiesByQuery(activities, '')).toHaveLength(3);
        expect(filterActivitiesByQuery(activities, '   ')).toHaveLength(3);
    });

    it('filters case-insensitively by name substring', () => {
        expect(filterActivitiesByQuery(activities, 'r').map((a) => a.name)).toEqual([
            'Running',
            'Reading',
        ]);
        expect(filterActivitiesByQuery(activities, 'GYM').map((a) => a.name)).toEqual(['Gym']);
    });

    it('returns empty when nothing matches', () => {
        expect(filterActivitiesByQuery(activities, 'zzz')).toEqual([]);
    });

    it('filters case-insensitively by group substring', () => {
        expect(filterActivitiesByQuery(activities, 'activity').map((a) => a.name)).toEqual([
            'Running',
            'Reading',
        ]);
        expect(filterActivitiesByQuery(activities, 'EMOTIONS').map((a) => a.name)).toEqual(['Gym']);
    });
});

describe('visibleActivities (top-N cap + search bypass)', () => {
    // Pre-ranked names (visibleActivities never re-sorts — it clamps/filters
    // the list it's given). 15 items so we straddle the default cap of 10.
    const many = Array.from({ length: 15 }, (_, i) => ({
        name: `Activity ${String(i + 1).padStart(2, '0')}`,
        group: i < 5 ? 'Group 1' : i < 10 ? 'Group 2' : 'Group 3',
    }));
    const few = many.slice(0, 4); // fewer than the cap

    it('the default cap constant is 10', () => {
        expect(DEFAULT_ACTIVITY_BROWSE_CAP).toBe(10);
    });

    it('fewer than the cap: shows all, no clamping', () => {
        const out = visibleActivities(few, { query: '', expanded: false });
        expect(out).toHaveLength(4);
        expect(out).toEqual(few);
        // ...and the affordance is hidden for a short list.
        expect(canToggleSeeAll(few.length, { query: '' })).toBe(false);
    });

    it('more than the cap (collapsed): clamps to the top 10 in order', () => {
        const out = visibleActivities(many, { query: '', expanded: false });
        expect(out).toHaveLength(10);
        expect(out).toEqual(many.slice(0, 10));
        // N in "See all (N)" is the FULL count, not the clamped one.
        expect(canToggleSeeAll(many.length, { query: '' })).toBe(true);
    });

    it('expanded: shows every activity', () => {
        const out = visibleActivities(many, { query: '', expanded: true });
        expect(out).toHaveLength(15);
        expect(out).toEqual(many);
    });

    it('a non-empty query ignores the cap entirely (collapsed): can return MORE than the cap', () => {
        // "Activity" matches all 15 even though we're collapsed — a collapsed
        // browse would have clamped to 10, so >10 results prove the cap is bypassed.
        const all = visibleActivities(many, { query: 'Activity', expanded: false });
        expect(all).toHaveLength(15);
        expect(all.length).toBeGreaterThan(DEFAULT_ACTIVITY_BROWSE_CAP);

        // And it filters correctly by substring: "Activity 1" matches only 10..15
        // ("Activity 01" contains "activity 0", not "activity 1").
        const some = visibleActivities(many, { query: 'Activity 1', expanded: false });
        expect(some.map((a) => a.name)).toEqual([
            'Activity 10',
            'Activity 11',
            'Activity 12',
            'Activity 13',
            'Activity 14',
            'Activity 15',
        ]);
    });

    it('a query returns the same set whether collapsed or expanded (cap is irrelevant while searching)', () => {
        const collapsed = visibleActivities(many, { query: 'Activity 0', expanded: false });
        const expanded = visibleActivities(many, { query: 'Activity 0', expanded: true });
        expect(collapsed).toEqual(expanded);
        expect(collapsed).toHaveLength(9); // 01..09
    });

    it('clearing the query returns to the collapsed top-10 (query + collapse interplay)', () => {
        // A search shows all matches...
        const searched = visibleActivities(many, { query: 'Activity', expanded: false });
        expect(searched).toHaveLength(15);
        // ...then clearing it (still collapsed) snaps back to the top 10.
        const cleared = visibleActivities(many, { query: '', expanded: false });
        expect(cleared).toHaveLength(10);
    });

    it('a whitespace-only query is treated as no query (cap applies)', () => {
        const out = visibleActivities(many, { query: '   ', expanded: false });
        expect(out).toHaveLength(10);
        expect(canToggleSeeAll(many.length, { query: '   ' })).toBe(true);
    });

    it('honours a custom cap and never throws on nullish / degenerate input', () => {
        expect(visibleActivities(many, { query: '', expanded: false, cap: 3 })).toHaveLength(3);
        // A non-positive cap clamps to 0 rather than slicing from the end.
        expect(visibleActivities(many, { query: '', expanded: false, cap: -5 })).toEqual([]);
        expect(() =>
            visibleActivities(null as never, { query: '', expanded: false }),
        ).not.toThrow();
        expect(visibleActivities(null as never, { query: '', expanded: false })).toEqual([]);
    });
});

describe('canToggleSeeAll', () => {
    it('is hidden while searching, even with many activities', () => {
        expect(canToggleSeeAll(50, { query: 'gym' })).toBe(false);
    });

    it('is shown only when the unfiltered total exceeds the cap', () => {
        expect(canToggleSeeAll(10, { query: '' })).toBe(false); // exactly at cap
        expect(canToggleSeeAll(11, { query: '' })).toBe(true);
        expect(canToggleSeeAll(0, { query: '' })).toBe(false);
    });

    it('respects a custom cap', () => {
        expect(canToggleSeeAll(4, { query: '', cap: 3 })).toBe(true);
        expect(canToggleSeeAll(3, { query: '', cap: 3 })).toBe(false);
    });
});
