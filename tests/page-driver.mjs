// Drives the builder page (web/index.html, as served) in headless Chrome
// with real input: mouse and key events go through the DevTools protocol's
// Input domain, so they reach the page as a person's would (focus, hover,
// default actions), not as calls into its functions.
//
// Each page gets its own static server on a free port and its own browser
// with a fresh temporary profile (tools/polish.mjs launch), both closed by
// close(). Nothing waits on a clock: waits are for conditions on the page,
// with a generous ceiling only as a guard against a browser that hangs.
//
// `hold(pattern)` keeps the responses for paths that match it until the
// test lets them go (a slow load without timing anything); `broken`
// answers 404 for a path (a module that fails to load).
//
// `webusb`: 'none' takes WebUSB away (a browser without it); 'fake' puts
// a stand-in for navigator.usb in the page before its modules run, with
// consoles that play adbd's side (tests/page-usb.mjs over
// tests/fake-adbd.mjs, the WebUSB tests' fake), driven from the test
// through window.__usb.
//
// `variant` (a file in web/variants/, such as '1-paper.json'): a test that
// needs a given variant names it, and the page opens with it as a browser
// that kept it as its draft would (unchanged, nothing to undo); without
// it the page opens as on a first visit (scheme.js FIRST_VARIANT).
//
// The counting service (web/counting.js, https://stats.adz.pm) is never
// reached from a test: every request to it is held in the browser through
// the DevTools protocol, recorded in page.stats and answered by the test
// (page.statsAnswer: 'ok', 'fail', 'down'). On a local address any such
// request is a problem the test fails on. `published: true` opens the page
// at https://musth.adz.pm/ instead, the published address, with every file
// of it answered from web/ in the same way (no request leaves the
// machine), so the page's own check of where it is served from can be
// tried as it ships.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize, sep, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, waitFor as polishWait, evaluate } from '../tools/polish.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(root, 'web');
const TESTS = join(root, 'tests');
// The only test files the page may load, and only with webusb: 'fake'.
const TEST_MODULES = new Set(['/__tests__/fake-adbd.mjs', '/__tests__/page-usb.mjs']);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' };

function serve({ broken = [], console: con = 'off', api = {}, webusb = null } = {}) {
  const holds = [];
  const srv = createServer(async (req, res) => {
    try {
      let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (path === '/') path = '/index.html';
      // console 'server': the page as python3 server.py serves it, with the
      // API answers the test gives (anything else under /api/ is a 404).
      if (path.startsWith('/api/')) {
        if (!(path in api)) throw new Error('no such answer');
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify(typeof api[path] === 'function' ? api[path]() : api[path]));
        return;
      }
      if (webusb === 'fake' && TEST_MODULES.has(path)) {
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' });
        res.end(await readFile(join(TESTS, path.slice('/__tests__/'.length))));
        return;
      }
      const file = normalize(join(WEB, path));
      if (!file.startsWith(WEB + sep) || broken.has(path)) throw new Error('not served');
      for (const h of holds) if (h.re.test(path)) await h.gate;
      let body = await readFile(file);
      // As python3 server.py --no-console serves it: no console actions.
      // console 'usb' keeps the placeholder: the page then offers WebUSB.
      if (path === '/index.html' && con !== 'usb') body = Buffer.from(body.toString('utf8').replace('__MUSTH_TOKEN__', con === 'server' ? 'test-token' : 'off'));
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  const hold = (re) => {
    let release;
    const gate = new Promise((r) => (release = r));
    holds.push({ re, gate });
    return () => release();
  };
  return new Promise((ok, fail) => {
    srv.once('error', fail);
    srv.listen(0, '127.0.0.1', () => ok({ srv, hold, broken }));
  });
}

const KEYS = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Escape: { code: 'Escape', keyCode: 27 },
  Tab: { code: 'Tab', keyCode: 9 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  ' ': { code: 'Space', keyCode: 32, text: ' ' },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
};
function keyInfo(key) {
  if (KEYS[key]) return { key, ...KEYS[key] };
  if (key.length === 1) {
    const up = key.toUpperCase();
    const code = /[a-z]/i.test(key) ? `Key${up}` : /\d/.test(key) ? `Digit${key}` : key === '/' ? 'Slash' : '';
    return { key, code, keyCode: up.charCodeAt(0), text: key };
  }
  throw new Error(`no key ${key}`);
}

// Opens the page. `ready` (default) waits until the editor is usable.
// The stand-in for navigator.usb (webusb: 'fake'), in place before the
// page's modules run: it keeps the page's listeners and hands every call
// to tests/page-usb.mjs once that has loaded.
const FAKE_USB = `(() => {
  const listeners = { connect: [], disconnect: [] };
  const ready = import('/__tests__/page-usb.mjs').then((m) => m.make(listeners));
  const usb = {
    addEventListener: (type, fn) => listeners[type] && listeners[type].push(fn),
    removeEventListener: (type, fn) => listeners[type] && (listeners[type] = listeners[type].filter((f) => f !== fn)),
    getDevices: async () => (await ready).getDevices(),
    requestDevice: async (opts) => (await ready).requestDevice(opts),
  };
  Object.defineProperty(Navigator.prototype, 'usb', { configurable: true, get: () => usb });
})();`;
const NO_USB = 'delete Navigator.prototype.usb;';

// The draft a browser keeps (ui.js save), for one variant unchanged; put
// in place only where there is none yet, so a reload keeps what the page
// kept since.
async function keptDraft(file) {
  const theme = JSON.parse(await readFile(join(WEB, 'variants', file), 'utf8'));
  const draft = JSON.stringify({ theme, base: theme, baseName: theme.name, dirty: false });
  return `(() => { const k = 'musth.page.v2:' + location.pathname; try { if (!localStorage.getItem(k)) localStorage.setItem(k, ${JSON.stringify(draft)}); } catch {} })();`;
}

const PUBLISHED = 'musth.adz.pm';
const STATS = 'stats.adz.pm';
const b64 = (buf) => Buffer.from(buf).toString('base64');

// The published site and the counting service, held in the browser: the
// site's files answered from web/ (index.html as the image serves it, for
// WebUSB), the service's requests recorded and answered as the test says.
async function holdRequests(b, { published, stats, answer, problems, webusb }) {
  const patterns = [{ urlPattern: `https://${STATS}/*` }];
  if (published) patterns.push({ urlPattern: `https://${PUBLISHED}/*` });
  b.on('Fetch.requestPaused', async (e) => {
    const { requestId, request } = e;
    const url = new URL(request.url);
    try {
      if (url.hostname === STATS) {
        const cors = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: 'content-type, x-umami-cache' }, { name: 'Access-Control-Allow-Methods', value: 'POST' }];
        if (request.method === 'OPTIONS') {
          await b.send('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: cors });
          return;
        }
        let body = null;
        try {
          body = JSON.parse(request.postData ?? Buffer.concat((request.postDataEntries || []).map((x) => Buffer.from(x.bytes || '', 'base64'))).toString('utf8'));
        } catch {
          body = request.postData ?? null;
        }
        stats.push({ method: request.method, url: request.url, headers: request.headers, body, at: stats.length });
        for (const fn of answer.waiting.splice(0)) fn();
        if (!published) problems.push(`a request to the counting service from a local page: ${request.url}`);
        if (answer.mode === 'down') await b.send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' });
        else if (answer.mode === 'fail') await b.send('Fetch.fulfillRequest', { requestId, responseCode: 500, responseHeaders: cors, body: b64('{}') });
        else await b.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [...cors, { name: 'Content-Type', value: 'application/json' }], body: b64(JSON.stringify({ cache: `token-${stats.length}` })) });
        return;
      }
      let path = decodeURIComponent(url.pathname);
      if (path === '/') path = '/index.html';
      const file = webusb === 'fake' && TEST_MODULES.has(path) ? join(TESTS, path.slice('/__tests__/'.length)) : normalize(join(WEB, path));
      if (!file.startsWith(WEB + sep) && !file.startsWith(TESTS + sep)) throw new Error('not served');
      const data = await readFile(file);
      await b.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: TYPES[extname(file)] || (extname(file) === '.mjs' ? 'text/javascript' : 'application/octet-stream') }, { name: 'Cache-Control', value: 'no-store' }], body: b64(data) });
    } catch {
      await b.send('Fetch.fulfillRequest', { requestId, responseCode: 404, responseHeaders: [], body: '' }).catch(() => {});
    }
  });
  await b.send('Fetch.enable', { patterns });
}

export async function openPage({ width = 1500, height = 800, reducedMotion = false, broken = [], console: con = 'off', api = {}, before = null, ready = true, script = null, webusb = null, variant = null, published = false, referrer = '' } = {}) {
  const { srv, hold, broken: brokenSet } = await serve({ broken: new Set(broken), console: con, api, webusb });
  let b;
  try {
    b = await launch();
  } catch (e) {
    srv.close();
    throw e;
  }
  const close = async () => {
    await b.close();
    srv.close();
  };
  try {
    // What went wrong in the page: uncaught exceptions, console errors and
    // content security policy violations (page.problems()).
    const problems = [];
    b.on('Runtime.exceptionThrown', (e) => problems.push(`exception: ${e.exceptionDetails.exception?.description || e.exceptionDetails.text}`));
    b.on('Runtime.consoleAPICalled', (e) => e.type === 'error' && problems.push(`console.error: ${e.args.map((a) => a.value ?? a.description).join(' ')}`));
    // (The browser's own request for /favicon.ico, which the page does not
    // have, is not the page's.)
    b.on('Log.entryAdded', (e) => e.entry.level === 'error' && !/\/favicon\.ico$/.test(e.entry.url || '') && problems.push(`${e.entry.source}: ${e.entry.text} ${e.entry.url || ''}`.trim()));
    await b.send('Page.enable');
    await b.send('Runtime.enable');
    await b.send('Log.enable');
    await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `addEventListener('securitypolicyviolation', (e) => console.error('CSP violation: ' + e.violatedDirective + ' ' + e.blockedURI));` });
    await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' }] });
    if (webusb) await b.send('Page.addScriptToEvaluateOnNewDocument', { source: webusb === 'fake' ? FAKE_USB : NO_USB });
    if (variant) await b.send('Page.addScriptToEvaluateOnNewDocument', { source: await keptDraft(variant) });
    if (script) await b.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
    if (before) await before({ hold, b });
    const port = srv.address().port;
    const stats = [];
    const answer = { mode: 'ok', waiting: [] };
    await holdRequests(b, { published, stats, answer, problems, webusb });
    await b.send('Page.navigate', { url: published ? `https://${PUBLISHED}/` : `http://127.0.0.1:${port}/index.html`, ...(referrer ? { referrer } : {}) });
    const page = makePage(b, { hold, close, port, problems, broken: brokenSet });
    page.stats = stats;
    // Until n requests have reached the counting service (with a guard of
    // 10 s against a page that never sends them).
    page.statsReach = async (n, what) => {
      const guard = Date.now() + 10000;
      while (stats.length < n) {
        if (Date.now() > guard) throw new Error(`${what} did not happen within 10 s (${stats.length} requests)`);
        await new Promise((r) => {
          answer.waiting.push(r);
          setTimeout(r, 250).unref();
        });
      }
    };
    Object.defineProperty(page, 'statsAnswer', { get: () => answer.mode, set: (v) => (answer.mode = v) });
    if (ready) await page.ready();
    return page;
  } catch (e) {
    await close();
    throw e;
  }
}

function makePage(b, { hold, close, port, problems, broken }) {
  const js = (expr) => evaluate(b, expr);
  // A guard of a minute: everything waited for here happens in well under
  // it. What follows at once from a key or a click gets a guard of 5 s, so
  // that a missing reaction fails quickly.
  const waitFor = (expr, what, ceiling = 60000) => polishWait(() => js(expr), what, { ceiling });
  const mouse = (type, x, y, extra = {}) => b.send('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...extra });
  const page = {
    b,
    port,
    hold,
    // Paths answered with 404 (a Set the test may change).
    broken,
    close,
    js,
    waitFor,
    soon: (expr, what) => waitFor(expr, what, 5000),
    // Whether every control of the top bar is inside the window and the bar
    // does not overflow: { over, right } in CSS pixels (both <= 0 to fit).
    barFit: () => js(`(async () => {
      // After the next frame: the bar refits itself before painting.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const t = document.getElementById('top');
      // The bar's controls: buttons, fields and the draft mark (not the
      // button inside it), as drawn.
      const all = [...t.querySelectorAll('button, input, .storage-warn')].filter((e) => e.offsetParent && !e.parentElement.closest('.storage-warn'));
      const boxes = all.map((e) => ({ e, r: e.getBoundingClientRect() }));
      const right = Math.max(...boxes.map((b) => b.r.right));
      // Any two that are drawn over each other (by more than half a pixel).
      const overlaps = [];
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i].r;
        const b = boxes[j].r;
        const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        const name = (e) => (e.getAttribute('aria-label') || e.textContent || e.className).trim().slice(0, 24);
        if (x > 0.5 && y > 0.5) overlaps.push(name(boxes[i].e) + ' / ' + name(boxes[j].e) + ' by ' + Math.round(x));
      }
      return { over: t.scrollWidth - t.clientWidth, right: Math.round(right - innerWidth), overlaps };
    })()`),
    // The bar's fit read by the browser's own layout through DevTools
    // (DOM.getBoxModel), not by the page's code: the border boxes of the
    // shown controls (the draft mark as one), against the bar's content box.
    // { past: [names past the edge], overlaps: [pairs drawn over each other] }.
    async barBoxes() {
      await js('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
      const { root } = await b.send('DOM.getDocument', { depth: 0 });
      const one = async (sel) => (await b.send('DOM.querySelector', { nodeId: root.nodeId, selector: sel })).nodeId;
      const box = async (nodeId) => {
        try {
          return (await b.send('DOM.getBoxModel', { nodeId })).model;
        } catch {
          return null; // not drawn (display: none)
        }
      };
      const rect = (q) => ({ left: Math.min(q[0], q[6]), right: Math.max(q[2], q[4]), top: Math.min(q[1], q[3]), bottom: Math.max(q[5], q[7]) });
      const bar = await box(await one('#top'));
      const inner = rect(bar.content);
      const { nodeIds } = await b.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '#top button:not(.storage-warn button), #top input, #top .storage-warn' });
      const shown = [];
      for (const nodeId of nodeIds) {
        const m = await box(nodeId);
        if (!m || m.width === 0) continue;
        const { node } = await b.send('DOM.describeNode', { nodeId });
        const attr = (k) => { const i = (node.attributes || []).indexOf(k); return i >= 0 ? node.attributes[i + 1] : ''; };
        shown.push({ name: attr('aria-label') || attr('class') || node.localName, r: rect(m.border) });
      }
      const past = shown.filter((c) => c.r.right > inner.right + 0.5 || c.r.left < inner.left - 0.5).map((c) => c.name);
      const overlaps = [];
      for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
        const a = shown[i].r;
        const c = shown[j].r;
        if (Math.min(a.right, c.right) - Math.max(a.left, c.left) > 0.5 && Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top) > 0.5) overlaps.push(`${shown[i].name} / ${shown[j].name}`);
      }
      return { controls: shown.length, past, overlaps };
    },
    // A new window size, as a person resizing the window.
    resize: (width, height = 800) => b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
    problems: () => [...problems],
    // The editor is usable: the variants are loaded and the preview drawn.
    ready: () => waitFor('document.documentElement.dataset.editor === "ready"', 'the editor becoming usable'),
    // The centre of the first element that matches a selector (or that an
    // expression starting with `document` or `[...` gives), in CSS pixels,
    // after scrolling it into view.
    async box(selector) {
      const r = await js(`(() => {
        const e = ${/^(document\b|\[\.\.\.)/.test(selector) ? selector : `document.querySelector(${JSON.stringify(selector)})`};
        if (!e) return null;
        e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const r = e.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      })()`);
      if (!r) throw new Error(`nothing matches ${selector}`);
      return { ...r, cx: r.x + r.w / 2, cy: r.y + r.h / 2 };
    },
    async move(x, y) {
      await mouse('mouseMoved', x, y);
    },
    async clickAt(x, y) {
      await mouse('mouseMoved', x, y);
      await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
      await mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 });
    },
    async click(selector) {
      const r = await page.box(selector);
      await page.clickAt(r.cx, r.cy);
      return r;
    },
    // A click on a part of the page that takes no focus (the gap in the bar
    // above the preview): the focus goes to the page itself.
    async clickEmpty() {
      await page.click('.stage-bar .spacer');
    },
    async hover(selector) {
      const r = await page.box(selector);
      await mouse('mouseMoved', r.cx, r.cy);
      return r;
    },
    async key(key, { shift = false, alt = false, meta = false } = {}) {
      const k = keyInfo(key);
      const modifiers = (alt ? 1 : 0) | (meta ? 4 : 0) | (shift ? 8 : 0);
      const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode, modifiers };
      const text = k.text && !meta;
      await b.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text: k.text, unmodifiedText: k.text } : {}) });
      await b.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    },
    async type(text) {
      for (const ch of text) await page.key(ch);
    },
    // Clicks a control that opens the file chooser and gives it `file`, as
    // a person picking it would.
    async chooseFile(selector, file) {
      await b.send('Page.setInterceptFileChooserDialog', { enabled: true });
      const chosen = new Promise((ok) => {
        b.on('Page.fileChooserOpened', ok);
      });
      await page.click(selector);
      const ev = await chosen;
      await b.send('DOM.setFileInputFiles', { files: [file], backendNodeId: ev.backendNodeId });
      await b.send('Page.setInterceptFileChooserDialog', { enabled: false });
    },
    // The page's own modules, for reading state (never for acting).
    state: (expr) => js(`(async () => { const K = await import('/ui.js'); return (${expr}); })()`),
    shot: async (clip) => {
      const r = await b.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
      return Buffer.from(r.data, 'base64');
    },
  };
  return page;
}
