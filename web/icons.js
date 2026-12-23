// Line icons drawn for musth. Each icon is a list of SVG path strings in a
// 24x24 box. Paths are stroked; a path object with `fill: true` is filled.
// The same data draws the page preview (canvas Path2D) and becomes the SVG
// glyph files in the exported theme, so both always match.

const RING = 'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0z';

function battery(level, charging) {
  const body = { d: 'M4 8h13.5a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5v-5A1.5 1.5 0 0 1 4 8z' };
  const nub = { d: 'M21.5 10.5v3' };
  if (charging) {
    return [body, nub, { d: 'M11.5 9.5l-2.5 3h3l-2.5 3' }];
  }
  const w = Math.round((13 * level) / 100 * 10) / 10;
  const parts = [body, nub];
  if (w > 0) parts.push({ d: `M4.5 10h${w}v4h-${w}z`, fill: true, stroke: false });
  return parts;
}

function header() {
  const out = {
    network_active: [{ d: 'M3 9.5a13 13 0 0 1 18 0' }, { d: 'M6 13a8.5 8.5 0 0 1 12 0' }, { d: 'M9 16.5a4 4 0 0 1 6 0' }, { d: 'M12 19.5v.01' }],
    network_normal: [{ d: 'M9 16.5a4 4 0 0 1 6 0' }, { d: 'M12 19.5v.01' }],
    bluetooth_active: [{ d: 'M7 7l10 10-5 4.5v-19l5 4.5-10 10' }],
    bluetooth_normal: [{ d: 'M7 7l10 10-5 4.5v-19l5 4.5-10 10' }],
  };
  for (let n = 0; n <= 100; n += 10) {
    out[`capacity_${n}`] = battery(n, false);
    out[`capacity_charging_${n}`] = battery(n, true);
  }
  return out;
}

const p = (...ds) => ds.map((d) => (typeof d === 'string' ? { d } : d));

export const ICONS = {
  muxlaunch: {
    explore: p(RING, 'M15.5 8.5l-2.1 4.9-4.9 2.1 2.1-4.9z'),
    collection: p('M7 3.5h10v17l-5-4-5 4z'),
    history: p(RING, 'M12 7.5v4.5l3 2'),
    apps: p('M4.5 4.5h5v5h-5z', 'M14.5 4.5h5v5h-5z', 'M4.5 14.5h5v5h-5z', 'M14.5 14.5h5v5h-5z'),
    info: p(RING, 'M12 11v5.5', 'M12 7.75v.01'),
    config: p('M4 7.5h9', 'M17 7.5h3', 'M17 7.5a2 2 0 1 1-4 0a2 2 0 1 1 4 0z', 'M4 16.5h3', 'M11 16.5h9', 'M11 16.5a2 2 0 1 1-4 0a2 2 0 1 1 4 0z'),
    reboot: p('M20 12a8 8 0 1 1-2.34-5.66', 'M20 4v4h-4'),
    shutdown: p('M12 3.5v8', 'M16.5 6.5a7.5 7.5 0 1 1-9 0'),
  },
  muxconfig: {
    general: p('M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0z', 'M12 3.5v2.5', 'M12 18v2.5', 'M3.5 12h2.5', 'M18 12h2.5', 'M6 6l1.8 1.8', 'M16.2 16.2l1.8 1.8', 'M6 18l1.8-1.8', 'M16.2 7.8l1.8-1.8'),
    custom: p('M12 3.5a8.5 8.5 0 1 0 0 17c1 0 1.5-.7 1.5-1.4 0-.9-.9-1.3-.9-2.2 0-.8.6-1.4 1.4-1.4h2a4.5 4.5 0 0 0 4.5-4.5c0-4.2-3.8-7.5-8.5-7.5z', 'M7.5 12v.01', 'M9.5 8v.01', 'M14.5 8v.01'),
    connect: p('M3 9.5a13 13 0 0 1 18 0', 'M6 13a8.5 8.5 0 0 1 12 0', 'M9 16.5a4 4 0 0 1 6 0', 'M12 19.5v.01'),
    access: p('M15.5 8a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0z', 'M5 20a7 7 0 0 1 14 0'),
    core: p('M7 7h10v10H7z', 'M10 3.5V7', 'M14 3.5V7', 'M10 17v3.5', 'M14 17v3.5', 'M3.5 10H7', 'M3.5 14H7', 'M17 10h3.5', 'M17 14h3.5'),
    power: p('M13 3.5L6.5 13h5l-1 7.5 6.5-9.5h-5z'),
    storage: p('M7 3.5h7l4 4v13H7z', 'M10 7v3', 'M13 7v3'),
    backup: p('M3.5 4.5h17v4h-17z', 'M5 8.5v11h14v-11', 'M10 12.5h4'),
  },
  muxplore: {
    folder: p('M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z'),
    rom: p('M6 3.5h8l4 4v13H6z', 'M10.5 11v5.5l4.5-2.75z'),
    collection: p('M7 3.5h10v17l-5-4-5 4z'),
    history: p(RING, 'M12 7.5v4.5l3 2'),
  },
  footer: {
    a: p(RING, 'M9 16.5l3-9 3 9', 'M10 13.5h4'),
    b: p(RING, 'M9.5 7.5h3a2.25 2.25 0 0 1 0 4.5h-3z', 'M9.5 12h3.5a2.25 2.25 0 0 1 0 4.5H9.5z'),
    c: p(RING, 'M14.8 9.2a4 4 0 1 0 0 5.6'),
    x: p(RING, 'M9.5 8.5l5 7', 'M14.5 8.5l-5 7'),
    y: p(RING, 'M9.5 8l2.5 4 2.5-4', 'M12 12v4.5'),
    z: p(RING, 'M9.5 8.5h5l-5 7h5'),
    menu: p(RING, 'M8.5 9h7', 'M8.5 12h7', 'M8.5 15h7'),
    start: p(RING, 'M10 8.5l5 3.5-5 3.5z'),
    lr: p(RING, 'M9.5 9l-3 3 3 3', 'M14.5 9l3 3-3 3'),
    ud: p(RING, 'M9 9.5l3-3 3 3', 'M9 14.5l3 3 3-3'),
  },
  header: header(),
};

// Icons a user can replace, as "group/name". The battery is one entry for
// every charge level.
export function replaceableIcons() {
  const out = [];
  for (const [group, icons] of Object.entries(ICONS)) {
    if (group === 'header') continue;
    for (const name of Object.keys(icons)) out.push(`${group}/${name}`);
  }
  out.push('header/battery');
  return out;
}

// SVG text for one icon, white strokes on transparent; the frontend
// recolours glyphs with the theme colours.
export function iconSvg(parts, stroke, colour = '#ffffff') {
  const els = parts
    .map((part) => {
      const fill = part.fill ? colour : 'none';
      const st = part.stroke === false ? 'none' : colour;
      return `<path d="${part.d}" fill="${fill}" stroke="${st}"/>`;
    })
    .join('');
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" ' +
    `stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${els}</svg>\n`
  );
}
