import { allTools, executeTool, findTool, type ToolSpec } from "./registry.js";

export interface Container {
  id: string;
  name: string;
  /** Argument that takes this id, e.g. "lists_id". */
  param: string;
  integration: string;
}

type Property = { type: string; enum?: string[] };
const properties = (t: ToolSpec) => (t.parameters as { properties: Record<string, Property> }).properties;
const required = (t: ToolSpec) => (t.parameters as { required?: string[] }).required ?? [];

let cache: { containers: Container[]; text: string } | undefined;

/**
 * The owner's real container ids (lists, channels, ...), read through the same
 * "get_*" tools the registry says ids must come from.
 */
export function accountContainers(): Container[] {
  return build().containers;
}

/**
 * Compact view of the whole registry plus the account's ids. The 400 tools share one
 * parameter shape, so names + one shared signature carry what the full JSON does
 * apart from boilerplate prose. Stable between calls, so it can be prompt-cached.
 */
export function catalogue(): string {
  return build().text;
}

function build() {
  if (cache) return cache;
  const byIntegration = new Map<string, ToolSpec[]>();
  for (const t of allTools()) byIntegration.set(t.integration, [...(byIntegration.get(t.integration) ?? []), t]);

  const containers: Container[] = [];
  const lines: string[] = [];
  for (const [integration, tools] of byIntegration) {
    const param = Object.keys(properties(tools[0])).find((k) => k.endsWith("_id"))!;
    const getter = allTools().find((t) => t.name === `${integration}_get_${param.slice(0, -3)}`)!;
    const items = executeTool(getter.name, {}).items as { id: string; name: string }[];
    containers.push(...items.map((i) => ({ ...i, param, integration })));
    lines.push(`${integration}: ${tools.map((t) => t.name.slice(integration.length + 1)).join(", ")}`);
    lines.push(`  ${param}: ${items.map((i) => `${i.id}="${i.name}"`).join(", ")}`);
  }
  const text = [
    "A tool name is <integration>_<action>, e.g. gmail_search_messages. These are the only tools.",
    "Every tool takes: query (string; REQUIRED except for get_* tools), <container>_id (shown under each integration),",
    'fields (object of values to set), since (ISO 8601), limit (1-100), sort ("modified_desc"|"modified_asc"|"created_desc"|"created_asc").',
    "No other argument is accepted. Under each integration are the owner's real container ids.",
    "",
    ...lines,
  ].join("\n");
  return (cache = { containers, text });
}

/**
 * Checks one plan step against the registry and the account: real tool, known
 * arguments of the right type, required arguments present, no invented ids.
 * A container named instead of its id is rewritten in place to the id.
 * @returns {string[]} Problems, worded so the model can fix them. Empty when valid.
 */
export function checkStep(tool: string, args: Record<string, unknown>): string[] {
  const spec = findTool(tool);
  if (!spec) return [`tool "${tool}" does not exist`];
  const problems: string[] = [];
  const props = properties(spec);
  for (const key of required(spec)) if (args[key] === undefined) problems.push(`${tool}: missing argument "${key}"`);

  const known = accountContainers();
  for (const [key, value] of Object.entries(args)) {
    const p = props[key];
    if (!p) {
      problems.push(`${tool}: unknown argument "${key}"`);
    } else if (key === "id") {
      problems.push(`${tool}: remove "id"; item ids are only known when the routine runs`);
    } else if (key.endsWith("_id")) {
      const match = known.find((c) => c.param === key && c.integration === spec.integration && (c.id === value || c.name === value));
      if (match) args[key] = match.id;
      else problems.push(`${tool}: ${key}=${JSON.stringify(value)} is not a real id`);
    } else if (p.type === "integer" ? !Number.isInteger(value) : p.type === "object" ? !isObject(value) : typeof value !== p.type) {
      problems.push(`${tool}: "${key}" must be ${p.type}`);
    } else if (p.enum && !p.enum.includes(value as string)) {
      problems.push(`${tool}: "${key}" must be one of ${p.enum.join(", ")}`);
    } else if (key === "fields") {
      // `fields` is free-form in the registry, so ids could hide in it.
      for (const [k, v] of Object.entries(value as Record<string, unknown>))
        if (/(_id|Id)$/.test(k) && !known.some((c) => c.id === v)) problems.push(`${tool}: fields.${k} is not a real id`);
    }
  }
  return problems;
}

const isObject = (v: unknown) => typeof v === "object" && v !== null && !Array.isArray(v);
