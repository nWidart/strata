import { readFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { choose, expect, mod, open, openView, runFromPalette, settleCanvas, test } from './helpers';

// Every figure kind exported as PNG at 100 % matches the canvas drawing it at 100 %, object by
// object, in Paper colours and in both themes. The model is written here from the metamodel, so
// a new element type is covered without a fixture to update.

// Linux draws the page's text with LCD (coloured) anti-aliasing and an image's in grey; grey on
// both compares the drawing, not the text rasterizer.
test.use({ viewport: { width: 2200, height: 1500 }, launchOptions: { args: ['--disable-lcd-text'] } });

const RELATIONSHIPS = ['Composition', 'Aggregation', 'Assignment', 'Realization', 'Serving', 'Access', 'Influence', 'Triggering', 'Flow', 'Specialization', 'Association'];

const FOLDERS: Record<string, string> = {
  strategy: 'strategy', business: 'business', application: 'application', technology: 'technology', physical: 'technology',
  motivation: 'motivation', implementation: 'implementation_migration', other: 'other',
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** A model with one view: every element type in box form and as its alternate figure, the
 *  special objects (groups, notes, junctions, a grouping, a view reference), explicit colours,
 *  a gradient and fonts, and every relationship's line. */
function notationModel(types: { name: string; label: string; layer: string }[]): string {
  const folders = new Map<string, string[]>();
  const add = (folder: string, xml: string) => folders.set(folder, [...(folders.get(folder) ?? []), xml]);
  const children: string[] = [];
  let id = 0;
  const box = (x: number, y: number, w = 120, h = 55) => `<bounds x="${x}" y="${y}" width="${w}" height="${h}"/>`;
  const plain = types.filter((t) => t.name !== 'Junction' && t.name !== 'Grouping');
  plain.forEach((t, i) => {
    const e = `e${i}`;
    add(FOLDERS[t.layer] ?? 'other', `<element xsi:type="archimate:${t.name}" name="${esc(t.label)}" id="${e}"/>`);
    const x = 20 + (i % 6) * 280, y = 20 + Math.floor(i / 6) * 80;
    children.push(`<child xsi:type="archimate:DiagramObject" id="d${e}" archimateElement="${e}">${box(x, y)}</child>`);
    children.push(`<child xsi:type="archimate:DiagramObject" id="a${e}" type="1" archimateElement="${e}">${box(x + 135, y)}</child>`);
  });
  let y = 40 + Math.ceil(plain.length / 6) * 80;
  add('other', '<element xsi:type="archimate:Junction" id="and"/><element xsi:type="archimate:Junction" id="or" type="or"/><element xsi:type="archimate:Grouping" name="Grouping" id="grouping"/>');
  add('business', '<element xsi:type="archimate:BusinessActor" name="Explicit colours with a gradient" id="styled"/><element xsi:type="archimate:BusinessProcess" name="Bold, left aligned, long enough to wrap over lines" id="bold"/>');
  children.push(
    `<child xsi:type="archimate:DiagramObject" id="dand" archimateElement="and">${box(20, y, 15, 15)}</child>`,
    `<child xsi:type="archimate:DiagramObject" id="dor" archimateElement="or">${box(60, y, 15, 15)}</child>`,
    `<child xsi:type="archimate:DiagramObject" id="dgrouping" archimateElement="grouping">${box(100, y, 200, 100)}</child>`,
    `<child xsi:type="archimate:Group" id="dgroup" name="Group">${box(320, y, 200, 100)}<child xsi:type="archimate:Note" id="dinner">${box(20, 40, 120, 40)}<content>Inside</content></child></child>`,
    `<child xsi:type="archimate:Group" id="dplain" name="Plain group" borderType="1" fillColor="#c0e0ff">${box(540, y, 160, 100)}</child>`,
    `<child xsi:type="archimate:Note" id="dnote" textAlignment="1">${box(720, y, 180, 60)}<content>A note
on two lines</content></child>`,
    `<child xsi:type="archimate:Note" id="drect" borderType="1" fillColor="#e0ffe0">${box(920, y, 120, 60)}<content>Rectangle</content></child>`,
    `<child xsi:type="archimate:Note" id="dnone" borderType="2">${box(1060, y, 120, 60)}<content>No border</content></child>`,
    `<child xsi:type="archimate:DiagramModelReference" id="dref" model="v">${box(1200, y)}</child>`,
    `<child xsi:type="archimate:DiagramObject" id="dstyled" archimateElement="styled" fillColor="#ff8040" lineColor="#800000" fontColor="#002060" gradient="0" deriveElementLineColor="false">${box(1340, y, 140, 60)}</child>`,
    `<child xsi:type="archimate:DiagramObject" id="dbold" archimateElement="bold" textAlignment="1" font="1|Arial|10.0|1|WINDOWS|1|0|0|0|0|0|0|0|0|1|0|0|0|0|Arial">${box(1500, y, 140, 60)}</child>`,
  );
  // Each relationship between two small actors, labelled with its type.
  y += 140;
  RELATIONSHIPS.forEach((r, i) => {
    const x = 20 + i * 150;
    add('business', `<element xsi:type="archimate:BusinessActor" name="${r} from" id="s${i}"/><element xsi:type="archimate:BusinessActor" name="to" id="t${i}"/>`);
    add('relations', `<element xsi:type="archimate:${r}Relationship" name="${r}" id="r${i}" source="s${i}" target="t${i}"/>`);
    children.push(`<child xsi:type="archimate:DiagramObject" id="ds${i}" archimateElement="s${i}">${box(x, y, 120, 45)}<sourceConnection xsi:type="archimate:Connection" id="c${i}" source="ds${i}" target="dt${i}" archimateRelationship="r${i}"/></child>`);
    children.push(`<child xsi:type="archimate:DiagramObject" id="dt${i}" targetConnections="c${i}" archimateElement="t${i}">${box(x, y + 130, 120, 45)}</child>`);
  });
  const folder = (type: string) => `<folder name="${type}" id="f-${type}" type="${type}">${(folders.get(type) ?? []).join('')}</folder>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<archimate:model xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:archimate="http://www.archimatetool.com/archimate" name="Notation" id="m" version="5.0.0">
${['strategy', 'business', 'application', 'technology', 'motivation', 'implementation_migration', 'other', 'relations'].map(folder).join('\n')}
<folder name="Views" id="f-views" type="diagrams"><element xsi:type="archimate:ArchimateDiagramModel" name="Notation" id="v">${children.join('\n')}</element></folder>
</archimate:model>`;
}

/** Per object, the share of its pixels that differ between the exported PNG (laid over the
 *  canvas's background) and the canvas's screenshot, both at 100 %. */
function compare(page: Page, exported: Buffer, shot: Buffer, origin: { x: number; y: number }) {
  return page.evaluate(async ({ png, screen, origin }) => {
    const load = async (b64: string) => createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const [a, b] = await Promise.all([load(png), load(screen)]);
    const pixels = (img: ImageBitmap, under: string | null) => {
      const c = new OffscreenCanvas(img.width, img.height);
      const ctx = c.getContext('2d')!;
      if (under) {
        ctx.fillStyle = under;
        ctx.fillRect(0, 0, img.width, img.height);
      }
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, img.width, img.height);
    };
    const surface = getComputedStyle(document.querySelector('.canvas-surface')!).backgroundColor;
    const pa = pixels(a, surface), pb = pixels(b, null);
    const view = window.__strata.model!()!.view(window.__strata.state!()!.active!)!;
    const differs = (i: number, j: number) =>
      Math.max(Math.abs(pa.data[i] - pb.data[j]), Math.abs(pa.data[i + 1] - pb.data[j + 1]), Math.abs(pa.data[i + 2] - pb.data[j + 2])) > 64;
    /** Differing pixels over an object's box, with the screenshot moved by (dx, dy). */
    const diff = (r: { x: number; y: number; width: number; height: number }, dx: number, dy: number) => {
      let differ = 0, total = 0;
      for (let y = Math.ceil(r.y - origin.y); y < r.y - origin.y + r.height; y++) {
        for (let x = Math.ceil(r.x - origin.x); x < r.x - origin.x + r.width; x++) {
          const bx = x + dx, by = y + dy;
          if (x < 0 || y < 0 || x >= pa.width || y >= pa.height || bx < 0 || by < 0 || bx >= pb.width || by >= pb.height) continue;
          total++;
          if (differs((y * pa.width + x) * 4, (by * pb.width + bx) * 4)) differ++;
        }
      }
      return total ? differ / total : 1;
    };
    // The canvas may sit a pixel off the screenshot's grid: compare where the two line up best.
    const whole = { x: origin.x, y: origin.y, width: pa.width, height: pa.height };
    let best = { dx: 0, dy: 0, d: Infinity };
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
      const d = diff(whole, dx, dy);
      if (d < best.d) best = { dx, dy, d };
    }
    const objects = view.nodes.map((n) => ({ id: n.id, name: n.name || n.type || n.kind, diff: diff(n.absolute, best.dx, best.dy) }));
    return { whole: best.d, objects };
  }, { png: exported.toString('base64'), screen: shot.toString('base64'), origin });
}

const CASES = [
  { theme: 'light', colours: 'paper', paper: false },
  { theme: 'dark', colours: 'paper', paper: true },
  { theme: 'dark', colours: 'theme', paper: false },
] as const;

for (const c of CASES) {
  test(`every figure kind exports as the canvas draws it, ${c.theme} theme, ${c.colours} colours`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('strata.theme', t), c.theme);
    await open(page);
    const types = await page.evaluate(() => window.__strata.metamodel().elements.map((e) => ({ name: e.name as string, label: e.label, layer: e.layer as string })));
    await page.evaluate((xml) => window.__strata.openBytes!('Notation.archimate', [...new TextEncoder().encode(xml)]), notationModel(types));
    await openView(page, 'Notation');
    await page.keyboard.press(`${mod}+\\`);
    await page.keyboard.press(`${mod}+i`);
    if (c.paper) await page.getByRole('button', { name: 'Paper' }).click();

    await runFromPalette(page, 'Export…');
    const dialog = page.getByRole('dialog', { name: 'Export' });
    await dialog.getByRole('slider', { name: 'Scale' }).fill('100');
    await dialog.getByRole('slider', { name: 'Margin' }).fill('0');
    await choose(dialog.getByRole('combobox', { name: 'Background' }), 'Transparent');
    await choose(dialog.getByRole('combobox', { name: 'Colours' }), c.colours === 'paper' ? 'As in the model (Paper)' : /^The app’s theme/);
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export' }).click()]);
    const png = readFileSync((await download.path())!);
    await expect(dialog).toBeHidden();

    // The canvas at 100 %, centred, the view's top left where the export's is.
    await page.keyboard.press(`${mod}+0`);
    await settleCanvas(page);
    await page.keyboard.press(`${mod}+1`);
    await settleCanvas(page);
    await page.mouse.move(1000, 700);
    // Centring can leave the drawing between device pixels; a scroll puts it on them, as the
    // export is.
    for (let i = 0; i < 4; i++) {
      const t = await page.evaluate(() => {
        const m = new DOMMatrix(getComputedStyle(document.querySelector('.canvas-surface .react-flow__viewport')!).transform);
        return { x: m.e, y: m.f };
      });
      const fx = t.x - Math.round(t.x), fy = t.y - Math.round(t.y);
      if (Math.abs(fx) < 0.01 && Math.abs(fy) < 0.01) break;
      await page.mouse.wheel(fx * 2, fy * 2);
      await settleCanvas(page);
    }
    await page.mouse.move(1, 1);
    const origin = await page.evaluate(() => {
      const v = window.__strata.model!()!.view(window.__strata.state!()!.active!)!;
      let x = Infinity, y = Infinity;
      for (const n of v.nodes) { x = Math.min(x, n.absolute.x); y = Math.min(y, n.absolute.y); }
      for (const e of v.connections) for (const p of e.points) { x = Math.min(x, p.x); y = Math.min(y, p.y); }
      return { x, y };
    });
    const size = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    const at = await page.evaluate(({ x, y }) => {
      const r = document.querySelector('.canvas-surface .react-flow__viewport')!.getBoundingClientRect();
      return { x: r.left + x, y: r.top + y };
    }, origin);
    const shot = await page.screenshot({ clip: { ...at, ...size } });
    const report = await compare(page, png, shot, origin);
    // Text and dashes are rasterized a little differently in an image; anything drawn in the
    // wrong place, colour or shape differs by far more.
    const worst = report.objects.filter((r) => r.diff > 0.015).map((r) => `${r.name} (${r.id}): ${(r.diff * 100).toFixed(1)} %`);
    // A failure keeps both pictures in its results, to see it from CI.
    if (worst.length || report.whole >= 0.005) {
      for (const [name, body] of [['export.png', png], ['canvas.png', shot]] as const) {
        writeFileSync(test.info().outputPath(name), body);
        await test.info().attach(name, { path: test.info().outputPath(name), contentType: 'image/png' });
      }
    }
    expect(worst, 'objects whose export differs from the canvas').toEqual([]);
    expect(report.objects.length).toBeGreaterThan(types.length * 2);
    // The connections and their labels too.
    expect(report.whole).toBeLessThan(0.005);
  });
}
