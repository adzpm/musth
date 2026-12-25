// Reference output of the console's SVG path: plutosvg 0.0.8 over plutovg
// 1.3.3 render each SVG at the given sizes, and the pixels are turned from
// premultiplied BGRA into straight RGBA with the reciprocal table the muOS
// 2606.0 frontend's decoder uses (common/display/svg.c, re-implemented).
// web/exact/plutovg.js must print the same (tests/exact.test.mjs).
//
//   plutosvg-ref SIZE[,SIZE...] FILE.svg [FILE.svg ...]
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "plutosvg.h"

int main(int argc, char **argv) {
  if (argc < 3) return 2;
  uint32_t recip255[256] = {0};
  for (int a = 1; a < 255; a++) recip255[a] = (255u * 65536u + (uint32_t) a / 2u) / (uint32_t) a;
  for (int k = 2; k < argc; k++) {
    plutosvg_document_t *doc = plutosvg_document_load_from_file(argv[k], -1, -1);
    if (!doc) { printf("fail %s\n", argv[k]); continue; }
    char sizes[256];
    snprintf(sizes, sizeof sizes, "%s", argv[1]);
    for (char *t = strtok(sizes, ","); t; t = strtok(NULL, ",")) {
      int w = atoi(t), h = w;
      plutovg_surface_t *s = plutosvg_document_render_to_surface(doc, NULL, w, h, NULL, NULL, NULL);
      if (!s) { printf("none %d\n", w); continue; }
      const unsigned char *px = plutovg_surface_get_data(s);
      int stride = plutovg_surface_get_stride(s);
      printf("svg %d %d ", w, h);
      for (int y = 0; y < h; y++)
        for (int x = 0; x < w; x++) {
          const unsigned char *p = px + y * stride + x * 4;
          unsigned b = p[0], g = p[1], r = p[2], a = p[3];
          if (a > 0 && a < 255) {
            uint32_t rc = recip255[a];
            b = (uint8_t) ((b * rc + 32768u) >> 16);
            g = (uint8_t) ((g * rc + 32768u) >> 16);
            r = (uint8_t) ((r * rc + 32768u) >> 16);
          }
          printf("%02x%02x%02x%02x", r, g, b, a);
        }
      printf("\n");
      plutovg_surface_destroy(s);
    }
    plutosvg_document_destroy(doc);
  }
  return 0;
}
