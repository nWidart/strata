import type { Page } from '@playwright/test';
import { changed, expect, fileText, fixture, mod, node, openSample, openView, test } from './helpers';

// The alignment tools, Archi's View › Position (GEF's AlignmentAction and MatchSizeAction,
// Archi's DefaultEditPartSizeAction): the last object selected is the primary selection, which
// the others line up with or take the size of. Each tool is one undo step.

const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));

// Actor Cooperation view: 4196 at 850,74 120×60; 4194 at 700,204 120×60; 4195 at 850,204 139×60.

async function runFromPalette(page: Page, label: string) {
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole('combobox', { name: 'Search actions' }).fill(label);
  await page.getByRole('option', { name: new RegExp(`^${label}`) }).click();
}

test('align left lines the selection up with the object selected last', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Actor Cooperation view');
  await node(page, '4196').click();
  await node(page, '4194').click({ modifiers: ['Shift'] });
  await runFromPalette(page, 'Align left');
  expect(changed(ARCHISURANCE, await fileText(page))).toEqual({
    removed: ['        <bounds x="850" y="74" width="120" height="60"/>'],
    added: ['        <bounds x="700" y="74" width="120" height="60"/>'],
  });
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);

  // Selected the other way round, 4196 is the primary: 4194 moves.
  await page.keyboard.press('Escape');
  await node(page, '4194').click();
  await node(page, '4196').click({ modifiers: ['Shift'] });
  await runFromPalette(page, 'Align left');
  expect(changed(ARCHISURANCE, await fileText(page))).toEqual({
    removed: ['        <bounds x="700" y="204" width="120" height="60"/>'],
    added: ['        <bounds x="850" y="204" width="120" height="60"/>'],
  });
});

test('the Position menu matches sizes and restores the default size', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Actor Cooperation view');
  await node(page, '4196').click();
  await node(page, '4195').click({ modifiers: ['Shift'] });
  await node(page, '4195').click({ button: 'right' });
  const menu = page.getByRole('menu');
  await menu.getByRole('menuitem', { name: 'Position' }).hover();
  await menu.getByRole('menuitem', { name: 'Match width' }).click();
  expect(changed(ARCHISURANCE, await fileText(page))).toEqual({
    removed: ['        <bounds x="850" y="74" width="120" height="60"/>'],
    added: ['        <bounds x="850" y="74" width="139" height="60"/>'],
  });

  // Default size: 120 × 55 for both.
  await node(page, '4195').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Position' }).hover();
  await menu.getByRole('menuitem', { name: 'Default size' }).click();
  const after = await fileText(page);
  expect(after).toContain('<bounds x="850" y="74" width="120" height="55"/>');
  expect(after).toContain('<bounds x="850" y="204" width="120" height="55"/>');
  // One undo step each.
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('align is offered for two or more objects in one container', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Actor Cooperation view');
  await node(page, '4196').click();
  await node(page, '4196').click({ button: 'right' });
  const menu = page.getByRole('menu');
  await menu.getByRole('menuitem', { name: 'Position' }).hover();
  await expect(menu.getByRole('menuitem', { name: 'Align left' })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: 'Match width' })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: 'Default size' })).toBeEnabled();
});
