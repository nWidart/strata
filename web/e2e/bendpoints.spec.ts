import type { Page } from '@playwright/test';
import { changed, expect, fileText, fixture, mod, openSample, openView, settleCanvas, test } from './helpers';

// Editing a connection's bendpoints with Archi's handles: a solid handle on each bendpoint moves
// it, a hollow one in the middle of a segment drags out a new one, and a bendpoint dropped on the
// line through its neighbours is removed. Each drag is one command changing one line of the file.

const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));
type P = { x: number; y: number };

/** The connection's routed points (view coordinates), from the core. */
const route = (page: Page, id: string) =>
  page.evaluate((i) => {
    const s = window.__strata;
    return s.model!()!.view(s.state!()!.active!)!.connections.find((c) => c.id === i)!.points;
  }, id);

/** A view point on screen. Waits for an edge to be drawn: edges re-render briefly after a drag. */
const toScreen = async (page: Page, p: P): Promise<P> =>
  (
    await page.waitForFunction(({ x, y }) => {
      const path = document.querySelector<SVGPathElement>('.canvas-surface path.am-edge');
      const ctm = path?.getScreenCTM();
      if (!ctm) return null;
      const r = new DOMPoint(x, y).matrixTransform(ctm);
      return { x: r.x, y: r.y };
    }, p)
  ).jsonValue();

const handle = (page: Page, id: string, which: string) =>
  page.locator(`.react-flow__edge[data-id="${id}"] .bend-handle[data-bend="${which}"]`);

async function centre(page: Page, id: string, which: string): Promise<P> {
  const b = (await handle(page, id, which).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Drags from one screen point to another in steps, as a pointer would. */
async function drag(page: Page, from: P, to: P, opts: { alt?: boolean } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  if (opts.alt) await page.keyboard.down('Alt');
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
  await page.mouse.up();
  if (opts.alt) await page.keyboard.up('Alt');
}

/** Opens Business Function View at 100% and selects connection 3757 (one bendpoint). */
async function selectConnection(page: Page) {
  await openSample(page);
  await openView(page, 'Business Function View');
  await page.keyboard.press(`${mod}+1`);
  await expect(page.locator('.react-flow__edge[data-id="3757"] path.am-edge')).toBeAttached();
  await settleCanvas(page);
  const [a, b] = await route(page, '3757');
  await page.mouse.click(...(Object.values(await toScreen(page, { x: (a.x * 3 + b.x) / 4, y: (a.y * 3 + b.y) / 4 })) as [number, number]));
  await expect(page.locator('.react-flow__edge[data-id="3757"]')).toHaveClass(/selected/);
}

test('a selected connection shows a handle on each bendpoint and in each segment', async ({ page }) => {
  await selectConnection(page);
  await expect(page.locator('.react-flow__edge[data-id="3757"] .bend-handle.move')).toHaveCount(1);
  await expect(page.locator('.react-flow__edge[data-id="3757"] .bend-handle.create')).toHaveCount(2);
  // Other connections show none.
  await expect(page.locator('.react-flow__edge:not([data-id="3757"]) .bend-handle')).toHaveCount(0);
});

test('dragging a bendpoint snaps it to the grid and changes only its line', async ({ page }) => {
  await selectConnection(page);
  const from = await centre(page, '3757', 'move:0');
  await drag(page, from, { x: from.x + 50, y: from.y + 31 });
  const p = (await route(page, '3757'))[1];
  expect([p.x % 12, p.y % 12]).toEqual([0, 0]);
  const { removed, added } = changed(ARCHISURANCE, await fileText(page));
  expect(removed).toEqual(['          <bendpoint startX="-107" startY="13" endX="109" endY="23"/>']);
  expect(added).toHaveLength(1);
  expect(added[0]).toMatch(/^ {10}<bendpoint startX="-?\d+" startY="-?\d+" endX="-?\d+" endY="-?\d+"\/>$/);
  await expect(page.locator('.react-flow__edge[data-id="3757"] .bend-handle.move')).toHaveCount(1);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('a new bendpoint is dragged out of a segment, and goes when dropped back on the line', async ({ page }) => {
  await selectConnection(page);
  const from = await centre(page, '3757', 'create:0');
  await drag(page, from, { x: from.x, y: from.y - 60 });
  await expect(page.locator('.react-flow__edge[data-id="3757"] .bend-handle.move')).toHaveCount(2);
  const { removed, added } = changed(ARCHISURANCE, await fileText(page));
  expect(removed).toEqual([]);
  expect(added).toHaveLength(1);
  expect(added[0]).toMatch(/^ {10}<bendpoint /);
  // Drop it on the line through its neighbours (the source anchor and the old bendpoint): gone.
  const [a, , b] = await route(page, '3757');
  const onLine = await toScreen(page, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  await drag(page, await centre(page, '3757', 'move:0'), onLine, { alt: true });
  await expect(page.locator('.react-flow__edge[data-id="3757"] .bend-handle.move')).toHaveCount(1);
  expect(await fileText(page)).toBe(ARCHISURANCE);
  // Two entries: undo brings the new bendpoint back, then removes it.
  await page.keyboard.press(`${mod}+z`);
  await expect(page.locator('.react-flow__edge[data-id="3757"] .bend-handle.move')).toHaveCount(2);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('Esc cancels a bendpoint drag', async ({ page }) => {
  await selectConnection(page);
  const before = await route(page, '3757');
  const from = await centre(page, '3757', 'move:0');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 4; i++) await page.mouse.move(from.x + i * 20, from.y + i * 10);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await fileText(page)).toBe(ARCHISURANCE);
  await expect.poll(() => page.locator('.react-flow__edge[data-id="3757"] .bend-handle.move').boundingBox().then((b) => Math.round(b!.x + b!.width / 2)))
    .toBe(Math.round((await toScreen(page, before[1])).x));
});

test('Delete bendpoints in the context menu straightens the connection', async ({ page }) => {
  await selectConnection(page);
  const [a, b] = await route(page, '3757');
  const at = await toScreen(page, { x: (a.x * 3 + b.x) / 4, y: (a.y * 3 + b.y) / 4 });
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete bendpoints' }).click();
  expect(await route(page, '3757')).toHaveLength(2);
  const { removed, added } = changed(ARCHISURANCE, await fileText(page));
  // Left without children, the connection closes itself, as EMF writes it.
  expect(removed).toEqual([
    '        <sourceConnection xsi:type="archimate:Connection" id="3757" source="3732" target="3738" archimateRelationship="1778">',
    '          <bendpoint startX="-107" startY="13" endX="109" endY="23"/>',
    '        </sourceConnection>',
  ]);
  expect(added).toEqual(['        <sourceConnection xsi:type="archimate:Connection" id="3757" source="3732" target="3738" archimateRelationship="1778"/>']);
  await expect(page.locator('.react-flow__edge[data-id="3757"] .bend-handle.move')).toHaveCount(0);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});
