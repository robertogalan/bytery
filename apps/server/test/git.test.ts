import { existsSync, readFileSync, rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as git from '../src/git.ts';
import { makeRepo } from '../src/harness.ts';

let origin = '', tmp = '', repo = '', wt = '';
beforeAll(async () => {
  origin = await makeRepo({ 'a.txt': 'one\n' });
  tmp = mkdtempSync(path.join(tmpdir(), 'bytery-git-'));
  repo = path.join(tmp, 'repos', 'p');
  wt = path.join(tmp, 'worktrees', 'led-1');
});
afterAll(() => { for (const d of [origin, tmp]) rmSync(d, { recursive: true, force: true }); });

describe('git', () => {
  it('clones a local repo and is a no-op the second time', async () => {
    await git.ensureRepo(repo, origin, 'main');
    await git.ensureRepo(repo, origin, 'main');
    expect(readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('one\n');
    expect(await git.hasRemote(repo)).toBe(true);
    expect(await git.baseRef(repo, 'main')).toBe('origin/main');
    expect(await git.baseRef(repo, 'staging')).toBeNull();
  });

  it('starts an empty repo with a first commit for New project', async () => {
    const fresh = path.join(tmp, 'repos', 'fresh');
    await git.ensureRepo(fresh, '', 'main');
    expect(await git.git(fresh, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('main');
    expect(await git.hasRemote(fresh)).toBe(false);
    expect(await git.baseRef(fresh, 'main')).toBe('main');
  });

  it('creates the task worktree on its own branch', async () => {
    await git.addWorktree(repo, wt, 'bytery/led-1', 'origin/main');
    await git.addWorktree(repo, wt, 'bytery/led-1', 'origin/main');
    expect(await git.git(wt, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('bytery/led-1');
  });

  it('diffs uncommitted and untracked work against the base without touching the index', async () => {
    writeFileSync(path.join(wt, 'a.txt'), 'one\ntwo\n');
    writeFileSync(path.join(wt, 'b.txt'), 'new\n');
    const d = await git.diff(wt, 'origin/main');
    expect(d).toMatchObject({ add: 2, del: 0, files: ['a.txt', 'b.txt'] });
    expect(d.text).toContain('+two');
    expect(d.text).toContain('+++ b/b.txt');
    // Nothing was staged on the agent's index.
    expect(await git.git(wt, ['diff', '--cached', '--name-only'])).toBe('');
  });

  it('commits as Bytery and reports nothing to commit', async () => {
    const sha = await git.commitAll(wt, 'Add two');
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(await git.git(wt, ['log', '-1', '--format=%an <%ae>|%s'])).toBe('Bytery <bytery@localhost>|Add two');
    expect(await git.commitAll(wt, 'Nothing')).toBeNull();
    expect((await git.diff(wt, 'origin/main')).add).toBe(2);
  });

  it('snapshots to a hidden ref and restores from it', async () => {
    writeFileSync(path.join(wt, 'wip.txt'), 'half done\n');
    writeFileSync(path.join(wt, 'a.txt'), 'one\ntwo\nthree\n');
    const snap = await git.snapshot(wt, 'LED-1');
    expect(await git.git(repo, ['rev-parse', 'refs/bytery/wip/led-1'])).toBe(snap);
    expect(await git.git(wt, ['status', '--porcelain'])).toContain('?? wip.txt');
    // Later work that the snapshot does not hold is dropped by a restore.
    writeFileSync(path.join(wt, 'later.txt'), 'x');
    rmSync(path.join(wt, 'wip.txt'));
    expect(await git.restore(wt, 'LED-1')).toBe(true);
    expect(readFileSync(path.join(wt, 'wip.txt'), 'utf8')).toBe('half done\n');
    expect(readFileSync(path.join(wt, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree\n');
    expect(existsSync(path.join(wt, 'later.txt'))).toBe(false);
    expect(await git.restore(wt, 'LED-404')).toBe(false);
  });

  it('does not restore a snapshot older than the branch head', async () => {
    await git.commitAll(wt, 'Commit the wip');
    expect(await git.restore(wt, 'LED-1')).toBe(false);
  });

  it('discards uncommitted changes', async () => {
    writeFileSync(path.join(wt, 'junk.txt'), 'x');
    writeFileSync(path.join(wt, 'a.txt'), 'changed');
    await git.discard(wt);
    expect(existsSync(path.join(wt, 'junk.txt'))).toBe(false);
    expect(readFileSync(path.join(wt, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree\n');
  });

  it('pushes the branch, merges it locally and removes the worktree', async () => {
    await git.push(wt, 'bytery/led-1');
    expect(await git.git(origin, ['branch', '--list', 'bytery/led-1'])).toContain('bytery/led-1');
    await git.mergeLocal(repo, 'bytery/led-1', 'main');
    expect(existsSync(path.join(repo, 'wip.txt'))).toBe(true);
    await git.removeWorktree(repo, wt);
    expect(existsSync(wt)).toBe(false);
    // The branch outlives its worktree, and the worktree can come back.
    await git.addWorktree(repo, wt, 'bytery/led-1', 'origin/main');
    expect(existsSync(path.join(wt, 'wip.txt'))).toBe(true);
  });

  it('tells remote URLs from local paths', () => {
    expect(['https://github.com/a/b', 'git@github.com:a/b.git', 'file:///tmp/x'].map(git.isRemoteUrl)).toEqual([true, true, true]);
    expect(['/tmp/x', './x', ''].map(git.isRemoteUrl)).toEqual([false, false, false]);
  });
});
