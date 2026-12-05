import { expect, mod, openSample, openView, test } from './helpers';

// Tooltips are Base UI's, not the native `title`: they show well before the browser's second,
// move at once between neighbours, show on keyboard focus and on disabled buttons, and show
// above a modal dialog without taking its Esc.

test('a tooltip shows soon on hover, at once on the next button, and on focus', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  const tooltip = page.locator('.tooltip');
  const dock = page.locator('.canvas-dock');
  await expect(page.locator('[title]')).toHaveCount(0);

  const started = Date.now();
  await dock.getByRole('button', { name: 'Add note' }).hover();
  await expect(tooltip).toHaveText(/^Add note \(.+\)$/);
  expect(Date.now() - started).toBeLessThan(900);

  // Moving to the neighbour switches without waiting again.
  await dock.getByRole('button', { name: 'Add group' }).hover();
  await expect(tooltip).toHaveText(/^Add group/, { timeout: 200 });

  await page.mouse.move(0, 0);
  await expect(tooltip).toHaveCount(0);

  // Disabled buttons explain themselves too.
  await page.locator('.ws-toolbar').getByRole('button', { name: 'Undo' }).hover();
  await expect(tooltip).toHaveText('Nothing to undo');
  await page.mouse.move(0, 0);

  // Keyboard focus shows it as well.
  await page.locator('.ws-toolbar').getByRole('button', { name: 'Sidebar' }).focus();
  await page.keyboard.press('Tab');
  await expect(tooltip).toHaveText(/^Inspector \(.+\)$/);
});

test('a tooltip inside a modal dialog shows above it', async ({ page }) => {
  await openSample(page);
  await page.keyboard.press(`${mod}+/`);
  const panel = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await panel.getByRole('button', { name: 'Close' }).hover();
  const tooltip = page.locator('.tooltip');
  await expect(tooltip).toHaveText('Close (Esc)');
  // It is in the top layer, opened after the dialog, so above it.
  expect(await tooltip.evaluate((el) => el.closest('[popover]')!.matches(':popover-open'))).toBe(true);
  // Esc closes the dialog at once, tooltip and all.
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page.locator('.tooltip')).toHaveCount(0);
});
