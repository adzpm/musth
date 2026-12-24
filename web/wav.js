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

// { format, channels, rate, bits, seconds } of a WAV file, or an Error with
// the reason the console could not play it (or it breaks musth's limits).
export function wavInfo(bytes) {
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
      if (size < 16 || body + size > b.length) throw new Error('its format chunk is cut short');
      let code = v.getUint16(body, true);
      // WAVE_FORMAT_EXTENSIBLE: the real format is the first two bytes of
      // the sub-format GUID.
      if (code === 0xfffe) {
        if (size < 40) throw new Error('its extended format chunk is cut short');
        code = v.getUint16(body + 24, true);
      }
      fmt = { code, channels: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), align: v.getUint16(body + 12, true), bits: v.getUint16(body + 14, true) };
    } else if (id === 'data') {
      if (body + size > b.length) throw new Error('the file ends before its sound data does');
      data = size;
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
  if (data === null) throw new Error('it has no sound data');
  if (data === 0) throw new Error('it is silent (no samples)');
  const seconds = data / (fmt.rate * fmt.align);
  if (seconds > MAX_SOUND_SECONDS) throw new Error(`it lasts ${seconds.toFixed(1)} s; sounds are limited to ${MAX_SOUND_SECONDS} s`);
  return { format: FORMATS[fmt.code], channels: fmt.channels, rate: fmt.rate, bits: fmt.bits, seconds };
}

export function wavSummary(info) {
  return `${info.seconds.toFixed(2)} s, ${info.rate} Hz, ${info.channels === 1 ? 'mono' : 'stereo'}, ${info.bits}-bit${info.format === 'float' ? ' float' : ''}`;
}
