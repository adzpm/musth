// Export a theme JSON to a .muxthm from the command line, without the page:
//   node tools/export.mjs web/variants/1-paper.json out/paper.muxthm
// A wallpaper image and the Theme Picker preview are only made by the page
// (they need a canvas), so this export leaves them out.

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize, themeEntries } from '../web/scheme.js';
import { fontById } from '../web/fonts.js';
import { makeZip } from '../web/zip.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export async function exportTheme(theme) {
  const t = normalize(theme);
  const font = fontById(t.font.id);
  const dir = join(root, 'web', 'fonts', font.id);
  const entries = themeEntries(t, {
    font: new Uint8Array(await readFile(join(dir, font.file))),
    fontLicense: await readFile(join(dir, 'OFL.txt'), 'utf8'),
  });
  return makeZip(entries);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [src, dest] = process.argv.slice(2);
  if (!src || !dest) {
    console.error('usage: node tools/export.mjs <theme.json> <out.muxthm>');
    process.exit(2);
  }
  const zip = await exportTheme(JSON.parse(await readFile(src, 'utf8')));
  await writeFile(dest, zip);
  console.log(`${dest}: ${zip.length} bytes`);
}
