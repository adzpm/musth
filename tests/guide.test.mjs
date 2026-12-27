// The guide to connecting a console (web/adb-guide.js, web/guide.js): what
// each step says for every transport and console state, the README held
// to the one declared place of the steps and the console's words, and the
// page used as a person uses it (tests/page-driver.mjs: real clicks and
// keys in headless Chrome, waits on conditions on the page, never on a
// clock). Each page test has its own server, browser and temporary
// profile; WebUSB is a stand-in in the page whose consoles play adbd's
// side (tests/page-usb.mjs), the local server's answers come from the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPage } from './page-driver.mjs';
import * as G from '../web/adb-guide.js';
import { STATE_TEXT } from '../web/console.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const T = { timeout: 240000 };
const QUICK = { timeout: 30000 };

// A page for one test, closed when it ends; without a Chromium-based
// browser the page tests skip, except in CI. Every test ends with no page
// error, console error or CSP violation, unless it makes one on purpose
// (problems: true; a connected local server's further requests, which the
// test does not answer, are logged as failed).
async function page(t, opts = {}) {
  let p;
  try {
    p = await openPage(opts);
  } catch (e) {
    if (!process.env.CI && /no Chromium/.test(e.message)) {
      t.skip(e.message);
      return null;
    }
    throw e;
  }
  t.after(async () => {
    const seen = p.problems();
    await p.close();
    if (!opts.problems) assert.deepEqual(seen, [], 'the page logged no error');
  });
  return p;
}

const states = (m) => Object.fromEntries(m.steps.map((s) => [s.id, s.state]));
const text = (m, id) => m.steps.find((s) => s.id === id).text;
const likely = (m) => m.trouble.filter((t) => t.likely).map((t) => t.id);
const usb = (state, more = {}) => G.guideModel({ kind: 'usb', available: true, status: { state, connected: state === 'ok', active: 'Stock', ...more }, ...more.ctx });
const server = (state, more = {}) => G.guideModel({ kind: 'server', available: true, status: { state, connected: state === 'ok', active: 'Stock', ...more }, ...more.ctx });

// ---------------------------------------------------------------- the steps, without a page

test('WebUSB: every console state gives each step its state and words', QUICK, () => {
  assert.deepEqual(states(usb('checking')), { browser: 'done', setting: 'todo', cable: 'todo', connect: 'wait', ready: 'todo' });
  assert.deepEqual(states(usb('no-device-chosen')), { browser: 'done', setting: 'todo', cable: 'todo', connect: 'todo', ready: 'todo' });
  assert.match(text(usb('no-device-chosen'), 'connect'), /Press Connect… and choose the console in the browser’s list\. .*board name in capitals, such as RG35XX-H/);
  for (const st of ['claimed', 'other-tab', 'auth', 'stalled', 'several', 'no-interface']) {
    const m = usb(st);
    assert.equal(states(m).connect, 'problem', st);
    assert.equal(states(m).ready, 'todo', st);
  }
  assert.match(text(usb('claimed'), 'connect'), /adb kill-server/);
  assert.deepEqual(likely(usb('claimed')), ['holder']);
  assert.deepEqual(likely(usb('claimed', { ctx: { linux: true } })), ['linux', 'holder'], 'on Linux a refused open may be the permission');
  assert.deepEqual(likely(usb('other-tab')), ['holder']);
  assert.match(text(usb('auth'), 'connect'), /python3 server\.py/);
  // A device without ADB: the setting is what is wrong.
  assert.equal(states(usb('no-interface')).setting, 'problem');
  assert.deepEqual(likely(usb('no-interface')), ['setting']);
  assert.equal(states(usb('error', { message: 'something odd' })).connect, 'problem');
  assert.match(text(usb('error', { message: 'something odd' }), 'connect'), /something odd/);
  // Connected: every step done, the last one says what it shows.
  assert.deepEqual(states(usb('ok')), { browser: 'done', setting: 'done', cable: 'done', connect: 'done', ready: 'done' });
  assert.match(text(usb('ok'), 'ready'), /shows Stock\. Send to console sends the theme/);
  assert.match(text(usb('busy', { connected: true }), 'ready'), /Busy with the last action/);
  assert.match(text(usb('ok', { installing: 12 }), 'ready'), /install is still running/);
  // Lost: a console connected before and not now.
  assert.match(text(usb('no-device-chosen', { ctx: { lost: true } }), 'connect'), /no longer connected\. Plug it in again/);
});

test('WebUSB missing: sending is not possible in this browser, Export works everywhere', QUICK, () => {
  const m = G.guideModel({ kind: 'usb', available: false, status: { state: 'none', connected: false } });
  assert.deepEqual(states(m), { browser: 'problem', setting: 'todo', cable: 'todo', connect: 'off', ready: 'off' });
  assert.match(text(m, 'browser'), /Sending is not possible in this browser/);
  assert.match(text(m, 'browser'), /Export \.muxthm works in any browser/);
  assert.deepEqual(likely(m), ['browser']);
});

test('local server: adb found or not, waiting for the console, its problems, connected', QUICK, () => {
  assert.deepEqual(states(server('checking')), { adb: 'wait', setting: 'todo', cable: 'todo', connect: 'wait', ready: 'todo' });
  assert.deepEqual(states(server('no-adb')), { adb: 'problem', setting: 'todo', cable: 'todo', connect: 'off', ready: 'todo' });
  assert.match(text(server('no-adb'), 'adb'), /platform-tools.*MUSTH_ADB/);
  assert.equal(states(server('server')).adb, 'problem');
  assert.deepEqual(states(server('no-device')), { adb: 'done', setting: 'todo', cable: 'todo', connect: 'wait', ready: 'todo' });
  assert.match(text(server('no-device'), 'connect'), /Waiting for adb to see the console/);
  for (const st of ['several', 'unauthorized', 'offline', 'error']) assert.equal(states(server(st)).connect, 'problem', st);
  assert.deepEqual(states(server('ok')), { adb: 'done', setting: 'done', cable: 'done', connect: 'done', ready: 'done' });
  assert.match(text(server('no-device', { ctx: { lost: true } }), 'connect'), /no longer sees the console/);
  // The local server has no WebUSB to lack and no other program to blame.
  assert.deepEqual(server('claimed').trouble.map((t) => t.id), ['cable', 'setting']);
});

test('console actions off: the steps on the console stay, the rest cannot happen here', QUICK, () => {
  const m = G.guideModel({ kind: 'off', available: false, offText: 'Console actions are switched off on this preview server.', status: { state: 'none', connected: false } });
  assert.deepEqual(states(m), { setting: 'todo', cable: 'todo', connect: 'off', ready: 'off' });
  assert.equal(text(m, 'connect'), 'Console actions are switched off on this preview server.');
});

test('every state a transport reports has words in every step, and the causes keep their order', QUICK, () => {
  const all = [...Object.keys(STATE_TEXT), 'checking', 'ok', 'none'];
  const known = new Set(['done', 'todo', 'wait', 'problem', 'off']);
  for (const kind of ['usb', 'server', 'off']) {
    for (const state of all) {
      for (const linux of [false, true]) {
        const m = G.guideModel({ kind, available: kind !== 'off', status: { state, connected: state === 'ok' }, linux });
        for (const s of m.steps) {
          assert.ok(known.has(s.state), `${kind} ${state} ${s.id}: ${s.state}`);
          assert.ok(s.title && s.text, `${kind} ${state} ${s.id} has words`);
        }
        const order = m.trouble.map((t) => t.id);
        const want = ['cable', 'setting', 'linux', 'holder', 'browser'].filter((id) => order.includes(id));
        assert.deepEqual(order, want, 'in the order they happen');
        assert.equal(order.includes('linux'), linux);
      }
    }
  }
});

// ---------------------------------------------------------------- one declared place

// The words a walk entry puts in front of the person, as the console
// shows them.
const walkWords = () => G.ADB_WALK.flatMap((w) => w.say.filter((p) => p.word).map((p) => p.word));

test('the README carries the path and every word of the walk from web/adb-guide.js', QUICK, async () => {
  const readme = await readFile(join(root, 'README.md'), 'utf8');
  const start = readme.slice(readme.indexOf('\n## Start'), readme.indexOf('\n## The preview'));
  assert.ok(start.includes(`In short: ${G.pathText()}.`), `the path in Start: ${G.pathText()}`);
  assert.ok(start.includes(G.RELEASE), 'the release the words are from');
  for (const w of walkWords()) assert.ok(start.includes(w), `"${w}" in Start`);
  for (const c of G.ADB_PATH) assert.ok(start.includes(c.word), `"${c.word}" in Start`);
  for (const v of G.USB_FUNCTION_VALUES) assert.ok(start.includes(v), `the value "${v}" in Start`);
  assert.ok(start.includes(G.UDEV_RULE), 'the udev rule');
  assert.ok(start.includes(`${G.DEVICE_NAME.vendorId}:${G.DEVICE_NAME.productId}`) && start.includes(G.DEVICE_NAME.example) && start.includes(G.DEVICE_NAME.manufacturer), 'the console as the browser lists it');
  // The walk in the README is numbered in the order of the guide's walk.
  const at = (w) => start.indexOf(`**${w}**`);
  const firsts = ['Configuration', 'General', 'Warning', 'Storage', 'Unsaved Changes'].map(at);
  assert.ok(firsts.every((i) => i > 0), String(firsts));
  assert.deepEqual([...firsts].sort((a, b) => a - b), firsts, 'the README walks in the guide\u2019s order');
  // The page's own words for a device without ADB name the same option.
  const last = G.ADB_PATH[G.ADB_PATH.length - 1];
  assert.ok(STATE_TEXT['no-interface'].includes(`set ${last.word} to ${last.value}`), STATE_TEXT['no-interface']);
  // The path chips and the walk are built from the same entries.
  assert.equal(G.ADB_WALK.find((w) => w.pick === last.word).value, last.value);
  for (const c of G.ADB_PATH.filter((x) => !x.value)) assert.ok(G.ADB_WALK.some((w) => w.title === c.word || w.pick === c.word || w.section === c.word), c.word);
});

// ---------------------------------------------------------------- the page

const guideOpen = 'Boolean(document.querySelector(".guide-back")) && !document.querySelector(".guide-back").hidden';
const guideClosed = 'document.querySelector(".guide-back").hidden';
const stepState = (id) => `document.querySelector('.g-step[data-step="${id}"]').dataset.state`;
const stepText = (id) => `document.querySelector('.g-step[data-step="${id}"] .g-step-text').textContent`;
const shownBtn = (step, label) => `[...document.querySelectorAll('.g-step[data-step="${step}"] .g-actions button')].find((b) => b.textContent === ${JSON.stringify(label)} && b.offsetParent)`;

test('opened from the Console menu (its first item without a console) and from Help; Esc gives the focus back', T, async (t) => {
  const p = await page(t, { console: 'usb' });
  if (!p) return;
  await p.js('document.querySelector("#top .console-btn").focus()');
  await p.key('Enter');
  await p.soon('Boolean(document.querySelector(".pop [role=menu]"))', 'the Console menu');
  assert.equal(await p.js('document.activeElement.textContent'), 'How to connect a console…');
  await p.key('Enter');
  await p.soon(guideOpen, 'the guide open');
  assert.equal(await p.js('Boolean(document.querySelector(".pop"))'), false, 'the menu closed');
  assert.equal(await p.js('document.activeElement.id'), 'guide-title', 'the focus on the guide\u2019s title');
  assert.equal(await p.js('document.querySelector(".guide").getAttribute("role")'), 'dialog');
  assert.equal(await p.js('document.querySelector(".guide").getAttribute("aria-modal")'), 'true');
  // The editor behind is out of reach while it is open, and back after.
  assert.deepEqual(await p.js('["top", "left", "stage", "inspector"].map((id) => document.getElementById(id).inert)'), [true, true, true, true]);
  assert.equal(await p.js('document.getElementById(document.querySelector(".guide").getAttribute("aria-labelledby")).textContent'), 'Connect a console');
  assert.match(await p.js('document.querySelector(".guide-via").textContent'), /WebUSB/);
  await p.key('Escape');
  await p.soon(guideClosed, 'closed');
  assert.equal(await p.js('document.activeElement === document.querySelector("#top .console-btn")'), true);
  assert.deepEqual(await p.js('["top", "left", "stage", "inspector"].map((id) => document.getElementById(id).inert)'), [false, false, false, false]);
  // Help: the guide is a row of the panel.
  await p.click('#top .help-btn');
  await p.soon('Boolean(document.querySelector(".pop .help-guide"))', 'Help with the guide');
  await p.click('.pop .help-guide');
  await p.soon(guideOpen, 'the guide open from Help');
  assert.equal(await p.js('Boolean(document.querySelector(".pop"))'), false);
  // × closes it too.
  await p.click('.guide-head .icon-btn');
  await p.soon(guideClosed, 'closed by ×');
  assert.equal(await p.js('document.activeElement === document.querySelector("#top .help-btn")'), true);
});

test('a console problem in the messages offers the guide; with console actions off the Console note does', T, async (t) => {
  const p = await page(t, { console: 'server', api: { '/api/console': { state: 'no-adb', connected: false } }, problems: true });
  if (!p) return;
  await p.soon('document.querySelector("#top .messages-btn .count").textContent === "1"', 'the problem counted');
  await p.click('#top .messages-btn');
  await p.soon('Boolean(document.querySelector(".messages .msg-error button"))', 'the message with its action');
  assert.equal(await p.js('document.querySelector(".messages .msg-error button").textContent'), 'How to connect');
  await p.click('.messages .msg-error button');
  await p.soon(guideOpen, 'the guide open from the message');
  assert.equal(await p.js('Boolean(document.querySelector(".pop"))'), false, 'the messages closed');
  assert.equal(await p.js(stepState('adb')), 'problem');
  assert.match(await p.js(stepText('adb')), /platform-tools/);
  assert.match(await p.js('document.querySelector(".guide-via").textContent'), /local server/);
  const q = await page(t);
  if (!q) return;
  await q.click('#top .console-btn');
  await q.soon('Boolean(document.querySelector(".pop [role=dialog] .menu-guide"))', 'the note with the guide');
  await q.click('.pop .menu-guide');
  await q.soon(guideOpen, 'the guide open');
  assert.equal(await q.js(stepState('connect')), 'off');
  assert.match(await q.js(stepText('connect')), /switched off on this preview server/);
  assert.equal(await q.js('document.querySelectorAll(".g-step[data-step=browser], .g-step[data-step=adb]").length'), 0);
});

test('WebUSB: the steps follow the console, held by adb, connected (Send is offered), then lost', T, async (t) => {
  const p = await page(t, { console: 'usb', webusb: 'fake' });
  if (!p) return;
  await p.click('#top .console-btn');
  await p.soon('Boolean(document.querySelector(".pop .menu-guide"))', 'the Console menu');
  await p.click('.pop .menu-guide');
  await p.soon(guideOpen, 'the guide open');
  await p.waitFor(`${stepState('connect')} === "todo"`, 'not chosen yet');
  assert.equal(await p.js(stepState('browser')), 'done');
  assert.equal(await p.js(stepState('setting')), 'todo');
  assert.equal(await p.js(stepState('ready')), 'todo');
  // The path on the console: one chip per screen, the option and its value.
  assert.deepEqual(await p.js('[...document.querySelectorAll(".g-path .g-chip")].map((c) => [...c.children].map((e) => e.textContent).join("|"))'),
    G.ADB_PATH.map((c) => [c.word, c.button, c.value].filter(Boolean).join('|')));
  assert.equal(await p.js('document.querySelector(".g-path").getAttribute("aria-label")'), `On the console: ${G.pathText()}`);
  // Held by the desktop adb: what to do, and the cause marked.
  await p.js('window.__usb.choose = "busy"');
  await p.click(shownBtn('connect', 'Connect…'));
  await p.waitFor(`${stepState('connect')} === "problem"`, 'held by adb');
  assert.match(await p.js(stepText('connect')), /adb kill-server/);
  assert.equal(await p.js(`Boolean(${shownBtn('connect', 'Check again')})`), true);
  // (On Linux a refused open may also be the permission, marked too.)
  assert.ok((await p.js('[...document.querySelectorAll(".g-trouble-item.likely")].map((e) => e.dataset.trouble)')).includes('holder'));
  // A console that answers: every step ticks, the guide says so, Send.
  await p.js('window.__usb.choose = "console"');
  await p.click(shownBtn('connect', 'Connect…'));
  await p.waitFor(`${stepState('ready')} === "done"`, 'connected');
  assert.deepEqual(await p.js('[...document.querySelectorAll(".g-step")].map((s) => s.dataset.state)'), ['done', 'done', 'done', 'done', 'done']);
  assert.match(await p.js('document.querySelector(".guide-live").textContent'), /^Connected\./);
  assert.match(await p.js(stepText('ready')), /shows Stock/);
  await p.soon(`Boolean(${shownBtn('ready', 'Send to console')}) && !${shownBtn('ready', 'Send to console')}.disabled`, 'Send offered');
  assert.equal(await p.js('document.querySelector(".g-how").open'), false, 'the walk folded away');
  assert.equal(await p.js('document.querySelector(".g-step[data-step=ready] .g-step-state").textContent'), ': done');
  // The cable pulled: the guide says so and asks for Connect again.
  await p.js('window.__usb.unplug()');
  await p.waitFor(`${stepState('ready')} === "todo"`, 'lost');
  assert.equal(await p.js('document.querySelector(".guide-live").textContent'), 'The console is no longer connected.');
  assert.match(await p.js(stepText('connect')), /no longer connected\. Plug it in again/);
  assert.equal(await p.js('document.querySelector(".g-how").open'), true, 'the walk back');
});

test('without WebUSB: the guide says sending is not possible here and offers Export', T, async (t) => {
  const p = await page(t, { console: 'usb', webusb: 'none' });
  if (!p) return;
  assert.equal(await p.js('document.querySelector("#top .console-text").textContent'), 'off');
  await p.click('#top .console-btn');
  await p.soon('Boolean(document.querySelector(".pop [role=dialog] .menu-guide"))', 'the note with the guide');
  await p.click('.pop .menu-guide');
  await p.soon(guideOpen, 'the guide open');
  assert.equal(await p.js(stepState('browser')), 'problem');
  assert.match(await p.js(stepText('browser')), /Sending is not possible in this browser.*Export \.muxthm works in any browser/);
  assert.equal(await p.js(`Boolean(${shownBtn('browser', 'Export .muxthm')})`), true);
  assert.equal(await p.js(stepState('connect')), 'off');
  assert.equal(await p.js(`Boolean(${shownBtn('connect', 'Connect…')})`), false, 'no Connect where it cannot work');
  assert.equal(await p.js('document.querySelector(".g-trouble-item.likely").dataset.trouble'), 'browser');
});

test('local server: adb missing, then found and waiting, a problem, and a console that connects while the guide is open', T, async (t) => {
  let status = { state: 'no-adb', connected: false };
  const p = await page(t, { console: 'server', api: { '/api/console': () => status }, problems: true });
  if (!p) return;
  await p.click('#top .help-btn');
  await p.soon('Boolean(document.querySelector(".pop .help-guide"))', 'Help');
  await p.click('.pop .help-guide');
  await p.soon(guideOpen, 'the guide open');
  await p.waitFor(`${stepState('adb')} === "problem"`, 'adb not found');
  assert.equal(await p.js(stepState('connect')), 'off');
  status = { state: 'no-device', adb: true, connected: false };
  await p.click(shownBtn('adb', 'Check again'));
  await p.waitFor(`${stepState('adb')} === "done" && ${stepState('connect')} === "wait"`, 'adb found, waiting for the console');
  assert.match(await p.js(stepText('connect')), /Waiting for adb to see the console/);
  status = { state: 'unauthorized', adb: true, connected: false };
  await p.click(shownBtn('connect', 'Check again'));
  await p.waitFor(`${stepState('connect')} === "problem"`, 'not authorised');
  assert.match(await p.js(stepText('connect')), /not authorised/);
  // Connected by itself: the page checks while the guide is open.
  status = { state: 'ok', connected: true, adb: true, serial: 'X1', link: 1, active: 'Stock', font: '1', glyphOverrides: {}, settings: {}, installing: null, lastInstall: null };
  await p.waitFor(`${stepState('ready')} === "done"`, 'connected without a click');
  assert.match(await p.js('document.querySelector(".guide-live").textContent'), /^Connected\./);
  assert.equal(await p.js(`Boolean(${shownBtn('ready', 'Send to console')})`), true);
});

test('after a Connect that brought no console the guide is offered once; dismissed, it does not come back', T, async (t) => {
  const p = await page(t, { console: 'usb', webusb: 'fake' });
  if (!p) return;
  const connect = '[...document.querySelectorAll("#top .console .primary")].find((b) => b.textContent === "Connect…" && b.offsetParent)';
  await p.soon(`Boolean(${connect})`, 'Connect in the bar');
  await p.click(connect);
  await p.soon('Boolean(document.querySelector(".guide-offer"))', 'the offer');
  assert.equal(await p.js('window.__usb.requests'), 1);
  assert.equal(await p.js('document.activeElement.textContent'), 'Show the guide', 'the focus on the offer');
  assert.equal(await p.js(guideOpen), false, 'the guide itself is not forced open');
  // In place: under the Connect button, inside the window, not a modal.
  const [o, c] = [await p.box('.guide-offer'), await p.box(connect)];
  assert.ok(o.y >= c.y + c.h && o.x >= 0 && o.x + o.w <= 1500, JSON.stringify({ o, c }));
  assert.equal(await p.js('document.querySelector(".guide-offer").closest("[aria-modal=true]")'), null);
  await p.key('Escape');
  await p.soon('!document.querySelector(".guide-offer")', 'dismissed');
  assert.equal(await p.js(`document.activeElement === ${connect}`), true, 'the focus back on Connect');
  assert.equal(await p.state('K.state.ui.guideOffer'), true);
  // Again: no offer.
  await p.click(connect);
  await p.waitFor('window.__usb.requests === 2', 'the list opened again');
  await p.waitFor('(async () => { const K = await import("/ui.js"); return !K.consoleState.running; })()', 'the Connect done');
  assert.equal(await p.js('Boolean(document.querySelector(".guide-offer"))'), false);
  // And not after a reload either.
  await p.js('window.__before = true');
  await p.b.send('Page.reload');
  await p.waitFor('!window.__before && document.documentElement.dataset.editor === "ready"', 'the page reloaded');
  await p.soon(`Boolean(${connect})`, 'Connect in the bar');
  await p.click(connect);
  await p.waitFor('window.__usb && window.__usb.requests === 1', 'the list opened after the reload');
  await p.waitFor('(async () => { const K = await import("/ui.js"); return !K.consoleState.running; })()', 'the Connect done');
  assert.equal(await p.js('Boolean(document.querySelector(".guide-offer"))'), false);
});

test('taking the offer opens the guide in place of it', T, async (t) => {
  const p = await page(t, { console: 'usb', webusb: 'fake' });
  if (!p) return;
  const connect = '[...document.querySelectorAll("#top .console .primary")].find((b) => b.textContent === "Connect…" && b.offsetParent)';
  await p.soon(`Boolean(${connect})`, 'Connect in the bar');
  await p.click(connect);
  await p.soon('Boolean(document.querySelector(".guide-offer"))', 'the offer');
  await p.key('Enter');
  await p.soon(guideOpen, 'the guide open');
  assert.equal(await p.js('Boolean(document.querySelector(".guide-offer"))'), false);
  assert.equal(await p.js('document.activeElement.id'), 'guide-title');
  assert.equal(await p.state('K.state.ui.guideOffer'), true, 'taken: not offered again');
});

test('by keyboard: the walk with the arrows and its large picture, the focus kept inside, the page behind out of reach', T, async (t) => {
  const p = await page(t, { console: 'usb' });
  if (!p) return;
  await p.js('document.querySelector("#top .console-btn").focus()');
  await p.key('Enter');
  await p.soon('Boolean(document.querySelector(".pop [role=menu]"))', 'the menu');
  await p.key('Enter');
  await p.soon(guideOpen, 'the guide open');
  // Tab: the close button, the walk's fold, then the walk (one stop).
  await p.key('Tab');
  assert.equal(await p.js('document.activeElement.getAttribute("aria-label")'), 'Close the guide');
  await p.key('Tab');
  assert.equal(await p.js('document.activeElement.textContent'), `How, on the console (${G.RELEASE})`);
  await p.key('Tab');
  assert.equal(await p.js('document.activeElement.className'), 'g-walk-item');
  const picture = () => p.js('document.querySelector(".g-walk-pic .g-shot").getAttribute("aria-label")');
  const big = () => p.js('document.querySelector(".g-walk-big").textContent');
  assert.match(await picture(), /Main Menu, Configuration highlighted/);
  assert.equal(await p.js('document.querySelector(".g-walk-where").textContent'), 'On the console, step 1 of 5');
  await p.key('ArrowDown');
  assert.match(await p.js('document.activeElement.textContent'), /^2Move to General/);
  assert.match(await picture(), /Configuration, General highlighted, X Advanced at the foot/);
  assert.match(await big(), /^Move to General but do not open it\. Press X/);
  assert.equal(await p.js('document.querySelector(".g-shot-hint.on").textContent'), 'XAdvanced');
  await p.key('ArrowDown');
  assert.match(await picture(), /Warning over Configuration, I Understand chosen/);
  assert.equal(await p.js('document.querySelector(".g-shot-option.on").textContent'), 'I Understand');
  await p.key('End');
  assert.match(await picture(), /Unsaved Changes over Advanced, Save chosen/);
  assert.equal(await p.js('document.querySelector(".g-walk-nav button[aria-label=\'Next step on the console\']").disabled'), true, 'no Next after the last');
  await p.key('ArrowUp');
  assert.match(await picture(), /Advanced, section Storage, USB Function highlighted showing Android Debug Bridge/);
  assert.deepEqual(await p.js('[...document.querySelectorAll(".g-shot-row")].map((r) => r.textContent)'), ['Secondary Partition', 'External Partition', 'USB FunctionAndroid Debug Bridge']);
  // The drawn screen is large: wider than half the window, its type too.
  const shot = await p.box('.g-walk-pic .g-shot');
  assert.ok(shot.w >= 480, `the screen is ${shot.w} px wide`);
  assert.ok(await p.js('parseFloat(getComputedStyle(document.querySelector(".g-shot-row")).fontSize)') >= 16);
  // The arrows in the walk stay its own: the preview's focus does not move.
  assert.equal(await p.state('K.state.focus.main'), 0);
  // One Tab stop: Tab leaves the walk, to Connect…, then Previous (Next),
  // the causes, and round to the close button: the focus stays inside.
  await p.key('Tab');
  assert.equal(await p.js('document.activeElement.textContent'), 'Connect…');
  await p.key('Tab');
  assert.equal(await p.js('document.activeElement.textContent'), 'Previous');
  await p.key('Tab');
  assert.equal(await p.js('document.activeElement.textContent'), 'Next');
  await p.key('Enter');
  assert.match(await picture(), /Unsaved Changes over Advanced/, 'Next moves the picture on');
  await p.key('Tab');
  assert.equal(await p.js('document.activeElement.textContent'), 'It still does not show up');
  await p.key('Tab');
  assert.equal(await p.js('document.activeElement.getAttribute("aria-label")'), 'Close the guide', 'Tab goes round inside');
  await p.key('Tab', { shift: true });
  assert.equal(await p.js('document.activeElement.textContent'), 'It still does not show up', 'and back');
  // The page's own keys wait: 3 does not change the screen behind.
  await p.key('3');
  assert.equal(await p.state('K.state.screen'), 'main');
  // A click on the dimmed page behind reaches nothing there.
  await p.clickAt(150, 300);
  assert.equal(await p.state('K.state.screen'), 'main');
  assert.equal(await p.js(guideOpen), true);
  // Esc closes it and gives the focus back.
  await p.js('document.querySelector(".g-walk-item[aria-current=true]").focus()');
  await p.key('Escape');
  await p.soon(guideClosed, 'closed');
  assert.equal(await p.js('document.activeElement === document.querySelector("#top .console-btn")'), true);
});

test('the window fits 1280×800 without scrolling; at 1000 px and in a short window it scrolls inside itself, the page never', T, async (t) => {
  const measure = `(() => {
    const g = document.querySelector('.guide').getBoundingClientRect();
    const body = document.querySelector('.guide-body');
    const out = [...document.querySelectorAll('.guide *')].filter((e) => e.getClientRects().length).map((e) => ({ e, r: e.getBoundingClientRect() }))
      .filter(({ r }) => r.width && (r.left < g.left - 0.5 || r.right > g.right + 0.5)).map(({ e }) => e.className || e.localName);
    const path = document.querySelector('.g-path');
    return { left: g.left, right: g.right, top: g.top, bottom: g.bottom, mid: (g.left + g.right) / 2, down: body.scrollHeight - body.clientHeight, over: body.scrollWidth - body.clientWidth, out,
      pathLines: Math.round(path.getBoundingClientRect().height / document.querySelector('.g-chip').getBoundingClientRect().height),
      page: document.scrollingElement.scrollHeight - innerHeight, pageScroll: document.scrollingElement.scrollTop };
  })()`;
  for (const [w, h, fits] of [[1280, 800, true], [1000, 760, false], [1000, 600, false]]) {
    const p = await page(t, { console: 'usb', width: w, height: h });
    if (!p) return;
    await p.click('#top .help-btn');
    await p.soon('Boolean(document.querySelector(".pop .help-guide"))', 'Help');
    await p.click('.pop .help-guide');
    await p.soon(guideOpen, 'the guide open');
    const m = await p.js(measure);
    const what = `${w}×${h} ${JSON.stringify(m)}`;
    assert.ok(m.left >= 0 && m.right <= w && m.top >= 0 && m.bottom <= h, what);
    assert.ok(Math.abs(m.mid - w / 2) <= 1, `centred: ${what}`);
    assert.equal(m.over, 0, `nothing runs out sideways: ${what}`);
    assert.deepEqual(m.out, [], what);
    assert.equal(m.pathLines, 1, `the path in one line: ${what}`);
    assert.ok(m.page <= 0, `the page behind does not scroll: ${what}`);
    if (fits) assert.equal(m.down, 0, `no scrolling: ${what}`);
    else if (h === 600) {
      assert.ok(m.down > 0, `it scrolls inside itself: ${what}`);
      // The wheel over the window scrolls the window, not the page.
      const b = await p.box('.g-steps');
      await p.b.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: b.cx, y: b.cy, deltaX: 0, deltaY: 400 });
      await p.waitFor('document.querySelector(".guide-body").scrollTop > 0', 'the window scrolled');
      assert.equal(await p.js('document.scrollingElement.scrollTop'), 0);
    }
  }
});

test('a narrow window: the offer fits under Connect…, Show the guide opens the window, the bar keeps every control', T, async (t) => {
  const p = await page(t, { console: 'usb', webusb: 'fake', width: 1000, height: 760 });
  if (!p) return;
  const connect = '[...document.querySelectorAll("#top .console .primary")].find((b) => b.textContent === "Connect…" && b.offsetParent)';
  await p.soon(`Boolean(${connect})`, 'Connect in the bar');
  await p.click(connect);
  await p.soon('Boolean(document.querySelector(".guide-offer"))', 'the offer');
  const o = await p.box('.guide-offer');
  assert.ok(o.x >= 0 && o.x + o.w <= 1000 && o.y + o.h <= 760, JSON.stringify(o));
  await p.click('.guide-offer .primary');
  await p.soon(guideOpen, 'the guide open');
  assert.equal(await p.js('Boolean(document.querySelector(".guide-offer"))'), false);
  await p.key('Escape');
  await p.soon(guideClosed, 'closed');
  const bar = await p.barFit();
  assert.ok(bar.over <= 0 && bar.right <= 0 && !bar.overlaps.length, JSON.stringify(bar));
});

test('Send to console in the guide sends and closes it; the send reports in the editor', T, async (t) => {
  const p = await page(t, { console: 'usb', webusb: 'fake' });
  if (!p) return;
  await p.click('#top .console-btn');
  await p.soon('Boolean(document.querySelector(".pop .menu-guide"))', 'the Console menu');
  await p.click('.pop .menu-guide');
  await p.soon(guideOpen, 'the guide open');
  await p.js('window.__usb.choose = "console"');
  await p.click(shownBtn('connect', 'Connect…'));
  await p.waitFor(`${stepState('ready')} === "done"`, 'connected');
  await p.soon(`Boolean(${shownBtn('ready', 'Send to console')}) && !${shownBtn('ready', 'Send to console')}.disabled`, 'Send offered');
  await p.click(shownBtn('ready', 'Send to console'));
  await p.soon(guideClosed, 'the guide closed');
  assert.equal(await p.js('document.activeElement === document.querySelector("#top .console-btn")'), true, 'the focus back where it came from');
  assert.equal(await p.js('document.getElementById("stage").inert'), false, 'the editor in reach again');
  // The send's own report, as every send has it.
  await p.soon('(async () => (await import("/messages.js")).list().some((m) => m.about === "Console" && /^Building and sending musth-/.test(m.text)))()', 'the send reported');
  await p.waitFor('(async () => !(await import("/ui.js")).consoleState.running)()', 'the send over');
});

test('the offer\u2019s answer is kept as page state and read back only as true', QUICK, async () => {
  const { readSaved } = await import('../web/saved.js');
  assert.equal(readSaved(JSON.stringify({ ui: { guideOffer: true } })).ui.guideOffer, true);
  for (const v of [false, 'true', 1, {}, null]) assert.equal(readSaved(JSON.stringify({ ui: { guideOffer: v } })).ui.guideOffer, undefined, JSON.stringify(v));
});

test('on Linux the causes include the udev rule, ready to copy', T, async (t) => {
  const p = await page(t, { console: 'usb', script: `Object.defineProperty(Navigator.prototype, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' });` });
  if (!p) return;
  await p.click('#top .help-btn');
  await p.soon('Boolean(document.querySelector(".pop .help-guide"))', 'Help');
  await p.click('.pop .help-guide');
  await p.soon(guideOpen, 'the guide open');
  await p.click('.g-trouble > summary');
  await p.soon('document.querySelector(".g-trouble").open', 'the causes open');
  assert.deepEqual(await p.js('[...document.querySelectorAll(".g-trouble-item")].map((e) => e.dataset.trouble)'), ['cable', 'setting', 'linux', 'holder', 'browser']);
  assert.equal(await p.js('document.querySelector(".g-trouble-item[data-trouble=linux] code").textContent'), G.UDEV_RULE);
});
