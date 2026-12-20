/** The single write path. Every write persists the row and publishes a ServerMessage on the bus. */
import { DEFAULT_AGENTS, GUARDRAIL_DEFS, SUGGESTED_SKILLS } from '@bytery/core';
import type {
  Agent, Automation, Autopilot, ByteryEvent, ChatMessage, Decision, EvalCase, EvalState, Guardrail, Project, Question,
  ServerMessage, Skill, Snapshot, Step, Task, TaskDetail,
} from '@bytery/core';
import { openDb } from './db.ts';

export interface Entities {
  agents: Agent; projects: Project; tasks: Task; steps: Step; questions: Question; decisions: Decision;
  guardrails: Guardrail; automations: Automation; autopilot: Autopilot; skills: Skill; chat: ChatMessage;
}
export type Kind = keyof Entities;
/** `handledComments`: pull request review comments autopilot already sent to the Builder. */
export type Artifacts = Pick<TaskDetail, 'findings' | 'guide' | 'shots' | 'rounds'> & { handledComments?: number[] };
export interface DeployRecord { projectId: string; taskId: string | null; ts: number; env: string; ok: boolean; url: string | null; id: string | null; sha: string; note: string }
export type EvalSeed = Pick<EvalCase, 'id' | 'name' | 'tests' | 'kind'>;
export type Store = ReturnType<typeof createStore>;

const AUTOPILOT: Autopilot[] = [
  { id: 'checks', name: 'Fix failing checks on open PRs', on: false, lastNote: '' },
  { id: 'conflicts', name: 'Resolve merge conflicts', on: false, lastNote: '' },
  { id: 'comments', name: 'Address review comments', on: false, lastNote: '' },
];
const EVENT_CAP = 300;
const CHAT_CAP = 200;
const DAY = 86_400_000;

export function createStore(file: string, evalSeeds: EvalSeed[] = []) {
  const db = openDb(file);
  // Every statement is prepared once and reused.
  const stmts = new Map<string, ReturnType<typeof db.prepare>>();
  const q = (sql: string) => { let s = stmts.get(sql); if (!s) stmts.set(sql, s = db.prepare(sql)); return s; };
  const subs = new Set<(m: ServerMessage) => void>();
  const publish = (m: ServerMessage) => { for (const f of subs) f(m); };
  const parse = <T>(rows: unknown[]): T[] => (rows as { data: string }[]).map(r => JSON.parse(r.data) as T);

  const kv = {
    get<T>(key: string): T | null {
      const r = q('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
      return r ? JSON.parse(r.value) as T : null;
    },
    set(key: string, value: unknown) {
      q('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
    },
    del(prefix: string) { q("DELETE FROM kv WHERE key = ? OR key LIKE ? || ':%'").run(prefix, prefix); },
  };

  const all = <K extends Kind>(k: K): Entities[K][] => parse(q(`SELECT data FROM ${k} ORDER BY rowid`).all());
  const get = <K extends Kind>(k: K, id: string): Entities[K] | null => {
    const r = q(`SELECT data FROM ${k} WHERE id = ?`).get(id) as { data: string } | undefined;
    return r ? JSON.parse(r.data) : null;
  };
  const put = <K extends Kind>(k: K, v: Entities[K]): Entities[K] => {
    q(`INSERT INTO ${k} (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`).run(v.id, JSON.stringify(v));
    publish({ t: 'upsert', k, v: v as unknown as { id: string } & Record<string, unknown> });
    return v;
  };
  const patch = <K extends Kind>(k: K, id: string, p: Partial<Entities[K]>): Entities[K] => {
    const cur = get(k, id);
    if (!cur) throw new Error(`No ${k} row with id ${id}`);
    const next = { ...cur, ...p, id: cur.id };
    if (k === 'tasks') (next as unknown as Task).updatedAt = Date.now();
    return put(k, next);
  };
  const remove = (k: Kind, id: string) => {
    if (q(`DELETE FROM ${k} WHERE id = ?`).run(id).changes) publish({ t: 'remove', k, id });
  };

  const stepsOf = (...taskIds: string[]): Step[] => parse(q("SELECT data FROM steps WHERE json_extract(data, '$.taskId') IN (SELECT value FROM json_each(?)) ORDER BY rowid").all(JSON.stringify(taskIds)));
  const toEvent = (r: { id: number; data: string }): ByteryEvent => ({ ...JSON.parse(r.data), id: r.id });
  const event = (e: Omit<ByteryEvent, 'id' | 'ts'> & { ts?: number }): ByteryEvent => {
    const row = { ...e, ts: e.ts ?? Date.now() };
    const { lastInsertRowid } = q('INSERT INTO events (ts, task_id, data) VALUES (?, ?, ?)').run(row.ts, row.taskId, JSON.stringify(row));
    const full: ByteryEvent = { ...row, id: Number(lastInsertRowid) };
    publish({ t: 'event', e: full });
    return full;
  };
  /** A task's log up to a level: 1 is headlines only, 3 is everything. */
  const eventsOf = (taskId: string, lvl = 3): ByteryEvent[] => ((lvl >= 3
    ? q('SELECT id, data FROM events WHERE task_id = ? ORDER BY id').all(taskId)
    : q("SELECT id, data FROM events WHERE task_id = ? AND json_extract(data, '$.lvl') <= ? ORDER BY id").all(taskId, lvl)) as { id: number; data: string }[]).map(toEvent);
  const recentEvents = (n = EVENT_CAP): ByteryEvent[] => (q('SELECT id, data FROM events ORDER BY id DESC LIMIT ?').all(n) as { id: number; data: string }[]).map(toEvent).reverse();

  const artifacts = (taskId: string): Artifacts => {
    const r = q('SELECT data FROM artifacts WHERE task_id = ?').get(taskId) as { data: string } | undefined;
    return r ? JSON.parse(r.data) : { findings: null, guide: null, shots: [], rounds: [] };
  };
  const setArtifacts = (taskId: string, p: Partial<Artifacts>): Artifacts => {
    const next = { ...artifacts(taskId), ...p };
    q('INSERT INTO artifacts (task_id, data) VALUES (?, ?) ON CONFLICT(task_id) DO UPDATE SET data = excluded.data').run(taskId, JSON.stringify(next));
    return next;
  };

  const evals = (): EvalState => kv.get<EvalState>('evals') ?? { running: false, progress: 0, lastTs: null, cases: [] };
  const setEvals = (v: EvalState): EvalState => { kv.set('evals', v); publish({ t: 'evals', v }); return v; };

  // Seed on first start. Later starts only add rows that are new in code (a new guardrail, a new eval case).
  const seed = <K extends Kind>(k: K, rows: Entities[K][]) => {
    const ins = q(`INSERT OR IGNORE INTO ${k} (id, data) VALUES (?, ?)`);
    for (const r of rows) ins.run(r.id, JSON.stringify(r));
  };
  seed('agents', DEFAULT_AGENTS);
  // Who an agent is (name, machine, role) follows the code. Its soul, model and skills stay as the user left them.
  for (const d of DEFAULT_AGENTS) {
    const cur = get('agents', d.id);
    if (!cur || (cur.name === d.name && cur.machine === d.machine && cur.role === d.role)) continue;
    const heading = `# ${cur.name}, ${cur.role}`;
    put('agents', { ...cur, name: d.name, machine: d.machine, role: d.role, hue: d.hue, line: d.line, soul: cur.soul.startsWith(heading) ? `# ${d.name}, ${d.role}${cur.soul.slice(heading.length)}` : cur.soul });
  }
  seed('guardrails', GUARDRAIL_DEFS.map(g => ({ ...g, on: true, fired: 0, acted: 0, lastTs: null })));
  seed('skills', SUGGESTED_SKILLS);
  seed('autopilot', AUTOPILOT);
  {
    const cur = evals();
    const known = new Map(cur.cases.map(c => [c.id, c]));
    // A crash mid-run must not leave the suite stuck on "running".
    kv.set('evals', { ...cur, running: false, cases: evalSeeds.map(s => ({ prev: null, now: null, turns: 0, note: '', ...known.get(s.id), ...s })) });
  }

  return {
    kv, all, get, put, patch, remove, stepsOf, event, eventsOf, recentEvents, artifacts, setArtifacts, evals, setEvals,
    subscribe(f: (m: ServerMessage) => void) { subs.add(f); return () => { subs.delete(f); }; },
    toast(text: string) { publish({ t: 'toast', text }); },
    /** Counts a guardrail trigger. */
    bump(id: string) {
      const g = get('guardrails', id);
      if (g) put('guardrails', { ...g, fired: g.fired + 1, lastTs: Date.now() });
    },
    /** Counts a trigger that led to a fix. */
    acted(id: string) {
      const g = get('guardrails', id);
      if (g) put('guardrails', { ...g, acted: g.acted + 1 });
    },
    /**
     * Deletes level 3 events (tool calls, raw output) older than `before`, except those of tasks still in work.
     * Headlines and key exchanges stay for good.
     */
    pruneDetail(before: number): number {
      return Number(q("DELETE FROM events WHERE json_extract(data, '$.lvl') = 3 AND ts < ? AND (task_id IS NULL OR task_id NOT IN (SELECT id FROM tasks WHERE json_extract(data, '$.state') != 'Done'))").run(before).changes);
    },
    disabledGuardrails: () => all('guardrails').filter(g => !g.on).map(g => g.id),
    addDeploy(d: DeployRecord) { q('INSERT INTO deploys (project_id, ts, data) VALUES (?, ?, ?)').run(d.projectId, d.ts, JSON.stringify(d)); },
    deploys: (projectId: string): DeployRecord[] => parse(q('SELECT data FROM deploys WHERE project_id = ? ORDER BY id').all(projectId)),
    /** Removes a task and everything hanging off it. Events stay: the log is append-only. */
    removeTask(id: string) {
      for (const s of stepsOf(id)) remove('steps', s.id);
      for (const q of all('questions').filter(q => q.taskId === id)) remove('questions', q.id);
      q('DELETE FROM artifacts WHERE task_id = ?').run(id);
      kv.del(`ctx:${id}`);
      remove('tasks', id);
    },
    snapshot(meta: Snapshot['meta']): Snapshot {
      const tasks = all('tasks').sort((a, b) => a.position - b.position);
      const live = tasks.filter(t => t.state !== 'Done' || t.updatedAt > Date.now() - DAY).map(t => t.id);
      return {
        agents: all('agents'), projects: all('projects'), tasks, steps: stepsOf(...live),
        questions: all('questions'), decisions: all('decisions'), guardrails: all('guardrails'), automations: all('automations'),
        autopilot: all('autopilot'), skills: all('skills'), evals: evals(),
        chat: parse<ChatMessage>(q('SELECT data FROM chat ORDER BY rowid DESC LIMIT ?').all(CHAT_CAP)).reverse(), events: recentEvents(), meta,
      };
    },
    close() { db.close(); },
  };
}
