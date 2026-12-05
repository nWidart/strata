import type { Page } from '@playwright/test';
import { changed, choose, expect, fileText, fixture, mod, node, openSample, openView, test } from './helpers';

// Editing appearance in the inspector, as Archi's Fill, Line, Font and Text sections do: each
// control changes one attribute (or one `<feature>`) of every selected item in one undo step,
// "Default" removes it, and the canvas draws the result.

const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));

const appearance = (page: Page) => page.getByRole('region', { name: 'Appearance' });

/** The one line of the file that differs from Archisurance. */
async function changedLine(page: Page) {
  const { added } = changed(ARCHISURANCE, await fileText(page));
  return added;
}

test('fill colour, opacity, line width and gradient of an element, and Default', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  // Client, a Business Actor with fillColor="#ff8080".
  await node(page, '4071').click();
  const fill = appearance(page).getByLabel('Fill colour', { exact: true });
  await expect(fill).toHaveValue('#ff8080');
  // A second pick in the same well is a second edit.
  await fill.fill('#123456');
  await expect.poll(() => changedLine(page)).toEqual(['        <child xsi:type="archimate:DiagramObject" id="4071" fillColor="#123456" archimateElement="1337">']);
  await fill.fill('#00c000');
  await expect.poll(() => changedLine(page)).toEqual(['        <child xsi:type="archimate:DiagramObject" id="4071" fillColor="#00c000" archimateElement="1337">']);
  await expect(node(page, '4071').locator('.am-node')).toHaveAttribute('style', /--fill: #00c000/);

  await appearance(page).getByLabel('Opacity', { exact: true }).fill('100');
  await appearance(page).getByLabel('Opacity', { exact: true }).press('Enter');
  await choose(appearance(page).getByLabel('Line width'), 'Heavy');
  await expect.poll(() => changedLine(page)).toEqual(['        <child xsi:type="archimate:DiagramObject" id="4071" lineWidth="3" fillColor="#00c000" alpha="100" archimateElement="1337">']);
  await expect(node(page, '4071').locator('.am-node')).toHaveCSS('border-top-width', '3px');

  // The gradient is a feature, written after the bounds; the alternate figure fills with it.
  await choose(appearance(page).getByLabel('Gradient'), 'Left');
  let text = await fileText(page);
  expect(text).toContain('<feature name="gradient" value="1"/>');
  await expect(node(page, '4071').locator('.am-node')).toHaveAttribute('data-gradient', 'left');
  await page.getByRole('radiogroup', { name: 'Figure' }).getByRole('radio', { name: 'Alternate figure' }).click();
  await expect(node(page, '4071').locator('svg.am-figure linearGradient')).toHaveCount(1);

  // Default removes the fill colour; None removes the gradient's feature.
  await appearance(page).getByRole('button', { name: 'Default fill colour' }).click();
  await choose(appearance(page).getByLabel('Gradient'), 'None');
  text = await fileText(page);
  expect(text).not.toContain('<feature name="gradient"');
  expect(changed(ARCHISURANCE, text).added).toEqual(['        <child xsi:type="archimate:DiagramObject" id="4071" lineWidth="3" alpha="100" archimateElement="1337" type="1">']);
  await expect(appearance(page).getByRole('button', { name: 'Default fill colour' })).toBeDisabled();
  // Archi's default Business colour is what the picker starts from.
  await expect(fill).toHaveValue('#ffffb5');

  // Every step undoes on its own, back to the original bytes.
  await page.locator('.canvas-surface').click({ position: { x: 5, y: 5 } });
  for (let i = 0; i < 8; i++) await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
});

test('the controls work from the keyboard: a select, a number stepped by arrows, a checkbox', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  await node(page, '4071').click();
  // A select opens from the keyboard and takes the highlighted option; the canvas's keys stay
  // quiet while its list is open.
  const width = appearance(page).getByLabel('Line width');
  await width.focus();
  await page.keyboard.press('Enter');
  const list = page.locator('.select-popup[data-open]');
  await expect(list.getByRole('option', { name: 'Normal' })).toBeVisible();
  await page.keyboard.press('Delete');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(list).toHaveCount(0);
  await expect(width).toHaveText('Medium');
  await expect(node(page, '4071')).toBeVisible();

  // Arrow keys step a number; leaving the field commits one edit, and Esc puts the value back.
  const opacity = appearance(page).getByLabel('Opacity', { exact: true });
  await opacity.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await expect(opacity).toHaveValue('240');
  await page.keyboard.press('Tab');
  await expect.poll(() => changedLine(page)).toEqual([expect.stringMatching(/id="4071" lineWidth="2" .*alpha="240"/)]);
  await opacity.fill('10');
  await opacity.press('Escape');
  await expect(opacity).toHaveValue('240');
  await expect.poll(() => changedLine(page)).toEqual([expect.stringMatching(/alpha="240"/)]);

  // Space ticks a checkbox.
  const derive = appearance(page).getByRole('checkbox', { name: 'From fill' });
  await derive.focus();
  await page.keyboard.press('Space');
  await expect(derive).not.toBeChecked();
  expect(await fileText(page)).toContain('<feature name="deriveElementLineColor" value="false"/>');

  // Three edits, three undo steps.
  await page.locator('.canvas-surface').click({ position: { x: 5, y: 5 } });
  for (let i = 0; i < 3; i++) await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('the line colour shows once the object stops deriving it from the fill', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Layered View');
  await node(page, '4071').click();
  const line = appearance(page).getByLabel('Line colour', { exact: true });
  const derive = appearance(page).getByRole('checkbox', { name: 'From fill' });
  await expect(derive).toBeChecked();
  await expect(line).toBeDisabled();
  await derive.uncheck();
  expect(await fileText(page)).toContain('<feature name="deriveElementLineColor" value="false"/>');
  await expect(line).toBeEnabled();
  await line.fill('#0000ff');
  await expect(node(page, '4071').locator('.am-node')).toHaveAttribute('style', /--line: #0000ff/);
  await expect.poll(() => changedLine(page)).toContain('        <child xsi:type="archimate:DiagramObject" id="4071" lineColor="#0000ff" fillColor="#ff8080" archimateElement="1337">');
  // Deriving again removes the feature; the line colour stays in the file, not drawn, as in Archi.
  await derive.check();
  const text = await fileText(page);
  expect(text).not.toContain('deriveElementLineColor');
  await expect(node(page, '4071').locator('.am-node')).not.toHaveAttribute('data-line', '');
});

test('several objects change together in one undo step', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  await node(page, '3786').click();
  await node(page, '3787').click({ modifiers: ['Shift'] });
  await appearance(page).getByLabel('Fill colour', { exact: true }).fill('#336699');
  await appearance(page).getByRole('radiogroup', { name: 'Alignment' }).getByRole('radio', { name: 'Left' }).click();
  const text = await fileText(page);
  expect(text.match(/id="378[67]"[^>]*textAlignment="1"[^>]*fillColor="#336699"/g)).toHaveLength(2);
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
});

test('a connection: line colour and width, font and label position', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Function View');
  await page.keyboard.press(`${mod}+1`);
  await page.waitForTimeout(250);
  // Select connection 3757 by clicking on its line.
  const at = await page.evaluate(() => {
    const s = window.__strata;
    const [a, b] = s.model!()!.view(s.state!()!.active!)!.connections.find((c) => c.id === '3757')!.points;
    const path = document.querySelector('.canvas-surface path.am-edge') as SVGPathElement;
    const r = new DOMPoint((a.x * 3 + b.x) / 4, (a.y * 3 + b.y) / 4).matrixTransform(path.getScreenCTM()!);
    return [r.x, r.y] as const;
  });
  await page.mouse.click(...at);
  await expect(page.locator('.react-flow__edge[data-id="3757"]')).toHaveClass(/selected/);
  // No fill or gradient for a line.
  await expect(appearance(page).getByLabel('Fill colour', { exact: true })).toHaveCount(0);
  await expect(appearance(page).getByLabel('Gradient')).toHaveCount(0);
  const position = appearance(page).getByRole('radiogroup', { name: 'Position' });
  await expect(position.getByRole('radio', { name: 'Middle' })).toHaveAttribute('aria-checked', 'true');
  await position.getByRole('radio', { name: 'Source' }).click();
  await appearance(page).getByLabel('Line colour', { exact: true }).fill('#c00000');
  await choose(appearance(page).getByLabel('Line width'), 'Medium');
  await appearance(page).getByRole('button', { name: 'Bold' }).click();
  await expect.poll(async () => (await changedLine(page))[0]).toBe(
    '        <sourceConnection xsi:type="archimate:Connection" id="3757" font="1|Arial|9.0|1|" lineWidth="2" lineColor="#c00000" textPosition="0" source="3732" target="3738" archimateRelationship="1778">',
  );
  await expect(appearance(page).getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.react-flow__edge[data-id="3757"] path.am-edge')).toHaveClass(/explicit-line/);
  // The middle is a connection's default: choosing it removes textPosition.
  await position.getByRole('radio', { name: 'Middle' }).click();
  expect((await changedLine(page))[0]).not.toContain('textPosition');
  await appearance(page).getByRole('button', { name: 'Default font', exact: true }).click();
  await appearance(page).getByRole('button', { name: 'Default line colour' }).click();
  await choose(appearance(page).getByLabel('Line width'), 'Normal');
  expect(await fileText(page)).toBe(ARCHISURANCE);
});
