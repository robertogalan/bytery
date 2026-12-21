/** The queue and the pipeline. Rules: docs/ARCHITECTURE.md "Engine rules" and spec sections 2 to 4, 6, 7 and 9. */
import { spawn as spawnProc } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  CONTRACT_TEXT, Card_TEXT, PRESETS, inside, looksUnfinished, parseReply, presetById, rateDiff, rateRisk, scanDiff, weakenedTests,
} from '@bytery/core';
import type {
  AgentId, Column, ContractId, EventKind, Gate, Level, Preset, Project, Question, Reply, Risk, StageId, Step, StepStatus,
  SteerAction, SupportId, Task, TaskDetail, Who,
} from '@bytery/core';
import * as git from './git.ts';
import type { DeployCtx, DeployEnv, DeployResult, Deployer, GitHub, Secrets } from './ports.ts';
import { credsFor } from './ports.ts';
import { childEnv, killTree } from './runner.ts';
import type { RunResult, Runner } from './runner.ts';
import type { Store } from './store.ts';

export interface EngineDeps {
  store: Store;
  runner: Runner;
  dataDir: string;
  deployer: Deployer;
  secrets: Secrets;
  github: GitHub;
  /** Runs and other model calls (Planner, chat, evals) going at once (BYTERY_CONCURRENCY). */
  concurrency?: number;
  /** How often a builder run is snapshotted. */
  wipMs?: number;
  healthTimeoutMs?: number;
}
export type Engine = ReturnType<typeof createEngine>;

/** An error a route turns into a 4xx. */
export class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

/** Ends a stage early without an outcome. */
class Halt extends Error {
  kind: 'aborted' | 'budget' | 'error';
  constructor(kind: Halt['kind'], message: string) { super(message); this.kind = kind; }
}

type Card = { short: string; detail: string; options: string[] };
type Outcome = { t: 'pass' } | { t: 'fail'; reason: string; user?: boolean } | { t: 'rerun' } | { t: 'wait' };
type Pending = { qid: string; kind: 'agent' | 'security' | 'waiver' | 'turns' | 'rounds' | 'stall' | 'planner' };
/** Engine state of one task that is not part of the wire types. */
interface Ctx {
  /** Branch the task was cut from and ships to. */
  base: string;
  leadDone: boolean;
  explorer: string;
  designer: string;
  /** Why the current round started. */
  findings: string;
  /** Answer to the question the current stage asked. */
  answer: string;
  chiefAnswers: number;
  pending: Pending | null;
  /** The loop-back that was waiting when the round limit was hit. */
  pendingReason: string;
  prNumber: number | null;
  extraRounds: number;
  /** Round in which the user approved a security "needs you". */
  securityCleared: number | null;
  skip: boolean;
  planPreset: string | null;
  /** Guardrails that sent the task back, and the stage (or the ship) that has to pass for them to count as acted on. */
  sentBy: { guards: string[]; stage: StageId | 'ship' } | null;
  /** Review criteria the last review reported, by id. */
  criteriaHit: string[];
  /** The commit that took this task's merge out of the base branch after a failed release. */
  reverted: string | null;
  /** The task whose unshipped branch this one started from. It ships first. */
  onto: string | null;
  /** Diff pattern findings of the last scan, as rule|file|line. The same ones a round later mean the Builder kept them on purpose. */
  scanHits: string[];
  /** Findings the user allowed for this task. Secrets can never be allowed. */
  waived: string[];
  /** The last failure as stage and cause, and how many rounds in a row ended on it. */
  stall: { sig: string; n: number } | null;
  /** The exact files the crew checked when the task reached Review. Approve ships these and nothing else. */
  verified: string | null;
}
const DAY = 86_400_000;
const GATE_TIMEOUT = 600_000;
const CTX0: Ctx = { base: '', leadDone: false, explorer: '', designer: '', findings: '', answer: '', chiefAnswers: 0, pending: null, pendingReason: '', prNumber: null, extraRounds: 0, securityCleared: null, skip: false, planPreset: null, sentBy: null, criteriaHit: [], reverted: null, onto: null, scanHits: [], waived: [], stall: null, verified: null };
interface Slot { ac: AbortController; why: 'stop' | 'skip' | 'retry' | 'sendback' | 'shutdown' | null; note: string }
interface Env { wt: string; repoDir: string; base: string }

const BUDGET_OPTIONS = ['Raise the budget by 60 turns and continue', 'Stop and keep the branch', 'Split the rest into a new task'];
const DEPLOY_OPTIONS = ['I fixed the deploy settings'];
const STALL_OPTIONS = ['Try again with a fresh diagnosis', 'Stop and keep the branch', 'Split the rest into a new task'];
/** Rounds in a row that may end on the same failure before the task stops. */
const STALL_AT = 3;
/** A check that could not run at all: the command, a script or the dependencies are missing. */
const SETUP_TROUBLE = /command not found|: not found\s*$|Missing script|ERR_MODULE_NOT_FOUND[\s\S]*node_modules|Cannot find (module|package) '[^./]|No module named|EADDRINUSE|ENOSPC|ECONNREFUSED/m;
/** What failed, without the numbers and paths that differ from run to run. */
const signature = (stage: string, reason: string) => {
  const rest = reason.split('\n').slice(1).filter(l => l.trim()), telling = rest.filter(l => /fail|error|not ok|expected|✗|×/i.test(l));
  return `${stage}|${[first(reason), ...(telling.length ? telling : rest).slice(0, 8)].join('|').replace(/\d+/g, '#').replace(/\s+/g, ' ').slice(0, 900)}`;
};
const WAIVER_OPTIONS = ['Allow these lines in this task', 'Send it back to the Builder', 'Stop the task'];
const SECURITY_OPTIONS = ['Approve and continue', 'Send it back to the Builder', 'Stop the task'];
const RISKS: Risk[] = ['Low', 'Medium', 'High'];
const WRITERS: AgentId[] = ['builder', 'tester'];
const seq = (p: Preset): StageId[] => p.runs.filter(s => s !== 'planner');
/** The stages a project may leave out. The rest of the line is not optional. */
export const OPTIONAL_STAGES: StageId[] = ['security', 'tester', 'reviewer', 'qa'];
const first = (s: string, n = 160) => (s.trim().split('\n')[0] ?? '').slice(0, n);
const tail = (s: string, n: number) => (s.length > n ? '...' + s.slice(-n) : s);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '\n... (cut)' : s);
const list = (items: string[]) => items.map(i => `- ${i}`).join('\n');
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';

/** Runs a gate command. The command comes from the project owner, so a shell is the point here. */
function sh(cmd: string, cwd: string, timeoutMs: number, signal: AbortSignal): Promise<{ code: number; output: string }> {
  return new Promise(resolve => {
    const child = spawnProc('sh', ['-c', cmd], { cwd, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let output = '', note = '';
    // The gate is its own process group, so a timeout takes its children down with it.
    const kill = (why: string) => { note = why; killTree(child.pid); };
    const timer = setTimeout(() => kill(`\nTimed out after ${Math.round(timeoutMs / 1000)} s.`), timeoutMs);
    const onAbort = () => kill('\nStopped.');
    signal.addEventListener('abort', onAbort, { once: true });
    const add = (c: Buffer) => { output = (output + c.toString()).slice(-400_000); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const done = (code: number) => { clearTimeout(timer); signal.removeEventListener('abort', onAbort); resolve({ code: note ? 124 : code, output: output + note }); };
    child.on('error', e => { output += e.message; done(127); });
    child.on('close', code => done(code ?? 1));
  });
}

/** Stack name and default gates read from the repo, so a new project starts with real checks. */
export function detect(repoDir: string): { stack: string; gates: Gate[] } {
  try {
    const pkg = JSON.parse(readFileSync(path.join(repoDir, 'package.json'), 'utf8')) as { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const stack = ['next', 'react', 'vue', 'svelte', 'fastify', 'express', 'typescript'].filter(d => d in deps).join(', ') || 'Node';
    const gates = ['lint', 'typecheck', 'test', 'build'].filter(s => pkg.scripts?.[s]).map(s => ({ name: s, cmd: `npm run ${s}` }));
    return { stack, gates };
  } catch { /* not a Node project */ }
  const has = (f: string) => existsSync(path.join(repoDir, f));
  const gate = (name: string, cmd: string): Gate => ({ name, cmd });
  if (has('Cargo.toml')) return { stack: 'Rust', gates: [gate('build', 'cargo build'), gate('test', 'cargo test')] };
  if (has('go.mod')) return { stack: 'Go', gates: [gate('vet', 'go vet ./...'), gate('test', 'go test ./...')] };
  if (has('Package.swift')) return { stack: 'Swift', gates: [gate('build', 'swift build'), gate('test', 'swift test')] };
  if (has('pyproject.toml') || has('requirements.txt')) return { stack: 'Python', gates: has('tests') || has('pytest.ini') ? [gate('test', 'python -m pytest')] : [] };
  if (has('Gemfile')) return { stack: 'Ruby', gates: [] };
  if (has('pom.xml') || has('build.gradle') || has('build.gradle.kts')) return { stack: 'JVM', gates: [] };
  return { stack: '', gates: [] };
}

export function createEngine(deps: EngineDeps) {
  const { store, runner, dataDir, deployer, secrets, github } = deps;
  const cap = deps.concurrency ?? 2;
  const active = new Map<string, Slot>();
  const jobs = new Set<Promise<unknown>>();
  const shipping = new Set<string>();
  let stopping = false;
  const approvedHooks: ((task: Task) => void)[] = [];
  const chatDir = path.join(dataDir, 'chat');
  mkdirSync(chatDir, { recursive: true });

  /** Ids become folder names, so nothing but letters, digits and dashes gets near a path. */
  const safe = (id: string) => { if (!/^[a-z0-9][a-z0-9-]*$/i.test(id)) throw new UserError('That id is not valid.'); return id; };
  const repoOf = (projectId: string) => path.join(dataDir, 'repos', safe(projectId));
  const wtOf = (taskId: string) => path.join(dataDir, 'worktrees', safe(taskId).toLowerCase());
  const T = (id: string) => store.get('tasks', id)!;
  const P = (id: string) => store.get('projects', id)!;
  /** What an agent is called in every message: its job. The machine it is named after is decoration. */
  const nameOf = (id: AgentId) => store.get('agents', id)?.role ?? id;
  const ctxOf = (id: string): Ctx => ({ ...CTX0, ...store.kv.get<Partial<Ctx>>(`ctx:${id}`) });
  const setCtx = (id: string, p: Partial<Ctx>): Ctx => { const c = { ...ctxOf(id), ...p }; store.kv.set(`ctx:${id}`, c); return c; };
  /** Tracks background work so idle() can wait for it. */
  const spawn = (p: Promise<unknown>) => { const j = p.catch(e => console.error('bytery:', e)).finally(() => jobs.delete(j)); jobs.add(j); };

  /** Model calls outside a task run (Planner, chat, evals) wait here for a free slot under the same cap. */
  let held = 0;
  const waiting: (() => void)[] = [];
  async function withSlot<T>(f: () => Promise<T>): Promise<T> {
    while (active.size + held >= cap) {
      if (stopping) throw new UserError('Bytery is shutting down.', 503);
      await new Promise<void>(r => waiting.push(r));
    }
    held++;
    try { return await f(); } finally { held--; if (!stopping) pump(); }
  }
  /** One merge at a time per project: every ship uses the same checkout of the clone. */
  const locks = new Map<string, Promise<unknown>>();
  function locked<T>(key: string, f: () => Promise<T>): Promise<T> {
    const p = (locks.get(key) ?? Promise.resolve()).then(f, f);
    locks.set(key, p.catch(() => {}));
    return p;
  }

  interface At { projectId: string | null; taskId: string | null; round: number | null; stage: StageId | null }
  const say = (at: At, who: Who, kind: EventKind, lvl: Level, text: string, tool?: string) =>
    store.event({ ...at, who, kind, lvl, text: text.slice(0, 4000), ...(tool ? { tool } : {}) });
  /** The stages this task runs: its preset's, minus the optional ones its project switched off. */
  const lineFor = (task: Task): StageId[] => { const off = store.get('projects', task.projectId)?.stagesOff ?? []; return seq(presetById(task.preset)).filter(s => !(off.includes(s) && OPTIONAL_STAGES.includes(s))); };
  /** Guardrails that are off for this project: the app-wide switches plus its own. */
  const disabledFor = (projectId: string | null) => [...new Set([...store.disabledGuardrails(), ...((projectId && store.get('projects', projectId)?.guardrailsOff) || [])])];
  const atTask = (task: Task, stage: StageId | null = task.at): At => ({ projectId: task.projectId, taskId: task.id, round: task.round, stage });
  const addSupport = (id: string, who: SupportId) => { const t = T(id); if (!t.support.includes(who)) store.patch('tasks', id, { support: [...t.support, who] }); };

  // ---------------------------------------------------------------- model calls

  /** One runner call: events, turn counting hooks and guardrail accounting. */
  async function runAgent(role: AgentId, o: { prompt: string; system?: string; cwd: string; readOnly: boolean; runDir: string; maxTurns: number; signal?: AbortSignal; at: At; allowProtected?: boolean; stepId?: string }): Promise<RunResult> {
    const agent = store.get('agents', role)!;
    const skills = agent.skills.map(id => store.get('skills', id)).filter(s => s?.installed).map(s => ({ id: s!.id, kind: s!.kind, dir: path.join(dataDir, 'skills', s!.id) }));
    const disabled = disabledFor(o.at.projectId);
    const r = await runner.run({
      role, cwd: o.cwd, prompt: clip(o.prompt, 100_000),
      system: o.system ?? `${agent.soul}\nReply contract (end your turn with exactly this JSON):\n${CONTRACT_TEXT[role]}\n${Card_TEXT}`,
      model: agent.model === 'none' ? 'sonnet' : agent.model, maxTurns: o.maxTurns, runDir: o.runDir, signal: o.signal, readOnly: o.readOnly, skills,
      env: { BYTERY_DATA: dataDir, ...(o.allowProtected ? { BYTERY_ALLOW_PROTECTED: '1' } : {}), ...(disabled.length ? { BYTERY_DISABLED: disabled.join(',') } : {}) },
      onEvent: i => {
        if (i.kind === 'text') say(o.at, role, 'line', 2, i.text);
        else if (i.kind === 'tool') say(o.at, role, 'tool', 3, i.text, i.tool);
        else if (i.kind === 'tool_result') say(o.at, role, 'tool', 3, i.text.slice(0, 600));
      },
    });
    for (const g of r.guards) {
      say(o.at, 'guard', 'guardrail', 1, g.reason);
      store.bump(g.guardrail);
      if (o.stepId) store.patch('steps', o.stepId, { guard: g.reason });
    }
    return r;
  }

  /** A model call that must end in the role's contract. One retry with the parse error, then the stage fails. */
  async function converse<K extends ContractId>(role: K, o: { prompt: string; cwd: string; readOnly: boolean; runDir: string; signal?: AbortSignal; at: At; left: () => number; cap?: number; allowProtected?: boolean; stepId?: string; onTurns?: (n: number) => void }): Promise<{ reply: Reply<K>; text: string }> {
    let prompt = o.prompt;
    for (let attempt = 0; ; attempt++) {
      const left = o.left();
      if (left <= 0) throw new Halt('budget', 'turns');
      const r = await runAgent(role, { ...o, prompt, runDir: attempt ? `${o.runDir}-retry` : o.runDir, maxTurns: Math.min(left, o.cap ?? left) });
      o.onTurns?.(r.turns);
      if (o.signal?.aborted || r.error === 'aborted') throw new Halt('aborted', 'aborted');
      if (!r.ok) {
        if (o.left() <= 0) throw new Halt('budget', 'turns');
        throw new Halt('error', `${nameOf(role)} could not finish: ${first(r.error ?? 'unknown error', 300)}`);
      }
      const parsed = parseReply(role, r.text);
      if (parsed.ok) return { reply: parsed.value, text: r.text };
      if (attempt) throw new Halt('error', `${nameOf(role)}'s reply did not match its contract: ${parsed.error}`);
      say(o.at, 'system', 'system', 2, `${nameOf(role)}'s reply did not match its contract (${parsed.error}). Asking once more.`);
      prompt = `${o.prompt}\n\n## Contract error\nYour last reply did not match the reply contract: ${parsed.error}\nDo not redo the work. Reply again, ending with only the JSON object.`;
    }
  }

  /** converse() for a pipeline task: turns count against the task budget and the step. */
  function ask<K extends ContractId>(role: K, task: Task, o: { prompt: string; cwd: string; signal?: AbortSignal; step?: Step; cap?: number; stage?: StageId | null }) {
    const id = task.id;
    const stage = o.stage === undefined ? task.at : o.stage;
    const base = path.join(dataDir, 'runs', id.toLowerCase(), `${task.round}-${role}`);
    let n = 1, runDir = base;
    while (existsSync(runDir)) runDir = `${base}-${++n}`;
    return converse(role, {
      prompt: o.prompt, cwd: o.cwd, readOnly: !WRITERS.includes(role), runDir, signal: o.signal, at: atTask(task, stage), cap: o.cap, stepId: o.step?.id,
      allowProtected: presetById(task.preset).allowProtected,
      left: () => { const t = T(id); return P(t.projectId).budgets.turns + t.extraTurns - t.turns; },
      onTurns: turns => {
        store.patch('tasks', id, { turns: T(id).turns + turns });
        if (o.step) store.patch('steps', o.step.id, { turns: store.get('steps', o.step.id)!.turns + turns });
      },
    });
  }

  // ---------------------------------------------------------------- prompts

  function brief(task: Task): string {
    const project = P(task.projectId);
    const preset = presetById(task.preset);
    const decisions = store.all('decisions').filter(d => d.projectId === project.id).slice(-30).map(d => d.text);
    return [
      `# Task ${task.id}: ${task.title}`,
      `Project: ${project.name}${project.stack ? ` (${project.stack})` : ''}`,
      `Round: ${task.round}`,
      `Preset: ${preset.name}. ${preset.instructions}`,
      ctxOf(task.id).onto && `This task builds on ${ctxOf(task.id).onto}: its work is already in this worktree. Add to it, do not redo it.`,
      `## Intent\n${task.intent}`,
      `## Acceptance criteria\n${list(task.criteria.map(c => c.text))}`,
      project.direction && `## Project direction\n${project.direction}`,
      decisions.length && `## Decisions log\n${list(decisions)}`,
      project.criteria.length && `## Review criteria\n${project.criteria.map((c, i) => `${i + 1}. ${c.text}`).join('\n')}`,
    ].filter(Boolean).join('\n\n');
  }
  const part = (title: string, body: string) => (body ? `\n\n## ${title}\n${body}` : '');
  const diffPart = (d: git.Diff) => part('Diff', `${d.files.length} files, +${d.add} -${d.del}\n\n${clip(d.text, 60_000)}`);

  // ---------------------------------------------------------------- task state

  function block(id: string, needs: string) {
    if (!store.get('tasks', id)) return;
    store.patch('tasks', id, { state: 'Blocked', needs: first(needs, 240) });
    store.toast(`${id} needs you: ${first(needs, 120)}`);
  }
  function requeue(id: string) {
    store.patch('tasks', id, { state: 'Queued', needs: null, paused: false });
    pump();
  }
  const stepId = (task: Task, stage: StageId) => `${task.id}:${task.round}:${stage}`;
  function beginStep(task: Task, stage: StageId): Step {
    const old = store.get('steps', stepId(task, stage));
    return store.put('steps', { id: stepId(task, stage), taskId: task.id, round: task.round, stage, turns: 0, secs: 0, output: null, guard: null, ...old, status: 'running', startedAt: Date.now() });
  }
  function endStep(id: string, status: StepStatus) {
    const s = store.get('steps', id);
    if (s) store.patch('steps', id, { status, secs: s.secs + Math.round((Date.now() - (s.startedAt ?? Date.now())) / 1000) });
  }

  function breach(id: string, kind: 'turns' | 'rounds' | 'stall') {
    const task = T(id), project = P(task.projectId);
    const needs = kind === 'stall' ? `Stalled: ${ctxOf(id).stall?.n ?? STALL_AT} rounds in a row failed at ${task.at ? nameOf(task.at) : 'the same stage'} for the same reason.`
      : kind === 'turns'
      ? `Turn budget reached: ${task.turns} of ${project.budgets.turns + task.extraTurns} turns used.`
      : `Round limit reached: ${task.round - 1} loop-backs, the budget is ${project.budgets.rounds + ctxOf(id).extraRounds}.`;
    if (kind !== 'stall') store.bump(kind);
    say(atTask(task), 'guard', 'guardrail', 1, needs);
    const q = store.put('questions', {
      id: `q-${randomUUID().slice(0, 8)}`, taskId: id, from: 'chief', short: needs, detail: kind === 'stall' ? `The same fix was tried and failed each time, so more rounds would not help. Its branch and work are kept.\n${clip(ctxOf(id).pendingReason, 1200)}` : `${task.id} stopped at ${task.at ? nameOf(task.at) : 'the end of the line'}. Its branch and work are kept.`,
      suggestion: '', options: kind === 'stall' ? STALL_OPTIONS : BUDGET_OPTIONS, needsHuman: false, status: 'open', answer: null, createdAt: Date.now(),
    });
    setCtx(id, { pending: { qid: q.id, kind } });
    addSupport(id, 'chief');
    block(id, needs);
  }

  /** A guardrail sent the task back. It counts as acted on once that stage (or the ship) passes: settle(). */
  function sentBack(id: string, guards: string[], stage: StageId | 'ship') {
    for (const g of guards) store.bump(g);
    setCtx(id, { sentBy: { guards, stage } });
  }
  function settle(id: string, stage: StageId | 'ship') {
    const s = ctxOf(id).sentBy;
    if (s?.stage !== stage) return;
    for (const g of s.guards) store.acted(g);
    setCtx(id, { sentBy: null });
  }

  /** Starts the next round. Returns false when the round budget stopped it. */
  function loopBack(id: string, reason: string, user = false): boolean {
    const task = T(id), project = P(task.projectId), ctx = ctxOf(id);
    if (!user && task.round - 1 >= project.budgets.rounds + ctx.extraRounds) {
      setCtx(id, { pendingReason: reason });
      breach(id, 'rounds');
      return false;
    }
    const line = lineFor(task);
    const at = line.includes('builder') ? 'builder' : line[0] ?? null;
    const next = store.patch('tasks', id, { round: task.round + 1, at, needs: null });
    setCtx(id, { findings: reason, answer: '', chiefAnswers: 0, securityCleared: null, pendingReason: '' });
    store.setArtifacts(id, { rounds: [...store.artifacts(id).rounds, first(reason)] });
    say(atTask(next), user ? 'you' : 'system', 'handoff', 1, `Round ${next.round} starts${at ? ` at ${nameOf(at)}` : ''}: ${first(reason)}`);
    return true;
  }

  // ---------------------------------------------------------------- questions

  const part2 = (title: string, body: string) => (body ? `## ${title}\n${body}` : '');

  const chiefPrompt = (project: Project, intent: string, from: AgentId, c: Card) => [
    `${nameOf(from)} (${from}) has a question while working for the project "${project.name}". Answer it from the context below when you can. Escalate when the answer is a matter of taste, money, risk or anything the context does not settle. The user must never be asked the same thing twice: when they already answered this, answer with what they said, and when an open question below already asks the same thing, escalate and set same_as to its id. Never escalate a question about Bytery itself: its scan, its guardrails, its code, its decisions log, or who should do something outside the worktree. The user cannot answer those. Answer it yourself: the agent changes nothing outside its worktree, leaves a line the user already accepted exactly as it is, and finishes its stage. When the scan flags a line again, Bytery asks the user to allow it.`,
    `## Intent\n${intent}`,
    project.direction && `## Project direction\n${project.direction}`,
    `## Decisions log\n${list(store.all('decisions').filter(d => d.projectId === project.id).slice(-30).map(d => d.text)) || 'Empty.'}`,
    `## Project settings\nDeploy provider: ${project.deploy.provider}. Deploy credentials: ${project.deploy.connected ? 'stored' : 'not stored'}.`,
    // What the user already settled, oldest first, so a repeat of the same question never reaches them twice.
    part2('Questions the user already answered in this project (a later answer wins)', list(store.all('questions').filter(q => q.status === 'answered' && q.answer && store.get('tasks', q.taskId)?.projectId === project.id).slice(-20).map(q => `${q.short} Answer: ${q.answer}`))),
    part2('Open questions already waiting for the user', list(openAgentQuestions(project.id).filter(q => q.short !== c.short).map(q => `[${q.id}] ${q.short}`))),
    `## Question\n${c.short}\n${c.detail}\nOptions:\n${c.options.map((o, i) => `${i + 1}. ${o}`).join('\n')}`,
  ].filter(Boolean).join('\n\n');

  const sameText = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]+/g, '') === b.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const inProject = (q: Question, projectId: string) => store.get('tasks', q.taskId)?.projectId === projectId;
  /** Open questions an agent asked and a task is waiting on. */
  const openAgentQuestions = (projectId: string) => store.all('questions').filter(q => q.status === 'open' && inProject(q, projectId) && ctxOf(q.taskId).pending?.qid === q.id && ctxOf(q.taskId).pending?.kind === 'agent');
  /** The task waits on a question another task already asked, so the user sees it once and one answer serves both. */
  function hook(task: Task, q: Question): Outcome {
    setCtx(task.id, { pending: { qid: q.id, kind: 'agent' } });
    say(atTask(task), 'chief', 'question', 1, `${task.id} waits on the question ${q.taskId} already asked: "${q.short}"`);
    block(task.id, q.short);
    return { t: 'wait' };
  }

  /** An agent's question goes to the Chief of staff first, and to the Inbox only when it cannot answer. */
  async function question(task: Task, from: AgentId, c: Card, signal?: AbortSignal): Promise<Outcome> {
    const id = task.id, ctx = ctxOf(id);
    let suggestion = '';
    // The same question, word for word: no model needed. An answer the user gave is reused, an open one is shared.
    const before = store.all('questions').filter(q => inProject(q, task.projectId) && sameText(q.short, c.short));
    const told = before.findLast(q => q.status === 'answered' && q.answer && !['chief', 'security', 'shipper'].includes(q.from));
    if (told && ctx.chiefAnswers < 2) {
      setCtx(id, { answer: `Question: ${c.short}\nAnswer given before: ${told.answer}`, chiefAnswers: ctx.chiefAnswers + 1 });
      say(atTask(task), 'chief', 'question', 1, `${nameOf(from)} asked "${c.short}" again. The answer from before stands: ${told.answer}`);
      return { t: 'rerun' };
    }
    const twin = openAgentQuestions(task.projectId).find(q => sameText(q.short, c.short));
    if (twin) return hook(task, twin);
    // Two answers per stage at most, so an agent that keeps asking still reaches the user.
    if (ctx.chiefAnswers < 2) {
      try {
        const { reply } = await ask('chief', task, { prompt: chiefPrompt(P(task.projectId), task.intent, from, c), cwd: chatDir, signal, cap: 8 });
        addSupport(id, 'chief');
        if (reply.answer && !reply.escalate) {
          setCtx(id, { answer: `Question: ${c.short}\nAnswer from the Chief of staff: ${reply.answer}`, chiefAnswers: ctx.chiefAnswers + 1 });
          say(atTask(task), 'chief', 'question', 1, `I answered ${nameOf(from)}: "${c.short}" ${reply.answer}`);
          return { t: 'rerun' };
        }
        const same = reply.same_as && openAgentQuestions(task.projectId).find(q => q.id === reply.same_as);
        if (same) return hook(task, same);
        suggestion = reply.answer ?? '';
      } catch (e) {
        // A chief that breaks its contract must not swallow the question.
        if (!(e instanceof Halt) || e.kind !== 'error') throw e;
      }
    }
    const q = store.put('questions', { id: `q-${randomUUID().slice(0, 8)}`, taskId: id, from, short: c.short, detail: c.detail, suggestion, options: c.options, needsHuman: false, status: 'open', answer: null, createdAt: Date.now() });
    setCtx(id, { pending: { qid: q.id, kind: 'agent' } });
    say(atTask(task), from, 'question', 1, c.short);
    block(id, c.short);
    return { t: 'wait' };
  }

  const waitingOn = (qid: string) => store.all('tasks').filter(t => ctxOf(t.id).pending?.qid === qid);

  /** The open question about deploy settings of a project, if there is one. */
  const deployTrouble = (projectId: string) => store.all('questions').find(q => q.status === 'open' && q.from === 'shipper' && inProject(q, projectId));
  /**
   * A deploy that never started (no token, a rejected name, no network) is not the code's fault, so the Builder is
   * not asked to fix it and the task is not stopped. The project gets one question, however many tasks hit it.
   */
  function deployQuestion(task: Task, note: string) {
    const short = `The deploy cannot run: ${first(note, 160)}`;
    const same = deployTrouble(task.projectId);
    if (!same) store.toast(`${P(task.projectId).name}: ${first(short, 120)}`);
    store.put('questions', same ? { ...same, short } : {
      id: `q-${randomUUID().slice(0, 8)}`, taskId: task.id, from: 'shipper', short, suggestion: '', options: DEPLOY_OPTIONS, needsHuman: false, status: 'open', answer: null, createdAt: Date.now(),
      detail: 'Nothing was deployed, so the code is not at fault. Tasks go on without a preview and wait in Review instead of shipping. Fix the deploy settings of the project and this closes by itself.',
    });
  }

  /** Deploy settings or credentials changed: the deploy question closes, and the Chief looks at the open questions. */
  function settingsChanged(projectId: string) {
    const project = P(projectId);
    store.kv.set(`setup:${projectId}:${project.deploy.provider}`, false);
    const q = deployTrouble(projectId);
    if (q) store.put('questions', { ...q, status: 'answered', answer: 'Closed by Bytery: the deploy settings changed.' });
    // Tasks that were held in Review by the deploy trouble lose that note with it.
    for (const t of store.all('tasks')) if (t.projectId === projectId && t.state === 'Review' && t.needs?.includes('deploy settings')) store.patch('tasks', t.id, { needs: waitsOn(t.id) ? `Ready. It builds on ${waitsOn(t.id)}, so ship that one first.` : null });
    triage(projectId, `The deploy settings of the project were just changed. Provider: ${project.deploy.provider}. Credentials: ${project.deploy.connected ? 'stored' : 'not stored'}. Settings: ${JSON.stringify(project.deploy.config)}.`);
  }

  /** Something changed that may settle open agent questions. The Chief closes the ones it now can answer; the rest stay for the user. */
  function triage(projectId: string, change: string) {
    spawn((async () => {
      for (const q0 of store.all('questions').filter(q => q.status === 'open')) {
        const task = store.get('tasks', q0.taskId);
        const mine = () => { const p = ctxOf(q0.taskId).pending; return p?.qid === q0.id && p.kind === 'agent' && store.get('questions', q0.id)?.status === 'open'; };
        if (!task || task.projectId !== projectId || task.state !== 'Blocked' || !mine()) continue;
        const card = { short: q0.short, detail: q0.detail, options: q0.options } as Card;
        const reply = await withSlot(() => ask('chief', task, { prompt: `${chiefPrompt(P(projectId), task.intent, q0.from as AgentId, card)}\n\n## What changed since this was asked\n${change}`, cwd: chatDir, cap: 8 })).then(r => r.reply, () => null);
        if (!reply?.answer || reply.escalate || !mine()) continue;
        store.put('questions', { ...q0, status: 'answered', answer: `${reply.answer} (answered by the Chief of staff)` });
        addSupport(task.id, 'chief');
        say(atTask(task), 'chief', 'question', 1, `I closed "${q0.short}" ${reply.answer}`);
        for (const t of waitingOn(q0.id)) { setCtx(t.id, { pending: null, answer: `Question: ${q0.short}\nAnswer from the Chief of staff: ${reply.answer}` }); requeue(t.id); }
      }
    })());
  }

  /** Dismissing an agent's question means "decide it yourself": the waiting tasks go on. Budget and security questions stay stops. */
  function dismiss(qid: string): Question {
    const q0 = store.get('questions', qid);
    if (!q0) throw new UserError('No such question.', 404);
    const q = store.put('questions', { ...q0, status: 'dismissed' });
    for (const t of waitingOn(qid)) {
      const kind = ctxOf(t.id).pending!.kind;
      if (kind !== 'agent') continue;
      setCtx(t.id, { pending: null, answer: `Question: ${q.short}\nThe user dismissed this question. Decide it yourself: take the simplest safe option and say which one you took.` });
      if (t.state === 'Blocked') requeue(t.id);
    }
    return q;
  }

  function answer(qid: string, choice: number | 'own', text?: string): Question {
    const q0 = store.get('questions', qid);
    if (!q0) throw new UserError('No such question.', 404);
    if (q0.status !== 'open') throw new UserError('This question is already closed.', 409);
    const value = choice === 'own' ? text?.trim() : q0.options[choice];
    if (!value) throw new UserError(choice === 'own' ? 'Write your own answer in "text".' : 'There is no such option.');
    const q = store.put('questions', { ...q0, status: 'answered', answer: value });
    const task = store.get('tasks', q.taskId);
    if (!task) return q;
    say(atTask(task), 'you', 'user', 1, `Answered "${q.short}": ${value}`);
    const ctx = ctxOf(task.id);
    if (ctx.pending?.qid !== q.id) return q;
    const kind = ctx.pending.kind;
    setCtx(task.id, { pending: null });
    // The same answer may settle what other tasks of this project are asking.
    if (kind === 'agent' || kind === 'planner') triage(task.projectId, `The user just answered a question from ${task.id}.\nQuestion: ${q.short}\nAnswer: ${value}`);
    const stop = () => store.patch('tasks', task.id, { needs: 'Stopped by you. The branch is kept.' });
    if (kind === 'agent') {
      // Other tasks may be waiting on this same question.
      for (const t of [task, ...waitingOn(q.id)]) { setCtx(t.id, { pending: null, answer: `Question: ${q.short}\nAnswer from the user: ${value}` }); requeue(t.id); }
    } else if (kind === 'planner') {
      spawn(withSlot(() => plan(P(task.projectId), task.intent, ctx.planPreset ?? undefined, { reuse: task, answer: `Question: ${q.short}\nAnswer from the user: ${value}`, auto: task.auto }))
        .then(() => pump(), e => { store.patch('tasks', task.id, { needs: `Planning failed: ${first(msg(e), 200)}` }); }));
    } else if (kind === 'waiver') {
      if (choice === 0) {
        setCtx(task.id, { waived: [...new Set([...ctx.waived, ...ctx.scanHits])] });
        store.put('decisions', { id: `d-${randomUUID().slice(0, 8)}`, projectId: task.projectId, ts: Date.now(), taskId: task.id, text: `${task.id}: you allowed lines the scan flags, for this task only: ${ctx.scanHits.map(k => { const [rule, file, ...l] = k.split('|'); return `${file}: ${l.join('|')} (${rule})`; }).join('; ')}` });
        requeue(task.id);
      } else if (choice === 2) stop();
      else { loopBack(task.id, `The user does not allow the lines the scan flagged. Remove them.\n${list(ctx.scanHits.map(k => k.split('|').slice(1).join(': ')))}\nThe user says: ${value}`, true); requeue(task.id); }
    } else if (kind === 'security') {
      if (choice === 0) { setCtx(task.id, { securityCleared: task.round }); requeue(task.id); }
      else if (choice === 2) stop();
      else { sentBack(task.id, ['security-review'], 'security'); loopBack(task.id, `Security needs a change: ${q.short}\n${q.detail}\nThe user says: ${value}`, true); requeue(task.id); }
    } else if (choice === 0) {
      if (kind !== 'stall') store.patch('tasks', task.id, { extraTurns: task.extraTurns + 60 });
      if (kind === 'rounds') { setCtx(task.id, { extraRounds: ctx.extraRounds + 1 }); loopBack(task.id, ctx.pendingReason || 'One more round', true); }
      if (kind === 'stall') { setCtx(task.id, { stall: null }); loopBack(task.id, `${ctx.pendingReason}\n\nThis failed ${STALL_AT} rounds in a row and the user asked for one more try. Start the diagnosis over: the cause you assumed is probably wrong.`, true); }
      requeue(task.id);
    } else if (choice === 2) {
      const rest = newTask(P(task.projectId), {
        title: `Rest of ${task.title}`.slice(0, 120), preset: task.preset, risk: task.risk, labels: task.labels, state: 'Planned',
        intent: `${task.intent}\n\nThis continues ${task.id}, which ran out of budget. Its work is on the branch ${task.branch}.`,
        criteria: task.criteria.filter(c => c.met !== true).map(c => ({ ...c, met: null, evidence: '' })),
      });
      store.patch('tasks', task.id, { needs: `Split: the rest moved to ${rest.id}. The branch is kept.` });
    } else stop();
    return q;
  }

  // ---------------------------------------------------------------- stages

  async function refreshDiff(task: Task, env: Env): Promise<git.Diff> {
    const d = await git.diff(env.wt, env.base);
    store.kv.set(`ctx:${task.id}:diff`, clip(d.text, 2_000_000));
    store.patch('tasks', task.id, { add: d.add, del: d.del });
    return d;
  }
  const commit = async (task: Task, env: Env, what: string) => {
    if (!presetById(task.preset).readOnly) await git.commitAll(env.wt, `${what}\n\n${task.id}, round ${task.round}`);
    return refreshDiff(task, env);
  };
  /** Read-only agents lose the file tools, but a shell can still write. Whatever they left is thrown away. */
  const tidy = async (task: Task, env: Env) => { if (!presetById(task.preset).readOnly) await git.discard(env.wt); };

  async function explore(task: Task, env: Env, slot: Slot) {
    const { reply } = await ask('explorer', task, { stage: null, cwd: env.wt, signal: slot.ac.signal, prompt: `${brief(task)}\n\n## Your job\nRead the repository before anyone writes code. Map what matters for this task${task.preset === 'bugfix' ? ' and trace the bug to its root cause' : ''}. Change nothing.` });
    addSupport(task.id, 'explorer');
    await tidy(task, env);
    const report = [reply.summary, reply.root_cause && `Root cause: ${reply.root_cause}`, reply.map.length && `Map:\n${list(reply.map.map(m => `${m.area}: ${m.files.join(', ')}`))}`, reply.risks.length && `Risks:\n${list(reply.risks)}`].filter(Boolean).join('\n\n');
    setCtx(task.id, { explorer: report });
    say(atTask(task, null), 'explorer', 'handoff', 1, reply.headline);
    // The report is the product of a read-only preset, so it goes into the log in full.
    say(atTask(task, null), 'explorer', 'line', presetById(task.preset).readOnly ? 1 : 2, report);
  }

  const STAGE: Record<Exclude<StageId, 'planner'>, (task: Task, env: Env, slot: Slot, step: Step) => Promise<Outcome>> = {
    async builder(task, env, slot, step) {
      const id = task.id, ctx = ctxOf(id);
      const earlier = store.artifacts(id).rounds.slice(1, -1).map((r, i) => `Round ${i + 2} started because: ${r}`);
      const prompt = brief(task) + part('Explorer report', ctx.explorer) + part('Earlier rounds, oldest first. Each one was tried and was not enough, so do not repeat it', list(earlier.slice(-12))) + part('Findings from the previous round', ctx.findings)
        + part('Designer notes', ctx.designer) + part('Answer to your question', ctx.answer)
        + '\n\n## Your job\nWork in the current directory, which is this task\'s own git worktree. Do not commit, push or switch branches: the pipeline commits for you. If you are waiting on something, you are not done.';
      const timer = setInterval(() => { git.snapshot(env.wt, id).catch(() => {}); }, deps.wipMs ?? 240_000);
      let res: Awaited<ReturnType<typeof ask<'builder'>>>;
      try { res = await ask('builder', task, { prompt, cwd: env.wt, signal: slot.ac.signal, step }); } finally { clearInterval(timer); }
      const { reply, text } = res;
      if (reply.status === 'question' && reply.question) return question(task, 'builder', reply.question, slot.ac.signal);
      setCtx(id, { answer: '', chiefAnswers: 0 });
      const d = await commit(task, env, task.title);
      // The rating follows what was actually changed, so it can go down as well as up.
      const rated = rateDiff(d);
      if (rated.risk !== task.risk || rated.why !== task.riskWhy) {
        if (rated.risk !== task.risk) say(atTask(task), 'system', 'system', 2, `Risk is ${rated.risk} now, it was ${task.risk}. ${rated.why}`);
        store.patch('tasks', id, { risk: rated.risk, riskWhy: rated.why });
      }
      if (store.get('guardrails', 'unfinished')?.on && (looksUnfinished(text) || reply.status !== 'done')) {
        const why = `Unfinished work: ${nameOf('builder')} stopped before the work was done. ${reply.headline}`;
        sentBack(id, ['unfinished'], 'builder');
        store.patch('steps', step.id, { guard: why });
        say(atTask(task), 'guard', 'guardrail', 1, why);
        return { t: 'fail', reason: `${why}\nFinish the work in this round. Do not end your turn while something is still running.` };
      }
      if (reply.status !== 'done') return { t: 'fail', reason: `The builder reported "${reply.status}": ${reply.headline}` };
      say(atTask(task), 'builder', 'handoff', 1, reply.headline);
      if (task.labels.includes('ui')) {
        const { reply: notes } = await ask('designer', task, { cwd: env.wt, signal: slot.ac.signal, step, prompt: `${brief(task)}${diffPart(d)}\n\n## Your job\nReview the interface work in this diff: hierarchy, spacing, contrast and every state. Name each element and the change you want.` });
        await tidy(task, env);
        addSupport(id, 'designer');
        setCtx(id, { designer: list(notes.notes.map(n => `${n.element}: ${n.issue}. Change: ${n.change}`)) });
        say(atTask(task), 'designer', 'handoff', 1, notes.headline);
      }
      return { t: 'pass' };
    },

    async gates(task, env, slot, step) {
      const gates = P(task.projectId).gates;
      if (!gates.length) { say(atTask(task), 'gates', 'gate', 1, 'No gates are set for this project, so there was nothing to run.'); return { t: 'pass' }; }
      let output = '';
      for (const g of gates) {
        const r = await sh(g.cmd, env.wt, GATE_TIMEOUT, slot.ac.signal);
        if (slot.ac.signal.aborted) throw new Halt('aborted', 'aborted');
        output += `$ ${g.cmd}\n${r.output.trimEnd()}\n[exit ${r.code}]\n\n`;
        store.patch('steps', step.id, { output: tail(output, 200_000) });
        say(atTask(task), 'gates', 'gate', 1, r.code === 0 ? `${g.name} passed.` : `${g.name} failed with exit code ${r.code}.`);
        if (r.code !== 0) {
          // A check that never ran says nothing about the code. The Builder is told so, and does not "fix" the app for it.
          const setup = r.code === 126 || r.code === 127 || SETUP_TROUBLE.test(tail(r.output, 4000));
          if (setup) say(atTask(task), 'gates', 'gate', 1, `${g.name} could not run. It looks like a setup problem, not a defect in the code.`);
          return { t: 'fail', reason: setup
            ? `The check "${g.name}" could not run (\`${g.cmd}\`, exit code ${r.code}). This is a setup problem, not a defect in the code.\n${tail(r.output, 4000)}\nFix the setup inside the worktree: install the dependencies, add the missing script or file. Do not change application code to get around it. If it cannot be fixed from the worktree, say so in your headline and stop.`
            : `The gate "${g.name}" failed (\`${g.cmd}\`, exit code ${r.code}).\n${tail(r.output, 4000)}` };
        }
      }
      return { t: 'pass' };
    },

    async security(task, env, slot, step) {
      const id = task.id;
      const d = await git.diff(env.wt, env.base);
      const key = (h: { rule: string; file: string; line: string }) => `${h.rule}|${h.file}|${h.line}`;
      const hits = scanDiff(d.text, disabledFor(task.projectId)).filter(h => h.guardrail === 'secrets' || !ctxOf(id).waived.includes(key(h)));
      if (hits.length) {
        const lines = hits.map(h => `${h.guardrail === 'secrets' ? 'Secret scan' : 'Diff pattern'}: ${h.rule} in ${h.file}: ${h.line}`);
        const keys = hits.map(key), kept = ctxOf(id).scanHits;
        store.patch('steps', step.id, { guard: lines[0]! });
        // The Builder was told once and left the same lines in: only the user can accept them. A secret is never up for this.
        if (hits.every(h => h.guardrail !== 'secrets' && kept.includes(key(h)))) {
          store.bump('patterns');
          const short = `Allow ${hits.length === 1 ? 'a line' : `${hits.length} lines`} the scan flags as risky (${[...new Set(hits.map(h => h.rule))].join(', ')})?`;
          const q = store.put('questions', { id: `q-${randomUUID().slice(0, 8)}`, taskId: id, from: 'security', short, detail: `The Builder was asked to remove ${hits.length === 1 ? 'it' : 'them'} and kept ${hits.length === 1 ? 'it' : 'them'}, so the work needs ${hits.length === 1 ? 'it' : 'them'} or the Builder thinks it does.\n${list(hits.map(h => `${h.file}: ${h.line}`))}`, suggestion: '', options: WAIVER_OPTIONS, needsHuman: true, status: 'open', answer: null, createdAt: Date.now() });
          setCtx(id, { pending: { qid: q.id, kind: 'waiver' }, scanHits: keys });
          say(atTask(task), 'security', 'question', 1, short);
          block(id, short);
          return { t: 'wait' };
        }
        setCtx(id, { scanHits: keys });
        sentBack(id, [...new Set(hits.map(h => h.guardrail))], 'security');
        for (const l of lines.slice(0, 5)) say(atTask(task), 'guard', 'guardrail', 1, l);
        return { t: 'fail', reason: `The deterministic scan of the diff found problems. Remove them.\n${list(lines)}\nIf the work truly needs one of these lines, leave it exactly as it is and finish: Bytery will ask the user to allow it. Do not ask the user about the scan, and never reword a line to get past it.` };
      }
      if (ctxOf(id).securityCleared === task.round) { say(atTask(task), 'security', 'verdict', 1, 'You approved this change in the Inbox, so I let it through.'); return { t: 'pass' }; }
      const { reply } = await ask('security', task, { cwd: env.wt, signal: slot.ac.signal, step, prompt: `${brief(task)}${diffPart(d)}\n\n## Your job\nReview this diff for security problems. Pass it, fail it, or answer needs_human when only the user can accept the risk. Change nothing.` });
      await tidy(task, env);
      const found = list(reply.findings.map(f => `${f.file}${f.line ? `:${f.line}` : ''}: ${f.risk}. Fix: ${f.fix}`));
      if (reply.verdict === 'needs_human') {
        store.bump('security-review');
        const short = reply.question?.short ?? reply.headline;
        // The options are fixed in code: an approval is a structured choice, never text a model wrote.
        const q = store.put('questions', { id: `q-${randomUUID().slice(0, 8)}`, taskId: id, from: 'security', short: short.slice(0, 200), detail: [reply.question?.detail, found].filter(Boolean).join('\n'), suggestion: '', options: SECURITY_OPTIONS, needsHuman: true, status: 'open', answer: null, createdAt: Date.now() });
        setCtx(id, { pending: { qid: q.id, kind: 'security' } });
        say(atTask(task), 'security', 'question', 1, short);
        block(id, short);
        return { t: 'wait' };
      }
      say(atTask(task), 'security', 'verdict', 1, reply.headline);
      return reply.verdict === 'pass' ? { t: 'pass' } : { t: 'fail', reason: `Security failed the change: ${reply.headline}\n${found}` };
    },

    async tester(task, env, slot, step) {
      const ctx = ctxOf(task.id);
      const d = await git.diff(env.wt, env.base);
      const { reply } = await ask('tester', task, { cwd: env.wt, signal: slot.ac.signal, step, prompt: `${brief(task)}${part('Findings from the previous round', lineFor(task)[0] === 'tester' ? ctx.findings : '')}${part('Changed files', `${d.files.join('\n')}\n+${d.add} -${d.del}`)}\n\n## Your job\nRun the tests. Write the missing ones for this change. Do not commit or push.` });
      await commit(task, env, `Tests for ${task.title}`);
      say(atTask(task), 'tester', 'verdict', 1, reply.headline);
      return reply.verdict === 'pass' ? { t: 'pass' } : { t: 'fail', reason: `The tester failed the change: ${reply.headline}\n${list(reply.failures.map(f => `${f.test}: ${clip(f.output, 1500)}`))}` };
    },

    async reviewer(task, env, slot, step) {
      const d = await git.diff(env.wt, env.base);
      const weak = weakenedTests(d.text);
      if (weak.length) say(atTask(task), 'guard', 'guardrail', 1, `The change removed or loosened tests: ${weak.join('; ')}`);
      const { reply } = await ask('reviewer', task, { cwd: env.wt, signal: slot.ac.signal, step, prompt: `${brief(task)}${part('Designer notes', ctxOf(task.id).designer)}${part('Tests this change removed or loosened', weak.length ? `${list(weak)}\nA check weakened only so the work passes is a bug. Accept it only when the intent or the criteria require the old behaviour to go.` : '')}${diffPart(d)}\n\n## Your job\nReview the diff against the intent, the acceptance criteria, the decisions log and the review criteria. Only real defects are bugs. Then write the guide: why the change exists, then the files in reading order. Change nothing.` });
      await tidy(task, env);
      const group = (g: string) => reply.findings.filter(f => f.group === g).map(f => ({ text: f.text, file: f.file }));
      // Signal vs noise: a criterion the review names is a hit, and one it no longer names a round later was fixed.
      const project = P(task.projectId), before = ctxOf(task.id).criteriaHit;
      const hit = [...new Set(reply.findings.flatMap(f => project.criteria[(f.criterion ?? 0) - 1]?.id ?? []))];
      if (hit.length || before.length) {
        store.patch('projects', project.id, { criteria: project.criteria.map(c => ({ ...c, hits: c.hits + (hit.includes(c.id) ? 1 : 0), fixed: c.fixed + (before.includes(c.id) && !hit.includes(c.id) ? 1 : 0) })) });
        setCtx(task.id, { criteriaHit: hit });
      }
      store.setArtifacts(task.id, {
        findings: [{ group: 'Bugs', items: group('bug') }, { group: 'Maintainability', items: group('maintainability') }, { group: 'Non-blocking', items: group('non_blocking') }],
        guide: reply.guide,
      });
      say(atTask(task), 'reviewer', 'verdict', 1, reply.headline);
      const bugs = group('bug');
      return bugs.length ? { t: 'fail', reason: `The reviewer found ${bugs.length === 1 ? 'a bug' : `${bugs.length} bugs`}.\n${list(bugs.map(b => `${b.file ? `${b.file}: ` : ''}${b.text}`))}` } : { t: 'pass' };
    },

    async shipper(task, env, slot, step) {
      const id = task.id;
      let project = P(task.projectId);
      const at = atTask(task);
      const d = await git.diff(env.wt, env.base);
      const leaks = scanDiff(d.text, disabledFor(task.projectId)).filter(h => h.guardrail === 'secrets');
      if (leaks.length) {
        const why = `Secret scan: ${leaks[0]!.rule} in ${leaks[0]!.file}. Nothing was pushed.`;
        sentBack(id, ['secrets'], 'shipper');
        store.patch('steps', step.id, { guard: why });
        say(at, 'guard', 'guardrail', 1, why);
        return { t: 'fail', reason: `${why}\n${list(leaks.map(h => `${h.rule} in ${h.file}: ${h.line}`))}` };
      }
      const guide = store.artifacts(id).guide;
      const { reply } = await ask('shipper', task, { cwd: env.wt, signal: slot.ac.signal, step, cap: 15, prompt: `${brief(task)}${part('Reviewer guide', guide ? `${guide.why}\n${list(guide.steps.map(s => `${s.title}: ${s.why} (${s.files.join(', ')})`))}` : '')}${part('Changed files', `${d.files.join('\n')}\n+${d.add} -${d.del}`)}\n\n## Your job\nWrite the pull request title and description for this change. You do not push, merge or deploy: the pipeline does that after your reply.` });
      await tidy(task, env);

      // A New project has no remote yet. It gets a private GitHub repo when gh is there.
      if (!project.repo && !(await git.hasRemote(env.repoDir)) && await github.available().catch(() => false)) {
        try {
          const { url } = await github.createRepo(slug(project.name), { private: true, cwd: env.repoDir });
          project = store.patch('projects', project.id, { repo: url });
          await git.disablePush(env.repoDir);
          say(at, 'shipper', 'deploy', 1, `I created the private repository ${url}.`);
        } catch (e) { say(at, 'shipper', 'deploy', 1, `I could not create the GitHub repository: ${msg(e)}`); }
      }
      if (await git.hasRemote(env.repoDir)) {
        try { await git.push(env.wt, task.branch!); } catch (e) { return { t: 'fail', reason: `The push of ${task.branch} failed.\n${msg(e)}` }; }
        // gh only knows remotes it can reach, so a repo on this machine gets a branch and no pull request.
        if (git.isRemoteUrl(project.repo) && await github.available().catch(() => false)) {
          try {
            const pr = await github.upsertPr({ cwd: env.wt, branch: task.branch!, base: ctxOf(id).base, title: reply.title, body: reply.body });
            store.patch('tasks', id, { pr: pr.url });
            setCtx(id, { prNumber: pr.number });
          } catch (e) { say(at, 'shipper', 'deploy', 1, `I pushed the branch but could not open the pull request: ${msg(e)}`); }
        }
      } else say(at, 'shipper', 'deploy', 2, 'This repository has no remote, so the branch stays local.');
      if (project.deploy.provider !== 'none') {
        const { res } = await deploy(task, project, 'preview', env.wt, task.branch!);
        if (!res.ok && res.id === null) {
          deployQuestion(task, res.note);
          say(at, 'shipper', 'handoff', 1, `${reply.headline} There is no preview: the deploy settings need fixing.`);
          return { t: 'pass' };
        }
        if (!res.ok) return { t: 'fail', reason: `The preview deploy failed: ${res.note}` };
        store.patch('tasks', id, { preview: res.url });
      }
      say(at, 'shipper', 'handoff', 1, reply.headline);
      return { t: 'pass' };
    },

    async qa(task, env, slot, step) {
      const id = task.id;
      const shots = path.join(dataDir, 'shots', id.toLowerCase());
      const { reply } = await ask('qa', task, { cwd: env.wt, signal: slot.ac.signal, step, prompt: `${brief(task)}${part('Preview', T(id).preview ?? '')}\n\n## Your job\nCheck every acceptance criterion against the result, in the running app when there is a preview. Give evidence for each one: command output, a file and line, or a screenshot. Answer "unverified" when you could not check it. Save screenshots under ${shots}. You report only: change nothing.` });
      const criteria = task.criteria.map((c, i) => {
        const r = reply.criteria.find(x => x.text.trim() === c.text.trim()) ?? reply.criteria[i];
        return r ? { text: c.text, met: r.met === 'unverified' ? null : r.met, evidence: r.evidence } : c;
      });
      store.patch('tasks', id, { criteria });
      const saved: { label: string; url: string }[] = [];
      for (const file of reply.screenshots) {
        const src = path.resolve(env.wt, file);
        // The reply only names files. Pictures from the worktree or the shots folder are served, never any other file on the host.
        if (!/\.(png|jpe?g|webp|gif)$/i.test(src) || !(inside(env.wt, src) || inside(shots, src)) || !existsSync(src)) continue;
        mkdirSync(shots, { recursive: true });
        if (path.dirname(src) !== shots) copyFileSync(src, path.join(shots, path.basename(src)));
        saved.push({ label: path.basename(src).replace(/\.\w+$/, ''), url: `/shots/${id.toLowerCase()}/${path.basename(src)}` });
      }
      if (saved.length) store.setArtifacts(id, { shots: saved });
      // Only now: a screenshot saved inside the worktree must be copied before the worktree is cleaned.
      await tidy(task, env);
      say(atTask(task), 'qa', 'verdict', 1, reply.headline);
      const unmet = criteria.filter(c => c.met === false);
      return unmet.length ? { t: 'fail', reason: `QA found ${unmet.length} acceptance ${unmet.length === 1 ? 'criterion' : 'criteria'} not met.\n${list(unmet.map(c => `${c.text}: ${c.evidence}`))}` } : { t: 'pass' };
    },
  };

  // ---------------------------------------------------------------- shipping

  async function deploy(task: Task | null, project: Project, env: DeployEnv, cwd: string, branch: string) {
    const at: At = task ? atTask(task, 'shipper') : { projectId: project.id, taskId: null, round: null, stage: 'shipper' };
    const provider = project.deploy.provider;
    const dctx: DeployCtx = {
      project, cwd, branch, env, sha: await git.head(cwd),
      // Decrypted here, used here. They never enter a runner's prompt or environment.
      secrets: credsFor(secrets, project.id, provider),
      log: l => { say(at, 'shipper', 'deploy', 3, l); },
    };
    let res: DeployResult;
    try {
      const p = deployer.provider(provider);
      const key = `setup:${project.id}:${provider}`;
      // One-time create or link of the remote project (Vercel, Amplify), before the first deploy.
      if (p.setup && !store.kv.get(key)) {
        const made = await p.setup(dctx);
        store.kv.set(key, true);
        say(at, 'shipper', 'deploy', 1, made.note);
      }
      res = await p.deploy(dctx);
    } catch (e) { res = { ok: false, url: null, id: null, note: msg(e) }; }
    const previous = store.deploys(project.id).filter(r => r.env === env && r.ok).at(-1) ?? null;
    store.addDeploy({ projectId: project.id, taskId: task?.id ?? null, ts: Date.now(), env, ok: res.ok, url: res.url, id: res.id, sha: dctx.sha, note: res.note });
    say(at, 'shipper', 'deploy', 1, res.ok ? `The ${env} deploy is live${res.url ? ` at ${res.url}` : ''}.` : `The ${env} deploy failed: ${first(res.note)}`);
    return { res, dctx, previous };
  }

  /** The base branch's commit, and after a merge the one commit to revert: set only when the merge is the single new commit on top. */
  const tip = (repoDir: string, base: string) => git.git(repoDir, ['rev-parse', base]).catch(() => '');
  const mergeOn = async (repoDir: string, base: string, before: string) => {
    const sha = await tip(repoDir, base);
    return sha && sha !== before && await tip(repoDir, `${sha}^1`) === before ? sha : null;
  };

  /**
   * Deploys production from the base branch and checks health. A failed check puts the previous version back
   * and reverts `merge` on the base branch, so the branch matches what is live. `reverted` is that revert commit.
   */
  async function release(task: Task | null, project: Project, repoDir: string, base: string, merge: string | null): Promise<{ ok: boolean; reason: string; reverted?: string }> {
    if (project.deploy.provider === 'none') return { ok: true, reason: '' };
    const at: At = task ? atTask(task, 'shipper') : { projectId: project.id, taskId: null, round: null, stage: 'shipper' };
    const { res, dctx, previous } = await deploy(task, project, 'production', repoDir, base);
    if (!res.ok) { store.patch('projects', project.id, { health: 'failed' }); return { ok: false, reason: `The production deploy failed: ${res.note}` }; }
    const url = project.deploy.config.healthUrl || project.url || res.url;
    if (url) {
      const h = await deployer.checkHealth(url, deps.healthTimeoutMs ?? 120_000);
      if (!h.ok) {
        let back: DeployResult;
        try { back = await deployer.provider(project.deploy.provider).rollback(dctx, { id: previous?.id ?? null, sha: previous?.sha ?? null }); } catch (e) { back = { ok: false, url: null, id: null, note: msg(e) }; }
        let reverted: string | undefined, undone = `The merge is still on ${base}: Bytery could not tell which commit to revert.`;
        if (merge) {
          try {
            reverted = await git.revert(repoDir, base, merge);
            undone = `I reverted the merge on ${base}.`;
            if (await git.hasRemote(repoDir)) await git.push(repoDir, base);
          } catch (e) { undone = reverted ? `I reverted the merge on ${base} in Bytery's clone, but pushing it failed: ${msg(e)}` : `The merge is still on ${base}: ${msg(e)}`; }
        }
        if (task) sentBack(task.id, ['revert'], 'ship'); else store.bump('revert');
        store.patch('projects', project.id, { health: back.ok ? 'ok' : 'failed' });
        const why = `The production deploy failed its health check: ${url} answered ${h.status || 'nothing'}. ${back.ok ? 'The previous version is back.' : `The rollback failed too: ${back.note}`} ${undone}`;
        say(at, 'guard', 'guardrail', 1, why);
        return { ok: false, reason: `${why}\n${res.note}`, reverted };
      }
    }
    store.patch('projects', project.id, { health: 'ok', url: project.url || res.url || '' });
    return { ok: true, reason: '' };
  }

  /** The unshipped task this one is stacked on, if any. */
  const waitsOn = (id: string): string | null => { const o = ctxOf(id).onto, t = o ? store.get('tasks', o) : null; return t && t.state !== 'Done' ? t.id : null; };

  /** Removes a task for good: its run, rows and worktree. The branch stays in the clone. */
  async function deleteTask(id: string) {
    const task = store.get('tasks', id);
    if (!task) throw new UserError('No such task.', 404);
    if (shipping.has(id)) throw new UserError('This task is shipping. Wait for it to finish.', 409);
    const slot = active.get(id);
    if (slot) { slot.why = 'stop'; slot.ac.abort(); }
    while (active.has(id)) await new Promise(r => setTimeout(r, 20));
    store.removeTask(id);
    await git.removeWorktree(repoOf(task.projectId), wtOf(id)).catch(() => {});
    pump();
  }

  /** Merges the task into its base branch, then releases. */
  const ship = (task: Task, env: Env) => locked(task.projectId, async (): Promise<{ ok: boolean; reason: string }> => {
    const ctx = ctxOf(task.id), project = P(task.projectId), at = atTask(task, 'shipper');
    let merge: string | null = null;
    shipping.add(task.id);
    try {
      await git.syncBase(env.repoDir, ctx.base);
      const before = await tip(env.repoDir, ctx.base);
      if (ctx.prNumber != null) {
        await github.mergePr({ cwd: env.wt, number: ctx.prNumber });
        await git.syncBase(env.repoDir, ctx.base);
        say(at, 'shipper', 'deploy', 1, `I merged the pull request into ${ctx.base}.`);
      } else {
        // A failed release took this task's first merge out again. Git still counts those commits as merged, so the revert is undone first.
        if (ctx.reverted) { await git.revert(env.repoDir, ctx.base, ctx.reverted); setCtx(task.id, { reverted: null }); }
        const from = await tip(env.repoDir, ctx.base);
        await git.mergeLocal(env.repoDir, task.branch!, ctx.base);
        say(at, 'shipper', 'deploy', 1, `I merged ${task.branch} into ${ctx.base}.`);
        if (await git.hasRemote(env.repoDir)) await git.push(env.repoDir, ctx.base).catch(e => say(at, 'shipper', 'deploy', 2, `The merge is in Bytery's clone, but pushing ${ctx.base} to the remote failed: ${msg(e)}`));
        merge = await mergeOn(env.repoDir, ctx.base, from);
      }
      merge ??= await mergeOn(env.repoDir, ctx.base, before);
    } catch (e) {
      await git.git(env.repoDir, ['merge', '--abort']).catch(() => {});
      shipping.delete(task.id);
      return { ok: false, reason: `The merge into ${ctx.base} failed. Bring the branch up to date with ${ctx.base} and resolve the conflicts.\n${msg(e)}` };
    }
    try {
      const r = await release(task, project, env.repoDir, ctx.base, merge);
      // A squash merge of a pull request leaves no merged history behind, so only a local merge needs its revert undone later.
      if (r.reverted && ctx.prNumber == null) setCtx(task.id, { reverted: r.reverted });
      // The pull request is merged and the release failed: the next round goes on from the merged state, not against it.
      if (!r.ok && !r.reverted && merge && ctx.prNumber != null) { await git.adoptBase(env.wt, ctx.base).catch(() => {}); setCtx(task.id, { prNumber: null }); }
      if (r.ok) settle(task.id, 'ship');
      return r;
    } finally { shipping.delete(task.id); }
  });

  async function scribe(task: Task, env: Env) {
    try {
      const log = store.eventsOf(task.id, 1).slice(-40).map(e => `${e.who}: ${e.text}`);
      const { reply } = await ask('scribe', task, { cwd: env.wt, cap: 10, prompt: `${brief(task)}${part('What happened', list(log))}\n\n## Your job\nWrite the decisions this task made that a later task must know. One sentence each. Leave out anything that is not a decision. An empty list is fine.` });
      await tidy(task, env);
      addSupport(task.id, 'scribe');
      for (const text of reply.decisions) store.put('decisions', { id: `d-${randomUUID().slice(0, 8)}`, projectId: task.projectId, ts: Date.now(), text, taskId: task.id });
      say(atTask(task), 'scribe', 'line', 1, reply.headline);
    } catch (e) {
      // The record is nice to have. A scribe that fails must not undo a finished task.
      say(atTask(task), 'system', 'system', 2, `The decisions log was not updated: ${msg(e)}`);
    }
  }

  async function done(task: Task, env: Env) {
    store.patch('tasks', task.id, { state: 'Done', needs: null, paused: false });
    await git.removeWorktree(env.repoDir, env.wt).catch(() => {});
    for (const f of approvedHooks) f(T(task.id));
  }

  /** End of the line. Returns true when the task went back for another round. */
  async function finish(task: Task, env: Env): Promise<boolean> {
    const id = task.id, project = P(task.projectId), preset = presetById(task.preset);
    const ships = !preset.readOnly && lineFor(task).includes('shipper');
    await git.snapshot(env.wt, id).catch(() => {});
    // full-auto ships anything, low-risk ships Low only, before-ship and each-stage always stop in Review.
    const auto = project.autonomy === 'full-auto' || (project.autonomy === 'low-risk' && task.risk === 'Low');
    const below = waitsOn(id);
    if (ships && auto && !task.askShip && !deployTrouble(project.id) && !below) {
      const r = await ship(task, env);
      if (!r.ok) return loopBack(id, r.reason);
      say(atTask(task, 'shipper'), 'shipper', 'handoff', 1, task.risk === 'Low' ? 'Low risk, so I shipped it without asking.' : `Full auto is on, so I shipped this ${task.risk.toLowerCase()} risk change without asking.`);
      await scribe(T(id), env);
      await done(task, env);
      return false;
    }
    await scribe(T(id), env);
    setCtx(id, { verified: await git.workTree(env.wt).catch(() => null) });
    store.patch('tasks', id, { state: 'Review', needs: !ships ? null : deployTrouble(project.id) ? 'Ready. Shipping waits for the deploy settings to be fixed.' : below ? `Ready. It builds on ${below}, so ship that one first.` : null });
    say(atTask(task), 'system', 'system', 1, ships ? `${id} is ready for your review.` : `${id} is finished. Its report is in the log.`);
    store.toast(`${id} is ready for review.`);
    return false;
  }

  async function approve(id: string): Promise<Task> {
    const task = store.get('tasks', id);
    if (!task) throw new UserError('No such task.', 404);
    if (task.state !== 'Review') throw new UserError('Only a task in Review can be approved.', 409);
    if (shipping.has(id)) throw new UserError('This task is already shipping.', 409);
    const below = waitsOn(id);
    if (below) throw new UserError(`Ship ${below} first. ${id} builds on it.`, 409);
    const trouble = P(task.projectId).deploy.provider !== 'none' && deployTrouble(task.projectId);
    if (trouble) throw new UserError(`Fix the deploy settings first. ${trouble.short}`, 409);
    shipping.add(id);
    try {
      say(atTask(task), 'you', 'user', 1, 'Approved.');
      const preset = presetById(task.preset);
      const env = await prepare(task);
      // Approval is for the files the crew checked. Anything changed since then has to go through the line first.
      const checked = ctxOf(id).verified;
      if (checked && !preset.readOnly && await git.workTree(env.wt).catch(() => checked) !== checked) {
        say(atTask(task), 'guard', 'guardrail', 1, 'The files changed after the crew checked them, so this approval was not used.');
        throw new UserError('The files in this task changed after the crew checked them. Send it back so the new version is checked, then approve.', 409);
      }
      if (!preset.readOnly && lineFor(task).includes('shipper')) {
        const r = await ship(task, env);
        if (!r.ok) { loopBack(id, r.reason, true); requeue(id); return T(id); }
      }
      await done(task, env);
      return T(id);
    } finally { shipping.delete(id); }
  }

  // ---------------------------------------------------------------- the loop

  async function prepare(task: Task): Promise<Env> {
    const project = P(task.projectId);
    const repoDir = repoOf(project.id), wt = wtOf(task.id);
    await git.ensureRepo(repoDir, project.repo, project.branchMain);
    let ctx = ctxOf(task.id);
    if (!ctx.base) {
      const staging = project.branchStaging && await git.baseRef(repoDir, project.branchStaging) ? project.branchStaging : null;
      ctx = setCtx(task.id, { base: staging ?? project.branchMain });
    }
    const branch = `bytery/${task.id.toLowerCase()}`;
    // Work that is finished but not shipped yet is what the next task builds on. Without this, every task of a plan would
    // start from the same empty base and build its own copy of the app.
    if (task.round === 0 && !task.branch && !presetById(task.preset).readOnly) {
      const before = store.all('tasks').filter(t => t.projectId === project.id && t.id !== task.id && t.state === 'Review' && t.branch && !presetById(t.preset).readOnly && ctxOf(t.id).base === ctx.base)
        .sort((a, b) => a.updatedAt - b.updatedAt).at(-1);
      if (before) { ctx = setCtx(task.id, { onto: before.id }); say(atTask(task), 'system', 'system', 1, `${task.id} builds on ${before.id}, which is waiting in Review.`); }
    }
    // The diff of a stacked task is taken against the task below it, until that one has shipped.
    const below = ctx.onto ? store.get('tasks', ctx.onto) : null;
    const from = below && below.state !== 'Done' && below.branch ? below.branch : ctx.base;
    const base = await git.baseRef(repoDir, from) ?? await git.baseRef(repoDir, ctx.base) ?? 'HEAD';
    const lost = !existsSync(wt) && task.round > 0;
    await git.addWorktree(repoDir, wt, branch, base);
    // A worktree that went missing comes back from the last snapshot.
    if (lost && await git.restore(wt, task.id).catch(() => false)) say(atTask(task), 'system', 'system', 1, 'The worktree was restored from its last snapshot.');
    if (task.branch !== branch) store.patch('tasks', task.id, { branch });
    return { wt, repoDir, base };
  }

  async function loop(id: string, slot: Slot, restore: boolean) {
    let task = T(id);
    const project = P(task.projectId), preset = presetById(task.preset), line = lineFor(task);
    const env = await prepare(task);
    if (restore && await git.restore(env.wt, id).catch(() => false)) say(atTask(task), 'system', 'system', 1, 'Resumed from the last snapshot.');
    if (task.round === 0) {
      task = store.patch('tasks', id, { round: 1, at: line[0] ?? null });
      store.setArtifacts(id, { rounds: ['First pass'] });
      if (task.preset === 'review') {
        // "Review a PR": a pull request named in the intent (#123 or its URL) is fetched, so the review runs on its diff.
        const number = Number(/(?:#|\/pull\/)(\d+)\b/.exec(task.intent)?.[1]);
        const failed = !number ? 'The intent names no pull request (#123 or its URL)' : await git.checkoutPr(env.wt, number).then(() => '', e => `Pull request #${number} could not be fetched (${first(msg(e), 120)})`);
        if (!failed) await refreshDiff(task, env);
        say(atTask(task), 'system', 'system', 1, failed ? `${failed}, so this review covers the ${ctxOf(id).base} branch as it is.` : `I fetched pull request #${number}. The review runs on its diff against ${ctxOf(id).base}.`);
      }
    }
    const snap = () => git.snapshot(env.wt, id).catch(() => {});
    for (;;) {
      task = T(id);
      if (!task || task.state !== 'Running') return;
      if (task.paused) { await snap(); return; }
      slot.ac = new AbortController();
      // A steer that landed between two stages applies to the one that starts now.
      if (slot.why) slot.ac.abort();
      const ctx = ctxOf(id);
      const lead = preset.lead === 'explorer' && !ctx.leadDone;
      let out: Outcome | null = null, halt: Halt | null = null;
      try {
        if (ctx.skip) {
          setCtx(id, { skip: false });
          if (task.at) store.put('steps', { ...beginStep(task, task.at), status: 'skip' });
          out = { t: 'pass' };
        } else if (lead) { await explore(task, env, slot); out = { t: 'rerun' }; }
        else if (task.at) {
          const step = beginStep(task, task.at);
          try { out = await STAGE[task.at as Exclude<StageId, 'planner'>](task, env, slot, step); }
          finally { endStep(step.id, out?.t === 'pass' ? 'pass' : out?.t === 'fail' ? 'fail' : 'pending'); }
        }
      } catch (e) {
        if (!(e instanceof Halt)) throw e;
        halt = e;
      }
      if (lead && (out || slot.why === 'skip')) setCtx(id, { leadDone: true });
      if (!ctx.skip && !lead && out?.t === 'pass' && task.at) settle(id, task.at);
      const why = slot.why;
      slot.why = null;
      if (why || halt?.kind === 'aborted') {
        if (why === 'skip') {
          if (!out && task.at) store.patch('steps', stepId(task, task.at), { status: 'skip' });
          out = lead ? { t: 'rerun' } : { t: 'pass' };
        } else if (why === 'retry') { if (!out || out.t === 'fail') continue; }
        else if (why === 'sendback') out = { t: 'fail', reason: slot.note || 'Sent back to the Builder by you.', user: true };
        else { await snap(); if (why !== 'shutdown') block(id, 'Stopped by you'); return; }
      } else if (halt) {
        await snap();
        if (task.at) store.patch('steps', stepId(task, task.at), { status: 'fail' });
        if (halt.kind === 'budget') breach(id, 'turns'); else block(id, halt.message);
        return;
      }
      if (!out) { if (await finish(task, env)) continue; return; }   // a preset with no line stages (Explore a repo)
      if (out.t === 'wait') return;
      if (out.t === 'rerun') continue;
      if (out.t === 'fail') {
        await snap();
        // The same stage failing for the same reason: once is a nudge to rethink, three in a row stops the task.
        const sig = signature(task.at ?? '', out.reason), was = ctxOf(id).stall;
        const n = !out.user && was?.sig === sig ? was.n + 1 : 1;
        setCtx(id, { stall: { sig, n } });
        if (n >= STALL_AT) { setCtx(id, { pendingReason: out.reason }); breach(id, 'stall'); return; }
        const again = n > 1 ? `\n\nThis is the same failure as the round before, so the last fix did not work. Do not repeat it. Diagnose again: question the cause you assumed, the setup, and whether the check itself is right.` : '';
        if (!loopBack(id, out.reason + again, out.user)) return;
        continue;
      }
      const next = line[line.indexOf(task.at!) + 1] ?? null;
      if (!next) { if (await finish(T(id), env)) continue; return; }
      const pause = project.autonomy === 'each-stage';
      // A pause the user asked for during the stage must survive the handover.
      store.patch('tasks', id, { at: next, ...(pause ? { paused: true } : {}) });
      if (pause) say(atTask(task), 'system', 'system', 1, `${nameOf(task.at!)} is done. Resume to hand over to ${nameOf(next)}.`);
    }
  }

  async function run(id: string, restore = false) {
    const slot: Slot = { ac: new AbortController(), why: null, note: '' };
    active.set(id, slot);
    try { await loop(id, slot, restore); }
    catch (e) { block(id, `Bytery could not go on: ${msg(e)}`); }
    finally {
      active.delete(id);
      // A resume that arrived while the loop was winding down for a pause must not be lost.
      const t = store.get('tasks', id);
      if (t?.state === 'Running' && !t.paused && !stopping) spawn(run(id));
      if (!stopping) pump();
    }
  }

  /** Starts queued tasks: one per project, first by position, up to the concurrency cap. */
  function pump() {
    const tasks = store.all('tasks');
    const busy = new Set(tasks.filter(t => t.state === 'Running').map(t => t.projectId));
    // A task whose last run is still winding down waits for it: run() calls pump() again when it is gone.
    for (const t of tasks.filter(t => t.state === 'Queued' && !t.paused && !t.snoozed && !active.has(t.id)).sort((a, b) => a.position - b.position)) {
      if (active.size + held >= cap) break;
      if (busy.has(t.projectId)) continue;
      busy.add(t.projectId);
      store.patch('tasks', t.id, { state: 'Running', needs: null });
      spawn(run(t.id));
    }
    for (const wake of waiting.splice(0)) wake();
  }

  // ---------------------------------------------------------------- planning

  function newTask(project: Project, f: Pick<Task, 'title' | 'intent' | 'preset' | 'risk' | 'labels' | 'criteria'> & { state: Column; auto?: string | null; at?: StageId | null; needs?: string | null }): Task {
    const p = store.patch('projects', project.id, { seq: P(project.id).seq + 1 });
    const now = Date.now();
    return store.put('tasks', {
      id: `${p.key}-${p.seq}`, projectId: p.id, title: f.title, intent: f.intent, preset: f.preset, state: f.state, at: f.at ?? null, pri: 'Med', risk: f.risk, labels: f.labels,
      round: 0, turns: 0, add: null, del: null, criteria: f.criteria, branch: null, pr: null, preview: null, needs: f.needs ?? null, snoozed: null, auto: f.auto ?? null,
      paused: false, askShip: false, extraTurns: 0, support: f.auto ? ['dispatcher'] : [], position: Math.max(0, ...store.all('tasks').map(t => t.position)) + 1, createdAt: now, updatedAt: now,
    });
  }
  const landing = (project: Project): Column => (project.autonomy === 'each-stage' ? 'Planned' : 'Queued');

  /** Runs the Planner and files its tasks. `reuse` is the Inbox card that held the Planner's question. */
  async function plan(project: Project, intent: string, presetId: string | undefined, o: { auto?: string | null; reuse?: Task; answer?: string } = {}): Promise<Task[]> {
    const repoDir = repoOf(project.id);
    await git.ensureRepo(repoDir, project.repo, project.branchMain);
    const at: At = { projectId: project.id, taskId: o.reuse?.id ?? null, round: null, stage: 'planner' };
    let used = 0, said = o.answer ?? '';
    const prompt = () => [
      `You are planning work for the project "${project.name}"${project.stack ? ` (${project.stack})` : ''}. Its repository is the current directory. Read what you need, change nothing.`,
      `## Intent\n${intent}`,
      presetId && `## Preset\n${presetId}`,
      !presetId && `## Presets you can pick\n${list(PRESETS.map(p => `${p.id}: ${p.name}. ${p.out}`))}`,
      project.direction && `## Project direction\n${project.direction}`,
      said && `## Answer to your question\n${said}`,
      '## Your job\nSplit the intent into tasks that each fit one pull request, usually one. Give each task acceptance criteria a stranger could verify. Rate the risk. Ask a question only when you cannot plan without the answer, and ask at most one.',
    ].filter(Boolean).join('\n\n');
    const call = () => converse('planner', {
      prompt: prompt(), cwd: repoDir, readOnly: true, at, cap: 30, left: () => 60 - used, onTurns: n => { used += n; },
      runDir: path.join(dataDir, 'runs', `plan-${project.id}`, `${Date.now()}-${randomUUID().slice(0, 4)}`),
    });
    let { reply } = await call();
    if (reply.question && !said) {
      // The Chief of staff tries first, same as for any other agent.
      const c = reply.question;
      const chief = await converse('chief', { prompt: chiefPrompt(project, intent, 'planner', c), cwd: chatDir, readOnly: true, at, cap: 8, left: () => 20, runDir: path.join(dataDir, 'runs', `plan-${project.id}`, `${Date.now()}-chief`) }).catch(() => null);
      if (chief?.reply.answer && !chief.reply.escalate) {
        said = `Question: ${c.short}\nAnswer from the Chief of staff: ${chief.reply.answer}`;
        say(at, 'chief', 'question', 1, `I answered ${nameOf('planner')}: "${c.short}" ${chief.reply.answer}`);
        ({ reply } = await call());
      } else {
        const card = o.reuse ?? newTask(project, { title: first(intent, 100), intent, preset: presetId ?? project.defaultPreset, risk: rateRisk(intent), labels: [], criteria: [], state: 'Inbox', at: 'planner', needs: c.short, auto: o.auto });
        const q = store.put('questions', { id: `q-${randomUUID().slice(0, 8)}`, taskId: card.id, from: 'planner', short: c.short, detail: c.detail, suggestion: chief?.reply.answer ?? '', options: c.options, needsHuman: false, status: 'open', answer: null, createdAt: Date.now() });
        setCtx(card.id, { pending: { qid: q.id, kind: 'planner' }, planPreset: presetId ?? null });
        say({ ...at, taskId: card.id }, 'planner', 'question', 1, c.short);
        return [card];
      }
    }
    const preset = presetId ?? (PRESETS.some(p => p.id === reply.preset) ? reply.preset : project.defaultPreset);
    return reply.tasks.map((t, i) => {
      const risk = RISKS[Math.max(RISKS.indexOf(reply.risk), RISKS.indexOf(rateRisk(`${t.title}\n${t.criteria.join('\n')}`)))]!;
      const fields = { title: t.title, preset, risk, labels: t.labels, criteria: t.criteria.map(text => ({ text, met: null, evidence: '' })), state: landing(project), at: null, needs: null };
      const task = i === 0 && o.reuse ? store.patch('tasks', o.reuse.id, fields) : newTask(project, { ...fields, intent, auto: o.auto });
      if (presetById(preset).runs.includes('planner')) store.put('steps', { id: `${task.id}:1:planner`, taskId: task.id, round: 1, stage: 'planner', status: 'pass', turns: used, secs: 0, startedAt: Date.now(), output: null, guard: null });
      store.patch('tasks', task.id, { turns: used });
      say({ projectId: project.id, taskId: task.id, round: 1, stage: 'planner' }, 'planner', 'handoff', 1, reply.headline);
      return T(task.id);
    });
  }

  /** POST /api/projects/:id/tasks. Quick fix skips the Planner. */
  async function fileTasks(projectId: string, intent: string, presetId?: string, o: { auto?: string | null } = {}): Promise<Task[]> {
    const project = store.get('projects', projectId);
    if (!project) throw new UserError('No such project.', 404);
    if (presetId && !PRESETS.some(p => p.id === presetId)) throw new UserError(`There is no preset called "${presetId}".`);
    say({ projectId, taskId: null, round: null, stage: null }, o.auto ? 'dispatcher' : 'you', o.auto ? 'system' : 'user', 1, o.auto ? `The automation "${o.auto}" fired: ${first(intent, 120)}` : `New intent: ${first(intent, 120)}`);
    let tasks: Task[];
    if (presetId === 'quick-fix') {
      tasks = [newTask(project, { title: first(intent, 100), intent, preset: presetId, risk: rateRisk(intent), labels: [], criteria: [{ text: first(intent, 200), met: null, evidence: '' }], state: landing(project), auto: o.auto })];
    } else {
      try { tasks = await withSlot(() => plan(project, intent, presetId, o)); }
      catch (e) { throw e instanceof Halt ? new UserError(e.kind === 'budget' ? 'The Planner ran out of turns.' : e.message, 502) : e; }
    }
    pump();
    // Read again: the queue may have started one already.
    return tasks.map(t => T(t.id));
  }

  // ---------------------------------------------------------------- projects

  async function createProject(o: { name: string; desc?: string; repo?: string; intent?: string; deployProvider?: Project['deploy']['provider'] }): Promise<Project> {
    const projects = store.all('projects');
    let id = slug(o.name);
    for (let n = 2; projects.some(p => p.id === id); n++) id = `${slug(o.name)}-${n}`;
    const letters = o.name.toUpperCase().replace(/[^A-Z0-9]/g, '');
    let key = (letters.slice(0, 3) || 'TSK').padEnd(3, 'X');
    for (let n = 2; projects.some(p => p.key === key); n++) key = `${key.slice(0, 3)}${n}`;
    const repo = o.repo?.trim() ?? '';
    const repoDir = repoOf(id);
    let main = 'main';
    try {
      await git.ensureRepo(repoDir, repo, main);
      main = await git.git(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD']);
    } catch (e) {
      rmSync(repoDir, { recursive: true, force: true });
      throw new UserError(`Could not get the repository: ${msg(e)}`);
    }
    const found = detect(repoDir);
    const project = store.put('projects', {
      id, key, name: o.name, desc: o.desc ?? '', repo, stack: found.stack, branchMain: main, branchStaging: null,
      // With the fake runner the default gate is the one its "flaky" script trips, so the loop-back shows up in demos.
      gates: found.gates.length ? found.gates : runner.name === 'fake' ? [{ name: 'check', cmd: 'test ! -e .bytery-flaky' }] : [],
      budgets: { turns: 200, rounds: 100 }, autonomy: 'low-risk',
      deploy: { provider: o.deployProvider ?? 'none', config: {}, connected: false }, direction: '', criteria: [],
      defaultPreset: 'feature', url: '', health: 'unknown', seq: 0, createdAt: Date.now(),
    });
    say({ projectId: id, taskId: null, round: null, stage: null }, 'you', 'user', 1, `Created the project ${o.name}.`);
    if (!repo && o.intent) spawn(fileTasks(id, o.intent, 'new-project'));
    return project;
  }

  async function deleteProject(id: string) {
    if (!store.get('projects', id)) throw new UserError('No such project.', 404);
    const tasks = store.all('tasks').filter(t => t.projectId === id);
    for (const t of tasks) { const slot = active.get(t.id); if (slot) { slot.why = 'stop'; slot.ac.abort(); } }
    // The runs must be gone before their rows and folders are, or they write into what was just deleted.
    while (tasks.some(t => active.has(t.id) || shipping.has(t.id))) await new Promise(r => setTimeout(r, 20));
    for (const t of tasks) {
      store.removeTask(t.id);
      rmSync(wtOf(t.id), { recursive: true, force: true });
    }
    for (const k of ['decisions', 'automations'] as const) for (const r of store.all(k).filter(r => r.projectId === id)) store.remove(k, r.id);
    secrets.remove(id);
    rmSync(repoOf(id), { recursive: true, force: true });
    store.remove('projects', id);
  }

  /** Staging to main through the same gates, then a production release. */
  async function promote(id: string) {
    const project = store.get('projects', id);
    if (!project) throw new UserError('No such project.', 404);
    if (!project.branchStaging) throw new UserError('This project has no staging branch.');
    const repoDir = repoOf(id), wt = path.join(dataDir, 'worktrees', `promote-${id}`);
    const at: At = { projectId: id, taskId: null, round: null, stage: 'shipper' };
    await git.ensureRepo(repoDir, project.repo, project.branchMain);
    const staging = await git.baseRef(repoDir, project.branchStaging);
    if (!staging) throw new UserError(`The branch ${project.branchStaging} does not exist.`);
    await git.removeWorktree(repoDir, wt);
    await git.git(repoDir, ['worktree', 'add', '--detach', wt, staging]);
    try {
      for (const g of project.gates) {
        const r = await sh(g.cmd, wt, GATE_TIMEOUT, new AbortController().signal);
        say(at, 'gates', 'gate', 1, `Promote: ${g.name} ${r.code === 0 ? 'passed' : `failed with exit code ${r.code}`}.`);
        if (r.code !== 0) throw new UserError(`The gate "${g.name}" failed on ${project.branchStaging}, so nothing was promoted.\n${tail(r.output, 2000)}`, 409);
      }
    } finally { await git.removeWorktree(repoDir, wt); }
    await locked(id, async () => {
      const undo = `promote-reverted:${id}`, reverted = store.kv.get<string>(undo);
      let merge: string | null;
      try {
        await git.syncBase(repoDir, project.branchMain);
        // Same as in ship(): the revert of a failed promote is undone before staging is merged again.
        if (reverted) { await git.revert(repoDir, project.branchMain, reverted); store.kv.del(undo); }
        const before = await tip(repoDir, project.branchMain);
        await git.git(repoDir, ['checkout', '-q', project.branchMain]);
        await git.git(repoDir, ['merge', '-q', '--no-ff', '-m', `Promote ${project.branchStaging} to ${project.branchMain}`, staging]);
        merge = await mergeOn(repoDir, project.branchMain, before);
      } catch (e) {
        await git.git(repoDir, ['merge', '--abort']).catch(() => {});
        throw new UserError(`Could not merge ${project.branchStaging} into ${project.branchMain}: ${msg(e)}`, 409);
      }
      if (await git.hasRemote(repoDir)) await git.push(repoDir, project.branchMain).catch(e => say(at, 'shipper', 'deploy', 2, `Pushing ${project.branchMain} failed: ${msg(e)}`));
      say(at, 'shipper', 'deploy', 1, `I promoted ${project.branchStaging} to ${project.branchMain}.`);
      const r = await release(null, project, repoDir, project.branchMain, merge);
      if (r.reverted) store.kv.set(undo, r.reverted);
      if (!r.ok) throw new UserError(r.reason, 502);
    });
  }

  // ---------------------------------------------------------------- steering

  function sendBack(id: string, note: string, who: Who = 'you'): Task {
    const task = store.get('tasks', id);
    if (!task) throw new UserError('No such task.', 404);
    if (task.state === 'Inbox' || task.round === 0) throw new UserError('This task has not run yet.', 409);
    if (shipping.has(id)) throw new UserError('This task is shipping. Wait for it to finish.', 409);
    const slot = active.get(id);
    if (who !== 'you') say(atTask(task), who, 'handoff', 1, note);
    if (slot && task.state === 'Running') { slot.why = 'sendback'; slot.note = note; slot.ac.abort(); return T(id); }
    // Only the user starts a round past the round limit. Autopilot stops at it, with the usual question.
    if (loopBack(id, note, who === 'you')) requeue(id);
    return T(id);
  }

  function steer(id: string, how: SteerAction): Task {
    const task = store.get('tasks', id);
    if (!task) throw new UserError('No such task.', 404);
    if (shipping.has(id) && ['stop', 'skip', 'retry', 'sendback'].includes(how)) throw new UserError('This task is shipping. Wait for it to finish.', 409);
    const slot = active.get(id);
    const interrupt = (why: NonNullable<Slot['why']>) => { slot!.why = why; slot!.ac.abort(); };
    const label: Record<SteerAction, string> = { pause: 'Paused', resume: 'Resumed', stop: 'Stopped', skip: 'Skipped this stage', retry: 'Retried this stage', sendback: 'Sent back to the Builder', budget: 'Raised the budget by 60 turns', askship: task.askShip ? 'Shipping no longer waits for you' : 'Will ask before shipping' };
    say(atTask(task), 'you', 'user', 1, `${label[how]}.`);
    switch (how) {
      case 'pause': store.patch('tasks', id, { paused: true }); break;
      case 'resume':
        store.patch('tasks', id, { paused: false });
        if (task.state === 'Blocked') requeue(id);
        else if (task.state === 'Running' && !slot) spawn(run(id));
        else pump();
        break;
      case 'stop':
        if (slot) interrupt('stop');
        else if (task.state === 'Running' || task.state === 'Queued') block(id, 'Stopped by you');
        break;
      case 'skip':
        if (slot) interrupt('skip');
        else if (task.round > 0) { setCtx(id, { skip: true, pending: null }); requeue(id); }
        break;
      case 'retry':
        if (slot) interrupt('retry');
        else if (task.round > 0) { setCtx(id, { pending: null }); requeue(id); }
        break;
      case 'sendback': return sendBack(id, 'Sent back to the Builder by you.');
      case 'budget': {
        store.patch('tasks', id, { extraTurns: task.extraTurns + 60 });
        const ctx = ctxOf(id);
        const q = ctx.pending?.kind === 'turns' ? store.get('questions', ctx.pending.qid) : null;
        if (q?.status === 'open') { store.put('questions', { ...q, status: 'answered', answer: BUDGET_OPTIONS[0]! }); setCtx(id, { pending: null }); requeue(id); }
        break;
      }
      case 'askship': store.patch('tasks', id, { askShip: !task.askShip }); break;
    }
    return T(id);
  }

  /** PATCH /api/tasks/:id: board moves and card fields. */
  function moveTask(id: string, p: Partial<Pick<Task, 'state' | 'position' | 'snoozed' | 'pri' | 'title'>>): Task {
    const task = store.get('tasks', id);
    if (!task) throw new UserError('No such task.', 404);
    if (p.state && p.state !== task.state) {
      if (active.has(id) || shipping.has(id) || task.state === 'Running') throw new UserError('Stop the task before you move it.', 409);
      if (p.state === 'Running') throw new UserError('Move the task to Queued. The queue starts it.');
    }
    if (p.snoozed) {
      // Stored as an ISO time. A label that is not a time ("until tomorrow") means tomorrow at 08:00.
      const at = new Date(p.snoozed);
      if (Number.isNaN(at.getTime())) { at.setTime(Date.now() + DAY); at.setHours(8, 0, 0, 0); }
      p = { ...p, snoozed: at.toISOString() };
    }
    const next = store.patch('tasks', id, p);
    pump();
    return next;
  }

  function detail(id: string): TaskDetail {
    const task = store.get('tasks', id);
    if (!task) throw new UserError('No such task.', 404);
    return { task, steps: store.stepsOf(id), events: store.eventsOf(id), diff: store.kv.get<string>(`ctx:${id}:diff`) ?? '', ...store.artifacts(id) };
  }

  return {
    fileTasks, createProject, deleteProject, deleteTask, promote, steer, sendBack, approve, answer, dismiss, settingsChanged, triage, moveTask, detail, pump, repoOf, wtOf, withSlot,
    /** Free-form model call for the chat sidebar. */
    runAgent,
    /** Called once a day by the automations loop. Level 3 detail and run folders are kept for 30 days after the work is over. */
    housekeep(now = Date.now()): number {
      const cutoff = now - 30 * DAY, runs = path.join(dataDir, 'runs');
      const live = new Set(store.all('tasks').filter(t => t.state !== 'Done').map(t => t.id.toLowerCase()));
      for (const name of existsSync(runs) ? readdirSync(runs) : []) {
        // runs/chat and runs/plan-<project> hold one folder per call, the rest are one folder per task.
        const dirs = name === 'chat' || name.startsWith('plan-') ? readdirSync(path.join(runs, name)).map(n => path.join(runs, name, n)) : live.has(name) ? [] : [path.join(runs, name)];
        for (const dir of dirs) if (statSync(dir).mtimeMs < cutoff) rmSync(dir, { recursive: true, force: true });
      }
      return store.pruneDetail(cutoff);
    },
    onApproved(f: (task: Task) => void) { approvedHooks.push(f); },
    /** On server start: whatever was Running goes on from its last snapshot, at the stage it was on. */
    recover() {
      for (const t of store.all('tasks').filter(t => t.state === 'Running' && !t.paused)) spawn(run(t.id, true));
      // Tasks an earlier version stopped on the deploy question go on; it no longer stops tasks.
      for (const t of store.all('tasks')) if ((ctxOf(t.id).pending?.kind as string) === 'deploy') { setCtx(t.id, { pending: null }); if (t.state === 'Blocked') store.patch('tasks', t.id, { state: 'Queued', needs: null }); }
      // A task left waiting on a question that was dismissed before dismissing moved tasks on.
      for (const q of store.all('questions').filter(q => q.status === 'dismissed')) if (waitingOn(q.id).length) dismiss(q.id);
      // Every task is rated from the diff it kept, so a change to the rating rules reaches old tasks too.
      for (const t of store.all('tasks')) {
        const text = store.kv.get<string>(`ctx:${t.id}:diff`);
        if (!text) continue;
        const rated = rateDiff({ text, files: [...text.matchAll(/^\+\+\+ b\/(.+)$/gm)].map(m => m[1]!), add: t.add ?? 0, del: t.del ?? 0 });
        if (rated.risk !== t.risk || rated.why !== t.riskWhy) store.patch('tasks', t.id, { risk: rated.risk, riskWhy: rated.why });
      }
      pump();
    },
    /** Resolves when no task is running and no background work is left. Tests wait on this. */
    async idle() { while (jobs.size) await Promise.allSettled([...jobs]); },
    /** Stops every run. Used on shutdown; the tasks stay Running in the store and recover() picks them up. */
    async shutdown() {
      stopping = true;
      for (const wake of waiting.splice(0)) wake();
      for (const slot of active.values()) { slot.why = 'shutdown'; slot.ac.abort(); }
      while (jobs.size) await Promise.allSettled([...jobs]);
    },
  };
}
