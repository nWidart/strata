import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { choose, expect, mod, node, openFixture, openSample, openView, runFromPalette, test, toastWith } from './helpers';

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export' });

/** A PNG's width and height, from its header. */
function pngSize(bytes: Buffer) {
  expect(bytes.subarray(1, 4).toString()).toBe('PNG');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** A ZIP file's entries, read from its central directory. */
function unzip(bytes: Buffer): Map<string, Buffer> {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    const size = bytes.readUInt32LE(at + 20), nameLen = bytes.readUInt16LE(at + 28), extra = bytes.readUInt16LE(at + 30), comment = bytes.readUInt16LE(at + 32);
    const offset = bytes.readUInt32LE(at + 42);
    const name = bytes.subarray(at + 46, at + 46 + nameLen).toString();
    const data = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
    out.set(name, inflateRawSync(bytes.subarray(data, data + size)));
    at += 46 + nameLen + extra + comment;
  }
  return out;
}

/** Clicks Export and returns the downloaded file's name and bytes. */
async function download(page: Page, start: () => Promise<unknown>) {
  const [d] = await Promise.all([page.waitForEvent('download'), start()]);
  return { name: d.suggestedFilename(), bytes: readFileSync((await d.path())!) };
}

test('Export opens on the view with PNG at 200 %, previews it with its size and downloads it', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  await runFromPalette(page, 'Export…');
  const d = dialog(page);
  await expect(d.getByRole('radio', { name: 'This view' })).toBeChecked();
  await expect(d.getByRole('option', { name: /PNG/ })).toHaveAttribute('aria-selected', 'true');
  await expect(d.getByRole('slider', { name: 'Scale' })).toHaveValue('200');
  await expect(d.getByRole('img', { name: /Preview/ })).toBeVisible();
  await expect(d.getByTestId('export-size')).toHaveText('1660 × 1438 px');
  await expect(d.getByText(/\d+(\.\d)? KB/)).toBeVisible();
  await expect(d.getByText('Downloads Archisurance - Business Process View.png')).toBeVisible();
  const file = await download(page, () => d.getByRole('button', { name: 'Export' }).click());
  expect(file.name).toBe('Archisurance - Business Process View.png');
  expect(pngSize(file.bytes)).toEqual({ width: 1660, height: 1438 });
  await expect(d).toBeHidden();
  await expect(toastWith(page, 'Downloaded “Archisurance - Business Process View.png”')).toBeVisible();
});

/** What a browser makes of an SVG file on its own: parse errors, the root, its text elements,
 *  and what a standalone file must not hold (references to the page's CSS, HTML, unknown ids). */
function inspectSvg(page: Page, text: string) {
  return page.evaluate((svg) => {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const ids = new Set([...doc.querySelectorAll('[id]')].map((e) => e.id));
    const refs = [...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);
    return {
      error: doc.querySelector('parsererror')?.textContent ?? null,
      root: `${doc.documentElement.namespaceURI} ${doc.documentElement.localName}`,
      viewBox: doc.documentElement.getAttribute('viewBox'),
      texts: [...doc.querySelectorAll('text')].map((t) => t.textContent),
      foreign: doc.querySelectorAll('foreignObject, div, span').length,
      css: /var\(|color-mix|oklab|class=/.test(svg),
      dangling: refs.filter((r) => !ids.has(r)),
      fonts: svg.includes('@font-face'),
      images: doc.querySelectorAll('image').length,
    };
  }, text);
}

test('SVG export: a standalone file with its labels as text, fonts embedded on request', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  await runFromPalette(page, 'Export…');
  const d = dialog(page);
  await d.getByRole('option', { name: /SVG/ }).click();
  await expect(d.getByRole('slider', { name: 'Scale' })).toHaveCount(0);
  await expect(d.getByRole('combobox', { name: 'Text' })).toHaveText('Text, selectable and searchable');
  await d.getByRole('combobox', { name: 'Text' }).click();
  await expect(page.locator('.select-popup[data-open]').getByRole('option', { name: /Shapes/ })).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.select-popup[data-open]')).toHaveCount(0);
  await expect(d).toBeVisible();
  await expect(d.getByTestId('export-size')).toHaveText('830 × 719 px');
  const file = await download(page, () => d.getByRole('button', { name: 'Export' }).click());
  expect(file.name).toBe('Archisurance - Business Process View.svg');
  const svg = await inspectSvg(page, file.bytes.toString());
  expect(svg.error).toBeNull();
  expect(svg.root).toBe('http://www.w3.org/2000/svg svg');
  expect(svg.foreign).toBe(0);
  expect(svg.css).toBe(false);
  expect(svg.dangling).toEqual([]);
  expect(svg.fonts).toBe(false);
  // Every label is text, a wrapped one a line per element, as the canvas wraps it.
  expect(svg.texts).toEqual(expect.arrayContaining(['Handle Claim', 'Damage', 'Occured', 'Customer File', 'create/ update', 'read']));

  // Embed fonts puts Inter in the file.
  await runFromPalette(page, 'Export…');
  await expect(d.getByRole('option', { name: /SVG/ })).toHaveAttribute('aria-selected', 'true');
  await d.getByRole('checkbox', { name: /Embed fonts/ }).check();
  const embedded = await download(page, () => d.getByRole('button', { name: 'Export' }).click());
  const withFonts = await inspectSvg(page, embedded.bytes.toString());
  expect(withFonts.fonts).toBe(true);
  expect(withFonts.error).toBeNull();
  expect(embedded.bytes.length).toBeGreaterThan(file.bytes.length + 50_000);
});

test('an object’s image is inside the exported SVG', async ({ page }) => {
  await openFixture(page, 'archi/model_zipped');
  await openView(page, 'View1');
  await runFromPalette(page, 'Export…');
  await dialog(page).getByRole('option', { name: /SVG/ }).click();
  const file = await download(page, () => dialog(page).getByRole('button', { name: 'Export' }).click());
  const svg = await inspectSvg(page, file.bytes.toString());
  expect(svg.images).toBe(2);
  expect(file.bytes.toString()).toContain('href="data:image/png;base64,');
});

test('settings are remembered per model and per format', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  await runFromPalette(page, 'Export…');
  const d = dialog(page);
  await d.getByRole('slider', { name: 'Margin' }).fill('30');
  await choose(d.getByRole('combobox', { name: 'Background' }), 'Transparent');
  await expect(d.getByTestId('export-size')).toHaveText('1740 × 1518 px');
  await d.getByRole('option', { name: /SVG/ }).click();
  // SVG has its own settings, Archi's defaults until changed.
  await expect(d.getByRole('slider', { name: 'Margin' })).toHaveValue('10');
  await choose(d.getByRole('combobox', { name: 'Colours' }), /^The app’s theme/);
  await d.getByRole('button', { name: 'Cancel' }).click();
  await expect(d).toBeHidden();

  // Back after reopening the model: SVG chosen, each format as left.
  await page.evaluate(() => window.__strata.hostEvent!('command', 'close-model'));
  await openSample(page);
  await openView(page, 'Business Process View');
  await runFromPalette(page, 'Export…');
  await expect(d.getByRole('option', { name: /SVG/ })).toHaveAttribute('aria-selected', 'true');
  await expect(d.getByRole('combobox', { name: 'Colours' })).toHaveText(/^The app’s theme/);
  await d.getByRole('option', { name: /PNG/ }).click();
  await expect(d.getByRole('slider', { name: 'Margin' })).toHaveValue('30');
  await expect(d.getByRole('combobox', { name: 'Background' })).toHaveText('Transparent');
  // Arrows move between formats.
  await d.getByRole('option', { name: /PNG/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(d.getByRole('option', { name: /SVG/ })).toHaveAttribute('aria-selected', 'true');
  await expect(d.getByRole('option', { name: /SVG/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(d).toBeHidden();
});

test('the selection exports alone, with what it holds', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  const claim = page.locator('.canvas-surface .react-flow__node', { hasText: /^Handle Claim/ }).first();
  await claim.click({ position: { x: 60, y: 8 } });
  await page.locator('.canvas-surface .react-flow__node', { hasText: /^Damage Occured$/ }).click({ modifiers: ['Shift'] });
  await runFromPalette(page, 'Export…');
  const d = dialog(page);
  await expect(d.getByRole('radio', { name: 'Selection (2)' })).toBeEnabled();
  await d.getByRole('radio', { name: 'Selection (2)' }).click();
  await d.getByRole('slider', { name: 'Scale' }).fill('100');
  const file = await download(page, () => d.getByRole('button', { name: 'Export' }).click());
  expect(file.name).toBe('Archisurance - Business Process View (selection).png');
  // Damage Occured to the end of Handle Claim (which holds four processes), and the margin.
  const box = await page.evaluate(() => {
    const v = window.__strata.model!()!.view(window.__strata.state!()!.active!)!;
    const pick = (name: string) => v.nodes.find((n) => n.name === name)!.absolute;
    const a = pick('Damage Occured'), b = pick('Handle Claim');
    return { width: b.x + b.width - a.x + 20, height: Math.max(a.y + a.height, b.y + b.height) - Math.min(a.y, b.y) + 20 };
  });
  expect(pngSize(file.bytes)).toEqual(box);
});

test('all views export as a ZIP of every view that draws something', async ({ page }) => {
  await openSample(page);
  await runFromPalette(page, 'Export…');
  const d = dialog(page);
  // No view open: This view is not offered.
  await expect(d.getByRole('radio', { name: 'This view' })).toBeDisabled();
  await expect(d.getByRole('radio', { name: 'All views (17)' })).toBeChecked();
  await expect(d.getByRole('listitem')).toHaveCount(17);
  await expect(d.getByText('Downloads Archisurance views (PNG).zip')).toBeVisible();
  await d.getByRole('slider', { name: 'Scale' }).fill('100');
  const png = await download(page, () => d.getByRole('button', { name: 'Export' }).click());
  expect(png.name).toBe('Archisurance views (PNG).zip');
  const entries = unzip(png.bytes);
  expect(entries.size).toBe(17);
  expect([...entries.keys()]).toContain('Business Process View.png');
  for (const bytes of entries.values()) expect(pngSize(bytes).width).toBeGreaterThan(100);
  expect(pngSize(entries.get('Business Process View.png')!)).toEqual({ width: 830, height: 719 });

  await runFromPalette(page, 'Export…');
  await d.getByRole('option', { name: /SVG/ }).click();
  const svg = await download(page, () => d.getByRole('button', { name: 'Export' }).click());
  expect(svg.name).toBe('Archisurance views (SVG).zip');
  const svgs = unzip(svg.bytes);
  expect(svgs.size).toBe(17);
  for (const [name, bytes] of svgs) {
    const parsed = await inspectSvg(page, bytes.toString());
    expect(parsed.error, name).toBeNull();
    expect(parsed.dangling, name).toEqual([]);
    expect(parsed.texts.length, name).toBeGreaterThan(0);
  }
});

test('Export again repeats the last export on the open view without the dialog', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  // The first time, it opens the dialog.
  await page.keyboard.press(`Shift+${mod}+e`);
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('option', { name: /SVG/ }).click();
  await download(page, () => dialog(page).getByRole('button', { name: 'Export' }).click());
  await openView(page, 'Layered View');
  const again = await download(page, () => page.keyboard.press(`Shift+${mod}+e`));
  expect(again.name).toBe('Archisurance - Layered View.svg');
  await expect(dialog(page)).toBeHidden();
});

test('Copy as image puts the view, or the selection, on the clipboard as a PNG', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openSample(page);
  await openView(page, 'Business Process View');
  const read = () => page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const blob = await item.getType('image/png');
    const bitmap = await createImageBitmap(blob);
    return { width: bitmap.width, height: bitmap.height };
  });
  await page.keyboard.press(`Shift+${mod}+c`);
  await expect(toastWith(page, '“Business Process View” copied as an image')).toBeVisible();
  expect(await read()).toEqual({ width: 1660, height: 1438 });
  await page.locator('.canvas-surface .react-flow__node', { hasText: /^Damage Occured$/ }).click();
  await runFromPalette(page, 'Copy as image');
  await expect(toastWith(page, 'The selection copied as an image')).toBeVisible();
  const one = await page.evaluate(() => window.__strata.model!()!.view(window.__strata.state!()!.active!)!.nodes.find((n) => n.name === 'Damage Occured')!.absolute);
  expect(await read()).toEqual({ width: (one.width + 20) * 2, height: (one.height + 20) * 2 });
});

test('a picture too large to draw is refused in the preview and when exported, saying why', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  // An object far away makes the view 6000 px wide: 24,000 px at 400 %.
  await page.evaluate(() => {
    const m = window.__strata.model!()!;
    const v = m.view(window.__strata.state!()!.active!)!;
    m.execute({ type: 'setBounds', items: [{ id: v.nodes.find((n) => n.name === 'Customer')!.id, x: 6000 }] });
  });
  await runFromPalette(page, 'Export…');
  const d = dialog(page);
  await d.getByRole('slider', { name: 'Scale' }).fill('400');
  await expect(d.getByText(/more than can be drawn/)).toBeVisible();
  await d.getByRole('button', { name: 'Export' }).click();
  await expect(d.getByRole('alert')).toContainText('more than can be drawn. Choose a smaller scale. Nothing was saved.');
  await expect(d.getByRole('button', { name: 'Try again' })).toBeVisible();
  await d.getByRole('slider', { name: 'Scale' }).fill('100');
  const file = await download(page, () => d.getByRole('button', { name: 'Try again' }).click());
  expect(pngSize(file.bytes).width).toBeGreaterThan(6000);
});
