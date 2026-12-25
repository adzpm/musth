// Writes tests/vectors/exact-svg-bootstrap.json: a few Bootstrap Icons
// (filled shapes, fill-rule evenodd, elliptical arcs, several paths and
// circles on a 16-unit grid, as the built-in variants' icons will be),
// rendered by the C plutosvg reference at SIZES, with the SVG text and the
// icons' MIT licence, so the JavaScript port can be checked without the
// network. make-vectors.sh fetches the files and checks their hashes.
//
//   node bootstrap-vectors.mjs LIST CACHE_DIR PLUTOSVG_REF OUT
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export const SIZES = [12, 16, 20, 24, 25, 30, 32, 36, 48];

// { tag, license, icons: [{ name, sha256 }] } from the list file.
export function readList(text) {
  const out = { tag: null, license: null, icons: [] };
  for (const line of text.split('\n')) {
    const [k, v] = line.trim().split(/\s+/);
    if (!k || k.startsWith('#')) continue;
    if (k === 'tag') out.tag = v;
    else if (k === 'LICENSE') out.license = v;
    else out.icons.push({ name: k, sha256: v });
  }
  return out;
}

if (process.argv[1] && process.argv[1].endsWith('bootstrap-vectors.mjs')) {
  const [listFile, cache, ref, outFile] = process.argv.slice(2);
  const list = readList(readFileSync(listFile, 'utf8'));
  const sha = (s) => createHash('sha256').update(s).digest('hex');
  const inputs = {}, outputs = {};
  for (const { name } of list.icons) {
    const file = join(cache, `bootstrap-icons-${list.tag}-${name}.svg`);
    inputs[name] = readFileSync(file, 'utf8');
    const r = spawnSync(ref, [SIZES.join(','), file], { maxBuffer: 1 << 28 });
    if (r.status !== 0) throw new Error(`plutosvg-ref failed on ${name}`);
    outputs[name] = sha(r.stdout);
  }
  const json = {
    source: `Bootstrap Icons ${list.tag}, https://github.com/twbs/icons (icons/<name>.svg)`,
    license: readFileSync(join(cache, `bootstrap-icons-${list.tag}-LICENSE`), 'utf8'),
    plutovg: process.env.PLUTOVG_TAG || '',
    plutosvg: process.env.PLUTOSVG_TAG || '',
    sizes: SIZES.join(','),
    inputs,
    outputs,
  };
  writeFileSync(outFile, JSON.stringify(json, null, 2) + '\n');
}
