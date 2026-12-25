// Reference output of the console's glyph path, from the C original: LVGL
// tiny_ttf as patched in the muOS 2606.0 frontend calls stb_truetype 1.26
// like this. Prints the font's line metrics, every printable ASCII glyph
// (advance, box, offsets, 8-bit coverage in hex) and the kerned advances.
// web/exact/stbtt.js must print exactly the same (tests/exact.test.mjs).
//
//   cc -O2 -ffp-contract=off -o stbtt-ref stbtt-ref.c -lm && ./stbtt-ref font.ttf 20
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#define STB_TRUETYPE_IMPLEMENTATION
#define STBTT_STATIC
#include "stb_truetype.h"

int main(int argc, char **argv) {
  if (argc < 3) return 2;
  FILE *f = fopen(argv[1], "rb");
  if (!f) return 1;
  fseek(f, 0, SEEK_END);
  long n = ftell(f);
  fseek(f, 0, SEEK_SET);
  unsigned char *d = malloc(n);
  if (fread(d, 1, n, f) != (size_t) n) return 1;
  fclose(f);
  int size = atoi(argv[2]);
  stbtt_fontinfo info;
  if (!stbtt_InitFont(&info, d, stbtt_GetFontOffsetForIndex(d, 0))) return 1;
  int asc, desc, gap;
  stbtt_GetFontVMetrics(&info, &asc, &desc, &gap);
  float scale = stbtt_ScaleForMappingEmToPixels(&info, size);
  int line_height = (int) (scale * (asc - desc + gap)), base_line = (int) (scale * (gap - desc));
  printf("scale %.9g line_height %d base_line %d\n", scale, line_height, base_line);
  for (int cp = 32; cp < 127; cp++) {
    int g1 = stbtt_FindGlyphIndex(&info, cp);
    if (!g1) continue;
    int x1, y1, x2, y2;
    stbtt_GetGlyphBitmapBox(&info, g1, scale, scale, &x1, &y1, &x2, &y2);
    int advw, lsb;
    stbtt_GetGlyphHMetrics(&info, g1, &advw, &lsb);
    int adv = (int) floor(((float) advw) * scale + 0.5f);
    int w = x2 - x1 + 1, h = y2 - y1 + 1; // tiny_ttf's box: one more than stb's
    printf("g %d %d %d %d %d %d\n", cp, adv, w, h, x1, -y2);
    unsigned char *buf = calloc(w * h, 1);
    stbtt_MakeGlyphBitmap(&info, buf, w, h, w, scale, scale, g1);
    for (int i = 0; i < w * h; i++) printf("%02x", buf[i]);
    printf("\n");
    free(buf);
  }
  for (int a = 33; a < 127; a++)
    for (int b = 33; b < 127; b++) {
      int ga = stbtt_FindGlyphIndex(&info, a), gb = stbtt_FindGlyphIndex(&info, b);
      if (!ga || !gb) continue;
      int k = stbtt_GetGlyphKernAdvance(&info, ga, gb);
      if (!k) continue;
      int advw, lsb;
      stbtt_GetGlyphHMetrics(&info, ga, &advw, &lsb);
      printf("k %d %d %d %d\n", a, b, k, (int) floor((((float) advw + (float) k) * scale) + 0.5f));
    }
  return 0;
}
