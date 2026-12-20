/** Shared by every spec: a temp git repo per project, API shortcuts, and a check that no screen logs an error. */
import { test as base, expect } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export { expect };
export const DEMO = 'http://127.0.0.1:4431';
export const SCREENS = ['/dashboard', '/activity', '/stats', '/new', '/settings/deploy', '/settings/crew', '/settings/guardrails', '/settings/evals'];
/** The settings tabs of one project. */
export const projectTabs = (id: string) => ['general', 'direction', 'automations', 'rules', 'activity', 'stats'].map(t => `/settings/p/${id}/${t}`);

/** A small git repository in the temp folder, with one commit on main. */
export function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bytery-e2e-repo-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), '# e2e\n');
  git('add', '-A');
  git('-c', 'user.email=e2e@bytery.test', '-c', 'user.name=e2e', 'commit', '-qm', 'init');
  return dir;
}

interface Project { id: string; key: string; name: string }
interface Task { id: string; state: string; round: number; snoozed: string | null }

let seq = 0;
/** Each scenario gets its own project and repository, so one task's merge never touches another's. */
export async function newProject(request: APIRequestContext, name = `E2e ${Date.now().toString(36)}${seq++}`, patch?: Record<string, unknown>): Promise<Project> {
  const res = await request.post('/api/projects', { data: { name, desc: 'Made by the browser tests', repo: makeRepo() } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const p = await res.json() as Project;
  if (patch) expect((await request.patch(`/api/projects/${p.id}`, { data: patch })).ok()).toBeTruthy();
  return p;
}
export async function newTask(request: APIRequestContext, projectId: string, intent: string, preset?: string): Promise<Task> {
  const res = await request.post(`/api/projects/${projectId}/tasks`, { data: { intent, preset } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json() as Task[])[0]!;
}
export const getTask = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/tasks/${id}`)).json() as { task: Task }).task;
/** Waits until the server says the task reached one of the states. */
export async function waitState(request: APIRequestContext, id: string, ...states: string[]) {
  await expect.poll(async () => (await getTask(request, id)).state, { timeout: 60_000, message: `${id} should reach ${states.join(' or ')}` }).toMatch(new RegExp(`^(${states.join('|')})$`));
}
/** Opens a hash route and waits for the app to have drawn it. */
export async function open(page: Page, route: string) {
  await page.goto(`/#${route}`);
  await expect(page.locator('.view h1').first()).toBeVisible();
}

/** Every test fails if the page logged an error. A spec that expects one empties the list itself. */
export const test = base.extend<{ errors: string[] }>({
  errors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push(String(e)));
    await use(errors);
    expect(errors, 'the page logged errors').toEqual([]);
  }, { auto: true }],
});
