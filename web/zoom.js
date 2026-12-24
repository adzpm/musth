// Zoom maths for the preview: the theme is drawn at the console's 640x480
// and shown scaled by z. Pure functions, used by the page and the tests.

export const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 2, 3, 4, 5, 6, 8];
export const MIN = STEPS[0];
export const MAX = STEPS[STEPS.length - 1];

export function clamp(z) {
  return Math.min(MAX, Math.max(MIN, z));
}

// The next step in or out from z (whole numbers above 100%, so the
// console's pixels stay square and even).
export function step(z, dir) {
  const eps = 1e-6;
  if (dir > 0) return STEPS.find((s) => s > z + eps) ?? MAX;
  for (let i = STEPS.length - 1; i >= 0; i--) if (STEPS[i] < z - eps) return STEPS[i];
  return MIN;
}

// The largest zoom at which w x h fits the area. Above 100% it is rounded
// down to a whole number of device pixels per console pixel (`dpr` device
// pixels per CSS pixel), so every console pixel is an even square.
export function fit(availW, availH, w = 640, h = 480, dpr = 1) {
  const z = clamp(Math.min(availW / w, availH / h));
  if (z < 1) return z;
  return Math.max(1, Math.floor(z * dpr + 1e-9) / dpr);
}

// A point on screen (client coordinates) to the bitmap's 640x480 pixels,
// given where the scaled bitmap's top-left corner is on screen.
export function toBitmap(clientX, clientY, origin, z) {
  return { x: (clientX - origin.left) / z, y: (clientY - origin.top) / z };
}

export function toScreen(x, y, origin, z) {
  return { x: origin.left + x * z, y: origin.top + y * z };
}

// After the bitmap's scale changed from z0 to z1, the scroll position that
// keeps the bitmap pixel under the pointer where it was. `before` is the
// bitmap's corner on screen before the change, `after` its corner once laid
// out at z1 but before scrolling.
export function anchoredScroll({ scrollLeft, scrollTop, before, after, z0, z1, clientX, clientY }) {
  const p = toBitmap(clientX, clientY, before, z0);
  const q = toScreen(p.x, p.y, after, z1);
  return { scrollLeft: scrollLeft + (q.x - clientX), scrollTop: scrollTop + (q.y - clientY) };
}

// The topmost region (drawn last) under a bitmap point.
export function hit(regions, x, y) {
  for (let i = regions.length - 1; i >= 0; i--) {
    const g = regions[i];
    if (x >= g.x && x < g.x + g.w && y >= g.y && y < g.y + g.h) return g;
  }
  return null;
}

// The label shown for a zoom level.
export function percent(z) {
  return `${Math.round(z * 100)}%`;
}
