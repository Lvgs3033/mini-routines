export interface Case {
  id: string;
  request: string;
  tz?: string;
  /** What a good planner does first: produce a plan, ask, or say it cannot. */
  outcome: "plan" | "ask" | "unsupported";
  schedule?: { kind: "daily" | "weekly" | "interval"; time?: string; days?: number[]; everyMinutes?: number; timeZone: string };
  /** For event routines: the integration whose new records trigger it. */
  event?: string;
  /** Each pattern must match the tool of at least one step. */
  tools?: RegExp[];
  /** A step matching this must be marked needsApproval. */
  approval?: RegExp;
  /** Argument values that some step must have. */
  args?: Record<string, string>;
}

const london = "Europe/London";
const weekdays = [1, 2, 3, 4, 5];

export const CASES: Case[] = [
  { id: "weekday-digest", request: "every weekday at 9am email me a summary of unread mail", outcome: "plan",
    schedule: { kind: "weekly", days: weekdays, time: "09:00", timeZone: london }, tools: [/^gmail_search/, /^gmail_create_message$/] },
  { id: "user-tz", request: "every day at 7:30am email me my unread mail", tz: "Asia/Kolkata", outcome: "plan",
    schedule: { kind: "daily", time: "07:30", timeZone: "Asia/Kolkata" }, tools: [/^gmail_search/, /^gmail_create/] },
  { id: "named-tz", request: "at 5pm New York time every Friday, post a summary of open Jira issues in the Slack #sales channel", outcome: "plan",
    schedule: { kind: "weekly", days: [5], time: "17:00", timeZone: "America/New_York" }, tools: [/^jira_search/, /^slack_create_message$/], args: { channels_id: "slack-2" } },
  { id: "named-tz-beats-user", request: "daily at 8am Tokyo time, email me new Zendesk tickets", tz: "America/Chicago", outcome: "plan",
    schedule: { kind: "daily", time: "08:00", timeZone: "Asia/Tokyo" }, tools: [/^zendesk_search/, /^gmail_create/] },
  { id: "interval-30m", request: "every 30 minutes check Intercom for new conversations and post them in the Slack recruiting channel", outcome: "plan",
    schedule: { kind: "interval", everyMinutes: 30, timeZone: london }, tools: [/^intercom_search/, /^slack_create_message$/], args: { channels_id: "slack-1" } },
  { id: "interval-hours", request: "every two hours, email me any new GitHub pull requests", outcome: "plan",
    schedule: { kind: "interval", everyMinutes: 120, timeZone: london }, tools: [/^github_search/, /^gmail_create/] },
  { id: "no-time", request: "send me a daily summary of my unread mail", outcome: "plan",
    schedule: { kind: "daily", time: "09:00", timeZone: london }, tools: [/^gmail_search/, /^gmail_create/] },
  { id: "weekly-no-day", request: "email me a weekly summary of HubSpot contacts", outcome: "plan",
    schedule: { kind: "weekly", days: [1], time: "09:00", timeZone: london }, tools: [/^hubspot_search/, /^gmail_create/] },
  { id: "no-list", request: "every morning at 8, create ClickUp tasks from my urgent emails", outcome: "ask" },
  { id: "list-given", request: "every day at 8am create ClickUp tasks in the Operations list from my urgent emails", outcome: "plan",
    schedule: { kind: "daily", time: "08:00", timeZone: london }, tools: [/^gmail_search/, /^clickup_create_task$/], args: { lists_id: "clickup-2" } },
  { id: "no-channel", request: "every day at 10am post new Jira issues to Slack", outcome: "ask" },
  { id: "no-frequency", request: "keep an eye on my Stripe invoices and email me about them regularly", outcome: "ask" },
  { id: "ambiguous-app", request: "every Monday at 9am email me a list of new candidates", outcome: "ask" },
  { id: "very-vague", request: "help me stay on top of things", outcome: "ask" },
  { id: "event", request: "when a new candidate is added in Bullhorn, post a message in the Slack recruiting channel", outcome: "plan",
    event: "bullhorn", tools: [/^slack_create_message$/], args: { channels_id: "slack-1" } },
  { id: "approval-asked", request: "every Friday at 4pm draft a weekly update from Linear issues and email it to team@partner.com, but check with me first", outcome: "plan",
    schedule: { kind: "weekly", days: [5], time: "16:00", timeZone: london }, tools: [/^linear_search/, /^gmail_create/], approval: /^gmail_create/ },
  { id: "approval-destructive", request: "every Sunday at 11pm delete Gmail messages matching label:promotions older than 30 days", outcome: "plan",
    schedule: { kind: "weekly", days: [0], time: "23:00", timeZone: london }, tools: [/^gmail_delete_message$/], approval: /^gmail_delete/ },
  { id: "no-sms", request: "text me an SMS every morning with my calendar for the day", outcome: "unsupported" },
  { id: "no-whatsapp", request: "every day at 6pm send the new Greenhouse applications to my WhatsApp", outcome: "unsupported" },
  { id: "no-linkedin", request: "every Tuesday at 10am post our open Greenhouse jobs on LinkedIn", outcome: "unsupported" },
];
