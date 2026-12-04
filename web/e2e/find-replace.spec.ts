import type { Page } from '@playwright/test';
import { changed, expect, fileText, fixture, mod, openFixture, openView, test } from './helpers';

// Find and replace (⌘F), ported from Archi's Find/Replace dialog: names in the open view (its
// objects; connections with Relations) or in the model tree; ↵ finds the next and selects it;
// Replace renames the current hit and moves on; Replace all is one undo step.

const CASES = new TextDecoder().decode(new Uint8Array(fixture('viewer-cases')));

const panel = (page: Page) => page.getByRole('dialog', { name: 'Find and replace' });
const selection = (page: Page) => page.evaluate(() => window.__strata.state!()!.selection);

async function openFind(page: Page) {
  await page.locator('.canvas-surface').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press(`${mod}+f`);
  await expect(panel(page)).toBeVisible();
}

test('find in a view selects each match on the canvas in turn', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await openFind(page);
  const find = panel(page).getByRole('textbox', { name: 'Find' });
  await expect(find).toBeFocused();
  await find.fill('claim');
  // d-object, d-group, d-process, d-event, d-service, d-app, d-function, d-process2.
  await expect(panel(page).getByRole('option')).toHaveCount(8);
  await expect(panel(page).getByRole('option').first().locator('mark')).toHaveText('Claim');
  await page.keyboard.press('Enter');
  await expect(panel(page)).toContainText('1 of 8');
  expect(await selection(page)).toEqual(['d-object']);
  await page.keyboard.press('Enter');
  expect(await selection(page)).toEqual(['d-group']);
  await page.keyboard.press('Shift+Enter');
  expect(await selection(page)).toEqual(['d-object']);
  // Whole word leaves out "Claims …".
  await panel(page).getByRole('button', { name: 'Whole word' }).click();
  await expect(panel(page).getByRole('option')).toHaveCount(5);
  await panel(page).getByRole('button', { name: 'Select all' }).click();
  expect((await selection(page)).sort()).toEqual(['d-event', 'd-object', 'd-process', 'd-process2', 'd-service']);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
});

test('replace all renames the matches in one undo step', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await openFind(page);
  await panel(page).getByRole('textbox', { name: 'Find' }).fill('claim');
  await panel(page).getByRole('button', { name: 'Whole word' }).click();
  await panel(page).getByRole('textbox', { name: 'Replace with' }).fill('Case');
  await panel(page).getByRole('button', { name: 'Replace all' }).click();
  const after = await fileText(page);
  const { removed, added } = changed(CASES, after);
  expect(removed.filter((l) => l.includes('name=')).length).toBe(4);
  expect(added.join('\n')).toContain('name="Handle Case"');
  // Nothing matches now.
  await expect(panel(page)).toContainText('No match');
  await page.locator('.canvas-surface').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('replace renames the current match and moves to the next; the model scope shows the tree', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await openFind(page);
  await panel(page).getByRole('radio', { name: 'Model' }).click();
  await panel(page).getByRole('textbox', { name: 'Find' }).fill('claim');
  // process, event, service, object, function, app; with Relations, the flow too.
  await expect(panel(page).getByRole('option')).toHaveCount(6);
  await panel(page).getByRole('checkbox', { name: 'Relations' }).check();
  await expect(panel(page).getByRole('option')).toHaveCount(7);
  await panel(page).getByRole('textbox', { name: 'Find' }).press('Enter');
  await expect(page.locator('.sidebar .tree [aria-selected="true"]')).toContainText('Handle claim');

  await panel(page).getByRole('textbox', { name: 'Replace with' }).fill('case');
  await panel(page).getByRole('button', { name: 'Replace', exact: true }).click();
  expect(changed(CASES, await fileText(page))).toEqual({
    removed: ['    <element xsi:type="archimate:BusinessProcess" name="Handle claim" id="process">'],
    added: ['    <element xsi:type="archimate:BusinessProcess" name="Handle case" id="process">'],
  });
  // The next match is now current: Claim received.
  await expect(panel(page).getByRole('option', { selected: true })).toContainText('Claim received');
  await expect(page.locator('.sidebar .tree [aria-selected="true"]')).toContainText('Claim received');
});
