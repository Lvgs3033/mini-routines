import { accountContainers } from "../tools/catalogue.js";
import type { Plan } from "./planner.js";

export interface Question {
  question: string;
  /** Set when the answer must be one of the account's containers. */
  options?: { id: string; name: string; param: string }[];
}

/** Writes where picking the wrong destination puts data in front of the wrong people. */
const NEEDS_DESTINATION: Record<string, string> = {
  clickup_create_task: "ClickUp list",
  asana_create_task: "Asana project",
  jira_create_issue: "Jira project",
  linear_create_issue: "Linear team",
  trello_create_card: "Trello board",
  slack_create_message: "Slack channel",
  teams_create_message: "Teams channel",
  notion_create_page: "Notion database",
  google_sheets_create_row: "Google Sheet",
  github_create_pull_request: "GitHub repository",
};

// Deliberately generous: missing a stated time would silently overwrite it with 09:00,
// while a false match only leaves the model's own choice in place (and the user reviews it).
const HOUR = "(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
const TIME_WORDS = new RegExp(
  [
    `\\b${HOUR}\\s?([ap]\\.?m\\b|o'?clock)`,
    `\\bat ${HOUR}\\b`,
    "\\b\\d{1,2}[:.h]\\d{2}\\b",
    `\\b(half|quarter) (past|to) ${HOUR}\\b`,
    "noon|midday|midnight|morning|afternoon|evening|tonight|night|lunch|end of (the )?(work(ing)? )?day",
  ].join("|"),
  "i",
);
const FREQUENCY_WORDS = /\bevery\s+([\w-]+\s+){0,3}(min(ute)?s?|hours?|hrs?)\b|hourly|times (an|per) (hour|day)|twice an hour/i;
const VAGUE_FREQUENCY = /\b(couple|few) (of )?(min|hour)/i;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text: string, word: string) => new RegExp(`(^|[^\\w])${escape(word)}($|[^\\w])`, "i").test(text);

const KIND = "(list|project|channel|board|database|sheet|team|repo(sitory)?)";

/**
 * Did the request name this container as a destination? A bare word is not enough:
 * "support tickets" must not count as choosing the "Support" project.
 */
function namesDestination(request: string, name: string): boolean {
  const n = `["'#]?${escape(name)}(?![\\w-])`;
  return new RegExp(`#${escape(name)}(?![\\w-])|\\b(in|to|into|on|under)\\s+((the|my|our)\\s+)?${n}|${n}["']?\\s+${KIND}\\b`, "i").test(request);
}

/**
 * The ask-or-assume rules that must hold whatever the model did.
 * @param {Plan} plan - A structurally valid plan.
 * @param {string} request - The user's original words.
 * @param {{answer: string}[]} answers - What the user has said since.
 * @returns The adjusted plan, and questions when the user must decide something.
 */
export function applyPolicy(plan: Plan, request: string, answers: { answer: string }[]) {
  const said = [request, ...answers.map((a) => a.answer)].join("\n");
  const questions: Question[] = [];
  const assumptions = [...(plan.assumptions ?? [])];
  let trigger = plan.trigger;

  // Destinations are never guessed: the user must have named the one being written to.
  for (const step of plan.steps) {
    const what = NEEDS_DESTINATION[step.tool];
    if (!what) continue;
    const integration = step.tool.slice(0, step.tool.indexOf("_create_"));
    const options = accountContainers().filter((c) => c.integration === integration);
    const chosen = options.find((c) => step.args[c.param] === c.id);
    // In an answer to our question a bare name is enough; in the request it needs context.
    const replied = answers.map((a) => a.answer).join("\n");
    if (chosen && (namesDestination(request, chosen.name) || mentions(replied, chosen.name) || mentions(said, chosen.id)))
      continue;
    if (!questions.some((q) => q.options?.[0].param === options[0].param && q.question.includes(what))) {
      questions.push({ question: `Which ${what} should I use?`, options });
    }
  }

  if (trigger.kind === "schedule") {
    const s = trigger.schedule;
    if (s.kind === "interval") {
      if (!FREQUENCY_WORDS.test(said) || (VAGUE_FREQUENCY.test(said) && !answers.length)) questions.push({ question: "How often should this run (for example, every 2 hours)?" });
    } else if (!TIME_WORDS.test(said)) {
      if (!assumptions.some((a) => a.includes("09:00"))) assumptions.push(`No time given, so it runs at 09:00 (${s.timeZone}).`);
      trigger = { kind: "schedule", schedule: { ...s, time: "09:00" } };
    }
  }

  // Approval can only be added here, never removed.
  const steps = plan.steps.map((step) => {
    const fields = JSON.stringify(step.args.fields ?? {});
    const risky =
      /_(delete|archive|import)_/.test(step.tool) || (/_(create|update)_message$/.test(step.tool) && /@/.test(fields));
    return risky ? { ...step, needsApproval: true } : step;
  });

  return { plan: { ...plan, trigger, steps, assumptions }, questions };
}

/** Turns a reply such as "2" or "operations" into an unambiguous statement for the model. */
export function applyAnswer(q: Question, reply: string): { question: string; answer: string } {
  const text = reply.trim();
  const picked =
    q.options?.[Number(text) - 1] ??
    q.options?.find((o) => o.id === text || o.name.toLowerCase() === text.replace(/^#/, "").toLowerCase());
  return { question: q.question, answer: picked ? `${picked.name} (use ${picked.param}="${picked.id}")` : text };
}
