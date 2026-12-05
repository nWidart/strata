import type { Page } from '@playwright/test';
import { canvasNodes, expect, fileText, fixture, mod, openFixture, openSample, openView, test } from './helpers';

// Creating (M4): the dock, the E picker with fuzzy search, double-click, new elements named in
// place, "Use existing", drags from the model tree, notes and groups, the empty view, and ⌘P's
// "Create element". Every check on the file reads the bytes the core would save; every creation
// undoes to the original bytes.

const CASES = new TextDecoder().decode(new Uint8Array(fixture('viewer-cases')));
const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));

const state = (page: Page) => page.evaluate(() => window.__strata.state!()!);
/** The objects of the active view, from the core. */
const viewNodes = (page: Page) => page.evaluate(() => {
  const s = window.__strata.state!()!;
  return window.__strata.model!()!.view(s.active!)!.nodes;
});

type ViewNode = Awaited<ReturnType<typeof viewNodes>>[number];
/** Whether two objects' boxes in the view overlap. */
const overlaps = ({ absolute: a }: ViewNode, { absolute: b }: ViewNode) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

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
  // Placed in the visible canvas, clear of the dock that was clicked (not under the pointer).
  const box = (await page.locator(`.react-flow__node[data-id="${created.id}"]`).boundingBox())!;
  const dockBox = (await dock.boundingBox())!;
  const canvas = (await page.locator('.canvas-surface').boundingBox())!;
  expect(box.y + box.height <= dockBox.y || box.y >= dockBox.y + dockBox.height).toBe(true);
  expect(box.y >= canvas.y && box.y + box.height <= canvas.y + canvas.height).toBe(true);
  const text = await fileText(page);
  expect(text).toMatch(/<folder name="Business" id="f-business" type="business">[\s\S]*<element xsi:type="archimate:BusinessActor" name="Broker" id="id-[0-9a-f]{32}"\/>\n {2}<\/folder>/);
  // Every type, grouped by layer, then the packs' kinds under each pack.
  await dock.getByRole('button', { name: 'All element types' }).click();
  const menu = page.getByRole('menu', { name: 'All element types' });
  const layers = menu.locator('.dock-layer:not([data-pack])');
  await expect(layers.getByRole('menuitem')).toHaveCount(61);
  await expect(layers.locator('.dock-layer-head')).toHaveText(['Strategy', 'Business', 'Application', 'Technology', 'Physical', 'Motivation', 'Implementation & Migration', 'Other']);
  await expect(menu.locator('.dock-layer[data-pack] .dock-layer-head')).toHaveText(['Azure', 'AWS', 'Google Cloud', 'Kubernetes', 'Generic']);
  await menu.getByRole('menuitem', { name: 'Work Package' }).click();
  await expect(rename).toHaveValue('Work Package');
  await rename.press('Escape');
  // The dock now leads with it.
  await expect(dock.locator('.dock-btn').first()).toHaveAttribute('aria-label', 'New Work Package');
  // Undo: the work package, the rename, the actor.
  for (let i = 0; i < 3; i++) await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('on a full view, the dock places each new element in sight, above the dock', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSample(page);
  await openView(page, 'Layered View');
  const dock = page.getByRole('toolbar', { name: 'Create' });
  const actor = dock.getByRole('button', { name: 'New Business Actor' });
  const before = new Set((await viewNodes(page)).map((n) => n.id));
  for (let i = 0; i < 14; i++) {
    // Clicked, or (every other time) pressed with Space after the mouse rested on the canvas.
    if (i % 2) {
      await page.mouse.move(400, 300);
      await actor.focus();
      await page.keyboard.press('Space');
    } else await actor.click();
    await page.locator('.canvas-rename').press('Enter');
    const id = (await state(page)).selection[0];
    const box = (await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox())!;
    const canvas = (await page.locator('.canvas-surface').boundingBox())!;
    const dockTop = (await dock.boundingBox())!.y;
    expect(box.y).toBeGreaterThanOrEqual(canvas.y);
    expect(box.y + box.height).toBeLessThanOrEqual(dockTop);
    expect(box.x).toBeGreaterThanOrEqual(canvas.x);
    expect(box.x + box.width).toBeLessThanOrEqual(canvas.x + canvas.width);
    // While there is room in sight, clear of what the view already has.
    if (i < 4) {
      const all = await viewNodes(page);
      const n = all.find((x) => x.id === id)!;
      expect(all.some((o) => o.id !== id && !o.parent && overlaps(n, o)), `actor ${i}`).toBe(false);
    }
  }
  // Each one stands on its own: none was nested in another.
  const made = (await viewNodes(page)).filter((n) => !before.has(n.id));
  expect(made).toHaveLength(14);
  expect(made.every((n) => !n.parent)).toBe(true);
  // Zoomed in until nothing in sight is free, new ones still never land exactly on each other.
  for (let i = 0; i < 6; i++) {
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.waitForTimeout(200);
  }
  const crowded = new Set((await viewNodes(page)).map((n) => n.id));
  for (let i = 0; i < 3; i++) {
    await actor.click();
    await page.locator('.canvas-rename').press('Enter');
  }
  const added = (await viewNodes(page)).filter((n) => !crowded.has(n.id));
  expect(new Set(added.map((n) => `${n.absolute.x},${n.absolute.y}`)).size).toBe(3);
  // Scrolled past the diagram's top-left corner, a new one is brought into sight.
  await page.mouse.move(700, 400);
  for (let i = 0; i < 8; i++) await page.mouse.wheel(-400, -400);
  await actor.click();
  const far = (await state(page)).selection[0];
  await expect(page.locator(`.react-flow__node[data-id="${far}"]`)).toBeInViewport();
  await page.locator('.canvas-rename').press('Escape');
  await page.keyboard.press(`${mod}+z`);
  // On top of what is there (nothing in sight was free), not nested inside it.
  const others = (await viewNodes(page)).filter((n) => crowded.has(n.id) && !n.parent);
  expect(added.every((n) => others.some((o) => overlaps(n, o)))).toBe(true);
  expect(added.every((n) => !n.parent)).toBe(true);
});

test('the dock keeps its action labels on a laptop window, and a narrow window starts with the inspector closed', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSample(page);
  await openView(page, 'Layered View');
  const dock = page.getByRole('toolbar', { name: 'Create' });
  // Both panes open: the recent types are icons; More, Note, Group and Connect say what they do.
  await expect(dock.locator('.dock-btn:not(.dock-recent) .dock-label')).toHaveText(['More', 'Note', 'Group', 'Connect']);
  await expect(dock.locator('.dock-recent .dock-label').first()).toBeHidden();
  await expect(dock.getByRole('button', { name: 'Connect' }).locator('.dock-label')).toBeVisible();
  // With a fifth recent type, at every width the dock fits the canvas beside the viewport pill
  // (wider in dark, with its Paper switch), in both themes.
  await dock.getByRole('button', { name: 'All element types' }).click();
  await page.getByRole('menu', { name: 'All element types' }).getByRole('menuitem', { name: 'Work Package' }).click();
  await page.locator('.canvas-rename').press('Enter');
  await expect(dock.locator('.dock-recent')).toHaveCount(5);
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const [width, inspector] of [[1105, true], [1150, true], [1250, true], [1280, true], [1366, true], [1440, true], [1366, false], [1250, false]] as const) {
      await page.setViewportSize({ width, height: 900 });
      if ((await page.locator('.inspector-wrap').count() > 0) !== inspector) await page.getByRole('button', { name: 'Inspector', exact: true }).click();
      const canvas = (await page.locator('.canvas-surface').boundingBox())!;
      // (The dock is refitted a frame after the resize.)
      await expect(async () => {
        const pill = (await page.locator('.viewport-pill').boundingBox())!;
        const box = (await dock.boundingBox())!;
        // Clear of the viewport pill: beside it, or on a row just above it, at the canvas bottom.
        expect(box.x >= pill.x + pill.width || box.y + box.height <= pill.y, `${theme} ${width}`).toBe(true);
        expect(canvas.y + canvas.height - (box.y + box.height), `bottom ${theme} ${width}`).toBeLessThan(80);
        expect(box.x + box.width, `${theme} ${width}`).toBeLessThanOrEqual(canvas.x + canvas.width);
      }).toPass({ timeout: 2000 });
      // The popover of every type stays inside the canvas too.
      await dock.getByRole('button', { name: 'All element types' }).click();
      const menu = (await page.getByRole('menu', { name: 'All element types' }).boundingBox())!;
      expect(menu.x, `menu ${theme} ${width}`).toBeGreaterThanOrEqual(canvas.x);
      expect(menu.y, `menu top ${theme} ${width}`).toBeGreaterThanOrEqual(canvas.y);
      expect(menu.x + menu.width, `menu ${theme} ${width}`).toBeLessThanOrEqual(canvas.x + canvas.width);
      await dock.getByRole('button', { name: 'All element types' }).click();
      // So does the hint Connect shows above it (from the selected element, fitted in sight).
      await page.getByRole('button', { name: 'Fit to window' }).click();
      const source = (await page.evaluate(() => window.__strata.state!()!.selection))[0];
      await expect(page.locator(`.react-flow__node[data-id="${source}"]`)).toBeInViewport();
      await dock.getByRole('button', { name: 'Connect' }).click();
      const hint = (await page.locator('.hint-pill').boundingBox())!;
      expect(hint.x, `hint ${theme} ${width}`).toBeGreaterThanOrEqual(canvas.x);
      expect(hint.x + hint.width, `hint ${theme} ${width}`).toBeLessThanOrEqual(canvas.x + canvas.width);
      await page.keyboard.press('Escape');
    }
  }
  // A theme switch rearranges the dock in a canvas of the same size: the open popover follows.
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.getByRole('button', { name: 'Inspector', exact: true }).click();
  await dock.getByRole('button', { name: 'All element types' }).click();
  await page.emulateMedia({ colorScheme: 'light' });
  const canvas = (await page.locator('.canvas-surface').boundingBox())!;
  await expect(async () => {
    const menu = (await page.getByRole('menu', { name: 'All element types' }).boundingBox())!;
    expect(menu.x + menu.width).toBeLessThanOrEqual(canvas.x + canvas.width);
  }).toPass({ timeout: 2000 });
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('.inspector-wrap')).toBeVisible();
  // Opened in a narrow window, the inspector (which would overlay the canvas) starts closed,
  // so the dock is clickable; the toolbar opens it.
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.reload();
  await openSample(page);
  await openView(page, 'Layered View');
  await expect(page.locator('.inspector-wrap')).toHaveCount(0);
  await dock.getByRole('button', { name: 'Connect' }).click();
  await expect(page.locator('.hint-pill')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Inspector', exact: true }).click();
  await expect(page.locator('.inspector-wrap')).toBeVisible();
  // Narrowing past the inspector's width leaves a rename on the canvas alone when the inspector
  // is not open.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Inspector', exact: true }).click();
  await expect(page.locator('.inspector-wrap')).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.react-flow__node', { hasText: 'Customer' }).first().click();
  await page.keyboard.press('Enter');
  await expect(page.locator('.canvas-rename')).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator('.canvas-rename')).toBeFocused();
  // On a phone-sized window the field moves into sight with the canvas.
  await page.setViewportSize({ width: 390, height: 768 });
  await expect(page.locator('.canvas-rename')).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.locator('.canvas-rename').press('Escape');
  await page.getByRole('button', { name: 'Inspector', exact: true }).click();
  await expect(page.locator('.inspector-wrap')).toBeVisible();
  // Widening restores it as remembered for wide windows (open); narrowing closes it again.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('.inspector-wrap')).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator('.inspector-wrap')).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await openSample(page);
  await expect(page.locator('.inspector-wrap')).toBeVisible();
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

test('the picker stays inside the canvas at its corner; arrows move through it; Esc closes it and nothing else', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Other view');
  await page.locator('.react-flow__node').first().click();
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
  const canvas = (await page.locator('.canvas-surface').boundingBox())!;
  await page.mouse.move(canvas.x + canvas.width - 12, canvas.y + canvas.height - 12);
  await page.keyboard.press('e');
  const picker = page.getByRole('dialog', { name: 'Add element' });
  await expect(picker.getByRole('combobox')).toBeFocused();
  const pb = (await picker.boundingBox())!;
  expect(pb.x).toBeGreaterThanOrEqual(canvas.x);
  expect(pb.y).toBeGreaterThanOrEqual(canvas.y);
  expect(pb.x + pb.width).toBeLessThanOrEqual(canvas.x + canvas.width);
  expect(pb.y + pb.height).toBeLessThanOrEqual(canvas.y + canvas.height);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(picker.getByRole('option').nth(1)).toHaveAttribute('data-highlighted', '');
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
});

test('E in the dock popover leaves it for the picker, as its footer says', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Other view');
  await page.getByRole('toolbar', { name: 'Create' }).getByRole('button', { name: 'All element types' }).click();
  const menu = page.getByRole('menu', { name: 'All element types' });
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('e');
  await expect(menu).toHaveCount(0);
  const picker = page.getByRole('dialog', { name: 'Add element' });
  await expect(picker.getByRole('combobox')).toBeFocused();
  await expect(picker.getByRole('combobox')).toHaveValue('');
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
  // The view does not move after the first object is placed: its rename field stays on it.
  await page.waitForTimeout(300);
  const field = (await page.locator('.canvas-rename').boundingBox())!;
  const made = (await canvasNodes(page).first().boundingBox())!;
  expect(Math.abs(field.x + field.width / 2 - (made.x + made.width / 2))).toBeLessThan(4);
  const middle = field.y + field.height / 2;
  expect(middle > made.y && middle < made.y + made.height).toBe(true);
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

/** Opens Archisurance's Business Function View at 100%. */
async function businessFunctions(page: Page) {
  await openSample(page);
  await openView(page, 'Business Function View');
  await page.keyboard.press(`${mod}+1`);
  await page.waitForTimeout(250);
}

test('a group drawn over objects goes behind them, and groups are opaque as in Archi', async ({ page }) => {
  await businessFunctions(page);
  // Right of "Customer" (3731, at 610,30 150x300), so the 400 px group covers its right half:
  // it goes before it in the file and is drawn under it, as Archi would draw that file.
  const b = (await page.locator('.react-flow__node[data-id="3731"]').boundingBox())!;
  await page.mouse.move(b.x + b.width + 100, b.y + 60);
  await page.keyboard.press('g');
  await page.locator('.canvas-rename').press('Enter');
  const group = (await state(page)).selection[0];
  const text = await fileText(page);
  expect(text.indexOf(`id="${group}"`)).toBeLessThan(text.indexOf('id="3731"'));
  expect(text.indexOf(`id="${group}"`)).toBeGreaterThan(text.indexOf('id="3741"'));
  const z = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`).evaluate((el) => Number(getComputedStyle(el).zIndex));
  expect(await z(group)).toBeLessThan(await z('3731'));
  // What is on top is what is later in the file: Customer, not the group, takes the click.
  const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.react-flow__node')?.getAttribute('data-id'), [b.x + b.width - 20, b.y + 100]);
  expect(hit).toBe('3731');
  // Groups are filled: nothing shows through them.
  const fill = await page.locator(`.react-flow__node[data-id="${group}"] .am-group`).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(fill).toMatch(/^rgb\(/);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('a note made at the canvas edge stays at the view origin, its field inside the canvas, and Esc keeps its text', async ({ page }) => {
  await businessFunctions(page);
  // 12 px right of the view's x = 0 (3741 is at x = 20): centred there, the note would start
  // at x = -80; Archi puts a new object's corner at the click, never left of the origin.
  const ref = (await page.locator('.react-flow__node[data-id="3741"]').boundingBox())!;
  await page.mouse.move(ref.x - 8, ref.y + 380);
  await page.keyboard.press('n');
  const field = page.locator('.canvas-rename.note');
  await expect(field).toBeVisible();
  const f = (await field.boundingBox())!, s = (await page.locator('.canvas-surface').boundingBox())!;
  expect(f.x).toBeGreaterThanOrEqual(s.x);
  expect(f.y + f.height).toBeLessThanOrEqual(s.y + s.height);
  // Esc after typing in a new note keeps the text, as clicking elsewhere does.
  await field.fill('Ask legal');
  await field.press('Escape');
  await expect(field).toHaveCount(0);
  const note = (await viewNodes(page)).find((n) => n.kind === 'note' && n.name === 'Ask legal')!;
  expect(note.bounds.x).toBe(0);
  expect(await fileText(page)).toMatch(/<child xsi:type="archimate:Note" id="id-[0-9a-f]{32}" textAlignment="1">\n {8}<bounds y="\d+" width="185" height="80"\/>\n {8}<content>Ask legal<\/content>/);
  // Renaming something that existed, Esc gives up: the old text stays.
  await page.locator(`.react-flow__node[data-id="${note.id}"]`).dblclick();
  await field.fill('Changed');
  await field.press('Escape');
  expect((await viewNodes(page)).find((n) => n.id === note.id)!.name).toBe('Ask legal');
});

test('a rename field over an object at the canvas edge is moved inside the canvas', async ({ page }) => {
  await businessFunctions(page);
  // A group made at the right edge runs past it; its name field does not.
  const s = (await page.locator('.canvas-surface').boundingBox())!;
  await page.mouse.move(s.x + s.width - 30, s.y + 120);
  await page.keyboard.press('g');
  const field = page.locator('.canvas-rename');
  await expect(field).toHaveValue('Group');
  const f = (await field.boundingBox())!;
  expect(f.x).toBeGreaterThanOrEqual(s.x);
  expect(f.x + f.width).toBeLessThanOrEqual(s.x + s.width);
  await field.press('Escape');
});

test('arrow keys move through the dock popover as a grid of three columns', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Other view');
  await page.getByRole('toolbar', { name: 'Create' }).getByRole('button', { name: 'All element types' }).click();
  const items = page.getByRole('menu', { name: 'All element types' }).getByRole('menuitem');
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(3)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(items.nth(4)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(items.nth(1)).toBeFocused();
  const name = (await items.nth(1).textContent())!;
  await page.keyboard.press('Enter');
  await expect(page.locator('.canvas-rename')).toBeFocused();
  await expect(page.locator('.canvas-rename')).toHaveValue(name);
});
