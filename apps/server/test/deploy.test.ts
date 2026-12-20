import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeployProvider, Project } from '@bytery/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeployer, PROVIDER_INFO, PROVIDERS } from '../src/deploy.ts';
import type { Exec, ExecResult } from '../src/github.ts';
import type { DeployCtx, DeployEnv, GitHub } from '../src/ports.ts';

function project(provider: DeployProvider, config: Record<string, string> = {}, repo = 'https://github.com/me/ledger.git'): Project {
  return {
    id: 'ledger', key: 'LED', name: 'Ledger', desc: '', repo, stack: '', branchMain: 'main', branchStaging: 'staging', gates: [],
    budgets: { turns: 200, rounds: 3 }, autonomy: 'low-risk', deploy: { provider, config, connected: true }, direction: '', criteria: [],
    defaultPreset: 'feature', url: '', health: 'unknown', seq: 0, createdAt: 0,
  };
}

function ctxFor(p: Project, secrets: Record<string, string> = {}, over: Partial<DeployCtx> = {}): DeployCtx & { lines: string[] } {
  const lines: string[] = [];
  return { project: p, secrets, cwd: process.cwd(), branch: 'bytery/LED-1', sha: 'abc1234def', env: 'preview' as DeployEnv, log: (l) => lines.push(l), lines, ...over };
}

function clock() {
  let t = 0;
  const sleeps: number[] = [];
  return { now: () => t, sleep: async (ms: number) => { sleeps.push(ms); t += ms; }, sleeps };
}

interface Req { url: string; method: string; headers: Record<string, string>; body: any }
type Reply = { status: number; json?: unknown } | Error;

/** Fake fetch: answers from a queue (the last reply repeats), records each request. */
function fakeFetch(...replies: Reply[]) {
  const reqs: Req[] = [];
  const f = (async (input: any, init: any = {}) => {
    reqs.push({ url: String(input), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined });
    const r = replies.length > 1 ? replies.shift()! : replies[0];
    if (r instanceof Error) throw r;
    return new Response(r.json === undefined ? null : JSON.stringify(r.json), { status: r.status });
  }) as typeof fetch;
  return { fetch: f, reqs };
}

function fakeExec(...replies: Partial<ExecResult>[]) {
  const calls: { cmd: string; args: string[]; cwd?: string; env?: NodeJS.ProcessEnv }[] = [];
  const exec: Exec = async (cmd, args, opts) => {
    calls.push({ cmd, args, cwd: opts?.cwd, env: opts?.env });
    const r = replies.shift();
    if (!r) throw new Error(`unexpected call: ${cmd} ${args.join(' ')}`);
    for (const l of (r.stdout ?? '').split('\n').filter(Boolean)) opts?.onLine?.(l);
    return { code: 0, stdout: '', stderr: '', ...r };
  };
  return { exec, calls };
}

describe('provider registry', () => {
  const ids: DeployProvider[] = ['vercel', 'ssh', 'aws', 'actions', 'netlify', 'cloudflare', 'fly', 'render', 'railway', 'none'];

  it('has every provider once, each with info', () => {
    expect(PROVIDERS.map((p) => p.id).sort()).toEqual([...ids].sort());
    expect(Object.keys(PROVIDER_INFO).sort()).toEqual([...ids].sort());
    const d = createDeployer();
    for (const id of ids) expect(d.provider(id).id).toBe(id);
    expect(() => d.provider('heroku' as DeployProvider)).toThrow(/Unknown deploy provider/);
  });

  it('flags the secret fields', () => {
    const secret = (id: DeployProvider) => createDeployer().provider(id).fields.filter((f) => f.secret).map((f) => f.key);
    const open = (id: DeployProvider) => createDeployer().provider(id).fields.filter((f) => !f.secret).map((f) => f.key);
    expect(secret('ssh')).toEqual(['privateKey']);
    expect(open('ssh')).toEqual(['host', 'user', 'port', 'deployCommand', 'healthUrl']);
    expect(secret('vercel')).toEqual(['token']);
    expect(open('vercel')).toEqual(['teamId', 'projectName']);
    expect(secret('aws')).toEqual(['accessKeyId', 'secretAccessKey']);
    expect(open('aws')).toEqual(['region', 'target', 'appId', 'branchName', 'bucket', 'distributionId', 'buildDir']);
    expect(open('actions')).toEqual(['workflow', 'healthUrl']);
    expect(secret('actions')).toEqual([]);
    expect(createDeployer().provider('none').fields).toEqual([]);
  });

  it('carries the UI info', () => {
    expect(PROVIDER_INFO.vercel).toMatchObject({ name: 'Vercel', tag: 'Hands-free', note: 'Free Hobby account works. Preview URL per task, production on merge.', status: 'untested' });
    expect(PROVIDER_INFO.vercel.steps).toHaveLength(4);
    expect(PROVIDER_INFO.ssh).toMatchObject({ name: 'Linux server', tag: 'SSH', status: 'ready' });
    expect(PROVIDER_INFO.actions).toMatchObject({ name: 'GitHub Actions', tag: 'Workflow', status: 'ready' });
    expect(PROVIDER_INFO.aws).toMatchObject({ tag: 'Access key', note: 'Amplify or S3 + CloudFront.', status: 'untested' });
    expect(PROVIDER_INFO.none).toMatchObject({ tag: 'PR only', note: 'Stop at the pull request.', status: 'ready' });
  });
});

describe('checkHealth', () => {
  it('succeeds at once on a 2xx without sleeping', async () => {
    const f = fakeFetch({ status: 204 });
    const c = clock();
    expect(await createDeployer({ fetch: f.fetch, ...c }).checkHealth('https://x.test/health', 30_000)).toEqual({ ok: true, status: 204 });
    expect(c.sleeps).toEqual([]);
    expect(f.reqs[0]).toMatchObject({ url: 'https://x.test/health', method: 'GET' });
  });

  it('retries every 3 s through errors and bad statuses', async () => {
    const f = fakeFetch(new Error('ECONNREFUSED'), { status: 502 }, { status: 200 });
    const c = clock();
    expect(await createDeployer({ fetch: f.fetch, ...c }).checkHealth('https://x.test', 30_000)).toEqual({ ok: true, status: 200 });
    expect(c.sleeps).toEqual([3_000, 3_000]);
    expect(f.reqs).toHaveLength(3);
  });

  it('times out with the last status', async () => {
    const f = fakeFetch({ status: 503 });
    const c = clock();
    expect(await createDeployer({ fetch: f.fetch, ...c }).checkHealth('https://x.test', 10_000)).toEqual({ ok: false, status: 503 });
    expect(c.now()).toBeLessThanOrEqual(10_000);
    expect(f.reqs).toHaveLength(4);
  });

  it('times out with status 0 on network errors, and still tries once with a zero timeout', async () => {
    const f = fakeFetch(new Error('ENOTFOUND'));
    expect(await createDeployer({ fetch: f.fetch, ...clock() }).checkHealth('https://x.test', 0)).toEqual({ ok: false, status: 0 });
    expect(f.reqs).toHaveLength(1);
  });

  it('a redirect or 4xx is not healthy', async () => {
    for (const status of [301, 404]) {
      expect(await createDeployer({ fetch: fakeFetch({ status }).fetch, ...clock() }).checkHealth('https://x.test', 0)).toEqual({ ok: false, status });
    }
  });

  it('adds https:// when the URL has no scheme, and leaves http:// alone', async () => {
    const f = fakeFetch({ status: 200 });
    const d = createDeployer({ fetch: f.fetch, ...clock() });
    await d.checkHealth('example.com/health', 1_000);
    await d.checkHealth('http://localhost:3000/', 1_000);
    await d.checkHealth('HTTPS://Example.com', 1_000);
    expect(f.reqs.map((r) => r.url)).toEqual(['https://example.com/health', 'http://localhost:3000/', 'HTTPS://Example.com']);
  });
});

describe('none', () => {
  it('stops at the pull request', async () => {
    const p = createDeployer().provider('none');
    expect(await p.deploy(ctxFor(project('none')))).toEqual({ ok: true, url: null, id: null, note: 'Stops at the pull request.' });
  });
});

describe('ssh provider, local mode (really runs the command)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bytery-deploy-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const ssh = () => createDeployer().provider('ssh');

  it('runs the deploy command in cwd and streams its output', async () => {
    const ctx = ctxFor(project('ssh', { host: 'local', deployCommand: 'echo building; pwd > where.txt; echo warn >&2; echo done', healthUrl: 'https://x.test/health' }), {}, { cwd: dir });
    const r = await ssh().deploy(ctx);
    expect(r).toEqual({ ok: true, url: 'https://x.test/health', id: 'abc1234def', note: 'Deploy command finished.' });
    expect(ctx.lines).toEqual(expect.arrayContaining(['building', 'warn', 'done']));
    expect(readFileSync(join(dir, 'where.txt'), 'utf8').trim()).toMatch(new RegExp(`${dir.split('/').pop()}$`));
  });

  it('an empty host also means local', async () => {
    const ctx = ctxFor(project('ssh', { deployCommand: 'touch ran' }), {}, { cwd: dir });
    expect((await ssh().deploy(ctx)).ok).toBe(true);
    expect(existsSync(join(dir, 'ran'))).toBe(true);
  });

  it('reports a failing exit code', async () => {
    const ctx = ctxFor(project('ssh', { host: 'local', deployCommand: 'echo oops; exit 7' }), {}, { cwd: dir });
    const r = await ssh().deploy(ctx);
    expect(r).toEqual({ ok: false, url: null, id: 'abc1234def', note: 'Deploy command failed with exit code 7.' });
    expect(ctx.lines).toEqual(['oops']);
  });

  it('gives the command BYTERY_SHA, BYTERY_BRANCH and BYTERY_ENV, and no rollback flag', async () => {
    const ctx = ctxFor(project('ssh', { host: 'local', deployCommand: 'echo "$BYTERY_SHA|$BYTERY_BRANCH|$BYTERY_ENV|${BYTERY_ROLLBACK:-unset}"' }), {}, { cwd: dir, env: 'production' });
    await ssh().deploy(ctx);
    expect(ctx.lines).toEqual(['abc1234def|bytery/LED-1|production|unset']);
  });

  it('rollback runs the same command with the previous sha and BYTERY_ROLLBACK=1', async () => {
    const ctx = ctxFor(project('ssh', { host: 'local', deployCommand: 'echo "$BYTERY_SHA|$BYTERY_ROLLBACK"' }), {}, { cwd: dir });
    const r = await ssh().rollback(ctx, { id: null, sha: 'old9999aaa' });
    expect(ctx.lines).toEqual(['old9999aaa|1']);
    expect(r).toMatchObject({ ok: true, id: 'old9999aaa', note: 'Rolled back to old9999.' });
  });

  it('rollback without a previous sha, or deploy without a command, is refused without running anything', async () => {
    const ctx = ctxFor(project('ssh', { host: 'local', deployCommand: 'touch ran' }), {}, { cwd: dir });
    expect(await ssh().rollback(ctx, { id: null, sha: null })).toMatchObject({ ok: false, note: 'There is no earlier deploy to roll back to.' });
    expect(await ssh().deploy(ctxFor(project('ssh', { host: 'local', deployCommand: '  ' }), {}, { cwd: dir }))).toMatchObject({ ok: false, note: 'No deploy command is set for this project.' });
    expect(existsSync(join(dir, 'ran'))).toBe(false);
  });
});

describe('ssh provider, remote mode (fake exec)', () => {
  const cfg = { host: 'srv.example.com', user: 'deploy', deployCommand: './deploy.sh', healthUrl: 'https://srv.example.com/health' };
  const KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----';

  it('builds the ssh call, writes the key at 0600 and deletes it afterwards', async () => {
    let seen = { mode: 0, text: '', path: '' };
    const exec: Exec = async (cmd, args, opts) => {
      expect(cmd).toBe('ssh');
      seen = { path: args[1], mode: statSync(args[1]).mode & 0o777, text: readFileSync(args[1], 'utf8') };
      expect(args).toEqual([
        '-i', seen.path, '-p', '22', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'BatchMode=yes', 'deploy@srv.example.com',
        "export BYTERY_SHA='abc1234def' BYTERY_BRANCH='it'\\''s/x' BYTERY_ENV='staging'; ./deploy.sh",
      ]);
      // The key and the vars travel in the file and the command, not in the local environment.
      expect(opts?.env).toBeUndefined();
      opts?.onLine?.('remote says hi');
      return { code: 0, stdout: '', stderr: '' };
    };
    const ctx = ctxFor(project('ssh', cfg), { privateKey: KEY }, { branch: "it's/x", env: 'staging' });
    const r = await createDeployer({ exec }).provider('ssh').deploy(ctx);
    expect(r).toEqual({ ok: true, url: 'https://srv.example.com/health', id: 'abc1234def', note: 'Deploy command finished.' });
    expect(seen.mode).toBe(0o600);
    expect(seen.text).toBe(KEY + '\n');
    expect(existsSync(seen.path)).toBe(false);
    expect(ctx.lines).toEqual(['remote says hi']);
  });

  it('uses the configured port, sets the rollback vars, and deletes the key when ssh fails or throws', async () => {
    const paths: string[] = [];
    const exec: Exec = async (_cmd, args) => {
      paths.push(args[1]);
      expect(args[3]).toBe('2222');
      expect(args.at(-1)).toBe("export BYTERY_SHA='old' BYTERY_BRANCH='bytery/LED-1' BYTERY_ENV='preview' BYTERY_ROLLBACK='1'; ./deploy.sh");
      if (paths.length === 2) throw new Error('boom');
      return { code: 255, stdout: '', stderr: 'Permission denied' };
    };
    const p = createDeployer({ exec }).provider('ssh');
    const ctx = ctxFor(project('ssh', { ...cfg, port: '2222' }), { privateKey: KEY });
    expect(await p.rollback(ctx, { id: null, sha: 'old' })).toMatchObject({ ok: false, note: 'Deploy command failed with exit code 255.' });
    await expect(p.rollback(ctx, { id: null, sha: 'old' })).rejects.toThrow('boom');
    expect(paths).toHaveLength(2);
    for (const k of paths) expect(existsSync(k)).toBe(false);
  });

  it('refuses without a key or user, before running anything', async () => {
    const f = fakeExec();
    const p = createDeployer({ exec: f.exec }).provider('ssh');
    expect(await p.deploy(ctxFor(project('ssh', cfg), {}))).toMatchObject({ ok: false, note: 'No SSH private key is stored for this project.' });
    expect(await p.deploy(ctxFor(project('ssh', { ...cfg, user: '' }), { privateKey: KEY }))).toMatchObject({ ok: false, note: 'No SSH user is set for this project.' });
    expect(f.calls).toEqual([]);
  });
});

describe('vercel provider (fake fetch)', () => {
  const secrets = { token: 'tok_123' };
  const vercel = (f: typeof fetch, c = clock()) => createDeployer({ fetch: f, ...c }).provider('vercel');

  it('setup: links when the project exists', async () => {
    const f = fakeFetch({ status: 200, json: { id: 'prj_1', name: 'ledger' } });
    const r = await vercel(f.fetch).setup!(ctxFor(project('vercel'), secrets));
    expect(r).toEqual({ url: null, note: 'Linked to the existing Vercel project ledger.' });
    expect(f.reqs).toHaveLength(1);
    expect(f.reqs[0]).toMatchObject({ url: 'https://api.vercel.com/v9/projects/ledger', method: 'GET', headers: { Authorization: 'Bearer tok_123' } });
  });

  it('check: says in plain words why a key that cannot deploy will not work', async () => {
    const f = fakeFetch({ status: 200, json: { user: { username: 'me', limited: true } } }, { status: 404, json: { error: { message: 'Token not found.' } } }, { status: 404, json: {} });
    const r = await vercel(f.fetch).check!(ctxFor(project('vercel', {}, 'https://github.com/me/ledger'), secrets));
    expect(r.map(c => c.ok)).toEqual([true, false, true, true]);
    expect(r[0]!.label).toBe('Vercel accepts the token (account me)');
    expect(r[1]!.fix).toContain('Full Account');
    expect(f.reqs.map(q => q.url.replace('https://api.vercel.com', ''))).toEqual(['/v2/user', '/v5/user/tokens/current', '/v9/projects/ledger']);
  });

  it('without a token it uses the Vercel sign-in of this machine: check, deploy and the not-signed-in case', async () => {
    const x = fakeExec({ stdout: 'me\n' }, { stdout: 'me\n' }, { stdout: 'Uploading\nhttps://ledger-abc123-me.vercel.app\n' }, { stdout: 'me\n' }, { code: 1, stdout: 'Production https://ledger-zzz-me.vercel.app\n{\n  "status": "error",\n  "message": "The Output Directory \\"dist\\" is empty."\n}\n' }, { code: 1, stderr: 'Error: No existing credentials found.' }, { code: 1, stderr: 'Error: No existing credentials found.' });
    const v = createDeployer({ exec: x.exec, ...clock() }).provider('vercel');
    const c = ctxFor(project('vercel', { projectName: 'Ledger' }), {});
    expect((await v.check!(c)).map(k => [k.ok, k.label])).toEqual([[true, 'Vercel is signed in on this machine as me'], [true, 'Deploys go to the Vercel project "ledger". It is created on the first deploy if it does not exist']]);
    expect(await v.deploy(c)).toEqual({ ok: true, url: 'https://ledger-abc123-me.vercel.app', id: 'https://ledger-abc123-me.vercel.app', note: 'Deployed on Vercel.' });
    // npx fetches the tool when it is missing; the worktree is uploaded as it is, into the named project.
    expect(x.calls[2]).toMatchObject({ cmd: 'npx', args: ['-y', 'vercel@latest', 'deploy', c.cwd, '--project', 'ledger', '--create-if-missing', '--yes'] });
    // A build that failed on Vercel is the code's problem: it has an id, and the headline carries Vercel's own sentence.
    expect(await v.deploy(c)).toMatchObject({ ok: false, id: 'https://ledger-zzz-me.vercel.app', note: expect.stringMatching(/^Vercel deployment failed: The Output Directory "dist" is empty\./) });
    // Not signed in: nothing was deployed (id null), so it becomes a settings question and not a Builder round.
    expect(await v.deploy(c)).toMatchObject({ ok: false, id: null });
    expect((await v.check!(c))[0]).toMatchObject({ ok: false, fix: expect.stringContaining('Connect Vercel') });
  });

  it('connect: starts the sign-in and answers with the link to approve', async () => {
    const x = fakeExec({ stdout: '> \n  Visit https://vercel.com/oauth/device?user_code=ABCD-EFGH\n' });
    expect(await createDeployer({ exec: x.exec, ...clock() }).provider('vercel').connect!()).toEqual({ url: 'https://vercel.com/oauth/device?user_code=ABCD-EFGH' });
    expect(x.calls[0]!.args).toEqual(['-y', 'vercel@latest', 'login']);
  });

  it('makes any project name one Vercel accepts: lowercase, no spaces, never three dashes', async () => {
    const f = fakeFetch({ status: 200, json: { id: 'prj_1' } });
    await vercel(f.fetch).setup!(ctxFor(project('vercel', { projectName: 'My Notes --- App!' }), secrets));
    expect(f.reqs[0].url).toBe('https://api.vercel.com/v9/projects/my-notes--app');
  });

  it('setup: creates the project linked to the GitHub repo on 404, with teamId and projectName', async () => {
    const f = fakeFetch({ status: 404, json: { error: { code: 'not_found' } } }, { status: 200, json: { id: 'prj_2', name: 'my-site' } });
    const r = await vercel(f.fetch).setup!(ctxFor(project('vercel', { teamId: 'team_9', projectName: 'my-site' }, 'git@github.com:me/ledger.git'), secrets));
    expect(r.note).toBe('Created the Vercel project my-site and linked it to me/ledger.');
    expect(f.reqs[0].url).toBe('https://api.vercel.com/v9/projects/my-site?teamId=team_9');
    expect(f.reqs[1]).toMatchObject({
      url: 'https://api.vercel.com/v11/projects?teamId=team_9', method: 'POST',
      headers: { Authorization: 'Bearer tok_123', 'Content-Type': 'application/json' },
      body: { name: 'my-site', gitRepository: { type: 'github', repo: 'me/ledger' } },
    });
  });

  it('setup: leaves gitRepository out when the repo is not on GitHub', async () => {
    const f = fakeFetch({ status: 404 }, { status: 200, json: { id: 'prj_2' } });
    const r = await vercel(f.fetch).setup!(ctxFor(project('vercel', {}, '/home/me/code/ledger'), secrets));
    expect(f.reqs[1].body).toEqual({ name: 'ledger' });
    expect(r.note).toMatch(/not linked to a GitHub repo/);
  });

  it('setup: throws on a bad token, a failed create, or no token', async () => {
    const denied = fakeFetch({ status: 403, json: { error: { message: 'Not authorized' } } });
    await expect(vercel(denied.fetch).setup!(ctxFor(project('vercel'), secrets))).rejects.toThrow('Could not look up the Vercel project. Vercel answered 403: Not authorized');
    const conflict = fakeFetch({ status: 404 }, { status: 409, json: { error: { message: 'Name taken' } } });
    await expect(vercel(conflict.fetch).setup!(ctxFor(project('vercel'), secrets))).rejects.toThrow('Could not create the Vercel project. Vercel answered 409: Name taken');
    const none = fakeFetch({ status: 200 });
    // No token is not an error any more: the sign-in of the machine is used.
    expect(await vercel(none.fetch).setup!(ctxFor(project('vercel'), {}))).toEqual({ url: null, note: 'Deploying with the Vercel sign-in of this machine.' });
    expect(none.reqs).toEqual([]);
  });

  it('deploy: preview, polled every 3 s until READY', async () => {
    const f = fakeFetch(
      { status: 200, json: { id: 'dpl_1', readyState: 'QUEUED' } },
      { status: 200, json: { id: 'dpl_1', readyState: 'BUILDING', url: 'ledger-abc.vercel.app' } },
      { status: 500 },
      { status: 200, json: { id: 'dpl_1', readyState: 'READY', url: 'ledger-abc.vercel.app' } },
    );
    const c = clock();
    const ctx = ctxFor(project('vercel'), secrets);
    const r = await vercel(f.fetch, c).deploy(ctx);
    expect(r).toEqual({ ok: true, url: 'https://ledger-abc.vercel.app', id: 'dpl_1', note: 'Deployed on Vercel.' });
    expect(f.reqs[0]).toMatchObject({ url: 'https://api.vercel.com/v13/deployments', method: 'POST', headers: { Authorization: 'Bearer tok_123' } });
    expect(f.reqs[0].body).toEqual({ name: 'ledger', gitSource: { type: 'github', ref: 'bytery/LED-1', sha: 'abc1234def', repo: 'ledger', org: 'me' } });
    expect('target' in f.reqs[0].body).toBe(false);
    expect(f.reqs[1]).toMatchObject({ url: 'https://api.vercel.com/v13/deployments/dpl_1', method: 'GET' });
    expect(c.sleeps).toEqual([3_000, 3_000]);
    expect(ctx.lines).toEqual(['Vercel deployment dpl_1 started.', 'Vercel: BUILDING', 'Vercel: READY']);
  });

  it('deploy: production sets target, staging stays a preview, teamId on every call', async () => {
    const replies = () => [{ status: 200, json: { id: 'dpl_2' } }, { status: 200, json: { readyState: 'READY', url: 'u.vercel.app' } }];
    const prod = fakeFetch(...replies());
    await vercel(prod.fetch).deploy(ctxFor(project('vercel', { teamId: 'team_9', projectName: 'my-site' }), secrets, { env: 'production', branch: 'main' }));
    expect(prod.reqs[0].body).toMatchObject({ name: 'my-site', target: 'production', gitSource: { ref: 'main' } });
    expect(prod.reqs.map((r) => r.url)).toEqual(['https://api.vercel.com/v13/deployments?teamId=team_9', 'https://api.vercel.com/v13/deployments/dpl_2?teamId=team_9']);
    const staging = fakeFetch(...replies());
    await vercel(staging.fetch).deploy(ctxFor(project('vercel'), secrets, { env: 'staging' }));
    expect('target' in staging.reqs[0].body).toBe(false);
  });

  it('deploy: ERROR and CANCELED are not ok and keep the id', async () => {
    const err = fakeFetch({ status: 200, json: { id: 'dpl_3' } }, { status: 200, json: { readyState: 'ERROR', errorMessage: 'Build failed: exit 1' } });
    expect(await vercel(err.fetch).deploy(ctxFor(project('vercel'), secrets))).toEqual({ ok: false, url: null, id: 'dpl_3', note: 'Vercel deployment failed: Build failed: exit 1' });
    const can = fakeFetch({ status: 200, json: { id: 'dpl_4' } }, { status: 200, json: { readyState: 'CANCELED' } });
    expect(await vercel(can.fetch).deploy(ctxFor(project('vercel'), secrets))).toEqual({ ok: false, url: null, id: 'dpl_4', note: 'Vercel deployment was canceled.' });
  });

  it('deploy: gives up after 10 minutes', async () => {
    const f = fakeFetch({ status: 200, json: { id: 'dpl_5' } }, { status: 200, json: { readyState: 'BUILDING' } });
    const c = clock();
    expect(await vercel(f.fetch, c).deploy(ctxFor(project('vercel'), secrets))).toEqual({ ok: false, url: null, id: 'dpl_5', note: 'Vercel deployment was not ready after 10 minutes.' });
    expect(c.now()).toBeLessThanOrEqual(600_000);
    expect(c.now()).toBeGreaterThan(590_000);
  });

  it('deploy: refused create, network error, non-GitHub repo and missing token', async () => {
    const refused = fakeFetch({ status: 400, json: { error: { message: 'The provided GitHub repository can not be found' } } });
    expect(await vercel(refused.fetch).deploy(ctxFor(project('vercel'), secrets))).toEqual({ ok: false, url: null, id: null, note: 'Could not start the deployment. Vercel answered 400: The provided GitHub repository can not be found' });
    const down = fakeFetch(new Error('getaddrinfo ENOTFOUND api.vercel.com'));
    expect((await vercel(down.fetch).deploy(ctxFor(project('vercel'), secrets))).note).toBe('Could not reach Vercel: getaddrinfo ENOTFOUND api.vercel.com');
    const unused = fakeFetch({ status: 200 });
    expect((await vercel(unused.fetch).deploy(ctxFor(project('vercel', {}, '/local/path'), secrets))).note).toBe('Vercel deploys need the project repo to be a GitHub URL.');
    const signedOut = createDeployer({ fetch: unused.fetch, exec: fakeExec({ code: 1, stderr: 'No existing credentials found.' }).exec, ...clock() }).provider('vercel');
    expect(await signedOut.deploy(ctxFor(project('vercel'), {}))).toMatchObject({ ok: false, id: null, note: expect.stringContaining('Connect Vercel') });
    expect(unused.reqs).toEqual([]);
  });

  it('rollback: looks up the project id, then points production at the previous deployment', async () => {
    const f = fakeFetch({ status: 200, json: { id: 'prj_1', name: 'ledger' } }, { status: 201 });
    const r = await vercel(f.fetch).rollback(ctxFor(project('vercel', { teamId: 'team_9' }), secrets), { id: 'dpl_old', sha: 'old' });
    expect(r).toEqual({ ok: true, url: null, id: 'dpl_old', note: 'Production points at the previous deployment again.' });
    expect(f.reqs.map((q) => `${q.method} ${q.url}`)).toEqual([
      'GET https://api.vercel.com/v9/projects/ledger?teamId=team_9',
      'POST https://api.vercel.com/v1/projects/prj_1/rollback/dpl_old?teamId=team_9',
    ]);
    expect(f.reqs[1].headers.Authorization).toBe('Bearer tok_123');
  });

  it('rollback: not ok without a previous id, when the project is missing, or when Vercel refuses', async () => {
    const unused = fakeFetch({ status: 200 });
    expect(await vercel(unused.fetch).rollback(ctxFor(project('vercel'), secrets), { id: null, sha: 'old' })).toEqual({ ok: false, url: null, id: null, note: 'There is no earlier Vercel deployment to roll back to.' });
    expect(unused.reqs).toEqual([]);
    const missing = fakeFetch({ status: 404, json: { error: { message: 'Project not found' } } });
    expect((await vercel(missing.fetch).rollback(ctxFor(project('vercel'), secrets), { id: 'dpl_old', sha: null })).note).toBe('Could not find the Vercel project. Vercel answered 404: Project not found');
    const refused = fakeFetch({ status: 200, json: { id: 'prj_1' } }, { status: 402, json: { error: { message: 'Upgrade to roll back further' } } });
    expect(await vercel(refused.fetch).rollback(ctxFor(project('vercel'), secrets), { id: 'dpl_old', sha: null })).toEqual({ ok: false, url: null, id: null, note: 'Vercel did not roll back. Vercel answered 402: Upgrade to roll back further' });
  });
});

describe('actions provider', () => {
  function fakeGitHub(result: { ok: boolean; url: string | null } | Error) {
    const calls: unknown[] = [];
    const github = {
      waitForWorkflow: async (o: unknown) => {
        calls.push(o);
        if (result instanceof Error) throw result;
        return result;
      },
    } as unknown as GitHub;
    return { github, calls };
  }
  const cfg = { workflow: 'deploy.yml', healthUrl: 'https://x.test/health' };

  it('waits up to 20 minutes for the workflow on the branch', async () => {
    const g = fakeGitHub({ ok: true, url: 'https://github.com/me/ledger/actions/runs/9' });
    const ctx = ctxFor(project('actions', cfg), {}, { cwd: '/repo', branch: 'main' });
    const r = await createDeployer({ github: g.github }).provider('actions').deploy(ctx);
    expect(g.calls).toEqual([{ cwd: '/repo', workflow: 'deploy.yml', branch: 'main', timeoutMs: 1_200_000 }]);
    expect(r).toEqual({ ok: true, url: 'https://x.test/health', id: 'abc1234def', note: 'The workflow finished.' });
    expect(ctx.lines).toEqual(['Workflow run: https://github.com/me/ledger/actions/runs/9']);
  });

  it('is not ok when the workflow fails, no run is found, gh throws, or no workflow is set', async () => {
    const deploy = (g: { github: GitHub }, c = cfg) => createDeployer({ github: g.github }).provider('actions').deploy(ctxFor(project('actions', c)));
    expect(await deploy(fakeGitHub({ ok: false, url: 'https://r' }))).toMatchObject({ ok: false, note: 'The workflow failed or did not finish in 20 minutes.' });
    expect(await deploy(fakeGitHub({ ok: false, url: null }))).toMatchObject({ ok: false, note: 'No run of deploy.yml was found on bytery/LED-1.' });
    expect(await deploy(fakeGitHub(new Error('gh missing')))).toMatchObject({ ok: false, note: 'Could not read the workflow run: gh missing' });
    const unset = fakeGitHub({ ok: true, url: null });
    expect(await deploy(unset, { workflow: '', healthUrl: '' })).toMatchObject({ ok: false, note: 'No workflow is set for this project.' });
    expect(unset.calls).toEqual([]);
  });

  it('rollback is not supported', async () => {
    const r = await createDeployer().provider('actions').rollback(ctxFor(project('actions', cfg)), { id: null, sha: 'old' });
    expect(r).toEqual({ ok: false, url: null, id: null, note: 'Roll back by reverting the commit; the workflow redeploys.' });
  });
});

describe('aws provider (fake exec)', () => {
  const secrets = { accessKeyId: 'AKIATEST', secretAccessKey: 'shh' };
  const aws = (exec: Exec, c = clock()) => createDeployer({ exec, ...c }).provider('aws');

  it('says so when the CLI is missing', async () => {
    const f = fakeExec({ code: 127 });
    const r = await aws(f.exec).deploy(ctxFor(project('aws', { region: 'us-east-1', target: 's3', bucket: 'b', buildDir: 'dist' }), secrets));
    expect(r).toEqual({ ok: false, url: null, id: null, note: 'Install the AWS CLI on the Bytery host to use this provider.' });
    expect(f.calls[0]).toMatchObject({ cmd: 'aws', args: ['--version'] });
  });

  it('s3: syncs, then invalidates CloudFront, with credentials only in the child env', async () => {
    const f = fakeExec({}, { stdout: 'upload: dist/index.html to s3://my-bucket/index.html\n' }, { stdout: '{}' });
    const ctx = ctxFor(project('aws', { region: 'eu-west-1', target: 's3', bucket: 'my-bucket', buildDir: 'dist', distributionId: 'E123' }), secrets, { cwd: '/repo' });
    const r = await aws(f.exec).deploy(ctx);
    expect(r).toEqual({ ok: true, url: null, id: 'abc1234def', note: 'Synced dist to s3://my-bucket.' });
    expect(f.calls.map((c) => c.args)).toEqual([
      ['--version'],
      ['s3', 'sync', 'dist', 's3://my-bucket', '--delete'],
      ['cloudfront', 'create-invalidation', '--distribution-id', 'E123', '--paths', '/*'],
    ]);
    for (const c of f.calls) {
      expect(c.cmd).toBe('aws');
      expect(c.cwd).toBe('/repo');
      expect(c.env).toMatchObject({ AWS_ACCESS_KEY_ID: 'AKIATEST', AWS_SECRET_ACCESS_KEY: 'shh', AWS_DEFAULT_REGION: 'eu-west-1' });
      expect(c.args.join(' ')).not.toMatch(/AKIATEST|shh/);
    }
    expect(process.env.AWS_SECRET_ACCESS_KEY).not.toBe('shh');
    expect(ctx.lines).toEqual(['upload: dist/index.html to s3://my-bucket/index.html', 'CloudFront cache invalidation requested.']);
  });

  it('s3: no invalidation without a distribution, and a failed sync is not ok', async () => {
    const cfg = { region: 'eu-west-1', target: 's3', bucket: 'my-bucket', buildDir: 'dist' };
    const f = fakeExec({}, {});
    expect((await aws(f.exec).deploy(ctxFor(project('aws', cfg), secrets))).ok).toBe(true);
    expect(f.calls).toHaveLength(2);
    const bad = fakeExec({}, { code: 1, stderr: 'warning\nfatal error: AccessDenied\n' });
    expect(await aws(bad.exec).deploy(ctxFor(project('aws', cfg), secrets))).toEqual({ ok: false, url: null, id: null, note: 'aws s3 sync failed: fatal error: AccessDenied' });
  });

  it('amplify: starts a release job and polls it to SUCCEED', async () => {
    const job = (status: string) => ({ stdout: JSON.stringify({ job: { summary: { jobId: '12', status } } }) });
    const f = fakeExec({}, { stdout: JSON.stringify({ jobSummary: { jobId: '12', status: 'PENDING' } }) }, job('RUNNING'), job('SUCCEED'));
    const c = clock();
    const r = await aws(f.exec, c).deploy(ctxFor(project('aws', { region: 'us-east-1', target: 'amplify', appId: 'd111', branchName: 'main' }), secrets));
    expect(r).toEqual({ ok: true, url: 'https://main.d111.amplifyapp.com', id: '12', note: 'Amplify job finished.' });
    expect(f.calls[1].args).toEqual(['amplify', 'start-job', '--app-id', 'd111', '--branch-name', 'main', '--job-type', 'RELEASE', '--output', 'json']);
    expect(f.calls[2].args).toEqual(['amplify', 'get-job', '--app-id', 'd111', '--branch-name', 'main', '--job-id', '12', '--output', 'json']);
    expect(c.sleeps).toEqual([3_000]);
  });

  it('amplify: a failed job is not ok', async () => {
    const f = fakeExec({}, { stdout: JSON.stringify({ jobSummary: { jobId: '13' } }) }, { stdout: JSON.stringify({ job: { summary: { status: 'FAILED' } } }) });
    const r = await aws(f.exec).deploy(ctxFor(project('aws', { region: 'us-east-1', target: 'amplify', appId: 'd111' }), secrets, { branch: 'main' }));
    expect(r).toEqual({ ok: false, url: null, id: '13', note: 'Amplify job failed.' });
  });

  it('ec2 points at the Linux server provider; missing settings are refused before any command', async () => {
    const f = fakeExec();
    const deploy = (cfg: Record<string, string>, s = secrets) => aws(f.exec).deploy(ctxFor(project('aws', cfg), s));
    expect((await deploy({ region: 'us-east-1', target: 'ec2' })).note).toBe('For EC2, pick the Linux server provider and enter the instance host and key.');
    expect((await deploy({ region: 'us-east-1', target: 'lambda' })).note).toBe('Set the AWS target to amplify, s3 or ec2.');
    expect((await deploy({ region: 'us-east-1', target: 's3' }, { accessKeyId: '', secretAccessKey: '' })).note).toBe('No AWS access key is stored for this project.');
    expect((await deploy({ target: 's3' })).note).toBe('No AWS region is set for this project.');
    expect(f.calls).toEqual([]);
    expect((await aws(f.exec).rollback(ctxFor(project('aws')), { id: '1', sha: 'a' })).ok).toBe(false);
  });
});

describe('planned providers', () => {
  it.each([
    ['netlify', 'Netlify'],
    ['cloudflare', 'Cloudflare Pages'],
    ['fly', 'Fly.io'],
    ['render', 'Render'],
    ['railway', 'Railway'],
  ] as const)('%s is planned', async (id, name) => {
    const p = createDeployer().provider(id);
    const note = `${name} is planned. Use Vercel, a Linux server or GitHub Actions for now.`;
    expect(p.fields).toEqual([{ key: 'token', label: 'Access token', secret: true }]);
    expect(p.setup).toBeUndefined();
    expect(await p.deploy(ctxFor(project(id), { token: 't' }))).toEqual({ ok: false, url: null, id: null, note });
    expect(await p.rollback(ctxFor(project(id), { token: 't' }), { id: 'x', sha: 'y' })).toEqual({ ok: false, url: null, id: null, note });
    expect(PROVIDER_INFO[id]).toMatchObject({ name, tag: 'Planned', status: 'planned' });
  });
});
