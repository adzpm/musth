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
//   load_theme: grid.enabled). load_theme reads global.ini, default.ini,
//   <module>.ini, then the alternative scheme the console's theme settings
//   name and the console's own theme/override/<module>.ini, each over the
//   last, so [grid] in muxplore.ini is a grid for Explore alone (unless the
//   console's override says otherwise). Explore (module/muxplore.c create_content_items) shows a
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
//   folder is assigned to (the third line of its core.cfg under the
//   console's info/content/<path of the folder>/, which muOS's
//   automatic assignment writes from its core manifest: a folder named
//   "Game Boy", "gb" or "GameBoy" becomes "Nintendo Game Boy"; see
//   PREVIEW_FOLDERS for where that rule is). Then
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
//   to both names and with "default_focused" last; only when that whole
//   lookup finds nothing is the cell's normal picture used for focus too.
//   So a picture of one's own needs its own "_focused" copy, or the focused
//   cell shows default_focused (or a system's focused tile) instead. A cell
//   holds its picture and, over it, a second picture object for the focused
//   one, which is shown at opacity 255 and its own size while the cell has
//   the focus (common/ui/common.c grid_item_focus_event_cb), whatever
//   CELL_FOCUS_IMAGE_ALPHA says: that key is the normal picture's opacity in
//   the focused cell. musth writes 0 there, so the focused picture replaces
//   the normal one instead of being blended over it. The console's Bold
//   Focus (Interface Options, common/display/theme.c apply_accessibility)
//   forces that opacity to 255, so the normal picture then shows under the
//   focused one (with musth's pictures only their soft edges mix). With
//   labels and no pictures the focused cell would still show whatever the
//   focused lookup finds, so musth writes a transparent default_focused
//   there (see tileFiles).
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

// When two names of one's own would be the same file: exFAT compares names
// through its upcase table, every letter without regard to case, and two
// spellings of one letter (composed or not) look the same to the user, so
// names are compared in composed form (NFC), in lower case.
export const sameFileKey = (name) => String(name).normalize('NFC').toLowerCase();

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
// Control and format characters (C0, C1, bidi controls, zero-width marks)
// would make a file name that is not what it seems, and half a surrogate
// pair would be written as U+FFFD, not as typed.
export function tileNameProblem(name) {
  if (typeof name !== 'string' || !name.length) return 'Type the folder or system name.';
  if (name !== name.trim()) return 'A name cannot start or end with a space.';
  if (name.length > MAX_TILE_NAME) return `A name is at most ${MAX_TILE_NAME} characters.`;
  if (/\p{Cs}/u.test(name)) return 'A name cannot hold half of a character (a lone surrogate).';
  if (/\p{Cc}/u.test(name)) return 'A name cannot hold control characters.';
  if (/\p{Cf}/u.test(name)) return 'A name cannot hold invisible format characters (direction marks, zero-width spaces and the like).';
  if (/[/\\:*?"<>|]/.test(name)) return 'A name cannot hold / \\ : * ? " < > or |, which the SD card does not allow in a file name.';
  if (name.includes('.')) return 'The console looks a folder up by its name cut at the last dot ("Dr. Who" as "Dr"), so a name with a dot would never be found; type the name without it.';
  if (/_focused$/i.test(name)) return 'Names ending in "_focused" are the console\'s focused pictures; type the folder\'s own name.';
  return '';
}

// Why `name` cannot be added next to the own pictures already kept, or ''.
// The same name replaces its picture; another spelling of a kept name would
// be the same file on the SD card.
export function ownTileClash(own, name) {
  const was = ownTileFor(own, name);
  if (was && was[0] !== name) return `"${name}" would be the same file on the SD card as your picture "${was[0]}" (names are compared without regard to case or accents written apart); choose Replace… on that one.`;
  return '';
}

// The size in bytes of the data in a base64 data URL.
export function dataUrlBytes(url) {
  const b64 = url.slice(url.indexOf(',') + 1);
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

// A picture of one's own as kept in a theme: a PNG data URL of at most
// MAX_OWN_TILE_BYTES, with a PNG header whose size is within OWN_TILE_SIDE.
export function isOwnTilePng(url) {
  if (typeof url !== 'string' || url.length > MAX_OWN_TILE_BYTES * 2 || !OWN_TILE_URL.test(url) || dataUrlBytes(url) > MAX_OWN_TILE_BYTES) return false;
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

// The kind of a picture file from its first bytes: 'png', 'jpeg', 'webp',
// or null for anything else (a GIF, an SVG, …), which is refused before it
// is decoded.
export function ownPictureKind(head) {
  const b = head instanceof Uint8Array ? head : new Uint8Array(head);
  const at = (i, ...xs) => xs.every((x, k) => b[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'jpeg';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'webp';
  return null;
}

// The own pictures of a theme file, cleaned: valid names, one per file the
// SD card could hold (sameFileKey), valid pictures, at most MAX_OWN_TILES.
export function cleanOwnTiles(v) {
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  const seen = new Set();
  for (const [name, url] of Object.entries(v)) {
    if (tileNameProblem(name) || seen.has(sameFileKey(name)) || !isOwnTilePng(url)) continue;
    seen.add(sameFileKey(name));
    out[name] = url;
    if (seen.size >= MAX_OWN_TILES) break;
  }
  return out;
}

// The own picture kept under the same file as `name`: [name as kept, url] or null.
export function ownTileFor(own, name) {
  const k = sameFileKey(name);
  for (const [n, url] of Object.entries(own || {})) if (sameFileKey(n) === k) return [n, url];
  return null;
}

// ---------------------------------------------------------------- what is written

// A picture that shows nothing: the focused picture of the labels layout.
// An SVG, since every name is tried as SVG before PNG (see lookup below).
export const BLANK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" viewBox="0 0 1 1"><rect width="1" height="1" fill="#000000" fill-opacity="0"/></svg>\n';

// The pictures an export writes, in order: { file, catalogue, key, focused,
// own, tile, blank } where `file` is the path in the archive, `key` the name
// the console looks up (the file name without its type), `own` the user's
// picture (data URL) or null, `tile` the built-in tile drawn otherwise, and
// `blank` the transparent picture.
//
// Tiles: the default tile for Explore and for Collections, a built-in tile
// for every system unless built-in tiles are off (except where a picture of
// one's own has the same name), and the pictures of one's own; each with a
// "_focused" picture, since the focused lookup falls back to the normal
// picture only when it finds no focused one at all, default_focused
// included. A drawn tile's focused picture is drawn in the focused ink; one's
// own picture's is the same picture again, byte for byte (the focus shows as
// the cell's own focused fill and frame around it; seen so on the console).
//
// Labels: a transparent default_focused under Folder and Collection (and
// Application with labels on Applications). The focused picture object is
// shown whatever the opacity keys say, so without it the focused cell would
// show whatever the focused lookup finds: the console's own catalogue
// pictures, or, falling back to the normal lookup, a normal picture from
// it. Being an SVG, the theme's default_focused is found in the first pass,
// before any PNG of the console's catalogue, named or not; what can still
// come before it is an SVG named <folder>_focused or <system>_focused in the
// console's own catalogue, and on Applications an app's own grid glyph
// <icon>_focused, which then shows on the focused cell over its label. Game
// levels (with Content Grid Mode on) are looked up in the system's
// catalogue, which a theme cannot supply, so their focused cell shows the
// console's art for the game when it has some.
export function tileFiles(t) {
  const g = t.contentGrid;
  if (!g || g.layout === 'list') return [];
  const out = [];
  if (g.layout === 'labels') {
    for (const catalogue of ['Folder', 'Collection', ...(g.apps ? ['Application'] : [])]) {
      out.push({ file: `catalogue/${catalogue}/grid/default_focused.svg`, catalogue, key: 'default_focused', focused: true, own: null, tile: null, blank: true });
    }
    return out;
  }
  // `ownName`: the own picture's name as kept in the theme.
  const add = (catalogue, name, own, tile, ownName = null) => {
    const base = `catalogue/${catalogue}/grid/${name}`;
    out.push({ file: `${base}.png`, catalogue, key: name, name, focused: false, own, ownName, tile });
    out.push({ file: `${base}_focused.png`, catalogue, key: `${name}_focused`, name, focused: true, own, ownName, tile });
  };
  const own = g.own || {};
  const ownDefault = ownTileFor(own, DEFAULT_TILE);
  for (const catalogue of ['Folder', 'Collection']) add(catalogue, DEFAULT_TILE, ownDefault ? ownDefault[1] : null, builtInTile(DEFAULT_TILE), ownDefault ? ownDefault[0] : null);
  const done = new Set([DEFAULT_TILE]);
  for (const [name, url] of Object.entries(own)) {
    if (sameFileKey(name) === DEFAULT_TILE) continue;
    done.add(sameFileKey(name));
    add('Folder', name, url, null, name);
  }
  if (g.builtin) {
    for (const [name] of SYSTEMS) if (!done.has(sameFileKey(name))) add('Folder', name, null, builtInTile(name));
  }
  return out;
}

// The picture types in the order the console tries them (common/base/
// image_ext.c).
export const PICTURE_TYPES = ['svg', 'png', 'apng', 'jpg', 'jpeg', 'webp', 'qoi', 'tga', 'gif', 'bmp', 'pcx'];

// The console's catalogue lookup (common/content/catalogue.c
// load_image_catalogue_exts) over two sets of files of one catalogue and
// type: `theme` (files under the theme's catalogue/<Catalogue>/grid/, a
// leading "640x480/" for the resolution folder) and `card` (the same under
// the console's own MUOS/info/catalogue). For each picture type in turn:
// the theme's <name> and <alt> in 640x480/ and then without it, the card's
// the same four, then the theme's <fallback> (640x480/, then without) and
// the card's. Names match without regard to ASCII case. `themeTaken`:
// whether a theme may supply this catalogue at all (is_supported_theme_
// catalogue). Returns { where: 'theme' | 'card', file } or null.
export function catalogueLookup({ theme = [], card = [], themeTaken = true }, name, alt, fallback) {
  const index = (list) => new Map(list.map((f) => [tileKey(f), f]));
  const T = index(theme), C = index(card);
  const places = [
    ['theme', '640x480/', name], ['theme', '640x480/', alt], ['theme', '', name], ['theme', '', alt],
    ['card', '640x480/', name], ['card', '640x480/', alt], ['card', '', name], ['card', '', alt],
    ['theme', '640x480/', fallback], ['theme', '', fallback], ['card', '640x480/', fallback], ['card', '', fallback],
  ];
  for (const ext of PICTURE_TYPES) {
    for (const [where, dim, n] of places) {
      if (!n || (where === 'theme' && !themeTaken)) continue;
      const hit = (where === 'theme' ? T : C).get(tileKey(`${dim}${n}.${ext}`));
      if (hit) return { where, file: hit };
    }
  }
  return null;
}

// What a cell on Explore shows, by the console's two lookups over the
// pictures `t` writes and (`card`) pictures in the console's own catalogue
// Folder/grid: the normal picture for the folder's name (cut at its last
// dot) and the catalogue name of the system it is assigned to ('' when
// none), then "default"; focused, the same with "_focused" and
// "default_focused", and the normal picture only when that finds nothing.
// Returns { where, file, entry } (entry: the tileFiles entry when the
// theme's) or null.
export function pictureFor(t, folder, system = '', focused = false, card = [], catalogue = 'Folder') {
  const files = tileFiles(t).filter((f) => f.catalogue === catalogue);
  const prefix = `catalogue/${catalogue}/grid/`;
  const theme = files.map((f) => f.file.slice(prefix.length));
  const base = folder.lastIndexOf('.') >= 0 ? folder.slice(0, folder.lastIndexOf('.')) : folder;
  const sources = { theme, card, themeTaken: true };
  const found = (focused && catalogueLookup(sources, `${base}_focused`, system ? `${system}_focused` : '', 'default_focused')) || catalogueLookup(sources, base, system, 'default');
  if (!found) return null;
  return { ...found, entry: found.where === 'theme' ? files.find((f) => f.file === prefix + found.file) : null };
}

// The normal picture the console shows for a folder on Explore among the
// pictures `t` writes: its tileFiles entry, or null.
export function tileFor(t, folder, system = '') {
  const p = pictureFor(t, folder, system, false);
  return p && p.entry;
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
// people often name system folders, and one muOS does not know. Each is
// [folder name, system catalogue name, name shown].
//
// The system is the one muOS's automatic assignment gives the folder. The
// frontend (common/content/core/common.c automatic_assign_core) takes the
// folder's name in lower case without spaces, "-", "_" or "+" and looks it
// up in assign.json, which MustardOS/internal script/system/assign.sh
// builds from the "friendly" names of each system in the core manifest
// (share/info/manifest/core.json, both at 2606.0_Andromeda); the system's
// "catalogue" is then written into the folder's core.cfg, with core.con,
// core.gov and core.rac beside it, under the console's info/content/<path
// of the folder>/ (seen so on the console: the folder Homebrew, which no
// system claims, got none).
//
// The name shown follows Friendly Folder Names (Interface Options, config
// visual/friendlyfolder, on by default): module/muxshare.c
// get_friendly_folder_name replaces a folder's name with the one
// share/info/name/folder.json gives its name in lower case (three of these
// folders have one there). Explore sorts folders by the name shown, without
// regard to case and with numbers in order (common/content/collection
// content_item_compare and order.c), so this is their order. The picture is
// still looked up by the folder's own name.
export const PREVIEW_FOLDERS = [
  ['Arcade', 'Arcade', 'Arcade'],
  ['Game Boy', 'Nintendo Game Boy', 'Game Boy'],
  ['Game Boy Advance', 'Nintendo Game Boy Advance', 'Game Boy Advance'],
  ['Game Boy Color', 'Nintendo Game Boy Color', 'Game Boy Color'],
  ['Game Gear', 'Sega Game Gear', 'Game Gear'],
  ['Homebrew', '', 'Homebrew'],
  ['Master System', 'Sega Master System', 'Master System'],
  ['Mega Drive', 'Sega Mega Drive - Genesis', 'Mega Drive'],
  ['Neo Geo Pocket', 'SNK Neo Geo Pocket - Color', 'Neo Geo Pocket'],
  ['NES', 'Nintendo NES - Famicom', 'Nintendo Entertainment System'],
  ['SNES', 'Nintendo SNES - SFC', 'Nintendo Super Entertainment System'],
  ['PICO-8', 'PICO-8', 'PICO-8'],
  ['PlayStation', 'Sony PlayStation', 'PlayStation'],
  ['Ports', 'External - Ports', 'Ports'],
  ['Dreamcast', 'Sega Dreamcast', 'SEGA Dreamcast'],
  ['TurboGrafx-16', 'NEC PC Engine', 'TurboGrafx-16'],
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
