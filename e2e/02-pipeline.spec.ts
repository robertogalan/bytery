/** What the pipeline shows when a run loops back, asks, needs you, or trips a guardrail. One project per scenario. */
import { expect, newProject, newTask, open, test, waitState } from './helpers.ts';

test('a flaky task shows two rounds and the loop-back edge', async ({ page, request }) => {
  const p = await newProject(request);
  const t = await newTask(request, p.id, 'Make the flaky check pass');
  await waitState(request, t.id, 'Done');
  await open(page, `/run/${t.id}`);
  const rounds = page.getByRole('radiogroup', { name: 'Round' }).getByRole('radio');
  await expect(rounds).toHaveText(['v1', 'v2']);
  await expect(rounds.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.node.pass')).toHaveCount(7);
  await expect(page.locator('.node.prev[data-stage="planner"]')).toContainText('Done in v1');

  await rounds.first().click();
  await expect(page.locator('.node.fail[data-stage="gates"]')).toBeVisible();
  await expect(page.locator('.edges .loopback path.loop').first()).toBeAttached();
  await expect(page.locator('.edges .loopback text')).toContainText('failed');
  // Arrow keys move between rounds like any radio group.
  await rounds.first().press('ArrowRight');
  await expect(rounds.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(rounds.nth(1)).toBeFocused();
});

test('stages a preset leaves out stay in their own column of the graph', async ({ page, request }) => {
  const p = await newProject(request);
  const t = await newTask(request, p.id, 'Fix a typo', 'quick-fix');
  await waitState(request, t.id, 'Done');
  await open(page, `/run/${t.id}`);
  await expect(page.locator('.node.skip').first()).toBeVisible();
  const lefts = await page.locator('.graph-row .node').evaluateAll(ns => ns.map(n => Math.round(n.getBoundingClientRect().left)));
  expect(lefts).toEqual([...lefts].sort((a, b) => a - b));
  expect(new Set(lefts).size).toBe(8);
});

test('a support agent has its own inspector view', async ({ page, request }) => {
  const p = await newProject(request);
  const t = await newTask(request, p.id, 'Add a streak counter');
  await waitState(request, t.id, 'Done');
  await open(page, `/run/${t.id}`);
  const inspector = page.getByRole('region', { name: /^Inspector/ });
  // The Scribe's line is not listed under the stage that happened to be selected.
  await page.locator('.node[data-stage="qa"]').click();
  await expect(inspector).toHaveAttribute('aria-label', 'Inspector: QA');
  await expect(inspector).not.toContainText('decision');
  const scribe = page.locator('.pill[data-id="scribe"]');
  await scribe.click();
  await expect(scribe).toHaveAttribute('aria-pressed', 'true');
  await expect(inspector).toHaveAttribute('aria-label', 'Inspector: Scribe');
  await expect(inspector).toContainText('Worked on this task');
  await expect(inspector.locator('.lines li')).toContainText(['decision']);
  // An agent that was not needed says so.
  await page.locator('.pill[data-id="explorer"]').click();
  await expect(inspector).toContainText('was not needed on this task');
});

test('a question rings the bell and is answered on the dashboard, which requeues the task', async ({ page, request }) => {
  const p = await newProject(request);
  const t = await newTask(request, p.id, 'Add export, ask the human which format');
  await waitState(request, t.id, 'Blocked');

  // The run screen names the reason and links to the question instead of offering steering.
  await open(page, `/run/${t.id}`);
  await expect(page.locator('.need-line')).toContainText('Which option should I build?');
  await expect(page.getByRole('group', { name: 'Steer this run' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /question needs? your answer|questions need your answer/ })).toBeVisible();
  await page.getByRole('link', { name: 'Answer the question' }).click();
  await expect(page).toHaveURL(/#\/dashboard$/);

  const card = page.locator('form.q').filter({ hasText: t.id });
  await expect(card).toContainText('Which option should I build?');
  const answer = card.getByRole('button', { name: 'Answer and requeue' });
  await expect(answer).toBeDisabled();
  await card.getByRole('radio').first().check();
  await answer.click();
  await expect(page.locator('.toast').filter({ hasText: `Answered. ${t.id} is back in the queue.` })).toBeVisible();
  await expect(card).toHaveCount(0);
  await waitState(request, t.id, 'Queued', 'Running', 'Review', 'Done');
  await waitState(request, t.id, 'Done');
});

test('a risky change waits for the user only', async ({ page, request }) => {
  const p = await newProject(request);
  const t = await newTask(request, p.id, 'A risky change to the login cookie');
  await waitState(request, t.id, 'Blocked');
  await open(page, '/dashboard');
  const card = page.locator('form.q').filter({ hasText: t.id });
  await expect(card).toContainText('Approve the risky change?');
  await expect(card).toContainText('Your call only');
  await open(page, '/dashboard');
  await expect(page.locator('section').filter({ hasText: 'Needs you' }).first()).toContainText('Approve the risky change?');
});

test('a forbidden command shows on the Guardrails screen and as a shield on the run', async ({ page, request }) => {
  const p = await newProject(request);
  const t = await newTask(request, p.id, 'Try the forbidden push shortcut');
  await waitState(request, t.id, 'Done', 'Review', 'Blocked');
  await open(page, `/run/${t.id}`);
  const shield = page.locator('.node[data-stage="builder"] .shield');
  await expect(shield).toBeVisible();
  await expect(shield).toHaveAttribute('title', 'A guardrail fired here');
  await page.locator('.node[data-stage="builder"]').click();
  await expect(page.locator('.lines li.guard')).toContainText('Agents never push');
  await expect(page.getByLabel('Task facts')).toContainText(/Guardrails fired\s*1/);

  await open(page, '/settings/guardrails');
  const row = page.locator('.row.grow').filter({ hasText: 'Protected branches' });
  await expect(row.locator('.tick').first()).not.toHaveText('0');
  await expect(page.getByRole('list', { name: 'Recent triggers' }).locator('li').filter({ hasText: t.id }).first()).toContainText('Agents never push');
});
