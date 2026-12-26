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
//   pendingUpload  the name of that install's upload (its answer on the console)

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
  const { pending, pendingUpload, ...rest } = rec;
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

// Kept right before the install script starts, with the name of its upload,
// so an answer lost on the way (cable pulled, time limit, page closed) can
// be settled from the console later.
export function markPending(rec, folder, upload) {
  const next = { ...rec, pending: folder };
  if (upload) next.pendingUpload = upload;
  else delete next.pendingUpload;
  return next;
}

function withInstalled(rec, folder) {
  const installed = [...(rec.installed || [])];
  if (!installed.includes(folder)) installed.push(folder);
  return { ...rec, installed };
}

// A pending install note on a status answer: { rec, outcome }. While the
// console reports an install running, nothing is settled (outcome
// { folder, result: 'installing' }). Then the note is settled from the
// console's own answer for that install when it kept one (its upload's name
// matches): 'installed' (the folder is recorded) or 'refused' with the exit
// code; otherwise from whether the folder is there ('there', recorded;
// 'missing'), which exists() is asked only then.
export async function settle(rec, { installing = null, lastInstall = null } = {}, exists = async () => false) {
  if (!rec.pending) return { rec, outcome: null };
  const folder = rec.pending;
  if (installing !== null && installing !== undefined) return { rec, outcome: { folder, result: 'installing', age: installing } };
  const { pending, pendingUpload, ...rest } = rec;
  if (pendingUpload && lastInstall && lastInstall.upload === pendingUpload) {
    if (lastInstall.code === 0) return { rec: withInstalled(rest, folder), outcome: { folder, result: 'installed' } };
    return { rec: rest, outcome: { folder, result: 'refused', code: lastInstall.code } };
  }
  return (await exists(folder)) ? { rec: withInstalled(rest, folder), outcome: { folder, result: 'there' } } : { rec: rest, outcome: { folder, result: 'missing' } };
}
