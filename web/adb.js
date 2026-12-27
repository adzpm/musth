// A small ADB client for the browser: just enough of the protocol to run
// shell commands and move files with the sync service, over WebUSB. No
// dependency. Written from the protocol notes in the Android sources
// (system/core/adb: protocol.txt, SYNC.TXT, adb.h, adb.cpp,
// file_sync_protocol.h); tests/fake-adbd.mjs plays the console's side.
//
// Every wait has a time limit. When one runs out, or the cable is pulled,
// the whole connection is closed (which also cancels any USB transfer still
// pending) and every caller gets an AdbError; nothing is left hanging.

export const A_SYNC = 0x434e5953;
export const A_CNXN = 0x4e584e43;
export const A_AUTH = 0x48545541;
export const A_OPEN = 0x4e45504f;
export const A_OKAY = 0x59414b4f;
export const A_CLSE = 0x45534c43;
export const A_WRTE = 0x45545257;
// 0x01000001 tells a new adbd it may skip checksums; an old one (0x01000000)
// still checks them, so they are always filled in.
export const A_VERSION = 0x01000001;
export const MAX_PAYLOAD = 256 * 1024;
// Packets sent before the device's CNXN must fit the old 4 KB limit.
export const MAX_PAYLOAD_V1 = 4096;
export const SYNC_DATA_MAX = 64 * 1024;

// The adb interface: vendor class, subclass 0x42, protocol 1.
export const ADB_CLASS = 0xff;
export const ADB_SUBCLASS = 0x42;
export const ADB_PROTOCOL = 0x01;

export class AdbError extends Error {
  // kind: 'auth' | 'closed' | 'timeout' | 'protocol' | 'refused' | 'fail' | 'busy' | 'no-interface'
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

export function checksum(data) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  return sum >>> 0;
}

export function encodePacket(command, arg0, arg1, data = new Uint8Array(0)) {
  const head = new Uint8Array(24);
  const v = new DataView(head.buffer);
  v.setUint32(0, command, true);
  v.setUint32(4, arg0 >>> 0, true);
  v.setUint32(8, arg1 >>> 0, true);
  v.setUint32(12, data.length, true);
  v.setUint32(16, checksum(data), true);
  v.setUint32(20, (command ^ 0xffffffff) >>> 0, true);
  return head;
}

export function decodeHeader(bytes) {
  if (bytes.length !== 24) throw new AdbError('protocol', `bad packet header (${bytes.length} bytes)`);
  const v = new DataView(bytes.buffer, bytes.byteOffset, 24);
  const h = {
    command: v.getUint32(0, true), arg0: v.getUint32(4, true), arg1: v.getUint32(8, true),
    length: v.getUint32(12, true), check: v.getUint32(16, true), magic: v.getUint32(20, true),
  };
  if (h.magic !== ((h.command ^ 0xffffffff) >>> 0)) throw new AdbError('protocol', 'bad packet header (magic)');
  return h;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
export const ascii = (s) => enc.encode(s);
const syncId = (s) => new DataView(ascii(s).buffer).getUint32(0, true);
export const SYNC = { SEND: syncId('SEND'), RECV: syncId('RECV'), DATA: syncId('DATA'), DONE: syncId('DONE'), OKAY: syncId('OKAY'), FAIL: syncId('FAIL'), QUIT: syncId('QUIT') };

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function syncHeader(id, n) {
  const b = new Uint8Array(8);
  const v = new DataView(b.buffer);
  v.setUint32(0, id, true);
  v.setUint32(4, n, true);
  return b;
}

// ---- USB ---------------------------------------------------------------

export function findAdbInterface(device) {
  for (const conf of device.configurations || []) {
    for (const iface of conf.interfaces) {
      for (const alt of iface.alternates) {
        if (alt.interfaceClass === ADB_CLASS && alt.interfaceSubclass === ADB_SUBCLASS && alt.interfaceProtocol === ADB_PROTOCOL) {
          const inEp = alt.endpoints.find((e) => e.direction === 'in' && e.type === 'bulk');
          const outEp = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
          if (inEp && outEp) return { conf, iface, alt, inEp, outEp };
        }
      }
    }
  }
  return null;
}

// Open the device and claim its adb interface. A desktop adb server that
// holds the interface makes the claim fail: that is reported as 'busy'.
export async function openUsb(device) {
  const found = findAdbInterface(device);
  if (!found) throw new AdbError('no-interface', 'this USB device has no adb interface (is USB Function set to Android Debug Bridge on the console?)');
  try {
    if (!device.opened) await device.open();
    if (!device.configuration || device.configuration.configurationValue !== found.conf.configurationValue) {
      await device.selectConfiguration(found.conf.configurationValue);
    }
    await device.claimInterface(found.iface.interfaceNumber);
    if (found.alt.alternateSetting) await device.selectAlternateInterface(found.iface.interfaceNumber, found.alt.alternateSetting);
  } catch (e) {
    try {
      await device.close();
    } catch {
      // already closed
    }
    if (e && (e.name === 'NetworkError' || e.name === 'InvalidStateError' || e.name === 'SecurityError')) {
      throw new AdbError('busy', 'the console’s adb interface is in use by another program, most likely the desktop adb server; run “adb kill-server” and try again');
    }
    throw new AdbError('closed', `could not open the console: ${e && e.message ? e.message : e}`);
  }
  const outEp = found.outEp.endpointNumber;
  const inEp = found.inEp.endpointNumber;
  const packetSize = found.outEp.packetSize || 512;
  return {
    device,
    async write(data) {
      const r = await device.transferOut(outEp, data);
      if (r.status !== 'ok') throw new AdbError('closed', `USB write failed (${r.status})`);
      // A transfer that is an exact multiple of the packet size needs a
      // zero-length packet to end it, as the adb host does.
      if (data.length && data.length % packetSize === 0) await device.transferOut(outEp, new Uint8Array(0));
    },
    async read(n) {
      const r = await device.transferIn(inEp, n);
      if (r.status !== 'ok') throw new AdbError('closed', `USB read failed (${r.status})`);
      return new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
    },
    async close() {
      try {
        await device.releaseInterface(found.iface.interfaceNumber);
      } catch {
        // gone already
      }
      try {
        await device.close();
      } catch {
        // gone already
      }
    },
  };
}

// ---- Connection ----------------------------------------------------------

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  promise.catch(() => {});
  return { promise, resolve, reject };
}

export const TIMEOUTS = { connect: 10000, open: 10000, okay: 15000, read: 30000, write: 15000 };
// What a stream may hold unread before the device is taken to be flooding it.
export const MAX_QUEUE = 16 << 20;
// How long a dropped connection waits for its CLSE packets to go out.
export const BYE_MS = 300;

// The oldest protocol version adbd speaks (adb.h A_VERSION_MIN).
export const A_VERSION_MIN = 0x01000000;

export class AdbConnection {
  // `clock`: where the time limits are kept ({ setTimeout, clearTimeout });
  // the browser's own unless a test drives the time itself.
  constructor(io, { timeouts = {}, clock = globalThis } = {}) {
    this.io = io;
    this.timeouts = { ...TIMEOUTS, ...timeouts };
    this.clock = clock;
    this.streams = new Map();
    this.nextId = 1;
    this.error = null;
    this.maxPayload = MAX_PAYLOAD_V1;
    this.banner = '';
    this.closed = deferred();
    this.onclose = null;
    // Writes go out one packet at a time, header and payload together, so
    // an OKAY from the read loop cannot land between them.
    this.writes = Promise.resolve();
    this.writing = null;
    // Settles once the USB side is closed after a drop (at most 2 * BYE_MS):
    // a new connection to the same device waits for it, or this close
    // would land on the new one.
    this.gone = new Promise((resolve) => {
      this._gone = resolve;
    });
  }

  // Fail every waiter and close the USB side (cancels pending transfers).
  // Before closing, each open stream the console knows of is told CLSE, so
  // adbd closes what it runs for it (a timed-out command keeps no shell
  // waiting on the console), given at most BYE_MS before the close. A packet
  // goes out as two transfers, header and payload, so a CLSE written while
  // one is on its way would land inside it and adbd would read it as that
  // packet's payload: the CLSE then waits for that packet to end (packets
  // queued behind it see the error and are not written). With none on its
  // way it is written at once, before anything the caller does next (the
  // page's pagehide forgets the device right after). A write that never ends
  // is a console no longer reading, which a CLSE could not reach either.
  fail(err) {
    if (this.error) return;
    this.error = err;
    const bye = [...this.streams.values()].filter((s) => s.remote).map((s) => encodePacket(A_CLSE, s.local, s.remote));
    for (const s of this.streams.values()) s._fail(err);
    this.streams.clear();
    this.closed.reject(err);
    const close = () => {
      const t = setTimeout(this._gone, BYE_MS);
      this.io.close().catch(() => {}).finally(() => {
        clearTimeout(t);
        this._gone();
      });
    };
    if (bye.length) {
      let timer;
      const ceiling = new Promise((resolve) => {
        timer = setTimeout(resolve, BYE_MS);
      });
      const write = async () => {
        for (const p of bye) await this.io.write(p);
      };
      const sent = (this.writing ? this.writing.then(write) : write()).catch(() => {});
      Promise.race([sent, ceiling]).finally(() => {
        clearTimeout(timer);
        close();
      });
    } else close();
    if (this.onclose) this.onclose(err);
  }

  close() {
    this.fail(new AdbError('closed', 'connection closed'));
  }

  // A promise that rejects after ms, closing the connection.
  limit(promise, ms, what) {
    let timer;
    const t = new Promise((_, reject) => {
      timer = this.clock.setTimeout(() => {
        const err = new AdbError('timeout', `${what}: the console did not answer within ${Math.round(ms / 1000)} s; replug the cable and connect again`);
        this.fail(err);
        reject(err);
      }, ms);
    });
    return Promise.race([promise, t, this.closed.promise]).finally(() => this.clock.clearTimeout(timer));
  }

  // One packet out, with a time limit: a device that stops reading its OUT
  // endpoint ends the connection instead of hanging the page.
  async send(command, arg0, arg1, data = new Uint8Array(0)) {
    if (this.error) throw this.error;
    const job = this.writes.then(async () => {
      if (this.error) throw this.error;
      // The packet on its way, header to payload (see fail()).
      this.writing = job.catch(() => {});
      try {
        await this.io.write(encodePacket(command, arg0, arg1, data));
        if (data.length) await this.io.write(data);
      } finally {
        this.writing = null;
      }
    });
    this.writes = job.catch(() => {});
    try {
      await this.limit(job, this.timeouts.write, 'sending to the console');
    } catch (e) {
      const err = e instanceof AdbError ? e : new AdbError('closed', `the console was disconnected (${e && e.message ? e.message : e})`);
      this.fail(err);
      throw err;
    }
  }

  async readPacket() {
    const head = decodeHeader(await this.io.read(24));
    if (head.length > Math.max(this.maxPayload, MAX_PAYLOAD)) throw new AdbError('protocol', 'packet too large');
    let data = new Uint8Array(0);
    if (head.length) {
      const parts = [];
      let got = 0;
      while (got < head.length) {
        const chunk = await this.io.read(head.length - got);
        if (!chunk.length) continue;
        parts.push(chunk);
        got += chunk.length;
      }
      data = parts.length === 1 ? parts[0] : concat(parts);
      if (data.length !== head.length) throw new AdbError('protocol', 'packet length mismatch');
    }
    if (head.check && head.check !== checksum(data)) throw new AdbError('protocol', 'packet checksum mismatch');
    return { ...head, data };
  }

  // CNXN, then the loop that hands packets to streams.
  async connect() {
    const hello = (async () => {
      await this.send(A_CNXN, A_VERSION, MAX_PAYLOAD, ascii('host::features=shell_v2\0'));
      for (;;) {
        const p = await this.readPacket();
        if (p.command === A_AUTH) {
          throw new AdbError('auth', 'the console asked this page for an adb key; this page does not sign in to adb. Use the local server (python3 server.py) with the desktop adb instead');
        }
        if (p.command === A_CNXN) {
          if (p.arg0 < A_VERSION_MIN) throw new AdbError('protocol', `the console speaks an adb protocol too old for this page (${p.arg0.toString(16)})`);
          this.version = p.arg0;
          this.maxPayload = Math.min(p.arg1 || MAX_PAYLOAD_V1, MAX_PAYLOAD);
          this.banner = dec.decode(p.data);
          const f = /features=([^;\0]*)/.exec(this.banner);
          this.features = new Set(f ? f[1].split(',') : []);
          return;
        }
        // Anything else before CNXN is stale traffic from an earlier
        // session: ignore it, as adb does.
      }
    })();
    try {
      await this.limit(hello, this.timeouts.connect, 'connecting');
    } catch (e) {
      const err = e instanceof AdbError ? e : new AdbError('closed', `the console was disconnected (${e && e.message ? e.message : e})`);
      this.fail(err);
      throw err;
    }
    this._loop();
    return this;
  }

  async _loop() {
    try {
      while (!this.error) {
        const p = await this.readPacket();
        const s = this.streams.get(p.arg1);
        if (p.command === A_OKAY) {
          if (s) s._okay(p.arg0);
        } else if (p.command === A_WRTE) {
          // Data for a stream that is gone is ignored (protocol.txt).
          if (s) {
            s._data(p.data);
            await this.send(A_OKAY, s.local, s.remote);
          }
        } else if (p.command === A_CLSE) {
          if (s) {
            this.streams.delete(s.local);
            s._closed(!s.remote);
          }
        } else if (p.command === A_AUTH || p.command === A_CNXN) {
          throw new AdbError('closed', 'the console restarted its adb side; connect again');
        } else {
          // protocol.txt: an unknown command must close the connection.
          throw new AdbError('protocol', `the console sent an unknown command (${p.command.toString(16)})`);
        }
      }
    } catch (e) {
      this.fail(e instanceof AdbError ? e : new AdbError('closed', `the console was disconnected (${e && e.message ? e.message : e})`));
    }
  }

  async open(service) {
    const s = new AdbStream(this, this.nextId++);
    this.streams.set(s.local, s);
    await this.send(A_OPEN, s.local, 0, ascii(service + '\0'));
    await this.limit(s.ready.promise, this.timeouts.open, `opening ${service.split(':')[0]}`);
    return s;
  }

  // The shell protocol (v2) gives exit codes and, unlike a plain shell:
  // (which a newer adbd runs under a PTY), no terminal whose hang-up reaches
  // every process the command starts. Desktop adb uses it too when offered.
  get shellV2() {
    return Boolean(this.features && this.features.has('shell_v2'));
  }

  // Run a command; resolves to { output, code } (stdout and stderr
  // together) once the console closes the stream. code is null without the
  // shell protocol. maxBytes guards memory.
  async exec(command, { timeout = 60000, maxBytes = 1 << 20 } = {}) {
    if (!this.shellV2) {
      const s = await this.open('shell:' + command);
      const out = await this.limit(s.readAll(maxBytes), timeout, 'running a command');
      return { output: dec.decode(out), code: null };
    }
    const s = await this.open('shell,v2,raw:' + command);
    const raw = await this.limit(s.readAll(maxBytes + 4096), timeout, 'running a command');
    // Frames: 1 byte id, 4 bytes little-endian length, data.
    const parts = [];
    let code = null;
    for (let o = 0; o < raw.length;) {
      if (o + 5 > raw.length) throw new AdbError('protocol', 'truncated shell protocol frame');
      const id = raw[o];
      const n = new DataView(raw.buffer, raw.byteOffset + o + 1, 4).getUint32(0, true);
      const data = raw.subarray(o + 5, o + 5 + n);
      if (data.length !== n) throw new AdbError('protocol', 'truncated shell protocol frame');
      if (id === 1 || id === 2) parts.push(data);
      else if (id === 3 && n >= 1) code = data[0];
      o += 5 + n;
    }
    return { output: dec.decode(concat(parts)), code };
  }

  async shell(command, opts) {
    return (await this.exec(command, opts)).output;
  }

  async sync() {
    return new SyncSession(this, await this.open('sync:'));
  }
}

class AdbStream {
  constructor(conn, local) {
    this.conn = conn;
    this.local = local;
    this.remote = 0;
    this.ready = deferred();
    this.queue = [];
    this.queued = 0;
    this.waiter = null;
    this.okay = null;
    this.ended = false;
    this.error = null;
  }

  _okay(remote) {
    if (!this.remote) {
      this.remote = remote;
      this.ready.resolve();
    } else if (this.okay) {
      const o = this.okay;
      this.okay = null;
      o.resolve();
    }
  }

  _data(bytes) {
    this.queue.push(bytes);
    this.queued += bytes.length;
    if (this.queued > MAX_QUEUE) {
      this.conn.fail(new AdbError('protocol', 'the console sent far more data than asked for'));
      return;
    }
    this._wake();
  }

  _closed(refused) {
    this.ended = true;
    if (refused) this.ready.reject(new AdbError('refused', 'the console refused the service'));
    if (this.okay) this.okay.reject(new AdbError('closed', 'the console closed the stream'));
    this._wake();
  }

  _fail(err) {
    this.error = err;
    this.ended = true;
    this.ready.reject(err);
    if (this.okay) this.okay.reject(err);
    this._wake();
  }

  _wake() {
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.resolve();
    }
  }

  async _wait() {
    this.waiter = deferred();
    await this.waiter.promise;
  }

  // One WRTE at a time, each waiting for its OKAY.
  async write(bytes) {
    for (let o = 0; o < bytes.length; o += this.conn.maxPayload) {
      if (this.error) throw this.error;
      if (this.ended) throw new AdbError('closed', 'the console closed the stream');
      // Kept here: the OKAY can arrive before send() returns.
      const ok = deferred();
      this.okay = ok;
      await this.conn.send(A_WRTE, this.local, this.remote, bytes.subarray(o, o + this.conn.maxPayload));
      await this.conn.limit(ok.promise, this.conn.timeouts.okay, 'sending data');
    }
  }

  // Exactly n bytes (the sync protocol's framing).
  async read(n) {
    while (this.queued < n) {
      if (this.error) throw this.error;
      if (this.ended) throw new AdbError('closed', 'the console closed the stream early');
      await this.conn.limit(this._wait(), this.conn.timeouts.read, 'reading data');
    }
    const out = new Uint8Array(n);
    let o = 0;
    while (o < n) {
      const head = this.queue[0];
      const take = Math.min(head.length, n - o);
      out.set(head.subarray(0, take), o);
      o += take;
      if (take === head.length) this.queue.shift();
      else this.queue[0] = head.subarray(take);
    }
    this.queued -= n;
    return out;
  }

  async readAll(maxBytes) {
    while (!this.ended) {
      if (this.queued > maxBytes) {
        await this.close();
        throw new AdbError('protocol', 'the command printed too much');
      }
      await this._wait();
    }
    if (this.error) throw this.error;
    const out = concat(this.queue);
    this.queue = [];
    this.queued = 0;
    return out;
  }

  async close() {
    if (this.conn.streams.has(this.local)) {
      this.conn.streams.delete(this.local);
      this.ended = true;
      await this.conn.send(A_CLSE, this.local, this.remote).catch(() => {});
    }
  }
}

class SyncSession {
  constructor(conn, stream) {
    this.conn = conn;
    this.s = stream;
  }

  async _status() {
    const v = new DataView((await this.s.read(8)).buffer);
    const id = v.getUint32(0, true);
    const n = v.getUint32(4, true);
    if (id === SYNC.OKAY) return;
    if (id === SYNC.FAIL) throw new AdbError('fail', dec.decode(await this.s.read(Math.min(n, 4096))));
    throw new AdbError('protocol', 'unexpected sync reply');
  }

  // SEND "path,mode", DATA chunks of at most 64 KB, DONE with the mtime;
  // the console answers OKAY or FAIL once DONE arrives. The bytes are
  // packed into as few adb packets as fit.
  async push(path, bytes, { mode = 0o644, mtime = Math.floor(Date.now() / 1000), onProgress } = {}) {
    const spec = ascii(`${path},${(0o100000 | mode).toString(10)}`);
    if (spec.length > 1024) throw new AdbError('fail', 'path too long');
    let pending = [syncHeader(SYNC.SEND, spec.length), spec];
    let size = 8 + spec.length;
    const flush = async () => {
      if (size) await this.s.write(concat(pending));
      pending = [];
      size = 0;
    };
    for (let o = 0; o < bytes.length; o += SYNC_DATA_MAX) {
      const chunk = bytes.subarray(o, o + SYNC_DATA_MAX);
      pending.push(syncHeader(SYNC.DATA, chunk.length), chunk);
      size += 8 + chunk.length;
      if (size >= this.conn.maxPayload) await flush();
      if (onProgress) onProgress(Math.min(o + SYNC_DATA_MAX, bytes.length), bytes.length);
    }
    pending.push(syncHeader(SYNC.DONE, mtime));
    size += 8;
    await flush();
    await this._status();
  }

  // RECV path; DATA chunks until DONE (or FAIL).
  async pull(path, { maxBytes = 32 << 20 } = {}) {
    const p = ascii(path);
    await this.s.write(concat([syncHeader(SYNC.RECV, p.length), p]));
    const parts = [];
    let total = 0;
    for (;;) {
      const v = new DataView((await this.s.read(8)).buffer);
      const id = v.getUint32(0, true);
      const n = v.getUint32(4, true);
      if (id === SYNC.DONE) break;
      if (id === SYNC.FAIL) throw new AdbError('fail', dec.decode(await this.s.read(Math.min(n, 4096))));
      if (id !== SYNC.DATA || n > SYNC_DATA_MAX) throw new AdbError('protocol', 'unexpected sync reply');
      total += n;
      if (total > maxBytes) throw new AdbError('fail', 'file too large');
      parts.push(await this.s.read(n));
    }
    return concat(parts);
  }

  async close() {
    try {
      await this.s.write(syncHeader(SYNC.QUIT, 0));
    } catch {
      // closing anyway
    }
    await this.s.close();
  }
}
