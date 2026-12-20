/** The Dispatcher: schedules, event triggers and autopilot for open pull requests. */
import type { Automation, Task } from '@bytery/core';
import type { Engine } from './engine.ts';
import type { GitHub, Schedule } from './ports.ts';
import type { Store } from './store.ts';

const POLL = 5 * 60_000;
const DAY = 86_400_000;

export function createAutomations(o: { store: Store; engine: Engine; github: GitHub; parseSchedule: (spec: string) => Schedule | null; now?: () => number }) {
  const { store, engine, github } = o;
  const now = o.now ?? Date.now;
  let lastPoll = 0, lastSweep = 0;
  let busy = false;

  async function fire(a: Automation, intent = a.intent, note = `Started ${new Date(now()).toISOString().slice(0, 16).replace('T', ' ')}`) {
    // The automation can be deleted while its Planner call is still out, so every write checks it is still there.
    const stamp = (p: Partial<Automation>) => { if (store.get('automations', a.id)) store.patch('automations', a.id, p); };
    // Stamp first: a slow Planner must not let the next tick fire the same schedule again.
    stamp({ lastTs: now(), lastNote: note });
    try {
      const tasks = await engine.fileTasks(a.projectId, intent, a.preset, { auto: a.name });
      stamp({ lastNote: `${note}: ${tasks.map(t => t.id).join(', ')}` });
    } catch (e) { stamp({ lastNote: `Failed: ${e instanceof Error ? e.message : e}` }); }
  }

  async function issues(a: Automation, label: string) {
    const key = `issues:${a.id}`;
    const seen = store.kv.get<number[]>(key);
    const list = await github.listIssues({ cwd: engine.repoOf(a.projectId), label });
    store.kv.set(key, [...new Set([...(seen ?? []), ...list.map(i => i.number)])]);
    // The first poll only learns what is already there. Old issues are not new work.
    if (!seen) return;
    for (const i of list.filter(i => !seen.includes(i.number))) await fire(a, `${a.intent}\n\nGitHub issue #${i.number}: ${i.title}\n${i.body}`.trim(), `Issue #${i.number}`);
  }

  /** Keeps open pull requests healthy: one Builder round per problem found, each behind its own switch. */
  async function autopilot() {
    const on = (id: 'checks' | 'conflicts' | 'comments') => !!store.get('autopilot', id)?.on;
    if (!on('checks') && !on('conflicts') && !on('comments')) return;
    for (const t of store.all('tasks').filter(t => t.state === 'Review' && t.pr)) {
      const number = Number(/\/(\d+)\/?$/.exec(t.pr!)?.[1]);
      if (!number) continue;
      const pr = { cwd: engine.repoOf(t.projectId), number };
      const send = (id: 'checks' | 'conflicts' | 'comments', note: string, lastNote: string) => {
        // The task may have moved on while GitHub was answering.
        if (store.get('tasks', t.id)?.state !== 'Review') return false;
        try { engine.sendBack(t.id, note, 'shipper'); } catch { return false; }
        store.patch('autopilot', id, { lastNote: `${t.id}: ${lastNote}` });
        return true;
      };
      if (on('checks') && await github.prChecks(pr).catch(() => 'none' as const) === 'fail' && send('checks', 'Fix the failing checks on the pull request', 'sent back to fix failing checks')) continue;
      if (!on('conflicts') && !on('comments')) continue;
      const state = await github.prState(pr).catch(() => null);
      if (!state) continue;
      if (on('conflicts') && state.mergeable === 'conflict' && send('conflicts', 'Rebase onto the base branch and resolve the merge conflicts', 'sent back to resolve merge conflicts')) continue;
      const handled = store.artifacts(t.id).handledComments ?? [];
      const fresh = state.reviewComments.filter(c => !handled.includes(c.id));
      if (on('comments') && fresh.length && send('comments', `Address these review comments on the pull request:\n${fresh.map(c => `- ${c.path ? `${c.path}: ` : ''}${c.body}`).join('\n')}`, `sent back with ${fresh.length} review comment${fresh.length === 1 ? '' : 's'}`)) {
        store.setArtifacts(t.id, { handledComments: [...handled, ...fresh.map(c => c.id)] });
      }
    }
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      // Housekeeping first, so a Planner call that waits for a free slot does not hold it up.
      let woke = false;
      for (const t of store.all('tasks')) if (t.snoozed && !(Date.parse(t.snoozed) > now())) { store.patch('tasks', t.id, { snoozed: null }); woke = true; }
      if (woke) engine.pump();
      if (now() - lastSweep >= DAY) { lastSweep = now(); engine.housekeep(now()); }
      const poll = now() - lastPoll >= POLL;
      if (poll) lastPoll = now();
      for (const a of store.all('automations').filter(a => a.on)) {
        if (a.trigger.type === 'schedule') {
          const s = o.parseSchedule(a.trigger.spec);
          // A new automation counts from when it was first seen, kept in kv because the wire type has no createdAt.
          let from = a.lastTs ?? store.kv.get<number>(`auto:${a.id}`);
          if (from == null) { from = now(); store.kv.set(`auto:${a.id}`, from); }
          if (s && s.next(new Date(from)).getTime() <= now()) await fire(a);
        } else if (poll && a.trigger.spec.startsWith('issue.labeled:')) {
          await issues(a, a.trigger.spec.slice('issue.labeled:'.length)).catch(e => store.patch('automations', a.id, { lastNote: `Could not read issues: ${e instanceof Error ? e.message : e}` }));
        }
      }
      if (poll) await autopilot();
    } finally { busy = false; }
  }

  engine.onApproved((task: Task) => {
    // A task an automation filed does not trigger automations again, or "task approved" would feed itself.
    if (task.auto) return;
    for (const a of store.all('automations').filter(a => a.on && a.projectId === task.projectId && a.trigger.type === 'event' && a.trigger.spec === 'task.approved')) {
      fire(a, `${a.intent}\n\nTriggered by ${task.id}: ${task.title}`, `After ${task.id}`).catch(e => console.error('bytery: automations', e));
    }
  });

  return {
    tick,
    // A tick that throws must not take the server down with an unhandled rejection.
    start() { const t = setInterval(() => { tick().catch(e => console.error('bytery: automations', e)); }, 30_000); t.unref(); return () => clearInterval(t); },
  };
}
