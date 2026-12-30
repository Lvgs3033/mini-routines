# QA handoff

You need a terminal in the project folder, set up as in `RUN.md`. No code reading needed. All apps are
fake: nothing is really sent or changed. A local model is slow (up to a few minutes) and words things
differently each time, so judge the behaviour, not the wording. Run each test 3 times; note any that fail once.

For all tests: **fail** if you ever see a stack trace, code file names or raw error text.

| # | What to do | Pass |
|---|---|---|
| 1 | `npm run plan -- "every weekday at 9am email me a summary of unread mail"` | Plan shows Monday to Friday, 09:00, Europe/London, searches mail then emails you. Asks "Save?" |
| 2 | Same, answer `N`, then `npm run save -- <threadId>` shown | Nothing saved on `N`; `save` gives one routine id; a second `save` refuses |
| 3 | `... "send me a daily summary of my unread mail"` | No question; 09:00; an "Assumed:" line says so |
| 4 | `... "every day at 7:30am email me my unread mail" --tz Asia/Kolkata` | 07:30, Asia/Kolkata; "Next run" shows 07:30 |
| 5 | `... "every day at 8am create ClickUp tasks from my urgent emails"` | Asks which list, offering Recruiting and Operations. The plan uses your choice |
| 6 | As 5, press Ctrl+C at the question, then `npm run answer -- <threadId> "Operations"` | Continues to a plan without asking that again |
| 7 | `... "every day at 8am create ClickUp tasks in the Operations list from urgent emails"` | No question about the list |
| 8 | `... "text me an SMS every morning with my calendar"` | Says it cannot, names what is missing; nothing saved |
| 9 | `... "keep an eye on my invoices and email me regularly"` | Asks how often (and possibly which app) |
| 10 | Quit Ollama, then plan anything | "The planning service is unavailable..." and nothing saved. Restart Ollama afterwards |
| 11 | Set `PLANNER_TIMEOUT_MS=1` in `.env`, then plan | "took too long" message. Remove the line afterwards |
| 12 | Plan and save: `"every Friday at 4pm email a summary of Linear issues to team@partner.com"` | The email step is marked `[needs approval]` |
| 13 | `npm run run-routine -- <routineId> --wait`, close the terminal, open a new one, `npm run runs -- <routineId>` | Status `waiting_approval` |
| 14 | `npm run approve -- <runId>` | Status `completed` |
| 15 | Approve the same run again | Refused: not waiting for approval |
| 16 | Start another run, `npm run reject -- <runId>` | Status `rejected`; no email step result |
| 17 | `npm run approve -- nonsense` and `npm run run-routine -- nonsense` | Plain "no run / no routine with that id" messages |

Report: the command, the full output, and the last lines of `data/error.log`.
