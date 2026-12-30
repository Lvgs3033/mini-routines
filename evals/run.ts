// npm run evals                      -> original and new planner on $MODEL
// npm run evals -- --planner new     -> one planner only
// npm run evals -- --judge           -> add the LLM faithfulness column ($JUDGE_MODEL)
// npm run evals -- --case no-list    -> one case
import "dotenv/config";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { MemorySaver } from "@langchain/langgraph";
import { DEFAULT_MODEL, getModel } from "../src/llm/model.js";
import { buildPlannerGraph } from "../src/graphs/planner.js";
import { buildPlannerGraph as buildOriginal } from "./original-planner.js";
import { CASES, type Case } from "./cases.js";
import { grade, type Checks, type Planned } from "./graders.js";
import { judge } from "./judge.js";

/** Paid-tier USD per million tokens [input, output, cache read]. Check current prices before relying on cost. */
const PRICES: Record<string, [number, number, number]> = {
  "gemini-3.8-flash": [0.75, 3.75, 0.075], // until 31 Dec 2026; [1.5, 7.5, 0.15] from 1 Jan 2027
  "gemini-3.5-flash-lite": [0.3, 2.5, 0.03],
};

interface Usage { input: number; output: number; cacheRead?: number; cacheWrite?: number }
interface Row {
  id: string; pass: boolean; outcome: string; checks: Checks; faithful: boolean | null;
  input: number; output: number; cost: number | null; seconds: number;
}

function cost(model: string, u: Usage): number | null {
  if (model.startsWith("ollama:")) return 0;
  const price = PRICES[model];
  if (!price) return null;
  const [input, output, read] = price;
  const fresh = u.input - (u.cacheRead ?? 0) - (u.cacheWrite ?? 0);
  return ((fresh + (u.cacheWrite ?? 0)) * input + (u.cacheRead ?? 0) * read + u.output * output) / 1e6;
}

const option = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const modelId = process.env.MODEL ?? DEFAULT_MODEL;
// Free tiers limit requests and tokens per minute; wait between cases to stay under them.
const pauseMs = Number(process.env.EVAL_PAUSE_MS ?? 0);
const local = modelId.startsWith("ollama:");
const timeoutMs = Number(process.env.PLANNER_TIMEOUT_MS ?? (local ? 180_000 : 30_000));

async function plan(which: "original" | "new", c: Case): Promise<Planned & { usage: Usage }> {
  const input = { request: c.request, userTimeZone: c.tz ?? "Europe/London" };
  const model = getModel(modelId, { json: which === "new" });
  const usage: Usage = { input: 0, output: 0 };
  try {
    if (which === "original") {
      // The original retries for ever; 3 drafts is enough to show it and caps the bill.
      const out = await buildOriginal({ model }).invoke(input, { recursionLimit: 7, signal: AbortSignal.timeout(timeoutMs * 3) });
      return { outcome: out.plan?.question ? "ask" : out.plan ? "plan" : "error", plan: out.plan as never, usage: out.usage };
    }
    const graph = buildPlannerGraph({ model, checkpointer: new MemorySaver(), timeoutMs });
    const out = (await graph.invoke(input, { configurable: { thread_id: c.id }, recursionLimit: 50 })) as any;
    const outcome = out.__interrupt__ ? "ask" : out.plan ? "plan" : out.failure?.code === "unsupported" ? "unsupported" : "error";
    return { outcome, plan: out.plan, usage: out.usage };
  } catch (err) {
    console.error(`  ${c.id}: ${(err as Error).message.slice(0, 200)}`);
    return { outcome: "error", plan: null, usage };
  }
}

async function evaluate(which: "original" | "new"): Promise<void> {
  const only = option("--case");
  const judging = process.argv.includes("--judge") ? getModel(process.env.JUDGE_MODEL ?? modelId) : undefined;
  const rows: Row[] = [];
  for (const c of CASES.filter((c) => !only || c.id === only)) {
    if (pauseMs && rows.length) await new Promise((ok) => setTimeout(ok, pauseMs));
    const started = performance.now();
    const got = await plan(which, c);
    const seconds = (performance.now() - started) / 1000;
    const checks = grade(c, got);
    let faithful: boolean | null = null;
    if (judging && c.outcome === "plan" && got.plan) faithful = await judge(judging, c.request, got.plan).catch(() => null);
    const row: Row = {
      id: c.id, outcome: got.outcome, checks, faithful, seconds,
      pass: Object.values(checks).every(Boolean),
      input: got.usage.input, output: got.usage.output,
      // A failed original-planner run loses its token count.
      cost: got.usage.input ? cost(modelId, got.usage) : local ? 0 : null,
    };
    rows.push(row);
    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
    console.log(`${which.padEnd(8)} ${c.id.padEnd(22)} ${row.pass ? "PASS" : "FAIL " + failed.join(",")}  ${seconds.toFixed(1)}s`);
  }
  if (!only) {
    mkdirSync("evals/results", { recursive: true });
    const file = `evals/results/${modelId.replace(/[^\w.-]+/g, "_")}--${which}.json`;
    writeFileSync(file, JSON.stringify({ planner: which, model: modelId, date: new Date().toISOString(), rows }, null, 2));
  }
}

/** Rebuilds the results section of NOTES.md from every saved run. */
function report(): void {
  type Run = { planner: string; model: string; date: string; rows: Row[] };
  const runs: Run[] = readdirSync("evals/results")
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(`evals/results/${f}`, "utf8")));
  runs.sort((a, b) => a.model.localeCompare(b.model) || b.planner.localeCompare(a.planner));

  const sum = (rows: Row[], f: (r: Row) => number) => rows.reduce((t, r) => t + f(r), 0);
  const usd = (rows: Row[]) => (rows.some((r) => r.cost === null) ? "n/a" : `$${sum(rows, (r) => r.cost!).toFixed(4)}`);
  const lines = [
    "| model | planner | passed | tokens in | tokens out | cost | median s | slowest s | judge | run date |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...runs.map(({ planner, model, date, rows }) => {
      const times = rows.map((r) => r.seconds).sort((a, b) => a - b);
      const judged = rows.filter((r) => r.faithful !== null);
      return `| ${model} | ${planner} | ${rows.filter((r) => r.pass).length}/${rows.length} | ${sum(rows, (r) => r.input)} | ${sum(rows, (r) => r.output)} | ${usd(rows)} | ${times[Math.floor(times.length / 2)].toFixed(1)} | ${times.at(-1)!.toFixed(1)} | ${judged.length ? `${judged.filter((r) => r.faithful).length}/${judged.length}` : "-"} | ${date.slice(0, 10)} |`;
    }),
    "",
    `Per case (tokens in/out, cost, seconds):`,
    "",
    `| case | ${runs.map((r) => `${r.planner} (${r.model})`).join(" | ")} |`,
    `|---|${runs.map(() => "---").join("|")}|`,
    ...CASES.map((c) => {
      const cells = runs.map((run) => {
        const r = run.rows.find((x) => x.id === c.id);
        if (!r) return "-";
        const failed = Object.entries(r.checks).filter(([, ok]) => !ok).map(([k]) => k);
        const price = r.cost === null ? "n/a" : `$${r.cost.toFixed(4)}`;
        return `${r.pass ? "pass" : `FAIL: ${failed.join(", ")}`}<br>${r.input}/${r.output}, ${price}, ${r.seconds.toFixed(1)}s`;
      });
      return `| ${c.id} | ${cells.join(" | ")} |`;
    }),
  ];
  const notes = readFileSync("NOTES.md", "utf8");
  const start = "<!-- evals:start -->";
  const end = "<!-- evals:end -->";
  writeFileSync("NOTES.md", `${notes.split(start)[0]}${start}\n${lines.join("\n")}\n${end}${notes.split(end)[1] ?? ""}`);
  console.log("NOTES.md results table updated.");
}

const which = option("--planner");
for (const planner of ["original", "new"] as const) if (!which || which === planner) await evaluate(planner);
if (!option("--case")) report();
