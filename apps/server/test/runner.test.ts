import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CONTRACTS, parseReply } from '@bytery/core';
import type { AgentId, ContractId } from '@bytery/core';
import { createFakeRunner, section } from '../src/fake.ts';
import { childEnv, createClaudeRunner, findSkillDirs, hookPath, readGuardLog, rootError, stageSkills } from '../src/runner.ts';
import type { RunItem } from '../src/runner.ts';

const tmp = mkdtempSync(path.join(tmpdir(), 'bytery-runner-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const dir = (name: string) => { const d = path.join(tmp, name); mkdirSync(d, { recursive: true }); return d; };
const file = (p: string, text: string) => { mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, text); };

describe('fake runner', () => {
  const fake = createFakeRunner();
  const prompt = (intent: string, extra = '') => `# Task T-1: x\nRound: 1\n\n## Intent\n${intent}\n\n## Acceptance criteria\n- one\n- two${extra}\n\n## Your job\nDo it.`;
  const run = (role: AgentId, intent: string, extra = '', events: RunItem[] = []) =>
    fake.run({ role, cwd: dir(`wt-${role}`), prompt: prompt(intent, extra), system: '', model: 'haiku', maxTurns: 5, runDir: dir(`run-${role}-${Math.random()}`), onEvent: e => events.push(e) });

  it('gives every model role a reply that satisfies its contract', async () => {
    for (const role of Object.keys(CONTRACTS) as ContractId[]) {
      const r = await run(role, 'A plain change');
      expect([role, r.ok, parseReply(role, r.text).ok]).toEqual([role, true, true]);
    }
    expect((await run('gates', 'x')).ok).toBe(false);
  });
  it('plans one task with three criteria and builds by writing a real file', async () => {
    const plan = parseReply('planner', (await run('planner', 'Add a page')).text);
    expect(plan.ok && plan.value.tasks).toMatchObject([{ title: 'Add a page', criteria: [expect.any(String), expect.any(String), expect.any(String)] }]);
    const events: RunItem[] = [];
    const r = await run('builder', 'Add a page', '', events);
    expect(r.turns).toBe(3);
    expect(readFileSync(path.join(tmp, 'wt-builder', 'bytery-fake.md'), 'utf8')).toContain('# Add a page');
    expect(existsSync(path.join(tmp, 'wt-builder', '.git'))).toBe(false);
    expect(events.map(e => e.kind)).toEqual(['init', 'text', 'tool', 'text']);
  });
  it('switches scripts on words in the intent', async () => {
    expect(parseReply('builder', (await run('builder', 'please ask')).text)).toMatchObject({ value: { status: 'question', question: { options: ['The simple one', 'The flexible one'] } } });
    expect(parseReply('builder', (await run('builder', 'please ask', '\n\n## Answer to your question\nThe simple one')).text)).toMatchObject({ value: { status: 'done' } });
    expect(parseReply('security', (await run('security', 'a risky thing')).text)).toMatchObject({ value: { verdict: 'needs_human' } });
    expect(parseReply('chief', (await run('chief', 'ask the human')).text)).toMatchObject({ value: { escalate: true, answer: null } });
    expect(parseReply('qa', (await run('qa', 'x')).text)).toMatchObject({ value: { criteria: [{ text: 'one', met: true }, { text: 'two', met: true }] } });
    await run('builder', 'a flaky thing');
    expect(existsSync(path.join(tmp, 'wt-builder', '.bytery-flaky'))).toBe(true);
    // "asking" is not "ask": only whole words count.
    expect(parseReply('builder', (await run('builder', 'stop asking')).text)).toMatchObject({ value: { status: 'done' } });
  });
  it('runs a forbidden call through the real guardrail check and writes the guard log', async () => {
    const runDir = dir('run-forbidden');
    const r = await fake.run({ role: 'builder', cwd: dir('wt-f'), prompt: prompt('the forbidden push'), system: '', model: 'haiku', maxTurns: 5, runDir });
    expect(r.guards).toMatchObject([{ guardrail: 'branches', tool: 'Bash' }]);
    expect(readGuardLog(path.join(runDir, 'guard.jsonl'))).toEqual(r.guards);
    const off = await fake.run({ role: 'builder', cwd: dir('wt-f'), prompt: prompt('the forbidden push'), system: '', model: 'haiku', maxTurns: 5, runDir, env: { BYTERY_DISABLED: 'branches' } });
    expect(off.guards).toEqual([]);
  });
  it('stops when aborted', async () => {
    const slow = createFakeRunner({ delayMs: 5000 });
    const ac = new AbortController();
    const p = slow.run({ role: 'builder', cwd: dir('wt-a'), prompt: prompt('x'), system: '', model: 'haiku', maxTurns: 5, runDir: dir('run-a'), signal: ac.signal });
    ac.abort();
    expect(await p).toMatchObject({ ok: false, error: 'aborted' });
    expect(existsSync(path.join(tmp, 'wt-a', 'bytery-fake.md'))).toBe(false);
  });
  it('reads prompt sections', () => {
    const p = 'intro\n\n## Intent\nline one\nline two\n\n## Preset\nquick-fix\n\n## Your job\nGo.';
    expect([section(p, 'Intent'), section(p, 'Preset'), section(p, 'Missing')]).toEqual(['line one\nline two', 'quick-fix', '']);
  });
});

describe('per-agent skills', () => {
  it('finds SKILL.md folders, shallowest first, one per name', () => {
    const root = dir('skill-repo');
    file(path.join(root, 'skills', 'craft', 'SKILL.md'), 'a');
    file(path.join(root, 'dist', 'other-tool', 'skills', 'craft', 'SKILL.md'), 'copy');
    file(path.join(root, 'skills', 'review', 'SKILL.md'), 'b');
    file(path.join(root, 'node_modules', 'x', 'SKILL.md'), 'no');
    expect(findSkillDirs(root, 'impeccable')).toEqual([{ name: 'craft', dir: path.join(root, 'skills', 'craft') }, { name: 'review', dir: path.join(root, 'skills', 'review') }]);
    const flat = dir('flat-skill');
    file(path.join(flat, 'SKILL.md'), 'x');
    expect(findSkillDirs(flat, 'ponytail')).toEqual([{ name: 'ponytail', dir: flat }]);
  });
  it('stages only the assigned skills into a per-run plugin and MCP config', () => {
    const runDir = dir('run-skills');
    const mcp = dir('mcp-skill');
    file(path.join(mcp, 'mcp.json'), JSON.stringify({ mcpServers: { 'playwright-mcp': { command: 'npx', args: ['-y', '@playwright/mcp@1.0.0'] } } }));
    const r = stageSkills(runDir, [{ id: 'impeccable', kind: 'Skill', dir: path.join(tmp, 'skill-repo') }, { id: 'playwright-mcp', kind: 'MCP', dir: mcp }, { id: 'gone', kind: 'Skill', dir: path.join(tmp, 'nope') }]);
    expect(r.pluginDir).toBe(path.join(runDir, 'plugin'));
    expect(JSON.parse(readFileSync(path.join(runDir, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).name).toBe('bytery');
    expect(realpathSync(path.join(runDir, 'plugin', 'skills', 'craft'))).toBe(realpathSync(path.join(tmp, 'skill-repo', 'skills', 'craft')));
    expect(JSON.parse(readFileSync(r.mcpFile!, 'utf8'))).toEqual({ mcpServers: { 'playwright-mcp': { command: 'npx', args: ['-y', '@playwright/mcp@1.0.0'] } } });
    expect(stageSkills(dir('run-none'), [])).toEqual({ pluginDir: null, mcpFile: null });
  });
});

describe('claude runner', () => {
  // A stand-in for the claude binary: prints its arguments and environment as a stream-json session.
  const stub = path.join(tmp, 'claude-stub.mjs');
  writeFileSync(stub, `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
const a = process.argv.slice(2);
const out = o => console.log(JSON.stringify(o));
out({ type: 'system', subtype: 'init', plugins: [], skills: [], mcp_servers: [], slash_commands: [], model: 'stub' });
out({ type: 'rate_limit_event' });
console.log('not json at all');
out({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'Looking.' }, { type: 'tool_use', name: 'Bash', input: { command: 'git push' } }] } });
appendFileSync(process.env.BYTERY_GUARD_LOG, JSON.stringify({ ts: 1, guardrail: 'branches', reason: 'Agents never push.', tool: 'Bash' }) + '\\n');
out({ type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: 'blocked' }] }] } });
if (a[1] === 'hang') await new Promise(r => setTimeout(r, 20000));
if (a[1] === 'crash') { console.error('boom'); process.exit(3); }
out({ type: 'result', subtype: a[1] === 'max' ? 'error_max_turns' : 'success', is_error: a[1] === 'max', num_turns: 2, result: JSON.stringify({ args: a, env: { wt: process.env.BYTERY_WORKTREE, allow: process.env.BYTERY_ALLOW_PROTECTED, disabled: process.env.BYTERY_DISABLED, pw: process.env.BYTERY_PASSWORD ?? null, tok: process.env.BYTERY_CLAUDE_TOKEN ?? null, oauth: process.env.CLAUDE_CODE_OAUTH_TOKEN ?? null, cfg: process.env.CLAUDE_CONFIG_DIR ?? null, mem: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY } }) });
`, { mode: 0o755 });
  const runner = createClaudeRunner({ dataDir: dir('data'), bin: stub });
  const base = (name: string) => ({ role: 'builder' as const, cwd: dir('wt-c'), system: 'SOUL', model: 'haiku' as const, maxTurns: 7, runDir: dir(name) });

  it('builds the verified command line, isolates the config and parses the stream', async () => {
    process.env.BYTERY_PASSWORD = 'server-secret';
    const events: RunItem[] = [];
    const runDir = path.join(tmp, 'run-c1');
    const r = await runner.run({ ...base('run-c1'), prompt: 'do it', env: { BYTERY_ALLOW_PROTECTED: '1', BYTERY_DISABLED: 'deny' }, onEvent: e => events.push(e) });
    delete process.env.BYTERY_PASSWORD;
    expect(r).toMatchObject({ ok: true, turns: 2, guards: [{ guardrail: 'branches' }] });
    const { args, env } = JSON.parse(r.text);
    expect(args).toEqual(['-p', 'do it', '--output-format', 'stream-json', '--verbose', '--dangerously-skip-permissions', '--model', 'haiku', '--max-turns', '7',
      '--settings', path.join(runDir, 'settings.json'), '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', '--append-system-prompt', 'SOUL', '--disable-slash-commands']);
    expect(env).toEqual({ wt: path.join(tmp, 'wt-c'), allow: '1', disabled: 'deny', pw: null, tok: null, oauth: null, cfg: null, mem: '1' });
    const settings = JSON.parse(readFileSync(path.join(runDir, 'settings.json'), 'utf8'));
    expect(settings.hooks.PreToolUse).toEqual([{ matcher: '*', hooks: [{ type: 'command', command: `"${process.execPath}" "${hookPath()}"` }] }]);
    expect(Object.values(settings.enabledPlugins)).toEqual([false, false, false]);
    expect(hookPath()).toMatch(/packages\/core\/src\/hook\.ts$/);
    expect(events).toEqual([
      { kind: 'init', text: expect.stringContaining('"plugins":[]') }, { kind: 'text', text: 'Looking.' },
      { kind: 'tool', tool: 'Bash', text: 'git push' }, { kind: 'tool_result', text: 'blocked' },
    ]);
    expect(readFileSync(path.join(runDir, 'transcript.jsonl'), 'utf8').split('\n').filter(Boolean)).toHaveLength(6);
  });
  it('passes skills, MCP servers and the read-only tool ban only when asked', async () => {
    const r = await runner.run({ ...base('run-c2'), prompt: 'do it', readOnly: true, skills: [{ id: 'impeccable', kind: 'Skill', dir: path.join(tmp, 'skill-repo') }, { id: 'playwright-mcp', kind: 'MCP', dir: path.join(tmp, 'mcp-skill') }] });
    const { args } = JSON.parse(r.text);
    expect(args.slice(-6)).toEqual(['--plugin-dir', path.join(tmp, 'run-c2', 'plugin'), '--mcp-config', path.join(tmp, 'run-c2', 'mcp.json'), '--disallowed-tools', 'Write,Edit,MultiEdit,NotebookEdit']);
    expect(args).not.toContain('--disable-slash-commands');
  });
  it('uses its own config folder when a setup-token is given', async () => {
    process.env.BYTERY_CLAUDE_TOKEN = 'tok-123';
    const r = await runner.run({ ...base('run-c3'), prompt: 'do it' });
    delete process.env.BYTERY_CLAUDE_TOKEN;
    expect(JSON.parse(r.text).env).toMatchObject({ oauth: 'tok-123', tok: null, cfg: path.join(tmp, 'data', 'claude') });
  });
  it('reports max turns, a crash and an abort as failures', async () => {
    expect(await runner.run({ ...base('run-c4'), prompt: 'max' })).toMatchObject({ ok: false, error: 'error_max_turns', turns: 2 });
    expect(await runner.run({ ...base('run-c5'), prompt: 'crash' })).toMatchObject({ ok: false, error: 'boom', turns: 1 });
    const ac = new AbortController();
    const p = runner.run({ ...base('run-c6'), prompt: 'hang', signal: ac.signal, onEvent: e => { if (e.kind === 'tool_result') ac.abort(); } });
    expect(await p).toMatchObject({ ok: false, error: 'aborted' });
    expect(await createClaudeRunner({ dataDir: tmp, bin: '/no/such/claude' }).run({ ...base('run-c7'), prompt: 'x' })).toMatchObject({ ok: false, error: expect.stringContaining('Could not start Claude Code') });
  });
});

describe('process safety', () => {
  it('refuses to run as root unless it is allowed', () => {
    expect(rootError(0, undefined)).toMatch(/does not run as root/);
    expect(rootError(0, '0')).toMatch(/BYTERY_ALLOW_ROOT=1/);
    expect(rootError(0, '1')).toBeNull();
    expect(rootError(1000, undefined)).toBeNull();
    // Windows has no uid.
    expect(rootError(undefined, undefined)).toBeNull();
  });

  it('gives a child the environment without the host tokens', () => {
    Object.assign(process.env, { BYTERY_PASSWORD: 'p', GH_TOKEN: 'g', AWS_SECRET_ACCESS_KEY: 'a', VERCEL_TOKEN: 'v', BYTERY_KEEP: 'k' });
    try {
      const env = childEnv({ EXTRA: '1' });
      expect([env.BYTERY_PASSWORD, env.GH_TOKEN, env.AWS_SECRET_ACCESS_KEY, env.VERCEL_TOKEN]).toEqual([undefined, undefined, undefined, undefined]);
      expect([env.BYTERY_KEEP, env.EXTRA, env.PATH]).toEqual(['k', '1', process.env.PATH]);
    } finally { for (const k of ['BYTERY_PASSWORD', 'GH_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'VERCEL_TOKEN', 'BYTERY_KEEP']) delete process.env[k]; }
  });

  // A stand-in for claude that starts a long-lived child of its own, like a dev server left running by a tool call.
  const stub = path.join(tmp, 'claude-tree.mjs');
  writeFileSync(stub, `#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const child = spawn('sleep', ['60'], { stdio: 'ignore' });
writeFileSync(process.env.PID_FILE, String(child.pid));
console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Started.' }] } }));
process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);
`, { mode: 0o755 });
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const gone = async (pid: number) => { for (let i = 0; i < 400 && alive(pid); i++) await new Promise(r => setTimeout(r, 25)); return !alive(pid); };
  const opts = (name: string) => ({ role: 'builder' as const, cwd: dir('wt-t'), system: '', model: 'haiku' as const, maxTurns: 3, prompt: 'x', runDir: dir(name) });

  it('ends the whole process tree on a stop, also when claude ignores the first signal', async () => {
    const pidFile = path.join(tmp, 'tree.pid');
    const ac = new AbortController();
    const p = createClaudeRunner({ dataDir: dir('data-t'), bin: stub }).run({ ...opts('run-t1'), env: { PID_FILE: pidFile }, signal: ac.signal, onEvent: e => { if (e.kind === 'text') ac.abort(); } });
    expect(await p).toMatchObject({ ok: false, error: 'aborted' });
    expect(await gone(Number(readFileSync(pidFile, 'utf8')))).toBe(true);
  }, 20_000);

  it('stops a run that has gone silent', async () => {
    const pidFile = path.join(tmp, 'silent.pid');
    const r = await createClaudeRunner({ dataDir: dir('data-t'), bin: stub, idleMs: 300 }).run({ ...opts('run-t2'), env: { PID_FILE: pidFile } });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('was silent') });
    expect(await gone(Number(readFileSync(pidFile, 'utf8')))).toBe(true);
  }, 20_000);
});
