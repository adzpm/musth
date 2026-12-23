// Built-in moving backgrounds. Each one paints a frame for a phase in
// [0, 1) of a loop that joins up seamlessly, in the theme's own colours, so
// the same code drives the live preview and the frames encoded into the
// theme's MP4. Original work for musth.

import { mix } from './scheme.js';

export const MOTIONS = [
  ['drift', 'Drift'],
  ['tide', 'Tide'],
];

const TAU = Math.PI * 2;

function palette(t) {
  const c = t.colors;
  const second = t.wallpaper.mode === 'gradient' ? t.wallpaper.color2 : mix(c.background, c.accent, 0.35);
  return { base: c.background, second, light: mix(c.background, c.text, 0.16) };
}

// Three large, very soft colour fields wandering on closed paths.
function drift(ctx, t, phase, W, H) {
  const p = palette(t);
  ctx.fillStyle = p.base;
  ctx.fillRect(0, 0, W, H);
  const a = phase * TAU;
  const fields = [
    [p.second, 0.55 + 0.25 * Math.cos(a), 0.35 + 0.2 * Math.sin(a), 0.75],
    [p.light, 0.25 + 0.2 * Math.sin(a + 2.1), 0.7 + 0.15 * Math.cos(2 * a + 1), 0.6],
    [p.second, 0.8 + 0.15 * Math.sin(2 * a + 4), 0.8 + 0.12 * Math.cos(a + 3.3), 0.5],
  ];
  for (const [colour, fx, fy, fr] of fields) {
    const x = fx * W;
    const y = fy * H;
    const r = fr * W;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, hexA(colour, 0.55));
    g.addColorStop(1, hexA(colour, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}

// Broad horizontal bands of light rising slowly, one band height per loop.
function tide(ctx, t, phase, W, H) {
  const p = palette(t);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, p.base);
  g.addColorStop(1, mix(p.base, p.second, 0.5));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const band = H / 2;
  for (let i = -1; i < 3; i++) {
    const y = i * band - phase * band;
    const sway = 18 * Math.sin(phase * TAU + i);
    const lg = ctx.createLinearGradient(0, y, 0, y + band);
    lg.addColorStop(0, hexA(p.light, 0));
    lg.addColorStop(0.5, hexA(p.light, 0.22));
    lg.addColorStop(1, hexA(p.light, 0));
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(0, y + sway);
    ctx.bezierCurveTo(W * 0.35, y - sway, W * 0.65, y + sway, W, y - sway);
    ctx.lineTo(W, y + band - sway);
    ctx.bezierCurveTo(W * 0.65, y + band + sway, W * 0.35, y + band - sway, 0, y + band + sway);
    ctx.closePath();
    ctx.fill();
  }
}

function hexA(hex, a) {
  const v = parseInt(hex.slice(1), 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
}

const PAINTERS = { drift, tide };

export function paintMotion(ctx, t, kind, phase, W = 640, H = 480) {
  const fn = PAINTERS[kind];
  if (fn) fn(ctx, t, ((phase % 1) + 1) % 1, W, H);
}
