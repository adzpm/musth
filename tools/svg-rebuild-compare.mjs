// Draws SVG files as they are and as web/svg-rebuild.js rebuilds them, in a
// headless Chromium, and counts the pixels that differ beyond
// anti-aliasing, at the sizes the page draws icons. For checking the
// rebuild against real icons; the files are not part of the repository.
//
//   node tools/svg-rebuild-compare.mjs FOLDER [FOLDER ...]
//
// Prints, per folder, how many files were rebuilt, refused, and drawn the
// same, and lists the ones that differ with the share of pixels.

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { findBrowser } from './picture-exports.mjs';
import { rebuildSvg } from '../web/svg-rebuild.js';

const SIZES = [16, 24, 33, 48];
// A pixel differs when a channel is more than TOLERANCE levels off; a file
// draws the same when no more than SHARE of its pixels differ at any size.
const TOLERANCE = 24;
const SHARE = 0.005;

const dirs = process.argv.slice(2);
if (!dirs.length) {
  console.error('usage: node tools/svg-rebuild-compare.mjs FOLDER [FOLDER ...]');
  process.exit(2);
}
const browser = await findBrowser();
if (!browser) {
  console.error('no headless Chromium found');
  process.exit(3);
}
const profile = await mkdtemp(join(tmpdir(), 'musth-svgcmp-'));
const proc = spawn(browser, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--force-device-scale-factor=1', '--disable-gpu', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
let sock = null;
try {
  const pf = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 400 && !existsSync(pf); i++) await new Promise((r) => setTimeout(r, 50));
  const port = (await readFile(pf, 'utf8')).split('\n')[0];
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page');
  sock = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => {
    sock.onopen = ok;
    sock.onerror = fail;
  });
  let id = 0;
  const pend = new Map();
  sock.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) {
      pend.get(m.id)(m);
      pend.delete(m.id);
    }
  };
  const ev = (expression) => new Promise((ok, fail) => {
    const n = ++id;
    pend.set(n, (m) => (m.error || m.result.exceptionDetails ? fail(new Error(JSON.stringify(m.error || m.result.exceptionDetails).slice(0, 400))) : ok(m.result.result.value)));
    sock.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  await ev(`window.cmp = async (a, b, sizes, tol) => {
    const load = async (text) => { const i = new Image(); i.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(text))); await i.decode(); return i; };
    let ia, ib;
    try { ia = await load(a); } catch { return { worst: -1 }; }
    try { ib = await load(b); } catch { return { worst: 2 }; }
    let worst = 0;
    for (const s of sizes) {
      const px = (img) => { const c = new OffscreenCanvas(s, s); const x = c.getContext('2d'); x.drawImage(img, 0, 0, s, s); return x.getImageData(0, 0, s, s).data; };
      const pa = px(ia), pb = px(ib);
      let n = 0;
      for (let i = 0; i < pa.length; i += 4) if (Math.max(Math.abs(pa[i] - pb[i]), Math.abs(pa[i + 1] - pb[i + 1]), Math.abs(pa[i + 2] - pb[i + 2]), Math.abs(pa[i + 3] - pb[i + 3])) > tol) n++;
      worst = Math.max(worst, n / (s * s));
    }
    return { worst };
  }; true`);
  for (const dir of dirs) {
    const files = [];
    const walk = (p) => {
      for (const f of readdirSync(p)) {
        const q = join(p, f);
        if (statSync(q).isDirectory()) walk(q);
        else if (f.endsWith('.svg')) files.push(q);
      }
    };
    walk(dir);
    let rebuilt = 0, same = 0, original = 0;
    const refused = [];
    const differ = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      let out;
      try {
        out = rebuildSvg(text).svg;
      } catch (e) {
        refused.push(`${f}: ${e.message}`);
        continue;
      }
      rebuilt++;
      const r = await ev(`cmp(${JSON.stringify(text)}, ${JSON.stringify(out)}, ${JSON.stringify(SIZES)}, ${TOLERANCE})`);
      if (r.worst < 0) original++;
      else if (r.worst <= SHARE) same++;
      else differ.push([f, r.worst]);
    }
    console.log(`${dir}: ${files.length} files, ${rebuilt} rebuilt, ${refused.length} refused; drawn the same ${same}, differ ${differ.length}, the original does not draw in the browser ${original}`);
    for (const r of refused) console.log(`  refused ${r}`);
    for (const [f, w] of differ) console.log(`  differs ${f}: ${(w * 100).toFixed(1)} % of pixels at the worst size`);
  }
} finally {
  if (sock) sock.close();
  proc.kill();
  await new Promise((r) => proc.once('exit', r));
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
