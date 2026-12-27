// Talking to the console. Everything the page does with a console goes
// through a transport with this interface, so another one (for example ADB
// over WebUSB from the browser) can sit beside the local server's:
//
//   available            true when this transport can be used at all
//   unavailableText      one line saying why not, when it cannot
//   status()             { state, connected, active?, font?, previous?, installed?, message? }
//   send(name, zip, s, { replace })
//                        install the archive as musth-<name> and make it active
//                        (s identifies the page load, for "put back"); a
//                        musth- folder not sent from here fails with code
//                        'exists' unless replace is true (the user said yes)
//   capture()            the console screen as a PNG Blob
//   asset(name)          one of the console's own fonts or icons the rules
//                        list, into memory: { kind, bytes, link } (link: the
//                        connection it was read on, as status() reports it)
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
  let statusRun = null;
  const call = async (path, opts = {}) => {
    const res = await fetch(path, { ...opts, headers: { 'X-Musth-Token': token, ...(opts.headers || {}) } });
    const type = res.headers.get('Content-Type') || '';
    if (!res.ok) {
      const body = type.includes('json') ? await res.json() : { error: res.statusText };
      const err = new Error(body.error || res.statusText);
      // 409: a musth- folder on the console that was not sent from here.
      if (res.status === 409 && typeof body.exists === 'string') Object.assign(err, { code: 'exists', folder: body.exists });
      throw err;
    }
    return type.includes('json') ? res.json() : res.blob();
  };
  return {
    name: 'local server',
    kind: 'server',
    available,
    unavailableText: 'Sending to a console needs the local server: run python3 server.py and open the page it serves.',
    // One check at a time: a second one while the first is still waiting
    // (adb slow on a device that does not answer) shares its answer, so
    // answers never come back out of order.
    status() {
      if (!statusRun) {
        statusRun = call('api/console')
          .catch(() => ({ state: 'server', connected: false }))
          .finally(() => (statusRun = null));
      }
      return statusRun;
    },
    send: (name, zip, session, { replace = false } = {}) => call(`api/console/send?name=${encodeURIComponent(name)}&session=${encodeURIComponent(session)}${replace ? '&replace=1' : ''}`, {
      method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: zip,
    }),
    capture: () => call('api/console/screenshot', { method: 'POST' }),
    // One of the console's own fonts or icons, into memory: { kind, bytes }.
    asset: async (name) => {
      const res = await fetch(`api/console/asset?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'X-Musth-Token': token } });
      if (!res.ok) {
        const body = (res.headers.get('Content-Type') || '').includes('json') ? await res.json() : { error: res.statusText };
        throw new Error(body.error || res.statusText);
      }
      const link = Number(res.headers.get('X-Musth-Link'));
      return { kind: res.headers.get('X-Musth-Asset-Kind') || '', bytes: new Uint8Array(await res.arrayBuffer()), link: Number.isFinite(link) ? link : undefined };
    },
    putBack: () => call('api/console/restore', { method: 'POST' }),
    remove: (folder) => call('api/console/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ folder }) }),
  };
}

// Whether the page is shown inside another page (a frame): it then offers
// no console at all, so a framing site cannot use this origin's USB grant.
export function framed(win = globalThis) {
  try {
    return Boolean(win.top) && win.top !== win.self;
  } catch {
    return true; // a top we cannot even compare is a frame
  }
}

export function pickTransport(doc = document, usb = globalThis.navigator && globalThis.navigator.usb, win = globalThis) {
  const meta = doc.querySelector('meta[name="musth-token"]');
  if (meta && meta.content === 'off') {
    // python3 server.py --no-console: a preview with no console actions.
    return { name: 'none', kind: 'off', available: false, unavailableText: 'Console actions are switched off on this preview server.' };
  }
  if (framed(win)) {
    return { name: 'none', kind: 'off', available: false, unavailableText: 'Console actions are off while this page is shown inside another page; open it on its own.' };
  }
  const server = serverTransport(doc);
  return server.available ? server : usbTransport({ usb });
}

// What the status line adds while the console runs an install: its age,
// and the theme when it is one this page sent and lost the answer for.
export function installingText(s) {
  if (!s || s.installing === null || s.installing === undefined) return '';
  return s.pending ? `installing ${s.pending}, whose answer was lost; waiting for it to finish (${s.installing} s)` : `an install is running on the console (${s.installing} s)`;
}

// A lost install answer, settled once the console had finished: what the
// page tells, once.
export function settledText(o) {
  if (!o || !o.folder) return '';
  if (o.result === 'installed') return `The install of ${o.folder} finished on the console after its answer was lost. It was not applied: send it again to apply it.`;
  if (o.result === 'refused') return `${o.folder} was not installed: ${o.text || 'the console refused it'}.`;
  if (o.result === 'there') return `${o.folder} is on the console, but the console kept no answer for the install that was lost, so whether it is the copy just sent cannot be told. Send it again to be sure.`;
  if (o.result === 'missing') return `${o.folder} is not on the console: the install whose answer was lost did not finish. Send it again.`;
  return '';
}

// Text for each state a transport reports.
export const STATE_TEXT = {
  'no-webusb': 'this browser has no WebUSB: use desktop Chrome, Edge or Opera, or run python3 server.py',
  'no-device-chosen': 'no console chosen: plug it in, then press Connect',
  'other-tab': 'another tab of this page is using the console: use that tab or close it',
  claimed: 'the desktop adb server is holding the console: run “adb kill-server”, then Check again',
  auth: 'the console asks for an adb key, which this page does not give: use python3 server.py',
  stalled: 'the console stopped answering: replug the cable, then Check again',
  'no-interface': 'the chosen device has no adb interface: set USB Function to Android Debug Bridge on the console',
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
