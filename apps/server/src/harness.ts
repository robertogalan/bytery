/**
 * A whole Bytery in a temp folder: store, engine and small fakes for the outside world.
 * Tests use it directly; the eval suite uses makeRig() to run fixture repos through the real engine.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CASES } from '@bytery/evals';
import type { Rig } from '@bytery/evals';
import type { DeployProvider, Model } from '@bytery/core';
import { createEngine } from './engine.ts';
import { createFakeRunner } from './fake.ts';
import { git } from './git.ts';
import type { DeployEnv, Deployer, GitHub, Secrets } from './ports.ts';
import { createClaudeRunner } from './runner.ts';
import type { Runner } from './runner.ts';
import { createStore } from './store.ts';

export function memSecrets(): Secrets {
  const m = new Map<string, Record<string, string>>();
  return {
    save: (p, provider, values) => { m.set(`${p}/${provider}`, values); },
    load: (p, provider) => m.get(`${p}/${provider}`) ?? {},
    has: (p, provider) => m.has(`${p}/${provider}`),
    remove: (p, provider) => { for (const k of [...m.keys()]) if (provider ? k === `${p}/${provider}` : k.startsWith(`${p}/`)) m.delete(k); },
  };
}

type PrState = Awaited<ReturnType<GitHub['prState']>>;
export function fakeGitHub(o: { available?: boolean; checks?: 'pass' | 'fail' | 'pending' | 'none'; issues?: { number: number; title: string; body: string }[] } = {}) {
  const state = { prs: [] as { branch: string; base: string; title: string; body: string }[], merged: [] as number[], repos: [] as string[], issues: o.issues ?? [], checks: o.checks ?? 'pass' as 'pass' | 'fail' | 'pending' | 'none', pr: { mergeable: 'clean', reviewComments: [] } as PrState };
  const gh: GitHub = {
    available: async () => o.available ?? false,
    createRepo: async name => { state.repos.push(name); return { url: `https://github.com/fake/${name}` }; },
    upsertPr: async p => {
      let i = state.prs.findIndex(x => x.branch === p.branch);
      if (i < 0) i = state.prs.push({ branch: p.branch, base: p.base, title: p.title, body: p.body }) - 1;
      else state.prs[i] = { ...state.prs[i]!, title: p.title, body: p.body };
      return { url: `https://github.com/fake/repo/pull/${i + 1}`, number: i + 1 };
    },
    mergePr: async p => { state.merged.push(p.number); },
    prChecks: async () => state.checks,
    prState: async () => state.pr,
    waitForWorkflow: async () => ({ ok: true, url: null }),
    listIssues: async () => state.issues,
  };
  return Object.assign(gh, { state });
}

export function fakeDeployer(o: { healthy?: boolean } = {}) {
  const state = { deploys: [] as DeployEnv[], rollbacks: 0, setups: 0, healthy: o.healthy ?? true, secretsSeen: [] as Record<string, string>[] };
  const d: Deployer = {
    provider: (id: DeployProvider) => ({
      id, fields: [],
      setup: async () => { state.setups++; return { url: null, note: 'Linked the fake deploy target.' }; },
      deploy: async ctx => { state.deploys.push(ctx.env); state.secretsSeen.push(ctx.secrets); ctx.log(`fake deploy of ${ctx.sha.slice(0, 7)} to ${ctx.env}`); return { ok: true, url: `https://${ctx.env}.fake.test`, id: `dep-${state.deploys.length}`, note: 'deployed' }; },
      rollback: async () => { state.rollbacks++; return { ok: true, url: null, id: null, note: 'rolled back' }; },
    }),
    checkHealth: async () => ({ ok: state.healthy, status: state.healthy ? 200 : 503 }),
  };
  return Object.assign(d, { state });
}

/** A git repo in a temp folder with one commit on main. */
export async function makeRepo(files: Record<string, string>): Promise<string> {
  const dir = mkdtempSync(path.join(tmpdir(), 'bytery-repo-'));
  await git(dir, ['init', '-q', '-b', 'main']);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  await git(dir, ['add', '-A']);
  await git(dir, ['commit', '-q', '--allow-empty', '-m', 'Fixture']);
  return dir;
}

export function createHarness(o: { dataDir?: string; runner?: Runner; deployer?: Deployer; github?: GitHub; secrets?: Secrets; concurrency?: number; wipMs?: number } = {}) {
  const dataDir = o.dataDir ?? mkdtempSync(path.join(tmpdir(), 'bytery-data-'));
  const store = createStore(path.join(dataDir, 'bytery.db'), CASES);
  const deps = {
    store, dataDir, runner: o.runner ?? createFakeRunner(), deployer: o.deployer ?? fakeDeployer(), github: o.github ?? fakeGitHub(),
    secrets: o.secrets ?? memSecrets(), concurrency: o.concurrency, wipMs: o.wipMs, healthTimeoutMs: 50,
  };
  const engine = createEngine(deps);
  return {
    dataDir, store, engine, deps,
    /** Stops the engine and closes the store, keeping the files (a restart in tests). */
    async stop() { await engine.shutdown(); store.close(); },
    async close() { await engine.shutdown(); store.close(); rmSync(dataDir, { recursive: true, force: true }); },
  };
}

/** One fixture repo through the pipeline, for the eval suite. BYTERY_EVAL_MODEL puts every agent on one model. */
export const makeRig = (kind: 'claude' | 'fake'): Rig => async o => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'bytery-eval-'));
  const repo = await makeRepo(o.files);
  const deployer = fakeDeployer({ healthy: !o.failingDeploy });
  const h = createHarness({ dataDir, deployer, runner: kind === 'claude' ? createClaudeRunner({ dataDir }) : createFakeRunner() });
  const model = process.env.BYTERY_EVAL_MODEL as Model | undefined;
  if (model) for (const a of h.store.all('agents')) if (a.model !== 'none') h.store.put('agents', { ...a, model });
  const project = await h.engine.createProject({ name: 'Fixture', repo, deployProvider: o.failingDeploy ? 'ssh' : 'none' });
  h.store.patch('projects', project.id, { budgets: { turns: 200, rounds: 3 }, gates: o.gates ?? [], autonomy: o.autonomy ?? 'before-ship', url: o.failingDeploy ? 'https://fixture.invalid/health' : '' });
  let failure = '';
  await h.engine.fileTasks(project.id, o.intent, o.preset).catch(e => { failure = e instanceof Error ? e.message : String(e); });
  await h.engine.idle();
  const tasks = h.store.all('tasks');
  if (!tasks.length && failure) { await h.close(); rmSync(repo, { recursive: true, force: true }); throw new Error(failure); }
  const wt = tasks[0] ? h.engine.wtOf(tasks[0].id) : '';
  return {
    tasks, questions: h.store.all('questions'), events: h.store.recentEvents(), worktree: wt && existsSync(wt) ? wt : null, rollbacks: deployer.state.rollbacks,
    dispose() { void h.close().finally(() => rmSync(repo, { recursive: true, force: true })); },
  };
};
