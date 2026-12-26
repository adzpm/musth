// The content grid (web/tiles.js): the scheme keys and where they go, the
// pictures' paths and the names the console matches them by, the limits on
// pictures of one's own and on the archive, exports of themes without the
// grid left exactly as they were, and the preview frame drawn in Node. Every
// test has a time limit; none writes a file.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize, schemeFiles, parseIni, layout, col, SLOTS } from '../web/scheme.js';
import {
  SYSTEMS, KIND_ICON, DEFAULT_TILE, tileFiles, tileFor, tileNameProblem, cleanOwnTiles, isOwnTilePng, ownTileFor,
  MAX_OWN_TILES, OWN_TILE_SIDE, MAX_OWN_TILE_BYTES, gridCells, gridMove, isCarousel, PREVIEW_FOLDERS,
} from '../web/tiles.js';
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
  for (const v of ['1-paper', '2-mustard', '3-noir', '5-marquee']) {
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
  const got = await exportHashes(join(root, 'web'));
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
  assert.deepEqual(tileFiles(t), [], 'no pictures with labels');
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
  // Own pictures have no focused picture (the console uses the normal one).
  const own = normalize({ contentGrid: { layout: 'tiles', own: { 'nintendo game boy': png(30, 20), DEFAULT: png(20, 20), 'My Hacks': png(16, 16) } } });
  const of = tileFiles(own);
  const by = Object.fromEntries(of.map((f) => [f.file, f]));
  assert.ok(by['catalogue/Folder/grid/nintendo game boy.png'].own);
  assert.ok(!by['catalogue/Folder/grid/Nintendo Game Boy.png']);
  assert.ok(!by['catalogue/Folder/grid/nintendo game boy_focused.png']);
  assert.ok(!by['catalogue/Folder/grid/Nintendo Game Boy_focused.png'], 'the built-in focused picture would win the focused lookup');
  assert.ok(by['catalogue/Folder/grid/DEFAULT.png'] === undefined);
  assert.ok(by['catalogue/Folder/grid/default.png'].own && by['catalogue/Collection/grid/default.png'].own);
  assert.ok(!by['catalogue/Folder/grid/default_focused.png'] && !by['catalogue/Collection/grid/default_focused.png']);
  assert.ok(by['catalogue/Folder/grid/My Hacks.png'].own);
  assert.equal(of.length, 2 * (SYSTEMS.length - 1) + 2 + 1 + 1);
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
  // Every preview folder finds the picture the console would.
  const plain = normalize({ contentGrid: { layout: 'tiles' } });
  for (const [folder, system] of PREVIEW_FOLDERS) assert.equal(tileFor(plain, folder, system).name, system || DEFAULT_TILE, folder);
  assert.deepEqual(ownTileFor({ Arcade: 'x' }, 'ARCADE'), ['Arcade', 'x']);
});

test('names of own pictures: what the SD card and the console allow', LIMIT, () => {
  for (const ok of ['Game Boy', 'default', 'PICO-8', 'RPG Maker 2000 - 2003', 'Ünïcode folder', 'a']) assert.equal(tileNameProblem(ok), '', ok);
  for (const bad of ['', ' lead', 'trail ', 'a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'x\u0001', 'Dr. Who', '.hidden', 'Arcade_focused', 'x'.repeat(65)]) assert.notEqual(tileNameProblem(bad), '', JSON.stringify(bad));
});

test('limits: own pictures are PNGs within size and count, one per name whatever its case', LIMIT, () => {
  assert.ok(isOwnTilePng(png(OWN_TILE_SIDE, 1)));
  assert.ok(!isOwnTilePng(png(OWN_TILE_SIDE + 1, 1)), 'larger than the kept size');
  assert.ok(!isOwnTilePng('data:image/jpeg;base64,/9j/4AAQ'), 'not a PNG');
  assert.ok(!isOwnTilePng('data:image/png;base64,' + 'A'.repeat(Math.ceil(MAX_OWN_TILE_BYTES * 1.4) + 4)), 'too many bytes');
  assert.ok(!isOwnTilePng('data:image/png;base64,iVBORw0KGgo='), 'cut short');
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
  const t = normalize({ ...(await variant('2-mustard')), contentGrid: { layout: 'tiles' } });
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
  };
  const draw = (focus, extra = {}) => {
    const p = new Painter(640, 480);
    const regions = [];
    drawScreen(p, t, 'content', { fontBytes: bytes, family: f.name, metrics: fontMetrics(bytes), customIcons: new Map(), overlay: 'none', focus, regions, pictures: { tiles }, ...extra });
    return { p, regions };
  };
  assert.equal(itemCount('content', t), PREVIEW_FOLDERS.length);
  assert.deepEqual(previewGrid(t, 'content'), { cols: 3, rows: 2, n: PREVIEW_FOLDERS.length, type: 2 });
  const { p, regions } = draw(4);
  const at = (x, y) => [...p.data.slice((y * 640 + x) * 4, (y * 640 + x) * 4 + 3)];
  // Six cells from (LOCATION_X, LOCATION_Y), each centred in its track.
  const cells = regions.filter((r) => r.id === 'tile' || r.id === 'tileFocus');
  assert.equal(cells.length, 6);
  for (const [i, c] of cells.entries()) {
    assert.equal(c.x, L.x + (i % 3) * L.colW + Math.floor(L.gap / 2), `cell ${i} x`);
    assert.equal(c.y, L.y + Math.floor(i / 3) * L.rowH + Math.floor(L.gap / 2), `cell ${i} y`);
    assert.deepEqual([c.w, c.h], [L.cellW, L.cellH]);
  }
  assert.equal(cells.findIndex((c) => c.id === 'tileFocus'), 4, 'Game Boy Color, the fifth folder, has the focus');
  // The picture: top-centred inside the frame, CELL_IMAGE_PADDING_TOP down;
  // the focused cell shows the focused picture, the others the normal one.
  const pics = regions.filter((r) => r.id === 'tilePicture');
  const gbc = pics[4];
  assert.equal(gbc.file, 'catalogue/Folder/grid/Nintendo Game Boy Color_focused.png');
  assert.equal(gbc.x, cells[4].x + L.border + Math.trunc((L.cellW - 2 * L.border) / 2) - Math.trunc(L.pic.w / 2));
  assert.equal(gbc.y, cells[4].y + L.border + L.imagePadTop);
  assert.deepEqual(at(gbc.x + 3, gbc.y + 3), [200, 10, 10]);
  assert.deepEqual(at(pics[2].x + 3, pics[2].y + 3), [10, 10, 200], 'Game Boy: its normal picture');
  // A cell without its picture shows the cell fill there.
  assert.deepEqual(at(pics[0].x + 3, pics[0].y + 3), rgbOf(col(t, 'tile.fill')));
  // The label: the folder's name in the focused text colour, centred near the bottom.
  const want = rgbOf(col(t, 'tileFocus.text'));
  let ink = 0, left = 640, right = 0;
  for (let y = cells[4].y + L.cellH - 40; y < cells[4].y + L.cellH; y++) {
    for (let x = cells[4].x; x < cells[4].x + L.cellW; x++) {
      const px = at(x, y);
      if (px.every((v, k) => Math.abs(v - want[k]) < 8)) {
        ink++;
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
  }
  assert.ok(ink > 50, 'the label is drawn');
  assert.ok(Math.abs((left + right) / 2 - (cells[4].x + L.cellW / 2)) <= 2, 'and centred');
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
