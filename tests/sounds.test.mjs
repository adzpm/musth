// Built-in sounds (web/sfx.js), the theme's sound settings, their export,
// and what the preview plays when (web/sound-rules.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSound, soundWav, soundFacts, soundSettings, SOUND_SETS, SET_IDS, SOUND_RANGES, SOUND_DEFAULTS, SLOT_LEVEL, SLOT_MAX, LOUD_AT_ZERO, CEILING_DB, SFX_RATE, dsin, dexp } from '../web/sfx.js';
import { wavRebuild, SOUND_NAMES, MAX_SOUND_BYTES, MAX_SOUND_SECONDS } from '../web/wav.js';
import { normalize, themeEntries, soundState, defaultSound } from '../web/scheme.js';
import { consoleRule, overlaySound, SOUND_GROUPS, SOUND_WHEN } from '../web/sound-rules.js';
import { readSaved } from '../web/saved.js';
import { exportTheme } from '../tools/export.mjs';
import { spectralFacts, variantSounds, sumCases } from '../tools/sounds.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sha = (b) => createHash('sha256').update(b).digest('hex');

function unzip(buf) {
  const b = Buffer.from(buf);
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = b.readUInt16LE(end + 10);
  let p = b.readUInt32LE(end + 16);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    const method = b.readUInt16LE(p + 10);
    const size = b.readUInt32LE(p + 20);
    const nameLen = b.readUInt16LE(p + 28);
    const extra = b.readUInt16LE(p + 30);
    const comment = b.readUInt16LE(p + 32);
    const local = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nameLen);
    const at = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const body = b.subarray(at, at + size);
    files.set(name, { method, data: method === 8 ? inflateRawSync(body) : Buffer.from(body) });
    p += 46 + nameLen + extra + comment;
  }
  return files;
}

// Settings that stretch each control to its ends.
const FAR = [
  { level: 0, pitch: 12, length: 200, bright: 100, space: 100 },
  { level: 0, pitch: -12, length: 200, bright: 100, space: 100 },
  { level: -18, pitch: -12, length: 50, bright: 0, space: 0 },
  { level: 0, pitch: 12, length: 50, bright: 0, space: 0 },
];
const variants = await variantSounds();

// ---------------------------------------------------------------- the same bytes everywhere

test('every built-in sound is the bytes recorded for it (determinism)', async () => {
  const want = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'sound-sums.json'), 'utf8')).sums;
  const cases = await sumCases();
  assert.deepEqual(Object.keys(want).sort(), Object.keys(cases).sort(), 'the recorded cases are the ones tools/sounds.mjs takes');
  for (const [key, settings] of Object.entries(cases)) {
    for (const n of SOUND_NAMES) assert.equal(sha(soundWav(n, settings)), want[key][n], `${key} ${n}`);
  }
  // Rendering twice gives the same bytes.
  assert.deepEqual(soundWav('startup', { set: 'air', space: 40 }), soundWav('startup', { set: 'air', space: 40 }));
});

test('sine and exp are plain arithmetic close to the engine\'s own', () => {
  for (let x = -20; x < 20; x += 0.0137) assert.ok(Math.abs(dsin(x) - Math.sin(x)) < 1e-7, `sin ${x}`);
  for (let x = -40; x < 10; x += 0.0213) assert.ok(Math.abs(dexp(x) / Math.exp(x) - 1) < 1e-12, `exp ${x}`);
});

// The page's own code in a real browser gives the same bytes as Node. The
// browser is found as tools/polish.mjs finds it; on CI it must be there.
test('the browser renders the same bytes as Node (the page\'s own web/sfx.js)', async (t) => {
  const polish = await import('../tools/polish.mjs');
  const want = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'sound-sums.json'), 'utf8')).sums;
  let b;
  const srv = await polish.serve(join(root, 'web'), 0);
  try {
    try {
      b = await polish.launch();
    } catch (e) {
      if (process.env.CI) throw e;
      t.skip(`no browser: ${e.message}`);
      return;
    }
    await b.send('Page.navigate', { url: `http://127.0.0.1:${srv.address().port}/__polish.html` });
    for (let i = 0; i < 100 && !(await polish.evaluate(b, 'document.readyState === "complete"').catch(() => false)); i++) await new Promise((r) => setTimeout(r, 50));
    const got = await polish.evaluate(b, `(async () => {
      const m = await import('/sfx.js');
      const cases = ${JSON.stringify(await sumCases())};
      const out = {};
      for (const [k, s] of Object.entries(cases)) {
        out[k] = {};
        for (const n of ${JSON.stringify(SOUND_NAMES)}) {
          const h = await crypto.subtle.digest('SHA-256', m.soundWav(n, s));
          out[k][n] = [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
        }
      }
      return out;
    })()`);
    assert.deepEqual(got, want);
  } finally {
    if (b) await b.close();
    srv.close();
  }
});

// ---------------------------------------------------------------- craft

function eachSound(fn) {
  for (const [set] of SOUND_SETS) {
    for (const extra of [{}, ...FAR]) {
      const settings = { set, ...extra };
      for (const n of SOUND_NAMES) fn(n, settings, renderSound(n, settings));
    }
  }
  for (const v of variants) for (const n of SOUND_NAMES) fn(n, v.settings, renderSound(n, v.settings));
}

test('every built-in sound passes the page\'s own WAV check unchanged and keeps to the limits', () => {
  eachSound((n, settings, s) => {
    const wav = soundWav(n, settings);
    const r = wavRebuild(wav);
    assert.deepEqual(r.bytes, wav, `${n} ${JSON.stringify(settings)} is already canonical`);
    assert.deepEqual(r.info, { format: 'PCM', channels: 1, rate: SFX_RATE, bits: 16, seconds: s.length / SFX_RATE });
    assert.ok(wav.length <= MAX_SOUND_BYTES && r.info.seconds <= MAX_SOUND_SECONDS);
    assert.ok(s.length <= Math.round(SLOT_MAX[n] * SFX_RATE), `${n} at most ${SLOT_MAX[n]} s`);
  });
});

test('no clicks at either end, no clipping, no DC offset, at every setting', () => {
  eachSound((n, settings, s) => {
    const f = soundFacts(s);
    const what = `${n} ${JSON.stringify(settings)}`;
    assert.equal(f.first, 0, `${what} starts at zero`);
    assert.equal(f.last, 0, `${what} ends at zero`);
    // The first and last millisecond rise from and fall to zero smoothly.
    for (let i = 1; i < 8; i++) assert.ok(Math.abs(s[i]) <= Math.abs(s[i + 8]) + 2000, `${what} rises at the start`);
    assert.ok(f.peak <= CEILING_DB + 0.01, `${what} peaks at ${f.peak.toFixed(2)} dBFS`);
    assert.ok(Math.abs(f.dc) < 0.002, `${what} DC ${f.dc}`);
  });
});

test('loudness is matched across a set: each sound sits at its level, and so does every set', () => {
  for (const settings of [...SET_IDS.map((set) => ({ set })), ...variants.map((v) => v.settings)]) {
    const s = soundSettings(settings);
    for (const n of SOUND_NAMES) {
      const want = LOUD_AT_ZERO + s.level + SLOT_LEVEL[n];
      const got = soundFacts(renderSound(n, s)).loud;
      // The limiter may take a little off a sharp click; nothing is louder.
      assert.ok(got <= want + 0.3 && got >= want - 1.5, `${s.set} ${n}: ${got.toFixed(2)} dB for ${want}`);
    }
  }
  // The level control moves the whole set.
  const a = soundFacts(renderSound('confirm', { set: 'soft', level: -12 })).loud;
  const b = soundFacts(renderSound('confirm', { set: 'soft', level: -2 })).loud;
  assert.ok(Math.abs(b - a - 10) < 0.3);
});

test('a handheld speaker\'s range: little under 300 Hz, little over 7 kHz', () => {
  for (const settings of [...SET_IDS.map((set) => ({ set })), ...variants.map((v) => v.settings)]) {
    for (const n of SOUND_NAMES) {
      const f = spectralFacts(renderSound(n, settings));
      assert.ok(f.below300 < 0.02, `${JSON.stringify(settings)} ${n}: ${(f.below300 * 100).toFixed(2)} % under 300 Hz`);
      assert.ok(f.above7k < 0.03, `${JSON.stringify(settings)} ${n}: ${(f.above7k * 100).toFixed(2)} % over 7 kHz`);
    }
  }
  // Even at the far ends of the controls.
  for (const set of SET_IDS) for (const extra of FAR) for (const n of SOUND_NAMES) {
    const f = spectralFacts(renderSound(n, { set, ...extra }));
    assert.ok(f.below300 < 0.08 && f.above7k < 0.12, `${set} ${JSON.stringify(extra)} ${n}`);
  }
});

test('each set is a family: short navigation, a shorter key press, pairs that rise and fall, a lower error, short signatures', () => {
  for (const settings of [...SET_IDS.map((set) => ({ set })), ...variants.map((v) => v.settings)]) {
    const what = JSON.stringify(settings);
    const sec = (n) => renderSound(n, settings).length / SFX_RATE;
    const sp = (n) => spectralFacts(renderSound(n, settings));
    assert.ok(sec('navigate') <= 0.2, `${what} navigate is short`);
    assert.ok(sec('keypress') < sec('navigate'), `${what} key press is shorter than navigate`);
    assert.ok(sec('startup') <= 2, `${what} start-up is two seconds at most`);
    for (const n of ['reboot', 'shutdown']) assert.ok(sec(n) <= 2, `${what} ${n}`);
    for (const [n, dir] of [['confirm', 1], ['back', -1], ['info_open', 1], ['info_close', -1]]) {
      const f = sp(n);
      assert.ok(dir * (f.second - f.first) > 0.05 * f.first, `${what} ${n} ${dir > 0 ? 'rises' : 'falls'}: ${Math.round(f.first)} → ${Math.round(f.second)} Hz`);
    }
    assert.ok(sp('error').centroid < 0.8 * Math.min(sp('confirm').centroid, sp('navigate').centroid), `${what} error sits lower`);
    assert.ok(sp('error').above4k < 0.05, `${what} error is not harsh`);
  }
});

test('the controls change what they say, and are forced into range', () => {
  const s = soundSettings({ set: 'bogus', level: 9, pitch: -40, length: '123', bright: 'x', space: 33 });
  assert.deepEqual(s, { ...SOUND_DEFAULTS, level: 0, pitch: -12, length: 125, space: 35 });
  const c = (o) => spectralFacts(renderSound('confirm', { set: 'glass', ...o })).centroid;
  assert.ok(c({ pitch: 5 }) > c({}) * 1.2, 'pitch up');
  assert.ok(c({ bright: 100 }) > c({ bright: 0 }) * 1.1, 'brighter');
  const len = (o) => renderSound('muos', { set: 'wood', ...o }).length;
  assert.ok(len({ length: 150 }) > len({ length: 70 }) * 1.3, 'longer');
  assert.ok(len({ space: 80 }) > len({}), 'a room adds a tail');
  for (const [k, [lo, hi]] of Object.entries(SOUND_RANGES)) assert.ok(lo < hi && SOUND_DEFAULTS[k] >= lo && SOUND_DEFAULTS[k] <= hi, k);
});

// ---------------------------------------------------------------- the variants

test('each bundled variant has a set and settings of its own; no two sound alike', async () => {
  const index = JSON.parse(await readFile(join(root, 'web', 'variants', 'index.json'), 'utf8'));
  assert.equal(variants.length, index.length, 'every variant has a built-in set');
  for (const v of variants) {
    const raw = JSON.parse(await readFile(join(root, 'web', 'variants', `${v.id}.json`), 'utf8')).sound;
    assert.deepEqual(normalize({ sound: raw }).sound, { on: true, ...v.settings, silent: [] }, `${v.id} keeps its settings as written`);
  }
  // Rule on the settings: variants that share a set are apart by at least
  // four semitones and differ clearly in two of length, brightness, space.
  for (let i = 0; i < variants.length; i++) {
    for (let j = i + 1; j < variants.length; j++) {
      const a = variants[i].settings;
      const b = variants[j].settings;
      if (a.set !== b.set) continue;
      const apart = [Math.abs(a.length - b.length) >= 30, Math.abs(a.bright - b.bright) >= 30, Math.abs(a.space - b.space) >= 20].filter(Boolean).length;
      assert.ok(Math.abs(a.pitch - b.pitch) >= 4 && apart >= 2, `${variants[i].id} and ${variants[j].id} share ${a.set} and must differ more`);
    }
  }
  // Rule on the sound: confirm's spectral centroid and length, start-up's
  // length; two variants of one set differ by 20 % in the centroid or 30 %
  // in a length.
  const feat = variants.map((v) => ({ id: v.id, set: v.settings.set, c: spectralFacts(renderSound('confirm', v.settings)).centroid, l: renderSound('confirm', v.settings).length, s: renderSound('startup', v.settings).length }));
  for (let i = 0; i < feat.length; i++) {
    for (let j = i + 1; j < feat.length; j++) {
      const a = feat[i];
      const b = feat[j];
      if (a.set !== b.set) continue;
      const r = (x, y) => Math.max(x, y) / Math.min(x, y) - 1;
      assert.ok(r(a.c, b.c) >= 0.2 || r(a.l, b.l) >= 0.3 || r(a.s, b.s) >= 0.3, `${a.id} and ${b.id} sound alike`);
    }
  }
  // At most two variants share a set.
  const per = {};
  for (const v of variants) per[v.settings.set] = (per[v.settings.set] || 0) + 1;
  assert.ok(Object.values(per).every((n) => n <= 2), JSON.stringify(per));
  assert.equal(Object.keys(per).length, SET_IDS.length, 'every set is some variant\'s');
});

// ---------------------------------------------------------------- the theme and the archive

// A fifth of a second of a quiet tone, as an own WAV.
const tone = (() => {
  const n = 4410;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8, 'latin1');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(22050, 24);
  b.writeUInt32LE(44100, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'latin1');
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(3000 * Math.sin(i * 0.3)), 44 + i * 2);
  return b;
})();
const toneUrl = 'data:audio/wav;base64,' + tone.toString('base64');

test('old theme files open as before: own WAVs kept, no built-in set', () => {
  const t = normalize({ name: 'Old', sounds: { navigate: toneUrl, error: toneUrl } });
  assert.deepEqual(t.sound, defaultSound());
  assert.equal(t.sound.set, 'none');
  assert.deepEqual(Object.keys(t.sounds).sort(), ['error', 'navigate']);
  assert.deepEqual(SOUND_NAMES.map((n) => soundState(t, n)), SOUND_NAMES.map((n) => (['navigate', 'error'].includes(n) ? 'own' : 'silent')));
  // Bad settings fall back, one by one.
  const u = normalize({ sound: { on: 'yes', set: 'piano', level: -99, silent: ['back', 'bogus', 'back'] } });
  assert.deepEqual(u.sound, { ...defaultSound(), level: -18, silent: ['back'] });
});

// Every file of the exports of themes without built-in sounds, recorded at
// the commit before built-in sounds (tests/vectors/no-sound-exports.json):
// none may change by a byte. (Files rather than the zip, whose deflated
// bytes may differ between zlib versions.)
test('exports of themes without sounds are byte-identical to before', async () => {
  const want = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'no-sound-exports.json'), 'utf8')).exports;
  const frozen = async (f) => JSON.parse(await readFile(join(root, 'tests', 'vectors', 'frozen-variants', f), 'utf8'));
  const cases = { empty: {}, paper: await frozen('1-paper.json'), noir: await frozen('3-noir.json'), ownSounds: { name: 'Old sounds', sounds: { navigate: toneUrl, back: toneUrl, shutdown: toneUrl } } };
  const files = (zip) => Object.fromEntries([...unzip(zip)].map(([n, f]) => [n, sha(f.data)]));
  for (const [k, theme] of Object.entries(cases)) {
    assert.deepEqual(files(await exportTheme(theme)), want[k], k);
    // Saving and opening again keeps it so.
    assert.deepEqual(files(await exportTheme(JSON.parse(JSON.stringify(normalize(theme))))), want[k], `${k} after a round trip`);
  }
});

test('the archive gets the built-in sounds rendered, your own as they are, nothing for silent ones, nothing at all with sounds off', async () => {
  const sound = { set: 'wood', pitch: 2, space: 20, silent: ['option'] };
  const files = unzip(await exportTheme({ sound, sounds: { back: toneUrl } }));
  const wavs = [...files.keys()].filter((n) => n.startsWith('sound/')).sort();
  assert.deepEqual(wavs, SOUND_NAMES.filter((n) => n !== 'option').map((n) => `sound/${n}.wav`).sort());
  for (const n of SOUND_NAMES.filter((x) => !['option', 'back'].includes(x))) {
    assert.deepEqual(files.get(`sound/${n}.wav`).data, Buffer.from(soundWav(n, sound)), n);
  }
  assert.deepEqual(files.get('sound/back.wav').data, tone);
  for (const n of wavs) assert.equal(files.get(n).method, 0, `${n} is stored`);
  // The settings file carries the choices, not the sounds.
  const saved = JSON.parse(files.get('musth.json').data.toString());
  assert.deepEqual(saved.sound, { ...defaultSound(), ...soundSettings(sound), silent: ['option'] });
  assert.ok(!saved.sounds);
  // Off: no sound folder, whatever else is chosen.
  const off = unzip(await exportTheme({ sound: { ...sound, on: false }, sounds: { back: toneUrl } }));
  assert.deepEqual([...off.keys()].filter((n) => n.startsWith('sound/')), []);
  // themeEntries itself (the page's path) writes the same.
  const t = normalize({ sound: { set: 'chip' }, font: { list: 20 } });
  const entries = themeEntries(t, { font: new Uint8Array(4), fontLicense: '' }).filter((e) => e.path.startsWith('sound/'));
  assert.equal(entries.length, 12);
});

test('the command line exports a variant\'s built-in sounds; a variant weighs what the README says', async () => {
  let total = 0;
  for (const v of variants) {
    const theme = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'frozen-variants', '1-paper.json'), 'utf8'));
    const files = unzip(await exportTheme({ ...theme, sound: v.settings }));
    const bytes = SOUND_NAMES.reduce((n, s) => n + files.get(`sound/${s}.wav`).data.length, 0);
    assert.ok(bytes > 100 * 1024 && bytes < 360 * 1024, `${v.id}: ${bytes} bytes of sound`);
    total += bytes;
  }
  assert.ok(total / variants.length < 300 * 1024, 'about 250 KB a variant on average');
});

test('the page keeps the preview\'s sound switch, and nothing else of it', () => {
  assert.deepEqual(readSaved(JSON.stringify({ preview: { sound: false } })).preview, { sound: false });
  assert.deepEqual(readSaved(JSON.stringify({ preview: { sound: 'loud' } })).preview, {});
});

// ---------------------------------------------------------------- when the console plays them

test('the library groups all twelve sounds, each with when it plays', () => {
  assert.deepEqual(SOUND_GROUPS.flatMap(([, n]) => n).sort(), [...SOUND_NAMES].sort());
  for (const n of SOUND_NAMES) assert.ok(SOUND_WHEN[n] && SOUND_WHEN[n].length > 20, n);
});

test('the preview plays what the 2606.0 frontend plays for each button', () => {
  const r = (button, screen, overlay = 'none', focus = 0) => consoleRule(button, { screen, overlay, focus });
  for (const screen of ['main', 'content', 'apps', 'settings', 'info', 'passcode']) for (const b of ['up', 'down', 'left', 'right']) assert.equal(r(b, screen).sound, 'navigate');
  // Main menu: A opens the item's screen, reboot and shutdown go straight to
  // their picture and sound (Trust Power Actions is on by default).
  assert.deepEqual(r('a', 'main', 'none', 0), { sound: 'confirm', screen: 'content' });
  assert.deepEqual(r('a', 'main', 'none', 3), { sound: 'confirm', screen: 'apps' });
  assert.deepEqual(r('a', 'main', 'none', 5), { sound: 'confirm', screen: 'settings' });
  assert.deepEqual(r('a', 'main', 'none', 6), { sound: 'reboot', overlay: 'reboot' });
  assert.deepEqual(r('a', 'main', 'none', 7), { sound: 'shutdown', overlay: 'shutdown' });
  assert.deepEqual(r('b', 'main', 'none', 4), { sound: 'navigate', focus: 0 });
  assert.deepEqual(r('b', 'main', 'none', 0), { sound: null });
  assert.deepEqual(r('menu', 'main'), { sound: 'info_open', overlay: 'help' });
  for (const s of ['content', 'apps', 'settings', 'info']) {
    assert.deepEqual(r('a', s), { sound: 'confirm' });
    assert.deepEqual(r('b', s), { sound: 'back', screen: 'main' });
    assert.deepEqual(r('menu', s), { sound: 'info_open', overlay: 'help' });
  }
  assert.deepEqual(r('a', 'passcode'), { sound: 'muos' });
  assert.deepEqual(r('b', 'passcode'), { sound: 'back', screen: 'main' });
  // Windows over the screen.
  assert.deepEqual(r('b', 'content', 'help'), { sound: 'info_close', overlay: 'none' });
  assert.deepEqual(r('up', 'content', 'help'), { sound: null });
  assert.deepEqual(r('a', 'main', 'dialog'), { sound: 'info_close', overlay: 'none' });
  assert.deepEqual(r('left', 'main', 'dialog'), { sound: 'navigate' });
  assert.deepEqual(r('a', 'content', 'keyboard'), { sound: 'keypress' });
  assert.deepEqual(r('b', 'content', 'keyboard'), { sound: 'keypress' });
  assert.deepEqual(r('a', 'main', 'reboot'), { sound: null });
  assert.deepEqual(r('a', 'content', 'volume'), { sound: 'confirm' });
  assert.equal(overlaySound('none', 'help'), 'info_open');
  assert.equal(overlaySound('help', 'none'), 'info_close');
  assert.equal(overlaySound('dialog', 'none'), 'info_close');
  assert.equal(overlaySound('none', 'dialog'), null);
  assert.equal(overlaySound('none', 'keyboard'), 'confirm');
  assert.equal(overlaySound('keyboard', 'none'), 'back');
  assert.equal(overlaySound('none', 'bootlogo'), 'startup');
  assert.equal(overlaySound('none', 'reboot'), 'reboot');
  assert.equal(overlaySound('message', 'shutdown'), 'shutdown');
  assert.equal(overlaySound('none', 'volume'), null);
});

// With the frontend's sources at hand (MUSTH_FRONTEND, as for glyphs.js):
// every sound is played somewhere in 2606.0, by the functions named.
test('every one of the twelve is played by the 2606.0 frontend', { skip: !process.env.MUSTH_FRONTEND }, async () => {
  const src = process.env.MUSTH_FRONTEND;
  const read = (f) => readFile(join(src, f), 'utf8');
  const audio = await read('common/platform/audio.c');
  for (const n of SOUND_NAMES) assert.ok(audio.includes(`"${n}"`), `audio.c loads ${n}`);
  const where = { navigate: 'module/muxshare.c', confirm: 'module/muxlaunch.c', back: 'module/muxplore.c', option: 'common/ui/nav.c', error: 'module/muxpass.c', info_open: 'module/muxlaunch.c', info_close: 'module/muxshare.c', keypress: 'common/ui/osk.c', muos: 'module/muxpass.c', startup: 'module/muxfrontend.c', reboot: 'module/muxfrontend.c', shutdown: 'module/muxfrontend.c' };
  for (const [n, f] of Object.entries(where)) assert.match(await read(f), new RegExp(`play_sound(_wait)?\\(snd_${n}\\)`), `${f} plays ${n}`);
  assert.ok(existsSync(join(src, 'module/muxfrontend.c')));
});
