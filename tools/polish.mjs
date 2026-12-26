#!/usr/bin/env node
// Renders every screen and window of the bundled variants headlessly, with
// the page's own renderer, at exactly 640x480, and writes the PNGs plus
// contact sheets (1x, and 3x nearest-neighbour so single pixels can be
// judged) and the layout numbers and resolved colours of each variant.
//
//   node tools/polish.mjs --out DIR [--web DIR] [--only 1,5] [--port 0]
//                         [--theme name=path.json ...] [--no-sheets]
//
// Nothing is installed: a static server for web/ in this process, and a
// Chromium-based browser driven over the DevTools protocol with Node's own
// WebSocket. The browser is the first of $MUSTH_CHROME, the headless shell
// Playwright keeps in its cache, Chromium or Google Chrome; it runs with a
// fresh temporary profile and no network beyond this server, and is closed
// at the end, on errors and on Ctrl-C too. --web renders another
// checkout's web/ (for a before/after pair); --theme adds a theme file of
// your own to the run, named by `name`.

import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, mkdtemp, rm, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, extname, resolve, normalize as normPath, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { tmpdir, homedir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');

function args(argv) {
  const o = { out: '', web: join(repo, 'web'), only: null, port: 0, themes: [], sheets: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') o.out = resolve(argv[++i]);
    else if (a === '--web') o.web = resolve(argv[++i]);
    else if (a === '--only') o.only = argv[++i].split(',');
    else if (a === '--port') o.port = Number(argv[++i]);
    else if (a === '--theme') {
      const v = argv[++i];
      const at = v.indexOf('=');
      o.themes.push({ name: v.slice(0, at), path: resolve(v.slice(at + 1)) });
    } else if (a === '--no-sheets') o.sheets = false;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!o.out) throw new Error('--out DIR is required');
  // 0: a free port the system picks (always above 8700).
  if (o.port !== 0 && !(o.port > 8700)) throw new Error('use a port above 8700, or 0 for a free one');
  return o;
}

// ---------------------------------------------------------------- what to draw

// Every screen and window the builder draws, per variant. The main menu in
// all eight focused states; lists at the top, in the middle (with the long
// name focused, so truncation shows) and at the end; every window over the
// screen the console shows it on.
export function shotList() {
  const s = [];
  for (let f = 0; f < 8; f++) s.push({ key: `main-${f}`, screen: 'main', focus: f });
  s.push({ key: 'content-1', screen: 'content', focus: 1 });
  s.push({ key: 'content-4', screen: 'content', focus: 4 });
  s.push({ key: 'content-17', screen: 'content', focus: 17 });
  s.push({ key: 'apps-0', screen: 'apps', focus: 0 });
  s.push({ key: 'settings-0', screen: 'settings', focus: 0 });
  s.push({ key: 'settings-5', screen: 'settings', focus: 5 });
  s.push({ key: 'info-2', screen: 'info', focus: 2 });
  s.push({ key: 'passcode-0', screen: 'passcode', focus: 0 });
  s.push({ key: 'passcode-3', screen: 'passcode', focus: 3 });
  const over = { message: 'content', help: 'content', dialog: 'main', volume: 'content', brightness: 'settings', progress: 'settings', keyboard: 'content', loading: 'content', charging: 'main', terminal: 'apps', video: 'main', bootlogo: 'main', reboot: 'main', shutdown: 'main', bootcharge: 'main' };
  for (const [overlay, screen] of Object.entries(over)) s.push({ key: `ov-${overlay}`, screen, overlay, focus: screen === 'content' ? 1 : 0 });
  // The header with the console's Bluetooth and Wi-Fi icons shown.
  s.push({ key: 'status-main-0', screen: 'main', focus: 0, status: true });
  s.push({ key: 'status-content-1', screen: 'content', focus: 1, status: true });
  s.push({ key: 'status-ov-volume', screen: 'content', overlay: 'volume', focus: 1, status: true });
  s.push({ key: 'status-ov-brightness', screen: 'settings', overlay: 'brightness', focus: 0, status: true });
  for (let f = 0; f < 8; f++) s.push({ key: `picture-${f}`, picture: f, sheet: false });
  return s;
}

// ---------------------------------------------------------------- static server

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.ttf': 'font/ttf', '.txt': 'text/plain', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' };
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="musth-token" content="off"><title>polish</title>
<body><script type="module">import '/__polish/page.js';</script>`;

export function serve(web, port) {
  const srv = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      let file;
      if (path === '/__polish.html') {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(PAGE);
        return;
      }
      if (path === '/__polish/page.js') file = join(here, 'polish-page.js');
      else {
        file = normPath(join(web, path));
        if (!file.startsWith(web + sep)) throw new Error('outside');
      }
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((ok, fail) => {
    srv.once('error', fail);
    srv.listen(port, '127.0.0.1', () => ok(srv));
  });
}

// ---------------------------------------------------------------- browser

async function findChrome() {
  if (process.env.MUSTH_CHROME) return process.env.MUSTH_CHROME;
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const linuxCache = join(homedir(), '.cache', 'ms-playwright');
  for (const dir of [cache, linuxCache]) {
    if (!existsSync(dir)) continue;
    const names = (await readdir(dir)).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse();
    for (const n of names) {
      for (const sub of ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell-mac-x64', 'chrome-headless-shell-linux64']) {
        const p = join(dir, n, sub, 'chrome-headless-shell');
        if (existsSync(p)) return p;
      }
    }
  }
  for (const p of ['/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome']) if (existsSync(p)) return p;
  throw new Error('no Chromium-based browser found; set MUSTH_CHROME');
}

// The browser needs no network but this process's own server on 127.0.0.1:
// every other host name resolves to nothing, and the background services
// that phone home are off. Its profile is a fresh temporary folder, removed
// with the process on every way out (an error at start-up, Ctrl-C).
const OFFLINE = ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-pings', '--disable-domain-reliability', '--disable-features=OptimizationHints,MediaRouter'];

// Wait for a condition, checking every 50 ms. The ceiling is only a guard
// against something that never happens (a browser that hangs): it is not a
// time limit anything is held to, so it is generous, and a slow, loaded
// machine only waits longer. `stop()` may return an Error that ends the
// wait at once (a browser that exited).
export async function waitFor(check, what, { ceiling = 300000, stop = () => null } = {}) {
  const until = Date.now() + ceiling;
  for (;;) {
    const halt = stop();
    if (halt) throw halt;
    let timer;
    const late = new Promise((r) => (timer = setTimeout(() => r(null), Math.max(0, until - Date.now()))));
    const v = await Promise.race([Promise.resolve().then(check).catch(() => null), late]);
    clearTimeout(timer);
    if (v) return v;
    if (Date.now() > until) throw new Error(`${what} did not happen within ${ceiling / 1000} s (a guard against hanging)`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

export async function launch() {
  const bin = await findChrome();
  const profile = await mkdtemp(join(tmpdir(), 'musth-polish-'));
  const proc = spawn(bin, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--force-device-scale-factor=1', '--hide-scrollbars', '--disable-gpu', ...OFFLINE, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let ws = null;
  let closed = false;
  let failed = null;
  // The browser's last words, for the message when it does not start.
  let said = '';
  proc.stderr.on('data', (d) => (said = (said + d).slice(-4000)));
  proc.on('error', (e) => (failed = e));
  proc.on('exit', (code) => {
    if (!closed && !failed) failed = new Error(`it exited (${code})`);
  });
  const close = async () => {
    if (closed) return;
    closed = true;
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    if (ws) ws.close();
    // Wait for the browser to be gone before its profile is removed (it
    // writes there until it exits); the ceiling only guards a hang.
    const gone = proc.exitCode !== null || proc.signalCode !== null ? Promise.resolve() : new Promise((r) => proc.once('exit', r));
    proc.kill();
    let down = false;
    gone.then(() => (down = true));
    await waitFor(() => down, 'the browser exiting', { ceiling: 60000 }).catch(() => proc.kill('SIGKILL'));
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
  const onSignal = () => close().finally(() => process.exit(130));
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  try {
    return await connect(proc, profile, close, (s) => (ws = s), bin, () => failed, () => said);
  } catch (e) {
    await close();
    throw e;
  }
}

async function connect(proc, profile, close, keep, bin, failed, said) {
  const portFile = join(profile, 'DevToolsActivePort');
  const stop = () => (failed() ? new Error(`the browser did not start (${bin}): ${failed().message}${said().trim() ? `: ${said().trim()}` : ''}`) : null);
  // The port file is written once the browser listens; wait until it holds
  // a port, then until the browser lists its page.
  const port = await waitFor(async () => existsSync(portFile) && /^\d+\n/.test(await readFile(portFile, 'utf8')) && (await readFile(portFile, 'utf8')).split('\n')[0], `the browser starting (${bin})`, { stop });
  const page = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page'), 'the browser listing its page', { stop });
  const ws = keep(new WebSocket(page.webSocketDebuggerUrl));
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = fail;
  });
  let id = 0;
  const pending = new Map();
  // Events by method, for whoever listens (on).
  const handlers = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { ok, fail } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) fail(new Error(m.error.message));
      else ok(m.result);
    } else if (m.method) for (const fn of handlers.get(m.method) || []) fn(m.params);
  };
  const on = (method, fn) => handlers.set(method, [...(handlers.get(method) || []), fn]);
  const send = (method, params = {}) => new Promise((ok, fail) => {
    const n = ++id;
    pending.set(n, { ok, fail });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  return { send, on, close, bin };
}

export async function evaluate(b, expr) {
  const r = await b.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} ${r.exceptionDetails.exception ? r.exceptionDetails.exception.description : ''}`);
  return r.result.value;
}

const png = (dataUrl) => Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');

// ---------------------------------------------------------------- run

export async function run(o) {
  const variantDir = join(o.web, 'variants');
  const names = JSON.parse(await readFile(join(variantDir, 'index.json'), 'utf8'));
  let themes = await Promise.all(names.map(async (f) => ({ name: f.replace(/\.json$/, ''), theme: JSON.parse(await readFile(join(variantDir, f), 'utf8')) })));
  if (o.only) themes = themes.filter((v) => o.only.some((k) => v.name === k || v.name.startsWith(`${k}-`)));
  for (const x of o.themes) themes.push({ name: x.name, theme: JSON.parse(await readFile(x.path, 'utf8')) });
  const srv = await serve(o.web, o.port);
  const port = srv.address().port;
  let b;
  try {
    b = await launch();
  } catch (e) {
    srv.close();
    throw e;
  }
  try {
    await b.send('Page.enable');
    await b.send('Runtime.enable');
    await b.send('Page.navigate', { url: `http://127.0.0.1:${port}/__polish.html` });
    await waitFor(() => evaluate(b, 'window.polishReady === true'), 'the harness page loading');
    const shots = shotList();
    for (const v of themes) {
      const dir = join(o.out, v.name);
      await mkdir(dir, { recursive: true });
      const json = JSON.stringify(v.theme);
      for (const s of shots) {
        const url = await evaluate(b, `polish.shoot(${json}, ${JSON.stringify(s)})`);
        await writeFile(join(dir, `${s.key}.png`), png(url));
      }
      const facts = await evaluate(b, `polish.facts(${json})`);
      // Where the eight picture-menu states differ from the first.
      const diffs = {};
      for (let f = 1; f < 8; f++) diffs[`main-${f}`] = await evaluate(b, `polish.diffBox('main-0', 'main-${f}')`);
      const optics = await evaluate(b, `polish.optics(${json})`);
      const splash = {};
      for (const k of ['ov-bootlogo', 'ov-bootcharge', 'ov-reboot', 'ov-shutdown']) splash[k] = await evaluate(b, `polish.bands('${k}')`);
      await writeFile(join(dir, 'facts.json'), JSON.stringify({ ...facts, diffs, optics, splash }, null, 1));
      if (o.sheets) {
        const keys = shots.filter((s) => s.sheet !== false).map((s) => s.key);
        await writeFile(join(o.out, `${v.name}-sheet-1x.png`), png(await evaluate(b, `polish.sheet(${JSON.stringify(keys)}, { cols: 4, scale: 1, title: ${JSON.stringify(v.name + ' at 1x')} })`)));
        for (let i = 0; i < keys.length; i += 4) {
          const page = keys.slice(i, i + 4);
          await writeFile(join(o.out, `${v.name}-sheet-3x-${String(i / 4 + 1).padStart(2, '0')}.png`), png(await evaluate(b, `polish.sheet(${JSON.stringify(page)}, { cols: 2, scale: 3, title: ${JSON.stringify(`${v.name} at 3x: ${page.join(', ')}`)} })`)));
        }
      }
      console.log(`${v.name}: ${shots.length} shots`);
    }
  } finally {
    await b.close();
    srv.close();
  }
}

// The harness page on a free port with a browser, for the sub-commands;
// both are closed whatever happens.
async function withPage(fn) {
  const srv = await serve(join(repo, 'web'), 0);
  let b = null;
  try {
    b = await launch();
    await b.send('Page.navigate', { url: `http://127.0.0.1:${srv.address().port}/__polish.html` });
    await waitFor(() => evaluate(b, 'window.polishReady === true'), 'the harness page loading');
    return await fn(b);
  } finally {
    if (b) await b.close();
    srv.close();
  }
}

const dataUrl = async (file) => `data:image/png;base64,${(await readFile(file)).toString('base64')}`;

// node tools/polish.mjs ink in.png x,y,w,h [x,y,w,h ...]: ink bounds per box
function inkFile([file, ...boxes]) {
  return withPage(async (b) => {
    const url = await dataUrl(file);
    for (const bx of boxes) {
      const [x, y, w, h] = bx.split(',').map(Number);
      console.log(bx, JSON.stringify(await evaluate(b, `polish.inkOf(${JSON.stringify(url)}, ${JSON.stringify({ x, y, w, h })})`)));
    }
  });
}

// node tools/polish.mjs montage out.png cols a.png b.png ...: pictures side by side
function montageFiles([out, cols, ...files]) {
  return withPage(async (b) => {
    const urls = await Promise.all(files.map(dataUrl));
    await writeFile(out, png(await evaluate(b, `polish.montage(${JSON.stringify(urls)}, ${Number(cols)})`)));
  });
}

// node tools/polish.mjs zoom in.png x y w h scale out.png
function zoomFile([file, x, y, w, h, scale, out]) {
  return withPage(async (b) => {
    const url = await dataUrl(file);
    await writeFile(out, png(await evaluate(b, `polish.zoom(${JSON.stringify(url)}, ${x}, ${y}, ${w}, ${h}, ${scale})`)));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  (argv[0] === 'montage' ? montageFiles(argv.slice(1)) : argv[0] === 'zoom' ? zoomFile(argv.slice(1)) : argv[0] === 'ink' ? inkFile(argv.slice(1)) : run(args(argv))).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
