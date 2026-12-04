/**
 * aggregateActivityCorrelation — builds per-activity with/without rows from RAW
 * joined rows, keying every entry to its LOCAL day (replacing the old SQL
 * `date(e.date)` UTC grouping). Runs under the Brisbane pin (UTC+10).
 */
import {
  aggregateActivityCorrelation,
  computeActivityCorrelation,
  type ActivityCorrelationRawRow,
} from '@/components/visualisations/transforms/activityCorrelation';
import { addDays, localIso } from '@/testing/builders';

// Helper: an entry row joined to one activity (or none).
let nextId = 1;
const row = (
  iso: string,
  mood: number,
  activity: string | null,
): ActivityCorrelationRawRow => ({
  entry_id: nextId++,
  date: iso,
  mood,
  activity_id: activity ? 1 : null,
  activity_name: activity,
});
// Two activities sharing an entry need the SAME entry_id; use this for that.
const rowMulti = (
  id: number,
  iso: string,
  mood: number,
  activityId: number,
  activityName: string,
): ActivityCorrelationRawRow => ({
  entry_id: id,
  date: iso,
  mood,
  activity_id: activityId,
  activity_name: activityName,
});

describe('aggregateActivityCorrelation', () => {
  it('is total on nullish input (the empty-rows early return must not read .length of null)', () => {
    expect(aggregateActivityCorrelation(null as never)).toEqual([]);
    expect(aggregateActivityCorrelation(undefined as never)).toEqual([]);
  });

  beforeEach(() => {
    nextId = 1;
  });

  it('splits days into with/without and averages the per-day means when perEntry is false or missing', () => {
    // "Yoga" on the 11th (mood 9) and 12th (mood 7); a no-activity entry on the
    // 13th (mood 3). Yoga: with = days {11,12} avg (9,7)=8; without = {13} = 3.
    const rows = [
      row(localIso('2026-06-11', 0), 9, 'Yoga'),
      row(localIso('2026-06-12', 0), 7, 'Yoga'),
      row(localIso('2026-06-13', 0), 3, null),
    ];
    let out = aggregateActivityCorrelation(rows);
    let yoga = out.find((r) => r.activity_name === 'Yoga')!;
    expect(yoga.avg_with).toBe(8); // (9 + 7) / 2 per-day means
    expect(yoga.avg_without).toBe(3);
    expect(yoga.count_with).toBe(2);
    expect(yoga.count_without).toBe(1);

    out = aggregateActivityCorrelation(rows, {perEntry: false});
    yoga = out.find((r) => r.activity_name === 'Yoga')!;
    expect(yoga.avg_with).toBe(8); // (9 + 7) / 2 per-day means
    expect(yoga.avg_without).toBe(3);
    expect(yoga.count_with).toBe(2);
    expect(yoga.count_without).toBe(1);
  });

  it('splits entries into with/without and averages those values perEntry is true', () => {
    // "Yoga" on the 11th (mood 9) and 12th (mood 7); a no-activity entry on the
    // 13th (mood 3). Yoga: with = days {11,12} avg (9,7)=8; without = {13} = 3.
    const rows = [
      row(localIso('2026-06-11', 6), 8, 'Yoga'),
      row(localIso('2026-06-11', 9), 9, 'Yoga'),
      row(localIso('2026-06-11', 12), 10, 'Yoga'),
      row(localIso('2026-06-12', 0), 5, 'Yoga'),
      row(localIso('2026-06-13', 0), 3, null),
    ];
    const out = aggregateActivityCorrelation(rows, {perEntry: true});
    const yoga = out.find((r) => r.activity_name === 'Yoga')!;
    expect(yoga.avg_with).toBe(8); // (9 + 7) / 2 per-day means
    expect(yoga.avg_without).toBe(3);
    expect(yoga.count_with).toBe(4);
    expect(yoga.count_without).toBe(1);
  });
  
  it('keys days LOCALLY so a backdated entry counts on its local day', () => {
    // Backdated Thursday-local-midnight entry (Wed in UTC) with an activity.
    // The activity-day set must contain 2026-06-11 (Thu), not 2026-06-10 (Wed).
    const rows = [
      row(localIso('2026-06-11', 0), 10, 'Run'), // Thu local / Wed UTC
      row(localIso('2026-06-12', 0), 4, null), // Fri, no activity
    ];
    const out = aggregateActivityCorrelation(rows);
    const run = out.find((r) => r.activity_name === 'Run')!;
    // Run's "with" day is the local Thursday (mood 10); "without" is Friday (4).
    expect(run.avg_with).toBe(10);
    expect(run.avg_without).toBe(4);
    expect(run.count_with).toBe(1);
    expect(run.count_without).toBe(1);
  });

  it('de-dupes an entry that carries multiple activities (avg_with counts it once) when perEntry is false or missing', () => {
    // One entry on the 11th (mood 8) with BOTH Yoga and Run; one no-activity
    // entry on the 12th (mood 2). day_avg for the 11th must be 8 (not 16/2).
    const rows = [
      rowMulti(100, localIso('2026-06-11', 0), 8, 1, 'Yoga'),
      rowMulti(100, localIso('2026-06-11', 0), 8, 2, 'Run'),
      row(localIso('2026-06-12', 0), 2, null),
    ];
    let out = aggregateActivityCorrelation(rows);
    let yoga = out.find((r) => r.activity_name === 'Yoga')!;
    let run = out.find((r) => r.activity_name === 'Run')!;
    // Both have the 11th as their only "with" day (avg 8) and the 12th as
    // "without" (avg 2).
    expect(yoga.avg_with).toBe(8);
    expect(yoga.avg_without).toBe(2);
    expect(run.avg_with).toBe(8);
    expect(run.avg_without).toBe(2);

    out = aggregateActivityCorrelation(rows, {perEntry: false});
    yoga = out.find((r) => r.activity_name === 'Yoga')!;
    run = out.find((r) => r.activity_name === 'Run')!;
    // Both have the 11th as their only "with" day (avg 8) and the 12th as
    // "without" (avg 2).
    expect(yoga.avg_with).toBe(8);
    expect(yoga.avg_without).toBe(2);
    expect(run.avg_with).toBe(8);
    expect(run.avg_without).toBe(2);
  });

  it('de-duplicates an entry that carries multiple activities (avg_with counts it always) when perEntry is true', () => {
    // One entry on the 11th (mood 8) with BOTH Yoga and Run; one no-activity
    // entry on the 12th (mood 2). day_avg for the 11th must be 8 (not 16/2).
    const rows = [
      rowMulti(100, localIso('2026-06-11', 0), 8, 1, 'Yoga'),
      rowMulti(100, localIso('2026-06-11', 0), 8, 2, 'Run'),
      row(localIso('2026-06-12', 0), 2, null),
    ];
    let out = aggregateActivityCorrelation(rows, {perEntry: true});
    let yoga = out.find((r) => r.activity_name === 'Yoga')!;
    let run = out.find((r) => r.activity_name === 'Run')!;
    expect(yoga.avg_with).toBe(8);
    expect(yoga.avg_without).toBe(2);
    expect(run.avg_with).toBe(8);
    expect(run.avg_without).toBe(2);

    out = aggregateActivityCorrelation(rows, {perEntry: false});
    yoga = out.find((r) => r.activity_name === 'Yoga')!;
    run = out.find((r) => r.activity_name === 'Run')!;
    // Both have the 11th as their only "with" day (avg 8) and the 12th as
    // "without" (avg 2).
    expect(yoga.avg_with).toBe(8);
    expect(yoga.avg_without).toBe(2);
    expect(run.avg_with).toBe(8);
    expect(run.avg_without).toBe(2);
  });

  it('same-day with and without entries work properly in daily average mode', () => {
    const rows = [
      row(localIso('2026-06-11', 8), 8, 'Work'),
      row(localIso('2026-06-11', 20), 4, null),
      row(localIso('2026-06-12', 0), 6, null),
    ];
    const work = aggregateActivityCorrelation(rows, {perEntry: false})
      .find((r) => r.activity_name === 'Work')!;
    expect(work.avg_with).toBe(6); // day-1 average (8+4)/2
    expect(work.avg_without).toBe(6); // day-2 average
    expect(work.count_with).toBe(1); // one day with activity
    expect(work.count_without).toBe(1); // one day without
  });

  it('same-day with and without entries work properly in per entry mode', () => {
    const rows = [
      row(localIso('2026-06-11', 8), 8, 'Work'),
      row(localIso('2026-06-11', 20), 4, null),
      row(localIso('2026-06-12', 0), 6, null),
    ];
    const work = aggregateActivityCorrelation(rows, {perEntry: true})
      .find((r) => r.activity_name === 'Work')!;
    expect(work.avg_with).toBe(8);
    expect(work.avg_without).toBe(5);
    expect(work.count_with).toBe(1); // number of entries
    expect(work.count_without).toBe(2); // numer of entries
  });

  it('flows through computeActivityCorrelation gate end-to-end', () => {
    // Build 6 with-days and 6 without-days for "Walk" so it clears MIN_SAMPLES.
    const rows: ActivityCorrelationRawRow[] = [];
    for (let d = 1; d <= 6; d++) rows.push(row(localIso(addDays('2026-06-01', d - 1), 0), 8, 'Walk'));
    for (let d = 7; d <= 12; d++) rows.push(row(localIso(addDays('2026-06-01', d - 1), 0), 4, null));
    const { meaningful } = computeActivityCorrelation(aggregateActivityCorrelation(rows));
    const walk = meaningful.find((r) => r.activity_name === 'Walk');
    expect(walk).toBeDefined();
    expect(walk!.delta).toBeCloseTo(4, 5); // 8 - 4
    expect(walk!.isMeaningful).toBe(true);
  });

  it('never throws on degenerate input', () => {
    expect(aggregateActivityCorrelation([])).toEqual([]);
    expect(
      aggregateActivityCorrelation([
        { entry_id: 1, date: 'bad', mood: 5, activity_id: 1, activity_name: 'X' } as any,
      ]),
    ).toEqual([]);
  });
});
