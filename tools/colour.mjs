// Colour arithmetic for designing and checking the bundled variants:
// sRGB <-> OKLab/OKLCH (Björn Ottosson's matrices), WCAG 2 relative
// luminance and contrast, and alpha compositing the way the canvas (and
// LVGL) blend: per channel in sRGB, rounded to 8 bits.

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

export function parse(hex) {
  const v = parseInt(String(hex).replace('#', ''), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function format([r, g, b]) {
  return '#' + [r, g, b].map((x) => Math.round(clamp(x, 0, 255)).toString(16).padStart(2, '0')).join('');
}

const toLinear = (c) => {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};
const toGamma = (x) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);

// WCAG 2.x relative luminance and contrast ratio.
export function luminance(hex) {
  const [r, g, b] = parse(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// `top` at opacity alpha (0-255) over `under`, as 8-bit sRGB.
export function over(top, alpha, under) {
  const a = clamp(alpha / 255);
  const t = parse(top);
  const u = parse(under);
  return format(t.map((c, i) => c * a + u[i] * (1 - a)));
}

export function toOklab(hex) {
  const [r, g, b] = parse(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function fromOklabRaw([L, A, B]) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

// [L 0-1, C, h degrees]
export function toOklch(hex) {
  const [L, a, b] = toOklab(hex);
  const C = Math.hypot(a, b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return [L, C, C < 1e-4 ? 0 : h];
}

// OKLCH to hex; chroma is reduced until the colour fits in sRGB, so the
// lightness and hue asked for are kept.
export function oklch(L, C, h) {
  let c = C;
  for (let i = 0; i < 60; i++) {
    const rad = (h * Math.PI) / 180;
    const lin = fromOklabRaw([L, c * Math.cos(rad), c * Math.sin(rad)]);
    if (lin.every((x) => x >= -1e-4 && x <= 1 + 1e-4)) return format(lin.map((x) => toGamma(clamp(x))));
    c *= 0.95;
  }
  return format(fromOklabRaw([L, 0, 0]).map((x) => toGamma(clamp(x))));
}

// "L 0.62 C 0.120 h 32" for reports.
export function describe(hex) {
  const [L, C, h] = toOklch(hex);
  return `L ${L.toFixed(3)} C ${C.toFixed(3)} h ${Math.round(h)}`;
}
