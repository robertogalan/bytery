# Bytery architecture

`spec.md` says what the product does. This file says how the code is laid out and where the seams are.

## Layout

```
packages/core     Shared types, crew roster, presets, reply contracts, guardrail checks, the hook script
packages/evals    Eval suite: fixtures, scorers, CLI
apps/server       Fastify server: SQLite store, REST + WebSocket, pipeline engine, Claude Code runner, deploy
apps/web          React + Vite single-page app; also builds as a static demo that replays a recording
mockup/           The approved design mockup (plain HTML/CSS/JS). Visual source of truth for apps/web
docs/, spec.md    Documentation
```

## Stack choices (and what the spec named that we left out)

- TypeScript everywhere. Node 24+ runs `.ts` directly (type stripping), so the server has no build step.
  Rules that follow: erasable syntax only (no enums, no parameter properties), relative imports carry
  the `.ts` extension, type-only imports use `import type`.
- npm workspaces. (The spec said pnpm; npm ships with Node and does the same job here.)
- SQLite through Node's built-in `node:sqlite`. (The spec said Drizzle; a dozen tables do not need an ORM.)
- Fastify + `@fastify/websocket` + `@fastify/static`. Zod validates every request body and every model reply.
- React 19 + Vite. The stylesheet is hand-written from the mockup's tokens. (The spec named Tailwind,
  React Flow and dnd-kit; the mockup's own CSS, SVG graph and native drag and drop already do the job
  with no dependencies.)
- Tests: Vitest (unit and API), Playwright (browser flows against a server on the fake runner).

## Data flow

```
browser  --REST-->  server routes  -->  store (SQLite)  -->  bus  --WebSocket-->  every browser
                         |                                    ^
                         v                                    |
                    engine (queue, pipeline)  --------->  events + row upserts
                         |
                         v
                    runner (claude -p ... stream-json)  +  guardrail hook  +  git worktree
```

- The store is the state. Every write goes through one function that persists the row and publishes a
  `ServerMessage` (`upsert`, `remove` or `event`) on the bus. The WebSocket forwards bus messages.
- On connect the server sends one `snapshot`, then messages. The web store applies them. No polling,
  no refetching.
- `ByteryEvent` rows are the append-only log (Activity feed, run transcript, recordings).
- A demo is a recording: `{ snapshot, messages: [{ at: msFromStart, m: ServerMessage }], details: { [taskId]: TaskDetail } }`.
  The web app's demo transport replays it on a timer. `GET /api/recording/:taskId` exports one.

## HTTP API

All bodies are JSON, 1 MB at most. Errors are `{ error: string }` with a 4xx or 5xx status. Server mode
requires the session cookie; local mode needs no login but only answers the app itself (see Auth).

| Method and path | Body | Result |
|---|---|---|
| GET `/api/health` | | `{ ok: true, version }` |
| GET `/api/state` | | `Snapshot` |
| GET `/api/providers` | | `{ id, name, tag, note, status: 'ready' \| 'untested' \| 'planned', fields: { key, label, secret, placeholder? }[] }[]` |
| GET `/api/tasks/:id` | | `TaskDetail` |
| GET `/api/recording/:taskId` | | recording JSON |
| POST `/api/projects` | `{ name, desc?, repo?, intent?, deployProvider? }` | `Project`. No `repo` + `intent` = New project preset |
| PATCH `/api/projects/:id` | partial `Project` (not `id`, `key`, `seq`). `deploy.config` takes the provider's non-secret fields and `healthUrl` | `Project` |
| DELETE `/api/projects/:id` | | `{ ok: true }` |
| PUT `/api/projects/:id/secrets` | `{ provider, values: Record<string,string> }`. `values` takes the provider's secret fields | `{ ok: true }` (write-only, encrypted) |
| POST `/api/projects/:id/promote` | | `{ ok: true }` staging to main through the gates |
| POST `/api/projects/:id/tasks` | `{ intent, preset? }` | `Task[]` (Planner output; fast path without a model when `preset` is quick-fix) |
| PATCH `/api/tasks/:id` | `{ state?, position?, snoozed?, pri?, title? }`. `snoozed` is an ISO time or null | `Task` |
| POST `/api/tasks/:id/steer` | `{ how: SteerAction }` | `Task` |
| POST `/api/tasks/:id/feedback` | `{ text }` | `Task` (starts a new round) |
| POST `/api/tasks/:id/approve` | | `Task` (ships it) |
| PUT `/api/secrets` | `{ provider, values }` | `{ ok }`: stores a provider's credentials once, for every project. A project's own credentials, when it has some, win |
| DELETE `/api/secrets/:provider` | | `{ ok }` |
| POST `/api/providers/:id/check` | | `DeployCheck[]`: tries the shared connection with no project in play |
| POST `/api/providers/:id/connect` | | `{ url }`: starts the provider's sign-in on this machine (Vercel: `npx vercel@latest login`) and returns the link to approve |
| DELETE `/api/projects/:id/secrets` | | `{ ok }`: forgets the stored deploy credentials of the project |
| POST `/api/projects/:id/deploy/check` | | `{ label, ok, fix? }[]`: tries the stored deploy settings without deploying |
| DELETE `/api/tasks/:id` | | `{ ok }`: removes the task, its run and its worktree. The branch stays |
| POST `/api/questions/:id/answer` | `{ choice: number \| 'own', text? }` | `Question` |
| POST `/api/questions/:id/dismiss` | | `Question` |
| PATCH `/api/agents/:id` | `{ soul?, model?, skills? }` | `Agent` |
| POST `/api/skills/:id/install` | | `Skill` |
| PATCH `/api/guardrails/:id` | `{ on }` | `Guardrail` |
| POST `/api/projects/:id/automations` | `{ name, trigger, preset, intent }` | `Automation` |
| PATCH `/api/automations/:id` | `{ on?, name?, trigger?, preset?, intent? }` | `Automation` |
| DELETE `/api/automations/:id` | | `{ ok: true }` |
| PATCH `/api/autopilot/:id` | `{ on }` | `Autopilot` |
| DELETE `/api/decisions/:id` | | `{ ok }`: retires a decision, so no brief carries it any more |
| POST `/api/projects/:id/decisions` | `{ text }` | `Decision` |
| POST `/api/evals/run` | `{ only?: string[] }` | `EvalState` (progress arrives as `evals` messages) |
| POST `/api/chat` | `{ text, projectId?, taskId? }` | `ChatMessage` (the reply arrives as an `upsert` on `chat`) |
| POST `/api/login` | `{ password }` | sets the session cookie. 429 after five wrong passwords in a minute from one address |
| GET `/ws` | | WebSocket of `ServerMessage` |
| GET `/shots/*` | | QA screenshots |

## Engine rules

- One running task per project, first in first out by `position`. A global cap limits concurrent runner
  processes (`BYTERY_CONCURRENCY`, default 2). Planner calls, chat replies and eval cases on the model wait
  for a slot under the same cap, so `POST /api/projects/:id/tasks` can take as long as the runs ahead of it.
- A snoozed task (`snoozed` holds an ISO time) is skipped by the queue. The automations loop wakes it when
  the time has passed.
- A task owns one branch (`bytery/<task-id>`), one worktree and one pull request for its whole life.
- A round runs the preset's stages in order. Any of these sends the task back to the Builder with the
  findings and starts the next round: a failed gate, a Security fail, a Tester fail, a Reviewer bug, a QA
  criterion not met. Budgets (`project.budgets`) stop it: the task goes to Blocked with one question.
- Gates are shell commands from the project. No model.
- Security: `scanDiff` (deterministic) first. A hit fails the stage without a model call. Then the model.
  A diff pattern the Builder leaves in for a second round is not sent back again: the engine asks the user
  to allow those exact lines (`WAIVER_OPTIONS`, fixed in code). Allowed lines are kept per task
  (`ctx.waived`) and written to the decisions log. A secret can never be allowed. The Chief of staff
  never escalates a question about Bytery's own scan, guardrails or code.
- Every model reply must satisfy its contract (`parseReply`). One retry with the parse error, then the
  stage fails.
- Questions: an agent's `question` card goes to the Chief of staff first. If it answers, the stage reruns
  with the answer. Otherwise the question goes to the Inbox and the task waits. `needs_human` from
  Security skips the Chief and can only be cleared from the Inbox.
- The user is never asked the same thing twice. A question worded like one the user already answered gets
  that answer with no model call. One worded like an open question makes the task wait on that question
  (`hook`), and the Chief can point at an open question that means the same (`same_as`). One answer
  requeues every task waiting on the question.
- A deploy that never started (no token, a rejected name, no network: `DeployResult.id === null`) is not
  sent to the Builder and does not stop the task: the task goes on without a preview, the project gets one
  Shipper question, and while that question is open tasks wait in Review instead of shipping.
- `settingsChanged(projectId)` runs when deploy settings or credentials are saved: the deploy question is
  closed. It, a user answer and a new decision all call
  `triage`, where the Chief rereads the open agent questions of the project and closes the ones the
  change settled.
- Stalls: every failed stage leaves a signature (stage plus the telling lines of the reason, numbers
  removed) in `ctx.stall`. The same signature a second round in a row adds "the last fix did not work,
  diagnose again" to the loop-back. A third (`STALL_AT`) stops the task with a question from the Chief
  (`STALL_OPTIONS`). A round the user starts resets the count.
- Round history: from round 3 on the Builder's brief lists why each earlier round started, so a fix that
  already failed is not tried again.
- Checks that could not run (exit 126 or 127, a missing script or dependency: `SETUP_TROUBLE`) are sent
  back as a setup problem, with the instruction not to change application code for it.
- Weakened tests: `weakenedTests(diff)` names deleted test files, tests switched off and files that lost
  more checks than they gained. The Reviewer gets the list and treats an unjustified one as a bug.
- Checked files: reaching Review stores the tree of the worktree (`ctx.verified`). Approve refuses with
  409 when the tree is different, so what ships is what the crew checked.
- Per-project switches: `project.stagesOff` leaves out optional stages (security, tester, reviewer, qa; `OPTIONAL_STAGES`), and `project.guardrailsOff` adds to the guardrails that are off for every project. `project.logo` is a small data URL the web crops to 96 px.
- Stacking: a task that starts while another task of the project waits in Review branches from that task's branch (`ctx.onto`), so a plan of several tasks builds one app and not one copy each. Its diff is taken against the task below, and it cannot ship before that one.
- Default gates come from `detect()`: npm scripts for Node, and build and test commands for Rust, Go,
  Swift and Python (pytest when a tests folder exists). Gates are shell commands, so any stack works.
- Risk: before any code exists a task carries a guess (`rateRisk` on its own title and criteria, never on
  the whole intent, and the Planner's rating when higher). After every Builder pass `rateDiff` replaces
  it from the diff: files touched, scan findings and size. It can go down, and `task.riskWhy` holds the
  reason the web shows.
- Autonomy: `full-auto` ships any risk without approval, `low-risk` ships Low only, `before-ship` and
  `each-stage` always stop in Review. `each-stage` also pauses after every stage until Resume.
- Shipping: one merge at a time per project. A failed production health check rolls the deploy back and
  reverts the merge on the base branch (pushed like any ship). When the task ships again, that revert is
  undone first, so the whole change lands.
- `origin`'s push address is `DISABLED` in every clone. Only the ship path pushes, by naming the fetch
  address itself.
- "Review a PR": a pull request named in the intent (`#123` or its URL) is fetched into the worktree
  (`git fetch origin pull/<n>/head`) and the review runs on its diff. Without one, the review covers the
  base branch and a headline says so.
- Autopilot (three switches) checks the pull requests of tasks in Review every five minutes: failing
  checks, merge conflicts and review comments not sent before each start one Builder round. These rounds
  count against the round limit.
- Signal vs noise: a review finding may name a review criterion by number. That criterion's `hits` goes
  up, and `fixed` goes up when the next review no longer names it. A guardrail's `acted` goes up when the
  round after its send-back passes the same stage.
- Housekeeping, once a day in the automations loop: level 3 events and run folders are deleted 30 days
  after the work is over. Level 1 and 2 events stay.
- The worktree is snapshotted to `refs/bytery/wip/<task>` every few minutes and on failure; a retry
  resumes from it.
- Levels: contract headlines are level 1, assistant prose is level 2, tool calls and raw output are level 3.

## Runner

`Runner.run(opts)` is the only place that talks to a model. Two implementations:

- `claude`: spawns `claude -p <prompt> --output-format stream-json --verbose --dangerously-skip-permissions
  --model <m> --max-turns <n> --settings <file with the PreToolUse hook> --strict-mcp-config
  --append-system-prompt <soul + contract>` in the worktree, with `BYTERY_WORKTREE`, `BYTERY_GUARD_LOG`,
  `BYTERY_ALLOW_PROTECTED` and `BYTERY_DISABLED` in the environment. Verified on Claude Code 2.1.314:
  the hook blocks tool calls with permissions skipped, and the stream ends with a `result` line carrying
  `num_turns` and the final text.
- `fake` (`BYTERY_RUNNER=fake`): scripted replies, no model, used by tests, the Playwright suite and demos.

Deploy credentials are never put in a runner's environment or prompt. The engine calls the deploy
provider itself.

## Data directory

`BYTERY_DATA` (default `~/.bytery`): `bytery.db`, `key` (encryption key, mode 600), `repos/<project>` (clone),
`worktrees/<task>`, `runs/<task>/<round>-<stage>/` (settings, guard log, transcript), `skills/<id>`, `shots/`.

## Auth

Local mode (`BYTERY_HOST=127.0.0.1`, the default) has no login. So that a page on another site cannot
drive it through your browser, `/api`, `/ws` and `/shots` answer 403 when the `Origin` header is not the
server's own origin or the dev origin (`http://localhost:5173`, `http://127.0.0.1:5173`), and when the
`Host` header is not `localhost`, `127.0.0.1` or `[::1]` (the Host check only applies while the server is
bound to a loopback address).

Server mode (`BYTERY_PASSWORD` set) needs the password once; the server sets a signed, http-only cookie.
Every `/api`, `/ws` and `/shots` route needs it, however the path is spelled. Five wrong passwords from
one address lock the login for that address for a minute.

Bytery refuses to start as root unless `BYTERY_ALLOW_ROOT=1`: agents run commands with the server's own
rights. `docs/GUARDRAILS.md` lists every guardrail, what it cannot stop and what covers the gap.
