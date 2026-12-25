#!/usr/bin/env node
// Renders the built-in sounds (web/sfx.js) of every set and every bundled
// variant to WAV files, with a picture of each (waveform over spectrogram)
// and a page of their lengths, levels and spectra, to look at what a set
// will sound like before listening to it.
//
//   node tools/sounds.mjs --out DIR
//
// The measures are also what tests/sounds.test.mjs holds the sets to.

import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { renderSound, soundWav, soundFacts, SOUND_SETS, SFX_RATE, soundSettings, TUNE_IDS, SET_TUNE } from '../web/sfx.js';
import { SOUNDS, SOUND_NAMES } from '../web/wav.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------- spectra

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const step = (-2 * Math.PI) / size;
    for (let i = 0; i < n; i += size) {
      for (let k = 0; k < size / 2; k++) {
        const wr = Math.cos(step * k);
        const wi = Math.sin(step * k);
        const a = i + k;
        const b = a + size / 2;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

// Power per bin of Hann-windowed frames of `size` samples every `hop`:
// [frames][size / 2] and the bin width in Hz.
export function stft(samples, { size = 512, hop = 128, rate = SFX_RATE } = {}) {
  const x = Float64Array.from(samples, (v) => v / 32767);
  const frames = [];
  for (let at = -size / 2; at < x.length; at += hop) {
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      const j = at + i;
      re[i] = j >= 0 && j < x.length ? x[j] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size)) : 0;
    }
    fft(re, im);
    const p = new Float64Array(size / 2);
    for (let k = 0; k < size / 2; k++) p[k] = re[k] * re[k] + im[k] * im[k];
    frames.push(p);
  }
  return { frames, bin: rate / size };
}

// Share of the energy below and above frequencies, the spectral centroid of
// the whole and of each half (by time), in Hz.
export function spectralFacts(samples, rate = SFX_RATE) {
  const { frames, bin } = stft(samples, { rate });
  const band = (lo, hi, list = frames) => {
    let e = 0;
    for (const p of list) for (let k = 0; k < p.length; k++) if (k * bin >= lo && k * bin < hi) e += p[k];
    return e;
  };
  const total = band(0, Infinity) || 1;
  const centroid = (list) => {
    let w = 0, s = 0;
    for (const p of list) for (let k = 0; k < p.length; k++) {
      w += p[k];
      s += p[k] * k * bin;
    }
    return w ? s / w : 0;
  };
  // Halves by energy, so a long quiet tail does not count as the second half.
  const energy = frames.map((p) => p.reduce((a, b) => a + b, 0));
  let acc = 0;
  let mid = 0;
  for (; mid < frames.length && acc < total / 2; mid++) acc += energy[mid];
  return {
    below300: band(0, 300) / total,
    above7k: band(7000, Infinity) / total,
    above4k: band(4000, Infinity) / total,
    centroid: centroid(frames),
    first: centroid(frames.slice(0, Math.max(1, mid))),
    second: centroid(frames.slice(Math.max(1, mid))),
  };
}

// The stated speaker model of the audibility test, independent of the
// page's own loudness measure (web/sfx.js speakerLoudness, biquads in time):
// here in frequency, with A-weighting on top. A handheld's micro-speaker:
// a second-order high-pass at 800 Hz (Q 0.9) and a second-order low-pass at
// 7 kHz (Q 0.707). Returns the A-weighted level of the loudest 100 ms
// through the speaker (dBFS), and the share of the energy between 500 Hz
// and 6 kHz, the band such a speaker reproduces.
export const SPEAKER_MODEL = { hp: 800, hpQ: 0.9, lp: 7000, lpQ: 0.707, window: 0.1, band: [500, 6000] };
function aWeight(f) {
  if (f <= 0) return 0;
  const f2 = f * f;
  const ra = (12194 ** 2 * f2 * f2) / ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2));
  return (ra / 0.7943282347242815) ** 2;
}
function speakerGain(f) {
  const { hp, hpQ, lp, lpQ } = SPEAKER_MODEL;
  const h = f / hp;
  const l = f / lp;
  return (h ** 4 / ((1 - h * h) ** 2 + (h / hpQ) ** 2)) * (1 / ((1 - l * l) ** 2 + (l / lpQ) ** 2));
}
export function speakerFacts(samples, rate = SFX_RATE) {
  const x = Float64Array.from(samples, (v) => v / 32767);
  let size = 2;
  while (size < x.length * 2 + 2) size *= 2;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  re.set(x);
  fft(re, im);
  let total = 0;
  let band = 0;
  for (let k = 0; k <= size / 2; k++) {
    const f = (k * rate) / size;
    const e = re[k] * re[k] + im[k] * im[k];
    total += e;
    if (f >= SPEAKER_MODEL.band[0] && f < SPEAKER_MODEL.band[1]) band += e;
  }
  for (let k = 0; k < size; k++) {
    const f = (Math.min(k, size - k) * rate) / size;
    const g = Math.sqrt(aWeight(f) * speakerGain(f));
    re[k] *= g;
    im[k] *= -g;
  }
  fft(re, im);
  const w = Math.max(1, Math.round(SPEAKER_MODEL.window * rate));
  let sum = 0;
  let best = 0;
  for (let i = 0; i < x.length + w; i++) {
    const v = (j) => (j >= 0 && j < x.length ? re[j] / size : 0);
    sum += v(i) ** 2 - v(i - w) ** 2;
    best = Math.max(best, sum);
  }
  return { level: best > 0 ? 10 * Math.log10(best / w) : -Infinity, inBand: total ? band / total : 0 };
}

// ---------------------------------------------------------------- pictures

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}
function png(w, h, rgb) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Waveform (top, on a two-second time scale shared by every picture so
// lengths compare) over a spectrogram up to 11 kHz with lines at 300 Hz and
// 7 kHz.
const PW = 480, WAVE_H = 70, SPEC_H = 110, SECONDS = 2;
function picture(samples) {
  const h = WAVE_H + SPEC_H;
  const img = Buffer.alloc(PW * h * 3, 0);
  const set = (x, y, [r, g, b]) => {
    if (x < 0 || y < 0 || x >= PW || y >= h) return;
    const o = (y * PW + x) * 3;
    img[o] = r;
    img[o + 1] = g;
    img[o + 2] = b;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < PW; x++) set(x, y, y < WAVE_H ? [250, 248, 243] : [18, 18, 24]);
  const per = (SECONDS * SFX_RATE) / PW;
  for (let x = 0; x < PW; x++) {
    let lo = 0, hi = 0;
    for (let i = Math.floor(x * per); i < Math.floor((x + 1) * per) && i < samples.length; i++) {
      lo = Math.min(lo, samples[i]);
      hi = Math.max(hi, samples[i]);
    }
    const mid = WAVE_H / 2;
    for (let y = Math.round(mid - (hi / 32767) * mid); y <= Math.round(mid - (lo / 32767) * mid); y++) set(x, y, [40, 70, 160]);
    set(x, mid, [200, 196, 186]);
  }
  // -1 dBFS ceiling lines.
  for (let x = 0; x < PW; x += 3) {
    set(x, Math.round(WAVE_H / 2 - 0.891 * (WAVE_H / 2)), [210, 60, 50]);
    set(x, Math.round(WAVE_H / 2 + 0.891 * (WAVE_H / 2)), [210, 60, 50]);
  }
  const { frames, bin } = stft(samples, { size: 512, hop: Math.round(per) });
  for (let x = 0; x < PW && x < frames.length; x++) {
    const p = frames[x];
    for (let y = 0; y < SPEC_H; y++) {
      const f = ((SPEC_H - 1 - y) / (SPEC_H - 1)) * (SFX_RATE / 2);
      const k = Math.min(p.length - 1, Math.round(f / bin));
      const db = 10 * Math.log10(p[k] + 1e-12);
      const t = Math.max(0, Math.min(1, (db + 90) / 80));
      set(x, WAVE_H + y, [Math.round(255 * Math.min(1, t * 1.6)), Math.round(255 * Math.max(0, t * 1.4 - 0.4)), Math.round(255 * Math.max(0, t * 2 - 1.3) + 40 * (1 - t))]);
    }
  }
  for (const f of [300, 7000]) {
    const y = WAVE_H + Math.round(SPEC_H - 1 - (f / (SFX_RATE / 2)) * (SPEC_H - 1));
    for (let x = 0; x < PW; x += 4) set(x, y, [120, 200, 120]);
  }
  return png(PW, h, img);
}

// ---------------------------------------------------------------- page

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const f1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : '−∞');

export async function variantSounds() {
  const files = JSON.parse(await readFile(join(repo, 'web', 'variants', 'index.json'), 'utf8'));
  const out = [];
  for (const file of files) {
    const t = JSON.parse(await readFile(join(repo, 'web', 'variants', file), 'utf8'));
    if (t.sound && t.sound.set && t.sound.set !== 'none') out.push({ id: file.replace(/\.json$/, ''), name: t.name, settings: soundSettings(t.sound) });
  }
  return out;
}

async function run(outDir) {
  const groups = [
    ...SOUND_SETS.map(([id, name, note]) => ({ dir: `sets/${id}`, title: `${name} (set, default controls)`, note, settings: { set: id } })),
    ...(await variantSounds()).map((v) => ({ dir: `variants/${v.id}`, title: `${v.name} (variant)`, note: Object.entries(v.settings).map(([k, x]) => `${k} ${x}`).join(', '), settings: v.settings })),
  ];
  let html = `<!doctype html><meta charset="utf-8"><title>musth built-in sounds</title><style>
body{font:14px/1.4 system-ui,sans-serif;margin:24px;background:#f6f4ef;color:#222}h2{margin-top:40px}
table{border-collapse:collapse;margin:8px 0 16px}td,th{padding:3px 8px;border-bottom:1px solid #ddd;text-align:right;vertical-align:middle}td:first-child,th:first-child{text-align:left}
img{display:block;image-rendering:pixelated}.note{color:#666}nav a{margin-right:10px}
</style><h1>musth built-in sounds</h1>
<p>Each picture: the waveform on a two-second scale (red dots: the −1 dBFS ceiling) over a spectrogram from 0 to 11 kHz (green dots at 300 Hz and 7 kHz). Loudness is the loudest 50 ms as a handheld speaker plays it (web/sfx.js speakerLoudness), in dBFS. Rate ${SFX_RATE} Hz, mono, 16-bit; the WAVs are next to this page.</p><nav>`;
  html += groups.map((g) => `<a href="#${esc(g.dir)}">${esc(g.title.split(' (')[0])}</a>`).join('') + '</nav>';
  for (const g of groups) {
    await mkdir(join(outDir, g.dir), { recursive: true });
    let bytes = 0;
    let rows = '';
    for (const [name, title, when] of SOUNDS) {
      const s = renderSound(name, g.settings);
      const wav = soundWav(name, g.settings);
      bytes += wav.length;
      await writeFile(join(outDir, g.dir, `${name}.wav`), wav);
      await writeFile(join(outDir, g.dir, `${name}.png`), picture(s));
      const f = soundFacts(s);
      const sp = spectralFacts(s);
      rows += `<tr><td><b>${esc(title)}</b><br><span class="note">${esc(name)}.wav</span></td><td><img src="${esc(g.dir)}/${name}.png" width="${PW}" height="${WAVE_H + SPEC_H}" alt="${esc(name)}" title="${esc(when)}"></td>`
        + `<td>${f.seconds.toFixed(3)} s</td><td>${f1(f.loud)}</td><td>${f1(f.peak)}</td><td>${(sp.below300 * 100).toFixed(2)} %</td><td>${(sp.above7k * 100).toFixed(2)} %</td><td>${Math.round(sp.first)} → ${Math.round(sp.second)}</td><td>${(wav.length / 1024).toFixed(1)} KB</td></tr>`;
    }
    html += `<h2 id="${esc(g.dir)}">${esc(g.title)}</h2><p class="note">${esc(g.note)} · ${(bytes / 1024).toFixed(0)} KB for all twelve</p>`
      + `<table><tr><th>Sound</th><th>Picture</th><th>Length</th><th>Loudness</th><th>Peak</th><th>&lt; 300 Hz</th><th>&gt; 7 kHz</th><th>Centroid, Hz (first → second half)</th><th>File</th></tr>${rows}</table>`;
    console.log(`${g.dir}: ${(bytes / 1024).toFixed(0)} KB`);
  }
  await writeFile(join(outDir, 'index.html'), html);
}

// The settings every checksum is taken with: each set with the default
// controls, each set at the far ends of every control, each variant, and
// each set playing every tune that is not its own.
export async function sumCases() {
  const cases = {};
  for (const [id] of SOUND_SETS) {
    cases[`${id}`] = { set: id };
    cases[`${id}-far`] = { set: id, level: 0, pitch: 12, length: 200, bright: 100, space: 100 };
    cases[`${id}-near`] = { set: id, level: -18, pitch: -12, length: 50, bright: 0, space: 0 };
  }
  for (const v of await variantSounds()) cases[v.id] = v.settings;
  // Every set with every other set's tune, at the default controls.
  for (const [id] of SOUND_SETS) for (const tune of TUNE_IDS) if (tune !== SET_TUNE[id]) cases[`${id}~${tune}`] = { set: id, tune };
  return cases;
}
// SHA-256 of every WAV: { case: { name: hex } }.
export async function soundSums() {
  const { createHash } = await import('node:crypto');
  const out = {};
  for (const [key, settings] of Object.entries(await sumCases())) {
    out[key] = {};
    for (const n of SOUND_NAMES) out[key][n] = createHash('sha256').update(soundWav(n, settings)).digest('hex');
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--out');
  const sums = process.argv.indexOf('--sums');
  if (sums > 0 && process.argv[sums + 1]) {
    const doc = { comment: 'SHA-256 of every built-in sound (web/sfx.js) for the settings in tools/sounds.mjs sumCases: the same in Node and in the browser. Written by node tools/sounds.mjs --sums tests/vectors/sound-sums.json after a deliberate change to a sound.', sums: await soundSums() };
    await writeFile(resolve(process.argv[sums + 1]), JSON.stringify(doc, null, 1) + '\n');
  } else if (at < 0 || !process.argv[at + 1]) {
    console.error('usage: node tools/sounds.mjs --out DIR | --sums FILE');
    process.exit(2);
  } else await run(resolve(process.argv[at + 1]));
}
