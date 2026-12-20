import { spawn } from 'node:child_process';
import type { GitHub } from './ports.ts';

export interface ExecResult { code: number; stdout: string; stderr: string }
export interface ExecOpts {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Called for each line of stdout and stderr as it arrives. */
  onLine?: (line: string) => void;
}
/** Runs a program with an argument array (never a shell string). Resolves with the exit code instead of throwing. */
export type Exec = (cmd: string, args: string[], opts?: ExecOpts) => Promise<ExecResult>;

export const run: Exec = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr'] as const) {
      let rest = '';
      child[name].setEncoding('utf8');
      child[name].on('data', (chunk: string) => {
        out[name] += chunk;
        if (!opts.onLine) return;
        const lines = (rest + chunk).split('\n');
        rest = lines.pop() ?? '';
        for (const l of lines) opts.onLine(l);
      });
      child[name].on('end', () => {
        if (rest && opts.onLine) opts.onLine(rest);
      });
    }
    // 127 is what a shell reports for a missing program; callers use it to tell "not installed" apart.
    child.on('error', (e) => resolve({ code: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 127 : 1, ...out, stderr: out.stderr + e.message }));
    child.on('close', (code) => resolve({ code: code ?? 1, ...out }));
  });

const FAILED = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE']);
const WAITING = new Set(['PENDING', 'QUEUED', 'IN_PROGRESS', 'WAITING', 'REQUESTED', 'EXPECTED']);

export interface GitHubOpts {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export function createGitHub(exec: Exec = run, opts: GitHubOpts = {}): GitHub {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;

  async function gh(args: string[], cwd?: string): Promise<string> {
    const r = await exec('gh', args, { cwd });
    if (r.code !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${(r.stderr || r.stdout).trim() || `exit code ${r.code}`}`);
    return r.stdout;
  }

  function firstUrl(text: string, what: string): string {
    const url = /https:\/\/\S+/.exec(text)?.[0];
    if (!url) throw new Error(`gh ${what} did not print a URL.`);
    return url;
  }

  return {
    async available() {
      return (await exec('gh', ['auth', 'status'])).code === 0;
    },

    async createRepo(name, o) {
      const out = await gh(['repo', 'create', name, o.private ? '--private' : '--public', '--source', '.', '--remote', 'origin', '--push'], o.cwd);
      return { url: firstUrl(out, 'repo create') };
    },

    async upsertPr(o) {
      // A non-zero exit here means "no PR for this branch", which is the create path.
      const view = await exec('gh', ['pr', 'view', o.branch, '--json', 'number,url,state'], { cwd: o.cwd });
      if (view.code === 0) {
        const pr = JSON.parse(view.stdout) as { number: number; url: string; state: string };
        if (pr.state === 'OPEN') {
          await gh(['pr', 'edit', String(pr.number), '--title', o.title, '--body', o.body], o.cwd);
          return { url: pr.url, number: pr.number };
        }
      }
      const out = await gh(['pr', 'create', '--head', o.branch, '--base', o.base, '--title', o.title, '--body', o.body], o.cwd);
      const url = firstUrl(out, 'pr create');
      const number = Number(/\/pull\/(\d+)/.exec(url)?.[1]);
      if (!number) throw new Error(`Could not read the pull request number from ${url}.`);
      return { url, number };
    },

    async mergePr(o) {
      await gh(['pr', 'merge', String(o.number), '--squash', '--delete-branch=false'], o.cwd);
    },

    async prChecks(o) {
      // gh exits 1 when a check failed and 8 while checks are pending, still printing the JSON, so the exit code is not an error here.
      const r = await exec('gh', ['pr', 'checks', String(o.number), '--json', 'state'], { cwd: o.cwd });
      let checks: { state: string }[];
      try {
        checks = JSON.parse(r.stdout) as { state: string }[];
      } catch {
        if (/no checks reported/i.test(r.stderr)) return 'none';
        throw new Error(`gh pr checks failed: ${(r.stderr || r.stdout).trim() || `exit code ${r.code}`}`);
      }
      if (!checks.length) return 'none';
      const states = checks.map((c) => c.state.toUpperCase());
      if (states.some((s) => FAILED.has(s))) return 'fail';
      if (states.some((s) => WAITING.has(s))) return 'pending';
      return 'pass';
    },

    async prState(o) {
      const { mergeable } = JSON.parse(await gh(['pr', 'view', String(o.number), '--json', 'mergeable'], o.cwd)) as { mergeable: string };
      // gh fills in {owner} and {repo} from the checkout. The jq filter prints one comment per line, whatever the number of pages.
      const lines = await gh(['api', '--paginate', `repos/{owner}/{repo}/pulls/${o.number}/comments`, '--jq', '.[] | {id, body, path}'], o.cwd);
      return {
        mergeable: mergeable === 'MERGEABLE' ? 'clean' : mergeable === 'CONFLICTING' ? 'conflict' : 'unknown',
        reviewComments: lines.split('\n').filter(Boolean).map((l) => JSON.parse(l) as { id: number; body: string | null; path: string | null }).map((c) => ({ id: c.id, body: c.body ?? '', path: c.path ?? '' })),
      };
    },

    async waitForWorkflow(o) {
      const deadline = now() + o.timeoutMs;
      let url: string | null = null;
      for (;;) {
        const r = await exec('gh', ['run', 'list', '--workflow', o.workflow, '--branch', o.branch, '--limit', '1', '--json', 'databaseId,status,conclusion,url'], { cwd: o.cwd });
        // A failed list call (network blip, run not registered yet) is retried until the timeout.
        if (r.code === 0) {
          const [latest] = JSON.parse(r.stdout) as { databaseId: number; status: string; conclusion: string; url: string }[];
          if (latest) {
            url = latest.url;
            if (latest.status === 'completed') return { ok: latest.conclusion === 'success', url };
          }
        }
        if (now() + 10_000 > deadline) return { ok: false, url };
        await sleep(10_000);
      }
    },

    async listIssues(o) {
      const out = await gh(['issue', 'list', '--label', o.label, '--state', 'open', '--json', 'number,title,body'], o.cwd);
      return (JSON.parse(out) as { number: number; title: string; body: string }[]).map((i) => ({ number: i.number, title: i.title, body: i.body ?? '' }));
    },
  };
}
