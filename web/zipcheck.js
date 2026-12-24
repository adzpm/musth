// What muOS's own SAFE_ARCHIVE check refuses, refused before a theme is
// pushed: absolute or parent paths, backslashes, NUL, symbolic links, too
// many entries, too much unpacked data, extreme compression; and it must be
// a theme (version.txt at the top). The central directory is walked by its
// size, its entry count must agree with the end record, and each local
// header must carry the same name as its directory entry (busybox unzip
// reads the local headers). The twin of check_archive in musth/console.py;
// both pass tests/vectors/archives.

export function checkArchive(bytes, limits) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('not a zip archive');
  const count = v.getUint16(end + 10, true);
  const dirSize = v.getUint32(end + 12, true);
  const dirOffset = v.getUint32(end + 16, true);
  // Bytes before the archive (a self-extractor stub) move every offset.
  const shift = end - (dirOffset + dirSize);
  if (shift < 0) throw new Error('not a zip archive (bad directory)');
  let p = dirOffset + shift;
  const stop = p + dirSize;
  let total = 0;
  let walked = 0;
  const names = new Set();
  const dec = new TextDecoder();
  while (p < stop) {
    if (p + 46 > stop || v.getUint32(p, true) !== 0x02014b50) throw new Error('not a zip archive (bad directory)');
    walked++;
    if (walked > limits.maxEntries) throw new Error('too many files in the archive');
    const csize = v.getUint32(p + 20, true);
    const size = v.getUint32(p + 24, true);
    const nlen = v.getUint16(p + 28, true);
    const xlen = v.getUint16(p + 30, true);
    const clen = v.getUint16(p + 32, true);
    const attr = v.getUint32(p + 38, true);
    const local = v.getUint32(p + 42, true) + shift;
    const raw = b.subarray(p + 46, p + 46 + nlen);
    const name = dec.decode(raw);
    if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..') || name.includes('\0')) throw new Error(`unsafe path in the archive: ${JSON.stringify(name)}`);
    if (((attr >>> 16) & 0o170000) === 0o120000) throw new Error(`symbolic link in the archive: ${JSON.stringify(name)}`);
    if (local + 30 > b.length || v.getUint32(local, true) !== 0x04034b50) throw new Error(`not a zip archive (no local header for ${JSON.stringify(name)})`);
    const lnlen = v.getUint16(local + 26, true);
    const lraw = b.subarray(local + 30, local + 30 + lnlen);
    if (lraw.length !== raw.length || lraw.some((x, i) => x !== raw[i])) throw new Error(`unsafe archive: the local name of ${JSON.stringify(name)} differs`);
    total += size;
    if (csize && size > 1_000_000 && size / csize > limits.maxRatio) throw new Error(`suspiciously compressed file in the archive: ${JSON.stringify(name)}`);
    names.add(name);
    p += 46 + nlen + xlen + clen;
  }
  if (walked !== count) throw new Error('not a zip archive (the end record and the directory disagree)');
  if (total > limits.maxTotalBytes) throw new Error('the archive unpacks to too much data');
  if (!names.has('version.txt')) throw new Error('not a theme archive (no version.txt)');
}
