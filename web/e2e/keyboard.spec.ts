import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { expect, fixture, mod, openSample, openView, test } from './helpers';

// The keyboard audit (M5): the shortcuts panel lists the registry, keys do not collide with each
// other or with the desktop menus, the tree walks with arrows, Esc closes what is open, focus
// rings show, and the window title names the view and model with a dot for unsaved changes.

const DESKTOP = readFileSync(new URL('../../desktop/src-tauri/src/lib.rs', import.meta.url), 'utf8');

// The action registry, loaded once through Vite in Node: the tests run against a production
// build, which cannot import the app's source in the page.
type Actions = typeof import('../src/actions');
let actions: Promise<Actions> | undefined;
const registry = () => (actions ??= loadRegistry());
async function loadRegistry() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const vite = await createServer({ root, logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false } });
  try {
    return (await vite.ssrLoadModule('/src/actions.ts')) as Actions;
  } finally {
    await vite.close();
  }
}

test('⌘/ lists every shortcut from the registry; Esc closes it', async ({ page }) => {
  await openSample(page);
  await page.keyboard.press(`${mod}+/`);
  const panel = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(panel).toBeVisible();
  for (const group of ['General', 'File', 'Edit', 'Create', 'Selection', 'View', 'Tabs', 'Layout', 'On the canvas']) {
    await expect(panel.getByRole('region', { name: group === 'On the canvas' ? 'Canvas gestures' : group })).toBeVisible();
  }
  // Every action with a key is listed under its name (the eight nudges as two rows).
  const listed = await panel.locator('.sc-row dt').allTextContents();
  const { ACTIONS, nameOf } = await registry();
  const expected = ACTIONS.filter((a) => a.keys?.length && !/^selection\.(left|right|up|down)1?$/.test(a.id)).map(nameOf);
  for (const name of expected) expect(listed).toContain(name);
  expect(listed).toContain('Nudge by 12 px (the grid)');
  expect(listed).toContain('Nudge by 1 px');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  // Also from the palette, with About.
  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type('about');
  await page.keyboard.press('Enter');
  const about = page.getByRole('dialog', { name: 'strata' });
  await expect(about).toContainText(/Version \d+\.\d+\.\d+/);
  await page.keyboard.press('Escape');
  await expect(about).toBeHidden();
});

test('no two actions share a key unless they apply in different places, and the desktop menus agree', async () => {
  const { ACTIONS } = await registry();
  const bindings = ACTIONS.flatMap((a) => (a.keys ?? []).map((k) => ({ key: k, id: a.id })));
  const byKey = new Map<string, string[]>();
  for (const b of bindings) byKey.set(b.key, [...(byKey.get(b.key) ?? []), b.id]);
  const shared = [...byKey.entries()].filter(([, ids]) => ids.length > 1).map(([k, ids]) => `${k}: ${ids.join(', ')}`).sort();
  // Each pair is told apart by where the focus is or what is selected (see actions.ts).
  expect(shared).toEqual([
    'Backspace: edit.removeFromView, edit.deleteInTree', // canvas selection / model tree
    'Delete: edit.removeFromView, edit.deleteInTree',
    'Enter: item.openReference, edit.rename', // a view reference opens; anything else renames
    'Escape: view.cancelLayout, selection.clear', // a layout running / anything else
  ]);
  // Desktop menu accelerators: each is either the app's own (File, Edit, the system's) or the
  // key of the registry action the item runs.
  const items = [...DESKTOP.matchAll(/item\(\s*"([^"]+)",\s*"[^"]+",\s*Some\("([^"]+)"\)/g)].map((m) => ({ id: m[1], key: m[2].replace('CmdOrCtrl', 'Mod').replace('\\\\', '\\') }));
  expect(items.length).toBeGreaterThan(10);
  const native: Record<string, string> = {
    open: 'file.open', save: 'file.save', 'save-as': 'file.saveAs', undo: 'edit.undo', redo: 'edit.redo', 'select-all': 'selection.all',
    palette: 'palette.open', goto: 'goto.open', shortcuts: 'help.shortcuts', close: '', quit: '', 'new-window': '',
  };
  for (const { id, key } of items) {
    const action = id.startsWith('action:') ? id.slice(7) : native[id];
    expect(action, `menu item ${id}`).not.toBeUndefined();
    const owners = (byKey.get(key) ?? byKey.get(key.replace('Mod+Shift+', 'Shift+Mod+')) ?? []);
    if (action) expect(owners, `${key} (menu ${id})`).toContain(action);
    else expect(owners, `${key} (menu ${id}) is the window's own`).toEqual([]);
  }
});

test('the tree is a tree: arrows walk and open folders, Enter opens a view', async ({ page }) => {
  await openSample(page);
  await page.keyboard.press(`${mod}+Shift+M`);
  const tree = page.getByRole('tree', { name: 'Model' });
  await expect(tree).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const cursor = () => tree.locator('.tree-row.cursor');
  await expect(cursor()).toHaveAttribute('aria-level', '1');
  await expect(cursor()).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('ArrowRight');
  await expect(cursor()).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(cursor()).toHaveAttribute('aria-level', '2');
  await page.keyboard.press('ArrowLeft');
  await expect(cursor()).toHaveAttribute('aria-level', '1');
  await page.keyboard.press('ArrowLeft');
  await expect(cursor()).toHaveAttribute('aria-expanded', 'false');
  // Views: Enter opens the one under the cursor.
  await page.keyboard.press(`${mod}+Shift+V`);
  await expect(page.getByRole('tree', { name: 'Views' })).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(page.locator('.tab.active')).toContainText('Technical Infrastructure View');
});

test('the tree draws only the rows in view and keys scroll the cursor into view', async ({ page }) => {
  await openSample(page);
  await page.keyboard.press(`${mod}+Shift+M`);
  const tree = page.getByRole('tree', { name: 'Model' });
  // Every top-level folder open, last first, so each one's row is still at the top.
  const folders = tree.locator('.tree-row[aria-level="1"][aria-expanded="false"]');
  for (let n = await folders.count(); n > 0; n--) await folders.nth(n - 1).locator('.twisty').click();
  const rows = tree.locator('.tree-row');
  const total = await tree.evaluate((el) => Math.floor((el.firstElementChild as HTMLElement).offsetHeight / 26));
  expect(await rows.count()).toBeLessThan(total);
  const cursor = tree.locator('.tree-row.cursor');
  const inView = () => cursor.evaluate((row) => {
    const t = row.closest('.tree')!.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    return r.top >= t.top && r.bottom <= t.bottom;
  });
  await tree.focus();
  await page.keyboard.press('End');
  await expect(cursor).toHaveAttribute('id', `tree-row-${total - 1}`);
  expect(await inView()).toBe(true);
  await page.keyboard.press('Home');
  await expect(cursor).toHaveAttribute('id', 'tree-row-0');
  expect(await inView()).toBe(true);
  await page.keyboard.press('PageDown');
  await page.keyboard.press('PageDown');
  await expect(cursor).not.toHaveAttribute('id', 'tree-row-0');
  expect(await inView()).toBe(true);
  // Scrolled by hand to the end, the last rows are drawn.
  await tree.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(tree.locator(`#tree-row-${total - 1}`)).toBeVisible();
});

test('Esc closes what is open, one thing at a time, then clears the selection', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  for (const [open, what] of [
    [`${mod}+k`, page.locator('.modal.palette')],
    [`${mod}+p`, page.locator('.modal.palette')],
    [`${mod}+/`, page.locator('.modal.shortcuts')],
    ['e', page.getByRole('dialog', { name: 'Add element' })],
  ] as const) {
    await page.locator('.canvas-surface').hover({ position: { x: 200, y: 200 } });
    await page.keyboard.press(open);
    await expect(what).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(what).toBeHidden();
  }
  // The dock's type popover.
  await page.getByRole('toolbar', { name: 'Create' }).getByRole('button', { name: 'All element types' }).click();
  await expect(page.getByRole('menu', { name: 'All element types' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'All element types' })).toBeHidden();
  // A context menu.
  await page.locator('.react-flow__node', { hasText: 'Handle Claim' }).first().click({ button: 'right', position: { x: 40, y: 8 } });
  await expect(page.locator('.ctx-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.ctx-menu')).toBeHidden();
  // Then the selection.
  await page.locator('.react-flow__node', { hasText: 'Handle Claim' }).first().click({ position: { x: 40, y: 8 } });
  expect((await page.evaluate(() => window.__strata.state!()!)).selection).toHaveLength(1);
  await page.keyboard.press('Escape');
  expect((await page.evaluate(() => window.__strata.state!()!)).selection).toHaveLength(0);
});

test('focus rings show on controls reached with the keyboard', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  const ring = (selector: string) =>
    page.locator(selector).first().evaluate((el) => {
      (el as HTMLElement).focus({ focusVisible: true } as FocusOptions);
      const s = getComputedStyle(el);
      return s.outlineStyle !== 'none' && s.outlineWidth !== '0px';
    });
  // Focus by keyboard so :focus-visible applies.
  await page.locator('.ws-toolbar .back').focus();
  await page.keyboard.press('Tab');
  for (const selector of ['.ws-toolbar .search-btn', '.ws-toolbar .problems-btn', '.theme-toggle .opt', '.segmented button', '.tab-close', '.viewport-pill button', '.dock-btn']) {
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    expect(await ring(selector), selector).toBe(true);
  }
});

test('the window title names the view and the file, with a dot for unsaved changes', async ({ page }) => {
  await openSample(page);
  await expect(page).toHaveTitle('Archisurance — strata');
  await openView(page, 'Business Process View');
  await expect(page).toHaveTitle('Business Process View — Archisurance — strata');
  await page.locator('.react-flow__node', { hasText: 'Handle Claim' }).first().click({ position: { x: 40, y: 8 } });
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveTitle('• Business Process View — Archisurance — strata');
  await page.keyboard.press(`${mod}+z`);
  await expect(page).toHaveTitle('Business Process View — Archisurance — strata');
});

test('the title follows the file: another name (as after Save As) renames the window', async ({ page }) => {
  await openSample(page);
  await page.evaluate((bytes) => window.__strata.openBytes!('Copy of Archisurance.archimate', bytes, '/tmp/Copy of Archisurance.archimate'), fixture('archi/Archisurance'));
  await expect(page).toHaveTitle('Copy of Archisurance — strata');
  await openView(page, 'Layered View');
  await expect(page).toHaveTitle('Layered View — Copy of Archisurance — strata');
  // The toolbar keeps the model's own name.
  await expect(page.locator('.ws-toolbar .doc-name')).toHaveText('Archisurance');
});

test('clicking the open view in the sidebar moves the focus there: F2 renames the view', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  await page.locator('.react-flow__node', { hasText: 'Handle Claim' }).first().click({ position: { x: 40, y: 8 } });
  expect(await page.evaluate(() => !!document.activeElement?.closest('.canvas-surface'))).toBe(true);
  await page.locator('.tree-row[data-kind="view"]', { hasText: 'Business Process View' }).first().click();
  await expect(page.getByRole('tree')).toBeFocused();
  await page.keyboard.press('F2');
  await expect(page.locator('.tree-rename')).toHaveValue('Business Process View');
  await expect(page.locator('.canvas-rename')).toHaveCount(0);
  await page.locator('.tree-rename').press('Escape');
});

test('Edit › Select All and Delete act on the canvas, or on the text field being edited', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  const viewNodes = () => page.evaluate(() => window.__strata.model!()!.view(window.__strata.state!()!.active!)!.nodes.length);
  const count = await viewNodes();
  await page.locator('.react-flow__node', { hasText: 'Handle Claim' }).first().click({ position: { x: 40, y: 8 } });
  await page.evaluate(() => window.__strata.hostEvent!('command', 'select-all'));
  expect((await page.evaluate(() => window.__strata.state!()!.selection)).length).toBeGreaterThan(5);
  await page.evaluate(() => window.__strata.hostEvent!('command', 'delete'));
  expect(await viewNodes()).toBe(0);
  await page.keyboard.press(`${mod}+z`);
  expect(await viewNodes()).toBe(count);
  // In a field, they are the field's: the inspector's documentation.
  await page.keyboard.press('Escape');
  const doc = page.locator('.inspector textarea').first();
  await doc.fill('Some documentation');
  await doc.press('Home');
  await page.evaluate(() => window.__strata.hostEvent!('command', 'select-all'));
  expect(await doc.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe('Some documentation');
  await page.evaluate(() => window.__strata.hostEvent!('command', 'delete'));
  await expect(doc).toHaveValue('');
  expect(await viewNodes()).toBe(count);
});

test('a modal gives focus back when it closes, and a press outside answers no confirmation', async ({ page }) => {
  await openSample(page);
  const sidebar = page.locator('.ws-toolbar').getByRole('button', { name: 'Sidebar' });
  await sidebar.focus();
  await page.keyboard.press(`${mod}+/`);
  const panel = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(panel.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(sidebar).toBeFocused();
  // A press outside closes the panel, not a confirmation.
  await page.keyboard.press(`${mod}+/`);
  await page.mouse.click(4, 4);
  await expect(panel).toHaveCount(0);
  const path = '/tmp/strata-demo/Archisurance.archimate';
  await page.evaluate(([bytes, path]) => window.__strata.openBytes!('Archisurance.archimate', bytes as number[], path as string), [fixture('archi/Archisurance'), path] as const);
  await page.evaluate((p) => window.__strata.hostEvent!('changedOnDisk', p), path);
  const ask = page.getByRole('alertdialog', { name: '“Archisurance.archimate” changed on disk' });
  await expect(ask).toBeVisible();
  await page.mouse.click(4, 4);
  await expect(ask).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
});

test('a file changed on disk: Enter reloads it when nothing is unsaved, and keeps unsaved changes otherwise', async ({ page }) => {
  await openSample(page);
  const path = '/tmp/strata-demo/Archisurance.archimate';
  await page.evaluate(([bytes, path]) => window.__strata.openBytes!('Archisurance.archimate', bytes as number[], path as string), [fixture('archi/Archisurance'), path] as const);
  const dialog = page.locator('.modal.confirm');
  await page.evaluate((p) => window.__strata.hostEvent!('changedOnDisk', p), path);
  await expect(dialog.locator('h2')).toHaveText('“Archisurance.archimate” changed on disk');
  await expect(dialog.getByRole('button', { name: 'Reload' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // With unsaved changes, the safe answer is the default: Enter keeps them.
  await openView(page, 'Business Process View');
  await page.locator('.react-flow__node', { hasText: 'Handle Claim' }).first().click({ position: { x: 40, y: 8 } });
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.dirty-dot')).toBeVisible();
  await page.evaluate((p) => window.__strata.hostEvent!('changedOnDisk', p), path);
  await expect(dialog).toContainText('loses your unsaved changes');
  await expect(dialog.getByRole('button', { name: 'Keep My Changes' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.dirty-dot')).toBeVisible();
  // Esc keeps them too.
  await page.evaluate((p) => window.__strata.hostEvent!('changedOnDisk', p), path);
  await page.keyboard.press('Escape');
  await expect(page.locator('.dirty-dot')).toBeVisible();
});

test('a toolbar is one tab stop, and the arrow keys move between its buttons without nudging the selection', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  // Each toolbar offers one button to Tab.
  for (const name of ['Workspace', 'Zoom', 'Create']) {
    await expect(page.getByRole('toolbar', { name }).locator('[tabindex="0"]'), name).toHaveCount(1);
  }
  await page.locator('.react-flow__node', { hasText: 'Handle Claim' }).first().click({ position: { x: 40, y: 8 } });
  const pill = page.getByRole('toolbar', { name: 'Zoom' });
  const zoomOut = pill.getByRole('button', { name: 'Zoom out' });
  await zoomOut.focus();
  await page.keyboard.press('ArrowRight');
  await expect(pill.getByRole('button', { name: /^Zoom \d+%/ })).toBeFocused();
  // Past either end, focus wraps around.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(pill.getByRole('button').last()).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(zoomOut).toBeFocused();
  await expect(page).toHaveTitle('Business Process View — Archisurance — strata');
  // The focused button becomes the toolbar's tab stop, and Tab leaves the toolbar.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  await expect(pill.locator(':focus')).toHaveCount(0);
  await page.keyboard.press('Shift+Tab');
  await expect(pill.getByRole('button', { name: /^Zoom \d+%/ })).toBeFocused();
});

test('the view tabs move with the arrow keys and open with Enter', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  await openView(page, 'Layered View');
  const tabs = page.getByRole('tablist', { name: 'Open views' });
  await tabs.getByRole('tab', { selected: true }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.getByRole('tab', { name: /Business Process View/ })).toBeFocused();
  await expect(page.locator('.tab.active')).toContainText('Layered View');
  await page.keyboard.press('Enter');
  await expect(page.locator('.tab.active')).toContainText('Business Process View');
});

test('a segmented control is one tab stop: arrow keys move between its choices', async ({ page }) => {
  await openSample(page);
  const theme = page.getByRole('group', { name: 'Theme' });
  await theme.getByRole('button', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.keyboard.press('ArrowRight');
  await expect(theme.getByRole('button', { name: 'Dark' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(theme.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  // Pressing the chosen one again keeps it.
  await page.keyboard.press('Space');
  await expect(theme.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  // Tab leaves the group.
  await page.keyboard.press('Tab');
  await expect(page.locator('.theme-toggle :focus')).toHaveCount(0);
});
