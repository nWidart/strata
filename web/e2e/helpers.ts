import { test as base, expect, type Page } from '@playwright/test';

/** Fails the test on any uncaught page error or console error. */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text());
      });
      await use(errors);
      expect(errors, 'errors in the page').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

/** Opens the app and waits until the core is loaded and the first page is drawn. */
export async function open(page: Page, path = '/') {
  await page.goto(path);
  await page.waitForFunction(() => window.__strata?.ready());
}
