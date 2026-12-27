// The builder page's state and building blocks: the theme with undo and
// redo, the page state kept between reloads, drawing the preview with the
// renderer, controls built from the control definitions (defs.js), files,
// console actions, the icon library and the media helpers. app.js places
// these on the page.

import { count } from './counting.js';
import { DEFAULT_THEME, FIRST_VARIANT, copy, mediaOf, normalize, schemeFiles, slug, SCREEN, iconKind, MAX_ICON_BYTES, motionOn, MOTION_FPS, MAX_VIDEO_BYTES, SLOTS, col, slotState, slotsUsing, addColor, renameColor, setColor, removeColor, linkSlot, ownSlot, MAX_COLORS, layout, themeGlyphSizes, isScreenPng, WALL_SLOTS, slotOfScreen, effectiveWall, wallWarnings, ownFontInfo, themeFont, keepChecked, iconRefusals } from './scheme.js';
import { drawScreen, drawIcon, fontMetrics, itemCount, OVERLAYS, SPLASH_OVERLAYS, Painter, applyConsole, previewGrid } from './render.js';
import { gridMove, gridCells, pictureFor, PREVIEW_FOLDERS, tileNameProblem, ownTileClash, ownTileFor, ownPictureKind, MAX_OWN_TILES, OWN_TILE_SIDE, isOwnTilePng, SYSTEMS, DEFAULT_TILE } from './tiles.js';
// musth's own pictures are composed as they always were (compose.js); the
// console shows them as PNGs, pixel for pixel.
import { drawScreen as composeScreenOn } from './compose.js';
import { composeMenuPicture, composeWallpaper, composeWall, composeSplash, composeTile, exportMedia, exportEntries, encodePicture } from './pictures.js';
import { MENU_ITEMS, ITEM_TEXT, TEXT_LIMITS, TEMPLATES, navMove, navWarning, DECOR, SPLASH, SPLASH_ROLES } from './scene.js';
import { SOUNDS } from './wav.js';
import { MAX_FONT_BYTES, fontInfo } from './ttf.js';
import { fontById } from './fonts.js';
import { makeZip } from './zip.js';
import { makeMp4, mp4VideoCodec } from './mp4.js';
import { paintMotion } from './motion.js';
import { ICONS, builtInIcon } from './icons.js';
import { GLYPHS } from './glyphs.js';
import { GROUPS, EDITORS, TEXT, SLOT_WHEN, specsFor, getPath, setPath, OVERLAY_SCREENS, overlayAllowed, overlayScreens, decorPath, splashPath, ICON, settingIcon, slotIcon } from './defs.js';
import { EDITOR_ICONS } from './icons/editor.js';
export { overlayAllowed, overlayScreens };
import { createHistory } from './history.js';
import { partReset } from './reset.js';
import { pickTransport, STATE_TEXT, glyphWarning, installingText, settledText } from './console.js';
import { rebuildSvg, svgDataUrl, SvgRefused } from './svg-rebuild.js';
import { consoleAssetStore, pngIconFit } from './console-assets.js';
import { confirmDiscard } from './discard.js';
import { readSaved } from './saved.js';
import { memoRetry, checkPictures, fontHash, draftFontDecision, rememberFontAnswer } from './media.js';
import * as M from './messages.js';

export { SCREEN, OVERLAYS, EDITORS, GROUPS, SLOTS, col, slotsUsing, motionOn, STATE_TEXT };

// The console transport (console.js): the local server's when the page came
// from python3 server.py, ADB over WebUSB in this browser otherwise.
export const transport = pickTransport();
const VIA = transport.kind === 'usb' ? 'USB' : 'the local server';

// [id, name, key]: keys 1-4 as before; Applications and Information have none.
export const SCREENS = [['main', 'Main menu', '1'], ['content', 'Content list', '2'], ['apps', 'Applications', ''], ['settings', 'Settings', '3'], ['info', 'Information', ''], ['passcode', 'Passcode', '4']];
export const OVERLAY_LIST = OVERLAYS.filter(([id]) => id !== 'none');


// ---------------------------------------------------------------- state

// Each history step holds the theme and what it started from (the variant
// or file loaded last), so undo across "Start from" brings both back.
const entry = (theme, base = theme, baseName = theme.name) => ({ theme, base, baseName });
// What a step adds: the media strings the step before did not hold, plus a
// little for the rest. Media are shared between steps (copy() keeps strings),
// so only new pictures and videos count; the history keeps at most ~150 MB.
function stepCost(prev, next) {
  const had = new Set([...mediaOf(prev.theme), ...mediaOf(prev.base)]);
  let bytes = 20_000;
  for (const m of [...mediaOf(next.theme), ...mediaOf(next.base)]) if (!had.has(m)) bytes += m.length;
  return bytes;
}
const hist = createHistory(entry(normalize(DEFAULT_THEME), normalize(DEFAULT_THEME), 'Default'), { now: () => performance.now(), cost: stepCost, maxCost: 150 * 1024 * 1024 });

export const state = {
  get theme() {
    return hist.present.theme;
  },
  // The variant or file loaded last: "reset" and "Start from" refer to it.
  get base() {
    return hist.present.base;
  },
  get baseName() {
    return hist.present.baseName;
  },
  screen: 'main',
  overlay: 'none',
  focus: { main: 0, content: 1, apps: 0, settings: 0, info: 0, passcode: 0 },
  // A content grid's window of rows, where the last move left it (tiles.js
  // gridCells), per screen; null opens it centred on the focus.
  gridStart: {},
  part: null, // { id, name?, group? }
  // contentGames: with a content grid, the Content list screen shows a
  // folder of games (a list on the console) instead of the folders.
  preview: { showTitle: false, playMotion: true, bluetooth: false, network: false, sound: true, contentGames: false },
  variants: [],
  // Page layout, kept between reloads.
  // guideOffer: the guide was offered after a Connect without a console
  // (and dismissed or taken); it is not offered again.
  ui: { zoom: 'fit', open: {}, group: 'Colours', guideOffer: false },
  storage: 'kept', // or 'too-big': the theme is not kept between reloads
  lastMove: performance.now(),
};

const listeners = new Set();
export function on(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function emit(what = 'theme') {
  // The checked-media cache keeps only what the undo history still holds.
  if (what === 'theme') keepChecked(new Set(hist.held().flatMap((e) => [...mediaOf(e.theme), ...mediaOf(e.base)])));
  for (const fn of listeners) fn(what);
  saveSoon();
}

// Every edit of the theme goes through here.
export function commit(next, key = '') {
  hist.commit(entry(normalize(next), state.base, state.baseName), key);
  emit('theme');
}
export const canUndo = () => hist.canUndo;
export const canRedo = () => hist.canRedo;
export function undo() {
  if (!hist.canUndo) return;
  hist.undo();
  emit('theme');
}
export function redo() {
  if (!hist.canRedo) return;
  hist.redo();
  emit('theme');
}

// Changes since the theme was last loaded, opened or saved.
export const isDirty = () => hist.dirty;

export function loadTheme(obj, name) {
  const t = normalize(obj);
  hist.commit(entry(t, t, name || t.name));
  hist.markClean();
  emit('theme');
  state.part = null;
  state.focus = { main: 0, content: 1, apps: 0, settings: 0, info: 0, passcode: 0 };
  emit('select');
}

export async function loadVariants() {
  // Plain files next to the page, so they load with or without the server.
  const get = async (path) => {
    let res;
    try {
      res = await fetch(path);
    } catch (e) {
      throw new Error(`${path} could not be fetched (${e.message})`);
    }
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return res.json();
  };
  const files = await get('variants/index.json');
  state.variants = await Promise.all(files.map(async (file) => ({ file, theme: normalize(await get(`variants/${file}`)) })));
  if (!restored && state.variants.length) hist.reset(entry(firstVariant()));
  emit('theme');
}

// What a page with no kept draft starts from (scheme.js FIRST_VARIANT; the
// first in the list if that file is not there). Starting from it is not a
// change: the history starts clean.
export function firstVariant() {
  return (state.variants.find((v) => v.file === FIRST_VARIANT) || state.variants[0]).theme;
}

export function select(part) {
  state.part = part;
  emit('select');
}

export function setScreen(s) {
  state.screen = s;
  state.gridStart = {};
  if (!overlayAllowed(state.overlay, s)) state.overlay = 'none';
  state.part = null;
  state.lastMove = performance.now();
  emit('screen');
}

export function setOverlay(o) {
  if (!overlayAllowed(o, state.screen)) state.screen = OVERLAY_SCREENS[o][0];
  state.overlay = o;
  state.part = null;
  emit('screen');
}

export function moveFocus(delta) {
  const s = state.screen;
  const n = itemCount(s, state.theme, state.preview.contentGames);
  state.focus[s] = (((state.focus[s] + delta) % n) + n) % n;
  state.gridStart[s] = null;
  state.lastMove = performance.now();
  emit('focus');
}

// ---------------------------------------------------------------- kept between reloads

// The page remembers the theme (with the variant it started from), the
// screen, the overlay, the zoom and which sections are open. Undo history
// starts afresh on reload.
// Kept per page path, so other pages on the same origin (a copy hosted on a
// shared host, for example) do not see or overwrite it by accident. The key
// before that is read once so work kept by an older page is not lost.
const KEY = `musth.page.v2:${location.pathname}`;
const OLD_KEY = 'musth.page.v1';
let restored = false;
let saveTimer = 0;
let quotaWarned = false;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    save();
  }, 400);
}
// Browsers keep about 5 MB per site; a theme with large pictures or a video
// does not fit. That is shown on the page (state.storage), never silent.
const STORE_LIMIT = 4 * 1024 * 1024;
function save() {
  const page = { screen: state.screen, overlay: state.overlay, focus: state.focus, preview: state.preview, ui: state.ui, baseName: state.baseName, dirty: hist.dirty };
  const media = [...new Set([...mediaOf(state.theme), ...mediaOf(state.base)])].reduce((n, m) => n + m.length, 0);
  let kept = false;
  if (media < STORE_LIMIT) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...page, theme: state.theme, base: state.base }));
      kept = true;
    } catch {
      /* over the browser's limit */
    }
  }
  if (!kept) {
    try {
      localStorage.setItem(KEY, JSON.stringify(page));
    } catch {
      /* storage unavailable */
    }
  }
  const was = state.storage;
  state.storage = kept ? 'kept' : 'too-big';
  if (was !== state.storage) {
    for (const fn of listeners) fn('storage');
    // A warning in the messages panel while it holds, with the way out.
    if (kept) M.drop('storage');
    else M.post('warning', 'Too large to keep after a reload: browsers keep about 5 MB per site, and this theme has larger pictures or a video. It stays here until you reload; save it as a file to keep it.', { about: 'Kept draft', key: 'storage', standing: true, action: { label: 'Save to a file', run: () => saveJson() } });
  }
  if (!kept && !quotaWarned) {
    quotaWarned = true;
    // Said once at the moment; the mark in the bar and the message in the
    // panel stand while it holds.
    toast('This theme is too large for the browser to keep between reloads; save it as a file.', true, 'Kept draft', { log: false });
  }
}
export function restore() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY) || localStorage.getItem(OLD_KEY);
  } catch {
    raw = null;
  }
  // Untrusted: other pages of the origin can write it (saved.js).
  const saved = readSaved(raw, { overlays: OVERLAYS.map(([o]) => o) });
  // A draft whose last load never finished drawing (the page froze and was
  // reloaded) is not opened again: the page starts from a built-in theme and
  // offers the draft as a file.
  let stuck = false;
  try {
    stuck = localStorage.getItem(LOADING_KEY) === '1';
  } catch {
    stuck = false;
  }
  if (saved.theme && stuck) {
    pendingDraft = { theme: saved.theme, why: 'The page stopped while drawing it the last time' };
    try {
      localStorage.removeItem(LOADING_KEY);
    } catch {
      /* storage unavailable */
    }
  } else if (saved.theme) {
    hist.reset(entry(saved.theme, saved.base, saved.baseName), saved.dirty);
    restored = true;
    draftCheck = true;
    try {
      localStorage.setItem(LOADING_KEY, '1');
    } catch {
      /* storage unavailable */
    }
  }
  if (saved.screen) state.screen = saved.screen;
  if (saved.overlay && overlayAllowed(saved.overlay, state.screen)) state.overlay = saved.overlay;
  Object.assign(state.focus, saved.focus || {});
  Object.assign(state.preview, saved.preview || {});
  if (saved.ui) {
    if (saved.ui.zoom !== undefined) state.ui.zoom = saved.ui.zoom;
    Object.assign(state.ui.open, saved.ui.open);
    if (saved.ui.group) state.ui.group = saved.ui.group;
    if (saved.ui.guideOffer) state.ui.guideOffer = true;
  }
}
const LOADING_KEY = `musth.loading.v1:${location.pathname}`;
function markDrawing(on) {
  try {
    if (on) localStorage.setItem(LOADING_KEY, '1');
    else if (!draftCheck) localStorage.removeItem(LOADING_KEY);
  } catch {
    /* storage unavailable */
  }
}
const DRAFT_SLOW_MS = 5000;
let draftCheck = false;
let pendingDraft = null;

// The page's first draw of a restored draft: when it failed or took too long
// the page starts from a built-in theme and offers the draft as a file.
export function firstDraw(ok, ms) {
  if (!draftCheck) return;
  draftCheck = false;
  try {
    localStorage.removeItem(LOADING_KEY);
  } catch {
    /* storage unavailable */
  }
  if (ok && ms < DRAFT_SLOW_MS) return;
  pendingDraft = { theme: state.theme, why: ok ? `It took ${Math.round(ms / 1000)} s to draw` : 'It could not be drawn' };
  restored = false;
  hist.reset(entry(state.variants.length ? firstVariant() : normalize(DEFAULT_THEME)));
  emit('theme');
  offerDraft();
}
export async function offerDraft() {
  if (!pendingDraft) return;
  const { theme, why } = pendingDraft;
  pendingDraft = null;
  const yes = await askDialog({
    title: 'Your kept draft was not opened',
    text: `${why}, so the page started from a built-in theme. Save the draft as a file to keep it; opening that file later checks it again.`,
    discard: 'Save the draft as a file',
    cancel: 'Discard it',
  });
  if (yes) download(`${(theme.name || 'draft').replace(/[^A-Za-z0-9 ._()+-]/g, '').trim() || 'draft'} (draft).json`, JSON.stringify(theme, null, 2) + '\n', 'application/json');
}

// now: kept at once rather than a moment later (a choice the page must not
// forget even if it is closed right after).
export function setUi(key, value, { now = false } = {}) {
  state.ui[key] = value;
  if (!now) return saveSoon();
  clearTimeout(saveTimer);
  saveTimer = null;
  save();
}

// ---------------------------------------------------------------- assets

const fontCache = new Map();
// The theme's font (or the charging screen's): a bundled one by id, or the
// user's own from its data URL.
// The preview falls back to a bundled font when the browser cannot load the
// user's own (the note says so); the export (`strict`) fails instead of
// shipping a different font.
export async function loadThemeFont(t, which = 'main', { strict = false } = {}) {
  const id = which === 'charge' ? t.font.charge || t.font.id : t.font.id;
  if (id !== 'own' || !t.font.own) return loadFont(id === 'own' ? '' : id);
  try {
    return await loadOwnFont(t.font.own);
  } catch (e) {
    if (strict) throw new Error('Your font cannot be loaded by the browser, so it is not exported.');
    return loadFont('');
  }
}

let ownFonts = 0;
function loadOwnFont(url) {
  return memoRetry(fontCache, url, async () => {
    const bytes = dataUrlBytes(url);
    const family = `musth-own-${++ownFonts}`;
    const face = new FontFace(family, bytes);
    await face.load();
    document.fonts.add(face);
    return { family, bytes, license: '', metrics: fontMetrics(bytes), own: true };
  });
}

export function loadFont(id) {
  const f = fontById(id);
  // A failed load is tried again next time, not remembered until reload.
  return memoRetry(fontCache, id, async () => {
    const bytes = new Uint8Array(await (await fetch(`fonts/${f.id}/${f.file}`)).arrayBuffer());
    const license = await (await fetch(`fonts/${f.id}/OFL.txt`)).text();
    const family = 'musth-' + f.id;
    const face = new FontFace(family, bytes);
    await face.load();
    document.fonts.add(face);
    return { family, bytes, license, metrics: fontMetrics(bytes) };
  });
}

const imageCache = new Map();
function image(url) {
  return memoRetry(imageCache, url, async () => {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  });
}
// A picture for drawing, or null when it cannot be decoded: one bad
// picture leaves its place empty instead of stopping the preview.
async function safeImage(url) {
  try {
    return await image(url);
  } catch {
    return null;
  }
}

export async function customIconMap(t = state.theme) {
  const out = new Map();
  for (const [key, url] of Object.entries(t.icons.custom)) {
    const img = await safeImage(url);
    if (img) out.set(key, { img, kind: iconKind(url), url });
  }
  return out;
}

// Boot, charge, reboot and shutdown pictures of the user's own, decoded.
async function bootImageMap(t) {
  const out = {};
  for (const [role, b] of Object.entries(t.boot)) {
    if (b.kind !== 'image' || !b.image) continue;
    const img = await safeImage(b.image);
    if (img) out[role] = img;
  }
  return out;
}

// The content grid's own pictures, decoded for drawing ({ name: image }).
async function tileImageMap(t) {
  const out = {};
  for (const [name, url] of Object.entries(t.contentGrid.own)) {
    const img = await safeImage(url);
    if (img) out[name] = img;
  }
  return out;
}

// The picture menu's own pictures, decoded for drawing.
async function menuImageMap(t) {
  if (t.launcher.layout !== 'pictures') return null;
  const own = {};
  for (const [k, url] of Object.entries(t.menu.own)) {
    const img = await safeImage(url);
    if (img) own[k] = img;
  }
  return { own, backdrop: t.menu.backdrop ? await safeImage(t.menu.backdrop) : null };
}

// Pictures from an opened file (or the kept draft) are decoded first; the
// ones the browser cannot decode are dropped, with a note.
async function withoutBadPictures(t) {
  const { theme, dropped } = await checkPictures(t, (url) => image(url));
  if (dropped.length) toast(`Left out ${dropped.length === 1 ? 'a picture' : `${dropped.length} pictures`} the browser cannot read: ${dropped.join(', ')}.`, true);
  return dropped.length ? normalize(theme) : t;
}
export async function checkRestoredPictures() {
  if (!restored) return;
  let t = await withoutBadPictures(state.theme);
  t = await confirmOwnFont(t, 'the kept draft', 'The kept draft lives in browser storage that other pages of this site could change, so a new tab asks about its font again.', { session: true });
  if (t !== state.theme) commit(t);
}

// A font of the user's own that came in a file (or the kept draft) is not
// taken silently: musth cannot re-encode fonts, so the font reaches the
// console as it is and the console runs it. The default is to leave it out.
// `session`: for the kept draft, the answer is remembered for this tab by a
// hash of the font bytes (media.js), so a reload does not ask again.
function tabStorage() {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}
async function confirmOwnFont(t, where, extra = '', { session = false } = {}) {
  if (!t.font.own) return t;
  const info = ownFontInfo(t.font.own);
  const name = info instanceof Error ? 'your font' : info.family;
  const store = tabStorage();
  const hash = store ? await fontHash(dataUrlBytes(t.font.own)) : '';
  const decided = session && store ? draftFontDecision(store, hash) : 'ask';
  const keep = decided !== 'ask' ? decided === 'keep' : await askDialog({
    title: `Keep the font “${name}” from ${where}?`,
    text: `A font is passed to the console as it is and the console runs it; musth cannot re-encode fonts. Keep it only if you trust where the file came from; otherwise the theme uses a built-in font.${extra ? ' ' + extra : ''}`,
    discard: 'Keep the font',
    cancel: 'Leave it out',
  });
  if (store) rememberFontAnswer(store, hash, keep);
  if (keep) return t;
  const next = copy(t);
  next.font.own = '';
  return normalize(next);
}

// One menu picture alone (no header or footer), at `scale`. `backdrop`
// false leaves the scene's backdrop out, as exported with a moving
// background; `fill` paints the screen colour under it for thumbnails.
export async function drawPicture(canvas, focus, { t = state.theme, scale = 1, backdrop = !motionOn(t), fill = false } = {}) {
  const [font, customIcons, menuImages] = await Promise.all([loadThemeFont(t), customIconMap(t), menuImageMap(t)]);
  composeMenuPicture(canvas, t, focus, { font, customIcons, menuImages }, { scale, backdrop, fill });
}

// A 640x480 canvas.
function screenCanvas() {
  const c = document.createElement('canvas');
  c.width = SCREEN.w;
  c.height = SCREEN.h;
  return c;
}

// The screen as the classic drawing makes it, when the console-exact
// engine could not draw it.
async function composeFallback(canvas, t, screen, overlay, env, scale) {
  const w = Math.round(SCREEN.w * scale);
  const h = Math.round(SCREEN.h * scale);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  try {
    composeScreenOn(ctx, t, screen, { ...env, chargeFamily: null, chargeMetrics: null, overlay });
  } finally {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}

const asPixels = (c) => {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  return { w: d.width, h: d.height, data: d.data };
};

// The pictures a frame shows, composed exactly as exported and kept per
// theme (every edit makes a new theme object), for the last few themes: the wallpaper PNG of the
// screen when the export writes one, the focused menu picture, and a boot
// picture. A flat or gradient background with no decoration writes no PNG
// (scheme keys): the console draws that itself, and so does render.js.
// Only the last few themes' pictures are kept (each picture is 1.2 MB).
const pictureCache = new Map();
async function framePictures(t, screen, overlay, focus, media) {
  let memo = pictureCache.get(t);
  if (!memo) {
    memo = new Map();
    pictureCache.set(t, memo);
    while (pictureCache.size > 4) pictureCache.delete(pictureCache.keys().next().value);
  }
  const once = async (key, make) => {
    if (!memo.has(key)) memo.set(key, make().then((c) => (c ? asPixels(c) : null)));
    return memo.get(key);
  };
  const out = { wall: {}, menu: null, splash: {} };
  const slots = [slotOfScreen(screen), overlay === 'charging' ? 'charge' : null].filter(Boolean);
  for (const slot of slots) {
    const w = effectiveWall(t, slot);
    const wall = (s) => async () => {
      const c = screenCanvas();
      composeWall(c, t, s, media);
      return c;
    };
    if (w.source === slot) out.wall[slot] = await once(`wall:${slot}`, wall(slot));
    else if (t.wallpaper.decor) out.wall.all = await once('wall:all', wall(null));
    else if (t.wallpaper.mode === 'image' && media.wp) out.wall.all = await once('wall:image', async () => media.wp);
  }
  if (screen === 'main' && t.launcher.layout === 'pictures' && !t.menu.own[MENU_ITEMS[focus]]) {
    out.menu = await once(`menu:${focus}`, async () => {
      const c = screenCanvas();
      await drawPicture(c, focus, { t, scale: 1, backdrop: !motionOn(t) });
      return c;
    });
  }
  // The content grid's pictures of the cells in view, each as exported.
  if (screen === 'content' && t.contentGrid.layout === 'tiles' && !media.contentGames) {
    out.tiles = {};
    const g = previewGrid(t, screen);
    const { cells } = gridCells(g.cols, g.rows, g.n, Math.min(focus, g.n - 1), media.gridStart ?? null);
    for (const c of cells) {
      // The picture the console's lookup finds for this cell (tiles.js pictureFor).
      const [folder, system] = PREVIEW_FOLDERS[c.index];
      const p = pictureFor(t, folder, system, c.focused);
      const entry = p && p.entry;
      if (!entry || entry.blank || (entry.own && !media.tileImages[entry.ownName])) continue;
      const file = entry.file;
      out.tiles[file] = await once(`tile:${file}`, async () => {
        const cv = document.createElement('canvas');
        composeTile(cv, t, entry, media);
        return cv;
      });
    }
  }
  let role = SPLASH_OVERLAYS[overlay];
  if (role === 'charge' && t.boot.charge.kind === 'console') role = 'bootlogo';
  if (role && t.boot[role].kind !== 'console') {
    out.splash[role] = await once(`splash:${role}`, async () => {
      const c = screenCanvas();
      composeSplash(c, t, role, media);
      return c;
    });
  }
  return out;
}


// The wallpaper at 640x480 with its darkening, as exported.
async function wallpaperCanvas(t) {
  if (t.wallpaper.mode !== 'image' || !t.wallpaper.image) return null;
  const img = await safeImage(t.wallpaper.image);
  if (!img) return null;
  const c = document.createElement('canvas');
  composeWallpaper(c, t, img);
  return c;
}

// Own wallpaper pictures per screen, decoded for drawing.
async function wallImageMap(t) {
  const out = {};
  for (const [k, sl] of Object.entries(t.wallpaper.screens)) {
    if (sl.kind !== 'image' || !sl.image) continue;
    const img = await safeImage(sl.image);
    if (img) out[k] = img;
  }
  return out;
}

// The user's video, kept playing (muted, looped) for the preview.
let motionVideoEl = null;
let motionVideoSrc = '';
export function motionVideo(t = state.theme) {
  const src = t.wallpaper.motion.kind === 'video' ? t.wallpaper.motion.video : '';
  if (src !== motionVideoSrc) {
    motionVideoSrc = src;
    if (motionVideoEl) URL.revokeObjectURL(motionVideoEl.src);
    motionVideoEl = null;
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
    if (state.preview.playMotion && motionVideoEl.paused) motionVideoEl.play().catch(() => {});
    if (!state.preview.playMotion && !motionVideoEl.paused) motionVideoEl.pause();
  }
  return motionVideoEl;
}

const motionStart = performance.now();
function motionPhase(t) {
  if (!state.preview.playMotion) return 0;
  return ((performance.now() - motionStart) / 1000 / t.wallpaper.motion.seconds) % 1;
}

// Draw one screen (with an overlay) into canvas at 640x480 times `scale`
// and return the hit regions in 640x480 coordinates. `live` adds what only
// the main preview shows: the moving background, scrolling names and the
// counter hiding.
export async function draw(canvas, { t = state.theme, screen = state.screen, overlay = state.overlay, focus, scale = 1, live = false, console: withConsole = true } = {}) {
  const [font, customIcons, wallpaper, menuImages, wallImages, bootImages, chargeFont] = await Promise.all([loadThemeFont(t), customIconMap(t), wallpaperCanvas(t), menuImageMap(t), wallImageMap(t), bootImageMap(t), t.font.charge ? loadThemeFont(t, 'charge') : null]);
  // The screen is drawn at 640x480 into a frame of its own, the console's
  // way (web/exact/), and then shown at `scale`.
  const frame = new Painter(SCREEN.w, SCREEN.h);
  const regions = [];
  const since = performance.now() - state.lastMove;
  const env = {
    regions,
    customIcons,
    menuImages,
    wallImages,
    bootImages,
    fontBytes: font.bytes,
    fontOwn: Boolean(font.own),
    family: font.family,
    metrics: font.metrics,
    chargeFontBytes: chargeFont ? chargeFont.bytes : null,
    wallpaper,
    showTitle: state.preview.showTitle,
    status: { bluetooth: state.preview.bluetooth, network: state.preview.network },
    overlay,
    focus: focus ?? state.focus[screen],
    motionPhase: live ? motionPhase(t) : 0,
    motionVideo: live ? motionVideo(t) : null,
    stillBackground: !live && t.wallpaper.motion.kind === 'video',
  };
  if (live) {
    env.now = since;
    env.counterVisible = t.list.counterHide === 0 || since < t.list.counterHide * 1000;
  }
  // A theme whose drawing stops the page (a frozen tab is reloaded) is not
  // opened again: the draft is saved first and marked while it is drawn
  // (its pictures composed included), so the next load starts from a
  // built-in theme and offers it as a file.
  if (live) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      save();
    }
    markDrawing(true);
  }
  // A connected console's settings and own files, for this frame only (the
  // exported pictures are composed without them, by compose.js).
  const shown = applyConsole(t, env, withConsole ? consoleView() : null);
  try {
    env.gridStart = state.gridStart[screen] ?? null;
    env.contentGames = state.preview.contentGames;
    const tileImages = t.contentGrid.layout === 'tiles' ? await tileImageMap(t) : {};
    env.pictures = await framePictures(t, screen, overlay, env.focus, { font, wp: wallpaper, wallImages, bootImages, tileImages, gridStart: env.gridStart, contentGames: env.contentGames });
    drawScreen(frame, shown, screen, env);
    frame.toCanvas(canvas, scale);
    regions.notes = [...frame.notes];
  } catch (e) {
    // Never a blank preview: the classic drawing, with a note.
    regions.length = 0;
    await composeFallback(canvas, shown, screen, overlay, env, scale);
    regions.notes = [`This screen could not be drawn the console’s way (${String((e && e.message) || e).slice(0, 80)}); the classic drawing is shown.`];
  } finally {
    if (live) markDrawing(false);
  }
  regions.animating = Boolean(env.animating);
  return regions;
}

export function partTitle(id) {
  return (EDITORS[id] && EDITORS[id][0]) || id;
}

// The parts drawn on a screen, in drawing order, without repeats.
export function partsOf(regions) {
  const seen = new Set();
  const out = [];
  for (const g of regions) {
    if (!EDITORS[g.id] || seen.has(g.id)) continue;
    seen.add(g.id);
    out.push({ id: g.id, region: g });
  }
  return out;
}

// Which screen and overlay show a part with the theme as it is now: the
// current screen first, then the others, then the overlays.
export async function homeOf(id) {
  const c = document.createElement('canvas');
  const has = async (screen, overlay) => (await draw(c, { screen, overlay, scale: 0.2 })).some((g) => g.id === id);
  if (await has(state.screen, state.overlay)) return { screen: state.screen, overlay: state.overlay };
  for (const [s] of SCREENS) if (await has(s, 'none')) return { screen: s, overlay: 'none' };
  for (const [o] of OVERLAY_LIST) if (overlayAllowed(o, state.screen) && (await has(state.screen, o))) return { screen: state.screen, overlay: o };
  for (const [o] of OVERLAY_LIST) {
    const s = overlayAllowed(o, 'main') ? 'main' : OVERLAY_SCREENS[o][0];
    if (await has(s, o)) return { screen: s, overlay: o };
  }
  return null;
}

export async function goToPart(id) {
  const h = await homeOf(id);
  if (!h) {
    toast(`${partTitle(id)} is not shown with this theme's layout.`);
    return;
  }
  state.screen = h.screen;
  state.overlay = h.overlay;
  state.part = { id };
  emit('screen');
  emit('select');
}

// ---------------------------------------------------------------- small pieces

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

let uid = 0;
const nextId = (p) => `${p}-${++uid}`;

// One of the editor's own Bootstrap icons (web/icons/editor.js) as an
// inline SVG in the text colour. Decoration only: hidden from assistive
// tools, the text beside it is the name.
const SVG_NS = 'http://www.w3.org/2000/svg';
export function glyph(name, cls = 'bi') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.dataset.icon = name;
  for (const part of (EDITOR_ICONS[name] || { parts: [] }).parts) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', part.d);
    if (part.rule) path.setAttribute('fill-rule', part.rule);
    svg.append(path);
  }
  return svg;
}

// A settings row's label with its icon in front (defs.js ICON).
function iconLabel(lab, name) {
  if (name) lab.prepend(glyph(name, 'ctl-icon'));
  return lab;
}
export { iconLabel };

// A note about the format: a small mark that shows the text on hover and
// keeps it open on click.
export function noteMark(text) {
  const wrap = el('span', 'note');
  const b = el('button', 'note-mark', 'i');
  b.type = 'button';
  b.title = text;
  b.setAttribute('aria-label', 'About the format: ' + text);
  const p = el('span', 'note-text', text);
  p.hidden = true;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    p.hidden = !p.hidden;
  });
  wrap.append(b, p);
  return wrap;
}

// A short line at the bottom for the result of an action; it is kept in
// the messages panel too (messages.js), so nothing is only in a toast.
let toastTimer = 0;
export function toast(text, error = false, about = 'Page', { log = true } = {}) {
  if (log) M.post(error ? 'error' : 'info', text, { about });
  let t = document.querySelector('.toast');
  if (!t) {
    t = el('div', 'toast');
    t.setAttribute('role', 'status');
    t.setAttribute('aria-live', 'polite');
    document.body.append(t);
  }
  t.textContent = text;
  t.classList.toggle('error', error);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), error ? 7000 : 3500);
}
export function fail(e, about = 'Page') {
  toast(String(e && e.message ? e.message : e), true, about);
}

let openPop = null;
let popAnchor = null;
export function closePop(refocus = false) {
  if (openPop) openPop.remove();
  openPop = null;
  if (popAnchor) {
    popAnchor.setAttribute('aria-expanded', 'false');
    if (refocus) popAnchor.focus();
    popAnchor = null;
  }
}
document.addEventListener('pointerdown', (e) => {
  if (openPop && !openPop.contains(e.target) && !e.target.closest('[data-pop-anchor]')) closePop();
});

// A small menu anchored to an element.
export function popAt(anchor, content) {
  closePop();
  const p = el('div', 'pop');
  p.append(content);
  document.body.append(p);
  openPop = p;
  placedAt = anchor;
  placePop();
  return p;
}

// Places the open menu or panel under its button (above it when there is
// no room below), again whenever its button may have moved (the bar's
// refit, app.js); one whose button is no longer shown closes.
let placedAt = null;
export function placePop() {
  if (!openPop || !placedAt) return;
  if (!placedAt.isConnected || !placedAt.offsetParent) {
    closePop();
    return;
  }
  const r = placedAt.getBoundingClientRect();
  const w = openPop.offsetWidth;
  const h = openPop.offsetHeight;
  const left = Math.min(window.innerWidth - w - 8, Math.max(8, r.left));
  const top = r.bottom + 4 + h > window.innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4;
  openPop.style.left = `${left}px`;
  openPop.style.top = `${top}px`;
}

// A menu opened by a named button (a second click closes it): its items
// are menuitems, the arrows, Home and End move between them, Esc closes
// it and gives the focus back to the button.
export function menuAt(anchor, menu) {
  if (popAnchor === anchor && openPop) {
    closePop();
    return null;
  }
  const p = popAt(anchor, menu);
  popAnchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  const items = () => [...menu.querySelectorAll('[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]')];
  p.addEventListener('keydown', (e) => {
    const all = items();
    const i = all.indexOf(document.activeElement);
    let to = null;
    if (e.key === 'ArrowDown') to = all[(i + 1) % all.length];
    else if (e.key === 'ArrowUp') to = all[(i - 1 + all.length) % all.length];
    else if (e.key === 'Home') to = all[0];
    else if (e.key === 'End') to = all[all.length - 1];
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePop(true);
      return;
    } else if (e.key === 'Tab') {
      closePop();
      return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
    if (to) to.focus();
  });
  menu.tabIndex = -1;
  (items()[0] || menu).focus();
  return p;
}

// A control the bar hides at some widths names the one that stands in for
// it then (Save and the File menu, for instance). When the bar takes such a
// step, a menu whose button is gone closes, and the focus on a control that
// is gone moves to its stand-in instead of to the page.
const standIns = new Map();
export function standIn(control, other) {
  standIns.set(control, other);
}
const shown = (e) => Boolean(e && e.isConnected && e.offsetParent);
// The browser may let go of a control's focus as soon as it is hidden,
// before the resize is told: the last control that had it is kept.
let lastFocus = null;
document.addEventListener('focusin', (e) => (lastFocus = e.target));
// Focus that leaves a control still on screen was moved by the person.
document.addEventListener('focusout', (e) => {
  if (e.target === lastFocus && shown(e.target)) lastFocus = null;
});
// Called when the bar has changed which controls it shows (app.js fitBar).
export function followHidden() {
  if (popAnchor && !shown(popAnchor)) {
    const to = standIns.get(popAnchor);
    closePop();
    if (shown(to)) to.focus();
    return;
  }
  const a = document.activeElement && document.activeElement !== document.body ? document.activeElement : lastFocus;
  if (a && !shown(a) && shown(standIns.get(a))) standIns.get(a).focus();
}

// A small panel opened by a named button that is not a menu (a dialog that
// does not block the page: help, a note): a second click or Esc closes it
// and gives the focus back to the button.
export function popoverAt(anchor, content) {
  if (popAnchor === anchor && openPop) {
    closePop();
    return null;
  }
  const p = popAt(anchor, content);
  popAnchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  p.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePop(true);
    }
  });
  content.tabIndex = -1;
  content.focus();
  return p;
}

// Pick files with a hidden input.
export function pickFiles(accept, multiple = false) {
  return new Promise((resolve) => {
    document.querySelector('input.file-pick')?.remove();
    const f = el('input', 'file-pick');
    f.type = 'file';
    f.accept = accept;
    f.multiple = multiple;
    f.setAttribute('aria-label', 'Choose a file');
    f.addEventListener('change', () => {
      resolve([...f.files]);
      f.remove();
    });
    document.body.append(f);
    f.click();
  });
}

// ---------------------------------------------------------------- controls

function read(path) {
  return path.startsWith('preview.') ? state.preview[path.slice(8)] : getPath(state.theme, path);
}

function write(path, v) {
  if (path.startsWith('preview.')) {
    state.preview[path.slice(8)] = v;
    emit('preview');
    return;
  }
  const next = copy(state.theme);
  setPath(next, path, v);
  // A template brings the D-pad pattern that fits its drawing.
  if (path === 'menu.template' && TEMPLATES[v]) next.menu.nav = TEMPLATES[v].nav;
  commit(next, path);
}

const syncers = new Set();
// Bring every control on the page up to date with the theme.
export function syncControls() {
  const now = performance.now();
  for (const s of [...syncers]) {
    // Rows that left the page are dropped; rows not shown yet get a moment.
    if (!s.row.isConnected) {
      if (s.seen || now - s.born > 5000) syncers.delete(s);
      continue;
    }
    s.seen = true;
    s.row.hidden = s.when ? !s.when(state.theme) : false;
    s.sync();
  }
}
on(() => syncControls());

export function track(row, sync, when) {
  syncers.add({ row, sync, when, born: performance.now(), seen: false });
  sync();
  row.hidden = when ? !when(state.theme) : false;
  return row;
}

// Rows of kinds another module draws (soundlib.js): kind -> (spec) => row.
export const ROW_KINDS = {};

// One control row from a definition spec [path, kind, label, options, when, note].
export function specRow(spec) {
  const [path, kind, text, opts, when, note] = spec;
  if (ROW_KINDS[kind]) return ROW_KINDS[kind](spec);
  if (kind === 'slot') return slotRow(path, text, when);
  if (kind === 'palette') return paletteEditor();
  if (kind === 'bootSlots') {
    const wrap = el('div', 'ctl-block');
    const lab = iconLabel(el('div', 'ctl-sub', text), settingIcon(path));
    if (note) lab.append(noteMark(note));
    wrap.append(lab);
    for (const r of Object.keys(SPLASH_ROLES)) wrap.append(bootSlotRow(r, true));
    return wrap;
  }
  if (kind === 'fontOwn') return fontOwnRow(text, note);
  if (kind === 'tileOwn') return tileOwnRows(text, note, when);
  if (kind === 'gridWarn') return gridWarnRow(when);
  if (kind === 'wallSlots') {
    const wrap = el('div', 'ctl-block');
    const lab = iconLabel(el('div', 'ctl-sub', text), settingIcon(path));
    if (note) lab.append(noteMark(note));
    wrap.append(lab, wallSlotsList());
    return wrap;
  }
  const row = el('div', 'ctl');
  const id = nextId('c');
  const lab = iconLabel(el(kind === 'seg' ? 'span' : 'label', 'ctl-label', text), settingIcon(path));
  if (kind !== 'seg') lab.htmlFor = id;
  const box = el('div', 'ctl-input');
  row.append(lab, box);
  if (note) lab.append(noteMark(note));
  let sync = () => {};
  if (kind === 'range' || kind === 'auto') {
    const [min, max, stepV, autoOf] = opts;
    const r = el('input');
    Object.assign(r, { type: 'range', id, min, max, step: stepV });
    const out = el('output');
    r.addEventListener('input', () => write(path, Number(r.value)));
    box.append(r, out);
    let auto = null;
    if (kind === 'auto') {
      auto = el('button', 'mini', 'Auto');
      auto.type = 'button';
      auto.title = 'Let the builder work this out';
      auto.addEventListener('click', () => write(path, null));
      box.append(auto);
    }
    sync = () => {
      const v = read(path);
      const shown = v === null && autoOf ? autoOf(state.theme, layout(state.theme)) : v;
      r.value = shown;
      out.textContent = shown;
      if (auto) {
        auto.disabled = v === null;
        row.classList.toggle('changed', v !== null);
      }
    };
  } else if (kind === 'seg') {
    const seg = el('div', 'seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', text);
    for (const [value, name] of opts) {
      const b = el('button', '', name);
      b.type = 'button';
      b.dataset.value = value;
      b.addEventListener('click', () => write(path, /^\d+$/.test(value) ? Number(value) : value === '' ? null : value));
      seg.append(b);
    }
    box.append(seg);
    sync = () => {
      for (const b of seg.children) b.setAttribute('aria-pressed', String(String(read(path) ?? '') === b.dataset.value));
    };
  } else if (kind === 'select') {
    const s = el('select');
    s.id = id;
    for (const [value, name] of opts) s.append(new Option(name, value));
    s.addEventListener('change', () => write(path, s.value));
    box.append(s);
    sync = () => {
      s.value = read(path);
    };
  } else if (kind === 'check') {
    const c = el('input');
    Object.assign(c, { type: 'checkbox', id });
    c.addEventListener('change', () => write(path, c.checked));
    box.append(c);
    sync = () => {
      c.checked = Boolean(read(path));
    };
  } else if (kind === 'file') {
    const b = el('button', 'mini', 'Choose picture…');
    b.type = 'button';
    b.id = id;
    const clear = el('button', 'mini', 'Clear');
    clear.type = 'button';
    b.addEventListener('click', async () => {
      const [file] = await pickFiles('image/png,image/jpeg,image/webp');
      if (!file) return;
      try {
        write(path, await coverImage(file));
        toast('Wallpaper picture set (cropped to 640×480).');
      } catch (e) {
        fail(e);
      }
    });
    clear.addEventListener('click', () => write(path, ''));
    box.append(b, clear);
    sync = () => {
      clear.disabled = !read(path);
    };
  } else if (kind === 'video') {
    const b = el('button', 'mini', 'Choose video or pictures…');
    b.type = 'button';
    b.id = id;
    const clear = el('button', 'mini', 'Clear');
    clear.type = 'button';
    b.addEventListener('click', async () => {
      const files = await pickFiles('video/mp4,.mp4,image/png,image/jpeg,image/webp', true);
      if (!files.length) return;
      try {
        write(path, await readMotionFiles(files));
      } catch (e) {
        fail(e);
      }
    });
    clear.addEventListener('click', () => write(path, ''));
    box.append(b, clear);
    sync = () => {
      clear.disabled = !read(path);
    };
  } else if (kind === 'text') {
    const input = el('input');
    Object.assign(input, { type: 'text', id, maxLength: (opts && opts[0]) || 40, spellcheck: false });
    input.addEventListener('change', () => write(path, input.value));
    box.append(input);
    sync = () => {
      if (document.activeElement !== input) input.value = read(path) ?? '';
    };
  } else if (kind === 'resetIcons') {
    const info = el('span', 'dim');
    const b = el('button', 'mini', 'Use all built-in');
    b.type = 'button';
    b.addEventListener('click', () => write(path, {}));
    box.append(info, b);
    sync = () => {
      const n = Object.keys(read(path) || {}).length;
      info.textContent = n ? `${n} replaced` : 'none replaced';
      b.disabled = !n;
    };
  }
  return track(row, sync, when);
}

// A colour slot: [swatch + name] opens the named colours with swatches; the
// round swatch beside it sets a colour of the part's own.
export function slotRow(id, text, when) {
  const slot = SLOTS[id];
  const row = el('div', 'ctl slot');
  const lab = iconLabel(el('span', 'ctl-label', text || slot.label), slotIcon(id));
  if (slot.shared) {
    const tag = el('span', 'shared', 'shared');
    tag.title = `Shared: ${slot.shared}`;
    lab.append(tag);
  }
  const box = el('div', 'ctl-input');
  row.append(lab, box);
  if (slot.alpha) {
    const r = el('input');
    Object.assign(r, { type: 'range', min: 0, max: 255, step: 5 });
    r.setAttribute('aria-label', lab.textContent);
    const out = el('output');
    r.addEventListener('input', () => {
      const next = copy(state.theme);
      next.overrides[id] = Number(r.value);
      commit(next, 'slot:' + id);
    });
    box.append(r, out);
    return track(row, () => {
      r.value = col(state.theme, id);
      out.textContent = col(state.theme, id);
    }, when ?? SLOT_WHEN[id]);
  }
  const pick = el('button', 'swatch-btn');
  pick.type = 'button';
  pick.dataset.popAnchor = '1';
  pick.setAttribute('aria-label', `${lab.textContent}: choose colour`);
  const chip = el('span', 'chip');
  const name = el('span', 'swatch-name');
  pick.append(chip, name);
  const own = el('input');
  own.type = 'color';
  own.className = 'own';
  own.title = 'Own colour';
  own.setAttribute('aria-label', `${lab.textContent}: own colour`);
  own.addEventListener('input', () => commit(ownSlot(state.theme, id, own.value), 'own:' + id));
  pick.addEventListener('click', () => {
    const menu = el('div', 'swatches');
    for (const c of state.theme.colors) {
      const b = el('button', 'swatch-item');
      b.type = 'button';
      const ch = el('span', 'chip');
      ch.style.background = c.value;
      b.append(ch, el('span', '', c.name));
      if (slotState(state.theme, id).link === c.id) b.setAttribute('aria-current', 'true');
      b.addEventListener('click', () => {
        commit(linkSlot(state.theme, id, c.id));
        closePop();
      });
      menu.append(b);
    }
    const ownB = el('button', 'swatch-item own-item');
    ownB.type = 'button';
    const ch = el('span', 'chip');
    ch.style.background = col(state.theme, id);
    ownB.append(ch, el('span', '', 'Own colour…'));
    ownB.addEventListener('click', () => {
      commit(ownSlot(state.theme, id, col(state.theme, id)));
      closePop();
      own.click();
    });
    menu.append(ownB);
    popAt(pick, menu);
    (menu.querySelector('[aria-current]') || menu.querySelector('button')).focus();
  });
  box.append(pick, own);
  return track(row, () => {
    const s = slotState(state.theme, id);
    const v = col(state.theme, id);
    chip.style.background = v;
    const named = s.link !== undefined && state.theme.colors.find((c) => c.id === s.link);
    name.textContent = named ? named.name : `${v} (own)`;
    row.classList.toggle('changed', !named);
    own.value = v;
  }, when ?? SLOT_WHEN[id]);
}

// The theme's named colours: add, rename, change, remove (asking first when
// parts use one; they keep it as their own).
export function paletteEditor() {
  const wrap = el('div', 'palette');
  const list = el('div', 'palette-list');
  const add = el('button', 'mini', '+ Add colour');
  add.type = 'button';
  add.addEventListener('click', () => {
    const last = state.theme.colors[state.theme.colors.length - 1];
    commit(addColor(state.theme, '', last ? last.value : '#808080'));
    const inputs = list.querySelectorAll('.pal-name');
    inputs[inputs.length - 1]?.select();
  });
  wrap.append(list, add);
  let sig = '';
  const rows = new Map();
  const build = () => {
    list.replaceChildren();
    rows.clear();
    for (const c of state.theme.colors) {
      const r = el('div', 'pal-row');
      const sw = el('input');
      sw.type = 'color';
      sw.setAttribute('aria-label', `${c.name}: colour`);
      sw.addEventListener('input', () => commit(setColor(state.theme, c.id, sw.value), 'pal:' + c.id));
      const nm = el('input', 'pal-name');
      nm.type = 'text';
      nm.maxLength = 32;
      nm.setAttribute('aria-label', 'Colour name');
      nm.addEventListener('change', () => commit(renameColor(state.theme, c.id, nm.value)));
      const uses = el('span', 'dim pal-uses');
      const del = el('button', 'icon-btn', '×');
      del.type = 'button';
      del.title = 'Remove colour';
      del.setAttribute('aria-label', `Remove ${c.name}`);
      del.addEventListener('click', () => {
        const n = slotsUsing(state.theme, c.id).length;
        if (!n) return commit(removeColor(state.theme, c.id));
        r.nextElementSibling?.classList.contains('ask') && r.nextElementSibling.remove();
        const ask = el('div', 'ask');
        ask.append(el('span', '', `${n} part colour${n === 1 ? '' : 's'} use it and keep it as their own.`));
        const yes = el('button', 'mini danger', 'Remove');
        const no = el('button', 'mini', 'Keep');
        yes.addEventListener('click', () => commit(removeColor(state.theme, c.id)));
        no.addEventListener('click', () => ask.remove());
        ask.append(yes, no);
        r.after(ask);
        no.focus();
      });
      r.append(sw, nm, uses, del);
      list.append(r);
      rows.set(c.id, { sw, nm, uses });
    }
  };
  return track(wrap, () => {
    const now = JSON.stringify(state.theme.colors.map((c) => c.id));
    if (now !== sig) {
      sig = now;
      build();
    }
    for (const c of state.theme.colors) {
      const r = rows.get(c.id);
      r.sw.value = c.value;
      if (document.activeElement !== r.nm) r.nm.value = c.name;
      const n = slotsUsing(state.theme, c.id).length;
      r.uses.textContent = n ? `${n}` : '–';
      r.uses.title = n ? `${n} part colours use it` : 'Unused';
    }
    add.disabled = state.theme.colors.length >= MAX_COLORS;
  });
}

// ---------------------------------------------------------------- icons

export function setCustomIcon(key, url) {
  const next = copy(state.theme);
  if (url) next.icons.custom[key] = url;
  else delete next.icons.custom[key];
  commit(next);
}

export async function replaceIcon(key) {
  const [file] = await pickFiles('.svg,.png,image/svg+xml,image/png');
  if (!file) return;
  try {
    const { url, removed } = await readIconFile(file);
    setCustomIcon(key, url);
    toast(removed.length ? `Icon ${key} replaced. Left out, as the console does not draw them or the page does not take them: ${removed.join('; ')}.` : `Icon ${key} replaced.`);
  } catch (e) {
    fail(e);
  }
}

export function iconKeyOf(region) {
  if (!region || !region.group) return null;
  return region.group === 'header' ? 'header/battery' : `${region.group}/${region.name}`;
}

function iconRow(key) {
  const row = el('div', 'ctl');
  row.append(iconLabel(el('span', 'ctl-label', key === 'header/battery' ? 'Battery icon (all levels)' : `Icon “${key.split('/')[1]}”`), ICON.icons));
  const box = el('div', 'ctl-input');
  const b = el('button', 'mini', 'Replace…');
  b.type = 'button';
  const back = el('button', 'mini', 'Built-in');
  back.type = 'button';
  b.addEventListener('click', () => replaceIcon(key));
  back.addEventListener('click', () => setCustomIcon(key, null));
  box.append(b, back);
  row.append(box);
  return track(row, () => {
    back.disabled = !state.theme.icons.custom[key];
  });
}

// ---------------------------------------------------------------- part panel

// The controls of one part, split into Colour, Shape and Text, plus its
// notes, from the same definitions the builder always used.
export function partSections(part) {
  const def = EDITORS[part.id];
  if (!def) return null;
  const [title, paths, note, extra] = def;
  const screenSlot = state.overlay === 'charging' ? 'charge' : slotOfScreen(state.screen);
  let ids = extra && extra.length ? extra : Object.keys(SLOTS).filter((sid) => SLOTS[sid].part === part.id && (!SLOTS[sid].button || SLOTS[sid].button === part.name));
  // The Background part: this screen's own colours when it has its own
  // fill or gradient; every screen's otherwise.
  if (part.id === 'background') {
    ids = ids.filter((sid) => !SLOTS[sid].wall || SLOTS[sid].wall === screenSlot);
  }
  const colour = ids.map((sid) => slotRow(sid, undefined, SLOTS[sid].wall ? (t) => {
    const k = t.wallpaper.screens[SLOTS[sid].wall].kind;
    return sid.endsWith('.gradient') ? k === 'gradient' : k === 'flat' || k === 'gradient';
  } : undefined));
  const shape = [];
  const text = [];
  for (const p of paths) for (const spec of specsFor(p)) (p.startsWith('font.') || spec[6] === 'text' ? text : shape).push(specRow(spec));
  if (part.id === 'background' && screenSlot) {
    shape.unshift(wallSlotRow(screenSlot));
    shape.push(...decorRows(screenSlot));
  } else if (part.id === 'background') shape.push(...decorRows(null));
  if (part.id === 'ovCharging') shape.unshift(wallSlotRow('charge'), ...decorRows('charge'));
  if (DECOR_PART_IDS.has(part.id)) {
    // A decoration layer: the values of the wallpaper this screen uses.
    const slot = decorSlot(screenSlot);
    const role = DECOR.find((l) => l.part === part.id).role;
    for (const prop of Object.keys(DECOR.find((l) => l.part === part.id).props)) {
      for (const spec of specsFor(decorPath(slot, role, prop))) (spec[6] === 'text' ? text : shape).push(specRow(spec));
    }
  }
  if (part.id === 'menuPictures') {
    shape.splice(3, 0, navWarningRow());
    shape.push(menuThumbs());
    text.push(...itemTextRows());
  }
  if (part.id === 'picImage') shape.unshift(backdropPictureRow());
  const role = SPLASH_OVERLAYS[state.overlay];
  if (role && part.id.startsWith('boot')) {
    // A boot, charge, reboot or shutdown picture: what it is, and the
    // values of its layer on the picture shown.
    if (['bootBackdrop', 'bootPicture', 'bootConsole'].includes(part.id)) shape.unshift(bootSlotRow(role));
    const layer = SPLASH.find((l) => l.part === part.id);
    if (layer && layer.kind !== 'backdrop') {
      for (const prop of Object.keys(layer.props)) for (const spec of specsFor(splashPath(role, layer.role, prop))) (spec[6] === 'text' ? text : shape).push(specRow(spec));
    }
  }
  const [tpaths, tnote] = TEXT[part.id] || [[], ''];
  for (const p of tpaths) for (const spec of specsFor(p)) text.push(specRow(spec));
  const key = iconKeyOf(part);
  if (key) {
    shape.unshift(iconRow(key));
    for (const path of ['icons.set', 'icons.tint']) for (const spec of specsFor(path)) shape.push(specRow(spec));
  }
  return { title, note, colour, shape, text, textNote: part.id === 'menuPictures' ? 'Text drawn into the pictures does not follow the console\'s language or font setting.' : tnote };
}

// ---------------------------------------------------------------- wallpapers per screen

const DECOR_PART_IDS = new Set(DECOR.map((l) => l.part));

// The wallpaper whose decoration a screen shows: its own (when it has one),
// else every screen's ('all').
function decorSlot(slot) {
  return slot && state.theme.wallpaper.screens[slot].kind !== 'same' ? slot : 'all';
}

const WALL_KIND_NAMES = [['same', 'Same as every screen'], ['flat', 'Own fill'], ['gradient', 'Own gradient'], ['image', 'Own picture']];

// One screen's wallpaper: same as every screen, or its own fill, gradient
// or picture, with or without decoration; the modules it is written for,
// and a line when the console would not show it.
function wallSlotRow(slot) {
  const sl = WALL_SLOTS[slot];
  const row = el('div', 'wall-slot');
  const head = el('div', 'ctl');
  const lab = iconLabel(el('label', 'ctl-label', sl.label), ICON.wallpaper);
  lab.title = `Written as ${sl.modules.map((m) => `image/wall/${m}.png`).join(', ')}`;
  const box = el('div', 'ctl-input');
  const kind = el('select');
  kind.setAttribute('aria-label', `${sl.label} wallpaper`);
  for (const [v, n] of WALL_KIND_NAMES) kind.append(new Option(n, v));
  kind.addEventListener('change', async () => {
    const v = kind.value;
    if (v === 'image' && !state.theme.wallpaper.screens[slot].image) {
      if (!(await chooseWallPicture(slot))) kind.value = state.theme.wallpaper.screens[slot].kind;
      return;
    }
    write(`wallpaper.screens.${slot}.kind`, v);
  });
  box.append(kind);
  head.append(lab, box);
  const extra = el('div', 'ctl');
  extra.append(el('span', 'ctl-label', ''));
  const ebox = el('div', 'ctl-input');
  const pick = el('button', 'mini', 'Choose picture…');
  pick.type = 'button';
  pick.addEventListener('click', () => chooseWallPicture(slot));
  const dir = el('select');
  dir.setAttribute('aria-label', `${sl.label} gradient direction`);
  dir.append(new Option('Down', 'vertical'), new Option('Across', 'horizontal'));
  dir.addEventListener('change', () => write(`wallpaper.screens.${slot}.direction`, dir.value));
  const decoLab = el('label', 'inline-check');
  const deco = el('input');
  deco.type = 'checkbox';
  deco.addEventListener('change', () => write(`wallpaper.screens.${slot}.decor`, deco.checked));
  decoLab.append(deco, document.createTextNode(' Decoration'));
  ebox.append(pick, dir, decoLab);
  extra.append(ebox);
  const warn = el('div', 'ctl-warn');
  row.append(head, extra, warn);
  return track(row, () => {
    const own = state.theme.wallpaper.screens[slot];
    kind.value = own.kind;
    extra.hidden = own.kind === 'same';
    pick.hidden = own.kind !== 'image';
    dir.hidden = own.kind !== 'gradient';
    dir.value = own.direction;
    deco.checked = own.decor;
    const w = wallWarnings(state.theme)[slot];
    warn.textContent = w ? `⚠ ${w}` : '';
    warn.hidden = !w;
    row.classList.toggle('changed', own.kind !== 'same');
  });
}

async function chooseWallPicture(slot) {
  const [file] = await pickFiles('image/png,image/jpeg,image/webp');
  if (!file) return false;
  try {
    const { url, note } = await screenPicture(file);
    const next = copy(state.theme);
    next.wallpaper.screens[slot].image = url;
    next.wallpaper.screens[slot].kind = 'image';
    commit(next);
    toast(`${WALL_SLOTS[slot].label} wallpaper set${note}.`);
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

// The decoration switch and its layers for the wallpaper a screen uses.
function decorRows(slot) {
  const rows = [];
  const target = () => decorSlot(slot);
  const head = el('div', 'ctl-sub', 'Decoration');
  rows.push(head);
  const onRow = el('div', 'ctl');
  const labText = el('span', '', 'Drawn into the wallpaper');
  const lab = iconLabel(el('label', 'ctl-label'), ICON.decoration);
  lab.append(labText);
  const box = el('div', 'ctl-input');
  const c = el('input');
  c.type = 'checkbox';
  c.addEventListener('change', () => {
    const tgt = target();
    write(tgt === 'all' ? 'wallpaper.decor' : `wallpaper.screens.${tgt}.decor`, c.checked);
  });
  box.append(c);
  onRow.append(lab, box);
  rows.push(track(onRow, () => {
    const tgt = target();
    c.checked = tgt === 'all' ? state.theme.wallpaper.decor : state.theme.wallpaper.screens[tgt].decor;
    labText.textContent = tgt === 'all' ? 'On every screen' : `On this screen's own wallpaper`;
  }));
  for (const l of DECOR) {
    const r = el('div', 'ctl');
    const ll = iconLabel(el('label', 'ctl-label', EDITORS[l.part][0]), ICON.shown);
    const b = el('div', 'ctl-input');
    const x = el('input');
    x.type = 'checkbox';
    x.addEventListener('change', () => write(decorPath(target(), l.role, 'on'), x.checked));
    b.append(x);
    r.append(ll, b);
    rows.push(track(r, () => {
      const tgt = target();
      x.checked = Boolean(getPath(state.theme, decorPath(tgt, l.role, 'on')));
      const on = tgt === 'all' ? state.theme.wallpaper.decor : state.theme.wallpaper.screens[tgt].decor;
      x.disabled = !on;
    }));
  }
  return rows;
}

// The Wallpaper group's list of screens and which have their own.
function wallSlotsList() {
  const wrap = el('div', 'wall-slots');
  for (const slot of Object.keys(WALL_SLOTS)) wrap.append(wallSlotRow(slot));
  return wrap;
}

// ---------------------------------------------------------------- content grid pictures

// What the cell size does to the labels under the pictures: left out when
// a line would leave the picture too small, one line when two would.
export function gridWarning(t) {
  const g = layout(t).cgrid;
  if (!g || !g.tiles) return '';
  if (g.labelsDropped) return 'The cells are too low for a picture and a label, so the labels are left out. Fewer rows or taller cells bring them back.';
  if (g.labels && g.labelLines === 1) return 'Room for one line of label: a longer name wraps upwards over the picture, up to three lines or more, as on the console. Fewer rows or taller cells keep two lines clear of it.';
  return '';
}
function gridWarnRow(when) {
  const row = el('div', 'ctl-warn');
  row.setAttribute('role', 'status');
  return track(row, () => {
    const w = gridWarning(state.theme);
    row.textContent = w ? `⚠ ${w}` : '';
    row.hidden = !w;
  }, (t) => (!when || when(t)) && Boolean(gridWarning(t)));
}

// One's own picture for a content grid cell: a PNG, JPEG or WebP (told by
// its first bytes, so anything else is refused before it is decoded), 20 MB
// at most as for the other pictures, drawn again by the page at most
// OWN_TILE_SIDE on its longer side (never enlarged) and kept as the PNG the
// page wrote; the export draws it again at the tile's size.
async function ownTilePicture(file) {
  if (file.size > 20 * 1024 * 1024) throw new Error('Pictures are limited to 20 MB.');
  if (!ownPictureKind(new Uint8Array(await file.slice(0, 16).arrayBuffer()))) throw new Error('Only PNG, JPEG or WebP pictures are taken; this file is none of them.');
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, OWN_TILE_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * s));
  c.height = Math.max(1, Math.round(bmp.height * s));
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(bmp, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/png');
  if (!isOwnTilePng(url)) throw new Error('That picture is too large for a tile even as a PNG (512 KB at most); try a simpler one.');
  return { url, note: s < 1 ? ` (it was ${bmp.width}×${bmp.height}, made ${c.width}×${c.height})` : '' };
}

export async function setOwnTile(name, file) {
  const problem = tileNameProblem(name);
  if (problem) throw new Error(problem);
  const { url, note } = await ownTilePicture(file);
  const next = copy(state.theme);
  const own = next.contentGrid.own;
  const clash = ownTileClash(own, name);
  if (clash) throw new Error(clash);
  const was = ownTileFor(own, name);
  if (!was && Object.keys(own).length >= MAX_OWN_TILES) throw new Error(`A theme holds at most ${MAX_OWN_TILES} pictures of its own.`);
  if (was) delete own[was[0]];
  own[name] = url;
  commit(next);
  return note;
}

function removeOwnTile(name) {
  const next = copy(state.theme);
  delete next.contentGrid.own[name];
  commit(next);
}

// The own pictures: each with its name, Replace… and Remove, and a name
// field with Choose picture… to add one. The names offered are the
// systems' catalogue names and "default"; any folder name may be typed.
function tileOwnRows(text, note, when) {
  const wrap = el('div', 'ctl-block tile-own');
  const lab = iconLabel(el('div', 'ctl-sub', text), ICON.pictures);
  if (note) lab.append(noteMark(note));
  const list = el('div', 'tile-own-list');
  const add = el('div', 'tile-own-add');
  const input = el('input');
  const listId = nextId('tiles');
  Object.assign(input, { type: 'text', maxLength: 64, spellcheck: false, placeholder: 'Folder or system name' });
  input.setAttribute('list', listId);
  input.setAttribute('aria-label', 'Folder or system name for your picture');
  const options = el('datalist');
  options.id = listId;
  for (const n of [DEFAULT_TILE, ...SYSTEMS.map(([s]) => s)]) {
    const o = el('option');
    o.value = n;
    options.append(o);
  }
  const choose = el('button', 'mini', 'Choose picture…');
  choose.type = 'button';
  const problem = el('div', 'ctl-warn');
  problem.hidden = true;
  const check = () => {
    const p = input.value ? tileNameProblem(input.value) || ownTileClash(state.theme.contentGrid.own, input.value) : '';
    problem.textContent = p ? `⚠ ${p}` : '';
    problem.hidden = !p;
    choose.disabled = !input.value || Boolean(p);
  };
  input.addEventListener('input', check);
  choose.addEventListener('click', async () => {
    const name = input.value;
    const [file] = await pickFiles('image/png,image/jpeg,image/webp');
    if (!file) return;
    try {
      const n = await setOwnTile(name, file);
      toast(`Your picture is used for “${name}”${n}.`);
      input.value = '';
      check();
    } catch (e) {
      fail(e);
    }
  });
  add.append(input, options, choose);
  wrap.append(lab, list, add, problem);
  check();
  let sig = '';
  const sync = () => {
    const own = state.theme.contentGrid.own;
    const now = JSON.stringify(Object.keys(own)) + Object.values(own).map((u) => u.length).join(',');
    if (now === sig) return;
    sig = now;
    list.replaceChildren();
    const names = Object.keys(own).sort((a, b) => a.localeCompare(b));
    if (!names.length) list.append(el('div', 'dim', 'None yet: every folder shows a drawn tile.'));
    for (const name of names) {
      const row = el('div', 'tile-own-row');
      const img = el('img');
      img.src = own[name];
      img.alt = '';
      const cap = el('span', 'tile-own-name', name);
      const system = SYSTEMS.find(([n]) => n.toLowerCase() === name.toLowerCase());
      cap.title = name.toLowerCase() === DEFAULT_TILE ? 'Every folder without a picture of its own' : system ? `Every folder assigned to ${system[0]}, unless it has a picture under its own name` : `The folder named ${name}`;
      const rep = el('button', 'mini', 'Replace…');
      const del = el('button', 'mini', 'Remove');
      rep.type = del.type = 'button';
      rep.addEventListener('click', async () => {
        const [file] = await pickFiles('image/png,image/jpeg,image/webp');
        if (!file) return;
        try {
          const n = await setOwnTile(name, file);
          toast(`Your picture for “${name}” is replaced${n}.`);
        } catch (e) {
          fail(e);
        }
      });
      del.addEventListener('click', () => removeOwnTile(name));
      row.append(img, cap, rep, del);
      list.append(row);
    }
  };
  return track(wrap, sync, when);
}

// ---------------------------------------------------------------- picture menu

// A 640x480 PNG from any picture the browser reads: other sizes are scaled
// to cover the screen and cropped, with a note.
async function screenPicture(file) {
  if (file.size > 20 * 1024 * 1024) throw new Error('Pictures are limited to 20 MB.');
  const bmp = await createImageBitmap(file);
  const exact = bmp.width === SCREEN.w && bmp.height === SCREEN.h;
  const c = document.createElement('canvas');
  c.width = SCREEN.w;
  c.height = SCREEN.h;
  const s = Math.max(SCREEN.w / bmp.width, SCREEN.h / bmp.height);
  c.getContext('2d').drawImage(bmp, (SCREEN.w - bmp.width * s) / 2, (SCREEN.h - bmp.height * s) / 2, bmp.width * s, bmp.height * s);
  const url = c.toDataURL('image/png');
  if (!isScreenPng(url)) throw new Error('That picture is too large for a menu picture even as a PNG (4 MB at most); try a simpler one.');
  return { url, note: exact ? '' : ` (it was ${bmp.width}×${bmp.height}, scaled and cropped to 640×480)` };
}

export async function replaceMenuPicture(item) {
  const [file] = await pickFiles('image/png,image/jpeg,image/webp');
  if (!file) return;
  try {
    const { url, note } = await screenPicture(file);
    const next = copy(state.theme);
    next.menu.own[item] = url;
    commit(next);
    toast(`Your picture is used for ${state.theme.menu.items[item].title}${note}.`);
  } catch (e) {
    fail(e);
  }
}

export function drawnMenuPicture(item) {
  const next = copy(state.theme);
  delete next.menu.own[item];
  commit(next);
}

function navWarningRow() {
  const row = el('div', 'ctl-warn');
  row.setAttribute('role', 'status');
  return track(row, () => {
    const w = navWarning(state.theme);
    row.textContent = w ? `⚠ ${w}` : '';
    row.hidden = !w;
  }, (t) => t.launcher.layout === 'pictures' && Boolean(navWarning(t)));
}

// The eight pictures as thumbnails: click one to show it, Replace… with an
// own picture, Drawn to go back to the template's.
function menuThumbs() {
  const wrap = el('div', 'menu-thumbs');
  const cells = MENU_ITEMS.map((item, i) => {
    const cell = el('div', 'menu-thumb');
    const c = el('canvas');
    c.title = 'Show this picture in the preview';
    c.addEventListener('click', () => {
      state.focus.main = i;
      state.lastMove = performance.now();
      emit('focus');
    });
    const cap = el('span', 'menu-thumb-cap');
    const rep = el('button', 'mini', 'Replace…');
    const back = el('button', 'mini', 'Drawn');
    rep.type = back.type = 'button';
    rep.title = 'Use your own 640×480 picture for this item';
    back.title = 'Go back to the picture drawn from the template';
    rep.addEventListener('click', () => replaceMenuPicture(item));
    back.addEventListener('click', () => drawnMenuPicture(item));
    const btns = el('div', 'menu-thumb-btns');
    btns.append(rep, back);
    cell.append(c, cap, btns);
    wrap.append(cell);
    return { item, i, c, cap, back };
  });
  let timer = 0;
  let sig = '';
  return track(wrap, () => {
    const t = state.theme;
    for (const x of cells) {
      x.cap.textContent = `${t.menu.items[x.item].title}${t.menu.own[x.item] ? ' · own' : ''}`;
      x.back.disabled = !t.menu.own[x.item];
      x.c.parentElement.classList.toggle('current', state.focus.main === x.i);
    }
    const now = JSON.stringify([t.menu, t.colors, t.links, t.overrides, t.font.id, t.icons, t.wallpaper.motion.kind]);
    if (now === sig) return;
    sig = now;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      for (const x of cells) await drawPicture(x.c, x.i, { scale: 0.2, fill: true });
    }, 120);
  });
}

function itemTextRows() {
  const rows = [];
  for (const item of MENU_ITEMS) {
    const head = el('div', 'ctl-sub', ITEM_TEXT[item].title);
    rows.push(head);
    for (const [f, label] of [['title', 'Name'], ['short', 'Tile label'], ['desc', 'Description']]) {
      rows.push(specRow([`menu.items.${item}.${f}`, 'text', label, [TEXT_LIMITS[f]]]));
    }
  }
  return rows;
}

function backdropPictureRow() {
  const row = el('div', 'ctl');
  row.append(iconLabel(el('span', 'ctl-label', 'Picture'), ICON.picture));
  const box = el('div', 'ctl-input');
  const b = el('button', 'mini', 'Choose picture…');
  const clear = el('button', 'mini', 'Clear');
  b.type = clear.type = 'button';
  b.addEventListener('click', async () => {
    const [file] = await pickFiles('image/png,image/jpeg,image/webp');
    if (!file) return;
    try {
      const { url, note } = await screenPicture(file);
      write('menu.backdrop', url);
      toast(`Backdrop picture set${note}.`);
    } catch (e) {
      fail(e);
    }
  });
  clear.addEventListener('click', () => write('menu.backdrop', ''));
  box.append(b, clear);
  row.append(box);
  return track(row, () => {
    clear.disabled = !state.theme.menu.backdrop;
  });
}

// Arrow keys on the main menu move the focus the way the console does with
// the chosen D-pad pattern.
export function navKey(key) {
  // A content grid: the focus moves as on the console (tiles.js gridMove),
  // and the window of rows follows it as the console's does.
  const g = previewGrid(state.theme, state.screen, state.preview.contentGames);
  if (g) {
    const s = state.screen;
    const from = Math.min(state.focus[s] || 0, g.n - 1);
    if (state.gridStart[s] == null) state.gridStart[s] = gridCells(g.cols, g.rows, g.n, from, null).start;
    state.focus[s] = gridMove(g.cols, g.rows, g.n, from, key, g.type);
    state.gridStart[s] = gridCells(g.cols, g.rows, g.n, state.focus[s], state.gridStart[s]).start;
    state.lastMove = performance.now();
    emit('focus');
    return true;
  }
  if (state.screen !== 'main' || state.theme.launcher.layout !== 'pictures') return false;
  state.focus.main = navMove(state.theme.menu.nav, state.focus.main, key);
  state.lastMove = performance.now();
  emit('focus');
  return true;
}

// Put a part back the way the loaded variant had it: its colours, every
// setting its editor shows and its icon. Settings shared with other parts
// go back too.
export function resetPart(part) {
  const def = EDITORS[part.id];
  if (!def) return;
  const slots = def[3] && def[3].length ? def[3] : Object.keys(SLOTS).filter((sid) => SLOTS[sid].part === part.id);
  const paths = [...def[1], ...((TEXT[part.id] || [[]])[0])];
  commit(partReset(state.theme, state.base, { slots, paths, iconKey: iconKeyOf(part) }));
  toast(`${def[0]} put back as in ${state.baseName}.`);
}

export function themeGroups() {
  return GROUPS.map(([title, specs]) => ({ title, rows: () => specs.map((s) => specRow(s)) }));
}

// ---------------------------------------------------------------- find

let index = null;
function buildIndex() {
  index = [];
  for (const [title, specs] of GROUPS) {
    index.push({ label: title, where: 'Theme settings', group: title });
    for (const s of specs) if (s[2]) index.push({ label: s[2], where: title, group: title });
  }
  for (const [id, def] of Object.entries(EDITORS)) {
    index.push({ label: def[0], where: 'Part', part: id });
    for (const p of [...def[1], ...((TEXT[id] || [[]])[0])]) for (const s of specsFor(p)) index.push({ label: s[2], where: def[0], part: id });
  }
  for (const s of Object.values(SLOTS)) if (EDITORS[s.part]) index.push({ label: s.label, where: EDITORS[s.part][0], part: s.part });
  for (const [o, n] of OVERLAY_LIST) index.push({ label: n, where: 'Over the screen', overlay: o });
  for (const [s, n] of SCREENS) index.push({ label: n, where: 'Screen', screen: s });
  index.push({ label: 'Icon library', where: 'Icons', screen: 'icons' });
  index.push({ label: 'Sound library', where: 'Sounds', screen: 'sounds' });
  for (const [n, title] of SOUNDS) index.push({ label: `${title} sound`, where: 'Sound library', screen: 'sounds' });
  index.push({ label: 'Scheme files', where: 'Files', group: 'Scheme files' });
  index.push({ label: 'Console', where: 'Send, capture, put back, remove', console: true });
  index.push({ label: 'Zoom', where: 'Preview', zoom: true });
}

export function find(q) {
  if (!index) buildIndex();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const seen = new Set();
  const out = [];
  for (const e of index) {
    const hay = `${e.label} ${e.where}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    const key = `${e.label}|${e.where}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
    if (out.length >= 12) break;
  }
  return out;
}

export function findBox(go, { placeholder = 'Find a setting' } = {}) {
  const wrap = el('div', 'find');
  const input = el('input');
  input.type = 'search';
  input.placeholder = placeholder;
  input.setAttribute('aria-label', 'Find a setting by name');
  const list = el('div', 'find-list');
  list.hidden = true;
  let items = [];
  let at = 0;
  const mark = () => [...list.querySelectorAll('.find-item')].forEach((b, i) => b.classList.toggle('on', i === at));
  const choose = (i) => {
    const e = items[i];
    if (!e) return;
    input.value = '';
    list.hidden = true;
    input.blur();
    go(e);
  };
  const show = () => {
    items = find(input.value);
    at = 0;
    list.replaceChildren(...items.map((e, i) => {
      const b = el('button', 'find-item');
      b.type = 'button';
      b.append(el('span', '', e.label), el('span', 'dim', e.where));
      b.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        choose(i);
      });
      return b;
    }));
    if (!items.length && input.value) list.append(el('div', 'dim find-none', 'Nothing by that name.'));
    list.hidden = !input.value;
    mark();
  };
  input.addEventListener('input', show);
  input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 100));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      at = Math.min(items.length - 1, at + 1);
      mark();
      e.preventDefault();
    } else if (e.key === 'ArrowUp') {
      at = Math.max(0, at - 1);
      mark();
      e.preventDefault();
    } else if (e.key === 'Enter') choose(at);
    else if (e.key === 'Escape') {
      input.value = '';
      list.hidden = true;
      input.blur();
    }
  });
  wrap.append(input, list);
  wrap.focusInput = () => input.focus();
  return wrap;
}

// ---------------------------------------------------------------- variants

// The bundled variants as a drop-down list box, each with a small picture
// of its main menu. Closed, it shows what the theme started from. Picking
// a variant asks first when the theme has changes; Cancel or Esc keeps
// everything. A select-only combobox (WAI-ARIA): the focus stays on the
// button, the list points at the active option, and the keys are a list
// box's (arrows, Home, End, Enter, Space, Esc, first letters).
const THUMB_SCALE = 0.2;
export function variantSelect() {
  const wrap = el('div', 'start-from');
  const label = el('span', 'start-label', 'Start from');
  label.id = nextId('start');
  const combo = el('button', 'combo');
  combo.type = 'button';
  combo.id = nextId('combo');
  combo.setAttribute('role', 'combobox');
  combo.setAttribute('aria-haspopup', 'listbox');
  combo.setAttribute('aria-expanded', 'false');
  combo.setAttribute('aria-labelledby', `${label.id} ${combo.id}`);
  const shown = el('canvas', 'combo-thumb');
  shown.setAttribute('aria-hidden', 'true');
  const name = el('span', 'combo-name');
  combo.append(shown, name, glyph('chevron-down', 'combo-chevron'));
  wrap.append(label, combo);

  const list = el('div', 'pop combo-list');
  list.id = nextId('variants');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-labelledby', label.id);
  combo.setAttribute('aria-controls', list.id);
  // The focus stays on the button: a press anywhere in the list (an option,
  // its padding, its scrollbar) does not take it.
  list.addEventListener('mousedown', (e) => e.preventDefault());
  const options = [];
  const thumbs = new Map(); // file -> drawn for this theme object
  let active = -1;
  const current = () => state.variants.findIndex((v) => v.theme.name === state.baseName);
  const draw1 = (canvas, t) => draw(canvas, { t, screen: 'main', overlay: 'none', focus: 0, scale: THUMB_SCALE, console: false }).catch(() => {});

  const build = () => {
    options.length = 0;
    list.replaceChildren(...state.variants.map((v, i) => {
      const o = el('div', 'combo-option');
      o.id = nextId('variant');
      o.setAttribute('role', 'option');
      o.dataset.file = v.file;
      const c = el('canvas', 'combo-thumb');
      c.setAttribute('aria-hidden', 'true');
      o.append(c, el('span', 'combo-name', v.theme.name));
      o.addEventListener('click', () => choose(i));
      o.addEventListener('mousemove', () => i !== active && mark(i));
      options.push({ o, c, v });
      return o;
    }));
  };
  const mark = (i) => {
    active = i;
    options.forEach((x, j) => x.o.classList.toggle('active', j === i));
    if (i >= 0) {
      combo.setAttribute('aria-activedescendant', options[i].o.id);
      options[i].o.scrollIntoView({ block: 'nearest' });
    } else combo.removeAttribute('aria-activedescendant');
  };
  const isOpen = () => combo.getAttribute('aria-expanded') === 'true';
  const close = () => {
    if (!isOpen()) return;
    combo.setAttribute('aria-expanded', 'false');
    combo.removeAttribute('aria-activedescendant');
    list.remove();
  };
  const open = (at) => {
    if (!state.variants.length) return;
    if (options.length !== state.variants.length) build();
    closePop();
    const cur = current();
    options.forEach((x, j) => x.o.setAttribute('aria-selected', String(j === cur)));
    document.body.append(list);
    const r = combo.getBoundingClientRect();
    list.style.minWidth = `${Math.max(r.width, 200)}px`;
    list.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - list.offsetWidth - 8))}px`;
    const below = window.innerHeight - r.bottom - 12;
    const up = below < 240 && r.top > below;
    list.style.maxHeight = `${Math.max(160, (up ? r.top : below) - 12)}px`;
    list.style.top = up ? `${Math.max(8, r.top - 4 - list.offsetHeight)}px` : `${r.bottom + 4}px`;
    combo.setAttribute('aria-expanded', 'true');
    mark(at === 'first' ? 0 : at === 'last' ? options.length - 1 : cur >= 0 ? cur : 0);
    // The pictures of the variants, drawn once per variant.
    (async () => {
      for (const x of options) {
        if (thumbs.get(x.v.file) === x.v.theme) continue;
        thumbs.set(x.v.file, x.v.theme);
        await draw1(x.c, x.v.theme);
      }
    })();
  };
  const choose = async (i) => {
    close();
    const v = state.variants[i];
    if (!v || i === current()) return;
    const ok = await confirmDiscard({ dirty: hist.dirty, ask: askDialog, what: state.theme.name, loading: `Starting from ${v.theme.name}` });
    combo.focus();
    if (!ok) return;
    loadTheme(v.theme, v.theme.name);
    count('variant-picked', { variant: v.file.replace(/\.json$/, '') });
    toast(`Started from ${v.theme.name}. Undo goes back.`, false, 'Theme');
  };
  let typed = '';
  let typedAt = 0;
  combo.addEventListener('click', () => (isOpen() ? close() : open()));
  combo.addEventListener('blur', () => setTimeout(() => document.activeElement !== combo && close(), 0));
  combo.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey) return;
    const k = e.key;
    // Any other key starts the first letters afresh.
    if (k.length !== 1) typed = '';
    let handled = true;
    if (!isOpen()) {
      if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') open();
      else if (k === 'Home') open('first');
      else if (k === 'End') open('last');
      else handled = false;
    } else if (k === 'ArrowDown') mark(Math.min(options.length - 1, active + 1));
    else if (k === 'ArrowUp') {
      if (e.altKey) choose(active);
      else mark(Math.max(0, active - 1));
    } else if (k === 'Home') mark(0);
    else if (k === 'End') mark(options.length - 1);
    else if (k === 'PageDown') mark(Math.min(options.length - 1, active + 5));
    else if (k === 'PageUp') mark(Math.max(0, active - 5));
    else if (k === 'Enter' || k === ' ') choose(active);
    else if (k === 'Escape') close();
    else if (k === 'Tab') {
      close();
      handled = false;
    } else if (k.length === 1 && /\S/.test(k)) {
      // First letters: jump to the next variant whose name starts so; the
      // same letter again moves on to the next one that starts with it.
      const now = performance.now();
      typed = now - typedAt > 700 ? k.toLowerCase() : typed + k.toLowerCase();
      typedAt = now;
      const same = [...typed].every((c) => c === typed[0]);
      const want = same ? typed[0] : typed;
      const n = options.length;
      for (let d = same ? 1 : 0; d <= n; d++) {
        const j = (Math.max(0, active) + d) % n;
        if (options[j].v.theme.name.toLowerCase().startsWith(want)) {
          mark(j);
          break;
        }
      }
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation(); // the page's own keys (Esc, Enter, arrows, digits) wait
    }
  });
  // A press outside closes the list and does nothing else (as a native
  // select): the pointer click that follows it, if any, is swallowed. A
  // press that no click follows (another button, a scrollbar, a touch that
  // scrolls) holds nothing back: the flag goes with the next key, the next
  // press or a cancelled pointer, and a click from a key is never taken.
  let swallow = false;
  document.addEventListener('pointerdown', (e) => {
    swallow = false;
    if (isOpen() && !list.contains(e.target) && !combo.contains(e.target)) {
      close();
      swallow = e.button === 0;
      e.preventDefault();
    }
  }, true);
  document.addEventListener('click', (e) => {
    if (!swallow) return;
    swallow = false;
    if (e.detail === 0) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  document.addEventListener('keydown', () => (swallow = false), true);
  document.addEventListener('pointercancel', () => (swallow = false), true);
  // Placed once when it opens, so it closes when the column scrolls.
  addEventListener('scroll', (e) => isOpen() && !list.contains(e.target) && close(), true);
  let drawnBase = null;
  return track(wrap, () => {
    name.textContent = current() >= 0 ? state.baseName : `${state.baseName} (your own)`;
    combo.title = `Start from a variant: now ${state.baseName}`;
    if (drawnBase !== state.base) {
      drawnBase = state.base;
      draw1(shown, state.base);
    }
  });
}

// A question in the page (not window.confirm): Cancel is the default and
// Esc; resolves to true only for the discard button.
let dialogOpen = false;
export const isDialogOpen = () => dialogOpen;
export function askDialog({ title, text, discard, cancel: cancelText = 'Cancel' }) {
  return new Promise((resolve) => {
    const before = document.activeElement;
    closePop();
    dialogOpen = true;
    const back = el('div', 'modal-back');
    const box = el('div', 'modal');
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    const h = el('h2', '', title);
    h.id = nextId('dlg');
    box.setAttribute('aria-labelledby', h.id);
    const p = el('p', '', text);
    const row = el('div', 'modal-buttons');
    const cancel = el('button', 'mini', cancelText);
    const yes = el('button', 'mini danger-solid', discard);
    cancel.type = yes.type = 'button';
    row.append(cancel, yes);
    box.append(h, p, row);
    back.append(box);
    document.body.append(back);
    const done = (v) => {
      dialogOpen = false;
      document.removeEventListener('keydown', key, true);
      back.remove();
      // The focus goes back where it was before the question, when that is
      // still there to take it; over the guide's window, into the window.
      if (before && before !== document.body && before.isConnected && before.getClientRects().length && !before.closest('[inert]')) before.focus();
      guide.refocus();
      resolve(v);
    };
    const key = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        done(false);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        (document.activeElement === cancel ? yes : cancel).focus();
      } else e.stopPropagation(); // the page's own keys wait
    };
    document.addEventListener('keydown', key, true);
    cancel.addEventListener('click', () => done(false));
    yes.addEventListener('click', () => done(true));
    back.addEventListener('mousedown', (e) => e.target === back && done(false));
    cancel.focus();
  });
}

// ---------------------------------------------------------------- files

export function download(name, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = el('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fileName(ext) {
  return (state.theme.name.replace(/[^A-Za-z0-9 ._()+-]/g, '').trim() || 'theme') + ext;
}

export function saveJson() {
  download(fileName('.json'), JSON.stringify(state.theme, null, 2) + '\n', 'application/json');
  hist.markClean();
  emit('saved');
  count('theme-saved');
  toast(`Saved ${fileName('.json')}.`, false, 'File');
}

export async function openJson() {
  if (!(await confirmDiscard({ dirty: hist.dirty, ask: askDialog, what: state.theme.name, loading: 'Opening a file' }))) return;
  const [file] = await pickFiles('application/json,.json');
  if (!file) return;
  let t;
  let raw;
  try {
    raw = JSON.parse(await file.text());
    t = normalize(raw);
  } catch {
    toast(`${file.name} is not a musth theme file.`, true, 'File');
    return;
  }
  // What normalize() left out, from its own pass (nothing is rebuilt twice).
  const refused = iconRefusals();
  if (refused.length) toast(`Left out ${refused.length === 1 ? 'an SVG icon' : `${refused.length} SVG icons`} the page cannot rebuild: ${refused.slice(0, 4).map((r) => `${r.key} (${r.reason})`).join('; ')}${refused.length > 4 ? '; …' : ''}.`, true, 'File');
  t = await withoutBadPictures(t);
  t = await confirmOwnFont(t, 'this file');
  loadTheme(t, file.name);
  count('theme-opened');
  toast(`Opened ${file.name}.`, false, 'File');
}

const canvasPng = encodePicture;

// MP4 and its first frame for the export.
async function motionAssets(t) {
  if (!motionOn(t)) return {};
  const m = t.wallpaper.motion;
  const poster = document.createElement('canvas');
  poster.width = SCREEN.w;
  poster.height = SCREEN.h;
  const pctx = poster.getContext('2d');
  if (m.kind === 'video') {
    const v = motionVideo(t);
    if (v && v.readyState >= 2) pctx.drawImage(v, 0, 0, SCREEN.w, SCREEN.h);
    return { motionVideo: dataUrlBytes(m.video), motionPoster: await canvasPng(poster) };
  }
  const frames = m.seconds * MOTION_FPS;
  toast(`Encoding the moving background (${frames} frames)…`, false, 'Export');
  const video = await encodeFrames(frames, MOTION_FPS, (ctx, i) => paintMotion(ctx, t, m.kind, i / frames));
  paintMotion(pctx, t, m.kind, 0);
  return { motionVideo: video, motionPoster: await canvasPng(poster) };
}

// The whole archive: scheme, font, icons, wallpaper, moving background and
// the Theme Picker picture (the main menu as the preview draws it).
// A PNG from an opened file is drawn again through a canvas before it goes
// to the console, so the console's decoder (running as root) only ever sees
// a PNG the browser wrote, not the bytes of a file someone shared.
async function reencodePng(url) {
  const img = await image(url);
  if (!img) throw new Error('picture cannot be decoded');
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || img.width;
  c.height = img.naturalHeight || img.height;
  c.getContext('2d').drawImage(img, 0, 0);
  return c.toDataURL('image/png');
}

export async function buildArchive() {
  let t = state.theme;
  const pngIcons = Object.entries(t.icons.custom).filter(([, url]) => url.startsWith('data:image/png'));
  const ownPictures = t.launcher.layout === 'pictures' ? Object.entries(t.menu.own) : [];
  if (pngIcons.length || ownPictures.length) {
    t = copy(t);
    // A picture that cannot be decoded is left out (the built-in icon, the
    // drawn menu picture), never passed on as it is.
    for (const [key, url] of pngIcons) {
      try {
        t.icons.custom[key] = await reencodePng(url);
      } catch {
        delete t.icons.custom[key];
      }
    }
    // Own menu pictures, too: what reaches the console is a PNG the browser wrote.
    for (const [item, url] of ownPictures) {
      try {
        t.menu.own[item] = await reencodePng(url);
      } catch {
        delete t.menu.own[item];
      }
    }
  }
  // musth's own pictures and the rest of the archive (pictures.js).
  const gathered = await exportMedia(t, {
    font: (theme, which) => loadThemeFont(theme, which, { strict: true }),
    wallpaper: wallpaperCanvas,
    motion: motionAssets,
    customIcons: customIconMap,
    menuImages: menuImageMap,
    wallImages: wallImageMap,
    bootImages: bootImageMap,
    tileImages: tileImageMap,
    poster: (png) => createImageBitmap(new Blob([png], { type: 'image/png' })),
  });
  const entries = await exportEntries(t, gathered, state.preview, () => document.createElement('canvas'));
  return makeZip(entries);
}

export async function exportArchive() {
  try {
    toast('Building the archive…', false, 'Export');
    const zip = await buildArchive();
    download(fileName('.muxthm'), zip, 'application/zip');
    count('theme-exported');
    toast(`Exported ${fileName('.muxthm')} (${Math.round(zip.length / 1024)} KB). Put it in ARCHIVE on the SD card and install it with Archive Manager, or use Send to console.`, false, 'Export');
  } catch (e) {
    fail(e);
  }
}

export function schemeView() {
  const wrap = el('div', 'files');
  const pick = el('select');
  pick.setAttribute('aria-label', 'Scheme file');
  const pre = el('pre');
  wrap.append(pick, pre);
  pick.addEventListener('change', () => syncControls());
  return track(wrap, () => {
    const files = schemeFiles(state.theme);
    const names = Object.keys(files);
    if (pick.options.length !== names.length) pick.replaceChildren(...names.map((n) => new Option(n.split('/').pop(), n)));
    pre.textContent = files[pick.value || names[0]];
  });
}

// ---------------------------------------------------------------- console

export const consoleState = { status: { connected: false, state: transport.available ? 'checking' : 'none' }, running: false, shot: null };

// The guide for getting a console connected (guide.js sets these): opened
// from the Console menu, Help and a console problem in the messages, and
// offered once after a Connect that brought no console.
const guide = { open: () => {}, offer: () => {}, refocus: () => {} };
export function setGuide(fns) {
  Object.assign(guide, fns);
}
export const openGuide = (from, source) => guide.open(from, source);

// What a console problem in the messages offers: the guide.
const GUIDE_ACTION = {
  label: 'How to connect',
  run: () => {
    const from = document.querySelector('#top .messages-btn');
    closePop();
    openGuide(from, 'messages');
  },
};
const CONSOLE_PROBLEMS = {
  'no-webusb': 'warning', 'other-tab': 'warning', several: 'warning', claimed: 'error', auth: 'error', stalled: 'error',
  'no-interface': 'error', 'no-adb': 'error', unauthorized: 'error', offline: 'error', error: 'error', server: 'error',
};
export async function checkConsole() {
  if (!transport.available) return;
  let next = await transport.status();
  const prev = consoleState.status;
  // A busy or slow answer keeps what we knew, so the line does not flap.
  if ((next.state === 'busy' || next.state === 'slow') && prev.connected) next = { ...prev, state: next.state, previous: next.previous, installed: next.installed };
  consoleState.status = next;
  if (next.connected && !prev.connected) count('console-connected', { transport: transport.kind });
  // A console that cannot be reached for a reason the user can act on is
  // a message while it lasts (not merely unplugged or not chosen yet).
  if (CONSOLE_PROBLEMS[next.state]) M.post(CONSOLE_PROBLEMS[next.state], consoleLine(next), { about: 'Console', key: 'console', standing: true, action: GUIDE_ACTION });
  else M.drop('console');
  emit('console');
  // An install whose answer was lost, now settled: told once.
  if (next.state === 'ok' && next.settled) toast(settledText(next.settled), next.settled.result !== 'installed', 'Console');
  consoleStore.update(next);
}

// ---------------------------------------------------------------- the console's own files

// The console's own fonts and icons (assets in console-rules.json), for the
// preview only: kept in memory by console-assets.js, tied to the connection
// they were read on. They are never put in the theme, the draft, an export
// or a saved file, and never sent anywhere; they are dropped when the
// console goes away, is forgotten or is replaced.
const consoleStore = consoleAssetStore({ transport, wanted: (s) => wantedAssets(s), accept: (...a) => acceptAsset(...a), changed: () => emit('preview') });
export const consoleAssets = consoleStore.assets;

// The level of the preview's volume and brightness bars (60 %), as the
// frontend names its icons (common/ui/common.c, progress_glyph).
export const BAR_LEVEL = 2;

// What the preview needs: the system font in System font mode, the font
// of the passcode digits, and the two bar icons.
export function wantedAssets(s) {
  const want = ['font-default', `bar-volume-${BAR_LEVEL}`, `bar-bright-${BAR_LEVEL}`];
  if (s.font === '2') want.unshift('font-system');
  return want;
}

// A pulled file as the page accepts it, or an Error: a font as an own font
// is checked, an SVG is rebuilt as an own icon is; a PNG must be no larger
// than the screen by its header, and is kept redrawn at the size used.
export async function acceptAsset(name, kind, bytes) {
  try {
    if (name.startsWith('font-')) {
      fontInfo(bytes);
      return { kind, bytes };
    }
    if (bytes.length > MAX_ICON_BYTES) throw new Error('it is larger than an icon may be');
    if (kind === 'svg') {
      // Rebuilt as an icon of one's own is (svg-rebuild.js): only the
      // rebuilt form is kept and drawn.
      return { kind, svg: rebuildSvg(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).svg };
    }
    // A PNG: its size read from the header before anything is decoded
    // (console-assets.js pngIconFit), and kept at the size the preview uses.
    const fit = pngIconFit(bytes, SCREEN);
    if (fit instanceof Error) throw fit;
    const blob = new Blob([bytes], { type: 'image/png' });
    const img = fit.scaled ? await createImageBitmap(blob, { resizeWidth: fit.w, resizeHeight: fit.h, resizeQuality: 'high' }) : await createImageBitmap(blob);
    return { kind, img };
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

// What the frame needs from the console, or null when none is connected:
// its further settings, font mode and the files read from it.
export function consoleView(s = consoleState.status) {
  return consoleStore.view(s);
}

export function consoleLine(s = consoleState.status) {
  if (!transport.available) return transport.unavailableText;
  if (s.state === 'checking') return 'Checking the console…';
  if (s.connected) {
    const notes = [installingText(s), s.state === 'busy' || s.state === 'slow' ? STATE_TEXT[s.state] : ''].filter(Boolean);
    return `Connected over ${VIA} · ${s.active}${notes.length ? ` (${notes.join('; ')})` : ''}`;
  }
  return `${STATE_TEXT[s.state] || 'not connected'}${s.state === 'error' && s.message ? `: ${s.message}` : ''}`.replace(/^./, (c) => c.toUpperCase());
}

export async function consoleAction(fn) {
  if (consoleState.running) return;
  consoleState.running = true;
  emit('console');
  try {
    await fn();
  } catch (e) {
    fail(e, 'Console');
  } finally {
    consoleState.running = false;
    await checkConsole();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Sends from this page load form one chain for "Put back"; a reload starts a
// new one, so Put back never reaches past what was active when it started.
const PAGE_SESSION = Math.random().toString(36).slice(2, 12);

export async function capture(caption) {
  const blob = await transport.capture();
  if (consoleState.shot) URL.revokeObjectURL(consoleState.shot.url);
  consoleState.shot = { url: URL.createObjectURL(blob), caption: caption || 'Console screen' };
  emit('console');
}

// How a send ended, as the counting has it (counting.js): one of a fixed
// set of words, never an error's text.
const sendResult = (e) => (e && e.code === 'lost' ? 'lost' : e && e.code === 'installing' ? 'busy' : 'failed');

export async function sendToConsole() {
  let counted = false;
  const counted1 = (result) => {
    if (!counted) count('theme-sent', { transport: transport.kind, result });
    counted = true;
  };
  try {
    await sendTheme(counted1);
  } catch (e) {
    counted1(sendResult(e));
    throw e;
  }
}

async function sendTheme(done) {
  const name = slug(state.theme.name);
  toast(`Building and sending musth-${name}…`, false, 'Console');
  const zip = await buildArchive();
  try {
    await transport.send(name, zip, PAGE_SESSION);
  } catch (e) {
    if (e.code !== 'exists') throw e;
    // Someone's own theme under the same name: replace it only on a yes.
    const yes = await askDialog({
      title: `Replace ${e.folder} on the console?`,
      text: `The console already has a theme folder ${e.folder} that was not sent from here (another browser, the other way of sending, or by hand). Sending replaces it and it cannot be brought back.`,
      discard: 'Replace it',
    });
    if (!yes) {
      done('cancelled');
      toast(`Not sent; ${e.folder} stays as it was.`, false, 'Console');
      return;
    }
    await transport.send(name, zip, PAGE_SESSION, { replace: true });
  }
  done('ok');
  toast(`Installed and applied musth-${name}. Waiting for the menu to come back…`, false, 'Console');
  await sleep(10000);
  await capture(`Console: musth-${name}`);
  toast(`musth-${name} is active on the console.`, false, 'Console');
}

export async function putBack() {
  toast('Putting the previous theme back…', false, 'Console');
  let r;
  try {
    r = await transport.putBack();
  } catch (e) {
    count('put-back', { result: 'failed' });
    throw e;
  }
  count('put-back', { result: 'ok' });
  toast(`The console is back on “${r.active}”.`, false, 'Console');
}

// The console's own Glyph Sizes setting against this theme (console.js).
export function glyphOverrideText(s = consoleState.status, t = state.theme) {
  const o = (s && s.glyphOverrides) || {};
  return Object.keys(o).length ? glyphWarning(o, themeGlyphSizes(normalize(t))) : '';
}

// The browser's own device chooser, only from a click (Connect, or Choose
// another console): requestDevice is the first thing connect() does. A
// cancelled chooser is not an error.
const CONNECT_STATES = new Set(['no-device-chosen', 'no-device', 'several', 'no-interface']);

export async function connectConsole() {
  try {
    await transport.connect();
  } catch (e) {
    if (e && e.name === 'NotFoundError') {
      // The list was cancelled or had no console in it: the first time,
      // the guide is offered in place.
      guide.offer();
      return;
    }
    throw e;
  }
}

// A console the browser already allows, plugged in or out: the page looks
// at once instead of at the next check.
if (transport.kind === 'usb' && transport.available && globalThis.navigator && navigator.usb) {
  for (const type of ['connect', 'disconnect']) navigator.usb.addEventListener(type, () => !consoleState.running && checkConsole());
}

// Leaving mid-send is safe for the console (see adb-transport.js), but the
// theme would not be applied; the browser asks first.
addEventListener('beforeunload', (e) => {
  if (consoleState.running) e.preventDefault();
  // Changes the browser cannot keep would be lost with the page.
  if (state.storage === 'too-big' && hist.dirty) e.preventDefault();
});

// The USB grant belongs to the page's origin, which other pages may share
// wherever a copy is hosted. By default the page forgets the console
// when done with it; this keeps it, with what that means said plainly.
function rememberRow() {
  // A checkbox item of the console menu (reached by the arrows like the
  // other items; Space or Enter turns it on or off and leaves the menu open).
  const item = el('button', 'menu-item menu-check');
  item.type = 'button';
  item.setAttribute('role', 'menuitemcheckbox');
  const mark = el('span', 'menu-checkmark');
  mark.setAttribute('aria-hidden', 'true');
  item.append(mark, el('span', '', 'Remember this console in this browser'));
  const sync = () => item.setAttribute('aria-checked', String(Boolean(transport.remember)));
  item.addEventListener('click', () => {
    transport.remember = !transport.remember;
    sync();
  });
  sync();
  const note = el('div', 'menu-note', 'While remembered, other pages on this site (the same address before the first /) could reach the console without asking. Off: the console is forgotten when it is unplugged, when the page closes and after 10 minutes without console actions; Connect asks again next time.' + (transport.canForget ? '' : ` ${transport.forgetHelp}`));
  note.id = nextId('remember');
  note.setAttribute('role', 'none');
  item.setAttribute('aria-describedby', note.id);
  const wrap = el('div', 'menu-remember');
  wrap.setAttribute('role', 'none');
  wrap.append(item, note);
  return wrap;
}

export function removable(s = consoleState.status) {
  return (s.installed || []).filter((f) => f !== s.active);
}

// Removes one musth- folder sent from this machine (never the active one),
// named in the menu, so themes kept on purpose are not swept away.
export async function removeSent(folder) {
  await transport.remove(folder);
  toast(`Removed ${folder} from the console.`, false, 'Console');
}

// The console's state in a word or two, for the bar (the menu has the line).
const SHORT_STATE = {
  'no-webusb': 'no WebUSB', 'no-device-chosen': 'not chosen', 'other-tab': 'in another tab', claimed: 'held by adb', auth: 'asks for a key',
  stalled: 'not answering', 'no-interface': 'no adb', 'no-adb': 'no adb', 'no-device': 'not connected', several: 'several devices',
  unauthorized: 'not authorised', offline: 'offline', error: 'error', server: 'server not reachable',
};

// The console in the bar: a button with its state that opens the menu of
// its actions (with the full status line on top), and the main action,
// Send (or Connect while there is no console to send to).
export function consoleWidget() {
  const wrap = el('div', 'console top-group');
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', 'Console');
  const btn = el('button', 'menu-btn console-btn');
  btn.type = 'button';
  btn.dataset.popAnchor = '1';
  btn.setAttribute('aria-haspopup', 'true');
  btn.setAttribute('aria-expanded', 'false');
  const dot = el('span', 'dot');
  dot.setAttribute('aria-hidden', 'true');
  const label = el('span', 'console-label', 'Console');
  const text = el('span', 'console-text');
  btn.append(dot, label, text, glyph('chevron-down', 'menu-chevron'));
  const send = el('button', 'primary send-btn');
  // "Send" alone in a narrow window, beside the Console button.
  send.append(el('span', '', 'Send'), el('span', 'send-more', ' to console'));
  send.setAttribute('aria-label', 'Send to console');
  const connect = el('button', 'primary', 'Connect…');
  connect.title = 'Choose the console in the browser’s USB list. It is forgotten again when you are done, unless you choose to remember it (Console menu).';
  for (const b of [send, connect]) b.type = 'button';
  send.addEventListener('click', () => consoleAction(sendToConsole));
  connect.addEventListener('click', () => consoleAction(connectConsole));
  btn.addEventListener('click', () => {
    const s = consoleState.status;
    const line = consoleState.running ? 'Working…' : consoleLine(s);
    // With console actions it is a menu, named by the console's state (shown
    // on top); without them, a short note of why (a dialog, not a menu).
    const m = el('div', 'menu console-menu');
    const head = el('div', 'menu-status');
    const hd = el('span', `dot ${s.connected ? 'ok' : 'off'}`);
    hd.setAttribute('aria-hidden', 'true');
    head.append(hd, el('span', '', line));
    m.append(head);
    // The guide: first while there is no console, last once there is one.
    const guideItem = el('button', 'menu-item menu-guide', 'How to connect a console…');
    guideItem.type = 'button';
    guideItem.addEventListener('click', () => {
      closePop();
      openGuide(btn, 'console-menu');
    });
    if (!transport.available) {
      m.setAttribute('role', 'dialog');
      m.setAttribute('aria-label', 'Console');
      m.append(guideItem);
      popoverAt(btn, m);
      return;
    }
    guideItem.setAttribute('role', 'menuitem');
    m.setAttribute('role', 'menu');
    m.setAttribute('aria-label', `Console: ${line}`);
    head.setAttribute('aria-hidden', 'true');
    {
      const via = el('div', 'menu-via', `Through ${transport.kind === 'server' ? 'the local server' : transport.name}`);
      via.setAttribute('aria-hidden', 'true');
      m.append(via);
      if (!s.connected) m.append(guideItem);
      const items = [
        ['Capture console screen', () => consoleAction(() => capture()), s.connected],
        [s.previous ? `Put back “${s.previous.active}”` : 'Put back the theme from before', () => consoleAction(putBack), s.connected && Boolean(s.previous)],
        ...removable(s).map((f) => [`Remove ${f} from the console`, () => consoleAction(() => removeSent(f)), s.connected]),
        ...(transport.needsConnect ? [['Choose another console…', () => consoleAction(connectConsole), true], ['Forget this console now', () => consoleAction(() => transport.disconnect()), true]] : []),
        ['Check again', () => checkConsole(), true],
      ];
      for (const [itemLabel, fn, ok] of items) {
        const b = el('button', 'menu-item', itemLabel);
        b.type = 'button';
        b.setAttribute('role', 'menuitem');
        b.disabled = !ok || consoleState.running;
        b.addEventListener('click', () => {
          closePop(true);
          fn();
        });
        m.append(b);
      }
      if (s.connected) m.append(guideItem);
      if (transport.needsConnect) m.append(rememberRow());
    }
    menuAt(btn, m);
  });
  wrap.append(btn, send, connect);
  if (!transport.available) send.hidden = true;
  connect.hidden = true;
  let glyphSaid = '';
  const sync = () => {
    const s = consoleState.status;
    dot.className = `dot ${s.connected ? 'ok' : 'off'}`;
    const line = consoleState.running ? 'Working…' : consoleLine(s);
    // The bar shows a short state; the menu shows the whole line.
    text.textContent = !transport.available ? 'off' : consoleState.running ? 'working…' : s.connected ? (s.state === 'busy' || s.state === 'slow' ? `${s.active} (${s.state})` : s.active) : s.state === 'checking' ? 'checking…' : SHORT_STATE[s.state] || 'not connected';
    btn.title = `Console: ${line} (via ${transport.name}). Its actions are in this menu.`;
    btn.setAttribute('aria-label', `Console: ${line}`);
    // Never over an install still running on the console.
    const installing = s.installing !== null && s.installing !== undefined;
    send.disabled = !s.connected || consoleState.running || installing;
    send.title = installing ? 'An install is still running on the console; Send comes back when it has finished.' : '';
    // The console's own icon sizes against this theme: a warning in the
    // messages panel while they differ.
    const gw = s.connected ? glyphOverrideText(s) : '';
    if (gw !== glyphSaid) {
      glyphSaid = gw;
      if (gw) M.post('warning', gw, { about: 'Console', key: 'glyph', standing: true });
      else M.drop('glyph');
    }
    // Connect replaces Send while there is no console to send to.
    const ask = Boolean(transport.available && transport.needsConnect && CONNECT_STATES.has(s.state));
    connect.hidden = !ask;
    send.hidden = ask || !transport.available;
    connect.disabled = consoleState.running;
  };
  on((what) => (what === 'console' || what === 'theme') && sync());
  sync();
  return wrap;
}

// The messages panel's button: how many warnings and errors are unread.
// The panel lists every message, newest first, with its kind, what it is
// about and when; Clear empties it.
const KIND_ICON = { info: 'info-circle', warning: 'exclamation-triangle', error: 'x-circle' };
// Opens the messages panel (set by messagesButton).
export let openMessages = () => {};
const KIND_NAME = { info: 'Note', warning: 'Warning', error: 'Error' };
export function messagesButton() {
  const b = el('button', 'menu-btn messages-btn');
  b.type = 'button';
  b.dataset.popAnchor = '1';
  b.setAttribute('aria-haspopup', 'dialog');
  b.setAttribute('aria-expanded', 'false');
  const count = el('span', 'count');
  count.setAttribute('aria-hidden', 'true');
  b.append(glyph('bell'), el('span', 'messages-label', 'Messages'), count);
  let panel = null;
  let list = null;
  let clear = null;
  const row = (m) => {
    const li = el('li', `msg msg-${m.kind}`);
    li.dataset.kind = m.kind;
    const icon = glyph(KIND_ICON[m.kind], 'msg-icon');
    const body = el('div', 'msg-body');
    const t = el('p', 'msg-text');
    t.append(el('span', 'sr-only', `${KIND_NAME[m.kind]}: `), document.createTextNode(m.text));
    const meta = el('div', 'msg-meta');
    const time = el('time', '', M.clockTime(m.time));
    time.dateTime = m.time.toISOString();
    meta.append(el('span', 'msg-about', m.about), document.createTextNode(' · '), time);
    body.append(t, meta);
    if (m.action) {
      const a = el('button', 'mini', m.action.label);
      a.type = 'button';
      a.addEventListener('click', m.action.run);
      body.append(a);
    }
    li.append(icon, body);
    return li;
  };
  const fill = () => {
    if (!panel) return;
    const all = M.list();
    list.replaceChildren(...all.map(row));
    list.hidden = !all.length;
    panel.querySelector('.msg-empty').hidden = Boolean(all.length);
    clear.disabled = !all.length;
  };
  const sync = () => {
    const u = M.unread();
    count.textContent = u.count ? String(u.count) : '';
    count.hidden = !u.count;
    count.classList.toggle('has-errors', u.errors > 0);
    b.setAttribute('aria-label', u.count ? `Messages: ${u.count} unread ${u.count === 1 ? (u.errors ? 'error' : 'warning') : 'warnings and errors'}` : 'Messages');
    b.title = u.count ? `${u.count} unread: ${u.errors} ${u.errors === 1 ? 'error' : 'errors'}, ${u.count - u.errors} ${u.count - u.errors === 1 ? 'warning' : 'warnings'}` : 'Notes about the preview, warnings and errors';
    if (panel && panel.isConnected) {
      fill();
      M.markRead();
    }
  };
  M.subscribe(sync);
  openMessages = () => {
    if (!(panel && panel.isConnected)) b.click();
  };
  b.addEventListener('click', () => {
    if (panel && panel.isConnected) {
      closePop(true);
      return;
    }
    panel = el('section', 'messages');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Messages');
    const head = el('div', 'messages-head');
    clear = el('button', 'mini', 'Clear');
    clear.type = 'button';
    clear.addEventListener('click', () => {
      M.clear();
      b.focus();
      closePop();
    });
    const close = el('button', 'icon-btn', '');
    close.type = 'button';
    close.append(glyph('x-lg'));
    close.setAttribute('aria-label', 'Close the messages');
    close.addEventListener('click', () => closePop(true));
    head.append(el('h2', '', 'Messages'), clear, close);
    list = el('ol', 'msg-list');
    const empty = el('p', 'msg-empty', 'No messages. Notes about the preview, warnings and errors appear here, newest first.');
    panel.append(head, list, empty);
    const p = popoverAt(b, panel);
    p.classList.add('messages-pop');
    fill();
    M.markRead();
  });
  sync();
  return b;
}

setInterval(() => {
  if (transport.available && !document.hidden && !consoleState.running) checkConsole();
}, 15000);
document.addEventListener('visibilitychange', () => {
  if (transport.available && !document.hidden && !consoleState.running) checkConsole();
});

// ---------------------------------------------------------------- icon library

const SCREEN_NAMES = {
  muxlaunch: 'Main menu', muxconfig: 'Configuration', muxplore: 'Content list', muxhistory: 'History',
  muxcollect: 'Collections', muxapp: 'Applications', footer: 'Button hints', header: 'Header status',
  bar: 'Volume and brightness bar', muxtweakgen: 'General settings', muxtweakadv: 'Advanced settings',
  muxcustom: 'Customisation', muxtheme: 'Theme picker', muxconnect: 'Connectivity', muxnetwork: 'Wi-Fi network',
  muxpower: 'Power', muxstorage: 'Storage', muxbackup: 'Backup', muxinfo: 'Information', muxsysinfo: 'System details',
  muxretro: 'In-game menu', muxmedia: 'Media player', muxaccess: 'Profiles / accessibility',
  muxvisual: 'Interface options', muxactivity: 'Activity', muxsearch: 'Search', muxtask: 'Task toolkit',
  muxarchive: 'Archive manager', muxpicker: 'Package picker', muxtester: 'Input tester', section: 'Section markers',
};
const SHOWN = new Set(['muxlaunch', 'muxplore', 'footer', 'header', 'muxconfig']);

function tileColour(group, name) {
  const t = state.theme;
  if (group === 'footer') return SLOTS[`hint.${name}.glyph`] ? col(t, `hint.${name}.glyph`) : col(t, 'hint.glyph');
  if (group === 'header') return col(t, 'battery.normal');
  return col(t, 'listIcon.normal');
}

// Every icon a theme can supply, drawn in the theme's colours; click one to
// replace it with your own file.
export function iconLibrary() {
  const wrap = el('div', 'library');
  const head = el('div', 'library-head');
  const filter = el('input');
  filter.type = 'search';
  filter.placeholder = 'Filter icons by name or screen';
  filter.setAttribute('aria-label', 'Filter icons');
  const count = el('span', 'dim');
  head.append(filter, count);
  const body = el('div', 'library-body');
  const note = el('p', 'dim');
  wrap.append(head, body, note);
  const groups = new Map();
  const add = (g, n) => {
    if (!groups.has(g)) groups.set(g, new Set());
    groups.get(g).add(n);
  };
  for (const [g, names] of Object.entries(GLYPHS)) for (const [n] of names) add(g, n);
  for (const [g, icons] of Object.entries(ICONS)) for (const n of Object.keys(icons)) add(g, n);
  const order = [...groups.keys()].sort((a, b) => Number(SHOWN.has(b)) - Number(SHOWN.has(a)) || a.localeCompare(b));
  const tiles = [];
  for (const group of order) {
    const sec = el('section', 'lib-group');
    sec.append(el('h4', '', `${SCREEN_NAMES[group] || group} · ${group}`));
    const grid = el('div', 'lib-grid');
    for (const name of [...groups.get(group)].sort()) {
      const key = group === 'header' && name.startsWith('capacity_') ? 'header/battery' : `${group}/${name}`;
      const tile = el('div', 'lib-tile');
      tile.tabIndex = 0;
      tile.setAttribute('role', 'button');
      const c = el('canvas');
      c.width = 80;
      c.height = 80;
      const label = el('span', 'lib-name', name);
      const st = el('span', 'dim');
      const back = el('button', 'mini', 'Built-in');
      back.type = 'button';
      back.hidden = true;
      tile.append(c, label, st, back);
      tile.addEventListener('click', (e) => {
        if (e.target !== back) replaceIcon(key);
      });
      tile.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          replaceIcon(key);
        }
      });
      back.addEventListener('click', () => setCustomIcon(key, null));
      grid.append(tile);
      tiles.push({ key, group, name, tile, c, st, back, sec, text: `${group} ${name} ${SCREEN_NAMES[group] || ''}`.toLowerCase() });
    }
    sec.append(grid);
    body.append(sec);
  }
  const apply = () => {
    const q = filter.value.trim().toLowerCase();
    let n = 0;
    const vis = new Set();
    for (const t of tiles) {
      const ok = !q || t.text.includes(q);
      t.tile.hidden = !ok;
      if (ok) {
        n++;
        vis.add(t.sec);
      }
    }
    for (const t of tiles) t.sec.hidden = !vis.has(t.sec);
    count.textContent = `${n} of ${tiles.length} icons`;
  };
  filter.addEventListener('input', apply);
  apply();
  let sig = '';
  const paint = async () => {
    const t = state.theme;
    const now = JSON.stringify([t.colors, t.links, t.overrides, t.icons.tint, t.icons.stroke, t.icons.set, t.icons.buttons, Object.keys(t.icons.custom).map((k) => k + t.icons.custom[k].length)]);
    if (now === sig) return;
    sig = now;
    const setName = t.icons.set === 'bootstrap' ? 'Bootstrap Icons' : 'musth';
    note.textContent = `Click an icon to replace it with an SVG or PNG. The built-in ones are the theme’s icon set (${t.icons.set === 'bootstrap' ? 'Bootstrap Icons, MIT; the button marks, the Bluetooth rune and the battery levels between empty, half and full are drawn for musth on its shapes' : 'line icons drawn for musth'}); “system” ones come from the console unless you supply a file.`;
    const custom = await customIconMap(t);
    for (const e of tiles) {
      const ctx = e.c.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = col(t, 'screen.background');
      ctx.fillRect(0, 0, 80, 80);
      const colour = tileColour(e.group, e.name);
      const tint = t.icons.tint || e.group === 'header';
      const user = custom.get(e.key);
      const builtIn = builtInIcon(t.icons, e.group, e.name);
      if (user) {
        const iw = user.img.naturalWidth || 1;
        const ih = user.img.naturalHeight || 1;
        const s = Math.min(56 / iw, 56 / ih);
        const w = iw * s;
        const h = ih * s;
        if (tint) {
          const off = document.createElement('canvas');
          off.width = Math.ceil(w);
          off.height = Math.ceil(h);
          const o = off.getContext('2d');
          o.drawImage(user.img, 0, 0, off.width, off.height);
          o.globalCompositeOperation = 'source-in';
          o.fillStyle = colour;
          o.fillRect(0, 0, off.width, off.height);
          ctx.drawImage(off, 40 - w / 2, 40 - h / 2);
        } else ctx.drawImage(user.img, 40 - w / 2, 40 - h / 2, w, h);
        e.st.textContent = 'yours';
      } else if (builtIn) {
        // Bootstrap Icons at 4 px a unit, musth's at their usual 56.
        const px = builtIn.box === 16 ? 64 : 56;
        drawIcon(ctx, builtIn, (80 - px) / 2, (80 - px) / 2, px, tint ? colour : col(t, 'listIcon.normal'), t.icons.stroke);
        e.st.textContent = setName === 'musth' ? 'musth' : builtIn.drawn ? 'musth on Bootstrap' : 'Bootstrap';
      } else {
        ctx.strokeStyle = colour;
        ctx.globalAlpha = 0.5;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(14.5, 14.5, 51, 51);
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        ctx.fillStyle = colour;
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('system', 40, 44);
        e.st.textContent = 'system';
      }
      e.tile.classList.toggle('replaced', Boolean(user));
      e.back.hidden = !user;
      e.tile.title = `${e.key}: ${user ? 'your file' : builtIn ? (setName === 'musth' ? 'drawn by musth' : builtIn.drawn ? 'drawn for musth on a Bootstrap shape' : 'Bootstrap Icons') : "the console's system icon"}${e.key === 'header/battery' ? ' (all battery levels)' : ''}. Click to replace.`;
    }
  };
  return track(wrap, () => {
    paint().catch(fail);
  });
}

// ---------------------------------------------------------------- media

// An SVG icon of one's own is never used as it came: it is rebuilt from
// what the page understood of it (svg-rebuild.js), and only the rebuilt
// form is kept, drawn and exported. What it leaves out is said.
function sanitizeSvg(text) {
  let r;
  try {
    r = rebuildSvg(text);
  } catch (e) {
    if (e instanceof SvgRefused) throw new Error(`That SVG cannot be used: ${e.message}.`);
    throw e;
  }
  return { url: svgDataUrl(r.svg), removed: r.notes };
}

async function readIconFile(file) {
  if (file.size > 2 * 1024 * 1024) throw new Error('Icon files are limited to 2 MB.');
  const isSvg = /\.svg$/i.test(file.name) || file.type === 'image/svg+xml';
  let result;
  // An SVG is held to the icon limit before anything reads it.
  if (isSvg && file.size > MAX_ICON_BYTES) throw new Error('That SVG is too large; keep it under 256 KB.');
  if (isSvg) result = sanitizeSvg(await file.text());
  else {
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

// Crop an uploaded picture to 640x480 (cover) and keep it as a PNG data URL.
async function coverImage(file) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width = SCREEN.w;
  c.height = SCREEN.h;
  const ctx = c.getContext('2d');
  const s = Math.max(SCREEN.w / bmp.width, SCREEN.h / bmp.height);
  ctx.drawImage(bmp, (SCREEN.w - bmp.width * s) / 2, (SCREEN.h - bmp.height * s) / 2, bmp.width * s, bmp.height * s);
  return c.toDataURL('image/png');
}

// Encode canvas frames to H.264 with the browser's VideoEncoder, wrapped in
// an MP4 the console's FFmpeg-based player reads.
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

export function dataUrlBytes(url) {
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
    toast(`Video loaded (${codec}, ${Math.round(bytes.length / 1024)} KB).`);
    return bytesToDataUrl(bytes, 'video/mp4');
  }
  const images = files.filter((f) => f.type.startsWith('image/')).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (images.length < 2) throw new Error('Choose one MP4, or two or more pictures (they play in file-name order).');
  if (images.length > 360) throw new Error('At most 360 pictures (30 seconds).');
  toast(`Encoding ${images.length} pictures…`);
  const bitmaps = await Promise.all(images.map((f) => createImageBitmap(f)));
  const mp4 = await encodeFrames(bitmaps.length, 12, (ctx, i) => {
    const b = bitmaps[i];
    const s = Math.max(SCREEN.w / b.width, SCREEN.h / b.height);
    ctx.drawImage(b, (SCREEN.w - b.width * s) / 2, (SCREEN.h - b.height * s) / 2, b.width * s, b.height * s);
  });
  toast(`${images.length} pictures became a ${Math.round(mp4.length / 1024)} KB video.`);
  return bytesToDataUrl(mp4, 'video/mp4');
}

// ---------------------------------------------------------------- page bits

// Undo, redo and the builder's keys: 1-4 screens, 5 icons, arrows move the
// focus, Esc lets go of the part.
export function wireKeys({ onEscape, onIcons, onArrows }) {
  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest('input[type="text"], input[type="search"], select, textarea');
    const mod = e.metaKey || e.ctrlKey;
    const editingText = e.target.closest('input[type="text"], input[type="search"], textarea');
    if (mod && e.key.toLowerCase() === 'z' && !editingText) {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y' && !editingText) {
      e.preventDefault();
      redo();
      return;
    }
    if (typing || mod || e.altKey) return;
    const byKey = SCREENS.find(([, , k]) => k && k === e.key);
    if (byKey) setScreen(byKey[0]);
    else if (e.key === '5') onIcons();
    else if (e.key === 'Escape') {
      closePop();
      onEscape();
    } else if (e.key.startsWith('Arrow') && onArrows(e)) {
      if (navKey(e.key.slice(5).toLowerCase())) {
        e.preventDefault();
        return;
      }
      const grid = state.screen === 'main' && state.theme.launcher.layout === 'grid';
      const step = { ArrowUp: grid ? -4 : -1, ArrowDown: grid ? 4 : 1, ArrowLeft: -1, ArrowRight: 1 }[e.key];
      e.preventDefault();
      moveFocus(step);
    }
  });
}

export function historyButtons() {
  const wrap = el('div', 'history');
  const u = el('button', 'ghost history-btn');
  const r = el('button', 'ghost history-btn');
  u.append(glyph('arrow-counterclockwise'), el('span', '', 'Undo'));
  r.append(glyph('arrow-clockwise'), el('span', '', 'Redo'));
  u.type = r.type = 'button';
  u.title = 'Undo (⌘Z)';
  r.title = 'Redo (⇧⌘Z)';
  u.addEventListener('click', undo);
  r.addEventListener('click', redo);
  wrap.append(u, r);
  return track(wrap, () => {
    u.disabled = !canUndo();
    r.disabled = !canRedo();
  });
}

export function nameField() {
  const i = el('input', 'name');
  i.type = 'text';
  i.maxLength = 48;
  i.spellcheck = false;
  i.setAttribute('aria-label', 'Theme name');
  i.addEventListener('change', () => commit({ ...state.theme, name: i.value || 'Untitled' }));
  return track(i, () => {
    if (document.activeElement !== i) i.value = state.theme.name;
  });
}

export function frameThrottle(fn) {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      fn();
    });
  };
}

// ---------------------------------------------------------------- boot, charge, reboot and shutdown pictures

const BOOT_KIND_NAMES = {
  bootlogo: [['console', 'The console\'s own'], ['drawn', 'Drawn by musth'], ['image', 'Your picture']],
  charge: [['console', 'Same as the boot logo'], ['drawn', 'Drawn by musth'], ['image', 'Your picture']],
  reboot: [['console', 'The console\'s own'], ['drawn', 'Drawn by musth'], ['image', 'Your picture']],
  shutdown: [['console', 'The console\'s own'], ['drawn', 'Drawn by musth'], ['image', 'Your picture']],
};
const BOOT_FILES = {
  bootlogo: 'image/bootlogo.png and bootlogo.json; the console turns them into bootlogo.bmp on its boot partition',
  charge: 'image/charge.png and charge.json; the console turns them into bat/battery_charge.bmp on its boot partition',
  reboot: 'image/reboot.png and reboot.json, shown by the console\'s splash program when it restarts',
  shutdown: 'image/shutdown.png and shutdown.json, shown by the console\'s splash program when it switches off',
};

// When the boot logo and charge picture reach the console's boot partition
// (internal mux/quit.sh, package/theme.sh): the page never writes there.
export const BOOT_PARTITION_LINE = 'It takes effect when the theme is chosen in Theme Picker on the console and the console is then shut down or restarted from its menu, or when the archive is installed on the console; Send to console and Put back leave the boot partition alone.';

// One picture: the console's own, drawn by musth or your own, and for the
// boot logo and charge picture the line that they show before the system.
function bootSlotRow(role, withShow = false) {
  const r = SPLASH_ROLES[role];
  const row = el('div', 'wall-slot');
  const head = el('div', 'ctl');
  const lab = iconLabel(el('label', 'ctl-label', r.label), ICON.picture);
  lab.title = `Written as ${BOOT_FILES[role]}`;
  const box = el('div', 'ctl-input');
  const kind = el('select');
  kind.setAttribute('aria-label', `${r.label} picture`);
  for (const [v, n] of BOOT_KIND_NAMES[role]) kind.append(new Option(n, v));
  kind.addEventListener('change', async () => {
    const v = kind.value;
    if (v === 'image' && !state.theme.boot[role].image) {
      if (!(await chooseBootPicture(role))) kind.value = state.theme.boot[role].kind;
      return;
    }
    write(`boot.${role}.kind`, v);
  });
  const pick = el('button', 'mini', 'Choose picture…');
  pick.type = 'button';
  pick.addEventListener('click', () => chooseBootPicture(role));
  box.append(kind, pick);
  if (withShow) {
    const show = el('button', 'mini', 'Show');
    show.type = 'button';
    show.title = `Show the ${r.label.toLowerCase()} in the preview`;
    show.addEventListener('click', () => setOverlay(Object.keys(SPLASH_OVERLAYS).find((o) => SPLASH_OVERLAYS[o] === role)));
    box.append(show);
  }
  head.append(lab, box);
  row.append(head);
  if (role === 'bootlogo' || role === 'charge') {
    row.append(el('div', 'ctl-warn', `${role === 'bootlogo' ? 'Shown before the system starts' : 'Shown by the bootloader, before the system starts'}. ${BOOT_PARTITION_LINE}`));
  }
  // theme.sh looks in <theme>/<width>x<height>/image first and then in
  // <theme>/image, which musth does not write.
  row.append(el('div', 'ctl-note', 'Written for 640×480 screens only; on other screen sizes the console shows its own.'));
  return track(row, () => {
    const b = state.theme.boot[role];
    kind.value = b.kind;
    pick.hidden = b.kind !== 'image';
    row.classList.toggle('changed', b.kind !== 'console');
  });
}

async function chooseBootPicture(role) {
  const [file] = await pickFiles('image/png,image/jpeg,image/webp');
  if (!file) return false;
  try {
    // Always drawn again into a 640x480 PNG here (screenPicture), and again
    // at export: the console only gets pictures this page encoded.
    const { url, note } = await screenPicture(file);
    const next = copy(state.theme);
    next.boot[role].image = url;
    next.boot[role].kind = 'image';
    commit(next);
    toast(`${SPLASH_ROLES[role].label}: your picture is used${note}.`);
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

// ---------------------------------------------------------------- your font

function fontOwnRow(text, note) {
  const wrap = el('div', 'ctl-block');
  const row = el('div', 'ctl');
  const lab = iconLabel(el('span', 'ctl-label', text), ICON.fontFile);
  if (note) lab.append(noteMark(note));
  const box = el('div', 'ctl-input');
  const info = el('span', 'sound-info');
  const pick = el('button', 'mini', 'Your font…');
  pick.type = 'button';
  pick.addEventListener('click', chooseFont);
  const del = el('button', 'mini', '✕');
  del.type = 'button';
  del.title = 'Remove your font';
  del.setAttribute('aria-label', 'Remove your font');
  del.addEventListener('click', () => {
    const next = copy(state.theme);
    next.font.own = '';
    commit(next);
  });
  box.append(info, pick, del);
  row.append(lab, box);
  const lic = el('div', 'ctl-note', 'The licence of a font you upload is your own business: musth does not bundle it, and credits.txt names it as yours.');
  const setting = el('div', 'ctl-note', 'The console shows a theme font only when its Font Picker (Configuration › Customisation) is set to Theme.');
  const chip = el('div', 'ctl-warn', 'The connected console\'s Font Picker is not set to Theme now, so it shows its own font.');
  wrap.append(row, lic, setting, chip);
  return track(wrap, () => {
    const url = state.theme.font.own;
    const r = url ? ownFontInfo(url) : null;
    info.textContent = r && !(r instanceof Error) ? `${r.family} (${r.kind}, ${r.glyphs} glyphs, ${Math.round(url.length * 0.75 / 1024)} KB)` : 'none';
    del.disabled = !url;
    const s = consoleState.status;
    chip.hidden = !(s && s.connected && s.font !== undefined && String(s.font) !== '1');
  });
}

async function chooseFont() {
  const [file] = await pickFiles('font/ttf,font/otf,.ttf,.otf');
  if (!file) return;
  try {
    if (file.size > MAX_FONT_BYTES) throw new Error(`${file.name} is too large: fonts are limited to ${MAX_FONT_BYTES / 1048576} MB.`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const otf = String.fromCharCode(...bytes.subarray(0, 4)) === 'OTTO';
    const url = `data:font/${otf ? 'otf' : 'ttf'};base64,${bytesBase64(bytes)}`;
    const r = ownFontInfo(url);
    if (r instanceof Error) throw new Error(`${file.name} cannot be used: ${r.message}.`);
    // The browser must be able to draw it too.
    await loadOwnFont(url).catch(() => {
      throw new Error(`${file.name} cannot be used: the browser cannot read it as a font.`);
    });
    const next = copy(state.theme);
    next.font.own = url;
    // Picked here, so a reload in this tab does not ask about it.
    const store = tabStorage();
    if (store) rememberFontAnswer(store, await fontHash(bytes), true);
    next.font.id = 'own';
    commit(next);
    toast(`Your font ${r.family} is the theme font now.`);
  } catch (e) {
    fail(e);
  }
}

export function bytesBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
