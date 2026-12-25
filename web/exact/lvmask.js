// LVGL 8.4 software masks as the SDL draw backend uses them to build its
// corner and border textures (lv_draw_mask.c: circ_calc_aa4,
// lv_draw_mask_radius, mask_mix; lv_draw_sdl_mask.c: dump). LVGL is MIT
// licensed (Copyright (c) 2021 LVGL Kft); this is a re-implementation of
// the same integer arithmetic.
import { keep } from './cache.js';

const udiv255 = (x) => (x * 0x8081) >>> 23;

function mix(act, add) {
  if (add >= 253) return act; // LV_OPA_MAX
  if (add <= 2) return 0; // LV_OPA_MIN
  return udiv255(act * add);
}

const circles = new Map();

function circle(radius) {
  let c = circles.get(radius);
  if (c) return c;
  const cirOpa = new Uint8Array(2 * radius + 2 + 64);
  const opaStart = new Int32Array(radius + 2 + 64).fill(-1);
  const xStart = new Int32Array(radius + 2 + 64).fill(-1);
  c = { radius, cirOpa, opaStart, xStart };
  keep(circles, radius, c, 256);
  if (radius === 1) {
    cirOpa[0] = 180; opaStart[0] = 0; opaStart[1] = 1; xStart[0] = 0;
    return c;
  }
  const cx = [], cy = [];
  let y8 = 0;
  let px = radius * 4, py = 0, tmp = 1 - radius * 4;
  const cont = () => py <= px;
  const next = () => {
    if (tmp <= 0) tmp += 2 * py + 3;
    else { tmp += 2 * (py - px) + 5; px--; }
    py++;
  };
  const xi = [px >> 2, 0, 0, 0], xf = [0, 0, 0, 0];
  let n = 0;
  const put = (x, y, o) => { cx[n] = x; cy[n] = y; cirOpa[n] = (o * 16) & 255; n++; };
  while (cont()) {
    let i;
    for (i = 0; i < 4; i++) {
      next();
      if (!cont()) break;
      xi[i] = px >> 2; xf[i] = px & 3;
    }
    if (i !== 4) break;
    if (xi[0] === xi[3]) put(xi[0], y8, xf[0] + xf[1] + xf[2] + xf[3]);
    else if (xi[0] !== xi[1]) { put(xi[0], y8, xf[0]); put(xi[0] - 1, y8, 4 + xf[1] + xf[2] + xf[3]); }
    else if (xi[0] !== xi[2]) { put(xi[0], y8, xf[0] + xf[1]); put(xi[0] - 1, y8, 8 + xf[2] + xf[3]); }
    else { put(xi[0], y8, xf[0] + xf[1] + xf[2]); put(xi[0] - 1, y8, 12 + xf[3]); }
    y8++;
  }
  const mid = radius * 723, midInt = mid >> 10;
  if (cx[n - 1] !== midInt || cy[n - 1] !== midInt) {
    let t = mid - (midInt << 10);
    if (t <= 512) t = (t * t * 2) >> 16;
    else { t = 1024 - t; t = (t * t * 2) >> 16; t = 15 - t; }
    put(midInt, midInt, t);
  }
  for (let i = n - 2; i >= 0; i--) { cx[n] = cy[i]; cy[n] = cx[i]; cirOpa[n] = cirOpa[i]; n++; }
  let y = 0, i = 0;
  opaStart[0] = 0;
  while (i < n) {
    opaStart[y] = i;
    xStart[y] = cx[i];
    for (; cy[i] === y && i < n; i++) xStart[y] = Math.min(xStart[y], cx[i]);
    y++;
  }
  // LVGL leaves the entry after the last row to whatever the buffer held;
  // the rows a mask reads never need it (checked in nextLine).
  c.rows = y;
  c.count = n;
  return c;
}

function nextLine(c, y) {
  const s = c.opaStart[y];
  let e = c.opaStart[y + 1];
  if (e < 0) e = c.count; // see above
  return { len: e - s, xStart: c.xStart[y], start: s };
}

export function radiusMask(rect, radius, inv = false) {
  const w = rect.x2 - rect.x1 + 1, h = rect.y2 - rect.y1 + 1;
  const short = Math.min(w, h);
  if (radius > short >> 1) radius = short >> 1;
  if (radius < 0) radius = 0;
  return { rect: { ...rect }, radius, outer: inv ? 1 : 0, circle: radius ? circle(radius) : null };
}

const TRANSP = 0, FULL = 1, CHANGED = 2;

function applyRadius(buf, absX, absY, len, p) {
  const { outer, radius, rect } = p;
  if (outer === 0) { if (absY < rect.y1 || absY > rect.y2) return TRANSP; }
  else if (absY < rect.y1 || absY > rect.y2) return FULL;
  if ((absX >= rect.x1 + radius && absX + len <= rect.x2 - radius) || (absY >= rect.y1 + radius && absY <= rect.y2 - radius)) {
    if (outer === 0) {
      const last = rect.x1 - absX;
      if (last > len) return TRANSP;
      if (last >= 0) buf.fill(0, 0, last);
      const first = rect.x2 - absX + 1;
      if (first <= 0) return TRANSP;
      else if (first < len) buf.fill(0, first, len);
      if (last === 0 && first === len) return FULL;
      return CHANGED;
    }
    let first = rect.x1 - absX;
    if (first < 0) first = 0;
    if (first <= len) {
      let last = rect.x2 - absX - first + 1;
      if (first + last > len) last = len - first;
      if (last >= 0) buf.fill(0, first, first + last);
    }
    return CHANGED;
  }
  const k = rect.x1 - absX;
  const w = rect.x2 - rect.x1 + 1, h = rect.y2 - rect.y1 + 1;
  const ay = absY - rect.y1;
  const cirY = ay < radius ? radius - ay - 1 : ay - (h - radius);
  const ln = nextLine(p.circle, cirY);
  const opa = p.circle.cirOpa;
  let right = k + w - radius + ln.xStart;
  let left = k + radius - ln.xStart - 1;
  let i;
  if (outer === 0) {
    for (i = 0; i < ln.len; i++) {
      const o = opa[ln.start + ln.len - i - 1];
      if (right + i >= 0 && right + i < len) buf[right + i] = mix(o, buf[right + i]);
      if (left - i >= 0 && left - i < len) buf[left - i] = mix(o, buf[left - i]);
    }
    right = Math.max(0, Math.min(right + i, len));
    buf.fill(0, right, len);
    left = Math.max(0, Math.min(left - ln.len + 1, len));
    buf.fill(0, 0, left);
  } else {
    for (i = 0; i < ln.len; i++) {
      const o = 255 - opa[ln.start + ln.len - 1 - i];
      if (right + i >= 0 && right + i < len) buf[right + i] = mix(o, buf[right + i]);
      if (left - i >= 0 && left - i < len) buf[left - i] = mix(o, buf[left - i]);
    }
    const cs = Math.max(0, Math.min(left + 1, len));
    const cl = Math.max(0, Math.min(right - cs, len - cs));
    buf.fill(0, cs, cs + cl);
  }
  return CHANGED;
}

// lv_draw_sdl_mask_dump_opa: the masks applied row by row over 0xFF.
export function dumpMask(area, masks) {
  const w = area.x2 - area.x1 + 1, h = area.y2 - area.y1 + 1;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const line = out.subarray(y * w, (y + 1) * w);
    line.fill(255);
    let res = FULL;
    for (const m of masks) {
      const r = applyRadius(line, area.x1, area.y1 + y, w, m);
      if (r === TRANSP) { res = TRANSP; break; }
    }
    if (res === TRANSP) line.fill(0);
  }
  return { w, h, data: out };
}
