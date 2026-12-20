import { describe, expect, it } from 'vitest';
import { createGitHub, run } from '../src/github.ts';
import type { Exec, ExecResult } from '../src/github.ts';

interface Call { cmd: string; args: string[]; cwd?: string }

/** Fake exec: answers each call from a queue, records what was asked. */
function fake(...replies: Partial<ExecResult>[]) {
  const calls: Call[] = [];
  const exec: Exec = async (cmd, args, opts) => {
    calls.push({ cmd, args, cwd: opts?.cwd });
    const r = replies.shift();
    if (!r) throw new Error(`unexpected call: ${cmd} ${args.join(' ')}`);
    return { code: 0, stdout: '', stderr: '', ...r };
  };
  return { exec, calls };
}

function clock() {
  let t = 0;
  const sleeps: number[] = [];
  return { now: () => t, sleep: async (ms: number) => { sleeps.push(ms); t += ms; }, sleeps };
}

const cwd = '/repo';

describe('github wrapper', () => {
  it('available: true when gh auth status exits 0, false otherwise', async () => {
    const ok = fake({ code: 0 });
    expect(await createGitHub(ok.exec).available()).toBe(true);
    expect(ok.calls).toEqual([{ cmd: 'gh', args: ['auth', 'status'], cwd: undefined }]);
    expect(await createGitHub(fake({ code: 1 }).exec).available()).toBe(false);
    expect(await createGitHub(fake({ code: 127 }).exec).available()).toBe(false);
  });

  it('createRepo: private and public flags, URL read from the output', async () => {
    const priv = fake({ stdout: 'https://github.com/me/app\n', stderr: 'branch pushed\n' });
    expect(await createGitHub(priv.exec).createRepo('app', { private: true, cwd })).toEqual({ url: 'https://github.com/me/app' });
    expect(priv.calls[0]).toEqual({ cmd: 'gh', args: ['repo', 'create', 'app', '--private', '--source', '.', '--remote', 'origin', '--push'], cwd });

    const pub = fake({ stdout: 'https://github.com/me/app\n' });
    await createGitHub(pub.exec).createRepo('app', { private: false, cwd });
    expect(pub.calls[0].args).toEqual(['repo', 'create', 'app', '--public', '--source', '.', '--remote', 'origin', '--push']);
  });

  it('createRepo: throws with gh output on failure', async () => {
    const f = fake({ code: 1, stderr: 'GraphQL: Name already exists on this account\n' });
    await expect(createGitHub(f.exec).createRepo('app', { private: true, cwd })).rejects.toThrow(/gh repo create failed: GraphQL: Name already exists/);
  });

  const pr = { cwd, branch: 'bytery/LED-1', base: 'staging', title: 'Add "x"; rm -rf /', body: 'line 1\nline 2 $(whoami)' };

  it('upsertPr: creates when no PR exists, passing title and body as single arguments', async () => {
    const f = fake({ code: 1, stderr: 'no pull requests found for branch "bytery/LED-1"' }, { stdout: 'Creating pull request\nhttps://github.com/me/app/pull/42\n' });
    expect(await createGitHub(f.exec).upsertPr(pr)).toEqual({ url: 'https://github.com/me/app/pull/42', number: 42 });
    expect(f.calls[0]).toEqual({ cmd: 'gh', args: ['pr', 'view', 'bytery/LED-1', '--json', 'number,url,state'], cwd });
    expect(f.calls[1]).toEqual({ cmd: 'gh', args: ['pr', 'create', '--head', 'bytery/LED-1', '--base', 'staging', '--title', pr.title, '--body', pr.body], cwd });
  });

  it('upsertPr: edits the open PR', async () => {
    const f = fake({ stdout: JSON.stringify({ number: 7, url: 'https://github.com/me/app/pull/7', state: 'OPEN' }) }, {});
    expect(await createGitHub(f.exec).upsertPr(pr)).toEqual({ url: 'https://github.com/me/app/pull/7', number: 7 });
    expect(f.calls[1]).toEqual({ cmd: 'gh', args: ['pr', 'edit', '7', '--title', pr.title, '--body', pr.body], cwd });
    expect(f.calls).toHaveLength(2);
  });

  it('upsertPr: a merged or closed PR on the branch means a new one', async () => {
    for (const state of ['MERGED', 'CLOSED']) {
      const f = fake({ stdout: JSON.stringify({ number: 7, url: 'https://github.com/me/app/pull/7', state }) }, { stdout: 'https://github.com/me/app/pull/8\n' });
      expect(await createGitHub(f.exec).upsertPr(pr)).toEqual({ url: 'https://github.com/me/app/pull/8', number: 8 });
      expect(f.calls[1].args.slice(0, 2)).toEqual(['pr', 'create']);
    }
  });

  it('upsertPr: throws when create fails', async () => {
    const f = fake({ code: 1 }, { code: 1, stderr: 'No commits between staging and bytery/LED-1' });
    await expect(createGitHub(f.exec).upsertPr(pr)).rejects.toThrow(/gh pr create failed: No commits between/);
  });

  it('mergePr: squash, branch kept', async () => {
    const f = fake({});
    await createGitHub(f.exec).mergePr({ cwd, number: 42 });
    expect(f.calls[0]).toEqual({ cmd: 'gh', args: ['pr', 'merge', '42', '--squash', '--delete-branch=false'], cwd });
    await expect(createGitHub(fake({ code: 1, stderr: 'not mergeable' }).exec).mergePr({ cwd, number: 42 })).rejects.toThrow(/not mergeable/);
  });

  describe('prChecks', () => {
    const checks = (states: string[], code = 0) => fake({ code, stdout: JSON.stringify(states.map((state) => ({ state }))) });

    it('builds the command', async () => {
      const f = checks(['SUCCESS']);
      await createGitHub(f.exec).prChecks({ cwd, number: 42 });
      expect(f.calls[0]).toEqual({ cmd: 'gh', args: ['pr', 'checks', '42', '--json', 'state'], cwd });
    });

    it.each([
      [['SUCCESS', 'SUCCESS'], 0, 'pass'],
      [['SUCCESS', 'SKIPPED', 'NEUTRAL'], 0, 'pass'],
      [['SUCCESS', 'FAILURE'], 1, 'fail'],
      [['PENDING', 'FAILURE'], 1, 'fail'],
      [['CANCELLED'], 1, 'fail'],
      [['TIMED_OUT'], 1, 'fail'],
      [['ERROR'], 1, 'fail'],
      [['SUCCESS', 'PENDING'], 8, 'pending'],
      [['IN_PROGRESS'], 8, 'pending'],
      [['QUEUED', 'SUCCESS'], 8, 'pending'],
      [[], 0, 'none'],
    ] as const)('%j (exit %i) is %s', async (states, code, want) => {
      expect(await createGitHub(checks([...states], code).exec).prChecks({ cwd, number: 1 })).toBe(want);
    });

    it('no checks reported is none', async () => {
      const f = fake({ code: 1, stderr: "no checks reported on the 'bytery/LED-1' branch\n" });
      expect(await createGitHub(f.exec).prChecks({ cwd, number: 1 })).toBe('none');
    });

    it('any other failure throws', async () => {
      const f = fake({ code: 1, stderr: 'HTTP 401: Bad credentials' });
      await expect(createGitHub(f.exec).prChecks({ cwd, number: 1 })).rejects.toThrow(/Bad credentials/);
    });
  });

  describe('waitForWorkflow', () => {
    const runJson = (status: string, conclusion = '') => ({ stdout: JSON.stringify([{ databaseId: 9, status, conclusion, url: 'https://github.com/me/app/actions/runs/9' }]) });
    const o = { cwd, workflow: 'deploy.yml', branch: 'main', timeoutMs: 60_000 };

    it('polls every 10 s until the run completes', async () => {
      const f = fake({ stdout: '[]' }, runJson('queued'), runJson('in_progress'), runJson('completed', 'success'));
      const c = clock();
      expect(await createGitHub(f.exec, c).waitForWorkflow(o)).toEqual({ ok: true, url: 'https://github.com/me/app/actions/runs/9' });
      expect(c.sleeps).toEqual([10_000, 10_000, 10_000]);
      expect(f.calls[0]).toEqual({ cmd: 'gh', args: ['run', 'list', '--workflow', 'deploy.yml', '--branch', 'main', '--limit', '1', '--json', 'databaseId,status,conclusion,url'], cwd });
    });

    it('a completed run that did not succeed is not ok', async () => {
      const f = fake(runJson('completed', 'failure'));
      expect(await createGitHub(f.exec, clock()).waitForWorkflow(o)).toEqual({ ok: false, url: 'https://github.com/me/app/actions/runs/9' });
    });

    it('times out with the run url when it never completes', async () => {
      const f = fake(...Array.from({ length: 20 }, () => runJson('in_progress')));
      const c = clock();
      expect(await createGitHub(f.exec, c).waitForWorkflow(o)).toEqual({ ok: false, url: 'https://github.com/me/app/actions/runs/9' });
      expect(c.now()).toBeLessThanOrEqual(60_000);
      // Asked at 0, 10, ... 60 s; a further wait would pass the timeout.
      expect(f.calls.length).toBe(7);
    });

    it('times out with a null url when no run appears, surviving a failed list call', async () => {
      const f = fake({ code: 1, stderr: 'network' }, ...Array.from({ length: 20 }, () => ({ stdout: '[]' })));
      expect(await createGitHub(f.exec, clock()).waitForWorkflow(o)).toEqual({ ok: false, url: null });
    });
  });


  it('prState: reads mergeable and the review comments of every page', async () => {
    const f = fake({ stdout: '{"mergeable":"CONFLICTING"}' }, { stdout: '{"id":11,"body":"Rename this","path":"src/a.ts"}\n{"id":12,"body":null,"path":null}\n' });
    expect(await createGitHub(f.exec).prState({ cwd, number: 7 })).toEqual({ mergeable: 'conflict', reviewComments: [{ id: 11, body: 'Rename this', path: 'src/a.ts' }, { id: 12, body: '', path: '' }] });
    expect(f.calls).toEqual([
      { cmd: 'gh', args: ['pr', 'view', '7', '--json', 'mergeable'], cwd },
      { cmd: 'gh', args: ['api', '--paginate', 'repos/{owner}/{repo}/pulls/7/comments', '--jq', '.[] | {id, body, path}'], cwd },
    ]);
    const state = async (mergeable: string) => (await createGitHub(fake({ stdout: JSON.stringify({ mergeable }) }, { stdout: '' }).exec).prState({ cwd, number: 7 })).mergeable;
    expect([await state('MERGEABLE'), await state('UNKNOWN')]).toEqual(['clean', 'unknown']);
    await expect(createGitHub(fake({ code: 1, stderr: 'no pull requests found' }).exec).prState({ cwd, number: 7 })).rejects.toThrow('no pull requests found');
  });

  it('listIssues: builds the command and parses the list', async () => {
    const f = fake({ stdout: JSON.stringify([{ number: 3, title: 'Bug', body: 'It breaks' }, { number: 4, title: 'No body', body: null }]) });
    expect(await createGitHub(f.exec).listIssues({ cwd, label: 'bug' })).toEqual([
      { number: 3, title: 'Bug', body: 'It breaks' },
      { number: 4, title: 'No body', body: '' },
    ]);
    expect(f.calls[0]).toEqual({ cmd: 'gh', args: ['issue', 'list', '--label', 'bug', '--state', 'open', '--json', 'number,title,body'], cwd });
  });
});

describe('run (the real command runner)', () => {
  it('returns output and exit code, and streams lines', async () => {
    const lines: string[] = [];
    const r = await run('sh', ['-c', 'echo one; echo two >&2; printf three; exit 3'], { onLine: (l) => lines.push(l) });
    expect(r.code).toBe(3);
    expect(r.stdout).toBe('one\nthree');
    expect(r.stderr).toBe('two\n');
    expect(lines.sort()).toEqual(['one', 'three', 'two']);
  });

  it('reports a missing program as 127 instead of throwing', async () => {
    expect((await run('bytery-no-such-program', [])).code).toBe(127);
  });

  it('does not pass arguments through a shell', async () => {
    const r = await run('echo', ['$(whoami); `id`']);
    expect(r.stdout).toBe('$(whoami); `id`\n');
  });
});
