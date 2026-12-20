/** The HTTP and WebSocket surface. Every route in docs/ARCHITECTURE.md, bodies checked with zod. */
import { PROVIDERS as DEPLOY_PROVIDERS, PROVIDER_INFO } from './deploy.ts';
import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import { COLUMNS, PRESETS } from '@bytery/core';
import type { Snapshot } from '@bytery/core';
import { runEvals } from '@bytery/evals';
import type { RunEvalsOpts } from '@bytery/evals';
import { createChat } from './chat.ts';
import { UserError } from './engine.ts';
import type { Engine } from './engine.ts';
import type { Secrets } from './ports.ts';
import { buildRecording } from './recording.ts';
import { installSkill } from './skills.ts';
import type { Store } from './store.ts';

export const VERSION = '0.1.0';

export interface AppDeps {
  store: Store;
  engine: Engine;
  secrets: Secrets;
  dataDir: string;
  meta: Snapshot['meta'];
  /** Server mode: every /api and /ws request needs the session cookie. */
  password?: string;
  /** Built web app to serve, when the folder exists. */
  webDist?: string;
  makeRig?: RunEvalsOpts['makeRig'];
}

const PROVIDERS = ['vercel', 'ssh', 'aws', 'actions', 'netlify', 'cloudflare', 'fly', 'render', 'railway', 'none'] as const;
const presetId = z.string().refine(id => PRESETS.some(p => p.id === id), 'Unknown preset');
const trigger = z.object({ type: z.enum(['schedule', 'event']), spec: z.string().min(1) });
const S = {
  project: z.object({ name: z.string().trim().min(1).max(80), desc: z.string().optional(), repo: z.string().optional(), intent: z.string().optional(), deployProvider: z.enum(PROVIDERS).optional() }),
  projectPatch: z.object({
    name: z.string().trim().min(1).max(80), desc: z.string(), repo: z.string(), stack: z.string(), branchMain: z.string().min(1), branchStaging: z.string().min(1).nullable(),
    gates: z.array(z.object({ name: z.string().min(1), cmd: z.string().min(1) })),
    budgets: z.object({ turns: z.number().int().min(1).max(5000), rounds: z.number().int().min(0).max(20) }),
    autonomy: z.enum(['each-stage', 'before-ship', 'low-risk', 'full-auto']),
    deploy: z.object({ provider: z.enum(PROVIDERS), config: z.record(z.string(), z.string()) }).partial(),
    direction: z.string(),
    criteria: z.array(z.object({ id: z.string().optional(), text: z.string().min(1), hits: z.number().default(0), fixed: z.number().default(0) })),
    defaultPreset: presetId, url: z.string(), health: z.enum(['ok', 'pending', 'failed', 'unknown']),
  }).partial(),
  secrets: z.object({ provider: z.enum(PROVIDERS), values: z.record(z.string(), z.string()) }),
  tasks: z.object({ intent: z.string().trim().min(1).max(20_000), preset: presetId.optional() }),
  taskPatch: z.object({ state: z.enum(COLUMNS), position: z.number(), snoozed: z.string().nullable(), pri: z.enum(['Low', 'Med', 'High']), title: z.string().trim().min(1).max(200) }).partial(),
  steer: z.object({ how: z.enum(['pause', 'resume', 'stop', 'skip', 'retry', 'sendback', 'budget', 'askship']) }),
  feedback: z.object({ text: z.string().trim().min(1).max(20_000) }),
  answer: z.object({ choice: z.union([z.number().int().min(0), z.literal('own')]), text: z.string().optional() }),
  agentPatch: z.object({ soul: z.string().min(1), model: z.enum(['opus', 'sonnet', 'haiku', 'none']), skills: z.array(z.string()) }).partial(),
  on: z.object({ on: z.boolean() }),
  automation: z.object({ name: z.string().trim().min(1), trigger, preset: presetId, intent: z.string().trim().min(1) }),
  automationPatch: z.object({ on: z.boolean(), name: z.string().trim().min(1), trigger, preset: presetId, intent: z.string().trim().min(1) }).partial(),
  decision: z.object({ text: z.string().trim().min(1) }),
  evals: z.object({ only: z.array(z.string()).optional() }),
  chat: z.object({ text: z.string().trim().min(1).max(20_000), projectId: z.string().optional(), taskId: z.string().optional() }),
  login: z.object({ password: z.string() }),
};

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { store, engine, secrets, dataDir, meta } = deps;
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  const chat = createChat({ store, engine, dataDir });
  const id = (req: FastifyRequest) => (req.params as { id: string }).id;
  const need = <T>(row: T | null, what: string): T => { if (!row) throw new UserError(`No such ${what}.`, 404); return row; };
  const uid = (p: string) => `${p}-${randomBytes(4).toString('hex')}`;

  // A POST with a JSON content type and no body (approve, dismiss) is fine: it means {}.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    try { done(null, body ? JSON.parse(body as string) : {}); }
    catch { done(Object.assign(new Error('The body is not valid JSON.'), { statusCode: 400 })); }
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: err.issues.map(i => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') });
    if (err instanceof UserError) return reply.code(err.status).send({ error: err.message });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) console.error('bytery:', err);
    return reply.code(status).send({ error: status >= 500 ? 'Something went wrong on the server.' : (err as Error).message });
  });

  // ---------------------------------------------------------------- auth

  // The signing key is random per install and lives in the store, so cookies survive a restart.
  const key = store.kv.get<string>('cookieKey') ?? (() => { const k = randomBytes(32).toString('hex'); store.kv.set('cookieKey', k); return k; })();
  const sign = (exp: string) => createHmac('sha256', key).update(exp).digest('hex');
  const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
  const loggedIn = (req: FastifyRequest) => {
    const [exp, mac] = (/(?:^|;\s*)bytery=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '').split('.');
    return !!exp && !!mac && same(mac, sign(exp)) && Number(exp) > Date.now();
  };
  if (deps.password) {
    app.addHook('onRequest', async (req, reply) => {
      const url = req.url.split('?')[0]!;
      const guarded = url.startsWith('/api/') || url === '/ws' || url.startsWith('/shots/');
      if (guarded && url !== '/api/login' && url !== '/api/health' && !loggedIn(req)) return reply.code(401).send({ error: 'Log in first.' });
    });
  }
  app.post('/api/login', async (req, reply) => {
    const { password } = S.login.parse(req.body);
    if (!deps.password) return { ok: true };
    if (!same(password, deps.password)) return reply.code(401).send({ error: 'Wrong password.' });
    const exp = String(Date.now() + 30 * 86_400_000);
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    reply.header('set-cookie', `bytery=${exp}.${sign(exp)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure}`);
    return { ok: true };
  });

  // ---------------------------------------------------------------- reads

  app.get('/api/health', async () => ({ ok: true, version: VERSION }));
  app.get('/api/state', async () => store.snapshot(meta));
  // The UI builds its deploy forms from this, so field names live in one place (deploy.ts).
  app.get('/api/providers', async () => DEPLOY_PROVIDERS.map(p => ({ id: p.id, ...PROVIDER_INFO[p.id], fields: p.fields })));
  app.get('/api/tasks/:id', async req => engine.detail(id(req)));
  app.get('/api/recording/:taskId', async req => buildRecording(store, engine.detail((req.params as { taskId: string }).taskId), meta));

  // ---------------------------------------------------------------- projects

  app.post('/api/projects', async req => engine.createProject(S.project.parse(req.body)));
  app.patch('/api/projects/:id', async req => {
    const cur = need(store.get('projects', id(req)), 'project');
    const { deploy, criteria, ...rest } = S.projectPatch.parse(req.body);
    const next = { ...cur, ...rest };
    if (criteria) next.criteria = criteria.map(c => ({ ...c, id: c.id ?? uid('rc') }));
    if (deploy) {
      const provider = deploy.provider ?? cur.deploy.provider;
      // `connected` is the server's to say: it is true only when credentials are stored.
      next.deploy = { provider, config: deploy.config ?? cur.deploy.config, connected: secrets.has(cur.id, provider) };
    }
    return store.put('projects', next);
  });
  app.delete('/api/projects/:id', async req => { await engine.deleteProject(id(req)); return { ok: true }; });
  app.put('/api/projects/:id/secrets', async req => {
    const p = need(store.get('projects', id(req)), 'project');
    const { provider, values } = S.secrets.parse(req.body);
    secrets.save(p.id, provider, values);
    store.put('projects', { ...p, deploy: { ...p.deploy, provider, connected: true } });
    return { ok: true };
  });
  app.post('/api/projects/:id/promote', async req => { await engine.promote(id(req)); return { ok: true }; });
  app.post('/api/projects/:id/tasks', async req => { const b = S.tasks.parse(req.body); return engine.fileTasks(id(req), b.intent, b.preset); });
  app.post('/api/projects/:id/decisions', async req => {
    const p = need(store.get('projects', id(req)), 'project');
    return store.put('decisions', { id: uid('d'), projectId: p.id, ts: Date.now(), text: S.decision.parse(req.body).text, taskId: null });
  });
  app.post('/api/projects/:id/automations', async req => {
    const p = need(store.get('projects', id(req)), 'project');
    return store.put('automations', { id: uid('a'), projectId: p.id, ...S.automation.parse(req.body), on: true, lastTs: null, lastNote: '' });
  });

  // ---------------------------------------------------------------- tasks and questions

  app.patch('/api/tasks/:id', async req => engine.moveTask(id(req), S.taskPatch.parse(req.body)));
  app.post('/api/tasks/:id/steer', async req => engine.steer(id(req), S.steer.parse(req.body).how));
  app.post('/api/tasks/:id/feedback', async req => {
    const task = need(store.get('tasks', id(req)), 'task');
    if (task.state === 'Running') throw new UserError('The task is running. Stop it or wait for it first.', 409);
    return engine.sendBack(task.id, S.feedback.parse(req.body).text);
  });
  app.post('/api/tasks/:id/approve', async req => engine.approve(id(req)));
  app.post('/api/questions/:id/answer', async req => { const b = S.answer.parse(req.body); return engine.answer(id(req), b.choice, b.text); });
  app.post('/api/questions/:id/dismiss', async req => store.put('questions', { ...need(store.get('questions', id(req)), 'question'), status: 'dismissed' }));

  // ---------------------------------------------------------------- crew, guardrails, automations

  app.patch('/api/agents/:id', async req => {
    const cur = need(store.get('agents', id(req)), 'agent');
    const b = S.agentPatch.parse(req.body);
    const unknown = b.skills?.find(s => !store.get('skills', s));
    if (unknown) throw new UserError(`There is no skill called "${unknown}".`);
    // Gates run shell commands. Giving them a model would change nothing.
    if (cur.id === 'gates' || cur.id === 'dispatcher') delete b.model;
    return store.put('agents', { ...cur, ...b });
  });
  app.post('/api/skills/:id/install', async req => {
    need(store.get('skills', id(req)), 'skill');
    try { return await installSkill(store, dataDir, id(req)); } catch (e) { throw new UserError(`Could not install it: ${(e as Error).message}`, 502); }
  });
  app.patch('/api/guardrails/:id', async req => store.put('guardrails', { ...need(store.get('guardrails', id(req)), 'guardrail'), on: S.on.parse(req.body).on }));
  app.patch('/api/automations/:id', async req => store.put('automations', { ...need(store.get('automations', id(req)), 'automation'), ...S.automationPatch.parse(req.body) }));
  app.delete('/api/automations/:id', async req => { need(store.get('automations', id(req)), 'automation'); store.remove('automations', id(req)); return { ok: true }; });
  app.patch('/api/autopilot/:id', async req => store.put('autopilot', { ...need(store.get('autopilot', id(req)), 'autopilot switch'), on: S.on.parse(req.body).on }));

  // ---------------------------------------------------------------- evals and chat

  app.post('/api/evals/run', async req => {
    const { only } = S.evals.parse(req.body ?? {});
    const cur = store.evals();
    if (cur.running) throw new UserError('The eval suite is already running.', 409);
    const picked = (cid: string) => !only?.length || only.includes(cid);
    const state = store.setEvals({ ...cur, running: true, progress: 0, cases: cur.cases.map(c => (picked(c.id) ? { ...c, prev: c.now ?? c.prev, now: null, note: '' } : c)) });
    const finish = () => store.setEvals({ ...store.evals(), running: false, progress: 1, lastTs: Date.now() });
    void runEvals({
      only, runner: meta.runner, makeRig: deps.makeRig,
      onProgress: p => {
        const s = store.evals();
        store.setEvals({ ...s, progress: p.done / p.total, cases: s.cases.map(c => (c.id === p.id ? { ...c, now: p.result.status === 'skip' ? null : p.result.status, turns: p.result.turns, note: p.result.note } : c)) });
      },
    }).then(finish, e => { console.error('bytery: evals', e); finish(); });
    return state;
  });
  app.post('/api/chat', async req => { const b = S.chat.parse(req.body); return chat.send(b.text, b.projectId, b.taskId).message; });

  // ---------------------------------------------------------------- websocket and files

  await app.register(fastifyWebsocket);
  await app.register(async scope => {
    scope.get('/ws', { websocket: true }, socket => {
      socket.send(JSON.stringify({ t: 'snapshot', s: store.snapshot(meta) }));
      const off = store.subscribe(m => { if (socket.readyState === 1) socket.send(JSON.stringify(m)); });
      socket.on('close', off);
      socket.on('error', off);
    });
  });

  const shots = path.join(dataDir, 'shots');
  mkdirSync(shots, { recursive: true });
  await app.register(fastifyStatic, { root: shots, prefix: '/shots/', decorateReply: false });
  const web = deps.webDist && existsSync(path.join(deps.webDist, 'index.html')) ? deps.webDist : null;
  if (web) await app.register(fastifyStatic, { root: web, prefix: '/', wildcard: false });
  app.setNotFoundHandler((req, reply) => {
    const url = req.url.split('?')[0]!;
    // Client-side routes all load the app shell.
    if (web && req.method === 'GET' && !url.startsWith('/api/') && !url.startsWith('/shots/') && !path.extname(url)) return reply.sendFile('index.html', web);
    return reply.code(404).send({ error: 'Not found.' });
  });

  return app;
}
