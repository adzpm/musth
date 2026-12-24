// What muOS's own SAFE_ARCHIVE check refuses, refused before a theme is
// pushed: absolute or parent paths, backslashes, symbolic links, too many
// entries, too much unpacked data, extreme compression; and it must be a
// theme (version.txt at the top). The twin of check_archive in
// musth/console.py; both pass tests/vectors/archives.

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
  let p = v.getUint32(end + 16, true);
  if (count > limits.maxEntries) throw new Error('too many files in the archive');
  let total = 0;
  const names = new Set();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) throw new Error('not a zip archive (bad directory)');
    const csize = v.getUint32(p + 20, true);
    const size = v.getUint32(p + 24, true);
    const nlen = v.getUint16(p + 28, true);
    const xlen = v.getUint16(p + 30, true);
    const clen = v.getUint16(p + 32, true);
    const attr = v.getUint32(p + 38, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nlen));
    if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..') || name.includes('\0')) throw new Error(`unsafe path in the archive: ${JSON.stringify(name)}`);
    if (((attr >>> 16) & 0o170000) === 0o120000) throw new Error(`symbolic link in the archive: ${JSON.stringify(name)}`);
    total += size;
    if (csize && size > 1_000_000 && size / csize > limits.maxRatio) throw new Error(`suspiciously compressed file in the archive: ${JSON.stringify(name)}`);
    names.add(name);
    p += 46 + nlen + xlen + clen;
  }
  if (total > limits.maxTotalBytes) throw new Error('the archive unpacks to too much data');
  if (!names.has('version.txt')) throw new Error('not a theme archive (no version.txt)');
}
