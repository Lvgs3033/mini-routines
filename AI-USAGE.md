# AI usage

**Tool:** Claude (claude.ai, with a code sandbox).

**Used for:** reading the starter against `SPEC.md`, designing and writing the planner and runner changes,
tests, the eval harness, and drafting these documents. It could not run qwen3 or Gemini models, so no
model output here has been checked against a real model.

**Where it was wrong:** After asking approval, the model was instructed to send the email but failed to call the email-sending tool.

**How it was caught:** During a real test run, the approval was granted, but the routine did not complete because the model never executed the tool call.


