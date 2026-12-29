// Is this really a PNG, JPEG, GIF or WebP? Not only its first bytes: the whole structure is walked to its proper end, so
// a text or key file with an image's first bytes in front is refused. Whatever follows the end of the image (some
// cameras append data, and anything could hide there) is not part of it: callers use only bytes 0..end.
export interface RealImage { type: 'png' | 'jpeg' | 'gif' | 'webp'; width: number; height: number; end: number }

const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(b: Buffer, from: number, to: number): number {
  let c = 0xffffffff;
  for (let i = from; i < to; i++) c = CRC[(c ^ b[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function png(b: Buffer): RealImage | null {
  let width = 0, height = 0, data = false;
  for (let o = 8, n = 0; o + 12 <= b.length; n++) {
    const len = b.readUInt32BE(o), type = b.toString('latin1', o + 4, o + 8), next = o + 12 + len;
    if (next > b.length || !/^[A-Za-z]{4}$/.test(type) || crc32(b, o + 4, next - 4) !== b.readUInt32BE(next - 4)) return null;
    if (n === 0) {
      if (type !== 'IHDR' || len !== 13) return null;
      width = b.readUInt32BE(o + 8); height = b.readUInt32BE(o + 12);
    } else if (type === 'IDAT') data = true;
    else if (type === 'IEND') return len === 0 && data ? { type: 'png', width, height, end: next } : null;
    o = next;
  }
  return null;
}

function jpeg(b: Buffer): RealImage | null {
  let width = 0, height = 0, scan = false;
  for (let o = 2; o + 2 <= b.length;) {
    if (b[o] !== 0xff) return null;
    const m = b[o + 1]!;
    if (m === 0xff) { o++; continue; }                                  // padding
    if (m === 0xd9) return scan && width ? { type: 'jpeg', width, height, end: o + 2 } : null;
    if (m === 0 || m === 1 || (m >= 0xd0 && m <= 0xd8) || o + 4 > b.length) return null;
    const next = o + 2 + b.readUInt16BE(o + 2);
    if (next < o + 4 || next > b.length) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (next < o + 9) return null;
      height = b.readUInt16BE(o + 5); width = b.readUInt16BE(o + 7);
    }
    o = next;
    if (m === 0xda) {                                                   // compressed data, up to the next real marker
      if (!width) return null;
      scan = true;
      for (;;) {
        o = b.indexOf(0xff, o);
        if (o < 0 || o + 1 >= b.length) return null;
        const x = b[o + 1]!;
        if (x === 0 || (x >= 0xd0 && x <= 0xd7)) o += 2; else break;
      }
    }
  }
  return null;
}

function gif(b: Buffer): RealImage | null {
  if (!/^GIF8[79]a$/.test(b.toString('latin1', 0, 6)) || b.length < 14) return null;
  const width = b.readUInt16LE(6), height = b.readUInt16LE(8);
  const table = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  const blocks = (o: number) => { while (o < b.length) { const n = b[o]!; o += n + 1; if (!n) return o; } return -1; };
  let frames = 0;
  for (let o = 13 + table(b[10]!); o >= 0 && o < b.length;) {
    if (b[o] === 0x3b) return frames ? { type: 'gif', width, height, end: o + 1 } : null;
    if (b[o] === 0x21) o = blocks(o + 2);
    else if (b[o] === 0x2c && o + 11 < b.length) {
      const at = o + 10 + table(b[o + 9]!);
      if (at >= b.length || b[at]! < 2 || b[at]! > 11) return null;
      o = blocks(at + 1); frames++;
    } else return null;
  }
  return null;
}

const WEBP_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP', 'EXIF', 'XMP ']);
function webp(b: Buffer): RealImage | null {
  const end = 8 + b.readUInt32LE(4);
  if (end > b.length || end < 30) return null;
  let width = 0, height = 0, data = false;
  for (let o = 12; o < end;) {
    if (o + 8 > end) return null;
    const type = b.toString('latin1', o, o + 4), len = b.readUInt32LE(o + 4), at = o + 8, next = at + len + (len & 1);
    if (!WEBP_CHUNKS.has(type) || next > end) return null;
    if (type === 'VP8X' && len >= 10) { width = 1 + b.readUIntLE(at + 4, 3); height = 1 + b.readUIntLE(at + 7, 3); }
    else if (type === 'VP8 ') {
      if (len < 10 || b[at + 3] !== 0x9d || b[at + 4] !== 0x01 || b[at + 5] !== 0x2a) return null;
      data = true;
      if (!width) { width = b.readUInt16LE(at + 6) & 0x3fff; height = b.readUInt16LE(at + 8) & 0x3fff; }
    } else if (type === 'VP8L') {
      if (len < 5 || b[at] !== 0x2f) return null;
      data = true;
      const bits = b.readUInt32LE(at + 1);
      if (!width) { width = 1 + (bits & 0x3fff); height = 1 + ((bits >>> 14) & 0x3fff); }
    } else if (type === 'ANMF' && width) data = true;
    o = next;
  }
  return data ? { type: 'webp', width, height, end } : null;
}

export function realImage(b: Buffer): RealImage | null {
  if (b.length < 14) return null;
  const r = b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a ? png(b)
    : b[0] === 0xff && b[1] === 0xd8 ? jpeg(b)
    : b.toString('latin1', 0, 4) === 'GIF8' ? gif(b)
    : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? webp(b) : null;
  return r && r.width > 0 && r.height > 0 ? r : null;
}
