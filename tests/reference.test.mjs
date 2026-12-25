// The exact engine against a real console: each of the 144 states in
// tests/reference/states.json (sixteen screens of the nine variants) is
// drawn and compared with its capture, outside the boxes the record leaves
// out. Each kind of screen has a bound on the pixels that differ at all and
// on those that differ by more than two levels in a channel; what remains
// under those bounds is listed with them, in tests/reference/states.json.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REF, record, frame, compare, readPng } from '../tools/reference.mjs';

const rec = record();

test('the reference set: every state has its capture, and the boxes left out are named', () => {
  for (const variant of Object.keys(rec.variants)) {
    for (const screen of Object.keys(rec.screens)) {
      const cap = readPng(readFileSync(join(REF, 'captures', variant, `${screen}.png`)));
      assert.deepEqual([cap.w, cap.h], [640, 480], `${variant}/${screen}`);
      const fr = frame(rec, variant, screen);
      for (const b of [...fr.blank, ...fr.skip, ...(fr.only || [])]) assert.ok(b.why, `${variant}/${screen}: ${b.id} has a reason`);
      assert.ok(rec.bounds[rec.screens[screen].kind], `${screen}: its kind has a bound`);
    }
  }
});

for (const variant of Object.keys(rec.variants)) {
  test(`the exact engine draws ${variant} as the console shows it, within the stated bounds`, () => {
    const over = [];
    for (const [screen, st] of Object.entries(rec.screens)) {
      const cap = readPng(readFileSync(join(REF, 'captures', variant, `${screen}.png`)));
      const got = compare(cap, frame(rec, variant, screen));
      const bound = rec.bounds[st.kind];
      if (got.any > bound.any || got.over > bound.over) over.push(`${screen}: ${got.any} pixels differ, ${got.over} by more than two levels (bound ${bound.any} and ${bound.over})`);
    }
    assert.deepEqual(over, []);
  });
}
