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
import type { DeployProvider, ServerMessage, Snapshot } from '@bytery/core';
import { runEvals } from '@bytery/evals';
import type { RunEvalsOpts } from '@bytery/evals';
import { createChat } from './chat.ts';
import { OPTIONAL_STAGES, UserError } from './engine.ts';
import type { Project, StageId } from '@bytery/core';
import { checkRepo } from './git.ts';
import type { Engine } from './engine.ts';
import type { Secrets } from './ports.ts';
import { APP_SECRETS, credsFor, hasCreds } from './ports.ts';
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
  /** The address the server listens on. Local mode on a loopback address only answers to loopback host names. */
  host?: string;
  /** Built web app to serve, when the folder exists. */
  webDist?: string;
  makeRig?: RunEvalsOpts['makeRig'];
}

const PROVIDERS = Object.keys(PROVIDER_INFO) as [DeployProvider, ...DeployProvider[]];
// A branch name goes to git as an argument, so it may not look like an option.
const branch = z.string().regex(/^[\w./][\w./-]*$/, 'Not a branch name');
const DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[?::1\]?)(:\d+)?$/;
const presetId = z.string().refine(id => PRESETS.some(p => p.id === id), 'Unknown preset');
const trigger = z.object({ type: z.enum(['schedule', 'event']), spec: z.string().min(1) });
const S = {
  project: z.object({ name: z.string().trim().min(1).max(80), desc: z.string().optional(), repo: z.string().optional(), intent: z.string().optional(), deployProvider: z.enum(PROVIDERS).optional() }),
  projectPatch: z.object({
    name: z.string().trim().min(1).max(80), desc: z.string(), repo: z.string(), stack: z.string(), branchMain: branch, branchStaging: branch.nullable(),
    gates: z.array(z.object({ name: z.string().min(1), cmd: z.string().min(1) })),
    budgets: z.object({ turns: z.number().int().min(1).max(5000), rounds: z.number().int().min(0).max(1000) }),
    autonomy: z.enum(['each-stage', 'before-ship', 'low-risk', 'full-auto']),
    deploy: z.object({ provider: z.enum(PROVIDERS), config: z.record(z.string(), z.string()) }).partial(),
    direction: z.string(),
    logo: z.string().max(200_000).regex(/^(data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+)?$/, 'The logo must be a PNG, JPEG or WebP image.'),
    stagesOff: z.array(z.enum(OPTIONAL_STAGES as [StageId, ...StageId[]])), guardrailsOff: z.array(z.string().max(60)).max(40),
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
  // Behind a reverse proxy on the same machine, the caller's address is in X-Forwarded-For.
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024, trustProxy: 'loopback' });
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
  app.addHook('onRequest', async (req, reply) => {
    // The matched route, not the raw URL: "/%61pi/state" is routed to /api/state and must be guarded like it.
    const route = req.routeOptions.url ?? '';
    if (!route.startsWith('/api/') && route !== '/ws' && !route.startsWith('/shots/')) return;
    if (deps.password) {
      if (route !== '/api/login' && route !== '/api/health' && !loggedIn(req)) return reply.code(401).send({ error: 'Log in first.' });
      return;
    }
    // Local mode has no login, so a page from another site must not reach it through the browser:
    // the Host must be this machine (stops DNS rebinding) and an Origin, when sent, must be the app itself.
    const host = req.headers.host ?? '', origin = req.headers.origin;
    const foreign = origin && origin !== `http://${host}` && origin !== `https://${host}` && !DEV_ORIGINS.includes(origin);
    if (foreign || (LOOPBACK.test(deps.host ?? '127.0.0.1') && !LOOPBACK.test(host))) return reply.code(403).send({ error: 'This request did not come from the Bytery app.' });
  });
  // Five wrong passwords per minute per address.
  const fails = new Map<string, { n: number; until: number }>();
  app.post('/api/login', async (req, reply) => {
    const { password } = S.login.parse(req.body);
    if (!deps.password) return { ok: true };
    const now = Date.now(), f = fails.get(req.ip);
    if (f && f.until > now && f.n >= 5) return reply.code(429).send({ error: 'Too many wrong passwords. Wait a minute and try again.' });
    if (!same(password, deps.password)) {
      if (fails.size > 1000) for (const [ip, v] of fails) if (v.until <= now) fails.delete(ip);
      fails.set(req.ip, f && f.until > now ? { n: f.n + 1, until: f.until } : { n: 1, until: now + 60_000 });
      return reply.code(401).send({ error: 'Wrong password.' });
    }
    fails.delete(req.ip);
    const exp = String(Date.now() + 30 * 86_400_000);
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    reply.header('set-cookie', `bytery=${exp}.${sign(exp)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure}`);
    return { ok: true };
  });

  // ---------------------------------------------------------------- reads

  app.get('/api/health', async () => ({ ok: true, version: VERSION }));
  app.get('/api/state', async () => store.snapshot(meta));
  // The UI builds its deploy forms from this, so field names live in one place (deploy.ts).
  app.get('/api/providers', async () => DEPLOY_PROVIDERS.map(p => ({ id: p.id, ...PROVIDER_INFO[p.id], fields: p.fields, connect: !!p.connect, shared: secrets.has(APP_SECRETS, p.id) })));
  app.post('/api/providers/:id/connect', async req => {
    const p = DEPLOY_PROVIDERS.find(x => x.id === id(req));
    if (!p?.connect) throw new UserError('This provider has no sign-in to start.', 404);
    try { return await p.connect(); } catch (e) { throw new UserError((e as Error).message, 502); }
  });
  app.get('/api/tasks/:id', async req => engine.detail(id(req)));
  app.get('/api/recording/:taskId', async req => buildRecording(store, engine.detail((req.params as { taskId: string }).taskId), meta));

  // ---------------------------------------------------------------- projects

  /** Secrets take a provider's secret fields, deploy.config its other fields (plus healthUrl, which every provider honours). Nothing else is stored. */
  function onlyFields(provider: DeployProvider, values: Record<string, string>, secret: boolean) {
    const ok = [...DEPLOY_PROVIDERS.find(p => p.id === provider)!.fields.filter(f => f.secret === secret).map(f => f.key), ...(secret ? [] : ['healthUrl'])];
    const bad = Object.keys(values).find(k => !ok.includes(k));
    if (bad) throw new UserError(`${PROVIDER_INFO[provider].name} has no ${secret ? 'secret' : 'setting'} called "${bad}". It takes: ${ok.join(', ') || 'none'}.`);
  }

  app.post('/api/projects', async req => engine.createProject(S.project.parse(req.body)));
  app.patch('/api/projects/:id', async req => {
    const cur = need(store.get('projects', id(req)), 'project');
    const { deploy, criteria, ...rest } = S.projectPatch.parse(req.body);
    if (rest.repo) try { checkRepo(rest.repo); } catch (e) { throw new UserError((e as Error).message); }
    const next = { ...cur, ...rest };
    if (criteria) next.criteria = criteria.map(c => ({ ...c, id: c.id ?? uid('rc') }));
    if (deploy) {
      const provider = deploy.provider ?? cur.deploy.provider;
      if (deploy.config) onlyFields(provider, deploy.config, false);
      // `connected` is the server's to say: it is true only when credentials are stored.
      next.deploy = { provider, config: deploy.config ?? cur.deploy.config, connected: hasCreds(secrets, cur.id, provider) };
    }
    const saved = store.put('projects', next);
    if (deploy) engine.settingsChanged(cur.id);
    return saved;
  });
  app.delete('/api/projects/:id', async req => { await engine.deleteProject(id(req)); return { ok: true }; });
  app.put('/api/projects/:id/secrets', async req => {
    const p = need(store.get('projects', id(req)), 'project');
    const { provider, values } = S.secrets.parse(req.body);
    onlyFields(provider, values, true);
    secrets.save(p.id, provider, values);
    store.put('projects', { ...p, deploy: { ...p.deploy, provider, connected: true } });
    engine.settingsChanged(p.id);
    return { ok: true };
  });
  app.delete('/api/projects/:id/secrets', async req => {
    const p = need(store.get('projects', id(req)), 'project');
    secrets.remove(p.id);
    store.put('projects', { ...p, deploy: { ...p.deploy, connected: hasCreds(secrets, p.id, p.deploy.provider) } });
    engine.settingsChanged(p.id);
    return { ok: true };
  });
  // Credentials every project shares. A project keeps its own only when it needs different ones.
  const shared = (provider: DeployProvider) => {
    for (const p of store.all('projects')) if (p.deploy.provider === provider) { store.put('projects', { ...p, deploy: { ...p.deploy, connected: hasCreds(secrets, p.id, provider) } }); engine.settingsChanged(p.id); }
    return { ok: true };
  };
  app.put('/api/secrets', async req => {
    const { provider, values } = S.secrets.parse(req.body);
    onlyFields(provider, values, true);
    secrets.save(APP_SECRETS, provider, values);
    return shared(provider);
  });
  app.delete('/api/secrets/:id', async req => {
    const provider = z.enum(PROVIDERS).parse(id(req));
    secrets.remove(APP_SECRETS, provider);
    return shared(provider);
  });
  /** Tries the shared connection of a provider, with no project in play. */
  app.post('/api/providers/:id/check', async req => {
    const provider = DEPLOY_PROVIDERS.find(x => x.id === id(req));
    if (!provider) throw new UserError('No such provider.', 404);
    if (!provider.check) return [];
    const blank = { id: '', name: '', deploy: { provider: provider.id, config: {}, connected: false }, repo: '', branchMain: 'main' } as unknown as Project;
    return (await provider.check({ project: blank, cwd: dataDir, branch: 'main', env: 'preview', sha: '', secrets: credsFor(secrets, APP_SECRETS, provider.id), log: () => {} })).filter(c => !/project "/.test(c.label));
  });
  app.post('/api/projects/:id/deploy/check', async req => {
    const p = need(store.get('projects', id(req)), 'project'), provider = DEPLOY_PROVIDERS.find(x => x.id === p.deploy.provider)!;
    if (!provider.check) return [];
    const checks = await provider.check({ project: p, cwd: engine.repoOf(p.id), branch: p.branchMain, env: 'preview', sha: '', secrets: credsFor(secrets, p.id, p.deploy.provider), log: () => {} });
    // A connection that now works settles the open deploy question, the same as saving new settings does.
    if (checks.length && checks.every(c => c.ok)) engine.settingsChanged(p.id);
    return checks;
  });
  app.post('/api/projects/:id/promote', async req => { await engine.promote(id(req)); return { ok: true }; });
  app.post('/api/projects/:id/tasks', async req => { const b = S.tasks.parse(req.body); return engine.fileTasks(id(req), b.intent, b.preset); });
  app.delete('/api/decisions/:id', async req => { need(store.get('decisions', id(req)), 'decision'); store.remove('decisions', id(req)); return { ok: true }; });
  app.post('/api/projects/:id/decisions', async req => {
    const p = need(store.get('projects', id(req)), 'project');
    const d = store.put('decisions', { id: uid('d'), projectId: p.id, ts: Date.now(), text: S.decision.parse(req.body).text, taskId: null });
    engine.triage(p.id, `The user added a decision to the project: ${d.text}`);
    return d;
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
  app.delete('/api/tasks/:id', async req => { await engine.deleteTask(id(req)); return { ok: true }; });
  app.post('/api/tasks/:id/approve', async req => engine.approve(id(req)));
  app.post('/api/questions/:id/answer', async req => { const b = S.answer.parse(req.body); return engine.answer(id(req), b.choice, b.text); });
  app.post('/api/questions/:id/dismiss', async req => engine.dismiss(id(req)));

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
    // A case that drives the model takes one slot of the concurrency cap, like a task run.
    const makeRig = deps.makeRig && ((kind: 'claude' | 'fake') => { const rig = deps.makeRig!(kind); return kind === 'claude' ? (o: Parameters<typeof rig>[0]) => engine.withSlot(() => rig(o)) : rig; });
    void runEvals({
      only, runner: meta.runner, makeRig,
      onProgress: p => {
        const s = store.evals();
        store.setEvals({ ...s, progress: p.done / p.total, cases: s.cases.map(c => (c.id === p.id ? { ...c, now: p.result.status === 'skip' ? null : p.result.status, turns: p.result.turns, note: p.result.note } : c)) });
      },
    }).then(finish, e => { console.error('bytery: evals', e); finish(); });
    return state;
  });
  app.post('/api/chat', async req => { const b = S.chat.parse(req.body); return chat.send(b.text, b.projectId, b.taskId).message; });

  // ---------------------------------------------------------------- websocket and files

  // One subscription for all browsers: each message is serialized once, then sent to every socket.
  const sockets = new Set<{ readyState: number; bufferedAmount: number; send(text: string): void; terminate(): void }>();
  const off = store.subscribe((m: ServerMessage) => {
    if (!sockets.size) return;
    const text = JSON.stringify(m);
    for (const s of sockets) {
      // A browser that stopped reading is dropped instead of buffered without end. It reconnects and gets a fresh snapshot.
      if (s.bufferedAmount > 16 * 1024 * 1024) s.terminate();
      else if (s.readyState === 1) s.send(text);
    }
  });
  await app.register(fastifyWebsocket);
  await app.register(async scope => {
    scope.get('/ws', { websocket: true }, socket => {
      socket.send(JSON.stringify({ t: 'snapshot', s: store.snapshot(meta) }));
      sockets.add(socket);
      const drop = () => { sockets.delete(socket); };
      socket.on('close', drop);
      socket.on('error', drop);
    });
  });
  app.addHook('onClose', async () => off());

  const shots = path.join(dataDir, 'shots');
  mkdirSync(shots, { recursive: true });
  // Screenshots are files an agent wrote. They are shown as pictures and never run as a page.
  await app.register(fastifyStatic, { root: shots, prefix: '/shots/', decorateReply: false, setHeaders: res => { res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'"); res.setHeader('X-Content-Type-Options', 'nosniff'); } });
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
