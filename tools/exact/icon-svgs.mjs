// Writes the SVG files the export makes for every built-in icon (white, at
// the stroke widths below) into a folder, one per line on stdout, for
// make-vectors.sh; tests/exact.test.mjs renders the same set.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ICONS, iconSvg } from '../../web/icons.js';

export const STROKES = [1.5, 2];
export const SIZES = [12, 20, 24, 25, 30, 33, 34, 36, 48];

export function iconSet() {
  const out = [];
  for (const [group, icons] of Object.entries(ICONS)) {
    for (const [name, parts] of Object.entries(icons)) {
      for (const stroke of STROKES) out.push({ name: `${group}-${name}-${stroke}`, svg: iconSvg(parts, stroke, '#ffffff') });
    }
  }
  return out;
}

if (process.argv[2]) {
  const dir = process.argv[2];
  for (const { name, svg } of iconSet()) {
    const file = join(dir, `${name}.svg`);
    writeFileSync(file, svg);
    console.log(file);
  }
}
