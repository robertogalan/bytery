/**
 * One external store. It holds the server snapshot, the open task details and the UI state.
 * Every update replaces only the slice that changed, so a selector like `s => s.snap?.tasks`
 * keeps its reference when an unrelated message arrives and its component does not re-render.
 */
import { useSyncExternalStore } from 'react';
import type { ByteryEvent, Level, ServerMessage, Snapshot, Step, Task, TaskDetail } from './core.ts';

export type Conn = 'connecting' | 'open' | 'reconnecting' | 'login';
export interface Toast { id: number; text: string; kind: 'info' | 'error' }
export interface State {
  snap: Snapshot | null;
  conn: Conn;
  details: Record<string, TaskDetail>;
  verbosity: Level;
  theme: 'dark' | 'light';
  chat: boolean;
  side: boolean;
  palette: boolean;
  toasts: Toast[];
}

const MAX_EVENTS = 2000;
const UI_KEY = 'bytery.ui';
const saved = (() => { try { return JSON.parse(localStorage.getItem(UI_KEY) || '{}') as Partial<State>; } catch { return {}; } })();

let state: State = {
  snap: null, conn: 'connecting', details: {},
  verbosity: saved.verbosity === 2 || saved.verbosity === 3 ? saved.verbosity : 1,
  theme: saved.theme === 'light' ? 'light' : 'dark',
  chat: saved.chat === true && window.innerWidth > 900,
  side: false, palette: false, toasts: [],
};

const subs = new Set<() => void>();
let queued = false;
function emit() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; subs.forEach(f => f()); });
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export const get = () => state;
export function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  if ('verbosity' in patch || 'theme' in patch || 'chat' in patch) {
    try { localStorage.setItem(UI_KEY, JSON.stringify({ verbosity: state.verbosity, theme: state.theme, chat: state.chat })); } catch { /* private mode */ }
  }
  if ('theme' in patch) document.documentElement.dataset.theme = state.theme;
  emit();
}
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state));
}

const EMPTY: never[] = [];
type Lists = { [K in keyof Snapshot as Snapshot[K] extends unknown[] ? K : never]: Snapshot[K] };
/** A list from the snapshot, with a stable empty array before the first snapshot arrives. */
export function useList<K extends keyof Lists>(k: K): Lists[K] {
  return useStore(s => (s.snap ? s.snap[k] : EMPTY) as Lists[K]);
}

/* ---------- toasts ---------- */
let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info') {
  const id = ++toastId;
  set({ toasts: [...state.toasts.slice(-2), { id, text, kind }] });
  setTimeout(() => set({ toasts: state.toasts.filter(t => t.id !== id) }), kind === 'error' ? 5200 : 3000);
}

/* ---------- applying server messages ---------- */
type Row = { id: string | number };
function upsertRow<T extends Row>(list: T[], v: Row & Record<string, unknown>): T[] {
  const i = list.findIndex(x => x.id === v.id);
  if (i < 0) return [...list, v as unknown as T];
  const next = list.slice();
  next[i] = { ...list[i], ...v } as T;
  return next;
}

/** Pure: the snapshot after one message. The demo transport uses it on its own copy. */
export function applyToSnapshot(snap: Snapshot, m: ServerMessage): Snapshot {
  switch (m.t) {
    case 'snapshot': return m.s;
    case 'upsert': return { ...snap, [m.k]: upsertRow(snap[m.k] as Row[], m.v) };
    case 'remove': return { ...snap, [m.k]: (snap[m.k] as Row[]).filter(x => x.id !== m.id) };
    case 'event': {
      if (snap.events.some(e => e.id === m.e.id)) return snap;
      const events = snap.events.length >= MAX_EVENTS ? snap.events.slice(-MAX_EVENTS + 1) : snap.events.slice();
      events.push(m.e);
      return { ...snap, events };
    }
    case 'evals': return { ...snap, evals: m.v };
    default: return snap;
  }
}

function applyToDetails(details: State['details'], m: ServerMessage): State['details'] {
  if (m.t === 'event' && m.e.taskId && details[m.e.taskId]) {
    const d = details[m.e.taskId]!;
    if (d.events.some(e => e.id === m.e.id)) return details;
    return { ...details, [m.e.taskId]: { ...d, events: [...d.events, m.e] } };
  }
  if (m.t === 'upsert' && m.k === 'steps') {
    const v = m.v as unknown as Step, d = details[v.taskId];
    if (d) return { ...details, [v.taskId]: { ...d, steps: upsertRow(d.steps, m.v) } };
  }
  if (m.t === 'upsert' && m.k === 'tasks') {
    const d = details[m.v.id];
    if (d) return { ...details, [m.v.id]: { ...d, task: { ...d.task, ...(m.v as unknown as Task) } } };
  }
  if (m.t === 'remove' && m.k === 'tasks' && details[m.id]) {
    const next = { ...details };
    delete next[m.id];
    return next;
  }
  return details;
}

export function apply(m: ServerMessage) {
  if (m.t === 'toast') { toast(m.text); return; }
  if (m.t === 'snapshot') { set({ snap: m.s, details: {} }); return; }
  if (!state.snap) return;
  set({ snap: applyToSnapshot(state.snap, m), details: applyToDetails(state.details, m) });
}

export function setDetail(d: TaskDetail) { set({ details: { ...state.details, [d.task.id]: d } }); }

/** Local write used by optimistic updates. Returns the previous row for rollback. */
export function patchLocal<K extends keyof Lists>(k: K, id: string, patch: Record<string, unknown>): Lists[K][number] | undefined {
  if (!state.snap) return undefined;
  const prev = (state.snap[k] as Row[]).find(x => x.id === id) as Lists[K][number] | undefined;
  if (prev) apply({ t: 'upsert', k: k as never, v: { id, ...patch } });
  return prev;
}

/* ---------- derived data, memoised on the array identity ---------- */
const stepCache = new WeakMap<Step[], Map<string, Step[]>>();
export function stepsByTask(steps: Step[]): Map<string, Step[]> {
  let m = stepCache.get(steps);
  if (!m) {
    m = new Map();
    for (const s of steps) { const l = m.get(s.taskId); if (l) l.push(s); else m.set(s.taskId, [s]); }
    stepCache.set(steps, m);
  }
  return m;
}
export const eventsOf = (events: ByteryEvent[], taskId: string) => events.filter(e => e.taskId === taskId);
