// What the page remembers about one console, and the decisions made from it,
// without any I/O: the browser twin of musth/rules.py. Both must pass the
// cases in tests/vectors/console-state.json.
//
// A record per device (keyed by its USB serial):
//   previous   { active, font }: the theme to put back
//   applied    the musth- folder this page applied last
//   session    the page load that applied it
//   installed  musth- folders sent from this browser to this device
//   pending    a folder whose install was started but not answered yet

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
  const { pending, ...rest } = rec;
  const installed = [...(rest.installed || [])];
  if (!installed.includes(folder)) installed.push(folder);
  return { ...rest, installed, applied: folder };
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

// A musth- folder already on the console that this browser did not send is
// someone's own: replacing it needs the user's yes.
export function askBeforeReplacing(rec, folder, exists) {
  return Boolean(exists) && !(rec.installed || []).includes(folder);
}

// Kept before the install starts, so a lost answer (cable pulled, time
// limit) can be settled on the next status.
export function markPending(rec, folder) {
  return { ...rec, pending: folder };
}

// After a lost install answer: the folder is recorded if it is there, and
// the pending note is dropped either way.
export function reconcile(rec, exists) {
  const { pending, ...rest } = rec;
  if (!pending || !exists) return rest;
  const installed = [...(rest.installed || [])];
  if (!installed.includes(pending)) installed.push(pending);
  return { ...rest, installed };
}
