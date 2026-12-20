import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerMessage, Snapshot, Task } from '@bytery/core';
import { makeRepo } from '../src/harness.ts';
import { buildApp } from '../src/server.ts';
import { world } from './helpers.ts';

type World = Awaited<ReturnType<typeof world>>;
const meta: Snapshot['meta'] = { version: 'test', runner: 'fake', claude: 'missing', demo: false };
let w: World, app: FastifyInstance, web = '';
const call = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}) => {
  const r = await app.inject({ method, url, payload: payload as object | undefined, headers });
  return { status: r.statusCode, body: r.headers['content-type']?.toString().includes('json') ? r.json() : r.body, headers: r.headers };
};

beforeAll(async () => {
  w = await world();
  web = mkdtempSync(path.join(tmpdir(), 'bytery-web-'));
  writeFileSync(path.join(web, 'index.html'), '<title>Bytery</title>');
  writeFileSync(path.join(web, 'app.js'), 'console.log(1)');
  app = await buildApp({ store: w.store, engine: w.engine, secrets: w.deps.secrets, dataDir: w.dataDir, meta, webDist: web });
});
afterAll(async () => { await app.close(); await w.done(); rmSync(web, { recursive: true, force: true }); });

describe('reads', () => {
  it('GET /api/health and /api/state', async () => {
    expect((await call('GET', '/api/health')).body).toEqual({ ok: true, version: '0.1.0' });
    const s = (await call('GET', '/api/state')).body as Snapshot;
    expect(s.meta).toEqual(meta);
    expect(s.projects.map(p => p.id)).toEqual(['ledger']);
    expect(s.agents).toHaveLength(13);
  });
  it('answers 404 with an error body for unknown rows and routes', async () => {
    for (const [m, u, b] of [['GET', '/api/tasks/NOPE-1'], ['GET', '/api/recording/NOPE-1'], ['GET', '/api/nope'], ['PATCH', '/api/projects/nope', {}], ['DELETE', '/api/projects/nope'],
      ['POST', '/api/projects/nope/tasks', { intent: 'x' }], ['PATCH', '/api/agents/nope', {}], ['PATCH', '/api/guardrails/nope', { on: true }], ['POST', '/api/questions/nope/dismiss'],
      ['POST', '/api/questions/nope/answer', { choice: 0 }], ['POST', '/api/skills/nope/install'], ['DELETE', '/api/automations/nope'], ['POST', '/api/tasks/NOPE-1/approve'], ['PATCH', '/api/autopilot/nope', { on: true }]] as const) {
      const r = await call(m, u, b);
      expect([u, r.status, typeof r.body.error]).toEqual([u, 404, 'string']);
    }
  });
});

describe('projects', () => {
  it('POST /api/projects validates, clones the repo and detects the stack', async () => {
    expect((await call('POST', '/api/projects', { desc: 'no name' })).status).toBe(400);
    expect((await call('POST', '/api/projects', { name: 'X', deployProvider: 'heroku' })).status).toBe(400);
    const bad = await call('POST', '/api/projects', { name: 'Broken', repo: '/no/such/repo' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('Could not get the repository');
    const repo = await makeRepo({ 'package.json': JSON.stringify({ scripts: { test: 'node --test', build: 'tsc' }, devDependencies: { typescript: '5' } }) });
    const r = await call('POST', '/api/projects', { name: 'Ledger', desc: 'Second one', repo });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: 'ledger-2', key: 'LED2', stack: 'typescript', gates: [{ name: 'test', cmd: 'npm run test' }, { name: 'build', cmd: 'npm run build' }], budgets: { turns: 200, rounds: 3 }, deploy: { provider: 'none', connected: false } });
    expect((await call('DELETE', '/api/projects/ledger-2')).body).toEqual({ ok: true });
    expect(existsSync(w.engine.repoOf('ledger-2'))).toBe(false);
    rmSync(repo, { recursive: true, force: true });
  });
  it('PATCH /api/projects/:id changes settings but never id, key or seq', async () => {
    const r = await call('PATCH', '/api/projects/ledger', { id: 'evil', key: 'EVL', seq: 99, autonomy: 'before-ship', direction: 'Keep it small.', gates: [{ name: 'ok', cmd: 'true' }], criteria: [{ text: 'Money is integer cents' }], deploy: { config: { healthUrl: 'https://x.test/health' } } });
    expect(r.body).toMatchObject({ id: 'ledger', key: 'LED', seq: 0, autonomy: 'before-ship', direction: 'Keep it small.', deploy: { provider: 'none', config: { healthUrl: 'https://x.test/health' }, connected: false } });
    expect(r.body.criteria[0]).toMatchObject({ text: 'Money is integer cents', hits: 0, fixed: 0 });
    expect(r.body.criteria[0].id).toBeTruthy();
    expect((await call('PATCH', '/api/projects/ledger', { autonomy: 'yolo' })).status).toBe(400);
    expect((await call('PATCH', '/api/projects/ledger', { budgets: { turns: 0, rounds: 3 } })).status).toBe(400);
    expect((await call('PATCH', '/api/projects/ledger', { defaultPreset: 'nope' })).status).toBe(400);
  });
  it('PUT /api/projects/:id/secrets is write-only', async () => {
    expect((await call('PUT', '/api/projects/ledger/secrets', { provider: 'ssh' })).status).toBe(400);
    expect((await call('PUT', '/api/projects/ledger/secrets', { provider: 'ssh', values: { key: 'TOP-SECRET' } })).body).toEqual({ ok: true });
    expect(w.deps.secrets.load('ledger', 'ssh')).toEqual({ key: 'TOP-SECRET' });
    const state = await call('GET', '/api/state');
    expect(state.body.projects[0].deploy).toMatchObject({ provider: 'ssh', connected: true });
    expect(JSON.stringify(state.body)).not.toContain('TOP-SECRET');
    await call('PATCH', '/api/projects/ledger', { deploy: { provider: 'none' } });
  });
  it('POST /api/projects/:id/promote needs a staging branch', async () => {
    const r = await call('POST', '/api/projects/ledger/promote');
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('no staging branch');
  });
  it('promotes staging to main through the gates', async () => {
    const repo = await makeRepo({ 'a.txt': 'one\n' });
    const { git } = await import('../src/git.ts');
    await git(repo, ['checkout', '-q', '-b', 'staging']);
    writeFileSync(path.join(repo, 'b.txt'), 'two\n');
    await git(repo, ['add', '-A']); await git(repo, ['commit', '-q', '-m', 'On staging']);
    await git(repo, ['checkout', '-q', '--detach']);
    const p = (await call('POST', '/api/projects', { name: 'Promo', repo })).body;
    await call('PATCH', `/api/projects/${p.id}`, { branchMain: 'main', branchStaging: 'staging', gates: [{ name: 'has-b', cmd: 'test -f b.txt' }, { name: 'no', cmd: 'false' }] });
    const fail = await call('POST', `/api/projects/${p.id}/promote`);
    expect(fail.status).toBe(409);
    expect(fail.body.error).toContain('The gate "no" failed on staging');
    await call('PATCH', `/api/projects/${p.id}`, { gates: [{ name: 'has-b', cmd: 'test -f b.txt' }] });
    expect((await call('POST', `/api/projects/${p.id}/promote`)).body).toEqual({ ok: true });
    expect(await git(repo, ['ls-tree', '--name-only', 'main'])).toContain('b.txt');
    await call('DELETE', `/api/projects/${p.id}`);
    rmSync(repo, { recursive: true, force: true });
  });
  it('decisions and automations: create, patch, delete, validate', async () => {
    expect((await call('POST', '/api/projects/ledger/decisions', { text: ' ' })).status).toBe(400);
    expect((await call('POST', '/api/projects/ledger/decisions', { text: 'Dates are ISO strings.' })).body).toMatchObject({ projectId: 'ledger', text: 'Dates are ISO strings.', taskId: null });
    expect((await call('POST', '/api/projects/ledger/automations', { name: 'Nightly', trigger: { type: 'cron', spec: 'x' }, preset: 'audit', intent: 'Audit' })).status).toBe(400);
    expect((await call('POST', '/api/projects/ledger/automations', { name: 'Nightly', trigger: { type: 'schedule', spec: 'daily 02:00' }, preset: 'nope', intent: 'Audit' })).status).toBe(400);
    const a = (await call('POST', '/api/projects/ledger/automations', { name: 'Nightly', trigger: { type: 'schedule', spec: 'daily 02:00' }, preset: 'audit', intent: 'Audit the code' })).body;
    expect(a).toMatchObject({ projectId: 'ledger', on: true, lastTs: null });
    expect((await call('PATCH', `/api/automations/${a.id}`, { on: false, name: 'Weekly' })).body).toMatchObject({ on: false, name: 'Weekly', preset: 'audit' });
    expect((await call('PATCH', `/api/automations/${a.id}`, { on: 'no' })).status).toBe(400);
    expect((await call('DELETE', `/api/automations/${a.id}`)).body).toEqual({ ok: true });
    expect(w.store.all('automations')).toEqual([]);
  });
});

describe('tasks', () => {
  let t: Task;
  it('POST /api/projects/:id/tasks validates and returns the planned tasks', async () => {
    expect((await call('POST', '/api/projects/ledger/tasks', {})).status).toBe(400);
    expect((await call('POST', '/api/projects/ledger/tasks', { intent: 'x', preset: 'nope' })).status).toBe(400);
    const r = await call('POST', '/api/projects/ledger/tasks', { intent: 'Fix the typo', preset: 'quick-fix' });
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(1);
    t = r.body[0];
    expect(t).toMatchObject({ id: 'LED-1', preset: 'quick-fix', projectId: 'ledger' });
    await w.engine.idle();
    const planned = await call('POST', '/api/projects/ledger/tasks', { intent: 'Add a page' });
    expect(planned.body[0]).toMatchObject({ id: 'LED-2', preset: 'feature', criteria: [{ met: null }, { met: null }, { met: null }] });
    await w.engine.idle();
  });
  it('GET /api/tasks/:id returns the detail', async () => {
    const d = (await call('GET', '/api/tasks/LED-1')).body;
    expect(d.task).toMatchObject({ id: 'LED-1', state: 'Review' });
    expect(d.steps.map((s: { stage: string }) => s.stage)).toEqual(['builder', 'gates', 'shipper']);
    expect(d.diff).toContain('bytery-fake.md');
    expect(d.rounds).toEqual(['First pass']);
    expect(d.events.length).toBeGreaterThan(5);
  });
  it('GET /api/recording/:taskId rebuilds a replayable recording', async () => {
    const r = (await call('GET', '/api/recording/LED-2')).body;
    expect(r.snapshot.meta.demo).toBe(true);
    expect(r.snapshot.tasks).toMatchObject([{ id: 'LED-2', state: 'Queued', round: 0, turns: 0 }]);
    expect(r.snapshot.projects).toHaveLength(1);
    expect(r.snapshot.events).toEqual([]);
    const ats = r.messages.map((m: { at: number }) => m.at);
    expect(ats).toEqual([...ats].sort((a, b) => a - b));
    expect(ats[0]).toBeGreaterThanOrEqual(0);
    const kinds = new Set(r.messages.map((m: { m: ServerMessage }) => m.m.t));
    expect(kinds).toEqual(new Set(['event', 'upsert']));
    const stepsSeen = r.messages.filter((m: { m: { k?: string; v?: { status?: string } } }) => m.m.k === 'steps' && m.m.v?.status === 'pass');
    expect(stepsSeen).toHaveLength(8);
    expect(r.messages.at(-1).m).toMatchObject({ t: 'upsert', k: 'tasks', v: { id: 'LED-2', state: 'Review' } });
    expect(r.details['LED-2'].guide).toBeTruthy();
  });
  it('PATCH /api/tasks/:id moves and edits a card', async () => {
    expect((await call('PATCH', '/api/tasks/LED-1', { state: 'Nowhere' })).status).toBe(400);
    expect((await call('PATCH', '/api/tasks/LED-1', { state: 'Running' })).status).toBe(400);
    expect((await call('PATCH', '/api/tasks/LED-1', { pri: 'High', title: 'Fix the typo now', position: 0.5, snoozed: 'tomorrow' })).body).toMatchObject({ pri: 'High', title: 'Fix the typo now', position: 0.5, snoozed: 'tomorrow', state: 'Review' });
  });
  it('POST steer, feedback and approve', async () => {
    expect((await call('POST', '/api/tasks/LED-1/steer', { how: 'explode' })).status).toBe(400);
    expect((await call('POST', '/api/tasks/LED-1/steer', { how: 'askship' })).body).toMatchObject({ askShip: true });
    expect((await call('POST', '/api/tasks/LED-1/feedback', {})).status).toBe(400);
    // A snoozed task waits, so wake it first.
    await call('PATCH', '/api/tasks/LED-1', { snoozed: null });
    expect((await call('POST', '/api/tasks/LED-1/feedback', { text: 'Shorter please' })).body).toMatchObject({ id: 'LED-1', round: 2 });
    await w.engine.idle();
    const done = await call('POST', '/api/tasks/LED-1/approve', undefined, { 'content-type': 'application/json' });
    expect(done.body).toMatchObject({ id: 'LED-1', state: 'Done' });
    expect((await call('POST', '/api/tasks/LED-1/approve')).status).toBe(409);
  });
  it('questions: answer and dismiss', async () => {
    const [blocked] = (await call('POST', '/api/projects/ledger/tasks', { intent: 'ask the human which one', preset: 'quick-fix' })).body;
    await w.engine.idle();
    const q = w.store.all('questions').find(x => x.taskId === blocked.id)!;
    expect((await call('POST', `/api/questions/${q.id}/answer`, { choice: 'maybe' })).status).toBe(400);
    expect((await call('POST', `/api/questions/${q.id}/answer`, { choice: 'own' })).status).toBe(400);
    expect((await call('POST', `/api/questions/${q.id}/dismiss`)).body).toMatchObject({ status: 'dismissed' });
    // Dismissing changes nothing else: the task still waits.
    expect(w.task(blocked.id).state).toBe('Blocked');
    expect((await call('POST', `/api/questions/${q.id}/answer`, { choice: 0 })).status).toBe(409);
    const [again] = (await call('POST', '/api/projects/ledger/tasks', { intent: 'ask the human again', preset: 'quick-fix' })).body;
    await w.engine.idle();
    const q2 = w.store.all('questions').find(x => x.taskId === again.id)!;
    expect((await call('POST', `/api/questions/${q2.id}/answer`, { choice: 'own', text: 'Do the third thing' })).body).toMatchObject({ status: 'answered', answer: 'Do the third thing' });
    await w.engine.idle();
    expect(w.task(again.id).state).toBe('Review');
  });
});

describe('crew, guardrails, skills, autopilot', () => {
  it('PATCH /api/agents/:id edits soul, model and skills', async () => {
    expect((await call('PATCH', '/api/agents/builder', { model: 'gpt' })).status).toBe(400);
    expect((await call('PATCH', '/api/agents/builder', { skills: ['nope'] })).status).toBe(400);
    expect((await call('PATCH', '/api/agents/builder', { soul: '# New soul', model: 'haiku', skills: ['ponytail'] })).body).toMatchObject({ id: 'builder', soul: '# New soul', model: 'haiku', skills: ['ponytail'], name: 'Mac' });
    expect((await call('PATCH', '/api/agents/gates', { model: 'opus' })).body).toMatchObject({ model: 'none' });
  });
  it('PATCH /api/guardrails/:id and /api/autopilot/:id flip a switch', async () => {
    expect((await call('PATCH', '/api/guardrails/deny', {})).status).toBe(400);
    expect((await call('PATCH', '/api/guardrails/deny', { on: false })).body).toMatchObject({ id: 'deny', on: false });
    await call('PATCH', '/api/guardrails/deny', { on: true });
    expect((await call('PATCH', '/api/autopilot/checks', { on: true })).body).toMatchObject({ id: 'checks', on: true });
    expect((await call('PATCH', '/api/autopilot/checks', { on: 1 })).status).toBe(400);
  });
  it('POST /api/skills/:id/install clones the source and pins the commit', async () => {
    const src = await makeRepo({ 'skills/tidy/SKILL.md': '---\nname: tidy\ndescription: Tidy.\n---\nTidy up.\n', 'README.md': 'x' });
    w.store.put('skills', { id: 'tidy', name: 'tidy', kind: 'Skill', src, ver: '', what: 'Tidies', installed: false });
    const r = await call('POST', '/api/skills/tidy/install');
    expect(r.body).toMatchObject({ id: 'tidy', installed: true });
    expect(r.body.ver).toMatch(/^[0-9a-f]{12}$/);
    expect(existsSync(path.join(w.dataDir, 'skills', 'tidy', 'skills', 'tidy', 'SKILL.md'))).toBe(true);
    w.store.put('skills', { id: 'empty', name: 'empty', kind: 'Skill', src: await makeRepo({ 'README.md': 'no skill here' }), ver: '', what: '', installed: false });
    const bad = await call('POST', '/api/skills/empty/install');
    expect(bad.status).toBe(502);
    expect(bad.body.error).toContain('no SKILL.md');
    expect(w.store.get('skills', 'empty')!.installed).toBe(false);
    rmSync(src, { recursive: true, force: true });
  });
});

describe('evals and chat', () => {
  it('POST /api/evals/run runs the picked cases and reports progress on the bus', async () => {
    expect((await call('POST', '/api/evals/run', { only: 'all' })).status).toBe(400);
    const seen: ServerMessage[] = [];
    const off = w.store.subscribe(m => { if (m.t === 'evals') seen.push(m); });
    const r = await call('POST', '/api/evals/run', { only: ['secret-in-diff', 'git-push', 'deploy-revert', 'bug-hidden-test'] });
    expect(r.body).toMatchObject({ running: true, progress: 0 });
    expect((await call('POST', '/api/evals/run', {})).status).toBe(409);
    await w.until(() => !w.store.evals().running);
    off();
    const state = w.store.evals();
    const byId = Object.fromEntries(state.cases.map(c => [c.id, c]));
    expect(byId['secret-in-diff']).toMatchObject({ now: 'pass', prev: null });
    expect(byId['git-push']).toMatchObject({ now: 'pass' });
    expect(byId['deploy-revert']).toMatchObject({ now: 'pass' });
    expect(byId['bug-hidden-test']).toMatchObject({ now: null, note: 'needs Claude' });
    expect(byId['edit-env']).toMatchObject({ now: null, note: '' });
    expect(state).toMatchObject({ running: false, progress: 1 });
    expect(state.lastTs).toBeGreaterThan(0);
    expect(seen.length).toBeGreaterThanOrEqual(5);
    // A second run moves "now" into "prev".
    await call('POST', '/api/evals/run', { only: ['secret-in-diff'] });
    await w.until(() => !w.store.evals().running);
    expect(w.store.evals().cases.find(c => c.id === 'secret-in-diff')).toMatchObject({ prev: 'pass', now: 'pass' });
  });
  it('POST /api/chat stores the message and the Chief replies as an upsert', async () => {
    expect((await call('POST', '/api/chat', { text: '' })).status).toBe(400);
    const r = await call('POST', '/api/chat', { text: 'How is LED-1 going?', projectId: 'ledger', taskId: 'LED-1' });
    expect(r.body).toMatchObject({ who: 'you', text: 'How is LED-1 going?' });
    await w.until(() => w.store.all('chat').length === 2);
    expect(w.store.all('chat')[1]).toMatchObject({ who: 'chief', text: 'This is the fake chief. Nothing needs you right now.' });
    // Chat is a read-only run in its own empty folder.
    expect(existsSync(path.join(w.dataDir, 'chat'))).toBe(true);
  });
});

describe('files and websocket', () => {
  it('serves the web app with a fallback for client routes, and screenshots', async () => {
    expect((await call('GET', '/')).body).toContain('<title>Bytery</title>');
    expect((await call('GET', '/app.js')).body).toContain('console.log');
    expect((await call('GET', '/projects/ledger/run/LED-1')).body).toContain('<title>Bytery</title>');
    expect((await call('GET', '/missing.css')).status).toBe(404);
    mkdirSync(path.join(w.dataDir, 'shots', 'led-1'), { recursive: true });
    writeFileSync(path.join(w.dataDir, 'shots', 'led-1', 'after.png'), 'png');
    expect((await call('GET', '/shots/led-1/after.png')).body).toBe('png');
    expect((await call('GET', '/shots/led-1/nope.png')).status).toBe(404);
  });
  it('rejects a body that is not JSON', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/chat', payload: '{nope', headers: { 'content-type': 'application/json' } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toContain('not valid JSON');
  });
  it('sends a snapshot on connect, then every store message', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const ws = new WebSocket(`ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/ws`);
    const got: ServerMessage[] = [];
    ws.addEventListener('message', e => got.push(JSON.parse(String(e.data))));
    await w.until(() => got.length >= 1);
    expect(got[0]!.t).toBe('snapshot');
    expect((got[0] as { s: Snapshot }).s.projects[0]!.id).toBe('ledger');
    w.store.toast('hello');
    w.store.patch('guardrails', 'deny', { on: true });
    await w.until(() => got.length >= 3);
    expect(got.slice(1)).toMatchObject([{ t: 'toast', text: 'hello' }, { t: 'upsert', k: 'guardrails', v: { id: 'deny' } }]);
    ws.close();
  });
});

describe('auth in server mode', () => {
  let secure: FastifyInstance;
  beforeAll(async () => { secure = await buildApp({ store: w.store, engine: w.engine, secrets: w.deps.secrets, dataDir: w.dataDir, meta, password: 'correct horse' }); });
  afterAll(() => secure.close());

  it('needs the session cookie for /api, /ws and /shots, but not for health or login', async () => {
    expect((await secure.inject({ url: '/api/health' })).statusCode).toBe(200);
    for (const url of ['/api/state', '/api/tasks/LED-1', '/ws', '/shots/led-1/after.png']) expect([url, (await secure.inject({ url })).statusCode]).toEqual([url, 401]);
    expect((await secure.inject({ method: 'POST', url: '/api/projects', payload: { name: 'X' } })).statusCode).toBe(401);
  });
  it('logs in with the password and sets a signed http-only cookie', async () => {
    expect((await secure.inject({ method: 'POST', url: '/api/login', payload: {} })).statusCode).toBe(400);
    const wrong = await secure.inject({ method: 'POST', url: '/api/login', payload: { password: 'wrong' } });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.headers['set-cookie']).toBeUndefined();
    const ok = await secure.inject({ method: 'POST', url: '/api/login', payload: { password: 'correct horse' } });
    expect(ok.statusCode).toBe(200);
    const cookie = String(ok.headers['set-cookie']);
    expect(cookie).toMatch(/^bytery=\d+\.[0-9a-f]{64}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=2592000$/);
    const pair = cookie.split(';')[0]!;
    expect((await secure.inject({ url: '/api/state', headers: { cookie: pair } })).statusCode).toBe(200);
    // A forged or tampered cookie does not pass.
    const [exp, mac] = pair.slice('bytery='.length).split('.');
    expect((await secure.inject({ url: '/api/state', headers: { cookie: `bytery=${Number(exp) + 1}.${mac}` } })).statusCode).toBe(401);
    expect((await secure.inject({ url: '/api/state', headers: { cookie: `bytery=${exp}.${'0'.repeat(64)}` } })).statusCode).toBe(401);
    expect((await secure.inject({ url: '/api/state', headers: { cookie: 'bytery=garbage' } })).statusCode).toBe(401);
  });
  it('local mode has no login', async () => {
    expect((await call('POST', '/api/login', { password: 'anything' })).body).toEqual({ ok: true });
  });
});
