// The builder page: screens, overlays and parts on the left, the preview in
// the middle (zoomable, drawn at the console's 640x480), one inspector on
// the right for the selected part or, with nothing selected, the theme.
import * as K from './ui.js';
import * as Z from './zoom.js';
import * as S from './soundlib.js';
import * as M from './messages.js';
import { createOverview } from './overview.js';
import { counter, count, countingState, setCounting } from './counting.js';
import './guide.js';

const { state, el } = K;
const $ = (id) => document.getElementById(id);
let view = 'screen'; // or 'icons', 'sounds'
// The preview area shows one screen (the editor) or all of them at once.
let mode = 'screen'; // or 'overview'
let overview = null;
const single = () => view === 'screen' && mode === 'screen';
let regions = [];
let hover = null;

// ---------------------------------------------------------------- collapsible sections

// A <details> section whose open state is kept between reloads.
function section(key, title, { open = true, cls = '' } = {}) {
  const d = el('details', cls);
  const k = `${key}:${title}`;
  d.open = state.ui.open[k] ?? open;
  d.append(el('summary', '', title));
  d.addEventListener('toggle', () => K.setUi('open', { ...state.ui.open, [k]: d.open }));
  return d;
}

// ---------------------------------------------------------------- top bar

// The bar in groups, each control saying what it does: the theme (its
// name, undo and redo, and its file actions), finding a setting, the
// console (its state with a menu of its actions, and Send), and the page
// (messages and help).
function buildTop() {
  const top = $('top');
  const find = K.findBox(go, { placeholder: 'Find a setting  (/)' });
  const open = el('button', 'ghost', 'Open…');
  const save = el('button', 'ghost', 'Save');
  const exp = el('button', 'mini', 'Export .muxthm');
  for (const b of [open, save, exp]) b.type = 'button';
  open.title = 'Open a theme file (.json)';
  save.title = 'Save the theme as a file (.json)';
  exp.title = 'Download the theme as a .muxthm archive for the console';
  open.addEventListener('click', K.openJson);
  save.addEventListener('click', K.saveJson);
  exp.addEventListener('click', K.exportArchive);
  const theme = el('div', 'top-group top-theme');
  theme.setAttribute('role', 'group');
  theme.setAttribute('aria-label', 'Theme');
  // While the theme is too large for the browser to keep, a mark stands in
  // the bar, with the way out one click away (a reload would lose it).
  const kept = el('span', 'storage-warn');
  kept.setAttribute('role', 'status');
  const keptText = el('span', 'storage-text', 'Not kept after a reload');
  const keptSave = el('button', 'mini', 'Save to a file');
  keptSave.type = 'button';
  keptSave.addEventListener('click', K.saveJson);
  kept.append(K.glyph('exclamation-triangle'), keptText, keptSave);
  kept.title = 'Browsers keep about 5 MB per site; this theme has larger pictures or a video. It stays here until you reload; save it as a file to keep it.';
  const syncKept = () => (kept.hidden = state.storage !== 'too-big');
  syncKept();
  K.on((what) => what === 'storage' && syncKept());
  theme.append(K.nameField(), K.historyButtons(), kept);
  const files = el('div', 'top-group top-files');
  files.setAttribute('role', 'group');
  files.setAttribute('aria-label', 'Theme file');
  // In a narrow window the three file actions fold into one named menu.
  const fileMenu = el('button', 'menu-btn file-menu-btn');
  fileMenu.type = 'button';
  fileMenu.dataset.popAnchor = '1';
  fileMenu.setAttribute('aria-haspopup', 'true');
  fileMenu.setAttribute('aria-expanded', 'false');
  fileMenu.append(el('span', '', 'File'), K.glyph('chevron-down', 'menu-chevron'));
  fileMenu.addEventListener('click', () => {
    const m = el('div', 'menu');
    m.setAttribute('role', 'menu');
    m.setAttribute('aria-label', 'Theme file');
    for (const [label, title, run] of [['Open…', open.title, K.openJson], ['Save', save.title, K.saveJson], ['Export .muxthm', exp.title, K.exportArchive]]) {
      const b = el('button', 'menu-item', label);
      b.type = 'button';
      b.title = title;
      b.setAttribute('role', 'menuitem');
      b.addEventListener('click', () => {
        K.closePop(true);
        run();
      });
      m.append(b);
    }
    K.menuAt(fileMenu, m);
  });
  files.append(open, save, exp, fileMenu);
  for (const b of [open, save, exp]) K.standIn(b, fileMenu);
  K.standIn(fileMenu, open);
  const page = el('div', 'top-group top-page');
  page.append(K.messagesButton(), helpMenu());
  top.append(el('span', 'brand', 'musth'), theme, el('span', 'top-sep'), files, el('span', 'top-sep'), find, el('span', 'spacer'), K.consoleWidget(), el('span', 'top-sep'), page);
  // The bar fits whatever it holds: measured whenever its width or its
  // contents change (the console's state, the count, the draft mark).
  const refit = () => fitBar(top);
  new ResizeObserver(refit).observe(top);
  // A class or style of a control counts too (its look can change its
  // width); the bar's own classes, which the fit sets, do not.
  new MutationObserver((records) => records.some((r) => r.target !== top) && refit()).observe(top, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
  document.fonts.addEventListener('loadingdone', refit);
  refit();
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.target.closest('input, select, textarea')) {
      e.preventDefault();
      find.focusInput();
    }
  });
}

// The steps by which the bar makes room, in order (style.css): the
// console's short state is cut, the draft mark's words go, the short state
// goes, the file actions fold into File, Send to console becomes Send, the
// gaps and the search field narrow, the brand goes, Messages keeps its bell.
const BAR_STEPS = ['fold-console-cut', 'fold-mark-text', 'fold-console-text', 'fold-files', 'fold-send', 'fold-tight', 'fold-brand', 'fold-bell'];

// Whether every control of the bar is inside it and none is drawn over
// another (the draft mark counts as one control).
function barFits(top) {
  if (top.scrollWidth > top.clientWidth) return false;
  const edge = top.getBoundingClientRect().right - parseFloat(getComputedStyle(top).paddingRight) + 0.5;
  const boxes = [...top.querySelectorAll('button, input, .storage-warn')]
    .filter((e) => e.offsetParent && !e.parentElement.closest('.storage-warn'))
    .map((e) => e.getBoundingClientRect());
  for (const r of boxes) if (r.right > edge) return false;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) return false;
    }
  }
  return true;
}

// From no step up, the fewest steps with which the bar fits, applied
// before the next paint. The same contents at the same width always give
// the same steps, so nothing flickers between two of them.
function fitBar(top) {
  const apply = (n) => BAR_STEPS.forEach((c, i) => top.classList.toggle(c, i < n));
  let n = 0;
  apply(0);
  while (n < BAR_STEPS.length && !barFits(top)) apply(++n);
  if (top.dataset.fold !== String(n)) {
    top.dataset.fold = String(n);
    K.followHidden();
  }
  // An open menu follows its button, which may have moved.
  K.placePop();
}

// What the page offers beyond the theme: its keys, and the classic page.
const KEYS = [
  ['1 – 4', 'Main menu, content list, settings, passcode'],
  ['5', 'Icon library'],
  ['6', 'Sound library'],
  ['Arrows', 'The console\u2019s D-pad on the preview'],
  ['Enter, Backspace, M', 'The console\u2019s A, B and Menu'],
  ['+  −  0', 'Zoom in, out, 100%'],
  ['Space + drag', 'Pan the preview'],
  ['/', 'Find a setting'],
  ['⌘Z  ⇧⌘Z', 'Undo, redo'],
  ['Esc', 'Let go of the part'],
];
// The switch for the anonymous counting (counting.js), with what it counts
// in one sentence; off by itself where the page does not count.
const COUNTING_TEXT = 'Counts, without cookies or anything that tells who you are, that the page was opened, which actions were used (connect, send, export, save, open, a variant, the overview, the guide) and how long it stayed open, on musth\u2019s own server. Never your theme, files or console.';
const COUNTING_OFF = {
  host: 'Nothing is counted here: only the published site, musth.adz.pm, counts.',
  browser: 'Off: this browser asks sites not to track it.',
};
function countingRow() {
  const wrap = el('div', 'help-count');
  const label = el('label', 'help-count-switch');
  const box = el('input');
  box.type = 'checkbox';
  const why = countingState();
  box.checked = why === '';
  box.disabled = why === 'host' || why === 'browser';
  box.addEventListener('change', () => setCounting(box.checked));
  label.append(box, el('span', '', 'Count visits anonymously'));
  const note = el('p', 'help-count-note', COUNTING_OFF[why] ? `${COUNTING_OFF[why]} ${COUNTING_TEXT}` : COUNTING_TEXT);
  note.id = 'help-count-note';
  box.setAttribute('aria-describedby', note.id);
  wrap.append(label, note);
  return wrap;
}

function helpMenu() {
  const b = el('button', 'menu-btn help-btn');
  b.type = 'button';
  b.dataset.popAnchor = '1';
  b.setAttribute('aria-haspopup', 'dialog');
  b.setAttribute('aria-expanded', 'false');
  b.append(K.glyph('question-circle'), el('span', '', 'Help'), K.glyph('chevron-down', 'menu-chevron'));
  b.addEventListener('click', () => {
    // Not a menu: a short panel with the keys (and the classic page's link).
    const m = el('section', 'menu help-menu');
    m.setAttribute('role', 'dialog');
    const head = el('h2', 'menu-head');
    head.id = 'help-keys';
    head.append(K.glyph('keyboard'), el('span', '', 'Keys'));
    m.setAttribute('aria-labelledby', head.id);
    const keys = el('dl', 'keys');
    for (const [k, what] of KEYS) keys.append(el('dt', '', k), el('dd', '', what));
    // The way to a connected console, for anyone who has one at hand.
    const guide = el('button', 'menu-item help-guide', 'How to connect a console');
    guide.type = 'button';
    guide.addEventListener('click', () => {
      K.closePop();
      K.openGuide(b, 'help');
    });
    m.append(head, keys, guide, countingRow());
    // The classic page only works with the local server (and is not in the
    // published image).
    if (K.transport.kind === 'server') {
      const classic = el('a', 'menu-item', 'Open the classic page');
      classic.href = 'classic/';
      m.append(classic);
    }
    K.popoverAt(b, m);
  });
  return b;
}

function go(e) {
  if (e.part) {
    showScreen();
    K.goToPart(e.part);
  } else if (e.overlay) {
    showScreen();
    K.setOverlay(e.overlay);
  } else if (e.screen === 'icons') showIcons();
  else if (e.screen === 'sounds') showSounds();
  else if (e.screen) {
    showScreen();
    K.setScreen(e.screen);
  } else if (e.group) {
    K.setUi('group', e.group);
    K.select(null);
    buildInspector();
  } else if (e.console) K.toast('Console actions are at the top right: Send, and the Console menu for the others.');
  else if (e.zoom) K.toast('Zoom: the buttons above the preview, ⌘ or Ctrl with the wheel, or + − 0.');
}

// ---------------------------------------------------------------- left column

const thumbs = [];
let partsList;
let libBtn;
let sndBtn;

// A row of a side list: a small live picture (or an icon) on the left, the
// name, and the key that opens it, if any.
function sideRow({ name, key, icon, title }) {
  const b = el('button', 'side-row');
  b.type = 'button';
  let c = null;
  if (icon) {
    const box = el('span', 'side-thumb side-icon');
    box.append(K.glyph(icon));
    b.append(box);
  } else {
    c = el('canvas', 'side-thumb');
    c.setAttribute('aria-hidden', 'true');
    b.append(c);
  }
  const text = el('span', 'side-text');
  const label = el('span', 'side-name', name);
  const why = el('span', 'side-why');
  why.hidden = true;
  text.append(label, why);
  b.append(text);
  if (key) {
    // The key is shown; assistive tools get it as the row's shortcut.
    const k = el('kbd', '', key);
    k.title = `Key ${key}`;
    k.setAttribute('aria-hidden', 'true');
    b.setAttribute('aria-keyshortcuts', key);
    b.append(k);
  }
  if (title) b.title = title;
  return { b, c, why };
}

// A side list is one Tab stop (a vertical toolbar with a roving tabindex):
// up, down, Home and End move between its rows, Enter or a click opens one;
// the arrows elsewhere stay the console's buttons. Tab lands on the row
// shown now, or the one last moved to.
function listKeys(list, label) {
  list.setAttribute('role', 'toolbar');
  list.setAttribute('aria-orientation', 'vertical');
  list.setAttribute('aria-label', label);
  const rows = () => [...list.querySelectorAll('.side-row')];
  const rove = (to) => rows().forEach((r) => (r.tabIndex = r === to ? 0 : -1));
  list.rove = () => {
    if (list.contains(document.activeElement)) return;
    const all = rows();
    rove(all.find((r) => r.getAttribute('aria-current') === 'true' || r.getAttribute('aria-pressed') === 'true') || all[0]);
  };
  list.addEventListener('focusin', (e) => e.target.classList.contains('side-row') && rove(e.target));
  list.addEventListener('keydown', (e) => {
    const all = rows();
    const i = all.indexOf(document.activeElement);
    if (i < 0) return;
    const to = { ArrowDown: Math.min(all.length - 1, i + 1), ArrowUp: Math.max(0, i - 1), Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    all[to].focus();
  });
  list.rove();
}

function buildLeft() {
  const left = $('left');
  left.replaceChildren();
  thumbs.length = 0;
  const vs = K.variantSelect();
  const ss = section('left', 'Screens');
  const sg = el('div', 'side-list screens');
  K.SCREENS.forEach(([id, name, key]) => {
    const { b, c } = sideRow({ name, key });
    b.addEventListener('click', () => {
      showScreen();
      K.setScreen(id);
    });
    sg.append(b);
    thumbs.push({ b, c, screen: id, overlay: 'none', kind: 'screen' });
  });
  libBtn = sideRow({ name: 'Icon library', key: '5', icon: 'grid-3x3-gap' }).b;
  libBtn.classList.add('lib-link', 'lib-first');
  libBtn.addEventListener('click', showIcons);
  sndBtn = sideRow({ name: 'Sound library', key: '6', icon: 'music-note-list' }).b;
  sndBtn.classList.add('lib-link');
  sndBtn.addEventListener('click', showSounds);
  sg.append(libBtn, sndBtn);
  listKeys(sg, 'Screens');
  ss.append(sg);
  const os = section('left', 'Over the screen');
  const og = el('div', 'side-list overlays');
  for (const [id, name] of K.OVERLAY_LIST) {
    const { b, c, why } = sideRow({ name });
    b.addEventListener('click', () => {
      if (b.getAttribute('aria-disabled') === 'true') return;
      showScreen();
      const from = state.overlay;
      K.setOverlay(from === id ? 'none' : id);
      S.overlayChanged(from, state.overlay);
    });
    og.append(b);
    thumbs.push({ b, c, why, screen: null, overlay: id, kind: 'overlay', name });
  }
  listKeys(og, 'Over the screen');
  os.append(og);
  const ps = section('left', 'Parts on this screen');
  partsList = el('div', 'parts');
  ps.append(partsList);
  left.append(vs, ss, os, ps);
}

function syncLeft() {
  const screenName = K.SCREENS.find(([s]) => s === state.screen)[1];
  for (const t of thumbs) {
    // A screen row is where the page is; a window row is a switch (a second
    // click hides the window).
    const on = t.kind === 'screen' ? view === 'screen' && state.screen === t.screen : state.overlay === t.overlay;
    t.b.setAttribute(t.kind === 'screen' ? 'aria-current' : 'aria-pressed', String(on));
    if (t.kind === 'overlay') {
      // A window the console never shows over this screen stays in the
      // list, greyed out, with the reason under its name.
      const ok = K.overlayAllowed(t.overlay, state.screen);
      t.b.setAttribute('aria-disabled', String(!ok));
      t.why.hidden = ok;
      t.why.textContent = ok ? '' : `Not over the ${screenName}`;
      t.b.title = ok ? `Show ${t.name} over the screen (click again to hide)` : `${t.name} is not shown over the ${screenName} screen on the console`;
    }
  }
  if (libBtn) libBtn.setAttribute('aria-current', String(view === 'icons'));
  if (sndBtn) sndBtn.setAttribute('aria-current', String(view === 'sounds'));
  for (const l of document.querySelectorAll('#left .side-list')) l.rove?.();
  partsList.replaceChildren(...K.partsOf(regions).map((p) => {
    const b = el('button', '', K.partTitle(p.id));
    b.type = 'button';
    b.setAttribute('aria-current', String(state.part?.id === p.id));
    b.addEventListener('click', () => K.select({ id: p.id, name: p.region.name, group: p.region.group }));
    b.addEventListener('mouseenter', () => {
      hover = { id: p.id };
      drawMarks();
    });
    b.addEventListener('mouseleave', () => {
      hover = null;
      drawMarks();
    });
    return b;
  }));
}

let thumbTimer = 0;
function drawThumbs() {
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(async () => {
    for (const t of thumbs) {
      const under = t.screen || (K.overlayAllowed(t.overlay, state.screen) ? state.screen : K.overlayScreens(t.overlay)[0]);
      await K.draw(t.c, { screen: under, overlay: t.overlay, scale: 0.2 });
    }
  }, 250);
}

// ---------------------------------------------------------------- stage and zoom

let viewC;
let viewport;
let wrap;
let marks;
let zoomOut;
let overlayChip;
let previewNotes;
let z = 1;

function buildStage() {
  const bar = $('stage-bar');
  const minus = el('button', 'icon-btn', '−');
  const plus = el('button', 'icon-btn', '+');
  zoomOut = el('output', 'zoom-value');
  const fit = el('button', 'mini', 'Fit');
  const one = el('button', 'mini', '100%');
  minus.setAttribute('aria-label', 'Zoom out');
  plus.setAttribute('aria-label', 'Zoom in');
  minus.title = 'Zoom out (−)';
  plus.title = 'Zoom in (+)';
  fit.title = 'Fit the preview to the window';
  one.title = 'The console’s own size (0)';
  for (const b of [minus, plus, fit, one]) b.type = 'button';
  minus.addEventListener('click', () => zoomTo(Z.step(z, -1)));
  plus.addEventListener('click', () => zoomTo(Z.step(z, 1)));
  fit.addEventListener('click', () => zoomTo('fit'));
  one.addEventListener('click', () => zoomTo(1));
  const zoomBox = el('div', 'zoom');
  zoomBox.append(minus, zoomOut, plus, fit, one);
  overlayChip = el('span', 'chip-overlay');
  // While the screen shown has notes (what the preview could not draw the
  // console's way), a small mark says so and opens the messages panel.
  previewNotes = el('button', 'mini preview-notes');
  previewNotes.type = 'button';
  previewNotes.dataset.popAnchor = '1';
  previewNotes.hidden = true;
  previewNotes.addEventListener('click', () => K.openMessages());
  // One screen (the editor, the default) or all of them at once.
  const modes = el('div', 'seg view-mode');
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', 'Preview');
  for (const [m, name, tip] of [['screen', 'Screen', 'One screen, to edit'], ['overview', 'Overview', 'Every screen and window of the theme at once']]) {
    const b = el('button', '', name);
    b.type = 'button';
    b.dataset.mode = m;
    b.title = tip;
    b.addEventListener('click', () => setMode(m));
    modes.append(b);
  }
  const hint = el('span', 'dim stage-hint');
  bar.append(modes, zoomBox, overlayChip, previewNotes, el('span', 'spacer'), hint, S.previewSoundButton());
  syncMode = () => {
    for (const b of modes.children) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    zoomBox.hidden = mode !== 'screen';
    overlayChip.classList.toggle('in-overview', mode !== 'screen');
    // The notes are about the one screen shown: not in the overview.
    previewNotes.classList.toggle('in-overview', mode !== 'screen');
    hint.textContent = mode === 'screen'
      ? 'Click a part to inspect it · arrows, Enter, Backspace and M are the console\'s buttons · Esc lets go'
      : 'Arrows, Enter, Backspace and M are the console\'s buttons on the screen with the focus · a click opens it';
  };
  syncMode();
  overview = createOverview($('overview'), {
    open: openInEditor,
    onRegions: (r) => {
      regions = r;
      syncLeft();
    },
  });

  wrap = $('view-wrap');
  viewport = $('viewport');
  viewC = $('view');
  marks = $('marks');
  viewC.width = K.SCREEN.w;
  viewC.height = K.SCREEN.h;
  viewC.addEventListener('mousemove', (e) => {
    if (panning) return;
    const g = regionUnder(e);
    const next = g ? { id: g.id, name: g.name } : null;
    if (JSON.stringify(next) !== JSON.stringify(hover)) {
      hover = next;
      drawMarks();
    }
  });
  viewC.addEventListener('mouseleave', () => {
    hover = null;
    drawMarks();
  });
  viewC.addEventListener('click', (e) => {
    if (dragged || spaceDown) return;
    viewC.focus();
    const g = regionUnder(e);
    K.select(g ? { id: g.id, name: g.name, group: g.group } : null);
  });
  viewport.addEventListener('scroll', drawMarks);
  new ResizeObserver(() => {
    if (state.ui.zoom === 'fit') applyZoom('fit');
    drawMarks();
  }).observe(viewport);
  wireZoomInput();
  $('shot-close').addEventListener('click', () => {
    K.consoleState.shot = null;
    syncShot();
  });
}

let syncMode = () => {};
function setMode(m) {
  if (m === mode) return;
  mode = m;
  syncMode();
  if (mode === 'overview') {
    count('overview-opened');
    $('view-wrap').hidden = true;
    overview.show();
    overview.focusCurrent();
  } else {
    overview.hide();
    $('view-wrap').hidden = false;
    applyZoom(state.ui.zoom);
    redraw();
  }
}

// A tile of the overview, opened in the editor.
function openInEditor(screen, overlay) {
  setMode('screen');
  if (overlay !== 'none') K.setOverlay(overlay);
  else K.setScreen(screen);
  if (state.screen !== screen) K.setScreen(screen);
  viewC.focus();
}

function regionUnder(e) {
  const r = viewC.getBoundingClientRect();
  const p = Z.toBitmap(e.clientX, e.clientY, r, r.width / K.SCREEN.w);
  return Z.hit(regions, p.x, p.y);
}

// The bitmap stays 640x480; only its displayed size changes. At 100% and
// above it is scaled nearest-neighbour (hard pixels); below 100% the
// browser's smooth downscaling is used.
function applyZoom(target, anchor) {
  const mode = target === 'fit' ? 'fit' : Z.clamp(Number(target) || 1);
  const pad = 2 * (24 + 14);
  const next = mode === 'fit' ? Z.fit(viewport.clientWidth - pad, viewport.clientHeight - pad, 640, 480, window.devicePixelRatio || 1) : mode;
  const before = viewC.getBoundingClientRect();
  const z0 = z;
  z = next;
  viewC.style.width = `${Math.round(K.SCREEN.w * z)}px`;
  viewC.style.height = `${Math.round(K.SCREEN.h * z)}px`;
  viewC.classList.toggle('pixelated', z >= 1);
  zoomOut.textContent = Z.percent(z);
  if (anchor) {
    const after = viewC.getBoundingClientRect();
    const s = Z.anchoredScroll({ scrollLeft: viewport.scrollLeft, scrollTop: viewport.scrollTop, before, after, z0, z1: z, clientX: anchor.x, clientY: anchor.y });
    viewport.scrollLeft = s.scrollLeft;
    viewport.scrollTop = s.scrollTop;
  }
  drawMarks();
}

function zoomTo(target, anchor) {
  K.setUi('zoom', target);
  if (!anchor) {
    const r = viewport.getBoundingClientRect();
    anchor = { x: r.left + viewport.clientWidth / 2, y: r.top + viewport.clientHeight / 2 };
  }
  applyZoom(target, anchor);
}

let panning = false;
let spaceDown = false;
let dragged = false;
function wireZoomInput() {
  // ⌘/Ctrl + wheel and trackpad pinch (which arrives as Ctrl + wheel) step
  // through the zoom levels, keeping the point under the pointer.
  let acc = 0;
  viewport.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    acc += e.deltaMode === 1 ? e.deltaY * 20 : e.deltaY;
    if (Math.abs(acc) < 40) return;
    const dir = acc < 0 ? 1 : -1;
    acc = 0;
    zoomTo(Z.step(z, dir), { x: e.clientX, y: e.clientY });
  }, { passive: false });
  // Space + drag or the middle button pans.
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && single() && !e.target.closest('input, select, textarea, button, a, .ov-tile')) {
      if (!spaceDown) {
        spaceDown = true;
        viewport.classList.add('grab');
      }
      e.preventDefault();
    }
  });
  document.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      spaceDown = false;
      viewport.classList.remove('grab');
    }
  });
  viewport.addEventListener('mousedown', (e) => {
    if (!(e.button === 1 || (e.button === 0 && spaceDown))) return;
    e.preventDefault();
    panning = true;
    dragged = false;
    const start = { x: e.clientX, y: e.clientY, l: viewport.scrollLeft, t: viewport.scrollTop };
    viewport.classList.add('grabbing');
    const move = (ev) => {
      if (Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) > 3) dragged = true;
      viewport.scrollLeft = start.l - (ev.clientX - start.x);
      viewport.scrollTop = start.t - (ev.clientY - start.y);
    };
    const up = () => {
      panning = false;
      viewport.classList.remove('grabbing');
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setTimeout(() => (dragged = false), 0);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
  viewport.addEventListener('auxclick', (e) => e.button === 1 && e.preventDefault());
  // + − 0 zoom (not while typing).
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input[type="text"], input[type="search"], select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!single()) return;
    if (e.key === '+' || e.key === '=') zoomTo(Z.step(z, 1));
    else if (e.key === '-' || e.key === '_') zoomTo(Z.step(z, -1));
    else if (e.key === '0') zoomTo(1);
    else return;
    e.preventDefault();
  });
}

// Outlines and the part's name are drawn on a canvas the size of the view
// area in screen pixels, so they stay one line thick at any zoom.
function drawMarks() {
  if (!marks || !single()) return;
  const dpr = window.devicePixelRatio || 1;
  const W = wrap.clientWidth;
  const H = wrap.clientHeight;
  if (marks.width !== Math.round(W * dpr) || marks.height !== Math.round(H * dpr)) {
    marks.width = Math.round(W * dpr);
    marks.height = Math.round(H * dpr);
    marks.style.width = `${W}px`;
    marks.style.height = `${H}px`;
  }
  const ctx = marks.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const w = wrap.getBoundingClientRect();
  const r = viewC.getBoundingClientRect();
  const zz = r.width / K.SCREEN.w;
  const ox = r.left - w.left;
  const oy = r.top - w.top;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, viewport.clientWidth, viewport.clientHeight);
  ctx.clip();
  const find = (p) => p && (regions.find((g) => g.id === p.id && (p.name === undefined || g.name === p.name)) || regions.find((g) => g.id === p.id));
  const box = (g) => ({
    x: Math.round(ox + g.x * zz) + 0.5,
    y: Math.round(oy + g.y * zz) + 0.5,
    w: Math.max(2, Math.round(g.w * zz) - 1),
    h: Math.max(2, Math.round(g.h * zz) - 1),
  });
  const sel = find(state.part);
  if (sel) {
    const b = box(sel);
    ctx.strokeStyle = '#2f5bd3';
    ctx.lineWidth = 2;
    ctx.strokeRect(b.x, b.y, b.w, b.h);
  }
  const hov = find(hover);
  if (hov) {
    const b = box(hov);
    ctx.strokeStyle = '#2f5bd3';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(b.x, b.y, b.w, b.h);
    ctx.setLineDash([]);
    const text = K.partTitle(hov.id);
    ctx.font = '700 12px "UI", system-ui, sans-serif';
    const tw = ctx.measureText(text).width + 12;
    const lx = Math.min(viewport.clientWidth - tw - 2, Math.max(2, b.x));
    const ly = b.y >= 22 ? b.y - 20 : b.y + b.h + 2;
    ctx.fillStyle = '#2f5bd3';
    ctx.beginPath();
    ctx.roundRect(lx, ly, tw, 18, 4);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(text, lx + 6, ly + 13);
  }
  ctx.restore();
}

function syncChip() {
  overlayChip.replaceChildren();
  overlayChip.hidden = state.overlay === 'none';
  if (state.overlay === 'none') return;
  const x = el('button', '', '×');
  x.type = 'button';
  x.setAttribute('aria-label', 'Hide the overlay');
  x.addEventListener('click', () => {
    const from = state.overlay;
    K.setOverlay('none');
    S.overlayChanged(from, 'none');
  });
  overlayChip.append(document.createTextNode(`Over it: ${K.OVERLAYS.find(([i]) => i === state.overlay)[1]}`), x);
}

let drawing = false;
let drawAgain = false;
const notesSaid = new Map(); // note → the screen it was last said for
// Resolved once a draw that starts after the call has finished, or at once
// while the preview is not shown (a library is open): nothing to draw then.
let drawWaiters = [];
const nextDraw = () => new Promise((r) => {
  drawWaiters.push(r);
  drawMain();
});
async function drawMain() {
  if (!single()) {
    const waiting = drawWaiters;
    drawWaiters = [];
    for (const r of waiting) r();
    return;
  }
  if (drawing) {
    drawAgain = true;
    return;
  }
  drawing = true;
  const waiting = drawWaiters;
  drawWaiters = [];
  const started = performance.now();
  let ok = true;
  try {
    regions = await K.draw(viewC, { live: true });
    // What this screen could not draw the console's way, in plain words: a
    // note in the messages panel (not counted: it is about the preview, not
    // a fault of the theme). Each time a screen with a note is shown again,
    // its note comes back to the top with the time and the screen.
    const here = `${state.screen}|${state.overlay}`;
    const n = (regions.notes || []).length;
    previewNotes.hidden = !n;
    previewNotes.replaceChildren(K.glyph('info-circle'), document.createTextNode(n === 1 ? '1 note on this preview' : `${n} notes on this preview`));
    previewNotes.title = (regions.notes || []).join(' ');
    for (const n of regions.notes || []) {
      if (notesSaid.get(n) === here) continue;
      notesSaid.set(n, here);
      const screenName = K.SCREENS.find(([id]) => id === state.screen)[1];
      const over = state.overlay === 'none' ? '' : `${K.OVERLAYS.find(([id]) => id === state.overlay)[1]} over the `;
      M.post('info', n, { about: `Preview: ${over}${screenName}`, key: `note:${n}`, refresh: true });
    }
    // A note whose screen is left may come back with it.
    for (const [n, at] of notesSaid) if (at === here && !(regions.notes || []).includes(n)) notesSaid.delete(n);
    for (const [n, at] of notesSaid) if (at !== here) notesSaid.set(n, '');
  } catch (e) {
    ok = false;
    K.fail(e);
  }
  // The first draw of a restored draft decides whether it is kept (ui.js).
  K.firstDraw(ok, performance.now() - started);
  drawing = false;
  drawMarks();
  syncLeft();
  for (const r of waiting) r();
  if (drawAgain) {
    drawAgain = false;
    drawMain();
  }
}
const redraw = K.frameThrottle(drawMain);

// Keep drawing while something on the preview moves: the moving background,
// a long name scrolling, the counter about to hide.
setInterval(() => {
  if (!single() || document.hidden) return;
  const t = state.theme;
  const m = t.wallpaper.motion;
  const moving = K.motionOn(t) && (m.scope === 'all' || state.screen === 'main') && state.preview.playMotion;
  const since = performance.now() - state.lastMove;
  const counter = state.screen === 'content' && t.list.counterHide > 0 && since < t.list.counterHide * 1000 + 200;
  if (moving || regions.animating || counter) redraw();
}, 50);

function showIcons() {
  view = 'icons';
  K.select(null);
  $('view-wrap').hidden = true;
  overview.hide();
  $('stage-bar').hidden = true;
  $('sounds').hidden = true;
  const lib = $('library');
  if (!lib.children.length) lib.append(K.iconLibrary());
  lib.hidden = false;
  K.syncControls();
  syncLeft();
}

// The sound library, with the theme's Sounds section open beside it.
function showSounds() {
  view = 'sounds';
  K.select(null);
  K.setUi('group', 'Sounds');
  buildInspector();
  $('view-wrap').hidden = true;
  overview.hide();
  $('stage-bar').hidden = true;
  $('library').hidden = true;
  const lib = $('sounds');
  if (!lib.children.length) lib.append(S.soundLibrary());
  lib.hidden = false;
  K.syncControls();
  syncLeft();
}
S.hooks.openLibrary = showSounds;

function showScreen() {
  if (view === 'screen') return;
  view = 'screen';
  $('library').hidden = true;
  $('sounds').hidden = true;
  $('stage-bar').hidden = false;
  if (mode === 'overview') {
    overview.show();
    return;
  }
  $('view-wrap').hidden = false;
  applyZoom(state.ui.zoom);
  redraw();
}

function syncShot() {
  const s = K.consoleState.shot;
  $('shot').hidden = !s;
  if (s) {
    $('shot-img').src = s.url;
    $('shot-caption').textContent = s.caption;
  }
}

// ---------------------------------------------------------------- inspector

function buildInspector() {
  const box = $('inspector');
  box.replaceChildren();
  const head = el('div', 'insp-head');
  const body = el('div', 'insp-body');
  box.append(head, body);
  const part = state.part;
  const sec = part && K.partSections(part);
  if (sec) {
    const reset = el('button', 'mini', 'Reset');
    reset.title = `Put this part back as in ${state.baseName}`;
    reset.addEventListener('click', () => K.resetPart(part));
    const close = el('button', 'icon-btn', '×');
    close.setAttribute('aria-label', 'Close the part and show the theme settings');
    close.addEventListener('click', () => K.select(null));
    head.append(el('h2', '', sec.title));
    if (sec.note) head.append(K.noteMark(sec.note));
    head.append(reset, close);
    for (const [title, rows, note] of [['Colour', sec.colour], ['Shape', sec.shape], ['Text', sec.text, sec.textNote]]) {
      if (!rows.length && !note) continue;
      const d = section('insp', title, { cls: 'insp-sec' });
      if (note) d.querySelector('summary').append(K.noteMark(note));
      d.append(...rows);
      if (!rows.length) d.append(el('div', 'dim', 'Nothing to set here in 2606.0.'));
      body.append(d);
    }
    K.syncControls();
    return;
  }
  head.append(el('h2', '', 'Theme'), el('span', 'dim', 'Select a part to inspect it'));
  const groups = [...K.themeGroups(), { title: 'Scheme files', rows: () => [K.schemeView()] }];
  for (const g of groups) {
    const d = el('details', 'insp-sec');
    d.open = g.title === state.ui.group;
    d.append(el('summary', '', g.title));
    let filled = false;
    const fill = () => {
      if (filled) return;
      filled = true;
      d.append(...g.rows());
      K.syncControls();
    };
    if (d.open) fill();
    d.addEventListener('toggle', () => {
      if (d.open) {
        fill();
        K.setUi('group', g.title);
      }
    });
    body.append(d);
  }
  K.syncControls();
}

// ---------------------------------------------------------------- wiring

let lastPart = null;
K.on((what) => {
  if (what === 'select' || what === 'screen') {
    if (what === 'screen' && view !== 'screen') showScreen();
    const key = JSON.stringify(state.part);
    if (key !== lastPart || what === 'screen') {
      lastPart = key;
      buildInspector();
    }
    syncChip();
  }
  if (what === 'console') {
    syncShot();
    return;
  }
  redraw();
  if (what === 'theme' || what === 'screen' || what === 'preview') drawThumbs();
  if (what === 'select' || what === 'screen') drawMarks();
});

K.wireKeys({
  onEscape: () => {
    if (view !== 'screen') showScreen();
    else K.select(null);
  },
  onIcons: showIcons,
  // The page moves the focus only where the console would (soundlib.js).
  onArrows: (e) => view === 'screen' && (e.target === viewC || e.target === document.body || overview.owns(e.target)) && S.arrowMoves(e.key),
});

// The console's buttons in the preview: the D-pad (the arrows, which the
// page also uses to move the focus), A, B and Menu (Enter, Backspace, M).
// Each plays what the console would play (soundlib.js); 6 opens the sound
// library.
const BUTTONS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'a', Backspace: 'b', m: 'menu', M: 'menu' };
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === '6') {
    showSounds();
    return;
  }
  const button = BUTTONS[e.key];
  if (!button || view !== 'screen' || !(e.target === viewC || e.target === document.body || overview.owns(e.target))) return;
  if (!e.key.startsWith('Arrow')) e.preventDefault();
  S.press(button);
});

// The loading screen's line (index.html), while the editor is not usable.
const bootStep = (text) => {
  const e = document.getElementById('boot-step');
  if (e) e.textContent = text;
};

(async () => {
  bootStep('Building the editor…');
  K.restore();
  // Pictures of the kept draft that cannot be decoded are dropped, with a
  // note; its own font is asked about; a draft that froze the page last time
  // is offered as a file instead.
  K.checkRestoredPictures().catch((e) => K.fail(e));
  K.offerDraft().catch((e) => K.fail(e));
  buildTop();
  buildStage();
  buildLeft();
  buildInspector();
  syncChip();
  applyZoom(state.ui.zoom);
  redraw();
  K.checkConsole();
  bootStep('Loading the nine variants…');
  try {
    await K.loadVariants();
  } catch (e) {
    // Without them the editor cannot start from anything: the loading
    // screen says so and offers a reload.
    globalThis.musthBootFailed?.(`The variants could not be loaded (${(e && e.message) || e}).`);
    throw e;
  }
  buildLeft();
  buildInspector();
  drawThumbs();
  bootStep('Loading fonts…');
  await document.fonts.ready;
  bootStep('Drawing the first frame…');
  await nextDraw();
  // Usable: the variants are in, the fonts loaded and the first frame drawn.
  // Being usable wins over an earlier failure report (a stray error while
  // loading that did not stop it): that report becomes a message.
  const root = document.documentElement;
  if (root.dataset.editor === 'failed') M.post('error', `While loading: ${document.getElementById('boot-why')?.textContent || 'an error'}`, { about: 'Page' });
  root.dataset.editor = 'ready';
  // The page view, now that the editor is there (counting.js: only from
  // the published site, and not when the browser or the person says no).
  counter.view();
})();
