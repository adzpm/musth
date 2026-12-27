// Anonymous counting of how the published page is used: the only place
// that talks to the counting service, a self-hosted Umami on the owner's
// own server (no third party). What it sends is small and fixed:
//
//   - a page view when the editor is ready (the address is always "/",
//     the referrer only as an origin, the browser's language and screen
//     size, as Umami counts them);
//   - one event per real action, by name with at most a few fixed values
//     (EVENTS below), never anything of the theme, a file name, a console's
//     name or serial or anything read from it, text typed anywhere or an
//     error message;
//   - when the page is hidden, how long it was in the foreground since the
//     last such report, rounded to ten seconds (the rest carried on).
//
// It sends only from the published site (https://musth.adz.pm): a local
// server, a copy on another host, a file or a test sends nothing and makes
// no request. It sends nothing when the browser asks not to be tracked
// (Do Not Track, Global Privacy Control), when localStorage['umami.disabled']
// is set (Umami's own convention), or when the switch in Help is off (it
// sets that same key). No cookie and no identifier of its own: Umami tells
// visits apart on the server, by a hash it salts anew each month.
//
// It never gets in the way: requests are fire and forget, never awaited by
// the page, never retried; the first failure ends counting for that page
// load; each kind of event is capped, and so is the page load as a whole.

export const SERVICE = {
  endpoint: 'https://stats.adz.pm/api/send',
  website: 'd3282d61-cbfc-4eef-8abe-3e8302658974',
  // The one host whose pages count, and the name it reports as.
  host: 'musth.adz.pm',
  title: 'musth',
};

// Every event, with the keys its data may carry and the values each may
// take: a list of words, or 'seconds' (a whole number of seconds, rounded
// to ten). Anything else is dropped before it is sent.
const TRANSPORTS = ['usb', 'server'];
export const EVENTS = {
  'console-connected': { transport: TRANSPORTS },
  'theme-sent': { transport: TRANSPORTS, result: ['ok', 'cancelled', 'busy', 'lost', 'failed'] },
  'theme-exported': {},
  'theme-saved': {},
  'theme-opened': {},
  'variant-picked': { variant: /^[1-9]-[a-z]+$/ },
  'overview-opened': {},
  'guide-opened': { from: ['console-menu', 'help', 'messages', 'offer'] },
  'put-back': { result: ['ok', 'failed'] },
  'page-hidden': { seconds: 'seconds' },
};
export const PER_KIND = 5;
export const PER_LOAD = 25;
// The reports of time in the foreground (page-hidden) have a budget of
// their own, apart from the actions', so neither starves the other; the
// page's last one, as it goes, is sent whatever is left.
export const HIDE_BUDGET = 8;
// The key Umami's own script reads; the switch in Help sets it too.
export const OFF_KEY = 'umami.disabled';

// The data of an event as it may be sent, or null when it is not one the
// list allows.
export function cleanData(name, data = {}) {
  const shape = EVENTS[name];
  if (!shape || typeof name !== 'string') return null;
  const out = {};
  for (const [k, rule] of Object.entries(shape)) {
    const v = data[k];
    if (Array.isArray(rule)) {
      if (!rule.includes(v)) return null;
    } else if (rule instanceof RegExp) {
      if (typeof v !== 'string' || !rule.test(v)) return null;
    } else if (rule === 'seconds') {
      if (!Number.isFinite(v) || v < 0) return null;
    }
    out[k] = rule === 'seconds' ? Math.round(v / 10) * 10 : v;
  }
  return out;
}

// The origin of where the visitor came from, if another site: never its
// path or query (which thread, which search).
export function referrerOrigin(referrer, own) {
  try {
    const u = new URL(referrer);
    if (!/^https?:$/.test(u.protocol) || u.origin === own) return '';
    return u.origin;
  } catch {
    return '';
  }
}

// Why counting is off on this page, or '' when it is on.
export function offBecause(win) {
  const loc = win.location || {};
  if (loc.protocol !== 'https:' || loc.hostname !== SERVICE.host) return 'host';
  const nav = win.navigator || {};
  if (nav.doNotTrack === '1' || nav.doNotTrack === 'yes' || win.doNotTrack === '1' || nav.globalPrivacyControl === true) return 'browser';
  try {
    if (win.localStorage && win.localStorage.getItem(OFF_KEY) !== null) return 'switch';
  } catch {
    // storage blocked: the switch cannot be read, so it is on unless the
    // browser says otherwise
  }
  return '';
}

export function createCounter(win = globalThis) {
  const counts = new Map();
  let sent = 0;
  let cache = '';
  let broken = false;
  let viewed = false;
  // Events before the page view (a console that answers while the editor
  // still loads) wait for it: Umami drops a visit without one.
  const waiting = [];
  // Time in the foreground not reported yet (each report carries only the
  // time since the one before; what rounding leaves is carried on), and
  // how many reports went out.
  let unreported = 0;
  let hides = 0;
  let owed = false;

  function post(payload, { own = false } = {}) {
    if (broken || offBecause(win) || (!own && sent >= PER_LOAD)) return false;
    if (!own) sent++;
    const headers = { 'Content-Type': 'application/json' };
    if (cache) headers['x-umami-cache'] = cache;
    try {
      win.fetch(SERVICE.endpoint, { method: 'POST', headers, body: JSON.stringify({ type: 'event', payload }), credentials: 'omit', keepalive: true, mode: 'cors', referrerPolicy: 'no-referrer', cache: 'no-store' })
        .then((res) => {
          if (!res.ok) throw new Error('refused');
          return res.json();
        })
        .then((body) => {
          if (body && typeof body.cache === 'string' && body.cache.length <= 2048) cache = body.cache;
        })
        .catch(() => (broken = true));
    } catch {
      broken = true;
    }
    return true;
  }

  function base() {
    const nav = win.navigator || {};
    const scr = win.screen || {};
    return {
      website: SERVICE.website,
      hostname: SERVICE.host,
      url: '/',
      title: SERVICE.title,
      referrer: referrerOrigin(win.document ? win.document.referrer : '', `https://${SERVICE.host}`),
      language: typeof nav.language === 'string' ? nav.language.slice(0, 35) : '',
      screen: Number.isInteger(scr.width) && Number.isInteger(scr.height) ? `${scr.width}x${scr.height}` : '',
    };
  }

  return {
    // Whether a failure has ended counting for this page load.
    get ended() {
      return broken;
    },
    // The page view, once, when the editor is ready.
    view() {
      if (viewed) return false;
      viewed = true;
      const ok = post(base());
      for (const p of waiting.splice(0)) post(p);
      return ok;
    },
    // One event of the list, with its data; anything not on the list goes
    // nowhere.
    event(name, data) {
      const clean = name === 'page-hidden' ? null : cleanData(name, data);
      if (!clean || offBecause(win)) return false;
      const n = counts.get(name) || 0;
      if (n >= PER_KIND) return false;
      counts.set(name, n + 1);
      const payload = { ...base(), name };
      if (Object.keys(clean).length) payload.data = clean;
      if (!viewed) {
        if (waiting.length < PER_KIND) waiting.push(payload);
        return false;
      }
      return post(payload);
    },
    // The page was in the foreground for ms and is hidden now; leaving: it
    // is going (pagehide). Reports the time since the last report, within
    // the budget; the last report of a page goes out in any case.
    hidden(ms, leaving = false) {
      unreported += Math.max(0, ms);
      if (!viewed || broken || offBecause(win)) return false;
      if (!leaving && hides >= HIDE_BUDGET) {
        owed = true;
        return false;
      }
      // Already hidden, and that reported: no second, empty report.
      if (leaving && ms <= 0 && !owed && hides > 0) return false;
      const seconds = Math.round(unreported / 10000) * 10;
      unreported -= seconds * 1000;
      hides++;
      owed = false;
      return post({ ...base(), name: 'page-hidden', data: { seconds } }, { own: true });
    },
  };
}

// The page's own counter, and the time it has spent in the foreground.
export const counter = createCounter();
export const count = (name, data) => counter.event(name, data);

if (globalThis.document && globalThis.addEventListener) {
  let shownSince = document.visibilityState === 'visible' ? performance.now() : null;
  const hidden = (leaving) => {
    const ms = shownSince === null ? 0 : performance.now() - shownSince;
    shownSince = null;
    counter.hidden(ms, leaving);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hidden(false);
    else if (shownSince === null) shownSince = performance.now();
  });
  addEventListener('pagehide', () => hidden(true));
}

// The switch in Help: whether counting is on here, and why not.
export function countingState(win = globalThis) {
  return offBecause(win);
}
export function setCounting(on, win = globalThis) {
  try {
    if (on) win.localStorage.removeItem(OFF_KEY);
    else win.localStorage.setItem(OFF_KEY, '1');
  } catch {
    // storage blocked: nothing to keep
  }
}
