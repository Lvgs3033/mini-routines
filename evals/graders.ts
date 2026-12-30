import { nextRun, type Schedule } from "../src/schedule/nextRun.js";
import { PlanSchema, type Plan } from "../src/graphs/planner.js";
import { checkStep } from "../src/tools/catalogue.js";
import { findTool } from "../src/tools/registry.js";
import type { Case } from "./cases.js";

export interface Planned {
  outcome: "plan" | "ask" | "unsupported" | "error";
  plan: Plan | null;
}
export type Checks = Record<string, boolean>;

/** Code graders. Only the checks that apply to a case are returned; a case passes if all are true. */
export function grade(c: Case, got: Planned): Checks {
  const checks: Checks = { behaviour: got.outcome === c.outcome };
  if (c.outcome !== "plan") return checks;
  const parsed = PlanSchema.safeParse(got.plan);
  checks.schema = parsed.success;
  if (!parsed.success) return checks;
  const plan = parsed.data;

  checks.real_tools = plan.steps.every((s) => findTool(s.tool));
  checks.args_and_ids = plan.steps.every((s) => checkStep(s.tool, structuredClone(s.args)).length === 0);
  if (c.tools) checks.expected_tools = c.tools.every((re) => plan.steps.some((s) => re.test(s.tool)));
  if (c.args)
    checks.expected_args = Object.entries(c.args).every(([k, v]) => plan.steps.some((s) => s.args[k] === v));
  if (c.approval) checks.approval = plan.steps.some((s) => c.approval!.test(s.tool) && s.needsApproval);
  if (c.event) checks.trigger = plan.trigger.kind === "event" && plan.trigger.source.startsWith(`${c.event}_search_`);
  if (c.schedule) {
    const s = plan.trigger.kind === "schedule" ? plan.trigger.schedule : undefined;
    checks.timezone = s?.timeZone === c.schedule.timeZone;
    checks.schedule = !!s && s.kind === c.schedule.kind && sameFirings(s, c.schedule as Schedule);
  }
  return checks;
}

/** Compares the next ten firings, ignoring the timezone (graded separately). */
function sameFirings(got: Schedule, want: Schedule): boolean {
  if (got.kind === "interval" || want.kind === "interval")
    return got.kind === "interval" && want.kind === "interval" && got.everyMinutes === want.everyMinutes;
  try {
    let a = new Date("2026-03-20T00:00:00Z");
    let b = a;
    for (let i = 0; i < 10; i++) {
      a = nextRun({ ...got, timeZone: want.timeZone }, a);
      b = nextRun(want, b);
      if (a.getTime() !== b.getTime()) return false;
    }
    return true;
  } catch {
    return false;
  }
}
