import { expect, open, openSample, openView, test } from './helpers';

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
    await expect(page.locator('.inspector .insp-head h2')).toHaveText('Handle Claim');
    await page.getByRole('tab', { name: 'Model' }).click();
    await page.mouse.move(2, 600);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `../docs/viewer-inspector-${theme}.png` });
    if (theme === 'dark') {
      await page.getByRole('button', { name: 'Paper' }).click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: '../docs/viewer-paper-dark.png' });
    }
  });
}
