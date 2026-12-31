// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Small whole photos and clips, made by code, for the tests of the damage check
// (is a file empty, is its beginning or end missing, was the recording never
// closed), and helpers that damage them. WAV files are in wav.js. The same
// options give the same bytes on every machine; another seed gives another
// picture, so two files of a card are not equal by accident.
//
//   const M = require('./lib/media');
//   M.writeCard('/tmp/card', [
//     { name: 'DCIM/100_PANA/P1000001.RW2', data: M.makeRw2({ seed: 1 }), mtime: '2026-12-19T10:00:00Z' },
//     { name: 'DCIM/100_PANA/P1000002.JPG', data: M.cut(M.makeJpg({ seed: 2 }), 0.5) },
//   ]);
//
// Every make function returns a Buffer. All options are optional.
//   for all     seed     a whole number (default 1)
//               width, height   of the picture
//               behind   bytes behind the end: a number of them, or a Buffer
//   makeRw2     format   8 (default, Panasonic S1 II: two strips, their lengths in bits)
//                        or 4 (GH5: 14 pixels in 16 bytes, in blocks of 16 KB)
//               model    default 'DC-S1M2' or 'DC-GH5'
//               padding  zero bytes behind the picture data
//   makeJpg     model    in the EXIF block (default 'DC-S1M2'); date 'YYYY:MM:DD HH:MM:SS'
//               gray     one channel, with the sampling 2x2 in the header
//               progressive
//               mpf      an index of pictures (MPF) and a second picture
//               small    a small picture in the EXIF block, behind its tables
//               restart  a restart mark after so many units of blocks
//               blank    the lower half has one colour
//   makeMov     brand    'qt  ' (default) or 'mp42'
//               codec    'avc1' (default), 'apch' or another ProRes 422 tag, 'hvc1', 'aprn'
//               indexFirst  the index in front of the picture data, as the S1 II writes it
//               frames   default 3
//               open     no index: a recording that was never closed
//   makeMp4     makeMov with the brand mp42
//   makeTiffRaw order    'II' (default) or 'MM'; magic, two characters (default '*\0')
//               model, tiles (4 of them in place of one strip)
//               sub      the picture data in a sub table, a preview in the first one
//               preview  a preview with [place, length] in the first table, inside the file or not
//               compression, stated   the length the strip states (default: its own)
//   makeRaf, makeX3f, makeCr3 (model), makeHeic (thumb: [place, length] of a small picture)
//   makeMxf     noFooter  the header does not name the place of the last part
//               metadata, index   so many bytes of them behind the head of the last part
//               list     a list of the parts closes the file (random index pack)
//
// What can be decoded: RW2, JPG, and the clips with avc1 (H.264, every macroblock
// as plain samples) and ProRes 422. The clips with hvc1 and aprn only have the
// right shape: the tables, and in hvc1 the chain of units with their lengths, are
// in order, but there is no picture in them. The same goes for makeTiffRaw and the
// makers below it: every piece is where the file says, the picture data are any bytes.
//
//   cut(buf, share)                 the first part of a file, 0.5 is half of it
//   zeros(buf, from, to)            a copy with zeros in that place
//   withBeginningOf(buf, other, n)  a copy whose first n bytes are those of other
//                                   (a Buffer, repeated if it is shorter, or one byte value)
'use strict';
const fs = require('fs');
const path = require('path');

// ── Bytes, bits, numbers from a seed ────────────────────────────────────────

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const b16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const b32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const up = (n, step) => Math.ceil(n / step) * step;

// Whole numbers only (mulberry32): random(n) gives 0 to n - 1.
function randomFrom(seed) {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}
function randomBytes(n, seed) {
  const r = randomFrom(seed), b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = r(256);
  return b;
}
const seedOf = (o) => (o.seed != null ? o.seed : 1);
const behind = (o) => (Buffer.isBuffer(o.behind) ? o.behind : randomBytes(o.behind || 0, seedOf(o) + 7777));

// Bits one after another, the highest bit of a value first. bytes(): the first bit
// is the highest of its byte, or the lowest one (lowFirst).
class Bits {
  constructor() { this.b = []; }
  put(value, count) { for (let i = count - 1; i >= 0; i--) this.b.push(Math.floor(value / 2 ** i) & 1); return this; }
  align(bit) { while (this.b.length % 8) this.b.push(bit); return this; }
  bytes(lowFirst) {
    const out = Buffer.alloc(Math.ceil(this.b.length / 8));
    this.b.forEach((v, i) => { if (v) out[i >> 3] |= lowFirst ? 1 << (i & 7) : 128 >> (i & 7); });
    return out;
  }
}
// Code words in order, from [symbol, length] with the lengths rising.
function codesOf(list) {
  const codes = new Map();
  let code = 0, len = list[0][1];
  for (const [symbol, l] of list) { code *= 2 ** (l - len); len = l; codes.set(symbol, [code++, l]); }
  return codes;
}
// A difference as JPEG and Panasonic write it: how many bits it needs, then the bits.
function putDiff(bits, codes, diff, run) {
  const n = diff ? 32 - Math.clz32(Math.abs(diff)) : 0;
  bits.put(...codes.get((run || 0) << 4 | n)).put(diff < 0 ? diff + 2 ** n - 1 : diff, n);
}

// A TIFF directory with its values behind it. tags: [tag, type, value], type 2 text,
// 3 and 4 numbers, 7 bytes. at: where it stands, counted as the places in it are.
// 3 and 4 may be lists. big: the high byte of a number first.
function tiffDir(tags, at, big) {
  const [n16, n32] = big ? [b16, b32] : [u16, u32];
  const head = [n16(tags.length)], tail = [];
  let free = at + 2 + 12 * tags.length + 4;
  for (const [tag, type, value] of tags) {
    const list = [].concat(value);
    let v = type === 3 ? Buffer.concat(list.map(n16)) : type === 4 ? Buffer.concat(list.map(n32)) : type === 2 ? Buffer.from(value + '\0', 'latin1') : value;
    const count = type === 3 || type === 4 ? list.length : v.length;
    if (v.length <= 4) v = Buffer.concat([v, Buffer.alloc(4 - v.length)]);
    else {
      if (v.length % 2) v = Buffer.concat([v, Buffer.alloc(1)]);
      tail.push(v); free += v.length; v = n32(free - v.length);
    }
    head.push(n16(tag), n16(type), n32(count), v);
  }
  return Buffer.concat([...head, u32(0), ...tail]);
}

// ── RW2 ─────────────────────────────────────────────────────────────────────
// The layout of the Panasonic formats 4 and 8 is as RawSpeed (LGPL 2.1 or later) describes it; no code of it was taken.

const RAW_AT = 1024;      // where the picture data starts
const STRIPS = 12;        // places in a table of strips
const table = (list, size) => { const b = Buffer.alloc(2 + STRIPS * size); b.writeUInt16LE(list.length); list.forEach((v, i) => b.writeUIntLE(v, 2 + size * i, size)); return b; };

// Format 8: 2 x 2 pixels at a time, each the difference to the same colour before it;
// a new pair of rows starts from the first pixels of the last one. Four rows of zero
// close a strip. The code words are in the header (tag 0x40); these are our own.
const RAW_CODES = Array.from({ length: 17 }, (_, n) => [n, n < 15 ? 4 : 5]);
function strip8(width, height, random) {
  const bits = new Bits(), codes = codesOf(RAW_CODES);
  let first = [0, 0, 0, 0];
  const row = (next) => {
    let last = first;
    for (let x = 0; x < width; x += 2) {
      const now = last.map((v, k) => next(v, k));
      now.forEach((v, k) => putDiff(bits, codes, v - last[k]));
      if (!x) first = now;
      last = now;
    }
  };
  const base = [0, 0, 0, 0].map(() => 1500 + random(6000));
  for (let y = 0; y < height; y += 2) row((v, k) => Math.min(16000, Math.max(200, (v || base[k]) + random(201) - 100)));
  row(() => 0); row(() => 0);
  return bits;
}
function rw2Format8(width, height, random) {
  const left = up(width / 2 + 1, 8), widths = [left, width - left], strips = widths.map(w => strip8(w, height, random));
  const data = [], places = [];
  let at = RAW_AT;
  strips.forEach((s, i) => {
    let b = s.bytes(true);
    if (i < strips.length - 1) b = Buffer.concat([b, Buffer.alloc(up(b.length, 32) - b.length)]);
    places.push(at); data.push(b); at += b.length;
  });
  const words = codesOf(RAW_CODES), line = (n, v) => Buffer.concat([u16(n), ...Array.from({ length: n }, (_, i) => v(i))]);
  return { data: Buffer.concat(data), tags: [
    [0x39, 7, line(6, () => u32(0x10000))], [0x3a, 7, line(6, () => u32(0))], [0x3b, 3, 0xffff],
    [0x3c, 3, 0], [0x3d, 3, 0], [0x3e, 3, 0], [0x3f, 3, 0],
    [0x40, 7, line(17, (i) => Buffer.concat([u16(words.get(i)[1]), u16(words.get(i)[0])]))], [0x41, 7, line(17, () => u16(0))],
    [0x42, 3, 2], [0x43, 3, 1], [0x44, 7, table(places, 4)], [0x45, 7, table([0, left], 4)],
    [0x46, 7, table(strips.map(s => s.b.length), 4)], [0x47, 7, table(widths, 2)], [0x48, 7, table([height, height], 2)],
  ] };
}
// Format 4: 16 bytes hold 14 pixels, the first two in 12 bits, the others as an 8 bit
// step from the same colour before them; the bytes stand in reverse. The two parts
// of each block of 16 KB change places. The last block is always whole.
function rw2Format4(width, height, random) {
  const BLOCK = 0x4000, SPLIT = 0x1ff8, packs = [], count = Math.ceil(width / 14) * height;
  for (let i = 0; i < count; i++) {
    const p = new Bits().put(1000 + random(400), 12).put(1000 + random(400), 12);
    for (let k = 2; k < 14; k++) { if (k % 3 === 2) p.put(0, 2); p.put(118 + random(21), 8); }
    packs.push(p.bytes().reverse());
  }
  const all = Buffer.concat(packs, up(count * 16, BLOCK)), data = [];
  for (let a = 0; a < all.length; a += BLOCK) data.push(all.subarray(a + BLOCK - SPLIT, a + BLOCK), all.subarray(a, a + BLOCK - SPLIT));
  return { data: Buffer.concat(data), tags: [] };
}
function makeRw2(opts) {
  const o = opts || {}, eight = o.format !== 4, depth = eight ? 14 : 12;
  const width = o.width || (eight ? 64 : 224), height = o.height || (eight ? 48 : 64);
  const raw = (eight ? rw2Format8 : rw2Format4)(width, height, randomFrom(seedOf(o)));
  const dir = tiffDir([
    [0x01, 7, Buffer.from(eight ? '0500' : '0380')], [0x02, 3, width], [0x03, 3, height],
    [0x04, 3, 0], [0x05, 3, 0], [0x06, 3, height], [0x07, 3, width], [0x09, 3, 1], [0x0a, 3, depth],
    [0x0e, 3, 2 ** depth - 1], [0x0f, 3, 2 ** depth - 1], [0x10, 3, 2 ** depth - 1],
    [0x24, 3, 512], [0x25, 3, 256], [0x26, 3, 400], [0x2d, 3, eight ? 8 : 4], ...raw.tags,
    [0x10f, 2, 'Panasonic'], [0x110, 2, o.model || (eight ? 'DC-S1M2' : 'DC-GH5')], [0x112, 3, 1], [0x118, 4, RAW_AT],
  ], 24);
  const head = Buffer.alloc(RAW_AT);
  head.write('IIU\0', 0, 'latin1'); head.writeUInt32LE(24, 4); dir.copy(head, 24);
  return Buffer.concat([head, raw.data, Buffer.alloc(o.padding || 0), behind(o)]);
}

// ── JPG ─────────────────────────────────────────────────────────────────────

// The numbers of the blocks are drawn from the seed, there is no picture behind
// them, so nothing here is rounded. Two small code tables: how many bits a step of
// the mean value has, and the other numbers (zeros in front, bits); 0 ends a block.
const DC_CODES = [0, 1, 2, 3, 4, 5, 6].map(s => [s, 3]);
const AC_CODES = [0, 0xf0, ...[0, 1, 2, 3].flatMap(run => [1, 2, 3].map(n => run << 4 | n))].map(s => [s, 4]);
const segment = (mark, ...parts) => { const d = Buffer.concat(parts); return Buffer.concat([Buffer.from([0xff, mark]), b16(d.length + 2), d]); };
const codeTable = (id, list) => { const n = Buffer.alloc(16); for (const [, l] of list) n[l - 1]++; return Buffer.concat([Buffer.from([id]), n, Buffer.from(list.map(([s]) => s))]); };

function exif(o) {
  const date = o.date || '2026:12:19 10:00:00';
  const main = (sub) => tiffDir([[0x10f, 2, 'Panasonic'], [0x110, 2, o.model || 'DC-S1M2'], [0x112, 3, 1], [0x132, 2, date], [0x8769, 4, sub]], 8);
  const sub = 8 + main(0).length;
  const small = o.small ? jpg({ width: 32, height: 16 }, seedOf(o) + 3333) : Buffer.alloc(0);
  return segment(0xe1, Buffer.from('Exif\0\0II*\0', 'latin1'), u32(8), main(sub), tiffDir([[0x9000, 7, Buffer.from('0230')], [0x9003, 2, date]], sub), small);
}
// The index of pictures. Places count from the 'II' in it, the first picture is 0.
function mpf(first, second, at) {
  const entry = (attr, size, place) => Buffer.concat([u32(attr), u32(size), u32(place), u32(0)]);
  return segment(0xe2, Buffer.from('MPF\0II*\0', 'latin1'), u32(8), tiffDir([
    [0xb000, 7, Buffer.from('0100')], [0xb001, 4, 2],
    [0xb002, 7, Buffer.concat([entry(0x20030000, first, 0), entry(0x00010001, second, first - at)])],
  ], 8));
}
function jpg(o, seed, index) {
  const random = randomFrom(seed), width = o.width || 96, height = o.height || 64;
  // Colour is 4:2:2, as cameras write it.
  const parts = o.gray ? [{ h: 2, v: 2 }] : [{ h: 2, v: 1 }, { h: 1, v: 1 }, { h: 1, v: 1 }];
  const maxH = 2, maxV = parts[0].v, across = Math.ceil(width / (8 * maxH)), down = Math.ceil(height / (8 * maxV));
  for (const p of parts) {
    p.wide = p.h * across;
    p.blocks = Array.from({ length: p.wide * p.v * down }, () => [random(61) - 30, ...Array.from({ length: 63 }, (_, i) => (i < 12 && !random(3) ? random(15) - 7 : 0))]);
    if (o.blank) for (let i = p.blocks.length >> 1; i < p.blocks.length; i++) p.blocks[i].fill(0);
    p.cols = Math.ceil(Math.ceil(width * p.h / maxH) / 8); p.rows = Math.ceil(Math.ceil(height * p.v / maxV) / 8);
  }
  const dcCodes = codesOf(DC_CODES), acCodes = codesOf(AC_CODES);
  // One scan: which channels, from which number of a block to which.
  const scan = (list, from, to) => {
    let bits = new Bits();
    const last = parts.map(() => 0), data = [];
    const close = () => { for (const v of bits.align(1).bytes()) { data.push(v); if (v === 0xff) data.push(0); } bits = new Bits(); last.fill(0); };
    const put = (p, x, y) => {
      const b = p.blocks[y * p.wide + x], c = parts.indexOf(p);
      if (!from) { putDiff(bits, dcCodes, b[0] - last[c]); last[c] = b[0]; }
      let run = 0;
      for (let i = Math.max(1, from); i <= to; i++) {
        if (!b[i]) { run++; continue; }
        putDiff(bits, acCodes, b[i], run); run = 0;
      }
      if (run) bits.put(...acCodes.get(0));
    };
    if (list.length === 1) for (let y = 0; y < list[0].rows; y++) for (let x = 0; x < list[0].cols; x++) put(list[0], x, y);
    else for (let my = 0, n = 0; my < down; my++) for (let mx = 0; mx < across; mx++, n++) {
      if (o.restart && n && n % o.restart === 0) { close(); data.push(0xff, 0xd0 | (n / o.restart - 1) % 8); }
      for (const p of list) for (let y = 0; y < p.v; y++) for (let x = 0; x < p.h; x++) put(p, mx * p.h + x, my * p.v + y);
    }
    close();
    return Buffer.concat([segment(0xda, Buffer.from([list.length, ...list.flatMap(p => [parts.indexOf(p) + 1, 0]), from, to, 0])), Buffer.from(data)]);
  };
  // Never more than three zeros between two numbers.
  for (const p of parts) for (const b of p.blocks) {
    let end = 63, run = 0;
    while (end && !b[end]) end--;
    for (let i = 1; i < end; i++) { run = b[i] ? 0 : run + 1; if (run === 4) { b[i] = 1; run = 0; } }
  }
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]), exif(o), index || Buffer.alloc(0),
    segment(0xdb, Buffer.from([0]), Buffer.from(Array.from({ length: 64 }, (_, i) => 8 + (i >> 2)))),
    segment(o.progressive ? 0xc2 : 0xc0, Buffer.from([8]), b16(height), b16(width), Buffer.from([parts.length, ...parts.flatMap((p, i) => [i + 1, p.h << 4 | p.v, 0])])),
    segment(0xc4, codeTable(0x00, DC_CODES), codeTable(0x10, AC_CODES)),
    o.restart ? segment(0xdd, b16(o.restart)) : Buffer.alloc(0),
    ...(o.progressive ? [scan(parts, 0, 0), ...parts.map(p => scan([p], 1, 63))] : [scan(parts, 0, 63)]),
    Buffer.from([0xff, 0xd9]),
  ]);
}
function makeJpg(opts) {
  const o = opts || {}, seed = seedOf(o);
  if (!o.mpf) return Buffer.concat([jpg(o, seed), behind(o)]);
  const second = jpg(o, seed + 5555), at = 2 + exif(o).length + 8;
  const size = jpg(o, seed, mpf(0, 0, 0)).length;
  return Buffer.concat([jpg(o, seed, mpf(size, second.length, at)), second, behind(o)]);
}

// ── MOV and MP4 ─────────────────────────────────────────────────────────────

const box = (type, ...parts) => { const d = Buffer.concat(parts); return Buffer.concat([b32(d.length + 8), Buffer.from(type, 'latin1'), d]); };
const zero = (n) => Buffer.alloc(n);

// H.264, baseline: every picture stands alone, every macroblock is written as its
// plain samples (I_PCM), so no arithmetic can differ between machines.
const ue = (bits, v) => { const n = 32 - Math.clz32(v + 1); return bits.put(0, n - 1).put(v + 1, n); };
function unit(head, bits) {
  const out = [head];
  let nulls = 0;
  for (const v of bits.put(1, 1).align(0).bytes()) {
    if (nulls === 2 && v < 4) { out.push(3); nulls = 0; }
    out.push(v); nulls = v ? 0 : nulls + 1;
  }
  return Buffer.from(out);
}
const withLength = (...units) => Buffer.concat(units.flatMap(b => [b32(b.length), b]));
function h264(width, height, frames, random) {
  const across = Math.ceil(width / 16), down = Math.ceil(height / 16), cropX = (across * 16 - width) / 2, cropY = (down * 16 - height) / 2;
  const s = new Bits().put(66, 8).put(0xc0, 8).put(30, 8);
  for (const v of [0, 0, 2, 0]) ue(s, v);              // ids, frame numbers of 4 bits, order as written, no references
  s.put(0, 1); ue(s, across - 1); ue(s, down - 1); s.put(3, 2);
  s.put(cropX || cropY ? 1 : 0, 1);
  if (cropX || cropY) for (const v of [0, cropX, 0, cropY]) ue(s, v);
  s.put(0, 1);
  const p = new Bits();
  ue(p, 0); ue(p, 0); p.put(0, 2); for (const v of [0, 0, 0]) ue(p, v);
  p.put(0, 3); for (const v of [0, 0, 0]) ue(p, v);    // all three signed, 0 reads the same
  p.put(0, 3);
  const sps = unit(0x67, s), pps = unit(0x68, p), samples = [];
  for (let f = 0; f < frames; f++) {
    const b = new Bits();
    ue(b, 0); ue(b, 7); ue(b, 0); b.put(0, 4); ue(b, f % 2); b.put(0, 2); ue(b, 0);
    for (let m = 0; m < across * down; m++) {
      ue(b, 25); b.align(0);
      const mean = [40 + random(160), 80 + random(90), 80 + random(90)];
      for (let i = 0; i < 384; i++) b.put(mean[i < 256 ? 0 : i < 320 ? 1 : 2] + random(16), 8);
    }
    samples.push(withLength(unit(0x65, b)));
  }
  return { samples, setup: box('avcC', Buffer.from([1, 66, 0xc0, 30, 0xff, 0xe1]), b16(sps.length), sps, Buffer.from([1]), b16(pps.length), pps) };
}
// ProRes 422: only the mean value of each 8 x 8 block, the same for all blocks of a slice.
function prores(width, height, frames, random) {
  const across = Math.ceil(width / 16), down = Math.ceil(height / 16), samples = [];
  const plane = (blocks) => {
    const b = new Bits().put(1, 1).put(random(32), 5);
    for (let i = 1; i < blocks; i++) if (i === 1) b.put(8, 4); else b.put(1, 1);
    return b.align(0).bytes();
  };
  for (let f = 0; f < frames; f++) {
    const slices = [];
    for (let y = 0; y < down; y++) for (let x = 0, n = 8; x < across; x += n) {
      while (n > across - x) n /= 2;
      const [l, cb, cr] = [4 * n, 2 * n, 2 * n].map(plane);
      slices.push(Buffer.concat([Buffer.from([6 << 3, 4]), b16(l.length), b16(cb.length), l, cb, cr]));
    }
    const sizes = Buffer.concat(slices.map(s => b16(s.length))), body = Buffer.concat(slices);
    const picture = Buffer.concat([Buffer.from([8 << 3]), b32(8 + sizes.length + body.length), b16(slices.length), Buffer.from([3 << 4]), sizes, body]);
    const head = Buffer.concat([b16(20), b16(0), Buffer.from('ofld'), b16(width), b16(height), Buffer.from([0x80, 0, 1, 1, 1, 0, 0, 0])]);
    samples.push(box('icpf', head, picture));
  }
  return { samples, setup: zero(0) };
}
// The right shape only, no picture in it.
function shapeOfHevc(frames, random) {
  const body = (type, n) => Buffer.concat([Buffer.from([type << 1, 1]), Buffer.from(Array.from({ length: n }, () => 16 + random(200)))]);
  const sets = [32, 33, 34].map(t => { const b = body(t, 24); return Buffer.concat([Buffer.from([0x80 | t]), b16(1), b16(b.length), b]); });
  const setup = box('hvcC', Buffer.from([1, 1, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 93, 0xf0, 0, 0xfc, 0xfd, 0xf8, 0xf8, 0, 0, 0x0f, 3]), ...sets);
  return { samples: Array.from({ length: frames }, () => withLength(body(39, 20), body(19, 900 + random(200)))), setup };
}
function shapeOfProresRaw(width, height, frames, random) {
  return { samples: Array.from({ length: frames }, () => box('prrf', b16(20), b16(0), Buffer.from('ofld'), b16(width), b16(height), zero(8), Buffer.from(Array.from({ length: 900 + random(200) }, () => 16 + random(200))))), setup: zero(0) };
}

function index(o, width, height, codec, setup, samples, at) {
  const matrix = Buffer.concat([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(b32)), n = samples.length, length = b32(n * 1000);
  const quicktime = o.brand === 'qt  ', name = 'Offload test';
  const entry = box(codec, zero(6), b16(1), zero(16), b16(width), b16(height), b32(0x480000), b32(0x480000), zero(4), b16(1), zero(32), b16(24), b16(0xffff), setup);
  // Two pictures in a chunk; the last chunk holds one if their number is odd.
  const chunks = [], groups = [];
  for (let i = 0, p = at; i < n; i++) { if (i % 2 === 0) chunks.push(p); p += samples[i].length; }
  if (n > 1) groups.push([1, 2]);
  if (n % 2) groups.push([chunks.length, 1]);
  const stbl = box('stbl',
    box('stsd', zero(4), b32(1), entry),
    box('stts', zero(4), b32(1), b32(n), b32(1000)),
    box('stsc', zero(4), b32(groups.length), ...groups.map(([first, per]) => Buffer.concat([b32(first), b32(per), b32(1)]))),
    box('stsz', zero(8), b32(n), ...samples.map(s => b32(s.length))),
    box('stco', zero(4), b32(chunks.length), ...chunks.map(b32)));
  return box('moov',
    box('mvhd', zero(12), b32(25000), length, b32(0x10000), b16(0x100), zero(10), matrix, zero(24), b32(2)),
    box('trak',
      box('tkhd', b32(7), zero(8), b32(1), zero(4), length, zero(16), matrix, b32(width * 65536), b32(height * 65536)),
      box('mdia',
        box('mdhd', zero(12), b32(25000), length, b16(0x55c4), b16(0)),
        box('hdlr', zero(4), Buffer.from(quicktime ? 'mhlr' : '\0\0\0\0', 'latin1'), Buffer.from('vide'), zero(12), Buffer.from(quicktime ? String.fromCharCode(name.length) + name : name + '\0', 'latin1')),
        box('minf',
          box('vmhd', b32(1), zero(8)),
          box('dinf', box('dref', zero(4), b32(1), box('url ', b32(1)))),
          stbl))));
}
function makeMov(opts) {
  const o = Object.assign({ brand: 'qt  ', codec: 'avc1', frames: 3, width: 48, height: 32 }, opts);
  const random = randomFrom(seedOf(o)), { width, height, frames, codec } = o;
  const { samples, setup } = codec === 'avc1' ? h264(width, height, frames, random)
    : codec === 'hvc1' ? shapeOfHevc(frames, random)
      : codec === 'aprn' ? shapeOfProresRaw(width, height, frames, random) : prores(width, height, frames, random);
  const ftyp = box('ftyp', Buffer.from(o.brand), zero(4), Buffer.from(o.brand), Buffer.from(o.brand === 'qt  ' ? '' : 'isom'));
  const mdat = box('mdat', ...samples), moov = (at) => index(o, width, height, codec, setup, samples, at + 8);
  const parts = o.open ? [ftyp, mdat]
    : o.indexFirst ? [ftyp, moov(ftyp.length + moov(0).length), mdat] : [ftyp, mdat, moov(ftyp.length)];
  return Buffer.concat([...parts, behind(o)]);
}
const makeMp4 = (opts) => makeMov(Object.assign({ brand: 'mp42' }, opts));

// ── Other photos, and MXF: the right shape, no picture ──────────────────────

// Bytes that hold no FF and no zero, so nothing in them looks like a mark.
const filling = (n, seed) => randomBytes(n, seed).map(v => 16 + v % 200);

function makeTiffRaw(opts) {
  const o = Object.assign({ order: 'II', magic: '*\0', model: 'Test RAW', width: 64, height: 40 }, opts), big = o.order === 'MM';
  const RAW = 1024, n = o.tiles ? 4 : 1, size = o.width * o.height / n, places = Array.from({ length: n }, (_, i) => RAW + i * size);
  const picture = [[0x100, 4, o.width], [0x101, 4, o.height], [0x103, 3, o.compression || 1]].concat(o.tiles
    ? [[0x144, 4, places], [0x145, 4, places.map(() => size)]] : [[0x111, 4, places], [0x117, 4, o.stated || size]]);
  const names = [[0x10f, 2, 'Offload'], [0x110, 2, o.model]], preview = o.preview ? [[0x201, 4, o.preview[0]], [0x202, 4, o.preview[1]]] : [];
  const order = (tags) => tags.sort((a, b) => a[0] - b[0]);
  const head = Buffer.alloc(RAW), put = (b, at) => b.copy(head, at);
  put(Buffer.concat([Buffer.from(o.order + o.magic, 'latin1'), (big ? b32 : u32)(8)]), 0);
  if (o.sub) {
    // The strip of the first table is a small picture: here it even lies outside the file.
    put(tiffDir(order([[0xfe, 4, 1], [0x111, 4, 9000000], [0x117, 4, 500], [0x14a, 4, 512], ...names, ...preview]), 8, big), 8);
    put(tiffDir([[0xfe, 4, 0], ...picture], 512, big), 512);
  } else put(tiffDir(order([...picture, ...names, ...preview]), 8, big), 8);
  return Buffer.concat([head, filling(o.width * o.height, seedOf(o)), behind(o)]);
}

function makeRaf(opts) {
  const o = opts || {}, small = jpg({ model: o.model || 'X-Test' }, seedOf(o)), at = up(160 + small.length, 16), head = Buffer.alloc(at);
  head.write('FUJIFILMCCD-RAW 0201', 0, 'latin1');
  [160, small.length, 0, 0, at, 3000].forEach((v, i) => head.writeUInt32BE(v, 84 + 4 * i));
  small.copy(head, 160);
  return Buffer.concat([head, filling(3000, seedOf(o)), behind(o)]);
}
function makeX3f(opts) {
  const o = opts || {}, head = Buffer.alloc(264), sections = [['PROP', 200], ['IMAG', 3000]], list = [];
  head.write('FOVb', 0, 'latin1'); head.writeUInt32LE(0x20002, 4);
  let at = head.length;
  const data = sections.map(([name, n], i) => { list.push(u32(at), u32(n), Buffer.from(name)); at += n; return filling(n, seedOf(o) + i); });
  return Buffer.concat([head, ...data, Buffer.from('SECd'), u32(0x20000), u32(sections.length), ...list, u32(at), behind(o)]);
}
function makeCr3(opts) {
  const o = Object.assign({ width: 48, height: 32, brand: 'crx ' }, opts), random = randomFrom(seedOf(o)), { samples } = shapeOfProresRaw(o.width, o.height, 1, random);
  const ftyp = box('ftyp', Buffer.from('crx '), b32(1), Buffer.from('crx isom'));
  const tags = Buffer.concat([Buffer.from('II*\0', 'latin1'), u32(8), tiffDir([[0x10f, 2, 'Canon'], [0x110, 2, o.model || 'Canon EOS Test']], 8)]);
  const own = box('uuid', Buffer.from('85c0b687820f11e08111f4ce462b6a48', 'hex'), box('CMT1', tags));
  const moov = (at) => box('moov', own, index(o, o.width, o.height, 'CRAW', zero(0), samples, at).subarray(8));
  return Buffer.concat([ftyp, moov(ftyp.length + moov(0).length + 8), box('mdat', ...samples), behind(o)]);
}
function makeHeic(opts) {
  const o = opts || {}, picture = filling(3000, seedOf(o)), brand = Buffer.from(o.brand || 'heic');
  const ftyp = box('ftyp', brand, zero(4), Buffer.from('mif1'), brand);
  const item = (id, place, length) => Buffer.concat([b16(id), b16(0), b16(1), b32(place), b32(length)]);
  const meta = (at) => box('meta', zero(4),
    box('hdlr', zero(8), Buffer.from('pict'), zero(13)), box('pitm', zero(4), b16(1)),
    box('iloc', zero(4), Buffer.from([0x44, 0]), b16(o.thumb ? 3 : 2), item(1, at, 2000), item(2, at + 2000, 1000), ...(o.thumb ? [item(3, ...o.thumb)] : [])),
    ...(o.thumb ? [box('iref', zero(4), box('thmb', b16(3), b16(1), b16(1)))] : []));
  return Buffer.concat([ftyp, meta(ftyp.length + meta(0).length + 8), box('mdat', picture), behind(o)]);
}
function makeMxf(opts) {
  const o = opts || {}, key = (text) => Buffer.from('060e2b34' + text, 'hex'), long = (n) => Buffer.concat([Buffer.from([0x83]), b32(n).subarray(1)]);
  const b64 = (n) => Buffer.concat([b32(0), b32(n)]), body = filling(3000, seedOf(o)), PACK = 88, footer = 20 + PACK + 20 + body.length;
  const metadata = o.metadata || 0, index = o.index || 0;
  const part = (kind, at, before, more) => Buffer.concat([key('020501010d010201010' + kind + '0400'), long(PACK), b16(1), b16(3), b32(1), b64(at), b64(before), b64(o.noFooter ? 0 : footer), b64(more ? metadata : 0), b64(more ? index : 0), zero(PACK - 48)]);
  const list = o.list ? Buffer.concat([key('020501010d01020101110100'), long(28), b32(1), b64(0), b32(0), b64(footer), b32(48)]) : zero(0);
  return Buffer.concat([part(2, 0, 0, false), key('01020101 0d010301 15010500'.replace(/ /g, '')), long(body.length), body, part(4, footer, 0, true), filling(metadata + index, seedOf(o) + 1), list, behind(o)]);
}

// ── Damage, and a set of files on a folder ──────────────────────────────────

const cut = (buf, share) => Buffer.from(buf.subarray(0, Math.floor(buf.length * share)));
const zeros = (buf, from, to) => Buffer.from(buf).fill(0, from, to);
const withBeginningOf = (buf, other, n) => Buffer.concat([Buffer.alloc(n, other), buf.subarray(n)]);

// files: [{ name, data, mtime }], name with its folders, mtime a Date, a time in ms or
// an ISO text (default 2026-12-19 10:00 UTC). Gives back the paths.
function writeCard(folder, files) {
  return files.map(({ name, data, mtime }) => {
    const file = path.join(folder, name), time = new Date(mtime != null ? mtime : '2026-12-19T10:00:00Z');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    fs.utimesSync(file, time, time);
    return file;
  });
}

module.exports = { makeRw2, makeJpg, makeMov, makeMp4, makeTiffRaw, makeRaf, makeX3f, makeCr3, makeHeic, makeMxf, cut, zeros, withBeginningOf, writeCard };
