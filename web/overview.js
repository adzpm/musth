// The overview: every screen and every window over the screen of the
// current theme at once, each a live frame of the exact engine (ui.js
// draw, the same frames as the preview's), scaled down to fit.
//
// - Hover or keyboard focus grows a tile to the console's own size
//   (640×480 CSS pixels, less only when the area is smaller) above its
//   neighbours, by a transform, so nothing moves.
// - The tiles drift a little (a slow transform), except the one under the
//   pointer; with reduced motion they keep still.
// - It is a simulation: the focused tile is the editor's current screen
//   (and window), so the console's buttons on it (the arrows, Enter,
//   Backspace, M) do what they do in the editor, by the same rules
//   (soundlib.js). When they lead to another screen or window, the focus
//   moves to that tile.
// - A click opens that screen in the editor.
// - Edits redraw the tiles: the visible ones first, one at a time with the
//   page free in between, the others when they come into view.

import * as K from './ui.js';

const { state, el } = K;
const FRAME_W = 640;
const FRAME_H = 480;

// What the overview shows: the screens, then each window over the screen
// it is shown on now (the current screen when the console shows it there,
// else the first one it is shown over).
export function overviewTiles() {
  return [
    ...K.SCREENS.map(([screen, name]) => ({ key: screen, screen, overlay: 'none', name, kind: 'screen' })),
    ...K.OVERLAY_LIST.map(([overlay, name]) => ({ key: `ov-${overlay}`, screen: null, overlay, name, kind: 'overlay' })),
  ];
}
const screenUnder = (t) => t.screen || (K.overlayAllowed(t.overlay, state.screen) ? state.screen : K.overlayScreens(t.overlay)[0]);
const screenName = (s) => K.SCREENS.find(([id]) => id === s)[1];

export function createOverview(root, { open, onRegions = () => {} }) {
  const tiles = overviewTiles();
  const grids = el('div', 'ov-body');
  const hint = el('p', 'ov-hint', 'Every screen of the theme at once. The arrows, Enter, Backspace and M are the console\u2019s buttons on the screen with the focus; a click opens a screen in the editor.');
  hint.id = 'ov-hint';
  grids.append(hint);
  const sections = { screen: el('div', 'ov-grid'), overlay: el('div', 'ov-grid') };
  for (const [kind, title] of [['screen', 'Screens'], ['overlay', 'Over the screen']]) {
    const h = el('h3', 'ov-head', title);
    sections[kind].setAttribute('aria-label', title);
    sections[kind].setAttribute('role', 'group');
    grids.append(h, sections[kind]);
  }
  root.append(grids);
  let version = 0; // of everything a frame depends on but the focus
  let active = false;
  let lifted = null;
  const visible = new Set();

  for (const [i, t] of tiles.entries()) {
    const box = el('div', `ov-tile ov-${t.kind}`);
    box.tabIndex = 0;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-describedby', hint.id);
    box.dataset.key = t.key;
    const drift = el('div', 'ov-drift');
    // Each tile drifts on its own path and time.
    drift.style.setProperty('--ov-dur', `${9 + ((i * 7) % 6)}s`);
    drift.style.setProperty('--ov-delay', `${-((i * 1.7) % 9)}s`);
    drift.style.setProperty('--ov-dx', `${(i % 2 ? 1 : -1) * (2 + (i % 3))}px`);
    drift.style.setProperty('--ov-dy', `${(i % 3 ? -1 : 1) * (2 + ((i + 1) % 3))}px`);
    const lift = el('div', 'ov-lift');
    const c = el('canvas', 'ov-frame');
    c.width = FRAME_W;
    c.height = FRAME_H;
    c.setAttribute('aria-hidden', 'true');
    const cap = el('div', 'ov-name');
    const label = el('span', '', t.name);
    const under = el('span', 'ov-under');
    cap.append(label, under);
    lift.append(c, cap);
    drift.append(lift);
    box.append(drift);
    sections[t.kind].append(box);
    Object.assign(t, { box, lift, c, under, drawn: null });
    box.addEventListener('pointerenter', () => liftTile(t));
    box.addEventListener('pointerleave', () => {
      if (lifted === t && document.activeElement !== box) liftTile(null);
    });
    box.addEventListener('focus', () => {
      // Lifted by keyboard focus (not by the focus a click leaves).
      if (box.matches(':focus-visible')) liftTile(t);
      if (!follow(t)) choose(t);
    });
    box.addEventListener('blur', () => {
      if (lifted === t && !box.matches(':hover')) liftTile(null);
    });
    box.addEventListener('click', () => open(screenUnder(t), t.overlay));
  }

  // The tile the editor's state is on now.
  const current = () => tiles.find((t) => (state.overlay === 'none' ? t.kind === 'screen' && t.screen === state.screen : t.overlay === state.overlay));
  // Whether the tile is the editor's state already.
  const follow = (t) => current() === t;
  // Focusing a tile makes it the editor's screen (and window).
  function choose(t) {
    if (t.kind === 'screen') K.setScreen(t.screen);
    else K.setOverlay(t.overlay);
  }

  // Hover and focus grow a tile to 640×480 (or the area, if smaller), from
  // a corner chosen so that it stays inside the area.
  function liftTile(t) {
    if (lifted && lifted !== t) {
      lifted.box.classList.remove('lifted');
      lifted.lift.style.removeProperty('transform');
    }
    lifted = t;
    if (!t) return;
    const area = root.getBoundingClientRect();
    const r = t.box.getBoundingClientRect();
    // The frame grows to 640 px wide, the console's own size (offsetWidth:
    // its layout width, whatever transform it has now).
    const g = Math.max(1, Math.min(FRAME_W / t.c.offsetWidth, (area.width - 16) / r.width, (area.height - 16) / r.height));
    const W = r.width * g;
    const H = r.height * g;
    const L = Math.min(Math.max(r.left - (W - r.width) / 2, area.left + 8), Math.max(area.left + 8, area.right - 8 - W));
    const T = Math.min(Math.max(r.top - (H - r.height) / 2, area.top + 8), Math.max(area.top + 8, area.bottom - 8 - H));
    // A scale about the tile's top left corner, then a move to the place
    // chosen.
    t.lift.style.transform = `translate(${Math.round(L - r.left)}px, ${Math.round(T - r.top)}px) scale(${g})`;
    t.box.classList.add('lifted');
  }

  // ------------------------------------------------------------ drawing

  const want = (t) => JSON.stringify([version, screenUnder(t), t.overlay, state.focus[screenUnder(t)], state.gridStart[screenUnder(t)] ?? null]);
  let running = false;
  let again = false;
  const yieldNow = () => new Promise((r) => setTimeout(r, 0));
  async function pass() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    const started = performance.now();
    let drawn = 0;
    try {
      for (;;) {
        again = false;
        if (!active) break;
        // The focused tile, the one under the pointer, then the others on
        // screen, in order.
        const order = [current(), lifted, ...tiles.filter((t) => visible.has(t))].filter(Boolean);
        const next = order.find((t) => t.drawn !== want(t));
        if (!next) break;
        const key = want(next);
        const under = screenUnder(next);
        const regions = await K.draw(next.c, { screen: under, overlay: next.overlay, focus: state.focus[under], scale: 1 });
        next.drawn = key;
        next.regions = regions;
        next.box.dataset.drawn = String(JSON.parse(key)[0]);
        // The editor's screen: its parts, for the list beside.
        if (next === current()) onRegions(regions);
        next.under.textContent = next.kind === 'overlay' ? `over the ${screenName(under)}` : '';
        drawn++;
        await yieldNow();
      }
    } finally {
      running = false;
      if (drawn) {
        // For the record: how long the last redraw took, and of how many.
        root.dataset.lastDraw = `${drawn} ${Math.round(performance.now() - started)}`;
      }
    }
    if (again) pass();
  }

  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const t = tiles.find((x) => x.box === e.target);
      if (e.isIntersecting) visible.add(t);
      else visible.delete(t);
    }
    pass();
  }, { root, rootMargin: '120px' });
  for (const t of tiles) io.observe(t.box);

  // Keep the focus on the tile of the editor's state: the console's buttons
  // on a tile can lead to another screen or window.
  function syncFocus() {
    for (const t of tiles) t.box.setAttribute('aria-current', String(follow(t)));
    for (const t of tiles) t.box.setAttribute('aria-label', `${t.name}${t.kind === 'overlay' ? ` over the ${screenName(screenUnder(t))}` : ''}`);
    const t = current();
    if (active && t && t.regions) onRegions(t.regions);
    if (!active || !root.contains(document.activeElement)) return;
    if (t && document.activeElement !== t.box) t.box.focus();
  }

  K.on((what) => {
    if (what === 'theme' || what === 'preview' || what === 'console') version++;
    if (!active) return;
    if (what === 'screen') syncFocus();
    if (what === 'theme' || what === 'preview' || what === 'console' || what === 'screen' || what === 'focus') pass();
  });

  return {
    get active() {
      return active;
    },
    show() {
      active = true;
      root.hidden = false;
      syncFocus();
      pass();
    },
    hide() {
      active = false;
      liftTile(null);
      root.hidden = true;
    },
    // Whether a key event's target is a tile (the console's buttons apply).
    owns: (target) => Boolean(active && target && target.closest && target.closest('.ov-tile') && root.contains(target)),
    focusCurrent() {
      const t = current();
      if (t) t.box.focus();
    },
  };
}
