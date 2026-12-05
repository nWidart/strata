import { readFileSync } from 'node:fs';
import { REPO, STARTERS, card, changed, closeModel, expect, expectInspectorTitle, fileText, fixture, importFiles, mod, node, open, openView, test, toastWith } from './helpers';

// The library (PLAN.md §9, L1): in the browser it lives in IndexedDB, and each test starts with
// an empty one (a fresh browser context).

const archisurance = () => readFileSync(new URL('../../fixtures/archi/Archisurance.archimate', import.meta.url));


test('an empty library offers a new model, the sample and an import', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(page.locator('.lib-empty h2')).toHaveText('Your library is empty');
  await expect(page.locator('.lib-location')).toHaveText('Saved in this browser');
  const actions = page.locator('.lib-empty-actions .btn');
  await expect(actions).toHaveText(['New model', 'Open the sample', 'Import models…']);
  await expect(actions.first()).toHaveClass(/primary/);
  // A secondary button keeps the button's text colour, not the empty state's muted one.
  const color = (i: number) => actions.nth(i).evaluate((b) => getComputedStyle(b).color);
  expect(await color(1)).toBe(await page.locator('.lib-empty h2').evaluate((h) => getComputedStyle(h).color));
  // The browser keeps no recent files.
  await expect(page.locator('.recent-list')).toHaveCount(0);
  await page.getByRole('button', { name: 'Notation' }).click();
  await expect(page.locator('#elements [data-type]')).toHaveCount(61);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
});

test('Examples opens the sample and each starter as an unsaved model', async ({ page }) => {
  await open(page);
  const examples = page.locator('.lib-side .nav-list').last().locator('.nav-label');
  await expect(examples).toHaveText(['Archisurance', 'Web app on Azure', 'Serverless on AWS', 'Microservices on Kubernetes', 'Capability map', 'Application landscape', 'EA repository skeleton']);
  await page.getByRole('button', { name: 'Web app on Azure' }).click();
  await expect(page.locator('.ws-toolbar .doc-name')).toHaveText('Web app on Azure');
  await closeModel(page);
  // Opening an example adds nothing to the library.
  await expect(page.locator('.lib-empty h2')).toHaveText('Your library is empty');
});

test('importing models shows them as cards with their counts and cover view', async ({ page }) => {
  await open(page);
  await importFiles(page, [
    { name: 'Archisurance.archimate', buffer: archisurance() },
    { name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) },
    { name: 'notes.txt', buffer: Buffer.from('not a model') },
  ]);
  await expect(page.locator('.app-toast')).toHaveText('Imported 2 models. Skipped 1 file that is not .archimate or .architemplate.');
  await expect(page.locator('.lib-sub')).toHaveText('2 models');
  const a = card(page, 'Archisurance');
  await expect(a.locator('.card-meta').first()).toContainText('17 views · 120 elements');
  // The cover is the first view of the Views folder that draws something, in layer tints.
  await expect(a.locator('.th-box[data-k="business"]').first()).toBeVisible();
  expect(await a.locator('.th-line').count()).toBeGreaterThan(5);

  // Selecting shows the details: purpose, layers and views, each opening the model there.
  await a.locator('.card-open').click();
  const panel = page.locator('.lib-panel');
  await expect(panel.locator('.panel-name')).toHaveText('Archisurance');
  await expect(panel.locator('.panel-facts')).toContainText('120 elements, 176 relationships');
  await expect(panel.locator('.panel-facts')).toContainText('Plain XML');
  await expect(panel.locator('.layer-legend li')).toHaveCount(4);
  await expect(panel.locator('.panel-views button')).toHaveCount(17);
  await panel.getByRole('button', { name: 'Business Process View' }).click();
  await expect(page.locator('.tab.active')).toContainText('Business Process View');
});

test('a single import opens; saving writes the model back into the library', async ({ page }) => {
  await open(page);
  await importFiles(page, [{ name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) }]);
  await expect(page.locator('.ws-toolbar')).toBeVisible();
  await openView(page, 'Cases');
  await node(page, 'd-actor').click();
  await page.keyboard.press('Enter');
  await page.locator('.canvas-rename').fill('Client');
  await page.locator('.canvas-rename').press('Enter');
  const edited = await fileText(page);
  // No download: the library keeps it.
  let downloaded = false;
  page.on('download', () => { downloaded = true; });
  await page.keyboard.press(`${mod}+s`);
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  expect(downloaded).toBe(false);
  await closeModel(page);
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  // The card's model was saved; opening it again shows the edit.
  await card(page, 'Cases').locator('.card-open').dblclick();
  await openView(page, 'Cases');
  await expect(node(page, 'd-actor')).toContainText('Client');
  expect(await fileText(page)).toBe(edited);
});

test('an example is added to the library once, however fast Save is clicked', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Open the sample' }).click();
  await expect(page.locator('.ws-toolbar')).toBeVisible();
  await page.locator('.ws-toolbar').getByRole('button', { name: 'Save', exact: true }).dblclick();
  await expect(page.locator('.app-toast')).toContainText('Saved Archisurance.archimate to your library');
  await closeModel(page);
  await expect(page.locator('.card')).toHaveCount(1);
});

test('save as downloads a copy; the model still saves into the library', async ({ page }) => {
  await open(page);
  await importFiles(page, [{ name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) }]);
  await openView(page, 'Cases');
  await node(page, 'd-actor').click();
  await page.keyboard.press('Enter');
  await page.locator('.canvas-rename').fill('Client');
  await page.locator('.canvas-rename').press('Enter');
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press(`Shift+${mod}+s`)]);
  expect(download.suggestedFilename()).toBe('Cases.archimate');
  await expect(page.locator('.dirty-dot')).toBeVisible();
  // ⌘S still writes the library model, not another download.
  let downloaded = false;
  page.on('download', () => { downloaded = true; });
  await page.keyboard.press(`${mod}+s`);
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  expect(downloaded).toBe(false);
  const edited = await fileText(page);
  await closeModel(page);
  await card(page, 'Cases').locator('.card-open').dblclick();
  await openView(page, 'Cases');
  expect(await fileText(page)).toBe(edited);
});

test('folders, moving, stars, search, the list and renaming', async ({ page }) => {
  await open(page);
  await importFiles(page, [
    { name: 'Archisurance.archimate', buffer: archisurance() },
    { name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) },
  ]);
  await expect(card(page, 'Cases')).toBeVisible();

  // A folder, and a model moved into it from its menu.
  await page.locator('.lib-actions').getByRole('button', { name: 'New folder' }).click();
  await page.locator('.modal.lib-dialog').getByLabel('Name').fill('Payments');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('.nav-tree .nav-item', { hasText: 'Payments' })).toBeVisible();
  await card(page, 'Cases').getByRole('button', { name: 'More actions for Cases' }).click();
  await page.locator('.ctx-menu').getByText('Move to…').click();
  await page.locator('.modal.lib-dialog').getByLabel('Folder').selectOption('Payments');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(toastWith(page, 'Moved “Cases”')).toHaveText('Moved “Cases” to “Payments”.');
  await page.locator('.nav-tree .nav-item', { hasText: 'Payments' }).click();
  await expect(page.locator('.crumbs')).toHaveText('Library/Payments');
  await expect(page.locator('.card')).toHaveCount(1);

  // Stars.
  await card(page, 'Cases').getByRole('button', { name: 'Star Cases' }).click();
  await page.locator('.nav-item', { hasText: 'Starred' }).click();
  await expect(page.locator('.card-name')).toHaveText(['Cases']);

  // Search looks at file names, model names and purposes, in every folder from All models.
  await page.locator('.nav-item', { hasText: 'All models' }).click();
  await page.keyboard.press('/');
  await page.keyboard.type('archis');
  await expect(page.locator('.card-name')).toHaveText(['Archisurance']);
  await page.keyboard.press('Escape');
  await expect(page.locator('.card')).toHaveCount(2);

  // The list.
  await page.getByRole('button', { name: 'List' }).click();
  await expect(page.locator('.lib-table tbody tr')).toHaveCount(2);
  await expect(page.locator('.lib-table tbody tr', { hasText: 'Archisurance' }).locator('.col-num').first()).toHaveText('17');
  await page.getByRole('button', { name: 'Grid' }).click();

  // Renaming the file keeps the star.
  await card(page, 'Cases').getByRole('button', { name: 'More actions for Cases' }).click();
  await page.locator('.ctx-menu').getByText('Rename…').click();
  await page.locator('.modal.lib-dialog').getByLabel('Name').fill('Use cases');
  await page.getByRole('button', { name: 'Rename' }).click();
  await expect(card(page, 'Use cases')).toBeVisible();
  await expect(card(page, 'Use cases').locator('.icon-btn.star')).toHaveAttribute('aria-pressed', 'true');
});

test('duplicating, downloading and deleting a model', async ({ page }) => {
  await open(page);
  await importFiles(page, [
    { name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) },
    { name: 'Archisurance.archimate', buffer: archisurance() },
  ]);
  const menu = async (name: string, item: string) => {
    await card(page, name).getByRole('button', { name: `More actions for ${name}` }).click();
    await page.locator('.ctx-menu').getByText(item, { exact: true }).click();
  };
  await menu('Cases', 'Duplicate');
  await expect(card(page, 'Cases copy')).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), menu('Cases copy', 'Download')]);
  expect(download.suggestedFilename()).toBe('Cases copy.archimate');
  expect([...readFileSync(await download.path())]).toEqual(fixture('viewer-cases'));
  await menu('Cases copy', 'Delete…');
  await expect(page.locator('.modal.lib-dialog')).toContainText('cannot be undone');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(card(page, 'Cases copy')).toHaveCount(0);
  await expect(page.locator('.card')).toHaveCount(2);
});

test('a file that is not a model says so on its card and opens nothing', async ({ page }) => {
  await open(page);
  await importFiles(page, [
    { name: 'Broken.archimate', buffer: Buffer.from('<a><b></a>') },
    { name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) },
  ]);
  const broken = card(page, 'Broken');
  await expect(broken.locator('.card-meta').first()).toContainText('Does not open');
  await broken.locator('.card-open').click();
  await expect(page.locator('.lib-panel .start-error strong')).toHaveText('This file is not valid XML');
  await broken.locator('.card-open').dblclick();
  await expect(page.locator('.lib-content .start-error')).toContainText('Broken.archimate');
});

test('status, owner and tags are model properties, set from the details and filtered by', async ({ page }) => {
  await open(page);
  await importFiles(page, [
    { name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) },
    { name: 'Archisurance.archimate', buffer: archisurance() },
  ]);
  await page.locator('.nav-item', { hasText: 'All models' }).click();
  await card(page, 'Cases').locator('.card-open').click();
  const panel = page.locator('.lib-panel');
  await panel.getByLabel('Status').selectOption('In review');
  await expect(card(page, 'Cases').locator('.status-pill')).toHaveText('In review');
  await panel.getByLabel('Owner').fill('Claims team');
  await panel.getByLabel('Owner').press('Enter');
  await panel.getByLabel('Tags').fill('payments,  target state, Payments');
  await panel.getByLabel('Tags').press('Enter');
  await expect(card(page, 'Cases').locator('.tag')).toHaveText(['payments', 'target state']);

  // Three property lines added at the end of the model, nothing else changed.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await card(page, 'Cases').getByRole('button', { name: 'More actions for Cases' }).click();
      await page.locator('.ctx-menu').getByText('Download', { exact: true }).click();
    })(),
  ]);
  const saved = readFileSync(await download.path(), 'utf8');
  expect(changed(Buffer.from(fixture('viewer-cases')).toString('utf8'), saved)).toEqual({
    removed: [],
    added: [
      '  <property key="Status" value="In review"/>',
      '  <property key="Owner" value="Claims team"/>',
      '  <property key="Tags" value="payments, target state"/>',
    ],
  });

  // The list shows them; the status filter keeps the models with that status.
  await page.getByRole('button', { name: 'List' }).click();
  const row = page.locator('.lib-table tbody tr', { hasText: 'Cases' });
  await expect(row.locator('.status-pill')).toHaveText('In review');
  await expect(row).toContainText('Claims team');
  await page.locator('.lib-bar').getByLabel('Status').selectOption('Approved');
  await expect(page.locator('.lib-table tbody tr')).toHaveCount(0);
  await page.locator('.lib-bar').getByLabel('Status').selectOption('In review');
  await expect(page.locator('.lib-table tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: 'Grid' }).click();

  // Search finds a model by owner or tag.
  await page.locator('.lib-bar').getByLabel('Status').selectOption('');
  await page.getByLabel('Search').fill('target state');
  await expect(page.locator('.card-name')).toHaveText(['Cases']);
  await page.getByLabel('Search').fill('');

  // Clearing a value removes its property; opened, the model shows the rest in the inspector.
  await panel.getByLabel('Owner').fill('');
  await panel.getByLabel('Owner').press('Enter');
  await expect(card(page, 'Cases')).toBeVisible();
  await expect(card(page, 'Cases').locator('.tag')).toHaveCount(2);
  await expect(panel.getByLabel('Owner')).toHaveValue('');
  await card(page, 'Cases').locator('.card-open').dblclick();
  await expect(page.locator('.ws-toolbar')).toBeVisible();
  const props = page.locator('.inspector .prop-row');
  await expect(props).toHaveCount(2);
  await expect(props.first().locator('.prop-key')).toHaveValue('Status');
  await expect(props.first().locator('.prop-value')).toHaveValue('In review');
  expect(await fileText(page)).not.toContain('Owner');
});

test('search finds views and elements inside every model and opens them there', async ({ page }) => {
  await open(page);
  await importFiles(page, [
    { name: 'Archisurance.archimate', buffer: archisurance() },
    { name: 'Archisurance.archimate', buffer: archisurance() },
    { name: 'Cases.archimate', buffer: Buffer.from(fixture('viewer-cases')) },
  ]);
  await expect(card(page, 'Archisurance 2')).toBeVisible();
  await expect(card(page, 'Cases').locator('.card-meta').first()).toContainText('views');

  await page.getByLabel('Search').fill('customer');
  const elements = page.locator('section[aria-label="Elements"] .element-hit');
  const role = elements.filter({ hasText: 'Business Role' }).filter({ has: page.locator('.hit-name', { hasText: /^Customer$/ }) });
  await expect(role.locator('.hit-where')).toHaveText('Business Role · in 2 models');
  await expect(elements.filter({ hasText: 'Business Actor' }).filter({ has: page.locator('.hit-name', { hasText: /^Customer$/ }) }).locator('.chip')).toHaveText(['Cases']);

  // An element opens its model showing it.
  await role.getByRole('button', { name: 'Archisurance 2' }).click();
  await expect(page.locator('.ws-toolbar')).toBeVisible();
  await expectInspectorTitle(page, 'Customer');
  await closeModel(page);

  // A view opens its model at that view.
  await page.getByLabel('Search').fill('business process view');
  const views = page.locator('section[aria-label="Views"] .hit');
  await expect(views).toHaveCount(2);
  await views.first().click();
  await expect(page.locator('.tab.active')).toContainText('Business Process View');
});

test('search across 50 models answers within 50 ms from the cache', async ({ page }) => {
  test.setTimeout(120_000);
  // The sample and the six starters, in turn, as 50 models.
  const sources = [archisurance(), ...STARTERS.map((s) => readFileSync(`${REPO}presets/starters/${s.id}.archimate`))];
  const files = Array.from({ length: 50 }, (_, i) => ({ name: `Model ${String(i + 1).padStart(2, '0')}.archimate`, buffer: sources[i % sources.length] }));
  const counted = page.locator('.card .card-meta', { hasText: / elements?$/ });

  await open(page);
  await importFiles(page, files);
  await page.getByRole('button', { name: /^All models/ }).click();
  await expect(counted).toHaveCount(50, { timeout: 60_000 });

  // Reloaded, the overviews come from the cache.
  await page.reload();
  await page.getByRole('button', { name: /^All models/ }).click();
  await expect(counted).toHaveCount(50);

  // From the keystroke to the frame showing the hits for it: every hit names the query.
  const times = await page.evaluate(async (queries) => {
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Search"]')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
    const answered = (q: string) => {
      const names = [...document.querySelectorAll('.hit-name')].map((n) => n.textContent!.toLowerCase());
      return names.length > 0 && names.every((n) => n.includes(q));
    };
    const type = (text: string) => {
      setValue.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const out: number[] = [];
    // Each query twice, from an empty box.
    for (const q of [...queries, ...queries]) {
      type('');
      await frame();
      await frame();
      const t = performance.now();
      type(q);
      while (!answered(q)) await frame();
      out.push(performance.now() - t);
    }
    return out;
  }, ['customer', 'service', 'claim', 'data', 'app']);
  const median = [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)];
  console.log(`search over 50 models: median ${median.toFixed(1)} ms, worst ${Math.max(...times).toFixed(1)} ms`);
  expect(median).toBeLessThan(50);
});
