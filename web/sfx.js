// Built-in theme sounds: six sets of the twelve sounds the 2606.0 frontend
// loads (wav.js SOUNDS), synthesised here from oscillators, envelopes, a
// seeded noise generator and simple filters. Nothing is recorded or sampled.
//
// Plain arithmetic only, so the same settings give the same bytes in every
// browser and in Node: sine and exp are this file's own polynomials (the
// engines' Math.sin and Math.exp may differ in the last bit), the noise is a
// 32-bit xorshift, and every filter is a difference equation. The page
// plays the result with Web Audio; the export writes it as sound/<name>.wav
// in the same canonical form wav.js rebuilds own files into (16-bit PCM,
// mono, 22050 Hz; SDL_mixer doubles it to the console's 44100 Hz stereo).

import { SOUND_NAMES } from './wav.js';

export const SFX_RATE = 22050;
const R = SFX_RATE;
const PI = 3.141592653589793;
const TAU = 6.283185307179586;
const LN2 = 0.6931471805599453;

// ---------------------------------------------------------------- the sets and the controls

export const SOUND_SETS = [
  ['tick', 'Tick', 'Dry clicks, like a well-made switch.'],
  ['soft', 'Soft', 'Round, quiet tones with a little rise at the start.'],
  ['chip', 'Chip', 'Square waves and fast arpeggios, as an old games console.'],
  ['wood', 'Wood', 'Wood blocks and a small marimba.'],
  ['glass', 'Glass', 'Glassy bells that ring and shimmer.'],
  ['air', 'Air', 'Breaths and swishes of filtered noise with a soft whistle.'],
];
export const SET_IDS = SOUND_SETS.map(([id]) => id);

// The theme-wide controls: [min, max, step]. Level is the loudness of the
// whole set in dB (0 is the loudest the page writes), pitch in semitones,
// length scales every decay and ring (%), brightness opens the tone and the
// filter, space adds a small room around the set.
export const SOUND_RANGES = {
  level: [-18, 0, 1],
  pitch: [-12, 12, 1],
  length: [50, 200, 5],
  bright: [0, 100, 5],
  space: [0, 100, 5],
};
export const SOUND_DEFAULTS = { set: 'soft', level: -4, pitch: 0, length: 100, bright: 50, space: 0 };

// Loudness of each sound against the set's level, in dB: the ones heard
// hundreds of times sit lower.
export const SLOT_LEVEL = { navigate: -4, keypress: -6, option: -4, confirm: -1, back: -1, error: -1, info_open: -2, info_close: -2, muos: 0, startup: 0, reboot: 0, shutdown: 0 };
// The longest each may be, in seconds (with the longest length and the most
// space); start-up is two seconds at most, and less here.
export const SLOT_MAX = { navigate: 0.2, keypress: 0.12, option: 0.25, confirm: 0.45, back: 0.45, error: 0.5, info_open: 0.45, info_close: 0.45, muos: 0.8, startup: 1.6, reboot: 1.3, shutdown: 1.5 };
// How much of the room (the space control) each gets: the sounds heard most
// often stay drier, so a roomy set still navigates crisply.
export const SLOT_ROOM = { navigate: 0.45, keypress: 0.35, option: 0.55, confirm: 0.85, back: 0.85, error: 0.8, info_open: 1, info_close: 1, muos: 1, startup: 1, reboot: 1, shutdown: 1 };
// The loudness the page aims at for level 0 (dBFS, loudest 50 ms), and the
// highest sample it writes (dBFS).
export const LOUD_AT_ZERO = -12;
export const CEILING_DB = -1;
export const LOUD_WINDOW = 0.05;

// Settings forced into range: { set, level, pitch, length, bright, space }.
export function soundSettings(s = {}) {
  const out = { ...SOUND_DEFAULTS };
  if (s && SET_IDS.includes(s.set)) out.set = s.set;
  for (const [k, [lo, hi, step]] of Object.entries(SOUND_RANGES)) {
    const n = Number(s && s[k]);
    if (s && s[k] !== undefined && s[k] !== null && s[k] !== '' && Number.isFinite(n)) out[k] = Math.min(hi, Math.max(lo, Math.round(n / step) * step));
  }
  return out;
}

// ---------------------------------------------------------------- arithmetic

// sin of x radians: reduced to [-pi/2, pi/2], then the Taylor series to x^11
// (error below 1e-7, far under one 16-bit step).
export function dsin(x) {
  let r = x - Math.floor(x / TAU + 0.5) * TAU;
  if (r > PI / 2) r = PI - r;
  else if (r < -PI / 2) r = -PI - r;
  const q = r * r;
  return r * (1 - (q / 6) * (1 - (q / 20) * (1 - (q / 42) * (1 - (q / 72) * (1 - q / 110)))));
}
const dcos = (x) => dsin(x + PI / 2);
// e^x: x = k ln 2 + r with |r| <= ln2 / 2, the series for e^r, times 2^k.
export function dexp(x) {
  if (x < -700) return 0;
  const k = Math.round(x / LN2);
  const r = x - k * LN2;
  const s = 1 + r * (1 + (r / 2) * (1 + (r / 3) * (1 + (r / 4) * (1 + (r / 5) * (1 + (r / 6) * (1 + (r / 7) * (1 + (r / 8) * (1 + (r / 9) * (1 + r / 10)))))))));
  let p = 1;
  for (let i = 0, b = k < 0 ? 0.5 : 2; i < Math.abs(k); i++) p *= b;
  return s * p;
}
const pow2 = (x) => dexp(x * LN2);
const semis = (n) => pow2(n / 12);
const dB = (x) => pow2(x / 6.020599913279624);
// tan for filter coefficients (arguments well inside (0, pi/2)).
const dtan = (x) => dsin(x) / dcos(x);

// A 32-bit xorshift, as numbers in [-1, 1).
function noise(seed) {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 2147483648 - 1;
  };
}
function seedOf(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h;
}

// ---------------------------------------------------------------- filters

// Biquad coefficients (the RBJ cookbook): lowpass, highpass, bandpass with a
// peak of 1.
function biquad(type, f, q) {
  const w = (TAU * Math.min(f, R * 0.45)) / R;
  const cw = dcos(w);
  const alpha = dsin(w) / (2 * q);
  const a0 = 1 + alpha;
  let b0, b1, b2;
  if (type === 'lp') [b0, b1, b2] = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2];
  else if (type === 'hp') [b0, b1, b2] = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2];
  else [b0, b1, b2] = [alpha, 0, -alpha];
  return [b0 / a0, b1 / a0, b2 / a0, (-2 * cw) / a0, (1 - alpha) / a0];
}
function filter(x, [b0, b1, b2, a1, a2]) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

// ---------------------------------------------------------------- building blocks

// Above 4 kHz a pitch rises ever more slowly and below 500 Hz it falls ever
// more slowly, so the pitch control at either end never makes a sound
// piercing or leaves it to a speaker too small to play it.
const tame = (f) => (f > 4000 ? 4000 * (f / 4000) ** 0.35 : f < 500 ? 500 * (f / 500) ** 0.4 : f);


const len = (s) => Math.max(1, Math.round(s * R));
// 0 to 1 along a raised cosine over n samples.
const rise = (i, n) => (i >= n ? 1 : 0.5 - 0.5 * dcos((PI * i) / n));

// Mix notes into one buffer: [[time in s, samples, gain], ...].
function mix(events) {
  let n = 1;
  for (const [t, x] of events) n = Math.max(n, len(t) + x.length);
  const out = new Float64Array(n);
  for (const [t, x, g = 1] of events) {
    const at = len(t);
    for (let i = 0; i < x.length; i++) out[at + i] += x[i] * g;
  }
  return out;
}

// A sum of decaying partials: parts [[ratio, amp, decay factor], ...] over
// a base frequency, a raised-cosine attack, decay time constant `tau`
// (scaled by the length control). `glide` starts the pitch that many
// semitones away and lets it settle within `glideTau` seconds. `vib` is a
// vibrato [depth in semitones, rate in Hz].
function partials(c, f, { parts, tau, attack = 0.003, glide = 0, glideTau = 0.012, vib = null, max = 2.5 }) {
  const t = tau * c.d;
  const n = len(Math.min(max, attack + t * 7.5));
  const out = new Float64Array(n);
  const A = len(attack);
  const fade = len(Math.min(0.02, t));
  const gk = glide ? dexp(-1 / (glideTau * R)) : 0;
  for (const [ratio, amp, df] of parts) {
    if (!amp) continue;
    const fr = f * ratio;
    if (fr >= R * 0.45) continue;
    const k = dexp(-1 / (t * df * R));
    // Partials above 6 kHz are softened (nothing piercing).
    let env = fr > 6000 ? amp * (6000 / fr) ** 2 : amp;
    let ph = 0;
    let g = glide ? semis(glide) - 1 : 0;
    for (let i = 0; i < n; i++) {
      let m = 1 + g;
      if (vib) m *= 1 + (semis(vib[0]) - 1) * dsin((TAU * vib[1] * i) / R) * rise(i, len(0.08));
      ph += (fr * m) / R;
      ph -= Math.floor(ph);
      out[i] += dsin(TAU * ph) * env * rise(i, A) * rise(n - 1 - i, fade);
      env *= k;
      g *= gk;
    }
  }
  return out;
}

// A short burst of noise, windowed by a raised cosine.
function burst(c, seconds) {
  const n = len(seconds);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = c.rnd() * (0.5 - 0.5 * dcos((TAU * (i + 0.5)) / n));
  return out;
}

// Noise through a band-pass whose centre moves from f0 to f1 (exponentially)
// over `dur` seconds, with a swell of `attack` of the length and a soft
// whistle (a sine on the centre frequency) mixed in at `whistle`.
function swish(c, f0, f1, dur, { q = 2, attack = 0.3, whistle = 0 } = {}) {
  const n = len(dur * Math.sqrt(c.d));
  const out = new Float64Array(n);
  const A = Math.max(1, Math.round(n * attack));
  let s1 = 0, s2 = 0, lp = 0, ph = 0;
  const k = 1 / q;
  const ratio = f1 / f0;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const fc = tame(f0 * c.p * pow2(Math.log2(ratio) * u));
    // Simper's state-variable filter, one coefficient set per sample.
    const g = dtan((PI * fc) / R);
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;
    lp += 0.6 * (c.rnd() - lp);
    const v3 = lp - s2;
    const v1 = a1 * s1 + a2 * v3;
    const v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1;
    s2 = 2 * v2 - s2;
    ph += fc / R;
    ph -= Math.floor(ph);
    const env = i < A ? rise(i, A) : 0.5 + 0.5 * dcos((PI * (i - A)) / (n - A));
    out[i] = (v1 * 2.2 + whistle * dsin(TAU * ph)) * env;
  }
  return out;
}

// Chip voice: a band-limited pulse (PolyBLEP) stepping through frames of
// 1/60 s, [semitones or null, volume 0..1], with the steps smoothed over
// 1.5 ms so a step never clicks. `duty` follows the brightness.
function blep(t, dt) {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}
const FRAME = 1 / 60;
function pulse(c, frames, { duty = c.duty, vib = 0, tail = 0.01 } = {}) {
  const per = len(FRAME);
  const n = frames.length * per + len(tail);
  const out = new Float64Array(n);
  let ph = 0, vol = 0, semi = frames.length ? frames[0][0] || 0 : 0;
  const smooth = 1 - dexp(-1 / (0.0015 * R));
  for (let i = 0; i < n; i++) {
    const fi = Math.floor(i / per);
    const fr = fi < frames.length ? frames[fi] : [null, 0];
    vol += ((fr[0] === null ? 0 : fr[1]) - vol) * smooth;
    // A rest keeps the last pitch while the volume falls.
    if (fr[0] !== null) semi = fr[0];
    let f = tame(c.base * c.p * semis(semi));
    if (vib) f *= 1 + (semis(vib) - 1) * dsin((TAU * 6 * i) / R) * rise(i, len(0.1));
    const dt = f / R;
    // High notes lean to a square wave, which has no even harmonics.
    const dy = duty + (0.5 - duty) * Math.min(1, Math.max(0, (f - 1500) / 2000));
    ph += dt;
    ph -= Math.floor(ph);
    let q = ph - dy;
    if (q < 0) q += 1;
    const v = (ph < dy ? 1 : -1) + blep(ph, dt) - blep(q, dt) + (2 * dy - 1);
    out[i] = v * vol * 0.5;
  }
  return out;
}
// Chip noise: a 15-bit LFSR clocked at `rate` Hz, held between clocks.
function lfsr(c, frames, rate, { short = false } = {}) {
  const per = len(FRAME);
  const n = frames.length * per + len(0.01);
  const out = new Float64Array(n);
  let s = 0x4a3d, ph = 0, vol = 0, bit = 1;
  const smooth = 1 - dexp(-1 / (0.0015 * R));
  // The noise clock does not rise with the pitch (it would only hiss).
  const step = (rate * Math.min(1, c.p)) / R;
  for (let i = 0; i < n; i++) {
    const fi = Math.floor(i / per);
    vol += ((fi < frames.length ? frames[fi] : 0) - vol) * smooth;
    ph += step;
    while (ph >= 1) {
      ph -= 1;
      const b = (s ^ (s >> (short ? 6 : 1))) & 1;
      s = (s >> 1) | (b << 14);
      bit = s & 1 ? 1 : -1;
    }
    out[i] = bit * vol * 0.35;
  }
  return out;
}
// Frames of one note: `count` frames from volume `v` falling by `fall` per
// frame (the fall slows with the length control).
function note(c, semi, count, v = 1, fall = 0) {
  const out = [];
  for (let i = 0; i < count; i++) out.push([semi, Math.max(0, v - (fall / c.d) * i)]);
  return out;
}

// ---------------------------------------------------------------- voices per set

// Tick: a click is a short noise burst through a resonant band-pass, plus a
// small damped body under it.
function click(c, f, { q = 6, tau = 0.004, body = 0.4, gain = 1 } = {}) {
  const fe = tame(f * c.p);
  const x = burst(c, 0.0012 + 0.0008 * (1 - c.b));
  const padded = new Float64Array(len(0.004 + tau * c.d * 8));
  padded.set(x);
  filter(padded, biquad('bp', fe, q * (0.7 + 0.6 * c.b)));
  filter(padded, biquad('bp', fe, q * (0.7 + 0.6 * c.b)));
  const b = partials(c, tame(fe * 0.62), { parts: [[1, body, 1], [1.71, body * 0.4 * c.b, 0.6]], tau: tau * 0.9, attack: 0.0006 });
  const out = mix([[0, padded, 3.2], [0, b, 0.6]]);
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  return out;
}
function ring(c, f, tau, gain = 1) {
  return partials(c, tame(f * c.p), { parts: [[1, gain, 1], [2.01, gain * 0.25 * c.b, 0.5]], tau, attack: 0.0008 });
}

// Soft: a sine with a touch of the second and third harmonics, rising into
// its pitch.
function soft(c, semi, tau, { attack = 0.007, glide = -1.5, gain = 1 } = {}) {
  const b = c.b;
  return scale(partials(c, tame(c.base * c.p * semis(semi)), { parts: [[1, 1, 1], [2, 0.03 + 0.22 * b, 0.55], [3, 0.1 * b, 0.35]], tau, attack, glide, glideTau: 0.014 }), gain);
}

// Wood: a marimba bar (modes 1 : 3.93 : 9.24) and a hollow block.
function marimba(c, semi, tau, gain = 1) {
  const b = c.b;
  const f = tame(c.base * c.p * semis(semi));
  const bar = partials(c, f, { parts: [[1, 1, 1], [3.93, 0.16 + 0.32 * b, 0.28], [9.24, 0.03 + 0.13 * b, 0.12]], tau, attack: 0.0018 - 0.0012 * b });
  const thump = burst(c, 0.002);
  filter(thump, biquad('bp', f * 2.2, 1.2));
  return scale(mix([[0, bar], [0, thump, 0.5]]), gain);
}
function block(c, f, tau, gain = 1) {
  const b = c.b;
  const fe = tame(f * c.p);
  const body = partials(c, fe, { parts: [[1, 1, 1], [1.58, 0.45, 0.7], [2.43, 0.12 + 0.3 * b, 0.45], [3.9, 0.1 * b, 0.3]], tau, attack: 0.0006 });
  const hit = burst(c, 0.0012);
  filter(hit, biquad('bp', fe * 1.9, 1.5));
  return scale(mix([[0, body], [0, hit, 0.9]]), gain);
}

// Glass: inharmonic partials of a small bell or glass, with a slightly
// detuned twin of the fundamental that beats slowly.
function glass(c, semi, tau, { gain = 1, dull = 0 } = {}) {
  const b = c.b * (1 - dull);
  const f = tame(c.base * c.p * semis(semi));
  return scale(partials(c, f, {
    parts: [[1, 1, 1], [1.0035, 0.55, 1], [2.32, 0.2 + 0.35 * b, 0.45], [4.25, 0.08 + 0.25 * b, 0.25], [6.63, 0.03 + 0.15 * b, 0.15], [11.2, 0.12 * b, 0.05]],
    tau,
    attack: 0.0015,
  }), gain);
}

function scale(x, g) {
  if (g !== 1) for (let i = 0; i < x.length; i++) x[i] *= g;
  return x;
}
// Notes at evenly spaced times: list [semi, ...], gap in s.
const run = (list, gap, fn) => list.map((s, i) => [i * gap, fn(s, i)]);

// ---------------------------------------------------------------- the sets

const SETS = {
  tick: {
    base: 2400,
    navigate: (c) => click(c, c.base),
    keypress: (c) => click(c, c.base * 1.33, { tau: 0.0025, body: 0.2, gain: 0.85 }),
    option: (c) => mix([[0, click(c, c.base * 0.84)], [0.038, click(c, c.base * 1.12)]]),
    confirm: (c) => mix([[0, click(c, c.base * 0.9, { gain: 0.8 })], [0.055, click(c, c.base * 1.5, { q: 14, tau: 0.01 })], [0.055, ring(c, c.base * 1.5, 0.025, 0.25)]]),
    back: (c) => mix([[0, click(c, c.base * 1.5, { q: 14, tau: 0.006 })], [0, ring(c, c.base * 1.5, 0.012, 0.25)], [0.055, click(c, c.base * 0.62, { q: 8, tau: 0.008 })], [0.055, ring(c, c.base * 0.62, 0.03, 0.3)]]),
    error: (c) => mix([0, 0.075, 0.15].map((t) => [t, click(c, c.base * 0.36, { q: 3, tau: 0.012, body: 0.8 })])),
    info_open: (c) => mix([0, 0.045, 0.08, 0.105, 0.125, 0.14].map((t, i) => [t, click(c, c.base * 0.6 * pow2(i * 0.24), { gain: 0.5 + i * 0.1, q: i === 5 ? 14 : 6, tau: i === 5 ? 0.01 : 0.004 })])),
    info_close: (c) => mix([0, 0.015, 0.035, 0.06, 0.095, 0.14].map((t, i) => [t, click(c, c.base * 1.4 * pow2(-i * 0.24), { gain: 1 - i * 0.1, q: i === 0 ? 14 : 6, tau: i === 0 ? 0.01 : 0.004 })])),
    muos: (c) => mix([
      ...[0.8, 1, 1.2].map((m, i) => [i * 0.06, click(c, c.base * m)]),
      [0.19, click(c, c.base * 1.6, { q: 20, tau: 0.01 })],
      [0.19, ring(c, c.base * 1.6, 0.045, 0.35)],
      [0.19, ring(c, c.base * 1.2, 0.04, 0.25)],
    ]),
    // A ratchet that speeds up and rises, then two rung clacks.
    startup: (c) => {
      const ev = [];
      let t = 0;
      for (let i = 0; i < 10; i++) {
        ev.push([t, click(c, c.base * 0.55 * pow2(i * 0.11), { gain: 0.55 + i * 0.05 })]);
        t += 0.1 - i * 0.006;
      }
      ev.push([t + 0.05, click(c, c.base, { q: 20, tau: 0.01 })], [t + 0.05, ring(c, c.base, 0.08, 0.3)]);
      ev.push([t + 0.14, click(c, c.base * 1.5, { q: 20, tau: 0.01 })], [t + 0.14, ring(c, c.base * 1.5, 0.14, 0.3)]);
      return mix(ev);
    },
    reboot: (c) => {
      const ev = [];
      let t = 0;
      for (let i = 0; i < 7; i++) {
        ev.push([t, click(c, c.base * 1.3 * pow2(-i * 0.16), { gain: 0.9 - i * 0.05 })]);
        t += 0.04 + i * 0.005;
      }
      t += 0.12;
      for (let i = 0; i < 7; i++) {
        ev.push([t, click(c, c.base * 0.62 * pow2(i * 0.16), { gain: 0.6 + i * 0.05 })]);
        t += 0.07 - i * 0.005;
      }
      ev.push([t, click(c, c.base * 1.4, { q: 20, tau: 0.01 })], [t, ring(c, c.base * 1.4, 0.09, 0.3)]);
      return mix(ev);
    },
    // A ratchet that slows down and falls, then a low knock.
    shutdown: (c) => {
      const ev = [];
      let t = 0;
      for (let i = 0; i < 12; i++) {
        ev.push([t, click(c, c.base * 1.3 * pow2(-i * 0.15), { gain: 0.8 - i * 0.04 })]);
        t += 0.025 + i * 0.009;
      }
      ev.push([t + 0.04, click(c, c.base * 0.3, { q: 3, tau: 0.02, body: 0.9, gain: 0.7 })]);
      return mix(ev);
    },
  },

  soft: {
    base: 880,
    navigate: (c) => soft(c, 3, 0.022, { attack: 0.005 }),
    keypress: (c) => soft(c, 10, 0.011, { attack: 0.004, glide: -1 }),
    option: (c) => mix([[0, soft(c, 5, 0.022)], [0.045, soft(c, 8, 0.026)]]),
    confirm: (c) => mix([[0, soft(c, 3, 0.045)], [0.07, soft(c, 10, 0.06)]]),
    back: (c) => mix([[0, soft(c, 10, 0.045)], [0.07, soft(c, 3, 0.05)]]),
    // A falling minor third, each note bending down into its pitch.
    error: (c) => mix([[0, soft(c, -2, 0.05, { glide: 1.5 })], [0.12, soft(c, -5, 0.065, { glide: 1.5 })]]),
    info_open: (c) => mix(run([3, 7, 10, 15], 0.035, (s, i) => soft(c, s, i === 3 ? 0.055 : 0.04, { gain: 0.7 + i * 0.1 }))),
    info_close: (c) => mix(run([15, 10, 7, 3], 0.035, (s, i) => soft(c, s, i === 3 ? 0.05 : 0.04, { gain: 1 - i * 0.1 }))),
    muos: (c) => mix([...run([3, 7, 10], 0.07, (s) => soft(c, s, 0.07)), [0.21, soft(c, 15, 0.11)], [0.21, soft(c, 22, 0.08, { gain: 0.25 })]]),
    // A chord that opens note by note.
    startup: (c) => mix([
      ...[-2, 5, 10, 14, 17].map((s, i) => [i * 0.11, soft(c, s, 0.17 + i * 0.015, { attack: 0.02, glide: -1, gain: 0.6 + i * 0.08 })]),
      [0.58, soft(c, 22, 0.18, { attack: 0.02, gain: 0.35 })],
    ]),
    reboot: (c) => mix([
      ...run([15, 10, 3], 0.09, (s) => soft(c, s, 0.06)),
      ...run([3, 10, 15], 0.09, (s, i) => soft(c, s, i === 2 ? 0.13 : 0.06)).map(([t, x]) => [t + 0.42, x]),
    ]),
    shutdown: (c) => mix([15, 10, 7, 3, -2].map((s, i) => [i * 0.13, soft(c, s, 0.07 + i * 0.03, { attack: 0.01, gain: 1 - i * 0.12 })])),
  },

  chip: {
    base: 880,
    navigate: (c) => pulse(c, [[7, 1], ...note(c, 3, 2, 0.6, 0.3)]),
    keypress: (c) => mix([[0, lfsr(c, [1, 0.35], 9000)], [0, pulse(c, [[15, 0.3]])]]),
    option: (c) => pulse(c, [[5, 1], ...note(c, 10, 2, 0.8, 0.45)]),
    confirm: (c) => pulse(c, [[3, 1], [7, 1], [10, 1], ...note(c, 15, 5, 1, 0.16)]),
    back: (c) => pulse(c, [[15, 1], [10, 1], [7, 1], ...note(c, 3, 4, 0.9, 0.2)]),
    // Two low buzzes with a little rattle of noise.
    error: (c) => mix([
      [0, pulse(c, [...note(c, -9, 3, 1, 0.1), [null, 0], ...note(c, -9, 5, 1, 0.16)], { duty: 0.5 })],
      [0, lfsr(c, [0.5, 0.4, 0.3, 0, 0.5, 0.4, 0.3, 0.2, 0.1], 2400)],
    ]),
    info_open: (c) => pulse(c, [[3, 0.8], [5, 0.85], [7, 0.9], [10, 0.95], [12, 1], ...note(c, 15, 4, 1, 0.2)]),
    info_close: (c) => pulse(c, [[15, 1], [12, 0.95], [10, 0.9], [7, 0.85], [5, 0.8], ...note(c, 3, 4, 0.8, 0.18)]),
    muos: (c) => pulse(c, [...note(c, 3, 2), ...note(c, 7, 2), ...note(c, 10, 2), ...note(c, 15, 16, 1, 0.055)], { vib: 0.25 }),
    // A four-note fanfare with its echo on a second, thinner voice.
    startup: (c) => {
      const melody = [...note(c, 3, 6, 1, 0.08), ...note(c, 3, 3, 0.9, 0.1), ...note(c, 7, 6, 1, 0.08), ...note(c, 10, 6, 1, 0.08), ...note(c, 15, 30, 1, 0.032)];
      return mix([[0, pulse(c, melody, { vib: 0.2 })], [7 * FRAME, pulse(c, melody.map(([s, v]) => [s, v * 0.35]), { duty: Math.min(0.5, c.duty + 0.2) })]]);
    },
    reboot: (c) => pulse(c, [
      ...[15, 10, 7, 3, -2].flatMap((s) => note(c, s, 3, 1, 0.15)),
      ...Array(6).fill([null, 0]),
      ...[-2, 3, 7, 10].flatMap((s) => note(c, s, 3, 1, 0.15)),
      ...note(c, 15, 14, 1, 0.065),
    ]),
    // The pitch slides down two octaves while the voice fades, then a puff.
    shutdown: (c) => {
      const frames = [];
      for (let i = 0; i < 42; i++) frames.push([15 - (24 * (1 - pow2(-i / 10))) / (1 - pow2(-4.2)), Math.max(0, 1 - (0.022 / c.d) * i)]);
      return mix([[0, pulse(c, frames)], [42 * FRAME - 0.05, lfsr(c, [0.4, 0.3, 0.2, 0.1, 0.05], 3000)]]);
    },
  },

  wood: {
    base: 784,
    navigate: (c) => block(c, 1700, 0.011),
    keypress: (c) => block(c, 2300, 0.006, 0.85),
    option: (c) => mix([[0, block(c, 1500, 0.01)], [0.04, block(c, 1950, 0.011)]]),
    confirm: (c) => mix([[0, marimba(c, 0, 0.06)], [0.075, marimba(c, 7, 0.075)]]),
    back: (c) => mix([[0, marimba(c, 7, 0.06)], [0.075, marimba(c, 0, 0.07)]]),
    // Two low hollow knocks over a quiet low bar.
    error: (c) => mix([[0, block(c, 620, 0.03)], [0.11, block(c, 560, 0.04)], [0.11, marimba(c, -12, 0.08, 0.4)]]),
    info_open: (c) => mix(run([0, 4, 7, 12], 0.04, (s, i) => marimba(c, s, i === 3 ? 0.08 : 0.05, 0.7 + i * 0.1))),
    info_close: (c) => mix(run([12, 7, 4, 0], 0.04, (s, i) => marimba(c, s, i === 3 ? 0.07 : 0.05, 1 - i * 0.1))),
    muos: (c) => mix([...run([0, 4, 7], 0.08, (s) => marimba(c, s, 0.08)), [0.24, marimba(c, 12, 0.12)], [0.24, marimba(c, 16, 0.11, 0.6)]]),
    // A short phrase that lands on a chord.
    startup: (c) => mix([
      [0, marimba(c, 0, 0.12)], [0.15, marimba(c, 7, 0.12)], [0.3, marimba(c, 4, 0.12)], [0.45, marimba(c, 12, 0.14)],
      [0.7, marimba(c, 7, 0.18, 0.7)], [0.7, marimba(c, 12, 0.19, 0.7)], [0.7, marimba(c, 16, 0.19, 0.55)],
    ]),
    reboot: (c) => mix([
      ...run([12, 7, 4, 0], 0.08, (s) => marimba(c, s, 0.07)),
      ...run([0, 4, 7, 12], 0.08, (s, i) => marimba(c, s, i === 3 ? 0.13 : 0.07)).map(([t, x]) => [t + 0.45, x]),
    ]),
    shutdown: (c) => mix([12, 7, 4, 0, -5].map((s, i) => [i * 0.15, marimba(c, s, 0.07 + i * 0.03, 1 - i * 0.1)])),
  },

  glass: {
    base: 1318.5,
    navigate: (c) => glass(c, 0, 0.026),
    keypress: (c) => glass(c, 7, 0.013, { gain: 0.85 }),
    option: (c) => mix([[0, glass(c, 2, 0.026)], [0.04, glass(c, 5, 0.03)]]),
    confirm: (c) => mix([[0, glass(c, 0, 0.06)], [0.07, glass(c, 7, 0.075)]]),
    back: (c) => mix([[0, glass(c, 7, 0.06)], [0.07, glass(c, 0, 0.07)]]),
    // A dull tritone, twice.
    error: (c) => mix([[0, glass(c, -12, 0.07, { dull: 0.7 })], [0, glass(c, -6, 0.07, { dull: 0.7, gain: 0.7 })], [0.13, glass(c, -12, 0.07, { dull: 0.7 })], [0.13, glass(c, -6, 0.07, { dull: 0.7, gain: 0.7 })]]),
    info_open: (c) => mix(run([0, 3, 7, 10], 0.03, (s, i) => glass(c, s, i === 3 ? 0.075 : 0.05, { gain: 0.7 + i * 0.1 }))),
    info_close: (c) => mix(run([10, 7, 3, 0], 0.03, (s, i) => glass(c, s, i === 3 ? 0.07 : 0.05, { gain: 1 - i * 0.1 }))),
    muos: (c) => mix(run([0, 4, 7, 12], 0.06, (s, i) => glass(c, s, i === 3 ? 0.12 : 0.08))),
    // Five bells, one after another, ringing together.
    startup: (c) => mix([-5, 2, 7, 11, 14].map((s, i) => [i * 0.13, glass(c, s, 0.19 + i * 0.01, { gain: 0.65 + i * 0.07 })])),
    reboot: (c) => mix([
      ...run([12, 7, 0], 0.09, (s) => glass(c, s, 0.07)),
      ...run([0, 7, 12], 0.09, (s, i) => glass(c, s, i === 2 ? 0.14 : 0.07)).map(([t, x]) => [t + 0.42, x]),
    ]),
    shutdown: (c) => mix([12, 7, 3, 0, -5].map((s, i) => [i * 0.14, glass(c, s, 0.08 + i * 0.03, { gain: 1 - i * 0.1 })])),
  },

  air: {
    base: 2000,
    navigate: (c) => swish(c, 2200, 2600, 0.045, { q: 1.8 }),
    keypress: (c) => swish(c, 3200, 3400, 0.024, { q: 2, attack: 0.25 }),
    option: (c) => mix([[0, swish(c, 1800, 1900, 0.032, { q: 2 })], [0.045, swish(c, 2600, 2700, 0.032, { q: 2 })]]),
    confirm: (c) => swish(c, 1100, 3000, 0.15, { q: 2.6, attack: 0.55, whistle: 0.05 + 0.1 * c.b }),
    back: (c) => swish(c, 3000, 1100, 0.15, { q: 2.6, attack: 0.25, whistle: 0.04 + 0.08 * c.b }),
    // Two low huffs.
    error: (c) => mix([[0, swish(c, 750, 620, 0.09, { q: 1.3, attack: 0.2 })], [0.12, swish(c, 700, 560, 0.11, { q: 1.3, attack: 0.2 })]]),
    info_open: (c) => swish(c, 900, 3200, 0.24, { q: 3, attack: 0.6, whistle: 0.06 + 0.12 * c.b }),
    info_close: (c) => swish(c, 3200, 900, 0.24, { q: 3, attack: 0.3, whistle: 0.05 + 0.1 * c.b }),
    muos: (c) => mix([[0, swish(c, 1000, 2800, 0.18, { q: 2.6, attack: 0.6 })], [0.16, whistle(c, [1760, 2637], 0.15)]]),
    // A long breath in that ends on a whistled chord.
    startup: (c) => mix([[0, swish(c, 600, 2800, 1, { q: 3, attack: 0.65, whistle: 0.05 + 0.1 * c.b })], [0.75, whistle(c, [1318.5, 1975.5, 2637], 0.22)]]),
    reboot: (c) => mix([[0, swish(c, 2800, 800, 0.42, { q: 2.6, attack: 0.3 })], [0.45, swish(c, 800, 2800, 0.42, { q: 2.6, attack: 0.6, whistle: 0.08 })]]),
    // A long breath out.
    shutdown: (c) => swish(c, 2600, 500, 1.1, { q: 2.2, attack: 0.15, whistle: 0.04 + 0.08 * c.b }),
  },
};
// Air's whistled notes: sines with a slow swell.
function whistle(c, freqs, tau) {
  return mix(freqs.map((f) => [0, partials(c, tame(f * c.p), { parts: [[1, 0.5, 1], [2, 0.04 + 0.08 * c.b, 0.5]], tau, attack: 0.025 })]));
}

// ---------------------------------------------------------------- finishing

// A small room (four damped combs into two all-passes), mono.
function room(x, amount, d) {
  const tail = len((0.12 + 0.4 * amount) * Math.sqrt(d));
  const n = x.length + tail;
  const out = new Float64Array(n);
  const fb = 0.6 + 0.26 * amount;
  const damp = 0.3;
  const combs = [557, 593, 641, 683].map((m) => ({ buf: new Float64Array(m), i: 0, z: 0 }));
  const aps = [225, 173].map((m) => ({ buf: new Float64Array(m), i: 0 }));
  const wet = 0.34 * amount;
  const dry = 1 - 0.2 * amount;
  for (let i = 0; i < n; i++) {
    const v = i < x.length ? x[i] : 0;
    let acc = 0;
    for (const cb of combs) {
      const y = cb.buf[cb.i];
      cb.z = y * (1 - damp) + cb.z * damp;
      cb.buf[cb.i] = v + cb.z * fb;
      cb.i = cb.i + 1 === cb.buf.length ? 0 : cb.i + 1;
      acc += y;
    }
    acc *= 0.25;
    for (const ap of aps) {
      const y = ap.buf[ap.i];
      ap.buf[ap.i] = acc + y * 0.5;
      ap.i = ap.i + 1 === ap.buf.length ? 0 : ap.i + 1;
      acc = y - acc * 0.5;
    }
    out[i] = v * dry + acc * wet;
  }
  return out;
}

// The loudest 50 ms of a sound, as dBFS of its mean square (a window that
// runs past either end counts the silence there).
export function loudness(x, scale = 1) {
  const w = len(LOUD_WINDOW);
  let sum = 0;
  let best = 0;
  const v = (i) => (i >= 0 && i < x.length ? (x[i] * scale) ** 2 : 0);
  for (let i = 0; i < x.length + w; i++) {
    sum += v(i) - v(i - w);
    if (sum > best) best = sum;
  }
  return best > 0 ? 10 * Math.log10(best / w) : -Infinity;
}

function finish(x, s, name) {
  const d = s.length / 100;
  const b = s.bright / 100;
  if (s.space > 0) x = room(x, (s.space / 100) * SLOT_ROOM[name], d);
  // Brightness: the low-pass opens from 2.8 kHz to 8.4 kHz.
  filter(x, biquad('lp', 2800 * pow2(1.585 * b), 0.707));
  // Little below 300 Hz, where a handheld's speaker only rattles: a
  // fourth-order Butterworth high-pass at 280 Hz (which also removes DC).
  filter(x, biquad('hp', 280, 0.5412));
  filter(x, biquad('hp', 280, 1.3066));
  // Trim what is quieter than 40 dB under the peak at the end, and keep to
  // the slot's longest.
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  if (!(peak > 0)) return new Float64Array(len(0.01));
  const floor = peak * dB(-40);
  let end = x.length - 1;
  while (end > 0 && Math.abs(x[end]) < floor) end--;
  const n = Math.min(x.length, end + len(0.008), len(SLOT_MAX[name]));
  x = x.slice(0, n);
  // Loudness to the slot's target, then a look-ahead limiter that keeps
  // every sample under the ceiling.
  const target = LOUD_AT_ZERO + s.level + SLOT_LEVEL[name];
  const g = dB(target - loudness(x));
  for (let i = 0; i < n; i++) x[i] *= g;
  limit(x, dB(CEILING_DB) * 0.995);
  // Raised-cosine fades: 1.5 ms in, 6 ms out (a quarter of the slot's longest
  // when that cut the tail), so the first and last samples are exactly zero.
  const cut = n === len(SLOT_MAX[name]) && end + len(0.008) > n;
  const fin = Math.min(len(0.0015), n >> 2);
  const fout = Math.min(len(cut ? SLOT_MAX[name] / 4 : 0.006), n >> 1);
  for (let i = 0; i < fin; i++) x[i] *= rise(i, fin);
  for (let i = 0; i < fout; i++) x[n - 1 - i] *= rise(i, fout);
  x[0] = 0;
  x[n - 1] = 0;
  return x;
}

function limit(x, ceil) {
  const n = x.length;
  if (!x.some((v) => Math.abs(v) > ceil)) return;
  const w = len(0.002);
  const need = new Float64Array(n);
  for (let i = 0; i < n; i++) need[i] = Math.abs(x[i]) > ceil ? ceil / Math.abs(x[i]) : 1;
  // The smallest gain needed within 2 ms either side, then a 2 ms average:
  // never above what each sample needs, and no sudden steps.
  const low = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let m = 1;
    for (let j = Math.max(0, i - w); j <= Math.min(n - 1, i + w); j++) if (need[j] < m) m = need[j];
    low[i] = m;
  }
  let sum = 0;
  const half = w >> 1;
  for (let i = 0; i < n + half; i++) {
    if (i < n) sum += low[i];
    if (i - w >= 0) sum -= low[i - w];
    const at = i - half;
    if (at >= 0 && at < n) {
      const count = Math.min(i, n - 1) - Math.max(0, i - w + 1) + 1;
      x[at] *= sum / count;
    }
  }
  for (let i = 0; i < n; i++) if (Math.abs(x[i]) > ceil) x[i] = x[i] > 0 ? ceil : -ceil;
}

// ---------------------------------------------------------------- the sounds

// One built-in sound: Int16Array of mono samples at SFX_RATE.
export function renderSound(name, settings) {
  if (!SOUND_NAMES.includes(name)) throw new Error(`no sound ${name}`);
  const s = soundSettings(settings);
  const set = SETS[s.set];
  const b = s.bright / 100;
  const c = {
    base: set.base,
    p: semis(s.pitch),
    d: s.length / 100,
    b,
    duty: 0.5 - 0.375 * b,
    rnd: noise(seedOf(`${s.set}/${name}`)),
  };
  const x = finish(set[name](c), s, name);
  const out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Math.max(-32767, Math.min(32767, Math.round(x[i] * 32767)));
  return out;
}

// A canonical WAV of 16-bit mono samples (the form wav.js rebuilds into).
export function wavBytes(samples, rate = SFX_RATE) {
  const out = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(out.buffer);
  const put = (o, text) => {
    for (let k = 0; k < 4; k++) out[o + k] = text.charCodeAt(k);
  };
  put(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  put(8, 'WAVE');
  put(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  put(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, samples[i], true);
  return out;
}

export function soundWav(name, settings) {
  return wavBytes(renderSound(name, settings));
}

// Facts about rendered samples: seconds, peak and loudness in dBFS, the DC
// offset (mean, as a fraction of full scale), the first and last samples.
export function soundFacts(samples, rate = SFX_RATE) {
  let peak = 0;
  let sum = 0;
  const x = new Float64Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    x[i] = samples[i] / 32767;
    peak = Math.max(peak, Math.abs(x[i]));
    sum += x[i];
  }
  return {
    seconds: samples.length / rate,
    peak: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
    loud: loudness(x),
    dc: samples.length ? sum / samples.length : 0,
    first: samples[0],
    last: samples[samples.length - 1],
  };
}
