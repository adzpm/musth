// Talking to the console. Everything the page does with a console goes
// through a transport with this interface, so another one (for example ADB
// over WebUSB from the browser) can sit beside the local server's:
//
//   available            true when this transport can be used at all
//   unavailableText      one line saying why not, when it cannot
//   status()             { state, connected, active?, font?, previous?, installed?, message? }
//   send(name, zip, s)   install the archive as musth-<name> and make it active
//                        (s identifies the page load, for "put back")
//   capture()            the console screen as a PNG Blob
//   putBack()            back to the theme active before this page's first send;
//                        resolves to { active }
//   remove(folder)       delete one musth- theme folder sent from this machine
//
// The local server transport needs `python3 server.py`: the page it serves
// carries a token, and the API lives next to the page (relative URLs, so the
// page also works from a sub-path). The other one is ADB over WebUSB from
// the browser itself (adb-transport.js), for the page served as plain files.
// pickTransport chooses: the server's when the page came from it, WebUSB
// otherwise; the console line says which one is in use.

import { usbTransport } from './adb-transport.js';

const TOKEN_PLACEHOLDER = '__MUSTH_' + 'TOKEN__';

export function serverTransport(doc = document) {
  const meta = doc.querySelector('meta[name="musth-token"]');
  const token = meta ? meta.content : '';
  const available = Boolean(token) && token !== TOKEN_PLACEHOLDER;
  const call = async (path, opts = {}) => {
    const res = await fetch(path, { ...opts, headers: { 'X-Musth-Token': token, ...(opts.headers || {}) } });
    const type = res.headers.get('Content-Type') || '';
    if (!res.ok) {
      const body = type.includes('json') ? await res.json() : { error: res.statusText };
      throw new Error(body.error || res.statusText);
    }
    return type.includes('json') ? res.json() : res.blob();
  };
  return {
    name: 'local server',
    kind: 'server',
    available,
    unavailableText: 'Sending to a console needs the local server: run python3 server.py and open the page it serves.',
    async status() {
      try {
        return await call('api/console');
      } catch {
        return { state: 'server', connected: false };
      }
    },
    send: (name, zip, session) => call(`api/console/send?name=${encodeURIComponent(name)}&session=${encodeURIComponent(session)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: zip,
    }),
    capture: () => call('api/console/screenshot', { method: 'POST' }),
    putBack: () => call('api/console/restore', { method: 'POST' }),
    remove: (folder) => call('api/console/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ folder }) }),
  };
}

export function pickTransport(doc = document, usb = globalThis.navigator && globalThis.navigator.usb) {
  const server = serverTransport(doc);
  return server.available ? server : usbTransport({ usb });
}

// Text for each state a transport reports.
export const STATE_TEXT = {
  'no-webusb': 'this browser has no WebUSB: use desktop Chrome, Edge or Opera, or run python3 server.py',
  'no-device-chosen': 'no console chosen: plug it in, then press Connect',
  claimed: 'the desktop adb server is holding the console: run “adb kill-server”, then Check again',
  auth: 'the console asks for an adb key, which this page does not give: use python3 server.py',
  stalled: 'the console stopped answering: replug the cable, then Check again',
  'no-interface': 'the chosen device has no adb interface: turn on ADB (USB debugging) on the console',
  'no-adb': 'adb not found: install Android platform-tools or set MUSTH_ADB',
  'no-device': 'no console connected',
  several: 'more than one device connected; unplug the others',
  unauthorized: 'connected, but adb is not authorised on the console',
  offline: 'the console is offline to adb; replug the cable',
  slow: 'the console is slow to answer, trying again',
  busy: 'busy with the last action',
  error: 'adb error',
  server: 'builder server not reachable: is python3 server.py running?',
};

// The console's Glyph Sizes setting (Configuration > Customisation > Glyph
// Sizes) wins over the theme's [glyph] values unless left at Default, and
// the icons then come out at another size than the preview draws. overrides:
// the console's values that are not Default (0 Auto, -1 Native, else px);
// own: the theme's (scheme.js themeGlyphSizes). '' when nothing differs.
const GLYPH_PARTS = { list: 'list icons', header: 'header icons', footer: 'footer icons', grid: 'grid icons' };
export function glyphWarning(overrides, own) {
  const parts = Object.entries(overrides || {})
    .filter(([k, v]) => k in GLYPH_PARTS && Number.isInteger(v) && v !== own[k])
    .map(([k, v]) => `${GLYPH_PARTS[k]} ${v === 0 ? 'Auto' : v < 0 ? 'Native (the file’s own size)' : `${v} px`}`);
  if (!parts.length) return '';
  return `The console sets its own icon sizes (${parts.join(', ')}), so icons there differ from the preview. To use the theme’s sizes, set Configuration › Customisation › Glyph Sizes back to Default on the console.`;
}
