import { now } from '@/lib/clock';

/**
 * Screens SoulSync itself opens on top of the app and comes back from: the
 * share sheet for a backup, the file picker for a restore, the camera and the
 * photo picker for an entry, the Health Connect permission screen. Android
 * reports them as "the app went to the background", which would lock the app
 * lock (context/AppLock.tsx) every time someone attaches a photo.
 *
 * So the lock gives such a screen a short grace: back within
 * EXTERNAL_SCREEN_GRACE_MS of leaving, nothing locks; later, it locks as on
 * any return. Screenshots and the app-switcher preview stay blocked
 * throughout (FLAG_SECURE). Links that open another app (a browser) are not
 * wrapped: that is leaving SoulSync.
 */
export const EXTERNAL_SCREEN_GRACE_MS = 30_000;

let open = 0;

/** Run `show` (which opens such a screen and resolves when it closes) with the grace. */
export async function withExternalScreen<T>(show: () => Promise<T>): Promise<T> {
    open += 1;
    try {
        return await show();
    } finally {
        open -= 1;
    }
}

/** Whether one of those screens is open right now (read by the lock on "background"). */
export function externalScreenOpen(): boolean {
    return open > 0;
}

/** Whether a return at `nowMs` after leaving at `leftAtMs` is within the grace. */
export function withinGrace(leftAtMs: number, nowMs: number = now().getTime()): boolean {
    const away = nowMs - leftAtMs;
    // A clock set back reads as negative: no grace.
    return away >= 0 && away <= EXTERNAL_SCREEN_GRACE_MS;
}
