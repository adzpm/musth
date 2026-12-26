// The content grid (web/tiles.js): the scheme keys and where they go, the
// pictures' paths and the names the console matches them by, the limits on
// pictures of one's own and on the archive, exports of themes without the
// grid left exactly as they were, and the preview frame drawn in Node. Every
// test has a time limit; none writes a file.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync as require_ } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize, schemeFiles, parseIni, layout, col, SLOTS } from '../web/scheme.js';
import {
  SYSTEMS, KIND_ICON, DEFAULT_TILE, tileFiles, tileFor, tileNameProblem, cleanOwnTiles, isOwnTilePng, ownTileFor,
  MAX_OWN_TILES, OWN_TILE_SIDE, MAX_OWN_TILE_BYTES, gridCells, gridMove, isCarousel, PREVIEW_FOLDERS,
  pictureFor, catalogueLookup, ownTileClash, ownPictureKind, dataUrlBytes, BLANK_SVG, sameFileKey,
} from '../web/tiles.js';
import { GROUPS } from '../web/defs.js';
import { MIN_PICTURE, MIN_TILE } from '../web/scheme.js';
import { BI } from '../web/icons/bootstrap.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIMIT = { timeout: 120000 };
const variant = async (name) => JSON.parse(await readFile(join(root, 'web', 'variants', `${name}.json`), 'utf8'));
const ini = (t, m) => parseIni(schemeFiles(t)[`640x480/scheme/${m}.ini`] || '');

// A PNG data URL of w x h (one grey row repeated, stored without compression).
function png(w, h) {
  const { deflateSync } = globalThis.__zlib;
  const crc = (buf) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h, 0x80);
  for (let y = 0; y < h; y++) raw[y * (w * 4 + 1)] = 0;
  const data = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${data.toString('base64')}`;
}
globalThis.__zlib = await import('node:zlib');

test('a theme that keeps its lists writes no grid anywhere, and saves without it', LIMIT, async () => {
  for (const v of ['1-paper', '4-rail', '5-marquee', '7-orbit', '8-ledger', '9-amber']) {
    const t = normalize(await variant(v));
    assert.equal(t.contentGrid.layout, 'list');
    assert.equal(layout(t).cgrid, null);
    const files = schemeFiles(t);
    assert.ok(!('640x480/scheme/muxapp.ini' in files), v);
    for (const m of ['muxplore', 'muxcollect', 'muxhistory']) assert.ok(!files[`640x480/scheme/${m}.ini`].includes('[grid]'), `${v} ${m}`);
    assert.deepEqual(tileFiles(t), []);
  }
});

test('themes without the grid export exactly what main exported before it (recorded at main)', LIMIT, async () => {
  const want = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'no-grid-exports.json'), 'utf8'));
  const { exportHashes, digest } = await import('../tools/no-grid-exports.mjs');
  // Mustard, Noir and Frost have a grid now; with it taken out they are what
  // main exported, so the grid is all the switch adds.
  const got = await exportHashes(join(root, 'web'), { asLists: true });
  assert.deepEqual(Object.keys(got).sort(), Object.keys(want.themes).sort());
  for (const [name, lines] of Object.entries(got)) {
    assert.equal(lines.length, want.themes[name].files, `${name}: number of files`);
    assert.equal(digest(lines), want.themes[name].sha256, `${name}: every file, by size and hash`);
    assert.ok(!lines.some((l) => l.startsWith('catalogue/') || l.includes('muxapp.ini')), name);
  }
  // A theme that says "list" in so many words is the same theme.
  const paper = await variant('1-paper');
  const a = schemeFiles(normalize(paper));
  const b = schemeFiles(normalize({ ...paper, contentGrid: { layout: 'list', cols: 5, own: { Arcade: png(8, 8) } } }));
  assert.deepEqual(a, b);
});

test('tiles: the [grid] keys of every module the content lists use, and nothing for Applications', LIMIT, async () => {
  const t = normalize({ ...(await variant('2-mustard')), contentGrid: { layout: 'tiles', cols: 3, rows: 2 } });
  const L = layout(t).cgrid;
  const files = schemeFiles(t);
  assert.ok(!('640x480/scheme/muxapp.ini' in files));
  for (const m of ['muxplore', 'muxcollect', 'muxhistory']) {
    const s = parseIni(files[`640x480/scheme/${m}.ini`]);
    // The list width beside box art stays for game levels without the grid.
    assert.ok(s.misc.CONTENT_WIDTH);
    const g = s.grid;
    assert.equal(g.COLUMN_COUNT, '3');
    assert.equal(g.ROW_COUNT, '2');
    assert.equal(+g.COLUMN_WIDTH, L.cellW + L.gap);
    assert.equal(+g.ROW_HEIGHT, L.cellH + L.gap);
    assert.equal(g.COLUMN_PADDING, '0');
    assert.equal(g.ROW_PADDING, '0');
    assert.equal(g.CELL_COLUMN_ALIGN, '1');
    assert.equal(g.CELL_ROW_ALIGN, '1');
    assert.equal(+g.LOCATION_X, L.x);
    assert.equal(+g.LOCATION_Y, L.y);
    assert.equal(g.ALIGNMENT, '0');
    assert.equal(g.NAVIGATION_TYPE, '2');
    // The focused picture replaces the normal one; nothing is recoloured.
    assert.equal(g.CELL_DEFAULT_IMAGE_ALPHA, '255');
    assert.equal(g.CELL_FOCUS_IMAGE_ALPHA, '0');
    assert.equal(g.CELL_DEFAULT_IMAGE_RECOLOUR_ALPHA, '0');
    assert.equal(g.CELL_FOCUS_IMAGE_RECOLOUR_ALPHA, '0');
    assert.equal(g.CELL_DEFAULT_TEXT_ALPHA, '255');
    assert.equal(g.CELL_FOCUS_TEXT_ALPHA, '255');
    // The name bar stays invisible.
    for (const k of ['CURRENT_ITEM_LABEL_TEXT_ALPHA', 'CURRENT_ITEM_LABEL_BACKGROUND_ALPHA', 'CURRENT_ITEM_LABEL_BORDER_ALPHA', 'CURRENT_ITEM_LABEL_BORDER_WIDTH', 'CURRENT_ITEM_LABEL_SHADOW_WIDTH']) assert.equal(g[k], '0', k);
    // PNG pictures at their own size.
    assert.equal(s.glyph.GRID, '0');
    // Every number fits the screen.
    assert.ok(L.x >= 0 && L.x + 3 * (L.cellW + L.gap) <= 640);
    assert.ok(L.y >= t.header.height && L.y + 2 * (L.cellH + L.gap) <= 480 - t.footer.height);
  }
  // Without labels: no text and the picture box fills the cell's inside.
  const plain = normalize({ ...t, contentGrid: { layout: 'tiles', labels: 'none' } });
  const g = ini(plain, 'muxplore').grid;
  assert.equal(g.CELL_DEFAULT_TEXT_ALPHA, '0');
  assert.equal(g.CELL_FOCUS_TEXT_ALPHA, '0');
  const P = layout(plain).cgrid;
  assert.equal(P.pic.h, P.cellH - 2 * P.border - 12);
});

test('labels: one column of centred labels without pictures, in muxapp.ini too when asked for', LIMIT, async () => {
  const base = await variant('1-paper');
  const t = normalize({ ...base, contentGrid: { layout: 'labels', lines: 9 } });
  const L = layout(t).cgrid;
  assert.equal(L.cols, 1);
  assert.equal(L.rows, 9);
  assert.ok(isCarousel(L.cols, L.rows), 'nine rows in one column are a carousel on the console');
  const g = ini(t, 'muxplore').grid;
  assert.equal(g.COLUMN_COUNT, '1');
  assert.equal(g.ROW_COUNT, '9');
  assert.equal(g.CELL_DEFAULT_IMAGE_ALPHA, '0');
  assert.equal(g.CELL_FOCUS_IMAGE_ALPHA, '0');
  assert.equal(g.CELL_DEFAULT_TEXT_ALPHA, '255');
  assert.equal(g.NAVIGATION_TYPE, '0');
  assert.ok(tileFiles(t).every((f) => f.blank), 'no pictures with labels but the transparent focused one');
  assert.ok(!('640x480/scheme/muxapp.ini' in schemeFiles(t)));
  const apps = normalize({ ...base, contentGrid: { layout: 'labels', apps: true } });
  // Applications get the same grid, and nothing else.
  const plore = ini(apps, 'muxplore');
  assert.deepEqual(parseIni(schemeFiles(apps)['640x480/scheme/muxapp.ini']), { grid: plore.grid, glyph: plore.glyph });
  // "Applications too" means nothing with tiles (their pictures are the apps').
  assert.ok(!('640x480/scheme/muxapp.ini' in schemeFiles(normalize({ ...base, contentGrid: { layout: 'tiles', apps: true } }))));
});

test('every cell colour reaches its own key, in every content module', LIMIT, () => {
  const KEYS = {
    'tile.fill': 'CELL_DEFAULT_BACKGROUND',
    'tile.fillEnd': 'CELL_DEFAULT_BACKGROUND_GRADIENT_COLOR',
    'tile.text': 'CELL_DEFAULT_TEXT',
    'tile.mark': 'CELL_DEFAULT_BORDER',
    'tile.markAlpha': 'CELL_DEFAULT_BORDER_ALPHA',
    'tile.ink': 'CELL_DEFAULT_IMAGE_RECOLOUR',
    'tileFocus.fill': 'CELL_FOCUS_BACKGROUND',
    'tileFocus.fillEnd': 'CELL_FOCUS_BACKGROUND_GRADIENT_COLOR',
    'tileFocus.fillAlpha': 'CELL_FOCUS_BACKGROUND_ALPHA',
    'tileFocus.text': 'CELL_FOCUS_TEXT',
    'tileFocus.mark': 'CELL_FOCUS_BORDER',
    'tileFocus.ink': 'CELL_FOCUS_IMAGE_RECOLOUR',
  };
  assert.deepEqual(Object.keys(KEYS).sort(), Object.keys(SLOTS).filter((id) => /^tile(Focus)?\./.test(id)).sort());
  const base = { contentGrid: { layout: 'tiles' } };
  const before = schemeFiles(base);
  for (const [id, key] of Object.entries(KEYS)) {
    const value = SLOTS[id].alpha ? 77 : '#123abc';
    const files = schemeFiles({ ...base, overrides: { [id]: value } });
    for (const m of ['muxplore', 'muxcollect', 'muxhistory']) assert.equal(parseIni(files[`640x480/scheme/${m}.ini`]).grid[key], SLOTS[id].alpha ? '77' : '123ABC', `${id} ${m}`);
    const changed = [];
    for (const f of Object.keys(files)) {
      const a = parseIni(before[f]);
      const b = parseIni(files[f]);
      for (const s of Object.keys(b)) for (const k of Object.keys(b[s])) if (a[s][k] !== b[s][k]) changed.push(k);
    }
    // The name bar keeps the cell colours (at opacity 0); a fill end turns the fill into a gradient.
    const allowed = (k) => k === key || /GRADIENT_(DIRECTION|COLOR)$/.test(k) || k.startsWith('CURRENT_ITEM_LABEL_');
    assert.deepEqual(changed.filter((k) => !allowed(k)), [], id);
  }
});

test('the pictures: where they are written, which names, own pictures in place of built-in ones', LIMIT, () => {
  const t = normalize({ contentGrid: { layout: 'tiles' } });
  const files = tileFiles(t);
  const paths = files.map((f) => f.file);
  // The default for Explore's folders and for Collections' folders, each with a focused picture.
  for (const c of ['Folder', 'Collection']) {
    assert.ok(paths.includes(`catalogue/${c}/grid/default.png`));
    assert.ok(paths.includes(`catalogue/${c}/grid/default_focused.png`));
  }
  // A built-in tile per system catalogue name, with its focused picture, under catalogue/Folder/grid.
  for (const [name] of SYSTEMS) {
    assert.ok(paths.includes(`catalogue/Folder/grid/${name}.png`), name);
    assert.ok(paths.includes(`catalogue/Folder/grid/${name}_focused.png`), name);
  }
  assert.equal(new Set(paths.map((p) => p.toLowerCase())).size, paths.length, 'no two files differ only in case');
  assert.equal(paths.length, 2 * SYSTEMS.length + 4);
  assert.ok(paths.every((p) => /^catalogue\/(Folder|Collection)\/grid\/[^/]+\.png$/.test(p)));
  // Each kind of system has its icon.
  for (const [, kind] of SYSTEMS) assert.ok(BI[KIND_ICON[kind]], kind);
  // Built-in tiles off: only the defaults.
  assert.deepEqual(tileFiles(normalize({ contentGrid: { layout: 'tiles', builtin: false } })).map((f) => f.file), ['catalogue/Folder/grid/default.png', 'catalogue/Folder/grid/default_focused.png', 'catalogue/Collection/grid/default.png', 'catalogue/Collection/grid/default_focused.png']);
  // Own pictures: one for a system replaces its built-in tile (whatever the
  // case typed); "default" replaces both defaults; a folder name adds one.
  // Each has its focused copy, the same picture.
  const own = normalize({ contentGrid: { layout: 'tiles', own: { 'nintendo game boy': png(30, 20), DEFAULT: png(20, 20), 'My Hacks': png(16, 16) } } });
  const of = tileFiles(own);
  const by = Object.fromEntries(of.map((f) => [f.file, f]));
  assert.ok(by['catalogue/Folder/grid/nintendo game boy.png'].own);
  assert.ok(!by['catalogue/Folder/grid/Nintendo Game Boy.png']);
  assert.ok(!by['catalogue/Folder/grid/Nintendo Game Boy_focused.png']);
  assert.equal(by['catalogue/Folder/grid/nintendo game boy_focused.png'].own, own.contentGrid.own['nintendo game boy']);
  assert.ok(by['catalogue/Folder/grid/DEFAULT.png'] === undefined);
  for (const c of ['Folder', 'Collection']) {
    assert.equal(by[`catalogue/${c}/grid/default.png`].ownName, 'DEFAULT');
    assert.equal(by[`catalogue/${c}/grid/default_focused.png`].own, own.contentGrid.own.DEFAULT);
  }
  assert.ok(by['catalogue/Folder/grid/My Hacks.png'].own && by['catalogue/Folder/grid/My Hacks_focused.png'].own);
  assert.equal(of.length, 2 * (SYSTEMS.length - 1) + 4 + 2 + 2);
});

test("your own picture shows on the focused cell too, by the console's focused lookup", LIMIT, () => {
  // The focused lookup tries <folder>_focused, <system>_focused and
  // default_focused before it falls back to the normal picture, so an own
  // picture needs its own focused copy.
  const t = normalize({ contentGrid: { layout: 'tiles', own: { Homebrew: png(20, 20), 'Game Boy': png(20, 20), 'Nintendo Game Boy Advance': png(20, 20) } } });
  const focusedOf = (folder, system) => pictureFor(t, folder, system, true).entry;
  const hb = focusedOf('Homebrew', '');
  assert.equal(hb.file, 'catalogue/Folder/grid/Homebrew_focused.png');
  assert.equal(hb.own, t.contentGrid.own.Homebrew);
  assert.equal(focusedOf('Game Boy', 'Nintendo Game Boy').file, 'catalogue/Folder/grid/Game Boy_focused.png', 'not the built-in Game Boy tile');
  assert.equal(focusedOf('GBA', 'Nintendo Game Boy Advance').file, 'catalogue/Folder/grid/Nintendo Game Boy Advance_focused.png');
  assert.ok(focusedOf('GBA', 'Nintendo Game Boy Advance').own, 'not the default');
  // A drawn tile's focused copy, and the default's.
  assert.equal(focusedOf('gb', 'Nintendo Game Boy').file, 'catalogue/Folder/grid/Nintendo Game Boy_focused.png');
  assert.equal(focusedOf('Unknown', '').file, 'catalogue/Folder/grid/default_focused.png');
  // What the lookup does with no focused copy of an own picture: the default's.
  const theme = tileFiles(t).filter((f) => f.catalogue === 'Folder' && !(f.own && f.focused)).map((f) => f.file.slice('catalogue/Folder/grid/'.length));
  assert.equal(catalogueLookup({ theme }, 'Homebrew_focused', '', 'default_focused').file, 'default_focused.png');
});

test("labels: the focused cell shows nothing, whatever the console's catalogue holds", LIMIT, async () => {
  const labels = normalize({ contentGrid: { layout: 'labels', apps: true } });
  const files = tileFiles(labels);
  assert.deepEqual(files.map((f) => f.file), ['catalogue/Folder/grid/default_focused.svg', 'catalogue/Collection/grid/default_focused.svg', 'catalogue/Application/grid/default_focused.svg']);
  assert.deepEqual(tileFiles(normalize({ contentGrid: { layout: 'labels' } })).map((f) => f.catalogue), ['Folder', 'Collection']);
  // The transparent picture renders, the console's way, to nothing at all.
  const { renderSvg } = await import('../web/exact/plutovg.js');
  const { rebuildSvg } = await import('../web/svg-rebuild.js');
  for (const text of [BLANK_SVG, rebuildSvg(BLANK_SVG).svg]) {
    const px = renderSvg(text, 450, 27);
    assert.ok(px && px.w === 450 && px.h === 27);
    assert.ok(px.data.every((v, i) => i % 4 !== 3 || v === 0), 'every pixel transparent');
  }
  const theme = files.filter((f) => f.catalogue === 'Folder').map((f) => f.file.slice('catalogue/Folder/grid/'.length));
  const focused = (card, sources = { theme, card }) => catalogueLookup(sources, 'Arcade_focused', 'Arcade_focused', 'default_focused') || catalogueLookup(sources, 'Arcade', 'Arcade', 'default');
  // Without it, a normal picture in the console's catalogue would show on focus.
  assert.deepEqual(focused(['Arcade.png'], { theme: [], card: ['Arcade.png'] }), { where: 'card', file: 'Arcade.png' });
  // With it: the theme's transparent picture, before every PNG of the card,
  // named or not, and before the card's own default.
  for (const card of [['Arcade.png'], ['Arcade_focused.png'], ['640x480/Arcade_focused.png'], ['default_focused.svg'], ['default.png'], []]) {
    assert.deepEqual(focused(card), { where: 'theme', file: 'default_focused.svg' }, card.join());
  }
  // Only an SVG the card names after the folder or system comes first.
  assert.deepEqual(focused(['Arcade_focused.svg']), { where: 'card', file: 'Arcade_focused.svg' });
  // The preview's focused cell finds it too, and so draws nothing.
  const p = pictureFor(labels, 'Arcade', 'Arcade', true);
  assert.equal(p.entry.file, 'catalogue/Folder/grid/default_focused.svg');
  assert.ok(p.entry.blank);
  // (The archive's bytes of it are checked in "a theme switched back to the list".)
});

test('name matching: the folder name (cut at its last dot) first, then the system, then the default, without regard to case', LIMIT, () => {
  const t = normalize({ contentGrid: { layout: 'tiles', own: { 'Game Boy': png(8, 8), Dr: png(8, 8) } } });
  assert.equal(tileFor(t, 'Game Boy', 'Nintendo Game Boy').name, 'Game Boy', 'a picture named after the folder wins');
  assert.equal(tileFor(t, 'GAME BOY', '').name, 'Game Boy', 'case does not matter');
  assert.equal(tileFor(t, 'gb', 'Nintendo Game Boy').name, 'Nintendo Game Boy', 'then the system the folder is assigned to');
  assert.equal(tileFor(t, 'Handhelds', 'nintendo game boy advance').name, 'Nintendo Game Boy Advance');
  assert.equal(tileFor(t, 'Homebrew', '').name, DEFAULT_TILE, 'then the default');
  assert.equal(tileFor(t, 'Dr. Who', '').name, 'Dr', 'the folder name is cut at its last dot');
  assert.equal(tileFor(t, 'Game  Boy', '').name, DEFAULT_TILE, 'spaces are not dropped');
  assert.equal(tileFor(t, 'GAME BOY', '').name, 'Game Boy');
  assert.equal(tileFor(normalize({ contentGrid: { layout: 'tiles', own: { 'Pokémon': png(8, 8) } } }), 'POKÉMON', '').name, DEFAULT_TILE, 'the console folds case in ASCII only');
  // Every preview folder finds the picture the console would.
  const plain = normalize({ contentGrid: { layout: 'tiles' } });
  for (const [folder, system] of PREVIEW_FOLDERS) assert.equal(tileFor(plain, folder, system).name, system || DEFAULT_TILE, folder);
  assert.deepEqual(ownTileFor({ Arcade: 'x' }, 'ARCADE'), ['Arcade', 'x']);
  // The preview's folders: assigned as muOS assigns them (the folder name in
  // lower case without spaces, -, _ or +, among the systems' friendly names),
  // shown under their friendly names, in the order Explore sorts them.
  const shown = PREVIEW_FOLDERS.map(([, , n]) => n);
  assert.deepEqual(shown, [...shown].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
  assert.deepEqual(PREVIEW_FOLDERS.filter(([f, , n]) => f !== n).map(([f, , n]) => [f, n]), [['NES', 'Nintendo Entertainment System'], ['SNES', 'Nintendo Super Entertainment System'], ['Dreamcast', 'SEGA Dreamcast']]);
});

test('names of own pictures: what the SD card and the console allow', LIMIT, () => {
  for (const ok of ['Game Boy', 'default', 'PICO-8', 'RPG Maker 2000 - 2003', 'Ünïcode folder', 'a']) assert.equal(tileNameProblem(ok), '', ok);
  for (const bad of ['', ' lead', 'trail ', 'a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'x\u0001', 'Dr. Who', '.hidden', 'Arcade_focused', 'x'.repeat(65)]) assert.notEqual(tileNameProblem(bad), '', JSON.stringify(bad));
  // C1 controls, bidi controls, zero-width marks and lone surrogates.
  for (const bad of ['a\u0085b', 'a\u009fb', 'a\u202eb', 'a\u2066b', 'a\u200bb', 'a\ufeffb', 'a\ud800b', 'a\udc00', '\ud83d']) assert.notEqual(tileNameProblem(bad), '', JSON.stringify(bad));
  assert.equal(tileNameProblem('Game \ud83c\udfae'), '', 'a whole surrogate pair is a character');
  // Names that would be the same file on the SD card: case beyond ASCII and
  // the composed and decomposed forms of a letter.
  const own = { 'Pokémon': 'x' };
  assert.notEqual(ownTileClash(own, 'POKÉMON'), '');
  assert.notEqual(ownTileClash(own, 'Poke\u0301mon'), '');
  assert.notEqual(ownTileClash({ Arcade: 'x' }, 'arcade'), '');
  assert.equal(ownTileClash(own, 'Pokémon'), '', 'the same name replaces its picture');
  assert.equal(ownTileClash(own, 'Pokemon'), '');
  assert.equal(sameFileKey('ÄRCADE'), sameFileKey('a\u0308rcade'));
  assert.deepEqual(Object.keys(cleanOwnTiles({ 'Pokémon': png(4, 4), 'POKÉMON': png(4, 4), 'Poke\u0301mon': png(4, 4) })), ['Pokémon']);
});

test('limits: own pictures are PNGs within size and count, one per name whatever its case', LIMIT, () => {
  assert.ok(isOwnTilePng(png(OWN_TILE_SIDE, 1)));
  assert.ok(!isOwnTilePng(png(OWN_TILE_SIDE + 1, 1)), 'larger than the kept size');
  assert.ok(!isOwnTilePng('data:image/jpeg;base64,/9j/4AAQ'), 'not a PNG');
  assert.ok(!isOwnTilePng('data:image/png;base64,' + 'A'.repeat(Math.ceil(MAX_OWN_TILE_BYTES * 1.4) + 4)), 'too many bytes');
  assert.ok(!isOwnTilePng('data:image/png;base64,iVBORw0KGgo='), 'cut short');
  // The byte limit is exact: a PNG header and filler of MAX_OWN_TILE_BYTES passes, one byte more does not.
  const head = Buffer.from(png(4, 4).slice('data:image/png;base64,'.length), 'base64').subarray(0, 33);
  const sized = (n) => 'data:image/png;base64,' + Buffer.concat([head, Buffer.alloc(n - head.length)]).toString('base64');
  for (const n of [MAX_OWN_TILE_BYTES - 1, MAX_OWN_TILE_BYTES, MAX_OWN_TILE_BYTES + 1]) assert.equal(dataUrlBytes(sized(n)), n);
  assert.ok(isOwnTilePng(sized(MAX_OWN_TILE_BYTES)));
  assert.ok(!isOwnTilePng(sized(MAX_OWN_TILE_BYTES + 1)));
  // Only PNG, JPEG or WebP are taken, by their first bytes.
  const b = (...x) => new Uint8Array([...x, ...new Array(16).fill(0)]);
  assert.equal(ownPictureKind(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), 'png');
  assert.equal(ownPictureKind(b(0xff, 0xd8, 0xff, 0xe0)), 'jpeg');
  assert.equal(ownPictureKind(new Uint8Array([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBPVP8 ')])), 'webp');
  assert.equal(ownPictureKind(new Uint8Array([...Buffer.from('GIF89a'), 0, 0, 0, 0])), null, 'a GIF');
  assert.equal(ownPictureKind(new Uint8Array(Buffer.from('<svg xmlns="http'))), null, 'an SVG');
  assert.equal(ownPictureKind(new Uint8Array([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WAVE')])), null, 'a WAV');
  const many = {};
  for (let i = 0; i < MAX_OWN_TILES + 5; i++) many[`Folder ${i}`] = png(4, 4);
  assert.equal(Object.keys(cleanOwnTiles(many)).length, MAX_OWN_TILES);
  assert.deepEqual(Object.keys(cleanOwnTiles({ Arcade: png(4, 4), ARCADE: png(4, 4), 'bad/name': png(4, 4), Fine: 'data:image/png;base64,AAAA' })), ['Arcade']);
  assert.deepEqual(cleanOwnTiles(['x']), {});
  // An opened file is cleaned the same way.
  const t = normalize({ contentGrid: { layout: 'tiles', own: { 'a.b': png(4, 4), ok: png(4, 4) }, cols: 99, cellW: 'x', textPad: null, layout2: 1 } });
  assert.deepEqual(Object.keys(t.contentGrid.own), ['ok']);
  assert.equal(t.contentGrid.cols, 6);
  assert.equal(t.contentGrid.cellW, null);
});

test('limits: a theme with every built-in tile passes the archive check and stays within muOS\'s own', LIMIT, async () => {
  const P = await import('../web/pictures.js');
  const rec = (await import('../tools/picture-ops.mjs')).recorder();
  const { fontById } = await import('../web/fonts.js');
  const { fontMetrics } = await import('../web/render.js');
  const { makeZip } = await import('../web/zip.js');
  const { checkArchive } = await import('../web/zipcheck.js');
  const rules = JSON.parse(await readFile(join(root, 'web', 'console-rules.json'), 'utf8'));
  const prev = { document: globalThis.document, Path2D: globalThis.Path2D };
  globalThis.document = { createElement: () => new rec.RecCanvas() };
  globalThis.Path2D = rec.RecPath;
  try {
    const t = normalize({ ...(await variant('2-mustard')), contentGrid: { layout: 'tiles', own: { Arcade: png(40, 30) } } });
    const f = fontById(t.font.id);
    const bytes = new Uint8Array(await readFile(join(root, 'web', 'fonts', f.id, f.file)));
    await rec.addFont('musth-' + f.id, bytes);
    const font = { family: 'musth-' + f.id, bytes, license: 'OFL', metrics: fontMetrics(bytes) };
    const stub = (await import('../tools/picture-ops.mjs')).stubImage;
    const media = { font, chargeFont: null, customIcons: new Map(), menuImages: null, wp: null, wallImages: {}, bootImages: {}, tileImages: { Arcade: stub(t.contentGrid.own.Arcade) }, poster: null };
    // Every tile is drawn at the picture box's size.
    const { w, h } = layout(t).cgrid.pic;
    for (const p of P.exportPictures(t, media, {}).filter((x) => x.key.startsWith('tile/'))) {
      const c = new rec.RecCanvas();
      p.draw(c);
      assert.deepEqual([c.width, c.height], [w, h], p.key);
    }
    const entries = await P.exportEntries(t, { media, motion: {} }, {}, () => new rec.RecCanvas());
    const zip = await makeZip(entries);
    assert.doesNotThrow(() => checkArchive(zip, rules.archive));
    const tiles = entries.filter((e) => e.path.startsWith('catalogue/'));
    assert.equal(tiles.length, tileFiles(t).length);
    assert.ok(entries.length < rules.archive.maxEntries);
  } finally {
    globalThis.document = prev.document;
    globalThis.Path2D = prev.Path2D;
  }
});

test('the window of rows and the carousel, as the frontend fills its cells', LIMIT, () => {
  // 16 items in 3 x 2: opens centred on the focused row, then moves only
  // when the focus leaves it.
  const open = gridCells(3, 2, 16, 10, null);
  assert.equal(open.start, 2);
  assert.deepEqual(open.cells.map((c) => c.index), [6, 7, 8, 9, 10, 11]);
  assert.equal(gridCells(3, 2, 16, 0, null).start, 0);
  assert.equal(gridCells(3, 2, 16, 15, null).start, 4, 'never past the last full window');
  let w = gridCells(3, 2, 16, 0, null);
  w = gridCells(3, 2, 16, 3, w.start);
  assert.equal(w.start, 0, 'the second row is still in view');
  w = gridCells(3, 2, 16, 6, w.start);
  assert.equal(w.start, 1, 'the focus lands on the last row going forward');
  w = gridCells(3, 2, 16, 3, w.start);
  assert.equal(w.start, 1);
  w = gridCells(3, 2, 16, 0, w.start);
  assert.equal(w.start, 0, 'and on the first row going back');
  // The last window holds only the items left.
  assert.deepEqual(gridCells(3, 2, 16, 15, 4).cells.map((c) => c.index), [12, 13, 14, 15]);
  // Fewer items than cells: no window.
  assert.deepEqual(gridCells(3, 2, 4, 3, null).cells.map((c) => [c.col, c.row, c.index]), [[0, 0, 0], [1, 0, 1], [2, 0, 2], [0, 1, 3]]);
  // A carousel keeps the focus in the middle and wraps, repeating a short list.
  const car = gridCells(1, 9, 4, 0, null).cells;
  assert.deepEqual(car.map((c) => c.index), [0, 1, 2, 3, 0, 1, 2, 3, 0]);
  assert.deepEqual(car.map((c) => c.row), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(car[4].focused && car[4].index === 0);
  assert.ok(isCarousel(5, 1) && isCarousel(1, 3) && !isCarousel(1, 8) && !isCarousel(3, 3) && !isCarousel(1, 1) && !isCarousel(2, 1));
});

test('the D-pad: tiles step left and right and jump a row up and down; labels step up and down', LIMIT, () => {
  // Type 2 with the axis swap: left/right step one item, up/down a row.
  assert.equal(gridMove(3, 2, 16, 4, 'right', 2), 5);
  assert.equal(gridMove(3, 2, 16, 4, 'left', 2), 3);
  assert.equal(gridMove(3, 2, 16, 4, 'down', 2), 7);
  assert.equal(gridMove(3, 2, 16, 4, 'up', 2), 1);
  assert.equal(gridMove(3, 2, 16, 15, 'right', 2), 0, 'wraps round the list');
  assert.equal(gridMove(3, 2, 16, 1, 'up', 2), 15, 'up from the first row: the last item, as its column is past the end');
  assert.equal(gridMove(3, 2, 16, 0, 'up', 2), 15);
  assert.equal(gridMove(3, 2, 15, 1, 'up', 2), 13, 'same column of the last row when it is full');
  assert.equal(gridMove(3, 2, 16, 13, 'down', 2), 15, 'from the next-to-last row no further than the last item');
  assert.equal(gridMove(3, 2, 16, 15, 'down', 2), 0, 'from the last row by the items it holds');
  // Type 0 (labels): up and down step, left and right do nothing.
  assert.equal(gridMove(1, 9, 16, 4, 'down', 0), 5);
  assert.equal(gridMove(1, 9, 16, 0, 'up', 0), 15);
  assert.equal(gridMove(1, 9, 16, 4, 'left', 0), 4);
  assert.equal(gridMove(1, 9, 16, 4, 'right', 0), 4);
  // A one-row carousel steps with left and right on any type.
  assert.equal(gridMove(5, 1, 16, 4, 'right', 0), 5);
  assert.equal(gridMove(1, 9, 1, 0, 'down', 0), 0, 'one item: nothing moves');
});

test('the preview: Explore\'s folders drawn as the grid, pictures placed as the console places them', LIMIT, async () => {
  const { drawScreen, fontMetrics, itemCount, previewGrid } = await import('../web/render.js');
  const { Painter, rgbOf } = await import('../web/exact/painter.js');
  const { fontById } = await import('../web/fonts.js');
  const { arrowSteps } = await import('../web/sound-rules.js');
  const t = normalize({ ...(await variant('2-mustard')), contentGrid: { layout: 'tiles', own: { Homebrew: png(20, 20) } } });
  const f = fontById(t.font.id);
  const bytes = new Uint8Array(await readFile(join(root, 'web', 'fonts', f.id, f.file)));
  const L = layout(t).cgrid;
  // Stand-in pictures: one solid colour per file, the size of the picture box.
  const solid = (rgb) => {
    const data = new Uint8ClampedArray(L.pic.w * L.pic.h * 4);
    for (let i = 0; i < data.length; i += 4) data.set([...rgb, 255], i);
    return { w: L.pic.w, h: L.pic.h, data };
  };
  const tiles = {
    'catalogue/Folder/grid/Nintendo Game Boy Color.png': solid([10, 200, 10]),
    'catalogue/Folder/grid/Nintendo Game Boy Color_focused.png': solid([200, 10, 10]),
    'catalogue/Folder/grid/Nintendo Game Boy.png': solid([10, 10, 200]),
    'catalogue/Folder/grid/Homebrew.png': solid([200, 200, 10]),
    'catalogue/Folder/grid/Homebrew_focused.png': solid([10, 200, 200]),
    'catalogue/Folder/grid/default_focused.png': solid([90, 90, 90]),
  };
  const draw = (focus, extra = {}) => {
    const p = new Painter(640, 480);
    const regions = [];
    drawScreen(p, t, 'content', { fontBytes: bytes, family: f.name, metrics: fontMetrics(bytes), customIcons: new Map(), overlay: 'none', focus, regions, pictures: { tiles }, ...extra });
    return { p, regions };
  };
  assert.equal(itemCount('content', t), PREVIEW_FOLDERS.length);
  assert.deepEqual(previewGrid(t, 'content'), { cols: 3, rows: 2, n: PREVIEW_FOLDERS.length, type: 2 });
  const { p, regions } = draw(3);
  const at = (x, y) => [...p.data.slice((y * 640 + x) * 4, (y * 640 + x) * 4 + 3)];
  // Six cells from (LOCATION_X, LOCATION_Y), each centred in its track.
  const cells = regions.filter((r) => r.id === 'tile' || r.id === 'tileFocus');
  assert.equal(cells.length, 6);
  for (const [i, c] of cells.entries()) {
    assert.equal(c.x, L.x + (i % 3) * L.colW + Math.floor(L.gap / 2), `cell ${i} x`);
    assert.equal(c.y, L.y + Math.floor(i / 3) * L.rowH + Math.floor(L.gap / 2), `cell ${i} y`);
    assert.deepEqual([c.w, c.h], [L.cellW, L.cellH]);
  }
  assert.equal(cells.findIndex((c) => c.id === 'tileFocus'), 3, 'Game Boy Color, the fourth folder, has the focus');
  // The picture: top-centred inside the frame, CELL_IMAGE_PADDING_TOP down;
  // the focused cell shows the focused picture, the others the normal one.
  const pics = regions.filter((r) => r.id === 'tilePicture');
  const gbc = pics[3];
  assert.equal(gbc.file, 'catalogue/Folder/grid/Nintendo Game Boy Color_focused.png');
  assert.equal(gbc.x, cells[3].x + L.border + Math.trunc((L.cellW - 2 * L.border) / 2) - Math.trunc(L.pic.w / 2));
  assert.equal(gbc.y, cells[3].y + L.border + L.imagePadTop);
  assert.deepEqual(at(gbc.x + 3, gbc.y + 3), [200, 10, 10]);
  assert.deepEqual(at(pics[1].x + 3, pics[1].y + 3), [10, 10, 200], 'Game Boy: its normal picture');
  assert.deepEqual(at(pics[5].x + 3, pics[5].y + 3), [200, 200, 10], 'Homebrew: your picture');
  // Focused, your picture's focused copy, not default_focused.
  const hb = draw(5);
  const hbPic = hb.regions.filter((r) => r.id === 'tilePicture')[5];
  assert.equal(hbPic.file, 'catalogue/Folder/grid/Homebrew_focused.png');
  assert.deepEqual([...hb.p.data.slice((hbPic.y + 3) * 2560 + (hbPic.x + 3) * 4, (hbPic.y + 3) * 2560 + (hbPic.x + 3) * 4 + 3)], [10, 200, 200]);
  // A cell without its picture shows the cell fill there.
  assert.deepEqual(at(pics[0].x + 3, pics[0].y + 3), rgbOf(col(t, 'tile.fill')));
  // The label: the folder's name in the focused text colour, centred near the bottom.
  const want = rgbOf(col(t, 'tileFocus.text'));
  let ink = 0, left = 640, right = 0;
  for (let y = cells[3].y + L.cellH - 40; y < cells[3].y + L.cellH; y++) {
    for (let x = cells[3].x; x < cells[3].x + L.cellW; x++) {
      const px = at(x, y);
      if (px.every((v, k) => Math.abs(v - want[k]) < 8)) {
        ink++;
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
  }
  assert.ok(ink > 50, 'the label is drawn');
  assert.ok(Math.abs((left + right) / 2 - (cells[3].x + L.cellW / 2)) <= 2, 'and centred');
  // A name too long for one line (NES, shown under its friendly name)
  // wraps upwards: its lines end at the label's bottom and start a line
  // higher, over the room left for them.
  const { tinyTtf } = await import('../web/exact/stbtt.js');
  const lineH = tinyTtf(bytes, t.font.panel).lineHeight;
  const nes = draw(9);
  const nesCell = nes.regions.filter((r) => r.id === 'tile' || r.id === 'tileFocus').find((c, i, all) => all.length && nes.regions.filter((r) => r.id === 'tilePicture')[i].name === 'NES');
  const textOf = rgbOf(col(t, 'tileFocus.text'));
  const rowsWithInk = [];
  for (let y = nesCell.y; y < nesCell.y + L.cellH; y++) {
    for (let x = nesCell.x + L.textPadSide; x < nesCell.x + L.cellW - L.textPadSide; x++) {
      const o = (y * 640 + x) * 4;
      if ([0, 1, 2].every((k) => Math.abs(nes.p.data[o + k] - textOf[k]) < 8)) {
        rowsWithInk.push(y);
        break;
      }
    }
  }
  const bottom = nesCell.y + L.cellH - L.border - L.textPad;
  assert.ok(rowsWithInk.length, 'NES has a label');
  assert.ok(Math.max(...rowsWithInk) < bottom, 'no line runs below the label\'s bottom');
  const { layoutLabel } = await import('../web/exact/txt.js');
  const lines = layoutLabel(tinyTtf(bytes, t.font.panel), 'Nintendo Entertainment System', 0, 0, L.cellW - 2 * L.textPadSide, { align: 'center', wrap: true }).length;
  assert.ok(lines >= 2, 'the friendly name is too long for one line');
  assert.ok(Math.min(...rowsWithInk) >= bottom - lines * lineH, 'its lines stack upwards from the bottom');
  assert.ok(Math.max(...rowsWithInk) - Math.min(...rowsWithInk) > (lines - 1) * lineH, 'every line drawn');
  // No list rows, no box art; the counter sits above the grid; no Collect hint on folders.
  assert.ok(!regions.some((r) => r.id === 'item' || r.id === 'focusItem' || r.id === 'boxart'));
  const counter = regions.find((r) => r.id === 'counter');
  assert.ok(counter.y + counter.h <= L.y + Math.floor(L.gap / 2), 'the counter is clear of the cells');
  assert.ok(!regions.some((r) => r.id === 'hint' && r.name === 'y'));
  // The window follows the move that brought the focus there.
  const later = draw(6, { gridStart: 1 }).regions.filter((r) => r.id === 'tilePicture').map((r) => r.name);
  assert.deepEqual(later, PREVIEW_FOLDERS.slice(3, 9).map(([n]) => n));
  // Arrows sound where they move the focus.
  const grid = previewGrid(t, 'content');
  assert.equal(arrowSteps('left', { screen: 'content', focus: 4, grid }), true);
  assert.equal(arrowSteps('up', { screen: 'content', focus: 0, grid: { ...grid, n: 1 } }), false);
});

test('the preview: labels as a carousel, Applications as labels when asked for', LIMIT, async () => {
  const { drawScreen, fontMetrics, contentGridOn } = await import('../web/render.js');
  const { Painter } = await import('../web/exact/painter.js');
  const { fontById } = await import('../web/fonts.js');
  const t = normalize({ ...(await variant('1-paper')), contentGrid: { layout: 'labels', apps: true } });
  const f = fontById(t.font.id);
  const bytes = new Uint8Array(await readFile(join(root, 'web', 'fonts', f.id, f.file)));
  const L = layout(t).cgrid;
  const draw = (screen, focus) => {
    const regions = [];
    drawScreen(new Painter(640, 480), t, screen, { fontBytes: bytes, family: f.name, metrics: fontMetrics(bytes), customIcons: new Map(), overlay: 'none', focus, regions });
    return regions;
  };
  const r = draw('content', 0);
  const cells = r.filter((x) => x.id === 'tile' || x.id === 'tileFocus');
  assert.equal(cells.length, 9);
  assert.equal(cells.findIndex((c) => c.id === 'tileFocus'), 4, 'the focus stays in the middle row');
  assert.ok(cells.every((c) => c.x === L.x + Math.floor(L.gap / 2) && c.w === L.cellW));
  assert.ok(!r.some((x) => x.id === 'tilePicture'), 'no pictures with labels');
  assert.ok(contentGridOn(t, 'apps'));
  const apps = draw('apps', 2);
  assert.equal(apps.filter((x) => x.id === 'tile' || x.id === 'tileFocus').length, 9);
  assert.ok(!apps.some((x) => x.id === 'item'));
  assert.ok(!contentGridOn(normalize({ contentGrid: { layout: 'tiles', apps: true } }), 'apps'));
});

test('the picture box never collapses: a tile is at least 48 px, its picture at least 24, or its labels go', LIMIT, () => {
  assert.equal(MIN_TILE, 48);
  assert.equal(MIN_PICTURE, 24);
  for (const header of [24, 44, 72]) {
    for (const cols of [1, 2, 3, 4, 5, 6]) {
      for (const rows of [1, 2, 3, 4, 5]) {
        for (const labels of ['below', 'none']) {
          for (const [cellW, cellH, border, gap] of [[null, null, 2, 8], [null, null, 8, 40], [48, 48, 8, 0], [32, 32, 8, 40], [620, 400, 0, 0]]) {
            const t = normalize({ header: { height: header }, footer: { height: header }, font: { panel: 36, list: 40 }, contentGrid: { layout: 'tiles', cols, rows, labels, cellW, cellH, border, gap } });
            const g = layout(t).cgrid;
            const what = JSON.stringify({ header, cols, rows, labels, cellW, cellH, border, gap });
            assert.ok(g.cellW >= MIN_TILE && g.cellH >= MIN_TILE, what);
            assert.ok(g.pic.w >= MIN_PICTURE && g.pic.h >= MIN_PICTURE, `${what}: ${g.pic.w}x${g.pic.h}`);
            // What the scheme says agrees: no label text when the labels went.
            const grid = parseIni(schemeFiles(t)['640x480/scheme/muxplore.ini']).grid;
            assert.equal(grid.CELL_DEFAULT_TEXT_ALPHA, g.labels ? '255' : '0', what);
            if (labels === 'none') assert.ok(!g.labels && !g.labelsDropped, what);
            if (g.labelsDropped) assert.equal(grid.CELL_IMAGE_PADDING_TOP, '0', what);
          }
        }
      }
    }
  }
  // The reviewer's case: 6 x 5 with labels on Paper.
  const paper = layout(normalize({ contentGrid: { layout: 'tiles', cols: 6, rows: 5 } })).cgrid;
  assert.ok(paper.labelsDropped && paper.pic.h >= MIN_PICTURE);
  // A cell typed lower than a tile may be is raised to one.
  assert.equal(normalize({ contentGrid: { layout: 'tiles', cellH: 32 } }).contentGrid.cellH, MIN_TILE);
  assert.equal(normalize({ contentGrid: { layout: 'labels', cellH: 32 } }).contentGrid.cellH, 32, 'labels may be lower');
});

test('controls: each shows only where it does something', LIMIT, () => {
  const specs = GROUPS.find(([g]) => g === 'Content list')[1];
  const shown = (path, grid) => specs.filter(([p, , , , when]) => p === path && (!when || when(normalize({ contentGrid: grid })))).length > 0;
  assert.ok(!shown('contentGrid.textPad', { layout: 'list' }), 'Label from bottom is hidden under List');
  assert.ok(!shown('contentGrid.textPad', { layout: 'tiles', labels: 'none' }));
  assert.ok(shown('contentGrid.textPad', { layout: 'tiles' }));
  assert.ok(shown('contentGrid.textPad', { layout: 'labels' }));
  for (const path of ['contentGrid.cols', 'contentGrid.rows', 'contentGrid.cellW', 'contentGrid.cellH', 'contentGrid.gap', 'contentGrid.radius', 'contentGrid.own']) assert.ok(!shown(path, { layout: 'list' }), path);
  // The cell height a tile can take starts at a tile's least.
  const cellH = specs.filter(([p]) => p === 'contentGrid.cellH');
  assert.equal(cellH.find(([, , , , when]) => when(normalize({ contentGrid: { layout: 'tiles' } })))[3][0], MIN_TILE);
});

test('a theme switched back to the list exports as if it never had the grid', LIMIT, async () => {
  const { exportTheme } = await import('../tools/export.mjs');
  // The frozen Paper, which the command line exports (today's variants have drawn boot pictures).
  const paper = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'frozen-variants', '1-paper.json'), 'utf8'));
  const a = Buffer.from(await exportTheme(paper));
  const b = Buffer.from(await exportTheme({ ...paper, contentGrid: { layout: 'list', cols: 5, rows: 4, gap: 20, builtin: false } }));
  assert.ok(a.equals(b));
  // The labels layout exports from the command line, with its transparent focused picture.
  const labels = Buffer.from(await exportTheme({ ...paper, contentGrid: { layout: 'labels' } }));
  // Read the file back from the archive (its local header and data).
  const name = 'catalogue/Folder/grid/default_focused.svg';
  const at = labels.indexOf(Buffer.from(name)) - 30;
  assert.equal(labels.readUInt32LE(at), 0x04034b50);
  const method = labels.readUInt16LE(at + 8), size = labels.readUInt32LE(at + 18), nlen = labels.readUInt16LE(at + 26), xlen = labels.readUInt16LE(at + 28);
  const data = labels.subarray(at + 30 + nlen + xlen, at + 30 + nlen + xlen + size);
  const { inflateRawSync } = globalThis.__zlib;
  assert.equal((method === 8 ? inflateRawSync(data) : data).toString('utf8'), BLANK_SVG);
});

test('the D-pad: type 4 wraps inside the row', LIMIT, () => {
  // 3 columns over 8 items: rows 0-2, 3-5, 6-7.
  assert.equal(gridMove(3, 2, 8, 0, 'left', 4), 2, 'up handler at a row\'s first item: its last');
  assert.equal(gridMove(3, 2, 8, 2, 'right', 4), 0, 'down handler at a row\'s last item: its first');
  assert.equal(gridMove(3, 2, 8, 6, 'left', 4), 7, 'the short last row wraps over its own items');
  assert.equal(gridMove(3, 2, 8, 7, 'right', 4), 6);
  assert.equal(gridMove(3, 2, 8, 4, 'left', 4), 3, 'inside a row it steps');
  assert.equal(gridMove(3, 2, 8, 1, 'down', 4), 4, 'and jumps rows as type 2');
});

test('Mustard, Frost and Noir have a content grid each, of a layout of their own; the others keep lists', LIMIT, async () => {
  const grids = {};
  for (const v of ['1-paper', '2-mustard', '3-noir', '4-rail', '5-marquee', '6-frost', '7-orbit', '8-ledger', '9-amber']) {
    const g = layout(normalize(await variant(v))).cgrid;
    if (g) grids[v] = g;
  }
  assert.deepEqual(Object.keys(grids).sort(), ['2-mustard', '3-noir', '6-frost']);
  const shape = (g) => JSON.stringify([g.layout, g.cols, g.rows, g.labels, g.carousel]);
  assert.equal(new Set(Object.values(grids).map(shape)).size, 3, 'three layouts, not one in three colour sets');
  assert.deepEqual([grids['2-mustard'].layout, grids['2-mustard'].cols, grids['2-mustard'].rows, grids['2-mustard'].labels], ['tiles', 3, 2, true]);
  assert.deepEqual([grids['6-frost'].layout, grids['6-frost'].cols, grids['6-frost'].rows, grids['6-frost'].labels], ['tiles', 4, 2, false]);
  assert.deepEqual([grids['3-noir'].layout, grids['3-noir'].rows, grids['3-noir'].carousel], ['labels', 7, true]);
});

test('a switched variant still shows a folder of games as it did, and as its capture shows it', LIMIT, async () => {
  const { drawScreen, fontMetrics } = await import('../web/render.js');
  const { Painter } = await import('../web/exact/painter.js');
  const { fontById } = await import('../web/fonts.js');
  for (const v of ['2-mustard', '3-noir', '6-frost']) {
    const raw = await variant(v);
    const withGrid = normalize(raw);
    const { contentGrid, ...rest } = raw;
    assert.ok(contentGrid);
    const asList = normalize(rest);
    const f = fontById(withGrid.font.id);
    const bytes = new Uint8Array(await readFile(join(root, 'web', 'fonts', f.id, f.file)));
    const frame = (t, extra) => {
      const p = new Painter(640, 480);
      // What the browser would draw (the box art's stand-in) is left out, as the reference test leaves it.
      p.approx = () => {};
      drawScreen(p, t, 'content', { fontBytes: bytes, family: f.name, metrics: fontMetrics(bytes), customIcons: new Map(), overlay: 'none', focus: 1, regions: [], ...extra });
      return Buffer.from(p.data);
    };
    assert.ok(frame(withGrid, { contentGames: true }).equals(frame(asList, {})), `${v}: the games level is the list it was`);
    assert.ok(!frame(withGrid, {}).equals(frame(asList, {})), `${v}: the folder level is the grid`);
  }
  // The reference test draws its content captures as games levels.
  const tool = await readFile(join(root, 'tools', 'reference.mjs'), 'utf8');
  assert.match(tool, /contentGames: true/);
});

// A file of an archive the command line wrote, read back from its local header.
function zipFile(zip, name) {
  const at = zip.indexOf(Buffer.from(name)) - 30;
  if (at < 0 || zip.readUInt32LE(at) !== 0x04034b50) return null;
  const method = zip.readUInt16LE(at + 8), size = zip.readUInt32LE(at + 18), nlen = zip.readUInt16LE(at + 26), xlen = zip.readUInt16LE(at + 28);
  const data = zip.subarray(at + 30 + nlen + xlen, at + 30 + nlen + xlen + size);
  return (method === 8 ? globalThis.__zlib.inflateRawSync(data) : data).toString('utf8');
}

test('the name bar: its keys when on, the invisible keys and the saved file unchanged when off', LIMIT, async () => {
  const frost = normalize(await variant('6-frost'));
  assert.equal(frost.contentGrid.bar, 'bottom', 'Frost shows the name bar');
  const L = layout(frost);
  const b = L.cgrid.bar;
  const g = parseIni(schemeFiles(frost)['640x480/scheme/muxplore.ini']).grid;
  const want = {
    CURRENT_ITEM_LABEL_ALIGNMENT: '5', CURRENT_ITEM_LABEL_WIDTH: String(b.w), CURRENT_ITEM_LABEL_HEIGHT: String(b.h),
    CURRENT_ITEM_LABEL_OFFSET_X: '0', CURRENT_ITEM_LABEL_OFFSET_Y: String(-(frost.footer.height + 4)),
    CURRENT_ITEM_LABEL_TEXT_ALPHA: '255', CURRENT_ITEM_LABEL_TEXT_ALIGNMENT: '2',
    CURRENT_ITEM_LABEL_BACKGROUND_ALPHA: String(col(frost, 'tileBar.fillAlpha')),
    CURRENT_ITEM_LABEL_TEXT: col(frost, 'tileBar.text').slice(1).toUpperCase(),
    CURRENT_ITEM_LABEL_BACKGROUND: col(frost, 'tileBar.fill').slice(1).toUpperCase(),
    CURRENT_ITEM_LABEL_SHADOW_WIDTH: '0', CURRENT_ITEM_LABEL_LABEL_LONG_MODE: '1',
    CURRENT_ITEM_LABEL_TEXT_PADDING_LEFT: '8', CURRENT_ITEM_LABEL_TEXT_PADDING_RIGHT: '8',
  };
  for (const [k, v] of Object.entries(want)) assert.equal(g[k], v, k);
  // Every CURRENT_ITEM_LABEL key the frontend reads is written.
  const keys = Object.keys(g).filter((k) => k.startsWith('CURRENT_ITEM_LABEL_'));
  assert.equal(keys.length, 28, 'the 28 CURRENT_ITEM_LABEL keys of common/display/theme.c');
  // Under the header: TOP_MID below the counter.
  const top = normalize({ ...(await variant('6-frost')), contentGrid: { ...(await variant('6-frost')).contentGrid, bar: 'top' } });
  const tg = parseIni(schemeFiles(top)['640x480/scheme/muxplore.ini']).grid;
  assert.equal(tg.CURRENT_ITEM_LABEL_ALIGNMENT, '2');
  assert.equal(+tg.CURRENT_ITEM_LABEL_OFFSET_Y, layout(top).cgrid.bar.offsetY);
  // Off: the keys written before the bar existed, word for word.
  const mustard = normalize(await variant('2-mustard'));
  const mg = parseIni(schemeFiles(mustard)['640x480/scheme/muxplore.ini']).grid;
  assert.deepEqual(Object.fromEntries(Object.entries(mg).filter(([k]) => k.startsWith('CURRENT_ITEM_LABEL_'))), {
    CURRENT_ITEM_LABEL_ALIGNMENT: '5', CURRENT_ITEM_LABEL_WIDTH: '0', CURRENT_ITEM_LABEL_HEIGHT: '0',
    CURRENT_ITEM_LABEL_OFFSET_X: '0', CURRENT_ITEM_LABEL_OFFSET_Y: '0', CURRENT_ITEM_LABEL_RADIUS: '0', CURRENT_ITEM_LABEL_BORDER_WIDTH: '0',
    CURRENT_ITEM_LABEL_BORDER: col(mustard, 'tile.mark').slice(1).toUpperCase(), CURRENT_ITEM_LABEL_BORDER_ALPHA: '0',
    CURRENT_ITEM_LABEL_BACKGROUND: col(mustard, 'tile.fill').slice(1).toUpperCase(), CURRENT_ITEM_LABEL_BACKGROUND_ALPHA: '0',
    CURRENT_ITEM_LABEL_BACKGROUND_GRADIENT_DIRECTION: '0', CURRENT_ITEM_LABEL_SHADOW: '000000', CURRENT_ITEM_LABEL_SHADOW_WIDTH: '0',
    CURRENT_ITEM_LABEL_TEXT: col(mustard, 'tile.text').slice(1).toUpperCase(), CURRENT_ITEM_LABEL_TEXT_ALPHA: '0',
  });
  assert.equal(layout(mustard).cgrid.bar, null);
  // A theme without the bar saves no bar settings and no bar colours, so its
  // musth.json is what it was; one with it saves only what it changed.
  const { exportTheme } = await import('../tools/export.mjs');
  const paper = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'frozen-variants', '1-paper.json'), 'utf8'));
  const off = JSON.parse(zipFile(Buffer.from(await exportTheme({ ...paper, contentGrid: { layout: 'labels' } })), 'musth.json'));
  assert.deepEqual(Object.keys(off.contentGrid).filter((k) => k.startsWith('bar')), []);
  assert.ok(!Object.keys(off.links).some((k) => k.startsWith('tileBar.')) && !Object.keys(off.overrides).some((k) => k.startsWith('tileBar.')));
  const on = JSON.parse(zipFile(Buffer.from(await exportTheme({ ...paper, contentGrid: { layout: 'labels', bar: 'top' } })), 'musth.json'));
  assert.deepEqual(Object.keys(on.contentGrid).filter((k) => k.startsWith('bar')), ['bar']);
  assert.equal(normalize(on).contentGrid.bar, 'top');
});

test('the name bar sits clear of the cells, the header, the footer and the counter', LIMIT, () => {
  const box = (x, y, w, h) => ({ x1: x, y1: y, x2: x + w, y2: y + h });
  const meets = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
  for (const bar of ['bottom', 'top']) {
    for (const layoutName of ['tiles', 'labels']) {
      for (const [cols, rows] of [[3, 2], [4, 2], [6, 4], [2, 1]]) {
        for (const header of [24, 44, 64]) {
          const t = normalize({ header: { height: header }, footer: { height: header }, contentGrid: { layout: layoutName, cols, rows, lines: 7, bar } });
          const L = layout(t);
          const g = L.cgrid;
          const b = g.bar;
          const what = JSON.stringify({ bar, layoutName, cols, rows, header });
          const bx = (640 - b.w) >> 1;
          const by = b.align === 2 ? b.offsetY : 480 + b.offsetY - b.h;
          const B = box(bx, by, b.w, b.h);
          assert.ok(B.y1 >= header && B.y2 <= 480 - header, `${what}: between the header and the footer`);
          for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) {
            const cell = box(g.x + c * g.colW + (g.gap >> 1), g.y + r * g.rowH + (g.gap >> 1), g.cellW, g.cellH);
            assert.ok(!meets(B, cell), `${what}: clear of cell ${c},${r}`);
          }
          // The counter (its top, and its height worked out as the layout does).
          const counterBottom = L.counter.top + Math.round(t.font.list * 1.25) + 2 * (L.counter.pad + L.counter.border);
          if (bar === 'top') assert.ok(B.y1 >= counterBottom, `${what}: under the counter`);
        }
      }
    }
  }
});

test('the preview draws the name bar: the focused folder\'s shown name, cut with dots, over the cells', LIMIT, async () => {
  const { drawScreen, fontMetrics } = await import('../web/render.js');
  const { Painter, rgbOf } = await import('../web/exact/painter.js');
  const { fontById } = await import('../web/fonts.js');
  const raw = await variant('6-frost');
  const draw = (t, focus) => {
    const f = fontById(t.font.id);
    const bytes = new Uint8Array(require_(join(root, 'web', 'fonts', f.id, f.file)));
    const p = new Painter(640, 480);
    p.approx = () => {};
    // Every line of text the frame draws, with where its pen starts.
    const texts = [];
    const text = p.text.bind(p);
    p.text = (font, str, x, y, ...rest) => {
      texts.push({ str, x, y });
      return text(font, str, x, y, ...rest);
    };
    const regions = [];
    drawScreen(p, t, 'content', { fontBytes: bytes, family: f.name, metrics: fontMetrics(bytes), customIcons: new Map(), overlay: 'none', focus, regions });
    return { p, regions, texts };
  };
  const inkIn = (p, colour, r) => {
    const want = rgbOf(colour);
    let n = 0, x1 = 640, x2 = -1;
    for (let y = 0; y < 480; y++) for (let x = 0; x < 640; x++) {
      const o = (y * 640 + x) * 4;
      if ([0, 1, 2].every((k) => Math.abs(p.data[o + k] - want[k]) < 10)) {
        const inside = x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
        if (inside) { n++; x1 = Math.min(x1, x); x2 = Math.max(x2, x); }
      }
    }
    return { n, x1, x2 };
  };
  // Homebrew, the folder with no system, focused: the bar names it.
  const t = normalize(raw);
  const L = layout(t).cgrid;
  const home = PREVIEW_FOLDERS.findIndex(([f]) => f === 'Homebrew');
  const { p, regions } = draw(t, home);
  const bar = regions.find((r) => r.id === 'tileBar');
  assert.ok(bar, 'the bar is drawn');
  assert.deepEqual([bar.x, bar.y, bar.w, bar.h], [(640 - L.bar.w) >> 1, 480 + L.bar.offsetY - L.bar.h, L.bar.w, L.bar.h]);
  // Over the cells, under the counter, header and footer.
  const order = (id) => regions.findIndex((r) => r.id === id);
  assert.ok(order('tileBar') > regions.findLastIndex((r) => r.id === 'tile' || r.id === 'tileFocus' || r.id === 'tilePicture'));
  assert.ok(order('tileBar') < order('counter') && order('tileBar') < order('footer'));
  const ink = inkIn(p, col(t, 'tileBar.text'), bar);
  assert.ok(ink.n > 30, 'the name is written in the bar');
  assert.ok(Math.abs((ink.x1 + ink.x2) / 2 - (bar.x + bar.w / 2)) <= 2, 'centred');
  // A different folder writes a different name (Homebrew and Arcade are both plain-looking folders here).
  const other = draw(t, 0);
  assert.notDeepEqual(inkIn(other.p, col(t, 'tileBar.text'), bar), ink);
  // A long shown name in a narrow bar is cut with dots inside the bar's inside.
  const narrow = normalize({ ...raw, contentGrid: { ...raw.contentGrid, barW: 140, barAlign: 'left' } });
  const NL = layout(narrow).cgrid;
  const nes = PREVIEW_FOLDERS.findIndex(([f]) => f === 'NES');
  const n = draw(narrow, nes);
  const nb = n.regions.find((r) => r.id === 'tileBar');
  const ni = inkIn(n.p, col(narrow, 'tileBar.text'), nb);
  assert.ok(ni.n > 30);
  assert.ok(ni.x1 >= nb.x + NL.bar.border + NL.bar.padLeft && ni.x2 < nb.x + nb.w - NL.bar.border - NL.bar.padRight, 'never past its inside');
  const { tinyTtf } = await import('../web/exact/stbtt.js');
  const { dotted } = await import('../web/exact/txt.js');
  const f = fontById(narrow.font.id);
  const font = tinyTtf(new Uint8Array(require_(join(root, 'web', 'fonts', f.id, f.file))), narrow.font.panel);
  const cut = dotted(font, 'Nintendo Entertainment System', NL.bar.w - 2 * NL.bar.border - NL.bar.padLeft - NL.bar.padRight, font.lineHeight, 0, 0, 'left').text;
  assert.ok(cut.endsWith('...') && cut.length < 'Nintendo Entertainment System'.length, `cut as LVGL cuts it: ${cut}`);
  // The frame writes exactly that cut line in the bar, not the whole name clipped.
  const inBar = (d, r) => d.texts.filter((x) => x.y >= r.y && x.y < r.y + r.h && x.x >= r.x && x.x < r.x + r.w).map((x) => x.str);
  assert.deepEqual(inBar(n, nb), [cut]);
  // In the full-width bar, NES is named by its friendly name, whole.
  const wide = draw(t, nes);
  assert.deepEqual(inBar(wide, wide.regions.find((r) => r.id === 'tileBar')), ['Nintendo Entertainment System']);
  // Off: no bar.
  const off = draw(normalize({ ...raw, contentGrid: { ...raw.contentGrid, bar: 'off' } }), home);
  assert.ok(!off.regions.some((r) => r.id === 'tileBar'));
});
