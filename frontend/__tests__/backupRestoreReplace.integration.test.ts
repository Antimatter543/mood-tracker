/**
 * INTEGRATION test: Restore of a SoulSync backup REPLACES the data, as its
 * dialog promises ("This will replace your current data with the imported
 * data"), on a real SQLite engine at the SHIPPED schema (every migration).
 *
 * The bug this pins (found on a phone, 2026-12-04): restoring a 120-entry
 * backup over 300 local entries left 300 entries. The restore upserted the
 * backup's ids with INSERT OR REPLACE, merged activities and groups by name,
 * and left every other local row alone, so a local entry whose id matched a
 * backup id was silently overwritten by an unrelated entry and the rest stayed.
 *
 * What a restore must leave (decisions are in applyBackupData's header):
 *  - entries, their activity links and photos, activities and groups: exactly
 *    the backup's, ids included. Binned local entries go too.
 *  - settings: the backup's keys win; keys the backup does not have are kept.
 *  - health_metrics: kept (not in a backup; it is a copy of Health Connect).
 *  - photo files of local entries that are gone: deleted, only after COMMIT,
 *    only inside the app's media dir, never one the restored rows still use.
 *  - any failure: the old data, byte for byte, and no new photo files.
 *  - the Daylio path (appendEntries) still ADDS and deletes nothing.
 */
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';

jest.mock('expo-document-picker');
jest.mock('expo-file-system/legacy', () => require('../__mocks__/expo-file-system'));
jest.mock('expo-sharing');

import { applyBackupData, importDatabaseData } from '@/databases/data-export';
import { MEDIA_DIR } from '@/databases/mediaHelpers';
import { __setWriteConnectionForTests } from '@/databases/writeTransaction';
import { resetWriteLayer } from '@/testing/fakeDb';
import { countRows, describeSqlite, openMigratedSqlite, type SqliteAdapter } from '@/testing/realSqlite';

const iso = (i: number) => new Date(Date.UTC(2025, 0, 1, 12) + i * 3_600_000).toISOString();

type BackupEntry = {
  id: number;
  mood: number | null;
  notes: string | null;
  date: string;
  starred_at?: string | null;
  activity_ids: string | null;
  activity_names: string | null;
  photos?: unknown[];
};

/** A v3-shaped backup: 3 groups (ids colliding with local ones), 6 activities, `n` entries. */
function makeBackup(n: number, over: { notes?: (i: number) => string } = {}) {
  const activityGroups = [
    { id: 1, name: 'Moods', sort_order: 2 },
    { id: 2, name: 'Body', sort_order: 1 },
    { id: 7, name: 'Hobbies', sort_order: 3 },
  ];
  const activities = [
    { id: 1, name: 'Joy', group_id: 1, icon_family: 'Feather', icon_name: 'smile', position: 1 },
    { id: 2, name: 'Dread', group_id: 1, icon_family: 'Feather', icon_name: 'frown', position: 2 },
    { id: 3, name: 'Run', group_id: 2, icon_family: 'MaterialCommunityIcons', icon_name: 'run', position: 1 },
    { id: 4, name: 'Swim', group_id: 2, icon_family: 'Feather', icon_name: 'droplet', position: 2 },
    { id: 9, name: 'Chess', group_id: 7, icon_family: 'Feather', icon_name: 'grid', position: 1 },
    { id: 12, name: 'Guitar', group_id: 7, icon_family: 'Feather', icon_name: 'music', position: 2 },
  ];
  const byId = new Map(activities.map((a) => [a.id, a.name]));
  const entries: BackupEntry[] = Array.from({ length: n }, (_, k) => {
    const id = k + 1;
    const linked = [activities[id % 6].id, activities[(id + 2) % 6].id];
    return {
      id,
      mood: (id % 10) + 1,
      notes: over.notes ? over.notes(id) : `backup ${id}`,
      date: iso(id),
      starred_at: id % 7 === 0 ? iso(1000 + id) : null,
      activity_ids: linked.join(','),
      activity_names: linked.map((a) => byId.get(a)).join(','),
      photos: id === 5 ? [{ media_type: 'image', file_path: '/other/phone/p.jpg', ext: 'jpg', data_base64: 'QUJD' }] : [],
    };
  });
  return {
    version: 3,
    exportDate: '2026-01-01T00:00:00.000Z',
    data: {
      activityGroups,
      activities,
      entries,
      settings: [
        { key: 'theme', value: 'cherry' },
        { key: 'date_format', value: 'dmy' },
      ],
    },
  };
}

/** Every user-data table, ordered, so two snapshots compare exactly. */
function snapshot(db: SqliteAdapter) {
  const all = (sql: string): Record<string, unknown>[] =>
    db.raw.prepare(sql).all().map((r) => ({ ...(r as object) }));
  return {
    activity_groups: all('SELECT * FROM activity_groups ORDER BY id'),
    activities: all('SELECT * FROM activities ORDER BY id'),
    entries: all('SELECT * FROM entries ORDER BY id'),
    entry_activities: all('SELECT entry_id, activity_id FROM entry_activities ORDER BY entry_id, activity_id'),
    entry_media: all('SELECT entry_id, file_path, media_type FROM entry_media ORDER BY entry_id, id'),
    user_settings: all('SELECT * FROM user_settings ORDER BY key'),
    health_metrics: all('SELECT * FROM health_metrics ORDER BY date'),
  };
}

const LOCAL_PHOTO = (id: number) => `${MEDIA_DIR}local_${id}.jpg`;

/**
 * The phone's own data on top of the shipped seeds: a local-only group and
 * activity, entries 1..n linked to seeded and local activities, the last 5
 * binned, a photo on every 10th, one health_metrics day, a local-only setting.
 */
function seedLocal(db: SqliteAdapter, n: number, notes: (i: number) => string = (i) => `local ${i}`) {
  const run = (sql: string, ...p: unknown[]) => db.raw.prepare(sql).run(...(p as never[]));
  run(`INSERT INTO activity_groups (name, sort_order) VALUES ('Phone only', 99)`);
  const gid = Number((db.raw.prepare(`SELECT id FROM activity_groups WHERE name = 'Phone only'`).get() as { id: number }).id);
  run(`INSERT INTO activities (name, group_id, icon_family, icon_name, position) VALUES ('Meditate', ?, 'Feather', 'wind', 1)`, gid);
  const meditate = Number((db.raw.prepare(`SELECT id FROM activities WHERE name = 'Meditate'`).get() as { id: number }).id);
  for (let i = 1; i <= n; i++) {
    run(
      'INSERT INTO entries (id, mood, notes, date, starred_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?)',
      i, 5, notes(i), iso(5000 + i), i % 3 === 0 ? iso(9000) : null, i > n - 5 ? iso(9500) : null
    );
    run('INSERT INTO entry_activities (entry_id, activity_id) VALUES (?, ?)', i, meditate);
    run('INSERT INTO entry_activities (entry_id, activity_id) VALUES (?, ?)', i, 1);
    if (i % 10 === 0) {
      run(`INSERT INTO entry_media (entry_id, file_path, media_type) VALUES (?, ?, 'image')`, i, LOCAL_PHOTO(i));
    }
  }
  run(`INSERT INTO health_metrics (date, sleep_total_minutes, synced_at) VALUES ('2026-01-02', 420, '2026-01-02T08:00:00Z')`);
  run(`INSERT OR REPLACE INTO user_settings (key, value) VALUES ('health_connect_opt_in', 'true')`);
  run(`INSERT OR REPLACE INTO user_settings (key, value) VALUES ('theme', 'forest')`);
}

/** Entry id -> sorted activity NAMES, resolved through the DB's own rows. */
function linkedNames(db: SqliteAdapter): Record<number, string[]> {
  const rows = db.raw
    .prepare(
      `SELECT ea.entry_id AS id, a.name AS name FROM entry_activities ea
       JOIN activities a ON a.id = ea.activity_id ORDER BY ea.entry_id, a.name`
    )
    .all() as { id: number; name: string }[];
  const out: Record<number, string[]> = {};
  for (const r of rows) (out[Number(r.id)] ??= []).push(r.name);
  return out;
}

/** Paths handed to FileSystem.deleteAsync. */
const deletedPaths = () => (FileSystem.deleteAsync as jest.Mock).mock.calls.map((c) => String(c[0]));
/** Media files written into MEDIA_DIR by this restore. */
const writtenMedia = () =>
  (FileSystem.writeAsStringAsync as jest.Mock).mock.calls
    .map((c) => String(c[0]))
    .filter((p) => p.startsWith(MEDIA_DIR));

function pickBackupFile(backup: unknown) {
  (DocumentPicker.getDocumentAsync as jest.Mock).mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///cache/backup.json' }],
  });
  // Restore reads the first bytes (format probe: "{\"d" in base64), then the file.
  (FileSystem.readAsStringAsync as jest.Mock)
    .mockResolvedValueOnce('eyJk')
    .mockResolvedValueOnce(JSON.stringify(backup));
}

describeSqlite('Restore replaces the data with the backup (real SQLite, shipped schema)', () => {
  let db: SqliteAdapter;

  beforeEach(async () => {
    jest.clearAllMocks();
    resetWriteLayer();
    (FileSystem.getInfoAsync as jest.Mock).mockResolvedValue({ exists: true });
    (FileSystem.writeAsStringAsync as jest.Mock).mockResolvedValue(undefined);
    (FileSystem.deleteAsync as jest.Mock).mockResolvedValue(undefined);
    db = await openMigratedSqlite();
    __setWriteConnectionForTests(db as never);
  });

  it('300 local entries + a 120-entry backup = exactly the backup: entries, links, activities, groups', async () => {
    seedLocal(db, 300);
    const backup = makeBackup(120);
    pickBackupFile(backup);

    const result = await importDatabaseData(db as never, { confirmRestore: async () => true });
    expect(result.success).toBe(true);

    const after = snapshot(db);
    expect(after.entries).toEqual(
      backup.data.entries.map((e) => ({
        id: e.id,
        mood: e.mood,
        notes: e.notes,
        date: e.date,
        starred_at: e.starred_at ?? null,
        deleted_at: null,
      }))
    );
    expect(after.activity_groups).toEqual(backup.data.activityGroups);
    expect(after.activities).toEqual(backup.data.activities);

    // Every entry's links resolve to the activity NAMES the backup recorded.
    const names = linkedNames(db);
    for (const e of backup.data.entries) {
      expect(names[e.id]).toEqual(e.activity_names!.split(',').sort());
    }
    expect(countRows(db, 'entry_activities')).toBe(240);

    // The one v3 photo landed in this phone's media dir; no local row survived.
    expect(after.entry_media).toHaveLength(1);
    expect(after.entry_media[0]).toMatchObject({ entry_id: 5, media_type: 'image' });
    expect(String(after.entry_media[0].file_path)).toBe(writtenMedia()[0]);
  });

  it('settings: the backup\'s keys win, keys it does not have are kept; health_metrics is kept', async () => {
    seedLocal(db, 20);
    const healthBefore = snapshot(db).health_metrics;

    await applyBackupData(makeBackup(3));

    const settings = Object.fromEntries(snapshot(db).user_settings.map((r: any) => [r.key, r.value]));
    expect(settings.theme).toBe('cherry'); // backup wins over local 'forest'
    expect(settings.date_format).toBe('dmy');
    expect(settings.health_connect_opt_in).toBe('true'); // not in the backup: kept
    expect(snapshot(db).health_metrics).toEqual(healthBefore);
  });

  it('collision: local entries 1-10 that differ from the backup\'s 1-10 become the backup\'s, with nothing local left on them', async () => {
    seedLocal(db, 10, (i) => `written on the new phone ${i}`);
    const backup = makeBackup(10, { notes: (i) => `from the old phone ${i}` });

    await applyBackupData(backup);

    const after = snapshot(db);
    expect(after.entries.map((e: any) => e.notes)).toEqual(backup.data.entries.map((e) => e.notes));
    expect(after.entries.every((e: any) => e.deleted_at === null)).toBe(true);
    // The new phone's own activity and group are gone with its entries...
    expect(after.activities).toEqual(backup.data.activities);
    expect(after.activity_groups).toEqual(backup.data.activityGroups);
    // ...and no local link or photo is left hanging on a backup entry.
    const names = linkedNames(db);
    for (const e of backup.data.entries) expect(names[e.id]).toEqual(e.activity_names!.split(',').sort());
    expect(after.entry_media.map((m: any) => m.entry_id)).toEqual([5]);
  });

  it('binned local entries are purged too, and the photos of entries now gone are deleted after commit', async () => {
    seedLocal(db, 30); // entries 26-30 binned; photos on 10, 20, 30
    await applyBackupData(makeBackup(4));

    expect(countRows(db, 'entries', 'deleted_at IS NOT NULL')).toBe(0);
    expect(countRows(db, 'entries')).toBe(4);
    expect(deletedPaths().sort()).toEqual([LOCAL_PHOTO(10), LOCAL_PHOTO(20), LOCAL_PHOTO(30)]);
  });

  it('never deletes a file the restored rows still use, or one outside the media dir', async () => {
    // A v2 backup made on THIS phone references the same photo files by path.
    const run = (sql: string, ...p: unknown[]) => db.raw.prepare(sql).run(...(p as never[]));
    run(`INSERT INTO entries (id, mood, notes, date) VALUES (1, 5, 'a', '${iso(1)}')`);
    run(`INSERT INTO entries (id, mood, notes, date) VALUES (2, 5, 'b', '${iso(2)}')`);
    run(`INSERT INTO entry_media (entry_id, file_path, media_type) VALUES (1, '${LOCAL_PHOTO(1)}', 'image')`);
    run(`INSERT INTO entry_media (entry_id, file_path, media_type) VALUES (2, '/somewhere/else/x.jpg', 'image')`);
    run(`INSERT INTO entry_media (entry_id, file_path, media_type) VALUES (2, '${LOCAL_PHOTO(2)}', 'image')`);
    // A path an older imported backup planted: under MEDIA_DIR by prefix, outside it in fact.
    run(`INSERT INTO entry_media (entry_id, file_path, media_type) VALUES (2, '${MEDIA_DIR}../SQLite/moodTracker.db', 'image')`);
    run(`INSERT INTO entry_media (entry_id, file_path, media_type) VALUES (2, '${MEDIA_DIR}sub/x.jpg', 'image')`);

    await applyBackupData({
      version: 2,
      data: {
        activityGroups: [],
        activities: [],
        entries: [
          { id: 1, mood: 6, notes: 'a', date: iso(1), activity_ids: null, photos: [{ file_path: LOCAL_PHOTO(1), media_type: 'image' }] },
        ],
        settings: [],
      },
    });

    expect(snapshot(db).entry_media).toEqual([{ entry_id: 1, file_path: LOCAL_PHOTO(1), media_type: 'image' }]);
    expect(deletedPaths()).toEqual([LOCAL_PHOTO(2)]);
  });

  describe('a failure part-way leaves the old data exactly as it was', () => {
    const badBackups: [string, (b: ReturnType<typeof makeBackup>) => void][] = [
      ['an entry that breaks NOT NULL (no mood)', (b) => { b.data.entries[60].mood = null; }],
      ['two groups with the same id', (b) => { b.data.activityGroups[2].id = 1; }],
      ['a group with no name (NOT NULL)', (b) => { (b.data.activityGroups[1] as any).name = null; }],
      ['two entries with the same id', (b) => { b.data.entries[80].id = 3; }],
    ];

    it.each(badBackups)('%s', async (_name, breakIt) => {
      seedLocal(db, 300);
      const before = snapshot(db);
      const backup = makeBackup(120);
      breakIt(backup);

      await expect(applyBackupData(backup)).rejects.toThrow();

      expect(snapshot(db)).toEqual(before);
      // The restore's own photo file is cleaned up; no OLD photo was touched.
      const written = writtenMedia();
      expect(deletedPaths().sort()).toEqual([...written].sort());
      expect(deletedPaths().some((p) => p.includes('local_'))).toBe(false);
    });

    it('refuses a backup missing its entries, activities or groups before writing anything', async () => {
      seedLocal(db, 12);
      const before = snapshot(db);
      for (const key of ['entries', 'activities', 'activityGroups'] as const) {
        const backup: any = makeBackup(5);
        delete backup.data[key];
        await expect(applyBackupData(backup)).rejects.toThrow(/Nothing was changed/);
        expect(snapshot(db)).toEqual(before);
      }
      expect(writtenMedia()).toEqual([]);
    });
  });

  // Real exports can carry an ORPHAN activity: the export is `SELECT * FROM
  // activities`, and a group deleted with foreign_keys OFF (older builds, the
  // FK-off rebuild in lifecycle.ts) left its activities behind. The app never
  // shows them, so refusing the restore over one would lock the user out.
  it('an orphan activity (its group is not in the backup) is skipped with its links; everything else is exact', async () => {
    seedLocal(db, 50);
    const backup = makeBackup(30);
    const orphan = { id: 40, name: 'Knitting', group_id: 99, icon_family: 'Feather', icon_name: 'scissors', position: 1 };
    backup.data.activities.push(orphan);
    // Entry 6 also links the orphan.
    const six = backup.data.entries[5];
    six.activity_ids = `${six.activity_ids},40`;
    six.activity_names = `${six.activity_names},Knitting`;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await applyBackupData(backup);
    warn.mockRestore();

    expect(result.importedEntries).toBe(30);
    const after = snapshot(db);
    expect(after.activity_groups).toEqual(backup.data.activityGroups);
    expect(after.activities).toEqual(backup.data.activities.filter((a) => a !== orphan));
    expect(after.entries).toHaveLength(30);
    expect(countRows(db, 'entry_activities', 'activity_id = 40')).toBe(0);
    // Every other link is exactly what the backup recorded.
    const names = linkedNames(db);
    for (const e of backup.data.entries) {
      expect(names[e.id]).toEqual(e.activity_names!.split(',').filter((n) => n !== 'Knitting').sort());
    }
  });

  it('a v1 backup (no icon_family, sort_order, starred_at or photos) restores, with the old fallbacks', async () => {
    seedLocal(db, 40);
    const v1 = {
      version: 1,
      exportDate: '2024-01-01T00:00:00.000Z',
      data: {
        activityGroups: [{ id: 1, name: 'Emotions' }, { id: 2, name: 'Sleep' }],
        activities: [
          { id: 1, name: 'Happy', group_id: 1, icon_name: 'smile', position: 0 },
          { id: 2, name: 'Nap', group_id: 2, icon_name: null },
        ],
        entries: [
          { id: 1, mood: 7, notes: 'old', date: '2024-01-01T10:00:00.000Z', activity_ids: '1,2', activity_names: 'Happy,Nap' },
          { id: 2, mood: 3, notes: null, date: '2024-01-02T10:00:00.000Z', activity_ids: null, activity_names: null },
        ],
        settings: [{ key: 'theme_mode', value: 'light' }],
      },
    };

    await applyBackupData(v1);

    const after = snapshot(db);
    // Array order is the group order for backups that predate sort_order.
    expect(after.activity_groups).toEqual([
      { id: 1, name: 'Emotions', sort_order: 1 },
      { id: 2, name: 'Sleep', sort_order: 2 },
    ]);
    expect(after.activities).toEqual([
      { id: 1, name: 'Happy', group_id: 1, icon_family: 'Feather', icon_name: 'smile', position: 0 },
      { id: 2, name: 'Nap', group_id: 2, icon_family: 'Feather', icon_name: 'circle', position: 0 },
    ]);
    expect(after.entries).toEqual([
      { id: 1, mood: 7, notes: 'old', date: '2024-01-01T10:00:00.000Z', starred_at: null, deleted_at: null },
      { id: 2, mood: 3, notes: null, date: '2024-01-02T10:00:00.000Z', starred_at: null, deleted_at: null },
    ]);
    expect(linkedNames(db)).toEqual({ 1: ['Happy', 'Nap'] });
    expect(after.entry_media).toEqual([]);
  });

  it('a v2 backup (path-only photos) restores its photo references', async () => {
    seedLocal(db, 15);
    await applyBackupData({
      version: 2,
      data: {
        activityGroups: [{ id: 3, name: 'Social' }],
        activities: [{ id: 5, name: 'Friends', group_id: 3, icon_family: 'Feather', icon_name: 'users', position: 1 }],
        entries: [
          {
            id: 9, mood: 8, notes: 'v2', date: iso(9), activity_ids: '5', activity_names: 'Friends',
            photos: [{ file_path: '/old/device/p.jpg', media_type: 'image' }],
          },
        ],
        settings: [],
      },
    });

    const after = snapshot(db);
    expect(after.entries.map((e: any) => e.id)).toEqual([9]);
    expect(after.entry_media).toEqual([{ entry_id: 9, file_path: '/old/device/p.jpg', media_type: 'image' }]);
    expect(linkedNames(db)).toEqual({ 9: ['Friends'] });
  });

  it('new entries after a restore never reuse an id the phone already handed out', async () => {
    seedLocal(db, 300);
    await applyBackupData(makeBackup(120));
    db.raw.prepare(`INSERT INTO entries (mood, notes, date) VALUES (5, 'new', '${iso(1)}')`).run();
    const id = Number((db.raw.prepare(`SELECT MAX(id) AS id FROM entries`).get() as { id: number }).id);
    expect(id).toBeGreaterThan(300);
  });

  it('the Daylio path (appendEntries) still ADDS: every local entry, link and activity stays', async () => {
    seedLocal(db, 25);
    const before = snapshot(db);

    const result = await applyBackupData(
      {
        version: 2,
        data: {
          activityGroups: [{ id: 1, name: 'Daylio' }],
          activities: [{ id: 1, name: 'Walk', group_id: 1 }],
          entries: [
            { id: 1, mood: 9, notes: 'from daylio', date: iso(77), activity_ids: '1', photos: [] },
            { id: 2, mood: 4, notes: null, date: iso(78), activity_ids: '', photos: [] },
          ],
        },
      },
      { appendEntries: true }
    );

    expect(result.importedEntries).toBe(2);
    const after = snapshot(db);
    // Everything that was there is still there, unchanged...
    expect(after.entries.slice(0, 25)).toEqual(before.entries);
    expect(after.entries).toHaveLength(27);
    for (const row of before.entry_activities) expect(after.entry_activities).toContainEqual(row);
    for (const row of before.activities) expect(after.activities).toContainEqual(row);
    expect(after.entry_media).toEqual(before.entry_media);
    expect(after.user_settings).toEqual(before.user_settings);
    // ...the new rows got fresh ids, and no file was deleted.
    expect(after.entries.slice(25).map((e: any) => e.notes)).toEqual(['from daylio', null]);
    expect(after.entries.slice(25).every((e: any) => e.id > 25)).toBe(true);
    expect(deletedPaths()).toEqual([]);
  });
});
