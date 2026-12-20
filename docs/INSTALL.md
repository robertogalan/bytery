# Installing Bytery

Bytery is for one person. You run it on your own laptop or your own server, with your own Claude Code
subscription. There are no accounts and nothing is hosted for you.

## What you need

- Node.js 24 or newer (`node -v`)
- git
- Claude Code, logged in with a Claude subscription: `npm i -g @anthropic-ai/claude-code`, then `claude` once and sign in. Check with `claude auth status`.
- Optional: the GitHub CLI (`gh auth login`) so Bytery can open pull requests and create repositories.

## Run it on your laptop

```bash
git clone https://github.com/robertogalan/bytery-app.git bytery
cd bytery
npm install
npm run build      # builds the web app once
npm start          # http://127.0.0.1:4400
```

Open http://127.0.0.1:4400, create a project, point it at a repository and write what you want built.

Local mode listens on 127.0.0.1 only and has no login.

To try the interface without Claude, start it with the scripted runner:

```bash
BYTERY_RUNNER=fake npm start
```

## Run it on a server

Bytery behaves the same on a server as on a laptop. Three differences: set a password, keep it behind
HTTPS, and give it a Claude login.

1. Install Node, git, Claude Code and (optionally) `gh` on the server, as a normal user. Do not run Bytery as root: agents run with permission prompts off, and an unprivileged user is one of the guardrails.
2. Give that user a Claude login. Either run `claude` on the server and sign in, or on your own machine run `claude setup-token` and put the token in `BYTERY_CLAUDE_TOKEN`.
3. Clone, install and build as above.
4. Start it with a password:

```bash
BYTERY_PASSWORD='a long passphrase' npm start
```

5. Put a reverse proxy with HTTPS in front of port 4400. With Caddy:

```
bytery.example.com {
    reverse_proxy 127.0.0.1:4400
}
```

6. Keep it running with systemd. `/etc/systemd/system/bytery.service`:

```ini
[Unit]
Description=Bytery
After=network.target

[Service]
User=bytery
WorkingDirectory=/home/bytery/bytery
Environment=BYTERY_PASSWORD=change-me
ExecStart=/usr/bin/node apps/server/src/index.ts
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now bytery
```

## Settings

All settings are environment variables.

| Variable | Default | What it does |
|---|---|---|
| `BYTERY_PORT` | `4400` | Port to listen on |
| `BYTERY_HOST` | `127.0.0.1` | Address to bind. Keep the default behind a reverse proxy |
| `BYTERY_DATA` | `~/.bytery` | Database, encryption key, repository clones, worktrees, run logs, skills |
| `BYTERY_PASSWORD` | unset | Turns on the login. Required on a server |
| `BYTERY_RUNNER` | `claude` | `fake` runs scripted agents with no model |
| `BYTERY_CONCURRENCY` | `2` | Claude Code processes allowed at once: task runs, the Planner, chat and evals together |
| `BYTERY_ALLOW_ROOT` | unset | `1` lets Bytery start as root. Without it Bytery refuses, because agents run commands with its rights |
| `BYTERY_CLAUDE_TOKEN` | unset | A token from `claude setup-token`, for hosts where you cannot sign in interactively |

## Updating

```bash
git pull
npm install
npm run build
sudo systemctl restart bytery   # or stop and run npm start again
```

Your data lives in `BYTERY_DATA`, outside the repository, so updates do not touch it.

## Backing up

Copy the `BYTERY_DATA` folder. `bytery.db` holds projects, tasks and the event log. `key` decrypts the
stored deploy credentials: without it they cannot be read, so back it up with the database and keep it
private.

## Development

```bash
npm run dev          # server with reload + Vite, open http://localhost:5173
npm test             # unit, API and engine tests (no model needed)
npm run typecheck
npm run e2e          # browser tests against the scripted runner
npm run evals        # the eval suite; model cases need Claude
npm run build:demo -w @bytery/web   # the static demo that replays a recording
```
