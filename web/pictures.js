// musth's own exported pictures: which ones an export writes and how each
// is composed, by web/compose.js (main's renderer, unchanged). The export
// and the preview (ui.js) use these with real canvases; tests/exact.test.mjs
// runs them with a recording canvas and compares the drawing operations
// with a recorded log, in any environment.
//
// `media`: { font, chargeFont, customIcons, menuImages, wp (the wallpaper
// picture), wallImages, bootImages, poster (an every-screen video's first
// frame) }. `preview`: the page's preview switches (state.preview).

import { drawScreen, drawMenuPicture, drawWallpaper, drawSplashOps } from './compose.js';
import { MENU_ITEMS, SPLASH_ROLES, splashOps } from './scene.js';
import { SCREEN, col, motionOn, ownSlots } from './scheme.js';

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

// Every picture an export of `t` draws, in order: [{ key, draw(canvas) }].
// Keys: 'preview', 'menu/<item>', 'wall/all', 'wall/<slot>', 'boot/<role>'.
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
  return out;
}
