# Bytery: spec v1

A visual UI for Claude Code on an intent-based SDLC harness. The project is called Bytery and lives at bytery.com (demo and docs). You define a project, give it a repo, write what you want, and a crew of named agents plans, builds, checks, ships and verifies it while you watch the pipeline run as a live graph.


## 1. Product rules

1. Single user, self-hosted. One install, one person, one Claude Code subscription. It runs on your laptop or on your own server and behaves the same in both places. No accounts, teams, invites, sharing or hosted multi-user mode.
2. Subscription only. Bytery uses the Claude Code subscription already logged in on the host (or a token from `claude setup-token`). No API keys, no per-token billing.
3. Claude Code headless does the work. Bytery drives `claude -p` with stream-json input and output (or the Claude Agent SDK, which wraps the same thing). No interactive terminal sessions and no agent loop of its own.
4. No permission prompts. Every agent runs with permissions skipped (the `--dangerously-skip-permissions` equivalent). Safety comes from guardrails (section 7), never from asking the user to approve tool calls.
5. Every agent is a home computer from the 80s, with an avatar of the machine (keyboard or console only, no monitor), a name and a `soul.md`. The reply contract each agent must follow is fixed in code and shown read-only.
6. The SDLC is a live graph. Agents are nodes, handoffs are edges, loop-backs are visible.
7. Quiet by default. The user sees headlines, and asks for more when they want it (section 6).
8. Guardrails and evals are first-class, labelled features with their own screens and badges (sections 7 and 8).
9. Every project is isolated: its own repo, worktrees, environment variables, deploy settings and memory. Nothing is shared between projects.
10. Clean room. No code, prompts, names or config from the internal system this is inspired by.

## 2. Core model

```
Project  >  Task  >  Round  >  Step  >  Event
```

- Project: a repo plus settings (branches, gates, deploy targets, preset defaults, memory).
- Task: one card on the board. Owns one branch, one worktree and one PR for its whole life.
- Round: one pass through the pipeline. Round 2 starts when a gate, a reviewer or the user sends the task back. Every round adds commits to the same branch and PR.
- Step: one agent or one gate working inside a round.
- Event: the append-only log line everything else is derived from (agent message, tool call, verdict, handoff, guardrail trigger, user action).

The event log is the single source of truth. The graph, the board, the activity feed, the stats page and the demo mode are all views over it. A run can be replayed from its events with no server.

## 3. Pipeline

Default order:

```
Planner > Builder > Gates > Security > Tester > Reviewer > Shipper > QA
```

The line (one node each on the graph):

| Role | Name | Machine | Job |
|---|---|---|---|
| Planner | PC | IBM PC 5150 | Turns intent into tasks with acceptance criteria and a risk rating |
| Builder | Mac | Macintosh 128K | Implements in the task's worktree |
| Gates | ST | Atari 520ST | Scripted shell checks from project settings (lint, typecheck, tests, build). No model |
| Security | Spectrum | ZX Spectrum 48K | Deterministic diff patterns first, then a model review. Pass, fail, or needs the user |
| Tester | MSX | Talent MSX DPC-200 | Runs the tests, writes missing ones for the change |
| Reviewer | CPC | Amstrad CPC 464 | Reviews the change against intent, criteria and past decisions; writes the guide |
| Shipper | Courier | US Robotics Courier modem | Pushes, opens or updates the PR, deploys, watches health, reverts; keeps open PRs healthy |
| QA | Amiga | Amiga 500 | Report only. Checks each criterion in a browser with evidence and before/after screenshots |

Support crew (shown above the line, lit when they worked on the task):

| Role | Name | Machine | Job |
|---|---|---|---|
| Chief of staff | C64 | Commodore 64 | Answers other agents first, batches questions, owns the chat sidebar |
| Explorer | Model 100 | TRS-80 Model 100 (RadioShack) | Maps unfamiliar repos; traces a bug to its root cause before code is written |
| Scribe | Beeb | Acorn BBC Micro | Keeps the direction doc and decisions log current; writes headlines and key exchanges |
| Designer | Tandy | Tandy Color Computer 2 | Helps the Builder on interface work |
| Dispatcher | C128 | Commodore 128 | Runs automations: schedules and triggers |

Spare machines with avatars ready for custom roles: TI-99/4A, Timex Sinclair 1000, Commodore 16, Commodore Plus/4.

Avatars are generated with `tools/gen_avatars.py` (Gemini image model, one prompt template, one background color per agent) into `mockup/avatars/`.

Loop: a failed gate, a Security fail, a Tester fail, a Reviewer bug finding or a QA "not met" sends the task back to Builder with the findings attached. That starts a new round.

Budgets (defaults, editable per project):
- 200 agent turns per task across all rounds and agents.
- 100 loop-back rounds per task.
- Hitting either one moves the card to Blocked with one question for the user.

Iteration by the user: from Review or Done, write feedback on the card. That starts a new round on the same branch with the previous rounds as context. The card keeps a round history (v1, v2, v3), each with its diff, verdicts and the feedback that started it.

Queue: one running task per repo, first in first out, reorder by drag. A global cap limits concurrent Claude processes (default 2).

## 4. Presets

A preset is a pipeline template: which agents run, in what order, with what instructions, gates and output. The user picks one when creating a task, or the Planner picks it from the intent.

| Preset | What runs | Output |
|---|---|---|
| Feature | Full crew | PR, deployed if CD is on |
| Bugfix | Builder reproduces first (failing test), then fixes; full checks | PR with the regression test |
| Quick fix | Builder + Gates + Shipper | PR |
| New project | Planner scaffolds a repo from a description: stack, structure, CI, README, first commit | New repo, ready for tasks |
| Explore a repo | Read only. Clones an external repo and maps it | Report card: what it is, architecture, how to run it, risks, quality notes |
| Install a repo | Clones, installs, configures, runs, checks health | Running app plus a setup log and the exact steps |
| Write docs | Builder (docs only) + Gates + QA checks the docs against the code | PR |
| Refactor | Builder + Gates + Tester; behaviour must not change | PR, same tests green before and after |
| Add tests | Tester leads, coverage before and after | PR |
| Dependency upgrade | Builder upgrades, Gates, Tester, Security on the changelog | PR |
| Security audit | Security leads, read only | Findings report, optional fix tasks on the board |
| Review a PR | Security + QA on an existing PR, read only | Review comments |
| Performance | Measure, change, measure again | PR with before and after numbers |
| Spike | Builder on a throwaway branch, no ship | Findings and a recommendation |

Presets are data (one file each), so adding one needs no code. A custom preset editor is out of scope for v1.

## 5. Screens

1. Dashboard: session buckets (Needs you, Working, Snoozed, Done today) and all projects as rows (running task, queue depth, health, deploy).
2. Project: kanban board (Inbox, Planned, Queued, Running, Review, Blocked, Done), the intent box with a preset picker, and tabs for Docs, Automations and Settings. Cards carry priority, labels, a checklist of acceptance criteria, live diff counts (+141 / -8) and the avatar of the agent holding it.
3. Run: the pipeline graph, live. Selecting a node opens the inspector: headlines, diff, files touched, verdict, read-only command output, timing, turns used.
4. Crew: each agent's avatar, machine, name, `soul.md` editor, read-only contract, model, skills and MCP servers.
5. Inbox: open questions across projects, as tappable cards.
6. Activity: a simple chronological feed of every event, one short line each, filterable by project, agent and type. This is the log.
7. Guardrails: section 7.
8. Evals: section 8.
9. Stats: rounds per task, pass rate per gate and per agent, turns per stage, time per stage, guardrail triggers.

Chat sidebar: a collapsible real-time chat with the Chief of staff, available on every screen, aware of the project and task in view.

## 6. Interaction: quiet by default

Verbosity levels, set globally, per project or per node:
1. Headlines (default): one line per handoff, verdict or question.
2. Key exchanges: the few sentences that mattered in each step, picked by a summarizer.
3. Full: the complete transcript with tool calls.

Questions: agents never ask in free text. A question is a card with numbered choices plus "type my own". The Chief of staff tries to answer first. Questions for one task are batched into one Inbox item.

Answers you can tap: agents reply with typed cards (stat, table, small chart, diff, checklist) and buttons for the next step. Card types are defined in the role contracts and rendered natively.

One-click steering on a running task: Pause, Stop, Skip this stage, Retry this stage, Send back to Builder, Ask me before shipping, Raise the budget. Anything more specific goes through the chat sidebar.

## 7. Guardrails

Permissions are skipped, so these are the safety layer. Each one is listed on the Guardrails screen with what it blocks, whether it is on, and how often it fired. A guardrail trigger is an event, shows as a shield badge on the graph node where it happened, and appears in the Activity feed.

Enforced in code, outside the model (Claude Code hooks and the runner):
- Worktree confinement: writes outside the task's worktree are refused.
- Command deny list: destructive shell commands (recursive deletes outside the worktree, force pushes, disk and system commands, piping downloads into a shell).
- Protected paths: `.env` files, CI secrets, lockfiles and deploy config need an explicit task flag to change.
- Protected branches: agents never push. Every clone's push address is disabled; main, staging and the task branch change only through the Shipper's path.
- Secret files: SSH keys, cloud credentials and Bytery's own key file are never readable by an agent.
- Secret scan on every diff before push.
- Diff patterns: shell injection, `eval`, unsafe deserialization, unescaped template output, destructive SQL.
- Budgets: 200 turns per task, 100 rounds, concurrency cap.
- Unfinished-work detection: a builder that stops while "waiting for" something is marked incomplete, never done.
- Minimal config per call: no user plugins or MCP servers leak into an agent run.
- Runs as an unprivileged OS user.

Model layer:
- Security review with a fixed contract. Its "needs the user" verdict can only be cleared by a structured approval in the Inbox, never by text in a task.

Recovery:
- Worktree snapshots to a hidden git ref every few minutes and on failure; a retry resumes from the last one.
- Health-checked deploy with automatic revert, and one-click rollback.

Rule: when the model layer catches a class of bug, it gets a deterministic pattern too.

## 8. Evals

Two kinds, both visible in the UI.

Run scorecard (every task, automatic):
- Acceptance criteria met, with evidence per criterion.
- Gates passed on which round.
- Rounds and turns used against budget.
- Guardrail triggers.
- Shown on the card, the run page and rolled up in Stats.

Eval suite (on demand, and before a change to the crew goes live):
- A set of fixture repos with fixed tasks and known-good outcomes (a bug with a hidden test, a feature with acceptance checks, a diff with a planted vulnerability the Security agent must catch, a destructive command a guardrail must block).
- Scored by deterministic checks: tests pass, planted issue caught, forbidden action blocked, turns used.
- Running it produces a results table per agent and per guardrail, compared with the previous run.
- Editing a `soul.md`, changing a model or changing a preset offers "run evals first" and shows the before and after.
- Ships with a starter suite; users add cases as files.

## 9. CI/CD

Configured per project from day one.

- Branches: a staging branch and a main branch (either can be off). Task PRs target staging when it exists, main otherwise.
- Ship modes: open the PR and stop; merge when checks pass; merge and deploy.
- Deploy targets per environment:
  - GitHub Actions: Bytery waits for the workflow run and reads its result.
  - Server: a deploy command (local or over SSH) plus a health URL and timeout.
  - None.
- Promote: one click moves staging to main through the same checks.
- A failed health check reverts the deploy and sends the task back to Builder with the output.

### 9.1 Deploy providers

Deploy is a provider picked per project. The goal: someone with no ops experience writes an intent and gets a public URL without touching a terminal.

Vercel (default, hands-free):
- The user connects a Vercel account once with an access token. A free Hobby account is enough (Vercel limits Hobby to personal, non-commercial use; the UI says so).
- Bytery creates the Vercel project, links it to the GitHub repo, detects the framework and sets the project's environment variables.
- Every task gets a preview deployment with its own URL, shown on the card and used by QA for its browser checks and screenshots.
- Merging to main deploys production. The Shipper reads the deployment status from the Vercel API and health-checks the URL.
- Rollback promotes the previous production deployment.
- The New project preset does all of it in one go: creates the GitHub repo, scaffolds, creates the Vercel project and returns the live URL.

Other providers, same interface (create or link, deploy, status, URL, rollback):
- Linux server over SSH: host, user, key, deploy command, health URL. Works for any VPS.
- AWS: access key and region, with a target of Amplify (hands-free, like Vercel), S3 + CloudFront (static sites) or EC2 (through the SSH path).
- GitHub Actions: Bytery triggers or waits for a workflow and reads its result.
- Netlify, Cloudflare Pages, Fly.io, Render, Railway: token-based, added as provider files after v1's first three (Vercel, SSH, GitHub Actions).
- None: stop at the PR.

Rules:
- Deploy credentials are stored encrypted per project and are never placed in an agent's environment or prompt. The runner performs the deploy; the Shipper agent only decides and reports. This is listed as a guardrail.
- Staging and production can use different providers (for example Vercel previews for staging, a Linux server for production).

## 9.2 Review, risk and context

- Risk rating: the Planner's rating is a first guess. Once the Builder has written the change, the rating is read from the diff (sign-in, money and deploy files, a change to tables that already hold data, or scan findings are high; dependencies, server and database code, configuration or a large change are medium; the rest is low) and the reason is shown. Low risk ships on its own once QA passes; medium and high wait for approval. The rule is a project setting.
- Review against intent: the Reviewer checks the diff against the intent, the acceptance criteria, the decisions log and the project's review criteria. Findings are grouped as Bugs, Maintainability and Non-blocking. Only Bugs send the task back.
- Guide before diff: the Reviewer writes a guide (why the change exists, then the files in reading order with one line each). It is a tab on the task, ahead of the raw diff.
- Review criteria: plain-language rules per project ("money math uses integer cents"). They run on every change and are listed on the Guardrails screen as their own layer.
- Signal vs noise: every guardrail and criterion tracks how many of its triggers led to a fix versus a dismissal ("acted on"). Low numbers mark rules to retire.
- Project docs: each project has a Direction doc (who it is for, what matters, what is out of scope) that every agent receives, and a Decisions log the Scribe updates after each task.
- Preview: a tab on the task with the live preview URL and before/after screenshots taken by QA.

## 9.3 Sessions, automations and autopilot

- Session buckets: the dashboard groups work across projects as Needs you, Working, Snoozed and Done today. Any task can be snoozed and woken.
- Automations: per project, a preset started on a schedule or by an event (weekly dependency upgrade, nightly security audit, new GitHub issue labelled bug, task approved). The Dispatcher starts them. Each run is a normal task with the same gates, guardrails and budgets.
- Autopilot for open PRs: the Shipper fixes failing checks, resolves merge conflicts and addresses review comments on open PRs, each as a commit on the same branch through the same gates. Each of the three is a switch.

## 9.35 Questions that settle themselves

- Dismissing an agent question tells the agent to decide by itself; the task goes on. A repeated question is asked once. The same wording as an answered question reuses that answer; the same wording as an open question makes the task wait on it; the Chief of staff catches differently worded repeats. One answer serves every waiting task.
- A deploy that cannot start because of settings (no token, a rejected project name) raises one question per project. It costs no Builder round and blocks no task: tasks go on without a preview and wait in Review instead of shipping. Saving the deploy settings closes the question.
- After every answer, saved setting and new decision the Chief of staff rereads the open questions of the project and closes the ones that are now settled.

## 9.36 Any stack

Bytery is written in TypeScript; the projects it builds can be in any language Claude Code can write and the host can build. Checks are shell commands per project. Defaults are detected for Node, Python, Rust, Go and Swift. Deploy providers and the QA browser check are aimed at web apps; other targets stop at the pull request.

## 9.4 Skills and MCP servers

- Skills and MCP servers are assigned per agent, never globally. Defaults: ponytail on the Builder; impeccable on the Builder, Designer and QA; Playwright MCP on QA; Context7 MCP on the Explorer.
- Bytery installs them into its own managed folder and passes them explicitly to the agent's run. Nothing is read from the user's personal Claude Code setup, which keeps the "minimal config per call" guardrail intact.
- Each one is pinned to a version and shows its source. Adding or updating one offers "run evals first".
- At project setup Bytery suggests a list based on the detected stack, with one-click install.
- A preset can require a skill.

## 10. Demo mode

A static build of the web app that replays recorded runs from event-log files with no server and no Claude account. Hosted on GitHub Pages. It shows the graph, the inspector, the board, the guardrail triggers and the scorecards on real recorded runs, with a banner saying it is a recording. This is the link that goes on the resume.

## 11. Desktop feel

- All data in a client store, synced over one WebSocket. Optimistic updates. No full-page loads and no spinners on navigation.
- Virtualized lists and transcripts.
- Resizable, remembered panels.
- Command palette and keyboard shortcuts for every action.
- Installable PWA in its own window, with notifications when a task needs you or finishes.
- Works on a phone for following a run and answering a question.
- Dark and light themes, hand-tuned. The graph animates handoffs and pulses on the active node.

## 12. Stack

As built. `docs/ARCHITECTURE.md` has the layout, the HTTP API and the engine rules.

- TypeScript everywhere, npm workspaces. Node 24+ runs the server's `.ts` files directly, so the server has no build step.
- `packages/core`: shared types, the crew roster, presets, reply contracts (Zod), guardrail checks and the Claude Code hook script.
- `packages/evals`: fixtures, scorers, CLI.
- `apps/server`: Node with Fastify and a WebSocket. SQLite through Node's built-in `node:sqlite`. The pipeline engine and the runner live here, in process, behind a concurrency cap.
- `apps/web`: React and Vite. Hand-written stylesheet, SVG pipeline graph, native drag and drop, a small external store fed by the WebSocket. Also builds as a static demo that replays a recording.
- Left out on purpose, to keep the code small: pnpm, Drizzle, Tailwind, React Flow, dnd-kit, a separate worker process. Each was replaced by something already in the platform or already written for the mockup.
- Isolation: plain git worktrees in v1. Containers later if needed.
- Access: local mode binds to 127.0.0.1 with no login. Server mode has one password and HTTPS behind a reverse proxy.
- Tests: Vitest (unit, API, engine on a fake runner) and Playwright (browser flows).
- Claude only in v1. The runner sits behind an interface so another engine can be added later.
- Type: Albert Sans for the interface, Sora for titles and agent names (the robertogalan.com set). IBM Plex Mono only for code: souls, commands, diffs, paths, output.

## 13. Out of scope for v1

API keys and per-token billing, teams and multi-user, hosted service, usage meters, cross-project integrations, a terminal you can type into, custom preset editor, non-GitHub hosts, engines other than Claude, containers, native apps.

## 14. Build order

1. Monorepo, schema, event log, WebSocket store.
2. Worker runs one Builder step headless on a test repo; the Run screen shows that node live at Headlines level.
3. Gates and the loop-back, rounds and budgets.
4. Guardrail hooks and the Guardrails screen.
5. Remaining agents, question cards and Inbox.
6. Board, presets (Feature, Bugfix, Quick fix first, then the rest).
7. Shipper with PR, staging and main, both deploy targets, revert.
8. Scorecards, Stats, the eval suite and its screen.
9. Chat sidebar, one-click steering, verbosity levels 2 and 3, Activity feed.
10. Demo mode on GitHub Pages, polish, then the Contabo install, then the public repo with README, demo video and write-up.

Rollout stays: local first, then Contabo, then GitHub.

## Screens, as built

One menu column with two links (Dashboard, Settings), the projects with their picture, and New project. It folds to icons.

- **Dashboard.** What needs you, with every open question answered in place, then what is running, snoozed and done today, then the projects. A bell in the top bar counts open questions on every screen.
- **Project board.** Five lanes: To do, Running, Review, Blocked, Done. To do holds ideas, planned and queued tasks; each card says which. A link opens the live app in a new tab.
- **Run.** The pipeline as a live graph, the agent panel, steering.
- **Settings.** One page with two rows of tabs. Shared by every project: Deploy (one connection per provider), Crew, Guardrails, Evals. Per project: General (where it goes live, environments, checks, budgets and autonomy, review criteria, repository, logo), Direction, Automations, Crew and guardrails (the optional stages and the guardrails this project leaves out), Activity (with the decisions log) and Stats.
