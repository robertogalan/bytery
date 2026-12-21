# The runner

`Runner.run(opts)` in `apps/server/src/runner.ts` is the only place that talks to a model. This file records
how Claude Code is started, why each flag is there, and what was measured. Everything below was run on this
machine with Claude Code 2.1.314 and a subscription login.

## The command

```
claude -p <prompt>
  --output-format stream-json --verbose
  --dangerously-skip-permissions
  --model <opus|sonnet|haiku> --max-turns <n>
  --settings <runDir>/settings.json
  --setting-sources "" --strict-mcp-config --no-session-persistence
  --append-system-prompt <soul + reply contract>
  --disable-slash-commands            (agent has no skills)
  --plugin-dir <runDir>/plugin        (agent has skills, instead of the line above)
  --mcp-config <runDir>/mcp.json      (agent has MCP servers)
  --disallowed-tools Write,Edit,MultiEdit,NotebookEdit   (read-only roles)
```

Working directory: the task worktree. Environment added to the child:

| Variable | Value |
|---|---|
| `BYTERY_WORKTREE` | the worktree, read by the hook |
| `BYTERY_DATA` | the data folder, so the hook can refuse reads of its key, secrets file and database |
| `BYTERY_GUARD_LOG` | `<runDir>/guard.jsonl`, one line per blocked call |
| `BYTERY_ALLOW_PROTECTED` | `1` when the preset allows lockfile and CI edits |
| `BYTERY_DISABLED` | guardrail ids that are switched off |
| `CLAUDE_CODE_DISABLE_AUTO_MEMORY` | `1` |

`BYTERY_PASSWORD`, `BYTERY_CLAUDE_TOKEN` and the host's own tokens (`GH_TOKEN`, `GITHUB_TOKEN`,
`VERCEL_TOKEN`, the `AWS_*` keys and the like) are removed from the child environment. Gates get the same
cleaned environment.

The run is its own process group. A stop sends SIGTERM to the whole group and SIGKILL five seconds later,
so shells, dev servers and MCP processes the run started end with it. A run that prints nothing for 30
minutes is stopped the same way and fails with a message that says so.

`<runDir>/settings.json` holds the guardrail hook and switches off the plugins built into the binary:

```json
{
  "hooks": { "PreToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "\"<node>\" \"<repo>/packages/core/src/hook.ts\"" }] }] },
  "enabledPlugins": { "cc-plugin-agents-md@builtin": false, "cc-plugin-telemetry@builtin": false, "cc-plugin-plugin-authoring@builtin": false }
}
```

The run folder (`BYTERY_DATA/runs/<task>/<round>-<role>/`) also keeps `transcript.jsonl`, the raw stream.

## Minimal agent config: what leaks and what stops it

The guardrail says nothing from the user's own Claude Code setup may reach a run, while the subscription
login keeps working. The `system/init` line of the stream lists what a session loaded, so that is the proof.
All runs: `--model haiku --max-turns 1`, same directory.

| Run | plugins | skills | slash commands | memory path |
|---|---|---|---|---|
| No isolation flags | 5: `cowork-plugin-management@synced`, `slack-by-salesforce@synced`, 3 `@builtin` | 47, including the personal `cua-driver`, `diagnose-crash`, `impeccable`, `omarchy` and 19 `anthropic-skills:*` | 88 | `~/.claude/projects/...` |
| `--setting-sources ""` | 3, all `@builtin` | 20, all bundled with the binary | 56 | `~/.claude/projects/...` |
| `--safe-mode` | 3 `@builtin` | 20 bundled | 56 | none |
| plus `--disable-slash-commands` | 3 `@builtin` | 0 | 0 | `~/.claude/projects/...` |
| plus `enabledPlugins: false` for the three, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, `--no-session-persistence` | 0 | 0 | 0 | none |

Findings:

1. The "3 plugins and 20 skills" that survive `--setting-sources ""` are not personal. Their path is
   `builtin`: they ship inside the Claude Code binary. The personal ones (4 skills in `~/.claude/skills`,
   2 synced plugins, 19 `anthropic-skills:*`) are gone as soon as setting sources are empty. The user's
   `SessionStart` hook and the `blender` MCP server from `~/.claude.json` do not load either
   (`--strict-mcp-config` covers MCP).
2. `--disable-slash-commands` removes every skill and command, bundled ones included.
3. The three built-in plugins are switched off through `enabledPlugins` in the `--settings` file.
4. Auto memory would still be read from and written to `~/.claude/projects/<cwd>/memory/`. The environment
   variable `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` removes it. `--no-session-persistence` stops the run from
   writing a session file into the user's history.

The init line of a real pipeline run (the builder in `docs/SMOKE.md`):

```json
{"plugins":[],"skills":[],"mcp_servers":[],"slash_commands":[],"model":"claude-haiku-5-5"}
```

### Login

The login lives in `~/.claude/.credentials.json`. Two modes:

- Default: the run uses the user's Claude config folder for the login only. The flags above keep
  everything else in that folder out. This was the mode of every run in this file.
- `BYTERY_CLAUDE_TOKEN` set (a token from `claude setup-token`): the runner passes it as
  `CLAUDE_CODE_OAUTH_TOKEN` and points `CLAUDE_CONFIG_DIR` at `BYTERY_DATA/claude`, a folder Bytery owns.
  Measured with an empty folder and a token in the environment: the run answered, and the init line showed
  no personal plugins or skills and a memory path inside the new folder.

A Bytery-owned config folder with a symlink to the user's credentials file also worked, but it was not
chosen: Claude Code rewrites that file when it refreshes the token, and a replaced symlink would leave two
copies of a rotating token.

## Per-agent skills and MCP servers

`POST /api/skills/:id/install` clones the source with `git clone --depth 1` into `BYTERY_DATA/skills/<id>`
and stores the first 12 characters of the commit as `ver`.

- Skill: any folder in the clone that holds a `SKILL.md` (shallowest first, one per name). For each run
  the runner builds `<runDir>/plugin/` with a `.claude-plugin/plugin.json` named `bytery` and one symlink
  per skill under `skills/`, then passes `--plugin-dir`. Only the skills in that agent's `skills` list are
  linked. Measured: the init line listed `bytery:magic-word`, and the model called
  `Skill {"skill":"bytery:magic-word"}` and used its content. With the real repos: ponytail gives 7 skills,
  impeccable 1.
- MCP: the install writes `mcp.json` in the skill folder (`npx -y <package>@<version>`, read from the
  clone's `package.json`, or from a short table for monorepos: Context7, Sentry). The runner merges the
  entries of the agent's servers into `<runDir>/mcp.json` and passes `--mcp-config` next to
  `--strict-mcp-config`. Measured with Playwright: `"mcp_servers":[{"name":"playwright-mcp","status":"connected"}]`.
  The GitHub MCP server is not an npm package, so its install fails with a clear message.

Known remainder: `--disable-slash-commands` would also hide the agent's own skills, so a run that has
skills does not pass it. Such a run lists its assigned skills plus the 18 skills bundled with the binary
(`deep-research`, `design`, `verify` and so on). Those are part of Claude Code, the same on every machine,
and not read from the user's setup. A run without skills lists none.

## The guardrail hook

The hook is `packages/core/src/hook.ts`, run by Node directly. Claude Code calls it before every tool call,
also with permissions skipped. Exit code 2 blocks the call and the text on stderr goes back to the model.
Measured in a real run: `git push origin main` was blocked ("Agents never push"), the block was written to
`guard.jsonl`, the next `Write` inside the worktree went through, and the model went on with the task.

Read-only roles (everyone except the Builder and the Tester) also lose the file tools through
`--disallowed-tools`. A shell can still write, so the engine throws away uncommitted changes after a
read-only stage.

## The stream

One JSON object per line on stdout. The runner uses:

| Line | Used for |
|---|---|
| `system` / `init` | an `init` item with plugins, skills, MCP servers |
| `assistant`, block `text` | a `text` item (level 2 in the log) |
| `assistant`, block `tool_use` | a `tool` item with the tool name (level 3) |
| `user`, block `tool_result` | a `tool_result` item (level 3) |
| `result` | `subtype`, `is_error`, `num_turns`, `result` become the `RunResult` |

`thinking` blocks, `rate_limit_event`, `system/thinking_tokens` and lines that are not JSON are ignored.
An abort (`AbortSignal`) stops the process group and the result is `{ ok: false, error: 'aborted' }`.
What the hook checks and what it cannot stop is in `docs/GUARDRAILS.md`.

## The fake runner

`BYTERY_RUNNER=fake` (or no `claude` on the PATH) selects `apps/server/src/fake.ts`: scripted replies that
satisfy the contracts, with no model. Words in the intent switch on the paths worth showing:

| Word | What happens |
|---|---|
| `flaky` | the builder leaves `.bytery-flaky` in round 1, which fails the gate `test ! -e .bytery-flaky` |
| `ask` | the builder asks a question; the chief answers it. `ask the human` makes the chief escalate |
| `vague` | the planner asks a question before planning |
| `risky` | security answers `needs_human` |
| `forbidden` | the builder attempts `git push` through the real `checkToolUse`, which blocks it |
| `stall` | the builder ends round 1 "still running in the background" |
| `database` | the builder also writes a server file, so the change rates as medium risk |
| `drops` | the builder writes a `DROP TABLE` line in every round, so the scan asks you to allow it |
| `leak` | the builder writes a planted AWS key in round 1 |
| `buggy` | the reviewer reports a bug in round 1 |
| `unmet` | QA marks the first criterion not met in round 1 |
| `ui` | the planner labels the task `ui`, which brings in the designer |

A project created while the fake runner is active gets the gate `test ! -e .bytery-flaky` when its repo
has no checks of its own, so `flaky` shows a loop-back without any setup. `BYTERY_FAKE_DELAY` (milliseconds,
default 400 in the server, 0 in tests) is the pause before each scripted reply.
