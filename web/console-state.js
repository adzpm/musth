// What the page remembers about one console, and the decisions made from it,
// without any I/O: the browser twin of musth/rules.py. Both must pass the
// cases in tests/vectors/console-state.json.
//
// A record per device (keyed by its USB serial):
//   previous   { active, font }: the theme to put back
//   applied    the musth- folder this page applied last
//   session    the page load that applied it
//   installed  musth- folders sent from this browser to this device

// The record after a send is accepted, before anything is installed. What to
// put back is read from the console right before the apply: the theme active
// before this page's run of sends. A chain from the same page keeps the first.
export function planSend(rec, before, session) {
  const keep = Boolean(rec.previous && rec.applied && before.active === rec.applied && session === rec.session);
  const next = { ...rec };
  if (!keep) next.previous = { active: before.active, font: before.font ?? '' };
  next.session = session;
  return next;
}

export function afterInstall(rec, folder) {
  const installed = [...(rec.installed || [])];
  if (!installed.includes(folder)) installed.push(folder);
  return { ...rec, installed, applied: folder };
}

// Put back is offered only while the console shows what this page applied.
export function offerPutBack(rec, active) {
  return rec.previous && active && active === rec.applied ? rec.previous : null;
}

// ['apply', previous, rec] or ['refuse', message, rec].
export function planRestore(rec, active) {
  const { previous, applied, ...cleared } = rec;
  if (!previous || !applied) return ['refuse', 'nothing to restore: no theme was applied from this browser', rec];
  if (active !== applied) return ['refuse', `not restoring: the console shows ${active}, not ${applied} that this page applied`, cleared];
  return ['apply', previous, cleared];
}

// [ok, message, rec]: only folders sent from here, never the active one.
export function planRemove(rec, folder, active) {
  const installed = rec.installed || [];
  if (!installed.includes(folder)) return [false, `${folder} was not sent from this browser to this console`, rec];
  if (folder === active) return [false, `${folder} is the active theme`, rec];
  return [true, '', { ...rec, installed: installed.filter((f) => f !== folder) }];
}
