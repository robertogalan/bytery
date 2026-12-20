import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_AGENTS, GUARDRAIL_DEFS, SUGGESTED_SKILLS } from '@bytery/core';
import type { ServerMessage, Task } from '@bytery/core';
import { createStore } from '../src/store.ts';

const dirs: string[] = [];
const open = (dir = mkdtempSync(path.join(tmpdir(), 'bytery-store-'))) => {
  dirs.push(dir);
  return { dir, store: createStore(path.join(dir, 'bytery.db'), [{ id: 'a', name: 'Case A', tests: 'X', kind: 'deterministic' }]) };
};
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const task = (id: string, p: Partial<Task> = {}): Task => ({
  id, projectId: 'p', title: id, intent: '', preset: 'feature', state: 'Queued', at: null, pri: 'Med', risk: 'Low', labels: [], round: 0, turns: 0, add: null, del: null,
  criteria: [], branch: null, pr: null, preview: null, needs: null, snoozed: null, auto: null, paused: false, askShip: false, extraTurns: 0, support: [], position: 1, createdAt: Date.now(), updatedAt: Date.now(), ...p,
});
const step = (taskId: string) => ({ id: `${taskId}:1:builder`, taskId, round: 1, stage: 'builder' as const, status: 'pass' as const, turns: 1, secs: 1, startedAt: 1, output: null, guard: null });
const meta = { version: 't', runner: 'fake' as const, claude: 'missing' as const, demo: false };

describe('store', () => {
  it('seeds the crew, guardrails, skills, autopilot and eval cases on first start', () => {
    const { store } = open();
    const s = store.snapshot(meta);
    expect(s.agents.map(a => a.id)).toEqual(DEFAULT_AGENTS.map(a => a.id));
    expect(s.guardrails).toHaveLength(GUARDRAIL_DEFS.length);
    expect(s.guardrails.every(g => g.on && g.fired === 0)).toBe(true);
    expect(s.skills).toHaveLength(SUGGESTED_SKILLS.length);
    expect(s.autopilot.map(a => [a.id, a.name, a.on])).toEqual([
      ['checks', 'Fix failing checks on open PRs', false], ['conflicts', 'Resolve merge conflicts', false], ['comments', 'Address review comments', false],
    ]);
    expect(s.evals).toMatchObject({ running: false, cases: [{ id: 'a', prev: null, now: null }] });
    expect(s.meta).toEqual(meta);
    store.close();
  });

  it('keeps edits across a restart and does not reseed over them', () => {
    const { dir, store } = open();
    store.patch('agents', 'builder', { soul: 'changed' });
    store.patch('guardrails', 'deny', { on: false });
    store.close();
    const again = open(dir).store;
    expect(again.get('agents', 'builder')!.soul).toBe('changed');
    expect(again.disabledGuardrails()).toEqual(['deny']);
    again.close();
  });

  it('publishes every write on the bus', () => {
    const { store } = open();
    const seen: ServerMessage[] = [];
    const off = store.subscribe(m => seen.push(m));
    store.put('tasks', task('T-1'));
    store.patch('tasks', 'T-1', { title: 'renamed' });
    store.event({ projectId: 'p', taskId: 'T-1', round: 1, stage: 'builder', who: 'builder', kind: 'line', lvl: 2, text: 'hello' });
    store.setEvals({ ...store.evals(), running: true });
    store.toast('hi');
    store.remove('tasks', 'T-1');
    store.remove('tasks', 'T-1');
    off();
    store.put('tasks', task('T-2'));
    expect(seen.map(m => m.t)).toEqual(['upsert', 'upsert', 'event', 'evals', 'toast', 'remove']);
    expect(seen[1]).toMatchObject({ k: 'tasks', v: { id: 'T-1', title: 'renamed' } });
    expect(seen[2]).toMatchObject({ e: { id: 1, text: 'hello' } });
    expect(() => store.patch('tasks', 'nope', {})).toThrow();
    store.close();
  });

  it('keeps the event log append-only and caps the snapshot at the newest 300', () => {
    const { store } = open();
    for (let i = 1; i <= 320; i++) store.event({ projectId: null, taskId: i % 2 ? 'T-1' : null, round: null, stage: null, who: 'system', kind: 'system', lvl: 1, text: `e${i}` });
    const s = store.snapshot(meta);
    expect(s.events).toHaveLength(300);
    expect(s.events[0]!.text).toBe('e21');
    expect(s.events.at(-1)!.text).toBe('e320');
    expect(store.eventsOf('T-1')).toHaveLength(160);
    store.close();
  });

  it('puts steps of open tasks and of tasks finished today in the snapshot, sorted tasks by position', () => {
    const { store } = open();
    store.put('tasks', task('T-2', { position: 2 }));
    store.put('tasks', task('T-1', { position: 1 }));
    store.put('tasks', task('T-old', { position: 3, state: 'Done', updatedAt: Date.now() - 3 * 86_400_000 }));
    store.put('tasks', task('T-new', { position: 4, state: 'Done' }));
    for (const id of ['T-1', 'T-2', 'T-old', 'T-new']) store.put('steps', step(id));
    const s = store.snapshot(meta);
    expect(s.tasks.map(t => t.id)).toEqual(['T-1', 'T-2', 'T-old', 'T-new']);
    expect(s.steps.map(x => x.taskId).sort()).toEqual(['T-1', 'T-2', 'T-new']);
    expect(store.stepsOf('T-old')).toHaveLength(1);
    store.close();
  });

  it('stores artifacts, deploy history and guardrail counters', () => {
    const { store } = open();
    expect(store.artifacts('T-1')).toEqual({ findings: null, guide: null, shots: [], rounds: [] });
    store.setArtifacts('T-1', { rounds: ['First pass'] });
    store.setArtifacts('T-1', { guide: { why: 'w', steps: [] } });
    expect(store.artifacts('T-1')).toMatchObject({ rounds: ['First pass'], guide: { why: 'w' } });
    store.addDeploy({ projectId: 'p', taskId: null, ts: 1, env: 'production', ok: true, url: 'u', id: 'd1', sha: 's', note: '' });
    expect(store.deploys('p')).toHaveLength(1);
    store.bump('deny'); store.bump('deny'); store.acted('deny');
    expect(store.get('guardrails', 'deny')).toMatchObject({ fired: 2, acted: 1 });
    store.put('tasks', task('T-1'));
    store.put('steps', step('T-1'));
    store.removeTask('T-1');
    expect(store.get('tasks', 'T-1')).toBeNull();
    expect(store.stepsOf('T-1')).toEqual([]);
    store.close();
  });
});

describe('growth', () => {
  it('deletes old level 3 events of tasks that are over, and nothing else', () => {
    const { store } = open();
    store.put('tasks', task('T-done', { state: 'Done' }));
    store.put('tasks', task('T-open', { state: 'Review' }));
    const ev = (taskId: string | null, lvl: 1 | 2 | 3, ts: number) => store.event({ projectId: null, taskId, round: null, stage: null, who: 'system', kind: 'system', lvl, text: `${taskId} ${lvl} ${ts}`, ts });
    for (const id of ['T-done', 'T-open', 'T-deleted', null]) for (const lvl of [1, 2, 3] as const) for (const ts of [100, 900]) ev(id, lvl, ts);
    expect(store.pruneDetail(500)).toBe(3);
    expect(store.eventsOf('T-done').map(e => e.text)).toEqual(['T-done 1 100', 'T-done 1 900', 'T-done 2 100', 'T-done 2 900', 'T-done 3 900']);
    expect(store.eventsOf('T-open')).toHaveLength(6);
    expect(store.eventsOf('T-deleted')).toHaveLength(5);
    expect(store.eventsOf('T-done', 1).map(e => e.lvl)).toEqual([1, 1]);
    expect(store.pruneDetail(500)).toBe(0);
    store.close();
  });

  it('caps the chat in the snapshot at the newest 200 and reads steps of several tasks in one query', () => {
    const { store } = open();
    for (let i = 1; i <= 205; i++) store.put('chat', { id: `c-${i}`, who: 'you', text: `m${i}`, ts: i });
    const chat = store.snapshot(meta).chat;
    expect([chat.length, chat[0]!.text, chat.at(-1)!.text]).toEqual([200, 'm6', 'm205']);
    for (const id of ['T-1', 'T-2', 'T-3']) store.put('steps', step(id));
    expect(store.stepsOf('T-1', 'T-3').map(s => s.taskId)).toEqual(['T-1', 'T-3']);
    expect(store.stepsOf()).toEqual([]);
    store.close();
  });
});

describe('crew identity', () => {
  it('follows the code after an update, and keeps the soul, model and skills the user set', () => {
    const { dir, store } = open();
    const now = DEFAULT_AGENTS.find(a => a.id === 'reviewer')!;
    // What an older version stored, with the user's own edits on top.
    store.put('agents', { ...now, name: 'Beeb', machine: 'Acorn BBC Micro', model: 'haiku', soul: '# Beeb, Reviewer\n\nMy own words.' });
    store.close();
    const again = createStore(path.join(dir, 'bytery.db'), []);
    expect(again.get('agents', 'reviewer')).toMatchObject({ name: now.name, machine: now.machine, model: 'haiku', soul: `# ${now.name}, Reviewer\n\nMy own words.` });
    again.close();
  });
});
