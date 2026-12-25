// Geometry of icon paths, for the icon generator and the rule tests: SVG path
// data parsed and flattened to polygons, filled by the nonzero or even-odd
// rule on a sample grid. No browser and no network: the tests use it to
// measure where an icon's ink sits, how heavy its strokes are and whether a
// detail survives at the size a variant draws it.
//
// An icon is { box, parts: [{ d, rule }] } as web/icons.js gives it: path
// data in a box of `box` units, each part filled ('evenodd' or nonzero).

const CMD = /[MmLlHhVvCcSsQqTtAaZz]/;
const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

// Path data to commands [{ c, a: [numbers] }], absolute and upper case.
// Throws on anything it does not understand, so the generator refuses it.
export function parsePath(d) {
  const out = [];
  let i = 0;
  const n = d.length;
  const ws = () => {
    while (i < n && /[\s,]/.test(d[i])) i++;
  };
  const num = () => {
    ws();
    const m = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(d.slice(i));
    if (!m) throw new Error(`path: number expected at ${i} in "${d.slice(0, 40)}…"`);
    i += m[0].length;
    return Number(m[0]);
  };
  const flag = () => {
    ws();
    if (d[i] !== '0' && d[i] !== '1') throw new Error(`path: arc flag expected at ${i}`);
    return Number(d[i++]);
  };
  let x = 0, y = 0, sx = 0, sy = 0;
  let cmd = null;
  for (;;) {
    ws();
    if (i >= n) break;
    if (CMD.test(d[i])) cmd = d[i++];
    else if (!cmd || cmd === 'Z' || cmd === 'z') throw new Error(`path: command expected at ${i}`);
    const up = cmd.toUpperCase();
    const rel = cmd !== up;
    if (up === 'Z') {
      out.push({ c: 'Z', a: [] });
      x = sx;
      y = sy;
      continue;
    }
    const a = [];
    for (let k = 0; k < ARGS[up]; k++) a.push(up === 'A' && (k === 3 || k === 4) ? flag() : num());
    if (up === 'H') {
      x = rel ? x + a[0] : a[0];
      out.push({ c: 'L', a: [x, y] });
    } else if (up === 'V') {
      y = rel ? y + a[0] : a[0];
      out.push({ c: 'L', a: [x, y] });
    } else if (up === 'A') {
      const ex = rel ? x + a[5] : a[5];
      const ey = rel ? y + a[6] : a[6];
      out.push({ c: 'A', a: [a[0], a[1], a[2], a[3], a[4], ex, ey] });
      x = ex;
      y = ey;
    } else {
      const abs = a.map((v, k) => (rel ? v + (k % 2 ? y : x) : v));
      out.push({ c: up, a: abs });
      x = abs[abs.length - 2];
      y = abs[abs.length - 1];
      if (up === 'M') {
        sx = x;
        sy = y;
        // Further pairs after a moveto are linetos.
        cmd = rel ? 'l' : 'L';
      }
    }
  }
  return out;
}

const STEPS = 24;

function arcPoints(x1, y1, rx, ry, phi, fa, fs, x2, y2, push) {
  // SVG 1.1 F.6.5: endpoint to centre parameterisation.
  if (rx === 0 || ry === 0) return push(x2, y2);
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  const p = (phi * Math.PI) / 180;
  const cp = Math.cos(p), sp = Math.sin(p);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cp * dx + sp * dy, y1p = -sp * dx + cp * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    rx *= Math.sqrt(lam);
    ry *= Math.sqrt(lam);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let co = Math.sqrt(Math.max(0, num / den));
  if (fa === fs) co = -co;
  const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
  const cx = cp * cxp - sp * cyp + (x1 + x2) / 2;
  const cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!fs && dt > 0) dt -= 2 * Math.PI;
  else if (fs && dt < 0) dt += 2 * Math.PI;
  const steps = Math.max(4, Math.ceil((Math.abs(dt) / (Math.PI / 2)) * STEPS));
  for (let k = 1; k <= steps; k++) {
    const t = t1 + (dt * k) / steps;
    const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
    push(cp * ex - sp * ey + cx, sp * ex + cp * ey + cy);
  }
}

// Path data to closed polygons [[x0, y0, x1, y1, ...], ...].
export function flatten(d) {
  const polys = [];
  let cur = null;
  let x = 0, y = 0, sx = 0, sy = 0;
  let lc = null; // last control point, for S and T
  let lq = null;
  const push = (px, py) => {
    cur.push(px, py);
    x = px;
    y = py;
  };
  for (const { c, a } of parsePath(d)) {
    if (c === 'M') {
      cur = [];
      polys.push(cur);
      push(a[0], a[1]);
      sx = x;
      sy = y;
      lc = lq = null;
      continue;
    }
    if (!cur) {
      cur = [x, y];
      polys.push(cur);
    }
    if (c === 'L') push(a[0], a[1]);
    else if (c === 'C' || c === 'S') {
      let c1x, c1y, c2x, c2y, ex, ey;
      if (c === 'C') [c1x, c1y, c2x, c2y, ex, ey] = a;
      else {
        [c2x, c2y, ex, ey] = a;
        c1x = lc ? 2 * x - lc[0] : x;
        c1y = lc ? 2 * y - lc[1] : y;
      }
      const x0 = x, y0 = y;
      for (let k = 1; k <= STEPS; k++) {
        const t = k / STEPS, u = 1 - t;
        push(u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * ex, u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ey);
      }
      lc = [c2x, c2y];
      lq = null;
      continue;
    } else if (c === 'Q' || c === 'T') {
      let qx, qy, ex, ey;
      if (c === 'Q') [qx, qy, ex, ey] = a;
      else {
        [ex, ey] = a;
        qx = lq ? 2 * x - lq[0] : x;
        qy = lq ? 2 * y - lq[1] : y;
      }
      const x0 = x, y0 = y;
      for (let k = 1; k <= STEPS; k++) {
        const t = k / STEPS, u = 1 - t;
        push(u * u * x0 + 2 * u * t * qx + t * t * ex, u * u * y0 + 2 * u * t * qy + t * t * ey);
      }
      lq = [qx, qy];
      lc = null;
      continue;
    } else if (c === 'A') arcPoints(x, y, a[0], a[1], a[2], a[3], a[4], a[5], a[6], push);
    else if (c === 'Z') {
      x = sx;
      y = sy;
      cur = null;
    }
    lc = lq = null;
  }
  return polys.filter((p) => p.length >= 6);
}

const flatCache = new Map();
function flat(d) {
  let p = flatCache.get(d);
  if (!p) {
    p = flatten(d);
    flatCache.set(d, p);
  }
  return p;
}

// Is the point inside the part (sample centre)? Crossing count of a ray to +x.
function edgesOf(polys, scale) {
  const edges = [];
  for (const p of polys) {
    for (let k = 0; k < p.length; k += 2) {
      const x0 = p[k] * scale, y0 = p[k + 1] * scale;
      const j = (k + 2) % p.length;
      const x1 = p[j] * scale, y1 = p[j + 1] * scale;
      if (y0 !== y1) edges.push([x0, y0, x1, y1]);
    }
  }
  return edges;
}

// Coverage of an icon drawn at `size` px: Float64Array size*size in 0..1,
// `ss`×`ss` samples per pixel. Parts are united (one colour, as tinted).
export function coverage(icon, size, ss = 4) {
  const n = size * ss;
  const scale = n / icon.box;
  const hit = new Uint8Array(n * n);
  // A centring offset (icons.js CENTRING) moves the drawing, in units.
  const [sx, sy] = icon.shift || [0, 0];
  for (const part of icon.parts) {
    const edges = edgesOf(flat(part.d), scale).map(([x0, y0, x1, y1]) => [x0 + sx * scale, y0 + sy * scale, x1 + sx * scale, y1 + sy * scale]);
    const evenodd = part.rule === 'evenodd';
    for (let r = 0; r < n; r++) {
      const sy = r + 0.5;
      const xs = [];
      for (const [x0, y0, x1, y1] of edges) {
        if ((y0 <= sy && y1 > sy) || (y1 <= sy && y0 > sy)) xs.push([x0 + ((sy - y0) * (x1 - x0)) / (y1 - y0), y1 > y0 ? 1 : -1]);
      }
      xs.sort((a, b) => a[0] - b[0]);
      let w = 0;
      for (let k = 0; k < xs.length - 1; k++) {
        w = evenodd ? w ^ 1 : w + xs[k][1];
        if (w === 0) continue;
        const a = Math.max(0, Math.ceil(xs[k][0] - 0.5));
        const b = Math.min(n - 1, Math.floor(xs[k + 1][0] - 0.5));
        for (let c = a; c <= b; c++) hit[r * n + c] = 1;
      }
    }
  }
  const out = new Float64Array(size * size);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (hit[r * n + c]) out[Math.floor(r / ss) * size + Math.floor(c / ss)] += 1 / (ss * ss);
  return out;
}

// Ink measures in units of the icon's box, from a fine raster: bounding box,
// centre of the box, area, outline length and stroke weight (area over half
// the outline: the width of a line, or about half the size of a solid).
export function ink(icon, res = 512) {
  const cov = coverage(icon, res, 1);
  const u = icon.box / res;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, area = 0, sumY = 0;
  for (let r = 0; r < res; r++) {
    for (let c = 0; c < res; c++) {
      if (!cov[r * res + c]) continue;
      area++;
      sumY += r + 0.5;
      if (c < x0) x0 = c;
      if (c > x1) x1 = c;
      if (r < y0) y0 = r;
      if (r > y1) y1 = r;
    }
  }
  // Outline length: pixel edges between ink and paper, horizontal and
  // vertical, scaled by pi/4 (the mean of |cos| + |sin| over all directions).
  let edges = 0;
  for (let r = 0; r < res; r++) {
    for (let c = 0; c < res; c++) {
      const v = cov[r * res + c];
      if (c + 1 < res && v !== cov[r * res + c + 1]) edges++;
      if (r + 1 < res && v !== cov[(r + 1) * res + c]) edges++;
      if (v && (c === 0 || c === res - 1)) edges++;
      if (v && (r === 0 || r === res - 1)) edges++;
    }
  }
  const perimeter = edges * (Math.PI / 4) * u;
  const a = area * u * u;
  return {
    box: [x0 * u, y0 * u, (x1 + 1) * u, (y1 + 1) * u],
    centre: [((x0 + x1 + 1) / 2) * u, ((y0 + y1 + 1) / 2) * u],
    massY: (sumY / Math.max(1, area)) * u,
    area: a,
    perimeter,
    weight: (2 * a) / Math.max(1e-9, perimeter),
  };
}

// Details that fade: the icon's ink split into connected pieces on a fine
// raster, and so is the paper it encloses (counters and marks cut out of a
// solid shape: paper not connected to the box's edge). For each ink piece,
// the strongest coverage it reaches when the icon is drawn at `size` px; for
// each enclosed hole, the most open it stays (1 minus the weakest coverage
// over it). A piece whose best pixel stays faint, or a hole that never
// opens, is a detail the panel does not show. Pieces and holes under a
// quarter of a square unit are left out.
export function pieceStrength(icon, size, res = 256) {
  const fine = coverage(icon, res, 1);
  const components = (want) => {
    const label = new Int32Array(res * res).fill(-1);
    const out = [];
    for (let s = 0; s < res * res; s++) {
      if (Boolean(fine[s]) !== want || label[s] >= 0) continue;
      const stack = [s];
      label[s] = out.length;
      const cells = [];
      let edge = false;
      while (stack.length) {
        const q = stack.pop();
        cells.push(q);
        const r = Math.floor(q / res), c = q % res;
        if (r === 0 || c === 0 || r === res - 1 || c === res - 1) edge = true;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= res || cc >= res) continue;
          const t = rr * res + cc;
          if (Boolean(fine[t]) === want && label[t] < 0) {
            label[t] = out.length;
            stack.push(t);
          }
        }
      }
      out.push({ cells, edge });
    }
    return out;
  };
  const cov = coverage(icon, size, 8);
  const k = size / res;
  const at = (q) => cov[Math.floor(Math.floor(q / res) * k) * size + Math.floor((q % res) * k)];
  // Specks of a few samples where two edges meet are not details.
  const min = (res / icon.box) ** 2 / 4;
  const ink = components(true).filter((p) => p.cells.length >= min).map(({ cells }) => {
    let best = 0;
    for (const q of cells) best = Math.max(best, at(q));
    return { kind: 'ink', cells: cells.length, best };
  });
  const holes = components(false).filter((p) => !p.edge && p.cells.length >= min).map(({ cells }) => {
    let best = 0;
    for (const q of cells) best = Math.max(best, 1 - at(q));
    return { kind: 'hole', cells: cells.length, best };
  });
  return [...ink, ...holes];
}
