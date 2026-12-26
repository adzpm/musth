// The content grid's reference set: captures of a muOS 2606.0 console
// (640x480) showing the content grid of eight themes (Mustard, Frost and
// Noir as bundled, and five of their grids changed for the states they
// show), and the exact engine's frame for each of the same states. Shared by
// tests/reference-grid.test.mjs, which compares them, and by
// `node tools/reference-grid.mjs`, which made the committed set:
//
//   node tools/reference-grid.mjs CAPTURES_DIR ARCHIVES_DIR THEMES_DIR
//
// CAPTURES_DIR holds <theme>/<state>.png as taken on the console,
// ARCHIVES_DIR each theme's exported archive unpacked into <theme>/, and
// THEMES_DIR the theme files they were exported from (<theme>.json). The
// captures are written to tests/reference/grid/captures with the console's
// own live state blanked (the clock, the battery and the Bluetooth and
// Wi-Fi icons it had on), the theme files to themes/, and the pictures the
// states show from the archives (the cells' tiles) to pictures/.
//
// Every state is a level of folders: one folder, "Musth Grid Test", holding
// the preview's sixteen folders (tiles.js PREVIEW_FOLDERS), empty, with the
// focus moved there from the first folder by the D-pad as the record says.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Painter } from '../web/exact/painter.js';
import { drawScreen, fontMetrics, liveBoxes, previewGrid } from '../web/render.js';
import { normalize } from '../web/scheme.js';
import { fontById } from '../web/fonts.js';
import { gridMove, gridCells } from '../web/tiles.js';
import { readPng, writePng, compare, blanked, W, H } from './reference.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const GRID_REF = join(root, 'tests', 'reference', 'grid');

export function gridRecord() {
  return JSON.parse(readFileSync(join(GRID_REF, 'states.json'), 'utf8'));
}

// Where the focus and the window of rows are after the state's moves from
// the first folder, as the console's D-pad leaves them (tiles.js gridMove
// and gridCells, step by step).
export function moved(t, st) {
  const g = previewGrid(t, 'content');
  let focus = 0;
  let start = gridCells(g.cols, g.rows, g.n, 0, null).start;
  for (let i = 0; i < (st.count || 0); i++) {
    focus = gridMove(g.cols, g.rows, g.n, focus, st.key, g.type);
    start = gridCells(g.cols, g.rows, g.n, focus, start).start;
  }
  return { focus, start };
}

const fonts = new Map();
const pictureCache = new Map();
function pictures(theme) {
  if (!pictureCache.has(theme)) {
    const tiles = {};
    const dir = join(GRID_REF, 'pictures', theme);
    const walk = (d, rel) => {
      if (!existsSync(d)) return;
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name), `${rel}${e.name}/`);
        else tiles[`${rel}${e.name}`] = readPng(readFileSync(join(d, e.name)));
      }
    };
    walk(dir, '');
    pictureCache.set(theme, tiles);
  }
  return pictureCache.get(theme);
}

// The exact engine's frame for one state: the theme as it was exported, the
// cells' pictures the console showed from its archive (`tiles`: the
// committed ones, or the whole archive's when the set is made), the folder's
// title in the header, and the Bluetooth and Wi-Fi icons on, as the console
// had them (they are blanked: the console's radios, not the theme's).
export function gridFrame(rec, theme, name, tiles = pictures(theme)) {
  const st = rec.themes[theme].states[name];
  const t = normalize(JSON.parse(readFileSync(join(GRID_REF, 'themes', `${theme}.json`), 'utf8')));
  const f = fontById(t.font.id);
  if (!fonts.has(f.id)) {
    const bytes = new Uint8Array(readFileSync(join(root, 'web', 'fonts', f.id, f.file)));
    fonts.set(f.id, { bytes, metrics: fontMetrics(bytes) });
  }
  const font = fonts.get(f.id);
  const { focus, start } = moved(t, st);
  const env = {
    fontBytes: font.bytes,
    family: f.name,
    metrics: font.metrics,
    customIcons: new Map(),
    overlay: 'none',
    focus,
    gridStart: start,
    showTitle: true,
    title: rec.title,
    status: { bluetooth: true, network: true },
    regions: [],
    pictures: { wall: {}, menu: null, splash: {}, tiles },
  };
  const p = new Painter(W, H);
  const handed = [];
  p.approx = (box) => handed.push(box);
  drawScreen(p, t, 'content', env);
  return { data: p.data, regions: env.regions, t, env, focus, handed };
}

// The boxes a state leaves out, worked out from the engine's parts: the
// clock, the battery and the status icons before it. Only the tool uses
// this; the test takes the numbers from states.json.
export function gridBoxes(fr) {
  const whole = (b) => {
    const x = Math.floor(b.x), y = Math.floor(b.y);
    return { id: b.id, x, y, w: Math.ceil(b.x + b.w) - x, h: Math.ceil(b.y + b.h) - y };
  };
  const boxes = liveBoxes(fr.t, fr.env).map(whole);
  // The status icons: one box over the row they stand in, from 6 px before
  // the first to the battery. The console draws them a few pixels left of
  // where the frame puts them (Bluetooth 3 px, Wi-Fi 9 px on these themes);
  // they are the console's radios, not the theme's, and left out whole.
  const icons = fr.regions.filter((r) => r.id === 'battery' && /^(bluetooth|network)/.test(r.name || ''));
  const battery = boxes.find((b) => b.id === 'battery');
  if (icons.length && battery) {
    const x = Math.min(...icons.map((r) => r.x)) - 6;
    boxes.push(whole({ id: 'status', x, y: 0, w: battery.x - x, h: fr.t.header.height }));
  }
  return boxes;
}

// ---- making the committed set from the console's captures

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [captures, archives, themes] = process.argv.slice(2);
  if (!captures || !archives || !themes) {
    console.error('usage: node tools/reference-grid.mjs CAPTURES_DIR ARCHIVES_DIR THEMES_DIR');
    process.exit(2);
  }
  const rec = gridRecord();
  for (const sub of ['captures', 'pictures', 'themes']) rmSync(join(GRID_REF, sub), { recursive: true, force: true });
  for (const theme of Object.keys(rec.themes)) {
    mkdirSync(join(GRID_REF, 'themes'), { recursive: true });
    writeFileSync(join(GRID_REF, 'themes', `${theme}.json`), readFileSync(join(themes, `${theme}.json`)));
    // Every picture of the archive, read lazily; the ones a state draws are kept.
    const all = {};
    const used = new Set();
    const lazy = new Proxy(all, {
      get(_, file) {
        if (typeof file !== 'string') return undefined;
        const p = join(archives, theme, file);
        if (!existsSync(p)) return undefined;
        used.add(file);
        if (!all[file]) all[file] = readPng(readFileSync(p));
        return all[file];
      },
    });
    for (const name of Object.keys(rec.themes[theme].states)) {
      const st = rec.themes[theme].states[name];
      const fr = gridFrame(rec, theme, name, lazy);
      if (fr.focus !== st.focus) throw new Error(`${theme}/${name}: the moves end on ${fr.focus}, the record says ${st.focus}`);
      const blank = gridBoxes(fr);
      const cap = blanked(readPng(readFileSync(join(captures, theme, `${name}.png`))), blank);
      const to = join(GRID_REF, 'captures', theme, `${name}.png`);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, writePng(cap));
      const got = compare(cap, fr.data, blank);
      Object.assign(st, { any: got.any, over: got.over, blank: blank.map((b) => [b.id, b.x, b.y, b.w, b.h]) });
    }
    for (const file of used) {
      const to = join(GRID_REF, 'pictures', theme, file);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, writePng(all[file]));
    }
  }
  writeFileSync(join(GRID_REF, 'states.json'), JSON.stringify(rec, null, 1).replace(/\[\n\s+("[a-zA-Z]+"),\n\s+(-?\d+),\n\s+(-?\d+),\n\s+(-?\d+),\n\s+(-?\d+)\n\s+\]/g, '[$1, $2, $3, $4, $5]') + '\n');
}
