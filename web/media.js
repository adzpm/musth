// Pictures and other media of a theme, without the browser: which pictures
// a theme holds, dropping the ones that cannot be decoded, and a cache of
// loads that forgets a failure (so the next attempt loads again instead of
// failing until the page is reloaded). The page passes its own decoder.

// A memo of promises by key; a rejected one is removed, so it is retried.
export function memoRetry(cache, key, make) {
  if (cache.has(key)) return cache.get(key);
  const p = Promise.resolve().then(make);
  cache.set(key, p);
  p.catch(() => {
    if (cache.get(key) === p) cache.delete(key);
  });
  return p;
}

// Every picture of a theme: { label, path: [keys], url, entry }; `entry`:
// the picture is one entry of a map (removed when dropped), not a field.
export function pictureSlots(t) {
  const out = [];
  if (t.wallpaper && t.wallpaper.image) out.push({ label: 'the wallpaper picture', path: ['wallpaper', 'image'], url: t.wallpaper.image });
  if (t.menu) {
    for (const [item, url] of Object.entries(t.menu.own || {})) out.push({ label: `the menu picture for ${item}`, path: ['menu', 'own', item], url, entry: true });
    if (t.menu.backdrop) out.push({ label: 'the menu backdrop picture', path: ['menu', 'backdrop'], url: t.menu.backdrop });
  }
  for (const [slot, sl] of Object.entries((t.wallpaper && t.wallpaper.screens) || {})) {
    if (sl && sl.image) out.push({ label: `the ${slot} wallpaper picture`, path: ['wallpaper', 'screens', slot, 'image'], url: sl.image });
  }
  for (const [role, bt] of Object.entries(t.boot || {})) {
    if (bt && bt.image) out.push({ label: `the ${role} picture`, path: ['boot', role, 'image'], url: bt.image });
  }
  for (const [key, url] of Object.entries((t.icons && t.icons.custom) || {})) out.push({ label: `the icon ${key}`, path: ['icons', 'custom', key], url, entry: true });
  for (const [name, url] of Object.entries((t.contentGrid && t.contentGrid.own) || {})) out.push({ label: `your picture for ${name}`, path: ['contentGrid', 'own', name], url, entry: true });
  return out;
}

// A copy of `t` without the given slots: map entries are removed, single
// pictures become empty (normalize then falls back to the default).
export function dropPictures(t, slots) {
  const out = JSON.parse(JSON.stringify(t));
  for (const { path, entry } of slots) {
    let o = out;
    for (const k of path.slice(0, -1)) o = o && o[k];
    if (!o) continue;
    const last = path[path.length - 1];
    if (entry) delete o[last];
    else o[last] = '';
  }
  return out;
}

// Decode every picture with `decode(url)` (a promise that rejects when the
// picture cannot be decoded); the ones that fail are dropped. Returns
// { theme, dropped: [labels] }; `theme` is `t` itself when nothing failed.
export async function checkPictures(t, decode) {
  const bad = [];
  for (const s of pictureSlots(t)) {
    try {
      await decode(s.url);
    } catch {
      bad.push(s);
    }
  }
  if (!bad.length) return { theme: t, dropped: [] };
  return { theme: dropPictures(t, bad), dropped: bad.map((s) => s.label) };
}

// The answer to "keep this font?" for a font in the kept draft, remembered
// for the tab session (sessionStorage) by a hash of the font bytes: a reload
// in the same tab does not ask again, a new tab or a draft whose font was
// changed by anything else does. The structural check runs on every load
// whatever the answer.
const FONT_ANSWER = 'musth.font-answer.v1:';
export async function fontHash(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(d, (x) => x.toString(16).padStart(2, '0')).join('');
}
// 'keep', 'drop', or 'ask' when this tab has no answer for these bytes.
export function draftFontDecision(storage, hash) {
  try {
    const v = storage.getItem(FONT_ANSWER + hash);
    return v === 'keep' || v === 'drop' ? v : 'ask';
  } catch {
    return 'ask';
  }
}
export function rememberFontAnswer(storage, hash, keep) {
  try {
    storage.setItem(FONT_ANSWER + hash, keep ? 'keep' : 'drop');
  } catch {
    /* storage unavailable: the next reload asks again */
  }
}
