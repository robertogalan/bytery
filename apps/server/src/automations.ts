/** The Dispatcher: schedules, event triggers and autopilot for open pull requests. */
import type { Automation, Task } from '@bytery/core';
import type { Engine } from './engine.ts';
import type { GitHub, Schedule } from './ports.ts';
import type { Store } from './store.ts';

const POLL = 5 * 60_000;

export function createAutomations(o: { store: Store; engine: Engine; github: GitHub; parseSchedule: (spec: string) => Schedule | null; now?: () => number }) {
  const { store, engine, github } = o;
  const now = o.now ?? Date.now;
  let lastPoll = 0;
  let busy = false;

  async function fire(a: Automation, intent = a.intent, note = `Started ${new Date(now()).toISOString().slice(0, 16).replace('T', ' ')}`) {
    // Stamp first: a slow Planner must not let the next tick fire the same schedule again.
    store.patch('automations', a.id, { lastTs: now(), lastNote: note });
    try {
      const tasks = await engine.fileTasks(a.projectId, intent, a.preset, { auto: a.name });
      store.patch('automations', a.id, { lastNote: `${note}: ${tasks.map(t => t.id).join(', ')}` });
    } catch (e) { store.patch('automations', a.id, { lastNote: `Failed: ${e instanceof Error ? e.message : e}` }); }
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

  async function autopilot() {
    const checks = store.get('autopilot', 'checks');
    if (!checks?.on) return;
    for (const t of store.all('tasks').filter(t => t.state === 'Review' && t.pr)) {
      const number = Number(/\/(\d+)\/?$/.exec(t.pr!)?.[1]);
      if (!number) continue;
      const status = await github.prChecks({ cwd: engine.repoOf(t.projectId), number }).catch(() => 'none' as const);
      if (status !== 'fail') continue;
      engine.sendBack(t.id, 'Fix the failing checks on the pull request', 'shipper');
      store.patch('autopilot', 'checks', { lastNote: `${t.id}: sent back to fix failing checks` });
    }
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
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
      void fire(a, `${a.intent}\n\nTriggered by ${task.id}: ${task.title}`, `After ${task.id}`);
    }
  });

  return {
    tick,
    start() { const t = setInterval(() => { void tick(); }, 30_000); t.unref(); return () => clearInterval(t); },
  };
}
