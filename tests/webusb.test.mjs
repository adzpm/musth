// The browser's console transport without hardware: the adb client
// (web/adb.js) and the WebUSB transport (web/adb-transport.js) against a
// fake device that plays adbd (tests/fake-adbd.mjs). For the transport, the
// fake runs the real console scripts in a real shell over a scratch folder
// that stands in for the console's file system.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, mkdtemp, mkdir, writeFile, rm, chmod, stat, symlink, readlink } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeAdbd, fakeUsb } from './fake-adbd.mjs';
import { AdbConnection, AdbError, openUsb, encodePacket, decodeHeader, checksum, A_CNXN, TIMEOUTS } from '../web/adb.js';
import { usbTransport, USB_FILTERS, IDLE_FORGET_MS } from '../web/adb-transport.js';
import { makeRules } from '../web/console-rules.js';
import { planSend, afterInstall, offerPutBack, planRestore, planRemove, askBeforeReplacing, markPending, settle } from '../web/console-state.js';
import { checkArchive } from '../web/zipcheck.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const RULES = JSON.parse(await readFile(join(root, 'web', 'console-rules.json'), 'utf8'));
const VECTORS = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'console-state.json'), 'utf8'));

// No test here depends on how fast the machine is. Where a time limit is
// the rule under test (a stalled cable ends with a message), the limit is
// kept on a clock the test moves by hand, with the shipped values; every
// other test runs under the shipped limits, which only guard against a
// hang, and waits on conditions, never for a fixed time.
class ManualClock {
  constructor() {
    this.now = 0;
    this.timers = new Map();
    this.next = 1;
  }
  setTimeout(fn, ms) {
    const id = this.next++;
    this.timers.set(id, { fn, ms, at: this.now + ms });
    return { id, unref() {} };
  }
  clearTimeout(h) {
    if (h && h.id) this.timers.delete(h.id);
  }
  pending() {
    return [...this.timers.entries()].map(([id, t]) => ({ id, ...t })).sort((a, b) => a.at - b.at);
  }
  // Move the time on, firing what falls due on the way.
  advance(ms) {
    const until = this.now + ms;
    for (let due = this.pending()[0]; due && due.at <= until; due = this.pending()[0]) {
      this.timers.delete(due.id);
      this.now = due.at;
      due.fn();
    }
    this.now = until;
  }
}

// Wait until check() holds. The ceiling only guards against a hang: a slow
// machine just waits longer.
async function waitFor(check, what, ceiling = 120000) {
  const until = Date.now() + ceiling;
  while (!(await check())) {
    if (Date.now() > until) throw new Error(`${what}: still not so after ${ceiling / 1000} s (a guard against hanging)`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
const ticks = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};
async function isSettled(p) {
  let done = false;
  p.then(() => (done = true), () => (done = true));
  await ticks();
  return done;
}
// A stalled operation, driven to its time limit on the manual clock: once
// the fake console has really stopped (its stall point reached, or its
// writes held) and the limit `ms` is running, the operation still waits a
// millisecond before the limit and ends when it passes.
async function atLimit(fake, clock, op, ms) {
  op.catch(() => {});
  await waitFor(() => (fake.stalled || fake.outWaiters.length > 0) && clock.pending().length > 0, 'the console stalling while a limit runs');
  await ticks();
  const limit = clock.pending().find((t) => t.ms === ms);
  assert.ok(limit, `the ${ms} ms limit runs (running: ${clock.pending().map((t) => t.ms).join(', ')})`);
  clock.advance(limit.at - clock.now - 1);
  assert.equal(await isSettled(op), false, `still waiting 1 ms before the ${ms} ms limit`);
  clock.advance(1);
  assert.equal(await isSettled(op), true, `ended when the ${ms} ms limit passed`);
  return op;
}
// A gate a fake console's command waits at, so a test can act while the
// command is surely running: entered resolves when it arrives, open() lets
// it go on.
function gate() {
  let enter;
  let open;
  const entered = new Promise((r) => (enter = r));
  const opened = new Promise((r) => (open = r));
  return { entered, open, pass: async () => { enter(); await opened; } };
}
// An install whose answer is lost, on the manual clock: the send's install
// limit is let pass only once the console is surely unpacking (its unzip
// waits at the "slow" gate, so the install holds the lock), never by the
// real time a loaded machine takes. The other limits of that transport
// never pass by themselves.
const INSTALL_LIMIT = 4321;
async function lostInstall(t, clock, con, name = 'lost') {
  const op = t.send(name, await okZip(), 'p');
  op.catch(() => {});
  await waitFor(async () => (await con.exists('unzipping')) && clock.pending().some((x) => x.ms === INSTALL_LIMIT), 'the install unpacking while its limit runs');
  const limit = clock.pending().find((x) => x.ms === INSTALL_LIMIT);
  clock.advance(limit.at - clock.now);
  return op;
}
const hasUnzip = spawnSync('sh', ['-c', 'command -v unzip']).status === 0;

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}

async function client(fake, { timeouts = {}, clock } = {}) {
  const io = await openUsb(fake.device);
  return new AdbConnection(io, { timeouts, ...(clock ? { clock } : {}) }).connect();
}

// ---- shared rules -----------------------------------------------------

test('console-state.js makes the decisions in the shared vectors (same as musth/rules.py)', async () => {
  for (const c of VECTORS.cases) {
    let rec = {};
    for (const st of c.steps) {
      if (st.op === 'send') rec = afterInstall(planSend(rec, { active: st.active, font: st.font }, st.session), st.folder);
      else if (st.op === 'offer') assert.deepEqual(offerPutBack(rec, st.active), st.expect, c.name);
      else if (st.op === 'restore') {
        const [verdict, info, next] = planRestore(rec, st.active);
        rec = next;
        assert.equal(verdict, st.expect[0], c.name);
        if (verdict === 'apply') assert.deepEqual([info.active, info.font], st.expect.slice(1), c.name);
      } else if (st.op === 'remove') {
        const [ok, , next] = planRemove(rec, st.folder, st.active);
        rec = next;
        assert.equal(ok, st.expect, c.name);
      } else if (st.op === 'ask') assert.equal(askBeforeReplacing(rec, st.folder, st.exists), st.expect, c.name);
      else if (st.op === 'pending') rec = markPending(rec, st.folder, st.upload);
      else if (st.op === 'settle') {
        const asked = [];
        const r = await settle(rec, { installing: st.installing, lastInstall: st.lastInstall }, async (folder) => {
          asked.push(folder);
          return st.exists;
        });
        rec = r.rec;
        assert.equal(r.outcome ? r.outcome.result : null, st.expect, c.name);
        if (st.code !== undefined) assert.equal(r.outcome.code, st.code, c.name);
        assert.equal(asked.length > 0, st.existsAsked, c.name);
        assert.equal('pending' in rec, st.pendingLeft, c.name);
        if (!st.pendingLeft) assert.equal('pendingUpload' in rec, false, c.name);
        assert.deepEqual(rec.installed || [], st.expectInstalled, c.name);
      } else assert.fail(`unknown op ${st.op}`);
    }
  }
});

test('console-rules.js checks every value like musth/console.py, and quotes it as one word', () => {
  const R = makeRules(RULES);
  const n = VECTORS.names;
  for (const name of n.folder.ok) {
    R.checkFolder(name);
    const first = R.script('apply', { folder: name }).split('; T=')[0].split('PIPE; ')[1];
    const out = spawnSync('sh', ['-c', `${first}; printf %s "$F"`], { encoding: 'utf8' }).stdout;
    assert.equal(out, name);
  }
  for (const name of n.folder.bad) {
    assert.throws(() => R.checkFolder(name), undefined, JSON.stringify(name));
    assert.throws(() => R.script('apply', { folder: name }), undefined, JSON.stringify(name));
  }
  for (const s of n.slug.ok) R.folderFor(s);
  for (const s of n.slug.bad) assert.throws(() => R.folderFor(s), undefined, JSON.stringify(s));
  for (const v of n.font.ok) R.script('applyFont', { folder: 'Stock', font: v });
  for (const v of n.font.bad) assert.throws(() => R.script('applyFont', { folder: 'Stock', font: v }), undefined, JSON.stringify(v));
  for (const v of n.tmp.ok) R.script('rmTmp', { path: v });
  for (const v of n.tmp.bad) assert.throws(() => R.script('rmTmp', { path: v }), undefined, JSON.stringify(v));
  assert.throws(() => R.script('apply', { folder: 7 }));
  assert.throws(() => R.script('apply', {}), /no value for/);
});

test('zipcheck.js gives the shared archive fixtures the same verdicts as check_archive', async () => {
  const dir = join(root, 'tests', 'vectors', 'archives');
  const expected = JSON.parse(await readFile(join(dir, 'expected.json'), 'utf8'));
  assert.ok(Object.keys(expected).length >= 8);
  for (const [name, ok] of Object.entries(expected)) {
    const bytes = new Uint8Array(await readFile(join(dir, name)));
    if (ok) checkArchive(bytes, RULES.archive);
    else assert.throws(() => checkArchive(bytes, RULES.archive), undefined, name);
  }
});

// ---- the adb client ---------------------------------------------------

test('packets: header layout, magic and checksum as in protocol.txt / adb.cpp', () => {
  const data = new TextEncoder().encode('host::\0');
  const h = encodePacket(A_CNXN, 0x01000001, 4096, data);
  assert.equal(h.length, 24);
  assert.deepEqual([...h.subarray(0, 4)], [...new TextEncoder().encode('CNXN')]);
  const d = decodeHeader(h);
  assert.equal(d.length, data.length);
  assert.equal(d.check, checksum(data));
  assert.equal(d.magic, (A_CNXN ^ 0xffffffff) >>> 0);
  h[20] ^= 1;
  assert.throws(() => decodeHeader(h), /magic/);
});

test('connect, shell and sync push/pull against the fake adbd, with no protocol violations', async () => {
  const fake = new FakeAdbd({ shell: async (cmd) => ({ out: `ran ${cmd}\n`.repeat(500) }) });
  const c = await client(fake);
  assert.match(c.banner, /^device::/);
  assert.equal(c.maxPayload, 4096);
  const out = await c.shell('echo hi');
  assert.equal(out, 'ran echo hi\n'.repeat(500));
  // Big enough for many DATA chunks and many adb packets; an exact
  // multiple of the USB packet size also needs a zero-length packet.
  for (const size of [0, 1, 512, 4096, 200000]) {
    const bytes = new Uint8Array(size).map((_, i) => (i * 7) & 255);
    const s = await c.sync();
    await s.push(`/tmp/f${size}`, bytes, { mode: 0o644 });
    assert.deepEqual(fake.files.get(`/tmp/f${size}`), bytes);
    assert.deepEqual(await s.pull(`/tmp/f${size}`), bytes);
    await s.close();
  }
  const s = await c.sync();
  await assert.rejects(s.pull('/nope'), (e) => e instanceof AdbError && e.kind === 'fail' && /No such file/.test(e.message));
  await s.close();
  assert.deepEqual(fake.violations, []);
  c.close();
});

test('a bigger device maxdata is used, never more than announced', async () => {
  const fake = new FakeAdbd({ maxdata: 256 * 1024 });
  const c = await client(fake);
  assert.equal(c.maxPayload, 256 * 1024);
  const bytes = new Uint8Array(700000).fill(9);
  const s = await c.sync();
  await s.push('/tmp/big', bytes);
  await s.close();
  assert.equal(fake.files.get('/tmp/big').length, bytes.length);
  assert.deepEqual(fake.violations, []);
  c.close();
});

test('a sync FAIL from the console is reported with its message', async () => {
  const fake = new FakeAdbd({ failPush: () => 'Read-only file system' });
  const c = await client(fake);
  const s = await c.sync();
  await assert.rejects(s.push('/x', new Uint8Array(10)), /Read-only file system/);
  c.close();
});

test('AUTH: the client stops with a clear message instead of signing in', async () => {
  const fake = new FakeAdbd({ auth: true });
  await assert.rejects(client(fake), (e) => e.kind === 'auth' && /adb key/.test(e.message));
  assert.equal(fake.device.opened, false);
});

test('a busy interface (desktop adb holding it) says to run adb kill-server', async () => {
  const fake = new FakeAdbd({ busy: true });
  await assert.rejects(openUsb(fake.device), (e) => e.kind === 'busy' && /adb kill-server/.test(e.message));
});

test('a stall times out at its limit, closes the device and leaves nothing pending', async () => {
  // Which of the shipped limits ends each stall.
  for (const [point, limit, what] of [['connect', 'connect', /connecting/], ['shell', 'open', /opening shell/], ['data', 'okay', /sending data/]]) {
    const fake = new FakeAdbd({ stall: point });
    const clock = new ManualClock();
    const run = async () => {
      const c = await client(fake, { clock });
      if (point === 'shell') return c.shell('true');
      const s = await c.sync();
      return s.push('/tmp/x', new Uint8Array(100000));
    };
    await assert.rejects(atLimit(fake, clock, run(), TIMEOUTS[limit]), (e) => e.kind === 'timeout' && what.test(e.message) && e.message.includes(`within ${Math.round(TIMEOUTS[limit] / 1000)} s`), point);
    assert.equal(fake.device.opened, false, point);
    assert.equal(fake.readers.length, 0, `${point}: pending transfers were cancelled`);
  }
});

test('a command past its time limit drops the connection as before, and the console is told CLSE first', async () => {
  for (const shellV2 of [true, false]) {
    const fake = new FakeAdbd({ shellV2, shell: async () => new Promise(() => {}) });
    const c = await client(fake);
    const run = c.exec('hang', { timeout: 100 });
    await waitFor(() => fake.streams.size === 1, 'the command running on the console');
    await assert.rejects(run, (e) => e.kind === 'timeout' && /did not answer within/.test(e.message));
    assert.ok(c.error, 'the connection is dropped, as before');
    await waitFor(() => fake.device.opened === false, 'the device closed after the CLSE');
    assert.equal((fake.hostCloses || []).length, 1, 'the console was told CLSE for the running command');
    assert.deepEqual(fake.violations, []);
  }
});

// A packet is two transfers, header and payload. The CLSE sent on a drop
// must never land between them: adbd would take it as the payload and be
// left reading the stream out of step, which no later host could fix.
test('the CLSE sent on a drop waits for a packet on its way, and is written at once when none is', async () => {
  const { A_OPEN } = await import('../web/adb.js');
  for (const shellV2 of [true, false]) {
    const fake = new FakeAdbd({ shellV2, shell: async () => new Promise(() => {}) });
    const c = await client(fake);
    const run = c.exec('hang', { timeout: 60000 });
    run.catch(() => {});
    await waitFor(() => fake.streams.size === 1, 'the command running on the console');
    // The next OPEN's header reaches the console, but the transfer has not
    // yet come back when the connection is dropped.
    const write = c.io.write.bind(c.io);
    let held = null;
    let release;
    c.io.write = async (data) => {
      const r = await write(data);
      if (!held && data.length === 24 && decodeHeader(data).command === A_OPEN) {
        held = new Promise((resolve) => (release = resolve));
        await held;
      }
      return r;
    };
    const open = c.open('sync:');
    open.catch(() => {});
    await waitFor(() => held !== null, 'the OPEN header on its way');
    c.close();
    await ticks();
    assert.equal((fake.hostCloses || []).length, 0, 'no CLSE inside the packet');
    release();
    await assert.rejects(run, (e) => e instanceof AdbError);
    await assert.rejects(open, (e) => e instanceof AdbError);
    await waitFor(() => fake.device.opened === false, 'the device closed after the CLSE');
    assert.deepEqual(fake.violations, [], 'every packet the console got was whole');
    assert.equal(fake.hostCloses.length, 1, 'the CLSE came after the packet');
    assert.ok(fake.log.includes(A_OPEN) && fake.log.lastIndexOf(0x45534c43) > fake.log.lastIndexOf(A_OPEN));

    // With nothing on its way, the CLSE is handed to USB before close()
    // returns, ahead of whatever the caller does next (pagehide's forget).
    const fake2 = new FakeAdbd({ shellV2, shell: async () => new Promise(() => {}) });
    const c2 = await client(fake2);
    const run2 = c2.exec('hang', { timeout: 60000 });
    run2.catch(() => {});
    await waitFor(() => fake2.streams.size === 1, 'the command running on the console');
    await ticks();
    const out = [];
    const write2 = c2.io.write.bind(c2.io);
    c2.io.write = (data) => {
      out.push(data.length === 24 ? decodeHeader(data).command : -1);
      return write2(data);
    };
    c2.close();
    assert.deepEqual(out, [0x45534c43], 'written in close() itself');
    await assert.rejects(run2, (e) => e instanceof AdbError);
    await waitFor(() => fake2.device.opened === false, 'the device closed after the CLSE');
    assert.deepEqual(fake2.violations, []);
  }
});

// A console that stopped reading its OUT endpoint cannot take a CLSE
// either: the drop still closes the device within its ceiling.
test('a write that never ends does not hold the drop past its ceiling', async () => {
  const { BYE_MS } = await import('../web/adb.js');
  const fake = new FakeAdbd({ shell: async () => new Promise(() => {}) });
  const c = await client(fake);
  const run = c.exec('hang', { timeout: 60000 });
  run.catch(() => {});
  await waitFor(() => fake.streams.size === 1, 'the command running on the console');
  fake.stallOut = true;
  fake.outCount = 0;
  const stuck = c.open('sync:').catch((e) => e);
  await ticks();
  const t0 = Date.now();
  c.close();
  await assert.rejects(run, (e) => e instanceof AdbError);
  await waitFor(() => fake.device.opened === false, 'the device closed at the ceiling', 5000);
  assert.ok(Date.now() - t0 < BYE_MS + 2000, `closed ${Date.now() - t0} ms after the drop`);
  assert.ok((await stuck) instanceof AdbError);
  assert.deepEqual(fake.violations, []);
});

// After a drop the old connection still sends its CLSE and then closes the
// device. The next action connects again at once; it must wait for that
// close, or the close would land on the new connection and end it too.
test('a connection made right after a drop waits for the dropped one to close the device', async () => {
  const fake = new FakeAdbd({ shell: async () => ({ out: 'Stock\n1\n' }) });
  // The CLSE takes a while to go out, as a busy console can make it.
  const out = fake.device.transferOut.bind(fake.device);
  fake.device.transferOut = async (n, data) => {
    if (data.byteLength === 24 && new DataView(data.buffer, data.byteOffset, 24).getUint32(0, true) === 0x45534c43) await new Promise((r) => setTimeout(r, 100));
    return out(n, data);
  };
  const t = usbTransport({ usb: fakeUsb([fake.device]), storage: memoryStorage(), rules: RULES, timeouts: { status: 200 } });
  try {
    const first = await t.status();
    assert.equal(first.state, 'ok', first.message);
    const answer = fake.shell;
    fake.shell = async () => new Promise(() => {});
    assert.equal((await t.status()).state, 'stalled', 'the status command past its limit drops the connection');
    fake.shell = answer;
    const next = await t.status();
    assert.equal(next.state, 'ok', `connected again right after the drop (${next.message || ''})`);
    assert.equal((fake.hostCloses || []).length, 1, 'the dropped command was told CLSE');
    assert.equal((await t.status()).state, 'ok', 'and the new connection was not closed under it');
    assert.deepEqual(fake.violations, []);
  } finally {
    t.close();
  }
});

test('unplugging mid-transfer fails the transfer and the connection, not the page', async () => {
  const fake = new FakeAdbd({ unplugAfterBytes: 100000 });
  const c = await client(fake);
  const s = await c.sync();
  await assert.rejects(s.push('/tmp/x', new Uint8Array(300000)), (e) => e instanceof AdbError);
  assert.ok(c.error);
  await assert.rejects(c.shell('true'), (e) => e instanceof AdbError);
  assert.equal(fake.files.has('/tmp/x'), false);
});

// ---- the transport, end to end ----------------------------------------

// A scratch "console": theme folder, config values, the frontend's tools,
// all under one temporary folder; console paths in commands point there.
async function scratchConsole({ active = 'Stock', font = '2', themes = ['Stock', 'musth-keep'], shellV2 = true } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'musth-fake-console-'));
  const p = (...a) => join(dir, ...a);
  await mkdir(p('theme'), { recursive: true });
  await mkdir(p('tmp'));
  await mkdir(p('bin'));
  await mkdir(p('fonts'));
  await mkdir(p('stock', 'glyph', 'bar'), { recursive: true });
  for (const t of themes) {
    await mkdir(p('theme', t));
    await writeFile(p('theme', t, 'version.txt'), '2606.0\n');
  }
  await writeFile(p('active'), active);
  await writeFile(p('font'), font);
  await writeFile(p('boot_id'), '0b0e-1\n');
  await writeFile(p('uptime'), '1000.25 5.00\n');
  await writeFile(p('service.sh'), [
    `GET_VAR() { case "$2" in theme/active) cat '${p('active')}' ;; settings/advanced/font) cat '${p('font')}' ;; settings/font/name) cat '${p('fontname')}' 2>/dev/null ;; esac; }`,
    `SET_VAR() { case "$2" in theme/active) printf %s "$3" > '${p('active')}' ;; settings/advanced/font) printf %s "$3" > '${p('font')}' ;; esac; }`,
    `FRONTEND() { echo "$*" >> '${p('frontend.log')}'; }`,
  ].join('\n'));
  await writeFile(p('mufbset'), `#!/bin/sh\nprintf '\\211PNG\\r\\n\\032\\nfake' > "$2"\n`);
  await chmod(p('mufbset'), 0o755);
  // unzip that can be told to wait at a gate (to pull the cable mid-install):
  // with a file "slow" it says it has started and waits for a file "go".
  await writeFile(p('bin', 'unzip'), `#!/bin/sh\nif [ -f '${p('slow')}' ]; then : > '${p('unzipping')}'; while [ ! -f '${p('go')}' ]; do sleep 0.01; done; fi\nexec ${spawnSync('sh', ['-c', 'command -v unzip'], { encoding: 'utf8' }).stdout.trim() || 'unzip'} "$@"\n`);
  await chmod(p('bin', 'unzip'), 0o755);
  // One pass: a path already pointed here is not mapped again (where the
  // temporary folder is /tmp, dir itself starts with /tmp/musth-).
  const paths = new Map([
    [RULES.themeDir, p('theme')],
    [RULES.activeFile, p('active')],
    [RULES.fontDir, p('fonts')],
    [RULES.glyphTheme, p('stock')],
    ['/opt/muos/script/var/service.sh', p('service.sh')],
    ['/opt/muos/frontend/mufbset', p('mufbset')],
    ['/tmp/musth-', p('tmp', 'musth-')],
    // The boot id and uptime the install lock is judged by: files here.
    [RULES.bootIdFile, p('boot_id')],
    [RULES.uptimeFile, p('uptime')],
  ]);
  const anyPath = new RegExp([...paths.keys()].map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
  const map = (s) => s.replace(anyPath, (m) => paths.get(m));
  const procs = new Set();
  const fake = new FakeAdbd({
    serial: 'CONSOLE42',
    shellV2,
    shell: (cmd, f, mode) => new Promise((resolve) => {
      // Its own process group, as adbd's setsid() child.
      // What it may write is capped (ulimit -f, 32 MB), as every test shell.
      const child = spawn('sh', ['-c', `ulimit -f 65536; ${map(cmd)}`], { detached: true, env: { ...process.env, PATH: `${p('bin')}:${process.env.PATH}` } });
      child.mode = mode;
      procs.add(child);
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      child.on('close', (code, signal) => {
        procs.delete(child);
        resolve({ out, code: signal ? 128 + 1 : code });
      });
      child.on('error', () => {});
      child.stdout.on('error', () => {});
    }),
  });
  fake.writeFile = async (path, bytes) => writeFile(map(path), bytes);
  fake.readFile = async (path) => readFile(map(path)).catch(() => null);
  // A pulled cable hangs up the shell as adbd does (shell_service.cpp):
  // with the shell protocol, SIGHUP to the shell itself; without it the
  // shell runs under a PTY, whose hang-up reaches its whole process group.
  fake.ondisconnect = () => {
    for (const c of procs) {
      try {
        process.kill(c.mode === 'v2' ? c.pid : -c.pid, 'SIGHUP');
      } catch {
        // already gone
      }
    }
  };
  // Every shell the fake console started has ended.
  const done = () => waitFor(() => procs.size === 0, 'the console\'s commands ending');
  const exists = (...a) => stat(p(...a)).then(() => true, () => false);
  return {
    dir, p, fake, done, exists,
    ls: async (...a) => (await readdir(p(...a))).sort(),
    active: async () => readFile(p('active'), 'utf8'),
    font: async () => readFile(p('font'), 'utf8'),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

const okZip = async () => new Uint8Array(await readFile(join(root, 'tests', 'vectors', 'archives', 'ok.zip')));

test('no WebUSB: the transport says so and which browsers have it', async () => {
  const t = usbTransport({ usb: undefined, storage: memoryStorage(), rules: RULES });
  assert.equal(t.available, false);
  assert.match(t.unavailableText, /Chrome.*Edge/);
  assert.match(t.unavailableText, /Firefox and Safari/);
  assert.equal((await t.status()).state, 'no-webusb');
});

test('no device chosen: nothing is requested until Connect, then the chooser gets the adb filter', async () => {
  const con = await scratchConsole();
  try {
    const usb = fakeUsb([], { choose: () => con.fake.device });
    const storage = memoryStorage();
    const t = usbTransport({ usb, storage, rules: RULES });
    assert.equal((await t.status()).state, 'no-device-chosen');
    assert.equal(usb.requests.length, 0, 'status never opens the chooser');
    await t.connect();
    assert.deepEqual(usb.requests, [{ filters: USB_FILTERS }]);
    assert.deepEqual(USB_FILTERS, [{ classCode: 0xff, subclassCode: 0x42, protocolCode: 1 }]);
    const s = await t.status();
    assert.equal(s.state, 'ok');
    assert.equal(s.active, 'Stock');
    assert.equal(s.serial, 'CONSOLE42');
    t.close();
    // A cancelled chooser rejects and changes nothing.
    const t2 = usbTransport({ usb: fakeUsb([]), storage: memoryStorage(), rules: RULES });
    await assert.rejects(t2.connect(), (e) => e.name === 'NotFoundError');
  } finally {
    await con.cleanup();
  }
});

test('a console chosen before reconnects without asking again', async () => {
  const con = await scratchConsole();
  try {
    const usb = fakeUsb([con.fake.device]);
    const t = usbTransport({ usb, storage: memoryStorage(), rules: RULES });
    assert.equal((await t.status()).state, 'ok');
    assert.equal(usb.requests.length, 0);
    // Unplugged, then plugged back in: found again by getDevices.
    con.fake.unplug();
    usb.fire('disconnect', con.fake.device);
    assert.equal((await t.status()).connected, false);
    con.fake.unplugged = false;
    con.fake.device.gone = false;
    assert.equal((await t.status()).state, 'ok');
    assert.equal(usb.requests.length, 0);
    t.close();
  } finally {
    await con.cleanup();
  }
});

test('states: several devices, interface busy, auth asked', async () => {
  const a = new FakeAdbd({ serial: 'A' });
  const b = new FakeAdbd({ serial: 'B' });
  let t = usbTransport({ usb: fakeUsb([a.device, b.device]), storage: memoryStorage(), rules: RULES });
  assert.equal((await t.status()).state, 'several');
  t = usbTransport({ usb: fakeUsb([new FakeAdbd({ busy: true }).device]), storage: memoryStorage(), rules: RULES });
  const busy = await t.status();
  assert.equal(busy.state, 'claimed');
  assert.match(busy.message, /adb kill-server/);
  t = usbTransport({ usb: fakeUsb([new FakeAdbd({ auth: true }).device]), storage: memoryStorage(), rules: RULES });
  assert.equal((await t.status()).state, 'auth');
  const stalled = new FakeAdbd({ stall: 'shell' });
  const clock = new ManualClock();
  t = usbTransport({ usb: fakeUsb([stalled.device]), storage: memoryStorage(), rules: RULES, clock });
  assert.equal((await atLimit(stalled, clock, t.status(), TIMEOUTS.open)).state, 'stalled');
});

for (const shellV2 of [true, false]) test(`send, capture, put back and remove: the same steps and rules as the local server (${shellV2 ? 'shell protocol' : 'old adbd, plain shell'})`, { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole({ shellV2 });
  try {
    const storage = memoryStorage();
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage, rules: RULES });
    const zip = await okZip();
    assert.deepEqual(await t.send('one', zip, 'page-a'), { installed: 'musth-one' });
    assert.equal(await con.active(), 'musth-one');
    assert.deepEqual(await con.ls('theme'), ['Stock', 'musth-keep', 'musth-one']);
    // The upload is gone; the install's own answer stays (one line).
    assert.deepEqual(await con.ls('tmp'), ['musth-install.last'], 'the upload is gone');
    let s = await t.status();
    assert.deepEqual(s.previous, { active: 'Stock', font: '2' });
    assert.deepEqual(s.installed, ['musth-one']);
    // A second send from the same page keeps "Stock" as the one to put back;
    // re-sending replaces the copy through the swap.
    await t.send('two', zip, 'page-a');
    await t.send('two', zip, 'page-a');
    assert.deepEqual(await con.ls('theme'), ['Stock', 'musth-keep', 'musth-one', 'musth-two']);
    s = await t.status();
    assert.deepEqual(s.previous, { active: 'Stock', font: '2' });
    // Capture: the frontend's capture tool, then read back as hex text.
    const shot = await t.capture();
    assert.equal(shot.type, 'image/png');
    assert.deepEqual([...new Uint8Array(await shot.arrayBuffer()).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    assert.deepEqual(await con.ls('tmp'), ['musth-install.last'], 'the capture is removed');
    // Remove: only what was sent from here, never the active one, never his.
    await assert.rejects(t.remove('musth-two'), /active theme/);
    await assert.rejects(t.remove('musth-keep'), /not sent from this browser/);
    await assert.rejects(t.remove('Stock'), /only musth- themes/);
    await t.remove('musth-one');
    assert.deepEqual(await con.ls('theme'), ['Stock', 'musth-keep', 'musth-two']);
    // Put back: exactly the theme and font found before the first send.
    await writeFile(con.p('font'), '1');
    assert.deepEqual(await t.putBack(), { active: 'Stock' });
    assert.equal(await con.active(), 'Stock');
    assert.equal(await con.font(), '2');
    assert.equal((await t.status()).previous, null);
    await assert.rejects(t.putBack(), /nothing to restore/);
    const log = await readFile(con.p('frontend.log'), 'utf8');
    assert.match(log, /stop\nstart launcher/);
    assert.deepEqual(con.fake.violations, []);
    t.close();
  } finally {
    await con.cleanup();
  }
});

test('put back is refused, and forgotten, once the owner chose another theme', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole();
  try {
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES });
    await t.send('one', await okZip(), 'p');
    await writeFile(con.p('active'), 'musth-keep');
    assert.equal((await t.status()).previous, null);
    await assert.rejects(t.putBack(), /the console shows musth-keep/);
    assert.equal(await con.active(), 'musth-keep');
    t.close();
  } finally {
    await con.cleanup();
  }
});

test('what to put back is kept per console, and a tampered record never reaches a command', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole();
  try {
    const storage = memoryStorage();
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage, rules: RULES });
    await t.send('one', await okZip(), 'p');
    assert.ok(storage.getItem('musth.console.v1:CONSOLE42'));
    assert.equal(storage.getItem('musth.console.v1:OTHER'), null);
    // Someone edits storage to smuggle a command into "put back".
    storage.setItem('musth.console.v1:CONSOLE42', JSON.stringify({ previous: { active: '../../x', font: '1; reboot' }, applied: 'musth-one' }));
    const before = con.fake.commands.length;
    await assert.rejects(t.putBack(), /refused: bad value/);
    assert.equal(con.fake.commands.length, before + 1, 'only the status read ran');
    assert.equal(await con.active(), 'musth-one');
    storage.setItem('musth.console.v1:CONSOLE42', '{not json');
    assert.equal((await t.status()).previous, null);
    t.close();
  } finally {
    await con.cleanup();
  }
});

test('an unsafe or non-theme archive is refused before anything is pushed', async () => {
  const con = await scratchConsole();
  try {
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES });
    const bad = new Uint8Array(await readFile(join(root, 'tests', 'vectors', 'archives', 'parent.zip')));
    await assert.rejects(t.send('one', bad, 'p'), /not sent: unsafe path/);
    await assert.rejects(t.send('Bad Name', await okZip(), 'p'), /lower-case/);
    assert.equal(con.fake.fileBytes, 0);
    assert.equal(await con.active(), 'Stock');
    t.close();
  } finally {
    await con.cleanup();
  }
});

test('cable pulled (or page closed) during the push: old copy, active theme and record untouched', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole({ themes: ['Stock', 'musth-one'] });
  try {
    await writeFile(con.p('theme', 'musth-one', 'name.txt'), 'old');
    const storage = memoryStorage();
    const usb = fakeUsb([con.fake.device]);
    const t = usbTransport({ usb, storage, rules: RULES });
    con.fake.unplugAfterBytes = 1;
    await assert.rejects(t.send('one', await okZip(), 'p', { replace: true }));
    await con.done();
    assert.equal(await readFile(con.p('theme', 'musth-one', 'name.txt'), 'utf8'), 'old');
    assert.deepEqual(await con.ls('theme'), ['Stock', 'musth-one']);
    assert.equal(await con.active(), 'Stock');
    assert.equal(storage.getItem('musth.console.v1:CONSOLE42'), null);
    t.close();
  } finally {
    await con.cleanup();
  }
});

test('an install past its time limit keeps the pending note, as on main: the answer was lost, not refused', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole({ themes: ['Stock'] });
  try {
    const storage = memoryStorage();
    const clock = new ManualClock();
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage, rules: RULES, timeouts: { install: INSTALL_LIMIT }, clock });
    // unzip waits at its gate past the install's time limit.
    await writeFile(con.p('slow'), '');
    await assert.rejects(lostInstall(t, clock, con), (e) => /did not answer within/.test(e.message));
    assert.equal((JSON.parse(storage.getItem('musth.console.v1:CONSOLE42')) || {}).pending, 'musth-lost', 'the answer was lost, not refused');
    // The script goes on and finishes; the next status records the theme as sent from here.
    await writeFile(con.p('go'), '');
    await con.done();
    assert.deepEqual(await con.ls('theme'), ['Stock', 'musth-lost']);
    const st = await t.status();
    assert.deepEqual(st.installed, ['musth-lost']);
    t.close();
  } finally {
    // The gate opens whatever happened, so a failure cannot leave unzip waiting.
    await writeFile(con.p('go'), '');
    await con.cleanup();
  }
});

for (const shellV2 of [true, false]) test(`cable pulled during the install: the swap still finishes, nothing half-done, not applied (${shellV2 ? 'shell protocol' : 'PTY hang-up'})`, { skip: !hasUnzip && 'unzip not installed' }, async () => {
  for (const withTrap of [true, false]) {
    const con = await scratchConsole({ themes: ['Stock', 'musth-one'], shellV2 });
    try {
      const rules = withTrap ? RULES : { ...RULES, scripts: { ...RULES.scripts, install: RULES.scripts.install.replace("trap '' HUP PIPE; ", '') } };
      const storage = memoryStorage();
      const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage, rules });
      await writeFile(con.p('slow'), '');
      // The cable goes while unzip surely runs (it waits at its gate), then
      // the gate opens: the script goes on only if it ignores the hang-up.
      const origShell = con.fake.shell;
      con.fake.shell = (cmd, f, mode) => {
        if (cmd.includes('.incoming')) {
          waitFor(() => con.exists('unzipping'), 'unzip starting').then(() => {
            con.fake.unplug();
            return writeFile(con.p('go'), '');
          });
        }
        return origShell(cmd, f, mode);
      };
      await assert.rejects(t.send('one', await okZip(), 'p', { replace: true }));
      await con.done();
      const left = await con.ls('theme');
      if (withTrap) {
        assert.deepEqual(left, ['Stock', 'musth-one'], 'no .incoming or .old left behind');
        await stat(con.p('theme', 'musth-one', 'name.txt'));
        assert.equal(await con.active(), 'Stock', 'set active only after the move, and only by apply');
      } else {
        // Without the trap the hang-up kills the script half-way: this is
        // what the trap is for.
        assert.ok(left.some((f) => f.endsWith('.incoming')), `expected leftovers without the trap, got ${left}`);
      }
      t.close();
    } finally {
      await con.cleanup();
    }
  }
});

for (const shellV2 of [true, false]) test(`a script's exit code becomes its message from the rules (${shellV2 ? 'shell protocol' : 'plain shell'})`, { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole({ shellV2 });
  try {
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES });
    await t.send('one', await okZip(), 'p');
    // The theme to put back was deleted on the console meanwhile: exit 8.
    await rm(con.p('theme', 'Stock'), { recursive: true });
    await assert.rejects(t.putBack(), (e) => e.message === RULES.exitCodes['8']);
    assert.equal(await con.active(), 'musth-one');
    t.close();
  } finally {
    await con.cleanup();
  }
});

test('status parsing matches musth/console.py parse_status, Glyph Sizes included', () => {
  const R = makeRules(RULES);
  // Measured on the console on 2026-12-24 (PTY line ends).
  assert.deepEqual(R.parseStatus('Night Owl - Deep Blue\r\n2\r\n16\r\n0\r\n-1\r\n28\r\n'), { active: 'Night Owl - Deep Blue', font: '2', glyphOverrides: { list: 16, header: 0, footer: -1, grid: 28 }, settings: {}, installing: null, lastInstall: null });
  assert.deepEqual(R.parseStatus('Stock\n1\n-2\n-2\n-2\n-2\n').glyphOverrides, {});
  assert.deepEqual(R.parseStatus('Stock\n1\n').glyphOverrides, {});
  assert.deepEqual(R.parseStatus('Stock\n1\nx;y\n').glyphOverrides, {});
});

test('status parsing gives the shared vectors exactly (same rules as musth/console.py)', async () => {
  const V = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'status.json'), 'utf8'));
  const R = makeRules(RULES);
  for (const c of V.cases) assert.deepEqual(R.parseStatus(c.input), { active: c.active, font: c.font, glyphOverrides: c.glyphOverrides, settings: c.settings, installing: c.installing ?? null, lastInstall: c.lastInstall ?? null }, c.name);
});

test('scripts fail closed: unknown values, values for fixed keys and unknown placeholders are refused', () => {
  const R = makeRules(RULES);
  assert.throws(() => R.script('rmTmp', { path: '/tmp/musth-a.png', themeDir: '/' }), /not a value a script takes/);
  assert.throws(() => R.script('rmTmp', { path: '/tmp/musth-a.png', dir: 'x' }), /not a value a script takes/);
  assert.throws(() => R.script('apply', {}), /no value for \{folder\}/);
  const renamed = makeRules({ ...RULES, scripts: { ...RULES.scripts, odd: 'rm -rf {dir}' } });
  assert.throws(() => renamed.script('odd', {}), /unknown placeholder \{dir\}/);
  // Reserved entries of the theme folder are not themes, whoever asks.
  for (const f of RULES.reservedFolders) {
    assert.throws(() => R.checkFolder(f), /bad theme folder/);
    assert.throws(() => R.script('apply', { folder: f }), /not a theme/);
  }
  R.checkFolder('MustardOS');
});

// ---- review fixes ------------------------------------------------------

// A page with document events, for the hide and close behaviour.
function fakePage() {
  const handlers = { visibilitychange: [], pagehide: [], freeze: [] };
  const doc = { hidden: false, addEventListener: (type, fn) => handlers[type] && handlers[type].push(fn) };
  const saved = { document: globalThis.document, addEventListener: globalThis.addEventListener };
  globalThis.document = doc;
  globalThis.addEventListener = (type, fn) => handlers[type] && handlers[type].push(fn);
  return {
    doc,
    hide() {
      doc.hidden = true;
      for (const fn of handlers.visibilitychange) fn();
    },
    close() {
      for (const fn of handlers.pagehide) fn();
    },
    freeze() {
      for (const fn of handlers.freeze) fn();
    },
    restore() {
      globalThis.document = saved.document;
      globalThis.addEventListener = saved.addEventListener;
    },
  };
}

test('an action waits behind a running status check instead of failing busy', async () => {
  const con = await scratchConsole();
  try {
    // The status script is held at a gate, so the action surely arrives
    // while it runs.
    const orig = con.fake.shell;
    const g = gate();
    let held = false;
    con.fake.shell = async (cmd, f, mode) => {
      if (cmd.includes('theme/active)') && !held) {
        held = true;
        await g.pass();
      }
      return orig(cmd, f, mode);
    };
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES });
    const st = t.status();
    await g.entered;
    const shot = t.capture();
    await ticks();
    g.open();
    assert.equal((await st).state, 'ok');
    assert.equal((await shot).type, 'image/png');
    // A status check while an action runs says busy at once.
    const again = t.capture();
    assert.equal((await t.status()).state, 'busy');
    await again;
    assert.equal((await t.status()).state, 'ok');
    t.close();
  } finally {
    await con.cleanup();
  }
});

// The limits themselves, as shipped: the tests above take them from the
// constants, so a changed value would still pass there; here it fails.
test('the shipped time limits are the agreed values', async () => {
  assert.deepEqual(TIMEOUTS, { connect: 10000, open: 10000, okay: 15000, read: 30000, write: 15000 });
  assert.equal(IDLE_FORGET_MS, 600000, 'ten minutes without console actions');
  // The other-tab probe waits 300 ms for an answer: seen on the manual
  // clock while a tab whose interface is held asks the page's channel.
  const fake = new FakeAdbd({ busy: true });
  const clock = new ManualClock();
  const t = usbTransport({ usb: fakeUsb([fake.device]), storage: memoryStorage(), rules: RULES, clock });
  const st = t.status();
  await waitFor(() => clock.pending().length > 0, 'the other-tab probe starting');
  assert.deepEqual(clock.pending().map((x) => x.ms), [300]);
  clock.advance(299);
  assert.equal(await isSettled(st), false, 'still asking 1 ms before 300 ms');
  clock.advance(1);
  assert.equal((await st).state, 'claimed', 'no other tab answered: the interface is held elsewhere');
  t.close();
});

test('a pull the console never answers ends at the read limit', async () => {
  const fake = new FakeAdbd({ stall: 'recv' });
  const clock = new ManualClock();
  const c = await client(fake, { clock });
  const s = await c.sync();
  await assert.rejects(atLimit(fake, clock, s.pull('/tmp/x'), TIMEOUTS.read), (e) => e.kind === 'timeout' && /reading data/.test(e.message) && e.message.includes(`within ${TIMEOUTS.read / 1000} s`));
  assert.ok(c.error);
  assert.equal(fake.device.opened, false, 'the device is closed');
});

test('a console that stops reading writes ends the connection at the write limit, never a hung page', async () => {
  const fake = new FakeAdbd({ stallOut: true });
  const clock = new ManualClock();
  const c = await client(fake, { clock });
  await assert.rejects(atLimit(fake, clock, c.shell('true'), TIMEOUTS.write), (e) => e.kind === 'timeout' && /sending to the console/.test(e.message));
  assert.ok(c.error);
  assert.equal(fake.outWaiters.length, 0, 'the pending write was cancelled');
  // A stream that is open when the writes stop: only the write's own time
  // limit can end it (no OKAY wait has started yet).
  const f1 = new FakeAdbd({ stallOut: 2 });
  const clock1 = new ManualClock();
  const c1 = await client(f1, { clock: clock1 });
  const sync = await c1.sync();
  await assert.rejects(atLimit(f1, clock1, sync.push('/tmp/x', new Uint8Array(100)), TIMEOUTS.write), (e) => e.kind === 'timeout' && /sending to the console/.test(e.message));
  // Through the transport: the action fails and the next check is not stuck on busy.
  const f2 = new FakeAdbd({ stallOut: true });
  const clock2 = new ManualClock();
  const t = usbTransport({ usb: fakeUsb([f2.device]), storage: memoryStorage(), rules: RULES, clock: clock2 });
  assert.equal((await atLimit(f2, clock2, t.status(), TIMEOUTS.write)).state, 'stalled');
  assert.equal((await atLimit(f2, clock2, t.status(), TIMEOUTS.write)).state, 'stalled', 'the next check is not stuck on busy');
  t.close();
});

test('a musth- folder this browser did not send is replaced only after a yes', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole({ themes: ['Stock', 'musth-paper'] });
  try {
    await writeFile(con.p('theme', 'musth-paper', 'name.txt'), 'his own');
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES });
    await assert.rejects(t.send('paper', await okZip(), 'p'), (e) => e.code === 'exists' && e.folder === 'musth-paper');
    assert.equal(await readFile(con.p('theme', 'musth-paper', 'name.txt'), 'utf8'), 'his own');
    assert.equal(con.fake.fileBytes, 0, 'nothing was pushed');
    await t.send('paper', await okZip(), 'p', { replace: true });
    await t.send('paper', await okZip(), 'p'); // sent from here now: no question
    t.close();
  } finally {
    await con.cleanup();
  }
});

test('uploads left by an install that never ran are cleared before the next push', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole();
  try {
    await writeFile(con.p('tmp', 'musth-upload-dead.muxthm'), 'x'.repeat(1000));
    await writeFile(con.p('tmp', 'musth-shot.png'), 'keep');
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES });
    await t.send('one', await okZip(), 'p');
    assert.deepEqual(await con.ls('tmp'), ['musth-install.last', 'musth-shot.png']);
    t.close();
  } finally {
    await con.cleanup();
  }
});

test('a lost install answer is settled on the next status: the folder is recorded', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole();
  try {
    const storage = memoryStorage();
    const usb = fakeUsb([con.fake.device]);
    const t = usbTransport({ usb, storage, rules: RULES });
    await writeFile(con.p('slow'), '');
    const orig = con.fake.shell;
    con.fake.shell = (cmd, f, mode) => {
      if (cmd.includes('.incoming')) {
        waitFor(() => con.exists('unzipping'), 'unzip starting').then(() => {
          con.fake.unplug();
          return writeFile(con.p('go'), '');
        });
      }
      return orig(cmd, f, mode);
    };
    await assert.rejects(t.send('lost', await okZip(), 'p'));
    await con.done();
    assert.equal(JSON.parse(storage.getItem('musth.console.v1:CONSOLE42')).pending, 'musth-lost');
    con.fake.shell = orig;
    con.fake.unplugged = false;
    con.fake.device.gone = false;
    const s = await t.status();
    assert.deepEqual(s.installed, ['musth-lost']);
    assert.equal(JSON.parse(storage.getItem('musth.console.v1:CONSOLE42')).pending, undefined);
    t.close();
  } finally {
    await con.cleanup();
  }
});

// No error text carries what a script printed: a read with an exit code
// the rules do not know, or one cut off before its end, says only that.
test('no error text carries what the console printed (a read\'s hex stream, say)', async () => {
  const hexed = '631052\n 00 01 00 00 00 10 01 00 00 04 00 00 47 44 45 46\n';
  for (const shellV2 of [true, false]) {
    const fake = new FakeAdbd({
      shellV2,
      shell: async (cmd) => (cmd.includes('od -An') ? (shellV2 ? { out: hexed, code: 99 } : { out: hexed }) : { out: shellV2 ? '' : '__MUSTH_RC=0\n', code: 0 }),
    });
    const t = usbTransport({ usb: fakeUsb([fake.device]), storage: memoryStorage(), rules: RULES });
    const err = await t.capture().then(() => null, (e) => e);
    assert.ok(err, 'the capture fails');
    assert.doesNotMatch(err.message, /00 01|631052/, `${shellV2}: ${err.message}`);
    assert.equal(err.message, shellV2 ? 'the command failed on the console (exit 99)' : 'the console did not finish the command (was the cable pulled?)');
    t.close();
  }
});

// ---- installs: the lock, the installing state, a lost answer -------------

test('the page says in plain words what a running install and a settled lost answer mean', async () => {
  const { installingText, settledText } = await import('../web/console.js');
  assert.equal(installingText({ installing: null }), '');
  assert.equal(installingText({ installing: 12 }), 'an install is running on the console (12 s)');
  assert.equal(installingText({ installing: 12, pending: 'musth-a' }), 'installing musth-a, whose answer was lost; waiting for it to finish (12 s)');
  assert.match(settledText({ folder: 'musth-a', result: 'installed' }), /^The install of musth-a finished on the console after its answer was lost\. It was not applied/);
  assert.equal(settledText({ folder: 'musth-a', result: 'refused', text: RULES.exitCodes['10'] }), `musth-a was not installed: ${RULES.exitCodes['10']}.`);
  assert.match(settledText({ folder: 'musth-a', result: 'there' }), /whether it is the copy just sent cannot be told/);
  assert.match(settledText({ folder: 'musth-a', result: 'missing' }), /^musth-a is not on the console/);
  assert.equal(settledText(null), '');
});

const LOCK_VECTORS = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'install-lock.json'), 'utf8'));
// A lock's holder: this test process runs; a shell that has ended does not.
const DEAD_PID = spawnSync('sh', ['-c', 'echo $$'], { encoding: 'utf8' }).stdout.trim();
const lockText = (t) => t && t.replace('{live}', String(process.pid)).replace('{dead}', DEAD_PID);
const stored = (storage) => JSON.parse(storage.getItem('musth.console.v1:CONSOLE42') || '{}');

// Fails on main: there the status settled the pending note at once, while
// the install was still unpacking, and found no folder.
test('an install whose answer was lost is settled only once the console has finished it, from its own answer', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole({ themes: ['Stock'] });
  try {
    const storage = memoryStorage();
    const clock = new ManualClock();
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage, rules: RULES, timeouts: { install: INSTALL_LIMIT }, clock });
    // unzip waits at its gate past the install's time limit.
    await writeFile(con.p('slow'), '');
    await assert.rejects(lostInstall(t, clock, con), (e) => e.code === 'lost' && e.folder === 'musth-lost' && /did not answer the install of musth-lost/.test(e.message) && /waits until the console has finished/.test(e.message));
    assert.equal(stored(storage).pending, 'musth-lost');
    assert.match(stored(storage).pendingUpload, /^musth-upload-[0-9a-f]{8}\.muxthm$/);
    const during = await t.status();
    assert.equal(during.state, 'ok');
    assert.equal(during.installing, 0, 'the console reports the install running');
    assert.equal(during.pending, 'musth-lost');
    assert.equal(during.settled, undefined);
    assert.deepEqual(during.installed, []);
    assert.equal(stored(storage).pending, 'musth-lost', 'not settled while it runs');
    await writeFile(con.p('go'), '');
    await con.done();
    const after = await t.status();
    assert.equal(after.installing, null);
    assert.deepEqual(after.settled, { folder: 'musth-lost', result: 'installed' }, 'settled from the console\'s own answer');
    assert.deepEqual(after.installed, ['musth-lost']);
    assert.equal(after.pending, null);
    assert.equal(stored(storage).pending, undefined);
    assert.equal(stored(storage).pendingUpload, undefined);
    assert.equal((await t.status()).settled, undefined, 'told once');
    assert.equal(await con.active(), 'Stock', 'not applied: the answer was lost');
    t.close();
  } finally {
    await writeFile(con.p('go'), '');
    await con.done();
    await con.cleanup();
  }
});

// Fails on main: there the second send cleared the uploads, pushed, and
// ran its install over the first one's half-unpacked folder.
test('a second send while an install still runs is refused before anything is pushed, and the first finishes intact', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole({ themes: ['Stock'] });
  try {
    const storage = memoryStorage();
    const clock = new ManualClock();
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage, rules: RULES, timeouts: { install: INSTALL_LIMIT }, clock });
    await writeFile(con.p('slow'), '');
    await assert.rejects(lostInstall(t, clock, con), (e) => e.code === 'lost');
    const first = (await con.ls('tmp')).filter((n) => n.startsWith('musth-upload-'));
    assert.equal(first.length, 1, 'the first upload is being unpacked');
    await assert.rejects(t.send('lost', await okZip(), 'p'), (e) => e.code === 'installing' && /An install is still running on the console \(for 0 s\), so nothing was sent/.test(e.message));
    assert.deepEqual((await con.ls('tmp')).filter((n) => n.startsWith('musth-upload-')), first, 'nothing pushed and nothing cleared');
    assert.equal(stored(storage).pending, 'musth-lost', 'the first send\'s note is kept');
    await writeFile(con.p('go'), '');
    await con.done();
    assert.deepEqual(await con.ls('theme'), ['Stock', 'musth-lost'], 'no .incoming or .old left');
    await stat(con.p('theme', 'musth-lost', 'version.txt'));
    // Once it has finished, the next status settles the first send, and
    // Send works again.
    assert.deepEqual((await t.status()).settled, { folder: 'musth-lost', result: 'installed' });
    await rm(con.p('slow'));
    assert.deepEqual(await t.send('lost', await okZip(), 'p'), { installed: 'musth-lost' });
    t.close();
  } finally {
    await writeFile(con.p('go'), '');
    await con.done();
    await con.cleanup();
  }
});

// An install whose shell is killed outright runs no trap, and its unzip
// lives on by itself, still writing the incoming folder. The lock names that
// unzip too, so it stays held until the unzip ends (fails without that: the
// next install could clear and unpack into the folder still being written),
// then counts as free at once, with no wait for the backstop age.
test('an install killed outright keeps the lock while its unzip still runs, then frees Send at once', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole({ themes: ['Stock'] });
  try {
    const storage = memoryStorage();
    const clock = new ManualClock();
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage, rules: RULES, timeouts: { install: INSTALL_LIMIT }, clock });
    await writeFile(con.p('slow'), '');
    await assert.rejects(lostInstall(t, clock, con), (e) => e.code === 'lost');
    await waitFor(() => con.exists('unzipping'), 'unzip started');
    const holder = Number((await readlink(con.p('tmp', 'musth-install.lock'))).split(' ')[2]);
    process.kill(holder, 'SIGKILL');
    await waitFor(async () => { try { process.kill(holder, 0); return false; } catch { return true; } }, 'the shell gone');
    assert.equal((await t.status()).installing, 0, 'held while its unzip still runs');
    await assert.rejects(t.send('lost', await okZip(), 'p'), (e) => e.code === 'installing');
    // The unzip ends by itself; then the lock no longer counts.
    await writeFile(con.p('go'), '');
    await waitFor(async () => (await t.status()).installing === null, 'the lock free once the unzip has ended');
    assert.equal((await readlink(con.p('tmp', 'musth-install.lock'))).split(' ')[2], String(holder), 'no trap ran: the lock is still there');
    await rm(con.p('slow'));
    assert.deepEqual(await t.send('other', await okZip(), 'p'), { installed: 'musth-other' });
    await assert.rejects(readlink(con.p('tmp', 'musth-install.lock')), 'the new install replaced it and let it go');
    t.close();
  } finally {
    await writeFile(con.p('go'), '');
    await con.done();
    await con.cleanup();
  }
});

// The lock itself, in the install script: an install that finds it held
// (here taken between the page's status check and the install) is refused
// with its own exit code and changes nothing; that is a refusal, not a
// lost answer, so no note is kept.
test('an install that finds the lock held is refused with its own message, changes nothing and keeps no note', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole({ themes: ['Stock', 'musth-one'] });
  try {
    const storage = memoryStorage();
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage, rules: RULES });
    const orig = con.fake.shell;
    con.fake.shell = async (cmd, f, mode) => {
      if (cmd.includes('.incoming')) await symlink(`0b0e-1 990 ${process.pid}`, con.p('tmp', 'musth-install.lock'));
      return orig(cmd, f, mode);
    };
    await assert.rejects(t.send('one', await okZip(), 'p', { replace: true }), (e) => e.message === RULES.exitCodes['16']);
    assert.deepEqual(stored(storage), {}, 'a refusal keeps no note');
    assert.deepEqual(await con.ls('theme'), ['Stock', 'musth-one']);
    assert.deepEqual(await con.ls('tmp'), ['musth-install.lock'], 'the upload removed, the other install\'s lock left alone');
    assert.equal(await readlink(con.p('tmp', 'musth-install.lock')), `0b0e-1 990 ${process.pid}`);
    t.close();
  } finally {
    await con.cleanup();
  }
});

// The shared lock states (tests/vectors/install-lock.json), through the
// WebUSB transport's status and the install script on the scratch console.
test('install lock states: held ones refuse an install and show as installing, stale ones are replaced and let go', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const R = makeRules(RULES);
  for (const c of LOCK_VECTORS.cases) {
    const con = await scratchConsole({ themes: ['Stock'] });
    try {
      const lock = con.p('tmp', 'musth-install.lock');
      if (c.boot === null) await rm(con.p('boot_id'));
      else await writeFile(con.p('boot_id'), `${c.boot}\n`);
      await writeFile(con.p('uptime'), `${c.uptime}\n`);
      if (c.lock) await symlink(lockText(c.lock), lock);
      if (c.lockDir) await mkdir(lock);
      if (c.unzipLock) await symlink(lockText(c.unzipLock), `${lock}.unzip`);
      const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES });
      const st = await t.status();
      assert.equal(st.installing, c.held ? c.age : null, c.name);
      t.close();
      await con.done();
      const upload = '/tmp/musth-upload-0a1b2c3d.muxthm';
      await writeFile(con.p('tmp', 'musth-upload-0a1b2c3d.muxthm'), await okZip());
      const r = await con.fake.shell(R.script('install', { folder: 'musth-v', upload }), con.fake, 'v2');
      if (c.held) {
        assert.equal(r.code, 16, c.name);
        assert.deepEqual(await con.ls('theme'), ['Stock'], c.name);
        if (c.lock) assert.equal(await readlink(lock), lockText(c.lock), `${c.name}: the holder's lock is untouched`);
        assert.ok(!(await con.ls('tmp')).some((n) => n.startsWith('musth-upload-')), `${c.name}: the upload removed`);
      } else {
        assert.equal(r.code, 0, `${c.name}: ${r.out}`);
        assert.deepEqual(await con.ls('theme'), ['Stock', 'musth-v'], c.name);
        assert.deepEqual(await con.ls('tmp'), ['musth-install.last'], `${c.name}: the lock and any old unzip link let go`);
        assert.equal(await readFile(con.p('tmp', 'musth-install.last', 'answer'), 'utf8'), 'musth-upload-0a1b2c3d.muxthm 0\n', c.name);
      }
    } finally {
      await con.cleanup();
    }
  }
});

test('the grant is forgotten by default on unplug and when the page closes, kept when remembered', async () => {
  for (const remember of [false, true]) {
    // Unplugged (the usb disconnect event).
    const a = new FakeAdbd({ shell: async () => ({ out: 'Stock\n2\n' }) });
    const usbA = fakeUsb([a.device]);
    const storage = memoryStorage();
    const t = usbTransport({ usb: usbA, storage, rules: RULES });
    t.remember = remember;
    assert.equal((await t.status()).state, 'ok');
    usbA.fire('disconnect', a.device);
    await ticks();
    assert.equal(a.forgotten, !remember, `unplug, remember ${remember}`);
    t.close();
    // The page closed (pagehide).
    const page = fakePage();
    try {
      const b = new FakeAdbd({ shell: async () => ({ out: 'Stock\n2\n' }) });
      const tb = usbTransport({ usb: fakeUsb([b.device]), storage, rules: RULES });
      assert.equal((await tb.status()).state, 'ok');
      page.close();
      await ticks();
      assert.equal(b.forgotten, !remember, `pagehide, remember ${remember}`);
      tb.close();
    } finally {
      page.restore();
    }
  }
  // And after the shipped idle time without console actions (on the
  // manual clock: not a moment before).
  const c = new FakeAdbd({ shell: async () => ({ out: 'Stock\n2\n' }) });
  const idle = new ManualClock();
  const tc = usbTransport({ usb: fakeUsb([c.device]), storage: memoryStorage(), rules: RULES, clock: idle });
  await tc.capture().catch(() => {});
  assert.deepEqual(idle.pending().map((x) => x.ms), [IDLE_FORGET_MS], 'only the idle timer runs');
  idle.advance(IDLE_FORGET_MS - 1);
  await ticks();
  assert.equal(c.forgotten, false, 'not before the idle time');
  idle.advance(1);
  await ticks();
  assert.equal(c.forgotten, true, 'idle');
  tc.close();
  // A disconnect from the page forgets it now.
  const d = new FakeAdbd({ shell: async () => ({ out: 'Stock\n2\n' }) });
  const td = usbTransport({ usb: fakeUsb([d.device]), storage: memoryStorage(), rules: RULES });
  await td.status();
  await td.disconnect();
  assert.equal(d.forgotten, true);
  assert.equal((await td.status()).state, 'no-device-chosen');
  td.close();
});

// Fails on main: a console chosen through Connect that never connected (the
// desktop adb held its interface) was known only as the chosen one, and
// neither pagehide nor the idle let-go forgot it, so its grant outlived the
// page. Choosing another console left the first one's grant too.
test('a grant from Connect is forgotten even when it never connected, when another console is chosen, and when the page is frozen', async () => {
  for (const remember of [false, true]) {
    const page = fakePage();
    try {
      // Connect, but the desktop adb holds the interface: never connected.
      const a = new FakeAdbd({ busy: true });
      const storage = memoryStorage();
      const t = usbTransport({ usb: fakeUsb([], { choose: () => a.device }), storage, rules: RULES, channel: null });
      t.remember = remember;
      await t.connect();
      assert.equal((await t.status()).state, 'claimed');
      page.close();
      await ticks();
      assert.equal(a.forgotten, !remember, `pagehide after a Connect that never connected, remember ${remember}`);
      t.close();
      // Another console chosen instead of the first.
      const b = new FakeAdbd({ shell: async () => ({ out: 'Stock\n2\n' }) });
      const c = new FakeAdbd({ shell: async () => ({ out: 'Stock\n2\n' }) });
      let pick = b.device;
      const tb = usbTransport({ usb: fakeUsb([], { choose: () => pick }), storage, rules: RULES, channel: null });
      await tb.connect();
      assert.equal((await tb.status()).state, 'ok');
      pick = c.device;
      await tb.connect();
      await ticks();
      assert.equal(b.forgotten, !remember, `the console chosen before, remember ${remember}`);
      assert.equal(b.device.opened, false, 'its connection closed');
      assert.equal((await tb.status()).state, 'ok', 'the new one connects');
      assert.equal(c.forgotten, false);
      tb.close();
      // A page frozen in the background (it may be discarded with no pagehide).
      const d = new FakeAdbd({ shell: async () => ({ out: 'Stock\n2\n' }) });
      const td = usbTransport({ usb: fakeUsb([], { choose: () => d.device }), storage, rules: RULES, channel: null });
      await td.connect();
      assert.equal((await td.status()).state, 'ok');
      page.freeze();
      await ticks();
      assert.equal(d.forgotten, !remember, `frozen, remember ${remember}`);
      td.close();
    } finally {
      page.restore();
    }
  }
});

test('a hidden page lets go between actions; one hidden during an action lets go when it ends', async () => {
  const page = fakePage();
  const con = await scratchConsole();
  try {
    // The capture's first command waits at a gate, so the page is hidden
    // while the action surely runs.
    const orig = con.fake.shell;
    const g = gate();
    let held = false;
    con.fake.shell = async (cmd, f, mode) => {
      if (!held) {
        held = true;
        await g.pass();
      }
      return orig(cmd, f, mode);
    };
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES });
    t.remember = true;
    const shot = t.capture();
    await g.entered;
    page.hide();
    assert.equal(con.fake.claimed, true, 'still held during the action');
    g.open();
    await shot;
    assert.equal(con.fake.claimed, false, 'let go once the action ended');
    assert.equal(con.fake.forgotten, false, 'remembered: not forgotten on hide');
    t.close();
  } finally {
    page.restore();
    await con.cleanup();
  }
});

test('a second tab says another tab has the console, not the desktop adb', async () => {
  const fake = new FakeAdbd({ shell: async () => ({ out: 'Stock\n2\n' }) });
  // Each tab has its own handle on the device; the interface is held by the first.
  const otherHandle = {
    ...fake.device,
    opened: false,
    async open() { this.opened = true; },
    async claimInterface() { throw new DOMException('Unable to claim interface.', 'NetworkError'); },
    async releaseInterface() {},
    async close() { this.opened = false; },
  };
  const a = usbTransport({ usb: fakeUsb([fake.device]), storage: memoryStorage(), rules: RULES });
  // The second tab asks on the page's channel and waits for an answer; its
  // 300 ms of patience is kept on a manual clock that never moves, so the
  // answer counts however late it comes.
  const b = usbTransport({ usb: fakeUsb([otherHandle]), storage: memoryStorage(), rules: RULES, clock: new ManualClock() });
  assert.equal((await a.status()).state, 'ok');
  const s = await b.status();
  assert.equal(s.state, 'other-tab');
  assert.match(s.message, /another tab/);
  a.close();
  b.close();
});

test('protocol checks: zero-length packets, incoming checksums, old adbd, unknown commands', async () => {
  // A push of more than one packet fills whole USB packets and must end each
  // such transfer with a zero-length one (the fake checks both ways).
  const z = new FakeAdbd();
  const c = await client(z);
  const s = await c.sync();
  await s.push('/tmp/z', new Uint8Array(20000));
  await s.close();
  assert.ok(z.zlps > 0);
  assert.deepEqual(z.violations, []);
  c.close();
  // A packet whose checksum is wrong ends the connection.
  await assert.rejects(client(new FakeAdbd({ badChecksum: true })), /checksum/);
  // A protocol older than adbd's oldest is refused at connect.
  await assert.rejects(client(new FakeAdbd({ version: 0x00ffffff })), /too old/);
});

test('the exit code is the last marker: earlier output that looks like one cannot fake success', async () => {
  const storage = memoryStorage();
  storage.setItem('musth.console.v1:FAKE0001', JSON.stringify({ installed: ['musth-one'] }));
  const fake = new FakeAdbd({
    shellV2: false,
    shell: async (cmd) => ({ out: cmd.startsWith('(. /opt/muos') ? 'Stock\n2\n__MUSTH_RC=0\n' : 'printed __MUSTH_RC=0 on the way\n__MUSTH_RC=7\n' }),
  });
  const t = usbTransport({ usb: fakeUsb([fake.device]), storage, rules: RULES });
  await assert.rejects(t.remove('musth-one'), (e) => e.message === RULES.exitCodes['7']);
  t.close();
});

test('a command that prints too much is cut off with an error', async () => {
  const fake = new FakeAdbd({ maxdata: 256 * 1024, shell: async () => ({ out: 'x'.repeat(1100000) }) });
  const c = await client(fake);
  await assert.rejects(c.shell('flood'), /printed too much/);
  c.close();
});

for (const shellV2 of [true, false]) test(`cable pulled during the apply: the frontend still starts (${shellV2 ? 'shell protocol' : 'PTY hang-up'})`, { skip: !hasUnzip && 'unzip not installed' }, async () => {
  for (const withTrap of [true, false]) {
    const con = await scratchConsole({ shellV2 });
    try {
      // FRONTEND stop waits at a gate; the cable goes while it waits, then
      // the gate opens.
      await writeFile(con.p('service.sh'), (await readFile(con.p('service.sh'), 'utf8')).replace('FRONTEND() {', `FRONTEND() { if [ "$1" = stop ]; then : > '${con.p('stopping')}'; while [ ! -f '${con.p('go')}' ]; do sleep 0.01; done; fi;`));
      const rules = withTrap ? RULES : { ...RULES, scripts: { ...RULES.scripts, apply: RULES.scripts.apply.replace("trap '' HUP PIPE; ", '') } };
      const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules });
      const orig = con.fake.shell;
      con.fake.shell = (cmd, f, mode) => {
        if (cmd.includes('FRONTEND stop')) {
          waitFor(() => con.exists('stopping'), 'the frontend stopping').then(() => {
            con.fake.unplug();
            return writeFile(con.p('go'), '');
          });
        }
        return orig(cmd, f, mode);
      };
      await assert.rejects(t.send('one', await okZip(), 'p'));
      await con.done();
      const log = await readFile(con.p('frontend.log'), 'utf8').catch(() => '');
      if (withTrap) {
        assert.match(log, /stop\nstart launcher/, 'the frontend came back');
        assert.equal(await con.active(), 'musth-one');
      } else {
        assert.doesNotMatch(log, /start launcher/, 'without the trap the hang-up leaves the frontend stopped');
      }
      t.close();
    } finally {
      await con.cleanup();
    }
  }
});

test('a page shown inside another page offers no console at all', async () => {
  const { pickTransport, framed } = await import('../web/console.js');
  const doc = { querySelector: () => null };
  const top = {};
  const framedWin = { top, self: {} };
  const ownWin = {};
  ownWin.top = ownWin;
  ownWin.self = ownWin;
  assert.equal(framed(framedWin), true);
  assert.equal(framed(ownWin), false);
  const throwing = { self: {}, get top() { throw new Error('cross-origin'); } };
  assert.equal(framed(throwing), true);
  const t = pickTransport(doc, fakeUsb([]), framedWin);
  assert.equal(t.available, false);
  assert.match(t.unavailableText, /inside another page/);
  assert.equal(pickTransport(doc, fakeUsb([]), ownWin).kind, 'usb');
});

test('a packet header and its payload are never split by another write', async () => {
  // The read loop answers the shell's output with OKAYs while a push sends
  // its own packets: every packet must reach the device in one piece.
  for (let round = 0; round < 5; round++) {
    const fake = new FakeAdbd({ shell: async () => ({ out: 'y'.repeat(60000) }) });
    const c = await client(fake);
    const sync = await c.sync();
    const data = new Uint8Array(120000).fill(7);
    const [out] = await Promise.all([c.shell('flood'), sync.push('/tmp/p', data)]);
    assert.equal(out.length, 60000);
    assert.deepEqual(fake.violations, [], `round ${round}`);
    assert.equal(fake.files.get('/tmp/p').length, data.length);
    c.close();
  }
});

test('a preview page (server.py --no-console) offers no console at all, not even WebUSB', async () => {
  const { pickTransport } = await import('../web/console.js');
  const doc = (content) => ({ querySelector: () => ({ content }) });
  const t = pickTransport(doc('off'), fakeUsb([]));
  assert.equal(t.available, false);
  assert.equal(t.kind, 'off');
  assert.match(t.unavailableText, /switched off/);
  assert.equal(pickTransport(doc('__MUSTH_' + 'TOKEN__'), fakeUsb([])).kind, 'usb');
});

// A file the scripts leave in /tmp (the screenshot) is read back as hex text
// with a cap, on both transports (readTmp in the rules), decoded the same
// way as the local server decodes it, and cut off past the cap when a
// console prints more; nothing is pulled as a path.
test('capture: read as capped hex text and decoded as the local server decodes it', async () => {
  const R = makeRules(RULES);
  const V = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'hex-decode.json'), 'utf8'));
  for (const c of V.cases) {
    if ('hex' in c) assert.equal(Buffer.from(R.decodeHex(c.text, c.limit)).toString('hex'), c.hex, c.name);
    else assert.throws(() => R.decodeHex(c.text, c.limit), new RegExp(c.error), c.name);
  }
  // The cap holds the largest screenshot as od prints it, and not much more.
  const lines = Math.ceil(R.shotLimit / 16);
  assert.ok(R.hexCap(R.shotLimit) >= `${R.shotLimit}\r\n`.length + lines * (16 * 3 + 2));
  assert.ok(R.hexCap(R.shotLimit) < 3.2 * R.shotLimit);
  for (const shellV2 of [true, false]) {
    let asked = 0;
    let removed = 0;
    const fake = new FakeAdbd({
      shellV2,
      shell: async (cmd) => {
        const done = shellV2 ? '' : `${RULES.exitMarker}0\n`;
        if (cmd.includes('od -An -v')) {
          asked++;
          // The size is checked against the shot limit on the console,
          // before od starts (see musth/console.py's tests for the script).
          assert.ok(cmd.includes(R.script('readTmp', { path: R.shotFile, limit: String(R.shotLimit) })), cmd);
          // A console that prints far more than a screenshot can be.
          return { out: `${R.shotLimit}\n` + ' 89'.repeat(1 << 22) + done, code: 0 };
        }
        if (cmd.includes('rm -f') && !cmd.includes('mufbset')) removed++;
        return { out: done, code: 0 };
      },
    });
    const t = usbTransport({ usb: fakeUsb([fake.device]), storage: memoryStorage(), rules: RULES });
    await assert.rejects(t.capture(), new RegExp(RULES.exitCodes['14']), shellV2 ? 'shell protocol' : 'plain shell');
    assert.equal(asked, 1);
    assert.ok(removed >= 1, 'the copy is removed even so');
    t.close();
  }
});
test('the status script reads the listed settings, in the order of statusLines', () => {
  const vars = [...RULES.scripts.status.matchAll(/GET_VAR config ([a-z_/]+)\)/g)].map((m) => m[1]);
  const fixedVars = ['theme/active', 'settings/advanced/font', 'settings/theme/glyph_size_list', 'settings/theme/glyph_size_header', 'settings/theme/glyph_size_footer', 'settings/theme/glyph_size_grid'];
  const further = Object.entries(RULES.settingLines).filter(([k]) => k !== 'comment');
  assert.deepEqual(vars, [...fixedVars, ...further.map(([, r]) => r.var)]);
  // The install lock's age and the last install's answer close the list.
  assert.deepEqual(RULES.statusLines.slice(fixedVars.length), [...further.map(([k]) => k), 'installing', 'lastInstall']);
  for (const [k, r] of further) assert.ok(r.pattern ? RULES.patterns[r.pattern] : Number.isInteger(r.min) && Number.isInteger(r.max) && r.min <= r.max, k);
});

test('assets: only the listed names, only /tmp/musth- files, the same limits as musth/console.py', () => {
  const R = makeRules(RULES);
  assert.deepEqual(R.assets, RULES.assets.names);
  assert.ok(R.assets.length <= RULES.assets.maxPerRead);
  for (const name of R.assets) {
    assert.match(R.assetFile(name), new RegExp(RULES.patterns.tmp, 'u'));
    assert.ok(R.script('asset', { asset: name, copy: R.assetFile(name) }).includes(`A='${name}'`));
  }
  for (const bad of ['font-x', 'bar-volume-4', '../font-system', 'font-system;id', 'FONT-SYSTEM']) assert.throws(() => R.script('asset', { asset: bad, copy: '/tmp/musth-a/copy.bin' }), /bad value for asset/);
  // The copy goes into a folder of its own, which the script removes and
  // makes afresh: never a path straight in /tmp, never outside it.
  for (const bad of ['/etc/musth-a/copy.bin', '/tmp/musth-a.bin', '/tmp/musth-a/b/copy.bin', '/tmp/musth-a/../copy.bin', '/tmp/copy.bin']) {
    assert.throws(() => R.script('asset', { asset: 'font-default', copy: bad }), /bad value for copy/, bad);
    assert.throws(() => R.script('shot', { shot: bad.replace('.bin', '.png') }), /bad value for shot/, bad);
  }
  assert.deepEqual([R.assetKinds('font-system'), R.assetKinds('bar-volume-1')], [['ttf', 'otf'], ['svg', 'png']]);
  assert.equal(R.assetLimit('font-default'), 2 * 1024 * 1024);
  assert.equal(R.assetLimit('bar-bright-0'), 256 * 1024);
});

for (const shellV2 of [true, false]) test(`assets: the console's own font and icon come into memory and nothing is left behind (${shellV2 ? 'shell protocol' : 'old adbd, plain shell'})`, async () => {
  const con = await scratchConsole({ shellV2 });
  try {
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES });
    // Every byte value, as a font holds them: the hex read keeps them intact
    // whatever the PTY does to line ends.
    const ttf = new Uint8Array([0, 1, 0, 0, ...Array.from({ length: 1024 }, (_, i) => i % 256), 10, 13, 10, 13, 13, 10]);
    await writeFile(con.p('fonts', 'Noto Sans.ttf'), ttf);
    await writeFile(con.p('fonts', 'Inter.ttf'), new Uint8Array([0x4f, 0x54, 0x54, 0x4f, 1, 2, 3]));
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8z"/></svg>';
    await writeFile(con.p('stock', 'glyph', 'bar', 'volume_2.svg'), svg);
    const plain = ({ kind, bytes }) => ({ kind, bytes });
    assert.deepEqual(plain(await t.asset('font-default')), { kind: 'ttf', bytes: ttf });
    assert.deepEqual(plain(await t.asset('font-system')), { kind: 'ttf', bytes: ttf }, 'no name set: Noto Sans');
    await writeFile(con.p('fontname'), 'Inter');
    assert.equal((await t.asset('font-system')).bytes[0], 0x4f);
    const icon = await t.asset('bar-volume-2');
    assert.deepEqual([icon.kind, new TextDecoder().decode(icon.bytes)], ['svg', svg]);
    await assert.rejects(t.asset('bar-volume-1'), new RegExp(RULES.exitCodes['13']));
    await assert.rejects(t.asset('font-x'), /not an asset musth reads/);
    await writeFile(con.p('stock', 'glyph', 'bar', 'bright_0.svg'), '<svg>' + ' '.repeat(Number(RULES.maxGlyphBytes)) + '</svg>');
    await assert.rejects(t.asset('bar-bright-0'), new RegExp(RULES.exitCodes['14']));
    assert.deepEqual(await con.ls('tmp'), [], 'the copies are removed');
    assert.deepEqual(con.fake.violations, []);
    t.close();
  } finally {
    await con.cleanup();
  }
});

test('nothing read from a console goes into an export: exported pictures are composed without it', async () => {
  const ui = await readFile(join(root, 'web', 'ui.js'), 'utf8');
  const body = (name) => {
    const at = ui.indexOf(name);
    assert.ok(at >= 0, name);
    return ui.slice(at, ui.indexOf('\n}\n', at));
  };
  // The archive's pictures come from compose.js, the classic drawing, which
  // knows nothing of the console; the frame engine is not used for them.
  const build = body('export async function buildArchive');
  assert.doesNotMatch(build, /await draw\(|consoleView|consoleAssets|applyConsole/);
  assert.doesNotMatch(body('export async function drawPicture'), /consoleView|consoleAssets|applyConsole/);
  // web/pictures.js composes them from the theme and its own media alone.
  const pictures = await readFile(join(root, 'web', 'pictures.js'), 'utf8');
  assert.doesNotMatch(pictures, /console(View|Assets)|applyConsole|from '\.\/(ui|render|console)\.js'/);
  // The files read stay in one in-memory object that saving never touches.
  for (const fn of ['function save()', 'function saveSoon()', 'export function saveJson()']) assert.doesNotMatch(body(fn), /consoleAssets/, fn);
});

// What is read from a console belongs to the connection it was read on
// (web/console-assets.js): a read that answers after the console was
// unplugged keeps nothing, and a console plugged in later (here with the
// same serial) never sees the first one's files.
test('assets: a read that answers after an unplug or a swap keeps nothing from the console that went', async () => {
  const { consoleAssetStore, pngIconFit, BAR_ICON_PX } = await import('../web/console-assets.js');
  const a = await scratchConsole();
  const b = await scratchConsole();
  try {
    const fontA = new Uint8Array([0, 1, 0, 0, ...new Array(40).fill(0xaa)]);
    const fontB = new Uint8Array([0, 1, 0, 0, ...new Array(40).fill(0xbb)]);
    await writeFile(a.p('fonts', 'Noto Sans.ttf'), fontA);
    await writeFile(b.p('fonts', 'Noto Sans.ttf'), fontB);
    const usb = fakeUsb([a.fake.device]);
    const t = usbTransport({ usb, storage: memoryStorage(), rules: RULES });
    // The page's checks are held at a gate, so the read can be made to
    // answer at the worst moment.
    let gate = null;
    const accept = async (name, kind, bytes) => {
      if (gate) {
        gate.reached = true;
        await gate.promise;
      }
      return { kind, bytes };
    };
    // Waits on a condition, not on the clock.
    const reached = async () => {
      while (!(gate && gate.reached)) await new Promise((r) => setImmediate(r));
    };
    const hold = () => {
      let open;
      gate = { promise: new Promise((r) => (open = r)) };
      gate.open = () => {
        const g = gate;
        gate = null;
        open();
        return g;
      };
    };
    let changes = 0;
    const store = consoleAssetStore({ transport: t, wanted: () => ['font-default'], accept, changed: () => changes++ });

    // 1. Unplugged while the read is still being checked.
    hold();
    const s1 = await t.status();
    assert.equal(s1.state, 'ok');
    assert.ok(Number.isInteger(s1.link));
    const reading = store.update(s1);
    await reached();
    a.fake.unplug();
    usb.fire('disconnect', a.fake.device);
    const gone = await t.status();
    assert.equal(gone.connected, false);
    store.update(gone);
    gate.open();
    await reading;
    assert.equal(store.assets.key, '', 'the late answer is dropped');
    assert.deepEqual(store.assets.fonts, {});
    assert.equal(store.view(gone), null);

    // 2. Read in full, then swapped for another console with the same
    // serial: dropped at once, and the new one's own font comes in.
    a.fake.unplugged = false;
    a.fake.device.gone = false;
    const s2 = await t.status();
    assert.notEqual(s2.link, s1.link, 'plugged in again: a new link');
    await store.update(s2);
    assert.deepEqual(store.view(s2).fonts['font-default'].bytes, fontA);
    a.fake.unplug();
    usb.fire('disconnect', a.fake.device);
    usb.allowed = [b.fake.device];
    hold();
    const s3 = await t.status();
    assert.equal(s3.state, 'ok');
    assert.equal(s3.serial, s2.serial);
    assert.notEqual(s3.link, s2.link, 'another console: a new link');
    const swap = store.update(s3);
    assert.equal(store.view(s3), null, 'the first console\'s files are gone before the second one is read');
    assert.deepEqual(store.assets.fonts, {});
    gate.open();
    await swap;
    assert.deepEqual(store.view(s3).fonts['font-default'].bytes, fontB);

    // 3. A late answer from the old connection, after a new one began, is
    // discarded too.
    hold();
    const pending = store.update({ ...s3, active: 'Other' });
    await reached();
    store.update({ ...s3, link: s3.link + 1, active: 'Other' });
    gate.open();
    await pending;
    assert.equal(store.view({ ...s3, link: s3.link + 1, active: 'Other' }), null);
    assert.ok(changes > 0);
    assert.deepEqual([...a.fake.violations, ...b.fake.violations], []);
    t.close();

    // A PNG icon is judged by its header before it is decoded: larger than
    // the console's screen is refused, the rest is kept at the size used.
    const png = (w, h) => {
      const head = new Uint8Array(24);
      head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
      new DataView(head.buffer).setUint32(16, w);
      new DataView(head.buffer).setUint32(20, h);
      return head;
    };
    assert.ok(pngIconFit(png(16000, 16000)) instanceof Error);
    assert.ok(pngIconFit(png(641, 10)) instanceof Error);
    assert.ok(pngIconFit(png(0, 10)) instanceof Error);
    assert.ok(pngIconFit(new Uint8Array([1, 2, 3])) instanceof Error);
    assert.deepEqual(pngIconFit(png(24, 24)), { w: 24, h: 24, scaled: false });
    assert.deepEqual(pngIconFit(png(640, 320)), { w: BAR_ICON_PX, h: BAR_ICON_PX / 2, scaled: true });
  } finally {
    await a.cleanup();
    await b.cleanup();
  }
});

// Observed once on a real console: three of four files read, and the
// fourth never asked for again on that connection. A file not read is now
// tried again on the next status answers, keeping what was read meanwhile;
// one the console lacks is let be after ASSET_TRIES tries.
test('assets: a file whose read failed is read again on the next status, and one the console lacks is let be after a few tries', async () => {
  const { consoleAssetStore, ASSET_TRIES } = await import('../web/console-assets.js');
  const con = await scratchConsole();
  try {
    const font = new Uint8Array([0, 1, 0, 0, ...new Array(40).fill(0xcc)]);
    await writeFile(con.p('fonts', 'Noto Sans.ttf'), font);
    await writeFile(con.p('stock', 'glyph', 'bar', 'volume_2.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES });
    // The first read of the system font fails on the way (the console's
    // packets stop checking out, and the connection is dropped); the reads
    // after it connect again on the same plugging-in.
    const asked = [];
    let cut = true;
    const transport = {
      asset: async (name) => {
        asked.push(name);
        if (name !== 'font-system' || !cut) return t.asset(name);
        cut = false;
        con.fake.badChecksum = true;
        try {
          return await t.asset(name);
        } finally {
          con.fake.badChecksum = false;
        }
      },
    };
    const store = consoleAssetStore({ transport, wanted: () => ['font-system', 'font-default', 'bar-volume-2', 'bar-bright-2'], accept: async (name, kind, bytes) => ({ kind, bytes }) });
    const s1 = await t.status();
    await store.update(s1);
    assert.deepEqual(store.assets.read, ['font-default', 'bar-volume-2'], 'the reads after the failed one still came in');
    assert.deepEqual(store.assets.refused, ['font-system', 'bar-bright-2']);
    const s2 = await t.status();
    assert.equal(s2.link, s1.link, 'the same plugging-in');
    await store.update(s2);
    assert.deepEqual(store.assets.read, ['font-system', 'font-default', 'bar-volume-2'], 'the lost read came in on the next status');
    assert.deepEqual(store.view(s2).fonts['font-system'].bytes, font);
    assert.deepEqual(store.assets.refused, ['bar-bright-2']);
    for (let i = 0; i < ASSET_TRIES + 2; i++) await store.update(await t.status());
    const count = (name) => asked.filter((n) => n === name).length;
    assert.equal(count('bar-bright-2'), ASSET_TRIES, 'a file the console lacks is tried ASSET_TRIES times, then let be');
    assert.equal(count('font-default'), 1, 'what was read is not read again');
    assert.equal(count('font-system'), 2);
    assert.deepEqual(store.assets.refused, ['bar-bright-2']);
    assert.deepEqual(await con.ls('tmp'), [], 'the copies are removed');
    assert.deepEqual(con.fake.violations, []);
    t.close();
  } finally {
    await con.cleanup();
  }
});

// The read of an asset is a stream of hex text with a cap, on both
// transports (readTmp in the rules): decoded the same way as the local
// server decodes it, and cut off past the cap when a console prints more.
test('assets: read as capped hex text, cut off past the cap', async () => {
  const R = makeRules(RULES);
  for (const shellV2 of [true, false]) {
    let asked = 0;
    const fake = new FakeAdbd({
      shellV2,
      shell: async (cmd) => {
        if (cmd.includes('od -An -v')) {
          asked++;
          // The console checks the size against the font limit before od starts.
          assert.ok(cmd.includes(R.script('readTmp', { path: R.assetFile('font-default'), limit: String(R.assetLimit('font-default')) })), cmd);
          return { out: '2097152\n' + ' 41'.repeat(1 << 22), code: 0 };
        }
        if (cmd.includes('K=icon')) return { out: shellV2 ? 'ttf\n' : `ttf\n${RULES.exitMarker}0\n`, code: 0 };
        return { out: shellV2 ? '' : `${RULES.exitMarker}0\n`, code: 0 };
      },
    });
    const t = usbTransport({ usb: fakeUsb([fake.device]), storage: memoryStorage(), rules: RULES });
    await assert.rejects(t.asset('font-default'), new RegExp(RULES.exitCodes['14']), shellV2 ? 'shell protocol' : 'plain shell');
    assert.equal(asked, 1);
    t.close();
  }
});
