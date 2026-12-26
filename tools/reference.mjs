// The reference set: captures of a muOS 2606.0 console (640x480) showing
// the nine variants as exported, and the exact engine's frame for each of
// the same states. Shared by tests/reference.test.mjs, which compares them,
// and by `node tools/reference.mjs`, which made the committed set:
//
//   node tools/reference.mjs CAPTURES_DIR ARCHIVES_DIR
//
// CAPTURES_DIR holds <variant>/<screen>.png as taken on the console;
// ARCHIVES_DIR holds each variant's exported archive, unpacked into
// <variant>/. The captures are written to tests/reference/captures with the
// console's own live state blanked (the clock, the battery and the help
// window's text) and nothing but the pixels kept; the pictures the console
// showed from the archives go to tests/reference/pictures.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync, deflateSync } from 'node:zlib';
import { Painter } from '../web/exact/painter.js';
import { drawScreen, fontMetrics, liveBoxes } from '../web/render.js';
import { normalize, layout } from '../web/scheme.js';
import { fontById } from '../web/fonts.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const REF = join(root, 'tests', 'reference');
export const W = 640;
export const H = 480;

// ---- PNG: 8-bit grey, RGB or RGBA, not interlaced, in and out

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

export function readPng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let p = 8;
  let w = 0, h = 0, ct = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    const d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      ct = d[9];
      if (d[8] !== 8 || d[12] !== 0 || ![0, 2, 6].includes(ct)) throw new Error('only 8-bit grey, RGB or RGBA PNGs, not interlaced');
    } else if (type === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 6: 4 }[ct];
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const out = new Uint8Array(w * h * 4);
  let prev = new Uint8Array(stride);
  let cur = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0;
      const b = prev[i];
      const c = i >= ch ? prev[i - ch] : 0;
      let v = row[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const q = a + b - c;
        const pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = v;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const i = x * ch;
      if (ch === 1) out.set([cur[i], cur[i], cur[i], 255], o);
      else out.set([cur[i], cur[i + 1], cur[i + 2], ch === 4 ? cur[i + 3] : 255], o);
    }
    [prev, cur] = [cur, prev];
  }
  return { w, h, data: out };
}

// RGB, or RGBA when a pixel is not opaque; IHDR, IDAT and IEND only. Each
// row takes the filter that leaves the smallest sum, as most encoders do.
export function writePng({ w, h, data }) {
  let alpha = false;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) alpha = true;
  const ch = alpha ? 4 : 3;
  const stride = w * ch;
  const raw = Buffer.alloc(h * (stride + 1));
  let prev = new Uint8Array(stride);
  const cur = new Uint8Array(stride);
  const tries = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) for (let k = 0; k < ch; k++) cur[x * ch + k] = data[(y * w + x) * 4 + k];
    let best = 0, bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      const t = tries[f];
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= ch ? cur[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
        let pred = 0;
        if (f === 1) pred = a;
        else if (f === 2) pred = b;
        else if (f === 3) pred = (a + b) >> 1;
        else if (f === 4) {
          const q = a + b - c;
          const pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
          pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        const v = (cur[i] - pred) & 255;
        t[i] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) {
        bestSum = sum;
        best = f;
      }
    }
    raw[y * (stride + 1)] = best;
    raw.set(tries[best], y * (stride + 1) + 1);
    prev = Uint8Array.from(cur);
  }
  const chunk = (type, body) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const tb = Buffer.concat([Buffer.from(type, 'latin1'), body]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(tb));
    return Buffer.concat([len, tb, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---- the record and the frames

export function record() {
  return JSON.parse(readFileSync(join(REF, 'states.json'), 'utf8'));
}

const MENU = ['explore', 'collection', 'history', 'apps', 'info', 'config', 'reboot', 'shutdown'];
const fonts = new Map();
const pictureCache = new Map();

function picture(variant, file) {
  const key = `${variant}/${file}`;
  if (!pictureCache.has(key)) {
    const p = join(REF, 'pictures', variant, file);
    pictureCache.set(key, existsSync(p) ? readPng(readFileSync(p)) : null);
  }
  return pictureCache.get(key);
}

// The exact engine's frame for one state of the record: the theme as it was
// exported, the pictures the console showed from its archive (a picture
// menu's pictures, a screen's own wallpaper), and what the record says the
// console showed (the volume level, a folder's title, the empty search
// field). Returns the frame, the parts it drew and the boxes left out of the
// comparison, each with the reason.
export function frame(rec, variant, screenName) {
  const st = rec.screens[screenName];
  const v = rec.variants[variant];
  const t = normalize(JSON.parse(readFileSync(join(REF, 'themes', `${variant}.json`), 'utf8')));
  const f = fontById(t.font.id);
  if (!fonts.has(f.id)) {
    const bytes = new Uint8Array(readFileSync(join(root, 'web', 'fonts', f.id, f.file)));
    fonts.set(f.id, { bytes, metrics: fontMetrics(bytes) });
  }
  const font = fonts.get(f.id);
  const pictures = { wall: {}, menu: null, splash: {} };
  if (st.screen === 'main' && t.launcher.layout === 'pictures') pictures.menu = picture(variant, `muxlaunch/${MENU[st.focus]}.png`);
  if (picture(variant, 'default.png')) pictures.wall.all = picture(variant, 'default.png');
  if (st.screen === 'content' && picture(variant, 'muxplore.png')) pictures.wall.content = picture(variant, 'muxplore.png');
  const env = {
    fontBytes: font.bytes,
    family: f.name,
    metrics: font.metrics,
    customIcons: new Map(),
    overlay: st.overlay || 'none',
    focus: st.focus,
    showTitle: true,
    status: {},
    regions: [],
    pictures,
    level: v.volume,
    title: st.title,
    oskText: st.oskText,
    // The captured content screens show a folder of games, which stays a
    // list on the console (Content Grid Mode off) whatever the theme's grid.
    contentGames: true,
  };
  const p = new Painter(W, H);
  // What the page hands to the browser (a stand-in icon) is not the exact
  // engine's: it is left undrawn here, and its box is listed.
  const handed = [];
  p.approx = (box) => handed.push(box);
  drawScreen(p, t, st.screen, env);
  return { data: p.data, regions: env.regions, t, env, handed };
}

// The boxes a state leaves out, worked out from the engine's own parts.
// Only the tool uses this, to write them into states.json as numbers; the
// test takes them from there, so a change in the engine cannot move them.
export function engineBoxes(rec, variant, screenName, fr = frame(rec, variant, screenName)) {
  const st = rec.screens[screenName];
  const { t, env } = fr;
  const region = (id) => {
    const r = env.regions.find((x) => x.id === id);
    if (!r) throw new Error(`${variant}/${screenName}: no ${id} drawn`);
    return { x: r.x, y: r.y, w: r.w, h: r.h };
  };
  // Under the help window only what is beside or above it shows the header
  // (its rounded corners show the screen behind them, and so what lies there).
  const cover = st.overlay === 'help' ? region('ovHelp') : null;
  const corners = (c, r) => [[c.x, c.y], [c.x + c.w - r, c.y], [c.x, c.y + c.h - r], [c.x + c.w - r, c.y + c.h - r]].map(([x, y]) => ({ x, y, w: r, h: r }));
  const meet = (a, c) => {
    const x = Math.max(a.x, c.x), y = Math.max(a.y, c.y);
    const w = Math.min(a.x + a.w, c.x + c.w) - x, h = Math.min(a.y + a.h, c.y + c.h) - y;
    return w > 0 && h > 0 ? [{ x, y, w, h }] : [];
  };
  // What a rounded box of radius r leaves showing at its corners, row by
  // row, one pixel wider for the edge's blending.
  const arcs = (c, r) => {
    const out = [];
    for (let i = 0; i < r; i++) {
      const dy = r - i - 0.5;
      const span = Math.min(r, Math.ceil(r - Math.sqrt(Math.max(0, r * r - dy * dy))) + 1);
      out.push({ x: c.x, y: c.y + i, w: span, h: 1 }, { x: c.x + c.w - span, y: c.y + i, w: span, h: 1 });
      out.push({ x: c.x, y: c.y + c.h - 1 - i, w: span, h: 1 }, { x: c.x + c.w - span, y: c.y + c.h - 1 - i, w: span, h: 1 });
    }
    return out;
  };
  const visible = (b) => (cover ? [...outsideOf(b, cover), ...corners(cover, layout(t).overlay.helpRadius).flatMap((c) => meet(b, c))] : [b]);
  const whole = (b) => {
    const x = Math.floor(b.x), y = Math.floor(b.y);
    return { id: b.id, x, y, w: Math.ceil(b.x + b.w) - x, h: Math.ceil(b.y + b.h) - y };
  };
  const blank = liveBoxes(t, env).flatMap((b) => visible(b).map((r) => whole({ ...r, id: b.id })));
  // The Search screen's rows show only around the keyboard's field and key
  // panel (and at their rounded corners), which are compared.
  const around = (b) => {
    let parts = [b];
    const r = layout(t).overlay.oskRadius;
    for (const k of ['ovKeyField', 'ovKeyPanel']) parts = parts.flatMap((q) => outsideOf(q, region(k)));
    for (const k of ['ovKeyField', 'ovKeyPanel']) parts.push(...arcs(region(k), r).flatMap((c) => meet(b, c)));
    return parts;
  };
  for (const id of st.blank || []) {
    const parts = id === 'searchRows' ? around(region(id)) : [region(id)];
    for (const q of parts) blank.push(whole({ ...q, id }));
  }
  return blank;
}

// The parts of box b that rect c does not cover, as up to four boxes.
function outsideOf(b, c) {
  const out = [];
  const bx1 = b.x + b.w, by1 = b.y + b.h, cx1 = c.x + c.w, cy1 = c.y + c.h;
  if (c.x >= bx1 || cx1 <= b.x || c.y >= by1 || cy1 <= b.y) return [b];
  if (c.y > b.y) out.push({ x: b.x, y: b.y, w: b.w, h: c.y - b.y });
  if (cy1 < by1) out.push({ x: b.x, y: cy1, w: b.w, h: by1 - cy1 });
  const y0 = Math.max(b.y, c.y), y1 = Math.min(by1, cy1);
  if (c.x > b.x) out.push({ x: b.x, y: y0, w: c.x - b.x, h: y1 - y0 });
  if (cx1 < bx1) out.push({ x: cx1, y: y0, w: bx1 - cx1, h: y1 - y0 });
  return out.filter((r) => r.w > 0 && r.h > 0);
}

const inside = (b, x, y) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;

// Pixels that differ between a capture and a frame, outside the boxes
// (pinned numbers, { x, y, w, h }) left out: `any` counts every differing
// pixel, `over` those that differ by more than `tolerance` in a channel.
export function compare(cap, data, boxes, tolerance = 2) {
  let any = 0, over = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (boxes.some((b) => inside(b, x, y))) continue;
      const o = (y * W + x) * 4;
      const d = Math.max(Math.abs(cap.data[o] - data[o]), Math.abs(cap.data[o + 1] - data[o + 1]), Math.abs(cap.data[o + 2] - data[o + 2]));
      if (d === 0) continue;
      any++;
      if (d > tolerance) over++;
    }
  }
  return { any, over };
}

// A capture as committed: each blanked box filled with one flat colour, the
// one most common inside it (the background the text sits on).
export function blanked(cap, boxes) {
  const out = { w: cap.w, h: cap.h, data: Uint8Array.from(cap.data) };
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor(b.x)), y0 = Math.max(0, Math.floor(b.y));
    const x1 = Math.min(W, Math.ceil(b.x + b.w)), y1 = Math.min(H, Math.ceil(b.y + b.h));
    if (x1 <= x0 || y1 <= y0) continue;
    const count = new Map();
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const o = (y * W + x) * 4;
        const k = (cap.data[o] << 16) | (cap.data[o + 1] << 8) | cap.data[o + 2];
        count.set(k, (count.get(k) || 0) + 1);
      }
    }
    const k = [...count].sort((a, c) => c[1] - a[1])[0][0];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.data.set([k >> 16, (k >> 8) & 255, k & 255, 255], (y * W + x) * 4);
  }
  return out;
}

// ---- making the committed set from the console's captures

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [captures, archives] = process.argv.slice(2);
  if (!captures || !archives) {
    console.error('usage: node tools/reference.mjs CAPTURES_DIR ARCHIVES_DIR');
    process.exit(2);
  }
  const rec = record();
  // A folder named after the variant, or variant-<name> as the capture kit names it.
  const dir = (base, variant) => (existsSync(join(base, variant)) ? join(base, variant) : join(base, `variant-${variant}`));
  for (const variant of Object.keys(rec.variants)) {
    const src = join(dir(archives, variant), '640x480', 'image', 'wall');
    for (const file of [...MENU.map((m) => `muxlaunch/${m}.png`), 'default.png', 'muxplore.png']) {
      if (!existsSync(join(src, file))) continue;
      const to = join(REF, 'pictures', variant, file);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, writePng(readPng(readFileSync(join(src, file)))));
    }
  }
  pictureCache.clear();
  // Each state's boxes and what it measures, pinned as numbers.
  const states = {};
  for (const variant of Object.keys(rec.variants)) {
    states[variant] = {};
    for (const screen of Object.keys(rec.screens)) {
      const fr = frame(rec, variant, screen);
      const blank = engineBoxes(rec, variant, screen, fr);
      const cap = blanked(readPng(readFileSync(join(dir(captures, variant), `${screen}.png`))), blank);
      const to = join(REF, 'captures', variant, `${screen}.png`);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, writePng(cap));
      const got = compare(cap, fr.data, blank);
      states[variant][screen] = { any: got.any, over: got.over, blank: blank.map((b) => [b.id, b.x, b.y, b.w, b.h]) };
    }
  }
  writeFileSync(join(REF, 'states.json'), JSON.stringify({ ...rec, states }, null, 1).replace(/\[\n\s+("[a-zA-Z]+"),\n\s+(-?\d+),\n\s+(-?\d+),\n\s+(-?\d+),\n\s+(-?\d+)\n\s+\]/g, '[$1, $2, $3, $4, $5]') + '\n');
}
