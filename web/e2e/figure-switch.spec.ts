import type { Page } from '@playwright/test';
import { changed, expect, fileText, fixture, mod, node, openSample, openView, test } from './helpers';

// Choosing an object's figure in the inspector, as Archi's Figure Type section does: one
// attribute changes in the file, the canvas redraws, and undo gives the original bytes back.

const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));

const figure = (page: Page) => page.getByRole('radiogroup', { name: 'Figure' });

test('the inspector switches an element between its box and its alternate figure', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  // Client, a Business Actor in box form.
  await node(page, '4071').click();
  await expect(figure(page).getByRole('radio', { name: 'Box' })).toHaveAttribute('aria-checked', 'true');
  await figure(page).getByRole('radio', { name: 'Alternate figure' }).click();
  await expect(figure(page).getByRole('radio', { name: 'Alternate figure' })).toHaveAttribute('aria-checked', 'true');
  await expect(node(page, '4071').locator('[data-figure="1"]')).toHaveCount(1);
  expect(changed(ARCHISURANCE, await fileText(page)).added).toEqual(['        <child xsi:type="archimate:DiagramObject" id="4071" fillColor="#ff8080" archimateElement="1337" type="1">']);
  // Arrow keys move the choice back.
  await figure(page).getByRole('radio', { name: 'Alternate figure' }).press('ArrowLeft');
  await expect(figure(page).getByRole('radio', { name: 'Box' })).toHaveAttribute('aria-checked', 'true');
  await expect(figure(page).getByRole('radio', { name: 'Box' })).toBeFocused();
  expect(await fileText(page)).toBe(ARCHISURANCE);
  // Undo both choices: the alternate figure again, then the original bytes.
  await page.locator('.canvas-surface').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press(`${mod}+z`);
  await expect(node(page, '4071').locator('[data-figure="1"]')).toHaveCount(1);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
});

test('several objects of one type switch together; mixed types or a junction offer no figure', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  // 3786 and 3787 are both Business Objects drawn as their alternate figure.
  await node(page, '3786').click();
  await node(page, '3787').click({ modifiers: ['Shift'] });
  await expect(figure(page).getByRole('radio', { name: 'Alternate figure' })).toHaveAttribute('aria-checked', 'true');
  await figure(page).getByRole('radio', { name: 'Box' }).click();
  const text = await fileText(page);
  expect(text.match(/id="378[67]"[^>]*type="1"/g)).toBeNull();
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
  // Add an object of another type: no shared figure to choose.
  const other = await page.evaluate(() => {
    const s = window.__strata;
    const v = s.model!()!.view(s.state!()!.active!)!;
    return v.nodes.find((n) => n.kind === 'element' && n.type !== 'BusinessObject')!.id;
  });
  await node(page, other).click({ modifiers: ['Shift'] });
  await expect(figure(page)).toHaveCount(0);
});
