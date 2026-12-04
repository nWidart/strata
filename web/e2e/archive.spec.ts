import { expect, fixture, openFixture, openView, test } from './helpers';

// Archi's archive format (M5): a ZIP with model.xml and images opens like any model, objects
// with an image show a placeholder, and saving writes the archive back (byte-identical while
// nothing changed, the images copied unchanged after an edit).

const ORIGINAL = fixture('archi/model_zipped');

test('an archive model opens, shows image placeholders and saves back as an archive', async ({ page }) => {
  await openFixture(page, 'archi/model_zipped');
  await expect(page.locator('.ws-toolbar .doc-name')).toHaveText('Zip Test');
  const info = await page.evaluate(() => {
    const m = window.__strata.model!()!;
    return { isArchive: m.isArchive, images: m.images, same: [...m.save()] };
  });
  expect(info.isArchive).toBe(true);
  expect(info.images.map((i) => i.path)).toEqual(['images/_F9Ip0Jb1EeOiBL92y1mEug.jpg', 'images/_Mpy0QJbjEeOMRJdWZYcr1g.png']);
  expect(info.same).toEqual(ORIGINAL);

  await openView(page, 'View1');
  const placeholders = page.locator('.canvas-surface .dn-image');
  await expect(placeholders).toHaveCount(2);
  await expect(placeholders.first()).toHaveAttribute('data-image', 'images/_Mpy0QJbjEeOMRJdWZYcr1g.png');
  // The inspector says where the image is kept.
  await page.locator('.react-flow__node').first().click();
  const section = page.locator('.inspector .insp-section', { hasText: 'Image' });
  await expect(section).toContainText('_Mpy0QJbjEeOMRJdWZYcr1g.png');
  await expect(section).toContainText('25.9 KB');

  // An edit is saved into model.xml; the file stays a ZIP.
  await page.evaluate(() => window.__strata.model!()!.execute({ type: 'rename', id: 'id-9e7f2e0dbf484497b1e0f3937033e5cb', name: 'Renamed' }));
  const saved = await page.evaluate(() => [...window.__strata.model!()!.save()]);
  expect(saved.slice(0, 4)).toEqual([0x50, 0x4b, 0x03, 0x04]);
  expect(saved).not.toEqual(ORIGINAL);
  // model.xml (the first entry) is dated today, as Archi dates what it saves; the original's
  // date was older.
  const now = new Date();
  const today = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const dateOf = (zip: number[]) => zip[12] | (zip[13] << 8);
  expect(dateOf(ORIGINAL)).not.toBe(today);
  expect(dateOf(saved)).toBe(today);
  // Undo gives the original bytes back.
  await page.evaluate(() => window.__strata.model!()!.undo());
  expect(await page.evaluate(() => [...window.__strata.model!()!.save()])).toEqual(ORIGINAL);
});
