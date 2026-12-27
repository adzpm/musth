// The guide for getting a console connected: a live checklist from "a
// console and a cable" to "connected", drawn from adb-guide.js (the steps,
// the console's own words, what each transport state means).
//
// - A panel at the right, over the inspector, that does not block the page:
//   the preview, the bar and the left column stay usable beside it, and it
//   stays open while the person goes back and forth between console and
//   page. Esc (with the focus in it) or × closes it and gives the focus back
//   to what opened it.
// - Each step shows what the page knows of it, updated as the console's
//   state changes; while it is open and no console is connected, the page
//   checks every few seconds. When the console connects, the last step
//   ticks, the guide says so and offers Send to console.
// - Opened from the Console menu, the Help panel and a console problem in
//   the messages; offered in place, once, after a Connect that brought no
//   console (offerGuide).
// Nothing here calls anywhere.

import * as K from './ui.js';
import * as G from './adb-guide.js';

const { el, glyph } = K;

const STATE_NAME = { done: 'done', todo: 'to do', wait: 'checking', problem: 'needs attention', off: 'not available here' };
const POLL_MS = 3000;
const linux = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);

let panel = null;
let parts = null;
let opener = null;
let poll = 0;
let wasConnected = false;
let lost = false;
let offer = null;

const context = () => ({
  kind: K.transport.kind,
  available: K.transport.available,
  offText: K.transport.unavailableText,
  status: K.consoleState.status,
  running: K.consoleState.running,
  linux,
  lost,
});

const shown = (e) => Boolean(e && e.isConnected && e.offsetParent);

// Text with the console's words and buttons marked: words as they read on
// the console, buttons as keys.
function inline(items) {
  return items.map((p) => (typeof p === 'string' ? document.createTextNode(p) : p.word ? el('span', 'g-word', p.word) : el('kbd', p.button.length > 2 ? 'g-key g-key-wide' : 'g-key', p.button)));
}

function button(label, cls, run) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', run);
  return b;
}

// The path on the console, one chip per screen, the option and its value
// at the end: big enough to read from across a desk.
function pathChips() {
  const p = el('p', 'g-path');
  p.setAttribute('aria-label', `On the console: ${G.pathText()}`);
  G.ADB_PATH.forEach((c, i) => {
    if (i) {
      const sep = el('span', 'g-sep', '›');
      sep.setAttribute('aria-hidden', 'true');
      p.append(sep);
    }
    const chip = el('span', c.value ? 'g-chip g-chip-option' : 'g-chip');
    chip.setAttribute('aria-hidden', 'true');
    chip.append(el('span', '', c.word));
    if (c.button) chip.append(el('kbd', 'g-key', c.button));
    if (c.value) chip.append(el('span', 'g-chip-value', c.value));
    p.append(chip);
  });
  return p;
}

// A console screen drawn schematically: its title, the rows (the one to
// pick highlighted), a window over it, and the button hints at its foot.
function shot(w) {
  const base = w.under ? G.ADB_WALK.find((x) => x.id === w.under) : w;
  const f = el('div', `g-shot${w.dialog ? ' g-shot-dim' : ''}`);
  f.setAttribute('role', 'img');
  const label = w.dialog
    ? `The console: ${w.dialog.title} over ${base.title}, ${w.pick} chosen`
    : `The console: ${w.title}${w.section ? `, section ${w.section}` : ''}, ${w.pick} highlighted${w.value ? ` showing ${w.value}` : ''}${w.hint ? `, ${w.hint} ${w.hints.find(([k]) => k === w.hint)[1]} at the foot` : ''}`;
  f.setAttribute('aria-label', label);
  const head = el('div', 'g-shot-head', base.title);
  const body = el('div', 'g-shot-body');
  if (base.section) {
    const bar = el('div', 'g-shot-section');
    bar.append(el('span', 'g-shot-arrow', '◀'), el('span', '', base.section), el('span', 'g-shot-arrow', '▶'));
    body.append(bar);
  }
  for (const r of base.rows) {
    const row = el('div', `g-shot-row${!w.dialog && r === w.pick ? ' on' : ''}`);
    row.append(el('span', '', r));
    if (r === base.pick && base.value) row.append(el('span', 'g-shot-value', base.value));
    body.append(row);
  }
  const foot = el('div', 'g-shot-foot');
  for (const [k, what] of base.hints || []) {
    const h = el('span', `g-shot-hint${!w.dialog && k === w.hint ? ' on' : ''}`);
    h.append(el('span', 'g-shot-btn', k), el('span', '', what));
    foot.append(h);
  }
  f.append(head, body, foot);
  if (w.dialog) {
    const d = el('div', 'g-shot-dialog');
    d.append(el('div', 'g-shot-dialog-title', w.dialog.title));
    if (w.dialog.text) d.append(el('div', 'g-shot-dialog-text', w.dialog.text));
    for (const o of w.dialog.options) d.append(el('div', `g-shot-option${o === w.pick ? ' on' : ''}`, o));
    f.append(d);
  }
  return f;
}

// The walk on the console: its short steps in a list (one Tab stop, up and
// down move), and a large picture of the step chosen.
function walk() {
  const wrap = el('div', 'g-walk');
  const pic = el('div', 'g-walk-pic');
  pic.id = 'g-walk-pic';
  const list = el('ol', 'g-walk-list');
  const items = G.ADB_WALK.map((w, i) => {
    const b = el('button', 'g-walk-item');
    b.type = 'button';
    b.setAttribute('aria-controls', pic.id);
    b.append(el('span', 'g-walk-n', String(i + 1)), el('span', 'g-walk-say'));
    b.lastChild.append(...inline(w.say));
    const li = el('li');
    li.append(b);
    list.append(li);
    return b;
  });
  const choose = (i, focus = false) => {
    items.forEach((b, j) => {
      b.setAttribute('aria-current', String(i === j));
      b.tabIndex = i === j ? 0 : -1;
    });
    pic.replaceChildren(shot(G.ADB_WALK[i]));
    if (focus) items[i].focus();
  };
  items.forEach((b, i) => {
    b.addEventListener('click', () => choose(i));
    b.addEventListener('focus', () => choose(i));
  });
  list.addEventListener('keydown', (e) => {
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    const to = { ArrowDown: Math.min(items.length - 1, i + 1), ArrowUp: Math.max(0, i - 1), Home: 0, End: items.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    choose(to, true);
  });
  choose(0);
  wrap.append(pic, list);
  return wrap;
}

function build() {
  panel = el('section', 'guide');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-labelledby', 'guide-title');
  panel.hidden = true;
  const head = el('div', 'guide-head');
  const title = el('h2', '', 'Connect a console');
  title.id = 'guide-title';
  title.tabIndex = -1;
  const via = el('p', 'guide-via');
  const close = button('', 'icon-btn', () => closeGuide());
  close.append(glyph('x-lg'));
  close.setAttribute('aria-label', 'Close the guide');
  const titles = el('div', 'guide-titles');
  titles.append(title, via);
  head.append(titles, close);
  const body = el('div', 'guide-body');
  const live = el('p', 'guide-live');
  live.setAttribute('role', 'status');
  const steps = el('ol', 'g-steps');
  const rows = {};
  const make = (id) => {
    const li = el('li', 'g-step');
    li.dataset.step = id;
    const mark = el('span', 'g-mark');
    mark.setAttribute('aria-hidden', 'true');
    const main = el('div', 'g-step-main');
    const h = el('h3', 'g-step-title');
    const name = el('span', 'g-step-name');
    const st = el('span', 'sr-only g-step-state');
    h.append(name, st);
    const text = el('p', 'g-step-text');
    const extra = el('div', 'g-step-extra');
    const acts = el('div', 'g-actions');
    main.append(h, text, extra, acts);
    li.append(mark, main);
    steps.append(li);
    rows[id] = { li, name, st, text, extra, acts };
    return rows[id];
  };
  const kind = K.transport.kind;
  const ids = [...(kind === 'usb' ? ['browser'] : kind === 'server' ? ['adb'] : []), 'setting', 'cable', 'connect', 'ready'];
  for (const id of ids) make(id);
  // The step on the console: the path at a glance, then the walk.
  const how = el('details', 'g-how');
  how.open = true;
  how.append(el('summary', '', `How, on the console (${G.RELEASE})`), walk());
  rows.setting.extra.append(pathChips(), how);
  // Each step's controls; update() shows the ones that fit its state.
  const act = {
    exportBtn: button('Export .muxthm', 'mini', () => K.exportArchive().catch((e) => K.fail(e))),
    connect: button('Connect…', 'primary', () => K.consoleAction(K.connectConsole)),
    check: button('Check again', 'mini', () => K.checkConsole()),
    checkAdb: button('Check again', 'mini', () => K.checkConsole()),
    send: button('Send to console', 'primary', () => K.consoleAction(K.sendToConsole)),
  };
  if (rows.browser) rows.browser.acts.append(act.exportBtn);
  if (rows.adb) rows.adb.acts.append(act.checkAdb);
  rows.connect.acts.append(act.connect, act.check);
  rows.ready.acts.append(act.send);
  const trouble = el('details', 'g-trouble');
  const tlist = el('ol', 'g-trouble-list');
  trouble.append(el('summary', '', 'It still does not show up'), tlist);
  body.append(live, steps, trouble);
  panel.append(head, body);
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeGuide();
    }
  });
  parts = { via, live, rows, how, act, tlist, trouble, doneBefore: false };
  // After the bar, so Tab reaches it from there.
  document.getElementById('top').after(panel);
}

function update() {
  if (!panel) return;
  const m = G.guideModel(context());
  const { rows, act } = parts;
  parts.via.textContent = K.transport.kind === 'usb' ? 'Over USB, from this browser (WebUSB)' : K.transport.kind === 'server' ? 'Through the local server and adb' : 'Console actions are off on this page';
  for (const s of m.steps) {
    const r = rows[s.id];
    if (!r) continue;
    r.li.dataset.state = s.state;
    r.name.textContent = s.title;
    r.st.textContent = `: ${STATE_NAME[s.state]}`;
    r.text.textContent = s.text;
  }
  const s = K.consoleState.status;
  const connect = m.steps.find((x) => x.id === 'connect');
  const usb = K.transport.kind === 'usb';
  act.connect.hidden = !(usb && K.transport.available && (connect.state === 'todo' || connect.state === 'problem'));
  act.connect.disabled = K.consoleState.running;
  act.check.hidden = !(K.transport.available && (connect.state === 'problem' || connect.state === 'wait'));
  act.check.disabled = K.consoleState.running;
  const adb = m.steps.find((x) => x.id === 'adb');
  act.checkAdb.hidden = !(adb && adb.state === 'problem');
  act.exportBtn.hidden = K.transport.available;
  const installing = s.installing !== null && s.installing !== undefined;
  act.send.hidden = !m.connected;
  act.send.disabled = !m.connected || K.consoleState.running || installing;
  // The walk folds away once the console answers, and opens again if it
  // goes; a person who opened or closed it meanwhile keeps their choice.
  const settingDone = m.steps.find((x) => x.id === 'setting').state === 'done';
  if (settingDone !== parts.doneBefore) {
    parts.how.open = !settingDone;
    parts.doneBefore = settingDone;
  }
  parts.tlist.replaceChildren(...m.trouble.map((t) => {
    const li = el('li', `g-trouble-item${t.likely ? ' likely' : ''}`);
    li.dataset.trouble = t.id;
    const h = el('h4', '', t.title);
    if (t.likely) h.append(el('span', 'g-likely', 'what the page sees now'));
    li.append(h, el('p', '', t.text));
    if (t.code) li.append(el('code', 'g-code', t.code));
    return li;
  }));
}

// Every change of the console's state: the guide follows it, says once
// when the console connects, and the offer goes once there is a console.
function changed() {
  const s = K.consoleState.status;
  const now = Boolean(K.transport.available && s.connected);
  if (now) lost = false;
  else if (wasConnected) lost = true;
  if (panel && !panel.hidden) {
    if (now && !wasConnected) parts.live.textContent = 'Connected. Send to console sends the theme to it.';
    else if (!now && wasConnected) parts.live.textContent = 'The console is no longer connected.';
    update();
  }
  if (now && offer) removeOffer();
  wasConnected = now;
}

function startPoll() {
  clearInterval(poll);
  poll = setInterval(() => {
    if (!K.transport.available || document.hidden || K.consoleState.running || K.consoleState.status.connected) return;
    K.checkConsole();
  }, POLL_MS);
}

// Opens the guide (or brings the focus to it when it is open already).
export function openGuide(from = document.activeElement) {
  removeOffer();
  if (!panel) build();
  if (panel.hidden) {
    opener = from && from !== document.body && !panel.contains(from) ? from : null;
    parts.live.textContent = '';
    panel.hidden = false;
    startPoll();
    if (K.transport.available && !K.consoleState.running && !K.consoleState.status.connected) K.checkConsole();
  }
  update();
  panel.querySelector('#guide-title').focus();
}

export function closeGuide() {
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  clearInterval(poll);
  const to = shown(opener) ? opener : document.querySelector('#top .console-btn');
  opener = null;
  if (to) to.focus();
}

export const guideOpen = () => Boolean(panel && !panel.hidden);

// ---------------------------------------------------------------- the offer

// After a Connect that brought no console (the browser's list cancelled
// or empty), the first time: a small note under the button, not a modal,
// with the way to the guide. Dismissed (or taken), it stays away; the
// guide is always in the Console menu and Help.
export function offerGuide() {
  if (K.state.ui.guideOffer || guideOpen() || offer || K.consoleState.status.connected) return;
  // Under Connect… (or the Console button, when the bar shows Send).
  const anchor = [...document.querySelectorAll('#top .console .primary')].find((b) => shown(b) && b.textContent === 'Connect…') || document.querySelector('#top .console-btn');
  offer = el('section', 'guide-offer');
  offer.setAttribute('role', 'region');
  offer.setAttribute('aria-label', 'Help with connecting');
  const text = el('p', '', 'No console was chosen. If yours was not in the list, the guide shows how to get it there.');
  text.setAttribute('role', 'status');
  const show = button('Show the guide', 'primary', () => {
    K.setUi('guideOffer', true, { now: true });
    openGuide(anchor);
  });
  const no = button('No thanks', 'mini', () => dismissOffer(anchor));
  const btns = el('div', 'g-actions');
  btns.append(show, no);
  offer.append(text, btns);
  offer.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      dismissOffer(anchor);
    }
  });
  document.getElementById('top').after(offer);
  placeOffer(anchor);
  show.focus();
}

function placeOffer(anchor) {
  if (!offer) return;
  const a = shown(anchor) ? anchor : document.querySelector('#top .console-btn');
  const r = a.getBoundingClientRect();
  offer.style.top = `${Math.round(r.bottom + 6)}px`;
  offer.style.left = `${Math.round(Math.max(8, Math.min(innerWidth - offer.offsetWidth - 8, r.right - offer.offsetWidth)))}px`;
  offer.anchor = a;
}

function dismissOffer(anchor) {
  K.setUi('guideOffer', true, { now: true });
  removeOffer();
  const to = shown(anchor) ? anchor : document.querySelector('#top .console-btn');
  if (to) to.focus();
}

function removeOffer() {
  if (offer) offer.remove();
  offer = null;
}

addEventListener('resize', () => offer && placeOffer(offer.anchor));
K.on((what) => what === 'console' && changed());
K.setGuide({ open: openGuide, offer: offerGuide });
