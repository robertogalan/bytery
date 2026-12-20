/** The single write path. Every write persists the row and publishes a ServerMessage on the bus. */
import { DEFAULT_AGENTS, GUARDRAIL_DEFS, SUGGESTED_SKILLS } from '@bytery/core';
import type {
  Agent, Automation, Autopilot, ByteryEvent, ChatMessage, Decision, EvalCase, EvalState, Guardrail, Project, Question,
  ServerMessage, Skill, Snapshot, Step, Task, TaskDetail,
} from '@bytery/core';
import { ENTITY_KINDS, openDb } from './db.ts';

export interface Entities {
  agents: Agent; projects: Project; tasks: Task; steps: Step; questions: Question; decisions: Decision;
  guardrails: Guardrail; automations: Automation; autopilot: Autopilot; skills: Skill; chat: ChatMessage;
}
export type Kind = keyof Entities;
export type Artifacts = Pick<TaskDetail, 'findings' | 'guide' | 'shots' | 'rounds'>;
export interface DeployRecord { projectId: string; taskId: string | null; ts: number; env: string; ok: boolean; url: string | null; id: string | null; sha: string; note: string }
export type EvalSeed = Pick<EvalCase, 'id' | 'name' | 'tests' | 'kind'>;
export type Store = ReturnType<typeof createStore>;

const AUTOPILOT: Autopilot[] = [
  { id: 'checks', name: 'Fix failing checks on open PRs', on: false, lastNote: '' },
  { id: 'conflicts', name: 'Resolve merge conflicts', on: false, lastNote: '' },
  { id: 'comments', name: 'Address review comments', on: false, lastNote: '' },
];
const EVENT_CAP = 300;
const DAY = 86_400_000;

export function createStore(file: string, evalSeeds: EvalSeed[] = []) {
  const db = openDb(file);
  const subs = new Set<(m: ServerMessage) => void>();
  const publish = (m: ServerMessage) => { for (const f of subs) f(m); };
  const parse = <T>(rows: unknown[]): T[] => (rows as { data: string }[]).map(r => JSON.parse(r.data) as T);

  const kv = {
    get<T>(key: string): T | null {
      const r = db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
      return r ? JSON.parse(r.value) as T : null;
    },
    set(key: string, value: unknown) {
      db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
    },
    del(prefix: string) { db.prepare("DELETE FROM kv WHERE key = ? OR key LIKE ? || ':%'").run(prefix, prefix); },
  };

  const all = <K extends Kind>(k: K): Entities[K][] => parse(db.prepare(`SELECT data FROM ${k} ORDER BY rowid`).all());
  const get = <K extends Kind>(k: K, id: string): Entities[K] | null => {
    const r = db.prepare(`SELECT data FROM ${k} WHERE id = ?`).get(id) as { data: string } | undefined;
    return r ? JSON.parse(r.data) : null;
  };
  const put = <K extends Kind>(k: K, v: Entities[K]): Entities[K] => {
    db.prepare(`INSERT INTO ${k} (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`).run(v.id, JSON.stringify(v));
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
    if (db.prepare(`DELETE FROM ${k} WHERE id = ?`).run(id).changes) publish({ t: 'remove', k, id });
  };

  const stepsOf = (taskId: string): Step[] => parse(db.prepare("SELECT data FROM steps WHERE json_extract(data, '$.taskId') = ? ORDER BY rowid").all(taskId));
  const toEvent = (r: { id: number; data: string }): ByteryEvent => ({ ...JSON.parse(r.data), id: r.id });
  const event = (e: Omit<ByteryEvent, 'id' | 'ts'> & { ts?: number }): ByteryEvent => {
    const row = { ...e, ts: e.ts ?? Date.now() };
    const { lastInsertRowid } = db.prepare('INSERT INTO events (ts, task_id, data) VALUES (?, ?, ?)').run(row.ts, row.taskId, JSON.stringify(row));
    const full: ByteryEvent = { ...row, id: Number(lastInsertRowid) };
    publish({ t: 'event', e: full });
    return full;
  };
  const eventsOf = (taskId: string): ByteryEvent[] => (db.prepare('SELECT id, data FROM events WHERE task_id = ? ORDER BY id').all(taskId) as { id: number; data: string }[]).map(toEvent);
  const recentEvents = (n = EVENT_CAP): ByteryEvent[] => (db.prepare('SELECT id, data FROM events ORDER BY id DESC LIMIT ?').all(n) as { id: number; data: string }[]).map(toEvent).reverse();

  const artifacts = (taskId: string): Artifacts => {
    const r = db.prepare('SELECT data FROM artifacts WHERE task_id = ?').get(taskId) as { data: string } | undefined;
    return r ? JSON.parse(r.data) : { findings: null, guide: null, shots: [], rounds: [] };
  };
  const setArtifacts = (taskId: string, p: Partial<Artifacts>): Artifacts => {
    const next = { ...artifacts(taskId), ...p };
    db.prepare('INSERT INTO artifacts (task_id, data) VALUES (?, ?) ON CONFLICT(task_id) DO UPDATE SET data = excluded.data').run(taskId, JSON.stringify(next));
    return next;
  };

  const evals = (): EvalState => kv.get<EvalState>('evals') ?? { running: false, progress: 0, lastTs: null, cases: [] };
  const setEvals = (v: EvalState): EvalState => { kv.set('evals', v); publish({ t: 'evals', v }); return v; };

  // Seed on first start. Later starts only add rows that are new in code (a new guardrail, a new eval case).
  const seed = <K extends Kind>(k: K, rows: Entities[K][]) => {
    const ins = db.prepare(`INSERT OR IGNORE INTO ${k} (id, data) VALUES (?, ?)`);
    for (const r of rows) ins.run(r.id, JSON.stringify(r));
  };
  seed('agents', DEFAULT_AGENTS);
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
    /** Counts a guardrail trigger. `acted` marks a trigger that led to a fix. */
    bump(id: string, acted = false) {
      const g = get('guardrails', id);
      if (g) put('guardrails', { ...g, fired: g.fired + 1, acted: g.acted + (acted ? 1 : 0), lastTs: Date.now() });
    },
    disabledGuardrails: () => all('guardrails').filter(g => !g.on).map(g => g.id),
    addDeploy(d: DeployRecord) { db.prepare('INSERT INTO deploys (project_id, ts, data) VALUES (?, ?, ?)').run(d.projectId, d.ts, JSON.stringify(d)); },
    deploys: (projectId: string): DeployRecord[] => parse(db.prepare('SELECT data FROM deploys WHERE project_id = ? ORDER BY id').all(projectId)),
    /** Removes a task and everything hanging off it. Events stay: the log is append-only. */
    removeTask(id: string) {
      for (const s of stepsOf(id)) remove('steps', s.id);
      for (const q of all('questions').filter(q => q.taskId === id)) remove('questions', q.id);
      db.prepare('DELETE FROM artifacts WHERE task_id = ?').run(id);
      kv.del(`ctx:${id}`);
      remove('tasks', id);
    },
    snapshot(meta: Snapshot['meta']): Snapshot {
      const tasks = all('tasks').sort((a, b) => a.position - b.position);
      const live = new Set(tasks.filter(t => t.state !== 'Done' || t.updatedAt > Date.now() - DAY).map(t => t.id));
      return {
        agents: all('agents'), projects: all('projects'), tasks, steps: all('steps').filter(s => live.has(s.taskId)),
        questions: all('questions'), decisions: all('decisions'), guardrails: all('guardrails'), automations: all('automations'),
        autopilot: all('autopilot'), skills: all('skills'), evals: evals(), chat: all('chat'), events: recentEvents(), meta,
      };
    },
    close() { db.close(); },
  };
}

export { ENTITY_KINDS };
