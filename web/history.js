// Undo and redo over whole themes. Every change to the theme, whatever its
// kind (a setting, a part colour, the named colours, an icon, a picture),
// is a new theme value pushed here, so undo covers all of them alike.
// Changes of the same control in quick succession (a slider being dragged)
// count as one step.

export function createHistory(initial, { limit = 200, coalesceMs = 800, now = () => Date.now() } = {}) {
  const past = [];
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
        if (past.length > limit) past.shift();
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
      lastKey = '';
      return present;
    },
    redo() {
      if (!future.length) return present;
      past.push(present);
      present = future.pop();
      lastKey = '';
      return present;
    },
    // Start over from a theme without any steps (a page reload).
    reset(theme, dirty = false) {
      past.length = 0;
      future.length = 0;
      present = theme;
      clean = dirty ? null : theme;
      lastKey = '';
    },
  };
}
