// An SVG icon of one's own (an upload, an opened theme, the kept draft, an
// icon read from a console) is never used as it came. It is read with the
// strict reader (svg-xml.js) and a new SVG is built from what was
// understood, by allow-list, and serialised canonically by this file; that
// string is the icon everywhere: the preview, the exact renderer, the kept
// draft, the saved theme and the exported glyph file.
//
// What the new SVG can hold: svg, g, path, rect, circle, ellipse, line,
// polyline and polygon; fill and stroke with their properties, opacity,
// fill-rule, colour, visibility, transforms, viewBox and size; and linear
// and radial gradients, written here under ids made here. Numbers, path
// data, colours and transforms are parsed and printed again; inline style
// and simple <style> rules (by element, class or id) are read into the same
// properties. A <use> is expanded in the tree, within a budget of elements,
// so the result has no <use>; references are resolved here, never by a
// browser. Ids, classes, text, pictures, filters, clipping, masks, markers,
// scripts and anything not in the SVG namespace are left out.
//
// Nothing is copied through as a string. The output, read again, comes out
// the same (tests/svg-rebuild.test.mjs), and musth's own icons
// (icons.js iconSvg and filledSvg) come out byte for byte as they are.

import { parseXml, XmlError } from './svg-xml.js';

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const XLINK_NS = 'http://www.w3.org/1999/xlink';
// What one rebuilt icon may hold, and its size as text.
export const MAX_NODES = 10000;
export const MAX_BYTES = 256 * 1024;
const MAX_REF_DEPTH = 32;
const MAX_RULES = 1000;
const MAX_DECLARATIONS = 2000;
// The work one rebuild may take, counted as it goes (input characters,
// elements written, style rules looked at and declarations applied, path
// segments read), and what the rebuilt icon may ask of whoever draws it: the
// dashes its strokes make and the segments of its paths, copies included.
export const ICON_WORK = 2000000;
export const MAX_DASHES = 10000;
export const MAX_SEGMENTS = 50000;

export class SvgRefused extends Error {}
const refuse = (why) => {
  throw new SvgRefused(why);
};

// ---------------------------------------------------------------- numbers

const NUMBER = /^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/;
function num(s) {
  const m = NUMBER.exec(s);
  if (!m || m[0].length !== s.length) return null;
  const v = Number(m[0]);
  return Number.isFinite(v) ? v : null;
}
// A number as an attribute holds it (the shortest form that reads back).
// A value computed out of range (a scale by a vanishing viewBox) is not
// written as "Infinity": the icon is refused.
function fmt(v) {
  if (!Number.isFinite(v)) refuse('a number out of range');
  return String(Object.is(v, -0) ? 0 : v);
}
// In path data, without a leading zero (".5", "-.5").
function fmtPath(v) {
  const t = fmt(v);
  return t.replace(/^(-?)0\./, '$1.');
}

const UNITS = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };
// A length in user units, or { percent } or null.
function length(s) {
  const t = s.trim();
  const m = /^([+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)(px|pt|pc|in|cm|mm|%)?$/.exec(t);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return null;
  if (m[2] === '%') return { percent: v };
  const px = v * (m[2] ? UNITS[m[2]] : 1);
  return Number.isFinite(px) ? px : null;
}
// A length against a reference size (a percentage of it), or null.
function lengthOf(s, ref) {
  const l = length(s);
  if (l === null) return null;
  return typeof l === 'object' ? (l.percent / 100) * ref : l;
}
function numberList(s) {
  const t = s.trim();
  if (!t) return [];
  const parts = t.split(/[\s,]+/);
  const out = [];
  for (const p of parts) {
    const v = num(p);
    if (v === null) return null;
    out.push(v);
  }
  return out;
}

// The numbers of a points list, read as SVG reads them (up to an error).
function pointList(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i])) i++;
    if (i >= s.length) break;
    const m = NUMBER.exec(s.slice(i, i + 64));
    if (!m) break;
    const v = Number(m[0]);
    if (!Number.isFinite(v)) break;
    out.push(v);
    i += m[0].length;
  }
  return out;
}

// ---------------------------------------------------------------- colours

const NAMED = {
  aliceblue: 'f0f8ff', antiquewhite: 'faebd7', aqua: '00ffff', aquamarine: '7fffd4', azure: 'f0ffff', beige: 'f5f5dc', bisque: 'ffe4c4', black: '000000', blanchedalmond: 'ffebcd', blue: '0000ff', blueviolet: '8a2be2', brown: 'a52a2a', burlywood: 'deb887', cadetblue: '5f9ea0', chartreuse: '7fff00', chocolate: 'd2691e', coral: 'ff7f50', cornflowerblue: '6495ed', cornsilk: 'fff8dc', crimson: 'dc143c', cyan: '00ffff', darkblue: '00008b', darkcyan: '008b8b', darkgoldenrod: 'b8860b', darkgray: 'a9a9a9', darkgreen: '006400', darkgrey: 'a9a9a9', darkkhaki: 'bdb76b', darkmagenta: '8b008b', darkolivegreen: '556b2f', darkorange: 'ff8c00', darkorchid: '9932cc', darkred: '8b0000', darksalmon: 'e9967a', darkseagreen: '8fbc8f', darkslateblue: '483d8b', darkslategray: '2f4f4f', darkslategrey: '2f4f4f', darkturquoise: '00ced1', darkviolet: '9400d3', deeppink: 'ff1493', deepskyblue: '00bfff', dimgray: '696969', dimgrey: '696969', dodgerblue: '1e90ff', firebrick: 'b22222', floralwhite: 'fffaf0', forestgreen: '228b22', fuchsia: 'ff00ff', gainsboro: 'dcdcdc', ghostwhite: 'f8f8ff', gold: 'ffd700', goldenrod: 'daa520', gray: '808080', green: '008000', greenyellow: 'adff2f', grey: '808080', honeydew: 'f0fff0', hotpink: 'ff69b4', indianred: 'cd5c5c', indigo: '4b0082', ivory: 'fffff0', khaki: 'f0e68c', lavender: 'e6e6fa', lavenderblush: 'fff0f5', lawngreen: '7cfc00', lemonchiffon: 'fffacd', lightblue: 'add8e6', lightcoral: 'f08080', lightcyan: 'e0ffff', lightgoldenrodyellow: 'fafad2', lightgray: 'd3d3d3', lightgreen: '90ee90', lightgrey: 'd3d3d3', lightpink: 'ffb6c1', lightsalmon: 'ffa07a', lightseagreen: '20b2aa', lightskyblue: '87cefa', lightslategray: '778899', lightslategrey: '778899', lightsteelblue: 'b0c4de', lightyellow: 'ffffe0', lime: '00ff00', limegreen: '32cd32', linen: 'faf0e6', magenta: 'ff00ff', maroon: '800000', mediumaquamarine: '66cdaa', mediumblue: '0000cd', mediumorchid: 'ba55d3', mediumpurple: '9370db', mediumseagreen: '3cb371', mediumslateblue: '7b68ee', mediumspringgreen: '00fa9a', mediumturquoise: '48d1cc', mediumvioletred: 'c71585', midnightblue: '191970', mintcream: 'f5fffa', mistyrose: 'ffe4e1', moccasin: 'ffe4b5', navajowhite: 'ffdead', navy: '000080', oldlace: 'fdf5e6', olive: '808000', olivedrab: '6b8e23', orange: 'ffa500', orangered: 'ff4500', orchid: 'da70d6', palegoldenrod: 'eee8aa', palegreen: '98fb98', paleturquoise: 'afeeee', palevioletred: 'db7093', papayawhip: 'ffefd5', peachpuff: 'ffdab9', peru: 'cd853f', pink: 'ffc0cb', plum: 'dda0dd', powderblue: 'b0e0e6', purple: '800080', rebeccapurple: '663399', red: 'ff0000', rosybrown: 'bc8f8f', royalblue: '4169e1', saddlebrown: '8b4513', salmon: 'fa8072', sandybrown: 'f4a460', seagreen: '2e8b57', seashell: 'fff5ee', sienna: 'a0522d', silver: 'c0c0c0', skyblue: '87ceeb', slateblue: '6a5acd', slategray: '708090', slategrey: '708090', snow: 'fffafa', springgreen: '00ff7f', steelblue: '4682b4', tan: 'd2b48c', teal: '008080', thistle: 'd8bfd8', tomato: 'ff6347', turquoise: '40e0d0', violet: 'ee82ee', wheat: 'f5deb3', white: 'ffffff', whitesmoke: 'f5f5f5', yellow: 'ffff00', yellowgreen: '9acd32',
};
const hex2 = (v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
// A colour as { hex: 'rrggbb', alpha } or 'currentColor', or null.
function colour(s) {
  const t = s.trim();
  const low = t.toLowerCase();
  if (low === 'currentcolor') return 'currentColor';
  if (low === 'transparent') return { hex: '000000', alpha: 0 };
  if (Object.hasOwn(NAMED, low)) return { hex: NAMED[low], alpha: 1 };
  let m = /^#([0-9a-f]{3,8})$/i.exec(t);
  if (m) {
    const h = m[1].toLowerCase();
    if (h.length === 3 || h.length === 4) return { hex: h.slice(0, 3).split('').map((c) => c + c).join(''), alpha: h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1 };
    if (h.length === 6 || h.length === 8) return { hex: h.slice(0, 6), alpha: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
    return null;
  }
  m = /^rgba?\(\s*([^)]*)\)$/i.exec(t);
  if (m) {
    const parts = m[1].split(/\s*,\s*|\s+(?:\/\s*)?|\s*\/\s*/).filter(Boolean);
    if (parts.length !== 3 && parts.length !== 4) return null;
    const ch = parts.slice(0, 3).map((p) => (p.endsWith('%') ? (num(p.slice(0, -1)) ?? NaN) * 2.55 : num(p) ?? NaN));
    if (ch.some((v) => !Number.isFinite(v))) return null;
    let alpha = 1;
    if (parts[3] !== undefined) {
      const a = parts[3].endsWith('%') ? (num(parts[3].slice(0, -1)) ?? NaN) / 100 : num(parts[3]) ?? NaN;
      if (!Number.isFinite(a)) return null;
      alpha = Math.max(0, Math.min(1, a));
    }
    return { hex: ch.map(hex2).join(''), alpha };
  }
  return null;
}
function opacity(s) {
  const t = s.trim();
  const v = t.endsWith('%') ? num(t.slice(0, -1)) / 100 : num(t);
  if (v === null || !Number.isFinite(v)) return null;
  return Math.max(0, Math.min(1, v));
}

// ---------------------------------------------------------------- transforms

// A transform list as [[name, args]], or null when it does not read.
function transform(s) {
  const out = [];
  let t = s.trim();
  if (!t) return out;
  const re = /^(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)[\s,]*/;
  const count = { matrix: [6], translate: [1, 2], scale: [1, 2], rotate: [1, 3], skewX: [1], skewY: [1] };
  while (t) {
    const m = re.exec(t);
    if (!m) return null;
    const args = numberList(m[2]);
    if (!args || !count[m[1]].includes(args.length)) return null;
    out.push([m[1], args]);
    t = t.slice(m[0].length);
  }
  return out;
}
const fmtTransform = (list) => list.map(([n, a]) => `${n}(${a.map(fmt).join(' ')})`).join(' ');

// ---------------------------------------------------------------- path data

const PATH_ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
// Path data as [{ cmd, explicit, args }]; what reads up to an error is kept,
// as SVG renders a path up to its first error.
export function parsePathData(d) {
  const segs = [];
  let i = 0;
  const n = d.length;
  const ws = () => {
    while (i < n && /[\s,]/.test(d[i])) i++;
  };
  const wsOnly = () => {
    while (i < n && /\s/.test(d[i])) i++;
  };
  const number = () => {
    const m = NUMBER.exec(d.slice(i, i + 64));
    if (!m) return null;
    const v = Number(m[0]);
    if (!Number.isFinite(v)) return null;
    i += m[0].length;
    return v;
  };
  const flag = () => {
    if (d[i] === '0' || d[i] === '1') return d[i++] === '1' ? 1 : 0;
    return null;
  };
  wsOnly();
  let first = true;
  while (i < n) {
    const c = d[i];
    if (!/[MmLlHhVvCcSsQqTtAaZz]/.test(c)) break;
    if (first && c !== 'M' && c !== 'm') break;
    first = false;
    i++;
    const up = c.toUpperCase();
    const count = PATH_ARGS[up];
    if (count === 0) {
      segs.push({ cmd: c, explicit: true, args: [] });
      wsOnly();
      continue;
    }
    let cmd = c;
    let explicit = true;
    let ok = true;
    for (;;) {
      wsOnly();
      const args = [];
      for (let k = 0; k < count; k++) {
        if (k > 0) ws();
        const v = up === 'A' && (k === 3 || k === 4) ? flag() : number();
        if (v === null) {
          ok = false;
          break;
        }
        args.push(v);
      }
      if (!ok) {
        // An incomplete set ends the path; a missing first set is an error.
        if (explicit) return segs;
        break;
      }
      if (up === 'A' && (args[0] < 0 || args[1] < 0)) {
        args[0] = Math.abs(args[0]);
        args[1] = Math.abs(args[1]);
      }
      segs.push({ cmd, explicit, args });
      // Further sets repeat the command (a moveto continues as lineto).
      const save = i;
      ws();
      if (i < n && /[0-9+\-.]/.test(d[i])) {
        explicit = false;
        if (up === 'M') cmd = c === 'M' ? 'L' : 'l';
        continue;
      }
      i = save;
      break;
    }
    if (!ok) break;
    wsOnly();
  }
  return segs;
}
// Path data printed compactly: no space before a minus sign or before a
// "." that follows a number with a ".", none around command letters.
export function printPathData(segs) {
  let out = '';
  let prev = null; // the last number printed, or null after a letter
  for (const s of segs) {
    if (s.explicit) {
      out += s.cmd;
      prev = null;
    }
    s.args.forEach((v, k) => {
      const isFlag = s.cmd.toUpperCase() === 'A' && (k === 3 || k === 4);
      const t = isFlag ? String(v) : fmtPath(v);
      if (prev !== null && !(t[0] === '-' || (t[0] === '.' && /[.eE]/.test(prev)))) out += ' ';
      out += t;
      prev = t;
    });
  }
  return out;
}

// The length of an elliptical arc (SVG's endpoint form), from its centre
// form sampled in 16 steps.
function arcLength(x0, y0, rx, ry, rot, large, sweep, x, y) {
  const chord = Math.hypot(x - x0, y - y0);
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (!rx || !ry || !chord) return chord;
  const phi = (rot * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x0 - x) / 2;
  const dy = (y0 - y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let k = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) k = -k;
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  else if (sweep && dt < 0) dt += 2 * Math.PI;
  let len = 0;
  let px = rx * Math.cos(t1);
  let py = ry * Math.sin(t1);
  for (let i = 1; i <= 16; i++) {
    const t = t1 + (dt * i) / 16;
    const qx = rx * Math.cos(t);
    const qy = ry * Math.sin(t);
    len += Math.hypot(qx - px, qy - py);
    px = qx;
    py = qy;
  }
  return Number.isFinite(len) ? len : chord;
}

// The length of path data, as an estimate from above for curves (their
// control polygons) and as drawn for lines and arcs.
function pathLength(segs) {
  let x = 0, y = 0, sx = 0, sy = 0, len = 0;
  for (const { cmd, args } of segs) {
    const rel = cmd === cmd.toLowerCase();
    const up = cmd.toUpperCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    let nx = x, ny = y;
    if (up === 'Z') {
      len += Math.hypot(sx - x, sy - y);
      x = sx;
      y = sy;
      continue;
    }
    if (up === 'H') nx = ox + args[0];
    else if (up === 'V') ny = oy + args[0];
    else if (up === 'A') {
      nx = ox + args[5];
      ny = oy + args[6];
      len += arcLength(x, y, args[0], args[1], args[2], args[3], args[4], nx, ny);
    } else {
      nx = ox + args[args.length - 2];
      ny = oy + args[args.length - 1];
      if (up === 'C' || up === 'S' || up === 'Q') {
        let px = x, py = y;
        for (let k = 0; k + 1 < args.length; k += 2) {
          const qx = ox + args[k], qy = oy + args[k + 1];
          len += Math.hypot(qx - px, qy - py);
          px = qx;
          py = qy;
        }
      } else if (up !== 'M') len += Math.hypot(nx - x, ny - y);
      else {
        sx = nx;
        sy = ny;
      }
    }
    if (up === 'H' || up === 'V') len += Math.hypot(nx - x, ny - y);
    x = nx;
    y = ny;
  }
  return Number.isFinite(len) ? len : Infinity;
}

// ---------------------------------------------------------------- style

// The properties the new SVG can carry, and how each reads.
const PAINT = (v, ctx) => paint(v, ctx);
const PROPS = {
  fill: PAINT,
  'fill-opacity': (v) => opacity(v),
  'fill-rule': (v) => (/^(nonzero|evenodd)$/.test(v.trim()) ? v.trim() : null),
  stroke: PAINT,
  'stroke-width': (v, ctx) => nonNegative(lengthOf(v, ctx.diagonal)),
  'stroke-linecap': (v) => (/^(butt|round|square)$/.test(v.trim()) ? v.trim() : null),
  'stroke-linejoin': (v) => (/^(miter|round|bevel)$/.test(v.trim()) ? v.trim() : null),
  'stroke-miterlimit': (v) => {
    const x = num(v.trim());
    return x !== null && x >= 1 ? x : null;
  },
  'stroke-dasharray': (v, ctx) => {
    const t = v.trim();
    if (t === 'none') return 'none';
    const parts = t.split(/[\s,]+/).map((p) => lengthOf(p, ctx.diagonal));
    if (!parts.length || parts.some((p) => p === null || p < 0)) return null;
    return parts;
  },
  'stroke-dashoffset': (v, ctx) => lengthOf(v, ctx.diagonal),
  'stroke-opacity': (v) => opacity(v),
  opacity: (v) => opacity(v),
  color: (v) => {
    const c = colour(v);
    return c && c !== 'currentColor' ? c : null;
  },
  visibility: (v) => (/^(visible|hidden|collapse)$/.test(v.trim()) ? v.trim() : null),
  display: (v) => v.trim(),
  'stop-color': (v) => colour(v),
  'stop-opacity': (v) => opacity(v),
};
const nonNegative = (x) => (x === null || x < 0 ? null : x);
// The order the properties are written in.
const ORDER = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'opacity', 'color', 'visibility'];

// A paint: 'none', 'currentColor', a colour, or a gradient reference (with
// its fallback), as { kind } objects.
function paint(v, ctx) {
  const t = v.trim();
  if (t === 'none') return { kind: 'none' };
  const m = /^url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)\s*(.*)$/.exec(t);
  if (m) {
    const ref = m[1] ?? m[2] ?? m[3];
    const fallback = m[4] ? paint(m[4], ctx) : null;
    return { kind: 'url', ref: ref.startsWith('#') ? ref.slice(1) : null, fallback: fallback && fallback.kind !== 'url' ? fallback : null };
  }
  const c = colour(t);
  if (c === 'currentColor') return { kind: 'current' };
  if (c) return { kind: 'colour', ...c };
  return null;
}

// Inline style: "prop: value; ..." into [[prop, value]], CSS comments out.
function declarations(text) {
  const out = [];
  for (const part of text.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const c = part.indexOf(':');
    if (c < 0) continue;
    const prop = part.slice(0, c).trim().toLowerCase();
    const value = part.slice(c + 1).replace(/!\s*important\s*$/i, '').trim();
    if (prop && value) out.push([prop, value]);
  }
  return out;
}

// A <style> sheet: rules whose selectors are an element name, a class, an
// id, or an element with classes, in a comma list; at-rules and any other
// selector are skipped (and said so).
function stylesheet(text, notes) {
  const rules = [];
  const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  let order = 0;
  let total = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const head = css.slice(i, open).trim();
    // A block, with nested braces for at-rules.
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') depth--;
      j++;
    }
    const body = css.slice(open + 1, j - 1);
    i = j;
    if (head.startsWith('@')) {
      notes.add('style rules inside @-rules');
      continue;
    }
    const decls = declarations(body);
    total += decls.length;
    if (total > MAX_DECLARATIONS) refuse(`its style rules hold more than ${MAX_DECLARATIONS} declarations`);
    for (const sel of head.split(',').map((x) => x.trim()).filter(Boolean)) {
      const m = /^([A-Za-z][\w-]*|\*)?((?:\.[A-Za-z_][\w-]*)*)(?:#([A-Za-z_][\w-]*))?((?:\.[A-Za-z_][\w-]*)*)$/.exec(sel);
      if (!m || (!m[1] && !m[2] && !m[3] && !m[4])) {
        notes.add('style rules with selectors other than an element, class or id');
        continue;
      }
      const classes = (m[2] + m[4]).split('.').filter(Boolean);
      const element = m[1] && m[1] !== '*' ? m[1] : null;
      const id = m[3] || null;
      rules.push({ element, classes, id, decls, specificity: (id ? 10000 : 0) + classes.length * 100 + (element ? 1 : 0), order: order++ });
      if (rules.length > MAX_RULES) refuse(`it has more than ${MAX_RULES} style rules`);
    }
  }
  return rules;
}

// ---------------------------------------------------------------- the rebuild

const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const CONTAINERS = new Set(['svg', 'g', 'symbol', 'a', 'switch']);
const SKIPPED = new Set(['title', 'desc', 'metadata', 'defs', 'style', 'linearGradient', 'radialGradient', 'stop', 'symbol']);

// What an SVG element says of each property: its attributes, then the
// matching style rules, then its own style attribute. The rules are indexed
// once (by id, else first class, else element, else universal), and what
// they give is worked out once per kind of element (its name, classes and
// id); `spend` counts the rules looked at and the declarations applied.
function styler(rules, spend) {
  const index = new Map();
  const put = (key, r) => {
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(r);
  };
  for (const r of rules) put(r.id ? `#${r.id}` : r.classes.length ? `.${r.classes[0]}` : r.element ? r.element : '*', r);
  const byKind = new Map();
  const fromRules = (el, cls, id) => {
    const kind = `${el.local}|${[...new Set(cls)].sort().join(' ')}|${id ?? ''}`;
    if (byKind.has(kind)) return byKind.get(kind);
    const seen = new Set();
    const matching = [];
    for (const key of ['*', el.local, ...[...new Set(cls)].map((c) => `.${c}`), ...(id !== undefined ? [`#${id}`] : [])]) {
      for (const r of index.get(key) || []) {
        spend(1);
        if (seen.has(r)) continue;
        seen.add(r);
        if ((!r.element || r.element === el.local) && (!r.id || r.id === id) && r.classes.every((c) => cls.includes(c))) matching.push(r);
      }
    }
    matching.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
    const out = new Map();
    for (const r of matching) {
      spend(r.decls.length);
      for (const [p, v] of r.decls) if (Object.hasOwn(PROPS, p)) out.set(p, v);
    }
    byKind.set(kind, out);
    return out;
  };
  return (el) => {
    const out = new Map();
    for (const p of Object.keys(PROPS)) {
      const v = el.attrs.get(`|${p}`);
      if (v !== undefined) out.set(p, v);
    }
    const cls = (el.attrs.get('|class') || '').split(/\s+/).filter(Boolean);
    const id = el.attrs.get('|id');
    if (rules.length) for (const [p, v] of fromRules(el, cls, id)) out.set(p, v);
    const style = el.attrs.get('|style');
    if (style) {
      const decls = declarations(style);
      spend(decls.length);
      for (const [p, v] of decls) if (Object.hasOwn(PROPS, p)) out.set(p, v);
    }
    return out;
  };
}

// The reference an element's href (SVG 2 href first, then xlink:href) makes
// to an id in this file, or null.
function hrefOf(el) {
  const v = el.attrs.get('|href') ?? el.attrs.get(`${XLINK_NS}|href`);
  if (v === undefined) return null;
  const t = v.trim();
  return t.startsWith('#') && t.length > 1 ? t.slice(1) : null;
}

// The transform that maps a viewBox into a viewport (preserveAspectRatio).
function viewBoxTransform(vb, w, h, par) {
  const [mx, my, vw, vh] = vb;
  let sx = w / vw;
  let sy = h / vh;
  const p = (par || 'xMidYMid meet').trim().split(/\s+/);
  const align = p[0] || 'xMidYMid';
  if (align !== 'none') {
    const s = p[1] === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy);
    sx = sy = s;
  }
  let tx = -mx * sx;
  let ty = -my * sy;
  if (align !== 'none') {
    const ax = align.slice(1, 4);
    const ay = align.slice(5, 8);
    if (ax === 'Mid') tx += (w - vw * sx) / 2;
    else if (ax === 'Max') tx += w - vw * sx;
    if (ay === 'Mid') ty += (h - vh * sy) / 2;
    else if (ay === 'Max') ty += h - vh * sy;
  }
  return [['matrix', [sx, 0, 0, sy, tx, ty]]];
}

function parseViewBox(v) {
  if (v === undefined) return null;
  const n = numberList(v);
  return n && n.length === 4 && n[2] > 0 && n[3] > 0 ? n : null;
}
function parsePar(v) {
  if (v === undefined) return null;
  const t = v.trim().split(/[ \t\n]+/).join(' ');
  return /^(none|x(Min|Mid|Max)Y(Min|Mid|Max))( (meet|slice))?$/.test(t) ? t : null;
}

// The size of a text as UTF-8.
function utf8Length(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c < 0xdc00 ? (i++, 4) : 3;
  }
  return n;
}

// The rebuilt SVG of an SVG text: { svg, notes, work }, or SvgRefused (with
// its `work`). `budget`: the work this rebuild may take (ICON_WORK, or what
// is left of a theme's budget).
export function rebuildSvg(text, { budget = ICON_WORK } = {}) {
  let work = 0;
  const spend = (n) => {
    work += n;
    if (work > budget) refuse(work > ICON_WORK ? 'it takes too much work to rebuild' : 'the icons before it took the work a theme may take to rebuild');
  };
  try {
    return rebuildWithin(text, spend, () => work);
  } catch (e) {
    if (e instanceof SvgRefused) e.work = work;
    throw e;
  }
}

function rebuildWithin(text, spend, workDone) {
  if (typeof text !== 'string') refuse('it is not text');
  // Every door holds an icon to MAX_BYTES before anything reads it.
  if (text.length > MAX_BYTES || utf8Length(text) > MAX_BYTES) refuse(`it is larger than an icon may be (${MAX_BYTES / 1024} KB)`);
  spend(text.length);
  let root;
  try {
    root = parseXml(text);
  } catch (e) {
    if (e instanceof XmlError) refuse(`it is not XML this page reads: ${e.message}`);
    throw e;
  }
  if (root.ns !== SVG_NS || root.local !== 'svg') refuse('it is not an SVG document (no <svg> in the SVG namespace)');
  const notes = new Set();
  // Ids (the first element with an id, as browsers resolve them) and the
  // style rules, over the whole document.
  const byId = new Map();
  const rules = [];
  const walk = (el) => {
    if (el.ns !== SVG_NS) return;
    const id = el.attrs.get('|id');
    if (id !== undefined && !byId.has(id)) byId.set(id, el);
    if (el.local === 'style') {
      rules.push(...stylesheet(el.text, notes));
      if (rules.length > MAX_RULES) refuse(`it has more than ${MAX_RULES} style rules`);
    }
    for (const k of el.kids) walk(k);
  };
  walk(root);
  if (rules.reduce((n, r) => n + r.decls.length, 0) > MAX_DECLARATIONS) refuse(`its style rules hold more than ${MAX_DECLARATIONS} declarations`);
  const ownProps = styler(rules, spend);

  // The root's size and viewBox.
  const vb = parseViewBox(root.attrs.get('|viewBox'));
  const wAttr = root.attrs.get('|width');
  const hAttr = root.attrs.get('|height');
  const absolute = (v) => {
    if (v === undefined) return null;
    const l = length(v);
    return typeof l === 'number' && l > 0 ? l : null;
  };
  const width = absolute(wAttr);
  const height = absolute(hAttr);
  if (!vb && !(width && height)) refuse('it has neither a viewBox nor a width and height');
  const viewW = vb ? vb[2] : width;
  const viewH = vb ? vb[3] : height;
  const ctx = { diagonal: Math.sqrt((viewW * viewW + viewH * viewH) / 2), w: viewW, h: viewH };

  let nodes = 0;
  const count = () => {
    spend(48);
    if (++nodes > MAX_NODES) refuse(`it would take more than ${MAX_NODES} elements to draw`);
  };
  const gradients = [];
  const gradientIds = new Map();

  // A gradient this file refers to, written here under an id made here.
  const gradient = (id, depth = 0) => {
    if (gradientIds.has(id)) return gradientIds.get(id);
    const el = byId.get(id);
    if (!el || (el.local !== 'linearGradient' && el.local !== 'radialGradient')) return null;
    // Its attributes and stops, inherited along href.
    const chain = [];
    const seen = new Set();
    for (let g = el; g && chain.length < MAX_REF_DEPTH; ) {
      if (seen.has(g) || (g.local !== 'linearGradient' && g.local !== 'radialGradient')) break;
      seen.add(g);
      chain.push(g);
      const ref = hrefOf(g);
      g = ref ? byId.get(ref) : null;
    }
    const attr = (name) => {
      for (const g of chain) {
        if (g.attrs.has(`|${name}`)) return g.attrs.get(`|${name}`);
      }
      return undefined;
    };
    const stopsFrom = chain.find((g) => g.kids.some((k) => k.ns === SVG_NS && k.local === 'stop'));
    const stops = [];
    let last = 0;
    for (const s of stopsFrom ? stopsFrom.kids : []) {
      if (s.ns !== SVG_NS || s.local !== 'stop') continue;
      count();
      const props = ownProps(s);
      const o = s.attrs.get('|offset');
      let off = o === undefined ? 0 : o.trim().endsWith('%') ? num(o.trim().slice(0, -1)) / 100 : num(o.trim());
      if (off === null || !Number.isFinite(off)) off = 0;
      off = Math.max(last, Math.max(0, Math.min(1, off)));
      last = off;
      const c = props.has('stop-color') ? colour(props.get('stop-color')) : { hex: '000000', alpha: 1 };
      const col = c && c !== 'currentColor' ? c : { hex: '000000', alpha: 1 };
      const op = props.has('stop-opacity') ? opacity(props.get('stop-opacity')) ?? 1 : 1;
      stops.push({ off, hex: col.hex, alpha: col.alpha * op });
    }
    if (!stops.length) {
      gradientIds.set(id, null);
      return null;
    }
    const units = attr('gradientUnits') === 'userSpaceOnUse' ? 'userSpaceOnUse' : 'objectBoundingBox';
    const coord = (name, def, ref) => {
      const v = attr(name);
      if (v === undefined) return def;
      const l = length(v);
      if (l === null) return def;
      if (typeof l === 'object') return units === 'objectBoundingBox' ? l.percent / 100 : (l.percent / 100) * ref;
      return l;
    };
    const out = { linear: el.local === 'linearGradient', units, stops };
    if (out.linear) {
      out.x1 = coord('x1', 0, ctx.w);
      out.y1 = coord('y1', 0, ctx.h);
      out.x2 = coord('x2', units === 'objectBoundingBox' ? 1 : ctx.w, ctx.w);
      out.y2 = coord('y2', 0, ctx.h);
    } else {
      out.cx = coord('cx', units === 'objectBoundingBox' ? 0.5 : ctx.w / 2, ctx.w);
      out.cy = coord('cy', units === 'objectBoundingBox' ? 0.5 : ctx.h / 2, ctx.h);
      out.r = coord('r', units === 'objectBoundingBox' ? 0.5 : ctx.diagonal / 2, ctx.diagonal);
      out.fx = coord('fx', out.cx, ctx.w);
      out.fy = coord('fy', out.cy, ctx.h);
    }
    const tf = attr('gradientTransform');
    const tl = tf === undefined ? null : transform(tf);
    if (tl && tl.length) out.transform = tl;
    const spread = attr('spreadMethod');
    if (spread === 'reflect' || spread === 'repeat') out.spread = spread;
    const gid = `g${gradients.length}`;
    out.id = gid;
    gradients.push(out);
    gradientIds.set(id, gid);
    return gid;
  };

  // The properties an element sets, as attributes of the new SVG (in the
  // fixed order), and whether it is hidden by display: none.
  const UNDRAWN = { 'clip-path': 'clipping', mask: 'masks', filter: 'filters', 'marker-start': 'markers', 'marker-mid': 'markers', 'marker-end': 'markers', marker: 'markers' };
  // Each element's properties and geometry are read once, however many
  // times a use copies it.
  const propsCache = new Map();
  const props = (el) => {
    if (!propsCache.has(el)) propsCache.set(el, readProps(el));
    return propsCache.get(el);
  };
  const readProps = (el) => {
    const own = ownProps(el);
    // What the console's renderer does not draw is left out, and said.
    for (const [p, what] of Object.entries(UNDRAWN)) {
      const style = el.attrs.get('|style') || '';
      if (el.attrs.has(`|${p}`) || new RegExp(`(^|;)\\s*${p}\\s*:`).test(style)) {
        const v = (el.attrs.get(`|${p}`) || '').trim();
        if (v !== 'none') notes.add(what);
      }
    }
    const out = [];
    if (own.has('display') && own.get('display').trim() === 'none') return null;
    for (const p of ORDER) {
      if (!own.has(p)) continue;
      const parsed = PROPS[p](own.get(p), ctx);
      if (parsed === null || parsed === undefined) continue;
      out.push([p, parsed]);
    }
    return out;
  };
  // The properties as attributes. A colour with an alpha below one is
  // written as a hex colour and its alpha folded into the element's own
  // fill- or stroke-opacity (times the one it sets or inherits).
  const writeProps = (list, inh) => {
    const map = new Map(list);
    for (const p of ['fill', 'stroke']) {
      const v = map.get(p);
      if (v && v.kind === 'colour' && v.alpha < 1) {
        const own = map.has(`${p}-opacity`) ? map.get(`${p}-opacity`) : inh[p];
        map.set(`${p}-opacity`, v.alpha * own);
      }
    }
    const next = {
      fill: map.has('fill-opacity') ? map.get('fill-opacity') : inh.fill,
      stroke: map.has('stroke-opacity') ? map.get('stroke-opacity') : inh.stroke,
      dash: map.has('stroke-dasharray') ? map.get('stroke-dasharray') : inh.dash,
    };
    const text = ORDER.filter((p) => map.has(p))
      .map((p) => {
        const v = map.get(p);
        if (p === 'fill' || p === 'stroke') return ` ${p}="${writePaint(v)}"`;
        if (p === 'color') return ` color="#${v.hex}"`;
        if (p === 'stroke-dasharray') return ` ${p}="${v === 'none' ? 'none' : v.map(fmt).join(' ')}"`;
        return ` ${p}="${typeof v === 'number' ? fmt(v) : v}"`;
      })
      .join('');
    return { text, next };
  };
  const writePaint = (v) => {
    if (v.kind === 'none') return 'none';
    if (v.kind === 'current') return 'currentColor';
    if (v.kind === 'colour') return `#${v.hex}`;
    const gid = v.ref ? gradient(v.ref) : null;
    if (gid) return `url(#${gid})`;
    return v.fallback ? writePaint(v.fallback) : 'none';
  };

  // Geometry, by element.
  const geoCache = new Map();
  const geometry = (el) => {
    if (!geoCache.has(el)) geoCache.set(el, readGeometry(el));
    return geoCache.get(el);
  };
  const readGeometry = (el) => {
    const a = (n) => el.attrs.get(`|${n}`);
    const L = (n, ref, def = 0) => {
      const v = a(n);
      if (v === undefined) return def;
      const l = lengthOf(v, ref);
      return l === null ? def : l;
    };
    switch (el.local) {
      case 'path': {
        const d = a('d');
        if (d === undefined) return null;
        const segs = parsePathData(d);
        spend(segs.length * 3);
        if (!segs.length) return null;
        return Object.assign([['d', printPathData(segs)]], { segments: segs.length, drawn: pathLength(segs) });
      }
      case 'rect': {
        const w = L('width', ctx.w);
        const h = L('height', ctx.h);
        if (!(w > 0 && h > 0)) return null;
        const out = [];
        const x = L('x', ctx.w);
        const y = L('y', ctx.h);
        if (x) out.push(['x', x]);
        if (y) out.push(['y', y]);
        out.push(['width', w], ['height', h]);
        const rxv = a('rx') !== undefined ? lengthOf(a('rx'), ctx.w) : null;
        const ryv = a('ry') !== undefined ? lengthOf(a('ry'), ctx.h) : null;
        const rx = rxv !== null && rxv >= 0 ? rxv : null;
        const ry = ryv !== null && ryv >= 0 ? ryv : null;
        if (rx !== null || ry !== null) {
          const fx = Math.min(rx ?? ry, w / 2);
          const fy = Math.min(ry ?? rx, h / 2);
          if (fx > 0 && fy > 0) out.push(['rx', fx], ['ry', fy]);
        }
        return Object.assign(out, { segments: 8, drawn: 2 * (w + h) });
      }
      case 'circle': {
        const r = L('r', ctx.diagonal);
        if (!(r > 0)) return null;
        return Object.assign([['cx', L('cx', ctx.w)], ['cy', L('cy', ctx.h)], ['r', r]], { segments: 4, drawn: 2 * Math.PI * r });
      }
      case 'ellipse': {
        const rx = L('rx', ctx.w, -1);
        const ry = L('ry', ctx.h, -1);
        if (!(rx > 0 && ry > 0)) return null;
        return Object.assign([['cx', L('cx', ctx.w)], ['cy', L('cy', ctx.h)], ['rx', rx], ['ry', ry]], { segments: 4, drawn: 2 * Math.PI * Math.max(rx, ry) });
      }
      case 'line': {
        const p = [L('x1', ctx.w), L('y1', ctx.h), L('x2', ctx.w), L('y2', ctx.h)];
        return Object.assign([['x1', p[0]], ['y1', p[1]], ['x2', p[2]], ['y2', p[3]]], { segments: 1, drawn: Math.hypot(p[2] - p[0], p[3] - p[1]) });
      }
      case 'polyline':
      case 'polygon': {
        const list = pointList(a('points') || '');
        const even = list.slice(0, list.length - (list.length % 2));
        if (even.length < 2) return null;
        spend(even.length);
        let len = 0;
        for (let k = 2; k < even.length; k += 2) len += Math.hypot(even[k] - even[k - 2], even[k + 1] - even[k - 1]);
        if (el.local === 'polygon') len += Math.hypot(even[0] - even[even.length - 2], even[1] - even[even.length - 1]);
        return Object.assign([['points', even.map(fmt).join(' ')]], { segments: even.length / 2, drawn: len });
      }
      default:
        return null;
    }
  };

  // The new tree, as text: an element and its children. `inh` carries the
  // fill- and stroke-opacity an element inherits.
  const tfOf = (el) => (el.attrs.has('|transform') ? transform(el.attrs.get('|transform')) || [] : []);
  const at = (el, name, ref) => (el.attrs.has(`|${name}`) ? lengthOf(el.attrs.get(`|${name}`), ref) : null);
  // What the icon asks of whoever draws it, copies included: the segments
  // of its paths, and the dashes its strokes make (a dash pattern is in the
  // element's own units, as its length is, whatever the scale it is drawn
  // at). Past the limits the icon is refused.
  let segments = 0;
  let dashes = 0;
  const drawCost = (geo, dash) => {
    segments += geo.segments;
    spend(geo.segments * 2);
    if (segments > MAX_SEGMENTS) refuse(`its shapes would draw more than ${MAX_SEGMENTS} segments`);
    if (Array.isArray(dash) && dash.length) {
      const pattern = dash.length % 2 ? [...dash, ...dash] : dash;
      const period = pattern.reduce((a, b) => a + b, 0);
      if (period > 0) {
        dashes += (geo.drawn / period) * (pattern.length / 2);
        if (!(dashes <= MAX_DASHES)) refuse(`its strokes would draw more than ${MAX_DASHES} dashes`);
      }
    }
  };
  // The size written so far, held to MAX_BYTES as it grows.
  let written = 0;
  const grow = (text) => {
    written += text.length;
    if (written > MAX_BYTES) refuse('it is larger than an icon may be once rebuilt');
    return text;
  };
  const group = (list, ps, inh, kidsOf) => {
    const w = writeProps(ps, inh);
    count();
    const open = grow(`<g${list.length ? ` transform="${fmtTransform(list)}"` : ''}${w.text}>`);
    return `${open}${kidsOf(w.next)}${grow('</g>')}`;
  };
  const build = (el, depth, refs, inh) => {
    if (el.ns !== SVG_NS) {
      notes.add('parts outside the SVG namespace');
      return '';
    }
    if (depth > MAX_REF_DEPTH * 8) refuse('it nests too deep');
    const name = el.local;
    if (SKIPPED.has(name)) return '';
    const ps = props(el);
    if (ps === null) return '';
    const kids = (list, next, r = refs) => list.map((k) => build(k, depth + 1, r, next)).join('');
    if (name === 'use') {
      const ref = hrefOf(el);
      const target = ref ? byId.get(ref) : null;
      if (!target || target.ns !== SVG_NS) {
        notes.add('references to parts that are not there');
        return '';
      }
      if (refs.has(target) || refs.size >= MAX_REF_DEPTH) refuse('its references go round in a circle or too deep');
      const inner = new Set(refs).add(target);
      const list = tfOf(el);
      const x = at(el, 'x', ctx.w) || 0;
      const y = at(el, 'y', ctx.h) || 0;
      if (x || y) list.push(['translate', [x, y]]);
      if (target.local === 'symbol' || target.local === 'svg') {
        const tps = props(target);
        if (tps === null) return '';
        const tvb = parseViewBox(target.attrs.get('|viewBox'));
        const tw = at(el, 'width', ctx.w) ?? at(target, 'width', ctx.w) ?? ctx.w;
        const th = at(el, 'height', ctx.h) ?? at(target, 'height', ctx.h) ?? ctx.h;
        const fit = tvb && tw > 0 && th > 0 ? viewBoxTransform(tvb, tw, th, parsePar(target.attrs.get('|preserveAspectRatio'))) : [];
        return group(list, ps, inh, (next) => group(fit, tps, next, (n2) => kids(target.kids, n2, inner)));
      }
      return group(list, ps, inh, (next) => build(target, depth + 1, inner, next));
    }
    if (name === 'svg') {
      // A nested viewport: its content placed by its viewBox, as a group.
      const list = [];
      const x = at(el, 'x', ctx.w) || 0;
      const y = at(el, 'y', ctx.h) || 0;
      if (x || y) list.push(['translate', [x, y]]);
      const nvb = parseViewBox(el.attrs.get('|viewBox'));
      const nw = at(el, 'width', ctx.w) ?? ctx.w;
      const nh = at(el, 'height', ctx.h) ?? ctx.h;
      if (nvb && nw > 0 && nh > 0) list.push(...viewBoxTransform(nvb, nw, nh, parsePar(el.attrs.get('|preserveAspectRatio'))));
      return group(list, ps, inh, (next) => kids(el.kids, next));
    }
    if (name === 'g' || name === 'a') {
      if (name === 'a') notes.add('links (drawn as groups)');
      return group(tfOf(el), ps, inh, (next) => kids(el.kids, next));
    }
    if (name === 'switch') {
      // A switch draws its first child that draws.
      notes.add('switch elements (the first choice is drawn)');
      const first = el.kids.find((k) => k.ns === SVG_NS && (SHAPES.has(k.local) || CONTAINERS.has(k.local) || k.local === 'use'));
      return group(tfOf(el), ps, inh, (next) => (first ? kids([first], next) : ''));
    }
    if (SHAPES.has(name)) {
      const geo = geometry(el);
      if (!geo) return '';
      count();
      const tf = tfOf(el);
      const w = writeProps(ps, inh);
      drawCost(geo, w.next.dash);
      const g = geo.map(([k, v]) => ` ${k}="${typeof v === 'number' ? fmt(v) : v}"`).join('');
      return grow(`<${name}${g}${tf.length ? ` transform="${fmtTransform(tf)}"` : ''}${w.text}/>`);
    }
    notes.add(`<${name}> elements`);
    return '';
  };

  const rootProps = props(root) || [];
  count();
  const rootW = writeProps(rootProps, { fill: 1, stroke: 1, dash: 'none' });
  const body = root.kids.map((k) => build(k, 1, new Set(), rootW.next)).join('');
  const defs = gradients
    .map((g) => {
      const stops = g.stops.map((s) => `<stop offset="${fmt(s.off)}" stop-color="#${s.hex}"${s.alpha < 1 ? ` stop-opacity="${fmt(s.alpha)}"` : ''}/>`).join('');
      const common = `${g.units === 'userSpaceOnUse' ? ' gradientUnits="userSpaceOnUse"' : ''}${g.transform ? ` gradientTransform="${fmtTransform(g.transform)}"` : ''}${g.spread ? ` spreadMethod="${g.spread}"` : ''}`;
      if (g.linear) return `<linearGradient id="${g.id}" x1="${fmt(g.x1)}" y1="${fmt(g.y1)}" x2="${fmt(g.x2)}" y2="${fmt(g.y2)}"${common}>${stops}</linearGradient>`;
      return `<radialGradient id="${g.id}" cx="${fmt(g.cx)}" cy="${fmt(g.cy)}" r="${fmt(g.r)}" fx="${fmt(g.fx)}" fy="${fmt(g.fy)}"${common}>${stops}</radialGradient>`;
    })
    .join('');
  const head = [];
  if (width) head.push(`width="${fmt(width)}"`);
  if (height) head.push(`height="${fmt(height)}"`);
  if (vb) head.push(`viewBox="${vb.map(fmt).join(' ')}"`);
  const par = parsePar(root.attrs.get('|preserveAspectRatio'));
  if (par && par !== 'xMidYMid meet' && par !== 'xMidYMid') head.push(`preserveAspectRatio="${par}"`);
  let out = `<svg xmlns="${SVG_NS}" ${head.join(' ')}${rootW.text}>${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>\n`;
  if (out.length > MAX_BYTES) refuse('it is larger than an icon may be once rebuilt');
  return { svg: out, notes: [...notes], work: workDone() };
}

// The SVG text of a data URL, held to MAX_BYTES before it is decoded.
export function svgUrlText(url) {
  const comma = typeof url === 'string' ? url.indexOf(',') : -1;
  if (comma < 0 || !/^data:image\/svg\+xml;base64$/i.test(url.slice(0, comma))) refuse('it is not an SVG data URL');
  const body = url.slice(comma + 1);
  if (Math.floor((body.length * 3) / 4) > MAX_BYTES + 3) refuse(`it is larger than an icon may be (${MAX_BYTES / 1024} KB)`);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0)));
  } catch {
    refuse('it is not UTF-8 text');
  }
}

// The rebuilt SVG of a data URL: { url, work } or { error, work }.
export function rebuildSvgUrlWith(url, { budget = ICON_WORK } = {}) {
  try {
    const r = rebuildSvg(svgUrlText(url), { budget });
    return { url: svgDataUrl(r.svg), work: r.work };
  } catch (e) {
    if (e instanceof SvgRefused) return { error: e.message, work: e.work || 0 };
    throw e;
  }
}

// The rebuilt SVG of a data URL as a data URL, or null when it is refused.
export function rebuildSvgUrl(url) {
  return rebuildSvgUrlWith(url).url || null;
}

export function svgDataUrl(svg) {
  const bytes = new TextEncoder().encode(svg);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}
