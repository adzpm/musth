// The built-in icon sets. "musth": line icons drawn for musth, each a list of
// SVG path strings in a 24x24 box, stroked at the theme's line width (a path
// object with `fill: true` is filled). "bootstrap": Bootstrap Icons
// (web/icons/bootstrap.js, generated; MIT), filled shapes in a 16-unit box.
// The same data draws the page preview (canvas Path2D) and becomes the SVG
// glyph files in the exported theme, so both always match.

import { BI, BOOTSTRAP_VERSION, BOOTSTRAP_LICENSE } from './icons/bootstrap.js';

export { BOOTSTRAP_VERSION, BOOTSTRAP_LICENSE };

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

// ---------------------------------------------------------------- Bootstrap Icons

export const ICON_SETS = [['bootstrap', 'Bootstrap Icons'], ['musth', 'musth line icons']];

// Every slot musth supplies, by the Bootstrap icon that fills it: [outline,
// fill]. The fill form is used where a layout draws an icon on its own (the
// focused tile of a picture menu, the button glyphs as discs); a slot
// without one keeps its outline. One idea per meaning across screens: a
// bookmark is a collection, a clock is history, Wi-Fi is the network.
export const BOOTSTRAP_MAP = {
  muxlaunch: {
    explore: ['compass', 'compass-fill'],
    collection: ['bookmark', 'bookmark-fill'],
    history: ['clock', 'clock-fill'],
    apps: ['grid', 'grid-fill'],
    info: ['info-circle', 'info-circle-fill'],
    config: ['gear', 'gear-fill'],
    reboot: ['arrow-repeat'],
    shutdown: ['power'],
  },
  muxconfig: {
    general: ['sliders2'],
    custom: ['palette'],
    connect: ['wifi'],
    access: ['person'],
    core: ['cpu'],
    power: ['lightning'],
    storage: ['sd-card'],
    backup: ['archive'],
  },
  muxplore: {
    folder: ['folder2'],
    rom: ['controller'],
    collection: ['bookmark'],
    history: ['clock'],
  },
  footer: {
    c: ['c-circle', 'c-circle-fill'],
    start: ['play-circle', 'play-circle-fill'],
  },
  header: {
    network_active: ['wifi'],
    network_normal: ['wifi-1'],
    bluetooth_active: ['bluetooth'],
    bluetooth_normal: ['bluetooth'],
  },
};

// Button glyphs Bootstrap Icons does not have (it letters only C, H, P and
// R): drawn for musth on Bootstrap's own circle, to the grid and weight of
// its lettered icons (c-circle, h-circle, p-circle: cap height 4.002 to 12,
// stems 1.3 units, bars 1.1). Each mark is cut out of the disc or drawn in
// the ring with the even-odd rule, as one path.
export const BUTTON_MARKS = {
  a: 'M5 12L7.35 4.002H8.65L11 12H9.62L9.062 10.1H6.938L6.38 12ZM8 6.486L8.695 8.85H7.305Z',
  b: 'M5.5 4.002H8.4C9.9 4.002 10.8 4.8 10.8 6.05C10.8 6.95 10.25 7.6 9.45 7.8V7.85C10.45 8 11.1 8.75 11.1 9.8C11.1 11.15 10.1 12 8.5 12H5.5Z' +
    'M6.83 5.1V7.35H8.15C8.98 7.35 9.47 6.93 9.47 6.22C9.47 5.52 8.98 5.1 8.2 5.1Z' +
    'M6.83 8.4V10.9H8.35C9.27 10.9 9.77 10.47 9.77 9.65C9.77 8.83 9.22 8.4 8.25 8.4Z',
  x: 'M5.1 4.002H6.6L8 6.606L9.4 4.002H10.9L8.75 8.001L10.9 12H9.4L8 9.396L6.6 12H5.1L7.25 8.001Z',
  y: 'M5 4.002H6.5L8 6.785L9.5 4.002H11L8.665 8.334V12H7.335V8.334Z',
  z: 'M5.3 4.002H10.7V5.17L6.9 10.83H10.7V12H5.3V10.83L9.1 5.17H5.3Z',
  menu: 'M5.65 4.55H10.35A.65 .65 0 0 1 10.35 5.85H5.65A.65 .65 0 0 1 5.65 4.55Z' +
    'M5.65 7.35H10.35A.65 .65 0 0 1 10.35 8.65H5.65A.65 .65 0 0 1 5.65 7.35Z' +
    'M5.65 10.15H10.35A.65 .65 0 0 1 10.35 11.45H5.65A.65 .65 0 0 1 5.65 10.15Z',
  lr: 'M4.5 8L7.2 5.3V10.7ZM11.5 8L8.8 5.3V10.7Z',
  ud: 'M8 4.5L10.7 7.2H5.3ZM8 11.5L10.7 8.8H5.3Z',
};

const one = (name) => ({ box: 16, filled: true, parts: BI[name].parts });

// The battery at every level: Bootstrap's battery outline with its own
// inner bar (battery-half and battery-full draw it 5 and 10 units long), one
// unit per ten percent; empty is `battery`, charging is `battery-charging`.
function bootstrapBattery(level) {
  if (level <= 0) return one('battery');
  if (level === 50) return one('battery-half');
  if (level >= 100) return one('battery-full');
  const full = BI['battery-full'].parts;
  return { box: 16, filled: true, parts: [{ d: `M2 6h${level / 10}v4H2z` }, full[1]] };
}

// The Bootstrap icon for group/name, or null when the set has no slot for
// it. `fill`: the fill form where the slot has one. `buttons`: 'disc' (the
// button glyphs filled, the mark cut out) or 'ring'.
export function bootstrapIcon(group, name, { fill = false, buttons = 'disc' } = {}) {
  if (group === 'header' && name.startsWith('capacity_')) {
    if (name.startsWith('capacity_charging_')) return one('battery-charging');
    return bootstrapBattery(Number(name.slice('capacity_'.length)));
  }
  if (group === 'footer') {
    const disc = buttons !== 'ring';
    if (BUTTON_MARKS[name]) {
      const base = disc ? BI['circle-fill'].parts[0].d : BI.circle.parts[0].d;
      return { box: 16, filled: true, drawn: true, parts: [{ d: base + BUTTON_MARKS[name], rule: 'evenodd' }] };
    }
  }
  const names = BOOTSTRAP_MAP[group] && BOOTSTRAP_MAP[group][name];
  if (!names) return null;
  const wantFill = group === 'footer' ? buttons !== 'ring' : fill;
  return one(wantFill && names[1] ? names[1] : names[0]);
}

// The Bootstrap names a slot can show (the mapping sheet and the tests).
export function bootstrapNames(group, name) {
  if (group === 'header' && name.startsWith('capacity_charging_')) return ['battery-charging'];
  if (group === 'header' && name.startsWith('capacity_')) {
    const n = Number(name.slice('capacity_'.length));
    return n === 0 ? ['battery'] : n === 50 ? ['battery-half'] : ['battery-full'];
  }
  if (group === 'footer' && BUTTON_MARKS[name]) return ['circle', 'circle-fill'];
  return (BOOTSTRAP_MAP[group] && BOOTSTRAP_MAP[group][name]) || [];
}

// The built-in icon of the theme's set for group/name, as { box, parts,
// filled }, or null. `icons` is the theme's icons section; `focused` asks
// for the fill form where the theme wants focused tiles filled.
export function builtInIcon(icons, group, name, focused = false) {
  if (icons && icons.set === 'bootstrap') {
    return bootstrapIcon(group, name, { fill: Boolean(focused && icons.focusFill), buttons: icons.buttons });
  }
  const parts = ICONS[group] && ICONS[group][name];
  return parts ? { box: 24, filled: false, parts } : null;
}

// Icons a user can replace, as "group/name". The battery is one entry for
// every charge level.
export function replaceableIcons() {
  const out = [];
  for (const [group, icons] of Object.entries(ICONS)) {
    for (const name of Object.keys(icons)) if (!name.startsWith('capacity_')) out.push(`${group}/${name}`);
  }
  out.push('header/battery');
  return out;
}

// SVG text for one Bootstrap icon in one colour: its paths and fill rules
// only, which plutosvg draws as a browser does (no class, no currentColor).
export function filledSvg(icon, colour = '#ffffff') {
  const els = icon.parts.map((p) => `<path d="${p.d}" fill="${colour}"${p.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''}/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${icon.box}" height="${icon.box}" viewBox="0 0 ${icon.box} ${icon.box}">${els}</svg>\n`;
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
