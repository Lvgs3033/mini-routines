import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { buildRunnerGraph, decide, type ApprovalRequest } from "./graphs/runner.js";
import { currentPlan, getRun, recordRun, updateRun, type RunStatus } from "./routines/service.js";

export interface RunOutcome {
  runId: string;
  status: RunStatus;
  /** Present when status is "waiting_approval". */
  approval?: ApprovalRequest;
  /** Safe to show the user. */
  message: string;
}

interface Deps {
  db: Database.Database;
  checkpointer: BaseCheckpointSaver;
  model: BaseChatModel;
  /** Receives the real error; users only ever see `message`. */
  log: (err: unknown) => void;
}

/** Starts a run of a routine's current version. Stops at the first step needing approval. */
export async function startRun(deps: Deps, routineId: string): Promise<RunOutcome> {
  const { version, plan } = currentPlan(deps.db, routineId);
  const runId = randomUUID();
  recordRun(deps.db, routineId, "running", undefined, { id: runId, version });
  return drive(deps, runId, { routineId, steps: plan.steps });
}

/** Applies the owner's decision to a waiting run. Safe to call from a new process. */
export async function decideRun(deps: Deps, runId: string, approved: boolean): Promise<RunOutcome> {
  const run = getRun(deps.db, runId);
  if (!run) return { runId, status: "failed", message: "There is no run with that id." };
  const refuse = (message: string) => ({ runId, status: run.status as RunStatus, message });
  if (run.status !== "waiting_approval") return refuse(`That run is not waiting for approval (it is ${run.status}).`);
  if (approved && currentPlan(deps.db, run.routine_id).version !== run.version) {
    // SPEC §1: only the current version runs.
    updateRun(deps.db, runId, "superseded", "The routine was edited while this run waited.", "waiting_approval");
    return { runId, status: "superseded", message: "The routine was edited after this run started, so it was not run. Start a new run." };
  }
  // Claim the run so a second approval cannot execute the step twice.
  if (!updateRun(deps.db, runId, "running", undefined, "waiting_approval")) return refuse("That run is already being handled.");
  return drive(deps, runId, decide(approved));
}

/** Continues a run whose process died while a step was executing. That step runs again. */
export async function continueRun(deps: Deps, runId: string): Promise<RunOutcome> {
  const run = getRun(deps.db, runId);
  if (run?.status !== "running") return { runId, status: "failed", message: "Only an interrupted, still-running run can be continued." };
  return drive(deps, runId, null);
}

async function drive(deps: Deps, runId: string, input: unknown): Promise<RunOutcome> {
  const graph = buildRunnerGraph({ model: deps.model, checkpointer: deps.checkpointer });
  try {
    const out = (await graph.invoke(input as never, { configurable: { thread_id: runId }, recursionLimit: 100 })) as {
      results: string[];
      rejected: boolean;
      __interrupt__?: { value: ApprovalRequest }[];
    };
    const approval = out.__interrupt__?.[0]?.value;
    if (approval) {
      updateRun(deps.db, runId, "waiting_approval");
      return { runId, status: "waiting_approval", approval, message: `Step ${approval.stepNumber} is waiting for your approval.` };
    }
    if (out.rejected) {
      updateRun(deps.db, runId, "rejected", "A step was declined.");
      return { runId, status: "rejected", message: "You declined the step, so the run stopped there." };
    }
    updateRun(deps.db, runId, "completed", out.results.at(-1));
    return { runId, status: "completed", message: out.results.join("\n---\n") };
  } catch (err) {
    deps.log(err);
    const message = "A step could not be completed. Check the model is running and the app is connected, then run the routine again.";
    updateRun(deps.db, runId, "failed", message);
    return { runId, status: "failed", message };
  }
}
