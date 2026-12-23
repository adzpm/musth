// node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize, schemeFiles, parseIni, layout, THEME_VERSION, slug } from '../web/scheme.js';
import { ICONS } from '../web/icons.js';
import { crc32 } from '../web/zip.js';
import { exportTheme } from '../tools/export.mjs';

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
  const dir = join(root, 'variants');
  const names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort();
  return Promise.all(names.map(async (n) => ({ file: n, theme: JSON.parse(await readFile(join(dir, n), 'utf8')) })));
}

test('bundled variants each have their own main menu layout', async () => {
  // Variants are starting points with different structure; two variants with
  // the same layout are duplicates however different their colours are.
  const vs = await variants();
  const layouts = vs.map((v) => normalize(v.theme).launcher.layout);
  assert.equal(new Set(layouts).size, layouts.length, `layouts: ${layouts.join(', ')}`);
  assert.equal(new Set(vs.map((v) => v.theme.name)).size, vs.length);
});

for (const { file, theme } of await variants()) {
  test(`${file}: archive has the layout Theme Picker expects`, async () => {
    const files = unzip(await exportTheme(theme));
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
        assert.match(svg.toString(), /^<svg [^>]*viewBox="0 0 24 24"/);
      }
    }
    const grid = normalize(theme).launcher.layout !== 'list';
    for (const name of Object.keys(ICONS.muxlaunch)) {
      assert.equal(files.has(`640x480/image/grid/muxlaunch/${name}.svg`), grid, name);
    }
  });

  test(`${file}: scheme files carry the editor values`, async () => {
    const t = normalize(theme);
    const L = layout(t);
    const files = unzip(await exportTheme(theme));
    const def = parseIni(files.get('640x480/scheme/default.ini').toString());
    const up = (h) => h.slice(1).toUpperCase();
    assert.equal(def.background.BACKGROUND, up(t.colors.background));
    if (t.wallpaper.mode === 'gradient') {
      assert.equal(def.background.BACKGROUND_GRADIENT_COLOR, up(t.wallpaper.color2));
      assert.equal(def.background.BACKGROUND_GRADIENT_DIRECTION, t.wallpaper.direction === 'vertical' ? '1' : '2');
    } else {
      assert.equal(def.background.BACKGROUND_GRADIENT_DIRECTION, '0');
    }
    assert.equal(def.list.LIST_DEFAULT_TEXT, up(t.colors.text));
    assert.equal(def.list.LIST_FOCUS_TEXT, up(t.colors.focusText));
    assert.equal(def.list.LIST_FOCUS_BACKGROUND, up(t.colors.focus));
    assert.equal(def.list.LIST_FOCUS_BACKGROUND_ALPHA, String(t.list.focusFill));
    assert.equal(def.list.LIST_DEFAULT_BACKGROUND_ALPHA, String(t.list.panelAlpha));
    assert.equal(def.list.LIST_DISABLED_TEXT, up(t.colors.muted));
    assert.equal(def.list.LIST_FOCUS_INDICATOR, up(t.colors.accent));
    assert.equal(def.list.LIST_FOCUS_INDICATOR_ALPHA, t.list.mark === 'none' ? '0' : '255');
    assert.equal(def.list.LIST_FOCUS_BORDER_SIDE, { none: '0', bottom: '1', left: '4', frame: '15' }[t.list.mark]);
    assert.equal(def.list.LIST_DEFAULT_GLYPH_RECOLOUR, up(t.colors.icon));
    assert.equal(def.list.LIST_FOCUS_GLYPH_RECOLOUR, up(t.colors.iconFocus));
    assert.equal(def.list.LIST_DEFAULT_GLYPH_ALPHA, t.list.glyphs ? '255' : '0');
    assert.equal(def.list.LIST_DEFAULT_GLYPH_PAD_LEFT, String(t.list.padLeft));
    assert.equal(def.list.LIST_DEFAULT_RADIUS, String(L.list.radius));
    assert.equal(def.font.FONT_LIST_SIZE, String(t.font.list));
    assert.equal(def.font.FONT_HEADER_SIZE, String(t.font.header));
    assert.equal(def.font.FONT_FOOTER_SIZE, String(t.font.footer));
    assert.equal(def.font.FONT_PANEL_SIZE, String(t.font.panel));
    assert.equal(def.header.HEADER_HEIGHT, String(t.header.height));
    assert.equal(def.header.HEADER_BACKGROUND, up(t.colors.header));
    assert.equal(def.header.HEADER_BACKGROUND_ALPHA, String(t.header.barAlpha));
    assert.equal(def.footer.FOOTER_HEIGHT, String(t.footer.height));
    assert.equal(def.footer.FOOTER_BACKGROUND, up(t.colors.footer));
    assert.equal(def.date.DATETIME_ALPHA, t.header.clock === 'hidden' ? '0' : '255');
    assert.equal(def.battery.BATTERY_NORMAL_ALPHA, t.header.battery ? '255' : '0');
    assert.equal(def.navigation.NAV_A_TEXT_ALPHA, t.footer.hints === 'hidden' ? '0' : '255');
    assert.equal(def.navigation.NAV_A_GLYPH, up(t.colors.accent));
    assert.equal(def.misc.CONTENT_ITEM_COUNT, String(t.list.items));
    assert.equal(def.misc.CONTENT_HEIGHT, String(480 - t.header.height - t.footer.height - 4));
    assert.equal(def.misc.CONTENT_PADDING_LEFT, String(t.list.margin));
    assert.equal(def.misc.CONTENT_WIDTH, String(640 - 2 * t.list.margin));
    assert.equal(def.grid.COLUMN_COUNT, '0');

    const plore = parseIni(files.get('640x480/scheme/muxplore.ini').toString());
    assert.equal(plore.misc.CONTENT_WIDTH, String(t.boxart.listWidth - t.list.margin));

    const launch = parseIni(files.get('640x480/scheme/muxlaunch.ini').toString());
    if (t.launcher.layout === 'list') {
      assert.equal(launch.grid.COLUMN_COUNT, '0');
    } else {
      const shape = { grid: [4, 2], row: [t.launcher.columns, 1], rail: [1, 4] }[t.launcher.layout];
      assert.equal(launch.grid.COLUMN_COUNT, String(shape[0]));
      assert.equal(launch.grid.ROW_COUNT, String(shape[1]));
      assert.equal(launch.grid.CURRENT_ITEM_LABEL_ALIGNMENT, t.launcher.layout === 'rail' ? '7' : '5');
      assert.equal(launch.grid.CELL_FOCUS_BACKGROUND, up(t.colors.focus));
      assert.equal(launch.grid.CELL_DEFAULT_IMAGE_RECOLOUR, up(t.colors.icon));
      assert.equal(launch.grid.CELL_FOCUS_IMAGE_RECOLOUR, up(t.colors.iconFocus));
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
  assert.equal(t.colors.text, normalize({}).colors.text);
  assert.equal(t.colors.accent, '#aabbcc');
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
  const files = unzip(await exportTheme(theme));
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
};
for (const b of ['lr', 'ud', 'a', 'b', 'c', 'x', 'y', 'z', 'menu']) {
  SLOT_KEYS[`hint.${b}.glyph`] = ['default', 'navigation', `NAV_${b.toUpperCase()}_GLYPH`];
  SLOT_KEYS[`hint.${b}.text`] = ['default', 'navigation', `NAV_${b.toUpperCase()}_TEXT`];
}

test('every per-part colour reaches its own scheme key, and only that part', async () => {
  assert.deepEqual(Object.keys(SLOT_KEYS).sort(), Object.keys(SLOTS).sort());
  const base = { launcher: { layout: 'grid', labels: 'current' } };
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
  const old = JSON.parse(await readFile(join(root, 'variants', '1-paper.json'), 'utf8'));
  delete old.overrides;
  assert.deepEqual(normalize(old).overrides, {});
  const t = normalize({ overrides: { 'cellFocus.mark': 'red', 'nope': '#ffffff', 'counter.fillAlpha': 999, 'item.text': '#ABC' } });
  assert.deepEqual(t.overrides, { 'counter.fillAlpha': 255, 'item.text': '#aabbcc' });
});

test('exported archive carries the overrides in musth.json and the scheme', async () => {
  const files = unzip(await exportTheme({ launcher: { layout: 'grid' }, overrides: { 'cellFocus.mark': '#3fa7d6' } }));
  assert.equal(JSON.parse(files.get('musth.json').toString()).overrides['cellFocus.mark'], '#3fa7d6');
  assert.equal(parseIni(files.get('640x480/scheme/muxlaunch.ini').toString()).grid.CELL_FOCUS_BORDER, '3FA7D6');
});
