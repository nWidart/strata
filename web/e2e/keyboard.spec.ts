import { readFileSync } from 'node:fs';
import { expect, mod, openSample, openView, test } from './helpers';

// The keyboard audit (M5): the shortcuts panel lists the registry, keys do not collide with each
// other or with the desktop menus, the tree walks with arrows, Esc closes what is open, focus
// rings show, and the window title names the view and model with a dot for unsaved changes.

const DESKTOP = readFileSync(new URL('../../desktop/src-tauri/src/lib.rs', import.meta.url), 'utf8');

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
  const expected = await page.evaluate(async () => {
    const { ACTIONS, nameOf } = await import('/src/actions.ts');
    return ACTIONS.filter((a) => a.keys?.length && !/^selection\.(left|right|up|down)1?$/.test(a.id)).map(nameOf);
  });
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

test('no two actions share a key unless they apply in different places, and the desktop menus agree', async ({ page }) => {
  await openSample(page);
  const bindings = await page.evaluate(async () => {
    const { ACTIONS } = await import('/src/actions.ts');
    return ACTIONS.flatMap((a) => (a.keys ?? []).map((k) => ({ key: k, id: a.id })));
  });
  const byKey = new Map<string, string[]>();
  for (const b of bindings) byKey.set(b.key, [...(byKey.get(b.key) ?? []), b.id]);
  const shared = [...byKey.entries()].filter(([, ids]) => ids.length > 1).map(([k, ids]) => `${k}: ${ids.join(', ')}`).sort();
  // Each pair is told apart by where the focus is or what is selected (see actions.ts).
  expect(shared).toEqual([
    'Backspace: edit.removeFromView, edit.deleteInTree', // canvas selection / model tree
    'Delete: edit.removeFromView, edit.deleteInTree',
    'Enter: item.openReference, edit.rename', // a view reference opens; anything else renames
  ]);
  // Desktop menu accelerators: each is either the app's own (File, Edit, the system's) or the
  // key of the registry action the item runs.
  const items = [...DESKTOP.matchAll(/item\(\s*"([^"]+)",\s*"[^"]+",\s*Some\("([^"]+)"\)/g)].map((m) => ({ id: m[1], key: m[2].replace('CmdOrCtrl', 'Mod').replace('\\\\', '\\') }));
  expect(items.length).toBeGreaterThan(10);
  const native: Record<string, string> = {
    open: 'file.open', save: 'file.save', 'save-as': 'file.saveAs', undo: 'edit.undo', redo: 'edit.redo',
    palette: 'palette.open', goto: 'goto.open', shortcuts: 'help.shortcuts', close: '', quit: '',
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

test('Esc closes what is open, one thing at a time, then clears the selection', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Process View');
  for (const [open, what] of [
    [`${mod}+k`, page.locator('dialog.palette')],
    [`${mod}+p`, page.locator('dialog.palette')],
    [`${mod}+/`, page.locator('dialog.shortcuts')],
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

test('the window title names the view and the model, with a dot for unsaved changes', async ({ page }) => {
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
