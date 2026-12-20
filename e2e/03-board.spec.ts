/** Moving cards: by mouse, by keyboard and from the card's menu. Plus snooze. */
import { expect, getTask, newProject, newTask, open, test } from './helpers.ts';

test('a card moves between columns by drag, by keyboard and from its menu', async ({ page, request }) => {
  // "Ask at each stage" keeps the task in Planned, so nothing starts it under the test.
  const p = await newProject(request, undefined, { autonomy: 'each-stage' });
  const t = await newTask(request, p.id, 'Tidy the settings page');
  await open(page, `/p/${p.id}`);
  const col = (name: string) => page.locator(`.col[data-col="${name}"]`);
  const card = page.locator(`.card[data-id="${t.id}"]`);
  // The three "not started" states share the To do lane; the card says which one it is in.
  await expect(col('To do').locator(card)).toBeVisible();
  await expect(card).toContainText('Planned');
  await expect(page.locator('.col')).toHaveCount(5);
  expect(await page.locator('.board').evaluate(b => b.scrollWidth - b.clientWidth)).toBe(0);

  // Drag onto the folded Review rail.
  await card.dragTo(col('Review'));
  await expect(col('Review').locator(card)).toBeVisible();
  await expect(page.locator('.toast').filter({ hasText: `${t.id} moved to Review` })).toBeVisible();
  await expect.poll(async () => (await getTask(request, t.id)).state).toBe('Review');

  // Keyboard: ] moves the focused card one lane right, and the focus stays on it.
  await card.getByRole('link').focus();
  await page.keyboard.press(']');
  await expect(col('Blocked').locator(card)).toBeVisible();
  await expect(card.getByRole('link')).toBeFocused();
  await page.keyboard.press('[');
  await expect(col('Review').locator(card)).toBeVisible();
  await expect(card.getByRole('link')).toBeFocused();

  // The menu names the exact state. Arrow keys move through it, Enter picks, Esc closes and hands the focus back.
  const menuButton = card.getByRole('button', { name: `Move ${t.id} to another column` });
  await menuButton.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: `Move ${t.id} to another column` });
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await expect(menu.getByRole('menuitem')).toHaveText(['Move to Inbox', 'Move to Planned', 'Move to Queued', 'Move to Blocked', 'Move to Done']);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(menuButton).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem').nth(1)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(col('To do').locator(card)).toBeVisible();
  await expect(card).toContainText('Idea');
  await expect.poll(async () => (await getTask(request, t.id)).state).toBe('Inbox');

  // An empty column opens and folds from its header.
  const review = col('Review').getByRole('button');
  await expect(review).toHaveAttribute('aria-expanded', 'false');
  await review.click();
  await expect(col('Review')).toContainText('Nothing here. Drop a card to move it.');
  await col('Review').getByRole('button').click();
  await expect(col('Review')).toHaveClass(/rail/);
});

test('snooze sends a timestamp and shows it in plain words', async ({ page, request }) => {
  const p = await newProject(request, undefined, { autonomy: 'before-ship' });
  const t = await newTask(request, p.id, 'Add a streak counter');
  await expect.poll(async () => (await getTask(request, t.id)).state, { timeout: 60_000 }).toMatch(/Review|Blocked/);
  await open(page, '/dashboard');
  const patch = page.waitForRequest(r => r.method() === 'PATCH' && r.url().endsWith(`/api/tasks/${t.id}`));
  await page.getByRole('button', { name: `Snooze ${t.id}` }).click();
  const body = (await patch).postDataJSON() as { snoozed: string };
  expect(body.snoozed).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  const until = new Date(body.snoozed), tomorrow = new Date(Date.now() + 86_400_000);
  expect([until.getDate(), until.getHours(), until.getMinutes()]).toEqual([tomorrow.getDate(), 9, 0]);

  const snoozed = page.locator('section').filter({ has: page.getByRole('heading', { name: /^Snoozed/ }) });
  await expect(snoozed.locator('.row').filter({ hasText: t.id })).toContainText('until tomorrow 09:00');
  await open(page, `/p/${p.id}`);
  await expect(page.locator(`.card[data-id="${t.id}"]`)).toContainText('Snoozed until tomorrow 09:00');
  await open(page, '/dashboard');
  await page.getByRole('button', { name: `Wake ${t.id}` }).click();
  await expect.poll(async () => (await getTask(request, t.id)).snoozed).toBeNull();
});
