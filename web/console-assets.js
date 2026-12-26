// The console's own fonts and icons (assets in console-rules.json), held
// for the preview, in memory only, and tied to the connection they were
// read on. ui.js feeds it every status answer; the tests feed it the fake
// console's.
//
// A connection is the console's serial and the transport's link number,
// which is new for every plugging-in (adb-transport.js, musth/console.py).
// When the console goes away, is forgotten or is replaced, everything read
// from it is dropped at once, and a read still running is discarded when
// it answers, so one console's files never stand in for another's.
//
//   transport   { asset(name) -> { kind, bytes, link? } }
//   wanted(s)   the asset names to read for status s
//   accept(name, kind, bytes)   the kept value, or an Error (refused)
//   changed()   called when what is held changes

const linkOf = (s) => JSON.stringify([s.serial || '', s.link ?? '']);
const empty = () => ({ key: '', fonts: {}, icons: {}, read: [], refused: [], tries: {}, epoch: -1 });

// How many times in all a file is read for one connection, theme and font
// mode. A file that was not read (the read failed on the way, or the
// console or the page refused it) is tried again on the next status answers
// (the page asks every 15 s and after each console action), keeping what
// was read meanwhile; one that the console truly lacks is then let be.
export const ASSET_TRIES = 3;

export function consoleAssetStore({ transport, wanted, accept, changed = () => {} }) {
  const assets = empty();
  let status = { connected: false };
  let link = null;
  let epoch = 0;
  let run = null;

  function forget() {
    const had = Boolean(assets.key);
    Object.assign(assets, empty());
    return had;
  }

  // Every status answer. Returns the read it starts, if any.
  function update(next) {
    status = next || { connected: false };
    const now = status.connected ? linkOf(status) : null;
    if (now !== link) {
      link = now;
      epoch++;
      if (forget()) changed();
    }
    if (status.connected && status.state === 'ok') return read(status);
    return null;
  }

  async function read(s) {
    const key = JSON.stringify([linkOf(s), s.active, s.font, (s.settings && s.settings.fontName) || '']);
    if (run || !transport || !transport.asset) return;
    const all = wanted(s);
    const again = key === assets.key;
    const names = again ? all.filter((n) => assets.refused.includes(n) && (assets.tries[n] || 0) < ASSET_TRIES) : all;
    if (!names.length) return;
    const mine = epoch;
    // Still the connection the read started on.
    const current = (answered) => mine === epoch && status.connected && (answered === undefined || s.link === undefined || answered === s.link);
    run = (async () => {
      const next = again
        ? { key, fonts: { ...assets.fonts }, icons: { ...assets.icons }, read: [...assets.read], refused: assets.refused.filter((n) => !names.includes(n)), tries: { ...assets.tries } }
        : { key, fonts: {}, icons: {}, read: [], refused: [], tries: {} };
      for (const name of names) {
        next.tries[name] = (next.tries[name] || 0) + 1;
        let got;
        try {
          const { kind, bytes, link: answered } = await transport.asset(name);
          if (!current(answered)) return false;
          got = await accept(name, kind, bytes);
        } catch (e) {
          got = e instanceof Error ? e : new Error(String(e));
        }
        if (!current()) return false;
        if (got instanceof Error) next.refused.push(name);
        else {
          (name.startsWith('font-') ? next.fonts : next.icons)[name] = got;
          next.read.push(name);
        }
      }
      if (!current()) return false;
      const order = (list) => all.filter((n) => list.includes(n));
      Object.assign(assets, next, { read: order(next.read), refused: order(next.refused), epoch: mine });
      return true;
    })();
    try {
      if (await run) changed();
    } finally {
      run = null;
    }
  }

  // What the frame takes from the console, or null when none is connected
  // or nothing read belongs to the connection in `s`.
  function view(s = status) {
    if (!s || !s.connected || !assets.key || assets.epoch !== epoch || JSON.parse(assets.key)[0] !== linkOf(s)) return null;
    return { settings: s.settings || {}, font: s.font, fonts: assets.fonts, icons: assets.icons, read: assets.read, refused: assets.refused };
  }

  return { assets, update, view, get reading() { return Boolean(run); } };
}

// The width and height in a PNG's header, or [0, 0] when it is not one.
export function pngSize(bytes) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!bytes || bytes.length < 24 || sig.some((b, i) => bytes[i] !== b) || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return [0, 0];
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [v.getUint32(16), v.getUint32(20)];
}

// The largest the preview draws a console icon: the volume and brightness
// bars' icon box (render.js drawBar, at most 28 px).
export const BAR_ICON_PX = 32;

// How a console PNG icon is kept, from its header alone, before anything
// is decoded: refused (an Error) when it is not a PNG or is larger than the
// console's screen, which is the most the console itself could show;
// otherwise { w, h, scaled }, the size it is redrawn to (at most
// BAR_ICON_PX on its longer side), so a large picture is never kept whole.
export function pngIconFit(bytes, screen = { w: 640, h: 480 }) {
  const [w, h] = pngSize(bytes);
  if (!(w > 0 && h > 0)) return new Error('it is not a PNG');
  if (w > screen.w || h > screen.h) return new Error(`it is ${w}x${h}, larger than the console's screen`);
  const s = Math.min(1, BAR_ICON_PX / Math.max(w, h));
  return s < 1 ? { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)), scaled: true } : { w, h, scaled: false };
}
