// Small TrueType helpers for the export: change the em size, and give a
// modified copy its own family name. The SIL Open Font License does not let
// a modified font keep a Reserved Font Name, so the scaled "panel" copy is
// renamed (name IDs 1, 3, 4, 6 and, where present, 16, 17, 18, 21, 22).
import { cffWithinBudget } from './exact/stbtt.js';

import { fontDrawWork, GLYPH_WORK, FONT_WORK } from './exact/stbtt.js';

const RENAMED = new Set([1, 3, 4, 6, 16, 17, 18, 21, 22]);

function tables(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = v.getUint16(4);
  const out = [];
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    const tag = String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
    out.push({ tag, offset: v.getUint32(o + 8), length: v.getUint32(o + 12) });
  }
  return { flavor: v.getUint32(0), list: out };
}

function checksum(data) {
  const padded = new Uint8Array((data.length + 3) & ~3);
  padded.set(data);
  const v = new DataView(padded.buffer);
  let sum = 0;
  for (let i = 0; i < padded.length; i += 4) sum = (sum + v.getUint32(i)) >>> 0;
  return sum;
}

// Write a font from {tag: bytes}, with a fresh directory, table checksums
// and head.checkSumAdjustment.
const MAX_BUILT_BYTES = 3 * 1024 * 1024;
function build(flavor, data) {
  const tags = Object.keys(data).sort();
  const n = tags.length;
  let p2 = 1;
  let log = 0;
  while (p2 * 2 <= n) {
    p2 *= 2;
    log++;
  }
  let size = 12 + 16 * n;
  const placed = tags.map((tag) => {
    const at = size;
    size += (data[tag].length + 3) & ~3;
    return { tag, at };
  });
  // A copy is never much larger than the font it comes from (fontInfo
  // refuses overlapping and duplicate tables, which could multiply it).
  if (size > MAX_BUILT_BYTES) throw new Error('the modified font would be too large');
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  v.setUint32(0, flavor);
  v.setUint16(4, n);
  v.setUint16(6, p2 * 16);
  v.setUint16(8, log);
  v.setUint16(10, n * 16 - p2 * 16);
  placed.forEach(({ tag, at }, i) => {
    const d = data[tag];
    if (tag === 'head') new DataView(d.buffer, d.byteOffset, d.byteLength).setUint32(8, 0);
    out.set(d, at);
    const o = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[o + k] = tag.charCodeAt(k);
    v.setUint32(o + 4, checksum(d));
    v.setUint32(o + 8, at);
    v.setUint32(o + 12, d.length);
  });
  const head = placed.find((x) => x.tag === 'head');
  if (head) v.setUint32(head.at + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}

function split(bytes) {
  const { flavor, list } = tables(bytes);
  const data = {};
  for (const t of list) data[t.tag] = bytes.slice(t.offset, t.offset + t.length);
  return { flavor, data };
}

// The name records as { platformID, encodingID, languageID, nameID, text }.
export function readNames(bytes) {
  const { data } = split(bytes);
  const d = data.name;
  if (!d) return [];
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const count = v.getUint16(2);
  const strings = v.getUint16(4);
  const out = [];
  for (let i = 0; i < count; i++) {
    const o = 6 + i * 12;
    const rec = { platformID: v.getUint16(o), encodingID: v.getUint16(o + 2), languageID: v.getUint16(o + 4), nameID: v.getUint16(o + 6) };
    const len = v.getUint16(o + 8);
    const at = strings + v.getUint16(o + 10);
    const raw = d.subarray(at, at + len);
    rec.text = rec.platformID === 1 ? String.fromCharCode(...raw) : utf16(raw);
    out.push(rec);
  }
  return out;
}

function utf16(raw) {
  let s = '';
  for (let i = 0; i + 1 < raw.length; i += 2) s += String.fromCharCode((raw[i] << 8) | raw[i + 1]);
  return s;
}

function encode(rec, text) {
  if (rec.platformID === 1) return Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    out[i * 2] = text.charCodeAt(i) >> 8;
    out[i * 2 + 1] = text.charCodeAt(i) & 0xff;
  }
  return out;
}

// A copy of the font whose family is called `family` (plain ASCII).
export function renameFont(bytes, family) {
  const { flavor, data } = split(bytes);
  const names = readNames(bytes);
  const sub = (names.find((r) => r.nameID === 2 && r.platformID === 3) || names.find((r) => r.nameID === 2) || { text: 'Regular' }).text;
  const ps = family.replace(/[^A-Za-z0-9]+/g, '-');
  const text = { 1: family, 3: `${ps}-${sub}`, 4: `${family} ${sub}`, 6: `${ps}-${sub.replace(/[^A-Za-z0-9]+/g, '')}`, 16: family, 17: sub, 18: `${family} ${sub}`, 21: family, 22: sub };
  const recs = names.map((r) => (RENAMED.has(r.nameID) ? { ...r, text: text[r.nameID] } : r));
  const blobs = recs.map((r) => encode(r, r.text));
  const headerLen = 6 + recs.length * 12;
  const total = headerLen + blobs.reduce((n, b) => n + b.length, 0);
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  v.setUint16(0, 0);
  v.setUint16(2, recs.length);
  v.setUint16(4, headerLen);
  let at = 0;
  recs.forEach((r, i) => {
    const o = 6 + i * 12;
    v.setUint16(o, r.platformID);
    v.setUint16(o + 2, r.encodingID);
    v.setUint16(o + 4, r.languageID);
    v.setUint16(o + 6, r.nameID);
    v.setUint16(o + 8, blobs[i].length);
    v.setUint16(o + 10, at);
    out.set(blobs[i], headerLen + at);
    at += blobs[i].length;
  });
  data.name = out;
  return build(flavor, data);
}

// A copy with the em square scaled by `factor` (head.unitsPerEm).
export function scaleEm(bytes, factor) {
  const { flavor, data } = split(bytes);
  const head = data.head;
  if (!head) throw new Error('font has no head table');
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  v.setUint16(18, Math.max(16, Math.min(16384, Math.round(v.getUint16(18) * factor))));
  return build(flavor, data);
}

// True when every table checksum and the whole-font adjustment are right.
export function checksumsValid(bytes) {
  const { list } = tables(bytes);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    let d = bytes.slice(t.offset, t.offset + t.length);
    if (t.tag === 'head') {
      d = d.slice();
      new DataView(d.buffer).setUint32(8, 0);
    }
    if (checksum(d) !== v.getUint32(12 + i * 16 + 4)) return false;
  }
  return checksum(bytes) === 0xb1b0afba;
}

// An uploaded font: { kind, family, glyphs, unitsPerEm } after a strict
// check of everything the console's renderer reads, or an Error with the
// reason. The console draws theme fonts with LVGL tiny_ttf on stb_truetype,
// which says of itself "no security guarantee, do not use on untrusted font
// files": it trusts offsets and counts. A font cannot be re-encoded here, so
// it reaches the console as it is; this check refuses anything stb_truetype
// would read outside the file or outside the table it belongs to (the
// tables it uses: head, hhea, maxp, hmtx, loca and glyf or CFF, cmap, kern,
// GPOS), duplicate or overlapping tables, wrong table checksums, and metrics
// that make no sense.
export const MAX_FONT_BYTES = 2 * 1024 * 1024;
export const MAX_FONT_GLYPHS = 12000;
const MAX_GLYPH_POINTS = 20000;
const MAX_COMPOSITE_DEPTH = 8;
const MAX_COMPONENTS = 64;
const MAX_LINE_PER_EM = 4;
const MIN_LINE_PER_EM = 0.5;
const NEEDED = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name'];

// Bounds-checked big-endian reads inside one table; offsets are table-relative.
function reader(b, v, t, name) {
  const bad = () => {
    throw new Error(`its ${name} table is broken`);
  };
  const at = (o, n) => {
    if (!Number.isInteger(o) || o < 0 || o + n > t.length) bad();
    return t.offset + o;
  };
  return {
    len: t.length,
    bad,
    u8: (o) => b[at(o, 1)],
    u16: (o) => v.getUint16(at(o, 2)),
    s16: (o) => v.getInt16(at(o, 2)),
    u32: (o) => v.getUint32(at(o, 4)),
    need: (o) => at(o, 0),
  };
}

function tableChecksum(b, t, isHead = false) {
  let sum = 0;
  for (let i = 0; i < t.length; i += 4) {
    let word = 0;
    for (let k = 0; k < 4; k++) {
      const pos = i + k;
      const byte = pos < t.length && !(isHead && pos >= 8 && pos < 12) ? b[t.offset + pos] : 0;
      word = (word << 8) | byte;
    }
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum;
}

// TrueType outlines: loca inside glyf, every glyph's contours, flags and
// coordinates inside the glyph, composites without cycles and within limits.
function checkGlyf(b, v, t, numGlyphs, longLoca) {
  const loca = reader(b, v, t.loca, 'loca');
  const glyf = reader(b, v, t.glyf, 'glyf');
  const step = longLoca ? 4 : 2;
  if (loca.len < (numGlyphs + 1) * step) loca.bad();
  const off = (g) => (longLoca ? loca.u32(g * 4) : loca.u16(g * 2) * 2);
  const range = [];
  for (let g = 0; g < numGlyphs; g++) {
    const a = off(g);
    const z = off(g + 1);
    if (z < a || z > glyf.len) throw new Error('its loca table points outside the glyph data');
    range.push([a, z]);
  }
  const components = new Array(numGlyphs);
  const points = new Array(numGlyphs).fill(0);
  for (let g = 0; g < numGlyphs; g++) {
    const [a, z] = range[g];
    if (a === z) continue;
    const broken = () => {
      throw new Error(`glyph ${g} of its glyf table is broken`);
    };
    if (z - a < 10) broken();
    const nc = glyf.s16(a);
    if (nc > 0) {
      if (10 + 2 * nc + 2 > z - a) broken();
      let prev = -1;
      const ends = [];
      for (let c = 0; c < nc; c++) {
        const e = glyf.u16(a + 10 + 2 * c);
        if (e <= prev) broken();
        ends.push(e);
        prev = e;
      }
      const n = prev + 1;
      if (n > MAX_GLYPH_POINTS) broken();
      let p = a + 10 + 2 * nc;
      p += 2 + glyf.u16(p);
      if (p > z) broken();
      const flags = new Uint8Array(n);
      for (let i = 0; i < n;) {
        if (p >= z) broken();
        const f = glyf.u8(p++);
        let repeat = 0;
        if (f & 8) {
          if (p >= z) broken();
          repeat = glyf.u8(p++);
        }
        for (let r = 0; r <= repeat && i < n; r++) flags[i++] = f;
      }
      let coords = 0;
      for (const f of flags) coords += (f & 2 ? 1 : f & 16 ? 0 : 2) + (f & 4 ? 1 : f & 32 ? 0 : 2);
      if (p + coords > z) broken();
      // A contour of one off-curve point makes stb_truetype read the point
      // after it, past the glyph's own points.
      let first = 0;
      for (const e of ends) {
        if (e === first && !(flags[first] & 1)) broken();
        first = e + 1;
      }
      points[g] = n;
    } else if (nc < 0) {
      const list = [];
      let p = a + 10;
      for (let more = true; more;) {
        if (p + 4 > z || list.length >= MAX_COMPONENTS) broken();
        const f = glyf.u16(p);
        const child = glyf.u16(p + 2);
        // Matched points (no x/y offsets) are not drawn by stb_truetype: it
        // stops on an assertion.
        if (!(f & 2)) throw new Error(`glyph ${g} of its glyf table places a part by matched points, which the console cannot draw`);
        if (child >= numGlyphs) broken();
        p += 4 + (f & 1 ? 4 : 2) + (f & 8 ? 2 : f & 0x40 ? 4 : f & 0x80 ? 8 : 0);
        if (p > z) broken();
        list.push(child);
        more = Boolean(f & 0x20);
      }
      components[g] = list;
    }
  }
  // Composites: no cycles, a bounded depth and a bounded number of points
  // once every part is put in (stb_truetype recurses into each part).
  const total = new Array(numGlyphs);
  const visiting = new Set();
  const expand = (g, depth) => {
    if (total[g] !== undefined) return total[g];
    if (!components[g]) return (total[g] = points[g]);
    if (depth > MAX_COMPOSITE_DEPTH || visiting.has(g)) throw new Error(`glyph ${g} of its glyf table is made of itself or nests too deep`);
    visiting.add(g);
    let sum = 0;
    for (const c of components[g]) {
      sum += expand(c, depth + 1);
      if (sum > MAX_GLYPH_POINTS) throw new Error(`glyph ${g} of its glyf table has too many points`);
    }
    visiting.delete(g);
    return (total[g] = sum);
  };
  for (let g = 0; g < numGlyphs; g++) expand(g, 0);
}

// CFF outlines: every INDEX and DICT stb_truetype reads inside the table.
function checkCff(b, v, t, numGlyphs) {
  const r = reader(b, v, t, 'CFF');
  if (r.u8(0) !== 1) r.bad();
  const hdr = r.u8(2);
  if (hdr < 4) r.bad();
  const index = (o) => {
    const count = r.u16(o);
    if (count === 0) return { count, end: o + 2, items: [] };
    const size = r.u8(o + 2);
    if (size < 1 || size > 4) r.bad();
    const rd = (k) => {
      let x = 0;
      for (let i = 0; i < size; i++) x = x * 256 + r.u8(o + 3 + k * size + i);
      return x;
    };
    const base = o + 3 + (count + 1) * size - 1;
    const items = [];
    let prev = rd(0);
    if (prev !== 1) r.bad();
    for (let k = 1; k <= count; k++) {
      const x = rd(k);
      if (x < prev) r.bad();
      items.push([base + prev, base + x]);
      prev = x;
    }
    r.need(base + prev);
    return { count, end: base + prev, items };
  };
  const dict = ([a, z]) => {
    const out = {};
    const ops = [];
    for (let p = a; p < z;) {
      const b0 = r.u8(p);
      if (b0 <= 21) {
        let op = b0;
        p++;
        if (b0 === 12) {
          if (p >= z) r.bad();
          op = 0x100 | r.u8(p++);
        }
        out[op] = ops.splice(0);
      } else if (b0 === 28) {
        if (p + 3 > z) r.bad();
        ops.push(r.s16(p + 1));
        p += 3;
      } else if (b0 === 29) {
        if (p + 5 > z) r.bad();
        ops.push(r.u32(p + 1) | 0);
        p += 5;
      } else if (b0 === 30) {
        p++;
        for (;;) {
          if (p >= z) r.bad();
          const x = r.u8(p++);
          if ((x & 15) === 15 || x >> 4 === 15) break;
        }
        ops.push(0);
      } else if (b0 >= 32 && b0 <= 246) {
        ops.push(b0 - 139);
        p++;
      } else if (b0 >= 247 && b0 <= 254) {
        if (p + 2 > z) r.bad();
        const b1 = r.u8(p + 1);
        ops.push(b0 <= 250 ? (b0 - 247) * 256 + b1 + 108 : -(b0 - 251) * 256 - b1 - 108);
        p += 2;
      } else r.bad();
      if (ops.length > 48) r.bad();
    }
    return out;
  };
  const names = index(hdr);
  const top = index(names.end);
  if (!top.count) r.bad();
  const strings = index(top.end);
  index(strings.end); // global subroutines
  const td = dict(top.items[0]);
  if (td[0x100 | 36] || td[0x100 | 37]) throw new Error('it is a CID-keyed CFF font, which is not supported');
  if (td[0x100 | 6] && td[0x100 | 6][0] !== 2) throw new Error('its CFF outlines are not Type 2');
  const cs = td[17] && td[17][0];
  if (!cs || cs < 0) r.bad();
  if (index(cs).count !== numGlyphs) throw new Error('its CFF outlines do not match its glyph count');
  const priv = td[18];
  if (priv && priv[0] && priv[1]) {
    const [size, at] = priv;
    if (size < 0 || at < 0) r.bad();
    r.need(at + size);
    const pd = dict([at, at + size]);
    if (pd[19] && pd[19][0]) index(at + pd[19][0]);
  }
}

// The character map stb_truetype picks (the last Unicode one), with every
// glyph id it can return inside the font.
function checkCmap(b, v, t, numGlyphs) {
  const r = reader(b, v, t, 'cmap');
  const count = r.u16(2);
  r.need(4 + 8 * count);
  let pick = -1;
  for (let i = 0; i < count; i++) {
    const platform = r.u16(4 + 8 * i);
    const enc = r.u16(6 + 8 * i);
    const o = r.u32(8 + 8 * i);
    if (o >= r.len) r.bad();
    if ((platform === 3 && (enc === 1 || enc === 10)) || platform === 0) pick = o;
  }
  if (pick < 0) throw new Error('it has no Unicode character map');
  const o = pick;
  const fmt = r.u16(o);
  const glyph = (g) => {
    if (g >= numGlyphs) throw new Error('its character map points at glyphs the font does not have');
  };
  if (fmt === 0) {
    const length = r.u16(o + 2);
    if (length < 6) r.bad();
    r.need(o + length);
    for (let k = 6; k < length; k++) glyph(r.u8(o + k));
  } else if (fmt === 4) {
    const segX2 = r.u16(o + 6);
    if (segX2 < 2 || segX2 & 1) r.bad();
    const seg = segX2 / 2;
    let sr = 1;
    while (sr * 2 <= seg) sr *= 2;
    // stb_truetype's binary search trusts these three fields.
    if (r.u16(o + 8) !== sr * 2 || r.u16(o + 10) !== Math.log2(sr) || r.u16(o + 12) !== segX2 - sr * 2) r.bad();
    r.need(o + 16 + 4 * segX2);
    let indexed = 0;
    for (let i = 0; i < seg; i++) {
      const end = r.u16(o + 14 + 2 * i);
      const start = r.u16(o + 16 + segX2 + 2 * i);
      const delta = r.u16(o + 16 + 2 * segX2 + 2 * i);
      const rangePos = o + 16 + 3 * segX2 + 2 * i;
      const ro = r.u16(rangePos);
      if (end < start) continue;
      if (ro === 0) {
        const lo = (start + delta) & 0xffff;
        if (lo + (end - start) > 0xffff) throw new Error('its character map points at glyphs the font does not have');
        glyph(lo + (end - start));
      } else {
        indexed += end - start + 1;
        if (indexed > 0x20000) r.bad();
        for (let cp = start; cp <= end; cp++) glyph(r.u16(rangePos + ro + 2 * (cp - start)));
      }
    }
  } else if (fmt === 6) {
    const n = r.u16(o + 8);
    for (let k = 0; k < n; k++) glyph(r.u16(o + 10 + 2 * k));
  } else if (fmt === 12 || fmt === 13) {
    const groups = r.u32(o + 12);
    r.need(o + 16 + 12 * groups);
    for (let k = 0; k < groups; k++) {
      const a = r.u32(o + 16 + 12 * k);
      const z = r.u32(o + 20 + 12 * k);
      const g = r.u32(o + 24 + 12 * k);
      if (z < a) r.bad();
      glyph(fmt === 12 ? g + (z - a) : g);
    }
  } else throw new Error(`its character map is in format ${fmt}, which the console does not read`);
}

// kern: stb_truetype reads only the first subtable, when it is horizontal.
function checkKern(b, v, t) {
  const r = reader(b, v, t, 'kern');
  if (r.u16(2) < 1) return;
  if (r.u16(8) !== 1) return;
  r.need(18 + 6 * r.u16(10));
}

// GPOS: the pair adjustment lookups stb_truetype follows, with every offset
// and count it reads inside the table.
function checkGpos(b, v, t) {
  const r = reader(b, v, t, 'GPOS');
  if (r.u16(0) !== 1 || r.u16(2) !== 0) return;
  const list = r.u16(8);
  const lookups = r.u16(list);
  r.need(list + 2 + 2 * lookups);
  const coverageMax = (c) => {
    const fmt = r.u16(c);
    if (fmt === 1) {
      const n = r.u16(c + 2);
      r.need(c + 4 + 2 * n);
      return n - 1;
    }
    if (fmt === 2) {
      const n = r.u16(c + 2);
      r.need(c + 4 + 6 * n);
      let max = -1;
      for (let k = 0; k < n; k++) {
        const a = r.u16(c + 4 + 6 * k);
        const z = r.u16(c + 6 + 6 * k);
        if (z >= a) max = Math.max(max, r.u16(c + 8 + 6 * k) + z - a);
      }
      return max;
    }
    return -1;
  };
  const classDef = (c) => {
    const fmt = r.u16(c);
    if (fmt === 1) r.need(c + 6 + 2 * r.u16(c + 4));
    else if (fmt === 2) r.need(c + 4 + 6 * r.u16(c + 2));
  };
  for (let i = 0; i < lookups; i++) {
    const lk = list + r.u16(list + 2 + 2 * i);
    const type = r.u16(lk);
    const subs = r.u16(lk + 4);
    r.need(lk + 6 + 2 * subs);
    if (type !== 2) continue;
    for (let j = 0; j < subs; j++) {
      const st = lk + r.u16(lk + 6 + 2 * j);
      const fmt = r.u16(st);
      const max = coverageMax(st + r.u16(st + 2));
      if (max < 0) continue;
      if (r.u16(st + 4) !== 4 || r.u16(st + 6) !== 0) continue;
      if (fmt === 1) {
        const sets = r.u16(st + 8);
        for (let k = 0; k <= max; k++) {
          const ps = st + r.u16(st + 10 + 2 * k);
          const n = r.u16(ps);
          if (k < sets) r.need(ps + 2 + 4 * n);
        }
      } else if (fmt === 2) {
        classDef(st + r.u16(st + 8));
        classDef(st + r.u16(st + 10));
        r.need(st + 16 + 2 * r.u16(st + 12) * r.u16(st + 14));
      }
    }
  }
}

// What drawing its letters would cost, estimated from their outlines
// (stbtt.js fontDrawWork): every character the page may draw, at the
// largest size it draws text. A font past the limits is refused: on the
// console it would take seconds per letter, and the page would stall
// drawing it too. Ordinary fonts come in at about a tenth of FONT_WORK and
// a sixtieth of GLYPH_WORK.
function checkDrawWork(b) {
  let work;
  try {
    work = fontDrawWork(b);
  } catch {
    return; // what the port cannot read, the checks above have judged
  }
  if (work.glyph > GLYPH_WORK || work.total > FONT_WORK) throw new Error('its letters take far more work to draw than a font needs (the console would take seconds per letter)');
}

export function fontInfo(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length > MAX_FONT_BYTES) throw new Error(`it is ${(b.length / 1048576).toFixed(1)} MB; fonts are limited to ${MAX_FONT_BYTES / 1048576} MB`);
  if (b.length < 12) throw new Error('it is not a font file');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const sig = String.fromCharCode(b[0], b[1], b[2], b[3]);
  if (sig === 'wOFF' || sig === 'wOF2') throw new Error('it is a web font (WOFF); use the TTF or OTF file');
  if (sig === 'ttcf') throw new Error('it is a font collection (TTC); use a single TTF or OTF');
  const flavor = v.getUint32(0);
  if (flavor !== 0x00010000 && sig !== 'true' && sig !== 'OTTO') throw new Error('it is not a TrueType or OpenType font');
  const n = v.getUint16(4);
  const dirEnd = 12 + n * 16;
  if (n < 4 || n > 64 || dirEnd > b.length) throw new Error('its table directory is broken');
  const t = {};
  const list = [];
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    const tag = String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
    const name = tag.trim();
    const offset = v.getUint32(o + 8);
    const length = v.getUint32(o + 12);
    if (t[tag]) throw new Error(`it lists its ${name} table twice`);
    if (offset < dirEnd || offset + length > b.length) throw new Error(`its ${name} table runs outside the file`);
    t[tag] = { offset, length, sum: v.getUint32(o + 4) };
    list.push({ tag: name, offset, length });
  }
  list.sort((x, y) => x.offset - y.offset);
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1];
    if (a.length && a.offset + a.length > list[i].offset) throw new Error(`its ${a.tag} and ${list[i].tag} tables overlap`);
  }
  // Table checksums, except head's: shipping fonts often carry a head
  // checksum that fits no reading of the spec, and no renderer reads it. A
  // checksum is a sanity check, not a safety one.
  for (const [tag, tb] of Object.entries(t)) {
    if (tag !== 'head' && tableChecksum(b, tb, false) !== tb.sum) throw new Error(`the checksum of its ${tag.trim()} table is wrong`);
  }
  for (const tag of NEEDED) if (!t[tag]) throw new Error(`it has no ${tag} table`);
  const truetype = Boolean(t.glyf);
  if (truetype ? !t.loca : !t['CFF ']) throw new Error(truetype ? 'it has no loca table' : 'it has no glyf or CFF outlines');
  const head = reader(b, v, t.head, 'head');
  if (head.len < 54 || head.u32(12) !== 0x5f0f3cf5) head.bad();
  const unitsPerEm = head.u16(18);
  if (unitsPerEm < 16 || unitsPerEm > 16384) throw new Error('its em size is out of range');
  const locaFormat = head.s16(50);
  if (truetype && locaFormat !== 0 && locaFormat !== 1) head.bad();
  const maxp = reader(b, v, t.maxp, 'maxp');
  const glyphs = maxp.u16(4);
  if (glyphs < 2) throw new Error('it has no glyphs');
  if (glyphs > MAX_FONT_GLYPHS) throw new Error(`it has ${glyphs} glyphs; fonts are limited to ${MAX_FONT_GLYPHS}`);
  const hhea = reader(b, v, t.hhea, 'hhea');
  if (hhea.len < 36) hhea.bad();
  const ascent = hhea.s16(4);
  const descent = hhea.s16(6);
  const gap = hhea.s16(8);
  const perEm = (ascent - descent + Math.max(0, gap)) / unitsPerEm;
  if (ascent <= descent || perEm < MIN_LINE_PER_EM || perEm > MAX_LINE_PER_EM) throw new Error('its line height (hhea) is out of range');
  const metrics = hhea.u16(34);
  if (metrics < 1 || metrics > glyphs) throw new Error('its hhea table counts more metrics than glyphs');
  reader(b, v, t.hmtx, 'hmtx').need(4 * metrics + 2 * (glyphs - metrics));
  if (truetype) checkGlyf(b, v, t, glyphs, locaFormat === 1);
  else {
    checkCff(b, v, t['CFF '], glyphs);
    // Every charstring is run once, within the work the drawing allows
    // (exact/stbtt.js): subroutines that call each other many times over can
    // make a small table take minutes and gigabytes to draw.
    if (!cffWithinBudget(b)) throw new Error('its CFF outlines take far more work to draw than a font needs');
  }
  checkCmap(b, v, t.cmap, glyphs);
  if (t.kern) checkKern(b, v, t.kern);
  if (t.GPOS) checkGpos(b, v, t.GPOS);
  if (truetype) checkDrawWork(b);
  let family = '';
  try {
    const names = readNames(b);
    const pick = (id) => (names.find((r) => r.nameID === id && r.platformID === 3) || names.find((r) => r.nameID === id) || {}).text;
    family = (pick(16) || pick(1) || '').replace(/[\u0000-\u001f\u007f]+/g, '').trim().slice(0, 48);
  } catch {
    throw new Error('its name table is broken');
  }
  return { kind: truetype ? 'TrueType' : 'OpenType (CFF)', family: family || 'Your font', glyphs, unitsPerEm };
}
