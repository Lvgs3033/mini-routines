# Mini Routines: product spec

These are the product rules. When the code and this spec disagree, this spec is right.

## 1. Routines and versions
- A routine is a saved plan plus a trigger (schedule or event).
- Editing a routine saves a **new version** and makes it current. Only the current version runs.

## 2. Run history
- Every run belongs to the version that produced it.
- The routine page shows runs of the **current version** only. Older versions' runs are reached through version history (not built yet).

## 3. Time
- Schedule times are wall-clock times in the routine's timezone. "9am" means 9am local, all year round.
- Timezone priority: a zone named in the request, then the user's timezone, then Europe/London.

## 4. Event triggers
- "New record" triggers (e.g. "when a new candidate is added") fire once per record, when the record is created.
- Edits to existing records do not fire a "new record" trigger.

## 5. Planning
- The user reviews and approves every plan before it is saved. Nothing runs from an unapproved plan.
- Plans may only use tools in the registry. Ids in a plan (lists, channels, folders) must be real ids for the owner's account.

## 6. Approvals
- A step marked `needsApproval` waits for the owner before it runs. Approval can come hours later.
- A restart or deploy must not lose a waiting run.

## 7. Errors
- Users never see raw errors or stack traces. They see what failed and what they can do.
