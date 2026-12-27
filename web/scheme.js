// Theme model -> muOS 2606.0 theme files.
//
// This module is the single place that turns the editor's theme model into
// layout numbers and scheme INI files. The page preview reads `layout()` so
// what it draws uses the same numbers the console gets. It runs in the
// browser and under Node (tests and tools/export.mjs).

import { ICONS, iconSvg, filledSvg, builtInIcon, replaceableIcons, BOOTSTRAP_VERSION, BOOTSTRAP_LICENSE } from './icons.js';
import { rebuildSvg, rebuildSvgUrlWith, ICON_WORK } from './svg-rebuild.js';
import { fontById } from './fonts.js';
import { GLYPHS } from './glyphs.js';
import { renameFont, scaleEm, fontInfo, MAX_FONT_BYTES } from './ttf.js';
import { wavRebuild, SOUND_NAMES, MAX_SOUND_BYTES } from './wav.js';
import { SET_IDS, TUNE_IDS, SOUND_DEFAULTS, soundSettings, soundWav } from './sfx.js';
import { FONTS } from './fonts.js';
import { GRID_LAYOUTS, cleanOwnTiles, tileFiles, isCarousel, BLANK_SVG } from './tiles.js';
import { defaultMenu, cleanLayers, cleanItems, MENU_ITEMS, NAV, NAV_IDS, TEMPLATE_IDS, LATER_TEMPLATES, menuPicturePath, defaultDecor, cleanDecor, SPLASH_ROLES, defaultSplash, cleanSplash } from './scene.js';

export const SCREEN = { w: 640, h: 480 };
export const RES = '640x480';
export const THEME_VERSION = '2606.0';
// The counter's separator as the export writes it; the console reads it with
// one more leading space (iniRead).
export const COUNTER_SEPARATOR = '/ ';

// Own wallpapers per screen: the screen in the preview, the frontend
// modules whose wallpaper it is, and its label. The frontend looks a
// wallpaper up per module (common/ui/image.c get_wallpaper_path and
// load_image_specifics): image/wall/<module>.png, then image/wall/default.png.
export const WALL_SLOTS = {
  main: { label: 'Main menu', modules: ['muxlaunch'], screen: 'main' },
  content: { label: 'Content lists', modules: ['muxplore', 'muxcollect', 'muxhistory'], screen: 'content' },
  apps: { label: 'Applications', modules: ['muxapp'], screen: 'apps' },
  settings: { label: 'Settings', modules: ['muxconfig'], screen: 'settings' },
  info: { label: 'Information', modules: ['muxinfo'], screen: 'info' },
  charge: { label: 'Charging screen', modules: ['muxcharge'], screen: null },
};
export const WALL_KINDS = ['same', 'flat', 'gradient', 'image'];

// The pictures shown outside the frontend (internal script/var/theme.sh,
// 2606.0): the boot logo and the bootloader's charge picture, which
// UPDATE_BOOTLOGO converts from image/<role>.png to BMP on the boot
// partition, and the reboot and shutdown splashes musplash shows from
// image/<role>.png. Each is the console's own (nothing written), drawn by
// musth from the theme, or a picture of your own; drawn and own pictures
// are written by the page only, as a 640x480 PNG it has encoded itself.
export const SPLASH_KINDS = ['console', 'drawn', 'image'];
function defaultBoot() {
  return Object.fromEntries(Object.keys(SPLASH_ROLES).map((r) => [r, { kind: 'console', image: '', layers: defaultSplash(r) }]));
}
function cleanBoot(v) {
  const out = defaultBoot();
  if (!v || typeof v !== 'object') return out;
  for (const r of Object.keys(SPLASH_ROLES)) {
    const g = v[r];
    if (!g || typeof g !== 'object') continue;
    if (isScreenPng(g.image)) out[r].image = g.image;
    if (SPLASH_KINDS.includes(g.kind)) out[r].kind = g.kind;
    if (out[r].kind === 'image' && !out[r].image) out[r].kind = 'console';
    out[r].layers = cleanSplash(g.layers, r);
  }
  return out;
}

// Checked media are remembered by their data URL (strings are shared
// between undo steps, so the same string comes back on every commit). The
// page calls keepChecked() with the media its undo history still holds, so
// the cache never keeps a picture, font or sound the history has dropped.
const checked = new Map();
const MAX_CHECKED = 64;
function checkOnce(url, fn) {
  if (checked.has(url)) return checked.get(url);
  let r;
  try {
    r = fn(dataBytes(url));
  } catch (e) {
    r = e instanceof Error ? e : new Error(String(e));
  }
  while (checked.size >= MAX_CHECKED) checked.delete(checked.keys().next().value);
  checked.set(url, r);
  // A rebuilt sound is checked already: its own URL gives the same answer.
  if (r && !(r instanceof Error) && r.url && r.url !== url) checked.set(r.url, { ...r, url: r.url });
  return r;
}
export function keepChecked(urls) {
  for (const k of [...checked.keys()]) if (!urls.has(k)) checked.delete(k);
}
export function checkedCount() {
  return checked.size;
}

// Theme sounds: { name: WAV data URL } for the names audio.c loads (wav.js).
const SOUND_URL = /^data:audio\/(wav|x-wav|wave|vnd\.wave);base64,[A-Za-z0-9+/=]+$/;
// { info, url } with `url` the rebuilt canonical WAV (wav.js wavRebuild;
// the same string when the file was canonical already), or an Error.
export function soundCheck(url) {
  if (typeof url !== 'string' || !SOUND_URL.test(url) || url.length > MAX_SOUND_BYTES * 1.4) return new Error('it is not a WAV file');
  return checkOnce(url, (bytes) => {
    const { bytes: out, info } = wavRebuild(bytes);
    const same = out.length === bytes.length && out.every((x, i) => x === bytes[i]);
    return { info, url: same ? url : `data:audio/wav;base64,${bytesBase64(out)}` };
  });
}
function bytesBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
// The theme's sounds (sfx.js): `on` false writes no sound at all; `set` is a
// built-in set or 'none' (only your own files, as before built-in sets);
// `tune` the signatures' and the confirm and back pair's tune ('' for the
// set's own); level, pitch, length, brightness and space shape the whole set; `silent`
// lists the sounds left out on purpose. Your own WAVs are t.sounds and win
// over the set.
export function defaultSound() {
  return { on: true, set: 'none', tune: '', level: SOUND_DEFAULTS.level, pitch: SOUND_DEFAULTS.pitch, length: SOUND_DEFAULTS.length, bright: SOUND_DEFAULTS.bright, space: SOUND_DEFAULTS.space, silent: [] };
}
function cleanSound(v) {
  const out = defaultSound();
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  if (typeof v.on === 'boolean') out.on = v.on;
  if (v.set === 'none' || SET_IDS.includes(v.set)) out.set = v.set;
  // '' plays the set's own tune.
  if (TUNE_IDS.includes(v.tune)) out.tune = v.tune;
  const s = soundSettings(v);
  for (const k of ['level', 'pitch', 'length', 'bright', 'space']) if (v[k] !== undefined) out[k] = s[k];
  if (Array.isArray(v.silent)) out.silent = SOUND_NAMES.filter((n) => v.silent.includes(n));
  return out;
}
// What the console gets for one sound: 'own' (your file), 'builtin' (the
// set's), or 'silent' (no file: left out on purpose, or no set chosen).
export function soundState(t, name) {
  if (t.sounds[name]) return 'own';
  if (t.sound.set === 'none' || t.sound.silent.includes(name)) return 'silent';
  return 'builtin';
}

function cleanSounds(v) {
  const out = {};
  if (!v || typeof v !== 'object') return out;
  for (const n of SOUND_NAMES) {
    const r = typeof v[n] === 'string' ? soundCheck(v[n]) : null;
    if (r && !(r instanceof Error)) out[n] = r.url;
  }
  return out;
}

// A font of the user's own, as a data URL of the TTF or OTF (ttf.js fontInfo).
const FONT_URL = /^data:font\/(ttf|otf);base64,[A-Za-z0-9+/=]+$/;
export function ownFontInfo(url) {
  if (typeof url !== 'string' || !FONT_URL.test(url) || url.length > MAX_FONT_BYTES * 1.4) return new Error('it is not a font file');
  return checkOnce(url, fontInfo);
}

function defaultScreens() {
  return Object.fromEntries(Object.keys(WALL_SLOTS).map((k) => [k, { kind: 'same', direction: 'vertical', image: '', decor: false, layers: defaultDecor() }]));
}

// The wallpaper slot a preview screen uses (the passcode screen has none).
export function slotOfScreen(screen) {
  return Object.keys(WALL_SLOTS).find((k) => WALL_SLOTS[k].screen === screen) || null;
}

// What a screen's wallpaper is made of: its own slot, or every screen's.
// { source: 'all' | slot id, kind: 'flat' | 'gradient' | 'image', image,
//   direction, decor, layers, bg, bgEnd } (bg/bgEnd: colour slot ids).
export function effectiveWall(t, slot) {
  const own = slot && t.wallpaper.screens[slot];
  if (own && own.kind !== 'same') {
    return { source: slot, kind: own.kind, image: own.image, direction: own.direction, decor: own.decor, layers: own.layers, bg: `wall.${slot}.background`, bgEnd: `wall.${slot}.gradient`, darken: 0 };
  }
  const w = t.wallpaper;
  return { source: 'all', kind: w.mode, image: w.image, direction: w.direction, decor: w.decor, layers: w.layers, bg: 'screen.background', bgEnd: 'screen.gradient', darken: w.darken };
}

// The slots with an own wallpaper, in order.
export function ownSlots(t) {
  return Object.keys(WALL_SLOTS).filter((k) => t.wallpaper.screens[k].kind !== 'same');
}

// One line per own wallpaper the console would not show: a moving
// background plays in place of the wallpaper (with the console's Video
// Wallpaper on), and the menu pictures cover the main menu's.
export function wallWarnings(t) {
  const out = {};
  const m = t.wallpaper.motion;
  const moving = motionOn(t);
  for (const k of ownSlots(t)) {
    if (moving && (m.scope === 'all' || k === 'main')) out[k] = 'With Video Wallpaper on in the console\'s Customisation, the moving background plays here instead of this wallpaper.';
    else if (k === 'main' && t.launcher.layout === 'pictures') out[k] = 'The menu pictures cover the main menu, so this wallpaper does not show there.';
  }
  return out;
}

function cleanScreens(v) {
  const out = defaultScreens();
  if (!v || typeof v !== 'object') return out;
  for (const k of Object.keys(WALL_SLOTS)) {
    const g = v[k];
    if (!g || typeof g !== 'object') continue;
    if (WALL_KINDS.includes(g.kind)) out[k].kind = g.kind;
    if (g.direction === 'vertical' || g.direction === 'horizontal') out[k].direction = g.direction;
    if (isScreenPng(g.image)) out[k].image = g.image;
    out[k].decor = g.decor === true;
    out[k].layers = cleanDecor(g.layers);
    if (out[k].kind === 'image' && !out[k].image) out[k].kind = 'same';
  }
  return out;
}

export function defaultContentGrid() {
  return { layout: 'list', cols: 3, rows: 2, lines: 9, cellW: null, cellH: null, gap: 8, lineGap: 2, radius: 10, border: 2, cellAlpha: 255, labels: 'below', textPad: null, apps: false, builtin: true, own: {}, ...defaultGridBar() };
}
// The name bar (CURRENT_ITEM_LABEL): off, above the footer or under the
// header (and counter); its size, corners, frame and text alignment. These
// came after the grid: a theme saves only the ones it changed.
export function defaultGridBar() {
  return { bar: 'off', barW: null, barH: null, barRadius: null, barBorder: 0, barAlign: 'center' };
}
// Ranges of the content grid's numbers; the ones in GRID_AUTO may be null.
export const GRID_RANGES = {
  cols: [1, 6], rows: [1, 5], lines: [3, 13], cellW: [48, 620], cellH: [32, 400], gap: [0, 40], lineGap: [0, 20], radius: [0, 60], border: [0, 8], cellAlpha: [0, 255], textPad: [0, 120],
  barW: [80, 640], barH: [20, 120], barRadius: [0, 60], barBorder: [0, 8],
};
const GRID_AUTO = new Set(['cellW', 'cellH', 'textPad', 'barW', 'barH', 'barRadius']);
function cleanGridValue(key, v, def) {
  if (key === 'layout') return GRID_LAYOUTS.includes(v) ? v : def;
  if (key === 'labels') return v === 'below' || v === 'none' ? v : def;
  if (key === 'bar') return ['off', 'bottom', 'top'].includes(v) ? v : def;
  if (key === 'barAlign') return ['left', 'center', 'right'].includes(v) ? v : def;
  if (key === 'apps' || key === 'builtin') return Boolean(v);
  if (key === 'own') return cleanOwnTiles(v);
  if (GRID_AUTO.has(key) && (v === null || v === '')) return null;
  const n = Number(v);
  if (!GRID_RANGES[key] || v === null || v === '' || !Number.isFinite(n)) return def;
  const [lo, hi] = GRID_RANGES[key];
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

// The variant a first visit starts from (a browser with no kept draft),
// by its file in web/variants/. The order of Start from is index.json's
// and does not depend on it.
export const FIRST_VARIANT = '2-mustard.json';

export const DEFAULT_THEME = {
  format: 'musth',
  version: 1,
  name: 'Untitled',
  author: '',
  // The theme's own named colours. Part colours link to one of these by id
  // (t.links) or have a colour of their own (t.overrides).
  colors: [
    { id: 'background', name: 'Background', value: '#1d1c1a' },
    { id: 'text', name: 'Text', value: '#ecebe6' },
    { id: 'muted', name: 'Muted text', value: '#8c8982' },
    { id: 'accent', name: 'Accent', value: '#d9a521' },
    { id: 'focus', name: 'Focused item', value: '#2f2d29' },
    { id: 'focusText', name: 'Focused text', value: '#ffffff' },
    { id: 'panel', name: 'Item fill', value: '#000000' },
    { id: 'header', name: 'Header bar', value: '#1d1c1a' },
    { id: 'footer', name: 'Footer bar', value: '#1d1c1a' },
    { id: 'icon', name: 'Icons', value: '#ecebe6' },
    { id: 'iconFocus', name: 'Focused icon', value: '#ffffff' },
    { id: 'surface', name: 'Surface', value: '#32312e' },
    { id: 'line', name: 'Lines', value: '#575653' },
  ],

  wallpaper: {
    mode: 'flat', direction: 'vertical', image: '', darken: 0, motion: { kind: 'none', scope: 'main', seconds: 10, saver: false, video: '' },
    // Decoration on every screen (scene.js DECOR), and own wallpapers per
    // screen (WALL_SLOTS); both baked to PNG at export.
    decor: false,
    layers: defaultDecor(),
    screens: defaultScreens(),
  },
  // own: a TTF/OTF of the user's own (data URL); charge: '' or a font id
  // for the charging screen alone (font/muxcharge.ttf).
  font: { id: 'atkinson', list: 22, header: 20, footer: 18, panel: 20, own: '', charge: '' },
  list: { items: 8, padLeft: 16, radius: 8, focusFill: 255, mark: 'none', markWidth: 4, panelAlpha: 0, glyphs: true, margin: 0, longNames: 'scroll', counterHide: 0 },
  launcher: { layout: 'list', columns: 3, labels: 'current', cellRadius: 14, iconSize: 64, cellAlpha: 0 },
  // The Pictures main menu (scene.js): template, D-pad pattern, main-menu
  // switches, item texts, own pictures and the layers' values.
  menu: defaultMenu(),
  header: { height: 44, barAlpha: 0, clock: 'left', battery: true },
  footer: { height: 44, barAlpha: 0, hints: 'left' },
  // set: 'musth' (line icons, the line width applies) or 'bootstrap'
  // (Bootstrap Icons, filled shapes); buttons: the button glyphs as filled
  // discs or rings; focusFill: picture menus draw the focused tile's icon in
  // its fill form. A file without them is a musth-icon theme.
  icons: { stroke: 1.75, tint: true, custom: {}, set: 'musth', buttons: 'disc', focusFill: false },
  boxart: { listWidth: 380 },
  // The content lists as a grid (web/tiles.js): 'list' keeps them lists,
  // 'tiles' shows cols x rows tiles with a picture per system folder,
  // 'labels' one column of `lines` centred labels (`lineGap` apart; tiles
  // are `gap` apart). Cell sizes null are worked out from the counts;
  // textPad null likewise. own: { name: PNG
  // data URL } pictures of one's own, by the folder or system name the
  // console looks up.
  contentGrid: defaultContentGrid(),
  // Boot logo, charge, reboot and shutdown pictures, theme sounds (the
  // built-in set and its controls) and your own WAVs.
  boot: defaultBoot(),
  sound: defaultSound(),
  sounds: {},
  // Per-part colours: { slot id: colour id } for a link to a named colour,
  // { slot id: value } for a part's own colour (and opacities).
  links: {},
  overrides: {},
  // Per-part sizes, paddings and positions. null means "worked out by the
  // builder" (the layout it would use anyway).
  geo: {
    counterRadius: null, counterPad: 4, counterAlign: 'right', counterSide: 16, counterTop: null, counterBorder: 0,
    clockPadLeft: 12, clockPadRight: 12, statusPadLeft: 12, statusPadRight: 12, titleAlign: 'center', titlePadLeft: 12, titlePadRight: 12, headerTextPadTop: 0, headerTextPadBottom: 0,
    hintSpacing: 6, hintIconSize: 0, footerTextPadTop: 0, footerTextPadBottom: 0, headerIconSize: 0,
    listTop: 0, listTextPadTop: 0, listTextPadRight: 8, listAlign: 'left', glyphGap: 10, listIconSize: 0, itemMarkWidth: null,
    boxartRadius: null,
    cellSize: null, cellGap: null, cellBorder: null, gridOffsetX: 0, gridOffsetY: 0, cellIconTop: null, cellTextPadBottom: 8, cellTextPadSide: 4,
    labelWidth: null, labelHeight: null, labelOffsetX: 0, labelOffsetY: 0, labelRadius: null, labelBorder: 0,
    labelPadLeft: null, labelPadRight: 0, labelPadTop: 0, labelPadBottom: 0, labelTextAlign: null,
    msgRadius: null, msgPadTop: 8, msgPadBottom: 8, helpRadius: null, dlgRadius: null, dlgSelRadius: null,
    barWidth: 615, barHeight: 42, barY: 384, barRadius: null, barProgressWidth: 550, barProgressHeight: 14, barProgressRadius: null,
    oskRadius: null, oskKeyRadius: null, loadY: 165, chargeY: 165,
    rollRadius: null, rollSelectRadius: null, rollBorderRadius: null, terminalSize: 15,
  },
};

// Ranges of the geometry values; the ones listed in GEO_AUTO may also be null.
const GEO_RANGES = {
  counterRadius: [0, 40], counterPad: [0, 24], counterSide: [0, 200], counterTop: [0, 440], counterBorder: [0, 8],
  clockPadLeft: [0, 200], clockPadRight: [0, 200], statusPadLeft: [0, 200], statusPadRight: [0, 200], titlePadLeft: [0, 300], titlePadRight: [0, 300],
  headerTextPadTop: [0, 20], headerTextPadBottom: [0, 20],
  hintSpacing: [0, 40], hintIconSize: [0, 64], headerIconSize: [0, 72], footerTextPadTop: [0, 20], footerTextPadBottom: [0, 20],
  listTop: [-40, 120], listTextPadTop: [0, 20], listTextPadRight: [0, 120], glyphGap: [0, 40], listIconSize: [0, 64], itemMarkWidth: [0, 10],
  boxartRadius: [0, 60],
  cellSize: [32, 300], cellGap: [0, 60], cellBorder: [0, 10], gridOffsetX: [-320, 320], gridOffsetY: [-240, 240], cellIconTop: [0, 200],
  cellTextPadBottom: [0, 60], cellTextPadSide: [0, 40],
  labelWidth: [40, 640], labelHeight: [16, 200], labelOffsetX: [-320, 320], labelOffsetY: [-240, 240], labelRadius: [0, 100],
  labelBorder: [0, 8], labelPadLeft: [0, 200], labelPadRight: [0, 200], labelPadTop: [0, 60], labelPadBottom: [0, 60],
  msgRadius: [0, 40], msgPadTop: [0, 40], msgPadBottom: [0, 40], helpRadius: [0, 60], dlgRadius: [0, 60], dlgSelRadius: [0, 40],
  barWidth: [80, 640], barHeight: [16, 160], barY: [0, 460], barRadius: [0, 80], barProgressWidth: [20, 620], barProgressHeight: [2, 60], barProgressRadius: [0, 30],
  oskRadius: [0, 40], oskKeyRadius: [0, 30], loadY: [-240, 240], chargeY: [-240, 240],
  rollRadius: [0, 40], rollSelectRadius: [0, 40], rollBorderRadius: [0, 60], terminalSize: [8, 32],
};
// Geometry values that are a choice rather than a number; null means auto
// where GEO_AUTO lists the key.
const GEO_ENUMS = {
  counterAlign: ['left', 'center', 'right'],
  titleAlign: ['left', 'center', 'right'],
  listAlign: ['left', 'center', 'right'],
  labelTextAlign: ['left', 'center', 'right'],
};
const GEO_AUTO = new Set(['labelTextAlign', 'counterRadius', 'counterTop', 'itemMarkWidth', 'boxartRadius', 'cellSize', 'cellGap', 'cellBorder', 'cellIconTop', 'labelWidth', 'labelHeight', 'labelRadius', 'labelPadLeft', 'msgRadius', 'helpRadius', 'dlgRadius', 'dlgSelRadius', 'barRadius', 'barProgressRadius', 'oskRadius', 'oskKeyRadius', 'rollRadius', 'rollSelectRadius', 'rollBorderRadius']);

const ENUMS = {
  'wallpaper.mode': ['flat', 'gradient', 'image'],
  'wallpaper.direction': ['vertical', 'horizontal'],
  'list.mark': ['none', 'left', 'bottom', 'frame'],
  'list.longNames': ['scroll', 'wrap'],
  'launcher.layout': ['list', 'grid', 'row', 'rail', 'pictures'],
  'menu.template': TEMPLATE_IDS,
  'menu.nav': NAV_IDS,
  'launcher.labels': ['current', 'below', 'none'],
  'header.clock': ['left', 'center', 'right', 'hidden'],
  'footer.hints': ['left', 'center', 'right', 'around', 'between', 'evenly', 'hidden'],
  'icons.set': ['musth', 'bootstrap'],
  'icons.buttons': ['disc', 'ring'],
};

const RANGES = {
  'font.list': [12, 40], 'font.header': [12, 36], 'font.footer': [12, 32], 'font.panel': [12, 36],
  'list.items': [4, 12], 'list.padLeft': [4, 60], 'list.radius': [0, 40], 'list.focusFill': [0, 255],
  'list.markWidth': [1, 10], 'list.panelAlpha': [0, 255], 'list.margin': [0, 80], 'list.counterHide': [0, 5],
  'launcher.columns': [3, 5], 'launcher.cellRadius': [0, 80], 'launcher.iconSize': [24, 140], 'launcher.cellAlpha': [0, 255],
  'header.height': [24, 72], 'header.barAlpha': [0, 255],
  'footer.height': [24, 72], 'footer.barAlpha': [0, 255],
  'icons.stroke': [1, 3], 'boxart.listWidth': [240, 480], 'wallpaper.darken': [0, 200],
};

// ---------------------------------------------------------------- helpers

export function hex(value, fallback = '#000000') {
  if (typeof value !== 'string') return fallback;
  let v = value.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(v)) v = v.split('').map((c) => c + c).join('');
  return /^[0-9a-fA-F]{6}$/.test(v) ? '#' + v.toLowerCase() : fallback;
}

function rgb(h) {
  const v = parseInt(hex(h).slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function mix(a, b, t) {
  const x = rgb(a), y = rgb(b);
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * t));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- colour slots

// Every colour the 2606.0 format lets a theme set separately for the parts
// of the preview. A slot follows its palette colour (or another slot) until
// it is overridden in t.overrides; `link` names what it follows, for the UI.
const HINT_BUTTONS = ['lr', 'ud', 'a', 'b', 'c', 'x', 'y', 'z', 'menu'];
const HINT_NAMES = { lr: 'Left/right', ud: 'Up/down', a: 'A', b: 'B', c: 'C', x: 'X', y: 'Y', z: 'Z', menu: 'Menu' };

export const SLOTS = {
  'screen.background': { part: 'background', label: 'Background', def: 'background' },
  'screen.gradient': { part: 'background', label: 'Gradient to', def: { value: () => '#000000' } },
  'motion.colour': { part: 'background', label: 'Moving background, colour', def: { value: (v) => mix(v('background'), v('accent'), 0.35) } },
  'motion.light': { part: 'background', label: 'Moving background, light', def: { value: (v) => mix(v('background'), v('text'), 0.16) } },
  'header.bar': { part: 'header', label: 'Bar', def: 'header' },
  'header.title': { part: 'header', label: 'Title text', def: 'text' },
  'clock.text': { part: 'clock', label: 'Clock text', def: 'text' },
  'battery.normal': { part: 'battery', label: 'Battery', def: 'text' },
  'battery.charging': { part: 'battery', label: 'Battery, charging', def: 'accent' },
  'battery.low': { part: 'battery', label: 'Battery, low', def: { value: (v) => mix(v('accent'), '#d0342c', 0.75) } },
  'status.active': { part: 'battery', label: 'Wi-Fi/Bluetooth on', def: 'text' },
  'status.normal': { part: 'battery', label: 'Wi-Fi/Bluetooth off', def: 'muted' },
  'footer.bar': { part: 'footer', label: 'Bar', def: 'footer' },
  'hint.glyph': { part: 'hint', label: 'Button icons', def: 'accent' },
  'hint.text': { part: 'hint', label: 'Button text', def: 'text' },
  'item.text': { part: 'item', label: 'Text', def: 'text' },
  'item.fill': { part: 'item', label: 'Fill', def: 'panel' },
  'item.disabled': { part: 'item', label: 'Unavailable text', def: 'muted' },
  'item.mark': { part: 'item', label: 'Mark', def: 'accent' },
  'item.markAlpha': { part: 'item', label: 'Mark opacity', link: 'hidden', alpha: true, from: () => 0 },
  'focusItem.fill': { part: 'focusItem', label: 'Fill', def: 'focus' },
  'focusItem.text': { part: 'focusItem', label: 'Text', def: 'focusText' },
  'focusItem.mark': { part: 'focusItem', label: 'Mark', def: 'accent' },
  'listIcon.normal': { part: 'icon', label: 'Icon', def: 'icon' },
  'listIcon.focus': { part: 'icon', label: 'Focused icon', def: 'iconFocus' },
  'counter.text': { part: 'counter', label: 'Text', def: 'text' },
  'counter.fill': { part: 'counter', label: 'Fill', def: 'surface' },
  'counter.fillAlpha': { part: 'counter', label: 'Fill opacity', link: 'opaque', alpha: true, from: () => 255 },
  'counter.border': { part: 'counter', label: 'Border', def: 'accent' },
  'counter.borderAlpha': { part: 'counter', label: 'Border opacity', link: 'opaque', alpha: true, from: () => 255 },
  'boxart.tint': { part: 'boxart', label: 'Tint', def: 'text', shared: 'also IMAGE_PREVIEW_RECOLOUR, both at opacity 0 unless set' },
  'boxart.tintAlpha': { part: 'boxart', label: 'Tint strength', link: 'none', alpha: true, from: () => 0 },
  'cell.fill': { part: 'cell', label: 'Fill', def: 'panel' },
  'cell.fillEnd': { part: 'cell', label: 'Fill, bottom', def: { slot: 'cell.fill' } },
  'cell.text': { part: 'cell', label: 'Label under icon', def: 'text' },
  'cell.mark': { part: 'cell', label: 'Frame', def: 'accent' },
  'cell.markAlpha': { part: 'cell', label: 'Frame opacity', link: 'hidden', alpha: true, from: () => 0 },
  'cellFocus.fill': { part: 'cellFocus', label: 'Fill', def: 'focus' },
  'cellFocus.fillEnd': { part: 'cellFocus', label: 'Fill, bottom', def: { slot: 'cellFocus.fill' } },
  'cellFocus.fillAlpha': { part: 'cellFocus', label: 'Fill opacity', link: 'Focus fill', alpha: true, from: (t) => t.list.focusFill },
  'cellFocus.mark': { part: 'cellFocus', label: 'Mark', def: 'accent' },
  'cellFocus.text': { part: 'cellFocus', label: 'Label under icon', def: 'focusText' },
  'menuIcon.normal': { part: 'cellIcon', label: 'Icon', def: 'icon' },
  'menuIcon.focus': { part: 'cellIcon', label: 'Focused icon', def: 'iconFocus' },
  'label.text': { part: 'nameLabel', label: 'Text', def: 'text' },
  'label.fill': { part: 'nameLabel', label: 'Fill', def: 'panel' },
  'label.fillEnd': { part: 'nameLabel', label: 'Fill, bottom', def: { slot: 'label.fill' } },
  'label.border': { part: 'nameLabel', label: 'Border', def: 'accent' },
  'label.borderAlpha': { part: 'nameLabel', label: 'Border opacity', link: 'opaque', alpha: true, from: () => 255 },
  'label.fillAlpha': { part: 'nameLabel', label: 'Fill opacity', link: 'Cell fill', alpha: true, from: (t) => t.launcher.cellAlpha },
  // Overlays: windows the frontend draws over a screen.
  'msg.fill': { part: 'ovMessage', label: 'Fill', def: 'surface' },
  'msg.fillAlpha': { part: 'ovMessage', label: 'Fill opacity', link: 'opaque', alpha: true, from: () => 255 },
  'msg.border': { part: 'ovMessage', label: 'Border', def: 'accent' },
  'msg.borderAlpha': { part: 'ovMessage', label: 'Border opacity', link: 'opaque', alpha: true, from: () => 255 },
  'msg.text': { part: 'ovMessage', label: 'Text', def: 'text' },
  'msg.success': { part: 'ovMessage', label: 'Border, success', def: { value: () => '#4d9e4d' } },
  'msg.warning': { part: 'ovMessage', label: 'Border, warning', def: { value: () => '#d9a33a' } },
  'msg.error': { part: 'ovMessage', label: 'Border, error', def: { value: () => '#c24b4b' } },
  'help.fill': { part: 'ovHelp', label: 'Fill', def: 'surface', shared: 'also the progress window' },
  'help.fillAlpha': { part: 'ovHelp', label: 'Fill opacity', link: 'opaque', alpha: true, from: () => 255, shared: 'also the progress window' },
  'help.border': { part: 'ovHelp', label: 'Border and lines', def: 'line', shared: 'also the progress window' },
  'help.borderAlpha': { part: 'ovHelp', label: 'Border opacity', link: 'opaque', alpha: true, from: () => 255, shared: 'also the progress window' },
  'help.title': { part: 'ovHelp', label: 'Title', def: 'accent', shared: 'also the progress window' },
  'help.text': { part: 'ovHelp', label: 'Text', def: 'text', shared: 'also the progress window' },
  'dlg.fill': { part: 'ovDialog', label: 'Fill', def: 'surface' },
  'dlg.fillAlpha': { part: 'ovDialog', label: 'Fill opacity', link: 'opaque', alpha: true, from: () => 255 },
  'dlg.border': { part: 'ovDialog', label: 'Border and lines', def: 'line' },
  'dlg.borderAlpha': { part: 'ovDialog', label: 'Border opacity', link: 'opaque', alpha: true, from: () => 255 },
  'dlg.title': { part: 'ovDialog', label: 'Title', def: 'accent' },
  'dlg.text': { part: 'ovDialog', label: 'Text and options', def: 'text' },
  'dlg.option': { part: 'ovDialog', label: 'Chosen option text', def: 'focusText' },
  'dlg.selection': { part: 'ovDialog', label: 'Chosen option fill', def: 'focus' },
  'dlg.selectionAlpha': { part: 'ovDialog', label: 'Chosen option opacity', link: 'opaque', alpha: true, from: () => 255 },
  'dlg.dim': { part: 'ovDialog', label: 'Screen dimming', link: 'medium', alpha: true, from: () => 160, shared: 'also the progress window' },
  'bar.fill': { part: 'ovBar', label: 'Fill', def: 'surface', shared: 'volume and brightness' },
  'bar.fillAlpha': { part: 'ovBar', label: 'Fill opacity', link: 'opaque', alpha: true, from: () => 255, shared: 'volume and brightness' },
  'bar.border': { part: 'ovBar', label: 'Border', def: 'line', shared: 'volume and brightness' },
  'bar.borderAlpha': { part: 'ovBar', label: 'Border opacity', link: 'none', alpha: true, from: () => 0, shared: 'volume and brightness' },
  'bar.icon': { part: 'ovBar', label: 'Icon', def: 'text', shared: 'volume and brightness' },
  'bar.iconAlpha': { part: 'ovBar', label: 'Icon tint strength', link: 'full', alpha: true, from: () => 255, shared: 'volume and brightness' },
  'bar.track': { part: 'ovBar', label: 'Track', def: 'line', shared: 'volume, brightness and the progress window' },
  'bar.trackAlpha': { part: 'ovBar', label: 'Track opacity', link: 'opaque', alpha: true, from: () => 255, shared: 'volume, brightness and the progress window' },
  'bar.value': { part: 'ovBar', label: 'Level', def: 'accent', shared: 'volume, brightness and the progress window' },
  'bar.valueAlpha': { part: 'ovBar', label: 'Level opacity', link: 'opaque', alpha: true, from: () => 255, shared: 'volume, brightness and the progress window' },
  'osk.fill': { part: 'ovKeyboard', label: 'Fill', def: 'background' },
  'osk.fillAlpha': { part: 'ovKeyboard', label: 'Fill opacity', link: 'opaque', alpha: true, from: () => 255 },
  'osk.border': { part: 'ovKeyboard', label: 'Border', def: 'line' },
  'osk.borderAlpha': { part: 'ovKeyboard', label: 'Border opacity', link: 'opaque', alpha: true, from: () => 255 },
  'osk.text': { part: 'ovKeyboard', label: 'Key text', def: 'text', shared: 'keys and the keyboard hints text' },
  'osk.textFocus': { part: 'ovKeyboard', label: 'Focused key text', def: 'focusText' },
  'osk.key': { part: 'ovKeyboard', label: 'Key', def: 'surface' },
  'osk.keyAlpha': { part: 'ovKeyboard', label: 'Key opacity', link: 'opaque', alpha: true, from: () => 255 },
  'osk.keyFocus': { part: 'ovKeyboard', label: 'Focused key', def: 'focus' },
  'osk.keyFocusAlpha': { part: 'ovKeyboard', label: 'Focused key opacity', link: 'opaque', alpha: true, from: () => 255 },
  'osk.keyBorder': { part: 'ovKeyboard', label: 'Key border', def: 'line' },
  'osk.keyBorderAlpha': { part: 'ovKeyboard', label: 'Key border opacity', link: 'none', alpha: true, from: () => 0 },
  'osk.keyBorderFocus': { part: 'ovKeyboard', label: 'Focused key border', def: 'accent' },
  'osk.keyBorderFocusAlpha': { part: 'ovKeyboard', label: 'Focused key border opacity', link: 'opaque', alpha: true, from: () => 255 },
  'load.fill': { part: 'ovLoading', label: 'Fill', def: 'background' },
  'load.fillAlpha': { part: 'ovLoading', label: 'Fill opacity', link: 'opaque', alpha: true, from: () => 255 },
  'load.text': { part: 'ovLoading', label: 'Text', def: 'text' },
  'charge.fill': { part: 'ovCharging', label: 'Fill', def: 'background' },
  'charge.fillAlpha': { part: 'ovCharging', label: 'Fill opacity', link: 'opaque', alpha: true, from: () => 255 },
  'charge.text': { part: 'ovCharging', label: 'Text', def: 'text' },
  // The passcode screen (muxpass): six digit rollers.
  'roll.text': { part: 'roll', label: 'Digits', def: 'muted' },
  'roll.textAlpha': { part: 'roll', label: 'Digits opacity', link: 'opaque', alpha: true, from: () => 255 },
  'roll.selectText': { part: 'roll', label: 'Chosen digit', def: 'focusText', shared: 'every column, focused or not' },
  'roll.selectTextAlpha': { part: 'roll', label: 'Chosen digit opacity', link: 'opaque', alpha: true, from: () => 255 },
  'roll.fill': { part: 'roll', label: 'Chosen row fill', def: 'surface' },
  'roll.fillAlpha': { part: 'roll', label: 'Chosen row opacity', link: 'opaque', alpha: true, from: () => 255 },
  'roll.selectFill': { part: 'rollFocus', label: 'Chosen row fill', def: 'focus' },
  'roll.selectFillAlpha': { part: 'rollFocus', label: 'Chosen row opacity', link: 'opaque', alpha: true, from: () => 255 },
  'roll.border': { part: 'rollFocus', label: 'Outline', def: 'line' },
  'roll.borderAlpha': { part: 'rollFocus', label: 'Outline opacity', link: 'opaque', alpha: true, from: () => 255 },
  // The terminal (muxterm) and the corner labels of the video player and
  // games.
  'terminal.text': { part: 'ovTerminal', label: 'Text', def: 'text' },
  'terminal.background': { part: 'ovTerminal', label: 'Background', def: 'background' },
  'footer.text': { part: 'ovVideo', label: 'Time and status text (FOOTER_TEXT)', def: 'text', shared: 'also the playtime and FPS labels in games' },
};
// The Pictures main menu's layers (scene.js LAYER_PARTS). Each starts from
// the list part with the same role, so a theme made before pictures gets
// pictures in its own colours.
Object.assign(SLOTS, {
  'pic.backdrop': { part: 'picBackdrop', label: 'Colour', def: { slot: 'screen.background' } },
  'pic.backdropEnd': { part: 'picBackdrop', label: 'Colour, bottom', def: { slot: 'pic.backdrop' } },
  'pic.caption': { part: 'picCaption', label: 'Text', def: { slot: 'focusItem.mark' } },
  'pic.title': { part: 'picTitle', label: 'Text', def: { slot: 'item.text' } },
  'pic.desc': { part: 'picDesc', label: 'Text', def: { slot: 'item.disabled' } },
  'pic.line': { part: 'picLine', label: 'Line', def: { slot: 'focusItem.mark' } },
  'pic.panel.fill': { part: 'picPanel', label: 'Fill', def: { slot: 'focusItem.fill' } },
  'pic.panel.border': { part: 'picPanel', label: 'Border', def: { slot: 'item.disabled' } },
  'pic.tile.fill': { part: 'picTiles', label: 'Fill', def: { slot: 'focusItem.fill' } },
  'pic.tile.border': { part: 'picTiles', label: 'Border', def: { slot: 'item.disabled' } },
  'pic.tile.icon': { part: 'picTiles', label: 'Icon', def: { slot: 'listIcon.normal' } },
  'pic.tile.label': { part: 'picTiles', label: 'Label', def: { slot: 'item.text' } },
  'pic.tileFocus.fill': { part: 'picTileFocus', label: 'Fill', def: { slot: 'focusItem.mark' } },
  'pic.tileFocus.border': { part: 'picTileFocus', label: 'Border', def: { slot: 'focusItem.mark' } },
  'pic.tileFocus.icon': { part: 'picTileFocus', label: 'Icon', def: { slot: 'screen.background' } },
  'pic.tileFocus.label': { part: 'picTileFocus', label: 'Label', def: { slot: 'screen.background' } },
  'pic.dot': { part: 'picDots', label: 'Dots', def: { slot: 'item.disabled' } },
  'pic.dotFocus': { part: 'picDots', label: 'Focused item\'s dot', def: { slot: 'focusItem.mark' } },
});
// Own wallpapers per screen: their fill and gradient colours.
for (const [k, sl] of Object.entries(WALL_SLOTS)) {
  SLOTS[`wall.${k}.background`] = { part: 'background', wall: k, label: `${sl.label}: colour`, def: { slot: 'screen.background' } };
  SLOTS[`wall.${k}.gradient`] = { part: 'background', wall: k, label: `${sl.label}: gradient to`, def: { slot: 'screen.gradient' } };
}
// The decoration (scene.js DECOR), one set of colours for every wallpaper.
Object.assign(SLOTS, {
  'deco.headerLine': { part: 'decoHeaderLine', label: 'Line', def: { slot: 'item.disabled' } },
  'deco.footerLine': { part: 'decoFooterLine', label: 'Line', def: { slot: 'item.disabled' } },
  'deco.pill': { part: 'decoPill', label: 'Fill', def: { slot: 'focusItem.fill' } },
  'deco.pillBorder': { part: 'decoPill', label: 'Border', def: { slot: 'focusItem.mark' } },
  'deco.panel': { part: 'decoPanel', label: 'Fill', def: { slot: 'focusItem.fill' } },
  'deco.panelBorder': { part: 'decoPanel', label: 'Border', def: { slot: 'item.disabled' } },
  'deco.frame': { part: 'decoFrame', label: 'Frame', def: { slot: 'focusItem.mark' } },
  'deco.text': { part: 'decoText', label: 'Text', def: { slot: 'item.disabled' } },
});
// The content grid's cells (web/tiles.js): each starts from the list part
// with the same role, so a theme gets tiles in its own colours.
Object.assign(SLOTS, {
  'tile.fill': { part: 'tile', label: 'Fill', def: { slot: 'cell.fill' } },
  'tile.fillEnd': { part: 'tile', label: 'Fill, bottom', def: { slot: 'tile.fill' } },
  'tile.text': { part: 'tile', label: 'Label', def: { slot: 'item.text' } },
  'tile.mark': { part: 'tile', label: 'Frame', def: { slot: 'item.mark' } },
  'tile.markAlpha': { part: 'tile', label: 'Frame opacity', link: 'hidden', alpha: true, from: () => 0 },
  'tile.ink': { part: 'tilePicture', label: 'Drawn tiles', def: { slot: 'listIcon.normal' } },
  'tileFocus.fill': { part: 'tileFocus', label: 'Fill', def: { slot: 'focusItem.fill' } },
  'tileFocus.fillEnd': { part: 'tileFocus', label: 'Fill, bottom', def: { slot: 'tileFocus.fill' } },
  'tileFocus.fillAlpha': { part: 'tileFocus', label: 'Fill opacity', link: 'Focus fill', alpha: true, from: (t) => t.list.focusFill },
  'tileFocus.text': { part: 'tileFocus', label: 'Label', def: { slot: 'focusItem.text' } },
  'tileFocus.mark': { part: 'tileFocus', label: 'Frame', def: { slot: 'focusItem.mark' } },
  'tileFocus.ink': { part: 'tilePicture', label: 'Drawn tiles, focused', def: { slot: 'listIcon.focus' } },
  // The name bar of the focused item.
  'tileBar.text': { part: 'tileBar', label: 'Text', def: { slot: 'tileFocus.text' } },
  'tileBar.fill': { part: 'tileBar', label: 'Fill', def: { slot: 'tileFocus.fill' } },
  'tileBar.fillEnd': { part: 'tileBar', label: 'Fill, bottom', def: { slot: 'tileBar.fill' } },
  'tileBar.fillAlpha': { part: 'tileBar', label: 'Fill opacity', link: 'Cell fill', alpha: true, from: (t) => t.contentGrid.cellAlpha },
  'tileBar.border': { part: 'tileBar', label: 'Frame', def: { slot: 'tileFocus.mark' } },
  'tileBar.borderAlpha': { part: 'tileBar', label: 'Frame opacity', link: 'opaque', alpha: true, from: () => 255 },
});
// Boot logo, charge, reboot and shutdown pictures (scene.js SPLASH).
Object.assign(SLOTS, {
  'boot.background': { part: 'bootBackdrop', label: 'Top', def: { slot: 'screen.background' } },
  'boot.gradient': { part: 'bootBackdrop', label: 'Bottom', def: { slot: 'boot.background' } },
  'boot.title': { part: 'bootTitle', label: 'Text', def: { slot: 'item.text' } },
  'boot.line': { part: 'bootLine', label: 'Line', def: { slot: 'focusItem.mark' } },
  'boot.caption': { part: 'bootCaption', label: 'Text', def: { slot: 'item.disabled' } },
});
for (const b of HINT_BUTTONS) {
  SLOTS[`hint.${b}.glyph`] = { part: 'hint', button: b, label: `${HINT_NAMES[b]} icon`, def: { slot: 'hint.glyph' }, ...(['a', 'b', 'x', 'y'].includes(b) ? { shared: 'footer and keyboard hints' } : {}) };
  SLOTS[`hint.${b}.text`] = { part: 'hint', button: b, label: `${HINT_NAMES[b]} text`, def: { slot: 'hint.text' } };
}

// Where a colour slot gets its colour: { link: colour id } or { value }.
// Explicit choices first; otherwise the slot's default (`def`): a link to the
// named colour with that id when the theme has it, a computed colour of its
// own, or whatever another slot has.
function namedValue(t, id) {
  const c = Array.isArray(t.colors) && t.colors.find((x) => x.id === id);
  return c ? c.value : undefined;
}

const STARTER = Object.fromEntries(DEFAULT_THEME.colors.map((c) => [c.id, c.value]));

export function slotState(t, id, depth = 0) {
  const o = t.overrides && t.overrides[id];
  if (o !== undefined) return { value: o };
  const l = t.links && t.links[id];
  if (l && namedValue(t, l) !== undefined) return { link: l };
  const d = SLOTS[id].def;
  if (typeof d === 'string') return namedValue(t, d) !== undefined ? { link: d } : { value: STARTER[d] };
  if (d.slot && depth < 4) return slotState(t, d.slot, depth + 1);
  return { value: d.value((rid) => namedValue(t, rid) ?? STARTER[rid]) };
}

// The colour (or opacity) a slot has in theme t.
export function col(t, id) {
  const slot = SLOTS[id];
  if (slot.alpha) {
    const o = t.overrides && t.overrides[id];
    return o !== undefined ? o : slot.from(t);
  }
  const s = slotState(t, id);
  return s.link !== undefined ? namedValue(t, s.link) : s.value;
}

// How many colour slots link to the named colour `cid`.
export function slotsUsing(t, cid) {
  return Object.keys(SLOTS).filter((id) => !SLOTS[id].alpha && slotState(t, id).link === cid);
}

function cleanOverrides(v) {
  const out = {};
  if (!v || typeof v !== 'object') return out;
  for (const [id, value] of Object.entries(v)) {
    if (!Object.hasOwn(SLOTS, id)) continue;
    const slot = SLOTS[id];
    if (slot.alpha) {
      const n = Number(value);
      if (Number.isFinite(n)) out[id] = Math.min(255, Math.max(0, Math.round(n)));
    } else {
      const h = hex(value, '');
      if (h) out[id] = h;
    }
  }
  return out;
}

// The palette before named colours: fixed roles in an object. Each role
// becomes a named colour with the same id, and the two shades musth used to
// derive from background and text become colours of their own.
const OLD_ROLE_NAMES = { background: 'Background', text: 'Text', muted: 'Muted text', accent: 'Accent', focus: 'Focused item', focusText: 'Focused text', panel: 'Item fill', header: 'Header bar', footer: 'Footer bar', icon: 'Icons', iconFocus: 'Focused icon' };

export const MAX_COLORS = 64;
const COLOR_ID = /^[A-Za-z0-9_-]{1,32}$/;

function cleanColors(v) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const role = (k) => hex(v[k], STARTER[k]);
    const list = Object.keys(OLD_ROLE_NAMES).map((k) => ({ id: k, name: OLD_ROLE_NAMES[k], value: role(k) }));
    list.push({ id: 'surface', name: 'Surface', value: mix(role('background'), role('text'), 0.1) });
    list.push({ id: 'line', name: 'Lines', value: mix(role('background'), role('text'), 0.28) });
    return list;
  }
  if (!Array.isArray(v)) return null;
  const out = [];
  const seen = new Set();
  for (const c of v) {
    if (!c || typeof c !== 'object' || !COLOR_ID.test(String(c.id)) || seen.has(String(c.id))) continue;
    seen.add(String(c.id));
    const name = typeof c.name === 'string' && c.name.trim() ? c.name.trim().slice(0, 32) : String(c.id);
    out.push({ id: String(c.id), name, value: hex(c.value, '#808080') });
    if (out.length >= MAX_COLORS) break;
  }
  return out;
}

// Every colour slot ends up either linked to a named colour or with a colour
// of its own, so what a theme looks like never depends on hidden defaults.
function settleSlots(t, givenLinks) {
  const links = {};
  if (givenLinks && typeof givenLinks === 'object') {
    for (const [id, cid] of Object.entries(givenLinks)) {
      if (Object.hasOwn(SLOTS, id) && !SLOTS[id].alpha && t.overrides[id] === undefined && namedValue(t, cid) !== undefined) links[id] = cid;
    }
  }
  t.links = links;
  for (const id of Object.keys(SLOTS)) {
    if (SLOTS[id].alpha || t.overrides[id] !== undefined || links[id]) continue;
    const s = slotState(t, id);
    if (s.link !== undefined) links[id] = s.link;
    else t.overrides[id] = s.value;
  }
}

// ---------------------------------------------------------------- named colours

// Operations on the Colours list and on a slot's choice. Each returns a new
// normalized theme and leaves `t` alone.
export function addColor(t, name, value) {
  const next = clone(t);
  let n = next.colors.length + 1;
  while (next.colors.some((c) => c.id === `c${n}`)) n++;
  next.colors.push({ id: `c${n}`, name: (name || `Colour ${n}`).slice(0, 32), value: hex(value, '#808080') });
  return normalize(next);
}

export function renameColor(t, id, name) {
  const next = clone(t);
  const c = next.colors.find((x) => x.id === id);
  if (c && typeof name === 'string' && name.trim()) c.name = name.trim().slice(0, 32);
  return normalize(next);
}

export function setColor(t, id, value) {
  const next = clone(t);
  const c = next.colors.find((x) => x.id === id);
  if (c) c.value = hex(value, c.value);
  return normalize(next);
}

// Parts that used the colour keep the value as their own.
export function removeColor(t, id) {
  const next = clone(t);
  const value = namedValue(next, id);
  for (const [slot, cid] of Object.entries(next.links)) {
    if (cid !== id) continue;
    delete next.links[slot];
    next.overrides[slot] = value;
  }
  next.colors = next.colors.filter((c) => c.id !== id);
  return normalize(next);
}

export function linkSlot(t, slot, id) {
  const next = clone(t);
  delete next.overrides[slot];
  next.links[slot] = id;
  return normalize(next);
}

export function ownSlot(t, slot, value) {
  const next = clone(t);
  delete next.links[slot];
  next.overrides[slot] = hex(value, col(t, slot));
  return normalize(next);
}

// INI colour: six hex digits, upper case, no '#'.
const ini = (h) => hex(h).slice(1).toUpperCase();

// A copy of the objects and arrays that shares every string with the
// original. Pictures, videos and icons are long data-URL strings, so a theme
// copied for each undo step costs only its structure, not its media.
export function copy(v) {
  if (Array.isArray(v)) return v.map(copy);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) o[k] = copy(v[k]);
    return o;
  }
  return v;
}
const clone = copy;

// The long media strings of a theme (wallpaper, video, icons).
export function mediaOf(t) {
  const out = [];
  if (t.wallpaper && t.wallpaper.image) out.push(t.wallpaper.image);
  if (t.wallpaper && t.wallpaper.motion && t.wallpaper.motion.video) out.push(t.wallpaper.motion.video);
  for (const url of Object.values((t.icons && t.icons.custom) || {})) out.push(url);
  for (const sl of Object.values((t.wallpaper && t.wallpaper.screens) || {})) if (sl && sl.image) out.push(sl.image);
  if (t.menu) {
    for (const url of Object.values(t.menu.own || {})) out.push(url);
    if (t.menu.backdrop) out.push(t.menu.backdrop);
  }
  for (const b of Object.values(t.boot || {})) if (b && b.image) out.push(b.image);
  for (const url of Object.values(t.sounds || {})) out.push(url);
  for (const url of Object.values((t.contentGrid && t.contentGrid.own) || {})) out.push(url);
  if (t.font && t.font.own) out.push(t.font.own);
  return out;
}

// Merge `input` onto the defaults and force every value into range, so the
// exporter never writes a key the frontend would misread.
export function normalize(input) {
  const out = clone(DEFAULT_THEME);
  const src = input && typeof input === 'object' ? input : {};
  // One line of printable text (name.txt and credits.txt on the console).
  if (typeof src.name === 'string' && src.name.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()) out.name = src.name.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 48);
  if (typeof src.author === 'string') out.author = src.author.trim().slice(0, 64);
  out.overrides = cleanOverrides(src.overrides);
  const colors = cleanColors(src.colors);
  if (colors) out.colors = colors;
  // The old gradient end colour is the background's "Gradient to" now.
  if (src.wallpaper && src.wallpaper.color2 !== undefined && out.overrides['screen.gradient'] === undefined && !(src.links && src.links['screen.gradient'])) {
    out.overrides['screen.gradient'] = hex(src.wallpaper.color2, '#000000');
  }
  for (const group of Object.keys(out)) {
    const def = out[group];
    if (!def || typeof def !== 'object' || Array.isArray(def) || group === 'links' || group === 'overrides' || group === 'boot' || group === 'sound' || group === 'sounds') continue;
    const given = src[group] && typeof src[group] === 'object' ? src[group] : {};
    for (const key of Object.keys(def)) {
      const path = `${group}.${key}`;
      const v = given[key];
      if (v === undefined) continue;
      if (ENUMS[path]) def[key] = ENUMS[path].includes(v) ? v : def[key];
      else if (RANGES[path]) {
        const n = Number(v);
        if (Number.isFinite(n)) {
          const [lo, hi] = RANGES[path];
          def[key] = Math.min(hi, Math.max(lo, path === 'icons.stroke' ? Math.round(n * 100) / 100 : path === 'list.counterHide' ? Math.round(n * 2) / 2 : Math.round(n)));
        }
      } else if (typeof def[key] === 'boolean') def[key] = Boolean(v);
      else if (group === 'menu') def[key] = cleanMenuValue(key, v, def[key]);
      else if (group === 'contentGrid') def[key] = cleanGridValue(key, v, def[key]);
      else if (key === 'id') def[key] = v === 'own' ? 'own' : fontById(String(v)).id;
      else if (path === 'font.own') def[key] = ownFontInfo(v) instanceof Error ? '' : v;
      else if (path === 'font.charge') def[key] = v === 'own' || v === '' ? v : fontById(String(v)).id;
      else if (key === 'image') def[key] = typeof v === 'string' && WALLPAPER_URL.test(v) && v.length <= MAX_WALLPAPER_BYTES * 1.4 ? v : '';
      else if (path === 'icons.custom') def[key] = cleanCustomIcons(v);
      else if (path === 'wallpaper.motion') def[key] = cleanMotion(v, def[key]);
      else if (path === 'wallpaper.layers') def[key] = cleanDecor(v);
      else if (path === 'wallpaper.screens') def[key] = cleanScreens(v);
      else if (group === 'geo') {
        if ((v === null || v === '') && GEO_AUTO.has(key)) def[key] = null;
        else if (GEO_ENUMS[key]) def[key] = GEO_ENUMS[key].includes(v) ? v : def[key];
        else if ((v === null || v === '') && GEO_AUTO.has(key)) def[key] = null;
        else if (Number.isFinite(Number(v)) && v !== null && v !== '') {
          const [lo, hi] = GEO_RANGES[key];
          def[key] = Math.min(hi, Math.max(lo, Math.round(Number(v))));
        }
      }
    }
  }
  if (out.launcher.columns % 2 === 0) out.launcher.columns = 3; // a row is a centred carousel: odd counts only
  // Tiles are at least MIN_TILE across and down (labels may be lower).
  if (out.contentGrid.layout === 'tiles') {
    for (const k of ['cellW', 'cellH']) if (out.contentGrid[k] !== null && out.contentGrid[k] < MIN_TILE) out.contentGrid[k] = MIN_TILE;
  }
  if (!out.font.own) {
    if (out.font.id === 'own') out.font.id = fontById('').id;
    if (out.font.charge === 'own') out.font.charge = '';
  }
  out.boot = cleanBoot(src.boot);
  out.sound = cleanSound(src.sound);
  out.sounds = cleanSounds(src.sounds);
  settleSlots(out, src.links);
  return out;
}

// User icons: { "group/name": "data:image/svg+xml;base64,..." or PNG }.
export const MAX_ICON_BYTES = 256 * 1024;
const ICON_URL = /^data:image\/(svg\+xml|png);base64,[A-Za-z0-9+/=]+$/;

// Every icon a theme can supply: the ones musth draws and every name the
// 2606.0 frontend looks up (web/glyphs.js). Battery levels are one entry.
export const ICON_KEYS = new Set([
  ...replaceableIcons(),
  ...Object.entries(GLYPHS).flatMap(([group, names]) => names.map(([n]) => `${group}/${n}`)).filter((k) => !k.startsWith('header/capacity_')),
]);

// The wallpaper the page makes: a 640x480 PNG as a data URL.
const WALLPAPER_URL = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
const MAX_WALLPAPER_BYTES = 4 * 1024 * 1024;

// An SVG icon of one's own is kept only as the page rebuilt it
// (svg-rebuild.js): read with a strict XML reader and written again from
// what was understood, by allow-list. The rebuilt form is what is stored,
// drawn and exported; an SVG that cannot be rebuilt is dropped. Rebuilding
// its own output gives the same text, and results (refusals too) are kept
// in one cache, so nothing is rebuilt twice however often a theme is
// normalised. The icons of one theme share a work budget (THEME_WORK, a
// second or so at most), so opening any theme file stays quick; an icon
// past it is left out, and named.
export const THEME_WORK = 30000000;
const rebuilt = new Map();
// The work spent rebuilding icons so far (the tests read it).
let rebuildWork = 0;
export function iconRebuildWork() {
  return rebuildWork;
}
function rebuildCached(url, budget) {
  if (rebuilt.has(url)) return { ...rebuilt.get(url), work: 0 };
  const r = rebuildSvgUrlWith(url, { budget: Math.min(ICON_WORK, budget) });
  rebuildWork += r.work;
  // A refusal for lack of the theme's budget is not the icon's own; it is
  // not kept, so the icon is rebuilt on its own budget another time.
  if (r.url || r.work < budget) {
    rebuilt.set(url, r.url ? { url: r.url } : { error: r.error });
    if (r.url) rebuilt.set(r.url, { url: r.url });
    while (rebuilt.size > 512) rebuilt.delete(rebuilt.keys().next().value);
  }
  return r;
}
export function ownSvgUrl(url) {
  return rebuildCached(url, ICON_WORK).url || null;
}

// What the last normalize() left out of the icons it was given, as
// [{ key, reason }] (ui.js says so when a file is opened).
let lastIconRefusals = [];
export function iconRefusals() {
  return lastIconRefusals;
}

function cleanCustomIcons(v) {
  const out = {};
  lastIconRefusals = [];
  if (!v || typeof v !== 'object') return out;
  const allowed = ICON_KEYS;
  let budget = THEME_WORK;
  for (const [key, url] of Object.entries(v)) {
    if (!(allowed.has(key) && typeof url === 'string' && ICON_URL.test(url) && url.length <= MAX_ICON_BYTES * 1.4)) continue;
    if (url.startsWith('data:image/png')) {
      out[key] = url;
      continue;
    }
    if (budget <= 0 && !rebuilt.has(url)) {
      lastIconRefusals.push({ key, reason: 'the icons before it took the work a theme may take to rebuild' });
      continue;
    }
    const r = rebuildCached(url, budget);
    budget -= r.work;
    if (r.url) out[key] = r.url;
    else lastIconRefusals.push({ key, reason: r.error });
  }
  return out;
}

// A menu picture of the user's own (or the backdrop picture): a PNG data URL
// of exactly 640x480 (the page scales other sizes to it) within the
// wallpaper's size limit. Anything else from an opened file is dropped.
export function isScreenPng(url) {
  if (typeof url !== 'string' || !WALLPAPER_URL.test(url) || url.length > MAX_WALLPAPER_BYTES * 1.4) return false;
  try {
    const head = atob(url.slice(url.indexOf(',') + 1, url.indexOf(',') + 1 + 44));
    const b = Uint8Array.from(head, (c) => c.charCodeAt(0));
    const v = new DataView(b.buffer);
    return v.getUint32(0) === 0x89504e47 && v.getUint32(12) === 0x49484452 && v.getUint32(16) === SCREEN.w && v.getUint32(20) === SCREEN.h;
  } catch {
    return false;
  }
}

function cleanMenuValue(key, v, def) {
  if (key === 'items') return cleanItems(v);
  if (key === 'layers') return cleanLayers(v, def);
  if (key === 'backdrop') return isScreenPng(v) ? v : '';
  if (key === 'own') {
    const out = {};
    if (v && typeof v === 'object') for (const k of MENU_ITEMS) if (isScreenPng(v[k])) out[k] = v[k];
    return out;
  }
  return def;
}

// Moving background: a built-in loop painted in the theme colours ("drift",
// "tide") or the user's own MP4 ("video", kept as a data URL).
export const MOTION_KINDS = ['none', 'drift', 'tide', 'video'];
export const MOTION_FPS = 24;
export const MAX_VIDEO_BYTES = 12 * 1024 * 1024;
const VIDEO_URL = /^data:video\/mp4;base64,[A-Za-z0-9+/=]+$/;

function cleanMotion(v, def) {
  const out = { ...def };
  if (!v || typeof v !== 'object') return out;
  if (MOTION_KINDS.includes(v.kind)) out.kind = v.kind;
  if (v.scope === 'main' || v.scope === 'all') out.scope = v.scope;
  const n = Number(v.seconds);
  if (Number.isFinite(n)) out.seconds = Math.min(30, Math.max(3, Math.round(n)));
  out.saver = Boolean(v.saver);
  out.video = typeof v.video === 'string' && VIDEO_URL.test(v.video) && v.video.length <= MAX_VIDEO_BYTES * 1.4 ? v.video : '';
  return out;
}

export function motionOn(t) {
  const m = t.wallpaper.motion;
  return m.kind !== 'none' && (m.kind !== 'video' || Boolean(m.video));
}

export function iconKind(url) {
  return url.startsWith('data:image/png') ? 'png' : 'svg';
}

function dataBytes(url) {
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function slug(name) {
  const s = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || 'theme';
}

// The [glyph] values the theme writes: 0 = the frontend's automatic size
// (3/4 of the list row, the header height, 3/4 of a grid cell), as the
// preview draws it. The console's own Glyph Sizes setting overrides them
// unless it is left at Default.
export function themeGlyphSizes(t, L = layout(t)) {
  return { list: t.geo.listIconSize, footer: t.geo.hintIconSize, header: t.geo.headerIconSize, grid: L.grid ? L.grid.iconPx : 0 };
}

// ---------------------------------------------------------------- layout

// Numbers below follow the 2606.0 frontend (common/display/theme.c load_theme,
// common/ui/common.c init_ui_common_screen and create_grid_panel).
export function layout(t) {
  const { w: W, h: H } = SCREEN;
  const hh = t.header.height;
  const fh = t.footer.height;
  const contentHeight = H - hh - fh - 4;
  const count = t.list.items;
  const panel = Math.floor(contentHeight / count);
  const itemH = panel - 2;
  const G = t.geo;
  const glyphSize = t.list.glyphs ? (G.listIconSize > 0 ? G.listIconSize : Math.floor((itemH * 3) / 4)) : 0;
  const glyphGap = G.glyphGap;
  const textX = t.list.glyphs ? t.list.padLeft + glyphSize + glyphGap : t.list.padLeft;
  const margin = t.list.margin;

  const L = {
    W, H,
    // glyph: the battery's SVG size ([glyph] HEADER, else the header
    // height); glyphPng: a PNG battery's (else 3/4 of the header). The
    // Bluetooth and Wi-Fi icons are 75 % of either (common/ui/common.c).
    header: { h: hh, iconPx: Math.floor((hh * 3) / 4), glyph: G.headerIconSize > 0 ? G.headerIconSize : hh, glyphPng: G.headerIconSize > 0 ? G.headerIconSize : Math.floor((hh * 3) / 4) },
    footer: { h: fh, iconPx: Math.floor((fh * 3) / 4) },
    content: { y: hh + 2 + G.listTop, height: contentHeight, count, panel, itemH, rowGap: 2 },
    list: {
      x: margin,
      width: W - 2 * margin,
      glyphX: t.list.padLeft,
      glyphSize,
      glyphGap,
      textX,
      radius: Math.min(t.list.radius, Math.floor(itemH / 2)),
      textPadRight: G.listTextPadRight,
      textPadTop: G.listTextPadTop,
      align: G.listAlign,
      markFocus: t.list.mark === 'none' ? 0 : t.list.markWidth,
      markItem: t.list.mark === 'none' ? 0 : G.itemMarkWidth ?? t.list.markWidth,
    },
    hint: {
      iconPx: G.hintIconSize > 0 ? G.hintIconSize : Math.floor((itemH * 3) / 4),
      spacing: G.hintSpacing,
      // FONT_FOOTER_PAD_* are doubled and centred: the text moves by top - bottom.
      textShift: G.footerTextPadTop - G.footerTextPadBottom,
    },
    headerText: { shift: G.headerTextPadTop - G.headerTextPadBottom, clockLeft: G.clockPadLeft, clockRight: G.clockPadRight, statusLeft: G.statusPadLeft, statusRight: G.statusPadRight },
    counter: {
      radius: G.counterRadius ?? Math.min(t.list.radius, 10),
      pad: G.counterPad,
      align: G.counterAlign,
      side: G.counterSide,
      top: G.counterTop ?? hh,
      border: G.counterBorder,
    },
    boxart: { radius: G.boxartRadius ?? Math.min(t.list.radius, 12) },
    overlay: {
      msgRadius: G.msgRadius ?? Math.min(t.list.radius, 12),
      msgPadTop: G.msgPadTop,
      msgPadBottom: G.msgPadBottom,
      helpRadius: G.helpRadius ?? Math.min(t.list.radius, 16),
      dlgRadius: G.dlgRadius ?? Math.min(t.list.radius, 16),
      dlgSelRadius: G.dlgSelRadius ?? Math.min(t.list.radius, 12),
      barWidth: G.barWidth, barHeight: G.barHeight, barY: G.barY,
      barRadius: G.barRadius ?? Math.min(t.list.radius, 12),
      barProgressWidth: G.barProgressWidth, barProgressHeight: G.barProgressHeight,
      barProgressRadius: G.barProgressRadius ?? Math.min(t.list.radius, 8),
      oskRadius: G.oskRadius ?? Math.min(t.list.radius, 12),
      oskKeyRadius: G.oskKeyRadius ?? Math.min(t.list.radius, 10),
      loadY: G.loadY, chargeY: G.chargeY,
    },
    roll: {
      radius: G.rollRadius ?? Math.min(t.list.radius, 12),
      selectRadius: G.rollSelectRadius ?? Math.min(t.list.radius, 12),
      borderRadius: G.rollBorderRadius ?? Math.min(t.list.radius, 12),
    },
    terminal: { size: G.terminalSize },
    plore: { width: t.boxart.listWidth - margin },
    grid: null,
  };

  const lay = t.launcher.layout;
  if (lay === 'rail') {
    // One column of icons down the left edge, four at a time, with the name
    // of the focused item large beside it.
    const rows = 4;
    const gap = 10;
    const top = hh + 2 + 6;
    const bottom = H - fh - 2 - 6;
    const availH = bottom - top;
    const rowH = Math.floor(availH / rows);
    const cell = rowH - gap;
    const colW = cell + 12;
    const x = 20;
    const y = top + Math.floor((availH - rows * rowH) / 2);
    const iconPx = Math.min(t.launcher.iconSize, Math.floor(cell * 0.8));
    const labelX = x + colW + 20;
    const labelH = Math.round(t.font.panel * 1.5) + 24;
    const labelOn = t.launcher.labels !== 'none';
    L.grid = {
      cols: 1, rows, colW, rowH, x, y, cell, gap, iconPx,
      carousel: false,
      radius: Math.min(t.launcher.cellRadius, Math.floor(cell / 2)),
      labelsBelow: false,
      imagePadTop: 0,
      textPadBottom: 8,
      label: labelOn
        ? {
            align: 7, // LV_ALIGN_LEFT_MID
            textAlign: 1, // LV_TEXT_ALIGN_LEFT
            w: W - labelX - 24,
            h: labelH,
            offsetX: labelX,
            offsetY: Math.round((hh - fh) / 2),
            radius: Math.min(t.launcher.cellRadius, Math.floor(labelH / 2)),
            padLeft: t.launcher.cellAlpha > 0 ? 16 : 0,
          }
        : null,
    };
  } else if (lay !== 'list' && lay !== 'pictures') {
    const side = 16;
    const cols = lay === 'grid' ? 4 : t.launcher.columns;
    const rows = lay === 'grid' ? 2 : 1;
    const labelOn = t.launcher.labels === 'current';
    const labelH = labelOn ? t.font.panel + 22 : 0;
    const top = hh + 2 + 6;
    const bottom = H - fh - 2 - (labelOn ? labelH + 10 : 0) - 6;
    const availH = bottom - top;
    const colW = Math.floor((W - 2 * side) / cols);
    const gap = 12;
    let rowH;
    let cell;
    if (rows === 2) {
      rowH = Math.floor(availH / 2);
      cell = Math.min(colW, rowH) - gap;
    } else {
      cell = Math.min(colW - gap, availH - gap);
      rowH = cell + gap;
    }
    const totalW = cols * colW;
    const totalH = rows * rowH;
    const x = Math.floor((W - totalW) / 2);
    const y = top + Math.floor((availH - totalH) / 2);
    const iconPx = Math.min(t.launcher.iconSize, Math.floor(cell * 0.9));
    const below = t.launcher.labels === 'below';
    const textLine = Math.round(t.font.panel * 1.25);
    const imagePadTop = below ? Math.max(4, Math.floor((cell - iconPx - textLine - 10) / 2)) : 0;
    L.grid = {
      cols, rows, colW, rowH, x, y, cell, gap, iconPx,
      carousel: rows === 1,
      radius: Math.min(t.launcher.cellRadius, Math.floor(cell / 2)),
      labelsBelow: below,
      imagePadTop,
      textPadBottom: 8,
      label: labelOn
        ? {
            align: 5, // LV_ALIGN_BOTTOM_MID
            textAlign: 2, // LV_TEXT_ALIGN_CENTER
            w: totalW - (colW - cell),
            h: labelH,
            offsetX: 0,
            offsetY: -(fh + 6),
            radius: Math.min(t.launcher.cellRadius, Math.floor(labelH / 2)),
            padLeft: 0,
          }
        : null,
    };
  }
  if (L.grid) adjustGrid(t, L);
  L.cgrid = contentGridLayout(t, hh, fh, L.counter);
  return L;
}

// The content grid's numbers (web/tiles.js), or null while the content
// lists stay lists. The grid panel is a child of the screen placed at
// LOCATION_X/Y (common/ui/common.c create_grid_panel); its columns are
// COLUMN_WIDTH wide and its rows ROW_HEIGHT tall, with no padding between
// them, and each cell (CELL_WIDTH x CELL_HEIGHT) is centred in its track
// (CELL_COLUMN_ALIGN and CELL_ROW_ALIGN 1, LV_GRID_ALIGN_CENTER), so `gap`
// is the room between two cells. musth centres the grid in the room
// between the header and the footer, below the counter when the counter
// sits at the top (Explore shows it on folders too, by default; its height
// is worked out without the font, from the list size). The picture box `pic` is the size of
// the pictures musth writes: the cell inside its frame, less a margin, and
// with labels less the label's line and paddings. A label is one line of
// the panel font tall (about 1.25 times its size, worked out without the
// font), at CELL_TEXT_PADDING_BOTTOM above the bottom of the cell's inside.
function contentGridLayout(t, hh, fh, counter) {
  const g = t.contentGrid;
  if (!g || g.layout === 'list') return null;
  const { w: W, h: H } = SCREEN;
  const tiles = g.layout === 'tiles';
  const counterH = Math.round(t.font.list * 1.25) + 2 * (counter.pad + counter.border);
  const under = counter.top < hh + 40 ? Math.max(hh + 2, counter.top + counterH + 4) : hh + 2;
  // The name bar takes its height (plus 8) from the room: above the footer,
  // or under the header and counter.
  const barH = g.bar === 'off' ? 0 : g.barH ?? t.font.panel + 16;
  const top = g.bar === 'top' ? under + barH + 6 : under;
  const availH = H - fh - 2 - top - (g.bar === 'bottom' ? barH + 8 : 0);
  const cols = tiles ? g.cols : 1;
  const rows = tiles ? g.rows : g.lines;
  // A tile is never smaller than MIN_TILE across or down (the space between
  // tiles gives way first), so its picture box is never under MIN_PICTURE.
  const least = tiles ? MIN_TILE : 16;
  const gap = Math.min(tiles ? g.gap : g.lineGap, Math.max(0, Math.floor(availH / rows) - least));
  const side = tiles ? 12 : Math.max(12, t.list.margin);
  const vpad = tiles ? 6 : 0;
  const most = (room, n) => Math.floor(room / n) - gap;
  const cellW = Math.max(least, Math.min(g.cellW ?? most(W - 2 * side, cols), most(W, cols)));
  const cellH = Math.max(least, Math.min(g.cellH ?? most(availH - 2 * vpad, rows), most(availH, rows)));
  const colW = cellW + gap;
  const rowH = cellH + gap;
  const border = Math.min(g.border, Math.floor(Math.min(cellW, cellH) / 4));
  const textLine = Math.round(t.font.panel * 1.25);
  const textPad = g.textPad ?? (tiles ? 6 : Math.max(0, Math.floor((cellH - 2 * border - textLine) / 2)));
  // With labels under the pictures the box leaves room for two lines of
  // label (a long name wraps upwards), else for one; when even one line
  // leaves less than MIN_PICTURE, the labels are left out (and the page
  // says so).
  let labels = !tiles || g.labels === 'below';
  let labelLines = 0;
  let labelsDropped = false;
  const imagePadTop = 6;
  const room = cellH - 2 * border - imagePadTop - textPad;
  if (tiles && labels) {
    labelLines = room - 2 * textLine >= MIN_PICTURE ? 2 : room - textLine >= MIN_PICTURE ? 1 : 0;
    if (!labelLines) {
      labels = false;
      labelsDropped = true;
    }
  }
  // The margin round a picture gives way down to 0 before the box goes
  // under MIN_PICTURE.
  const inset = (n) => Math.max(0, Math.min(6, Math.floor((n - 2 * border - MIN_PICTURE) / 2)));
  const pic = tiles
    ? {
        w: cellW - 2 * border - 2 * inset(cellW),
        h: labels ? room - labelLines * textLine : cellH - 2 * border - 2 * inset(cellH),
      }
    : null;
  // The name bar (common/ui/common.c create_grid_panel; the same object as
  // the main menu's name label, ui_pnl_grid_current_item): a child of the
  // screen aligned by CURRENT_ITEM_LABEL_ALIGNMENT, here BOTTOM_MID (5) a
  // few pixels above the footer or TOP_MID (2) under the header and
  // counter, as wide as the grid unless set. Its text is the focused item's
  // shown name (muxplore.c, muxcollect.c and muxhistory.c set it on every
  // move, muxapp.c the app's name), in the panel font, centred in the bar's
  // inside (inside its frame and paddings) and 2 px up, cut with dots when
  // too long (LV_LABEL_LONG_DOT, set by create_grid_panel whatever
  // CURRENT_ITEM_LABEL_LABEL_LONG_MODE says; it never scrolls). It is drawn
  // over the cells, under the header, the footer and the counter (the order
  // the frontend creates them in, common.c init_ui_common_screen).
  const bar = g.bar === 'off' ? null : {
    align: g.bar === 'top' ? 2 : 5,
    textAlign: { left: 1, center: 2, right: 3 }[g.barAlign],
    w: Math.min(W, g.barW ?? (tiles ? cols * colW - gap : cellW)),
    h: barH,
    offsetX: 0,
    offsetY: g.bar === 'top' ? under + 2 : -(fh + 4),
    radius: g.barRadius ?? Math.min(g.radius, Math.floor(barH / 2)),
    border: Math.min(g.barBorder, Math.floor(barH / 4)),
    padLeft: 8, padRight: 8, padTop: 0, padBottom: 0,
  };
  return {
    layout: g.layout, tiles, cols, rows, gap, cellW, cellH, colW, rowH, bar,
    x: Math.floor((W - cols * colW) / 2),
    y: top + Math.floor((availH - rows * rowH) / 2),
    radius: Math.min(g.radius, Math.floor(Math.min(cellW, cellH) / 2)),
    border, labels, labelLines, labelsDropped, textLine, textPad, textPadSide: 6,
    imagePadTop: tiles && labels ? imagePadTop : 0, pic,
    carousel: isCarousel(cols, rows),
    // [grid] NAVIGATION_TYPE: 2 for tiles (left and right step, up and down
    // jump a row, after the axis swap), 0 for labels (up and down step).
    nav: tiles ? 2 : 0,
  };
}
// The smallest tile and picture box the layout makes.
export const MIN_TILE = 48;
export const MIN_PICTURE = 24;

// The quick editor's grid and name-label values, applied on top of the
// layout worked out above.
function adjustGrid(t, L) {
  const G = t.geo;
  const g = L.grid;
  const { w: W, h: H } = SCREEN;
  if (G.cellSize !== null || G.cellGap !== null) {
    const top = t.header.height + 8;
    const availH = H - t.footer.height - 8 - top - (g.label && g.label.align === 5 ? g.label.h + 10 : 0);
    g.cell = G.cellSize ?? g.cell;
    g.gap = G.cellGap ?? g.gap;
    g.colW = g.cell + g.gap;
    g.rowH = g.cell + g.gap;
    if (t.launcher.layout !== 'rail') g.x = Math.floor((W - g.cols * g.colW) / 2);
    g.y = top + Math.floor((availH - g.rows * g.rowH) / 2);
    g.iconPx = Math.min(t.launcher.iconSize, Math.floor(g.cell * 0.9));
    g.radius = Math.min(t.launcher.cellRadius, Math.floor(g.cell / 2));
    if (g.label && g.label.align === 5) g.label.w = g.cols * g.colW - g.gap;
    if (g.label && g.label.align === 7) {
      g.label.offsetX = g.x + g.colW + 20;
      g.label.w = W - g.label.offsetX - 24;
    }
  }
  g.x += G.gridOffsetX;
  g.y += G.gridOffsetY;
  if (G.cellIconTop !== null) g.imagePadTop = G.cellIconTop;
  g.textPadBottom = G.cellTextPadBottom;
  g.textPadSide = G.cellTextPadSide;
  g.border = G.cellBorder ?? (t.list.mark === 'none' ? 0 : t.list.markWidth);
  const lab = g.label;
  if (lab) {
    lab.w = G.labelWidth ?? lab.w;
    lab.h = G.labelHeight ?? lab.h;
    lab.offsetX += G.labelOffsetX;
    lab.offsetY += G.labelOffsetY;
    lab.radius = G.labelRadius ?? Math.min(t.launcher.cellRadius, Math.floor(lab.h / 2));
    lab.padLeft = G.labelPadLeft ?? lab.padLeft;
    lab.padRight = G.labelPadRight;
    lab.padTop = G.labelPadTop;
    lab.padBottom = G.labelPadBottom;
    lab.border = G.labelBorder;
    if (G.labelTextAlign) lab.textAlign = TEXT_ALIGN[G.labelTextAlign];
  }
}

// ---------------------------------------------------------------- scheme

const SIDE = { none: 0, bottom: 1, left: 4, frame: 15 };
const TEXT_ALIGN = { left: 1, center: 2, right: 3, hidden: 1 };
// [navigation] ALIGNMENT: 3-5 are flex space-around, -between and -evenly.
const NAV_ALIGN = { left: 0, center: 1, right: 2, around: 3, between: 4, evenly: 5, hidden: 0 };

// mini.c keeps everything after the '=' of a line (it trims only the key), so a
// string value written as "KEY = value" reads back with a leading space.
export const iniRead = (v) => ` ${v}`;

function section(name, pairs) {
  const lines = [`[${name}]`];
  for (const [k, v] of pairs) lines.push(`${k} = ${v}`);
  return lines.join('\n');
}


// A fill with a different bottom colour becomes a top-to-bottom gradient.
export function gradientDir(t, part) {
  return col(t, `${part}.fill`) !== col(t, `${part}.fillEnd`) ? 1 : 0;
}

function navPairs(t) {
  const hidden = t.footer.hints === 'hidden';
  const pairs = [
    ['ALIGNMENT', NAV_ALIGN[t.footer.hints]],
    ['SPACING', t.geo.hintSpacing],
  ];
  for (const b of ['LR', 'UD', 'A', 'B', 'C', 'X', 'Y', 'Z', 'MENU']) {
    pairs.push(
      [`NAV_${b}_GLYPH`, ini(col(t, `hint.${b.toLowerCase()}.glyph`))],
      [`NAV_${b}_GLYPH_ALPHA`, hidden ? 0 : 255],
      [`NAV_${b}_GLYPH_RECOLOUR_ALPHA`, t.icons.tint ? 255 : 0],
      [`NAV_${b}_TEXT`, ini(col(t, `hint.${b.toLowerCase()}.text`))],
      [`NAV_${b}_TEXT_ALPHA`, hidden ? 0 : 255],
    );
  }
  return pairs;
}

export function defaultIni(t, motion = motionOn(t)) {
  const L = layout(t);
  const wp = t.wallpaper;
  const gradient = wp.mode === 'gradient';
  const mark = t.list.mark;
  const markW = mark === 'none' ? 0 : t.list.markWidth;
  const clockHidden = t.header.clock === 'hidden';
  const batteryAlpha = t.header.battery ? 255 : 0;

  const s = [];
  s.push(section('background', [
    ['BACKGROUND', ini(col(t, 'screen.background'))],
    // A video plays underneath the screen, which must be see-through there.
    ['BACKGROUND_ALPHA', motion && t.wallpaper.motion.scope === 'all' ? 0 : 255],
    ['BACKGROUND_GRADIENT_COLOR', ini(gradient ? col(t, 'screen.gradient') : col(t, 'screen.background'))],
    ['BACKGROUND_GRADIENT_START', 0],
    ['BACKGROUND_GRADIENT_STOP', 255],
    ['BACKGROUND_GRADIENT_DIRECTION', gradient && !(motion && t.wallpaper.motion.scope === 'all') ? (wp.direction === 'horizontal' ? 2 : 1) : 0],
    ['BACKGROUND_GRADIENT_DITHER', gradient ? 1 : 0],
    ['BACKGROUND_GRADIENT_BLUR', 0],
  ]));
  s.push(section('animation', [
    ['ANIMATION_DELAY', 100], ['ANIMATION_REPEAT', 0], ['ANIMATION_FOREGROUND', 0],
    ['ANIMATION_POSITION', 4], ['ANIMATION_ALPHA', 255],
  ]));
  s.push(section('font', [
    ['FONT_LIST_SIZE', t.font.list],
    ['FONT_HEADER_SIZE', t.font.header],
    ['FONT_FOOTER_SIZE', t.font.footer],
    ['FONT_PANEL_SIZE', t.font.panel],
    ['FONT_HEADER_PAD_TOP', t.geo.headerTextPadTop], ['FONT_HEADER_PAD_BOTTOM', t.geo.headerTextPadBottom],
    ['FONT_HEADER_ICON_PAD_TOP', 0], ['FONT_HEADER_ICON_PAD_BOTTOM', 0],
    ['FONT_FOOTER_PAD_TOP', t.geo.footerTextPadTop], ['FONT_FOOTER_PAD_BOTTOM', t.geo.footerTextPadBottom],
    ['FONT_FOOTER_ICON_PAD_TOP', 0], ['FONT_FOOTER_ICON_PAD_BOTTOM', 0],
    ['FONT_MESSAGE_PAD_TOP', L.overlay.msgPadTop], ['FONT_MESSAGE_PAD_BOTTOM', L.overlay.msgPadBottom],
    ['FONT_MESSAGE_ICON_PAD_TOP', 0], ['FONT_MESSAGE_ICON_PAD_BOTTOM', 0],
    ['FONT_LIST_PAD_TOP', t.geo.listTextPadTop], ['FONT_LIST_PAD_BOTTOM', 0],
    ['FONT_LIST_PAD_LEFT', L.list.textX],
    ['FONT_LIST_PAD_RIGHT', L.list.textPadRight],
    ['FONT_LIST_ICON_PAD_TOP', 0], ['FONT_LIST_ICON_PAD_BOTTOM', 0],
  ]));
  s.push(section('status', [
    ['ALIGN', t.header.clock === 'right' ? 0 : 1],
    ['PADDING_LEFT', t.geo.statusPadLeft],
    ['PADDING_RIGHT', t.geo.statusPadRight],
  ]));
  s.push(section('battery', [
    ['BATTERY_NORMAL', ini(col(t, 'battery.normal'))],
    ['BATTERY_ACTIVE', ini(col(t, 'battery.charging'))],
    ['BATTERY_LOW', ini(col(t, 'battery.low'))],
    ['BATTERY_NORMAL_ALPHA', batteryAlpha],
    ['BATTERY_ACTIVE_ALPHA', batteryAlpha],
    ['BATTERY_LOW_ALPHA', batteryAlpha],
  ]));
  s.push(section('network', [
    ['NETWORK_NORMAL', ini(col(t, 'status.normal'))], ['NETWORK_ACTIVE', ini(col(t, 'status.active'))],
    ['NETWORK_NORMAL_ALPHA', batteryAlpha], ['NETWORK_ACTIVE_ALPHA', batteryAlpha],
  ]));
  s.push(section('bluetooth', [
    ['BLUETOOTH_NORMAL', ini(col(t, 'status.normal'))], ['BLUETOOTH_ACTIVE', ini(col(t, 'status.active'))],
    ['BLUETOOTH_NORMAL_ALPHA', batteryAlpha], ['BLUETOOTH_ACTIVE_ALPHA', batteryAlpha],
  ]));
  s.push(section('date', [
    ['DATETIME_TEXT', ini(col(t, 'clock.text'))],
    ['DATETIME_ALPHA', clockHidden ? 0 : 255],
    ['DATETIME_ALIGN', TEXT_ALIGN[t.header.clock]],
    ['PADDING_LEFT', t.geo.clockPadLeft],
    ['PADDING_RIGHT', t.geo.clockPadRight],
  ]));
  s.push(section('footer', [
    ['FOOTER_HEIGHT', t.footer.height],
    ['FOOTER_BACKGROUND', ini(col(t, 'footer.bar'))],
    ['FOOTER_BACKGROUND_ALPHA', t.footer.barAlpha],
    ['FOOTER_TEXT', ini(col(t, 'footer.text'))],
    ['FOOTER_TEXT_ALPHA', 255],
  ]));
  s.push(section('header', [
    ['HEADER_HEIGHT', t.header.height],
    ['HEADER_BACKGROUND', ini(col(t, 'header.bar'))],
    ['HEADER_BACKGROUND_ALPHA', t.header.barAlpha],
    ['HEADER_TEXT', ini(col(t, 'header.title'))],
    ['HEADER_TEXT_ALPHA', 255],
    ['HEADER_TEXT_ALIGN', TEXT_ALIGN[t.geo.titleAlign]],
    ['PADDING_LEFT', t.geo.titlePadLeft],
    ['PADDING_RIGHT', t.geo.titlePadRight],
  ]));
  s.push(section('help', [
    ['HELP_BACKGROUND', ini(col(t, 'help.fill'))], ['HELP_BACKGROUND_ALPHA', col(t, 'help.fillAlpha')],
    ['HELP_BORDER', ini(col(t, 'help.border'))], ['HELP_BORDER_ALPHA', col(t, 'help.borderAlpha')],
    ['HELP_CONTENT', ini(col(t, 'help.text'))], ['HELP_TITLE', ini(col(t, 'help.title'))],
    ['HELP_RADIUS', L.overlay.helpRadius],
  ]));
  s.push(section('dialogue', [
    ['DIALOGUE_BACKGROUND', ini(col(t, 'dlg.fill'))], ['DIALOGUE_BACKGROUND_ALPHA', col(t, 'dlg.fillAlpha')],
    ['DIALOGUE_BORDER', ini(col(t, 'dlg.border'))], ['DIALOGUE_BORDER_ALPHA', col(t, 'dlg.borderAlpha')],
    ['DIALOGUE_TITLE', ini(col(t, 'dlg.title'))], ['DIALOGUE_CONTENT', ini(col(t, 'dlg.text'))],
    ['DIALOGUE_OPTION', ini(col(t, 'dlg.option'))], ['DIALOGUE_DIM_ALPHA', col(t, 'dlg.dim')],
    ['DIALOGUE_SELECTION', ini(col(t, 'dlg.selection'))], ['DIALOGUE_SELECTION_ALPHA', col(t, 'dlg.selectionAlpha')],
    ['DIALOGUE_RADIUS_MAIN', L.overlay.dlgRadius], ['DIALOGUE_RADIUS_SELECTED', L.overlay.dlgSelRadius],
    ['DIALOGUE_SHADOW_COLOUR', '000000'], ['DIALOGUE_SHADOW_ALPHA', 0],
    ['DIALOGUE_SHADOW_X_OFFSET', 0], ['DIALOGUE_SHADOW_Y_OFFSET', 0],
    ['DIALOGUE_SHADOW_COLOUR_FOCUS', '000000'], ['DIALOGUE_SHADOW_ALPHA_FOCUS', 0],
    ['DIALOGUE_SHADOW_X_OFFSET_FOCUS', 0], ['DIALOGUE_SHADOW_Y_OFFSET_FOCUS', 0],
  ]));
  s.push(section('navigation', navPairs(t)));
  s.push(section('grid', [
    // Grids are only switched on for the main menu, in muxlaunch.ini.
    ['NAVIGATION_TYPE', 2],
    ['BACKGROUND', ini(col(t, 'screen.background'))], ['BACKGROUND_ALPHA', 0],
    ['COLUMN_COUNT', 0], ['ROW_COUNT', 0],
  ]));
  s.push(section('list', [
    ['LIST_DEFAULT_RADIUS', L.list.radius],
    ['LIST_DEFAULT_BACKGROUND', ini(col(t, 'item.fill'))],
    ['LIST_DEFAULT_BACKGROUND_ALPHA', t.list.panelAlpha],
    ['LIST_DEFAULT_GRADIENT_START', 255], ['LIST_DEFAULT_GRADIENT_STOP', 255], ['LIST_DEFAULT_GRADIENT_DIRECTION', 0],
    ['LIST_DEFAULT_BORDER_WIDTH', L.list.markItem],
    ['LIST_DEFAULT_BORDER_SIDE', SIDE[mark]],
    ['LIST_DEFAULT_INDICATOR', ini(col(t, 'item.mark'))],
    ['LIST_DEFAULT_INDICATOR_ALPHA', col(t, 'item.markAlpha')],
    ['LIST_DEFAULT_TEXT', ini(col(t, 'item.text'))],
    ['LIST_DEFAULT_TEXT_ALPHA', 255],
    ['LIST_DEFAULT_GLYPH_PAD_LEFT', t.list.padLeft],
    ['LIST_DEFAULT_GLYPH_PAD_RIGHT', L.list.glyphGap],
    ['LIST_DEFAULT_GLYPH_ALPHA', t.list.glyphs ? 255 : 0],
    ['LIST_DEFAULT_GLYPH_RECOLOUR', ini(col(t, 'listIcon.normal'))],
    ['LIST_DEFAULT_GLYPH_RECOLOUR_ALPHA', t.icons.tint ? 255 : 0],
    // Dotted labels get the console's name scrolling when focused; wrapped
    // ones never scroll (theme.c set_label_long_mode).
    ['LIST_DEFAULT_LABEL_LONG_MODE', t.list.longNames === 'wrap' ? 0 : 1],
    ['LIST_DEFAULT_SHADOW_COLOUR', '000000'], ['LIST_DEFAULT_SHADOW_ALPHA', 0],
    ['LIST_DEFAULT_SHADOW_X_OFFSET', 0], ['LIST_DEFAULT_SHADOW_Y_OFFSET', 0],
    ['LIST_DISABLED_TEXT', ini(col(t, 'item.disabled'))],
    ['LIST_DISABLED_TEXT_ALPHA', 255],
    ['LIST_FOCUS_BACKGROUND', ini(col(t, 'focusItem.fill'))],
    ['LIST_FOCUS_BACKGROUND_ALPHA', t.list.focusFill],
    ['LIST_FOCUS_GRADIENT_START', 255], ['LIST_FOCUS_GRADIENT_STOP', 255], ['LIST_FOCUS_GRADIENT_DIRECTION', 0],
    ['LIST_FOCUS_BORDER_WIDTH', L.list.markFocus],
    ['LIST_FOCUS_BORDER_SIDE', SIDE[mark]],
    ['LIST_FOCUS_INDICATOR', ini(col(t, 'focusItem.mark'))],
    ['LIST_FOCUS_INDICATOR_ALPHA', mark === 'none' ? 0 : 255],
    ['LIST_FOCUS_TEXT', ini(col(t, 'focusItem.text'))],
    ['LIST_FOCUS_TEXT_ALPHA', 255],
    ['LIST_FOCUS_GLYPH_ALPHA', t.list.glyphs ? 255 : 0],
    ['LIST_FOCUS_GLYPH_RECOLOUR', ini(col(t, 'listIcon.focus'))],
    ['LIST_FOCUS_GLYPH_RECOLOUR_ALPHA', t.icons.tint ? 255 : 0],
    ['LIST_FOCUS_SHADOW_COLOUR', '000000'], ['LIST_FOCUS_SHADOW_ALPHA', 0],
    ['LIST_FOCUS_SHADOW_X_OFFSET', 0], ['LIST_FOCUS_SHADOW_Y_OFFSET', 0],
  ]));
  s.push(section('image_list', [
    ['IMAGE_LIST_ALPHA', 255], ['IMAGE_LIST_RADIUS', L.boxart.radius],
    ['IMAGE_LIST_RECOLOUR', ini(col(t, 'boxart.tint'))], ['IMAGE_LIST_RECOLOUR_ALPHA', col(t, 'boxart.tintAlpha')],
    ['IMAGE_LIST_PAD_TOP', 0], ['IMAGE_LIST_PAD_BOTTOM', 0], ['IMAGE_LIST_PAD_LEFT', 0], ['IMAGE_LIST_PAD_RIGHT', 0],
    ['IMAGE_PREVIEW_ALPHA', 255], ['IMAGE_PREVIEW_RADIUS', Math.min(t.list.radius, 12)],
    ['IMAGE_PREVIEW_RECOLOUR', ini(col(t, 'boxart.tint'))], ['IMAGE_PREVIEW_RECOLOUR_ALPHA', 0],
  ]));
  s.push(section('charging', [
    ['CHARGER_BACKGROUND', ini(col(t, 'charge.fill'))], ['CHARGER_BACKGROUND_ALPHA', col(t, 'charge.fillAlpha')],
    ['CHARGER_TEXT', ini(col(t, 'charge.text'))], ['CHARGER_TEXT_ALPHA', 255], ['CHARGER_Y_POS', L.overlay.chargeY],
  ]));
  s.push(section('verbose', [
    ['VERBOSE_BOOT_BACKGROUND', ini(col(t, 'load.fill'))], ['VERBOSE_BOOT_BACKGROUND_ALPHA', col(t, 'load.fillAlpha')],
    ['VERBOSE_BOOT_TEXT', ini(col(t, 'load.text'))], ['VERBOSE_BOOT_TEXT_ALPHA', 255], ['VERBOSE_BOOT_Y_POS', L.overlay.loadY],
  ]));
  s.push(section('keyboard', [
    ['OSK_BACKGROUND', ini(col(t, 'osk.fill'))], ['OSK_BACKGROUND_ALPHA', col(t, 'osk.fillAlpha')],
    ['OSK_BORDER', ini(col(t, 'osk.border'))], ['OSK_BORDER_ALPHA', col(t, 'osk.borderAlpha')], ['OSK_RADIUS', L.overlay.oskRadius],
    ['OSK_TEXT', ini(col(t, 'osk.text'))], ['OSK_TEXT_ALPHA', 255],
    ['OSK_TEXT_FOCUS', ini(col(t, 'osk.textFocus'))], ['OSK_TEXT_FOCUS_ALPHA', 255],
    ['OSK_ITEM_BACKGROUND', ini(col(t, 'osk.key'))], ['OSK_ITEM_BACKGROUND_ALPHA', col(t, 'osk.keyAlpha')],
    ['OSK_ITEM_BACKGROUND_FOCUS', ini(col(t, 'osk.keyFocus'))], ['OSK_ITEM_BACKGROUND_FOCUS_ALPHA', col(t, 'osk.keyFocusAlpha')],
    ['OSK_ITEM_BORDER', ini(col(t, 'osk.keyBorder'))], ['OSK_ITEM_BORDER_ALPHA', col(t, 'osk.keyBorderAlpha')],
    ['OSK_ITEM_BORDER_FOCUS', ini(col(t, 'osk.keyBorderFocus'))], ['OSK_ITEM_BORDER_FOCUS_ALPHA', col(t, 'osk.keyBorderFocusAlpha')],
    ['OSK_ITEM_RADIUS', L.overlay.oskKeyRadius],
    ['OSK_ITEM_SHADOW_COLOUR', '000000'], ['OSK_ITEM_SHADOW_ALPHA', 0],
    ['OSK_ITEM_SHADOW_X_OFFSET', 0], ['OSK_ITEM_SHADOW_Y_OFFSET', 0],
    ['OSK_ITEM_SHADOW_COLOUR_FOCUS', '000000'], ['OSK_ITEM_SHADOW_ALPHA_FOCUS', 0],
    ['OSK_ITEM_SHADOW_X_OFFSET_FOCUS', 0], ['OSK_ITEM_SHADOW_Y_OFFSET_FOCUS', 0],
  ]));
  s.push(section('notification', [
    ['MSG_BACKGROUND', ini(col(t, 'msg.fill'))], ['MSG_BACKGROUND_ALPHA', col(t, 'msg.fillAlpha')],
    ['MSG_BORDER', ini(col(t, 'msg.border'))], ['MSG_BORDER_ALPHA', col(t, 'msg.borderAlpha')],
    ['MSG_RADIUS', L.overlay.msgRadius],
    ['MSG_TEXT', ini(col(t, 'msg.text'))], ['MSG_TEXT_ALPHA', 255],
    ['MSG_LEVEL_SUCCESS', ini(col(t, 'msg.success'))], ['MSG_LEVEL_WARNING', ini(col(t, 'msg.warning'))], ['MSG_LEVEL_ERROR', ini(col(t, 'msg.error'))],
  ]));
  s.push(section('bar', [
    ['BAR_WIDTH', L.overlay.barWidth], ['BAR_HEIGHT', L.overlay.barHeight], ['BAR_Y_POS', L.overlay.barY],
    ['BAR_BACKGROUND', ini(col(t, 'bar.fill'))], ['BAR_BACKGROUND_ALPHA', col(t, 'bar.fillAlpha')],
    ['BAR_BORDER', ini(col(t, 'bar.border'))], ['BAR_BORDER_ALPHA', col(t, 'bar.borderAlpha')],
    ['BAR_RADIUS', L.overlay.barRadius],
    ['BAR_PROGRESS_WIDTH', L.overlay.barProgressWidth], ['BAR_PROGRESS_HEIGHT', L.overlay.barProgressHeight],
    ['BAR_PROGRESS_BACKGROUND', ini(col(t, 'bar.track'))], ['BAR_PROGRESS_BACKGROUND_ALPHA', col(t, 'bar.trackAlpha')],
    ['BAR_PROGRESS_ACTIVE_BACKGROUND', ini(col(t, 'bar.value'))], ['BAR_PROGRESS_ACTIVE_BACKGROUND_ALPHA', col(t, 'bar.valueAlpha')],
    ['BAR_PROGRESS_RADIUS', L.overlay.barProgressRadius],
    ['BAR_ICON', ini(col(t, 'bar.icon'))], ['BAR_ICON_ALPHA', col(t, 'bar.iconAlpha')],
  ]));
  s.push(section('roll', [
    ['ROLL_TEXT', ini(col(t, 'roll.text'))], ['ROLL_TEXT_ALPHA', col(t, 'roll.textAlpha')],
    ['ROLL_BACKGROUND', ini(col(t, 'roll.fill'))], ['ROLL_BACKGROUND_ALPHA', col(t, 'roll.fillAlpha')], ['ROLL_RADIUS', L.roll.radius],
    ['ROLL_SELECT_TEXT', ini(col(t, 'roll.selectText'))], ['ROLL_SELECT_TEXT_ALPHA', col(t, 'roll.selectTextAlpha')],
    ['ROLL_SELECT_BACKGROUND', ini(col(t, 'roll.selectFill'))], ['ROLL_SELECT_BACKGROUND_ALPHA', col(t, 'roll.selectFillAlpha')],
    ['ROLL_SELECT_RADIUS', L.roll.selectRadius],
    ['ROLL_BORDER_COLOUR', ini(col(t, 'roll.border'))], ['ROLL_BORDER_ALPHA', col(t, 'roll.borderAlpha')], ['ROLL_BORDER_RADIUS', L.roll.borderRadius],
  ]));
  s.push(section('counter', [
    ['COUNTER_ALIGNMENT', { left: 0, center: 1, right: 2 }[L.counter.align]],
    ['COUNTER_PADDING_AROUND', L.counter.pad], ['COUNTER_PADDING_SIDE', L.counter.side],
    ['COUNTER_PADDING_TOP', L.counter.top],
    ['COUNTER_BORDER_COLOUR', ini(col(t, 'counter.border'))], ['COUNTER_BORDER_ALPHA', col(t, 'counter.borderAlpha')],
    ['COUNTER_BORDER_WIDTH', L.counter.border],
    ['COUNTER_RADIUS', L.counter.radius],
    ['COUNTER_BACKGROUND', ini(col(t, 'counter.fill'))], ['COUNTER_BACKGROUND_ALPHA', col(t, 'counter.fillAlpha')],
    ['COUNTER_TEXT', ini(col(t, 'counter.text'))], ['COUNTER_TEXT_ALPHA', 255],
    // Hide delay in units of 60 ms (muxshare.c: text_fade_time * 60); 0 keeps it.
    ['COUNTER_TEXT_FADE_TIME', Math.round((t.list.counterHide * 1000) / 60)],
    // The frontend's ini reader (vendor/mini parse_value) keeps everything
    // after '=' as the value, the space section() writes after it included,
    // so '/ ' reads as ' / ', as the stock theme's line does; ' / ' read as
    // '  / ' and put two spaces before the slash on the console.
    ['COUNTER_TEXT_SEPARATOR', COUNTER_SEPARATOR],
  ]));
  s.push(section('misc', [
    ['CONTENT_ITEM_COUNT', L.content.count],
    ['CONTENT_ITEM_HEIGHT', 0],
    ['CONTENT_HEIGHT', L.content.height],
    ['CONTENT_WIDTH', L.list.width],
    ['CONTENT_SIZE_TO_CONTENT', 0],
    ['CONTENT_ALIGNMENT', 0],
    ['CONTENT_PADDING_LEFT', L.list.x],
    ['CONTENT_PADDING_TOP', t.geo.listTop],
    ['ANIMATED_BACKGROUND', 0],
    ['RANDOM_BACKGROUND', 0],
    ['IMAGE_OVERLAY', 0],
    ['NAVIGATION_TYPE', 0],
    ['ANTIALIASING', 1],
  ]));
  s.push(section('terminal', [
    ['FOREGROUND', ini(col(t, 'terminal.text'))], ['BACKGROUND', ini(col(t, 'terminal.background'))], ['FONT_SIZE', t.geo.terminalSize],
  ]));
  const g = themeGlyphSizes(t, L);
  s.push(section('glyph', [['LIST', g.list], ['FOOTER', g.footer], ['HEADER', g.header], ['GRID', g.grid]]));
  s.push(section('sdl', [
    ['TEXTURE_BLEND_MODE', 1], ['DRAW_BLEND_MODE', 0],
    ['RENDER_OFFSET_X', '0.0'], ['RENDER_OFFSET_Y', '0.0'],
    ['SOLID_R', 0], ['SOLID_G', 0], ['SOLID_B', 0],
  ]));
  return s.join('\n\n') + '\n';
}

// The Pictures main menu (report T3-T5): the real list stays, with focus
// and navigation, but every part of it is invisible, so only the focused
// item's picture shows; the D-pad pattern and the main-menu switches.
// Heights and the item count are written again so nothing falls back to
// the compiled defaults (42, 42, 11).
const NAV_BUTTONS = ['LR', 'UD', 'A', 'B', 'C', 'X', 'Y', 'Z', 'MENU'];
export function picturesIni(t, motion = motionOn(t)) {
  const L = layout(t);
  const hints = t.menu.hints && t.footer.hints !== 'hidden' ? 255 : 0;
  const s = [];
  if (motion && t.wallpaper.motion.scope === 'main') s.push(section('background', [['BACKGROUND_ALPHA', 0], ['BACKGROUND_GRADIENT_DIRECTION', 0]]));
  s.push(section('grid', [['COLUMN_COUNT', 0], ['ROW_COUNT', 0]]));
  s.push(section('list', [
    ['LIST_DEFAULT_TEXT_ALPHA', 0], ['LIST_FOCUS_TEXT_ALPHA', 0], ['LIST_DISABLED_TEXT_ALPHA', 0],
    ['LIST_DEFAULT_GLYPH_ALPHA', 0], ['LIST_FOCUS_GLYPH_ALPHA', 0],
    ['LIST_DEFAULT_BACKGROUND_ALPHA', 0], ['LIST_FOCUS_BACKGROUND_ALPHA', 0],
    ['LIST_DEFAULT_INDICATOR_ALPHA', 0], ['LIST_FOCUS_INDICATOR_ALPHA', 0],
    ['LIST_DEFAULT_SHADOW_ALPHA', 0], ['LIST_FOCUS_SHADOW_ALPHA', 0],
  ]));
  s.push(section('misc', [
    ['NAVIGATION_TYPE', NAV[t.menu.nav].type],
    ['CONTENT_ITEM_COUNT', L.content.count],
    ...(motion ? [['STATIC_ALIGNMENT', 3]] : []),
  ]));
  s.push(section('header', [['HEADER_HEIGHT', t.header.height], ['HEADER_TEXT_ALPHA', t.menu.title ? 255 : 0]]));
  s.push(section('footer', [['FOOTER_HEIGHT', t.footer.height], ['FOOTER_TEXT_ALPHA', t.menu.footerText ? 255 : 0]]));
  s.push(section('navigation', NAV_BUTTONS.flatMap((b) => [[`NAV_${b}_GLYPH_ALPHA`, hints], [`NAV_${b}_TEXT_ALPHA`, hints]])));
  return s.join('\n\n') + '\n';
}

export function launchIni(t, motion = motionOn(t)) {
  if (t.launcher.layout === 'pictures') return picturesIni(t, motion);
  const bg = motion && t.wallpaper.motion.scope === 'main'
    ? section('background', [['BACKGROUND_ALPHA', 0], ['BACKGROUND_GRADIENT_DIRECTION', 0]]) + '\n\n'
    : '';
  const L = layout(t);
  const g = L.grid;
  if (!g) return bg + section('grid', [['COLUMN_COUNT', 0], ['ROW_COUNT', 0]]) + '\n';
  const mark = t.list.mark;
  const border = g.border;
  const below = g.labelsBelow;
  const pairs = [
    ['NAVIGATION_TYPE', 2],
    ['BACKGROUND', ini(col(t, 'screen.background'))], ['BACKGROUND_ALPHA', 0],
    ['ALIGNMENT', 0], ['ALIGNMENT_X_OFFSET', 0], ['ALIGNMENT_Y_OFFSET', 0],
    ['LOCATION_X', g.x], ['LOCATION_Y', g.y],
    ['COLUMN_COUNT', g.cols], ['COLUMN_WIDTH', g.colW], ['COLUMN_PADDING', 0],
    ['ROW_COUNT', g.rows], ['ROW_HEIGHT', g.rowH], ['ROW_PADDING', 0],
    ['CELL_COLUMN_ALIGN', 1], ['CELL_ROW_ALIGN', 1],
    ['CELL_WIDTH', g.cell], ['CELL_HEIGHT', g.cell],
    ['CELL_RADIUS', g.radius], ['CELL_BORDER_WIDTH', border],
    ['CELL_SHADOW', '000000'], ['CELL_SHADOW_WIDTH', 0], ['CELL_SHADOW_X_OFFSET', 0], ['CELL_SHADOW_Y_OFFSET', 0],
    ['CELL_IMAGE_PADDING_TOP', g.imagePadTop],
    ['CELL_TEXT_PADDING_BOTTOM', g.textPadBottom], ['CELL_TEXT_PADDING_SIDE', g.textPadSide], ['CELL_TEXT_LINE_SPACING', 0],
    ['CELL_DEFAULT_BACKGROUND', ini(col(t, 'cell.fill'))], ['CELL_DEFAULT_BACKGROUND_ALPHA', t.launcher.cellAlpha],
    ['CELL_DEFAULT_BACKGROUND_GRADIENT_COLOR', ini(col(t, 'cell.fillEnd'))],
    ['CELL_DEFAULT_BACKGROUND_GRADIENT_START', 0], ['CELL_DEFAULT_BACKGROUND_GRADIENT_STOP', 255],
    ['CELL_DEFAULT_BACKGROUND_GRADIENT_DIRECTION', gradientDir(t, 'cell')],
    ['CELL_DEFAULT_BORDER', ini(col(t, 'cell.mark'))], ['CELL_DEFAULT_BORDER_ALPHA', col(t, 'cell.markAlpha')],
    ['CELL_DEFAULT_IMAGE_ALPHA', 255],
    ['CELL_DEFAULT_IMAGE_RECOLOUR', ini(col(t, 'menuIcon.normal'))], ['CELL_DEFAULT_IMAGE_RECOLOUR_ALPHA', t.icons.tint ? 255 : 0],
    ['CELL_DEFAULT_TEXT', ini(col(t, 'cell.text'))], ['CELL_DEFAULT_TEXT_ALPHA', below ? 255 : 0],
    ['CELL_FOCUS_BACKGROUND', ini(col(t, 'cellFocus.fill'))], ['CELL_FOCUS_BACKGROUND_ALPHA', col(t, 'cellFocus.fillAlpha')],
    ['CELL_FOCUS_BACKGROUND_GRADIENT_COLOR', ini(col(t, 'cellFocus.fillEnd'))],
    ['CELL_FOCUS_BACKGROUND_GRADIENT_START', 0], ['CELL_FOCUS_BACKGROUND_GRADIENT_STOP', 255],
    ['CELL_FOCUS_BACKGROUND_GRADIENT_DIRECTION', gradientDir(t, 'cellFocus')],
    ['CELL_FOCUS_BORDER', ini(col(t, 'cellFocus.mark'))], ['CELL_FOCUS_BORDER_ALPHA', border ? 255 : 0],
    ['CELL_FOCUS_IMAGE_ALPHA', 255],
    ['CELL_FOCUS_IMAGE_RECOLOUR', ini(col(t, 'menuIcon.focus'))], ['CELL_FOCUS_IMAGE_RECOLOUR_ALPHA', t.icons.tint ? 255 : 0],
    ['CELL_FOCUS_TEXT', ini(col(t, 'cellFocus.text'))], ['CELL_FOCUS_TEXT_ALPHA', below ? 255 : 0],
  ];
  const lab = g.label;
  pairs.push(
    ['CURRENT_ITEM_LABEL_ALIGNMENT', lab ? lab.align : 5],
    ['CURRENT_ITEM_LABEL_WIDTH', lab ? lab.w : 0],
    ['CURRENT_ITEM_LABEL_HEIGHT', lab ? lab.h : 0],
    ['CURRENT_ITEM_LABEL_OFFSET_X', lab ? lab.offsetX : 0],
    ['CURRENT_ITEM_LABEL_OFFSET_Y', lab ? lab.offsetY : -(t.footer.height + 6)],
    ['CURRENT_ITEM_LABEL_RADIUS', lab ? lab.radius : 0],
    ['CURRENT_ITEM_LABEL_BORDER_WIDTH', lab ? lab.border : 0],
    ['CURRENT_ITEM_LABEL_BORDER', ini(col(t, 'label.border'))], ['CURRENT_ITEM_LABEL_BORDER_ALPHA', col(t, 'label.borderAlpha')],
    ['CURRENT_ITEM_LABEL_BACKGROUND', ini(col(t, 'label.fill'))],
    ['CURRENT_ITEM_LABEL_BACKGROUND_ALPHA', lab ? col(t, 'label.fillAlpha') : 0],
    ['CURRENT_ITEM_LABEL_BACKGROUND_GRADIENT_COLOR', ini(col(t, 'label.fillEnd'))],
    ['CURRENT_ITEM_LABEL_BACKGROUND_GRADIENT_START', 0], ['CURRENT_ITEM_LABEL_BACKGROUND_GRADIENT_STOP', 255],
    ['CURRENT_ITEM_LABEL_BACKGROUND_GRADIENT_DIRECTION', gradientDir(t, 'label')],
    ['CURRENT_ITEM_LABEL_SHADOW', '000000'], ['CURRENT_ITEM_LABEL_SHADOW_WIDTH', 0],
    ['CURRENT_ITEM_LABEL_SHADOW_X_OFFSET', 0], ['CURRENT_ITEM_LABEL_SHADOW_Y_OFFSET', 0],
    ['CURRENT_ITEM_LABEL_LABEL_LONG_MODE', 1],
    ['CURRENT_ITEM_LABEL_TEXT', ini(col(t, 'label.text'))], ['CURRENT_ITEM_LABEL_TEXT_ALPHA', lab ? 255 : 0],
    ['CURRENT_ITEM_LABEL_TEXT_ALIGNMENT', lab ? lab.textAlign : 2], ['CURRENT_ITEM_LABEL_TEXT_LINE_SPACING', 0],
    ['CURRENT_ITEM_LABEL_TEXT_PADDING_TOP', lab ? lab.padTop : 0], ['CURRENT_ITEM_LABEL_TEXT_PADDING_BOTTOM', lab ? lab.padBottom : 0],
    ['CURRENT_ITEM_LABEL_TEXT_PADDING_LEFT', lab ? lab.padLeft : 0], ['CURRENT_ITEM_LABEL_TEXT_PADDING_RIGHT', lab ? lab.padRight : 0],
  );
  return bg + section('grid', pairs) + '\n';
}

// The content grid for one module (web/tiles.js; the frontend's rules are
// there and at contentGridLayout): every [grid] key, so nothing falls back
// to the compiled defaults. The cells take the tile parts' colours; with
// tiles the normal picture shows at full opacity and the focused one
// replaces it (CELL_FOCUS_IMAGE_ALPHA 0, so the normal picture is not
// drawn under the focused one); with labels no picture shows. The name bar
// (CURRENT_ITEM_LABEL) is invisible unless the theme asks for it (see
// contentGridLayout's bar). [glyph] GRID 0 keeps PNG
// pictures at their own size.
// The name bar's keys, every one of them, so nothing falls back to the
// compiled defaults (a 5 px frame, shadows 10 px off).
function barPairs(t, b) {
  return [
    ['CURRENT_ITEM_LABEL_ALIGNMENT', b.align], ['CURRENT_ITEM_LABEL_WIDTH', b.w], ['CURRENT_ITEM_LABEL_HEIGHT', b.h],
    ['CURRENT_ITEM_LABEL_OFFSET_X', b.offsetX], ['CURRENT_ITEM_LABEL_OFFSET_Y', b.offsetY],
    ['CURRENT_ITEM_LABEL_RADIUS', b.radius], ['CURRENT_ITEM_LABEL_BORDER_WIDTH', b.border],
    ['CURRENT_ITEM_LABEL_BORDER', ini(col(t, 'tileBar.border'))], ['CURRENT_ITEM_LABEL_BORDER_ALPHA', b.border ? col(t, 'tileBar.borderAlpha') : 0],
    ['CURRENT_ITEM_LABEL_BACKGROUND', ini(col(t, 'tileBar.fill'))], ['CURRENT_ITEM_LABEL_BACKGROUND_ALPHA', col(t, 'tileBar.fillAlpha')],
    ['CURRENT_ITEM_LABEL_BACKGROUND_GRADIENT_COLOR', ini(col(t, 'tileBar.fillEnd'))],
    ['CURRENT_ITEM_LABEL_BACKGROUND_GRADIENT_START', 0], ['CURRENT_ITEM_LABEL_BACKGROUND_GRADIENT_STOP', 255],
    ['CURRENT_ITEM_LABEL_BACKGROUND_GRADIENT_DIRECTION', gradientDir(t, 'tileBar')],
    ['CURRENT_ITEM_LABEL_SHADOW', '000000'], ['CURRENT_ITEM_LABEL_SHADOW_WIDTH', 0],
    ['CURRENT_ITEM_LABEL_SHADOW_X_OFFSET', 0], ['CURRENT_ITEM_LABEL_SHADOW_Y_OFFSET', 0],
    ['CURRENT_ITEM_LABEL_LABEL_LONG_MODE', 1],
    ['CURRENT_ITEM_LABEL_TEXT', ini(col(t, 'tileBar.text'))], ['CURRENT_ITEM_LABEL_TEXT_ALPHA', 255],
    ['CURRENT_ITEM_LABEL_TEXT_ALIGNMENT', b.textAlign], ['CURRENT_ITEM_LABEL_TEXT_LINE_SPACING', 0],
    ['CURRENT_ITEM_LABEL_TEXT_PADDING_TOP', b.padTop], ['CURRENT_ITEM_LABEL_TEXT_PADDING_BOTTOM', b.padBottom],
    ['CURRENT_ITEM_LABEL_TEXT_PADDING_LEFT', b.padLeft], ['CURRENT_ITEM_LABEL_TEXT_PADDING_RIGHT', b.padRight],
  ];
}

export function gridIni(t) {
  const L = layout(t);
  const g = L.cgrid;
  if (!g) return '';
  const textAlpha = g.labels ? 255 : 0;
  const imageAlpha = g.tiles ? 255 : 0;
  const pairs = [
    ['NAVIGATION_TYPE', g.nav],
    ['BACKGROUND', ini(col(t, 'screen.background'))], ['BACKGROUND_ALPHA', 0],
    ['ALIGNMENT', 0], ['ALIGNMENT_X_OFFSET', 0], ['ALIGNMENT_Y_OFFSET', 0],
    ['LOCATION_X', g.x], ['LOCATION_Y', g.y],
    ['COLUMN_COUNT', g.cols], ['COLUMN_WIDTH', g.colW], ['COLUMN_PADDING', 0],
    ['ROW_COUNT', g.rows], ['ROW_HEIGHT', g.rowH], ['ROW_PADDING', 0],
    ['CELL_COLUMN_ALIGN', 1], ['CELL_ROW_ALIGN', 1],
    ['CELL_WIDTH', g.cellW], ['CELL_HEIGHT', g.cellH],
    ['CELL_RADIUS', g.radius], ['CELL_BORDER_WIDTH', g.border],
    ['CELL_SHADOW', '000000'], ['CELL_SHADOW_WIDTH', 0], ['CELL_SHADOW_X_OFFSET', 0], ['CELL_SHADOW_Y_OFFSET', 0],
    ['CELL_IMAGE_PADDING_TOP', g.imagePadTop],
    ['CELL_TEXT_PADDING_BOTTOM', g.textPad], ['CELL_TEXT_PADDING_SIDE', g.textPadSide], ['CELL_TEXT_LINE_SPACING', 0],
    ['CELL_DEFAULT_BACKGROUND', ini(col(t, 'tile.fill'))], ['CELL_DEFAULT_BACKGROUND_ALPHA', t.contentGrid.cellAlpha],
    ['CELL_DEFAULT_BACKGROUND_GRADIENT_COLOR', ini(col(t, 'tile.fillEnd'))],
    ['CELL_DEFAULT_BACKGROUND_GRADIENT_START', 0], ['CELL_DEFAULT_BACKGROUND_GRADIENT_STOP', 255],
    ['CELL_DEFAULT_BACKGROUND_GRADIENT_DIRECTION', gradientDir(t, 'tile')],
    ['CELL_DEFAULT_BORDER', ini(col(t, 'tile.mark'))], ['CELL_DEFAULT_BORDER_ALPHA', col(t, 'tile.markAlpha')],
    ['CELL_DEFAULT_IMAGE_ALPHA', imageAlpha],
    ['CELL_DEFAULT_IMAGE_RECOLOUR', ini(col(t, 'tile.ink'))], ['CELL_DEFAULT_IMAGE_RECOLOUR_ALPHA', 0],
    ['CELL_DEFAULT_TEXT', ini(col(t, 'tile.text'))], ['CELL_DEFAULT_TEXT_ALPHA', textAlpha],
    ['CELL_FOCUS_BACKGROUND', ini(col(t, 'tileFocus.fill'))], ['CELL_FOCUS_BACKGROUND_ALPHA', col(t, 'tileFocus.fillAlpha')],
    ['CELL_FOCUS_BACKGROUND_GRADIENT_COLOR', ini(col(t, 'tileFocus.fillEnd'))],
    ['CELL_FOCUS_BACKGROUND_GRADIENT_START', 0], ['CELL_FOCUS_BACKGROUND_GRADIENT_STOP', 255],
    ['CELL_FOCUS_BACKGROUND_GRADIENT_DIRECTION', gradientDir(t, 'tileFocus')],
    ['CELL_FOCUS_BORDER', ini(col(t, 'tileFocus.mark'))], ['CELL_FOCUS_BORDER_ALPHA', g.border ? 255 : 0],
    ['CELL_FOCUS_IMAGE_ALPHA', 0],
    ['CELL_FOCUS_IMAGE_RECOLOUR', ini(col(t, 'tileFocus.ink'))], ['CELL_FOCUS_IMAGE_RECOLOUR_ALPHA', 0],
    ['CELL_FOCUS_TEXT', ini(col(t, 'tileFocus.text'))], ['CELL_FOCUS_TEXT_ALPHA', textAlpha],
    ...(g.bar ? barPairs(t, g.bar) : [
      ['CURRENT_ITEM_LABEL_ALIGNMENT', 5], ['CURRENT_ITEM_LABEL_WIDTH', 0], ['CURRENT_ITEM_LABEL_HEIGHT', 0],
      ['CURRENT_ITEM_LABEL_OFFSET_X', 0], ['CURRENT_ITEM_LABEL_OFFSET_Y', 0],
      ['CURRENT_ITEM_LABEL_RADIUS', 0], ['CURRENT_ITEM_LABEL_BORDER_WIDTH', 0],
      ['CURRENT_ITEM_LABEL_BORDER', ini(col(t, 'tile.mark'))], ['CURRENT_ITEM_LABEL_BORDER_ALPHA', 0],
      ['CURRENT_ITEM_LABEL_BACKGROUND', ini(col(t, 'tile.fill'))], ['CURRENT_ITEM_LABEL_BACKGROUND_ALPHA', 0],
      ['CURRENT_ITEM_LABEL_BACKGROUND_GRADIENT_DIRECTION', 0],
      ['CURRENT_ITEM_LABEL_SHADOW', '000000'], ['CURRENT_ITEM_LABEL_SHADOW_WIDTH', 0],
      ['CURRENT_ITEM_LABEL_TEXT', ini(col(t, 'tile.text'))], ['CURRENT_ITEM_LABEL_TEXT_ALPHA', 0],
    ]),
  ];
  return section('grid', pairs) + '\n\n' + section('glyph', [['GRID', 0]]) + '\n';
}

export function exploreIni(t) {
  const L = layout(t);
  return (
    // Content lists only: rows shrink to their names and line up centre or
    // right (common/display/theme.c apply_size_to_content, common.c 738).
    section('misc', [['CONTENT_WIDTH', L.plore.width], ...(t.geo.listAlign === 'left' ? [] : [['CONTENT_SIZE_TO_CONTENT', 1], ['CONTENT_ALIGNMENT', t.geo.listAlign === 'center' ? 1 : 2]])]) + '\n\n' +
    section('image_list', [['IMAGE_LIST_PAD_LEFT', t.boxart.listWidth]]) + '\n'
  );
}

// Every text file of the scheme, keyed by its path inside the archive.
export function schemeFiles(input, motion) {
  const t = normalize(input);
  const base = `${RES}/scheme`;
  const files = {
    [`${base}/default.ini`]: defaultIni(t, motion ?? motionOn(t)),
    [`${base}/muxlaunch.ini`]: launchIni(t, motion ?? motionOn(t)),
  };
  // The content grid goes into the content lists' files (and Applications'
  // with labels, when asked for); a theme that keeps lists gets the files
  // it always got.
  const grid = gridIni(t);
  for (const m of ['muxplore', 'muxhistory', 'muxcollect']) files[`${base}/${m}.ini`] = exploreIni(t) + (grid ? '\n' + grid : '');
  if (grid && t.contentGrid.layout === 'labels' && t.contentGrid.apps) files[`${base}/muxapp.ini`] = grid;
  return files;
}

// Minimal INI parser, used by the tests and the page's "show files" view.
export function parseIni(text) {
  const out = {};
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const m = line.match(/^\[(.+)\]$/);
    if (m) {
      cur = out[m[1]] = out[m[1]] || {};
      continue;
    }
    const i = line.indexOf('=');
    if (i > 0 && cur) cur[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

// ---------------------------------------------------------------- archive

const enc = new TextEncoder();

// Size the frontend gives the list ("panel") font outside grid mode at 640x480.
export const PANEL_DEFAULT_SIZE = 20;

// Copy of a TTF/OTF whose glyphs render `1 / factor` times larger at the same
// pixel size: only head.unitsPerEm changes.
// The list text copy of the font: em square scaled by `factor` and, as the
// OFL asks of a modified font, renamed so it does not carry a reserved name.
export function scaleFont(bytes, factor, family = 'musth panel 1') {
  return renameFont(scaleEm(bytes, factor), family);
}

// The family name of the modified list font: plain, never a font's own name.
function panelFamily(font) {
  return font ? `musth panel ${FONTS.indexOf(font) + 1}` : 'musth panel own';
}

// The theme font and the charging screen's font: { own, font (bundled entry
// or null), name }.
export function themeFont(t, which = 'main') {
  const id = which === 'charge' ? t.font.charge : t.font.id;
  if (id === 'own') {
    const info = ownFontInfo(t.font.own);
    return { own: true, font: null, name: info instanceof Error ? 'Your font' : info.family };
  }
  const font = fontById(id);
  return { own: false, font, name: font.name };
}

// The JSON the console's theme script reads next to a boot, charge, reboot
// or shutdown picture (theme.sh THEME_PNG_IMAGE and SHOW_SPLASH): the
// background it paints behind the picture, top to bottom.
export function splashJson(t) {
  const hex6 = (c) => String(c).replace('#', '').slice(0, 6).toUpperCase();
  return JSON.stringify({ background_colour: hex6(col(t, 'boot.background')), background_gradient_colour: hex6(col(t, 'boot.gradient')) }, null, 2) + '\n';
}

// Values added to the model after musth.json's shape was first settled are
// left out of the saved file while they are still their defaults (opening
// the file puts the defaults back), so an untouched theme keeps the exact
// same musth.json.
function trimLater(saved) {
  // Colours of later parts that are still what their defaults work out to.
  const later = (id) => /^(wall|deco|boot|tile|tileFocus|tileBar)\./.test(id);
  const probe = normalize({ ...saved, links: Object.fromEntries(Object.entries(saved.links).filter(([id]) => !later(id))), overrides: Object.fromEntries(Object.entries(saved.overrides).filter(([id]) => !later(id))) });
  // A later slot may follow another later slot (the boot pictures' bottom
  // colour follows their top colour): a link is left out only if the file
  // still opens to the same links without it, checked until none changes.
  const dropped = new Set(Object.keys(saved.links).filter((id) => later(id) && probe.links[id] === saved.links[id]));
  for (let round = 0; round < 8 && dropped.size; round++) {
    const reopened = normalize({ ...saved, links: Object.fromEntries(Object.entries(saved.links).filter(([id]) => !dropped.has(id))) });
    const changed = [...dropped].filter((id) => reopened.links[id] !== saved.links[id]);
    if (!changed.length) break;
    for (const id of changed) dropped.delete(id);
  }
  for (const id of dropped) delete saved.links[id];
  for (const id of Object.keys(saved.overrides)) if (later(id) && probe.overrides[id] === saved.overrides[id]) delete saved.overrides[id];
  const w = saved.wallpaper;
  if (w) {
    if (w.decor === false) delete w.decor;
    if (JSON.stringify(w.layers) === JSON.stringify(defaultDecor())) delete w.layers;
    if (JSON.stringify(w.screens) === JSON.stringify(defaultScreens())) delete w.screens;
    else if (w.screens) for (const sl of Object.values(w.screens)) sl.image = '';
  }
  if (saved.boot) {
    if (JSON.stringify(saved.boot) === JSON.stringify(defaultBoot())) delete saved.boot;
    else for (const b of Object.values(saved.boot)) b.image = '';
  }
  if (saved.sounds && !Object.keys(saved.sounds).length) delete saved.sounds;
  // The content grid came later: a theme that keeps its lists saves without
  // it, whatever its grid controls were left at (they do nothing then).
  if (saved.contentGrid && (saved.contentGrid.layout === 'list' || JSON.stringify(saved.contentGrid) === JSON.stringify(defaultContentGrid()))) delete saved.contentGrid;
  if (saved.contentGrid) for (const [k, v] of Object.entries(defaultGridBar())) if (saved.contentGrid[k] === v) delete saved.contentGrid[k];
  // The icon set and its switches, and the header icon size, came later too.
  if (saved.icons) {
    const d = DEFAULT_THEME.icons;
    for (const k of ['set', 'buttons', 'focusFill']) if (saved.icons[k] === d[k]) delete saved.icons[k];
  }
  if (saved.geo && saved.geo.headerIconSize === 0) delete saved.geo.headerIconSize;
  if (saved.sound && JSON.stringify(saved.sound) === JSON.stringify(defaultSound())) delete saved.sound;
  if (saved.font) {
    if (saved.font.own === '') delete saved.font.own;
    if (saved.font.charge === '') delete saved.font.charge;
  }
  const def = defaultMenu();
  for (const tid of LATER_TEMPLATES) {
    if (saved.menu && saved.menu.layers && JSON.stringify(saved.menu.layers[tid]) === JSON.stringify(def.layers[tid])) delete saved.menu.layers[tid];
  }
}

// All files of the theme, as {path, data} with data a string or Uint8Array.
// `assets`:
//   font:        Uint8Array of the TTF            (required)
//   fontLicense: string, the font's OFL.txt      (required)
//   wallpaper:   Uint8Array PNG, 640x480          (only when wallpaper.mode is 'image')
//   preview:     Uint8Array PNG, 640x480          (optional, Theme Picker preview)
//   chargeFont, chargeFontLicense: the charging screen's font (when font.charge is set)
//   boot:        { <role>: PNG bytes } drawn or re-encoded by the page
export function themeEntries(input, assets = {}) {
  const t = normalize(input);
  const L = layout(t);
  const main = themeFont(t);
  const font = main.font;
  const charge = t.font.charge ? themeFont(t, 'charge') : null;
  const licence = (f) => (f.own ? `${f.name}, the theme author's own font (not part of musth; its licence is the author's business)` : `${f.name}, SIL Open Font License 1.1`);
  const entries = [];
  const add = (path, data) => entries.push({ path, data: typeof data === 'string' ? enc.encode(data) : data });

  add('version.txt', THEME_VERSION + '\n');
  add('name.txt', t.name + '\n');
  add(
    'credits.txt',
    `${t.name}${t.author ? ' by ' + t.author : ''}\n` +
      'Made with musth.\n' +
      `Font: ${licence(main)}${main.own ? '' : ' (font/OFL.txt)'}.\n` +
      (t.font.list !== PANEL_DEFAULT_SIZE
        ? `List font (font/panel/default.ttf): a modified copy of ${main.name} (em size changed for the list text size), renamed "${panelFamily(font)}", under the same licence.\n`
        : '') +
      (charge ? `Charging screen font (font/muxcharge.ttf): ${licence(charge)}${charge.own ? '' : charge.font === font ? ' (font/OFL.txt)' : ' (font/muxcharge-OFL.txt)'}.\n` : '') +
      (t.icons.set === 'bootstrap'
        ? `Icons: Bootstrap Icons ${BOOTSTRAP_VERSION} by The Bootstrap Authors, MIT licence (glyph/LICENSE-bootstrap-icons.txt); drawn for musth on its shapes: the A, B, X, Y, Z, Menu and D-pad button marks (on its circle), the Bluetooth rune and the battery's level bars (in its battery outline).\n`
        : 'Icons: drawn for musth.\n'),
  );

  // The moving background needs the encoded video; without it (command-line
  // export) the theme keeps its still background.
  const motion = motionOn(t) && Boolean(assets.motionVideo);
  for (const [path, text] of Object.entries(schemeFiles(t, motion))) add(path, text);

  if (assets.preview) add(`${RES}/preview.png`, assets.preview);
  // Wallpapers baked by the page (assets.walls: { all, <slot>: PNG bytes }):
  // every screen's when it has a decoration, and each own screen wallpaper.
  const walls = assets.walls || {};
  const decorAll = t.wallpaper.decor;
  if (decorAll && !walls.all) throw new Error('The wallpaper with its decoration is drawn by the page (export from the builder page).');
  const ownMain = t.wallpaper.screens.main.kind !== 'same';
  if (motion) {
    // As the stock theme does: an H.264 MP4 under image/wall/<screen>.mp4, or
    // image/background.mp4 for every screen. The first frame as PNG is what
    // shows when the console's Video Wallpaper setting is off; an own main
    // menu wallpaper takes that place instead.
    const all = t.wallpaper.motion.scope === 'all';
    add(all ? `${RES}/image/background.mp4` : `${RES}/image/wall/muxlaunch.mp4`, assets.motionVideo);
    if (assets.motionPoster && !(all ? decorAll : ownMain)) add(all ? `${RES}/image/wall/default.png` : `${RES}/image/wall/muxlaunch.png`, assets.motionPoster);
    if (t.wallpaper.motion.saver) add(`${RES}/image/screensaver.mp4`, assets.motionVideo);
  }
  if (decorAll) {
    add(`${RES}/image/wall/default.png`, walls.all);
  } else if (t.wallpaper.mode === 'image' && assets.wallpaper && !(motion && t.wallpaper.motion.scope === 'all')) {
    add(`${RES}/image/wall/default.png`, assets.wallpaper);
  }
  // Own wallpapers: image/wall/<module>.png for each module of the slot
  // (the frontend falls back to image/wall/default.png for the others).
  for (const slot of ownSlots(t)) {
    const own = t.wallpaper.screens[slot];
    // Always the page's PNG (a fill or gradient it drew, or your picture it
    // drew again): a stored picture is never passed on as it is.
    const bytes = walls[slot];
    if (!bytes) throw new Error(`The ${WALL_SLOTS[slot].label} wallpaper is drawn by the page (export from the builder page).`);
    for (const module of WALL_SLOTS[slot].modules) add(`${RES}/image/wall/${module}.png`, bytes);
  }

  // The Pictures main menu: eight 640x480 pictures, drawn by the page from
  // the scene or the user's own re-encoded by the page (assets.menuPictures:
  // { item: PNG bytes }). An own picture is never passed on as it was stored:
  // without the page's bytes there is nothing to write.
  if (t.launcher.layout === 'pictures') {
    for (const item of MENU_ITEMS) {
      const bytes = assets.menuPictures && assets.menuPictures[item];
      if (!bytes) throw new Error(`The menu picture for "${item}" is missing: menu pictures, drawn or your own, are made by the page (export from the builder page).`);
      add(menuPicturePath(RES, item, motion), bytes);
    }
  }

  // The content grid's pictures (web/tiles.js tileFiles), drawn by the page
  // at their tile size, a drawn tile or one's own picture drawn again
  // (assets.tiles: { file: PNG bytes }), never passed on as stored; and the
  // labels layout's transparent focused picture, a fixed SVG.
  for (const f of tileFiles(t)) {
    if (f.blank) {
      add(f.file, BLANK_SVG);
      continue;
    }
    const bytes = assets.tiles && assets.tiles[f.file];
    if (!bytes) throw new Error('The content grid\'s tiles are drawn by the page (export from the builder page).');
    add(f.file, bytes);
  }

  // Icons: built-in line icons as white SVG the frontend recolours, or, with
  // tinting off, drawn in their final colour. A user icon replaces the file
  // under the same name; .svg is looked up before .png, so only one is shipped.
  const stroke = t.icons.stroke;
  const custom = t.icons.custom;
  const builtInColour = (group, name, dir) => {
    if (t.icons.tint || group === 'header') return '#ffffff';
    if (group === 'footer') return col(t, `hint.${name === 'start' ? 'menu' : name}.glyph`);
    return dir.includes('/grid/') ? col(t, 'menuIcon.normal') : col(t, 'listIcon.normal');
  };
  const iconFile = (dir, group, name) => {
    const key = group === 'header' && name.startsWith('capacity_') ? 'header/battery' : `${group}/${name}`;
    const hidden = group === 'header' && !t.header.battery;
    if (custom[key] && !hidden) {
      add(`${dir}/${name}.${iconKind(custom[key])}`, dataBytes(custom[key]));
      return;
    }
    // Glyph alpha keys only stop the recolouring, so a hidden battery or
    // network icon has to be an empty picture.
    const icon = builtInIcon(t.icons, group, name);
    const colour = builtInColour(group, name, dir);
    // musth's own icons go through the same rebuild as one's own (and come
    // out of it as they went in).
    if (icon.filled) add(`${dir}/${name}.svg`, rebuildSvg(filledSvg(hidden ? { ...icon, parts: [] } : icon, colour)).svg);
    else add(`${dir}/${name}.svg`, rebuildSvg(iconSvg(hidden ? [] : icon.parts, stroke, colour)).svg);
  };
  for (const [group, icons] of Object.entries(ICONS)) {
    for (const name of Object.keys(icons)) iconFile(`glyph/${group}`, group, name);
  }
  if (L.grid) {
    for (const name of Object.keys(ICONS.muxlaunch)) iconFile(`${RES}/image/grid/muxlaunch`, 'muxlaunch', name);
  }
  if (t.icons.set === 'bootstrap') add('glyph/LICENSE-bootstrap-icons.txt', BOOTSTRAP_LICENSE);
  // Icons musth does not draw: the console uses its system icon unless the
  // user supplied one, which is shipped under the name the frontend looks up.
  for (const [key, url] of Object.entries(custom)) {
    const [group, name] = key.split('/');
    if (key === 'header/battery' || (ICONS[group] && ICONS[group][name])) continue;
    add(`glyph/${group}/${name}.${iconKind(url)}`, dataBytes(url));
  }

  if (!assets.font) throw new Error('font bytes missing');
  add('font/default.ttf', assets.font);
  if (!main.own) add('font/OFL.txt', assets.fontLicense || '');
  // The charging screen asks for font/muxcharge.* before font/default.*
  // (common/ui/font.c find_theme_font: the module name before "default").
  if (charge) {
    if (!assets.chargeFont) throw new Error('charging screen font bytes missing');
    add('font/muxcharge.ttf', assets.chargeFont);
    if (!charge.own && charge.font !== font) add('font/muxcharge-OFL.txt', assets.chargeFontLicense || '');
  }
  // 2606.0 draws list text with the "panel" font section, and outside grid
  // mode that section always gets the device default size (20 px at 640x480),
  // whatever FONT_LIST_SIZE says. A copy of the font with a smaller em square
  // renders larger at the same pixel size, which gives lists the chosen size.
  // The grid copy keeps the original so FONT_PANEL_SIZE still applies there.
  if (t.font.list !== PANEL_DEFAULT_SIZE) {
    add('font/panel/default.ttf', scaleFont(assets.font, PANEL_DEFAULT_SIZE / t.font.list, panelFamily(font)));
    add('font/panel/grid/default.ttf', assets.font);
  }

  // Boot logo, charge, reboot and shutdown pictures: always a 640x480 PNG
  // the page drew or re-encoded itself (theme.sh composites it onto the
  // colours in <role>.json; the boot logo and charge picture become BMPs on
  // the boot partition).
  for (const [role, r] of Object.entries(SPLASH_ROLES)) {
    if (t.boot[role].kind === 'console') continue;
    const bytes = assets.boot && assets.boot[role];
    if (!bytes) throw new Error(`The ${r.label.toLowerCase()} picture is made by the page (export from the builder page).`);
    add(`${RES}/image/${role}.png`, bytes);
    add(`${role}.json`, splashJson(t));
  }
  // Sounds (common/platform/audio.c loads sound/<name>.wav): your own,
  // checked and rebuilt when they were added, or the built-in set's,
  // synthesised now. None at all with sounds off; a silent one has no file.
  if (t.sound.on) {
    for (const n of SOUND_NAMES) {
      const st = soundState(t, n);
      if (st === 'own') add(`sound/${n}.wav`, dataBytes(t.sounds[n]));
      else if (st === 'builtin') add(`sound/${n}.wav`, soundWav(n, t.sound));
    }
  }

  const saved = clone(t);
  if (saved.wallpaper.image) saved.wallpaper.image = '';
  // The font, sounds and pictures are files of the archive.
  saved.font.own = '';
  saved.sounds = {};
  if (saved.wallpaper.motion.video) saved.wallpaper.motion.video = '';
  // The pictures themselves are in the archive; the settings file stays small.
  saved.menu.own = {};
  saved.menu.backdrop = '';
  if (saved.contentGrid) saved.contentGrid.own = {};
  trimLater(saved);
  add('musth.json', JSON.stringify(saved, null, 2) + '\n');
  return entries;
}
