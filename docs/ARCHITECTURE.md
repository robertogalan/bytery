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

All bodies are JSON. Errors are `{ error: string }` with a 4xx or 5xx status. Server mode requires the
session cookie (see Auth); local mode needs nothing.

| Method and path | Body | Result |
|---|---|---|
| GET `/api/health` | | `{ ok: true, version }` |
| GET `/api/state` | | `Snapshot` |
| GET `/api/providers` | | `{ id, name, tag, note, status: 'ready' \| 'untested' \| 'planned', fields: { key, label, secret, placeholder? }[] }[]` |
| GET `/api/tasks/:id` | | `TaskDetail` |
| GET `/api/recording/:taskId` | | recording JSON |
| POST `/api/projects` | `{ name, desc?, repo?, intent?, deployProvider? }` | `Project`. No `repo` + `intent` = New project preset |
| PATCH `/api/projects/:id` | partial `Project` (not `id`, `key`, `seq`) | `Project` |
| DELETE `/api/projects/:id` | | `{ ok: true }` |
| PUT `/api/projects/:id/secrets` | `{ provider, values: Record<string,string> }` | `{ ok: true }` (write-only, encrypted) |
| POST `/api/projects/:id/promote` | | `{ ok: true }` staging to main through the gates |
| POST `/api/projects/:id/tasks` | `{ intent, preset? }` | `Task[]` (Planner output; fast path without a model when `preset` is quick-fix) |
| PATCH `/api/tasks/:id` | `{ state?, position?, snoozed?, pri?, title? }` | `Task` |
| POST `/api/tasks/:id/steer` | `{ how: SteerAction }` | `Task` |
| POST `/api/tasks/:id/feedback` | `{ text }` | `Task` (starts a new round) |
| POST `/api/tasks/:id/approve` | | `Task` (ships it) |
| POST `/api/questions/:id/answer` | `{ choice: number \| 'own', text? }` | `Question` |
| POST `/api/questions/:id/dismiss` | | `Question` |
| PATCH `/api/agents/:id` | `{ soul?, model?, skills? }` | `Agent` |
| POST `/api/skills/:id/install` | | `Skill` |
| PATCH `/api/guardrails/:id` | `{ on }` | `Guardrail` |
| POST `/api/projects/:id/automations` | `{ name, trigger, preset, intent }` | `Automation` |
| PATCH `/api/automations/:id` | `{ on?, name?, trigger?, preset?, intent? }` | `Automation` |
| DELETE `/api/automations/:id` | | `{ ok: true }` |
| PATCH `/api/autopilot/:id` | `{ on }` | `Autopilot` |
| POST `/api/projects/:id/decisions` | `{ text }` | `Decision` |
| POST `/api/evals/run` | `{ only?: string[] }` | `EvalState` (progress arrives as `evals` messages) |
| POST `/api/chat` | `{ text, projectId?, taskId? }` | `ChatMessage` (the reply arrives as an `upsert` on `chat`) |
| POST `/api/login` | `{ password }` | sets the session cookie |
| GET `/ws` | | WebSocket of `ServerMessage` |
| GET `/shots/*` | | QA screenshots |

## Engine rules

- One running task per project, first in first out by `position`. A global cap limits concurrent runner
  processes (`BYTERY_CONCURRENCY`, default 2).
- A task owns one branch (`bytery/<task-id>`), one worktree and one pull request for its whole life.
- A round runs the preset's stages in order. Any of these sends the task back to the Builder with the
  findings and starts the next round: a failed gate, a Security fail, a Tester fail, a Reviewer bug, a QA
  criterion not met. Budgets (`project.budgets`) stop it: the task goes to Blocked with one question.
- Gates are shell commands from the project. No model.
- Security: `scanDiff` (deterministic) first. A hit fails the stage without a model call. Then the model.
- Every model reply must satisfy its contract (`parseReply`). One retry with the parse error, then the
  stage fails.
- Questions: an agent's `question` card goes to the Chief of staff first. If it answers, the stage reruns
  with the answer. Otherwise the question goes to the Inbox and the task waits. `needs_human` from
  Security skips the Chief and can only be cleared from the Inbox.
- Risk: Low ships on its own (under `low-risk` autonomy); Medium and High stop in Review for approval.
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

Local mode (`BYTERY_HOST=127.0.0.1`, the default) has no login. Server mode (`BYTERY_PASSWORD` set) needs
the password once; the server sets a signed, http-only cookie.
