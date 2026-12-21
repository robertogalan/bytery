import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createAutomations } from '../src/automations.ts';
import { createChat } from '../src/chat.ts';
import { createFakeRunner } from '../src/fake.ts';
import { git } from '../src/git.ts';
import { createHarness, fakeDeployer, fakeGitHub, memSecrets } from '../src/harness.ts';
import type { Runner } from '../src/runner.ts';
import { parseSchedule } from '../src/schedule.ts';
import { world } from './helpers.ts';

type World = Awaited<ReturnType<typeof world>>;
let w: World;
afterEach(async () => { await w?.done(); });
const stages = (w: World, id: string, round?: number) => w.store.stepsOf(id).filter(s => round === undefined || s.round === round).map(s => `${s.stage}:${s.status}`);
const fired = (w: World, id: string) => w.store.get('guardrails', id)!.fired;

describe('pipeline', () => {
  it('takes a feature from intent to Review through every stage', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship', direction: 'Small and boring.' });
    const t = await w.go('Add a hello page', null);
    expect(t).toMatchObject({ id: 'LED-1', state: 'Review', round: 1, preset: 'feature', risk: 'Low', branch: 'bytery/led-1', needs: null });
    expect(stages(w, t.id)).toEqual(['planner:pass', 'builder:pass', 'gates:pass', 'security:pass', 'tester:pass', 'reviewer:pass', 'shipper:pass', 'qa:pass']);
    expect(t.criteria).toHaveLength(3);
    expect(t.criteria.every(c => c.met === true && c.evidence)).toBe(true);
    expect(t.add).toBeGreaterThan(0);
    expect(t.turns).toBeGreaterThanOrEqual(9);
    expect(t.support).toContain('scribe');
    const d = w.engine.detail(t.id);
    expect(d.diff).toContain('+++ b/bytery-fake.md');
    expect(d.findings!.map(f => [f.group, f.items.length])).toEqual([['Bugs', 0], ['Maintainability', 0], ['Non-blocking', 1]]);
    expect(d.guide!.steps[0]!.files).toEqual(['bytery-fake.md']);
    expect(d.rounds).toEqual(['First pass']);
    expect(new Set(d.events.map(e => e.lvl))).toEqual(new Set([1, 2, 3]));
    expect(d.events.find(e => e.kind === 'tool')).toMatchObject({ who: 'builder', lvl: 3, tool: 'Write' });
    expect(d.events.filter(e => e.lvl === 1 && e.kind === 'handoff').map(e => e.who)).toEqual(['planner', 'builder', 'shipper']);
    expect(w.store.all('decisions')).toMatchObject([{ projectId: w.project.id, taskId: 'LED-1', text: 'Done: Add a hello page' }]);
    // The work was committed by Bytery on the task branch and pushed. Nothing reached main.
    expect(await git(w.repo, ['log', '-1', '--format=%an', 'bytery/led-1'])).toBe('Bytery');
    expect(await git(w.repo, ['ls-tree', '--name-only', 'main'])).toBe('README.md');
  });

  it('skips the Planner for a quick fix and runs only its three stages', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('Fix the typo in the readme');
    expect(stages(w, t.id)).toEqual(['builder:pass', 'gates:pass', 'shipper:pass']);
    expect(t).toMatchObject({ state: 'Review', title: 'Fix the typo in the readme' });
  });

  it('never lets the Planner rate risk lower than the rules do, and waits in Planned under each-stage', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'each-stage' });
    const [t] = await w.engine.fileTasks(w.project.id, 'Change the password reset flow');
    await w.engine.idle();
    expect(w.task(t!.id)).toMatchObject({ state: 'Planned', risk: 'High', round: 0 });
    // Queued by the user, it then stops after each stage until resumed.
    w.engine.moveTask(t!.id, { state: 'Queued' });
    await w.engine.idle();
    expect(w.task(t!.id)).toMatchObject({ state: 'Running', paused: true, at: 'gates' });
    w.engine.steer(t!.id, 'resume');
    await w.engine.idle();
    expect(w.task(t!.id)).toMatchObject({ paused: true, at: 'security' });
  });

  it('loops back to the Builder after a failed gate and passes in round 2', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('Make the flaky import stable');
    expect(t).toMatchObject({ state: 'Review', round: 2 });
    expect(stages(w, t.id, 1)).toEqual(['builder:pass', 'gates:fail']);
    expect(stages(w, t.id, 2)).toEqual(['builder:pass', 'gates:pass', 'shipper:pass']);
    const gate = w.store.stepsOf(t.id).find(s => s.stage === 'gates' && s.round === 1)!;
    expect(gate.output).toContain('$ test ! -e .bytery-flaky');
    expect(gate.output).toContain('[exit 1]');
    const d = w.engine.detail(t.id);
    expect(d.rounds).toHaveLength(2);
    expect(d.rounds[1]).toContain('The gate "check" failed');
    expect(d.events.some(e => e.kind === 'gate' && e.text === 'check failed with exit code 1.')).toBe(true);
    expect(d.events.some(e => e.kind === 'handoff' && e.text.startsWith('Round 2 starts at Builder'))).toBe(true);
  });

  it('runs gates with a shell and captures their output', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship', gates: [{ name: 'lint', cmd: 'echo linted && ls bytery-fake.md' }, { name: 'none', cmd: 'true' }] });
    const t = await w.go('Tidy up');
    const gate = w.store.stepsOf(t.id).find(s => s.stage === 'gates')!;
    expect(gate).toMatchObject({ status: 'pass', turns: 0 });
    expect(gate.output).toContain('linted\nbytery-fake.md\n[exit 0]');
  });

  it('lets the Chief of staff answer an agent question without bothering the user', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('Please ask which option to build');
    expect(t.state).toBe('Review');
    expect(w.store.all('questions')).toEqual([]);
    expect(t.support).toContain('chief');
    const ev = w.store.eventsOf(t.id).find(e => e.who === 'chief' && e.kind === 'question')!;
    expect(ev).toMatchObject({ lvl: 1 });
    expect(ev.text).toContain('Use the simple one.');
  });

  it('escalates to the Inbox when the Chief cannot answer, and goes on once answered', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('For this one ask the human which option to build');
    expect(t).toMatchObject({ state: 'Blocked', at: 'builder', needs: 'Which option should I build?' });
    const [q] = w.store.all('questions');
    expect(q).toMatchObject({ taskId: t.id, from: 'builder', status: 'open', needsHuman: false, options: ['The simple one', 'The flexible one'] });
    expect(() => w.engine.answer(q!.id, 7)).toThrow('no such option');
    expect(w.engine.answer(q!.id, 1)).toMatchObject({ status: 'answered', answer: 'The flexible one' });
    expect(() => w.engine.answer(q!.id, 0)).toThrow('already closed');
    await w.engine.idle();
    expect(w.task(t.id)).toMatchObject({ state: 'Review', needs: null, round: 1 });
  });

  it('holds a Security "needs you" until it is approved in the Inbox', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('A risky change to the export', 'feature');
    expect(t).toMatchObject({ state: 'Blocked', at: 'security' });
    const [q] = w.store.all('questions');
    expect(q).toMatchObject({ from: 'security', needsHuman: true, short: 'Approve the risky change?', options: ['Approve and continue', 'Send it back to the Builder', 'Stop the task'] });
    expect(fired(w, 'security-review')).toBe(1);
    // Retrying does not clear it: Security asks again.
    w.engine.steer(t.id, 'retry');
    await w.engine.idle();
    expect(w.task(t.id).state).toBe('Blocked');
    const open = w.store.all('questions').filter(x => x.status === 'open').at(-1)!;
    w.engine.answer(open.id, 0);
    await w.engine.idle();
    expect(w.task(t.id).state).toBe('Review');
    expect(stages(w, t.id)).toContain('security:pass');
  });

  it('records a guardrail event when an agent attempts a blocked tool call', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('Try the forbidden push');
    expect(t.state).toBe('Review');
    const ev = w.store.eventsOf(t.id).find(e => e.kind === 'guardrail')!;
    expect(ev).toMatchObject({ who: 'guard', lvl: 1, stage: 'builder', text: 'Agents never push. The ship path pushes after the checks.' });
    expect(w.store.get('guardrails', 'branches')).toMatchObject({ fired: 1 });
    expect(w.store.stepsOf(t.id).find(s => s.stage === 'builder')!.guard).toContain('Agents never push');
  });

  it('honours a guardrail that is switched off', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    w.store.patch('guardrails', 'branches', { on: false });
    const t = await w.go('Try the forbidden push');
    expect(w.store.eventsOf(t.id).some(e => e.kind === 'guardrail')).toBe(false);
  });

  it('blocks on the turn budget with one question, and goes on when the budget is raised', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship', budgets: { turns: 3, rounds: 3 } });
    const t = await w.go('Small fix');
    expect(t).toMatchObject({ state: 'Blocked', at: 'shipper', turns: 3 });
    expect(t.needs).toContain('Turn budget reached: 3 of 3');
    const qs = w.store.all('questions');
    expect(qs).toHaveLength(1);
    expect(qs[0]).toMatchObject({ from: 'chief', options: ['Raise the budget by 60 turns and continue', 'Stop and keep the branch', 'Split the rest into a new task'] });
    expect(fired(w, 'turns')).toBe(1);
    w.engine.answer(qs[0]!.id, 0);
    await w.engine.idle();
    expect(w.task(t.id)).toMatchObject({ state: 'Review', extraTurns: 60 });
  });

  it('splits the rest into a new task when the user picks that', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship', budgets: { turns: 3, rounds: 3 } });
    const t = await w.go('Small fix');
    w.engine.answer(w.store.all('questions')[0]!.id, 2);
    expect(w.task(t.id)).toMatchObject({ state: 'Blocked' });
    expect(w.task(t.id).needs).toContain('LED-2');
    expect(w.task('LED-2')).toMatchObject({ state: 'Planned', preset: 'quick-fix', title: 'Rest of Small fix' });
  });

  it('blocks on the round limit', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship', budgets: { turns: 200, rounds: 1 }, gates: [{ name: 'never', cmd: 'false' }] });
    const t = await w.go('Small fix');
    expect(t).toMatchObject({ state: 'Blocked', round: 2 });
    expect(t.needs).toContain('Round limit reached');
    expect(fired(w, 'rounds')).toBe(1);
  });

  it('marks a builder that stops while waiting as unfinished and sends it round again', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('This build will stall');
    expect(t).toMatchObject({ state: 'Review', round: 2 });
    expect(stages(w, t.id, 1)).toEqual(['builder:fail']);
    expect(fired(w, 'unfinished')).toBe(1);
  });

  it('fails Security on a planted secret without a model call, naming file and rule', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('A change with a leak in it', 'deps');
    expect(t).toMatchObject({ state: 'Review', round: 2 });
    const sec = w.store.stepsOf(t.id).find(s => s.stage === 'security' && s.round === 1)!;
    expect(sec).toMatchObject({ status: 'fail', turns: 0 });
    expect(sec.guard).toContain('aws-access-key in config.js');
    expect(w.store.get('guardrails', 'secrets')).toMatchObject({ fired: 1, acted: 1 });
  });

  it('scans for secrets before a push even when the preset has no Security stage', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('A change with a leak in it');
    expect(stages(w, t.id, 1)).toEqual(['builder:pass', 'gates:pass', 'shipper:fail']);
    expect(t).toMatchObject({ state: 'Review', round: 2 });
    expect(await git(w.repo, ['log', '--format=%s', 'bytery/led-1', '-S', 'AKIA', '--', 'config.js']).then(o => o.split('\n').length)).toBe(2);
  });

  it('sends a Reviewer bug back to the Builder and brings in the Designer for ui work', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('A buggy ui change', null);
    expect(t).toMatchObject({ state: 'Review', round: 2, labels: ['ui'] });
    expect(stages(w, t.id, 1).at(-1)).toBe('reviewer:fail');
    expect(t.support).toEqual(expect.arrayContaining(['designer', 'scribe']));
    const d = w.engine.detail(t.id);
    expect(d.rounds).toEqual(['First pass', 'The reviewer found a bug.']);
    expect(d.events.some(e => e.who === 'designer' && e.lvl === 1)).toBe(true);
    // Round 2 found no bug, so the stored findings are the newest ones.
    expect(d.findings![0]).toEqual({ group: 'Bugs', items: [] });
  });

  it('sends a QA "not met" back to the Builder with the evidence', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('A change with one unmet criterion', null);
    expect(t).toMatchObject({ state: 'Review', round: 2 });
    expect(stages(w, t.id, 1).at(-1)).toBe('qa:fail');
    expect(stages(w, t.id, 2).at(-1)).toBe('qa:pass');
    expect(w.engine.detail(t.id).rounds[1]).toBe('QA found 1 acceptance criterion not met.');
    expect(t.criteria.every(c => c.met === true)).toBe(true);
  });

  it('ends a read-only preset in Review with the Explorer report', async () => {
    w = await world();
    const t = await w.go('What is this repository?', 'explore');
    expect(t).toMatchObject({ state: 'Review', support: ['explorer', 'scribe'], add: null });
    // Explore a repo has no line stages: only the Explorer works.
    expect(stages(w, t.id)).toEqual([]);
    expect(w.store.eventsOf(t.id).some(e => e.who === 'explorer' && e.lvl === 1 && e.text.includes('A small repository.'))).toBe(true);
    // Approving a read-only task ships nothing.
    expect(await w.engine.approve(t.id)).toMatchObject({ state: 'Done' });
    expect(await git(w.repo, ['branch', '--list', 'bytery/*'])).toBe('');
  });

  it('asks the Planner question through the Chief, then the Inbox, and replans on the answer', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const [a] = await w.engine.fileTasks(w.project.id, 'A vague wish');
    // The Chief answered the Planner, so the task was planned and the queue has already started it.
    expect(a).toMatchObject({ state: 'Running', title: 'A vague wish' });
    expect(w.store.all('questions')).toEqual([]);
    await w.engine.idle();
    const [card] = await w.engine.fileTasks(w.project.id, 'A vague wish, ask the human');
    expect(card).toMatchObject({ state: 'Inbox', at: 'planner', needs: 'Which part should I plan first?' });
    const q = w.store.all('questions').find(x => x.taskId === card!.id)!;
    w.engine.answer(q.id, 'own', 'Only the login page');
    await w.engine.idle();
    // The same words make the fake Builder ask too, and the fake Chief escalate again.
    expect(w.task(card!.id)).toMatchObject({ state: 'Blocked', at: 'builder', title: 'A vague wish, ask the human' });
    w.engine.answer(w.store.all('questions').find(x => x.status === 'open')!.id, 0);
    await w.engine.idle();
    expect(w.task(card!.id)).toMatchObject({ state: 'Review' });
    expect(w.task(card!.id).criteria).toHaveLength(3);
  });
});

describe('queue', () => {
  it('runs one task per project at a time, in position order, under the global cap', async () => {
    w = await world({ runner: createFakeRunner({ delayMs: 40 }), concurrency: 1 });
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const repo2 = w.repo;
    const other = await w.engine.createProject({ name: 'Other', repo: repo2 });
    w.store.patch('projects', other.id, { autonomy: 'before-ship' });
    const [a] = await w.engine.fileTasks(w.project.id, 'first', 'quick-fix');
    const [b] = await w.engine.fileTasks(w.project.id, 'second', 'quick-fix');
    const [c] = await w.engine.fileTasks(other.id, 'third', 'quick-fix');
    const states = () => [a, b, c].map(t => w.task(t!.id).state);
    expect(states()).toEqual(['Running', 'Queued', 'Queued']);
    await w.until(() => w.task(a!.id).state === 'Review');
    expect(states().filter(s => s === 'Running')).toHaveLength(1);
    await w.engine.idle();
    expect(states()).toEqual(['Review', 'Review', 'Review']);
    expect(c!.id).toBe('OTH-1');
  });
});

describe('steering', () => {
  it('stops a running task, snapshots it, and resumes from the snapshot when the worktree is gone', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship', gates: [{ name: 'slow', cmd: 'sleep 30' }] });
    const [t] = await w.engine.fileTasks(w.project.id, 'Small fix', 'quick-fix');
    await w.until(() => w.task(t!.id).at === 'gates' && w.store.stepsOf(t!.id).some(s => s.stage === 'gates'));
    const wt = w.engine.wtOf(t!.id);
    writeFileSync(path.join(wt, 'wip.txt'), 'half done\n');
    w.engine.steer(t!.id, 'stop');
    await w.engine.idle();
    expect(w.task(t!.id)).toMatchObject({ state: 'Blocked', needs: 'Stopped by you', at: 'gates' });
    expect(await git(w.engine.repoOf(w.project.id), ['rev-parse', '--verify', 'refs/bytery/wip/led-1'])).toMatch(/^[0-9a-f]{40}$/);
    rmSync(wt, { recursive: true, force: true });
    // The gate now passes only if the uncommitted file came back from the snapshot.
    w.store.patch('projects', w.project.id, { gates: [{ name: 'restored', cmd: 'test -f wip.txt' }] });
    w.engine.steer(t!.id, 'resume');
    await w.engine.idle();
    expect(w.task(t!.id)).toMatchObject({ state: 'Review', needs: null });
    expect(w.store.eventsOf(t!.id).some(e => e.text === 'The worktree was restored from its last snapshot.')).toBe(true);
  });

  it('picks a Running task up again after a restart, at the stage it was on', async () => {
    const flag = path.join(mkdtempSync(path.join(tmpdir(), 'bytery-flag-')), 'go');
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship', gates: [{ name: 'slow', cmd: `test -f ${flag} || sleep 30` }] });
    const [t] = await w.engine.fileTasks(w.project.id, 'Small fix', 'quick-fix');
    await w.until(() => w.store.stepsOf(t!.id).some(s => s.stage === 'gates'));
    await w.stop();
    writeFileSync(flag, '');
    const h2 = createHarness({ dataDir: w.dataDir });
    expect(h2.store.get('tasks', t!.id)).toMatchObject({ state: 'Running', at: 'gates' });
    h2.engine.recover();
    await h2.engine.idle();
    expect(h2.store.get('tasks', t!.id)).toMatchObject({ state: 'Review' });
    expect(h2.store.stepsOf(t!.id).map(s => `${s.stage}:${s.status}`)).toEqual(['builder:pass', 'gates:pass', 'shipper:pass']);
    // world.done() closes the first harness again; hand it the live one instead.
    w = { ...w, done: async () => { await h2.close(); rmSync(w.repo, { recursive: true, force: true }); } };
  });

  it('skips, retries, pauses and sends back', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship', gates: [{ name: 'never', cmd: 'sleep 30' }] });
    const [t] = await w.engine.fileTasks(w.project.id, 'Small fix', 'quick-fix');
    const id = t!.id;
    const inGates = () => w.until(() => w.store.stepsOf(id).some(s => s.stage === 'gates' && s.round === w.task(id).round && s.status === 'running'));
    await inGates();
    w.engine.steer(id, 'pause');
    w.engine.steer(id, 'skip');
    await w.engine.idle();
    // Skipped the gate, then stopped after it because of the pause.
    expect(w.task(id)).toMatchObject({ state: 'Running', paused: true, at: 'shipper' });
    expect(stages(w, id)).toEqual(['builder:pass', 'gates:skip']);
    w.engine.steer(id, 'sendback');
    expect(w.task(id)).toMatchObject({ round: 2, paused: false });
    await inGates();
    w.store.patch('projects', w.project.id, { gates: [] });
    w.engine.steer(id, 'retry');
    await w.engine.idle();
    expect(w.task(id)).toMatchObject({ state: 'Review', round: 2 });
    expect(w.engine.steer(id, 'askship').askShip).toBe(true);
    expect(w.engine.steer(id, 'budget').extraTurns).toBe(60);
    expect(() => w.engine.steer('NOPE-1', 'pause')).toThrow('No such task');
    expect(w.store.eventsOf(id).filter(e => e.who === 'you').map(e => e.text)).toEqual(expect.arrayContaining(['Paused.', 'Skipped this stage.', 'Sent back to the Builder.', 'Retried this stage.']));
  });

  it('starts a new round on the same branch from user feedback', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('Small fix');
    w.engine.sendBack(t.id, 'Make the heading shorter');
    await w.engine.idle();
    expect(w.task(t.id)).toMatchObject({ state: 'Review', round: 2, branch: 'bytery/led-1' });
    expect(w.engine.detail(t.id).rounds).toEqual(['First pass', 'Make the heading shorter']);
    expect(await git(w.repo, ['rev-list', '--count', 'main..bytery/led-1'])).toBe('2');
  });
});

describe('shipping', () => {
  const shipWorld = async (healthy: boolean) => {
    const deployer = fakeDeployer({ healthy });
    const secrets = memSecrets();
    w = await world({ deployer, secrets });
    secrets.save(w.project.id, 'ssh', { key: 'PRIVATE-DEPLOY-KEY' });
    w.store.patch('projects', w.project.id, { autonomy: 'low-risk', budgets: { turns: 200, rounds: 1 }, url: 'https://ledger.test', deploy: { provider: 'ssh', config: { healthUrl: 'https://ledger.test/health' }, connected: true } });
    return deployer;
  };

  it('ships a low risk task on its own: merge, production deploy, health check, Done', async () => {
    const deployer = await shipWorld(true);
    const t = await w.go('Fix the typo in the readme');
    expect(t).toMatchObject({ state: 'Done', preview: 'https://preview.fake.test' });
    expect(deployer.state.deploys).toEqual(['preview', 'production']);
    // The one-time provider setup ran once, before the first deploy.
    expect(deployer.state.setups).toBe(1);
    expect(deployer.state.secretsSeen[0]).toEqual({ key: 'PRIVATE-DEPLOY-KEY' });
    expect(w.store.get('projects', w.project.id)).toMatchObject({ health: 'ok' });
    expect(w.store.deploys(w.project.id).map(d => [d.env, d.ok])).toEqual([['preview', true], ['production', true]]);
    // Merged into main in Bytery's clone, and the worktree is gone.
    expect(await git(w.engine.repoOf(w.project.id), ['ls-tree', '--name-only', 'main'])).toContain('bytery-fake.md');
    expect(existsSync(w.engine.wtOf(t.id))).toBe(false);
    // Deploy credentials never show up in anything an agent or the log saw.
    expect(JSON.stringify(w.store.eventsOf(t.id))).not.toContain('PRIVATE-DEPLOY-KEY');
  });

  it('rolls back and sends the task to the Builder when the health check fails', async () => {
    const deployer = await shipWorld(false);
    const t = await w.go('Fix the typo in the readme');
    expect(deployer.state.rollbacks).toBe(2);
    expect(fired(w, 'revert')).toBe(2);
    // Round 2 failed its health check too, and the round limit of 1 stopped the third.
    expect(t).toMatchObject({ state: 'Blocked', round: 2 });
    const d = w.engine.detail(t.id);
    expect(d.rounds[1]).toContain('failed its health check: https://ledger.test/health answered 503');
    expect(d.events.some(e => e.who === 'guard' && e.text.includes('The previous version is back.'))).toBe(true);
    expect(stages(w, t.id, 2)).toEqual(['builder:pass', 'gates:pass', 'shipper:pass']);
  });

  it('waits in Review for medium risk, and "ask me before shipping" holds a low risk one', async () => {
    const deployer = await shipWorld(true);
    const t = await w.go('Change the database query');
    expect(t).toMatchObject({ state: 'Review', risk: 'Medium' });
    const [low] = await w.engine.fileTasks(w.project.id, 'Fix another typo', 'quick-fix');
    w.engine.steer(low!.id, 'askship');
    await w.engine.idle();
    expect(w.task(low!.id)).toMatchObject({ state: 'Review', risk: 'Low', askShip: true });
    expect(deployer.state.deploys).toEqual(['preview', 'preview']);
    expect(await w.engine.approve(t.id)).toMatchObject({ state: 'Done' });
    expect(deployer.state.deploys.at(-1)).toBe('production');
    await expect(w.engine.approve(t.id)).rejects.toThrow('Only a task in Review');
  });

  it('opens a pull request for a remote repo and merges it on approve', async () => {
    const github = fakeGitHub({ available: true });
    w = await world({ github, fileUrl: true });
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('Add a hello page', null);
    expect(t).toMatchObject({ state: 'Review', pr: 'https://github.com/fake/repo/pull/1' });
    expect(github.state.prs).toMatchObject([{ branch: 'bytery/led-1', base: 'main', title: 'Add a hello page' }]);
    await w.engine.approve(t.id);
    expect(github.state.merged).toEqual([1]);
    expect(w.task(t.id).state).toBe('Done');
  });

  it('scaffolds a New project, creates the private repo and ships', async () => {
    const github = fakeGitHub({ available: true });
    const h = createHarness({ github });
    w = { ...h, done: h.close } as unknown as World;
    const p = await h.engine.createProject({ name: 'Fresh Start', intent: 'A tiny landing page' });
    await h.engine.idle();
    const [t] = h.store.all('tasks');
    expect(t).toMatchObject({ id: 'FRE-1', preset: 'new-project' });
    expect(github.state.repos).toEqual(['fresh-start']);
    expect(h.store.get('projects', p.id)!.repo).toBe('https://github.com/fake/fresh-start');
    expect(h.store.stepsOf(t!.id).map(s => `${s.stage}:${s.status}`)).toEqual(['planner:pass', 'builder:pass', 'gates:pass', 'shipper:pass']);
  });
});

describe('automations', () => {
  it('fires a schedule when it is due, on a fake clock', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    let now = new Date(2026, 0, 5, 1, 0, 0).getTime();
    const auto = createAutomations({ store: w.store, engine: w.engine, github: w.deps.github, parseSchedule, now: () => now });
    const a = w.store.put('automations', { id: 'a1', projectId: w.project.id, name: 'Nightly tidy', trigger: { type: 'schedule', spec: 'daily 02:00' }, preset: 'quick-fix', intent: 'Tidy the readme', on: true, lastTs: null, lastNote: '' });
    await auto.tick();
    expect(w.store.all('tasks')).toHaveLength(0);
    now += 59 * 60_000;
    await auto.tick();
    expect(w.store.all('tasks')).toHaveLength(0);
    now += 2 * 60_000;
    await auto.tick();
    await w.engine.idle();
    const [t] = w.store.all('tasks');
    expect(t).toMatchObject({ auto: 'Nightly tidy', preset: 'quick-fix', state: 'Review' });
    expect(t!.support).toContain('dispatcher');
    expect(w.store.get('automations', a.id)).toMatchObject({ lastTs: now, lastNote: expect.stringContaining('LED-1') });
    // Not again until the next day, and never while it is switched off.
    now += 60 * 60_000;
    await auto.tick();
    expect(w.store.all('tasks')).toHaveLength(1);
    w.store.patch('automations', a.id, { on: false });
    now += 24 * 60 * 60_000;
    await auto.tick();
    expect(w.store.all('tasks')).toHaveLength(1);
  });

  it('files one task per new labelled issue and one after an approval', async () => {
    const github = fakeGitHub({ issues: [{ number: 1, title: 'Old', body: '' }] });
    w = await world({ github });
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    let now = 1_800_000_000_000;
    const auto = createAutomations({ store: w.store, engine: w.engine, github, parseSchedule, now: () => now });
    w.store.put('automations', { id: 'a1', projectId: w.project.id, name: 'Bugs', trigger: { type: 'event', spec: 'issue.labeled:bug' }, preset: 'quick-fix', intent: 'Fix this issue', on: true, lastTs: null, lastNote: '' });
    w.store.put('automations', { id: 'a2', projectId: w.project.id, name: 'Changelog', trigger: { type: 'event', spec: 'task.approved' }, preset: 'quick-fix', intent: 'Update the changelog', on: true, lastTs: null, lastNote: '' });
    await auto.tick();
    expect(w.store.all('tasks')).toHaveLength(0);
    github.state.issues.push({ number: 2, title: 'Crash on save', body: 'It crashes.' });
    now += 60_000;
    await auto.tick();
    expect(w.store.all('tasks')).toHaveLength(0);
    now += 5 * 60_000;
    await auto.tick();
    now += 5 * 60_000;
    await auto.tick();
    await w.engine.idle();
    const tasks = w.store.all('tasks');
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ auto: 'Bugs' });
    expect(tasks[0]!.intent).toContain('GitHub issue #2: Crash on save');
    const mine = await w.go('A change by hand');
    await w.engine.approve(tasks[0]!.id);
    await w.engine.idle();
    await w.engine.approve(mine.id);
    await w.until(() => w.store.all('tasks').length === 3);
    await w.engine.idle();
    expect(w.store.all('tasks').at(-1)).toMatchObject({ auto: 'Changelog' });
    // Approving the automation's own task does not feed the trigger again.
    await w.engine.approve(w.store.all('tasks').at(-1)!.id);
    await w.engine.idle();
    expect(w.store.all('tasks')).toHaveLength(3);
  });

  it('autopilot sends a task in Review back when its pull request checks fail', async () => {
    const github = fakeGitHub({ available: true, checks: 'fail' });
    w = await world({ github, fileUrl: true });
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const auto = createAutomations({ store: w.store, engine: w.engine, github, parseSchedule, now: () => 1_800_000_000_000 });
    const t = await w.go('Small fix');
    expect(t.pr).toBeTruthy();
    await auto.tick();
    expect(w.task(t.id).round).toBe(1);
    w.store.patch('autopilot', 'checks', { on: true });
    const auto2 = createAutomations({ store: w.store, engine: w.engine, github, parseSchedule, now: () => 1_800_000_000_000 });
    github.state.checks = 'fail';
    await auto2.tick();
    github.state.checks = 'pass';
    await w.engine.idle();
    expect(w.task(t.id)).toMatchObject({ state: 'Review', round: 2 });
    expect(w.engine.detail(t.id).rounds[1]).toBe('Fix the failing checks on the pull request');
    expect(w.store.get('autopilot', 'checks')!.lastNote).toContain(t.id);
  });
});

describe('autonomy and snooze', () => {
  it('full-auto ships any risk, and each-stage waits for Resume after every stage', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'full-auto' });
    expect(await w.go('Change the database query')).toMatchObject({ state: 'Done', risk: 'Medium' });
    w.store.patch('projects', w.project.id, { autonomy: 'each-stage' });
    const [t] = await w.engine.fileTasks(w.project.id, 'Fix a typo', 'quick-fix');
    expect(t!.state).toBe('Planned');
    w.engine.moveTask(t!.id, { state: 'Queued' });
    for (const at of ['gates', 'shipper']) {
      await w.engine.idle();
      expect(w.task(t!.id)).toMatchObject({ state: 'Running', paused: true, at });
      w.engine.steer(t!.id, 'resume');
    }
    await w.engine.idle();
    // Low risk, but each-stage always stops in Review.
    expect(w.task(t!.id)).toMatchObject({ state: 'Review', risk: 'Low', paused: false });
  });

  it('skips a snoozed task and wakes it when its time has passed', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'each-stage' });
    let now = Date.now();
    const auto = createAutomations({ store: w.store, engine: w.engine, github: w.deps.github, parseSchedule, now: () => now });
    const [t] = await w.engine.fileTasks(w.project.id, 'Fix a typo', 'quick-fix');
    const until = new Date(now + 3_600_000).toISOString();
    expect(w.engine.moveTask(t!.id, { snoozed: until }).snoozed).toBe(until);
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    w.engine.moveTask(t!.id, { state: 'Queued' });
    await auto.tick();
    await w.engine.idle();
    expect(w.task(t!.id)).toMatchObject({ state: 'Queued', snoozed: until });
    now += 2 * 3_600_000;
    await auto.tick();
    await w.engine.idle();
    expect(w.task(t!.id)).toMatchObject({ state: 'Review', snoozed: null });
    // A label that is not a time still becomes one.
    expect(Date.parse(w.engine.moveTask(t!.id, { snoozed: 'until tomorrow' }).snoozed!)).toBeGreaterThan(Date.now());
  });
});

describe('signal and noise', () => {
  it('counts a review criterion as hit when a finding names it, and as fixed when the next review does not', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship', criteria: [{ id: 'rc-1', text: 'Money is integer cents', hits: 0, fixed: 0 }, { id: 'rc-2', text: 'No dead code', hits: 0, fixed: 0 }] });
    const t = await w.go('A buggy change', null);
    expect(t).toMatchObject({ state: 'Review', round: 2 });
    expect(w.store.get('projects', w.project.id)!.criteria).toEqual([{ id: 'rc-1', text: 'Money is integer cents', hits: 1, fixed: 1 }, { id: 'rc-2', text: 'No dead code', hits: 0, fixed: 0 }]);
  });

  it('counts a guardrail as acted on only when the round after its send-back passes', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    await w.go('A build that will stall');
    expect(w.store.get('guardrails', 'unfinished')).toMatchObject({ fired: 1, acted: 1 });
    // A blocked tool call fires its guardrail, but nothing was sent back, so nothing was acted on.
    await w.go('Do the forbidden thing');
    expect(w.store.get('guardrails', 'branches')).toMatchObject({ fired: 1, acted: 0 });
  });
});

describe('review a pull request', () => {
  it('fetches the pull request named in the intent and reviews its diff, and says so when there is none', async () => {
    w = await world();
    await git(w.repo, ['checkout', '-q', '-b', 'their-branch']);
    writeFileSync(path.join(w.repo, 'pr.txt'), 'from the pull request\n');
    await git(w.repo, ['add', '-A']);
    await git(w.repo, ['commit', '-q', '-m', 'PR work']);
    await git(w.repo, ['update-ref', 'refs/pull/7/head', 'HEAD']);
    await git(w.repo, ['checkout', '-q', 'main']);
    const t = await w.go('Review #7 before we merge it', 'review');
    expect(t).toMatchObject({ state: 'Review', add: 1 });
    const d = w.engine.detail(t.id);
    expect(d.diff).toContain('+from the pull request');
    expect(d.events.some(e => e.lvl === 1 && e.text.startsWith('I fetched pull request #7.'))).toBe(true);
    const plain = await w.go('Review the code', 'review');
    expect(w.engine.detail(plain.id).events.some(e => e.lvl === 1 && e.text.startsWith('The intent names no pull request'))).toBe(true);
    const gone = await w.go('Review https://github.com/x/y/pull/99', 'review');
    expect(w.engine.detail(gone.id).events.some(e => e.lvl === 1 && e.text.startsWith('Pull request #99 could not be fetched'))).toBe(true);
  });
});

describe('load and housekeeping', () => {
  it('gives the Planner and the chat a slot from the same cap as task runs', async () => {
    let live = 0, peak = 0;
    const inner = createFakeRunner({ delayMs: 25 });
    const runner: Runner = { name: 'fake', run: async o => { peak = Math.max(peak, ++live); try { return await inner.run(o); } finally { live--; } } };
    w = await world({ runner, concurrency: 1 });
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const other = await w.engine.createProject({ name: 'Other', repo: w.repo });
    w.store.patch('projects', other.id, { autonomy: 'before-ship' });
    const [a] = await w.engine.fileTasks(w.project.id, 'first', 'quick-fix');
    expect(a!.state).toBe('Running');
    const planned = w.engine.fileTasks(other.id, 'Add a page');
    const reply = createChat({ store: w.store, engine: w.engine, dataDir: w.dataDir }).send('What is running?').reply;
    const [tasks, chat] = await Promise.all([planned, reply]);
    await w.engine.idle();
    expect(chat.text).toContain('fake chief');
    expect(w.task(tasks[0]!.id).state).toBe('Review');
    expect(peak).toBe(1);
  });

  it('deletes level 3 detail and run folders of finished tasks after 30 days, and keeps the headlines', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'full-auto' });
    const done = await w.go('Fix a typo');
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const open = await w.go('Fix another typo');
    expect([done.state, open.state]).toEqual(['Done', 'Review']);
    const now = Date.now(), old = now - 31 * 86_400_000;
    const ev = (taskId: string, lvl: 1 | 3, ts: number) => w.store.event({ projectId: w.project.id, taskId, round: 1, stage: 'builder', who: 'builder', kind: lvl === 3 ? 'tool' : 'line', lvl, text: `marker ${lvl} ${ts === old ? 'old' : 'new'}`, ts });
    ev(done.id, 3, old); ev(done.id, 1, old); ev(done.id, 3, now); ev(open.id, 3, old);
    const runs = (id: string) => path.join(w.dataDir, 'runs', id.toLowerCase());
    for (const dir of [runs(done.id), runs(open.id)]) utimesSync(dir, new Date(old), new Date(old));
    // The automations loop does this once a day.
    await createAutomations({ store: w.store, engine: w.engine, github: w.deps.github, parseSchedule, now: () => now }).tick();
    const markers = (id: string) => w.store.eventsOf(id).filter(e => e.text.startsWith('marker')).map(e => e.text);
    expect(markers(done.id)).toEqual(['marker 1 old', 'marker 3 new']);
    expect(markers(open.id)).toEqual(['marker 3 old']);
    expect([existsSync(runs(done.id)), existsSync(runs(open.id))]).toEqual([false, true]);
  });

  it('waits for a running task to stop before it deletes the project', async () => {
    w = await world({ runner: createFakeRunner({ delayMs: 200 }) });
    const [t] = await w.engine.fileTasks(w.project.id, 'Small fix', 'quick-fix');
    await w.until(() => existsSync(w.engine.wtOf(t!.id)));
    const wt = w.engine.wtOf(t!.id);
    await w.engine.deleteProject(w.project.id);
    await w.engine.idle();
    expect([w.store.all('tasks'), w.store.all('steps'), w.store.all('projects')]).toEqual([[], [], []]);
    expect(existsSync(wt)).toBe(false);
  });

  it('keeps host tokens out of gates and serves only pictures from the worktree as screenshots', async () => {
    const inner = createFakeRunner();
    const outside = path.join(mkdtempSync(path.join(tmpdir(), 'bytery-out-')), 'key.png');
    writeFileSync(outside, 'host secret');
    const runner: Runner = {
      name: 'fake',
      async run(o) {
        const r = await inner.run(o);
        if (o.role !== 'qa') return r;
        writeFileSync(path.join(o.cwd, 'after.png'), 'png');
        writeFileSync(path.join(o.cwd, 'notes.txt'), 'text');
        return { ...r, text: r.text.replace('"screenshots": []', `"screenshots": ["after.png", "notes.txt", ${JSON.stringify(outside)}, "../../bytery.db"]`) };
      },
    };
    process.env.GH_TOKEN = 'host-token';
    try {
      w = await world({ runner });
      w.store.patch('projects', w.project.id, { autonomy: 'before-ship', gates: [{ name: 'no host token', cmd: 'test -z "$GH_TOKEN"' }] });
      const t = await w.go('Make it faster', 'perf');
      expect(t.state).toBe('Review');
      expect(stages(w, t.id)).toContain('gates:pass');
      expect(w.engine.detail(t.id).shots).toEqual([{ label: 'after', url: '/shots/led-1/after.png' }]);
    } finally { delete process.env.GH_TOKEN; rmSync(path.dirname(outside), { recursive: true, force: true }); }
  });
});

describe('ship path', () => {
  it('reverts the merge on the base branch when the health check fails, and brings it back when the next round ships', async () => {
    const deployer = fakeDeployer({ healthy: false });
    w = await world({ deployer });
    // Round 1 merges, fails its health check and is reverted. Round 2 is held at its gate so the branch can be looked at.
    const hold = 'grep -q "round 1" bytery-fake.md || while [ ! -e ../../go ]; do sleep 0.05; done';
    w.store.patch('projects', w.project.id, { autonomy: 'low-risk', url: 'https://ledger.test', deploy: { provider: 'ssh', config: {}, connected: true }, gates: [{ name: 'hold', cmd: hold }] });
    const repoDir = w.engine.repoOf(w.project.id);
    const onMain = () => git(repoDir, ['ls-tree', '--name-only', 'main']);
    // A remote takes a push to main only when main is not checked out there.
    await git(w.repo, ['checkout', '-q', '--detach']);
    const [t] = await w.engine.fileTasks(w.project.id, 'Fix the typo in the readme', 'quick-fix');
    await w.until(() => w.task(t!.id).round === 2);
    expect(await onMain()).not.toContain('bytery-fake.md');
    expect(await git(repoDir, ['log', '-1', '--format=%s', 'main'])).toMatch(/^Revert "Merge bytery\/led-1"/);
    expect(await git(w.repo, ['log', '-1', '--format=%s', 'main'])).toMatch(/^Revert /);
    expect(w.engine.detail(t!.id).rounds[1]).toContain('I reverted the merge on main.');
    expect(w.store.get('guardrails', 'revert')).toMatchObject({ fired: 1, acted: 0 });
    deployer.state.healthy = true;
    writeFileSync(path.join(w.dataDir, 'go'), '');
    await w.engine.idle();
    expect(w.task(t!.id).state).toBe('Done');
    expect(await onMain()).toContain('bytery-fake.md');
    expect(await git(w.repo, ['ls-tree', '--name-only', 'main'])).toContain('bytery-fake.md');
    expect(w.store.get('guardrails', 'revert')).toMatchObject({ fired: 1, acted: 1 });
    expect(deployer.state.rollbacks).toBe(1);
  });

  it('refuses a send-back while the task is shipping, and stops autopilot at the round limit', async () => {
    let release = () => {};
    const gate = new Promise<void>(r => { release = r; });
    const base = fakeDeployer();
    const github = fakeGitHub({ available: true, checks: 'fail' });
    w = await world({ github, fileUrl: true, deployer: { provider: base.provider, checkHealth: async () => { await gate; return { ok: true, status: 200 }; } } });
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship', budgets: { turns: 200, rounds: 0 }, url: 'https://ledger.test', deploy: { provider: 'ssh', config: {}, connected: true } });
    w.store.patch('autopilot', 'checks', { on: true });
    const t = await w.go('Small fix');
    await createAutomations({ store: w.store, engine: w.engine, github, parseSchedule, now: () => 1_800_000_000_000 }).tick();
    // No loop-back rounds are left, so autopilot did not start one.
    expect(w.task(t.id)).toMatchObject({ state: 'Blocked', round: 1, needs: expect.stringContaining('Round limit') });
    w.engine.moveTask(t.id, { state: 'Review' });
    const shipped = w.engine.approve(t.id);
    await w.until(() => base.state.deploys.includes('production'));
    expect(() => w.engine.sendBack(t.id, 'One more thing')).toThrow('shipping');
    expect(() => w.engine.steer(t.id, 'stop')).toThrow('shipping');
    release();
    expect(await shipped).toMatchObject({ state: 'Done', round: 1 });
  });

  it('autopilot starts a Builder round for merge conflicts and for new review comments, each once', async () => {
    const github = fakeGitHub({ available: true });
    w = await world({ github, fileUrl: true });
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const auto = () => createAutomations({ store: w.store, engine: w.engine, github, parseSchedule, now: () => 1_800_000_000_000 }).tick();
    const t = await w.go('Small fix');
    github.state.pr = { mergeable: 'conflict', reviewComments: [{ id: 11, body: 'Rename this', path: 'a.ts' }, { id: 12, body: 'Add a test', path: '' }] };
    await auto();
    expect(w.task(t.id).round).toBe(1);
    w.store.patch('autopilot', 'conflicts', { on: true });
    w.store.patch('autopilot', 'comments', { on: true });
    await auto();
    await w.engine.idle();
    expect(w.engine.detail(t.id).rounds[1]).toBe('Rebase onto the base branch and resolve the merge conflicts');
    github.state.pr = { ...github.state.pr, mergeable: 'clean' };
    await auto();
    await w.engine.idle();
    expect(w.task(t.id)).toMatchObject({ state: 'Review', round: 3 });
    expect(w.store.kv.get<{ findings: string }>(`ctx:${t.id}`)!.findings).toBe('Address these review comments on the pull request:\n- a.ts: Rename this\n- Add a test');
    expect(w.store.get('autopilot', 'comments')!.lastNote).toBe(`${t.id}: sent back with 2 review comments`);
    // The same comments are not sent again. A new one is.
    await auto();
    expect(w.task(t.id).round).toBe(3);
    github.state.pr = { mergeable: 'clean', reviewComments: [...github.state.pr.reviewComments, { id: 13, body: 'Typo', path: 'b.ts' }] };
    await auto();
    await w.engine.idle();
    expect(w.task(t.id).round).toBe(4);
    expect(w.store.kv.get<{ findings: string }>(`ctx:${t.id}`)!.findings).toBe('Address these review comments on the pull request:\n- b.ts: Typo');
  });
});

describe('blockers that settle themselves', () => {
  it('does not stop tasks when the deploy cannot start: one question for the project, shipping waits, and it clears when the settings change', async () => {
    const deployer = fakeDeployer();
    let token = false;
    const real = deployer.provider;
    deployer.provider = id => ({ ...real(id), deploy: async ctx => (token ? real(id).deploy(ctx) : { ok: false, url: null, id: null, note: 'No Vercel token is stored for this project.' }) });
    w = await world({ deployer });
    // Low risk tasks would ship on their own here.
    w.store.patch('projects', w.project.id, { autonomy: 'low-risk', deploy: { provider: 'vercel', config: {}, connected: false } });
    const [a] = await w.engine.fileTasks(w.project.id, 'First small fix', 'quick-fix');
    const [b] = await w.engine.fileTasks(w.project.id, 'Second small fix', 'quick-fix');
    await w.engine.idle();
    // Nobody is blocked and the Builder got no extra round: both wait in Review, with one question in the Inbox.
    for (const t of [a!, b!]) expect(w.task(t.id)).toMatchObject({ state: 'Review', round: 1, preview: null, needs: 'Ready. Shipping waits for the deploy settings to be fixed.' });
    const open = w.store.all('questions').filter(q => q.status === 'open');
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ from: 'shipper', short: 'The deploy cannot run: No Vercel token is stored for this project.' });
    await expect(w.engine.approve(a!.id)).rejects.toThrow('Fix the deploy settings first');
    token = true;
    w.engine.settingsChanged(w.project.id);
    await w.engine.idle();
    expect(w.store.all('questions').map(q => q.status)).toEqual(['answered']);
    await w.engine.approve(a!.id);
    await w.engine.idle();
    expect(w.task(a!.id).state).toBe('Done');
  });

  it('asks a repeated question once: the second task waits on the first one\'s question, and one answer serves both', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const [a] = await w.engine.fileTasks(w.project.id, 'First: ask the human which option to build', 'quick-fix');
    const [b] = await w.engine.fileTasks(w.project.id, 'Second: ask the human which option to build', 'quick-fix');
    await w.engine.idle();
    const qs = w.store.all('questions');
    expect(qs).toHaveLength(1);
    for (const t of [a!, b!]) expect(w.task(t.id)).toMatchObject({ state: 'Blocked', needs: 'Which option should I build?' });
    w.engine.answer(qs[0]!.id, 0);
    await w.engine.idle();
    for (const t of [a!, b!]) expect(w.task(t.id)).toMatchObject({ state: 'Review', needs: null });
    // A third task asking the same thing later gets the earlier answer and never reaches the Inbox.
    const c = await w.go('Third: ask the human which option to build');
    expect(c.state).toBe('Review');
    expect(w.store.all('questions')).toHaveLength(1);
    expect(w.store.eventsOf(c.id).some(e => e.who === 'chief' && e.text.includes('The answer from before stands: The simple one'))).toBe(true);
  });

  it('has the Chief close an open question when a change settles it', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('Please ask the human which option to build');
    expect(t.state).toBe('Blocked');
    w.engine.triage(w.project.id, 'The user added a decision. That is enough to decide this.');
    await w.engine.idle();
    expect(w.store.all('questions')[0]!.answer).toContain('answered by the Chief of staff');
    expect(w.task(t.id)).toMatchObject({ state: 'Review', needs: null });
  });

  it('moves the task on when its question is dismissed, instead of leaving it blocked with nothing to answer', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('Please ask the human which option to build');
    expect(w.engine.dismiss(w.store.all('questions')[0]!.id)).toMatchObject({ status: 'dismissed' });
    await w.engine.idle();
    expect(w.task(t.id)).toMatchObject({ state: 'Review', needs: null });
  });

  it('leaves a question open when the change does not settle it', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('Please ask the human which option to build');
    w.engine.settingsChanged(w.project.id);
    await w.engine.idle();
    expect(w.task(t.id).state).toBe('Blocked');
    expect(w.store.all('questions')[0]).toMatchObject({ status: 'open' });
  });
});

describe('a plan of several tasks builds one app', () => {
  it('starts the next task from the one waiting in Review, shows only its own change, and ships them in order', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const a = await w.go('Add the first page');
    const b = await w.go('Add the second page');
    expect(a.state).toBe('Review');
    expect(b.state).toBe('Review');
    expect(w.task(b.id).needs).toBe(`Ready. It builds on ${a.id}, so ship that one first.`);
    // The second branch holds the first one's commits, and its own diff does not count them twice.
    const log = await git(w.engine.wtOf(b.id), ['log', '--format=%s', 'main..HEAD']);
    expect(log).toContain(a.title);
    expect(w.task(b.id).add).toBeLessThanOrEqual(w.task(a.id).add! + 2);
    await expect(w.engine.approve(b.id)).rejects.toThrow(`Ship ${a.id} first`);
    await w.engine.approve(a.id);
    await w.engine.idle();
    await w.engine.approve(b.id);
    await w.engine.idle();
    expect([w.task(a.id).state, w.task(b.id).state]).toEqual(['Done', 'Done']);
  });

  it('deletes a task with its worktree and leaves the others alone', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const a = await w.go('Add the first page');
    const wt = w.engine.wtOf(a.id);
    expect(existsSync(wt)).toBe(true);
    await w.engine.deleteTask(a.id);
    expect(w.store.get('tasks', a.id)).toBeNull();
    expect(existsSync(wt)).toBe(false);
    await expect(w.engine.deleteTask(a.id)).rejects.toThrow('No such task');
  });
});

describe('per-project switches', () => {
  it('skips an optional stage the project switched off', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { stagesOff: ['security', 'qa', 'builder'] as never });
    const t = await w.go('Add a streak counter');
    const ran = w.store.all('steps').filter(s => s.taskId === t.id && s.status === 'pass').map(s => s.stage);
    expect(ran).not.toContain('security');
    expect(ran).not.toContain('qa');
    // A required stage cannot be left out, whatever is stored.
    expect(ran).toContain('builder');
    expect(w.task(t.id).state).toBe('Done');
  });
});

describe('diff pattern waivers', () => {
  it('asks the user once when the Builder keeps a flagged line, and allows exactly those lines', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('A migration that drops the old table', 'feature');
    // Round 1 sends it back, round 2 has the same line: the engine asks instead of looping.
    expect(t).toMatchObject({ state: 'Blocked', at: 'security', round: 2 });
    const q = w.store.all('questions').find(x => x.status === 'open')!;
    expect(q).toMatchObject({ from: 'security', needsHuman: true, options: ['Allow these lines in this task', 'Send it back to the Builder', 'Stop the task'] });
    expect(q.detail).toContain('migrate.sql: DROP TABLE IF EXISTS old_notes;');
    w.engine.answer(q.id, 0);
    await w.engine.idle();
    expect(w.task(t.id)).toMatchObject({ state: 'Review', round: 2 });
    expect(w.store.all('decisions').some(d => d.text.includes('migrate.sql: DROP TABLE IF EXISTS old_notes; (destructive-sql)'))).toBe(true);
  });
});

describe('stalls, setup trouble and checked files', () => {
  it('stops a task that fails the same check for the same reason three rounds in a row', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship', gates: [{ name: 'lint', cmd: 'bytery-no-such-command' }] });
    const t = await w.go('Add a streak counter');
    expect(t).toMatchObject({ state: 'Blocked', at: 'gates', round: 3 });
    const q = w.store.all('questions').find(x => x.status === 'open')!;
    expect(q.short).toContain('Stalled: 3 rounds in a row failed at');
    expect(q.options[0]).toBe('Try again with a fresh diagnosis');
    // A check that could not run is named as a setup problem, and round 3 was told the last fix did not work.
    const d = w.engine.detail(t.id);
    expect(d.events.some(e => e.text.includes('could not run. It looks like a setup problem'))).toBe(true);
    expect(d.rounds[1]).toContain('could not run');
    w.engine.answer(q.id, 1);
    expect(w.task(t.id).needs).toContain('Stopped by you');
  });

  it('refuses an approval when the files changed after the crew checked them', async () => {
    w = await world();
    w.store.patch('projects', w.project.id, { autonomy: 'before-ship' });
    const t = await w.go('Add a streak counter');
    expect(t.state).toBe('Review');
    writeFileSync(path.join(w.engine.wtOf(t.id), 'late.txt'), 'added after QA\n');
    await expect(w.engine.approve(t.id)).rejects.toThrow('changed after the crew checked them');
    expect(w.task(t.id).state).toBe('Review');
    rmSync(path.join(w.engine.wtOf(t.id), 'late.txt'));
    expect((await w.engine.approve(t.id)).state).toBe('Done');
  });
});
