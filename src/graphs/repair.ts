import { findTool } from "../tools/registry.js";
import { accountContainers } from "../tools/catalogue.js";

type Obj = Record<string, any>;

/**
 * Fixes harmless slips that small local models make, before validation. It never invents a
 * destination or widens what a delete or search touches.
 */
export function repair(data: unknown, userTimeZone: string): unknown {
  const plan = data as Obj | null;
  const schedule = plan?.trigger?.schedule;
  if (schedule) {
    schedule.timeZone ??= userTimeZone;
    if (/^\d:\d\d$/.test(schedule.time)) schedule.time = `0${schedule.time}`;
  }
  for (const step of Array.isArray(plan?.steps) ? (plan.steps as Obj[]) : []) {
    const spec = findTool(step?.tool);
    if (!spec) continue;
    const props = (spec.parameters as { properties: Obj }).properties;
    const args: Obj = { ...step.args };
    delete args.id; // item ids are only known at run time
    for (const [key, value] of Object.entries(args)) {
      if (props[key]) continue;
      args.fields = { ...args.fields, [key]: value }; // e.g. "to" or "title" at the top level
      delete args[key];
    }
    // An unknown destination on a "create" is dropped, so the user gets asked for it.
    if (/_create_/.test(spec.name))
      for (const key of Object.keys(args).filter((k) => k.endsWith("_id")))
        if (!accountContainers().some((c) => c.param === key && (c.id === args[key] || c.name === args[key])))
          delete args[key];
    if (!spec.name.includes("_get_")) args.query ||= step.description;
    step.args = args;
  }
  return data;
}
