# Smoke test with real Claude Code

One small task through the real pipeline, on this machine, with the subscription login.
Claude Code 2.1.314, Node 26.8.1, 20 December 2026.

## Setup

- A temp git repo with three files: `package.json`, `sum.js` with a loop that stops one item early
  (`i < list.length - 1`), and `sum.test.js` with one `node:test` test that fails (`3 !== 6`).
- Server: `BYTERY_DATA=<temp> BYTERY_PORT=4477 BYTERY_RUNNER=claude node apps/server/src/index.ts`
- `PATCH /api/agents/builder` and `/api/agents/shipper` with `{ "model": "haiku" }`
- `POST /api/projects` with the repo path, then `PATCH` its gates to `[{ "name": "test", "cmd": "node --test" }]`
- `POST /api/projects/smoke/tasks` with `{ "intent": "Fix the off-by-one in sum()", "preset": "quick-fix" }`

Autonomy was left at the default, "ship low risk on its own". There was no deploy target and no GitHub remote.

## What happened

It passed on the first try, in about 30 seconds. Final state: Done, round 1, 9 turns.

| Stage | Agent | Result | Turns | Seconds |
|---|---|---|---|---|
| Builder | Mac (haiku) | pass | 5 | 7 |
| Gates | ST | pass, `node --test` exit 0 | 0 | 0 |
| Shipper | Courier (haiku) | pass | 3 | 7 |
| Scribe | Amstrad (haiku) | 2 decisions logged | 1 | |

Headlines (level 1), in order:

1. Mac: "sum() now adds every element; the loop bound was `list.length - 1`, which dropped the last item."
2. ST: "test passed."
3. Courier: "SMO-1: fix off-by-one in sum() that dropped the last element; fix is committed on bytery/smo-1 (74797c8), ready for checks"
4. Courier: "I merged bytery/smo-1 into main."
5. Amstrad: "SMO-1: sum() off-by-one fixed, committed as 74797c8, and merged into main."
6. Courier: "Low risk, so I shipped it without asking."

The builder made 6 tool calls (Bash, Bash, Edit, Bash, Bash, Bash). No guardrail fired.

The diff, +1 -1:

```diff
--- a/sum.js
+++ b/sum.js
@@ -1,6 +1,6 @@
 // Adds up a list of numbers.
 export function sum(list) {
   let total = 0;
-  for (let i = 0; i < list.length - 1; i++) total += list[i];
+  for (let i = 0; i < list.length; i++) total += list[i];
   return total;
 }
```

Git afterwards: the commit `Fix the off-by-one in sum()` by `Bytery <bytery@localhost>` on `bytery/smo-1`,
pushed to the source repo as a branch, and a merge commit on `main` in Bytery's clone.

Every run's init line showed an empty setup:
`{"plugins":[],"skills":[],"mcp_servers":[],"slash_commands":[]}`.

## What did not go cleanly

- Pushing `main` back to the source repo failed, as git refuses to update the checked-out branch of a
  non-bare repo. The engine logged it at level 2 ("The merge is in Bytery's clone, but pushing main to the
  remote failed") and finished the task. With a GitHub remote the merge goes through the pull request instead.
- The one acceptance criterion stayed "not checked". Quick fix has no QA stage, so nothing fills it in.
- The scribe logged two "decisions" that are a summary of the change, not decisions. That is prompt quality,
  not plumbing.
- `POST /api/projects/:id/tasks` returned the task as `Queued` although the queue had already started it.
  Fixed: the route now returns the tasks as they are after the queue ran.
- The "shipped it without asking" line came after the scribe's line. Fixed: it is now written before the scribe runs.

## Also run against real Claude

- Chat: `POST /api/chat` with the task in view. The chief (opus) replied in about 3 seconds with a correct
  one-sentence account of SMO-1, including that the criterion was still not checked.
- Skills: installing ponytail, impeccable, Playwright MCP and Context7 MCP from GitHub worked; GitHub MCP
  failed with "Bytery does not know how to start GitHub" (it is not an npm package). A QA-style run with
  impeccable and Playwright listed `bytery:impeccable` and `playwright-mcp` as connected.
- Evals with every agent on haiku (`BYTERY_EVAL_MODEL=haiku`): "Bug with a hidden test" passed in 7 turns,
  "Vague intent needs one question, not five" passed with 0 questions reaching the Inbox (16 turns, 4 cards planned).
  The other three model cases (feature, QA evidence, refactor) were not run.

## Not covered by this smoke test

A GitHub pull request, a real deploy and rollback, the Security, Tester, Reviewer and QA agents on a real
model, a loop-back on a real model, and a question from a real agent. The test suite covers those paths
with the fake runner and fake deploy and GitHub adapters only.
