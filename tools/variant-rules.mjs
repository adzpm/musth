// The rules the bundled variants are held to, as plain functions over a
// normalized theme, used by the tests (tests/export.test.mjs):
//
//   - textPairs(t): every text, icon and indicator colour the preview draws
//     with the colour really behind it (opacities resolved against what is
//     under them, gradients at the place the text sits), and the contrast
//     floor of its kind;
//   - stray(t): colours used anywhere that are not one of the theme's named
//     colours;
//   - listFill(t): whether rows times count fill the list area;
//   - nearDuplicates(t): named colours too close to tell apart;
//   - iconRows(t): every row of built-in icons the preview draws, with its
//     size, where each icon sits and the label it lines up with.

import { col, layout, effectiveWall, motionOn, SLOTS, slotState } from '../web/scheme.js';
import { contrast, over, parse, format, toOklab, luminance } from './colour.mjs';
import { ICONS, builtInIcon } from '../web/icons.js';
import { sceneOps, MENU_ITEMS } from '../web/scene.js';
import { ink, pieceStrength } from './icon-geom.mjs';

// Contrast floors (WCAG 2): body text 4.5, quiet text and text of 24 px or
// more 3, icons and indicators (non-text) 3.
export const FLOOR = { body: 4.5, quiet: 3, large: 3, graphic: 3 };
export const AIM = { body: 7 };

const H = 480;

// The colour of a vertical sRGB gradient at y (the canvas interpolates the
// stops per channel).
function gradientAt(a, b, y) {
  const p = parse(a);
  const q = parse(b);
  const k = Math.max(0, Math.min(1, y / H));
  return format(p.map((c, i) => c + (q[i] - c) * k));
}

// What a screen's wallpaper shows at the heights `ys`: its fill, or the
// gradient there, with the decoration panel over it where it covers y.
export function wallAt(t, slot, ys) {
  const w = effectiveWall(t, slot);
  const bg = col(t, w.bg);
  const end = col(t, w.bgEnd);
  const vertical = w.direction !== 'horizontal';
  const out = [];
  for (const y of ys) {
    let base = [];
    if (w.kind === 'gradient') base = vertical ? [gradientAt(bg, end, y)] : [bg, end];
    else base = [bg];
    if (w.decor && w.layers.panel.on) {
      const p = w.layers.panel;
      const top = t.header.height + p.gap;
      const bottom = H - t.footer.height - p.gap;
      if (y >= top && y <= bottom) base = base.map((c) => over(col(t, 'deco.panel'), p.fillAlpha, c));
    }
    out.push(...base);
  }
  return [...new Set(out)];
}

const SCREEN_SLOTS = { main: 'main', content: 'content', apps: 'apps', settings: 'settings', info: 'info' };

// Every place text or an indicator is drawn, as
// { id, what, fg, bg: [colours], kind }. `what` says where, for reports.
export function textPairs(t) {
  const L = layout(t);
  const pairs = [];
  const add = (id, what, fgSlot, bgs, kind = 'body', fgValue) => {
    const fg = fgValue ?? col(t, fgSlot);
    for (const bg of [...new Set(bgs)]) pairs.push({ id, what, fg, fgSlot, bg, kind, ratio: contrast(fg, bg) });
  };
  const hh = t.header.height;
  const fh = t.footer.height;
  const pictures = t.launcher.layout === 'pictures';
  const screens = ['main', 'content', 'apps', 'settings', 'info'];
  const listY = [L.content.y + 4, L.content.y + L.content.height / 2, L.content.y + L.content.height - 4];
  for (const s of screens) {
    const slot = SCREEN_SLOTS[s];
    const picMain = s === 'main' && pictures;
    const moving = motionOn(t) && (t.wallpaper.motion.scope === 'all' || s === 'main');
    if (moving) continue;
    // Header and footer sit on the bar over the wallpaper (or the picture).
    const headBg = (picMain ? [gradientAt(col(t, 'pic.backdrop'), col(t, 'pic.backdropEnd'), hh / 2)] : wallAt(t, slot, [hh / 2])).map((c) => over(col(t, 'header.bar'), t.header.barAlpha, c));
    const footBg = (picMain ? [gradientAt(col(t, 'pic.backdrop'), col(t, 'pic.backdropEnd'), H - fh / 2)] : wallAt(t, slot, [H - fh / 2])).map((c) => over(col(t, 'footer.bar'), t.footer.barAlpha, c));
    if (t.header.clock !== 'hidden') add('clock.text', `${s}: clock`, 'clock.text', headBg);
    if (!picMain || t.menu.title) add('header.title', `${s}: screen title`, 'header.title', headBg);
    if (t.header.battery) {
      add('battery.normal', `${s}: battery`, 'battery.normal', headBg);
      add('battery.charging', `${s}: battery charging`, 'battery.charging', headBg, 'graphic');
      add('battery.low', `${s}: battery low`, 'battery.low', headBg, 'graphic');
      // The console's Bluetooth and Wi-Fi icons, on and off, in the same row.
      add('status.active', `${s}: Bluetooth and Wi-Fi on`, 'status.active', headBg, 'graphic');
      add('status.normal', `${s}: Bluetooth and Wi-Fi off`, 'status.normal', headBg, 'graphic');
    }
    if (t.footer.hints !== 'hidden' && !(picMain && !t.menu.hints)) {
      for (const b of ['a', 'b', 'c', 'x', 'y', 'z', 'menu', 'lr', 'ud']) {
        add(`hint.${b}.text`, `${s}: ${b} hint text`, `hint.${b}.text`, footBg);
        add(`hint.${b}.glyph`, `${s}: ${b} hint icon`, `hint.${b}.glyph`, footBg, 'graphic');
      }
    }
    if (picMain) continue;
    if (s === 'main' && L.grid) {
      const g = L.grid;
      const rowBg = wallAt(t, slot, [g.y + g.cell / 2, g.y + (g.rows - 0.5) * g.rowH]);
      const cellBg = rowBg.map((c) => over(col(t, 'cell.fill'), t.launcher.cellAlpha, c));
      const focusBg = cellBg.map((c) => over(col(t, 'cellFocus.fill'), col(t, 'cellFocus.fillAlpha'), c));
      add('menuIcon.normal', 'main: menu icon', 'menuIcon.normal', cellBg, 'graphic');
      add('menuIcon.focus', 'main: focused menu icon', 'menuIcon.focus', focusBg, 'graphic');
      if (g.labelsBelow) {
        add('cell.text', 'main: cell label', 'cell.text', cellBg);
        add('cellFocus.text', 'main: focused cell label', 'cellFocus.text', focusBg);
      }
      if (g.border > 0) add('cellFocus.mark', 'main: focused cell frame', 'cellFocus.mark', cellBg, 'graphic');
      if (g.label) {
        const lab = g.label;
        const ly = lab.align === 7 ? (H - lab.h) / 2 + lab.offsetY + lab.h / 2 : H + lab.offsetY - lab.h / 2;
        const labBg = wallAt(t, slot, [ly]).map((c) => over(col(t, 'label.fill'), col(t, 'label.fillAlpha'), c));
        add('label.text', 'main: name label', 'label.text', labBg, t.font.panel >= 24 ? 'large' : 'body');
      }
      continue;
    }
    const rows = wallAt(t, slot, listY).map((c) => over(col(t, 'item.fill'), t.list.panelAlpha, c));
    const focus = rows.map((c) => over(col(t, 'focusItem.fill'), t.list.focusFill, c));
    add('item.text', `${s}: list text`, 'item.text', rows);
    add('focusItem.text', `${s}: focused list text`, 'focusItem.text', focus);
    if (t.list.glyphs && s !== 'apps' && s !== 'info') {
      add('listIcon.normal', `${s}: list icon`, 'listIcon.normal', rows, 'graphic');
      add('listIcon.focus', `${s}: focused list icon`, 'listIcon.focus', focus, 'graphic');
    }
    if (t.list.mark !== 'none' && t.list.markWidth > 0) add('focusItem.mark', `${s}: focus mark`, 'focusItem.mark', focus.concat(rows), 'graphic');
    if (s === 'content') {
      const cBg = wallAt(t, slot, [L.counter.top + 12]).map((c) => over(col(t, 'counter.fill'), col(t, 'counter.fillAlpha'), c));
      add('counter.text', 'content: counter', 'counter.text', cBg);
    }
  }
  // Unavailable rows (option lists) are quiet text on the rows.
  add('item.disabled', 'settings: unavailable text', 'item.disabled', wallAt(t, 'settings', listY).map((c) => over(col(t, 'item.fill'), t.list.panelAlpha, c)), 'quiet');
  // Decoration text.
  for (const s of screens) {
    const w = effectiveWall(t, SCREEN_SLOTS[s]);
    if (w.decor && w.layers.text.on && w.layers.text.text && !(s === 'main' && pictures)) add('deco.text', `${s}: corner text`, 'deco.text', wallAt(t, SCREEN_SLOTS[s], [w.layers.text.corner[0] === 't' ? hh + w.layers.text.margin : H - fh - w.layers.text.margin]), 'quiet');
  }
  // The picture menu: its texts on the backdrop or panel, tile labels and icons.
  if (pictures) {
    const back = (y) => gradientAt(col(t, 'pic.backdrop'), col(t, 'pic.backdropEnd'), y);
    const tpl = t.menu.template;
    const layers = t.menu.layers[tpl] || {};
    const panel = layers.panel;
    const onPanel = (y) => (panel && y >= panel.y && y <= panel.y + panel.h ? over(col(t, 'pic.panel.fill'), panel.fillAlpha, back(y)) : back(y));
    for (const [role, slot] of [['caption', 'pic.caption'], ['title', 'pic.title'], ['desc', 'pic.desc']]) {
      const l = layers[role];
      if (!l) continue;
      add(slot, `pictures: ${role}`, slot, [onPanel(l.y + l.size * 0.7)], l.size >= 24 ? 'large' : 'body');
    }
    const tiles = layers.tiles;
    if (tiles) {
      const ty = tiles.y + tiles.size / 2;
      const tileBg = over(col(t, 'pic.tile.fill'), tiles.fillAlpha, onPanel(ty));
      const fp = layers.tileFocus || { fillAlpha: 255 };
      const focusBg = over(col(t, 'pic.tileFocus.fill'), fp.fillAlpha, onPanel(ty));
      add('pic.tile.icon', 'pictures: tile icon', 'pic.tile.icon', [tileBg], 'graphic');
      add('pic.tileFocus.icon', 'pictures: focused tile icon', 'pic.tileFocus.icon', [focusBg], 'graphic');
      if (tiles.labels) {
        add('pic.tile.label', 'pictures: tile label', 'pic.tile.label', [tileBg]);
        add('pic.tileFocus.label', 'pictures: focused tile label', 'pic.tileFocus.label', [focusBg]);
      }
    }
    if (layers.dots) add('pic.dotFocus', 'pictures: focused dot', 'pic.dotFocus', [back(layers.dots.y)], 'graphic');
  }
  // Windows over the screen. The help window and the progress window sit
  // on a dark veil, but their own fill is what is behind their text.
  const msgFill = col(t, 'msg.fill');
  add('msg.text', 'message: text', 'msg.text', [msgFill]);
  add('help.title', 'help: title', 'help.title', [col(t, 'help.fill')]);
  add('help.text', 'help: text', 'help.text', [col(t, 'help.fill')]);
  add('item.text', 'progress: line', 'item.text', [col(t, 'help.fill')]);
  add('dlg.title', 'confirm: title', 'dlg.title', [col(t, 'dlg.fill')]);
  add('dlg.text', 'confirm: option', 'dlg.text', [col(t, 'dlg.fill')]);
  add('dlg.option', 'confirm: chosen option', 'dlg.option', [over(col(t, 'dlg.selection'), col(t, 'dlg.selectionAlpha'), col(t, 'dlg.fill'))]);
  if (t.footer.hints !== 'hidden') {
    add('hint.text', 'help and confirm: hint text', 'hint.b.text', [col(t, 'help.fill'), col(t, 'dlg.fill')]);
    add('hint.glyph', 'help and confirm: hint icon', 'hint.b.glyph', [col(t, 'help.fill'), col(t, 'dlg.fill')], 'graphic');
  }
  add('bar.icon', 'volume: icon', 'bar.icon', [over(col(t, 'bar.fill'), col(t, 'bar.fillAlpha'), col(t, 'screen.background'))], 'graphic');
  add('bar.value', 'volume: level on its track', 'bar.value', [over(col(t, 'bar.track'), col(t, 'bar.trackAlpha'), col(t, 'bar.fill'))], 'graphic');
  add('bar.value', 'progress: level on its track', 'bar.value', [over(col(t, 'bar.track'), col(t, 'bar.trackAlpha'), col(t, 'help.fill'))], 'graphic');
  const key = over(col(t, 'osk.key'), col(t, 'osk.keyAlpha'), col(t, 'osk.fill'));
  const keyFocus = over(col(t, 'osk.keyFocus'), col(t, 'osk.keyFocusAlpha'), col(t, 'osk.fill'));
  add('osk.text', 'keyboard: key', 'osk.text', [key]);
  add('osk.textFocus', 'keyboard: focused key', 'osk.textFocus', [keyFocus]);
  add('osk.text', 'keyboard: typed text', 'osk.text', [col(t, 'osk.fill')]);
  add('osk.keyBorderFocus', 'keyboard: focused key border', 'osk.keyBorderFocus', [key, col(t, 'osk.fill')], 'graphic');
  // The keyboard's hints sit on the screen under a black veil at 128.
  const veiled = wallAt(t, 'content', [H - fh - 30]).map((c) => over('#000000', 128, c));
  add('osk.text', 'keyboard: hint text on the veiled screen', 'osk.text', veiled);
  // Its hint icons take the footer hints' colours (A, B, X and Y).
  for (const b of ['a', 'b', 'x', 'y']) add(`hint.${b}.glyph`, `keyboard: ${b} hint icon on the veiled screen`, `hint.${b}.glyph`, veiled, 'graphic');
  add('load.text', 'loading: text', 'load.text', [over(col(t, 'load.fill'), col(t, 'load.fillAlpha'), col(t, 'screen.background'))]);
  add('charge.text', 'charging: text', 'charge.text', [over(col(t, 'charge.fill'), col(t, 'charge.fillAlpha'), col(t, 'screen.background'))]);
  // The passcode screen: the chosen digit (every column) on both row fills.
  const passBg = wallAt(t, null, [240]);
  add('roll.text', 'passcode: digits', 'roll.text', passBg, 'large');
  add('roll.selectText', 'passcode: chosen digit', 'roll.selectText', passBg.map((c) => over(col(t, 'roll.fill'), col(t, 'roll.fillAlpha'), c)), 'large');
  add('roll.selectText', 'passcode: chosen digit, focused column', 'roll.selectText', passBg.map((c) => over(col(t, 'roll.selectFill'), col(t, 'roll.selectFillAlpha'), c)), 'large');
  add('roll.border', 'passcode: focused column outline', 'roll.border', passBg, 'graphic');
  add('terminal.text', 'terminal: text', 'terminal.text', [col(t, 'terminal.background')]);
  // The video player's and games' corner labels: the frontend's black boxes
  // at 140 over the picture; the preview's stand-in video at its lightest.
  add('footer.text', 'video player: time and status', 'footer.text', [over('#000000', 140, '#2b3a46')]);
  // Drawn boot, charge, reboot and shutdown pictures: text and line on the
  // backdrop's gradient where each sits.
  const bootAt = (y) => gradientAt(col(t, 'boot.background'), col(t, 'boot.gradient'), y);
  for (const [role, b] of Object.entries(t.boot || {})) {
    if (b.kind !== 'drawn') continue;
    const { title, line, caption } = b.layers;
    // Text set inside the line (a bar) sits on the line's colour.
    const behind = (l, size) => {
      const mid = l.y + size * 0.7;
      return line.on && mid >= line.y && mid <= line.y + line.thick && line.w >= 40 ? col(t, 'boot.line') : bootAt(mid);
    };
    add('boot.title', `${role} picture: name`, 'boot.title', [behind(title, title.size)], title.size >= 24 ? 'large' : 'body');
    if (caption.text) add('boot.caption', `${role} picture: caption`, 'boot.caption', [behind(caption, caption.size)], caption.size >= 24 ? 'large' : 'body');
    if (line.on) add('boot.line', `${role} picture: line`, 'boot.line', [bootAt(line.y + line.thick / 2)], 'graphic');
  }
  return pairs;
}

// An icon and the label beside it read as one hint only when both are on
// the same side of what is behind them: both lighter or both darker. The
// footer's hints (icon and text) and the keyboard's hints (the footer's
// icon colours with the key text colour, on the veiled screen) are checked.
// Returns [{ what, icon, label, bg }] where they part.
export function pairingFaults(t) {
  const out = [];
  const side = (fg, bg) => Math.sign(luminance(fg) - luminance(bg));
  const footBg = wallAt(t, 'content', [480 - t.footer.height / 2]).map((c) => over(col(t, 'footer.bar'), t.footer.barAlpha, c));
  if (t.footer.hints !== 'hidden') {
    for (const b of ['a', 'b', 'c', 'x', 'y', 'z', 'menu', 'lr', 'ud']) {
      for (const bg of footBg) {
        const icon = col(t, `hint.${b}.glyph`);
        const label = col(t, `hint.${b}.text`);
        if (side(icon, bg) !== side(label, bg)) out.push({ what: `footer: ${b} hint`, icon, label, bg });
      }
    }
    const veiled = wallAt(t, 'content', [480 - t.footer.height - 30]).map((c) => over('#000000', 128, c));
    for (const b of ['a', 'b', 'x', 'y']) {
      for (const bg of veiled) {
        const icon = col(t, `hint.${b}.glyph`);
        const label = col(t, 'osk.text');
        if (side(icon, bg) !== side(label, bg)) out.push({ what: `keyboard: ${b} hint`, icon, label, bg });
      }
    }
  }
  return out;
}

// Pairs under their floor.
export function contrastFaults(t) {
  return textPairs(t).filter((p) => p.ratio < FLOOR[p.kind]).map((p) => `${p.what}: ${p.fg} on ${p.bg} is ${p.ratio.toFixed(2)}:1, under ${FLOOR[p.kind]}:1`);
}

// Colour slots the preview draws that are not linked to a named colour.
// Opacities are not colours; slots of features the theme does not show
// (a layout it does not use) still count, since switching the layout in the
// builder shows them.
export function stray(t) {
  return Object.keys(SLOTS).filter((id) => !SLOTS[id].alpha && slotState(t, id).link === undefined).map((id) => `${id} = ${col(t, id)}`);
}

// Named colours closer than `min` in OKLab (a just-noticeable difference is
// about 0.02; two colours meant to differ should be well apart).
export function nearDuplicates(t, min = 0.03) {
  const out = [];
  for (let i = 0; i < t.colors.length; i++) {
    for (let j = i + 1; j < t.colors.length; j++) {
      const a = toOklab(t.colors[i].value);
      const b = toOklab(t.colors[j].value);
      const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (d < min) out.push(`${t.colors[i].name} and ${t.colors[j].name} are ${d.toFixed(3)} apart`);
    }
  }
  return out;
}

// Named colours no slot uses.
export function unusedColours(t) {
  const used = new Set(Object.keys(SLOTS).filter((id) => !SLOTS[id].alpha).map((id) => slotState(t, id).link));
  return t.colors.filter((c) => !used.has(c.id)).map((c) => c.name);
}

// The list area left over below the last row (0 when rows fill it).
export function listLeftover(t) {
  const L = layout(t);
  return L.content.height - L.content.panel * L.content.count;
}

// ---------------------------------------------------------------- optical centring

// The cap height of a TTF in font units (OS/2 sCapHeight, version 2 and up),
// or 0.7 em when the font does not say.
export function capHeight(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = v.getUint16(4);
  let os2 = -1;
  let head = -1;
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    const tag = String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    if (tag === 'OS/2') os2 = v.getUint32(o + 8);
    if (tag === 'head') head = v.getUint32(o + 8);
  }
  const upm = head >= 0 ? v.getUint16(head + 18) : 1000;
  if (os2 >= 0 && v.getUint16(os2) >= 2) return { cap: v.getInt16(os2 + 88), upm };
  return { cap: 0.7 * upm, upm };
}

// Where a label's cap height sits in its box, by the renderer's rule (the
// line box centred with floor() and 1 px up, render.js label): the offset of
// the cap height's middle from the box's middle, in pixels, positive below.
// `lineBox` and `metrics` come from render.js.
export function capOffset(lineBox, metrics, cap, size, h, shift = 0) {
  const box = lineBox(metrics, size);
  const y0 = shift + Math.floor((h - box.height) / 2) - 1;
  const baseline = y0 + box.ascent;
  const capPx = (cap.cap * size) / cap.upm;
  return baseline - capPx / 2 - h / 2;
}

// The offsets of a theme's list rows, header and footer text. A list row
// centres its label the LVGL way (render.js lvShift): a line of odd height in
// a row of even height sits 1 px lower than floor centring puts it.
export function opticalOffsets(t, lineBox, metrics, cap) {
  const L = layout(t);
  const itemH = L.content.itemH;
  const lineH = lineBox(metrics, t.font.list).height;
  const lv = Math.trunc(itemH / 2) - Math.trunc(lineH / 2) - Math.floor((itemH - lineH) / 2);
  const out = {
    list: capOffset(lineBox, metrics, cap, t.font.list, itemH, L.list.textPadTop + lv),
    header: capOffset(lineBox, metrics, cap, t.font.header, L.header.h, L.headerText.shift),
    footer: capOffset(lineBox, metrics, cap, t.font.footer, L.footer.h, L.hint.textShift),
  };
  // The launcher's name label: its text fills the content area, 2 px up,
  // centred there by LVGL (render.js drawGrid); measured from the label's
  // own middle.
  const lab = L.grid && L.grid.label;
  if (lab) {
    const ch = lab.h - 2 * lab.border - lab.padTop - lab.padBottom;
    const lh = lineBox(metrics, t.font.panel).height;
    const lvl = Math.trunc(ch / 2) - Math.trunc(lh / 2) - Math.floor((ch - lh) / 2);
    out.label = capOffset(lineBox, metrics, cap, t.font.panel, ch, -2 + lvl) + lab.border + lab.padTop - (lab.h - ch) / 2;
  }
  return out;
}

// ---------------------------------------------------------------- boot, charge, reboot and shutdown pictures

// The drawn picture's group, by cap height and baseline (descenders hang
// below, as type does): { top, bottom, items: [{ part, top, bottom }] }.
// `splashOps` comes from scene.js, `lineBox` from render.js.
export function splashGroup(t, role, { splashOps, lineBox, metrics, cap }) {
  const ops = splashOps(t.boot[role].layers, (s) => col(t, s), t.name, { backdrop: false });
  const items = ops.map((o) => {
    if (o.op === 'line') return { part: o.part, top: o.y, bottom: o.y + o.h, x: o.x, w: o.w };
    const box = lineBox(metrics, o.size);
    const y0 = o.y + Math.floor((o.h - box.height) / 2) - 1;
    const baseline = y0 + box.ascent;
    return { part: o.part, top: baseline - (cap.cap * o.size) / cap.upm, bottom: baseline, size: o.size };
  });
  return { top: Math.min(...items.map((i) => i.top)), bottom: Math.max(...items.map((i) => i.bottom)), items };
}

// ---------------------------------------------------------------- text widths

// A TrueType font's glyph lookup (cmap format 4), advances (hmtx) and ink
// boxes (glyf), for measuring text without a browser (no kerning).
export function fontTables(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tab = {};
  for (let i = 0; i < v.getUint16(4); i++) {
    const o = 12 + i * 16;
    tab[String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3))] = v.getUint32(o + 8);
  }
  const upm = v.getUint16(tab.head + 18);
  const longLoca = v.getInt16(tab.head + 50) === 1;
  const numH = v.getUint16(tab.hhea + 34);
  let sub = -1;
  for (let i = 0; i < v.getUint16(tab.cmap + 2); i++) {
    const r = tab.cmap + 4 + i * 8;
    const off = tab.cmap + v.getUint32(r + 4);
    if (v.getUint16(r) === 3 && v.getUint16(r + 2) === 1 && v.getUint16(off) === 4) sub = off;
    else if (sub < 0 && v.getUint16(r) === 0 && v.getUint16(off) === 4) sub = off;
  }
  const glyph = (code) => {
    const segs = v.getUint16(sub + 6) / 2;
    const ends = sub + 14;
    const starts = ends + segs * 2 + 2;
    const deltas = starts + segs * 2;
    const ranges = deltas + segs * 2;
    for (let i = 0; i < segs; i++) {
      if (code > v.getUint16(ends + i * 2)) continue;
      const start = v.getUint16(starts + i * 2);
      if (code < start) return 0;
      const ro = v.getUint16(ranges + i * 2);
      if (!ro) return (code + v.getInt16(deltas + i * 2)) & 0xffff;
      const g = v.getUint16(ranges + i * 2 + ro + (code - start) * 2);
      return g ? (g + v.getInt16(deltas + i * 2)) & 0xffff : 0;
    }
    return 0;
  };
  const advance = (g) => v.getUint16(tab.hmtx + Math.min(g, numH - 1) * 4);
  const box = (g) => {
    if (!tab.glyf) return null;
    const at = longLoca ? v.getUint32(tab.loca + g * 4) : v.getUint16(tab.loca + g * 2) * 2;
    const next = longLoca ? v.getUint32(tab.loca + g * 4 + 4) : v.getUint16(tab.loca + g * 2 + 2) * 2;
    if (next === at) return null;
    const o = tab.glyf + at;
    return { xMin: v.getInt16(o + 2), xMax: v.getInt16(o + 6) };
  };
  return { upm, glyph, advance, box };
}

// The advance width of `text` at `size` px in a TTF (no kerning).
export function textAdvance(bytes, text, size) {
  const f = fontTables(bytes);
  let units = 0;
  for (const ch of text) units += f.advance(f.glyph(ch.codePointAt(0)));
  return (units * size) / f.upm;
}

// Where the ink of a line of text starts and ends, drawn by the renderer's
// label() at x with an alignment (render.js: the text's advance box starts
// at x, ends 2 px before x, or is centred on x).
export function inkSpan(bytes, text, size, x, align) {
  const f = fontTables(bytes);
  const s = size / f.upm;
  const glyphs = [...text].map((ch) => f.glyph(ch.codePointAt(0)));
  const adv = glyphs.reduce((n, g) => n + f.advance(g), 0) * s;
  const origin = align === 'left' ? x : align === 'right' ? x - Math.ceil(adv) - 2 : Math.round(x - (Math.ceil(adv) + 4) / 2) + 2;
  const first = f.box(glyphs[0]) || { xMin: 0 };
  const last = glyphs[glyphs.length - 1];
  const lastBox = f.box(last) || { xMax: f.advance(last) };
  return { left: origin + first.xMin * s, right: origin + adv - (f.advance(last) - lastBox.xMax) * s };
}

// ---------------------------------------------------------------- icons

// The rows of built-in icons a theme shows, as the renderer places them:
// { id, size, form, label, icons: [{ key, icon, top, size }], h }. `top` is
// the icon box's top inside the row (its height `h`: the list row, footer,
// header or menu cell; picture-menu tiles give each icon its `tile` and
// place instead); `label` names the
// opticalOffsets entry of the text the icons line up with, if any. `form`:
// 'line' (musth), 'outline' or 'fill' (Bootstrap: a 1-unit outline, or a
// solid shape with its mark cut out).
export function iconRows(t) {
  const L = layout(t);
  const rows = [];
  const get = (g, n, focused = false) => builtInIcon(t.icons, g, n, focused);
  const outline = t.icons.set === 'bootstrap' ? 'outline' : 'line';
  const row = (id, size, h, names, label, form = outline) => rows.push({
    id, size, h, label, form,
    icons: names.map(([g, n, focused]) => ({ key: `${g}/${n}`, icon: get(g, n, focused), top: Math.floor((h - size) / 2), size })),
  });
  if (t.list.glyphs) {
    const groups = ['muxconfig', 'muxplore', ...(t.launcher.layout === 'list' ? ['muxlaunch'] : [])];
    for (const g of groups) row(`list ${g}`, L.list.glyphSize, L.content.itemH, Object.keys(ICONS[g]).map((n) => [g, n]), 'list');
  }
  if (t.footer.hints !== 'hidden') {
    const form = t.icons.set === 'bootstrap' ? (t.icons.buttons === 'ring' ? 'outline' : 'fill') : 'line';
    row('hints', L.hint.iconPx, L.footer.h, Object.keys(ICONS.footer).map((n) => ['footer', n]), 'footer', form);
  }
  if (t.header.battery) {
    row('battery', L.header.glyph, L.header.h, [['header', 'capacity_80']], 'header');
    row('status', Math.floor((L.header.glyph * 75) / 100), L.header.h, [['header', 'network_active'], ['header', 'bluetooth_active']], 'header');
  }
  if (L.grid) row('menu cells', L.grid.iconPx, L.grid.cell, Object.keys(ICONS.muxlaunch).map((n) => ['muxlaunch', n]), null);
  if (t.launcher.layout === 'pictures') {
    // Every icon of every focus state of the picture menu.
    const rest = new Map();
    const focus = [];
    MENU_ITEMS.forEach((item, f) => {
      const ops = sceneOps(t, f, (slot) => col(t, slot));
      for (const o of ops) {
        if (o.op !== 'icon') continue;
        // The tile it sits on: the rect drawn for the same item.
        const tile = ops.find((r) => r.op === 'rect' && r.name === o.name);
        const at = { x: o.x, y: o.y, tile: tile && { x: tile.x, y: tile.y, w: tile.w, h: tile.h } };
        if (o.focused) focus.push({ key: `muxlaunch/${o.name}`, icon: get('muxlaunch', o.name, true), top: 0, size: o.size, ...at });
        else if (!rest.has(o.name)) rest.set(o.name, { key: `muxlaunch/${o.name}`, icon: get('muxlaunch', o.name), top: 0, size: o.size, ...at });
      }
    });
    if (rest.size) rows.push({ id: 'menu tiles', size: Math.max(...[...rest.values()].map((i) => i.size)), h: 0, label: null, form: outline, icons: [...rest.values()] });
    if (focus.length) rows.push({ id: 'focused tile', size: Math.max(...focus.map((i) => i.size)), h: 0, label: null, form: t.icons.focusFill ? 'focus' : outline, icons: focus });
  }
  return rows;
}

// How heavy an icon looks: the stroke width of an outline (area over half
// the outline length, in units), or the share of its box a solid shape
// covers.
export function iconWeight(icon, form) {
  const k = ink(icon, 256);
  return form === 'fill' ? k.area / (icon.box * icon.box) : k.weight;
}

// The faintest detail of an icon drawn at `size` px: the lowest, over its
// connected ink pieces, of the strongest coverage each reaches, and over the
// holes it encloses (counters, marks cut out of a disc), of how open each
// stays at its most open pixel.
export function faintestDetail(icon, size) {
  return Math.min(...pieceStrength(icon, size).map((p) => p.best));
}

// The icon's ink centre (vertical) in its box, in pixels from the box top.
export function inkCentreY(icon, size) {
  return (ink(icon, 256).centre[1] * size) / icon.box;
}
