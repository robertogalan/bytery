/**
 * Seams between the engine and the outside world (deploy targets, secrets, GitHub, schedules).
 * The engine depends on these interfaces only, so tests swap in fakes.
 */
import type { DeployProvider, Project } from '@bytery/core';

export type DeployEnv = 'preview' | 'staging' | 'production';

export interface DeployCtx {
  project: Project;
  /** Decrypted provider credentials. Never passed to a runner. */
  secrets: Record<string, string>;
  /** Checkout to deploy from. */
  cwd: string;
  branch: string;
  sha: string;
  env: DeployEnv;
  log: (line: string) => void;
}

export interface DeployResult {
  ok: boolean;
  url: string | null;
  /** Provider's id for this deployment, used by rollback. */
  id: string | null;
  note: string;
}

export interface Provider {
  id: DeployProvider;
  /** Fields the UI collects. `secret` ones are stored encrypted, the rest live in project.deploy.config. */
  fields: { key: string; label: string; secret: boolean; placeholder?: string }[];
  /** Tries the stored settings without deploying anything. Each line says what was checked and, when it failed, what to do. */
  check?(ctx: DeployCtx): Promise<DeployCheck[]>;
  /** Starts a sign-in on this machine and returns the link the user has to open to approve it. */
  connect?(): Promise<{ url: string }>;
  /** One-time setup: create or link the remote project. */
  setup?(ctx: DeployCtx): Promise<{ url: string | null; note: string }>;
  deploy(ctx: DeployCtx): Promise<DeployResult>;
  /** Put the previous version back. `previous` is what the last good deploy returned. */
  rollback(ctx: DeployCtx, previous: { id: string | null; sha: string | null }): Promise<DeployResult>;
}

export interface DeployCheck { label: string; ok: boolean; fix?: string }

export interface Deployer {
  provider(id: DeployProvider): Provider;
  /** GET the URL until it answers 2xx or the timeout passes. */
  checkHealth(url: string, timeoutMs: number): Promise<{ ok: boolean; status: number }>;
}

export interface Secrets {
  save(projectId: string, provider: string, values: Record<string, string>): void;
  load(projectId: string, provider: string): Record<string, string>;
  has(projectId: string, provider: string): boolean;
  /** Forgets everything stored for the owner, or one provider's credentials only. */
  remove(projectId: string, provider?: string): void;
}
/** The owner of credentials every project shares. A project's own credentials, when it has some, win. */
export const APP_SECRETS = '_app';
export const credsFor = (s: Secrets, projectId: string, provider: string): Record<string, string> =>
  s.has(projectId, provider) ? s.load(projectId, provider) : s.has(APP_SECRETS, provider) ? s.load(APP_SECRETS, provider) : {};
export const hasCreds = (s: Secrets, projectId: string, provider: string) => s.has(projectId, provider) || s.has(APP_SECRETS, provider);

export interface PullRequest { url: string; number: number }

export interface GitHub {
  /** True when the gh CLI is installed and logged in. */
  available(): Promise<boolean>;
  createRepo(name: string, opts: { private: boolean; cwd: string }): Promise<{ url: string }>;
  /** Creates the PR for the branch, or updates title and body if one is open. */
  upsertPr(o: { cwd: string; branch: string; base: string; title: string; body: string }): Promise<PullRequest>;
  mergePr(o: { cwd: string; number: number }): Promise<void>;
  /** Combined status of the PR's checks. */
  prChecks(o: { cwd: string; number: number }): Promise<'pass' | 'fail' | 'pending' | 'none'>;
  /** Whether the PR merges cleanly, and the review comments left on its lines. */
  prState(o: { cwd: string; number: number }): Promise<{ mergeable: 'clean' | 'conflict' | 'unknown'; reviewComments: { id: number; body: string; path: string }[] }>;
  /** Waits for the newest run of a workflow on a branch. */
  waitForWorkflow(o: { cwd: string; workflow: string; branch: string; timeoutMs: number }): Promise<{ ok: boolean; url: string | null }>;
  listIssues(o: { cwd: string; label: string }): Promise<{ number: number; title: string; body: string }[]>;
}

export interface Schedule {
  /** Next time strictly after `from`, in local time. */
  next(from: Date): Date;
}
