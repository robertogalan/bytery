/** Small pure helpers shared by the views. */
import { STAGES, presetById } from './core.ts';
import type { Agent, AgentId, Automation, Model, StageId, Step, StepStatus, Task, Who } from './core.ts';
import { SUPPORT } from './core.ts';
import { get } from './store.ts';

export type NodeStatus = StepStatus | 'prev';
export const VERB = ['', 'Headlines', 'Key exchanges', 'Full'] as const;
export const MODEL_NAME: Record<Model, string> = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', none: 'No model' };
export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const asset = (path: string) => import.meta.env.BASE_URL + path;
/** "1 turn", "2 turns". Every count the UI shows goes through here. */
export const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const isSupport = (id: string): boolean => (SUPPORT as readonly string[]).includes(id);
/** Dev only: counts renders per component in window.__renders, so a test can prove one event does not repaint every screen. */
export const rendered = import.meta.env.DEV
  ? (name: string) => { const w = window as unknown as { __renders?: Record<string, number> }; (w.__renders ??= {})[name] = (w.__renders[name] ?? 0) + 1; }
  : () => {};

export const fmtSecs = (s: number) => s >= 60 ? `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, '0')}s` : `${Math.round(s)}s`;
const two = (n: number) => String(n).padStart(2, '0');
export const clock = (ts: number) => { const d = new Date(ts); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const shortDate = (ts: number) => { const d = new Date(ts); return `${MONTH[d.getMonth()]} ${two(d.getDate())}`; };
const dayStart = (ts: number) => new Date(ts).setHours(0, 0, 0, 0);
export const isToday = (ts: number) => dayStart(ts) === dayStart(Date.now());
/** "Today 14:31", "Yesterday", "4 days ago", "Mar 02", or "Never". */
export function when(ts: number | null): string {
  if (ts == null) return 'Never';
  const days = Math.round((dayStart(Date.now()) - dayStart(ts)) / 86400000);
  if (days <= 0) return `Today ${clock(ts)}`;
  if (days === 1) return 'Yesterday';
  return days < 60 ? `${days} days ago` : shortDate(ts);
}
/** Tomorrow at 09:00 local time, as the ISO timestamp the server wakes the task on. */
export const tomorrowNine = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.toISOString(); };
/** "until tomorrow 09:00" from an ISO timestamp. Anything that is not a date is shown as written. */
export function snoozeText(s: string): string {
  const ts = /^\d{4}-\d\d-\d\dT/.test(s) ? Date.parse(s) : NaN;
  if (Number.isNaN(ts)) return s;
  const days = Math.round((dayStart(ts) - dayStart(Date.now())) / 86400000);
  return `until ${days <= 0 ? 'today' : days === 1 ? 'tomorrow' : shortDate(ts)} ${clock(ts)}`;
}
/** Feed timestamp: the clock for today, the date for anything older. */
export const feedTime = (ts: number) => isToday(ts) ? clock(ts) : shortDate(ts);

export const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/* ---------- agents ---------- */
const cache = new WeakMap<Agent[], Record<string, Agent>>();
export function agentMap(agents: Agent[]): Record<string, Agent> {
  let m = cache.get(agents);
  if (!m) { m = Object.fromEntries(agents.map(a => [a.id, a])); cache.set(agents, m); }
  return m;
}
/** An agent is called by its job everywhere. Its machine name (PC, Mac) is the small second line. */
export const roleOf = (a: Agent | undefined, id: AgentId) => a?.role ?? id;
export const machineOf = (a: Agent | undefined) => a?.name ?? '';
/** An agent's name, or a plain-words fallback before the roster has loaded. */
export const nameOf = (ag: Record<string, Agent>, id: AgentId, fallback: string) => ag[id]?.role ?? fallback;
export const whoName = (w: Who, ag: Record<string, Agent>) => w === 'guard' ? 'Guardrail' : w === 'you' ? 'You' : w === 'system' ? 'Bytery' : ag[w]?.role ?? w;

/* ---------- runs ---------- */
/** Rounds that have something to show, oldest first. */
export function roundsOf(task: Task, steps: Step[]): number[] {
  const set = new Set(steps.map(s => s.round));
  if (task.round > 0) set.add(task.round);
  if (!set.size) set.add(1);
  return [...set].sort((a, b) => a - b);
}
export function statusOf(task: Task, steps: Step[], round: number, stage: StageId): NodeStatus {
  const s = steps.find(x => x.round === round && x.stage === stage);
  if (s) return s.status;
  // The task can be handed to a stage a moment before that stage's step row exists.
  if (task.state === 'Running' && task.at === stage && round === Math.max(1, task.round)) return 'running';
  const runs = presetById(task.preset).runs;
  if (!runs.includes(stage) || get().snap?.projects.find(p => p.id === task.projectId)?.stagesOff?.includes(stage)) return 'skip';
  // A loop-back restarts at the Builder, so anything before it keeps its result from the first round.
  if (round > 1 && runs.includes('builder') && STAGES.indexOf(stage) < STAGES.indexOf('builder')) return 'prev';
  return 'pending';
}
/** The stage a task stopped at to ask the user something, before that stage wrote anything. */
export const asking = (task: Task, stage: AgentId, st: NodeStatus) => st === 'pending' && !!task.needs && task.at === stage && (task.state === 'Inbox' || task.state === 'Blocked');
export const stripClass = (st: NodeStatus) => st === 'pass' || st === 'prev' ? 'done' : st === 'running' ? 'now' : st === 'fail' ? 'fail' : st === 'skip' ? 'skip' : '';
export const criteriaMet = (t: Task) => t.criteria.filter(c => c.met === true).length;
export const prLabel = (pr: string) => { const m = pr.match(/(\d+)\/?$/); return /^https?:/.test(pr) && m ? `#${m[1]}` : pr; };
/** A project whose repository is a folder on this machine has no pull requests. */
export const isLocalRepo = (repo: string) => /^(\/|~|\.{1,2}\/|[A-Za-z]:[\\/]|file:)/.test(repo.trim());
export const asUrl = (u: string) => /^https?:\/\//.test(u) ? u : `https://${u}`;

/* ---------- automations ---------- */
const DAYS: Record<string, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
export function triggerText(t: Automation['trigger']): string {
  const p = t.spec.trim().split(/\s+/);
  if (t.type === 'schedule') {
    if (p[0] === 'daily') return `Every day at ${p[1] ?? '00:00'}`;
    if (p[0] === 'weekly') return `Every ${DAYS[p[1] ?? ''] ?? p[1]} at ${p[2] ?? '00:00'}`;
    return t.spec;
  }
  if (t.spec === 'task.approved') return 'When a task is approved';
  const m = t.spec.match(/^issue\.labeled:(.+)$/);
  return m ? `When a GitHub issue is labelled "${m[1]}"` : `On ${t.spec}`;
}
