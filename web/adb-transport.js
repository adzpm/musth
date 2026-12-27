// The console over WebUSB, straight from the browser: the page talks adb to
// the console itself (web/adb.js), so it works as plain static files (for
// example from https://musth.adz.pm/) with no local server. Same interface as the
// local server's transport (console.js), and the same rules:
//
//   - the scripts, patterns and exit codes come from console-rules.json and
//     every value is checked against its pattern before it reaches a shell
//     (console-rules.js); the decisions about what to put back and what may
//     be removed are console-state.js, the twin of musth/rules.py;
//   - the archive is checked before it is pushed (zipcheck.js);
//   - it is pushed under a random /tmp name, unpacked beside the theme
//     folder and swapped in by the install script, which holds the
//     console's install lock meanwhile; only then is the record kept and
//     the theme applied. A send is refused while the console reports an
//     install running, and a lost install answer is settled only once it
//     has finished. Closing the page half-way leaves either
//     the old copy or the new one, never half of one, and never a half-set
//     active theme;
//   - what to put back is remembered per console (adb serial), in this
//     browser's storage.
//
// The browser asks for a device only when Connect is clicked. The USB grant
// belongs to the page's origin, which other pages may share wherever a copy
// is hosted, so by default the page forgets the console when it is
// done with it (USBDevice.forget): when it is unplugged, when the page is
// closed or frozen, when another console is chosen, and after a while
// without console actions. "Remember this console
// in this browser" keeps the grant; it is off unless the user turns it on.
// Everything read from storage is treated as untrusted input.

import { AdbConnection, AdbError, openUsb, findAdbInterface, ADB_CLASS, ADB_SUBCLASS, ADB_PROTOCOL } from './adb.js';
import { makeRules } from './console-rules.js';
import { planSend, afterInstall, offerPutBack, planRestore, planRemove, askBeforeReplacing, markPending, settle } from './console-state.js';
import { checkArchive } from './zipcheck.js';

export const USB_FILTERS = [{ classCode: ADB_CLASS, subclassCode: ADB_SUBCLASS, protocolCode: ADB_PROTOCOL }];
const STORE = 'musth.console.v1:';
// Without console actions for this long, an unremembered console is let go
// and forgotten; the next action asks through Connect again.
export const IDLE_FORGET_MS = 10 * 60 * 1000;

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
  if (typeof r.pending === 'string') out.pending = r.pending;
  if (out.pending && typeof r.pendingUpload === 'string' && /^musth-upload-[0-9a-f]{8}\.muxthm$/.test(r.pendingUpload)) out.pendingUpload = r.pendingUpload;
  return out;
}

export function usbTransport({ usb = globalThis.navigator && globalThis.navigator.usb, storage = globalThis.localStorage, rules = null, timeouts = {}, channel = globalThis.BroadcastChannel ? new globalThis.BroadcastChannel('musth-console') : null, idleForgetMs = IDLE_FORGET_MS, clock = globalThis } = {}) {
  // `clock` keeps the time limits and the idle timer ({ setTimeout,
  // clearTimeout }): the browser's own unless a test drives the time.
  let R = rules ? makeRules(rules) : null;
  // Neither the channel nor the idle timer may keep Node (the tests) alive.
  if (channel && channel.unref) channel.unref();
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
  // The connection opened last, kept after a drop until its close is done.
  let lastConn = null;
  let device = null;
  let preferred = null;
  let running = false; // an action or a status check is using the cable
  let actions = 0; // actions running or waiting
  let chain = Promise.resolve();
  let statusRun = null;
  let last = null;
  let releaseWhenIdle = false;
  let idleTimer = null;
  // Which plugging-in of which console the cable is on: a new number when a
  // different device is opened, or the same one again after it was
  // unplugged. Status answers and assets carry it, so the page can drop
  // what it read from a console that has since gone.
  let link = 0;
  let linkDevice = null;
  // Devices the page forgot itself (a browser may tell of a forgotten
  // device as of one unplugged): the guide does not call those unplugged.
  const forgotten = new WeakSet();

  const remembered = () => {
    try {
      return storage.getItem(STORE + 'remember') === '1';
    } catch {
      return false;
    }
  };
  const canForget = (d) => Boolean(d && typeof d.forget === 'function');

  // Drop the connection; unless the console is remembered, also forget the
  // grant so other pages of the origin cannot reach it.
  // Every console the page holds a grant for: the one it is connected to,
  // and the one chosen through Connect, which may never have connected (the
  // desktop adb holding it, a console not answering) and is then nowhere
  // else. All are forgotten at once, with no wait before any of them: on
  // pagehide nothing after a wait is sure to run.
  async function letGo({ forget = !remembered() } = {}) {
    const held = [...new Set([device, preferred].filter(Boolean))];
    if (conn) conn.close();
    conn = null;
    if (forget && held.length) {
      for (const d of held) forgotten.add(d);
      device = null;
      preferred = null;
      linkDevice = null;
      await Promise.all(held.filter(canForget).map((d) => d.forget().catch(() => {})));
    }
  }
  const touch = () => {
    clock.clearTimeout(idleTimer);
    if (idleForgetMs > 0) {
      idleTimer = clock.setTimeout(() => {
        if (!running && !remembered()) letGo();
      }, idleForgetMs);
      if (idleTimer.unref) idleTimer.unref();
    }
  };

  if (usb) {
    usb.addEventListener('disconnect', (e) => {
      if (e.device !== device && e.device !== preferred) return;
      if (conn) conn.fail(new AdbError('closed', 'the console was unplugged'));
      conn = null;
      linkDevice = null;
      if (!remembered() && canForget(e.device)) e.device.forget().catch(() => {});
      device = null;
    });
  }

  // Another tab of this page holding the console answers when asked, so a
  // second tab can say so instead of blaming the desktop adb.
  if (channel) {
    channel.onmessage = (e) => {
      if (e.data === 'who' && conn && !conn.error) channel.postMessage('mine');
    };
  }
  const otherTabHolds = () => new Promise((resolve) => {
    if (!channel) return resolve(false);
    const probe = new globalThis.BroadcastChannel('musth-console');
    if (probe.unref) probe.unref();
    const done = (v) => {
      clock.clearTimeout(timer);
      probe.close();
      resolve(v);
    };
    probe.onmessage = (e) => e.data === 'mine' && done(true);
    const timer = clock.setTimeout(() => done(false), 300);
    probe.postMessage('who');
  });

  // A hidden page lets go of the console between actions (retried when a
  // running one ends), so the desktop adb or another tab can have it; a page
  // that is closed also forgets it unless remembered.
  if (globalThis.document && globalThis.addEventListener) {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return;
      if (running) releaseWhenIdle = true;
      else letGo({ forget: false });
    });
    addEventListener('pagehide', () => letGo());
    // A page frozen in the background may be discarded without a pagehide;
    // it lets go and forgets (unless remembered) when it is frozen.
    document.addEventListener('freeze', () => letGo());
  }

  // Storage is shared with every page of the origin: what is read from it is
  // checked, and a record is kept only for a console with a USB serial (two
  // consoles without one would otherwise share a record).
  const record = (serial) => {
    if (!serial) return {};
    try {
      return cleanRecord(JSON.parse(storage.getItem(STORE + serial) || '{}'));
    } catch {
      return {};
    }
  };
  const keep = (serial, rec) => {
    if (!serial) return;
    try {
      storage.setItem(STORE + serial, JSON.stringify(rec));
    } catch {
      // storage full or blocked: put back is then not offered
    }
  };

  async function connection() {
    if (conn && !conn.error) return conn;
    conn = null;
    // A connection that was just dropped is still telling the console CLSE
    // and then closes the device: a new one opened meanwhile would be
    // closed under it.
    if (lastConn && lastConn.error) await lastConn.gone;
    const all = (await usb.getDevices()).filter((d) => findAdbInterface(d));
    let d = all.find((x) => x === preferred);
    if (!d && all.length === 1) d = all[0];
    if (!d) {
      if (all.length > 1) throw new StateError('several', 'more than one adb device is allowed and plugged in; unplug the others or press Connect and pick one');
      throw new StateError('no-device-chosen', 'no console chosen; press Connect');
    }
    try {
      const io = await openUsb(d);
      const c = new AdbConnection(io, { timeouts, clock });
      lastConn = c;
      await c.connect();
      if (d !== linkDevice) {
        linkDevice = d;
        link++;
      }
      c.link = link;
      device = d;
      conn = c;
      return c;
    } catch (e) {
      if (e instanceof AdbError && e.kind === 'busy' && (await otherTabHolds())) {
        throw new StateError('other-tab', 'another tab of this page is using the console; use that tab or close it');
      }
      if (e instanceof AdbError && KIND_STATE[e.kind]) throw new StateError(KIND_STATE[e.kind], e.message);
      throw e;
    }
  }

  // A real USB serial, or null (records are then not kept).
  const serialOf = (d) => (d && typeof d.serialNumber === 'string' && d.serialNumber ? d.serialNumber : null);

  // Run a rules script. The exit code comes from the shell protocol when
  // the console offers it; otherwise (muOS 2606.0's adbd offers no
  // features at all) from the last marker line, as the local server does.
  async function run(c, name, values, timeout = 60000, maxBytes = undefined) {
    const cmd = R.script(name, values);
    let body;
    let rc;
    if (c.shellV2) {
      const r = await c.exec(cmd, { timeout, maxBytes });
      if (r.code === null) throw new Error('the console did not finish the command (was the cable pulled?)');
      body = r.output;
      rc = r.code;
    } else {
      const RC = R.json.exitMarker;
      const text = (await c.shell(`(${cmd}); echo "${RC}$?"`, { timeout, maxBytes: maxBytes && maxBytes + 64 })).replace(/\r/g, '');
      const at = text.lastIndexOf(RC);
      if (at < 0) throw new Error('the console did not finish the command (was the cable pulled?)');
      rc = Number.parseInt(text.slice(at + RC.length), 10);
      if (!Number.isInteger(rc)) throw new Error('the console did not finish the command (was the cable pulled?)');
      body = text.slice(0, at);
    }
    if (rc !== 0) {
      // The console's own answer (a refusal), unlike a lost one.
      // Never what the script printed (a read's hex stream, say).
      const err = new Error(R.exitText(rc) || `the command failed on the console (exit ${rc})`);
      err.exitCode = rc;
      throw err;
    }
    return body;
  }

  async function readStatus(c) {
    return { connected: true, serial: serialOf(device), link: c.link, ...R.parseStatus(await run(c, 'status', {}, T.status)) };
  }

  // A settled install note as the page shows it: a refusal carries the
  // console's reason.
  const withText = (o) => (o.result === 'refused' ? { ...o, text: R.exitText(o.code) || `exit ${o.code}` } : o);

  async function exists(c, folder) {
    return (await run(c, 'exists', { folder })).trim() === 'yes';
  }

  // One thing at a time over the cable. Actions queue behind whatever runs
  // (a status check included); a status check during an action says busy.
  async function onCable(fn) {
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
      if (!actions) idle();
    }
  }
  // Nothing on the cable: a page hidden meanwhile lets go now.
  function idle() {
    if (releaseWhenIdle && globalThis.document && document.hidden) {
      releaseWhenIdle = false;
      letGo({ forget: false });
    }
  }
  function action(fn) {
    actions++;
    touch();
    const job = chain.then(() => onCable(fn)).finally(() => {
      actions--;
      touch();
      if (!actions && !running) idle();
    });
    chain = job.catch(() => {});
    return job;
  }

  return {
    name: 'WebUSB in this browser',
    kind: 'usb',
    available: Boolean(usb),
    unavailableText: 'This browser cannot reach USB devices (no WebUSB). Use desktop Chrome, Edge, Opera or another Chromium browser; Firefox and Safari do not have it. Or run python3 server.py and open the page it serves.',
    needsConnect: true,
    forgotByPage: (d) => forgotten.has(d),

    // Whether the console's grant is kept in this browser between sessions.
    get remember() {
      return remembered();
    },
    set remember(on) {
      try {
        if (on) storage.setItem(STORE + 'remember', '1');
        else storage.removeItem(STORE + 'remember');
      } catch {
        // not kept; the default (forget) applies
      }
    },
    // Whether this browser can forget a grant by itself (Chrome 101 and later).
    get canForget() {
      return Boolean(globalThis.USBDevice && globalThis.USBDevice.prototype && typeof globalThis.USBDevice.prototype.forget === 'function') || canForget(device || preferred);
    },
    forgetHelp: 'This browser cannot forget the console by itself: remove it in the site settings (the icon left of the address, Site settings, USB devices).',

    // Only ever called from a click on Connect: it opens the browser's own
    // device chooser, so requestDevice is the first thing it does.
    async connect() {
      const d = await usb.requestDevice({ filters: USB_FILTERS });
      const others = [...new Set([device, preferred].filter((x) => x && x !== d))];
      if (conn && device !== d) {
        conn.close();
        conn = null;
      }
      if (device !== d) device = null;
      // Another console chosen instead: unless remembered, the grant for
      // the one before goes now, not at some later let-go that no longer
      // knows of it.
      if (!remembered()) for (const o of others.filter(canForget)) o.forget().catch(() => {});
      preferred = d;
      touch();
      return d;
    },

    // Let go of the console and forget it now (unless remembered).
    async disconnect() {
      await chain;
      await letGo({ forget: true });
    },

    async status() {
      if (!usb) return { state: 'no-webusb', connected: false };
      if (actions) return { ...(last || { connected: false }), state: 'busy' };
      if (statusRun) return statusRun;
      statusRun = (async () => {
        try {
          const s = await onCable(async (c) => {
            const st = await readStatus(c);
            let rec = record(st.serial);
            let settled = null;
            if (rec.pending) {
              // An install whose answer was lost: settled only once the
              // console has finished it.
              const r = await settle(rec, st, (folder) => exists(c, folder));
              if (r.rec !== rec) keep(st.serial, r.rec);
              rec = r.rec;
              settled = r.outcome && r.outcome.result !== 'installing' ? withText(r.outcome) : null;
            }
            return { ...st, rec, settled };
          });
          const { rec, settled, ...st } = s;
          last = { state: 'ok', ...st, previous: offerPutBack(rec, st.active), installed: rec.installed || [], pending: rec.pending || null, records: Boolean(st.serial) };
          // A settled note is told once, with this answer only.
          return settled ? { ...last, settled } : last;
        } catch (e) {
          last = null;
          return { state: e.state || 'error', connected: false, message: e.message };
        } finally {
          statusRun = null;
        }
      })();
      return statusRun;
    },

    // { replace: true } after the user said yes to replacing a musth- folder
    // this browser did not send (the error has code 'exists' otherwise).
    send: (name, zip, session, { replace = false } = {}) => action(async (c) => {
      const folder = R.folderFor(name);
      const bytes = new Uint8Array(zip instanceof Uint8Array ? zip : await new Response(zip).arrayBuffer());
      try {
        checkArchive(bytes, R.json.archive);
      } catch (e) {
        throw new Error(`not sent: ${e.message}`);
      }
      const before = await readStatus(c);
      // Never over an install still running (one whose answer was lost).
      if (before.installing !== null) {
        const err = new Error(R.message('installing', { age: before.installing }));
        err.code = 'installing';
        throw err;
      }
      const serial = before.serial;
      const rec = record(serial);
      if (!replace && askBeforeReplacing(rec, folder, await exists(c, folder))) {
        const err = new Error(`${folder} is already on the console and was not sent from this browser`);
        err.code = 'exists';
        err.folder = folder;
        throw err;
      }
      // Worked out first, kept only once the install has succeeded; the
      // pending note settles a lost answer on the next status.
      const planned = planSend(rec, before, typeof session === 'string' ? session.slice(0, 64) : '');
      const upload = `/tmp/musth-upload-${hex(4)}.muxthm`;
      R.script('rmTmp', { path: upload });
      // Uploads left by an install that never ran sit in the console's RAM.
      await run(c, 'clearUploads', {});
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
      keep(serial, markPending(rec, folder, upload.slice('/tmp/'.length)));
      try {
        await run(c, 'install', { folder, upload }, T.install);
      } catch (e) {
        // A refusal from the script changes nothing on the console.
        if (e.exitCode !== undefined) {
          keep(serial, rec);
          throw e;
        }
        // A lost answer (a time limit, a dropped connection, no exit code):
        // the install may still be running; the pending note is settled
        // once the console has finished it.
        const err = new Error(R.message('lostInstall', { folder, reason: e && e.message ? e.message.replace(/[.;].*$/s, '') : String(e) }));
        err.code = 'lost';
        err.folder = folder;
        throw err;
      }
      keep(serial, afterInstall(planned, folder));
      await run(c, 'apply', { folder }, T.apply);
      return { installed: folder };
    }),

    // The console's screen as a PNG: written to /tmp by the frontend's own
    // capture tool, read back by readTmp as hex text with a cap (the same
    // path as musth/console.py), decoded in memory, and removed.
    capture: () => action(async (c) => {
      try {
        await run(c, 'shot', { shot: R.shotFile }, T.shot);
        let text;
        try {
          text = await run(c, 'readTmp', { path: R.shotFile, limit: String(R.shotLimit) }, T.shot, R.hexCap(R.shotLimit));
        } catch (e) {
          // Cut off at the cap: more than a screenshot can be.
          if (e instanceof AdbError && /printed too much/.test(e.message)) throw new Error(R.json.exitCodes['14']);
          throw e;
        }
        return new Blob([R.decodeHex(text, R.shotLimit)], { type: 'image/png' });
      } finally {
        await run(c, 'rmTmp', { path: R.shotFile }).catch(() => {});
      }
    }),

    // One of the console's own fonts or icons (assets in the rules), read
    // into memory for the preview: copied by the asset script from its fixed
    // folder into a fresh /tmp/musth- folder, read back by readTmp as hex text with
    // a cap on what is read (the same path as musth/console.py), decoded and
    // removed. { kind, bytes, link }; nothing is stored.
    asset: (name) => action(async (c) => {
      if (!R.assets.includes(name)) throw new Error('refused: not an asset musth reads');
      const path = R.assetFile(name);
      try {
        const kind = (await run(c, 'asset', { asset: name, copy: path })).trim().toLowerCase();
        if (!R.assetKinds(name).includes(kind)) throw new Error('the console answered with an unexpected file');
        let text;
        try {
          text = await run(c, 'readTmp', { path, limit: String(R.assetLimit(name)) }, 60000, R.hexCap(R.assetLimit(name)));
        } catch (e) {
          // Cut off at the cap: more than the limit allows.
          if (e instanceof AdbError && /printed too much/.test(e.message)) throw new Error(R.json.exitCodes['14']);
          throw e;
        }
        return { kind, bytes: R.decodeHex(text, R.assetLimit(name)), link: c.link };
      } finally {
        await run(c, 'rmTmp', { path }).catch(() => {});
      }
    }),

    putBack: () => action(async (c) => {
      const now = await readStatus(c);
      if (!now.serial) throw new Error('this console reports no USB serial, so nothing was remembered to put back');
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

    remove: (folder) => action(async (c) => {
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
      clock.clearTimeout(idleTimer);
      if (conn) conn.close();
      conn = null;
      if (channel) channel.onmessage = null;
    },
  };
}
