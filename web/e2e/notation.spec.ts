import { open, test, expect } from './helpers';

test('the notation sheet draws every element type and relationship', async ({ page }) => {
  await open(page, '/#/notation');
  const elements = page.locator('#elements [data-type]');
  await expect(elements).toHaveCount(61);
  // One node per type, in the order and with the labels the core reports.
  const types = await page.evaluate(() => window.__strata.metamodel().elements.map((e) => e.name));
  expect(await elements.evaluateAll((els) => els.map((e) => e.getAttribute('data-type')))).toEqual(types);
  await expect(page.locator('#glyphs [data-glyph-tile]')).toHaveCount(61);
  // Every glyph draws something.
  const empty = await page.locator('#glyphs svg[data-glyph]').evaluateAll((svgs) =>
    svgs.filter((s) => (s as SVGSVGElement).getBBox().width === 0).map((s) => s.getAttribute('data-glyph')));
  expect(empty).toEqual([]);

  await expect(page.locator('[data-relationship]')).toHaveCount(11);
  await expect(page.locator('[data-relationship="AccessRelationship"] .rel-variant')).toHaveCount(4);
  await expect(page.locator('[data-relationship="AssociationRelationship"] .rel-variant')).toHaveCount(2);
  await expect(page.locator('[data-relationship="InfluenceRelationship"] .am-rel-label').first()).toHaveText('+');

  for (const shape of ['group', 'note', 'view-reference']) await expect(page.locator(`#shapes [data-shape="${shape}"]`)).toHaveCount(1);
  await expect(page.locator('#shapes .am-junction')).toHaveCount(2);
  await expect(page.locator('#shapes .am-junction.or')).toHaveCount(1);
});

test('the theme toggle switches the sheet between light and dark', async ({ page }) => {
  await open(page, '/#/notation');
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('layer colours keep label contrast at AA and glyphs at 3:1 in both themes', async ({ page }) => {
  await open(page, '/#/notation');
  for (const theme of ['Light', 'Dark']) {
    await page.getByRole('button', { name: theme, exact: true }).click();
    const rows = page.locator('.colour-table tbody tr');
    await expect(rows).toHaveCount(9);
    await expect(rows.first().locator('td').nth(4)).not.toBeEmpty();
    await expect(page.locator('.colour-table td.fail')).toHaveCount(0);
  }
});

// Writes the sheet's screenshots to docs/ for review: STRATA_SCREENSHOTS=1 npm run test:e2e
test('screenshots', async ({ page }) => {
  test.skip(!process.env.STRATA_SCREENSHOTS, 'set STRATA_SCREENSHOTS=1 to write docs/notation-*.png');
  await page.setViewportSize({ width: 1320, height: 1000 });
  await open(page, '/#/notation');
  for (const theme of ['light', 'dark']) {
    await page.getByRole('button', { name: theme === 'light' ? 'Light' : 'Dark', exact: true }).click();
    await page.screenshot({ path: `../docs/notation-${theme}.png`, fullPage: true });
  }
});
