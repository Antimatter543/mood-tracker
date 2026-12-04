import { DatabaseResult } from '@/components/types';
import * as DocumentPicker from 'expo-document-picker';
// SDK 54 moved the classic function API (readAsStringAsync/writeAsStringAsync/
// copyAsync/StorageAccessFramework/EncodingType) to `expo-file-system/legacy`.
// The default export is now the File/Directory class API; switching to it is
// post-upgrade cleanup. `/legacy` is available through SDK 56.
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { SQLiteDatabase } from 'expo-sqlite';

import { GROUP_ORDER_BY } from '@/databases/groups';
import { deleteMediaFile, deriveMediaExt, isFileInMediaDir, writeBase64ToMediaDir } from '@/databases/mediaHelpers';
import { withWriteLock, withWriteTransaction } from '@/databases/writeTransaction';
import { Argon2UnavailableError } from '@/lib/argon2';
import {
  BackupDecryptionError,
  BackupKey,
  EncryptedBackupEnvelope,
  KdfHeader,
  KdfParams,
  assertSupportedEnvelope,
  decryptBackup,
  deriveBackupKey,
  encryptBackup,
  isEncryptedBackup,
  sameKdf,
} from '@/lib/backupCrypto';
import { exceedsCompatibility } from '@/lib/backupKdfProfiles';
import { readBackupKeyState } from '@/lib/backupKeyStore';
import { daylioImportMessage, isZipHeader, readDaylioFile } from '@/databases/daylio-import';
import { DaylioFormatError, DaylioImportSummary } from '@/lib/daylioImport';
import { now } from '@/lib/clock';

/**
 * Asks the user for an encrypted backup's password. Resolves to the typed
 * password, or `null` if they cancelled. `wrongPassword` is true when the
 * previous attempt did not open the file, so the prompt can say so.
 */
export type RequestBackupPassword = (state: { wrongPassword: boolean }) => Promise<string | null>;

/** The password that opened a backup, its params, and how long deriving its key took here. */
export type AcceptedBackupPassword = { password: string; kdf: KdfParams; deriveMs: number };
export type OnPasswordAccepted = (accepted: AcceptedBackupPassword) => void;

export interface ImportOptions {
  requestPassword?: RequestBackupPassword;
  /**
   * Asked once the file is known to be a SoulSync backup, before anything is
   * read or written. Resolve false to cancel. Omitted = proceed.
   */
  confirmRestore?: () => Promise<boolean>;
  /** Shows what a Daylio backup contains before it is added. Resolve false to cancel. Omitted = proceed. */
  confirmDaylio?: (summary: DaylioImportSummary) => Promise<boolean>;
  /**
   * Called with the password that opened an encrypted backup (not when it
   * opened silently with this phone's stored key), so the caller can offer to
   * keep encrypting new backups with it.
   */
  onPasswordAccepted?: OnPasswordAccepted;
  /**
   * Asked before opening an encrypted backup whose settings are stronger
   * than Compatibility (Security / Manual), i.e. before any key is derived
   * for it. Resolve false to cancel. Omitted = proceed.
   */
  confirmStrongKdf?: (kdf: KdfHeader) => Promise<boolean>;
}

/** `DatabaseResult.code` when export stopped because the stored key is unreadable. */
export const BACKUP_KEY_UNREADABLE = 'backup-key-unreadable';

/** Shown for any file Restore cannot read as one of SUPPORTED_RESTORE_SOURCES. */
export function unsupportedFileMessage(): string {
  const apps = SUPPORTED_RESTORE_SOURCES.map(s => s.app);
  return `SoulSync can't open this file. Pick a backup made with ${apps.slice(0, -1).join(', ')} or ${apps[apps.length - 1]}.`;
}

/**
 * Backups from other apps that Restore understands, for the "Supported apps"
 * list in Settings. Add an app here when Restore learns its format.
 */
export const SUPPORTED_RESTORE_SOURCES: readonly { app: string; detail: string }[] = [
  { app: 'SoulSync', detail: 'backups made with Back up, including encrypted ones' },
  { app: 'Daylio', detail: 'the .daylio file from Daylio\'s Backup & Restore' },
];

/**
 * The key for this backup could not be derived at all (the phone could not
 * give Argon2 the memory the file asks for, or the header is unusable). That
 * says nothing about the password, so it must not read as a wrong password,
 * and the native error text means nothing to the person restoring.
 */
class BackupKeyDerivationError extends Error {
  constructor(
    message = 'This backup could not be opened. It may be damaged, or it may need more memory than this phone has. Nothing was changed.'
  ) {
    super(message);
    this.name = 'BackupKeyDerivationError';
  }
}

/**
 * Decrypt an encrypted backup, transparently when possible: if the file was
 * made with the key this device has stored (same salt and params), it opens
 * with no prompt. Otherwise (another device, an older password, encryption
 * since turned off) the user is asked for the password, repeatedly until it
 * is right or they cancel. Returns the plain backup JSON, or `null` on cancel.
 */
export async function openEncryptedBackup(
  envelope: EncryptedBackupEnvelope,
  requestPassword?: RequestBackupPassword,
  onPasswordAccepted?: OnPasswordAccepted,
  confirmStrongKdf?: (kdf: KdfHeader) => Promise<boolean>
): Promise<string | null> {
  assertSupportedEnvelope(envelope);

  // An unreadable stored key is simply not used here: asking for the
  // password is the right fallback for a restore.
  const keyState = await readBackupKeyState();
  const stored = keyState.status === 'on' ? keyState.key : null;
  if (stored && sameKdf(stored.kdf, envelope.kdf)) {
    try {
      return await decryptBackup(envelope, stored);
    } catch (error) {
      if (!(error instanceof BackupDecryptionError)) throw error;
      // Same salt but the key does not fit (should not happen): ask instead.
    }
  }

  if (!requestPassword) {
    throw new Error('This backup is encrypted and needs its password.');
  }

  // Deriving the key costs what the FILE asks for. Above Compatibility that
  // may be more than this phone can take: say so first.
  if (exceedsCompatibility(envelope.kdf) && confirmStrongKdf && !(await confirmStrongKdf(envelope.kdf))) {
    return null;
  }

  let wrongPassword = false;
  for (;;) {
    const password = await requestPassword({ wrongPassword });
    if (password === null) return null;
    let key: BackupKey;
    const started = now().getTime();
    try {
      key = await deriveBackupKey(password, envelope.kdf);
    } catch (error) {
      throw new BackupKeyDerivationError(error instanceof Argon2UnavailableError ? error.message : undefined);
    }
    try {
      const deriveMs = now().getTime() - started;
      const plaintext = await decryptBackup(envelope, key);
      const { name, memoryKiB, iterations, parallelism } = envelope.kdf;
      onPasswordAccepted?.({ password, kdf: { name, memoryKiB, iterations, parallelism }, deriveMs });
      return plaintext;
    } catch (error) {
      if (!(error instanceof BackupDecryptionError)) throw error;
      wrongPassword = true;
    }
  }
}

/**
 * Shape of a single photo embedded in a v3 export. `data_base64` carries the
 * actual image bytes so the backup is device-independent; `file_path` is the
 * ORIGINAL on-device path, kept for reference/debugging only (it does not exist
 * on a different install). `ext` is the lowercased extension used to name the
 * restored file. v1/v2 backups carry `{ file_path, media_type }` with no bytes.
 */
interface ExportPhoto {
  media_type: string;
  /** Original absolute path on the exporting device — informational only. */
  file_path: string;
  /** Lowercased file extension (default `jpg`), used to name the restored file. */
  ext: string;
  /** The image bytes, base64-encoded. Present in v3 backups only. */
  data_base64: string;
}

/**
 * Read a photo file as base64. Returns `null` (and warns) if the source is
 * missing or unreadable, so an export never fails because one image is gone.
 */
async function readPhotoBase64(filePath: string): Promise<string | null> {
  try {
    const info = await FileSystem.getInfoAsync(filePath);
    if (!info.exists) {
      console.warn(`Skipping photo export — source file missing: ${filePath}`);
      return null;
    }
    return await FileSystem.readAsStringAsync(filePath, {
      encoding: FileSystem.EncodingType.Base64,
    });
  } catch (error) {
    console.warn(`Skipping photo export — unreadable source: ${filePath} (${error})`);
    return null;
  }
}




export async function exportDatabaseData(db: SQLiteDatabase): Promise<DatabaseResult> {
    try {
      // Opt-in encryption (Settings > Data Management > Encrypt backups),
      // checked FIRST. A key that is stored but unreadable stops the export:
      // the user asked for encrypted backups, so never fall back to plain.
      const keyState = await readBackupKeyState();
      if (keyState.status === 'unreadable') {
        return { success: false, code: BACKUP_KEY_UNREADABLE, message: keyState.message };
      }
      const backupKey = keyState.status === 'on' ? keyState.key : null;

      // Fetch all the necessary data.
      //
      // SOFT DELETE (migration 12): entries sitting in the recycle bin are
      // EXCLUDED from the backup. A backup should capture what the user considers
      // their data — round-tripping an entry they deleted (and would then find
      // resurrected as LIVE on the new device, since the import writes
      // deleted_at back as NULL) is the surprising behaviour, not the safe one.
      // Bin retention is a 30-day local grace period, not something to preserve
      // across devices.
      const entries = await db.getAllAsync(`
        SELECT
          e.id, e.mood, e.notes, e.date, e.starred_at,
          GROUP_CONCAT(a.id) as activity_ids,
          GROUP_CONCAT(a.name) as activity_names
        FROM entries e
        LEFT JOIN entry_activities ea ON e.id = ea.entry_id
        LEFT JOIN activities a ON ea.activity_id = a.id
        WHERE e.deleted_at IS NULL
        GROUP BY e.id
        ORDER BY e.date DESC
      `);
  
      // v3: photos travel as actual image BYTES, base64-encoded, embedded in
      // this JSON — so a backup is fully portable across devices/installs (the
      // app's package id changed, so a new install is a separate sandbox and
      // the original absolute paths no longer exist). Base64 inflates size by
      // ~33%; we accept that for correctness — a backup of tens of MB is still
      // shareable/saveable. A source file that is missing or unreadable is
      // SKIPPED gracefully (warn + continue) so one gone image never fails the
      // whole export.
      const photoRows = await db.getAllAsync<{
        entry_id: number;
        file_path: string;
        media_type: string;
      }>(
        // Joined to `entries` for the SAME bin exclusion as the entry query
        // above — a binned entry keeps its entry_media rows, and without this
        // join we'd base64-encode megabytes of photos for entries that are then
        // dropped from the export anyway.
        `SELECT em.entry_id, em.file_path, em.media_type
         FROM entry_media em
         JOIN entries e ON e.id = em.entry_id
         WHERE e.deleted_at IS NULL
         ORDER BY em.entry_id, em.id`
      );

      const photosByEntryId: Record<number, ExportPhoto[]> = {};
      for (const p of photoRows) {
        const data_base64 = await readPhotoBase64(p.file_path);
        if (data_base64 === null) continue; // missing/unreadable — skip this one
        (photosByEntryId[p.entry_id] ??= []).push({
          media_type: p.media_type,
          file_path: p.file_path, // informational only — does not exist on a new device
          ext: deriveMediaExt(p.file_path),
          data_base64,
        });
      }

      const enrichedEntries = (entries as { id: number }[]).map(e => ({
        ...e,
        photos: photosByEntryId[e.id] ?? [],
      }));

      const activities = await db.getAllAsync('SELECT * FROM activities');
      // Exported in DISPLAY order, so the array order alone carries the user's
      // group arrangement — that is what the import replays (see the sort_order
      // note there). v1/v2 backups predate the column; their array order was
      // rowid order, which was the display order back then, so import handles
      // both with one rule.
      const activityGroups = await db.getAllAsync(
        `SELECT * FROM activity_groups ${GROUP_ORDER_BY}`
      );
      const settings = await db.getAllAsync('SELECT * FROM user_settings');

      // Create an export object
      const exportData = {
        version: 3,
        exportDate: now().toISOString(),
        // v3 backups EMBED each photo's bytes (base64) directly in this JSON, so
        // importing on a different device/install restores the images into the
        // new app's media directory — the backup is fully portable. (v1/v2
        // backups carried file-path references only; their photos do not travel
        // and won't appear on a new device — unchanged, best-effort.)
        _note: 'Photos are embedded as base64 image data, so this backup is fully portable: exporting and importing carries your photos across devices and installs.',
        data: {
          entries: enrichedEntries,
          activities,
          activityGroups,
          settings
        }
      };
  
      // Convert to JSON
      const jsonData = JSON.stringify(exportData, null, 2);

      // When a key is stored, ONLY the encrypted envelope is ever written to
      // disk; the plain JSON stays in memory. See lib/backupCrypto.ts.
      const fileContents = backupKey ? await encryptBackup(jsonData, backupKey) : jsonData;

      // Create a temporary file
      const fileDate = now().toISOString().split('T')[0];
      const fileName = backupKey
        ? `mood_tracker_export_${fileDate}_encrypted.json`
        : `mood_tracker_export_${fileDate}.json`;
      const tempFilePath = `${FileSystem.documentDirectory}${fileName}`;

      await FileSystem.writeAsStringAsync(tempFilePath, fileContents);

      // ONE delivery path: hand the file to the OS share sheet. That single
      // surface already exposes "Save to Drive", "Save to device/Files", Gmail,
      // and every other installed target — so one "Back up" action covers cloud
      // backup, local save, and send-anywhere. No Google OAuth / Drive API /
      // account-linking, which would also break SoulSync's no-account,
      // no-cloud, no-tracking promise.
      const isSharingAvailable = await Sharing.isAvailableAsync();
      if (!isSharingAvailable) {
        return {
          success: false,
          message: 'Sharing is not available on this device'
        };
      }

      await Sharing.shareAsync(tempFilePath, {
        mimeType: 'application/json',
        dialogTitle: 'Export Mood Tracker Data',
        UTI: 'public.json' // for iOS
      });

      return {
        success: true,
        message: 'Data exported successfully',
        filePath: tempFilePath
      };
    } catch (error) {
      console.error('Error exporting data:', error);
      return {
        success: false,
        message: `Error exporting data: ${error}`
      };
    }
  }
  export async function importDatabaseData(
    _db: SQLiteDatabase,
    options: ImportOptions = {}
  ): Promise<DatabaseResult> {
    try {
      // Pick a document. Any type: a Daylio backup (.daylio) has no
      // registered MIME type, so an application/json filter would hide it.
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true
      });
  
      if (result.canceled) {
        return {
          success: false,
          message: 'Import cancelled'
        };
      }
  
      const fileUri = result.assets[0].uri;

      // Which app made it? SoulSync backups are JSON; a ZIP may be a Daylio
      // backup, which importDaylioFile then validates in depth (it must hold
      // Daylio's backup.daylio JSON; any other ZIP is "not supported").
      const head = await FileSystem.readAsStringAsync(fileUri, {
        encoding: FileSystem.EncodingType.Base64,
        position: 0,
        length: 4,
      });
      if (typeof head === 'string' && isZipHeader(head)) {
        return await importDaylioFile(fileUri, options.confirmDaylio);
      }

      // Read the selected file
      const jsonData = await FileSystem.readAsStringAsync(fileUri);

      // Parse the JSON. Not JSON at all (an image, a PDF...) = not a backup.
      let importData: any;
      try {
        importData = JSON.parse(jsonData);
      } catch {
        return {
          success: false,
          message: unsupportedFileMessage()
        };
      }

      // Valid JSON is still only a backup if it is SoulSync's own (plain, or
      // the encrypted envelope around it). Checked BEFORE asking anything.
      const isBackup = (data: any) => !!data && !!data.data && !!data.version;
      if (!isEncryptedBackup(importData) && !isBackup(importData)) {
        return {
          success: false,
          message: unsupportedFileMessage()
        };
      }

      if (options.confirmRestore && !(await options.confirmRestore())) {
        return {
          success: false,
          message: 'Import cancelled'
        };
      }

      // An encrypted backup is an envelope around the same plain JSON: open it
      // (silently with this device's stored key, else by asking for the
      // password) and continue with the decrypted backup.
      if (isEncryptedBackup(importData)) {
        const decrypted = await openEncryptedBackup(
          importData,
          options.requestPassword,
          options.onPasswordAccepted,
          options.confirmStrongKdf
        );
        if (decrypted === null) {
          return {
            success: false,
            message: 'Import cancelled'
          };
        }
        importData = JSON.parse(decrypted);
        if (!isBackup(importData)) {
          return {
            success: false,
            message: 'Invalid data format'
          };
        }
      }

      const isV3Plus = Number(importData.version) >= 3;
      await applyBackupData(importData);

      return {
        success: true,
        message: isV3Plus
          ? 'Data imported successfully. Your entries, settings, and photos were restored.'
          : 'Data imported successfully. Note: photo files are not included in this backup and must be re-added manually.'
      };
    } catch (error) {
      if (error instanceof BackupKeyDerivationError) {
        return { success: false, message: error.message };
      }
      console.error('Error importing data:', error);
      return {
        success: false,
        message: `Error importing data: ${error}`
      };
    }
  }

/**
 * Restore path for a Daylio backup: convert it, show what it contains, then
 * ADD it (append mode) to the current data. Never replaces anything.
 */
async function importDaylioFile(
  uri: string,
  confirm?: (summary: DaylioImportSummary) => Promise<boolean>
): Promise<DatabaseResult> {
  try {
    const { backup, summary, readPhoto } = await readDaylioFile(uri);
    if (summary.entries === 0) {
      return { success: false, message: 'This Daylio backup has no entries to import.' };
    }
    if (confirm && !(await confirm(summary))) {
      return { success: false, message: 'Import cancelled' };
    }
    const result = await applyBackupData(backup, { appendEntries: true, readPhoto });
    return { success: true, message: daylioImportMessage(result) };
  } catch (error) {
    if (error instanceof DaylioFormatError) {
      return { success: false, message: error.notDaylio ? unsupportedFileMessage() : error.message };
    }
    throw error;
  }
}

export interface ApplyBackupOptions {
  /**
   * ADD every entry as NEW (fresh ids), skip exact duplicates and delete
   * nothing, instead of replacing the data with the backup. For foreign
   * imports (Daylio), which add to what is there.
   */
  appendEntries?: boolean;
  /**
   * Bytes for a photo that does not embed them as `data_base64` (a Daylio
   * photo still inside its zip). Called for one photo at a time, right before
   * it is written, so all photos are never held in memory together.
   */
  readPhoto?: (photo: any) => EmbeddedPhoto | null | Promise<EmbeddedPhoto | null>;
}

/** A photo's bytes (base64) and file extension, ready to write to the media dir. */
export interface EmbeddedPhoto {
  base64: string;
  ext: string;
}

export interface ApplyBackupResult {
  importedEntries: number;
  skippedDuplicates: number;
  /** Photos whose bytes could not be read or written; left out. */
  unreadablePhotos: number;
}

/** A live entry with the same instant, mood and note: the duplicate test for append mode. */
const FIND_DUPLICATE_ENTRY_SQL = `SELECT id FROM entries
  WHERE date = ? AND mood = ? AND COALESCE(notes, '') = COALESCE(?, '') AND deleted_at IS NULL
  LIMIT 1`;
const duplicateParams = (entry: any) => [entry.date, entry.mood, entry.notes ?? null];

/**
 * Write a parsed, validated v1-v3 backup object into the database: photos to
 * the media dir first, then ONE write transaction. Two modes:
 *
 * - **Restore** (default, a SoulSync backup): the backup REPLACES the data,
 *   as the Restore dialog says. `replaceWithBackup` lists what that covers.
 * - **Append** (`appendEntries`, foreign imports such as Daylio): entries are
 *   ADDED with fresh ids, duplicates skipped, nothing deleted.
 *
 * Atomic either way: every row is written inside `withWriteTransaction`, so a
 * failure part-way (a bad row, an FK error) rolls back to the old data, and
 * the photo files this call wrote are deleted again. Files that only the OLD
 * data used are deleted after COMMIT, never before.
 */
export async function applyBackupData(
  importData: any,
  { appendEntries = false, readPhoto }: ApplyBackupOptions = {}
): Promise<ApplyBackupResult> {
  const result: ApplyBackupResult = { importedEntries: 0, skippedDuplicates: 0, unreadablePhotos: 0 };
  // Backup-side ids of entries skipped as duplicates (append mode only).
  const skippedEntryIds = new Set<number>();

  // A restore deletes what is there first, so a file without the three lists
  // would leave the user with nothing. Refuse it before anything is written.
  if (!appendEntries) assertCompleteBackup(importData);

  const importEntries = importData.data.entries;

  // Append mode: entries that already exist are known BEFORE any photo is
  // written, so their photos are never written at all. (Duplicates within
  // the file itself are caught in the transaction below.)
  const existingEntryIds = new Set<number>();
  if (appendEntries && Array.isArray(importEntries)) {
    await withWriteLock(async (conn) => {
      for (const entry of importEntries) {
        if (entry && (await conn.getFirstAsync<{ id: number }>(FIND_DUPLICATE_ENTRY_SQL, duplicateParams(entry)))) {
          existingEntryIds.add(entry.id);
        }
      }
    });
  }

  // Photo bytes are materialised to the media directory BEFORE the DB
  // transaction: this is slow FileSystem IO and must NOT run while we hold
  // the exclusive SQLite lock (see the lesson on non-exclusive transactions
  // racing reads). Each photo gets a FRESH unique local path; the in-txn step
  // below inserts entry_media rows pointing at those paths. Bytes come from
  // `data_base64` (SoulSync v3) or `readPhoto` (Daylio), one photo at a time.
  // A photo that cannot be read or written is skipped (warn + count) so one
  // corrupt image never aborts the import. Legacy (v1/v2) photos carry no
  // bytes, produce nothing here, and fall through to the path-reference
  // insert (best-effort, unchanged).
  const restoredPhotosByEntryId: RestoredPhotos = {};
  const writtenPaths: string[] = [];
  const bytesOf = async (photo: any): Promise<EmbeddedPhoto | null> => {
    if (typeof photo.data_base64 === 'string' && photo.data_base64.length > 0) {
      return { base64: photo.data_base64, ext: typeof photo.ext === 'string' && photo.ext ? photo.ext : 'jpg' };
    }
    return readPhoto ? await readPhoto(photo) : null;
  };
  if (Array.isArray(importEntries)) {
    for (const entry of importEntries) {
      if (!entry || !Array.isArray(entry.photos) || existingEntryIds.has(entry.id)) continue;
      for (const photo of entry.photos) {
        const embedded = !!photo && (typeof photo.data_base64 === 'string' || (!!readPhoto && !photo.file_path));
        if (!embedded) continue; // legacy path-ref photo: handled in-txn
        try {
          const bytes = await bytesOf(photo);
          if (!bytes) {
            result.unreadablePhotos += 1;
            continue;
          }
          const newPath = await writeBase64ToMediaDir(bytes.base64, bytes.ext);
          writtenPaths.push(newPath);
          (restoredPhotosByEntryId[entry.id] ??= []).push({
            newPath,
            media_type: photo.media_type ?? 'image',
          });
        } catch (error) {
          result.unreadablePhotos += 1;
          console.warn(`Skipping embedded photo (write failed): ${error}`);
        }
      }
    }
  }

  // Every statement below runs on `txn` (the write connection, foreign_keys
  // ON), so the whole multi-table write is atomic and FK-checked. See
  // databases/writeTransaction.ts.
  let filesNoLongerUsed: string[] = [];
  await withWriteTransaction(async (txn) => {
    if (appendEntries) {
      await appendBackup(txn, importData, { restoredPhotosByEntryId, existingEntryIds, skippedEntryIds, result });
    } else {
      filesNoLongerUsed = await replaceWithBackup(txn, importData, { restoredPhotosByEntryId, result });
    }
  }).catch(async (error) => {
    // Rolled back, so no row points at the photos written above: delete them
    // all rather than leave orphan files behind, then fail as before.
    for (const path of writtenPaths) {
      await FileSystem.deleteAsync(path, { idempotent: true }).catch(() => {});
    }
    throw error;
  });

  // Committed: the replaced data's photo files are now unreferenced.
  for (const path of filesNoLongerUsed) {
    await deleteMediaFile(path);
  }

  // Photos were written before the transaction; drop the ones that belonged
  // to entries skipped as duplicates within the file so they don't linger.
  for (const id of skippedEntryIds) {
    for (const media of restoredPhotosByEntryId[id] ?? []) {
      await FileSystem.deleteAsync(media.newPath, { idempotent: true }).catch(() => {});
    }
  }
  return result;
}

/** Photos written to the media dir before the transaction, by backup entry id. */
type RestoredPhotos = Record<number, { newPath: string; media_type: string }[]>;

/** Thrown before anything is written: restoring this file would only delete. */
function assertCompleteBackup(importData: any): void {
  const data = importData?.data;
  const missing = (['entries', 'activities', 'activityGroups'] as const).filter((key) => !Array.isArray(data?.[key]));
  if (missing.length > 0) {
    throw new Error(`This backup is missing its ${missing.join(', ')}. Nothing was changed.`);
  }
}

/** The backup's own id when it is a usable rowid; otherwise SQLite assigns one. */
const backupId = (id: unknown): number | null => (Number.isInteger(id) ? (id as number) : null);

/** Every photo path the entry_media table references right now. */
async function mediaPaths(txn: SQLiteDatabase): Promise<Set<string>> {
  const rows = await txn.getAllAsync<{ file_path: string }>('SELECT file_path FROM entry_media');
  return new Set(rows.map((r) => r.file_path));
}

/**
 * RESTORE: make the user's data exactly the backup's. Runs inside the caller's
 * write transaction. Returns the photo files only the old data used, for the
 * caller to delete after COMMIT.
 *
 * Every table in the schema, and what a restore does to it:
 *   - entries, entry_activities, entry_media, activities, activity_groups:
 *     REPLACED. All rows are deleted (binned entries too: the bin is part of
 *     "your current data", and a binned id can collide with a backup id), then
 *     the backup's rows are inserted WITH THEIR IDS, so links and the display
 *     order come back exactly.
 *   - user_settings: the backup's keys REPLACE the local values; keys the
 *     backup does not have are KEPT. Older backups predate newer keys
 *     (reminders, date_format, Health Connect), and those keys follow this
 *     phone's state (OS permissions, scheduled reminders), which a restore
 *     does not touch.
 *   - health_metrics: KEPT. Not in a backup; it is this phone's copy of
 *     Health Connect, matched to entries by day, with no foreign key.
 *   - sqlite_sequence: DERIVED. Explicit ids raise it as needed and it is
 *     never lowered, so a new entry never reuses an id this phone handed out.
 *
 * Strict where the old data is at stake: a group, activity or entry that will
 * not insert throws, and the transaction rolls back to the old data. Lenient
 * only where nothing the user can see is lost: an orphan activity (its group
 * is not in the backup; the app never showed it), a link to an activity the
 * backup does not list (an orphan's links land here), and a malformed setting
 * are skipped with a warning.
 */
async function replaceWithBackup(
  txn: SQLiteDatabase,
  importData: any,
  { restoredPhotosByEntryId, result }: { restoredPhotosByEntryId: RestoredPhotos; result: ApplyBackupResult }
): Promise<string[]> {
  const { activityGroups, activities, entries } = importData.data;
  const pathsBefore = await mediaPaths(txn);

  // Children first, so this does not depend on the connection's FK cascade.
  await txn.runAsync('DELETE FROM entry_activities');
  await txn.runAsync('DELETE FROM entry_media');
  await txn.runAsync('DELETE FROM entries');
  await txn.runAsync('DELETE FROM activities');
  await txn.runAsync('DELETE FROM activity_groups');

  // Groups. A v3 backup carries sort_order; v1/v2 predate the column, and
  // their array order is the order they were displayed in, so 1..N.
  const keepSortOrder = activityGroups.every((g: any) => Number.isInteger(g?.sort_order));
  const groupIds = new Map<unknown, number>();
  for (const [index, group] of activityGroups.entries()) {
    const inserted = await txn.runAsync('INSERT INTO activity_groups (id, name, sort_order) VALUES (?, ?, ?)', [
      backupId(group.id),
      group.name,
      keepSortOrder ? group.sort_order : index + 1,
    ]);
    groupIds.set(group.id, Number(inserted.lastInsertRowId));
  }

  // Activities, with the same defaults as ever for columns older backups lack.
  const activityIds = new Map<number, number>();
  for (const activity of activities) {
    const groupId = groupIds.get(activity.group_id);
    if (groupId === undefined) {
      // An ORPHAN: real exports can hold one. The export is a plain
      // `SELECT * FROM activities`, and a group deleted on a connection with
      // foreign_keys OFF (older builds, or the FK-off rebuild window in
      // lifecycle.ts) left its activities behind. The app never shows them
      // (activities are listed by group), so skip it rather than refuse the
      // whole restore; its entry links then fall into the unknown-activity skip.
      console.warn(`Skipping activity "${activity.name}": its group ${activity.group_id} is not in this backup`);
      continue;
    }
    const inserted = await txn.runAsync(
      `INSERT INTO activities (id, name, group_id, icon_family, icon_name, position)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        backupId(activity.id),
        activity.name,
        groupId,
        activity.icon_family || 'Feather',
        activity.icon_name || 'circle',
        activity.position || 0,
      ]
    );
    activityIds.set(Number(activity.id), Number(inserted.lastInsertRowId));
  }

  // Entries, then each one's links and photos. Exports never contain binned
  // entries, so deleted_at takes its NULL default. `starred_at` is absent from
  // pre-starring backups: `?? null`.
  for (const entry of entries) {
    const inserted = await txn.runAsync(
      'INSERT INTO entries (id, mood, notes, date, starred_at) VALUES (?, ?, ?, ?, ?)',
      [backupId(entry.id), entry.mood, entry.notes ?? null, entry.date, entry.starred_at ?? null]
    );
    const entryId = Number(inserted.lastInsertRowId);
    result.importedEntries += 1;

    for (const idText of typeof entry.activity_ids === 'string' ? entry.activity_ids.split(',') : []) {
      if (!idText) continue;
      const activityId = activityIds.get(parseInt(idText, 10));
      if (activityId === undefined) {
        console.warn(`Skipping a link to activity ${idText}, which this backup does not list`);
        continue;
      }
      await txn.runAsync('INSERT INTO entry_activities (entry_id, activity_id) VALUES (?, ?)', [entryId, activityId]);
    }

    // v3: rows for the files written before the transaction. v1/v2: the
    // file-path references as stored (on another phone those files do not
    // exist: best-effort, as always). A v3 photo whose write failed has
    // `data_base64` but no restored path, so it is left out of both.
    const restored = restoredPhotosByEntryId[entry.id] ?? [];
    const legacy = (Array.isArray(entry.photos) ? entry.photos : []).filter(
      (photo: any) => photo && photo.file_path && typeof photo.data_base64 !== 'string'
    );
    const rows: [string, string][] =
      restored.length > 0
        ? restored.map((m) => [m.newPath, m.media_type])
        : legacy.map((p: any) => [p.file_path, p.media_type ?? 'image']);
    for (const [filePath, mediaType] of rows) {
      await txn.runAsync('INSERT INTO entry_media (entry_id, file_path, media_type) VALUES (?, ?, ?)', [
        entryId,
        filePath,
        mediaType,
      ]);
    }
  }

  await restoreSettings(txn, importData.data.settings);

  // Old photo files no restored row uses. Only inside our own media dir: a
  // path elsewhere (an old v1/v2 reference) is not a file this app made.
  const pathsAfter = await mediaPaths(txn);
  return [...pathsBefore].filter((path) => !pathsAfter.has(path) && isFileInMediaDir(path));
}

/** The backup's settings over the local ones. A malformed row is skipped. */
async function restoreSettings(txn: SQLiteDatabase, settings: unknown): Promise<void> {
  if (!Array.isArray(settings)) return;
  for (const setting of settings) {
    try {
      await txn.runAsync('INSERT OR REPLACE INTO user_settings (key, value) VALUES (?, ?)', [setting.key, setting.value]);
    } catch (error) {
      console.warn(`Skipping setting import for ${setting?.key}: ${error}`);
    }
  }
}

/**
 * APPEND (foreign imports such as Daylio), unchanged from before the restore
 * fix: groups and activities are matched by name and added when new; entries
 * are inserted with fresh ids (the backup's ids mean nothing here), an entry
 * identical to a live one is skipped, and nothing is ever deleted.
 */
async function appendBackup(
  txn: SQLiteDatabase,
  importData: any,
  {
    restoredPhotosByEntryId,
    existingEntryIds,
    skippedEntryIds,
    result,
  }: {
    restoredPhotosByEntryId: RestoredPhotos;
    existingEntryIds: Set<number>;
    skippedEntryIds: Set<number>;
    result: ApplyBackupResult;
  }
): Promise<void> {
  // Step 1: Import activity groups first (needed for foreign key constraints)
  if (importData.data.activityGroups && Array.isArray(importData.data.activityGroups)) {
    // Keep track of original group IDs to handle activities correctly
    const groupIdMapping = new Map<number, number>();

    // First, get existing groups to avoid duplicates
    const existingGroups = await txn.getAllAsync<{ id: number, name: string }>(
      'SELECT id, name FROM activity_groups'
    );
    const existingGroupNames = existingGroups.map(g => g.name.toLowerCase());

    // Imported groups are APPENDED after whatever this device already has,
    // preserving the import's own order, with an explicit sort_order (never
    // the column default 0, which would reshuffle the user's groups;
    // migration 13).
    const maxOrderRow = await txn.getFirstAsync<{ maxOrder: number }>(
      'SELECT COALESCE(MAX(sort_order), 0) as maxOrder FROM activity_groups'
    );
    let nextGroupSortOrder = (maxOrderRow?.maxOrder || 0) + 1;

    for (const group of importData.data.activityGroups) {
      // Skip if group already exists
      if (existingGroupNames.includes(group.name.toLowerCase())) {
        const existingGroup = existingGroups.find(g =>
          g.name.toLowerCase() === group.name.toLowerCase()
        );
        if (existingGroup) {
          groupIdMapping.set(group.id, existingGroup.id);
        }
        continue;
      }

      // Insert the new group, appended to the end of the display order.
      const inserted = await txn.runAsync(
        'INSERT INTO activity_groups (name, sort_order) VALUES (?, ?)',
        [group.name, nextGroupSortOrder]
      );
      nextGroupSortOrder += 1;

      // Map old ID to new ID
      groupIdMapping.set(group.id, Number(inserted.lastInsertRowId));
    }

    // Step 2: Import activities
    if (importData.data.activities && Array.isArray(importData.data.activities)) {
      // Get existing activities to avoid duplicates
      const existingActivities = await txn.getAllAsync<{ id: number, name: string, group_id: number }>(
        'SELECT id, name, group_id FROM activities'
      );

      // Keep track of activity ID mapping for linking entries
      const activityIdMapping = new Map<number, number>();

      for (const activity of importData.data.activities) {
        // Map to new group ID if available
        const mappedGroupId = groupIdMapping.get(activity.group_id) || activity.group_id;

        // Check if this activity already exists in the same group
        const existingActivity = existingActivities.find(a =>
          a.name.toLowerCase() === activity.name.toLowerCase() &&
          a.group_id === mappedGroupId
        );

        if (existingActivity) {
          // If it exists, just map the old ID to the existing one
          activityIdMapping.set(activity.id, existingActivity.id);
          continue;
        }

        // Insert new activity with the mapped group ID
        try {
          // Set default values for new fields if not present in import
          const iconFamily = activity.icon_family || 'Feather';
          const iconName = activity.icon_name || 'circle';
          const position = activity.position || 0;

          const inserted = await txn.runAsync(
            `INSERT INTO activities (name, group_id, icon_family, icon_name, position)
             VALUES (?, ?, ?, ?, ?)`,
            [activity.name, mappedGroupId, iconFamily, iconName, position]
          );

          // Map old ID to new ID
          activityIdMapping.set(activity.id, Number(inserted.lastInsertRowId));
        } catch (error) {
          console.warn(`Skipping activity import for ${activity.name}: ${error}`);
        }
      }

      // Step 3: Import entries
      if (importData.data.entries && Array.isArray(importData.data.entries)) {
        for (const entry of importData.data.entries) {
          // The import's ids mean nothing here, so never write them. An entry
          // identical to a live one (same instant, mood and note) is skipped,
          // so re-importing a newer export only adds what is new.
          // `starred_at` may be absent on a legacy backup: `?? null`.
          const duplicate =
            existingEntryIds.has(entry.id) ||
            (await txn.getFirstAsync<{ id: number }>(FIND_DUPLICATE_ENTRY_SQL, duplicateParams(entry)));
          if (duplicate) {
            result.skippedDuplicates += 1;
            skippedEntryIds.add(entry.id);
            continue;
          }
          const inserted = await txn.runAsync(
            'INSERT INTO entries (mood, notes, date, starred_at) VALUES (?, ?, ?, ?)',
            [entry.mood, entry.notes ?? null, entry.date, entry.starred_at ?? null]
          );
          const entryId = Number(inserted.lastInsertRowId);
          result.importedEntries += 1;

          // Insert activity relationships if they exist. An unmapped id is
          // dropped: falling back to the raw id would link whatever local
          // activity happens to have that id.
          if (entry.activity_ids) {
            const activityIds = entry.activity_ids.split(',');
            for (const activityIdStr of activityIds) {
              if (!activityIdStr) continue;

              const mappedActivityId = activityIdMapping.get(parseInt(activityIdStr));
              if (mappedActivityId === undefined) continue;

              try {
                await txn.runAsync(
                  'INSERT INTO entry_activities (entry_id, activity_id) VALUES (?, ?)',
                  [entryId, mappedActivityId]
                );
              } catch (error) {
                console.warn(`Skipping activity relationship: ${error}`);
                // Continue even if one link fails
              }
            }
          }

          // Photos: rows pointing at the NEW local paths written before the
          // transaction, or legacy file-path references. A photo whose
          // pre-write failed has `data_base64` but no restored path, so it is
          // skipped in both branches (no dead ref).
          if (entry.photos && Array.isArray(entry.photos)) {
            const restored = restoredPhotosByEntryId[entry.id];
            if (restored && restored.length > 0) {
              for (const media of restored) {
                try {
                  await txn.runAsync(
                    `INSERT INTO entry_media (entry_id, file_path, media_type) VALUES (?, ?, ?)`,
                    [entryId, media.newPath, media.media_type]
                  );
                } catch (error) {
                  console.warn(`Skipping photo import: ${error}`);
                }
              }
            } else {
              for (const photo of entry.photos) {
                // Skip embedded-byte photos here: those are handled via
                // `restored` above (or were dropped on a write failure).
                if (!photo || !photo.file_path || typeof photo.data_base64 === 'string') continue;
                try {
                  await txn.runAsync(
                    `INSERT INTO entry_media (entry_id, file_path, media_type) VALUES (?, ?, ?)`,
                    [entryId, photo.file_path, photo.media_type ?? 'image']
                  );
                } catch (error) {
                  console.warn(`Skipping photo import: ${error}`);
                }
              }
            }
          }
        }
      }
    }
  }

  // Step 4: Import user settings (a Daylio import carries none)
  await restoreSettings(txn, importData.data.settings);
}
