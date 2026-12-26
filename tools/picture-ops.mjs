// The drawing operations of every picture musth exports, and the archive
// assembled from them (which file holds which picture, and the rest of its
// files by size and hash), recorded in Node with a canvas that draws nothing
// and writes down each call and each setting (web/pictures.js through
// web/compose.js), for the themes of tools/picture-exports.mjs
// pictureThemes(). No browser is involved, so the log is the same
// everywhere; tests/exact.test.mjs compares it with
// tests/vectors/picture-ops/ (a text file per theme), and a change that
// moves anything in an exported picture or in the archive has to bring
// those files along, regenerated:
//
//   node tools/picture-ops.mjs WEB_DIR tests/vectors/picture-ops
//
// What the log does not see is what the browser does with the operations
// (anti-aliasing, text shaping, the PNG bytes): tools/picture-exports.mjs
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

// A stand-in for a decoded picture: its size (a PNG's header, an SVG's own
// size) and a hash of its data URL.
export function stubImage(url) {
  let width = 640;
  let height = 480;
  const svg = /^data:image\/svg\+xml;base64,(.*)$/.exec(url);
  if (svg) {
    // An SVG's own size: its width and height, else its viewBox.
    const head = /<svg\b[^>]*>/.exec(Buffer.from(svg[1], 'base64').toString('utf8'));
    const attr = (n) => head && new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`).exec(head[0]);
    const w = attr('width'), h = attr('height'), vb = attr('viewBox');
    const box = vb ? vb[1].trim().split(/[\s,]+/).map(Number) : null;
    width = w ? parseFloat(w[1]) : box ? box[2] : 300;
    height = h ? parseFloat(h[1]) : box ? box[3] : 150;
  }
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
    // The "encoded" picture: the type asked for and a hash of the log.
    toBlob(done, type) {
      done(new Blob([`${type} ${sha(this.ops.join('\n')).slice(0, 16)}`]));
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

// Themes with the content grid's pictures (web/tiles.js), recorded here
// only (tools/picture-exports.mjs compares main's pictures, which had no
// grid): tiles without the built-in set, so the log stays short, with the
// drawn default tile and a picture of one's own replacing a system's; the
// built-in set is checked by tests/grid.test.mjs.
export async function gridThemes(web) {
  const { rampPng } = await import('./picture-exports.mjs');
  const variant = async (f) => JSON.parse(await readFile(join(web, 'variants', f), 'utf8'));
  const paper = await variant('1-paper.json');
  paper.contentGrid = { layout: 'tiles', builtin: false, own: { 'Nintendo Game Boy': rampPng(64, 48) } };
  const noir = await variant('3-noir.json');
  noir.contentGrid = { layout: 'tiles', cols: 4, rows: 2, labels: 'none', builtin: false, own: { default: rampPng(40, 40) } };
  return [['paper-grid-own', paper], ['noir-grid-plain', noir]];
}

// Recorded operations of every exported picture of each theme, and the
// archive the export assembles from them: { theme: { picture: [op, ...],
// archive: [line, ...] } }. The media are gathered and the archive built by
// web/pictures.js exportMedia and exportEntries, as the page does; each
// picture is "encoded" as the type asked for and a hash of its log, so the
// archive lines say which picture went into which file, and how.
// `mapTheme`: a change made to every theme before it is exported (the
// no-grid record exports the variants as lists). Built-in system tiles
// (web/tiles.js, a few hundred pictures drawn by one function) are written
// as their size and a hash of their operations; the default tiles and one's
// own pictures in full.
export async function pictureOps(web, { mapTheme = (t) => t } = {}) {
  web = resolve(web);
  const rec = recorder();
  const prev = { document: globalThis.document, Path2D: globalThis.Path2D };
  globalThis.document = { createElement: (tag) => (tag === 'canvas' ? new rec.RecCanvas() : { tag }) };
  globalThis.Path2D = rec.RecPath;
  try {
    const mod = (p) => import(pathToFileURL(join(web, p)).href);
    const { pictureThemes } = await import('./picture-exports.mjs');
    const { normalize, iconKind, motionOn } = await mod('scheme.js');
    const { fontById } = await mod('fonts.js');
    const { fontMetrics } = await mod('render.js');
    // A web folder from before the content grid has no tiles.js.
    const tiles = await mod('tiles.js').catch(() => null);
    const P = await mod('pictures.js');
    const fontCache = new Map();
    const loadFont = async (id) => {
      const f = fontById(id);
      if (!fontCache.has(f.id)) {
        const bytes = new Uint8Array(await readFile(join(web, 'fonts', f.id, f.file)));
        const license = await readFile(join(web, 'fonts', f.id, 'OFL.txt'), 'utf8');
        const family = 'musth-' + f.id;
        await rec.addFont(family, bytes);
        fontCache.set(f.id, { family, bytes, license, metrics: fontMetrics(bytes) });
      }
      return fontCache.get(f.id);
    };
    // The page's loaders (ui.js), with pictures stood in for.
    const load = {
      font: (t, which) => {
        if ((which === 'charge' ? t.font.charge : t.font.id) === 'own' || t.font.id === 'own') throw new Error('picture-ops: a font of the theme\'s own is not recorded');
        return loadFont(which === 'charge' ? t.font.charge || t.font.id : t.font.id);
      },
      wallpaper: (t) => {
        if (t.wallpaper.mode !== 'image' || !t.wallpaper.image) return null;
        const c = new rec.RecCanvas();
        P.composeWallpaper(c, t, stubImage(t.wallpaper.image));
        return c;
      },
      motion: (t) => {
        if (motionOn(t)) throw new Error('picture-ops: a moving background is not recorded');
        return {};
      },
      customIcons: (t) => new Map(Object.entries(t.icons.custom).map(([k, url]) => [k, { img: stubImage(url), kind: iconKind(url) }])),
      menuImages: (t) => (t.launcher.layout === 'pictures' ? { own: Object.fromEntries(Object.entries(t.menu.own).map(([k, url]) => [k, stubImage(url)])), backdrop: t.menu.backdrop ? stubImage(t.menu.backdrop) : null } : null),
      wallImages: (t) => Object.fromEntries(Object.entries(t.wallpaper.screens).filter(([, s]) => s.kind === 'image' && s.image).map(([k, s]) => [k, stubImage(s.image)])),
      bootImages: (t) => Object.fromEntries(Object.entries(t.boot).filter(([, b]) => b.kind === 'image' && b.image).map(([k, b]) => [k, stubImage(b.image)])),
      tileImages: (t) => Object.fromEntries(Object.entries(t.contentGrid.own).map(([k, url]) => [k, stubImage(url)])),
      poster: () => {
        throw new Error('picture-ops: a video poster is not recorded');
      },
    };
    const preview = { showTitle: true, bluetooth: false, network: false };
    const out = {};
    for (const [name, raw] of [...(await pictureThemes(web)), ...(await gridThemes(web))]) {
      const t = normalize(mapTheme(raw));
      const ownTiles = new Set(tiles ? tiles.tileFiles(t).filter((f) => f.own).map((f) => `tile/${f.file}`) : []);
      const gathered = await P.exportMedia(t, load);
      const { media } = gathered;
      const pics = {};
      const byHash = new Map();
      const keep = (key, ops) => {
        const h = sha(ops.join('\n')).slice(0, 16);
        byHash.set(h, byHash.has(h) ? `${byHash.get(h)}|${key}` : key);
      };
      if (media.wp) {
        pics.wallpaper = [...media.wp.ops];
        keep('wallpaper', media.wp.ops);
      }
      for (const p of P.exportPictures(t, media, preview)) {
        const c = new rec.RecCanvas();
        p.draw(c);
        const system = p.key.startsWith('tile/') && !ownTiles.has(p.key) && !/\/default(_focused)?\.png$/.test(p.key);
        pics[p.key] = system ? [`size ${c.width}x${c.height}`, `ops ${sha(c.ops.join('\n')).slice(0, 16)}`] : [`size ${c.width}x${c.height}`, ...c.ops];
        keep(p.key, c.ops);
      }
      const entries = await P.exportEntries(t, gathered, preview, () => new rec.RecCanvas());
      const text = new TextDecoder();
      pics.archive = entries.map(({ path, data }) => {
        const m = /^(image\/\S+) ([0-9a-f]{16})$/.exec(data.length < 64 ? text.decode(data) : '');
        if (m) return `${path} = ${m[1]} ${byHash.get(m[2]) || `unknown ${m[2]}`}`;
        return `${path} ${data.length} ${createHash('sha256').update(data).digest('hex').slice(0, 16)}`;
      });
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
