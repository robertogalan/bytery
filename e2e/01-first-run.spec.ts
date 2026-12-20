/** The path a new user walks: empty server, first project, first intent, first run. Runs first, while the server is empty. */
import { expect, makeRepo, open, test } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

test('an empty server shows the first-run state', async ({ page }) => {
  await open(page, '/dashboard');
  await expect(page.getByRole('heading', { name: 'Start with one project' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create your first project' })).toHaveAttribute('href', '#/new');
  // Screens with nothing to show say so instead of staying blank.
  // The old Inbox address lands on the dashboard, where questions are answered now.
  await open(page, '/inbox');
  await expect(page).toHaveURL(/#\/dashboard$/);
  await expect(page.getByRole('button', { name: 'Nothing needs your answer' })).toBeVisible();
  await open(page, '/activity');
  await expect(page.getByText('Nothing has happened yet.')).toBeVisible();
});

test('create a project on a local repository, plan a task and run it to Done', async ({ page, request }) => {
  await open(page, '/new');
  await page.getByRole('button', { name: 'Add project' }).or(page.getByRole('button', { name: 'Create and build' })).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Give the project a name.' }).first()).toBeVisible();

  await page.getByLabel('Name', { exact: true }).fill('Orbit');
  await page.getByLabel('Repository, if you already have one').fill(makeRepo());
  // No deploy provider: the task stops at the merge instead of waiting for Vercel credentials.
  const picker = page.getByRole('group', { name: 'Deploy provider' });
  await expect(picker.getByRole('button')).toHaveCount(5);
  // Vercel is picked first: its setup steps and token field are right here, and it cannot be skipped by accident.
  await expect(page.getByRole('button', { name: 'Connect Vercel' })).toBeVisible();
  await page.getByRole('button', { name: 'Add project' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Connect Vercel with the steps above' }).first()).toBeVisible();
  await picker.getByRole('button', { name: /^None/ }).click();
  await expect(page.getByRole('button', { name: 'Connect Vercel' })).toHaveCount(0);
  await expect(picker.getByRole('button', { name: /^None/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Add project' }).click();
  await expect(page).toHaveURL(/#\/p\/orbit$/);
  await expect(page.getByText('No tasks yet.')).toBeVisible();

  // "Ask at each stage" files new tasks as Planned instead of queueing them.
  await request.patch('/api/projects/orbit', { data: { autonomy: 'each-stage' } });
  await page.getByLabel('Intent').fill('Add a streak counter to the header');
  await page.getByRole('button', { name: 'Plan it' }).click();
  const card = page.locator('.col[data-col="To do"] .card');
  await expect(card).toContainText('Add a streak counter to the header');
  await expect(page.locator('.toast').filter({ hasText: 'planned 1 task with' })).toBeVisible();
  // Once there is work, the request box folds away to one button and comes back on demand.
  await expect(page.getByLabel('Intent')).toHaveCount(0);
  await page.getByRole('button', { name: 'New request' }).click();
  await expect(page.getByLabel('Intent')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Intent')).toHaveCount(0);
  // Empty columns fold to rails; the one with the card is open.
  await expect(page.locator('.col.rail')).toHaveCount(4);

  // A planned task offers "Queue it" and no steering.
  await request.patch('/api/projects/orbit', { data: { autonomy: 'low-risk' } });
  await card.getByRole('link').click();
  await expect(page).toHaveURL(/#\/run\/ORB-1$/);
  await expect(page.getByRole('group', { name: 'Steer this run' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Queue it' }).click();

  // While it runs it can be steered; when it is done it cannot.
  await expect(page.getByRole('group', { name: 'Steer this run' })).toBeVisible();
  await expect(page.locator('.runhead .meta .chip').first()).toHaveText('Done', { timeout: 60_000 });
  await expect(page.locator('.node.pass')).toHaveCount(8);
  await expect(page.locator('.node .chip.ok')).toHaveCount(8);
  await expect(page.getByRole('group', { name: 'Steer this run' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Send feedback' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve and ship' })).toHaveCount(0);

  // Counts are pluralised, and a local repository has no pull request.
  const graph = page.locator('.graph');
  await expect(graph).toContainText('1 turn');
  await expect(graph).not.toContainText('1 turns');
  await expect(page.getByLabel('Task facts')).toContainText('None (local repository)');
});
