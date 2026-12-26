// The content grid: the games list shown as a grid of cells instead of a
// list, either as tiles with a picture per system folder ("tiles") or as a
// centred list of labels ("labels"). This module holds what the scheme, the
// export, the preview, the page and the tests share, with no imports but the
// icon paths: the frontend's rules for finding a cell's picture, the built-in
// tiles, the names a picture of one's own may have, how a picture is drawn,
// and how the focus moves and the cells scroll.
//
// What the 2606.0 frontend does (tag 2606.0_Andromeda; read to learn the
// rules, no code taken):
//
// - When a screen is a grid. A theme turns grids on for a module by giving
//   it a column and a row count both above 0 (common/display/theme.c
//   load_theme: grid.enabled). The scheme of a module is default.ini and
//   then <module>.ini over it, so [grid] in muxplore.ini is a grid for
//   Explore alone. Explore (module/muxplore.c create_content_items) shows a
//   level as a grid when the theme's grid is on, the folder has no
//   `.nogrid` file in it (common/ui/grid.c disable_grid_file_exists), and
//   either the level holds folders and no files, or it holds files and the
//   console's Content Grid Mode (Interface Options, config visual/
//   gridmodecontent, off by default) is on. Collections (muxcollect.c) take
//   the same rule. History (muxhistory.c) is a grid only with that setting
//   on, since it holds only games. Applications (muxapp.c) are a grid
//   whenever the theme's grid is on. A level that is a grid has no list
//   under it: rows, row fills and list icons are not drawn at all.
// - Which picture a cell shows (common/ui/grid.c update_grid_image_paths,
//   common/content/catalogue.c load_image_catalogue). On Explore a folder is
//   looked up in the catalogue "Folder", on Collections in "Collection",
//   under the image type "grid", by two names: the folder's own name with
//   everything from its last dot cut off (strip_ext, so "Dr. Who" is looked
//   up as "Dr"), and, on Explore only, the catalogue name of the system the
//   folder is assigned to (the third line of its core.cfg, which muOS's
//   automatic assignment writes from its core manifest: a folder named
//   "Game Boy", "gb" or "GameBoy" becomes "Nintendo Game Boy"). Then
//   "default". For each picture type in turn (svg, png, apng, jpg, jpeg,
//   webp, qoi, tga, gif, bmp, pcx; common/base/image_ext.c) it tries, in
//   this order: the theme's catalogue/<Catalogue>/grid/640x480/<folder>,
//   then .../640x480/<system>, then .../grid/<folder>, then .../grid/
//   <system>; then the same four in the console's own catalogue on the SD
//   card (MUOS/info/catalogue); then the theme's default (with and without
//   640x480/) and the console's default. The theme's catalogue is the
//   theme's own folder catalogue/ (common/config/config.c), and only
//   Application, Collection and Folder pictures of type box and grid are
//   taken from a theme (is_supported_theme_catalogue). Names are matched
//   without regard to case (a sorted listing searched with strcasecmp),
//   but otherwise as they are: no spaces or signs are dropped. So a theme's
//   picture named after a system catalogue name serves every folder
//   assigned to that system, whatever the folder is called, and a picture
//   named after a folder serves only a folder of that name; a picture the
//   console's own catalogue has for a folder or system (scraped artwork)
//   comes before the theme's default, and one in SVG even before the
//   theme's PNG for the same name, since every name is tried as SVG first.
// - The focused picture. The same lookup runs again with "_focused" added
//   to both names and with "default_focused" last; when nothing is found
//   the cell's normal picture is used for focus too. A cell holds its
//   picture and, over it, a second picture object for the focused one,
//   which is shown (opacity 255, its own size) only while the cell has the
//   focus (common/ui/common.c grid_item_focus_event_cb). The normal picture
//   stays under it at CELL_FOCUS_IMAGE_ALPHA; musth writes 0 there, so the
//   focused picture replaces the normal one instead of being blended over
//   it.
// - Sizes. A PNG is shown at its own size unless the grid glyph size is a
//   fixed number of pixels (the console's Glyph Sizes for grids, else
//   [glyph] GRID): then it is zoomed to fit that box and, by a quirk of
//   common/ui/glyph.c apply_glyph_scale, moved right by the list's glyph
//   padding. musth writes [glyph] GRID = 0 for these modules, so the
//   pictures musth writes, sized for their cells, show at their own size.

import { BI } from './icons/bootstrap.js';

export const GRID_LAYOUTS = ['list', 'tiles', 'labels'];

// The catalogue names of the systems in muOS 2606.0's core manifest
// (MustardOS/internal share/info/manifest/core.json at 2606.0_Andromeda,
// "catalogue" of each system): the names the console's automatic
// assignment gives folders, and so the names a built-in tile is written
// under. Each with the kind of system (which icon its tile shows) and the
// short name its tile shows. The names are the console's identifiers; the
// kinds and short names are musth's.
export const SYSTEMS = [
  ['2048', 'engine', '2048'],
  ['Amstrad', 'computer', 'CPC'],
  ['Apple Macintosh', 'computer', 'MAC'],
  ['Arcade', 'arcade', 'ARC'],
  ['Arduboy', 'portable', 'ARDU'],
  ['Atari 2600', 'console', '2600'],
  ['Atari 5200', 'console', '5200'],
  ['Atari 7800', 'console', '7800'],
  ['Atari 800', 'computer', '800'],
  ['Atari Jaguar', 'console', 'JAG'],
  ['Atari Lynx', 'portable', 'LYNX'],
  ['Atari ST-STE-TT-Falcon', 'computer', 'ST'],
  ['Bandai WonderSwan Color', 'portable', 'WSC'],
  ['BennuGD', 'engine', 'BGD'],
  ['Book Reader', 'book', 'BOOK'],
  ['Cannonball', 'engine', 'CNBL'],
  ['Cave Story', 'engine', 'CAVE'],
  ['ChaiLove', 'engine', 'CHAI'],
  ['CHIP-8', 'fantasy', 'CH8'],
  ['ColecoVision', 'early', 'CV'],
  ['Commodore Amiga', 'computer', 'AMIGA'],
  ['Commodore C128', 'computer', 'C128'],
  ['Commodore C64', 'computer', 'C64'],
  ['Commodore CBM-II', 'computer', 'CBM'],
  ['Commodore PET', 'computer', 'PET'],
  ['Commodore Plus-4', 'computer', 'C+4'],
  ['Commodore VIC-20', 'computer', 'VIC20'],
  ['Crisp Game Lib Portable', 'engine', 'CGL'],
  ['Discrete Integrated Circuit Emulator', 'arcade', 'DICE'],
  ['Doom', 'engine', 'DOOM'],
  ['Dragon and Tandy', 'computer', 'COCO'],
  ['Elektronika BK', 'computer', 'BK'],
  ['Enterprise 128', 'computer', 'EP128'],
  ['Epoch Super Cassette Vision', 'early', 'SCV'],
  ['External - Ports', 'engine', 'PORTS'],
  ['Fairchild Channel F', 'early', 'CHF'],
  ['Galaksija Retro Computer', 'computer', 'GAL'],
  ['Game Music', 'music', 'GME'],
  ['Game Tank', 'fantasy', 'GTK'],
  ['GCE Vectrex', 'early', 'VEC'],
  ['Handheld Electronic - Game and Watch', 'portable', 'G&W'],
  ['Java J2ME', 'mobile', 'J2ME'],
  ['Karaoke', 'karaoke', 'CDG'],
  ['LowRes NX', 'fantasy', 'LRNX'],
  ['Lua Engine', 'engine', 'LUA'],
  ['Magnavox Odyssey - VideoPac', 'early', 'O2'],
  ['Mattel Intellivision', 'early', 'INTV'],
  ['Media Player', 'video', 'MEDIA'],
  ['Mega Duck - Cougar Boy', 'portable', 'DUCK'],
  ['Microsoft MSX', 'computer', 'MSX'],
  ['MicroW8', 'fantasy', 'UW8'],
  ['NEC PC Engine', 'console', 'PCE'],
  ['NEC PC Engine CD', 'disc', 'PCECD'],
  ['NEC PC Engine SuperGrafx', 'console', 'SGX'],
  ['NEC PC-8000 - PC-8800 Series', 'computer', 'PC88'],
  ['NEC PC-FX', 'disc', 'PCFX'],
  ['NEC PC98', 'computer', 'PC98'],
  ['Nintendo 3DS', 'portable', '3DS'],
  ['Nintendo DS', 'portable', 'NDS'],
  ['Nintendo Famicom Disk System', 'console', 'FDS'],
  ['Nintendo Game Boy', 'portable', 'GB'],
  ['Nintendo Game Boy Advance', 'portable', 'GBA'],
  ['Nintendo Game Boy Color', 'portable', 'GBC'],
  ['Nintendo N64', 'console', 'N64'],
  ['Nintendo NES - Famicom', 'console', 'NES'],
  ['Nintendo Pokemon Mini', 'portable', 'MINI'],
  ['Nintendo SNES - SFC', 'console', 'SNES'],
  ['Nintendo Virtual Boy', 'console', 'VB'],
  ['Onscripter', 'engine', 'ONS'],
  ['OpenBOR', 'engine', 'BOR'],
  ['OpenLara', 'engine', 'LARA'],
  ['Palm OS', 'mobile', 'PALM'],
  ['PC DOS', 'computer', 'DOS'],
  ['Philips CDi', 'disc', 'CDI'],
  ['PICO-8', 'fantasy', 'PICO8'],
  ['PuzzleScript', 'fantasy', 'PZS'],
  ['Pyxel', 'fantasy', 'PYX'],
  ['Quake', 'engine', 'QUAKE'],
  ['Quake II', 'engine', 'Q2'],
  ['RPG Maker 2000 - 2003', 'engine', 'RPGM'],
  ['ScummVM', 'engine', 'SCUMM'],
  ['Sega 32X', 'console', '32X'],
  ['Sega Atomiswave Naomi', 'arcade', 'NAOMI'],
  ['Sega Dreamcast', 'disc', 'DC'],
  ['Sega Game Gear', 'portable', 'GG'],
  ['Sega Master System', 'console', 'SMS'],
  ['Sega Mega CD - Sega CD', 'disc', 'MCD'],
  ['Sega Mega Drive - Genesis', 'console', 'MD'],
  ['Sega Pico', 'console', 'PICO'],
  ['Sega Saturn', 'disc', 'SAT'],
  ['Sega SG-1000', 'console', 'SG'],
  ['Sharp X1', 'computer', 'X1'],
  ['Sharp X68000', 'computer', 'X68K'],
  ['Sinclair ZX 81', 'computer', 'ZX81'],
  ['Sinclair ZX Spectrum', 'computer', 'ZXS'],
  ['SNK Neo Geo', 'arcade', 'NEO'],
  ['SNK Neo Geo CD', 'disc', 'NGCD'],
  ['SNK Neo Geo Pocket - Color', 'portable', 'NGPC'],
  ['Sony PlayStation', 'disc', 'PS'],
  ['Sony PlayStation Portable', 'portable', 'PSP'],
  ['Super Mario War', 'engine', 'SMW'],
  ['SVI - ColecoVision - SG1000', 'computer', 'SVI'],
  ['Texas Instruments TI-83', 'calc', 'TI83'],
  ['The 3DO Company - 3DO', 'disc', '3DO'],
  ['Thomson MO-TO', 'computer', 'MOTO'],
  ['TIC-80', 'fantasy', 'TIC80'],
  ['Uzebox', 'fantasy', 'UZE'],
  ['VeMUlator', 'portable', 'VMU'],
  ['Vircon32', 'fantasy', 'V32'],
  ['WASM-4', 'fantasy', 'WASM4'],
  ['Watara Supervision', 'portable', 'SV'],
  ['Wolfenstein 3D', 'engine', 'WOLF'],
  ['Zelda Classic', 'engine', 'ZC'],
];

// The Bootstrap Icon each kind of system shows (web/icons/bootstrap.js).
export const KIND_ICON = {
  console: 'controller',
  portable: 'phone-landscape',
  disc: 'disc',
  arcade: 'joystick',
  computer: 'keyboard',
  early: 'tv',
  engine: 'box-seam',
  fantasy: 'grid-3x3-gap',
  book: 'book',
  music: 'music-note-beamed',
  video: 'film',
  karaoke: 'mic',
  mobile: 'phone',
  calc: 'calculator',
  folder: 'folder2',
};

// The picture every folder without a picture of its own gets.
export const DEFAULT_TILE = 'default';
const SYSTEM_BY_KEY = new Map(SYSTEMS.map(([name, kind, abbr]) => [name.toLowerCase(), { name, kind, abbr }]));

// How the console compares picture names: without regard to case
// (strcasecmp over ASCII; other letters as they are).
export const tileKey = (name) => String(name).replace(/[A-Z]/g, (c) => c.toLowerCase());

// The built-in tile for a name (a system catalogue name or "default"), or null.
export function builtInTile(name) {
  const k = tileKey(name);
  if (k === DEFAULT_TILE) return { name: DEFAULT_TILE, kind: 'folder', abbr: '' };
  return SYSTEM_BY_KEY.get(k) || null;
}

// ---------------------------------------------------------------- own pictures

// Pictures of one's own, for a name the user types: kept in the theme as a
// PNG the page drew again (at most OWN_TILE_SIDE on its longer side), drawn
// again at the tile's size at export.
export const MAX_OWN_TILES = 64;
export const OWN_TILE_SIDE = 384;
export const MAX_OWN_TILE_BYTES = 512 * 1024;
export const MAX_TILE_NAME = 64;
const OWN_TILE_URL = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

// Why a typed name cannot be a picture's name, or '' when it can. The file
// is catalogue/Folder/grid/<name>.png on the console's SD card (FAT or
// exFAT), and the console looks a folder up by its name cut at the last dot.
export function tileNameProblem(name) {
  if (typeof name !== 'string' || !name.length) return 'Type the folder or system name.';
  if (name !== name.trim()) return 'A name cannot start or end with a space.';
  if (name.length > MAX_TILE_NAME) return `A name is at most ${MAX_TILE_NAME} characters.`;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'A name cannot hold control characters.';
  if (/[/\\:*?"<>|]/.test(name)) return 'A name cannot hold / \\ : * ? " < > or |, which the SD card does not allow in a file name.';
  if (name.includes('.')) return 'The console looks a folder up by its name cut at the last dot ("Dr. Who" as "Dr"), so a name with a dot would never be found; type the name without it.';
  if (/_focused$/i.test(name)) return 'Names ending in "_focused" are the console\'s focused pictures; type the folder\'s own name.';
  return '';
}

// A picture of one's own as kept in a theme: a PNG data URL within the size
// limits, with a PNG header whose size is within OWN_TILE_SIDE.
export function isOwnTilePng(url) {
  if (typeof url !== 'string' || !OWN_TILE_URL.test(url) || url.length > MAX_OWN_TILE_BYTES * 1.4) return false;
  try {
    const b64 = url.slice(url.indexOf(',') + 1, url.indexOf(',') + 1 + 44);
    const b = typeof atob === 'function' ? Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) : new Uint8Array(Buffer.from(b64, 'base64'));
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const w = v.getUint32(16), h = v.getUint32(20);
    return v.getUint32(0) === 0x89504e47 && v.getUint32(12) === 0x49484452 && w >= 1 && h >= 1 && w <= OWN_TILE_SIDE && h <= OWN_TILE_SIDE;
  } catch {
    return false;
  }
}

// The own pictures of a theme file, cleaned: valid names, one per name
// without regard to case (the console could not tell them apart, nor could
// the SD card hold both), valid pictures, at most MAX_OWN_TILES.
export function cleanOwnTiles(v) {
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  const seen = new Set();
  for (const [name, url] of Object.entries(v)) {
    if (tileNameProblem(name) || seen.has(tileKey(name)) || !isOwnTilePng(url)) continue;
    seen.add(tileKey(name));
    out[name] = url;
    if (seen.size >= MAX_OWN_TILES) break;
  }
  return out;
}

// The own picture for a name, whatever its case: [name as kept, url] or null.
export function ownTileFor(own, name) {
  const k = tileKey(name);
  for (const [n, url] of Object.entries(own || {})) if (tileKey(n) === k) return [n, url];
  return null;
}

// ---------------------------------------------------------------- what is written

// The pictures an export of the tiles layout writes, in order: { file, name,
// focused, own, tile } where `file` is the path in the archive, `name` the
// name the console looks up, `own` the user's picture (data URL) or null,
// and `tile` the built-in tile drawn otherwise. The default tile is always
// written, for Explore and for Collections; a built-in tile is written for
// every system unless built-in tiles are off, except where a picture of
// one's own has the same name. Drawn tiles come with a "_focused" picture in
// the focused ink; one's own picture serves focus too (the console falls
// back to the normal picture).
export function tileFiles(t) {
  const g = t.contentGrid;
  if (!g || g.layout !== 'tiles') return [];
  const out = [];
  const add = (catalogue, name, own, tile) => {
    const base = `catalogue/${catalogue}/grid/${name}`;
    out.push({ file: `${base}.png`, name, focused: false, own, tile });
    if (!own) out.push({ file: `${base}_focused.png`, name, focused: true, own: null, tile });
  };
  const own = g.own || {};
  const ownDefault = ownTileFor(own, DEFAULT_TILE);
  for (const catalogue of ['Folder', 'Collection']) add(catalogue, DEFAULT_TILE, ownDefault ? ownDefault[1] : null, builtInTile(DEFAULT_TILE));
  const done = new Set([DEFAULT_TILE]);
  for (const [name, url] of Object.entries(own)) {
    if (tileKey(name) === DEFAULT_TILE) continue;
    done.add(tileKey(name));
    add('Folder', name, url, null);
  }
  if (g.builtin) {
    for (const [name] of SYSTEMS) if (!done.has(tileKey(name))) add('Folder', name, null, builtInTile(name));
  }
  return out;
}

// The picture the console shows for a folder on Explore, as the lookup
// above finds it among the pictures `t` writes: { name, own, tile } (the
// name of the file it finds), for the folder's name and the catalogue name
// of the system it is assigned to ('' when none). Pictures the console's
// own catalogue may hold are not known here.
export function tileFor(t, folder, system = '') {
  const files = tileFiles(t).filter((f) => !f.focused && f.file.startsWith('catalogue/Folder/'));
  const lookup = (n) => {
    // The folder name is cut at its last dot; the system name is used as it is.
    const k = tileKey(n);
    return files.find((f) => tileKey(f.name) === k);
  };
  const own = folder.lastIndexOf('.') >= 0 ? folder.slice(0, folder.lastIndexOf('.')) : folder;
  return (own && lookup(own)) || (system && lookup(system)) || lookup(DEFAULT_TILE) || null;
}

// ---------------------------------------------------------------- drawing

// A drawn tile at w x h, transparent around its icon and short name, in
// `ink`: the kind's icon, with the short name under it when the tile is
// tall enough, else beside it. `font`: { family, metrics } of the theme
// font. Works on any 2D canvas context (the page's, and the tests'
// recording one).
export function drawTile(ctx, w, h, tile, ink, font) {
  ctx.clearRect(0, 0, w, h);
  const icon = BI[KIND_ICON[tile.kind] || KIND_ICON.folder];
  const text = tile.abbr || '';
  const m = font.metrics;
  const lineOf = (size) => Math.round((size * (m.asc - m.desc)) / m.upm);
  const fit = (size, room) => {
    ctx.font = `${size}px "${font.family}"`;
    let s = size;
    while (s > 8 && ctx.measureText(text).width > room) {
      s -= 1;
      ctx.font = `${s}px "${font.family}"`;
    }
    return s;
  };
  const snap = (s) => (s >= 16 ? Math.floor(s / 8) * 8 : Math.max(8, Math.floor(s)));
  const drawIcon = (s, x, y) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s / 16, s / 16);
    ctx.fillStyle = ink;
    for (const part of icon.parts) ctx.fill(new Path2D(part.d), part.rule === 'evenodd' ? 'evenodd' : 'nonzero');
    ctx.restore();
  };
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (!text) {
    const s = snap(Math.min(w, h) * 0.56);
    drawIcon(s, Math.round((w - s) / 2), Math.round((h - s) / 2));
    return;
  }
  const stacked = h >= 56 && h >= w * 0.45;
  if (stacked) {
    const size = fit(Math.max(10, Math.min(32, Math.round(h * 0.2))), w - 8);
    const line = lineOf(size);
    const gap = Math.max(4, Math.round(h * 0.06));
    const s = snap(Math.min(w * 0.5, h - line - gap - 8));
    const top = Math.round((h - (s + gap + line)) / 2);
    drawIcon(s, Math.round((w - s) / 2), top);
    ctx.fillText(text, w / 2, top + s + gap + Math.round((size * m.asc) / m.upm));
    return;
  }
  const s = snap(h * 0.62);
  const size = fit(Math.max(10, Math.min(28, Math.round(h * 0.42))), Math.max(8, w - s - 24));
  ctx.font = `${size}px "${font.family}"`;
  const tw = Math.ceil(ctx.measureText(text).width);
  const gap = Math.max(4, Math.round(s * 0.25));
  const left = Math.round((w - (s + gap + tw)) / 2);
  drawIcon(s, left, Math.round((h - s) / 2));
  ctx.textAlign = 'left';
  ctx.fillText(text, left + s + gap, Math.round(h / 2 - lineOf(size) / 2 + (size * m.asc) / m.upm));
}

// One's own picture at w x h: fitted inside (never enlarged past twice its
// size) and centred, transparent around it.
export function drawOwnTile(ctx, w, h, img) {
  ctx.clearRect(0, 0, w, h);
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const s = Math.min(w / iw, h / ih, 2);
  const dw = Math.max(1, Math.round(iw * s));
  const dh = Math.max(1, Math.round(ih * s));
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, Math.round((w - dw) / 2), Math.round((h - dh) / 2), dw, dh);
}

// ---------------------------------------------------------------- the preview's folders

// The folders the preview shows at the top of Explore: invented, named as
// people often name system folders, with the catalogue name muOS's
// automatic assignment gives each (its core manifest at 2606.0 matches the
// folder name in lower case without spaces, "-", "_" or "+"), and one it
// does not know. In the order Explore lists them (by name).
export const PREVIEW_FOLDERS = [
  ['Arcade', 'Arcade'],
  ['Dreamcast', 'Sega Dreamcast'],
  ['Game Boy', 'Nintendo Game Boy'],
  ['Game Boy Advance', 'Nintendo Game Boy Advance'],
  ['Game Boy Color', 'Nintendo Game Boy Color'],
  ['Game Gear', 'Sega Game Gear'],
  ['Homebrew', ''],
  ['Master System', 'Sega Master System'],
  ['Mega Drive', 'Sega Mega Drive - Genesis'],
  ['NES', 'Nintendo NES - Famicom'],
  ['Neo Geo Pocket', 'SNK Neo Geo Pocket - Color'],
  ['PICO-8', 'PICO-8'],
  ['PlayStation', 'Sony PlayStation'],
  ['Ports', 'External - Ports'],
  ['SNES', 'Nintendo SNES - SFC'],
  ['TurboGrafx-16', 'NEC PC Engine'],
];

// ---------------------------------------------------------------- focus and scrolling

// Whether a grid is a carousel (common/ui/grid.c is_carousel_grid_mode): one
// row or one column, with an odd number of cells above 2 along it. A
// carousel keeps the focused item in its middle cell and fills the others
// with the items around it, wrapping round the list (so a short list shows
// its items more than once).
export function isCarousel(cols, rows) {
  const n = Math.max(cols, rows);
  return (cols === 1 || rows === 1) && n > 2 && n % 2 === 1;
}

// Which item each cell shows: [{ col, row, index, focused }] for a grid of
// cols x rows over n items with item `focus` focused. Outside a carousel
// the cells are a window of whole rows over the items (grid.c
// update_grid_items, update_grid): it moves only when the focus leaves it,
// so that the focus lands on its last row going forward and on its first
// row going back, and it opens centred on the focused row; `start` is the
// window's first row as the previous move left it (null: as it opens).
// Rows past the last item stay empty.
export function gridCells(cols, rows, n, focus, start = null) {
  const out = [];
  if (n <= 0) return { cells: out, start: 0 };
  if (isCarousel(cols, rows)) {
    const count = Math.max(cols, rows);
    const mid = Math.floor(count / 2);
    for (let i = 0; i < count; i++) {
      out.push({ col: cols === 1 ? 0 : i, row: rows === 1 ? 0 : i, index: (((focus + i - mid) % n) + n) % n, focused: i === mid });
    }
    return { cells: out, start: 0 };
  }
  const row = Math.floor(focus / cols);
  const maxStart = Math.max(0, Math.floor((n - 1) / cols) - rows + 1);
  let s = start === null ? row - Math.floor(rows / 2) : start;
  if (row < s) s = row;
  if (row > s + rows - 1) s = row - rows + 1;
  s = Math.min(maxStart, Math.max(0, s));
  for (let i = 0; i < cols * rows; i++) {
    const index = s * cols + i;
    if (index >= n) break;
    out.push({ col: i % cols, row: Math.floor(i / cols), index, focused: index === focus });
  }
  return { cells: out, start: s };
}

// Where the focus goes on a D-pad key ('up', 'down', 'left', 'right') in a
// grid of `cols` columns over n items, with [grid] NAVIGATION_TYPE `type`
// (common/ui/navigation/list_nav.c, with the axis swap of common/platform/
// input.c for types 1-5: up runs the left handler, down the right, left
// the up handler and right the down). Up and down handlers step one item,
// wrapping round the list (type 4 wraps inside the row); left and right jump a row on types 2 and 4 (a
// row back from the first row lands at the same column of the last row,
// or its last item; forward from the next-to-last row lands no further
// than the last item, and from the last row by the items it holds), and do
// nothing otherwise, except on a one-row carousel, where they step.
// Returns the new focus (the same when nothing moves).
export function gridMove(cols, rows, n, focus, key, type) {
  if (n < 2) return focus;
  const wrap = (i) => ((i % n) + n) % n;
  const lastRow = Math.floor((n - 1) / cols);
  const lastCount = n % cols === 0 ? cols : n % cols;
  const carouselRow = isCarousel(cols, rows) && rows === 1;
  const rowCount = (i) => (Math.floor(i / cols) === lastRow ? lastCount : cols);
  // Type 4 wraps inside a row: up at the row's first item goes to its last,
  // down at its last item to its first.
  const up = () => (type === 4 && focus % cols === 0 ? wrap(focus + rowCount(focus) - 1) : wrap(focus - 1));
  const down = () => (type === 4 && focus % cols === rowCount(focus) - 1 ? wrap(focus - (rowCount(focus) - 1)) : wrap(focus + 1));
  const left = () => {
    if (carouselRow) return wrap(focus - 1);
    if (type !== 2 && type !== 4) return focus;
    const col = focus % cols;
    return focus < cols ? wrap(focus - Math.max(col + 1, lastCount)) : wrap(focus - cols);
  };
  const right = () => {
    if (carouselRow) return wrap(focus + 1);
    if (type !== 2 && type !== 4) return focus;
    const row = Math.floor(focus / cols);
    if (row === lastRow - 1) return wrap(Math.min(focus + cols, n - 1));
    if (row === lastRow) return wrap(focus + lastCount);
    return wrap(focus + cols);
  };
  const swap = type >= 1 && type <= 5;
  const handler = swap ? { up: left, down: right, left: up, right: down }[key] : { up, down, left, right }[key];
  return handler ? handler() : focus;
}
