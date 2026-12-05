import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { ViewData } from '../src/model';
import { expect, fileText, fixture, mod, node, open, openSample, openView, runFromPalette, test } from './helpers';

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

/** Siblings do not overlap, and every child lies inside its parent. */
function expectTidy(v: ViewData, what = '') {
  const byId = new Map(v.nodes.map((n) => [n.id, n]));
  for (const a of v.nodes) {
    const p = a.parent ? byId.get(a.parent)!.absolute : null;
    if (p) {
      const inside = a.absolute.x >= p.x && a.absolute.y >= p.y
        && a.absolute.x + a.absolute.width <= p.x + p.width && a.absolute.y + a.absolute.height <= p.y + p.height;
      expect(inside, `${what} ${a.name} ${JSON.stringify(a.absolute)} outside ${JSON.stringify(p)}`).toBe(true);
    }
    for (const b of v.nodes) {
      if (a.id >= b.id || a.parent !== b.parent) continue;
      const apart = a.absolute.x + a.absolute.width <= b.absolute.x || b.absolute.x + b.absolute.width <= a.absolute.x
        || a.absolute.y + a.absolute.height <= b.absolute.y || b.absolute.y + b.absolute.height <= a.absolute.y;
      expect(apart, `${what} ${a.name} and ${b.name} overlap`).toBe(true);
    }
  }
}

test('lay out view places every object in ArchiMate layers, in one undo step', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  await runFromPalette(page, 'Lay out view');
  await expect.poll(() => undoLabel(page)).toBe('Lay out “Layered View”');

  const v = await view(page, LAYERED);
  expectTidy(v);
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

test('a finished layout enables Lay out view again, even when it moved nothing', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  await page.locator('.canvas-surface').hover({ position: { x: 300, y: 300 } });
  // The second layout finds everything in place, so nothing else on the page changes.
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press(`${mod}+Shift+L`);
    await expect(page.locator('.layout-pill')).toHaveCount(0);
    await expect(page.locator('.viewport-pill').getByRole('button', { name: 'Lay out view' })).toBeEnabled();
  }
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

/** Opens the layout options above the viewport pill. */
async function layoutOptions(page: Page) {
  await page.getByRole('button', { name: 'Layout options' }).click();
  return page.getByRole('dialog', { name: 'Layout options' });
}

test('each algorithm lays out the view in one undo step, with the options kept for the model', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  for (const algorithm of ['Tree', 'Organic', 'Grid', 'Layered']) {
    const options = await layoutOptions(page);
    await options.getByRole('button', { name: algorithm, exact: true }).click();
    await options.getByRole('button', { name: 'Lay out view' }).click();
    await expect.poll(() => undoLabel(page), algorithm).toBe('Lay out “Layered View”');
    const v = await view(page, LAYERED);
    expectTidy(v, algorithm);
    // Only the layered algorithm routes lines; the others make them straight.
    const bent = v.connections.filter((c) => c.bendpoints.length > 0).length;
    if (algorithm === 'Layered') expect(bent).toBeGreaterThan(0);
    else expect(bent, algorithm).toBe(0);
    await page.keyboard.press(`${mod}+z`);
    expect(await fileText(page)).toBe(ARCHISURANCE);
  }
  // Straight lines with the layered algorithm: no bendpoints.
  const options = await layoutOptions(page);
  await options.getByRole('button', { name: 'Straight', exact: true }).click();
  await options.getByRole('button', { name: 'Right', exact: true }).click();
  await options.getByRole('button', { name: 'Lay out view' }).click();
  await expect.poll(() => undoLabel(page)).toBe('Lay out “Layered View”');
  expect((await view(page, LAYERED)).connections.every((c) => c.bendpoints.length === 0)).toBe(true);
  // Esc closes the options and gives focus back to their button; Run does not take it back.
  await layoutOptions(page);
  await expect(page.getByRole('dialog', { name: 'Layout options' }).getByRole('button', { name: 'Layered', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Layout options' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Layout options' })).toBeFocused();
  await (await layoutOptions(page)).getByRole('button', { name: 'Lay out view' }).click();
  await expect(page.getByRole('dialog', { name: 'Layout options' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Layout options' })).not.toBeFocused();
  // The options are kept for this model, outside the file.
  const id = await page.evaluate(() => window.__strata.model!()!.summary.id);
  const kept = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), `strata.layout.${id}`);
  expect(kept).toMatchObject({ algorithm: 'layered', direction: 'right', lines: 'straight' });
});

test('lay out selection and lay out contents move only those objects, at their top-left', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  const before = await view(page, LAYERED);
  const box = before.nodes.find((n) => before.nodes.filter((c) => c.parent === n.id).length >= 3)!;
  const inside = before.nodes.filter((c) => c.parent === box.id);
  const corner = (ns: ViewData['nodes']) => ({ x: Math.min(...ns.map((n) => n.absolute.x)), y: Math.min(...ns.map((n) => n.absolute.y)) });
  /** Objects that moved or changed size. */
  const moved = (a: ViewData, b: ViewData) => {
    const old = new Map(a.nodes.map((n) => [n.id, JSON.stringify(n.absolute)]));
    return b.nodes.filter((n) => old.get(n.id) !== JSON.stringify(n.absolute)).map((n) => n.id);
  };
  const within = (ids: string[]) => {
    const set = new Set(ids);
    for (const n of before.nodes) if (n.parent && set.has(n.parent)) set.add(n.id);
    return set;
  };

  // Two children of the container, selected: the pill's button lays out the selection.
  const picked = inside.slice(0, 2).map((n) => n.id);
  await node(page, picked[0]).click();
  await node(page, picked[1]).click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Lay out selection' }).click();
  await expect.poll(() => undoLabel(page)).toBe('Lay out “Layered View”');
  let after = await view(page, LAYERED);
  const allowed = within(picked).add(box.id);
  for (const id of moved(before, after)) expect(allowed.has(id), id).toBe(true);
  expect(corner(after.nodes.filter((n) => picked.includes(n.id)))).toEqual(corner(before.nodes.filter((n) => picked.includes(n.id))));
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);

  // Lay out contents, from the container's menu.
  await page.keyboard.press('Escape');
  await node(page, box.id).click({ button: 'right', position: { x: 4, y: 4 } });
  await page.getByRole('menu').getByRole('menuitem', { name: 'Lay out contents' }).click();
  await expect.poll(() => undoLabel(page)).toBe('Lay out “Layered View”');
  after = await view(page, LAYERED);
  const all = within(inside.map((n) => n.id)).add(box.id);
  expect(moved(before, after).length).toBeGreaterThan(0);
  for (const id of moved(before, after)) expect(all.has(id), id).toBe(true);
  expect(corner(after.nodes.filter((n) => n.parent === box.id))).toEqual(corner(inside));
  expectTidy(after);
});
