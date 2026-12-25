// Writes the SVG files the export makes for every built-in icon into a
// folder, one per line on stdout, for make-vectors.sh: the musth line set
// (white, at the stroke widths below) and the Bootstrap set the variants use
// (white, filled, with a viewBox offset where an icon is centred), in its
// plain and filled-focus forms and with both button styles;
// tests/exact.test.mjs renders the same set.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ICONS, iconSvg, filledSvg, builtInIcon } from '../../web/icons.js';

export const STROKES = [1.5, 2];
export const SIZES = [12, 20, 24, 25, 30, 33, 34, 36, 48];

export function iconSet() {
  const out = [];
  for (const [group, icons] of Object.entries(ICONS)) {
    for (const [name, parts] of Object.entries(icons)) {
      for (const stroke of STROKES) out.push({ name: `${group}-${name}-${stroke}`, svg: iconSvg(parts, stroke, '#ffffff') });
    }
  }
  // The Bootstrap set: each distinct SVG once.
  const seen = new Set();
  for (const [group, icons] of Object.entries(ICONS)) {
    for (const name of Object.keys(icons)) {
      for (const [form, icons2, focused] of [['plain', { set: 'bootstrap', buttons: 'disc' }, false], ['fill', { set: 'bootstrap', buttons: 'disc', focusFill: true }, true], ['ring', { set: 'bootstrap', buttons: 'ring' }, false]]) {
        const icon = builtInIcon(icons2, group, name, focused);
        if (!icon || !icon.filled) continue;
        const svg = filledSvg(icon, '#ffffff');
        if (seen.has(svg)) continue;
        seen.add(svg);
        out.push({ name: `bs-${group}-${name}-${form}`, svg });
      }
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
