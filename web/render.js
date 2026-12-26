// Canvas preview of a theme at 640x480, drawn from the same layout numbers
// the exporter writes (scheme.js layout()). Approximates what the muOS
// 2606.0 frontend draws for the main menu, a content list and a settings list.

import { builtInIcon, iconSvg, filledSvg } from './icons.js';
import { layout, SCREEN, motionOn, col, effectiveWall, slotOfScreen, PANEL_DEFAULT_SIZE, COUNTER_SEPARATOR, iniRead } from './scheme.js';
import { paintMotion } from './motion.js';
import { sceneOps, templateLayers, MENU_ITEMS, decorOps, splashOps } from './scene.js';
import { Painter, rgbOf } from './exact/painter.js';
import { screenGradient } from './exact/raster.js';
import { tinyTtf } from './exact/stbtt.js';
import { cps, widthOf, dotted, lines as wrapCps, layoutLabel } from './exact/txt.js';
import { scaleEm } from './ttf.js';
import { keep } from './exact/cache.js';
import { redraw, OutOfTime } from './exact/deadline.js';
import { renderSvg, svgTargetSize, svgSize } from './exact/plutovg.js';
import { PREVIEW_FOLDERS, gridCells, pictureFor } from './tiles.js';

export const SCREENS = ['main', 'content', 'apps', 'settings', 'info'];
export { Painter };

// Clickable areas of the last drawn screen, for the quick editor. Each entry
// is { id, x, y, w, h, ...details }; later entries sit on top.
let regions = null;
function hit(id, x, y, w, h, extra = {}) {
  if (regions) regions.push({ id, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), ...extra });
}

const MAIN_ITEMS = [
  ['explore', 'Explore Content', 'Content'],
  ['collection', 'Collection', 'Collection'],
  ['history', 'History', 'History'],
  ['apps', 'Applications', 'Apps'],
  ['info', 'Information', 'Info'],
  ['config', 'Configuration', 'Config'],
  ['reboot', 'Reboot', 'Reboot'],
  ['shutdown', 'Shutdown', 'Shutdown'],
];

const SETTINGS_ITEMS = [
  ['general', 'General'],
  ['custom', 'Customisation'],
  ['connect', 'Connectivity'],
  ['access', 'Profiles'],
  ['core', 'Cores'],
  ['power', 'Power'],
  ['storage', 'Storage'],
  ['backup', 'Backup'],
];

// Applications and Information, as lists; the console draws its own icons
// for these, so the preview leaves them out.
const APPS_ITEMS = [
  ['app', 'Archive Tool'],
  ['app', 'Clock'],
  ['app', 'File Browser'],
  ['app', 'Media Player'],
  ['app', 'Notes'],
  ['app', 'Retro Shell'],
  ['app', 'Task Runner'],
];
// Information is a fixed menu: the 2606.0 frontend's items in its order
// (module/ui/ui_muxshare.h INFO_ELEMENTS) with their English labels
// (common/display/language.c, muxinfo).
export const INFO_ITEMS = [
  ['info', 'Community News'],
  ['info', 'Activity Tracker'],
  ['info', 'Screenshots'],
  ['info', 'Storage Space'],
  ['info', 'Input Tester'],
  ['info', 'Device Details'],
  ['info', 'Supporters and Credits'],
  ['info', 'Reload Frontend'],
  ['info', 'Third Party'],
];

// Invented titles; no real games. In the order the console lists a folder
// of files with these names (alphabetical).
const CONTENT_ITEMS = [
  ['rom', 'Amber Harbour'],
  ['rom', 'Aster Field'],
  ['rom', 'Brick Garden'],
  ['rom', 'Cloud Atlas Run'],
  ['rom', 'Delta Orchard and the Long Road to the Lighthouse'],
  ['rom', 'Echo Valley'],
  ['rom', 'Fern and Frost'],
  ['rom', 'Granite Pass'],
  ['rom', 'Harbour Lights'],
  ['rom', 'Iron Meadow'],
  ['rom', 'Juniper Line'],
  ['rom', 'Kestrel Bay'],
  ['rom', 'Lantern Road'],
  ['rom', 'Marble Coast'],
  ['rom', 'Nettle Hill'],
  ['rom', 'Oak and Ash'],
  ['rom', 'Pine Signal'],
  ['rom', 'Quarry Lights'],
];

// Footer hints as 2606.0 shows them on these screens.
const HINTS = {
  main: [['a', 'Select']],
  content: [['a', 'Open'], ['b', 'Back'], ['x', 'Options'], ['y', 'Collect'], ['menu', 'More']],
  settings: [['a', 'Select'], ['b', 'Back'], ['x', 'Advanced']],
  apps: [['a', 'Launch'], ['b', 'Back']],
  info: [['a', 'Select'], ['b', 'Back']],
  passcode: [['a', 'Check'], ['b', 'Back']],
  search: [['a', 'Select'], ['b', 'Back'], ['x', 'Clear']],
};

// Header titles: the frontend's module titles (common/display/language.c);
// Explore's is "Explore" (muxplore.title), not the main menu item's text.
export const TITLES = { main: 'Main Menu', content: 'Explore', apps: 'Applications', settings: 'Configuration', info: 'Information', passcode: 'Passcode', search: 'Search Content' };

// `t`: the theme, whose content grid makes Explore show its top level of
// system folders (PREVIEW_FOLDERS) instead of a folder of games, unless
// `games` asks for a folder of games (which stays a list on the console
// unless its Content Grid Mode is on).
export function itemCount(screen, t = null, games = false) {
  if (screen === 'passcode') return 6;
  if (screen === 'content' && contentGridOn(t, 'content', games)) return PREVIEW_FOLDERS.length;
  return { main: MAIN_ITEMS, settings: SETTINGS_ITEMS, apps: APPS_ITEMS, info: INFO_ITEMS }[screen]?.length ?? CONTENT_ITEMS.length;
}

// The grid a preview screen is drawn as, for moving its focus: { cols,
// rows, n, type } (type: [grid] NAVIGATION_TYPE), or null for a list.
export function previewGrid(t, screen, games = false) {
  if (!contentGridOn(t, screen, games)) return null;
  const g = layout(t).cgrid;
  return { cols: g.cols, rows: g.rows, n: itemCount(screen, t, games), type: g.nav };
}

// Whether a screen of the preview is drawn as the content grid: Explore
// whenever the theme has one (the preview shows the top level, which holds
// only folders), Applications with the labels layout when it is asked for
// there too (muxapp.c is a grid whenever the theme's grid is on).
export function contentGridOn(t, screen = 'content', games = false) {
  const g = t && t.contentGrid;
  if (!g || g.layout === 'list') return false;
  return (screen === 'content' && !games) || (screen === 'apps' && g.layout === 'labels' && g.apps);
}

// Vertical font metrics from the TTF 'hhea' and 'head' tables, so text sits
// where LVGL's tiny_ttf puts it (line height = ascent - descent + lineGap).
// Whatever a font says, the preview gets usable numbers: a font whose head or
// hhea is missing, cut short or absurd is drawn with ordinary metrics.
const PLAIN_METRICS = { upm: 1000, asc: 800, desc: -200, gap: 0 };
export function fontMetrics(bytes) {
  try {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = v.getUint16(4);
    const tables = {};
    for (let i = 0; i < n; i++) {
      const o = 12 + i * 16;
      const tag = String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
      tables[tag] = { at: v.getUint32(o + 8), len: v.getUint32(o + 12) };
    }
    if (!tables.head || !tables.hhea || tables.head.len < 54 || tables.hhea.len < 36) return PLAIN_METRICS;
    const upm = v.getUint16(tables.head.at + 18);
    const asc = v.getInt16(tables.hhea.at + 4);
    const desc = v.getInt16(tables.hhea.at + 6);
    const gap = v.getInt16(tables.hhea.at + 8);
    const perEm = (asc - desc + Math.max(0, gap)) / upm;
    if (upm < 16 || asc <= desc || !(perEm >= 0.5 && perEm <= 4)) return PLAIN_METRICS;
    return { upm, asc, desc, gap };
  } catch {
    return PLAIN_METRICS;
  }
}

// tiny_ttf: line_height = scale * (asc - desc + gap), base_line = scale *
// (gap - desc), both truncated; the baseline sits base_line above the bottom.
// The line box is kept between 1 px and four times the text size whatever
// the metrics say, so a text canvas never grows past a few hundred pixels.
// Where LVGL puts a child centred in its parent (lv_obj_pos.c, LV_ALIGN_CENTER,
// LEFT_MID, TOP_MID ...): half the parent minus half the child, each halved
// with C's integer division. An odd child in an even parent sits 1 px further
// right or down than floor((parent - child) / 2) would put it.
export function lvCentre(parent, child) {
  return Math.trunc(parent / 2) - Math.trunc(child / 2);
}

// How far the console puts a line of lineH, centred by LVGL in a box of h
// (a list row's label, LEFT_MID; the launcher's name label), below where
// label() alone, which centres with floor, would put it: 0 or 1.
export function lvShift(h, lineH) {
  return lvCentre(h, lineH) - Math.floor((h - lineH) / 2);
}

// Where a launcher cell's image goes in a cell at (x, y): centred by LVGL, or
// TOP_MID below the border and CELL_IMAGE_PADDING_TOP when labels sit below.
export function cellIconAt(g, x, y) {
  return { x: x + lvCentre(g.cell, g.iconPx), y: g.labelsBelow ? y + g.border + g.imagePadTop : y + lvCentre(g.cell, g.iconPx) };
}

export function lineBox(m, size) {
  const s = size / m.upm;
  const height = Math.max(1, Math.min(4 * size, Math.floor(s * (m.asc - m.desc + m.gap)) || 1));
  const base = Math.max(0, Math.min(height, Math.floor(s * (m.gap - m.desc)) || 0));
  return { height, ascent: height - base };
}

function alpha(a) {
  return Math.max(0, Math.min(255, a)) / 255;
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, rr);
}

// `color2` makes it a top-to-bottom gradient (LV_GRAD_DIR_VER).
// Where LVGL puts an object aligned to the middle of its parent: half the
// parent minus half the object, each halved on its own (lv_obj_align_to).
function mid(parent, size) {
  return Math.trunc(parent / 2) - Math.trunc(size / 2);
}

function fillBox(ctx, x, y, w, h, r, color, a, color2 = color) {
  if (a <= 0) return;
  ctx.rect(x, y, w, h, r, color, a, color2);
}

// LVGL border on chosen sides, drawn inside the box and clipped to its radius.
function borderBox(ctx, x, y, w, h, r, side, width, color, a = 255) {
  if (side === 'none' || width <= 0) return;
  ctx.border(x, y, w, h, r, side === 'frame' ? 'full' : side, width, color, a);
}

// A short stable name for an object (icon parts, a picture), so what the
// canvas fallback drew for it can be reused (Painter.approx keys).
const ids = new WeakMap();
let nextId = 0;
function idOf(o) {
  if (!o || typeof o !== 'object') return String(o);
  let v = ids.get(o);
  if (v === undefined) ids.set(o, (v = ++nextId));
  return v;
}

const pathCache = new Map();
function path2d(d) {
  let p = pathCache.get(d);
  if (!p) {
    p = new Path2D(d);
    keep(pathCache, d, p, 512);
  }
  return p;
}

// An SVG drawn the console's way (plutosvg, web/exact/plutovg.js) at w x h,
// kept for the next frame; null when it uses what the port does not draw.
// LATE when the redraw ran out of time (exact/deadline.js) before the icon
// was drawn: the browser draws it in that frame, and the next frame tries
// again.
const svgPixelCache = new Map();
const LATE = Symbol('late');
function svgPixels(ctx, text, w, h) {
  const key = `${w}x${h}|${text}`;
  let px = svgPixelCache.get(key);
  if (px === undefined) {
    try {
      px = renderSvg(text, w, h);
    } catch (e) {
      if (!(e instanceof OutOfTime)) throw e;
      note(ctx, 'This frame ran out of time, so some icons are drawn by the browser until the next one.');
      if (iconEnv) iconEnv.animating = true;
      return LATE;
    }
    keep(svgPixelCache, key, px, 600);
  }
  return px;
}

// A built-in icon at (x, y), `size` square: `icon` is { box, parts, filled }
// (icons.js builtInIcon) or a musth line icon's parts. In the frame it is
// the SVG the export writes (filledSvg or iconSvg), rendered the console's
// way: white and recoloured with `color` as LVGL recolours a glyph, or
// (baked: true) in `color` itself, as exported with tinting off. On a plain
// canvas (the icon library) the browser draws the paths.
export function drawIcon(ctx, icon, x, y, size, color, stroke, baked = false) {
  if (!icon) return;
  if (ctx instanceof Painter) {
    const s = Math.max(1, Math.round(size));
    const c = baked ? color : '#ffffff';
    const text = !Array.isArray(icon) && icon.filled ? filledSvg(icon, c) : iconSvg(Array.isArray(icon) ? icon : icon.parts, stroke, c);
    const px = svgPixels(ctx, text, s, s);
    if (px === LATE) ctx.approx({ x, y, w: size, h: size }, (c) => drawIcon(c, icon, x, y, size, color, stroke));
    else if (px) ctx.pixels(px, Math.round(x), Math.round(y), baked ? null : color);
    return;
  }
  const box = Array.isArray(icon) ? 24 : icon.box;
  const parts = Array.isArray(icon) ? icon : icon.parts;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / box, size / box);
  if (!Array.isArray(icon) && icon.filled) {
    if (icon.shift) ctx.translate(icon.shift[0], icon.shift[1]);
    ctx.fillStyle = color;
    for (const part of parts) ctx.fill(path2d(part.d), part.rule === 'evenodd' ? 'evenodd' : 'nonzero');
    ctx.restore();
    return;
  }
  ctx.lineWidth = stroke;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  for (const part of parts) {
    const p = path2d(part.d);
    if (part.fill) ctx.fill(p);
    if (part.stroke !== false) ctx.stroke(p);
  }
  ctx.restore();
}

function svgText(url) {
  try {
    const b64 = url.slice(url.indexOf(',') + 1);
    return typeof atob === 'function' ? new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))) : Buffer.from(b64, 'base64').toString('utf8');
  } catch {
    return null;
  }
}

// The icon the console will show for group/name: a user image if one was
// set, else the built-in line icon. `slot` is the box the console uses for
// SVG; a PNG in the footer or header is scaled to `pngSlot` instead
// (glyph_explicit_px in common/ui/glyph.c).
let iconEnv = null;
let tintCanvas = null;
// `plain` is the colour of a built-in icon when tinting is off.
function drawGlyph(ctx, t, group, name, x, y, slot, colour, pngSlot = slot, plain = colour, focused = false) {
  // Every battery level is one replaceable icon; Bluetooth and Wi-Fi are their own.
  const key = group === 'header' && name.startsWith('capacity_') ? 'header/battery' : `${group}/${name}`;
  const user = iconEnv && iconEnv.customIcons && iconEnv.customIcons.get(key);
  const tint = t.icons.tint || group === 'header';
  if (!user) {
    drawIcon(ctx, builtInIcon(t.icons, group, name, focused), x, y, slot, tint ? colour : plain, t.icons.stroke, !tint);
    return;
  }
  if (user.kind === 'svg' && user.url) {
    // An SVG of the user's own: rendered at the size the frontend gives it,
    // the longest side fitted to the box, centred in it.
    const text = svgText(user.url);
    const native = text && svgSize(text);
    if (native) {
      const [w, h] = svgTargetSize(Math.trunc(native[0]), Math.trunc(native[1]), Math.round(slot));
      const px = svgPixels(ctx, text, w, h);
      if (px && px !== LATE) {
        ctx.pixels(px, Math.round(x + slot / 2 - w / 2), Math.round(y + slot / 2 - h / 2), tint ? colour : null);
        return;
      }
      if (px !== LATE) note(ctx, 'One of your SVG icons uses features the preview does not draw the console’s way, or takes too much work to draw; the browser draws it.');
    } else note(ctx, 'One of your SVG icons uses features the preview does not draw the console’s way; the browser draws it.');
  } else note(ctx, 'Your PNG icons are drawn by the browser for now, not yet the console’s way.');
  const size = user.kind === 'png' ? pngSlot : slot;
  const cx = x + slot / 2;
  const cy = y + slot / 2;
  const iw = user.img.naturalWidth || user.img.width || 1;
  const ih = user.img.naturalHeight || user.img.height || 1;
  const s = Math.min(size / iw, size / ih);
  const w = Math.max(1, Math.round(iw * s));
  const h = Math.max(1, Math.round(ih * s));
  const box = { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h };
  if (!tint) {
    ctx.approx(box, (c) => c.drawImage(user.img, box.x, box.y, w, h), `img:${idOf(user.img)}`);
    return;
  }
  // LVGL recolouring at full strength keeps only the picture's alpha.
  if (!tintCanvas) tintCanvas = document.createElement('canvas');
  tintCanvas.width = w;
  tintCanvas.height = h;
  const tc = tintCanvas.getContext('2d');
  tc.clearRect(0, 0, w, h);
  tc.drawImage(user.img, 0, 0, w, h);
  tc.globalCompositeOperation = 'source-in';
  tc.fillStyle = colour;
  tc.fillRect(0, 0, w, h);
  tc.globalCompositeOperation = 'source-over';
  ctx.approx(box, (c) => c.drawImage(tintCanvas, box.x, box.y), `tint:${idOf(user.img)}:${colour}`);
}

// ---------------------------------------------------------------- text

// The font the console draws `size` px text with (web/exact/stbtt.js): the
// theme font, or for list text (panel: true) the em-scaled copy the export
// writes, at the size the frontend gives the panel section.
const fontCache = new WeakMap();
// A font that has spent this long rasterising at one size, or that ran a
// redraw out of its time (exact/deadline.js) after SLOW_MS of its own, is
// drawn by the browser from then on in a stand-in font, at every size, with
// a note, so a hostile font cannot hold the page.
const FONT_TIME_MS = 2000;
const SLOW_MS = 500;
const FONT_SIZES_KEPT = 24;
const slowFonts = new WeakSet();
function consoleFont(env, size, panel = false) {
  const bytes = env.fontBytes;
  if (slowFonts.has(bytes)) {
    env.fontSlow = true;
    return null;
  }
  // The console's own system font has no em-scaled copy: every section,
  // list text included, is loaded at its own size (font.c load_font_section).
  if (env.plainPanel) panel = false;
  let per = fontCache.get(bytes);
  if (!per) fontCache.set(bytes, (per = new Map()));
  const key = `${panel ? 'p' : 'd'}${size}`;
  let f = per.get(key);
  if (f && (f.spentMs > FONT_TIME_MS || (f.outOfTime && f.spentMs > SLOW_MS))) {
    slowFonts.add(bytes);
    env.fontSlow = true;
    return null;
  }
  if (f) f.outOfTime = false;
  if (f === undefined) {
    if (per.size >= FONT_SIZES_KEPT) per.delete(per.keys().next().value);
    try {
      const src = panel && size !== PANEL_DEFAULT_SIZE ? scaleEm(bytes, PANEL_DEFAULT_SIZE / size) : bytes;
      f = tinyTtf(src, panel ? PANEL_DEFAULT_SIZE : size);
    } catch {
      f = null; // a font stb_truetype would refuse: see label()
    }
    per.set(key, f);
  }
  return f;
}

// The line height LVGL lays a label out with (the browser's metrics for a
// font the port does not read).
// Where LVGL's flex layout puts an item centred on the cross axis of its
// track (lv_flex.c): the track's size rounded up to even, less the item's,
// halved toward zero. An odd track puts an even item half a pixel lower
// than plain halving would.
function flexCentre(track, item) {
  return Math.trunc((((track + 1) & ~1) - item) / 2);
}

function lineHeightOf(env, size, panel = false) {
  const f = consoleFont(env, size, panel);
  return f ? f.lineHeight : lineBox(env.metrics, size).height;
}

// Notes for the page about what this frame could not draw the console's way.
function note(ctx, text) {
  if (ctx.notes) ctx.notes.add(text);
}

// A label the port cannot draw: the browser's text, said so on the page.
// A font too slow to draw is not handed to the browser either (it can be
// as slow there): its text is shown in the browser's sans-serif.
const browserFont = (env, size) => (env.fontSlow ? `${size}px sans-serif` : `${size}px "${env.family}"`);
function browserLabel(ctx, env, text, size, x, top, h, color, align, maxW) {
  note(ctx, env.fontSlow ? 'This font takes too long to draw, so its text is shown in a stand-in font.' : 'Text in this font is drawn by the browser, not yet the console’s way.');
  const box = lineBox(env.metrics, size);
  ctx.approx({ x: Number.isFinite(maxW) && align !== 'left' ? x - maxW : x - (align === 'left' ? 0 : SCREEN.w), y: top - 8, w: Number.isFinite(maxW) ? maxW * 2 : SCREEN.w * 2, h: h + 16 }, (c) => {
    c.font = browserFont(env, size);
    c.fillStyle = color;
    c.textAlign = align === 'center' ? 'center' : align === 'right' ? 'right' : 'left';
    c.textBaseline = 'alphabetic';
    c.fillText(text, x, top + Math.floor((h - box.height) / 2) + box.ascent - 1, Number.isFinite(maxW) ? maxW : undefined);
  });
}

// An LVGL label, one line tall, centred in [top, top + h]: its pen starts
// where lv_draw_label starts it. x is the left edge ('left'), the right
// edge ('right') or the centre ('center') of a box maxW wide; a text wider
// than its box is cut with dots as LV_LABEL_LONG_DOT cuts it. Without a box
// the label is as wide as its text.
function label(ctx, env, text, size, x, top, h, color, align = 'left', maxW = Infinity, panel = false) {
  const font = consoleFont(env, size, panel);
  if (!font) return browserLabel(ctx, env, text, size, x, top, h, color, align, maxW);
  if (font.skipped) note(ctx, 'Some letters of this font are too large for the console’s glyph cache: the console leaves them out, and so does the preview.');
  heavyNote(ctx, font);
  if (cps(text).some((c) => c >= 0x20 && c !== 0xf8ff && c !== 0x200c && !font.glyph(c))) note(ctx, 'This font lacks some letters of the text; the console takes them from its own fonts, which the preview leaves out.');
  if (env.fontOwn && font.info.gsub) note(ctx, `${env.plainPanel ? 'The console’s system font' : 'Your font'} may change letters and their spacing on the console (it shapes text with ligatures, alternates and kerning); the preview shows them unchanged.`);
  const tw = widthOf(font, cps(text));
  // A list row's label is aligned to the middle of the row (mid()); the
  // others measured on the console sit at the floor of the halved space.
  const py = top + (panel ? mid(h, font.lineHeight) : Math.floor((h - font.lineHeight) / 2));
  let x1, W;
  if (Number.isFinite(maxW)) {
    W = Math.round(maxW);
    x1 = Math.round(align === 'left' ? x : align === 'right' ? x - maxW : x - maxW / 2);
  } else {
    W = tw;
    x1 = align === 'left' ? Math.round(x) : align === 'right' ? Math.round(x - tw) : Math.floor(x - tw / 2);
  }
  const shown = tw > W ? dotted(font, text, W, font.lineHeight, 0, 0, align).text : text;
  const [line] = layoutLabel(font, shown, x1, py, W, { align, wrap: false });
  ctx.save();
  if (Number.isFinite(maxW)) ctx.clipRect(x1, top, W, h);
  if (line) ctx.text(font, line.text, line.x, line.y, color);
  ctx.restore();
  timeNote(ctx, env, font);
}

// Letters past the rasteriser's work limit (stbtt.js GLYPH_WORK) are left
// out; letters a redraw had no time left for are drawn by the next one.
function heavyNote(ctx, font) {
  if (font.heavy) note(ctx, 'Some letters of this font take far too much work to draw: the preview leaves them out.');
}
function timeNote(ctx, env, font) {
  if (!font.outOfTime) return;
  note(ctx, 'This frame ran out of time, so some letters are missing until the next one.');
  env.animating = true;
}

// LV_LABEL_LONG_WRAP: the text breaks onto further lines (LVGL's rules),
// centred in the row and cut off by it.
function wrapLabel(ctx, env, text, size, x, top, h, color, maxW, panel = false) {
  const font = consoleFont(env, size, panel);
  if (!font) return browserLabel(ctx, env, text, size, x, top, h, color, 'left', maxW);
  const ls = layoutLabel(font, text, Math.round(x), 0, Math.round(maxW), { wrap: true });
  const y0 = top + Math.floor((h - ls.length * font.lineHeight) / 2);
  ctx.save();
  ctx.clipRect(x, top, maxW + 8, h);
  for (const l of ls) ctx.text(font, l.text, l.x, y0 + l.y, color);
  ctx.restore();
  heavyNote(ctx, font);
  timeNote(ctx, env, font);
}

// lv_txt_get_width: the width LVGL lays the text out with.
function textWidth(ctx, env, text, size, panel = false) {
  const font = consoleFont(env, size, panel);
  if (font) return widthOf(font, cps(text));
  const c = measureCanvas();
  c.font = browserFont(env, size);
  return c.measureText(text).width;
}

let measureCtx = null;
function measureCanvas() {
  if (!measureCtx) measureCtx = (typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')).getContext('2d');
  return measureCtx;
}

// Whether the theme's moving background plays on this screen (with the
// console's Video Wallpaper on, the video wins over any wallpaper there:
// image/wall/<module>.mp4 for the main menu, image/background.mp4 for all).
function motionHere(t, env, screen) {
  const m = t.wallpaper.motion;
  return motionOn(t) && (m.scope === 'all' || screen === 'main') && !env.stillBackground;
}

function paintMotionBackground(ctx, t, env) {
  const { w: W, h: H } = SCREEN;
  const m = t.wallpaper.motion;
  // A video on the console: decoded and colour-converted there, so the
  // preview can only show the frames as the browser draws them.
  note(ctx, 'The moving background is shown as the browser draws it; the console plays it as video.');
  ctx.approx({ x: 0, y: 0, w: W, h: H }, (c) => {
    if (m.kind === 'video') {
      c.fillStyle = col(t, 'screen.background');
      c.fillRect(0, 0, W, H);
      if (env.motionVideo && env.motionVideo.readyState >= 2) c.drawImage(env.motionVideo, 0, 0, W, H);
    } else {
      paintMotion(c, t, m.kind, env.motionPhase || 0, W, H);
    }
  });
}

// A wallpaper: its fill, gradient or picture, then its decoration. `slot`
// is a WALL_SLOTS id or null for every screen's; `hits` records the
// decoration layers as parts. env.wallImages holds the decoded pictures
// ({ all: canvas, <slot>: image }); env.poster stands in for every
// screen's picture when a moving background is exported (its first frame).
export function drawWallpaper(ctx, t, env, slot, { hits = false } = {}) {
  const { w: W, h: H } = SCREEN;
  env.footerDecor = null;
  const w = effectiveWall(t, slot);
  const imgs = env.wallImages || {};
  // Where the export writes a PNG (every screen's wallpaper with a
  // decoration or a picture, and each screen's own), the console shows that
  // picture as it is: the one ui.js composed as exported. A flat or gradient
  // background with no decoration writes no PNG and is drawn here, as the
  // frontend draws it.
  const pics = (env.pictures && env.pictures.wall) || {};
  const pic = pics[w.source];
  if (pic) {
    ctx.pixels(pic, 0, 0);
    if (hits && w.decor) {
      for (const o of decorOps(w.layers, (sl) => col(t, sl), { hh: t.header.height, fh: t.footer.height, W, H })) decorHit(env, o);
    }
    return;
  }
  ctx.clear(col(t, w.bg));
  if (w.source === 'all' && env.poster) {
    ctx.approx({ x: 0, y: 0, w: W, h: H }, (c) => c.drawImage(env.poster, 0, 0, W, H), `img:${idOf(env.poster)}`);
  } else if (w.kind === 'gradient') {
    // The screen's own background gradient (BACKGROUND_GRADIENT_*), computed
    // and dithered by the frontend itself (web/exact/raster.js).
    ctx.put({ width: W, height: H, data: screenGradient(W, H, rgbOf(col(t, w.bg)), rgbOf(col(t, w.bgEnd)), { vertical: w.direction !== 'horizontal' }) });
  } else if (w.kind === 'image') {
    const img = w.source === 'all' ? env.wallpaper : imgs[w.source];
    if (img) ctx.approx({ x: 0, y: 0, w: W, h: H }, (c) => c.drawImage(img, 0, 0, W, H), `img:${idOf(img)}`);
  }
  if (!w.decor) return;
  const ops = decorOps(w.layers, (sl) => col(t, sl), { hh: t.header.height, fh: t.footer.height, W, H });
  for (const o of ops) {
    if (o.op === 'rect') {
      fillBox(ctx, o.x, o.y, o.w, o.h, o.r, o.fill, o.alpha, o.fillEnd);
      if (o.border > 0) borderBox(ctx, o.x, o.y, o.w, o.h, o.r, 'frame', o.border, o.borderColour);
    } else if (o.op === 'line') {
      ctx.rect(o.x, o.y, o.w, o.h, 0, o.colour, 255);
    } else if (o.op === 'text') {
      const x = o.align === 'left' ? o.x : o.align === 'right' ? o.x + o.w : o.x + o.w / 2;
      label(ctx, env, o.text, o.size, x, o.y, o.h, o.colour, o.align, o.w);
    }
    if (hits) decorHit(env, o);
  }
}

// Where a decoration layer can be clicked.
function decorHit(env, o) {
  // A frame is clickable along its border, not across the screen.
  if (o.part === 'decoFrame') {
    const b = Math.max(6, o.border + 4);
    hit(o.part, o.x - 2, o.y - 2, o.w + 4, b);
    hit(o.part, o.x - 2, o.y + o.h - b + 2, o.w + 4, b);
  } else if (o.part === 'decoPill') {
    // Under the footer bar: offered again above the bar's own area
    // when the bar lets it show (drawFooter).
    env.footerDecor = { id: o.part, x: o.x, y: o.y, w: o.w, h: o.h };
  } else hit(o.part, o.x, o.y - (o.op === 'line' ? 3 : 0), o.w, Math.max(o.h, 6));
}

function drawBackground(ctx, t, env, screen) {
  const pictures = screen === 'main' && t.launcher.layout === 'pictures';
  if (motionHere(t, env, screen)) {
    paintMotionBackground(ctx, t, env);
    if (!pictures) hit('background', 0, 0, SCREEN.w, SCREEN.h);
    return;
  }
  if (!pictures) hit('background', 0, 0, SCREEN.w, SCREEN.h);
  drawWallpaper(ctx, t, env, slotOfScreen(screen), { hits: !pictures });
}

function drawHeader(ctx, t, L, env, screen) {
  const { w: W } = SCREEN;
  const hh = L.header.h;
  fillBox(ctx, 0, 0, W, hh, 0, col(t, 'header.bar'), t.header.barAlpha);
  hit('header', 0, 0, W, hh);
  const size = t.font.header;
  // A connected console's own settings (common/ui/nav.c process_visual_element).
  const vis = (env.console && env.console.settings) || {};
  if (t.header.clock !== 'hidden' && vis.clock !== 0) {
    const align = t.header.clock;
    const ht = L.headerText;
    // [date] PADDING_LEFT/RIGHT; centred text moves by half their difference.
    const x = align === 'left' ? ht.clockLeft : align === 'right' ? W - ht.clockRight : W / 2 + (ht.clockLeft - ht.clockRight) / 2;
    const clock = env.clock || '10:24 AM';
    label(ctx, env, clock, size, x, ht.shift, hh, col(t, 'clock.text'), align);
    const cw = textWidth(ctx, env, clock, size);
    hit('clock', align === 'left' ? x : align === 'right' ? x - cw : x - cw / 2, 4, cw, hh - 8);
  }
  const showTitle = vis.headerTitle !== undefined ? vis.headerTitle === 1 : env.showTitle;
  if (showTitle && !(screen === 'main' && t.launcher.layout === 'pictures' && !t.menu.title)) {
    // A full-width label: HEADER_TEXT_ALIGN inside [header] PADDING_LEFT/RIGHT.
    const a = t.geo.titleAlign;
    const tx = a === 'left' ? t.geo.titlePadLeft : a === 'right' ? W - t.geo.titlePadRight : W / 2 + (t.geo.titlePadLeft - t.geo.titlePadRight) / 2;
    // env.title: the title the console shows instead (a folder's name).
    label(ctx, env, env.title ?? TITLES[screen], size, tx, L.headerText.shift, hh, col(t, 'header.title'), a);
  }
  if (t.header.battery) {
    const px = L.header.glyph;
    // env.battery: the reading a console showed (a reference capture's);
    // the preview shows a reading of its own.
    const pct = env.battery ?? '86%';
    const tw = textWidth(ctx, env, pct, size);
    // Battery: 0 icon only, 1 text only, 2 text and icon, 3 hidden; the
    // preview shows both while no console says otherwise.
    const mode = vis.battery ?? 2;
    const shown = { icon: mode === 0 || mode === 2, text: mode === 1 || mode === 2 };
    const p = statusPositions(t, L, tw, env.status, shown);
    for (const ic of p.icons) {
      // The theme's own icon for it when it has one, as the console shows it.
      const r = radioIcon(t, ic.name, env.status);
      drawGlyph(ctx, t, 'header', r.glyph, ic.x, Math.floor((hh - p.size) / 2), p.size, r.colour, p.size);
      hit('battery', ic.x, 4, p.size, hh - 8, { group: 'header', name: r.glyph });
    }
    if (shown.icon) drawGlyph(ctx, t, 'header', 'capacity_80', p.iconX, Math.floor((hh - px) / 2), px, col(t, 'battery.normal'), L.header.glyphPng);
    if (shown.icon || shown.text) hit('battery', shown.text ? p.textX : p.iconX, 4, (shown.icon ? px : 0) + (shown.text ? tw : 0) + (shown.icon && shown.text ? 8 : 0), hh - 8, { group: 'header', name: 'capacity_80' });
    if (shown.text) label(ctx, env, pct, size, p.textX, L.headerText.shift, hh, col(t, 'battery.normal'), 'left');
  }
}

// The glyph and colour of a radio icon in the status row, by the radio's
// state (common/ui/common.c update_bluetooth_status, update_network_status):
// `status.bluetooth` / `status.network` true for connected (the preview's
// own sample) or 'normal' for on but not connected, and `status.signal`
// the Wi-Fi signal in percent (the preview's sample: 100).
// - Bluetooth connected: bluetooth_active in BLUETOOTH_ACTIVE; not
//   connected: bluetooth_normal in BLUETOOTH_NORMAL.
// - Wi-Fi connected: network_active in NETWORK_ACTIVE (network_active_<band>
//   first, which neither musth nor the system theme has), its recolour
//   weakened by the signal: the band is 0 under 20 %, 25 under 45, 50
//   under 70, 75 under 90, else 100, and the opacity is the theme's times
//   45 + band / 25 * 55 / 4 per cent (integer arithmetic); not connected:
//   network_normal in NETWORK_NORMAL at no less than 60 % opacity.
// The SDL backend recolours a picture by filling it with the recolour
// mixed into white at that opacity (lv_draw_sdl_img.c, lv_color_mix), so
// the icon takes that one colour whatever its own (theme icons are white).
// musth writes the radios' opacities 255.
export function radioIcon(t, name, status = {}) {
  const connected = status[name] !== 'normal';
  const base = col(t, connected ? 'status.active' : 'status.normal');
  let opa = 255;
  if (name === 'network' && connected) {
    const signal = status.signal ?? 100;
    const band = signal < 20 ? 0 : signal < 45 ? 25 : signal < 70 ? 50 : signal < 90 ? 75 : 100;
    opa = Math.trunc((opa * (45 + Math.trunc(((band / 25) * 55) / 4))) / 100);
  }
  return { glyph: `${name}_${connected ? 'active' : 'normal'}`, colour: lvMixWhite(base, opa) };
}

// lv_color_mix(c, white, opa) with LV_COLOR_MIX_ROUND_OFS 0 and LV_UDIV255.
function lvMixWhite(c, opa) {
  const [r, g, b] = rgbOf(c);
  const m = (v) => Math.floor(((v * opa + 255 * (255 - opa)) * 0x8081) / 0x800000);
  return '#' + [m(r), m(g), m(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

// Where the battery percentage and icon go. The frontend lays the status
// out in one row, always in this order: Bluetooth, Wi-Fi, the percentage
// (4 px padding on its left), the battery icon (common/ui/common.c,
// ui_con_glyphs). [status] ALIGN puts the row at the right, or at the left
// when the clock is on the right; the order stays the same either way.
// Bluetooth and Wi-Fi show only when the console's settings show them and
// the radio is on, so they are preview switches (`status`: { bluetooth,
// network }). The preview draws each in a square box 3/4 the size of the
// battery icon (which is [glyph] HEADER, else the header height), 6 px after
// what comes before it, and the percentage 4 px after the last; with the row
// on the right the battery icon stays put and the rest grows to the left,
// with the row on the left it all moves right. The content grid's captures
// (tests/reference/grid) hold this with both radios on, the row on the
// right and the battery shown, at header heights 40 and 48: the icons land
// on the console's pixels once the frame draws the battery reading the
// console showed, since the row is laid out from the right and the
// percentage's width moves them (100 % against the preview's sample 86 %
// once made them look 10 px off). One radio alone, the row on the left and
// a theme with [glyph] HEADER set follow the same layout from the sources,
// with no capture of their own.
export function statusPositions(t, L, tw, status = {}, shown = { icon: true, text: true }) {
  const px = L.header.glyph;
  const s = Math.floor((px * 75) / 100);
  const icons = [status.bluetooth && 'bluetooth', status.network && 'network'].filter(Boolean);
  // The row's parts as measured: each icon with 6 px before it, the
  // percentage with 4 px before and 2 px after it. A part the console hides
  // (the battery setting) leaves the row, which is laid out again.
  const parts = [...icons.map((name) => ({ name, w: 6 + s })), ...(shown.text ? [{ text: true, w: 4 + tw + 2 }] : []), ...(shown.icon ? [{ icon: true, w: 6 + px }] : [])];
  const total = parts.reduce((n, q) => n + q.w, 0);
  let x = t.header.clock !== 'right' ? SCREEN.w - L.headerText.statusRight - total : L.headerText.statusLeft;
  const out = { size: s, icons: [], textX: x + 4, iconX: x + 6 };
  for (const q of parts) {
    if (q.name) out.icons.push({ name: q.name, x: x + 6 });
    else if (q.text) out.textX = x + 4;
    else out.iconX = x + 6;
    x += q.w;
  }
  return out;
}

// Where the console's own live state shows in the header, as boxes the
// header high: the clock at any time of day and the battery at any
// reading, charging or not. The reference tests (tests/reference.test.mjs)
// leave them out of the comparison and blank them in the captures.
export function liveBoxes(t, env) {
  const L = layout(t);
  const hh = L.header.h;
  const size = t.font.header;
  const w = (s) => textWidth(null, env, s, size);
  const boxes = [];
  if (t.header.clock !== 'hidden') {
    const d = [...'0123456789'].reduce((a, b) => (w(b) > w(a) ? b : a));
    const m = w('PM') > w('AM') ? 'PM' : 'AM';
    const cw = Math.ceil(w(`${d}${d}:${d}${d} ${m}`));
    const ht = L.headerText;
    const align = t.header.clock;
    const x = align === 'left' ? ht.clockLeft : align === 'right' ? SCREEN.w - ht.clockRight : SCREEN.w / 2 + (ht.clockLeft - ht.clockRight) / 2;
    const x0 = Math.floor(align === 'left' ? x : align === 'right' ? x - cw : x - cw / 2);
    boxes.push({ id: 'clock', x: x0 - 3, y: 0, w: cw + 6, h: hh });
  }
  if (t.header.battery) {
    const px = L.header.glyph;
    const tw = Math.ceil(w('100%'));
    const p = statusPositions(t, L, tw, env.status);
    const x0 = Math.min(p.textX, p.iconX);
    const x1 = Math.max(p.textX + tw, p.iconX + px);
    boxes.push({ id: 'battery', x: x0 - 3, y: 0, w: x1 - x0 + 6, h: hh });
  }
  return boxes;
}

function drawFooter(ctx, t, L, env, screen, focus) {
  const { w: W, h: H } = SCREEN;
  const fh = L.footer.h;
  const top = H - fh;
  fillBox(ctx, 0, top, W, fh, 0, col(t, 'footer.bar'), t.footer.barAlpha);
  hit('footer', 0, top, W, fh);
  if (env.footerDecor && t.footer.barAlpha < 255) {
    const d = env.footerDecor;
    hit(d.id, d.x, d.y, d.w, d.h);
  }
  env.footerDecor = null;
  if (t.footer.hints === 'hidden') return;
  if (screen === 'main' && t.launcher.layout === 'pictures' && !t.menu.hints) return;
  const size = t.font.footer;
  // Footer glyphs come out at 3/4 of the list item height (or [glyph] FOOTER).
  const px = L.hint.iconPx;
  const spacing = L.hint.spacing;
  const pngPx = t.geo.hintIconSize > 0 ? t.geo.hintIconSize : Math.floor((fh * 3) / 4);
  // Configuration offers "Advanced" only on its first row (muxconfig.c check_focus).
  // A level of folders has no Collect hint (muxplore.c: Y only on a game).
  const folders = screen === 'content' && contentGridOn(t, 'content', env.contentGames);
  const hints = HINTS[screen].filter(([g]) => !(screen === 'settings' && g === 'x' && focus !== 0) && !(folders && g === 'y'));
  const items = hints.map(([g, text]) => ({ g, text, w: textWidth(ctx, env, text, size) }));
  for (const p of hintPositions(t, px, items.map((it) => it.w))) {
    const it = items[p.index];
    const gc = col(t, `hint.${it.g}.glyph`);
    drawGlyph(ctx, t, 'footer', it.g, p.glyphX, top + Math.floor((fh - px) / 2), px, gc, pngPx, gc);
    hit('hint', p.glyphX, top + 2, px + 6 + it.w, fh - 4, { group: 'footer', name: it.g });
    label(ctx, env, it.text, size, p.textX, top + L.hint.textShift, fh, col(t, `hint.${it.g}.text`), 'left');
  }
}

// Where each footer hint's glyph and text start. Per hint the frontend lays
// out SPACING, the glyph, a fixed 6 px (the glyph's right padding), the text,
// then SPACING again (common/ui/common.c create_footer_glyph and
// create_footer_text). The bar adds a fixed 12 px at the aligned edge, so
// SPACING also moves the first hint from the left edge (the last from the
// right edge); there is no separate key for that edge.
//
// ALIGNMENT 3-5 (space around, between, evenly) spread the bar's children,
// and every glyph and every text is a child of its own, so an icon drifts
// away from its text as well as from the next hint. No 12 px edge then.
export function hintPositions(t, px, widths) {
  const W = SCREEN.w;
  const sp = t.geo.hintSpacing;
  const mode = t.footer.hints;
  if (mode === 'around' || mode === 'between' || mode === 'evenly') {
    const kids = widths.flatMap((w) => [sp + px + 6, w + sp]);
    const n = kids.length;
    const free = Math.max(0, W - kids.reduce((a, b) => a + b, 0));
    const gap = mode === 'between' ? (n > 1 ? free / (n - 1) : 0) : mode === 'around' ? free / n : free / (n + 1);
    let x = mode === 'between' ? (n > 1 ? 0 : free / 2) : mode === 'around' ? gap / 2 : gap;
    const at = kids.map((k) => {
      const here = Math.floor(x);
      x += k + gap;
      return here;
    });
    return widths.map((w, index) => {
      const glyphX = at[index * 2] + sp;
      const textX = at[index * 2 + 1];
      return { index, glyphX, textX, end: textX + w };
    });
  }
  const total = widths.reduce((n, w) => n + sp + px + 6 + w + sp, 0);
  let x = mode === 'left' ? 12 : mode === 'right' ? W - 12 - total : Math.floor((W - total) / 2);
  return widths.map((w, index) => {
    const glyphX = x + sp;
    const textX = glyphX + px + 6;
    x = textX + w + sp;
    return { index, glyphX, textX, end: textX + w };
  });
}

// Where a list scrolls to (common/ui/nav.c update_scroll_position): the
// focused row is kept in the middle, in whole rows of the panel pitch
// (a half row with an even count), and the end stops at the last full page.
export function listScroll(L, n, focus) {
  const count = L.content.count;
  if (n <= count) return 0;
  const half = (count - 1) / 2;
  let rows = focus > half ? focus - half : 0;
  if (focus >= n - half - 1) rows = n - count;
  return Math.round(rows * L.content.panel);
}

// Opacity of a row peeking in at the top or bottom of a scrolled list
// (theme PEEK_OPACITY, which musth does not set).
export const PEEK_OPACITY = 48;

// A row's opacity in a list panel (nav.c blank_overflow_rows, with its 2 px
// grace): hidden outside the panel, PEEK_OPACITY where it is cut off.
export function rowOpacity(y, h, panelY, panelH) {
  const y2 = y + h - 1, p1 = panelY, p2 = panelY + panelH - 1;
  if (y2 <= p1 + 2 || y >= p2 - 2) return 0;
  if (y < p1 - 2 || y2 > p2 + 2) return PEEK_OPACITY;
  return 255;
}

// The opacity LVGL 8.4 multiplies into every part an object draws
// (lv_obj_get_style_opa_recursive: (255 * opa) >> 8 below LV_OPA_MAX).
export const styleOpaOf = (opa) => (opa >= 253 ? 255 : (255 * opa) >> 8);

function drawList(ctx, t, L, env, items, group, listWidth, focus) {
  const { itemH } = L.content;
  // Content lists may shrink each row to its name and line rows up centre or
  // right of the whole screen (CONTENT_SIZE_TO_CONTENT, CONTENT_ALIGNMENT).
  const fit = group === 'muxplore' && L.list.align !== 'left';
  const r = L.list.radius;
  const pitch = itemH + L.content.rowGap;
  const view = L.content.panel * L.content.count;
  const scroll = listScroll(L, items.length, focus);
  // An LVGL border narrows the content area on every side, whichever sides
  // it is drawn on (lv_obj_get_content_coords), so the icon and text move
  // right by the border width of the row's state.
  const dy = 0;
  ctx.save();
  ctx.clipRect(0, L.content.y, SCREEN.w, view);
  items.forEach(([glyph, text], index) => {
    const y = L.content.y + index * pitch - scroll;
    const opa = rowOpacity(y, itemH, L.content.y, view);
    if (!opa) return;
    const was = ctx.opa;
    ctx.opa = styleOpaOf(opa);
    drawRow();
    ctx.opa = was;
    function drawRow() {
      const focused = index === focus;
      const w = focused ? L.list.markFocus : L.list.markItem;
      const dx = w;
      let x = L.list.x;
      let width = listWidth;
      if (fit) {
        width = Math.min(Math.ceil(L.list.textX + textWidth(ctx, env, text, t.font.list, true) + L.list.textPadRight), listWidth - 2 * L.list.markItem);
        x = L.list.align === 'center' ? Math.floor(L.list.x + (SCREEN.w - width) / 2) : SCREEN.w + L.list.x - width;
      }
      // One object whose focused state replaces its background: the focus
      // fill is drawn instead of the item fill, not over it.
      if (focused) fillBox(ctx, x, y, width, itemH, r, col(t, 'focusItem.fill'), t.list.focusFill);
      else fillBox(ctx, x, y, width, itemH, r, col(t, 'item.fill'), t.list.panelAlpha);
      hit(focused ? 'focusItem' : 'item', x, Math.max(y, L.content.y), width, Math.min(itemH, L.content.y + view - y));
      if (focused) borderBox(ctx, x, y, width, itemH, r, t.list.mark, w, col(t, 'focusItem.mark'));
      else if (col(t, 'item.markAlpha') > 0) {
        borderBox(ctx, x, y, width, itemH, r, t.list.mark, w, col(t, 'item.mark'), col(t, 'item.markAlpha'));
      }
      if (t.list.glyphs) {
        const gs = L.list.glyphSize;
        drawGlyph(ctx, t, group, glyph, x + dx + L.list.glyphX, y + dy + Math.floor((itemH - gs) / 2), gs, focused ? col(t, 'listIcon.focus') : col(t, 'listIcon.normal'), gs, col(t, 'listIcon.normal'));
        hit('icon', x + dx + L.list.glyphX, y + dy + Math.floor((itemH - gs) / 2), gs, gs, { group, name: glyph, focused });
      }
      const tx = x + dx + L.list.textX;
      const avail = fit ? width - L.list.textX : width - L.list.textX - L.list.textPadRight;
      const colour = focused ? col(t, 'focusItem.text') : col(t, 'item.text');
      const tw = textWidth(ctx, env, text, t.font.list, true);
      // FONT_LIST_PAD_TOP: a scrolling-mode label is one line tall, so the
      // text moves down by the padding and loses as much at the bottom; a
      // wrapping label grows instead and, centred in the row, moves by half.
      const pad = L.list.textPadTop;
      const wrapMode = t.list.longNames === 'wrap';
      // label() centres a row's line as LVGL does (LEFT_MID, mid()).
      const ty = y + dy + (wrapMode ? Math.floor(pad / 2) : pad);
      const lineH = lineHeightOf(env, t.font.list, true);
      const lineTop = y + dy + Math.floor((itemH - lineH) / 2);
      ctx.save();
      if (pad > 0 && !wrapMode) {
        ctx.clipRect(0, lineTop + pad, SCREEN.w, lineH - pad + 1);
      }
      if (tw > avail && wrapMode) {
        wrapLabel(ctx, env, text, t.font.list, tx, ty, itemH, colour, avail, true);
      } else if (tw > avail && focused && env.now !== undefined) {
        // The console's default name scrolling: bounce at 60 px/s with a 2 s
        // pause at each end (Interface Options can change or stop it).
        env.animating = true;
        const d = tw - avail + 4;
        const move = (d / 60) * 1000;
        const cycle = 2 * (2000 + move);
        const ph = env.now % cycle;
        const off = ph < 2000 ? 0 : ph < 2000 + move ? ((ph - 2000) / move) * d : ph < 4000 + move ? d : d - ((ph - 4000 - move) / move) * d;
        ctx.clipRect(tx, y, avail, itemH);
        label(ctx, env, text, t.font.list, tx - Math.round(off), ty, itemH, colour, 'left', Infinity, true);
      } else {
        label(ctx, env, text, t.font.list, tx, ty, itemH, colour, 'left', avail, true);
      }
      ctx.restore();
    }
  });
  ctx.restore();
}

// The "3 / 12" badge in content lists: list font, right-aligned under the header.
function drawCounter(ctx, t, L, env, focus, n) {
  // muxshare.c: "%d%s%d" with the separator as the console read it from the theme.
  const text = `${focus + 1}${iniRead(COUNTER_SEPARATOR)}${n}`;
  const size = t.font.list;
  const box = lineBox(env.metrics, size);
  const k = L.counter;
  // Sized to its text plus padding and border on each side (LV_SIZE_CONTENT).
  const inset = k.pad + k.border;
  const w = Math.ceil(textWidth(ctx, env, text, size)) + inset * 2;
  const h = box.height + inset * 2;
  const x = k.align === 'left' ? k.side : k.align === 'center' ? mid(SCREEN.w, w) : SCREEN.w - k.side - w;
  const y = k.top;
  fillBox(ctx, x, y, w, h, k.radius, col(t, 'counter.fill'), col(t, 'counter.fillAlpha'));
  if (k.border > 0 && col(t, 'counter.borderAlpha') > 0) borderBox(ctx, x, y, w, h, k.radius, 'frame', k.border, col(t, 'counter.border'), col(t, 'counter.borderAlpha'));
  hit('counter', x, y, w, h);
  label(ctx, env, text, size, x + inset, y, h, col(t, 'counter.text'), 'left');
}

// Where the box art panel sits on the content list: 15 px from the list,
// the screen edge, the header and the footer, 3:4, centred in that room.
export function boxArtBox(t, L = layout(t)) {
  const { w: W, h: H } = SCREEN;
  const left = t.boxart.listWidth;
  const pad = 15;
  const top = L.header.h + 2 + pad; // the box panel ignores CONTENT_PADDING_TOP
  const availW = W - left - 2 * pad;
  const availH = H - L.footer.h - 2 - pad - top;
  let w = availW;
  let h = Math.round((w * 4) / 3);
  if (h > availH) {
    h = availH;
    w = Math.round((h * 3) / 4);
  }
  return { x: W - pad - w, y: top + Math.floor((availH - h) / 2), w, h };
}

function drawBoxArt(ctx, t, L) {
  const { x, y, w, h } = boxArtBox(t, L);
  const r = L.boxart.radius;
  // A neutral stand-in for box art: soft bands, no real artwork. It is a
  // picture on the console too, so it is drawn by the browser here.
  hit('boxart', x, y, w, h);
  ctx.approx({ x, y, w, h }, (ctx) => {
    ctx.save();
    roundRect(ctx, x, y, w, h, r);
    ctx.clip();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#5d6b7a');
    g.addColorStop(1, '#2b323b');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath();
    ctx.arc(x + w * 0.7, y + h * 0.3, w * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.moveTo(x, y + h * 0.78);
    ctx.lineTo(x + w * 0.4, y + h * 0.55);
    ctx.lineTo(x + w * 0.75, y + h * 0.72);
    ctx.lineTo(x + w, y + h * 0.6);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.fill();
    // IMAGE_LIST_RECOLOUR: LVGL mixes the tint into every pixel of the art.
    const tint = col(t, 'boxart.tintAlpha');
    if (tint > 0) {
      ctx.globalAlpha = tint / 255;
      ctx.fillStyle = col(t, 'boxart.tint');
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
  }, `boxart:${r}:${col(t, 'boxart.tint')}:${col(t, 'boxart.tintAlpha')}`);
}

// The content list as a grid (web/tiles.js has the frontend's rules for the
// pictures, the focus and the window of rows; scheme.js contentGridLayout
// for the numbers). Each cell is one LVGL object: its focused state's fill
// replaces the normal one, its frame is CELL_*_BORDER, and its children are
// clipped to it (the preview clips to its box, square corners). With tiles,
// the picture sits TOP_MID at CELL_IMAGE_PADDING_TOP inside the frame when
// labels show, else centred; the focused cell shows the focused picture in
// place of the normal one (CELL_FOCUS_IMAGE_ALPHA 0). Which picture each
// cell shows is the console's lookup over the files the export writes
// (tiles.js pictureFor), the focused one by its own lookup, which falls
// back to the normal picture only when it finds nothing; with labels it
// finds the transparent default_focused and shows nothing. The pictures are
// the PNGs the export writes (env.pictures.tiles, composed by the page),
// placed as the console places a PNG, at its own size. The label is
// LONG_WRAP, centred, CELL_WIDTH less twice CELL_TEXT_PADDING_SIDE wide, its
// bottom CELL_TEXT_PADDING_BOTTOM above the bottom of the inside; a name
// that wraps grows upwards. `items`: [[folder, system, name shown]];
// `catalogue`: where its pictures are looked up; `env.gridStart`: the
// window's first row as the last move left it.
function drawContentGrid(ctx, t, L, env, focus, items, catalogue = 'Folder') {
  const g = L.cgrid;
  const { cells } = gridCells(g.cols, g.rows, items.length, focus, env.gridStart ?? null);
  const pics = (env.pictures && env.pictures.tiles) || null;
  const inW = g.cellW - 2 * g.border;
  const inH = g.cellH - 2 * g.border;
  for (const c of cells) {
    const [name, system, shown] = items[c.index];
    const x = g.x + c.col * g.colW + Math.floor((g.colW - g.cellW) / 2);
    const y = g.y + c.row * g.rowH + Math.floor((g.rowH - g.cellH) / 2);
    const focused = c.focused;
    if (focused) fillBox(ctx, x, y, g.cellW, g.cellH, g.radius, col(t, 'tileFocus.fill'), col(t, 'tileFocus.fillAlpha'), col(t, 'tileFocus.fillEnd'));
    else fillBox(ctx, x, y, g.cellW, g.cellH, g.radius, col(t, 'tile.fill'), t.contentGrid.cellAlpha, col(t, 'tile.fillEnd'));
    hit(focused ? 'tileFocus' : 'tile', x, y, g.cellW, g.cellH);
    if (g.border > 0) {
      if (focused) borderBox(ctx, x, y, g.cellW, g.cellH, g.radius, 'frame', g.border, col(t, 'tileFocus.mark'));
      else if (col(t, 'tile.markAlpha') > 0) borderBox(ctx, x, y, g.cellW, g.cellH, g.radius, 'frame', g.border, col(t, 'tile.mark'), col(t, 'tile.markAlpha'));
    }
    ctx.save();
    ctx.clipRect(x, y, g.cellW, g.cellH);
    // The normal picture shows only with tiles (CELL_DEFAULT_IMAGE_ALPHA);
    // the focused one whenever the focused lookup finds one.
    const p = (g.tiles || focused) && pictureFor(t, name, system, focused, [], catalogue);
    const file = p && p.entry && !p.entry.blank ? p.entry.file : '';
    const pic = pics && file && pics[file];
    const px = pic ? pic.w : g.pic ? g.pic.w : 0;
    const py = pic ? pic.h : g.pic ? g.pic.h : 0;
    const ix = x + g.border + lvCentre(inW, px);
    const iy = g.labels ? y + g.border + g.imagePadTop : y + g.border + lvCentre(inH, py) + g.imagePadTop;
    if (pic) ctx.pixels(pic, ix, iy);
    if (g.tiles) hit('tilePicture', ix, iy, px, py, { name, file });
    if (g.labels) {
      const colour = focused ? col(t, 'tileFocus.text') : col(t, 'tile.text');
      const lw = g.cellW - 2 * g.textPadSide;
      cellLabel(ctx, env, shown ?? name, t.font.panel, x + g.border + lvCentre(inW, lw), y + g.cellH - g.border - g.textPad, lw, colour);
    }
    ctx.restore();
  }
  // The name bar, over the cells (the counter, header and footer come later).
  const f = cells.find((c) => c.focused);
  if (g.bar && f) {
    const [name, , shown] = items[f.index];
    const b = drawNameBar(ctx, t, env, g.bar, shown ?? name, 'tileBar');
    hit('tileBar', b.x, b.y, b.w, b.h);
  }
}

// A grid cell's label (LV_LABEL_LONG_WRAP, centred, aligned BOTTOM_MID):
// lw wide from x, its last line ending at `bottom`.
function cellLabel(ctx, env, text, size, x, bottom, lw, colour) {
  const font = consoleFont(env, size);
  if (!font) {
    const h = lineBox(env.metrics, size).height;
    return browserLabel(ctx, env, text, size, x + lw / 2, bottom - h, h, colour, 'center', lw);
  }
  // Its lines are laid out from its top, which depends on how many there
  // are; the first line the cell's clip lets through is measured without
  // its ending spaces (txt.js layoutLabel).
  const n = layoutLabel(font, text, Math.round(x), 0, Math.round(lw), { align: 'center', wrap: true }).length;
  const top = bottom - n * font.lineHeight;
  const ls = layoutLabel(font, text, Math.round(x), 0, Math.round(lw), { align: 'center', wrap: true, clipTop: ctx.clip ? ctx.clip.y1 - top : -Infinity });
  for (const l of ls) ctx.text(font, l.text, l.x, top + l.y, colour);
  heavyNote(ctx, font);
  timeNote(ctx, env, font);
}

function drawGrid(ctx, t, L, env, focus) {
  const g = L.grid;
  const n = MAIN_ITEMS.length;
  const slots = [];
  if (g.carousel) {
    const mid = Math.floor(g.cols / 2);
    for (let i = 0; i < g.cols; i++) slots.push({ col: i, row: 0, index: (((focus + i - mid) % n) + n) % n, focused: i === mid });
  } else {
    // Rows scroll so the focused one stays in view (grid.c update_grid_items).
    const per = g.cols * g.rows;
    const row = Math.floor(focus / g.cols);
    const maxStart = Math.max(0, Math.ceil(n / g.cols) - g.rows);
    const start = Math.min(maxStart, Math.max(0, row - g.rows + 1)) * g.cols;
    for (let i = 0; i < per && start + i < n; i++) {
      slots.push({ col: i % g.cols, row: Math.floor(i / g.cols), index: start + i, focused: start + i === focus });
    }
  }
  for (const s of slots) {
    const [glyph, , abbr] = MAIN_ITEMS[s.index];
    const x = g.x + s.col * g.colW + Math.floor((g.colW - g.cell) / 2);
    const y = g.y + s.row * g.rowH + Math.floor((g.rowH - g.cell) / 2);
    fillBox(ctx, x, y, g.cell, g.cell, g.radius, col(t, 'cell.fill'), t.launcher.cellAlpha, col(t, 'cell.fillEnd'));
    if (s.focused) {
      fillBox(ctx, x, y, g.cell, g.cell, g.radius, col(t, 'cellFocus.fill'), col(t, 'cellFocus.fillAlpha'), col(t, 'cellFocus.fillEnd'));
      hit('cellFocus', x, y, g.cell, g.cell);
      if (g.border > 0) borderBox(ctx, x, y, g.cell, g.cell, g.radius, 'frame', g.border, col(t, 'cellFocus.mark'));
    }
    // TOP_MID images sit below the cell's border plus CELL_IMAGE_PADDING_TOP.
    const { x: ix, y: iy } = cellIconAt(g, x, y);
    if (!s.focused && g.border > 0 && col(t, 'cell.markAlpha') > 0) borderBox(ctx, x, y, g.cell, g.cell, g.radius, 'frame', g.border, col(t, 'cell.mark'), col(t, 'cell.markAlpha'));
    if (!s.focused) hit('cell', x, y, g.cell, g.cell);
    drawGlyph(ctx, t, 'muxlaunch', glyph, ix, iy, g.iconPx, s.focused ? col(t, 'menuIcon.focus') : col(t, 'menuIcon.normal'), g.iconPx, col(t, 'menuIcon.normal'));
    hit('cellIcon', ix, iy, g.iconPx, g.iconPx, { group: 'muxlaunch', name: glyph, focused: s.focused });
    if (g.labelsBelow) {
      const box = { height: lineHeightOf(env, t.font.panel) };
      const top = y + g.cell - g.border - g.textPadBottom - box.height;
      label(ctx, env, abbr, t.font.panel, x + g.cell / 2, top, box.height, s.focused ? col(t, 'cellFocus.text') : col(t, 'cell.text'), 'center', g.cell - 2 * g.textPadSide);
    }
  }
  if (g.label) {
    const b = drawNameBar(ctx, t, env, g.label, MAIN_ITEMS[focus][1], 'label');
    hit('nameLabel', b.x, b.y, b.w, b.h);
  }
}

// The grid's name bar (ui_pnl_grid_current_item, common/ui/common.c
// create_grid_panel), on the main menu and on content grids: a box aligned
// to the screen, LV_ALIGN_BOTTOM_MID (5), TOP_MID (2) or LEFT_MID (7) beside
// a rail, with its fill and frame, and the focused item's name centred in
// its inside (inside frame and paddings), 2 px up, cut with dots. `slot`:
// the colour slots' prefix. Returns its box.
function drawNameBar(ctx, t, env, lab, text, slot) {
  const { w: W, h: H } = SCREEN;
  const lx = lab.align === 7 ? lab.offsetX : mid(W, lab.w) + lab.offsetX;
  const ly = lab.align === 7 ? mid(H, lab.h) + lab.offsetY : lab.align === 2 ? lab.offsetY : H + lab.offsetY - lab.h;
  fillBox(ctx, lx, ly, lab.w, lab.h, lab.radius, col(t, `${slot}.fill`), col(t, `${slot}.fillAlpha`), col(t, `${slot}.fillEnd`));
  if (lab.border > 0 && col(t, `${slot}.borderAlpha`) > 0) borderBox(ctx, lx, ly, lab.w, lab.h, lab.radius, 'frame', lab.border, col(t, `${slot}.border`), col(t, `${slot}.borderAlpha`));
  const cx = lx + lab.border + lab.padLeft;
  const cw = lab.w - 2 * lab.border - lab.padLeft - lab.padRight;
  const ch = lab.h - 2 * lab.border - lab.padTop - lab.padBottom;
  const cy = ly + lab.border + lab.padTop - 2 + lvShift(ch, lineBox(env.metrics, t.font.panel).height);
  if (lab.textAlign === 1) label(ctx, env, text, t.font.panel, cx, cy, ch, col(t, `${slot}.text`), 'left', cw);
  else if (lab.textAlign === 3) label(ctx, env, text, t.font.panel, cx + cw, cy, ch, col(t, `${slot}.text`), 'right', cw);
  else label(ctx, env, text, t.font.panel, cx + cw / 2, cy, ch, col(t, `${slot}.text`), 'center', cw);
  return { x: lx, y: ly, w: lab.w, h: lab.h };
}

// ---------------------------------------------------------------- passcode

// The passcode screen (module/ui/ui_muxpass.c, apply_pass_theme in
// common/display/theme.c): six LVGL rollers, 80 x 320, spread evenly across
// the content area and centred in it. Each shows 0-F with 24 px between
// lines; the chosen row is a box one line plus the gap tall across the whole
// roller. The focused roller gets a 2 px outline 5 px outside it. The digits
// use the console's own font at 32 px (load_font_pass_roller), which a
// theme cannot change; the preview stands in a plain sans serif.
const ROLL_SIZE = 32;
const ROLL_LINE = Math.round(ROLL_SIZE * 1.36);
const ROLL_DIGITS = '0123456789ABCDEF';

// The font of the passcode digits (font.c load_font_pass_roller): the
// system font in System mode with a font chosen, else Noto Sans, read from
// a connected console; null when it was not read (or is a language font).
function passFont(env) {
  const con = env && env.console;
  if (!con) return null;
  const s = con.settings;
  const sys = con.font === '2' && s.fontName ? con.fonts['font-system'] : null;
  const bytes = sys ? sys.bytes : con.font === '0' && s.fontName ? null : con.fonts['font-default'] && con.fonts['font-default'].bytes;
  return bytes ? consoleFont({ fontBytes: bytes }, ROLL_SIZE) : null;
}

function drawPasscode(ctx, t, L, focus, env) {
  const W = SCREEN.w;
  const top = L.content.y;
  const h = L.content.height;
  const rw = 80;
  const rh = 320;
  const gap = Math.max(0, (W - L.list.x - 6 * rw) / 7);
  const y = top + Math.floor((h - rh) / 2);
  const R = L.roll;
  const pitch = ROLL_LINE + 24;
  const selH = ROLL_LINE + 24;
  const selY = y + Math.floor((rh - selH) / 2);
  for (let i = 0; i < 6; i++) {
    const x = Math.round(L.list.x + gap * (i + 1) + rw * i);
    const focused = i === focus;
    const value = [0, 4, 9, 2, 0, 7][i];
    ctx.save();
    ctx.clipRect(x, y, rw, rh);
    if (focused) fillBox(ctx, x, selY, rw, selH, Math.min(R.selectRadius, selH / 2), col(t, 'roll.selectFill'), col(t, 'roll.selectFillAlpha'));
    else fillBox(ctx, x, selY, rw, selH, Math.min(R.radius, selH / 2), col(t, 'roll.fill'), col(t, 'roll.fillAlpha'));
    // The digits are in the console's own font, which a theme does not
    // set: read from a connected console, else a stand-in drawn by the
    // browser.
    const mid = selY + selH / 2;
    const font = passFont(env);
    if (font) {
      note(ctx, 'The passcode digits are in the console’s own font; where the rollers put them is the preview’s estimate.');
      for (let k = -3; k <= 3; k++) {
        const d = ROLL_DIGITS[(value + k + 16) % 16];
        const chosen = k === 0;
        const tw = widthOf(font, cps(d));
        const rowTop = Math.round(mid + k * pitch - pitch / 2);
        ctx.text(font, d, x + Math.trunc(rw / 2) - Math.trunc(tw / 2), rowTop + Math.floor((pitch - font.lineHeight) / 2), chosen ? col(t, 'roll.selectText') : col(t, 'roll.text'), chosen ? col(t, 'roll.selectTextAlpha') : col(t, 'roll.textAlpha'));
      }
    } else note(ctx, 'The passcode digits are in the console’s own font; a stand-in is shown.');
    if (!font) ctx.approx({ x, y, w: rw, h: rh }, (c) => {
      c.font = `${ROLL_SIZE}px sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (let k = -3; k <= 3; k++) {
        const d = ROLL_DIGITS[(value + k + 16) % 16];
        const cy = mid + k * pitch;
        const chosen = k === 0;
        c.globalAlpha = (chosen ? col(t, 'roll.selectTextAlpha') : col(t, 'roll.textAlpha')) / 255;
        c.fillStyle = chosen ? col(t, 'roll.selectText') : col(t, 'roll.text');
        c.fillText(d, x + rw / 2, cy + 1);
      }
    });
    ctx.restore();
    if (focused) {
      const r = Math.min(R.borderRadius, 45) + 2;
      frame(ctx, x - 7, y - 7, rw + 14, rh + 14, r, 2, col(t, 'roll.border'), col(t, 'roll.borderAlpha'));
    }
    hit(focused ? 'rollFocus' : 'roll', x, y, rw, rh);
  }
}

// The terminal (muxterm): the theme's [terminal] colours and text size, in
// the console's own monospace font unless the theme ships font/muterm.ttf
// (musth does not). Settings in the console's own terminal options win.
function drawTerminal(ctx, t, L) {
  ctx.clear(col(t, 'terminal.background'));
  // The console's own terminal font: a stand-in drawn by the browser.
  note(ctx, 'The terminal uses the console’s own font; a stand-in is shown.');
  ctx.approx({ x: 0, y: 0, w: SCREEN.w, h: SCREEN.h }, (c) => {
    const size = L.terminal.size;
    c.font = `${size}px ui-monospace, Menlo, monospace`;
    c.fillStyle = col(t, 'terminal.text');
    c.textBaseline = 'top';
    const lines = ['Terminal', '', '$ ls', 'apps  docs  notes.txt  scripts', '$ uptime', ' 10:24:07 up  1:12,  load average: 0.08, 0.12, 0.09', '$ echo hello', 'hello', '$ _'];
    const lh = Math.round(size * 1.25);
    lines.forEach((ln, i) => c.fillText(ln, 4, 4 + i * lh));
  });
  hit('ovTerminal', 0, 0, SCREEN.w, SCREEN.h);
}

// The video player's time labels (video/ui/ui_pause.c): a playtime badge in
// the bottom-right corner and, after a seek, the timeline above it, both on
// fixed black at 140 with 4 px corners. Their text takes FOOTER_TEXT and the
// footer font; the bar takes the bar track and level keys. Games show the
// same badge for playtime and FPS.
function drawVideo(ctx, t, L, env) {
  const W = SCREEN.w;
  const H = SCREEN.h;
  // A stand-in for the video picture itself.
  ctx.approx({ x: 0, y: 0, w: W, h: H }, (ctx) => {
    ctx.save();
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#2b3a46');
    g.addColorStop(1, '#0e1317');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.moveTo(0, H * 0.72);
    ctx.lineTo(W * 0.35, H * 0.45);
    ctx.lineTo(W * 0.6, H * 0.62);
    ctx.lineTo(W, H * 0.38);
    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.fill();
    ctx.restore();
  }, 'video');
  const size = t.font.footer;
  const box = { height: lineHeightOf(env, size) };
  const px = L.hint.iconPx;
  const text = col(t, 'footer.text');
  // Playtime badge: glyph + label, 4 px padding and gap, 4 px from the corner.
  const label0 = '00:12';
  const tw = Math.ceil(textWidth(ctx, env, label0, size));
  const bh = Math.max(px, box.height) + 8;
  const bw = 4 + px + 4 + tw + 4;
  const bx = W - 4 - bw;
  const by = H - 4 - bh;
  fillBox(ctx, bx, by, bw, bh, 4, '#000000', 140);
  const custom = iconEnv && iconEnv.customIcons && iconEnv.customIcons.get('muxmedia/playtime');
  if (custom) drawGlyph(ctx, t, 'muxmedia', 'playtime', bx + 4, by + Math.floor((bh - px) / 2), px, col(t, 'listIcon.normal'));
  else drawIcon(ctx, builtInIcon(t.icons, 'muxlaunch', 'history'), bx + 4, by + Math.floor((bh - px) / 2), px, col(t, 'listIcon.normal'), t.icons.stroke);
  label(ctx, env, label0, size, bx + 4 + px + 4, by, bh, text, 'left');
  // Timeline: W - 8 wide, 58 + 2 * 5 tall, 4 px above the badge.
  const padX = 8;
  const padY = 5;
  const th = 58 + padY * 2;
  const tl = { x: 4, y: by - 4 - th, w: W - 8, h: th };
  fillBox(ctx, tl.x, tl.y, tl.w, tl.h, 4, '#000000', 140);
  const trackW = tl.w - padX * 2;
  const barH = Math.max(5, Math.min(20, L.overlay.barProgressHeight));
  const barY = tl.y + padY + Math.floor((28 - barH) / 2);
  const r = Math.min(L.overlay.barProgressRadius, barH / 2);
  fillBox(ctx, tl.x + padX, barY, trackW, barH, r, col(t, 'bar.track'), col(t, 'bar.trackAlpha'));
  fillBox(ctx, tl.x + padX, barY, Math.round(trackW * 0.38), barH, r, col(t, 'bar.value'), col(t, 'bar.valueAlpha'));
  label(ctx, env, '08:41', size, tl.x + padX, tl.y + padY + 29, box.height, text, 'left');
  label(ctx, env, '23:05', size, tl.x + tl.w - padX, tl.y + padY + 29, box.height, text, 'right');
  hit('ovVideo', 0, tl.y, W, H - tl.y);
}

// ---------------------------------------------------------------- overlays

export const OVERLAYS = [
  ['none', 'None'],
  ['message', 'Message'],
  ['help', 'Help'],
  ['dialog', 'Confirm'],
  ['volume', 'Volume'],
  ['brightness', 'Brightness'],
  ['progress', 'Progress'],
  ['keyboard', 'Keyboard'],
  ['loading', 'Loading'],
  ['charging', 'Charging'],
  ['terminal', 'Terminal'],
  ['video', 'Video player'],
  ['bootlogo', 'Boot logo'],
  ['reboot', 'Reboot'],
  ['shutdown', 'Shutdown'],
  ['bootcharge', 'Charge at boot'],
];

// The pictures shown outside the frontend, by overlay: the boot logo, the
// reboot and shutdown splashes, and the bootloader's charge picture.
export const SPLASH_OVERLAYS = { bootlogo: 'bootlogo', reboot: 'reboot', shutdown: 'shutdown', bootcharge: 'charge' };

function dim(ctx, a) {
  if (a <= 0) return;
  ctx.rect(0, 0, SCREEN.w, SCREEN.h, 0, '#000000', a);
}

function frame(ctx, x, y, w, h, r, width, colour, a) {
  if (a <= 0 || width <= 0) return;
  borderBox(ctx, x, y, w, h, r, 'frame', width, colour, a);
}

function hline(ctx, x, y, w, colour, a) {
  if (a <= 0) return;
  ctx.rect(x, y, w, 1, 0, colour, a);
}

// A row of footer-style hints (glyph + text), centred in [x, x + w].
// Inside the help window and dialogs the text uses the screen (list) font,
// not the footer's.
// `items`: [glyph, text] pairs, or a number for room taken by something
// not drawn. `textY`: where the text's line starts, if not centred in the row.
function hintRow(ctx, t, env, items, x, y, w, h, textY = null) {
  // Hidden hints have zero glyph and text alpha, which collapses them.
  if (t.footer.hints === 'hidden') return;
  const size = t.font.list;
  const px = L_hint(t);
  const sp = t.geo.hintSpacing;
  const parts = items.map((it) => (typeof it === 'number' ? { space: it } : { g: it[0], text: it[1], w: textWidth(ctx, env, it[1], size) }));
  const total = parts.reduce((n, p) => n + (p.space ?? sp + px + 6 + p.w + sp), 0);
  let cx = x + Math.floor((w - total) / 2);
  for (const p of parts) {
    if (p.space !== undefined) {
      cx += p.space;
      continue;
    }
    cx += sp;
    drawGlyph(ctx, t, 'footer', p.g, cx, y + flexCentre(h, px), px, col(t, `hint.${p.g}.glyph`), px, col(t, `hint.${p.g}.glyph`));
    cx += px + 6;
    if (textY === null) label(ctx, env, p.text, size, cx, y, h, col(t, `hint.${p.g}.text`), 'left');
    else label(ctx, env, p.text, size, cx, textY, lineHeightOf(env, size), col(t, `hint.${p.g}.text`), 'left');
    cx += p.w + sp;
  }
}

function L_hint(t) {
  return layout(t).hint.iconPx;
}

// Wrap text into lines no wider than maxW.
function wrapLines(ctx, env, text, size, maxW) {
  const font = consoleFont(env, size);
  if (!font) return [text];
  return layoutLabel(font, text, 0, 0, Math.round(maxW), { wrap: true }).map((l) => l.text);
}

// The message box (toasts and notices): common/ui/common.c build_message_panel.
function drawMessage(ctx, t, L, env) {
  const o = L.overlay;
  const size = t.font.list;
  const box = lineBox(env.metrics, size);
  const w = SCREEN.w - 25;
  const h = 2 * 2 + o.msgPadTop + box.height + o.msgPadBottom;
  const x = mid(SCREEN.w, w);
  const y = SCREEN.h - L.footer.h - 5 - h;
  fillBox(ctx, x, y, w, h, o.msgRadius, col(t, 'msg.fill'), col(t, 'msg.fillAlpha'));
  frame(ctx, x, y, w, h, o.msgRadius, 2, col(t, 'msg.border'), col(t, 'msg.borderAlpha'));
  // The label (screen width - 50, left-aligned, 4 px side padding) is centred
  // in the panel.
  const lx = x + 2 + Math.floor((w - 4 - (SCREEN.w - 50)) / 2) + 4;
  label(ctx, env, 'Settings saved', size, lx, y + 2 + o.msgPadTop, box.height, col(t, 'msg.text'), 'left', SCREEN.w - 58);
  hit('ovMessage', x, y, w, h);
}

// The help window: a fixed dark veil, then a window at 90% of the screen.
// The help texts: musth's own sample text, of the same length and in as
// many paragraphs as the frontend's for that screen, so the window lays it
// out as it would (lines, and whether the Scroll hint stays). The console
// shows its own words, and the preview says so.
const HELP = {
  main: { title: 'Explore Content', text: 'Sample text: on the console, this window holds the help for the focused items.\n\nHere musth shows a sample of the same length, so the lines fall the same.' },
  content: { title: TITLES.content, text: 'Sample text. On the console, this window explains the screen behind it, in words the frontend has for it; musth shows a text of the same length, so the lines wrap as they would.\n\nWords wrap where LVGL would wrap them, in this font and size, and when the text grows too long for the window, the Scroll hint shows up as well.\n\nWhat the console says is its own wording: bring up this window on the device to read it, with the menu and theme set up as you like.' },
};

function drawHelp(ctx, t, L, env, screen) {
  const o = L.overlay;
  dim(ctx, 155);
  // The veil panel has a 1 px black border at the same opacity.
  borderBox(ctx, 0, 0, SCREEN.w, SCREEN.h, 0, 'full', 1, '#000000', 155);
  const w = Math.round(SCREEN.w * 0.9);
  const h = Math.round(SCREEN.h * 0.9);
  const x = mid(SCREEN.w, w);
  const y = mid(SCREEN.h, h);
  fillBox(ctx, x, y, w, h, o.helpRadius, col(t, 'help.fill'), col(t, 'help.fillAlpha'));
  frame(ctx, x, y, w, h, o.helpRadius, 2, col(t, 'help.border'), col(t, 'help.borderAlpha'));
  const size = t.font.list;
  const box = lineBox(env.metrics, size);
  const padX = Math.round(SCREEN.w * 0.025);
  const inner = w - 4 - 2 * padX;
  const ix = x + 2 + padX;
  // What the frontend shows: over Explore its own help under the screen's
  // title (module/muxplore.c, muxplore.title); elsewhere the main menu's
  // help for its Explore item, titled with the item (muxlaunch).
  const own = HELP[screen === 'content' ? 'content' : 'main'];
  note(ctx, 'The help text is a sample of the same length; the console shows its own words.');
  // The title label has 8 px padding above and below and a 1 px bottom
  // border, which LVGL counts on every side of the content area.
  const titleH = box.height + 16 + 2;
  label(ctx, env, own.title, size, x + w / 2, y + 2 + 1 + 8, box.height, col(t, 'help.title'), 'center', inner);
  hline(ctx, ix, y + 2 + titleH - 1, inner, col(t, 'help.border'), col(t, 'help.borderAlpha'));
  const text = own.text;
  const gap = Math.round(SCREEN.h * 0.03);
  const lines = wrapLines(ctx, env, text, size, inner);
  // The hint bar: 8 px padding above and below and a 1 px top border, again
  // counted on both sides, around its tallest hint. A hint label has twice
  // the footer text paddings above and below. With the hints hidden their
  // labels are 0 px wide, so each wraps one letter to a line.
  const lh = lineHeightOf(env, size);
  const textPad = 2 * (t.geo.footerTextPadTop + t.geo.footerTextPadBottom);
  // Over the picture main menu the hints follow its own screen file, which
  // hides them unless the menu shows them (scheme.js picturesIni).
  const hidden = t.footer.hints === 'hidden' || (screen === 'main' && t.launcher.layout === 'pictures' && !t.menu.hints);
  const place = (scroll) => {
    const texts = scroll ? ['Scroll', 'Close'] : ['Close'];
    const labelH = (hidden ? Math.max(...texts.map((s) => cps(s).length)) : 1) * lh + textPad;
    const hintH = hidden ? labelH : Math.max(L_hint(t), labelH);
    const ey = y + h - 2 - (hintH + 16 + 2);
    // The text panel takes the height left between the title and the bar.
    const cy = y + 2 + titleH + gap;
    return { labelH, hintH, ey, cy, ch: ey - gap - cy };
  };
  // nav.c show_info_box: the window is laid out with the Scroll hint as it
  // stands (shown, the first time), and the hint stays only if the text then
  // runs past its panel.
  const first = place(true);
  const scroll = lines.length * lh + (lines.length - 1) * 5 > first.ch;
  const { labelH, hintH, ey, cy, ch } = scroll ? first : place(false);
  hit('ovHelpText', ix, cy, inner, ch);
  ctx.save();
  ctx.clipRect(ix, cy, inner, ch);
  let ty = cy;
  for (const ln of lines) {
    label(ctx, env, ln, size, ix, ty, box.height, col(t, 'help.text'), 'left');
    ty += box.height + 5;
  }
  ctx.restore();
  hline(ctx, ix, ey, inner, col(t, 'help.border'), col(t, 'help.borderAlpha'));
  // Before Close the bar keeps the "Preview" hint with its glyph hidden and
  // its text emptied (muxshare.c), so only the label's right padding, the
  // hint spacing, still takes room.
  const textY = ey + 1 + 8 + Math.trunc((hintH - labelH) / 2) + 2 * t.geo.footerTextPadTop;
  const items = [...(scroll ? [['ud', 'Scroll']] : []), t.geo.hintSpacing, ['b', 'Close']];
  if (!hidden) hintRow(ctx, t, env, items, ix, ey + 1 + 8, inner, hintH, textY);
  hit('ovHelp', x, y, w, h);
}

// Confirm dialogs: common/ui/dialogue.c dialogue_init.
function drawDialog(ctx, t, L, env) {
  const o = L.overlay;
  dim(ctx, col(t, 'dlg.dim'));
  const size = t.font.list;
  const box = lineBox(env.metrics, size);
  const fbox = Math.max(L_hint(t), lineBox(env.metrics, t.font.list).height);
  const w = Math.round(SCREEN.w * 0.6);
  const optH = box.height + 12;
  const h = 2 + (box.height + 16) + 8 + 2 * optH + 8 + 1 + (fbox + 16);
  const x = mid(SCREEN.w, w);
  const y = mid(SCREEN.h, h);
  fillBox(ctx, x, y, w, h, o.dlgRadius, col(t, 'dlg.fill'), col(t, 'dlg.fillAlpha'));
  frame(ctx, x, y, w, h, o.dlgRadius, 1, col(t, 'dlg.border'), col(t, 'dlg.borderAlpha'));
  const ix = x + 1 + 16;
  const inner = w - 2 - 32;
  let cy = y + 1;
  label(ctx, env, 'Confirm Reboot', size, x + w / 2, cy + 8, box.height, col(t, 'dlg.title'), 'center', inner);
  cy += box.height + 16;
  hline(ctx, ix, cy - 1, inner, col(t, 'dlg.border'), col(t, 'dlg.borderAlpha'));
  cy += 8;
  [['Yes', false], ['No', true]].forEach(([text, sel]) => {
    if (sel) fillBox(ctx, ix, cy, inner, optH, o.dlgSelRadius, col(t, 'dlg.selection'), col(t, 'dlg.selectionAlpha'));
    label(ctx, env, text, size, x + w / 2, cy, optH, sel ? col(t, 'dlg.option') : col(t, 'dlg.text'), 'center', inner);
    cy += optH;
  });
  cy += 8;
  hline(ctx, ix, cy, inner, col(t, 'dlg.border'), col(t, 'dlg.borderAlpha'));
  hintRow(ctx, t, env, [['a', 'Select'], ['b', 'Back']], ix, cy + 1, inner, fbox + 16);
  hit('ovDialog', x, y, w, h);
}

// Volume and brightness: common/ui/common.c, one set of BAR_* keys for both.
function drawBar(ctx, t, L, env, kind) {
  const o = L.overlay;
  const w = o.barWidth;
  const h = o.barHeight;
  const x = mid(SCREEN.w, w);
  const y = o.barY;
  fillBox(ctx, x, y, w, h, o.barRadius, col(t, 'bar.fill'), col(t, 'bar.fillAlpha'));
  frame(ctx, x, y, w, h, o.barRadius, 2, col(t, 'bar.border'), col(t, 'bar.borderAlpha'));
  // The icon is the system's bar/volume_N or bright_N glyph (replaceable in
  // the Icons tab); this stand-in only marks its place and colour.
  const ip = Math.min(h - 8, 28);
  const pw = Math.min(o.barProgressWidth, w - 4);
  const free = w - 4 - ip - pw;
  const gap = Math.max(0, Math.floor(free / 3));
  const icx = x + 2 + gap;
  const iconColour = col(t, 'bar.iconAlpha') > 0 ? col(t, 'bar.icon') : '#ffffff';
  const cy = y + h / 2;
  hit('ovBarIcon', icx - 2, y, ip + 4, h);
  // The theme's own bar icon if it has one, else the console's (its own
  // theme's, read from a connected console), else a stand-in. Where the icon
  // sits in the bar is the preview's estimate, not checked on a capture.
  const glyph = `${kind === 'volume' ? 'volume' : 'bright'}_2`;
  const own = iconEnv && iconEnv.customIcons && iconEnv.customIcons.get(`bar/${glyph}`);
  const fromConsole = env.console && env.console.icons[`bar-${glyph.replace('_', '-')}`];
  if (own) {
    drawGlyph(ctx, t, 'bar', glyph, icx, Math.round(cy - ip / 2), ip, iconColour);
  } else if (fromConsole && fromConsole.kind === 'svg') {
    const native = svgSize(fromConsole.svg);
    const [sw, sh] = native ? svgTargetSize(Math.trunc(native[0]), Math.trunc(native[1]), ip) : [ip, ip];
    const pxs = native && svgPixels(ctx, fromConsole.svg, sw, sh);
    // LATE: this frame ran out of time (svgPixels says so); the next draws it.
    if (pxs && pxs !== LATE) ctx.pixels(pxs, Math.round(icx + ip / 2 - sw / 2), Math.round(cy - sh / 2), col(t, 'bar.iconAlpha') > 0 ? iconColour : null);
    else if (pxs !== LATE) note(ctx, 'The console’s volume and brightness icons use SVG features the preview does not draw the console’s way.');
  } else if (fromConsole) {
    note(ctx, 'The console’s volume and brightness icons are pictures, drawn here by the browser.');
    ctx.approx({ x: icx, y: Math.round(cy - ip / 2), w: ip, h: ip }, (c) => c.drawImage(fromConsole.img, icx, Math.round(cy - ip / 2), ip, ip), `con:${glyph}`);
  }
  if (!own && !fromConsole) note(ctx, 'The volume and brightness icons are the console’s own; a stand-in is shown.');
  if (!own && !fromConsole) ctx.approx({ x: icx - 2, y: y, w: ip + 4, h }, (ctx) => {
    ctx.save();
    ctx.strokeStyle = iconColour;
    ctx.fillStyle = iconColour;
    ctx.lineWidth = 2;
    if (kind === 'volume') {
      ctx.beginPath();
      ctx.moveTo(icx + ip * 0.15, cy - ip * 0.15);
      ctx.lineTo(icx + ip * 0.35, cy - ip * 0.15);
      ctx.lineTo(icx + ip * 0.6, cy - ip * 0.38);
      ctx.lineTo(icx + ip * 0.6, cy + ip * 0.38);
      ctx.lineTo(icx + ip * 0.35, cy + ip * 0.15);
      ctx.lineTo(icx + ip * 0.15, cy + ip * 0.15);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(icx + ip * 0.62, cy, ip * 0.3, -0.8, 0.8);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(icx + ip / 2, cy, ip * 0.2, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(icx + ip / 2 + Math.cos(a) * ip * 0.32, cy + Math.sin(a) * ip * 0.32);
        ctx.lineTo(icx + ip / 2 + Math.cos(a) * ip * 0.46, cy + Math.sin(a) * ip * 0.46);
        ctx.stroke();
      }
    }
    ctx.restore();
  });
  const bx = icx + ip + gap;
  const bh = o.barProgressHeight;
  const by = Math.round(cy - bh / 2);
  fillBox(ctx, bx, by, pw, bh, o.barProgressRadius, col(t, 'bar.track'), col(t, 'bar.trackAlpha'));
  // The level (env.level, 0-100; 60 unless given) as the console fills
  // the bar: one pixel more than the share of the width, never past the
  // end (checked on captures at 44 and 100).
  const level = Math.max(0, Math.min(100, env.level ?? 60));
  fillBox(ctx, bx, by, level > 0 ? Math.min(pw, Math.floor((pw * level) / 100) + 1) : 0, bh, o.barProgressRadius, col(t, 'bar.value'), col(t, 'bar.valueAlpha'));
  hit('ovBar', x, y, w, h);
}

// Task progress (theme install, extraction): help window colours, bar colours,
// dialogue dimming; it has no keys of its own.
function drawProgress(ctx, t, L, env) {
  const o = L.overlay;
  dim(ctx, col(t, 'dlg.dim'));
  const size = t.font.list;
  const box = lineBox(env.metrics, size);
  const w = Math.round(SCREEN.w * 0.8);
  const h = 2 + 16 + box.height + 12 + box.height + 12 + 14 + 12 + box.height + 16;
  const x = mid(SCREEN.w, w);
  const y = mid(SCREEN.h, h);
  fillBox(ctx, x, y, w, h, o.helpRadius, col(t, 'help.fill'), col(t, 'help.fillAlpha'));
  frame(ctx, x, y, w, h, o.helpRadius, 2, col(t, 'help.border'), col(t, 'help.borderAlpha'));
  const ix = x + 18;
  const inner = w - 36;
  let cy = y + 10;
  label(ctx, env, 'Installing Theme', size, x + w / 2, cy, box.height, col(t, 'help.title'), 'center', inner);
  cy += box.height + 12;
  label(ctx, env, 'Extracting archive', size, ix, cy, box.height, col(t, 'item.text'), 'left', inner);
  cy += box.height + 12;
  fillBox(ctx, ix, cy, inner, 14, o.barProgressRadius, col(t, 'bar.track'), col(t, 'bar.trackAlpha'));
  fillBox(ctx, ix, cy, Math.round(inner * 0.45), 14, o.barProgressRadius, col(t, 'bar.value'), col(t, 'bar.valueAlpha'));
  cy += 14 + 12;
  label(ctx, env, '45%', size, ix, cy, box.height, col(t, 'help.text'), 'left', inner);
  hit('ovProgress', x, y, w, h);
}

// On-screen keyboard as the content search opens it (module/ui/ui_muxsearch.c,
// common/ui/osk.c): a black veil at 128 over the screen, then a column of
// the input field, the keys (5/6 by 5/9 of the screen) and a row of hints,
// 5 px apart and centred. Compared with a console capture.
const OSK_ROWS = [['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'], ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'], ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', "'"], ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '/'], ['abc', ' ', 'OK']];
const OSK_UNITS = [null, null, null, null, [2, 7, 2]];
function drawKeyboard(ctx, t, L, env) {
  const o = L.overlay;
  dim(ctx, 128);
  const size = t.font.list;
  const box = lineBox(env.metrics, size);
  const w = Math.floor((SCREEN.w * 5) / 6);
  const h = Math.floor((SCREEN.h * 5) / 9);
  // in a flex column, centred by the flex rule, not by alignment
  const x = Math.floor((SCREEN.w - w) / 2);
  const eh = box.height + 12 + 4; // line height + 12 + the 2 px border twice
  // The keyboard's hint glyphs are footer SVGs loaded with no size, so the
  // SVG decoder fits them to 3/4 of the item height (common/ui/osk.c,
  // common/display/svg.c svg_target_size), whatever [glyph] FOOTER says.
  const px = Math.floor((L.content.itemH * 3) / 4);
  const glyphs = t.footer.hints !== 'hidden';
  const hh = Math.max(glyphs ? px : 0, box.height);
  const ey = 5 + Math.floor((SCREEN.h - 10 - (eh + 5 + h + 5 + hh)) / 2);
  const y = ey + eh + 5;
  // The field: typed text starts 6 px inside the border, top-left (fixed).
  fillBox(ctx, x, ey, w, eh, o.oskRadius, col(t, 'osk.fill'), col(t, 'osk.fillAlpha'));
  frame(ctx, x, ey, w, eh, o.oskRadius, 2, col(t, 'osk.border'), col(t, 'osk.borderAlpha'));
  label(ctx, env, env.oskText ?? 'aster', size, x + 2 + 6, ey + 2 + 6, box.height, col(t, 'osk.text'), 'left');
  fillBox(ctx, x, y, w, h, o.oskRadius, col(t, 'osk.fill'), col(t, 'osk.fillAlpha'));
  frame(ctx, x, y, w, h, o.oskRadius, 2, col(t, 'osk.border'), col(t, 'osk.borderAlpha'));
  // lv_btnmatrix: padding 10 left/top, 5 right/bottom, 10 px gaps; widths in
  // units (the bottom row is 2:7:2).
  const gap = 10;
  const cw = w - 15 - 4;
  const ch = h - 15 - 4;
  const rowsNoGap = ch - gap * (OSK_ROWS.length - 1);
  OSK_ROWS.forEach((keys, r) => {
    const ky = y + 10 + Math.floor((rowsNoGap * r) / OSK_ROWS.length) + r * gap;
    const kh = y + 10 + Math.floor((rowsNoGap * (r + 1)) / OSK_ROWS.length) + r * gap - ky;
    const units = OSK_UNITS[r] || keys.map(() => 1);
    const total = units.reduce((a, b) => a + b, 0);
    const colsNoGap = cw - gap * (keys.length - 1);
    let before = 0;
    keys.forEach((k, i) => {
      const kx = x + 10 + Math.floor((colsNoGap * before) / total) + i * gap;
      before += units[i];
      const kw = x + 10 + Math.floor((colsNoGap * before) / total) + i * gap - kx;
      const focused = r === 0 && i === 0;
      fillBox(ctx, kx, ky, kw, kh, o.oskKeyRadius, focused ? col(t, 'osk.keyFocus') : col(t, 'osk.key'), focused ? col(t, 'osk.keyFocusAlpha') : col(t, 'osk.keyAlpha'));
      if (focused) frame(ctx, kx, ky, kw, kh, o.oskKeyRadius, 3, col(t, 'osk.keyBorderFocus'), col(t, 'osk.keyBorderFocusAlpha'));
      else frame(ctx, kx, ky, kw, kh, o.oskKeyRadius, 1, col(t, 'osk.keyBorder'), col(t, 'osk.keyBorderAlpha'));
      if (k !== ' ') label(ctx, env, k, Math.min(size, kh - 4), kx + kw / 2, ky, kh, focused ? col(t, 'osk.textFocus') : col(t, 'osk.text'), 'center');
    });
  });
  // The keyboard's own hints: footer icons, 7 px to the text, 23 px between
  // pairs, in the key text colour.
  // With the footer hints hidden their glyphs are hidden too, and a hidden
  // glyph takes no room in the row (NAV_*_GLYPH_ALPHA 0, osk.c).
  const gw = glyphs ? px + 7 : 0;
  const lh = lineHeightOf(env, size);
  const hints = [['a', 'Type'], ['b', 'Backspace'], ['x', 'Cancel'], ['y', 'Space']].map(([g, text]) => ({ g, text, w: textWidth(ctx, env, text, size) }));
  const rowW = hints.reduce((n, p) => n + gw + p.w, 0) + 23 * (hints.length - 1);
  let hx = Math.floor((SCREEN.w - rowW) / 2);
  const hy = y + h + 5;
  for (const p of hints) {
    const gc = col(t, `hint.${p.g}.glyph`);
    if (glyphs) drawGlyph(ctx, t, 'footer', p.g, hx, hy + flexCentre(hh, px), px, gc, px, gc);
    label(ctx, env, p.text, size, hx + gw, hy + flexCentre(hh, lh), lh, col(t, 'osk.text'), 'left');
    hx += gw + p.w + 23;
  }
  hit('ovKeyField', x, ey, w, eh);
  hit('ovKeyPanel', x, y, w, h);
  hit('ovKeyboard', x, ey, w, hy + hh - ey);
  hit('ovKeyHints', Math.floor((SCREEN.w - rowW) / 2), hy, rowW, hh);
}

// Full-screen windows: muxmessage (content loading and other waits) and
// muxcharge, each with a band a third (a quarter) of the screen tall,
// moved from the centre by its Y key.
function drawFullScreen(ctx, t, L, env, kind) {
  const o = L.overlay;
  const p = kind === 'loading' ? 'load' : 'charge';
  if (kind === 'charging') {
    // muxcharge (module/ui/ui_muxcharge.c): the screen in the theme's
    // background colour, a panel in the charger colour at its opacity, the
    // charging wallpaper in it (tinted by IMAGE_LIST_RECOLOUR when its
    // opacity is above 0), and the text band, in the charger colour again.
    ctx.clear(col(t, 'screen.background'));
    fillBox(ctx, 0, 0, SCREEN.w, SCREEN.h, 0, col(t, 'charge.fill'), col(t, 'charge.fillAlpha'));
    chargeWallpaper(ctx, t, env);
  } else {
    fillBox(ctx, 0, 0, SCREEN.w, SCREEN.h, 0, col(t, `${p}.fill`), col(t, `${p}.fillAlpha`));
  }
  const bh = kind === 'loading' ? Math.floor(SCREEN.h / 3) : Math.floor(SCREEN.h / 4);
  const by = mid(SCREEN.h, bh) + (kind === 'loading' ? o.loadY : o.chargeY);
  const size = t.font.list;
  const box = lineBox(env.metrics, size);
  if (kind === 'loading') {
    // The label is as tall as the band and LVGL draws text from the top of a
    // label, so the text sits at the top of the band, centred across.
    label(ctx, env, 'Content is loading…', size, SCREEN.w / 2, by, box.height, col(t, 'load.text'), 'center', SCREEN.w - 25);
  } else {
    fillBox(ctx, 0, by, SCREEN.w, bh, 0, col(t, 'charge.fill'), col(t, 'charge.fillAlpha'));
    // A charging screen font of its own (font/muxcharge.ttf) when one is set.
    const ce = env.chargeFontBytes ? { ...env, fontBytes: env.chargeFontBytes } : env;
    const cbox = { height: lineHeightOf(ce, size) };
    label(ctx, ce, 'Capacity: 86%', size, SCREEN.w / 2, by + bh / 2 - cbox.height, cbox.height, col(t, 'charge.text'), 'center');
    label(ctx, ce, 'Voltage: 4.02 V', size, SCREEN.w / 2, by + bh / 2, cbox.height, col(t, 'charge.text'), 'center');
  }
  hit(kind === 'loading' ? 'ovLoading' : 'ovCharging', 0, 0, SCREEN.w, SCREEN.h);
}

// The wallpaper the charging screen finds: its own, else every screen's
// image/wall/default.png when the theme writes one (a picture, a
// decoration, or the first frame of an every-screen video); a flat or
// gradient background alone writes no picture, so there is none. With an
// every-screen video and Video Wallpaper on, the video plays here too.
function chargeWallpaper(ctx, t, env) {
  const own = t.wallpaper.screens.charge.kind !== 'same';
  const m = t.wallpaper.motion;
  if (!own && motionOn(t) && m.scope === 'all' && !env.stillBackground) {
    paintMotionBackground(ctx, t, env);
  } else if (own || t.wallpaper.mode === 'image' || t.wallpaper.decor) {
    drawWallpaper(ctx, t, env, 'charge');
  } else return;
  const a = col(t, 'boxart.tintAlpha');
  if (a > 0) fillBox(ctx, 0, 0, SCREEN.w, SCREEN.h, 0, col(t, 'boxart.tint'), a);
}

function drawOverlay(ctx, t, L, env, kind, screen) {
  if (kind === 'message') drawMessage(ctx, t, L, env);
  else if (kind === 'help') drawHelp(ctx, t, L, env, screen);
  else if (kind === 'dialog') drawDialog(ctx, t, L, env);
  else if (kind === 'volume' || kind === 'brightness') drawBar(ctx, t, L, env, kind);
  else if (kind === 'progress') drawProgress(ctx, t, L, env);
  else if (kind === 'keyboard') drawKeyboard(ctx, t, L, env);
  else if (kind === 'loading' || kind === 'charging') drawFullScreen(ctx, t, L, env, kind);
  else if (kind === 'terminal') drawTerminal(ctx, t, L);
  else if (kind === 'video') drawVideo(ctx, t, L, env);
  else if (SPLASH_OVERLAYS[kind]) {
    // Shown instead of the frontend: only the picture's own parts are listed.
    if (regions) regions.length = 0;
    drawSplash(ctx, t, env, SPLASH_OVERLAYS[kind]);
  }
}

// ---------------------------------------------------------------- boot, charge, reboot and shutdown

const CONSOLE_OWN = {
  bootlogo: 'The console\'s own boot logo',
  reboot: 'The console\'s own restart picture',
  shutdown: 'The console\'s own shutdown picture',
};

// One of the pictures shown outside the frontend, as the console shows it:
// drawn from the scene, your own picture over the background colours, or
// (with nothing written) the console's own, only named here. With no
// charge picture of its own the console copies the boot logo
// (theme.sh UPDATE_BOOTLOGO).
export function drawSplash(ctx, t, env, role, { hits = true } = {}) {
  const b = t.boot[role];
  if (b.kind === 'console' && role === 'charge') {
    drawSplash(ctx, t, env, 'bootlogo', { hits: false });
    if (hits) hit('bootConsole', 0, 0, SCREEN.w, SCREEN.h);
    return;
  }
  if (b.kind === 'console') {
    ctx.clear('#000000');
    label(ctx, env, CONSOLE_OWN[role], 18, SCREEN.w / 2, SCREEN.h / 2 - 12, 24, '#8a8a8a', 'center', SCREEN.w - 40);
    if (hits) hit('bootConsole', 0, 0, SCREEN.w, SCREEN.h);
    return;
  }
  const ops = splashOps(b.layers, (slot) => col(t, slot), t.name, { backdrop: true });
  // The picture as exported (ui.js, composed by compose.js), placed as it is.
  const pic = env.pictures && env.pictures.splash && env.pictures.splash[role];
  if (b.kind === 'image') {
    const bg = ops[0];
    fillBox(ctx, 0, 0, SCREEN.w, SCREEN.h, 0, bg.fill, 255, bg.fillEnd);
    const img = env.bootImages && env.bootImages[role];
    if (pic) ctx.pixels(pic, 0, 0);
    else if (img) ctx.approx({ x: 0, y: 0, w: SCREEN.w, h: SCREEN.h }, (c) => c.drawImage(img, 0, 0, SCREEN.w, SCREEN.h), `img:${idOf(img)}`);
    if (hits) {
      hit('bootBackdrop', 0, 0, SCREEN.w, SCREEN.h);
      hit('bootPicture', 0, 0, SCREEN.w, SCREEN.h);
    }
    return;
  }
  if (pic) {
    ctx.pixels(pic, 0, 0);
    if (hits) for (const o of ops) hit(o.part, o.x, o.y, o.w, Math.max(o.h, 6));
    return;
  }
  drawSplashOps(ctx, env, ops, hits);
}

// The drawn picture alone, as exported (the page bakes it to a PNG).
export function drawSplashOps(ctx, env, ops, hits = false) {
  for (const o of ops) {
    if (o.op === 'rect') fillBox(ctx, o.x, o.y, o.w, o.h, o.r, o.fill, o.alpha, o.fillEnd);
    else if (o.op === 'line') {
      ctx.rect(o.x, o.y, o.w, o.h, 0, o.colour, 255);
    } else if (o.op === 'text') {
      const x = o.align === 'left' ? o.x : o.align === 'right' ? o.x + o.w : o.x + o.w / 2;
      label(ctx, env, o.text, o.size, x, o.y, o.h, o.colour, o.align, o.w);
    }
    if (hits) hit(o.part, o.x, o.y, o.w, Math.max(o.h, 6));
  }
}

// ---------------------------------------------------------------- picture menu

// Where a picture's text operation is drawn and how wide it may run.
// `indent` (a list's rows without the mark keep its room) moves left-aligned
// text right by that width and takes it off the width; it means nothing to
// centred or right-aligned text, which keeps its place and its full width.
export function textOpPlace(o, indentWidth = 0) {
  const dx = o.align === 'left' ? indentWidth : 0;
  return { x: o.align === 'left' ? o.x + dx : o.align === 'right' ? o.x + o.w : o.x + o.w / 2, maxW: o.w - dx };
}

// One menu picture: the user's own picture for the item, or the scene drawn
// from the template. `backdrop: false` leaves the scene's backdrop out (a
// moving background plays behind the pictures). env.menuImages holds the
// decoded own pictures ({ own: { item: image }, backdrop: image }).
export function drawMenuPicture(ctx, t, env, focus, { backdrop = true } = {}) {
  const item = MENU_ITEMS[focus] || MENU_ITEMS[0];
  const imgs = env.menuImages || {};
  const own = imgs.own && imgs.own[item];
  if (own) {
    ctx.approx({ x: 0, y: 0, w: SCREEN.w, h: SCREEN.h }, (c) => c.drawImage(own, 0, 0, SCREEN.w, SCREEN.h), `img:${idOf(own)}`);
    hit('menuPictures', 0, 0, SCREEN.w, SCREEN.h);
    return;
  }
  const ops = sceneOps(t, focus, (slot) => col(t, slot), { backdrop });
  // The backdrop and backdrop picture cover the screen: listed as parts, but
  // under the "Menu pictures" area so a click on empty space selects that.
  for (const role of ['backdrop', 'image']) {
    const l = templateLayers(t).find((x) => x.role === role);
    if (l && (role === 'backdrop' || t.menu.backdrop)) hit(l.part, 0, 0, SCREEN.w, SCREEN.h);
  }
  hit('menuPictures', 0, 0, SCREEN.w, SCREEN.h);
  // The picture as exported (ui.js, composed by compose.js), shown as the
  // console shows a PNG: placed as it is and blended where it is open.
  const pic = env.pictures && env.pictures.menu;
  if (pic) {
    ctx.pixels(pic, 0, 0);
    for (const o of ops) if (o.hit !== false) hit(o.part, o.x, o.y, o.w, Math.max(o.h, 6), o.name ? { name: o.name, group: o.group } : {});
    return;
  }
  for (const o of ops) {
    if (o.op === 'rect') {
      fillBox(ctx, o.x, o.y, o.w, o.h, o.r, o.fill, o.alpha, o.fillEnd);
      if (o.border > 0) borderBox(ctx, o.x, o.y, o.w, o.h, o.r, 'frame', o.border, o.borderColour);
    } else if (o.op === 'line') {
      ctx.rect(o.x, o.y, o.w, o.h, 0, o.colour, 255);
    } else if (o.op === 'text') {
      const at = textOpPlace(o, o.indent ? textWidth(ctx, env, o.indent, o.size) : 0);
      label(ctx, env, o.text, o.size, at.x, o.y, o.h, o.colour, o.align, at.maxW);
    } else if (o.op === 'icon') {
      drawGlyph(ctx, t, o.group, o.name, o.x, o.y, o.size, o.colour, o.size, o.colour, o.focused);
    } else if (o.op === 'image' && imgs.backdrop) {
      ctx.approx({ x: o.x, y: o.y, w: o.w, h: o.h }, (c) => {
        c.globalAlpha = alpha(o.alpha);
        c.drawImage(imgs.backdrop, o.x, o.y, o.w, o.h);
      }, `backdrop:${idOf(imgs.backdrop)}:${o.alpha}`);
    }
    if (o.hit !== false) hit(o.part, o.x, o.y, o.w, Math.max(o.h, 6), o.name ? { name: o.name, group: o.group } : {});
  }
}

// The main menu in the Pictures layout: the background (a moving one plays
// under the pictures), the focused item's picture, and the header and footer
// the frontend still draws live on top.
function drawPicturesMain(ctx, t, env, focus) {
  const moving = motionOn(t) && !env.stillBackground;
  drawMenuPicture(ctx, t, env, focus, { backdrop: !motionOn(t) });
  return moving;
}

// What the frame takes from a connected console (ui.js consoleView): its
// further settings, and its own system font in System font mode. Returns the
// theme to draw (a copy where a setting changes it) and fills env. The
// console's files are only ever in env, never in the theme.
export function applyConsole(t, env, con) {
  env.console = con;
  if (!con) return t;
  const s = con.settings;
  const notes = [];
  let out = t;
  // Configuration > Interface > List Glyphs off: the text takes the icon's
  // place (theme.c: list_pad_left becomes the glyph's left padding).
  if (s.listGlyph === 0 && t.list.glyphs) out = { ...out, list: { ...out.list, glyphs: false } };
  // Font mode 2, System: the frontend draws every section in its system
  // font at the console's sizes (font.c get_custom_section_size): its own
  // size setting, else the theme's, else 20, times its scale.
  if (con.font === '2') {
    const sys = con.fonts['font-system'];
    if (sys) {
      const scale = s.fontScale || 100;
      const size = (own, theme) => Math.trunc(((own > 0 ? own : theme > 0 ? theme : 20) * scale) / 100);
      out = { ...out, font: { ...out.font, list: size(s.fontList, t.font.list), header: size(s.fontHeader, t.font.header), footer: size(s.fontFooter, t.font.footer), panel: size(s.fontPanel, t.font.panel) } };
      env.fontBytes = sys.bytes;
      env.metrics = fontMetrics(sys.bytes);
      env.fontOwn = true;
      env.plainPanel = true;
      if (s.fontFace > 0 || s.fontWidth > 0 || s.fontItalic > 0) notes.push('The console sets a face, width or italic for its system font; the preview shows the font as it is.');
    } else notes.push('The console draws text in its system font, which could not be read; the theme font is shown.');
  } else if (con.font === '0' || con.font === '3') {
    notes.push('The console draws text in a font of its own choosing (language or added font); the theme font is shown.');
  }
  const read = [];
  if (con.fonts['font-system'] && con.font === '2') read.push('its system font');
  if (con.fonts['font-default']) read.push('the font of its passcode digits');
  if (Object.keys(con.icons).length) read.push('its volume and brightness icons');
  const set = [];
  if (s.clock === 0) set.push('clock off');
  if (s.headerTitle !== undefined) set.push(`screen title ${s.headerTitle ? 'on' : 'off'}`);
  if (s.battery !== undefined) set.push(`battery as ${['an icon', 'text', 'text and an icon', 'nothing'][s.battery]}`);
  if (s.listGlyph === 0) set.push('list icons off');
  if (con.font === '2' && (s.fontScale || 100) !== 100) set.push(`text at ${s.fontScale} %`);
  if (set.length) read.push(`its settings (${set.join(', ')})`);
  const list = read.length > 1 ? `${read.slice(0, -1).join(', ')} and ${read[read.length - 1]}` : read[0];
  if (read.length) notes.unshift(`Read from the console for this preview, kept in memory only: ${list}.`);
  if ((con.refused || []).some((n) => n.startsWith('bar-'))) notes.push('A volume or brightness icon of the console was not read (missing, too large, not a picture the console could show, or the read failed); a stand-in is shown for it.');
  env.consoleNotes = notes;
  return out;
}

// env: { family, metrics, wallpaper (image or null), showTitle, status, focus, overlay }
// One redraw: its drawing is held to exact/deadline.js REDRAW_MS.
export function drawScreen(ctx, theme, screen, env) {
  return redraw(() => drawScreenIn(ctx, theme, screen, env));
}
function drawScreenIn(ctx, theme, screen, env) {
  const t = theme;
  const L = layout(t);
  const focus = Math.max(0, Math.min(env.focus || 0, itemCount(screen, t, env.contentGames) - 1));
  regions = env.regions || null;
  iconEnv = env;
  for (const n of env.consoleNotes || []) note(ctx, n);
  ctx.save();
  drawBackground(ctx, t, env, screen);
  if (screen === 'main' && t.launcher.layout === 'pictures') {
    drawPicturesMain(ctx, t, env, focus);
  } else if (screen === 'main') {
    if (L.grid) drawGrid(ctx, t, L, env, focus);
    else drawList(ctx, t, L, env, MAIN_ITEMS, 'muxlaunch', L.list.width, focus);
  } else if (screen === 'settings') {
    drawList(ctx, t, L, env, SETTINGS_ITEMS, 'muxconfig', L.list.width, focus);
  } else if (screen === 'apps' && contentGridOn(t, 'apps')) {
    drawContentGrid(ctx, t, L, env, focus, APPS_ITEMS.map(([, name]) => [name, '', name]), 'Application');
  } else if (screen === 'apps') {
    drawList(ctx, t, L, env, APPS_ITEMS, 'muxapp', L.list.width, focus);
  } else if (screen === 'info') {
    drawList(ctx, t, L, env, INFO_ITEMS, 'muxinfo', L.list.width, focus);
  } else if (screen === 'passcode') {
    drawPasscode(ctx, t, L, focus, env);
  } else if (screen === 'search') {
    // Content search (muxsearch), which the keyboard opens from: its frame
    // only; its rows hold the console's own text, and are left empty here.
    hit('searchRows', 0, L.content.y, SCREEN.w, 3 * L.content.panel);
  } else if (contentGridOn(t, 'content', env.contentGames)) {
    // Explore's top level: system folders, a grid with no list under it.
    // Folders have no box art of the theme's (the console's own catalogue
    // may have some), so none is drawn; the counter shows on folders too
    // (Interface Options' folder counter, on by default).
    drawContentGrid(ctx, t, L, env, focus, PREVIEW_FOLDERS);
    if (env.counterVisible !== false) drawCounter(ctx, t, L, env, focus, PREVIEW_FOLDERS.length);
  } else {
    // The box art panel is brought to the front (common.c, STATIC_ALIGNMENT
    // 0-2), so names that reach under it are hidden by the picture.
    drawList(ctx, t, L, env, CONTENT_ITEMS, 'muxplore', L.plore.width, focus);
    drawBoxArt(ctx, t, L);
    if (env.counterVisible !== false) drawCounter(ctx, t, L, env, focus, CONTENT_ITEMS.length);
  }
  drawHeader(ctx, t, L, env, screen);
  drawFooter(ctx, t, L, env, screen, focus);
  if (env.overlay && env.overlay !== 'none') drawOverlay(ctx, t, L, env, env.overlay, screen);
  ctx.restore();
  regions = null;
}
