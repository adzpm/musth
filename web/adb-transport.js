// The console over WebUSB, straight from the browser: the page talks adb to
// the console itself (web/adb.js), so it works as plain static files (for
// example from GitHub Pages) with no local server. Same interface as the
// local server's transport (console.js), and the same rules:
//
//   - the scripts, patterns and exit codes come from console-rules.json and
//     every value is checked against its pattern before it reaches a shell
//     (console-rules.js); the decisions about what to put back and what may
//     be removed are console-state.js, the twin of musth/rules.py;
//   - the archive is checked before it is pushed (zipcheck.js);
//   - it is pushed under a random /tmp name, unpacked beside the theme
//     folder and swapped in by the install script; only then is the record
//     kept and the theme applied. Closing the page half-way leaves either
//     the old copy or the new one, never half of one, and never a half-set
//     active theme;
//   - what to put back is remembered per console (adb serial), in this
//     browser's storage.
//
// The browser asks for a device only when Connect is clicked; later visits
// reuse that permission (navigator.usb.getDevices) without asking again.

import { AdbConnection, AdbError, openUsb, findAdbInterface, ADB_CLASS, ADB_SUBCLASS, ADB_PROTOCOL } from './adb.js';
import { makeRules } from './console-rules.js';
import { planSend, afterInstall, offerPutBack, planRestore, planRemove } from './console-state.js';
import { checkArchive } from './zipcheck.js';

export const USB_FILTERS = [{ classCode: ADB_CLASS, subclassCode: ADB_SUBCLASS, protocolCode: ADB_PROTOCOL }];
const STORE = 'musth.console.v1:';

// A failure with the state the status line shows for it.
class StateError extends Error {
  constructor(state, message) {
    super(message);
    this.state = state;
  }
}

const KIND_STATE = { busy: 'claimed', auth: 'auth', timeout: 'stalled', 'no-interface': 'no-interface' };

function hex(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// A stored record is data from storage, not trusted: only the expected
// shapes are kept (and every value is checked again before any command).
function cleanRecord(r) {
  const out = {};
  if (!r || typeof r !== 'object') return out;
  if (r.previous && typeof r.previous.active === 'string') out.previous = { active: r.previous.active, font: typeof r.previous.font === 'string' ? r.previous.font : '' };
  if (typeof r.applied === 'string') out.applied = r.applied;
  if (typeof r.session === 'string') out.session = r.session;
  if (Array.isArray(r.installed)) out.installed = r.installed.filter((f) => typeof f === 'string').slice(0, 200);
  return out;
}

export function usbTransport({ usb = globalThis.navigator && globalThis.navigator.usb, storage = globalThis.localStorage, rules = null, timeouts = {} } = {}) {
  let R = rules ? makeRules(rules) : null;
  const loadRules = async () => {
    if (!R) {
      const res = await fetch(new URL('console-rules.json', import.meta.url));
      if (!res.ok) throw new Error('could not load console-rules.json');
      R = makeRules(await res.json());
    }
    return R;
  };
  const T = { install: 180000, apply: 90000, status: 20000, shot: 30000, ...timeouts };
  let conn = null;
  let device = null;
  let preferred = null;
  let running = false;
  let last = null;

  if (usb) {
    usb.addEventListener('disconnect', (e) => {
      if (e.device === device && conn) conn.fail(new AdbError('closed', 'the console was unplugged'));
    });
  }
  // A hidden page lets go of the console (between actions), so the desktop
  // adb or another tab can have it; the next check takes it back if free.
  if (globalThis.document && globalThis.addEventListener) {
    const release = () => {
      if (!running && conn) {
        conn.close();
        conn = null;
      }
    };
    document.addEventListener('visibilitychange', () => document.hidden && release());
    addEventListener('pagehide', release);
  }

  const record = (serial) => {
    try {
      return cleanRecord(JSON.parse(storage.getItem(STORE + serial) || '{}'));
    } catch {
      return {};
    }
  };
  const keep = (serial, rec) => {
    try {
      storage.setItem(STORE + serial, JSON.stringify(rec));
    } catch {
      // storage full or blocked: put back is then not offered
    }
  };

  async function connection() {
    if (conn && !conn.error) return conn;
    conn = null;
    const all = (await usb.getDevices()).filter((d) => findAdbInterface(d));
    let d = all.find((x) => x === preferred);
    if (!d && all.length === 1) d = all[0];
    if (!d) {
      if (all.length > 1) throw new StateError('several', 'more than one adb device is allowed and plugged in; unplug the others or press Connect and pick one');
      const chosenBefore = storage.getItem(STORE + 'chosen') === '1';
      throw new StateError(chosenBefore ? 'no-device' : 'no-device-chosen', chosenBefore ? 'no console connected' : 'no console chosen yet');
    }
    try {
      const io = await openUsb(d);
      const c = new AdbConnection(io, { timeouts });
      await c.connect();
      device = d;
      conn = c;
      return c;
    } catch (e) {
      if (e instanceof AdbError && KIND_STATE[e.kind]) throw new StateError(KIND_STATE[e.kind], e.message);
      throw e;
    }
  }

  const serialOf = (d) => d.serialNumber || `usb-${d.vendorId.toString(16)}-${d.productId.toString(16)}`;

  // Run a rules script. The exit code comes from the shell protocol when
  // the console offers it; otherwise (muOS 2606.0's adbd offers no
  // features at all) from a marker line, as the local server does.
  async function run(c, name, values, timeout = 60000) {
    const cmd = R.script(name, values);
    let body;
    let rc;
    if (c.shellV2) {
      const r = await c.exec(cmd, { timeout });
      if (r.code === null) throw new Error('the console did not finish the command (was the cable pulled?)');
      body = r.output;
      rc = r.code;
    } else {
      const RC = R.json.exitMarker;
      const text = (await c.shell(`(${cmd}); echo "${RC}$?"`, { timeout })).replace(/\r/g, '');
      const at = text.lastIndexOf(RC);
      if (at < 0) throw new Error('the console did not finish the command (was the cable pulled?)');
      rc = Number.parseInt(text.slice(at + RC.length), 10);
      body = text.slice(0, at);
    }
    if (rc !== 0) throw new Error(R.exitText(rc) || body.trim() || `the command failed (exit ${rc})`);
    return body;
  }

  async function readStatus(c) {
    const lines = (await run(c, 'status', {}, T.status)).split('\n');
    return { connected: true, serial: serialOf(device), active: (lines[0] || '').trim(), font: (lines[1] || '').trim() };
  }

  // One thing at a time over the cable; a status check during an action
  // reports "busy" instead of waiting.
  async function exclusive(fn) {
    if (running) throw new StateError('busy', 'busy with the last action');
    running = true;
    try {
      await loadRules();
      const c = await connection();
      return await fn(c);
    } catch (e) {
      if (e instanceof AdbError && KIND_STATE[e.kind]) throw new StateError(KIND_STATE[e.kind], e.message);
      throw e;
    } finally {
      running = false;
    }
  }

  return {
    name: 'WebUSB in this browser',
    kind: 'usb',
    available: Boolean(usb),
    unavailableText: 'This browser cannot reach USB devices (no WebUSB). Use desktop Chrome, Edge, Opera or another Chromium browser; Firefox and Safari do not have it. Or run python3 server.py and open the page it serves.',
    needsConnect: true,

    // Only ever called from a click on Connect: it opens the browser's own
    // device chooser, so requestDevice is the first thing it does.
    async connect() {
      const d = await usb.requestDevice({ filters: USB_FILTERS });
      preferred = d;
      try {
        storage.setItem(STORE + 'chosen', '1');
      } catch {
        // not remembered; harmless
      }
      if (conn && device !== d) {
        conn.close();
        conn = null;
      }
      return d;
    },

    async status() {
      if (!usb) return { state: 'no-webusb', connected: false };
      if (running) return { ...(last || { connected: false }), state: 'busy' };
      try {
        const s = await exclusive(readStatus);
        const rec = record(s.serial);
        last = { state: 'ok', ...s, previous: offerPutBack(rec, s.active), installed: rec.installed || [] };
        return last;
      } catch (e) {
        last = null;
        return { state: e.state || 'error', connected: false, message: e.message };
      }
    },

    send: (name, zip, session) => exclusive(async (c) => {
      const folder = R.folderFor(name);
      const bytes = new Uint8Array(zip instanceof Uint8Array ? zip : await new Response(zip).arrayBuffer());
      try {
        checkArchive(bytes, R.json.archive);
      } catch (e) {
        throw new Error(`not sent: ${e.message}`);
      }
      const before = await readStatus(c);
      const serial = before.serial;
      // Worked out first, kept only once the install has succeeded.
      const planned = planSend(record(serial), before, typeof session === 'string' ? session.slice(0, 64) : '');
      const upload = `/tmp/musth-upload-${hex(4)}.muxthm`;
      R.script('rmTmp', { path: upload });
      try {
        const sync = await c.sync();
        try {
          await sync.push(upload, bytes);
        } finally {
          await sync.close();
        }
      } catch (e) {
        await run(c, 'rmTmp', { path: upload }).catch(() => {});
        throw e;
      }
      await run(c, 'install', { folder, upload }, T.install);
      keep(serial, afterInstall(planned, folder));
      await run(c, 'apply', { folder }, T.apply);
      return { installed: folder };
    }),

    capture: () => exclusive(async (c) => {
      await run(c, 'shot', { shot: R.shotFile }, T.shot);
      const sync = await c.sync();
      let png;
      try {
        png = await sync.pull(R.shotFile);
      } finally {
        await sync.close();
      }
      await run(c, 'rmTmp', { path: R.shotFile }).catch(() => {});
      return new Blob([png], { type: 'image/png' });
    }),

    putBack: () => exclusive(async (c) => {
      const now = await readStatus(c);
      const [verdict, info, rec] = planRestore(record(now.serial), now.active);
      if (verdict === 'refuse') {
        keep(now.serial, rec);
        throw new Error(info);
      }
      if (info.font) await run(c, 'applyFont', { folder: info.active, font: info.font }, T.apply);
      else await run(c, 'apply', { folder: info.active }, T.apply);
      keep(now.serial, rec);
      return { active: info.active };
    }),

    remove: (folder) => exclusive(async (c) => {
      if (typeof folder !== 'string' || !folder.startsWith(R.prefix)) throw new Error('only musth- themes can be removed');
      const now = await readStatus(c);
      const [ok, message, rec] = planRemove(record(now.serial), folder, now.active);
      if (!ok) throw new Error(message);
      R.folderFor(folder.slice(R.prefix.length));
      await run(c, 'remove', { folder });
      keep(now.serial, rec);
      return { removed: folder };
    }),

    // For tests and the page's unload: drop the connection.
    close() {
      if (conn) conn.close();
      conn = null;
    },
  };
}
