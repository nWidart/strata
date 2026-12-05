import type { Page } from '@playwright/test';
import { expect, fixture, node, openFixture, openView, test } from './helpers';

// Specializations shown (Phase 2, S1): fixtures/specializations.archimate, an archive Archi
// saved. Objects draw their specialization's image (or their own) at Archi's position, the tree
// and the inspector name the specialization, and nothing changes in the file.

const AKS = 'images/_s1AksIcon00YQI9BEfCZHKJ.png';
const FUNCTION = 'images/_s1FuncIcon0YQI9BEfCZHKJ.png';
const PHOTO = 'images/_s1Photo0000YQI9BEfCZHKJ.png';

/** The drawn image of an object: its source's archive entry, size and CSS placement. */
const drawn = (page: Page, id: string) =>
  node(page, id).locator('.dn-img img, img.dn-image-object').evaluateAll((imgs) => imgs.map((el) => {
    const img = el as HTMLImageElement;
    const s = getComputedStyle(img);
    return { src: img.src, width: img.naturalWidth, height: img.naturalHeight, position: s.objectPosition, fit: s.objectFit };
  }));

/** The colour of an object's pixel as drawn on screen, at view coordinates relative to its
 *  box (scaled by the canvas zoom: the box is 120 px wide in the view). */
async function pixel(page: Page, id: string, x: number, y: number) {
  await page.mouse.move(0, 0);
  const png = await node(page, id).screenshot({ animations: 'disabled' });
  return page.evaluate(async ([data, px, py]) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const zoom = bitmap.width / 120;
    return [...ctx.getImageData(Math.round((px as number) * zoom), Math.round((py as number) * zoom), 1, 1).data.slice(0, 3)];
  }, [png.toString('base64'), x, y] as const);
}

test('objects draw specialization images where Archi puts them', async ({ page }) => {
  await openFixture(page, 'specializations');
  await openView(page, 'Specializations');
  const url = (path: string) => page.evaluate((p) => window.__strata.model!()!.imageUrl(p), path);
  const aks = await url(AKS);
  expect(aks).toMatch(/^blob:/);

  // Every position of the 32 px AKS image, at its pixel size; 9 covers the box.
  const positions = ['0% 0%', '50% 0%', '100% 0%', '0% 50%', '50% 50%', '100% 50%', '0% 100%', '50% 100%', '100% 100%'];
  for (const [p, position] of positions.entries()) {
    await expect.poll(() => drawn(page, `o-pos${p}`)).toEqual([{ src: aks, width: 32, height: 32, position, fit: 'none' }]);
  }
  expect(await drawn(page, 'o-fill')).toEqual([expect.objectContaining({ src: aks, fit: 'cover' })]);
  // The image takes the type icon's place, unless the object says otherwise (iconVisible).
  await expect(node(page, 'o-pos2').locator('.am-glyph')).toHaveCount(0);
  await expect(node(page, 'o-always').locator('.am-glyph')).toHaveCount(1);
  expect(await drawn(page, 'o-always')).toEqual([expect.objectContaining({ src: await url(FUNCTION) })]);
  await expect(node(page, 'o-never').locator('.am-glyph')).toHaveCount(0);
  // No image: a specialization without one, and an own image without imageSource (ignored).
  for (const id of ['o-vm', 'o-plain', 'o-ignored']) {
    expect(await drawn(page, id)).toEqual([]);
    await expect(node(page, id).locator('.am-glyph')).toHaveCount(1);
  }
  // imageSource 1 draws the object's own image; groups, notes, references and images theirs.
  const photo = await url(PHOTO);
  expect(await drawn(page, 'o-custom')).toEqual([expect.objectContaining({ src: photo, position: '50% 50%' })]);
  expect(await drawn(page, 'o-group')).toEqual([expect.objectContaining({ src: photo, position: '100% 0%' })]);
  expect(await drawn(page, 'o-note')).toEqual([expect.objectContaining({ src: photo, fit: 'cover' })]);
  expect(await drawn(page, 'o-reference')).toEqual([expect.objectContaining({ src: photo, position: '0% 100%' })]);
  await expect(node(page, 'o-reference').locator('.dn-ref-icon')).toHaveCount(0);
  expect(await drawn(page, 'o-image')).toEqual([expect.objectContaining({ src: aks, fit: 'fill' })]);

  // And painted there, at its pixel size: the hexagon's blue centre is 16 px in from the
  // top-left corner at position 0 and from the bottom-right one at position 8.
  const blue = [0, 110, 200];
  expect(await pixel(page, 'o-pos0', 16, 16)).toEqual(blue);
  expect(await pixel(page, 'o-pos0', 104, 39)).not.toEqual(blue);
  expect(await pixel(page, 'o-pos8', 104, 39)).toEqual(blue);
  expect(await pixel(page, 'o-pos8', 16, 16)).not.toEqual(blue);

  // Showing them changed nothing.
  expect(await page.evaluate(() => [...window.__strata.model!()!.save()])).toEqual(fixture('specializations'));
});

/** Opens a top-level folder of the model tree (selecting a concept may have opened it). */
async function expand(page: Page, folder: string) {
  const row = page.locator('.tree-row[data-kind="folder"]', { hasText: folder });
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
}

test('the tree and the inspector name the specialization', async ({ page }) => {
  await openFixture(page, 'specializations');
  await openView(page, 'Specializations');
  await node(page, 'o-orders').click();
  const row = page.locator('.inspector .insp-specialization').first();
  const chosen = row.getByRole('combobox', { name: 'Specialization' });
  await expect(chosen).toHaveText('Azure Function');
  await expect(row.locator('img')).toHaveCount(1);
  await node(page, 'o-plain').click();
  await expect(chosen).toHaveText('None');

  // The model tree: the specialization's image as the icon and its name after the concept's.
  await page.getByRole('tab', { name: 'Model', exact: true }).click();
  await expand(page, 'Technology');
  const cluster = page.locator('.tree-row', { hasText: 'Cluster' });
  await expect(cluster.locator('.tree-spec')).toHaveText('AKS Cluster');
  await expect(cluster.locator('.spec-image img')).toHaveCount(1);
  const vm = page.locator('.tree-row', { hasText: 'Legacy VM' });
  await expect(vm.locator('.tree-spec')).toHaveText('Virtual Machine');
  await expect(vm.locator('.spec-image')).toHaveCount(0);

  // A relationship's specialization (never with an image).
  await expand(page, 'Relations');
  await page.locator('.tree-row', { hasText: 'calls' }).click();
  await expect(chosen).toHaveText('Calls');
  await expect(row.locator('img')).toHaveCount(0);
});

test('image URLs are made once per model and revoked when it closes', async ({ page }) => {
  await openFixture(page, 'specializations');
  const result = await page.evaluate(async ([bytes, path]) => {
    const m = window.__strata.openModel(new Uint8Array(bytes as number[]));
    const url = m.imageUrl(path as string)!;
    const again = m.imageUrl(path as string);
    const before = (await fetch(url)).ok;
    const missing = m.imageUrl('images/none.png');
    m.close();
    const after = await fetch(url).then((r) => r.ok, () => false);
    return { same: url === again, before, after, missing };
  }, [fixture('specializations'), AKS] as const);
  expect(result).toEqual({ same: true, before: true, after: false, missing: null });
});
