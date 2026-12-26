// The software frame the preview draws into: 640x480 RGBA pixels, drawn the
// way the console draws (web/exact/raster.js) wherever that is ported, and a
// canvas fallback, composited into the same pixels, for what is not yet.
// Exports bake from the same frame, so what is exported is what was shown.

import { rectBg, rectBorder, rectGrad, rectGradRadius, text as drawText, blend } from './raster.js';
import { layoutLabel, dotted } from './txt.js';
import { keep } from './cache.js';

const area = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 });
function intersect(a, b) {
  const r = area(Math.max(a.x1, b.x1), Math.max(a.y1, b.y1), Math.min(a.x2, b.x2), Math.min(a.y2, b.y2));
  return r.x1 <= r.x2 && r.y1 <= r.y2 ? r : null;
}

const RGB = new Map();
// '#rrggbb' (or '#rgb') as [r, g, b]; anything else is black.
export function rgbOf(c) {
  let v = RGB.get(c);
  if (v) return v;
  let s = typeof c === 'string' ? c.trim() : '';
  if (/^#[0-9a-f]{3}$/i.test(s)) s = '#' + [...s.slice(1)].map((x) => x + x).join('');
  v = /^#[0-9a-f]{6}/i.test(s) ? [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) : [0, 0, 0];
  keep(RGB, c, v, 4096);
  return v;
}

// A rounded gradient builds a texture twice its radius across; past this
// the console's GPU could not hold it either.
const MAX_FRAG_RADIUS = 2046;
const clampOpa = (a) => Math.max(0, Math.min(255, Math.round(a)));

let scratch = null;
// Patches drawn by the canvas fallback, by key (see Painter.approx).
const patches = new Map();
function scratchCanvas(w, h) {
  if (!scratch || scratch.width < w || scratch.height < h) {
    scratch = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  }
  return scratch;
}

export class Painter {
  // transparent: start from clear pixels (a picture laid over something
  // else later); otherwise every pixel is opaque, as on the screen.
  constructor(w = 640, h = 480, { transparent = false } = {}) {
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
    this.words = new Uint32Array(this.data.buffer);
    if (!transparent) this.words.fill(0xff000000);
    this.img = { w, h, data: this.data };
    // The style opacity of what is being drawn (LVGL 8.4 multiplies it into
    // each part's opacity: (opa * part_opa) >> 8 below LV_OPA_MAX).
    this.opa = 255;
    this.full = area(0, 0, w - 1, h - 1);
    this.clip = this.full;
    this.stack = [];
    // Plain notes for the page about what was approximated in this frame.
    this.notes = new Set();
  }

  styleOpa(opa) {
    return this.opa >= 253 ? opa : (this.opa * opa) >> 8;
  }

  save() {
    this.stack.push(this.clip);
  }

  restore() {
    this.clip = this.stack.pop() || this.full;
  }

  // Narrow the clip to a box (pixel edges are rounded as LVGL areas).
  clipRect(x, y, w, h) {
    const x1 = Math.round(x), y1 = Math.round(y);
    const r = area(x1, y1, Math.round(x + w) - 1, Math.round(y + h) - 1);
    this.clip = intersect(this.clip, r) || area(0, 0, -1, -1);
  }

  // Every pixel set to one colour (SDL_RenderClear).
  clear(colour) {
    const [r, g, b] = rgbOf(colour);
    const probe = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
    this.words.fill(probe ? (0xff000000 | (b << 16) | (g << 8) | r) >>> 0 : ((r << 24) | (g << 16) | (b << 8) | 0xff) >>> 0);
  }

  // An LVGL object's background: radius r, opacity a, and with `colourEnd`
  // a vertical gradient (horizontal with vertical = false).
  rect(x, y, w, h, r, colour, a = 255, colourEnd = colour, vertical = true) {
    const part = clampOpa(a);
    const opa = this.styleOpa(part);
    if (opa <= 0 || w <= 0 || h <= 0) return;
    const c = area(Math.round(x), Math.round(y), Math.round(x + w) - 1, Math.round(y + h) - 1);
    const draw = intersect(c, this.clip);
    if (!draw) return;
    const rr = Math.max(0, Math.round(r));
    // lv_obj_init_draw_rect_dsc only takes the gradient with a background
    // opacity above LV_OPA_MIN; the SDL backend then draws it opaque.
    if (colourEnd && colourEnd !== colour && part > 2) {
      const c0 = rgbOf(colour), c1 = rgbOf(colourEnd);
      if (rr > 0) rectGradRadius(this.img, c, draw, Math.min(rr, MAX_FRAG_RADIUS), c0, c1, vertical);
      else rectGrad(this.img, c, draw, c0, c1, vertical);
      return;
    }
    rectBg(this.img, c, draw, rr, rgbOf(colour), opa);
  }

  // An LVGL border: side 'left' | 'right' | 'top' | 'bottom' | 'full'.
  border(x, y, w, h, r, side, width, colour, a = 255) {
    const opa = this.styleOpa(clampOpa(a));
    if (opa <= 2 || width <= 0 || w <= 0 || h <= 0) return;
    const c = area(Math.round(x), Math.round(y), Math.round(x + w) - 1, Math.round(y + h) - 1);
    const draw = intersect(c, this.clip);
    if (!draw) return;
    rectBorder(this.img, c, draw, Math.max(0, Math.round(r)), side, Math.round(width), rgbOf(colour), opa);
  }

  // One line of text with its pen at (x, y) (the label's content origin).
  text(font, str, x, y, colour, a = 255) {
    const opa = this.styleOpa(clampOpa(a));
    if (opa <= 2) return;
    drawText(this.img, font, str, Math.round(x), Math.round(y), rgbOf(colour), opa, this.clip);
  }

  // An LVGL label: content area (x, y, w, h); long: 'dot' | 'wrap' | 'clip'
  // | 'expand'. Returns the lines drawn.
  label(font, str, x, y, w, h, colour, { align = 'left', long = 'dot', a = 255 } = {}) {
    const W = Math.round(w), H = Math.round(h);
    let s = str;
    if (long === 'dot') s = dotted(font, str, W, H, 0, 0, align).text;
    this.save();
    if (long !== 'expand') this.clipRect(x, y, w, h);
    const lines = layoutLabel(font, s, Math.round(x), Math.round(y), W, { align, wrap: long !== 'expand', clipTop: this.clip.y1 });
    for (const l of lines) this.text(font, l.text, l.x, l.y, colour, a);
    this.restore();
    return lines;
  }

  // A picture (straight RGBA { w, h, data }) drawn with its top-left at
  // (x, y), as LVGL's SDL backend draws an image: its own colours, or with
  // `recolour` set, that colour at the picture's alpha (full recolouring).
  pixels(px, x, y, recolour = null, a = 255) {
    const c = recolour === null ? null : rgbOf(recolour);
    const clip = this.clip, d = px.data, opa = this.styleOpa(clampOpa(a));
    if (opa <= 2) return;
    for (let j = 0; j < px.h; j++) {
      const yy = y + j;
      if (yy < clip.y1 || yy > clip.y2) continue;
      for (let i = 0; i < px.w; i++) {
        const xx = x + i;
        if (xx < clip.x1 || xx > clip.x2) continue;
        const o = (j * px.w + i) * 4;
        if (!d[o + 3]) continue;
        if (d[o + 3] === 255 && opa === 255 && !c) {
          // An opaque pixel is the picture's own (what the blend gives too).
          const t = (yy * this.w + xx) * 4;
          this.data[t] = d[o]; this.data[t + 1] = d[o + 1]; this.data[t + 2] = d[o + 2]; this.data[t + 3] = 255;
          continue;
        }
        blend(this.img, xx, yy, c || [d[o], d[o + 1], d[o + 2]], d[o + 3], opa);
      }
    }
  }

  // Canvas drawing for what is not yet drawn the console's way: fn(ctx)
  // draws on a clear canvas in screen coordinates inside `box`, and the
  // result is laid over the frame (plain source-over). With a `key`, what
  // fn drew is kept and reused for the same key at the same sub-pixel
  // position (icons and pictures repeat from frame to frame).
  approx(box, fn, key = null) {
    const x1 = Math.floor(box.x), y1 = Math.floor(box.y);
    const w = Math.ceil(box.x + box.w) - x1, h = Math.ceil(box.y + box.h) - y1;
    if (w <= 0 || h <= 0) return;
    const b = intersect(this.clip, area(x1, y1, x1 + w - 1, y1 + h - 1));
    if (!b) return;
    const k = key === null ? null : `${key}|${w}x${h}|${box.x - x1}|${box.y - y1}`;
    let patch = k === null ? null : patches.get(k);
    if (!patch) {
      const cv = scratchCanvas(Math.max(w, 1), Math.max(h, 1));
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.clip();
      ctx.translate(-x1, -y1);
      fn(ctx);
      ctx.restore();
      patch = { w, h, data: ctx.getImageData(0, 0, w, h).data };
      if (k !== null) {
        if (patches.size > 400) patches.delete(patches.keys().next().value);
        patches.set(k, patch);
      }
    }
    this.lay(patch, x1, y1, b);
  }

  // Lay an RGBA patch with its top-left at (x1, y1) over the frame, inside
  // the area b (plain source-over).
  lay(patch, x1, y1, b) {
    const src = patch.data, d = this.data;
    for (let y = b.y1; y <= b.y2; y++) {
      let o = (y * this.w + b.x1) * 4;
      let p = ((y - y1) * patch.w + (b.x1 - x1)) * 4;
      for (let x = b.x1; x <= b.x2; x++, o += 4, p += 4) {
        const al = src[p + 3];
        if (!al) continue;
        if (al === 255) {
          d[o] = src[p];
          d[o + 1] = src[p + 1];
          d[o + 2] = src[p + 2];
          d[o + 3] = 255;
        } else if (d[o + 3] !== 255) {
          const da = d[o + 3], oa = al + (da * (255 - al)) / 255;
          for (let c = 0; c < 3; c++) d[o + c] = (src[p + c] * al + (d[o + c] * da * (255 - al)) / 255) / oa;
          d[o + 3] = oa;
        } else {
          const ia = 255 - al;
          d[o] = (src[p] * al + d[o] * ia + 127) / 255;
          d[o + 1] = (src[p + 1] * al + d[o + 1] * ia + 127) / 255;
          d[o + 2] = (src[p + 2] * al + d[o + 2] * ia + 127) / 255;
        }
      }
    }
  }

  // Copy pixels (an ImageData-like { width, height, data }) to (x, y).
  put(src, x = 0, y = 0) {
    const w = src.width, h = src.height;
    for (let j = 0; j < h; j++) {
      const ty = y + j;
      if (ty < 0 || ty >= this.h) continue;
      const x0 = Math.max(0, x), x1 = Math.min(this.w, x + w);
      if (x1 <= x0) continue;
      this.data.set(src.data.subarray((j * w + (x0 - x)) * 4, (j * w + (x1 - x)) * 4), (ty * this.w + x0) * 4);
    }
  }

  imageData() {
    return new ImageData(this.data, this.w, this.h);
  }

  // Show the frame in `canvas` at `scale` (the bitmap is 640x480 at 1;
  // smaller copies are scaled smoothly, larger ones nearest-neighbour).
  toCanvas(canvas, scale = 1) {
    const w = Math.round(this.w * scale), h = Math.round(this.h * scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (scale === 1) {
      ctx.putImageData(this.imageData(), 0, 0);
      return;
    }
    const full = scratchCanvas(this.w, this.h);
    const sctx = full.getContext('2d', { willReadFrequently: true });
    sctx.putImageData(this.imageData(), 0, 0);
    ctx.imageSmoothingEnabled = scale < 1;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(full, 0, 0, this.w, this.h, 0, 0, w, h);
  }
}
