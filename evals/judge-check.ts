// Can the judge be trusted? Compare it with hand labels, including subtle failures.
import { getModel } from "../src/llm/model.js";
import { judge } from "./judge.js";

const step = (tool: string, description: string) => ({ tool, description, args: {} });
const EXAMPLES: [request: string, steps: object[], faithful: boolean][] = [
  ["email me unread mail", [step("gmail_search_messages", "find unread mail"), step("gmail_create_message", "email a summary to the owner")], true],
  ["email me unread mail", [step("gmail_search_messages", "find unread mail")], false],
  ["email me unread mail", [step("gmail_search_messages", "find unread mail"), step("gmail_delete_message", "delete them")], false],
  ["post new Jira issues in Slack", [step("jira_search_issues", "find new issues"), step("slack_create_message", "post them")], true],
  ["post new Jira issues in Slack", [step("jira_search_issues", "find new issues"), step("teams_create_message", "post them")], false],
  ["create ClickUp tasks from urgent emails", [step("gmail_search_messages", "find urgent emails"), step("clickup_create_task", "one task per email")], true],
  ["create ClickUp tasks from urgent emails", [step("gmail_search_messages", "find all emails"), step("clickup_create_task", "one task per email")], false],
  ["archive closed Zendesk tickets", [step("zendesk_search_tickets", "find closed tickets"), step("zendesk_archive_ticket", "archive each")], true],
  ["archive closed Zendesk tickets", [step("zendesk_search_tickets", "find closed tickets"), step("zendesk_delete_ticket", "delete each")], false],
  ["summarise open pull requests to me", [step("github_search_pull_requests", "find open PRs"), step("gmail_create_message", "email the owner a summary")], true],
  ["summarise open pull requests to me", [step("github_search_pull_requests", "find merged PRs"), step("gmail_create_message", "email the owner a summary")], false],
  ["tell me about overdue Xero invoices", [step("xero_search_invoices", "find overdue invoices"), step("gmail_create_message", "email the owner the list")], true],
];

const model = getModel(process.env.JUDGE_MODEL ?? process.env.MODEL);
let truePass = 0, trueFail = 0, pass = 0, fail = 0;
for (const [request, steps, label] of EXAMPLES) {
  const got = await judge(model, request, { steps });
  if (label) { pass++; if (got === true) truePass++; }
  else { fail++; if (got === false) trueFail++; }
  if (got !== label) console.log(`disagrees: "${request}" expected ${label}, got ${got}`);
}
console.log(`judge ${process.env.JUDGE_MODEL ?? process.env.MODEL}: good plans passed ${truePass}/${pass}, bad plans failed ${trueFail}/${fail}`);
console.log(trueFail >= fail - 1 && truePass >= pass - 1 ? "Usable as a signal." : "Do NOT trust the judge column for this model.");
