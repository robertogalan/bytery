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
    expect(r.body).toMatchObject({ id: 'ledger-2', key: 'LED2', stack: 'typescript', gates: [{ name: 'test', cmd: 'npm run test' }, { name: 'build', cmd: 'npm run build' }], budgets: { turns: 200, rounds: 100 }, deploy: { provider: 'none', connected: false } });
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
    expect((await call('PUT', '/api/projects/ledger/secrets', { provider: 'ssh', values: { privateKey: 'TOP-SECRET' } })).body).toEqual({ ok: true });
    expect(w.deps.secrets.load('ledger', 'ssh')).toEqual({ privateKey: 'TOP-SECRET' });
    const state = await call('GET', '/api/state');
    expect(state.body.projects[0].deploy).toMatchObject({ provider: 'ssh', connected: true });
    expect(JSON.stringify(state.body)).not.toContain('TOP-SECRET');
    await call('PATCH', '/api/projects/ledger', { deploy: { provider: 'none' } });
  });
  it('GET /api/providers lists every provider, and its field names are exactly what secrets and deploy.config take', async () => {
    const list = (await call('GET', '/api/providers')).body as { id: string; name: string; tag: string; note: string; status: string; fields: { key: string; label: string; secret: boolean; placeholder?: string }[] }[];
    expect(list.map(p => p.id).sort()).toEqual(['actions', 'aws', 'cloudflare', 'fly', 'netlify', 'none', 'railway', 'render', 'ssh', 'vercel']);
    for (const p of list) {
      expect(p, p.id).toMatchObject({ name: expect.any(String), tag: expect.any(String), note: expect.any(String), status: expect.stringMatching(/^(ready|untested|planned)$/) });
      for (const f of p.fields) expect(f, `${p.id}.${f.key}`).toMatchObject({ key: expect.any(String), label: expect.any(String), secret: expect.any(Boolean) });
      const keys = (secret: boolean) => Object.fromEntries(p.fields.filter(f => f.secret === secret).map(f => [f.key, 'x']));
      // Every listed field is accepted where it belongs.
      const patched = await call('PATCH', '/api/projects/ledger', { deploy: { provider: p.id, config: keys(false) } });
      expect([p.id, patched.status, patched.body.deploy?.config]).toEqual([p.id, 200, keys(false)]);
      if (Object.keys(keys(true)).length) {
        expect([p.id, (await call('PUT', '/api/projects/ledger/secrets', { provider: p.id, values: keys(true) })).status]).toEqual([p.id, 200]);
        expect(w.deps.secrets.load('ledger', p.id)).toEqual(keys(true));
      }
      // A secret field is refused as a setting (it would show up in the snapshot), and a setting is refused as a secret.
      for (const f of p.fields) {
        const wrong = f.secret ? await call('PATCH', '/api/projects/ledger', { deploy: { provider: p.id, config: { [f.key]: 'x' } } }) : await call('PUT', '/api/projects/ledger/secrets', { provider: p.id, values: { [f.key]: 'x' } });
        expect([p.id, f.key, wrong.status]).toEqual([p.id, f.key, 400]);
      }
      w.deps.secrets.remove('ledger');
    }
    const unknown = await call('PUT', '/api/projects/ledger/secrets', { provider: 'ssh', values: { key: 'x' } });
    expect(unknown).toMatchObject({ status: 400, body: { error: 'Linux server has no secret called "key". It takes: privateKey.' } });
    await call('PATCH', '/api/projects/ledger', { deploy: { provider: 'none', config: {} } });
  });
  it('refuses repo addresses and branch names that git would read as options', async () => {
    for (const repo of ['--upload-pack=touch /tmp/x', 'ext::sh -c "touch /tmp/x"']) {
      expect([repo, (await call('POST', '/api/projects', { name: 'Evil', repo })).status]).toEqual([repo, 400]);
      expect([repo, (await call('PATCH', '/api/projects/ledger', { repo })).status]).toEqual([repo, 400]);
    }
    expect(w.store.all('projects').map(p => p.id)).not.toContain('evil');
    for (const b of ['-f', '--orphan=x', 'a b', '']) expect([b, (await call('PATCH', '/api/projects/ledger', { branchMain: b })).status]).toEqual([b, 400]);
    expect((await call('PATCH', '/api/projects/ledger', { branchStaging: 'release/1.x' })).body.branchStaging).toBe('release/1.x');
    await call('PATCH', '/api/projects/ledger', { branchStaging: null });
    expect((await call('GET', '/api/tasks/..%2F..%2Fkey')).status).toBe(404);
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
    expect((await call('PATCH', '/api/tasks/LED-1', { pri: 'High', title: 'Fix the typo now', position: 0.5, snoozed: '2030-01-01T08:00:00.000Z' })).body).toMatchObject({ pri: 'High', title: 'Fix the typo now', position: 0.5, snoozed: '2030-01-01T08:00:00.000Z', state: 'Review' });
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
    // Dismissing tells the agent to decide by itself, so the task goes on.
    await w.engine.idle();
    expect(w.task(blocked.id).state).toBe('Review');
    expect((await call('POST', `/api/questions/${q.id}/answer`, { choice: 0 })).status).toBe(409);
    const [again] = (await call('POST', '/api/projects/ledger/tasks', { intent: 'ask the human again', preset: 'quick-fix' })).body;
    await w.engine.idle();
    const q2 = w.store.all('questions').find(x => x.taskId === again.id)!;
    expect((await call('POST', `/api/questions/${q2.id}/answer`, { choice: 'own', text: 'Do the third thing' })).body).toMatchObject({ status: 'answered', answer: 'Do the third thing' });
    await w.engine.idle();
    expect(w.task(again.id).state).toBe('Review');
  });
});

describe('deploy credentials', () => {
  it('DELETE /api/projects/:id/secrets forgets them and marks the project not connected', async () => {
    expect((await call('PUT', '/api/projects/ledger/secrets', { provider: 'vercel', values: { token: 'tok' } })).status).toBe(200);
    expect(w.store.get('projects', 'ledger')!.deploy.connected).toBe(true);
    expect((await call('DELETE', '/api/projects/ledger/secrets')).body).toEqual({ ok: true });
    expect(w.store.get('projects', 'ledger')!.deploy.connected).toBe(false);
    expect(w.deps.secrets.has('ledger', 'vercel')).toBe(false);
  });

  it('shared credentials serve every project, and a project marks itself connected through them', async () => {
    await call('DELETE', '/api/projects/ledger/secrets');
    await call('PATCH', '/api/projects/ledger', { deploy: { provider: 'vercel' } });
    expect(w.store.get('projects', 'ledger')!.deploy.connected).toBe(false);
    expect((await call('PUT', '/api/secrets', { provider: 'vercel', values: { token: 'shared' } })).body).toEqual({ ok: true });
    expect(w.store.get('projects', 'ledger')!.deploy.connected).toBe(true);
    expect(((await call('GET', '/api/providers')).body as { id: string; shared: boolean }[]).find(x => x.id === 'vercel')!.shared).toBe(true);
    // A key the provider does not take is refused here too.
    expect((await call('PUT', '/api/secrets', { provider: 'vercel', values: { nope: 'x' } })).status).toBe(400);
    expect((await call('DELETE', '/api/secrets/vercel')).body).toEqual({ ok: true });
    expect(w.store.get('projects', 'ledger')!.deploy.connected).toBe(false);
  });

  it('a decision can be retired', async () => {
    const d = (await call('POST', '/api/projects/ledger/decisions', { text: 'Deploy with the stored token.' })).body as { id: string };
    expect((await call('DELETE', `/api/decisions/${d.id}`)).body).toEqual({ ok: true });
    expect(w.store.get('decisions', d.id)).toBeFalsy();
    expect((await call('DELETE', `/api/decisions/${d.id}`)).status).toBe(404);
  });

  it('a project logo is a small picture and nothing else', async () => {
    const logo = 'data:image/webp;base64,UklGRhIAAABXRUJQVlA4';
    expect((await call('PATCH', '/api/projects/ledger', { logo })).status).toBe(200);
    expect(w.store.get('projects', 'ledger')!.logo).toBe(logo);
    expect((await call('PATCH', '/api/projects/ledger', { logo: 'https://example.com/a.png' })).status).toBe(400);
    expect((await call('PATCH', '/api/projects/ledger', { logo: 'data:text/html;base64,PGI+' })).status).toBe(400);
    expect((await call('PATCH', '/api/projects/ledger', { logo: '' })).status).toBe(200);
  });

  it('a project can leave out optional stages and guardrails, and nothing else', async () => {
    expect((await call('PATCH', '/api/projects/ledger', { stagesOff: ['qa'], guardrailsOff: ['diff-patterns'] })).status).toBe(200);
    expect(w.store.get('projects', 'ledger')).toMatchObject({ stagesOff: ['qa'], guardrailsOff: ['diff-patterns'] });
    expect((await call('PATCH', '/api/projects/ledger', { stagesOff: ['builder'] })).status).toBe(400);
    await call('PATCH', '/api/projects/ledger', { stagesOff: [], guardrailsOff: [] });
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
    // An agent wrote these files: they are served as inert pictures, and nothing outside the folder is served.
    const shot = await call('GET', '/shots/led-1/after.png');
    expect([shot.headers['content-security-policy'], shot.headers['x-content-type-options']]).toEqual(["sandbox; default-src 'none'", 'nosniff']);
    writeFileSync(path.join(w.dataDir, 'key'), 'KEY-BYTES');
    for (const url of ['/shots/../key', '/shots/%2e%2e/key', '/shots/..%2fkey', '/shots/led-1/../../key', '/shots//etc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fbytery.db']) {
      const r = await app.inject({ url });
      expect([url, r.statusCode === 200 && !r.body.includes('<title>Bytery</title>'), r.body.includes('KEY-BYTES')]).toEqual([url, false, false]);
    }
  });
  it('local mode only answers the app itself: no other site, no other host name', async () => {
    const from = (headers: Record<string, string>, method: 'GET' | 'POST' = 'GET', url = '/api/state') => app.inject({ method, url, headers, payload: method === 'POST' ? { text: 'hi' } : undefined }).then(r => r.statusCode);
    expect(await from({})).toBe(200);
    expect(await from({ origin: 'http://localhost:80' })).toBe(200);
    expect(await from({ host: '127.0.0.1:4400', origin: 'http://127.0.0.1:4400' })).toBe(200);
    expect(await from({ host: 'localhost:5173', origin: 'http://localhost:5173' })).toBe(200);
    expect(await from({ host: '127.0.0.1:4400', origin: 'http://127.0.0.1:5173' })).toBe(200);
    // A page on another site, in the user's browser.
    expect(await from({ origin: 'https://evil.example' })).toBe(403);
    expect(await from({ origin: 'https://evil.example' }, 'POST', '/api/chat')).toBe(403);
    expect(await from({ origin: 'null' }, 'POST', '/api/chat')).toBe(403);
    expect(await from({ origin: 'http://localhost:9999' }, 'POST', '/api/chat')).toBe(403);
    expect(await from({ origin: 'https://evil.example' }, 'GET', '/ws')).toBe(403);
    expect(await from({ origin: 'https://evil.example' }, 'GET', '/shots/led-1/after.png')).toBe(403);
    // DNS rebinding: the attacker's name points at 127.0.0.1, so the Origin matches the Host.
    expect(await from({ host: 'evil.example:4400', origin: 'http://evil.example:4400' })).toBe(403);
    expect(await from({ host: 'evil.example:4400' })).toBe(403);
    // The app shell itself is not guarded.
    expect(await from({ origin: 'https://evil.example' }, 'GET', '/')).toBe(200);
    // Bound to a LAN address on purpose: any host name reaches it, another site still does not.
    const lan = await buildApp({ store: w.store, engine: w.engine, secrets: w.deps.secrets, dataDir: w.dataDir, meta, host: '0.0.0.0' });
    expect((await lan.inject({ url: '/api/state', headers: { host: '192.168.1.20:4400', origin: 'http://192.168.1.20:4400' } })).statusCode).toBe(200);
    expect((await lan.inject({ url: '/api/state', headers: { host: '192.168.1.20:4400', origin: 'https://evil.example' } })).statusCode).toBe(403);
    await lan.close();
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
    // A second browser gets the same messages, and a closed one is forgotten.
    const ws2 = new WebSocket(`ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/ws`);
    const got2: ServerMessage[] = [];
    ws2.addEventListener('message', e => got2.push(JSON.parse(String(e.data))));
    await w.until(() => got2.length >= 1);
    ws.close();
    await new Promise(r => ws.addEventListener('close', r));
    w.store.toast('again');
    await w.until(() => got2.length >= 2);
    expect(got2[1]).toEqual({ t: 'toast', text: 'again' });
    expect(got).toHaveLength(3);
    ws2.close();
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
    // The same routes spelled with escapes are the same routes.
    for (const url of ['/%61pi/state', '/api/%73tate', '/%77s', '/%73hots/led-1/after.png', '/api/state?x=1', '/api/state/']) {
      const r = await secure.inject({ url });
      expect([url, r.statusCode === 200 && !r.body.includes('<title>')]).toEqual([url, false]);
    }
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
  it('locks the login for a minute after five wrong passwords from one address', async () => {
    const login = (password: string, remoteAddress: string) => secure.inject({ method: 'POST', url: '/api/login', payload: { password }, remoteAddress }).then(r => r.statusCode);
    for (let i = 0; i < 5; i++) expect(await login('wrong', '10.0.0.7')).toBe(401);
    expect(await login('wrong', '10.0.0.7')).toBe(429);
    // Even the right password waits, or the limit would only slow a guesser down by one request.
    expect(await login('correct horse', '10.0.0.7')).toBe(429);
    expect(await login('correct horse', '10.0.0.8')).toBe(200);
    // A good login clears the count for that address.
    for (let i = 0; i < 4; i++) expect(await login('wrong', '10.0.0.9')).toBe(401);
    expect(await login('correct horse', '10.0.0.9')).toBe(200);
    for (let i = 0; i < 5; i++) expect(await login('wrong', '10.0.0.9')).toBe(401);
    expect(await login('wrong', '10.0.0.9')).toBe(429);
  });
  it('local mode has no login', async () => {
    expect((await call('POST', '/api/login', { password: 'anything' })).body).toEqual({ ok: true });
  });
});
