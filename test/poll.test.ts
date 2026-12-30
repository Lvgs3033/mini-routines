import { expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { newRecords } from "../src/triggers/poll.js";

it("fires once per new record across polls", () => {
  const db = openDb();
  const batch = [
    { id: "c1", createdAt: "2026-01-14T08:00:00Z", updatedAt: "2026-01-14T08:00:00Z", data: {} },
    { id: "c2", createdAt: "2026-01-14T08:05:00Z", updatedAt: "2026-01-14T08:05:00Z", data: {} },
  ];
  expect(newRecords(db, "r1", batch).map((r) => r.id)).toEqual(["c1", "c2"]);
  expect(newRecords(db, "r1", batch)).toEqual([]);
});

it("does not fire again when a record is edited", () => {
  const db = openDb();
  const c1 = { id: "c1", createdAt: "2026-01-14T08:00:00Z", updatedAt: "2026-01-14T08:00:00Z", data: {} };
  newRecords(db, "r1", [c1]);
  expect(newRecords(db, "r1", [{ ...c1, updatedAt: "2026-01-15T08:00:00Z" }])).toEqual([]);
});
