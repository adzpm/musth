// The PNG pictures musth exports (picture-menu pictures, wallpapers, boot,
// charge, reboot and shutdown pictures, the Theme Picker preview), for the
// bundled variants and a set of edited themes that cover every kind, as
// SHA-256 per archive entry. They are drawn by the page in a browser, so
// this runs a headless Chromium over its DevTools protocol.
//
//   node tools/picture-exports.mjs WEB_DIR [OUT.json]
//
// The browser: $MUSTH_CHROME, else Playwright's headless shell, else
// google-chrome, chromium or chromium-browser on the PATH. The theme set is
// built by pictureThemes() from the variants of WEB_DIR, so two web folders
// (main's and a branch's) export the same themes.

import { createServer } from 'node:http';
import { readFile, readdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname, normalize as normPath, sep, dirname, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));

// A headless Chromium to drive, or null.
export async function findBrowser() {
  if (process.env.MUSTH_CHROME && existsSync(process.env.MUSTH_CHROME)) return process.env.MUSTH_CHROME;
  for (const cache of [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')]) {
    if (!existsSync(cache)) continue;
    const shells = (await readdir(cache)).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse();
    for (const s of shells) {
      for (const sub of ['chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chrome-headless-shell-mac-x64/chrome-headless-shell', 'chrome-headless-shell-linux64/chrome-headless-shell']) {
        if (existsSync(join(cache, s, sub))) return join(cache, s, sub);
      }
    }
  }
  for (const name of ['google-chrome', 'chromium', 'chromium-browser']) {
    const r = spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  return null;
}

// zlib data of `raw` in stored (uncompressed) blocks: the same bytes from
// every zlib build, so a picture's data URL, and its hash in
// tests/vectors/picture-ops/, does not depend on the Node it was made with.
function storedZlib(raw) {
  const parts = [Buffer.from([0x78, 0x01])];
  for (let at = 0; at < raw.length || at === 0; at += 65535) {
    const n = Math.min(65535, raw.length - at);
    const head = Buffer.alloc(5);
    head[0] = at + n >= raw.length ? 1 : 0;
    head.writeUInt16LE(n, 1);
    head.writeUInt16LE(~n & 0xffff, 3);
    parts.push(head, raw.subarray(at, at + n));
    if (n === 0) break;
  }
  let a = 1, b = 0;
  for (const x of raw) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(((b << 16) | a) >>> 0);
  parts.push(sum);
  return Buffer.concat(parts);
}

// A W x H PNG data URL (a plain diagonal ramp), for the picture kinds and
// icons of one's own.
export function rampPng(W = 640, H = 480) {
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const o = y * (W * 3 + 1) + 1 + x * 3;
      raw[o] = (x * 255) / W; raw[o + 1] = (y * 255) / H; raw[o + 2] = 128;
    }
  }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', storedZlib(raw)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

// The themes to export: every bundled variant, and edits of them that
// cover each picture kind: a horizontal and a vertical gradient wallpaper
// with decoration, every per-screen wallpaper kind, a picture wallpaper,
// picture boot pictures, the Pictures main menu with each backdrop, and
// icons of one's own on it with a charging-screen font.
export async function pictureThemes(web) {
  const files = JSON.parse(await readFile(join(web, 'variants', 'index.json'), 'utf8'));
  const v = {};
  for (const f of files) v[f.replace(/\.json$/, '')] = JSON.parse(await readFile(join(web, 'variants', f), 'utf8'));
  const out = Object.entries(v).map(([name, t]) => [name, t]);
  const edit = (name, base, fn) => {
    const t = structuredClone(v[base]);
    fn(t);
    out.push([name, t]);
  };
  const img = rampPng();
  const wall = (t) => (t.wallpaper = t.wallpaper || {});
  edit('paper-hgrad-decor', '1-paper', (t) => Object.assign(wall(t), { mode: 'gradient', direction: 'horizontal', decor: true }));
  edit('ledger-vgrad-decor', '8-ledger', (t) => Object.assign(wall(t), { mode: 'gradient', direction: 'vertical', decor: true }));
  edit('mustard-screens', '2-mustard', (t) => {
    const w = wall(t);
    w.screens = { ...(w.screens || {}), content: { kind: 'gradient', direction: 'vertical', decor: true }, settings: { kind: 'flat', decor: false }, apps: { kind: 'gradient', direction: 'horizontal', decor: false }, info: { kind: 'image', image: img, decor: true }, charge: { kind: 'flat', decor: true } };
  });
  edit('noir-picture', '3-noir', (t) => {
    Object.assign(wall(t), { mode: 'image', image: img, darken: 40, decor: false });
    t.boot = t.boot || {};
    t.boot.bootlogo = { ...(t.boot.bootlogo || {}), kind: 'image', image: img };
    t.boot.shutdown = { ...(t.boot.shutdown || {}), kind: 'image', image: img };
  });
  edit('rail-picture-decor', '4-rail', (t) => Object.assign(wall(t), { mode: 'image', image: img, decor: true }));
  edit('frost-backdrop', '6-frost', (t) => {
    t.menu = { ...(t.menu || {}), backdrop: img };
  });
  // Icons of one's own on the menu pictures, a PNG and an SVG, and a font of
  // its own for the charging screen.
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#fff"/></svg>';
  edit('marquee-own-icons', '5-marquee', (t) => {
    t.font = { ...(t.font || {}), charge: 'atkinson' };
    t.icons = { ...(t.icons || {}), custom: { 'muxlaunch/explore': rampPng(48, 48), 'muxlaunch/apps': `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` } };
  });
  return out;
}

// { path: sha256 } of the PNG entries of a zip.
export function pngHashes(zip) {
  const b = Buffer.from(zip);
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  const n = b.readUInt16LE(e + 10);
  let p = b.readUInt32LE(e + 16);
  const out = {};
  for (let i = 0; i < n; i++) {
    const method = b.readUInt16LE(p + 10), csize = b.readUInt32LE(p + 20), nlen = b.readUInt16LE(p + 28), xlen = b.readUInt16LE(p + 30), clen = b.readUInt16LE(p + 32), off = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (!name.endsWith('.png')) continue;
    const ln = b.readUInt16LE(off + 26), lx = b.readUInt16LE(off + 28);
    const data = b.subarray(off + 30 + ln + lx, off + 30 + ln + lx + csize);
    out[name] = createHash('sha256').update(method === 8 ? inflateRawSync(data) : data).digest('hex');
  }
  return out;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.ttf': 'font/ttf', '.otf': 'font/otf', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css', '.txt': 'text/plain', '.wav': 'audio/wav' };
const PAGE = '<!doctype html><meta charset="utf-8"><meta name="musth-token" content="off"><body><script type="module">import \'/__px/page.js\';</script>';

// { browser, themes: { name: { path: sha256 } } } for the web folder.
export async function exportPictures(webDir, browser, { log = () => {} } = {}) {
  const web = resolve(webDir);
  const srv = createServer(async (req, res) => {
    try {
      const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p === '/__px.html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(PAGE); }
      const f = p === '/__px/page.js' ? join(here, 'picture-exports-page.js') : normPath(join(web, p));
      if (p !== '/__px/page.js' && !f.startsWith(web + sep)) throw new Error('outside');
      const body = await readFile(f);
      res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const port = srv.address().port;
  const profile = await mkdtemp(join(tmpdir(), 'musth-px-'));
  const proc = spawn(browser, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--force-device-scale-factor=1', '--disable-gpu', '--no-first-run', '--no-sandbox', 'about:blank'], { stdio: 'ignore' });
  const ws = { sock: null };
  try {
    const pf = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 400 && !existsSync(pf); i++) await new Promise((r) => setTimeout(r, 50));
    const dport = (await readFile(pf, 'utf8')).split('\n')[0];
    const version = (await (await fetch(`http://127.0.0.1:${dport}/json/version`)).json()).Browser;
    const page = (await (await fetch(`http://127.0.0.1:${dport}/json/list`)).json()).find((x) => x.type === 'page');
    ws.sock = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.sock.onopen = ok; ws.sock.onerror = fail; });
    let id = 0;
    const pend = new Map();
    ws.sock.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const { ok, fail } = pend.get(m.id); pend.delete(m.id); m.error ? fail(new Error(m.error.message)) : ok(m.result); } };
    const send = (method, params = {}) => new Promise((ok, fail) => { const n = ++id; pend.set(n, { ok, fail }); ws.sock.send(JSON.stringify({ id: n, method, params })); });
    const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 600)); return r.result.value; };
    await send('Runtime.enable');
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/__px.html` });
    for (let i = 0; i < 400 && !(await ev('window.pxReady === true').catch(() => false)); i++) await new Promise((r) => setTimeout(r, 50));
    const themes = {};
    for (const [name, t] of await pictureThemes(web)) {
      const b64 = await ev(`px.archive(${JSON.stringify(t)})`);
      themes[name] = pngHashes(Buffer.from(b64, 'base64'));
      log(`${name}: ${Object.keys(themes[name]).length} pictures`);
    }
    return { browser: version, themes };
  } finally {
    if (ws.sock) ws.sock.close();
    proc.kill();
    srv.close();
    await new Promise((r) => setTimeout(r, 200));
    await rm(profile, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [web, out] = process.argv.slice(2);
  const browser = await findBrowser();
  if (!browser) {
    console.error('no headless Chromium found (set MUSTH_CHROME)');
    process.exit(3);
  }
  const r = await exportPictures(web, browser, { log: (s) => console.error(s) });
  const text = JSON.stringify(r, null, 2) + '\n';
  if (out) await writeFile(out, text);
  else process.stdout.write(text);
}
