// The exact engine against a real console: each of the 144 states in
// tests/reference/states.json (sixteen screens of the nine variants) is
// drawn and compared with its capture, outside the boxes pinned for that
// state. Each state must measure exactly its recorded counts: the pixels
// that differ at all and those that differ by more than two levels in a
// channel. What those pixels are is described there by kind of screen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REF, record, frame, compare, readPng } from '../tools/reference.mjs';

const rec = record();
const boxes = (st) => st.blank.map(([id, x, y, w, h]) => ({ id, x, y, w, h }));

test('the reference set: every state has its capture, pinned boxes with a reason, and its counts', () => {
  assert.deepEqual(Object.keys(rec.states), Object.keys(rec.variants));
  for (const variant of Object.keys(rec.variants)) {
    assert.deepEqual(Object.keys(rec.states[variant]), Object.keys(rec.screens), variant);
    for (const screen of Object.keys(rec.screens)) {
      const cap = readPng(readFileSync(join(REF, 'captures', variant, `${screen}.png`)));
      assert.deepEqual([cap.w, cap.h], [640, 480], `${variant}/${screen}`);
      const st = rec.states[variant][screen];
      assert.ok(Number.isInteger(st.any) && Number.isInteger(st.over), `${variant}/${screen}: counts`);
      for (const b of boxes(st)) assert.ok(rec.masks[b.id], `${variant}/${screen}: ${b.id} has a reason`);
      assert.ok(rec.remainders[rec.screens[screen].kind], `${screen}: its kind's remainder is described`);
    }
  }
});

for (const variant of Object.keys(rec.variants)) {
  test(`the exact engine draws ${variant} as the console shows it, every state exactly as recorded`, () => {
    const off = [];
    for (const screen of Object.keys(rec.screens)) {
      const cap = readPng(readFileSync(join(REF, 'captures', variant, `${screen}.png`)));
      const st = rec.states[variant][screen];
      const got = compare(cap, frame(rec, variant, screen).data, boxes(st));
      if (got.any !== st.any || got.over !== st.over) off.push(`${screen}: ${got.any} pixels differ, ${got.over} by more than two levels (recorded ${st.any} and ${st.over})`);
    }
    assert.deepEqual(off, []);
  });
}
