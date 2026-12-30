import { expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { createRoutine, editRoutine, listRuns, recordRun } from "../src/routines/service.js";
import type { Plan } from "../src/graphs/planner.js";

const plan: Plan = {
  name: "Digest",
  trigger: { kind: "schedule", schedule: { kind: "daily", time: "09:00", timeZone: "Europe/London" } },
  steps: [{ tool: "gmail_search_messages", description: "find mail", args: { query: "is:unread" }, needsApproval: false }],
};

it("records and lists runs", () => {
  const db = openDb();
  const id = createRoutine(db, { name: "Digest", plan });
  recordRun(db, id, "completed", "ok");
  expect(listRuns(db, id)).toHaveLength(1);
});

it("editing bumps the version", () => {
  const db = openDb();
  const id = createRoutine(db, { name: "Digest", plan });
  expect(editRoutine(db, id, plan)).toBe(2);
});
