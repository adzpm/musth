import { DEFAULT_THEME, normalize, schemeFiles, themeEntries, slug, SCREEN, iconKind, MAX_ICON_BYTES, motionOn, MOTION_FPS, MAX_VIDEO_BYTES, SLOTS, col, slotState, slotsUsing, addColor, renameColor, setColor, removeColor, linkSlot, ownSlot, MAX_COLORS } from './scheme.js';
import { makeMp4, mp4VideoCodec } from './mp4.js';
import { paintMotion } from './motion.js';
import { FONTS, fontById } from './fonts.js';
import { makeZip } from './zip.js';
import { drawScreen, drawIcon, fontMetrics, itemCount, OVERLAYS } from './render.js';
import { ICONS } from './icons.js';
import { GLYPHS } from './glyphs.js';
import { layout } from './scheme.js';

const TOKEN = document.querySelector('meta[name="musth-token"]').content;
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- state

let theme = normalize(DEFAULT_THEME);
let screen = 'main';
const focus = { main: 0, content: 1, settings: 0, passcode: 0 };
const preview = { showTitle: false, playMotion: true, overlay: 'none' };
let wallpaperImg = null; // decoded theme.wallpaper.image
const fontCache = new Map(); // id -> { family, bytes, metrics, license }

// ---------------------------------------------------------------- controls

// Each control edits one path of the theme model.
const GROUPS = [
  ['Colours', [
    ['colors', 'palette', 'Colours', null, null,
      'Your colours. Every part colour either uses one of these by name, so changing it here changes every part that uses it, or has a colour of its own.'],
  ]],
  ['Wallpaper', [
    ['wallpaper.mode', 'seg', 'Kind', [['flat', 'Flat'], ['gradient', 'Gradient'], ['image', 'Image']]],
    ['screen.background', 'slot', 'Background'],
    ['screen.gradient', 'slot', 'Gradient to', null, (t) => t.wallpaper.mode === 'gradient'],
    ['wallpaper.direction', 'seg', 'Direction', [['vertical', 'Down'], ['horizontal', 'Across']], (t) => t.wallpaper.mode === 'gradient'],
    ['wallpaper.image', 'file', 'Image', null, (t) => t.wallpaper.mode === 'image'],
    ['wallpaper.darken', 'range', 'Darken', [0, 200, 5], (t) => t.wallpaper.mode === 'image'],
    ['wallpaper.motion.kind', 'seg', 'Moving', [['none', 'Off'], ['drift', 'Drift'], ['tide', 'Tide'], ['video', 'Own video']]],
    ['wallpaper.motion.video', 'video', 'Video or frames', null, (t) => t.wallpaper.motion.kind === 'video',
      'An H.264 MP4 (as the stock theme uses), or several pictures in order, which become one at 12 frames a second.'],
    ['wallpaper.motion.seconds', 'range', 'Loop length, s', [3, 30, 1], (t) => ['drift', 'tide'].includes(t.wallpaper.motion.kind)],
    ['motion.colour', 'slot', 'Moving colour', null, (t) => ['drift', 'tide'].includes(t.wallpaper.motion.kind) && t.wallpaper.mode !== 'gradient'],
    ['motion.light', 'slot', 'Moving light', null, (t) => ['drift', 'tide'].includes(t.wallpaper.motion.kind)],
    ['wallpaper.motion.scope', 'seg', 'Plays on', [['main', 'Main menu'], ['all', 'Every screen']], (t) => t.wallpaper.motion.kind !== 'none'],
    ['wallpaper.motion.saver', 'check', 'Also as screensaver', null, (t) => t.wallpaper.motion.kind !== 'none',
      'Used when the console\'s screensaver is set to play the theme video. Moving backgrounds need Video Wallpaper on in the console\'s Customisation; with it off the first frame shows.'],
    ['preview.playMotion', 'check', 'Play in preview', null, (t) => t.wallpaper.motion.kind !== 'none'],
  ]],
  ['Font', [
    ['font.id', 'select', 'Typeface', FONTS.map((f) => [f.id, f.name])],
    ['font.list', 'range', 'List size', [12, 40, 1]],
    ['font.header', 'range', 'Header size', [12, 36, 1]],
    ['font.footer', 'range', 'Footer size', [12, 32, 1]],
    ['font.panel', 'range', 'Menu label size', [12, 36, 1]],
  ]],
  ['Lists', [
    ['list.items', 'range', 'Items per screen', [4, 12, 1]],
    ['list.padLeft', 'range', 'Left padding', [4, 60, 1]],
    ['list.radius', 'range', 'Corner radius', [0, 40, 1]],
    ['list.focusFill', 'range', 'Focus fill', [0, 255, 5]],
    ['list.mark', 'seg', 'Focus mark', [['none', 'None'], ['left', 'Left'], ['bottom', 'Under'], ['frame', 'Frame']]],
    ['list.markWidth', 'range', 'Mark width', [1, 10, 1], (t) => t.list.mark !== 'none'],
    ['list.panelAlpha', 'range', 'Item fill', [0, 255, 5]],
    ['list.margin', 'range', 'Side margin', [0, 80, 2]],
    ['list.glyphs', 'check', 'Icons in lists'],
    ['list.longNames', 'seg', 'Long names', [['scroll', 'Scroll'], ['wrap', 'Wrap']], null,
      'Scroll: a focused name that does not fit scrolls; how fast and whether at all are console settings (Interface Options). Wrap: it breaks onto a second line and never moves.'],
    ['list.counterHide', 'range', 'Counter hides after, s', [0, 5, 0.5], null, '0 keeps the "3 / 12" counter shown; otherwise it disappears this long after each move.'],
    ['boxart.listWidth', 'range', 'List width beside box art', [240, 480, 4]],
  ]],
  ['Main menu', [
    ['launcher.layout', 'seg', 'Layout', [['list', 'List'], ['grid', 'Grid 4×2'], ['row', 'Row'], ['rail', 'Rail']]],
    ['launcher.columns', 'seg', 'Icons in row', [['3', '3'], ['5', '5']], (t) => t.launcher.layout === 'row'],
    ['launcher.labels', 'seg', 'Labels', [['current', 'Name bar'], ['below', 'Under icons'], ['none', 'None']], (t) => t.launcher.layout !== 'list' && t.launcher.layout !== 'rail'],
    ['launcher.labels', 'seg', 'Name beside', [['current', 'On'], ['none', 'Off']], (t) => t.launcher.layout === 'rail'],
    ['launcher.iconSize', 'range', 'Icon size', [24, 140, 2], (t) => t.launcher.layout !== 'list'],
    ['launcher.cellRadius', 'range', 'Cell radius', [0, 80, 1], (t) => t.launcher.layout !== 'list'],
    ['launcher.cellAlpha', 'range', 'Cell fill', [0, 255, 5], (t) => t.launcher.layout !== 'list'],
  ]],
  ['Header and footer', [
    ['header.height', 'range', 'Header height', [24, 72, 1]],
    ['header.bar', 'slot', 'Header bar colour'],
    ['header.barAlpha', 'range', 'Header bar', [0, 255, 5]],
    ['header.clock', 'seg', 'Clock', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['hidden', 'Off']]],
    ['header.battery', 'check', 'Battery'],
    ['footer.height', 'range', 'Footer height', [24, 72, 1]],
    ['footer.bar', 'slot', 'Footer bar colour'],
    ['footer.barAlpha', 'range', 'Footer bar', [0, 255, 5]],
    ['footer.hints', 'select', 'Button hints', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['around', 'Spread, space around'], ['between', 'Spread, space between'], ['evenly', 'Spread, even space'], ['hidden', 'Off']]],
  ]],
  ['Icons', [
    ['icons.stroke', 'range', 'Line width', [1, 3, 0.05]],
    ['icons.tint', 'check', 'Tint with theme colours', null, null,
      'Off: your own icons keep their colours, built-in ones use the Icons colour, and focus no longer changes an icon\'s colour. Battery icons are always tinted.'],
    ['icons.custom', 'resetIcons', 'Your icons', null, null, 'Click an icon in the preview to replace it with an SVG or PNG.'],
  ]],
  ['Preview only', [
    ['preview.showTitle', 'check', 'Screen title', null, null,
      'muOS shows the screen title only when Interface Options asks for it; a theme cannot switch it on.'],
  ]],
];

function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const target = keys.reduce((o, k) => (o[k] = o[k] || {}), obj);
  target[last] = value;
}

const bindings = [];
const usedIds = new Set();

// One control row for a spec [path, kind, label, options, when, note].
function makeRow(spec, prefix = 'c-') {
  const [path, kind, text, opts, when, note] = spec;
  if (kind === 'slot') return { ...slotRow(path, text), when };
  if (kind === 'palette') return paletteEditor(note);
  const row = document.createElement('div');
  row.className = 'row';
  let id = prefix + path.replace(/\./g, '-');
  while (document.getElementById(id) || (prefix === 'c-' && usedIds.has(id))) id += '-2';
  usedIds.add(id);
  const lab = document.createElement(kind === 'seg' ? 'span' : 'label');
  lab.textContent = text;
  if (kind !== 'seg') lab.htmlFor = id;
  row.append(lab);
  const box = document.createElement('div');
  box.className = 'pair';
  row.append(box);
  const isPreview = path.startsWith('preview.');
  const read = () => (isPreview ? getPath({ preview }, path) : getPath(theme, path));
  const write = (v) => {
    if (isPreview) preview[path.split('.')[1]] = v;
    else {
      const next = JSON.parse(JSON.stringify(theme));
      setPath(next, path, v);
      theme = normalize(next);
    }
    changed(path);
  };
  let sync;
  if (kind === 'color') {
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.id = id;
    const hexIn = document.createElement('input');
    hexIn.type = 'text';
    hexIn.className = 'hex';
    hexIn.maxLength = 7;
    hexIn.spellcheck = false;
    hexIn.setAttribute('aria-label', text + ' hex');
    picker.addEventListener('input', () => write(picker.value));
    hexIn.addEventListener('change', () => write(hexIn.value));
    box.append(picker, hexIn);
    sync = () => {
      picker.value = read();
      if (document.activeElement !== hexIn) hexIn.value = read();
    };
  } else if (kind === 'auto') {
    // A number that may be left to the builder (null): shows the value in
    // use and an Auto button to hand it back.
    const [min, max, step, autoOf] = opts;
    const r = document.createElement('input');
    r.type = 'range';
    r.id = id;
    Object.assign(r, { min, max, step });
    const out = document.createElement('output');
    const auto = document.createElement('button');
    auto.type = 'button';
    auto.className = 'link';
    auto.addEventListener('click', () => write(null));
    r.addEventListener('input', () => write(Number(r.value)));
    box.append(r, out, auto);
    sync = () => {
      const v = read();
      const shown = v === null ? autoOf(theme, layout(theme)) : v;
      r.value = shown;
      out.textContent = shown;
      auto.disabled = v === null;
      auto.textContent = v === null ? 'auto' : 'Auto';
      row.classList.toggle('unlinked', v !== null);
    };
  } else if (kind === 'range') {
    const [min, max, step] = opts;
    const r = document.createElement('input');
    r.type = 'range';
    r.id = id;
    Object.assign(r, { min, max, step });
    const out = document.createElement('output');
    r.addEventListener('input', () => write(Number(r.value)));
    box.append(r, out);
    sync = () => {
      r.value = read();
      out.textContent = read();
    };
  } else if (kind === 'seg') {
    const seg = document.createElement('div');
    seg.className = 'seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', text);
    for (const [value, name] of opts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = name;
      b.dataset.value = value;
      b.addEventListener('click', () => write(/^\d+$/.test(value) ? Number(value) : value));
      seg.append(b);
    }
    box.append(seg);
    sync = () => {
      for (const b of seg.children) b.setAttribute('aria-pressed', String(String(read() ?? '') === b.dataset.value));
    };
  } else if (kind === 'select') {
    const s = document.createElement('select');
    s.id = id;
    for (const [value, name] of opts) s.append(new Option(name, value));
    s.addEventListener('change', () => write(s.value));
    box.append(s);
    sync = () => {
      s.value = read();
    };
  } else if (kind === 'check') {
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.id = id;
    c.addEventListener('change', () => write(c.checked));
    box.append(c);
    sync = () => {
      c.checked = Boolean(read());
    };
  } else if (kind === 'video') {
    const f = document.createElement('input');
    f.type = 'file';
    f.id = id;
    f.multiple = true;
    f.accept = 'video/mp4,.mp4,image/png,image/jpeg,image/webp';
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.textContent = 'Clear';
    f.addEventListener('change', async () => {
      const files = [...f.files];
      f.value = '';
      if (!files.length) return;
      try {
        write(await readMotionFiles(files));
      } catch (e) {
        fail(e);
      }
    });
    clear.addEventListener('click', () => write(''));
    box.append(f, clear);
    sync = () => {
      clear.disabled = !read();
    };
  } else if (kind === 'resetIcons') {
    const info = document.createElement('span');
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = 'Use all built-in';
    reset.addEventListener('click', () => write({}));
    box.append(info, reset);
    sync = () => {
      const n = Object.keys(read() || {}).length;
      info.textContent = n ? `${n} replaced` : 'none';
      reset.disabled = !n;
    };
  } else if (kind === 'file') {
    const f = document.createElement('input');
    f.type = 'file';
    f.id = id;
    f.accept = 'image/png,image/jpeg,image/webp';
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.textContent = 'Clear';
    f.addEventListener('change', async () => {
      if (f.files[0]) write(await coverImage(f.files[0]));
      f.value = '';
    });
    clear.addEventListener('click', () => write(''));
    box.append(f, clear);
    sync = () => {
      clear.disabled = !read();
    };
  }
  if (note) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = note;
    row.append(document.createElement('span'), p);
  }
  return { row, sync, when };
}

function buildControls() {
  const root = $('controls');
  for (const [title, items] of GROUPS) {
    const g = document.createElement('section');
    g.className = 'group';
    const h = document.createElement('h2');
    h.textContent = title;
    g.append(h);
    for (const spec of items) {
      const b = makeRow(spec);
      g.append(b.row);
      bindings.push(b);
    }
    root.append(g);
  }
  buildTextGroup(root);
  buildOverlayGroup(root);
}

// The overlays in the side panel: which one the preview shows, and each
// one's colours and geometry (the same rows as its quick editor).
function buildOverlayGroup(root) {
  const g = document.createElement('section');
  g.className = 'group';
  const h = document.createElement('h2');
  h.textContent = 'Overlays';
  g.append(h);
  const pick = makeRow(['preview.overlay', 'select', 'Show over preview', OVERLAYS]);
  g.append(pick.row);
  bindings.push(pick);
  const seen = new Set();
  for (const [id, part] of [['message', 'ovMessage'], ['help', 'ovHelp'], ['dialog', 'ovDialog'], ['volume', 'ovBar'], ['progress', 'ovProgress'], ['keyboard', 'ovKeyboard'], ['loading', 'ovLoading'], ['charging', 'ovCharging'], ['terminal', 'ovTerminal'], ['video', 'ovVideo']]) {
    if (seen.has(part)) continue;
    seen.add(part);
    const [title, paths, note] = EDITORS[part];
    const d = document.createElement('details');
    d.className = 'ov-block';
    const sum = document.createElement('summary');
    sum.textContent = title;
    d.append(sum);
    d.addEventListener('toggle', () => {
      if (d.open) {
        preview.overlay = id;
        changed();
      }
    });
    for (const b of slotRows({ id: part })) {
      d.append(b.row);
      bindings.push(b);
    }
    for (const path of paths) {
      for (const spec of specsFor(path)) {
        if (path.startsWith('font.')) continue;
        const b = makeRow(spec, 'p-');
        d.append(b.row);
        bindings.push(b);
      }
    }
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = note;
    d.append(p);
    bindings.push(...textRows(part, d, 'p-'));
    g.append(d);
  }
  root.append(g);
}

// Side panel: where the text of every part sits, the same rows as the
// "Text" section of each quick editor.
function buildTextGroup(root) {
  const g = document.createElement('section');
  g.className = 'group';
  const h = document.createElement('h2');
  h.textContent = 'Text placement';
  g.append(h);
  for (const part of ['header', 'clock', 'hint', 'item', 'counter', 'cell', 'nameLabel']) {
    const d = document.createElement('details');
    d.className = 'ov-block';
    const sum = document.createElement('summary');
    sum.textContent = part === 'item' ? 'List items and focused item' : part === 'header' ? 'Screen title' : EDITORS[part][0];
    d.append(sum);
    bindings.push(...textRows(part, d, 't-'));
    g.append(d);
  }
  const p = document.createElement('p');
  p.className = 'hint';
  p.textContent = 'Overlay text is under Overlays below.';
  g.append(p);
  root.append(g);
}

function syncControls() {
  $('name').value = theme.name;
  $('overlay-pick').value = preview.overlay;
  for (const b of [...bindings, ...quickBindings]) {
    b.row.hidden = b.when ? !b.when(theme) : false;
    b.sync();
  }
}

// ---------------------------------------------------------------- quick editor

// What a click on each part of the preview edits. Paths point at the same
// controls as the left panel, so both stay in sync.
const EDITORS = {
  background: ['Background', ['wallpaper.mode', 'wallpaper.direction', 'wallpaper.image', 'wallpaper.darken', 'wallpaper.motion.kind', 'wallpaper.motion.video', 'wallpaper.motion.seconds', 'wallpaper.motion.scope'],
    'A background has no size, radius or padding of its own.'],
  header: ['Header bar', ['header.barAlpha', 'header.height'],
    'The bar always spans the screen with square corners; 2606.0 has no radius, border or margin for it.'],
  clock: ['Clock', ['font.header', 'font.id']],
  battery: ['Battery', ['header.battery', 'geo.statusPadLeft', 'geo.statusPadRight', 'geo.headerTextPadTop', 'geo.headerTextPadBottom'],
    'The percentage takes the battery colour too. Wi-Fi and Bluetooth icons show only when the console\'s settings show them. The icon is as tall as the header.'],
  footer: ['Footer bar', ['footer.barAlpha', 'footer.height'],
    'The bar always spans the screen with square corners; 2606.0 has no radius, border or margin for it.'],
  hint: ['Button hints', ['font.footer', 'geo.hintIconSize'],
    'The same hints appear in the help window and dialogs.'],
  item: ['List items', ['font.list', 'list.panelAlpha', 'list.radius', 'list.items', 'list.margin', 'geo.listTop', 'geo.itemMarkWidth', 'font.id'],
    'Corner radius is one key for focused and other rows (LIST_DEFAULT_RADIUS). Row height comes from items per screen; rows are 2 px apart, fixed.'],
  focusItem: ['Focused item', ['list.focusFill', 'list.mark', 'list.markWidth', 'list.radius', 'list.longNames'],
    'Corner radius is shared with the other rows (LIST_DEFAULT_RADIUS). The mark width moves the text right by the same amount.'],
  icon: ['List icons', ['list.glyphs', 'icons.stroke', 'geo.listIconSize', 'list.padLeft', 'geo.glyphGap'],
    'Left padding also sets where text starts when icons are off (LIST_DEFAULT_GLYPH_PAD_LEFT).'],
  counter: ['Counter', ['font.list', 'list.counterHide', 'geo.counterRadius', 'geo.counterBorder'],
    'The badge uses the list font and is as big as its text plus padding and border.'],
  boxart: ['Box art area', ['boxart.listWidth', 'geo.boxartRadius'], 'The picture itself, its size and where it sits are console settings; the theme sets where the list ends and the corner radius.'],
  cell: ['Menu cells', ['launcher.cellAlpha', 'launcher.cellRadius', 'geo.cellSize', 'geo.cellGap', 'geo.gridOffsetX', 'geo.gridOffsetY', 'geo.cellBorder', 'launcher.layout', 'launcher.columns', 'launcher.labels', 'font.panel'],
    'Radius, size and frame width are shared by focused and other cells (CELL_RADIUS, CELL_WIDTH/HEIGHT, CELL_BORDER_WIDTH).'],
  cellFocus: ['Focused cell', ['launcher.cellRadius', 'geo.cellSize', 'geo.cellBorder'],
    'Radius, size and frame width are shared with the other cells; 2606.0 has one key for each.'],
  cellIcon: ['Menu icons', ['launcher.iconSize', 'icons.stroke', 'geo.cellIconTop']],
  nameLabel: ['Name label', ['launcher.labels', 'font.panel', 'geo.labelWidth', 'geo.labelHeight', 'geo.labelRadius', 'geo.labelBorder']],
  ovMessage: ['Message box', ['geo.msgRadius', 'font.list'],
    'Notices and toasts, and the "saved" kind of message. The border takes the success, warning or error colour for notices of that level. Width (screen minus 25 px), place (5 px above the footer) and border width (2 px) are fixed in 2606.0; it uses the list font.'],
  ovHelp: ['Help window', ['geo.helpRadius', 'font.list'],
    'Opened with MENU. Size (90% of the screen), the dark veil behind it, inner padding and border widths are fixed in 2606.0. Its colours and radius also paint the progress window.'],
  ovDialog: ['Confirm dialog', ['geo.dlgRadius', 'geo.dlgSelRadius'],
    'Width (60% of the screen), padding and its 1 px border are fixed. Text shadows (DIALOGUE_SHADOW_*) exist in the format but are not offered.'],
  ovBar: ['Volume and brightness bar', ['geo.barWidth', 'geo.barHeight', 'geo.barY', 'geo.barRadius', 'geo.barProgressWidth', 'geo.barProgressHeight', 'geo.barProgressRadius'],
    'One set of keys draws both bars; the track, level and level radius also paint the progress window. The border is 2 px, fixed. The icon is the system\'s bar icon (replace it in the Icons tab); the preview only marks its place.'],
  ovProgress: ['Progress window', ['geo.helpRadius', 'geo.barProgressRadius'],
    'Shown while a theme or archive installs. It has no keys of its own: help window colours and radius, the bar track and level, and the confirm dialog\'s dimming.',
    ['help.fill', 'help.fillAlpha', 'help.border', 'help.borderAlpha', 'help.title', 'help.text', 'bar.track', 'bar.trackAlpha', 'bar.value', 'bar.valueAlpha', 'dlg.dim']],
  ovKeyboard: ['Keyboard', ['geo.oskRadius', 'geo.oskKeyRadius'],
    'Its size (5/6 by 5/9 of the screen), key gaps and border widths (2 px, keys 1 px, focused key 3 px) are fixed in 2606.0. Key shadows exist but are not offered.'],
  ovLoading: ['Loading screen', [],
    'Shown by muxmessage while content starts and for other waits. It fills the screen; the text band is a third of the screen tall and this value moves it from the centre.'],
  ovCharging: ['Charging screen', [],
    'Shown when the console charges while switched off; the band is a quarter of the screen tall and this value moves it from the centre.'],
  roll: ['Passcode digits', ['geo.rollRadius'],
    'The passcode screen asks for the code before a protected action. Six rollers, 80 x 320 px each, spread evenly; their size, the 24 px line gap and the digits\' font (the console\'s own, 32 px) are fixed in 2606.0. The chosen row here is the one in columns without focus.'],
  rollFocus: ['Focused column', ['geo.rollSelectRadius', 'geo.rollBorderRadius'],
    'The outline is 2 px, 5 px outside the roller (fixed); its radius is ROLL_BORDER_RADIUS. The chosen digit\'s colour is shared with the other columns.'],
  ovTerminal: ['Terminal', ['geo.terminalSize'],
    'The terminal app and scripts that show their output. The font is the console\'s own monospace (a theme may ship font/muterm.ttf; musth does not). Colours and size set in the console\'s terminal options win over the theme.'],
  ovVideo: ['Video player', [],
    'The playtime badge and, for two seconds after a seek, the timeline. Their boxes are fixed black at 140 with 4 px corners; the text uses the footer font; the bar uses the bar track and level (shared). The badge icon is the system one unless replaced in the Icons tab (muxmedia/playtime). Games show the same kind of badge for playtime and FPS.',
    ['footer.text', 'bar.track', 'bar.trackAlpha', 'bar.value', 'bar.valueAlpha', 'listIcon.normal']],
};

// Where each part's text sits: the controls 2606.0 offers for it (an
// alignment switch where a key exists, paddings and offsets where keys
// exist) and a short line on what the format does not allow. Shown as a
// "Text" section in the quick editor and in the side panel's Text group.
const LIST_TEXT = ['geo.listAlign', 'geo.listTextPadTop', 'geo.listTextPadRight', 'list.padLeft', 'geo.glyphGap'];
const LIST_NOTE = 'Shared by focused and other rows. Main menu and settings names always start at the left. Content list rows can shrink to their names and line up centre or right of the whole screen, under the box art (CONTENT_ALIGNMENT). Padding top moves names down and cuts as much off their bottom. FONT_LIST_PAD_LEFT (replaced by the icon paddings) and FONT_LIST_PAD_BOTTOM (only trims option values) are not offered.';
const TEXT = {
  header: [['geo.titleAlign', 'geo.titlePadLeft', 'geo.titlePadRight', 'geo.headerTextPadTop', 'geo.headerTextPadBottom'],
    'The title: HEADER_TEXT_ALIGN inside [header] PADDING_LEFT/RIGHT. Top and bottom padding (FONT_HEADER_PAD_*) is shared with the clock. There is no vertical alignment key.'],
  clock: [['header.clock', 'geo.clockPadLeft', 'geo.clockPadRight', 'geo.headerTextPadTop', 'geo.headerTextPadBottom'],
    'DATETIME_ALIGN inside [date] PADDING_LEFT/RIGHT. Top and bottom padding is shared with the title. There is no vertical alignment key.'],
  hint: [['footer.hints', 'geo.hintSpacing', 'geo.footerTextPadTop', 'geo.footerTextPadBottom'],
    'ALIGNMENT places the row. The spread choices spread every icon and every text on their own, so icons drift away from their text. Top and bottom padding (FONT_FOOTER_PAD_*) moves the text only.'],
  item: [LIST_TEXT, LIST_NOTE],
  focusItem: [LIST_TEXT, LIST_NOTE],
  counter: [['geo.counterAlign', 'geo.counterSide', 'geo.counterTop', 'geo.counterPad'],
    'The badge is as big as its text, so the text is always centred in it; these move the badge.'],
  cell: [['geo.cellTextPadBottom', 'geo.cellTextPadSide'],
    'Labels under icons are always centred at the bottom of the cell (fixed in 2606.0); these keep them off the bottom and sides. Shown when labels are under the icons.'],
  nameLabel: [['geo.labelTextAlign', 'geo.labelPadLeft', 'geo.labelPadRight', 'geo.labelPadTop', 'geo.labelPadBottom', 'geo.labelOffsetX', 'geo.labelOffsetY'],
    'Across: CURRENT_ITEM_LABEL_TEXT_ALIGNMENT (Auto is what the layout uses). Up and down the text is always centred in the bar; top and bottom padding shift it.'],
  ovMessage: [['geo.msgPadTop', 'geo.msgPadBottom'],
    'The text is always left-aligned, 4 px from the sides (fixed); only the space above and below it changes.'],
  ovHelp: [[], 'No key moves its text: the title is centred and the text left-aligned, with fixed padding.'],
  ovDialog: [[], 'No key moves its text: title, message and options are centred, with fixed padding.'],
  ovBar: [[], 'The bar has no text.'],
  ovProgress: [[], 'No key moves its text: every line is centred.'],
  ovKeyboard: [[], 'No key moves its text: typed text starts 6 px in from the field\'s top-left corner and key labels are centred, both fixed in 2606.0.'],
  ovLoading: [['geo.loadY'], 'The text is centred across and starts at the top of its band, a third of the screen tall; only the band moves (VERBOSE_BOOT_Y_POS).'],
  ovCharging: [['geo.chargeY'], 'The lines are centred; only their band moves (CHARGER_Y_POS).'],
  roll: [[], 'Digits are centred in their roller; no key moves them.'],
  rollFocus: [[], 'Digits are centred in their roller; no key moves them.'],
  ovTerminal: [[], 'No key moves the text: it starts at the top-left corner.'],
  ovVideo: [[], 'No key moves the labels: the badge sits 4 px from the bottom-right corner and the times at the ends of the timeline.'],
};

// The "Text" rows of a part, appended to `root`; returns the bindings.
function textRows(part, root, prefix) {
  const out = [];
  if (!TEXT[part]) return out;
  const [paths, note] = TEXT[part];
  const h = document.createElement('h3');
  h.className = 'text-head';
  h.textContent = 'Text';
  root.append(h);
  for (const path of paths) {
    for (const spec of specsFor(path)) {
      const b = makeRow(spec, prefix);
      root.append(b.row);
      out.push(b);
    }
  }
  const p = document.createElement('p');
  p.className = 'hint';
  p.textContent = note;
  root.append(p);
  return out;
}

function specsFor(path) {
  const out = [];
  for (const [, items] of GROUPS) for (const spec of items) if (spec[0] === path) out.push(spec);
  for (const spec of GEO_SPECS) if (spec[0] === path) out.push(spec);
  return out;
}

// Sizes, paddings and positions, shown only in the quick editors. Each maps
// to a 2606.0 key the frontend applies; "shared" notes name keys that drive
// more than one part.
const DOUBLED = 'The frontend doubles this value and centres the text, so it moves by top minus bottom.';
const grid = (t) => t.launcher.layout !== 'list';
const below = (t) => grid(t) && t.launcher.labels === 'below';
const GEO_SPECS = [
  ['geo.counterRadius', 'auto', 'Corner radius', [0, 40, 1, (t, L) => L.counter.radius]],
  ['geo.counterPad', 'range', 'Padding', [0, 24, 1], null, 'One value for all four sides (COUNTER_PADDING_AROUND).'],
  ['geo.counterBorder', 'range', 'Border width', [0, 8, 1]],
  ['geo.counterAlign', 'seg', 'Position', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]],
  ['geo.counterSide', 'range', 'From the side', [0, 200, 1], (t) => t.geo.counterAlign !== 'center'],
  ['geo.counterTop', 'auto', 'From the top', [0, 440, 1, (t, L) => L.counter.top]],
  ['geo.titleAlign', 'seg', 'Title alignment', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], null, 'The title shows only when the console\'s Interface Options ask for it.'],
  ['geo.titlePadLeft', 'range', 'Title padding left', [0, 300, 1]],
  ['geo.titlePadRight', 'range', 'Title padding right', [0, 300, 1]],
  ['geo.headerTextPadTop', 'range', 'Text padding top', [0, 20, 1], null, 'Shared by the clock, title and battery text. ' + DOUBLED],
  ['geo.headerTextPadBottom', 'range', 'Text padding bottom', [0, 20, 1]],
  ['geo.clockPadLeft', 'range', 'Padding left', [0, 200, 1]],
  ['geo.clockPadRight', 'range', 'Padding right', [0, 200, 1]],
  ['geo.statusPadLeft', 'range', 'Padding left', [0, 200, 1], null, 'Space between the screen edge and the status icons.'],
  ['geo.statusPadRight', 'range', 'Padding right', [0, 200, 1]],
  ['geo.footerTextPadTop', 'range', 'Text padding top', [0, 20, 1], null, 'For the button hint text. ' + DOUBLED],
  ['geo.footerTextPadBottom', 'range', 'Text padding bottom', [0, 20, 1]],
  ['geo.hintSpacing', 'range', 'Spacing', [0, 40, 1], null,
    'Navigation SPACING goes before each button icon and after each text, so it also moves the first hint from the edge: 2606.0 has no separate edge key (the bar adds a fixed 12 px). Icon to text is a fixed 6 px.'],
  ['geo.hintIconSize', 'range', 'Icon size (0 = auto)', [0, 64, 1]],
  ['geo.listTop', 'range', 'Top offset', [-40, 120, 1], null, 'Moves the whole list down from under the header (CONTENT_PADDING_TOP).'],
  ['geo.listAlign', 'seg', 'Content list rows', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]],
  ['geo.listTextPadTop', 'range', 'Text padding top', [0, 20, 1]],
  ['geo.listTextPadRight', 'range', 'Text padding right', [0, 120, 1], null, 'Where long names stop or start scrolling.'],
  ['geo.itemMarkWidth', 'auto', 'Mark width', [0, 10, 1, (t, L) => L.list.markItem], null, 'For rows without focus; it also moves their text right by the same amount.'],
  ['geo.listIconSize', 'range', 'Icon size (0 = auto)', [0, 64, 1]],
  ['geo.glyphGap', 'range', 'Gap to text', [0, 40, 1]],
  ['geo.boxartRadius', 'auto', 'Corner radius', [0, 60, 1, (t, L) => L.boxart.radius], null,
    'The theme\'s box art padding is ignored whenever the console sets a box art alignment, so it is not offered.'],
  ['geo.cellSize', 'auto', 'Cell size', [32, 300, 2, (t, L) => (L.grid ? L.grid.cell : 0)], grid, 'Shared by all cells, focused or not (CELL_WIDTH and CELL_HEIGHT).'],
  ['geo.cellGap', 'auto', 'Gap between cells', [0, 60, 1, (t, L) => (L.grid ? L.grid.gap : 0)], grid],
  ['geo.gridOffsetX', 'range', 'Move across', [-320, 320, 1], grid],
  ['geo.gridOffsetY', 'range', 'Move down', [-240, 240, 1], grid],
  ['geo.cellBorder', 'auto', 'Frame width', [0, 10, 1, (t, L) => (L.grid ? L.grid.border : 0)], grid, 'Shared by focused and other cells (CELL_BORDER_WIDTH).'],
  ['geo.cellIconTop', 'auto', 'Icon from top', [0, 200, 1, (t, L) => (L.grid ? L.grid.imagePadTop : 0)], below],
  ['geo.cellTextPadBottom', 'range', 'Label from bottom', [0, 60, 1], below],
  ['geo.cellTextPadSide', 'range', 'Label side padding', [0, 40, 1], below],
  ['geo.labelWidth', 'auto', 'Width', [40, 640, 2, (t, L) => (L.grid && L.grid.label ? L.grid.label.w : 0)]],
  ['geo.labelHeight', 'auto', 'Height', [16, 200, 1, (t, L) => (L.grid && L.grid.label ? L.grid.label.h : 0)]],
  ['geo.labelOffsetX', 'range', 'Move across', [-320, 320, 1]],
  ['geo.labelOffsetY', 'range', 'Move down', [-240, 240, 1]],
  ['geo.labelRadius', 'auto', 'Corner radius', [0, 100, 1, (t, L) => (L.grid && L.grid.label ? L.grid.label.radius : 0)]],
  ['geo.labelBorder', 'range', 'Border width', [0, 8, 1]],
  ['geo.labelTextAlign', 'seg', 'Text alignment', [['', 'Auto'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]],
  ['geo.labelPadLeft', 'auto', 'Padding left', [0, 200, 1, (t, L) => (L.grid && L.grid.label ? L.grid.label.padLeft : 0)]],
  ['geo.labelPadRight', 'range', 'Padding right', [0, 200, 1]],
  ['geo.labelPadTop', 'range', 'Padding top', [0, 60, 1]],
  ['geo.labelPadBottom', 'range', 'Padding bottom', [0, 60, 1]],
  ['geo.msgRadius', 'auto', 'Corner radius', [0, 40, 1, (t, L) => L.overlay.msgRadius]],
  ['geo.msgPadTop', 'range', 'Text padding top', [0, 40, 1], null, 'FONT_MESSAGE_PAD_TOP / _BOTTOM: space above and below the text.'],
  ['geo.msgPadBottom', 'range', 'Text padding bottom', [0, 40, 1]],
  ['geo.helpRadius', 'auto', 'Corner radius', [0, 60, 1, (t, L) => L.overlay.helpRadius], null, 'Shared with the progress window (HELP_RADIUS).'],
  ['geo.dlgRadius', 'auto', 'Corner radius', [0, 60, 1, (t, L) => L.overlay.dlgRadius]],
  ['geo.dlgSelRadius', 'auto', 'Chosen option radius', [0, 40, 1, (t, L) => L.overlay.dlgSelRadius]],
  ['geo.barWidth', 'range', 'Width', [80, 640, 1], null, 'Volume and brightness share every bar key.'],
  ['geo.barHeight', 'range', 'Height', [16, 160, 1]],
  ['geo.barY', 'range', 'From the top', [0, 460, 1]],
  ['geo.barRadius', 'auto', 'Corner radius', [0, 80, 1, (t, L) => L.overlay.barRadius]],
  ['geo.barProgressWidth', 'range', 'Track width', [20, 620, 1]],
  ['geo.barProgressHeight', 'range', 'Track height', [2, 60, 1]],
  ['geo.barProgressRadius', 'auto', 'Track radius', [0, 30, 1, (t, L) => L.overlay.barProgressRadius], null, 'Shared with the progress window bar (BAR_PROGRESS_RADIUS).'],
  ['geo.oskRadius', 'auto', 'Corner radius', [0, 40, 1, (t, L) => L.overlay.oskRadius]],
  ['geo.oskKeyRadius', 'auto', 'Key radius', [0, 30, 1, (t, L) => L.overlay.oskKeyRadius]],
  ['geo.rollRadius', 'auto', 'Chosen row radius', [0, 40, 1, (t, L) => L.roll.radius]],
  ['geo.rollSelectRadius', 'auto', 'Chosen row radius', [0, 40, 1, (t, L) => L.roll.selectRadius]],
  ['geo.rollBorderRadius', 'auto', 'Outline radius', [0, 60, 1, (t, L) => L.roll.borderRadius]],
  ['geo.terminalSize', 'range', 'Text size', [8, 32, 1], null, '[terminal] FONT_SIZE.'],
  ['geo.loadY', 'range', 'Text band from centre', [-240, 240, 1]],
  ['geo.chargeY', 'range', 'Text band from centre', [-240, 240, 1]],
];

let quickBindings = [];
let quickRegion = null;
let lastRegions = [];
let hoverRegion = null;

let lastMouse = null;

function regionAtXY(x, y) {
  for (let i = lastRegions.length - 1; i >= 0; i--) {
    const r = lastRegions[i];
    if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return { ...r, index: i };
  }
  return null;
}

function regionAt(ev) {
  const c = $('preview');
  lastMouse = [(ev.offsetX * SCREEN.w) / c.clientWidth, (ev.offsetY * SCREEN.h) / c.clientHeight];
  return regionAtXY(...lastMouse);
}

function drawHover() {
  const ctx = $('hover').getContext('2d');
  ctx.clearRect(0, 0, SCREEN.w, SCREEN.h);
  for (const [r, colour] of [[quickRegion, '#1f5fbf'], [hoverRegion, '#ff3b8d']]) {
    if (!r) continue;
    const same = lastRegions[r.index];
    const cur = same && same.id === r.id ? same : r;
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.setLineDash(r === hoverRegion ? [5, 3] : []);
    ctx.strokeRect(cur.x + 1, cur.y + 1, Math.max(2, cur.w - 2), Math.max(2, cur.h - 2));
    if (r === hoverRegion) {
      const text = EDITORS[r.id][0];
      ctx.font = '600 12px -apple-system, sans-serif';
      const w = ctx.measureText(text).width + 10;
      const lx = Math.min(SCREEN.w - w, Math.max(0, cur.x));
      const ly = cur.y >= 18 ? cur.y - 18 : Math.min(SCREEN.h - 18, cur.y + cur.h);
      ctx.fillStyle = colour;
      ctx.fillRect(lx, ly, w, 18);
      ctx.fillStyle = '#fff';
      ctx.fillText(text, lx + 5, ly + 13);
    }
    ctx.restore();
  }
}

function openQuick(region, ev) {
  const [title, paths, note] = EDITORS[region.id];
  const body = $('quick-body');
  body.replaceChildren();
  quickBindings = [];
  for (const b of slotRows(region)) {
    body.append(b.row);
    quickBindings.push(b);
  }
  for (const path of paths) {
    for (const spec of specsFor(path)) {
      const b = makeRow(spec, 'q-');
      body.append(b.row);
      quickBindings.push(b);
    }
  }
  for (const extra of quickExtras(region)) {
    body.append(extra.row);
    quickBindings.push(extra);
  }
  quickBindings.push(...textRows(region.id, body, 'q-'));
  if (note) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = note;
    body.append(p);
  }
  $('quick-title').textContent = title;
  quickRegion = region;
  const q = $('quick');
  const wasOpen = !q.hidden;
  q.hidden = false;
  // A panel the user has dragged stays where it was put; otherwise it opens
  // beside the part (right, left, below or above), not on top of it.
  if (!(wasOpen && quickMoved)) {
    quickMoved = false;
    placeBeside(q, region, ev);
  } else keepInViewport(q);
  syncControls();
  drawHover();
}

let quickMoved = false;

function keepInViewport(q) {
  const w = q.offsetWidth;
  const h = q.offsetHeight;
  const left = Math.min(Math.max(4, parseFloat(q.style.left) || 0), Math.max(4, window.innerWidth - w - 4));
  const top = Math.min(Math.max(4, parseFloat(q.style.top) || 0), Math.max(4, window.innerHeight - h - 4));
  q.style.left = `${Math.round(left)}px`;
  q.style.top = `${Math.round(top)}px`;
}

function placeBeside(q, region, ev) {
  const c = $('preview').getBoundingClientRect();
  const sx = c.width / SCREEN.w;
  const sy = c.height / SCREEN.h;
  const r = { left: c.left + region.x * sx, top: c.top + region.y * sy, right: c.left + (region.x + region.w) * sx, bottom: c.top + (region.y + region.h) * sy };
  const w = q.offsetWidth;
  const h = q.offsetHeight;
  const W = window.innerWidth;
  const H = window.innerHeight;
  const gap = 12;
  const nearY = Math.min(Math.max(4, ev.clientY - 20), H - h - 4);
  const nearX = Math.min(Math.max(4, ev.clientX - w / 2), W - w - 4);
  let left;
  let top;
  if (r.right + gap + w <= W - 4) [left, top] = [r.right + gap, nearY];
  else if (r.left - gap - w >= 4) [left, top] = [r.left - gap - w, nearY];
  else if (r.bottom + gap + h <= H - 4) [left, top] = [nearX, r.bottom + gap];
  else if (r.top - gap - h >= 4) [left, top] = [nearX, r.top - gap - h];
  else [left, top] = [W - w - 4, nearY]; // no room beside a part this big
  q.style.left = `${Math.round(left)}px`;
  q.style.top = `${Math.round(top)}px`;
  keepInViewport(q);
}

// Drag the quick editor by its title bar; controls inside never start a drag.
function wireQuickDrag() {
  const q = $('quick');
  const head = q.querySelector('.quick-head');
  let start = null;
  head.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || ev.target.closest('button')) return;
    ev.preventDefault();
    start = { x: ev.clientX, y: ev.clientY, left: parseFloat(q.style.left) || 0, top: parseFloat(q.style.top) || 0 };
    head.setPointerCapture(ev.pointerId);
  });
  head.addEventListener('pointermove', (ev) => {
    if (!start) return;
    q.style.left = `${start.left + ev.clientX - start.x}px`;
    q.style.top = `${start.top + ev.clientY - start.y}px`;
    keepInViewport(q);
    quickMoved = true;
  });
  const end = (ev) => {
    if (!start) return;
    start = null;
    if (head.hasPointerCapture(ev.pointerId)) head.releasePointerCapture(ev.pointerId);
  };
  head.addEventListener('pointerup', end);
  head.addEventListener('pointercancel', end);
  window.addEventListener('resize', () => {
    if (!q.hidden) keepInViewport(q);
  });
}

function closeQuick() {
  if ($('quick').hidden) return;
  quickMoved = false;
  $('quick').hidden = true;
  $('quick-body').replaceChildren();
  quickBindings = [];
  quickRegion = null;
  drawHover();
}

// Controls that only make sense in the quick editor.
// Colour rows for the part's own slots (see SLOTS in scheme.js). Each colour
// either uses one of the theme's named colours (and follows it) or is the
// part's own.
const SLOT_WHEN = {
  'screen.gradient': (t) => t.wallpaper.mode === 'gradient',
  'motion.colour': (t) => ['drift', 'tide'].includes(t.wallpaper.motion.kind) && t.wallpaper.mode !== 'gradient',
  'motion.light': (t) => ['drift', 'tide'].includes(t.wallpaper.motion.kind),
};

function slotRows(region) {
  const extra = (EDITORS[region.id] && EDITORS[region.id][3]) || [];
  if (extra.length) return extra.map((id) => slotRow(id));
  const ids = Object.keys(SLOTS).filter((id) => {
    const s = SLOTS[id];
    if (s.part !== region.id) return false;
    return !s.button || s.button === region.name;
  });
  return ids.map((id) => slotRow(id));
}

const OWN = '';

function slotRow(id, text) {
  const slot = SLOTS[id];
  const row = document.createElement('div');
  row.className = 'row slot';
  const lab = document.createElement('label');
  lab.textContent = text || slot.label;
  if (slot.shared) lab.title = `Shared: ${slot.shared}`;
  if (slot.shared) lab.textContent += ' (shared)';
  const box = document.createElement('div');
  box.className = 'pair';
  const apply = (next) => {
    theme = next;
    changed();
  };
  const idBase = 'slot-' + id.replace(/\./g, '-');
  let n = 1;
  while (document.getElementById(`${idBase}-${n}`)) n++;
  if (slot.alpha) {
    const input = document.createElement('input');
    input.type = 'range';
    input.id = `${idBase}-${n}`;
    Object.assign(input, { min: 0, max: 255, step: 5 });
    const out = document.createElement('output');
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'link';
    const set = (v) => {
      const next = JSON.parse(JSON.stringify(theme));
      if (v === undefined) delete next.overrides[id];
      else next.overrides[id] = v;
      apply(normalize(next));
    };
    input.addEventListener('input', () => set(Number(input.value)));
    link.addEventListener('click', () => set(undefined));
    box.append(input, out, link);
    lab.htmlFor = input.id;
    row.append(lab, box);
    const sync = () => {
      const v = col(theme, id);
      input.value = v;
      out.textContent = v;
      const linked = theme.overrides[id] === undefined;
      link.disabled = linked;
      link.textContent = linked ? `= ${slot.link}` : `Back to ${slot.link}`;
      row.classList.toggle('unlinked', !linked);
    };
    return { row, sync, when: SLOT_WHEN[id] || null };
  }
  // Which colour: one of the named colours, or "Own colour". The swatch shows
  // the colour in use and picking with it makes the colour the part's own.
  const pick = document.createElement('select');
  pick.id = `${idBase}-${n}`;
  pick.className = 'slot-pick';
  pick.setAttribute('aria-label', `${lab.textContent}: colour`);
  const swatch = document.createElement('input');
  swatch.type = 'color';
  swatch.setAttribute('aria-label', `${lab.textContent}: own colour`);
  const hexIn = document.createElement('input');
  hexIn.type = 'text';
  hexIn.className = 'hex';
  hexIn.maxLength = 7;
  hexIn.spellcheck = false;
  hexIn.setAttribute('aria-label', `${lab.textContent} hex`);
  pick.addEventListener('change', () => {
    apply(pick.value === OWN ? ownSlot(theme, id, col(theme, id)) : linkSlot(theme, id, pick.value));
  });
  swatch.addEventListener('input', () => apply(ownSlot(theme, id, swatch.value)));
  hexIn.addEventListener('change', () => apply(ownSlot(theme, id, hexIn.value)));
  box.append(swatch, pick, hexIn);
  lab.htmlFor = pick.id;
  row.append(lab, box);
  let optionsSig = '';
  const sync = () => {
    const sig = JSON.stringify(theme.colors.map((c) => [c.id, c.name]));
    if (sig !== optionsSig) {
      optionsSig = sig;
      pick.replaceChildren(...theme.colors.map((c) => new Option(c.name, c.id)), new Option('Own colour', OWN));
    }
    const state = slotState(theme, id);
    const v = col(theme, id);
    pick.value = state.link !== undefined ? state.link : OWN;
    swatch.value = v;
    if (document.activeElement !== hexIn) hexIn.value = v;
    hexIn.hidden = state.link !== undefined;
    row.classList.toggle('unlinked', state.link === undefined);
  };
  return { row, sync, when: SLOT_WHEN[id] || null };
}

// The Colours tab: the theme's named colours, which part colours use by name.
function paletteEditor(note) {
  const row = document.createElement('div');
  row.className = 'palette';
  const list = document.createElement('div');
  list.className = 'palette-list';
  const add = document.createElement('button');
  add.type = 'button';
  add.textContent = 'Add colour';
  add.addEventListener('click', () => {
    const last = theme.colors[theme.colors.length - 1];
    theme = addColor(theme, '', last ? last.value : '#808080');
    changed();
    const names = list.querySelectorAll('input.color-name');
    if (names.length) {
      names[names.length - 1].focus();
      names[names.length - 1].select();
    }
  });
  const p = document.createElement('p');
  p.className = 'hint';
  p.textContent = note;
  row.append(list, add, p);
  let sig = '';
  const rows = new Map();
  const build = () => {
    list.replaceChildren();
    rows.clear();
    for (const c of theme.colors) {
      const r = document.createElement('div');
      r.className = 'color-row';
      r.dataset.id = c.id;
      const sw = document.createElement('input');
      sw.type = 'color';
      sw.setAttribute('aria-label', `${c.name}: colour`);
      sw.addEventListener('input', () => {
        theme = setColor(theme, c.id, sw.value);
        changed();
      });
      const name = document.createElement('input');
      name.type = 'text';
      name.className = 'color-name';
      name.maxLength = 32;
      name.setAttribute('aria-label', 'Colour name');
      name.addEventListener('change', () => {
        theme = renameColor(theme, c.id, name.value);
        changed();
      });
      const hexIn = document.createElement('input');
      hexIn.type = 'text';
      hexIn.className = 'hex';
      hexIn.maxLength = 7;
      hexIn.spellcheck = false;
      hexIn.setAttribute('aria-label', `${c.name} hex`);
      hexIn.addEventListener('change', () => {
        theme = setColor(theme, c.id, hexIn.value);
        changed();
      });
      const uses = document.createElement('span');
      uses.className = 'uses';
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'link';
      del.textContent = 'Remove';
      // Removing a colour in use asks first, in place: the parts that use it
      // keep the colour as their own.
      const ask = document.createElement('div');
      ask.className = 'color-ask';
      ask.hidden = true;
      const askText = document.createElement('span');
      const yes = document.createElement('button');
      yes.type = 'button';
      yes.textContent = 'Remove';
      const no = document.createElement('button');
      no.type = 'button';
      no.textContent = 'Keep';
      ask.append(askText, yes, no);
      const remove = () => {
        theme = removeColor(theme, c.id);
        changed();
      };
      del.addEventListener('click', () => {
        const n = slotsUsing(theme, c.id).length;
        if (!n) return remove();
        askText.textContent = `${n} part colour${n === 1 ? '' : 's'} use${n === 1 ? 's' : ''} it and will keep it as ${n === 1 ? 'its' : 'their'} own. `;
        ask.hidden = false;
        no.focus();
      });
      yes.addEventListener('click', remove);
      no.addEventListener('click', () => {
        ask.hidden = true;
        del.focus();
      });
      r.append(sw, name, hexIn, uses, del, ask);
      list.append(r);
      rows.set(c.id, { sw, name, hexIn, uses });
    }
  };
  const sync = () => {
    const now = JSON.stringify(theme.colors.map((c) => c.id));
    if (now !== sig) {
      sig = now;
      build();
    }
    for (const c of theme.colors) {
      const r = rows.get(c.id);
      r.sw.value = c.value;
      if (document.activeElement !== r.name) r.name.value = c.name;
      if (document.activeElement !== r.hexIn) r.hexIn.value = c.value;
      const n = slotsUsing(theme, c.id).length;
      r.uses.textContent = n ? `${n} use${n === 1 ? '' : 's'}` : 'unused';
    }
    add.disabled = theme.colors.length >= MAX_COLORS;
  };
  return { row, sync, when: null };
}

function quickExtras(region) {
  const out = [];
  if (region.group) {
    const key = region.group === 'header' ? 'header/battery' : `${region.group}/${region.name}`;
    out.push(iconReplaceRow(key));
    for (const spec of specsFor('icons.tint')) out.push(makeRow(spec, 'q-'));
  }
  return out;
}

const ICON_LABEL = { 'header/battery': 'Battery icon (all levels)' };

function iconReplaceRow(key) {
  const row = document.createElement('div');
  row.className = 'row';
  const lab = document.createElement('label');
  lab.textContent = ICON_LABEL[key] || `Icon “${key.split('/')[1]}”`;
  const box = document.createElement('div');
  box.className = 'pair';
  const f = document.createElement('input');
  f.type = 'file';
  f.id = 'q-icon-file';
  lab.htmlFor = f.id;
  f.accept = '.svg,.png,image/svg+xml,image/png';
  const back = document.createElement('button');
  back.type = 'button';
  back.textContent = 'Built-in';
  const setIcon = (url) => setCustomIcon(key, url);
  f.addEventListener('change', async () => {
    const file = f.files[0];
    f.value = '';
    if (!file) return;
    try {
      const { url, removed } = await readIconFile(file);
      setIcon(url);
      say(removed.length
        ? `Icon replaced. The console does not draw ${removed.join(', ')}, so those parts were left out.`
        : 'Icon replaced.');
    } catch (e) {
      fail(e);
    }
  });
  back.addEventListener('click', () => setIcon(null));
  box.append(f, back);
  row.append(lab, box);
  return { row, sync: () => { back.disabled = !theme.icons.custom[key]; }, when: null };
}

// ---------------------------------------------------------------- user icons

// SVG elements the console's renderer (plutosvg) draws. Everything else is
// dropped, which is also what the console would do; scripts, event handlers
// and external references go too. The SVG is parsed as an inert XML
// document and only ever shown through an <img>.
const SVG_ALLOWED = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'rect', 'defs', 'use', 'symbol', 'clipPath', 'linearGradient', 'radialGradient', 'stop', 'title', 'desc']);

function sanitizeSvg(text) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (doc.getElementsByTagName('parsererror').length || root.localName !== 'svg') throw new Error('That file is not a valid SVG.');
  const removed = new Set();
  const clean = (el) => {
    for (const a of [...el.attributes]) {
      const name = a.name.toLowerCase();
      const href = name === 'href' || name === 'xlink:href';
      if (name.startsWith('on') || name === 'style' && /url\(/i.test(a.value) || (href && !a.value.startsWith('#'))) el.removeAttribute(a.name);
    }
  };
  const walk = (el) => {
    for (const child of [...el.children]) {
      if (!SVG_ALLOWED.has(child.localName)) {
        removed.add(child.localName);
        child.remove();
        continue;
      }
      clean(child);
      walk(child);
    }
  };
  clean(root);
  walk(root);
  if (!root.getAttribute('viewBox') && !(root.getAttribute('width') && root.getAttribute('height'))) {
    throw new Error('The SVG needs a viewBox or a width and height.');
  }
  const bytes = new TextEncoder().encode(new XMLSerializer().serializeToString(root));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return { url: 'data:image/svg+xml;base64,' + btoa(bin), removed: [...removed] };
}

async function readIconFile(file) {
  if (file.size > 2 * 1024 * 1024) throw new Error('Icon files are limited to 2 MB.');
  const isSvg = /\.svg$/i.test(file.name) || file.type === 'image/svg+xml';
  let result;
  if (isSvg) {
    result = sanitizeSvg(await file.text());
  } else {
    // PNGs are scaled down to at most 256 px; icons are drawn at most 140 px.
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, 256 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * s));
    c.height = Math.max(1, Math.round(bmp.height * s));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    result = { url: c.toDataURL('image/png'), removed: [] };
  }
  if (result.url.length > MAX_ICON_BYTES * 1.33) throw new Error('That icon is too large; keep it under 256 KB.');
  return result;
}

const iconCache = new Map(); // data URL -> { img, kind }
async function customIconMap() {
  const out = new Map();
  for (const [key, url] of Object.entries(theme.icons.custom)) {
    let entry = iconCache.get(url);
    if (!entry) {
      const img = new Image();
      img.src = url;
      await img.decode();
      entry = { img, kind: iconKind(url) };
      iconCache.set(url, entry);
    }
    out.set(key, entry);
  }
  return out;
}


function wireQuick() {
  const c = $('preview');
  c.addEventListener('mousemove', (ev) => {
    const r = regionAt(ev);
    if ((r && r.index) !== (hoverRegion && hoverRegion.index)) {
      hoverRegion = r;
      drawHover();
    }
  });
  c.addEventListener('mouseleave', () => {
    hoverRegion = null;
    lastMouse = null;
    drawHover();
  });
  c.addEventListener('click', (ev) => {
    c.focus();
    const r = regionAt(ev);
    if (r) openQuick(r, ev);
    else closeQuick();
  });
  $('quick-close').addEventListener('click', () => {
    closeQuick();
    c.focus();
  });
  document.addEventListener('mousedown', (ev) => {
    if ($('quick').hidden) return;
    if (ev.target === c || $('quick').contains(ev.target)) return;
    closeQuick();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !$('quick').hidden) {
      ev.preventDefault();
      closeQuick();
      c.focus();
    }
  });
}

// Crop an uploaded picture to 640x480 (cover) and keep it as a PNG data URL.
async function coverImage(file) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width = SCREEN.w;
  c.height = SCREEN.h;
  const ctx = c.getContext('2d');
  const s = Math.max(SCREEN.w / bmp.width, SCREEN.h / bmp.height);
  const w = bmp.width * s;
  const h = bmp.height * s;
  ctx.drawImage(bmp, (SCREEN.w - w) / 2, (SCREEN.h - h) / 2, w, h);
  return c.toDataURL('image/png');
}

// ---------------------------------------------------------------- assets

async function loadFont(id) {
  if (fontCache.has(id)) return fontCache.get(id);
  const f = fontById(id);
  const [bytes, license] = await Promise.all([
    fetch(`fonts/${f.id}/${f.file}`).then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b)),
    fetch(`fonts/${f.id}/OFL.txt`).then((r) => r.text()),
  ]);
  const family = 'musth-' + f.id;
  const face = new FontFace(family, bytes);
  await face.load();
  document.fonts.add(face);
  const entry = { family, bytes, license, metrics: fontMetrics(bytes) };
  fontCache.set(id, entry);
  return entry;
}

let wallpaperSrc = '';
async function loadWallpaper() {
  const src = theme.wallpaper.mode === 'image' ? theme.wallpaper.image : '';
  if (src === wallpaperSrc) return;
  wallpaperSrc = src;
  if (!src) {
    wallpaperImg = null;
    return;
  }
  const img = new Image();
  img.src = src;
  await img.decode();
  // Darkening is baked into the exported PNG; build the same bitmap here.
  wallpaperImg = img;
}

function wallpaperCanvas() {
  if (!wallpaperImg) return null;
  const c = document.createElement('canvas');
  c.width = SCREEN.w;
  c.height = SCREEN.h;
  const ctx = c.getContext('2d');
  ctx.drawImage(wallpaperImg, 0, 0, SCREEN.w, SCREEN.h);
  if (theme.wallpaper.darken > 0) {
    ctx.fillStyle = `rgba(0,0,0,${theme.wallpaper.darken / 255})`;
    ctx.fillRect(0, 0, SCREEN.w, SCREEN.h);
  }
  return c;
}

// ---------------------------------------------------------------- icons tab

const SCREEN_NAMES = {
  muxlaunch: 'Main menu', muxconfig: 'Configuration', muxplore: 'Content list', muxhistory: 'History',
  muxcollect: 'Collections', muxapp: 'Applications', footer: 'Button hints', header: 'Header status',
  bar: 'Volume and brightness bar', muxtweakgen: 'General settings', muxtweakadv: 'Advanced settings',
  muxcustom: 'Customisation', muxtheme: 'Theme picker', muxconnect: 'Connectivity', muxnetwork: 'Wi-Fi network',
  muxpower: 'Power', muxstorage: 'Storage', muxbackup: 'Backup', muxinfo: 'Information', muxsysinfo: 'System details',
  muxretro: 'In-game menu (RetroArch options)', muxmedia: 'Media player', muxaccess: 'Profiles / accessibility',
  muxvisual: 'Interface options', muxactivity: 'Activity', muxsearch: 'Search', muxtask: 'Task toolkit',
  muxarchive: 'Archive manager', muxpicker: 'Package picker', muxtester: 'Input tester', section: 'Section markers',
};
const SHOWN_IN_PREVIEW = new Set(['muxlaunch', 'muxplore', 'footer', 'header', 'muxconfig']);

function allIcons() {
  const out = new Map(); // group -> Set(names)
  const add = (g, n) => {
    if (!out.has(g)) out.set(g, new Set());
    out.get(g).add(n);
  };
  for (const [g, names] of Object.entries(GLYPHS)) for (const [n] of names) add(g, n);
  for (const [g, icons] of Object.entries(ICONS)) for (const n of Object.keys(icons)) add(g, n);
  return out;
}

const iconTiles = []; // { key, group, name, tile, canvas, state, back, text }
let iconSignature = '';

function iconKeyFor(group, name) {
  return group === 'header' && name.startsWith('capacity_') ? 'header/battery' : `${group}/${name}`;
}

function buildIconsView() {
  if (iconTiles.length) return;
  const root = $('icon-groups');
  const groups = allIcons();
  const order = [...groups.keys()].sort((a, b) => Number(SHOWN_IN_PREVIEW.has(b)) - Number(SHOWN_IN_PREVIEW.has(a)) || a.localeCompare(b));
  for (const group of order) {
    const sec = document.createElement('section');
    sec.className = 'icon-group';
    const h = document.createElement('h3');
    h.textContent = `${SCREEN_NAMES[group] || group} · ${group}`;
    const grid = document.createElement('div');
    grid.className = 'icon-grid';
    sec.append(h, grid);
    for (const name of [...groups.get(group)].sort()) {
      const tile = document.createElement('div');
      tile.className = 'icon-tile';
      tile.tabIndex = 0;
      tile.setAttribute('role', 'button');
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 96;
      const label = document.createElement('span');
      label.className = 'name';
      label.textContent = name;
      const state = document.createElement('span');
      state.className = 'state';
      const back = document.createElement('button');
      back.type = 'button';
      back.textContent = 'Built-in';
      back.hidden = true;
      tile.append(canvas, label, state, back);
      grid.append(tile);
      const key = iconKeyFor(group, name);
      const entry = { key, group, name, tile, canvas, state, back, section: sec, text: `${group} ${name} ${SCREEN_NAMES[group] || ''}`.toLowerCase() };
      iconTiles.push(entry);
      tile.addEventListener('click', (ev) => {
        if (ev.target === back) return;
        pickIconFor(key);
      });
      tile.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          pickIconFor(key);
        }
      });
      back.addEventListener('click', () => setCustomIcon(key, null));
    }
    root.append(sec);
  }
  $('icon-filter').addEventListener('input', filterIcons);
  $('icon-file').addEventListener('change', async () => {
    const file = $('icon-file').files[0];
    $('icon-file').value = '';
    if (!file || !pendingIconKey) return;
    try {
      const { url, removed } = await readIconFile(file);
      setCustomIcon(pendingIconKey, url);
      say(removed.length ? `Icon ${pendingIconKey} replaced. The console does not draw ${removed.join(', ')}, so those parts were left out.` : `Icon ${pendingIconKey} replaced.`);
    } catch (e) {
      fail(e);
    }
  });
  filterIcons();
}

let pendingIconKey = null;
function pickIconFor(key) {
  pendingIconKey = key;
  $('icon-file').click();
}

function setCustomIcon(key, url) {
  const next = JSON.parse(JSON.stringify(theme));
  if (url) next.icons.custom[key] = url;
  else delete next.icons.custom[key];
  theme = normalize(next);
  changed();
}

function filterIcons() {
  const q = $('icon-filter').value.trim().toLowerCase();
  let shown = 0;
  const visibleSections = new Set();
  for (const e of iconTiles) {
    const on = !q || e.text.includes(q);
    e.tile.hidden = !on;
    if (on) {
      shown++;
      visibleSections.add(e.section);
    }
  }
  for (const e of iconTiles) e.section.hidden = !visibleSections.has(e.section);
  $('icon-count').textContent = `${shown} of ${iconTiles.length} icons`;
}

function tileColour(group, name) {
  if (group === 'footer') return SLOTS[`hint.${name}.glyph`] ? col(theme, `hint.${name}.glyph`) : col(theme, 'hint.glyph');
  if (group === 'header') return col(theme, 'battery.normal');
  return col(theme, 'listIcon.normal');
}

// Redraw the tiles only when something they show changed.
async function renderIcons() {
  if ($('icons-view').hidden) return;
  buildIconsView();
  const custom = await customIconMap();
  const sig = JSON.stringify([theme.colors, theme.links, theme.overrides, theme.icons.tint, theme.icons.stroke, Object.keys(theme.icons.custom).map((k) => k + theme.icons.custom[k].length)]);
  if (sig === iconSignature) return;
  iconSignature = sig;
  for (const e of iconTiles) {
    const ctx = e.canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, 96, 96);
    ctx.fillStyle = col(theme, 'screen.background');
    ctx.fillRect(0, 0, 96, 96);
    ctx.scale(2, 2);
    const colour = tileColour(e.group, e.name);
    const tint = theme.icons.tint || e.group === 'header';
    const user = custom.get(e.key);
    const builtIn = ICONS[e.group] && ICONS[e.group][e.name];
    if (user) {
      const iw = user.img.naturalWidth || 1;
      const ih = user.img.naturalHeight || 1;
      const s = Math.min(36 / iw, 36 / ih);
      const w = iw * s;
      const h = ih * s;
      if (tint) {
        const off = document.createElement('canvas');
        off.width = Math.ceil(w * 2);
        off.height = Math.ceil(h * 2);
        const o = off.getContext('2d');
        o.drawImage(user.img, 0, 0, off.width, off.height);
        o.globalCompositeOperation = 'source-in';
        o.fillStyle = colour;
        o.fillRect(0, 0, off.width, off.height);
        ctx.drawImage(off, 24 - w / 2, 24 - h / 2, w, h);
      } else ctx.drawImage(user.img, 24 - w / 2, 24 - h / 2, w, h);
      e.state.textContent = 'replaced';
    } else if (builtIn) {
      drawIcon(ctx, builtIn, 6, 6, 36, tint ? colour : e.group === 'footer' ? col(theme, 'hint.glyph') : col(theme, 'listIcon.normal'), theme.icons.stroke);
      e.state.textContent = 'musth';
    } else {
      // The console's own icon would show here; it is not copied into musth.
      ctx.strokeStyle = colour;
      ctx.globalAlpha = 0.5;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.strokeRect(8.5, 8.5, 31, 31);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.fillStyle = colour;
      ctx.font = '9px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('system', 24, 27);
      e.state.textContent = 'system';
    }
    e.tile.classList.toggle('replaced', Boolean(user));
    e.back.hidden = !user;
    e.tile.title = `${e.key}: ${user ? 'your file' : builtIn ? 'drawn by musth' : 'the console\'s system icon'}${e.key === 'header/battery' ? ' (all battery levels)' : ''}`;
  }
}

// ---------------------------------------------------------------- render

let renderToken = 0;
let lastAnimating = false;
async function render() {
  const mine = ++renderToken;
  const font = await loadFont(theme.font.id);
  await loadWallpaper();
  const customIcons = await customIconMap();
  if (mine !== renderToken) return;
  const ctx = $('preview').getContext('2d');
  const regions = [];
  const env = {
    regions,
    customIcons,
    motionPhase: motionPhase(),
    now: performance.now() - lastMove,
    counterVisible: theme.list.counterHide === 0 || performance.now() - lastMove < theme.list.counterHide * 1000,
    motionVideo: motionVideo(),
    family: font.family,
    metrics: font.metrics,
    wallpaper: wallpaperCanvas(),
    showTitle: preview.showTitle,
    overlay: preview.overlay,
    focus: focus[screen],
  };
  drawScreen(ctx, theme, screen, env);
  lastAnimating = Boolean(env.animating);
  lastRegions = regions;
  if (hoverRegion && lastMouse) hoverRegion = regionAtXY(...lastMouse);
  drawHover();
  renderFiles();
}

function renderFiles() {
  if (!$('file-pick').closest('details').open) return;
  const files = schemeFiles(theme);
  const pick = $('file-pick');
  const names = Object.keys(files);
  if (pick.options.length !== names.length) {
    pick.replaceChildren(...names.map((n) => new Option(n, n)));
  }
  $('file-text').textContent = files[pick.value || names[0]];
}

function changed() {
  syncControls();
  renderIcons().catch(fail);
  render().catch(fail);
}

// ---------------------------------------------------------------- messages

function say(text, error = false) {
  const m = $('message');
  m.textContent = text;
  m.classList.toggle('error', error);
}

function fail(err) {
  say(String(err && err.message ? err.message : err), true);
}

// ---------------------------------------------------------------- export

async function canvasPng(canvas) {
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

// ---------------------------------------------------------------- moving background

// Encodes canvas frames to H.264 with the browser's VideoEncoder and wraps
// them in an MP4 the console's FFmpeg-based player reads.
async function encodeFrames(count, fps, paint) {
  if (typeof VideoEncoder === 'undefined') throw new Error('This browser cannot encode video (VideoEncoder is missing); use a recent Chrome.');
  const base = { width: SCREEN.w, height: SCREEN.h, bitrate: 600_000, framerate: fps, avc: { format: 'avc' } };
  let config = null;
  for (const codec of ['avc1.4d401f', 'avc1.42001f', 'avc1.640028']) {
    const c = { ...base, codec };
    if ((await VideoEncoder.isConfigSupported(c)).supported) {
      config = c;
      break;
    }
  }
  if (!config) throw new Error('This browser cannot encode H.264 video.');
  const samples = [];
  let avcC = null;
  let error = null;
  const enc = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta && meta.decoderConfig && meta.decoderConfig.description) avcC = new Uint8Array(meta.decoderConfig.description);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key' });
    },
    error: (e) => {
      error = e;
    },
  });
  enc.configure(config);
  const c = document.createElement('canvas');
  c.width = SCREEN.w;
  c.height = SCREEN.h;
  const ctx = c.getContext('2d');
  for (let i = 0; i < count; i++) {
    paint(ctx, i);
    const frame = new VideoFrame(c, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
    enc.encode(frame, { keyFrame: i % (fps * 2) === 0 });
    frame.close();
    if (enc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 0));
  }
  await enc.flush();
  enc.close();
  if (error) throw error;
  if (!avcC) throw new Error('The video encoder gave no stream description.');
  return makeMp4({ width: SCREEN.w, height: SCREEN.h, fps, avcC, samples });
}

function bytesToDataUrl(bytes, type) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(bin)}`;
}

function dataUrlBytes(url) {
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const PLAYABLE = new Set(['avc1', 'avc3', 'hvc1', 'hev1', 'mp4v']);

// One MP4, or several pictures that become one (12 frames a second, each
// covering the screen like the still wallpaper does).
async function readMotionFiles(files) {
  if (files.length === 1 && /\.mp4$/i.test(files[0].name)) {
    if (files[0].size > MAX_VIDEO_BYTES) throw new Error('Keep the video under 12 MB; it goes into the theme archive.');
    const bytes = new Uint8Array(await files[0].arrayBuffer());
    const codec = mp4VideoCodec(bytes);
    if (!codec) throw new Error('That file is not an MP4 with a video track.');
    if (!PLAYABLE.has(codec)) throw new Error(`The console plays H.264 (avc1) MP4 video; this one is ${codec}.`);
    say(`Video loaded (${codec}, ${Math.round(bytes.length / 1024)} KB).`);
    return bytesToDataUrl(bytes, 'video/mp4');
  }
  const images = files.filter((f) => f.type.startsWith('image/')).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (images.length < 2) throw new Error('Choose one MP4, or two or more pictures (they play in file-name order).');
  if (images.length > 360) throw new Error('At most 360 pictures (30 seconds).');
  say(`Encoding ${images.length} pictures…`);
  const bitmaps = await Promise.all(images.map((f) => createImageBitmap(f)));
  const mp4 = await encodeFrames(bitmaps.length, 12, (ctx, i) => {
    const b = bitmaps[i];
    const s = Math.max(SCREEN.w / b.width, SCREEN.h / b.height);
    ctx.drawImage(b, (SCREEN.w - b.width * s) / 2, (SCREEN.h - b.height * s) / 2, b.width * s, b.height * s);
  });
  say(`${images.length} pictures became a ${Math.round(mp4.length / 1024)} KB video.`);
  return bytesToDataUrl(mp4, 'video/mp4');
}

// The user's video, kept playing (muted, looped) for the preview.
let motionVideoEl = null;
let motionVideoSrc = '';
function motionVideo() {
  const src = theme.wallpaper.motion.kind === 'video' ? theme.wallpaper.motion.video : '';
  if (src !== motionVideoSrc) {
    motionVideoSrc = src;
    if (motionVideoEl) {
      URL.revokeObjectURL(motionVideoEl.src);
      motionVideoEl = null;
    }
    if (src) {
      motionVideoEl = document.createElement('video');
      motionVideoEl.muted = true;
      motionVideoEl.loop = true;
      motionVideoEl.playsInline = true;
      motionVideoEl.src = URL.createObjectURL(new Blob([dataUrlBytes(src)], { type: 'video/mp4' }));
      motionVideoEl.play().catch(() => {});
    }
  }
  if (motionVideoEl) {
    if (preview.playMotion && motionVideoEl.paused) motionVideoEl.play().catch(() => {});
    if (!preview.playMotion && !motionVideoEl.paused) motionVideoEl.pause();
  }
  return motionVideoEl;
}

const motionClock = { start: performance.now() };
function motionPhase() {
  if (!preview.playMotion) return 0;
  const secs = theme.wallpaper.motion.seconds;
  return ((performance.now() - motionClock.start) / 1000 / secs) % 1;
}

// Redraw about 20 times a second while a moving background is on screen.
function motionLoop() {
  const m = theme.wallpaper.motion;
  const visible = motionOn(theme) && (m.scope === 'all' || screen === 'main');
  // Long names scroll and the counter hides on the content screen too.
  const lists = screen !== 'main' || theme.launcher.layout === 'list';
  const ticking = (visible && preview.playMotion) || (lists && lastAnimating) ||
    (screen === 'content' && theme.list.counterHide > 0 && performance.now() - lastMove < theme.list.counterHide * 1000 + 200);
  if (ticking && !document.hidden) render().catch(fail);
  setTimeout(motionLoop, 50);
}

// MP4 and its first frame (PNG) for the export.
async function motionAssets(t) {
  if (!motionOn(t)) return {};
  const m = t.wallpaper.motion;
  const poster = document.createElement('canvas');
  poster.width = SCREEN.w;
  poster.height = SCREEN.h;
  const pctx = poster.getContext('2d');
  if (m.kind === 'video') {
    const v = motionVideo();
    if (v && v.readyState >= 2) pctx.drawImage(v, 0, 0, SCREEN.w, SCREEN.h);
    return { motionVideo: dataUrlBytes(m.video), motionPoster: await canvasPng(poster) };
  }
  const frames = m.seconds * MOTION_FPS;
  say(`Encoding the moving background (${frames} frames)…`);
  const video = await encodeFrames(frames, MOTION_FPS, (ctx, i) => paintMotion(ctx, t, m.kind, i / frames));
  paintMotion(pctx, t, m.kind, 0);
  return { motionVideo: video, motionPoster: await canvasPng(poster) };
}

async function buildArchive() {
  const t = normalize(theme);
  const font = await loadFont(t.font.id);
  const shot = document.createElement('canvas');
  shot.width = SCREEN.w;
  shot.height = SCREEN.h;
  drawScreen(shot.getContext('2d'), t, 'main', {
    customIcons: await customIconMap(),
    family: font.family, metrics: font.metrics, wallpaper: wallpaperCanvas(), showTitle: false, focus: 0,
    motionPhase: 0, motionVideo: motionVideo(),
  });
  const wp = t.wallpaper.mode === 'image' ? wallpaperCanvas() : null;
  const entries = themeEntries(t, {
    ...(await motionAssets(t)),
    font: font.bytes,
    fontLicense: font.license,
    preview: await canvasPng(shot),
    wallpaper: wp ? await canvasPng(wp) : undefined,
  });
  return makeZip(entries);
}

function download(name, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fileName(ext) {
  const base = theme.name.replace(/[^A-Za-z0-9 ._()+-]/g, '').trim() || 'theme';
  return base + ext;
}

// ---------------------------------------------------------------- console

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'X-Musth-Token': TOKEN, ...(opts.headers || {}) } });
  const type = res.headers.get('Content-Type') || '';
  if (!res.ok) {
    const body = type.includes('json') ? await res.json() : { error: res.statusText };
    throw new Error(body.error || res.statusText);
  }
  return type.includes('json') ? res.json() : res.blob();
}

// Text for each state the server reports (see Console.status in musth/console.py).
const STATE_TEXT = {
  'no-adb': 'adb not found: install Android platform-tools or set MUSTH_ADB',
  'no-device': 'no console connected',
  several: 'more than one device connected; unplug the others',
  unauthorized: 'connected but adb is not authorised on the console',
  offline: 'console is offline to adb; replug the cable',
  slow: 'console is slow to answer, trying again',
  busy: 'busy with the last action',
  error: 'adb error',
};

let consoleState = { connected: false };
let actionRunning = false;
async function checkConsole() {
  let next;
  try {
    next = await api('/api/console');
  } catch (e) {
    // The page could not reach its own server; that says nothing about adb.
    next = { state: 'server', connected: false, message: 'builder server not reachable: is python3 server.py running?' };
  }
  // A busy or slow answer keeps what we knew, so the line does not flap.
  if ((next.state === 'busy' || next.state === 'slow') && consoleState.connected) {
    next = { ...consoleState, state: next.state, previous: next.previous, installed: next.installed };
  }
  consoleState = next;
  const s = $('console-status');
  const st = consoleState.state;
  if (consoleState.connected) {
    s.textContent = `Console: connected, theme “${consoleState.active}”` + (st === 'busy' || st === 'slow' ? ` (${STATE_TEXT[st]})` : '');
  } else if (st === 'server') {
    s.textContent = `Console: ${consoleState.message}`;
  } else {
    const detail = st === 'error' && consoleState.message ? `: ${consoleState.message}` : '';
    s.textContent = `Console: ${STATE_TEXT[st] || 'not connected'}${detail}`;
  }
  s.classList.toggle('ok', Boolean(consoleState.connected));
  const usable = consoleState.connected && !actionRunning;
  $('send').disabled = !usable;
  $('capture').disabled = !usable;
  const prev = consoleState.previous;
  $('restore').hidden = !(consoleState.connected && prev);
  if (prev) $('restore').textContent = `Put back “${prev.active}”`;
  const removable = (consoleState.installed || []).filter((f) => f !== consoleState.active);
  $('remove').hidden = !(consoleState.connected && removable.length);
  $('remove').textContent = `Remove sent themes (${removable.length})`;
}

// Notice plugging and unplugging without a click; paused during actions.
setInterval(() => {
  if (!document.hidden && !actionRunning) checkConsole();
}, 15000);

// Run one console action at a time and refresh the status line afterwards.
async function consoleAction(fn) {
  if (actionRunning) return;
  actionRunning = true;
  try {
    await fn();
  } catch (e) {
    fail(e);
  } finally {
    actionRunning = false;
    await checkConsole();
  }
}

// Deletes only the musth- folders this machine sent, never the active one.
async function removeSent() {
  const removable = (consoleState.installed || []).filter((f) => f !== consoleState.active);
  for (const folder of removable) {
    await api('/api/console/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ folder }) });
  }
  say(`Removed ${removable.join(', ')} from the console.`);
  await checkConsole();
}

async function capture(caption) {
  const blob = await api('/api/console/screenshot', { method: 'POST' });
  const img = $('shot');
  if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
  img.src = URL.createObjectURL(blob);
  $('shot-caption').textContent = caption || 'Console screen';
  $('shot-wrap').hidden = false;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function send() {
  const name = slug(theme.name);
  say(`Building and sending musth-${name}…`);
  $('send').disabled = true;
  try {
    const zip = await buildArchive();
    await api(`/api/console/send?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip' },
      body: zip,
    });
    say(`Installed and applied musth-${name}. Waiting for the menu to come back…`);
    await sleep(10000);
    await capture(`Console: musth-${name} (whatever screen it is on)`);
    say(`musth-${name} is active on the console.`);
  } finally {
    await checkConsole();
  }
}

async function restore() {
  say('Putting the previous theme back…');
  const r = await api('/api/console/restore', { method: 'POST' });
  say(`Console is back on “${r.active}”.`);
  await checkConsole();
}

// ---------------------------------------------------------------- variants

let variants = [];
async function loadVariants() {
  variants = await api('/api/variants');
  const sel = $('variants');
  for (const v of variants) sel.append(new Option(v.theme.name, v.file));
}

function loadTheme(obj) {
  theme = normalize(obj);
  focus.main = 0;
  focus.content = 1;
  focus.settings = 0;
  changed();
}

// ---------------------------------------------------------------- wiring

function setScreen(s) {
  const icons = s === 'icons';
  $('icons-view').hidden = !icons;
  document.querySelector('.screens').hidden = icons;
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.screen === s));
  if (icons) {
    closeQuick();
    renderIcons().catch(fail);
    return;
  }
  screen = s;
  lastMove = performance.now();
  closeQuick();
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.screen === s));
  render().catch(fail);
}

let lastMove = performance.now();

function moveFocus(delta) {
  lastMove = performance.now();
  const n = itemCount(screen);
  focus[screen] = (((focus[screen] + delta) % n) + n) % n;
  render().catch(fail);
}

function wire() {
  for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => setScreen(b.dataset.screen));
  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest('input[type="text"], input[type="number"], input[type="search"], select, textarea');
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (['1', '2', '3', '4', '5'].includes(e.key)) setScreen(['main', 'content', 'settings', 'passcode', 'icons'][Number(e.key) - 1]);
    else if (e.target === $('preview')) {
      const grid = screen === 'main' && theme.launcher.layout !== 'list';
      const step = { ArrowUp: grid && theme.launcher.layout === 'grid' ? -4 : -1, ArrowDown: grid && theme.launcher.layout === 'grid' ? 4 : 1, ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (step) {
        e.preventDefault();
        moveFocus(step);
      }
    }
  });

  $('name').addEventListener('input', () => {
    theme = normalize({ ...theme, name: $('name').value || 'Untitled' });
  });
  $('variants').addEventListener('change', () => {
    const v = variants.find((x) => x.file === $('variants').value);
    if (v) {
      loadTheme(v.theme);
      say(`Loaded variant “${v.theme.name}”.`);
    }
  });
  $('open').addEventListener('click', () => $('open-file').click());
  $('open-file').addEventListener('change', async () => {
    const f = $('open-file').files[0];
    $('open-file').value = '';
    if (!f) return;
    try {
      loadTheme(JSON.parse(await f.text()));
      say(`Opened ${f.name}.`);
    } catch (e) {
      fail(new Error(`${f.name} is not a musth theme file`));
    }
  });
  $('save').addEventListener('click', () => {
    download(fileName('.json'), JSON.stringify(normalize(theme), null, 2) + '\n', 'application/json');
    say(`Saved ${fileName('.json')}.`);
  });
  $('export').addEventListener('click', async () => {
    try {
      say('Building the archive…');
      const zip = await buildArchive();
      download(fileName('.muxthm'), zip, 'application/zip');
      say(`Exported ${fileName('.muxthm')} (${Math.round(zip.length / 1024)} KB). Copy it to the ARCHIVE folder on the SD card and install it with Archive Manager, or use Send to console.`);
    } catch (e) {
      fail(e);
    }
  });
  $('send').addEventListener('click', () => consoleAction(send));
  $('capture').addEventListener('click', () => consoleAction(() => capture()));
  $('restore').addEventListener('click', () => consoleAction(restore));
  $('remove').addEventListener('click', () => consoleAction(removeSent));
  $('refresh').addEventListener('click', () => checkConsole());
  $('file-pick').closest('details').addEventListener('toggle', renderFiles);
  $('file-pick').addEventListener('change', renderFiles);
}

for (const [v, name] of OVERLAYS) $('overlay-pick').append(new Option(name, v));
$('overlay-pick').addEventListener('change', () => {
  preview.overlay = $('overlay-pick').value;
  closeQuick();
  changed();
});
buildControls();
wire();
wireQuick();
wireQuickDrag();
motionLoop();
changed();
loadVariants()
  .then(() => {
    if (variants.length) {
      $('variants').value = variants[0].file;
      loadTheme(variants[0].theme);
    }
  })
  .catch(fail);
checkConsole();
