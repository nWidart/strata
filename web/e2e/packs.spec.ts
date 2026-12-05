import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, fileText, fixture, keepName, mod, openSample, openView, test, toastWith } from './helpers';

// Specialization packs (Phase 2, S3): the bundled packs' kinds are offered before the model has
// them and added on first use with their defaults, and "Import specializations…" copies chosen
// ones from a pack or a model file. Every change goes through the core in one undo step.

const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));

const profiles = (page: Page) => page.evaluate(() => window.__strata.model!()!.profiles().map((p) => ({ name: p.name, type: p.conceptType, image: !!p.image })));
const images = (page: Page) => page.evaluate(() => window.__strata.model!()!.images.length);
const xml = (page: Page) => page.evaluate(() => new TextDecoder().decode(window.__strata.model!()!.savePlain().xml));
const undo = (page: Page) => page.keyboard.press(`${mod}+z`);

/** Opens "Import specializations…" from ⌘K. */
async function openImport(page: Page) {
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole('combobox', { name: 'Search actions' }).fill('import specializations');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Import specializations' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('import copies chosen specializations from a pack, once, in one step', async ({ page }) => {
  await openSample(page);
  let dialog = await openImport(page);
  // The bundled packs, then another model.
  await expect(dialog.locator('.import-source-name')).toHaveText(['Azure', 'AWS', 'Google Cloud', 'Kubernetes', 'Generic', 'From a model file…']);
  await dialog.getByRole('button', { name: /^Azure/ }).click();
  dialog = page.getByRole('dialog', { name: 'Import from Azure' });
  // Grouped by category, nothing checked.
  await expect(dialog.getByRole('region', { name: 'Serverless' }).locator('.import-row')).toHaveText([/Function App/, /Logic App/]);
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Import' })).toBeDisabled();
  await dialog.getByRole('region', { name: 'Serverless' }).locator('.import-category').getByRole('checkbox').check();
  await dialog.locator('.import-row', { hasText: 'Key Vault' }).getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Import 3' }).click();
  await expect(page.locator('.app-toast')).toContainText('Added 3, skipped 0 already present');
  expect(await profiles(page)).toEqual([
    { name: 'Function App', type: 'Node', image: true },
    { name: 'Logic App', type: 'Node', image: true },
    { name: 'Key Vault', type: 'Node', image: true },
  ]);
  const held = await images(page);
  expect(held).toBe(3);

  // Again: what the model has is marked, and skipped (merged by name, ignoring case, and type).
  dialog = await openImport(page);
  await dialog.getByRole('button', { name: /^Azure/ }).click();
  dialog = page.getByRole('dialog', { name: 'Import from Azure' });
  await expect(dialog.locator('.import-row', { hasText: 'Function App' }).locator('.picker-badge')).toHaveText('in model');
  await dialog.getByRole('region', { name: 'Serverless' }).locator('.import-category').getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Import 2' }).click();
  await expect(toastWith(page, 'Added 0, skipped 2 already present')).toBeVisible();
  expect((await profiles(page)).length).toBe(3);
  expect(await images(page)).toBe(held);

  // One undo removes the whole import.
  await undo(page);
  expect(await profiles(page)).toEqual([]);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('import takes the specializations of another model file', async ({ page }) => {
  await openSample(page);
  const dialog = await openImport(page);
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: /From a model file/ }).click();
  await (await chooser).setFiles(new URL('../../fixtures/specializations.archimate', import.meta.url).pathname);
  const list = page.getByRole('dialog', { name: 'Import from “specializations.archimate”' });
  // Grouped by layer, in the order the file lists them.
  await expect(list.locator('.import-category')).toHaveText(['Technology', 'Business', 'Relationships', 'Application']);
  await list.getByRole('button', { name: 'Select all' }).click();
  await list.getByRole('button', { name: 'Import 6' }).click();
  await expect(page.locator('.app-toast')).toContainText('Added 6, skipped 0 already present');
  expect(await profiles(page)).toEqual([
    { name: 'Azure Function', type: 'Node', image: true },
    { name: 'AKS Cluster', type: 'Node', image: true },
    { name: 'Virtual Machine', type: 'Node', image: false },
    { name: 'Team', type: 'BusinessActor', image: true },
    { name: 'Calls', type: 'FlowRelationship', image: false },
    { name: 'Unused', type: 'ApplicationComponent', image: true },
  ]);
});

test('a pack kind is created on first use with its defaults, in one step', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('strata.recentTypes'));
  await openSample(page);
  await openView(page, 'Technical Infrastructure View');
  const dock = page.getByRole('toolbar', { name: 'Create' });

  // The dock's popover groups the packs' kinds under each pack.
  await dock.getByRole('button', { name: 'All element types' }).click();
  const menu = page.getByRole('menu', { name: 'All element types' });
  const azure = menu.getByRole('region', { name: 'Azure' });
  await expect(azure.getByRole('menuitem', { name: /Function App/ }).locator('img')).toBeVisible();
  await azure.getByRole('menuitem', { name: /Function App/ }).click();
  await keepName(page);

  const text = await xml(page);
  const profile = /<profile name="Function App" id="([^"]+)" imagePath="(images\/[^"]+)" conceptType="Node"\/>/.exec(text);
  expect(profile).not.toBeNull();
  // Named after its type: the label shows the kind once.
  const element = new RegExp(`<element xsi:type="archimate:Node" name="Node" id="([^"]+)" profiles="${profile![1]}">`).exec(text);
  expect(element).not.toBeNull();
  await expect(page.locator('.dn-label', { hasText: '«Function App»' })).toHaveText('Node «Function App»');
  expect(text).toContain('<property key="azure.resourceType" value="Microsoft.Web/sites"/>');
  expect(text).toContain('<feature name="labelExpression" value="${name}${if:${specialization}: «${specialization}»}"/>');
  // The dock now offers it among the kinds used last.
  await expect(dock.getByRole('button', { name: 'New Function App' })).toBeVisible();

  // A Grouping kind gets its pack's fill.
  await page.mouse.move(700, 500);
  await page.keyboard.press('e');
  const picker = page.getByRole('dialog', { name: 'Add element' });
  await picker.getByRole('combobox').fill('resource group');
  const first = picker.locator('.picker-item').first();
  await expect(first.locator('.picker-label')).toHaveText('Resource Group');
  await expect(first.locator('.picker-meta')).toHaveText('Grouping · Azure');
  await page.keyboard.press('Enter');
  await keepName(page);
  expect(await xml(page)).toMatch(/<child xsi:type="archimate:DiagramObject" id="[^"]+"[^>]* fillColor="#e8f1fb" archimateElement=/);

  // ⌘K offers the kinds the model does not have yet, the pack after the type.
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole('combobox', { name: 'Search actions' }).fill('new eks cluster');
  await expect(page.locator('.palette-item.active .palette-detail')).toHaveText('Node · AWS');
  await page.keyboard.press('Escape');

  // Each creation is one step: two undos give the original file back.
  await page.keyboard.press('Escape');
  await undo(page);
  await undo(page);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('icons brought from a folder replace a pack\'s, matched by file name', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Technical Infrastructure View');
  // Google's file names: "CloudRun-512-color-rgb.svg" is Cloud Run Service's vendorIcon.
  const folder = mkdtempSync(join(tmpdir(), 'strata-icons-'));
  writeFileSync(join(folder, 'CloudRun-512-color-rgb.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 20"><rect width="10" height="20" fill="#ff0000"/></svg>');
  writeFileSync(join(folder, 'Unrelated.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>');

  let dialog = await openImport(page);
  await dialog.getByRole('button', { name: /^Google Cloud/ }).click();
  dialog = page.getByRole('dialog', { name: 'Import from Google Cloud' });
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Icons from a folder…' }).click();
  await (await chooser).setFiles(folder);
  await expect(page.locator('.app-toast')).toContainText('Matched 1 of 36 icons');
  await expect(dialog.getByText('Using your icons for 1 of 36 kinds.')).toBeVisible();
  await dialog.locator('.import-row', { hasText: 'Cloud Run Service' }).getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Import 1' }).click();

  // The model holds the brought icon, drawn at 24 px with its aspect ratio kept (a red 12 × 24 bar, centred).
  const pixels = await page.evaluate(async () => {
    const m = window.__strata.model!()!;
    const p = m.profiles().find((x) => x.name === 'Cloud Run Service')!;
    const bitmap = await createImageBitmap(new Blob([m.imageBytes(p.image!) as Uint8Array<ArrayBuffer>]));
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const at = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
    return { size: [bitmap.width, bitmap.height], centre: at(12, 12), side: at(2, 12) };
  });
  expect(pixels).toEqual({ size: [24, 24], centre: [255, 0, 0, 255], side: [0, 0, 0, 0] });
});
