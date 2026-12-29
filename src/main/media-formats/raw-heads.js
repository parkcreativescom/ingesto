// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// RAW photos that say in a way of their own where they end, and MXF. Each test
// answers { what: '' | 'end', end }; end false: this file does not say it.
//
//   rw2(f)   Panasonic, and Leica RWL. Format 8 (S1 II, S5 II) has tables with the
//            place and the length of each strip; for format 4 (GH5, G9) width and
//            height say what is needed. Other formats: their strip tags cannot be
//            trusted, no test.
//   raf(f)   Fujifilm: place and length of the raw block stand in the header
//   x3f(f)   Sigma: the last four bytes lead to the directory
//   mxf(f)   the header can name the place of the last part, the footer, and that says
//            how much metadata and index follow it
//   rafModel(f)  the camera, from the JPG inside a RAF
'use strict';

const tiff = require('./tiff');
const jpeg = require('./jpeg');

const NO_PLACE = 0xffffffff, MAX_STRIPS = 64;
const MAX_SEARCH = 500 * 1024 * 1024, STEP = 4 * 1024 * 1024;
const MISSING = { what: 'end', end: true }, NOT_SAID = { what: '', end: false };
const against = (f, end) => ({ what: end > f.size ? 'end' : '', end: true });

function rw2(f) {
  const H = tiff.header(f, 0), t = H && tiff.table(f, H, H.first);
  if (!t) return MISSING;
  const one = (tag) => { const v = t.tags.has(tag) ? tiff.values(f, H, t.tags.get(tag)) : null; return v && v.length ? v[0] : 0; };
  const format = one(0x2d);
  if (format === 4) {
    const at = one(0x118), width = one(0x02), height = one(0x03);
    return at && width && height ? against(f, at + Math.ceil(width / 14) * height * 16) : NOT_SAID;   // 14 pixels in 16 bytes
  }
  if (format !== 8) return NOT_SAID;
  const n = one(0x42) * one(0x43), places = t.tags.get(0x44), lengths = t.tags.get(0x46);
  // Each table: the number of its entries in two bytes, then four bytes for each.
  if (!(n > 0 && n <= MAX_STRIPS) || !places || !lengths || places.bytes < 2 + 4 * n || lengths.bytes < 2 + 4 * n) return NOT_SAID;
  const at = f.at(places.place + 2, 4 * n), bits = f.at(lengths.place + 2, 4 * n);
  if (at.length < 4 * n || bits.length < 4 * n) return MISSING;
  let end = 0;
  for (let i = 0; i < n; i++) if (H.u4(at, 4 * i) !== NO_PLACE) end = Math.max(end, H.u4(at, 4 * i) + Math.ceil(H.u4(bits, 4 * i) / 8));
  return end ? against(f, end) : NOT_SAID;
}

function raf(f) {
  const h = f.at(0, 108);
  if (h.length < 108) return MISSING;
  const at = h.readUInt32BE(100), length = h.readUInt32BE(104);
  return at && length ? against(f, at + length) : NOT_SAID;
}
function rafModel(f) {
  const h = f.at(84, 4);
  return h.length === 4 ? jpeg.model(f, h.readUInt32BE(0)) : '';
}

// A directory names its sections, and all of them lie in front of it.
function isDirectory(f, at) {
  const h = f.at(at, 12);
  if (h.length < 12 || h.toString('latin1', 0, 4) !== 'SECd') return false;
  const n = h.readUInt32LE(8), list = f.at(at + 12, 12 * Math.min(n, 1000));
  if (!n || n > 1000 || list.length < 12 * n) return false;
  for (let p = 0; p < list.length; p += 12) if (list.readUInt32LE(p) + list.readUInt32LE(p + 4) > at) return false;
  return true;
}
function x3f(f) {
  const last = f.at(f.size - 4, 4);
  if (last.length === 4 && isDirectory(f, last.readUInt32LE(0))) return { what: '', end: true };
  // Something may stand behind the end: then the directory is further in front.
  if (f.size > MAX_SEARCH) return NOT_SAID;
  for (let from = 0; from < f.size; from += STEP) {
    const b = f.at(from, STEP + 3);
    for (let p = b.indexOf('SECd', 0, 'latin1'); p >= 0; p = b.indexOf('SECd', p + 1, 'latin1')) if (isDirectory(f, from + p)) return { what: '', end: true };
  }
  return MISSING;
}

// MXF (SMPTE 377). The head of a part: 16 bytes of name, its length in one byte or in
// several, then its body with, from byte 24, 8 bytes each: the place of the last part,
// how many bytes of metadata follow this head, and how many of index behind those.
const PART = /^060e2b340205010.0d010201010[234]/, PART_LIST = /^060e2b340205010.0d0102010111/;
const COUNTS_END = 48, MAX_PART_HEAD = 1024 * 1024;
const nameAt = (f, at) => f.at(at, 16).toString('hex');
// 8 bytes as a number; NaN when it is no place or length that a file can have.
const long = (f, at) => { const b = f.at(at, 8), n = b.length === 8 ? Number(b.readBigUInt64BE(0)) : NaN; return Number.isSafeInteger(n) ? n : NaN; };
// null: the file ends in front of the body. length NaN: none that the head of a part can have.
function mxfPart(f, at) {
  const h = f.at(at, 25);
  if (h.length < 17) return null;
  const more = h[16] & 0x80 ? h[16] & 0x7f : 0;
  if (h[16] === 0x80 || more > 8) return { body: 0, length: NaN };
  if (h.length < 17 + more) return null;
  const length = more ? Number(BigInt('0x' + h.toString('hex', 17, 17 + more))) : h[16];
  return { body: at + 17 + more, length: length >= COUNTS_END && length <= MAX_PART_HEAD ? length : NaN };
}
// The list of the parts closes a file; its last four bytes are its own length.
function endsWithList(f) {
  const b = f.at(f.size - 4, 4), length = b.length === 4 ? b.readUInt32BE(0) : 0;
  return length > 20 && length < f.size && PART_LIST.test(nameAt(f, f.size - length));
}
function mxf(f) {
  const head = mxfPart(f, 0);
  if (!head) return MISSING;
  if (!head.length) return NOT_SAID;
  if (head.body + 32 > f.size) return MISSING;
  const footer = long(f, head.body + 24);
  if (!footer) return NOT_SAID;
  if (footer + 17 > f.size) return MISSING;
  if (!PART.test(nameAt(f, footer))) return NOT_SAID;
  const last = mxfPart(f, footer);
  if (!last) return MISSING;
  if (!last.length) return NOT_SAID;
  if (last.body + last.length > f.size) return MISSING;
  // Filling between them only makes the file longer: the sum is the least there must be.
  const follows = long(f, last.body + 32) + long(f, last.body + 40);
  if (last.body + last.length + follows <= f.size) return { what: '', end: true };
  // No alarm on numbers that cannot be right: more than the whole clip in front of the
  // last part, or a file that is closed by its list of parts.
  return follows <= footer && !endsWithList(f) ? MISSING : NOT_SAID;
}

module.exports = { rw2, raf, rafModel, x3f, mxf };
