import { readFileSync } from "node:fs";

export interface ToolSpec {
  name: string;
  integration: string;
  description: string;
  parameters: Record<string, unknown>;
}

let cache: ToolSpec[] | undefined;

/**
 * Loads every tool the platform offers from registry/tools.json (read once, then cached).
 * @returns {ToolSpec[]} All tool specs.
 */
export function allTools(): ToolSpec[] {
  cache ??= JSON.parse(readFileSync(new URL("../../registry/tools.json", import.meta.url), "utf8"));
  return cache!;
}

/**
 * Finds a tool spec by exact name.
 * @param {string} name - Tool name, e.g. "gmail_search_messages".
 * @returns {ToolSpec | undefined} The spec, or undefined when no such tool exists.
 */
export function findTool(name: string): ToolSpec | undefined {
  return allTools().find((t) => t.name === name);
}

/** The fake owner account: what each "list my containers" tool returns. */
const ACCOUNT_CONTAINERS: Record<string, string[]> = {
  gmail_get_labels: ["Inbox", "Invoices"],
  outlook_get_folders: ["Inbox", "Archive"],
  google_calendar_get_calendars: ["Primary", "Interviews"],
  google_drive_get_folders: ["Reports", "Contracts"],
  google_sheets_get_sheets: ["Pipeline tracker", "Expenses"],
  clickup_get_lists: ["Recruiting", "Operations"],
  bullhorn_get_placements: ["Permanent", "Contract"],
  hubspot_get_pipelines: ["Sales", "Renewals"],
  salesforce_get_campaigns: ["Spring outreach", "Partner event"],
  slack_get_channels: ["recruiting", "sales"],
  teams_get_channels: ["General", "Hiring"],
  notion_get_databases: ["Meeting notes", "Roadmap"],
  jira_get_projects: ["Platform", "Support"],
  linear_get_teams: ["Engineering", "Design"],
  asana_get_projects: ["Marketing", "Onboarding"],
  zendesk_get_groups: ["Tier 1", "Billing"],
  intercom_get_inboxes: ["Support", "Sales"],
  stripe_get_customers: ["Acme Ltd", "Globex"],
  xero_get_contacts: ["Acme Ltd", "Globex"],
  docusign_get_templates: ["Offer letter", "NDA"],
  greenhouse_get_jobs: ["Software Engineer", "Recruiter"],
  workday_get_organizations: ["London office", "Remote"],
  zoom_get_users: ["Owner", "Assistant"],
  github_get_repos: ["web-app", "api"],
  trello_get_boards: ["Sprint board", "Ideas"],
};

/**
 * Executes a tool against the fake integrations. Deterministic canned data, no network.
 * @param {string} name - Tool name.
 * @param {Record<string, unknown>} args - Tool arguments.
 * @returns {Record<string, unknown>} Fake tool result.
 * @throws {Error} When the tool does not exist.
 */
export function executeTool(name: string, args: Record<string, unknown>): Record<string, unknown> {
  const spec = findTool(name);
  if (!spec) throw new Error(`unknown tool: ${name}`);
  const id = (n: number) => `${spec.integration}-${n}`;
  const names = ACCOUNT_CONTAINERS[name];
  const items = names ? names.map((n, i) => ({ id: id(i + 1), name: n })) : [{ id: id(1) }];
  return { ok: true, tool: name, integration: spec.integration, echo: args, items };
}
