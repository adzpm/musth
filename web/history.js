// Undo and redo over whole themes. Every change to the theme, whatever its
// kind (a setting, a part colour, the named colours, an icon, a picture),
// is a new theme value pushed here, so undo covers all of them alike.
// Changes of the same control in quick succession (a slider being dragged)
// count as one step.

// `cost(prev, next)` says how many bytes a step adds that the step before
// did not already hold (new pictures or video); the oldest steps go once the
// total passes `maxCost`, as well as after `limit` steps.
export function createHistory(initial, { limit = 200, coalesceMs = 800, now = () => Date.now(), cost = () => 0, maxCost = Infinity } = {}) {
  const past = [];
  const costs = [];
  let total = 0;
  const future = [];
  let present = initial;
  let lastKey = '';
  let lastAt = -Infinity;
  let clean = initial;
  return {
    // "Has changes": the theme differs from the one last loaded, opened or
    // saved. Undo back to that theme counts as no changes.
    get dirty() {
      return present !== clean;
    },
    markClean() {
      clean = present;
    },
    get present() {
      return present;
    },
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    commit(next, key = '') {
      const t = now();
      if (!(key && key === lastKey && t - lastAt < coalesceMs)) {
        past.push(present);
        const c = cost(present, next);
        costs.push(c);
        total += c;
        while (past.length > limit || (total > maxCost && past.length > 1)) {
          past.shift();
          total -= costs.shift();
        }
      }
      lastKey = key;
      lastAt = t;
      future.length = 0;
      present = next;
      return present;
    },
    undo() {
      if (!past.length) return present;
      future.push(present);
      present = past.pop();
      total -= costs.pop();
      lastKey = '';
      return present;
    },
    redo() {
      if (!future.length) return present;
      past.push(present);
      const next = future.pop();
      const c = cost(present, next);
      costs.push(c);
      total += c;
      present = next;
      lastKey = '';
      return present;
    },
    // Every entry the history holds (undo steps, the present, redo steps).
    held() {
      return [...past, present, ...future];
    },
    // Start over from a theme without any steps (a page reload).
    get steps() {
      return past.length;
    },
    reset(theme, dirty = false) {
      past.length = 0;
      costs.length = 0;
      total = 0;
      future.length = 0;
      present = theme;
      clean = dirty ? null : theme;
      lastKey = '';
    },
  };
}
