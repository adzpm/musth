// The anonymous counting (web/counting.js): where it may send from, the
// three ways of saying no, what one page load may send and in which shape,
// and that the page is the same whatever the service does. The service is
// never reached: in Node the counter gets a fetch of the test's own; in the
// page (tests/page-driver.mjs) every request to it is held in the browser
// and answered by the test, and the published address is answered from
// web/ the same way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { openPage } from './page-driver.mjs';
import * as C from '../web/counting.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const T = { timeout: 240000 };
const QUICK = { timeout: 30000 };

// ---------------------------------------------------------------- the shape

// Everything a request may carry: the payload's keys and the shape of each
// value, and for events the data each may have (counting.js EVENTS). A
// later change that adds a field fails here.
const PAYLOAD = {
  website: (v) => v === C.SERVICE.website,
  hostname: (v) => v === 'musth.adz.pm',
  url: (v) => v === '/',
  title: (v) => v === 'musth',
  referrer: (v) => v === '' || /^https?:\/\/[^/?#]+$/.test(v),
  language: (v) => typeof v === 'string' && /^[A-Za-z0-9-]{0,35}$/.test(v),
  screen: (v) => v === '' || /^\d{1,5}x\d{1,5}$/.test(v),
  // Held to this file's own list (DATA), not the module's.
  name: (v) => Object.hasOwn(DATA, v),
  data: (v) => v && typeof v === 'object' && !Array.isArray(v),
};
const DATA = {
  'console-connected': { transport: ['usb', 'server'] },
  'theme-sent': { transport: ['usb', 'server'], result: ['ok', 'cancelled', 'busy', 'lost', 'failed'] },
  'theme-exported': {},
  'theme-saved': {},
  'theme-opened': {},
  'variant-picked': { variant: ['1-paper', '2-mustard', '3-noir', '4-rail', '5-marquee', '6-frost', '7-orbit', '8-ledger', '9-amber'] },
  'overview-opened': {},
  'guide-opened': { from: ['console-menu', 'help', 'messages', 'offer'] },
  'put-back': { result: ['ok', 'failed'] },
  'page-hidden': { seconds: (v) => Number.isInteger(v) && v >= 0 && v % 10 === 0 },
};
function checkBody(body) {
  assert.deepEqual(Object.keys(body).sort(), ['payload', 'type']);
  assert.equal(body.type, 'event');
  const p = body.payload;
  for (const [k, v] of Object.entries(p)) {
    assert.ok(Object.hasOwn(PAYLOAD, k), `no key ${k} may be sent`);
    assert.ok(PAYLOAD[k](v), `${k}: ${JSON.stringify(v)}`);
  }
  for (const k of ['website', 'hostname', 'url', 'title', 'referrer', 'language', 'screen']) assert.ok(Object.hasOwn(p, k), `${k} is there`);
  assert.ok(!('ip' in p) && !('userAgent' in p));
  if (!('name' in p)) {
    assert.ok(!('data' in p), 'a page view has no data');
    return 'view';
  }
  const want = DATA[p.name];
  assert.deepEqual(Object.keys(p.data || {}).sort(), Object.keys(want).sort(), `${p.name}: its data keys`);
  for (const [k, rule] of Object.entries(want)) assert.ok(Array.isArray(rule) ? rule.includes(p.data[k]) : rule(p.data[k]), `${p.name}.${k}: ${JSON.stringify(p.data[k])}`);
  assert.ok(JSON.stringify(body).length < 1024, 'small');
  return p.name;
}

test('the list of events in the code is the list this test holds', QUICK, () => {
  assert.deepEqual(Object.keys(C.EVENTS).sort(), Object.keys(DATA).sort());
  for (const [name, shape] of Object.entries(C.EVENTS)) assert.deepEqual(Object.keys(shape).sort(), Object.keys(DATA[name]).sort(), name);
});

// ---------------------------------------------------------------- without a page

// A window as the counter sees it, with a fetch that records.
function fakeWindow({ href = 'https://musth.adz.pm/', dnt = null, gpc = undefined, off = null, referrer = '', answer = () => ({ ok: true, json: async () => ({ cache: 'tok' }) }) } = {}) {
  const u = new URL(href);
  const store = new Map(off === null ? [] : [[C.OFF_KEY, off]]);
  const sent = [];
  const win = {
    location: { protocol: u.protocol, hostname: u.hostname, href },
    navigator: { doNotTrack: dnt, globalPrivacyControl: gpc, language: 'en-GB' },
    screen: { width: 1920, height: 1080 },
    document: { referrer },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    fetch: (url, opts) => {
      sent.push({ url, opts, body: JSON.parse(opts.body) });
      return Promise.resolve(answer(sent.length));
    },
  };
  return { win, sent, store };
}
const settle = () => new Promise((r) => setImmediate(r));

test('only the published site sends: any other address makes no request at all', QUICK, async () => {
  for (const href of ['http://musth.adz.pm/', 'https://musth.adz.pm.example.org/', 'https://www.musth.adz.pm/', 'http://127.0.0.1:8686/', 'https://localhost/', 'file:///home/x/musth/web/index.html', 'https://example.org/musth/']) {
    const { win, sent } = fakeWindow({ href });
    const c = C.createCounter(win);
    c.view();
    c.event('theme-saved');
    await settle();
    assert.equal(sent.length, 0, href);
    assert.equal(C.offBecause(win), 'host', href);
  }
  const { win, sent } = fakeWindow();
  C.createCounter(win).view();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://stats.adz.pm/api/send');
  assert.deepEqual({ ...sent[0].opts, body: undefined, headers: undefined }, { method: 'POST', credentials: 'omit', keepalive: true, mode: 'cors', referrerPolicy: 'no-referrer', cache: 'no-store', body: undefined, headers: undefined });
  checkBody(sent[0].body);
});

test('a no is kept: Do Not Track, Global Privacy Control, umami.disabled or the switch each silence it', QUICK, async () => {
  for (const [what, opts] of [['Do Not Track', { dnt: '1' }], ['Global Privacy Control', { gpc: true }], ['umami.disabled', { off: '1' }]]) {
    const { win, sent } = fakeWindow(opts);
    const c = C.createCounter(win);
    c.view();
    c.event('theme-saved');
    await settle();
    assert.equal(sent.length, 0, what);
    assert.notEqual(C.offBecause(win), '', what);
  }
  // The switch, turned off after the page view: nothing more.
  const { win, sent, store } = fakeWindow();
  const c = C.createCounter(win);
  c.view();
  C.setCounting(false, win);
  assert.equal(store.get(C.OFF_KEY), '1', 'the switch uses umami.disabled');
  c.event('theme-saved');
  await settle();
  assert.equal(sent.length, 1);
  C.setCounting(true, win);
  assert.equal(store.has(C.OFF_KEY), false);
});

test('only listed events and values go out, each in its shape; nothing else does', QUICK, async () => {
  const { win, sent } = fakeWindow({ referrer: 'https://forum.example/t/a-thread/123?search=musth#post-4' });
  const c = C.createCounter(win);
  c.view();
  await settle();
  await settle();
  // Refused: unknown names, unknown keys, values off the list, text.
  assert.equal(c.event('theme-name', { name: 'Moss' }), false);
  assert.equal(c.event('theme-sent', { transport: 'usb', result: 'the command failed on the console (exit 1)' }), false);
  assert.equal(c.event('variant-picked', { variant: 'My theme' }), false);
  assert.equal(c.event('guide-opened', { from: 'somewhere' }), false);
  assert.equal(c.event('=cmd'), false);
  // Accepted, extra keys dropped, seconds rounded to ten.
  c.event('theme-sent', { transport: 'usb', result: 'ok', serial: 'X1', name: 'Moss' });
  c.event('variant-picked', { variant: '3-noir' });
  assert.equal(c.event('page-hidden', { seconds: 70 }), false, 'only the page itself reports its time');
  c.hidden(74600);
  c.event('theme-exported', { file: 'moss.muxthm' });
  await settle();
  assert.deepEqual(sent.map((s) => checkBody(s.body)), ['view', 'theme-sent', 'variant-picked', 'page-hidden', 'theme-exported']);
  assert.deepEqual(sent[1].body.payload.data, { transport: 'usb', result: 'ok' });
  assert.deepEqual(sent[3].body.payload.data, { seconds: 70 });
  assert.equal(sent[4].body.payload.data, undefined);
  assert.equal(sent[0].body.payload.referrer, 'https://forum.example', 'the referrer as an origin only');
  // The visit's token goes back with the next requests.
  assert.equal(sent[0].opts.headers['x-umami-cache'], undefined);
  assert.equal(sent[1].opts.headers['x-umami-cache'], 'tok');
});

test('one page load sends at most a few of each kind and a fixed number in all; events before the page view wait for it', QUICK, async () => {
  const { win, sent } = fakeWindow();
  const c = C.createCounter(win);
  c.event('console-connected', { transport: 'usb' });
  await settle();
  assert.equal(sent.length, 0, 'nothing before the page view');
  c.view();
  for (let i = 0; i < 20; i++) c.event('theme-saved');
  await settle();
  assert.deepEqual(sent.map((s) => s.body.payload.name || 'view'), ['view', 'console-connected', ...Array(C.PER_KIND).fill('theme-saved')]);
  for (const name of ['theme-exported', 'theme-opened', 'overview-opened']) for (let i = 0; i < 10; i++) c.event(name);
  for (let i = 0; i < 10; i++) c.event('put-back', { result: 'ok' });
  await settle();
  assert.equal(sent.length, C.PER_LOAD);
  // The actions' cap does not take the time reports with it.
  assert.equal(c.hidden(30000), true, 'a report still goes out with the actions spent');
  assert.ok(C.PER_LOAD + C.HIDE_BUDGET + 1 <= 20, 'a page load stays within the service\u2019s burst of about 20 per address');
});

test('time in the foreground: each report carries the time since the last, rounded with the rest carried on; a budget of its own; the last one always goes', QUICK, async () => {
  const { win, sent } = fakeWindow();
  const c = C.createCounter(win);
  c.view();
  const reported = () => sent.filter((x) => x.body.payload.name === 'page-hidden').map((x) => x.body.payload.data.seconds);
  c.hidden(74600);
  c.hidden(12000);
  c.hidden(3000);
  await settle();
  // 74.6 s gives 70, then 4.6 + 12 = 16.6 gives 20, then -3.4 + 3 = -0.4
  // gives 0: the sum stays within five seconds of the truth.
  assert.deepEqual(reported(), [70, 20, 0]);
  assert.ok(Math.abs(reported().reduce((a, b) => a + b, 0) - 89.6) <= 5);
  // The budget: no more than HIDE_BUDGET reports while the page lives...
  for (let i = 0; i < 20; i++) c.hidden(10000);
  await settle();
  assert.equal(reported().length, C.HIDE_BUDGET);
  // ...and actions still go out beside them...
  assert.equal(c.event('theme-saved'), true);
  // ...and the page's last report, as it goes, carries all that is left.
  assert.equal(c.hidden(0, true), true);
  await settle();
  const last = reported().at(-1);
  assert.equal(reported().length, C.HIDE_BUDGET + 1);
  assert.ok(last >= 130, `the time the budget held back: ${last}`);
  // A page hidden and then closed sends no second, empty report.
  const w2 = fakeWindow();
  const c2 = C.createCounter(w2.win);
  c2.view();
  c2.hidden(40000);
  c2.hidden(0, true);
  await settle();
  assert.deepEqual(w2.sent.filter((x) => x.body.payload.name === 'page-hidden').map((x) => x.body.payload.data.seconds), [40]);
});

test('one leave, one report, in either order of pagehide and the hiding', QUICK, async () => {
  for (const order of [['leaving first (Chrome)', [[42000, true], [0, false]]], ['hidden first', [[42000, false], [0, true]]]]) {
    const { win, sent } = fakeWindow();
    const c = C.createCounter(win);
    c.view();
    for (const [ms, leaving] of order[1]) c.hidden(ms, leaving);
    await settle();
    assert.deepEqual(sent.filter((x) => x.body.payload.name === 'page-hidden').map((x) => x.body.payload.data.seconds), [40], order[0]);
  }
});

test('names the object prototype carries are not events', QUICK, () => {
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
    assert.equal(C.cleanData(name), null, name);
    const { win } = fakeWindow();
    const c = C.createCounter(win);
    c.view();
    assert.equal(c.event(name), false, name);
  }
});

test('off in the switch holds at once even when the browser will not keep it', QUICK, async () => {
  const { win, sent } = fakeWindow();
  win.localStorage.setItem = () => {
    throw new DOMException('full', 'QuotaExceededError');
  };
  const c = C.createCounter(win);
  c.view();
  assert.equal(C.setCounting(false, win), false, 'not kept');
  assert.equal(C.countingState(win), 'switch');
  c.event('theme-saved');
  c.event('overview-opened');
  c.hidden(30000);
  c.hidden(0, true);
  await settle();
  assert.equal(sent.length, 1, 'only the view from before');
  assert.equal(C.setCounting(true, win), true);
  assert.equal(C.countingState(win), '');
});

test('Help and the README say the same about it', QUICK, async () => {
  const readme = await readFile(join(root, 'README.md'), 'utf8');
  assert.ok(readme.includes(`> ${C.COUNTING_SENTENCE}`), 'the README quotes the sentence Help shows');
  for (const word of ['connect', 'send', 'export', 'save', 'open', 'a variant', 'the overview', 'the guide', 'put back']) assert.ok(C.COUNTING_SENTENCE.includes(word), word);
});

test('the first failure ends counting for the page load: nothing is retried', QUICK, async () => {
  for (const answer of [() => ({ ok: false, json: async () => ({}) }), () => Promise.reject(new TypeError('Failed to fetch'))]) {
    const { win, sent } = fakeWindow({ answer });
    const c = C.createCounter(win);
    c.view();
    await settle();
    await settle();
    c.event('theme-saved');
    c.event('theme-exported');
    await settle();
    assert.equal(sent.length, 1);
  }
});

test('the policy allows the counting service and nothing else new; the service is declared in one place', QUICK, async () => {
  const html = await readFile(join(root, 'web', 'index.html'), 'utf8');
  const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1];
  const dirs = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(dirs['connect-src'], ["'self'", new URL(C.SERVICE.endpoint).origin]);
  const others = Object.entries(dirs).filter(([k]) => k !== 'connect-src').flatMap(([, v]) => v).filter((x) => /^https?:/.test(x));
  assert.deepEqual(others, []);
  // The endpoint is only in counting.js.
  const { execFileSync } = await import('node:child_process');
  let hits = [];
  try {
    hits = execFileSync('grep', ['-rl', 'stats.adz.pm', join(root, 'web')], { encoding: 'utf8' }).trim().split('\n').map((f) => f.slice(root.length + 1)).sort();
  } catch {
    hits = [];
  }
  assert.deepEqual(hits, ['web/counting.js', 'web/index.html']);
});

// ---------------------------------------------------------------- the page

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
// The page left (a reload: the page in place is hidden and goes, as when
// its tab is closed), and the next one is ready.
async function leave(p) {
  await p.js('window.__before = true');
  await p.b.send('Page.reload');
  await p.waitFor('!window.__before && document.documentElement.dataset.editor === "ready"', 'the page left and came again');
}
const names = (p) => p.stats.map((s) => s.body.payload.name || 'view');
const sendBtn = '[...document.querySelectorAll(".g-done button")].find((b) => b.textContent === "Send to console" && b.offsetParent)';

test('on a local address the page makes no request to the counting service, whatever is done', T, async (t) => {
  const p = await page(t, { console: 'usb', webusb: 'fake' });
  if (!p) return;
  await p.click('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Save")');
  await p.click('[...document.querySelectorAll(".view-mode button")].find((b) => b.textContent === "Overview")');
  await p.soon('!document.getElementById("overview").hidden', 'the overview');
  await p.click('#top .help-btn');
  await p.soon('Boolean(document.querySelector(".pop .help-count"))', 'Help');
  // Help says why nothing is counted here.
  assert.equal(await p.js('document.querySelector(".help-count input").disabled'), true);
  assert.match(await p.js('document.querySelector(".help-count-note").textContent'), /^Nothing is counted on this copy: only musth\.adz\.pm counts\. On musth\.adz\.pm, visits are counted/);
  await p.click('.pop .help-guide');
  await p.soon('!document.querySelector(".guide-back").hidden', 'the guide');
  await p.js('window.__usb.choose = "console"');
  await p.click('[...document.querySelectorAll(".g-step[data-step=connect] button")].find((b) => b.textContent === "Connect…")');
  await p.waitFor('document.querySelector(".g-step[data-step=ready]").dataset.state === "done"', 'connected');
  await leave(p);
  assert.deepEqual(p.stats, []);
});

test('on the published site: one page view when the editor is ready, then each action once, each in its allowed shape', T, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'musth-counting-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const p = await page(t, { published: true, console: 'usb', webusb: 'fake', referrer: 'https://forum.example/t/musth/42?q=theme' });
  if (!p) return;
  assert.equal(await p.js('location.origin'), 'https://musth.adz.pm');
  const upTo = (n, what) => p.statsReach(n, what);
  await upTo(1, 'the page view');
  assert.deepEqual(names(p), ['view']);
  assert.equal(p.stats[0].body.payload.referrer, 'https://forum.example', 'where they came from, as an origin');
  // Save, Export, a variant, the overview, the guide from Help.
  await p.click('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Save")');
  await upTo(2, 'saved');
  await p.click('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Export .muxthm")');
  await upTo(3, 'exported');
  await p.click('#left .combo');
  await p.click('[...document.querySelectorAll("[role=option]")].find((o) => o.textContent === "Noir")');
  await upTo(4, 'a variant');
  const file = join(dir, 'a theme.json');
  await writeFile(file, await readFile(join(root, 'web', 'variants', '4-rail.json')));
  await p.chooseFile('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Open…")', file);
  await upTo(5, 'opened');
  await p.click('[...document.querySelectorAll(".view-mode button")].find((b) => b.textContent === "Overview")');
  await upTo(6, 'the overview');
  await p.click('[...document.querySelectorAll(".view-mode button")].find((b) => b.textContent === "Screen")');
  await p.click('#top .help-btn');
  await p.soon('Boolean(document.querySelector(".pop .help-guide"))', 'Help');
  assert.equal(await p.js('document.querySelector(".help-count input").checked'), true, 'the switch on');
  await p.click('.pop .help-guide');
  await upTo(7, 'the guide');
  // A console connected, and a send (the stand-in refuses the install).
  await p.js('window.__usb.choose = "console"');
  await p.click('[...document.querySelectorAll(".g-step[data-step=connect] button")].find((b) => b.textContent === "Connect…")');
  await upTo(8, 'connected');
  await p.soon(`Boolean(${sendBtn}) && !${sendBtn}.disabled`, 'Send offered');
  await p.click(sendBtn);
  await upTo(9, 'sent');
  // Leaving: how long it was in the foreground.
  await leave(p);
  // One leave, one report; then the next page's own view.
  await upTo(11, 'hidden, and the next page');
  assert.deepEqual(names(p), ['view', 'theme-saved', 'theme-exported', 'variant-picked', 'theme-opened', 'overview-opened', 'guide-opened', 'console-connected', 'theme-sent', 'page-hidden', 'view']);
  for (const s of p.stats) {
    assert.equal(s.method, 'POST');
    assert.equal(s.url, 'https://stats.adz.pm/api/send');
    checkBody(s.body);
    // No cookie, no referrer header, no identifier of its own.
    assert.ok(!Object.keys(s.headers).some((h) => /^(cookie|referer)$/i.test(h)), JSON.stringify(s.headers));
  }
  const data = Object.fromEntries(p.stats.slice(1).map((s) => [s.body.payload.name, s.body.payload.data]));
  assert.deepEqual(data['variant-picked'], { variant: '3-noir' });
  assert.deepEqual(data['guide-opened'], { from: 'help' });
  assert.deepEqual(data['console-connected'], { transport: 'usb' });
  assert.deepEqual(data['theme-sent'], { transport: 'usb', result: 'failed' });
  assert.ok(Number.isInteger(data['page-hidden'].seconds));
  // The visit's token goes back after the first answer.
  assert.equal(p.stats[0].headers['x-umami-cache'], undefined);
  assert.equal(p.stats[2].headers['x-umami-cache'], 'token-2');
  // Nothing of the theme or the file went anywhere.
  const all = JSON.stringify(p.stats.map((s) => s.body));
  for (const word of ['Noir', 'Rail', 'Mustard', 'a theme', '.json', '.muxthm', 'FAKE0001', 'Stock', 'exit 1']) assert.ok(!all.includes(word), word);
});

test('the switch in Help turns it off in this browser, and back on', T, async (t) => {
  const p = await page(t, { published: true });
  if (!p) return;
  await p.statsReach(1, 'the page view');
  assert.deepEqual(names(p), ['view']);
  await p.click('#top .help-btn');
  await p.soon('Boolean(document.querySelector(".pop .help-count input"))', 'Help');
  assert.match(await p.js('document.querySelector(".help-count-note").textContent'), /nothing that names you, and never your theme, files or console\.$/);
  await p.click('.help-count input');
  assert.equal(await p.js('localStorage.getItem("umami.disabled")'), '1');
  await p.key('Escape');
  await p.click('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Save")');
  await p.soon('document.querySelector(".toast") && /^Saved /.test(document.querySelector(".toast").textContent)', 'saved');
  // After a reload: not even the page view.
  await p.js('window.__before = true');
  await p.b.send('Page.reload');
  await p.waitFor('!window.__before && document.documentElement.dataset.editor === "ready"', 'reloaded');
  await p.click('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Save")');
  await p.soon('document.querySelector(".toast") && /^Saved /.test(document.querySelector(".toast").textContent)', 'saved again');
  assert.deepEqual(names(p), ['view'], 'nothing more once off');
  // Back on: counted again (from the next page load's view).
  await p.click('#top .help-btn');
  await p.soon('Boolean(document.querySelector(".pop .help-count input"))', 'Help');
  assert.equal(await p.js('document.querySelector(".help-count input").checked'), false);
  await p.click('.help-count input');
  assert.equal(await p.js('localStorage.getItem("umami.disabled")'), null);
});

test('the switch turned off holds at once when the browser will not keep it, and Help says so', T, async (t) => {
  const p = await page(t, { published: true, script: `{ const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'umami.disabled') throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); }; }` });
  if (!p) return;
  await p.statsReach(1, 'the page view');
  await p.click('#top .help-btn');
  await p.soon('Boolean(document.querySelector(".pop .help-count input"))', 'Help');
  await p.click('.help-count input');
  assert.equal(await p.js('document.querySelector(".help-count input").checked'), false);
  assert.match(await p.js('document.querySelector(".help-count-note").textContent'), /^Off for this visit: this browser did not keep the choice\./);
  assert.equal(await p.js('localStorage.getItem("umami.disabled")'), null, 'storage refused it');
  await p.key('Escape');
  await p.click('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Save")');
  await p.click('[...document.querySelectorAll(".view-mode button")].find((b) => b.textContent === "Overview")');
  await p.soon('!document.getElementById("overview").hidden', 'the overview');
  await leave(p);
  // Nothing after the switch, not even the report as the page went; the
  // next page, which the browser could not be told about, counts again.
  await p.statsReach(2, 'the next page\u2019s view');
  assert.deepEqual(names(p), ['view', 'view']);
});

test('Do Not Track, Global Privacy Control and umami.disabled each keep the published page silent', T, async (t) => {
  for (const [what, script, note] of [
    ['Do Not Track', `Object.defineProperty(Navigator.prototype, 'doNotTrack', { configurable: true, get: () => '1' });`, /^Off: this browser asks sites not to track it\./],
    ['Global Privacy Control', `Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { configurable: true, get: () => true });`, /^Off: this browser asks sites not to track it\./],
    ['umami.disabled', `try { localStorage.setItem('umami.disabled', '1'); } catch {}`, /^Off in this browser\. On musth\.adz\.pm/],
  ]) {
    const p = await page(t, { published: true, script });
    if (!p) return;
    await p.click('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Save")');
    await p.click('#top .help-btn');
    await p.soon('Boolean(document.querySelector(".pop .help-count input"))', 'Help');
    assert.equal(await p.js('document.querySelector(".help-count input").checked'), false, what);
    assert.match(await p.js('document.querySelector(".help-count-note").textContent'), note, what);
    await p.js('window.__before = true');
    await p.b.send('Page.navigate', { url: 'about:blank' });
    await p.waitFor('!window.__before', 'the page left');
    assert.deepEqual(p.stats, [], what);
  }
});

test('the cap holds in the page: Save pressed ten times is counted five times', T, async (t) => {
  const p = await page(t, { published: true });
  if (!p) return;
  const save = '[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Save")';
  for (let i = 0; i < 10; i++) await p.click(save);
  await leave(p);
  // The page view, five saves, one report as it goes; then the next page's view.
  await p.statsReach(1 + C.PER_KIND + 2, 'every request of the page, and the next one');
  assert.deepEqual(names(p), ['view', ...Array(C.PER_KIND).fill('theme-saved'), 'page-hidden', 'view']);
  assert.equal(names(p).filter((n) => n === 'theme-saved').length, C.PER_KIND);
});

test('with the service failing or out of reach the page works as before and stops asking', T, async (t) => {
  for (const mode of ['fail', 'down']) {
    const p = await page(t, { published: true, problems: true });
    if (!p) return;
    await p.statsReach(1, 'the page view');
    p.statsAnswer = mode;
    // (The page view went out with the default answer; the next request
    // meets the failure.)
    await p.click('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Save")');
    await p.soon('document.querySelector(".toast") && /^Saved /.test(document.querySelector(".toast").textContent)', 'saved');
    await p.statsReach(2, 'the request that fails');
    await p.waitFor('(async () => (await import("/counting.js")).counter.ended)()', 'counting ended');
    const n = p.stats.length;
    await p.click('[...document.querySelectorAll(".view-mode button")].find((b) => b.textContent === "Overview")');
    await p.soon('!document.getElementById("overview").hidden', 'the overview works');
    await p.click('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Save")');
    assert.equal(p.stats.length, n, `${mode}: nothing more after the failure`);
    // What the page logged is only the failed request itself.
    assert.ok(p.problems().every((x) => /stats\.adz\.pm|Failed to load resource/.test(x)), `${mode}: ${p.problems()}`);
    assert.equal(await p.js('document.documentElement.dataset.editor'), 'ready');
  }
});
