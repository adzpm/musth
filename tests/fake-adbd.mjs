// A fake USB device that plays adbd's side of the protocol, for testing the
// browser's adb client (web/adb.js) and transport (web/adb-transport.js)
// without hardware. It looks like a WebUSB USBDevice and checks what the
// client sends against the protocol notes (protocol.txt, SYNC.TXT):
//
//   - every packet's magic is command ^ 0xffffffff;
//   - checksums are right (this device announces version 0x01000000, which
//     still checks them);
//   - nothing before CNXN is bigger than 4096 bytes, nothing after is bigger
//     than the maxdata this device announced;
//   - OPEN's payload ends with a NUL;
//   - a stream never has two WRTEs outstanding (the next one only after the
//     device's OKAY);
//   - sync DATA chunks are at most 64 KB; SEND's path is "path,mode";
//   - the client reads a header (24 bytes) and a payload as the device
//     sends them, never asking for less than a whole transfer.
//
// Anything wrong goes into fake.violations; tests assert it stays empty.
//
// Faults on demand: AUTH instead of CNXN, a busy interface (desktop adb
// holding it), unplugging (now, or after n bytes of file data), a stall
// (the device stops answering at a chosen point), a sync FAIL.

const A = { SYNC: 0x434e5953, CNXN: 0x4e584e43, AUTH: 0x48545541, OPEN: 0x4e45504f, OKAY: 0x59414b4f, CLSE: 0x45534c43, WRTE: 0x45545257 };
const enc = new TextEncoder();
const dec = new TextDecoder();
const id4 = (s) => new DataView(enc.encode(s).buffer).getUint32(0, true);
const S = { SEND: id4('SEND'), RECV: id4('RECV'), DATA: id4('DATA'), DONE: id4('DONE'), OKAY: id4('OKAY'), FAIL: id4('FAIL'), QUIT: id4('QUIT') };
// (In Node the next turn; in a page, where the page tests run it, a task.)
const tick = () => new Promise((r) => (globalThis.setImmediate ? setImmediate(r) : setTimeout(r, 0)));

function sum(d) {
  let s = 0;
  for (const b of d) s += b;
  return s >>> 0;
}

function concat(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

const disconnected = () => new DOMException('The device was disconnected.', 'NetworkError');

export class FakeAdbd {
  constructor({ auth = false, busy = false, maxdata = 4096, serial = 'FAKE0001', shell = async () => ({ out: '' }), files = new Map(), stall = null, unplugAfterBytes = null, failPush = null, packetSize = 512, shellV2 = true, stallOut = false, badChecksum = false, version = 0x01000000 } = {}) {
    Object.assign(this, { auth, busy, maxdata, serial, shell, files, stall, unplugAfterBytes, failPush, packetSize, shellV2, stallOut, badChecksum, version });
    this.forgotten = false;
    this.zlps = 0;
    this.pendingZlp = false;
    this.outWaiters = [];
    this.violations = [];
    this.log = [];
    this.unplugged = false;
    this.stalled = false;
    this.connected = false;
    this.fileBytes = 0;
    this.out = [];
    this.readers = [];
    this.inbuf = new Uint8Array(0);
    this.head = null;
    this.streams = new Map();
    this.nextRemote = 100;
    this.device = this._device();
  }

  _device() {
    const fake = this;
    const ep = (n, direction) => ({ endpointNumber: n, direction, type: 'bulk', packetSize: fake.packetSize });
    const alt = { alternateSetting: 0, interfaceClass: 0xff, interfaceSubclass: 0x42, interfaceProtocol: 1, endpoints: [ep(1, 'in'), ep(2, 'out')] };
    const conf = { configurationValue: 1, interfaces: [{ interfaceNumber: 0, alternates: [alt], alternate: alt }] };
    return {
      vendorId: 0x18d1, productId: 0x4ee7, serialNumber: fake.serial, productName: 'Fake muOS console', manufacturerName: 'musth tests',
      opened: false, configuration: null, configurations: [conf],
      async open() {
        if (fake.unplugged) throw new DOMException('The device was disconnected.', 'NotFoundError');
        this.opened = true;
      },
      async selectConfiguration() {
        this.configuration = conf;
      },
      async claimInterface() {
        // Busy: the desktop adb, or another tab, holds the interface.
        if (fake.busy || fake.claimed) throw new DOMException('Unable to claim interface.', 'NetworkError');
        fake.claimed = true;
      },
      // USBDevice.forget(): the page gives up its permission.
      async forget() {
        fake.forgotten = true;
        fake.device.gone = true;
        await this.close();
      },
      async releaseInterface() {
        fake.claimed = false;
      },
      async selectAlternateInterface() {},
      async close() {
        this.opened = false;
        fake.claimed = false;
        // Closing cancels pending transfers, as in Chrome.
        for (const r of fake.readers.splice(0)) r.reject(new DOMException('The transfer was cancelled.', 'AbortError'));
        for (const r of fake.outWaiters.splice(0)) r(new DOMException('The transfer was cancelled.', 'AbortError'));
        fake._resetSession();
      },
      async transferOut(n, data) {
        if (fake.unplugged) throw disconnected();
        if (!this.opened || !fake.claimed) throw new DOMException('The device must be opened and claimed first.', 'InvalidStateError');
        // A device that stops reading its OUT endpoint: the write never
        // settles until the device is closed.
        // stallOut: true stalls every write after CNXN; a number lets that
        // many writes through first.
        if (fake.stallOut !== false && fake.connected) {
          fake.outCount = (fake.outCount || 0) + 1;
          if (fake.stallOut === true || fake.outCount > fake.stallOut) await new Promise((_, reject) => fake.outWaiters.push(reject));
        }
        // A transfer that fills whole packets must be ended by a zero-length
        // one, as the adb host does; nothing else may be.
        if (data.byteLength === 0) {
          if (!fake.pendingZlp) fake._violation('zero-length packet after a transfer that did not fill whole packets');
          fake.pendingZlp = false;
          fake.zlps++;
        } else {
          if (fake.pendingZlp) fake._violation('transfer of whole packets not ended by a zero-length packet');
          fake.pendingZlp = data.byteLength % fake.packetSize === 0;
        }
        await fake._receive(new Uint8Array(data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data));
        return { status: 'ok', bytesWritten: data.byteLength };
      },
      transferIn(n, length) {
        if (fake.unplugged) return Promise.reject(disconnected());
        if (!this.opened || !fake.claimed) return Promise.reject(new DOMException('The device must be opened and claimed first.', 'InvalidStateError'));
        return new Promise((resolve, reject) => {
          fake.readers.push({ resolve, reject, length });
          fake._pump();
        });
      },
    };
  }

  _resetSession() {
    this.connected = false;
    this.streams.clear();
    this.out = [];
    this.inbuf = new Uint8Array(0);
    this.head = null;
  }

  unplug() {
    this.unplugged = true;
    this.device.opened = false;
    for (const r of this.readers.splice(0)) r.reject(disconnected());
    if (this.ondisconnect) this.ondisconnect();
  }

  _violation(msg) {
    this.violations.push(msg);
  }

  _stallIf(point) {
    if (this.stall === point) this.stalled = true;
    return this.stalled;
  }

  _pump() {
    if (this.stalled) return;
    while (this.readers.length && this.out.length) {
      const r = this.readers.shift();
      const piece = this.out.shift();
      if (r.length < piece.length) {
        this._violation(`client asked for ${r.length} bytes but the transfer is ${piece.length}`);
        r.resolve({ status: 'babble', data: new DataView(piece.buffer, 0, r.length) });
      } else {
        r.resolve({ status: 'ok', data: new DataView(piece.buffer, piece.byteOffset, piece.length) });
      }
    }
  }

  _packet(command, arg0, arg1, data = new Uint8Array(0)) {
    if (this.unplugged) return;
    const h = new Uint8Array(24);
    const v = new DataView(h.buffer);
    v.setUint32(0, command, true);
    v.setUint32(4, arg0 >>> 0, true);
    v.setUint32(8, arg1 >>> 0, true);
    v.setUint32(12, data.length, true);
    v.setUint32(16, this.badChecksum && data.length && this.connected ? (sum(data) + 1) >>> 0 : sum(data), true);
    v.setUint32(20, (command ^ 0xffffffff) >>> 0, true);
    this.out.push(h);
    if (data.length) this.out.push(data.slice());
    this._pump();
  }

  // Bytes from the host, one transfer at a time, in order.
  _receive(bytes) {
    this.chain = (this.chain || Promise.resolve()).then(() => this._parse(bytes)).catch((e) => this._violation(`fake failed: ${e && e.stack}`));
    return this.chain;
  }

  // Parse whole packets out of the stream.
  async _parse(bytes) {
    if (!bytes.length) return; // a zero-length packet ending a transfer
    this.inbuf = concat(this.inbuf, bytes);
    for (;;) {
      if (!this.head) {
        if (this.inbuf.length < 24) return;
        const v = new DataView(this.inbuf.buffer, this.inbuf.byteOffset, 24);
        this.head = { command: v.getUint32(0, true), arg0: v.getUint32(4, true), arg1: v.getUint32(8, true), length: v.getUint32(12, true), check: v.getUint32(16, true), magic: v.getUint32(20, true) };
        this.inbuf = this.inbuf.slice(24);
        if (this.head.magic !== ((this.head.command ^ 0xffffffff) >>> 0)) this._violation('bad magic');
        const limit = this.connected ? this.maxdata : 4096;
        if (this.head.length > limit) this._violation(`packet of ${this.head.length} bytes exceeds ${limit}`);
      }
      if (this.inbuf.length < this.head.length) return;
      const data = this.inbuf.slice(0, this.head.length);
      this.inbuf = this.inbuf.slice(this.head.length);
      const p = { ...this.head, data };
      this.head = null;
      if (p.check !== sum(data)) this._violation('bad checksum');
      this.log.push(p.command);
      await this._handle(p);
    }
  }

  async _handle(p) {
    if (this.stalled) return;
    if (p.command === A.CNXN) {
      if (this._stallIf('connect')) return;
      if (this.auth) {
        this._packet(A.AUTH, 1, 0, enc.encode('0123456789abcdefghij'));
        return;
      }
      this.connected = true;
      this.hostMax = p.arg1;
      this._packet(A.CNXN, this.version, this.maxdata, enc.encode(this.shellV2 ? 'device::ro.product.name=fake;features=cmd,shell_v2\0' : 'device::ro.product.name=fake;\0'));
      return;
    }
    if (!this.connected) {
      this._violation(`packet ${p.command.toString(16)} before CNXN`);
      return;
    }
    if (p.command === A.OPEN) {
      if (p.data[p.data.length - 1] !== 0) this._violation('OPEN payload without NUL');
      const service = dec.decode(p.data.subarray(0, -1));
      const local = p.arg0;
      const shell = /^shell(,[^:]*)?:/.exec(service);
      if (shell) {
        if (this._stallIf('shell')) return;
        const v2 = (shell[1] || '').split(',').includes('v2');
        if (v2 && !this.shellV2) this._violation('shell protocol used but not offered');
        const st = this._stream(local, 'shell');
        this._packet(A.OKAY, st.remote, local);
        this._runShell(st, service.slice(shell[0].length), v2);
      } else if (service === 'sync:') {
        const st = this._stream(local, 'sync');
        st.buf = new Uint8Array(0);
        this._packet(A.OKAY, st.remote, local);
      } else {
        this._packet(A.CLSE, 0, local);
      }
      return;
    }
    const st = [...this.streams.values()].find((s) => s.remote === p.arg1 && s.local === p.arg0);
    if (p.command === A.OKAY) {
      if (st && st.okay) {
        const o = st.okay;
        st.okay = null;
        o();
      }
      return;
    }
    if (p.command === A.CLSE) {
      if (st) {
        // Which streams the host closed itself, for the tests.
        (this.hostCloses ||= []).push(st.remote);
        st.closed = true;
        this.streams.delete(st.remote);
        if (st.okay) st.okay();
      }
      return;
    }
    if (p.command === A.WRTE) {
      if (!st) {
        this._violation('WRTE on an unknown stream');
        return;
      }
      if (st.unacked) this._violation('second WRTE before OKAY');
      if (p.data.length > this.maxdata) this._violation('WRTE larger than maxdata');
      st.unacked = true;
      if (st.kind === 'sync') await this._sync(st, p.data);
      if (this.stalled || this.unplugged) return;
      // OKAY a moment later, so a client that does not wait is caught.
      await tick();
      st.unacked = false;
      if (!st.closed) this._packet(A.OKAY, st.remote, st.local);
      if (st.holdRecv) this.stalled = true;
    }
  }

  _stream(local, kind) {
    const st = { local, remote: this.nextRemote++, kind, okay: null, closed: false, unacked: false };
    this.streams.set(st.remote, st);
    return st;
  }

  // Device to host: WRTE chunks no larger than either side allows, each
  // waiting for the host's OKAY.
  async _write(st, bytes) {
    const max = Math.min(this.maxdata, this.hostMax || 4096);
    for (let o = 0; o < bytes.length; o += max) {
      if (st.closed || this.unplugged || this.stalled) return;
      const ok = new Promise((r) => {
        st.okay = r;
      });
      this._packet(A.WRTE, st.remote, st.local, bytes.subarray(o, o + max));
      await ok;
    }
  }

  async _close(st) {
    if (st.closed) return;
    st.closed = true;
    this.streams.delete(st.remote);
    this._packet(A.CLSE, st.remote, st.local);
  }

  // With the shell protocol: stdout frames (id 1) then the exit code (id 3);
  // without it, just the bytes (a plain shell has no exit code).
  async _runShell(st, command, v2) {
    this.lastCommand = command;
    (this.commands ||= []).push(command);
    let res;
    try {
      res = await this.shell(command, this, v2 ? 'v2' : 'legacy');
    } catch (e) {
      res = { out: String(e), code: 255 };
    }
    if (this.stalled || this.unplugged) return;
    // Without the shell protocol the command runs under a PTY: \r\n line
    // ends, as on muOS 2606.0 (whose adbd offers no features at all).
    const out = enc.encode(v2 ? res.out || '' : (res.out || '').replace(/\n/g, '\r\n'));
    if (v2) {
      const frame = (id, data) => {
        const f = new Uint8Array(5 + data.length);
        f[0] = id;
        new DataView(f.buffer).setUint32(1, data.length, true);
        f.set(data, 5);
        return f;
      };
      await this._write(st, concat(frame(1, out), frame(3, new Uint8Array([res.code ?? 0]))));
    } else {
      await this._write(st, out);
    }
    await this._close(st);
  }

  async _sync(st, data) {
    st.buf = concat(st.buf, data);
    for (;;) {
      if (st.buf.length < 8) return;
      const v = new DataView(st.buf.buffer, st.buf.byteOffset, 8);
      const id = v.getUint32(0, true);
      const n = v.getUint32(4, true);
      const bodyLen = id === S.DONE || id === S.QUIT ? 0 : n;
      if (st.buf.length < 8 + bodyLen) return;
      const body = st.buf.slice(8, 8 + bodyLen);
      st.buf = st.buf.slice(8 + bodyLen);
      if (id === S.SEND) {
        const spec = dec.decode(body);
        const comma = spec.lastIndexOf(',');
        if (comma < 0 || !/^\d+$/.test(spec.slice(comma + 1))) this._violation('SEND without ",mode"');
        st.file = { path: spec.slice(0, comma), parts: [] };
      } else if (id === S.DATA) {
        if (!st.file) this._violation('DATA without SEND');
        if (n > 64 * 1024) this._violation('DATA chunk larger than 64 KB');
        st.file.parts.push(body);
        this.fileBytes += body.length;
        if (this._stallIf('data')) return;
        if (this.unplugAfterBytes !== null && this.fileBytes >= this.unplugAfterBytes) {
          this.unplug();
          return;
        }
      } else if (id === S.DONE) {
        const f = st.file;
        st.file = null;
        if (!f) {
          this._violation('DONE without SEND');
          continue;
        }
        const all = f.parts.reduce((a, b) => concat(a, b), new Uint8Array(0));
        const fail = this.failPush && this.failPush(f.path);
        if (fail) {
          const msg = enc.encode(fail);
          const h = new Uint8Array(8);
          new DataView(h.buffer).setUint32(0, S.FAIL, true);
          new DataView(h.buffer).setUint32(4, msg.length, true);
          this._write(st, concat(h, msg));
        } else {
          await this.writeFile(f.path, all);
          const h = new Uint8Array(8);
          new DataView(h.buffer).setUint32(0, S.OKAY, true);
          this._write(st, h);
        }
      } else if (id === S.RECV) {
        const path = dec.decode(body);
        this._recv(st, path);
      } else if (id === S.QUIT) {
        await this._close(st);
        return;
      } else {
        this._violation(`unknown sync request ${id.toString(16)}`);
        return;
      }
    }
  }

  async _recv(st, path) {
    // stall: 'recv' acknowledges the pull request and never sends its data.
    if (this.stall === 'recv') {
      st.holdRecv = true;
      return;
    }
    const data = await this.readFile(path);
    if (!data) {
      const msg = enc.encode('No such file or directory');
      const h = new Uint8Array(8);
      new DataView(h.buffer).setUint32(0, S.FAIL, true);
      new DataView(h.buffer).setUint32(4, msg.length, true);
      await this._write(st, concat(h, msg));
      return;
    }
    let pending = new Uint8Array(0);
    for (let o = 0; o < data.length; o += 64 * 1024) {
      const chunk = data.subarray(o, o + 64 * 1024);
      const h = new Uint8Array(8);
      new DataView(h.buffer).setUint32(0, S.DATA, true);
      new DataView(h.buffer).setUint32(4, chunk.length, true);
      pending = concat(pending, concat(h, chunk));
    }
    const done = new Uint8Array(8);
    new DataView(done.buffer).setUint32(0, S.DONE, true);
    await this._write(st, concat(pending, done));
  }

  async writeFile(path, bytes) {
    this.files.set(path, bytes);
  }

  async readFile(path) {
    return this.files.get(path) || null;
  }
}

// A navigator.usb stand-in: devices the page was allowed before, a chooser
// that returns a chosen device (or throws as Chrome does when cancelled),
// and connect / disconnect events.
export function fakeUsb(devices = [], { choose = null } = {}) {
  const listeners = { connect: [], disconnect: [] };
  const usb = {
    allowed: [...devices],
    requests: [],
    async getDevices() {
      return usb.allowed.filter((d) => !d.gone);
    },
    async requestDevice(opts) {
      usb.requests.push(opts);
      const d = choose ? choose(opts) : null;
      if (!d) throw new DOMException('No device selected.', 'NotFoundError');
      if (!usb.allowed.includes(d)) usb.allowed.push(d);
      return d;
    },
    addEventListener(type, fn) {
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
    fire(type, device) {
      if (type === 'disconnect') device.gone = true;
      for (const fn of listeners[type]) fn({ device });
    },
  };
  return usb;
}
