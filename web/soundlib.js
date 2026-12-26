// Theme sounds on the page: the sound library (the sibling of the icon
// library), the summary row of the theme's Sounds section, and playing what
// the console would play while the preview is used. The sounds are made by
// sfx.js; playback is Web Audio, started only from a key press or a click.

import { state, el, track, commit, toast, fail, pickFiles, emit, col, ROW_KINDS, noteMark, iconLabel, dataUrlBytes, bytesBase64, setScreen, setOverlay, moveFocus } from './ui.js';
import { copy, soundCheck, soundState } from './scheme.js';
import { SOUNDS, wavSummary } from './wav.js';
import { renderSound, soundSettings, SFX_RATE } from './sfx.js';
import { SOUND_GROUPS, SOUND_WHEN, consoleRule, overlaySound, arrowSteps } from './sound-rules.js';
import { previewGrid } from './render.js';
import { settingIcon } from './defs.js';

const TITLE = Object.fromEntries(SOUNDS.map(([n, title]) => [n, title]));
export const hooks = { openLibrary: () => {} };

// ---------------------------------------------------------------- samples

// { channels: [Float32Array, ...], rate, seconds } of what the console gets
// for a sound of theme `t`, or null when it gets nothing.
const cache = new Map();
function remember(key, make) {
  if (cache.has(key)) return cache.get(key);
  const v = make();
  while (cache.size >= 48) cache.delete(cache.keys().next().value);
  cache.set(key, v);
  return v;
}
export function soundSamples(t, name) {
  const st = soundState(t, name);
  if (st === 'silent') return null;
  if (st === 'own') {
    const url = t.sounds[name];
    return remember(url, () => {
      // Stored WAVs are the canonical form wav.js rebuilds: 44 bytes of
      // header, 16-bit PCM.
      const b = dataUrlBytes(url);
      const v = new DataView(b.buffer);
      const ch = v.getUint16(22, true);
      const rate = v.getUint32(24, true);
      const frames = Math.floor(v.getUint32(40, true) / (2 * ch));
      const channels = Array.from({ length: ch }, () => new Float32Array(frames));
      for (let i = 0; i < frames; i++) for (let c = 0; c < ch; c++) channels[c][i] = v.getInt16(44 + (i * ch + c) * 2, true) / 32768;
      return { channels, rate, seconds: frames / rate };
    });
  }
  const s = soundSettings(t.sound);
  return remember(`${JSON.stringify(s)}|${name}`, () => {
    const x = renderSound(name, s);
    const f = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) f[i] = x[i] / 32768;
    return { channels: [f], rate: SFX_RATE, seconds: x.length / SFX_RATE };
  });
}

// ---------------------------------------------------------------- playing

let ac = null;
const live = [];
// Play a sound of the current theme. The audio context is made on the first
// call, which always comes from a key press or a click (browsers start
// audio only after one).
let blockedSaid = false;
export function play(name, t = state.theme) {
  const s = soundSamples(t, name);
  if (!s) return false;
  try {
    if (!ac) ac = new AudioContext();
    // A context the browser holds back is asked to start; what was asked
    // meanwhile is dropped rather than queued, so nothing bursts out later.
    if (ac.state !== 'running') {
      const asked = performance.now();
      ac.resume().then(() => {
        if (ac.state === 'running' && performance.now() - asked < 150) start(s);
      }, () => {});
      setTimeout(() => {
        if (ac.state !== 'running' && !blockedSaid) {
          blockedSaid = true;
          toast('The browser has not allowed this page to play sound yet; press a key or click in the page, or check the site\'s sound setting.', true);
        }
      }, 400);
      return false;
    }
    start(s);
  } catch (e) {
    fail(e);
    return false;
  }
  return true;
}
function start(s) {
  {
    const buf = ac.createBuffer(s.channels.length, s.channels[0].length, s.rate);
    s.channels.forEach((c, i) => buf.copyToChannel(c, i));
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(ac.destination);
    src.start();
    live.push(src);
    src.addEventListener('ended', () => live.splice(live.indexOf(src) >>> 0, 1));
    while (live.length > 8) live.shift().stop();
  }
}
export function stopAll() {
  for (const s of live.splice(0)) s.stop();
}

// What the console would play, when the preview's sound is on.
function cue(name) {
  if (name && state.preview.sound && state.theme.sound.on) play(name);
}

// A console button pressed in the preview (sound-rules.js): plays its sound
// and goes where the console goes. Arrows only sound; the page moves the
// focus itself.
// What the preview keeps of the console's state for the sounds: which
// button a confirm dialogue has focused (No when it opens), and the
// passcode digits changed since the passcode screen opened.
const held = { overlay: 'none', dialogYes: false, screen: '', cursor: 0, digits: [0, 0, 0, 0, 0, 0] };
function context() {
  if (state.overlay !== held.overlay) {
    held.overlay = state.overlay;
    held.dialogYes = false;
  }
  if (state.screen !== held.screen) {
    held.screen = state.screen;
    held.cursor = 0;
    held.digits = [0, 0, 0, 0, 0, 0];
  }
  const t = state.theme;
  return { screen: state.screen, overlay: state.overlay, focus: state.focus[state.screen] || 0, layout: t.launcher.layout, nav: t.menu.nav, grid: previewGrid(t, state.screen, state.preview.contentGames), dialogYes: held.dialogYes, codeChanged: held.digits.some((d) => d % 10 !== 0) };
}
export function press(button) {
  const r = consoleRule(button, context());
  cue(r.sound);
  if (r.dialogYes !== undefined) held.dialogYes = r.dialogYes;
  if (r.cursor) held.cursor = (held.cursor + r.cursor + 6) % 6;
  if (r.digit) held.digits[held.cursor] += r.digit;
  if (r.screen) setScreen(r.screen);
  if (r.overlay) setOverlay(r.overlay);
  if (r.focus === 0 && state.focus[state.screen]) moveFocus(-state.focus[state.screen]);
  return r;
}
// Whether an arrow moves the focus of the screen under the preview, as the
// console's would (the page moves it only then).
export function arrowMoves(key) {
  const button = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[key];
  return Boolean(button) && ['none', 'message', 'volume', 'brightness'].includes(state.overlay) && arrowSteps(button, context());
}
// A window shown or hidden from the page.
export function overlayChanged(from, to) {
  cue(overlaySound(from, to));
}

// The preview's sound switch, for the bar above the preview.
export function previewSoundButton() {
  const b = el('button', 'mini sound-toggle');
  b.type = 'button';
  b.addEventListener('click', () => {
    state.preview.sound = !state.preview.sound;
    if (!state.preview.sound) stopAll();
    emit('preview');
    sync();
  });
  const sync = () => {
    const on = state.preview.sound;
    b.textContent = on ? 'Sound on' : 'Sound off';
    b.setAttribute('aria-pressed', String(on));
    b.title = on
      ? 'The preview plays the theme\'s sounds as the console would: arrows, Enter (A), Backspace (B), M (Menu), and windows from Over the screen. Click to mute.'
      : 'The preview is muted. Click to hear the theme\'s sounds as you use the preview keys.';
  };
  return track(b, sync);
}

// ---------------------------------------------------------------- choosing

function change(fn) {
  const next = copy(state.theme);
  fn(next);
  commit(next);
}
export function useBuiltIn(name) {
  change((t) => {
    delete t.sounds[name];
    t.sound.silent = t.sound.silent.filter((n) => n !== name);
  });
}
export function useSilent(name) {
  change((t) => {
    delete t.sounds[name];
    if (!t.sound.silent.includes(name)) t.sound.silent.push(name);
  });
}
export async function chooseSound(name) {
  const [file] = await pickFiles('audio/wav,audio/x-wav,.wav');
  if (!file) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const r = soundCheck(`data:audio/wav;base64,${bytesBase64(bytes)}`);
    if (r instanceof Error) throw new Error(`${file.name} cannot be used: ${r.message}.`);
    change((t) => {
      t.sounds[name] = r.url;
      t.sound.silent = t.sound.silent.filter((n) => n !== name);
    });
    toast(`${TITLE[name]}: ${file.name} (${wavSummary(r.info)}; rebuilt as 16-bit PCM).`);
  } catch (e) {
    fail(e);
  }
}

// ---------------------------------------------------------------- waveforms

// A small waveform in the theme's colours, as the icon tiles are drawn.
function drawWave(canvas, s, t) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 168;
  const h = canvas.clientHeight || 36;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = col(t, 'screen.background');
  ctx.fillRect(0, 0, w, h);
  const ink = col(t, 'listIcon.normal');
  if (!s) {
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.45;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(6, h / 2 + 0.5);
    ctx.lineTo(w - 6, h / 2 + 0.5);
    ctx.stroke();
    ctx.globalAlpha = 1;
    return;
  }
  // The sound across the width (a quarter second at least, so a click stays
  // a click); its length is written beside it.
  const x = s.channels[0];
  const per = (Math.max(0.25, s.seconds) * s.rate) / w;
  ctx.fillStyle = ink;
  for (let px = 0; px < w; px++) {
    let hi = 0;
    for (let i = Math.floor(px * per); i < Math.floor((px + 1) * per) && i < x.length; i++) hi = Math.max(hi, Math.abs(x[i]));
    if (Math.floor(px * per) >= x.length) break;
    const a = Math.max(0.5, Math.min(1, hi / 0.6) * (h / 2 - 2));
    ctx.fillRect(px, h / 2 - a, 1, a * 2);
  }
}

// ---------------------------------------------------------------- the library

const STATE_WORD = { builtin: 'built-in', own: 'your file', silent: 'silent' };

// All twelve sounds, grouped by when the console plays them: each says when
// it sounds, shows its waveform and length, plays, and is the set's, your
// own file or silent. Click a row to replace the sound with a WAV.
export function soundLibrary() {
  const wrap = el('div', 'library sound-library');
  const head = el('div', 'library-head');
  const filter = el('input');
  filter.type = 'search';
  filter.placeholder = 'Filter sounds by name or when they play';
  filter.setAttribute('aria-label', 'Filter sounds');
  const count = el('span', 'dim');
  const all = el('button', 'mini', 'Play all');
  all.type = 'button';
  head.append(filter, count, all);
  const off = el('div', 'ctl-warn');
  const offText = el('span');
  const turnOn = el('button', 'mini', 'Turn sounds on');
  turnOn.type = 'button';
  turnOn.addEventListener('click', () => change((t) => (t.sound.on = true)));
  off.append(offText, turnOn);
  const body = el('div', 'library-body');
  wrap.append(head, off, body, el('p', 'dim', 'Click a sound to replace it with a WAV of your own. Built-in sounds are made by musth from the set and the controls in the theme\'s Sounds section; the console plays a theme\'s sounds only when its Navigation Sound (Configuration › Customisation) is set to Theme.'));
  const rows = [];
  for (const [group, names] of SOUND_GROUPS) {
    const sec = el('section', 'lib-group');
    sec.append(el('h4', '', group));
    const list = el('div', 'snd-list');
    for (const name of names) {
      const row = el('div', 'snd-row');
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      const playB = el('button', 'icon-btn snd-play', '▶');
      playB.type = 'button';
      playB.setAttribute('aria-label', `Play ${TITLE[name].toLowerCase()}`);
      const wave = el('canvas', 'snd-wave');
      const text = el('div', 'snd-text');
      const titleLine = el('span', 'snd-name', TITLE[name]);
      titleLine.append(el('span', 'snd-file', `${name}.wav`));
      text.append(titleLine, el('span', 'snd-when', SOUND_WHEN[name]));
      const len = el('span', 'snd-len');
      const seg = el('div', 'seg snd-choice');
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', `${TITLE[name]}: what the console gets`);
      const bBuilt = el('button', '', 'Built-in');
      const bOwn = el('button', '', 'Your file…');
      const bSilent = el('button', '', 'Silent');
      for (const b of [bBuilt, bOwn, bSilent]) {
        b.type = 'button';
        seg.append(b);
      }
      row.append(playB, wave, text, len, seg);
      playB.addEventListener('click', () => play(name));
      bBuilt.addEventListener('click', () => useBuiltIn(name));
      bOwn.addEventListener('click', () => chooseSound(name));
      bSilent.addEventListener('click', () => useSilent(name));
      row.addEventListener('click', (e) => {
        if (!e.target.closest('button')) chooseSound(name);
      });
      row.addEventListener('keydown', (e) => {
        if (e.target !== row) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          chooseSound(name);
        } else if (e.key === ' ') {
          e.preventDefault();
          play(name);
        }
      });
      list.append(row);
      rows.push({ name, row, wave, len, playB, bBuilt, bOwn, bSilent, sec, text: `${name} ${TITLE[name]} ${SOUND_WHEN[name]} ${group}`.toLowerCase() });
    }
    sec.append(list);
    body.append(sec);
  }
  const apply = () => {
    const q = filter.value.trim().toLowerCase();
    const vis = new Set();
    let n = 0;
    for (const r of rows) {
      const ok = !q || r.text.includes(q);
      r.row.hidden = !ok;
      if (ok) {
        n++;
        vis.add(r.sec);
      }
    }
    for (const r of rows) r.sec.hidden = !vis.has(r.sec);
    count.textContent = `${n} of ${rows.length} sounds`;
  };
  filter.addEventListener('input', apply);
  apply();
  // Play all: the visible sounds one after another; again to stop.
  let playing = 0;
  all.addEventListener('click', () => {
    if (playing) {
      clearTimeout(playing);
      playing = 0;
      stopAll();
      all.textContent = 'Play all';
      return;
    }
    const queue = rows.filter((r) => !r.row.hidden).map((r) => r.name);
    const next = () => {
      const name = queue.shift();
      if (!name) {
        playing = 0;
        all.textContent = 'Play all';
        return;
      }
      const s = soundSamples(state.theme, name);
      if (s) play(name);
      playing = setTimeout(next, s ? Math.round(s.seconds * 1000) + 350 : 0);
    };
    all.textContent = 'Stop';
    next();
  });
  let sig = '';
  let timer = 0;
  // Rendering twelve sounds takes a moment: while a slider moves, the
  // waveforms and lengths follow when it rests.
  const redraw = () => {
    timer = 0;
    if (!wrap.isConnected) return;
    for (const r of rows) {
      const s = soundSamples(state.theme, r.name);
      r.len.textContent = s ? `${s.seconds.toFixed(2)} s` : '—';
      drawWave(r.wave, s, state.theme);
    }
  };
  return track(wrap, () => {
    const t = state.theme;
    off.hidden = t.sound.on;
    offText.textContent = 'Sounds are off: the theme has no sounds and the archive no sound folder. ';
    const now = JSON.stringify([t.sound, Object.keys(t.sounds).map((k) => k + t.sounds[k].length), col(t, 'screen.background'), col(t, 'listIcon.normal')]);
    const none = t.sound.set === 'none';
    for (const r of rows) {
      const st = soundState(t, r.name);
      r.playB.disabled = st === 'silent';
      r.bBuilt.setAttribute('aria-pressed', String(st === 'builtin'));
      r.bOwn.setAttribute('aria-pressed', String(st === 'own'));
      r.bSilent.setAttribute('aria-pressed', String(st === 'silent' && !none));
      r.bBuilt.disabled = none;
      r.bBuilt.title = none ? 'Choose a built-in set first (the theme\'s Sounds section)' : 'The set\'s sound, made by musth';
      const own = st === 'own' ? soundCheck(t.sounds[r.name]) : null;
      r.bOwn.title = own && !(own instanceof Error) ? `Your file: ${wavSummary(own.info)}. Click to choose another.` : 'Choose a WAV of your own';
      r.row.classList.toggle('replaced', st === 'own');
      r.row.classList.toggle('silent', st === 'silent');
      r.row.classList.toggle('muted', !t.sound.on);
      const word = st === 'silent' && none ? 'silent (no built-in set)' : STATE_WORD[st];
      r.row.title = `${TITLE[r.name]}: ${word}. Written as sound/${r.name}.wav${st === 'silent' ? ' (left out: nothing plays)' : ''}. Click to replace with a WAV, Space to play.`;
      r.row.setAttribute('aria-label', `${TITLE[r.name]}, ${word}. Enter replaces it with a WAV, Space plays it.`);
    }
    if (now === sig) return;
    sig = now;
    // After layout, so the canvases have their size.
    clearTimeout(timer);
    timer = setTimeout(redraw, 120);
  });
}

// ---------------------------------------------------------------- the Sounds section

// The theme's Sounds section ends with how many sounds are the set's, yours
// or silent, the way to the library, and the console setting they need.
ROW_KINDS.soundSummary = (spec) => {
  const [, , text, , when, note] = spec;
  const wrap = el('div', 'ctl-block');
  const row = el('div', 'ctl');
  const lab = iconLabel(el('span', 'ctl-label', text), settingIcon(spec[0]));
  if (note) lab.append(noteMark(note));
  const info = el('span', 'sound-info');
  const box = el('div', 'ctl-input sound-actions');
  const lib = el('button', 'mini', 'Sound library (6)');
  lib.type = 'button';
  lib.addEventListener('click', () => hooks.openLibrary());
  const reset = el('button', 'mini', 'Use all built-in');
  reset.type = 'button';
  reset.addEventListener('click', () => change((t) => {
    t.sounds = {};
    t.sound.silent = [];
  }));
  box.append(lib, reset);
  row.append(lab, info);
  const empty = el('div', 'ctl-warn', 'No sound is written: choose a built-in set or add your own files in the sound library.');
  const setting = el('div', 'ctl-note', 'The console plays a theme\'s sounds only when its Navigation Sound (Configuration › Customisation) is set to Theme; a new console has it disabled.');
  wrap.append(row, box, empty, setting);
  return track(wrap, () => {
    const t = state.theme;
    const n = { builtin: 0, own: 0, silent: 0 };
    for (const [name] of SOUNDS) n[soundState(t, name)]++;
    info.textContent = [n.builtin && `${n.builtin} built-in`, n.own && `${n.own} yours`, n.silent && `${n.silent} silent`].filter(Boolean).join(', ');
    reset.disabled = t.sound.set === 'none' || (!n.own && !t.sound.silent.length);
    reset.title = t.sound.set === 'none' ? 'Choose a built-in set first' : 'Put every sound back to the set\'s';
    empty.hidden = !t.sound.on || n.builtin + n.own > 0;
  }, when);
};

