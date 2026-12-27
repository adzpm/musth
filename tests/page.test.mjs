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
// Every test ends with no page error, console error or CSP violation,
// unless it makes one on purpose (problems: true).
async function page(t, opts = {}) {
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
  t.after(async () => {
    const seen = p.problems();
    await p.close();
    if (!opts.problems) assert.deepEqual(seen, [], 'the page logged no error');
  });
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
  // The variant this test walks through, chosen here (a first visit opens with another).
  const p = await page(t, { variant: '1-paper.json' });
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
    await p.soon(`document.querySelector("#left .overlays .side-row[aria-pressed=true] .side-name")?.textContent === ${JSON.stringify(name)}`, `${name} shown`);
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
  await p.click('#left .overlays .side-row[aria-pressed=true]');
  await p.waitFor('!document.querySelector("#left .overlays .side-row[aria-pressed=true]")', 'the window hidden');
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
  // The rows are switches: pressed while their window is shown.
  assert.equal(await p.js('[...document.querySelectorAll("#left .overlays .side-row")].every((b) => b.getAttribute("aria-pressed") === "false" && !b.hasAttribute("aria-current"))'), true);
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
  await p.soon(`${row('Help')}.getAttribute('aria-pressed') === 'true'`, 'Help shown');
  assert.equal(await p.state('K.state.overlay'), 'help');
  await p.click(row('Help'));
  await p.soon(`${row('Help')}.getAttribute('aria-pressed') === 'false'`, 'Help hidden');
  // Over Settings the progress window is possible: reached by the arrows.
  await p.clickEmpty();
  await p.key('3');
  await p.soon(`${row('Progress')}.getAttribute('aria-disabled') === 'false'`, 'Progress possible over Settings');
  await p.click(row('Brightness'));
  await p.soon(`${row('Brightness')}.getAttribute('aria-pressed') === 'true'`, 'Brightness shown');
  await p.key('ArrowDown');
  assert.equal(await p.js('document.activeElement.querySelector(".side-name").textContent'), 'Progress');
  await p.key('Enter');
  await p.soon(`${row('Progress')}.getAttribute('aria-pressed') === 'true'`, 'Progress shown');
  assert.equal(await p.state('K.state.overlay'), 'progress');
  assert.deepEqual(p.problems(), []);
});

test('Start from is a drop-down list box: pictures of the variants, keys and clicks, and the question before discarding changes', T, async (t) => {
  // The variant this test walks through, chosen here (a first visit opens with another).
  const p = await page(t, { variant: '1-paper.json' });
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

test('Start from: a press outside that no click follows holds nothing back (a right-button press, then Enter on a row)', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  await p.click('#left .combo');
  await p.soon('Boolean(document.querySelector("[role=listbox]"))', 'the list open');
  // A right-button press on the bar above the preview: the list closes.
  const bar = await p.box('.stage-bar .spacer');
  await p.b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bar.cx, y: bar.cy });
  await p.b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: bar.cx, y: bar.cy, button: 'right', buttons: 2, clickCount: 1 });
  await p.b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bar.cx, y: bar.cy, button: 'right', buttons: 0, clickCount: 1 });
  await p.soon('!document.querySelector("[role=listbox]")', 'the list closed');
  // The Passcode row by the keyboard; Enter opens it at once.
  await p.js('document.querySelector("#left .combo").focus()');
  await p.key('Tab');
  await p.key('Tab');
  await p.key('End');
  await p.key('ArrowUp');
  await p.key('ArrowUp');
  assert.equal(await p.js('document.activeElement.querySelector(".side-name")?.textContent'), 'Passcode');
  await p.key('Enter');
  await p.soon('document.querySelectorAll("#left .screens .side-row")[5].getAttribute("aria-current") === "true"', 'Passcode opened by the first Enter');
  // And a left press outside still swallows its own click, once.
  await p.click('#left .combo');
  await p.soon('Boolean(document.querySelector("[role=listbox]"))', 'the list open');
  await p.click('document.querySelectorAll("#left .screens .side-row")[1]');
  await p.soon('!document.querySelector("[role=listbox]")', 'the list closed');
  assert.equal(await p.state('K.state.screen'), 'passcode', 'the click that closed the list did nothing else');
  await p.click('document.querySelectorAll("#left .screens .side-row")[1]');
  await p.soon('document.querySelectorAll("#left .screens .side-row")[1].getAttribute("aria-current") === "true"', 'the next click works');
});

test('the editor is marked usable only once its first frame is drawn: not while the font that frame needs is held', T, async (t) => {
  // The first-visit variant's font is needed for the first frame after the
  // variants come in; the frame drawn before them used the default font,
  // which must be another for this to mean anything.
  const { FIRST_VARIANT, DEFAULT_THEME } = await import('../web/scheme.js');
  const font = JSON.parse(await readFile(join(root, 'web', 'variants', FIRST_VARIANT), 'utf8')).font.id;
  assert.notEqual(font, DEFAULT_THEME.font.id);
  let release;
  const p = await page(t, { ready: false, before: ({ hold }) => (release = hold(new RegExp(`^/fonts/${font}/`))) });
  if (!p) return;
  await p.waitFor('document.getElementById("boot-step").textContent === "Drawing the first frame…"', 'the variants in, the first frame asked for');
  assert.notEqual(await p.js('document.documentElement.dataset.editor'), 'ready', 'not ready while the frame cannot be drawn');
  assert.equal(await p.js('getComputedStyle(document.getElementById("top")).visibility'), 'hidden');
  release();
  await p.ready();
  // The frame on the preview is the first-visit variant's, as the engine
  // draws it now.
  const same = await p.js(`(async () => { const K = await import('/ui.js'); const c = document.createElement('canvas'); await K.draw(c, { live: true }); const a = c.getContext('2d').getImageData(0, 0, 640, 480).data; const b = document.getElementById('view').getContext('2d').getImageData(0, 0, 640, 480).data; let d = 0; for (let i = 0; i < a.length; i++) d += a[i] !== b[i]; return d; })()`);
  assert.equal(same, 0, 'the preview holds the first frame of the theme');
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

// ---------------------------------------------------------------- the first visit

test('the first-visit variant is declared once, in scheme.js, and is Mustard, listed where it was', async () => {
  const { FIRST_VARIANT } = await import('../web/scheme.js');
  assert.equal(FIRST_VARIANT, '2-mustard.json');
  const listed = JSON.parse(await readFile(join(root, 'web', 'variants', 'index.json'), 'utf8'));
  assert.equal(listed.indexOf(FIRST_VARIANT), 1, 'Start from keeps its order: Mustard second');
  assert.equal(JSON.parse(await readFile(join(root, 'web', 'variants', FIRST_VARIANT), 'utf8')).name, 'Mustard');
});

test('a first visit opens with Mustard: the theme, its name in the bar, Start from, the screen pictures, and nothing to undo or to ask about', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  const { FIRST_VARIANT } = await import('../web/scheme.js');
  // The theme is the variant as it is, not a change.
  assert.equal(await p.js(`(async () => { const K = await import('/ui.js'); const S = await import('/scheme.js'); const v = S.normalize(await (await fetch('variants/${FIRST_VARIANT}')).json()); return JSON.stringify(K.state.theme) === JSON.stringify(v) && JSON.stringify(K.state.base) === JSON.stringify(v); })()`), true);
  assert.equal(await p.state('K.state.baseName'), 'Mustard');
  assert.equal(await p.state('K.isDirty()'), false);
  assert.equal(await p.js('document.querySelector("input.name").value'), 'Mustard');
  assert.equal(await p.js('document.querySelector("#left .combo .combo-name").textContent'), 'Mustard');
  assert.equal(await p.js('[...document.querySelectorAll("#top .history-btn")].find((b) => b.textContent === "Undo").disabled'), true, 'nothing to undo');
  // The screen list's pictures are Mustard's.
  await p.waitFor(`(async () => {
    const K = await import('/ui.js');
    const row = document.querySelector('#left .screens .side-row canvas');
    if (!row.width) return false;
    const c = document.createElement('canvas');
    await K.draw(c, { screen: 'main', overlay: 'none', scale: 0.2 });
    if (c.width !== row.width || c.height !== row.height) return false;
    const a = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const b = row.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    return a.every((x, i) => x === b[i]);
  })()`, 'the main menu picture drawn from Mustard');
  // Start from: the same nine in the same order, Mustard chosen.
  await p.click('#left .combo');
  await p.soon('document.querySelectorAll("[role=listbox] [role=option]").length === 9', 'the list open');
  const names = await Promise.all(JSON.parse(await readFile(join(root, 'web', 'variants', 'index.json'), 'utf8')).map(async (f) => JSON.parse(await readFile(join(root, 'web', 'variants', f), 'utf8')).name));
  assert.deepEqual(await p.js('[...document.querySelectorAll("[role=option]")].map((o) => o.textContent)'), names);
  assert.deepEqual(await p.js('[...document.querySelectorAll("[role=option][aria-selected=true]")].map((o) => o.textContent)'), ['Mustard']);
  // Picking another asks nothing: Mustard was not a change.
  await p.click('[...document.querySelectorAll("[role=option]")].find((o) => o.textContent === "Paper")');
  await p.soon('document.querySelector("#left .combo .combo-name").textContent === "Paper"', 'Paper picked');
  assert.equal(await p.js('Boolean(document.querySelector(".modal"))'), false, 'no question');
  assert.equal(await p.state('K.state.baseName'), 'Paper');
});

test('a browser that kept a draft opens with it, unchanged or changed, not with the first-visit variant', T, async (t) => {
  const p = await page(t, { variant: '1-paper.json' });
  if (!p) return;
  assert.equal(await p.state('K.state.baseName'), 'Paper');
  assert.equal(await p.state('K.state.theme.name'), 'Paper');
  assert.equal(await p.state('K.isDirty()'), false);
  const paper = JSON.parse(await readFile(join(root, 'web', 'variants', '1-paper.json'), 'utf8'));
  const draft = JSON.stringify({ theme: { ...paper, name: 'Mine' }, base: paper, baseName: 'Paper', dirty: true });
  const q = await page(t, { script: `localStorage.getItem('musth.page.v2:' + location.pathname) || localStorage.setItem('musth.page.v2:' + location.pathname, ${JSON.stringify(draft)});` });
  if (!q) return;
  assert.equal(await q.state('K.state.theme.name'), 'Mine');
  assert.equal(await q.state('K.state.baseName'), 'Paper');
  assert.equal(await q.state('K.isDirty()'), true);
  assert.equal(await q.js('document.querySelector("#left .combo .combo-name").textContent'), 'Paper');
});

// ---------------------------------------------------------------- top bar

test('the top bar: every control names what it does, in groups; the Console and Help menus open, move by keys and close', T, async (t) => {
  // The variant this test walks through, chosen here (a first visit opens with another).
  const p = await page(t, { console: 'usb', variant: '1-paper.json' });
  if (!p) return;
  // No button in the bar is only an icon: each has visible words.
  const bare = await p.js(`[...document.querySelectorAll('#top button')].filter((b) => b.offsetParent && !b.textContent.trim()).map((b) => b.outerHTML.slice(0, 80))`);
  assert.deepEqual(bare, []);
  assert.deepEqual(await p.js(`[...document.querySelectorAll('#top [role=group]')].map((g) => g.getAttribute('aria-label'))`), ['Theme', 'Theme file', 'Console']);
  const visible = await p.js(`[...document.querySelectorAll('#top button')].filter((b) => b.offsetParent).map((b) => b.textContent.trim().replace(/\\s+/g, ' '))`);
  for (const want of ['Undo', 'Redo', 'Open…', 'Save', 'Export .muxthm', 'Messages', 'Help']) assert.ok(visible.includes(want), `${want} in ${visible}`);
  assert.ok(visible.some((v) => v.startsWith('Console')), 'the Console menu');
  assert.ok(visible.includes('Connect…') || visible.includes('Send to console'), 'the console action');
  // The Console menu: its status on top, then its actions as menu items.
  await p.click('#top .console-btn');
  await p.soon('Boolean(document.querySelector(".pop [role=menu]"))', 'the Console menu open');
  assert.equal(await p.js('document.querySelector("#top .console-btn").getAttribute("aria-expanded")'), 'true');
  const items = await p.js('[...document.querySelectorAll(".pop [role=menuitem]")].map((b) => b.textContent)');
  for (const want of ['How to connect a console…', 'Capture console screen', 'Put back the theme from before', 'Choose another console…', 'Forget this console now', 'Check again']) assert.ok(items.includes(want), `${want} in ${items}`);
  assert.equal(await p.js('Boolean(document.querySelector(".pop [role=menuitemcheckbox]"))'), true, 'Remember this console');
  assert.ok((await p.js('document.querySelector(".pop .menu-status").textContent')).length > 5);
  // The focus is on the first item it can take (with no console, the
  // guide); the arrows move.
  assert.equal(await p.js('document.activeElement.textContent'), 'How to connect a console…');
  await p.key('ArrowDown');
  assert.equal(await p.js('document.activeElement.textContent'), 'Choose another console…');
  await p.key('ArrowDown');
  assert.equal(await p.js('document.activeElement.textContent'), 'Forget this console now');
  await p.key('Escape');
  await p.waitFor('!document.querySelector(".pop")', 'the menu closed');
  assert.equal(await p.js('document.activeElement === document.querySelector("#top .console-btn")'), true, 'the focus goes back to the button');
  assert.equal(await p.js('document.querySelector("#top .console-btn").getAttribute("aria-expanded")'), 'false');
  // Help, opened from the keyboard: the keys, as the old page menu had them.
  await p.js('document.querySelector("#top .help-btn").focus()');
  await p.key('Enter');
  await p.waitFor('Boolean(document.querySelector(".pop .help-menu"))', 'the Help menu open');
  const keys = await p.js('[...document.querySelectorAll(".pop .keys dt")].map((d) => d.textContent)');
  assert.ok(keys.includes('/') && keys.includes('Esc') && keys.includes('5') && keys.includes('6'), String(keys));
  // A second click on its button closes it.
  await p.click('#top .help-btn');
  await p.waitFor('!document.querySelector(".pop")', 'the Help menu closed');
  // The actions still work: a change, Undo and Redo by their buttons, / finds.
  await p.click('input.name');
  await p.key('End');
  await p.type('z');
  await p.key('Enter');
  await p.waitFor('(async () => (await import("/ui.js")).state.theme.name === "Paperz")()', 'the name changed');
  await p.click('[...document.querySelectorAll("#top .history-btn")].find((b) => b.textContent === "Undo")');
  await p.waitFor('document.querySelector("input.name").value === "Paper"', 'undone');
  await p.click('[...document.querySelectorAll("#top .history-btn")].find((b) => b.textContent === "Redo")');
  await p.waitFor('document.querySelector("input.name").value === "Paperz"', 'redone');
  await p.clickEmpty();
  await p.key('/');
  assert.equal(await p.js('document.activeElement === document.querySelector("#top .find input")'), true);
  assert.deepEqual(p.problems(), []);
});

test('the top bar fits a narrow window with every control still there', T, async (t) => {
  // The WebUSB page at 1000 px, the narrowest the page is made for: the
  // bar has folded the file actions into File.
  const p = await page(t, { width: 1000, height: 760, console: 'usb' });
  if (!p) return;
  assert.equal(barOk(await p.js(BAR_CHECK)), true, 'nothing cut off or drawn over');
  const shown = await p.js(`[...document.querySelectorAll('#top button')].filter((b) => b.offsetParent).map((b) => b.getAttribute('aria-label') || b.textContent.trim())`);
  for (const want of ['Undo', 'Redo', 'File', 'Messages', 'Help']) assert.ok(shown.some((v) => v.startsWith(want)), `${want} in ${shown}`);
  // The file actions, folded into the File menu, and reached by keys.
  await p.js('document.querySelector("#top .file-menu-btn").focus()');
  await p.key('Enter');
  await p.soon('Boolean(document.querySelector(".pop [role=menu][aria-label=\'Theme file\']"))', 'the File menu open');
  assert.deepEqual(await p.js('[...document.querySelectorAll(".pop [role=menuitem]")].map((b) => b.textContent)'), ['Open…', 'Save', 'Export .muxthm']);
  assert.equal(await p.js('document.activeElement.textContent'), 'Open…');
  await p.key('End');
  assert.equal(await p.js('document.activeElement.textContent'), 'Export .muxthm');
  await p.key('Escape');
  assert.ok(shown.some((v) => v.startsWith('Console')));
  // The right end of the bar stays inside the window.
  const r = await p.box('#top .top-page');
  assert.ok(r.x + r.w <= 1000, `${r.x + r.w}`);
});

// ---------------------------------------------------------------- messages

test('messages: an error from opening a wrong file appears with its kind, subject and time; the count; read on opening; Clear', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'musth-page-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'not-a-theme.json');
  await writeFile(file, 'this is not JSON\n');
  const count = () => p.js('document.querySelector("#top .messages-btn .count").hidden ? "" : document.querySelector("#top .messages-btn .count").textContent');
  assert.equal(await count(), '');
  // The preview's long note is gone from above the preview.
  assert.equal(await p.js('Boolean(document.querySelector(".preview-note"))'), false);
  await p.chooseFile('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Open…")', file);
  await p.waitFor(`document.querySelector("#top .messages-btn .count").textContent === "1"`, 'the count of unread errors');
  assert.equal(await p.js('document.querySelector("#top .messages-btn .count").classList.contains("has-errors")'), true);
  assert.match(await p.js('document.querySelector("#top .messages-btn").getAttribute("aria-label")'), /1 unread error/);
  // The toast shows it for a moment too.
  assert.match(await p.js('document.querySelector(".toast")?.textContent || ""'), /not-a-theme\.json is not a musth theme file/);
  // A note (Start from) does not add to the count.
  await p.click('#left .combo');
  await p.click('[...document.querySelectorAll("[role=option]")].find((o) => o.textContent === "Rail")');
  await p.waitFor(`document.querySelector('#left .combo-name').textContent === 'Rail'`, 'Rail loaded');
  assert.equal(await count(), '1');
  // The panel: newest first, kind, subject, time.
  await p.click('#top .messages-btn');
  await p.waitFor('Boolean(document.querySelector(".messages[role=dialog]"))', 'the panel open');
  const rows = await p.js(`[...document.querySelectorAll('.messages .msg')].map((m) => ({ kind: m.dataset.kind, text: m.querySelector('.msg-text').textContent, about: m.querySelector('.msg-about').textContent, time: m.querySelector('time').dateTime }))`);
  assert.equal(rows[0].kind, 'info');
  assert.match(rows[0].text, /Note: Started from Rail/);
  assert.equal(rows[0].about, 'Theme');
  const err = rows.find((r) => r.kind === 'error');
  assert.ok(err, JSON.stringify(rows));
  assert.match(err.text, /^Error: not-a-theme\.json is not a musth theme file/);
  assert.equal(err.about, 'File');
  assert.ok(!Number.isNaN(Date.parse(err.time)));
  assert.ok(rows.indexOf(err) > 0, 'older below');
  // Opening it marks them read.
  await p.waitFor('document.querySelector("#top .messages-btn .count").hidden', 'the count cleared');
  // Esc closes it; Clear empties it.
  await p.key('Escape');
  await p.waitFor('!document.querySelector(".messages")', 'the panel closed');
  await p.click('#top .messages-btn');
  await p.waitFor('Boolean(document.querySelector(".messages"))', 'the panel open');
  await p.click('[...document.querySelectorAll(".messages-head button")].find((b) => b.textContent === "Clear")');
  await p.click('#top .messages-btn');
  await p.waitFor('Boolean(document.querySelector(".messages"))', 'the panel open');
  assert.equal(await p.js('document.querySelectorAll(".messages .msg").length'), 0);
  assert.equal(await p.js('document.querySelector(".messages .msg-empty").hidden'), false);
  assert.equal(await p.js('[...document.querySelectorAll(".messages-head button")].find((b) => b.textContent === "Clear").disabled'), true);
  assert.deepEqual(p.problems(), []);
});

test('messages: what the preview could not draw the console\u2019s way is a note in the panel, not a line above the preview', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  // The terminal overlay says it shows a stand-in for the console's font.
  await p.click('[...document.querySelectorAll("#left .overlays .side-row")].find((b) => b.querySelector(".side-name").textContent === "Terminal")');
  await p.waitFor('(async () => (await import("/messages.js")).list().some((m) => m.about.startsWith("Preview")))()', 'a preview note');
  await p.click('#top .messages-btn');
  await p.waitFor('Boolean(document.querySelector(".messages .msg-info"))', 'the note listed');
  assert.match(await p.js('document.querySelector(".messages .msg-info .msg-about").textContent'), /^Preview: /);
  assert.equal(await p.js('document.querySelector("#top .messages-btn .count").hidden'), true, 'notes are not counted');
});

// ---------------------------------------------------------------- loading screen

test('the loading screen: shown while the editor loads, gone the moment it is usable', T, async (t) => {
  let release;
  const p = await page(t, { ready: false, before: ({ hold }) => (release = hold(/^\/render\.js$/)) });
  if (!p) return;
  // The editor's code is held back: the loading screen appears, the
  // half-built editor stays hidden.
  await p.waitFor('getComputedStyle(document.querySelector(".boot-card")).opacity === "1"', 'the loading screen shown');
  assert.equal(await p.js('getComputedStyle(document.getElementById("top")).visibility'), 'hidden');
  assert.match(await p.js('document.getElementById("boot-step").textContent'), /Loading/);
  assert.equal(await p.js('document.querySelector(".boot-card").getAttribute("role")'), 'status');
  release();
  await p.ready();
  assert.equal(await p.js('getComputedStyle(document.getElementById("boot")).display'), 'none');
  assert.equal(await p.js('getComputedStyle(document.getElementById("top")).visibility'), 'visible');
  assert.equal(await p.js('document.querySelectorAll("[role=option], #left .combo").length > 0'), true);
  // On a fast load it never shows: it fades in only after a moment.
  const delay = await p.js('getComputedStyle(document.querySelector(".boot-card")).animationDelay');
  assert.ok(parseFloat(delay) >= 0.3, delay);
  assert.deepEqual(p.problems(), []);
});

test('the loading screen with reduced motion: no sliding bar, and it still appears on a slow load', T, async (t) => {
  let release;
  const p = await page(t, { ready: false, reducedMotion: true, before: ({ hold }) => (release = hold(/^\/scheme\.js$/)) });
  if (!p) return;
  await p.waitFor('getComputedStyle(document.querySelector(".boot-card")).opacity === "1"', 'the loading screen shown');
  assert.equal(await p.js('getComputedStyle(document.querySelector(".boot-bar span")).animationName'), 'none');
  release();
  await p.ready();
});

test('the loading screen says what failed and how to retry: a module that does not load, then a reload that works', T, async (t) => {
  const p = await page(t, { ready: false, broken: ['/scheme.js'], problems: true });
  if (!p) return;
  await p.waitFor('document.documentElement.dataset.editor === "failed"', 'the failure', 20000);
  await p.waitFor('!document.getElementById("boot-failed").hidden', 'the failure shown');
  const why = await p.js('document.getElementById("boot-why").textContent');
  assert.match(why, /scheme\.js \(404\)/);
  assert.equal(await p.js('getComputedStyle(document.querySelector(".boot-card")).display'), 'none');
  assert.equal(await p.js('document.activeElement.id'), 'boot-retry');
  assert.equal(await p.js('document.getElementById("boot-failed").getAttribute("role")'), 'alert');
  // The file is back: Reload starts the editor.
  p.broken.clear();
  await p.click('#boot-retry');
  await p.ready();
  assert.equal(await p.js('getComputedStyle(document.getElementById("boot")).display'), 'none');
});

test('the loading screen says so when the variants cannot be loaded', T, async (t) => {
  const p = await page(t, { ready: false, broken: ['/variants/index.json'], problems: true });
  if (!p) return;
  await p.waitFor('!document.getElementById("boot-failed").hidden', 'the failure shown');
  assert.match(await p.js('document.getElementById("boot-why").textContent'), /variants could not be loaded \(variants\/index\.json answered 404\)/);
});

test('messages.js: a condition replaces itself and goes when it ends; events stay until cleared; only warnings and errors count', async () => {
  const M = await import('../web/messages.js');
  M.clear();
  const at = new Date(2026, 0, 2, 3, 4, 5);
  M.post('info', 'a note', { now: at });
  M.post('warning', 'too large', { key: 'storage', about: 'Kept draft', now: at });
  M.post('warning', 'too large', { key: 'storage', about: 'Kept draft', now: at });
  assert.equal(M.list().length, 2, 'the same condition again changes nothing');
  assert.deepEqual(M.unread(), { count: 1, errors: 0 });
  M.post('error', 'broke', { now: at });
  assert.deepEqual(M.list().map((m) => m.text), ['broke', 'too large', 'a note'], 'newest first');
  assert.deepEqual(M.unread(), { count: 2, errors: 1 });
  M.markRead();
  assert.deepEqual(M.unread(), { count: 0, errors: 0 });
  M.post('warning', 'still too large', { key: 'storage', about: 'Kept draft', now: at });
  assert.equal(M.list()[0].text, 'still too large');
  assert.equal(M.list().filter((m) => m.key === 'storage').length, 1);
  assert.deepEqual(M.unread(), { count: 1, errors: 0 });
  M.drop('storage');
  assert.deepEqual(M.list().map((m) => m.text), ['broke', 'a note']);
  assert.equal(M.clockTime(at), '03:04:05');
  assert.throws(() => M.post('loud', 'x'));
  M.clear();
  assert.equal(M.list().length, 0);
});

// ---------------------------------------------------------------- the bar and the console, in every state

const CONNECTED = { state: 'ok', connected: true, adb: true, serial: 'X1', link: 1, active: 'musth-a-really-long-theme-name-here', font: '1', glyphOverrides: {}, settings: {}, installing: null, lastInstall: null };
const UNAUTHORIZED = { state: 'unauthorized', adb: true, connected: false, message: 'device is unauthorized' };

// The bar's own check, in the page, a frame after any change: whether it
// overflows, any control is past its edge or two are drawn over each
// other; whether one step fewer would also fit (it must not: the console's
// short state and the rest show whenever there is room); and whether the
// steps hold still over the next frames when nothing changes (sampled at
// each frame, after poking the bar's contents with the same text).
const BAR_CHECK = `(async () => {
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  await frame();
  await frame();
  const t = document.getElementById('top');
  const measure = () => {
    const edge = t.getBoundingClientRect().right - parseFloat(getComputedStyle(t).paddingRight) + 0.5;
    const all = [...t.querySelectorAll('button, input, .storage-warn')].filter((e) => e.offsetParent && !e.parentElement.closest('.storage-warn'));
    const boxes = all.map((e) => ({ e, r: e.getBoundingClientRect() }));
    const name = (e) => (e.getAttribute('aria-label') || e.textContent || e.className).trim().slice(0, 24);
    const past = boxes.filter((b) => b.r.right > edge).map((b) => name(b.e));
    const overlaps = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].r;
      const b = boxes[j].r;
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (x > 0.5 && y > 0.5) overlaps.push(name(boxes[i].e) + ' / ' + name(boxes[j].e));
    }
    return { over: t.scrollWidth - t.clientWidth, past, overlaps };
  };
  const now = measure();
  const steps = [...t.classList].filter((c) => c.startsWith('fold-'));
  let fewerFits = false;
  if (steps.length) {
    const last = steps[steps.length - 1];
    t.classList.remove(last);
    const m = measure();
    fewerFits = m.over <= 0 && !m.past.length && !m.overlaps.length;
    t.classList.add(last);
  }
  const ct = t.querySelector('.console-text');
  if (ct) ct.textContent = ct.textContent;
  const seen = new Set();
  for (let i = 0; i < 5; i++) {
    await frame();
    seen.add([...t.classList].filter((c) => c.startsWith('fold-')).join(' '));
  }
  return { ...now, steps, fewerFits, stable: seen.size === 1 && [...seen][0] === steps.join(' ') };
})()`;
const barOk = (c) => c.over <= 0 && !c.past.length && !c.overlaps.length && !c.fewerFits && c.stable;

// A small seeded random source, so that a failing combination can be run
// again: MUSTH_BAR_SEED=<seed>.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

test('the top bar fits by construction: random theme names, console states, counts, the draft mark and widths from 1000 to 1600 px', { timeout: 600000 }, async (t) => {
  const seed = Number(process.env.MUSTH_BAR_SEED) || Math.floor(Math.random() * 2 ** 31);
  const rand = rng(seed);
  const pick = (xs) => xs[Math.floor(rand() * xs.length)];
  const words = (n) => Array.from({ length: n }, () => pick(['moss', 'amber', 'a', 'very', 'long', 'theme', 'name', 'night', 'paper', 'x'])).join('-');
  let status = { state: 'no-device', adb: true, connected: false };
  const pages = {
    off: await page(t, { console: 'off', problems: true }),
    usb: await page(t, { console: 'usb', problems: true }),
    server: await page(t, { console: 'server', api: { '/api/console': () => status }, problems: true }),
  };
  if (!pages.off) return;
  const consoles = {
    off: [null],
    usb: [null],
    server: ['connected', 'unauthorized', 'offline', 'no-adb', 'error', 'no-device'],
  };
  for (let i = 0; i < 90; i++) {
    const kind = pick(Object.keys(pages));
    const p = pages[kind];
    const con = pick(consoles[kind]);
    const combo = {
      kind,
      console: con,
      active: con === 'connected' ? `musth-${words(1 + Math.floor(rand() * 8))}` : '',
      name: words(1 + Math.floor(rand() * 6)).slice(0, 48),
      count: pick([0, 1, 99]),
      mark: rand() < 0.5,
      width: 1000 + Math.floor(rand() * 601),
    };
    if (kind === 'server') {
      status = con === 'connected'
        ? { state: 'ok', connected: true, adb: true, serial: 'X1', link: 1, active: combo.active, font: '1', glyphOverrides: {}, settings: {}, installing: null, lastInstall: null }
        : { state: con, adb: con !== 'no-adb', connected: false, message: `device is ${con}` };
      await p.state('K.checkConsole()');
    }
    // The contents as the page would show them: the theme's name, warnings
    // to count, and the draft mark.
    await p.js(`(async () => {
      const K = await import('/ui.js');
      const M = await import('/messages.js');
      K.commit({ ...K.state.theme, name: ${JSON.stringify(combo.name)} });
      M.clear();
      for (let i = 0; i < ${combo.count}; i++) M.post('warning', 'warning ' + i);
      document.querySelector('#top .storage-warn').hidden = ${!combo.mark};
    })()`);
    await p.resize(combo.width);
    const c = await p.js(BAR_CHECK);
    assert.ok(barOk(c), `seed ${seed}, combination ${i}: ${JSON.stringify(combo)} → ${JSON.stringify(c)}`);
    // And as the browser's layout reads it, apart from the page's measure.
    const ind = await p.barBoxes();
    assert.ok(ind.controls >= 6 && !ind.past.length && !ind.overlaps.length, `seed ${seed}, combination ${i}: ${JSON.stringify(combo)} → by the box model ${JSON.stringify(ind)}`);
  }
});

test('the top bar in the cases a review found, every pixel across them: a count with a connected console, a console not authorised, a theme too large to keep', { timeout: 600000 }, async (t) => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'musth-page-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const big = await bigTheme(dir);
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const cases = [
    ['connected, a long name, one unread warning (its own icon sizes)', { console: 'server', api: { '/api/console': { ...CONNECTED, glyphOverrides: { list: 48 } } } }, range(1395, 1430)],
    ['local server, not authorised', { console: 'server', api: { '/api/console': UNAUTHORIZED } }, range(1280, 1375)],
    ['WebUSB, a theme too large to keep', { console: 'usb', big: true }, range(1280, 1365)],
    ['connected, a long name, too large to keep', { console: 'server', api: { '/api/console': CONNECTED }, big: true }, range(1280, 1475).filter((w) => w % 2 === 0)],
  ];
  for (const [name, o, widths] of cases) {
    const p = await page(t, { ...o, problems: true });
    if (!p) return;
    await p.waitFor('!document.querySelector("#top .console-text") || document.querySelector("#top .console-text").textContent !== "checking…"', 'the console checked');
    if (o.big) {
      await p.chooseFile('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Open…")', big);
      await p.waitFor('!document.querySelector("#top .storage-warn").hidden', 'the too-large mark');
    }
    for (const w of widths) {
      await p.resize(w);
      const c = await p.js(BAR_CHECK);
      assert.ok(barOk(c), `${name} at ${w} px: ${JSON.stringify(c)}`);
      const ind = await p.barBoxes();
      assert.ok(!ind.past.length && !ind.overlaps.length, `${name} at ${w} px, by the box model: ${JSON.stringify(ind)}`);
    }
    // Help and the console's action are there at the narrowest.
    await p.resize(1000);
    assert.equal(barOk(await p.js(BAR_CHECK)), true);
    assert.equal(await p.js('Boolean([...document.querySelectorAll("#top button")].find((b) => b.offsetParent && b.textContent.startsWith("Help")))'), true, `${name}: Help`);
  }
});

test('an open menu follows its button when the bar refits, and a change of a control\'s style alone refits the bar', T, async (t) => {
  const p = await page(t, { console: 'usb', width: 1300 });
  if (!p) return;
  await p.click('#top .console-btn');
  await p.soon('Boolean(document.querySelector(".pop [role=menu]"))', 'the Console menu open');
  const gap = () => p.js('(async () => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const a = document.querySelector("#top .console-btn").getBoundingClientRect(); const m = document.querySelector(".pop").getBoundingClientRect(); return { dx: Math.round(m.left - a.left), dy: Math.round(m.top - a.bottom), x: Math.round(a.left) }; })()');
  const before = await gap();
  // The count grows (more warnings arrive): the button moves, the menu with it.
  await p.js('(async () => { const M = await import("/messages.js"); for (let i = 0; i < 99; i++) M.post("warning", "w" + i); })()');
  const after = await gap();
  assert.notEqual(after.x, before.x, 'the button moved');
  assert.deepEqual([after.dx, after.dy], [before.dx, before.dy], 'the menu kept its place under the button');
  assert.equal(await p.js('Boolean(document.querySelector(".pop [role=menu]"))'), true, 'and stays open');
  await p.key('Escape');
  // A style change alone (a wider label) is fitted too.
  await p.resize(1100);
  const fits = async () => { const ind = await p.barBoxes(); return !ind.past.length && !ind.overlaps.length; };
  assert.equal(await fits(), true);
  const steps = Number(await p.js('document.getElementById("top").dataset.fold'));
  await p.js('document.querySelector("#top .help-btn span").style.paddingLeft = "90px"');
  assert.equal(await fits(), true, 'refitted after the style change');
  assert.ok(Number(await p.js('document.getElementById("top").dataset.fold')) > steps, 'with more steps');
  assert.equal(barOk(await p.js(BAR_CHECK)), true);
});

test('the console\u2019s short state shows whenever there is room for it, and goes back to the steps when there is not', T, async (t) => {
  const p = await page(t, { console: 'server', api: { '/api/console': UNAUTHORIZED }, problems: true });
  if (!p) return;
  await p.soon('document.querySelector("#top .console-text").textContent === "not authorised"', 'the short state');
  const visible = () => p.js('(async () => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return Boolean(document.querySelector("#top .console-text").offsetParent); })()');
  await p.resize(1500);
  assert.equal(await visible(), true);
  await p.resize(1000);
  assert.equal(await visible(), false, 'no room at 1000 px');
  // Room again: the draft mark gone and a narrower bar than before.
  await p.resize(1500);
  assert.equal(await visible(), true, 'back when there is room');
});

test('crossing a step of the bar: an open File menu closes and the focus goes to the buttons; the focus on a hidden button goes to the File menu', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  // Where the bar folds the file actions into File, as measured by the page.
  const folded = () => p.js('(async () => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return Boolean(document.querySelector("#top .file-menu-btn").offsetParent); })()');
  let narrow = 1500;
  for (; narrow > 900; narrow -= 10) {
    await p.resize(narrow);
    if (await folded()) break;
  }
  assert.ok(narrow > 900, 'the bar folds the file actions in a narrow window');
  let wide = narrow;
  do {
    wide += 10;
    await p.resize(wide);
  } while (await folded());
  await p.resize(narrow);
  await folded();
  await p.click('#top .file-menu-btn');
  await p.soon('Boolean(document.querySelector(".pop [role=menu]"))', 'the File menu open');
  await p.resize(wide);
  await p.soon('!document.querySelector(".pop")', 'the menu closed');
  const focused = () => p.js('document.activeElement.textContent.trim()');
  assert.equal(await focused(), 'Open…', 'the focus on the first of the buttons');
  await p.key('Tab');
  assert.equal(await focused(), 'Save');
  await p.resize(narrow);
  await p.soon('document.activeElement === document.querySelector("#top .file-menu-btn")', 'the focus on the File menu');
});

test('the Console menu by keys on the WebUSB page: Home, End and "Remember this console" as a checkbox item', T, async (t) => {
  const p = await page(t, { console: 'usb' });
  if (!p) return;
  await p.js('document.querySelector("#top .console-btn").focus()');
  await p.key('Enter');
  await p.soon('Boolean(document.querySelector(".pop [role=menu]"))', 'the menu open');
  const focused = () => p.js('document.activeElement.textContent');
  assert.equal(await focused(), 'How to connect a console…');
  await p.key('End');
  assert.equal(await focused(), 'Remember this console in this browser');
  assert.equal(await p.js('document.activeElement.getAttribute("role")'), 'menuitemcheckbox');
  assert.equal(await p.js('document.activeElement.getAttribute("aria-checked")'), 'false');
  assert.match(await p.js('document.getElementById(document.activeElement.getAttribute("aria-describedby")).textContent'), /other pages on this site/);
  await p.key(' ');
  assert.equal(await p.js('document.activeElement.getAttribute("aria-checked")'), 'true', 'Space turns it on');
  assert.equal(await p.state('K.transport.remember'), true);
  assert.equal(await p.js('Boolean(document.querySelector(".pop [role=menu]"))'), true, 'the menu stays open');
  await p.key('Enter');
  assert.equal(await p.state('K.transport.remember'), false, 'Enter turns it off');
  await p.key('Home');
  assert.equal(await focused(), 'How to connect a console…');
  await p.key('ArrowUp');
  assert.equal(await focused(), 'Remember this console in this browser', 'the arrows go round');
  // The menu is named by the console's state; its items are all it holds.
  assert.match(await p.js('document.querySelector(".pop [role=menu]").getAttribute("aria-label")'), /^Console: /);
  await p.key('Escape');
  await p.soon('!document.querySelector(".pop")', 'closed');
  assert.equal(await p.js('document.activeElement === document.querySelector("#top .console-btn")'), true);
});

test('Help, and the Console with console actions off, are panels (dialogs), not menus', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  await p.click('#top .help-btn');
  await p.soon('Boolean(document.querySelector(".pop [role=dialog]"))', 'Help open');
  assert.equal(await p.js('document.querySelector("#top .help-btn").getAttribute("aria-haspopup")'), 'dialog');
  assert.equal(await p.js('document.querySelector(".pop [role=dialog]").getAttribute("aria-labelledby") ? document.getElementById(document.querySelector(".pop [role=dialog]").getAttribute("aria-labelledby")).textContent : ""'), 'Keys');
  assert.equal(await p.js('document.querySelectorAll(".pop [role=menu], .pop [role=menuitem]").length'), 0);
  assert.equal(await p.js('document.querySelector(".pop").contains(document.activeElement)'), true, 'the focus is in it');
  await p.key('Escape');
  await p.soon('!document.querySelector(".pop")', 'closed');
  assert.equal(await p.js('document.activeElement === document.querySelector("#top .help-btn")'), true);
  await p.click('#top .console-btn');
  await p.soon('Boolean(document.querySelector(".pop [role=dialog]"))', 'the Console note open');
  assert.match(await p.js('document.querySelector(".pop [role=dialog]").textContent'), /switched off on this preview server/);
  assert.equal(await p.js('document.querySelectorAll(".pop [role=menu]").length'), 0);
});

test('the console\u2019s state in the bar, and a console problem that comes and goes in the messages', T, async (t) => {
  let status = UNAUTHORIZED;
  const p = await page(t, { console: 'server', api: { '/api/console': () => status }, problems: true });
  if (!p) return;
  await p.soon('document.querySelector("#top .console-text").textContent === "not authorised"', 'the short state');
  assert.match(await p.js('document.querySelector("#top .console-btn").getAttribute("aria-label")'), /not authorised/);
  // A standing error in the messages, counted.
  await p.soon('document.querySelector("#top .messages-btn .count").textContent === "1"', 'counted');
  // Clear leaves it while it holds.
  await p.click('#top .messages-btn');
  await p.soon('Boolean(document.querySelector(".messages"))', 'the panel open');
  await p.click('[...document.querySelectorAll(".messages-head button")].find((b) => b.textContent === "Clear")');
  await p.click('#top .messages-btn');
  await p.soon('Boolean(document.querySelector(".messages .msg-error"))', 'still listed after Clear');
  assert.match(await p.js('document.querySelector(".messages .msg-error .msg-text").textContent'), /not authorised/);
  await p.key('Escape');
  // The console is authorised now: Check again, and the error goes; with
  // icon sizes of its own, a standing warning comes, and goes again.
  status = { ...CONNECTED, glyphOverrides: { list: 48 } };
  const check = async () => {
    await p.click('#top .console-btn');
    await p.click('[...document.querySelectorAll(".pop [role=menuitem]")].find((b) => b.textContent === "Check again")');
  };
  await check();
  await p.soon('document.querySelector("#top .console-text").textContent === "musth-a-really-long-theme-name-here"', 'connected');
  await p.soon('(async () => { const M = await import("/messages.js"); return !M.list().some((m) => m.key === "console") && M.list().some((m) => m.key === "glyph" && m.kind === "warning"); })()', 'the error gone, the icon sizes warned');
  status = CONNECTED;
  await check();
  await p.soon('(async () => !(await import("/messages.js")).list().some((m) => m.key === "glyph"))()', 'the warning gone with its cause');
});

// A theme too large for the browser to keep: four 640×480 noise pictures,
// written by this test as PNGs (stored, not compressed).
async function bigTheme(dir) {
  const { writeFile, readFile } = await import('node:fs/promises');
  const { deflateSync, crc32 } = await import('node:zlib');
  const w = 640;
  const h = 480;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let i = 0; i < raw.length; i++) raw[i] = i % (w * 3 + 1) === 0 ? 0 : (Math.imul(i, 2654435761) >>> 13) & 255;
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
  const url = `data:image/png;base64,${png.toString('base64')}`;
  const t = JSON.parse(await readFile(join(root, 'web', 'variants', '1-paper.json'), 'utf8'));
  t.name = 'Big';
  t.wallpaper.mode = 'image';
  t.wallpaper.image = url;
  t.wallpaper.screens = {};
  for (const k of ['main', 'content', 'apps']) t.wallpaper.screens[k] = { kind: 'image', image: url };
  const file = join(dir, 'big.json');
  await writeFile(file, JSON.stringify(t));
  return file;
}

test('a theme too large to keep: a standing mark in the bar with Save to a file, a warning before unloading, and all of it gone when it is kept again', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'musth-page-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = await bigTheme(dir);
  const mark = '#top .storage-warn';
  assert.equal(await p.js(`document.querySelector('${mark}').hidden`), true);
  await p.chooseFile('[...document.querySelectorAll("#top button")].find((b) => b.textContent === "Open…")', file);
  await p.waitFor(`!document.querySelector('${mark}').hidden`, 'the mark in the bar');
  assert.equal(await p.js(`[...document.querySelectorAll('${mark} button')].map((b) => b.textContent).join()`), 'Save to a file');
  assert.equal(await p.js(`document.querySelector('${mark}').getAttribute('role')`), 'status');
  // One warning, standing; the toast is not a second message.
  assert.equal(await p.js('(async () => (await import("/messages.js")).list().filter((m) => m.kind !== "info").map((m) => m.kind + ":" + m.key).join())()'), 'warning:storage');
  // The panel read and cleared: the mark stays, and so does the warning.
  await p.click('#top .messages-btn');
  await p.soon('Boolean(document.querySelector(".messages"))', 'the panel open');
  await p.click('[...document.querySelectorAll(".messages-head button")].find((b) => b.textContent === "Clear")');
  assert.equal(await p.js(`document.querySelector('${mark}').hidden`), false);
  assert.equal(await p.js('(async () => (await import("/messages.js")).list().some((m) => m.key === "storage"))()'), true);
  // The bar still fits with the mark in it.
  for (const w of [1030, 1100, 1280, 1500]) {
    await p.resize(w);
    const fit = await p.barFit();
    assert.ok(fit.over <= 0 && fit.right <= 0 && !fit.overlaps.length, `at ${w} px: ${JSON.stringify(fit)}`);
  }
  await p.resize(1500);
  // A change, then a reload: the browser asks first.
  await p.click('input.name');
  await p.key('End');
  await p.type('r');
  await p.key('Enter');
  await p.soon('(async () => (await import("/ui.js")).isDirty())()', 'changed');
  const asked = new Promise((ok) => p.b.on('Page.javascriptDialogOpening', ok));
  await p.b.send('Page.reload');
  // Asked at once, or the test fails within the short guard.
  let late;
  const dialog = await Promise.race([asked, new Promise((r, no) => (late = setTimeout(() => no(new Error('no question before the reload within 5 s')), 5000)))]);
  clearTimeout(late);
  assert.equal(dialog.type, 'beforeunload');
  await p.b.send('Page.handleJavaScriptDialog', { accept: false });
  assert.equal(await p.state('K.state.theme.name'), 'Bigr', 'still here');
  // Undo twice: back to Paper, which is kept; the mark and the warning go.
  await p.clickEmpty();
  await p.key('z', { meta: true });
  await p.key('z', { meta: true });
  await p.waitFor(`document.querySelector('${mark}').hidden`, 'the mark gone');
  assert.equal(await p.js('(async () => (await import("/messages.js")).list().filter((m) => m.kind !== "info").length)()'), 0, 'nothing left in the panel');
  assert.equal(await p.js('document.querySelector("#top .messages-btn .count").hidden'), true);
});

test('loading: a stray error before the editor is ready does not end it; being ready wins, and the error becomes a message', T, async (t) => {
  const p = await page(t, { ready: false, problems: true, script: `addEventListener('DOMContentLoaded', () => Promise.reject(new Error('a stray rejection')));` });
  if (!p) return;
  await p.waitFor('document.documentElement.dataset.editor === "ready"', 'the editor ready all the same', 30000);
  assert.equal(await p.js('getComputedStyle(document.getElementById("boot")).display'), 'none');
  assert.equal(await p.js('getComputedStyle(document.getElementById("top")).visibility'), 'visible');
  assert.match(await p.js('(async () => (await import("/messages.js")).list().map((m) => m.kind + ": " + m.text).join("|"))()'), /error: While loading: a stray rejection/);
});

test('loading: with JavaScript off the loading screen says the editor needs it', T, async (t) => {
  const p = await page(t, { ready: false, before: ({ b }) => b.send('Emulation.setScriptExecutionDisabled', { value: true }) });
  if (!p) return;
  await p.waitFor('document.readyState === "complete"', 'the page loaded');
  assert.match(await p.js('document.querySelector(".boot-card").innerText'), /needs JavaScript/);
});

test('preview notes: a mark on the bar while the screen shown has notes, opening the messages; back on that screen, its note comes back to the top', T, async (t) => {
  // The variant this test walks through, chosen here (a first visit opens with another).
  const p = await page(t, { variant: '1-paper.json' });
  if (!p) return;
  const row = (name) => `[...document.querySelectorAll("#left .overlays .side-row")].find((b) => b.querySelector(".side-name").textContent === ${JSON.stringify(name)})`;
  assert.equal(await p.js('document.querySelector(".preview-notes").hidden'), true);
  await p.click(row('Terminal'));
  await p.soon('!document.querySelector(".preview-notes").hidden', 'the mark shown');
  assert.match(await p.js('document.querySelector(".preview-notes").textContent'), /^1 note on this preview$/);
  await p.click('.preview-notes');
  await p.soon('Boolean(document.querySelector(".messages .msg-info"))', 'the panel with the note');
  assert.match(await p.js('document.querySelector(".messages .msg-info .msg-about").textContent'), /^Preview: Terminal over the /);
  await p.key('Escape');
  // Elsewhere, a newer message; back on the terminal, its note is first again.
  await p.click(row('Terminal'));
  await p.soon('document.querySelector(".preview-notes").hidden', 'no mark without notes');
  await p.click('#left .combo');
  await p.click('[...document.querySelectorAll("[role=option]")].find((o) => o.textContent === "Mustard")');
  await p.soon('(async () => (await import("/messages.js")).list()[0].text.startsWith("Started from Mustard"))()', 'a newer message');
  await p.click(row('Terminal'));
  await p.soon('(async () => (await import("/messages.js")).list()[0].about.startsWith("Preview: Terminal"))()', 'the note first again');
});

// ---------------------------------------------------------------- overview

const tile = (key) => `document.querySelector('.ov-tile[data-key="${key}"]')`;
const blank = (expr) => `(() => { const c = ${expr}.querySelector('canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return false; return true; })()`;
const sum = (expr) => `(() => { const c = ${expr}.querySelector('canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 7) h = (h * 31 + d[i]) >>> 0; return h; })()`;
async function toOverview(p) {
  await p.click('[...document.querySelectorAll(".view-mode button")].find((b) => b.textContent === "Overview")');
  await p.soon('!document.getElementById("overview").hidden', 'the overview shown');
}

test('overview: every screen and window at once as the engine\u2019s own frames; the editor stays the default', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  assert.equal(await p.js('document.querySelector(".view-mode [aria-pressed=true]").textContent'), 'Screen');
  assert.equal(await p.js('document.getElementById("overview").hidden'), true);
  const barHeight = await p.js('document.getElementById("stage-bar").getBoundingClientRect().height');
  await toOverview(p);
  // The bar keeps its height, so nothing moves under the pointer that
  // switched.
  assert.equal(await p.js('document.getElementById("stage-bar").getBoundingClientRect().height'), barHeight);
  assert.equal(await p.js('document.getElementById("view-wrap").hidden'), true);
  assert.equal(await p.js('document.querySelector(".view-mode [aria-pressed=true]").textContent'), 'Overview');
  assert.equal(await p.js('document.querySelector(".stage-bar .zoom").hidden'), true, 'no zoom in the overview');
  assert.equal(await p.js('document.querySelectorAll(".ov-tile.ov-screen").length'), 6);
  assert.equal(await p.js('document.querySelectorAll(".ov-tile.ov-overlay").length'), 15);
  // Each tile is a 640×480 frame of the engine, drawn.
  assert.equal(await p.js('[...document.querySelectorAll(".ov-tile canvas")].every((c) => c.width === 640 && c.height === 480)'), true);
  await p.waitFor(`!${blank(tile('main'))} && !${blank(tile('settings'))}`, 'the screens drawn');
  // The same frame the editor draws: the main menu tile against the
  // preview's own frame.
  const same = await p.js(`(async () => { const K = await import('/ui.js'); const c = document.createElement('canvas'); await K.draw(c, { screen: 'main', overlay: 'none', scale: 1 }); const a = c.getContext('2d').getImageData(0, 0, 640, 480).data; const b = ${tile('main')}.querySelector('canvas').getContext('2d').getImageData(0, 0, 640, 480).data; return a.every((v, i) => v === b[i]); })()`);
  assert.equal(same, true, 'the tile is the engine\u2019s frame');
  // Windows name the screen they are over.
  assert.match(await p.js(`${tile('ov-help')}.getAttribute('aria-label')`), /^Help over the Main menu$/);
  assert.deepEqual(p.problems(), []);
});

test('overview: hover lifts a tile to 640×480 above the others without moving them; the drift stops under the pointer', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  await toOverview(p);
  const rects = () => p.js('[...document.querySelectorAll(".ov-tile")].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })');
  const frame = (key) => p.js(`(() => { const r = ${tile(key)}.querySelector('canvas').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })()`);
  const at = await p.box(tile('ov-help')); // scrolled into view first
  const before = await rects();
  const [w0] = await frame('ov-help');
  assert.ok(w0 < 400, `a tile is scaled down (${w0} px)`);
  await p.move(at.cx, at.cy);
  await p.soon(`${tile('ov-help')}.classList.contains('lifted')`, 'the tile lifted');
  await p.waitFor(`(() => { const r = ${tile('ov-help')}.querySelector('canvas').getBoundingClientRect(); return Math.abs(r.width - 640) < 1.5 && Math.abs(r.height - 480) < 1.5; })()`, 'the frame at 640×480');
  assert.deepEqual(await frame('ov-help'), [640, 480]);
  // Above its neighbours, which have not moved (the drift aside, a few px).
  assert.equal(await p.js(`getComputedStyle(${tile('ov-help')}).zIndex`), '20');
  const after = await rects();
  for (let i = 0; i < before.length; i++) for (let k = 0; k < 4; k++) assert.ok(Math.abs(before[i][k] - after[i][k]) <= 8, `tile ${i} moved: ${before[i]} → ${after[i]}`);
  // The tile under the pointer stops drifting; the others go on.
  assert.equal(await p.js(`getComputedStyle(${tile('ov-help')}.querySelector('.ov-drift')).animationPlayState`), 'paused');
  assert.equal(await p.js(`getComputedStyle(${tile('ov-dialog')}.querySelector('.ov-drift')).animationPlayState`), 'running');
  assert.equal(await p.js(`getComputedStyle(${tile('ov-dialog')}.querySelector('.ov-drift')).animationName`), 'ov-drift');
  // Off it, it goes back.
  await p.hover('.ov-hint');
  await p.soon(`!${tile('ov-help')}.classList.contains('lifted')`, 'the tile down again');
  assert.deepEqual(p.problems(), []);
});

test('overview: the console\u2019s buttons move within the focused tile and across tiles, as the console would', T, async (t) => {
  // The variant this test walks through, chosen here (a first visit opens with another).
  const p = await page(t, { variant: '1-paper.json' });
  if (!p) return;
  await toOverview(p);
  const focusedKey = () => p.js('document.activeElement.dataset?.key || document.activeElement.tagName');
  // The focus is on the tile of the editor's screen; from the keyboard
  // (Tab and back) it lifts the tile.
  assert.equal(await focusedKey(), 'main');
  await p.key('Tab');
  await p.key('Tab', { shift: true });
  assert.equal(await focusedKey(), 'main');
  await p.soon(`${tile('main')}.classList.contains('lifted')`, 'lifted by keyboard focus');
  await p.waitFor(`(() => { const r = ${tile('main')}.querySelector('canvas').getBoundingClientRect(); return Math.abs(r.width - 640) < 1.5; })()`, 'the focused frame at 640 px');
  // Down moves through the main menu's items, and the tile shows it.
  await p.waitFor(`${tile('main')}.dataset.drawn !== undefined`, 'the tile drawn');
  const s0 = await p.js(sum(tile('main')));
  await p.key('ArrowDown');
  await p.key('ArrowDown');
  await p.key('ArrowDown');
  assert.equal(await p.state('K.state.focus.main'), 3);
  await p.waitFor(`${sum(tile('main'))} !== ${s0}`, 'the tile redrawn with the focus moved');
  // Enter on Applications goes where the console goes: the focus moves to
  // that screen's tile.
  await p.key('Enter');
  await p.soon(`document.activeElement === ${tile('apps')}`, 'the focus on Applications');
  assert.equal(await p.state('K.state.screen'), 'apps');
  assert.equal(await p.js(`${tile('apps')}.getAttribute('aria-current')`), 'true');
  // Down within Applications.
  await p.key('ArrowDown');
  assert.equal(await p.state('K.state.focus.apps'), 1);
  // Backspace is back: to the main menu.
  await p.key('Backspace');
  await p.soon(`document.activeElement === ${tile('main')}`, 'back on the main menu');
  // M opens the help window: its tile takes the focus; back closes it.
  await p.key('m');
  await p.soon(`document.activeElement === ${tile('ov-help')}`, 'the focus on Help');
  assert.equal(await p.state('K.state.overlay'), 'help');
  await p.key('Backspace');
  await p.soon(`document.activeElement === ${tile('main')}`, 'Help closed');
  assert.equal(await p.state('K.state.overlay'), 'none');
  // Page Down moves the focus to the next tile and changes nothing in the
  // editor; a console key there makes it the editor's screen.
  await p.key('PageDown');
  assert.equal(await focusedKey(), 'content');
  assert.equal(await p.state('K.state.screen'), 'main');
  await p.key('ArrowDown');
  await p.soon('(async () => (await import("/ui.js")).state.screen === "content")()', 'Content list the editor\'s screen');
  assert.equal(await p.state('K.state.focus.content'), 2, 'and the key moved its focus');
});

test('overview: the tile under the pointer is the one that grows and the one a click opens, along a row, after switching by mouse', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  await toOverview(p);
  // The tiles of the first row, by their own places.
  const row = await p.js(`(() => { const all = [...document.querySelectorAll('.ov-tile.ov-screen')]; const top = all[0].offsetTop; return all.filter((b) => b.offsetTop === top).map((b) => b.dataset.key); })()`);
  assert.ok(row.length >= 2, String(row));
  const place = (key) => p.js(`(() => { const r = ${tile(key)}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  // Across the row in small steps: at every point the tile whose own place
  // is under the pointer is the one up, alone (none over a gap), even where
  // the grown picture of its neighbour covers that place.
  const span = await p.js(`(() => { const a = ${tile(row[0])}.getBoundingClientRect(); const b = ${tile(row[row.length - 1])}.getBoundingClientRect(); return { x0: a.left + 2, x1: b.right - 2, y: a.top + a.height / 2 }; })()`);
  for (let x = span.x0; x <= span.x1; x += 12) {
    await p.move(x, span.y);
    const want = await p.js(`(() => { const b = [...document.querySelectorAll('.ov-tile')].find((e) => { const r = e.getBoundingClientRect(); return ${x} >= r.left && ${x} < r.right && ${span.y} >= r.top && ${span.y} < r.bottom; }); return b ? b.dataset.key : null; })()`);
    await p.soon(`(() => { const up = [...document.querySelectorAll('.ov-tile.lifted')].map((b) => b.dataset.key); return ${JSON.stringify(want)} === null ? up.length === 0 : up.length === 1 && up[0] === ${JSON.stringify(want)}; })()`, `at x ${Math.round(x)}: ${want ?? 'nothing'} up alone`);
  }
  // Off the tiles: none stays up (the first one had the page's focus).
  await p.hover('.ov-head');
  await p.soon('!document.querySelector(".ov-tile.lifted")', 'nothing lifted');
  // A click on each tile's place opens that screen, coming from its left
  // neighbour.
  for (let i = 1; i < row.length; i++) {
    await toOverview(p);
    const from = await place(row[i - 1]);
    await p.move(from.x, from.y);
    await p.soon(`${tile(row[i - 1])}.classList.contains('lifted')`, 'the neighbour lifted');
    const c = await place(row[i]);
    await p.clickAt(c.x, c.y);
    await p.soon('!document.getElementById("view-wrap").hidden', 'the editor shown');
    assert.equal(await p.state('K.state.screen'), row[i], `the click on ${row[i]} opened it`);
  }
});

test('overview: one Tab stop; Page Down and Page Up move between tiles without touching the editor; the hint is said once', T, async (t) => {
  // The variant this test walks through, chosen here (a first visit opens with another).
  const p = await page(t, { variant: '1-paper.json' });
  if (!p) return;
  // A part selected in the editor stays selected while the focus moves.
  await p.click('[...document.querySelectorAll("#left .parts button")].find((b) => b.textContent === "List items")');
  await p.soon('document.querySelector("#inspector h2").textContent === "List items"', 'a part selected');
  await toOverview(p);
  assert.equal(await p.js('[...document.querySelectorAll(".ov-tile")].filter((b) => b.tabIndex === 0).length'), 1);
  assert.equal(await p.js('document.getElementById("overview").getAttribute("aria-describedby")'), 'ov-hint');
  assert.equal(await p.js('[...document.querySelectorAll(".ov-tile")].some((b) => b.hasAttribute("aria-describedby"))'), false);
  assert.equal(await p.js(`${tile('main')}.getAttribute('aria-roledescription')`), 'screen');
  for (let i = 0; i < 7; i++) await p.key('PageDown');
  assert.equal(await p.js('document.activeElement.dataset.key'), 'ov-help');
  await p.key('PageUp');
  assert.equal(await p.js('document.activeElement.dataset.key'), 'ov-message');
  await p.key('End');
  assert.equal(await p.js('document.activeElement.dataset.key'), 'ov-bootcharge');
  await p.key('Home');
  assert.equal(await p.js('document.activeElement.dataset.key'), 'main');
  assert.equal(await p.state('K.state.screen'), 'main');
  assert.equal(await p.state('K.state.overlay'), 'none');
  assert.equal(await p.state('K.state.part?.id'), 'item', 'the part is still selected');
  // Tab leaves the overview at once.
  await p.key('Tab');
  assert.equal(await p.js('document.getElementById("overview").contains(document.activeElement)'), false);
  await p.key('Tab', { shift: true });
  assert.equal(await p.js('document.activeElement.dataset.key'), 'main');
});

test('overview: hover takes the lift from the keyboard\'s tile for a while; when the pointer leaves, that tile is up again', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  await toOverview(p);
  await p.key('PageDown');
  await p.soon(`${tile('content')}.classList.contains('lifted')`, 'the keyboard\'s tile lifted');
  await p.hover(tile('ov-dialog'));
  await p.soon(`${tile('ov-dialog')}.classList.contains('lifted') && !${tile('content')}.classList.contains('lifted')`, 'the hovered tile lifted');
  await p.hover('.ov-head');
  await p.soon(`${tile('content')}.classList.contains('lifted') && document.querySelectorAll('.ov-tile.lifted').length === 1`, 'the keyboard\'s tile up again');
});

test('overview: a lifted tile stays inside the area, at the corners of a narrow window and when the area scrolls', T, async (t) => {
  const p = await page(t, { width: 1030, height: 600 });
  if (!p) return;
  await toOverview(p);
  const inside = (key) => p.js(`(async () => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const a = document.getElementById('overview').getBoundingClientRect(); const r = ${tile(key)}.querySelector('.ov-lift').getBoundingClientRect(); return r.left >= a.left - 0.5 && r.right <= a.right + 0.5 && r.top >= a.top - 0.5 && r.bottom <= a.bottom + 0.5 ? true : JSON.stringify({ a, r }); })()`);
  for (const key of ['main', 'info', 'ov-message', 'ov-bootcharge']) {
    await p.hover(tile(key));
    await p.soon(`${tile(key)}.classList.contains('lifted')`, `${key} lifted`);
    await p.waitFor(`(() => { const s = getComputedStyle(${tile(key)}.querySelector('.ov-lift')).transform; return s !== 'none'; })()`, 'placed');
    assert.equal(await inside(key), true, key);
  }
  // Lifted, then the area scrolls under it: placed again inside.
  await p.js('document.getElementById("overview").scrollTop = 0');
  // The pointer off the overview, so that what scrolls under it lifts no tile.
  await p.hover('.stage-bar .spacer');
  await p.soon('!document.querySelector(".ov-tile.lifted")', 'nothing lifted');
  await p.key('PageDown');
  await p.key('Home');
  await p.soon(`${tile('main')}.classList.contains('lifted')`, 'the first tile lifted by keyboard');
  await p.js('document.getElementById("overview").scrollTop += 200');
  assert.equal(await inside('main'), true, 'after scrolling');
});

test('overview: only the tiles in sight drift; the drift rests half a minute after the last input, at once when the window loses focus, and stirs again', { timeout: 240000 }, async (t) => {
  const p = await page(t);
  if (!p) return;
  await toOverview(p);
  const play = (key) => p.js(`getComputedStyle(${tile(key)}.querySelector('.ov-drift')).animationPlayState`);
  const calm = 'document.getElementById("overview").classList.contains("ov-calm")';
  await p.soon(`!${tile('content')}.classList.contains('ov-away')`, 'a tile in sight');
  assert.equal(await play('content'), 'running');
  // A tile out of sight (the last one, below the fold) does not drift.
  await p.waitFor(`${tile('ov-bootcharge')}.classList.contains('ov-away')`, 'the last tile out of sight');
  assert.equal(await play('ov-bootcharge'), 'paused');
  // The window loses focus: at rest at once.
  await p.js('dispatchEvent(new Event("blur"))');
  assert.equal(await p.js(calm), true, 'at rest when the window loses focus');
  assert.equal(await play('content'), 'paused');
  // Back, and moving: it drifts.
  await p.js('dispatchEvent(new Event("focus"))');
  const c = await p.box('.ov-head');
  await p.move(c.cx, c.cy);
  await p.move(c.cx + 20, c.cy);
  await p.soon(`!${calm}`, 'stirred');
  assert.equal(await play('content'), 'running');
  // Nobody moves: it comes to rest by itself (after half a minute), not at once.
  assert.equal(await p.js(calm), false);
  await p.waitFor(calm, 'at rest after a while', 90000);
  assert.equal(await play('content'), 'paused');
});

test('overview: a redraw keeps to its budget per frame: a frame whose first tile took longer draws no second one', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  await toOverview(p);
  await p.waitFor(`[...document.querySelectorAll('.ov-tile.ov-screen')].every((b) => b.dataset.drawn !== undefined)`, 'the screens drawn');
  // A slow machine (the CPU throttled), so that one tile takes longer than
  // the budget; then a change that makes every tile in view out of date.
  await p.b.send('Emulation.setCPUThrottlingRate', { rate: 8 });
  await p.js('document.getElementById("overview").drawFrames.length = 0');
  const v0 = await p.js(`${tile('main')}.dataset.drawn`);
  const wall = '[...document.querySelectorAll("#inspector .insp-sec")].find((d) => d.querySelector("summary").textContent === "Wallpaper")';
  if (!(await p.js(`${wall}.open`))) await p.click(`${wall}.querySelector("summary")`);
  await p.waitFor(`${wall}.querySelectorAll('.ctl').length > 3`, 'the Wallpaper group open');
  await p.click(`[...${wall}.querySelectorAll('.seg button')].find((b) => b.textContent === 'Gradient')`);
  await p.waitFor(`[...document.querySelectorAll('.ov-tile.ov-screen')].every((b) => b.dataset.drawn !== ${JSON.stringify(v0)})`, 'the screens redrawn');
  const log = await p.js('document.getElementById("overview").drawFrames.slice()');
  await p.b.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const slow = log.filter((f) => f.first > 8);
  assert.ok(slow.length >= 2, `some frames had a slow first tile: ${JSON.stringify(log)}`);
  assert.ok(slow.every((f) => f.n === 1), `no second tile after the budget was spent: ${JSON.stringify(log)}`);
});

test('overview: while settings change quickly, each tile is drawn at most once per frame', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  await toOverview(p);
  await p.waitFor(`[...document.querySelectorAll('.ov-tile.ov-screen')].every((b) => b.dataset.drawn !== undefined)`, 'the screens drawn');
  const lists = '[...document.querySelectorAll("#inspector .insp-sec")].find((d) => d.querySelector("summary").textContent === "Lists")';
  await p.click(`${lists}.querySelector("summary")`);
  await p.soon(`${lists}.querySelectorAll('.ctl').length > 3`, 'the Lists group open');
  await p.js(`(() => { window.__frames = 0; const tick = () => { window.__frames++; requestAnimationFrame(tick); }; requestAnimationFrame(tick); window.__draws0 = [...document.querySelectorAll('.ov-tile')].map((b) => Number(b.dataset.draws)); })()`);
  await p.click(`[...${lists}.querySelectorAll('.ctl')].find((c) => c.textContent.includes('Corner radius')).querySelector('input[type=range]')`);
  for (let i = 0; i < 25; i++) await p.key('ArrowRight');
  await p.waitFor(`(async () => { const K = await import('/ui.js'); return [...document.querySelectorAll('.ov-tile.ov-screen')].every((b) => b.dataset.drawn === document.querySelector('.ov-tile[data-key="main"]').dataset.drawn); })()`, 'the screens redrawn');
  const r = await p.js(`(() => ({ frames: window.__frames + 1, most: Math.max(...[...document.querySelectorAll('.ov-tile')].map((b, i) => Number(b.dataset.draws) - window.__draws0[i])) }))()`);
  assert.ok(r.most >= 1 && r.most <= r.frames, JSON.stringify(r));
});

test('overview: a click opens that screen in the editor', T, async (t) => {
  const p = await page(t);
  if (!p) return;
  await toOverview(p);
  await p.click(tile('settings'));
  await p.soon('!document.getElementById("view-wrap").hidden', 'the editor shown');
  assert.equal(await p.js('document.getElementById("overview").hidden'), true);
  assert.equal(await p.js('document.querySelector(".view-mode [aria-pressed=true]").textContent'), 'Screen');
  assert.equal(await p.state('K.state.screen'), 'settings');
  assert.equal(await p.state('K.state.overlay'), 'none');
  // A window's tile opens that window over its screen.
  await toOverview(p);
  await p.click(tile('ov-volume'));
  await p.soon('!document.getElementById("view-wrap").hidden', 'the editor shown');
  assert.equal(await p.state('K.state.overlay'), 'volume');
  assert.deepEqual(p.problems(), []);
});

test('overview: an edit in the settings shows in every tile, those out of view when they come into it', T, async (t) => {
  const p = await page(t, { height: 700 });
  if (!p) return;
  await toOverview(p);
  await p.waitFor(`[...document.querySelectorAll('.ov-tile.ov-screen')].every((b) => b.dataset.drawn !== undefined)`, 'the screens drawn');
  const sums = await p.js(`[...document.querySelectorAll('.ov-tile.ov-screen')].map((b) => ${sum('b')})`);
  // Wallpaper › Kind › Gradient, by its button.
  const wall = '[...document.querySelectorAll("#inspector .insp-sec")].find((d) => d.querySelector("summary").textContent === "Wallpaper")';
  if (!(await p.js(`${wall}.open`))) await p.click(`${wall}.querySelector("summary")`);
  await p.soon(`${wall}.querySelectorAll('.ctl').length > 3`, 'the Wallpaper group open');
  const v0 = await p.js(`${tile('main')}.dataset.drawn`);
  await p.click(`[...${wall}.querySelectorAll('.seg button')].find((b) => b.textContent === 'Gradient')`);
  // Every tile in view is drawn again, and shows the change.
  await p.waitFor(`(() => { const area = document.getElementById('overview').getBoundingClientRect(); return [...document.querySelectorAll('.ov-tile')].filter((b) => { const r = b.getBoundingClientRect(); return r.bottom > area.top && r.top < area.bottom; }).every((b) => b.dataset.drawn !== ${JSON.stringify(v0)}); })()`, 'the tiles in view redrawn');
  const now = await p.js(`[...document.querySelectorAll('.ov-tile.ov-screen')].map((b) => b.dataset.drawn === ${JSON.stringify(v0)} ? null : ${sum('b')})`);
  for (let i = 0; i < now.length; i++) if (now[i] !== null) assert.notEqual(now[i], sums[i], `screen tile ${i} shows the change`);
  // The ones further down are drawn as they come into view.
  await p.js('document.getElementById("overview").scrollTop = 1e6');
  await p.waitFor(`[...document.querySelectorAll('.ov-tile')].slice(-3).every((b) => b.dataset.drawn !== ${JSON.stringify(v0)})`, 'the last tiles redrawn', 10000);
  assert.deepEqual(p.problems(), []);
});

test('overview: with reduced motion the tiles keep still', T, async (t) => {
  const p = await page(t, { reducedMotion: true });
  if (!p) return;
  await toOverview(p);
  assert.equal(await p.js(`[...document.querySelectorAll('.ov-drift')].every((d) => getComputedStyle(d).animationName === 'none')`), true);
  assert.equal(await p.js(`getComputedStyle(${tile('main')}.querySelector('.ov-lift')).transitionDuration`), '0s');
  // Hover still lifts it, without a transition.
  await p.hover(tile('content'));
  await p.soon(`(() => { const r = ${tile('content')}.querySelector('canvas').getBoundingClientRect(); return Math.abs(r.width - 640) < 1.5; })()`, 'lifted at once');
});
