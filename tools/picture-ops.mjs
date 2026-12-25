// The drawing operations of every picture musth exports, recorded in Node
// with a canvas that draws nothing and writes down each call and each
// setting (web/pictures.js through web/compose.js), for the themes of
// tools/picture-exports.mjs pictureThemes(). No browser is involved, so the
// log is the same everywhere; tests/exact.test.mjs compares it with
// tests/vectors/picture-ops/ (a text file per theme), and a change that moves anything in an
// exported picture has to bring that file along, regenerated:
//
//   node tools/picture-ops.mjs WEB_DIR tests/vectors/picture-ops
//
// What the log does not see is what the browser does with the operations
// (anti-aliasing, text shaping, PNG encoding): tools/picture-exports.mjs
// compares the PNG bytes themselves in a browser.
//
// Text widths come from the font's own advance widths and kern pairs
// (web/exact/stbtt.js), not from a browser. Pictures in a theme are stood
// in for by their size and a hash of their data URL.

import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const sha = (s) => createHash('sha256').update(s).digest('hex');

function num(v) {
  if (!Number.isFinite(v)) return String(v);
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? 0 : r;
}

// A stand-in for a decoded picture: its size (from a PNG's header) and a
// hash of its data URL.
export function stubImage(url) {
  let width = 640;
  let height = 480;
  const m = /^data:image\/png;base64,(.*)$/.exec(url);
  if (m) {
    const b = Buffer.from(m[1].slice(0, 64), 'base64');
    if (b.length >= 24) {
      width = b.readUInt32BE(16);
      height = b.readUInt32BE(20);
    }
  }
  return { stub: 'image', id: sha(url).slice(0, 16), width, height, naturalWidth: width, naturalHeight: height };
}

const STATE = {
  globalAlpha: 1,
  globalCompositeOperation: 'source-over',
  fillStyle: '#000000',
  strokeStyle: '#000000',
  lineWidth: 1,
  lineCap: 'butt',
  lineJoin: 'miter',
  miterLimit: 10,
  lineDashOffset: 0,
  font: '10px sans-serif',
  textAlign: 'start',
  textBaseline: 'alphabetic',
  direction: 'inherit',
  imageSmoothingEnabled: true,
  imageSmoothingQuality: 'low',
  filter: 'none',
  shadowBlur: 0,
  shadowColor: 'rgba(0, 0, 0, 0)',
  shadowOffsetX: 0,
  shadowOffsetY: 0,
};

// A recording world: canvases, Path2D and fonts by family.
export function recorder() {
  const fonts = new Map();
  let stbtt = null;

  // An argument or a setting as text: numbers rounded to 1e-4, strings
  // quoted, pictures, canvases, paths and gradients described.
  function value(v) {
    if (typeof v === 'number') return String(num(v));
    if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'undefined';
    if (v.stub === 'image') return `image:${v.id}:${v.width}x${v.height}`;
    // A small canvas (a line of text, a tinted icon) is written out whole,
    // so the log shows the text; a larger one by a hash of its log.
    if (v instanceof RecCanvas) return `canvas:${v.width}x${v.height}:` + (v.ops.length <= 16 ? `[${v.ops.join('; ')}]` : sha(v.ops.join('\n')).slice(0, 16));
    if (v instanceof RecPath) return `path:${v.ops.join(' ')}`;
    if (v instanceof RecGradient) return `gradient:${v.kind}(${v.args.map(num).join(',')})[${v.stops.map(([o, c]) => `${num(o)} ${c}`).join(';')}]`;
    if (Array.isArray(v)) return `[${v.map(value).join(',')}]`;
    return JSON.stringify(v);
  }

  class RecGradient {
    constructor(kind, args) {
      this.kind = kind;
      this.args = args;
      this.stops = [];
    }
    addColorStop(o, c) {
      this.stops.push([o, c]);
    }
  }

  class RecPath {
    constructor(d) {
      this.ops = [];
      // Long path data (an icon's outline) by a hash.
      if (typeof d === 'string') this.ops.push(d.length <= 64 ? `d(${d})` : `d#${sha(d).slice(0, 16)}`);
      else if (d instanceof RecPath) this.ops.push(...d.ops);
      return new Proxy(this, {
        get(p, name) {
          if (name in p) return p[name];
          return (...args) => p.ops.push(`${String(name)}(${args.map(value).join(',')})`);
        },
      });
    }
  }

  function measure(font, text) {
    const m = /(\d+(?:\.\d+)?)px\s+"?([^",]+)"?/.exec(font);
    const f = m && fonts.get(m[2]);
    if (!f) throw new Error(`picture-ops: no font for ${font}`);
    const size = +m[1];
    const scale = stbtt.scaleForMappingEmToPixels(f, size);
    let w = 0;
    let prev = 0;
    for (const ch of text) {
      const g = stbtt.findGlyphIndex(f, ch.codePointAt(0));
      if (prev) w += stbtt.glyphKernAdvance(f, prev, g) * scale;
      w += stbtt.hMetrics(f, g).advance * scale;
      prev = g;
    }
    return { width: w, actualBoundingBoxLeft: 0, actualBoundingBoxRight: w, actualBoundingBoxAscent: size * 0.8, actualBoundingBoxDescent: size * 0.2 };
  }

  class RecCanvas {
    constructor() {
      this.ops = [];
      this._w = 300;
      this._h = 150;
      this.ctx = null;
    }
    get width() {
      return this._w;
    }
    set width(v) {
      this._w = v;
      this.reset();
    }
    get height() {
      return this._h;
    }
    set height(v) {
      this._h = v;
      this.reset();
    }
    reset() {
      this.ops = [];
      if (this.ctx) this.ctx.__reset();
    }
    getContext() {
      if (!this.ctx) this.ctx = context(this);
      return this.ctx;
    }
  }

  function context(canvas) {
    let state = { ...STATE };
    let stack = [];
    const log = (s) => canvas.ops.push(s);
    const methods = {
      __reset() {
        state = { ...STATE };
        stack = [];
      },
      save() {
        stack.push({ ...state });
        log('save()');
      },
      restore() {
        if (stack.length) state = stack.pop();
        log('restore()');
      },
      measureText(text) {
        return measure(state.font, String(text));
      },
      createLinearGradient: (...a) => new RecGradient('linear', a),
      createRadialGradient: (...a) => new RecGradient('radial', a),
      createConicGradient: (...a) => new RecGradient('conic', a),
      getLineDash: () => state.lineDash || [],
      setLineDash(a) {
        state.lineDash = [...a];
        log(`setLineDash(${value(a)})`);
      },
      getImageData() {
        throw new Error('picture-ops: getImageData is not recorded');
      },
    };
    return new Proxy(
      {},
      {
        get(_, name) {
          if (name === 'canvas') return canvas;
          if (name in methods) return methods[name];
          if (name in STATE || name in state) return state[name];
          if (typeof name !== 'string') return undefined;
          return (...args) => log(`${name}(${args.map(value).join(',')})`);
        },
        set(_, name, v) {
          state[name] = v;
          log(`${String(name)}=${value(v)}`);
          return true;
        },
      },
    );
  }

  return {
    RecCanvas,
    RecPath,
    async addFont(family, bytes) {
      stbtt = stbtt || (await import('../web/exact/stbtt.js'));
      fonts.set(family, stbtt.initFont(bytes));
    },
  };
}

// Recorded operations of every exported picture of each theme:
// { theme: { picture: [op, ...] } }.
export async function pictureOps(web) {
  web = resolve(web);
  const rec = recorder();
  const prev = { document: globalThis.document, Path2D: globalThis.Path2D };
  globalThis.document = { createElement: (tag) => (tag === 'canvas' ? new rec.RecCanvas() : { tag }) };
  globalThis.Path2D = rec.RecPath;
  try {
    const mod = (p) => import(pathToFileURL(join(web, p)).href);
    const { pictureThemes } = await import('./picture-exports.mjs');
    const { normalize, iconKind } = await mod('scheme.js');
    const { fontById } = await mod('fonts.js');
    const { fontMetrics } = await mod('render.js');
    const P = await mod('pictures.js');
    const fontCache = new Map();
    const loadFont = async (id) => {
      const f = fontById(id);
      if (!fontCache.has(f.id)) {
        const bytes = new Uint8Array(await readFile(join(web, 'fonts', f.id, f.file)));
        const family = 'musth-' + f.id;
        await rec.addFont(family, bytes);
        fontCache.set(f.id, { family, bytes, metrics: fontMetrics(bytes) });
      }
      return fontCache.get(f.id);
    };
    const preview = { showTitle: true, bluetooth: false, network: false };
    const out = {};
    for (const [name, raw] of await pictureThemes(web)) {
      const t = normalize(raw);
      if (t.font.id === 'own' || (t.font.charge && t.font.charge === 'own')) throw new Error(`picture-ops: ${name} uses a font of its own`);
      const font = await loadFont(t.font.id);
      const chargeFont = t.font.charge ? await loadFont(t.font.charge) : null;
      const customIcons = new Map(Object.entries(t.icons.custom).map(([k, url]) => [k, { img: stubImage(url), kind: iconKind(url) }]));
      const menuImages = t.launcher.layout === 'pictures' ? { own: Object.fromEntries(Object.entries(t.menu.own).map(([k, url]) => [k, stubImage(url)])), backdrop: t.menu.backdrop ? stubImage(t.menu.backdrop) : null } : null;
      const wallImages = Object.fromEntries(Object.entries(t.wallpaper.screens).filter(([, s]) => s.kind === 'image' && s.image).map(([k, s]) => [k, stubImage(s.image)]));
      const bootImages = Object.fromEntries(Object.entries(t.boot).filter(([, b]) => b.kind === 'image' && b.image).map(([k, b]) => [k, stubImage(b.image)]));
      const pics = {};
      let wp = null;
      if (t.wallpaper.mode === 'image' && t.wallpaper.image) {
        wp = new rec.RecCanvas();
        P.composeWallpaper(wp, t, stubImage(t.wallpaper.image));
        pics.wallpaper = [...wp.ops];
      }
      if (t.wallpaper.motion.kind === 'video') throw new Error(`picture-ops: ${name} has a video, whose first frame is not recorded`);
      const media = { font, chargeFont, customIcons, menuImages, wp, wallImages, bootImages, poster: null };
      for (const p of P.exportPictures(t, media, preview)) {
        const c = new rec.RecCanvas();
        p.draw(c);
        pics[p.key] = [`size ${c.width}x${c.height}`, ...c.ops];
      }
      out[name] = pics;
    }
    return out;
  } finally {
    globalThis.document = prev.document;
    globalThis.Path2D = prev.Path2D;
  }
}

// The recorded logs: one text per theme, each picture under a `## key`
// line and one operation per line, so a diff shows what moved.
export function opsText(pics) {
  const out = [];
  for (const [key, list] of Object.entries(pics)) out.push(`## ${key}`, ...list);
  return out.join('\n') + '\n';
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [web, outDir] = process.argv.slice(2);
  if (!web || !outDir) {
    console.error('usage: node tools/picture-ops.mjs WEB_DIR OUT_DIR');
    process.exit(2);
  }
  const { writeFile, mkdir, readdir, unlink } = await import('node:fs/promises');
  const ops = await pictureOps(web);
  await mkdir(outDir, { recursive: true });
  for (const f of await readdir(outDir)) if (f.endsWith('.txt')) await unlink(join(outDir, f));
  for (const [name, pics] of Object.entries(ops)) await writeFile(join(outDir, `${name}.txt`), opsText(pics));
}
