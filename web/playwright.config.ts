import { defineConfig, devices } from '@playwright/test';

// Set PORT when another checkout's server already uses the default.
const PORT = Number(process.env.PORT) || 5320;

// Serves a production build with `vite preview` (the wasm core is built first); PW_DEV=1 runs the
// dev server instead. Uses Playwright's headless Chromium shell (`npx playwright install chromium`);
// HEADED=1 or --headed shows the browser, and PW_CHANNEL picks another build (CI uses `chromium`).
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Local and agent runs share the machine with other work; CI keeps Playwright's default.
  workers: process.env.CI ? undefined : 2,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    ...devices['Desktop Chrome'],
    channel: process.env.PW_CHANNEL,
    headless: !process.env.HEADED,
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1600, height: 1000 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: process.env.PW_DEV
      ? `npm run dev -- --port ${PORT} --strictPort`
      : `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
