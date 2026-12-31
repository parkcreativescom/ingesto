// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Files made of boxes: MOV and MP4 with their relatives (M4V, M4A, INSV, 360, LRV,
// LRF), CRM, NEV and BRAW, and the photos CR3, HEIC, HEIF and HIF. Do the index and
// the picture data lie inside the file, and was the recording closed? Reads the head
// of each box and a few entries of each table, never the index as a whole: that of a
// long clip has 13 MB.
//
//   check(f, ext) -> { what, end, codec }
//       what   '' | 'end' | 'open' (no index with a track: the recording was not closed)
//       end    true when the end was tested; false: the file gives nothing to test it with
//       codec  of the first video track, as the panel names it, or ''
//   model(f)   the camera of a CR3, or ''
'use strict';

const tiff = require('./tiff');

const MAX_BOXES = 1000000, MAX_META = 16 * 1024 * 1024;
const text = (b, o) => b.toString('latin1', o, o + 4);
const STILL_ENDING = /^(cr3|heic|heif|hif)$/;
const STILL_BRAND = /^(crx |hei[cxms]|hev[cxms]|mif[12]|msf1|avi[fs]|MiH[ABE]|MiPr)$/;
const CODECS = Object.assign({}, ...[
  ['H.264', 'avc1 avc3 aivx'], ['H.265', 'hvc1 hev1 dvh1 dvhe'], ['ProRes', 'apco apcs apcn apch ap4h ap4x'],
  ['ProRes RAW', 'aprn aprh'], ['Canon RAW', 'CRAW'],
].map(([name, list]) => Object.fromEntries(list.split(' ').map(c => [c, name]))));
const AVC_INTRA = /^ai[15][0-9a-z]$/;   // H.264 too: ai12, ai5q and so on

// The boxes from place a to place e: [{ type, body, end, open }]. end can lie behind
// the end of the file. open: the size 0, which means "to the end". Bytes that are no
// box end the list.
function boxes(f, a, e) {
  const list = [];
  for (let p = a; p + 8 <= e;) {
    const h = f.at(p, 16);
    if (h.length < 8 || !/^[\x20-\x7e\xa9]{4}$/.test(text(h, 4))) break;
    let size = h.readUInt32BE(0), head = 8;
    if (size === 1) { if (h.length < 16) break; size = Number(h.readBigUInt64BE(8)); head = 16; }
    const open = size === 0;
    if (open) size = e - p;
    if (size < head) break;
    list.push({ type: text(h, 4), body: p + head, end: p + size, open });
    if (list.length > MAX_BOXES) throw new Error('too many boxes');
    p += size;
  }
  return list;
}
const inside = (f, box, type) => (box ? boxes(f, box.body, box.end).filter(b => b.type === type) : []);
const down = (f, box, ...types) => types.reduce((b, t) => inside(f, b, t)[0], box);
const number = (f, at) => { const b = f.at(at, 4); return b.length === 4 ? b.readUInt32BE(0) : 0; };

// ── A track of the index ────────────────────────────────────────────────────

// Where its pictures lie: { count, first: [places], last() }, or null without places.
function placesOf(f, stbl) {
  const T = {};
  for (const b of boxes(f, stbl.body, stbl.end)) T[b.type] = b;
  const wide = T.co64 ? 8 : 4, table = T.co64 || T.stco, count = table ? number(f, table.body + 4) : 0;
  if (!count) return null;
  const read = (from, n) => {
    const b = f.at(table.body + 8 + wide * from, wide * n), out = [];
    for (let i = 0; i + wide <= b.length; i += wide) out.push(wide === 8 ? Number(b.readBigUInt64BE(i)) : b.readUInt32BE(i));
    return out;
  };
  // Behind the last sample: the last chunk, and the sizes of the samples in it.
  const last = () => {
    const place = read(count - 1, 1)[0];
    if (place === undefined || !T.stsc || !T.stsz) return place || 0;
    const lines = number(f, T.stsc.body + 4), per = lines ? number(f, T.stsc.body + 8 + 12 * (lines - 1) + 4) : 0;
    const same = number(f, T.stsz.body + 4), samples = number(f, T.stsz.body + 8), n = Math.min(per, samples, 65536);
    if (same) return place + same * Math.min(per, samples);
    const sizes = f.at(T.stsz.body + 12 + 4 * (samples - n), 4 * n);
    let sum = 0;
    for (let i = 0; i + 4 <= sizes.length; i += 4) sum += sizes.readUInt32BE(i);
    return place + sum;
  };
  return { first: read(0, Math.min(count, 16)), last };
}
function codecOf(f, tracks) {
  for (const t of tracks) {
    const mdia = down(f, t, 'mdia'), hdlr = down(f, mdia, 'hdlr');
    if (!hdlr || text(f.at(hdlr.body + 8, 4), 0) !== 'vide') continue;
    const stsd = down(f, mdia, 'minf', 'stbl', 'stsd'), code = stsd ? text(f.at(stsd.body + 12, 4), 0) : '';
    if (/^[\x20-\x7e]{4}$/.test(code) && code.trim()) return AVC_INTRA.test(code) ? 'H.264' : CODECS[code] || code.trim();
  }
  return '';
}

// ── HEIC, HEIF, HIF ─────────────────────────────────────────────────────────

// Behind the last piece of a picture that the list of items names; 0 when it names
// none in the file itself. Thumbnails do not count.
function endOfItems(f, meta) {
  if (meta.end - meta.body > MAX_META) return 0;
  const plain = text(f.at(meta.body + 4, 4), 0) === 'hdlr';   // QuickTime writes no version
  const list = boxes(f, meta.body + (plain ? 0 : 4), meta.end), iloc = list.find(b => b.type === 'iloc'), iref = list.find(b => b.type === 'iref');
  if (!iloc) return 0;
  const small = new Set();
  if (iref) {
    const wide = f.at(iref.body, 1)[0] ? 4 : 2;
    for (const r of boxes(f, iref.body + 4, iref.end)) if (r.type === 'thmb') { const b = f.at(r.body, wide); if (b.length === wide) small.add(b.readUIntBE(0, wide)); }
  }
  const b = f.at(iloc.body, iloc.end - iloc.body), version = b[0];
  let p = 6, end = 0;
  const take = (n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b.readUInt8(p++); return v; };
  const offsetSize = b[4] >> 4, lengthSize = b[4] & 15, baseSize = b[5] >> 4, indexSize = version ? b[5] & 15 : 0;
  for (let left = take(version < 2 ? 2 : 4); left > 0; left--) {
    const id = take(version < 2 ? 2 : 4), how = version ? take(2) & 15 : 0, other = take(2), base = take(baseSize);
    for (let parts = take(2); parts > 0; parts--) {
      take(indexSize);
      const place = base + take(offsetSize), length = take(lengthSize);
      if (!how && !other && length && !small.has(id)) end = Math.max(end, place + length);
    }
  }
  return end;
}

// ── The whole file ──────────────────────────────────────────────────────────

function check(f, ext) {
  const top = boxes(f, 0, f.size), all = (type) => top.filter(b => b.type === type), past = (b) => b.end > f.size;
  const brand = top.length && top[0].type === 'ftyp' ? text(f.at(top[0].body, 4), 0) : '';
  const media = all('mdat'), index = all('moov'), meta = all('meta')[0];
  // Canon gives its clips (CRM) the brand of its photos.
  const still = ext !== 'crm' && (STILL_ENDING.test(ext) || STILL_BRAND.test(brand) || (!!meta && !index.length));
  const tracks = index.flatMap(b => inside(f, b, 'trak')), codec = codecOf(f, tracks);
  const say = (what, end) => ({ what, end, codec });

  if ([...media, ...index, ...all('moof')].some(past)) return say('end', true);
  if (still) {
    if ((meta && past(meta)) || (top.length && top[0].type === 'ftyp' && past(top[0]))) return say('end', true);
    const end = meta ? endOfItems(f, meta) : 0;
    if (end > f.size) return say('end', true);
    if (!tracks.length) return say('', end > 0);
  }
  // A packed index and one that only names other files have no tracks to read.
  // A closed file without any recording in it has none either: a readable index, and picture data of 0 bytes.
  if (!tracks.length) {
    const parts = index.flatMap(b => boxes(f, b.body, b.end).map(x => x.type)), nothing = media.every(b => b.end === b.body);
    return parts.some(t => t === 'cmov' || t === 'rmra') || (nothing && parts.includes('mvhd')) ? say('', false) : say('open', true);
  }
  const tables = tracks.map(t => down(f, t, 'mdia', 'minf', 'stbl')).filter(Boolean).map(b => placesOf(f, b)).filter(t => t && t.first.length);
  // Without picture data a clip may be an index to other files. A photo names its own data.
  if (!media.length) return still && tables.some(t => t.last() > f.size) ? say('end', true) : say('', false);
  if (all('moof').length) return say('', true);

  // The places of the pictures. Where they do not rise or do not lie in the picture
  // data they are written in some other way (ZRAW scrambles them): nothing to test.
  const open = media.some(b => b.open);
  const inMedia = (place) => media.some(b => place >= b.body && (b.open || place <= b.end));
  const known = tables.filter(t => t.first.every((p, i) => inMedia(p) && (!i || p >= t.first[i - 1])));
  if (!known.length) return say('', false);
  // Picture data with a stated size has been tested above; one without ends where its last picture does.
  return say(open && known.some(t => t.last() > f.size) ? 'end' : '', true);
}

// Canon keeps the tags of the camera in a box of its own inside the index.
function model(f) {
  const moov = boxes(f, 0, f.size).find(b => b.type === 'moov');
  for (const b of inside(f, moov, 'uuid')) {
    const tags = boxes(f, b.body + 16, b.end).find(x => x.type === 'CMT1');
    if (tags) return tiff.model(f, tags.body);
  }
  return '';
}

module.exports = { check, model };
