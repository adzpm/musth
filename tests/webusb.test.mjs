// The browser's console transport without hardware: the adb client
// (web/adb.js) and the WebUSB transport (web/adb-transport.js) against a
// fake device that plays adbd (tests/fake-adbd.mjs). For the transport, the
// fake runs the real console scripts in a real shell over a scratch folder
// that stands in for the console's file system.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, mkdtemp, mkdir, writeFile, rm, chmod, stat } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeAdbd, fakeUsb } from './fake-adbd.mjs';
import { AdbConnection, AdbError, openUsb, encodePacket, decodeHeader, checksum, A_CNXN } from '../web/adb.js';
import { usbTransport, USB_FILTERS } from '../web/adb-transport.js';
import { makeRules } from '../web/console-rules.js';
import { planSend, afterInstall, offerPutBack, planRestore, planRemove } from '../web/console-state.js';
import { checkArchive } from '../web/zipcheck.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const RULES = JSON.parse(await readFile(join(root, 'web', 'console-rules.json'), 'utf8'));
const VECTORS = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'console-state.json'), 'utf8'));
const FAST = { connect: 400, open: 400, okay: 400, read: 400 };
const hasUnzip = spawnSync('sh', ['-c', 'command -v unzip']).status === 0;

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}

async function client(fake, timeouts = FAST) {
  const io = await openUsb(fake.device);
  return new AdbConnection(io, { timeouts }).connect();
}

// ---- shared rules -----------------------------------------------------

test('console-state.js makes the decisions in the shared vectors (same as musth/rules.py)', () => {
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
  assert.throws(() => R.script('apply', {}), /missing value/);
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

test('a stall times out, closes the device and leaves nothing pending', async () => {
  for (const point of ['connect', 'shell', 'data']) {
    const fake = new FakeAdbd({ stall: point });
    const t0 = Date.now();
    const run = async () => {
      const c = await client(fake);
      if (point === 'shell') return c.shell('true');
      const s = await c.sync();
      return s.push('/tmp/x', new Uint8Array(100000));
    };
    await assert.rejects(run(), (e) => e.kind === 'timeout', point);
    assert.ok(Date.now() - t0 < 3000, point);
    assert.equal(fake.device.opened, false, point);
    assert.equal(fake.readers.length, 0, `${point}: pending transfers were cancelled`);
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
  for (const t of themes) {
    await mkdir(p('theme', t));
    await writeFile(p('theme', t, 'version.txt'), '2606.0\n');
  }
  await writeFile(p('active'), active);
  await writeFile(p('font'), font);
  await writeFile(p('service.sh'), [
    `GET_VAR() { case "$2" in theme/active) cat '${p('active')}' ;; settings/advanced/font) cat '${p('font')}' ;; esac; }`,
    `SET_VAR() { case "$2" in theme/active) printf %s "$3" > '${p('active')}' ;; settings/advanced/font) printf %s "$3" > '${p('font')}' ;; esac; }`,
    `FRONTEND() { echo "$*" >> '${p('frontend.log')}'; }`,
  ].join('\n'));
  await writeFile(p('mufbset'), `#!/bin/sh\nprintf '\\211PNG\\r\\n\\032\\nfake' > "$2"\n`);
  await chmod(p('mufbset'), 0o755);
  // unzip that can be told to take its time (to pull the cable mid-install).
  await writeFile(p('bin', 'unzip'), `#!/bin/sh\n[ -f '${p('slow')}' ] && sleep 0.6\nexec ${spawnSync('sh', ['-c', 'command -v unzip'], { encoding: 'utf8' }).stdout.trim() || 'unzip'} "$@"\n`);
  await chmod(p('bin', 'unzip'), 0o755);
  const map = (s) => s
    .replaceAll(RULES.themeDir, p('theme'))
    .replaceAll(RULES.activeFile, p('active'))
    .replaceAll('/opt/muos/script/var/service.sh', p('service.sh'))
    .replaceAll('/opt/muos/frontend/mufbset', p('mufbset'))
    .replaceAll('/tmp/musth-', p('tmp', 'musth-'));
  const procs = new Set();
  const fake = new FakeAdbd({
    serial: 'CONSOLE42',
    shellV2,
    shell: (cmd, f, mode) => new Promise((resolve) => {
      // Its own process group, as adbd's setsid() child.
      const child = spawn('sh', ['-c', map(cmd)], { detached: true, env: { ...process.env, PATH: `${p('bin')}:${process.env.PATH}` } });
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
  const done = () => new Promise((r) => {
    const wait = () => (procs.size ? setTimeout(wait, 20) : r());
    wait();
  });
  return {
    dir, p, fake, done,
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
    const t = usbTransport({ usb, storage, rules: RULES, timeouts: FAST });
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
    const t = usbTransport({ usb, storage: memoryStorage(), rules: RULES, timeouts: FAST });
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
  let t = usbTransport({ usb: fakeUsb([a.device, b.device]), storage: memoryStorage(), rules: RULES, timeouts: FAST });
  assert.equal((await t.status()).state, 'several');
  t = usbTransport({ usb: fakeUsb([new FakeAdbd({ busy: true }).device]), storage: memoryStorage(), rules: RULES, timeouts: FAST });
  const busy = await t.status();
  assert.equal(busy.state, 'claimed');
  assert.match(busy.message, /adb kill-server/);
  t = usbTransport({ usb: fakeUsb([new FakeAdbd({ auth: true }).device]), storage: memoryStorage(), rules: RULES, timeouts: FAST });
  assert.equal((await t.status()).state, 'auth');
  t = usbTransport({ usb: fakeUsb([new FakeAdbd({ stall: 'shell' }).device]), storage: memoryStorage(), rules: RULES, timeouts: FAST });
  assert.equal((await t.status()).state, 'stalled');
});

for (const shellV2 of [true, false]) test(`send, capture, put back and remove: the same steps and rules as the local server (${shellV2 ? 'shell protocol' : 'old adbd, plain shell'})`, { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const con = await scratchConsole({ shellV2 });
  try {
    const storage = memoryStorage();
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage, rules: RULES, timeouts: FAST });
    const zip = await okZip();
    assert.deepEqual(await t.send('one', zip, 'page-a'), { installed: 'musth-one' });
    assert.equal(await con.active(), 'musth-one');
    assert.deepEqual(await con.ls('theme'), ['Stock', 'musth-keep', 'musth-one']);
    assert.deepEqual(await con.ls('tmp'), [], 'the upload is gone');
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
    // Capture: the frontend's capture tool, then pulled.
    const shot = await t.capture();
    assert.equal(shot.type, 'image/png');
    assert.deepEqual([...new Uint8Array(await shot.arrayBuffer()).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    assert.deepEqual(await con.ls('tmp'), []);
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
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES, timeouts: FAST });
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
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage, rules: RULES, timeouts: FAST });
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
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES, timeouts: FAST });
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
    const t = usbTransport({ usb, storage, rules: RULES, timeouts: FAST });
    con.fake.unplugAfterBytes = 1;
    await assert.rejects(t.send('one', await okZip(), 'p'));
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

for (const shellV2 of [true, false]) test(`cable pulled during the install: the swap still finishes, nothing half-done, not applied (${shellV2 ? 'shell protocol' : 'PTY hang-up'})`, { skip: !hasUnzip && 'unzip not installed' }, async () => {
  for (const withTrap of [true, false]) {
    const con = await scratchConsole({ themes: ['Stock', 'musth-one'], shellV2 });
    try {
      const rules = withTrap ? RULES : { ...RULES, scripts: { ...RULES.scripts, install: RULES.scripts.install.replace("trap '' HUP PIPE; ", '') } };
      const storage = memoryStorage();
      const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage, rules, timeouts: { ...FAST, read: 5000 } });
      await writeFile(con.p('slow'), '');
      const origShell = con.fake.shell;
      con.fake.shell = (cmd, f) => {
        if (cmd.includes('.incoming')) setTimeout(() => con.fake.unplug(), 250);
        return origShell(cmd, f);
      };
      await assert.rejects(t.send('one', await okZip(), 'p'));
      await con.done();
      await new Promise((r) => setTimeout(r, 900));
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
    const t = usbTransport({ usb: fakeUsb([con.fake.device]), storage: memoryStorage(), rules: RULES, timeouts: FAST });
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
  assert.deepEqual(R.parseStatus('Night Owl - Deep Blue\r\n2\r\n12\r\n0\r\n-1\r\n0\r\n'), { active: 'Night Owl - Deep Blue', font: '2', glyphOverrides: { list: 12, header: 0, footer: -1, grid: 0 } });
  assert.deepEqual(R.parseStatus('Stock\n1\n-2\n-2\n-2\n-2\n').glyphOverrides, {});
  assert.deepEqual(R.parseStatus('Stock\n1\n').glyphOverrides, {});
  assert.deepEqual(R.parseStatus('Stock\n1\nx;y\n').glyphOverrides, {});
});
