import type { Page } from '@playwright/test';
import { expect, mod, openFixture, openSample, test } from './helpers';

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
  await page.locator('dialog.confirm').getByRole('button', { name: 'Delete' }).click();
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
