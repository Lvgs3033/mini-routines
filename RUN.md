# How to run

## 1. Install (once)
- Node.js 22 or newer: https://nodejs.org
- Ollama: https://ollama.com, then `ollama pull qwen2.5:7b` (about 5 GB)

```bash
npm install
cp .env.example .env      # Windows PowerShell: copy .env.example .env
npm test                  # offline; needs neither Ollama nor a key
```
`.env` already has `MODEL=ollama:qwen2.5:7b`. Keep Ollama running.

## 2. Plan a routine
```bash
npm run plan -- "every weekday at 9am email me a summary of unread mail" --tz Europe/London
```
Review the plan, then type `y` to save. Note the `routine id`.

A vague request makes the planner ask:
```bash
npm run plan -- "every day at 8am create ClickUp tasks from my urgent emails"
```
Type the number or name of a list. To test resuming, press Ctrl+C at the question, then:
```bash
npm run answer -- <threadId> "Operations"
npm run save -- <threadId>
```

## Web UI (optional)
```bash
npm run ui      # then open http://127.0.0.1:3000
```
It plans, asks, saves, runs and approves. It listens on your own computer only.

## 3. Run with approval (the kill and restart proof)
```bash
npm run plan -- "every Friday at 4pm email a summary of Linear issues to team@partner.com, check with me first"
npm run run-routine -- <routineId> --wait   # stops at the step needing approval and stays alive
```
Kill it (Ctrl+C, or close the terminal). In a new terminal:
```bash
npm run runs -- <routineId>     # waiting_approval
npm run approve -- <runId>      # completed   (or: npm run reject -- <runId>)
```
If a process dies while a step is executing (status stays `running`): `npm run resume -- <runId>`.

## 4. Evals
```bash
npm run evals                          # original vs new on $MODEL; writes the table into NOTES.md
npm run evals -- --planner new         # only the new planner
npm run evals -- --case no-list        # one case
npm run evals:judge                    # check the judge first
npm run evals -- --judge               # then add the judge column
```
### Before/after on Gemini
The original planner sends about 185k tokens per call, which does not fit a normal local model. For a
fair comparison use Gemini: create a key at https://aistudio.google.com and put it in `.env` as
`GOOGLE_API_KEY=...`.
```bash
# macOS / Linux
MODEL=gemini-3.8-flash npm run evals
# Windows PowerShell
$env:MODEL="gemini-3.8-flash"; npm run evals
```
There is a free tier, but its limits are tight and change; the original planner's large prompts hit them
first. If you see 429 errors, set `EVAL_PAUSE_MS=60000`, or enable billing (roughly $3 to $9 for the
original planner's 20 cases at Dec 2026 prices). Free-tier prompts may be used by Google to improve its
products; this project only sends fake data. A run with 429 errors is not a valid result: run it again.

## Troubleshooting
| Symptom | Fix |
|---|---|
| "The planning service is unavailable" | Start Ollama, or check the API key. Details in `data/error.log` |
| "took too long" | Raise `PLANNER_TIMEOUT_MS` in `.env` |
| `npm install` fails on `better-sqlite3` | Install build tools (Windows: "Desktop development with C++" from Visual Studio Build Tools) |
