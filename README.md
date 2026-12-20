<p align="center"><img src="brand/logo.svg" width="324" alt="Bytery"></p>

# Bytery

A visual home for Claude Code. You describe what you want built; a crew of agents plans it, builds it in
its own git worktree, runs your checks, reviews it, ships it and verifies it, while you watch the pipeline
run as a live graph.

Bytery is for one person. It runs on your laptop or your own server, on your own Claude subscription.

![The run screen: the pipeline as a live graph](docs/img/run.png)

![The board](docs/img/board.png)

## What it does

- **Intent in, pull request out.** Create a project, point it at a repository, write the change in plain words. The Planner turns it into tasks with acceptance criteria.
- **A staged pipeline.** Planner, Builder, Gates, Security, Tester, Reviewer, Shipper, QA. A failure at any stage goes back to the Builder with the findings and starts a new round on the same branch and pull request.
- **A crew you can see.** Every agent is a home computer from the 80s or 90s with a name, an editable `soul.md` and a reply contract fixed in code. The Commodore 64 is the Chief of staff; the Macintosh builds.
- **Guardrails enforced in code.** Agents run with permission prompts off. A hook checks every tool call before it runs: writes stay inside the worktree, destructive commands and pushes are refused, secrets and deploy config are protected. Every trigger is counted and shown.
- **Evals.** A suite of planted bugs, vulnerabilities and forbidden commands, scored by deterministic checks. Run it before a change to the crew goes live.
- **Quiet by default.** You see headlines. Key exchanges and the full transcript are one click away.
- **Deploys.** Vercel, a Linux server over SSH, GitHub Actions or AWS, with a health check and automatic rollback. Deploy credentials never reach an agent.
- **14 presets.** Feature, Bugfix, Quick fix, New project, Explore a repo, Install a repo, Write docs, Refactor, Add tests, Dependency upgrade, Security audit, Review a PR, Performance, Spike.

## Quick start

You need Node.js 24 or newer, git, and [Claude Code](https://claude.com/claude-code) logged in with a subscription.

```bash
curl -fsSL https://bytery.com/install.sh | sh
cd bytery && npm start
```

Or step by step:

```bash
git clone https://github.com/robertogalan/bytery-app.git bytery
cd bytery
npm install
npm run build
npm start
```

Open http://127.0.0.1:4400.

No Claude login at hand? `BYTERY_RUNNER=fake npm start` runs the whole interface with scripted agents.

Running it on a server, settings, updating and backups: [docs/INSTALL.md](docs/INSTALL.md).

## The crew

| Role | Name | Machine | Job |
|---|---|---|---|
| Planner | PC | IBM PC 5150 | Turns intent into tasks with acceptance criteria and a risk rating |
| Builder | Mac | Macintosh 128K | Implements the task in its worktree |
| Gates | ST | Atari 520ST | Runs your lint, typecheck, test and build commands. No model |
| Security | Spectrum | ZX Spectrum 48K | Deterministic diff patterns first, then a model review |
| Tester | MSX | Talent MSX DPC-200 | Runs the tests and writes the missing ones |
| Reviewer | CPC | Amstrad CPC 6128 | Reviews against the intent and past decisions, writes the guide |
| Shipper | Courier | US Robotics Courier modem | Opens the pull request, deploys, watches health, reverts |
| QA | Amiga | Amiga 500 | Checks every criterion with evidence |
| Chief of staff | C64 | Commodore 64 | Answers the crew first so fewer questions reach you |
| Explorer | Model 100 | TRS-80 Model 100 | Maps unfamiliar repositories, traces bugs |
| Scribe | Amstrad | Amstrad CPC 464 | Keeps the decisions log |
| Designer | Tandy | Tandy Color Computer 2 | Helps on interface work |
| Dispatcher | C128 | Commodore 128 | Runs the automations |

## How it is built

```
packages/core     Shared types, the crew, presets, reply contracts, guardrail checks, the hook
packages/evals    The eval suite
apps/server       Fastify, SQLite, WebSocket, the pipeline engine, the Claude Code runner, deploy providers
apps/web          React and Vite. Also builds as a static demo that replays a recording
```

TypeScript throughout. The server runs its `.ts` files directly on Node, with no build step. The whole
thing has six runtime dependencies: Fastify, two Fastify plugins, Zod, React and React DOM.

Claude Code does the work. Bytery never runs its own agent loop: it starts `claude -p` in the task's
worktree with a minimal, explicit configuration, a guardrail hook and the agent's soul and contract, and
reads the event stream.

More: [architecture](docs/ARCHITECTURE.md), [the runner](docs/RUNNER.md), [guardrails](docs/GUARDRAILS.md),
[deploy providers](docs/DEPLOY.md), [the product spec](spec.md).

## Guardrails

Permissions are skipped, so these are the safety layer. Each one is listed in the app with how often it fired.

| Guardrail | Layer | Blocks |
|---|---|---|
| Worktree confinement | Hook | Writes outside the task worktree |
| Command deny list | Hook | Recursive deletes, force pushes, sudo, piping downloads into a shell |
| Protected paths | Hook | `.env` files, CI config, lockfiles, deploy config |
| Protected branches | Hook | Any push by an agent. Only the ship path pushes |
| Secret files | Hook | Reading SSH keys, cloud credentials and the Bytery key file |
| Secret scan | Runner | Keys and tokens in a diff before push |
| Diff patterns | Runner | Shell injection, eval, unsafe deserialization, unescaped output, destructive SQL |
| Deploy credentials isolation | Runner | Deploy tokens reaching an agent |
| Turn budget, round limit | Runner | Runaway tasks (200 turns and 3 rounds by default) |
| Unfinished work detection | Runner | A builder that stops while waiting being marked done |
| Minimal agent config | Runner | Your personal Claude Code plugins, skills and MCP servers leaking into a run |
| Unprivileged OS user | Runner | Bytery running as root |
| Security review | Model | Risky diffs. "Needs you" is cleared only from the Inbox |
| Deploy auto-revert | Recovery | A deploy that fails its health check staying live |

A hook that matches commands cannot stop everything. [docs/GUARDRAILS.md](docs/GUARDRAILS.md) says what
it cannot stop and which other layer covers it.

## Tests

```bash
npm test             # unit, API and engine tests on a scripted runner. No model needed
npm run typecheck
npm run e2e          # browser tests against the real server
npm run evals        # the eval suite. Model cases need Claude
```

## Status

Version 0.1. It works end to end on a real Claude subscription for small tasks. Read
[docs/STATUS.md](docs/STATUS.md) for what has been run for real, what is only tested with fakes and what
is planned.

## License

MIT
