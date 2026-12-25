// SVG cases for the vectors that the icons do not cover: every stroke join
// and cap, miter limits, quadratic curves (Q, T), smooth cubics (S), group
// and paint opacity (the un-premultiply's rounding), lengths with units,
// transforms and viewBoxes with an offset, a negative min-y included.
// Written for musth; make-vectors.sh renders them with the C reference into
// tests/vectors/exact-svg-cases.json.
//
//   node svg-cases.mjs OUT_DIR   (writes OUT_DIR/<name>.svg, prints the paths)

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SIZES = [16, 24, 33, 48];

const svg = (body, attrs = 'width="24" height="24" viewBox="0 0 24 24"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
const zig = 'M3 20 L8 4 L12 18 L16 6 L21 20';

export const CASES = [];
for (const join of ['miter', 'round', 'bevel']) {
  for (const cap of ['butt', 'round', 'square']) {
    CASES.push({ name: `stroke-${join}-${cap}`, svg: svg(`<path d="${zig}" fill="none" stroke="#ffffff" stroke-width="2.5" stroke-linejoin="${join}" stroke-linecap="${cap}"/>`) });
  }
}
for (const limit of [1, 2.5, 10]) {
  CASES.push({ name: `miterlimit-${limit}`, svg: svg(`<path d="M2 21 L12 3 L22 21" fill="none" stroke="#ffffff" stroke-width="3" stroke-linejoin="miter" stroke-miterlimit="${limit}"/>`) });
}
CASES.push(
  { name: 'quadratic-q-t', svg: svg('<path d="M2 12 Q7 2 12 12 T22 12" fill="none" stroke="#ffffff" stroke-width="2"/><path d="M4 20 q4 -6 8 0 t8 0 z" fill="#ffffff"/>') },
  { name: 'smooth-cubic-s', svg: svg('<path d="M2 18 C5 4 9 4 12 12 S19 20 22 6" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>') },
  { name: 'arcs-flags', svg: svg('<path d="M4 12 A8 5 30 0 1 20 12 A8 5 30 1 0 4 12 Z" fill="#ffffff" fill-rule="evenodd"/>') },
  { name: 'opacity-group', svg: svg('<g opacity="0.55"><rect x="2" y="2" width="14" height="14" fill="#ff8800"/><rect x="8" y="8" width="14" height="14" fill="#0088ff"/></g>') },
  { name: 'opacity-paint', svg: svg('<circle cx="9" cy="12" r="7" fill="#ffffff" fill-opacity="0.3"/><circle cx="15" cy="12" r="7" fill="none" stroke="#ff0000" stroke-width="3" stroke-opacity="0.65"/>') },
  { name: 'units', svg: svg('<rect x="2px" y="2" width="10px" height="6mm" fill="#ffffff"/><circle cx="17" cy="17" r="4pt" fill="#ffffff"/><path d="M2 22 H22" stroke="#ffffff" stroke-width="1mm"/>') },
  { name: 'transforms', svg: svg('<g transform="translate(4 2) scale(0.8)"><path d="M0 0 H20 V20 H0 Z M5 5 V15 H15 V5 Z" fill="#ffffff" fill-rule="evenodd"/></g><g transform="matrix(1 0 0.3 1 -2 0)"><rect x="4" y="18" width="10" height="4" fill="#ffffff"/></g>') },
  { name: 'viewbox-negative-min-y', svg: svg('<path d="M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0m0 3a1 1 0 1 1 0 2 1 1 0 0 1 0-2m-1 4h2v6H7z" fill="#ffffff" fill-rule="evenodd"/>', 'width="16" height="16" viewBox="0 -0.5 16 16"') },
  { name: 'viewbox-offset-wide', svg: svg('<rect x="-4" y="2" width="24" height="8" rx="3" fill="#ffffff"/>', 'width="32" height="16" viewBox="-6 0 32 12"') },
);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  for (const c of CASES) {
    const p = join(dir, `${c.name}.svg`);
    writeFileSync(p, c.svg);
    console.log(p);
  }
}
