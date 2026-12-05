import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { REPO, STARTERS, card, closeModel, expect, mod, node, open, openView, test } from './helpers';

// New models and starters (Phase 2, S4; the library, PLAN.md §9): the library's New model
// dialog offers Blank (Archi's empty model) and the starter cards; the model is made in the
// folder the library shows, as a copy with new ids as Archi makes a model from a template.
// Archi templates (.architemplate) import the same way, or open unsaved with Open…; and the
// Phase 2 demo script (PLAN.md §7) runs end to end. Each test starts with an empty library.


/** A model file's XML: the file itself, or an archive's model.xml. */
function modelXml(path: string) {
  const bytes = readFileSync(path);
  return bytes[0] === 0x50 && bytes[1] === 0x4b ? execFileSync('unzip', ['-p', path, 'model.xml'], { encoding: 'utf8' }) : bytes.toString('utf8');
}

const ids = (xml: string) => [...xml.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
/** The open model's XML (without its images). */
const xml = (page: Page) => page.evaluate(() => new TextDecoder().decode(window.__strata.model!()!.savePlain().xml));
const docName = (page: Page) => page.locator('.ws-toolbar .doc-name');

/** Lines removed and added between two texts: the longest common subsequence of lines. */
function lineDiff(before: string, after: string) {
  const a = before.split('\n'), b = after.split('\n');
  const n = a.length, m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const removed: string[] = [], added: string[] = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { i++; j++; }
    else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) added.push(b[j++]);
    else removed.push(a[i++]);
  }
  return { removed, added };
}

/** Opens the New model dialog from the library's header. */
async function newModelDialog(page: Page) {
  await page.locator('.lib-actions').getByRole('button', { name: 'New model' }).click();
  const dialog = page.getByRole('dialog', { name: 'New model' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('New model offers Blank and every starter, each with its thumbnail', async ({ page }) => {
  await open(page);
  const dialog = await newModelDialog(page);
  await expect(dialog.locator('.starter-name')).toHaveText(['Blank', ...STARTERS.map((s) => s.name)]);
  await expect(dialog.locator('.starter-desc')).toHaveCount(STARTERS.length + 1);
  // The starters' covers, drawn as the library draws a model's, in layer tints.
  await expect(dialog.locator('.starter-thumb svg.thumb-svg')).toHaveCount(STARTERS.length);
  const fill = await dialog.locator('.th-box[data-k="application"]').first().evaluate((r) => getComputedStyle(r).fill);
  expect(fill).not.toBe('rgb(0, 0, 0)');
  // The sample is not a starter: it stays under Examples.
  await expect(dialog.locator('.starter-name', { hasText: 'Archisurance' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  // ⌘K "New model" opens it too.
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole('combobox', { name: 'Search actions' }).fill('new model');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'New model' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'New model' })).toHaveCount(0);
  // And the desktop's File › New Model, which runs the same action.
  await page.evaluate(() => window.__strata.hostEvent!('command', 'action:file.new'));
  await expect(page.getByRole('dialog', { name: 'New model' })).toBeVisible();
});

test('a new blank model opens its only view, and its name is edited from the toolbar', async ({ page }) => {
  await open(page);
  const dialog = await newModelDialog(page);
  await dialog.locator('.starter', { hasText: 'Blank' }).click();
  // Its one view is open: no "Pick a view" step before the first element.
  await expect(page.locator('.empty-canvas h2')).toHaveText('This view is empty');
  await expect(page.locator('.ws-toolbar .crumb')).toHaveText('Default View');
  // The toolbar's name shows the model in the inspector, where its name is edited.
  await docName(page).click();
  const name = page.locator('.inspector .insp-name');
  await expect(name).toHaveValue('(new model)');
  await name.fill('Claims workflow');
  await name.press('Enter');
  await expect(docName(page)).toHaveText('Claims workflow');
  expect(await xml(page)).toMatch(/<archimate:model [^>]*name="Claims workflow"/);
});

test('Blank is Archi\'s empty model, made in the folder the library shows', async ({ page }) => {
  await open(page);
  // A folder to make it in.
  await page.locator('.lib-actions').getByRole('button', { name: 'New folder' }).click();
  await page.getByLabel('Name').fill('Drafts');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.locator('.nav-tree .nav-item', { hasText: 'Drafts' }).click();
  const dialog = await newModelDialog(page);
  await expect(dialog).toContainText('In “Drafts”');
  await dialog.locator('.starter', { hasText: 'Blank' }).click();
  await expect(docName(page)).toHaveText('(new model)');
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  const text = await xml(page);
  // Archi's form line for line; only the ids differ.
  const reference = readFileSync(join(REPO, 'fixtures/new-model.archimate'), 'utf8');
  const unId = (s: string) => s.replace(/ id="[^"]+"/g, ' id=""');
  expect(unId(text)).toBe(unId(reference));
  expect(ids(text).every((id) => /^id-[0-9a-f]{32}$/.test(id))).toBe(true);
  await openView(page, 'Default View');
  // It is in the library, in that folder.
  await closeModel(page);
  await expect(page.locator('.lib-title')).toContainText('Drafts');
  await expect(card(page, '(new model)')).toBeVisible();
});

for (const s of STARTERS) {
  test(`the “${s.name}” starter is copied into the library with new ids`, async ({ page }) => {
    await open(page);
    const dialog = await newModelDialog(page);
    await dialog.locator('.starter', { hasText: s.name }).click();
    await expect(docName(page)).toHaveText(s.name);
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    const original = modelXml(join(REPO, `presets/starters/${s.id}.archimate`));
    const copy = await xml(page);
    const before = ids(original), after = ids(copy);
    expect(after).toHaveLength(before.length);
    const old = new Set(before);
    expect(after.filter((id) => old.has(id))).toEqual([]);
    // The same model otherwise.
    const map = new Map(before.map((id, i) => [id, after[i]]));
    const renumbered = original.replace(/ (id|source|target|profiles|archimateElement|archimateRelationship|model|targetConnections)="([^"]+)"/g,
      (_all, name: string, v: string) => ` ${name}="${v.split(' ').map((x) => map.get(x) ?? x).join(' ')}"`);
    expect(copy).toBe(renumbered.replace(/(<archimate:model [^>]*version=")[^"]+"/, '$15.0.0"'));
    // As valid as the starter: no errors or warnings.
    const report = await page.evaluate(() => window.__strata.model!()!.problems());
    expect([report.errors, report.warnings]).toEqual([0, 0]);
    // A second one is numbered, not replaced.
    await closeModel(page);
    await (await newModelDialog(page)).locator('.starter', { hasText: s.name }).click();
    await expect(docName(page)).toHaveText(s.name);
    await closeModel(page);
    await expect(page.locator('.card-open')).toHaveCount(2);
  });
}

/** An Archi template (what Archi's Save As Template writes): manifest, thumbnail, model. */
function architemplate(model: string) {
  const dir = mkdtempSync(join(tmpdir(), 'strata-template-'));
  writeFileSync(join(dir, 'manifest.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<manifest type="model" timestamp="1764806400000">\n  <name>Team template</name>\n  <description>Our folders</description>\n  <key-thumbnail>Thumbnails/1.png</key-thumbnail>\n</manifest>\n');
  execFileSync('mkdir', ['-p', join(dir, 'Thumbnails')]);
  writeFileSync(join(dir, 'Thumbnails/1.png'), 'png');
  writeFileSync(join(dir, 'model.archimate'), readFileSync(join(REPO, model)));
  execFileSync('zip', ['-q', '-r', 'team.architemplate', 'manifest.xml', 'Thumbnails', 'model.archimate'], { cwd: dir });
  return join(dir, 'team.architemplate');
}

/** Archi's name for a template's model, and the number of images its model holds. */
function expected(model: string) {
  const original = modelXml(join(REPO, model));
  const path = join(REPO, model);
  const images = readFileSync(path)[0] === 0x50 ? execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).split('\n').filter((n) => n.startsWith('images/')).length : 0;
  return { original, name: `(new) ${/<archimate:model [^>]*name="([^"]+)"/.exec(original)![1]}`, images };
}

// A plain model, then an archive with images (Archi nests it as it is).
const TEMPLATES = ['fixtures/archi/Archisurance.archimate', 'fixtures/specializations.archimate'];

test('an imported .architemplate adds the model Archi makes from it, nested archive too', async ({ page }) => {
  for (const model of TEMPLATES) {
    await open(page);
    expect(await page.getByLabel('Import files').getAttribute('accept')).toContain('.architemplate');
    await page.getByLabel('Import files').setInputFiles(architemplate(model));
    const e = expected(model);
    await expect(docName(page)).toHaveText(e.name);
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    const old = new Set(ids(e.original));
    expect(ids(await xml(page)).filter((id) => old.has(id))).toEqual([]);
    expect(await page.evaluate(() => window.__strata.model!()!.images.length)).toBe(e.images);
    await closeModel(page);
    await expect(card(page, e.name)).toBeVisible();
  }
});

test('an .architemplate opened with Open… is a new model with no file yet', async ({ page }) => {
  const model = TEMPLATES[1];
  await open(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Open…/ }).click();
  const file = await chooser;
  expect(await file.element().getAttribute('accept')).toContain('.architemplate');
  await file.setFiles(architemplate(model));
  const e = expected(model);
  await expect(docName(page)).toHaveText(e.name);
  expect(await page.evaluate(() => window.__strata.model!()!.images.length)).toBe(e.images);
  // Save as downloads it under the model's name.
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press(`Shift+${mod}+s`)]);
  expect(download.suggestedFilename()).toBe(`${e.name}.archimate`);
});

/** Presses the knob of `from` and drags (in steps) to `to`, then releases. */
async function connect(page: Page, from: string, to: string) {
  await node(page, from).hover();
  const knob = node(page, from).locator('.dn-connect');
  await expect(knob).toBeVisible();
  const k = (await knob.boundingBox())!;
  const t = (await node(page, to).boundingBox())!;
  const at = { x: t.x + t.width / 2, y: t.y + t.height / 2 };
  await page.mouse.move(k.x + k.width / 2, k.y + k.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(k.x + ((at.x - k.x) * i) / 10, k.y + ((at.y - k.y) * i) / 10);
  await page.mouse.up();
}

const selected = async (page: Page) => (await page.evaluate(() => window.__strata.state!()!.selection))[0];

test('the Phase 2 demo script: start from a starter, add kinds, connect, import, rename, save', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => localStorage.removeItem('strata.recentTypes'));

  // 1. In the library, New model, "Web app on Azure".
  await open(page);
  await (await newModelDialog(page)).locator('.starter', { hasText: 'Web app on Azure' }).click();
  await expect(docName(page)).toHaveText('Web app on Azure');
  const start = await xml(page);
  await page.locator('.tree-row[data-kind="folder"]', { hasText: 'Deployment' }).click();
  await openView(page, 'Messaging and events');
  const view = await page.evaluate(() => window.__strata.state!()!.active!);
  const objects = () => page.evaluate((v) => window.__strata.model!()!.view(v)!.nodes.length, view);
  const before = await objects();

  // 2. Add an Azure Function from the dock: a Node of the starter's "Function App" kind, drawn
  //    with the Function icon.
  const dock = page.getByRole('toolbar', { name: 'Create' });
  await dock.getByRole('button', { name: 'All element types' }).click();
  const menu = page.getByRole('menu', { name: 'All element types' });
  await menu.getByRole('region', { name: 'Specializations' }).getByRole('menuitem', { name: /Function App/ }).click();
  await page.keyboard.press('Enter');
  const fn = await selected(page);
  expect(await objects()).toBe(before + 1);
  await expect(node(page, fn).locator('.dn-img img')).toBeVisible();
  // Named after its type, with the pack's label showing the kind (as Archi's palette names it).
  await expect(node(page, fn).locator('.dn-label')).toHaveText('Node «Function App»');
  const fnConcept = await page.evaluate(([v, o]) => window.__strata.model!()!.view(v)!.nodes.find((n) => n.id === o)!.concept!, [view, fn] as const);
  const profileOf = (concept: string) => page.evaluate((c) => {
    const m = window.__strata.model!()!;
    const ids = m.concept(c)!.specializations;
    return ids.map((id) => m.profiles().find((p) => p.id === id)!.name);
  }, concept);
  expect(await profileOf(fnConcept)).toEqual(['Function App']);

  // 3. Add an AKS cluster from the picker (E).
  const canvas = (await page.locator('.canvas-surface').boundingBox())!;
  await page.mouse.move(canvas.x + canvas.width - 160, canvas.y + canvas.height - 120);
  await page.keyboard.press('e');
  const picker = page.getByRole('dialog', { name: 'Add element' });
  await picker.getByRole('combobox').fill('aks');
  await expect(picker.locator('.picker-item').first().locator('.picker-label')).toHaveText('AKS Cluster');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  const aks = await selected(page);
  await expect(node(page, aks).locator('.dn-img img')).toBeVisible();
  await expect(node(page, aks).locator('.dn-label')).toHaveText('Node «AKS Cluster»');
  expect(await objects()).toBe(before + 2);

  // 4. Connect them: only the relationships ArchiMate allows between two Nodes are offered.
  await page.keyboard.press(`${mod}+1`);
  await connect(page, fn, aks);
  const pop = page.getByRole('dialog', { name: 'Choose a relationship' });
  const allowed = await page.evaluate(([a, b]) => {
    const m = window.__strata.model!()!;
    const of = (o: string) => m.view(window.__strata.state!()!.active!)!.nodes.find((n) => n.id === o)!.concept!;
    const mask = m.relationshipsBetween(of(a), of(b))!.forward;
    return ['Composition', 'Aggregation', 'Assignment', 'Realization', 'Serving', 'Access', 'Influence', 'Triggering', 'Flow', 'Specialization', 'Association'].filter((_, i) => mask & (1 << i));
  }, [fn, aks] as const);
  await expect(pop.getByRole('listbox', { name: 'Allowed relationships' }).getByRole('option').locator('.connect-label')).toHaveText(allowed);
  await pop.getByRole('option', { name: /Serving/ }).click();
  await expect(pop).toHaveCount(0);

  // 5. Import the AWS pack, all of it.
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole('combobox', { name: 'Search actions' }).fill('import specializations');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Import specializations' }).getByRole('button', { name: /^AWS/ }).click();
  const aws = page.getByRole('dialog', { name: 'Import from AWS' });
  await aws.getByRole('button', { name: 'Select all' }).click();
  await aws.getByRole('button', { name: /^Import \d+$/ }).click();
  await expect(page.locator('.app-toast')).toContainText(/Added \d+, skipped 0 already present/);

  // 6. Rename "Function App" in the specializations manager: every object shows the new name.
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole('combobox', { name: 'Search actions' }).fill('manage spec');
  await page.keyboard.press('Enter');
  const panel = page.getByRole('region', { name: 'Specializations' });
  const row = panel.locator('.specs-row', { has: page.locator('.specs-name', { hasText: /^Function App$/ }) });
  await expect(row.locator('.specs-uses')).toHaveText('2 uses');
  await row.locator('.specs-name').click();
  const edit = panel.getByRole('textbox', { name: 'Rename Function App' });
  await edit.fill('Azure Function');
  await edit.press('Enter');
  // Both functions' labels follow: the starter's and the new one.
  const fnLabels = page.locator('.dn-label', { hasText: '«Azure Function»' });
  await expect(fnLabels).toHaveCount(2);
  await expect(fnLabels.filter({ hasText: /^Node/ })).toHaveText('Node «Azure Function»');
  await expect(fnLabels.filter({ hasText: /^notify-func/ })).toHaveText('notify-func «Azure Function»');
  expect(await profileOf(fnConcept)).toEqual(['Azure Function']);

  // 7. Save: the library keeps it (no download); reopened from its card, it has the edits.
  await expect(page.locator('.dirty-dot')).toHaveCount(1);
  let downloaded = false;
  page.on('download', () => { downloaded = true; });
  await page.keyboard.press(`${mod}+s`);
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  expect(downloaded).toBe(false);
  await closeModel(page);
  await card(page, 'Web app on Azure').locator('.card-open').dblclick();
  await expect(docName(page)).toHaveText('Web app on Azure');
  const file = info.outputPath('Web app on Azure.archimate');
  writeFileSync(file, await page.evaluate(() => [...window.__strata.model!()!.save()]).then((b) => Buffer.from(b)));
  const after = modelXml(file);

  // Only the touched lines changed: one renamed specialization; the rest is added.
  const { removed, added } = lineDiff(start, after);
  expect(removed.map((l) => l.trim())).toEqual([expect.stringMatching(/^<profile name="Function App" id="id-[0-9a-f]{32}" imagePath="images\/[^"]+" conceptType="Node"\/>$/)]);
  expect(added.filter((l) => l.includes('<profile name="Azure Function"'))).toHaveLength(1);
  expect(added.filter((l) => /<profile name="[^"]+" id="[^"]+" imagePath="images\/[^"]+" conceptType="[A-Za-z]+"\/>/.test(l)).length).toBeGreaterThan(30);
  expect(added.filter((l) => l.includes('xsi:type="archimate:ServingRelationship"'))).toHaveLength(1);
  expect(added.filter((l) => l.includes('xsi:type="archimate:Node"'))).toHaveLength(2);

  // The saved model shows the renamed kind and passes `strata check`.
  await page.locator('.tree-row[data-kind="folder"]', { hasText: 'Deployment' }).click();
  await openView(page, 'Messaging and events');
  await expect(page.locator('.dn-label', { hasText: '«Azure Function»' })).toHaveCount(2);
  const out = execFileSync('cargo', ['run', '-q', '-p', 'strata-cli', '--', 'check', file], { cwd: REPO, encoding: 'utf8', timeout: 180_000 });
  expect(out).toMatch(/0 errors, 0 warnings/);
});
