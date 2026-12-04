import type { Page } from '@playwright/test';
import { expect, fixture, mod, openFixture, openSample, openView, test } from './helpers';

// Connecting (M4): the knob drag and R, dimming of what the rules do not allow, the popover
// (only valid types, line previews, numbers, Enter, reverse, the disabled rest), refusals,
// creating both ends on empty canvas, and objects taking presses before connections drawn over
// them. Relationship rules come from the core; these tests ask it what to expect.

const CASES = new TextDecoder().decode(new Uint8Array(fixture('viewer-cases')));
const ARCHISURANCE = new TextDecoder().decode(new Uint8Array(fixture('archi/Archisurance')));

const fileText = (page: Page) => page.evaluate(() => new TextDecoder().decode(window.__strata.model!()!.save()));
const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

async function centre(page: Page, id: string) {
  const b = (await node(page, id).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** The labels of the relationship types allowed from one concept to another, per the core. */
const allowed = (page: Page, a: string, b: string, reverse = false) => page.evaluate(([a, b, reverse]) => {
  const m = window.__strata.model!()!.relationshipsBetween(a as string, b as string)!;
  const mask = reverse ? m.reverse : m.forward;
  return ['Composition', 'Aggregation', 'Assignment', 'Realization', 'Serving', 'Access', 'Influence', 'Triggering', 'Flow', 'Specialization', 'Association']
    .filter((_, i) => mask & (1 << i));
}, [a, b, reverse] as const);

async function openCases(page: Page) {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await page.keyboard.press(`${mod}+1`);
  await page.waitForTimeout(200);
}

/** Presses the knob of `from` and moves (in steps) to the centre of `to`, without releasing. */
async function dragKnob(page: Page, from: string, to: { x: number; y: number }) {
  await node(page, from).hover();
  const knob = node(page, from).locator('.dn-connect');
  await expect(knob).toBeVisible();
  const k = (await knob.boundingBox())!;
  await page.mouse.move(k.x + k.width / 2, k.y + k.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(k.x + ((to.x - k.x) * i) / 10, k.y + ((to.y - k.y) * i) / 10);
}

test('dragging from the knob dims what cannot be related and lists only valid types', async ({ page }) => {
  await openCases(page);
  await dragKnob(page, 'd-actor', await centre(page, 'd-role'));
  // While dragging: the source, valid targets ringed, notes and groups dimmed.
  await expect(page.locator('.canvas-surface')).toHaveClass(/connecting/);
  await expect(node(page, 'd-actor')).toHaveAttribute('data-connect', 'source');
  await expect(node(page, 'd-role')).toHaveAttribute('data-connect', 'valid');
  await expect(node(page, 'd-role')).toHaveClass(/connect-hover/);
  await expect(node(page, 'd-note')).toHaveAttribute('data-connect', 'invalid');
  await expect(node(page, 'd-group')).toHaveAttribute('data-connect', 'invalid');
  expect(await node(page, 'd-note').evaluate((el) => getComputedStyle(el).opacity)).toBe('0.4');
  await expect(page.locator('.hint-pill')).toContainText('Connecting from “Customer”');
  await page.mouse.up();
  await expect(page.locator('.canvas-surface')).not.toHaveClass(/connecting/);
  // The popover: valid types only, numbered, each with a line preview.
  const pop = page.getByRole('dialog', { name: 'Choose a relationship' });
  await expect(pop.locator('.connect-end')).toHaveText(['Customer', 'Insurant']);
  const valid = await allowed(page, 'actor', 'role');
  const options = pop.getByRole('listbox', { name: 'Allowed relationships' }).getByRole('option');
  await expect(options.locator('.connect-label')).toHaveText(valid);
  await expect(options.locator('.connect-num')).toHaveText(valid.map((_, i) => String(i + 1)));
  await expect(options.locator('svg.rel-glyph')).toHaveCount(valid.length);
  // The rest: collapsed, then shown disabled.
  const toggle = pop.getByRole('button', { name: /Not allowed by ArchiMate 3\.2/ });
  await expect(toggle).toContainText(String(11 - valid.length));
  await expect(pop.getByRole('list', { name: 'Not allowed' })).toHaveCount(0);
  await toggle.click();
  const rest = pop.getByRole('list', { name: 'Not allowed' }).getByRole('button');
  await expect(rest).toHaveCount(11 - valid.length);
  for (const b of await rest.all()) await expect(b).toBeDisabled();
  // A number picks: 1 is the first valid type.
  await pop.press('1');
  await expect(pop).toHaveCount(0);
  const text = await fileText(page);
  const rel = valid[0].replace(' ', '');
  expect(text).toMatch(new RegExp(`<element xsi:type="archimate:${rel}Relationship" id="id-[0-9a-f]{32}" source="actor" target="role"/>`));
  expect((await page.evaluate(() => window.__strata.state!()!)).selection).toHaveLength(1);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('Enter takes the last-used type when it is allowed, else the first', async ({ page }) => {
  await openCases(page);
  await page.evaluate(() => localStorage.setItem('strata.lastRelationship', 'FlowRelationship'));
  await dragKnob(page, 'd-actor', await centre(page, 'd-role'));
  await page.mouse.up();
  const pop = page.getByRole('dialog', { name: 'Choose a relationship' });
  await expect(pop.locator('.connect-item.active .connect-label')).toHaveText('Flow');
  await pop.press('Enter');
  expect(await fileText(page)).toMatch(/archimate:FlowRelationship" id="id-[0-9a-f]{32}" source="actor" target="role"/);
  await page.keyboard.press(`${mod}+z`);
  // Access is not allowed from an actor to a role: Enter takes the first.
  await page.evaluate(() => localStorage.setItem('strata.lastRelationship', 'AccessRelationship'));
  await dragKnob(page, 'd-actor', await centre(page, 'd-role'));
  await page.mouse.up();
  const first = (await allowed(page, 'actor', 'role'))[0];
  await expect(pop.locator('.connect-item.active .connect-label')).toHaveText(first);
  await pop.press('Enter');
  await expect(pop).toHaveCount(0);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('a type allowed only the other way round is offered as “Reverse direction”', async ({ page }) => {
  await openCases(page);
  // Assignment goes from the actor to the role, not back.
  expect(await allowed(page, 'role', 'actor')).not.toContain('Assignment');
  expect(await allowed(page, 'role', 'actor', true)).toContain('Assignment');
  await dragKnob(page, 'd-role', await centre(page, 'd-actor'));
  await page.mouse.up();
  const pop = page.getByRole('dialog', { name: 'Choose a relationship' });
  await expect(pop.getByRole('option', { name: /Assignment/ })).toHaveCount(0);
  const reverse = pop.getByRole('button', { name: /Reverse direction/ });
  await expect(reverse).toContainText('Assignment');
  await pop.press('r');
  await expect(pop.locator('.connect-end')).toHaveText(['Customer', 'Insurant']);
  await pop.getByRole('option', { name: /Assignment/ }).click();
  expect(await fileText(page)).toMatch(/archimate:AssignmentRelationship" id="id-[0-9a-f]{32}" source="actor" target="role"/);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('an invalid target is refused with the reason and changes nothing', async ({ page }) => {
  await openCases(page);
  await dragKnob(page, 'd-actor', await centre(page, 'd-note'));
  await page.mouse.up();
  await expect(page.getByRole('dialog', { name: 'Choose a relationship' })).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText('take plain connections');
  expect(await fileText(page)).toBe(CASES);
  // Nor can the core be made to create one the rules refuse.
  const refused = await page.evaluate(() => {
    try {
      window.__strata.model!()!.execute({ type: 'connect', view: 'v-cases', source: 'd-object', target: 'd-actor', relationshipType: 'AssignmentRelationship' });
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  });
  expect(refused).toBe('ArchiMate 3.2 does not allow Assignment from Business Object to Business Actor');
  expect(await fileText(page)).toBe(CASES);
});

test('R connects from the selection to the next click; Escape cancels', async ({ page }) => {
  await openCases(page);
  await node(page, 'd-object').click({ position: { x: 20, y: 8 } });
  await page.keyboard.press('r');
  await expect(page.locator('.hint-pill')).toContainText('click a target');
  await expect(node(page, 'd-object')).toHaveAttribute('data-connect', 'source');
  await page.keyboard.press('Escape');
  await expect(page.locator('.canvas-surface')).not.toHaveClass(/connecting/);
  await expect(page.locator('.hint-pill')).toHaveCount(0);
  // With nothing selected, R asks for the source first.
  await page.keyboard.press('Escape');
  await page.keyboard.press('r');
  await expect(page.locator('.hint-pill')).toContainText('click the element or relationship to start from');
  const app = await centre(page, 'd-app');
  await node(page, 'd-object').click({ position: { x: 20, y: 8 } });
  await page.mouse.click(app.x, app.y);
  const pop = page.getByRole('dialog', { name: 'Choose a relationship' });
  await expect(pop.locator('.connect-end')).toHaveText(['Claim', 'Claims system']);
  await pop.press('Escape');
  await expect(pop).toHaveCount(0);
  expect(await fileText(page)).toBe(CASES);
});

test('dropping on empty canvas creates the element and the relationship in one step', async ({ page }) => {
  await openCases(page);
  const surface = (await page.locator('.canvas-surface').boundingBox())!;
  const empty = { x: surface.x + surface.width - 120, y: surface.y + 60 };
  await dragKnob(page, 'd-actor', empty);
  await page.mouse.up();
  const picker = page.getByRole('dialog', { name: 'New element related to “Customer”' });
  await expect(picker).toBeVisible();
  await picker.getByRole('combobox').fill('brole');
  await expect(picker.getByRole('option').first()).toContainText('Business Role');
  await picker.getByRole('combobox').press('Enter');
  const pop = page.getByRole('dialog', { name: 'Choose a relationship' });
  await expect(pop.locator('.connect-end')).toHaveText(['Customer', 'Business Role']);
  await pop.press('Enter');
  await expect(page.locator('.canvas-rename')).toHaveValue('Business Role');
  await page.locator('.canvas-rename').fill('Claimant');
  await page.locator('.canvas-rename').press('Enter');
  const text = await fileText(page);
  const id = /<element xsi:type="archimate:BusinessRole" name="Claimant" id="(id-[0-9a-f]{32})"\/>/.exec(text)![1];
  expect(text).toMatch(new RegExp(`source="actor" target="${id}"/>`));
  // Undo: the rename, then the element, its object, the relationship and its connection at once.
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('from a relationship, only types it can be related to are offered', async ({ page }) => {
  await openCases(page);
  // Press the line of the assignment (not where the association ends on it).
  const at = await page.evaluate(() => {
    const p = document.querySelector('.react-flow__edge[data-id="c-assign"] path.am-edge') as SVGPathElement;
    const pt = p.getPointAtLength(p.getTotalLength() * 0.3);
    const m = p.getScreenCTM()!;
    return { x: pt.x * m.a + pt.y * m.c + m.e, y: pt.x * m.b + pt.y * m.d + m.f };
  });
  await page.mouse.click(at.x, at.y);
  expect((await page.evaluate(() => window.__strata.state!()!)).selection).toEqual(['c-assign']);
  await page.keyboard.press('r');
  const surface = (await page.locator('.canvas-surface').boundingBox())!;
  await page.mouse.click(surface.x + surface.width - 120, surface.y + 60);
  const picker = page.getByRole('dialog', { name: /New element related to/ });
  // A relationship may be associated with an element, never with a junction.
  await picker.getByRole('combobox').fill('junction');
  await expect(picker.locator('.picker-empty')).toBeVisible();
  await picker.getByRole('combobox').fill('business object');
  await picker.getByRole('combobox').press('Enter');
  const pop = page.getByRole('dialog', { name: 'Choose a relationship' });
  await expect(pop.getByRole('listbox').getByRole('option').locator('.connect-label')).toHaveText(['Association']);
  await pop.press('Enter');
  await page.locator('.canvas-rename').press('Escape');
  expect(await fileText(page)).toMatch(/archimate:AssociationRelationship" id="id-[0-9a-f]{32}" source="r-assign" target="id-/);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('in a dense view a press near a crossing line grabs the box under it', async ({ page }) => {
  await openSample(page);
  await openView(page, 'Business Function View');
  await page.keyboard.press(`${mod}+1`);
  await page.waitForTimeout(250);
  // Connection 3745 runs across the "Insurer" box (3733) between two of its children. A press
  // 5 px beside the line, inside the box, would be the line's with a 12 px hit area.
  const at = await page.evaluate(() => {
    const p = document.querySelector('.react-flow__edge[data-id="3745"] path.am-edge') as SVGPathElement;
    const len = p.getTotalLength();
    const m = p.getScreenCTM()!;
    const scr = (q: DOMPoint) => ({ x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f });
    for (const f of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      const a = scr(p.getPointAtLength(len * f)), b = scr(p.getPointAtLength(len * f + 1));
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      for (const side of [1, -1]) {
        const pt = { x: a.x - ((b.y - a.y) / d) * 5 * side, y: a.y + ((b.x - a.x) / d) * 5 * side };
        const top = document.elementsFromPoint(pt.x, pt.y).map((el) => el.closest('.react-flow__node')?.getAttribute('data-id')).find(Boolean);
        if (top === '3733') return { press: pt, line: a };
      }
    }
    return null;
  });
  expect(at).not.toBeNull();
  const before = await page.evaluate(() => window.__strata.model!()!.view('3722')!.nodes.find((n) => n.id === '3733')!.bounds);
  await page.mouse.move(at!.press.x, at!.press.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(at!.press.x + 6 * i, at!.press.y);
  await page.mouse.up();
  const after = await page.evaluate(() => window.__strata.model!()!.view('3722')!.nodes.find((n) => n.id === '3733')!.bounds);
  expect(after.x).toBeGreaterThan(before.x);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(ARCHISURANCE);
  // On the line itself, the line still takes the click.
  await page.mouse.move(at!.line.x + 30, at!.line.y + 30);
  await page.mouse.click(at!.line.x, at!.line.y);
  expect((await page.evaluate(() => window.__strata.state!()!)).selection).toEqual(['3745']);
});

test('the relationship popover sits beside the target, never over it', async ({ page }) => {
  await openCases(page);
  const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  await dragKnob(page, 'd-actor', await centre(page, 'd-role'));
  await page.mouse.up();
  const pop = page.getByRole('dialog', { name: 'Choose a relationship' });
  await expect(pop).toBeVisible();
  const p = (await pop.boundingBox())!;
  expect(overlaps(p, (await node(page, 'd-role').boundingBox())!)).toBe(false);
  // Inside the canvas.
  const s = (await page.locator('.canvas-surface').boundingBox())!;
  expect(p.x >= s.x && p.y >= s.y && p.x + p.width <= s.x + s.width && p.y + p.height <= s.y + s.height).toBe(true);
  await pop.press('Escape');
});
