// Export a theme JSON to a .muxthm from the command line, without the page:
//   node tools/export.mjs theme.json out/theme.muxthm
// (The bundled variants draw their boot pictures, which only the page can;
// tests/vectors/frozen-variants/1-paper.json is a theme this exports.)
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
// `acceptOwnFont`: a font of the theme's own is exported only when the user
// says so (--accept-own-font): it reaches the console as it is and runs
// there, and nothing here can re-encode it. It must pass the strict check in
// any case (normalize drops a font that does not).
// `acceptOwnIcons`: the page draws your own PNG icons again before they go
// to the console; this export cannot, so it writes them as they are only
// when the user says so (--accept-own-icons). SVG icons are cleaned the same
// way on both paths (normalize keeps only elements plutosvg draws).
export async function exportTheme(theme, extra = {}, { acceptOwnFont = false, acceptOwnIcons = false } = {}) {
  const t = normalize(theme);
  const pngIcons = Object.keys(t.icons.custom).filter((k) => t.icons.custom[k].startsWith('data:image/png'));
  if (pngIcons.length && !acceptOwnIcons) {
    throw new Error(`the theme has icons of its own as PNG (${pngIcons.join(', ')}), which only the page can draw again; export them as they are only if you trust where the theme came from, with --accept-own-icons`);
  }
  if ((t.font.id === 'own' || t.font.charge === 'own') && !acceptOwnFont) {
    throw new Error('the theme has a font of its own, which reaches the console as it is and runs there; export it only if you trust where the theme came from, with --accept-own-font');
  }
  // A bundled font from web/fonts, or the user's own from the theme file.
  const load = async (id) => {
    if (id === 'own') return { bytes: Uint8Array.from(Buffer.from(t.font.own.slice(t.font.own.indexOf(',') + 1), 'base64')), license: '' };
    const font = fontById(id);
    const dir = join(root, 'web', 'fonts', font.id);
    return { bytes: new Uint8Array(await readFile(join(dir, font.file))), license: await readFile(join(dir, 'OFL.txt'), 'utf8') };
  };
  const main = await load(t.font.id);
  const charge = t.font.charge ? await load(t.font.charge) : null;
  const entries = themeEntries(t, {
    font: main.bytes,
    fontLicense: main.license,
    ...(charge ? { chargeFont: charge.bytes, chargeFontLicense: charge.license } : {}),
    ...extra,
  });
  return makeZip(entries);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const FLAGS = ['--accept-own-font', '--accept-own-icons'];
  const args = process.argv.slice(2);
  const [src, dest] = args.filter((a) => !FLAGS.includes(a));
  const options = { acceptOwnFont: args.includes('--accept-own-font'), acceptOwnIcons: args.includes('--accept-own-icons') };
  if (!src || !dest) {
    console.error('usage: node tools/export.mjs [--accept-own-font] [--accept-own-icons] <theme.json> <out.muxthm>');
    process.exit(2);
  }
  let zip;
  try {
    zip = await exportTheme(JSON.parse(await readFile(src, 'utf8')), {}, options);
  } catch (e) {
    console.error(`${src}: ${e.message}`);
    process.exit(1);
  }
  await writeFile(dest, zip);
  console.log(`${dest}: ${zip.length} bytes`);
}
