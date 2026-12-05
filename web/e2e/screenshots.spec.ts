import { expect, expectInspectorTitle, fixture, mod, open, openFixture, openSample, openView, runFromPalette, test } from './helpers';

// Writes the viewer's screenshots to docs/ for review: STRATA_SCREENSHOTS=1 npm run test:e2e
test.skip(!process.env.STRATA_SCREENSHOTS, 'set STRATA_SCREENSHOTS=1 to write docs/viewer-*.png');
test.use({ viewport: { width: 1440, height: 900 } });

const VIEWS: [string, string][] = [
  ['Layered View', 'layered'],
  ['Business Process View', 'business-process'],
  ['Actor Cooperation view', 'actor-cooperation'],
];

for (const theme of ['light', 'dark'] as const) {
  test(`screenshots, ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('strata.theme', t), theme);
    await open(page);
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    await page.screenshot({ path: `../docs/viewer-start-${theme}.png` });
    // The library with models in it, one selected.
    await page.getByLabel('Import files').setInputFiles([
      { name: 'Archisurance.archimate', mimeType: 'application/xml', buffer: Buffer.from(fixture('archi/Archisurance')) },
      { name: 'Cases.archimate', mimeType: 'application/xml', buffer: Buffer.from(fixture('viewer-cases')) },
      { name: 'Azure web app.archimate', mimeType: 'application/xml', buffer: Buffer.from(fixture('azure-aks')) },
    ]);
    await expect(page.locator('.card .th-box').first()).toBeVisible();
    await page.locator('.card-open').first().click();
    await page.mouse.move(2, 600);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `../docs/library-${theme}.png` });
    await openSample(page);
    for (const [name, file] of VIEWS) {
      await openView(page, name);
      await page.mouse.move(2, 600); // no hover dimming
      await page.waitForTimeout(400);
      await page.screenshot({ path: `../docs/viewer-${file}-${theme}.png` });
    }
    // The inspector on a selected element with relations and documentation.
    await openView(page, 'Business Process View');
    await page.locator('.react-flow__node', { hasText: 'Handle Claim' }).first().click({ position: { x: 40, y: 8 } });
    await expectInspectorTitle(page, 'Handle Claim');
    await page.getByRole('tab', { name: 'Model' }).click();
    await page.mouse.move(2, 600);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `../docs/viewer-inspector-${theme}.png` });
    // Editing in the inspector: the name, documentation and properties are fields; a new
    // property is being typed.
    const insp = page.locator('.inspector');
    await insp.getByRole('button', { name: 'Add property' }).click();
    await insp.getByLabel('Key of the new property').fill('Owner');
    await insp.getByLabel('Value of the new property').fill('Claims department');
    await insp.getByLabel('Value of the new property').press('Enter');
    await insp.getByRole('button', { name: 'Add property' }).click();
    await insp.getByLabel('Key of the new property').fill('Lead time');
    await insp.getByLabel('Value of the new property').fill('5 working days');
    await insp.getByLabel('Value of the new property').press('Enter');
    await insp.getByRole('button', { name: 'Add property' }).click();
    await insp.getByLabel('Key of the new property').fill('Status');
    await insp.getByLabel('Documentation').scrollIntoViewIfNeeded();
    await page.mouse.move(2, 600);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `../docs/edit-inspector-${theme}.png` });
    await page.keyboard.press('Escape');
    // On the canvas: the selected object's resize handles and its name being edited.
    await page.locator('.react-flow__node', { hasText: 'Handle Claim' }).first().click({ position: { x: 40, y: 8 } });
    await page.keyboard.press('Enter');
    await expect(page.locator('.canvas-rename')).toBeVisible();
    await page.locator('.canvas-rename').fill('Handle insurance claim');
    await page.mouse.move(2, 600); // no hover dimming
    await page.waitForTimeout(300);
    await page.screenshot({ path: `../docs/edit-rename-${theme}.png` });
    await page.locator('.canvas-rename').press('Escape');
    // Delete from model: the confirmation lists what goes with it.
    await page.keyboard.press(`${mod}+Backspace`);
    await expect(page.locator('.modal.confirm')).toBeVisible();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `../docs/edit-delete-${theme}.png` });
    await page.locator('.modal.confirm').getByRole('button', { name: 'Cancel' }).click();
    if (theme === 'dark') {
      await page.getByRole('button', { name: 'Paper' }).click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: '../docs/viewer-paper-dark.png' });
    }
  });
}

// Creating and validating (M4): the dock's type popover, the element picker, a connection being
// dragged (what cannot be related dims), the relationship popover, the problems panel and the
// empty view, in both themes (docs/create-*.png).
for (const theme of ['light', 'dark'] as const) {
  test(`creation screenshots, ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => {
      localStorage.setItem('strata.theme', t);
      localStorage.removeItem('strata.recentTypes');
      localStorage.setItem('strata.lastRelationship', 'ServingRelationship');
    }, theme);
    await openSample(page);
    await openView(page, 'Technical Infrastructure View');
    await page.mouse.move(2, 600);
    await page.waitForTimeout(300);
    const dock = page.getByRole('toolbar', { name: 'Create' });
    await dock.getByRole('button', { name: 'All element types' }).click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `../docs/create-dock-${theme}.png` });
    await page.keyboard.press('Escape');
    // The picker at the pointer, narrowed by "bp".
    const surface = (await page.locator('.canvas-surface').boundingBox())!;
    await page.mouse.move(surface.x + surface.width * 0.72, surface.y + 120);
    await page.keyboard.press('e');
    await page.getByRole('dialog', { name: 'Add element' }).getByRole('combobox').fill('bp');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `../docs/create-picker-${theme}.png` });
    await page.keyboard.press('Escape');
    // Dragging a connection from a node: the groups cannot be related and dim.
    const from = page.locator('.react-flow__node[data-id="3931"]');
    await from.hover();
    const knob = (await from.locator('.dn-connect').boundingBox())!;
    const to = (await page.locator('.react-flow__node[data-id="3902"]').boundingBox())!;
    await page.mouse.move(knob.x + 5, knob.y + 5);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(knob.x + ((to.x + 30 - knob.x) * i) / 10, knob.y + ((to.y + 20 - knob.y) * i) / 10);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `../docs/connect-dimming-${theme}.png` });
    await page.mouse.up();
    const pop = page.getByRole('dialog', { name: 'Choose a relationship' });
    await pop.getByRole('button', { name: /Not allowed by ArchiMate 3\.2/ }).click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `../docs/connect-popover-${theme}.png` });
    await pop.press('Escape');
    // The problems panel on the planted fixture, one problem revealed in its view.
    await openFixture(page, 'problems');
    await page.locator('.problems-btn').click();
    await page.locator('.problem[data-kind="connectionEnds"]').click();
    await page.mouse.move(2, 600);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `../docs/problems-${theme}.png` });
    // An empty view.
    await openFixture(page, 'viewer-cases');
    await openView(page, 'Empty view');
    await page.mouse.move(2, 600);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `../docs/create-empty-view-${theme}.png` });
  });
}

// Appearance editing (Phase 1): gradients, opacity, line width and line colour on boxes and
// alternate figures, with the inspector's Appearance section (docs/appearance-*.png).
for (const theme of ['light', 'dark'] as const) {
  test(`appearance screenshot, ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('strata.theme', t), theme);
    await openSample(page);
    await openView(page, 'Layered View');
    const insp = page.locator('.inspector');
    const pick = async (ids: string[]) => {
      await page.locator('.canvas-surface').click({ position: { x: 5, y: 5 } });
      await page.locator(`.react-flow__node[data-id="${ids[0]}"]`).click();
      for (const id of ids.slice(1)) await page.locator(`.react-flow__node[data-id="${id}"]`).click({ modifiers: ['Shift'] });
    };
    const style = insp.getByRole('region', { name: 'Appearance' });
    // Business: gradients from the top, and the actor's alternate figure with one.
    await pick(['4071', '4072']);
    await style.getByLabel('Gradient').selectOption('Top');
    await pick(['4071']);
    await page.getByRole('radiogroup', { name: 'Figure' }).getByRole('radio', { name: 'Alternate figure' }).click();
    // Application services: half transparent, a heavy line of their own colour.
    await pick(['4103', '4104', '4102']);
    await style.getByLabel('Opacity', { exact: true }).fill('120');
    await style.getByLabel('Opacity', { exact: true }).press('Enter');
    await style.getByRole('checkbox', { name: 'From fill' }).uncheck();
    await style.getByLabel('Line colour', { exact: true }).fill('#004080');
    await style.getByLabel('Line width').selectOption('Heavy');
    // Technology: a gradient from the left on a service's alternate figure.
    await pick(['4123']);
    await style.getByLabel('Gradient').selectOption('Left');
    await page.getByRole('radiogroup', { name: 'Figure' }).getByRole('radio', { name: 'Alternate figure' }).click();
    await pick(['4103']);
    await style.scrollIntoViewIfNeeded();
    await page.mouse.move(2, 600);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `../docs/appearance-${theme}.png` });
  });
}

// Polish (M5): the hero shots (docs/overview-*.png) and the edge states: a file that is not valid
// XML, an Archi 1.x model, picking a view, ⌘P with no match, a sketch view, an archive model's
// images, the keyboard shortcuts and About (docs/polish-*.png), in both themes.
for (const theme of ['light', 'dark'] as const) {
  test(`overview and edge state screenshots, ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('strata.theme', t), theme);
    // The hero: the Layered View, its tree and a selected element in the inspector.
    await openSample(page);
    await page.screenshot({ path: `../docs/polish-pick-view-${theme}.png` });
    await page.keyboard.press(`${mod}+p`);
    await page.keyboard.type('zzq');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `../docs/polish-no-match-${theme}.png` });
    await page.keyboard.press('Escape');
    await openView(page, 'Layered View');
    const customer = await page.evaluate(() => {
      const s = window.__strata.state!()!;
      return window.__strata.model!()!.view(s.active!)!.nodes.find((n) => n.name === 'Handle Claim' && n.kind === 'element')!.id;
    });
    await page.locator(`.react-flow__node[data-id="${customer}"]`).click({ position: { x: 30, y: 8 } });
    await expectInspectorTitle(page, 'Handle Claim');
    await page.getByRole('tab', { name: 'Model' }).click();
    await page.keyboard.press(`${mod}+0`);
    await page.mouse.move(2, 600);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `../docs/overview-${theme}.png` });
    await page.keyboard.press(`${mod}+/`);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `../docs/polish-shortcuts-${theme}.png` });
    await page.keyboard.press('Escape');
    await page.keyboard.press(`${mod}+k`);
    await page.keyboard.type('about strata');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `../docs/polish-about-${theme}.png` });
    await page.keyboard.press('Escape');
    // A sketch view (kept, not drawn) and an archive model's images.
    await openFixture(page, 'viewer-cases');
    await openView(page, 'Whiteboard');
    await page.mouse.move(2, 600);
    await page.screenshot({ path: `../docs/polish-unsupported-${theme}.png` });
    await openFixture(page, 'archi/model_zipped');
    await openView(page, 'View1');
    await page.locator('.react-flow__node').first().click();
    await page.mouse.move(2, 600);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `../docs/polish-archive-${theme}.png` });
    // Refusals in the library: malformed XML with its line and column, an Archi 1.x model.
    await open(page);
    await page.evaluate((b) => window.__strata.openBytes!('Broken.archimate', b), [...new TextEncoder().encode('<?xml version="1.0"?>\n<archimate:model name="x" version="5.0.0">\n  <folder name="Business">\n</archimate:model>\n')]);
    await expect(page.locator('.start-error')).toBeVisible();
    await page.screenshot({ path: `../docs/polish-error-xml-${theme}.png` });
    await page.evaluate((b) => window.__strata.openBytes!('compatibility_test2.archimate', b), fixture('archi/compatibility_test2'));
    await expect(page.locator('.start-error.warn')).toBeVisible();
    await page.screenshot({ path: `../docs/polish-error-old-${theme}.png` });
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`matrix screenshot, ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('strata.theme', t), theme);
    await openSample(page);
    await runFromPalette(page, 'New relationship matrix');
    // Business functions against each other, both ways, one cell selected.
    for (const axis of ['Rows', 'Columns']) {
      await page.getByRole('button', { name: new RegExp(`^${axis}`) }).click();
      const pop = page.locator('.matrix-pop:popover-open');
      await pop.getByRole('button', { name: 'All types' }).click();
      await pop.getByLabel('Business Actor').check();
      await pop.getByLabel('Business Role').check();
      await pop.getByLabel('Business Function').check();
      await page.keyboard.press('Escape');
    }
    await page.getByRole('button', { name: 'Both directions' }).click();
    await page.locator('.matrix-cell').nth(6).click();
    await page.mouse.move(2, 600);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `../docs/matrix-${theme}.png` });
  });
}

// Auto-layout (A2): the Layered View laid out with the default options, the options open above
// the viewport pill.
for (const theme of ['light', 'dark'] as const) {
  test(`layout screenshot, ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('strata.theme', t), theme);
    await openSample(page);
    await openView(page, 'Layered View');
    await runFromPalette(page, 'Lay out view');
    await expect(page.locator('.layout-pill')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.__strata.model!()!.history().undo)).toBe('Lay out “Layered View”');
    await page.getByRole('button', { name: 'Layout options' }).click();
    await page.mouse.move(2, 600);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `../docs/layout-${theme}.png` });
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`export screenshot, ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('strata.theme', t), theme);
    await openSample(page);
    await openView(page, 'Business Process View');
    await runFromPalette(page, 'Export…');
    const dialog = page.getByRole('dialog', { name: 'Export' });
    await expect(dialog.getByText(/\d+(\.\d)? KB/)).toBeVisible();
    await page.mouse.move(2, 600);
    await page.screenshot({ path: `../docs/export-${theme}.png` });
  });
}
