import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, expectInspectorTitle, fixture, mod, openSample, openView, test } from './helpers';

// The PoC's demo script (POC-PLAN.md §2), end to end in the browser: open Archisurance, browse
// the tree, open views, move and resize, rename, edit documentation and properties, add an
// element, draw a relationship offered only the valid types, undo, save, then check the saved
// file: only the lines the demo touched changed, it reopens, and `strata check` finds nothing.
// docs/DEMO.md is the same script by hand on the desktop app.

const ORIGINAL = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));
const REPO = new URL('../../', import.meta.url).pathname;
const TYPES = ['Composition', 'Aggregation', 'Assignment', 'Realization', 'Serving', 'Access', 'Influence', 'Triggering', 'Flow', 'Specialization', 'Association'];

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const fileText = (page: Page) => page.evaluate(() => new TextDecoder().decode(window.__strata.model!()!.save()));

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

/** Drags from a point by (dx, dy) screen pixels, in steps, as a pointer would. */
async function dragBy(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + (dx * i) / 8, from.y + (dy * i) / 8);
  await page.mouse.up();
}

test('the demo script: open, browse, edit, create, connect, undo, save, check', async ({ page }, info) => {
  test.setTimeout(240_000);
  // 1. Open Archisurance from the start screen.
  await openSample(page);

  // 2. Browse the tree: the model's folders, an element in them, its details in the inspector.
  await page.getByRole('tab', { name: 'Model' }).click();
  const tree = page.getByRole('tree', { name: 'Model' });
  await tree.locator('.tree-row[data-kind="folder"]', { hasText: 'Business' }).first().click();
  await tree.locator('.tree-row[data-kind="folder"]', { hasText: 'Actors' }).first().click();
  await tree.locator('.tree-row', { hasText: 'Customer' }).first().click();
  await expectInspectorTitle(page, 'Customer');
  await expect(page.locator('.inspector')).toContainText('Business Role');
  await page.getByRole('tab', { name: 'Views' }).click();

  // 3. Open views: each in its own tab, drawn in ArchiMate notation.
  await openView(page, 'Layered View');
  await expect(page.locator('.canvas-surface .react-flow__node-element').first()).toBeVisible();
  await openView(page, 'Business Process View');
  await expect(page.locator('.tab')).toHaveCount(2);
  await page.keyboard.press(`${mod}+1`);
  await page.waitForTimeout(250);

  // 4. Move "Damage Occured" and resize "Damage Claim"; both snap to the 12 px grid.
  const damage = (await node(page, '3782').boundingBox())!;
  await dragBy(page, { x: damage.x + 40, y: damage.y + 25 }, 46, 26);
  await node(page, '3787').click({ position: { x: 20, y: 10 } });
  const handle = (await node(page, '3787').locator('.react-flow__resize-control.handle.bottom.right').boundingBox())!;
  await dragBy(page, { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, 38, 10);

  // 5. Rename "Insurer" on the canvas.
  await node(page, '3791').click({ position: { x: 30, y: 10 } });
  await page.keyboard.press('Enter');
  await page.locator('.canvas-rename').fill('Insurance company');
  await page.locator('.canvas-rename').press('Enter');
  await expect(node(page, '3791')).toContainText('Insurance company');

  // 6. Documentation and a property for "Customer", in the inspector.
  await node(page, '3788').click({ position: { x: 30, y: 10 } });
  await expectInspectorTitle(page, 'Customer');
  const insp = page.locator('.inspector');
  await insp.getByLabel('Documentation').fill('A person or company holding a policy.');
  await insp.getByLabel('Documentation').blur();
  await insp.getByRole('button', { name: 'Add property' }).click();
  await insp.getByLabel('Key of the new property').fill('Segment');
  await insp.getByLabel('Value of the new property').fill('Retail');
  await insp.getByLabel('Value of the new property').press('Enter');
  await expect(insp.locator('.prop-row')).toHaveCount(1);

  // 7. Add an element: E at an empty spot, "bp" finds Business Process, then name it.
  const surface = (await page.locator('.canvas-surface').boundingBox())!;
  await page.mouse.click(surface.x + 20, surface.y + surface.height - 120); // clear the selection
  await page.mouse.move(surface.x + 760, surface.y + 330);
  await page.keyboard.press('e');
  const picker = page.getByRole('dialog', { name: 'Add element' });
  await picker.getByRole('combobox').fill('bp');
  await expect(picker.getByRole('option').first()).toContainText('Business Process');
  await picker.getByRole('combobox').press('Enter');
  await page.locator('.canvas-rename').fill('Assess fraud risk');
  await page.locator('.canvas-rename').press('Enter');
  const created = await page.evaluate(() => {
    const s = window.__strata.state!()!;
    const n = window.__strata.model!()!.view(s.active!)!.nodes.find((x) => x.name === 'Assess fraud risk')!;
    return { object: n.id, concept: n.concept! };
  });

  // 8. Draw a relationship from it to "Damage Claim": only the types ArchiMate 3.2 allows are
  //    offered (the core's rules), the rest are listed apart and disabled.
  await node(page, created.object).hover();
  const knob = (await node(page, created.object).locator('.dn-connect').boundingBox())!;
  const target = (await node(page, '3787').boundingBox())!;
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(knob.x + ((target.x + 30 - knob.x) * i) / 10, knob.y + ((target.y + 20 - knob.y) * i) / 10);
  await page.mouse.up();
  const pop = page.getByRole('dialog', { name: 'Choose a relationship' });
  const valid = await page.evaluate(([a, types]) => {
    const m = window.__strata.model!()!.relationshipsBetween(a as string, '673')!;
    return (types as string[]).filter((_, i) => m.forward & (1 << i));
  }, [created.concept, TYPES] as const);
  expect(valid).toContain('Access');
  expect(valid).not.toContain('Assignment');
  await expect(pop.getByRole('listbox', { name: 'Allowed relationships' }).locator('.connect-label')).toHaveText(valid);
  await pop.getByRole('button', { name: /Not allowed by ArchiMate 3\.2/ }).click();
  const refused = pop.getByRole('list', { name: 'Not allowed' }).getByRole('button');
  await expect(refused).toHaveCount(TYPES.length - valid.length);
  for (const b of await refused.all()) await expect(b).toBeDisabled();
  await pop.getByRole('option', { name: /Access/ }).click();
  await expect(page.getByRole('button', { name: /^Undo Create Access relationship from “Assess fraud risk” to “Damage Claim”/ })).toBeVisible();

  // 9. Undo: remove "Pay" from the view by mistake, and take it back.
  const beforeMistake = await fileText(page);
  await node(page, '3780').click({ position: { x: 30, y: 10 } });
  await page.keyboard.press('Backspace');
  await expect(node(page, '3780')).toHaveCount(0);
  await page.keyboard.press(`${mod}+z`);
  await expect(node(page, '3780')).toHaveCount(1);
  expect(await fileText(page)).toBe(beforeMistake);
  await expect(page.locator('.problems-btn')).toHaveText('No problems');

  // 10. Save: the browser downloads the file.
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press(`${mod}+s`)]);
  expect(download.suggestedFilename()).toBe('Archisurance.archimate');
  const saved = readFileSync(await download.path()).toString('utf8');
  await expect(page.locator('.dirty-dot')).toHaveCount(0);

  // The saved file differs only on the lines the demo touched.
  const { removed, added } = lineDiff(ORIGINAL, saved);
  const id = '"id-[0-9a-f]{32}"';
  expect(removed.map((l) => l.trim()).sort()).toEqual([
    '<bounds x="20" y="184" width="120" height="40"/>', // moved
    '<bounds x="480" y="24" width="100" height="50"/>', // resized
    '<child xsi:type="archimate:DiagramObject" id="3787" targetConnections="3804 3802 3803 3801" fillColor="#0080ff" archimateElement="673" type="1">', // a new connection ends here
    '<element xsi:type="archimate:BusinessRole" name="Customer" id="521"/>', // documented
    '<element xsi:type="archimate:BusinessRole" name="Insurer" id="514"/>', // renamed
  ].sort());
  const expected: [string, RegExp][] = [
    ['moved', /^ {8}<bounds x="(?!20")\d+" y="(?!184")\d+" width="120" height="40"\/>$/],
    ['resized', /^ {8}<bounds x="480" y="24" width="(?!100")\d+" height="(?!50")\d+"\/>$/],
    ['new target', new RegExp(`^ {6}<child xsi:type="archimate:DiagramObject" id="3787" targetConnections="3804 3802 3803 3801 id-[0-9a-f]{32}" fillColor="#0080ff" archimateElement="673" type="1">$`)],
    ['renamed', /^ {6}<element xsi:type="archimate:BusinessRole" name="Insurance company" id="514"\/>$/],
    ['documented', /^ {6}<element xsi:type="archimate:BusinessRole" name="Customer" id="521">$/],
    ['documentation', /^ {8}<documentation>A person or company holding a policy\.<\/documentation>$/],
    ['property', /^ {8}<property key="Segment" value="Retail"\/>$/],
    ['element end', /^ {6}<\/element>$/],
    ['new element', new RegExp(`^ {4}<element xsi:type="archimate:BusinessProcess" name="Assess fraud risk" id=${id}/>$`)],
    ['new relationship', new RegExp(`^ {4}<element xsi:type="archimate:AccessRelationship" id=${id} source="${created.concept}" target="673"/>$`)],
    ['new object', new RegExp(`^ {6}<child xsi:type="archimate:DiagramObject" id="${created.object}" archimateElement="${created.concept}">$`)],
    ['its bounds', /^ {8}<bounds x="\d+" y="\d+" width="120" height="55"\/>$/],
    ['its connection', new RegExp(`^ {8}<sourceConnection xsi:type="archimate:Connection" id=${id} source="${created.object}" target="3787" archimateRelationship="id-[0-9a-f]{32}"/>$`)],
    ['object end', /^ {6}<\/child>$/],
  ];
  const unmatched = added.filter((line) => !expected.some(([, re]) => re.test(line)));
  expect(unmatched, 'added lines the demo did not make').toEqual([]);
  for (const [what, re] of expected) expect(added.filter((l) => re.test(l)).length, what).toBeGreaterThan(0);
  expect(added).toHaveLength(14);
  // Line endings and the rest of the file are untouched.
  expect(saved.split('\n')).toHaveLength(ORIGINAL.split('\n').length + added.length - removed.length);

  // The saved file reopens with the changes.
  await page.evaluate((b) => window.__strata.openBytes!('Archisurance.archimate', b), [...new TextEncoder().encode(saved)]);
  await openView(page, 'Business Process View');
  await expect(node(page, '3791')).toContainText('Insurance company');
  await expect(node(page, created.object)).toContainText('Assess fraud risk');

  // `strata check` (the CLI, the same validator as the problems panel) finds nothing.
  const file = info.outputPath('Archisurance.archimate');
  writeFileSync(file, saved);
  const out = execFileSync('cargo', ['run', '-q', '-p', 'strata-cli', '--', 'check', file], { cwd: REPO, encoding: 'utf8', timeout: 180_000 });
  expect(out).toContain('0 errors, 0 warnings, 0 notes; 177 relationships checked against ArchiMate 3.2');
});
