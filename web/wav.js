// Theme sounds: the names the 2606.0 frontend loads and a check of the WAV
// header. common/platform/audio.c loads <theme>/sound/<name>.wav with
// SDL_mixer's Mix_LoadWAV when the console's Navigation Sound is "Theme"
// (settings/general/sound = 2), and converts each to its own output format
// (44100 Hz, stereo, 32-bit float), so any plain PCM rate plays. Reboot and
// shutdown are played with play_sound_wait, which gives up after 5 seconds.

export const SOUNDS = [
  ['navigate', 'Navigate', 'Moving through a list or menu.'],
  ['confirm', 'Confirm', 'Choosing an item (A).'],
  ['back', 'Back', 'Going back (B).'],
  ['option', 'Option', 'Changing a setting\'s value.'],
  ['error', 'Error', 'Something that cannot be done.'],
  ['info_open', 'Help opens', 'Opening the help window or a notice.'],
  ['info_close', 'Help closes', 'Closing a preview or help.'],
  ['keypress', 'Key press', 'Entering values, such as the clock or a network profile.'],
  ['muos', 'Done', 'A finished action: a correct passcode, a removed screenshot, an installed archive.'],
  ['startup', 'Start-up', 'When the main menu first appears after boot.'],
  ['reboot', 'Reboot', 'Before the console restarts; it waits for the sound, 5 seconds at most.'],
  ['shutdown', 'Shutdown', 'Before the console switches off; it waits for the sound, 5 seconds at most.'],
];
export const SOUND_NAMES = SOUNDS.map(([n]) => n);

export const MAX_SOUND_BYTES = 1024 * 1024;
export const MAX_SOUND_SECONDS = 5;
const FORMATS = { 1: 'PCM', 3: 'float' };

// Every sound is rebuilt here, whether it was picked in the page or came in
// an opened file: a canonical WAV of one fmt chunk and one data chunk, 16-bit
// PCM at the file's own rate and channels, nothing before or after. What
// reaches the console is a file this page wrote, never the bytes it was
// given. Returns { bytes, info: { format, channels, rate, bits, seconds } }
// (info describes the source), or throws an Error with the reason it cannot
// be rebuilt.
export function wavRebuild(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  if (b.length > MAX_SOUND_BYTES) throw new Error(`it is ${Math.round(b.length / 1024)} KB; sounds are limited to ${MAX_SOUND_BYTES / 1024} KB`);
  if (b.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('it is not a WAV file (no RIFF/WAVE header)');
  let fmt = null;
  let data = null;
  for (let p = 12; p + 8 <= b.length;) {
    const id = tag(p);
    const size = v.getUint32(p + 4, true);
    const body = p + 8;
    if (id === 'fmt ') {
      // The console's loader reads the first fmt chunk; a second one could
      // say something else, so a file with two is refused.
      if (fmt) throw new Error('it has two format chunks');
      if (size < 16 || body + size > b.length) throw new Error('its format chunk is cut short');
      let code = v.getUint16(body, true);
      if (code === 0xfffe) {
        if (size < 40) throw new Error('its extended format chunk is cut short');
        code = v.getUint16(body + 24, true);
      }
      fmt = { code, channels: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), align: v.getUint16(body + 12, true), bits: v.getUint16(body + 14, true) };
    } else if (id === 'data') {
      if (!fmt) throw new Error('its sound data comes before its format chunk');
      if (body + size > b.length) throw new Error('the file ends before its sound data does');
      data = { at: body, size };
      break;
    }
    p = body + size + (size & 1);
  }
  if (!fmt) throw new Error('it has no format chunk');
  if (!FORMATS[fmt.code]) throw new Error(`it is compressed (format ${fmt.code}); save it as plain PCM`);
  if (fmt.code === 1 && ![8, 16, 24, 32].includes(fmt.bits)) throw new Error(`${fmt.bits}-bit PCM is not supported; use 16-bit`);
  if (fmt.code === 3 && fmt.bits !== 32) throw new Error(`${fmt.bits}-bit float is not supported; use 16-bit PCM`);
  if (fmt.channels < 1 || fmt.channels > 2) throw new Error(`it has ${fmt.channels} channels; use mono or stereo`);
  if (fmt.rate < 8000 || fmt.rate > 96000) throw new Error(`its sample rate (${fmt.rate} Hz) is out of range; use 44100 Hz`);
  if (fmt.align !== fmt.channels * fmt.bits / 8) throw new Error('its header does not add up (block size)');
  if (!data) throw new Error('it has no sound data');
  const frames = Math.floor(data.size / fmt.align);
  if (!frames) throw new Error('it is silent (no samples)');
  const seconds = frames / fmt.rate;
  if (seconds > MAX_SOUND_SECONDS) throw new Error(`it lasts ${seconds.toFixed(1)} s; sounds are limited to ${MAX_SOUND_SECONDS} s`);
  // 16-bit samples from whatever the source holds.
  const samples = frames * fmt.channels;
  const step = fmt.bits / 8;
  const read = {
    8: (o) => (b[o] - 128) << 8,
    16: (o) => v.getInt16(o, true),
    24: (o) => (v.getInt8(o + 2) << 8) | b[o + 1],
    32: fmt.code === 3 ? (o) => Math.max(-32768, Math.min(32767, Math.round(v.getFloat32(o, true) * 32767) || 0)) : (o) => v.getInt32(o, true) >> 16,
  }[fmt.bits];
  if (44 + samples * 2 > MAX_SOUND_BYTES) throw new Error(`it would be ${Math.round((44 + samples * 2) / 1024)} KB as 16-bit PCM; use a lower rate, mono or a shorter sound`);
  const out = new Uint8Array(44 + samples * 2);
  const w = new DataView(out.buffer);
  const put = (o, text) => {
    for (let k = 0; k < 4; k++) out[o + k] = text.charCodeAt(k);
  };
  put(0, 'RIFF');
  w.setUint32(4, 36 + samples * 2, true);
  put(8, 'WAVE');
  put(12, 'fmt ');
  w.setUint32(16, 16, true);
  w.setUint16(20, 1, true);
  w.setUint16(22, fmt.channels, true);
  w.setUint32(24, fmt.rate, true);
  w.setUint32(28, fmt.rate * fmt.channels * 2, true);
  w.setUint16(32, fmt.channels * 2, true);
  w.setUint16(34, 16, true);
  put(36, 'data');
  w.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) w.setInt16(44 + i * 2, read(data.at + i * step), true);
  return { bytes: out, info: { format: FORMATS[fmt.code], channels: fmt.channels, rate: fmt.rate, bits: fmt.bits, seconds } };
}

// The source's format, or an Error with the reason it cannot be used.
export function wavInfo(bytes) {
  return wavRebuild(bytes).info;
}

export function wavSummary(info) {
  return `${info.seconds.toFixed(2)} s, ${info.rate} Hz, ${info.channels === 1 ? 'mono' : 'stereo'}, ${info.bits}-bit${info.format === 'float' ? ' float' : ''}`;
}
