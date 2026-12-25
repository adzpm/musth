// LVGL 8.4 label text placement (lv_draw_label / lv_draw_sdl_draw_letter in
// the 2606.0 frontend) for a tiny_ttf font: one line, no recolour, LTR.
// Calls put(x, y, coverage) for every glyph pixel, in drawing order.

export function drawLine(font, text, x, y, put, letterSpace = 0) {
  const cps = [...text].map((c) => c.codePointAt(0));
  let px = x;
  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i];
    const g = font.glyph(cp, cps[i + 1] || 0);
    if (!g) continue;
    // lv_draw_sdl_draw_letter takes the glyph without its kerning partner
    const gd = font.glyph(cp, 0);
    if (gd.h && gd.w && gd.adv !== undefined) {
      const bm = font.bitmap(cp);
      if (!bm) {
        if (g.adv > 0) px += g.adv + letterSpace;
        continue;
      }
      const gx = px + gd.ox;
      const gy = y + (font.lineHeight - font.baseLine) - gd.h - gd.oy;
      for (let r = 0; r < gd.h; r++) for (let c = 0; c < gd.w; c++) {
        const a = bm[r * gd.w + c];
        if (a) put(gx + c, gy + r, a);
      }
    }
    if (g.adv > 0) px += g.adv + letterSpace;
  }
  return px - x;
}
