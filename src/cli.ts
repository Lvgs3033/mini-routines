import "dotenv/config";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { openDb } from "./db.js";
import { DEFAULT_MODEL, getModel } from "./llm/model.js";
import { buildPlannerGraph, resumeWith, type Failure, type Plan } from "./graphs/planner.js";
import type { Question } from "./graphs/policy.js";
import { nextRun } from "./schedule/nextRun.js";
import { createRoutine, listRuns } from "./routines/service.js";
import { continueRun, decideRun, startRun, type RunOutcome } from "./runs.js";

const USAGE = `usage:
  npm run plan -- "<request>" [--tz Europe/London] [--yes]
  npm run answer -- <threadId> "<answer>" ["<answer to 2nd question>"]
  npm run save -- <threadId>
  npm run run-routine -- <routineId> [--wait]
  npm run approve -- <runId>
  npm run reject -- <runId>
  npm run runs -- <routineId>
  npm run resume -- <runId>`;

const DATA = process.env.DATA_DIR ?? "data";

/** Keeps the real error for developers; the user sees only a plain message (SPEC §7). */
function log(err: unknown): void {
  appendFileSync(`${DATA}/error.log`, `${new Date().toISOString()} ${(err as Error)?.stack ?? String(err)}\n`);
}

function open() {
  mkdirSync(DATA, { recursive: true });
  return { db: openDb(`${DATA}/app.db`), checkpointer: SqliteSaver.fromConnString(`${DATA}/checkpoints.db`) };
}

const model = () => getModel();
const plannerModel = () => getModel(undefined, { json: true });
// Local models are far slower than the 30s product limit, so they get longer by default.
const timeoutMs = () =>
  Number(process.env.PLANNER_TIMEOUT_MS ?? ((process.env.MODEL ?? DEFAULT_MODEL).startsWith("ollama:") ? 180_000 : 30_000));

interface PlannerOutput {
  plan: Plan | null;
  failure: Failure | null;
  errors: string[];
  usage: { input: number; output: number; calls: number };
  __interrupt__?: { value: { questions: Question[] } }[];
}

function printQuestions(questions: Question[]): void {
  for (const q of questions) {
    console.log(`\n? ${q.question}`);
    q.options?.forEach((o, i) => console.log(`    ${i + 1}) ${o.name}`));
  }
}

/** Shows the planner's result, asking follow-up questions for as long as a terminal can answer. */
async function planning(deps: ReturnType<typeof open>, threadId: string, input: unknown, autoSave: boolean) {
  const graph = buildPlannerGraph({ model: plannerModel(), checkpointer: deps.checkpointer, timeoutMs: timeoutMs() });
  const config = { configurable: { thread_id: threadId }, recursionLimit: 50 };
  const rl = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;
  try {
    let out = (await graph.invoke(input as never, config)) as PlannerOutput;
    while (out.__interrupt__) {
      const { questions } = out.__interrupt__[0].value;
      printQuestions(questions);
      if (!rl) {
        console.log(`\nAnswer with:\n  npm run answer -- ${threadId} "<your answer>"`);
        return;
      }
      console.log(`(to answer later: npm run answer -- ${threadId} "<answer>")`);
      const answers: string[] = [];
      for (const q of questions) answers.push(await rl.question(`${q.question} > `));
      out = (await graph.invoke(resumeWith(answers) as never, config)) as PlannerOutput;
    }

    for (const e of out.errors) log(new Error(`planner ${threadId}: ${e}`));
    console.log(`\ntokens in/out: ${out.usage.input}/${out.usage.output}  model calls: ${out.usage.calls}`);
    if (!out.plan) {
      console.log(out.failure?.message);
      process.exitCode = 1;
      return;
    }
    showPlan(out.plan);
    const ok = autoSave || (rl && /^y(es)?$/i.test((await rl.question("Save this routine? (y/N) ")).trim()));
    if (ok) await save(deps, threadId);
    else console.log(`Not saved. To approve it later:\n  npm run save -- ${threadId}`);
  } finally {
    rl?.close();
  }
}

function showPlan(plan: Plan): void {
  console.log(`\n${plan.name}`);
  if (plan.trigger.kind === "event") console.log(`When: a new record appears (${plan.trigger.source})`);
  else {
    const s = plan.trigger.schedule;
    const next = nextRun(s, new Date()).toLocaleString("en-GB", { timeZone: s.timeZone, dateStyle: "full", timeStyle: "short" });
    console.log(`Schedule: ${JSON.stringify(s)}\nNext run: ${next} (${s.timeZone})`);
  }
  plan.steps.forEach((s, i) =>
    console.log(`  ${i + 1}. ${s.tool}${s.needsApproval ? " [needs approval]" : ""} - ${s.description}\n     ${JSON.stringify(s.args)}`),
  );
  for (const a of plan.assumptions ?? []) console.log(`Assumed: ${a}`);
}

/** SPEC §5: only a plan the user has reviewed gets saved. */
async function save(deps: ReturnType<typeof open>, threadId: string): Promise<void> {
  const graph = buildPlannerGraph({ model: model(), checkpointer: deps.checkpointer });
  const state = await graph.getState({ configurable: { thread_id: threadId } });
  const plan = (state.values as Partial<PlannerOutput>).plan;
  if (!plan || state.next.length) {
    console.log("There is no finished plan to save under that id.");
    process.exitCode = 1;
    return;
  }
  console.log(`routine id: ${createRoutine(deps.db, { name: plan.name, plan })}`);
  await deps.checkpointer.deleteThread(threadId); // a plan can only be saved once
}

function report(o: RunOutcome): void {
  console.log(`run id: ${o.runId}\nstatus: ${o.status}`);
  if (o.approval) {
    console.log(`\n${o.message}\n  ${o.approval.tool} - ${o.approval.description}\n  ${JSON.stringify(o.approval.args)}`);
    console.log(`\n  npm run approve -- ${o.runId}\n  npm run reject -- ${o.runId}`);
  } else console.log(o.message);
  if (o.status === "failed") process.exitCode = 1;
}

/** Removes a boolean flag from args and reports whether it was there. */
const flag = (args: string[], name: string) => args.includes(name) && !!args.splice(args.indexOf(name), 1);

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  const yes = flag(args, "--yes");
  const wait = flag(args, "--wait");
  const tzAt = args.indexOf("--tz");
  const timeZone = tzAt >= 0 ? (args.splice(tzAt, 2)[1] ?? "") : "Europe/London";
  const [id] = args;
  if (!cmd || !id) return console.log(USAGE);
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone });
  } catch {
    process.exitCode = 1;
    return console.log(`"${timeZone}" is not a timezone I know. Use a name like Europe/London.`);
  }

  const deps = open();
  const runDeps = () => ({ ...deps, model: model(), log });
  switch (cmd) {
    case "plan":
      return planning(deps, `plan-${randomUUID()}`, { request: args.join(" "), userTimeZone: timeZone }, yes);
    case "answer": {
      const graph = buildPlannerGraph({ model: model(), checkpointer: deps.checkpointer });
      const state = await graph.getState({ configurable: { thread_id: id } });
      if (!state.next.includes("ask")) return console.log("Nothing is waiting for an answer under that id.");
      const expected = (state.values as { questions: Question[] }).questions;
      if (args.length - 1 !== expected.length) {
        printQuestions(expected);
        return console.log(`\nGive one quoted answer per question (${expected.length} in total).`);
      }
      return planning(deps, id, resumeWith(args.slice(1)), yes);
    }
    case "save":
      return save(deps, id);
    case "run": {
      const outcome = await startRun(runDeps(), id);
      report(outcome);
      if (wait && outcome.approval) {
        console.log("\nProcess is staying alive (Ctrl+C or kill it; the run is already saved).");
        setInterval(() => {}, 60_000);
      }
      return;
    }
    case "approve":
      return report(await decideRun(runDeps(), id, true));
    case "reject":
      return report(await decideRun(runDeps(), id, false));
    case "resume":
      return report(await continueRun(runDeps(), id));
    case "runs": {
      for (const r of listRuns(deps.db, id)) console.log(`${r.id}  v${r.version}  ${r.status}  ${r.started_at}`);
      return;
    }
    default:
      console.log(USAGE);
  }
}

try {
  await main();
} catch (err) {
  try {
    mkdirSync(DATA, { recursive: true });
    log(err);
  } catch {
    // logging must never replace the friendly message
  }
  console.log(
    /routine .* not found/.test((err as Error).message)
      ? "There is no routine with that id."
      : `Something went wrong. Check your .env settings and try again; details are in ${DATA}/error.log.`,
  );
  process.exitCode = 1;
}
