// The browser side of tools/polish.mjs: draws every screen of a theme with
// the page's own renderer (ui.js draw, the same code the preview runs) at
// exactly 640x480 and measures what was drawn. Served by tools/polish.mjs;
// never loaded by the builder page.

import { draw, drawPicture, state } from '/ui.js';
import { normalize, col, layout, SLOTS } from '/scheme.js';
import { lineBox, drawIcon, hintPositions } from '/render.js';
import { builtInIcon } from '/icons.js';

const W = 640;
const H = 480;
const shots = new Map();

state.preview.playMotion = false;

// One screen of `theme` (a variant file's JSON), kept for the sheets and
// returned as a PNG data URL. spec: { key, screen, overlay, focus, title, picture }
export async function shoot(theme, spec) {
  const t = normalize(theme);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  state.preview.showTitle = spec.title !== false;
  state.preview.bluetooth = Boolean(spec.status);
  state.preview.network = Boolean(spec.status);
  if (spec.picture !== undefined) await drawPicture(c, spec.picture, { t, fill: true });
  else await draw(c, { t, screen: spec.screen, overlay: spec.overlay || 'none', focus: spec.focus ?? 0, scale: 1 });
  shots.set(spec.key, c);
  return c.toDataURL('image/png');
}

// Contact sheet of kept shots: `cols` across, each scaled by `scale` with
// nearest-neighbour (no smoothing), a caption strip above each.
export function sheet(keys, { cols = 4, scale = 1, title = '' } = {}) {
  const cap = 26;
  const gap = 12;
  const head = title ? 40 : 0;
  const cw = W * scale;
  const ch = H * scale;
  const rows = Math.ceil(keys.length / cols);
  const c = document.createElement('canvas');
  c.width = cols * cw + (cols + 1) * gap;
  c.height = head + rows * (ch + cap + gap) + gap;
  const x = c.getContext('2d');
  x.fillStyle = '#808080';
  x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingEnabled = false;
  x.font = '600 18px -apple-system, Helvetica, Arial, sans-serif';
  x.textBaseline = 'middle';
  if (title) {
    x.fillStyle = '#000';
    x.fillText(title, gap, head / 2 + 4);
  }
  keys.forEach((k, i) => {
    const cx = gap + (i % cols) * (cw + gap);
    const cy = head + gap + Math.floor(i / cols) * (ch + cap + gap);
    x.fillStyle = '#000';
    x.fillText(k, cx, cy + cap / 2);
    const s = shots.get(k);
    if (s) x.drawImage(s, cx, cy + cap, cw, ch);
  });
  return c.toDataURL('image/png');
}

// Pixels of a kept shot as RGBA.
function pixels(key) {
  const c = shots.get(key);
  return c.getContext('2d').getImageData(0, 0, W, H).data;
}

// Rectangle where a kept shot differs from another kept shot (null if equal).
export function diffBox(a, b) {
  const p = pixels(a);
  const q = pixels(b);
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// Ink bounds inside a box of a kept shot: the pixels that differ from the
// box's most common colour by more than `tol` in any channel.
export function inkBox(key, box, tol = 40) {
  const p = pixels(key);
  const count = new Map();
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      const i = (y * W + x) * 4;
      const k = (p[i] << 16) | (p[i + 1] << 8) | p[i + 2];
      count.set(k, (count.get(k) || 0) + 1);
    }
  }
  let bg = 0, best = -1;
  for (const [k, n] of count) if (n > best) [bg, best] = [k, n];
  const br = bg >> 16, bgc = (bg >> 8) & 255, bb = bg & 255;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      const i = (y * W + x) * 4;
      if (Math.max(Math.abs(p[i] - br), Math.abs(p[i + 1] - bgc), Math.abs(p[i + 2] - bb)) > tol) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, bg: '#' + bg.toString(16).padStart(6, '0') };
}

// The colours of a kept shot, by how many pixels have each (most first).
export function histogram(key, limit = 40) {
  const p = pixels(key);
  const count = new Map();
  for (let i = 0; i < p.length; i += 4) {
    const k = '#' + ((p[i] << 16) | (p[i + 1] << 8) | p[i + 2]).toString(16).padStart(6, '0');
    count.set(k, (count.get(k) || 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

// The layout numbers and the resolved colour of every slot, for the audit.
export function facts(theme) {
  const t = normalize(theme);
  const L = layout(t);
  const colours = {};
  for (const id of Object.keys(SLOTS)) colours[id] = col(t, id);
  return { layout: L, colours, theme: t };
}

// Line box of the theme font at a size: { height, ascent }.
export async function box(theme, size) {
  const t = normalize(theme);
  const { loadThemeFont } = await import('/ui.js');
  const f = await loadThemeFont(t);
  return lineBox(f.metrics, size);
}

// Ink bounds of one string drawn by the renderer's text path, for optical
// centring: where the glyphs sit inside the line box the renderer centres.
export async function textInk(theme, text, size) {
  const t = normalize(theme);
  const { loadThemeFont } = await import('/ui.js');
  const f = await loadThemeFont(t);
  const b = lineBox(f.metrics, size);
  const c = document.createElement('canvas');
  c.width = 1200;
  c.height = b.height + 40;
  const x = c.getContext('2d');
  x.font = `${size}px "${f.family}"`;
  x.fillStyle = '#000';
  x.textBaseline = 'alphabetic';
  x.fillText(text, 4, 20 + b.ascent);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  let y0 = Infinity, y1 = -1;
  for (let y = 0; y < c.height; y++) {
    for (let xx = 0; xx < c.width; xx++) if (d[(y * c.width + xx) * 4 + 3] > 96) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  return { lineHeight: b.height, ascent: b.ascent, inkTop: y0 - 20, inkBottom: y1 - 20 };
}

// A crop of a PNG (data URL) scaled up nearest-neighbour, with a faint
// pixel grid from 6x up, for judging single pixels.
export async function zoom(url, x, y, w, h, scale) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w * scale;
  c.height = h * scale;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(img, x, y, w, h, 0, 0, w * scale, h * scale);
  if (scale >= 6) {
    g.fillStyle = 'rgba(128,128,128,0.35)';
    for (let i = 0; i <= w; i++) g.fillRect(i * scale, 0, 1, h * scale);
    for (let j = 0; j <= h; j++) g.fillRect(0, j * scale, w * scale, 1);
  }
  return c.toDataURL('image/png');
}

// Rows of ink of an icon drawn as the renderer draws it at (0, y) in a
// box of `size`: { top, bottom } in the box's pixels.
function iconInk(parts, size, stroke) {
  const c = document.createElement('canvas');
  c.width = size + 4;
  c.height = size + 4;
  const g = c.getContext('2d');
  drawIcon(g, parts, 2, 2, size, '#000', stroke);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let y0 = Infinity, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 96) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { top: y0 - 2, bottom: y1 - 2 };
}

// Where text and icons sit in their boxes, from the renderer's own rules:
// the label's line box is centred with floor() and moved 1 px up (render.js
// label), so the cap height's centre is what the eye reads as the middle of
// a name. Offsets are in pixels, positive = below the middle.
export async function optics(theme) {
  const t = normalize(theme);
  const L = layout(t);
  const { loadThemeFont } = await import('/ui.js');
  const f = await loadThemeFont(t);
  const cap = async (size) => {
    const k = await textInk(theme, 'H', size);
    const x = await textInk(theme, 'x', size);
    return { capTop: k.inkTop, base: k.inkBottom + 1, xTop: x.inkTop, box: lineBox(f.metrics, size) };
  };
  const textIn = async (size, top, h, shift = 0) => {
    const m = await cap(size);
    const y0 = top + shift + Math.floor((h - m.box.height) / 2) - 1;
    const capTop = y0 + m.capTop;
    const base = y0 + m.base;
    return { capTop, base, xTop: y0 + m.xTop, centre: (capTop + base) / 2, off: (capTop + base) / 2 - (top + h / 2) };
  };
  const out = {};
  // A list row: text (moved down by FONT_LIST_PAD_TOP) and icon.
  const ih = L.content.itemH;
  const row = await textIn(t.font.list, 0, ih, L.list.textPadTop);
  out.listRow = { itemH: ih, pitch: L.content.panel, capTop: row.capTop, baseline: row.base, textOff: row.off };
  if (t.list.glyphs) {
    const gs = L.list.glyphSize;
    const gy = Math.floor((ih - gs) / 2);
    const ink = {};
    for (const [group, name] of [['muxplore', 'rom'], ['muxconfig', 'general'], ['muxlaunch', 'explore']]) {
      const parts = builtInIcon(t.icons, group, name);
      if (!parts) continue;
      const k = iconInk(parts, gs, t.icons.stroke);
      ink[`${group}/${name}`] = { top: gy + k.top, bottom: gy + k.bottom, centre: gy + (k.top + k.bottom + 1) / 2, offFromText: gy + (k.top + k.bottom + 1) / 2 - row.centre };
    }
    out.listIcon = { size: gs, y: gy, ink };
  }
  // Header: clock, title and battery text in the bar.
  const hh = L.header.h;
  const head = await textIn(t.font.header, 0, hh, L.headerText.shift);
  out.header = { h: hh, capTop: head.capTop, baseline: head.base, textOff: head.off };
  const bs = L.header.glyph;
  const batt = iconInk(builtInIcon(t.icons, 'header', 'capacity_80'), bs, t.icons.stroke);
  out.header.batteryInkOffFromText = Math.floor((hh - bs) / 2) + (batt.top + batt.bottom + 1) / 2 - head.centre;
  // Footer: hint text and glyph.
  const fh = L.footer.h;
  const foot = await textIn(t.font.footer, 0, fh, L.hint.textShift);
  const px = L.hint.iconPx;
  const gl = iconInk(builtInIcon(t.icons, 'footer', 'a'), px, t.icons.stroke);
  const gy = Math.floor((fh - px) / 2);
  out.footer = { h: fh, iconPx: px, capTop: foot.capTop, baseline: foot.base, textOff: foot.off, glyphOffFromText: gy + (gl.top + gl.bottom + 1) / 2 - foot.centre, glyphInk: [gy + gl.top, gy + gl.bottom] };
  // Counter: list font, centred in its badge.
  const ch = lineBox(f.metrics, t.font.list).height + 2 * (L.counter.pad + L.counter.border);
  const ct = await cap(t.font.list);
  const cy0 = Math.floor((ch - ct.box.height) / 2) - 1;
  out.counter = { h: ch, off: cy0 + (ct.capTop + ct.base) / 2 - ch / 2, digitsTop: cy0 + ct.capTop, digitsBottom: cy0 + ct.base };
  return out;
}

// Ink bounds inside a box of a PNG (data URL), as inkBox.
export async function inkOf(url, box, tol = 40) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  c.getContext('2d').drawImage(img, 0, 0);
  shots.set('__ink', c);
  return inkBox('__ink', box, tol);
}

// Bands of ink in a kept shot drawn on a vertical gradient (each row of the
// backdrop is one colour): rows where some pixel differs from the row's
// first pixel, merged into bands with their left and right ink.
export function bands(key, tol = 40) {
  const p = pixels(key);
  const out = [];
  let cur = null;
  for (let y = 0; y < H; y++) {
    const b = y * W * 4;
    let x0 = -1, x1 = -1;
    for (let x = 0; x < W; x++) {
      const i = b + x * 4;
      if (Math.max(Math.abs(p[i] - p[b]), Math.abs(p[i + 1] - p[b + 1]), Math.abs(p[i + 2] - p[b + 2])) > tol) {
        if (x0 < 0) x0 = x;
        x1 = x;
      }
    }
    if (x0 >= 0) {
      if (cur && cur.y1 === y - 1) { cur.y1 = y; cur.x0 = Math.min(cur.x0, x0); cur.x1 = Math.max(cur.x1, x1); }
      else { cur = { y0: y, y1: y, x0, x1 }; out.push(cur); }
    }
  }
  return out;
}

// Several PNGs (data URLs) side by side, `cols` across, at `scale`.
export async function montage(urls, cols, scale = 1) {
  const imgs = await Promise.all(urls.map(async (u) => { const i = new Image(); i.src = u; await i.decode(); return i; }));
  const gap = 8;
  const c = document.createElement('canvas');
  const rows = Math.ceil(imgs.length / cols);
  c.width = cols * W * scale + (cols + 1) * gap;
  c.height = rows * H * scale + (rows + 1) * gap;
  const g = c.getContext('2d');
  g.fillStyle = '#808080';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingEnabled = false;
  imgs.forEach((im, i) => g.drawImage(im, gap + (i % cols) * (W * scale + gap), gap + Math.floor(i / cols) * (H * scale + gap), W * scale, H * scale));
  return c.toDataURL('image/png');
}

window.polish = { montage, bands, inkOf, optics, zoom, shoot, sheet, diffBox, inkBox, histogram, facts, box, textInk };
window.polishReady = true;
