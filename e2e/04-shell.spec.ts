/** The shell around the screens: levels, palette, theme, saved edits, the route transition, errors and the phone layout. */
import { SCREENS, projectTabs, expect, newProject, newTask, open, test, waitState } from './helpers.ts';
import type { APIRequestContext } from '@playwright/test';

/** One finished run and one waiting in Review, shared by the tests below. */
let done = '', review = '', project = '';
async function seed(request: APIRequestContext) {
  if (done) return;
  const a = await newProject(request), b = await newProject(request, undefined, { autonomy: 'before-ship' });
  const [t, r] = [await newTask(request, a.id, 'Add a streak counter'), await newTask(request, b.id, 'Add a weekly summary')];
  await waitState(request, t.id, 'Done');
  await waitState(request, r.id, 'Review');
  done = t.id; review = r.id; project = a.id;
}
test.beforeEach(async ({ request }) => seed(request));

test('the level control changes the transcript, and only shows where it applies', async ({ page }) => {
  await open(page, `/run/${done}`);
  const levels = page.getByRole('radiogroup', { name: 'How much agents show' });
  await page.locator('.node[data-stage="builder"]').click();
  const lines = page.locator('.lines li');
  await levels.getByRole('radio', { name: 'Headlines' }).click();
  const headlines = await lines.count();
  await expect(page.getByText(/more lines? hidden at this level/)).toBeVisible();
  await page.keyboard.press('3');
  await expect(levels.getByRole('radio', { name: 'Full' })).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => lines.count()).toBeGreaterThan(headlines);
  await expect(page.getByRole('tab').first()).toHaveText('Full');
  await page.keyboard.press('1');
  await expect.poll(() => lines.count()).toBe(headlines);

  await open(page, '/activity');
  await expect(levels).toBeVisible();
  for (const route of ['/dashboard', '/settings/crew', '/settings/guardrails', `/p/${project}`]) {
    await open(page, route);
    await expect(levels).toHaveCount(0);
  }
});

test('a task in Review offers approve and feedback, and approving ships it', async ({ page, request }) => {
  await open(page, `/run/${review}`);
  await expect(page.locator('.runhead .meta .chip').first()).toHaveText('Review');
  await expect(page.getByRole('group', { name: 'Steer this run' })).toHaveCount(0);
  // The feedback form opens, and closing it puts the focus back on its button.
  const feedback = page.getByRole('button', { name: 'Send feedback' });
  await feedback.click();
  await expect(page.getByLabel(/What should change/)).toBeFocused();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(feedback).toBeFocused();
  await page.getByRole('button', { name: 'Approve and ship' }).click();
  await waitState(request, review, 'Done');
  await expect(page.locator('.runhead .meta .chip').first()).toHaveText('Done');
  await expect(page.getByRole('button', { name: 'Approve and ship' })).toHaveCount(0);
  await expect(feedback).toBeVisible();
});

test('the palette goes to a screen, keeps the focus inside and hands it back', async ({ page }) => {
  await open(page, '/dashboard');
  const search = page.getByRole('button', { name: /^Search/ }).first();
  await search.click();
  const input = page.getByRole('combobox', { name: 'Command' });
  await expect(input).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0);
  await expect(search).toBeFocused();

  await page.keyboard.press('Control+k');
  await input.fill('guard');
  await expect(page.getByRole('option').first()).toHaveText(/Guardrails/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/settings\/guardrails$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Guardrails');
  await page.keyboard.press('Control+k');
  await input.fill(done);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`#/run/${done}$`));
});

test('the chat keeps Tab inside it and Esc hands the focus back', async ({ page }) => {
  await open(page, '/dashboard');
  const toggle = page.getByRole('button', { name: 'Chat with the chief of staff' });
  await toggle.click();
  const chat = page.getByRole('complementary', { name: /^Chat with/ });
  await expect(chat.getByRole('textbox')).toBeFocused();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('.chat'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(chat).toHaveCount(0);
  await expect(toggle).toBeFocused();
});

test('the theme survives a reload', async ({ page }) => {
  await open(page, '/dashboard');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('button', { name: 'Switch to dark theme' })).toBeVisible();
});

test('the menu folds to icons and remembers it', async ({ page }) => {
  await open(page, '/dashboard');
  const menu = page.getByRole('navigation', { name: 'Main' });
  // Two links, the projects and the way to a new one. Nothing else.
  await expect(menu.getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Settings' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Activity' })).toHaveCount(0);
  await expect(menu.getByText('Claude subscription')).toHaveCount(0);
  await page.getByRole('button', { name: 'Collapse the menu' }).click();
  expect((await menu.boundingBox())!.width).toBeLessThan(70);
  await expect(menu.getByText('New project')).toBeHidden();
  await expect(menu.getByRole('link', { name: 'New project' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Expand the menu' })).toBeVisible();
  await page.getByRole('button', { name: 'Expand the menu' }).click();
  await expect(menu.getByText('New project')).toBeVisible();
});

test('a crew soul edit survives a reload', async ({ page }) => {
  const mark = `Keep it short. ${Date.now()}`;
  await open(page, '/settings/crew');
  await page.getByRole('group', { name: 'Agents' }).getByRole('button', { name: /Mac/ }).click();
  const soul = page.getByLabel('soul.md');
  await soul.fill(`${await soul.inputValue()}\n${mark}`);
  await page.getByRole('button', { name: 'Save Builder' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Builder saved' })).toBeVisible();
  await page.reload();
  await page.getByRole('group', { name: 'Agents' }).getByRole('button', { name: /Mac/ }).click();
  await expect(page.getByLabel('soul.md')).toHaveValue(new RegExp(mark));
});

test('a guardrail switch survives a reload', async ({ page }) => {
  await open(page, '/settings/guardrails');
  const sw = page.getByRole('switch', { name: 'Diff patterns' });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.toast').filter({ hasText: 'Diff patterns turned off' })).toBeVisible();
  await page.reload();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.press('Space');
  await expect(sw).toHaveAttribute('aria-checked', 'true');
});

test('deploy forms come from the server, and the autopilot switches work', async ({ page }) => {
  await open(page, `/settings/p/${project}/general`);
  const picker = page.getByRole('group', { name: 'Deploy provider' });
  await expect(picker.getByRole('button', { name: /Netlify/ })).toBeDisabled();
  await expect(picker.getByRole('button', { name: /Netlify/ })).toContainText('Planned');
  await expect(picker.getByRole('button', { name: /AWS/ })).toContainText('Not yet tested against a live account');
  await picker.getByRole('button', { name: /Linux server/ }).click();
  // The field names are the server's. A project holds the plain ones only: the key is not asked for here.
  await expect(page.locator('#pf-deployCommand')).toBeVisible();
  await expect(page.locator('#pf-privateKey')).toHaveCount(0);
  await page.getByLabel('Host').fill('local');
  const patch = page.waitForRequest(r => r.method() === 'PATCH' && r.url().includes('/api/projects/'));
  await page.locator('.prov-detail').getByRole('button', { name: 'Save', exact: true }).click();
  expect((await patch).postDataJSON().deploy.config).toEqual({ host: 'local' });

  // The connection is stored once, for every project.
  await open(page, '/settings/deploy');
  await picker.getByRole('button', { name: /Linux server/ }).click();
  const put = page.waitForRequest(r => r.method() === 'PUT' && r.url().endsWith('/api/secrets'));
  await page.locator('textarea#sf-privateKey').fill('not a real key');
  await page.getByRole('button', { name: /^Save and connect/ }).click();
  expect((await put).postDataJSON()).toEqual({ provider: 'ssh', values: { privateKey: 'not a real key' } });
  await expect(page.locator('.prov-head')).toContainText('Connected');

  // One project can leave out an optional stage; the required ones cannot be switched.
  await open(page, `/settings/p/${project}/rules`);
  await expect(page.getByRole('switch', { name: /^Builder on / })).toBeDisabled();
  const qa = page.getByRole('switch', { name: /^QA on / });
  await qa.click();
  await expect(qa).toHaveAttribute('aria-checked', 'false');
  await qa.click();
  await expect(qa).toHaveAttribute('aria-checked', 'true');

  await open(page, `/settings/p/${project}/automations`);
  const pilot = page.getByRole('switch', { name: 'Resolve merge conflicts' });
  const was = await pilot.getAttribute('aria-checked');
  await pilot.click();
  await expect(pilot).toHaveAttribute('aria-checked', was === 'true' ? 'false' : 'true');
  await page.reload();
  await expect(pilot).toHaveAttribute('aria-checked', was === 'true' ? 'false' : 'true');
});

test('the route transition runs and never leaves the view hidden', async ({ page }) => {
  await open(page, '/dashboard');
  // One navigation: the view cross-fades for about 180 ms through a view transition.
  const ran = await page.evaluate(async () => {
    location.hash = '#/activity';
    // Sampled every frame: on a slow machine the transition starts later than any fixed wait.
    const seen = new Set<string>(), end = Date.now() + 1500;
    while (Date.now() < end && !seen.size) {
      await new Promise(r => requestAnimationFrame(r));
      for (const a of document.getAnimations()) if ((a.effect as KeyframeEffect | null)?.pseudoElement?.includes('view-transition')) seen.add(`${(a as CSSAnimation).animationName}:${a.effect?.getComputedTiming().duration}`);
    }
    await new Promise(r => requestAnimationFrame(r));
    for (const a of document.getAnimations()) if ((a.effect as KeyframeEffect | null)?.pseudoElement?.includes('view-transition')) seen.add(`${(a as CSSAnimation).animationName}:${a.effect?.getComputedTiming().duration}`);
    return [...seen];
  });
  expect(ran).toEqual(expect.arrayContaining(['vt-in:180']));

  // Ten navigations in half a second: it ends on the last one, fully visible, with nothing still animating.
  await page.evaluate(async () => {
    for (const h of ['activity', 'settings/crew', 'settings/guardrails', 'settings/evals', 'stats', 'dashboard', 'new', 'activity', 'settings/evals', 'settings/guardrails']) {
      location.hash = `#/${h}`;
      await new Promise(r => setTimeout(r, 50));
    }
  });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Guardrails');
  await expect.poll(() => page.evaluate(() => {
    const v = document.querySelector('.view')!, c = getComputedStyle(v), r = v.getBoundingClientRect();
    return { opacity: c.opacity, filter: c.filter, pending: document.getAnimations().filter(a => (a.effect as KeyframeEffect | null)?.pseudoElement?.includes('view-transition')).length, shown: r.width > 0 && r.height > 0 };
  })).toEqual({ opacity: '1', filter: 'none', pending: 0, shown: true });
  // Input is never blocked: a link clicked in the middle of a transition still works.
  await page.evaluate(() => { location.hash = '#/stats'; });
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Deploy');
});

test('reduced motion removes movement and blur', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, `/run/${done}`);
  // Sample across a route change and a tab change: nothing that runs may move or blur anything.
  const moving = await page.evaluate(async () => {
    const seen = new Set<string>();
    const sample = () => {
      for (const a of document.getAnimations()) {
        const frames = (a.effect as KeyframeEffect).getKeyframes();
        if (frames.some(k => ['transform', 'filter', 'offsetDistance', 'translate', 'scale'].some(p => p in k && k[p] !== 'none'))) seen.add((a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? 'script');
      }
    };
    for (const h of ['#/new', '#/activity', '#/settings/guardrails', '#/dashboard']) {
      location.hash = h;
      for (let i = 0; i < 6; i++) { await new Promise(r => setTimeout(r, 30)); sample(); }
    }
    return [...seen];
  });
  expect(moving).toEqual([]);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboard');
  expect(await page.locator('.view').evaluate(v => getComputedStyle(v).filter)).toBe('none');
});

test('no screen logs an error', async ({ page, errors }) => {
  for (const route of [...SCREENS, `/p/${project}`, ...projectTabs(project), `/run/${done}`, `/run/${review}`]) {
    await open(page, route);
    await expect(page.locator('.view')).not.toContainText(/undefined|NaN/);
    expect(errors, `errors on ${route}`).toEqual([]);
  }
  // A missing task or project is a screen too, not a crash.
  await open(page, '/run/NOPE-1');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Task not found');
  await open(page, '/p/nope');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not found');
  // The detail request for a missing task answers 404, which the browser logs. That one is expected.
  errors.length = 0;
});

test('a phone has no sideways overflow on any screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of [...SCREENS, `/p/${project}`, ...projectTabs(project), `/run/${done}`]) {
    await open(page, route);
    const over = await page.evaluate(() => ({ page: document.documentElement.scrollWidth - innerWidth, view: document.querySelector('.view')!.scrollWidth - document.querySelector('.view')!.clientWidth }));
    expect(over, `sideways overflow on ${route}`).toEqual({ page: 0, view: 0 });
  }
  // The menu is a drawer: closed it is out of the tab order, open it takes the focus.
  await open(page, '/dashboard');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
  await page.getByRole('button', { name: 'Open menu' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Deploy');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
});
