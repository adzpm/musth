// Small TrueType helpers for the export: change the em size, and give a
// modified copy its own family name. The SIL Open Font License does not let
// a modified font keep a Reserved Font Name, so the scaled "panel" copy is
// renamed (name IDs 1, 3, 4, 6 and, where present, 16, 17, 18, 21, 22).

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

// An uploaded font: { kind: 'TrueType' | 'OpenType (CFF)', family, glyphs,
// unitsPerEm } after checking what the console's renderer needs (LVGL
// tiny_ttf on stb_truetype: one sfnt with cmap, head, hhea, hmtx, maxp and
// glyf/loca or CFF outlines), or an Error with the reason.
export const MAX_FONT_BYTES = 2 * 1024 * 1024;
export const MAX_FONT_GLYPHS = 12000;
const NEEDED = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name'];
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
  if (n < 4 || n > 64 || 12 + n * 16 > b.length) throw new Error('its table directory is broken');
  const t = {};
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    const tag = String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
    const offset = v.getUint32(o + 8);
    const length = v.getUint32(o + 12);
    if (offset + length > b.length) throw new Error(`its ${tag.trim()} table runs past the end of the file`);
    t[tag] = { offset, length };
  }
  for (const tag of NEEDED) if (!t[tag]) throw new Error(`it has no ${tag} table`);
  const cff = sig === 'OTTO';
  if (cff ? !t['CFF '] : !(t.glyf && t.loca)) throw new Error(cff ? 'it has no CFF outlines' : 'it has no glyf/loca outlines');
  if (t.head.length < 54 || v.getUint32(t.head.offset + 12) !== 0x5f0f3cf5) throw new Error('its head table is broken');
  const unitsPerEm = v.getUint16(t.head.offset + 18);
  if (unitsPerEm < 16 || unitsPerEm > 16384) throw new Error('its em size is out of range');
  if (t.maxp.length < 6) throw new Error('its maxp table is broken');
  const glyphs = v.getUint16(t.maxp.offset + 4);
  if (glyphs < 2) throw new Error('it has no glyphs');
  if (glyphs > MAX_FONT_GLYPHS) throw new Error(`it has ${glyphs} glyphs; fonts are limited to ${MAX_FONT_GLYPHS}`);
  let family = '';
  try {
    const names = readNames(b);
    const pick = (id) => (names.find((r) => r.nameID === id && r.platformID === 3) || names.find((r) => r.nameID === id) || {}).text;
    family = (pick(16) || pick(1) || '').replace(/[\u0000-\u001f\u007f]+/g, '').trim().slice(0, 48);
  } catch {
    throw new Error('its name table is broken');
  }
  return { kind: cff ? 'OpenType (CFF)' : 'TrueType', family: family || 'Your font', glyphs, unitsPerEm };
}
