/**
 * node scripts/bench.ts
 * Seeds 200 tasks and 100,000 events in a temp data folder, then times the hot paths.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHarness } from '../apps/server/src/harness.ts';
import { buildApp } from '../apps/server/src/server.ts';

const TASKS = 200, EVENTS = 100_000, PORT = 4479;
const dataDir = mkdtempSync(path.join(tmpdir(), 'bytery-bench-'));
const meta = { version: 'bench', runner: 'fake', claude: 'missing', demo: false } as const;
const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const time = async (n: number, f: () => unknown) => {
  const xs: number[] = [];
  for (let i = 0; i < n; i++) { const t = performance.now(); await f(); xs.push(performance.now() - t); }
  return median(xs).toFixed(2);
};

let h = createHarness({ dataDir });
const now = Date.now();
h.store.put('projects', { id: 'bench', key: 'BEN', name: 'Bench', desc: '', repo: '', stack: '', branchMain: 'main', branchStaging: null, gates: [], budgets: { turns: 200, rounds: 3 }, autonomy: 'before-ship', deploy: { provider: 'none', config: {}, connected: false }, direction: '', criteria: [], defaultPreset: 'feature', url: '', health: 'unknown', seq: TASKS, createdAt: now });
const db = new DatabaseSync(path.join(dataDir, 'bytery.db'));
db.exec('BEGIN');
const task = db.prepare('INSERT INTO tasks (id, data) VALUES (?, ?)');
const step = db.prepare('INSERT INTO steps (id, data) VALUES (?, ?)');
const event = db.prepare('INSERT INTO events (ts, task_id, data) VALUES (?, ?, ?)');
for (let i = 1; i <= TASKS; i++) {
  const id = `BEN-${i}`, done = i <= 150, at = now - (done ? 60 : 0) * 86_400_000;
  task.run(id, JSON.stringify({ id, projectId: 'bench', title: `Task ${i}`, intent: 'Seeded', preset: 'feature', state: done ? 'Done' : 'Review', at: null, pri: 'Med', risk: 'Low', labels: [], round: 1, turns: 20, add: 10, del: 2, criteria: [], branch: null, pr: null, preview: null, needs: null, snoozed: null, auto: null, paused: false, askShip: false, extraTurns: 0, support: [], position: i, createdAt: at, updatedAt: at }));
  for (const stage of ['builder', 'gates', 'security', 'tester', 'reviewer', 'shipper']) step.run(`${id}:1:${stage}`, JSON.stringify({ id: `${id}:1:${stage}`, taskId: id, round: 1, stage, status: 'pass', turns: 3, secs: 10, startedAt: at, output: null, guard: null }));
  for (let e = 0; e < EVENTS / TASKS; e++) {
    const lvl = e % 5 === 0 ? 1 : e % 5 === 1 ? 2 : 3;
    event.run(at + e, id, JSON.stringify({ ts: at + e, projectId: 'bench', taskId: id, round: 1, stage: 'builder', who: 'builder', kind: lvl === 3 ? 'tool' : 'line', lvl, text: 'x'.repeat(200) }));
  }
}
db.exec('COMMIT');
db.close();

const app = await buildApp({ store: h.store, engine: h.engine, secrets: h.deps.secrets, dataDir, meta });
const out: Record<string, string> = {};
out['snapshot() ms'] = await time(30, () => h.store.snapshot(meta));
out['GET /api/tasks/:id ms'] = await time(30, () => app.inject({ url: '/api/tasks/BEN-200' }));
out['GET /api/state ms'] = await time(30, () => app.inject({ url: '/api/state' }));
out['append event ms'] = await time(2000, () => h.store.event({ projectId: 'bench', taskId: 'BEN-200', round: 1, stage: 'builder', who: 'builder', kind: 'tool', lvl: 3, text: 'x'.repeat(200) }));
await app.close();
await h.stop();

// Server start: the real entry point on the seeded data, from process spawn until /api/health answers.
async function start(env: Record<string, string>) {
  const t0 = performance.now();
  const child = spawn(process.execPath, ['apps/server/src/index.ts'], { env: { ...process.env, BYTERY_DATA: dataDir, BYTERY_RUNNER: 'fake', BYTERY_PORT: String(PORT), BYTERY_PASSWORD: '', ...env }, stdio: 'ignore' });
  for (;;) {
    if (await fetch(`http://127.0.0.1:${PORT}/api/health`).then(r => r.ok, () => false)) break;
    if (performance.now() - t0 > 20_000) throw new Error('The server did not start.');
    await new Promise(r => setTimeout(r, 3));
  }
  const ms = (performance.now() - t0).toFixed(0);
  child.kill('SIGTERM');
  await new Promise(r => child.once('exit', r));
  return ms;
}
out['server start ms (node index.ts)'] = await start({});
// `npm start` sets NODE_COMPILE_CACHE. The first start fills the cache, the second is what every later start costs.
const cache = { NODE_COMPILE_CACHE: path.join(dataDir, 'compile-cache') };
await start(cache);
out['server start ms (npm start, cache warm)'] = await start(cache);
rmSync(dataDir, { recursive: true, force: true });
console.table(out);
