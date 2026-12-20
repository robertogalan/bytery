# Status

Version 0.1. This page says what has been run for real, what is only tested with stand-ins, and what is
not built. It is meant to be read before you trust Bytery with a repository you care about.

## Run for real, on a Claude subscription

- A quick fix from intent to Done: the Builder fixed a planted off-by-one, the gate passed, the change was merged. 9 turns. See [SMOKE.md](SMOKE.md).
- A feature through the whole line (Planner, Builder, Gates, Security, Tester, Reviewer, Shipper, QA, Scribe) on a small repository: 16 turns, 7 acceptance criteria met with evidence, a guide and findings written, merged.
- The guardrail hook on a live Claude Code session with permissions skipped: it refused `/usr/bin/git push`, `bash -c "git push"`, reading `~/.ssh`, and a write outside the worktree, and let ordinary commands through.
- Config isolation: the session start line of a real Builder run lists 0 plugins, 0 skills, 0 MCP servers and 0 slash commands from the personal Claude Code setup. See [RUNNER.md](RUNNER.md).
- A whole project (a notes app) from one written description to a live site: the Planner split it into tasks, each ran the full line, pull requests were opened and squash-merged on GitHub, and the Shipper deployed to Vercel with the machine's Vercel sign-in. A failed production build went back to the Builder, was fixed and redeployed. Merge conflicts between tasks were resolved by the Builder in new rounds.
- Questions from the crew, loop-backs after a failed deploy and a failed merge, and the round limit, on that same project.
- The Chief of staff chat, and two model evals (a bug with a hidden test, a vague intent).
- Installing skills and MCP servers from GitHub (ponytail, impeccable, Playwright, Context7) and handing them to one agent only.

## Tested, but only with stand-ins

These have automated tests that use a scripted runner or a fake command runner. They have not been run against the real service.

- Loop-backs after a failed check, "needs you" from Security, stop and resume, steering, snooze. Covered by engine tests and browser tests on the scripted runner.
- GitHub: creating a repository, opening and updating pull requests and squash-merging them have run for real. Reading checks, review comments and issues are tested against a fake `gh` only.
- Deploys: the Linux server provider runs real shell commands in tests in its local mode; a real SSH connection has not been made. Health check, rollback and reverting the merge are tested with a fake deployer.
- Vercel with a stored access token (the API path) and AWS: written against the published references and tested with fakes. The Vercel sign-in path is the one that has run for real. AWS is marked "Not yet tested against a live account" in the app.
- Automations and autopilot (failing checks, merge conflicts, review comments): tested with a fake clock and a fake GitHub.
- Server mode: login, cookie, rate limit, origin and host checks are tested through the HTTP layer. It has not been deployed to a server yet.

## Known limits

- A project that points at a local folder with a checked-out branch: git refuses the final push into it, so the merged result stays in Bytery's clone (`BYTERY_DATA/repos/<project>`). Use a remote URL, or pull from the clone.
- The hook reads commands; it cannot see inside a script an agent writes and then runs. [GUARDRAILS.md](GUARDRAILS.md) lists what it cannot stop and which other layer covers it.
- Filing an intent waits for a free runner slot when two runs are going.
- Vercel: environment variables are not set on the Vercel project, and staging deploys as a preview.
- Deploy providers and the QA browser check fit web apps. A project in another kind of stack stops at the merged pull request.
- Not tested on Windows. The checks run through `sh` and the guardrail hook reads commands as a POSIX shell would.
- GitHub Actions deploys read the newest workflow run on the branch, which can be an older run for a moment after a push.
- The "Key exchanges" level shows the agent's own prose. There is no separate summarizer.
- Recordings for the demo are rebuilt from stored events, so their timing is approximate.

## Not built yet

- Netlify, Cloudflare Pages, Fly.io, Render and Railway providers (shown as "Planned").
- Browser notifications, a service worker, resizable panels.
- A custom preset editor, custom roles in the UI, changing an agent's avatar from the UI.
- Containers for isolation. Version 0.1 uses plain git worktrees.
- Engines other than Claude Code.

## Numbers

- 245 unit, API and engine tests; 23 browser tests; 16 eval cases (11 deterministic, 5 that need a model).
- With 200 tasks and 100,000 events: the state snapshot takes about 1 ms, appending an event 0.04 ms.
- Web app: 100 kB of JavaScript gzipped on first load, 11 kB of CSS.
