import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { Plan } from "../graphs/planner.js";

export type RunStatus = "running" | "waiting_approval" | "completed" | "failed" | "rejected" | "superseded";

export interface RunRow {
  id: string;
  routine_id: string;
  version: number;
  status: string;
  output: string | null;
  started_at: string;
}

/**
 * Creates a routine at version 1 from an approved plan.
 * Side effect: inserts into `routines` and `routine_versions`.
 * @param {Database.Database} db - Open app database.
 * @param {Object} opts
 * @param {string} opts.name - Display name.
 * @param {Plan} opts.plan - Validated planner output.
 * @returns {string} The new routine id.
 */
export function createRoutine(db: Database.Database, opts: { name: string; plan: Plan }): string {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare("INSERT INTO routines VALUES (?, ?, 1, ?)").run(id, opts.name, now);
    db.prepare("INSERT INTO routine_versions VALUES (?, 1, ?, ?)").run(id, JSON.stringify(opts.plan), now);
  })();
  return id;
}

/**
 * Saves an edited plan as a new version and makes it current.
 * Side effect: inserts into `routine_versions`, updates `routines.current_version`.
 * @param {Database.Database} db - Open app database.
 * @param {string} routineId - Routine to edit.
 * @param {Plan} plan - Validated planner output for the new version.
 * @returns {number} The new version number.
 * @throws {Error} When the routine does not exist.
 */
export function editRoutine(db: Database.Database, routineId: string, plan: Plan): number {
  const row = db.prepare("SELECT current_version FROM routines WHERE id = ?").get(routineId) as
    | { current_version: number }
    | undefined;
  if (!row) throw new Error(`routine ${routineId} not found`);
  const version = row.current_version + 1;
  db.transaction(() => {
    db.prepare("INSERT INTO routine_versions VALUES (?, ?, ?, ?)").run(
      routineId, version, JSON.stringify(plan), new Date().toISOString(),
    );
    db.prepare("UPDATE routines SET current_version = ? WHERE id = ?").run(version, routineId);
  })();
  return version;
}

/**
 * Returns the current plan of a routine.
 * @param {Database.Database} db - Open app database.
 * @param {string} routineId - Routine id.
 * @returns {{version: number, plan: Plan}} Current version and its plan.
 * @throws {Error} When the routine does not exist.
 */
export function currentPlan(db: Database.Database, routineId: string): { version: number; plan: Plan } {
  const row = db
    .prepare(
      `SELECT v.version, v.plan_json FROM routines r
       JOIN routine_versions v ON v.routine_id = r.id AND v.version = r.current_version
       WHERE r.id = ?`,
    )
    .get(routineId) as { version: number; plan_json: string } | undefined;
  if (!row) throw new Error(`routine ${routineId} not found`);
  return { version: row.version, plan: JSON.parse(row.plan_json) };
}

/**
 * Records a run. Pass \`opts.version\` when the run started earlier, so it stays with the
 * version that produced it (SPEC §2) even if the routine was edited meanwhile.
 * @param {Database.Database} db - Open app database.
 * @param {string} routineId - Routine that ran.
 * @param {string} status - See RunStatus.
 * @param {string} [output] - Final output or user-safe summary.
 * @param {{id?: string, version?: number}} [opts] - Run id (= graph thread id) and version.
 * @returns {string} The run id.
 */
export function recordRun(
  db: Database.Database,
  routineId: string,
  status: RunStatus,
  output?: string,
  opts: { id?: string; version?: number } = {},
): string {
  const version = opts.version ?? currentPlan(db, routineId).version;
  const id = opts.id ?? randomUUID();
  db.prepare("INSERT INTO runs VALUES (?, ?, ?, ?, ?, ?)").run(
    id, routineId, version, status, output ?? null, new Date().toISOString(),
  );
  return id;
}

/** Returns one run by id, or undefined. */
export function getRun(db: Database.Database, runId: string): RunRow | undefined {
  return db.prepare("SELECT * FROM runs WHERE id = ?").get(runId) as RunRow | undefined;
}

/**
 * Moves a run to a new status. With \`from\`, only if it is still in that status, so two
 * concurrent approvals cannot both execute the step.
 * @returns {boolean} Whether a row changed.
 */
export function updateRun(
  db: Database.Database,
  runId: string,
  status: RunStatus,
  output?: string,
  from?: RunStatus,
): boolean {
  const sql = "UPDATE runs SET status = ?, output = COALESCE(?, output) WHERE id = ?";
  const res = from
    ? db.prepare(`${sql} AND status = ?`).run(status, output ?? null, runId, from)
    : db.prepare(sql).run(status, output ?? null, runId);
  return res.changes === 1;
}

/**
 * Lists runs of the routine's current version, newest first.
 * @param {Database.Database} db - Open app database.
 * @param {string} routineId - Routine id.
 * @returns {RunRow[]} Runs of the current version.
 */
export function listRuns(db: Database.Database, routineId: string): RunRow[] {
  return db
    .prepare(
      `SELECT runs.* FROM runs JOIN routines r ON r.id = runs.routine_id
       WHERE runs.routine_id = ? AND runs.version = r.current_version
       ORDER BY runs.started_at DESC`,
    )
    .all(routineId) as RunRow[];
}
