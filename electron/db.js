// electron/db.js  –  ESM (package.json has "type": "module")
//
// SQLite layer backed by the built-in `node:sqlite` (`DatabaseSync`) that
// ships with Node 24 / Electron 45.  No native rebuild is needed.
//
// Exports:
//   initDb(dbPath)         Open (or create) the database
//   insertDroneRecord(rec) Write one row, returns the lastID
//   purgeOlderThan(cutoff) Delete rows with detected_at < cutoff, returns count
//   closeDb()              Close the database cleanly

import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import fs from 'node:fs';

let db = /** @type {import('node:sqlite').DatabaseSync|null} */ (null);
let stmtInsert = /** @type {import('node:sqlite').StatementSync|null} */ (null);

/**
 * @typedef {object} DroneRecord
 * @property {string|null} [uid]
 * @property {string} key
 * @property {string} [name]
 * @property {number} [latitude]
 * @property {number} [longitude]
 * @property {number} [altitude]
 * @property {number} [heading]
 * @property {number} [distance]
 * @property {number} [signalStrength]
 * @property {number} [targetId]
 * @property {number} [frequency]
 * @property {string} detected_at   // ISO-8601 UTC, stamped in main.js
 */

/**
 * Open (or create) the SQLite database and initialise the schema.
 * Safe to call more than once — it is a no-op after the first call.
 *
 * @param {string} dbPath  absolute path to the .db file
 * @returns {boolean} true on success, false on failure (caller logs)
 */
export function initDb(dbPath) {
  if (db) return true; // already initialised

  try {
    // Ensure the parent directory exists
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    db = new DatabaseSync(dbPath);

    // WAL mode for concurrent reads while writing
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA auto_vacuum = INCREMENTAL');

    // Schema
    db.exec(`
      CREATE TABLE IF NOT EXISTS drone_detections (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        uid             TEXT,
        key             TEXT,
        target_id       INTEGER,
        name            TEXT,
        latitude        REAL,
        longitude       REAL,
        altitude        INTEGER,
        heading         INTEGER,
        distance        INTEGER,
        signal_strength REAL,
        frequency       REAL,
        detected_at     TEXT    NOT NULL
      )
    `);

    // Migrate databases created before the `key` column existed.
    const existingColumns = db.prepare('PRAGMA table_info(drone_detections)').all().map((c) => c.name);
    if (!existingColumns.includes('key')) {
      db.exec('ALTER TABLE drone_detections ADD COLUMN key TEXT');
    }

    // Helpful indexes
    db.exec('CREATE INDEX IF NOT EXISTS idx_detections_uid_time ON drone_detections (uid, detected_at)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_detections_key_time ON drone_detections (key, detected_at)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_detections_time     ON drone_detections (detected_at)');

    // Prepared statement for fast inserts
    stmtInsert = db.prepare(`
      INSERT INTO drone_detections
        (uid, key, target_id, name, latitude, longitude, altitude, heading, distance,
         signal_strength, frequency, detected_at)
      VALUES
        (:uid, :key, :targetId, :name, :latitude, :longitude, :altitude, :heading, :distance,
         :signalStrength, :frequency, :detected_at)
    `);

    return true;
  } catch (err) {
    console.error('[db] init failed:', err);
    return false;
  }
}

/**
 * Insert one drone record.  Returns the new row id, or -1 on failure.
 * @param {DroneRecord} rec
 * @returns {number}
 */
export function insertDroneRecord(rec) {
  if (!db || !stmtInsert) return -1;
  try {
    const info = stmtInsert.run({
      uid: rec.uid ?? null,
      key: rec.key ?? null,
      targetId: rec.targetId ?? null,
      name: rec.name ?? null,
      latitude: rec.latitude ?? null,
      longitude: rec.longitude ?? null,
      altitude: rec.altitude ?? null,
      heading: rec.heading ?? null,
      distance: rec.distance ?? null,
      signalStrength: rec.signalStrength ?? null,
      frequency: rec.frequency ?? null,
      detected_at: rec.detected_at
    });
    return Number(info.lastInsertRowid) || -1;
  } catch (err) {
    console.error('[db] insert failed:', err);
    return -1;
  }
}

/**
 * Delete rows whose detected_at is strictly before `cutoff` (ISO‑8601).
 * Also runs incremental vacuum and a WAL checkpoint so disk space is freed.
 *
 * @param {string} cutoff  ISO-8601 string
 * @returns {number}  rows deleted, or -1 on error
 */
export function purgeOlderThan(cutoff) {
  if (!db) return -1;
  try {
    const info = db.prepare('DELETE FROM drone_detections WHERE detected_at < ?').run(cutoff);
    const deleted = info.changes;

    // Reclaim disk space
    db.exec('PRAGMA incremental_vacuum');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');

    return deleted;
  } catch (err) {
    console.error('[db] purge failed:', err);
    return -1;
  }
}

const COLUMNS = `id, uid, key, target_id, name, latitude, longitude, altitude,
                 heading, distance, signal_strength, frequency, detected_at`;

/**
 * Paginated query.  Returns `{ rows, total }`.
 *
 * @param {number} page     1-based page number
 * @param {number} pageSize  rows per page (1–1000)
 */
export function queryRecordsPage(page, pageSize) {
  if (!db) return { rows: [], total: 0 };
  const p = Math.max(1, Number(page) || 1);
  const s = Math.max(1, Math.min(1000, Number(pageSize) || 100));
  try {
    const total = db.prepare('SELECT COUNT(*) AS cnt FROM drone_detections').get()?.cnt ?? 0;
    const rows = db
      .prepare(`SELECT ${COLUMNS} FROM drone_detections ORDER BY detected_at DESC LIMIT ? OFFSET ?`)
      .all(s, (p - 1) * s);
    return { rows, total };
  } catch (err) {
    console.error('[db] query failed:', err);
    return { rows: [], total: 0 };
  }
}

/** Convenience: just the most recent N rows (used by the old IPC). */
export function queryRecentRecords(limit) {
  const n = Math.max(1, Math.min(10000, Number(limit) || 100));
  return queryRecordsPage(1, n).rows;
}

/** Close the database gracefully. */
export function closeDb() {
  if (db) {
    try { db.close(); } catch { /* ignore */ }
    db = null;
  }
  stmtInsert = null;
}
