import type { Page } from '@playwright/test';
import { expect, fileText, fixture, mod, node, openSample, openView, test } from './helpers';

// Copy, cut, paste and duplicate, ported from Archi's CopySnapshot, PasteAction and
// DuplicateCommandHandler: a paste into a view that already shows the copied concepts copies
// them ("Intermediary (copy)"); elsewhere it shows the same concepts. A paste goes 10 px further
// each time, or where the canvas was last pressed. Each is one undo step.

const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));

interface Pasted { id: string; concept: string | null; name: string; x: number; y: number }

/** The objects of the active view, from the model (the canvas renders only those in sight). */
const objects = (page: Page) =>
  page.evaluate(() => {
    const s = window.__strata;
    const v = s.model!()!.view(s.state!()!.active!)!;
    return v.nodes.map((n) => ({ id: n.id, concept: n.concept, name: n.name, x: n.bounds.x, y: n.bounds.y }));
  });

/** The objects the last paste added: the selection after it. */
async function pasted(page: Page): Promise<Pasted[]> {
  const selection = await page.evaluate(() => window.__strata.state!()!.selection);
  return (await objects(page)).filter((o) => selection.includes(o.id));
}

test('copy and paste into the same view copies the concepts, 10 px further each time', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Actor Cooperation view');
  const before = (await objects(page)).length;
  await node(page, '4196').click();
  await page.keyboard.press(`${mod}+c`);
  await page.keyboard.press(`${mod}+v`);
  await expect.poll(async () => (await objects(page)).length).toBe(before + 1);
  const [first] = await pasted(page);
  expect(first).toMatchObject({ name: 'Intermediary (copy)', x: 860, y: 84 });
  expect(first.concept).not.toBe('507');
  await page.keyboard.press(`${mod}+v`);
  const [second] = await pasted(page);
  expect(second).toMatchObject({ name: 'Intermediary (copy)', x: 870, y: 94 });

  // One undo step per paste.
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
  await expect.poll(async () => (await objects(page)).length).toBe(before);
});

test('a paste into another view shows the same concepts, where the canvas was pressed', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Actor Cooperation view');
  await node(page, '4196').click();
  await page.keyboard.press(`${mod}+c`);
  // Archimate View does not show Intermediary.
  await openView(page, 'Archimate View');
  const surface = page.locator('.canvas-surface');
  const box = (await surface.boundingBox())!;
  const at = { x: box.x + box.width - 60, y: box.y + box.height - 60 };
  await page.mouse.click(at.x, at.y);
  const want = await page.evaluate(({ x, y }) => {
    const p = document.querySelector('.react-flow__viewport')!.getBoundingClientRect();
    const scale = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a;
    return { x: Math.round((x - p.left) / scale), y: Math.round((y - p.top) / scale) };
  }, at);
  await page.keyboard.press(`${mod}+v`);
  const [p] = await pasted(page);
  expect(p.concept).toBe('507');
  expect(p.name).toBe('Intermediary');
  expect(Math.abs(p.x - want.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(p.y - want.y)).toBeLessThanOrEqual(1);
  // The model has no new element.
  expect((await fileText(page)).match(/<element /g)!.length).toBe(ARCHISURANCE.match(/<element /g)!.length);
});

test('cut removes the objects from the view and a paste brings them back', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Actor Cooperation view');
  const before = (await objects(page)).length;
  await node(page, '4196').click();
  await page.keyboard.press(`${mod}+x`);
  await expect(node(page, '4196')).toHaveCount(0);
  await expect.poll(async () => (await objects(page)).length).toBe(before - 1);
  // Intermediary is still in the model, and no longer in the view: the paste shows it again.
  await page.keyboard.press(`${mod}+v`);
  const [p] = await pasted(page);
  expect(p).toMatchObject({ concept: '507', name: 'Intermediary', x: 860, y: 84 });
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('the context menu pastes where it was opened', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Actor Cooperation view');
  await node(page, '4196').click({ button: 'right' });
  await page.getByRole('menu').getByRole('menuitem', { name: /^Copy(?! name| id)/ }).click();
  await page.locator('.canvas-surface .react-flow__pane').click({ button: 'right', position: { x: 20, y: 20 } });
  await page.getByRole('menu').getByRole('menuitem', { name: /^Paste/ }).click();
  const [p] = await pasted(page);
  expect(p.name).toBe('Intermediary (copy)');
  // At the press: left of every object of the view.
  expect(p.x).toBeLessThan(200);
});

test('duplicate copies an element or a view, and a duplicated view opens', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Actor Cooperation view');
  // The view, from the palette: Archi's "Duplicate".
  await page.locator('.canvas-surface').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole('combobox', { name: 'Search actions' }).fill('duplicate');
  await page.getByRole('option', { name: /Duplicate “Actor Cooperation view”/ }).click();
  await expect(page.getByRole('tab', { name: /Actor Cooperation view \(copy\)/ })).toBeVisible();
  const copies = await page.evaluate(() => {
    const s = window.__strata;
    const m = s.model!()!;
    const v = m.view(s.state!()!.active!)!;
    return { name: v.name, concepts: v.nodes.map((n) => n.concept).sort(), original: m.view('4165')!.nodes.map((n) => n.concept).sort() };
  });
  expect(copies.name).toBe('Actor Cooperation view (copy)');
  expect(copies.concepts).toEqual(copies.original);

  // An element, with ⌘D: focused in the model tree.
  await openView(page, 'Actor Cooperation view');
  await node(page, '4196').click();
  await page.keyboard.press(`${mod}+d`);
  await expect(page.locator('.sidebar .tree [aria-selected="true"]')).toContainText('Intermediary (copy)');
  // One undo step each.
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('native copy and paste events carry the snapshot, as the desktop Edit menu sends them', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Actor Cooperation view');
  await node(page, '4196').click();
  // The Edit menu's Copy: the snapshot and the names go on the system clipboard.
  const data = await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent('copy', { clipboardData, cancelable: true }));
    return { snapshot: clipboardData.getData('application/x-strata-snapshot'), text: clipboardData.getData('text/plain') };
  });
  expect(data.text).toBe('Intermediary');
  expect(JSON.parse(data.snapshot)).toMatchObject({ origin: { x: 850, y: 74 } });
  // Its Paste, in a fresh page (another window): the snapshot comes from the clipboard.
  await page.reload();
  await openSample(page);
  await openView(page, 'Archimate View');
  await page.locator('.canvas-surface').click({ position: { x: 5, y: 5 } });
  await page.evaluate((snapshot) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('application/x-strata-snapshot', snapshot);
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }));
  }, data.snapshot);
  const [p] = await pasted(page);
  expect(p).toMatchObject({ concept: '507', name: 'Intermediary' });
});
