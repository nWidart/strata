// Makes a pack's vendor icons: for each kind of presets/packs/<pack>/manifest.json whose icon is a
// PNG, finds its vendor file (`vendorIcon`) in the vendor's icon set, unzipped into a folder, and
// draws it at the pack's icon size, unmodified otherwise (aspect ratio kept, centred), with the
// same code the app uses for icons a user brings (web/src/packIcons.ts). Then run
// scripts/build-packs. Needs Google Chrome and `npm install` in web/.
//
//   node scripts/vendor-icons.ts azure ~/Downloads/Azure_Public_Service_Icons
import { createRequire } from 'node:module';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICON_SIZE, bestIcon, renderIcon } from '../web/src/packIcons.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [pack, folder] = process.argv.slice(2);
if (!pack || !folder) {
  console.error('usage: node scripts/vendor-icons.ts <pack> <unzipped vendor icon folder>');
  process.exit(2);
}
const packDir = join(root, 'presets/packs', pack);
const manifest = JSON.parse(readFileSync(join(packDir, 'manifest.json'), 'utf8'));
const files: string[] = [];
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else files.push(relative(folder, path));
  }
};
walk(folder);

const require = createRequire(join(root, 'web/package.json'));
const { chromium } = require('@playwright/test');
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome' });
const page = await browser.newPage();
let missing = 0;
for (const entry of manifest.entries) {
  if (!entry.icon.endsWith('.png')) continue;
  const file = bestIcon(entry, files);
  if (!file) {
    console.error(`${entry.name}: no file matches ${JSON.stringify(entry.vendorIcon ?? entry.icon)}`);
    missing++;
    continue;
  }
  const bytes = [...readFileSync(join(folder, file))];
  const png: number[] = await page.evaluate(
    async ([fn, bytes, svg, size]: [string, number[], boolean, number]) => {
      const render = (0, eval)(`(${fn})`);
      return [...(await render(new Uint8Array(bytes), svg, size))];
    },
    [renderIcon.toString(), bytes, file.toLowerCase().endsWith('.svg'), ICON_SIZE],
  );
  writeFileSync(join(packDir, 'icons', entry.icon), Uint8Array.from(png));
  console.log(`${entry.icon} <- ${file}`);
}
await browser.close();
process.exit(missing ? 1 : 0);
