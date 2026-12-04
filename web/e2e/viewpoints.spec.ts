import type { Page } from '@playwright/test';
import { changed, expect, fileText, fixture, mod, node, openSample, openView, test } from './helpers';

// Viewpoints, ported from Archi's ViewpointManager and viewpoints.xml (in strata-core): a view's
// viewpoint, chosen in the inspector, limits the element types the dock, the palette, the
// element picker and the connect gesture offer, and ghosts the objects it does not allow.

const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));

const viewpoint = (page: Page) => page.getByRole('combobox', { name: 'Viewpoint' });

/** The view inspector: nothing selected on the canvas. */
async function viewInspector(page: Page) {
  await page.locator('.canvas-surface').click({ position: { x: 5, y: 5 } });
  await expect(viewpoint(page)).toBeVisible();
}

test('choosing a viewpoint writes it, ghosts what it does not allow and filters what is offered', async ({ page }) => {
  await openSample(page);
  // Business actors, collaborations, interfaces and roles; no viewpoint.
  await openView(page, 'Actor Cooperation view');
  await viewInspector(page);
  await expect(viewpoint(page)).toHaveValue('');
  // None first, then every viewpoint by name.
  const options = await viewpoint(page).locator('option').allTextContents();
  expect(options).toHaveLength(26);
  expect(options.slice(0, 3)).toEqual(['None', 'Application Cooperation', 'Application Structure']);
  await expect(page.locator('.canvas-surface .react-flow__node.ghost')).toHaveCount(0);

  await viewpoint(page).selectOption({ label: 'Motivation' });
  expect(changed(ARCHISURANCE, await fileText(page))).toEqual({
    removed: ['    <element xsi:type="archimate:ArchimateDiagramModel" name="Actor Cooperation view" id="4165">'],
    added: ['    <element xsi:type="archimate:ArchimateDiagramModel" name="Actor Cooperation view" id="4165" viewpoint="motivation">'],
  });
  // Every element and connection of the view is ghosted.
  await expect(node(page, '4196')).toHaveClass(/ghost/);
  await expect(page.locator('.canvas-surface .react-flow__node:not(.react-flow__node-anchor):not(.ghost)')).toHaveCount(0);
  await expect(page.locator('.canvas-surface .react-flow__edge:not(.ghost)')).toHaveCount(0);
  await expect(page.locator('.insp-kicker').first()).toContainText('Motivation viewpoint');

  // The dock offers motivation elements, Grouping and Junction, and the packs' Groupings.
  const dock = page.getByRole('toolbar', { name: 'Create' });
  await dock.getByRole('button', { name: 'All element types' }).click();
  const menu = page.getByRole('menu', { name: 'All element types' });
  const layers = menu.locator('.dock-layer:not([data-pack])');
  await expect(layers.locator('.dock-layer-head')).toHaveText(['Motivation', 'Other']);
  await expect(layers.getByRole('menuitem')).toHaveCount(12);
  await expect(menu.locator('.dock-layer[data-pack] .dock-layer-head')).toHaveText(['Azure', 'AWS', 'Google Cloud', 'Kubernetes']);
  await expect(menu.locator('.dock-layer[data-pack] .dock-spec-type').filter({ hasNotText: 'Grouping' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The element picker too.
  await page.locator('.canvas-surface').hover({ position: { x: 40, y: 40 } });
  await page.keyboard.press('e');
  const picker = page.getByRole('dialog', { name: 'Add element' });
  await picker.getByRole('combobox').fill('business actor');
  await expect(picker.getByRole('option', { name: /^Business Actor$/ })).toHaveCount(0);
  await picker.getByRole('combobox').fill('stakeholder');
  await expect(picker.getByRole('option').first()).toContainText('Stakeholder');
  await page.keyboard.press('Escape');

  // And the command palette.
  await page.keyboard.press(`${mod}+k`);
  const palette = page.getByRole('combobox', { name: 'Search actions' });
  await palette.fill('new business actor');
  await expect(page.getByRole('option', { name: /New Business Actor/ })).toHaveCount(0);
  await palette.fill('new goal');
  await expect(page.getByRole('option', { name: /New Goal/ })).toHaveCount(1);
  await page.keyboard.press('Escape');

  // Back to None: the original bytes, nothing ghosted.
  await viewInspector(page);
  await viewpoint(page).selectOption({ label: 'None' });
  expect(await fileText(page)).toBe(ARCHISURANCE);
  await expect(page.locator('.canvas-surface .react-flow__node.ghost')).toHaveCount(0);
  // Undo twice: the viewpoint, then nothing.
  await page.keyboard.press(`${mod}+z`);
  await expect(node(page, '4196')).toHaveClass(/ghost/);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
});

test('connecting to a new element offers only the types the viewpoint allows', async ({ page }) => {
  await openSample(page);
  // Organisation Structure View: the Organization viewpoint.
  await openView(page, 'Organisation Structure View');
  const options = await page.evaluate(() => {
    const s = window.__strata;
    const m = s.model!()!;
    const v = m.view(s.state!()!.active!)!;
    const actor = v.nodes.find((n) => n.type === 'BusinessActor')!;
    return Object.keys(m.connectOptions(v.id, actor.id)!.newElement).sort();
  });
  expect(options).toEqual(['BusinessActor', 'BusinessCollaboration', 'BusinessInterface', 'BusinessRole', 'Grouping', 'Junction', 'Location']);
});
