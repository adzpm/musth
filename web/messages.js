// The page's messages: notes about the preview, warnings and errors, each
// with its kind, when it happened and what it is about, newest first. The
// messages panel (ui.js messagesButton) shows them; a toast may show one
// for a moment, but nothing is only in a toast.
//
// A message with a `key` is one of a kind: posting it again with the same
// text changes nothing (or, with `refresh`, brings it back to the top with
// a new time), a new text replaces it, and drop(key) takes it away. A
// `standing` one is a condition that holds now (a theme too large to keep,
// the console's own icon sizes): Clear leaves it, and it goes when the
// condition ends. Other messages stay until cleared. Pure state: no DOM.

export const KINDS = ['info', 'warning', 'error'];
const MAX = 200;

let entries = [];
let seq = 0;
const listeners = new Set();
const changed = () => {
  for (const fn of listeners) fn();
};

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// action: { label, run } shown as a button on the message.
export function post(kind, text, { about = 'Page', key = null, action = null, standing = false, refresh = false, now = new Date() } = {}) {
  if (!KINDS.includes(kind)) throw new Error(`no kind ${kind}`);
  text = String(text);
  if (key !== null) {
    const had = entries.find((e) => e.key === key);
    if (had && had.text === text && had.kind === kind && had.about === about && !refresh) return had;
    entries = entries.filter((e) => e.key !== key);
  }
  const e = { id: ++seq, kind, text, about, key, action, standing: Boolean(standing && key !== null), time: now, read: false };
  // The newest MAX; a standing one stays however many came after it.
  const all = [e, ...entries];
  entries = all.filter((x, i) => i < MAX || x.standing);
  changed();
  return e;
}

export function drop(key) {
  const n = entries.length;
  entries = entries.filter((e) => e.key !== key);
  if (entries.length !== n) changed();
}

// Clear: every message but the standing ones, which are marked read.
export function clear() {
  if (!entries.length) return;
  entries = entries.filter((e) => e.standing).map((e) => ({ ...e, read: true }));
  changed();
}

export function markRead() {
  if (!entries.some((e) => !e.read)) return;
  entries = entries.map((e) => (e.read ? e : { ...e, read: true }));
  changed();
}

export const list = () => entries;

// What the button counts: warnings and errors not seen yet.
export function unread() {
  const u = entries.filter((e) => !e.read && e.kind !== 'info');
  return { count: u.length, errors: u.filter((e) => e.kind === 'error').length };
}

export const clockTime = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
