import type { Page } from '@playwright/test';
import { expect, fileText, fixture, mod, node, openFixture, openView, test } from './helpers';

// Reconnecting with Archi's end handles: a selected connection shows a square on each end; dragging
// one onto another object or connection moves that end there, with the relationship's end, in one
// command. What the end may go to is ringed, the rest dims; a drop anywhere else changes nothing.

const CASES = new TextDecoder().decode(new Uint8Array(fixture('viewer-cases')));
type P = { x: number; y: number };

async function openCases(page: Page) {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await page.keyboard.press(`${mod}+1`);
  await page.waitForTimeout(200);
}

/** A screen point on a connection's line that the connection itself is under (not an object or
 *  another connection). */
const onEdge = (page: Page, id: string) =>
  page.evaluate((i) => {
    const el = document.querySelector(`.react-flow__edge[data-id="${CSS.escape(i)}"]`)!;
    const path = el.querySelector('path.am-edge') as SVGPathElement;
    const len = path.getTotalLength();
    for (let k = 1; k < 40; k++) {
      const p = path.getPointAtLength((len * k) / 40);
      const s = new DOMPoint(p.x, p.y).matrixTransform(path.getScreenCTM()!);
      if (document.elementFromPoint(s.x, s.y)?.closest('.react-flow__edge') === el) return { x: s.x, y: s.y };
    }
    throw new Error(`no free point on ${i}`);
  }, id);

const endHandle = (page: Page, id: string, end: 'source' | 'target') =>
  page.locator(`.react-flow__edge[data-id="${id}"] .end-handle[data-end="${end}"]`);

async function select(page: Page, id: string) {
  const p = await onEdge(page, id);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator(`.react-flow__edge[data-id="${id}"]`)).toHaveClass(/selected/);
}

/** Presses an end handle and moves, in steps, to `to`, without releasing. */
async function dragEnd(page: Page, id: string, end: 'source' | 'target', to: P) {
  const b = (await endHandle(page, id, end).boundingBox())!;
  const from = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
}

async function centreOf(page: Page, id: string): Promise<P> {
  const b = (await node(page, id).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

const lastPoint = (page: Page, id: string) =>
  page.evaluate((i) => {
    const s = window.__strata;
    return s.model!()!.view(s.state!()!.active!)!.connections.find((c) => c.id === i)!.points.at(-1)!;
  }, id);

test('a selected connection shows a handle on each end', async ({ page }) => {
  await openCases(page);
  await select(page, 'c-assoc');
  await expect(page.locator('.react-flow__edge[data-id="c-assoc"] .end-handle')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge:not([data-id="c-assoc"]) .end-handle')).toHaveCount(0);
});

test('an association on a relationship moves to another relationship', async ({ page }) => {
  await openCases(page);
  await select(page, 'c-assoc');
  await dragEnd(page, 'c-assoc', 'target', await onEdge(page, 'c-serve'));
  // While dragging: the relationship it may go to is valid, a note is not.
  await expect(page.locator('.react-flow__edge[data-id="c-serve"]')).toHaveAttribute('data-connect', 'valid');
  await expect(node(page, 'd-note')).toHaveAttribute('data-connect', 'invalid');
  await page.mouse.up();
  // Four attributes change: the connection's target, both targets' lists, the relationship's.
  expect(await fileText(page)).toBe(CASES
    .replace('id="r-assoc" source="object" target="r-assign"', 'id="r-assoc" source="object" target="r-serve"')
    .replace('id="c-assign" targetConnections="c-assoc" source', 'id="c-assign" source')
    .replace('id="c-assoc" source="d-object" target="c-assign"', 'id="c-assoc" source="d-object" target="c-serve"')
    .replace('id="c-serve" source', 'id="c-serve" targetConnections="c-assoc" source'));
  // The line now ends on the middle of the serving connection.
  const mid = await page.evaluate(() => {
    const s = window.__strata;
    const pts = s.model!()!.view(s.state!()!.active!)!.connections.find((c) => c.id === 'c-serve')!.points;
    const n = pts.length;
    if (n % 2) return pts[(n - 1) / 2];
    const a = pts[n / 2 - 1], b = pts[n / 2];
    return { x: Math.floor((a.x + b.x) / 2), y: Math.floor((a.y + b.y) / 2) };
  });
  expect(await lastPoint(page, 'c-assoc')).toEqual(mid);
  await expect(page.locator('.react-flow__edge[data-id="c-assoc"]')).toHaveClass(/selected/);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('an association on a relationship moves onto an element', async ({ page }) => {
  await openCases(page);
  await select(page, 'c-assoc');
  await dragEnd(page, 'c-assoc', 'target', await centreOf(page, 'd-goal'));
  await page.mouse.up();
  const text = await fileText(page);
  expect(text).toContain('id="r-assoc" source="object" target="goal"');
  expect(text).toContain('id="c-assoc" source="d-object" target="d-goal"');
  expect(text).toContain('id="d-goal" targetConnections="c-directed c-influence c-assoc"');
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('a drop where the end may not go says why and changes nothing', async ({ page }) => {
  await openCases(page);
  await select(page, 'c-assoc');
  await dragEnd(page, 'c-assoc', 'target', await centreOf(page, 'd-note'));
  await page.mouse.up();
  await expect(page.locator('.toast')).toContainText('Notes take plain connections');
  expect(await fileText(page)).toBe(CASES);
  // On empty canvas, nothing at all.
  const b = (await page.locator('.canvas-surface').boundingBox())!;
  await dragEnd(page, 'c-assoc', 'target', { x: b.x + b.width - 30, y: b.y + 30 });
  await page.mouse.up();
  expect(await fileText(page)).toBe(CASES);
  await expect(page.locator('.canvas-surface')).not.toHaveClass(/connecting/);
});

test('Esc cancels a reconnect', async ({ page }) => {
  await openCases(page);
  await select(page, 'c-assoc');
  await dragEnd(page, 'c-assoc', 'target', await centreOf(page, 'd-goal'));
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await fileText(page)).toBe(CASES);
  await expect(page.locator('.canvas-surface')).not.toHaveClass(/connecting/);
});
