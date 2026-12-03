/**
 * Distress wipe: WHAT it erases, pure (unit-tested in __tests__/distressScope.test.ts).
 *
 * The user picks one of two modes (Settings > App lock > Technical details),
 * stored in user_settings as `distress_wipe_scope`. Device-only: never
 * restored from a backup.
 *
 *   - 'private' (default): notes, photos, stars, own activities and groups, the
 *     recycle bin, health data, reminder names, the saved backup key and
 *     leftover files. Every logged day keeps its date, time, mood score and
 *     default activities, so the journal still looks used.
 *   - 'everything': the above plus every entry and score, like a fresh install.
 *
 * WHEN it fires: when the distress PIN is typed (context/AppLock.tsx). The
 * categories below are how databases/distressWipe.ts splits the work.
 */

export const DISTRESS_CATEGORIES = [
    'notes',
    'photos',
    'stars',
    'customActivities',
    'recycleBin',
    'health',
    'reminderNames',
    'backupKey',
    'leftoverFiles',
    // Only in 'everything': together with the above they empty the journal.
    'defaultActivityLinks',
    'entries',
] as const;
export type DistressCategory = (typeof DISTRESS_CATEGORIES)[number];
export type DistressScope = Record<DistressCategory, boolean>;

export const DISTRESS_MODES = ['private', 'everything'] as const;
export type DistressMode = (typeof DISTRESS_MODES)[number];
export const DEFAULT_DISTRESS_MODE: DistressMode = 'private';

/** Categories only 'everything' erases: they are what makes the journal look real. */
const EVERYTHING_ONLY: readonly DistressCategory[] = ['defaultActivityLinks', 'entries'];

export function scopeFor(mode: DistressMode): DistressScope {
    return Object.fromEntries(
        DISTRESS_CATEGORIES.map(c => [c, mode === 'everything' || !EVERYTHING_ONLY.includes(c)])
    ) as DistressScope;
}

/** The default: erase everything private, keep a believable journal. */
export const DEFAULT_DISTRESS_SCOPE: DistressScope = scopeFor(DEFAULT_DISTRESS_MODE);

/** Read the stored mode. Anything unknown reads as the default. */
export function parseDistressMode(raw: unknown): DistressMode {
    return raw === 'everything' ? 'everything' : DEFAULT_DISTRESS_MODE;
}
