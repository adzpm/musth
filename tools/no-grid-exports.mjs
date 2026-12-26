// The SHA-256 of every file of the archive the page exports for themes that
// keep their content lists as lists, for a web folder: the nine variants and
// the edited themes of tools/picture-exports.mjs pictureThemes(). Pictures
// are drawn with the recording canvas of tools/picture-ops.mjs, so a picture
// is "encoded" as a hash of its drawing operations and the hashes do not
// depend on a browser. tests/grid.test.mjs holds the current web/ to the
// record made from main before the content grid existed:
//
//   git archive 111af06 web | tar -x -C /tmp/main
//   node tools/no-grid-exports.mjs /tmp/main/web tests/vectors/no-grid-exports.json 111af06

import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// `asLists`: export every theme with its content grid taken out (the three
// variants that have one since main export as lists then, which is what
// main exported for them).
export async function exportHashes(web, { asLists = false } = {}) {
  const { pictureOps } = await import('./picture-ops.mjs');
  web = resolve(web);
  // pictureOps writes each archive file as "path size hash" (hash: the first
  // 16 hex digits of its SHA-256), or "path = type picture" for a drawn
  // picture; both say what the file holds.
  const ops = await pictureOps(web, asLists ? { mapTheme: ({ contentGrid, ...rest }) => rest } : {});
  const { pictureThemes } = await import('./picture-exports.mjs');
  const names = new Set((await pictureThemes(web)).map(([n]) => n));
  const out = {};
  for (const [name, pics] of Object.entries(ops)) {
    if (!names.has(name)) continue;
    out[name] = pics.archive;
  }
  return out;
}

export const digest = (lines) => createHash('sha256').update(lines.join('\n')).digest('hex');

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [web, out, commit] = process.argv.slice(2);
  if (!web || !out || !commit) {
    console.error('usage: node tools/no-grid-exports.mjs WEB_DIR OUT.json COMMIT');
    process.exit(2);
  }
  const { writeFile } = await import('node:fs/promises');
  const hashes = await exportHashes(web);
  const record = {
    comment: 'Every file of the archive the page exports (web/pictures.js exportEntries, pictures drawn with the recording canvas of tools/picture-ops.mjs) for the bundled variants and the edited themes of tools/picture-exports.mjs, as "path size sha256-prefix" or "path = type picture", made from main before the content grid. Themes that keep their content lists as lists must export exactly these files (tests/grid.test.mjs).',
    main: commit,
    themes: Object.fromEntries(Object.entries(hashes).map(([n, lines]) => [n, { files: lines.length, sha256: digest(lines) }])),
  };
  await writeFile(out, JSON.stringify(record, null, 1) + '\n');
}
