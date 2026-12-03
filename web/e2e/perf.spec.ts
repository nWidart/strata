import { readFileSync } from 'node:fs';
import { expect, open, test } from './helpers';

// The command gate on a large model (POC-PLAN.md §3: under 5 ms per command on the synthetic
// 20 MB model). Opt-in, since it needs the model and times the machine it runs on:
//
//   cargo run --release -p strata-cli -- gen --elements 24000 --views 240 --out /tmp/big.archimate
//   STRATA_PERF_MODEL=/tmp/big.archimate npm run test:e2e -- perf
//
// It prints, per command, the core's time (wasm, JSON in and out) and the time from the key or
// the call to the next frame (the app applying the outcome and React drawing it).

const MODEL = process.env.STRATA_PERF_MODEL;

test.skip(!MODEL, 'set STRATA_PERF_MODEL to a large model to time commands');

test('commands on a large model stay under 5 ms', async ({ page }) => {
  test.setTimeout(180_000);
  const bytes = readFileSync(MODEL!);
  await page.route('**/perf-model.archimate', (route) => route.fulfill({ body: bytes, contentType: 'application/xml' }));
  await open(page);
  await page.evaluate(async () => {
    const res = await fetch('/perf-model.archimate');
    await window.__strata.openBytes!('perf-model.archimate', new Uint8Array(await res.arrayBuffer()) as unknown as number[]);
  });
  await expect(page.locator('.ws-toolbar')).toBeVisible();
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
