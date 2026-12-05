import type { Page } from '@playwright/test';
import { changed, choose, expect, expectInspectorTitle, fileText, mod, open, openSample, runFromPalette, test } from './helpers';

// The relationship matrix (PLAN.md §10): a tab of elements × elements with the relationships
// between them, its pickers, selection and the inspector (X1), editing (X2), and matrices saved
// in the model, listed in the sidebar by name (X3).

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
  const pop = page.locator('.matrix-pop');
  await pop.getByLabel('Application Service').uncheck();
  await pop.getByLabel('Application Component').check();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Columns/ })).toContainText('Application Component');
  const serving = await cell(page, 'CRM System', 'Web portal');
  await expect(serving.locator('[data-rel-glyph]')).toHaveAttribute('data-rel-glyph', 'ServingRelationship');

  // Only compositions: the serving cell goes.
  await page.getByRole('button', { name: /^Relationships/ }).click();
  await page.locator('.matrix-pop').getByLabel('Composition').check();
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
  await choose(page.locator('.matrix-pop').getByLabel('Rows folder'), /^\s*Application$/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Rows/ })).toContainText('Application Component in Application');
});

test('a matrix is saved in the model: named, listed, duplicated, renamed, deleted and back on opening', async ({ page }) => {
  await openSample(page);
  const original = await fileText(page);
  await newMatrix(page);

  // A new matrix is named right away in the sidebar's Matrices list.
  const name = page.getByRole('textbox', { name: /^Rename/ });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Application Component × Application Service');
  await name.fill('Application support');
  await name.press('Enter');
  await expect(page.locator('.tab.active')).toContainText('Application support');
  const list = page.getByRole('listbox', { name: 'Matrices' });
  await expect(list.getByRole('option')).toHaveText(['Application support']);
  // It is one property of the model: one line in the file.
  const made = changed(original, await fileText(page));
  expect(made.removed).toEqual([]);
  expect(made.added).toHaveLength(1);
  expect(made.added[0]).toMatch(/^\s*<property key="strata:matrix" value="\{&quot;id&quot;:&quot;[0-9a-f]{8}&quot;,&quot;name&quot;:&quot;Application support&quot;,/);

  // A change of settings changes that line; swapped, the cells read from column to row.
  await page.getByRole('button', { name: 'Swap rows and columns' }).click();
  const back = await cell(page, 'CIS', 'CRM System');
  await expect(back.locator('.reverse')).toBeVisible();
  const swapped = changed(original, await fileText(page));
  expect(swapped.added).toHaveLength(1);
  expect(swapped.added[0]).toContain('&quot;direction&quot;:&quot;reverse&quot;');

  // Duplicate, from the list's menu: a copy opens, named.
  await list.getByRole('option', { name: 'Application support' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(name).toHaveValue('Application support copy');
  await name.press('Enter');
  await expect(list.getByRole('option')).toHaveText(['Application support', 'Application support copy']);
  await expect(page.locator('.tab')).toHaveCount(2);

  // F2 renames; the tab follows.
  await list.getByRole('option', { name: 'Application support copy' }).click();
  await page.keyboard.press('F2');
  await page.keyboard.type('Services by component');
  await page.keyboard.press('Enter');
  await expect(page.locator('.tab.active')).toContainText('Services by component');

  // ⌫ deletes it and closes its tab; undo brings it back.
  await page.keyboard.press('Backspace');
  await expect(list.getByRole('option')).toHaveText(['Application support']);
  await expect(page.locator('.tab')).toHaveCount(1);
  await page.keyboard.press(`${mod}+z`);
  await expect(list.getByRole('option')).toHaveText(['Application support', 'Services by component']);

  // Saved, the file opens with both matrices listed, as they were.
  const saved = await fileText(page);
  await open(page);
  await page.evaluate((bytes) => window.__strata.openBytes!('Archisurance.archimate', bytes), [...Buffer.from(saved)]);
  await page.getByRole('tab', { name: 'Matrices' }).click();
  await expect(list.getByRole('option')).toHaveText(['Application support', 'Services by component']);
  await list.getByRole('option', { name: 'Services by component' }).click();
  await expect(page.locator('.tab.active')).toContainText('Services by component');
  await expect(page.locator('.matrix-count')).toHaveText('3 × 10 · 3 filled');
});

test('a cell with several relationships lists them in the inspector', async ({ page }) => {
  await openSample(page);
  await newMatrix(page);
  for (const axis of ['Rows', 'Columns']) {
    await page.getByRole('button', { name: new RegExp(`^${axis}`) }).click();
    const pop = page.locator('.matrix-pop');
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
  await newMatrix(page);
  await page.keyboard.press('Enter');
  const original = await fileText(page);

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
