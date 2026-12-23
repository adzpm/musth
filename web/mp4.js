// Minimal MP4 writer for one H.264 video track, as produced by the browser's
// VideoEncoder in "avc" format. Enough for the frontend's FFmpeg-based
// player: ftyp, moov (one trak, all samples in one chunk) and mdat.

function box(type, ...parts) {
  const body = parts.flat();
  const size = 8 + body.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  v.setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let pos = 8;
  for (const p of body) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function u8(...bytes) {
  return new Uint8Array(bytes);
}

function u16(n) {
  return u8((n >> 8) & 255, n & 255);
}

function u32(n) {
  return u8((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
}

function str(s) {
  return new Uint8Array([...s].map((c) => c.charCodeAt(0)));
}

const zeros = (n) => new Uint8Array(n);
const MATRIX = [u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000)];

// samples: [{ data: Uint8Array, key: boolean }], avcC: the encoder's
// decoderConfig.description (an AVCDecoderConfigurationRecord).
export function makeMp4({ width, height, fps, avcC, samples }) {
  const timescale = fps * 1000;
  const delta = 1000;
  const duration = samples.length * delta;
  const durationMs = Math.round((samples.length * 1000) / fps);

  const ftyp = box('ftyp', str('isom'), u32(0x200), str('isom'), str('iso2'), str('avc1'), str('mp41'));

  const mvhd = box('mvhd', u32(0), u32(0), u32(0), u32(1000), u32(durationMs), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(2));
  const tkhd = box('tkhd', u32(3), u32(0), u32(0), u32(1), u32(0), u32(durationMs), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width << 16), u32(height << 16));
  const mdhd = box('mdhd', u32(0), u32(0), u32(0), u32(timescale), u32(duration), u16(0x55c4), u16(0));
  const hdlr = box('hdlr', u32(0), u32(0), str('vide'), zeros(12), str('VideoHandler'), u8(0));
  const vmhd = box('vmhd', u32(1), zeros(8));
  const dinf = box('dinf', box('dref', u32(0), u32(1), box('url ', u32(1))));

  const avc1 = box(
    'avc1',
    zeros(6), u16(1), // reserved, data reference index
    zeros(16), // pre_defined, reserved
    u16(width), u16(height),
    u32(0x00480000), u32(0x00480000), // 72 dpi
    u32(0), u16(1), // reserved, frame count
    zeros(32), // compressor name
    u16(0x0018), u16(0xffff),
    box('avcC', avcC),
  );
  const stsd = box('stsd', u32(0), u32(1), avc1);
  const stts = box('stts', u32(0), u32(1), u32(samples.length), u32(delta));
  const keys = samples.map((s, i) => (s.key ? i + 1 : 0)).filter(Boolean);
  const stss = box('stss', u32(0), u32(keys.length), keys.map(u32));
  const stsc = box('stsc', u32(0), u32(1), u32(1), u32(samples.length), u32(1));
  const stsz = box('stsz', u32(0), u32(0), u32(samples.length), samples.map((s) => u32(s.data.length)));

  // The chunk offset depends on the size of moov, which contains it; the
  // offset field has a fixed size, so build once to measure, then again.
  const build = (offset) => {
    const stco = box('stco', u32(0), u32(1), u32(offset));
    const stbl = box('stbl', stsd, stts, stss, stsc, stsz, stco);
    const minf = box('minf', vmhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    const trak = box('trak', tkhd, mdia);
    return box('moov', mvhd, trak);
  };
  const moovSize = build(0).length;
  const moov = build(ftyp.length + moovSize + 8);
  const mdat = box('mdat', samples.map((s) => s.data));

  const out = new Uint8Array(ftyp.length + moov.length + mdat.length);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  out.set(mdat, ftyp.length + moov.length);
  return out;
}

// Top-level and nested box listing, for tests and for checking user files.
export function readBoxes(bytes, start = 0, end = bytes.length) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    const size = v.getUint32(p);
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    if (size < 8 || p + size > end) break;
    out.push({ type, start: p, size });
    p += size;
  }
  return out;
}

// Video codec of an MP4 file, from its sample description (avc1, hvc1, ...).
export function mp4VideoCodec(bytes) {
  const containers = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);
  const walk = (s, e) => {
    for (const b of readBoxes(bytes, s, e)) {
      if (containers.has(b.type)) {
        const r = walk(b.start + 8, b.start + b.size);
        if (r) return r;
      } else if (b.type === 'stsd') {
        const entry = b.start + 16;
        const fourcc = String.fromCharCode(...bytes.subarray(entry + 4, entry + 8));
        if (fourcc !== 'mp4a') return fourcc;
      }
    }
    return null;
  };
  const top = readBoxes(bytes);
  if (!top.length || top[0].type !== 'ftyp') return null;
  return walk(0, bytes.length);
}
