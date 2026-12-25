// The time one redraw of the preview may spend drawing the console's way.
// render.js drawScreen opens a redraw; the glyph rasteriser (stbtt.js)
// checks the clock inside its loops and stops with OutOfTime once the
// redraw is over its time. What it was drawing is then left out of that
// frame, with a note, and the font that took the time is drawn by the
// browser from then on, so no redraw holds the page for long on any input.

export const REDRAW_MS = 1500;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
let until = Infinity;
let depth = 0;

export class OutOfTime extends Error {
  constructor() {
    super('the redraw is over its time');
  }
}

// Runs `fn` as one redraw (nested calls belong to the outer one).
export function redraw(fn, ms = REDRAW_MS) {
  if (depth++ === 0) until = now() + ms;
  try {
    return fn();
  } finally {
    if (--depth === 0) until = Infinity;
  }
}

// Throws OutOfTime when the current redraw is over its time.
export function checkTime() {
  if (until !== Infinity && now() > until) throw new OutOfTime();
}

export { now };
