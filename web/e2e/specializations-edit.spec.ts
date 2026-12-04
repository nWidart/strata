import type { Page } from '@playwright/test';
import { changed, expect, fileText, fixture, mod, node, openFixture, openView, test } from './helpers';

// Editing specializations (Phase 2, S2): the inspector's choice and its «specialization» label,
// the manager, specializations as kinds to create, and the problems' repairs. Every edit goes
// through the core, so the file changes only where it must.

/** model.xml as the core would write it now (the specializations fixture is an archive). */
const xml = (page: Page) => page.evaluate(() => new TextDecoder().decode(window.__strata.model!()!.savePlain().xml));
const original = () => fixture('specializations');
const saved = (page: Page) => page.evaluate(() => [...window.__strata.model!()!.save()]);
/** A 1 × 1 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** The specializations of the concept a canvas object shows. */
const specializationsOf = (page: Page, object: string) => page.evaluate((id) => {
  const m = window.__strata.model!()!;
  const view = m.view(window.__strata.state!()!.active!)!;
  const concept = view.nodes.find((n) => n.id === id)!.concept!;
  return m.concept(concept)!.specializations;
}, object);

const undoAll = async (page: Page) => {
  const undo = page.getByRole('button', { name: /^Undo/ });
  while (await undo.isEnabled()) await undo.click();
};

test('the inspector sets one specialization, names a new one and shows it in the label', async ({ page }) => {
  await openFixture(page, 'specializations');
  await openView(page, 'Specializations');
  const before = await xml(page);
  await node(page, 'o-plain').click();
  const select = page.locator('.inspector').getByRole('combobox', { name: 'Specialization' });
  // Only the Node specializations are offered.
  await expect(select.locator('option')).toHaveText(['None', 'Azure Function', 'AKS Cluster', 'Virtual Machine', 'New specialization…']);
  await select.selectOption({ label: 'Virtual Machine' });
  expect(changed(before, await xml(page))).toEqual({
    removed: ['    <element xsi:type="archimate:Node" name="Plain node" id="e-plain"/>'],
    added: ['    <element xsi:type="archimate:Node" name="Plain node" id="e-plain" profiles="p-vm"/>'],
  });

  // A new one, named in place and given to it in one step.
  await select.selectOption({ label: 'New specialization…' });
  const name = page.getByRole('textbox', { name: 'New specialization name' });
  await name.fill('Batch Node');
  await name.press('Enter');
  await expect(select.locator('option:checked')).toHaveText('Batch Node');
  expect(await xml(page)).toMatch(/\n {2}<profile name="Batch Node" id="[^"]+" conceptType="Node"\/>\n<\/archimate:model>/);
  await expect(page.getByRole('button', { name: /^Undo/ })).toHaveAccessibleName('Undo Create specialization “Batch Node”');

  // The «specialization» label, in one click.
  await page.getByLabel('Show «specialization» in the label').check();
  await expect(node(page, 'o-plain').locator('.dn-label')).toHaveText('Plain node «Batch Node»');
  expect(await xml(page)).toContain('<feature name="labelExpression" value="${name}${if:${specialization}: «${specialization}»}"/>');

  // None removes it from the concept; undo walks back to the original bytes.
  await select.selectOption({ label: 'None' });
  await expect(node(page, 'o-plain').locator('.dn-label')).toHaveText('Plain node');
  await undoAll(page);
  expect(await saved(page)).toEqual(original());
});

test('the manager lists, renames and deletes specializations and selects their uses', async ({ page }) => {
  await openFixture(page, 'specializations');
  await openView(page, 'Specializations');
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole('combobox', { name: 'Search actions' }).fill('manage spec');
  await page.keyboard.press('Enter');
  const panel = page.getByRole('region', { name: 'Specializations' });
  await expect(panel.locator('.specs-row')).toHaveCount(6);
  // By layer, then by type.
  await expect(panel.locator('.specs-layer-head')).toHaveText(['Business', 'Application', 'Technology', 'Relationships']);
  await expect(panel.getByRole('group', { name: 'Node' }).locator('.specs-name')).toHaveText(['Azure Function', 'AKS Cluster', 'Virtual Machine']);
  const row = (id: string) => panel.locator(`.specs-row[data-id="${id}"]`);
  await expect(row('p-function').locator('.specs-uses')).toHaveText('3 uses');
  await expect(row('p-unused').locator('.specs-uses')).toHaveText('unused');
  await expect(row('p-function').locator('.specs-image img')).toHaveCount(1);
  // A relationship's specialization has no image to choose.
  await expect(row('p-calls').locator('button.specs-image')).toHaveCount(0);

  // Its uses: the objects showing them in the open view, selected on the canvas.
  await row('p-function').locator('.specs-uses').click();
  await expect.poll(async () => (await page.evaluate(() => window.__strata.state!()!.selection)).sort())
    .toEqual(['o-always', 'o-billing', 'o-custom', 'o-never', 'o-orders']);

  // Renamed in place: one line changes.
  const before = await xml(page);
  await row('p-vm').locator('.specs-name').click();
  const edit = panel.getByRole('textbox', { name: 'Rename Virtual Machine' });
  await edit.fill('VM');
  await edit.press('Enter');
  await expect(row('p-vm').locator('.specs-name')).toHaveText('VM');
  expect(changed(before, await xml(page))).toEqual({
    removed: ['  <profile name="Virtual Machine" id="p-vm" conceptType="Node"/>'],
    added: ['  <profile name="VM" id="p-vm" conceptType="Node"/>'],
  });

  // Deleting a used one lists the concepts that lose it first.
  await row('p-function').getByRole('button', { name: 'Delete Azure Function' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete “Azure Function”?' });
  await expect(dialog.locator('.confirm-name')).toHaveText(['Orders function', 'Billing function', 'Custom image']);
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(row('p-function')).toHaveCount(0);
  expect(await xml(page)).not.toContain('p-function');
  // An unused one goes at once.
  await row('p-unused').getByRole('button', { name: 'Delete Unused' }).click();
  await expect(panel.locator('.specs-row')).toHaveCount(4);
  await undoAll(page);
  expect(await saved(page)).toEqual(original());
});

test('specializations are kinds to create, from the dock, the picker and the palette', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('strata.recentTypes'));
  await openFixture(page, 'specializations');
  await openView(page, 'Specializations');
  const dock = page.getByRole('toolbar', { name: 'Create' });
  const selected = async () => (await page.evaluate(() => window.__strata.state!()!.selection))[0];

  // The dock's popover lists them first, with their images.
  await dock.getByRole('button', { name: 'All element types' }).click();
  const menu = page.getByRole('menu', { name: 'All element types' });
  await expect(menu.getByRole('region', { name: 'Specializations' }).getByRole('menuitem')).toHaveCount(5);
  await menu.getByRole('menuitem', { name: /Azure Function/ }).click();
  await page.keyboard.press('Enter');
  expect(await specializationsOf(page, await selected())).toEqual(['p-function']);
  // Then the dock offers it among the kinds used last.
  await expect(dock.getByRole('button', { name: 'New Azure Function' })).toBeVisible();

  // The picker (E) matches the name or the type, the type muted beside it.
  await page.mouse.move(700, 700);
  await page.keyboard.press('e');
  const picker = page.getByRole('dialog', { name: 'Add element' });
  await picker.getByRole('combobox').fill('aks');
  const first = picker.locator('.picker-item').first();
  await expect(first.locator('.picker-label')).toHaveText('AKS Cluster');
  await expect(first.locator('.picker-meta')).toHaveText('Node');
  await picker.getByRole('combobox').fill('node');
  await expect(picker.locator('.picker-item', { hasText: 'Virtual Machine' })).toHaveCount(1);
  await picker.getByRole('combobox').fill('aks');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  expect(await specializationsOf(page, await selected())).toEqual(['p-aks']);

  // The palette: "New Virtual Machine", its type as the detail.
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole('combobox', { name: 'Search actions' }).fill('new virtual');
  const active = page.locator('.palette-item.active');
  await expect(active.locator('.palette-label')).toHaveText('New Virtual MachineNode');
  await expect(active.locator('.palette-detail')).toHaveText('Node');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  expect(await specializationsOf(page, await selected())).toEqual(['p-vm']);
});

test('problems offer repairs; an image chosen for one saves the plain model as an archive', async ({ page }) => {
  await openFixture(page, 'specialization-problems');
  await page.locator('.problems-btn').click();
  const panel = page.getByRole('region', { name: 'Problems' });
  const fix = (kind: string) => panel.locator('.problem-row', { has: page.locator(`.problem[data-kind="${kind}"]`) }).locator('.problem-fix');
  for (const [kind, label] of [
    ['danglingReference', 'Remove reference'], ['profileType', 'Remove specialization'], ['profileCount', 'Keep first'],
    ['duplicateProfile', 'Merge into one'], ['profileImage', 'Choose image'], ['unusedProfile', 'Delete'],
  ]) await expect(fix(kind)).toHaveText(label);

  await fix('profileCount').click();
  await expect(panel.locator('.problem[data-kind="profileCount"]')).toHaveCount(0);
  expect(await fileText(page)).toContain('<element xsi:type="archimate:Node" name="Two" id="n-two" profiles="p-ok"/>');
  await fix('duplicateProfile').click();
  await expect(panel.locator('.problem[data-kind="duplicateProfile"]')).toHaveCount(0);
  expect(await fileText(page)).not.toContain('p-dup');

  // Choose image: a file, added to the model and given to the specialization.
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), fix('profileImage').click()]);
  await chooser.setFiles({ name: 'Icon.PNG', mimeType: 'image/png', buffer: PNG });
  await expect(panel.locator('.problem[data-kind="profileImage"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__strata.model!()!.savesAsArchive())).toBe(true);
  expect(await xml(page)).toMatch(/id="p-image" imagePath="images\/_[\w-]{22}\.png" conceptType="Node"/);

  // Saved as an archive (a ZIP), and told so once.
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press(`${mod}+s`)]);
  const bytes = await (await download.createReadStream()).toArray();
  expect(Buffer.concat(bytes).subarray(0, 4).toString('latin1')).toBe('PK\x03\x04');
  await expect(page.locator('.app-toast')).toContainText('as an archive (a ZIP with model.xml and its images)');
});
