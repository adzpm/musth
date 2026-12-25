// The "Pictures" main menu: one full-screen picture per menu item, drawn by
// musth from a scene (a list of layers) or replaced by the user's own
// picture, with the real list made invisible (muxlaunch.ini). This module
// is pure data and arithmetic, with no imports, so the scheme, the renderer,
// the page and the tests can all use it:
//
//   - the eight items, their editable texts and the D-pad patterns of the
//     2606.0 frontend, with the exact focus moves (navMove);
//   - the templates: which layers a scene has and their default geometry;
//   - sceneOps(): a scene turned into drawing operations for one focused
//     item, with colours already resolved, which render.js draws on the
//     canvas (and the tests read directly).

// The frontend's item names, in list order (module/ui/ui_muxshare.h
// LAUNCH_ELEMENTS). The picture for the focused item is looked up under
// these names (common/ui/image.c get_wallpaper_path).
export const MENU_ITEMS = ['explore', 'collection', 'history', 'apps', 'info', 'config', 'reboot', 'shutdown'];

// English defaults; the text is drawn into the pictures, so it does not
// follow the console's language.
export const ITEM_TEXT = {
  explore: { title: 'Explore Content', short: 'Explore', desc: 'Browse your games by system and folder' },
  collection: { title: 'Collection', short: 'Collection', desc: 'The games you gathered into collections' },
  history: { title: 'History', short: 'History', desc: 'Pick up where you left off' },
  apps: { title: 'Applications', short: 'Apps', desc: 'Tools and apps on the console' },
  info: { title: 'Information', short: 'Info', desc: 'System details, activity and tests' },
  config: { title: 'Configuration', short: 'Settings', desc: 'Settings for the console and its menus' },
  reboot: { title: 'Reboot', short: 'Reboot', desc: 'Restart the console' },
  shutdown: { title: 'Shutdown', short: 'Power off', desc: 'Switch the console off' },
};
export const TEXT_LIMITS = { title: 40, short: 16, desc: 80 };

// ---------------------------------------------------------------- D-pad

// The patterns muxlaunch.c has for a menu without a grid, named by what
// they do. `type` is [misc] NAVIGATION_TYPE (common/ui/navigation/grid_nav.h
// enum nav_type); 3 is the 3+5 split without wrapping and is not offered,
// since 5 does the same and wraps.
export const NAV = {
  list: { type: 0, label: 'Up and down, one by one' },
  row: { type: 1, label: 'Left and right, one by one' },
  grid: { type: 2, label: '4×2: left and right one by one, up and down a row' },
  gridWrap: { type: 4, label: '4×2: left and right wrap inside each row' },
  split: { type: 5, label: '3 on top, 5 below' },
};
export const NAV_IDS = Object.keys(NAV);

// Where the focus goes from item `i` when a D-pad key is pressed. From the
// 2606.0 frontend: any type 1-5 swaps the axes (common/platform/input.c
// apply_direction_axis_swap: up->left, down->right, left->up, right->down),
// then module/muxlaunch.c handle_up/down/left/right run with the helpers in
// common/ui/navigation/grid_nav.c. Every move wraps around the list
// (list_nav_move). key: 'up' | 'down' | 'left' | 'right'.
export function navMove(nav, i, key, n = MENU_ITEMS.length) {
  const type = NAV[nav] ? NAV[nav].type : 0;
  const by = (k, dir) => (((i + dir * k) % n) + n) % n;
  const half = Math.floor(n / 2);
  const handleUp = () => {
    if (type === 4 && i % half === 0) return by(half - 1, +1); // misc_even_row_wrap_up_steps
    if (type === 5 && i === 0) return by(2, +1);
    if (type === 5 && i === 3) return by(4, +1);
    return by(1, -1);
  };
  const handleDown = () => {
    if (type === 4 && ((i + 1) % half === 0 || i === n - 1)) return by(half - 1, -1); // misc_even_row_wrap_down_steps
    if (type === 5 && i === 2) return by(2, -1);
    if (type === 5 && i === 7) return by(4, -1);
    return by(1, +1);
  };
  const handleLeft = () => {
    if (type === 2 || type === 4) return by(half, -1); // is_horizontal_misc_nav
    if (type === 3 || type === 5) return { 3: by(3, -1), 4: by(3, -1), 5: by(4, -1), 6: by(5, -1), 7: by(5, -1) }[i] ?? i;
    return i;
  };
  const handleRight = () => {
    if (type === 2 || type === 4) return by(half, +1);
    if (type === 3 || type === 5) return { 0: by(3, +1), 1: by(4, +1), 2: by(5, +1) }[i] ?? i;
    return i;
  };
  const swap = type >= 1 && type <= 5;
  const handler = swap
    ? { up: handleLeft, down: handleRight, left: handleUp, right: handleDown }[key]
    : { up: handleUp, down: handleDown, left: handleLeft, right: handleRight }[key];
  return handler ? handler() : i;
}

// How a template lays out its items: across in one line, or 4x2.
function drawingShape(t) {
  const tiles = templateLayers(t).find((l) => l.kind === 'tiles');
  if (!tiles) return null;
  return { grid: 'grid', split: 'split', column: 'column' }[tiles.props.rule] || 'row';
}

const MISMATCH = {
  row: {
    list: 'Left and right do nothing on the console, while the picture lays the items out across.',
    grid: 'Up and down jump four items on the console, which this row of items does not show.',
    gridWrap: 'Up and down jump four items on the console, which this row of items does not show.',
    split: 'Up and down jump between a row of 3 and a row of 5 on the console, which this picture does not show.',
  },
  grid: {
    list: 'Left and right do nothing on the console, and up and down walk the list order, not the two rows of 4.',
    row: 'Up and down do nothing on the console, and left and right walk the list order, not the two rows of 4.',
    split: 'Up and down jump between a row of 3 and a row of 5 on the console, not this picture\'s two rows of 4.',
  },
  split: {
    list: 'Left and right do nothing on the console, and up and down walk the list order, not the 3 cards and 5 buttons.',
    row: 'Up and down do nothing on the console, so the 5 buttons are reached only by walking the list order.',
    grid: 'Up and down jump four items on the console, not between the 3 cards and the 5 buttons.',
    gridWrap: 'Up and down jump four items on the console, not between the 3 cards and the 5 buttons.',
  },
  column: {
    row: 'Up and down do nothing on the console, while the picture lists the items from top to bottom.',
    grid: 'Left and right jump four items on the console, which this list does not show.',
    gridWrap: 'Left and right jump four items on the console, which this list does not show.',
    split: 'Left and right jump between a row of 3 and a row of 5 on the console, which this list does not show.',
  },
};

// One line when the pattern cannot reach every item or does not match the
// drawing (a 4x2 picture with left-right only: up and down then do nothing).
export function navWarning(t) {
  const nav = t.menu.nav;
  const seen = new Set([0]);
  const todo = [0];
  while (todo.length) {
    const i = todo.pop();
    for (const k of ['up', 'down', 'left', 'right']) {
      const j = navMove(nav, i, k);
      if (!seen.has(j)) {
        seen.add(j);
        todo.push(j);
      }
    }
  }
  if (seen.size < MENU_ITEMS.length) return 'Some items cannot be reached with this D-pad pattern.';
  const shape = drawingShape(t);
  return (shape && MISMATCH[shape][nav]) || '';
}

// ---------------------------------------------------------------- templates

// Layer kinds and the values each can have: [label, kind of control, min,
// max, step] for numbers, or a list of choices. A layer of a template has
// a fixed kind and role; its values start at the template's defaults and
// are kept per template in t.menu.layers[template][role].
const N = (label, min, max, step = 1) => ({ label, min, max, step });
export const PROPS = {
  backdrop: {},
  image: { opacity: N('Opacity', 0, 255, 5) },
  rect: {
    x: N('Left', 0, 640), y: N('Top', 0, 480), w: N('Width', 8, 640), h: N('Height', 8, 480),
    radius: N('Corner radius', 0, 160), border: N('Border width', 0, 12), fillAlpha: N('Fill opacity', 0, 255, 5),
  },
  line: { x: N('Left', 0, 640), y: N('Top', 0, 480), w: N('Length', 2, 640), thick: N('Thickness', 1, 40) },
  text: {
    text: { label: 'Text', text: 40 },
    size: N('Text size', 10, 120), x: N('Left', 0, 640), y: N('Top', 0, 480), w: N('Box width', 40, 640),
    align: { label: 'Alignment', choices: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']] },
  },
  tiles: {
    rule: { label: 'Laid out as', choices: [['row', 'One row'], ['strip', 'Sliding strip of 5'], ['grid', '4×2 grid'], ['carousel', 'Carousel'], ['split', '3 above 5'], ['column', 'List']] },
    w: N('Width', 60, 640), small: N('Lower row height', 20, 200),
    names: { label: 'Names', choices: [['short', 'Short labels'], ['title', 'Full names']] },
    size: N('Tile size', 24, 260), gap: N('Gap', 0, 80), radius: N('Corner radius', 0, 100), border: N('Border width', 0, 12),
    icon: N('Icon size', 12, 140), x: N('Move across', -320, 320), y: N('Top', 0, 480), fillAlpha: N('Fill opacity', 0, 255, 5),
    labels: { label: 'Labels', bool: true }, labelSize: N('Label size', 10, 40),
  },
  tileFocus: { grow: N('Grows by', 0, 60), border: N('Border width', 0, 12), fillAlpha: N('Fill opacity', 0, 255, 5), marker: { label: 'Mark before the name', text: 4 } },
  dots: { y: N('Top', 0, 480), size: N('Dot size', 2, 30), gap: N('Gap', 0, 40) },
};

// The parts a scene's layers show as, with their colour slots in scheme.js
// (SLOTS entries with these part ids) and a short note for the inspector.
export const LAYER_PARTS = {
  picBackdrop: ['Picture backdrop', 'The colour the eight pictures are drawn on; a different "bottom" colour makes it a gradient. Left out when the theme has a moving background, so the video plays behind the pictures.'],
  picImage: ['Backdrop picture', 'A picture of your own under the scene in all eight pictures (640×480, cropped to cover).'],
  picCaption: ['Caption', 'Fixed text, the same in all eight pictures.'],
  picTitle: ['Item name', 'The focused item\'s name; edit the names in Menu pictures.'],
  picDesc: ['Item description', 'One line about the focused item; edit the lines in Menu pictures.'],
  picLine: ['Accent line', ''],
  picPanel: ['Panel', 'A rectangle or, with a large corner radius, a pill.'],
  picTiles: ['Item tiles', 'One tile per item, in the order of the menu. Their icons are the theme\'s own (replace one by clicking it).'],
  picTileFocus: ['Focused tile', 'The tile of the item the picture is for.'],
  picDots: ['Position dots', 'Eight dots, the focused item\'s one drawn long.'],
};

export const TEMPLATES = {
  strip: {
    name: 'Title and icon strip',
    nav: 'row',
    layers: [
      { role: 'backdrop', kind: 'backdrop', part: 'picBackdrop', props: {} },
      { role: 'image', kind: 'image', part: 'picImage', props: { opacity: 255 } },
      { role: 'caption', kind: 'text', part: 'picCaption', bind: 'fixed', props: { text: 'MAIN MENU', size: 15, x: 48, y: 100, w: 544, align: 'left' } },
      { role: 'title', kind: 'text', part: 'picTitle', bind: 'title', props: { text: '', size: 56, x: 48, y: 120, w: 544, align: 'left' } },
      { role: 'line', kind: 'line', part: 'picLine', props: { x: 50, y: 202, w: 96, thick: 4 } },
      { role: 'desc', kind: 'text', part: 'picDesc', bind: 'desc', props: { text: '', size: 20, x: 48, y: 218, w: 544, align: 'left' } },
      { role: 'tiles', kind: 'tiles', part: 'picTiles', props: { rule: 'row', size: 54, gap: 14, radius: 16, border: 0, icon: 28, x: 0, y: 314, fillAlpha: 255, labels: false, labelSize: 13 } },
      { role: 'tileFocus', kind: 'tileFocus', part: 'picTileFocus', props: { grow: 14, border: 3, fillAlpha: 255 } },
      { role: 'dots', kind: 'dots', part: 'picDots', props: { y: 404, size: 7, gap: 10 } },
    ],
  },
  grid: {
    name: '4×2 with description',
    nav: 'grid',
    layers: [
      { role: 'backdrop', kind: 'backdrop', part: 'picBackdrop', props: {} },
      { role: 'image', kind: 'image', part: 'picImage', props: { opacity: 255 } },
      { role: 'panel', kind: 'rect', part: 'picPanel', props: { x: 36, y: 58, w: 568, h: 358, radius: 24, border: 1, fillAlpha: 220 } },
      { role: 'title', kind: 'text', part: 'picTitle', bind: 'title', props: { text: '', size: 26, x: 66, y: 72, w: 508, align: 'left' } },
      { role: 'tiles', kind: 'tiles', part: 'picTiles', props: { rule: 'grid', size: 112, gap: 18, radius: 20, border: 1, icon: 40, x: 0, y: 116, fillAlpha: 255, labels: true, labelSize: 14 } },
      { role: 'tileFocus', kind: 'tileFocus', part: 'picTileFocus', props: { grow: 0, border: 3, fillAlpha: 255 } },
      { role: 'line', kind: 'line', part: 'picLine', props: { x: 66, y: 370, w: 508, thick: 1 } },
      { role: 'desc', kind: 'text', part: 'picDesc', bind: 'desc', props: { text: '', size: 18, x: 66, y: 378, w: 508, align: 'left' } },
    ],
  },
  carousel: {
    name: 'Carousel',
    nav: 'row',
    layers: [
      { role: 'backdrop', kind: 'backdrop', part: 'picBackdrop', props: {} },
      { role: 'image', kind: 'image', part: 'picImage', props: { opacity: 255 } },
      { role: 'title', kind: 'text', part: 'picTitle', bind: 'title', props: { text: '', size: 34, x: 40, y: 70, w: 560, align: 'center' } },
      { role: 'tiles', kind: 'tiles', part: 'picTiles', props: { rule: 'carousel', size: 210, w: 168, gap: 26, radius: 22, border: 0, icon: 72, x: 0, y: 140, fillAlpha: 255, labels: true, labelSize: 18, names: 'short' } },
      { role: 'tileFocus', kind: 'tileFocus', part: 'picTileFocus', props: { grow: 36, border: 4, fillAlpha: 255, marker: '' } },
      { role: 'desc', kind: 'text', part: 'picDesc', bind: 'desc', props: { text: '', size: 18, x: 40, y: 394, w: 560, align: 'center' } },
    ],
  },
  split: {
    name: '3 + 5',
    nav: 'split',
    layers: [
      { role: 'backdrop', kind: 'backdrop', part: 'picBackdrop', props: {} },
      { role: 'image', kind: 'image', part: 'picImage', props: { opacity: 255 } },
      { role: 'tiles', kind: 'tiles', part: 'picTiles', props: { rule: 'split', size: 196, small: 70, w: 592, gap: 12, radius: 14, border: 1, icon: 60, x: 0, y: 64, fillAlpha: 255, labels: true, labelSize: 15, names: 'short' } },
      { role: 'tileFocus', kind: 'tileFocus', part: 'picTileFocus', props: { grow: 0, border: 3, fillAlpha: 255, marker: '' } },
      { role: 'line', kind: 'line', part: 'picLine', props: { x: 24, y: 360, w: 4, thick: 30 } },
      { role: 'title', kind: 'text', part: 'picTitle', bind: 'title', props: { text: '', size: 20, x: 38, y: 356, w: 560, align: 'left' } },
      { role: 'desc', kind: 'text', part: 'picDesc', bind: 'desc', props: { text: '', size: 16, x: 38, y: 384, w: 560, align: 'left' } },
    ],
  },
  prompt: {
    name: 'Prompt list',
    nav: 'list',
    layers: [
      { role: 'backdrop', kind: 'backdrop', part: 'picBackdrop', props: {} },
      { role: 'image', kind: 'image', part: 'picImage', props: { opacity: 255 } },
      { role: 'caption', kind: 'text', part: 'picCaption', bind: 'fixed', props: { text: '~/menu $ ls', size: 18, x: 40, y: 58, w: 560, align: 'left' } },
      { role: 'line', kind: 'line', part: 'picLine', props: { x: 40, y: 88, w: 560, thick: 1 } },
      { role: 'tiles', kind: 'tiles', part: 'picTiles', props: { rule: 'column', size: 32, w: 560, gap: 3, radius: 0, border: 0, icon: 12, x: 0, y: 98, fillAlpha: 0, labels: true, labelSize: 20, names: 'title' } },
      { role: 'tileFocus', kind: 'tileFocus', part: 'picTileFocus', props: { grow: 0, border: 0, fillAlpha: 255, marker: '> ' } },
      { role: 'desc', kind: 'text', part: 'picDesc', bind: 'desc', props: { text: '', size: 16, x: 40, y: 390, w: 560, align: 'left' } },
    ],
  },
};
export const TEMPLATE_IDS = Object.keys(TEMPLATES);
// Templates (and layer values) added after musth.json's shape was first
// settled: a theme saves them only when they differ from these defaults.
export const LATER_TEMPLATES = ['carousel', 'split', 'prompt'];

// What the theme model starts with: every template's layer values (so a
// template keeps your changes when you switch away and back).
export function defaultMenu() {
  const layers = {};
  for (const [id, tpl] of Object.entries(TEMPLATES)) {
    layers[id] = {};
    for (const l of tpl.layers) if (Object.keys(PROPS[l.kind]).length) layers[id][l.role] = { ...l.props };
  }
  const items = {};
  for (const k of MENU_ITEMS) items[k] = { ...ITEM_TEXT[k] };
  return { template: 'strip', nav: 'row', hints: true, title: false, footerText: true, items, own: {}, backdrop: '', layers };
}

// The theme path of one layer value, for the inspector's controls.
export const layerPath = (template, role, prop) => `menu.layers.${template}.${role}.${prop}`;

// Force opened values into range; unknown keys are dropped.
export function cleanLayers(v, def) {
  const out = JSON.parse(JSON.stringify(def));
  if (!v || typeof v !== 'object') return out;
  for (const [tid, tpl] of Object.entries(TEMPLATES)) {
    const given = v[tid];
    if (!given || typeof given !== 'object') continue;
    for (const l of tpl.layers) {
      const g = given[l.role];
      if (!g || typeof g !== 'object' || !out[tid][l.role]) continue;
      for (const [prop, meta] of Object.entries(PROPS[l.kind])) {
        const x = g[prop];
        if (x === undefined) continue;
        if (meta.choices) {
          if (meta.choices.some(([c]) => c === x)) out[tid][l.role][prop] = x;
        } else if (meta.bool) out[tid][l.role][prop] = Boolean(x);
        else if (meta.text) {
          if (typeof x === 'string') out[tid][l.role][prop] = x.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, meta.text);
        } else {
          const n = Number(x);
          if (Number.isFinite(n) && x !== null && x !== '') out[tid][l.role][prop] = Math.min(meta.max, Math.max(meta.min, Math.round(n)));
        }
      }
    }
  }
  return out;
}

export function cleanItems(v) {
  const out = {};
  for (const k of MENU_ITEMS) {
    out[k] = { ...ITEM_TEXT[k] };
    const g = v && typeof v === 'object' ? v[k] : null;
    if (!g || typeof g !== 'object') continue;
    for (const [f, max] of Object.entries(TEXT_LIMITS)) {
      if (typeof g[f] === 'string') out[k][f] = g[f].replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, max);
    }
  }
  return out;
}

// The layers of the theme's template with its values.
export function templateLayers(t) {
  const tpl = TEMPLATES[t.menu.template] || TEMPLATES.strip;
  const vals = (t.menu.layers && t.menu.layers[t.menu.template]) || {};
  return tpl.layers.map((l) => ({ ...l, props: { ...l.props, ...(vals[l.role] || {}) } }));
}

// ---------------------------------------------------------------- scene -> drawing operations

// Where the eight tiles sit for a rule: [{ item, index, x, y }] of their
// top-left corners (the focused tile may also grow around its centre by
// `grow`). In the rules that centre the focused tile (strip, carousel) the
// others move out by half the growth, so every gap stays the same; in the
// fixed layouts nothing moves, so the eight pictures differ only where the
// focus is.
export function tilePositions(p, focus, W = 640, grow = 0) {
  const n = MENU_ITEMS.length;
  // The focused tile grows by round(grow / 2) to the left and the rest to the right.
  const push = (k) => (k < 0 ? -Math.round(grow / 2) : k > 0 ? grow - Math.round(grow / 2) : 0);
  const out = [];
  const at = (i, x, y, w = p.size, h = p.size) => out.push({ item: MENU_ITEMS[i], index: i, x, y, w, h });
  const wrap = (i) => (((i % n) + n) % n);
  if (p.rule === 'grid') {
    const cols = 4;
    const x0 = Math.round((W - (cols * p.size + (cols - 1) * p.gap)) / 2) + p.x;
    for (let i = 0; i < n; i++) at(i, x0 + (i % cols) * (p.size + p.gap), p.y + Math.floor(i / cols) * (p.size + p.gap));
  } else if (p.rule === 'strip') {
    // Five tiles, the focused one in the middle: the strip turns as the
    // focus moves.
    const cx = Math.round(W / 2 - p.size / 2) + p.x;
    for (let k = -2; k <= 2; k++) at(wrap(focus + k), cx + k * (p.size + p.gap) + push(k), p.y);
  } else if (p.rule === 'carousel') {
    // Cards a little taller than wide, the focused one centred; the ones
    // beside it run off the screen edges.
    const w = p.w ?? p.size;
    const h = p.size;
    const cx = Math.round(W / 2 - w / 2) + p.x;
    for (let k = -3; k <= 3; k++) {
      const x = cx + k * (w + p.gap) + push(k);
      if (x + w < 0 || x > W) continue;
      at(wrap(focus + k), x, p.y, w, h);
    }
  } else if (p.rule === 'split') {
    // Items 0-2 as three cards across, 3-7 as five buttons below (the
    // frontend's 3+5 pattern).
    const total = p.w ?? W - 64;
    const x0 = Math.round((W - total) / 2) + p.x;
    const wTop = Math.floor((total - 2 * p.gap) / 3);
    const wLow = Math.floor((total - 4 * p.gap) / 5);
    for (let i = 0; i < 3; i++) at(i, x0 + i * (wTop + p.gap), p.y, wTop, p.size);
    for (let i = 3; i < n; i++) at(i, x0 + (i - 3) * (wLow + p.gap), p.y + p.size + p.gap, wLow, p.small ?? 64);
  } else if (p.rule === 'column') {
    const w = p.w ?? 400;
    const x0 = Math.round((W - w) / 2) + p.x;
    for (let i = 0; i < n; i++) at(i, x0, p.y + i * (p.size + p.gap), w, p.size);
  } else {
    const x0 = Math.round((W - (n * p.size + (n - 1) * p.gap)) / 2) + p.x;
    for (let i = 0; i < n; i++) at(i, x0 + i * (p.size + p.gap), p.y);
  }
  return out;
}

// Where a tile's icon and label go: { icon: { x, y, size } | null,
// label: { x, y, w, h, size, align } | null }. Both stay inside the tile and
// never touch: the label keeps its place (at the bottom, or after the icon in
// a list row), the icon shrinks to the room that is left, and a label that
// would leave the icon no room, or has no room itself, is left out.
const TILE_PAD = 3;
const ICON_LABEL_GAP = 2;
const MIN_ICON = 8;
const MIN_LABEL_W = 16;
// `unit`: icons drawn on a grid of that many units (16 for Bootstrap Icons)
// take the multiple of it nearest the size asked for that fits, so every
// unit is whole pixels; 0 leaves sizes as they come.
export function tileContent(p, x, y, w, h, grow, hasName, unit = 0) {
  const wanted = p.icon + Math.round(grow / 2);
  const fit = (limit) => {
    const s = Math.min(wanted, limit);
    if (!unit || s < unit) return s;
    const near = Math.round(wanted / unit) * unit;
    return near <= limit ? near : Math.floor(limit / unit) * unit;
  };
  if (p.rule === 'column') {
    // A row of a list: the icon at the left, the name after it; the name's
    // size is cut to the row height.
    const labelSize = Math.max(1, Math.min(p.labelSize, Math.floor(h / 1.35)));
    const labelH = Math.round(labelSize * 1.35);
    let iconSize = fit(Math.min(h - 2 * TILE_PAD, w - 2 * TILE_PAD));
    let showIcon = p.icon >= 14 && iconSize >= MIN_ICON;
    const pad = Math.round((h - iconSize) / 2);
    let tx = x + (showIcon ? pad * 2 + iconSize : 12);
    const wantLabel = p.labels && hasName;
    if (wantLabel && showIcon && x + w - 8 - tx < MIN_LABEL_W) {
      showIcon = false;
      tx = x + 12;
    }
    const lw = x + w - 8 - tx;
    return {
      icon: showIcon ? { x: x + pad, y: y + pad, size: iconSize } : null,
      label: wantLabel && lw >= MIN_LABEL_W ? { x: tx, y: y + Math.round((h - labelH) / 2), w: lw, h: labelH, size: labelSize, align: 'left' } : null,
    };
  }
  const labelH = Math.round(p.labelSize * 1.35);
  const labelY = y + h - labelH - Math.round(p.labelSize * 0.5);
  let showLabel = p.labels && hasName && w - 8 >= MIN_LABEL_W && labelY >= y + TILE_PAD;
  if (showLabel && labelY - ICON_LABEL_GAP - (y + TILE_PAD) < MIN_ICON) showLabel = false;
  const roomH = showLabel ? labelY - ICON_LABEL_GAP - (y + TILE_PAD) : h - 2 * TILE_PAD;
  const iconSize = fit(Math.min(roomH, w - 2 * TILE_PAD));
  let icon = null;
  if (iconSize >= MIN_ICON) {
    let iy = showLabel ? y + Math.round((h - labelH - iconSize) / 2) : y + Math.round((h - iconSize) / 2);
    if (showLabel) iy = Math.max(y + TILE_PAD, Math.min(iy, labelY - ICON_LABEL_GAP - iconSize));
    icon = { x: x + Math.round((w - iconSize) / 2), y: iy, size: iconSize };
  }
  return {
    icon,
    label: showLabel ? { x: x + 4, y: labelY, w: w - 8, h: labelH, size: p.labelSize, align: 'center' } : null,
  };
}

// An icon box brought down to a whole number of pixels per unit of a
// `unit`-unit icon, about the same centre (whole pixels). Boxes smaller than
// one pixel per unit stay as they are.
export function onUnit(icon, unit) {
  if (icon.size < unit) return icon;
  const size = Math.floor(icon.size / unit) * unit;
  const d = Math.floor((icon.size - size) / 2);
  return { x: icon.x + d, y: icon.y + d, size };
}

// The scene for the item at `focus` as drawing operations. `col(slot)` gives
// a colour slot's colour. options.backdrop: false leaves the backdrop out
// (a moving background then plays behind the picture). Every operation has
// a `part` (and tiles a `name`) and a hit box for the preview.
//   rect   { x, y, w, h, r, fill, fillEnd, alpha, border, borderColour }
//   line   { x, y, w, h, colour }
//   text   { text, size, x, y, w, h, align, colour }
//   icon   { name, x, y, size, colour }
//   image  { x, y, w, h, alpha }   (the backdrop picture)
export function sceneOps(t, focus, col, { backdrop = true, W = 640, H = 480 } = {}) {
  const ops = [];
  const item = MENU_ITEMS[focus] || MENU_ITEMS[0];
  const texts = t.menu.items[item] || ITEM_TEXT[item];
  for (const l of templateLayers(t)) {
    const p = l.props;
    const part = l.part;
    if (l.kind === 'backdrop') {
      if (backdrop) ops.push({ op: 'rect', part, x: 0, y: 0, w: W, h: H, r: 0, fill: col('pic.backdrop'), fillEnd: col('pic.backdropEnd'), alpha: 255, border: 0, hit: false });
    } else if (l.kind === 'image') {
      if (t.menu.backdrop && p.opacity > 0) ops.push({ op: 'image', part, x: 0, y: 0, w: W, h: H, alpha: p.opacity, hit: false });
    } else if (l.kind === 'rect') {
      ops.push({ op: 'rect', part, x: p.x, y: p.y, w: p.w, h: p.h, r: Math.min(p.radius, Math.floor(Math.min(p.w, p.h) / 2)), fill: col('pic.panel.fill'), fillEnd: col('pic.panel.fill'), alpha: p.fillAlpha, border: p.border, borderColour: col('pic.panel.border') });
    } else if (l.kind === 'line') {
      ops.push({ op: 'line', part, x: p.x, y: p.y, w: p.w, h: p.thick, colour: col('pic.line') });
    } else if (l.kind === 'text') {
      const text = l.bind === 'title' ? texts.title : l.bind === 'desc' ? texts.desc : p.text;
      const slot = { picCaption: 'pic.caption', picTitle: 'pic.title', picDesc: 'pic.desc' }[part];
      if (text) ops.push({ op: 'text', part, text, size: p.size, x: p.x, y: p.y, w: p.w, h: Math.round(p.size * 1.35), align: p.align, colour: col(slot) });
    } else if (l.kind === 'tiles') {
      const fp = (templateLayers(t).find((x) => x.kind === 'tileFocus') || { props: { grow: 0, border: 0, fillAlpha: 255 } }).props;
      for (const pos of tilePositions(p, focus, W, fp.grow)) {
        const on = pos.index === focus;
        const grow = on ? fp.grow : 0;
        const x = pos.x - Math.round(grow / 2);
        const y = pos.y - Math.round(grow / 2);
        const w = pos.w + grow;
        const h = pos.h + grow;
        const size = Math.min(w, h);
        const tilePart = on ? 'picTileFocus' : 'picTiles';
        ops.push({
          op: 'rect', part: tilePart, name: pos.item, group: 'muxlaunch', x, y, w, h, r: Math.min(p.radius + Math.round(grow / 2), Math.floor(size / 2)),
          fill: col(on ? 'pic.tileFocus.fill' : 'pic.tile.fill'), fillEnd: col(on ? 'pic.tileFocus.fill' : 'pic.tile.fill'),
          alpha: on ? fp.fillAlpha : p.fillAlpha, border: on ? fp.border : p.border, borderColour: col(on ? 'pic.tileFocus.border' : 'pic.tile.border'),
        });
        const texts = t.menu.items[pos.item] || ITEM_TEXT[pos.item];
        // In a list the other rows keep the mark's room, so the names stay in
        // one column, as a terminal menu's gutter does: the renderer indents
        // them by the mark's width measured in the theme font (`indent`).
        const indent = fp.marker && !on && p.rule === 'column' ? fp.marker : '';
        const name = (on && fp.marker ? fp.marker : '') + ((p.names ?? 'short') === 'title' ? texts.title : texts.short);
        // A carousel card cut by the screen edge is a plain card: a piece
        // of an icon or of a word reads as a mistake. The focused card is
        // never plain, wherever the strip is moved.
        const cut = p.rule === 'carousel' && !on && (x < 0 || x + w > W);
        const unit = t.icons && t.icons.set === 'bootstrap' ? 16 : 0;
        let box = cut ? { icon: null, label: null } : tileContent(p, x, y, w, h, grow, Boolean(name), unit);
        // The carousel's names share one line: the focused card grows, but
        // its name stays where its neighbours' names are.
        if (p.rule === 'carousel' && on && grow && box.label) {
          const line = tileContent(p, pos.x, pos.y, pos.w, pos.h, 0, true, unit).label;
          // The icon moves up, or shrinks, to stay clear of the name; where it
          // cannot, the name keeps its own place.
          const room = line ? line.y - 2 - (y + 3) : 0;
          if (line && (!box.icon || room >= 8)) {
            let icon = box.icon;
            if (icon && icon.y + icon.size > line.y - 2) {
              const size = Math.min(icon.size, room);
              icon = { x: x + Math.round((w - size) / 2), y: Math.max(y + 3, line.y - 2 - size), size };
            }
            box = { icon, label: { ...box.label, y: line.y } };
          }
        }
        // Bootstrap Icons sit on a 16-unit grid: the icon keeps its centre
        // and comes down to whole pixels per unit, so its edges stay crisp.
        const icon = box.icon && unit ? onUnit(box.icon, unit) : box.icon;
        if (icon) ops.push({ op: 'icon', part: tilePart, name: pos.item, group: 'muxlaunch', ...icon, focused: on, colour: col(on ? 'pic.tileFocus.icon' : 'pic.tile.icon'), hit: false });
        if (box.label) ops.push({ op: 'text', part: tilePart, name: pos.item, text: name, ...box.label, ...(indent ? { indent } : {}), colour: col(on ? 'pic.tileFocus.label' : 'pic.tile.label'), hit: false });
      }
    } else if (l.kind === 'dots') {
      const n = MENU_ITEMS.length;
      const long = p.size * 3;
      const total = (n - 1) * (p.size + p.gap) + long;
      let x = Math.round((W - total) / 2);
      for (let i = 0; i < n; i++) {
        const w = i === focus ? long : p.size;
        ops.push({ op: 'rect', part, x, y: p.y, w, h: p.size, r: Math.floor(p.size / 2), fill: col(i === focus ? 'pic.dotFocus' : 'pic.dot'), fillEnd: col(i === focus ? 'pic.dotFocus' : 'pic.dot'), alpha: 255, border: 0, hit: false });
        x += w + p.gap;
      }
      ops.push({ op: 'hit', part, x: Math.round((W - total) / 2) - 4, y: p.y - 4, w: total + 8, h: p.size + 8 });
    }
  }
  return ops;
}

// Where the eight pictures go in the archive: per-item wallpapers, or, with
// a moving background, the per-item "static" layer full screen behind the
// list (STATIC_ALIGNMENT=3), because the console plays the video in place of
// any wallpaper (common/ui/image.c, common/ui/common.c
// adjust_wallpaper_element).
export function menuPicturePath(res, item, motion) {
  return `${res}/image/${motion ? 'static' : 'wall'}/muxlaunch/${item}.png`;
}

// ---------------------------------------------------------------- decoration

// A wallpaper's decoration: a scene without items, baked into the wallpaper
// PNG. Header and footer bars of the studied themes are transparent and
// their look is drawn here: lines under the header and above the footer, a
// pill or bar under the live hints, a panel behind the list, a frame, a word
// in a corner. Positions follow the theme's header and footer heights.
export const DECOR_PROPS = {
  on: { label: 'Shown', bool: true },
  gap: N('Distance', -20, 80), inset: N('From the sides', 0, 200), thick: N('Thickness', 1, 16),
  pad: N('From the bar edges', 0, 30), radius: N('Corner radius', 0, 120), border: N('Border width', 0, 12),
  fillAlpha: N('Fill opacity', 0, 255, 5),
  text: { label: 'Text', text: 24 }, size: N('Text size', 10, 72), margin: N('From the corner', 0, 160),
  corner: { label: 'Corner', choices: [['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']] },
};

export const DECOR = [
  { role: 'panel', kind: 'rect', part: 'decoPanel', props: { on: false, inset: 8, gap: 6, radius: 12, border: 0, fillAlpha: 140 } },
  { role: 'frame', kind: 'rect', part: 'decoFrame', props: { on: false, inset: 6, radius: 14, border: 2 } },
  { role: 'headerLine', kind: 'line', part: 'decoHeaderLine', props: { on: true, gap: 0, inset: 0, thick: 2 } },
  { role: 'footerLine', kind: 'line', part: 'decoFooterLine', props: { on: true, gap: 0, inset: 0, thick: 2 } },
  { role: 'pill', kind: 'rect', part: 'decoPill', props: { on: false, inset: 10, pad: 5, radius: 20, border: 0, fillAlpha: 255 } },
  { role: 'text', kind: 'text', part: 'decoText', props: { on: false, text: 'musth', size: 16, corner: 'br', margin: 14 } },
];

export const DECOR_PARTS = {
  decoPanel: ['Panel behind the list', 'A rounded panel between the header and the footer, drawn into the wallpaper; the live list sits on it.'],
  decoFrame: ['Frame', 'A border around the screen, inset from the edges.'],
  decoHeaderLine: ['Line under the header', 'Drawn into the wallpaper just below the header; the header bar itself can then be transparent.'],
  decoFooterLine: ['Line above the footer', 'Drawn into the wallpaper just above the footer.'],
  decoPill: ['Footer pill', 'A pill or bar under the live button hints; a large corner radius makes it a pill.'],
  decoText: ['Corner text', 'A word or a short name in a corner of the content area, in the theme font.'],
};

export function defaultDecor() {
  return Object.fromEntries(DECOR.map((l) => [l.role, { ...l.props }]));
}

export function cleanDecor(v) {
  const out = defaultDecor();
  if (!v || typeof v !== 'object') return out;
  for (const l of DECOR) {
    const g = v[l.role];
    if (!g || typeof g !== 'object') continue;
    for (const prop of Object.keys(l.props)) {
      const meta = DECOR_PROPS[prop];
      const x = g[prop];
      if (x === undefined) continue;
      if (meta.choices) {
        if (meta.choices.some(([c]) => c === x)) out[l.role][prop] = x;
      } else if (meta.bool) out[l.role][prop] = Boolean(x);
      else if (meta.text) {
        if (typeof x === 'string') out[l.role][prop] = x.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, meta.text);
      } else {
        const n = Number(x);
        if (Number.isFinite(n) && x !== null && x !== '') out[l.role][prop] = Math.min(meta.max, Math.max(meta.min, Math.round(n)));
      }
    }
  }
  return out;
}

// The decoration as drawing operations (the same ones sceneOps makes), for
// the header and footer heights `hh` and `fh`.
export function decorOps(values, col, { hh, fh, W = 640, H = 480 }) {
  const ops = [];
  for (const l of DECOR) {
    const p = { ...l.props, ...(values && values[l.role]) };
    if (!p.on) continue;
    const part = l.part;
    if (l.role === 'panel') {
      const y = hh + p.gap;
      const h = H - hh - fh - 2 * p.gap;
      ops.push({ op: 'rect', part, x: p.inset, y, w: W - 2 * p.inset, h, r: p.radius, fill: col('deco.panel'), fillEnd: col('deco.panel'), alpha: p.fillAlpha, border: p.border, borderColour: col('deco.panelBorder') });
    } else if (l.role === 'frame') {
      ops.push({ op: 'rect', part, x: p.inset, y: p.inset, w: W - 2 * p.inset, h: H - 2 * p.inset, r: p.radius, fill: col('deco.frame'), fillEnd: col('deco.frame'), alpha: 0, border: p.border, borderColour: col('deco.frame') });
    } else if (l.role === 'headerLine') {
      ops.push({ op: 'line', part, x: p.inset, y: hh + p.gap, w: W - 2 * p.inset, h: p.thick, colour: col('deco.headerLine') });
    } else if (l.role === 'footerLine') {
      ops.push({ op: 'line', part, x: p.inset, y: H - fh - p.thick - p.gap, w: W - 2 * p.inset, h: p.thick, colour: col('deco.footerLine') });
    } else if (l.role === 'pill') {
      ops.push({ op: 'rect', part, x: p.inset, y: H - fh + p.pad, w: W - 2 * p.inset, h: Math.max(4, fh - 2 * p.pad), r: p.radius, fill: col('deco.pill'), fillEnd: col('deco.pill'), alpha: p.fillAlpha, border: p.border, borderColour: col('deco.pillBorder') });
    } else if (l.role === 'text' && p.text) {
      const h = Math.round(p.size * 1.35);
      const w = W - 2 * p.margin;
      const top = p.corner[0] === 't';
      const left = p.corner[1] === 'l';
      ops.push({ op: 'text', part, text: p.text, size: p.size, x: p.margin, y: top ? hh + p.margin : H - fh - p.margin - h, w, h, align: left ? 'left' : 'right', colour: col('deco.text') });
    }
  }
  return ops;
}

// ---------------------------------------------------------------- boot, charge, reboot and shutdown pictures

// The pictures the console shows outside the frontend (internal
// script/var/theme.sh): the boot logo and the bootloader's charge picture
// (converted to BMP on the boot partition), and the reboot and shutdown
// splashes (drawn by musplash). Drawn by musth as a scene without items:
// the background, the theme's name (or a text of your own), a line and a
// caption, in the theme font and colours.
export const SPLASH_ROLES = {
  bootlogo: { label: 'Boot logo', caption: '' },
  charge: { label: 'Charge at boot', caption: 'Charging' },
  reboot: { label: 'Reboot', caption: 'Restarting' },
  shutdown: { label: 'Shutdown', caption: 'Switching off' },
};

export const SPLASH_PROPS = {
  text: { label: 'Text', text: 40 },
  size: N('Text size', 10, 120), y: N('Top', 0, 470),
  align: { label: 'Alignment', choices: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']] },
  on: { label: 'Shown', bool: true }, w: N('Length', 2, 600), thick: N('Thickness', 1, 40),
  x: N('Move across', -40, 40),
};

export const SPLASH = [
  { role: 'backdrop', kind: 'backdrop', part: 'bootBackdrop', props: {} },
  { role: 'title', kind: 'text', part: 'bootTitle', props: { text: '', size: 52, y: 186, align: 'center', x: 0 } },
  { role: 'line', kind: 'line', part: 'bootLine', props: { on: true, w: 72, thick: 4, y: 262, align: 'center', x: 0 } },
  { role: 'caption', kind: 'text', part: 'bootCaption', props: { text: '', size: 20, y: 280, align: 'center', x: 0 } },
];

export const SPLASH_PARTS = {
  bootBackdrop: ['Background', 'The picture\'s background, top to bottom. With a picture of your own it shows through its transparent parts (the console paints it from <role>.json).'],
  bootTitle: ['Name', 'The theme\'s name unless you type another text.'],
  bootLine: ['Line', 'Lines up with the text: centred, or on its left or right edge.'],
  bootCaption: ['Caption', 'A short line with the name.'],
  bootPicture: ['Your picture', 'Your own picture, 640×480.'],
  bootConsole: ['The console\'s own', 'musth writes nothing for this picture, so the console shows its own.'],
};

export function defaultSplash(role) {
  const out = Object.fromEntries(SPLASH.filter((l) => l.kind !== 'backdrop').map((l) => [l.role, { ...l.props }]));
  out.caption.text = SPLASH_ROLES[role].caption;
  return out;
}

export function cleanSplash(v, role) {
  const out = defaultSplash(role);
  if (!v || typeof v !== 'object') return out;
  for (const l of SPLASH) {
    const g = v[l.role];
    if (l.kind === 'backdrop' || !g || typeof g !== 'object') continue;
    for (const prop of Object.keys(out[l.role])) {
      const meta = SPLASH_PROPS[prop];
      const x = g[prop];
      if (x === undefined) continue;
      if (meta.choices) {
        if (meta.choices.some(([c]) => c === x)) out[l.role][prop] = x;
      } else if (meta.bool) out[l.role][prop] = Boolean(x);
      else if (meta.text) {
        if (typeof x === 'string') out[l.role][prop] = x.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, meta.text);
      } else {
        const n = Number(x);
        if (Number.isFinite(n) && x !== null && x !== '') out[l.role][prop] = Math.min(meta.max, Math.max(meta.min, Math.round(n)));
      }
    }
  }
  return out;
}

// The picture as drawing operations. `name`: the theme's name, shown when
// the name layer has no text of its own. `backdrop: false` leaves the
// background out (it is drawn behind a picture of your own).
export function splashOps(values, col, name, { W = 640, H = 480, backdrop = true } = {}) {
  const ops = [];
  const pad = 40;
  for (const l of SPLASH) {
    const p = { ...l.props, ...(values && values[l.role]) };
    const part = l.part;
    if (l.kind === 'backdrop') {
      if (backdrop) ops.push({ op: 'rect', part, x: 0, y: 0, w: W, h: H, r: 0, fill: col('boot.background'), fillEnd: col('boot.gradient'), alpha: 255, border: 0 });
    } else if (l.kind === 'text') {
      const text = l.role === 'title' ? p.text || name : p.text;
      if (text) ops.push({ op: 'text', part, text, size: p.size, x: pad + p.x, y: p.y, w: W - 2 * pad, h: Math.round(p.size * 1.35), align: p.align, colour: col(l.role === 'title' ? 'boot.title' : 'boot.caption') });
    } else if (l.kind === 'line' && p.on) {
      // The line lines up with the text the same way: centred, or on the
      // left or right text edge; `x` moves any layer across, to line its
      // ink up with the others.
      const x = p.align === 'left' ? pad : p.align === 'right' ? W - pad - p.w : Math.round((W - p.w) / 2);
      ops.push({ op: 'line', part, x: x + p.x, y: p.y, w: p.w, h: p.thick, colour: col('boot.line') });
    }
  }
  return ops;
}
