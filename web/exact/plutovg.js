// The console's SVG renderer, re-implemented in JavaScript: the path that
// plutosvg 0.0.8 and plutovg 1.3.3 (MIT, Samuel Ugochukwu) take to turn an
// icon's SVG into pixels in the muOS 2606.0 frontend. That is SVG path
// parsing and arcs in single precision, FreeType's stroker and its
// anti-aliasing "gray" rasteriser in integer arithmetic (plutovg-ft-*.c,
// portions copyright The FreeType Project, www.freetype.org, under the
// FreeType License), and plutovg's span blending into premultiplied pixels.
//
// Supported: <svg> with width, height and viewBox, <g>, <path>, <circle>,
// <ellipse>, <rect>, <line>, <polyline> and <polygon>; fill, stroke,
// stroke-width, stroke-linecap, stroke-linejoin, stroke-miterlimit,
// fill-rule, opacity, fill-opacity, stroke-opacity, transform and
// currentColor. Attributes plutosvg does not know are skipped, as it skips
// them; anything else it knows (gradients, use, clipping, dashes, styles,
// images) returns null, and the caller says the icon is not drawn the
// console's way.

import { checkTime, OutOfTime } from './deadline.js';

const f = Math.fround;

// ---------------------------------------------------------------- float helpers

const roundf = (x) => (x < 0 ? -Math.floor(-x + 0.5) : Math.floor(x + 0.5));
const lroundf = roundf;
// libm's single precision functions, taken as correctly rounded
const sinf = (x) => f(Math.sin(x));
const cosf = (x) => f(Math.cos(x));
const tanf = (x) => f(Math.tan(x));
const atan2f = (y, x) => f(Math.atan2(y, x));
const sqrtf = (x) => f(Math.sqrt(x));

const PI = f(3.14159265358979323846);
const TWO_PI = f(6.28318530717958647693);
const HALF_PI = f(1.57079632679489661923);
const SQRT2 = f(1.41421356237309504880);
const KAPPA = f(0.55228474983079339840);
const DEG2RAD = (x) => f(x * f(PI / f(180)));

// ---------------------------------------------------------------- matrix

const ident = () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
function mul(l, r) {
  return {
    a: f(f(l.a * r.a) + f(l.b * r.c)),
    b: f(f(l.a * r.b) + f(l.b * r.d)),
    c: f(f(l.c * r.a) + f(l.d * r.c)),
    d: f(f(l.c * r.b) + f(l.d * r.d)),
    e: f(f(f(l.e * r.a) + f(l.f * r.c)) + r.e),
    f: f(f(f(l.e * r.b) + f(l.f * r.d)) + r.f),
  };
}
const translate = (m, tx, ty) => mul({ a: 1, b: 0, c: 0, d: 1, e: f(tx), f: f(ty) }, m);
const scale = (m, sx, sy) => mul({ a: f(sx), b: 0, c: 0, d: f(sy), e: 0, f: 0 }, m);
function rotation(angle) {
  const c = cosf(angle), s = sinf(angle);
  return { a: c, b: s, c: -s, d: c, e: 0, f: 0 };
}
const map = (m, x, y) => [f(f(f(x * m.a) + f(y * m.c)) + m.e), f(f(f(x * m.b) + f(y * m.d)) + m.f)];

// ---------------------------------------------------------------- path

const MOVE = 0, LINE = 1, CUBIC = 2, CLOSE = 3;

class Path {
  constructor() {
    this.cmds = []; // [command, x, y, ...]
    this.start = [0, 0];
    this.points = 0;
  }
  current() {
    if (!this.points) return [0, 0];
    const c = this.cmds[this.cmds.length - 1];
    return [c[c.length - 2], c[c.length - 1]];
  }
  moveTo(x, y) {
    this.cmds.push([MOVE, f(x), f(y)]);
    this.start = [f(x), f(y)];
    this.points++;
  }
  lineTo(x, y) {
    if (!this.cmds.length) this.moveTo(0, 0);
    this.cmds.push([LINE, f(x), f(y)]);
    this.points++;
  }
  cubicTo(x1, y1, x2, y2, x3, y3) {
    if (!this.cmds.length) this.moveTo(0, 0);
    this.cmds.push([CUBIC, f(x1), f(y1), f(x2), f(y2), f(x3), f(y3)]);
    this.points += 3;
  }
  quadTo(x1, y1, x2, y2) {
    const [cx, cy] = this.current();
    const t2 = f(f(2) / f(3)), t1 = f(f(1) / f(3));
    this.cubicTo(f(f(t2 * x1) + f(t1 * cx)), f(f(t2 * y1) + f(t1 * cy)), f(f(t2 * x1) + f(t1 * x2)), f(f(t2 * y1) + f(t1 * y2)), x2, y2);
  }
  close() {
    if (!this.cmds.length) return;
    this.cmds.push([CLOSE, this.start[0], this.start[1]]);
    this.points++;
  }
  arcTo(rx, ry, angle, large, sweep, x, y) {
    const [cx0, cy0] = this.current();
    rx = f(rx); ry = f(ry); x = f(x); y = f(y);
    if (rx === 0 || ry === 0 || (cx0 === x && cy0 === y)) return this.lineTo(x, y);
    if (rx < 0) rx = -rx;
    if (ry < 0) ry = -ry;
    let dx = f(f(cx0 - x) * f(0.5)), dy = f(f(cy0 - y) * f(0.5));
    let m = rotation(-angle);
    [dx, dy] = map(m, dx, dy);
    const rxrx = f(rx * rx), ryry = f(ry * ry), dxdx = f(dx * dx), dydy = f(dy * dy);
    const radius = f(f(dxdx / rxrx) + f(dydy / ryry));
    if (radius > 1) {
      rx = f(rx * sqrtf(radius));
      ry = f(ry * sqrtf(radius));
    }
    m = { a: f(f(1) / rx), b: 0, c: 0, d: f(f(1) / ry), e: 0, f: 0 };
    m = mul(rotation(-angle), m);
    const [x1, y1] = map(m, cx0, cy0);
    const [x2, y2] = map(m, x, y);
    let dx1 = f(x2 - x1), dy1 = f(y2 - y1);
    const d = f(f(dx1 * dx1) + f(dy1 * dy1));
    let scaleSq = f(f(f(1) / d) - f(0.25));
    if (scaleSq < 0) scaleSq = 0;
    let s = sqrtf(scaleSq);
    if (sweep === large) s = -s;
    dx1 = f(dx1 * s);
    dy1 = f(dy1 * s);
    const cx1 = f(f(f(0.5) * f(x1 + x2)) - dy1);
    const cy1 = f(f(f(0.5) * f(y1 + y2)) + dx1);
    const th1 = atan2f(f(y1 - cy1), f(x1 - cx1));
    const th2 = atan2f(f(y2 - cy1), f(x2 - cx1));
    let arc = f(th2 - th1);
    if (arc < 0 && sweep) arc = f(arc + TWO_PI);
    else if (arc > 0 && !sweep) arc = f(arc - TWO_PI);
    m = mul({ a: rx, b: 0, c: 0, d: ry, e: 0, f: 0 }, rotation(angle));
    const segments = Math.trunc(Math.ceil(Math.abs(f(arc / f(HALF_PI + f(0.001))))));
    for (let i = 0; i < segments; i++) {
      const thStart = f(th1 + f(f(i * arc) / segments));
      const thEnd = f(th1 + f(f((i + 1) * arc) / segments));
      const t = f(f(f(8) / f(6)) * tanf(f(f(0.25) * f(thEnd - thStart))));
      let x3 = f(cosf(thEnd) + cx1), y3 = f(sinf(thEnd) + cy1);
      let cp2x = f(x3 + f(t * sinf(thEnd))), cp2y = f(y3 - f(t * cosf(thEnd)));
      let cp1x = f(cosf(thStart) - f(t * sinf(thStart))), cp1y = f(sinf(thStart) + f(t * cosf(thStart)));
      cp1x = f(cp1x + cx1);
      cp1y = f(cp1y + cy1);
      [cp1x, cp1y] = map(m, cp1x, cp1y);
      [cp2x, cp2y] = map(m, cp2x, cp2y);
      [x3, y3] = map(m, x3, y3);
      this.cubicTo(cp1x, cp1y, cp2x, cp2y, x3, y3);
    }
  }
  ellipse(cx, cy, rx, ry) {
    cx = f(cx); cy = f(cy); rx = f(rx); ry = f(ry);
    const l = f(cx - rx), t = f(cy - ry), r = f(cx + rx), b = f(cy + ry);
    const kx = f(rx * KAPPA), ky = f(ry * KAPPA);
    this.moveTo(cx, t);
    this.cubicTo(f(cx + kx), t, r, f(cy - ky), r, cy);
    this.cubicTo(r, f(cy + ky), f(cx + kx), b, cx, b);
    this.cubicTo(f(cx - kx), b, l, f(cy + ky), l, cy);
    this.cubicTo(l, f(cy - ky), f(cx - kx), t, cx, t);
    this.close();
  }
  rect(x, y, w, h) {
    x = f(x); y = f(y); w = f(w); h = f(h);
    this.moveTo(x, y);
    this.lineTo(f(x + w), y);
    this.lineTo(f(x + w), f(y + h));
    this.lineTo(x, f(y + h));
    this.lineTo(x, y);
    this.close();
  }
  roundRect(x, y, w, h, rx, ry) {
    x = f(x); y = f(y); w = f(w); h = f(h);
    rx = Math.min(f(rx), f(w * f(0.5)));
    ry = Math.min(f(ry), f(h * f(0.5)));
    if (rx === 0 && ry === 0) return this.rect(x, y, w, h);
    const right = f(x + w), bottom = f(y + h), cpx = f(rx * KAPPA), cpy = f(ry * KAPPA);
    this.moveTo(x, f(y + ry));
    this.cubicTo(x, f(f(y + ry) - cpy), f(f(x + rx) - cpx), y, f(x + rx), y);
    this.lineTo(f(right - rx), y);
    this.cubicTo(f(f(right - rx) + cpx), y, right, f(f(y + ry) - cpy), right, f(y + ry));
    this.lineTo(right, f(bottom - ry));
    this.cubicTo(right, f(f(bottom - ry) + cpy), f(f(right - rx) + cpx), bottom, f(right - rx), bottom);
    this.lineTo(f(x + rx), bottom);
    this.cubicTo(f(f(x + rx) - cpx), bottom, x, f(f(bottom - ry) + cpy), x, f(bottom - ry));
    this.lineTo(x, f(y + ry));
    this.close();
  }
}

// plutovg_parse_number / plutosvg parse_float: single precision as it reads.
function parseNumber(s, st, allowUnit = false) {
  let i = st.i;
  let integer = 0, fraction = 0, exponent = 0, sign = 1, expsign = 1;
  if (s[i] === '+') i++;
  else if (s[i] === '-') { i++; sign = -1; }
  const num = (c) => c >= '0' && c <= '9';
  if (i >= s.length || (s[i] !== '.' && !num(s[i]))) return null;
  while (i < s.length && num(s[i])) integer = f(f(f(10) * integer) + (s.charCodeAt(i++) - 48));
  if (s[i] === '.') {
    i++;
    if (!num(s[i])) return null;
    let divisor = 1;
    while (i < s.length && num(s[i])) {
      fraction = f(f(f(10) * fraction) + (s.charCodeAt(i++) - 48));
      divisor = f(divisor * 10);
    }
    fraction = f(fraction / divisor);
  }
  if ((s[i] === 'e' || s[i] === 'E') && !(allowUnit && (s[i + 1] === 'x' || s[i + 1] === 'm'))) {
    i++;
    if (s[i] === '+') i++;
    else if (s[i] === '-') { i++; expsign = -1; }
    if (!num(s[i])) return null;
    while (i < s.length && num(s[i])) exponent = f(f(10 * exponent) + (s.charCodeAt(i++) - 48));
  }
  st.i = i;
  let n = f(sign * f(integer + fraction));
  if (exponent) n = f(n * f(Math.pow(10, expsign * exponent)));
  // A number that overflows single precision is refused here: the C code
  // would carry an infinity on and leave NaN coordinates to the rasteriser,
  // and the port draws no such icon (the page falls back and says so).
  return Number.isFinite(n) ? n : null;
}

// plutosvg's parse_length_value: a number and its unit, as px at 96 dpi in
// single precision. A percentage (resolved against the viewport there) is
// not ported: 'percent' is returned and the icon is refused.
const DPI = f(96);
function parseLength(text) {
  const s = text.trim();
  const st = { i: 0 };
  const v = parseNumber(s, st, true);
  if (v === null) return null;
  const unit = s.slice(st.i);
  const scaled = { '': v, px: v, pc: f(f(v * DPI) / f(6)), pt: f(f(v * DPI) / f(72)), in: f(v * DPI), cm: f(f(v * DPI) / f(2.54)), mm: f(f(v * DPI) / f(25.4)) };
  if (unit === '%') return 'percent';
  return Object.hasOwn(scaled, unit) && Number.isFinite(scaled[unit]) ? scaled[unit] : null;
}
const isWs = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r';
function skipWs(s, st) {
  while (st.i < s.length && isWs(s[st.i])) st.i++;
}
function skipWsComma(s, st) {
  skipWs(s, st);
  if (s[st.i] === ',') {
    st.i++;
    skipWs(s, st);
  }
}

// plutovg_path_parse
export function parsePath(d, path = new Path()) {
  const st = { i: 0 };
  const v = [0, 0, 0, 0, 0, 0], flags = [0, 0];
  let sx = 0, sy = 0, cx = 0, cy = 0, lcx = 0, lcy = 0, cmd = '', last = '';
  const coords = (off, n) => {
    for (let k = 0; k < n; k++) {
      const x = parseNumber(d, st);
      if (x === null) return false;
      v[off + k] = x;
      skipWsComma(d, st);
    }
    return true;
  };
  const flag = (k) => {
    if (d[st.i] === '0') flags[k] = 0;
    else if (d[st.i] === '1') flags[k] = 1;
    else return false;
    st.i++;
    skipWsComma(d, st);
    return true;
  };
  skipWs(d, st);
  while (st.i < d.length) {
    if (/[A-Za-z]/.test(d[st.i])) {
      cmd = d[st.i++];
      skipWs(d, st);
    }
    if (!last && cmd !== 'M' && cmd !== 'm') return null;
    if (cmd === 'M' || cmd === 'm') {
      if (!coords(0, 2)) return null;
      if (cmd === 'm') { v[0] = f(v[0] + cx); v[1] = f(v[1] + cy); }
      path.moveTo(v[0], v[1]);
      cx = sx = v[0]; cy = sy = v[1];
      cmd = cmd === 'm' ? 'l' : 'L';
    } else if (cmd === 'L' || cmd === 'l') {
      if (!coords(0, 2)) return null;
      if (cmd === 'l') { v[0] = f(v[0] + cx); v[1] = f(v[1] + cy); }
      path.lineTo(v[0], v[1]);
      cx = v[0]; cy = v[1];
    } else if (cmd === 'H' || cmd === 'h') {
      if (!coords(0, 1)) return null;
      if (cmd === 'h') v[0] = f(v[0] + cx);
      path.lineTo(v[0], cy);
      cx = v[0];
    } else if (cmd === 'V' || cmd === 'v') {
      if (!coords(1, 1)) return null;
      if (cmd === 'v') v[1] = f(v[1] + cy);
      path.lineTo(cx, v[1]);
      cy = v[1];
    } else if (cmd === 'Q' || cmd === 'q') {
      if (!coords(0, 4)) return null;
      if (cmd === 'q') { v[0] = f(v[0] + cx); v[1] = f(v[1] + cy); v[2] = f(v[2] + cx); v[3] = f(v[3] + cy); }
      path.quadTo(v[0], v[1], v[2], v[3]);
      lcx = v[0]; lcy = v[1]; cx = v[2]; cy = v[3];
    } else if (cmd === 'C' || cmd === 'c') {
      if (!coords(0, 6)) return null;
      if (cmd === 'c') for (let k = 0; k < 6; k++) v[k] = f(v[k] + (k % 2 ? cy : cx));
      path.cubicTo(v[0], v[1], v[2], v[3], v[4], v[5]);
      lcx = v[2]; lcy = v[3]; cx = v[4]; cy = v[5];
    } else if (cmd === 'T' || cmd === 't') {
      if (!'QqTt'.includes(last)) { v[0] = cx; v[1] = cy; } else { v[0] = f(f(2 * cx) - lcx); v[1] = f(f(2 * cy) - lcy); }
      if (!coords(2, 2)) return null;
      if (cmd === 't') { v[2] = f(v[2] + cx); v[3] = f(v[3] + cy); }
      path.quadTo(v[0], v[1], v[2], v[3]);
      lcx = v[0]; lcy = v[1]; cx = v[2]; cy = v[3];
    } else if (cmd === 'S' || cmd === 's') {
      if (!'CcSs'.includes(last)) { v[0] = cx; v[1] = cy; } else { v[0] = f(f(2 * cx) - lcx); v[1] = f(f(2 * cy) - lcy); }
      if (!coords(2, 4)) return null;
      if (cmd === 's') for (let k = 2; k < 6; k++) v[k] = f(v[k] + (k % 2 ? cy : cx));
      path.cubicTo(v[0], v[1], v[2], v[3], v[4], v[5]);
      lcx = v[2]; lcy = v[3]; cx = v[4]; cy = v[5];
    } else if (cmd === 'A' || cmd === 'a') {
      if (!coords(0, 3) || !flag(0) || !flag(1) || !coords(3, 2)) return null;
      if (cmd === 'a') { v[3] = f(v[3] + cx); v[4] = f(v[4] + cy); }
      path.arcTo(v[0], v[1], DEG2RAD(v[2]), flags[0], flags[1], v[3], v[4]);
      cx = v[3]; cy = v[4];
    } else if (cmd === 'Z' || cmd === 'z') {
      if (last === 'Z' || last === 'z') return null;
      path.close();
      cx = sx; cy = sy;
    } else return null;
    last = cmd;
  }
  return path;
}

// ---------------------------------------------------------------- FreeType math

const ANGLE_PI = 180 * 65536;
const ANGLE_2PI = ANGLE_PI * 2;
const ANGLE_PI2 = ANGLE_PI / 2;
const ANGLE_PI4 = ANGLE_PI / 4;
const B = BigInt;
const abs = Math.abs;
// C's / on longs: truncation
const idiv = (a, b) => Math.trunc(a / b);
const sar = (x, n) => Math.floor(x / 2 ** n); // >> on a long

function mulFix(a, b) {
  let s = 1;
  if (a < 0) { a = -a; s = -s; }
  if (b < 0) { b = -b; s = -s; }
  const c = Number((B(a) * B(b) + 0x8000n) >> 16n);
  return s > 0 ? c : -c;
}
function mulDiv(a, b, c) {
  let s = 1;
  if (a < 0) { a = -a; s = -s; }
  if (b < 0) { b = -b; s = -s; }
  if (c < 0) { c = -c; s = -s; }
  const d = c > 0 ? Number((B(a) * B(b) + B(c >> 1)) / B(c)) : 0x7fffffff;
  return s > 0 ? d : -d;
}
function divFix(a, b) {
  let s = 1;
  if (a < 0) { a = -a; s = -s; }
  if (b < 0) { b = -b; s = -s; }
  const q = b > 0 ? Number(((B(a) << 16n) + B(sar(b, 1))) / B(b)) : 0x7fffffff;
  return s < 0 ? -q : q;
}
const TRIG_SCALE = 0xdbd95b16n;
const ARCTAN = [1740967, 919879, 466945, 234379, 117304, 58666, 29335, 14668, 7334, 3667, 1833, 917, 458, 229, 115, 57, 29, 14, 7, 4, 2, 1];
function downscale(val) {
  const s = val;
  val = abs(val);
  val = Number((B(val) * TRIG_SCALE + 0x100000000n) >> 32n);
  return s >= 0 ? val : -val;
}
const msb = (x) => 31 - Math.clz32(x);
function prenorm(v) {
  let shift = msb(abs(v.x) | abs(v.y));
  if (shift <= 29) {
    shift = 29 - shift;
    v.x = v.x * 2 ** shift;
    v.y = v.y * 2 ** shift;
  } else {
    shift -= 29;
    v.x = sar(v.x, shift);
    v.y = sar(v.y, shift);
    shift = -shift;
  }
  return shift;
}
function pseudoRotate(v, theta) {
  let x = v.x, y = v.y, t;
  while (theta < -ANGLE_PI4) { t = y; y = -x; x = t; theta += ANGLE_PI2; }
  while (theta > ANGLE_PI4) { t = -y; y = x; x = t; theta -= ANGLE_PI2; }
  for (let i = 1, b = 1; i < 23; b *= 2, i++) {
    const v1 = sar(y + b, i), v2 = sar(x + b, i);
    if (theta < 0) { t = x + v1; y = y - v2; x = t; theta += ARCTAN[i - 1]; }
    else { t = x - v1; y = y + v2; x = t; theta -= ARCTAN[i - 1]; }
  }
  v.x = x;
  v.y = y;
}
function pseudoPolarize(v) {
  let theta, x = v.x, y = v.y, t;
  if (y > x) {
    if (y > -x) { theta = ANGLE_PI2; t = y; y = -x; x = t; }
    else { theta = y > 0 ? ANGLE_PI : -ANGLE_PI; x = -x; y = -y; }
  } else if (y < -x) { theta = -ANGLE_PI2; t = -y; y = x; x = t; }
  else theta = 0;
  for (let i = 1, b = 1; i < 23; b *= 2, i++) {
    const v1 = sar(y + b, i), v2 = sar(x + b, i);
    if (y > 0) { t = x + v1; y = y - v2; x = t; theta += ARCTAN[i - 1]; }
    else { t = x - v1; y = y + v2; x = t; theta -= ARCTAN[i - 1]; }
  }
  const pad = (z) => (z + 16) & ~31;
  theta = theta >= 0 ? pad(theta) : -pad(-theta);
  v.x = x;
  v.y = theta;
}
function ftCos(angle) {
  const v = { x: Number(TRIG_SCALE >> 8n), y: 0 };
  pseudoRotate(v, angle);
  return sar(v.x + 0x80, 8);
}
const ftSin = (angle) => ftCos(ANGLE_PI2 - angle);
function ftTan(angle) {
  const v = { x: Number(TRIG_SCALE >> 8n), y: 0 };
  pseudoRotate(v, angle);
  return divFix(v.y, v.x);
}
function atan2(dx, dy) {
  if (dx === 0 && dy === 0) return 0;
  const v = { x: dx, y: dy };
  prenorm(v);
  pseudoPolarize(v);
  return v.y;
}
function vectorUnit(angle) {
  const v = { x: Number(TRIG_SCALE >> 8n), y: 0 };
  pseudoRotate(v, angle);
  return { x: sar(v.x + 0x80, 8), y: sar(v.y + 0x80, 8) };
}
function vectorRotate(vec, angle) {
  const v = { x: vec.x, y: vec.y };
  if (v.x === 0 && v.y === 0) return;
  let shift = prenorm(v);
  pseudoRotate(v, angle);
  v.x = downscale(v.x);
  v.y = downscale(v.y);
  if (shift > 0) {
    const half = 2 ** (shift - 1);
    vec.x = sar(v.x + half - (v.x < 0 ? 1 : 0), shift);
    vec.y = sar(v.y + half - (v.y < 0 ? 1 : 0), shift);
  } else {
    shift = -shift;
    vec.x = v.x * 2 ** shift;
    vec.y = v.y * 2 ** shift;
  }
}
function vectorLength(vec) {
  const v = { x: vec.x, y: vec.y };
  if (v.x === 0) return abs(v.y);
  if (v.y === 0) return abs(v.x);
  const shift = prenorm(v);
  pseudoPolarize(v);
  v.x = downscale(v.x);
  if (shift > 0) return sar(v.x + 2 ** (shift - 1), shift);
  return (v.x * 2 ** -shift) >>> 0;
}
function fromPolar(length, angle) {
  const v = { x: length, y: 0 };
  vectorRotate(v, angle);
  return v;
}
function angleDiff(a1, a2) {
  let d = a2 - a1;
  while (d <= -ANGLE_PI) d += ANGLE_2PI;
  while (d > ANGLE_PI) d -= ANGLE_2PI;
  return d;
}

// ---------------------------------------------------------------- stroker

const TAG_ON = 1, TAG_CUBIC = 2, TAG_BEGIN = 4, TAG_END = 8;
const SMALL_CUBIC = idiv(ANGLE_PI, 8);
const isSmall = (x) => x > -2 && x < 2;
const sideToRotate = (s) => ANGLE_PI2 - s * ANGLE_PI;
const CAP_BUTT = 0, CAP_ROUND = 1, CAP_SQUARE = 2;
const JOIN_ROUND = 0, JOIN_BEVEL = 1, JOIN_MITER_VARIABLE = 2, JOIN_MITER_FIXED = 3;

class Border {
  constructor() {
    this.pts = [];
    this.tags = [];
    this.start = -1;
    this.movable = false;
    this.valid = false;
  }
  get n() {
    return this.pts.length;
  }
  close(reverse) {
    const start = this.start;
    let count = this.n;
    if (count <= start + 1) {
      this.pts.length = start;
      this.tags.length = start;
    } else {
      count--;
      this.pts[start] = this.pts[count];
      this.tags[start] = this.tags[count];
      this.pts.length = count;
      this.tags.length = count;
      if (reverse) {
        for (let a = start + 1, b = count - 1; a < b; a++, b--) {
          [this.pts[a], this.pts[b]] = [this.pts[b], this.pts[a]];
          [this.tags[a], this.tags[b]] = [this.tags[b], this.tags[a]];
        }
      }
      this.tags[start] |= TAG_BEGIN;
      this.tags[count - 1] |= TAG_END;
    }
    this.start = -1;
    this.movable = false;
  }
  lineTo(to, movable) {
    spend();
    if (this.movable) this.pts[this.n - 1] = { x: to.x, y: to.y };
    else {
      if (this.n > this.start && isSmall(this.pts[this.n - 1].x - to.x) && isSmall(this.pts[this.n - 1].y - to.y)) return;
      this.pts.push({ x: to.x, y: to.y });
      this.tags.push(TAG_ON);
    }
    this.movable = movable;
  }
  cubicTo(c1, c2, to) {
    spend(3);
    this.pts.push({ x: c1.x, y: c1.y }, { x: c2.x, y: c2.y }, { x: to.x, y: to.y });
    this.tags.push(TAG_CUBIC, TAG_CUBIC, TAG_ON);
    this.movable = false;
  }
  arcTo(center, radius, angleStart, angleDiffv) {
    let arcs = 1;
    while (angleDiffv > ANGLE_PI2 * arcs || -angleDiffv > ANGLE_PI2 * arcs) arcs++;
    let coef = ftTan(idiv(angleDiffv, 4 * arcs));
    coef += idiv(coef, 3);
    const a0 = fromPolar(radius, angleStart);
    const a1 = { x: mulFix(-a0.y, coef), y: mulFix(a0.x, coef) };
    a0.x += center.x;
    a0.y += center.y;
    a1.x += a0.x;
    a1.y += a0.y;
    for (let i = 1; i <= arcs; i++) {
      spend();
      const a3 = fromPolar(radius, angleStart + idiv(i * angleDiffv, arcs));
      const a2 = { x: mulFix(a3.y, coef), y: mulFix(-a3.x, coef) };
      a3.x += center.x;
      a3.y += center.y;
      a2.x += a3.x;
      a2.y += a3.y;
      this.cubicTo(a1, a2, a3);
      a1.x = a3.x - a2.x + a3.x;
      a1.y = a3.y - a2.y + a3.y;
    }
  }
  moveTo(to) {
    if (this.start >= 0) this.close(false);
    this.start = this.n;
    this.movable = false;
    this.lineTo(to, false);
  }
  counts() {
    let inContour = 0, points = 0, contours = 0;
    for (const t of this.tags) {
      if (t & TAG_BEGIN) {
        if (inContour) return [0, 0];
        inContour = 1;
      } else if (!inContour) return [0, 0];
      if (t & TAG_END) {
        inContour = 0;
        contours++;
      }
      points++;
    }
    if (inContour) return [0, 0];
    this.valid = true;
    return [points, contours];
  }
}

class Stroker {
  constructor(radius, cap, join, miter) {
    this.radius = radius;
    this.lineCap = cap;
    this.lineJoin = join;
    this.lineJoinSaved = join;
    this.miterLimit = miter < 0x10000 ? 0x10000 : miter;
    this.borders = [new Border(), new Border()];
    this.angleIn = 0;
    this.angleOut = 0;
    this.center = { x: 0, y: 0 };
    this.lineLength = 0;
    this.firstPoint = true;
  }
  arcto(side) {
    const rotate = sideToRotate(side);
    let total = angleDiff(this.angleIn, this.angleOut);
    if (total === ANGLE_PI) total = -rotate * 2;
    const border = this.borders[side];
    border.arcTo(this.center, this.radius, this.angleIn + rotate, total);
    border.movable = false;
  }
  cap(angle, side) {
    if (this.lineCap === CAP_ROUND) {
      this.angleIn = angle;
      this.angleOut = angle + ANGLE_PI;
      this.arcto(side);
      return;
    }
    const middle = fromPolar(this.radius, angle);
    const delta = { x: side ? middle.y : -middle.y, y: side ? -middle.x : middle.x };
    if (this.lineCap === CAP_SQUARE) {
      middle.x += this.center.x;
      middle.y += this.center.y;
    } else {
      middle.x = this.center.x;
      middle.y = this.center.y;
    }
    delta.x += middle.x;
    delta.y += middle.y;
    const border = this.borders[side];
    border.lineTo(delta, false);
    delta.x = middle.x - delta.x + middle.x;
    delta.y = middle.y - delta.y + middle.y;
    border.lineTo(delta, false);
  }
  inside(side, lineLength) {
    const border = this.borders[side];
    const rotate = sideToRotate(side);
    const theta = idiv(angleDiff(this.angleIn, this.angleOut), 2);
    let intersect, sigma = { x: 0, y: 0 }, delta;
    if (!border.movable || lineLength === 0 || theta > 0x59c000 || theta < -0x59c000) intersect = false;
    else {
      sigma = vectorUnit(theta);
      const minLength = abs(mulDiv(this.radius, sigma.y, sigma.x));
      intersect = Boolean(minLength && this.lineLength >= minLength && lineLength >= minLength);
    }
    if (!intersect) {
      delta = fromPolar(this.radius, this.angleOut + rotate);
      delta.x += this.center.x;
      delta.y += this.center.y;
      border.movable = false;
    } else {
      const phi = this.angleIn + theta + rotate;
      const length = divFix(this.radius, sigma.x);
      delta = fromPolar(length, phi);
      delta.x += this.center.x;
      delta.y += this.center.y;
    }
    border.lineTo(delta, false);
  }
  outside(side, lineLength) {
    const border = this.borders[side];
    if (this.lineJoin === JOIN_ROUND) return this.arcto(side);
    const radius = this.radius;
    let sigma = { x: 0, y: 0 }, theta = 0, phi = 0;
    const rotate = sideToRotate(side);
    let bevel = this.lineJoin === JOIN_BEVEL;
    const fixedBevel = this.lineJoin !== JOIN_MITER_VARIABLE;
    if (!bevel) {
      theta = idiv(angleDiff(this.angleIn, this.angleOut), 2);
      if (theta === ANGLE_PI2) theta = -rotate;
      phi = this.angleIn + theta + rotate;
      sigma = fromPolar(this.miterLimit, theta);
      if (sigma.x < 0x10000 && (fixedBevel || abs(theta) > 57)) bevel = true;
    }
    if (bevel) {
      if (fixedBevel) {
        const delta = fromPolar(radius, this.angleOut + rotate);
        delta.x += this.center.x;
        delta.y += this.center.y;
        border.movable = false;
        border.lineTo(delta, false);
      } else {
        const middle = fromPolar(mulFix(radius, this.miterLimit), phi);
        const coef = divFix(0x10000 - sigma.x, sigma.y);
        const delta = { x: mulFix(middle.y, coef), y: mulFix(-middle.x, coef) };
        middle.x += this.center.x;
        middle.y += this.center.y;
        delta.x += middle.x;
        delta.y += middle.y;
        border.lineTo(delta, false);
        delta.x = middle.x - delta.x + middle.x;
        delta.y = middle.y - delta.y + middle.y;
        border.lineTo(delta, false);
        if (lineLength === 0) {
          const d2 = fromPolar(radius, this.angleOut + rotate);
          d2.x += this.center.x;
          d2.y += this.center.y;
          border.lineTo(d2, false);
        }
      }
    } else {
      const length = mulDiv(this.radius, this.miterLimit, sigma.x);
      const delta = fromPolar(length, phi);
      delta.x += this.center.x;
      delta.y += this.center.y;
      border.lineTo(delta, false);
      if (lineLength === 0) {
        const d2 = fromPolar(this.radius, this.angleOut + rotate);
        d2.x += this.center.x;
        d2.y += this.center.y;
        border.lineTo(d2, false);
      }
    }
  }
  processCorner(lineLength) {
    const turn = angleDiff(this.angleIn, this.angleOut);
    if (turn === 0) return;
    const inside = turn < 0 ? 1 : 0;
    this.inside(inside, lineLength);
    this.outside(1 - inside, lineLength);
  }
  subpathStart(startAngle, lineLength) {
    const delta = fromPolar(this.radius, startAngle + ANGLE_PI2);
    this.borders[0].moveTo({ x: this.center.x + delta.x, y: this.center.y + delta.y });
    this.borders[1].moveTo({ x: this.center.x - delta.x, y: this.center.y - delta.y });
    this.subpathAngle = startAngle;
    this.firstPoint = false;
    this.subpathLineLength = lineLength;
  }
  lineTo(to) {
    let delta = { x: to.x - this.center.x, y: to.y - this.center.y };
    if (delta.x === 0 && delta.y === 0) return;
    const lineLength = vectorLength(delta);
    const angle = atan2(delta.x, delta.y);
    delta = fromPolar(this.radius, angle + ANGLE_PI2);
    if (this.firstPoint) this.subpathStart(angle, lineLength);
    else {
      this.angleOut = angle;
      this.processCorner(lineLength);
    }
    for (let side = 1, k = 0; side >= 0; side--, k++) {
      this.borders[k].lineTo({ x: to.x + delta.x, y: to.y + delta.y }, true);
      delta = { x: -delta.x, y: -delta.y };
    }
    this.angleIn = angle;
    this.center = { x: to.x, y: to.y };
    this.lineLength = lineLength;
  }
  cubicTo(c1, c2, to) {
    if (isSmall(this.center.x - c1.x) && isSmall(this.center.y - c1.y) && isSmall(c1.x - c2.x) && isSmall(c1.y - c2.y) && isSmall(c2.x - to.x) && isSmall(c2.y - to.y)) {
      this.center = { x: to.x, y: to.y };
      return;
    }
    const stack = new Array(37);
    for (let i = 0; i < 37; i++) stack[i] = { x: 0, y: 0 };
    let arc = 0;
    const limit = 32;
    let firstArc = true;
    const set = (i, p) => { stack[i].x = p.x; stack[i].y = p.y; };
    set(0, to); set(1, c2); set(2, c1); set(3, this.center);
    while (arc >= 0) {
      // A split of the stroker costs several of the rest (angles, polar
      // points, two border curves): it counts for 16.
      spend(16);
      const ang = { in: this.angleIn, mid: this.angleIn, out: this.angleIn };
      if (arc < limit && !cubicSmallEnough(stack, arc, ang)) {
        if (this.firstPoint) this.angleIn = ang.in;
        cubicSplit(stack, arc);
        arc += 3;
        continue;
      }
      if (firstArc) {
        firstArc = false;
        if (this.firstPoint) this.subpathStart(ang.in, 0);
        else {
          this.angleOut = ang.in;
          this.processCorner(0);
        }
      } else if (abs(angleDiff(this.angleIn, ang.in)) > idiv(SMALL_CUBIC, 4)) {
        this.center = { x: stack[arc + 3].x, y: stack[arc + 3].y };
        this.angleOut = ang.in;
        this.lineJoin = JOIN_ROUND;
        this.processCorner(0);
        this.lineJoin = this.lineJoinSaved;
      }
      const theta1 = idiv(angleDiff(ang.in, ang.mid), 2);
      const theta2 = idiv(angleDiff(ang.mid, ang.out), 2);
      const phi1 = angleMean(ang.in, ang.mid);
      const phi2 = angleMean(ang.mid, ang.out);
      const length1 = divFix(this.radius, ftCos(theta1));
      const length2 = divFix(this.radius, ftCos(theta2));
      let alpha0 = 0;
      if (this.handleWide) alpha0 = atan2(stack[arc].x - stack[arc + 3].x, stack[arc].y - stack[arc + 3].y);
      for (let side = 0; side <= 1; side++) {
        const border = this.borders[side];
        const rotate = sideToRotate(side);
        const ctrl1 = fromPolar(length1, phi1 + rotate);
        ctrl1.x += stack[arc + 2].x;
        ctrl1.y += stack[arc + 2].y;
        const ctrl2 = fromPolar(length2, phi2 + rotate);
        ctrl2.x += stack[arc + 1].x;
        ctrl2.y += stack[arc + 1].y;
        const end = fromPolar(this.radius, ang.out + rotate);
        end.x += stack[arc].x;
        end.y += stack[arc].y;
        if (this.handleWide) {
          const start = border.pts[border.n - 1];
          const alpha1 = atan2(end.x - start.x, end.y - start.y);
          if (abs(angleDiff(alpha0, alpha1)) > ANGLE_PI / 2) {
            const beta = atan2(stack[arc + 3].x - start.x, stack[arc + 3].y - start.y);
            const gamma = atan2(stack[arc].x - end.x, stack[arc].y - end.y);
            const blen = vectorLength({ x: end.x - start.x, y: end.y - start.y });
            const sinA = abs(ftSin(alpha1 - gamma));
            const sinB = abs(ftSin(beta - gamma));
            const alen = mulDiv(blen, sinA, sinB);
            const delta = fromPolar(alen, beta);
            delta.x += start.x;
            delta.y += start.y;
            const st = { x: start.x, y: start.y };
            border.movable = false;
            border.lineTo(delta, false);
            border.lineTo(end, false);
            border.cubicTo(ctrl2, ctrl1, st);
            border.lineTo(end, false);
            continue;
          }
        }
        border.cubicTo(ctrl1, ctrl2, end);
      }
      arc -= 3;
      this.angleIn = ang.out;
    }
    this.center = { x: to.x, y: to.y };
    this.lineLength = 0;
  }
  beginSubPath(to, open) {
    this.firstPoint = true;
    this.center = { x: to.x, y: to.y };
    this.subpathOpen = open;
    this.handleWide = this.lineJoin !== JOIN_ROUND || (open && this.lineCap === CAP_BUTT);
    this.subpathStartPt = { x: to.x, y: to.y };
    this.angleIn = 0;
  }
  addReverseLeft(open) {
    const right = this.borders[0], left = this.borders[1];
    const newPoints = left.n - left.start;
    if (newPoints > 0) {
      for (let i = left.n - 1; i >= left.start; i--) {
        right.pts.push(left.pts[i]);
        let tag = left.tags[i];
        if (open) tag &= ~(TAG_BEGIN | TAG_END);
        else {
          const t = tag & (TAG_BEGIN | TAG_END);
          if (t === TAG_BEGIN || t === TAG_END) tag ^= TAG_BEGIN | TAG_END;
        }
        right.tags.push(tag);
      }
      left.pts.length = left.start;
      left.tags.length = left.start;
      right.movable = false;
      left.movable = false;
    }
  }
  endSubPath() {
    if (this.subpathOpen) {
      const right = this.borders[0];
      this.cap(this.angleIn, 0);
      this.addReverseLeft(true);
      this.center = { ...this.subpathStartPt };
      this.cap(this.subpathAngle + ANGLE_PI, 0);
      right.close(false);
    } else {
      if (this.center.x !== this.subpathStartPt.x || this.center.y !== this.subpathStartPt.y) this.lineTo({ ...this.subpathStartPt });
      this.angleOut = this.subpathAngle;
      const turn = angleDiff(this.angleIn, this.angleOut);
      if (turn !== 0) {
        const inside = turn < 0 ? 1 : 0;
        this.inside(inside, this.subpathLineLength);
        this.outside(1 - inside, this.subpathLineLength);
      }
      this.borders[0].close(false);
      this.borders[1].close(true);
    }
  }
  // PVG_FT_Stroker_ParseOutline for an outline of lines and cubics.
  parse(outline) {
    let first = 0;
    for (let n = 0; n < outline.contours.length; n++) {
      const last = outline.contours[n];
      if (last <= first) {
        first = last + 1;
        continue;
      }
      const start = outline.points[first];
      this.beginSubPath(start, outline.open[n]);
      let p = first;
      let closed = false;
      while (p < last) {
        p++;
        const tag = outline.tags[p] & 3;
        if (tag === 1) this.lineTo(outline.points[p]);
        else {
          const v1 = outline.points[p], v2 = outline.points[p + 1];
          p += 2;
          if (p <= last) this.cubicTo(v1, v2, outline.points[p]);
          else {
            this.cubicTo(v1, v2, start);
            closed = true;
            break;
          }
        }
      }
      void closed;
      if (this.firstPoint) {
        this.subpathOpen = true;
        this.subpathStart(0, 0);
      }
      this.endSubPath();
      first = last + 1;
    }
  }
  // PVG_FT_Stroker_Export: the left border, then the right one.
  export() {
    const out = { points: [], tags: [], contours: [], open: [] };
    const counts = [this.borders[0].counts(), this.borders[1].counts()];
    void counts;
    for (const k of [0, 1]) {
      const b = this.borders[k];
      if (!b.valid) continue;
      for (let i = 0; i < b.n; i++) {
        out.points.push(b.pts[i]);
        const t = b.tags[i];
        out.tags.push(t & TAG_ON ? 1 : t & TAG_CUBIC ? 2 : 0);
        if (t & TAG_END) out.contours.push(out.points.length - 1);
      }
    }
    return out;
  }
}

const angleMean = (a1, a2) => a1 + idiv(angleDiff(a1, a2), 2);

function cubicSplit(s, i) {
  for (const k of ['x', 'y']) {
    s[i + 6][k] = s[i + 3][k];
    let a = s[i][k] + s[i + 1][k];
    const b = s[i + 1][k] + s[i + 2][k];
    let c = s[i + 2][k] + s[i + 3][k];
    s[i + 5][k] = sar(c, 1);
    c += b;
    s[i + 4][k] = sar(c, 2);
    s[i + 1][k] = sar(a, 1);
    a += b;
    s[i + 2][k] = sar(a, 2);
    s[i + 3][k] = sar(a + c, 3);
  }
}

function cubicSmallEnough(s, i, ang) {
  const d1 = { x: s[i + 2].x - s[i + 3].x, y: s[i + 2].y - s[i + 3].y };
  const d2 = { x: s[i + 1].x - s[i + 2].x, y: s[i + 1].y - s[i + 2].y };
  const d3 = { x: s[i].x - s[i + 1].x, y: s[i].y - s[i + 1].y };
  const c1 = isSmall(d1.x) && isSmall(d1.y), c2 = isSmall(d2.x) && isSmall(d2.y), c3 = isSmall(d3.x) && isSmall(d3.y);
  if (c1) {
    if (c2) {
      if (!c3) ang.in = ang.mid = ang.out = atan2(d3.x, d3.y);
    } else if (c3) ang.in = ang.mid = ang.out = atan2(d2.x, d2.y);
    else {
      ang.in = ang.mid = atan2(d2.x, d2.y);
      ang.out = atan2(d3.x, d3.y);
    }
  } else if (c2) {
    if (c3) ang.in = ang.mid = ang.out = atan2(d1.x, d1.y);
    else {
      ang.in = atan2(d1.x, d1.y);
      ang.out = atan2(d3.x, d3.y);
      ang.mid = angleMean(ang.in, ang.out);
    }
  } else if (c3) {
    ang.in = atan2(d1.x, d1.y);
    ang.mid = ang.out = atan2(d2.x, d2.y);
  } else {
    ang.in = atan2(d1.x, d1.y);
    ang.mid = atan2(d2.x, d2.y);
    ang.out = atan2(d3.x, d3.y);
  }
  return abs(angleDiff(ang.in, ang.mid)) < SMALL_CUBIC && abs(angleDiff(ang.mid, ang.out)) < SMALL_CUBIC;
}

// ---------------------------------------------------------------- outlines

const FT_COORD = (x) => roundf(f(x * 64));

// ft_outline_convert: the path mapped by the matrix into 26.6 points.
function toOutline(path, m) {
  const o = { points: [], tags: [], contours: [], open: [] };
  const push = (x, y, tag) => {
    spend();
    if (!(Math.abs(x) <= MAX_COORD && Math.abs(y) <= MAX_COORD)) throw new Error('outline out of range');
    o.points.push({ x: FT_COORD(x), y: FT_COORD(y) });
    o.tags.push(tag);
  };
  for (const c of path.cmds) {
    if (c[0] === MOVE) {
      const [x, y] = map(m, c[1], c[2]);
      if (o.points.length) o.contours.push(o.points.length - 1);
      o.open[o.contours.length] = 1;
      push(x, y, 1);
    } else if (c[0] === LINE) {
      const [x, y] = map(m, c[1], c[2]);
      push(x, y, 1);
    } else if (c[0] === CUBIC) {
      const p1 = map(m, c[1], c[2]), p2 = map(m, c[3], c[4]), p3 = map(m, c[5], c[6]);
      push(p1[0], p1[1], 2);
      push(p2[0], p2[1], 2);
      push(p3[0], p3[1], 1);
    } else {
      o.open[o.contours.length] = 0;
      const index = o.contours.length ? o.contours[o.contours.length - 1] + 1 : 0;
      if (index === o.points.length) continue;
      o.points.push({ ...o.points[index] });
      o.tags.push(1);
    }
  }
  if (o.points.length) o.contours.push(o.points.length - 1);
  return o;
}

export function strokeOutline(path, m, style) {
  // float products, summed in float, then the double sqrt (as C does it)
  const sx = Math.sqrt(f(f(m.a * m.a) + f(m.b * m.b)));
  const sy = Math.sqrt(f(f(m.c * m.c) + f(m.d * m.d)));
  const sc = Math.hypot(sx, sy) / SQRT2;
  const width = style.width * sc;
  const radius = Math.trunc(width * 0.5 * 64);
  const miter = Math.trunc(style.miter * 65536);
  const cap = style.cap === 'round' ? CAP_ROUND : style.cap === 'square' ? CAP_SQUARE : CAP_BUTT;
  const join = style.join === 'round' ? JOIN_ROUND : style.join === 'bevel' ? JOIN_BEVEL : JOIN_MITER_FIXED;
  const st = new Stroker(radius, cap, join, miter);
  st.parse(toOutline(path, m));
  return st.export();
}

// ---------------------------------------------------------------- gray rasteriser

const PIXEL_BITS = 8, ONE_PIXEL = 256;
const TRUNC = (x) => sar(x, PIXEL_BITS);
const FRACT = (x) => x & (ONE_PIXEL - 1);
const UPSCALE = (x) => x * 4;
function divMod(a, b) {
  let q = Math.trunc(a / b), r = a - q * b;
  if (r < 0) { q--; r += b; }
  return [q, r];
}

// PVG_FT_Raster_Render for one outline over a w x h canvas: spans of
// { x, y, len, coverage } in the order the rasteriser emits them.
function rasterize(o, w, h, evenOdd) {
  const spans = [];
  if (!o.points.length || !o.contours.length) return spans;
  // Points are 26.6 fixed (BigInt or number): bounded, so the cell walks
  // below stay short whatever an icon asks for (a stroke may widen them).
  const lim = BigInt(MAX_COORD) * 64n;
  for (const q of o.points) {
    const x = BigInt(q.x), y = BigInt(q.y);
    if (x > lim || -x > lim || y > lim || -y > lim) throw new Error('outline out of range');
  }
  const ras = { cells: new Map() };
  // cbox
  let minx = o.points[0].x, maxx = minx, miny = o.points[0].y, maxy = miny;
  for (const p of o.points) {
    if (p.x < minx) minx = p.x;
    if (p.x > maxx) maxx = p.x;
    if (p.y < miny) miny = p.y;
    if (p.y > maxy) maxy = p.y;
  }
  ras.min_ex = sar(minx, 6);
  ras.min_ey = sar(miny, 6);
  ras.max_ex = sar(maxx + 63, 6);
  ras.max_ey = sar(maxy + 63, 6);
  const clip = { xMin: 0, yMin: 0, xMax: w, yMax: h };
  if (ras.max_ex <= clip.xMin || ras.min_ex >= clip.xMax || ras.max_ey <= clip.yMin || ras.min_ey >= clip.yMax) return spans;
  ras.clipping = 0;
  ras.clip_flags = 0;
  if (ras.min_ex < clip.xMin) { ras.min_ex = clip.xMin; ras.clipping = 1; }
  if (ras.min_ey < clip.yMin) { ras.min_ey = clip.yMin; ras.clipping = 1; }
  if (ras.max_ex > clip.xMax) { ras.max_ex = clip.xMax; ras.clipping = 1; }
  if (ras.max_ey > clip.yMax) { ras.max_ey = clip.yMax; ras.clipping = 1; }
  const cb = { xMin: (ras.min_ex - 1) * ONE_PIXEL, yMin: (ras.min_ey - 1) * ONE_PIXEL, xMax: (ras.max_ex + 1) * ONE_PIXEL, yMax: (ras.max_ey + 1) * ONE_PIXEL };
  ras.count_ex = ras.max_ex - ras.min_ex;
  ras.count_ey = ras.max_ey - ras.min_ey;
  ras.area = 0;
  ras.cover = 0;
  ras.invalid = 1;
  ras.ex = 0;
  ras.ey = 0;
  const rows = [];
  for (let i = 0; i < ras.count_ey; i++) rows.push([]);

  const findCell = () => {
    let x = ras.ex;
    if (x > ras.count_ex) x = ras.count_ex;
    const row = rows[ras.ey];
    let k = 0;
    while (k < row.length && row[k].x < x) k++;
    if (k < row.length && row[k].x === x) return row[k];
    const cell = { x, area: 0, cover: 0 };
    row.splice(k, 0, cell);
    return cell;
  };
  const recordCell = () => {
    if (ras.area || ras.cover) {
      const c = findCell();
      c.area += ras.area;
      c.cover += ras.cover;
    }
  };
  const setCell = (ex, ey) => {
    spend();
    ey -= ras.min_ey;
    if (ex > ras.max_ex) ex = ras.max_ex;
    ex -= ras.min_ex;
    if (ex < 0) ex = -1;
    if (ex !== ras.ex || ey !== ras.ey) {
      if (!ras.invalid) recordCell();
      ras.area = 0;
      ras.cover = 0;
      ras.ex = ex;
      ras.ey = ey;
    }
    ras.invalid = ey >>> 0 >= ras.count_ey >>> 0 || ex >= ras.count_ex ? 1 : 0;
    if (ey < 0) ras.invalid = 1;
  };
  const startCell = (ex, ey) => {
    if (ex > ras.max_ex) ex = ras.max_ex;
    if (ex < ras.min_ex) ex = ras.min_ex - 1;
    ras.area = 0;
    ras.cover = 0;
    ras.ex = ex - ras.min_ex;
    ras.ey = ey - ras.min_ey;
    ras.invalid = 0;
    setCell(ex, ey);
  };
  const renderScanline = (ey, x1, y1, x2, y2) => {
    let ex1 = TRUNC(x1);
    const ex2 = TRUNC(x2);
    if (y1 === y2) {
      setCell(ex2, ey);
      return;
    }
    let fx1 = FRACT(x1);
    const fx2 = FRACT(x2);
    if (ex1 !== ex2) {
      let dx = x2 - x1;
      const dy = y2 - y1;
      let p, first, incr;
      if (dx > 0) { p = (ONE_PIXEL - fx1) * dy; first = ONE_PIXEL; incr = 1; }
      else { p = fx1 * dy; first = 0; incr = -1; dx = -dx; }
      let [delta, mod] = divMod(p, dx);
      ras.area += (fx1 + first) * delta;
      ras.cover += delta;
      y1 += delta;
      ex1 += incr;
      setCell(ex1, ey);
      if (ex1 !== ex2) {
        const [lift, rem] = divMod(ONE_PIXEL * dy, dx);
        do {
          delta = lift;
          mod += rem;
          if (mod >= dx) { mod -= dx; delta++; }
          ras.area += ONE_PIXEL * delta;
          ras.cover += delta;
          y1 += delta;
          ex1 += incr;
          setCell(ex1, ey);
        } while (ex1 !== ex2);
      }
      fx1 = ONE_PIXEL - first;
    }
    const dy = y2 - y1;
    ras.area += (fx1 + fx2) * dy;
    ras.cover += dy;
  };
  const renderLine = (fromx, fromy, tox, toy) => {
    let ey1 = TRUNC(fromy);
    const ey2 = TRUNC(toy);
    if ((ey1 >= ras.max_ey && ey2 >= ras.max_ey) || (ey1 < ras.min_ey && ey2 < ras.min_ey)) return;
    const fy1 = FRACT(fromy), fy2 = FRACT(toy);
    if (ey1 === ey2) {
      renderScanline(ey1, fromx, fy1, tox, fy2);
      return;
    }
    let dx = tox - fromx, dy = toy - fromy;
    if (dx === 0) {
      const ex = TRUNC(fromx);
      const twoFx = FRACT(fromx) * 2;
      const first = dy > 0 ? ONE_PIXEL : 0;
      let delta = first - fy1;
      ras.area += twoFx * delta;
      ras.cover += delta;
      delta = first + first - ONE_PIXEL;
      const area = twoFx * delta;
      const maxEy1 = ras.count_ey + ras.min_ey;
      if (dy < 0) {
        if (ey1 > maxEy1) {
          ey1 = maxEy1 > ey2 ? maxEy1 : ey2;
          setCell(ex, ey1);
        } else {
          ey1--;
          setCell(ex, ey1);
        }
        while (ey1 > ey2 && ey1 >= ras.min_ey) {
          ras.area += area;
          ras.cover += delta;
          ey1--;
          setCell(ex, ey1);
        }
        if (ey1 !== ey2) {
          ey1 = ey2;
          setCell(ex, ey1);
        }
      } else {
        if (ey1 < ras.min_ey) {
          ey1 = ras.min_ey < ey2 ? ras.min_ey : ey2;
          setCell(ex, ey1);
        } else {
          ey1++;
          setCell(ex, ey1);
        }
        while (ey1 < ey2 && ey1 < maxEy1) {
          ras.area += area;
          ras.cover += delta;
          ey1++;
          setCell(ex, ey1);
        }
        if (ey1 !== ey2) {
          ey1 = ey2;
          setCell(ex, ey1);
        }
      }
      delta = fy2 - ONE_PIXEL + first;
      ras.area += twoFx * delta;
      ras.cover += delta;
      return;
    }
    let p, first, incr;
    if (dy > 0) { p = (ONE_PIXEL - fy1) * dx; first = ONE_PIXEL; incr = 1; }
    else { p = fy1 * dx; first = 0; incr = -1; dy = -dy; }
    let [delta, mod] = divMod(p, dy);
    let x = fromx + delta;
    renderScanline(ey1, fromx, fy1, x, first);
    ey1 += incr;
    setCell(TRUNC(x), ey1);
    if (ey1 !== ey2) {
      const [lift, rem] = divMod(ONE_PIXEL * dx, dy);
      do {
        delta = lift;
        mod += rem;
        if (mod >= dy) { mod -= dy; delta++; }
        const x2 = x + delta;
        renderScanline(ey1, x, ONE_PIXEL - first, x2, first);
        x = x2;
        ey1 += incr;
        setCell(TRUNC(x), ey1);
      } while (ey1 !== ey2);
    }
    renderScanline(ey1, x, ONE_PIXEL - first, tox, fy2);
  };
  const clipFlags = (x, y) => (x > cb.xMax ? 1 : 0) | (y > cb.yMax ? 2 : 0) | (x < cb.xMin ? 4 : 0) | (y < cb.yMin ? 8 : 0);
  const clipVFlags = (y) => (y > cb.yMax ? 2 : 0) | (y < cb.yMin ? 8 : 0);
  const vline = (x1, y1, x2, y2, f1, f2) => {
    f1 &= 10;
    f2 &= 10;
    if ((f1 | f2) === 0) return renderLine(x1, y1, x2, y2);
    if (f1 === f2) return;
    let tx1 = x1, ty1 = y1, tx2 = x2, ty2 = y2;
    if (f1 & 8) { tx1 = x1 + mulDiv(cb.yMin - y1, x2 - x1, y2 - y1); ty1 = cb.yMin; }
    if (f1 & 2) { tx1 = x1 + mulDiv(cb.yMax - y1, x2 - x1, y2 - y1); ty1 = cb.yMax; }
    if (f2 & 8) { tx2 = x1 + mulDiv(cb.yMin - y1, x2 - x1, y2 - y1); ty2 = cb.yMin; }
    if (f2 & 2) { tx2 = x1 + mulDiv(cb.yMax - y1, x2 - x1, y2 - y1); ty2 = cb.yMax; }
    renderLine(tx1, ty1, tx2, ty2);
  };
  const lineTo = (x2, y2) => {
    spend();
    if (!ras.clipping) renderLine(ras.x, ras.y, x2, y2);
    else {
      const f1 = ras.clip_flags, f2 = clipFlags(x2, y2);
      if ((f1 & 10) === (f2 & 10) && (f1 & 10) !== 0) {
        ras.clip_flags = f2;
        ras.x = x2;
        ras.y = y2;
        return;
      }
      const x1 = ras.x, y1 = ras.y, cx1 = cb.xMin, cx2 = cb.xMax;
      let y3, y4, f3, f4;
      switch (((f1 & 5) << 1) | (f2 & 5)) {
        case 0: vline(x1, y1, x2, y2, f1, f2); break;
        case 1: y3 = y1 + mulDiv(cx2 - x1, y2 - y1, x2 - x1); f3 = clipVFlags(y3); vline(x1, y1, cx2, y3, f1, f3); vline(cx2, y3, cx2, y2, f3, f2); break;
        case 2: y3 = y1 + mulDiv(cx2 - x1, y2 - y1, x2 - x1); f3 = clipVFlags(y3); vline(cx2, y1, cx2, y3, f1, f3); vline(cx2, y3, x2, y2, f3, f2); break;
        case 3: vline(cx2, y1, cx2, y2, f1, f2); break;
        case 4: y3 = y1 + mulDiv(cx1 - x1, y2 - y1, x2 - x1); f3 = clipVFlags(y3); vline(x1, y1, cx1, y3, f1, f3); vline(cx1, y3, cx1, y2, f3, f2); break;
        case 6: y3 = y1 + mulDiv(cx2 - x1, y2 - y1, x2 - x1); y4 = y1 + mulDiv(cx1 - x1, y2 - y1, x2 - x1); f3 = clipVFlags(y3); f4 = clipVFlags(y4); vline(cx2, y1, cx2, y3, f1, f3); vline(cx2, y3, cx1, y4, f3, f4); vline(cx1, y4, cx1, y2, f4, f2); break;
        case 8: y3 = y1 + mulDiv(cx1 - x1, y2 - y1, x2 - x1); f3 = clipVFlags(y3); vline(cx1, y1, cx1, y3, f1, f3); vline(cx1, y3, x2, y2, f3, f2); break;
        case 9: y3 = y1 + mulDiv(cx1 - x1, y2 - y1, x2 - x1); y4 = y1 + mulDiv(cx2 - x1, y2 - y1, x2 - x1); f3 = clipVFlags(y3); f4 = clipVFlags(y4); vline(cx1, y1, cx1, y3, f1, f3); vline(cx1, y3, cx2, y4, f3, f4); vline(cx2, y4, cx2, y2, f4, f2); break;
        case 12: vline(cx1, y1, cx1, y2, f1, f2); break;
        default: break;
      }
      ras.clip_flags = f2;
    }
    ras.x = x2;
    ras.y = y2;
  };
  const renderCubic = (c1, c2, to) => {
    const stack = [];
    for (let i = 0; i < 49; i++) stack.push({ x: 0, y: 0 });
    let arc = 0;
    const limit = 45;
    stack[0].x = UPSCALE(to.x); stack[0].y = UPSCALE(to.y);
    stack[1].x = UPSCALE(c2.x); stack[1].y = UPSCALE(c2.y);
    stack[2].x = UPSCALE(c1.x); stack[2].y = UPSCALE(c1.y);
    stack[3].x = ras.x; stack[3].y = ras.y;
    spend();
    const all = (cmp) => [0, 1, 2, 3].every((k) => cmp(TRUNC(stack[k].y)));
    if (all((t) => t >= ras.max_ey) || all((t) => t < ras.min_ey)) {
      if (ras.clipping) ras.clip_flags = clipFlags(stack[0].x, stack[0].y);
      ras.x = stack[0].x;
      ras.y = stack[0].y;
      return;
    }
    for (;;) {
      spend();
      let split = false;
      const a = stack[arc], b1 = stack[arc + 1], b2 = stack[arc + 2], a3 = stack[arc + 3];
      const dx = a3.x - a.x, dy = a3.y - a.y;
      const ax = abs(dx), ay = abs(dy);
      const L = ax > ay ? ax + ((3 * ay) >> 3) : ay + ((3 * ax) >> 3);
      if (L >= 1 << 23) split = true;
      else {
        const sLimit = L * Math.trunc(ONE_PIXEL / 6);
        const dx1 = b1.x - a.x, dy1 = b1.y - a.y;
        let s = abs(dy * dx1 - dx * dy1);
        if (s > sLimit) split = true;
        else {
          const dx2 = b2.x - a.x, dy2 = b2.y - a.y;
          s = abs(dy * dx2 - dx * dy2);
          if (s > sLimit) split = true;
          else if (dx1 * (dx1 - dx) + dy1 * (dy1 - dy) > 0 || dx2 * (dx2 - dx) + dy2 * (dy2 - dy) > 0) split = true;
        }
      }
      if (!split) {
        lineTo(a.x, a.y);
        if (arc === 0) return;
        arc -= 3;
        continue;
      }
      if (arc === limit) return;
      for (const k of ['x', 'y']) {
        const s = stack;
        s[arc + 6][k] = s[arc + 3][k];
        let c = s[arc + 1][k];
        const d = s[arc + 2][k];
        let aa = idiv(s[arc][k] + c, 2);
        s[arc + 1][k] = aa;
        let bb = idiv(s[arc + 3][k] + d, 2);
        s[arc + 5][k] = bb;
        c = idiv(c + d, 2);
        aa = idiv(aa + c, 2);
        s[arc + 2][k] = aa;
        bb = idiv(bb + c, 2);
        s[arc + 4][k] = bb;
        s[arc + 3][k] = idiv(aa + bb, 2);
      }
      arc += 3;
    }
  };
  const moveTo = (to) => {
    if (!ras.invalid) recordCell();
    const x = UPSCALE(to.x), y = UPSCALE(to.y);
    startCell(TRUNC(x), TRUNC(y));
    if (ras.clipping) ras.clip_flags = clipFlags(x, y);
    ras.x = x;
    ras.y = y;
  };
  // PVG_FT_Outline_Decompose (lines and cubics)
  let first = 0;
  for (let n = 0; n < o.contours.length; n++) {
    const last = o.contours[n];
    const vStart = o.points[first];
    moveTo(vStart);
    let p = first;
    let closed = false;
    while (p < last) {
      p++;
      const tag = o.tags[p] & 3;
      if (tag === 1) lineTo(UPSCALE(o.points[p].x), UPSCALE(o.points[p].y));
      else {
        const v1 = o.points[p], v2 = o.points[p + 1];
        p += 2;
        if (p <= last) renderCubic(v1, v2, o.points[p]);
        else {
          renderCubic(v1, v2, vStart);
          closed = true;
          break;
        }
      }
    }
    // close the contour with a line segment
    if (!closed) lineTo(UPSCALE(vStart.x), UPSCALE(vStart.y));
    first = last + 1;
  }
  if (!ras.invalid) recordCell();
  // gray_sweep
  const hline = (x, y, area, acount) => {
    let coverage = sar(area, PIXEL_BITS * 2 + 1 - 8);
    if (coverage < 0) coverage = -coverage;
    if (evenOdd) {
      coverage &= 511;
      if (coverage > 256) coverage = 512 - coverage;
      else if (coverage === 256) coverage = 255;
    } else if (coverage >= 256) coverage = 255;
    y += ras.min_ey;
    x += ras.min_ex;
    if (!coverage) return;
    const last = spans[spans.length - 1];
    if (last && last.y === y && last.x + last.len === x && last.coverage === coverage) {
      last.len += acount;
      return;
    }
    spans.push({ x, y, len: acount, coverage });
  };
  for (let yi = 0; yi < rows.length; yi++) {
    let cover = 0, x = 0;
    for (const cell of rows[yi]) {
      if (cell.x > x && cover !== 0) hline(x, yi, cover * (ONE_PIXEL * 2), cell.x - x);
      cover += cell.cover;
      const area = cover * (ONE_PIXEL * 2) - cell.area;
      if (area !== 0 && cell.x >= 0) hline(cell.x, yi, area, 1);
      x = cell.x + 1;
    }
    if (ras.count_ex > x && cover !== 0) hline(x, yi, cover * (ONE_PIXEL * 2), ras.count_ex - x);
  }
  return spans;
}

// ---------------------------------------------------------------- blending

function byteMul(x, a) {
  let t = (x & 0xff00ff) * a;
  t = ((t + ((t >>> 8) & 0xff00ff) + 0x800080) >>> 8) & 0xff00ff;
  let y = ((x >>> 8) & 0xff00ff) * a;
  y = (y + ((y >>> 8) & 0xff00ff) + 0x800080) & 0xff00ff00;
  return (y | t) >>> 0;
}

// plutovg_blend_color: premultiplied colour * opacity over the spans.
function blendSpans(px, w, spans, rgba, opacity) {
  const alpha = lroundf(f(f(rgba[3] * opacity) * 255));
  const solid = ((alpha << 24) | (lroundf(f(rgba[0] * alpha)) << 16) | (lroundf(f(rgba[1] * alpha)) << 8) | lroundf(f(rgba[2] * alpha))) >>> 0;
  const src = alpha === 255;
  for (const s of spans) {
    const base = s.y * w + s.x;
    if (src) {
      if (s.coverage === 255) for (let i = 0; i < s.len; i++) px[base + i] = solid;
      else {
        const ia = 255 - s.coverage, c = byteMul(solid, s.coverage);
        for (let i = 0; i < s.len; i++) px[base + i] = (c + byteMul(px[base + i], ia)) >>> 0;
      }
    } else {
      const c = s.coverage !== 255 ? byteMul(solid, s.coverage) : solid;
      const ia = 255 - (c >>> 24);
      for (let i = 0; i < s.len; i++) px[base + i] = (c + byteMul(px[base + i], ia)) >>> 0;
    }
  }
}

// ---------------------------------------------------------------- SVG

function parseColour(v) {
  v = v.trim();
  if (v === 'none') return 'none';
  const named = { black: '#000000', white: '#ffffff' };
  if (named[v.toLowerCase()]) v = named[v.toLowerCase()];
  let m = /^#([0-9a-fA-F]{3,8})$/.exec(v);
  if (!m) return null;
  const h = m[1];
  let r, g, b, a = 255;
  if (h.length === 3 || h.length === 4) {
    [r, g, b] = [0, 1, 2].map((k) => parseInt(h[k] + h[k], 16));
    if (h.length === 4) a = parseInt(h[3] + h[3], 16);
  } else if (h.length === 6 || h.length === 8) {
    [r, g, b] = [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16));
    if (h.length === 8) a = parseInt(h.slice(6, 8), 16);
  } else return null;
  // plutovg colour floats, through ARGB32 and back (plutosvg's colour_t)
  const toF = (c) => f(c / f(255));
  const back = (x) => lroundf(f(x * 255));
  return [back(toF(r)), back(toF(g)), back(toF(b)), back(toF(a))].map(toF);
}

// A tiny XML reader for the elements above: [{ name, attrs, children }].
function parseXml(text) {
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[5] !== undefined) {
      if (m[5].trim()) return null;
      continue;
    }
    if (!m[2]) continue;
    if (m[1]) {
      if (stack.length < 2 || stack[stack.length - 1].name !== m[2]) return null;
      stack.pop();
      continue;
    }
    const attrs = {};
    for (const a of m[3].matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs[a[1]] = a[3] !== undefined ? a[3] : a[4];
    const el = { name: m[2], attrs, children: [] };
    stack[stack.length - 1].children.push(el);
    if (!m[4]) stack.push(el);
  }
  if (stack.length !== 1) return null;
  return root.children.find((c) => c.name === 'svg') || null;
}

const PRESENTATION = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'fill-rule', 'fill-opacity', 'stroke-opacity', 'color'];
// Attributes in plutosvg 0.0.8's table that this port does not draw.
const UNPORTED = new Set(['clip-path', 'clip-rule', 'clipPathUnits', 'fx', 'fy', 'gradientTransform', 'gradientUnits', 'href', 'xlink:href', 'offset', 'spreadMethod', 'stop-color', 'stop-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'style', 'visibility']);
const BLACK = [0, 0, 0, 1];
const SHAPES = new Set(['path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon']);

function parseTransform(v) {
  let m = ident();
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let t, used = 0;
  while ((t = re.exec(v))) {
    used += t[0].length;
    const st = { i: 0 };
    const nums = [];
    const s = t[2];
    skipWs(s, st);
    while (st.i < s.length) {
      const n = parseNumber(s, st);
      if (n === null) return null;
      nums.push(n);
      skipWsComma(s, st);
    }
    let x;
    if (t[1] === 'matrix' && nums.length === 6) x = { a: nums[0], b: nums[1], c: nums[2], d: nums[3], e: nums[4], f: nums[5] };
    else if (t[1] === 'translate' && (nums.length === 1 || nums.length === 2)) x = { a: 1, b: 0, c: 0, d: 1, e: nums[0], f: nums[1] || 0 };
    else if (t[1] === 'scale' && (nums.length === 1 || nums.length === 2)) x = { a: nums[0], b: 0, c: 0, d: nums.length === 2 ? nums[1] : nums[0], e: 0, f: 0 };
    else return null; // rotate, skew: not ported
    m = mul(x, m);
  }
  if (!used && v.trim()) return null;
  return m;
}

function shapePath(el) {
  const a = el.attrs;
  let refused = false;
  const num = (k, d = 0) => {
    if (a[k] === undefined) return d;
    const n = parseLength(a[k]);
    if (n === 'percent') refused = true;
    return typeof n === 'number' ? n : NaN;
  };
  const p = shapeBody(el, a, num, new Path());
  return refused ? null : p;
}

function shapeBody(el, a, num, p) {
  switch (el.name) {
    case 'path':
      return a.d === undefined ? p : parsePath(a.d);
    case 'circle': {
      const r = num('r');
      if (!(r > 0)) return p;
      p.ellipse(num('cx'), num('cy'), r, r);
      return p;
    }
    case 'ellipse': {
      const rx = num('rx'), ry = num('ry');
      if (!(rx > 0 && ry > 0)) return p;
      p.ellipse(num('cx'), num('cy'), rx, ry);
      return p;
    }
    case 'rect': {
      const w = num('width'), h = num('height');
      if (!(w > 0 && h > 0)) return p;
      let rx = a.rx === undefined ? NaN : num('rx'), ry = a.ry === undefined ? NaN : num('ry');
      if (Number.isNaN(rx)) rx = Number.isNaN(ry) ? 0 : ry;
      if (Number.isNaN(ry)) ry = rx;
      p.roundRect(num('x'), num('y'), w, h, rx, ry);
      return p;
    }
    case 'line':
      p.moveTo(num('x1'), num('y1'));
      p.lineTo(num('x2'), num('y2'));
      return p;
    default: {
      const s = (a.points || '').trim();
      const st = { i: 0 };
      const pts = [];
      while (st.i < s.length) {
        const n = parseNumber(s, st);
        if (n === null) break;
        pts.push(n);
        skipWsComma(s, st);
      }
      for (let i = 0; i + 1 < pts.length; i += 2) (i === 0 ? p.moveTo : p.lineTo).call(p, pts[i], pts[i + 1]);
      if (el.name === 'polygon' && pts.length >= 2) p.close();
      return p;
    }
  }
}

// Render an SVG document at w x h the way plutosvg_document_render_to_surface
// does; returns { w, h, data } in straight (not premultiplied) RGBA, as the
// frontend's decoder hands it to LVGL (common/display/svg.c), or null when
// the document uses something the port does not draw.
export function renderSvg(text, w, h) {
  // Whatever an icon holds, the port either draws it or says no: anything
  // that throws is a refusal, and the page falls back and says so.
  // A redraw over its time (deadline.js) is not a refusal: OutOfTime goes
  // to the caller, which draws the icon another way for that frame.
  budget = WORK;
  try {
    return renderSvgOrThrow(text, w, h);
  } catch (e) {
    if (e instanceof OutOfTime) throw e;
    return null;
  } finally {
    budget = Infinity;
  }
}

// The work one icon may take, counted everywhere the port loops: outline
// points, the stroker's lines, curves, arcs and curve splits, the
// rasteriser's lines, curve splits and cells. Past it the icon is refused
// (the page falls back and says so), so no icon can hold the page, whatever
// it holds. Ordinary icons use a few thousand at the largest size the page
// draws (140 px). The clock of the redraw is checked every 1024 units, so
// all the icons of one redraw together are held to its time too.
const WORK = 100000;
let budget = Infinity;
let tick = 0;
function spend(n = 1) {
  if ((budget -= n) < 0) throw new Error('icon too costly to draw');
  if ((tick += n) >= 1024) {
    tick = 0;
    checkTime();
  }
}

// Outline coordinates past this (in pixels) are refused, well before the
// FreeType integer arithmetic could overflow.
const MAX_COORD = 1 << 20;
// Groups nested deeper than this are refused (plutosvg recurses on the C
// stack; the page must not run out of its own).
const MAX_DEPTH = 64;

function renderSvgOrThrow(text, w, h) {
  const svg = parseXml(text);
  if (!svg) return null;
  const lenAttr = (k) => {
    const v = svg.attrs[k];
    if (v === undefined) return null;
    const n = parseLength(v);
    if (n === 'percent' || n === null) throw new Error('length not drawn');
    return n;
  };
  let vb = null;
  if (svg.attrs.viewBox !== undefined) {
    const n = svg.attrs.viewBox.trim().split(/[\s,]+/).map(Number);
    if (n.length !== 4 || n.some((x) => !Number.isFinite(x)) || n[2] <= 0 || n[3] <= 0) return null;
    vb = n.map(f);
  }
  const dw = lenAttr('width') ?? (vb ? vb[2] : null), dh = lenAttr('height') ?? (vb ? vb[3] : null);
  if (!dw || !dh) return null;
  if (svg.attrs.preserveAspectRatio !== undefined && svg.attrs.preserveAspectRatio.trim() !== 'xMidYMid meet') return null;
  const px = new Uint32Array(w * h);
  let m = scale(ident(), f(w / dw), f(h / dh));
  if (vb) {
    const sc = Math.min(f(dw / vb[2]), f(dh / vb[3]));
    let ox = f(-vb[0] * sc), oy = f(-vb[1] * sc);
    ox = f(ox + f(f(dw - f(vb[2] * sc)) * f(0.5)));
    oy = f(oy + f(f(dh - f(vb[3] * sc)) * f(0.5)));
    m = translate(m, ox, oy);
    m = scale(m, sc, sc);
  }
  let ok = true;
  const finite = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error('not a number');
    return n;
  };
  const walk = (el, parentAttrs, matrix, opacity, depth = 0) => {
    if (depth > MAX_DEPTH) throw new Error('nested too deep');
    // plutosvg skips attributes it does not know (class, data-*, aria-*);
    // the ones it knows but this port does not draw are refused.
    for (const k of Object.keys(el.attrs)) if (UNPORTED.has(k)) ok = false;
    if (el.attrs.style !== undefined || el.attrs.display === 'none') ok = false;
    const attrs = { ...parentAttrs };
    for (const k of PRESENTATION) if (el.attrs[k] !== undefined) attrs[k] = el.attrs[k];
    let mx = matrix;
    if (el !== svg && el.attrs.transform !== undefined) {
      const t = parseTransform(el.attrs.transform);
      if (!t) {
        ok = false;
        return;
      }
      mx = mul(t, matrix);
    }
    let op = opacity;
    if (el.attrs.opacity !== undefined) op = f(Math.min(1, Math.max(0, finite(el.attrs.opacity))) * opacity);
    if (el.name === 'svg' || el.name === 'g') {
      for (const c of el.children) walk(c, attrs, mx, op, depth + 1);
      return;
    }
    if (['title', 'desc', 'defs', 'metadata'].includes(el.name)) return;
    if (!SHAPES.has(el.name)) {
      ok = false;
      return;
    }
    const path = shapePath(el);
    if (!path) {
      ok = false;
      return;
    }
    // currentColor: the inherited color attribute, else the colour the
    // decoder passes, which in the frontend is none (svg.c), so black.
    const current = () => {
      const c = attrs.color === undefined ? null : parseColour(attrs.color);
      return Array.isArray(c) ? c : BLACK;
    };
    const paint = (v) => (v.trim() === 'currentColor' ? current() : parseColour(v));
    const fill = paint(attrs.fill ?? '#000000');
    const stroke = paint(attrs.stroke ?? 'none');
    if (fill === null || stroke === null) {
      ok = false;
      return;
    }
    const opa = (k) => (attrs[k] === undefined ? 1 : f(Math.min(1, Math.max(0, finite(attrs[k])))));
    if (fill !== 'none' && path.cmds.length) {
      const o = toOutline(path, mx);
      blendSpans(px, w, rasterize(o, w, h, attrs['fill-rule'] === 'evenodd'), fill, f(opa('fill-opacity') * op));
    }
    if (stroke !== 'none' && path.cmds.length) {
      const sw = attrs['stroke-width'] === undefined ? 1 : parseLength(attrs['stroke-width']);
      if (typeof sw !== 'number') {
        ok = false;
        return;
      }
      const miter = attrs['stroke-miterlimit'] === undefined ? 4 : finite(attrs['stroke-miterlimit']);
      const o = strokeOutline(path, mx, { width: sw, cap: attrs['stroke-linecap'] || 'butt', join: attrs['stroke-linejoin'] || 'miter', miter });
      blendSpans(px, w, rasterize(o, w, h, false), stroke, f(opa('stroke-opacity') * op));
    }
  };
  walk(svg, {}, m, 1);
  if (!ok) return null;
  // svg.c: premultiplied BGRA to straight colour with a reciprocal table
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const p = px[i];
    const a = p >>> 24;
    let r = (p >>> 16) & 255, g = (p >>> 8) & 255, b = p & 255;
    if (a > 0 && a < 255) {
      const rc = Math.trunc((255 * 65536 + (a >>> 1)) / a);
      b = ((b * rc + 32768) >>> 16) & 255;
      g = ((g * rc + 32768) >>> 16) & 255;
      r = ((r * rc + 32768) >>> 16) & 255;
    }
    out.set([r, g, b, a], i * 4);
  }
  return { w, h, data: out };
}

// The document size plutosvg reads (width and height, else the viewBox).
export function svgSize(text) {
  const svg = parseXml(text);
  if (!svg) return null;
  const len = (k) => {
    const n = svg.attrs[k] === undefined ? null : parseLength(svg.attrs[k]);
    return typeof n === 'number' ? n : null;
  };
  const vb = svg.attrs.viewBox === undefined ? null : svg.attrs.viewBox.trim().split(/[\s,]+/).map(Number);
  const w = len('width') ?? (vb && vb.length === 4 ? vb[2] : null), h = len('height') ?? (vb && vb.length === 4 ? vb[3] : null);
  return w > 0 && h > 0 ? [w, h] : null;
}

// The size the frontend renders an SVG glyph at (svg.c svg_target_size):
// the longest side fitted to `target`, the other in proportion, rounded.
export function svgTargetSize(nativeW, nativeH, target) {
  if (target <= 0 || nativeW <= 0 || nativeH <= 0) return [nativeW, nativeH];
  let sw, sh;
  if (nativeW >= nativeH) {
    sw = target;
    sh = Math.trunc((nativeH * target + Math.trunc(nativeW / 2)) / nativeW);
  } else {
    sh = target;
    sw = Math.trunc((nativeW * target + Math.trunc(nativeH / 2)) / nativeH);
  }
  return [Math.max(1, sw), Math.max(1, sh)];
}
