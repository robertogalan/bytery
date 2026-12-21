/** Git operations for project clones and task worktrees. Always execFile with an argument array, never a shell string. */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const IDENT = { GIT_AUTHOR_NAME: 'Bytery', GIT_AUTHOR_EMAIL: 'bytery@localhost', GIT_COMMITTER_NAME: 'Bytery', GIT_COMMITTER_EMAIL: 'bytery@localhost' };

export function git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    // GIT_TERMINAL_PROMPT=0: a private remote without credentials must fail, not hang waiting for input.
    execFile('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...IDENT, ...env }, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`git ${args[0]} failed: ${(stderr || err.message).trim()}`));
      else resolve(stdout.trimEnd());
    });
  });
}
const ok = (cwd: string, args: string[]) => git(cwd, args).then(() => true, () => false);

/** A remote URL (https, ssh, file://) as opposed to a path on this machine. */
export const isRemoteUrl = (repo: string) => /^[\w+.-]+:\/\/|^[\w.-]+@[\w.-]+:/.test(repo);
export const hasRemote = (repoDir: string) => ok(repoDir, ['remote', 'get-url', 'origin']);
export const head = (cwd: string) => git(cwd, ['rev-parse', 'HEAD']);

/** A repo address goes straight to git clone, so it may not be an option ("-x") or a transport that runs a command ("ext::sh -c ..."). */
export function checkRepo(repo: string): void {
  if (/^\s*(-|[\w+.-]+::)/.test(repo)) throw new Error('That repository address is not allowed.');
}

/**
 * Agents never push, and a hook cannot see a push hidden in a script. So origin's push address is DISABLED
 * in every clone, and the ship path names the real address itself (push below).
 */
export const disablePush = (repoDir: string) => ok(repoDir, ['remote', 'set-url', '--push', 'origin', 'DISABLED']);

/** Clones the project repo, or starts an empty one (New project) with a first commit so worktrees have a base. */
export async function ensureRepo(dir: string, repo: string, main: string): Promise<void> {
  if (existsSync(path.join(dir, '.git'))) {
    if (await hasRemote(dir)) { await disablePush(dir); await ok(dir, ['fetch', '--prune', 'origin']); }
    return;
  }
  checkRepo(repo);
  mkdirSync(path.dirname(dir), { recursive: true });
  if (repo) {
    await git(path.dirname(dir), ['clone', '--', repo, dir]);
    await disablePush(dir);
    // An empty remote has no commit to branch from.
    if (!(await ok(dir, ['rev-parse', 'HEAD']))) await firstCommit(dir, main);
    return;
  }
  mkdirSync(dir, { recursive: true });
  await git(dir, ['init', '-q', '-b', main]);
  await firstCommit(dir, main);
}
async function firstCommit(dir: string, main: string) {
  await git(dir, ['checkout', '-q', '-B', main]);
  await git(dir, ['commit', '-q', '--allow-empty', '-m', 'Start']);
}

/** The newest commit of a base branch: the remote's when there is one, else the local branch. */
export async function baseRef(repoDir: string, branch: string): Promise<string | null> {
  for (const ref of [`origin/${branch}`, branch]) if (await ok(repoDir, ['rev-parse', '--verify', '-q', `${ref}^{commit}`])) return ref;
  return null;
}

export async function addWorktree(repoDir: string, wt: string, branch: string, base: string): Promise<void> {
  if (existsSync(path.join(wt, '.git'))) return;
  mkdirSync(path.dirname(wt), { recursive: true });
  await ok(repoDir, ['worktree', 'prune']);
  if (await ok(repoDir, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`])) await git(repoDir, ['worktree', 'add', wt, branch]);
  else await git(repoDir, ['worktree', 'add', '-b', branch, wt, base]);
}

export async function removeWorktree(repoDir: string, wt: string): Promise<void> {
  await ok(repoDir, ['worktree', 'remove', '--force', wt]);
  rmSync(wt, { recursive: true, force: true });
  await ok(repoDir, ['worktree', 'prune']);
}

/** Commits everything in the worktree. Returns the new sha, or null when there was nothing to commit. */
export async function commitAll(wt: string, message: string): Promise<string | null> {
  await git(wt, ['add', '-A']);
  // A merge the agent resolved in favour of the branch changes no file, and still has to be recorded or the branch stays behind.
  const merging = await ok(wt, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']);
  if (!merging && await ok(wt, ['diff', '--cached', '--quiet'])) return null;
  await git(wt, ['commit', '-q', '--no-verify', '-m', message]);
  return head(wt);
}

/** The tree of the working directory as it is now, built with a throwaway index so the agent's index is untouched. */
export async function workTree(wt: string): Promise<string> {
  const gitDir = await git(wt, ['rev-parse', '--absolute-git-dir']);
  const index = path.join(gitDir, `bytery-index-${process.pid}-${Date.now()}`);
  const env = { GIT_INDEX_FILE: index };
  try {
    await git(wt, ['read-tree', 'HEAD'], env);
    await git(wt, ['add', '-A'], env);
    return await git(wt, ['write-tree'], env);
  } finally { rmSync(index, { force: true }); }
}

export interface Diff { text: string; add: number; del: number; files: string[] }
/** Everything the task changed against its base, committed or not. */
export async function diff(wt: string, base: string): Promise<Diff> {
  const from = await git(wt, ['merge-base', base, 'HEAD']).catch(() => base);
  const tree = await workTree(wt);
  const text = await git(wt, ['diff', '--no-color', from, tree]);
  let add = 0, del = 0;
  const files: string[] = [];
  for (const l of (await git(wt, ['diff', '--numstat', from, tree])).split('\n').filter(Boolean)) {
    const [a, d, f] = l.split('\t');
    add += Number(a) || 0; del += Number(d) || 0; files.push(f!);
  }
  return { text, add, del, files };
}

const wipRef = (taskId: string) => `refs/bytery/wip/${taskId.toLowerCase()}`;

/** Saves the working directory to a hidden ref. Returns the snapshot commit. */
export async function snapshot(wt: string, taskId: string): Promise<string> {
  const tree = await workTree(wt);
  const commit = await git(wt, ['commit-tree', tree, '-p', 'HEAD', '-m', `wip ${taskId}`]);
  await git(wt, ['update-ref', wipRef(taskId), commit]);
  return commit;
}

/**
 * Puts the last snapshot back into the working directory. Skipped (returns false) when there is none or
 * when the branch has moved on since: an older snapshot would undo committed work.
 */
export async function restore(wt: string, taskId: string): Promise<boolean> {
  const ref = wipRef(taskId);
  const parent = await git(wt, ['rev-parse', '--verify', '-q', `${ref}^`]).catch(() => null);
  if (!parent || parent !== await head(wt)) return false;
  // Drop work written after the snapshot, then lay the snapshot over HEAD without staging it.
  await git(wt, ['reset', '-q', '--hard', 'HEAD']);
  await git(wt, ['clean', '-qfd']);
  await git(wt, ['restore', `--source=${ref}`, '--worktree', '--', '.']);
  return true;
}

/** Throws away uncommitted changes. Used after read-only stages. */
export async function discard(wt: string): Promise<void> {
  await git(wt, ['reset', '-q', '--hard', 'HEAD']);
  await git(wt, ['clean', '-qfd']);
}

/** The ship path's push, to origin's fetch address (its push address is DISABLED). */
export async function push(cwd: string, branch: string): Promise<void> {
  await git(cwd, ['push', '-q', await git(cwd, ['remote', 'get-url', 'origin']), `${branch}:${branch}`]);
  // origin/<branch> follows what was just pushed.
  await ok(cwd, ['fetch', '-q', 'origin', branch]);
}

/** Undoes one commit on a branch of the clone with a new commit, and returns that commit. */
export async function revert(repoDir: string, branch: string, sha: string): Promise<string> {
  await git(repoDir, ['checkout', '-q', branch]);
  const merge = (await git(repoDir, ['rev-list', '--parents', '-n', '1', sha])).split(' ').length > 2;
  try { await git(repoDir, ['revert', '--no-edit', ...(merge ? ['-m', '1'] : []), sha]); }
  catch (e) { await ok(repoDir, ['revert', '--abort']); throw e; }
  return head(repoDir);
}

/** Puts a pull request's head on the task branch, so a review runs on that diff. */
export async function checkoutPr(wt: string, number: number): Promise<void> {
  await git(wt, ['fetch', '-q', 'origin', `pull/${number}/head`]);
  await git(wt, ['reset', '-q', '--hard', 'FETCH_HEAD']);
}

/** Merges the task branch into its base inside the project clone. Used when there is no pull request to merge. */
export async function mergeLocal(repoDir: string, branch: string, base: string): Promise<void> {
  await git(repoDir, ['checkout', '-q', base]);
  await git(repoDir, ['merge', '-q', '--no-ff', '-m', `Merge ${branch}`, branch]);
}

/**
 * After a squash merge the base holds this branch's work as one new commit that the branch does not know.
 * Recording the base as merged, keeping the branch's own files, lets later work on the branch merge cleanly.
 * Only right when the base's tip is the squash of this branch, which is what the caller checked.
 */
export async function adoptBase(wt: string, base: string): Promise<void> {
  await git(wt, ['merge', '-q', '-s', 'ours', '--no-edit', base]);
}

/** Brings the clone's base branch up to date after a merge on the remote. */
export async function syncBase(repoDir: string, base: string): Promise<void> {
  if (!(await hasRemote(repoDir))) return;
  await ok(repoDir, ['fetch', '--prune', 'origin']);
  await ok(repoDir, ['checkout', '-q', base]);
  await ok(repoDir, ['merge', '-q', '--ff-only', `origin/${base}`]);
}
