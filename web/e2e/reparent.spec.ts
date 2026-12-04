import type { Page } from '@playwright/test';
import { changed, expect, fileText, fixture, mod, node, openFixture, openView, test } from './helpers';

// Moving objects into and out of containers, as Archi's drop on an element's box or a group:
// the container under the pointer is outlined while dragging; dropped inside an element, a
// popover offers Archi's nested relationships, and the move and the chosen relationship are one
// undo step.

const CASES = new TextDecoder().decode(new Uint8Array(fixture('viewer-cases')));
type P = { x: number; y: number };

const parentOf = (page: Page, id: string) =>
  page.evaluate((i) => window.__strata.model!()!.view('v-cases')!.nodes.find((n) => n.id === i)!.parent, id);

/** The relationships of the model between two elements, as `type` strings. */
const relationshipsBetween = (page: Page, source: string, target: string) =>
  fileText(page).then((t) =>
    [...t.matchAll(/<element xsi:type="archimate:(\w+Relationship)" id="[^"]+" source="([^"]+)" target="([^"]+)"/g)]
      .filter((m) => m[2] === source && m[3] === target)
      .map((m) => m[1]));

async function topLeftOf(page: Page, id: string): Promise<P> {
  const b = (await node(page, id).boundingBox())!;
  return { x: b.x + 30, y: b.y + 30 };
}

/** Presses on `from`, moves by (dx, dy) in steps, and leaves the button down. */
async function dragTo(page: Page, from: P, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + (dx * i) / 8, from.y + (dy * i) / 8);
}

async function openCases(page: Page) {
  await openFixture(page, 'viewer-cases');
  await openView(page, 'Cases');
  await page.keyboard.press(`${mod}+1`);
  await page.waitForTimeout(250);
}

test('dropping an element inside another offers its nested relationships', async ({ page }) => {
  await openCases(page);
  await node(page, 'd-goal').click();
  const edges = await page.locator('.react-flow__edge').count();
  // Goal (700, 300) down into the grouping (700, 420, 300 x 120): outlined while dragging.
  await dragTo(page, await topLeftOf(page, 'd-goal'), 0, 150);
  await expect(node(page, 'd-grouping')).toHaveClass(/drop-target/);
  await page.mouse.up();
  await expect(node(page, 'd-grouping')).not.toHaveClass(/drop-target/);
  const pop = page.getByRole('dialog', { name: 'New nested relationship' });
  await expect(pop).toBeVisible();
  await expect(pop.getByRole('option').first()).toContainText('Composition');
  await expect(pop.getByRole('option').nth(1)).toContainText('Aggregation');
  // Nothing is written until a choice is made.
  expect(await fileText(page)).toBe(CASES);
  await page.keyboard.press('2');
  await expect(pop).toBeHidden();
  expect(await parentOf(page, 'd-goal')).toBe('d-grouping');
  expect(await relationshipsBetween(page, 'grouping', 'goal')).toEqual(['AggregationRelationship']);
  // The connection is hidden, as Archi hides a nested one.
  await expect(page.locator('.react-flow__edge')).toHaveCount(edges);
  await expect(page.getByRole('button', { name: 'Undo Move “Pay fast” into “Front office”' })).toBeVisible();
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('None, or Esc, moves the element in without a relationship', async ({ page }) => {
  await openCases(page);
  await node(page, 'd-goal').click();
  await dragTo(page, await topLeftOf(page, 'd-goal'), 0, 150);
  await page.mouse.up();
  await expect(page.getByRole('dialog', { name: 'New nested relationship' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await parentOf(page, 'd-goal')).toBe('d-grouping');
  expect(await relationshipsBetween(page, 'grouping', 'goal')).toEqual([]);
  // The move's lines: the goal's block now sits in the grouping, one level deeper.
  const text = await fileText(page);
  expect(text).toMatch(/\n {8}<child xsi:type="archimate:DiagramObject" id="d-goal" [^\n]*>\n {10}<bounds [^\n]*\/>\n {8}<\/child>\n {6}<\/child>/);
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});

test('several elements dropped inside get one relationship each, or none', async ({ page }) => {
  await openCases(page);
  await node(page, 'd-goal').click();
  await node(page, 'd-driver').click({ modifiers: ['Shift'] });
  await dragTo(page, await topLeftOf(page, 'd-goal'), 0, 150);
  await page.mouse.up();
  const pop = page.getByRole('dialog', { name: 'New nested relationships' });
  await expect(pop).toBeVisible();
  await pop.getByLabel('Relationship to “Customer satisfaction”').selectOption({ label: '(none)' });
  await pop.getByRole('button', { name: /Create/ }).click();
  expect(await parentOf(page, 'd-goal')).toBe('d-grouping');
  expect(await parentOf(page, 'd-driver')).toBe('d-grouping');
  expect(await relationshipsBetween(page, 'grouping', 'goal')).toEqual(['CompositionRelationship']);
  expect(await relationshipsBetween(page, 'grouping', 'driver')).toEqual([]);
  await expect(page.getByRole('button', { name: 'Undo Move 2 objects into “Front office”' })).toBeVisible();
});

test('dragging an object out of a group puts it at the top of the view', async ({ page }) => {
  await openCases(page);
  await node(page, 'd-event').click();
  // The event (36, 430 in the view) out of the group, to empty canvas below and right.
  await dragTo(page, await topLeftOf(page, 'd-event'), 264, 72);
  await page.mouse.up();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await parentOf(page, 'd-event')).toBe(null);
  const { removed, added } = changed(CASES, await fileText(page));
  expect(removed[0]).toMatch(/^ {8}<child xsi:type="archimate:DiagramObject" id="d-event"/);
  expect(added.some((l) => /^ {6}<child xsi:type="archimate:DiagramObject" id="d-event"/.test(l))).toBe(true);
  await expect(page.getByRole('button', { name: 'Undo Move “Claim received” out of “Claims”' })).toBeVisible();
  await page.keyboard.press(`${mod}+z`);
  expect(await fileText(page)).toBe(CASES);
});
