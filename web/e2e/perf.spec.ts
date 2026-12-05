import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { card, expect, fixture, importFiles, open, runFromPalette, test } from './helpers';

// The gates on a large model: under 5 ms per command (PLAN.md §3) and its library card filling
// in without blocking the page (§9, L1), on the synthetic 20 MB model. Opt-in, since they need
// the model and time the machine they run on (CPU=6 also slows the CPU sixfold, to tell close
// timings apart):
//
//   cargo run --release -p strata-cli -- gen --elements 24000 --views 240 --out /tmp/big.archimate
//   STRATA_PERF_MODEL=/tmp/big.archimate npm run test:e2e -- perf
//
// The command gate prints, per command, the core's time (wasm, JSON in and out) and the time from
// the key or the call to the next frame (the app applying the outcome and React drawing it).

const MODEL = process.env.STRATA_PERF_MODEL;

test.skip(!MODEL, 'set STRATA_PERF_MODEL to a large model to time it');

/** Opens the large model in the editor. */
async function openPerfModel(page: Page) {
  const bytes = readFileSync(MODEL!);
  await page.route('**/perf-model.archimate', (route) => route.fulfill({ body: bytes, contentType: 'application/xml' }));
  await open(page);
  await page.evaluate(async () => {
    const res = await fetch('/perf-model.archimate');
    await window.__strata.openBytes!('perf-model.archimate', new Uint8Array(await res.arrayBuffer()) as unknown as number[]);
  });
  await expect(page.locator('.ws-toolbar')).toBeVisible();
  if (process.env.CPU) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU) });
}

test('commands on a large model stay under 5 ms', async ({ page }) => {
  test.setTimeout(180_000);
  await openPerfModel(page);
  // The first view with an element, opened from the sidebar; its first object selected.
  await page.locator('.tree-row[data-kind="view"]').first().click();
  const first = page.locator('.canvas-surface .react-flow__node-element').first();
  await first.click();
  const times = await page.evaluate(async () => {
    const m = window.__strata.model!()!;
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
    const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
    const worst = (v: number[]) => Math.max(...v);
    const out: Record<string, { core: number; coreWorst: number; frame: number; frameWorst: number }> = {};
    const time = async (label: string, n: number, run: (i: number) => void) => {
      const core: number[] = [];
      const total: number[] = [];
      const execute = m.execute;
      m.execute = (c) => {
        const t = performance.now();
        try { return execute(c); } finally { core.push(performance.now() - t); }
      };
      for (let i = 0; i < n; i++) {
        const t = performance.now();
        run(i);
        await frame();
        total.push(performance.now() - t);
        await new Promise((r) => setTimeout(r, 30));
      }
      m.execute = execute;
      out[label] = { core: median(core), coreWorst: worst(core), frame: median(total), frameWorst: worst(total) };
    };
    const key = (key: string, shift = false) => window.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: shift, bubbles: true, cancelable: true }));
    await time('nudge (→)', 20, () => key('ArrowRight'));
    await time('nudge by 1 px (⇧↓)', 20, () => key('ArrowDown', true));
    const s = window.__strata.state!()!;
    const view = m.view(s.active!)!;
    const objectId = s.selection[0];
    const concept = view.nodes.find((n) => n.id === objectId)!.concept!;
    await time('rename', 10, (i) => { m.execute({ type: 'rename', id: concept, name: `Renamed ${i}` }); });
    await time('documentation', 10, (i) => { m.execute({ type: 'setDocumentation', id: concept, text: `Text ${i}` }); });
    await time('create element', 10, (i) => { m.execute({ type: 'createElement', elementType: 'BusinessActor', place: { view: view.id, x: 3000 + 24 * i, y: 3000 } }); });
    const t = performance.now();
    m.problems();
    out['validate (whole model, deferred)'] = { core: performance.now() - t, coreWorst: 0, frame: 0, frameWorst: 0 };
    return out;
  });
  console.log('\n  command                            core ms (median, worst)   to next frame ms (median, worst)');
  for (const [label, t] of Object.entries(times)) {
    console.log(`  ${label.padEnd(34)} ${t.core.toFixed(2).padStart(8)} ${t.coreWorst.toFixed(2).padStart(8)}        ${t.frame.toFixed(1).padStart(8)} ${t.frameWorst.toFixed(1).padStart(8)}`);
  }
  for (const [label, t] of Object.entries(times)) if (!label.startsWith('validate')) expect(t.core, label).toBeLessThan(5);
});

// L1 (PLAN.md §9): a large model's library card fills in from the overview worker while the page
// keeps drawing frames. Imported with a small model, so neither opens.
test('a large model’s card fills in without blocking the page', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page);
  await importFiles(page, [
    { name: 'Large.archimate', buffer: readFileSync(MODEL!) },
    { name: 'Small.archimate', buffer: Buffer.from(fixture('archi/Archisurance')) },
  ]);
  const counts = card(page, 'Large').locator('.card-meta').first();
  await expect(counts).toBeVisible();
  await expect(counts).not.toContainText('elements');
  // From the card showing to its counts, only the worker reads the file: the longest frame.
  await page.evaluate(() => {
    let worst = 0;
    let last = performance.now();
    let running = true;
    const tick = (t: number) => {
      worst = Math.max(worst, t - last);
      last = t;
      if (running) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    (window as unknown as { stopFrames: () => number }).stopFrames = () => { running = false; return worst; };
  });
  const t = Date.now();
  await expect(counts).toContainText('elements', { timeout: 120_000 });
  const worst = await page.evaluate(() => (window as unknown as { stopFrames: () => number }).stopFrames());
  console.log(`large card: filled in after ${Date.now() - t} ms; longest frame meanwhile ${worst.toFixed(1)} ms`);
  expect(worst).toBeLessThan(100);
});

// The sidebar tree with every top-level folder open (about 48,000 rows): opening the largest
// folder, scrolling it one step a frame, and End then Home from the keyboard, each to the frame
// that shows its row.
test('the model tree opens and scrolls fast with every top-level folder open', async ({ page }) => {
  test.setTimeout(180_000);
  await openPerfModel(page);
  await page.getByRole('tab', { name: 'Model' }).click();
  const tree = page.getByRole('tree', { name: 'Model' });
  // The top-level folders: those below the largest opened first, then the largest timed, then
  // those above it, so each one's row is still at the top when it is clicked.
  const folders = await tree.locator('.tree-row[data-kind="folder"]').evaluateAll((rows) =>
    rows.map((r) => ({ id: r.getAttribute('data-id')!, size: Number(r.querySelector('.tree-count')?.textContent ?? 0) })));
  const largest = folders.reduce((a, b, i) => (b.size > folders[a].size ? i : a), 0);
  const twisty = (i: number) => tree.locator(`.tree-row[data-id="${folders[i].id}"] .twisty`);
  for (let i = folders.length - 1; i > largest; i--) if (folders[i].size) await twisty(i).click();
  const opened = await twisty(largest).evaluate(async (el) => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
    const t = performance.now();
    (el as HTMLElement).click();
    await frame();
    return performance.now() - t;
  });
  for (let i = largest - 1; i >= 0; i--) if (folders[i].size) await twisty(i).click();
  const rows = await tree.evaluate((el) => Math.floor((el.firstElementChild as HTMLElement).offsetHeight / 26));

  const worst = await tree.evaluate(async (el) => {
    const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
    let last = await frame();
    let worst = 0;
    for (let i = 0; i < 120; i++) {
      el.scrollTop += 400;
      const t = await frame();
      worst = Math.max(worst, t - last);
      last = t;
    }
    return worst;
  });
  await tree.locator('.tree-row').first().click();
  const keys = await tree.evaluate(async (el) => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
    // Until the frame that shows the row the key moved to.
    const press = async (key: string) => {
      const t = performance.now();
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      await frame();
      while (!el.querySelector('.tree-row.cursor')) await frame();
      return performance.now() - t;
    };
    return { end: await press('End'), home: await press('Home') };
  });
  await expect(tree.locator('.tree-row.cursor')).toBeVisible();
  console.log(`model tree, ${rows.toLocaleString()} rows: largest folder opened in ${opened.toFixed(0)} ms; longest frame scrolling ${worst.toFixed(1)} ms; End ${keys.end.toFixed(1)} ms, Home ${keys.home.toFixed(1)} ms`);
  expect(opened).toBeLessThan(300);
  expect(worst).toBeLessThan(50);
});

// X1 (PLAN.md §10): a matrix of every element against every element opens within 200 ms, and
// scrolls without frames of 50 ms or more.
test('a matrix of all elements opens and scrolls fast on a large model', async ({ page }) => {
  test.setTimeout(180_000);
  await openPerfModel(page);
  await runFromPalette(page, 'New relationship matrix');
  await page.getByRole('button', { name: /^Rows/ }).click();
  await page.locator('.matrix-pop:popover-open').getByRole('button', { name: 'All types' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Columns/ }).click();
  const all = page.locator('.matrix-pop:popover-open').getByRole('button', { name: 'All types' });
  await expect(all).toBeEnabled();

  // From the click to the frame that shows the whole matrix.
  const opened = await all.evaluate(async (button) => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
    const t = performance.now();
    (button as HTMLButtonElement).click();
    while (!document.querySelector('.matrix-count')?.textContent?.startsWith('24,000 × 24,000')) await frame();
    await frame();
    return performance.now() - t;
  });
  await page.keyboard.press('Escape');

  // Scrolling down and right, one step a frame: the longest frame.
  const worst = await page.locator('.matrix-scroll').evaluate(async (el) => {
    const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
    let last = await frame();
    let worst = 0;
    for (let i = 0; i < 120; i++) {
      el.scrollTop += 280;
      el.scrollLeft += 140;
      const t = await frame();
      worst = Math.max(worst, t - last);
      last = t;
    }
    return worst;
  });
  console.log(`matrix 24,000 × 24,000: opened in ${opened.toFixed(0)} ms; longest frame scrolling ${worst.toFixed(1)} ms`);
  expect(opened).toBeLessThan(200);
  expect(worst).toBeLessThan(50);
});

test('the largest view exports as PNG in under 2 s', async ({ page }) => {
  test.setTimeout(180_000);
  await openPerfModel(page);
  // The view with the most objects and connections, opened from Go to.
  const largest = await page.evaluate(() => {
    const m = window.__strata.model!()!;
    let best = { name: '', size: -1 };
    const walk = (folder: string | null) => {
      for (const item of m.folderChildren(folder) ?? []) {
        if (item.kind === 'folder') walk(item.id);
        else if (item.kind === 'view') {
          const v = m.view(item.id)!;
          const size = v.nodes.length + v.connections.length;
          if (size > best.size) best = { name: v.name, size };
        }
      }
    };
    walk(null);
    return best;
  });
  await page.locator('.tree-row[data-kind="view"]', { hasText: largest.name }).first().click();
  await expect(page.locator('.canvas-surface .react-flow__node').first()).toBeVisible();
  await runFromPalette(page, 'Export…');
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await expect(dialog.getByText(/about \d+/)).toBeVisible({ timeout: 30_000 });
  const start = Date.now();
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export' }).click()]);
  const ms = Date.now() - start;
  const size = readFileSync((await download.path())!).length;
  console.log(`“${largest.name}” (${largest.size} objects and connections) exported as a ${Math.round(size / 1024)} KB PNG at 200 % in ${ms} ms`);
  expect(ms).toBeLessThan(2000);
});
