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

describe('git safety', () => {
  it('refuses repo addresses that git would read as an option or run as a command', async () => {
    for (const repo of ['--upload-pack=touch /tmp/pwned', '-u', 'ext::sh -c "touch /tmp/pwned"', ' ext::x', 'fd::17']) {
      expect(() => git.checkRepo(repo), repo).toThrow('not allowed');
      await expect(git.ensureRepo(path.join(tmp, 'repos', 'evil'), repo, 'main')).rejects.toThrow('not allowed');
    }
    for (const repo of ['', origin, 'https://github.com/a/b.git', 'git@github.com:a/b.git', 'file:///srv/x', './relative']) expect(() => git.checkRepo(repo), repo).not.toThrow();
    expect(existsSync(path.join(tmp, 'repos', 'evil'))).toBe(false);
  });

  it('disables the push address of every clone, so only the ship path can push', async () => {
    const dir = path.join(tmp, 'repos', 'q');
    await git.ensureRepo(dir, origin, 'main');
    expect(await git.git(dir, ['remote', 'get-url', '--push', 'origin'])).toBe('DISABLED');
    // What a script written by an agent would run.
    await expect(git.git(dir, ['push', 'origin', 'HEAD:refs/heads/sneaky'])).rejects.toThrow(/DISABLED/);
    await expect(git.git(dir, ['push'])).rejects.toThrow();
    expect(await git.git(origin, ['branch', '--list', 'sneaky'])).toBe('');
    // A clone made before this rule gets it on the next use.
    await git.git(dir, ['remote', 'set-url', '--push', 'origin', origin]);
    await git.ensureRepo(dir, origin, 'main');
    expect(await git.git(dir, ['remote', 'get-url', '--push', 'origin'])).toBe('DISABLED');
    await git.git(dir, ['checkout', '-q', '-b', 'shipped']);
    await git.push(dir, 'shipped');
    expect(await git.git(origin, ['branch', '--list', 'shipped'])).toContain('shipped');
    expect(await git.git(dir, ['rev-parse', 'origin/shipped'])).toBe(await git.head(dir));
  });

  it('reverts a plain commit and a merge commit with a new commit', async () => {
    const dir = path.join(tmp, 'repos', 'r');
    await git.ensureRepo(dir, '', 'main');
    writeFileSync(path.join(dir, 'one.txt'), '1\n');
    const one = (await git.commitAll(dir, 'One'))!;
    await git.git(dir, ['checkout', '-q', '-b', 'side']);
    writeFileSync(path.join(dir, 'two.txt'), '2\n');
    await git.commitAll(dir, 'Two');
    await git.mergeLocal(dir, 'side', 'main');
    const undo = await git.revert(dir, 'main', await git.head(dir));
    expect(existsSync(path.join(dir, 'two.txt'))).toBe(false);
    // Reverting the revert brings the merged work back.
    await git.revert(dir, 'main', undo);
    expect(existsSync(path.join(dir, 'two.txt'))).toBe(true);
    await git.revert(dir, 'main', one);
    expect(existsSync(path.join(dir, 'one.txt'))).toBe(false);
    await expect(git.revert(dir, 'main', 'nope')).rejects.toThrow();
  });
});

describe('adoptBase', () => {
  it('lets a branch go on after its squash merge without fighting its own work', async () => {
    const repo = await makeRepo({ 'a.txt': 'one\n' });
    const sh = (args: string[]) => git.git(repo, args);
    await sh(['checkout', '-q', '-b', 'work']);
    writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n'); await sh(['commit', '-qam', 'two']);
    writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\nthree\n'); await sh(['commit', '-qam', 'three']);
    await sh(['checkout', '-q', 'main']);
    await sh(['merge', '-q', '--squash', 'work']); await sh(['commit', '-qm', 'Squash of work']);
    await sh(['checkout', '-q', 'work']);
    await git.adoptBase(repo, 'main');
    writeFileSync(path.join(repo, 'a.txt'), 'one\n2\nthree\n'); await sh(['commit', '-qam', 'fix']);
    await sh(['checkout', '-q', 'main']);
    // Without adoptBase this second squash conflicts on a.txt.
    await sh(['merge', '-q', '--squash', 'work']); await sh(['commit', '-qm', 'Squash of the fix']);
    expect(readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('one\n2\nthree\n');
    rmSync(repo, { recursive: true, force: true });
  });
});

describe('commitAll', () => {
  it('records a merge the agent resolved without changing a file', async () => {
    const repo = await makeRepo({ 'a.txt': 'one\n' });
    const sh = (args: string[]) => git.git(repo, args);
    await sh(['checkout', '-q', '-b', 'work']);
    writeFileSync(path.join(repo, 'a.txt'), 'mine\n'); await sh(['commit', '-qam', 'mine']);
    await sh(['checkout', '-q', 'main']);
    writeFileSync(path.join(repo, 'a.txt'), 'theirs\n'); await sh(['commit', '-qam', 'theirs']);
    await sh(['checkout', '-q', 'work']);
    await sh(['merge', 'main']).catch(() => {});
    writeFileSync(path.join(repo, 'a.txt'), 'mine\n');
    expect(await git.commitAll(repo, 'Merge main')).not.toBeNull();
    await sh(['merge-base', '--is-ancestor', 'main', 'work']);
    rmSync(repo, { recursive: true, force: true });
  });
});
