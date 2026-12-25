// SVG icons of one's own are rebuilt, never used as they came
// (web/svg-xml.js, web/svg-rebuild.js): every input that got round an
// earlier check, property tests on generated documents, musth's own icons
// byte for byte, and the doors a theme comes in by.
//
// Set MUSTH_SVG_CORPUS to folders of real SVG files (separated by the path
// separator) to run the acceptance and safety checks over them as well.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { parseXml, XmlError } from '../web/svg-xml.js';
import { rebuildSvg, rebuildSvgUrl, svgDataUrl, SvgRefused, MAX_NODES, MAX_BYTES, SVG_NS, parsePathData, printPathData, ICON_WORK, MAX_DASHES, MAX_SEGMENTS } from '../web/svg-rebuild.js';
import { iconSet } from '../tools/exact/icon-svgs.mjs';

const XLINK = 'http://www.w3.org/1999/xlink';
const url = (text) => 'data:image/svg+xml;base64,' + Buffer.from(text).toString('base64');
const wrap = (inner, attrs = '') => `<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK}" width="24" height="24" viewBox="0 0 24 24"${attrs}>${inner}</svg>`;

// What a rebuilt SVG may hold, and nothing else.
const ALLOWED = {
  svg: ['xmlns', 'width', 'height', 'viewBox', 'preserveAspectRatio'],
  g: ['transform'],
  path: ['d', 'transform'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry', 'transform'],
  circle: ['cx', 'cy', 'r', 'transform'],
  ellipse: ['cx', 'cy', 'rx', 'ry', 'transform'],
  line: ['x1', 'y1', 'x2', 'y2', 'transform'],
  polyline: ['points', 'transform'],
  polygon: ['points', 'transform'],
  defs: [],
  linearGradient: ['id', 'x1', 'y1', 'x2', 'y2', 'gradientUnits', 'gradientTransform', 'spreadMethod'],
  radialGradient: ['id', 'cx', 'cy', 'r', 'fx', 'fy', 'gradientUnits', 'gradientTransform', 'spreadMethod'],
  stop: ['offset', 'stop-color', 'stop-opacity'],
};
const PRESENTATION = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'opacity', 'color', 'visibility'];

// The output is safe: only the allow-list, no references but to the
// gradients it wrote itself, bounded, and it rebuilds to itself.
function assertSafe(svg, what) {
  assert.ok(svg.length <= MAX_BYTES, `${what}: size`);
  const root = parseXml(svg);
  const ids = new Set();
  const refs = [];
  let nodes = 0;
  const walk = (el, depth) => {
    nodes++;
    assert.equal(el.ns, SVG_NS, `${what}: namespace`);
    assert.ok(Object.hasOwn(ALLOWED, el.local), `${what}: element <${el.local}>`);
    assert.equal(el.text.trim(), '', `${what}: text`);
    for (const [key, value] of el.attrs) {
      const [ns, local] = key.split('|');
      assert.equal(ns, '', `${what}: attribute namespace ${ns}`);
      const shapeOrGroup = !['defs', 'linearGradient', 'radialGradient', 'stop'].includes(el.local);
      assert.ok(ALLOWED[el.local].includes(local) || (shapeOrGroup && PRESENTATION.includes(local)), `${what}: <${el.local} ${local}>`);
      if (local === 'id') {
        assert.match(value, /^g[0-9]+$/, `${what}: an id the rebuild did not make`);
        ids.add(value);
      }
      for (const m of value.matchAll(/url\(([^)]*)\)/g)) refs.push(m[1]);
      assert.doesNotMatch(value, /url\((?!#g[0-9]+\))/, `${what}: a reference`);
    }
    for (const k of el.kids) walk(k, depth + 1);
  };
  walk(root, 0);
  for (const r of refs) assert.ok(ids.has(r.slice(1)), `${what}: a reference to no gradient`);
  assert.ok(nodes <= MAX_NODES + 1, `${what}: elements`);
  assert.doesNotMatch(svg, /<use|href|<!|<\?|xlink|style|class|script/i, `${what}: forbidden text`);
  assert.equal(rebuildSvg(svg).svg, svg, `${what}: the rebuild of a rebuilt SVG is itself`);
}

// Either refused, or rebuilt safely; never anything else.
function refusedOrSafe(text, what, { ms = 2000 } = {}) {
  const t0 = performance.now();
  let out = null;
  try {
    out = rebuildSvg(text).svg;
  } catch (e) {
    assert.ok(e instanceof SvgRefused, `${what}: ${e && e.stack}`);
  }
  assert.ok(performance.now() - t0 < ms, `${what}: within ${ms} ms`);
  if (out !== null) assertSafe(out, what);
  return out;
}

// A <use> chain ten wide and six deep: a million copies in a browser.
const chain = (useTag = 'use', attr = 'href', depth = 6, fan = 10, ref = (d) => `#l${d}`) => {
  let s = '<path id="l0" d="M2 2h20v20H2z"/>';
  for (let d = 1; d <= depth; d++) s += `<g id="l${d}">${Array.from({ length: fan }, () => `<${useTag} ${attr}="${ref(d - 1)}"/>`).join('')}</g>`;
  return { defs: s, top: `<${useTag} ${attr}="${ref(depth)}" fill="#fff"/>` };
};

test('every input that got round an earlier check is refused, or rebuilt to something safe and small', () => {
  const c = chain();
  const plain = wrap(`<defs>${c.defs}</defs>${c.top}`);
  const decoys = (svg) => svg.replace('</defs>', Array.from({ length: 7 }, (_, i) => `<g id="l${i}"/>`).join('') + '</defs>');
  const cases = {
    // The first round: a plain chain, and the same with xlink:href.
    'a nested use chain': plain,
    'a nested use chain, xlink:href': wrap(`<defs>${chain('use', 'xlink:href').defs}</defs>${chain('use', 'xlink:href').top}`),
    // The second: decoy ids after or before the real ones, a repeated id,
    // ids and references in character references, xml:id, white space,
    // another prefix bound to XLink.
    'decoy ids after': decoys(plain),
    'decoy ids before': plain.replace('<defs>', '<defs>' + Array.from({ length: 7 }, (_, i) => `<g id="l${i}"/>`).join('')),
    'one decoy': plain.replace('</defs>', '<g id="l6"/></defs>'),
    'ids written as character references': decoys(plain).replace(/<g id="l(\d)"\/>/g, (m, d) => `<g id="l&#${48 + Number(d)};"/>`),
    'references with white space': plain.replace(/href="#/g, 'href=" #'),
    'references under another prefix': wrap(`<defs>${chain('use', 'a:href').defs}</defs>${chain('use', 'a:href').top}`, ` xmlns:a="${XLINK}"`),
    'references as character references': plain.replace(/href="#l(\d)"/g, (m, d) => `href="#l&#${48 + Number(d)};"`),
    // The third: percent-encoded fragments.
    'percent-encoded references': plain.replace(/href="#l(\d)"/g, (m, d) => `href="#l%3${d}"`),
    // The fourth: use under an unusual prefix bound to SVG, and markers of
    // a comment hidden in CDATA and in processing instructions.
    'use under the prefix _x': wrap(`<defs>${chain('_x:use').defs}</defs>${chain('_x:use').top}`, ` xmlns:_x="${SVG_NS}"`),
    'use under a non-ASCII prefix': wrap(`<defs>${chain('é:use').defs}</defs>${chain('é:use').top}`, ` xmlns:é="${SVG_NS}"`),
    'comment markers in CDATA': wrap(`<title><![CDATA[<!--]]></title><defs>${c.defs}</defs>${c.top}<title><![CDATA[-->]]></title>`),
    'comment markers in processing instructions': wrap(`<?x <!-- ?><defs>${c.defs}</defs>${c.top}<?x --> ?>`),
    'one level deeper': wrap(`<defs>${chain('use', 'href', 7).defs}</defs>${chain('use', 'href', 7).top}`),
    // And the things the first sanitizer took out.
    'a script': wrap('<script>alert(1)</script><path d="M0 0h1v1z"/>'),
    'an event handler': wrap('<path onclick="alert(1)" d="M0 0h1v1z"/>', ' onload="alert(1)"'),
    'an external picture': wrap(`<image href="http://example.com/x.png" width="24" height="24"/>`),
    'an external reference in style': wrap('<path style="fill:url(http://example.com/x)" d="M0 0h1v1z"/>'),
    'an external use': wrap('<use href="http://example.com/x.svg#a"/>'),
    'a stylesheet processing instruction': `<?xml-stylesheet href="http://example.com/x.css"?>${wrap('<path d="M0 0h1v1z"/>')}`,
    'foreign content': wrap('<foreignObject width="24" height="24"><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>'),
    'a use of itself': wrap('<g id="a"><use href="#a"/></g>'),
    'mutual uses': wrap('<g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g>'),
    // Work the rebuild itself could be made to do: one large path copied
    // thousands of times, thousands of style rules, a vanishing viewBox.
    'a large path copied by use': wrap(`<defs><path id="p" d="M0 0${' L1 1'.repeat(40000)}"/></defs>${'<use href="#p"/>'.repeat(5000)}`),
    'many style rules': wrap(`<style>${Array.from({ length: 5000 }, (_, i) => `.c${i}{fill:red}`).join('')}</style><path class="c1" d="M0 0h1"/>`),
    'a style rule with many declarations': wrap(`<style>.c{${'fill:red;'.repeat(5000)}}</style><path class="c" d="M0 0h1"/>`),
    'a vanishing viewBox on a symbol': wrap('<symbol id="s" viewBox="0 0 1e-320 1"><path d="M0 0h1"/></symbol><use href="#s" width="24" height="24"/>'),
    'lengths past the range of numbers': wrap('<rect width="1e307in" height="1"/>'),
  };
  for (const [name, svg] of Object.entries(cases)) {
    const out = refusedOrSafe(svg, name);
    if (/chain|decoy ids after|one decoy|references|prefix|comment markers|deeper/.test(name) && !/percent/.test(name)) assert.equal(out, null, `${name}: refused`);
  }
});

test('XML the reader refuses: declarations, undeclared prefixes, malformed nesting, limits', () => {
  const bad = {
    'an internal subset': `<!DOCTYPE svg [<!ENTITY a "b">]><svg xmlns="${SVG_NS}" viewBox="0 0 1 1"/>`,
    'an entity it does not know': `<svg xmlns="${SVG_NS}" viewBox="0 0 1 1"><title>&nbsp;</title></svg>`,
    'an undeclared prefix': `<svg xmlns="${SVG_NS}" viewBox="0 0 1 1"><x:use href="#a"/></svg>`,
    'a misplaced XML declaration': `<svg xmlns="${SVG_NS}" viewBox="0 0 1 1"><?xml version="1.0"?></svg>`,
    'a repeated attribute': `<svg xmlns="${SVG_NS}" viewBox="0 0 1 1" viewBox="0 0 2 2"/>`,
    'the same attribute under two prefixes': `<svg xmlns="${SVG_NS}" xmlns:a="${XLINK}" xmlns:b="${XLINK}" viewBox="0 0 1 1"><use a:href="#x" b:href="#y"/></svg>`,
    'an unclosed element': `<svg xmlns="${SVG_NS}" viewBox="0 0 1 1"><g>`,
    'a stray end tag': `<svg xmlns="${SVG_NS}" viewBox="0 0 1 1"></g></svg>`,
    'two roots': `<svg xmlns="${SVG_NS}" viewBox="0 0 1 1"/><svg xmlns="${SVG_NS}"/>`,
    'text outside the root': `x<svg xmlns="${SVG_NS}" viewBox="0 0 1 1"/>`,
    '-- in a comment': `<svg xmlns="${SVG_NS}" viewBox="0 0 1 1"><!-- a -- b --></svg>`,
    'a < in an attribute': `<svg xmlns="${SVG_NS}" viewBox="0 0 1 1"><path d="M0 0<1"/></svg>`,
    'a character XML does not allow': `<svg xmlns="${SVG_NS}" viewBox="0 0 1 1">\u0001</svg>`,
    'nesting past the limit': `<svg xmlns="${SVG_NS}" viewBox="0 0 1 1">${'<g>'.repeat(300)}${'</g>'.repeat(300)}</svg>`,
  };
  for (const [name, text] of Object.entries(bad)) assert.throws(() => parseXml(text), XmlError, name);
  // What it reads: a declaration, comments, CDATA as text, a document type
  // without an internal subset, processing instructions (dropped).
  const ok = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><!-- made by hand --><?xpacket begin="x"?><svg xmlns="${SVG_NS}" xmlns:s="${SVG_NS}" viewBox="0 0 1 1"><style><![CDATA[.a{fill:#f00}]]></style><s:path class="a" d="M0 0h1v1z"/></svg>`;
  const tree = parseXml(ok);
  assert.equal(tree.local, 'svg');
  assert.equal(tree.kids[0].text, '.a{fill:#f00}');
  assert.deepEqual([tree.kids[1].ns, tree.kids[1].local], [SVG_NS, 'path']);
  assert.equal(rebuildSvg(ok).svg, `<svg xmlns="${SVG_NS}" viewBox="0 0 1 1"><path d="M0 0h1v1z" fill="#ff0000"/></svg>\n`);
});

test('what the rebuild understands: style, classes, use, symbols, gradients, colours, numbers', () => {
  const r = (inner, attrs = '') => rebuildSvg(wrap(inner, attrs)).svg.replace(/^<svg[^>]*>|<\/svg>\n$/g, '');
  // Presentation attributes, then rules by specificity, then style.
  assert.equal(r('<style>path{fill:red}.b{fill:blue}#c{fill:lime}</style><path id="c" class="b" fill="black" d="M0 0h1"/>'), '<path d="M0 0h1" fill="#00ff00"/>');
  assert.equal(r('<style>.b{fill:blue}</style><path class="b" style="fill:#123" d="M0 0h1"/>'), '<path d="M0 0h1" fill="#112233"/>');
  // A use becomes a group with the copy; the id goes.
  assert.equal(r('<defs><path id="p" d="M1 1h2"/></defs><use href="#p" x="3" fill="red"/>'), '<g transform="translate(3 0)" fill="#ff0000"><path d="M1 1h2"/></g>');
  // A symbol is placed by its viewBox.
  assert.equal(r('<symbol id="s" viewBox="0 0 2 2"><path d="M0 0h2"/></symbol><use href="#s" width="4" height="4"/>'), '<g><g transform="matrix(2 0 0 2 0 0)"><path d="M0 0h2"/></g></g>');
  // A gradient is written under an id made here; a reference to nothing
  // falls back as SVG says.
  assert.equal(r('<linearGradient id="x" x2="0" y2="1"><stop offset="0" stop-color="red"/><stop offset="100%" stop-color="blue" stop-opacity=".5"/></linearGradient><rect width="2" height="2" fill="url(#x)"/><rect width="2" height="2" fill="url(#nope) green"/>'),
    '<defs><linearGradient id="g0" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff" stop-opacity="0.5"/></linearGradient></defs><rect width="2" height="2" fill="url(#g0)"/><rect width="2" height="2" fill="#008000"/>');
  // A colour's alpha goes into the opacity it multiplies.
  assert.equal(r('<g fill-opacity=".5"><path fill="rgba(0,0,0,.5)" d="M0 0h1"/></g>'), '<g fill-opacity="0.5"><path d="M0 0h1" fill="#000000" fill-opacity="0.25"/></g>');
  // Units, display: none, unknown values ignored as SVG ignores them.
  assert.equal(r('<rect width="1in" height="2mm" stroke-width="bogus"/><path display="none" d="M0 0h1"/>'), '<rect width="96" height="7.559055118110237"/>');
  // Path data printed compactly, numbers as they read.
  assert.equal(printPathData(parsePathData('M 0.50,1 L -0.5 , .25 l1e1-2 Z m1 1 2 2')), 'M.5 1L-.5.25l10-2Zm1 1 2 2');
  assert.equal(printPathData(parsePathData('M0 0a1 1 0 01.5.5 1 1 0 1 1 2 2')), 'M0 0a1 1 0 0 1 .5.5 1 1 0 1 1 2 2');
  // Path data reads up to an error, as SVG draws it.
  assert.equal(printPathData(parsePathData('M0 0L1 1L2 x 3 3')), 'M0 0L1 1');
});

test("musth's own icons come out of the rebuild byte for byte as they went in", () => {
  let n = 0;
  for (const { name, svg } of iconSet()) {
    assert.equal(rebuildSvg(svg).svg, svg, name);
    n++;
  }
  assert.ok(n > 150);
});

// A small seeded generator of documents, with the parts that broke earlier
// checks mixed in at random: uses, symbols, prefixes, comments, CDATA,
// processing instructions, styles, foreign elements and odd values.
function generator(seed) {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const num = () => pick(['0', '1', '-2.5', '.5', '1e2', '12', '3.25', 'NaN', '1e99999', '-0', '7']);
  const ids = ['a', 'b', 'c', 'l1', 'x y', 'é'];
  const attr = () => pick([
    () => ` fill="${pick(['red', '#abc', '#AABBCC80', 'rgb(1,2,3)', 'url(#a)', 'url(#b) blue', 'none', 'currentColor', 'bogus', 'url(http://x/y)'])}"`,
    () => ` stroke="${pick(['#000', 'url(#c)', 'none', 'transparent'])}" stroke-width="${num()}"`,
    () => ` style="fill:${pick(['red', 'url(#a)', '\\75rl(#a)'])};stroke:${pick(['blue', '#0f0'])}"`,
    () => ` transform="${pick(['translate(1 2)', 'scale(2)', 'rotate(45 1 1)', 'matrix(1 0 0 1 0 0)', 'skewX(10)', 'bogus(1)'])}"`,
    () => ` id="${pick(ids)}"`,
    () => ` class="${pick(['k', 'm', 'k m'])}"`,
    () => ` opacity="${num()}"`,
    () => ` onload="x()"`,
    () => ` display="${pick(['none', 'inline'])}"`,
  ])();
  const el = (depth) => {
    const kind = pick(['path', 'rect', 'circle', 'g', 'g', 'use', 'symbol', 'defs', 'text', 'foreign', 'pfx', 'style', 'grad', 'comment', 'cdata', 'pi', 'ellipse', 'polygon', 'line', 'svg']);
    const attrs = Array.from({ length: Math.floor(rnd() * 3) }, attr).join('');
    const kids = () => (depth < 5 ? Array.from({ length: Math.floor(rnd() * 4) }, () => el(depth + 1)).join('') : '');
    switch (kind) {
      case 'path': return `<path d="M${num()} ${num()}L${num()} ${num()}a1 1 0 01${num()} 2z"${attrs}/>`;
      case 'rect': return `<rect x="${num()}" width="${num()}" height="${num()}%"${attrs}/>`;
      case 'circle': return `<circle r="${num()}"${attrs}/>`;
      case 'ellipse': return `<ellipse rx="${num()}" ry="1"${attrs}/>`;
      case 'polygon': return `<polygon points="1,2 3-4 ${num()} 5"${attrs}/>`;
      case 'line': return `<line x2="${num()}"${attrs}/>`;
      case 'g': return `<g${attrs}>${kids()}</g>`;
      case 'svg': return `<svg viewBox="0 0 ${num()} 4" width="2"${attrs}>${kids()}</svg>`;
      case 'use': return `<use ${pick(['href', 'xlink:href'])}="#${pick(ids)}"${attrs}/>`;
      case 'symbol': return `<symbol id="${pick(ids)}" viewBox="0 0 2 2">${kids()}</symbol>`;
      case 'defs': return `<defs>${kids()}</defs>`;
      case 'text': return `<text${attrs}>hello</text>`;
      case 'foreign': return `<x:thing xmlns:x="urn:x">${kids()}</x:thing>`;
      case 'pfx': return `<s:g xmlns:s="${SVG_NS}">${kids()}</s:g>`;
      case 'style': return `<style>${pick(['.k{fill:red}', 'path{stroke:blue}', '#a{fill:url(#b)}', '@media x{.k{fill:red}}', 'g > .k{fill:red}'])}</style>`;
      case 'grad': return `<linearGradient id="${pick(ids)}" ${pick(['href', 'xlink:href'])}="#${pick(ids)}"><stop offset="${num()}" stop-color="red"/></linearGradient>`;
      case 'comment': return '<!-- <use href="#a"/> -->';
      case 'cdata': return `<title><![CDATA[<use href="#a"/>]]></title>`;
      case 'pi': return '<?x <!-- ?>';
      default: return '';
    }
  };
  return () => wrap(Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => el(0)).join(''));
}

test('property: whatever is generated is refused or rebuilt to the allow-list, and the rebuild of the rebuild is itself', () => {
  const next = generator(0x6d757374);
  let rebuilt = 0;
  for (let i = 0; i < 1500; i++) {
    const svg = next();
    if (refusedOrSafe(svg, `generated ${i}`) !== null) rebuilt++;
  }
  assert.ok(rebuilt > 500, `most generated documents are rebuilt (${rebuilt})`);
});

test('the doors: an opened or kept theme carries the rebuilt icon; an export writes it; PNG icons are as they were', async () => {
  const { normalize, themeEntries } = await import('../web/scheme.js');
  const raw = `<?xml version="1.0"?><svg xmlns="${SVG_NS}" width="24" height="24" viewBox="0 0 24 24"><title>mine</title><circle cx="12" cy="12" r="9" style="fill:#FFF"/></svg>`;
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const t = normalize({ icons: { custom: { 'muxlaunch/explore': url(raw), 'muxlaunch/apps': png, 'muxlaunch/info': url(wrap(`<defs>${chain().defs}</defs>${chain().top}`)) } } });
  const want = `<svg xmlns="${SVG_NS}" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#ffffff"/></svg>\n`;
  assert.equal(t.icons.custom['muxlaunch/explore'], svgDataUrl(want), 'the rebuilt form is what is kept');
  assert.equal(t.icons.custom['muxlaunch/apps'], png);
  assert.ok(!('muxlaunch/info' in t.icons.custom), 'what cannot be rebuilt is left out');
  // Normalising again changes nothing.
  assert.deepEqual(normalize(t).icons.custom, t.icons.custom);
  const font = new Uint8Array(readFileSync(new URL('../web/fonts/lato/Lato-Regular.ttf', import.meta.url)));
  const entry = themeEntries(t, { font, fontLicense: 'OFL' }).find((e) => e.path === 'glyph/muxlaunch/explore.svg');
  assert.equal(new TextDecoder().decode(entry.data), want);
  assert.equal(rebuildSvgUrl(url(raw)), svgDataUrl(want));
  assert.equal(rebuildSvgUrl('data:image/svg+xml;base64,////'), null);
});

test('real SVG files (MUSTH_SVG_CORPUS): accepted as before, and every rebuild is safe', { skip: !process.env.MUSTH_SVG_CORPUS && 'no corpus given' }, () => {
  const files = [];
  const walk = (p) => {
    for (const f of readdirSync(p)) {
      const q = join(p, f);
      if (statSync(q).isDirectory()) walk(q);
      else if (f.endsWith('.svg')) files.push(q);
    }
  };
  for (const d of process.env.MUSTH_SVG_CORPUS.split(delimiter).filter(Boolean)) walk(d);
  const refused = [];
  for (const f of files) {
    try {
      assertSafe(rebuildSvg(readFileSync(f, 'utf8')).svg, f);
    } catch (e) {
      if (!(e instanceof SvgRefused)) throw e;
      refused.push(`${f}: ${e.message}`);
    }
  }
  assert.deepEqual(refused, []);
});

// What a rebuilt icon can ask of whoever draws it, and what a rebuild (one
// icon, one theme) can take, are bounded and counted, not timed.
const refusedFor = (svg, re) => {
  try {
    rebuildSvg(svg);
  } catch (e) {
    assert.ok(e instanceof SvgRefused);
    assert.match(e.message, re);
    return e.work;
  }
  assert.fail(`not refused (${re})`);
};

test('cost to draw: dashes and segments are counted at rebuild, copies included', () => {
  // The review's icon: 2,000 dashed circles, each some 69,000 dashes.
  refusedFor(wrap('<circle cx="12" cy="12" r="11" fill="none" stroke="#000" stroke-linecap="round" stroke-dasharray="0.001"/>'.repeat(2000)), /dashes/);
  // A dash pattern inherited from a group counts too, and so do use copies.
  const circ = 2 * Math.PI * 11;
  // n dashes on each copy: one value repeats as dash and gap.
  const dashed = (n, copies = 1) => wrap(`<defs><circle id="c" cx="12" cy="12" r="11" fill="none" stroke="#000"/></defs><g stroke-dasharray="${circ / (2 * n)}">${'<use href="#c"/>'.repeat(copies)}</g>`);
  rebuildSvg(dashed(MAX_DASHES * 0.9));
  refusedFor(dashed(MAX_DASHES * 1.1), /dashes/);
  rebuildSvg(dashed(MAX_DASHES / 10 * 0.9, 10));
  refusedFor(dashed(MAX_DASHES / 10 * 1.1, 10), /dashes/);
  // An odd pattern repeats twice (three equal values: a dash every two of
  // them); a zero one draws a plain stroke.
  const odd = (n) => wrap(`<circle r="11" cx="12" cy="12" stroke-dasharray="${Array(3).fill(circ / (2 * n)).join(' ')}"/>`);
  rebuildSvg(odd(MAX_DASHES * 0.9));
  refusedFor(odd(MAX_DASHES * 1.1), /dashes/);
  rebuildSvg(wrap('<circle r="11" cx="12" cy="12" stroke-dasharray="0 0"/>'));
  // Arcs are measured along the arc, not by their radii.
  rebuildSvg(wrap(`<path d="M2 12a1e9 1e9 0 0 1 20 0" stroke-dasharray="${20 / (MAX_DASHES * 0.9)}"/>`));
  // Segments, copies included.
  const seg = (n) => wrap(`<defs><path id="p" d="M0 0${'l1 1'.repeat(1000)}"/></defs>${'<use href="#p"/>'.repeat(n)}`);
  rebuildSvg(seg(Math.floor(MAX_SEGMENTS / 1001)));
  refusedFor(seg(Math.ceil(MAX_SEGMENTS / 1001) + 1), /segments/);
});

test('cost to rebuild: the size is held before reading, style matching is counted, each icon has a work budget', () => {
  const head = `<svg xmlns="${SVG_NS}" viewBox="0 0 24 24">`;
  const fill = (n, f) => {
    let s = '';
    for (let i = 0; s.length < n; i++) s += f(i);
    return s;
  };
  // Past the size limit nothing is read: no work at all.
  assert.equal(refusedFor(head + ' '.repeat(MAX_BYTES) + '</svg>', /larger than an icon/), 0);
  assert.equal(refusedFor(head + '<title>' + 'é'.repeat(MAX_BYTES / 2) + '</title></svg>', /larger than an icon/), 0, 'counted as UTF-8');
  // The review's inputs, cut to the size limit.
  const rules = (n, d) => Array.from({ length: n }, () => 'path{' + 'fill:red;'.repeat(d) + '}').join('');
  refusedFor(`${head}<style>${rules(1000, 3)}</style><path d="M0 0h1"/></svg>`, /declarations/);
  refusedFor(`${head}<style>${'.a{}'.repeat(1001)}</style></svg>`, /style rules/);
  // Every path a kind of its own (its own id), every one matching all the
  // rules: the work grows, and stops at the icon's budget.
  const every = `${head}<style>${Array.from({ length: 10 }, () => '.a{' + 'stroke:#123;'.repeat(200) + '}').join('')}</style>${fill(MAX_BYTES - 30000, (i) => `<path class="a" id="i${i}" d="M0 0h1"/>`)}</svg>`;
  const w = refusedFor(every, /too much work/);
  assert.ok(w > ICON_WORK && w <= ICON_WORK + 2001, `stopped at the budget (${w})`);
  // Elements of one kind share the rules' work: the same rules over the
  // same number of paths of one kind cost a few hundred thousand.
  const same = rebuildSvg(`${head}<style>${Array.from({ length: 10 }, () => '.a{' + 'stroke:#123;'.repeat(200) + '}').join('')}</style>${'<path class="a" d="M0 0h1"/>'.repeat(5000)}</svg>`);
  assert.ok(same.work < ICON_WORK / 4, `one kind, matched once (${same.work})`);
  // A budget given by the caller holds as well.
  assert.throws(() => rebuildSvg(wrap('<path d="M0 0h1"/>'.repeat(100)), { budget: 1000 }), /work a theme may take/);
});

test('cost to open a theme: icons share one budget, past it they are left out and named; nothing is rebuilt twice', async () => {
  const { normalize, iconRefusals, iconRebuildWork, THEME_WORK, ICON_KEYS } = await import('../web/scheme.js');
  // Heavy icons, each a little different, each under its own budget.
  const heavy = (i) => `<svg xmlns="${SVG_NS}" viewBox="0 0 24 24"><style>${Array.from({ length: 10 }, () => '.a{' + 'stroke:#123;'.repeat(200) + '}').join('')}</style>${Array.from({ length: 700 }, (_, k) => `<path class="a" id="i${k}" d="M${i} 0h1"/>`).join('')}</svg>`;
  const one = rebuildSvg(heavy(0)).work;
  assert.ok(one > ICON_WORK / 4 && one < ICON_WORK, `a heavy icon (${one})`);
  const keys = [...ICON_KEYS].slice(0, 70);
  const custom = Object.fromEntries(keys.map((k, i) => [k, url(heavy(i + 1))]));
  const before = iconRebuildWork();
  const t = normalize({ icons: { custom } });
  const spent = iconRebuildWork() - before;
  assert.ok(spent <= THEME_WORK + ICON_WORK, `the theme's budget holds (${spent})`);
  const refused = iconRefusals();
  assert.ok(refused.length > 0 && Object.keys(t.icons.custom).length > 0);
  assert.equal(Object.keys(t.icons.custom).length + refused.length, keys.length);
  for (const r of refused) assert.match(r.reason, /work a theme may take/);
  // Normalising the result again rebuilds nothing.
  const again = iconRebuildWork();
  normalize(t);
  assert.equal(iconRebuildWork(), again);
});
