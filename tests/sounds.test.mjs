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
import { renderSound, soundWav, soundFacts, soundSettings, soundScore, SOUND_SETS, SET_IDS, TUNE_IDS, SET_TUNE, PHRASES, SOUND_RANGES, SOUND_DEFAULTS, SLOT_LEVEL, SLOT_MAX, LOUD_AT_ZERO, CEILING_DB, SFX_RATE, PRIMITIVES, dsin, dexp, dlog } from '../web/sfx.js';
import { wavRebuild, SOUND_NAMES, MAX_SOUND_BYTES, MAX_SOUND_SECONDS } from '../web/wav.js';
import { normalize, themeEntries, soundState, defaultSound } from '../web/scheme.js';
import { consoleRule, overlaySound, arrowSteps, SOUND_GROUPS, SOUND_WHEN } from '../web/sound-rules.js';
import { navMove } from '../web/scene.js';
import { readSaved } from '../web/saved.js';
import { exportTheme } from '../tools/export.mjs';
import { spectralFacts, speakerFacts, variantSounds, sumCases } from '../tools/sounds.mjs';
import { sha256hex } from '../tools/sound-sums.mjs';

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
// Every set playing every tune at the default controls (54 pairs, each
// set's own tune among them), then the variants: the rules hold for all.
const PAIRS = SET_IDS.flatMap((set) => TUNE_IDS.map((tune) => ({ set, tune })));
const EVERY = [...PAIRS, ...variants.map((v) => v.settings)];

// ---------------------------------------------------------------- the same bytes everywhere

test('every built-in sound is the bytes recorded for it (determinism)', async () => {
  const want = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'sound-sums.json'), 'utf8')).sums;
  const cases = await sumCases();
  assert.deepEqual(Object.keys(want).sort(), Object.keys(cases).sort(), 'the recorded cases are the ones tools/sounds.mjs takes');
  for (const [key, settings] of Object.entries(cases)) {
    for (const n of SOUND_NAMES) assert.equal(sha(soundWav(n, settings)), want[key][n], `${key} ${n}`);
  }
  // Rendering twice gives the same bytes, and the plain-JavaScript SHA-256
  // the other engines use agrees with Node's.
  assert.deepEqual(soundWav('startup', { set: 'air', space: 40 }), soundWav('startup', { set: 'air', space: 40 }));
  assert.equal(sha256hex(soundWav('confirm', { set: 'chip' })), sha(soundWav('confirm', { set: 'chip' })));
});

// Determinism rests on the source: no engine maths. The standard leaves
// the last bit of sin, exp, log, pow, sqrt and the rest to each engine, so
// web/sfx.js may not reach the engine's maths at all: it is read as tokens
// (comments dropped, strings and template text kept apart from code) and
// no identifier or string may name Math, the global object or a way round
// to it; the ** operator is refused; the only import is the sound names. It
// has its own floor, round, abs, min and max. The checksums compared across
// engines are the second line: a 1-ulp difference may change no sample.
function tokens(src) {
  const code = [];
  const strings = [];
  let i = 0;
  const stack = [];
  let buf = '';
  const flush = () => {
    code.push(buf);
    buf = '';
  };
  while (i < src.length) {
    const ch = src[i];
    const two = src.slice(i, i + 2);
    // Braces inside a template's expression are code; the one that closes
    // the expression returns to the template's text.
    if (stack.length && ch === '{') {
      stack.push('{');
      buf += ch;
      i++;
      continue;
    }
    if (stack.length && stack[stack.length - 1] === '{' && ch === '}') {
      stack.pop();
      buf += ch;
      i++;
      continue;
    }
    if (stack.length && stack[stack.length - 1] === '}' && ch === '}') {
      stack.pop();
      flush();
      i++;
      // Back into the template's text.
      let text = '';
      while (i < src.length && src[i] !== '`' && src.slice(i, i + 2) !== '${') text += src[i++] === '\\' ? src[i++] : src[i - 1];
      strings.push(text);
      if (src.slice(i, i + 2) === '${') {
        stack.push('}');
        i += 2;
      } else i++;
      continue;
    }
    if (two === '//') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (two === '/*') {
      i = src.indexOf('*/', i + 2) + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      let text = '';
      for (i++; i < src.length && src[i] !== ch; i++) text += src[i] === '\\' ? src[++i] : src[i];
      strings.push(text);
      i++;
      buf += ' ';
      continue;
    }
    if (ch === '`') {
      let text = '';
      for (i++; i < src.length && src[i] !== '`' && src.slice(i, i + 2) !== '${'; i++) text += src[i] === '\\' ? src[++i] : src[i];
      strings.push(text);
      if (src.slice(i, i + 2) === '${') {
        flush();
        stack.push('}');
        i += 2;
      } else i++;
      buf += ' ';
      continue;
    }
    buf += ch;
    i++;
  }
  flush();
  const text = code.join(' ');
  return { text, ids: [...text.matchAll(/[A-Za-z_$][\w$]*/g)].map((m) => m[0]), strings };
}
const FORBIDDEN = ['Math', 'globalThis', 'window', 'self', 'global', 'Reflect', 'eval', 'Function', 'constructor', 'prototype', '__proto__', 'require', 'process', 'Atomics', 'WebAssembly', 'performance', 'Date', 'crypto'];
test('web/sfx.js names no engine maths, no global object and no way round to them', async () => {
  const src = await readFile(join(root, 'web', 'sfx.js'), 'utf8');
  const { text, ids, strings } = tokens(src);
  const named = [...new Set(ids.filter((x) => FORBIDDEN.includes(x)))];
  assert.deepEqual(named, [], `web/sfx.js names ${named.join(', ')}`);
  const inStrings = strings.filter((x) => FORBIDDEN.some((f) => x.includes(f)));
  assert.deepEqual(inStrings, [], 'nor in a string');
  assert.ok(!/\*\*/.test(text), 'no ** operator');
  assert.ok(!/\bimport\s*\(/.test(text), 'no dynamic import');
  assert.deepEqual([...src.matchAll(/^import .*$/gm)].map((m) => m[0]), ["import { SOUND_NAMES } from './wav.js';"], 'the only import is the sound names');
  // The tokenizer sees through the ways round that a pattern on the text
  // missed (tests/sounds.test.mjs, round two of the review).
  for (const bad of ["const s = Math['sin'];", 'const { log10 } = Math;', 'const M = Math; M.log10(2);', 'globalThis.Math.sin(1);', "const w = window['Ma' + 'th'];", 'const f = (0).constructor;', 'const a = `x${f({ q: Math.sin(1) })}y`;']) {
    const t = tokens(bad);
    assert.ok(t.ids.some((x) => FORBIDDEN.includes(x)) || t.strings.some((x) => FORBIDDEN.some((f) => x.includes(f))), bad);
  }
  // Its own floor, round, abs, min and max agree with the engine's, to the
  // sign of a zero.
  const { ifloor, iround, iabs, imin, imax, imul32 } = PRIMITIVES;
  const same = (a, b) => Object.is(a, b);
  const xs = [0, -0, 0.5, -0.5, 1.5, -1.5, 2.5, -2.5, 0.49999999999999994, -0.49999999999999994, 1e-300, -1e-300, 4503599627370495.5, -4503599627370495.5, 4503599627370497, 1e20, -1e20, Infinity, -Infinity, NaN, 3.7, -3.7, 22050 * 0.45];
  for (let k = 0; k < 2000; k++) xs.push((k - 1000) * 0.0137, (k * 7919) % 1000 / 3 - 150);
  for (const x of xs) {
    assert.ok(same(ifloor(x), Math.floor(x)), `floor ${x}`);
    assert.ok(same(iround(x), Math.round(x)), `round ${x}`);
    assert.ok(same(iabs(x), Math.abs(x)), `abs ${x}`);
    for (const y of [0, -0, 1, -1, x / 3, NaN]) {
      assert.ok(same(imin(x, y), Math.min(x, y)) && same(imax(x, y), Math.max(x, y)), `min/max ${x} ${y}`);
    }
  }
  for (const [a, b] of [[2166136261, 16777619], [-1, -1], [0x7fffffff, 2], [123456789, 987654321], [0x80000000, 3]]) assert.equal(imul32(a, b), Math.imul(a, b));
});

test('sine, exp and log are plain arithmetic close to the engine\'s own', () => {
  for (let x = -20; x < 20; x += 0.0137) assert.ok(Math.abs(dsin(x) - Math.sin(x)) < 1e-7, `sin ${x}`);
  for (let x = -40; x < 10; x += 0.0213) assert.ok(Math.abs(dexp(x) / Math.exp(x) - 1) < 1e-12, `exp ${x}`);
  for (let x = 1e-6; x < 1e6; x *= 1.0371) assert.ok(Math.abs(dlog(x) - Math.log(x)) < 1e-13, `log ${x}`);
});

// The page's own web/sfx.js in other engines gives the recorded bytes too:
// Chrome (V8, as Node), Firefox (SpiderMonkey) and JavaScriptCore. On CI
// Chrome and Firefox must be there (the runner has both); here each is
// used when found. JavaScriptCore is macOS's shell (jsc).
async function engineCheck(t, name, run, required) {
  const want = JSON.parse(await readFile(join(root, 'tests', 'vectors', 'sound-sums.json'), 'utf8')).sums;
  let got;
  try {
    got = await run(await sumCases(), SOUND_NAMES);
  } catch (e) {
    if (required && /^no |did not start/.test(e.message)) throw e;
    if (/^no /.test(e.message)) {
      t.skip(`${name}: ${e.message}`);
      return;
    }
    throw e;
  }
  assert.deepEqual(got, want, `${name} renders other bytes`);
}
test('Chrome renders the recorded bytes (the page\'s own web/sfx.js)', async (t) => {
  const polish = await import('../tools/polish.mjs');
  await engineCheck(t, 'Chrome', async (cases, names) => {
    const srv = await polish.serve(join(root, 'web'), 0);
    let b;
    try {
      try {
        b = await polish.launch();
      } catch (e) {
        throw new Error(/no Chromium/.test(e.message) ? `no Chrome (${e.message})` : e.message);
      }
      await b.send('Page.navigate', { url: `http://127.0.0.1:${srv.address().port}/__polish.html` });
      // Wait on the page itself (no time limit: the ceiling only guards
      // against a browser that hangs).
      await polish.waitFor(() => polish.evaluate(b, 'location.pathname === "/__polish.html" && document.readyState === "complete"'), 'the page loading in Chrome');
      return await polish.evaluate(b, `(async () => {
        const sfx = await import('/sfx.js');
        const cases = ${JSON.stringify(cases)};
        const out = {};
        for (const [k, s] of Object.entries(cases)) {
          out[k] = {};
          for (const n of ${JSON.stringify(names)}) {
            const h = await crypto.subtle.digest('SHA-256', sfx.soundWav(n, s));
            out[k][n] = [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
          }
        }
        return out;
      })()`);
    } finally {
      if (b) await b.close();
      srv.close();
    }
  }, Boolean(process.env.CI));
});
test('Firefox renders the recorded bytes (SpiderMonkey, a second engine)', async (t) => {
  const { firefoxSums } = await import('../tools/engines.mjs');
  await engineCheck(t, 'Firefox', firefoxSums, Boolean(process.env.CI));
});
test('JavaScriptCore renders the recorded bytes (macOS jsc, a third engine)', async (t) => {
  const { jscSums } = await import('../tools/engines.mjs');
  await engineCheck(t, 'jsc', jscSums, false);
});

// ---------------------------------------------------------------- craft

function eachSound(fn) {
  for (const [set] of SOUND_SETS) {
    for (const extra of [{}, ...FAR]) {
      const settings = { set, ...extra };
      for (const n of SOUND_NAMES) fn(n, settings, renderSound(n, settings));
    }
  }
  for (const settings of EVERY) for (const n of SOUND_NAMES) fn(n, settings, renderSound(n, settings));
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
    let peak = 0;
    for (const v of s) peak = Math.max(peak, Math.abs(v));
    assert.equal(f.first, 0, `${what} starts at zero`);
    assert.equal(f.last, 0, `${what} ends at zero`);
    // Both ends are faded: the samples next to the zero at either end are
    // a sliver of the peak (a raised cosine over 1.5 ms in and 6 ms or more
    // out), so the first and last steps cannot click.
    assert.ok(Math.abs(s[1]) <= 0.004 * peak + 2 && Math.abs(s[2]) <= 0.015 * peak + 2, `${what} fades in: ${s[1]}, ${s[2]} for a peak of ${peak}`);
    const e = s.length - 1;
    assert.ok(Math.abs(s[e - 1]) <= 0.0006 * peak + 2 && Math.abs(s[e - 2]) <= 0.0024 * peak + 2, `${what} fades out: ${s[e - 2]}, ${s[e - 1]} for a peak of ${peak}`);
    assert.ok(f.peak <= CEILING_DB + 0.01, `${what} peaks at ${f.peak.toFixed(2)} dBFS`);
    assert.ok(Math.abs(f.dc) < 0.0005, `${what} DC ${f.dc}`);
  });
});

test('every oscillator and noise source averages zero, before any filter', () => {
  const { pulse, lfsr, swish, burst, noise, FRAME } = PRIMITIVES;
  // A pulse over whole periods (a note on 22050 / 98 Hz has a period of 98
  // samples; 45 frames hold it steady) at every duty the brightness gives.
  for (const duty of [0.125, 0.2, 0.3, 0.5]) {
    const c = { base: 22050 / 98, p: 1, d: 1, b: 0.5, duty };
    const x = pulse(c, Array(45).fill([0, 1]), { tail: 0 });
    const n = Math.floor((x.length - 2000) / 98) * 98;
    let sum = 0;
    for (let i = 2000; i < 2000 + n; i++) sum += x[i];
    assert.ok(Math.abs(sum / n) < 1e-3, `pulse at duty ${duty} averages ${sum / n}`);
  }
  const c = { base: 2000, p: 1, d: 1, b: 0.5, duty: 0.5, rnd: noise(7) };
  const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
  let m = 0;
  for (let i = 0, r = noise(11); i < 200000; i++) m += r();
  assert.ok(Math.abs(m / 200000) < 0.005, 'the noise generator');
  assert.ok(Math.abs(mean(lfsr(c, Array(120).fill(1), 9000))) < 0.01, 'the noise register');
  assert.ok(Math.abs(mean(swish(c, 1000, 3000, 1))) < 0.002, 'a swish');
  assert.ok(Math.abs(mean(burst(c, 0.5))) < 0.01, 'a burst');
  assert.ok(FRAME > 0);
});

test('loudness is matched across a set: each sound sits at its level, and so does every set', () => {
  for (const settings of EVERY) {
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

// Through the stated speaker model (tools/sounds.mjs SPEAKER_MODEL: a
// micro-speaker as a second-order high-pass at 800 Hz and a second-order
// low-pass at 7 kHz, A-weighted, the loudest 100 ms), measured in frequency
// apart from the page's own measure: every sound of every set and variant
// is heard at the level its role gives it next to confirm, within 4 dB;
// error is never more than 4 dB under confirm nor under the quiet sounds
// (navigate, option, key press); and at least 75 % of every sound's energy
// lies in the 500 Hz–6 kHz such a speaker plays.
test('every sound is heard on a handheld\'s speaker; error never vanishes', () => {
  for (const settings of EVERY) {
    const what = JSON.stringify(settings);
    const f = Object.fromEntries(SOUND_NAMES.map((n) => [n, speakerFacts(renderSound(n, settings))]));
    for (const n of SOUND_NAMES) {
      const want = f.confirm.level + SLOT_LEVEL[n] - SLOT_LEVEL.confirm;
      assert.ok(f[n].level >= want - 4, `${what} ${n}: ${(f[n].level - f.confirm.level).toFixed(1)} dB against confirm on the speaker`);
      assert.ok(f[n].inBand >= 0.75, `${what} ${n}: ${(f[n].inBand * 100).toFixed(0)} % in the speaker's band`);
    }
    assert.ok(f.error.level >= f.confirm.level - 4, `${what} error ${(f.error.level - f.confirm.level).toFixed(1)} dB under confirm`);
    for (const q of ['navigate', 'option', 'keypress']) assert.ok(f.error.level > f[q].level, `${what} error is quieter than ${q}`);
  }
});

test('a handheld speaker\'s range: little under 300 Hz, little over 7 kHz', () => {
  for (const settings of EVERY) {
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

// The share of a sound's energy in its first `ms` milliseconds.
function frontShare(s, ms) {
  const k = Math.round((ms / 1000) * SFX_RATE);
  let a = 0;
  let all = 0;
  for (let i = 0; i < s.length; i++) {
    const e = s[i] * s[i];
    all += e;
    if (i < k) a += e;
  }
  return all ? a / all : 0;
}

test('each set is a family: one short navigation event, a shorter key press, pairs that rise and fall, a lower error, short signatures', () => {
  for (const settings of EVERY) {
    const what = JSON.stringify(settings);
    const r = (n) => renderSound(n, settings);
    const sec = (n) => r(n).length / SFX_RATE;
    const sp = (n) => spectralFacts(r(n));
    // Navigate is a single short event, finished before the slot's longest
    // could cut it: 85 % of its energy in its first 50 ms.
    assert.ok(sec('navigate') < SLOT_MAX.navigate, `${what} navigate is not cut at its longest`);
    assert.ok(frontShare(r('navigate'), 50) >= 0.85, `${what} navigate is one short event (${(frontShare(r('navigate'), 50) * 100).toFixed(0)} % in 50 ms)`);
    assert.ok(sec('keypress') < sec('navigate'), `${what} key press is shorter than navigate`);
    assert.ok(sec('confirm') > 1.3 * sec('navigate') || frontShare(r('confirm'), 50) < 0.75, `${what} confirm is more than a navigate`);
    assert.ok(sec('startup') <= 2, `${what} start-up is two seconds at most`);
    for (const n of ['reboot', 'shutdown']) assert.ok(sec(n) <= 2, `${what} ${n}`);
    for (const [n, dir] of [['confirm', 1], ['back', -1], ['info_open', 1], ['info_close', -1]]) {
      const f = sp(n);
      assert.ok(dir * (f.second - f.first) > 0.05 * f.first, `${what} ${n} ${dir > 0 ? 'rises' : 'falls'}: ${Math.round(f.first)} → ${Math.round(f.second)} Hz`);
    }
    // In notes too: confirm ends higher than it starts, back lower.
    const c = soundScore('confirm', settings);
    const b = soundScore('back', settings);
    assert.ok(c[c.length - 1].s > c[0].s && b[b.length - 1].s < b[0].s, `${what} confirm rises and back falls`);
    assert.ok(sp('error').centroid < 0.85 * Math.min(sp('confirm').centroid, sp('navigate').centroid), `${what} error sits lower`);
    assert.ok(sp('error').above4k < 0.05, `${what} error is not harsh`);
  }
});

test('the controls change what they say, and are forced into range', () => {
  const s = soundSettings({ set: 'bogus', tune: 'nope', level: 9, pitch: -40, length: '123', bright: 'x', space: 33 });
  assert.deepEqual(s, { ...SOUND_DEFAULTS, tune: SET_TUNE.soft, level: 0, pitch: -12, length: 125, space: 35 });
  assert.equal(soundSettings({ set: 'wood', tune: 'echo' }).tune, 'echo');
  assert.equal(soundSettings({ set: 'wood' }).tune, SET_TUNE.wood);
  const c = (o) => spectralFacts(renderSound('confirm', { set: 'glass', ...o })).centroid;
  assert.ok(c({ pitch: 5 }) > c({}) * 1.2, 'pitch up');
  assert.ok(c({ bright: 100 }) > c({ bright: 0 }) * 1.1, 'brighter');
  const len = (o) => renderSound('muos', { set: 'wood', ...o }).length;
  assert.ok(len({ length: 150 }) > len({ length: 70 }) * 1.3, 'longer');
  assert.ok(len({ space: 80 }) > len({}), 'a room adds a tail');
  assert.notDeepEqual(soundWav('startup', { set: 'soft', tune: 'echo' }), soundWav('startup', { set: 'soft' }), 'a tune changes the signature');
  assert.deepEqual(soundWav('navigate', { set: 'soft', tune: 'echo' }), soundWav('navigate', { set: 'soft' }), 'and nothing but the tunes');
  for (const [k, [lo, hi]] of Object.entries(SOUND_RANGES)) assert.ok(lo < hi && SOUND_DEFAULTS[k] >= lo && SOUND_DEFAULTS[k] <= hi, k);
});

// ---------------------------------------------------------------- tunes and the variants

// Two phrases share a melody when their interval sequences are the same
// (in any key), and a rhythm when they have as many notes and every gap
// between onsets is within 20 % of the other's (a chord's 0 only matches 0).
const intervals = (sc) => sc.slice(1).map((n, i) => Math.round(n.s - sc[i].s));
const gaps = (sc) => sc.slice(1).map((n, i) => n.t - sc[i].t);
function sameMelody(a, b) {
  return JSON.stringify(intervals(a)) === JSON.stringify(intervals(b));
}
function sameRhythm(a, b) {
  if (a.length !== b.length) return false;
  const ga = gaps(a);
  const gb = gaps(b);
  return ga.every((x, i) => (x === 0 || gb[i] === 0 ? x === gb[i] : Math.max(x, gb[i]) / Math.min(x, gb[i]) <= 1.2));
}

// Every set plays every tune whole: move any one note of a phrase and the
// sound changes, on every set (a tie's note too, which a voice that cannot
// slide plays as the end of a run).
test('every set plays every note of every tune', () => {
  for (const set of SET_IDS) {
    for (const tune of TUNE_IDS) {
      for (const p of PHRASES) {
        const notes = PRIMITIVES.tuneNotes(set, tune, p);
        const b64 = (x) => Buffer.from(x.buffer).toString('base64');
        const base = b64(renderSound(p, { set, tune }));
        notes.forEach((n, i) => {
          const moved = notes.map((m, j) => (j === i ? { ...m, s: m.s + 3 } : m));
          assert.notEqual(b64(renderSound(p, { set, tune }, moved)), base, `${set} plays ${tune}'s ${p} without its note ${i + 1} (${n.s})`);
        });
      }
    }
  }
});

test('no two tunes share a melody or a rhythm in any signature or in confirm and back', () => {
  for (const set of SET_IDS) {
    for (let i = 0; i < TUNE_IDS.length; i++) {
      for (let j = i + 1; j < TUNE_IDS.length; j++) {
        for (const p of PHRASES) {
          const a = soundScore(p, { set, tune: TUNE_IDS[i] });
          const b = soundScore(p, { set, tune: TUNE_IDS[j] });
          assert.ok(!sameMelody(a, b), `${set}: ${TUNE_IDS[i]} and ${TUNE_IDS[j]} share the melody of ${p}`);
          assert.ok(!sameRhythm(a, b), `${set}: ${TUNE_IDS[i]} and ${TUNE_IDS[j]} share the rhythm of ${p}`);
        }
      }
    }
  }
});

test('each bundled variant has a set, a tune and settings of its own; no two sound alike', async () => {
  const index = JSON.parse(await readFile(join(root, 'web', 'variants', 'index.json'), 'utf8'));
  assert.equal(variants.length, index.length, 'every variant has a built-in set');
  for (const v of variants) {
    const raw = JSON.parse(await readFile(join(root, 'web', 'variants', `${v.id}.json`), 'utf8')).sound;
    assert.deepEqual(normalize({ sound: raw }).sound, { on: true, ...v.settings, silent: [] }, `${v.id} keeps its settings as written`);
  }
  for (let i = 0; i < variants.length; i++) {
    for (let j = i + 1; j < variants.length; j++) {
      const a = variants[i].settings;
      const b = variants[j].settings;
      const pair = `${variants[i].id} and ${variants[j].id}`;
      // Notes: no shared melody and no shared rhythm in the signatures or
      // in the confirm and back pair.
      for (const p of PHRASES) {
        assert.ok(!sameMelody(soundScore(p, a), soundScore(p, b)), `${pair} share the melody of ${p}`);
        assert.ok(!sameRhythm(soundScore(p, a), soundScore(p, b)), `${pair} share the rhythm of ${p}`);
      }
      // Voice: variants on one set are a fifth or more apart and differ
      // clearly in two of length (30 %), brightness (25) and space (25).
      if (a.set === b.set) {
        const apart = [Math.abs(a.length - b.length) >= 30, Math.abs(a.bright - b.bright) >= 25, Math.abs(a.space - b.space) >= 25].filter(Boolean).length;
        assert.ok(Math.abs(a.pitch - b.pitch) >= 7 && apart >= 2, `${pair} share ${a.set} and must differ more`);
        // And in the sound: navigate's spectral centroid 25 % apart, or
        // its length 30 % apart.
        const fa = spectralFacts(renderSound('navigate', a)).centroid;
        const fb = spectralFacts(renderSound('navigate', b)).centroid;
        const la = renderSound('navigate', a).length;
        const lb = renderSound('navigate', b).length;
        assert.ok(Math.max(fa, fb) / Math.min(fa, fb) >= 1.25 || Math.max(la, lb) / Math.min(la, lb) >= 1.3, `${pair} navigate alike`);
      }
    }
  }
  // At most two variants share a set, every set is used, no two share a tune.
  const per = {};
  for (const v of variants) per[v.settings.set] = (per[v.settings.set] || 0) + 1;
  assert.ok(Object.values(per).every((n) => n <= 2), JSON.stringify(per));
  assert.equal(Object.keys(per).length, SET_IDS.length, 'every set is some variant\'s');
  assert.equal(new Set(variants.map((v) => v.settings.tune)).size, variants.length, 'every variant has its own tune');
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
  assert.deepEqual(saved.sound, { ...defaultSound(), ...soundSettings(sound), tune: '', silent: ['option'] });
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

// The README's table "When the 2606.0 frontend plays each": every
// row the preview reaches, with where in the frontend it is decided.
test('the preview plays what the 2606.0 frontend plays for each button, and nothing where it is silent', () => {
  const r = (button, screen, more = {}) => consoleRule(button, { screen, overlay: 'none', focus: 0, layout: 'list', nav: 'list', ...more });
  // Up and down step every list (gen_step_movement, list_nav_move).
  for (const screen of ['main', 'content', 'apps', 'settings', 'info', 'passcode']) for (const b of ['up', 'down']) assert.equal(r(b, screen).sound, 'navigate', `${b} on ${screen}`);
  // Left and right do nothing on a list (list_nav.c handle_list_nav_left/
  // right act only on grids and carousels; muxconfig.c only on its warning;
  // muxinfo.c has none), nor on a main menu laid out as a list (type 0).
  for (const screen of ['main', 'content', 'apps', 'settings', 'info']) for (const b of ['left', 'right']) assert.equal(r(b, screen).sound, null, `${b} on ${screen}`);
  // A grid, row or rail main menu: [grid] NAVIGATION_TYPE 2 swaps the axes
  // and every arrow steps.
  for (const layout of ['grid', 'row', 'rail']) for (const b of ['up', 'down', 'left', 'right']) assert.equal(r(b, 'main', { layout }).sound, 'navigate', `${b} on a ${layout} main menu`);
  // Pictures: the D-pad pattern decides (scene.js navMove, from muxlaunch.c).
  assert.equal(r('left', 'main', { layout: 'pictures', nav: 'list' }).sound, null);
  assert.equal(r('up', 'main', { layout: 'pictures', nav: 'list' }).sound, 'navigate');
  assert.equal(r('left', 'main', { layout: 'pictures', nav: 'row' }).sound, 'navigate');
  assert.equal(r('up', 'main', { layout: 'pictures', nav: 'row' }).sound, null);
  assert.equal(r('left', 'main', { layout: 'pictures', nav: 'split', focus: 0 }).sound, 'navigate', 'split: left from the top row');
  assert.equal(r('up', 'main', { layout: 'pictures', nav: 'split', focus: 0 }).sound, null, 'split: nothing above the top row');
  assert.equal(r('up', 'main', { layout: 'pictures', nav: 'split', focus: 4 }).sound, 'navigate', 'split: up from the bottom row');
  for (const b of ['up', 'down', 'left', 'right']) {
    for (const [layout, nav] of [['pictures', 'list'], ['pictures', 'row'], ['pictures', 'grid'], ['pictures', 'gridWrap'], ['pictures', 'split']]) {
      for (let focus = 0; focus < 8; focus++) assert.equal(arrowSteps(b, { screen: 'main', layout, nav, focus }), navMove(nav, focus, b) !== focus, `${nav} ${b} ${focus}`);
    }
  }
  // Passcode: every arrow; up and down change a digit, left and right move.
  assert.deepEqual(r('up', 'passcode'), { sound: 'navigate', digit: 1 });
  assert.deepEqual(r('left', 'passcode'), { sound: 'navigate', cursor: -1 });
  assert.deepEqual(r('a', 'passcode'), { sound: 'muos' });
  assert.deepEqual(r('a', 'passcode', { codeChanged: true }), { sound: 'error' });
  assert.deepEqual(r('b', 'passcode'), { sound: 'back', screen: 'main' });
  assert.deepEqual(r('menu', 'passcode'), { sound: null });
  // Main menu: A opens the item's screen, reboot and shutdown go straight to
  // their picture and sound (Trust Power Actions is on by default).
  assert.deepEqual(r('a', 'main', { focus: 0 }), { sound: 'confirm', screen: 'content' });
  assert.deepEqual(r('a', 'main', { focus: 3 }), { sound: 'confirm', screen: 'apps' });
  assert.deepEqual(r('a', 'main', { focus: 5 }), { sound: 'confirm', screen: 'settings' });
  assert.deepEqual(r('a', 'main', { focus: 6 }), { sound: 'reboot', overlay: 'reboot' });
  assert.deepEqual(r('a', 'main', { focus: 7 }), { sound: 'shutdown', overlay: 'shutdown' });
  assert.deepEqual(r('b', 'main', { focus: 4 }), { sound: 'navigate', focus: 0 });
  assert.deepEqual(r('b', 'main', { focus: 0 }), { sound: null });
  assert.deepEqual(r('menu', 'main'), { sound: 'info_open', overlay: 'help' });
  for (const s of ['content', 'apps', 'settings', 'info']) {
    assert.deepEqual(r('a', s), { sound: 'confirm' });
    assert.deepEqual(r('b', s), { sound: 'back', screen: 'main' });
    assert.deepEqual(r('menu', s), { sound: 'info_open', overlay: 'help' });
  }
  // The help window: B closes it, the D-pad scrolls it silently.
  assert.deepEqual(r('b', 'content', { overlay: 'help' }), { sound: 'info_close', overlay: 'none' });
  for (const b of ['up', 'down', 'left', 'right', 'a', 'menu']) assert.deepEqual(r(b, 'content', { overlay: 'help' }), { sound: null });
  // A confirm dialogue: up and down move between No and Yes (on every
  // layout: the axis swap turns the dialogue's axis round with the D-pad),
  // left and right do nothing; A answers with the focused button.
  for (const layout of ['list', 'grid', 'row', 'rail']) {
    assert.deepEqual(r('up', 'main', { overlay: 'dialog', layout }), { sound: 'navigate', dialogYes: true });
    assert.deepEqual(r('left', 'main', { overlay: 'dialog', layout }), { sound: null });
  }
  assert.deepEqual(r('down', 'main', { overlay: 'dialog', dialogYes: true }), { sound: 'navigate', dialogYes: false });
  assert.deepEqual(r('a', 'main', { overlay: 'dialog' }), { sound: 'info_close', overlay: 'none' });
  assert.deepEqual(r('a', 'main', { overlay: 'dialog', dialogYes: true }), { sound: 'confirm', overlay: 'none' });
  assert.deepEqual(r('b', 'main', { overlay: 'dialog', dialogYes: true }), { sound: 'info_close', overlay: 'none' });
  // The keyboard: every arrow moves between keys, A and B type.
  for (const b of ['up', 'down', 'left', 'right']) assert.deepEqual(r(b, 'content', { overlay: 'keyboard' }), { sound: 'navigate' });
  assert.deepEqual(r('a', 'content', { overlay: 'keyboard' }), { sound: 'keypress' });
  assert.deepEqual(r('b', 'content', { overlay: 'keyboard' }), { sound: 'keypress' });
  // Pictures outside the menus take no buttons; a volume bar leaves them to the screen.
  assert.deepEqual(r('a', 'main', { overlay: 'reboot' }), { sound: null });
  assert.deepEqual(r('a', 'content', { overlay: 'volume' }), { sound: 'confirm' });
  assert.deepEqual(r('left', 'content', { overlay: 'volume' }), { sound: null });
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
