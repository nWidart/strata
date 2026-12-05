import type { Page } from '@playwright/test';
import { expect, mod, openFixture, openSample, test, toastWith } from './helpers';

// The problems panel (M4): every problem planted in fixtures/problems.archimate is listed with
// its severity and line, a click jumps to it, fixes clear problems and undo brings them back, and
// a valid model says how many relationships were checked.

const report = (page: Page) => page.evaluate(() => window.__strata.model!()!.problems());

test('every planted problem is listed, errors first, and a click jumps to it', async ({ page }) => {
  await openFixture(page, 'problems');
  const r = await report(page);
  expect([r.errors, r.warnings, r.infos]).toEqual([13, 0, 1]);
  await expect(page.locator('.problems-btn')).toHaveText('13 problems');
  await expect(page.locator('.problems-btn')).toHaveClass(/errors/);
  await page.locator('.problems-btn').click();
  const panel = page.getByRole('region', { name: 'Problems' });
  await expect(panel.locator('.problems-head')).toContainText('13 errors · 1 note');
  await expect(panel.locator('.problems-head')).toContainText('8 relationships checked against ArchiMate 3.2');
  const rows = panel.locator('.problem');
  await expect(rows).toHaveCount(14);
  await expect(rows.locator('.problem-msg')).toHaveText(r.problems.map((p) => p.message));
  await expect(panel.locator('.problem.error')).toHaveCount(13);
  await expect(panel.locator('.problem.info')).toHaveCount(1);
  for (const kind of ['invalidRelationship', 'danglingReference', 'duplicateId', 'missingEnd', 'connectionEnds', 'targetConnections', 'wrongFolder', 'emptyView']) {
    await expect(panel.locator(`.problem[data-kind="${kind}"]`).first()).toBeVisible();
  }
  // A connection: its view opens with it selected.
  await panel.locator('.problem[data-kind="connectionEnds"]').click();
  await expect(page.locator('.tab.active')).toContainText('Claims');
  await expect(page.locator('.react-flow__edge[data-id="c-reversed"]')).toHaveClass(/selected/);
  // A relationship no view shows: the model tree.
  await panel.locator('.problem', { hasText: 'Assignment from “Claim” to “Customer”' }).click();
  await expect(page.locator('.tree-row.selected')).toHaveAttribute('data-id', 'r-bad-assign');
  // An empty view: it opens.
  await panel.locator('.problem[data-kind="emptyView"]').click();
  await expect(page.locator('.tab.active')).toContainText('Empty');
  await expect(page.locator('.empty-canvas')).toBeVisible();
});

test('deleting an invalid relationship clears its problem; undo brings it back', async ({ page }) => {
  await openFixture(page, 'problems');
  await page.locator('.problems-btn').click();
  const panel = page.getByRole('region', { name: 'Problems' });
  await panel.locator('.problem', { hasText: 'Assignment from “Claim” to “Customer”' }).click();
  await expect(page.locator('.tree-row.selected')).toHaveAttribute('data-id', 'r-bad-assign');
  await page.locator('.tree-row.selected').click();
  await page.keyboard.press('Backspace');
  await page.locator('.modal.confirm').getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.problems-btn')).toHaveText('12 problems');
  await expect(panel.locator('.problem', { hasText: 'Assignment from “Claim” to “Customer”' })).toHaveCount(0);
  await page.keyboard.press(`${mod}+z`);
  await expect(page.locator('.problems-btn')).toHaveText('13 problems');
});

test('a valid model has no problems and says what was checked', async ({ page }) => {
  await openSample(page);
  await expect(page.locator('.problems-btn')).toHaveText('No problems');
  await page.locator('.problems-btn').click();
  await expect(page.locator('.problems-none')).toHaveText('No problems. 176 relationships checked against ArchiMate 3.2.');
});

test('opening the panel lays the diagram out again: nothing it showed goes under the dock', async ({ page }) => {
  await openSample(page);
  await page.locator('.tree-row[data-kind="view"]', { hasText: 'Layered View' }).first().click();
  await page.keyboard.press(`${mod}+0`);
  await page.waitForTimeout(400);
  const lowest = () => page.locator('.canvas-surface .react-flow__node:not(.react-flow__node-anchor)').evaluateAll((els) => Math.max(...els.map((e) => e.getBoundingClientRect().bottom)));
  const chromeTop = () => page.locator('.canvas-chrome .canvas-dock, .canvas-chrome .viewport-pill').evaluateAll((els) => Math.min(...els.map((e) => e.getBoundingClientRect().top)));
  expect(await lowest()).toBeLessThanOrEqual(await chromeTop());
  await page.locator('.problems-btn').click();
  await expect(page.getByRole('region', { name: 'Problems' })).toBeVisible();
  await page.waitForTimeout(400);
  expect(await lowest()).toBeLessThanOrEqual(await chromeTop());
});

test('a toast follows the theme: dark on the dark theme', async ({ page }) => {
  await openSample(page);
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  // A refused open keeps the model and says why in a toast.
  await page.evaluate(() => window.__strata.openBytes!('broken.archimate', [...new TextEncoder().encode('<not a model')]));
  const toast = page.locator('.app-toast');
  await expect(toast).toContainText('Could not open broken.archimate');
  const lightness = await toast.evaluate((el) => {
    const [r, g, b] = getComputedStyle(el).backgroundColor.match(/\d+/g)!.map(Number);
    return (Math.max(r, g, b) + Math.min(r, g, b)) / 510;
  });
  expect(lightness).toBeLessThan(0.3);
});

test('toasts stack, newest at the bottom, and the same message again shows once', async ({ page }) => {
  await openSample(page);
  const refuse = (name: string) => page.evaluate((n) => window.__strata.openBytes!(n, [...new TextEncoder().encode('<not a model')]), name);
  await refuse('one.archimate');
  await refuse('two.archimate');
  await refuse('two.archimate');
  // Announced from a live region.
  const toasts = page.getByRole('region', { name: 'Notifications' }).locator('.app-toast');
  await expect(toasts).toHaveCount(2);
  const one = await toastWith(page, 'one.archimate').boundingBox();
  const two = await toastWith(page, 'two.archimate').boundingBox();
  expect(two!.y).toBeGreaterThan(one!.y);
});

test('the problems panel resizes from its top edge, remembers its height and hides on double-click', async ({ page }) => {
  await openFixture(page, 'problems');
  await page.locator('.problems-btn').click();
  const panel = page.locator('.bottom-panel');
  const splitter = page.getByRole('separator', { name: 'Resize the problems' });
  await expect(panel).toHaveCSS('height', '220px');
  const box = (await splitter.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 80, { steps: 4 });
  await page.mouse.up();
  await expect(panel).toHaveCSS('height', '300px');
  await expect(splitter).toHaveAttribute('aria-valuenow', '300');

  await openFixture(page, 'problems');
  await page.locator('.problems-btn').click();
  await expect(panel).toHaveCSS('height', '300px');

  await splitter.dblclick();
  await expect(page.locator('.problems')).toHaveCount(0);
  await expect(page.locator('.problems-btn')).toHaveAttribute('aria-pressed', 'false');
});
