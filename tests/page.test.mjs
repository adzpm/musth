// The builder page as a person uses it: real clicks and keys in headless
// Chrome (tests/page-driver.mjs), checked by what the page shows. Each test
// has its own server, browser and temporary profile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPage } from './page-driver.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const T = { timeout: 240000 };

// A page for one test, closed when it ends.
// Without a Chromium-based browser the page tests skip, except in CI,
// where one must be there.
async function page(t, opts) {
  let p;
  try {
    p = await openPage(opts);
  } catch (e) {
    if (!process.env.CI && /no Chromium/.test(e.message)) {
      t.skip(e.message);
      return null;
    }
    throw e;
  }
  t.after(() => p.close());
  return p;
}

// ---------------------------------------------------------------- settings icons

test('every setting names the kind of its icon, and every kind has a shipped icon', async () => {
  const D = await import('../web/defs.js');
  const S = await import('../web/scheme.js');
  const { EDITOR_ICONS } = await import('../web/icons/editor.js');
  const missing = [];
  for (const [group, specs] of D.GROUPS) {
    for (const s of specs) if (s[1] === 'slot' ? !D.slotIcon(s[0]) : !D.settingIcon(s[0])) missing.push(`${group}: ${s[0]}`);
  }
  for (const s of [...D.GEO_SPECS, ...D.LAYER_SPECS, ...D.DECOR_SPECS, ...D.SPLASH_SPECS]) if (!D.settingIcon(s[0])) missing.push(s[0]);
  for (const def of Object.values(D.EDITORS)) for (const p of def[1]) if (!D.settingIcon(p)) missing.push(`part path ${p}`);
  for (const [paths] of Object.values(D.TEXT)) for (const p of paths) if (!D.settingIcon(p)) missing.push(`text path ${p}`);
  for (const id of Object.keys(S.SLOTS)) if (!D.slotIcon(id)) missing.push(`slot ${id}`);
  const { MENU_ITEMS } = await import('../web/scene.js');
  for (const item of MENU_ITEMS) for (const f of ['title', 'short', 'desc']) if (!D.settingIcon(`menu.items.${item}.${f}`)) missing.push(`menu item text ${item}.${f}`);
  assert.deepEqual(missing, [], 'settings without an icon');
  for (const [kind, name] of Object.entries(D.ICON)) assert.ok(EDITOR_ICONS[name], `${kind}: ${name} is not in web/icons/editor.js`);
  // Every kind named by a setting is a kind with an icon.
  const kinds = new Set([...Object.values(D.SETTING_ICONS), ...Object.values(D.SLOT_ICONS), ...Object.values(D.PROP_ICONS.decor), ...Object.values(D.PROP_ICONS.splash), ...Object.values(D.PROP_ICONS.layer).flatMap((k) => Object.values(k))]);
  for (const k of kinds) assert.ok(D.ICON[k], `kind ${k} has no icon`);
});

test('the editor icons are what the pinned Bootstrap Icons release generates, and none reaches a theme', async () => {
  const GEN = await import('../tools/bootstrap-icons.mjs');
  const PINS = GEN.readPins(await readFile(join(root, 'tools', 'bootstrap-icons.txt'), 'utf8'));
  const { EDITOR_ICONS } = await import('../web/icons/editor.js');
  const { BI } = await import('../web/icons/bootstrap.js');
  assert.ok(PINS.editor.length > 0);
  assert.deepEqual(PINS.editor.map((p) => p.name).sort(), Object.keys(EDITOR_ICONS).sort());
  for (const { name, sha256, parts } of PINS.editor) {
    assert.equal(EDITOR_ICONS[name].sha256, sha256, name);
    assert.equal(GEN.partsHash(EDITOR_ICONS[name].parts), parts, `${name}: the path data in web/icons/editor.js is not what the pinned file generates`);
  }
  // The built-in set (what a theme may carry) is not widened by the editor's list.
  assert.deepEqual(PINS.icons.map((p) => p.name).sort(), Object.keys(BI).sort());
  // Every editor icon is used by the page.
  const D = await import('../web/defs.js');
  const used = new Set(Object.values(D.ICON));
  const sources = (await Promise.all(['app.js', 'ui.js', 'soundlib.js'].map((f) => readFile(join(root, 'web', f), 'utf8')))).join('\n');
  for (const name of Object.keys(EDITOR_ICONS)) assert.ok(used.has(name) || sources.includes(`'${name}'`), `${name} is shipped but not used`);
  // And every icon the page names is shipped (glyph() of a name it lacks
  // would draw nothing).
  for (const [, name] of sources.matchAll(/glyph\('([^']+)'/g)) assert.ok(EDITOR_ICONS[name], `${name} is drawn but not shipped`);
  for (const [, name] of sources.matchAll(/icon: '([a-z0-9-]+)'/g)) assert.ok(EDITOR_ICONS[name], `${name} is drawn but not shipped`);
});

test('every settings row in the theme groups and the part inspector shows its icon, hidden from assistive tools', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  // Open every group of the theme settings by clicking its title.
  const titles = await p.js('[...document.querySelectorAll("#inspector .insp-sec > summary")].map((s) => s.textContent)');
  assert.ok(titles.length >= 10);
  for (let i = 0; i < titles.length; i++) {
    const open = await p.js(`document.querySelectorAll("#inspector .insp-sec")[${i}].open`);
    if (!open) await p.click(`document.querySelectorAll("#inspector .insp-sec > summary")[${i}]`);
    await p.waitFor(`document.querySelectorAll("#inspector .insp-sec")[${i}].children.length > 1`, `group ${titles[i]} filled`);
  }
  const check = () => p.js(`(() => {
    const rows = [...document.querySelectorAll('#inspector .ctl')].filter((r) => r.offsetParent && r.querySelector('.ctl-label')?.textContent.trim());
    const bad = rows.filter((r) => { const i = r.querySelector('.ctl-label > svg.ctl-icon'); return !i || i.getAttribute('aria-hidden') !== 'true' || !i.querySelector('path'); });
    return { n: rows.length, bad: bad.map((r) => r.querySelector('.ctl-label').textContent) };
  })()`);
  const themeRows = await check();
  assert.ok(themeRows.n > 40, `only ${themeRows.n} rows`);
  assert.deepEqual(themeRows.bad, []);
  // The label is still the name: the icon adds nothing to it.
  assert.equal(await p.js('document.querySelector("#inspector .ctl label.ctl-label")?.textContent.length > 0'), true);
  // Every part of a screen, chosen from "Parts on this screen".
  const checkParts = async (where) => {
    const n = await p.js('document.querySelectorAll("#left .parts button").length');
    assert.ok(n >= 1, where);
    for (let i = 0; i < n; i++) {
      await p.click(`document.querySelectorAll("#left .parts button")[${i}]`);
      await p.waitFor(`document.querySelectorAll("#left .parts button")[${i}].getAttribute("aria-current") === "true"`, 'the part being selected');
      const r = await check();
      assert.deepEqual(r.bad, [], `${where}, part ${i}`);
    }
    return n;
  };
  const screen = async (n) => {
    await p.click(`document.querySelectorAll("#left .screens .side-row")[${n}]`);
    await p.waitFor(`document.querySelectorAll("#left .screens .side-row")[${n}].getAttribute("aria-current") === "true"`, 'the screen chosen');
  };
  const overlay = async (name) => {
    await p.click(`[...document.querySelectorAll("#left .overlays .side-row")].find((b) => b.querySelector(".side-name").textContent === ${JSON.stringify(name)})`);
    await p.waitFor(`document.querySelector("#left .overlays .side-row[aria-current=true] .side-name")?.textContent === ${JSON.stringify(name)}`, `${name} shown`);
  };
  const variant = async (name) => {
    await p.click('#left .combo');
    await p.click(`[...document.querySelectorAll("[role=option]")].find((o) => o.textContent === ${JSON.stringify(name)})`);
    await p.waitFor(`document.querySelector('#left .combo-name').textContent === ${JSON.stringify(name)}`, `${name} loaded`);
  };
  assert.ok((await checkParts('Paper, main menu')) >= 5);
  for (const [n, name] of [[1, 'content list'], [3, 'settings'], [5, 'passcode']]) {
    await screen(n);
    await checkParts(`Paper, ${name}`);
  }
  await screen(0);
  for (const o of ['Help', 'Volume', 'Charging', 'Boot logo']) {
    await overlay(o);
    await checkParts(`Paper, ${o}`);
  }
  await p.click('#left .overlays .side-row[aria-current=true]');
  await p.waitFor('!document.querySelector("#left .overlays .side-row[aria-current=true]")', 'the window hidden');
  // The same setting has the same icon wherever it shows: the list radius
  // in the List items part and in the theme's Lists group.
  const radiusIcon = () => p.js(`[...document.querySelectorAll('#inspector .ctl')].filter((r) => r.offsetParent && r.querySelector('.ctl-label')?.textContent.trim() === 'Corner radius').map((r) => r.querySelector('svg').dataset.icon)`);
  await p.click('[...document.querySelectorAll("#left .parts button")].find((b) => b.textContent === "List items")');
  await p.waitFor('document.querySelector("#inspector h2").textContent === "List items"', 'List items selected');
  assert.deepEqual(await radiusIcon(), ['bounding-box-circles']);
  await p.click('#inspector .insp-head .icon-btn');
  await p.waitFor('document.querySelector("#inspector h2").textContent === "Theme"', 'the theme settings');
  const lists = '[...document.querySelectorAll("#inspector .insp-sec")].find((d) => d.querySelector("summary").textContent === "Lists")';
  if (!(await p.js(`${lists}.open`))) await p.click(`${lists}.querySelector("summary")`);
  await p.waitFor(`${lists}.querySelectorAll('.ctl').length > 3`, 'the Lists group open');
  assert.deepEqual(await radiusIcon(), ['bounding-box-circles']);
  // A content grid's parts and the picture menu's layers.
  await variant('Mustard');
  await screen(1);
  await checkParts('Mustard, content grid');
  await variant('Marquee');
  await screen(0);
  await checkParts('Marquee, picture menu');
});

// ---------------------------------------------------------------- side lists

test('Screens is a list of rows: picture, name, key; chosen by click, by number keys and by arrows and Enter; one Tab stop', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  const rows = await p.js('[...document.querySelectorAll("#left .screens .side-row")].map((b) => [b.querySelector(".side-name").textContent, b.querySelector("kbd")?.textContent || "", b.getAttribute("aria-keyshortcuts") || "", Boolean(b.querySelector("canvas")), b.querySelector(".side-icon svg")?.getAttribute("aria-hidden") || ""])');
  assert.deepEqual(rows, [
    ['Main menu', '1', '1', true, ''], ['Content list', '2', '2', true, ''], ['Applications', '', '', true, ''], ['Settings', '3', '3', true, ''],
    ['Information', '', '', true, ''], ['Passcode', '4', '4', true, ''], ['Icon library', '5', '5', false, 'true'], ['Sound library', '6', '6', false, 'true'],
  ]);
  // The key cap is shown, not read as part of the name.
  assert.equal(await p.js('[...document.querySelectorAll("#left .screens kbd")].every((k) => k.getAttribute("aria-hidden") === "true")'), true);
  // One column: every row is as wide as the list.
  assert.equal(await p.js('(() => { const l = document.querySelector("#left .screens").getBoundingClientRect().width; return [...document.querySelectorAll("#left .screens .side-row")].every((b) => Math.abs(b.getBoundingClientRect().width - l) < 1); })()'), true);
  const current = () => p.js('[...document.querySelectorAll("#left .screens .side-row")].filter((b) => b.getAttribute("aria-current") === "true").map((b) => b.querySelector(".side-name").textContent)');
  const focused = () => p.js('document.activeElement.querySelector?.(".side-name")?.textContent || document.activeElement.tagName');
  assert.deepEqual(await current(), ['Main menu']);
  await p.click('document.querySelectorAll("#left .screens .side-row")[1]');
  await p.soon('document.querySelectorAll("#left .screens .side-row")[1].getAttribute("aria-current") === "true"', 'Content list chosen');
  assert.equal(await p.state('K.state.screen'), 'content');
  assert.deepEqual(await current(), ['Content list']);
  // Number keys, with the focus on the page.
  await p.clickEmpty();
  await p.key('3');
  await p.soon('document.querySelectorAll("#left .screens .side-row")[3].getAttribute("aria-current") === "true"', 'Settings chosen by 3');
  assert.equal(await p.state('K.state.screen'), 'settings');
  // Each list is one Tab stop (a vertical toolbar): Tab from Start from
  // lands on the row shown now, the next Tab leaves the list.
  assert.equal(await p.js('document.querySelector("#left .screens").getAttribute("role")'), 'toolbar');
  assert.equal(await p.js('[...document.querySelectorAll("#left .screens .side-row")].filter((b) => b.tabIndex === 0).length'), 1);
  await p.click('#left .combo');
  await p.key('Escape');
  await p.key('Tab');
  assert.equal(await p.js('document.activeElement.textContent'), 'Screens', 'the section\'s fold');
  await p.key('Tab');
  assert.equal(await focused(), 'Settings');
  // Up, down, Home and End move between rows; moving does not open.
  await p.key('ArrowUp');
  assert.equal(await focused(), 'Applications');
  await p.key('End');
  assert.equal(await focused(), 'Sound library');
  await p.key('Home');
  assert.equal(await focused(), 'Main menu');
  await p.key('ArrowDown');
  await p.key('ArrowDown');
  assert.equal(await focused(), 'Applications');
  assert.equal(await p.state('K.state.screen'), 'settings', 'moving the focus does not open');
  assert.equal(await p.state('K.state.focus.settings'), 0, 'the arrows on a row are not the console\u2019s');
  await p.key('Enter');
  await p.soon('document.querySelectorAll("#left .screens .side-row")[2].getAttribute("aria-current") === "true"', 'Applications chosen by Enter');
  assert.equal(await p.state('K.state.screen'), 'apps');
  // Tab leaves the list for the next one; Shift+Tab comes back to the row last on.
  await p.key('Tab');
  assert.equal(await p.js('document.activeElement.textContent'), 'Over the screen');
  await p.key('Tab');
  assert.equal(await p.js('document.activeElement.closest(".side-list")?.classList.contains("overlays")'), true);
  await p.key('Tab', { shift: true });
  await p.key('Tab', { shift: true });
  assert.equal(await focused(), 'Applications');
  // The libraries.
  await p.click('#left .screens .lib-link');
  await p.soon('!document.getElementById("library").hidden', 'the icon library open');
  assert.equal(await p.js('document.querySelector("#left .screens .lib-link").getAttribute("aria-current")'), 'true');
  // The thumbnails are drawn (not blank).
  await p.waitFor(`[...document.querySelectorAll('#left .screens canvas')].every((c) => { if (!c.width) return false; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] > 0; return n > c.width * c.height / 2; })`, 'the screen pictures drawn');
  assert.deepEqual(p.problems(), []);
});

test('Over the screen is a list; windows the console never shows over the screen are greyed out with the reason', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  const row = (name) => `[...document.querySelectorAll("#left .overlays .side-row")].find((b) => b.querySelector(".side-name").textContent === ${JSON.stringify(name)})`;
  assert.equal(await p.js('document.querySelectorAll("#left .overlays .side-row").length'), 15);
  assert.equal(await p.js('[...document.querySelectorAll("#left .overlays .side-row")].filter((b) => b.tabIndex === 0).length'), 1, 'one Tab stop');
  // On the main menu the progress window and the keyboard are not possible.
  assert.equal(await p.js(`${row('Progress')}.getAttribute('aria-disabled')`), 'true');
  assert.equal(await p.js(`${row('Progress')}.querySelector('.side-why').textContent`), 'Not over the Main menu');
  assert.equal(await p.js(`${row('Keyboard')}.getAttribute('aria-disabled')`), 'true');
  assert.equal(await p.js(`${row('Help')}.getAttribute('aria-disabled')`), 'false');
  assert.equal(await p.js(`${row('Help')}.querySelector('.side-why').hidden`), true);
  await p.click(row('Progress'));
  assert.equal(await p.state('K.state.overlay'), 'none', 'a greyed-out window does not open');
  await p.key('Enter');
  await p.key(' ');
  assert.equal(await p.state('K.state.overlay'), 'none', 'nor by Enter or Space');
  // Help over the main menu, then hidden by a second click.
  await p.click(row('Help'));
  await p.soon(`${row('Help')}.getAttribute('aria-current') === 'true'`, 'Help shown');
  assert.equal(await p.state('K.state.overlay'), 'help');
  await p.click(row('Help'));
  await p.soon(`${row('Help')}.getAttribute('aria-current') === 'false'`, 'Help hidden');
  // Over Settings the progress window is possible: reached by the arrows.
  await p.clickEmpty();
  await p.key('3');
  await p.soon(`${row('Progress')}.getAttribute('aria-disabled') === 'false'`, 'Progress possible over Settings');
  await p.click(row('Brightness'));
  await p.soon(`${row('Brightness')}.getAttribute('aria-current') === 'true'`, 'Brightness shown');
  await p.key('ArrowDown');
  assert.equal(await p.js('document.activeElement.querySelector(".side-name").textContent'), 'Progress');
  await p.key('Enter');
  await p.soon(`${row('Progress')}.getAttribute('aria-current') === 'true'`, 'Progress shown');
  assert.equal(await p.state('K.state.overlay'), 'progress');
  assert.deepEqual(p.problems(), []);
});

test('Start from is a drop-down list box: pictures of the variants, keys and clicks, and the question before discarding changes', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  const combo = '#left .combo';
  const activeName = () => p.js(`document.getElementById(document.querySelector('${combo}').getAttribute('aria-activedescendant'))?.textContent ?? null`);
  const isOpen = () => p.js('Boolean(document.querySelector("[role=listbox]"))');
  const onCombo = () => p.js(`document.activeElement === document.querySelector('${combo}')`);
  assert.equal(await p.js(`document.querySelector('${combo}').getAttribute('role')`), 'combobox');
  assert.equal(await p.js(`document.querySelector('${combo}').getAttribute('aria-expanded')`), 'false');
  assert.equal(await p.js(`document.querySelector('${combo} .combo-name').textContent`), 'Paper');
  assert.equal(await isOpen(), false, 'closed by default');
  // The accessible name: the label and the current variant.
  assert.equal(await p.js(`document.querySelector('${combo}').getAttribute('aria-labelledby').split(' ').map((id) => document.getElementById(id).textContent).join(' ')`), 'Start from Paper');
  // Open by click: nine options, the current one selected.
  await p.click(combo);
  await p.soon('document.querySelectorAll("[role=listbox] [role=option]").length === 9', 'the list open');
  assert.equal(await p.js(`document.querySelector('${combo}').getAttribute('aria-expanded')`), 'true');
  assert.deepEqual(await p.js('[...document.querySelectorAll("[role=option][aria-selected=true]")].map((o) => o.textContent)'), ['Paper']);
  // The tick is drawn but is not part of the option's name.
  assert.equal(await p.js('getComputedStyle(document.querySelector("[role=option][aria-selected=true]"), "::after").content'), '"✓" / ""');
  assert.equal(await activeName(), 'Paper');
  assert.equal(await onCombo(), true, 'the focus stays on the button');
  await p.waitFor(`[...document.querySelectorAll('[role=option] canvas')].every((c) => c.width > 0)`, 'the variant pictures drawn');
  // A press on the list's own padding keeps it open and the focus where it is.
  const lb = await p.box('[role=listbox]');
  await p.clickAt(lb.x + 2, lb.y + 2);
  assert.equal(await isOpen(), true, 'still open');
  assert.equal(await onCombo(), true, 'the focus stays on the button');
  // The keys of a list box.
  await p.key('End');
  assert.equal(await activeName(), 'Amber');
  await p.key('Home');
  assert.equal(await activeName(), 'Paper');
  await p.key('PageDown');
  assert.equal(await activeName(), 'Frost');
  await p.key('PageUp');
  assert.equal(await activeName(), 'Paper');
  // The page's own keys wait while the list is open: Esc only closes it,
  // digits and 6 do nothing, the arrows are not the console's.
  await p.key('3');
  await p.key('6');
  assert.equal(await p.state('K.state.screen'), 'main');
  assert.equal(await p.js('document.getElementById("sounds").hidden'), true, '6 did not open the sound library');
  await p.key('ArrowDown');
  assert.equal(await p.state('K.state.focus.main'), 0);
  assert.equal(await activeName(), 'Mustard');
  // First letters; the same letter again moves on.
  await p.key('m');
  assert.equal(await activeName(), 'Marquee');
  await p.key('m');
  assert.equal(await activeName(), 'Mustard');
  // Esc closes and keeps the variant and the selected part.
  await p.click('[...document.querySelectorAll("#left .parts button")].find((b) => b.textContent === "List items")');
  await p.soon('document.querySelector("#inspector h2").textContent === "List items"', 'a part selected');
  await p.click(combo);
  await p.soon('Boolean(document.querySelector("[role=listbox]"))', 'the list open');
  await p.key('Escape');
  assert.equal(await isOpen(), false);
  assert.deepEqual(await p.state('K.state.part?.id'), 'item', 'Esc did not reach the page');
  // A click outside closes the list and does nothing else.
  await p.click(combo);
  await p.soon('Boolean(document.querySelector("[role=listbox]"))', 'the list open');
  const view = await p.box('#view');
  await p.clickAt(view.x + view.w * 0.5, view.y + view.h * 0.06);
  await p.soon('!document.querySelector("[role=listbox]")', 'closed by a click outside');
  assert.deepEqual(await p.state('K.state.part?.id'), 'item', 'the click outside did not select another part');
  // Tab closes it without picking and moves on.
  await p.click(combo);
  await p.soon('Boolean(document.querySelector("[role=listbox]"))', 'the list open');
  await p.key('ArrowDown');
  await p.key('Tab');
  assert.equal(await isOpen(), false);
  assert.equal(await p.state('K.state.baseName'), 'Paper', 'Tab did not pick');
  await p.key('Tab', { shift: true });
  assert.equal(await onCombo(), true);
  // Space opens and picks (no changes: no question).
  await p.key(' ');
  await p.soon('Boolean(document.querySelector("[role=listbox]"))', 'opened by Space');
  await p.key('ArrowDown');
  assert.equal(await activeName(), 'Mustard');
  await p.key(' ');
  await p.soon(`document.querySelector('${combo} .combo-name').textContent === 'Mustard'`, 'Mustard picked by Space');
  assert.equal(await p.state('K.state.baseName'), 'Mustard');
  assert.equal(await p.js('Boolean(document.querySelector(".modal"))'), false, 'no question without changes');
  // Down opens, Enter picks.
  await p.key('ArrowDown');
  await p.soon('Boolean(document.querySelector("[role=listbox]"))', 'opened by the arrow key');
  assert.equal(await activeName(), 'Mustard');
  await p.key('ArrowUp');
  await p.key('Enter');
  await p.soon(`document.querySelector('${combo} .combo-name').textContent === 'Paper'`, 'Paper picked by Enter');
  // A change, then a variant: the page asks; Esc keeps everything and the
  // focus comes back to the button.
  await p.click('input.name');
  await p.key('End');
  await p.type('x');
  await p.key('Enter');
  await p.soon('(async () => (await import("/ui.js")).isDirty())()', 'the theme changed');
  await p.click(combo);
  await p.key('f');
  assert.equal(await activeName(), 'Frost');
  await p.key('Enter');
  await p.soon('Boolean(document.querySelector(".modal[role=alertdialog]"))', 'the question');
  await p.key('Escape');
  await p.soon('!document.querySelector(".modal")', 'the question closed');
  assert.equal(await p.state('K.state.baseName'), 'Paper', 'Cancel keeps everything');
  assert.equal(await p.state('K.state.theme.name'), 'Paperx');
  assert.equal(await p.js(`document.querySelector('${combo} .combo-name').textContent`), 'Paper');
  assert.equal(await onCombo(), true, 'the focus is back on the button');
  // By click this time, and discard.
  await p.click(combo);
  await p.soon('Boolean(document.querySelector("[role=listbox]"))', 'the list open');
  await p.click('[...document.querySelectorAll("[role=option]")].find((o) => o.textContent === "Noir")');
  await p.soon('Boolean(document.querySelector(".modal .danger-solid"))', 'the question');
  await p.click('.modal .danger-solid');
  await p.soon(`document.querySelector('${combo} .combo-name').textContent === 'Noir'`, 'Noir loaded');
  assert.equal(await p.state('K.state.theme.name'), 'Noir');
  assert.equal(await onCombo(), true, 'the focus is back on the button');
  assert.deepEqual(p.problems(), []);
});

test('the editor is marked usable only with a frame drawn, and also when a library is open as loading ends', T, async (t) => {
  // A plain load: at "ready" the preview holds a drawn frame.
  const p = await page(t);
  if (!p) return;
  assert.equal(await p.js(`(() => { const c = document.getElementById('view'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] === 255; return n === c.width * c.height; })()`), true, 'the first frame is drawn');
  assert.deepEqual(p.problems(), []);
  // The icon library opened (key 5) while the variants are held back.
  let release;
  const q = await page(t, { ready: false, before: ({ hold }) => (release = hold(/^\/variants\//)) });
  await q.waitFor('Boolean(document.querySelector("#left .screens .side-row"))', 'the page built');
  assert.notEqual(await q.js('document.documentElement.dataset.editor'), 'ready', 'not ready before the variants');
  await q.clickEmpty();
  await q.key('5');
  await q.soon('!document.getElementById("library").hidden', 'the icon library open');
  release();
  await q.ready();
  assert.equal(await q.js('document.getElementById("library").hidden'), false);
  assert.deepEqual(q.problems(), []);
});
