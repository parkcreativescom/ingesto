// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// RAW photos built like a TIFF: CR2, NEF, NRW, ARW, DNG, ORF, ORI, PEF, SRW, GPR.
// Do all tables, and every strip and tile of picture data they name, lie inside the
// file? Previews do not count, and bytes behind the last piece are never looked at.
//
//   check(f, ext) -> { what: '' | 'end', end }   end false: no table names picture data
//   header(f, base) -> { u2, u4, first } | null  how to read its numbers, place of the first table
//   table(f, H, at) -> { tags, next } | null     one table; tags: number -> { type, count, place, bytes }
//                                                null when it does not lie inside the file
//   values(f, H, tag) -> [numbers] | null        null when they do not lie inside the file
//   model(f, base) -> the camera (tag 0x0110), or ''
// base: where the TIFF begins inside the file (0 for a RAW photo); its places count from there.
'use strict';

const WIDTH = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];   // bytes of one value, by its type
const MAX_TABLES = 100, MAX_ENTRIES = 1000, MAX_VALUES = 1000000;
const STRIPS = [0x111, 0x117], TILES = [0x144, 0x145];
const SONY_COMPRESSED = 32767;
const SONY_A100 = 'DSLR-A100';     // its tag 0x14a leads to the picture data, not to a table

function header(f, base) {
  const h = f.at(base, 8), order = h.toString('latin1', 0, 2);
  if (h.length < 8 || (order !== 'II' && order !== 'MM')) return null;
  const le = order === 'II';
  const u2 = (b, o) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), u4 = (b, o) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  return { u2, u4, base, first: u4(h, 4) };
}

function table(f, H, at) {
  const c = f.at(H.base + at, 2);
  if (c.length < 2) return null;
  const n = H.u2(c, 0), tags = new Map();
  // No table has that many entries: the bytes are something else and say nothing.
  if (n > MAX_ENTRIES) return { tags, next: 0 };
  const b = f.at(H.base + at + 2, 12 * n + 4);
  if (b.length < 12 * n) return null;
  for (let p = 0; p < 12 * n; p += 12) {
    const type = H.u2(b, p + 2), count = H.u4(b, p + 4), bytes = (WIDTH[type] || 0) * count;
    tags.set(H.u2(b, p), { type, count, bytes, place: H.base + (bytes <= 4 ? at + 2 + p + 8 : H.u4(b, p + 8)) });
  }
  return { tags, next: b.length >= 12 * n + 4 ? H.u4(b, 12 * n) : 0 };
}

function values(f, H, tag) {
  const wide = WIDTH[tag.type], out = [];
  if (wide !== 2 && wide !== 4) return out;
  if (tag.place + tag.bytes > f.size) return null;
  const b = f.at(tag.place, wide * Math.min(tag.count, MAX_VALUES));
  for (let i = 0; i + wide <= b.length; i += wide) out.push(wide === 2 ? H.u2(b, i) : H.u4(b, i));
  return out;
}

function check(f, ext) {
  // Phase One names its picture data in a table of its own.
  if (ext === 'iiq') return { what: '', end: false };
  const H = header(f, 0), missing = { what: 'end', end: true };
  if (!H) return missing;
  const seen = new Set(), queue = [H.first], noSub = model(f, 0) === SONY_A100;
  let end = 0;
  while (queue.length && seen.size < MAX_TABLES) {
    const at = queue.shift();
    if (!at || seen.has(at)) continue;
    seen.add(at);
    const t = table(f, H, at);
    if (!t) return missing;
    const one = (tag) => { const v = t.tags.has(tag) ? values(f, H, t.tags.get(tag)) : null; return v && v.length ? v[0] : 0; };
    if (t.next) queue.push(t.next);
    if (t.tags.has(0x14a) && !noSub) { const sub = values(f, H, t.tags.get(0x14a)); if (!sub) return missing; queue.push(...sub); }
    // The first bit of this tag marks a smaller picture of another one.
    if (one(0xfe) & 1) continue;
    for (const [a, z] of [STRIPS, TILES]) {
      if (!t.tags.has(a) || !t.tags.has(z)) continue;
      const places = values(f, H, t.tags.get(a)), sizes = values(f, H, t.tags.get(z));
      if (!places || !sizes) return missing;
      // Sony states more than there is; the format has one byte for each pixel.
      const most = a === STRIPS[0] && places.length === 1 && one(0x103) === SONY_COMPRESSED ? one(0x100) * one(0x101) || Infinity : Infinity;
      places.forEach((p, i) => { if (sizes[i]) end = Math.max(end, p + Math.min(sizes[i], most)); });
    }
  }
  return { what: end > f.size ? 'end' : '', end: end > 0 };
}

function model(f, base) {
  const H = header(f, base), t = H && table(f, H, H.first), tag = t && t.tags.get(0x110);
  if (!tag || tag.type !== 2) return '';
  return f.at(tag.place, Math.min(tag.bytes, 64)).toString('latin1').split('\0')[0].replace(/[^\x20-\x7e]/g, '').trim();
}

module.exports = { check, header, table, values, model };
