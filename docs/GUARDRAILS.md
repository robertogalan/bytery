# Guardrails

Agents run with permissions skipped, so nothing asks before a tool call. Safety is a stack of layers
enforced in code. This file says what each layer stops, what it cannot stop, and which other layer covers
the gap. The checks are in `packages/core/src/guardrails.ts`; every bypass listed as closed has a test in
`packages/core/test/core.test.ts`.

## The layers

| Layer | Where | What it does |
|---|---|---|
| Hook | `packages/core/src/hook.ts`, run by Claude Code before every tool call | Blocks a single tool call from its name and input. Exit code 2, the reason goes back to the model |
| Runner | `apps/server/src/runner.ts`, `engine.ts` | What a run is given (environment, config, tools), budgets, the diff scan before a push, the disabled push address |
| Model | Security stage | Reviews the diff. Its "needs you" can only be cleared in the Inbox |
| Recovery | `engine.ts` | Worktree snapshots, deploy rollback, revert of the merge after a failed health check |
| Operating system | how you install it | Bytery refuses to start as root. The user it runs as decides what an agent can reach at all |

## What the hook checks

The hook reads a shell command the way a shell would: quotes, `;`, `&&`, `|`, redirects, heredocs,
`$(...)`, `sh -c "..."`, `eval`, and prefixes such as `env`, `command`, `nohup`, `xargs` or `VAR=1`. It
follows `cd` from one command to the next, starts from the shell's current folder, and resolves
symlinks before it compares paths.

| Guardrail | Blocked | Still allowed |
|---|---|---|
| Worktree confinement | The file tools outside the worktree. Shell writes outside it: `>`, `>>`, `tee`, `cp`, `mv`, `rm`, `ln`, `sed -i`, `touch`, `mkdir`, `chmod`, `chown`, `dd of=`, `curl -o`, `wget -O`. A symlink inside the worktree that points outside it | Shell writes to the temp folder, `/dev/null` and the standard streams, and QA screenshots in `BYTERY_DATA/shots` |
| Command deny list | `rm -r` of anything that is not strictly inside the worktree or the temp folder (also `"$HOME"`, `--`, after a `cd`, the worktree itself, its `.git`, targets fed by `xargs`), `find ... -delete` outside it, `sudo`, `su`, disk and power commands, `chmod 777`, fork bombs, destructive git history commands, a shell that reads its script from a pipe or from `curl` | `rm -rf node_modules`, `find . -delete`, `curl ... \| jq` |
| Protected paths | Edits and shell writes to `.env` files, `.git/`, CI workflows, lockfiles and deploy config, unless the preset allows it | `.env.example` |
| Protected branches | `git push` in any spelling the hook can read (`git -c x=y push`, `/usr/bin/git push`, `command git push`, `bash -c "git push"`, inside `$(...)`, in a `python -c` or `node -e` one-liner), changes to git remotes and credentials, `gh pr merge`, `gh repo delete` | A commit message or a grep that only mentions "push" |
| Secret files | Any tool call that names `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.netrc`, `~/.npmrc`, `~/.git-credentials`, `~/.docker/config.json`, `~/.kube`, `~/.config/gh`, `~/.config/gcloud`, the Claude credentials, or Bytery's own `key`, `secrets.json` and `bytery.db`. Also through `~`, `$HOME`, a `cd`, or a symlink. `gh auth token` | Everything else under the home folder |

The hook fails closed: no worktree, unreadable input or a crash inside the check all block the call.

## What the hook cannot stop

A hook sees one tool call as text. It does not run the command, so anything decided at run time is
invisible to it. These are known and accepted, because another layer covers each one.

| Not stopped by the hook | Why | Covered by |
|---|---|---|
| A push hidden in a file the agent writes and then runs (`sh deploy.sh`, `npm run release`, a git hook) | The hook checks the command line, not the files it runs | Runner: `origin`'s push address is `DISABLED` in every clone, so `git push` and `git push origin` fail. Only the ship path pushes, by naming the real address itself. Runner: the host's `GH_TOKEN`, `GITHUB_TOKEN` and cloud tokens are removed from the agent's environment |
| A script that pushes to a full URL with credentials the OS user has (an SSH agent, a credential helper) | Those credentials belong to the user Bytery runs as, and Bytery needs them to ship | Operating system: run Bytery as its own user, with a deploy key or token that can only reach the repos you gave it. Remote: branch protection on `main`. Runner: the secret scan runs on every diff before the ship path pushes |
| Values the shell fills in later: `rm -rf "$DIR"`, `cd "$X" && ...`, `git $CMD` | The hook does not know what a variable will hold. Only `$HOME` and `~` are expanded | Operating system: the unprivileged user. Recovery: worktree snapshots every few minutes |
| Writes made by a program instead of the shell: `node build.js`, `python setup.py`, `npm install`, `tar -x`, `git checkout` | The hook cannot see inside a program | Operating system: file permissions of the unprivileged user. Runner: whatever a read-only stage leaves behind is thrown away |
| Reads made by a program: `python -c` with a path it builds at run time, a symlink created by a program | Same | Operating system: keep keys the agent must never read outside that user's home. Runner: deploy credentials are stored encrypted and never enter a run's environment or prompt |
| Sending data out: `curl -d @file https://...`, DNS, a pushed commit | Network use is normal work | Runner: nothing secret is placed where the agent can read it. Model: the Security review. Operating system: a firewall, if you need one |
| The agent's own login token | Claude Code needs it in its environment to run at all | It is the subscription token of this install, with no deploy rights |
| Work inside the temp folder | Shells and build tools need scratch space, so the hook allows it | Nothing there is trusted or shipped |

Rule: when a model review or an incident finds a new way around a check, it gets a deterministic rule
here and a test.

## Counting what worked

Every guardrail has `fired` and `acted`. `fired` counts triggers. `acted` counts triggers that sent a
task back to the Builder and were followed by a round in which the same stage passed: the block led to a
fix. A blocked tool call fires but is not counted as acted on, because nothing was sent back. Review
criteria count the same way: `hits` when a review finding names the criterion, `fixed` when the next
review of the task no longer does. Low numbers mark rules to retire.
