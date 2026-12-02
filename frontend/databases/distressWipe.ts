import { SQLiteDatabase } from 'expo-sqlite';
// Classic function API, as in mediaHelpers.ts (see the note there).
import * as FileSystem from 'expo-file-system/legacy';
import { initialActivities, initialActivityGroups } from '@/components/seedData';
import { MEDIA_DIR } from '@/databases/mediaHelpers';
import { withWriteLock, withWriteTransaction } from '@/databases/writeTransaction';
import { parseReminders, serializeReminders } from '@/lib/reminders';
import { clearBackupPassword } from '@/lib/backupKeyStore';
import { disconnect as revokeHealthConnect } from '@/lib/healthConnect';
import { dismissPresentedNotifications } from '@/lib/notifications';
import { DEFAULT_DISTRESS_SCOPE, DistressScope } from '@/lib/distressScope';
import {
    HEALTH_DAILY_SYNC_SETTING_KEY,
    HEALTH_LAST_SYNCED_SETTING_KEY,
    HEALTH_OPT_IN_SETTING_KEY,
} from '@/lib/healthConnectConfig';

/**
 * The DISTRESS WIPE: strip the journal down to what is believable and harmless.
 *
 * Fired by the app lock (context/AppLock.tsx) when the DISTRESS PIN is typed.
 * The use case: someone forces
 * you to unlock SoulSync, you type the distress PIN, the app opens normally,
 * and what they see is a real, plausible mood history with nothing private in it.
 *
 * The rule: remove EVERYTHING that could incriminate (anything typed,
 * photographed or made up by the user, health data, and the key that opens the
 * user's backups); keep the rest, so the journal stays as full and lived-in as
 * it was. 200 logged days stay 200 logged days.
 *
 * Two more categories, OFF by default, go further: `defaultActivityLinks`
 * (each day keeps only its score) and `entries` (every entry and score: an
 * empty journal, like a fresh install; the default activity catalogue stays,
 * as it does on a fresh install).
 *
 * What SURVIVES (with the default selection):
 *   - EVERY live entry: its date, time and mood score,
 *   - its links to the DEFAULT activities (the seed catalogue in
 *     components/seedData.ts, matched by activity name AND group name), i.e.
 *     the general mood / sleep / social picture of each day,
 *   - the default groups/activities themselves, the display settings, every
 *     reminder's time and on/off state, the app lock.
 *
 * What is DESTROYED (each line below is a category of lib/distressScope.ts the
 * user can turn off in Settings; by default all are on):
 *   - every note (entries.notes -> NULL) and every star (which days mattered),
 *   - every photo: the entry_media rows AND the files on disk,
 *   - every custom activity and custom group (their NAMES can be the most
 *     revealing thing in the app), and every entry link to them; a renamed or
 *     moved default counts as custom,
 *   - every reminder's own name (back to the default label),
 *   - ALL health data (health_metrics), with Health Connect sync switched off
 *     so the next open does not fetch it again,
 *   - the recycle bin (binned entries still carry the notes the user deleted),
 *   - the stored backup-encryption key: with it, this phone opens the user's
 *     encrypted backups WITHOUT the password, so a restored cloud backup would
 *     bring everything back. Encryption is off afterwards; the password
 *     itself was never stored,
 *   - leftover plain-text backup files the export wrote into the app's
 *     documents folder, and the picker caches,
 *   - the choice of what to erase (`distress_wipe_scope` -> the default), in
 *     the same transaction. The distress PIN itself lives in SecureStore and
 *     is deleted right after this commits (context/AppLock.tsx): if the app
 *     dies in between, the PIN stays armed and a second use wipes again,
 *     which is the safe way round.
 *
 * Outside the app's own data (after the app opens, runDistressCleanup): the
 * Health Connect grant is revoked like Settings > Turn off does, and reminders
 * already shown in the notification shade are dismissed (they carry the old
 * reminder name). Log lines never name the distress PIN.
 *
 * Forensics: `PRAGMA secure_delete` (on before the wipe) zeroes freed space,
 * then a VACUUM + WAL checkpoint (TRUNCATE) rewrite the file, so the old notes are not
 * recoverable from free pages or the WAL. Both are best-effort: the logical
 * wipe has already committed atomically when they run.
 *
 * DB contract (databases/CLAUDE.md): one `withWriteTransaction`, statements on
 * `txn` only; the photo paths are captured BEFORE the write and unlinked AFTER
 * commit, like the bin purge; secure_delete is set OUTSIDE the transaction.
 */

/** Separator for the "group\u001factivity" match keys (cannot occur in a typed name). */
const KEY_SEP = '\u001f';

/** Name the original Social > "Event" seed was renamed to by migration 6. */
const RENAMED_SEED_ACTIVITIES: Array<{ group: string; name: string }> = [
    { group: 'Social', name: 'Social event' },
];

/**
 * The default activities as "group name + SEP + activity name" keys. Matching on
 * BOTH names means a custom activity that happens to share a default's name in
 * a different (custom) group is still treated as custom.
 */
export function defaultActivityKeys(): string[] {
    const keys = initialActivities.map(a => {
        const group = initialActivityGroups[a.group_id - 1]?.name ?? '';
        return `${group}${KEY_SEP}${a.name}`;
    });
    for (const r of RENAMED_SEED_ACTIVITIES) keys.push(`${r.group}${KEY_SEP}${r.name}`);
    return Array.from(new Set(keys));
}

/** The default group names (components/seedData.ts). */
export function defaultGroupNames(): string[] {
    return initialActivityGroups.map(g => g.name);
}

/** Whether a file in the app's documents folder is a backup the export left behind. */
export function isLeftoverBackupFile(name: string): boolean {
    return /^mood_tracker_export_.*\.json$/.test(name);
}

export type DistressWipeSummary = {
    notesCleared: number;
    starsCleared: number;
    photosRemoved: number;
    customActivitiesRemoved: number;
    customGroupsRemoved: number;
    binnedEntriesPurged: number;
    healthDaysRemoved: number;
    activityLinksRemoved: number;
    entriesRemoved: number;
    /** The new `reminders` setting value when labels were blanked, else null. */
    reminders: string | null;
};

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/**
 * The database half of the wipe. Atomic: either every statement commits or
 * nothing changes. Returns what it removed plus the photo files to unlink.
 */
export async function wipeSensitiveData(
    db: SQLiteDatabase,
    scope: DistressScope = DEFAULT_DISTRESS_SCOPE
): Promise<DistressWipeSummary & { mediaFiles: string[] }> {
    // Pre-read on the read connection (allowed before the callback, per the
    // contract): every photo path, binned or live, is going away.
    // Photos of binned entries go with the bin even when photos are kept, and
    // every photo goes with its entry when all entries go.
    const mediaRows = scope.photos || scope.entries
        ? await db.getAllAsync<{ file_path: string }>('SELECT file_path FROM entry_media')
        : scope.recycleBin
          ? await db.getAllAsync<{ file_path: string }>(
                `SELECT file_path FROM entry_media
                 WHERE entry_id IN (SELECT id FROM entries WHERE deleted_at IS NOT NULL)`
            )
          : [];
    const mediaFiles = mediaRows.map(r => r.file_path);

    // secure_delete zeroes the space the deletes and the NULLed notes free,
    // inside the same transaction. Per connection, set OUTSIDE a transaction;
    // left on for the write connection afterwards, which only costs a little
    // write speed on later deletes.
    await withWriteLock(conn => conn.execAsync('PRAGMA secure_delete = ON;'));

    const activityKeys = defaultActivityKeys();
    const groupNames = defaultGroupNames();

    const summary = await withWriteTransaction(async (txn) => {
        const changes = async (sql: string, params: (string | number)[] = []) =>
            (await txn.runAsync(sql, params)).changes;

        const none = 0;

        // The bin first: binned entries keep their notes and photos until purged.
        // Child rows are deleted explicitly (not only by FK cascade), so the wipe
        // is complete even on a connection where foreign_keys is off.
        let binnedEntriesPurged = none;
        if (scope.recycleBin) {
            await txn.runAsync(
                `DELETE FROM entry_activities
                 WHERE entry_id IN (SELECT id FROM entries WHERE deleted_at IS NOT NULL)`
            );
            await txn.runAsync(
                `DELETE FROM entry_media
                 WHERE entry_id IN (SELECT id FROM entries WHERE deleted_at IS NOT NULL)`
            );
            binnedEntriesPurged = await changes('DELETE FROM entries WHERE deleted_at IS NOT NULL');
        }

        const photosRemoved = scope.photos ? await changes('DELETE FROM entry_media') : none;

        const notesCleared = scope.notes
            ? await changes('UPDATE entries SET notes = NULL WHERE notes IS NOT NULL')
            : none;
        const starsCleared = scope.stars
            ? await changes('UPDATE entries SET starred_at = NULL WHERE starred_at IS NOT NULL')
            : none;

        // Custom activities: anything whose (group name, activity name) pair is
        // not in the default catalogue. Links go first, then the activities.
        let customActivitiesRemoved = none;
        let customGroupsRemoved = none;
        if (scope.customActivities) {
            const customActivityWhere = `
                id NOT IN (
                    SELECT a.id FROM activities a
                    JOIN activity_groups g ON g.id = a.group_id
                    WHERE g.name || '${KEY_SEP}' || a.name IN (${placeholders(activityKeys.length)})
                )`;
            await txn.runAsync(
                `DELETE FROM entry_activities WHERE activity_id IN (
                    SELECT id FROM activities WHERE ${customActivityWhere}
                )`,
                activityKeys
            );
            customActivitiesRemoved = await changes(
                `DELETE FROM activities WHERE ${customActivityWhere}`,
                activityKeys
            );
            // Custom groups are empty by now (their activities were all custom).
            customGroupsRemoved = await changes(
                `DELETE FROM activity_groups WHERE name NOT IN (${placeholders(groupNames.length)})`,
                groupNames
            );
            // Links to activities that no longer exist at all (belt and braces).
            await txn.runAsync(
                'DELETE FROM entry_activities WHERE activity_id NOT IN (SELECT id FROM activities)'
            );
        }

        // Reminder NAMES are typed by the user ("take meds"): blank them, keep
        // each reminder's time and on/off state.
        let reminders: string | null = null;
        if (scope.reminderNames) {
            const reminderRow = await txn.getFirstAsync<{ value: string }>(
                `SELECT value FROM user_settings WHERE key = 'reminders'`
            );
            if (reminderRow) {
                const list = parseReminders(reminderRow.value);
                if (list.some(r => r.label !== '')) {
                    reminders = serializeReminders(list.map(r => ({ ...r, label: '' })));
                    await txn.runAsync(
                        `UPDATE user_settings SET value = ? WHERE key = 'reminders'`,
                        [reminders]
                    );
                }
            }
        }

        // Health data goes completely, and the sync that would refill it is off.
        let healthDaysRemoved = none;
        if (scope.health) {
            healthDaysRemoved = await changes('DELETE FROM health_metrics');
            await txn.runAsync(
                `INSERT OR REPLACE INTO user_settings (key, value) VALUES (?, 'false'), (?, 'false')`,
                [HEALTH_OPT_IN_SETTING_KEY, HEALTH_DAILY_SYNC_SETTING_KEY]
            );
            // The same end state as Settings > Health Connect > Turn off ('' = never synced).
            await txn.runAsync(
                'INSERT OR REPLACE INTO user_settings (key, value) VALUES (?, ?)',
                [HEALTH_LAST_SYNCED_SETTING_KEY, '']
            );
        }

        // Off by default: each day keeps only its score.
        const activityLinksRemoved = scope.defaultActivityLinks
            ? await changes('DELETE FROM entry_activities')
            : none;

        // Off by default: the whole journal, like a fresh install. Child rows
        // first, explicitly (no reliance on FK cascades).
        let entriesRemoved = none;
        if (scope.entries) {
            await txn.runAsync('DELETE FROM entry_activities');
            await txn.runAsync('DELETE FROM entry_media');
            entriesRemoved = await changes('DELETE FROM entries');
        }

        // The choice of what to erase goes back to the default in the same
        // transaction: "Everything" left behind in Technical details would show
        // the option had been set up.
        await txn.runAsync(
            `INSERT OR REPLACE INTO user_settings (key, value) VALUES ('distress_wipe_scope', 'private')`
        );
        // And the file cleanup is owed from this commit on: if the app dies
        // before runDistressCleanup finishes, the next start finishes it.
        await txn.runAsync(
            `INSERT OR REPLACE INTO user_settings (key, value) VALUES (?, ?)`,
            [DISTRESS_CLEANUP_KEY, JSON.stringify({ scope, at: Date.now() } satisfies PendingCleanup)]
        );

        return {
            notesCleared,
            starsCleared,
            photosRemoved,
            customActivitiesRemoved,
            customGroupsRemoved,
            binnedEntriesPurged,
            healthDaysRemoved,
            activityLinksRemoved,
            entriesRemoved,
            reminders,
        };
    });

    return { ...summary, mediaFiles };
}

/**
 * Overwrite freed pages and fold the WAL back into a freshly rewritten file, so
 * deleted notes are not recoverable from the database file. Runs on the write
 * connection, outside any transaction (VACUUM cannot run inside one). Never
 * throws: the logical wipe has already committed.
 */
export async function scrubDatabaseFile(): Promise<void> {
    try {
        await withWriteLock(async (conn) => {
            await conn.execAsync('VACUUM;');
            await conn.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
        });
    } catch (e) {
        console.warn('[db] scrub failed:', e);
    }
}

/** Forget the stored backup key (see the header). Never throws. */
export async function wipeBackupKey(): Promise<void> {
    try {
        await clearBackupPassword();
    } catch (e) {
        console.warn('[backup] key removal failed:', e);
    }
}

/** Delete one path, swallowing every error (a wipe must never stop half-way on IO). */
async function deleteQuietly(path: string): Promise<void> {
    try {
        await FileSystem.deleteAsync(path, { idempotent: true });
    } catch {
        // already gone or not ours
    }
}

/** user_settings key: a committed wipe whose file cleanup has not finished yet. */
export const DISTRESS_CLEANUP_KEY = 'distress_cleanup_pending';
type PendingCleanup = { scope: DistressScope; at: number };

/**
 * Photo files nobody references any more: every file in the media folder with
 * no entry_media row, except one written after `notAfterMs` (a photo the next
 * user attached since; its row may not exist yet).
 */
async function deleteUnreferencedMedia(db: SQLiteDatabase, notAfterMs: number): Promise<void> {
    let names: string[];
    try {
        names = await FileSystem.readDirectoryAsync(MEDIA_DIR);
    } catch {
        return; // no media folder: nothing to sweep
    }
    const rows = await db.getAllAsync<{ file_path: string }>('SELECT file_path FROM entry_media');
    const referenced = new Set(rows.map(r => r.file_path.split('/').pop()));
    for (const name of names) {
        if (referenced.has(name)) continue;
        const path = `${MEDIA_DIR}${name}`;
        try {
            const info = await FileSystem.getInfoAsync(path);
            const modifiedMs = info.exists && 'modificationTime' in info && info.modificationTime
                ? info.modificationTime * 1000
                : 0;
            if (modifiedMs > notAfterMs) continue;
        } catch {
            // unknown age: an unreferenced file all the same
        }
        await deleteQuietly(path);
    }
}

/**
 * The file half of the wipe: the photos (by path, then any other file the media
 * folder holds that no row references), plain backup files the export left in
 * the documents folder, and the picker caches.
 */
export async function wipeSensitiveFiles(
    db: SQLiteDatabase,
    mediaFiles: string[],
    scope: DistressScope = DEFAULT_DISTRESS_SCOPE,
    wipedAtMs: number = Date.now()
): Promise<void> {
    for (const f of mediaFiles) await deleteQuietly(f);
    // Only when this wipe removed photo rows: with photos and the bin kept,
    // the media folder is not touched at all.
    if (scope.photos || scope.recycleBin || scope.entries) await deleteUnreferencedMedia(db, wipedAtMs);
    if (!scope.leftoverFiles) return;

    const docs = FileSystem.documentDirectory;
    if (docs) {
        try {
            const names = await FileSystem.readDirectoryAsync(docs);
            for (const name of names) {
                if (isLeftoverBackupFile(name)) await deleteQuietly(`${docs}${name}`);
            }
        } catch {
            // unreadable documents folder: nothing more we can do
        }
    }

    const cache = FileSystem.cacheDirectory;
    if (cache) {
        try {
            const names = await FileSystem.readDirectoryAsync(cache);
            for (const name of names) await deleteQuietly(`${cache}${name}`);
        } catch {
            // ignore
        }
    }
}

let cleanupRunning: Promise<void> | null = null;

/**
 * The slow, invisible half of a committed wipe: files, then the marker, then
 * the database scrub (VACUUM, so the marker and every freed page are rewritten
 * too). Nothing it touches can be seen in the app any more (the rows pointing
 * at the files are already gone), so it runs AFTER the app is open. Safe to
 * call at every start: without a pending marker it is one SELECT. Never throws;
 * concurrent calls share one run.
 */
export function runDistressCleanup(db: SQLiteDatabase, mediaFiles: string[] = []): Promise<void> {
    if (cleanupRunning) return cleanupRunning;
    cleanupRunning = (async () => {
        try {
            const row = await db.getFirstAsync<{ value: string }>(
                'SELECT value FROM user_settings WHERE key = ?',
                [DISTRESS_CLEANUP_KEY]
            );
            if (!row) return;
            let pending: PendingCleanup;
            try {
                pending = JSON.parse(row.value) as PendingCleanup;
            } catch {
                pending = { scope: DEFAULT_DISTRESS_SCOPE, at: Date.now() };
            }
            const scope = { ...DEFAULT_DISTRESS_SCOPE, ...pending.scope };
            await wipeSensitiveFiles(db, mediaFiles, scope, pending.at);
            // Outside the app's own data, so that nothing elsewhere on the phone
            // contradicts what the app now shows:
            // Health Connect: the grant is revoked like a normal "Turn off" does,
            // so the system's app list does not show SoulSync as still allowed.
            if (scope.health) await revokeHealthConnect();
            // Reminders: a reminder already shown in the notification shade
            // still carries its old name.
            if (scope.reminderNames) await dismissPresentedNotifications();
            await withWriteTransaction(txn =>
                txn.runAsync('DELETE FROM user_settings WHERE key = ?', [DISTRESS_CLEANUP_KEY])
            );
            await scrubDatabaseFile();
        } catch (e) {
            console.warn('[cleanup] failed:', e);
        } finally {
            cleanupRunning = null;
        }
    })();
    return cleanupRunning;
}

/**
 * The whole wipe: the atomic DB wipe and the backup key (fast: a handful of
 * set-based statements and one keystore delete), then runDistressCleanup.
 * With `background`, it resolves as soon as the fast part is done and the
 * cleanup carries on by itself, so the distress PIN opens the app in the same
 * time as the app PIN (context/AppLock.tsx). Resolves with the summary (for
 * tests/logs only: the UI must not show it, because the point is that nothing
 * visibly happened).
 */
export async function runDistressWipe(
    db: SQLiteDatabase,
    scope: DistressScope = DEFAULT_DISTRESS_SCOPE,
    opts: { background?: boolean } = {}
): Promise<DistressWipeSummary> {
    const { mediaFiles, ...summary } = await wipeSensitiveData(db, scope);
    if (scope.backupKey) await wipeBackupKey();
    const cleanup = runDistressCleanup(db, mediaFiles);
    if (!opts.background) await cleanup;
    return summary;
}
