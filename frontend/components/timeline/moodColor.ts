// moodColor.ts
//
// The canonical mood -> color mapping for the app. Originally lived inline in
// `components/visualisations/CustomHeatMap.tsx` (`getMoodColor` + a local
// `hexToRgba`); extracted here so the Timeline and the Heatmap render mood with
// the EXACT same scale (no second palette) and so the ramp is unit-testable.
//
// Convention (matches the heatmap's "darker = higher mood" subtitle): a mood is
// normalized to 0..1 (mood/10) and mapped to the active theme accent at an
// opacity ramp from 0.2 (low) to 1.0 (high). The accent comes from the theme,
// so all five themes (dark/light/cherry/midnight/forest) stay consistent for
// free — there is no hardcoded green here.

import { alphaBlend, parseColor } from '../visualisations/chartUtils';

/** Min/max alpha of the accent ramp. Mirrors the heatmap's 0.2..1.0. */
export const MOOD_COLOR_MIN_ALPHA = 0.2;
export const MOOD_COLOR_MAX_ALPHA = 1.0;

/** Fallback RGBA if the accent color isn't a parseable. */
const ACCENT_FALLBACK = { r: 76, g: 175, b: 80, a: 255 }; // the default green accent

/**
 * The active accent as an `{a,r,g,b}` quad, with the shared fallback for a
 * non-parseable accent. Exported so the chart gradient builder tints from the
 * SAME rgb (and the same fallback) this ramp does, one accent authority, not two.
 */
export const moodAccentRgb = (accent: string): { r: number, g: number, b: number, a: number } => {
    return parseColor(accent) ?? ACCENT_FALLBACK;
}

/**
 * The ramp's ALPHA for a mood, `MIN_ALPHA + (clamp(mood,0,10)/10) * span`.
 *
 * Split out of {@link moodColor} so the vertical chart gradient can build its
 * stops from the same curve without re-deriving it (and without parsing the
 * alpha back out of an rgba string). Non-finite / null moods have no place on
 * the ramp at all, so they are not this function's concern, `moodColor` still
 * short-circuits those to `emptyColor` before ever calling here.
 */
export const moodAlpha = (mood: number): number => {
    const clamped = Math.min(10, Math.max(0, mood));
    const intensity = clamped / 10; // 0..1
    const alpha =
        MOOD_COLOR_MIN_ALPHA +
        intensity * (MOOD_COLOR_MAX_ALPHA - MOOD_COLOR_MIN_ALPHA);
    // Round to 3dp so the output is stable/snapshot-friendly.
    return Math.round(alpha * 1000) / 1000;
};

/**
 * Alpha value for a mood, linearly interpolated and mirrored around mood of 5,
 * so that values closer to 5 get `minAlpha` and values 0 and 10 get `maxAlpha`.
 */
export const mirroredMoodAlpha = (mood: number, minAlpha: number=MOOD_COLOR_MIN_ALPHA,
            maxAlpha: number=MOOD_COLOR_MAX_ALPHA): number => {
    if (!Number.isFinite(mood)) return minAlpha;

    const clamped = Math.min(10, Math.max(0, mood));
    const fromCenter = Math.abs(clamped - 5) / 5; // 0..1
    const alpha = minAlpha + fromCenter * (maxAlpha - minAlpha);
    // Round to 3dp so the output is stable/snapshot-friendly.
    return Math.round(alpha * 1000) / 1000;
};

/**
 * Map a mood (0..10) to an accent-tinted rgba string.
 *
 * - `mood === null` (or non-finite) -> the supplied `emptyColor` (a muted
 *   surface tint), so "no entry"/degenerate values never render as a vivid 0.
 * - Otherwise: `rgba(accent, 0.2 + (clamp(mood,0,10)/10) * 0.8)`.
 *
 * @param mood        mood value, or null for "no data".
 * @param accent      the active theme accent as CSS color definition.
 * @param emptyColor  color to return when `mood` is null/non-finite. Defaults
 *                    to fully-transparent so callers that don't pass one get a
 *                    no-op rather than a surprise color.
 */
export const moodColor = (
    mood: number | null | undefined,
    accent: string,
    emptyColor = 'transparent',
    withAlpha = false,
): string => {
    if (mood === null || mood === undefined || !Number.isFinite(mood)) {
        return emptyColor;
    }

    const rgb = moodAccentRgb(accent);
    const alpha = (withAlpha ? (rgb.a / 255) : 1) * moodAlpha(mood);
    return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
};

/**
 * Bar chart bar color for a mood. Uses `moodColor` but alpha-blends the color with
 * the chart `background` color so the bar is fully opaque to fill over the gridlines,
 * while taking the mood value alpha into account.
 */
export const moodBarColor = (
    mood: number | null | undefined,
    accent: string, emptyColor = 'transparent',
    background: string, withAlpha = true,
): string => {
    const color = moodColor(mood, accent, emptyColor, withAlpha);
    return alphaBlend(color, background);
};

/**
 * Map a mood (0..10) to an tinted rgba string, where the accent color (`highColor`)
 * is used for higher moods (> 4) and the low color (`lowColor`) is used for lower
 * moods (<= 4). Alpha channel is also mirrored around mood of 5, so that values
 * closer to 5 get `minAlpha` and values 0 and 10 get `maxAlpha`.
 *
 * @param mood        mood value, or null for "no data".
 * @param highColor   the active theme accent as CSS color definition, used for moods > 4.
 * @param lowColor    the low mood color as CSS color definition, used for moods <= 4.
 * @param emptyColor  color to return when `mood` is null/non-finite. Defaults
 *                    to fully-transparent so callers that don't pass one get a
 *                    no-op rather than a surprise color.
 * @param withAlpha   whether to include the alpha from the `highColor` or `lowColor`; 
 *                    false, the alpha is determined only by the mood value.
 */
export const mirroredMoodColor = (
    mood: number | null | undefined,
    highColor: string, lowColor: string,
    emptyColor = 'transparent',
    minAlpha = MOOD_COLOR_MIN_ALPHA,
    maxAlpha = MOOD_COLOR_MAX_ALPHA,
    withAlpha = false,
): string => {
    if (mood === null || mood === undefined || !Number.isFinite(mood)) {
        return emptyColor;
    }

    const rgb = mood > 4 ? moodAccentRgb(highColor) : moodAccentRgb(lowColor);
    const alpha = (withAlpha ? (rgb.a / 255) : 1) * mirroredMoodAlpha(mood, minAlpha, maxAlpha);
    return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
};

/**
 * Color to be used for low moods (<= 4) across charts: gridlines, low bands,
 * negative deltas, low dots. Low part of the mood coloring as low moods read
 * as "bad" in red, high moods as the accent theme's accent color (or green)
 * The color is dark/light theme aware.
 */
export const lowMoodColor = (isDark: boolean): string => (isDark ? '#FF8A80' : '#E57373');
