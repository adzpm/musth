// What the page keeps in localStorage between reloads, read back as
// untrusted input: other pages on the same origin (wherever a copy is
// hosted) can write it. Every value is checked for its type and
// range here and the theme goes through normalize(), so a tampered value
// can neither break the page nor reach a console command (theme names
// become slugs, folders are checked again by the console rules).

import { normalize } from './scheme.js';

const SCREENS = ['main', 'content', 'apps', 'settings', 'info', 'passcode'];
const FOCUS_MAX = 1000;
const ZOOM_MAX = 64;

// raw: the stored text (or null). screens / overlays: the allowed ids.
export function readSaved(raw, { overlays = [] } = {}) {
  let saved;
  try {
    saved = JSON.parse(typeof raw === 'string' ? raw : 'null');
  } catch {
    return {};
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  const out = {};
  if (saved.theme && typeof saved.theme === 'object') {
    try {
      out.theme = normalize(saved.theme);
      out.base = normalize(saved.base && typeof saved.base === 'object' ? saved.base : saved.theme);
      out.baseName = typeof saved.baseName === 'string' ? saved.baseName.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 64) : out.theme.name;
      out.dirty = saved.dirty === true;
    } catch {
      delete out.theme;
      delete out.base;
    }
  }
  if (SCREENS.includes(saved.screen)) out.screen = saved.screen;
  if (overlays.includes(saved.overlay)) out.overlay = saved.overlay;
  out.focus = {};
  if (saved.focus && typeof saved.focus === 'object') {
    for (const k of SCREENS) {
      const v = saved.focus[k];
      if (Number.isInteger(v) && v >= 0 && v < FOCUS_MAX) out.focus[k] = v;
    }
  }
  out.preview = {};
  if (saved.preview && typeof saved.preview === 'object') {
    for (const k of ['showTitle', 'playMotion', 'bluetooth', 'network', 'sound', 'contentGames']) if (typeof saved.preview[k] === 'boolean') out.preview[k] = saved.preview[k];
  }
  out.ui = { open: {} };
  const ui = saved.ui && typeof saved.ui === 'object' ? saved.ui : {};
  if (ui.zoom === 'fit' || (Number.isFinite(ui.zoom) && ui.zoom > 0 && ui.zoom <= ZOOM_MAX)) out.ui.zoom = ui.zoom;
  if (ui.open && typeof ui.open === 'object' && !Array.isArray(ui.open)) {
    for (const [k, v] of Object.entries(ui.open).slice(0, 200)) if (typeof v === 'boolean' && k.length <= 80) out.ui.open[k] = v;
  }
  if (typeof ui.group === 'string' && ui.group.length <= 40) out.ui.group = ui.group;
  if (ui.guideOffer === true) out.ui.guideOffer = true;
  return out;
}
