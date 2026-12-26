// The content grid against a real console: each state in
// tests/reference/grid/states.json (a folder of the preview's sixteen
// folders shown as the grid of eight themes) is drawn by the exact engine
// and compared with its capture, outside the boxes pinned for that state.
// Each state must measure exactly its recorded counts: the pixels that
// differ at all and those that differ by more than two levels in a channel.
// Every test has a time limit; none writes a file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compare, readPng } from '../tools/reference.mjs';
import { GRID_REF, gridRecord, gridFrame, moved } from '../tools/reference-grid.mjs';
import { normalize } from '../web/scheme.js';

const rec = gridRecord();
const LIMIT = { timeout: 120000 };
const boxes = (st) => st.blank.map(([id, x, y, w, h]) => ({ id, x, y, w, h }));

test('the grid reference set: every state has its capture, its theme, pinned boxes with a reason, and its counts', LIMIT, () => {
  assert.equal(rec.title, 'Musth Grid Test', 'the folder the console showed, as its header named it');
  assert.ok(Object.keys(rec.themes).length >= 8);
  for (const [theme, v] of Object.entries(rec.themes)) {
    const t = normalize(JSON.parse(readFileSync(join(GRID_REF, 'themes', `${theme}.json`), 'utf8')));
    assert.notEqual(t.contentGrid.layout, 'list', `${theme} has a content grid`);
    assert.ok(rec.remainders[theme], `${theme}: what its states differ by is described`);
    for (const [name, st] of Object.entries(v.states)) {
      const cap = readPng(readFileSync(join(GRID_REF, 'captures', theme, `${name}.png`)));
      assert.deepEqual([cap.w, cap.h], [640, 480], `${theme}/${name}`);
      assert.ok(Number.isInteger(st.any) && Number.isInteger(st.over), `${theme}/${name}: counts`);
      assert.equal(moved(t, st).focus, st.focus, `${theme}/${name}: the moves end on the recorded folder`);
      for (const b of boxes(st)) assert.ok(rec.masks[b.id], `${theme}/${name}: ${b.id} has a reason`);
      // Only the console's live state is left out: the clock and the
      // battery, both in the header. The radio icons are compared.
      assert.deepEqual([...new Set(boxes(st).map((b) => b.id))].filter((id) => !['clock', 'battery'].includes(id)), [], `${theme}/${name}: nothing but clock and battery`);
      for (const b of boxes(st)) assert.ok(b.y + b.h <= t.header.height, `${theme}/${name}: ${b.id} stays in the header`);
    }
  }
});

for (const theme of Object.keys(rec.themes)) {
  test(`the exact engine draws ${theme}'s content grid as the console shows it, every state exactly as recorded`, LIMIT, () => {
    const off = [];
    for (const [name, st] of Object.entries(rec.themes[theme].states)) {
      const cap = readPng(readFileSync(join(GRID_REF, 'captures', theme, `${name}.png`)));
      const got = compare(cap, gridFrame(rec, theme, name).data, boxes(st));
      if (got.any !== st.any || got.over !== st.over) off.push(`${name}: ${got.any} pixels differ, ${got.over} by more than two levels (recorded ${st.any} and ${st.over})`);
    }
    assert.deepEqual(off, []);
  });
}

test('radio icons: the glyph and colour the console draws for each radio state', LIMIT, async () => {
  const { radioIcon } = await import('../web/render.js');
  const t = normalize(JSON.parse(readFileSync(join(GRID_REF, 'themes', 'mustard.json'), 'utf8')));
  // Connected Bluetooth, and the preview's own sample (both on, connected, full signal).
  assert.deepEqual(radioIcon(t, 'bluetooth', { bluetooth: true }), { glyph: 'bluetooth_active', colour: '#e3e7ea' });
  assert.deepEqual(radioIcon(t, 'network', { network: true }), { glyph: 'network_active', colour: '#e3e7ea' });
  // On but not connected: the normal icon in the status normal colour.
  assert.deepEqual(radioIcon(t, 'bluetooth', { bluetooth: 'normal' }), { glyph: 'bluetooth_normal', colour: '#94999e' });
  assert.deepEqual(radioIcon(t, 'network', { network: 'normal' }), { glyph: 'network_normal', colour: '#94999e' });
  // Connected Wi-Fi by signal band: opacity 45 + band/25 * 55/4 per cent of
  // 255, mixed into white. Band 50 is what the captures show: e3e7ea at 183
  // becomes eaedef.
  const at = (signal) => radioIcon(t, 'network', { network: true, signal }).colour;
  assert.equal(at(50), '#eaedef');
  assert.equal(at(45), at(69));
  assert.notEqual(at(44), at(45));
  assert.equal(at(90), '#e3e7ea');
  assert.equal(at(100), '#e3e7ea');
  // Weaker is whiter, step by step.
  const r = (c) => parseInt(c.slice(1, 3), 16);
  assert.ok(r(at(0)) > r(at(25)) && r(at(25)) > r(at(50)) && r(at(50)) > r(at(75)) && r(at(75)) > r(at(100)));
});
