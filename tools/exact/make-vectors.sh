#!/bin/sh
# Rebuilds the reference vectors of the console-exact drawing (web/exact/)
# from the C originals:
#   exact-stbtt.json  the glyph path, stbtt-ref.c over stb_truetype 1.26 (the
#                     version the muOS 2606.0 frontend vendors);
#   exact-lvgl.json   corner and border fragments, gradient strips, line
#                     breaking and dots, lvgl-ref.c over upstream LVGL v8.4.0;
#   exact-svg.json    every built-in icon's SVG rendered by plutosvg-ref.c
#                     over plutosvg 0.0.8 and plutovg 1.3.3.
# Each output is stored as a SHA-256 of what the reference prints for every
# bundled font at the listed sizes.
#
#   tools/exact/make-vectors.sh [OUT_DIR]     (default: tests/vectors)
#
# Needs a C compiler (cc), curl and node; the sources are fetched once into a
# cache under the temporary directory and checked against their hashes.
# Exits 3 when the compiler or a download is not available.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
out=${1:-"$repo/tests/vectors"}
STB_COMMIT=c0c982601f40183e74d84a61237e968dca08380e
STB_SHA256=a34d8d536ce7c11b9163ab2d524721c1f4df1452cce6595c4f11d3048384f925
LVGL_TAG=v8.4.0
LVGL_SHA256=3b454d602e1667b9bd2c434f5e8156753d92cf3e71fc40a0cb0d99fca9a605be
PLUTOVG_TAG=v1.3.3
PLUTOVG_SHA256=2b0d17a6e016f47b86f9c00e2cb82600041b1ea1f7d2a00c2d46ae542cbfed3c
PLUTOSVG_TAG=v0.0.8
PLUTOSVG_SHA256=49d5cfe772d3aa10cd4879f2f6e189f5083c08e4c8ea01bf3d5b87c97dfca7d2

command -v cc >/dev/null 2>&1 || { echo 'no C compiler (cc)' >&2; exit 3; }
command -v curl >/dev/null 2>&1 || { echo 'no curl' >&2; exit 3; }
command -v node >/dev/null 2>&1 || { echo 'no node' >&2; exit 3; }
cache="${TMPDIR:-/tmp}/musth-exact-cache"
mkdir -p "$cache"
fetch() { # url file sha256
  if [ ! -f "$cache/$2" ] || ! echo "$3  $cache/$2" | shasum -a 256 -c - >/dev/null 2>&1; then
    curl -sSfL -o "$cache/$2.part" "$1" || { echo "cannot download $1" >&2; exit 3; }
    mv "$cache/$2.part" "$cache/$2"
  fi
  echo "$3  $cache/$2" | shasum -a 256 -c - >/dev/null || { echo "$2 does not match its hash" >&2; exit 1; }
}
fetch "https://raw.githubusercontent.com/nothings/stb/$STB_COMMIT/stb_truetype.h" stb_truetype.h "$STB_SHA256"
fetch "https://github.com/lvgl/lvgl/archive/refs/tags/$LVGL_TAG.tar.gz" "lvgl-$LVGL_TAG.tar.gz" "$LVGL_SHA256"
fetch "https://github.com/sammycage/plutovg/archive/refs/tags/$PLUTOVG_TAG.tar.gz" "plutovg-$PLUTOVG_TAG.tar.gz" "$PLUTOVG_SHA256"
fetch "https://github.com/sammycage/plutosvg/archive/refs/tags/$PLUTOSVG_TAG.tar.gz" "plutosvg-$PLUTOSVG_TAG.tar.gz" "$PLUTOSVG_SHA256"
# A few Bootstrap Icons (MIT) as SVG inputs, each checked against its hash.
bi="$here/bootstrap-icons.txt"
bi_tag=$(awk '$1 == "tag" { print $2 }' "$bi")
set -- $(awk '!/^#/ && NF == 2 && $1 != "tag" { print $1, $2 }' "$bi")
while [ $# -ge 2 ]; do
  if [ "$1" = LICENSE ]; then path=LICENSE; else path="icons/$1.svg"; fi
  fetch "https://raw.githubusercontent.com/twbs/icons/$bi_tag/$path" "bootstrap-icons-$bi_tag-${path##*/}" "$2"
  shift 2
done

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp "$cache/stb_truetype.h" "$here/stbtt-ref.c" "$here/lvgl-ref.c" "$tmp/"
tar -xzf "$cache/lvgl-$LVGL_TAG.tar.gz" -C "$tmp"
lv="$tmp/lvgl-${LVGL_TAG#v}"
tar -xzf "$cache/plutovg-$PLUTOVG_TAG.tar.gz" -C "$tmp"
tar -xzf "$cache/plutosvg-$PLUTOSVG_TAG.tar.gz" -C "$tmp"
pvg="$tmp/plutovg-${PLUTOVG_TAG#v}"
psv="$tmp/plutosvg-${PLUTOSVG_TAG#v}"
# No fused multiply-add: the JavaScript port rounds every product (see
# web/exact/stbtt.js); a contracting build differs in a handful of pixels.
cc -O2 -ffp-contract=off -o "$tmp/stbtt-ref" "$tmp/stbtt-ref.c" -lm
# LVGL with the options of the 2606.0 frontend's lv_conf.h that these rules
# depend on; everything else at LVGL's defaults.
cc -O1 -ffp-contract=off -w -DLV_CONF_SKIP -DLV_COLOR_DEPTH=32 -DLV_MEM_CUSTOM=1 -DLV_USE_TINY_TTF=1 \
  -DLV_CIRCLE_CACHE_SIZE=8 '-DLV_TXT_BREAK_CHARS=" ,.;:-"' -I"$lv" -I"$tmp" -o "$tmp/lvgl-ref" "$tmp/lvgl-ref.c" \
  $(find "$lv/src" -name '*.c' | sort) -lm
# plutosvg and plutovg as they are, built without fused multiply-add and with
# the single precision libm functions taken as correctly rounded (libm-shim.h).
cc -O1 -ffp-contract=off -w -include "$here/libm-shim.h" -DPLUTOVG_BUILD -DPLUTOVG_BUILD_STATIC \
  -DPLUTOSVG_BUILD -DPLUTOSVG_BUILD_STATIC -I"$pvg/include" -I"$psv/source" -o "$tmp/plutosvg-ref" \
  "$here/plutosvg-ref.c" "$psv/source/plutosvg.c" $(find "$pvg/source" -name '*.c' | sort) -lm

sum() { shasum -a 256 | cut -d' ' -f1; }
# The bundled fonts, and fonts kept for the tests only (tests/fonts/).
fonts=$(cd "$repo" && ls web/fonts/*/*.ttf tests/fonts/*/*.ttf tests/fonts/*/*.otf | sort)
{
  printf '{\n  "stb_truetype": "%s",\n  "outputs": {\n' "$STB_COMMIT"
  first=1
  for rel in $fonts; do
    for size in 12 16 20 21 25 31 40; do
      s=$("$tmp/stbtt-ref" "$repo/$rel" "$size" | sum)
      [ $first = 1 ] || printf ',\n'
      first=0
      printf '    "%s@%s": "%s"' "$rel" "$size" "$s"
    done
  done
  printf '\n  }\n}\n'
} > "$out/exact-stbtt.json"
{
  printf '{\n  "lvgl": "%s",\n  "outputs": {\n' "$LVGL_TAG"
  printf '    "shapes": "%s"' "$("$tmp/lvgl-ref" | sum)"
  for rel in $fonts; do
    # The CFF operator font has ten letters: text layout with letters a font
    # lacks depends on the console's fallback fonts, not on these rules.
    case "$rel" in tests/fonts/musth-cff/*) continue ;; esac
    for size in 20 25; do
      printf ',\n    "text:%s@%s": "%s"' "$rel" "$size" "$("$tmp/lvgl-ref" "$repo/$rel" "$size" | sum)"
    done
  done
  printf '\n  }\n}\n'
} > "$out/exact-lvgl.json"
mkdir "$tmp/svg"
sizes=$(node -e "import('$here/icon-svgs.mjs').then((m) => console.log(m.SIZES.join(',')))")
svgs=$(node "$here/icon-svgs.mjs" "$tmp/svg")
{
  printf '{\n  "plutovg": "%s",\n  "plutosvg": "%s",\n  "sizes": "%s",\n  "outputs": {\n' "$PLUTOVG_TAG" "$PLUTOSVG_TAG" "$sizes"
  first=1
  for f in $svgs; do
    name=$(basename "$f" .svg)
    [ $first = 1 ] || printf ',\n'
    first=0
    printf '    "%s": "%s"' "$name" "$("$tmp/plutosvg-ref" "$sizes" "$f" | sum)"
  done
  printf '\n  }\n}\n'
} > "$out/exact-svg.json"
PLUTOVG_TAG="$PLUTOVG_TAG" PLUTOSVG_TAG="$PLUTOSVG_TAG" node "$here/bootstrap-vectors.mjs" "$bi" "$cache" "$tmp/plutosvg-ref" "$out/exact-svg-bootstrap.json"
mkdir "$tmp/cases"
csizes=$(node -e "import('$here/svg-cases.mjs').then((m) => console.log(m.SIZES.join(',')))")
cases=$(node "$here/svg-cases.mjs" "$tmp/cases")
{
  printf '{\n  "plutovg": "%s",\n  "plutosvg": "%s",\n  "sizes": "%s",\n  "outputs": {\n' "$PLUTOVG_TAG" "$PLUTOSVG_TAG" "$csizes"
  first=1
  for f in $cases; do
    name=$(basename "$f" .svg)
    [ $first = 1 ] || printf ',\n'
    first=0
    printf '    "%s": "%s"' "$name" "$("$tmp/plutosvg-ref" "$csizes" "$f" | sum)"
  done
  printf '\n  }\n}\n'
} > "$out/exact-svg-cases.json"
echo "wrote $out/exact-stbtt.json, exact-lvgl.json, exact-svg.json, exact-svg-bootstrap.json and exact-svg-cases.json"
