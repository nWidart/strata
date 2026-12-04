import { canvasNodes, expect, open, openSample, openView, test } from './helpers';

test('an object with figure type 1 draws Archi’s alternate figure, and the others their box', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  // 3786 shows the Business Object “Customer File” with type="1": the object figure, no glyph.
  const alternate = page.locator('.react-flow__node[data-id="3786"]');
  await expect(alternate.locator('[data-figure="1"]')).toHaveCount(1);
  await expect(alternate.locator('svg.am-figure[data-figure-type="BusinessObject"]')).toBeVisible();
  await expect(alternate.locator('.am-glyph')).toHaveCount(0);
  await expect(alternate.locator('.dn-label')).toHaveText('Customer File');
  // The figure fills the object, and the box itself draws nothing behind it.
  const box = await alternate.locator('.dn').evaluate((el) => {
    const css = getComputedStyle(el);
    return { background: css.backgroundColor, border: css.borderTopWidth };
  });
  expect(box).toEqual({ background: 'rgba(0, 0, 0, 0)', border: '0px' });
  // Box-form objects carry no alternate figure.
  const boxed = await canvasNodes(page).evaluateAll((nodes) =>
    nodes.filter((n) => n.querySelector('.am-node') && !n.querySelector('[data-figure="1"]')).length);
  expect(boxed).toBeGreaterThan(0);
  await expect(page.locator('.canvas-surface .am-node:not([data-figure="1"]) svg.am-figure')).toHaveCount(0);
});

test('an alternate figure can be selected by clicking anywhere in its box', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  const node = page.locator('.react-flow__node[data-id="3786"]');
  const b = (await node.boundingBox())!;
  // The object figure covers the box; click near a corner, inside the bounds.
  await page.mouse.click(b.x + 3, b.y + b.height - 3);
  await expect(node).toHaveClass(/selected/);
});

test('the notation sheet draws every element but Junction in both forms', async ({ page }) => {
  await open(page, '/#/notation');
  const types = await page.evaluate(() => window.__strata.metamodel().elements.map((e) => e.name).filter((n) => n !== 'Junction'));
  const pairs = page.locator('#figures [data-alt-figure]');
  await expect(pairs).toHaveCount(types.length);
  expect(await pairs.evaluateAll((els) => els.map((e) => e.getAttribute('data-alt-figure')))).toEqual(types);
  await expect(page.locator('#figures [data-preview-figure="1"]')).toHaveCount(types.length);
  // Every figure but Grouping (an HTML frame) draws something in its SVG.
  const empty = await page.locator('#figures svg.am-figure').evaluateAll((svgs) =>
    svgs.filter((s) => (s as SVGSVGElement).getBBox().width === 0).map((s) => s.getAttribute('data-figure-type')));
  expect(empty).toEqual([]);
  await expect(page.locator('#figures svg.am-figure')).toHaveCount(types.length - 1);
});
