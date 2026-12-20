/** The static demo build: a recording replayed in the browser with no server behind it. */
import { DEMO, expect, test } from './helpers.ts';

test('the demo replays LED-14 until it reaches Review', async ({ page }) => {
  // speed=12 fast-forwards the recording.
  await page.goto(`${DEMO}/?speed=12#/run/LED-14`);
  await expect(page.getByRole('note')).toContainText('This is a recording');
  const state = page.locator('.runhead .meta .chip').first();
  await expect(state).toHaveText('Running');
  await expect(page.locator('.node.running')).toHaveCount(1);
  await expect(state).toHaveText('Review', { timeout: 30_000 });
  await expect(page.getByRole('radiogroup', { name: 'Round' }).getByRole('radio')).toHaveText(['v1', 'v2']);
  await expect(page.getByRole('button', { name: 'Approve and ship' })).toBeVisible();
  // The deploy forms are answered from the recording, not a server.
  await page.goto(`${DEMO}/#/settings/p/ledger/general`);
  await expect(page.getByRole('group', { name: 'Deploy provider' }).getByRole('button')).toHaveCount(10);
});
