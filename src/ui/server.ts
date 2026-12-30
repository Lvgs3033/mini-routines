// Small local web UI over the same graphs and database as the CLI.
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { openDb } from "../db.js";
import { DEFAULT_MODEL, getModel } from "../llm/model.js";
import { buildPlannerGraph, resumeWith } from "../graphs/planner.js";
import { buildRunnerGraph } from "../graphs/runner.js";
import { createRoutine, currentPlan, listRuns } from "../routines/service.js";
import { decideRun, startRun } from "../runs.js";

const DATA = process.env.DATA_DIR ?? "data";
const PORT = Number(process.env.PORT ?? 3000);
mkdirSync(DATA, { recursive: true });
const db = openDb(`${DATA}/app.db`);
const checkpointer = SqliteSaver.fromConnString(`${DATA}/checkpoints.db`);
const log = (e: unknown) => appendFileSync(`${DATA}/error.log`, `${new Date().toISOString()} ${(e as Error)?.stack ?? e}\n`);
const local = (process.env.MODEL ?? DEFAULT_MODEL).startsWith("ollama:");
const timeoutMs = Number(process.env.PLANNER_TIMEOUT_MS ?? (local ? 180_000 : 30_000));
const planner = () => buildPlannerGraph({ model: getModel(undefined, { json: true }), checkpointer, timeoutMs });
const thread = (id: string) => ({ configurable: { thread_id: id }, recursionLimit: 50 });
const runDeps = () => ({ db, checkpointer, model: getModel(), log });

async function plan(threadId: string, input: unknown) {
  const out = (await planner().invoke(input as never, thread(threadId))) as any;
  for (const e of out.errors) log(`planner ${threadId}: ${e}`);
  return { threadId, plan: out.plan, questions: out.__interrupt__?.[0].value.questions, message: out.failure?.message };
}

async function routines() {
  const rows = db.prepare("SELECT id FROM routines").all() as { id: string }[];
  const graph = buildRunnerGraph({ model: {} as never, checkpointer });
  return Promise.all(
    rows.map(async ({ id }) => {
      const runs = await Promise.all(
        listRuns(db, id).map(async (r) => {
          if (r.status !== "waiting_approval") return r;
          const { values } = (await graph.getState(thread(r.id))) as any;
          return { ...r, step: values.steps[values.cursor] };
        }),
      );
      return { id, name: currentPlan(db, id).plan.name, runs };
    }),
  );
}

const actions: Record<string, (body: any) => Promise<unknown>> = {
  "/api/plan": (b) => plan(`plan-${randomUUID()}`, { request: String(b.request), userTimeZone: String(b.tz) }),
  "/api/answer": (b) => plan(String(b.threadId), resumeWith(b.answers)),
  "/api/save": async (b) => {
    const state = (await planner().getState(thread(b.threadId))) as any;
    if (!state.values.plan || state.next.length) return { message: "There is no finished plan to save." };
    createRoutine(db, { name: state.values.plan.name, plan: state.values.plan });
    await checkpointer.deleteThread(b.threadId);
    return { message: "Saved." };
  },
  "/api/routines": routines,
  "/api/run": (b) => startRun(runDeps(), String(b.routineId)),
  "/api/decide": (b) => decideRun(runDeps(), String(b.runId), b.approved === true),
};

createServer(async (req, res) => {
  const send = (status: number, type: string, body: string) => res.writeHead(status, { "content-type": type }).end(body);
  // Reject other hosts and non-JSON posts, so another website cannot drive this server.
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host ?? "")) return send(403, "text/plain", "");
  if (req.method === "GET" && req.url === "/")
    return send(200, "text/html; charset=utf-8", readFileSync(new URL("./index.html", import.meta.url), "utf8"));
  const action = actions[req.url ?? ""];
  if (!action || req.method !== "POST" || req.headers["content-type"] !== "application/json")
    return send(404, "text/plain", "Not found");
  try {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    send(200, "application/json", JSON.stringify(await action(JSON.parse(raw || "{}"))));
  } catch (err) {
    log(err);
    send(500, "application/json", JSON.stringify({ message: "Something went wrong. Details are in data/error.log." }));
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Open http://127.0.0.1:${PORT}`));
