import Database from "better-sqlite3";

/**
 * Opens the app database and creates the tables if they are missing.
 * @param {string} [path=":memory:"] - SQLite file path, or ":memory:" for tests.
 * @returns {Database.Database} An open better-sqlite3 handle.
 */
export function openDb(path = ":memory:"): Database.Database {
  const db = new Database(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS routines (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      current_version INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS routine_versions (
      routine_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      plan_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (routine_id, version)
    );
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      routine_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      status TEXT NOT NULL,
      output TEXT,
      started_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS seen_records (
      routine_id TEXT NOT NULL,
      record_key TEXT NOT NULL,
      PRIMARY KEY (routine_id, record_key)
    );
  `);
  return db;
}
