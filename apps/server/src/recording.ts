/** Rebuilds a replayable recording of one task from its stored events and steps (the web demo plays it). */
import type { ServerMessage, Snapshot, Task, TaskDetail } from '@bytery/core';
import type { Store } from './store.ts';

export interface Recording { snapshot: Snapshot; messages: { at: number; m: ServerMessage }[]; details: Record<string, TaskDetail> }

export function buildRecording(store: Store, detail: TaskDetail, meta: Snapshot['meta']): Recording {
  const { task, steps, events } = detail;
  const t0 = Math.min(task.createdAt, events[0]?.ts ?? task.createdAt, ...steps.map(s => s.startedAt ?? task.createdAt));
  const up = (k: 'tasks' | 'steps' | 'questions', v: object) => ({ t: 'upsert', k, v } as ServerMessage);
  // The card as it was before the first stage ran.
  const start: Task = {
    ...task, state: 'Queued', at: null, round: 0, turns: 0, add: null, del: null, pr: null, preview: null, needs: null, support: [], paused: false,
    criteria: task.criteria.map(c => ({ ...c, met: null, evidence: '' })),
  };
  const messages: Recording['messages'] = events.map(e => ({ at: e.ts - t0, m: { t: 'event', e } }));
  let turns = 0;
  for (const s of [...steps].sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))) {
    const at = (s.startedAt ?? task.createdAt) - t0;
    const end = at + Math.max(s.secs * 1000, 1);
    messages.push({ at, m: up('steps', { ...s, status: 'running', turns: 0, secs: 0, output: null, guard: null }) });
    messages.push({ at, m: up('tasks', { ...start, state: 'Running', at: s.stage, round: s.round, turns }) });
    turns += s.turns;
    messages.push({ at: end, m: up('steps', s) });
    messages.push({ at: end, m: up('tasks', { ...start, state: 'Running', at: s.stage, round: s.round, turns }) });
  }
  const questions = store.all('questions').filter(q => q.taskId === task.id);
  for (const q of questions) messages.push({ at: q.createdAt - t0, m: up('questions', { ...q, status: 'open', answer: null }) });
  messages.sort((a, b) => a.at - b.at);
  const end = (messages.at(-1)?.at ?? 0) + 1;
  for (const q of questions) messages.push({ at: end, m: up('questions', q) });
  messages.push({ at: end, m: up('tasks', task) });

  const project = store.get('projects', task.projectId);
  return {
    snapshot: {
      agents: store.all('agents'), projects: project ? [project] : [], tasks: [start], steps: [], questions: [], decisions: [],
      guardrails: store.all('guardrails'), automations: [], autopilot: store.all('autopilot'), skills: store.all('skills'),
      evals: store.evals(), chat: [], events: [], meta: { ...meta, demo: true },
    },
    messages,
    details: { [task.id]: detail },
  };
}
