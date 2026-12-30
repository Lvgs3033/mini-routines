# Mini Routines: take-home task

## Context

You're joining a team that builds **routines**: automations a user describes in plain English, such as "every weekday at 9am, email me a summary of new candidates". Three parts make them work:

- An **LLM planner** turns the request into a step plan.
- A **scheduler** or an **event trigger** fires the routine.
- A **runner** carries out the steps. Each step uses a tool-calling agent, and some steps need the owner's approval first.

Both the planner and the runner are **LangGraph.js** graphs (`StateGraph`, the prebuilt `createReactAgent`, and a SQLite checkpointer).

**Time budget:** about 5 hours. Stop there and write down what you'd do next.

**AI tools:** use whatever you like. We assess your judgement, including how you use and check AI output.

**What happens next:** after you submit, we'll run a 60-minute call on **your** solution. You'll walk us through it, then we'll extend it and debug something in it together. Build something you understand end to end.

## Setup

```bash
npm install
cp .env.example .env        # add your own Anthropic API key
npm test                    # offline, no API calls
npm run plan -- "every weekday at 9am email me a summary of unread mail" --tz Europe/London
npm run run-routine -- <routineId>
```

You provide your own Anthropic API key (create one at console.anthropic.com). We recommend setting a spending limit on it. Every model call costs real money, and `npm run plan` prints token usage. Watch it.

**Free option while you develop:** install [Ollama](https://ollama.com), run `ollama pull qwen3`, and set `MODEL=ollama:qwen3` (any local model with tool calling works). It runs on your machine with no API key and no cost. Local models plan worse than Claude, so use them to build and debug the graph, then run your final before/after evals on a Claude model and say which model each number came from. This is the only extra provider you need; don't add others.

## Repo map

| Path | What it is |
|---|---|
| `SPEC.md` | Product rules. Some answers are in here. |
| `src/graphs/planner.ts` | Planner graph: `draft → validate` |
| `src/graphs/runner.ts` | Runner graph: one ReAct agent per plan step |
| `src/schedule/nextRun.ts` | Next firing time for a schedule |
| `src/triggers/poll.ts` | "New record" trigger dedupe |
| `src/routines/service.ts` | Routines, versions, runs (SQLite) |
| `src/tools/registry.ts`, `registry/tools.json` | 400 tools across 25 integrations (fake; no network) |

## What's built vs what you build

**Already built:**
- SQLite storage for routines, versions, runs and seen records
- Schedule maths (`nextRun`) for daily, weekly and interval schedules
- "New record" trigger dedupe
- Planner graph that sends a request to the model and parses a plan
- Runner graph that runs each step with a tool-calling agent, with a SQLite checkpointer wired in
- CLI: `plan` (plans and saves a routine) and `run-routine` (runs it once)
- Fake tool registry and executor (no real integrations)
- A few offline tests

**Your job:** the feature below, plus the write-ups.

**Out of scope:** real integrations, a UI, a real scheduler loop, auth, deployment.

---

## The feature: a planner that asks and a runner that waits

Today the planner guesses when a request is unclear, and the runner never stops for approval. Build both behaviours with LangGraph.

### 1. Planner (`src/graphs/planner.ts`)

1. **Graph design.** Choose the nodes, the state shape and the conditional edges. Keep the control flow in the graph, not in a hand-written loop inside a single node.
2. **Context.** The registry is about 180k tokens. Decide what the planner sees on each call, and how. Justify the choice on quality, latency and cost, with numbers.
3. **Output contract.** Write the system prompt and the output contract. Validate the output, including that every tool and id in the plan is real (`SPEC.md` §5).
4. **Ask or assume.** Some requests leave things out: "send me a daily summary" (no time), "create ClickUp tasks from my urgent emails" (no list). Decide, case by case, when the planner should assume a value and when it should ask. When it asks, pause the graph with `interrupt()` and resume with the answer using the same thread. The resumed run must continue from the checkpoint, not start over.
5. **Failure modes.** The model may return invalid JSON, time out (30s limit), or name a tool that doesn't exist. Handle each one with bounded retries and an explicit failure path. Users must never see a raw error (`SPEC.md` §7).

### 2. Runner approval (`src/graphs/runner.ts`)

Steps marked `needsApproval` must pause for the owner (`SPEC.md` §6). Add a CLI command to approve and resume.

To prove it works: start a run, kill the process while a step is waiting, restart, approve, and check the run completes.

### 3. Prove it works

Build a small eval harness for the planner:

1. **15–25 cases** from realistic requests. Include timezones, intervals, vague requests, and requests that need a tool the registry doesn't have.
2. **Graders.** Use code checks where possible (schema, timezone, schedule maths, real tools and ids, asked vs assumed). Use at most one LLM-as-judge criterion, and say how you'd know whether that judge can be trusted.
3. **Before/after.** Run the evals against the original planner and against yours. Report per-case results, token cost and latency.
4. **Model choice.** Which model would you use for the planner, and which for a cheap per-message classifier ("is this a routine request?")? Give the reasons and what you'd measure to confirm the choice.

---

## Deliverables

1. **A git branch with small, focused commits**, e.g. `feat: ask for missing list via interrupt`.
2. **`NOTES.md`**, covering:
   - the graph design and why
   - the context strategy, with numbers
   - ask-vs-assume decisions
   - the eval results table
   - your model choices
   - what you did **not** verify
   - what you'd do with another day
3. **`AI-USAGE.md`** (half a page): which tools you used and for what, one place the AI was wrong or misleading, and how you caught it.
4. **`QA.md`**: a handoff for a tester with no code access, covering what to test, how to test it, and what counts as a pass.
