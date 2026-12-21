/**
 * Two ways to reach a Bytery server. `liveTransport` talks to the real one. `demoTransport` replays a
 * recording on a timer and answers requests from its own copy of the state, so every button still works.
 */
import type {
  Agent, Automation, ByteryEvent, EntityKind, ChatMessage, Project, Question, ServerMessage, Snapshot, Step, Task, TaskDetail,
} from './core.ts';
import { applyToSnapshot, type Conn } from './store.ts';

export interface Transport {
  connect(onMessage: (m: ServerMessage) => void, onStatus?: (c: Conn) => void): void;
  request<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  /** Demo only: start the recorded run again from its first handoff. */
  replay?(): void;
}

/* ---------- live ---------- */
function liveTransport(): Transport {
  let ws: WebSocket | null = null, tries = 0, onMsg: (m: ServerMessage) => void = () => {}, onStat: (c: Conn) => void = () => {};
  function open() {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.onopen = () => { tries = 0; onStat('open'); };
    ws.onmessage = e => { try { onMsg(JSON.parse(e.data as string) as ServerMessage); } catch { /* not ours */ } };
    ws.onclose = async () => {
      ws = null;
      // A closed socket is either a server that is away or a session that needs the password.
      const status = await fetch('/api/state', { method: 'GET', credentials: 'same-origin' }).then(r => r.status, () => 0);
      if (status === 401) { onStat('login'); return; }
      onStat('reconnecting');
      setTimeout(open, Math.min(15000, 500 * 2 ** tries++));
    };
  }
  return {
    connect(onMessage, onStatus) { onMsg = onMessage; if (onStatus) onStat = onStatus; open(); },
    async request<T>(method: string, path: string, body?: unknown) {
      const res = await fetch(path, {
        method, credentials: 'same-origin',
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }).catch(() => { throw new Error('The server did not answer. Check that Bytery is running.'); });
      const data = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
      if (path === '/api/login' && !ws) open();
      return data as T;
    },
  };
}

/* ---------- demo ---------- */
interface Recording {
  recordedAt?: number;
  taskId?: string;
  snapshot: Snapshot;
  messages: { at: number; m: ServerMessage }[];
  details: Record<string, TaskDetail>;
  /** What GET /api/providers answered when the recording was made. */
  providers?: unknown[];
}

const TS_KEYS = new Set(['ts', 'createdAt', 'updatedAt', 'lastTs', 'startedAt']);
function shiftTimes<T>(v: T, by: number): T {
  if (Array.isArray(v)) return v.map(x => shiftTimes(x, by)) as T;
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = TS_KEYS.has(k) && typeof x === 'number' ? x + by : shiftTimes(x, by);
    return o as T;
  }
  return v;
}

function chiefReply(q: string, snap: Snapshot): string {
  q = q.toLowerCase();
  const led = snap.tasks.find(t => t.id === 'LED-14');
  if (/stop|cancel/.test(q)) return 'Stopped. The branch and the last snapshot are kept.';
  if (/deploy|ship|live/.test(q)) return 'Courier ships after QA. Production on Ledger waits for your approval.';
  if (/budget|turn/.test(q)) return `LED-14 has used ${led?.turns ?? 0} of 200 turns. Only LED-10 has hit its budget.`;
  if (/why|fail/.test(q)) return 'Round 1 failed the typecheck with 2 errors. Mac fixed both in round 2.';
  return 'Noted. I passed that to the agent holding the task. This is a recording, so nothing actually runs.';
}

function demoTransport(): Transport {
  let rec: Recording, snap: Snapshot, details: Record<string, TaskDetail>;
  let emit: (m: ServerMessage) => void = () => {};
  let extra: ByteryEvent[] = [], pos = 0, next = 0, paused = false, last = 0, eid = 1e6, uid = 0;
  const speed = Math.max(0.1, Number(new URLSearchParams(location.search).get('speed')) || 1);
  const id = (p: string) => `${p}-${Date.now().toString(36)}${++uid}`;

  /** Apply to our own state, then tell the app. */
  function send(m: ServerMessage) {
    if (m.t === 'event') extra.push(m.e);
    snap = applyToSnapshot(snap, m);
    emit(m);
  }
  const up = <V extends { id: string }>(k: EntityKind, v: V) => send({ t: 'upsert', k, v: v as V & Record<string, unknown> });
  const find = <T extends { id: string }>(list: T[], rid: string, what: string): T => {
    const x = list.find(r => r.id === rid);
    if (!x) throw new Error(`No ${what} with id ${rid}.`);
    return x;
  };
  const say = (t: Task | null, o: Partial<ByteryEvent>) => send({ t: 'event', e: { id: ++eid, ts: Date.now(), projectId: t?.projectId ?? null, taskId: t?.id ?? null, round: t?.round || null, stage: null, who: 'you', kind: 'user', lvl: 1, text: '', ...o } });
  const stamp = (m: ServerMessage): ServerMessage => {
    const now = Date.now();
    if (m.t === 'event') return { ...m, e: { ...m.e, ts: now } };
    if (m.t === 'upsert') { const v = { ...m.v }; for (const k of ['updatedAt', 'lastTs', 'ts']) if (typeof v[k] === 'number') v[k] = now; return { ...m, v }; }
    return m;
  };

  function reset() {
    const by = Date.now() - (rec.recordedAt ?? Date.now());
    snap = shiftTimes(rec.snapshot, by);
    snap = { ...snap, meta: { ...snap.meta, demo: true } };
    details = shiftTimes(rec.details, by);
    extra = []; pos = 0; next = 0; paused = false; last = performance.now();
  }
  function tick() {
    const now = performance.now();
    if (!paused && document.visibilityState === 'visible') pos += (now - last) * speed;
    last = now;
    while (next < rec.messages.length && rec.messages[next]!.at <= pos) send(stamp(rec.messages[next++]!.m));
  }
  /** Jump to the start of the next stage in the recording. */
  function skipStage() {
    const k = rec.messages.findIndex((x, i) => i >= next && x.m.t === 'upsert' && x.m.k === 'steps' && (x.m.v as unknown as Step).status === 'running');
    pos = k < 0 ? (rec.messages.at(-1)?.at ?? 0) + 1 : rec.messages[k]!.at;
    tick();
  }

  function detail(taskId: string): TaskDetail {
    const task = find(snap.tasks, taskId, 'task'), base = details[taskId];
    const live = snap.steps.filter(s => s.taskId === taskId);
    const mine = extra.filter(e => e.taskId === taskId);
    if (taskId !== rec.taskId || !base) {
      return {
        task, steps: live.length ? live : base?.steps ?? [], events: [...(base?.events ?? []), ...mine], diff: base?.diff ?? '',
        findings: base?.findings ?? null, guide: base?.guide ?? null, shots: base?.shots ?? [],
        rounds: base?.rounds ?? ['First pass'],
      };
    }
    // The replayed task: only show what the run has produced so far.
    const passed = (st: string) => live.some(s => s.round === task.round && s.stage === st && s.status === 'pass');
    return {
      task, steps: live, events: mine, diff: live.some(s => s.stage === 'builder' && s.status === 'pass') ? base.diff : '',
      findings: passed('reviewer') ? base.findings : null, guide: passed('reviewer') ? base.guide : null,
      shots: passed('qa') ? base.shots : [], rounds: base.rounds.slice(0, Math.max(1, task.round)),
    };
  }

  type Body = Record<string, unknown>;
  function handle(method: string, path: string, b: Body): unknown {
    const seg = path.replace(/^\/api\//, '').split('/'), [a, rid, sub] = seg as [string, string | undefined, string | undefined];
    const key = a === 'evals' ? `${method} evals/${rid}` : `${method} ${a}${rid ? '/:id' : ''}${sub ? '/' + sub : ''}`;
    const touch = (t: Task, patch: Partial<Task>) => { const v = { ...t, ...patch, updatedAt: Date.now() }; up('tasks', v); return v; };
    switch (key) {
      case 'GET health': return { ok: true, version: snap.meta.version };
      case 'GET state': return snap;
      case 'GET providers': return rec.providers ?? [];
      case 'GET tasks/:id': return detail(rid!);
      case 'GET recording/:id': return rec;
      case 'POST login': return { ok: true };
      case 'POST projects': {
        const name = String(b.name || '').trim();
        if (!name) throw new Error('Give the project a name.');
        const pid = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || id('p');
        if (snap.projects.some(p => p.id === pid)) throw new Error(`A project called ${name} already exists.`);
        const intent = String(b.intent || ''), repo = String(b.repo || '');
        const p: Project = {
          id: pid, key: name.replace(/[^a-z]/gi, '').slice(0, 3).toUpperCase() || 'PRJ', name, desc: String(b.desc || intent.split('\n')[0] || ''),
          repo: repo || `github.com/you/${pid}`, stack: '', branchMain: 'main', branchStaging: 'staging',
          gates: [], budgets: { turns: 200, rounds: 100 }, autonomy: 'low-risk',
          deploy: { provider: (b.deployProvider as Project['deploy']['provider']) || 'vercel', config: {}, connected: false },
          direction: '', criteria: [], defaultPreset: 'feature', url: '', health: 'unknown', seq: 0, createdAt: Date.now(),
        };
        up('projects', p);
        if (!repo && intent) newTask(p, intent, 'new-project');
        return snap.projects.find(x => x.id === pid);
      }
      case 'PATCH projects/:id': { const v = { ...find(snap.projects, rid!, 'project'), ...b } as Project; up('projects', v); return v; }
      case 'DELETE projects/:id': {
        find(snap.projects, rid!, 'project');
        snap.tasks.filter(t => t.projectId === rid).forEach(t => send({ t: 'remove', k: 'tasks', id: t.id }));
        send({ t: 'remove', k: 'projects', id: rid! });
        return { ok: true };
      }
      case 'DELETE tasks/:id': snap.tasks = snap.tasks.filter(x => x.id !== rid); return { ok: true };
      case 'PUT secrets': case 'DELETE secrets/:id': return { ok: true };
      case 'POST providers/:id/check': return [{ label: 'This is a recording, so nothing was tested', ok: true }];
      case 'DELETE projects/:id/secrets': { const p = find(snap.projects, rid!, 'project'); up('projects', { ...p, deploy: { ...p.deploy, connected: false } }); return { ok: true }; }
      case 'POST providers/:id/connect': return { url: 'https://vercel.com/oauth/device' };
      case 'POST projects/:id/deploy/check': return [{ label: 'This is a recording, so nothing was tested', ok: true }];
      case 'PUT projects/:id/secrets': { const p = find(snap.projects, rid!, 'project'); up('projects', { ...p, deploy: { ...p.deploy, connected: true } }); return { ok: true }; }
      case 'POST projects/:id/promote': find(snap.projects, rid!, 'project'); return { ok: true };
      case 'POST projects/:id/tasks': {
        const intent = String(b.intent || '').trim();
        if (!intent) throw new Error('Write what you want built first.');
        return [newTask(find(snap.projects, rid!, 'project'), intent, String(b.preset || ''))];
      }
      case 'PATCH tasks/:id': return touch(find(snap.tasks, rid!, 'task'), b as Partial<Task>);
      case 'POST tasks/:id/steer': {
        const t = find(snap.tasks, rid!, 'task'), how = b.how, sim = t.id === rec.taskId;
        if (how === 'pause' || how === 'resume') { if (sim) paused = how === 'pause'; return touch(t, { paused: how === 'pause' }); }
        if (how === 'skip') { if (sim) skipStage(); return find(snap.tasks, rid!, 'task'); }
        if (how === 'stop') { if (sim) paused = true; return touch(t, { paused: true, state: 'Blocked', needs: 'Stopped by you. The branch and the last snapshot are kept.' }); }
        if (how === 'budget') return touch(t, { extraTurns: t.extraTurns + 60 });
        if (how === 'askship') return touch(t, { askShip: !t.askShip });
        if (how === 'sendback') { if (sim) paused = true; say(t, { text: 'Sent back to Mac.' }); return touch(t, { state: 'Queued', at: 'builder', round: t.round + 1 }); }
        return t;
      }
      case 'POST tasks/:id/feedback': {
        const t = find(snap.tasks, rid!, 'task'), text = String(b.text || '').trim();
        if (!text) throw new Error('Write what should change.');
        if (details[t.id]) details[t.id] = { ...details[t.id]!, rounds: [...details[t.id]!.rounds, `Your feedback: ${text}`] };
        say(t, { text: `Feedback: ${text}` });
        return touch(t, { state: 'Queued', at: 'builder', round: t.round + 1 });
      }
      case 'POST tasks/:id/approve': {
        const t = find(snap.tasks, rid!, 'task');
        say(t, { who: 'shipper', kind: 'deploy', stage: 'shipper', text: 'Approved. Merged and deployed. Health is 200.' });
        return touch(t, { state: 'Done', at: 'shipper' });
      }
      case 'POST questions/:id/answer': {
        const q = find(snap.questions, rid!, 'question');
        const answer = b.choice === 'own' ? String(b.text || '').trim() : q.options[Number(b.choice)];
        if (!answer) throw new Error('Pick an option or type your own answer.');
        const v: Question = { ...q, status: 'answered', answer };
        up('questions', v);
        const t = snap.tasks.find(x => x.id === q.taskId);
        if (t) { say(t, { text: `Answered: ${answer}` }); if (t.state === 'Blocked') touch(t, { state: 'Queued', needs: null }); }
        return v;
      }
      case 'POST questions/:id/dismiss': { const v: Question = { ...find(snap.questions, rid!, 'question'), status: 'dismissed' }; up('questions', v); return v; }
      case 'PATCH agents/:id': { const v = { ...find(snap.agents, rid!, 'agent'), ...b } as Agent; up('agents', v); return v; }
      case 'POST skills/:id/install': { const v = { ...find(snap.skills, rid!, 'skill'), installed: true, ver: 'latest' }; up('skills', v); return v; }
      case 'PATCH guardrails/:id': { const v = { ...find(snap.guardrails, rid!, 'guardrail'), on: !!b.on }; up('guardrails', v); return v; }
      case 'POST projects/:id/automations': {
        if (!String(b.name || '').trim()) throw new Error('Give the automation a name.');
        const v = { id: id('a'), projectId: rid!, on: true, lastTs: null, lastNote: '', ...b } as Automation;
        up('automations', v); return v;
      }
      case 'PATCH automations/:id': { const v = { ...find(snap.automations, rid!, 'automation'), ...b } as Automation; up('automations', v); return v; }
      case 'DELETE automations/:id': find(snap.automations, rid!, 'automation'); send({ t: 'remove', k: 'automations', id: rid! }); return { ok: true };
      case 'PATCH autopilot/:id': { const v = { ...find(snap.autopilot, rid!, 'autopilot switch'), on: !!b.on }; up('autopilot', v); return v; }
      case 'DELETE decisions/:id': find(snap.decisions, rid!, 'decision'); send({ t: 'remove', k: 'decisions', id: rid! }); return { ok: true };
      case 'POST projects/:id/decisions': {
        const text = String(b.text || '').trim();
        if (!text) throw new Error('Write the decision first.');
        const v = { id: id('d'), projectId: rid!, ts: Date.now(), text, taskId: null };
        up('decisions', v); return v;
      }
      case 'POST evals/run': {
        if (snap.evals.running) throw new Error('The suite is already running.');
        const cases = snap.evals.cases, n = cases.length;
        let k = 0;
        send({ t: 'evals', v: { ...snap.evals, running: true, progress: 0 } });
        const iv = setInterval(() => {
          k++;
          const done = k >= n;
          send({ t: 'evals', v: { running: !done, progress: k / n, lastTs: done ? Date.now() : snap.evals.lastTs, cases: done ? cases.map(c => ({ ...c, prev: c.now, now: 'pass' as const })) : cases } });
          if (done) { clearInterval(iv); emit({ t: 'toast', text: `Suite finished: ${n} of ${n} passing` }); }
        }, 280 / speed);
        return snap.evals;
      }
      case 'POST chat': {
        const text = String(b.text || '').trim();
        if (!text) throw new Error('Write a message first.');
        const m: ChatMessage = { id: id('m'), who: 'you', text, ts: Date.now() };
        up('chat', m);
        setTimeout(() => up('chat', { id: id('m'), who: 'chief', text: chiefReply(text, snap), ts: Date.now() }), 700);
        return m;
      }
      default: throw new Error(`The recording has no answer for ${method} ${path}.`);
    }
  }
  function newTask(p: Project, intent: string, preset: string): Task {
    const seq = p.seq + 1, now = Date.now();
    const t: Task = {
      id: `${p.key}-${String(seq).padStart(2, '0')}`, projectId: p.id, title: intent.length > 72 ? intent.slice(0, 70).trimEnd() + '...' : intent, intent,
      preset: preset || p.defaultPreset || 'feature', state: 'Planned', at: null, pri: 'Med', risk: 'Low', labels: [], round: 0, turns: 0, add: null, del: null,
      criteria: ['It does what the intent says', 'The existing tests still pass', 'The change is covered by a test'].map(text => ({ text, met: null, evidence: '' })),
      branch: null, pr: null, preview: null, needs: null, snoozed: null, auto: null, paused: false, askShip: false, extraTurns: 0, support: [],
      position: Math.max(0, ...snap.tasks.map(x => x.position)) + 1, createdAt: now, updatedAt: now,
    };
    up('projects', { ...p, seq });
    up('tasks', t);
    say(t, { who: 'planner', kind: 'handoff', stage: 'planner', text: `Planned 1 task with ${t.criteria.length} acceptance criteria.` });
    return t;
  }

  return {
    connect(onMessage, onStatus) {
      emit = onMessage;
      fetch(`${import.meta.env.BASE_URL}demo/recording.json`).then(r => r.json() as Promise<Recording>).then(r => {
        rec = r; reset();
        onStatus?.('open');
        emit({ t: 'snapshot', s: snap });
        setInterval(tick, 100);
      }).catch(() => onStatus?.('reconnecting'));
    },
    request<T>(method: string, path: string, body?: unknown) {
      // Answer on the next task, like a network call, so callers see the same ordering as live.
      return new Promise<T>((resolve, reject) => setTimeout(() => {
        try { resolve(handle(method, path, (body ?? {}) as Body) as T); } catch (e) { reject(e); }
      }, 120));
    },
    replay() { reset(); emit({ t: 'snapshot', s: snap }); },
  };
}

/** A build-time constant, so the live bundle drops the demo transport and the demo bundle drops the live one. */
export const isDemo = import.meta.env.MODE === 'demo';
export const transport: Transport = isDemo ? demoTransport() : liveTransport();
