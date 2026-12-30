import type Database from "better-sqlite3";

export interface SourceRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  data: Record<string, unknown>;
}

/**
 * Filters a polled batch down to records this routine has not fired for yet,
 * and marks them as seen. Used by "new record" triggers (e.g. new candidate).
 * Side effect: inserts one row per returned record into `seen_records`.
 * @param {Database.Database} db - Open app database.
 * @param {string} routineId - Routine whose trigger is polling.
 * @param {SourceRecord[]} records - Latest batch from the source system.
 * @returns {SourceRecord[]} Records that should fire the routine, in input order.
 */
export function newRecords(
  db: Database.Database,
  routineId: string,
  records: SourceRecord[],
): SourceRecord[] {
  // Keyed by record id only: an edit must not fire a "new record" trigger (SPEC §4).
  // The prefix check honours rows written by the older `id@updatedAt` key.
  const seen = db.prepare(
    "SELECT 1 FROM seen_records WHERE routine_id = ? AND substr(record_key, 1, length(?) + 1) = ? || '@'",
  );
  const insert = db.prepare("INSERT OR IGNORE INTO seen_records (routine_id, record_key) VALUES (?, ?)");
  return records.filter((r) => !seen.get(routineId, r.id, r.id) && insert.run(routineId, r.id).changes === 1);
}
