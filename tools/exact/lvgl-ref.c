// Reference output of LVGL 8.4's own code for the rules web/exact/ mirrors:
// the corner and border fragments of the SDL backend (from LVGL's radius
// masks), gradient strips, line breaking and LV_LABEL_LONG_DOT. Built and run
// by make-vectors.sh against upstream LVGL v8.4.0; the JavaScript must print
// the same (tests/exact.test.mjs).
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "lvgl.h"
#include "src/draw/sw/lv_draw_sw_gradient.h"
#include "src/extra/libs/tiny_ttf/lv_tiny_ttf.h"
#define STB_TRUETYPE_IMPLEMENTATION
#define STBTT_STATIC
#include "stb_truetype.h"

// Glyph metrics as the 2606.0 frontend's tiny_ttf takes them from
// stb_truetype 1.26: kerning only when there is a next glyph. (Upstream
// v8.4.0 also asks for kerning with glyph 0, which a class-based GPOS table
// can kern, and its stb_truetype copy then reads past the table on some
// fonts.) Only the layout code is LVGL's here; the metrics are the console's.
static stbtt_fontinfo info;
static float scale;
static bool console_dsc(const lv_font_t *f, lv_font_glyph_dsc_t *d, uint32_t letter, uint32_t next) {
  (void) f;
  memset(d, 0, sizeof(*d));
  if (letter < 0x20 || letter == 0xf8ff || letter == 0x200c) return true;
  int g1 = stbtt_FindGlyphIndex(&info, (int) letter);
  if (g1 == 0) return false;
  int g2 = next ? stbtt_FindGlyphIndex(&info, (int) next) : 0;
  int x1, y1, x2, y2, advw, lsb;
  stbtt_GetGlyphBitmapBox(&info, g1, scale, scale, &x1, &y1, &x2, &y2);
  stbtt_GetGlyphHMetrics(&info, g1, &advw, &lsb);
  int k = g2 > 0 ? stbtt_GetGlyphKernAdvance(&info, g1, g2) : 0;
  d->adv_w = (uint16_t) floor((((float) advw + (float) k) * scale) + 0.5f);
  d->box_w = x2 - x1 + 1;
  d->box_h = y2 - y1 + 1;
  d->ofs_x = x1;
  d->ofs_y = -y2;
  d->bpp = 8;
  return true;
}

static void flush(lv_disp_drv_t *d, const lv_area_t *a, lv_color_t *c) { (void)a; (void)c; lv_disp_flush_ready(d); }

// lv_draw_sdl_mask_dump_opa (src/draw/sdl/lv_draw_sdl_mask.c), without SDL.
static void dump(const lv_area_t *coords, const int16_t *ids, int16_t n) {
  lv_coord_t w = lv_area_get_width(coords), h = lv_area_get_height(coords);
  lv_opa_t *buf = malloc(w * h);
  for (lv_coord_t y = 0; y < h; y++) {
    lv_opa_t *line = &buf[y * w];
    memset(line, 0xff, w);
    lv_draw_mask_res_t res = lv_draw_mask_apply_ids(line, coords->x1, y + coords->y1, w, ids, n);
    if (res == LV_DRAW_MASK_RES_TRANSP) memset(line, 0, w);
  }
  printf("mask %d %d ", (int)w, (int)h);
  for (int i = 0; i < w * h; i++) printf("%02x", buf[i]);
  printf("\n");
  free(buf);
}

static void bg_frag(int r) {
  lv_area_t coords = {0, 0, r * 2 - 1, r * 2 - 1}, frag = {0, 0, r - 1, r - 1};
  lv_draw_mask_radius_param_t p;
  lv_draw_mask_radius_init(&p, &coords, r, 0);
  int16_t id = lv_draw_mask_add(&p, NULL);
  printf("bg %d ", r);
  dump(&frag, &id, 1);
  lv_draw_mask_remove_id(id);
}

// draw_border_generic's fragment (src/draw/sdl/lv_draw_sdl_rect.c).
static void border_frag(int rout, int rin, int ox1, int oy1, int ox2, int oy2, int fs) {
  lv_area_t fa = {0, 0, fs * 2 + 3 - 1, fs * 2 + 3 - 1};
  int16_t ids[2] = {LV_MASK_ID_INV, LV_MASK_ID_INV};
  lv_draw_mask_radius_param_t po, pi;
  if (rout > 0) { lv_draw_mask_radius_init(&po, &fa, rout, 0); ids[0] = lv_draw_mask_add(&po, NULL); }
  if (rin < 0) rin = 0;
  lv_area_t in = {fa.x1 + ox1, fa.y1 + oy1, fa.x2 + ox2, fa.y2 + oy2};
  lv_draw_mask_radius_init(&pi, &in, rin, 1);
  ids[1] = lv_draw_mask_add(&pi, NULL);
  printf("border %d %d %d %d %d %d %d ", rout, rin, ox1, oy1, ox2, oy2, fs);
  dump(&fa, ids, 2);
  lv_draw_mask_remove_id(ids[1]);
  if (ids[0] != LV_MASK_ID_INV) lv_draw_mask_remove_id(ids[0]);
}

static void gradient(uint32_t c0, uint32_t c1) {
  lv_grad_dsc_t g;
  memset(&g, 0, sizeof(g));
  g.dir = LV_GRAD_DIR_VER;
  g.stops_count = 2;
  g.stops[0].color = lv_color_hex(c0); g.stops[0].frac = 0;
  g.stops[1].color = lv_color_hex(c1); g.stops[1].frac = 255;
  printf("grad %06x %06x ", c0, c1);
  for (int i = 0; i < 256; i++) { lv_grad_color_t c = lv_gradient_calculate(&g, 256, i); printf("%02x%02x%02x", c.ch.red, c.ch.green, c.ch.blue); }
  printf("\n");
}

int main(int argc, char **argv) {
  lv_init();
  static lv_disp_draw_buf_t db; static lv_color_t px[640 * 10]; static lv_disp_drv_t drv;
  lv_disp_draw_buf_init(&db, px, NULL, 640 * 10);
  lv_disp_drv_init(&drv); drv.hor_res = 640; drv.ver_res = 480; drv.flush_cb = flush; drv.draw_buf = &db;
  lv_disp_drv_register(&drv);
  if (argc > 2) goto text;
  for (int r = 1; r <= 24; r++) bg_frag(r);
  // radius, border width and sides, as draw_border computes the fragment
  int widths[] = {1, 2, 3, 4};
  int radii[] = {0, 1, 2, 3, 4, 5, 8, 12, 20};
  int sides[] = {LV_BORDER_SIDE_FULL, LV_BORDER_SIDE_LEFT, LV_BORDER_SIDE_BOTTOM};
  for (int a = 0; a < 9; a++) for (int b = 0; b < 4; b++) for (int s = 0; s < 3; s++) {
    int rout = radii[a], bw = widths[b], side = sides[s];
    int ox1 = (side & LV_BORDER_SIDE_LEFT) ? bw : -(bw + rout);
    int ox2 = -((side & LV_BORDER_SIDE_RIGHT) ? bw : -(bw + rout));
    int oy1 = (side & LV_BORDER_SIDE_TOP) ? bw : -(bw + rout);
    int oy2 = -((side & LV_BORDER_SIDE_BOTTOM) ? bw : -(bw + rout));
    int rin = rout - bw > 0 ? rout - bw : 0;
    int ms = ox1; if (oy1 > ms) ms = oy1; if (-ox2 > ms) ms = -ox2; if (-oy2 > ms) ms = -oy2;
    int fs = rout > ms ? rout : ms;
    border_frag(rout, rin, ox1, oy1, ox2, oy2, fs);
  }
  gradient(0x000000, 0xffffff); gradient(0xf3eee4, 0x2b3a46); gradient(0x1f7a3a, 0xb4492c); gradient(0xffffff, 0x000000);
  return 0;
text:
  // Text: line breaking and LV_LABEL_LONG_DOT with a font at a size.
  {
    FILE *f = fopen(argv[1], "rb"); fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
    unsigned char *d = malloc(n); if (fread(d, 1, n, f) != (size_t)n) return 1; fclose(f);
    lv_font_t *font = lv_tiny_ttf_create_data(d, n, atoi(argv[2]));
    stbtt_InitFont(&info, d, stbtt_GetFontOffsetForIndex(d, 0));
    scale = stbtt_ScaleForMappingEmToPixels(&info, atoi(argv[2]));
    font->get_glyph_dsc = console_dsc;
    const char *texts[] = {"Content on your storage cards can be found and launched here. Folders open into lists, and the last place you were is remembered.",
      "Delta Orchard and the Long Road to the Lighthouse", "Explore Content", "a,b.c;d:e-f g", "Supercalifragilisticexpialidocious and more", "Settings saved"};
    int ws[] = {120, 200, 260, 380, 520};
    for (int t = 0; t < 6; t++) for (int k = 0; k < 5; k++) {
      const char *s = texts[t]; uint32_t at = 0; printf("lines %d %d", t, ws[k]);
      while (s[at]) { uint32_t len = _lv_txt_get_next_line(&s[at], font, 0, ws[k], NULL, LV_TEXT_FLAG_NONE); printf(" %u", len); at += len; }
      printf("\n");
      lv_obj_t *l = lv_label_create(lv_scr_act());
      lv_obj_set_style_text_font(l, font, 0);
      lv_label_set_long_mode(l, LV_LABEL_LONG_DOT);
      lv_obj_set_size(l, ws[k], font->line_height);
      lv_label_set_text(l, s);
      lv_obj_update_layout(l);
      printf("dot %d %d %s\n", t, ws[k], lv_label_get_text(l));
      lv_obj_del(l);
    }
  }
  return 0;
}
