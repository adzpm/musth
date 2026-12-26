// musth's own exported pictures: which ones an export writes and how each
// is composed, by web/compose.js (main's renderer, unchanged). The export
// and the preview (ui.js) use these with real canvases; tests/exact.test.mjs
// runs them with a recording canvas and compares the drawing operations
// with a recorded log, in any environment.
//
// `media`: { font, chargeFont, customIcons, menuImages, wp (the wallpaper
// picture), wallImages, bootImages, poster (an every-screen video's first
// frame) }. `preview`: the page's preview switches (state.preview).
//
// How the export gathers that media and assembles the archive from the
// drawn pictures is here too (exportMedia, exportEntries), so the test sees
// which file gets which picture, how it is encoded, and with which font.

import { drawScreen, drawMenuPicture, drawWallpaper, drawSplashOps } from './compose.js';
import { MENU_ITEMS, SPLASH_ROLES, splashOps } from './scene.js';
import { SCREEN, col, layout, motionOn, ownSlots, themeEntries } from './scheme.js';
import { tileFiles, drawTile, drawOwnTile } from './tiles.js';

// The focused menu item's picture (the Pictures main menu), at `scale`.
export function composeMenuPicture(canvas, t, focus, media, { scale = 1, backdrop = !motionOn(t), fill = false } = {}) {
  const w = Math.round(SCREEN.w * scale);
  const h = Math.round(SCREEN.h * scale);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  if (fill) {
    ctx.fillStyle = col(t, 'screen.background');
    ctx.fillRect(0, 0, SCREEN.w, SCREEN.h);
  }
  const { font, customIcons, menuImages } = media;
  drawMenuPicture(ctx, t, { customIcons, menuImages, family: font.family, metrics: font.metrics }, focus, { backdrop });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// The wallpaper picture as exported (image/wall/... and the picture under
// the preview): the user's picture at 640x480, darkened by `darken`/255.
export function composeWallpaper(canvas, t, img) {
  canvas.width = SCREEN.w;
  canvas.height = SCREEN.h;
  const x = canvas.getContext('2d');
  x.drawImage(img, 0, 0, SCREEN.w, SCREEN.h);
  if (t.wallpaper.darken > 0) {
    x.fillStyle = `rgba(0,0,0,${t.wallpaper.darken / 255})`;
    x.fillRect(0, 0, SCREEN.w, SCREEN.h);
  }
}

// A wallpaper picture: every screen's with its decoration (slot null; over
// an every-screen video's first frame when there is one), or one screen's
// own.
export function composeWall(canvas, t, slot, { font, wp, wallImages, poster = null }) {
  canvas.width = SCREEN.w;
  canvas.height = SCREEN.h;
  const env = { family: font.family, metrics: font.metrics, wallpaper: wp, wallImages };
  if (poster && slot === null) env.poster = poster;
  drawWallpaper(canvas.getContext('2d'), t, env, slot);
}

// A boot, charge, reboot or shutdown picture.
export function composeSplash(canvas, t, role, { font, bootImages }) {
  canvas.width = SCREEN.w;
  canvas.height = SCREEN.h;
  const ctx = canvas.getContext('2d');
  const b = t.boot[role];
  if (b.kind === 'image') ctx.drawImage(bootImages[role], 0, 0, SCREEN.w, SCREEN.h);
  else drawSplashOps(ctx, { family: font.family, metrics: font.metrics }, splashOps(b.layers, (s) => col(t, s), t.name));
}

// The Theme Picker preview picture: the main menu as the classic drawing
// makes it, with the page's preview switches.
export function composePreview(canvas, t, media, preview) {
  canvas.width = SCREEN.w;
  canvas.height = SCREEN.h;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const { font, chargeFont } = media;
  drawScreen(ctx, t, 'main', {
    regions: [],
    customIcons: media.customIcons,
    menuImages: media.menuImages,
    wallImages: media.wallImages,
    bootImages: media.bootImages,
    family: font.family,
    metrics: font.metrics,
    chargeFamily: chargeFont ? chargeFont.family : null,
    chargeMetrics: chargeFont ? chargeFont.metrics : null,
    wallpaper: media.wp,
    showTitle: preview.showTitle,
    status: { bluetooth: preview.bluetooth, network: preview.network },
    overlay: 'none',
    focus: 0,
    motionPhase: 0,
    motionVideo: null,
    stillBackground: t.wallpaper.motion.kind === 'video',
  });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// One picture of the content grid (web/tiles.js tileFiles entry `f`) at
// the size of the layout's picture box: a drawn tile in the tile ink (the
// focused ink for a "_focused" picture), or one's own picture drawn again,
// the same for its "_focused" copy (media.tileImages: { name: decoded
// picture }).
export function composeTile(canvas, t, f, media) {
  const { w, h } = layout(t).cgrid.pic;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (f.own) {
    const img = media.tileImages && media.tileImages[f.ownName];
    if (!img) throw new Error(`Your picture for "${f.ownName}" could not be read.`);
    drawOwnTile(ctx, w, h, img);
  } else drawTile(ctx, w, h, f.tile, col(t, f.focused ? 'tileFocus.ink' : 'tile.ink'), media.font);
}

// Every picture an export of `t` draws, in order: [{ key, draw(canvas) }].
// Keys: 'preview', 'menu/<item>', 'wall/all', 'wall/<slot>', 'boot/<role>',
// 'tile/<file in the archive>'.
// A menu picture of the user's own is not drawn (it is re-encoded as it is).
export function exportPictures(t, media, preview) {
  const out = [{ key: 'preview', draw: (c) => composePreview(c, t, media, preview) }];
  if (t.launcher.layout === 'pictures') {
    for (const [i, item] of MENU_ITEMS.entries()) {
      if (!t.menu.own[item]) out.push({ key: `menu/${item}`, draw: (c) => composeMenuPicture(c, t, i, media, { scale: 1, backdrop: !motionOn(t) }) });
    }
  }
  if (t.wallpaper.decor) out.push({ key: 'wall/all', draw: (c) => composeWall(c, t, null, media) });
  for (const slot of ownSlots(t)) out.push({ key: `wall/${slot}`, draw: (c) => composeWall(c, t, slot, media) });
  for (const role of Object.keys(SPLASH_ROLES)) {
    if (t.boot[role].kind !== 'console') out.push({ key: `boot/${role}`, draw: (c) => composeSplash(c, t, role, media) });
  }
  // The transparent focused picture of the labels layout is a fixed file, not drawn.
  for (const f of tileFiles(t)) if (!f.blank) out.push({ key: `tile/${f.file}`, draw: (c) => composeTile(c, t, f, media) });
  return out;
}

// The type every exported picture is encoded in: the console's converter
// reads PNG only.
export const PICTURE_TYPE = 'image/png';
export async function encodePicture(canvas) {
  const blob = await new Promise((res) => canvas.toBlob(res, PICTURE_TYPE));
  return new Uint8Array(await blob.arrayBuffer());
}

const urlBytes = (url) => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));

// The media an export of `t` draws with, through the page's loaders (or the
// test's): `load` = { font(t, which), wallpaper(t), motion(t), customIcons(t),
// menuImages(t), wallImages(t), bootImages(t), tileImages(t), poster(pngBytes) }. Returns
// { media, motion } (motion: the video and its first frame, as exported).
export async function exportMedia(t, load) {
  const font = await load.font(t, 'main');
  const chargeFont = t.font.charge ? await load.font(t, 'charge') : null;
  const wp = await load.wallpaper(t);
  const motion = await load.motion(t);
  const media = {
    font,
    chargeFont,
    customIcons: await load.customIcons(t),
    menuImages: await load.menuImages(t),
    wp,
    wallImages: await load.wallImages(t),
    bootImages: await load.bootImages(t),
    // The content grid's own pictures, only when the tiles are written.
    tileImages: tileFiles(t).some((f) => f.own) ? await load.tileImages(t) : {},
    // With an every-screen video, image/wall/default.png is its first frame.
    poster: motionOn(t) && t.wallpaper.motion.scope === 'all' && motion.motionPoster ? await load.poster(motion.motionPoster) : null,
  };
  return { media, motion };
}

// The archive's entries (scheme.js themeEntries): every picture of
// exportPictures drawn into a canvas of `newCanvas()` and encoded as a PNG,
// with the fonts and the rest. Menu pictures of the user's own go in as
// they are (re-encoded by the page beforehand).
export async function exportEntries(t, { media, motion }, preview, newCanvas) {
  const drawn = {};
  for (const p of exportPictures(t, media, preview)) {
    const c = newCanvas();
    p.draw(c);
    drawn[p.key] = await encodePicture(c);
  }
  const pick = (prefix) => Object.fromEntries(Object.entries(drawn).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), v]));
  let menuPictures;
  if (t.launcher.layout === 'pictures') {
    menuPictures = {};
    for (const item of MENU_ITEMS) menuPictures[item] = t.menu.own[item] ? urlBytes(t.menu.own[item]) : drawn[`menu/${item}`];
  }
  const { font, chargeFont, wp } = media;
  return themeEntries(t, {
    menuPictures,
    walls: pick('wall/'),
    // Boot, charge, reboot and shutdown pictures: drawn here, or the user's
    // own picture drawn again through a canvas, so the console's converter
    // only ever sees a 640x480 PNG this page wrote.
    boot: pick('boot/'),
    tiles: pick('tile/'),
    chargeFont: chargeFont && chargeFont.bytes,
    chargeFontLicense: chargeFont && chargeFont.license,
    ...motion,
    font: font.bytes,
    fontLicense: font.license,
    preview: drawn.preview,
    wallpaper: wp ? await encodePicture(wp) : undefined,
  });
}
