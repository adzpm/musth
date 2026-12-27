// The guide for getting a console connected: a live checklist from "a
// console and a cable" to "connected", drawn from adb-guide.js (the steps,
// the console's own words, what each transport state means).
//
// - A window of its own in the middle of the page, over the editor, which
//   is dimmed behind it and out of reach (inert) while it is open: the
//   focus stays inside, Esc or × closes it and gives the focus back to what
//   opened it. Everything the person needs is in it: Connect… where the
//   console is chosen, Send to console at the end.
// - The checklist on the left; on the right the console's screen, drawn
//   large, for the step of the walk on the console chosen in the list, with
//   that step in large words under it; the path on the console in chips
//   across the top.
// - Each step shows what the page knows of it, updated as the console's
//   state changes; while it is open and no console is connected, the page
//   checks every few seconds. When the console connects, the last step
//   ticks, the guide says so and offers Send to console. A send started
//   there closes the guide: the send reports in the editor as every send
//   does (its toasts, the console's screen captured after it, Messages).
// - Opened from the Console menu, the Help panel and a console problem in
//   the messages; offered in place, once, after a Connect that brought no
//   console (offerGuide).
// Nothing here calls anywhere.

import * as K from './ui.js';
import * as G from './adb-guide.js';
import { count } from './counting.js';

const { el, glyph } = K;

const STATE_NAME = { done: 'done', todo: 'to do', wait: 'checking', problem: 'needs attention', off: 'not available here' };
const POLL_MS = 3000;
const linux = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);

let back = null;
let panel = null;
// The control in the window that had the focus last, and one to give it
// back to once it can take it again.
let lastIn = null;
let giveBack = null;
let parts = null;
let inerted = [];
let opener = null;
let poll = 0;
let wasConnected = false;
// The console went away since it was connected: unplugged (WebUSB: the
// browser's disconnect event; the page letting go of it or forgetting it
// is not that), or no longer seen by adb (local server).
let lost = false;
let unplugged = false;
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
  // Read out as one line of words; the chips are what the eye reads.
  p.append(el('span', 'sr-only', `On the console: ${G.pathText()}`));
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
// down move) in the checklist, and the screen of the step chosen drawn
// large beside it, with that step in large words and Previous and Next.
function walk() {
  const pic = el('div', 'g-walk-pic');
  pic.id = 'g-walk-pic';
  const where = el('p', 'g-walk-where');
  const say = el('p', 'g-walk-big');
  say.setAttribute('aria-hidden', 'true');
  const prev = button('Previous', 'mini', () => choose(current - 1));
  const next = button('Next', 'mini', () => choose(current + 1));
  prev.setAttribute('aria-label', 'Previous step on the console');
  next.setAttribute('aria-label', 'Next step on the console');
  const nav = el('div', 'g-walk-nav');
  nav.append(where, prev, next);
  const side = el('div', 'g-walk-side');
  side.append(pic, nav, say);
  const list = el('ol', 'g-walk-list');
  let current = 0;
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
  function choose(i, focus = false) {
    current = Math.max(0, Math.min(items.length - 1, i));
    items.forEach((b, j) => {
      b.setAttribute('aria-current', String(current === j));
      b.tabIndex = current === j ? 0 : -1;
    });
    const w = G.ADB_WALK[current];
    pic.replaceChildren(shot(w));
    where.textContent = `On the console, step ${current + 1} of ${items.length}`;
    say.replaceChildren(...inline(w.say));
    // A button that turns off under the focus (Next at the last step)
    // hands the focus to the other one, so it does not fall to the page.
    const had = document.activeElement;
    prev.disabled = current === 0;
    next.disabled = current === items.length - 1;
    if (had === next && next.disabled) prev.focus();
    else if (had === prev && prev.disabled) next.focus();
    if (focus) items[current].focus();
  }
  items.forEach((b, i) => {
    b.addEventListener('click', () => choose(i));
    b.addEventListener('focus', () => choose(i));
  });
  list.addEventListener('keydown', (e) => {
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    choose(to, true);
  });
  choose(0);
  return { list, side };
}

function build() {
  back = el('div', 'guide-back');
  back.hidden = true;
  panel = el('section', 'guide');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'guide-title');
  // Focusable itself, so a click on its text or its drawn screen keeps the
  // focus in the window instead of dropping it to the page; a press on the
  // dimmed page around it moves the focus nowhere.
  panel.tabIndex = -1;
  back.addEventListener('mousedown', (e) => e.target === back && e.preventDefault());
  panel.addEventListener('focusin', (e) => {
    lastIn = e.target;
    if (e.target !== panel && e.target.id !== 'guide-title') giveBack = null;
  });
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
  // The path on the console, across the top.
  const path = el('div', 'guide-path');
  path.append(pathChips());
  const body = el('div', 'guide-body');
  const main = el('div', 'guide-list');
  const live = el('p', 'guide-live');
  live.setAttribute('role', 'status');
  const steps = el('ol', 'g-steps');
  const rows = {};
  const make = (id) => {
    const li = el('li', 'g-step');
    li.dataset.step = id;
    const mark = el('span', 'g-mark');
    mark.setAttribute('aria-hidden', 'true');
    const box = el('div', 'g-step-main');
    const h = el('h3', 'g-step-title');
    const name = el('span', 'g-step-name');
    const st = el('span', 'sr-only g-step-state');
    h.append(name, st);
    const text = el('p', 'g-step-text');
    const extra = el('div', 'g-step-extra');
    const acts = el('div', 'g-actions');
    box.append(h, text, extra, acts);
    li.append(mark, box);
    steps.append(li);
    rows[id] = { li, name, st, text, extra, acts };
    return rows[id];
  };
  const kind = K.transport.kind;
  const ids = [...(kind === 'usb' ? ['browser'] : kind === 'server' ? ['adb'] : []), 'setting', 'cable', 'connect', 'ready'];
  for (const id of ids) make(id);
  // The step on the console: its walk, folded away once the console answers.
  const { list, side } = walk();
  const how = el('details', 'g-how');
  how.open = true;
  how.append(el('summary', '', `How, on the console (${G.RELEASE})`), list);
  rows.setting.extra.append(how);
  // Each step's controls; update() shows the ones that fit its state.
  // Connect… opens the browser's list from this click (requestDevice is
  // the first thing it does), so the list counts it as the person's own.
  const act = {
    exportBtn: button('Export .muxthm', 'mini', () => K.exportArchive()),
    connect: button('Connect…', 'primary', () => K.consoleAction(K.connectConsole)),
    check: button('Check again', 'mini', () => K.checkConsole()),
    checkAdb: button('Check again', 'mini', () => K.checkConsole()),
    send: button('Send to console', 'primary', () => {
      closeGuide();
      K.consoleAction(K.sendToConsole);
    }),
  };
  if (rows.browser) rows.browser.acts.append(act.exportBtn);
  if (rows.adb) rows.adb.acts.append(act.checkAdb);
  rows.connect.acts.append(act.connect, act.check);
  const trouble = el('details', 'g-trouble');
  const tlist = el('ol', 'g-trouble-list');
  trouble.append(el('summary', '', 'It still does not show up'), tlist);
  // Connected: the window says that one thing, and what to do next; the
  // walk on the console steps aside (one click brings it back).
  const done = el('div', 'g-done');
  const doneTitle = el('h3', 'g-done-title', 'Connected');
  const doneText = el('p', 'g-done-text');
  const doneMore = el('p', 'g-done-more', 'Capture, put back and remove are in the Console menu.');
  const walkBack = button('Show the steps on the console', 'mini', () => {
    parts.walkShown = true;
    update();
  });
  const doneActs = el('div', 'g-actions');
  doneActs.append(act.send);
  done.append(doneTitle, doneText, doneActs, doneMore, walkBack);
  main.append(live, steps);
  const aside = el('div', 'guide-side');
  aside.append(done, side, trouble);
  body.append(main, aside);
  panel.append(head, path, body);
  back.append(panel);
  // The focus stays in the window; the page's own keys wait.
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeGuide();
    } else if (e.key === 'Tab') {
      const all = focusables();
      if (!all.length) return;
      const first = all[0];
      const last = all[all.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === panel || !all.includes(at))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || !panel.contains(at))) {
        e.preventDefault();
        first.focus();
      }
      e.stopPropagation();
    } else e.stopPropagation();
  });
  parts = { via, live, rows, how, act, tlist, trouble, doneBefore: false, done, doneText, walkBack, walkShown: false };
  document.body.append(back);
}

// While the window is open no key reaches the editor behind it, wherever
// the focus is: should it be outside the window (it should not be), a key
// is stopped there, Esc closes the window and any other key brings the
// focus back into it. A question the page asks over the window (askDialog)
// keeps its own keys. (askDialog holds its keys the same way.)
document.addEventListener('keydown', (e) => {
  if (!guideOpen() || back.contains(e.target) || document.querySelector('.modal-back')) return;
  e.stopPropagation();
  // The browser's own shortcuts (find, reload, print, its zoom) go through;
  // the editor's (undo, redo) do not.
  if ((e.metaKey || e.ctrlKey) && !/^[zy]$/i.test(e.key)) {
    panel.querySelector('#guide-title').focus();
    return;
  }
  e.preventDefault();
  if (e.key === 'Escape') closeGuide();
  else if (e.key === 'Tab') (focusables()[0] || panel).focus();
  else panel.querySelector('#guide-title').focus();
}, true);

// What Tab goes through in the window, in order.
function focusables() {
  return [...panel.querySelectorAll('button, summary, a[href], [tabindex]:not([tabindex="-1"])')].filter((e) => !e.disabled && e.tabIndex >= 0 && e.getClientRects().length);
}

// While the window is open the rest of the page is out of reach: every
// other part of the body is inert, except a question the page asks over
// it and its toasts, which come after and stay above.
function setInert(on) {
  if (on) {
    inerted = [...document.body.children].filter((e) => e !== back && !e.inert && !e.classList.contains('toast') && !e.classList.contains('modal-back'));
    for (const e of inerted) e.inert = true;
  } else {
    for (const e of inerted) e.inert = false;
    inerted = [];
  }
}

function update() {
  if (!panel || back.hidden) return;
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
  // Connected: the window leads with that (the path and the drawn walk
  // step aside until asked for).
  if (!m.connected) parts.walkShown = false;
  panel.classList.toggle('g-connected', m.connected && !parts.walkShown);
  parts.done.hidden = !m.connected;
  parts.walkBack.hidden = parts.walkShown;
  parts.doneText.textContent = m.steps.find((x) => x.id === 'ready').text;
  // A control that had the focus and is gone or off now (Connect… while
  // the console is checked, or once connected) leaves it in the window: on
  // Send when there is one, else the title; and when that control comes
  // back (the check over), the focus goes back to it.
  if (!document.querySelector('.modal-back')) {
    const at = document.activeElement;
    const usable = (e) => Boolean(e && e !== panel && panel.contains(e) && e.getClientRects().length && !e.disabled);
    const resting = at === panel || (at && at.id === 'guide-title');
    if (m.connected && !parts.wasConnected && (resting || !usable(at)) && usable(act.send)) {
      // Just connected: the next thing to do is Send.
      act.send.focus();
      giveBack = null;
    } else if (giveBack && usable(giveBack) && resting) {
      giveBack.focus();
      giveBack = null;
    } else if (!at || at === document.body || !back.contains(at) || (!resting && !usable(at))) {
      if (lastIn && lastIn !== panel && lastIn.id !== 'guide-title' && !usable(lastIn)) giveBack = lastIn;
      (usable(act.send) ? act.send : panel.querySelector('#guide-title')).focus();
    }
  }
  parts.wasConnected = m.connected;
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
  if (now) lost = unplugged = false;
  else if (wasConnected) lost = K.transport.kind === 'usb' ? unplugged : true;
  if (guideOpen()) {
    if (now && !wasConnected) parts.live.textContent = 'Connected. Send to console sends the theme to it.';
    else if (!now && wasConnected) parts.live.textContent = 'The console is no longer connected.';
    update();
  }
  if (now && offer) removeOffer();
  wasConnected = now;
}

// The guide's own check, every few seconds while it is open: only while
// no console is connected, nothing else runs on the cable, and the tab is
// in view.
export const wouldCheck = () => guideOpen() && K.transport.available && !document.hidden && !K.consoleState.running && !K.consoleState.status.connected;
export const guideChecking = () => poll !== 0;

function startPoll() {
  clearInterval(poll);
  poll = setInterval(() => wouldCheck() && K.checkConsole(), POLL_MS);
}

function stopPoll() {
  clearInterval(poll);
  poll = 0;
}

// Opens the guide (or brings the focus to it when it is open already).
// source: where it was opened from, as the counting has it.
export function openGuide(from = document.activeElement, source = '') {
  removeOffer();
  K.closePop();
  if (!panel) build();
  if (back.hidden) {
    count('guide-opened', { from: source });
    opener = from && from !== document.body && !back.contains(from) ? from : null;
    parts.live.textContent = '';
    setInert(true);
    back.hidden = false;
    startPoll();
    if (K.transport.available && !K.consoleState.running && !K.consoleState.status.connected) K.checkConsole();
  }
  update();
  panel.querySelector('#guide-title').focus();
}

export function closeGuide() {
  if (!guideOpen()) return;
  back.hidden = true;
  setInert(false);
  stopPoll();
  const to = shown(opener) ? opener : document.querySelector('#top .console-btn');
  opener = null;
  if (to) to.focus();
}

export const guideOpen = () => Boolean(back && !back.hidden);

// ---------------------------------------------------------------- the offer

// After a Connect that brought no console (the browser's list cancelled
// or empty): a small note under the button, not a modal, with the way to
// the guide. It leaves the focus where it is (the next Enter is still the
// person's own) and is announced through a live region that is already in
// the page. Shown at most once per page load; it goes by itself with the
// next click elsewhere (another Connect included), Esc, the guide opening
// or a console connecting, and then may be offered again on a later visit.
// Answered ("Show the guide", "No thanks", or Esc inside it), it never
// comes back; the guide is always in the Console menu and Help.
const OFFER_TEXT = 'No console was chosen. If yours was not in the list, the guide shows how to get it there.';
const said = el('p', 'sr-only');
said.setAttribute('role', 'status');
said.setAttribute('aria-live', 'polite');
document.body.append(said);
let offeredNow = false;

export function offerGuide() {
  if (K.state.ui.guideOffer || offeredNow || guideOpen() || offer || K.consoleState.status.connected) return;
  offeredNow = true;
  // Under Connect… (or the Console button, when the bar shows Send).
  const anchor = [...document.querySelectorAll('#top .console .primary')].find((b) => shown(b) && b.textContent === 'Connect…') || document.querySelector('#top .console-btn');
  offer = el('section', 'guide-offer');
  offer.setAttribute('role', 'region');
  offer.setAttribute('aria-label', 'Help with connecting');
  const text = el('p', '', OFFER_TEXT);
  text.id = 'guide-offer-text';
  const show = button('Show the guide', 'primary', () => {
    K.setUi('guideOffer', true, { now: true });
    openGuide(anchor, 'offer');
  });
  const no = button('No thanks', 'mini', () => dismissOffer(anchor));
  for (const b of [show, no]) b.setAttribute('aria-describedby', text.id);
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
  said.textContent = `${OFFER_TEXT} The guide is under the Connect button, and in the Console menu.`;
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
  const inside = offer && offer.contains(document.activeElement);
  removeOffer();
  const to = shown(anchor) ? anchor : document.querySelector('#top .console-btn');
  if (inside && to) to.focus();
}

function removeOffer() {
  if (offer) offer.remove();
  offer = null;
  said.textContent = '';
}

// The next click anywhere else, or Esc outside it, takes the offer away
// unanswered.
document.addEventListener('click', (e) => offer && !offer.contains(e.target) && removeOffer(), true);
document.addEventListener('keydown', (e) => e.key === 'Escape' && offer && !offer.contains(e.target) && removeOffer());

addEventListener('resize', () => offer && placeOffer(offer.anchor));
if (K.transport.kind === 'usb' && K.transport.available && navigator.usb) {
  navigator.usb.addEventListener('disconnect', (e) => {
    if (wasConnected && !(K.transport.forgotByPage && K.transport.forgotByPage(e.device))) unplugged = true;
  });
}
K.on((what) => what === 'console' && changed());
K.setGuide({
  open: openGuide,
  offer: offerGuide,
  // A question the page asked over the window has closed: the focus goes
  // back into the window, not to the page.
  refocus: () => guideOpen() && !back.contains(document.activeElement) && panel.querySelector('#guide-title').focus(),
});
