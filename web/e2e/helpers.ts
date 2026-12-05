import { readFileSync } from 'node:fs';
import { test as base, expect, type Locator, type Page } from '@playwright/test';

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

/** A fixture's bytes: `archi/Archisurance` or `viewer-cases`. */
export const fixture = (name: string) => [...readFileSync(new URL(`../../fixtures/${name}.archimate`, import.meta.url))];

/** The repository's root folder. */
export const REPO = new URL('../../', import.meta.url).pathname;
/** The bundled starters, as `presets/starters/starters.json` lists them. */
export const STARTERS: { id: string; name: string }[] = JSON.parse(readFileSync(`${REPO}presets/starters/starters.json`, 'utf8'));

/** Imports files into the library through Import…, as if picked in the file dialog. */
export async function importFiles(page: Page, files: { name: string; buffer: Buffer }[]) {
  await page.getByLabel('Import files').setInputFiles(files.map((f) => ({ ...f, mimeType: 'application/xml' })));
}

/** A library card, by its model's name. */
export const card = (page: Page, name: string) =>
  page.locator('.card', { has: page.locator('.card-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });

/** Runs an action from the command palette (⌘K), by the start of its label. */
export async function runFromPalette(page: Page, label: string) {
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole('combobox', { name: 'Search actions' }).fill(label);
  await page.getByRole('option', { name: new RegExp(`^${label}`) }).click();
}

/** Back to the library from an open model. */
export const closeModel = (page: Page) => page.evaluate(() => window.__strata.hostEvent!('command', 'close-model'));

/** Opens the app on the bundled Archisurance sample, from the library. */
export async function openSample(page: Page) {
  await open(page);
  await page.locator('.lib-side').getByRole('button', { name: 'Archisurance', exact: true }).click();
  await expect(page.locator('.ws-toolbar .doc-name')).toHaveText('Archisurance');
}

/** Opens a fixture as if the user had picked it. */
export async function openFixture(page: Page, name: string) {
  await open(page);
  await page.evaluate(([n, bytes]) => window.__strata.openBytes!(n as string, bytes as number[]), [`${name}.archimate`, fixture(name)] as const);
  await expect(page.locator('.ws-toolbar')).toBeVisible();
}

/** Opens a view from the sidebar and waits until every object is drawn. */
export async function openView(page: Page, name: string) {
  await page.locator('.tree-row[data-kind="view"]', { hasText: name }).first().click();
  await expect(page.locator('.tab.active')).toContainText(name);
  await settleCanvas(page);
}

/** Waits until the canvas, if any, stops moving: its transform holds between two reads. */
export async function settleCanvas(page: Page) {
  let last: string | null = null;
  await expect
    .poll(async () => {
      const now = await page.evaluate(() => document.querySelector<HTMLElement>('.canvas-surface .react-flow__viewport')?.style.transform ?? '');
      const held = now === last;
      last = now;
      return held;
    }, { intervals: [50] })
    .toBe(true);
}

/** The bytes the core would save now, as text. */
export const fileText = (page: Page) => page.evaluate(() => new TextDecoder().decode(window.__strata.model!()!.save()));

/** A diagram object or connection on the canvas, by id. */
/** The toast saying `text`; toasts stack, so others may show beside it. */
export const toastWith = (page: Page, text: string) => page.locator('.app-toast', { hasText: text });

export const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

/** Lines that differ between two texts (removed, added), after the common prefix and suffix. */
export function changed(before: string, after: string) {
  const a = before.split('\n'), b = after.split('\n');
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  return { removed: a.slice(pre, a.length - suf), added: b.slice(pre, b.length - suf) };
}

/** Drawn objects and connections on the canvas (anchor nodes excluded). */
export const canvasNodes = (page: Page) => page.locator('.canvas-surface .react-flow__node:not(.react-flow__node-anchor)');
export const canvasEdges = (page: Page) => page.locator('.canvas-surface .react-flow__edge');

/** Presses Enter in the canvas name editor a new element opens, once it has the focus. */
export async function keepName(page: Page) {
  await expect(page.getByRole('main').getByRole('textbox', { name: 'Name' })).toBeFocused();
  await page.keyboard.press('Enter');
}

export const isMac = process.platform === 'darwin';
export const mod = isMac ? 'Meta' : 'Control';

/** Labels on the canvas that wrap inside a word, and labels cut with an ellipsis. A line break
 *  is found where a character's box starts lower than the previous one's; it is inside a word
 *  when neither side is a space or a hyphen/slash, where a line may legally break. */
export function labelReport(page: Page) {
  return page.evaluate(() => {
    const midWord: string[] = [];
    const cut: string[] = [];
    for (const label of document.querySelectorAll<HTMLElement>('.canvas-surface .dn-label')) {
      const text = [...label.querySelector('.dn-flow')!.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
      if (label.dataset.tip) cut.push(label.dataset.tip);
      if (!text?.textContent) continue;
      const s = text.textContent;
      const range = document.createRange();
      let prevTop: number | null = null;
      let prev = -1;
      for (let i = 0; i < s.length; i++) {
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        const r = range.getClientRects()[0];
        if (!r || r.width === 0 || /\s/.test(s[i])) continue;
        if (prevTop !== null && r.top > prevTop + 2) {
          const before = s.slice(prev, i);
          if (!/[\s\-/–]/.test(before)) midWord.push(`${s.slice(0, i)}|${s.slice(i)}`);
        }
        prevTop = r.top;
        prev = i;
      }
    }
    return { midWord, cut };
  });
}

/** The inspector's title: its name field (editable items) or heading (a multiple selection). */
export async function expectInspectorTitle(page: Page, text: string) {
  const head = page.locator('.inspector .insp-head');
  await expect
    .poll(() => head.evaluate((h) => (h.querySelector<HTMLInputElement>('.insp-name')?.value ?? h.querySelector('h2')?.textContent ?? null)))
    .toBe(text);
}

/** Chooses an option in a select (Base UI's: a button opening a list, not a native `<select>`). */
export async function choose(select: Locator, option: string | RegExp) {
  await select.click();
  await select.page().locator('.select-popup[data-open]').getByRole('option', { name: option, exact: true }).click();
}

/** The options a select offers, in order: opens its list, reads it and closes it again. */
export async function optionsOf(select: Locator) {
  await select.click();
  const popup = select.page().locator('.select-popup[data-open]');
  await expect(popup.getByRole('option').first()).toBeVisible();
  const texts = await popup.getByRole('option').allTextContents();
  await select.page().keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  return texts;
}
