// node --test 'tests/*.test.mjs'
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { inflateRawSync, deflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize, schemeFiles, parseIni, layout, THEME_VERSION, slug } from '../web/scheme.js';
import { ICONS } from '../web/icons.js';
import { crc32 } from '../web/zip.js';
import { exportTheme } from '../tools/export.mjs';
import { MENU_ITEMS, NAV, navMove, navWarning, sceneOps, TEMPLATES, PROPS, templateLayers } from '../web/scene.js';
import { KIND_ICON, tileFiles } from '../web/tiles.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Read every file of a zip through its central directory.
function unzip(buf) {
  const b = Buffer.from(buf);
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, 'end of central directory');
  const count = b.readUInt16LE(end + 10);
  let p = b.readUInt32LE(end + 16);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(b.readUInt32LE(p), 0x02014b50);
    const method = b.readUInt16LE(p + 10);
    const crc = b.readUInt32LE(p + 16);
    const size = b.readUInt32LE(p + 20);
    const nameLen = b.readUInt16LE(p + 28);
    const extra = b.readUInt16LE(p + 30);
    const comment = b.readUInt16LE(p + 32);
    const local = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nameLen);
    const lName = b.readUInt16LE(local + 26);
    const lExtra = b.readUInt16LE(local + 28);
    const body = b.subarray(local + 30 + lName + lExtra, local + 30 + lName + lExtra + size);
    const data = method === 8 ? inflateRawSync(body) : Buffer.from(body);
    assert.equal(crc32(data), crc, `crc of ${name}`);
    files.set(name, data);
    p += 46 + nameLen + extra + comment;
  }
  return files;
}

function headOffset(b) {
  const n = b.readUInt16BE(4);
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    if (b.toString('latin1', o, o + 4) === 'head') return b.readUInt32BE(o + 8);
  }
  throw new Error('no head table');
}

async function variants() {
  const dir = join(root, 'web', 'variants');
  const names = (await readdir(dir)).filter((n) => n.endsWith('.json') && n !== 'index.json').sort();
  return Promise.all(names.map(async (n) => ({ file: n, theme: JSON.parse(await readFile(join(dir, n), 'utf8')) })));
}

// A plain 640x480 PNG, standing in for a menu picture the page would draw.
function screenPng(rgb = [40, 40, 40]) {
  const W = 640;
  const H = 480;
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) raw.set(rgb, y * (1 + W * 3) + 1 + x * 3);
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(type, 4, 'latin1');
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const SCREEN_PNG = screenPng();
const SCREEN_PNG_URL = 'data:image/png;base64,' + Buffer.from(SCREEN_PNG).toString('base64');

// The command-line export with stand-in pictures for a Pictures menu.
async function exportAny(theme, extra = {}) {
  const t = normalize(theme);
  const pics = t.launcher.layout === 'pictures' ? { menuPictures: Object.fromEntries(MENU_ITEMS.map((k) => [k, SCREEN_PNG])) } : {};
  // Wallpapers the page bakes (decoration, own fills and pictures).
  const walls = {};
  if (t.wallpaper.decor) walls.all = SCREEN_PNG;
  for (const [k, sl] of Object.entries(t.wallpaper.screens)) if (sl.kind !== 'same') walls[k] = SCREEN_PNG;
  // Boot, charge, reboot and shutdown pictures the page draws.
  const boot = {};
  for (const [r, b] of Object.entries(t.boot)) if (b.kind !== 'console') boot[r] = SCREEN_PNG;
  // The content grid's tiles the page draws.
  const tiles = Object.fromEntries(tileFiles(t).filter((f) => !f.blank).map((f) => [f.file, SCREEN_PNG]));
  // Stands in for the page, which draws own PNG icons again itself.
  return exportTheme(theme, { ...pics, walls, boot, tiles, ...extra }, { acceptOwnIcons: true });
}

test('bundled variants each have their own main menu layout', async () => {
  // Variants are starting points with different structure; two variants with
  // the same layout are duplicates however different their colours are. A
  // picture menu's structure is its template.
  const vs = await variants();
  const layouts = vs.map((v) => {
    const t = normalize(v.theme);
    return t.launcher.layout === 'pictures' ? `pictures:${t.menu.template}` : t.launcher.layout;
  });
  assert.equal(new Set(layouts).size, layouts.length, `layouts: ${layouts.join(', ')}`);
  assert.equal(new Set(vs.map((v) => v.theme.name)).size, vs.length);
});

for (const { file, theme } of await variants()) {
  test(`${file}: archive has the layout Theme Picker expects`, async () => {
    const files = unzip(await exportAny(theme));
    const names = [...files.keys()];
    // Extracted straight into theme/<name>/, so no wrapper folder and no escapes.
    for (const n of names) {
      assert.ok(!n.startsWith('/') && !n.split('/').includes('..'), n);
    }
    assert.ok(!names.some((n) => n.startsWith(normalize(theme).name + '/')));
    // muxtheme.c lists a folder as a theme only if it has version.txt, and
    // accepts it only if the version matches and a resolution folder exists.
    assert.equal(files.get('version.txt').toString().trim(), THEME_VERSION);
    assert.ok('2606.0_ANDROMEDA'.startsWith(files.get('version.txt').toString().trim()));
    assert.ok(names.some((n) => n.startsWith('640x480/')));
    assert.equal(files.get('name.txt').toString().trim(), normalize(theme).name);
    for (const f of ['default', 'muxlaunch', 'muxplore', 'muxhistory', 'muxcollect']) {
      assert.ok(files.has(`640x480/scheme/${f}.ini`), f);
    }
    // TTF, loaded by the frontend from font/default.ttf.
    const ttf = files.get('font/default.ttf');
    assert.ok(ttf && ttf.readUInt32BE(0) === 0x00010000, 'TrueType font');
    assert.match(files.get('font/OFL.txt').toString(), /SIL OPEN FONT LICENSE/i);
    for (const [group, icons] of Object.entries(ICONS)) {
      for (const name of Object.keys(icons)) {
        const svg = files.get(`glyph/${group}/${name}.svg`);
        assert.ok(svg, `glyph/${group}/${name}.svg`);
        assert.match(svg.toString(), normalize(theme).icons.set === 'bootstrap' ? /^<svg [^>]*viewBox="-?[\d.]+ -?[\d.]+ 16 16"/ : /^<svg [^>]*viewBox="0 0 24 24"/);
      }
    }
    const grid = !['list', 'pictures'].includes(normalize(theme).launcher.layout);
    for (const name of Object.keys(ICONS.muxlaunch)) {
      assert.equal(files.has(`640x480/image/grid/muxlaunch/${name}.svg`), grid, name);
    }
  });

  test(`${file}: scheme files carry the editor values`, async () => {
    const t = normalize(theme);
    const L = layout(t);
    const files = unzip(await exportAny(theme));
    const def = parseIni(files.get('640x480/scheme/default.ini').toString());
    const up = (h) => h.slice(1).toUpperCase();
    assert.equal(def.background.BACKGROUND, up(col(t, 'screen.background')));
    if (t.wallpaper.mode === 'gradient') {
      assert.equal(def.background.BACKGROUND_GRADIENT_COLOR, up(col(t, 'screen.gradient')));
      assert.equal(def.background.BACKGROUND_GRADIENT_DIRECTION, t.wallpaper.direction === 'vertical' ? '1' : '2');
    } else {
      assert.equal(def.background.BACKGROUND_GRADIENT_DIRECTION, '0');
    }
    assert.equal(def.list.LIST_DEFAULT_TEXT, up(col(t, 'item.text')));
    assert.equal(def.list.LIST_FOCUS_TEXT, up(col(t, 'focusItem.text')));
    assert.equal(def.list.LIST_FOCUS_BACKGROUND, up(col(t, 'focusItem.fill')));
    assert.equal(def.list.LIST_FOCUS_BACKGROUND_ALPHA, String(t.list.focusFill));
    assert.equal(def.list.LIST_DEFAULT_BACKGROUND_ALPHA, String(t.list.panelAlpha));
    assert.equal(def.list.LIST_DISABLED_TEXT, up(col(t, 'item.disabled')));
    assert.equal(def.list.LIST_FOCUS_INDICATOR, up(col(t, 'focusItem.mark')));
    assert.equal(def.list.LIST_FOCUS_INDICATOR_ALPHA, t.list.mark === 'none' ? '0' : '255');
    assert.equal(def.list.LIST_FOCUS_BORDER_SIDE, { none: '0', bottom: '1', left: '4', frame: '15' }[t.list.mark]);
    assert.equal(def.list.LIST_DEFAULT_GLYPH_RECOLOUR, up(col(t, 'listIcon.normal')));
    assert.equal(def.list.LIST_FOCUS_GLYPH_RECOLOUR, up(col(t, 'listIcon.focus')));
    assert.equal(def.list.LIST_DEFAULT_GLYPH_ALPHA, t.list.glyphs ? '255' : '0');
    assert.equal(def.list.LIST_DEFAULT_GLYPH_PAD_LEFT, String(t.list.padLeft));
    assert.equal(def.list.LIST_DEFAULT_RADIUS, String(L.list.radius));
    assert.equal(def.font.FONT_LIST_SIZE, String(t.font.list));
    assert.equal(def.font.FONT_HEADER_SIZE, String(t.font.header));
    assert.equal(def.font.FONT_FOOTER_SIZE, String(t.font.footer));
    assert.equal(def.font.FONT_PANEL_SIZE, String(t.font.panel));
    assert.equal(def.header.HEADER_HEIGHT, String(t.header.height));
    assert.equal(def.header.HEADER_BACKGROUND, up(col(t, 'header.bar')));
    assert.equal(def.header.HEADER_BACKGROUND_ALPHA, String(t.header.barAlpha));
    assert.equal(def.footer.FOOTER_HEIGHT, String(t.footer.height));
    assert.equal(def.footer.FOOTER_BACKGROUND, up(col(t, 'footer.bar')));
    assert.equal(def.date.DATETIME_ALPHA, t.header.clock === 'hidden' ? '0' : '255');
    assert.equal(def.battery.BATTERY_NORMAL_ALPHA, t.header.battery ? '255' : '0');
    assert.equal(def.navigation.NAV_A_TEXT_ALPHA, t.footer.hints === 'hidden' ? '0' : '255');
    assert.equal(def.navigation.NAV_A_GLYPH, up(col(t, 'hint.a.glyph')));
    assert.equal(def.misc.CONTENT_ITEM_COUNT, String(t.list.items));
    assert.equal(def.misc.CONTENT_HEIGHT, String(480 - t.header.height - t.footer.height - 4));
    assert.equal(def.misc.CONTENT_PADDING_LEFT, String(t.list.margin));
    assert.equal(def.misc.CONTENT_WIDTH, String(640 - 2 * t.list.margin));
    assert.equal(def.grid.COLUMN_COUNT, '0');

    const plore = parseIni(files.get('640x480/scheme/muxplore.ini').toString());
    assert.equal(plore.misc.CONTENT_WIDTH, String(t.boxart.listWidth - t.list.margin));

    const launch = parseIni(files.get('640x480/scheme/muxlaunch.ini').toString());
    if (t.launcher.layout === 'list' || t.launcher.layout === 'pictures') {
      assert.equal(launch.grid.COLUMN_COUNT, '0');
      assert.equal(launch.grid.ROW_COUNT, '0');
    } else {
      const shape = { grid: [4, 2], row: [t.launcher.columns, 1], rail: [1, 4] }[t.launcher.layout];
      assert.equal(launch.grid.COLUMN_COUNT, String(shape[0]));
      assert.equal(launch.grid.ROW_COUNT, String(shape[1]));
      assert.equal(launch.grid.CURRENT_ITEM_LABEL_ALIGNMENT, t.launcher.layout === 'rail' ? '7' : '5');
      assert.equal(launch.grid.CELL_FOCUS_BACKGROUND, up(col(t, 'cellFocus.fill')));
      assert.equal(launch.grid.CELL_DEFAULT_IMAGE_RECOLOUR, up(col(t, 'menuIcon.normal')));
      assert.equal(launch.grid.CELL_FOCUS_IMAGE_RECOLOUR, up(col(t, 'menuIcon.focus')));
      assert.equal(launch.grid.CELL_DEFAULT_BACKGROUND_ALPHA, String(t.launcher.cellAlpha));
      assert.equal(launch.grid.CELL_DEFAULT_TEXT_ALPHA, t.launcher.labels === 'below' ? '255' : '0');
      assert.equal(launch.grid.CURRENT_ITEM_LABEL_TEXT_ALPHA, t.launcher.labels === 'current' ? '255' : '0');
      // Cells fit on screen.
      const g = L.grid;
      assert.ok(g.x >= 0 && g.x + g.cols * g.colW <= 640);
      assert.ok(g.y >= t.header.height && g.y + g.rows * g.rowH <= 480 - t.footer.height);
      assert.equal(def.glyph.GRID, String(g.iconPx));
    }
    // Lists use the "panel" font section, which 2606.0 sizes at 20 px outside
    // grid mode; the export ships a copy with a scaled em square.
    if (t.font.list !== 20) {
      const upm = (b) => b.readUInt16BE(headOffset(b) + 18);
      const ttf = files.get('font/default.ttf');
      const panel = files.get('font/panel/default.ttf');
      assert.equal(upm(panel), Math.round((upm(ttf) * 20) / t.font.list));
      assert.ok(files.get('font/panel/grid/default.ttf').equals(ttf));
    } else {
      assert.ok(!files.has('font/panel/default.ttf'));
    }
    const battery = files.get('glyph/header/capacity_50.svg').toString();
    assert.equal(battery.includes('<path'), t.header.battery);

    const saved = JSON.parse(files.get('musth.json').toString());
    assert.deepEqual(normalize(saved), t);
  });
}

test('an edited value reaches the scheme', () => {
  const t = normalize({ colors: { accent: '#12ab34' }, list: { items: 6, mark: 'bottom', markWidth: 5 } });
  const def = parseIni(schemeFiles(t)['640x480/scheme/default.ini']);
  assert.equal(def.list.LIST_FOCUS_INDICATOR, '12AB34');
  assert.equal(def.list.LIST_FOCUS_BORDER_SIDE, '1');
  assert.equal(def.list.LIST_FOCUS_BORDER_WIDTH, '5');
  assert.equal(def.misc.CONTENT_ITEM_COUNT, '6');
});

test('normalize clamps and rejects bad input', () => {
  const t = normalize({ name: '  x  ', colors: { text: 'red', accent: '#ABC' }, list: { items: 99, mark: 'zigzag' }, font: { id: 'nope' }, launcher: { columns: 4 } });
  assert.equal(t.name, 'x');
  const named = (id) => t.colors.find((c) => c.id === id).value;
  assert.equal(named('text'), normalize({}).colors.find((c) => c.id === 'text').value);
  assert.equal(named('accent'), '#aabbcc');
  assert.equal(t.list.items, 12);
  assert.equal(t.list.mark, 'none');
  assert.equal(t.font.id, 'atkinson');
  assert.equal(t.launcher.columns, 3);
  assert.equal(slug('Dusk / Two!'), 'dusk-two');
});

test('every glyph name used by the 2606.0 screens in the preview exists', () => {
  for (const n of ['explore', 'collection', 'history', 'apps', 'info', 'config', 'reboot', 'shutdown']) assert.ok(ICONS.muxlaunch[n]);
  for (const n of ['general', 'custom', 'connect', 'access', 'core', 'power', 'storage', 'backup']) assert.ok(ICONS.muxconfig[n]);
  for (const n of ['folder', 'rom', 'collection', 'history']) assert.ok(ICONS.muxplore[n]);
  for (let i = 0; i <= 100; i += 10) {
    assert.ok(ICONS.header[`capacity_${i}`]);
    assert.ok(ICONS.header[`capacity_charging_${i}`]);
  }
});

// A 1x1 PNG and a small SVG, as the page stores user icons.
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SVG_URL = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>').toString('base64');

test('user icons replace the built-in file in the place the frontend looks', async () => {
  const theme = {
    launcher: { layout: 'grid' },
    icons: { custom: { 'muxlaunch/history': SVG_URL, 'footer/a': PNG_1PX, 'header/battery': PNG_1PX, 'muxconfig/power': PNG_1PX, 'nope/x': PNG_1PX } },
  };
  const files = unzip(await exportTheme(theme, {}, { acceptOwnIcons: true }));
  // SVG replaces SVG, in the glyph folder and as the grid image.
  assert.match(files.get('glyph/muxlaunch/history.svg').toString(), /<rect width="24"/);
  assert.match(files.get('640x480/image/grid/muxlaunch/history.svg').toString(), /<rect width="24"/);
  // A PNG replaces the SVG: the .svg must be gone, since it is looked up first.
  assert.ok(files.has('glyph/footer/a.png') && !files.has('glyph/footer/a.svg'));
  assert.ok(files.has('glyph/muxconfig/power.png') && !files.has('glyph/muxconfig/power.svg'));
  assert.equal(files.get('glyph/footer/a.png').readUInt32BE(0), 0x89504e47);
  // One battery picture for every charge level.
  for (const n of ['capacity_0', 'capacity_50', 'capacity_100', 'capacity_charging_30']) {
    assert.ok(files.has(`glyph/header/${n}.png`) && !files.has(`glyph/header/${n}.svg`), n);
  }
  // Unknown names are dropped by normalize.
  assert.ok(![...files.keys()].some((n) => n.includes('nope')));
  assert.deepEqual(Object.keys(normalize(theme).icons.custom).sort(), ['footer/a', 'header/battery', 'muxconfig/power', 'muxlaunch/history']);
});

test('icon tinting maps to the recolour keys', async () => {
  for (const tint of [true, false]) {
    const t = { launcher: { layout: 'grid' }, icons: { tint }, colors: { icon: '#123456' } };
    const files = unzip(await exportTheme(t));
    const def = parseIni(files.get('640x480/scheme/default.ini').toString());
    const launch = parseIni(files.get('640x480/scheme/muxlaunch.ini').toString());
    const want = tint ? '255' : '0';
    assert.equal(def.list.LIST_DEFAULT_GLYPH_RECOLOUR_ALPHA, want);
    assert.equal(def.list.LIST_FOCUS_GLYPH_RECOLOUR_ALPHA, want);
    assert.equal(def.navigation.NAV_A_GLYPH_RECOLOUR_ALPHA, want);
    assert.equal(launch.grid.CELL_DEFAULT_IMAGE_RECOLOUR_ALPHA, want);
    // Without tinting the built-in icons are drawn in their final colour.
    const svg = files.get('glyph/muxlaunch/explore.svg').toString();
    assert.ok(svg.includes(tint ? 'stroke="#ffffff"' : 'stroke="#123456"'));
    // The battery is always recoloured (its alpha also hides the percentage).
    assert.equal(def.battery.BATTERY_NORMAL_ALPHA, '255');
  }
});

import { makeMp4, readBoxes, mp4VideoCodec } from '../web/mp4.js';

test('moving background: files and keys where the frontend looks', async () => {
  const video = makeMp4({ width: 640, height: 480, fps: 24, avcC: new Uint8Array([1, 77, 0, 31, 255, 225, 0, 0, 1, 0, 0]), samples: [{ data: new Uint8Array([0, 0, 0, 1, 101]), key: true }] });
  const poster = Buffer.from(PNG_1PX.split(',')[1], 'base64');
  for (const scope of ['main', 'all']) {
    const t = normalize({ font: { list: 20 }, wallpaper: { mode: 'gradient', motion: { kind: 'drift', scope, saver: true } } });
    const { themeEntries } = await import('../web/scheme.js');
    const entries = themeEntries(t, { font: new Uint8Array([0, 1, 0, 0]), fontLicense: 'OFL', motionVideo: video, motionPoster: poster });
    const files = new Map(entries.map((e) => [e.path, Buffer.from(e.data)]));
    const def = parseIni(files.get('640x480/scheme/default.ini').toString());
    const launch = parseIni(files.get('640x480/scheme/muxlaunch.ini').toString());
    if (scope === 'main') {
      assert.ok(files.has('640x480/image/wall/muxlaunch.mp4') && files.has('640x480/image/wall/muxlaunch.png'));
      assert.equal(launch.background.BACKGROUND_ALPHA, '0');
      assert.equal(def.background.BACKGROUND_ALPHA, '255');
      assert.equal(def.background.BACKGROUND_GRADIENT_DIRECTION, '1');
    } else {
      assert.ok(files.has('640x480/image/background.mp4') && files.has('640x480/image/wall/default.png'));
      assert.equal(def.background.BACKGROUND_ALPHA, '0');
      assert.equal(def.background.BACKGROUND_GRADIENT_DIRECTION, '0');
      assert.equal(launch.background, undefined);
    }
    assert.ok(files.get('640x480/image/screensaver.mp4').equals(Buffer.from(video)));
    assert.equal(mp4VideoCodec(files.get(scope === 'main' ? '640x480/image/wall/muxlaunch.mp4' : '640x480/image/background.mp4')), 'avc1');
  }
  // Without an encoded video (command-line export) nothing changes.
  const files = unzip(await exportTheme({ wallpaper: { motion: { kind: 'tide' } } }));
  assert.ok(![...files.keys()].some((n) => n.endsWith('.mp4')));
  assert.equal(parseIni(files.get('640x480/scheme/default.ini').toString()).background.BACKGROUND_ALPHA, '255');
});

test('mp4 writer: boxes, sample table and chunk offset are consistent', () => {
  const samples = [10, 20, 30].map((n, i) => ({ data: new Uint8Array(n).fill(i + 1), key: i === 0 }));
  const mp4 = makeMp4({ width: 640, height: 480, fps: 24, avcC: new Uint8Array([1, 2, 3]), samples });
  const top = readBoxes(mp4).map((b) => b.type);
  assert.deepEqual(top, ['ftyp', 'moov', 'mdat']);
  const buf = Buffer.from(mp4);
  const find = (type) => buf.indexOf(Buffer.from(type)) - 4;
  const stsz = find('stsz');
  assert.equal(buf.readUInt32BE(stsz + 16), 3);
  assert.deepEqual([0, 1, 2].map((i) => buf.readUInt32BE(stsz + 20 + i * 4)), [10, 20, 30]);
  const stco = find('stco');
  const offset = buf.readUInt32BE(stco + 16);
  assert.equal(buf[offset], 1);
  assert.equal(buf[offset + 10], 2);
  const stss = find('stss');
  assert.equal(buf.readUInt32BE(stss + 12), 1);
  assert.equal(mp4VideoCodec(mp4), 'avc1');
  assert.equal(mp4VideoCodec(new Uint8Array([0, 0, 0, 8, 102, 114, 101, 101])), null);
});

test('motion settings are kept in range', () => {
  const m = normalize({ wallpaper: { motion: { kind: 'spin', scope: 'x', seconds: 999, video: 'javascript:1' } } }).wallpaper.motion;
  assert.deepEqual(m, { kind: 'none', scope: 'main', seconds: 30, saver: false, video: '' });
});

test('animation keys a theme controls', () => {
  const ini = (t) => parseIni(schemeFiles(t)['640x480/scheme/default.ini']);
  assert.equal(ini({}).list.LIST_DEFAULT_LABEL_LONG_MODE, '1'); // dotted, so the console scrolls it
  assert.equal(ini({ list: { longNames: 'wrap' } }).list.LIST_DEFAULT_LABEL_LONG_MODE, '0');
  assert.equal(ini({}).counter.COUNTER_TEXT_FADE_TIME, '0');
  assert.equal(ini({ list: { counterHide: 2 } }).counter.COUNTER_TEXT_FADE_TIME, '33'); // 60 ms units
  assert.equal(normalize({ list: { counterHide: 1.3 } }).list.counterHide, 1.5);
});

import { SLOTS, col } from '../web/scheme.js';

// Where each per-part colour lands in the scheme.
const SLOT_KEYS = {
  'header.title': ['default', 'header', 'HEADER_TEXT'],
  'clock.text': ['default', 'date', 'DATETIME_TEXT'],
  'battery.normal': ['default', 'battery', 'BATTERY_NORMAL'],
  'battery.charging': ['default', 'battery', 'BATTERY_ACTIVE'],
  'battery.low': ['default', 'battery', 'BATTERY_LOW'],
  'status.active': ['default', 'network', 'NETWORK_ACTIVE'],
  'status.normal': ['default', 'bluetooth', 'BLUETOOTH_NORMAL'],
  'hint.glyph': ['default', 'navigation', 'NAV_LR_GLYPH'],
  'hint.text': ['default', 'navigation', 'NAV_UD_TEXT'],
  'item.text': ['default', 'list', 'LIST_DEFAULT_TEXT'],
  'item.fill': ['default', 'list', 'LIST_DEFAULT_BACKGROUND'],
  'item.disabled': ['default', 'list', 'LIST_DISABLED_TEXT'],
  'item.mark': ['default', 'list', 'LIST_DEFAULT_INDICATOR'],
  'item.markAlpha': ['default', 'list', 'LIST_DEFAULT_INDICATOR_ALPHA'],
  'focusItem.fill': ['default', 'list', 'LIST_FOCUS_BACKGROUND'],
  'focusItem.text': ['default', 'list', 'LIST_FOCUS_TEXT'],
  'focusItem.mark': ['default', 'list', 'LIST_FOCUS_INDICATOR'],
  'listIcon.normal': ['default', 'list', 'LIST_DEFAULT_GLYPH_RECOLOUR'],
  'listIcon.focus': ['default', 'list', 'LIST_FOCUS_GLYPH_RECOLOUR'],
  'counter.text': ['default', 'counter', 'COUNTER_TEXT'],
  'counter.fill': ['default', 'counter', 'COUNTER_BACKGROUND'],
  'counter.fillAlpha': ['default', 'counter', 'COUNTER_BACKGROUND_ALPHA'],
  'counter.border': ['default', 'counter', 'COUNTER_BORDER_COLOUR'],
  'counter.borderAlpha': ['default', 'counter', 'COUNTER_BORDER_ALPHA'],
  'boxart.tint': ['default', 'image_list', 'IMAGE_LIST_RECOLOUR'],
  'boxart.tintAlpha': ['default', 'image_list', 'IMAGE_LIST_RECOLOUR_ALPHA'],
  'cell.fill': ['muxlaunch', 'grid', 'CELL_DEFAULT_BACKGROUND'],
  'cell.fillEnd': ['muxlaunch', 'grid', 'CELL_DEFAULT_BACKGROUND_GRADIENT_COLOR'],
  'cell.text': ['muxlaunch', 'grid', 'CELL_DEFAULT_TEXT'],
  'cell.mark': ['muxlaunch', 'grid', 'CELL_DEFAULT_BORDER'],
  'cell.markAlpha': ['muxlaunch', 'grid', 'CELL_DEFAULT_BORDER_ALPHA'],
  'cellFocus.fill': ['muxlaunch', 'grid', 'CELL_FOCUS_BACKGROUND'],
  'cellFocus.fillEnd': ['muxlaunch', 'grid', 'CELL_FOCUS_BACKGROUND_GRADIENT_COLOR'],
  'cellFocus.fillAlpha': ['muxlaunch', 'grid', 'CELL_FOCUS_BACKGROUND_ALPHA'],
  'cellFocus.mark': ['muxlaunch', 'grid', 'CELL_FOCUS_BORDER'],
  'cellFocus.text': ['muxlaunch', 'grid', 'CELL_FOCUS_TEXT'],
  'menuIcon.normal': ['muxlaunch', 'grid', 'CELL_DEFAULT_IMAGE_RECOLOUR'],
  'menuIcon.focus': ['muxlaunch', 'grid', 'CELL_FOCUS_IMAGE_RECOLOUR'],
  'label.text': ['muxlaunch', 'grid', 'CURRENT_ITEM_LABEL_TEXT'],
  'label.fill': ['muxlaunch', 'grid', 'CURRENT_ITEM_LABEL_BACKGROUND'],
  'label.fillEnd': ['muxlaunch', 'grid', 'CURRENT_ITEM_LABEL_BACKGROUND_GRADIENT_COLOR'],
  'label.fillAlpha': ['muxlaunch', 'grid', 'CURRENT_ITEM_LABEL_BACKGROUND_ALPHA'],
  'label.border': ['muxlaunch', 'grid', 'CURRENT_ITEM_LABEL_BORDER'],
  'label.borderAlpha': ['muxlaunch', 'grid', 'CURRENT_ITEM_LABEL_BORDER_ALPHA'],
  'msg.fill': ['default', 'notification', 'MSG_BACKGROUND'],
  'msg.fillAlpha': ['default', 'notification', 'MSG_BACKGROUND_ALPHA'],
  'msg.border': ['default', 'notification', 'MSG_BORDER'],
  'msg.borderAlpha': ['default', 'notification', 'MSG_BORDER_ALPHA'],
  'msg.text': ['default', 'notification', 'MSG_TEXT'],
  'msg.success': ['default', 'notification', 'MSG_LEVEL_SUCCESS'],
  'msg.warning': ['default', 'notification', 'MSG_LEVEL_WARNING'],
  'msg.error': ['default', 'notification', 'MSG_LEVEL_ERROR'],
  'help.fill': ['default', 'help', 'HELP_BACKGROUND'],
  'help.fillAlpha': ['default', 'help', 'HELP_BACKGROUND_ALPHA'],
  'help.border': ['default', 'help', 'HELP_BORDER'],
  'help.borderAlpha': ['default', 'help', 'HELP_BORDER_ALPHA'],
  'help.title': ['default', 'help', 'HELP_TITLE'],
  'help.text': ['default', 'help', 'HELP_CONTENT'],
  'dlg.fill': ['default', 'dialogue', 'DIALOGUE_BACKGROUND'],
  'dlg.fillAlpha': ['default', 'dialogue', 'DIALOGUE_BACKGROUND_ALPHA'],
  'dlg.border': ['default', 'dialogue', 'DIALOGUE_BORDER'],
  'dlg.borderAlpha': ['default', 'dialogue', 'DIALOGUE_BORDER_ALPHA'],
  'dlg.title': ['default', 'dialogue', 'DIALOGUE_TITLE'],
  'dlg.text': ['default', 'dialogue', 'DIALOGUE_CONTENT'],
  'dlg.option': ['default', 'dialogue', 'DIALOGUE_OPTION'],
  'dlg.selection': ['default', 'dialogue', 'DIALOGUE_SELECTION'],
  'dlg.selectionAlpha': ['default', 'dialogue', 'DIALOGUE_SELECTION_ALPHA'],
  'dlg.dim': ['default', 'dialogue', 'DIALOGUE_DIM_ALPHA'],
  'bar.fill': ['default', 'bar', 'BAR_BACKGROUND'],
  'bar.fillAlpha': ['default', 'bar', 'BAR_BACKGROUND_ALPHA'],
  'bar.border': ['default', 'bar', 'BAR_BORDER'],
  'bar.borderAlpha': ['default', 'bar', 'BAR_BORDER_ALPHA'],
  'bar.icon': ['default', 'bar', 'BAR_ICON'],
  'bar.iconAlpha': ['default', 'bar', 'BAR_ICON_ALPHA'],
  'bar.track': ['default', 'bar', 'BAR_PROGRESS_BACKGROUND'],
  'bar.trackAlpha': ['default', 'bar', 'BAR_PROGRESS_BACKGROUND_ALPHA'],
  'bar.value': ['default', 'bar', 'BAR_PROGRESS_ACTIVE_BACKGROUND'],
  'bar.valueAlpha': ['default', 'bar', 'BAR_PROGRESS_ACTIVE_BACKGROUND_ALPHA'],
  'osk.fill': ['default', 'keyboard', 'OSK_BACKGROUND'],
  'osk.fillAlpha': ['default', 'keyboard', 'OSK_BACKGROUND_ALPHA'],
  'osk.border': ['default', 'keyboard', 'OSK_BORDER'],
  'osk.borderAlpha': ['default', 'keyboard', 'OSK_BORDER_ALPHA'],
  'osk.text': ['default', 'keyboard', 'OSK_TEXT'],
  'osk.textFocus': ['default', 'keyboard', 'OSK_TEXT_FOCUS'],
  'osk.key': ['default', 'keyboard', 'OSK_ITEM_BACKGROUND'],
  'osk.keyAlpha': ['default', 'keyboard', 'OSK_ITEM_BACKGROUND_ALPHA'],
  'osk.keyFocus': ['default', 'keyboard', 'OSK_ITEM_BACKGROUND_FOCUS'],
  'osk.keyFocusAlpha': ['default', 'keyboard', 'OSK_ITEM_BACKGROUND_FOCUS_ALPHA'],
  'osk.keyBorder': ['default', 'keyboard', 'OSK_ITEM_BORDER'],
  'osk.keyBorderAlpha': ['default', 'keyboard', 'OSK_ITEM_BORDER_ALPHA'],
  'osk.keyBorderFocus': ['default', 'keyboard', 'OSK_ITEM_BORDER_FOCUS'],
  'osk.keyBorderFocusAlpha': ['default', 'keyboard', 'OSK_ITEM_BORDER_FOCUS_ALPHA'],
  'load.fill': ['default', 'verbose', 'VERBOSE_BOOT_BACKGROUND'],
  'load.fillAlpha': ['default', 'verbose', 'VERBOSE_BOOT_BACKGROUND_ALPHA'],
  'load.text': ['default', 'verbose', 'VERBOSE_BOOT_TEXT'],
  'charge.fill': ['default', 'charging', 'CHARGER_BACKGROUND'],
  'charge.fillAlpha': ['default', 'charging', 'CHARGER_BACKGROUND_ALPHA'],
  'charge.text': ['default', 'charging', 'CHARGER_TEXT'],
  'screen.background': ['default', 'background', 'BACKGROUND'],
  'screen.gradient': ['default', 'background', 'BACKGROUND_GRADIENT_COLOR'],
  'header.bar': ['default', 'header', 'HEADER_BACKGROUND'],
  'footer.bar': ['default', 'footer', 'FOOTER_BACKGROUND'],
  'footer.text': ['default', 'footer', 'FOOTER_TEXT'],
  'roll.text': ['default', 'roll', 'ROLL_TEXT'],
  'roll.fill': ['default', 'roll', 'ROLL_BACKGROUND'],
  'roll.selectText': ['default', 'roll', 'ROLL_SELECT_TEXT'],
  'roll.selectFill': ['default', 'roll', 'ROLL_SELECT_BACKGROUND'],
  'roll.border': ['default', 'roll', 'ROLL_BORDER_COLOUR'],
  'roll.textAlpha': ['default', 'roll', 'ROLL_TEXT_ALPHA'],
  'roll.fillAlpha': ['default', 'roll', 'ROLL_BACKGROUND_ALPHA'],
  'roll.selectTextAlpha': ['default', 'roll', 'ROLL_SELECT_TEXT_ALPHA'],
  'roll.selectFillAlpha': ['default', 'roll', 'ROLL_SELECT_BACKGROUND_ALPHA'],
  'roll.borderAlpha': ['default', 'roll', 'ROLL_BORDER_ALPHA'],
  'terminal.text': ['default', 'terminal', 'FOREGROUND'],
  'terminal.background': ['default', 'terminal', 'BACKGROUND'],
};
// Colours with no scheme key of their own: they paint the moving background.
const MOTION_SLOTS = ['motion.colour', 'motion.light'];
for (const b of ['lr', 'ud', 'a', 'b', 'c', 'x', 'y', 'z', 'menu']) {
  SLOT_KEYS[`hint.${b}.glyph`] = ['default', 'navigation', `NAV_${b.toUpperCase()}_GLYPH`];
  SLOT_KEYS[`hint.${b}.text`] = ['default', 'navigation', `NAV_${b.toUpperCase()}_TEXT`];
}

test('every per-part colour reaches its own scheme key, and only that part', async () => {
  // Picture menu colours go into the drawn pictures, not a scheme key (tested below).
  // Picture menu, own wallpaper, decoration and boot picture colours go into drawn PNGs (and <role>.json), not a scheme key.
  // The content grid's cell colours are checked with a grid on (tests/grid.test.mjs).
  assert.deepEqual([...Object.keys(SLOT_KEYS), ...MOTION_SLOTS].sort(), Object.keys(SLOTS).filter((id) => !/^(pic|wall|deco|boot|tile|tileFocus|tileBar)\./.test(id)).sort());
  const base = { launcher: { layout: 'grid', labels: 'current' }, wallpaper: { mode: 'gradient' } };
  const before = schemeFiles(base);
  for (const [id, [file, sec, key]] of Object.entries(SLOT_KEYS)) {
    const value = SLOTS[id].alpha ? 77 : '#123abc';
    const files = schemeFiles({ ...base, overrides: { [id]: value } });
    const ini = parseIni(files[`640x480/scheme/${file}.ini`]);
    assert.equal(ini[sec][key], SLOTS[id].alpha ? '77' : '123ABC', id);
    // Nothing else outside that part changes (gradient direction follows a fill end).
    const changed = [];
    for (const f of Object.keys(files)) {
      const a = parseIni(before[f]);
      const b = parseIni(files[f]);
      for (const s of Object.keys(b)) for (const k of Object.keys(b[s])) if (a[s][k] !== b[s][k]) changed.push(k);
    }
    const allowed = new Set([key]);
    if (id.endsWith('.fill') || id.endsWith('.fillEnd')) for (const k of changed) if (k.endsWith('GRADIENT_DIRECTION') || k.endsWith('GRADIENT_COLOR')) allowed.add(k);
    if (id === 'hint.glyph' || id === 'hint.text') for (const k of changed) if (/^NAV_[A-Z]+_(GLYPH|TEXT)$/.test(k)) allowed.add(k);
    if (id === 'boxart.tint') allowed.add('IMAGE_PREVIEW_RECOLOUR'); // shared, at opacity 0
    if (id === 'status.active' || id === 'status.normal') for (const k of changed) if (/^(NETWORK|BLUETOOTH)_/.test(k)) allowed.add(k);
    assert.deepEqual(changed.filter((k) => !allowed.has(k)), [], id);
  }
});

test('overrides stay put when the palette changes, linked colours follow it', () => {
  const t = normalize({ colors: { accent: '#ff0000' }, overrides: { 'cellFocus.mark': '#00ff00' } });
  assert.equal(col(t, 'cellFocus.mark'), '#00ff00');
  assert.equal(col(t, 'focusItem.mark'), '#ff0000');
  assert.equal(col(t, 'hint.a.glyph'), '#ff0000');
  const t2 = normalize({ overrides: { 'hint.glyph': '#0000ff', 'hint.b.glyph': '#00ffff' } });
  assert.equal(col(t2, 'hint.a.glyph'), '#0000ff');
  assert.equal(col(t2, 'hint.b.glyph'), '#00ffff');
  // A different bottom colour turns the fill into a vertical gradient.
  const g = parseIni(schemeFiles({ launcher: { layout: 'grid' }, overrides: { 'cell.fillEnd': '#123456' } })['640x480/scheme/muxlaunch.ini']);
  assert.equal(g.grid.CELL_DEFAULT_BACKGROUND_GRADIENT_DIRECTION, '1');
});

test('old saved themes without overrides load, and bad overrides are dropped', async () => {
  const old = JSON.parse(await readFile(join(root, 'web', 'variants', '1-paper.json'), 'utf8'));
  old.colors = { background: '#f3eee4', text: '#24211c', accent: '#b4492c' };
  delete old.overrides;
  delete old.links;
  const t = normalize(old);
  // Roles become named colours and the parts that followed them link to them.
  assert.deepEqual(t.colors.slice(0, 2).map((c) => [c.id, c.name, c.value]), [['background', 'Background', '#f3eee4'], ['text', 'Text', '#24211c']]);
  assert.equal(t.links['item.text'], 'text');
  assert.equal(t.links['screen.background'], 'background');
  assert.equal(t.links['msg.fill'], 'surface');
  // Only colours that were worked out from others become a part's own.
  // (Each screen's own gradient follows the theme's, which is worked out.)
  assert.deepEqual(Object.keys(t.overrides).filter((k) => !/^wall\.\w+\.gradient$/.test(k)).sort(), ['battery.low', 'motion.colour', 'motion.light', 'msg.error', 'msg.success', 'msg.warning', 'screen.gradient']);
  const b = normalize({ overrides: { 'cellFocus.mark': 'red', 'nope': '#ffffff', 'counter.fillAlpha': 999, 'item.text': '#ABC' } });
  assert.equal(b.overrides['counter.fillAlpha'], 255);
  assert.equal(b.overrides['item.text'], '#aabbcc');
  assert.equal(b.overrides.nope, undefined);
  assert.equal(b.links['cellFocus.mark'], 'accent');
});

test('exported archive carries the overrides in musth.json and the scheme', async () => {
  const files = unzip(await exportTheme({ launcher: { layout: 'grid' }, overrides: { 'cellFocus.mark': '#3fa7d6' } }));
  assert.equal(JSON.parse(files.get('musth.json').toString()).overrides['cellFocus.mark'], '#3fa7d6');
  assert.equal(parseIni(files.get('640x480/scheme/muxlaunch.ini').toString()).grid.CELL_FOCUS_BORDER, '3FA7D6');
});

test('geometry values reach their 2606.0 keys', () => {
  const geo = {
    counterRadius: 16, counterPad: 10, counterBorder: 2, counterAlign: 'left', counterSide: 30, counterTop: 60,
    clockPadLeft: 20, clockPadRight: 22, statusPadLeft: 5, statusPadRight: 7, titlePadLeft: 40, titlePadRight: 41,
    headerTextPadTop: 3, headerTextPadBottom: 1, footerTextPadTop: 2, footerTextPadBottom: 4,
    hintSpacing: 9, hintIconSize: 28, listTop: 24, listTextPadRight: 30, glyphGap: 14, listIconSize: 26, itemMarkWidth: 1,
    boxartRadius: 20, cellSize: 120, cellGap: 20, cellBorder: 5, gridOffsetX: 10, gridOffsetY: -6,
    cellTextPadBottom: 11, cellTextPadSide: 7,
    labelWidth: 300, labelHeight: 50, labelOffsetX: 12, labelOffsetY: -4, labelRadius: 9, labelBorder: 3,
    labelPadLeft: 15, labelPadRight: 16, labelPadTop: 2, labelPadBottom: 3,
  };
  const t = normalize({ launcher: { layout: 'grid', labels: 'current' }, list: { mark: 'left', markWidth: 4 }, geo });
  const files = schemeFiles(t);
  const d = parseIni(files['640x480/scheme/default.ini']);
  const g = parseIni(files['640x480/scheme/muxlaunch.ini']).grid;
  const expect = [
    [d.counter, { COUNTER_RADIUS: 16, COUNTER_PADDING_AROUND: 10, COUNTER_BORDER_WIDTH: 2, COUNTER_ALIGNMENT: 0, COUNTER_PADDING_SIDE: 30, COUNTER_PADDING_TOP: 60 }],
    [d.date, { PADDING_LEFT: 20, PADDING_RIGHT: 22 }],
    [d.status, { PADDING_LEFT: 5, PADDING_RIGHT: 7 }],
    [d.header, { PADDING_LEFT: 40, PADDING_RIGHT: 41 }],
    [d.font, { FONT_HEADER_PAD_TOP: 3, FONT_HEADER_PAD_BOTTOM: 1, FONT_FOOTER_PAD_TOP: 2, FONT_FOOTER_PAD_BOTTOM: 4, FONT_LIST_PAD_RIGHT: 30 }],
    [d.navigation, { SPACING: 9 }],
    [d.glyph, { FOOTER: 28, LIST: 26 }],
    [d.misc, { CONTENT_PADDING_TOP: 24 }],
    [d.list, { LIST_DEFAULT_GLYPH_PAD_RIGHT: 14, LIST_DEFAULT_BORDER_WIDTH: 1, LIST_FOCUS_BORDER_WIDTH: 4 }],
    [d.image_list, { IMAGE_LIST_RADIUS: 20 }],
    [g, { CELL_WIDTH: 120, CELL_HEIGHT: 120, COLUMN_WIDTH: 140, ROW_HEIGHT: 140, CELL_BORDER_WIDTH: 5, CELL_TEXT_PADDING_BOTTOM: 11, CELL_TEXT_PADDING_SIDE: 7 }],
    [g, { CURRENT_ITEM_LABEL_WIDTH: 300, CURRENT_ITEM_LABEL_HEIGHT: 50, CURRENT_ITEM_LABEL_RADIUS: 9, CURRENT_ITEM_LABEL_BORDER_WIDTH: 3 }],
    [g, { CURRENT_ITEM_LABEL_TEXT_PADDING_LEFT: 15, CURRENT_ITEM_LABEL_TEXT_PADDING_RIGHT: 16, CURRENT_ITEM_LABEL_TEXT_PADDING_TOP: 2, CURRENT_ITEM_LABEL_TEXT_PADDING_BOTTOM: 3 }],
  ];
  for (const [sec, want] of expect) for (const [k, v] of Object.entries(want)) assert.equal(sec[k], String(v), k);
  // Offsets move the auto layout: the 4 columns of 140 px are centred, then moved.
  assert.equal(g.LOCATION_X, String(Math.floor((640 - 4 * 140) / 2) + 10));
  const auto = parseIni(schemeFiles({ launcher: { layout: 'grid', labels: 'current' } })['640x480/scheme/muxlaunch.ini']).grid;
  assert.equal(Number(g.CURRENT_ITEM_LABEL_OFFSET_Y), Number(auto.CURRENT_ITEM_LABEL_OFFSET_Y) - 4);
  assert.equal(Number(g.CURRENT_ITEM_LABEL_OFFSET_X), Number(auto.CURRENT_ITEM_LABEL_OFFSET_X) + 12);
});

test('geometry left on auto keeps the layout, and old files load', async () => {
  for (const f of ['1-paper', '2-mustard', '3-noir', '4-rail']) {
    const old = JSON.parse(await readFile(join(root, 'web', 'variants', `${f}.json`), 'utf8'));
    delete old.geo;
    const t = normalize(old);
    assert.equal(t.geo.counterRadius, null);
    assert.equal(t.geo.cellSize, null);
  }
  const t = normalize({ geo: { counterRadius: null, cellSize: '', counterPad: 999, counterAlign: 'middle', labelOffsetX: -9999 } });
  assert.equal(t.geo.counterRadius, null);
  assert.equal(t.geo.cellSize, null);
  assert.equal(t.geo.counterPad, 24);
  assert.equal(t.geo.counterAlign, 'right');
  assert.equal(t.geo.labelOffsetX, -320);
  // Auto counter values are the ones the builder used before.
  const d = parseIni(schemeFiles({ list: { radius: 6 }, header: { height: 40 } })['640x480/scheme/default.ini']);
  assert.equal(d.counter.COUNTER_RADIUS, '6');
  assert.equal(d.counter.COUNTER_PADDING_TOP, '40');
});

test('exported archive carries the geometry in musth.json', async () => {
  const files = unzip(await exportTheme({ geo: { counterRadius: 12, listTop: 8 } }));
  const saved = JSON.parse(files.get('musth.json').toString());
  assert.equal(saved.geo.counterRadius, 12);
  assert.equal(saved.geo.listTop, 8);
});

import { GLYPHS } from '../web/glyphs.js';
import { ICON_KEYS } from '../web/scheme.js';
import { execFileSync } from 'node:child_process';

test('an icon for a screen the preview does not show ships under the looked-up name', async () => {
  assert.ok(GLYPHS.muxtweakgen.some(([n]) => n === 'brightness'));
  const files = unzip(await exportTheme({ icons: { custom: { 'muxtweakgen/brightness': PNG_1PX, 'muxretro/option': SVG_URL } } }, {}, { acceptOwnIcons: true }));
  assert.equal(files.get('glyph/muxtweakgen/brightness.png').readUInt32BE(0), 0x89504e47);
  assert.match(files.get('glyph/muxretro/option.svg').toString(), /<rect width="24"/);
  // Names the frontend never looks up are dropped.
  assert.deepEqual(Object.keys(normalize({ icons: { custom: { 'muxtweakgen/nope': PNG_1PX } } }).icons.custom), []);
});

test('glyph list: musth-drawn icons and every source-found name are included', () => {
  for (const [group, icons] of Object.entries(ICONS)) {
    for (const name of Object.keys(icons)) {
      if (group === 'header' && name.startsWith('capacity_')) continue;
      assert.ok(ICON_KEYS.has(`${group}/${name}`), `${group}/${name}`);
    }
  }
  let source = 0;
  for (const [group, names] of Object.entries(GLYPHS)) {
    for (const [name, found] of names) {
      assert.match(found, /^s?y?$/);
      if (found.includes('s')) source++;
      if (!(group === 'header' && name.startsWith('capacity_'))) assert.ok(ICON_KEYS.has(`${group}/${name}`));
    }
  }
  assert.ok(source > 400, `${source} names from the source scan`);
});

// With MUSTH_FRONTEND (a 2606.0_Andromeda frontend checkout) and
// MUSTH_SYSTEM_GLYPHS (the system icon file list) set, web/glyphs.js must be
// exactly what tools/glyph_names.py generates.
test('web/glyphs.js is what tools/glyph_names.py generates', { skip: !process.env.MUSTH_FRONTEND }, async () => {
  const out = execFileSync('python3', [join(root, 'tools', 'glyph_names.py'), process.env.MUSTH_FRONTEND, process.env.MUSTH_SYSTEM_GLYPHS], { encoding: 'utf8' });
  assert.equal(out, await readFile(join(root, 'web', 'glyphs.js'), 'utf8'));
});

import { hintPositions } from '../web/render.js';

test('overlay geometry reaches its keys', () => {
  const geo = { msgRadius: 6, msgPadTop: 11, msgPadBottom: 12, helpRadius: 7, dlgRadius: 8, dlgSelRadius: 3, barWidth: 400, barHeight: 30, barY: 50, barRadius: 9, barProgressWidth: 300, barProgressHeight: 5, barProgressRadius: 2, oskRadius: 4, oskKeyRadius: 1, loadY: -20, chargeY: 30 };
  const d = parseIni(schemeFiles({ geo })['640x480/scheme/default.ini']);
  const want = {
    notification: { MSG_RADIUS: 6 }, font: { FONT_MESSAGE_PAD_TOP: 11, FONT_MESSAGE_PAD_BOTTOM: 12 }, help: { HELP_RADIUS: 7 },
    dialogue: { DIALOGUE_RADIUS_MAIN: 8, DIALOGUE_RADIUS_SELECTED: 3 },
    bar: { BAR_WIDTH: 400, BAR_HEIGHT: 30, BAR_Y_POS: 50, BAR_RADIUS: 9, BAR_PROGRESS_WIDTH: 300, BAR_PROGRESS_HEIGHT: 5, BAR_PROGRESS_RADIUS: 2 },
    keyboard: { OSK_RADIUS: 4, OSK_ITEM_RADIUS: 1 }, verbose: { VERBOSE_BOOT_Y_POS: -20 }, charging: { CHARGER_Y_POS: 30 },
  };
  for (const [sec, keys] of Object.entries(want)) for (const [k, v] of Object.entries(keys)) assert.equal(d[sec][k], String(v), k);
  // Defaults are the frontend's own: a 615 x 42 bar 384 px from the top.
  const def = parseIni(schemeFiles({})['640x480/scheme/default.ini']);
  assert.deepEqual([def.bar.BAR_WIDTH, def.bar.BAR_HEIGHT, def.bar.BAR_Y_POS, def.bar.BAR_PROGRESS_WIDTH], ['615', '42', '384', '550']);
});

test('each variant has its own overlay look', async () => {
  const looks = new Set();
  const vs = await variants();
  for (const { file, theme } of vs) {
    const t = normalize(theme);
    const d = parseIni(schemeFiles(t)['640x480/scheme/default.ini']);
    looks.add(JSON.stringify([d.notification, d.help, d.dialogue, d.bar, d.keyboard]));
    // The windows take the variant's own colours, never the stock ones.
    const windows = Object.keys(SLOTS).filter((k) => /^(msg|help|dlg|bar|osk)\./.test(k) && !SLOTS[k].alpha);
    for (const k of windows) assert.ok(theme.links[k] !== undefined || theme.overrides[k] !== undefined, `${file}: ${k}`);
  }
  assert.equal(looks.size, vs.length);
});

test('footer hints: spacing sits around each hint, icon to text is a fixed 6 px', () => {
  const t = normalize({ footer: { hints: 'left' }, geo: { hintSpacing: 20 } });
  const [a, b] = hintPositions(t, 30, [50, 40]);
  assert.equal(a.glyphX, 12 + 20); // the bar's fixed 12 px, then SPACING
  assert.equal(a.textX, a.glyphX + 30 + 6);
  assert.equal(b.glyphX, a.end + 20 + 20); // SPACING after the text and before the next icon
  const r = hintPositions(normalize({ footer: { hints: 'right' }, geo: { hintSpacing: 20 } }), 30, [50, 40]);
  assert.equal(r[1].end, 640 - 12 - 20);
});

test('text placement: alignment and padding keys reach the scheme', () => {
  const ini = (g, extra = {}) => parseIni(schemeFiles({ geo: g, ...extra })['640x480/scheme/default.ini']);
  for (const [a, v] of [['left', '1'], ['center', '2'], ['right', '3']]) assert.equal(ini({ titleAlign: a }).header.HEADER_TEXT_ALIGN, v, a);
  assert.equal(ini({}).header.HEADER_TEXT_ALIGN, '2'); // centred unless changed
  assert.equal(ini({ listTextPadTop: 5 }).font.FONT_LIST_PAD_TOP, '5');
  assert.equal(ini({ listTextPadTop: 5 }).font.FONT_LIST_PAD_BOTTOM, '0');
  for (const [h, v] of [['left', '0'], ['center', '1'], ['right', '2'], ['around', '3'], ['between', '4'], ['evenly', '5']]) {
    assert.equal(ini({}, { footer: { hints: h } }).navigation.ALIGNMENT, v, h);
  }
  // Out-of-range choices fall back to the default.
  const n = normalize({ geo: { titleAlign: 'middle', listAlign: 7, labelTextAlign: 'up' } });
  assert.deepEqual([n.geo.titleAlign, n.geo.listAlign, n.geo.labelTextAlign], ['center', 'left', null]);
});

test('content list alignment is written only for the content list screens', () => {
  const files = schemeFiles({ geo: { listAlign: 'center' } });
  const d = parseIni(files['640x480/scheme/default.ini']);
  assert.equal(d.misc.CONTENT_ALIGNMENT, '0');
  assert.equal(d.misc.CONTENT_SIZE_TO_CONTENT, '0');
  for (const m of ['muxplore', 'muxhistory', 'muxcollect']) {
    const e = parseIni(files[`640x480/scheme/${m}.ini`]);
    assert.equal(e.misc.CONTENT_SIZE_TO_CONTENT, '1', m);
    assert.equal(e.misc.CONTENT_ALIGNMENT, '1', m);
  }
  assert.equal(parseIni(schemeFiles({ geo: { listAlign: 'right' } })['640x480/scheme/muxplore.ini']).misc.CONTENT_ALIGNMENT, '2');
  const left = parseIni(schemeFiles({})['640x480/scheme/muxplore.ini']);
  assert.equal(left.misc.CONTENT_ALIGNMENT, undefined);
  assert.equal(left.misc.CONTENT_SIZE_TO_CONTENT, undefined);
});

test('name label text alignment: auto follows the layout, a choice overrides it', () => {
  const label = (lay, a) => parseIni(schemeFiles({ launcher: { layout: lay, labels: 'current' }, geo: { labelTextAlign: a } })['640x480/scheme/muxlaunch.ini']).grid.CURRENT_ITEM_LABEL_TEXT_ALIGNMENT;
  assert.equal(label('grid', null), '2');
  assert.equal(label('rail', null), '1');
  assert.equal(label('grid', 'right'), '3');
  assert.equal(label('rail', 'center'), '2');
});

test('footer hints spread evenly: every icon and every text is its own flex child', () => {
  const t = normalize({ footer: { hints: 'evenly' }, geo: { hintSpacing: 0 } });
  const [a, b] = hintPositions(t, 30, [50, 40]);
  // Children: 36, 50, 36, 40 = 162 px; 478 px shared by five gaps.
  const gap = (640 - 162) / 5;
  assert.equal(a.glyphX, Math.floor(gap));
  assert.equal(a.textX, Math.floor(gap + 36 + gap));
  assert.equal(b.textX, Math.floor(4 * gap + 36 + 50 + 36));
});

test('named colours: links resolve to plain values at export and follow changes', async () => {
  const { addColor, setColor, renameColor, removeColor, linkSlot, ownSlot, slotsUsing } = await import('../web/scheme.js');
  let t = addColor(normalize({}), 'Sky', '#3399ff');
  const sky = t.colors[t.colors.length - 1].id;
  for (const id of ['item.text', 'msg.border', 'header.bar']) t = linkSlot(t, id, sky);
  const keys = () => {
    const d = parseIni(schemeFiles(t)['640x480/scheme/default.ini']);
    return [d.list.LIST_DEFAULT_TEXT, d.notification.MSG_BORDER, d.header.HEADER_BACKGROUND];
  };
  assert.deepEqual(keys(), ['3399FF', '3399FF', '3399FF']);
  t = setColor(t, sky, '#123456');
  assert.deepEqual(keys(), ['123456', '123456', '123456']);
  // Renaming keeps the links; an own colour stays put.
  t = renameColor(t, sky, 'Deep sky');
  t = ownSlot(t, 'msg.border', '#ff0000');
  assert.equal(t.colors.find((c) => c.id === sky).name, 'Deep sky');
  assert.deepEqual(slotsUsing(t, sky).sort(), ['header.bar', 'item.text']);
  t = setColor(t, sky, '#00ff00');
  assert.deepEqual(keys(), ['00FF00', 'FF0000', '00FF00']);
  // Removing it leaves those parts with the colour they had, as their own.
  t = removeColor(t, sky);
  assert.equal(t.colors.some((c) => c.id === sky), false);
  assert.deepEqual(keys(), ['00FF00', 'FF0000', '00FF00']);
  assert.equal(t.overrides['item.text'], '#00ff00');
  assert.equal(t.links['item.text'], undefined);
  // The saved theme reloads to the same thing.
  assert.deepEqual(normalize(JSON.parse(JSON.stringify(t))), t);
});

test('variants ship their own named colours and use them', async () => {
  const lists = new Set();
  for (const f of ['1-paper', '2-mustard', '3-noir', '4-rail']) {
    const raw = JSON.parse(await readFile(join(root, 'web', 'variants', `${f}.json`), 'utf8'));
    assert.ok(Array.isArray(raw.colors) && raw.colors.length >= 5, f);
    const t = normalize(raw);
    for (const c of t.colors) assert.ok(Object.values(t.links).includes(c.id), `${f}: ${c.name} is used`);
    lists.add(t.colors.map((c) => c.name).join());
  }
  assert.equal(lists.size, 4);
});

test('every colour slot belongs to a part the preview draws', async () => {
  const src = await readFile(join(root, 'web', 'render.js'), 'utf8');
  const drawn = new Set([...src.matchAll(/hit\(\s*(?:focused \? '(\w+)' : '(\w+)'|'(\w+)')/g)].flatMap((m) => m.slice(1).filter(Boolean)));
  for (const k of ["'ovLoading'", "'ovCharging'"]) assert.ok(src.includes(k));
  drawn.add('ovLoading').add('ovCharging').add('ovProgress');
  // The picture menu's layers are drawn from scene operations, each with its part.
  const { sceneOps, TEMPLATES } = await import('../web/scene.js');
  for (const template of Object.keys(TEMPLATES)) {
    const t = normalize({ launcher: { layout: 'pictures' }, menu: { template } });
    for (const o of sceneOps(t, 0, (sl) => col(t, sl))) drawn.add(o.part);
  }
  drawn.add('picImage');
  // Decoration layers too, from their operations.
  const { decorOps, DECOR } = await import('../web/scene.js');
  const allOn = Object.fromEntries(DECOR.map((l) => [l.role, { ...l.props, on: true }]));
  for (const o of decorOps(allOn, (sl) => '#000000', { hh: 44, fh: 44 })) drawn.add(o.part);
  // Boot, charge, reboot and shutdown pictures, from theirs.
  const { splashOps } = await import('../web/scene.js');
  for (const o of splashOps({ caption: { text: 'x', size: 20, y: 280, align: 'center' } }, () => '#000000', 'Name')) drawn.add(o.part);
  const missing = [...new Set(Object.values(SLOTS).map((s) => s.part))].filter((p) => !drawn.has(p));
  assert.deepEqual(missing, []);
});

test('passcode and terminal geometry reach their keys', () => {
  const ini = (g, o = {}) => parseIni(schemeFiles({ geo: g, overrides: o })['640x480/scheme/default.ini']);
  const d = ini({ rollRadius: 6, rollSelectRadius: 9, rollBorderRadius: 40, terminalSize: 20 }, { 'roll.fillAlpha': 100, 'roll.borderAlpha': 0 });
  assert.deepEqual([d.roll.ROLL_RADIUS, d.roll.ROLL_SELECT_RADIUS, d.roll.ROLL_BORDER_RADIUS, d.roll.ROLL_BACKGROUND_ALPHA, d.roll.ROLL_BORDER_ALPHA, d.terminal.FONT_SIZE], ['6', '9', '40', '100', '0', '20']);
  // Left on auto they keep the values musth wrote before.
  const a = ini({});
  assert.deepEqual([a.roll.ROLL_RADIUS, a.roll.ROLL_SELECT_RADIUS, a.roll.ROLL_BORDER_RADIUS, a.terminal.FONT_SIZE], ['8', '8', '8', '15']);
});

// ---------------------------------------------------------------- page maths

test('zoom: steps are whole numbers above 100% and stay in range', async () => {
  const Z = await import('../web/zoom.js');
  assert.deepEqual([Z.step(1, 1), Z.step(2, 1), Z.step(3, 1), Z.step(1.76, 1), Z.step(1.76, -1)], [2, 3, 4, 2, 1]);
  assert.equal(Z.step(8, 1), 8);
  assert.equal(Z.step(0.25, -1), 0.25);
  assert.equal(Z.fit(1280, 960), 2);
  assert.equal(Z.fit(700, 500), 1, 'one device pixel per CSS pixel: whole steps only');
  assert.equal(Z.fit(1126, 845, 640, 480, 2), 1.5, 'HiDPI: 3 device pixels per console pixel');
  assert.equal(Z.fit(500, 400, 640, 480, 2), Math.min(500 / 640, 400 / 480), 'below 100% unchanged');
});

test('zoom: the bitmap pixel under the pointer stays put', async () => {
  const Z = await import('../web/zoom.js');
  // A centred 640x480 bitmap in a 1000x800 view, then zoomed about a point.
  const view = { w: 1000, h: 800 };
  const layout = (z, scroll) => {
    const w = 640 * z + 48;
    const h = 480 * z + 48;
    const left = Math.max(0, (view.w - w) / 2) + 24 - scroll.l;
    const top = Math.max(0, (view.h - h) / 2) + 24 - scroll.t;
    return { left, top };
  };
  for (const [z0, z1] of [[1, 2], [2, 3], [3, 4], [4, 2], [0.5, 1]]) {
    const scroll = { l: 100 * (z0 > 1 ? 1 : 0), t: 50 * (z0 > 1 ? 1 : 0) };
    const before = layout(z0, scroll);
    const px = { x: 400, y: 300 };
    const pOld = Z.toBitmap(px.x, px.y, before, z0);
    const after = layout(z1, scroll);
    const s = Z.anchoredScroll({ scrollLeft: scroll.l, scrollTop: scroll.t, before, after, z0, z1, clientX: px.x, clientY: px.y });
    const settled = layout(z1, { l: s.scrollLeft, t: s.scrollTop });
    const pNew = Z.toBitmap(px.x, px.y, settled, z1);
    assert.ok(Math.abs(pNew.x - pOld.x) < 1e-9 && Math.abs(pNew.y - pOld.y) < 1e-9, `${z0} -> ${z1}`);
  }
});

test('zoom: a click selects the part under the pointer at 50, 100, 200 and 400%', async () => {
  const Z = await import('../web/zoom.js');
  const regions = [
    { id: 'background', x: 0, y: 0, w: 640, h: 480 },
    { id: 'header', x: 0, y: 0, w: 640, h: 44 },
    { id: 'item', x: 0, y: 100, w: 640, h: 50 },
    { id: 'icon', x: 20, y: 110, w: 30, h: 30 },
  ];
  for (const z of [0.5, 1, 2, 4]) {
    const origin = { left: 37, top: 91 };
    const at = (x, y) => {
      const s = Z.toScreen(x, y, origin, z);
      const b = Z.toBitmap(s.x, s.y, origin, z);
      return Z.hit(regions, b.x, b.y)?.id;
    };
    assert.equal(at(35, 125), 'icon', `icon at ${z}`);
    assert.equal(at(300, 125), 'item', `item at ${z}`);
    assert.equal(at(300, 20), 'header', `header at ${z}`);
    assert.equal(at(300, 300), 'background', `background at ${z}`);
    assert.equal(at(51, 125), 'item', `just right of the icon at ${z}`);
  }
});

test('undo covers every kind of change to the theme', async () => {
  const { createHistory } = await import('../web/history.js');
  const S = await import('../web/scheme.js');
  let clock = 0;
  const h = createHistory(S.normalize({}), { now: () => (clock += 1000) });
  const steps = [
    ['a setting', (t) => S.normalize({ ...t, list: { ...t.list, radius: 20 } })],
    ['a part colour', (t) => S.ownSlot(t, 'item.text', '#123456')],
    ['a link to a named colour', (t) => S.linkSlot(t, 'msg.border', 'accent')],
    ['adding a named colour', (t) => S.addColor(t, 'Sky', '#3399ff')],
    ['renaming it', (t) => S.renameColor(t, t.colors[t.colors.length - 1].id, 'Deep sky')],
    ['changing it', (t) => S.setColor(t, t.colors[t.colors.length - 1].id, '#000033')],
    ['removing it', (t) => S.removeColor(t, t.colors[t.colors.length - 1].id)],
    ['an icon', (t) => S.normalize({ ...t, icons: { ...t.icons, custom: { 'muxlaunch/explore': 'data:image/png;base64,iVBORw0KGgo=' } } })],
    ['the wallpaper picture', (t) => S.normalize({ ...t, wallpaper: { ...t.wallpaper, mode: 'image', image: 'data:image/png;base64,iVBORw0KGgo=' } })],
    ['geometry', (t) => S.normalize({ ...t, geo: { ...t.geo, msgRadius: 7 } })],
    ['the name', (t) => S.normalize({ ...t, name: 'Changed' })],
  ];
  const seen = [h.present];
  for (const [, f] of steps) seen.push(h.commit(f(h.present)));
  for (let i = steps.length; i > 0; i--) {
    assert.deepEqual(h.undo(), seen[i - 1], `undo ${steps[i - 1][0]}`);
  }
  assert.equal(h.canUndo, false);
  for (let i = 1; i <= steps.length; i++) assert.deepEqual(h.redo(), seen[i], `redo ${steps[i - 1][0]}`);
  // A slider dragged in one go is one step.
  const g = createHistory(1, { now: () => 0 });
  g.commit(2, 'list.radius');
  g.commit(3, 'list.radius');
  g.commit(4, 'list.radius');
  assert.equal(g.undo(), 1);
  // A new edit after undo drops the redo steps.
  g.redo();
  g.undo();
  g.commit(9, 'other');
  assert.equal(g.canRedo, false);
});

test('reset a part puts back its colours, opacities, settings and icon', async () => {
  const S = await import('../web/scheme.js');
  const { partReset } = await import('../web/reset.js');
  const { EDITORS } = await import('../web/defs.js');
  const base = S.normalize(JSON.parse(await readFile(join(root, 'web', 'variants', '2-mustard.json'), 'utf8')));
  let t = S.ownSlot(base, 'dlg.title', '#ffffff');
  t = S.normalize({ ...t, overrides: { ...t.overrides, 'dlg.fillAlpha': 40 }, geo: { ...t.geo, dlgRadius: 60 } });
  const slots = Object.keys(S.SLOTS).filter((sid) => S.SLOTS[sid].part === 'ovDialog');
  const back = S.normalize(partReset(t, base, { slots, paths: EDITORS.ovDialog[1] }));
  assert.equal(S.col(back, 'dlg.title'), S.col(base, 'dlg.title'));
  assert.equal(back.links['dlg.title'], base.links['dlg.title']);
  assert.equal(S.col(back, 'dlg.fillAlpha'), S.col(base, 'dlg.fillAlpha'));
  assert.equal(back.geo.dlgRadius, base.geo.dlgRadius);
  // An icon goes back too, and other parts are left alone.
  const withIcon = S.normalize({ ...S.ownSlot(base, 'item.text', '#010203'), icons: { ...base.icons, custom: { 'muxlaunch/explore': 'data:image/png;base64,iVBORw0KGgo=' } } });
  const iconBack = S.normalize(partReset(withIcon, base, { slots: ['menuIcon.normal'], iconKey: 'muxlaunch/explore' }));
  assert.equal(iconBack.icons.custom['muxlaunch/explore'], undefined);
  assert.equal(S.col(iconBack, 'item.text'), '#010203');
});

test('the page loads everything by relative paths, so it works from a sub-path', async () => {
  const files = ['index.html', 'style.css', ...(await readdir(join(root, 'web'))).filter((n) => n.endsWith('.js')).sort(), 'classic/index.html', 'classic/app.js', 'classic/style.css'];
  const absolute = [
    /\bfrom\s+['"]\//, /\bimport\(\s*['"`]\//, /\bfetch\(\s*['"`]\//, /\b(src|href)\s*=\s*["']\//,
    /url\(\s*["']?\//, /['"`]\/api\//, /\.href\s*=\s*['"`]\//, /new URL\(\s*['"`]\//,
  ];
  for (const f of files) {
    const text = await readFile(join(root, 'web', f), 'utf8');
    for (const re of absolute) assert.doesNotMatch(text, re, `${f}: ${re}`);
  }
  // The variants the page lists are the files that are there.
  const listed = JSON.parse(await readFile(join(root, 'web', 'variants', 'index.json'), 'utf8'));
  const present = (await readdir(join(root, 'web', 'variants'))).filter((n) => n.endsWith('.json') && n !== 'index.json').sort();
  assert.deepEqual(listed, present);
});

test('the scaled list font is renamed: no reserved font name, valid checksums, same glyphs', async () => {
  const { readNames, checksumsValid } = await import('../web/ttf.js');
  const { FONTS } = await import('../web/fonts.js');
  for (const f of FONTS) {
    const dir = join(root, 'web', 'fonts', f.id);
    const bytes = new Uint8Array(await readFile(join(dir, f.file)));
    const licence = await readFile(join(dir, 'OFL.txt'), 'utf8');
    // Reserved names as the licence states them, plus the font's own family.
    const reserved = [];
    const m = licence.match(/Reserved Font Names?\s+(.+?)(?:\.\s|\.$|\n\n)/s);
    if (m) for (const q of m[1].matchAll(/['"‘’“”]?([A-Z][A-Za-z ]+?)['"‘’“”]?(?:,| and |$)/g)) reserved.push(q[1].trim());
    const own = readNames(bytes).find((r) => r.nameID === 1 && r.platformID === 3).text;
    reserved.push(own);
    const files = unzip(await exportTheme({ font: { id: f.id, list: 26 } }));
    const panel = new Uint8Array(files.get('font/panel/default.ttf'));
    assert.ok(checksumsValid(panel), `${f.id}: checksums`);
    const names = readNames(panel);
    for (const r of names.filter((x) => [1, 3, 4, 6, 16, 17, 18, 21, 22].includes(x.nameID))) {
      for (const word of reserved) assert.ok(!r.text.toLowerCase().includes(word.toLowerCase()), `${f.id}: name ${r.nameID} "${r.text}" keeps "${word}"`);
    }
    assert.ok(names.some((r) => r.nameID === 1 && r.text.startsWith('musth panel')), f.id);
    // Only the name and head tables differ from the original.
    assert.equal(panel.length - bytes.length < 4096, true);
    const credits = files.get('credits.txt').toString();
    assert.match(credits, new RegExp(`modified copy of ${f.name}`));
    // The unscaled copies keep the font as it is.
    assert.ok(files.get('font/default.ttf').equals(Buffer.from(bytes)));
  }
  assert.ok(['Lato', 'Varela', 'Varela Round'].every((n) => n), 'reserved names exist');
});

test('has changes: set by edits, cleared by load, open or save, and by undo back', async () => {
  const { createHistory } = await import('../web/history.js');
  const h = createHistory('a', { now: () => 0 });
  assert.equal(h.dirty, false);
  h.commit('b');
  assert.equal(h.dirty, true);
  h.markClean(); // saved
  assert.equal(h.dirty, false);
  h.commit('c', 'x');
  assert.equal(h.dirty, true);
  h.undo();
  assert.equal(h.dirty, false, 'undo back to the saved theme');
  h.redo();
  assert.equal(h.dirty, true);
  h.reset('d', true); // a reload that kept unsaved changes
  assert.equal(h.dirty, true);
  h.reset('e');
  assert.equal(h.dirty, false);
});

test('switching variants or opening a file asks only when there are changes; Cancel keeps the theme', async () => {
  const { confirmDiscard } = await import('../web/discard.js');
  let asked = 0;
  const no = async () => (asked++, false);
  const yes = async () => (asked++, true);
  assert.equal(await confirmDiscard({ dirty: false, ask: no, what: 'Paper', loading: 'Starting from Noir' }), true);
  assert.equal(asked, 0);
  assert.equal(await confirmDiscard({ dirty: true, ask: no, what: 'Paper', loading: 'Starting from Noir' }), false);
  assert.equal(await confirmDiscard({ dirty: true, ask: yes, what: 'Paper', loading: 'Opening a file' }), true);
  let seen;
  await confirmDiscard({ dirty: true, ask: async (q) => ((seen = q), false), what: 'My theme', loading: 'Starting from Rail' });
  assert.match(seen.text, /Starting from Rail replaces “My theme”/);
  assert.match(seen.text, /lost/);
  assert.equal(seen.discard, 'Discard changes');
});

test('windows are offered only over screens the console shows them on', async () => {
  const { overlayAllowed } = await import('../web/defs.js');
  assert.equal(overlayAllowed('keyboard', 'passcode'), false);
  assert.equal(overlayAllowed('keyboard', 'settings'), true);
  assert.equal(overlayAllowed('dialog', 'passcode'), false);
  assert.equal(overlayAllowed('help', 'passcode'), false);
  assert.equal(overlayAllowed('progress', 'main'), false);
  for (const o of ['message', 'volume', 'brightness', 'loading', 'charging', 'terminal', 'video', 'none']) assert.equal(overlayAllowed(o, 'passcode'), true, o);
});

test('edits share media between undo steps instead of copying them', async () => {
  const S = await import('../web/scheme.js');
  const { setPath } = await import('../web/defs.js');
  const { createHistory } = await import('../web/history.js');
  const video = 'data:video/mp4;base64,' + 'A'.repeat(16 * 1024 * 1024);
  let t = S.normalize({ wallpaper: { motion: { kind: 'video', video } } });
  assert.equal(t.wallpaper.motion.video.length, video.length);
  const h = createHistory(t, { now: () => 0 });
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 40; i++) {
    const next = S.copy(h.present); // what the page does for every edit
    setPath(next, 'list.radius', i % 30);
    h.commit(S.normalize(next));
  }
  const grown = process.memoryUsage().heapUsed - before;
  // JSON copies kept 40 x 16 MB (about 670 MB); shared strings keep a few MB.
  assert.ok(grown < 150 * 1024 * 1024, `heap grew by ${Math.round(grown / 1048576)} MB`);
  assert.equal(h.present.wallpaper.motion.video.length, video.length);
});

test('undo history is bounded by the size of new media as well as by steps', async () => {
  const { createHistory } = await import('../web/history.js');
  const h = createHistory({ v: 0, media: 'x' }, { now: () => 0, cost: (a, b) => (a.media === b.media ? 1000 : b.media.length), maxCost: 50_000_000 });
  for (let i = 1; i <= 40; i++) h.commit({ v: i, media: String(i).padEnd(5_000_000, '.') });
  assert.ok(h.steps <= 10 && h.steps >= 9, `steps kept: ${h.steps}`);
  for (let i = 0; i < 100; i++) h.commit({ v: 100 + i, media: h.present.media });
  assert.ok(h.steps > 50, 'plain edits after that still have undo');
});

test('an opened file cannot bring in a wallpaper or icon the page would not make', async () => {
  const S = await import('../web/scheme.js');
  for (const image of ['https://example.com/pixel.png', 'x', 'data:image/svg+xml;base64,PHN2Zy8+', 'javascript:alert(1)']) {
    assert.equal(S.normalize({ wallpaper: { mode: 'image', image } }).wallpaper.image, '', image);
  }
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(S.normalize({ wallpaper: { mode: 'image', image: png } }).wallpaper.image, png);
  const svg = (s) => 'data:image/svg+xml;base64,' + Buffer.from(s).toString('base64');
  const good = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M1 1h22"/><use href="#a"/></svg>');
  const bad = [
    '<svg viewBox="0 0 1 1"><script>alert(1)</script></svg>',
    '<svg viewBox="0 0 1 1"><image href="http://example.com/x.png"/></svg>',
    '<svg viewBox="0 0 1 1" onload="alert(1)"><path d="M0 0"/></svg>',
    '<svg viewBox="0 0 1 1"><path style="fill:url(http://x/y)" d="M0 0"/></svg>',
    '<!DOCTYPE svg [<!ENTITY a "b">]><svg viewBox="0 0 1 1"/>',
    '<svg viewBox="0 0 1 1"><text>hi</text></svg>',
  ].map(svg);
  const t = S.normalize({ icons: { custom: { 'muxlaunch/explore': good, ...Object.fromEntries(bad.map((b, i) => [['muxlaunch/apps', 'muxlaunch/info', 'muxlaunch/history', 'muxlaunch/config', 'muxlaunch/reboot', 'muxlaunch/shutdown'][i], b])) } } });
  assert.deepEqual(Object.keys(t.icons.custom), ['muxlaunch/explore']);
  // Names are one printable line (name.txt, credits.txt).
  assert.equal(S.normalize({ name: 'Two\nlines\u0000here' }).name, 'Two lines here');
  // Only real slot ids survive in overrides.
  assert.equal(Object.hasOwn(S.normalize({ overrides: { toString: '#ffffff', constructor: '#000000' } }).overrides, 'toString'), false);
});

// What the 2606.0 frontend does with the exported files when its own Glyph
// Sizes setting is left at Default (common/ui/glyph.c resolve_glyph_size and
// glyph_explicit_px, common/display/theme.c for the row height): a [glyph]
// value above 0 is the size in pixels, 0 means 3/4 of the list row (list and
// footer icons) or the header height (header icons). Worked out from the
// archive alone, so a change that makes the console draw icons at another
// size than the preview fails here.
function consoleGlyphPx(files) {
  const base = parseIni(files.get('640x480/scheme/default.ini').toString('utf8'));
  const launch = parseIni(files.get('640x480/scheme/muxlaunch.ini').toString('utf8'));
  const merged = (sec) => ({ ...(base[sec] || {}), ...(launch[sec] || {}) });
  const misc = merged('misc');
  const glyph = merged('glyph');
  const num = (v) => Number.parseInt(v, 10);
  const count = Math.max(1, num(misc.CONTENT_ITEM_COUNT));
  const panel = num(misc.CONTENT_ITEM_HEIGHT) > 0 ? num(misc.CONTENT_ITEM_HEIGHT) + 2 : Math.floor(num(misc.CONTENT_HEIGHT) / count);
  const itemH = panel - 2;
  const pick = (v, auto) => (num(v) > 0 ? num(v) : auto);
  return {
    list: pick(glyph.LIST, Math.floor((itemH * 3) / 4)),
    footer: pick(glyph.FOOTER, Math.floor((itemH * 3) / 4)),
    header: pick(glyph.HEADER, num(merged('header').HEADER_HEIGHT)),
    grid: num(glyph.GRID),
  };
}

function svgSize(text) {
  const tag = text.match(/<svg\b[^>]*>/)[0];
  const attr = (n) => (tag.match(new RegExp(`\\s${n}="([^"]+)"`)) || [])[1];
  const vb = attr('viewBox');
  return { w: Number.parseFloat(attr('width')), h: Number.parseFloat(attr('height')), viewBox: vb };
}

test('the console draws every exported icon at the size the preview draws', async () => {
  const own = {
    icons: { custom: {
      'muxlaunch/history': 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path d="M1 1h14v14H1z"/></svg>').toString('base64'),
      'footer/a': PNG_1PX,
    } },
  };
  const cases = [...(await variants()).map((v) => [v.file, v.theme]), ['own icons', own], ['explicit sizes', { geo: { listIconSize: 20, hintIconSize: 18, headerIconSize: 28 } }], ['Bootstrap Icons', { icons: { set: 'bootstrap' }, geo: { headerIconSize: 32 } }]];
  for (const [name, theme] of cases) {
    const t = normalize(theme);
    const L = layout(t);
    const files = unzip(await exportAny(theme));
    const px = consoleGlyphPx(files);
    if (t.list.glyphs) assert.equal(px.list, L.list.glyphSize, `${name}: list and main menu icons`);
    assert.equal(px.footer, L.hint.iconPx, `${name}: footer icons`);
    assert.equal(px.header, L.header.glyph, `${name}: header icons`);
    if (L.grid) assert.equal(px.grid, L.grid.iconPx, `${name}: grid icons`);
    // Every SVG glyph must scale: a viewBox, or a width and height the
    // frontend can scale from.
    for (const [path, data] of files) {
      if (!/^glyph\/.*\.svg$|^640x480\/image\/grid\/.*\.svg$/.test(path)) continue;
      const s = svgSize(data.toString('utf8'));
      assert.ok(s.viewBox || (s.w > 0 && s.h > 0), `${name}: ${path} has neither a viewBox nor a size`);
    }
  }
});

test('a console Glyph Sizes setting that differs from the theme is named, one that matches is not', async () => {
  const { glyphWarning } = await import('../web/console.js');
  const { themeGlyphSizes } = await import('../web/scheme.js');
  const own = themeGlyphSizes(normalize({}));
  // Measured on the console on 2026-12-24: list 12, header Auto, footer Native, grid Auto.
  const text = glyphWarning({ list: 16, header: 0, footer: -1, grid: 28 }, own);
  assert.match(text, /list icons 16 px/);
  assert.match(text, /footer icons Native/);
  assert.doesNotMatch(text, /header icons/, 'Auto is what this theme asks for anyway');
  assert.match(text, /Configuration › Customisation › Glyph Sizes back to Default/);
  assert.equal(glyphWarning({}, own), '');
  assert.equal(glyphWarning({ list: own.list }, own), '');
});

test('stored page state is untrusted input: tampered values keep their defaults and never throw', async () => {
  const { readSaved } = await import('../web/saved.js');
  const good = JSON.stringify({ theme: { name: 'Mine' }, screen: 'content', overlay: 'help', focus: { main: 2 }, preview: { showTitle: true }, ui: { zoom: 2, open: { 'left:Screens': false }, group: 'Lists' }, dirty: true, baseName: 'Paper' });
  const g = readSaved(good, { overlays: ['none', 'help'] });
  assert.equal(g.theme.name, 'Mine');
  assert.deepEqual([g.screen, g.overlay, g.focus.main, g.preview.showTitle, g.ui.zoom, g.ui.group, g.dirty, g.baseName], ['content', 'help', 2, true, 2, 'Lists', true, 'Paper']);
  // Every key tampered: wrong types, huge values, prototype keys, scripts.
  const bad = [
    'not json', 'null', '[]', '42', '"x"',
    JSON.stringify({ theme: 'x', screen: 'admin', overlay: '<img>', focus: { main: 1e9, content: -1, settings: 'a', __proto__: { x: 1 } }, preview: { showTitle: 'yes' }, ui: { zoom: 1e9, open: [true], group: { a: 1 } }, dirty: 'true', baseName: { toString: 1 } }),
    JSON.stringify({ theme: { name: "'; reboot; '", colors: 'x', links: [], overrides: { 'item.text': 'red' }, geo: null, icons: { custom: { 'muxlaunch/explore': 'data:image/svg+xml;base64,PHNjcmlwdD4=' } } }, base: 7 }),
    JSON.stringify({ ui: { zoom: -1, open: { ['x'.repeat(500)]: true } } }),
  ];
  for (const raw of bad) {
    const s = readSaved(raw, { overlays: ['none', 'help'] });
    assert.ok(!s.screen && !s.overlay && !s.ui?.zoom && !s.ui?.group, raw.slice(0, 40));
    assert.deepEqual(s.focus || {}, {}, raw.slice(0, 40));
    if (s.theme) {
      // The name only ever reaches a console as a slug of safe characters.
      assert.match(slug(s.theme.name), /^[a-z0-9-]+$/);
      assert.deepEqual(s.theme.icons.custom, {}, 'a scripted SVG is dropped');
      assert.equal(typeof s.baseName, 'string');
    }
  }
});

test('the page carries a content security policy and loads nothing inline or from another origin', async () => {
  const html = await readFile(join(root, 'web', 'index.html'), 'utf8');
  const csp = (html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/) || [])[1];
  assert.ok(csp, 'CSP meta');
  const dirs = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  for (const k of ['default-src', 'script-src', 'style-src', 'font-src']) assert.deepEqual(dirs[k], ["'self'"], k);
  // The one other origin: the anonymous counting (web/counting.js), which
  // only sends from the published site.
  assert.deepEqual(dirs['connect-src'], ["'self'", 'https://stats.adz.pm']);
  assert.deepEqual(dirs['object-src'], ["'none'"]);
  assert.deepEqual(dirs['base-uri'], ["'none'"]);
  for (const [k, v] of Object.entries(dirs)) {
    assert.ok(!v.some((x) => (/^https?:|^\*|'unsafe-|^wss?:/.test(x) && !(k === 'connect-src' && x === 'https://stats.adz.pm'))), `${k}: ${v.join(' ')}`);
  }
  // No inline script, no inline handlers, no external origins in any page.
  const pages = ['index.html', 'classic/index.html'];
  for (const page of pages) {
    const text = await readFile(join(root, 'web', page), 'utf8');
    for (const m of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      assert.match(m[1], /\bsrc="/, `${page}: inline script`);
      assert.equal(m[2].trim(), '', `${page}: inline script body`);
    }
    assert.doesNotMatch(text, /\son[a-z]+\s*=/i, `${page}: inline event handler`);
    assert.doesNotMatch(text, /(src|href)="(https?:)?\/\//, `${page}: another origin`);
    assert.doesNotMatch(text, /\sstyle="/, `${page}: inline style attribute`);
  }
  // The scripts themselves fetch and import only by relative path.
  for (const f of (await readdir(join(root, 'web'))).filter((n) => n.endsWith('.js'))) {
    const src = await readFile(join(root, 'web', f), 'utf8');
    assert.doesNotMatch(src, /(fetch|import)\(\s*['"`](https?:)?\/\//, `${f}: loads from another origin`);
    assert.doesNotMatch(src, /\beval\(|new Function\(/, `${f}: evaluates strings`);
  }
});

test('nothing assumes the /musth/ path or a github.io host', async () => {
  for (const dir of ['web', 'web/classic']) {
    for (const f of (await readdir(join(root, dir))).filter((n) => /\.(js|html|json|css)$/.test(n))) {
      // Code only: comments may name the address the page is published at.
      const src = (await readFile(join(root, dir, f), 'utf8')).split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      assert.doesNotMatch(src, /github\.io|['"`(]\/musth\//, `${dir}/${f}`);
    }
  }
});
// ---------------------------------------------------------------- picture menu

// Focus moves of every D-pad pattern, from module/muxlaunch.c and
// common/ui/navigation/grid_nav.c (2606.0) with the axes swapped for types
// 1-5 (common/platform/input.c). Rows: from item 0..7; columns: the item the
// focus lands on for up, down, left, right.
const NAV_EXPECT = {
  // type 0: up/down walk the list and wrap; left/right do nothing.
  list: [[7, 1, 0, 0], [0, 2, 1, 1], [1, 3, 2, 2], [2, 4, 3, 3], [3, 5, 4, 4], [4, 6, 5, 5], [5, 7, 6, 6], [6, 0, 7, 7]],
  // type 1: left/right walk the list and wrap; up/down do nothing.
  row: [[0, 0, 7, 1], [1, 1, 0, 2], [2, 2, 1, 3], [3, 3, 2, 4], [4, 4, 3, 5], [5, 5, 4, 6], [6, 6, 5, 7], [7, 7, 6, 0]],
  // type 2: left/right walk the list; up/down jump half the items (4).
  grid: [[4, 4, 7, 1], [5, 5, 0, 2], [6, 6, 1, 3], [7, 7, 2, 4], [0, 0, 3, 5], [1, 1, 4, 6], [2, 2, 5, 7], [3, 3, 6, 0]],
  // type 4: up/down jump 4; left/right wrap inside each row of 4.
  gridWrap: [[4, 4, 3, 1], [5, 5, 0, 2], [6, 6, 1, 3], [7, 7, 2, 0], [0, 0, 7, 5], [1, 1, 4, 6], [2, 2, 5, 7], [3, 3, 6, 4]],
  // type 5: 0-2 on top, 3-7 below; left/right wrap inside a row; up/down
  // jump between the rows (0->3, 1->5, 2->7; 3,4->0/1, 5->1, 6,7->1/2).
  split: [[0, 3, 2, 1], [1, 5, 0, 2], [2, 7, 1, 0], [0, 3, 7, 4], [1, 4, 3, 5], [1, 5, 4, 6], [1, 6, 5, 7], [2, 7, 6, 3]],
};

for (const [nav, rows] of Object.entries(NAV_EXPECT)) {
  test(`D-pad "${NAV[nav].label}" (NAVIGATION_TYPE ${NAV[nav].type}) moves the focus as the frontend does`, () => {
    rows.forEach((expect, i) => {
      const got = ['up', 'down', 'left', 'right'].map((k) => navMove(nav, i, k));
      assert.deepEqual(got, expect, `from item ${i}`);
    });
  });
}

test('a pattern that does not fit the drawing gets one warning line', () => {
  const t = (template, nav) => normalize({ launcher: { layout: 'pictures' }, menu: { template, nav } });
  assert.equal(navWarning(t('strip', 'row')), '');
  assert.equal(navWarning(t('grid', 'grid')), '');
  assert.equal(navWarning(t('grid', 'gridWrap')), '');
  // A common mistake: a 4x2 drawing with left-right only.
  assert.match(navWarning(t('grid', 'row')), /Up and down do nothing/);
  assert.match(navWarning(t('strip', 'list')), /Left and right do nothing/);
  assert.match(navWarning(t('grid', 'split')), /row of 3 and a row of 5/);
  // Choosing the 4x2 rule for the strip template's tiles makes 4x2 fit.
  assert.equal(navWarning(normalize({ launcher: { layout: 'pictures' }, menu: { template: 'strip', nav: 'grid', layers: { strip: { tiles: { rule: 'grid' } } } } })), '');
});

test('Pictures: muxlaunch.ini hides the list, sets the D-pad and the main-menu switches, and nothing else changes', () => {
  for (const [nav, n] of Object.entries(NAV)) {
    const files = schemeFiles({ launcher: { layout: 'pictures' }, menu: { nav, hints: false, title: false, footerText: false } });
    const l = parseIni(files['640x480/scheme/muxlaunch.ini']);
    assert.deepEqual([l.grid.COLUMN_COUNT, l.grid.ROW_COUNT], ['0', '0']);
    for (const k of ['LIST_DEFAULT_TEXT_ALPHA', 'LIST_FOCUS_TEXT_ALPHA', 'LIST_DISABLED_TEXT_ALPHA', 'LIST_DEFAULT_GLYPH_ALPHA', 'LIST_FOCUS_GLYPH_ALPHA',
      'LIST_DEFAULT_BACKGROUND_ALPHA', 'LIST_FOCUS_BACKGROUND_ALPHA', 'LIST_DEFAULT_INDICATOR_ALPHA', 'LIST_FOCUS_INDICATOR_ALPHA', 'LIST_DEFAULT_SHADOW_ALPHA', 'LIST_FOCUS_SHADOW_ALPHA']) {
      assert.equal(l.list[k], '0', k);
    }
    assert.equal(l.misc.NAVIGATION_TYPE, String(n.type));
    assert.equal(l.misc.CONTENT_ITEM_COUNT, '8');
    assert.equal(l.misc.STATIC_ALIGNMENT, undefined);
    assert.equal(l.header.HEADER_HEIGHT, '44');
    assert.equal(l.footer.FOOTER_HEIGHT, '44');
    assert.equal(l.header.HEADER_TEXT_ALPHA, '0');
    assert.equal(l.footer.FOOTER_TEXT_ALPHA, '0');
    for (const b of ['LR', 'UD', 'A', 'B', 'C', 'X', 'Y', 'Z', 'MENU']) assert.deepEqual([l.navigation[`NAV_${b}_GLYPH_ALPHA`], l.navigation[`NAV_${b}_TEXT_ALPHA`]], ['0', '0'], b);
  }
  const on = parseIni(schemeFiles({ launcher: { layout: 'pictures' }, menu: { hints: true, title: true, footerText: true } })['640x480/scheme/muxlaunch.ini']);
  assert.deepEqual([on.header.HEADER_TEXT_ALPHA, on.footer.FOOTER_TEXT_ALPHA, on.navigation.NAV_A_GLYPH_ALPHA], ['255', '255', '255']);
  // The switches are written into muxlaunch.ini and nowhere else.
  const a = schemeFiles({ launcher: { layout: 'pictures' }, menu: { hints: true, title: true, footerText: true } });
  const b = schemeFiles({ launcher: { layout: 'pictures' }, menu: { hints: false, title: false, footerText: false } });
  for (const f of Object.keys(a)) if (!f.endsWith('muxlaunch.ini')) assert.equal(a[f], b[f], f);
  // Globally hidden hints stay hidden on the main menu too.
  const hidden = parseIni(schemeFiles({ launcher: { layout: 'pictures' }, footer: { hints: 'hidden' }, menu: { hints: true } })['640x480/scheme/muxlaunch.ini']);
  assert.equal(hidden.navigation.NAV_A_GLYPH_ALPHA, '0');
});

test('Pictures: eight 640x480 PNGs in the archive, under image/static with a moving background', async () => {
  const ihdr = (b) => [b.readUInt32BE(16), b.readUInt32BE(20)];
  const files = unzip(await exportAny({ launcher: { layout: 'pictures' } }));
  for (const item of MENU_ITEMS) {
    const png = files.get(`640x480/image/wall/muxlaunch/${item}.png`);
    assert.ok(png, item);
    assert.equal(png.readUInt32BE(0), 0x89504e47);
    assert.deepEqual(ihdr(png), [640, 480]);
  }
  assert.ok(![...files.keys()].some((n) => n.includes('image/static/')));
  assert.ok(![...files.keys()].some((n) => n.includes('image/grid/')));
  // With a moving background the video wins over per-item wallpapers, so the
  // pictures go to the static layer, full screen behind the list.
  const moving = unzip(await exportAny({ launcher: { layout: 'pictures' }, wallpaper: { motion: { kind: 'tide' } } }, { motionVideo: new Uint8Array([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70]) }));
  for (const item of MENU_ITEMS) {
    assert.deepEqual(ihdr(moving.get(`640x480/image/static/muxlaunch/${item}.png`)), [640, 480], item);
    assert.ok(!moving.has(`640x480/image/wall/muxlaunch/${item}.png`), item);
  }
  assert.equal(parseIni(moving.get('640x480/scheme/muxlaunch.ini').toString()).misc.STATIC_ALIGNMENT, '3');
  assert.ok(moving.has('640x480/image/wall/muxlaunch.mp4'));
  // Without the drawn pictures (command line), the export says why instead
  // of shipping a menu with an invisible list and nothing to show.
  await assert.rejects(exportTheme({ launcher: { layout: 'pictures' } }), /menu pictures, drawn or your own, are made by the page/);
});

test('Pictures: a named colour change reaches all eight drawn pictures', async () => {
  const S = await import('../web/scheme.js');
  for (const template of Object.keys(TEMPLATES)) {
    const t = normalize({ launcher: { layout: 'pictures' }, menu: { template } });
    const colours = (th) => MENU_ITEMS.map((_, i) => JSON.stringify(sceneOps(th, i, (sl) => col(th, sl))));
    const before = colours(t);
    const changed = S.setColor(t, 'accent', '#13579b');
    const after = colours(changed);
    MENU_ITEMS.forEach((item, i) => {
      assert.notEqual(after[i], before[i], `${template}: ${item}`);
      assert.ok(after[i].includes('#13579b'), `${template}: ${item}`);
    });
    // Each picture shows its own item: the name and the focused tile differ.
    assert.equal(new Set(after).size, 8);
    const ops = sceneOps(t, 3, (sl) => col(t, sl));
    // The focused item's name appears: as the big title, or in the list.
    assert.ok(ops.some((o) => o.op === 'text' && /Applications|Apps/.test(o.text) && (o.part === 'picTitle' || o.part === 'picTileFocus')));
    assert.ok(ops.some((o) => o.part === 'picTileFocus' && o.name === 'apps'));
  }
});

test('Pictures: an own picture survives save and reopen, is shipped as the page re-encoded it, and bad ones are dropped', async () => {
  const S = await import('../web/scheme.js');
  const t = normalize({ launcher: { layout: 'pictures' }, menu: { own: { history: SCREEN_PNG_URL, nope: SCREEN_PNG_URL, info: PNG_1PX }, backdrop: PNG_1PX } });
  assert.deepEqual(Object.keys(t.menu.own), ['history']);
  assert.equal(t.menu.backdrop, '', 'a 1x1 picture is not a 640x480 screen');
  const reopened = normalize(JSON.parse(JSON.stringify(t)));
  assert.equal(reopened.menu.own.history, SCREEN_PNG_URL);
  // Shared, not copied, between undo steps, and counted as media (storage chip).
  assert.equal(S.copy(reopened).menu.own.history, reopened.menu.own.history);
  assert.ok(S.mediaOf(reopened).includes(SCREEN_PNG_URL));
  // The command line cannot re-encode it, so it refuses instead of passing
  // the stored bytes on; the page passes its own re-encoded bytes.
  const drawn = Object.fromEntries(MENU_ITEMS.filter((k) => k !== 'history').map((k) => [k, screenPng([200, 10, 10])]));
  await assert.rejects(exportTheme(reopened, { menuPictures: drawn }), /menu picture for "history" is missing/);
  const reencoded = screenPng([1, 2, 3]);
  const files = unzip(await exportTheme(reopened, { menuPictures: { ...drawn, history: reencoded } }));
  assert.ok(files.get('640x480/image/wall/muxlaunch/history.png').equals(Buffer.from(reencoded)));
  // The settings file in the archive stays small: pictures are in the archive already.
  assert.deepEqual(JSON.parse(files.get('musth.json').toString()).menu.own, {});
});

test('Pictures: layer values are kept in range and per template', () => {
  const t = normalize({ launcher: { layout: 'pictures' }, menu: { template: 'grid', layers: { grid: { panel: { radius: 999, x: 'a', w: 100 }, tiles: { rule: 'zigzag', labels: 0 } }, bogus: {} }, items: { explore: { title: 'Play\nnow', desc: 7 } } } });
  assert.equal(t.menu.layers.grid.panel.radius, 160);
  assert.equal(t.menu.layers.grid.panel.x, TEMPLATES.grid.layers.find((l) => l.role === 'panel').props.x);
  assert.equal(t.menu.layers.grid.panel.w, 100);
  assert.equal(t.menu.layers.grid.tiles.rule, 'grid');
  assert.equal(t.menu.layers.grid.tiles.labels, false);
  assert.equal(t.menu.layers.bogus, undefined);
  assert.equal(t.menu.items.explore.title, 'Play now');
  assert.equal(t.menu.items.explore.desc, 'Browse your games by system and folder');
  assert.equal(t.menu.layers.strip.title.size, 56, 'the other template keeps its values');
});

test('header status: percentage before the battery icon on either side, as the console lays it out', async () => {
  // Measured on the console (2606.0, Marquee with the clock on the right):
  // "100%" at x 95-142, then the battery icon at 155-192; with the clock on
  // the left the percentage still comes first (533-575, icon 587-624).
  const { statusPositions } = await import('../web/render.js');
  const left = normalize({ header: { clock: 'right' } });
  const p = statusPositions(left, layout(left), 30);
  assert.ok(p.textX < p.iconX, 'percentage first when the row is on the left');
  assert.equal(p.textX, left.geo.statusPadLeft + 4);
  const right = normalize({ header: { clock: 'left' } });
  const q = statusPositions(right, layout(right), 30);
  assert.ok(q.textX + 30 < q.iconX);
  assert.equal(q.iconX, 640 - right.geo.statusPadRight - right.header.height);
});

test('header status with Bluetooth and Wi-Fi shown: placed as the console places them', async () => {
  // Measured on the console with both icons on (2606.0): each in a box 3/4 of
  // the header tall, 6 px after what precedes it, the percentage 4 px after.
  // Status on the left (Marquee, header 48, pad 24): Bluetooth ink from 39,
  // Wi-Fi from 75, the percentage from 113; Ledger (header 44): 38, 72, 106.
  // Status on the right (Paper, header 48, pad 20, "86%"): Bluetooth ink from
  // 458, Wi-Fi from 494, the battery where it was.
  const { statusPositions } = await import('../web/render.js');
  const both = { bluetooth: true, network: true };
  const ink = (box, size, unit) => Math.round(box + (unit * size) / 24); // the glyph's first stroked unit
  const mq = normalize({ header: { clock: 'right', height: 48 }, geo: { statusPadLeft: 24 } });
  const m = statusPositions(mq, layout(mq), 46, both);
  assert.deepEqual(m.icons.map((i) => i.name), ['bluetooth', 'network']);
  [ink(m.icons[0].x, m.size, 6.2), ink(m.icons[1].x, m.size, 2.2), m.textX].forEach((v, i) => assert.ok(Math.abs(v - [39, 75, 113][i]) <= 1, `${v}`));
  const lg = normalize({ header: { clock: 'right', height: 44 }, geo: { statusPadLeft: 24 } });
  const l = statusPositions(lg, layout(lg), 41, both);
  // Within a pixel of the measurement (the ink's first column is antialiased).
  [ink(l.icons[0].x, l.size, 6.2), ink(l.icons[1].x, l.size, 2.2), l.textX].forEach((v, i) => assert.ok(Math.abs(v - [38, 72, 106][i]) <= 1, `${v}`));
  const pp = normalize({ header: { clock: 'left', height: 48 }, geo: { statusPadRight: 20 } });
  const off = statusPositions(pp, layout(pp), 33);
  const on = statusPositions(pp, layout(pp), 33, both);
  assert.equal(on.iconX, off.iconX, 'the battery stays put');
  assert.deepEqual([ink(on.icons[0].x, on.size, 6.2), ink(on.icons[1].x, on.size, 2.2)], [458, 494]);
  // Only one of them: the other's room goes.
  const one = statusPositions(mq, layout(mq), 46, { network: true });
  assert.deepEqual(one.icons.map((i) => [i.name, i.x]), [['network', 30]]);
  assert.equal(one.textX, 30 + one.size + 4);
});

test('the command line never writes an own menu picture as it was stored', async () => {
  // A valid 33-byte PNG header followed by a shell script passes the header
  // check; it must not reach the archive.
  const head = Buffer.from(SCREEN_PNG).subarray(0, 33);
  const evil = 'data:image/png;base64,' + Buffer.concat([head, Buffer.from('#!/bin/sh\necho owned\n')]).toString('base64');
  const theme = { launcher: { layout: 'pictures' }, menu: { own: Object.fromEntries(MENU_ITEMS.map((k) => [k, evil])) } };
  assert.equal(Object.keys(normalize(theme).menu.own).length, 8, 'the header check alone keeps it');
  await assert.rejects(exportTheme(theme), /made by the page/);
});

test('media: a failed load is retried, pictures that cannot be decoded are dropped with a note', async () => {
  const { memoRetry, checkPictures, pictureSlots } = await import('../web/media.js');
  const cache = new Map();
  let calls = 0;
  const flaky = () => memoRetry(cache, 'k', async () => {
    calls++;
    if (calls === 1) throw new Error('first time fails');
    return 'ok';
  });
  await assert.rejects(flaky());
  assert.equal(await flaky(), 'ok', 'the second call loads again instead of the cached failure');
  assert.equal(await flaky(), 'ok');
  assert.equal(calls, 2, 'a success is cached');
  const bad = 'data:image/png;base64,' + Buffer.concat([Buffer.from(SCREEN_PNG).subarray(0, 33), Buffer.from('junk')]).toString('base64');
  const t = normalize({ launcher: { layout: 'pictures' }, wallpaper: { mode: 'image', image: SCREEN_PNG_URL }, menu: { own: { history: bad, info: SCREEN_PNG_URL }, backdrop: bad } });
  assert.equal(pictureSlots(t).length, 4);
  const decode = async (url) => {
    if (url === bad) throw new Error('cannot decode');
  };
  const { theme, dropped } = await checkPictures(t, decode);
  assert.deepEqual(dropped, ['the menu picture for history', 'the menu backdrop picture']);
  const back = normalize(theme);
  assert.deepEqual(Object.keys(back.menu.own), ['info']);
  assert.equal(back.menu.backdrop, '');
  assert.equal(back.wallpaper.image, SCREEN_PNG_URL);
  // Nothing to drop: the same theme comes back.
  assert.equal((await checkPictures(back, decode)).theme, back);
  // A screen's own wallpaper picture is checked the same way.
  const w = normalize({ wallpaper: { screens: { apps: { kind: 'image', image: bad }, info: { kind: 'image', image: SCREEN_PNG_URL } } } });
  const r = await checkPictures(w, decode);
  assert.deepEqual(r.dropped, ['the apps wallpaper picture']);
  const wb = normalize(r.theme);
  assert.equal(wb.wallpaper.screens.apps.kind, 'same', 'without its picture the screen falls back to every screen\'s');
  assert.equal(wb.wallpaper.screens.info.image, SCREEN_PNG_URL);
});

test('the command line writes own PNG icons only when the user accepts them; SVG icons need no flag', async () => {
  const png = { icons: { custom: { 'muxlaunch/explore': PNG_1PX } } };
  await assert.rejects(exportTheme(png), /icons of its own as PNG \(muxlaunch\/explore\).*--accept-own-icons/);
  const files = unzip(await exportTheme(png, {}, { acceptOwnIcons: true }));
  assert.ok(files.has('glyph/muxlaunch/explore.png'));
  assert.ok(unzip(await exportTheme({ icons: { custom: { 'muxlaunch/explore': SVG_URL } } })).has('glyph/muxlaunch/explore.svg'));
});

test('the four original variants export exactly the files they did before per-screen wallpapers', async () => {
  // Frozen copies of the variants as they were then (the bundled ones have
  // been redesigned since), so the export itself stays pinned.
  const { createHash } = await import('node:crypto');
  const fixture = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'variant-exports.json'), 'utf8')).variants;
  for (const [file, want] of Object.entries(fixture)) {
    const theme = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'frozen-variants', file), 'utf8'));
    const files = unzip(await exportTheme(theme));
    const got = Object.fromEntries([...files].map(([n, d]) => [n, createHash('sha256').update(d).digest('hex')]));
    assert.deepEqual(got, want, file);
  }
});

// ---------------------------------------------------------------- wallpapers per screen

const WALLS = { main: ['muxlaunch'], content: ['muxplore', 'muxcollect', 'muxhistory'], apps: ['muxapp'], settings: ['muxconfig'], info: ['muxinfo'], charge: ['muxcharge'] };
const wallFiles = (files) => [...files.keys()].filter((n) => n.startsWith('640x480/image/wall/') && n.endsWith('.png')).sort();

test('each screen slot writes image/wall/<module>.png for exactly its modules; "same" writes nothing', async () => {
  const S = await import('../web/scheme.js');
  assert.deepEqual(Object.fromEntries(Object.entries(S.WALL_SLOTS).map(([k, v]) => [k, v.modules])), WALLS);
  // Nothing own, no decoration: no wallpaper file (the scheme colours do it).
  assert.deepEqual(wallFiles(unzip(await exportAny({}))), []);
  for (const [slot, modules] of Object.entries(WALLS)) {
    for (const kind of ['flat', 'gradient', 'image']) {
      const theme = { wallpaper: { screens: { [slot]: { kind, image: SCREEN_PNG_URL } } } };
      const marker = screenPng([1, 2, 3]);
      const files = unzip(await exportTheme(theme, { walls: { [slot]: marker } }));
      assert.deepEqual(wallFiles(files), modules.map((m) => `640x480/image/wall/${m}.png`).sort(), `${slot} ${kind}`);
      for (const m of modules) assert.ok(files.get(`640x480/image/wall/${m}.png`).equals(Buffer.from(marker)));
    }
  }
  // An own picture is drawn again by the page too: the command line refuses
  // it rather than passing the stored bytes on (here a valid PNG header
  // followed by a shell script).
  const evil = 'data:image/png;base64,' + Buffer.concat([Buffer.from(SCREEN_PNG).subarray(0, 33), Buffer.from('#!/bin/sh\necho owned\n')]).toString('base64');
  assert.equal(normalize({ wallpaper: { screens: { settings: { kind: 'image', image: evil } } } }).wallpaper.screens.settings.kind, 'image', 'the header check alone keeps it');
  await assert.rejects(exportTheme({ wallpaper: { screens: { settings: { kind: 'image', image: evil } } } }), /Settings wallpaper is drawn by the page/);
  await assert.rejects(exportTheme({ wallpaper: { screens: { settings: { kind: 'image', image: SCREEN_PNG_URL } } } }), /drawn by the page/);
  // A fill, a gradient or a decoration is drawn by the page.
  await assert.rejects(exportTheme({ wallpaper: { screens: { info: { kind: 'flat' } } } }), /drawn by the page/);
  await assert.rejects(exportTheme({ wallpaper: { decor: true } }), /drawn by the page/);
});

test('every screen with a decoration writes image/wall/default.png, the fallback of the screens left "same"', async () => {
  const marker = screenPng([9, 9, 9]);
  const files = unzip(await exportTheme({ wallpaper: { decor: true, screens: { content: { kind: 'flat' } } } }, { walls: { all: marker, content: SCREEN_PNG } }));
  assert.deepEqual(wallFiles(files), ['640x480/image/wall/default.png', '640x480/image/wall/muxcollect.png', '640x480/image/wall/muxhistory.png', '640x480/image/wall/muxplore.png']);
  assert.ok(files.get('640x480/image/wall/default.png').equals(Buffer.from(marker)));
});

test('a moving background: the video wins where it plays, said per screen, and an own main menu wallpaper replaces the poster', async () => {
  const S = await import('../web/scheme.js');
  const video = { motionVideo: new Uint8Array([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70]), motionPoster: screenPng([5, 5, 5]) };
  // Main menu only: image/wall/muxlaunch.mp4 wins for muxlaunch alone.
  const main = { wallpaper: { motion: { kind: 'tide', scope: 'main' }, screens: { main: { kind: 'flat' }, content: { kind: 'flat' } } } };
  const own = screenPng([7, 7, 7]);
  const files = unzip(await exportTheme(main, { ...video, walls: { main: own, content: SCREEN_PNG } }));
  assert.ok(files.get('640x480/image/wall/muxlaunch.png').equals(Buffer.from(own)), 'own main menu wallpaper, not the first frame');
  assert.deepEqual(Object.keys(S.wallWarnings(normalize(main))), ['main']);
  // Every screen: image/background.mp4 wins everywhere.
  const all = { wallpaper: { motion: { kind: 'tide', scope: 'all' }, screens: { content: { kind: 'flat' }, charge: { kind: 'flat' } } } };
  assert.deepEqual(Object.keys(S.wallWarnings(normalize(all))).sort(), ['charge', 'content']);
  const af = unzip(await exportTheme(all, { ...video, walls: { content: SCREEN_PNG, charge: SCREEN_PNG } }));
  assert.ok(af.has('640x480/image/background.mp4'));
  assert.ok(af.get('640x480/image/wall/default.png').equals(Buffer.from(video.motionPoster)));
  assert.ok(af.has('640x480/image/wall/muxplore.png') && af.has('640x480/image/wall/muxcharge.png'), 'still written: they show with Video Wallpaper off');
  // The menu pictures cover an own main menu wallpaper.
  assert.match(S.wallWarnings(normalize({ launcher: { layout: 'pictures' }, wallpaper: { screens: { main: { kind: 'flat' } } } })).main, /menu pictures cover/);
});

test('own wallpaper pictures: validated, shared by undo, kept out of musth.json, and a named colour reaches the decoration', async () => {
  const S = await import('../web/scheme.js');
  const { decorOps } = await import('../web/scene.js');
  const t = normalize({ wallpaper: { screens: { apps: { kind: 'image', image: SCREEN_PNG_URL, decor: true }, info: { kind: 'image', image: PNG_1PX }, bogus: { kind: 'flat' } } } });
  assert.equal(t.wallpaper.screens.apps.image, SCREEN_PNG_URL);
  assert.equal(t.wallpaper.screens.info.kind, 'same', 'a 1x1 picture is not a wallpaper');
  assert.equal(t.wallpaper.screens.bogus, undefined);
  assert.ok(S.mediaOf(t).includes(SCREEN_PNG_URL));
  assert.equal(S.copy(t).wallpaper.screens.apps.image, t.wallpaper.screens.apps.image);
  const files = unzip(await exportTheme(t, { walls: { apps: SCREEN_PNG } }));
  const saved = JSON.parse(files.get('musth.json').toString());
  assert.equal(saved.wallpaper.screens.apps.image, '');
  assert.equal(saved.wallpaper.screens.apps.kind, 'image');
  // Decoration colours follow the named colours they link to.
  const on = { headerLine: { on: true }, pill: { on: true }, text: { on: true }, panel: { on: true }, frame: { on: true }, footerLine: { on: true } };
  const before = JSON.stringify(decorOps(on, (sl) => col(t, sl), { hh: 44, fh: 44 }));
  const changed = S.setColor(t, 'accent', '#13579b');
  const after = JSON.stringify(decorOps(on, (sl) => col(changed, sl), { hh: 44, fh: 44 }));
  assert.notEqual(after, before);
  assert.ok(after.includes('#13579b'));
});

test('decoration layers follow the header and footer heights and stay in range', async () => {
  const { decorOps, cleanDecor } = await import('../web/scene.js');
  const ops = decorOps({ headerLine: { on: true, gap: 3, thick: 2 }, footerLine: { on: true, gap: 0, thick: 2 }, pill: { on: true, inset: 10, pad: 5 } }, () => '#000000', { hh: 40, fh: 46 });
  const by = Object.fromEntries(ops.map((o) => [o.part, o]));
  assert.equal(by.decoHeaderLine.y, 43);
  assert.equal(by.decoFooterLine.y, 480 - 46 - 2);
  assert.deepEqual([by.decoPill.x, by.decoPill.y, by.decoPill.w, by.decoPill.h], [10, 480 - 46 + 5, 620, 36]);
  const c = cleanDecor({ panel: { radius: 9999, on: 'yes' }, text: { text: 'a\nb', corner: 'middle' }, nope: {} });
  assert.equal(c.panel.radius, 120);
  assert.equal(c.panel.on, true);
  assert.equal(c.text.text, 'a b');
  assert.equal(c.text.corner, 'br');
  assert.equal(c.nope, undefined);
});

// ---------------------------------------------------------------- three more templates

test('Carousel, 3 + 5 and Prompt list: their own structures, the pattern that fits, the focus where the pattern puts it', async () => {
  const { tilePositions, templateLayers } = await import('../web/scene.js');
  const expectNav = { carousel: 'row', split: 'split', prompt: 'list' };
  for (const [template, nav] of Object.entries(expectNav)) {
    assert.equal(TEMPLATES[template].nav, nav, template);
    const t = normalize({ launcher: { layout: 'pictures' }, menu: { template, nav } });
    assert.equal(navWarning(t), '', `${template}: no warning with its own pattern`);
    const tiles = templateLayers(t).find((l) => l.kind === 'tiles').props;
    // Walking the menu with the pattern, each picture marks the item the
    // console would focus.
    let focus = 0;
    const keys = { row: ['right', 'right', 'left', 'left', 'left'], split: ['down', 'right', 'up', 'left', 'down'], list: ['down', 'down', 'up', 'up', 'up'] }[nav];
    for (const k of keys) {
      focus = navMove(nav, focus, k);
      const ops = sceneOps(t, focus, (sl) => col(t, sl));
      assert.ok(ops.some((o) => o.part === 'picTileFocus' && o.name === MENU_ITEMS[focus]), `${template} after ${k}`);
    }
    const pos = tilePositions(tiles, 2);
    if (template === 'carousel') {
      const f = pos.find((p) => p.index === 2);
      assert.equal(f.x + f.w / 2, 320, 'the focused card is centred');
      assert.ok(pos.some((p) => p.x < 0) && pos.some((p) => p.x + p.w > 640), 'neighbours cut by the screen edges');
      // Cards cut by the screen edge carry no piece of an icon or a name.
      const cutOps = sceneOps(t, 2, (sl) => col(t, sl));
      for (const card of cutOps.filter((o) => o.op === 'rect' && TILE_PARTS.has(o.part) && (o.x < 0 || o.x + o.w > 640))) {
        assert.ok(!cutOps.some((o) => o.name === card.name && (o.op === 'icon' || o.op === 'text')), `${card.name} is cut and plain`);
      }
      // The focused card is never plain, wherever the strip is moved.
      for (const x of [-320, -300, 300, 320]) {
        const moved = { ...t, menu: { ...t.menu, layers: { ...t.menu.layers, carousel: { ...t.menu.layers.carousel, tiles: { ...tiles, x } } } } };
        const o = sceneOps(moved, 2, (sl) => col(t, sl));
        assert.ok(o.some((op) => op.part === 'picTileFocus' && op.op === 'icon') && o.some((op) => op.part === 'picTileFocus' && op.op === 'text'), `moved ${x}: the focused card keeps its icon and name`);
      }
      // The names share one line, the focused card's too, however much it grows.
      for (const grow of [0, 20, 36, 60]) {
        const g = { ...t, menu: { ...t.menu, layers: { ...t.menu.layers, carousel: { ...t.menu.layers.carousel, tileFocus: { grow } } } } };
        const names = sceneOps(g, 2, (sl) => col(t, sl)).filter((op) => op.op === 'text' && TILE_PARTS.has(op.part));
        assert.equal(new Set(names.map((n) => n.y + n.h)).size, 1, `grow ${grow}: names on one line`);
      }
      // A growing focused card pushes its neighbours out: every gap stays the gap.
      for (const grow of [0, 15, 20, 36, 60]) {
        const rects = sceneOps({ ...t, menu: { ...t.menu, layers: { ...t.menu.layers, carousel: { ...t.menu.layers.carousel, tileFocus: { grow } } } } }, 2, (sl) => col(t, sl))
          .filter((o) => o.op === 'rect' && TILE_PARTS.has(o.part)).sort((a, b) => a.x - b.x);
        const gaps = rects.slice(1).map((r, i) => r.x - (rects[i].x + rects[i].w));
        assert.deepEqual([...new Set(gaps)], [tiles.gap], `grow ${grow}: gaps ${gaps}`);
      }
    } else if (template === 'split') {
      const rows = [...new Set(pos.map((p) => p.y))];
      assert.equal(rows.length, 2);
      assert.deepEqual(pos.filter((p) => p.y === rows[0]).map((p) => p.index), [0, 1, 2]);
      assert.deepEqual(pos.filter((p) => p.y === rows[1]).map((p) => p.index), [3, 4, 5, 6, 7]);
      assert.ok(pos[0].w > pos[3].w && pos[0].h > pos[3].h, 'three large cards above five small buttons');
    } else {
      assert.deepEqual(pos.map((p) => p.index), [0, 1, 2, 3, 4, 5, 6, 7]);
      assert.ok(pos.every((p, i) => i === 0 || p.y > pos[i - 1].y), 'a list, top to bottom');
      const ops = sceneOps(t, 4, (sl) => col(t, sl));
      assert.ok(ops.some((o) => o.op === 'text' && o.text.startsWith('> ') && o.part === 'picTileFocus'), 'the focused row is marked');
      // The other rows keep the mark's room, so the names stay in one column.
      // The other rows keep the mark's room by its measured width in the theme
      // font, not by spaces, so the names stay in one column in any font.
      const focusRow = ops.find((x) => x.op === 'text' && x.part === 'picTileFocus');
      for (const o of ops.filter((x) => x.op === 'text' && x.part === 'picTiles')) {
        assert.equal(o.indent, '> ', o.text);
        assert.equal(o.x, focusRow.x);
        assert.ok(!o.text.startsWith(' '), o.text);
      }
      // Lato is proportional: two spaces are narrower than "> ", the width
      // the renderer indents by is the mark's own.
      const lato = new Uint8Array(await readFile(join(root, 'web', 'fonts', 'lato', 'Lato-Regular.ttf')));
      const { textAdvance } = await import('../tools/variant-rules.mjs');
      assert.ok(Math.abs(textAdvance(lato, '  ', 20) - textAdvance(lato, '> ', 20)) > 2);
    }
  }
  // A pattern that does not fit these drawings is named.
  assert.match(navWarning(normalize({ launcher: { layout: 'pictures' }, menu: { template: 'split', nav: 'row' } })), /5 buttons/);
  assert.match(navWarning(normalize({ launcher: { layout: 'pictures' }, menu: { template: 'prompt', nav: 'row' } })), /Up and down do nothing/);
});

// ---------------------------------------------------------------- picture geometry

const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const iconBox = (o) => ({ x: o.x, y: o.y, w: o.size, h: o.size });
const TILE_PARTS = new Set(['picTiles', 'picTileFocus']);
const SCREEN_BOX = { x: 0, y: 0, w: 640, h: 480 };

// Every tile's icon and label: inside the tile and apart. Returns the faults.
function tileFaults(t, focus) {
  const ops = sceneOps(t, focus, (s) => s);
  const faults = [];
  for (const tile of ops.filter((o) => o.op === 'rect' && TILE_PARTS.has(o.part))) {
    const mine = ops.filter((o) => o.name === tile.name && o.op !== 'rect' && TILE_PARTS.has(o.part));
    const icon = mine.find((o) => o.op === 'icon');
    const label = mine.find((o) => o.op === 'text');
    const where = `${t.menu.template} focus ${focus} ${tile.name}`;
    if (icon && !inside(iconBox(icon), tile)) faults.push(`${where}: icon outside its tile`);
    if (label && !inside(label, tile)) faults.push(`${where}: label outside its tile`);
    if (icon && label && meets(iconBox(icon), label)) faults.push(`${where}: icon and label overlap`);
  }
  return faults;
}

// The template's own text layers (caption, item name, description).
function textFaults(t, focus) {
  const ops = sceneOps(t, focus, (s) => s).filter((o) => o.op === 'text' && !TILE_PARTS.has(o.part));
  const faults = [];
  for (const o of ops) if (!inside(o, SCREEN_BOX)) faults.push(`${t.menu.template} focus ${focus} ${o.part}: outside 640x480`);
  for (let i = 0; i < ops.length; i++) {
    for (let j = i + 1; j < ops.length; j++) {
      if (meets(ops[i], ops[j])) faults.push(`${t.menu.template} focus ${focus}: ${ops[i].part} overlaps ${ops[j].part}`);
    }
  }
  return faults;
}

async function bundledVariants() {
  const names = JSON.parse(await readFile(join(root, 'web/variants/index.json'), 'utf8'));
  return Promise.all(names.map(async (f) => [f, normalize(JSON.parse(await readFile(join(root, 'web/variants', f), 'utf8')))]));
}

test('picture tiles: icon and label inside the tile and apart, every template and bundled variant, every focus', async () => {
  const faults = [];
  const themes = [['defaults', normalize({ launcher: { layout: 'pictures' } })], ...await bundledVariants()];
  for (const [name, v] of themes) {
    for (const template of Object.keys(TEMPLATES)) {
      const t = { ...v, menu: { ...v.menu, template } };
      for (let f = 0; f < MENU_ITEMS.length; f++) faults.push(...tileFaults(t, f).map((x) => `${name}: ${x}`));
    }
  }
  assert.deepEqual(faults, []);
});

test('picture tiles: no overlap across the inspector ranges of tile size, icon size, label size and focus growth', () => {
  const span = (meta, steps) => {
    const out = new Set([meta.min, meta.max]);
    for (let k = 1; k < steps; k++) out.add(Math.round(meta.min + (meta.max - meta.min) * k / steps));
    return [...out];
  };
  const P = PROPS.tiles;
  const faults = [];
  let drawn = 0;
  for (const template of Object.keys(TEMPLATES)) {
    const base = normalize({ launcher: { layout: 'pictures' }, menu: { template } });
    const tiles = TEMPLATES[template].layers.find((l) => l.kind === 'tiles').props;
    const extra = tiles.rule === 'split' ? span(P.small, 6) : [undefined];
    for (const size of span(P.size, 14)) {
      for (const icon of span(P.icon, 8)) {
        for (const labelSize of span(P.labelSize, 6)) {
          for (const small of extra) {
            for (const grow of [0, 30, 60]) {
              const vals = { tiles: { size, icon, labelSize, labels: true, ...(small === undefined ? {} : { small }) }, tileFocus: { grow } };
              const t = { ...base, menu: { ...base.menu, layers: { ...base.menu.layers, [template]: vals } } };
              for (const f of [0, 3, 7]) {
                drawn++;
                faults.push(...tileFaults(t, f).map((x) => `size ${size} icon ${icon} label ${labelSize} small ${small} grow ${grow}: ${x}`));
              }
            }
          }
        }
      }
    }
  }
  assert.ok(drawn > 5000, `${drawn}`);
  assert.deepEqual(faults.slice(0, 10), []);
});

test('picture text layers stay on the screen and apart at defaults and in every bundled variant', async () => {
  const faults = [];
  const themes = [['defaults', normalize({ launcher: { layout: 'pictures' } })], ...await bundledVariants()];
  for (const [name, v] of themes) {
    for (const template of Object.keys(TEMPLATES)) {
      const t = { ...v, menu: { ...v.menu, template, layers: name === 'defaults' ? {} : v.menu.layers } };
      for (let f = 0; f < MENU_ITEMS.length; f++) faults.push(...textFaults(t, f).map((x) => `${name}: ${x}`));
      // Tiles stay on the screen too, except the carousel's neighbours,
      // which are cut by the edge on purpose.
      if (template === 'carousel') continue;
      for (let f = 0; f < MENU_ITEMS.length; f++) {
        for (const o of sceneOps(t, f, (s) => s).filter((x) => TILE_PARTS.has(x.part))) {
          const box = o.op === 'icon' ? iconBox(o) : o;
          if (!inside(box, SCREEN_BOX)) faults.push(`${name}: ${template} focus ${f} ${o.name} ${o.op} outside 640x480`);
        }
      }
    }
  }
  assert.deepEqual(faults, []);
});

test('bundled font licences have LF line endings, as committed', async () => {
  // A CRLF working copy (core.autocrlf=input hides it from git status) made
  // the variant hashes pass locally and fail in every clean checkout.
  for (const dir of await readdir(join(root, 'web', 'fonts'))) {
    const text = await readFile(join(root, 'web', 'fonts', dir, 'OFL.txt'), 'utf8').catch(() => '');
    assert.ok(!text.includes('\r'), `web/fonts/${dir}/OFL.txt has CR characters`);
  }
});

// ---------------------------------------------------------------- boot pictures, sounds, own font

const { wavInfo, SOUND_NAMES } = await import('../web/wav.js');
const { fontInfo, MAX_FONT_GLYPHS } = await import('../web/ttf.js');
const { SPLASH_ROLES, splashOps } = await import('../web/scene.js');
const S = await import('../web/scheme.js');
const { readNames } = await import('../web/ttf.js');

// A PCM WAV: `seconds` of a quiet tone, or a header with changed fields.
function wav({ rate = 22050, channels = 1, bits = 16, seconds = 0.2, format = 1, riff = 'RIFF', cut = 0 } = {}) {
  const align = channels * bits / 8;
  const data = Math.round(rate * seconds) * align;
  const b = Buffer.alloc(44 + data);
  b.write(riff, 0, 'latin1');
  b.writeUInt32LE(36 + data, 4);
  b.write('WAVE', 8, 'latin1');
  b.write('fmt ', 12, 'latin1');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(format, 20);
  b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * align, 28);
  b.writeUInt16LE(align, 32);
  b.writeUInt16LE(bits, 34);
  b.write('data', 36, 'latin1');
  b.writeUInt32LE(data, 40);
  for (let i = 44; i + 1 < b.length; i += 2) b.writeInt16LE(Math.round(800 * Math.sin(i / 20)), i);
  return new Uint8Array(cut ? b.subarray(0, b.length - cut) : b);
}
const wavUrl = (o) => 'data:audio/wav;base64,' + Buffer.from(wav(o)).toString('base64');
const fontBytes = async (id = 'lato', file = 'Lato-Regular.ttf') => new Uint8Array(await readFile(join(root, 'web', 'fonts', id, file)));
const fontUrl = (b) => 'data:font/ttf;base64,' + Buffer.from(b).toString('base64');

test('boot pictures: each slot writes image/<role>.png and <role>.json only when set, from page-made PNGs', async () => {
  const roles = Object.keys(SPLASH_ROLES);
  const untouched = unzip(await exportAny({}));
  for (const r of roles) {
    assert.ok(!untouched.has(`640x480/image/${r}.png`) && !untouched.has(`${r}.json`), r);
  }
  for (const r of roles) {
    for (const kind of ['drawn', 'image']) {
      const theme = { boot: { [r]: { kind, image: SCREEN_PNG_URL } } };
      // The command line cannot make or re-encode them: it refuses.
      await assert.rejects(exportTheme(theme), /picture is made by the page/);
      const red = screenPng([200, 0, 0]);
      const files = unzip(await exportAny(theme, { boot: { [r]: red } }));
      assert.deepEqual([...files.get(`640x480/image/${r}.png`)], [...red], `${r} ${kind}`);
      const json = JSON.parse(new TextDecoder().decode(files.get(`${r}.json`)));
      assert.deepEqual(Object.keys(json), ['background_colour', 'background_gradient_colour']);
      assert.match(json.background_colour, /^[0-9A-F]{6}$/);
      for (const other of roles.filter((x) => x !== r)) assert.ok(!files.has(`640x480/image/${other}.png`), `${r}: ${other}`);
      // musth.json keeps the choice, never the picture.
      const saved = JSON.parse(new TextDecoder().decode(files.get('musth.json')));
      assert.equal(saved.boot[r].kind, kind);
      assert.equal(saved.boot[r].image, '');
    }
  }
});

test('boot pictures: only a 640x480 PNG is kept for your own; anything else falls back to the console\'s own', () => {
  for (const image of [PNG_1PX, 'data:image/jpeg;base64,/9j/4AAQ', 'data:image/png;base64,AAAA', 'not a url', 12]) {
    const t = normalize({ boot: { bootlogo: { kind: 'image', image } } });
    assert.equal(t.boot.bootlogo.kind, 'console', String(image).slice(0, 30));
    assert.equal(t.boot.bootlogo.image, '');
  }
  // An 800x600 PNG (oversized) is refused the same way.
  const wide = Buffer.from(SCREEN_PNG);
  wide.writeUInt32BE(800, 16);
  wide.writeUInt32BE(600, 20);
  assert.equal(normalize({ boot: { charge: { kind: 'image', image: 'data:image/png;base64,' + wide.toString('base64') } } }).boot.charge.kind, 'console');
  assert.equal(normalize({ boot: { reboot: { kind: 'image', image: SCREEN_PNG_URL } } }).boot.reboot.kind, 'image');
  assert.equal(normalize({ boot: { reboot: { kind: 'weird' } } }).boot.reboot.kind, 'console');
});

test('boot pictures: a named colour change redraws them and reaches <role>.json', async () => {
  const base = normalize({ boot: { bootlogo: { kind: 'drawn' } } });
  const named = base.links['boot.background'];
  assert.ok(named, 'the background follows a named colour by default');
  const next = normalize({ ...base, colors: base.colors.map((c) => (c.id === named ? { ...c, value: '#123456' } : c)) });
  const ops = splashOps(next.boot.bootlogo.layers, (sl) => col(next, sl), next.name);
  assert.equal(ops.find((o) => o.part === 'bootBackdrop').fill, '#123456');
  assert.equal(ops.find((o) => o.part === 'bootTitle').text, next.name, 'the name layer shows the theme name');
  const files = unzip(await exportAny(next, { boot: { bootlogo: SCREEN_PNG } }));
  assert.equal(JSON.parse(new TextDecoder().decode(files.get('bootlogo.json'))).background_colour, '123456');
});

test('sounds: a valid WAV is written as sound/<name>.wav; bad ones are refused with the reason', async () => {
  const good = wavUrl({});
  assert.equal(wavInfo(wav({})).channels, 1);
  const files = unzip(await exportTheme({ sounds: { navigate: good, reboot: wavUrl({ rate: 44100, channels: 2, seconds: 1 }), bogus: good } }));
  assert.deepEqual([...files.keys()].filter((n) => n.startsWith('sound/')).sort(), ['sound/navigate.wav', 'sound/reboot.wav']);
  assert.deepEqual([...files.get('sound/navigate.wav')], [...wav({})]);
  assert.ok(!JSON.parse(new TextDecoder().decode(files.get('musth.json'))).sounds, 'musth.json does not carry the sounds');
  const bad = [
    [{ riff: 'RIFX' }, /not a WAV file/],
    [{ format: 2 }, /compressed/],
    [{ channels: 3 }, /3 channels/],
    [{ bits: 12 }, /12-bit PCM/],
    [{ seconds: 5.5 }, /limited to 5 s/],
    [{ rate: 4000 }, /out of range/],
    [{ cut: 10 }, /ends before its sound data/],
    [{ rate: 48000, channels: 2, seconds: 4.9, bits: 24 }, /limited to 1024 KB/],
  ];
  for (const [o, why] of bad) {
    assert.throws(() => wavInfo(wav(o)), why, JSON.stringify(o));
    assert.deepEqual(normalize({ sounds: { confirm: wavUrl(o) } }).sounds, {}, JSON.stringify(o));
  }
  assert.throws(() => wavInfo(new Uint8Array(10)), /not a WAV file/);
  assert.deepEqual(SOUND_NAMES.length, 12);
});

test('own font: exported as the theme font with the renamed list copy; anything that is not a font is refused', async () => {
  const lato = await fontBytes();
  const url = fontUrl(lato);
  assert.equal(fontInfo(lato).family, 'Lato');
  const t = { font: { id: 'own', own: url, list: 24 } };
  assert.equal(normalize(t).font.id, 'own');
  // The command line exports it only when the user accepts it.
  await assert.rejects(exportTheme(t), /font of its own.*--accept-own-font/);
  const files = unzip(await exportTheme(t, {}, { acceptOwnFont: true }));
  assert.deepEqual([...files.get('font/default.ttf')], [...lato]);
  assert.ok(!files.has('font/OFL.txt'), 'no licence file is made up for a font of your own');
  const credits = new TextDecoder().decode(files.get('credits.txt'));
  assert.match(credits, /Lato, the theme author's own font/);
  const panel = files.get('font/panel/default.ttf');
  assert.ok(panel && readNames(panel).some((r) => r.nameID === 1 && r.text === 'musth panel own'));
  const saved = JSON.parse(new TextDecoder().decode(files.get('musth.json')));
  assert.ok(!saved.font.own, 'musth.json does not carry the font');
  // Not fonts, or fonts the console cannot use.
  const woff = lato.slice();
  woff.set([0x77, 0x4f, 0x46, 0x46], 0);
  const glyphs = edit(lato, { maxp: (d) => d.setUint16(4, MAX_FONT_GLYPHS + 1) });
  for (const [bytes, why] of [[new TextEncoder().encode('hello, not a font at all'), /not a TrueType or OpenType font/], [woff, /web font/], [glyphs, /glyphs; fonts are limited/], [lato.subarray(0, 400), /runs outside the file/]]) {
    assert.throws(() => fontInfo(bytes), why);
    const back = normalize({ font: { id: 'own', own: fontUrl(bytes) } });
    assert.equal(back.font.own, '');
    assert.equal(back.font.id, 'atkinson', 'falls back to a bundled font');
  }
});

test('charging screen font: written as font/muxcharge.ttf, bundled or your own', async () => {
  const files = unzip(await exportTheme({ font: { id: 'atkinson', charge: 'space-mono' } }));
  assert.deepEqual([...files.get('font/muxcharge.ttf')], [...await fontBytes('space-mono', 'SpaceMono-Regular.ttf')]);
  assert.ok(files.has('font/muxcharge-OFL.txt'));
  assert.match(new TextDecoder().decode(files.get('credits.txt')), /Charging screen font \(font\/muxcharge\.ttf\): Space Mono/);
  const lato = await fontBytes();
  const own = unzip(await exportTheme({ font: { id: 'atkinson', own: fontUrl(lato), charge: 'own' } }, {}, { acceptOwnFont: true }));
  assert.deepEqual([...own.get('font/muxcharge.ttf')], [...lato]);
  assert.ok(own.has('font/OFL.txt') && !own.has('font/muxcharge-OFL.txt'));
  assert.ok(!unzip(await exportTheme({})).has('font/muxcharge.ttf'));
  // "Your font" without one falls back.
  assert.equal(normalize({ font: { charge: 'own' } }).font.charge, '');
});

test('new media are counted for storage and undo, and shared between undo steps', async () => {
  const lato = fontUrl(await fontBytes());
  const s1 = wavUrl({});
  const t = normalize({ font: { id: 'own', own: lato }, sounds: { back: s1 }, boot: { shutdown: { kind: 'image', image: SCREEN_PNG_URL } } });
  const media = S.mediaOf(t);
  for (const m of [lato, s1, SCREEN_PNG_URL]) assert.ok(media.includes(m));
  // An undo step is a copy of the model: the long strings are the same
  // strings, so they cost nothing more (ui.js counts only new ones).
  const step = S.copy(t);
  step.sounds.back = s1;
  const before = new Set(S.mediaOf(t));
  assert.equal(S.mediaOf(normalize(step)).filter((m) => !before.has(m)).length, 0);
});

// ---------------------------------------------------------------- strict font check, rebuilt sounds (review of #3-#5)

// A small sfnt toolkit for crafted fonts: tables in directory order, rebuilt
// with correct checksums, so each case fails on the rule it is about.
function sfntTables(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  for (let i = 0; i < v.getUint16(4); i++) {
    const o = 12 + i * 16;
    out.push({ tag: String.fromCharCode(...bytes.subarray(o, o + 4)), data: bytes.slice(v.getUint32(o + 8), v.getUint32(o + 8) + v.getUint32(o + 12)) });
  }
  return { flavor: v.getUint32(0), tables: out };
}
function sfntSum(d) {
  const p = new Uint8Array((d.length + 3) & ~3);
  p.set(d);
  const v = new DataView(p.buffer);
  let s = 0;
  for (let i = 0; i < p.length; i += 4) s = (s + v.getUint32(i)) >>> 0;
  return s;
}
function sfntBuild({ flavor, tables }) {
  let size = 12 + 16 * tables.length;
  const at = tables.map((t) => {
    const a = size;
    size += (t.data.length + 3) & ~3;
    return a;
  });
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  v.setUint32(0, flavor);
  v.setUint16(4, tables.length);
  tables.forEach((t, i) => {
    const o = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[o + k] = t.tag.charCodeAt(k);
    v.setUint32(o + 4, sfntSum(t.data));
    v.setUint32(o + 8, at[i]);
    v.setUint32(o + 12, t.data.length);
    out.set(t.data, at[i]);
  });
  return out;
}
// edits: { tag: (DataView, bytes) => void | Uint8Array (a new table) }
function edit(bytes, edits) {
  const f = sfntTables(bytes);
  for (const t of f.tables) {
    if (!edits[t.tag.trim()]) continue;
    const d = t.data.slice();
    const r = edits[t.tag.trim()](new DataView(d.buffer), d);
    t.data = r instanceof Uint8Array ? r : d;
  }
  for (const [tag, fn] of Object.entries(edits)) {
    if (!f.tables.some((t) => t.tag.trim() === tag) && typeof fn === 'function' && fn.length === 0) f.tables.push({ tag: tag.padEnd(4), data: fn() });
  }
  return sfntBuild(f);
}
const u16s = (...xs) => {
  const b = new Uint8Array(xs.length * 2);
  const v = new DataView(b.buffer);
  xs.forEach((x, i) => v.setUint16(i * 2, x & 0xffff));
  return b;
};
// A format 4 cmap (platform 3, encoding `enc`) mapping one code point to `gid`.
function cmap4(cp, gid, { enc = 1, searchRange = 4 } = {}) {
  const head = u16s(0, 1, 3, enc, 0, 12);
  const sub = u16s(4, 32, 0, 4, searchRange, 1, 0, cp, 0xffff, 0, cp, 0xffff, (gid - cp) & 0xffff, 1, 0, 0);
  return new Uint8Array([...head, ...sub]);
}
// Replace glyph `g` of a TrueType font by `glyph` (loca updated).
function replaceGlyph(bytes, g, glyph) {
  const f = sfntTables(bytes);
  const get = (tag) => f.tables.find((t) => t.tag === tag);
  const long = new DataView(get('head').data.buffer).getInt16(50) === 1;
  const loca = get('loca');
  const lv = new DataView(loca.data.buffer);
  const off = (i) => (long ? lv.getUint32(i * 4) : lv.getUint16(i * 2) * 2);
  const n = loca.data.length / (long ? 4 : 2);
  const offs = Array.from({ length: n }, (_, i) => off(i));
  const padded = new Uint8Array((glyph.length + 3) & ~3);
  padded.set(glyph);
  const glyf = get('glyf');
  glyf.data = new Uint8Array([...glyf.data.subarray(0, offs[g]), ...padded, ...glyf.data.subarray(offs[g + 1])]);
  const delta = padded.length - (offs[g + 1] - offs[g]);
  const nl = new Uint8Array(loca.data.length);
  const nv = new DataView(nl.buffer);
  for (let i = 0; i < n; i++) {
    const x = i > g ? offs[i] + delta : offs[i];
    if (long) nv.setUint32(i * 4, x);
    else nv.setUint16(i * 2, x / 2);
  }
  loca.data = nl;
  return sfntBuild(f);
}
// A minimal CFF (OpenType) font with `glyphs` glyphs, for the CFF rules.
function cffFont({ charstrings = 2, glyphs = 2, cid = false, lastOffset = null } = {}) {
  const top = [28, 0, 0, 17, ...(cid ? [28, 0, 30, 28, 0, 40, 12, 36] : [])];
  const nameIdx = [0, 1, 1, 1, 5, ...'Test'.split('').map((c) => c.charCodeAt(0))];
  const topIdx = [0, 1, 1, 1, 1 + top.length, ...top];
  const head = [1, 0, 4, 1];
  const csAt = head.length + nameIdx.length + topIdx.length + 4;
  top[1] = csAt >> 8;
  top[2] = csAt & 0xff;
  const topIdx2 = [0, 1, 1, 1, 1 + top.length, ...top];
  const offs = Array.from({ length: charstrings + 1 }, (_, i) => i + 1);
  if (lastOffset !== null) offs[charstrings] = lastOffset;
  const cs = [0, charstrings, 1, ...offs, ...Array(charstrings).fill(14)];
  const cff = new Uint8Array([...head, ...nameIdx, ...topIdx2, 0, 0, 0, 0, ...cs]);
  const headT = new Uint8Array(54);
  const hv = new DataView(headT.buffer);
  hv.setUint32(0, 0x10000);
  hv.setUint32(12, 0x5f0f3cf5);
  hv.setUint16(18, 1000);
  const hhea = new Uint8Array(36);
  const hh = new DataView(hhea.buffer);
  hh.setUint32(0, 0x10000);
  hh.setInt16(4, 800);
  hh.setInt16(6, -200);
  hh.setUint16(34, glyphs);
  const name = new Uint8Array([...u16s(0, 1, 18, 3, 1, 0x409, 1, 8, 0), 0, 84, 0, 101, 0, 115, 0, 116]);
  return sfntBuild({ flavor: 0x4f54544f, tables: [
    { tag: 'CFF ', data: cff }, { tag: 'cmap', data: cmap4(0x41, 1) }, { tag: 'head', data: headT }, { tag: 'hhea', data: hhea },
    { tag: 'hmtx', data: new Uint8Array(glyphs * 4) }, { tag: 'maxp', data: new Uint8Array([0, 0, 0x50, 0, glyphs >> 8, glyphs & 0xff]) }, { tag: 'name', data: name },
  ] });
}

test('strict font check: every bundled font passes, and the CFF path reads a real CFF font', async () => {
  for (const dir of await readdir(join(root, 'web', 'fonts'))) {
    for (const f of (await readdir(join(root, 'web', 'fonts', dir))).filter((x) => x.endsWith('.ttf'))) assert.equal(fontInfo(await readFile(join(root, 'web', 'fonts', dir, f))).kind, 'TrueType', f);
  }
  assert.equal(fontInfo(cffFont()).kind, 'OpenType (CFF)');
  assert.equal(fontInfo(cffFont()).family, 'Test');
});

test('strict font check: each fault stb_truetype would trip on is refused with its reason', async () => {
  const lato = await fontBytes();
  const L = sfntTables(lato);
  const glyphs = new DataView(L.tables.find((t) => t.tag === 'maxp').data.buffer).getUint16(4);
  // Directory faults, written straight into the table directory.
  const dir = (fn) => {
    const b = sfntBuild(sfntTables(lato));
    fn(new DataView(b.buffer), b);
    return b;
  };
  const entry = (b, tag) => {
    const v = new DataView(b.buffer);
    for (let i = 0; i < v.getUint16(4); i++) if (String.fromCharCode(...b.subarray(12 + i * 16, 16 + i * 16)) === tag) return 12 + i * 16;
    return -1;
  };
  const cases = [
    ['a table listed twice', dir((v, b) => b.set([0x63, 0x6d, 0x61, 0x70], entry(b, 'post'))), /lists its cmap table twice/],
    ['overlapping tables', dir((v, b) => v.setUint32(entry(b, 'post') + 8, v.getUint32(entry(b, 'glyf') + 8) + 4)), /tables overlap/],
    ['a table past the end', dir((v, b) => v.setUint32(entry(b, 'post') + 12, b.length)), /runs outside the file/],
    ['a wrong checksum', dir((v, b) => (b[v.getUint32(entry(b, 'post') + 8)] ^= 1)), /checksum of its post table is wrong/],
    ['hhea cut to 0 bytes', edit(lato, { hhea: () => new Uint8Array(0) }), /hhea table is broken/],
    ['hhea cut to 20 bytes', edit(lato, { hhea: (d, b) => b.slice(0, 20) }), /hhea table is broken/],
    ['ascent 32767, descent -32768', edit(lato, { hhea: (d) => (d.setInt16(4, 32767), d.setInt16(6, -32768)) }), /line height/],
    ['unitsPerEm 16, ascent 3000, descent -3000', edit(lato, { head: (d) => d.setUint16(18, 16), hhea: (d) => (d.setInt16(4, 3000), d.setInt16(6, -3000)) }), /line height/],
    ['more metrics than glyphs', edit(lato, { hhea: (d) => d.setUint16(34, glyphs + 1) }), /more metrics than glyphs/],
    ['hmtx too short', edit(lato, { hmtx: (d, b) => b.slice(0, 10) }), /hmtx table is broken/],
    ['loca pointing past glyf', edit(lato, { loca: (d, b) => (b.length === (glyphs + 1) * 4 ? d.setUint32(b.length - 4, 0x7fffffff) : d.setUint16(b.length - 2, 0xffff)) }), /loca table points outside/],
    ['a contour of one off-curve point', replaceGlyph(lato, 1, new Uint8Array([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])), /glyph 1 of its glyf table is broken/],
    ['a composite made of itself', replaceGlyph(lato, 1, new Uint8Array([0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 1, 0, 0])), /made of itself/],
    ['a composite placed by matched points', replaceGlyph(lato, 1, new Uint8Array([0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0])), /matched points/],
    ['a character map pointing past the glyphs', edit(lato, { cmap: () => cmap4(0x41, glyphs + 5) }), /points at glyphs the font does not have/],
    ['no Unicode character map', edit(lato, { cmap: () => cmap4(0x41, 1, { enc: 0 }) }), /no Unicode character map/],
    ['a character map search range that lies', edit(lato, { cmap: () => cmap4(0x41, 1, { searchRange: 8 }) }), /cmap table is broken/],
    ['kern counting more pairs than it holds', edit(lato, { kern: () => u16s(0, 1, 0, 32, 1, 1000, 0, 0, 0) }), /kern table is broken/],
    ['GPOS lookups outside the table', edit(lato, { GPOS: () => u16s(1, 0, 0, 0, 10, 1, 500) }), /GPOS table is broken/],
    ['CFF outlines that do not match the glyph count', cffFont({ charstrings: 3 }), /do not match its glyph count/],
    ['a CFF INDEX running past the table', cffFont({ lastOffset: 200 }), /CFF table is broken/],
    ['a CID-keyed CFF font', cffFont({ cid: true }), /CID-keyed/],
  ];
  for (const [what, bytes, why] of cases) {
    assert.throws(() => fontInfo(bytes), why, what);
    const back = normalize({ font: { id: 'own', own: fontUrl(bytes) } });
    assert.equal(back.font.own, '', `${what}: dropped from an opened theme`);
  }
});

test('font metrics in the preview are bounded whatever the font says', async () => {
  const { fontMetrics, lineBox } = await import('../web/render.js');
  const lato = await fontBytes();
  const crafted = edit(lato, { head: (d) => d.setUint16(18, 16), hhea: (d) => (d.setInt16(4, 32767), d.setInt16(6, -32768)) });
  const m = fontMetrics(crafted);
  assert.ok(lineBox(m, 22).height <= 4 * 22, 'the text canvas stays small');
  assert.doesNotThrow(() => fontMetrics(edit(lato, { hhea: () => new Uint8Array(0) })));
  assert.deepEqual(fontMetrics(lato), { upm: 2000, asc: 1974, desc: -426, gap: 0 }, 'ordinary fonts are read as before');
  assert.ok(lineBox({ upm: 16, asc: 32767, desc: -32768, gap: 0 }, 30).height <= 120);
});

test('a modified font copy is never much larger than the font', async () => {
  const { scaleEm, renameFont } = await import('../web/ttf.js');
  // 64 directory entries over one 64 KB table: fontInfo refuses it, and the
  // copy (one table per entry) is refused too instead of growing to 4 MB.
  const lato = await fontBytes();
  const f = sfntTables(lato);
  const big = new Uint8Array(65536);
  const tables = [...f.tables.filter((t) => ['head', 'name'].includes(t.tag)), ...Array.from({ length: 62 }, (_, i) => ({ tag: `X${String(i).padStart(3, '0')}`, data: big }))];
  const built = sfntBuild({ flavor: f.flavor, tables });
  // Point every X table at the same bytes (overlapping entries).
  const v = new DataView(built.buffer);
  const first = v.getUint32(12 + 2 * 16 + 8);
  for (let i = 2; i < 64; i++) v.setUint32(12 + i * 16 + 8, first);
  const small = built.slice(0, first + 65536);
  assert.throws(() => fontInfo(small), /overlap/);
  assert.throws(() => scaleEm(small, 0.8), /too large/);
  assert.throws(() => renameFont(small, 'x'), /too large/);
  assert.ok(scaleEm(lato, 0.8).length <= lato.length + 64);
});

test('sounds are rebuilt as canonical 16-bit PCM, from the page or an opened file', async () => {
  const { wavRebuild } = await import('../web/wav.js');
  const tone = wav({ rate: 22050, seconds: 0.1 });
  // Junk after the data never reaches the archive.
  const junk = new Uint8Array([...tone, ...new Uint8Array(4000).fill(0x41)]);
  const r = wavRebuild(junk);
  assert.equal(r.bytes.length, tone.length);
  assert.deepEqual([...r.bytes], [...tone], 'a canonical 16-bit file is rebuilt to the same bytes');
  // Two fmt chunks (the first one IMA ADPCM, the second PCM) are refused.
  const fmtIma = new Uint8Array([0x66, 0x6d, 0x74, 0x20, 16, 0, 0, 0, 0x11, 0, 1, 0, 0x22, 0x56, 0, 0, 0x44, 0xac, 0, 0, 2, 0, 16, 0]);
  const two = new Uint8Array([...tone.subarray(0, 12), ...fmtIma, ...tone.subarray(12)]);
  new DataView(two.buffer).setUint32(4, two.length - 8, true);
  assert.throws(() => wavRebuild(two), /two format chunks/);
  // Other formats become 16-bit PCM with the same samples.
  const pcm = (bits, float = false) => {
    const n = 100;
    const align = bits / 8;
    const b = new Uint8Array(44 + n * align);
    const v = new DataView(b.buffer);
    b.set([0x52, 0x49, 0x46, 0x46], 0);
    v.setUint32(4, 36 + n * align, true);
    b.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8);
    v.setUint32(16, 16, true);
    v.setUint16(20, float ? 3 : 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true);
    v.setUint32(28, 8000 * align, true);
    v.setUint16(32, align, true);
    v.setUint16(34, bits, true);
    b.set([0x64, 0x61, 0x74, 0x61], 36);
    v.setUint32(40, n * align, true);
    for (let i = 0; i < n; i++) {
      const s = ((i * 997) % 65536) - 32768; // a 16-bit value
      const o = 44 + i * align;
      if (bits === 8) b[o] = (s >> 8) + 128;
      else if (bits === 24) (v.setUint8(o, 0x7f), v.setInt16(o + 1, s, true));
      else if (float) v.setFloat32(o, s / 32767, true);
      else if (bits === 32) v.setInt32(o, s * 65536 + 0x7fff, true);
      else v.setInt16(o, s, true);
    }
    return b;
  };
  const want = (i) => ((i * 997) % 65536) - 32768;
  for (const [bits, float, tol] of [[8, false, 255], [24, false, 0], [32, false, 0], [32, true, 1]]) {
    const out = wavRebuild(pcm(bits, float)).bytes;
    const v = new DataView(out.buffer);
    assert.equal(v.getUint16(34, true), 16, `${bits}-bit${float ? ' float' : ''}: rebuilt as 16-bit`);
    assert.equal(out.length, 44 + 200, 'one fmt chunk, one data chunk, nothing else');
    for (let i = 0; i < 100; i++) assert.ok(Math.abs(v.getInt16(44 + i * 2, true) - (float ? Math.max(-32767, want(i)) : want(i))) <= tol, `${bits}-bit sample ${i}`);
  }
  // In a theme the stored sound is the rebuilt one, and so is the file.
  const url = 'data:audio/wav;base64,' + Buffer.from(junk).toString('base64');
  const t = normalize({ sounds: { back: url } });
  assert.notEqual(t.sounds.back, url);
  assert.deepEqual([...Buffer.from(t.sounds.back.split(',')[1], 'base64')], [...tone]);
  assert.equal(normalize(t).sounds.back, t.sounds.back, 'rebuilding is stable');
  const files = unzip(await exportTheme({ sounds: { back: url } }));
  assert.deepEqual([...files.get('sound/back.wav')], [...tone]);
  assert.deepEqual(normalize({ sounds: { back: 'data:audio/wav;base64,' + Buffer.from(two).toString('base64') } }).sounds, {});
});

test('nothing in an archive is packed past 100:1, so neither muOS (1000) nor musth (200) refuses it; WAVs are stored', async () => {
  const silence = wav({ rate: 48000, channels: 2, seconds: 4.9 }).map((x, i) => (i < 44 ? x : 0));
  const url = 'data:audio/wav;base64,' + Buffer.from(silence).toString('base64');
  const zip = await exportTheme({ sounds: { startup: url } });
  const b = Buffer.from(zip);
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = b.readUInt32LE(end + 16);
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    const method = b.readUInt16LE(p + 10);
    const csize = b.readUInt32LE(p + 20);
    const size = b.readUInt32LE(p + 24);
    const name = b.toString('utf8', p + 46, p + 46 + b.readUInt16LE(p + 28));
    if (name.endsWith('.wav')) assert.equal(method, 0, `${name} is stored`);
    if (csize) assert.ok(size / csize <= 100, `${name}: ${size}/${csize}`);
    p += 46 + b.readUInt16LE(p + 28) + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  const { checkArchive } = await import('../web/zipcheck.js');
  const rules = JSON.parse(await readFile(join(root, 'web', 'console-rules.json'), 'utf8'));
  assert.doesNotThrow(() => checkArchive(zip, rules.archive));
});

test('the checked-media cache keeps only what the caller still holds; history lists what it holds', async () => {
  const S2 = await import('../web/scheme.js');
  const { createHistory } = await import('../web/history.js');
  const a = wavUrl({ seconds: 0.05 });
  const b = wavUrl({ seconds: 0.06 });
  normalize({ sounds: { back: a, confirm: b } });
  assert.ok(S2.checkedCount() >= 2);
  S2.keepChecked(new Set([a]));
  assert.equal(S2.checkedCount(), 1);
  S2.keepChecked(new Set());
  assert.equal(S2.checkedCount(), 0);
  const h = createHistory('a', { limit: 2 });
  h.commit('b');
  h.commit('c');
  h.commit('d');
  h.undo();
  assert.deepEqual(h.held(), ['b', 'c', 'd'], 'undo steps, the present and redo steps; the dropped step is gone');
});

test('boot pictures are checked like every other picture when a file is opened', async () => {
  const { pictureSlots, checkPictures } = await import('../web/media.js');
  const bad = 'data:image/png;base64,' + Buffer.concat([Buffer.from(SCREEN_PNG).subarray(0, 33), Buffer.from('junk')]).toString('base64');
  const t = normalize({ boot: { reboot: { kind: 'image', image: bad }, shutdown: { kind: 'image', image: SCREEN_PNG_URL } } });
  assert.deepEqual(pictureSlots(t).map((s) => s.label), ['the reboot picture', 'the shutdown picture']);
  const r = await checkPictures(t, async (u) => {
    if (u === bad) throw new Error('no');
  });
  assert.deepEqual(r.dropped, ['the reboot picture']);
  assert.equal(normalize(r.theme).boot.reboot.kind, 'console');
  assert.equal(normalize(r.theme).boot.shutdown.kind, 'image');
});

test('sound names are exactly the twelve audio.c loads (snd_names, common/platform/audio.c, 2606.0)', () => {
  const AUDIO_C = ['confirm', 'back', 'keypress', 'navigate', 'error', 'muos', 'reboot', 'shutdown', 'startup', 'info_open', 'info_close', 'option'];
  assert.deepEqual([...SOUND_NAMES].sort(), [...AUDIO_C].sort());
});

test('a boot picture\'s JSON takes the top and the bottom colour from their own slots', async () => {
  const t = normalize({ boot: { bootlogo: { kind: 'drawn' } }, overrides: { 'boot.background': '#102030', 'boot.gradient': '#a0b0c0' } });
  const files = unzip(await exportAny(t, { boot: { bootlogo: SCREEN_PNG } }));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(files.get('bootlogo.json'))), { background_colour: '102030', background_gradient_colour: 'A0B0C0' });
});

test('a kept draft\'s own font is asked about once per tab, by a hash of its bytes', async () => {
  const { fontHash, draftFontDecision, rememberFontAnswer } = await import('../web/media.js');
  const tab = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
  };
  const lato = await fontBytes();
  const other = await fontBytes('space-mono', 'SpaceMono-Regular.ttf');
  const h = await fontHash(lato);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(await fontHash(lato.slice()), h, 'the same bytes give the same hash');
  assert.notEqual(await fontHash(other), h);
  // First load in a tab: ask. The answer holds for reloads in that tab.
  const first = tab();
  assert.equal(draftFontDecision(first, h), 'ask');
  rememberFontAnswer(first, h, true);
  assert.equal(draftFontDecision(first, h), 'keep', 'a reload in the same tab does not ask');
  // A draft whose font was changed by anything else asks again.
  assert.equal(draftFontDecision(first, await fontHash(other)), 'ask');
  // Leaving it out is remembered too.
  rememberFontAnswer(first, h, false);
  assert.equal(draftFontDecision(first, h), 'drop');
  // A new tab (its own session storage) asks again.
  assert.equal(draftFontDecision(tab(), h), 'ask');
  // No storage at all: it always asks.
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(draftFontDecision(broken, h), 'ask');
  assert.doesNotThrow(() => rememberFontAnswer(broken, h, true));
  // The structural check runs on every load whatever was remembered: a
  // broken font is dropped from the draft even if this tab said keep.
  const bad = edit(lato, { hhea: () => new Uint8Array(0) });
  rememberFontAnswer(first, await fontHash(bad), true);
  assert.equal(normalize({ font: { id: 'own', own: fontUrl(bad) } }).font.own, '');
});

// ---------------------------------------------------------------- bundled variants: design rules

// The rules the nine variants are held to (tools/variant-rules.mjs), with
// their intent in tests/vectors/variant-design.json: unit, type scale, and
// every named colour with its role and OKLCH. They assert rules, not
// pixels: a variant may change as long as it keeps them.
const R = await import('../tools/variant-rules.mjs');
const { oklch: fromOklch, contrast: ratio, over: overlay } = await import('../tools/colour.mjs');
const { lineBox, fontMetrics, boxArtBox } = await import('../web/render.js');
const { fontById } = await import('../web/fonts.js');
const DESIGN_FILE = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'variant-design.json'), 'utf8'));
const DESIGN = DESIGN_FILE.variants;

async function designed() {
  const out = [];
  for (const [file, t] of await bundledVariants()) {
    const raw = JSON.parse(await readFile(join(root, 'web', 'variants', file), 'utf8'));
    out.push({ file, t, raw, d: DESIGN[file] });
  }
  return out;
}

test('variant palettes: every named colour has a role and is the OKLCH colour its design names', async () => {
  const vs = await designed();
  assert.deepEqual(vs.map((v) => v.file).sort(), Object.keys(DESIGN).sort());
  for (const { file, t, d } of vs) {
    assert.deepEqual(t.colors.map((c) => c.id).sort(), Object.keys(d.colours).sort(), file);
    for (const c of t.colors) {
      const want = d.colours[c.id];
      assert.ok(want.roles.length > 0, `${file}: ${c.name} has a role`);
      assert.equal(c.value, fromOklch(...want.oklch), `${file}: ${c.name} is OKLCH ${want.oklch}`);
      assert.equal(c.name, want.name, `${file}: ${c.id}`);
    }
  }
});

test('variant colours: every part links to a named colour, none is unused, none is a near-duplicate', async () => {
  for (const { file, t, raw } of await designed()) {
    assert.deepEqual(R.stray(t), [], `${file}: colours not from the palette`);
    assert.deepEqual(R.unusedColours(t), [], `${file}: unused named colours`);
    assert.deepEqual(R.nearDuplicates(t), [], `${file}: near-duplicates`);
    for (const k of Object.keys(raw.overrides || {})) assert.ok(SLOTS[k] && SLOTS[k].alpha, `${file}: ${k} is an own colour, not an opacity`);
  }
});

test('variant contrast: every text, icon and indicator clears its floor against what is really behind it', async () => {
  for (const { file, t, d } of await designed()) {
    const pairs = R.textPairs(t);
    const faults = pairs.filter((p) => p.ratio < R.FLOOR[p.kind] && !d.exceptions[p.what]);
    assert.deepEqual(faults.map((p) => `${p.what}: ${p.fg} on ${p.bg} ${p.ratio.toFixed(2)}:1`), [], file);
    // A documented exception must still be in use, or it goes.
    for (const what of Object.keys(d.exceptions)) assert.ok(pairs.some((p) => p.what === what && p.ratio < R.FLOOR[p.kind]), `${file}: stale exception ${what}`);
  }
});

test('variant focus: the focused row differs by lightness, not by hue alone', async () => {
  for (const { file, t } of await designed()) {
    const L = layout(t);
    for (const y of [L.content.y + 4, L.content.y + L.content.height - 4]) {
      for (const bg of R.wallAt(t, 'settings', [y])) {
        const row = overlay(col(t, 'item.fill'), t.list.panelAlpha, bg);
        const focus = overlay(col(t, 'focusItem.fill'), t.list.focusFill, row);
        const fill = ratio(focus, row);
        const mark = t.list.mark !== 'none' && t.list.markWidth >= 2 ? ratio(col(t, 'focusItem.mark'), focus) : 1;
        const text = ratio(col(t, 'focusItem.text'), col(t, 'item.text'));
        assert.ok(fill >= 1.1 || mark >= 3, `${file}: focus fill ${fill.toFixed(2)}:1, mark ${mark.toFixed(2)}:1`);
        assert.ok(fill >= 1.1 || text >= 1.5, `${file}: text changes by ${text.toFixed(2)}:1`);
      }
    }
  }
});

test('variant rows fill the list area exactly, every variant', async () => {
  for (const { file, t } of await designed()) assert.equal(R.listLeftover(t), 0, file);
});

test('variant type: every text size comes from the variant\'s scale', async () => {
  for (const { file, t, d } of await designed()) {
    const sizes = { 'font.list': t.font.list, 'font.header': t.font.header, 'font.footer': t.font.footer, 'font.panel': t.font.panel };
    if (t.launcher.layout === 'pictures') {
      const layers = t.menu.layers[t.menu.template];
      for (const [role, l] of Object.entries(layers)) {
        if (l.size !== undefined && role !== 'tiles' && role !== 'dots') sizes[`${t.menu.template}.${role}`] = l.size;
        if (l.labelSize !== undefined && l.labels) sizes[`${t.menu.template}.${role}.labels`] = l.labelSize;
      }
    }
    for (const [slot, w] of [['all', t.wallpaper], ...Object.entries(t.wallpaper.screens)]) {
      if ((slot === 'all' || w.kind !== 'same') && w.decor && w.layers.text.on) sizes[`wallpaper.${slot}.text`] = w.layers.text.size;
    }
    for (const [role, b] of Object.entries(t.boot)) {
      if (b.kind !== 'drawn') continue;
      sizes[`boot.${role}.title`] = b.layers.title.size;
      if (b.layers.caption.text) sizes[`boot.${role}.caption`] = b.layers.caption.size;
    }
    for (const [k, v] of Object.entries(sizes)) assert.ok(d.type.includes(v), `${file}: ${k} ${v} is not in ${d.type}`);
  }
});

test('variant geometry: every size, padding, margin and radius the variant chooses is on its unit', async () => {
  // Whole units; radii may be half a unit; 15 is the frontend's fixed box
  // art gutter, allowed where a variant lines up with it. Strokes (borders,
  // marks, line thickness) and the places of text (set optically, by ink)
  // are not lengths of the grid.
  for (const { file, t, d } of await designed()) {
    const u = d.unit;
    const faults = [];
    const on = (k, v, step = u) => { if (v !== null && v !== undefined && v % step !== 0) faults.push(`${k} ${v}`); };
    const gutter = (k, v) => { if (v !== 15) on(k, v); };
    const G = t.geo;
    const L = layout(t);
    on('header.height', t.header.height);
    on('footer.height', t.footer.height);
    on('row pitch', L.content.panel);
    gutter('list.margin', t.list.margin);
    on('list content edge', t.list.margin + (t.list.mark === 'none' ? 0 : t.list.markWidth) + t.list.padLeft);
    on('glyphGap', G.glyphGap);
    for (const k of ['clockPadLeft', 'clockPadRight', 'statusPadLeft', 'statusPadRight', 'titlePadLeft', 'titlePadRight', 'msgPadTop', 'msgPadBottom', 'barHeight', 'barY']) on(k, G[k]);
    // The volume level: on the unit, or a hairline (Noir's 2 px).
    if (G.barProgressHeight > 2) on('barProgressHeight', G.barProgressHeight);
    // The volume bar: its side margin, and the three equal gaps around the
    // icon and the track inside it (render.js drawBar).
    gutter('bar side margin', (640 - G.barWidth) / 2);
    const barGaps = (G.barWidth - 4 - Math.min(G.barHeight - 8, 28) - Math.min(G.barProgressWidth, G.barWidth - 4)) / 3;
    on('bar inner gap', barGaps);
    on('hint edge (12 + spacing)', 12 + G.hintSpacing);
    gutter('counterSide', G.counterSide);
    on('counterPad', G.counterPad);
    for (const k of ['list.radius', 'launcher.cellRadius']) on(k, k === 'list.radius' ? t.list.radius : t.launcher.cellRadius, u / 2);
    for (const k of Object.keys(G).filter((x) => /Radius$/.test(x))) on(k, G[k], u / 2);
    if (L.grid) {
      const g = L.grid;
      on('grid cell', g.cell);
      on('grid gap', g.colW - g.cell);
      on('grid cell x', g.x + Math.floor((g.colW - g.cell) / 2));
      on('grid cell y', g.y + Math.floor((g.rowH - g.cell) / 2));
    }
    if (t.launcher.layout === 'pictures') {
      const tpl = t.menu.template;
      const layers = t.menu.layers[tpl];
      for (const [role, l] of Object.entries(layers)) {
        if (role === 'panel') for (const k of ['x', 'y', 'w', 'h']) on(`${tpl}.panel.${k}`, l[k]);
        if (role === 'panel') on(`${tpl}.panel.radius`, l.radius, u / 2);
        if (role === 'line') for (const k of ['x', 'y', 'w']) on(`${tpl}.line.${k}`, l[k]);
        if (role === 'dots') for (const k of ['y', 'size', 'gap']) on(`${tpl}.dots.${k}`, l[k]);
        if (role === 'tiles') {
          on(`${tpl}.tiles.gap`, l.gap);
          on(`${tpl}.tiles.y`, l.y);
          on(`${tpl}.tiles.radius`, l.radius, u / 2);
          if (l.rule === 'carousel') for (const k of ['w', 'size']) on(`${tpl}.tiles.${k}`, l[k]);
          const rects = sceneOps(t, 0, (s) => col(t, s)).filter((o) => o.op === 'rect' && TILE_PARTS.has(o.part) && o.x >= 0 && o.x + o.w <= 640);
          on(`${tpl} tiles start`, Math.min(...rects.map((r) => r.x)));
          on(`${tpl} tiles end`, Math.max(...rects.map((r) => r.x + r.w)));
        }
        if (role === 'tileFocus') on(`${tpl}.tileFocus.grow`, l.grow);
      }
    }
    for (const [slot, w] of [['all', t.wallpaper], ...Object.entries(t.wallpaper.screens)]) {
      if (!(slot === 'all' || w.kind !== 'same') || !w.decor) continue;
      for (const [role, l] of Object.entries(w.layers)) {
        if (!l.on) continue;
        for (const k of ['inset', 'gap', 'pad', 'margin']) if (l[k] !== undefined) on(`wallpaper.${slot}.${role}.${k}`, l[k]);
        if (l.radius !== undefined) on(`wallpaper.${slot}.${role}.radius`, l.radius, u / 2);
      }
    }
    assert.deepEqual(faults, [], file);
  }
});

test('variant text sits on the optical middle of its row, header, footer and the launcher\'s name label (cap height, by the renderer\'s rule)', async () => {
  for (const { file, t } of await designed()) {
    const f = fontById(t.font.id);
    const bytes = new Uint8Array(await readFile(join(root, 'web', 'fonts', f.id, f.file)));
    const o = R.opticalOffsets(t, lineBox, fontMetrics(bytes), R.capHeight(bytes));
    for (const [k, v] of Object.entries(o)) {
      // Text moves in whole pixels, so half a pixel is always reachable.
      assert.ok(Math.abs(v) <= DESIGN_FILE.optical.bound + 1e-9, `${file}: ${k} text ${v.toFixed(2)} px from the middle, more than ${DESIGN_FILE.optical.bound}`);
    }
  }
});


test('variant counter: clear of the box art wherever the console aligns it, or above it in the art\'s column', async () => {
  // The console's box art alignment moves the art inside its panel (15 px from
  // the list, the screen edge, the header and the footer). A counter outside
  // that panel is right for every alignment; one in the top strip of the art's
  // column clears the art centred and at the bottom, and a top-aligned art
  // covers it, as it covers the frontend's own counter in any theme.
  for (const { file, t } of await designed()) {
    const L = layout(t);
    const f = fontById(t.font.id);
    const box = lineBox(fontMetrics(new Uint8Array(await readFile(join(root, 'web', 'fonts', f.id, f.file)))), t.font.list);
    const art = boxArtBox(t, L);
    const panel = { x: t.boxart.listWidth + 15, y: t.header.height + 2 + 15, x1: 640 - 15, y1: 480 - t.footer.height - 2 - 15 };
    const k = L.counter;
    const h = box.height + 2 * (k.pad + k.border);
    const plain = col(t, 'counter.fillAlpha') === 0 && k.border === 0;
    // A plain folio is judged by its digits (cap top to baseline), a badge by its box.
    const top = plain ? k.top - 1 + box.ascent - box.height * 0.7 : k.top;
    const bottom = plain ? k.top - 1 + box.ascent : k.top + h;
    const right = k.align === 'right' ? 640 - k.side : k.align === 'left' ? k.side + 200 : 420;
    const left = k.align === 'left' ? k.side : right - 200;
    const outside = bottom <= panel.y || top >= panel.y1 || right <= panel.x || left >= panel.x1;
    const bottomArt = panel.y1 - art.h;
    assert.ok(outside || (bottom + 4 <= art.y && bottom + 4 <= bottomArt), `${file}: counter ${Math.round(top)}..${Math.round(bottom)} against the box art panel ${panel.y}..${panel.y1}`);
  }
});

test('variant pictures: the eight states differ only where the focus is, and stay out of the header and footer', async () => {
  for (const { file, t } of await designed()) {
    if (t.launcher.layout !== 'pictures') continue;
    const moving = new Set(['strip', 'carousel']);
    const tiles = templateLayers(t).find((l) => l.kind === 'tiles');
    const fixed = !moving.has(tiles.props.rule);
    const key = (o) => JSON.stringify(o);
    const still = (ops) => ops.filter((o) => !['picTitle', 'picDesc', 'picDots', 'picTiles', 'picTileFocus'].includes(o.part)).map(key);
    const base = sceneOps(t, 0, (s) => col(t, s));
    for (let f = 1; f < MENU_ITEMS.length; f++) {
      const ops = sceneOps(t, f, (s) => col(t, s));
      assert.deepEqual(still(ops), still(base), `${file}: focus ${f} moves a layer that is not the focus`);
      if (fixed) {
        // Every tile keeps its box from picture to picture, except the focused
        // one's growth.
        // Every tile that is focused in neither picture is the same in both:
        // its box, icon and name, every value of every drawing operation.
        const others = (list) => list.filter((o) => TILE_PARTS.has(o.part) && o.name !== MENU_ITEMS[0] && o.name !== MENU_ITEMS[f]).map(key);
        assert.deepEqual(others(ops), others(base), `${file}: focus ${f} changes a tile that is not the focus`);
      }
      const hh = t.header.height;
      const fh = t.footer.height;
      for (const o of ops) {
        if (o.op === 'hit' || o.op === 'image' || o.part === 'picBackdrop') continue;
        const h = o.op === 'icon' ? o.size : o.h;
        assert.ok(o.y >= hh && o.y + h <= 480 - fh, `${file}: focus ${f} ${o.part} ${o.op} at ${o.y}..${o.y + h} enters the header (${hh}) or footer (${480 - fh})`);
      }
    }
  }
});

test('variant windows: keys, the chosen option and passcode rows stand apart from what they sit on', async () => {
  for (const { file, t } of await designed()) {
    const apart = (what, a, b, min = 1.1) => assert.ok(ratio(a, b) >= min, `${file}: ${what} ${a} on ${b} is ${ratio(a, b).toFixed(2)}:1`);
    const keyFill = col(t, 'osk.fill');
    const key = overlay(col(t, 'osk.key'), col(t, 'osk.keyAlpha'), keyFill);
    const border = col(t, 'osk.keyBorderAlpha') > 0 ? ratio(overlay(col(t, 'osk.keyBorder'), col(t, 'osk.keyBorderAlpha'), keyFill), keyFill) : 1;
    assert.ok(ratio(key, keyFill) >= 1.1 || border >= 1.5, `${file}: keyboard keys vanish into the keyboard`);
    apart('focused key', overlay(col(t, 'osk.keyFocus'), col(t, 'osk.keyFocusAlpha'), keyFill), key);
    apart('chosen option', overlay(col(t, 'dlg.selection'), col(t, 'dlg.selectionAlpha'), col(t, 'dlg.fill')), col(t, 'dlg.fill'));
    for (const bg of R.wallAt(t, null, [240])) apart('passcode chosen row', overlay(col(t, 'roll.fill'), col(t, 'roll.fillAlpha'), bg), bg, 1.08);
    // A window has an edge over the veiled screen behind it: its fill stands
    // apart, or a border shows. Without one, the icons and rows it covers
    // look cut off rather than covered (the menu behind, in every state).
    const veiled = (dim) => [...new Set([...R.wallAt(t, 'main', [160, 240, 320]), ...R.wallAt(t, 'content', [160, 320])].map((bg) => overlay('#000000', dim, bg)))];
    for (const [what, fill, alpha, border, borderAlpha, dim] of [
      ['confirm dialog', 'dlg.fill', 'dlg.fillAlpha', 'dlg.border', 'dlg.borderAlpha', col(t, 'dlg.dim')],
      ['help window', 'help.fill', 'help.fillAlpha', 'help.border', 'help.borderAlpha', 155],
      ['progress window', 'help.fill', 'help.fillAlpha', 'help.border', 'help.borderAlpha', col(t, 'dlg.dim')],
    ]) {
      for (const bg of veiled(dim)) {
        const box = overlay(col(t, fill), col(t, alpha), bg);
        const edge = col(t, borderAlpha) > 0 ? ratio(overlay(col(t, border), col(t, borderAlpha), bg), bg) : 1;
        assert.ok(ratio(box, bg) >= 1.1 || edge >= 1.5, `${file}: the ${what} has no edge over ${bg} (fill ${ratio(box, bg).toFixed(2)}:1, border ${edge.toFixed(2)}:1)`);
      }
    }
  }
});

import { lvCentre, lvShift, cellIconAt, INFO_ITEMS, TITLES } from '../web/render.js';

// LVGL centres with C integer division (lv_obj_pos.c: parent / 2 - child / 2),
// which puts an odd child in an even parent 1 px further right or down than
// floor((parent - child) / 2). Measured on the console.
test('centring follows LVGL: half the parent minus half the child', () => {
  assert.equal(lvCentre(84, 63), 11); // Rail's 63 px menu icons in 84 px cells: 1 px right and down of 10
  assert.equal(lvCentre(136, 102), 17); // Mustard: even in even, as floor
  assert.equal(lvCentre(192, 144), 24);
  assert.equal(lvCentre(45, 20), 12); // odd parent: as floor
  assert.equal(lvCentre(45, 21), 12);
  // List labels: a 29 px line (Space Mono 20) or a 21 px line (Archivo Black
  // 20) in a 46 or 42 px row sits 1 px lower than floor centring; even lines
  // (Lato 22: 26, Crimson 25: 32, Atkinson Bold 20: 24) do not move.
  assert.equal(lvShift(46, 29), 1);
  assert.equal(lvShift(42, 29), 1);
  assert.equal(lvShift(46, 21), 1);
  for (const [row, line] of [[42, 26], [46, 26], [46, 32], [46, 24]]) assert.equal(lvShift(row, line), 0);
  // The launcher's name label: Noir's 35 px line (Space Mono 24) in its 46 px
  // label sits 1 px lower; Rail's 75 px label beside the rail (LEFT_MID on the
  // 480 px screen) starts at 203, not 202.
  assert.equal(lvShift(46, 35), 1);
  assert.equal(lvCentre(480, 75), 203);
  // Launcher cells: centred image, or TOP_MID below the border with labels below.
  assert.deepEqual(cellIconAt({ cell: 84, iconPx: 63, labelsBelow: false }, 18, 50), { x: 29, y: 61 });
  assert.deepEqual(cellIconAt({ cell: 120, iconPx: 63, labelsBelow: true, border: 2, imagePadTop: 6 }, 0, 0), { x: 29, y: 8 });
});

test('Information lists the frontend\'s own items in its order', () => {
  // module/ui/ui_muxshare.h INFO_ELEMENTS with the labels of common/display/language.c.
  assert.deepEqual(INFO_ITEMS.map(([, label]) => label), ['Community News', 'Activity Tracker', 'Screenshots', 'Storage Space', 'Input Tester', 'Device Details', 'Supporters and Credits', 'Reload Frontend', 'Third Party']);
});

// The frontend's ini reader keeps every character after '=' (vendor/mini
// parse_value, strtok_r with no delimiters), so the counter's separator must
// come out as " / " that way, like the stock theme's "COUNTER_TEXT_SEPARATOR = / ".
// The old line put two spaces before the slash on the console.
test('the counter separator reads as " / " on the console', () => {
  const lines = schemeFiles(normalize({}))['640x480/scheme/default.ini'].split('\n');
  const line = lines.find((l) => l.startsWith('COUNTER_TEXT_SEPARATOR'));
  assert.equal(line.slice(line.indexOf('=') + 1), ' / ');
});

test('header titles are the frontend\'s module titles', () => {
  // common/display/language.c: muxplore.title is "Explore"; "Explore Content" is the main menu item.
  // The content search, which the keyboard opens from, is "Search Content".
  assert.deepEqual(TITLES, { main: 'Main Menu', content: 'Explore', apps: 'Applications', settings: 'Configuration', info: 'Information', passcode: 'Passcode', search: 'Search Content' });
});

test('variant boot, charge, reboot and shutdown pictures: drawn, composed as designed, placed to the pixel, aligned by ink', async () => {
  const { splashOps, SPLASH_ROLES } = await import('../web/scene.js');
  const shapes = new Set();
  for (const { file, t, d } of await designed()) {
    const f = fontById(t.font.id);
    const bytes = new Uint8Array(await readFile(join(root, 'web', 'fonts', f.id, f.file)));
    const env = { splashOps, lineBox, metrics: fontMetrics(bytes), cap: R.capHeight(bytes) };
    const u = d.unit;
    const B = d.boot;
    assert.ok(B.at % u === 0, `${file}: anchor ${B.at} on the unit`);
    for (const [k, gap] of Object.entries(B.gaps)) assert.ok(gap % u === 0, `${file}: gap ${k} ${gap} on the unit`);
    for (const role of Object.keys(SPLASH_ROLES)) {
      const b = t.boot[role];
      assert.equal(b.kind, 'drawn', `${file}: ${role} is drawn from the theme`);
      const { title, line, caption } = b.layers;
      assert.ok(line.w % u === 0, `${file}: ${role} line length ${line.w} on the unit`);
      if (line.on) assert.equal(line.align, title.align, `${file}: ${role} line and name aligned alike`);
      if (caption.text) assert.equal(caption.align, title.align, `${file}: ${role} caption and name aligned alike`);
      const g = R.splashGroup(t, role, env);
      const item = (r) => g.items.find((i) => i.part === { title: 'bootTitle', line: 'bootLine', caption: 'bootCaption' }[r]);
      // Vertically: the designed arrangement, within the half pixel a
      // whole-pixel place costs (1 px allowed).
      if (B.arrange === 'beside') {
        const bar = item('line');
        assert.ok(Math.abs(item('title').top - bar.top) <= 1, `${file}: ${role} name's cap top on the bar's top`);
        if (caption.text) assert.ok(Math.abs(item('caption').bottom - bar.bottom) <= 1, `${file}: ${role} caption's baseline on the bar's bottom`);
      } else {
        const seq = B.arrange === 'label' ? B.order.filter((r) => r !== 'caption') : B.order;
        const kept = seq.filter((r) => (r === 'caption' ? Boolean(caption.text) : r === 'line' ? line.on : true));
        const items = kept.map(item);
        items.slice(1).forEach((it, i) => {
          const want = B.gaps[`${kept[i]}-${kept[i + 1]}`];
          const got = it.top - items[i].bottom;
          assert.ok(Math.abs(got - want) <= 1, `${file}: ${role} ${kept[i]} to ${kept[i + 1]} is ${got.toFixed(1)}, designed ${want}`);
        });
        if (B.arrange === 'label' && caption.text) {
          const bar = item('line');
          const c = item('caption');
          assert.ok(Math.abs((c.top + c.bottom) / 2 - (bar.top + bar.bottom) / 2) <= 1, `${file}: ${role} caption centred in its bar`);
        }
      }
      const groupItems = B.arrange === 'label' ? g.items.filter((i) => i.part !== 'bootCaption') : g.items;
      const top = Math.min(...groupItems.map((i) => i.top));
      const bottom = Math.max(...groupItems.map((i) => i.bottom));
      const at = B.anchor === 'middle' ? (top + bottom) / 2 : B.anchor === 'top' ? top : bottom;
      assert.ok(Math.abs(at - B.at) <= 1, `${file}: ${role} ${B.anchor} at ${at.toFixed(1)}, designed ${B.at}`);
      // Horizontally, by ink (glyph boxes from the font): a left or right
      // aligned picture keeps its layers on one column (the line's edge, or
      // the name's ink beside a bar), within a pixel; a centred one is
      // centred with nothing moved across.
      const ops = splashOps(b.layers, (sl) => col(t, sl), t.name, { backdrop: false });
      const ink = (o) => R.inkSpan(bytes, o.text, o.size, o.align === 'left' ? o.x : o.align === 'right' ? o.x + o.w : o.x + o.w / 2, o.align);
      const texts = ops.filter((o) => o.op === 'text');
      const bar = ops.find((o) => o.op === 'line');
      if (title.align === 'center') {
        for (const l of [title, line, caption]) assert.equal(l.x, 0, `${file}: ${role} a centred picture moves nothing across`);
      } else {
        const edge = title.align === 'left' ? (o) => ink(o).left : (o) => ink(o).right;
        const column = B.arrange === 'beside' || !bar ? edge(texts[0]) : title.align === 'left' ? bar.x : bar.x + bar.w;
        // A caption set inside a bar keeps the bar's inset from its edge.
        const columnOf = (o) => (B.arrange === 'label' && o.part === 'bootCaption' ? column + (title.align === 'left' ? B.inset : -B.inset) : column);
        for (const o of texts) assert.ok(Math.abs(edge(o) - columnOf(o)) <= 1, `${file}: ${role} ${o.part} ink at ${edge(o).toFixed(1)}, column ${columnOf(o)}`);
      }
      for (const o of ops) assert.ok(o.y >= 0 && o.y + o.h <= 480 && o.x >= 0 && o.x + o.w <= 640, `${file}: ${role} ${o.part} on the screen`);
    }
    // Each variant composes its pictures its own way: the arrangement,
    // alignment, anchor and the line's shape (short, long or a bar; across or
    // upright) make a shape no other variant shares.
    const r = t.boot.reboot.layers;
    const lineShape = !r.line.on ? 'none' : r.line.thick > r.line.w ? 'upright' : r.line.thick >= 20 ? 'block' : r.line.w >= 400 ? 'long' : 'short';
    shapes.add(JSON.stringify([B.arrange, r.title.align, B.anchor, B.at, lineShape, B.order.indexOf('line')]));
  }
  assert.equal(shapes.size, Object.keys(DESIGN).length, 'two variants share a composition');
});

test('drawn pictures: the line follows an alignment and every layer can move across; the defaults draw as before', async () => {
  const { splashOps, defaultSplash } = await import('../web/scene.js');
  const c = () => '#000000';
  const base = splashOps(defaultSplash('reboot'), c, 'Name');
  const line = base.find((o) => o.part === 'bootLine');
  assert.deepEqual([line.x, line.w], [284, 72], 'a centred line as before');
  assert.equal(base.find((o) => o.part === 'bootTitle').x, 40);
  const left = splashOps({ ...defaultSplash('reboot'), line: { ...defaultSplash('reboot').line, align: 'left', x: 4 }, title: { ...defaultSplash('reboot').title, x: -3 } }, c, 'Name');
  assert.equal(left.find((o) => o.part === 'bootLine').x, 44);
  assert.equal(left.find((o) => o.part === 'bootTitle').x, 37);
  const right = splashOps({ ...defaultSplash('reboot'), line: { ...defaultSplash('reboot').line, align: 'right' } }, c, 'Name');
  assert.equal(right.find((o) => o.part === 'bootLine').x, 640 - 40 - 72);
  // Opened values are kept in range.
  const t = normalize({ boot: { reboot: { kind: 'drawn', layers: { line: { align: 'sideways', x: 999 }, title: { x: -999 } } } } });
  assert.equal(t.boot.reboot.layers.line.align, 'center');
  assert.equal(t.boot.reboot.layers.line.x, 40);
  assert.equal(t.boot.reboot.layers.title.x, -40);
});

test('musth.json keeps a later colour link that another later link would otherwise take over', async () => {
  // The boot pictures' bottom colour follows their top colour by default;
  // with the top linked elsewhere, a bottom left on the screen background
  // must survive the save.
  const theme = { colors: [{ id: 'bg', name: 'Bg', value: '#101010' }, { id: 'top', name: 'Top', value: '#f0f0f0' }], links: { 'screen.background': 'bg', 'boot.background': 'top', 'boot.gradient': 'bg' }, boot: { reboot: { kind: 'drawn' } } };
  const files = unzip(await exportAny(theme, { boot: { reboot: SCREEN_PNG } }));
  const reopened = normalize(JSON.parse(new TextDecoder().decode(files.get('musth.json'))));
  assert.equal(col(reopened, 'boot.gradient'), '#101010');
  assert.equal(col(reopened, 'boot.background'), '#f0f0f0');
  // An untouched later link is still left out of the file.
  const plain = JSON.parse(new TextDecoder().decode(unzip(await exportAny({ colors: theme.colors, links: { 'screen.background': 'bg' } })).get('musth.json')));
  assert.ok(!('boot.gradient' in plain.links) && !('boot.background' in plain.links));
});

test('variant volume bar: in the header band it clears the clock and the whole status row, Bluetooth and Wi-Fi shown or not', async () => {
  const { statusPositions } = await import('../web/render.js');
  for (const { file, t } of await designed()) {
    const L = layout(t);
    const G = t.geo;
    const hh = t.header.height;
    if (G.barY >= hh) continue; // below the header: nothing of it to meet
    const f = fontById(t.font.id);
    const bytes = new Uint8Array(await readFile(join(root, 'web', 'fonts', f.id, f.file)));
    const x0 = (640 - G.barWidth) / 2;
    const x1 = x0 + G.barWidth;
    // The widest the clock and the percentage get.
    const clock = R.textAdvance(bytes, '12:00 PM', t.font.header);
    const pct = R.textAdvance(bytes, '100%', t.font.header);
    for (const status of [{}, { network: true }, { bluetooth: true }, { bluetooth: true, network: true }]) {
      const p = statusPositions(t, L, pct, status);
      const row = [p.textX, p.iconX + L.header.h, ...p.icons.flatMap((i) => [i.x, i.x + p.size])];
      const rowL = Math.min(...row);
      const rowR = Math.max(...row);
      const clockL = t.header.clock === 'left' ? G.clockPadLeft : 640 - G.clockPadRight - clock;
      const clockR = clockL + clock;
      for (const [what, a, b] of [['clock', clockL, clockR], [`status ${JSON.stringify(status)}`, rowL, rowR]]) {
        assert.ok(b + 8 <= x0 || a >= x1 + 8, `${file}: the bar (${x0}..${x1}) meets the ${what} (${Math.round(a)}..${Math.round(b)})`);
      }
    }
  }
});

test('variant files hold only values the page keeps: opening one changes nothing', async () => {
  // The variants are plain data the page validates like an opened file; a
  // value it would clamp or drop (out of range, unknown) is a value the
  // file only pretends to have.
  const faults = [];
  const walk = (raw, kept, path) => {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [k, v] of Object.entries(raw)) walk(v, kept && typeof kept === 'object' ? kept[k] : undefined, `${path}.${k}`);
    } else if (Array.isArray(raw)) {
      raw.forEach((v, i) => walk(v, Array.isArray(kept) ? kept[i] : undefined, `${path}[${i}]`));
    } else if (raw !== kept) faults.push(`${path}: ${JSON.stringify(raw)} opens as ${JSON.stringify(kept)}`);
  };
  for (const { file, raw } of await designed()) walk(raw, normalize(JSON.parse(JSON.stringify(raw))), file);
  assert.deepEqual(faults, []);
});

test('variant charging and loading screens: no decoration meets a band the frontend draws over it', async () => {
  // muxcharge draws the charging wallpaper, then its text band (a quarter of
  // the screen, moved by CHARGER_Y_POS) in the charger colour at its
  // opacity; muxmessage fills the screen. A decoration the band covers is
  // cut off (a frame without its bottom edge).
  const { decorOps } = await import('../web/scene.js');
  for (const { file, t } of await designed()) {
    const slot = t.wallpaper.screens.charge.kind !== 'same' ? t.wallpaper.screens.charge : t.wallpaper;
    if (!slot.decor || col(t, 'charge.fillAlpha') === 0) continue;
    const bh = Math.floor(480 / 4);
    const by = Math.floor((480 - bh) / 2) + t.geo.chargeY;
    for (const o of decorOps(slot.layers, () => '#000000', { hh: t.header.height, fh: t.footer.height })) {
      const meets = o.y < by + bh && by < o.y + o.h;
      assert.ok(!meets, `${file}: charging ${o.part} (${o.y}..${o.y + o.h}) meets the text band (${by}..${by + bh})`);
    }
  }
});

test('variant hints: each icon reads with its label, on the footer and on the keyboard', async () => {
  // Contrast alone let a keyboard pair a light label with a dark icon (each
  // clearing its floor against the veil); the pair must sit on the same side
  // of what is behind it. Firmware-bound exceptions are named with the reason.
  for (const { file, t, d } of await designed()) {
    const faults = R.pairingFaults(t).filter((p) => !d.pairingExceptions[p.what]);
    assert.deepEqual(faults.map((p) => `${p.what}: icon ${p.icon}, label ${p.label} on ${p.bg}`), [], file);
    for (const what of Object.keys(d.pairingExceptions)) assert.ok(R.pairingFaults(t).some((p) => p.what === what), `${file}: stale pairing exception ${what}`);
  }
});

test('picture text: an indent moves and narrows only left-aligned text', async () => {
  const { textOpPlace } = await import('../web/render.js');
  const o = { x: 40, w: 560 };
  assert.deepEqual(textOpPlace({ ...o, align: 'left' }, 24), { x: 64, maxW: 536 });
  assert.deepEqual(textOpPlace({ ...o, align: 'center' }, 24), { x: 320, maxW: 560 });
  assert.deepEqual(textOpPlace({ ...o, align: 'right' }, 24), { x: 600, maxW: 560 });
  assert.deepEqual(textOpPlace({ ...o, align: 'left' }), { x: 40, maxW: 560 });
});

// ---------------------------------------------------------------- Bootstrap Icons

const BS = await import('../web/icons.js');
const { BI } = await import('../web/icons/bootstrap.js');
const GEN = await import('../tools/bootstrap-icons.mjs');
const PINS = GEN.readPins(await readFile(join(root, 'tools', 'bootstrap-icons.txt'), 'utf8'));

// Every Bootstrap icon a slot can show, with its fill forms and the circles
// the drawn button marks sit on.
function bootstrapUsed() {
  const used = new Set();
  for (const [group, icons] of Object.entries(ICONS)) for (const name of Object.keys(icons)) for (const n of BS.bootstrapNames(group, name)) used.add(n);
  // The content grid's drawn tiles (web/tiles.js).
  for (const n of Object.values(KIND_ICON)) used.add(n);
  return used;
}

test('Bootstrap Icons: the generated file is the pinned release, its licence beside it, and only the icons used', async () => {
  const { createHash } = await import('node:crypto');
  const sha = (s) => createHash('sha256').update(s).digest('hex');
  assert.equal(BS.BOOTSTRAP_VERSION, PINS.version);
  assert.match(PINS.tarball, /^https:\/\/registry\.npmjs\.org\/bootstrap-icons\/-\/bootstrap-icons-[\d.]+\.tgz$/);
  assert.match(PINS.tarballSha256, /^[0-9a-f]{64}$/);
  assert.equal(sha(BS.BOOTSTRAP_LICENSE), PINS.license);
  assert.equal(await readFile(join(root, 'web', 'icons', 'LICENSE-bootstrap-icons.txt'), 'utf8'), BS.BOOTSTRAP_LICENSE);
  assert.match(BS.BOOTSTRAP_LICENSE, /^The MIT License \(MIT\)\n\nCopyright \(c\) 2019-2024 The Bootstrap Authors/);
  assert.deepEqual(Object.keys(BI).sort(), PINS.icons.map((i) => i.name).sort());
  for (const { name, sha256, parts } of PINS.icons) {
    assert.equal(BI[name].sha256, sha256, name);
    // The path data actually shipped, against what the generator makes from
    // the pinned file: an edit by hand to bootstrap.js shows here.
    assert.equal(GEN.partsHash(BI[name].parts), parts, `${name}: the path data in web/icons/bootstrap.js is not what the pinned file generates`);
  }
  assert.deepEqual([...bootstrapUsed()].sort(), Object.keys(BI).sort(), 'every mapped icon is shipped and every shipped icon is used');
  // Every slot musth supplies has a Bootstrap icon.
  for (const [group, icons] of Object.entries(ICONS)) for (const name of Object.keys(icons)) assert.ok(BS.bootstrapIcon(group, name), `${group}/${name}`);
});

test('Bootstrap Icons generator: runs offline from a package folder, checks every sum, refuses what it does not convert', async () => {
  const { mkdtemp, writeFile: write, mkdir, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { createHash } = await import('node:crypto');
  const sha = (s) => createHash('sha256').update(s).digest('hex');
  const dir = await mkdtemp(join(tmpdir(), 'bi-'));
  try {
    await mkdir(join(dir, 'icons'));
    const lic = 'licence text\n';
    const good = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" class="bi bi-dot" viewBox="0 0 16 16">\n  <path fill-rule="evenodd" d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1m0 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8"/>\n  <circle cx="8" cy="8" r="2"/>\n</svg>';
    await write(join(dir, 'LICENSE'), lic);
    await write(join(dir, 'icons', 'dot.svg'), good);
    const pins = { version: '0.0.0', license: sha(lic), icons: [{ name: 'dot', sha256: sha(good), parts: null }] };
    // The output is pinned too: without its hash, or with another, it stops.
    assert.throws(() => GEN.generate(dir, pins), /dot: path data SHA-256 \w+ is not the pinned \(none/);
    pins.icons[0].parts = GEN.partsHash([{ d: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1m0 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8', rule: 'evenodd' }, { d: 'M6 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0z' }]);
    const { js } = GEN.generate(dir, pins);
    const mod = await import('data:text/javascript,' + encodeURIComponent(js));
    assert.deepEqual(mod.BI.dot.parts, [
      { d: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1m0 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8', rule: 'evenodd' },
      { d: 'M6 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0z' },
    ]);
    assert.equal(mod.BOOTSTRAP_LICENSE, lic);
    await write(join(dir, 'icons', 'dot.svg'), good.replace('r="2"', 'r="3"'));
    assert.throws(() => GEN.generate(dir, pins), /dot\.svg: SHA-256 .* is not the pinned/);
    await write(join(dir, 'LICENSE'), 'other');
    assert.throws(() => GEN.generate(dir, pins), /LICENSE: SHA-256/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const svg = (body, top = 'viewBox="0 0 16 16"') => `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" class="bi" ${top}>${body}</svg>`;
  assert.throws(() => GEN.svgParts('g', svg('<g><path d="M0 0h1v1z"/></g>')), /unexpected content|<g>/);
  assert.throws(() => GEN.svgParts('t', svg('<path transform="scale(2)" d="M0 0h1v1z"/>')), /attribute transform/);
  assert.throws(() => GEN.svgParts('o', svg('<path opacity=".5" d="M0 0h1v1z"/>')), /attribute opacity/);
  assert.throws(() => GEN.svgParts('r', svg('<rect width="2" height="2"/>')), /<rect> is not converted/);
  assert.throws(() => GEN.svgParts('v', svg('<path d="M0 0h1v1z"/>', 'viewBox="0 0 24 24"')), /viewBox/);
  assert.throws(() => GEN.svgParts('x', svg('<path d="M0 0 Q"/>')), /number expected/);
  assert.throws(() => GEN.svgParts('q', svg('<path d="M0 0h1v1z" onload=\'x\'/>')), /cannot read "onload='x'"/);
  assert.throws(() => GEN.svgParts('q', svg('<path d="M0 0h1v1z"/>', 'viewBox="0 0 16 16" style=\'x\'')), /cannot read/);
});

test('exported Bootstrap glyphs hold only what the console draws: paths in one hex colour, with their fill rules', async () => {
  const strict = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="16" height="16" viewBox="-?[\d.]+ -?[\d.]+ 16 16">(<path d="[0-9MmLlHhVvCcSsQqTtAaZz .,eE+-]+" fill="#[0-9a-f]{6}"( fill-rule="evenodd")?\/>)*<\/svg>\n$/;
  for (const tint of [true, false]) {
    const theme = { icons: { set: 'bootstrap', tint }, launcher: { layout: 'grid' } };
    const files = unzip(await exportAny(theme));
    let n = 0;
    for (const [path, data] of files) {
      if (!/^glyph\/.*\.svg$|^640x480\/image\/grid\/.*\.svg$/.test(path)) continue;
      const text = data.toString('utf8');
      assert.match(text, strict, path);
      // One colour per icon, so recolouring keeps nothing but its alpha.
      const fills = new Set([...text.matchAll(/fill="(#[0-9a-f]{6})"/g)].map((m) => m[1]));
      assert.ok(fills.size <= 1, `${path}: ${[...fills]}`);
      if (tint) assert.deepEqual([...fills], text.includes('<path') ? ['#ffffff'] : [], path);
      n++;
    }
    assert.ok(n > 60);
    assert.equal(files.get('glyph/LICENSE-bootstrap-icons.txt').toString(), BS.BOOTSTRAP_LICENSE);
    assert.match(files.get('credits.txt').toString(), new RegExp(`Icons: Bootstrap Icons ${BS.BOOTSTRAP_VERSION.replace(/\./g, '\\.')} by The Bootstrap Authors, MIT licence \\(glyph/LICENSE-bootstrap-icons\\.txt\\)`));
  }
  // The preview draws the exported paths: the SVG and builtInIcon agree.
  const t = normalize({ icons: { set: 'bootstrap', buttons: 'ring' } });
  const files = unzip(await exportAny(t));
  for (const [group, icons] of Object.entries(ICONS)) {
    for (const name of Object.keys(icons)) {
      const icon = BS.builtInIcon(t.icons, group, name);
      assert.equal(files.get(`glyph/${group}/${name}.svg`).toString(), BS.filledSvg(icon), `${group}/${name}`);
    }
  }
  // musth icons: no Bootstrap licence, the credits as before.
  const plain = unzip(await exportAny({}));
  assert.ok(!plain.has('glyph/LICENSE-bootstrap-icons.txt'));
  assert.match(plain.get('credits.txt').toString(), /Icons: drawn for musth\.\n$/);
});

test('icon set: a file without one is a musth-icon theme and saves without one; a Bootstrap theme saves and reopens as one', async () => {
  assert.equal(normalize({}).icons.set, 'musth');
  assert.equal(normalize({ icons: { set: 'fancy' } }).icons.set, 'musth');
  assert.equal(normalize({ icons: { buttons: 'square' } }).icons.buttons, 'disc');
  const plain = JSON.parse(unzip(await exportAny({})).get('musth.json').toString());
  assert.deepEqual(Object.keys(plain.icons).sort(), ['custom', 'stroke', 'tint']);
  assert.ok(!('headerIconSize' in plain.geo));
  const theme = { icons: { set: 'bootstrap', buttons: 'ring', focusFill: true }, geo: { headerIconSize: 32 } };
  const saved = JSON.parse(unzip(await exportAny(theme)).get('musth.json').toString());
  assert.equal(saved.icons.set, 'bootstrap');
  assert.equal(saved.icons.buttons, 'ring');
  assert.equal(saved.icons.focusFill, true);
  assert.equal(saved.geo.headerIconSize, 32);
  const again = normalize(saved);
  assert.deepEqual([again.icons.set, again.icons.buttons, again.icons.focusFill, again.geo.headerIconSize], ['bootstrap', 'ring', true, 32]);
  // Every bundled variant written and opened again keeps every icon setting.
  for (const { file, t } of await designed()) {
    const back = normalize(JSON.parse(unzip(await exportAny(t)).get('musth.json').toString()));
    assert.deepEqual(back.icons, t.icons, file);
    assert.equal(back.geo.headerIconSize, t.geo.headerIconSize, file);
  }
});

test('builder: the line width shows only for musth icons, the button form only for Bootstrap, focused fill only on picture menus', async () => {
  const { specsFor } = await import('../web/defs.js');
  const when = (path) => specsFor(path).find((s) => s[4] !== undefined)[4];
  const th = (icons, launcher = {}) => normalize({ icons, launcher });
  assert.equal(when('icons.stroke')(th({ set: 'musth' })), true);
  assert.equal(when('icons.stroke')(th({ set: 'bootstrap' })), false);
  assert.equal(when('icons.buttons')(th({ set: 'bootstrap' })), true);
  assert.equal(when('icons.buttons')(th({ set: 'musth' })), false);
  assert.equal(when('icons.focusFill')(th({ set: 'bootstrap' }, { layout: 'pictures' })), true);
  assert.equal(when('icons.focusFill')(th({ set: 'bootstrap' }, { layout: 'list' })), false);
  assert.match(specsFor('icons.set')[0][5], /no line width/);
  // The header icon size is the [glyph] HEADER key, Bluetooth and Wi-Fi 3/4 of it.
  const t = normalize({ geo: { headerIconSize: 32 } });
  assert.equal(parseIni(schemeFiles(t)['640x480/scheme/default.ini']).glyph.HEADER, '32');
  const { statusPositions } = await import('../web/render.js');
  assert.equal(statusPositions(t, layout(t), 30, { network: true }).size, 24);
  assert.equal(statusPositions(normalize({}), layout(normalize({})), 30, { network: true }).size, 33);
});

test('variant icons: one set, Bootstrap Icons, for every slot and every variant', async () => {
  for (const { file, t } of await designed()) {
    assert.equal(t.icons.set, 'bootstrap', file);
    assert.deepEqual(t.icons.custom, {}, `${file}: no icon of another set or of its own`);
    for (const row of R.iconRows(t)) for (const i of row.icons) assert.ok(i.icon && i.icon.box === 16 && i.icon.filled, `${file}: ${row.id} ${i.key}`);
  }
});

test('variant icons: sizes on the 16-unit grid, whole pixels per unit (half units for solid button discs; Bluetooth and Wi-Fi at the console\'s 3/4 of the battery)', async () => {
  const unit = DESIGN_FILE.icons.unit;
  for (const { file, t } of await designed()) {
    for (const row of R.iconRows(t)) {
      for (const i of row.icons) {
        // A solid disc has no 1-unit stroke to keep crisp; its marks sit off
        // the grid anyway (Bootstrap's own letters do), so half units do.
        const step = row.id === 'status' ? null : row.form === 'fill' && row.id === 'hints' ? unit / 2 : unit;
        if (step) assert.equal(i.size % step, 0, `${file}: ${row.id} ${i.key} at ${i.size} px is not a multiple of ${step}`);
        else assert.equal(i.size, Math.floor((layout(t).header.glyph * 75) / 100), `${file}: ${row.id}`);
      }
    }
  }
});

test('variant icons: each icon\'s ink centre on its label\'s optical middle (cap height) and on its neighbours\'', async () => {
  const bound = DESIGN_FILE.icons.opticalBound;
  for (const { file, t } of await designed()) {
    const f = fontById(t.font.id);
    const bytes = new Uint8Array(await readFile(join(root, 'web', 'fonts', f.id, f.file)));
    const text = R.opticalOffsets(t, lineBox, fontMetrics(bytes), R.capHeight(bytes));
    for (const row of R.iconRows(t)) {
      if (!row.label || row.id === 'status') continue;
      for (const i of row.icons) {
        // Signal bars stand on the full Wi-Fi icon's base, not centred.
        if (i.key === 'header/network_normal') continue;
        const off = i.top + R.inkCentreY(i.icon, i.size) - row.h / 2;
        assert.ok(Math.abs(off - text[row.label]) <= bound + 1e-9, `${file}: ${row.id} ${i.key} ink centre ${off.toFixed(2)} px, label ${text[row.label].toFixed(2)} px from the middle`);
      }
    }
    // Bluetooth and Wi-Fi, beside the percentage.
    for (const row of R.iconRows(t).filter((r) => r.id === 'status')) {
      for (const i of row.icons) {
        const off = i.top + R.inkCentreY(i.icon, i.size) - row.h / 2;
        assert.ok(Math.abs(off - text.header) <= bound + 1e-9, `${file}: ${i.key} ${off.toFixed(2)} px`);
      }
    }
  }
});

test('variant icons: equal visual weight within a row (stroke width of outlines, share of the box for solid discs)', async () => {
  const most = DESIGN_FILE.icons.weightRatio;
  for (const { file, t } of await designed()) {
    for (const row of R.iconRows(t)) {
      if (!['outline', 'fill'].includes(row.form) || row.icons.length < 2) continue;
      const w = row.icons.map((i) => R.iconWeight(i.icon, row.form));
      const ratio = Math.max(...w) / Math.min(...w);
      assert.ok(ratio <= most, `${file}: ${row.id} weights ${w.map((x) => x.toFixed(2)).join(' ')}, ${ratio.toFixed(2)} apart`);
    }
  }
});

test('variant icons: no detail fades at the size the variant draws it (every ink piece reaches 60 % somewhere, every counter and cut-out mark stays 60 % open somewhere)', async () => {
  const floor = DESIGN_FILE.icons.detailFloor;
  const seen = new Map();
  for (const { file, t } of await designed()) {
    for (const row of R.iconRows(t)) {
      for (const i of row.icons) {
        const k = `${JSON.stringify(i.icon.parts)}@${i.size}`;
        if (!seen.has(k)) seen.set(k, R.faintestDetail(i.icon, i.size));
        assert.ok(seen.get(k) >= floor, `${file}: ${row.id} ${i.key} at ${i.size} px: a detail (an ink piece, or a counter or cut-out mark) reaches only ${seen.get(k).toFixed(2)}`);
      }
    }
  }
});

test('Bootstrap Icons: each drawn button mark is centred in its circle by its ink, as Bootstrap centres its C', async () => {
  const { ink } = await import('../tools/icon-geom.mjs');
  const bound = DESIGN_FILE.icons.markBound;
  const c = ink({ box: 16, parts: [{ d: BI['c-circle-fill'].parts[0].d.replace(/^M16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0/, '') }] }, 256);
  assert.ok(Math.abs(c.centre[0] - 8) <= bound && Math.abs(c.centre[1] - 8) <= bound, `Bootstrap's own C: ${c.centre}`);
  for (const [name, d] of Object.entries(BS.BUTTON_MARKS)) {
    const k = ink({ box: 16, parts: [{ d, rule: 'evenodd' }] }, 256);
    for (const [axis, v] of [['across', k.centre[0]], ['down', k.centre[1]]]) {
      assert.ok(Math.abs(v - 8) <= bound, `${name}: ink centre ${v.toFixed(2)} units ${axis}, more than ${bound} from the circle's centre`);
    }
  }
});

test('Bootstrap Icons: an icon placed by a measured offset is centred by it, and only such an icon has one', async () => {
  const { ink } = await import('../tools/icon-geom.mjs');
  for (const [name, [dx, dy]] of Object.entries(BS.CENTRING)) {
    const raw = ink({ box: 16, parts: BI[name].parts }, 512);
    assert.ok(Math.abs(raw.centre[1] - 8) > 0.5, `${name} needs no offset`);
    const placed = ink({ box: 16, parts: BI[name].parts, shift: [dx, dy] }, 512);
    assert.ok(Math.abs(placed.centre[0] - 8) <= 0.05 && Math.abs(placed.centre[1] - 8) <= 0.05, `${name}: ${placed.centre}`);
  }
  // The exported SVG moves its viewBox by the same offset; the paths stay Bootstrap's.
  const icon = BS.bootstrapIcon('muxlaunch', 'reboot');
  assert.deepEqual(icon.shift, BS.CENTRING['arrow-clockwise']);
  assert.match(BS.filledSvg(icon), /viewBox="0 -0\.845 16 16"/);
  assert.equal(icon.parts, BI['arrow-clockwise'].parts);
});

test('variant icons: no icon is larger than the box the layout gives it, on any screen', async () => {
  for (const { file, t } of await designed()) {
    for (const row of R.iconRows(t)) {
      for (const i of row.icons) {
        if (i.tile) {
          const { x, y, w, h } = i.tile;
          assert.ok(i.x >= x && i.y >= y && i.x + i.size <= x + w && i.y + i.size <= y + h, `${file}: ${row.id} ${i.key} at ${i.size} px leaves its ${w}×${h} tile`);
        } else assert.ok(i.size <= row.h, `${file}: ${row.id} ${i.key} at ${i.size} px in a ${row.h} px ${row.id === 'menu cells' ? 'cell' : 'row'}`);
      }
    }
  }
});
