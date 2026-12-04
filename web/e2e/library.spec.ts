import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, fileText, fixture, mod, node, open, openView, test } from './helpers';

// The library (PLAN.md §9, L1): in the browser it lives in IndexedDB, and each test starts with
// an empty one (a fresh browser context).

const archisurance = () => readFileSync(new URL('../../fixtures/archi/Archisurance.archimate', import.meta.url));

/** Imports files through Import…, as if picked in the file dialog. */
async function importFiles(page: Page, files: { name: string; buffer: Buffer }[]) {
  await page.getByLabel('Import files').setInputFiles(files.map((f) => ({ ...f, mimeType: 'application/xml' })));
}

const card = (page: Page, name: string) => page.locator('.card', { has: page.locator('.card-name', { hasText: new RegExp(`^${name}$`) }) });

/** Back to the library from an open model. */
const closeModel = (page: Page) => page.evaluate(() => window.__strata.hostEvent!('command', 'close-model'));

test('an empty library offers to import models and the sample', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(page.locator('.lib-empty h2')).toHaveText('Your library is empty');
  await expect(page.locator('.lib-location')).toHaveText('Saved in this browser');
  await expect(page.getByRole('button', { name: 'Open the Archisurance sample' })).toBeVisible();
  // The browser keeps no recent files.
  await expect(page.locator('.recent-list')).toHaveCount(0);
  await page.getByRole('button', { name: 'Notation' }).click();
  await expect(page.locator('#elements [data-type]')).toHaveCount(61);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
});

test('importing models shows them as cards with their counts and cover view', async ({ page }) => {
  await open(page);
  await importFiles(page, [
    { name: 'Archisurance.archimate', buffer: archisurance() },
    { name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) },
    { name: 'notes.txt', buffer: Buffer.from('not a model') },
  ]);
  await expect(page.locator('.app-toast')).toHaveText('Imported 2 models. Skipped 1 file that is not .archimate or .architemplate.');
  await expect(page.locator('.lib-sub')).toHaveText('2 models');
  const a = card(page, 'Archisurance');
  await expect(a.locator('.card-meta').first()).toContainText('17 views · 120 elements');
  // The cover is the first view of the Views folder that draws something, in layer tints.
  await expect(a.locator('.th-box[data-k="business"]').first()).toBeVisible();
  expect(await a.locator('.th-line').count()).toBeGreaterThan(5);

  // Selecting shows the details: purpose, layers and views, each opening the model there.
  await a.locator('.card-open').click();
  const panel = page.locator('.lib-panel');
  await expect(panel.locator('.panel-name')).toHaveText('Archisurance');
  await expect(panel.locator('.panel-facts')).toContainText('120 elements, 176 relationships');
  await expect(panel.locator('.panel-facts')).toContainText('Plain XML');
  await expect(panel.locator('.layer-legend li')).toHaveCount(4);
  await expect(panel.locator('.panel-views button')).toHaveCount(17);
  await panel.getByRole('button', { name: 'Business Process View' }).click();
  await expect(page.locator('.tab.active')).toContainText('Business Process View');
});

test('a single import opens; saving writes the model back into the library', async ({ page }) => {
  await open(page);
  await importFiles(page, [{ name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) }]);
  await expect(page.locator('.ws-toolbar')).toBeVisible();
  await openView(page, 'Cases');
  await node(page, 'd-actor').click();
  await page.keyboard.press('Enter');
  await page.locator('.canvas-rename').fill('Client');
  await page.locator('.canvas-rename').press('Enter');
  const edited = await fileText(page);
  // No download: the library keeps it.
  let downloaded = false;
  page.on('download', () => { downloaded = true; });
  await page.keyboard.press(`${mod}+s`);
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  expect(downloaded).toBe(false);
  await closeModel(page);
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  // The card's model was saved; opening it again shows the edit.
  await card(page, 'Cases').locator('.card-open').dblclick();
  await openView(page, 'Cases');
  await expect(node(page, 'd-actor')).toContainText('Client');
  expect(await fileText(page)).toBe(edited);
});

test('folders, moving, stars, search, the list and renaming', async ({ page }) => {
  await open(page);
  await importFiles(page, [
    { name: 'Archisurance.archimate', buffer: archisurance() },
    { name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) },
  ]);
  await expect(card(page, 'Cases')).toBeVisible();

  // A folder, and a model moved into it from its menu.
  await page.locator('.lib-actions').getByRole('button', { name: 'New folder' }).click();
  await page.locator('dialog.lib-dialog').getByLabel('Name').fill('Payments');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('.nav-tree .nav-item', { hasText: 'Payments' })).toBeVisible();
  await card(page, 'Cases').getByRole('button', { name: 'More actions for Cases' }).click();
  await page.locator('.ctx-menu').getByText('Move to…').click();
  await page.locator('dialog.lib-dialog').getByLabel('Folder').selectOption('Payments');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.locator('.app-toast')).toHaveText('Moved “Cases” to “Payments”.');
  await page.locator('.nav-tree .nav-item', { hasText: 'Payments' }).click();
  await expect(page.locator('.crumbs')).toHaveText('Library/Payments');
  await expect(page.locator('.card')).toHaveCount(1);

  // Stars.
  await card(page, 'Cases').getByRole('button', { name: 'Star Cases' }).click();
  await page.locator('.nav-item', { hasText: 'Starred' }).click();
  await expect(page.locator('.card-name')).toHaveText(['Cases']);

  // Search looks at file names, model names and purposes, in every folder from All models.
  await page.locator('.nav-item', { hasText: 'All models' }).click();
  await page.keyboard.press('/');
  await page.keyboard.type('archis');
  await expect(page.locator('.card-name')).toHaveText(['Archisurance']);
  await page.keyboard.press('Escape');
  await expect(page.locator('.card')).toHaveCount(2);

  // The list.
  await page.getByRole('button', { name: 'List' }).click();
  await expect(page.locator('.lib-table tbody tr')).toHaveCount(2);
  await expect(page.locator('.lib-table tbody tr', { hasText: 'Archisurance' }).locator('.col-num').first()).toHaveText('17');
  await page.getByRole('button', { name: 'Grid' }).click();

  // Renaming the file keeps the star.
  await card(page, 'Cases').getByRole('button', { name: 'More actions for Cases' }).click();
  await page.locator('.ctx-menu').getByText('Rename…').click();
  await page.locator('dialog.lib-dialog').getByLabel('Name').fill('Use cases');
  await page.getByRole('button', { name: 'Rename' }).click();
  await expect(card(page, 'Use cases')).toBeVisible();
  await expect(card(page, 'Use cases').locator('.icon-btn.star')).toHaveAttribute('aria-pressed', 'true');
});

test('duplicating, downloading and deleting a model', async ({ page }) => {
  await open(page);
  await importFiles(page, [
    { name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) },
    { name: 'Archisurance.archimate', buffer: archisurance() },
  ]);
  const menu = async (name: string, item: string) => {
    await card(page, name).getByRole('button', { name: `More actions for ${name}` }).click();
    await page.locator('.ctx-menu').getByText(item, { exact: true }).click();
  };
  await menu('Cases', 'Duplicate');
  await expect(card(page, 'Cases copy')).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), menu('Cases copy', 'Download')]);
  expect(download.suggestedFilename()).toBe('Cases copy.archimate');
  expect([...readFileSync(await download.path())]).toEqual(fixture('viewer-cases'));
  await menu('Cases copy', 'Delete…');
  await expect(page.locator('dialog.lib-dialog')).toContainText('cannot be undone');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(card(page, 'Cases copy')).toHaveCount(0);
  await expect(page.locator('.card')).toHaveCount(2);
});

test('a file that is not a model says so on its card and opens nothing', async ({ page }) => {
  await open(page);
  await importFiles(page, [
    { name: 'Broken.archimate', buffer: Buffer.from('<a><b></a>') },
    { name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) },
  ]);
  const broken = card(page, 'Broken');
  await expect(broken.locator('.card-meta').first()).toContainText('Does not open');
  await broken.locator('.card-open').click();
  await expect(page.locator('.lib-panel .start-error strong')).toHaveText('This file is not valid XML');
  await broken.locator('.card-open').dblclick();
  await expect(page.locator('.lib-content .start-error')).toContainText('Broken.archimate');
});
