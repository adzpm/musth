// The console-exact drawing (web/exact/): the glyph rasteriser must print
// exactly what the C original prints (tools/exact/stbtt-ref.c over the
// pinned stb_truetype, hashes in tests/vectors/exact-stbtt.json; rebuild with
// tools/exact/make-vectors.sh), and LVGL's corner masks must keep their values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tinyTtf, findGlyphIndex, glyphKernAdvance, hMetrics } from '../web/exact/stbtt.js';
import { radiusMask, dumpMask } from '../web/exact/lvmask.js';
import { rectBg, rectBorder, text, gradientColour, gradientAt, screenGradient } from '../web/exact/raster.js';
import { cps, lines, dotted, layoutLabel, widthOf } from '../web/exact/txt.js';
import { Painter } from '../web/exact/painter.js';
import { renderSvg, svgTargetSize, parsePath } from '../web/exact/plutovg.js';
import { iconSet, SIZES } from '../tools/exact/icon-svgs.mjs';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const f = Math.fround;

// %.9g of a float, as printf writes it for these scales (0.001 .. 1): from
// the exact decimal value, ties to even.
function g9(v) {
  if (!(v > 0 && v < 1)) return String(Number(Number(v).toPrecision(9)));
  const exact = Number(v).toFixed(60).replace(/0+$/, '');
  const [, frac] = exact.split('.');
  const lead = frac.match(/^0*/)[0].length;
  const digits = frac.slice(lead);
  if (digits.length <= 9) return exact.replace(/\.$/, '');
  let keep = BigInt(digits.slice(0, 9));
  const rest = digits.slice(9);
  if (rest[0] > '5' || (rest[0] === '5' && (/[1-9]/.test(rest.slice(1)) || keep % 2n === 1n))) keep += 1n;
  let s = keep.toString();
  let zeros = lead;
  if (s.length > 9) { s = s.slice(0, 9); zeros -= 1; }
  return ('0.' + '0'.repeat(zeros) + s).replace(/0+$/, '').replace(/\.$/, '');
}

function refOutput(font) {
  const lines = [`scale ${g9(font.scale)} line_height ${font.lineHeight} base_line ${font.baseLine}`];
  for (let cp = 32; cp < 127; cp++) {
    const g = font.glyph(cp, 0);
    if (!g) continue;
    const { advance } = hMetrics(font.info, g.g);
    const adv = Math.floor(f(f(f(advance) * font.scale) + 0.5));
    lines.push(`g ${cp} ${adv} ${g.w} ${g.h} ${g.ox} ${g.oy}`);
    lines.push(Buffer.from(font.bitmap(cp)).toString('hex'));
  }
  for (let a = 33; a < 127; a++) {
    for (let b = 33; b < 127; b++) {
      const ga = findGlyphIndex(font.info, a), gb = findGlyphIndex(font.info, b);
      if (!ga || !gb) continue;
      const k = glyphKernAdvance(font.info, ga, gb);
      if (!k) continue;
      lines.push(`k ${a} ${b} ${k} ${font.glyph(a, b).adv}`);
    }
  }
  return lines.join('\n') + '\n';
}

test('glyph rasteriser prints what stb_truetype 1.26 prints, for every bundled font, a CFF font and every size', async () => {
  const vectors = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'exact-stbtt.json'), 'utf8'));
  const entries = Object.entries(vectors.outputs);
  assert.ok(entries.length >= 40);
  // A legacy kern table (every bundled font kerns through GPOS).
  assert.ok(entries.some(([k]) => k.startsWith('tests/fonts/arvo/')), 'a font with a kern table is covered');
  assert.ok(entries.some(([k]) => k.endsWith('.otf@20')), 'a CFF font is covered');
  const cache = new Map();
  for (const [key, want] of entries) {
    const [file, size] = key.split('@');
    if (!cache.has(file)) cache.set(file, new Uint8Array(await readFile(join(root, file))));
    const got = createHash('sha256').update(refOutput(tinyTtf(cache.get(file), Number(size)))).digest('hex');
    assert.equal(got, want, key);
  }
});

test('LVGL radius masks keep their corner values', () => {
  const corner = (r) => {
    const m = dumpMask({ x1: 0, y1: 0, x2: r - 1, y2: r - 1 }, [radiusMask({ x1: 0, y1: 0, x2: 2 * r - 1, y2: 2 * r - 1 }, r)]);
    return [...m.data];
  };
  assert.deepEqual(corner(3), [0, 128, 240, 128, 255, 255, 240, 255, 255]);
  assert.deepEqual(corner(6).slice(0, 12), [0, 0, 0, 96, 192, 255, 0, 16, 208, 255, 255, 255]);
});

test('a rounded rectangle edge row and a left border come out as the console draws them', () => {
  const img = { w: 40, h: 20, data: new Uint8Array(40 * 20 * 4) };
  for (let i = 0; i < 40 * 20; i++) img.data.set([0xf3, 0xee, 0xe4, 255], i * 4);
  const c = { x1: 2, y1: 2, x2: 37, y2: 17 };
  rectBg(img, c, null, 3, [0xe4, 0xdc, 0xcc]);
  rectBorder(img, c, null, 3, 'left', 3, [0xb4, 0x49, 0x2c]);
  const px = (x, y) => [...img.data.slice((y * 40 + x) * 4, (y * 40 + x) * 4 + 3)].map((v) => v.toString(16).padStart(2, '0')).join('');
  // what the fragments give: lighter edge rows, the mark's rounded corner
  assert.equal(px(20, 2), 'e5ddcd');
  assert.equal(px(20, 3), 'e4dccc');
  assert.equal(px(3, 2), 'cf9782');
  assert.equal(px(4, 2), 'b75235');
  assert.equal(px(2, 3), 'cf9782');
  assert.equal(px(36, 2), 'ebe5d8');
  assert.equal(px(2, 10), 'b4492c');
});

test('text blending lands on the measured values', async () => {
  const font = tinyTtf(new Uint8Array(await readFile(join(root, 'web', 'fonts', 'crimson', 'CrimsonText-SemiBold.ttf'))), 21);
  const img = { w: 60, h: 30, data: new Uint8Array(60 * 30 * 4) };
  for (let i = 0; i < 60 * 30; i++) img.data.set([0xf3, 0xee, 0xe4, 255], i * 4);
  text(img, font, 'Hx', 2, 0, [0x24, 0x21, 0x1c]);
  const ink = [...img.data].filter((v, i) => i % 4 === 0 && v < 0x80).length;
  assert.ok(ink > 20, 'the glyphs are drawn');
});

// What tools/exact/lvgl-ref.c prints, from the JavaScript.
const area = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 });
const hex = (a) => Buffer.from(a).toString('hex');
function lvglShapes() {
  const out = [];
  for (let r = 1; r <= 24; r++) {
    const m = dumpMask(area(0, 0, r - 1, r - 1), [radiusMask(area(0, 0, 2 * r - 1, 2 * r - 1), r)]);
    out.push(`bg ${r} mask ${m.w} ${m.h} ${hex(m.data)}`);
  }
  for (const rout of [0, 1, 2, 3, 4, 5, 8, 12, 20]) for (const bw of [1, 2, 3, 4]) for (const side of [15, 1, 8]) {
    const ox1 = side & 1 ? bw : -(bw + rout), ox2 = -(side & 2 ? bw : -(bw + rout));
    const oy1 = side & 4 ? bw : -(bw + rout), oy2 = -(side & 8 ? bw : -(bw + rout));
    const rin = Math.max(rout - bw, 0), fs = Math.max(rout, ox1, oy1, -ox2, -oy2);
    const fa = area(0, 0, fs * 2 + 2, fs * 2 + 2);
    const masks = rout > 0 ? [radiusMask(fa, rout, false)] : [];
    masks.push(radiusMask(area(ox1, oy1, fa.x2 + ox2, fa.y2 + oy2), rin, true));
    const m = dumpMask(fa, masks);
    out.push(`border ${rout} ${rin} ${ox1} ${oy1} ${ox2} ${oy2} ${fs} mask ${m.w} ${m.h} ${hex(m.data)}`);
  }
  const rgb = (v) => [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  for (const [a, b] of [[0x000000, 0xffffff], [0xf3eee4, 0x2b3a46], [0x1f7a3a, 0xb4492c], [0xffffff, 0x000000]]) {
    let row = '';
    for (let i = 0; i < 256; i++) row += hex(gradientColour(rgb(a), rgb(b), 256, i));
    out.push(`grad ${a.toString(16).padStart(6, '0')} ${b.toString(16).padStart(6, '0')} ${row}`);
  }
  return out.join('\n') + '\n';
}
const TEXTS = ['Content on your storage cards can be found and launched here. Folders open into lists, and the last place you were is remembered.', 'Delta Orchard and the Long Road to the Lighthouse', 'Explore Content', 'a,b.c;d:e-f g', 'Supercalifragilisticexpialidocious and more', 'Settings saved'];
function lvglText(font) {
  const out = [];
  TEXTS.forEach((s, t) => {
    for (const w of [120, 200, 260, 380, 520]) {
      out.push(`lines ${t} ${w} ` + lines(font, cps(s), w).map((l) => l.end - l.start).join(' '));
      out.push(`dot ${t} ${w} ${dotted(font, s, w, font.lineHeight, 0, 0, 'left', { muos: false }).text}`);
    }
  });
  return out.join('\n') + '\n';
}
const sha = (s) => createHash('sha256').update(s).digest('hex');

test('corner and border fragments, gradients, line breaking and dots print what LVGL 8.4 prints', async () => {
  const vectors = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'exact-lvgl.json'), 'utf8'));
  assert.equal(sha(lvglShapes()), vectors.outputs.shapes, 'shapes');
  for (const [key, want] of Object.entries(vectors.outputs)) {
    if (!key.startsWith('text:')) continue;
    const [file, size] = key.slice(5).split('@');
    const font = tinyTtf(new Uint8Array(await readFile(join(root, file))), Number(size));
    assert.equal(sha(lvglText(font)), want, key);
  }
});

test('the checked-in vectors are what the C references make (skipped without a compiler or the sources)', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'musth-vectors-'));
  try {
    const r = spawnSync(join(root, 'tools', 'exact', 'make-vectors.sh'), [dir], { encoding: 'utf8', timeout: 300000 });
    if (r.status === 3 || r.error) {
      t.skip(`no C compiler or no sources: ${(r.stderr || String(r.error)).trim()}`);
      return;
    }
    assert.equal(r.status, 0, r.stderr);
    for (const f of ['exact-stbtt.json', 'exact-lvgl.json', 'exact-svg.json', 'exact-svg-bootstrap.json', 'exact-svg-cases.json']) {
      assert.equal(await readFile(join(dir, f), 'utf8'), await readFile(join(root, 'tests', 'vectors', f), 'utf8'), f);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('LV_LABEL_LONG_DOT in the 2606.0 frontend leaves one more dot width free than upstream', async () => {
  const font = tinyTtf(new Uint8Array(await readFile(join(root, 'web', 'fonts', 'crimson', 'CrimsonText-SemiBold.ttf'))), 20);
  const s = 'Supercalifragilisticexpialidocious and more';
  const up = dotted(font, s, 200, font.lineHeight, 0, 0, 'left', { muos: false }).text;
  const mu = dotted(font, s, 200, font.lineHeight).text;
  assert.ok(mu.endsWith('...') && up.endsWith('...'));
  assert.ok(mu.length < up.length, `${mu} against ${up}`);
  // a text that fits keeps all of itself
  assert.deepEqual(dotted(font, 'Short', 200, font.lineHeight), { text: 'Short', dotted: false });
});

test('labels: centred lines start where lv_draw_label starts them', async () => {
  const font = tinyTtf(new Uint8Array(await readFile(join(root, 'web', 'fonts', 'crimson', 'CrimsonText-SemiBold.ttf'))), 20);
  const w = widthOf(font, cps('Hello world'));
  const [c] = layoutLabel(font, 'Hello world', 10, 5, 201, { align: 'center' });
  assert.equal(c.x, 10 + Math.trunc((201 - w) / 2));
  const [r] = layoutLabel(font, 'Hello world', 10, 5, 201, { align: 'right' });
  assert.equal(r.x, 10 + 201 - w);
  const wrapped = layoutLabel(font, TEXTS[0], 0, 0, 200);
  assert.ok(wrapped.length > 1);
  wrapped.forEach((l, i) => assert.equal(l.y, i * font.lineHeight));
});

test('a vertical gradient samples the 256-step strip the way the SDL backend stretches it', () => {
  const c = area(0, 0, 9, 479);
  const at = gradientAt(c, c, [0, 0, 0], [255, 255, 255], true);
  assert.deepEqual(at(0, 0), [0, 0, 0]);
  assert.deepEqual(at(0, 479), [255, 255, 255]);
  // row j reads texel floor((j + 0.5) * 256 / 480): row 240 is texel 128
  assert.deepEqual(at(0, 240), gradientColour([0, 0, 0], [255, 255, 255], 256, 128));
});

test('the frame: clipping, opaque screens and transparent pictures', () => {
  const p = new Painter(20, 10);
  p.clear('#102030');
  p.save();
  p.clipRect(0, 0, 5, 10);
  p.rect(0, 0, 20, 10, 0, '#ffffff');
  p.restore();
  assert.deepEqual([...p.data.slice(0, 4)], [255, 255, 255, 255]);
  assert.deepEqual([...p.data.slice(5 * 4, 5 * 4 + 4)], [16, 32, 48, 255]);
  const q = new Painter(4, 4, { transparent: true });
  assert.equal(q.data[3], 0);
  q.rect(0, 0, 4, 4, 0, '#ff0000', 128);
  assert.deepEqual([...q.data.slice(0, 4)], [255, 0, 0, 128]);
});

test("the screen gradient: the frontend's own dithered gradient, quirks included", () => {
  const px = (b, w, x, y) => [...b.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
  const plain = screenGradient(8, 256, [0, 0, 0], [255, 255, 255], { dither: false });
  assert.deepEqual(px(plain, 8, 0, 0), [0, 0, 0]);
  // row y: grad = y * 255 / 256, colour = 0 + (255 * grad >> 8)
  assert.deepEqual(px(plain, 8, 3, 128), [126, 126, 126]);
  // 4x4 ordered dither of -7..+8, clamped
  const d = screenGradient(8, 256, [100, 100, 100], [100, 100, 100]);
  assert.deepEqual([0, 1, 2, 3].map((x) => px(d, 8, x, 0)[0]), [93, 101, 95, 103]);
  assert.deepEqual([0, 1, 2, 3].map((y) => px(d, 8, 0, y)[0]), [93, 105, 96, 108]);
  // across: a whole step per pixel, worked out once, wrapping past 0
  const h = screenGradient(640, 1, [10, 10, 10], [0, 0, 0], { vertical: false, dither: false });
  assert.deepEqual(px(h, 640, 0, 0), [10, 10, 10]);
  assert.deepEqual(px(h, 640, 11, 0), [255, 255, 255]);
});

test('exported pictures are composed exactly as on main (compose.js is main renderer; the PNGs match where the browser does)', async (t) => {
  const V = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'picture-exports.json'), 'utf8'));
  const text = await readFile(join(root, 'web', 'compose.js'), 'utf8');
  const marker = '// ---- the renderer, unchanged, below ----\n';
  assert.ok(text.includes(marker));
  assert.equal(createHash('sha256').update(text.slice(text.indexOf(marker) + marker.length)).digest('hex'), V.renderSha256, 'compose.js is the renderer of main, unchanged');
  const { findBrowser, exportPictures } = await import('../tools/picture-exports.mjs');
  const browser = await findBrowser();
  if (!browser || typeof WebSocket === 'undefined') {
    t.skip('no headless Chromium here to draw the pictures');
    return;
  }
  const got = await exportPictures(join(root, 'web'), browser);
  if (got.browser !== V.browser) {
    t.skip(`the pictures were recorded in ${V.browser}; this is ${got.browser}, whose canvas text differs`);
    return;
  }
  // The content grid's tiles (three variants have a grid since) are pictures
  // main never made; their drawing is held by the recorded logs below.
  const mainKinds = Object.fromEntries(Object.entries(got.themes).map(([n, files]) => [n, Object.fromEntries(Object.entries(files).filter(([path]) => !path.startsWith('catalogue/')))]));
  assert.deepEqual(mainKinds, V.themes);
});

// The same pictures without a browser: every drawing operation of every
// exported picture, and the archive the export assembles from them (which
// file holds which picture, in which format, with which fonts and icons),
// recorded by tools/picture-ops.mjs with a recording canvas in Node,
// against the log in tests/vectors/picture-ops/. A change that moves
// anything in an exported picture or archive regenerates that log in the
// same commit:
//   node tools/picture-ops.mjs web tests/vectors/picture-ops
test('exported pictures draw the recorded operations and land in the recorded files (no browser needed)', async () => {
  const { pictureOps, opsText } = await import('../tools/picture-ops.mjs');
  const dir = join(root, 'tests', 'vectors', 'picture-ops');
  const ops = await pictureOps(join(root, 'web'));
  const { readdir } = await import('node:fs/promises');
  assert.deepEqual((await readdir(dir)).filter((f) => f.endsWith('.txt')).sort(), Object.keys(ops).map((n) => `${n}.txt`).sort(), 'one recorded log per theme');
  for (const [name, pics] of Object.entries(ops)) {
    const want = (await readFile(join(dir, `${name}.txt`), 'utf8')).split('\n');
    const got = opsText(pics).split('\n');
    const at = got.findIndex((l, i) => l !== want[i]);
    if (at < 0 && got.length === want.length) continue;
    const i = at < 0 ? Math.min(got.length, want.length) : at;
    const picture = got.slice(0, i + 1).reverse().find((l) => l.startsWith('## ')) || '';
    assert.fail(`${name} ${picture}: line ${i + 1} drawn as\n  ${got[i]}\nrecorded as\n  ${want[i]}`);
  }
});

test('the fitted blend: sample values where half precision and the rounding point each decide the result', async () => {
  const { blend } = await import('../web/exact/raster.js');
  // [src, dst, coverage, out]: grey levels. The first three change if the
  // colour and alpha are not rounded to half precision, the last if the
  // framebuffer rounds at .5 exactly (ROUND_BIAS 0).
  for (const [src, dst, a, out] of [[0, 117, 243, 5], [0, 156, 210, 27], [0, 208, 144, 90], [21, 143, 210, 42]]) {
    const img = { w: 1, h: 1, data: new Uint8ClampedArray([dst, dst, dst, 255]) };
    blend(img, 0, 0, [src, src, src], a);
    assert.equal(img.data[0], out, `${src} over ${dst} at ${a}`);
  }
});

test('a glyph larger than the console glyph cache is not drawn (tiny_ttf refuses it), and costs nothing here', async () => {
  const { glyphCacheBytes } = await import('../web/exact/stbtt.js');
  assert.deepEqual([glyphCacheBytes(20), glyphCacheBytes(29), glyphCacheBytes(49)], [128 << 10, 256 << 10, 512 << 10]);
  const bytes = new Uint8Array(await readFile(join(root, 'web', 'fonts', 'atkinson', 'AtkinsonHyperlegible-Regular.ttf')));
  const big = tinyTtf(bytes, 1200);
  assert.equal(big.bitmap(0x57), null);
  assert.equal(big.skipped, true);
  const fine = tinyTtf(bytes, 300);
  assert.ok(fine.bitmap(0x57) instanceof Uint8Array);
  assert.equal(fine.skipped, false);
});

// A legal font whose letters are a 19,998-point zigzag spanning the em
// (tools/exact/zigzag-font.mjs): far too slow to draw, on the console and
// here. The font check refuses it from an estimate, quickly; if it got
// through, each letter stops at the rasteriser's work limit, and a redraw
// stops at its time whatever it is drawing.
test('a font too slow to draw is refused at load, and the rasteriser stops on work and on time', async () => {
  const { zigzagFont } = await import('../tools/exact/zigzag-font.mjs');
  const { fontInfo } = await import('../web/ttf.js');
  const S = await import('../web/exact/stbtt.js');
  const { redraw } = await import('../web/exact/deadline.js');
  const lato = new Uint8Array(await readFile(join(root, 'web', 'fonts', 'lato', 'Lato-Regular.ttf')));
  const slow = zigzagFont(lato);
  let t0 = performance.now();
  assert.throws(() => fontInfo(slow), /take far more work to draw/);
  assert.ok(performance.now() - t0 < 1000, 'the check is quick');
  for (const f of ['lato/Lato-Regular.ttf', 'crimson/CrimsonText-SemiBold.ttf', 'archivo-black/ArchivoBlack-Regular.ttf']) {
    const w = S.fontDrawWork(new Uint8Array(await readFile(join(root, 'web', 'fonts', f))));
    assert.ok(w.glyph * 20 < S.GLYPH_WORK && w.total * 3 < S.FONT_WORK, `${f}: far inside the limits`);
  }
  // Past the check: one letter stops at GLYPH_WORK and is left out.
  const font = S.tinyTtf(slow, 20);
  t0 = performance.now();
  assert.equal(font.bitmap(0x41), null);
  assert.equal(font.heavy, true);
  assert.ok(performance.now() - t0 < 500, 'one letter stops at its work limit');
  // Letters each under the work limit but slow: the redraw stops at its time.
  const lighter = S.tinyTtf(zigzagFont(lato, { points: 2000, width: 2000, height: 15000 }), 20);
  t0 = performance.now();
  let drawn = 0;
  redraw(() => {
    for (let cp = 0x41; cp < 0x41 + 60; cp++) if (lighter.bitmap(cp)) drawn++;
  }, 150);
  const took = performance.now() - t0;
  assert.equal(lighter.heavy, false);
  assert.equal(lighter.outOfTime, true);
  assert.ok(drawn > 0 && drawn < 60, `some letters drawn before the time ran out (${drawn})`);
  assert.ok(took < 400, `the redraw stopped at its time (${took.toFixed(0)} ms)`);
  // The letters left out were not kept as blank: the next redraw draws them.
  lighter.outOfTime = false;
  redraw(() => assert.ok(lighter.bitmap(0x41 + 59) instanceof Uint8Array), 5000);
});

test('icons: every built-in icon renders as plutosvg renders it, at every listed size', async () => {
  const vectors = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'exact-svg.json'), 'utf8'));
  assert.equal(vectors.sizes, SIZES.join(','));
  const set = iconSet();
  assert.equal(set.length, Object.keys(vectors.outputs).length);
  for (const { name, svg } of set) {
    const lines = SIZES.map((n) => {
      const r = renderSvg(svg, n, n);
      return r ? `svg ${n} ${n} ${Buffer.from(r.data).toString('hex')}` : `none ${n}`;
    });
    assert.equal(sha(lines.join('\n') + '\n'), vectors.outputs[name], name);
  }
});

test('icons: filled Bootstrap Icons (evenodd, arcs, several paths, circles, currentColor) render as plutosvg renders them', async () => {
  const { readList } = await import('../tools/exact/bootstrap-vectors.mjs');
  const vectors = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'exact-svg-bootstrap.json'), 'utf8'));
  const list = readList(await readFile(join(root, 'tools', 'exact', 'bootstrap-icons.txt'), 'utf8'));
  assert.ok(vectors.license.includes('MIT License') && vectors.source.includes(list.tag));
  assert.deepEqual(Object.keys(vectors.inputs), list.icons.map((i) => i.name));
  const sizes = vectors.sizes.split(',').map(Number);
  for (const { name, sha256 } of list.icons) {
    const svg = vectors.inputs[name];
    // The checked-in text is the official file the generator fetched.
    assert.equal(sha(svg), sha256, `${name} is the pinned file`);
    const lines = sizes.map((n) => {
      const r = renderSvg(svg, n, n);
      return r ? `svg ${n} ${n} ${Buffer.from(r.data).toString('hex')}` : `none ${n}`;
    });
    assert.ok(lines.every((l) => l.startsWith('svg')), `${name} is drawn the console's way`);
    assert.equal(sha(lines.join('\n') + '\n'), vectors.outputs[name], name);
  }
});

test('icons: the glyph size rule and what the port refuses', () => {
  assert.deepEqual(svgTargetSize(24, 24, 34), [34, 34]);
  assert.deepEqual(svgTargetSize(48, 24, 30), [30, 15]);
  assert.deepEqual(svgTargetSize(20, 30, 33), [22, 33]);
  // gradients, styles and images are not drawn: the caller falls back and says so
  assert.equal(renderSvg('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><defs><linearGradient id="g"/></defs><path d="M0 0h24v24z" fill="url(#g)"/></svg>', 24, 24), null);
  assert.equal(renderSvg('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path style="fill:red" d="M0 0h24v24z"/></svg>', 24, 24), null);
  // a plain filled square covers its pixels fully
  const sq = renderSvg('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><path d="M1 1h2v2h-2z" fill="#ffffff"/></svg>', 4, 4);
  assert.deepEqual([...sq.data.slice((1 * 4 + 1) * 4, (1 * 4 + 1) * 4 + 4)], [255, 255, 255, 255]);
  assert.equal(sq.data[3], 0);
  assert.ok(parsePath('M0 0 L 10 10 a 2 2 0 0 1 4 0 z'));
  assert.equal(parsePath('L0 0'), null);
});

test('a recoloured picture blends like text: its alpha in the given colour', () => {
  const p = new Painter(2, 1);
  p.clear('#000000');
  p.pixels({ w: 2, h: 1, data: new Uint8Array([10, 20, 30, 255, 10, 20, 30, 0]) }, 0, 0, '#ff8000');
  assert.deepEqual([...p.data.slice(0, 8)], [255, 128, 0, 255, 0, 0, 0, 255]);
});

test('SVG cases beyond the icons (joins, caps, miter limits, Q/T/S, opacity, units, viewBox offsets) render as plutosvg renders them', async () => {
  const { CASES, SIZES: CS } = await import('../tools/exact/svg-cases.mjs');
  const vectors = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'exact-svg-cases.json'), 'utf8'));
  assert.equal(vectors.sizes, CS.join(','));
  assert.deepEqual(CASES.map((c) => c.name).sort(), Object.keys(vectors.outputs).sort());
  for (const { name, svg } of CASES) {
    const lines = CS.map((n) => {
      const r = renderSvg(svg, n, n);
      return r ? `svg ${n} ${n} ${Buffer.from(r.data).toString('hex')}` : `none ${n}`;
    });
    assert.ok(lines.every((l) => l.startsWith('svg')), `${name} is drawn the console's way`);
    assert.equal(sha(lines.join('\n') + '\n'), vectors.outputs[name], name);
  }
});

test('an icon can never hold the page: hostile SVGs are refused, quickly', () => {
  const wrap = (body, attrs = 'width="24" height="24" viewBox="0 0 24 24"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
  const many = (n, f) => { let s = ''; for (let i = 0; s.length < n; i++) s += f(i); return s; };
  const cases = [
    wrap('<path d="M0 0 L0e99999 1e99999 L24 24 Z"/>'),
    wrap('<path d="L1e99999 0"/>'),
    wrap('<path d="M-1e30 -1e30 L1e30 -1e30 L1e30 1e30 Z"/>'),
    wrap('<path fill="none" stroke="#fff" stroke-width="1e9" d="M2 2 L22 2 L2 22"/>'),
    wrap(`<path fill="none" stroke="#fff" stroke-width="1e6" stroke-linejoin="round" d="M2 2${many(60000, (i) => (i % 2 ? ' L22 3' : ' L3 22'))}"/>`),
    wrap('<g>'.repeat(5000) + '<rect width="24" height="24"/>' + '</g>'.repeat(5000)),
    wrap('<rect width="24" height="24" opacity="NaN"/>'),
    wrap('<rect width="50%" height="24"/>'),
    wrap('<rect width="24" height="24"/>', 'width="24" height="24" viewBox="0 0 1e-30 1e-30"'),
    wrap('<path transform="scale(1e30)" d="M0 0 C1 0 1 1 0 1 Z"/>'),
  ];
  const t0 = performance.now();
  for (const c of cases) assert.equal(renderSvg(c, 34, 34), null);
  assert.ok(performance.now() - t0 < 5000, 'refused within the time limit');
});

// The load-time estimate is not below what the rasteriser counts: for every
// glyph of the bundled fonts and the test fonts at 20 and 120 px, drawing
// within the estimate (plus 5%) never runs out of work; and a glyph whose
// outline runs outside its declared box, which costs the box's width on
// every scanline, is estimated as such and refused.
test('fonts: the drawing-work estimate holds, outlines outside their box included', async () => {
  const S = await import('../web/exact/stbtt.js');
  const { zigzagFont } = await import('../tools/exact/zigzag-font.mjs');
  const { fontInfo } = await import('../web/ttf.js');
  const files = ['lato/Lato-Regular.ttf', 'space-mono/SpaceMono-Regular.ttf', 'archivo-black/ArchivoBlack-Regular.ttf'].map((f) => join(root, 'web', 'fonts', f));
  files.push(join(root, 'tests', 'fonts', 'arvo', 'Arvo-Regular.ttf'), join(root, 'tests', 'fonts', 'crimson-pro', 'CrimsonPro-Regular.otf'));
  for (const file of files) {
    const info = S.initFont(new Uint8Array(await readFile(file)));
    for (const px of [20, 120]) {
      const scale = S.scaleForMappingEmToPixels(info, px);
      for (let cp = 0x21; cp < 0x7f; cp++) {
        const g = S.findGlyphIndex(info, cp);
        const b = S.glyphBitmapBox(info, g, scale);
        S.makeGlyphBitmap(info, g, scale, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1, Math.ceil(S.glyphWork(info, g, scale) * 1.05) + 10);
      }
    }
  }
  const lato = new Uint8Array(await readFile(files[0]));
  const outside = zigzagFont(lato, { points: 2000, width: 2000, height: 2000, outside: true });
  assert.throws(() => fontInfo(outside), /take far more work to draw/);
  const info = S.initFont(outside);
  for (const px of [12, 20]) {
    const scale = S.scaleForMappingEmToPixels(info, px);
    const g = S.findGlyphIndex(info, 0x41);
    const b = S.glyphBitmapBox(info, g, scale);
    const est = S.glyphWork(info, g, scale);
    S.makeGlyphBitmap(info, g, scale, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1, Math.ceil(est * 1.05));
    assert.throws(() => S.makeGlyphBitmap(info, g, scale, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1, Math.floor(est / 2)), S.TooMuchWork, `${px} px: the full-width work is real`);
  }
});

// SVG icons of one's own are rebuilt before anything uses them:
// tests/svg-rebuild.test.mjs.

// Stroked curves cost the stroker and the rasteriser's curve splitting even
// off the canvas, where there are no cells to count: that work is counted
// too, so 13,000 looping cubics (an icon well under the 256 KB limit) stop
// at the work limit instead of taking half a second per size; and all the
// icons of one redraw together stop at its time (exact/deadline.js).
test('icons: curve work is counted, and a redraw stops at its time', async () => {
  const { redraw, OutOfTime } = await import('../web/exact/deadline.js');
  const loops = (n, at = 'M12 200', join = 'round') => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="${join}" stroke-linecap="round" d="${at}${'c18 -18 -18 -18 0 0'.repeat(n)}"/></svg>`;
  for (const at of ['M12 200', 'M12 12']) {
    for (const size of [24, 140]) {
      const t0 = performance.now();
      assert.equal(renderSvg(loops(13000, at), size, size), null);
      assert.ok(performance.now() - t0 < 400, `${at} at ${size} px stops at the work limit`);
    }
  }
  // Icons under the work limit, many of them: the redraw stops at its time
  // with OutOfTime (the page draws the rest another way for that frame).
  const t0 = performance.now();
  let drawn = 0;
  assert.throws(() => redraw(() => {
    for (let i = 0; i < 400; i++) if (renderSvg(loops(60 + (i % 40), 'M12 12', 'bevel'), 24 + (i % 7), 24)) drawn++;
  }, 150), OutOfTime);
  assert.ok(drawn > 0, 'icons were drawn until the time ran out');
  assert.ok(performance.now() - t0 < 600, 'the redraw stopped at its time');
});

test('lists: scroll position, hidden and peeking rows as the frontend sets them', async () => {
  const { listScroll, rowOpacity, styleOpaOf, PEEK_OPACITY } = await import('../web/render.js');
  // nav.c update_scroll_position: the focus kept in the middle in panel
  // pitches, half a pitch with an even row count, stopping at the last page.
  const L = { content: { count: 8, panel: 48 } };
  assert.deepEqual([0, 3, 4, 5, 13, 14, 17].map((f) => listScroll(L, 18, f)), [0, 0, 24, 72, 456, 480, 480]);
  assert.equal(listScroll(L, 8, 7), 0);
  const odd = { content: { count: 7, panel: 50 } };
  assert.deepEqual([3, 4, 10, 11].map((f) => listScroll(odd, 12, f)), [0, 50, 250, 250]);
  // nav.c blank_overflow_rows: a 2 px grace at each edge of the panel.
  assert.equal(rowOpacity(46, 46, 46, 384), 255);
  assert.equal(rowOpacity(3, 46, 46, 384), 0);
  assert.equal(rowOpacity(4, 46, 46, 384), PEEK_OPACITY);
  assert.equal(rowOpacity(43, 46, 46, 384), PEEK_OPACITY);
  assert.equal(rowOpacity(44, 46, 46, 384), 255);
  assert.equal(rowOpacity(43 + 384, 46, 46, 384), 0);
  assert.equal(rowOpacity(46 + 384 - 46 + 3, 46, 46, 384), PEEK_OPACITY);
  // LVGL 8.4 multiplies the style opacity into each part: (255 * 48) >> 8,
  // then (47 * part) >> 8 for a part drawn at full opacity.
  assert.equal(styleOpaOf(PEEK_OPACITY), 47);
  assert.equal(styleOpaOf(255), 255);
  const p = new Painter(1, 1);
  p.clear('#000000');
  p.opa = styleOpaOf(PEEK_OPACITY);
  p.rect(0, 0, 1, 1, 0, '#ffffff');
  const q = new Painter(1, 1);
  q.clear('#000000');
  q.rect(0, 0, 1, 1, 0, '#ffffff', (47 * 255) >> 8);
  assert.deepEqual([...p.data], [...q.data]);
});

test('the content counter reads its separator the way the console reads the theme', async () => {
  const { COUNTER_SEPARATOR, iniRead, schemeFiles, normalize } = await import('../web/scheme.js');
  // mini.c trims the key but keeps everything after "=", so the written
  // "COUNTER_TEXT_SEPARATOR = value" reads back with one more leading space.
  const files = schemeFiles(normalize({}));
  const text = Object.entries(files).find(([k]) => /default\.ini$/.test(k))?.[1];
  assert.ok(text, 'the default scheme is written');
  const line = String(text).split('\n').find((l) => l.startsWith('COUNTER_TEXT_SEPARATOR'));
  assert.equal(line.slice(line.indexOf('=') + 1), iniRead(COUNTER_SEPARATOR));
  // What musth writes is read back as ' / ', the stock theme's separator.
  assert.equal(iniRead(COUNTER_SEPARATOR), ' / ');
});

test('gradient backgrounds: drawn opaque, and rounded ones in the SDL backend’s parts', async () => {
  const { gradientStrip } = await import('../web/exact/raster.js');
  const black = '#000000', white = '#ffffff';
  const strip = gradientStrip([0, 0, 0], [255, 255, 255]);
  // No alpha modulation for gradients: the background opacity does not apply.
  const a = new Painter(8, 8), b = new Painter(8, 8);
  a.clear('#ff0000'); b.clear('#ff0000');
  a.rect(0, 0, 8, 8, 0, black, 128, white);
  b.rect(0, 0, 8, 8, 0, black, 255, white);
  assert.deepEqual([...a.data], [...b.data]);
  // ... unless it is at most LV_OPA_MIN, where LVGL drops the gradient.
  const c = new Painter(8, 8);
  c.clear('#ff0000');
  c.rect(0, 0, 8, 8, 0, black, 2, white);
  assert.notDeepEqual([...c.data], [...b.data]);
  // Rounded: the middle column band and the side bands are separate copies of
  // the strip, each with its own source rows (draw_bg_grad_radius).
  const W = 40, H = 20, R = 6;
  const p = new Painter(W, H);
  p.clear('#ff0000');
  p.rect(0, 0, W, H, R, black, 255, white);
  const px = (x, y) => [...p.data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
  const sample = (s0, sn, dn, j) => strip[Math.min(255, Math.floor(s0 + ((j + 0.5) * sn) / dn))];
  for (let y = 0; y < H; y++) assert.deepEqual(px(W >> 1, y), sample(0, 256, H, y), `middle row ${y}`);
  const s0 = Math.trunc((R * 255) / H), sn = Math.trunc(((H - 2 * R) * 256) / H);
  for (let y = R; y < H - R; y++) assert.deepEqual(px(0, y), sample(s0, sn, H - 2 * R, y - R), `side row ${y}`);
  // The corner keeps its mask: its outermost pixel stays the background.
  assert.deepEqual(px(0, 0), [255, 0, 0]);
  // A radius past half the box only draws its corners, sized by the clamped
  // radius, from a fragment built with the radius as given.
  const q = new Painter(20, 20);
  q.clear('#ff0000');
  q.rect(0, 0, 20, 20, 15, black, 255, white);
  assert.equal(q.data[(10 * 20 + 10) * 4 + 3], 255);
});

test('the help window: borders counted on both sides, the hint bar and its Scroll hint', async () => {
  const { drawScreen, fontMetrics } = await import('../web/render.js');
  const { normalize, layout, col } = await import('../web/scheme.js');
  const { fontById } = await import('../web/fonts.js');
  const render = async (variant) => {
    const t = normalize(JSON.parse(await readFile(join(root, 'web', 'variants', `${variant}.json`), 'utf8')));
    // The rules are drawn whatever the variant's own border opacity.
    t.overrides = { ...t.overrides, 'help.borderAlpha': 255 };
    const f = fontById(t.font.id);
    const bytes = new Uint8Array(await readFile(join(root, 'web', 'fonts', f.id, f.file)));
    const p = new Painter(640, 480);
    drawScreen(p, t, 'main', { fontBytes: bytes, family: f.name, metrics: fontMetrics(bytes), customIcons: new Map(), overlay: 'help', focus: 0 });
    return { t, p, lh: tinyTtf(bytes, t.font.list).lineHeight };
  };
  // The window is 576 x 432 at (32, 24); its rules run from x = 50.
  const lineRows = ({ t, p }) => {
    const want = [...rgbOf(col(t, 'help.border'))];
    const rows = [];
    for (let y = 26; y < 454; y++) {
      const o = (y * 640 + 300) * 4;
      if ([...p.data.slice(o, o + 3)].every((v, k) => Math.abs(v - want[k]) <= 1) && (p.data[(y * 640 + 50) * 4] === p.data[o])) rows.push(y);
    }
    return rows;
  };
  const { rgbOf } = await import('../web/exact/painter.js');
  // Title: 8 px padding each side and a 1 px bottom border counted twice.
  // Hint bar: the same, around the tallest hint.
  const paper = await render('1-paper');
  // A hint label has twice the footer text paddings above and below.
  const pads = 2 * (paper.t.geo.footerTextPadTop + paper.t.geo.footerTextPadBottom);
  const hint = Math.max(layout(paper.t).hint.iconPx, paper.lh + pads);
  assert.deepEqual(lineRows(paper), [24 + 2 + paper.lh + 18 - 1, 24 + 432 - 2 - (hint + 18)]);
  // Hidden hints are 0 px wide labels that wrap a letter to a line; the text
  // runs past its panel, so "Scroll" (six letters) is kept and sets the height.
  const noir = await render('3-noir');
  assert.equal(noir.t.footer.hints, 'hidden');
  const noirPads = 2 * (noir.t.geo.footerTextPadTop + noir.t.geo.footerTextPadBottom);
  assert.deepEqual(lineRows(noir), [24 + 2 + noir.lh + 18 - 1, 24 + 432 - 2 - (6 * noir.lh + noirPads + 18)]);
});

test('CFF: every operator stb reads, and a font whose subroutines fan out is refused before it is drawn', async () => {
  const vectors = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'exact-stbtt.json'), 'utf8'));
  // tools/exact/cff-test-font.py: stems, hint and counter masks, the four
  // flex operators, every shorthand, both subroutine kinds, both number forms.
  assert.ok(Object.keys(vectors.outputs).some((k) => k.startsWith('tests/fonts/musth-cff/MusthCFFTest.otf@')));
  const { cffWithinBudget } = await import('../web/exact/stbtt.js');
  const { fontInfo } = await import('../web/ttf.js');
  const ok = new Uint8Array(await readFile(join(root, 'tests', 'fonts', 'crimson-pro', 'CrimsonPro-Regular.otf')));
  assert.equal(cffWithinBudget(ok), true);
  const fan = new Uint8Array(await readFile(join(root, 'tests', 'fonts', 'musth-cff', 'fanout.cff.bin')));
  const t0 = performance.now();
  assert.equal(cffWithinBudget(fan), false);
  assert.throws(() => fontInfo(fan), /far more work/);
  assert.equal(tinyTtf(fan, 20).glyph(0x41).w, 1, 'drawn empty, at once');
  assert.ok(performance.now() - t0 < 2000);
});

test('a connected console: its settings and own files change the frame only, never the theme', async () => {
  const { drawScreen, fontMetrics, applyConsole, statusPositions } = await import('../web/render.js');
  const { normalize, layout } = await import('../web/scheme.js');
  const { fontById } = await import('../web/fonts.js');
  const t = normalize(JSON.parse(await readFile(join(root, 'web', 'variants', '1-paper.json'), 'utf8')));
  const before = JSON.stringify(t);
  const f = fontById(t.font.id);
  const bytes = new Uint8Array(await readFile(join(root, 'web', 'fonts', f.id, f.file)));
  const sys = new Uint8Array(await readFile(join(root, 'web', 'fonts', 'atkinson', 'AtkinsonHyperlegible-Regular.ttf')));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path d="M0 0h16v16H0z"/></svg>';
  const render = (con, screen = 'settings', overlay = 'none') => {
    const env = { fontBytes: bytes, family: f.name, metrics: fontMetrics(bytes), customIcons: new Map(), overlay, focus: 0, showTitle: true, status: {} };
    const shown = applyConsole(t, env, con);
    const p = new Painter(640, 480);
    drawScreen(p, shown, screen, env);
    return { p, shown, env, notes: [...p.notes] };
  };
  const con = (settings = {}, font = '1', fonts = {}, icons = {}) => ({ settings, font, fonts, icons, read: [], refused: [] });
  const base = render(null);
  const row = (p, y0, y1, x0 = 0, x1 = 640) => {
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) n += p.data[(y * 640 + x) * 4] !== base.p.data[(y * 640 + x) * 4] ? 1 : 0;
    return n;
  };
  assert.equal(base.env.console, null);
  // Clock off and title off: the header loses them; nothing else moves.
  const L = layout(t);
  const quiet = render(con({ clock: 0, headerTitle: 0, battery: 2 }));
  assert.ok(row(quiet.p, 0, L.header.h, 0, 320) > 0);
  assert.equal(row(quiet.p, L.header.h, 480), 0);
  assert.match(quiet.notes[0], /Read from the console for this preview, kept in memory only: its settings \(clock off, screen title off, battery as text and an icon\)\./);
  // Battery as text only: the percentage ends where the icon ended.
  const p2 = statusPositions(t, L, 40, {}, { icon: false, text: true });
  const p0 = statusPositions(t, L, 40, {}, { icon: true, text: true });
  assert.equal(p2.textX + 40 + 2, p0.iconX + L.header.glyph);
  assert.deepEqual(statusPositions(t, L, 40, { bluetooth: true }, { icon: false, text: false }).icons.map((i) => i.x + p0.size), [640 - L.headerText.statusRight]);
  // List icons off: the theme's own switch, in a copy.
  const flat = render(con({ listGlyph: 0 }));
  assert.equal(flat.shown.list.glyphs, false);
  assert.equal(t.list.glyphs, true);
  // System font mode: the console's font at its sizes, its scale applied.
  const system = render(con({ fontScale: 150, fontHeader: 18 }, '2', { 'font-system': { kind: 'ttf', bytes: sys } }));
  assert.deepEqual([system.shown.font.header, system.shown.font.list], [27, Math.trunc((t.font.list * 150) / 100)]);
  assert.equal(system.env.fontBytes, sys);
  assert.ok(row(system.p, 0, 480) > 0);
  assert.match(system.notes[0], /its system font/);
  const missing = render(con({}, '2'));
  assert.ok(missing.notes.some((n) => /system font, which could not be read/.test(n)));
  // The bar icon from the console replaces the stand-in, and says so.
  const bar = render(con({}, '1', {}, { 'bar-volume-2': { kind: 'svg', svg } }), 'main', 'volume');
  assert.ok(!bar.notes.some((n) => /a stand-in is shown/.test(n)));
  // ...and is drawn: against an icon that draws nothing, the square shows.
  assert.ok(!bar.notes.some((n) => /features the preview does not draw/.test(n)), bar.notes.join(' | '));
  const blank = render(con({}, '1', {}, { 'bar-volume-2': { kind: 'svg', svg: svg.replace(/<path[^>]*\/>/, '') } }), 'main', 'volume');
  let drawn = 0;
  for (let i = 0; i < bar.p.data.length; i += 4) if (bar.p.data[i] !== blank.p.data[i] || bar.p.data[i + 1] !== blank.p.data[i + 1] || bar.p.data[i + 2] !== blank.p.data[i + 2]) drawn++;
  assert.ok(drawn >= 16 * 16, `the console's icon is drawn (${drawn} pixels)`);
  // Passcode digits in the console's font.
  const pass = render(con({}, '1', { 'font-default': { kind: 'ttf', bytes: sys } }), 'passcode');
  assert.ok(pass.notes.some((n) => /where the rollers put them/.test(n)));
  // The theme is untouched and holds no bytes from the console.
  assert.equal(JSON.stringify(t), before);
  for (const r of [quiet, flat, system, bar, pass]) assert.ok(!JSON.stringify(r.shown).includes('"0":'), 'no byte arrays in the theme drawn');
});

test('labels: the frontend measures the first line it draws without its ending spaces, the others with them', async () => {
  const font = tinyTtf(new Uint8Array(await readFile(join(root, 'web', 'fonts', 'crimson', 'CrimsonText-SemiBold.ttf'))), 20);
  const text = 'Nintendo Super Entertainment System';
  const W = 120;
  const up = layoutLabel(font, text, 0, 0, W, { align: 'center', muos: false });
  const mu = layoutLabel(font, text, 0, 0, W, { align: 'center' });
  assert.ok(up.length >= 3 && up[0].text.endsWith(' ') && up[1].text.endsWith(' '));
  const space = widthOf(font, cps(' '));
  // Upstream LVGL 8.4 centres every line on its width with the ending space.
  up.forEach((l) => assert.equal(l.x, Math.trunc((W - widthOf(font, cps(l.text))) / 2)));
  // The frontend's first line is centred without it, half a space to the right; the next lines as upstream.
  assert.equal(mu[0].x, Math.trunc((W - widthOf(font, cps(up[0].text.trimEnd()))) / 2));
  assert.ok(mu[0].x - up[0].x >= Math.floor(space / 2));
  assert.deepEqual(mu.slice(1).map((l) => l.x), up.slice(1).map((l) => l.x));
  // The first line drawn is the first that reaches into the clip: with the
  // top line cut off, the second is measured without its space instead.
  const cut = layoutLabel(font, text, 0, 0, W, { align: 'center', clipTop: font.lineHeight + 1 });
  assert.equal(cut[0].x, up[0].x);
  assert.equal(cut[1].x, Math.trunc((W - widthOf(font, cps(up[1].text.trimEnd()))) / 2));
  assert.deepEqual(cut.slice(2).map((l) => l.x), up.slice(2).map((l) => l.x));
  // A line whose bottom just touches the clip's top still counts as drawn.
  assert.equal(layoutLabel(font, text, 0, 0, W, { align: 'center', clipTop: font.lineHeight })[0].x, mu[0].x);
  // A line ended by a line break keeps its spaces.
  const nl = layoutLabel(font, 'Game Boy \nAdvance', 0, 0, 200, { align: 'center' });
  assert.equal(nl[0].x, Math.trunc((200 - widthOf(font, cps('Game Boy '))) / 2));
});
