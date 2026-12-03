import { readFileSync } from 'node:fs';
import { open, test, expect } from './helpers';

const fixture = (name: string) => [...readFileSync(new URL(`../../fixtures/archi/${name}.archimate`, import.meta.url))];

test('the core opens Archisurance and saves it byte for byte', async ({ page }) => {
  await open(page);
  const bytes = fixture('Archisurance');
  const result = await page.evaluate((input) => {
    const model = window.__strata.openModel(new Uint8Array(input));
    const saved = model.save();
    model.close();
    const same = saved.length === input.length && saved.every((b, i) => b === input[i]);
    return { summary: model.summary, same };
  }, bytes);
  expect(result.same).toBe(true);
  expect(result.summary.name).toBe('Archisurance');
  expect(result.summary.version).toBe('5.0.0');
  expect(result.summary.stats).toMatchObject({
    folders: 26, elements: 120, relationships: 176, views: 17, diagramObjects: 222,
    connections: 199, bendpoints: 38, groups: 15, viewReferences: 12, dangling: 0,
  });
});

test('the core refuses damaged archives and pre-4.0 models with a message', async ({ page }) => {
  await open(page);
  const zipped = fixture('model_zipped');
  for (const [input, message] of [[zipped.slice(0, zipped.length / 2), 'the archive is damaged'], [fixture('compatibility_test2'), 'older than 4.0.0']] as const) {
    const error = await page.evaluate((input) => {
      try {
        window.__strata.openModel(new Uint8Array(input));
        return '';
      } catch (e) {
        return (e as Error).message;
      }
    }, input);
    expect(error).toContain(message);
  }
});
