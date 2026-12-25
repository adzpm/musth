// A legal TrueType font that is very slow to draw, for the font check and
// the rasteriser's work and time limits (tests/exact.test.mjs builds it in
// memory). Glyph 1 is one contour of `points` on-curve points zigzagging
// across the em, every edge as tall as the glyph; every other glyph is a
// composite of glyph 1. Every table is the base font's except glyf and loca,
// and the checksums are made right, so it passes the structural checks.
//
//   node tools/exact/zigzag-font.mjs BASE.ttf OUT.ttf [POINTS] [WIDTH] [HEIGHT]

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function tables(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = {};
  for (let i = 0; i < v.getUint16(4); i++) {
    const o = 12 + 16 * i;
    const tag = String.fromCharCode(...b.subarray(o, o + 4));
    out[tag] = b.slice(v.getUint32(o + 8), v.getUint32(o + 8) + v.getUint32(o + 12));
  }
  return { flavor: v.getUint32(0), out };
}

function checksum(d) {
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s = (s + (((d[i] << 24) | ((d[i + 1] || 0) << 16) | ((d[i + 2] || 0) << 8) | (d[i + 3] || 0)) >>> 0)) >>> 0;
  return s;
}

function sfnt(flavor, t) {
  const tags = Object.keys(t).sort();
  let at = 12 + 16 * tags.length;
  const offsets = tags.map((tag) => {
    const o = at;
    at += (t[tag].length + 3) & ~3;
    return o;
  });
  const out = new Uint8Array(at);
  const v = new DataView(out.buffer);
  let sel = 0;
  while (1 << (sel + 1) <= tags.length) sel++;
  v.setUint32(0, flavor);
  v.setUint16(4, tags.length);
  v.setUint16(6, 16 << sel);
  v.setUint16(8, sel);
  v.setUint16(10, tags.length * 16 - (16 << sel));
  tags.forEach((tag, i) => {
    const d = t[tag];
    if (tag === 'head') new DataView(d.buffer, d.byteOffset, d.byteLength).setUint32(8, 0);
    const o = 12 + 16 * i;
    for (let k = 0; k < 4; k++) out[o + k] = tag.charCodeAt(k);
    v.setUint32(o + 4, checksum(d));
    v.setUint32(o + 8, offsets[i]);
    v.setUint32(o + 12, d.length);
    out.set(d, offsets[i]);
  });
  v.setUint32(offsets[tags.indexOf('head')] + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}

// `outside`: the zigzag runs just left of the box the glyph declares (0 to
// width), so every edge takes the rasteriser's full-width path.
export function zigzagFont(base, { points = 19998, width = 19998, height = 15000, outside = false } = {}) {
  const { flavor, out: t } = tables(base);
  const glyphs = new DataView(t.maxp.buffer, t.maxp.byteOffset).getUint16(4);
  const be = (v) => [(v >> 8) & 255, v & 255];
  const g1 = [...be(1), ...be(0), ...be(0), ...be(width), ...be(height), ...be(points - 1), ...be(0)];
  for (let i = 0; i < points; i++) g1.push(1); // on the curve, both deltas as 16-bit words
  const xs = [], ys = [];
  let px = 0, py = 0;
  for (let i = 0; i < points; i++) {
    const x = outside ? (i % 2 ? -499 : -500) : Math.round((i * width) / (points - 1)), y = i % 2 ? height : 0;
    xs.push(...be((x - px) & 0xffff));
    ys.push(...be((y - py) & 0xffff));
    px = x;
    py = y;
  }
  g1.push(...xs, ...ys);
  while (g1.length % 4) g1.push(0);
  // A composite of glyph 1 placed at 0,0 (ARG_1_AND_2_ARE_WORDS | ARGS_ARE_XY_VALUES).
  const part = [...be(0xffff), ...be(0), ...be(0), ...be(width), ...be(height), ...be(3), ...be(1), ...be(0), ...be(0)];
  const glyf = [];
  const loca = new DataView(new ArrayBuffer((glyphs + 1) * 4));
  for (let g = 0; g < glyphs; g++) {
    loca.setUint32(g * 4, glyf.length);
    if (g === 1) glyf.push(...g1);
    else if (g > 1) glyf.push(...part);
  }
  loca.setUint32(glyphs * 4, glyf.length);
  t.glyf = new Uint8Array(glyf);
  t.loca = new Uint8Array(loca.buffer);
  new DataView(t.head.buffer, t.head.byteOffset).setInt16(50, 1); // long loca offsets
  return sfnt(flavor, t);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [base, out, points, width, height] = process.argv.slice(2);
  if (!base || !out) {
    console.error('usage: node tools/exact/zigzag-font.mjs BASE.ttf OUT.ttf [POINTS] [WIDTH] [HEIGHT]');
    process.exit(2);
  }
  const opts = {};
  if (points) opts.points = +points;
  if (width) opts.width = +width;
  if (height) opts.height = +height;
  writeFileSync(out, zigzagFont(new Uint8Array(readFileSync(base)), opts));
}
