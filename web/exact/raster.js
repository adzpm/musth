// Pixel-exact drawing of what the muOS 2606.0 frontend draws with LVGL 8.4's
// SDL backend on the console's GLES2 renderer: rectangles (radius corners
// and borders from LVGL's software masks, assembled from cached fragments
// the way lv_draw_sdl_rect.c does it) and tiny_ttf text, blended the way the
// GPU blends (fragment colour and alpha in half precision, SDL_BLENDMODE_BLEND).
// Works on an RGBA pixel buffer { w, h, data, ox, oy } whose pixels are
// opaque; (ox, oy) is the screen position of its first pixel (default 0).

import { radiusMask, dumpMask } from './lvmask.js';
import { drawLine } from './label.js';
import { keep } from './cache.js';

// ---------------------------------------------------------------- GPU blend

// Round to IEEE half precision, nearest-even (mediump on the console's GPU).
function half(v) {
  if (v === 0) return 0;
  const e = Math.max(Math.floor(Math.log2(v)), -14);
  const q = 2 ** (e - 10);
  const m = v / q, fl = Math.floor(m), d = m - fl;
  return (d > 0.5 || (d === 0.5 && fl % 2) ? fl + 1 : fl) * q;
}
const HALF = new Float64Array(256);
for (let i = 0; i < 256; i++) HALF[i] = half(i / 255);

// What is derived and what is fitted in this blend. Derived: SDL's GLES2
// renderer blends with glBlendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA) and
// takes the texture's alpha times the alpha modulation. Fitted, to the
// anti-aliased text edge pixels of screen captures of one console (a
// Mali GPU): the fragment colour and alpha are rounded to half precision
// (the shaders' mediump, a hypothesis the captures agree with), and the
// framebuffer rounds a blended value to the lower integer up to a hair
// above .5 (ROUND_BIAS; the captures put that point between .5014 and
// .5018). If either were wrong on another device (highp shaders, a GPU
// that rounds at .5 exactly), edge pixels of text and rounded corners would
// differ by one level (1/255) on some colour pairs; shapes, positions and
// solid fills would not change. tests/exact.test.mjs holds the model to
// sample values where each fitted choice decides the result.
export const ROUND_BIAS = 1.6e-3;

// One channel of SDL_BLENDMODE_BLEND: src * a + dst * (1 - a).
let blendCh = (src, dst, al) => Math.floor((HALF[src] * al + (dst / 255) * (1 - al)) * 255 + 0.5 - ROUND_BIAS);

// For measurements: replace the channel blend (src, dst: 0..255, al: the
// half-precision alpha) and get the half() rounding used here.
export function setBlendModel(fn) {
  blendCh = fn;
}
export { half };

// Blend colour rgb with 8-bit coverage `a` (texture alpha) and alpha
// modulation `mod` over pixel i of `img`.
export function blend(img, x, y, rgb, a, mod = 255) {
  x -= img.ox || 0;
  y -= img.oy || 0;
  if (x < 0 || y < 0 || x >= img.w || y >= img.h || a === 0) return;
  let al = HALF[a];
  if (mod !== 255) al = half(al * HALF[mod]);
  const o = (y * img.w + x) * 4, d = img.data;
  if (al >= 1) { d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = 255; return; }
  if (d[o + 3] !== 255) {
    // A picture drawn over nothing yet (an exported overlay): plain
    // non-premultiplied "over", since it is blended on the console later.
    const da = d[o + 3] / 255, oa = al + da * (1 - al);
    for (let k = 0; k < 3; k++) d[o + k] = Math.round((rgb[k] * al + d[o + k] * da * (1 - al)) / oa);
    d[o + 3] = Math.round(oa * 255);
    return;
  }
  d[o] = blendCh(rgb[0], d[o], al);
  d[o + 1] = blendCh(rgb[1], d[o + 1], al);
  d[o + 2] = blendCh(rgb[2], d[o + 2], al);
}

// The same blend over a whole box with one colour and one coverage: the
// common case (rectangles, the inside of rounded ones), done in one pass.
export function fillSpan(img, x1, y1, x2, y2, rgb, a, mod = 255) {
  if (a === 0) return;
  const ox = img.ox || 0, oy = img.oy || 0;
  x1 = Math.max(x1 - ox, 0); x2 = Math.min(x2 - ox, img.w - 1);
  y1 = Math.max(y1 - oy, 0); y2 = Math.min(y2 - oy, img.h - 1);
  if (x1 > x2 || y1 > y2) return;
  let al = HALF[a];
  if (mod !== 255) al = half(al * HALF[mod]);
  const d = img.data;
  const opaque = al >= 1;
  const s0 = HALF[rgb[0]] * al * 255 + 0.5 - ROUND_BIAS, s1 = HALF[rgb[1]] * al * 255 + 0.5 - ROUND_BIAS, s2 = HALF[rgb[2]] * al * 255 + 0.5 - ROUND_BIAS;
  const k = 1 - al;
  for (let y = y1; y <= y2; y++) {
    let o = (y * img.w + x1) * 4;
    for (let x = x1; x <= x2; x++, o += 4) {
      if (opaque) {
        d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = 255;
      } else if (d[o + 3] === 255) {
        d[o] = Math.floor(s0 + d[o] * k);
        d[o + 1] = Math.floor(s1 + d[o + 1] * k);
        d[o + 2] = Math.floor(s2 + d[o + 2] * k);
      } else blend(img, x + ox, y + oy, rgb, a, mod);
    }
  }
}

const inClip = (clip, x, y) => !clip || (x >= clip.x1 && x <= clip.x2 && y >= clip.y1 && y <= clip.y2);

// SDL_RenderCopy(Ex) of an alpha texture with nearest sampling, colour and
// alpha modulation, clipped to `clip` (an LVGL area, inclusive).
function copy(img, tex, src, dst, rgb, mod, clip, flipH = false, flipV = false) {
  if (typeof rgb !== 'function' && !clip && (src.w === 1 || src.h === 1)) {
    // A stretched strip of the fragment: every row (or column) is one texel.
    if (src.w === 1 && src.h === 1) return fillSpan(img, dst.x, dst.y, dst.x + dst.w - 1, dst.y + dst.h - 1, rgb, tex.data[src.y * tex.w + src.x], mod);
    if (src.w === 1) {
      for (let j = 0; j < dst.h; j++) {
        let v = Math.floor(((j + 0.5) * src.h) / dst.h);
        if (flipV) v = src.h - 1 - v;
        fillSpan(img, dst.x, dst.y + j, dst.x + dst.w - 1, dst.y + j, rgb, tex.data[(src.y + v) * tex.w + src.x], mod);
      }
      return;
    }
    for (let i = 0; i < dst.w; i++) {
      let u = Math.floor(((i + 0.5) * src.w) / dst.w);
      if (flipH) u = src.w - 1 - u;
      fillSpan(img, dst.x + i, dst.y, dst.x + i, dst.y + dst.h - 1, rgb, tex.data[src.y * tex.w + src.x + u], mod);
    }
    return;
  }
  for (let j = 0; j < dst.h; j++) {
    let v = Math.floor(((j + 0.5) * src.h) / dst.h);
    if (flipV) v = src.h - 1 - v;
    for (let i = 0; i < dst.w; i++) {
      let u = Math.floor(((i + 0.5) * src.w) / dst.w);
      if (flipH) u = src.w - 1 - u;
      const x = dst.x + i, y = dst.y + j;
      if (!inClip(clip, x, y)) continue;
      blend(img, x, y, typeof rgb === 'function' ? rgb(x, y) : rgb, tex.data[(src.y + v) * tex.w + src.x + u], mod);
    }
  }
}

const area = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 });
function intersect(a, b) {
  const r = area(Math.max(a.x1, b.x1), Math.max(a.y1, b.y1), Math.min(a.x2, b.x2), Math.min(a.y2, b.y2));
  return r.x1 <= r.x2 && r.y1 <= r.y2 ? r : null;
}
const rect = (a) => ({ x: a.x1, y: a.y1, w: a.x2 - a.x1 + 1, h: a.y2 - a.y1 + 1 });

// ---------------------------------------------------------------- rectangles

const FRAG_SPACING = 3;
const bgFrags = new Map();
const borderFrags = new Map();

function bgFrag(r) {
  let t = bgFrags.get(r);
  if (!t) {
    t = dumpMask(area(0, 0, r - 1, r - 1), [radiusMask(area(0, 0, r * 2 - 1, r * 2 - 1), r)]);
    keep(bgFrags, r, t, 256);
  }
  return t;
}

function drawCorners(img, frag, fs, c, clip, rgb, mod, full) {
  let corner = area(c.x1, c.y1, c.x1 + fs - 1, c.y1 + fs - 1);
  let d = intersect(corner, clip);
  if (d) copy(img, frag, { x: d.x1 - corner.x1, y: d.y1 - corner.y1, w: d.x2 - d.x1 + 1, h: d.y2 - d.y1 + 1 }, rect(d), rgb, mod, null);
  corner = { ...corner, x1: Math.max(c.x2 - fs + 1, c.x1 + fs), x2: c.x2 };
  d = intersect(corner, clip);
  if (d) {
    const dw = d.x2 - d.x1 + 1, dh = d.y2 - d.y1 + 1;
    if (full) copy(img, frag, { x: fs + FRAG_SPACING + d.x1 - corner.x1, y: d.y1 - corner.y1, w: dw, h: dh }, rect(d), rgb, mod, null);
    else copy(img, frag, { x: corner.x2 - d.x2, y: d.y1 - corner.y1, w: dw, h: dh }, rect(d), rgb, mod, null, true, false);
  }
  corner = { ...corner, y1: Math.max(c.y2 - fs + 1, c.y1 + fs), y2: c.y2 };
  d = intersect(corner, clip);
  if (d) {
    const dw = d.x2 - d.x1 + 1, dh = d.y2 - d.y1 + 1;
    if (full) copy(img, frag, { x: fs + FRAG_SPACING + d.x1 - corner.x1, y: fs + FRAG_SPACING + d.y1 - corner.y1, w: dw, h: dh }, rect(d), rgb, mod, null);
    else copy(img, frag, { x: corner.x2 - d.x2, y: corner.y2 - d.y2, w: dw, h: dh }, rect(d), rgb, mod, null, true, true);
  }
  corner = { ...corner, x1: c.x1, x2: c.x1 + fs - 1 };
  d = intersect(corner, clip);
  if (d) {
    const dw = d.x2 - d.x1 + 1, dh = d.y2 - d.y1 + 1;
    if (full) copy(img, frag, { x: d.x1 - corner.x1, y: fs + FRAG_SPACING + d.y1 - corner.y1, w: dw, h: dh }, rect(d), rgb, mod, null);
    else copy(img, frag, { x: d.x1 - corner.x1, y: corner.y2 - d.y2, w: dw, h: dh }, rect(d), rgb, mod, null, false, true);
  }
}

function drawBorders(img, frag, fs, c, clip, rgb, mod, full) {
  let b = area(c.x1 + fs, c.y1, c.x2 - fs, c.y1 + fs - 1);
  let d = intersect(b, clip);
  if (d) {
    const sy = d.y1 - b.y1, dh = d.y2 - d.y1 + 1;
    copy(img, frag, { x: full ? fs + 1 : fs - 1, y: sy, w: 1, h: dh }, rect(d), rgb, mod, null);
  }
  b = { ...b, y1: Math.max(c.y2 - fs + 1, c.y1 + fs), y2: c.y2 };
  d = intersect(b, clip);
  if (d) {
    const dh = d.y2 - d.y1 + 1;
    if (full) copy(img, frag, { x: fs + 1, y: fs + FRAG_SPACING + d.y1 - b.y1, w: 1, h: dh }, rect(d), rgb, mod, null);
    else copy(img, frag, { x: fs - 1, y: b.y2 - d.y2, w: 1, h: dh }, rect(d), rgb, mod, null, false, true);
  }
  b = area(c.x1, c.y1 + fs, c.x1 + fs - 1, c.y2 - fs);
  d = intersect(b, clip);
  if (d) {
    const dw = d.x2 - d.x1 + 1, sx = d.x1 - b.x1;
    copy(img, frag, { x: sx, y: full ? fs + 1 : fs - 1, w: dw, h: 1 }, rect(d), rgb, mod, null);
  }
  b = { ...b, x1: Math.max(c.x2 - fs + 1, c.x1 + fs), x2: c.x2 };
  d = intersect(b, clip);
  if (d) {
    const dw = d.x2 - d.x1 + 1;
    if (full) copy(img, frag, { x: fs + FRAG_SPACING + d.x1 - b.x1, y: fs + 1, w: dw, h: 1 }, rect(d), rgb, mod, null);
    else copy(img, frag, { x: b.x2 - d.x2, y: fs - 1, w: dw, h: 1 }, rect(d), rgb, mod, null, true, false);
  }
}

// lv_draw_sdl_draw_rect's background: coords and clip are LVGL areas; rgb
// may be a function (x, y) => rgb for a fill that changes across the box.
export function rectBg(img, coords, clip, radius, rgb, opa = 255) {
  if (opa === 0) return;
  const draw = intersect(coords, clip || coords);
  if (!draw) return;
  if (opa > 253) opa = 255;
  if (radius <= 0) {
    if (typeof rgb !== 'function') return fillSpan(img, draw.x1, draw.y1, draw.x2, draw.y2, rgb, 255, opa);
    if (rgb.vertical === true) {
      for (let y = draw.y1; y <= draw.y2; y++) fillSpan(img, draw.x1, y, draw.x2, y, rgb(draw.x1, y), 255, opa);
      return;
    }
    if (rgb.vertical === false) {
      for (let x = draw.x1; x <= draw.x2; x++) fillSpan(img, x, draw.y1, x, draw.y2, rgb(x, draw.y1), 255, opa);
      return;
    }
    for (let y = draw.y1; y <= draw.y2; y++) for (let x = draw.x1; x <= draw.x2; x++) blend(img, x, y, rgb(x, y), 255, opa);
    return;
  }
  const w = coords.x2 - coords.x1 + 1, h = coords.y2 - coords.y1 + 1;
  const r = Math.min(w >> 1, h >> 1, radius);
  const frag = bgFrag(r);
  drawCorners(img, frag, r, coords, draw, rgb, opa, false);
  drawBorders(img, frag, r, coords, draw, rgb, opa, false);
  const center = area(coords.x1 + r, coords.y1 + r, coords.x2 - r, coords.y2 - r);
  if (center.x2 < center.x1 || center.y2 < center.y1) return;
  const d = intersect(center, draw);
  if (!d) return;
  if (typeof rgb === 'function' && rgb.vertical !== undefined) {
    // the inside of a rounded gradient box: one colour per row (column)
    const a = frag.data[(r - 1) * frag.w + r - 1];
    if (rgb.vertical) for (let y = d.y1; y <= d.y2; y++) fillSpan(img, d.x1, y, d.x2, y, rgb(d.x1, y), a, opa);
    else for (let x = d.x1; x <= d.x2; x++) fillSpan(img, x, d.y1, x, d.y2, rgb(x, d.y1), a, opa);
    return;
  }
  copy(img, frag, { x: r - 1, y: r - 1, w: 1, h: 1 }, rect(d), rgb, opa, null);
}

const SIDES = { left: 1, right: 2, top: 4, bottom: 8, full: 15 };

// lv_draw_sdl_draw_rect's border (draw_border + draw_border_generic).
export function rectBorder(img, coords, clip, radius, side, width, rgb, opa = 255) {
  const sides = typeof side === 'number' ? side : SIDES[side] || 0;
  if (!sides || width <= 0 || opa <= 2) return;
  const draw = intersect(coords, clip || coords);
  if (!draw) return;
  if (opa > 253) opa = 255;
  const cw = coords.x2 - coords.x1 + 1, ch = coords.y2 - coords.y1 + 1;
  const rout = Math.min(radius, Math.min(cw, ch) >> 1);
  const inner = {
    x1: coords.x1 + (sides & 1 ? width : -(width + rout)),
    x2: coords.x2 - (sides & 2 ? width : -(width + rout)),
    y1: coords.y1 + (sides & 4 ? width : -(width + rout)),
    y2: coords.y2 - (sides & 8 ? width : -(width + rout)),
  };
  const rin = Math.max(rout - width, 0);
  const off = { x1: inner.x1 - coords.x1, x2: inner.x2 - coords.x2, y1: inner.y1 - coords.y1, y2: inner.y2 - coords.y2 };
  const r = Math.min(rout, cw >> 1, ch >> 1);
  const fs = Math.max(r, Math.max(off.x1, off.y1, -off.x2, -off.y2));
  const key = [rout, rin, off.x1, off.y1, off.x2, off.y2].join(',');
  let frag = borderFrags.get(key);
  if (!frag) {
    const fa = area(0, 0, fs * 2 + FRAG_SPACING - 1, fs * 2 + FRAG_SPACING - 1);
    const masks = [];
    if (rout > 0) masks.push(radiusMask(fa, rout, false));
    masks.push(radiusMask(area(fa.x1 + off.x1, fa.y1 + off.y1, fa.x2 + off.x2, fa.y2 + off.y2), rin, true));
    frag = dumpMask(fa, masks);
    keep(borderFrags, key, frag, 256);
  }
  drawCorners(img, frag, fs, coords, draw, rgb, opa, true);
  drawBorders(img, frag, fs, coords, draw, rgb, opa, true);
}

// ---------------------------------------------------------------- text

// One line of an LVGL label at (x, y) (the label's content area origin).
export function text(img, font, str, x, y, rgb, opa = 255, clip = null) {
  drawLine(font, str, x, y, (px, py, a) => {
    if (inClip(clip, px, py)) blend(img, px, py, rgb, a, opa);
  });
}

// ---------------------------------------------------------------- gradients

const udiv255 = (x) => (x * 0x8081) >>> 23;

// lv_gradient_calculate for two stops at 0 and 255 over `range`.
export function gradientColour(c0, c1, range, frac) {
  const min = 0;
  const max = (255 * range) >> 8;
  if (frac <= min) return c0;
  if (frac >= max) return c1;
  const mix = Math.trunc(((frac - min) * 255) / (max - min)) & 255;
  const imix = 255 - mix;
  return [0, 1, 2].map((k) => udiv255(c1[k] * mix + c0[k] * imix));
}

const strips = new Map();
// The 256-texel strip lv_draw_sdl_rect_grad_strip_obtain builds.
export function gradientStrip(c0, c1) {
  const key = `${c0}|${c1}`;
  let s = strips.get(key);
  if (!s) {
    s = [];
    for (let i = 0; i < 256; i++) s.push(gradientColour(c0, c1, 256, i));
    keep(strips, key, s, 256);
  }
  return s;
}

// draw_bg_grad_simple: the strip stretched over the box with nearest
// sampling, from the source rows SDL is given. Returns (x, y) => rgb.
export function gradientAt(coords, draw, c0, c1, vertical = true) {
  const strip = gradientStrip(c0, c1);
  const size = vertical ? coords.y2 - coords.y1 + 1 : coords.x2 - coords.x1 + 1;
  const d0 = vertical ? draw.y1 - coords.y1 : draw.x1 - coords.x1;
  const dn = vertical ? draw.y2 - draw.y1 + 1 : draw.x2 - draw.x1 + 1;
  const s0 = Math.trunc((d0 * 255) / size);
  const sn = Math.trunc((dn * 256) / size);
  const at = (x, y) => {
    const j = vertical ? y - draw.y1 : x - draw.x1;
    const t = Math.min(255, Math.max(0, Math.floor(s0 + ((j + 0.5) * sn) / dn)));
    return strip[t];
  };
  at.vertical = vertical;
  return at;
}

// ---------------------------------------------------------------- screen gradient

// The screen's background gradient (BACKGROUND_GRADIENT_*). The 2606.0
// frontend draws this one itself, as a full-screen picture, and this is the
// rule it follows, as seen on the console and in its behaviour, written
// here in musth's own terms:
//
// - The ramp covers a span of the axis (rows for a vertical gradient,
//   columns for a horizontal one): from start/255 to stop/255 of its
//   length, both rounded down and kept on the screen; an empty or reversed
//   span means the whole axis.
// - Vertical: every row has one level, its distance into the span scaled
//   to 0..255 (rounded down, held at both ends), and one colour, the
//   first colour moved towards the second by level/256 of the difference
//   (rounded down, also for negative differences).
// - Horizontal: every row starts from the colour at the screen's left edge
//   and moves by one fixed whole step per pixel, the difference spread
//   over the span and rounded down twice (once per 255, once per 256).
//   That step is not held at the ends: a channel that runs past 0 or 255
//   wraps around.
// - Dithered (BACKGROUND_GRADIENT_DITHER): each channel gets an ordered
//   offset of -7..+8 from the standard 4x4 Bayer index, by row and column
//   modulo 4, and is then held to 0..255.
//
// The result is opaque RGBA for the whole screen.
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const screenGradients = new Map();

// The ramp's first position and length along an axis of `length`.
function rampSpan(length, start, stop) {
  const at = (v) => Math.min(Math.max(Math.trunc((v * length) / 255), 0), length);
  const [s, e] = [at(start), at(stop)];
  return s < e ? [s, e - s] : [0, Math.max(1, length)];
}

export function screenGradient(w, h, c0, c1, { vertical = true, dither = true, start = 0, stop = 255 } = {}) {
  const key = [w, h, c0, c1, vertical, dither, start, stop].join('|');
  const known = screenGradients.get(key);
  if (known) return known;
  const length = vertical ? h : w;
  const [first, span] = rampSpan(length, start, stop);
  const diff = [0, 1, 2].map((k) => c1[k] - c0[k]);
  const toward = (level) => diff.map((d, k) => c0[k] + ((d * level) >> 8));
  const levelAt = (pos) => Math.min(255, Math.max(0, Math.trunc(((pos - first) * 255) / span)));
  // The colour before dithering at each position along the axis.
  const profile = new Int32Array(length * 3);
  if (vertical) {
    for (let p = 0; p < length; p++) profile.set(toward(levelAt(p)), p * 3);
  } else {
    const left = toward(levelAt(0));
    const step = diff.map((d) => Math.trunc((d * 255) / span) >> 8);
    for (let p = 0; p < length; p++) for (let k = 0; k < 3; k++) profile[p * 3 + k] = (left[k] + step[k] * p) & 255;
  }
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, o = 0; y < h; y++) {
    for (let x = 0; x < w; x++, o += 4) {
      const p = (vertical ? y : x) * 3;
      const offset = dither ? BAYER4[((y & 3) << 2) | (x & 3)] - 7 : 0;
      buf[o] = profile[p] + offset;
      buf[o + 1] = profile[p + 1] + offset;
      buf[o + 2] = profile[p + 2] + offset;
      buf[o + 3] = 255;
    }
  }
  // About 1.2 MB each: only the last few.
  keep(screenGradients, key, buf, 4);
  return buf;
}
