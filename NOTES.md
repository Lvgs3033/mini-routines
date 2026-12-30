# Notes

## Graph design
**Planner** (`src/graphs/planner.ts`)

```
START → draft → validate → END            (plan, or "unsupported")
          ↑ │        │ ├→ ask (interrupt) → draft
          │ └────────┤ └→ fail → END
          └─ retry ──┘
```
- `draft` makes exactly one model call. `validate` is pure code. `ask` only calls `interrupt()`.
  So a resume re-runs `ask` alone and never repeats an earlier model call (tested).
- State: `answers`, `rounds` (max 3), `attempts` (max 3 per round), `feedback` (why the last reply was
  rejected, sent back to the model), `plan`, `questions`, `failure {code, user-safe message}`,
  `errors` (internal log only), `usage`.
- Retries are graph edges, not a loop in a node. Bad key / bad request / unknown model are not retried.
- Checked in code: schema, tool exists, argument names and types, ids belong to the account, event
  source is a real search tool, timezone and schedule are computable.

**Runner** (`src/graphs/runner.ts`): `gate → step → gate …`. `gate` is separate so that nothing with a
side effect sits before `interrupt()`. Run id = thread id. The run stays on the version it started with;
if the routine was edited while waiting, approval marks it `superseded` (SPEC §1). An atomic status
change stops a double approval running a step twice. For approved steps, the planned arguments
override whatever the agent passes.

## Context strategy
All 400 tools share one parameter shape, so the planner gets a generated catalogue: every tool name, the
shared signature once, and the account's container ids. It is built from the registry, not hand-written.

| per planner call | full registry (before) | catalogue (after) |
|---|---|---|
| input tokens (chars/4 estimate) | ~185,000 | ~2,700 + request |
| Gemini 3.8 Flash cost (+300 output), until 31 Dec 2026 | ~$0.14 | ~$0.0033 |
| Gemini 3.8 Flash cost from 1 Jan 2027 | ~$0.28 | ~$0.0065 |

Reproduce sizes with `npx tsx evals/context-size.ts`. Prices are USD per MTok, paid tier ($0.75 in and
$3.75 out, doubling on 1 January), taken from third-party pricing pages in Dec 2026; confirm on Google's
pricing page. Output includes thinking tokens, so real cost may be higher.

- **Quality:** no retrieval step, so a needed tool can never be missing. What is dropped is per-tool prose
  that repeats the name plus generic API notes. Whether that hurts plan quality is for the evals to show.
- **Latency:** one call, about 68x fewer input tokens. Not measured here.
- **Rejected:** a router call (extra round trip, can pick the wrong apps); keyword or embedding retrieval
  ("candidates" spans two apps, and a miss is silent); full registry with caching (still ~68x more tokens,
  and too big for a local model).
- **Revisit** when the registry stops being uniform or grows about 10x.

## Ask or assume
Rule: **assume** when a wrong guess is cheap and visible on the review screen; **ask** when it would write
to the wrong place or changes how often something happens.

| Missing | Decision | Enforced by |
|---|---|---|
| Time of day | 09:00, shown as an assumption | code |
| Day for "weekly" | Monday, shown | prompt |
| Timezone | named zone, else user's, else Europe/London (SPEC §3) | prompt + CLI |
| "email me" channel | Gmail to the owner | prompt |
| Folder or label when reading | search everything | prompt |
| Destination of a write (list, project, channel, board, sheet, database) | ask, offering real options | code |
| Frequency for a repeating routine | ask | code (for interval plans) + prompt |
| Which app, when two fit | ask | prompt |
| Capability not in the registry | say so; never substitute | prompt |

## Eval design
20 cases (`evals/cases.ts`). Code graders: asked/assumed/unsupported, schema, real tools, arguments and
ids, expected tools, trigger, timezone, schedule (next 10 firings must match), approval.

One LLM criterion, **faithful** (do the steps do what was asked?), reported separately and not part of
pass/fail. **Trusting it:** `npm run evals:judge` compares it with 12 hand labels, half of them subtle
failures (delete for archive, Teams for Slack). Require at least 5/6 on each side; re-check after any
change to the judge model or prompt. The labels were drafted with AI, so review them by hand first. For
more confidence, label 30+ real plans blind and compare.

Caveats: the original planner can only "ask" through its `question` field, so it cannot pass
`unsupported` cases by design. It is capped at 3 drafts. On qwen3 its ~185k-token prompt does not fit the
context window and is truncated, so compare before/after on Gemini. Cost covers the planner, not the judge.

## Eval results
**Not run yet.** No model was available where this was built. `npm run evals` fills in the table below.

<!-- evals:start -->
| model | planner | passed | tokens in | tokens out | cost | median s | slowest s | judge | run date |
|---|---|---|---|---|---|---|---|---|---|
| gemini-3.5-flash-lite | original | 0/20 | 0 | 0 | n/a | 2.5 | 32.9 | - | 2026-12-30 |
| gemini-3.5-flash-lite | new | 20/20 | 62321 | 1917 | $0.0235 | 1.5 | 5.8 | - | 2026-12-30 |

Per case (tokens in/out, cost, seconds):

| case | original (gemini-3.5-flash-lite) | new (gemini-3.5-flash-lite) |
|---|---|---|
| weekday-digest | FAIL: behaviour, schema<br>0/0, n/a, 32.9s | pass<br>3115/150, $0.0013, 1.5s |
| user-tz | FAIL: behaviour, schema<br>0/0, n/a, 2.7s | pass<br>3118/134, $0.0013, 2.5s |
| named-tz | FAIL: behaviour, schema<br>0/0, n/a, 2.2s | pass<br>3124/172, $0.0014, 5.8s |
| named-tz-beats-user | FAIL: behaviour, schema<br>0/0, n/a, 2.5s | pass<br>3115/125, $0.0012, 5.0s |
| interval-30m | FAIL: behaviour, schema<br>0/0, n/a, 2.5s | pass<br>3120/122, $0.0012, 1.4s |
| interval-hours | FAIL: behaviour, schema<br>0/0, n/a, 2.4s | pass<br>3112/126, $0.0012, 5.1s |
| no-time | FAIL: behaviour, schema<br>0/0, n/a, 2.4s | pass<br>3111/142, $0.0013, 3.8s |
| weekly-no-day | FAIL: behaviour, schema<br>0/0, n/a, 2.2s | pass<br>3109/153, $0.0013, 1.4s |
| no-list | FAIL: behaviour<br>0/0, n/a, 2.4s | pass<br>3115/28, $0.0010, 1.4s |
| list-given | FAIL: behaviour, schema<br>0/0, n/a, 2.2s | pass<br>3119/141, $0.0013, 1.5s |
| no-channel | FAIL: behaviour<br>0/0, n/a, 2.1s | pass<br>3114/151, $0.0013, 2.8s |
| no-frequency | FAIL: behaviour<br>0/0, n/a, 2.5s | pass<br>3114/28, $0.0010, 1.1s |
| ambiguous-app | FAIL: behaviour<br>0/0, n/a, 25.8s | pass<br>3114/24, $0.0010, 1.1s |
| very-vague | FAIL: behaviour<br>0/0, n/a, 2.7s | pass<br>3108/36, $0.0010, 1.1s |
| event | FAIL: behaviour, schema<br>0/0, n/a, 3.4s | pass<br>3119/88, $0.0012, 1.2s |
| approval-asked | FAIL: behaviour, schema<br>0/0, n/a, 2.4s | pass<br>3129/132, $0.0013, 2.4s |
| approval-destructive | FAIL: behaviour, schema<br>0/0, n/a, 2.5s | pass<br>3122/120, $0.0012, 2.5s |
| no-sms | FAIL: behaviour<br>0/0, n/a, 2.6s | pass<br>3113/17, $0.0010, 1.5s |
| no-whatsapp | FAIL: behaviour<br>0/0, n/a, 2.5s | pass<br>3115/14, $0.0010, 1.0s |
| no-linkedin | FAIL: behaviour<br>0/0, n/a, 2.3s | pass<br>3115/14, $0.0010, 2.3s |
<!-- evals:end -->

## Model choice (a hypothesis until the evals run)
- **Planner: `gemini-3.8-flash`.** Low cost, supports tool calling, has a free tier, and code validation
  plus retries catches structural mistakes. Try a Gemini 4 model only if it wins clearly on the same cases.
  Measure: pass rate over 3+ repeats (per case type), retry rate, p95 latency against the 30s limit,
  cost per saved routine.
- **Classifier: `gemini-3.5-flash-lite`.** $0.30/$2.50 per MTok: at ~300 tokens in and 5 out, about $100
  per million messages. Measure on 200+ labelled real messages: recall on routine requests (a miss loses
  the feature), precision (a false positive costs one planner call), p95 latency, cost per 1,000.
- Development default: `ollama:qwen3`, free and local.

## Providers
The starter suggests Claude for final evals and no other providers. This version deliberately uses Ollama
and Gemini only, with no Anthropic key. The assignment's README is left as it was.

## Local model
On a Windows PC, `qwen3` first timed out, then failed validation 3 times. The default is now
`qwen2.5:7b` with thinking off and JSON output, and harmless slips are repaired (`src/graphs/repair.ts`).
Not yet confirmed on a real model. A small web UI (`npm run ui`) was added although the task lists UI
as out of scope.

## Bugs found in the starter and fixed
1. `nextRun` treated times as UTC (SPEC §3).
2. "New record" triggers fired again on edits (SPEC §4).
3. A run was recorded against the current version, not the one that ran (SPEC §2).
4. `plan` saved without the user's approval (SPEC §5).
5. The planner retried without limit and could print raw errors (SPEC §7).
6. Later steps could not see earlier results, so "email me a summary" had nothing to summarise.

I also added names and a second container per app to the fake account, so that asking "which list?" is
meaningful.

## What I did not verify
- No real model run, neither qwen3 nor Gemini. The prompt is untuned. Tests use scripted models and a
  stand-in Ollama server.
- Token counts are estimates; prices are not from the official page; latency is unmeasured.
- Judge agreement with the hand labels.
- Gemini against the real API. Only request building was checked offline; in particular the runner's free-form
  `fields` object is sent without listed properties, which Gemini may reject.
- Windows and macOS.
- Request-text rules (time, frequency, destination) are English pattern matching and will miss phrasings.
- The agent can still write new content (such as an email body) into fields that were not in the approved
  plan; the owner does not preview it.
- A crash during a step re-runs that step (at-least-once). Real writes need idempotency keys.
- Ids inside free-text `query` strings are not checked.

## With another day
Run and tune the evals on Gemini with repeats; draft step content *before* approval so the owner sees
exactly what will be sent; idempotency keys; structured output in place of JSON parsing; build the
classifier and its labelled set.
