// Canvas preview of a theme at 640x480, drawn from the same layout numbers
// the exporter writes (scheme.js layout()). Approximates what the muOS
// 2606.0 frontend draws for the main menu, a content list and a settings list.

import { ICONS } from './icons.js';
import { layout, SCREEN, motionOn, col } from './scheme.js';
import { paintMotion } from './motion.js';

export const SCREENS = ['main', 'content', 'settings'];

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

// Invented titles; no real games.
const CONTENT_ITEMS = [
  ['rom', 'Aster Field'],
  ['rom', 'Amber Harbour'],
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
};

const TITLES = { main: 'Main Menu', content: 'Explore Content', settings: 'Configuration' };

export function itemCount(screen) {
  return screen === 'main' ? MAIN_ITEMS.length : screen === 'settings' ? SETTINGS_ITEMS.length : CONTENT_ITEMS.length;
}

// Vertical font metrics from the TTF 'hhea' and 'head' tables, so text sits
// where LVGL's tiny_ttf puts it (line height = ascent - descent + lineGap).
export function fontMetrics(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = v.getUint16(4);
  const tables = {};
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    const tag = String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    tables[tag] = v.getUint32(o + 8);
  }
  const upm = v.getUint16(tables.head + 18);
  const asc = v.getInt16(tables.hhea + 4);
  const desc = v.getInt16(tables.hhea + 6);
  const gap = v.getInt16(tables.hhea + 8);
  return { upm, asc, desc, gap };
}

// tiny_ttf: line_height = scale * (asc - desc + gap), base_line = scale *
// (gap - desc), both truncated; the baseline sits base_line above the bottom.
function lineBox(m, size) {
  const s = size / m.upm;
  const height = Math.floor(s * (m.asc - m.desc + m.gap));
  const base = Math.floor(s * (m.gap - m.desc));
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
function fillBox(ctx, x, y, w, h, r, color, a, color2 = color) {
  if (a <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha(a);
  if (color2 !== color) {
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, color);
    g.addColorStop(1, color2);
    ctx.fillStyle = g;
  } else ctx.fillStyle = color;
  roundRect(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.restore();
}

// LVGL border on chosen sides, drawn inside the box and clipped to its radius.
function borderBox(ctx, x, y, w, h, r, side, width, color) {
  if (side === 'none' || width <= 0) return;
  ctx.save();
  roundRect(ctx, x, y, w, h, r);
  ctx.clip();
  ctx.fillStyle = color;
  if (side === 'left') ctx.fillRect(x, y, width, h);
  else if (side === 'bottom') ctx.fillRect(x, y + h - width, w, width);
  else {
    ctx.lineWidth = width * 2;
    ctx.strokeStyle = color;
    roundRect(ctx, x, y, w, h, r);
    ctx.stroke();
  }
  ctx.restore();
}

const pathCache = new Map();
function path2d(d) {
  let p = pathCache.get(d);
  if (!p) {
    p = new Path2D(d);
    pathCache.set(d, p);
  }
  return p;
}

export function drawIcon(ctx, parts, x, y, size, color, stroke) {
  if (!parts) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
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

// The icon the console will show for group/name: a user image if one was
// set, else the built-in line icon. `slot` is the box the console uses for
// SVG; a PNG in the footer or header is scaled to `pngSlot` instead
// (glyph_explicit_px in common/ui/glyph.c).
let iconEnv = null;
let tintCanvas = null;
// `plain` is the colour of a built-in icon when tinting is off.
function drawGlyph(ctx, t, group, name, x, y, slot, colour, pngSlot = slot, plain = colour) {
  const key = group === 'header' ? 'header/battery' : `${group}/${name}`;
  const user = iconEnv && iconEnv.customIcons && iconEnv.customIcons.get(key);
  const tint = t.icons.tint || group === 'header';
  if (!user) {
    drawIcon(ctx, ICONS[group][name], x, y, slot, tint ? colour : plain, t.icons.stroke);
    return;
  }
  const size = user.kind === 'png' ? pngSlot : slot;
  const cx = x + slot / 2;
  const cy = y + slot / 2;
  const iw = user.img.naturalWidth || user.img.width || 1;
  const ih = user.img.naturalHeight || user.img.height || 1;
  const s = Math.min(size / iw, size / ih);
  const w = Math.max(1, Math.round(iw * s));
  const h = Math.max(1, Math.round(ih * s));
  if (!tint) {
    ctx.drawImage(user.img, Math.round(cx - w / 2), Math.round(cy - h / 2), w, h);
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
  ctx.drawImage(tintCanvas, Math.round(cx - w / 2), Math.round(cy - h / 2));
}

function fitText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + '...').width > maxW) s = s.slice(0, -1);
  return s + '...';
}

// Text label vertically centred in [top, top + h], like an LVGL label with
// LV_ALIGN_*_MID. align: 'left' | 'center' | 'right'.
const SS = 3;
let textCanvas = null;

// Browser text is dilated by font smoothing and looks heavier than the
// console's plain greyscale rasteriser. Drawing it three times larger and
// scaling down brings the stroke weight close to what the console shows.
function label(ctx, env, text, size, x, top, h, color, align = 'left', maxW = Infinity) {
  const box = lineBox(env.metrics, size);
  ctx.save();
  ctx.font = `${size}px "${env.family}"`;
  const shown = fitText(ctx, text, maxW);
  const w = Math.ceil(ctx.measureText(shown).width) + 4;
  // Measured against console captures: the console puts text 1 px higher.
  const y0 = top + Math.floor((h - box.height) / 2) - 1;
  const left = align === 'left' ? x : align === 'right' ? x - w + 2 : x - w / 2;
  if (!textCanvas) textCanvas = document.createElement('canvas');
  const tc = textCanvas;
  tc.width = w * SS;
  tc.height = (box.height + 8) * SS;
  const t = tc.getContext('2d');
  t.clearRect(0, 0, tc.width, tc.height);
  t.scale(SS, SS);
  t.font = `${size}px "${env.family}"`;
  t.fillStyle = color;
  t.textBaseline = 'alphabetic';
  t.fillText(shown, 2, 4 + box.ascent);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(tc, Math.round(left - 2), y0 - 4, w, box.height + 8);
  ctx.restore();
}

// LV_LABEL_LONG_WRAP: the name breaks onto further lines, centred in the row
// and cut off by it.
function wrapLabel(ctx, env, text, size, x, top, h, color, maxW) {
  ctx.save();
  ctx.font = `${size}px "${env.family}"`;
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? line + ' ' + word : word;
    if (line && ctx.measureText(next).width > maxW) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  ctx.restore();
  const box = lineBox(env.metrics, size);
  const total = lines.length * box.height;
  const y0 = top + Math.floor((h - total) / 2);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, top, maxW + 8, h);
  ctx.clip();
  lines.forEach((ln, i) => label(ctx, env, ln, size, x, y0 + i * box.height, box.height, color, 'left'));
  ctx.restore();
}

function textWidth(ctx, env, text, size) {
  ctx.save();
  ctx.font = `${size}px "${env.family}"`;
  const w = ctx.measureText(text).width;
  ctx.restore();
  return w;
}

function drawBackground(ctx, t, env, screen) {
  const { w: W, h: H } = SCREEN;
  const wp = t.wallpaper;
  const m = wp.motion;
  if (motionOn(t) && (m.scope === 'all' || screen === 'main') && !env.stillBackground) {
    if (m.kind === 'video') {
      ctx.fillStyle = t.colors.background;
      ctx.fillRect(0, 0, W, H);
      if (env.motionVideo && env.motionVideo.readyState >= 2) ctx.drawImage(env.motionVideo, 0, 0, W, H);
    } else {
      paintMotion(ctx, t, m.kind, env.motionPhase || 0, W, H);
    }
    return;
  }
  ctx.fillStyle = t.colors.background;
  ctx.fillRect(0, 0, W, H);
  if (wp.mode === 'gradient') {
    const g = wp.direction === 'horizontal' ? ctx.createLinearGradient(0, 0, W, 0) : ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, t.colors.background);
    g.addColorStop(1, wp.color2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  } else if (wp.mode === 'image' && env.wallpaper) {
    ctx.drawImage(env.wallpaper, 0, 0, W, H);
  }
}

function drawHeader(ctx, t, L, env, screen) {
  const { w: W } = SCREEN;
  const hh = L.header.h;
  fillBox(ctx, 0, 0, W, hh, 0, t.colors.header, t.header.barAlpha);
  hit('header', 0, 0, W, hh);
  const size = t.font.header;
  const c = t.colors;
  if (t.header.clock !== 'hidden') {
    const align = t.header.clock;
    const ht = L.headerText;
    // [date] PADDING_LEFT/RIGHT; centred text moves by half their difference.
    const x = align === 'left' ? ht.clockLeft : align === 'right' ? W - ht.clockRight : W / 2 + (ht.clockLeft - ht.clockRight) / 2;
    const clock = env.clock || '10:24 AM';
    label(ctx, env, clock, size, x, ht.shift, hh, col(t, 'clock.text'), align);
    const cw = textWidth(ctx, env, clock, size);
    hit('clock', align === 'left' ? x : align === 'right' ? x - cw : x - cw / 2, 4, cw, hh - 8);
  }
  if (env.showTitle) {
    const tx = W / 2 + (t.geo.titlePadLeft - t.geo.titlePadRight) / 2;
    label(ctx, env, TITLES[screen], size, tx, L.headerText.shift, hh, col(t, 'header.title'), 'center');
  }
  if (t.header.battery) {
    // Status glyphs are drawn at the header height; the percentage sits left
    // of the battery (right of it when the clock is on the right).
    const px = L.header.h;
    const right = t.header.clock !== 'right';
    const pct = '86%';
    const tw = textWidth(ctx, env, pct, size);
    const x = right ? W - L.headerText.statusRight - px : L.headerText.statusLeft;
    drawGlyph(ctx, t, 'header', 'capacity_80', x, Math.floor((hh - px) / 2), px, col(t, 'battery.normal'), Math.floor((hh * 3) / 4));
    hit('battery', right ? x - 8 - tw : x, 4, px + 8 + tw, hh - 8, { group: 'header', name: 'capacity_80' });
    const tx = right ? x - 8 - tw : x + px + 8;
    label(ctx, env, pct, size, tx, L.headerText.shift, hh, col(t, 'battery.normal'), 'left');
  }
}

function drawFooter(ctx, t, L, env, screen, focus) {
  const { w: W, h: H } = SCREEN;
  const fh = L.footer.h;
  const top = H - fh;
  fillBox(ctx, 0, top, W, fh, 0, t.colors.footer, t.footer.barAlpha);
  hit('footer', 0, top, W, fh);
  if (t.footer.hints === 'hidden') return;
  const size = t.font.footer;
  // Footer glyphs come out at 3/4 of the list item height (or [glyph] FOOTER).
  const px = L.hint.iconPx;
  const spacing = L.hint.spacing;
  const pngPx = t.geo.hintIconSize > 0 ? t.geo.hintIconSize : Math.floor((fh * 3) / 4);
  // Configuration offers "Advanced" only on its first row (muxconfig.c check_focus).
  const hints = HINTS[screen].filter(([g]) => !(screen === 'settings' && g === 'x' && focus !== 0));
  const items = hints.map(([g, text]) => ({ g, text, w: textWidth(ctx, env, text, size) }));
  const total = items.reduce((n, it) => n + spacing + px + spacing + it.w + spacing, 0);
  let x = t.footer.hints === 'left' ? 12 : t.footer.hints === 'right' ? W - 12 - total : Math.floor((W - total) / 2);
  for (const it of items) {
    x += spacing;
    const gc = col(t, `hint.${it.g}.glyph`);
    drawGlyph(ctx, t, 'footer', it.g, x, top + Math.floor((fh - px) / 2), px, gc, pngPx, gc);
    hit('hint', x, top + 2, px + spacing + it.w, fh - 4, { group: 'footer', name: it.g });
    x += px + spacing;
    label(ctx, env, it.text, size, x, top + L.hint.textShift, fh, col(t, `hint.${it.g}.text`), 'left');
    x += it.w + spacing;
  }
}

// muOS keeps the focused row in the middle of the list and scrolls by pixels,
// so rows at the edges can be cut in half.
function listScroll(L, n, focus) {
  const pitch = L.content.itemH + L.content.rowGap;
  const total = n * pitch - L.content.rowGap;
  const view = L.content.panel * L.content.count;
  if (total <= view) return 0;
  const want = focus * pitch + L.content.itemH / 2 - view / 2;
  return Math.round(Math.max(0, Math.min(total - view, want)));
}

function drawList(ctx, t, L, env, items, group, width, focus) {
  const c = t.colors;
  const { itemH } = L.content;
  const x = L.list.x;
  const r = L.list.radius;
  const pitch = itemH + L.content.rowGap;
  const view = L.content.panel * L.content.count;
  const scroll = listScroll(L, items.length, focus);
  // An LVGL border narrows the content area on every side, whichever sides
  // it is drawn on (lv_obj_get_content_coords), so the icon and text move
  // right by the border width of the row's state.
  const dy = 0;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, L.content.y, SCREEN.w, view);
  ctx.clip();
  items.forEach(([glyph, text], index) => {
    const y = L.content.y + index * pitch - scroll;
    if (y + itemH < L.content.y || y > L.content.y + view) return;
    const focused = index === focus;
    const w = focused ? L.list.markFocus : L.list.markItem;
    const dx = w;
    fillBox(ctx, x, y, width, itemH, r, col(t, 'item.fill'), t.list.panelAlpha);
    if (focused) fillBox(ctx, x, y, width, itemH, r, col(t, 'focusItem.fill'), t.list.focusFill);
    hit(focused ? 'focusItem' : 'item', x, Math.max(y, L.content.y), width, Math.min(itemH, L.content.y + view - y));
    if (focused) borderBox(ctx, x, y, width, itemH, r, t.list.mark, w, col(t, 'focusItem.mark'));
    else if (col(t, 'item.markAlpha') > 0) {
      ctx.save();
      ctx.globalAlpha = col(t, 'item.markAlpha') / 255;
      borderBox(ctx, x, y, width, itemH, r, t.list.mark, w, col(t, 'item.mark'));
      ctx.restore();
    }
    if (t.list.glyphs) {
      const gs = L.list.glyphSize;
      drawGlyph(ctx, t, group, glyph, x + dx + L.list.glyphX, y + dy + Math.floor((itemH - gs) / 2), gs, focused ? col(t, 'listIcon.focus') : col(t, 'listIcon.normal'), gs, col(t, 'listIcon.normal'));
      hit('icon', x + dx + L.list.glyphX, y + dy + Math.floor((itemH - gs) / 2), gs, gs, { group, name: glyph, focused });
    }
    const tx = x + dx + L.list.textX;
    const avail = width - L.list.textX - L.list.textPadRight;
    const colour = focused ? col(t, 'focusItem.text') : col(t, 'item.text');
    const tw = textWidth(ctx, env, text, t.font.list);
    if (tw > avail && t.list.longNames === 'wrap') {
      wrapLabel(ctx, env, text, t.font.list, tx, y + dy, itemH, colour, avail);
    } else if (tw > avail && focused && env.now !== undefined) {
      // The console's default name scrolling: bounce at 60 px/s with a 2 s
      // pause at each end (Interface Options can change or stop it).
      env.animating = true;
      const d = tw - avail + 4;
      const move = (d / 60) * 1000;
      const cycle = 2 * (2000 + move);
      const ph = env.now % cycle;
      const off = ph < 2000 ? 0 : ph < 2000 + move ? ((ph - 2000) / move) * d : ph < 4000 + move ? d : d - ((ph - 4000 - move) / move) * d;
      ctx.save();
      ctx.beginPath();
      ctx.rect(tx, y, avail, itemH);
      ctx.clip();
      label(ctx, env, text, t.font.list, tx - off, y + dy, itemH, colour, 'left');
      ctx.restore();
    } else {
      label(ctx, env, text, t.font.list, tx, y + dy, itemH, colour, 'left', avail);
    }
  });
  ctx.restore();
}

// The "3 / 12" badge in content lists: list font, right-aligned under the header.
function drawCounter(ctx, t, L, env, focus, n) {
  const text = `${focus + 1} / ${n}`;
  const size = t.font.list;
  const box = lineBox(env.metrics, size);
  const k = L.counter;
  // Sized to its text plus padding and border on each side (LV_SIZE_CONTENT).
  const inset = k.pad + k.border;
  const w = Math.ceil(textWidth(ctx, env, text, size)) + inset * 2;
  const h = box.height + inset * 2;
  const x = k.align === 'left' ? k.side : k.align === 'center' ? Math.floor((SCREEN.w - w) / 2) : SCREEN.w - k.side - w;
  const y = k.top;
  fillBox(ctx, x, y, w, h, k.radius, col(t, 'counter.fill'), col(t, 'counter.fillAlpha'));
  if (k.border > 0 && col(t, 'counter.borderAlpha') > 0) {
    ctx.save();
    ctx.globalAlpha = col(t, 'counter.borderAlpha') / 255;
    borderBox(ctx, x, y, w, h, k.radius, 'frame', k.border, col(t, 'counter.border'));
    ctx.restore();
  }
  hit('counter', x, y, w, h);
  label(ctx, env, text, size, x + inset, y, h, col(t, 'counter.text'), 'left');
}

function drawBoxArt(ctx, t, L) {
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
  const x = W - pad - w;
  const y = top + Math.floor((availH - h) / 2);
  const r = L.boxart.radius;
  // A neutral stand-in for box art: soft bands, no real artwork.
  ctx.save();
  hit('boxart', x, y, w, h);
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
}

function drawGrid(ctx, t, L, env, focus) {
  const c = t.colors;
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
    const iy = g.labelsBelow ? y + g.border + g.imagePadTop : y + Math.floor((g.cell - g.iconPx) / 2);
    if (!s.focused && g.border > 0 && col(t, 'cell.markAlpha') > 0) {
      ctx.save();
      ctx.globalAlpha = col(t, 'cell.markAlpha') / 255;
      borderBox(ctx, x, y, g.cell, g.cell, g.radius, 'frame', g.border, col(t, 'cell.mark'));
      ctx.restore();
    }
    if (!s.focused) hit('cell', x, y, g.cell, g.cell);
    drawGlyph(ctx, t, 'muxlaunch', glyph, x + Math.floor((g.cell - g.iconPx) / 2), iy, g.iconPx, s.focused ? col(t, 'menuIcon.focus') : col(t, 'menuIcon.normal'), g.iconPx, col(t, 'menuIcon.normal'));
    hit('cellIcon', x + Math.floor((g.cell - g.iconPx) / 2), iy, g.iconPx, g.iconPx, { group: 'muxlaunch', name: glyph, focused: s.focused });
    if (g.labelsBelow) {
      const box = lineBox(env.metrics, t.font.panel);
      const top = y + g.cell - g.border - g.textPadBottom - box.height;
      label(ctx, env, abbr, t.font.panel, x + g.cell / 2, top, box.height, s.focused ? col(t, 'cellFocus.text') : col(t, 'cell.text'), 'center', g.cell - 2 * g.textPadSide);
    }
  }
  if (g.label) {
    const { w: W, h: H } = SCREEN;
    const lab = g.label;
    // LV_ALIGN_BOTTOM_MID (5) under the cells, or LV_ALIGN_LEFT_MID (7) beside a rail.
    const lx = lab.align === 7 ? lab.offsetX : Math.floor((W - lab.w) / 2) + lab.offsetX;
    const ly = lab.align === 7 ? Math.floor((H - lab.h) / 2) + lab.offsetY : H + lab.offsetY - lab.h;
    fillBox(ctx, lx, ly, lab.w, lab.h, lab.radius, col(t, 'label.fill'), col(t, 'label.fillAlpha'), col(t, 'label.fillEnd'));
    if (lab.border > 0 && col(t, 'label.borderAlpha') > 0) {
      ctx.save();
      ctx.globalAlpha = col(t, 'label.borderAlpha') / 255;
      borderBox(ctx, lx, ly, lab.w, lab.h, lab.radius, 'frame', lab.border, col(t, 'label.border'));
      ctx.restore();
    }
    hit('nameLabel', lx, ly, lab.w, lab.h);
    // The text fills the content area (inside border and padding), centred in it, 2 px up.
    const cx = lx + lab.border + lab.padLeft;
    const cw = lab.w - 2 * lab.border - lab.padLeft - lab.padRight;
    const cy = ly + lab.border + lab.padTop - 2;
    const ch = lab.h - 2 * lab.border - lab.padTop - lab.padBottom;
    if (lab.textAlign === 1) label(ctx, env, MAIN_ITEMS[focus][1], t.font.panel, cx, cy, ch, col(t, 'label.text'), 'left', cw);
    else label(ctx, env, MAIN_ITEMS[focus][1], t.font.panel, cx + cw / 2, cy, ch, col(t, 'label.text'), 'center', cw);
  }
}

// env: { family, metrics, wallpaper (image or null), showTitle, focus }
export function drawScreen(ctx, theme, screen, env) {
  const t = theme;
  const L = layout(t);
  const focus = Math.max(0, Math.min(env.focus || 0, itemCount(screen) - 1));
  regions = env.regions || null;
  iconEnv = env;
  ctx.save();
  drawBackground(ctx, t, env, screen);
  hit('background', 0, 0, SCREEN.w, SCREEN.h);
  if (screen === 'main') {
    if (L.grid) drawGrid(ctx, t, L, env, focus);
    else drawList(ctx, t, L, env, MAIN_ITEMS, 'muxlaunch', L.list.width, focus);
  } else if (screen === 'settings') {
    drawList(ctx, t, L, env, SETTINGS_ITEMS, 'muxconfig', L.list.width, focus);
  } else {
    drawBoxArt(ctx, t, L);
    drawList(ctx, t, L, env, CONTENT_ITEMS, 'muxplore', L.plore.width, focus);
    if (env.counterVisible !== false) drawCounter(ctx, t, L, env, focus, CONTENT_ITEMS.length);
  }
  drawHeader(ctx, t, L, env, screen);
  drawFooter(ctx, t, L, env, screen, focus);
  ctx.restore();
  regions = null;
}
