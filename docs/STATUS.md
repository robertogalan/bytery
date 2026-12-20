# Status

Version 0.1. This page says what has been run for real, what is only tested with stand-ins, and what is
not built. It is meant to be read before you trust Bytery with a repository you care about.

## Run for real, on a Claude subscription

- A quick fix from intent to Done: the Builder fixed a planted off-by-one, the gate passed, the change was merged. 9 turns. See [SMOKE.md](SMOKE.md).
- A feature through the whole line (Planner, Builder, Gates, Security, Tester, Reviewer, Shipper, QA, Scribe) on a small repository: 16 turns, 7 acceptance criteria met with evidence, a guide and findings written, merged.
- The guardrail hook on a live Claude Code session with permissions skipped: it refused `/usr/bin/git push`, `bash -c "git push"`, reading `~/.ssh`, and a write outside the worktree, and let ordinary commands through.
- Config isolation: the session start line of a real Builder run lists 0 plugins, 0 skills, 0 MCP servers and 0 slash commands from the personal Claude Code setup. See [RUNNER.md](RUNNER.md).
- The Chief of staff chat, and two model evals (a bug with a hidden test, a vague intent).
- Installing skills and MCP servers from GitHub (ponytail, impeccable, Playwright, Context7) and handing them to one agent only.

## Tested, but only with stand-ins

These have automated tests that use a scripted runner or a fake command runner. They have not been run against the real service.

- Loop-backs after a failed gate, questions answered by the Chief of staff or escalated to the Inbox, "needs you" from Security, budgets, stop and resume, steering. All covered by engine tests and browser tests on the scripted runner; on a real model only the happy path has been run.
- GitHub: opening and updating pull requests, merging, reading checks, creating a repository, review comments, issues. Tested against a fake `gh`. Only `gh auth status` was run for real.
- Deploys: the Linux server provider runs real shell commands in tests in its local mode; a real SSH connection has not been made. Health check, rollback and reverting the merge are tested with a fake deployer.
- Vercel and AWS: written against the published API and CLI references and tested with fakes. Never run against a live account. The app marks them "Not yet tested against a live account".
- Automations and autopilot (failing checks, merge conflicts, review comments): tested with a fake clock and a fake GitHub.
- Server mode: login, cookie, rate limit, origin and host checks are tested through the HTTP layer. It has not been deployed to a server yet.

## Known limits

- A project that points at a local folder with a checked-out branch: git refuses the final push into it, so the merged result stays in Bytery's clone (`BYTERY_DATA/repos/<project>`). Use a remote URL, or pull from the clone.
- The hook reads commands; it cannot see inside a script an agent writes and then runs. [GUARDRAILS.md](GUARDRAILS.md) lists what it cannot stop and which other layer covers it.
- Filing an intent waits for a free runner slot when two runs are going.
- Vercel: environment variables are not set on the Vercel project, and staging deploys as a preview.
- GitHub Actions deploys read the newest workflow run on the branch, which can be an older run for a moment after a push.
- The "Key exchanges" level shows the agent's own prose. There is no separate summarizer.
- Recordings for the demo are rebuilt from stored events, so their timing is approximate.

## Not built yet

- Netlify, Cloudflare Pages, Fly.io, Render and Railway providers (shown as "Planned").
- The public demo on GitHub Pages (the static demo build exists: `npm run build:demo -w @bytery/web`).
- Browser notifications, a service worker, resizable panels.
- A custom preset editor, custom roles in the UI, changing an agent's avatar from the UI.
- Containers for isolation. Version 0.1 uses plain git worktrees.
- Engines other than Claude Code.

## Numbers

- 229 unit, API and engine tests; 22 browser tests; 16 eval cases (11 deterministic, 5 that need a model).
- With 200 tasks and 100,000 events: the state snapshot takes about 1 ms, appending an event 0.04 ms.
- Web app: 100 kB of JavaScript gzipped on first load, 11 kB of CSS.
