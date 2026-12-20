import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeployProvider } from '@bytery/core';
import { createGitHub, run } from './github.ts';
import type { Exec } from './github.ts';
import type { DeployCtx, Deployer, DeployResult, GitHub, Provider } from './ports.ts';

type Status = 'ready' | 'untested' | 'planned';

export const PROVIDER_INFO: Record<DeployProvider, { name: string; tag: string; note: string; status: Status; steps?: string[] }> = {
  vercel: { name: 'Vercel', tag: 'Hands-free', note: 'Free Hobby account works. Preview URL per task, production on merge.', status: 'untested', steps: [
    'Create a free account at vercel.com and confirm your email address.',
    'Vercel emails a code or a link when you sign in from a new place. Open that email and approve it before you go on.',
    'Open vercel.com/account/tokens, create a token with the scope "Full Account" and copy it. An AI Gateway key (it starts with vck_) is a different thing and cannot deploy.',
    'Paste the token here and save. Bytery tests it straight away and tells you what is missing.',
  ] },
  ssh: { name: 'Linux server', tag: 'SSH', note: 'Any VPS. Host, key, deploy command and a health URL.', status: 'ready' },
  actions: { name: 'GitHub Actions', tag: 'Workflow', note: 'Bytery waits for your workflow and reads the result.', status: 'ready' },
  aws: { name: 'AWS', tag: 'Access key', note: 'Amplify or S3 + CloudFront.', status: 'untested' },
  netlify: { name: 'Netlify', tag: 'Planned', note: 'Token-based. Not built yet.', status: 'planned' },
  cloudflare: { name: 'Cloudflare Pages', tag: 'Planned', note: 'Token-based. Not built yet.', status: 'planned' },
  fly: { name: 'Fly.io', tag: 'Planned', note: 'Token-based. Not built yet.', status: 'planned' },
  render: { name: 'Render', tag: 'Planned', note: 'Token-based. Not built yet.', status: 'planned' },
  railway: { name: 'Railway', tag: 'Planned', note: 'Token-based. Not built yet.', status: 'planned' },
  none: { name: 'None', tag: 'PR only', note: 'Stop at the pull request.', status: 'ready' },
};

export interface DeployDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  exec: Exec;
  github: GitHub;
}

const VERCEL_API = 'https://api.vercel.com';
const POLL_MS = 3_000;
const VERCEL_CAP_MS = 10 * 60_000;
const WORKFLOW_CAP_MS = 20 * 60_000;
const AMPLIFY_CAP_MS = 20 * 60_000;

const fail = (note: string): DeployResult => ({ ok: false, url: null, id: null, note });
/** Non-secret config and decrypted secrets, read as one set of settings. */
const settings = (ctx: DeployCtx): Record<string, string> => ({ ...ctx.project.deploy.config, ...ctx.secrets });
const shq = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function githubRepo(repo: string): { org: string; repo: string } | null {
  const m = /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(repo.trim());
  return m ? { org: m[1], repo: m[2] } : null;
}

function noneProvider(): Provider {
  const stop = async (): Promise<DeployResult> => ({ ok: true, url: null, id: null, note: 'Stops at the pull request.' });
  return { id: 'none', fields: [], deploy: stop, rollback: stop };
}

function sshProvider(deps: DeployDeps): Provider {
  async function runDeploy(ctx: DeployCtx, sha: string, rollback: boolean): Promise<DeployResult> {
    const cfg = settings(ctx);
    const command = (cfg.deployCommand ?? '').trim();
    if (!command) return fail('No deploy command is set for this project.');
    const vars: Record<string, string> = { BYTERY_SHA: sha, BYTERY_BRANCH: ctx.branch, BYTERY_ENV: ctx.env };
    if (rollback) vars.BYTERY_ROLLBACK = '1';
    const host = (cfg.host ?? '').trim();
    const done = (code: number): DeployResult => ({
      ok: code === 0,
      url: cfg.healthUrl || null,
      id: sha,
      note: code === 0 ? (rollback ? `Rolled back to ${sha.slice(0, 7)}.` : 'Deploy command finished.') : `Deploy command failed with exit code ${code}.`,
    });

    if (!host || host === 'local') {
      // The one place a shell string runs: the user wrote this command for a shell.
      const r = await deps.exec('sh', ['-c', command], { cwd: ctx.cwd, env: { ...process.env, ...vars }, onLine: ctx.log });
      return done(r.code);
    }

    if (!cfg.user) return fail('No SSH user is set for this project.');
    if (!cfg.privateKey) return fail('No SSH private key is stored for this project.');
    const dir = mkdtempSync(join(tmpdir(), 'bytery-key-'));
    try {
      const keyFile = join(dir, 'id');
      // ssh rejects a key file that does not end with a newline, and pasted keys often lose theirs.
      writeFileSync(keyFile, cfg.privateKey.replace(/\r\n/g, '\n').trimEnd() + '\n', { mode: 0o600 });
      // sshd does not accept arbitrary env vars from the client, so they are exported inside the remote command.
      const remote = `export ${Object.entries(vars).map(([k, v]) => `${k}=${shq(v)}`).join(' ')}; ${command}`;
      const args = ['-i', keyFile, '-p', cfg.port || '22', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'BatchMode=yes', `${cfg.user}@${host}`, remote];
      const r = await deps.exec('ssh', args, { cwd: ctx.cwd, onLine: ctx.log });
      if (r.code === 127) return fail('The ssh program is not installed on the Bytery host.');
      return done(r.code);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  return {
    id: 'ssh',
    fields: [
      { key: 'host', label: 'Host', secret: false, placeholder: 'example.com, or local to run on this machine' },
      { key: 'user', label: 'User', secret: false, placeholder: 'deploy' },
      { key: 'port', label: 'Port', secret: false, placeholder: '22' },
      { key: 'deployCommand', label: 'Deploy command', secret: false, placeholder: 'cd /srv/app && git fetch && git checkout $BYTERY_SHA && ./deploy.sh' },
      { key: 'healthUrl', label: 'Health URL', secret: false, placeholder: 'https://example.com/health' },
      { key: 'privateKey', label: 'Private key', secret: true, placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----' },
    ],
    deploy: (ctx) => runDeploy(ctx, ctx.sha, false),
    async rollback(ctx, previous) {
      if (!previous.sha) return fail('There is no earlier deploy to roll back to.');
      return runDeploy(ctx, previous.sha, true);
    },
  };
}

function vercelProvider(deps: DeployDeps): Provider {
  interface Reply { status: number; body: any }

  async function api(ctx: DeployCtx, method: string, path: string, body?: unknown): Promise<Reply> {
    const cfg = settings(ctx);
    const url = `${VERCEL_API}${path}${cfg.teamId ? `?teamId=${encodeURIComponent(cfg.teamId)}` : ''}`;
    const res = await deps.fetch(url, {
      method,
      headers: { Authorization: `Bearer ${cfg.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }

  const ok = (r: Reply) => r.status >= 200 && r.status < 300;
  const why = (r: Reply) => `Vercel answered ${r.status}${r.body?.error?.message ? `: ${r.body.error.message}` : ''}`;
  // Vercel takes lowercase letters, digits, '.', '_' and '-', up to 100 characters, and never three dashes in a row.
  const projectName = (ctx: DeployCtx) => (settings(ctx).projectName || ctx.project.id).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-{3,}/g, '--').replace(/^-+|-+$/g, '').slice(0, 100) || 'bytery-project';
  const NO_TOKEN = 'No Vercel token is stored for this project.';

  return {
    id: 'vercel',
    async check(ctx) {
      const out: import('./ports.ts').DeployCheck[] = [];
      const add = (label: string, ok: boolean, fix?: string) => { out.push({ label, ok, ...(ok || !fix ? {} : { fix }) }); return ok; };
      if (!add('A token is stored', !!ctx.secrets.token, 'Create a token at vercel.com/account/tokens and save it here.')) return out;
      try {
        const user = await api(ctx, 'GET', '/v2/user');
        if (!add(ok(user) ? `Vercel accepts the token (account ${user.body?.user?.username ?? 'unknown'})` : 'Vercel accepts the token', ok(user), `${why(user)}. Create a new token at vercel.com/account/tokens. If Vercel just emailed you a code or a link, approve it first.`)) return out;
        // A real access token can read its own record. Other kinds of Vercel key (AI Gateway) cannot.
        const token = await api(ctx, 'GET', '/v5/user/tokens/current');
        add('The token is an access token that can deploy', ok(token) && !user.body?.user?.limited, 'This key can read the account but cannot create projects or deploy. Create a token with the scope "Full Account" at vercel.com/account/tokens. A key that starts with vck_ is an AI Gateway key.');
        const name = projectName(ctx), found = await api(ctx, 'GET', `/v9/projects/${encodeURIComponent(name)}`);
        add(ok(found) ? `The Vercel project "${name}" exists and will be used` : `The Vercel project "${name}" will be created on the first deploy`, ok(found) || found.status === 404, `Could not look up the project. ${why(found)}`);
      } catch (e) { add('Vercel can be reached', false, errText(e)); }
      add('The project repository is on GitHub', !!githubRepo(ctx.project.repo), 'Vercel deploys from GitHub. Set the repository of this project to a GitHub URL, or leave it empty on a new project so Bytery creates one.');
      return out;
    },
    fields: [
      { key: 'token', label: 'Access token', secret: true, placeholder: 'From vercel.com/account/tokens' },
      { key: 'teamId', label: 'Team ID (optional)', secret: false, placeholder: 'team_...' },
      { key: 'projectName', label: 'Project name', secret: false, placeholder: 'Defaults to the Bytery project id' },
    ],

    async setup(ctx) {
      if (!ctx.secrets.token) throw new Error(NO_TOKEN);
      const name = projectName(ctx);
      const found = await api(ctx, 'GET', `/v9/projects/${encodeURIComponent(name)}`);
      if (ok(found)) return { url: null, note: `Linked to the existing Vercel project ${name}.` };
      if (found.status !== 404) throw new Error(`Could not look up the Vercel project. ${why(found)}`);
      const gh = githubRepo(ctx.project.repo);
      const created = await api(ctx, 'POST', '/v11/projects', { name, ...(gh ? { gitRepository: { type: 'github', repo: `${gh.org}/${gh.repo}` } } : {}) });
      if (!ok(created)) throw new Error(`Could not create the Vercel project. ${why(created)}`);
      return { url: null, note: gh ? `Created the Vercel project ${name} and linked it to ${gh.org}/${gh.repo}.` : `Created the Vercel project ${name}. It is not linked to a GitHub repo.` };
    },

    async deploy(ctx) {
      if (!ctx.secrets.token) return fail(NO_TOKEN);
      const gh = githubRepo(ctx.project.repo);
      if (!gh) return fail('Vercel deploys need the project repo to be a GitHub URL.');
      try {
        const created = await api(ctx, 'POST', '/v13/deployments', {
          name: projectName(ctx),
          // Leaving target out is how the API asks for a preview deployment.
          target: ctx.env === 'production' ? 'production' : undefined,
          gitSource: { type: 'github', ref: ctx.branch, sha: ctx.sha, repo: gh.repo, org: gh.org },
        });
        if (!ok(created) || !created.body?.id) return fail(`Could not start the deployment. ${why(created)}`);
        const id = String(created.body.id);
        ctx.log(`Vercel deployment ${id} started.`);
        const deadline = deps.now() + VERCEL_CAP_MS;
        let state = '';
        for (;;) {
          const r = await api(ctx, 'GET', `/v13/deployments/${encodeURIComponent(id)}`);
          // A failed status read is retried; only the deployment's own state or the cap ends the wait.
          if (ok(r) && r.body) {
            if (r.body.readyState !== state) ctx.log(`Vercel: ${r.body.readyState}`);
            state = r.body.readyState;
            if (state === 'READY') return { ok: true, url: `https://${r.body.url}`, id, note: 'Deployed on Vercel.' };
            if (state === 'ERROR' || state === 'CANCELED') {
              return { ok: false, url: null, id, note: `Vercel deployment ${state === 'ERROR' ? 'failed' : 'was canceled'}${r.body.errorMessage ? `: ${r.body.errorMessage}` : '.'}` };
            }
          }
          if (deps.now() + POLL_MS > deadline) return { ok: false, url: null, id, note: 'Vercel deployment was not ready after 10 minutes.' };
          await deps.sleep(POLL_MS);
        }
      } catch (e) {
        return fail(`Could not reach Vercel: ${errText(e)}`);
      }
    },

    async rollback(ctx, previous) {
      if (!ctx.secrets.token) return fail(NO_TOKEN);
      if (!previous.id) return fail('There is no earlier Vercel deployment to roll back to.');
      try {
        // The rollback path takes the project's id, not its name.
        const project = await api(ctx, 'GET', `/v9/projects/${encodeURIComponent(projectName(ctx))}`);
        if (!ok(project) || !project.body?.id) return fail(`Could not find the Vercel project. ${why(project)}`);
        const r = await api(ctx, 'POST', `/v1/projects/${encodeURIComponent(project.body.id)}/rollback/${encodeURIComponent(previous.id)}`);
        if (!ok(r)) return fail(`Vercel did not roll back. ${why(r)}`);
        return { ok: true, url: null, id: previous.id, note: 'Production points at the previous deployment again.' };
      } catch (e) {
        return fail(`Could not reach Vercel: ${errText(e)}`);
      }
    },
  };
}

function actionsProvider(deps: DeployDeps): Provider {
  return {
    id: 'actions',
    fields: [
      { key: 'workflow', label: 'Workflow file or name', secret: false, placeholder: 'deploy.yml' },
      { key: 'healthUrl', label: 'Health URL', secret: false, placeholder: 'https://example.com/health' },
    ],
    async deploy(ctx) {
      const cfg = settings(ctx);
      if (!cfg.workflow) return fail('No workflow is set for this project.');
      try {
        const r = await deps.github.waitForWorkflow({ cwd: ctx.cwd, workflow: cfg.workflow, branch: ctx.branch, timeoutMs: WORKFLOW_CAP_MS });
        if (r.url) ctx.log(`Workflow run: ${r.url}`);
        const note = r.ok ? 'The workflow finished.' : r.url ? 'The workflow failed or did not finish in 20 minutes.' : `No run of ${cfg.workflow} was found on ${ctx.branch}.`;
        return { ok: r.ok, url: cfg.healthUrl || null, id: ctx.sha, note };
      } catch (e) {
        return fail(`Could not read the workflow run: ${errText(e)}`);
      }
    },
    async rollback() {
      return fail('Roll back by reverting the commit; the workflow redeploys.');
    },
  };
}

function awsProvider(deps: DeployDeps): Provider {
  return {
    id: 'aws',
    fields: [
      { key: 'accessKeyId', label: 'Access key ID', secret: true, placeholder: 'AKIA...' },
      { key: 'secretAccessKey', label: 'Secret access key', secret: true },
      { key: 'region', label: 'Region', secret: false, placeholder: 'us-east-1' },
      { key: 'target', label: 'Target', secret: false, placeholder: 'amplify, s3 or ec2' },
      { key: 'appId', label: 'Amplify app ID', secret: false, placeholder: 'Amplify only' },
      { key: 'branchName', label: 'Amplify branch', secret: false, placeholder: 'Amplify only. Defaults to the deployed branch' },
      { key: 'bucket', label: 'S3 bucket', secret: false, placeholder: 'S3 only' },
      { key: 'distributionId', label: 'CloudFront distribution ID', secret: false, placeholder: 'S3 only, optional' },
      { key: 'buildDir', label: 'Build folder', secret: false, placeholder: 'S3 only, for example dist' },
    ],

    async deploy(ctx) {
      const cfg = settings(ctx);
      if (cfg.target === 'ec2') return fail('For EC2, pick the Linux server provider and enter the instance host and key.');
      if (cfg.target !== 'amplify' && cfg.target !== 's3') return fail('Set the AWS target to amplify, s3 or ec2.');
      if (!cfg.accessKeyId || !cfg.secretAccessKey) return fail('No AWS access key is stored for this project.');
      if (!cfg.region) return fail('No AWS region is set for this project.');
      // Credentials go to the aws child process only, never to disk or to another process.
      const env = { ...process.env, AWS_ACCESS_KEY_ID: cfg.accessKeyId, AWS_SECRET_ACCESS_KEY: cfg.secretAccessKey, AWS_DEFAULT_REGION: cfg.region };
      const aws = (args: string[], onLine?: (l: string) => void) => deps.exec('aws', args, { cwd: ctx.cwd, env, onLine });
      if ((await aws(['--version'])).code !== 0) return fail('Install the AWS CLI on the Bytery host to use this provider.');
      const failed = (what: string, r: { code: number; stderr: string }) => fail(`${what} failed: ${r.stderr.trim().split('\n').pop() || `exit code ${r.code}`}`);

      if (cfg.target === 's3') {
        if (!cfg.bucket || !cfg.buildDir) return fail('Set the S3 bucket and the build folder for this project.');
        const sync = await aws(['s3', 'sync', cfg.buildDir, `s3://${cfg.bucket}`, '--delete'], ctx.log);
        if (sync.code !== 0) return failed('aws s3 sync', sync);
        if (cfg.distributionId) {
          const inv = await aws(['cloudfront', 'create-invalidation', '--distribution-id', cfg.distributionId, '--paths', '/*']);
          if (inv.code !== 0) return failed('The CloudFront invalidation', inv);
          ctx.log('CloudFront cache invalidation requested.');
        }
        return { ok: true, url: null, id: ctx.sha, note: `Synced ${cfg.buildDir} to s3://${cfg.bucket}.` };
      }

      if (!cfg.appId) return fail('Set the Amplify app ID for this project.');
      const branchName = cfg.branchName || ctx.branch;
      const start = await aws(['amplify', 'start-job', '--app-id', cfg.appId, '--branch-name', branchName, '--job-type', 'RELEASE', '--output', 'json']);
      if (start.code !== 0) return failed('aws amplify start-job', start);
      const jobId = String(JSON.parse(start.stdout).jobSummary.jobId);
      ctx.log(`Amplify job ${jobId} started.`);
      const deadline = deps.now() + AMPLIFY_CAP_MS;
      for (;;) {
        const r = await aws(['amplify', 'get-job', '--app-id', cfg.appId, '--branch-name', branchName, '--job-id', jobId, '--output', 'json']);
        const status = r.code === 0 ? String(JSON.parse(r.stdout).job.summary.status) : '';
        if (status === 'SUCCEED') return { ok: true, url: `https://${branchName}.${cfg.appId}.amplifyapp.com`, id: jobId, note: 'Amplify job finished.' };
        if (status === 'FAILED' || status === 'CANCELLED') return { ok: false, url: null, id: jobId, note: `Amplify job ${status.toLowerCase()}.` };
        if (deps.now() + POLL_MS > deadline) return { ok: false, url: null, id: jobId, note: 'Amplify job did not finish in 20 minutes.' };
        await deps.sleep(POLL_MS);
      }
    },

    async rollback() {
      return fail('AWS rollback is not built. Redeploy the earlier commit.');
    },
  };
}

function plannedProvider(id: DeployProvider): Provider {
  const planned = async () => fail(`${PROVIDER_INFO[id].name} is planned. Use Vercel, a Linux server or GitHub Actions for now.`);
  return { id, fields: [{ key: 'token', label: 'Access token', secret: true }], deploy: planned, rollback: planned };
}

function buildProviders(deps: DeployDeps): Provider[] {
  return [
    vercelProvider(deps),
    sshProvider(deps),
    actionsProvider(deps),
    awsProvider(deps),
    plannedProvider('netlify'),
    plannedProvider('cloudflare'),
    plannedProvider('fly'),
    plannedProvider('render'),
    plannedProvider('railway'),
    noneProvider(),
  ];
}

function defaults(over: Partial<DeployDeps>): DeployDeps {
  const exec = over.exec ?? run;
  return {
    // Looked up per call so a fetch replaced after startup (tests, instrumentation) is the one used.
    fetch: over.fetch ?? ((input, init) => fetch(input, init)),
    sleep: over.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    now: over.now ?? Date.now,
    exec,
    github: over.github ?? createGitHub(exec),
  };
}

export const PROVIDERS: Provider[] = buildProviders(defaults({}));

export function createDeployer(over: Partial<DeployDeps> = {}): Deployer {
  const deps = defaults(over);
  const providers = Object.keys(over).length ? buildProviders(deps) : PROVIDERS;
  return {
    provider(id) {
      const p = providers.find((x) => x.id === id);
      if (!p) throw new Error(`Unknown deploy provider: ${id}`);
      return p;
    },
    async checkHealth(url, timeoutMs) {
      const target = /^https?:\/\//i.test(url) ? url : `https://${url}`;
      const deadline = deps.now() + timeoutMs;
      for (;;) {
        let status = 0;
        try {
          // One hung connection must not eat the whole timeout.
          status = (await deps.fetch(target, { method: 'GET', signal: AbortSignal.timeout(10_000) })).status;
        } catch {
          status = 0;
        }
        if (status >= 200 && status < 300) return { ok: true, status };
        if (deps.now() + POLL_MS > deadline) return { ok: false, status };
        await deps.sleep(POLL_MS);
      }
    },
  };
}
