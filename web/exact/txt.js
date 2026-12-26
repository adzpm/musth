// LVGL 8.4 text layout for one label (lv_txt.c, lv_label.c), re-implemented:
// line breaking (_lv_txt_get_next_line with LV_TXT_BREAK_CHARS " ,.;:-",
// as the 2606.0 frontend's lv_conf.h sets it, and no long-word rule), widths,
// LV_LABEL_LONG_DOT's dots, and where each line is drawn. Text is handled as
// arrays of code points; recolour commands and right-to-left text are not
// used by the preview.

const BREAK = new Set([...' ,.;:-'].map((c) => c.codePointAt(0)));
const isBreak = (cp) => BREAK.has(cp) || (cp >= 0x4e00 && cp <= 0x9fa5);

export const cps = (s) => [...s].map((c) => c.codePointAt(0));

function glyphW(font, cp, next) {
  const g = font.glyph(cp, next || 0);
  return g ? g.adv : 0;
}

// lv_txt_get_width over cp[a..b)
export function widthOf(font, cp, a = 0, b = cp.length, ls = 0) {
  let w = 0;
  for (let i = a; i < b; i++) {
    const lw = glyphW(font, cp[i], i + 1 < b ? cp[i + 1] : 0);
    w += lw;
    if (lw > 0) w += ls;
  }
  if (w > 0) w -= ls;
  return w;
}

// lv_txt_get_next_word: returns { advance, width } for the word at cp[s..].
function nextWord(font, cp, s, ls, maxW, force) {
  if (s >= cp.length) return { advance: 0, width: 0 };
  let i = 0, curW = 0, wordLen = 0, breakIndex = -1, width = 0;
  let letter = cp[s];
  let letterNext = 0;
  while (s + i < cp.length) {
    letterNext = s + i + 1 < cp.length ? cp[s + i + 1] : 0;
    wordLen++;
    const lw = glyphW(font, letter, letterNext);
    curW += lw;
    if (lw > 0) curW += ls;
    if (breakIndex === -1 && curW - ls > maxW) breakIndex = i;
    if (letter === 10 || letter === 13 || isBreak(letter)) {
      if (i === 0 && breakIndex === -1) width = curW;
      wordLen--;
      break;
    }
    if (breakIndex === -1) width = curW;
    i++;
    letter = letterNext;
  }
  if (breakIndex === -1) {
    if (wordLen === 0 || (letter === 13 && letterNext === 10)) i++;
    return { advance: i, width };
  }
  if (force) return { advance: breakIndex, width };
  return { advance: 0, width: 0 };
}

// _lv_txt_get_next_line: number of code points in the line starting at s.
export function nextLine(font, cp, s, ls, maxW) {
  if (s >= cp.length) return 0;
  let i = 0;
  let max = maxW;
  while (s + i < cp.length && max > 0) {
    const w = nextWord(font, cp, s + i, ls, max, i === 0);
    max -= w.width;
    if (w.advance === 0) break;
    i += w.advance;
    if (cp[s] === 10 || cp[s] === 13) break;
    if (cp[s + i] === 10 || cp[s + i] === 13) {
      i++;
      break;
    }
  }
  if (i === 0) i = 1;
  return i;
}

// The lines of a wrapped label: [{ start, end }] in code points.
export function lines(font, cp, maxW, ls = 0) {
  const out = [];
  let s = 0;
  while (s < cp.length) {
    const n = nextLine(font, cp, s, ls, maxW);
    out.push({ start: s, end: s + n });
    s += n;
  }
  return out;
}

// lv_label_get_letter_on for a point in the content area.
function letterOn(font, cp, W, lineH, lineSpace, ls, px, py, align) {
  let lineStart = 0, newLineStart = 0, y = 0;
  while (lineStart < cp.length) {
    newLineStart += nextLine(font, cp, lineStart, ls, W);
    if (py <= y + lineH) {
      if (cp[newLineStart - 1] !== 10 && newLineStart >= cp.length) newLineStart++;
      break;
    }
    y += lineH + lineSpace;
    lineStart = newLineStart;
  }
  const end = Math.min(newLineStart, cp.length);
  let x = 0;
  if (align === 'center') x += Math.trunc(W / 2) - Math.trunc(widthOf(font, cp, lineStart, end, ls) / 2);
  else if (align === 'right') x += W - widthOf(font, cp, lineStart, end, ls);
  let i = 0, iAct = 0;
  if (newLineStart > 0) {
    while (i + lineStart < newLineStart) {
      const letter = cp[lineStart + i];
      const next = lineStart + i + 1 < cp.length ? cp[lineStart + i + 1] : 0;
      i++;
      const gw = glyphW(font, letter, next);
      if (px < x + gw || i + lineStart === newLineStart || lineStart + iAct >= cp.length) {
        i = iAct;
        break;
      }
      x += gw + ls;
      iAct = i;
    }
  }
  return i + lineStart;
}

// LV_LABEL_LONG_DOT on a label whose content area is W x H: the text as it
// is drawn (with "..." in place of what does not fit), or the text itself.
// The 2606.0 frontend's LVGL leaves one more dot's width free than upstream
// LVGL 8.4 does (its lv_label.c subtracts dot_width once more); upstream:
// false gives upstream's rule, which the reference vectors check.
export function dotted(font, text, W, H, ls = 0, lineSpace = 0, align = 'left', { muos = true } = {}) {
  const cp = cps(text);
  const lh = font.lineHeight;
  const n = lines(font, cp, W, ls).length;
  const height = n * lh + Math.max(0, n - 1) * lineSpace;
  if (height <= H || height <= lh || cp.length <= 3) return { text, dotted: false };
  const dot = glyphW(font, 46, 46);
  // The frontend's lv_label.c adds pad_left back and takes one more dot
  // width off; lv_label_get_letter_on then takes pad_left off again, so in
  // content coordinates (which letterOn uses) the label's padding drops out
  // and only the extra dot width remains.
  const px = W - (dot + ls) * 3 - (muos ? dot : 0);
  let py = H;
  const over = py % (lh + lineSpace);
  if (over >= lh) py = py - over + lh;
  else py = py - over - lineSpace;
  let id = letterOn(font, cp, W, lh, lineSpace, ls, px, py, align);
  while (id + 3 > cp.length) id--;
  return { text: String.fromCodePoint(...cp.slice(0, id)) + '...', dotted: true };
}

// Where lv_draw_label puts each line of a label whose content area starts at
// (x, y) and is W wide: [{ text, x, y }]. align: 'left' | 'center' | 'right'.
//
// A centred or right-aligned line is placed by its width. Upstream LVGL
// 8.4 measures every line as it was broken, the space that ends it
// included. The 2606.0 frontend's LVGL (its vendored lv_draw_label.c) drops
// the spaces that end the first line it draws before it measures it,
// unless the text right after that line is a line break; the lines after it
// are measured as upstream measures them, with their spaces. The first
// line it draws is the first that reaches into the clip area: lines whose
// bottom (y plus the font's line height) is above the clip's top are
// skipped first. So a wrapped, centred label's first visible line sits half
// a space further right than the same line would further down (seen on the
// console as 3 px in the content grid's labels, also on a label whose top
// lines its cell cuts off). clipTop: the clip's top in the same coordinates
// as y; muos: false gives upstream's rule.
export function layoutLabel(font, text, x, y, W, { align = 'left', ls = 0, lineSpace = 0, wrap = true, muos = true, clipTop = -Infinity } = {}) {
  const cp = cps(text);
  const ls_ = wrap ? lines(font, cp, W, ls) : [{ start: 0, end: cp.length }];
  return ls_.map((l, k) => {
    let end = l.end;
    while (end > l.start && (cp[end - 1] === 10 || cp[end - 1] === 13)) end--;
    let measured = end;
    const top = y + k * (font.lineHeight + lineSpace);
    const firstDrawn = top + font.lineHeight >= clipTop && (k === 0 || top - (font.lineHeight + lineSpace) + font.lineHeight < clipTop);
    if (muos && firstDrawn && end === l.end && cp[l.end] !== 10 && cp[l.end] !== 13) {
      while (measured > l.start && cp[measured - 1] === 32) measured--;
    }
    const lw = widthOf(font, cp, l.start, measured, ls);
    let px = x;
    if (align === 'center') px += Math.trunc((W - lw) / 2);
    else if (align === 'right') px += W - lw;
    return { text: String.fromCodePoint(...cp.slice(l.start, end)), x: px, y: y + k * (font.lineHeight + lineSpace), width: lw };
  });
}
