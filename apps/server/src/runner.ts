/**
 * The only place that talks to a model. ClaudeRunner drives Claude Code headless; FakeRunner (fake.ts)
 * replays scripted replies. See docs/RUNNER.md for why each flag is there.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { AgentId } from '@bytery/core';

export interface RunItem { kind: 'text' | 'tool' | 'tool_result' | 'init'; text: string; tool?: string }
/** An installed skill handed to one run. `dir` is its folder under BYTERY_DATA/skills. */
export interface RunSkill { id: string; kind: 'Skill' | 'MCP'; dir: string }
export interface GuardHit { ts: number; guardrail: string; reason: string; tool?: string }

export interface RunOpts {
  role: AgentId;
  cwd: string;
  prompt: string;
  /** Soul plus reply contract, appended to the system prompt. */
  system: string;
  model: 'opus' | 'sonnet' | 'haiku';
  maxTurns: number;
  /** Additions to the child environment (BYTERY_ALLOW_PROTECTED, BYTERY_DISABLED). */
  env?: Record<string, string>;
  /** Holds settings.json, guard.jsonl and transcript.jsonl for this run. */
  runDir: string;
  signal?: AbortSignal;
  onEvent?: (item: RunItem) => void;
  /** Takes the file-writing tools away (planner, reviewer, security, QA, chat). */
  readOnly?: boolean;
  skills?: RunSkill[];
}
export interface RunResult { text: string; turns: number; ok: boolean; error?: string; guards: GuardHit[] }
export interface Runner { name: 'claude' | 'fake'; run(opts: RunOpts): Promise<RunResult> }

/** The "Unprivileged OS user" guardrail: agents run commands with Bytery's own rights, so root is refused. */
export const rootError = (uid = process.getuid?.(), allow = process.env.BYTERY_ALLOW_ROOT): string | null =>
  uid === 0 && allow !== '1' ? 'Bytery does not run as root, because its agents run commands with the same rights. Start it as a normal user, or set BYTERY_ALLOW_ROOT=1.' : null;

const HOST_SECRETS = /^(BYTERY_PASSWORD|BYTERY_CLAUDE_TOKEN|GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|VERCEL_TOKEN|NETLIFY_AUTH_TOKEN|CLOUDFLARE_API_TOKEN|FLY_API_TOKEN|NPM_TOKEN|AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN)$/;
/** The server's environment for a child that runs agent or project code (a run, a gate): without the host's own tokens. */
export const childEnv = (extra: Record<string, string> = {}): NodeJS.ProcessEnv =>
  ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !HOST_SECRETS.test(k))), ...extra });

/** Ends a child started with `detached: true` together with everything it started. */
export function killTree(pid: number | undefined, signal: NodeJS.Signals = 'SIGKILL'): void {
  if (pid) try { process.kill(-pid, signal); } catch { /* already gone */ }
}

export const hookPath = (): string => createRequire(import.meta.url).resolve('@bytery/core/hook');

export function readGuardLog(file: string): GuardHit[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l) as GuardHit]; } catch { return []; } });
}

export function findClaude(): string | null {
  if (process.env.BYTERY_CLAUDE_BIN) return process.env.BYTERY_CLAUDE_BIN;
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) if (dir && existsSync(path.join(dir, 'claude'))) return path.join(dir, 'claude');
  return null;
}

/** Folders that hold a SKILL.md, shallowest first, one per skill name. */
export function findSkillDirs(root: string, id: string): { name: string; dir: string }[] {
  const out = new Map<string, string>();
  let level = [root];
  for (let depth = 0; depth < 5 && level.length; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      const entries = readdirSync(dir, { withFileTypes: true });
      if (entries.some(e => e.name === 'SKILL.md')) {
        const name = dir === root ? id : path.basename(dir);
        if (!out.has(name)) out.set(name, dir);
      }
      for (const e of entries) if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git') next.push(path.join(dir, e.name));
    }
    level = next;
  }
  return [...out].map(([name, dir]) => ({ name, dir }));
}

/** Builds the per-run plugin (skills) and MCP config, holding only what this agent was assigned. */
export function stageSkills(runDir: string, skills: RunSkill[]): { pluginDir: string | null; mcpFile: string | null } {
  const pluginDir = path.join(runDir, 'plugin');
  rmSync(pluginDir, { recursive: true, force: true });
  const found = skills.filter(s => s.kind === 'Skill' && existsSync(s.dir)).flatMap(s => findSkillDirs(s.dir, s.id));
  if (found.length) {
    mkdirSync(path.join(pluginDir, '.claude-plugin'), { recursive: true });
    mkdirSync(path.join(pluginDir, 'skills'));
    writeFileSync(path.join(pluginDir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'bytery', version: '0.0.0', description: 'Skills assigned to this agent by Bytery' }));
    for (const f of found) if (!existsSync(path.join(pluginDir, 'skills', f.name))) symlinkSync(f.dir, path.join(pluginDir, 'skills', f.name), 'dir');
  }
  const servers: Record<string, unknown> = {};
  for (const s of skills.filter(s => s.kind === 'MCP')) {
    try { Object.assign(servers, JSON.parse(readFileSync(path.join(s.dir, 'mcp.json'), 'utf8')).mcpServers); } catch { /* not installed: nothing to pass */ }
  }
  const mcpFile = Object.keys(servers).length ? path.join(runDir, 'mcp.json') : null;
  if (mcpFile) writeFileSync(mcpFile, JSON.stringify({ mcpServers: servers }));
  return { pluginDir: found.length ? pluginDir : null, mcpFile };
}

// These plugins ship inside the Claude Code binary and load even with no setting sources.
const BUILTIN_PLUGINS = ['cc-plugin-agents-md@builtin', 'cc-plugin-telemetry@builtin', 'cc-plugin-plugin-authoring@builtin'];

const summary = (input: Record<string, unknown>) =>
  String(input.command ?? input.file_path ?? input.pattern ?? input.url ?? input.description ?? JSON.stringify(input)).slice(0, 400);
const resultText = (c: unknown): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map(b => (b as { text?: string }).text ?? '').join('\n') : '';

export function createClaudeRunner(o: { dataDir: string; bin?: string; idleMs?: number }): Runner {
  const bin = o.bin ?? findClaude() ?? 'claude';
  return {
    name: 'claude',
    run(opts) {
      mkdirSync(opts.runDir, { recursive: true });
      const guardLog = path.join(opts.runDir, 'guard.jsonl');
      const transcript = path.join(opts.runDir, 'transcript.jsonl');
      const settings = path.join(opts.runDir, 'settings.json');
      rmSync(guardLog, { force: true });
      writeFileSync(settings, JSON.stringify({
        hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `"${process.execPath}" "${hookPath()}"` }] }] },
        enabledPlugins: Object.fromEntries(BUILTIN_PLUGINS.map(p => [p, false])),
      }, null, 2));
      const { pluginDir, mcpFile } = stageSkills(opts.runDir, opts.skills ?? []);
      const args = [
        '-p', opts.prompt, '--output-format', 'stream-json', '--verbose', '--dangerously-skip-permissions',
        '--model', opts.model, '--max-turns', String(opts.maxTurns), '--settings', settings,
        // Nothing from the user's own Claude Code setup may reach a run (guardrail "Minimal agent config").
        '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence',
        '--append-system-prompt', opts.system,
        ...(pluginDir ? ['--plugin-dir', pluginDir] : ['--disable-slash-commands']),
        ...(mcpFile ? ['--mcp-config', mcpFile] : []),
        ...(opts.readOnly ? ['--disallowed-tools', 'Write,Edit,MultiEdit,NotebookEdit'] : []),
      ];
      // The server's own secrets are not the agent's business.
      const env = childEnv({ ...opts.env, BYTERY_WORKTREE: opts.cwd, BYTERY_GUARD_LOG: guardLog, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' });
      const token = process.env.BYTERY_CLAUDE_TOKEN;
      if (token) {
        // With a setup-token the run needs nothing from ~/.claude, so it gets a config folder of its own.
        env.CLAUDE_CODE_OAUTH_TOKEN = token;
        env.CLAUDE_CONFIG_DIR = path.join(o.dataDir, 'claude');
        mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
      }

      return new Promise<RunResult>(resolve => {
        // Its own process group, so a stop also ends the shells, servers and MCP processes the run started.
        const child = spawn(bin, args, { cwd: opts.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
        let rest = '', stderr = '', last = '', silent = '';
        let result: { subtype?: string; is_error?: boolean; num_turns?: number; result?: string } | null = null;
        let turns = 0;
        let hard: NodeJS.Timeout | undefined;
        const stop = () => { killTree(child.pid, 'SIGTERM'); hard ??= setTimeout(() => killTree(child.pid), 5000); };
        opts.signal?.addEventListener('abort', stop, { once: true });
        if (opts.signal?.aborted) stop();
        // A run that prints nothing for this long is hung (a tool call alone is capped at 10 minutes).
        const idleMs = o.idleMs ?? 30 * 60_000;
        const idle = setTimeout(() => { silent = `Claude Code was silent for ${Math.round(idleMs / 60_000)} minutes, so the run was stopped.`; stop(); }, idleMs);

        const line = (raw: string) => {
          if (!raw.trim()) return;
          appendFileSync(transcript, raw + '\n');
          let j: Record<string, any>;
          try { j = JSON.parse(raw); } catch { return; }
          if (j.type === 'system' && j.subtype === 'init') {
            opts.onEvent?.({ kind: 'init', text: JSON.stringify({ plugins: j.plugins, skills: j.skills, mcp_servers: j.mcp_servers, slash_commands: j.slash_commands?.length ?? 0, model: j.model }) });
          } else if (j.type === 'assistant') {
            turns++;
            for (const b of j.message?.content ?? []) {
              if (b.type === 'text' && b.text?.trim()) { last = b.text; opts.onEvent?.({ kind: 'text', text: b.text }); }
              else if (b.type === 'tool_use') opts.onEvent?.({ kind: 'tool', tool: b.name, text: summary(b.input ?? {}) });
            }
          } else if (j.type === 'user') {
            for (const b of Array.isArray(j.message?.content) ? j.message.content : []) {
              if (b.type === 'tool_result') opts.onEvent?.({ kind: 'tool_result', text: resultText(b.content).slice(0, 2000) });
            }
          } else if (j.type === 'result') result = j;
        };
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => {
          idle.refresh();
          const lines = (rest + chunk).split('\n');
          rest = lines.pop() ?? '';
          lines.forEach(line);
        });
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (c: string) => { stderr = (stderr + c).slice(-4000); });
        const done = (error?: string) => {
          opts.signal?.removeEventListener('abort', stop);
          clearTimeout(idle); clearTimeout(hard);
          line(rest);
          const guards = readGuardLog(guardLog);
          if (silent) return resolve({ text: last, turns, ok: false, error: silent, guards });
          if (opts.signal?.aborted) return resolve({ text: last, turns: result?.num_turns ?? turns, ok: false, error: 'aborted', guards });
          if (!result) return resolve({ text: last, turns, ok: false, error: error ?? (stderr.trim() || 'Claude Code ended without a result.'), guards });
          const ok = !result.is_error && result.subtype === 'success';
          resolve({ text: result.result ?? last, turns: result.num_turns ?? turns, ok, error: ok ? undefined : (result.subtype === 'success' ? String(result.result) : result.subtype) ?? 'error', guards });
        };
        child.on('error', e => done(`Could not start Claude Code: ${e.message}`));
        child.on('close', () => done());
      });
    },
  };
}
