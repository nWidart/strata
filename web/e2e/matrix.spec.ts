import type { Page } from '@playwright/test';
import { closeModel, expect, expectInspectorTitle, openSample, runFromPalette, test } from './helpers';

// The relationship matrix (PLAN.md §10, X1): a tab of elements × elements with the
// relationships between them, its pickers, selection and the inspector, kept per model.

const newMatrix = (page: Page) => runFromPalette(page, 'New relationship matrix');

const grid = (page: Page) => page.getByRole('grid');
const rowHead = (page: Page, name: string) => page.locator('.matrix-head.row', { has: page.locator('.matrix-head-name', { hasText: new RegExp(`^${name}$`) }) });
const colHead = (page: Page, name: string) => page.locator('.matrix-head.col', { has: page.locator('.matrix-head-name', { hasText: new RegExp(`^${name}$`) }) });

/** The cell where a row and a column cross, by their names. */
async function cell(page: Page, row: string, column: string) {
  const r = Number(await rowHead(page, row).evaluate((e) => Math.round(parseFloat((e as HTMLElement).style.top) / 28)));
  const c = Number(await colHead(page, column).evaluate((e) => Math.round((parseFloat((e as HTMLElement).style.left) - 240) / 28)));
  return page.locator(`.matrix-cell[data-row="${r}"][data-column="${c}"]`);
}

test('a matrix shows relationships between two sets of elements', async ({ page }) => {
  await openSample(page);
  await newMatrix(page);
  await expect(page.locator('.tab.active')).toContainText('Application Component × Application Service');
  await expect(grid(page)).toBeVisible();
  await expect(page.locator('.matrix-count')).toHaveText('10 × 3 · 3 filled');

  // CRM System realizes CIS; selecting the cell shows the relationship in the inspector.
  const realization = await cell(page, 'CRM System', 'CIS');
  await expect(realization.locator('[data-rel-glyph]')).toHaveAttribute('data-rel-glyph', 'RealizationRelationship');
  await realization.click();
  await expect(page.locator('.inspector .insp-kicker')).toContainText('Realization');
  await expect(page.locator('.inspector')).toContainText('CRM System');
  await expect(grid(page)).toHaveAttribute('aria-activedescendant', /.+/);

  // A header shows its element; ↵ goes to it in the model tree.
  await rowHead(page, 'Web portal').click();
  await expectInspectorTitle(page, 'Web portal');
  // Empty rows are dimmed, and hidden on request.
  await expect(rowHead(page, 'Web portal')).toHaveClass(/dim/);
  await page.getByLabel('Hide empty').check();
  await expect(page.locator('.matrix-head.row')).toHaveCount(3);
  await expect(page.locator('.matrix-head.col')).toHaveCount(3);
  await page.getByLabel('Hide empty').uncheck();

  // The keyboard walks the cells: from the row header of CRM System, → is its first cell.
  await rowHead(page, 'CRM System').click();
  await grid(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.inspector .insp-kicker')).toContainText('Realization');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(page.locator('.sidebar [role="tab"][aria-selected="true"]')).toHaveText('Model');
  await expect(page.locator('.sidebar .tree-row[aria-selected="true"]')).toContainText('CRM System');
});

test('pickers choose the axes, relationship types and direction', async ({ page }) => {
  await openSample(page);
  await newMatrix(page);

  // Columns: application components too, so components serving components show.
  await page.getByRole('button', { name: /^Columns/ }).click();
  const pop = page.locator('.matrix-pop:popover-open');
  await pop.getByLabel('Application Service').uncheck();
  await pop.getByLabel('Application Component').check();
  await page.keyboard.press('Escape');
  await expect(page.locator('.tab.active')).toContainText('Application Component × Application Component');
  const serving = await cell(page, 'CRM System', 'Web portal');
  await expect(serving.locator('[data-rel-glyph]')).toHaveAttribute('data-rel-glyph', 'ServingRelationship');

  // Only compositions: the serving cell goes.
  await page.getByRole('button', { name: /^Relationships/ }).click();
  await page.locator('.matrix-pop:popover-open').getByLabel('Composition').check();
  await page.keyboard.press('Escape');
  await expect(page.locator('.matrix-cell')).toHaveCount(2);
  await expect(page.locator('.matrix-cell [data-rel-glyph]').first()).toHaveAttribute('data-rel-glyph', 'CompositionRelationship');

  // Both directions mirror each composition; column to row shows them from the other side.
  await page.getByRole('button', { name: 'Both directions' }).click();
  await expect(page.locator('.matrix-cell')).toHaveCount(4);
  await page.getByRole('button', { name: 'Column to row' }).click();
  await expect(page.locator('.matrix-cell')).toHaveCount(2);
  await expect(page.locator('.matrix-cell .reverse')).toHaveCount(2);
  const reversed = await cell(page, 'Customer Data  Access', 'Home & Away Policy Administration');
  await expect(reversed).toBeVisible();

  // A folder narrows an axis: the Application folder still holds every component.
  await page.getByRole('button', { name: /^Rows/ }).click();
  await page.locator('.matrix-pop:popover-open').getByLabel('Rows folder').selectOption({ label: 'Application' });
  await page.keyboard.press('Escape');
  await expect(page.locator('.tab.active')).toContainText('Application Component in Application ×');
});

test('open matrices come back when the model opens again, and swap keeps the cells', async ({ page }) => {
  await openSample(page);
  await newMatrix(page);
  await page.getByRole('button', { name: 'Swap rows and columns' }).click();
  await expect(page.locator('.tab.active')).toContainText('Application Service × Application Component');
  // Swapped, the cells read from column to row: CIS is realized by CRM System.
  const back = await cell(page, 'CIS', 'CRM System');
  await expect(back.locator('.reverse')).toBeVisible();

  await closeModel(page);
  await openSample(page);
  await expect(page.locator('.tab')).toHaveCount(1);
  await expect(page.locator('.tab')).toContainText('Application Service × Application Component');
  await page.locator('.tab').click();
  await expect(grid(page)).toBeVisible();
  // Closing the tab forgets it.
  await page.locator('.tab .tab-close').click();
  await closeModel(page);
  await openSample(page);
  await expect(page.locator('.tab')).toHaveCount(0);
});

test('a cell with several relationships lists them in the inspector', async ({ page }) => {
  await openSample(page);
  await newMatrix(page);
  for (const axis of ['Rows', 'Columns']) {
    await page.getByRole('button', { name: new RegExp(`^${axis}`) }).click();
    const pop = page.locator('.matrix-pop:popover-open');
    await pop.getByRole('button', { name: 'All types' }).click();
    await pop.getByLabel('Business Function').check();
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: 'Both directions' }).click();
  // Contracting and Asset Management exchange flows: one each way.
  const both = await cell(page, 'Contracting', 'Asset Management');
  await expect(both.locator('.matrix-n')).toHaveText('2');
  await both.click();
  await expectInspectorTitle(page, '2 relationships');
  const links = page.locator('.inspector .insp-list .insp-link');
  await expect(links).toHaveCount(2);
  await links.first().click();
  await expect(page.locator('.inspector .insp-kicker')).toContainText('Flow');
});
