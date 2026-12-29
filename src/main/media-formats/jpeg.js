// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// JPG: is the end there? A file that closes with the end mark FFD9 is fine. If it
// does not, an index of several pictures (MPF) says where the last one ends;
// without an index the end mark is looked for behind the start of the picture data,
// and a baseline picture without one is decoded: when its codes come out to the last
// block, only the mark is missing. A header that turns into zeros and has no end
// mark behind that place has no picture.
//
//   check(f) -> { what: '' | 'end', end }      end false: not checked
//   decode(b) -> true when the picture in the Buffer b is there to its last
//                     block, with at most one byte behind it. No picture is made
//   model(f, base) -> the camera (tag 0x0110 in the EXIF part), or ''; base: where
//                     the JPG begins inside the file
'use strict';

const tiff = require('./tiff');

const MAX_READ = 500 * 1024 * 1024, STEP = 4 * 1024 * 1024, MAX_PARTS = 10000;
const END = Buffer.from([0xff, 0xd9]);
const noLength = (mark) => mark === 0x01 || (mark >= 0xd0 && mark <= 0xd7);
const isFrame = (mark) => mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc;

// The parts in front of the picture data, by their lengths: { list: [{ mark, at, size }],
// scan, past, stop }. scan: where the picture data start, 0 when they were not reached.
// past: the file ends before them. stop: the place that is no part, when it was not that.
function parts(f, base) {
  const list = [];
  let p = base + 2;
  for (let n = 0; n < MAX_PARTS; n++) {
    const h = f.at(p, 4);
    if (h.length < 2) return { list, scan: 0, past: true };
    if (h[0] !== 0xff || h[1] === 0xd9 || h[1] === 0) return { list, scan: 0, past: false, stop: p };
    if (h[1] === 0xff) { p++; continue; }
    if (noLength(h[1])) { p += 2; continue; }
    if (h.length < 4) return { list, scan: 0, past: true };
    const part = { mark: h[1], at: p + 4, size: h.readUInt16BE(2) - 2 };
    if (part.size < 0) return { list, scan: 0, past: false, stop: p };
    list.push(part);
    p = part.at + part.size;
    if (part.mark === 0xda) return { list, scan: p, past: p > f.size };
  }
  return { list, scan: 0, past: false, stop: p };
}
const starts = (f, part, mark, text) => part.mark === mark && f.at(part.at, text.length).toString('latin1') === text;

// The last picture that the index names: { at, end }, or null without an index of two or more.
function lastPicture(f, list) {
  const m = list.find(x => starts(f, x, 0xe2, 'MPF\0')), base = m && m.at + 4;
  const H = m && tiff.header(f, base), t = H && tiff.table(f, H, H.first), tag = t && t.tags.get(0xb002);
  if (!tag || tag.count < 32) return null;
  const b = f.at(tag.place, Math.min(tag.count, 16 * 1000));
  let last = null;
  for (let p = 0; p + 16 <= b.length; p += 16) {
    const size = H.u4(b, p + 4), place = H.u4(b, p + 8), at = place ? base + place : 0;   // the first picture has the place 0
    if (size && (!last || at + size > last.end)) last = { at, end: at + size };
  }
  return last;
}

// An end mark somewhere from place a on. Looked for from the end, where it mostly is.
function hasEnd(f, a) {
  for (let e = f.size; e > a; e -= STEP) if (f.at(Math.max(a, e - STEP), Math.min(STEP, e - a) + 1).includes(END)) return true;
  return false;
}

function check(f) {
  const { list, scan, past, stop } = parts(f, 0), missing = { what: 'end', end: true }, whole = { what: '', end: true }, notSaid = { what: '', end: false };
  if (past) return missing;
  // Looked for from that place on: the small pictures in the header have end marks of
  // their own. With one behind it there is only a gap in the header: not checked.
  if (!scan) {
    const b = f.at(stop, 16), blank = b.every(v => v === 0) || b.every(v => v === 0xff);
    return blank && f.size <= MAX_READ && !hasEnd(f, stop) ? missing : notSaid;
  }
  if (f.at(f.size - 2, 2).equals(END)) return whole;
  const last = lastPicture(f, list);
  if (last) return last.end <= f.size && f.at(last.at, 2).equals(Buffer.from([0xff, 0xd8])) && f.at(last.end - 2, 2).equals(END) ? whole : missing;
  if (f.size > MAX_READ) return notSaid;
  if (hasEnd(f, scan)) return whole;
  // Some Samsung phones put a block of their own there and no end mark.
  if (f.at(Math.max(scan, f.size - 64), 64).includes('SEFT')) return notSaid;
  const frame = list.find(x => isFrame(x.mark));
  // Only a baseline picture is decoded.
  return frame && frame.mark <= 0xc1 && decode(f.at(0, f.size)) ? whole : missing;
}

function model(f, base) {
  if (!f.at(base, 2).equals(Buffer.from([0xff, 0xd8]))) return '';
  const m = parts(f, base).list.find(x => starts(f, x, 0xe1, 'Exif\0\0'));
  return m ? tiff.model(f, m.at + 6) : '';
}

// ── The codes of a baseline picture, counted block by block ─────────────────

// One look at 16 bits gives the length of the code (high byte) and its value.
function codeTable(b, p) {
  const T = new Uint16Array(65536);
  let code = 0, n = 0;
  for (let bits = 1; bits <= 16; bits++, code *= 2) {
    for (let k = 0; k < b[p + bits - 1]; k++, code++) T.fill(bits << 8 | b[p + 16 + n++], code << (16 - bits), (code + 1) << (16 - bits));
  }
  return { T, size: 16 + n };
}

function decode(b) {
  const tables = {}, channels = [];         // tables: by the number the file gives them
  let wide = 0, high = 0, every = 0, p = 2, left = 0;
  // The channels of the next scan; null when none follows.
  const toScan = () => {
    for (;;) {
      while (p + 1 < b.length && b[p] === 0xff && (b[p + 1] === 0xff || noLength(b[p + 1]))) p += b[p + 1] === 0xff ? 1 : 2;
      if (p + 4 > b.length || b[p] !== 0xff) return null;
      const mark = b[p + 1], at = p + 4, end = p + 2 + b.readUInt16BE(p + 2);
      if (end > b.length || end < at) return null;
      p = end;
      if (mark === 0xc4) for (let q = at; q + 17 <= end;) { const t = codeTable(b, q + 1); tables[b[q]] = t.T; q += 1 + t.size; }
      else if (mark === 0xdd) every = b.readUInt16BE(at);
      else if (isFrame(mark)) {
        high = b.readUInt16BE(at + 1); wide = b.readUInt16BE(at + 3);
        for (let i = 0; i < b[at + 5]; i++) channels.push({ id: b[at + 6 + 3 * i], h: b[at + 7 + 3 * i] >> 4, v: b[at + 7 + 3 * i] & 15 });
        left = channels.length;
      } else if (mark === 0xda) {
        const list = [];
        for (let i = 0; i < b[at]; i++) {
          const c = channels.find(x => x.id === b[at + 1 + 2 * i]), t = b[at + 2 + 2 * i];
          if (!c || !c.h || !c.v || !tables[t >> 4] || !tables[16 | (t & 15)]) return null;
          list.push(Object.assign({ dc: tables[t >> 4], ac: tables[16 | (t & 15)] }, c));
        }
        return list.length ? list : null;
      }
    }
  };
  let acc = 0, have = 0, dry = 0;           // bits at hand; dry: how many of them are made up behind the end
  const fill = () => {
    while (have <= 24) {
      let x = 0;
      if (p < b.length && !(b[p] === 0xff && b[p + 1] !== 0)) { x = b[p]; p += x === 0xff ? 2 : 1; } else dry += 8;
      acc |= x << (24 - have); have += 8;
    }
  };
  const drop = (n) => { acc <<= n; have -= n; };
  const block = (c) => {
    fill();
    let r = c.dc[acc >>> 16];
    if (!r) return false;
    drop(r >> 8); fill(); drop(r & 31);
    for (let i = 1; i < 64;) {
      fill(); r = c.ac[acc >>> 16];
      if (!r) return false;
      drop(r >> 8);
      const bits = r & 15, run = (r & 255) >> 4;
      if (!bits) { if (run < 15) break; i += 16; continue; }
      i += run + 1; fill(); drop(bits);
    }
    return dry <= have;
  };
  do {
    const list = toScan();
    if (!list) return false;
    const maxH = Math.max(...channels.map(c => c.h)), maxV = Math.max(...channels.map(c => c.v));
    let units = Math.ceil(wide / 8 / maxH) * Math.ceil(high / 8 / maxV);
    if (!units) return false;
    // A channel that stands alone in its scan has plain blocks of 8 x 8.
    if (list.length === 1) {
      const c = list[0];
      units = Math.ceil(Math.ceil(wide * c.h / maxH) / 8) * Math.ceil(Math.ceil(high * c.v / maxV) / 8);
      c.h = c.v = 1;
    }
    acc = have = dry = 0;
    for (let u = 0; u < units; u++) {
      if (every && u && u % every === 0) {
        if (b[p] !== 0xff || (b[p + 1] & 0xf8) !== 0xd0) return false;
        p += 2; acc = have = dry = 0;
      }
      for (const c of list) for (let k = c.h * c.v; k > 0; k--) if (!block(c)) return false;
    }
    // Some programs write one restart mark more, behind the last block.
    if (every && b[p] === 0xff && (b[p + 1] & 0xf8) === 0xd0) p += 2;
    left -= list.length;
  } while (left > 0);
  return b.length - p + Math.floor((have - dry) / 8) <= 1;
}

module.exports = { check, decode, model };
