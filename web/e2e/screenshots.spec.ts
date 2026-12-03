import { expect, expectInspectorTitle, mod, open, openFixture, openSample, openView, test } from './helpers';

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
    await expect(page.getByRole('heading', { name: 'Open an ArchiMate model' })).toBeVisible();
    await page.screenshot({ path: `../docs/viewer-start-${theme}.png` });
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
    await expect(page.locator('dialog.confirm')).toBeVisible();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `../docs/edit-delete-${theme}.png` });
    await page.locator('dialog.confirm').getByRole('button', { name: 'Cancel' }).click();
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
