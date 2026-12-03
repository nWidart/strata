import type { Page } from '@playwright/test';
import { canvasNodes, expect, fixture, mod, openFixture, openSample, openView, test } from './helpers';

// Creating (M4): the dock, the E picker with fuzzy search, double-click, new elements named in
// place, "Use existing", drags from the model tree, notes and groups, the empty view, and ⌘P's
// "Create element". Every check on the file reads the bytes the core would save; every creation
// undoes to the original bytes.

const CASES = new TextDecoder().decode(new Uint8Array(fixture('viewer-cases')));
const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));

const fileText = (page: Page) => page.evaluate(() => new TextDecoder().decode(window.__strata.model!()!.save()));
const state = (page: Page) => page.evaluate(() => window.__strata.state!()!);
/** The objects of the active view, from the core. */
const viewNodes = (page: Page) => page.evaluate(() => {
  const s = window.__strata.state!()!;
  return window.__strata.model!()!.view(s.active!)!.nodes;
});

/** Opens a view at 100% and puts the pointer on an empty spot of the canvas. */
async function emptySpot(page: Page, view: string) {
  await openView(page, view);
  await page.keyboard.press(`${mod}+1`);
  await page.waitForTimeout(200);
  const box = (await page.locator('.canvas-surface').boundingBox())!;
  return { x: box.x + box.width - 160, y: box.y + 90 };
}

test('the dock creates the types used last, every type from its popover, and names the new element', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Other view');
  const dock = page.getByRole('toolbar', { name: 'Create' });
  await expect(dock.getByRole('button', { name: 'New Business Actor' })).toBeVisible();
  const before = (await viewNodes(page)).length;
  await dock.getByRole('button', { name: 'New Business Actor' }).click();
  // Named in place right away.
  const rename = page.locator('.canvas-rename');
  await expect(rename).toBeVisible();
  await expect(rename).toHaveValue('Business Actor');
  await rename.fill('Broker');
  await rename.press('Enter');
  const nodes = await viewNodes(page);
  expect(nodes).toHaveLength(before + 1);
  const created = nodes.find((n) => n.name === 'Broker')!;
  expect(created.type).toBe('BusinessActor');
  expect((await state(page)).selection).toEqual([created.id]);
  const text = await fileText(page);
  expect(text).toMatch(/<folder name="Business" id="f-business" type="business">[\s\S]*<element xsi:type="archimate:BusinessActor" name="Broker" id="id-[0-9a-f]{32}"\/>\n {2}<\/folder>/);
  // Every type, grouped by layer.
  await dock.getByRole('button', { name: 'All element types' }).click();
  const menu = page.getByRole('menu', { name: 'All element types' });
  await expect(menu.getByRole('menuitem')).toHaveCount(61);
  await expect(menu.locator('.dock-layer-head')).toHaveText(['Strategy', 'Business', 'Application', 'Technology', 'Physical', 'Motivation', 'Implementation & Migration', 'Other']);
  await menu.getByRole('menuitem', { name: 'Work Package' }).click();
  await expect(rename).toHaveValue('Work Package');
  await rename.press('Escape');
  // The dock now leads with it.
  await expect(dock.locator('.dock-btn').first()).toHaveAttribute('aria-label', 'New Work Package');
  // Undo: the work package, the rename, the actor.
  for (let i = 0; i < 3; i++) await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('E opens the picker at the pointer; fuzzy search finds the type; Enter creates it there', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  const spot = await emptySpot(page, 'Other view');
  await page.mouse.move(spot.x, spot.y);
  await page.keyboard.press('e');
  const picker = page.getByRole('dialog', { name: 'Add element' });
  await expect(picker).toBeVisible();
  // At the pointer (kept inside the canvas).
  const pb = (await picker.boundingBox())!;
  expect(spot.x).toBeGreaterThanOrEqual(pb.x);
  expect(spot.x).toBeLessThanOrEqual(pb.x + pb.width);
  expect(Math.abs(pb.y - spot.y)).toBeLessThan(10);
  // Grouped by layer before typing.
  await expect(picker.locator('.picker-heading').first()).toHaveText('Strategy');
  await picker.getByRole('combobox').fill('bp');
  await expect(picker.getByRole('option').first()).toContainText('Business Process');
  await picker.getByRole('combobox').press('Enter');
  await expect(picker).toHaveCount(0);
  await expect(page.locator('.canvas-rename')).toHaveValue('Business Process');
  await page.locator('.canvas-rename').fill('Settle claim');
  await page.locator('.canvas-rename').press('Enter');
  const n = (await viewNodes(page)).find((x) => x.name === 'Settle claim')!;
  expect(n.type).toBe('BusinessProcess');
  // Centred on the pointer (snapped to the 12 px grid), at 100% zoom.
  const box = (await page.locator(`.react-flow__node[data-id="${n.id}"]`).boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - spot.x)).toBeLessThanOrEqual(8);
  expect(n.absolute.x % 12).toBe(0);
  expect([n.bounds.width, n.bounds.height]).toEqual([120, 55]);
  // Double-click on empty canvas opens it too; Escape closes it.
  await page.mouse.dblclick(spot.x - 200, spot.y + 260);
  await expect(page.getByRole('dialog', { name: 'Add element' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Add element' })).toHaveCount(0);
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('the picker adds an existing element instead of a duplicate', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  const spot = await emptySpot(page, 'Other view');
  await page.mouse.move(spot.x, spot.y);
  await page.keyboard.press('e');
  const picker = page.getByRole('dialog', { name: 'Add element' });
  await picker.getByRole('combobox').fill('insurant');
  const existing = picker.getByRole('option', { name: /Insurant/ });
  await expect(existing).toContainText('existing');
  await existing.click();
  const added = (await viewNodes(page)).find((x) => x.concept === 'role');
  expect(added).toBeTruthy();
  const text = await fileText(page);
  expect(text.match(/name="Insurant"/g)).toHaveLength(1);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('typing an existing name for a new element offers “Use existing”', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Other view');
  await page.getByRole('toolbar', { name: 'Create' }).getByRole('button', { name: 'All element types' }).click();
  await page.getByRole('menuitem', { name: 'Business Role' }).click();
  const rename = page.locator('.canvas-rename');
  await rename.fill('insurant');
  const offer = page.getByRole('option', { name: /Use existing “Insurant”/ });
  await expect(offer).toBeVisible();
  await rename.press(`${mod}+Enter`);
  await expect(rename).toHaveCount(0);
  // The view shows the existing role; the model has no second one; one undo step.
  const shown = (await viewNodes(page)).filter((x) => x.type === 'BusinessRole');
  expect(shown.map((x) => x.concept)).toContain('role');
  expect((await fileText(page)).match(/archimate:BusinessRole/g)).toHaveLength(1);
  await expect(page.locator('.ws-toolbar [aria-label^="Undo"]')).toHaveAttribute('aria-label', 'Undo Add “Insurant” to view');
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('dragging a concept from the model tree adds it to the view with its relationships', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Function View');
  await page.getByRole('tab', { name: 'Model' }).click();
  await page.keyboard.press(`${mod}+p`);
  await page.getByRole('combobox', { name: 'Go to element or view' }).fill('Handle Claim');
  await page.getByRole('combobox', { name: 'Go to element or view' }).press('Enter');
  const row = page.locator('.tree-row[data-id="556"]');
  await expect(row).toBeVisible();
  const before = await page.evaluate(() => window.__strata.model!()!.view('3722')!);
  const surface = (await page.locator('.canvas-surface').boundingBox())!;
  await row.dragTo(page.locator('.canvas-surface'), { targetPosition: { x: surface.width - 140, y: 60 } });
  const after = await page.evaluate(() => window.__strata.model!()!.view('3722')!);
  const added = after.nodes.filter((n) => !before.nodes.some((b) => b.id === n.id));
  expect(added).toHaveLength(1);
  expect(added[0].concept).toBe('556');
  // Archi's drop: a connection for each relationship to what the view already shows.
  expect(after.connections.length).toBeGreaterThan(before.connections.length);
  expect((await fileText(page)).match(/name="Handle Claim"/g)).toHaveLength(1);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('N adds a note, G a group, at the pointer; each undoes', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  const spot = await emptySpot(page, 'Other view');
  await page.mouse.move(spot.x, spot.y);
  await page.keyboard.press('n');
  const text = page.locator('.canvas-rename.note');
  await expect(text).toBeVisible();
  await text.fill('Check with legal\nbefore go-live');
  await text.press(`${mod}+Enter`);
  let nodes = await viewNodes(page);
  const note = nodes.find((n) => n.kind === 'note' && n.name.startsWith('Check'))!;
  expect([note.bounds.width, note.bounds.height]).toEqual([185, 80]);
  await page.mouse.move(spot.x - 300, spot.y + 300);
  await page.keyboard.press('g');
  await expect(page.locator('.canvas-rename')).toHaveValue('Group');
  await page.locator('.canvas-rename').press('Escape');
  nodes = await viewNodes(page);
  expect(nodes.some((n) => n.kind === 'group' && n.name === 'Group')).toBe(true);
  const saved = await fileText(page);
  expect(saved).toContain('<content>Check with legal\nbefore go-live</content>');
  expect(saved).toMatch(/<child xsi:type="archimate:Group" id="id-[0-9a-f]{32}" name="Group" textAlignment="1">/);
  for (let i = 0; i < 3; i++) await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('an empty view offers its first elements', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Empty view');
  const empty = page.locator('.empty-canvas');
  await expect(empty.getByRole('heading')).toHaveText('This view is empty');
  await empty.getByRole('button', { name: 'Business Process' }).click();
  await expect(page.locator('.canvas-rename')).toHaveValue('Business Process');
  await page.locator('.canvas-rename').press('Enter');
  await expect(empty).toHaveCount(0);
  await expect(canvasNodes(page)).toHaveCount(1);
  await page.keyboard.press(`${mod}+z`);
  await expect(page.locator('.empty-canvas')).toBeVisible();
});

test('⌘P with no match creates the element by that name', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Other view');
  await page.keyboard.press(`${mod}+p`);
  const input = page.getByRole('combobox', { name: 'Go to element or view' });
  await input.fill('Fraud check');
  await expect(page.locator('.palette-empty')).toContainText('No match.');
  await page.getByRole('button', { name: 'Create element “Fraud check”…' }).click();
  const picker = page.getByRole('dialog', { name: 'Create “Fraud check” as…' });
  await picker.getByRole('combobox').fill('business proc');
  await picker.getByRole('combobox').press('Enter');
  await expect(page.locator('.canvas-rename')).toHaveValue('Fraud check');
  await page.locator('.canvas-rename').press('Enter');
  expect((await viewNodes(page)).some((n) => n.name === 'Fraud check' && n.type === 'BusinessProcess')).toBe(true);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});
