import { canvasEdges, canvasNodes, expect, expectInspectorTitle, labelReport, mod, open, openFixture, openSample, openView, test } from './helpers';

/** Objects and visible connections per Archisurance view (crates/strata-core/tests/queries.rs:
 *  249 objects and 199 connections in all; none is hidden by nesting). */
const ARCHISURANCE: [string, number, number][] = [
  ['Actor Cooperation view', 21, 26],
  ['Application Behaviour View', 10, 7],
  ['Application Cooperation View', 11, 9],
  ['Application Structure View', 8, 3],
  ['Archimate View', 12, 0],
  ['Business Cooperation View', 17, 17],
  ['Business Function View', 10, 19],
  ['Business Process View', 21, 26],
  ['Business Product View', 10, 2],
  ['Goal and Principle View', 12, 0],
  ['Implementation and Installation View', 11, 9],
  ['Information Structure View', 15, 20],
  ['Layered View', 37, 28],
  ['Organisation Structure View', 12, 0],
  ['Organisation Tree View', 13, 12],
  ['Service Realisation View', 10, 12],
  ['Technical Infrastructure View', 19, 9],
];

declare global {
  /** Resolves any CSS colour to `rgb(r, g, b)` by painting it (installed by `installPaint`). */
  function paint(css: string): string;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (globalThis as unknown as { paint(css: string): string }).paint = (css: string) => {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      ctx.fillStyle = '#000';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return `rgb(${r}, ${g}, ${b})`;
    };
  });
});

test('a file that is not a model shows why in the library', async ({ page }) => {
  await open(page);
  await page.evaluate((b) => window.__strata.openBytes!('bad.archimate', b), [...new TextEncoder().encode('<a><b></a>')]);
  await expect(page.locator('.start-error strong')).toHaveText('This file is not valid XML');
  await expect(page.locator('.start-error')).toContainText('does not match');
  await expect(page.locator('.start-error-at')).toHaveText(/^Line 1, column \d+$/);
  await expect(page.locator('.start-error')).toContainText('bad.archimate');
  await expect(page.locator('.start-error')).toContainText('The file was not changed.');
});

test('opening the sample lists its views and offers to pick one', async ({ page }) => {
  await openSample(page);
  await expect(page.locator('.tree-row[data-kind="view"]')).toHaveCount(17);
  await expect(page.locator('.ws-empty.pick h2')).toHaveText('Pick a view');
  await expect(page.locator('.ws-empty.pick')).toContainText('17 views');
  // The inspector is never blank.
  await expect(page.locator('.inspector')).toContainText('Open a view');
  await expect(page.locator('.problems-btn')).toHaveText('No problems');
  await expect(page).toHaveTitle('Archisurance — strata');
});

test('every Archisurance view draws all its objects and connections', async ({ page }) => {
  test.slow();
  await openSample(page);
  for (const [name, nodes, edges] of ARCHISURANCE) {
    await openView(page, name);
    await expect(canvasNodes(page), name).toHaveCount(nodes);
    await expect(canvasEdges(page), name).toHaveCount(edges);
    await expectInspectorTitle(page, name);
  }
  await expect(page.locator('.tab')).toHaveCount(17);
});

test('labels wrap between words only and are cut only when nothing else fits', async ({ page }) => {
  test.slow();
  await openSample(page);
  const cut = new Set<string>();
  for (const [name] of ARCHISURANCE) {
    await openView(page, name);
    await expect(canvasNodes(page).first()).toBeVisible();
    const r = await labelReport(page);
    expect(r.midWord, `${name}: labels broken inside a word`).toEqual([]);
    r.cut.forEach((c) => cut.add(c));
    // xyflow's attribution is not shown (MIT; hideAttribution).
    await expect(page.locator('.react-flow__attribution')).toHaveCount(0);
  }
  // Only the five 20 px interface boxes of the Actor Cooperation view cannot hold their names.
  expect([...cut].sort()).toEqual(['GIM', 'e-mail', 'mail', 'phone']);
  // Narrow boxes keep whole words: "Archisurance" in the Layered View moves below the glyph
  // and is not cut.
  await openView(page, 'Layered View');
  const archisurance = page.locator('.react-flow__node .dn-label', { hasText: /^Archisurance$/ });
  await expect(archisurance).toBeVisible();
  await expect(archisurance).not.toHaveAttribute('data-tip');
  // The check itself sees a mid-word break when one is forced.
  await page.addStyleTag({ content: '.dn-label { overflow-wrap: anywhere !important; font-size: 30px !important; }' });
  expect((await labelReport(page)).midWord.length).toBeGreaterThan(0);
});

test('views draw nesting, explicit colours, groups, notes, references and line styles', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  // Nested objects sit inside their group.
  const group = page.locator('.react-flow__node-group').first();
  const g = (await group.boundingBox())!;
  const child = page.locator('.react-flow__node[data-id="4103"]');
  const c = (await child.boundingBox())!;
  expect(c.x).toBeGreaterThan(g.x);
  expect(c.y).toBeGreaterThan(g.y);
  // Explicit fills are honoured (light theme shows them exactly).
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  const filled = page.locator('.react-flow__node .am-node[data-fill]').first();
  const fill = await filled.evaluate((el) => getComputedStyle(el).getPropertyValue('--fill').trim());
  expect(await filled.evaluate((el) => paint(getComputedStyle(el).backgroundColor))).toBe(hexToRgb(fill));
  // Dashed realization lines with hollow triangles.
  expect(await page.locator('.am-edge.dashed').count()).toBeGreaterThan(0);
  expect(await page.locator('.am-edge.dashed').first().getAttribute('marker-end')).toContain('triangleHollow');

  await openView(page, 'Archimate View');
  await expect(page.locator('.react-flow__node-reference')).toHaveCount(12);
  // Double-clicking a view reference opens the view.
  await page.locator('.react-flow__node-reference', { hasText: 'Business Product View' }).dblclick();
  await expect(page.locator('.tab.active')).toContainText('Business Product View');
});

test('the model tree expands lazily, counts folders and marks unused concepts', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await page.getByRole('tab', { name: 'Model' }).click();
  const business = page.locator('.tree-row[data-id="f-business"]');
  await expect(business.locator('.tree-count')).toHaveText('8');
  await expect(page.locator('.tree-row[data-id="unused"]')).toHaveCount(0);
  await business.click();
  await expect(page.locator('.tree-row[data-id="unused"]')).toHaveClass(/unused/);
  await expect(page.locator('.tree-row[data-id="actor"]')).not.toHaveClass(/unused/);
  // Layer-coloured glyphs.
  await expect(page.locator('.tree-row[data-id="actor"] svg[data-glyph="BusinessActor"]')).toBeVisible();
  // Keyboard: arrows move, Right expands, Enter on a view opens it.
  await page.locator('.tree').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('tab', { name: 'Views' }).click();
  await page.locator('.tree').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(page.locator('.tab.active')).toContainText('Cases');
});

test('tabs open, switch, close and cycle', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  await openView(page, 'Business Process View');
  await openView(page, 'Goal and Principle View');
  await expect(page.locator('.tab')).toHaveCount(3);
  await page.locator('.tab', { hasText: 'Layered View' }).click();
  await expect(page.locator('.tab.active')).toContainText('Layered View');
  await page.locator('.tab', { hasText: 'Business Process View' }).click({ button: 'middle' });
  await expect(page.locator('.tab')).toHaveCount(2);
  await page.getByRole('button', { name: 'Close Layered View' }).click();
  await expect(page.locator('.tab')).toHaveCount(1);
  await expect(page.locator('.tab.active')).toContainText('Goal and Principle View');
});

test('selecting on the canvas fills the inspector and syncs the tree', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await page.locator('.react-flow__node[data-id="d-process"]').click();
  const insp = page.locator('.inspector');
  await expectInspectorTitle(page, 'Handle claim');
  await expect(insp).toContainText('Business Process');
  await expect(insp.getByLabel('Documentation')).toHaveValue('Registers, accepts, valuates and pays a claim.');
  await expect(insp.locator('.prop-row')).toHaveCount(2);
  await expect(insp.locator('.insp-heading', { hasText: 'Relations' })).toContainText('5');
  await expect(insp.locator('.insp-heading', { hasText: 'Appears in' })).toContainText('1');
  // The model tree opens on the selected concept.
  await page.getByRole('tab', { name: 'Model' }).click();
  await expect(page.locator('.tree-row.selected')).toHaveAttribute('data-id', 'process');
  // Following a relation focuses the other end.
  await insp.locator('.insp-link', { hasText: 'Claim service' }).click();
  await expectInspectorTitle(page, 'Claim service');
  await expect(page.locator('.react-flow__node[data-id="d-service"]')).toHaveClass(/selected/);
  // Shift-click adds to the selection.
  await page.locator('.react-flow__node[data-id="d-actor"]').click({ modifiers: ['Shift'] });
  await expectInspectorTitle(page, '2 selected');
  // A connection shows its relationship.
  await page.keyboard.press('Escape');
  await expectInspectorTitle(page, 'Cases');
  // A connection shows its relationship (click on the line, not its bounding box).
  const box = (await page.locator('.react-flow__node[data-id="d-actor"]').boundingBox())!;
  const role = (await page.locator('.react-flow__node[data-id="d-role"]').boundingBox())!;
  await page.mouse.click(box.x + box.width + (role.x - box.x - box.width) * 0.25, box.y + (await assignY(page)));
  await expect(insp).toContainText('Assignment relationship');
  await expect(insp.locator('.insp-ends')).toContainText('Customer');
});

test('selecting in the tree selects on the canvas, and reveal opens a view showing it', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await page.getByRole('tab', { name: 'Model' }).click();
  await page.locator('.tree-row[data-id="f-business"]').click();
  await page.locator('.tree-row[data-id="service"]').click();
  await expectInspectorTitle(page, 'Claim service');
  await page.keyboard.press(`${mod}+Enter`);
  await expect(page.locator('.tab.active')).toContainText('Cases');
  await expect(page.locator('.react-flow__node[data-id="d-service"]')).toHaveClass(/selected/);
  // With the view open, a tree click selects the concept's objects.
  await page.locator('.tree-row[data-id="actor"]').click();
  await expect(page.locator('.react-flow__node[data-id="d-actor"]')).toHaveClass(/selected/);
  await expect(page.locator('.react-flow__node[data-id="d-service"]')).not.toHaveClass(/selected/);
});

test('connections end on connections, nested ones are hidden, junctions are drawn', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await expect(canvasNodes(page)).toHaveCount(17);
  // 16 connections, one hidden by nesting (as Archi hides it).
  await expect(canvasEdges(page)).toHaveCount(15);
  await expect(page.locator('.react-flow__edge[data-id="c-compose"]')).toHaveCount(0);
  await expect(page.locator('.react-flow__node-anchor[data-id="anchor:c-assign"]')).toHaveCount(1);
  await expect(page.locator('.react-flow__edge[data-id="c-assoc"]')).toHaveCount(1);
  await expect(page.locator('.dn-junction.or')).toHaveCount(1);
  await expect(page.locator('.dn-junction:not(.or)')).toHaveCount(1);
  // The influence strength is part of its label; access read draws the arrow at the source.
  await expect(page.locator('.react-flow__edge[data-id="c-influence"] .am-edge-label')).toHaveText('++');
  expect(await page.locator('.react-flow__edge[data-id="c-read"] .am-edge').getAttribute('marker-start')).toContain('arrowSmall');
  // A long name is clipped with an ellipsis and keeps its full text as a tooltip.
  await expect(page.locator('.react-flow__node[data-id="d-function"] .dn-label')).toHaveText(/Claims handling/);
});

test('sketch views are listed and open as not supported yet', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Whiteboard');
  await expect(page.locator('.ws-empty h2')).toHaveText('Sketch views are not supported yet');
  await expect(page.locator('.ws-empty')).toContainText('kept unchanged when you save');
  await openView(page, 'Empty view');
  await expect(page.locator('.empty-canvas h2')).toHaveText('This view is empty');
});

test('problems are counted in the toolbar and listed on demand', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  // Two errors (a Specialization between different types, a dangling reference) and a note
  // (the empty view), which the count leaves out.
  await expect(page.locator('.problems-btn')).toHaveText('2 problems');
  await page.locator('.problems-btn').click();
  await expect(page.locator('.problems-list li')).toHaveCount(3);
  await expect(page.locator('.problems-list')).toContainText('missing-element');
  await page.locator('.problem', { hasText: 'missing-element' }).click();
  await expect(page.locator('.tree-row.cursor')).toHaveAttribute('data-id', 'r-dangling');
});

test('the command palette runs actions', async ({ page }) => {
  await openSample(page);
  await page.keyboard.press(`${mod}+k`);
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  await page.keyboard.type('dark theme');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type('notation');
  await page.keyboard.press('Enter');
  await expect(page.locator('#elements')).toBeVisible();
});

test('⌘P goes to an element or a view by name', async ({ page }) => {
  await openSample(page);
  await page.keyboard.press(`${mod}+p`);
  const dialog = page.getByRole('dialog', { name: 'Go to' });
  await expect(dialog.locator('.palette-item')).toHaveCount(17);
  await page.keyboard.type('layered');
  await expect(dialog.locator('.palette-item').first()).toContainText('Layered View');
  await page.keyboard.press('Enter');
  await expect(page.locator('.tab.active')).toContainText('Layered View');
  await page.keyboard.press(`${mod}+p`);
  await page.keyboard.type('handle claim');
  await page.keyboard.press('Enter');
  await expectInspectorTitle(page, 'Handle Claim');
  // Shown in the open view: selected there.
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
  await expect(page.locator('.tree-row.selected')).toContainText('Handle Claim');
});

test('the palette and Go to move with the arrow keys, wrap, and hand focus on', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  await page.keyboard.press(`${mod}+k`);
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const items = palette.getByRole('option');
  const active = palette.locator('.palette-item.active');
  await expect(active).toHaveCount(1);
  await expect(items.first()).toHaveClass(/active/);
  // ↑ from the first wraps to the last, ↓ comes back; the list keeps the highlight in view.
  await page.keyboard.press('ArrowUp');
  await expect(items.last()).toHaveClass(/active/);
  await expect(items.last()).toBeInViewport();
  await page.keyboard.press('ArrowDown');
  await expect(items.first()).toHaveClass(/active/);
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toHaveClass(/active/);
  // Groups are named for assistive technology.
  await expect(palette.getByRole('group', { name: 'General' })).toBeVisible();
  // ⌘K again closes it.
  await page.keyboard.press(`${mod}+k`);
  await expect(palette).toHaveCount(0);
  // An action that focuses a field keeps the focus there once the palette is gone.
  await page.locator('.react-flow__node', { hasText: 'Handle Claim' }).first().click({ position: { x: 40, y: 8 } });
  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type('rename');
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(page.locator('.canvas-rename')).toBeFocused();
  await page.keyboard.press('Escape');
  // Go to: ⇧↵ opens a view showing the concept; a click on a result goes to it.
  await page.keyboard.press(`${mod}+p`);
  const goto = page.getByRole('dialog', { name: 'Go to' });
  await expect(goto.getByRole('group', { name: 'Views' })).toBeVisible();
  await page.keyboard.type('customer information service');
  await page.keyboard.press('Shift+Enter');
  await expect(goto).toHaveCount(0);
  await expect(page.locator('.tab.active')).not.toContainText('Business Process View');
  await page.keyboard.press(`${mod}+p`);
  await goto.getByRole('option', { name: /Layered View/ }).click();
  await expect(page.locator('.tab.active')).toContainText('Layered View');
});

test('Go to draws only the views in sight of a long list, and the keys reach every one', async ({ page }) => {
  await openSample(page);
  await page.evaluate(() => {
    const m = window.__strata.model!()!;
    for (let i = 0; i < 300; i++) m.execute({ type: 'createView', name: `Bulk view ${String(i).padStart(3, '0')}` });
  });
  await page.keyboard.press(`${mod}+p`);
  const goto = page.getByRole('dialog', { name: 'Go to' });
  const options = goto.getByRole('option');
  await expect(options.first()).toHaveClass(/active/);
  expect(await options.count()).toBeLessThan(60);
  await expect(options.first()).toHaveAttribute('aria-setsize', '317');
  // ↑ from the first wraps to the last view, drawn and in sight.
  await page.keyboard.press('ArrowUp');
  const last = goto.locator('.palette-item.active');
  await expect(last).toHaveAttribute('aria-posinset', '317');
  await expect(last).toBeInViewport();
  await page.keyboard.press('ArrowDown');
  await expect(options.first()).toHaveClass(/active/);
  await expect(options.first()).toBeInViewport();
  // A search starts again at the top, and ↵ opens the result.
  await page.keyboard.type('bulk view 150');
  await expect(options.first()).toContainText('Bulk view 150');
  await page.keyboard.press('Enter');
  await expect(page.locator('.tab.active')).toContainText('Bulk view 150');
});

test('zoom keys fit and reset, and the theme follows the toggle', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  await page.locator('.canvas-surface .react-flow__pane').click();
  await page.keyboard.press(`${mod}+1`);
  await expect(page.locator('.zoom-level')).toHaveText('100%');
  await page.keyboard.press(`${mod}+0`);
  await expect(page.locator('.zoom-level')).not.toHaveText('100%');
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('Paper shows a view light with its exact colours inside the dark theme', async ({ page }) => {
  await openFixture(page, 'viewer-cases');
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await openView(page, 'Cases');
  const service = page.locator('.react-flow__node[data-id="d-service"] .am-node');
  const exact = 'rgb(0, 128, 192)';
  const painted = () => service.evaluate((el) => paint(getComputedStyle(el).backgroundColor));
  // Dark theme darkens the explicit fill...
  await expect.poll(painted).not.toBe(exact);
  await page.getByRole('button', { name: 'Paper' }).click();
  await expect(page.locator('.canvas-surface')).toHaveClass(/paper/);
  // ...Paper shows it exactly, on a light canvas.
  await expect.poll(painted).toBe(exact);
  expect(await page.locator('.canvas-surface').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(248, 250, 252)');
  // Per view: another view stays dark.
  await openView(page, 'Other view');
  await expect(page.locator('.canvas-surface')).not.toHaveClass(/paper/);
});

test('the sidebar and inspector toggle from the keyboard', async ({ page }) => {
  await openSample(page);
  await page.keyboard.press(`${mod}+\\`);
  await expect(page.locator('.sidebar')).toHaveCount(0);
  await page.keyboard.press(`${mod}+i`);
  await expect(page.locator('.inspector')).toHaveCount(0);
  await page.keyboard.press(`${mod}+\\`);
  await page.keyboard.press(`${mod}+i`);
  await expect(page.locator('.sidebar')).toBeVisible();
  await expect(page.locator('.inspector')).toBeVisible();
  await page.getByRole('button', { name: /Close model/ }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
});

/** Screen y of the horizontal Customer → Insurant assignment line. */
async function assignY(page: import('@playwright/test').Page) {
  const r = (await page.locator('.react-flow__edge[data-id="c-assign"] path.am-edge').boundingBox())!;
  const a = (await page.locator('.react-flow__node[data-id="d-actor"]').boundingBox())!;
  return r.y + r.height / 2 - a.y;
}

function hexToRgb(hex: string) {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}
