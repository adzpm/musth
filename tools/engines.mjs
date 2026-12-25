// The built-in sounds' checksums from JavaScript engines other than Node's,
// for tests/sounds.test.mjs: Firefox (SpiderMonkey, driven over WebDriver
// BiDi with Node's own WebSocket) and JavaScriptCore's command-line shell
// (jsc, on macOS). Each runs web/sfx.js as the page serves it and
// tools/sound-sums.mjs, which has its own SHA-256. Nothing is installed:
// an engine that is not there is reported as missing. The browser gets a
// fresh profile and no network beyond this process's server on 127.0.0.1,
// and is closed on every way out.

import { createServer } from 'node:http';
import { readFile, mkdtemp, rm, writeFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, resolve, extname, normalize as normPath, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { tmpdir, homedir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const web = join(repo, 'web');

// ---------------------------------------------------------------- JavaScriptCore

export function findJsc() {
  if (process.env.MUSTH_JSC) return process.env.MUSTH_JSC;
  const p = '/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc';
  return existsSync(p) ? p : null;
}

export async function jscSums(cases, names) {
  const bin = findJsc();
  if (!bin) throw new Error('no jsc');
  const dir = await mkdtemp(join(tmpdir(), 'musth-jsc-'));
  try {
    const script = join(dir, 'sums.mjs');
    await writeFile(script, `import * as sfx from ${JSON.stringify(join(web, 'sfx.js'))};\nimport { allSums } from ${JSON.stringify(join(here, 'sound-sums.mjs'))};\nprint(JSON.stringify(allSums(sfx, ${JSON.stringify(cases)}, ${JSON.stringify(names)})));\n`);
    const out = await new Promise((ok, fail) => {
      const p = spawn(bin, ['-m', script], { stdio: ['ignore', 'pipe', 'pipe'] });
      let o = '';
      let e = '';
      p.stdout.on('data', (d) => (o += d));
      p.stderr.on('data', (d) => (e += d));
      p.on('error', fail);
      p.on('close', (code) => (code === 0 ? ok(o) : fail(new Error(`jsc exited ${code}: ${e.trim().slice(-400)}`))));
    });
    return JSON.parse(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- Firefox

export async function findFirefox() {
  if (process.env.MUSTH_FIREFOX) return process.env.MUSTH_FIREFOX;
  for (const p of ['/Applications/Firefox.app/Contents/MacOS/firefox', '/usr/bin/firefox', '/usr/lib/firefox/firefox', '/opt/firefox/firefox']) if (existsSync(p)) return p;
  for (const dir of [join(homedir(), 'Library', 'Caches', 'ms-playwright'), join(homedir(), '.cache', 'ms-playwright')]) {
    if (!existsSync(dir)) continue;
    for (const n of (await readdir(dir)).filter((x) => x.startsWith('firefox-')).sort().reverse()) {
      for (const sub of ['firefox/Nightly.app/Contents/MacOS/firefox', 'firefox/firefox']) if (existsSync(join(dir, n, sub))) return join(dir, n, sub);
    }
  }
  return null;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };
function serve() {
  const srv = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (path === '/__sums.html') {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<!doctype html><meta charset="utf-8"><title>sums</title>');
        return;
      }
      const file = path === '/__sums.mjs' ? join(here, 'sound-sums.mjs') : normPath(join(web, path));
      if (path !== '/__sums.mjs' && !file.startsWith(web + sep)) throw new Error('outside');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv)));
}

// Prefs for a browser that only talks to this process: every connection
// goes to a proxy that is not there, except 127.0.0.1; no updates, reports,
// telemetry or first-run pages.
const PREFS = {
  'network.proxy.type': 1,
  'network.proxy.http': '127.0.0.1',
  'network.proxy.http_port': 9,
  'network.proxy.ssl': '127.0.0.1',
  'network.proxy.ssl_port': 9,
  'network.proxy.no_proxies_on': '127.0.0.1',
  'network.proxy.allow_hijacking_localhost': false,
  'app.update.disabledForTesting': true,
  'browser.shell.checkDefaultBrowser': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.enabled': false,
  'browser.startup.homepage_override.mstone': 'ignore',
  'browser.aboutwelcome.enabled': false,
  'extensions.update.enabled': false,
  'media.autoplay.default': 5,
};

export async function firefoxSums(cases, names) {
  const bin = await findFirefox();
  if (!bin) throw new Error('no Firefox');
  const srv = await serve();
  const profile = await mkdtemp(join(tmpdir(), 'musth-firefox-'));
  await writeFile(join(profile, 'user.js'), Object.entries(PREFS).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n') + '\n');
  // Port 0: Firefox picks a free port itself and says which ("WebDriver
  // BiDi listening on ws://…" on stderr, and WebDriverBiDiServer.json in the
  // profile), so no two runs can race for one.
  const proc = spawn(bin, ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', '0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '';
  let heard = '';
  proc.stderr.on('data', (d) => {
    heard += d;
    said = (said + d).slice(-3000);
  });
  let failed = null;
  let exited = false;
  proc.on('error', (e) => (failed = e));
  proc.on('exit', () => (exited = true));
  let ws = null;
  const close = async () => {
    try {
      if (ws) ws.close();
    } catch {
      /* closed */
    }
    const gone = exited ? Promise.resolve() : new Promise((r) => proc.once('exit', r));
    proc.kill();
    srv.close();
    // Gone before its profile is removed; the ceiling only guards a hang.
    const { waitFor } = await import('./polish.mjs');
    let down = false;
    gone.then(() => (down = true));
    await waitFor(() => down, 'Firefox exiting', { ceiling: 60000 }).catch(() => proc.kill('SIGKILL'));
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
  try {
    const { waitFor } = await import('./polish.mjs');
    const stop = () => (failed || exited ? new Error(`Firefox did not start (${bin})${failed ? `: ${failed.message}` : ''}${said.trim() ? `: ${said.trim()}` : ''}`) : null);
    const url = await waitFor(async () => {
      const m = heard.match(/WebDriver BiDi listening on (ws:\/\/[^\s]+)/);
      if (m) return m[1];
      const f = join(profile, 'WebDriverBiDiServer.json');
      if (!existsSync(f)) return null;
      const j = JSON.parse(await readFile(f, 'utf8'));
      return j.ws_port ? `ws://${j.ws_host || '127.0.0.1'}:${j.ws_port}` : null;
    }, `Firefox starting (${bin})`, { stop });
    ws = await waitFor(() => new Promise((ok) => {
      const s = new WebSocket(`${url.replace(/\/$/, '')}/session`);
      s.onopen = () => ok(s);
      s.onerror = () => ok(null);
    }), 'Firefox accepting a session', { stop });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) {
        const { ok, fail } = pending.get(m.id);
        pending.delete(m.id);
        if (m.type === 'error') fail(new Error(`${m.error}: ${m.message}`));
        else ok(m.result);
      }
    };
    const send = (method, params = {}) => new Promise((ok, fail) => {
      const n = ++id;
      pending.set(n, { ok, fail });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
    await send('session.new', { capabilities: {} });
    const tree = await send('browsingContext.getTree', {});
    const context = tree.contexts[0].context;
    await send('browsingContext.navigate', { context, url: `http://127.0.0.1:${srv.address().port}/__sums.html`, wait: 'complete' });
    const r = await send('script.evaluate', {
      expression: `(async () => { const sfx = await import('/sfx.js'); const { allSums } = await import('/__sums.mjs'); return JSON.stringify(allSums(sfx, ${JSON.stringify(cases)}, ${JSON.stringify(names)})); })()`,
      target: { context },
      awaitPromise: true,
    });
    if (r.type !== 'success') throw new Error(`Firefox: ${JSON.stringify(r.exceptionDetails || r).slice(0, 400)}`);
    return JSON.parse(r.result.value);
  } finally {
    await close();
  }
}
