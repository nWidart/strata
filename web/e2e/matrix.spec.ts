import type { Page } from '@playwright/test';
import { changed, closeModel, expect, expectInspectorTitle, fileText, mod, openSample, runFromPalette, test } from './helpers';

// The relationship matrix (PLAN.md §10, X1): a tab of elements × elements with the
// relationships between them, its pickers, selection and the inspector, kept per model.

const newMatrix = (page: Page) => runFromPalette(page, 'New relationship matrix');

const grid = (page: Page) => page.getByRole('grid');
const rowHead = (page: Page, name: string) => page.locator('.matrix-head.row', { has: page.locator('.matrix-head-name', { hasText: new RegExp(`^${name}$`) }) });
const colHead = (page: Page, name: string) => page.locator('.matrix-head.col', { has: page.locator('.matrix-head-name', { hasText: new RegExp(`^${name}$`) }) });

/** The row and column indexes where two elements cross, by their names. */
async function indexes(page: Page, row: string, column: string) {
  const r = await rowHead(page, row).evaluate((e) => Math.round(parseFloat((e as HTMLElement).style.top) / 28));
  const c = await colHead(page, column).evaluate((e) => Math.round((parseFloat((e as HTMLElement).style.left) - 240) / 28));
  return { r, c };
}

/** The cell where a row and a column cross, by their names. */
async function cell(page: Page, row: string, column: string) {
  const { r, c } = await indexes(page, row, column);
  return page.locator(`.matrix-cell[data-row="${r}"][data-column="${c}"]`);
}

/** Clicks where a row and a column cross, filled or not. */
async function clickCell(page: Page, row: string, column: string) {
  const { r, c } = await indexes(page, row, column);
  await page.locator('.matrix-cells').click({ position: { x: c * 28 + 14, y: r * 28 + 14 } });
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

test('an empty cell adds a relationship the rules allow, undo removes it, Delete deletes one', async ({ page }) => {
  await openSample(page);
  const original = await fileText(page);
  await newMatrix(page);

  // Financial Application and CIS are not related: a click offers what may go from one to the other.
  await clickCell(page, 'Financial Application', 'CIS');
  const pop = page.getByRole('dialog', { name: 'Choose a relationship' });
  await expect(pop).toContainText('Financial Application');
  await pop.getByRole('option', { name: /Realization/ }).click();
  const made = await cell(page, 'Financial Application', 'CIS');
  await expect(made.locator('[data-rel-glyph]')).toHaveAttribute('data-rel-glyph', 'RealizationRelationship');
  await expect(page.locator('.inspector .insp-kicker')).toContainText('Realization');
  // One line in the file: the relationship, in the Relations folder, on no view.
  const { removed, added } = changed(original, await fileText(page));
  expect(removed).toEqual([]);
  expect(added).toHaveLength(1);
  expect(added[0]).toMatch(/^\s*<element xsi:type="archimate:RealizationRelationship" id="[^"]+" source="1399" target="1407"\/>$/);

  await page.keyboard.press(`${mod}+z`);
  await expect(made).toHaveCount(0);
  expect(await fileText(page)).toBe(original);

  // From the keyboard: ↵ on an empty cell opens the list, Esc closes it.
  await clickCell(page, 'Bank System', 'CIS');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await expect(pop).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);

  // Delete on a filled cell deletes its relationship from the model, after asking.
  await clickCell(page, 'CRM System', 'CIS');
  await expect(pop).toHaveCount(0);
  await page.keyboard.press('Delete');
  const ask = page.getByRole('alertdialog', { name: /from the model\?/ });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Delete' }).click();
  await expect(await cell(page, 'CRM System', 'CIS')).toHaveCount(0);
  expect(await fileText(page)).not.toContain('id="1422"');
});
