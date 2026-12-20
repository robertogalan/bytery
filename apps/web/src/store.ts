/**
 * One external store. It holds the server snapshot, the open task details and the UI state.
 * Every update replaces only the slice that changed, so a selector like `s => s.snap?.tasks`
 * keeps its reference when an unrelated message arrives and its component does not re-render.
 */
import { useSyncExternalStore } from 'react';
import type { Level, ServerMessage, Snapshot, Step, Task, TaskDetail } from './core.ts';
import type { Provider } from './providers.tsx';

export type Conn = 'connecting' | 'open' | 'reconnecting' | 'login';
export interface Toast { id: number; text: string; kind: 'info' | 'error' }
export interface State {
  snap: Snapshot | null;
  conn: Conn;
  details: Record<string, TaskDetail>;
  /** From GET /api/providers, loaded the first time a screen needs it. */
  providers: Provider[] | null;
  providersError: string;
  verbosity: Level;
  theme: 'dark' | 'light';
  chat: boolean;
  side: boolean;
  /** The menu column reduced to icons. */
  folded: boolean;
  /** When each project's board was last opened, so a run that finished since can be flagged. */
  seen: Record<string, number>;
  palette: boolean;
  toasts: Toast[];
}

const MAX_EVENTS = 2000;
const UI_KEY = 'bytery.ui';
const saved = (() => { try { return JSON.parse(localStorage.getItem(UI_KEY) || '{}') as Partial<State>; } catch { return {}; } })();

let state: State = {
  snap: null, conn: 'connecting', details: {}, providers: null, providersError: '',
  verbosity: saved.verbosity === 2 || saved.verbosity === 3 ? saved.verbosity : 1,
  theme: saved.theme === 'light' ? 'light' : 'dark',
  chat: saved.chat === true && window.innerWidth > 900,
  side: false, palette: false, toasts: [],
  folded: saved.folded === true, seen: saved.seen && typeof saved.seen === 'object' ? saved.seen : {},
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
  if ('verbosity' in patch || 'theme' in patch || 'chat' in patch || 'folded' in patch || 'seen' in patch) {
    try { localStorage.setItem(UI_KEY, JSON.stringify({ verbosity: state.verbosity, theme: state.theme, chat: state.chat, folded: state.folded, seen: state.seen })); } catch { /* private mode */ }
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

/**
 * Local changes still on their way to the server, by `kind:id`. A server row for one of them keeps the local
 * change on top until its request settles, so two quick moves do not flicker back to the first one's answer.
 */
export const pending = new Map<string, Record<string, unknown>>();

export function apply(m: ServerMessage) {
  if (m.t === 'toast') { toast(m.text); return; }
  if (m.t === 'upsert' && pending.size) { const mine = pending.get(`${m.k}:${m.v.id}`); if (mine) m = { ...m, v: { ...m.v, ...mine } }; }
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

/* ---------- derived data ---------- */
const memo = new Map<string, { input: unknown; out: unknown[] }>();
/**
 * A derived list that keeps its identity. It recomputes only when `input` is a new array, and returns the
 * previous result when the new one holds the same rows. A message about one task then leaves every other
 * task's lists untouched, so their components do not render.
 */
export function derive<I, O>(key: string, input: I, f: (i: I) => O[]): O[] {
  const m = memo.get(key);
  if (m && m.input === input) return m.out as O[];
  const next = f(input), prev = m?.out as O[] | undefined;
  const out = prev && prev.length === next.length && prev.every((x, i) => x === next[i]) ? prev : next;
  memo.set(key, { input, out });
  return out;
}
const list = <K extends keyof Lists>(s: State, k: K) => (s.snap ? s.snap[k] : EMPTY) as Lists[K];
export const useTasksOf = (projectId: string) => useStore(s => derive(`tasks:${projectId}`, list(s, 'tasks'), l => l.filter(t => t.projectId === projectId).sort((a, b) => a.position - b.position)));
export const useStepsOf = (taskId: string): Step[] => useStore(s => derive(`steps:${taskId}`, list(s, 'steps'), l => l.filter(x => x.taskId === taskId)));
export const useOpenQuestions = () => useStore(s => derive('questions:open', list(s, 'questions'), l => l.filter(q => q.status === 'open').sort((a, b) => b.createdAt - a.createdAt)));
