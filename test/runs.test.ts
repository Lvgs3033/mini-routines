import { expect, it } from "vitest";
import { MemorySaver } from "@langchain/langgraph";
import { openDb } from "../src/db.js";
import { createRoutine, editRoutine, getRun } from "../src/routines/service.js";
import { decideRun, startRun } from "../src/runs.js";
import type { Plan } from "../src/graphs/planner.js";

const plan: Plan = {
  name: "Cleanup",
  trigger: { kind: "schedule", schedule: { kind: "daily", time: "09:00", timeZone: "Europe/London" } },
  steps: [{ tool: "gmail_delete_message", description: "delete spam", args: { query: "spam" }, needsApproval: true }],
};
const deps = () => ({ db: openDb(), checkpointer: new MemorySaver(), model: {} as never, log: () => {} });

it("does not run a waiting version after the routine was edited", async () => {
  const d = deps();
  const id = createRoutine(d.db, { name: plan.name, plan });
  const { runId, status } = await startRun(d, id);
  expect(status).toBe("waiting_approval");
  editRoutine(d.db, id, plan);
  expect((await decideRun(d, runId, true)).status).toBe("superseded");
  expect(getRun(d.db, runId)?.version).toBe(1);
});
