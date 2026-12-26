// Writes web/icons/bootstrap.js (the Bootstrap Icons the built-in themes use,
// as path data), web/icons/editor.js (the editor's own icons, never part of a
// theme) and web/icons/LICENSE-bootstrap-icons.txt from a local copy of
// the pinned release, checked against tools/bootstrap-icons.txt. Runs offline:
//
//   node tools/bootstrap-icons.mjs PATH
//
// PATH is the release's npm tarball (bootstrap-icons-<version>.tgz) or its
// unpacked package folder (with LICENSE and icons/). Fetch it once from the
// official source named in the list, for example
//   curl -LO https://registry.npmjs.org/bootstrap-icons/-/bootstrap-icons-1.13.2.tgz
//
// Each icon is cut down to what the console's SVG renderer (plutosvg) and the
// preview both draw the same way: its paths (a circle becomes a path), each
// with its fill rule; class, currentColor and sizes are dropped. An element or
// attribute outside that subset stops the generator instead of being passed on.
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePath } from './icon-geom.mjs';
import { parsePathData, printPathData } from '../web/svg-rebuild.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sha = (b) => createHash('sha256').update(b).digest('hex');

// { version, tarball, tarballSha256, license, icons: [{ name, sha256, parts }],
// editor: [...] }: sha256 of each source file, and `parts`, the SHA-256 of
// the path data the generator makes from it (partsHash), which the tests
// check the shipped file against. `icons` is the built-in icon set (what a
// theme may carry); the icons after the line `editor` are the editor's own
// (its settings rows, lists and bars), written to a file of their own so
// that they never reach a theme.
export function readPins(text) {
  const out = { icons: [], editor: [] };
  let list = out.icons;
  for (const line of text.split('\n')) {
    const [k, v, w] = line.trim().split(/\s+/);
    if (!k || k.startsWith('#')) continue;
    if (k === 'editor' && v === undefined) {
      list = out.editor;
      continue;
    }
    if (k === 'version') out.version = v;
    else if (k === 'tarball') out.tarball = v;
    else if (k === 'tarball-sha256') out.tarballSha256 = v;
    else if (k === 'tarball-integrity') out.integrity = v;
    else if (k === 'LICENSE') out.license = v;
    else list.push({ name: k, sha256: v, parts: w || null });
  }
  return out;
}

// The files of a .tgz (ustar), as { name: Buffer }.
function untar(gz) {
  const b = gunzipSync(gz);
  const files = {};
  let p = 0;
  let longName = null;
  while (p + 512 <= b.length) {
    const head = b.subarray(p, p + 512);
    if (head.every((x) => x === 0)) break;
    const str = (o, n) => head.subarray(o, o + n).toString('latin1').replace(/\0.*$/s, '');
    let name = str(0, 100);
    const prefix = str(345, 155);
    if (prefix) name = `${prefix}/${name}`;
    const size = parseInt(str(124, 12).trim() || '0', 8);
    const type = String.fromCharCode(head[156] || 48);
    const body = b.subarray(p + 512, p + 512 + size);
    if (type === 'L') longName = body.toString('latin1').replace(/\0.*$/s, '');
    else if (type === '0' || type === '\0') {
      files[longName || name] = Buffer.from(body);
      longName = null;
    }
    p += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

// The SHA-256 of an icon's path data as shipped: its parts as JSON.
export const partsHash = (parts) => sha(JSON.stringify(parts));

// One icon's SVG text to [{ d, rule }], refusing anything else.
export function svgParts(name, text) {
  const svg = /^\s*<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/.exec(text);
  if (!svg) throw new Error(`${name}: not a single <svg> element`);
  // Attributes in double quotes only: whatever else is in a tag (single
  // quotes, bare words) stops the generator.
  const attrs = (s) => {
    const re = /([\w:-]+)="([^"]*)"/g;
    const rest = s.replace(re, '').replace(/\/\s*$/, '').trim();
    if (rest) throw new Error(`${name}: cannot read "${rest.slice(0, 40)}" in a tag`);
    return Object.fromEntries([...s.matchAll(re)].map((m) => [m[1], m[2]]));
  };
  const top = attrs(svg[1]);
  if (top.viewBox !== '0 0 16 16') throw new Error(`${name}: viewBox is ${top.viewBox}, not 0 0 16 16`);
  for (const k of Object.keys(top)) {
    if (!['xmlns', 'width', 'height', 'fill', 'class', 'viewBox'].includes(k)) throw new Error(`${name}: <svg> attribute ${k}`);
  }
  if (top.fill !== 'currentColor') throw new Error(`${name}: fill ${top.fill}`);
  const parts = [];
  const body = svg[2].replace(/>\s+</g, '><').trim();
  const re = /<(\w+)\b([^>]*?)\/>/g;
  let rest = body;
  for (const m of body.matchAll(re)) {
    rest = rest.replace(m[0], '');
    const [, tag, raw] = m;
    const a = attrs(raw);
    const allowed = { path: ['d', 'fill-rule'], circle: ['cx', 'cy', 'r'] }[tag];
    if (!allowed) throw new Error(`${name}: <${tag}> is not converted`);
    for (const k of Object.keys(a)) if (!allowed.includes(k)) throw new Error(`${name}: <${tag}> attribute ${k}`);
    let d;
    if (tag === 'path') d = a.d;
    else {
      const [cx, cy, r] = [a.cx, a.cy, a.r].map(Number);
      // Two half arcs, as plutosvg and a browser both draw a circle.
      // Printed as web/svg-rebuild.js prints path data (no space before a
      // minus sign), so the export's rebuild leaves it as it is.
      d = printPathData(parsePathData(`M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`));
    }
    parsePath(d); // refuses path data the geometry tools cannot read
    const rule = a['fill-rule'];
    if (rule && rule !== 'evenodd' && rule !== 'nonzero') throw new Error(`${name}: fill-rule ${rule}`);
    parts.push(rule === 'evenodd' ? { d, rule } : { d });
  }
  if (rest.trim()) throw new Error(`${name}: unexpected content ${rest.slice(0, 60)}`);
  if (!parts.length) throw new Error(`${name}: no shapes`);
  return parts;
}

export function generate(source, pins) {
  let read;
  if (statSync(source).isDirectory()) {
    read = (rel) => readFileSync(join(source, rel));
  } else {
    const gz = readFileSync(source);
    if (sha(gz) !== pins.tarballSha256) throw new Error(`${source}: SHA-256 ${sha(gz)} is not the pinned ${pins.tarballSha256}`);
    const integrity = 'sha512-' + createHash('sha512').update(gz).digest('base64');
    if (pins.integrity && integrity !== pins.integrity) throw new Error(`${source}: integrity ${integrity} is not the pinned one`);
    const files = untar(gz);
    read = (rel) => {
      const f = files[`package/${rel}`];
      if (!f) throw new Error(`${source}: no package/${rel}`);
      return f;
    };
  }
  const license = read('LICENSE');
  if (sha(license) !== pins.license) throw new Error(`LICENSE: SHA-256 ${sha(license)} is not the pinned ${pins.license}`);
  const convert = (list) => {
    const icons = {};
    for (const { name, sha256, parts: pinned } of list) {
      const svg = read(`icons/${name}.svg`);
      if (sha(svg) !== sha256) throw new Error(`${name}.svg: SHA-256 ${sha(svg)} is not the pinned ${sha256}`);
      const parts = svgParts(name, svg.toString('utf8'));
      // The output is pinned too: a change in the conversion shows here.
      if (partsHash(parts) !== pinned) throw new Error(`${name}: path data SHA-256 ${partsHash(parts)} is not the pinned ${pinned || '(none: add it as the third column)'}`);
      icons[name] = { sha256, parts };
    }
    return icons;
  };
  const icons = convert(pins.icons);
  const editor = convert(pins.editor || []);
  const lines = [
    '// Generated by tools/bootstrap-icons.mjs from Bootstrap Icons',
    `// ${pins.version} (https://github.com/twbs/icons, MIT; the licence is in`,
    '// web/icons/LICENSE-bootstrap-icons.txt and BOOTSTRAP_LICENSE below). Only the',
    '// icons the built-in set uses, as path data in their 16-unit box, each part',
    '// with its fill rule. Do not edit by hand; tools/bootstrap-icons.txt lists',
    '// the release and the SHA-256 of every source file.',
    `export const BOOTSTRAP_VERSION = ${JSON.stringify(pins.version)};`,
    '',
    `export const BOOTSTRAP_LICENSE = ${JSON.stringify(license.toString('utf8'))};`,
    '',
    '// name: { sha256 of icons/<name>.svg, parts: [{ d, rule }] }',
    'export const BI = {',
    ...Object.entries(icons).map(([n, v]) => `  ${JSON.stringify(n)}: ${JSON.stringify(v)},`),
    '};',
    '',
  ];
  const editorLines = [
    '// Generated by tools/bootstrap-icons.mjs from Bootstrap Icons',
    `// ${pins.version} (https://github.com/twbs/icons, MIT; the licence is in`,
    '// web/icons/LICENSE-bootstrap-icons.txt). The editor\'s own icons: its',
    '// settings rows, lists and bars, drawn by the page and never written into',
    '// a theme. Path data in their 16-unit box, each part with its fill rule.',
    '// Do not edit by hand; tools/bootstrap-icons.txt lists the release and the',
    '// SHA-256 of every source file.',
    '// name: { sha256 of icons/<name>.svg, parts: [{ d, rule }] }',
    'export const EDITOR_ICONS = {',
    ...Object.entries(editor).map(([n, v]) => `  ${JSON.stringify(n)}: ${JSON.stringify(v)},`),
    '};',
    '',
  ];
  return { js: lines.join('\n'), editorJs: editorLines.join('\n'), license };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const src = process.argv[2];
  if (!src) {
    console.error('usage: node tools/bootstrap-icons.mjs bootstrap-icons-<version>.tgz | package-folder');
    process.exit(2);
  }
  const pins = readPins(readFileSync(join(root, 'tools', 'bootstrap-icons.txt'), 'utf8'));
  const { js, editorJs, license } = generate(src, pins);
  writeFileSync(join(root, 'web', 'icons', 'bootstrap.js'), js);
  writeFileSync(join(root, 'web', 'icons', 'editor.js'), editorJs);
  writeFileSync(join(root, 'web', 'icons', 'LICENSE-bootstrap-icons.txt'), license);
  console.log(`Bootstrap Icons ${pins.version}: ${pins.icons.length} icons written to web/icons/bootstrap.js, ${pins.editor.length} to web/icons/editor.js`);
}
