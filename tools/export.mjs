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

// `extra`: assets only the page can make, such as the drawn menu pictures
// of the Pictures layout ({ menuPictures: { item: PNG bytes } }); without
// them such a theme cannot be exported from the command line.
export async function exportTheme(theme, extra = {}) {
  const t = normalize(theme);
  const font = fontById(t.font.id);
  const dir = join(root, 'web', 'fonts', font.id);
  const entries = themeEntries(t, {
    font: new Uint8Array(await readFile(join(dir, font.file))),
    fontLicense: await readFile(join(dir, 'OFL.txt'), 'utf8'),
    ...extra,
  });
  return makeZip(entries);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [src, dest] = process.argv.slice(2);
  if (!src || !dest) {
    console.error('usage: node tools/export.mjs <theme.json> <out.muxthm>');
    process.exit(2);
  }
  let zip;
  try {
    zip = await exportTheme(JSON.parse(await readFile(src, 'utf8')));
  } catch (e) {
    console.error(`${src}: ${e.message}`);
    process.exit(1);
  }
  await writeFile(dest, zip);
  console.log(`${dest}: ${zip.length} bytes`);
}
