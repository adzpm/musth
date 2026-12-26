// The overview: every screen and every window over the screen of the
// current theme at once, each a live frame of the exact engine (ui.js
// draw, the same frames as the preview's), scaled down to fit.
//
// - The tile under the pointer, or with the keyboard focus, grows to the
//   console's own size (640×480 CSS pixels, less only when the area is
//   smaller) above its neighbours, by a transform, so nothing moves. The
//   grown picture lets the pointer through: what is under the pointer is
//   always the tile whose own place it is, the one that grows and opens.
// - The tiles drift a little (a slow transform, run by the browser's
//   compositor), except the one under the pointer and those out of view;
//   they come to rest half a minute after the last move of the pointer or
//   key, and at once when the window is in the background, so an overview
//   left open costs next to nothing.
//   With reduced motion they keep still.
// - It is a simulation: the console's buttons (the arrows, Enter,
//   Backspace, M) on a tile make it the editor's current screen (and
//   window) and then do what they do in the editor, by the same rules
//   (soundlib.js). When they lead to another screen or window, the focus
//   moves to that tile. The overview is one Tab stop; Page Down and Page Up
//   (Home, End) move the focus between tiles, which changes nothing in the
//   editor until a console key or a click.
// - A click opens that screen in the editor.
// - Edits redraw the tiles: at most once each per frame, within a budget per
//   frame, the editor's own tile first, then the one grown, then the others
//   in view; the others when they come into view.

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

// Tiles at rest after this long without a move of the pointer or a key.
const CALM_MS = 30000;
// The time a pass of drawing may take in one frame.
const FRAME_BUDGET_MS = 8;
const CONSOLE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Backspace', 'm', 'M']);

export function createOverview(root, { open, onRegions = () => {} }) {
  const tiles = overviewTiles();
  const grids = el('div', 'ov-body');
  // Said once, for the whole overview.
  const hint = el('p', 'ov-hint', 'Every screen of the theme at once. Page Down and Page Up move between the screens; the arrows, Enter, Backspace and M are the console\u2019s buttons on the screen with the focus; a click opens a screen in the editor.');
  hint.id = 'ov-hint';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Overview');
  root.setAttribute('aria-describedby', hint.id);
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
  let hovered = null;
  const visible = new Set();

  for (const [i, t] of tiles.entries()) {
    const box = el('div', `ov-tile ov-${t.kind}`);
    box.tabIndex = -1;
    // A screen that acts: a click opens it, the console's keys work on it.
    box.setAttribute('role', 'button');
    box.setAttribute('aria-roledescription', 'screen');
    box.dataset.key = t.key;
    box.dataset.draws = '0';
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
    // The tile's own place takes the pointer (the picture lets it through).
    box.addEventListener('pointerenter', () => {
      hovered = t;
      liftTile(t);
    });
    box.addEventListener('pointerleave', () => {
      if (hovered === t) hovered = null;
      // Down again, unless it has the keyboard focus; the tile that has it
      // comes up again.
      if (lifted === t) liftTile(keyboardTile());
    });
    box.addEventListener('focus', () => {
      rove(t);
      // Lifted by keyboard focus (not by the focus a click or the page
      // leaves).
      if (box.matches(':focus-visible')) liftTile(t);
    });
    box.addEventListener('blur', () => {
      if (lifted === t && hovered !== t) liftTile(null);
    });
    box.addEventListener('click', () => open(screenUnder(t), t.overlay));
  }
  const keyboardTile = () => tiles.find((x) => x.box === document.activeElement && x.box.matches(':focus-visible')) || null;
  // One Tab stop: the tile last moved to, or the editor's own.
  function rove(to) {
    for (const t of tiles) t.box.tabIndex = t === to ? 0 : -1;
  }

  // The tile the editor's state is on now.
  const current = () => tiles.find((t) => (state.overlay === 'none' ? t.kind === 'screen' && t.screen === state.screen : t.overlay === state.overlay));
  // Whether the tile is the editor's state already.
  const follow = (t) => current() === t;
  // A tile made the editor's screen (and window).
  function choose(t) {
    if (t.kind === 'screen') K.setScreen(t.screen);
    else K.setOverlay(t.overlay);
  }

  // Keys on a tile: Page Down, Page Up, Home and End move the focus between
  // tiles (keys the console does not have, so its own stay its own); a
  // console key on a tile that is not the editor's screen makes it so first,
  // then does what it does there (app.js).
  root.addEventListener('keydown', (e) => {
    const t = tiles.find((x) => x.box === e.target);
    if (!t || e.metaKey || e.ctrlKey || e.altKey) return;
    const i = tiles.indexOf(t);
    const to = { PageDown: i + 1, PageUp: i - 1, Home: 0, End: tiles.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      tiles[Math.max(0, Math.min(tiles.length - 1, to))].box.focus();
      return;
    }
    if (CONSOLE_KEYS.has(e.key) && !follow(t)) choose(t);
  }, true);

  // The grown tile goes from its own place to a place inside the area, at
  // 640×480 (or the area, if smaller), and is placed again when the area
  // scrolls.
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
  root.addEventListener('scroll', () => {
    if (!lifted) return;
    // At once, without the transition, so it does not trail the scroll.
    const t = lifted;
    t.lift.style.transition = 'none';
    liftTile(t);
    // Taken as it is now, before the transition comes back.
    void getComputedStyle(t.lift).transform;
    requestAnimationFrame(() => t.lift.style.removeProperty('transition'));
  }, { passive: true });

  // The drift runs while someone is there: it comes to rest after CALM_MS
  // without a move of the pointer or a key, and while the window is in the
  // background (a hidden tab runs no animation at all).
  let calmTimer = 0;
  function stir() {
    clearTimeout(calmTimer);
    root.classList.remove('ov-calm');
    calmTimer = setTimeout(() => root.classList.add('ov-calm'), CALM_MS);
  }
  root.addEventListener('pointermove', stir, { passive: true });
  root.addEventListener('keydown', stir);
  addEventListener('blur', () => {
    clearTimeout(calmTimer);
    root.classList.add('ov-calm');
  });
  addEventListener('focus', () => active && stir());

  // ------------------------------------------------------------ drawing

  const want = (t) => JSON.stringify([version, screenUnder(t), t.overlay, state.focus[screenUnder(t)], state.gridStart[screenUnder(t)] ?? null]);
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  let running = false;
  let dirty = false;
  const frames = [];
  root.drawFrames = frames;
  async function draw1(t) {
    const key = want(t);
    const under = screenUnder(t);
    const regions = await K.draw(t.c, { screen: under, overlay: t.overlay, focus: state.focus[under], scale: 1 });
    t.drawn = key;
    t.regions = regions;
    t.box.dataset.drawn = String(JSON.parse(key)[0]);
    t.box.dataset.draws = String(Number(t.box.dataset.draws) + 1);
    // The editor's screen: its parts, for the list beside.
    if (t === current()) onRegions(regions);
    t.under.textContent = t.kind === 'overlay' ? `over the ${screenName(under)}` : '';
  }
  // Each frame: the tiles whose picture is out of date, each at most once,
  // the editor's own first (its parts are listed beside), then the grown
  // one, then the others in view, until the frame's budget is spent.
  async function pass() {
    dirty = true;
    if (running) return;
    running = true;
    try {
      while (active && dirty) {
        dirty = false;
        await frame();
        const started = performance.now();
        const done = new Set();
        let first = 0;
        for (;;) {
          const order = [current(), lifted, ...tiles.filter((t) => visible.has(t))].filter(Boolean);
          const next = order.find((t) => !done.has(t) && t.drawn !== want(t));
          if (!next) break;
          done.add(next);
          await draw1(next);
          if (done.size === 1) first = performance.now() - started;
          if (performance.now() - started > FRAME_BUDGET_MS) {
            dirty = true;
            break;
          }
        }
        if (done.size) {
          root.dataset.lastDraw = `${done.size} ${Math.round(performance.now() - started)}`;
          // The last frames' work, for the record: tiles drawn, and how long
          // the first took.
          frames.push({ n: done.size, first });
          if (frames.length > 200) frames.shift();
        }
      }
    } finally {
      running = false;
    }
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
  // Only the tiles in sight drift.
  const sight = new IntersectionObserver((entries) => {
    for (const e of entries) e.target.classList.toggle('ov-away', !e.isIntersecting);
  }, { root });
  for (const t of tiles) sight.observe(t.box);

  // Keep the focus on the tile of the editor's state: the console's buttons
  // on a tile can lead to another screen or window.
  function syncFocus() {
    for (const t of tiles) t.box.setAttribute('aria-current', String(follow(t)));
    for (const t of tiles) t.box.setAttribute('aria-label', `${t.name}${t.kind === 'overlay' ? ` over the ${screenName(screenUnder(t))}` : ''}`);
    const t = current();
    if (active && t && t.regions) onRegions(t.regions);
    if (!root.contains(document.activeElement)) {
      if (t) rove(t);
      return;
    }
    if (!active) return;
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
      stir();
      pass();
    },
    hide() {
      active = false;
      hovered = null;
      liftTile(null);
      clearTimeout(calmTimer);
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
