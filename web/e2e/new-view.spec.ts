import type { Page } from '@playwright/test';
import { changed, expect, fileText, fixture, mod, openFixture, openSample, test } from './helpers';

// New view, as the model tree's New › ArchiMate View does in Archi (TreeModelViewActionFactory,
// NewDiagramCommand): an ArchiMate view named "New ArchiMate View", last in the chosen folder,
// with no viewpoint. It opens in a tab and its name is edited in the tree. One undo step.

const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));
const AKS = new TextDecoder().decode(new Uint8Array(fixture('azure-aks')));

/** The view in the active tab, from the model. */
const activeView = (page: Page) =>
  page.evaluate(() => {
    const s = window.__strata;
    const m = s.model!()!;
    const v = m.view(s.state!()!.active!)!;
    return { id: v.id, name: v.name, viewpoint: v.viewpoint, folders: m.locate(v.id) };
  });

/** Types a name into the tree's rename field and commits it. */
async function name(page: Page, text: string) {
  const field = page.locator('.sidebar .tree-rename');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('New ArchiMate View');
  await field.fill(text);
  await field.press('Enter');
}

test('New view from the palette opens a view without a viewpoint, named in the tree', async ({ page }) => {
  await openSample(page);
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole('combobox', { name: 'Search actions' }).fill('new view');
  await page.getByRole('option', { name: /New view/ }).click();
  await expect(page.locator('.tab.active')).toContainText('New ArchiMate View');
  const created = await activeView(page);
  expect(created.viewpoint).toBeFalsy();
  expect(changed(ARCHISURANCE, await fileText(page))).toEqual({
    removed: [],
    added: [`    <element xsi:type="archimate:ArchimateDiagramModel" name="New ArchiMate View" id="${created.id}"/>`],
  });
  expect(created.id).toMatch(/^id-[0-9a-f]{32}$/);

  await name(page, 'Claims overview');
  await expect(page.locator('.tab.active')).toContainText('Claims overview');
  await expect(page.locator('.sidebar .tree-row[data-kind="view"]', { hasText: 'Claims overview' })).toBeVisible();

  // No viewpoint: the dock offers every layer.
  const dock = page.getByRole('toolbar', { name: 'Create' });
  await dock.getByRole('button', { name: 'All element types' }).click();
  const menu = page.getByRole('menu', { name: 'All element types' });
  await expect(menu.locator('.dock-layer:not([data-pack]) .dock-layer-head')).toHaveText(['Strategy', 'Business', 'Application', 'Technology', 'Physical', 'Motivation', 'Implementation & Migration', 'Other']);
  await page.keyboard.press('Escape');

  // Rename, then create: two undo steps give the original bytes.
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('New view from the tree goes into the right-clicked Views folder, or the Views folder', async ({ page }) => {
  await openFixture(page, 'azure-aks');
  const tree = page.locator('.sidebar .tree');

  // A subfolder of Views.
  await tree.locator('.tree-row[data-kind="folder"]', { hasText: 'Deployment' }).click({ button: 'right' });
  await page.getByRole('menu').getByRole('menuitem', { name: 'New view' }).click();
  await expect(page.locator('.tab.active')).toContainText('New ArchiMate View');
  expect((await activeView(page)).folders).toEqual(['f-diagrams', 'f-views-deployment']);
  await name(page, 'Ingress');
  await expect(page.locator('.tab.active')).toContainText('Ingress');
  const inFolder = await activeView(page);
  expect(changed(AKS, await fileText(page)).added).toEqual([
    `      <element xsi:type="archimate:ArchimateDiagramModel" name="Ingress" id="${inFolder.id}"/>`,
  ]);

  // Below the rows: the Views folder itself.
  const box = (await tree.boundingBox())!;
  await tree.click({ button: 'right', position: { x: 20, y: box.height - 10 } });
  await page.getByRole('menu').getByRole('menuitem', { name: 'New view' }).click();
  await expect(page.getByRole('tab', { name: /New ArchiMate View/ })).toBeVisible();
  expect((await activeView(page)).folders).toEqual(['f-diagrams']);
  await page.locator('.sidebar .tree-rename').press('Escape');
});
