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
// page also works from a sub-path).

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

// Text for each state a transport reports.
export const STATE_TEXT = {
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
