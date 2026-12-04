// expo-file-system's default export became the new class-based API at SDK 54.
// The classic function API (getInfoAsync/copyAsync/makeDirectoryAsync/etc.) used
// throughout this module lives at the `/legacy` entrypoint, available through
// SDK 56. Migrating to the new File/Directory class API is post-upgrade cleanup.
import * as FileSystem from 'expo-file-system/legacy';

/**
 * File-storage helpers for entry photo attachments.
 *
 * Privacy contract: every photo lives 100% on-device, copied out of the
 * picker's volatile cache directory into a stable, app-private folder under
 * `FileSystem.documentDirectory`. We never store a cache URI in the DB — those
 * get garbage-collected by the OS and would leave broken thumbnails.
 *
 * Filenames are generated with a timestamp + random suffix (no two-phase
 * rename), so a photo can be copied before its entry row even exists.
 */

/** Persistent directory for all entry photos. Created on first use. */
export const MEDIA_DIR = `${FileSystem.documentDirectory}entry_media/`;

/**
 * True when `path` names a file the app itself wrote: every writer puts files
 * directly in MEDIA_DIR (`${MEDIA_DIR}${filename}`). A `file_path` can come
 * from an imported v1/v2 backup, so a prefix check alone is not enough:
 * `${MEDIA_DIR}../SQLite/moodTracker.db` starts with MEDIA_DIR too. Gate any
 * delete driven by stored paths on this.
 */
export function isFileInMediaDir(path: string): boolean {
  if (!path.startsWith(MEDIA_DIR)) return false;
  const name = path.slice(MEDIA_DIR.length);
  return name.length > 0 && !name.includes('/') && !name.includes('\\') && name !== '.' && name !== '..';
}

/** Ensure the media directory exists (idempotent). */
export async function ensureMediaDir(): Promise<void> {
  const info = await FileSystem.getInfoAsync(MEDIA_DIR);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(MEDIA_DIR, { intermediates: true });
  }
}

/**
 * Derive a lowercase file extension from a source URI / path.
 *
 * Strips any query string, lowercases, and defaults to `jpg` when the source
 * has no usable extension (no dot, or the "extension" still contains a path
 * separator). Pure — used both for naming copied files and for tagging photos
 * embedded in a data export.
 */
export function deriveMediaExt(sourceUri: string): string {
  const rawExt = sourceUri.split('.').pop()?.split('?')[0] ?? 'jpg';
  // Guard against a "filename with no dot" producing the whole path as ext.
  return rawExt.includes('/') || rawExt === '' ? 'jpg' : rawExt.toLowerCase();
}

/**
 * Build a unique destination filename for a picked source URI.
 *
 * Scheme: `<13-digit-timestamp>_<random>.<ext>` (e.g. `1717800000000_a1b2c3.jpg`).
 * The extension is derived from the source URI (query string stripped) and
 * normalised to lowercase; defaults to `jpg` when none is present. The
 * timestamp+random pair makes two calls with the same source produce distinct
 * names, so we never collide or need to rename after the DB insert returns.
 */
export function buildMediaFilename(sourceUri: string): string {
  const ts = Date.now();
  const rand = Math.random().toString(36).slice(2, 8);
  return `${ts}_${rand}.${deriveMediaExt(sourceUri)}`;
}

/**
 * Copy `sourceUri` into MEDIA_DIR under a fresh filename. Returns the stable
 * absolute destination path. Ensures the directory exists first.
 */
export async function copyToMediaDir(sourceUri: string): Promise<string> {
  await ensureMediaDir();
  const filename = buildMediaFilename(sourceUri);
  const dest = `${MEDIA_DIR}${filename}`;
  await FileSystem.copyAsync({ from: sourceUri, to: dest });
  return dest;
}

/**
 * Write a base64-encoded image into MEDIA_DIR under a fresh filename. Returns
 * the stable absolute destination path. Mirrors {@link copyToMediaDir} but for
 * bytes that arrive embedded (base64) rather than as a source URI — used by the
 * data-import path to materialise photos carried inside a v3 backup.
 */
export async function writeBase64ToMediaDir(base64: string, ext: string): Promise<string> {
  await ensureMediaDir();
  const filename = buildMediaFilename(`x.${ext}`);
  const dest = `${MEDIA_DIR}${filename}`;
  await FileSystem.writeAsStringAsync(dest, base64, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return dest;
}

/**
 * Delete a media file. Silently swallows "file not found" and any IO error —
 * the goal is no orphans, not crashing on a double-delete.
 */
export async function deleteMediaFile(filePath: string): Promise<void> {
  try {
    const info = await FileSystem.getInfoAsync(filePath);
    if (info.exists) {
      await FileSystem.deleteAsync(filePath, { idempotent: true });
    }
  } catch {
    // Swallow — file may already be gone, or the path may be on a volume we
    // can't touch. A failed cleanup must never block the user's action.
  }
}
