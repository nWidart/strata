import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, fileText, fixture, mod, open, openSample, openView, runFromPalette, test } from './helpers';

// Auto-layout (PLAN.md section 12): ELK lays a view out in a worker, and the result reaches the
// file as bounds and bendpoints only, in one undo step.

const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));
const LAYERED = '4056';

/** The open view as the core draws it. */
const view = (page: Page, id: string) => page.evaluate((v) => window.__strata.model!()!.view(v)!, id);
const undoLabel = (page: Page) => page.evaluate(() => window.__strata.model!()!.history().undo);

/** Lines only in `a`, as a multiset difference. */
function only(a: string, b: string) {
  const rest = new Map<string, number>();
  for (const l of b.split('\n')) rest.set(l, (rest.get(l) ?? 0) + 1);
  return a.split('\n').filter((l) => {
    const n = rest.get(l) ?? 0;
    if (n) rest.set(l, n - 1);
    return !n;
  });
}

test('lay out view places every object in ArchiMate layers, in one undo step', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  await runFromPalette(page, 'Lay out view');
  await expect.poll(() => undoLabel(page)).toBe('Lay out “Layered View”');

  const v = await view(page, LAYERED);
  const byId = new Map(v.nodes.map((n) => [n.id, n]));
  // Siblings do not overlap, and every child lies inside its parent.
  for (const a of v.nodes) {
    const p = a.parent ? byId.get(a.parent)!.absolute : null;
    if (p) {
      expect(a.absolute.x).toBeGreaterThanOrEqual(p.x);
      expect(a.absolute.y).toBeGreaterThanOrEqual(p.y);
      expect(a.absolute.x + a.absolute.width).toBeLessThanOrEqual(p.x + p.width);
      expect(a.absolute.y + a.absolute.height).toBeLessThanOrEqual(p.y + p.height);
    }
    for (const b of v.nodes) {
      if (a.id >= b.id || a.parent !== b.parent) continue;
      const apart = a.absolute.x + a.absolute.width <= b.absolute.x || b.absolute.x + b.absolute.width <= a.absolute.x
        || a.absolute.y + a.absolute.height <= b.absolute.y || b.absolute.y + b.absolute.height <= a.absolute.y;
      expect(apart, `${a.name} and ${b.name} overlap`).toBe(true);
    }
  }
  // Business above application above technology.
  const layerOf = await page.evaluate(() => Object.fromEntries(window.__strata.metamodel().elements.map((t) => [t.name, t.layer])));
  const ys = (layer: string) => v.nodes.filter((n) => n.kind === 'element' && layerOf[n.type!] === layer).map((n) => n.absolute);
  const bottom = (rs: { y: number; height: number }[]) => Math.max(...rs.map((r) => r.y + r.height));
  const top = (rs: { y: number }[]) => Math.min(...rs.map((r) => r.y));
  expect(bottom(ys('business'))).toBeLessThanOrEqual(top(ys('application')));
  expect(bottom(ys('application'))).toBeLessThanOrEqual(top(ys('technology')));

  // The file changes only on bounds and bendpoint lines (a connection's tag opens to hold its
  // first bendpoint).
  const after = await fileText(page);
  for (const line of [...only(ARCHISURANCE, after), ...only(after, ARCHISURANCE)]) {
    expect(line, line).toMatch(/<bounds |<bendpoint |<\/?sourceConnection/);
  }
  expect(only(after, ARCHISURANCE).some((l) => l.includes('<bendpoint '))).toBe(true);

  // One undo step puts the file back byte for byte; redo lays it out again.
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
  await page.keyboard.press(`${mod}+Shift+z`);
  expect(await fileText(page)).toBe(after);

  // Laying out a laid-out view changes nothing and adds no undo step.
  await page.keyboard.press(`${mod}+Shift+l`);
  await expect(page.locator('.layout-pill')).toHaveCount(0);
  expect(await fileText(page)).toBe(after);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('the canvas menu lays out the view', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 5, y: 5 } });
  await page.getByRole('menu').getByRole('menuitem', { name: 'Lay out view' }).click();
  await expect.poll(() => undoLabel(page)).toBe('Lay out “Layered View”');
});

/** Holds back ELK's worker script until `release` is called, so a layout stays running. */
async function holdElk(page: Page) {
  let release!: () => void;
  const released = new Promise<void>((r) => { release = r; });
  await page.route(/elk-worker[^/]*\.js$/, async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

test('Esc or Cancel stops a layout, and an edit made meanwhile drops its result', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  const release = await holdElk(page);

  await runFromPalette(page, 'Lay out view');
  const pill = page.locator('.layout-pill');
  await expect(pill).toContainText('Laying out…');
  await page.keyboard.press('Escape');
  await expect(pill).toHaveCount(0);

  await runFromPalette(page, 'Lay out view');
  await pill.getByRole('button', { name: 'Cancel' }).click();
  await expect(pill).toHaveCount(0);

  // A layout of a view that changes before ELK answers moves nothing.
  await runFromPalette(page, 'Lay out view');
  await page.evaluate(() => window.__strata.model!()!.execute({ type: 'setBounds', items: [{ id: '4103', x: 30 }] }));
  release();
  await expect(page.getByText('The view changed while it was being laid out, so nothing moved')).toBeVisible();
  await expect(pill).toHaveCount(0);
  expect(await undoLabel(page)).not.toBe('Lay out “Layered View”');
});

// The A1 gate on a dense view (opt-in, it times the machine it runs on):
//   cargo run --release -p strata-cli -- gen --elements 500 --views 1 --density 1.7 --out /tmp/dense.archimate
//   STRATA_PERF_DENSE=/tmp/dense.archimate npm run test:e2e -- layout
test('a dense 500-object view lays out within 5 s without blocking the page', async ({ page }) => {
  const dense = process.env.STRATA_PERF_DENSE;
  test.skip(!dense, 'set STRATA_PERF_DENSE to a dense one-view model to time it');
  test.setTimeout(120_000);
  await open(page);
  await page.evaluate((bytes) => window.__strata.openBytes!('dense.archimate', bytes), [...readFileSync(dense!)]);
  await page.locator('.tree-row[data-kind="view"]').first().click();
  await expect(page.locator('.tab.active')).toBeVisible();
  // Long tasks on the main thread while ELK runs in its worker, until the command is applied;
  // and the core's time to apply it.
  await page.evaluate(() => {
    const w = window as unknown as { longest: number; core: number; applying: boolean };
    Object.assign(w, { longest: 0, core: 0, applying: false });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!w.applying) w.longest = Math.max(w.longest, e.duration);
    }).observe({ type: 'longtask' });
    const m = window.__strata.model!()!;
    const execute = m.execute;
    m.execute = (c) => {
      w.applying = true;
      const t = performance.now();
      try { return execute(c); } finally { w.core = performance.now() - t; }
    };
  });
  const start = Date.now();
  await runFromPalette(page, 'Lay out view');
  // From the first frame showing the pill (starting the layout draws the canvas once).
  await expect(page.locator('.layout-pill')).toBeVisible();
  await page.evaluate(() => { (window as unknown as { longest: number }).longest = 0; });
  await expect(page.locator('.layout-pill')).toHaveCount(0, { timeout: 60_000 });
  const elapsed = Date.now() - start;
  const { longest, core } = await page.evaluate(() => {
    const w = window as unknown as { longest: number; core: number };
    return { longest: w.longest, core: w.core };
  });
  console.log(`layout: ${elapsed} ms; longest main-thread task while ELK ran: ${Math.round(longest)} ms; core applying it: ${Math.round(core)} ms`);
  expect(await undoLabel(page)).toMatch(/^Lay out/);
  expect(elapsed).toBeLessThan(5_000);
  expect(longest).toBeLessThan(50);
});
