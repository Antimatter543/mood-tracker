// chartUtils.ts
//
// Shared chart helpers. The chart-kit era's `useChartConfig`, `alternativeConfigs`,
// `CHART_PADDING` and `SCREEN_WIDTH` were deleted with the library: every chart
// now MEASURES its width via onLayout and themes itself directly, and leaving a
// `SCREEN_WIDTH - padding` constant lying around is an invitation for the next
// chart to guess its size again.
import { localDateString } from '@/databases/dateHelpers';
import { formatDate, type DateFormatPref } from '@/lib/dateFormat';
import { processColor } from 'react-native';

/**
 * Parses any valid CSS color definition into a `{a, r, g, b}` quad. Returns
 * null for non-parseable values.
 */
export const parseColor = (color: string): { r: number, g: number, b: number, a: number } | null => {
    const converted = processColor(color);
    if (typeof converted === 'number') {
        // Convert the components using unsigned SHR operation
        return {
            a: (converted & 0xFF000000) >>> 24,
            r: (converted & 0x00FF0000) >>> 16,
            g: (converted & 0x0000FF00) >>> 8,
            b: (converted & 0x000000FF) >>> 0,
        };
    }
    else
        return null;
};

/**
 * Alpha-blends foreground `color` over `background` color, returning the resulting color as an rgb string.
 * 
 * @param color 
 * @param background 
 * @returns alpha-blended color of `color` over `background`, or `color` if either fails to parse
 */
export const alphaBlend = (color: string, background: string): string => {
    const fg = parseColor(color);
    const bg = parseColor(background);
    if (!fg || !bg) return color; // fallback to original color if parsing fails
    
    const alpha = fg.a / 255;
    const r = Math.round(fg.r * alpha + bg.r * (1 - alpha));
    const g = Math.round(fg.g * alpha + bg.g * (1 - alpha));
    const b = Math.round(fg.b * alpha + bg.b * (1 - alpha));
    return `rgb(${r}, ${g}, ${b})`;
}

// The last 7 LOCAL days (today + the 6 before it), oldest first, as
// "YYYY-MM-DD". Keyed via localDateString — NOT `toISOString().split('T')[0]`,
// which returns the UTC day and would name the wrong day for users east/west of
// UTC near local midnight (the same day-keying bug class fixed across the
// visualisations). Day-keying in this app always goes through localDateString.
export const getLast7Days = (now: Date) =>
    [...Array(7)].map((_, i) => {
        const d = new Date(now.getTime());
        d.setDate(d.getDate() - i);
        return localDateString(d);
    }).reverse();

/**
 * Short weekday name ("Sun") for a local `YYYY-MM-DD` day key. Goes through the
 * date-format authority like every other label, so under an explicit
 * `date_format` it is English rather than whatever the device locale says, and
 * the day key parses as LOCAL midnight (a bare `new Date('YYYY-MM-DD')` is UTC
 * midnight, which names the previous weekday west of UTC).
 *
 * `pref` is REQUIRED (no default on purpose): a defaulted preference would let a
 * new call site silently skip the setting.
 */
export const formatDayLabel = (date: string, pref: DateFormatPref) =>
    formatDate(date, pref, 'weekdayShort');

/**
 * Interpolates missing values in a data array and tracks which indices were originally null.
 * Linear interpolation is used to estimate values between existing data points.
 *
 * Behaviour at the edges:
 *  - Leading nulls (no earlier value to anchor): carried forward from the
 *    first known value. Previously left as 0, which rendered as "mood 0" and
 *    silently looked like a real low day — bug fixed here.
 *  - Trailing nulls (no later value): carried backward from the last known
 *    value. Same rationale.
 *  - All nulls: zeros are emitted, but every index is in `nullIndices` so the
 *    renderer can render those dots as "missing".
 *
 * The caller is responsible for using `nullIndices` to colour interpolated
 * points distinctly (e.g. red), so users don't mistake the interpolation for
 * recorded data.
 *
 * @param dataArray - Array of numbers and/or null values to be interpolated
 * @returns An object containing:
 *          - data: Array of numbers with null values replaced by interpolated values
 *          - nullIndices: Array of indices where null values were originally located
 *
 * @example
 * const result = interpolateData([1, null, 3, null, 5]);
 * // returns { data: [1, 2, 3, 4, 5], nullIndices: [1, 3] }
 */
export const interpolateData = (dataArray: (number | null)[]) => {
    const result = dataArray.map(val => (typeof val === 'number' ? val : 0));
    const nullIndices: number[] = [];

    for (let i = 0; i < dataArray.length; i++) {
        if (dataArray[i] === null) {
            nullIndices.push(i);

            // Walk backwards to find the most recent non-null value.
            let prevValue: number | null = null;
            let prevIndex = i - 1;
            while (prevIndex >= 0 && prevValue === null) {
                prevValue = dataArray[prevIndex];
                if (prevValue === null) prevIndex--;
            }

            // Walk forwards to find the next non-null value.
            let nextValue: number | null = null;
            let nextIndex = i + 1;
            while (nextIndex < dataArray.length && nextValue === null) {
                nextValue = dataArray[nextIndex];
                if (nextValue === null) nextIndex++;
            }

            if (prevValue !== null && nextValue !== null) {
                // Bracketed: linear interpolation.
                const gap = nextIndex - prevIndex;
                const step = (nextValue - prevValue) / gap;
                result[i] = prevValue + step * (i - prevIndex);
            } else if (prevValue !== null) {
                // Trailing null: carry forward (was 0 before — silently wrong).
                result[i] = prevValue;
            } else if (nextValue !== null) {
                // Leading null: carry backward.
                result[i] = nextValue;
            }
            // else: all-null array — leave as 0; nullIndices covers it.
        }
    }
    return { data: result, nullIndices };
};

/**
 * True when a day-window array carries no real data (every slot is null) — i.e.
 * the user has no entries in that window. The Home weekly chart uses this to
 * decide whether to render a calm empty placeholder instead of a flat,
 * red-interpolated line that looks like an error.
 *
 * An empty array (`[]`) also counts as "empty" — there is nothing to plot.
 */
export const isWeekEmpty = (data: (number | null)[]): boolean =>
    data.every((v) => v === null);