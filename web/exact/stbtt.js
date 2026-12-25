// The console's glyph rasteriser, re-implemented in JavaScript: the TrueType
// path of stb_truetype v1.26 (public domain / MIT, Sean Barrett) as LVGL's
// tiny_ttf calls it in the muOS 2606.0 frontend. Every float operation is
// rounded to IEEE single precision (Math.fround) in the order the C code
// performs it, so the 8-bit coverage matches the C build bit for bit.
// Outlines come from glyf (TrueType) or from CFF Type 2 charstrings (OTF).

import { checkTime, OutOfTime, now } from './deadline.js';

const f = Math.fround;

// ---------------------------------------------------------------- work

// What one glyph bitmap may cost here, in units the rasteriser counts as it
// goes: a point of the flattened outline, an edge, a pixel of a scanline, an
// edge on a scanline and a pixel an edge crosses. An ordinary letter at
// 120 px costs well under 100,000; past GLYPH_WORK the glyph is left out
// (and the font check refuses a font whose letters would cost that, see
// fontDrawWork). The clock of the redraw is checked on every scanline.
export const GLYPH_WORK = 1000000;
export class TooMuchWork extends Error {
  constructor() {
    super('the glyph takes too much work to draw');
  }
}
let workLeft = Infinity;
function spend(n) {
  if ((workLeft -= n) < 0) throw new TooMuchWork();
}

// ---------------------------------------------------------------- font tables

function u16(d, o) { return (d[o] << 8) | d[o + 1]; }
function s16(d, o) { const v = u16(d, o); return v & 0x8000 ? v - 0x10000 : v; }
function u32(d, o) { return ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0; }
function s8(d, o) { const v = d[o]; return v & 0x80 ? v - 0x100 : v; }

function findTable(d, tag) {
  const n = u16(d, 4);
  for (let i = 0; i < n; i++) {
    const o = 12 + 16 * i;
    if (String.fromCharCode(d[o], d[o + 1], d[o + 2], d[o + 3]) === tag) return u32(d, o + 8);
  }
  return 0;
}

export function initFont(bytes) {
  const d = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const info = { data: d };
  const cmap = findTable(d, 'cmap');
  info.loca = findTable(d, 'loca');
  info.head = findTable(d, 'head');
  info.glyf = findTable(d, 'glyf');
  info.hhea = findTable(d, 'hhea');
  info.hmtx = findTable(d, 'hmtx');
  info.kern = findTable(d, 'kern');
  info.gpos = findTable(d, 'GPOS');
  info.gsub = findTable(d, 'GSUB'); // only looked at, never applied
  if (!cmap || !info.head || !info.hhea || !info.hmtx) throw new Error('not a TrueType font stb_truetype accepts');
  if (info.glyf) {
    if (!info.loca) throw new Error('not a TrueType font stb_truetype accepts');
  } else if (!initCff(info, d)) throw new Error('not a font stb_truetype accepts');
  const maxp = findTable(d, 'maxp');
  info.numGlyphs = maxp ? u16(d, maxp + 4) : 0xffff;
  info.indexMap = 0;
  const nt = u16(d, cmap + 2);
  for (let i = 0; i < nt; i++) {
    const rec = cmap + 4 + 8 * i;
    const pid = u16(d, rec);
    if (pid === 3) {
      const eid = u16(d, rec + 2);
      if (eid === 1 || eid === 10) info.indexMap = cmap + u32(d, rec + 4);
    } else if (pid === 0) info.indexMap = cmap + u32(d, rec + 4);
  }
  if (!info.indexMap) throw new Error('no Unicode cmap');
  info.indexToLocFormat = u16(d, info.head + 50);
  return info;
}

export function findGlyphIndex(info, cp) {
  const d = info.data, m = info.indexMap, format = u16(d, m);
  if (format === 0) {
    const bytes = u16(d, m + 2);
    return cp < bytes - 6 ? d[m + 6 + cp] : 0;
  }
  if (format === 6) {
    const first = u16(d, m + 6), count = u16(d, m + 8);
    return cp >= first && cp < first + count ? u16(d, m + 10 + (cp - first) * 2) : 0;
  }
  if (format === 4) {
    if (cp > 0xffff) return 0;
    const segcount = u16(d, m + 6) >> 1;
    let searchRange = u16(d, m + 8) >> 1;
    let entrySelector = u16(d, m + 10);
    const rangeShift = u16(d, m + 12) >> 1;
    const endCount = m + 14;
    let search = endCount;
    if (cp >= u16(d, search + rangeShift * 2)) search += rangeShift * 2;
    search -= 2;
    while (entrySelector) {
      searchRange >>= 1;
      const end = u16(d, search + searchRange * 2);
      if (cp > end) search += searchRange * 2;
      --entrySelector;
    }
    search += 2;
    const item = (search - endCount) >> 1;
    const start = u16(d, m + 14 + segcount * 2 + 2 + 2 * item);
    const last = u16(d, endCount + 2 * item);
    if (cp < start || cp > last) return 0;
    const offset = u16(d, m + 14 + segcount * 6 + 2 + 2 * item);
    if (offset === 0) return (cp + s16(d, m + 14 + segcount * 4 + 2 + 2 * item)) & 0xffff;
    return u16(d, offset + (cp - start) * 2 + m + 14 + segcount * 6 + 2 + 2 * item);
  }
  if (format === 12 || format === 13) {
    const ngroups = u32(d, m + 12);
    let low = 0, high = ngroups;
    while (low < high) {
      const mid = low + ((high - low) >> 1);
      const s = u32(d, m + 16 + mid * 12), e = u32(d, m + 16 + mid * 12 + 4);
      if (cp < s) high = mid;
      else if (cp > e) low = mid + 1;
      else {
        const g = u32(d, m + 16 + mid * 12 + 8);
        return format === 12 ? g + cp - s : g;
      }
    }
    return 0;
  }
  return 0;
}

function glyfOffset(info, g) {
  const d = info.data;
  if (g >= info.numGlyphs || info.indexToLocFormat >= 2) return -1;
  let g1, g2;
  if (info.indexToLocFormat === 0) {
    g1 = info.glyf + u16(d, info.loca + g * 2) * 2;
    g2 = info.glyf + u16(d, info.loca + g * 2 + 2) * 2;
  } else {
    g1 = info.glyf + u32(d, info.loca + g * 4);
    g2 = info.glyf + u32(d, info.loca + g * 4 + 4);
  }
  return g1 === g2 ? -1 : g1;
}

export function glyphBox(info, g) {
  if (info.cff) {
    // stbtt_GetGlyphBox reports success for CFF even when the charstring fails.
    let box = info.boxes.get(g);
    if (box) return box;
    const c = runCharstring(info, g, true);
    box = c ? { x0: c.minX, y0: c.minY, x1: c.maxX, y1: c.maxY } : { x0: 0, y0: 0, x1: 0, y1: 0 };
    info.boxes.set(g, box);
    return box;
  }
  const o = glyfOffset(info, g);
  if (o < 0) return null;
  const d = info.data;
  return { x0: s16(d, o + 2), y0: s16(d, o + 4), x1: s16(d, o + 6), y1: s16(d, o + 8) };
}

export function hMetrics(info, g) {
  const d = info.data, n = u16(d, info.hhea + 34);
  if (g < n) return { advance: s16(d, info.hmtx + 4 * g), lsb: s16(d, info.hmtx + 4 * g + 2) };
  return { advance: s16(d, info.hmtx + 4 * (n - 1)), lsb: s16(d, info.hmtx + 4 * n + 2 * (g - n)) };
}

export function vMetrics(info) {
  const d = info.data;
  return { ascent: s16(d, info.hhea + 4), descent: s16(d, info.hhea + 6), lineGap: s16(d, info.hhea + 8) };
}

export function scaleForMappingEmToPixels(info, px) {
  return f(px / u16(info.data, info.head + 18));
}

// ---------------------------------------------------------------- kerning

function kernInfo(info, g1, g2) {
  const d = info.data, k = info.kern;
  if (!k || u16(d, k + 2) < 1 || u16(d, k + 8) !== 1) return 0;
  let l = 0, r = u16(d, k + 10) - 1;
  const needle = ((g1 << 16) | g2) >>> 0;
  while (l <= r) {
    const m = (l + r) >> 1, straw = u32(d, k + 18 + m * 6);
    if (needle < straw) r = m - 1;
    else if (needle > straw) l = m + 1;
    else return s16(d, k + 22 + m * 6);
  }
  return 0;
}

function coverageIndex(d, t, glyph) {
  const fmt = u16(d, t);
  if (fmt === 1) {
    let l = 0, r = u16(d, t + 2) - 1;
    while (l <= r) {
      const m = (l + r) >> 1, id = u16(d, t + 4 + 2 * m);
      if (glyph < id) r = m - 1; else if (glyph > id) l = m + 1; else return m;
    }
    return -1;
  }
  if (fmt === 2) {
    let l = 0, r = u16(d, t + 2) - 1;
    while (l <= r) {
      const m = (l + r) >> 1, rec = t + 4 + 6 * m, s = u16(d, rec), e = u16(d, rec + 2);
      if (glyph < s) r = m - 1; else if (glyph > e) l = m + 1; else return u16(d, rec + 4) + glyph - s;
    }
    return -1;
  }
  return -1;
}

function glyphClass(d, t, glyph) {
  const fmt = u16(d, t);
  if (fmt === 1) {
    const start = u16(d, t + 2), count = u16(d, t + 4);
    if (glyph >= start && glyph < start + count) return u16(d, t + 6 + 2 * (glyph - start));
    return 0;
  }
  if (fmt === 2) {
    let l = 0, r = u16(d, t + 2) - 1;
    while (l <= r) {
      const m = (l + r) >> 1, rec = t + 4 + 6 * m, s = u16(d, rec), e = u16(d, rec + 2);
      if (glyph < s) r = m - 1; else if (glyph > e) l = m + 1; else return u16(d, rec + 4);
    }
    return 0;
  }
  return -1;
}

function gposInfo(info, g1, g2) {
  const d = info.data, base = info.gpos;
  if (!base || u16(d, base) !== 1 || u16(d, base + 2) !== 0) return 0;
  const list = base + u16(d, base + 8), count = u16(d, list);
  for (let i = 0; i < count; i++) {
    const lt = list + u16(d, list + 2 + 2 * i);
    if (u16(d, lt) !== 2) continue;
    const nsub = u16(d, lt + 4);
    for (let s = 0; s < nsub; s++) {
      const t = lt + u16(d, lt + 6 + 2 * s);
      const fmt = u16(d, t);
      const ci = coverageIndex(d, t + u16(d, t + 2), g1);
      if (ci === -1) continue;
      const vf1 = u16(d, t + 4), vf2 = u16(d, t + 6);
      if (fmt === 1) {
        if (!(vf1 === 4 && vf2 === 0)) return 0;
        const setCount = u16(d, t + 8);
        const pv = t + u16(d, t + 10 + 2 * ci);
        const n = u16(d, pv);
        if (ci >= setCount) return 0;
        let l = 0, r = n - 1;
        while (l <= r) {
          const m = (l + r) >> 1, rec = pv + 2 + 4 * m, second = u16(d, rec);
          if (g2 < second) r = m - 1; else if (g2 > second) l = m + 1; else return s16(d, rec + 2);
        }
      } else if (fmt === 2) {
        if (!(vf1 === 4 && vf2 === 0)) return 0;
        const c1 = glyphClass(d, t + u16(d, t + 8), g1), c2 = glyphClass(d, t + u16(d, t + 10), g2);
        const n1 = u16(d, t + 12), n2 = u16(d, t + 14);
        if (c1 < 0 || c1 >= n1 || c2 < 0 || c2 >= n2) return 0;
        return s16(d, t + 16 + 2 * (c1 * n2) + 2 * c2);
      } else return 0;
    }
  }
  return 0;
}

export function glyphKernAdvance(info, g1, g2) {
  if (info.gpos) return gposInfo(info, g1, g2);
  if (info.kern) return kernInfo(info, g1, g2);
  return 0;
}

// ---------------------------------------------------------------- outlines

const VMOVE = 1, VLINE = 2, VCURVE = 3, VCUBIC = 4;
const i16 = (v) => ((v << 16) >> 16);

function glyphShape(info, g) {
  if (info.cff) {
    const c = runCharstring(info, g, false);
    return c ? c.verts : [];
  }
  const d = info.data, o = glyfOffset(info, g);
  if (o < 0) return [];
  const nc = s16(d, o);
  const out = [];
  const setv = (type, x, y, cx, cy) => out.push({ type, x: i16(x), y: i16(y), cx: i16(cx), cy: i16(cy) });
  if (nc > 0) {
    const endPts = o + 10;
    const ins = u16(d, o + 10 + nc * 2);
    let p = o + 10 + nc * 2 + 2 + ins;
    const n = 1 + u16(d, endPts + nc * 2 - 2);
    const fl = new Uint8Array(n), xs = new Int16Array(n), ys = new Int16Array(n);
    let flags = 0, fc = 0;
    for (let i = 0; i < n; i++) {
      if (fc === 0) { flags = d[p++]; if (flags & 8) fc = d[p++]; } else --fc;
      fl[i] = flags;
    }
    let x = 0;
    for (let i = 0; i < n; i++) {
      const fg = fl[i];
      if (fg & 2) { const dx = d[p++]; x += fg & 16 ? dx : -dx; }
      else if (!(fg & 16)) { x = x + i16(d[p] * 256 + d[p + 1]); p += 2; }
      xs[i] = x;
    }
    let y = 0;
    for (let i = 0; i < n; i++) {
      const fg = fl[i];
      if (fg & 4) { const dy = d[p++]; y += fg & 32 ? dy : -dy; }
      else if (!(fg & 32)) { y = y + i16(d[p] * 256 + d[p + 1]); p += 2; }
      ys[i] = y;
    }
    let nextMove = 0, wasOff = 0, startOff = 0, j = 0;
    let sx = 0, sy = 0, cx = 0, cy = 0, scx = 0, scy = 0;
    const close = () => {
      if (startOff) {
        if (wasOff) setv(VCURVE, (cx + scx) >> 1, (cy + scy) >> 1, cx, cy);
        setv(VCURVE, sx, sy, scx, scy);
      } else if (wasOff) setv(VCURVE, sx, sy, cx, cy);
      else setv(VLINE, sx, sy, 0, 0);
    };
    for (let i = 0; i < n; i++) {
      const fg = fl[i], px = xs[i], py = ys[i];
      if (nextMove === i) {
        if (i !== 0) close();
        startOff = !(fg & 1) ? 1 : 0;
        if (startOff) {
          scx = px; scy = py;
          if (!(fl[i + 1] & 1)) { sx = (px + xs[i + 1]) >> 1; sy = (py + ys[i + 1]) >> 1; }
          else { sx = xs[i + 1]; sy = ys[i + 1]; ++i; }
        } else { sx = px; sy = py; }
        setv(VMOVE, sx, sy, 0, 0);
        wasOff = 0;
        nextMove = 1 + u16(d, endPts + j * 2);
        ++j;
      } else if (!(fg & 1)) {
        if (wasOff) setv(VCURVE, (cx + px) >> 1, (cy + py) >> 1, cx, cy);
        cx = px; cy = py; wasOff = 1;
      } else {
        if (wasOff) setv(VCURVE, px, py, cx, cy); else setv(VLINE, px, py, 0, 0);
        wasOff = 0;
      }
    }
    close();
  } else if (nc < 0) {
    let c = o + 10, more = 1;
    while (more) {
      const flags = u16(d, c); c += 2;
      const gidx = u16(d, c); c += 2;
      const mtx = [1, 0, 0, 1, 0, 0];
      if (flags & 2) {
        if (flags & 1) { mtx[4] = s16(d, c); mtx[5] = s16(d, c + 2); c += 4; }
        else { mtx[4] = s8(d, c); mtx[5] = s8(d, c + 1); c += 2; }
      }
      if (flags & 8) { mtx[0] = mtx[3] = f(s16(d, c) / 16384); mtx[1] = mtx[2] = 0; c += 2; }
      else if (flags & 64) { mtx[0] = f(s16(d, c) / 16384); mtx[1] = mtx[2] = 0; mtx[3] = f(s16(d, c + 2) / 16384); c += 4; }
      else if (flags & 128) { for (let k = 0; k < 4; k++) mtx[k] = f(s16(d, c + 2 * k) / 16384); c += 8; }
      const m = f(Math.sqrt(f(f(mtx[0] * mtx[0]) + f(mtx[1] * mtx[1]))));
      const nn = f(Math.sqrt(f(f(mtx[2] * mtx[2]) + f(mtx[3] * mtx[3]))));
      const tr = (x, y, a, b, e) => i16(Math.trunc(f(m * f(f(f(a * x) + f(b * y)) + e))));
      for (const v of glyphShape(info, gidx)) {
        out.push({
          type: v.type,
          x: tr(v.x, v.y, mtx[0], mtx[2], mtx[4]), y: i16(Math.trunc(f(nn * f(f(f(mtx[1] * v.x) + f(mtx[3] * v.y)) + mtx[5])))),
          cx: tr(v.cx, v.cy, mtx[0], mtx[2], mtx[4]), cy: i16(Math.trunc(f(nn * f(f(f(mtx[1] * v.cx) + f(mtx[3] * v.cy)) + mtx[5])))),
        });
      }
      more = flags & 32;
    }
  }
  return out;
}

// ---------------------------------------------------------------- CFF

// stbtt__buf: a window on the font data with a read cursor.
function buf(d, off, size) { return { d, off, size, cursor: 0 }; }
const NOBUF = () => buf(null, 0, 0);
function get8(b) { return b.cursor >= b.size ? 0 : b.d[b.off + b.cursor++]; }
function peek8(b) { return b.cursor >= b.size ? 0 : b.d[b.off + b.cursor]; }
function seek(b, o) { b.cursor = o > b.size || o < 0 ? b.size : o; }
function skip(b, o) { seek(b, b.cursor + o); }
function getN(b, n) { let v = 0; for (let i = 0; i < n; i++) v = ((v << 8) | get8(b)) >>> 0; return v; }
function range(b, o, s) {
  if (o < 0 || s < 0 || o > b.size || s > b.size - o) return NOBUF();
  return buf(b.d, b.off + o, s);
}
function cffGetIndex(b) {
  const start = b.cursor, count = getN(b, 2);
  if (count) {
    const offsize = get8(b);
    skip(b, offsize * count);
    skip(b, getN(b, offsize) - 1);
  }
  return range(b, start, b.cursor - start);
}
// stbtt__cff_int, as the uint32 it returns.
function cffInt(b) {
  const b0 = get8(b);
  if (b0 >= 32 && b0 <= 246) return (b0 - 139) >>> 0;
  if (b0 >= 247 && b0 <= 250) return ((b0 - 247) * 256 + get8(b) + 108) >>> 0;
  if (b0 >= 251 && b0 <= 254) return (-(b0 - 251) * 256 - get8(b) - 108) >>> 0;
  if (b0 === 28) return getN(b, 2);
  if (b0 === 29) return getN(b, 4);
  return 0;
}
function skipOperand(b) {
  if (peek8(b) === 30) {
    skip(b, 1);
    while (b.cursor < b.size) {
      const v = get8(b);
      if ((v & 0xf) === 0xf || v >> 4 === 0xf) break;
    }
  } else cffInt(b);
}
function dictGet(b, key) {
  seek(b, 0);
  while (b.cursor < b.size) {
    const start = b.cursor;
    while (peek8(b) >= 28) skipOperand(b);
    const end = b.cursor;
    let op = get8(b);
    if (op === 12) op = get8(b) | 0x100;
    if (op === key) return range(b, start, end - start);
  }
  return range(b, 0, 0);
}
function dictInts(b, key, n, out) {
  const ops = dictGet(b, key);
  for (let i = 0; i < n && ops.cursor < ops.size; i++) out[i] = cffInt(ops);
}
function indexCount(b) { seek(b, 0); return getN(b, 2); }
function indexGet(b0, i) {
  const b = { ...b0 };
  seek(b, 0);
  const count = getN(b, 2), offsize = get8(b);
  skip(b, i * offsize);
  const start = getN(b, offsize), end = getN(b, offsize);
  return range(b, 2 + (count + 1) * offsize + start, end - start);
}
function getSubrs(cff0, fontdict) {
  const cff = { ...cff0 }, loc = [0, 0], off = [0];
  dictInts({ ...fontdict }, 18, 2, loc);
  if (!loc[1] || !loc[0]) return NOBUF();
  const pdict = range(cff, loc[1], loc[0]);
  dictInts(pdict, 19, 1, off);
  if (!off[0]) return NOBUF();
  seek(cff, loc[1] + off[0]);
  return cffGetIndex(cff);
}

// The CFF part of stbtt_InitFont_internal (Type 2 charstrings only).
function initCff(info, d) {
  const at = findTable(d, 'CFF ');
  if (!at) return false;
  info.fontdicts = NOBUF();
  info.fdselect = NOBUF();
  info.cff = buf(d, at, d.length - at);
  info.boxes = new Map();
  const b = { ...info.cff };
  skip(b, 2);
  seek(b, get8(b));
  cffGetIndex(b); // name INDEX
  const topdict = indexGet(cffGetIndex(b), 0);
  cffGetIndex(b); // string INDEX
  info.gsubrs = cffGetIndex(b);
  const charstrings = [0], cstype = [2], fdarrayoff = [0], fdselectoff = [0];
  dictInts(topdict, 17, 1, charstrings);
  dictInts(topdict, 0x100 | 6, 1, cstype);
  dictInts(topdict, 0x100 | 36, 1, fdarrayoff);
  dictInts(topdict, 0x100 | 37, 1, fdselectoff);
  info.subrs = getSubrs(b, topdict);
  if (cstype[0] !== 2 || charstrings[0] === 0) return false;
  if (fdarrayoff[0]) {
    if (!fdselectoff[0]) return false;
    seek(b, fdarrayoff[0]);
    info.fontdicts = cffGetIndex(b);
    info.fdselect = range(b, fdselectoff[0], b.size - fdselectoff[0]);
  }
  seek(b, charstrings[0]);
  info.charstrings = cffGetIndex(b);
  return true;
}

function getSubr(idx, n) {
  const count = indexCount({ ...idx });
  const bias = count >= 33900 ? 32768 : count >= 1240 ? 1131 : 107;
  n += bias;
  if (n < 0 || n >= count) return NOBUF();
  return indexGet(idx, n);
}

function cidGlyphSubrs(info, g) {
  const fd = { ...info.fdselect };
  let sel = -1;
  seek(fd, 0);
  const fmt = get8(fd);
  if (fmt === 0) {
    skip(fd, g);
    sel = get8(fd);
  } else if (fmt === 3) {
    const n = getN(fd, 2);
    let start = getN(fd, 2);
    for (let i = 0; i < n; i++) {
      const v = get8(fd), end = getN(fd, 2);
      if (g >= start && g < end) { sel = v; break; }
      start = end;
    }
  }
  return getSubrs(info.cff, indexGet(info.fontdicts, sel));
}

// stbtt__run_charstring with an stbtt__csctx: the outline (bounds = false)
// or the integer bounds (bounds = true), or null where stb gives up.
// The work one charstring may take (operators and operands read, through
// any subroutines) and the points it may make. stb has no limit; past
// these the glyph is drawn empty here, and the page's font check
// (cffWithinBudget) refuses such a font before the engine or the console
// sees it.
export const CFF_STEPS = 20000;
export const CFF_POINTS = 20000;
export class CffBudget extends Error {}

function runCharstring(info, g, bounds) {
  const c = { started: false, firstX: 0, firstY: 0, x: 0, y: 0, minX: 0, maxX: 0, minY: 0, maxY: 0, verts: [], n: 0 };
  try {
    return runCharstringIn(info, g, bounds, c);
  } catch (e) {
    if (e instanceof CffBudget) return null;
    throw e;
  }
}

// Every charstring of a CFF font run once within the budget, and the whole
// font within `total` steps: false when any goes over (the font check
// refuses such a font). True for a TrueType font.
export function cffWithinBudget(bytes, total = 4000000) {
  const info = initFont(bytes);
  if (!info.cff) return true;
  let spent = 0;
  for (let g = 0; g < info.numGlyphs; g++) {
    const c = { started: false, firstX: 0, firstY: 0, x: 0, y: 0, minX: 0, maxX: 0, minY: 0, maxY: 0, verts: [], n: 0, steps: 0 };
    try {
      runCharstringIn(info, g, true, c);
    } catch (e) {
      if (e instanceof CffBudget) return false;
      throw e;
    }
    spent += c.steps;
    if (spent > total) return false;
  }
  return true;
}

function runCharstringIn(info, g, bounds, c) {
  c.steps = c.steps || 0;
  const track = (x, y) => {
    if (x > c.maxX || !c.started) c.maxX = x;
    if (y > c.maxY || !c.started) c.maxY = y;
    if (x < c.minX || !c.started) c.minX = x;
    if (y < c.minY || !c.started) c.minY = y;
    c.started = true;
  };
  const v = (type, x, y, cx, cy, cx1, cy1) => {
    if (bounds) {
      track(x, y);
      if (type === VCUBIC) { track(cx, cy); track(cx1, cy1); }
    } else c.verts.push({ type, x: i16(x), y: i16(y), cx: i16(cx), cy: i16(cy), cx1: i16(cx1), cy1: i16(cy1) });
    if (++c.n > CFF_POINTS) throw new CffBudget('too many points');
  };
  const closeShape = () => {
    if (c.firstX !== c.x || c.firstY !== c.y) v(VLINE, Math.trunc(c.firstX), Math.trunc(c.firstY), 0, 0, 0, 0);
  };
  const moveTo = (dx, dy) => {
    closeShape();
    c.firstX = c.x = f(c.x + dx);
    c.firstY = c.y = f(c.y + dy);
    v(VMOVE, Math.trunc(c.x), Math.trunc(c.y), 0, 0, 0, 0);
  };
  const lineTo = (dx, dy) => {
    c.x = f(c.x + dx);
    c.y = f(c.y + dy);
    v(VLINE, Math.trunc(c.x), Math.trunc(c.y), 0, 0, 0, 0);
  };
  const curveTo = (dx1, dy1, dx2, dy2, dx3, dy3) => {
    const cx1 = f(c.x + dx1), cy1 = f(c.y + dy1);
    const cx2 = f(cx1 + dx2), cy2 = f(cy1 + dy2);
    c.x = f(cx2 + dx3);
    c.y = f(cy2 + dy3);
    v(VCUBIC, Math.trunc(c.x), Math.trunc(c.y), Math.trunc(cx1), Math.trunc(cy1), Math.trunc(cx2), Math.trunc(cy2));
  };

  let inHeader = true, maskbits = 0, sp = 0, hasSubrs = false;
  const s = new Float32Array(48), stack = [];
  let subrs = info.subrs;
  let b = indexGet(info.charstrings, g);
  while (b.cursor < b.size) {
    if (++c.steps > CFF_STEPS) throw new CffBudget('too much work');
    let i = 0, clear = true;
    const b0 = get8(b);
    switch (b0) {
      case 0x13: case 0x14: // hintmask, cntrmask
        if (inHeader) maskbits += sp >> 1;
        inHeader = false;
        skip(b, (maskbits + 7) >> 3);
        break;
      case 0x01: case 0x03: case 0x12: case 0x17: // stems
        maskbits += sp >> 1;
        break;
      case 0x15: // rmoveto
        inHeader = false;
        if (sp < 2) return null;
        moveTo(s[sp - 2], s[sp - 1]);
        break;
      case 0x04: // vmoveto
        inHeader = false;
        if (sp < 1) return null;
        moveTo(0, s[sp - 1]);
        break;
      case 0x16: // hmoveto
        inHeader = false;
        if (sp < 1) return null;
        moveTo(s[sp - 1], 0);
        break;
      case 0x05: // rlineto
        if (sp < 2) return null;
        for (; i + 1 < sp; i += 2) lineTo(s[i], s[i + 1]);
        break;
      case 0x06: case 0x07: { // hlineto, vlineto: alternating
        if (sp < 1) return null;
        let vert = b0 === 0x07;
        for (; i < sp; i++, vert = !vert) {
          if (vert) lineTo(0, s[i]); else lineTo(s[i], 0);
        }
        break;
      }
      case 0x1e: case 0x1f: { // vhcurveto, hvcurveto: alternating
        if (sp < 4) return null;
        let horiz = b0 === 0x1f;
        for (; i + 3 < sp; i += 4, horiz = !horiz) {
          const last = sp - i === 5 ? s[i + 4] : 0;
          if (horiz) curveTo(s[i], 0, s[i + 1], s[i + 2], last, s[i + 3]);
          else curveTo(0, s[i], s[i + 1], s[i + 2], s[i + 3], last);
        }
        break;
      }
      case 0x08: // rrcurveto
        if (sp < 6) return null;
        for (; i + 5 < sp; i += 6) curveTo(s[i], s[i + 1], s[i + 2], s[i + 3], s[i + 4], s[i + 5]);
        break;
      case 0x18: // rcurveline
        if (sp < 8) return null;
        for (; i + 5 < sp - 2; i += 6) curveTo(s[i], s[i + 1], s[i + 2], s[i + 3], s[i + 4], s[i + 5]);
        if (i + 1 >= sp) return null;
        lineTo(s[i], s[i + 1]);
        break;
      case 0x19: // rlinecurve
        if (sp < 8) return null;
        for (; i + 1 < sp - 6; i += 2) lineTo(s[i], s[i + 1]);
        if (i + 5 >= sp) return null;
        curveTo(s[i], s[i + 1], s[i + 2], s[i + 3], s[i + 4], s[i + 5]);
        break;
      case 0x1a: case 0x1b: { // vvcurveto, hhcurveto
        if (sp < 4) return null;
        let fv = 0;
        if (sp & 1) { fv = s[i]; i++; }
        for (; i + 3 < sp; i += 4) {
          if (b0 === 0x1b) curveTo(s[i], fv, s[i + 1], s[i + 2], s[i + 3], 0);
          else curveTo(fv, s[i], s[i + 1], s[i + 2], 0, s[i + 3]);
          fv = 0;
        }
        break;
      }
      case 0x0a: // callsubr
        if (!hasSubrs) {
          if (info.fdselect.size) subrs = cidGlyphSubrs(info, g);
          hasSubrs = true;
        }
      // falls through
      case 0x1d: { // callgsubr
        if (sp < 1) return null;
        const n = Math.trunc(s[--sp]);
        if (stack.length >= 10) return null;
        stack.push(b);
        b = getSubr(b0 === 0x0a ? subrs : info.gsubrs, n);
        if (b.size === 0) return null;
        b.cursor = 0;
        clear = false;
        break;
      }
      case 0x0b: // return
        if (stack.length <= 0) return null;
        b = stack.pop();
        clear = false;
        break;
      case 0x0e: // endchar
        closeShape();
        return c;
      case 0x0c: { // two-byte escape: the flex family, always drawn as curves
        const b1 = get8(b);
        if (b1 === 0x22) { // hflex
          if (sp < 7) return null;
          curveTo(s[0], 0, s[1], s[2], s[3], 0);
          curveTo(s[4], 0, s[5], -s[2], s[6], 0);
        } else if (b1 === 0x23) { // flex
          if (sp < 13) return null;
          curveTo(s[0], s[1], s[2], s[3], s[4], s[5]);
          curveTo(s[6], s[7], s[8], s[9], s[10], s[11]);
        } else if (b1 === 0x24) { // hflex1
          if (sp < 9) return null;
          curveTo(s[0], s[1], s[2], s[3], s[4], 0);
          curveTo(s[5], 0, s[6], s[7], s[8], -f(f(s[1] + s[3]) + s[7]));
        } else if (b1 === 0x25) { // flex1
          if (sp < 11) return null;
          const dx = f(f(f(f(s[0] + s[2]) + s[4]) + s[6]) + s[8]);
          const dy = f(f(f(f(s[1] + s[3]) + s[5]) + s[7]) + s[9]);
          let dx6 = s[10], dy6 = s[10];
          if (Math.abs(dx) > Math.abs(dy)) dy6 = -dy; else dx6 = -dx;
          curveTo(s[0], s[1], s[2], s[3], s[4], s[5]);
          curveTo(s[6], s[7], s[8], s[9], dx6, dy6);
        } else return null;
        break;
      }
      default: {
        if (b0 !== 255 && b0 !== 28 && b0 < 32) return null;
        let val;
        if (b0 === 255) val = f(f(getN(b, 4) | 0) / 0x10000);
        else {
          skip(b, -1);
          val = i16(cffInt(b));
        }
        if (sp >= 48) return null;
        s[sp++] = val;
        clear = false;
        break;
      }
    }
    if (clear) sp = 0;
  }
  return null;
}

// ---------------------------------------------------------------- flattening

function tesselateCurve(pts, x0, y0, x1, y1, x2, y2, flat2, n) {
  const mx = f(f(f(x0 + f(2 * x1)) + x2) / 4);
  const my = f(f(f(y0 + f(2 * y1)) + y2) / 4);
  const dx = f(f(f(x0 + x2) / 2) - mx);
  const dy = f(f(f(y0 + y2) / 2) - my);
  if (n > 16) return;
  if (f(f(dx * dx) + f(dy * dy)) > flat2) {
    tesselateCurve(pts, x0, y0, f(f(x0 + x1) / 2), f(f(y0 + y1) / 2), mx, my, flat2, n + 1);
    tesselateCurve(pts, mx, my, f(f(x1 + x2) / 2), f(f(y1 + y2) / 2), x2, y2, flat2, n + 1);
  } else {
    spend(1);
    pts.push(x2, y2);
  }
}

function tesselateCubic(pts, x0, y0, x1, y1, x2, y2, x3, y3, flat2, n) {
  const dx0 = f(x1 - x0), dy0 = f(y1 - y0);
  const dx1 = f(x2 - x1), dy1 = f(y2 - y1);
  const dx2 = f(x3 - x2), dy2 = f(y3 - y2);
  const dx = f(x3 - x0), dy = f(y3 - y0);
  // The lengths are summed in double (STBTT_sqrt is sqrt), then stored as float.
  const longlen = f(Math.sqrt(f(f(dx0 * dx0) + f(dy0 * dy0))) + Math.sqrt(f(f(dx1 * dx1) + f(dy1 * dy1))) + Math.sqrt(f(f(dx2 * dx2) + f(dy2 * dy2))));
  const shortlen = f(Math.sqrt(f(f(dx * dx) + f(dy * dy))));
  const flatness2 = f(f(longlen * longlen) - f(shortlen * shortlen));
  if (n > 16) return;
  if (flatness2 > flat2) {
    const x01 = f(f(x0 + x1) / 2), y01 = f(f(y0 + y1) / 2);
    const x12 = f(f(x1 + x2) / 2), y12 = f(f(y1 + y2) / 2);
    const x23 = f(f(x2 + x3) / 2), y23 = f(f(y2 + y3) / 2);
    const xa = f(f(x01 + x12) / 2), ya = f(f(y01 + y12) / 2);
    const xb = f(f(x12 + x23) / 2), yb = f(f(y12 + y23) / 2);
    const mx = f(f(xa + xb) / 2), my = f(f(ya + yb) / 2);
    tesselateCubic(pts, x0, y0, x01, y01, xa, ya, mx, my, flat2, n + 1);
    tesselateCubic(pts, mx, my, xb, yb, x23, y23, x3, y3, flat2, n + 1);
  } else {
    spend(1);
    pts.push(x3, y3);
  }
}

function flattenCurves(verts, flatness) {
  const flat2 = f(flatness * flatness);
  const contours = [];
  let pts = null, x = 0, y = 0;
  for (const v of verts) {
    if (v.type === VMOVE) {
      pts = [];
      contours.push(pts);
      x = v.x; y = v.y;
      pts.push(x, y);
    } else if (v.type === VLINE) {
      x = v.x; y = v.y;
      pts.push(x, y);
    } else if (v.type === VCURVE) {
      tesselateCurve(pts, x, y, v.cx, v.cy, v.x, v.y, flat2, 0);
      x = v.x; y = v.y;
    } else if (v.type === VCUBIC) {
      tesselateCubic(pts, x, y, v.cx, v.cy, v.cx1, v.cy1, v.x, v.y, flat2, 0);
      x = v.x; y = v.y;
    }
  }
  return contours;
}

// ---------------------------------------------------------------- edges

function sortEdgesQuick(p, lo, n) {
  const less = (a, b) => p[a].y0 < p[b].y0;
  const swap = (a, b) => { const t = p[a]; p[a] = p[b]; p[b] = t; };
  while (n > 12) {
    const m = n >> 1;
    const c01 = less(lo, lo + m), c12 = less(lo + m, lo + n - 1);
    if (c01 !== c12) {
      const c = less(lo, lo + n - 1);
      const z = c === c12 ? 0 : n - 1;
      swap(lo + z, lo + m);
    }
    swap(lo, lo + m);
    let i = 1, j = n - 1;
    for (;;) {
      for (;; ++i) if (!less(lo + i, lo)) break;
      for (;; --j) if (!less(lo, lo + j)) break;
      if (i >= j) break;
      swap(lo + i, lo + j);
      ++i; --j;
    }
    if (j < n - i) { sortEdgesQuick(p, lo, j); lo += i; n -= i; }
    else { sortEdgesQuick(p, lo + i, n - i); n = j; }
  }
}

function sortEdgesIns(p, n) {
  for (let i = 1; i < n; ++i) {
    const t = p[i];
    let j = i;
    while (j > 0) {
      if (!(t.y0 < p[j - 1].y0)) break;
      p[j] = p[j - 1];
      --j;
    }
    if (i !== j) p[j] = t;
  }
}

function handleClippedEdge(sl, base, x, e, x0, y0, x1, y1) {
  if (y0 === y1) return;
  if (y0 > e.ey) return;
  if (y1 < e.sy) return;
  if (y0 < e.sy) { x0 = f(x0 + f(f(f(x1 - x0) * f(e.sy - y0)) / f(y1 - y0))); y0 = e.sy; }
  if (y1 > e.ey) { x1 = f(x1 + f(f(f(x1 - x0) * f(e.ey - y1)) / f(y1 - y0))); y1 = e.ey; }
  if (x0 <= x && x1 <= x) sl[base + x] = f(sl[base + x] + f(e.direction * f(y1 - y0)));
  else if (x0 >= x + 1 && x1 >= x + 1);
  else sl[base + x] = f(sl[base + x] + f(f(e.direction * f(y1 - y0)) * f(1 - f(f(f(x0 - x) + f(x1 - x)) / 2))));
}

const trap = (h, tw, bw) => f(f(f(tw + bw) / 2) * h);
const tri = (h, w) => f(f(h * w) / 2);

// scanline: Float32Array(len); fill: Float32Array(len + 1), used as stb's scanline2
// `active` holds stb's active list newest last: it is walked from the end.
function fillActiveEdges(sl, fill, len, active, yTop) {
  const yBottom = f(yTop + 1);
  for (let ai = active.length - 1; ai >= 0; ai--) {
    const e = active[ai];
    if (e.fdx === 0) {
      const x0 = e.fx;
      if (x0 < len) {
        if (x0 >= 0) {
          handleClippedEdge(sl, 0, Math.trunc(x0), e, x0, yTop, x0, yBottom);
          handleClippedEdge(fill, 0, Math.trunc(x0) + 1, e, x0, yTop, x0, yBottom);
        } else handleClippedEdge(fill, 0, 0, e, x0, yTop, x0, yBottom);
      }
      continue;
    }
    let x0 = e.fx, dx = e.fdx, xb = f(x0 + dx), dy = e.fdy, xTop, xBottom, sy0, sy1;
    if (e.sy > yTop) { xTop = f(x0 + f(dx * f(e.sy - yTop))); sy0 = e.sy; } else { xTop = x0; sy0 = yTop; }
    if (e.ey < yBottom) { xBottom = f(x0 + f(dx * f(e.ey - yTop))); sy1 = e.ey; } else { xBottom = xb; sy1 = yBottom; }
    if (xTop >= 0 && xBottom >= 0 && xTop < len && xBottom < len) {
      if (Math.trunc(xTop) === Math.trunc(xBottom)) {
        const x = Math.trunc(xTop);
        const height = f(f(sy1 - sy0) * e.direction);
        sl[x] = f(sl[x] + trap(height, f(f(x + 1) - xTop), f(f(x + 1) - xBottom)));
        fill[x + 1] = f(fill[x + 1] + height);
      } else {
        if (xTop > xBottom) {
          sy0 = f(yBottom - f(sy0 - yTop));
          sy1 = f(yBottom - f(sy1 - yTop));
          let t = sy0; sy0 = sy1; sy1 = t;
          t = xBottom; xBottom = xTop; xTop = t;
          dx = -dx; dy = -dy;
          t = x0; x0 = xb; xb = t;
        }
        const x1 = Math.trunc(xTop), x2 = Math.trunc(xBottom);
        let yCrossing = f(yTop + f(dy * f((x1 + 1) - x0)));
        let yFinal = f(yTop + f(dy * f(x2 - x0)));
        if (yCrossing > yBottom) yCrossing = yBottom;
        const sign = e.direction;
        let area = f(sign * f(yCrossing - sy0));
        sl[x1] = f(sl[x1] + tri(area, f((x1 + 1) - xTop)));
        if (yFinal > yBottom) {
          yFinal = yBottom;
          dy = f(f(yFinal - yCrossing) / (x2 - (x1 + 1)));
        }
        const step = f(f(sign * dy) * 1);
        spend(x2 - x1);
        for (let x = x1 + 1; x < x2; ++x) {
          sl[x] = f(sl[x] + f(area + f(step / 2)));
          area = f(area + step);
        }
        sl[x2] = f(sl[x2] + f(area + f(sign * trap(f(sy1 - yFinal), f(f(x2 + 1) - x2), f(f(x2 + 1) - xBottom)))));
        fill[x2 + 1] = f(fill[x2 + 1] + f(sign * f(sy1 - sy0)));
      }
    } else {
      spend(len);
      for (let x = 0; x < len; ++x) {
        const y0 = yTop, x1 = x, x2 = x + 1, x3 = xb, y3 = yBottom;
        const y1 = f(f(f(x - x0) / dx) + yTop);
        const y2 = f(f(f((x + 1) - x0) / dx) + yTop);
        const h = (ax, ay, bx, by) => handleClippedEdge(sl, 0, x, e, ax, ay, bx, by);
        if (x0 < x1 && x3 > x2) { h(x0, y0, x1, y1); h(x1, y1, x2, y2); h(x2, y2, x3, y3); }
        else if (x3 < x1 && x0 > x2) { h(x0, y0, x2, y2); h(x2, y2, x1, y1); h(x1, y1, x3, y3); }
        else if (x0 < x1 && x3 > x1) { h(x0, y0, x1, y1); h(x1, y1, x3, y3); }
        else if (x3 < x1 && x0 > x1) { h(x0, y0, x1, y1); h(x1, y1, x3, y3); }
        else if (x0 < x2 && x3 > x2) { h(x0, y0, x2, y2); h(x2, y2, x3, y3); }
        else if (x3 < x2 && x0 > x2) { h(x0, y0, x2, y2); h(x2, y2, x3, y3); }
        else h(x0, y0, x3, y3);
      }
    }
  }
}

function rasterizeSortedEdges(out, w, h, stride, edges, n, offX, offY) {
  const sl = new Float32Array(w), fill = new Float32Array(w + 1);
  let active = [];
  let y = offY, j = 0, ei = 0;
  edges[n] = { y0: f(f(offY + h) + 1), y1: 0, x0: 0, x1: 0, invert: 0 };
  while (j < h) {
    const yTop = f(y + 0), yBot = f(y + 1);
    checkTime();
    spend(w + active.length);
    sl.fill(0); fill.fill(0);
    active = active.filter((z) => !(z.ey <= yTop));
    while (edges[ei].y0 <= yBot) {
      const e = edges[ei];
      if (e.y0 !== e.y1) {
        const dxdy = f(f(e.x1 - e.x0) / f(e.y1 - e.y0));
        const z = {
          fdx: dxdy,
          fdy: dxdy !== 0 ? f(1 / dxdy) : 0,
          fx: f(f(e.x0 + f(dxdy * f(yTop - e.y0))) - offX),
          direction: e.invert ? 1 : -1,
          sy: e.y0,
          ey: e.y1,
        };
        if (j === 0 && offY !== 0 && z.ey < yTop) z.ey = yTop;
        active.push(z);
      }
      ++ei;
    }
    if (active.length) fillActiveEdges(sl, fill, w, active, yTop);
    let sum = 0;
    for (let i = 0; i < w; ++i) {
      sum = f(sum + fill[i]);
      let k = f(sl[i] + sum);
      k = f(f(Math.abs(k) * 255) + 0.5);
      let m = Math.trunc(k);
      if (m > 255) m = 255;
      out[j * stride + i] = m;
    }
    for (const z of active) z.fx = f(z.fx + z.fdx);
    ++y; ++j;
  }
}

function rasterize(out, w, h, stride, contours, scale, offX, offY) {
  const yScaleInv = -scale;
  const edges = [];
  for (const p of contours) {
    const cnt = p.length / 2;
    for (let k = 0, j = cnt - 1; k < cnt; j = k++) {
      spend(1);
      if (p[2 * j + 1] === p[2 * k + 1]) continue;
      let a = k, b = j, invert = 0;
      if (p[2 * j + 1] > p[2 * k + 1]) { invert = 1; a = j; b = k; }
      edges.push({
        invert,
        x0: f(f(p[2 * a] * scale) + 0), y0: f(f(f(p[2 * a + 1] * yScaleInv) + 0) * 1),
        x1: f(f(p[2 * b] * scale) + 0), y1: f(f(f(p[2 * b + 1] * yScaleInv) + 0) * 1),
      });
    }
  }
  const n = edges.length;
  sortEdgesQuick(edges, 0, n);
  sortEdgesIns(edges, n);
  rasterizeSortedEdges(out, w, h, stride, edges, n, offX, offY);
}

// stbtt_GetGlyphBitmapBox with shift 0.
export function glyphBitmapBox(info, g, scale) {
  const b = glyphBox(info, g);
  if (!b) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  return {
    x0: Math.floor(f(b.x0 * scale)), y0: Math.floor(f(-b.y1 * scale)),
    x1: Math.ceil(f(b.x1 * scale)), y1: Math.ceil(f(-b.y0 * scale)),
  };
}

// stbtt_MakeGlyphBitmap into a w x h buffer (stride w).
// Throws TooMuchWork past `work` units, and OutOfTime when the redraw is
// over its time (deadline.js).
export function makeGlyphBitmap(info, g, scale, w, h, work = GLYPH_WORK) {
  const out = new Uint8Array(w * h);
  const box = glyphBitmapBox(info, g, scale);
  const verts = glyphShape(info, g);
  if (!w || !h || !verts.length) return out;
  workLeft = work;
  try {
    spend(verts.length);
    const contours = flattenCurves(verts, f(f(0.35) / scale));
    rasterize(out, w, h, w, contours, scale, box.x0, box.y0);
  } finally {
    workLeft = Infinity;
  }
  return out;
}

// The characters the page draws in a font of the user's own, at most
// (musth's texts and a theme's, which may be any of these), and the largest
// size it draws them at (a picture's title, scene.js).
const PAGE_CHARS = [[0x20, 0x7e], [0xa0, 0x17f], [0x2010, 0x2026]];
export const MAX_TEXT_PX = 120;

// What makeGlyphBitmap would spend on glyph `g` at `scale`, estimated from
// its outline without drawing it: every edge of the outline, the scanlines
// it crosses and the pixels it runs across, curves split as the flattener
// splits them, and the pixels of the bitmap.
export function glyphWork(info, g, scale) {
  const verts = glyphShape(info, g);
  if (!verts.length) return 0;
  const b = glyphBitmapBox(info, g, scale);
  const flat = 0.35 / scale;
  const w = b.x1 - b.x0 + 1;
  let work = verts.length + (w + 1) * (b.y1 - b.y0 + 1);
  // An edge that reaches outside the glyph's declared box takes the
  // rasteriser's full-width path on every scanline it crosses.
  const outside = (...xs) => xs.some((px) => px * scale - b.x0 < 0 || px * scale - b.x0 >= w);
  const wide = (rows) => (rows + 1) * w;
  let x = 0, y = 0;
  for (const v of verts) {
    if (v.type === VCURVE) {
      const mx = (x + 2 * v.cx + v.x) / 4, my = (y + 2 * v.cy + v.y) / 4;
      const dev = Math.hypot((x + v.x) / 2 - mx, (y + v.y) / 2 - my);
      const segs = Math.max(1, Math.min(1 << 17, 2 * Math.ceil(Math.sqrt(dev / flat))));
      const rows = (Math.abs(v.cy - y) + Math.abs(v.y - v.cy)) * scale;
      work += 2 * segs + rows + (Math.abs(v.cx - x) + Math.abs(v.x - v.cx)) * scale;
      if (outside(x, v.cx, v.x)) work += wide(rows + segs);
    } else if (v.type === VCUBIC) {
      // stb splits a cubic until its control polygon is about as long as
      // its chord.
      const poly = Math.hypot(v.cx - x, v.cy - y) + Math.hypot(v.cx1 - v.cx, v.cy1 - v.cy) + Math.hypot(v.x - v.cx1, v.y - v.cy1);
      const chord = Math.hypot(v.x - x, v.y - y);
      const segs = Math.max(1, Math.min(1 << 17, 2 * Math.ceil(Math.sqrt(Math.sqrt(Math.max(0, poly * poly - chord * chord)) / flat))));
      const rows = (Math.abs(v.cy - y) + Math.abs(v.cy1 - v.cy) + Math.abs(v.y - v.cy1)) * scale;
      work += 2 * segs + rows + (Math.abs(v.cx - x) + Math.abs(v.cx1 - v.cx) + Math.abs(v.x - v.cx1)) * scale;
      if (outside(x, v.cx, v.cx1, v.x)) work += wide(rows + segs);
    } else if (v.type === VLINE) {
      const rows = Math.abs(v.y - y) * scale;
      work += 2 + rows + Math.abs(v.x - x) * scale;
      if (outside(x, v.x)) work += wide(rows);
    }
    x = v.x; y = v.y;
  }
  return Math.ceil(work);
}

// The estimated work of drawing the page's characters in this font at
// MAX_TEXT_PX: { glyph: the most one glyph costs, total: every character
// (each is drawn on its own, even where several share a glyph) }, stopping
// once past a limit. The font check (ttf.js) refuses a font past GLYPH_WORK
// for one glyph or FONT_WORK in all; the bundled fonts cost 1.2 to 2.4
// million in all. Per glyph the estimate is 0.97 to 2.4 times what the
// rasteriser counts for the bundled and test fonts, and about 1.01 times
// for outlines that run outside their declared box (the full-width path).
export const FONT_WORK = 10000000;
export function fontDrawWork(bytes) {
  const info = initFont(bytes);
  const scale = scaleForMappingEmToPixels(info, MAX_TEXT_PX);
  const seen = new Map();
  let glyph = 0, total = 0;
  for (const [a, z] of PAGE_CHARS) {
    for (let cp = a; cp <= z; cp++) {
      const g = findGlyphIndex(info, cp);
      if (!g) continue;
      let w = seen.get(g);
      if (w === undefined) seen.set(g, (w = glyphWork(info, g, scale)));
      glyph = Math.max(glyph, w);
      total += w;
      if (glyph > GLYPH_WORK || total > FONT_WORK) return { glyph, total };
    }
  }
  return { glyph, total };
}

// ---------------------------------------------------------------- tiny_ttf

// The glyph bitmap cache the 2606.0 frontend gives tiny_ttf for a font of
// `size` px (common/ui/font.c): 128 KB up to 28 px, 256 KB up to 48 px,
// 512 KB above.
export const glyphCacheBytes = (size) => (size > 48 ? 512 : size > 28 ? 256 : 128) * 1024;
const KEPT_BYTES = 4 << 20;

// LVGL tiny_ttf as patched in the 2606.0 frontend, for a font stb_truetype
// reads (shaping only applies to fonts whose default features substitute
// glyphs; none of the bundled fonts do, see the report).
export function tinyTtf(bytes, size) {
  const info = initFont(bytes);
  const vm = vMetrics(info);
  const scale = scaleForMappingEmToPixels(info, size);
  const lineHeight = Math.trunc(f(scale * (vm.ascent - vm.descent + vm.lineGap)));
  let baseLine = Math.trunc(f(scale * (vm.lineGap - vm.descent)));
  if (baseLine < 0) baseLine = 0;
  if (baseLine > lineHeight) baseLine = lineHeight;
  const bitmaps = new Map();
  let kept = 0;
  const font = {
    info, scale, size, lineHeight, baseLine,
    cacheBytes: glyphCacheBytes(size),
    // Set when a glyph is too large for the console to draw, and the time
    // spent rasterising, for the page's notes and its time limit.
    skipped: false,
    spentMs: 0,
    // Set when a glyph took more than GLYPH_WORK (left out), and when the
    // redraw ran out of time while drawing one of this font's glyphs.
    heavy: false,
    outOfTime: false,
    glyph(cp, next = 0) {
      if (cp < 0x20 || cp === 0xf8ff || cp === 0x200c) return { adv: 0, w: 0, h: 0, ox: 0, oy: 0 };
      const g1 = findGlyphIndex(info, cp);
      if (!g1) return null;
      const g2 = next ? findGlyphIndex(info, next) : 0;
      const b = glyphBitmapBox(info, g1, scale);
      const { advance } = hMetrics(info, g1);
      const k = g2 > 0 ? glyphKernAdvance(info, g1, g2) : 0;
      return {
        adv: Math.floor(f(f(f(f(advance) + f(k)) * scale) + 0.5)) & 0xffff,
        w: b.x1 - b.x0 + 1, h: b.y1 - b.y0 + 1, ox: b.x0, oy: -b.y1, g: g1,
      };
    },
    // The glyph's 8-bit coverage, or null where the console draws nothing:
    // a bitmap larger than tiny_ttf's glyph cache is refused (lv_lru_set),
    // which also bounds what one glyph may cost here. Kept bitmaps are
    // bounded too, the oldest dropped first.
    bitmap(cp) {
      let bm = bitmaps.get(cp);
      if (bm !== undefined) return bm;
      const g1 = findGlyphIndex(info, cp);
      const b = glyphBitmapBox(info, g1, scale);
      const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1;
      if (w * h > font.cacheBytes) {
        font.skipped = true;
        bm = null;
      } else {
        const t0 = now();
        try {
          bm = makeGlyphBitmap(info, g1, scale, w, h);
        } catch (e) {
          if (e instanceof TooMuchWork) {
            font.heavy = true;
            bm = null;
          } else if (e instanceof OutOfTime) {
            // Left out of this frame only; the page decides what next.
            font.spentMs += now() - t0;
            font.outOfTime = true;
            return null;
          } else throw e;
        } finally {
          if (bm !== undefined) font.spentMs += now() - t0;
        }
      }
      bitmaps.set(cp, bm);
      kept += bm ? bm.length : 0;
      for (const [k, v] of bitmaps) {
        if (kept <= KEPT_BYTES) break;
        bitmaps.delete(k);
        kept -= v ? v.length : 0;
      }
      return bm;
    },
  };
  return font;
}
