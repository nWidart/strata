import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, expectInspectorTitle, fixture, mod, openFixture, openSample, openView, test } from './helpers';

// Editing (M3): move, resize, nudge, rename, documentation and properties, remove from view,
// delete from model, undo and redo, unsaved changes and saving. Every check on the file reads the
// bytes the core would save.

const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));
const CASES = new TextDecoder().decode(new Uint8Array(fixture('viewer-cases')));

/** The bytes the core would save now, as text. */
const fileText = (page: Page) => page.evaluate(() => new TextDecoder().decode(window.__strata.model!()!.save()));

/** Lines that differ between two texts (removed, added), after the common prefix and suffix. */
function changed(before: string, after: string) {
  const a = before.split('\n'), b = after.split('\n');
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  return { removed: a.slice(pre, a.length - suf), added: b.slice(pre, b.length - suf) };
}

/** The absolute bounds the core reports for an object, and its stored ones. */
const objectOf = (page: Page, view: string, id: string) =>
  page.evaluate(([v, i]) => window.__strata.model!()!.view(v)!.nodes.find((n) => n.id === i)!, [view, id] as const);

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

/** Drags from a point by (dx, dy) screen pixels, in steps, as a pointer would. */
async function dragBy(page: Page, from: { x: number; y: number }, dx: number, dy: number, opts: { alt?: boolean } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  if (opts.alt) await page.keyboard.down('Alt');
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + (dx * i) / 8, from.y + (dy * i) / 8);
  await page.mouse.up();
  if (opts.alt) await page.keyboard.up('Alt');
}

async function centreOf(page: Page, id: string) {
  const b = (await node(page, id).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + Math.min(b.height / 2, 20) };
}

/** Opens a view at 100% zoom, so screen pixels are view pixels. */
async function openAtActualSize(page: Page, name: string) {
  await openView(page, name);
  await page.keyboard.press(`${mod}+1`);
  await page.waitForTimeout(250);
}

test('dragging an object snaps it to the grid and changes only its bounds line', async ({ page }) => {
  await openSample(page);
  await openAtActualSize(page, 'Business Function View');
  const viewId = await page.evaluate(() => window.__strata.state!()!.active!);
  const before = await objectOf(page, viewId, '3732');
  await dragBy(page, await centreOf(page, '3732'), 37, 29);
  await expect(page.locator('.dirty-dot')).toBeVisible();
  const after = await objectOf(page, viewId, '3732');
  // Snapped: the corner lands on the 12 px grid, near where it was dropped.
  expect(after.absolute.x % 12).toBe(0);
  expect(after.absolute.y % 12).toBe(0);
  expect(Math.abs(after.absolute.x - before.absolute.x - 37)).toBeLessThanOrEqual(6);
  const diff = changed(ARCHISURANCE, await fileText(page));
  expect(diff.removed).toHaveLength(1);
  expect(diff.added).toHaveLength(1);
  expect(diff.added[0]).toMatch(/^\s*<bounds x="\d+" y="\d+" width="150" height="120"\/>$/);
  // Its connection followed: the route drawn is the one the core computes.
  const route = await page.evaluate((v) => window.__strata.model!()!.view(v)!.connections.find((c) => c.id === '3757')!.points, viewId);
  const d = await page.locator('.react-flow__edge[data-id="3757"] path.am-edge').getAttribute('d');
  expect(d).toBe(route.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' '));
  // Undo gives the original bytes back.
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  await page.keyboard.press(`${mod}+Shift+z`);
  expect(changed(ARCHISURANCE, await fileText(page)).added).toHaveLength(1);
});

test('holding ⌥ moves freely, off the grid', async ({ page }) => {
  await openSample(page);
  await openAtActualSize(page, 'Business Function View');
  await dragBy(page, await centreOf(page, '3732'), 31, 17, { alt: true });
  const added = changed(ARCHISURANCE, await fileText(page)).added;
  const [, x, y] = added[0].match(/<bounds x="(\d+)" y="(\d+)"/)!.map(Number);
  // Moved by about what the pointer moved (xyflow starts a drag after a pixel or two), off the grid.
  expect(x).toBeGreaterThan(610 + 25);
  expect(y).toBeGreaterThan(360 + 12);
  expect([x % 12, y % 12]).not.toEqual([0, 0]);
});

test('several selected objects move together, nested objects with their parent', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openAtActualSize(page, 'Cases');
  // The group carries the two objects inside it: only its own bounds change.
  await node(page, 'd-group').click({ position: { x: 30, y: 8 } });
  await dragBy(page, { ...(await node(page, 'd-group').boundingBox().then((b) => ({ x: b!.x + 30, y: b!.y + 8 }))) }, 48, 24);
  let diff = changed(CASES, await fileText(page));
  expect(diff.added).toEqual(['        <bounds x="72" y="324" width="-1" height="-1"/>']);
  // Two objects selected: both move by the same amount, one undo entry.
  await page.keyboard.press(`${mod}+z`);
  await node(page, 'd-service').click();
  await node(page, 'd-app').click({ modifiers: ['Shift'] });
  await dragBy(page, await centreOf(page, 'd-service'), 24, -36);
  diff = changed(CASES, await fileText(page));
  // d-service snaps to the grid (540, 264); d-app moves by the same amount.
  expect(diff.added.join('\n')).toContain('<bounds x="540" y="264" width="120" height="55"/>');
  expect(diff.added.join('\n')).toContain('<bounds x="540" y="364" width="120" height="55"/>');
  await expect(page.getByRole('button', { name: 'Undo Move 2 elements' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo Move 2 elements' }).click();
  expect(await fileText(page)).toBe(CASES);
});

test('resizing snaps the moved edges and writes only the dimensions that changed', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openAtActualSize(page, 'Cases');
  await node(page, 'd-goal').click();
  const handle = node(page, 'd-goal').locator('.react-flow__resize-control.handle.bottom.right');
  const h = (await handle.boundingBox())!;
  await dragBy(page, { x: h.x + h.width / 2, y: h.y + h.height / 2 }, 50, 0);
  const diff = changed(CASES, await fileText(page));
  // The right edge moved about 50 px and snapped to the grid; x, y and height are as they were.
  expect(diff.added).toHaveLength(1);
  const [, width] = diff.added[0].match(/^ {8}<bounds x="700" y="300" width="(\d+)" height="55"\/>$/)!.map(Number);
  expect((700 + width) % 12).toBe(0);
  expect(Math.abs(width - 170)).toBeLessThanOrEqual(8);
  // A default-size object keeps its default height when only its width changes.
  await page.keyboard.press(`${mod}+z`);
  await node(page, 'd-ref').click();
  const h2 = (await node(page, 'd-ref').locator('.react-flow__resize-control.handle.bottom.right').boundingBox())!;
  await dragBy(page, { x: h2.x + h2.width / 2, y: h2.y + h2.height / 2 }, 30, 0);
  const [line] = changed(CASES, await fileText(page)).added;
  const [, w] = line.match(/^ {8}<bounds x="520" y="560" width="(\d+)"\/>$/)!.map(Number);
  expect((520 + w) % 12).toBe(0);
});

test('arrow keys nudge by 12 px, shift by 1 px, quick nudges undo at once', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await node(page, 'd-goal').click();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  const diff = changed(CASES, await fileText(page));
  expect(diff.added).toEqual(['        <bounds x="736" y="301" width="120" height="55"/>']);
  // The three nudges merged; the shift nudge was a different key, but the same objects: merged too.
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('rename on the canvas, in the tree and in the inspector', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  // Canvas: Enter opens a field over the object.
  await node(page, 'd-actor').click();
  await page.keyboard.press('Enter');
  const field = page.locator('.canvas-rename');
  await expect(field).toHaveValue('Customer');
  await field.fill('Client & "VIP"');
  await field.press('Enter');
  await expect(node(page, 'd-actor')).toContainText('Client & "VIP"');
  expect(await fileText(page)).toContain('name="Client &amp; &quot;VIP&quot;" id="actor"');
  await expectInspectorTitle(page, 'Client & "VIP"');
  // Esc gives up.
  await page.keyboard.press('F2');
  await page.locator('.canvas-rename').fill('Nope');
  await page.locator('.canvas-rename').press('Escape');
  await expect(page.locator('.canvas-rename')).toHaveCount(0);
  await expect(node(page, 'd-actor')).toContainText('Client & "VIP"');
  // Tree: F2 on the focused item.
  await page.getByRole('tab', { name: 'Model' }).click();
  await page.locator('.tree-row[data-id="role"]').click();
  await page.keyboard.press('F2');
  const treeField = page.locator('.tree-rename');
  await expect(treeField).toHaveValue('Insurant');
  await treeField.fill('Policy holder');
  await treeField.press('Enter');
  await expect(page.locator('.tree-row[data-id="role"]')).toContainText('Policy holder');
  await expect(node(page, 'd-role')).toContainText('Policy holder');
  // Inspector: the name field.
  await node(page, 'd-service').click();
  const name = page.locator('.inspector .insp-name');
  await name.fill('Claims service');
  await name.press('Enter');
  await expect(node(page, 'd-service')).toContainText('Claims service');
  // A note's text, on the canvas, spans lines (⌘Enter commits).
  await node(page, 'd-note').dblclick();
  const note = page.locator('.canvas-rename.note');
  await note.fill('First\nSecond');
  await note.press(`${mod}+Enter`);
  expect(await fileText(page)).toContain('<content>First\nSecond</content>');
  // Every rename is one undo.
  for (let i = 0; i < 4; i++) await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('documentation and properties are edited in the inspector', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await node(page, 'd-role').click();
  const insp = page.locator('.inspector');
  const doc = insp.getByLabel('Documentation');
  await doc.fill('Plays a part.\nIn claims.');
  await doc.blur();
  expect(await fileText(page)).toContain('<documentation>Plays a part.\nIn claims.</documentation>');
  // Add a property: a draft row commits once it has a key or a value.
  await insp.getByRole('button', { name: 'Add property' }).click();
  await insp.getByLabel('Key of the new property').fill('owner');
  await insp.getByLabel('Value of the new property').fill('Sales & Marketing');
  await insp.getByLabel('Value of the new property').press('Enter');
  await expect(insp.locator('.prop-row')).toHaveCount(1);
  expect(await fileText(page)).toContain('<property key="owner" value="Sales &amp; Marketing"/>');
  await insp.getByRole('button', { name: 'Add property' }).click();
  await insp.getByLabel('Key of the new property').fill('sla');
  await insp.getByLabel('Key of the new property').press('Enter');
  await expect(insp.locator('.prop-row')).toHaveCount(2);
  expect(await fileText(page)).toContain('<property key="sla"/>');
  // Edit a value in place.
  await insp.getByLabel('Value of property 1').fill('Sales');
  await insp.getByLabel('Value of property 1').press('Enter');
  expect(await fileText(page)).toContain('<property key="owner" value="Sales"/>');
  // Reorder with ⌥↓, then by dragging the grip.
  await insp.getByLabel('Key of property 1').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(insp.getByLabel('Key of property 1')).toHaveValue('sla');
  await insp.locator('.prop-row[data-row="1"] .prop-grip').dragTo(insp.locator('.prop-row[data-row="0"]'));
  await expect(insp.getByLabel('Key of property 1')).toHaveValue('owner');
  // Remove.
  await insp.locator('.prop-row[data-row="1"]').hover();
  await insp.getByRole('button', { name: 'Remove property sla' }).click();
  await expect(insp.locator('.prop-row')).toHaveCount(1);
  expect(await fileText(page)).toContain('id="role">\n      <documentation>Plays a part.\nIn claims.</documentation>\n      <property key="owner" value="Sales"/>\n    </element>');
  // The view's own documentation, with nothing selected.
  await page.keyboard.press('Escape');
  await insp.getByLabel('Documentation').fill('All the cases.');
  await insp.getByLabel('Documentation').blur();
  expect(await fileText(page)).toContain('<documentation>All the cases.</documentation>');
});

test('⌫ removes from the view, keeping the concept; undo puts it back', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await node(page, 'd-group').click({ position: { x: 30, y: 8 } });
  await page.keyboard.press('Backspace');
  await expect(node(page, 'd-group')).toHaveCount(0);
  await expect(node(page, 'd-process')).toHaveCount(0, { timeout: 1000 });
  const text = await fileText(page);
  expect(text).not.toContain('id="d-group"');
  expect(text).toContain('id="process"');
  expect(text).not.toContain('id="c-realize"');
  await expect(page.getByRole('button', { name: 'Undo Remove “Claims” from view' })).toBeVisible();
  await page.keyboard.press(`${mod}+z`);
  await expect(node(page, 'd-process')).toHaveCount(1);
  expect(await fileText(page)).toBe(CASES);
});

test('⌘⌫ deletes from the model after a confirmation listing the views', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Function View');
  await node(page, '3732').click();
  await page.keyboard.press(`${mod}+Backspace`);
  const dialog = page.locator('dialog.confirm');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('h2')).toHaveText(/^Delete “.+” from the model\?$/);
  await expect(dialog).toContainText('relationship');
  await expect(dialog.locator('.confirm-list li').first()).toBeVisible();
  // Cancel changes nothing.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await fileText(page)).toBe(ARCHISURANCE);
  await page.keyboard.press(`${mod}+Backspace`);
  await page.locator('dialog.confirm').getByRole('button', { name: 'Delete' }).click();
  await expect(node(page, '3732')).toHaveCount(0);
  const text = await fileText(page);
  expect(text).not.toContain('archimateElement="528"');
  expect(text).not.toMatch(/ id="528"/);
  const stats = await page.evaluate(() => window.__strata.model!()!.summary.stats);
  expect(stats.dangling).toBe(0);
  await expect(page.locator('.app-toast')).toContainText('Deleted');
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('⌫ in the model tree asks to delete the item from the model', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await page.getByRole('tab', { name: 'Model' }).click();
  await node(page, 'd-goal').click(); // reveals it in the tree
  await page.locator('.tree-row[data-id="goal"]').click();
  await page.keyboard.press('Backspace');
  const dialog = page.locator('dialog.confirm');
  await expect(dialog.locator('h2')).toHaveText('Delete “Pay fast” from the model?');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  // Nothing was removed from the view either.
  expect(await fileText(page)).toBe(CASES);
});

test('undo brings forward the view the change was made in', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await node(page, 'd-goal').click();
  await page.keyboard.press('ArrowRight');
  await openView(page, 'Other view');
  await expect(page.locator('.tab.active')).toContainText('Other view');
  await page.getByRole('button', { name: /^Undo Move/ }).click();
  await expect(page.locator('.tab.active')).toContainText('Cases');
  await expect(page.getByRole('button', { name: /^Redo Move/ })).toBeEnabled();
  await page.getByRole('button', { name: /^Redo Move/ }).click();
  expect(changed(CASES, await fileText(page)).added).toHaveLength(1);
});

test('unsaved changes show a dot, ask before closing and are saved with ⌘S as a download', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  await node(page, 'd-goal').click();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.dirty-dot')).toBeVisible();
  await expect(page).toHaveTitle(/^• /);
  // Leaving asks first; Cancel stays.
  await page.getByRole('button', { name: 'Close model and go back to the start screen' }).click();
  const ask = page.locator('dialog.confirm');
  await expect(ask.locator('h2')).toHaveText('Save changes to “Viewer cases”?');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.ws-toolbar')).toBeVisible();
  // ⌘S downloads the bytes the core saves.
  const expected = await fileText(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press(`${mod}+s`)]);
  expect(download.suggestedFilename()).toBe('viewer-cases.archimate');
  const saved = readFileSync(await download.path());
  expect(saved.toString('utf8')).toBe(expected);
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  await expect(page).not.toHaveTitle(/^• /);
  // Undo past the save point is unsaved again; Don't Save leaves without asking twice.
  await page.keyboard.press(`${mod}+z`);
  await expect(page.locator('.dirty-dot')).toBeVisible();
  await page.getByRole('button', { name: 'Close model and go back to the start screen' }).click();
  await page.locator('dialog.confirm').getByRole('button', { name: 'Don’t Save' }).click();
  await expect(page.getByRole('heading', { name: 'Open an ArchiMate model' })).toBeVisible();
});

test('editing actions are in the palette and the context menus', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await node(page, 'd-goal').click({ button: 'right' });
  const menu = page.locator('.ctx-menu');
  for (const item of ['Rename', 'Remove from view', 'Delete from model…']) await expect(menu.getByRole('menuitem', { name: new RegExp(item) })).toBeVisible();
  await menu.getByRole('menuitem', { name: /Remove from view/ }).click();
  await expect(node(page, 'd-goal')).toHaveCount(0);
  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type('undo');
  await expect(page.locator('.palette-item.active')).toContainText('Undo Remove “Pay fast” from view');
  await page.keyboard.press('Enter');
  await expect(node(page, 'd-goal')).toHaveCount(1);
});
