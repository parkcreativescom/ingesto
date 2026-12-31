#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The damage check: is a photo, clip or recording of a card whole? First part:
// the test files are whole. scripts/lib/media.js makes them; here the end that
// each file names is read again, by a reader that shares no code with it, and
// the bytes are held against checksums, so they are the same on every machine.
// Second part: src/main/media-check-child.js judges them, damaged in every way
// step 1 promises to find (empty, without its beginning, cut short, never
// finished), and whole in every way that must stay silent; then the same as a process of its own.
//
//   node scripts/test-media-check.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const H = require('./lib/harness');
const M = require('./lib/media');
const W = require('./lib/wav');
const { fork } = require('child_process');
const CHILD = path.join(H.ROOT, 'src', 'main', 'media-check-child.js');
const { judge } = require(CHILD);
const { MEDIA_EXT } = require(path.join(H.ROOT, 'src', 'shared', 'days.js'));

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const sum = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);

// ── Where a file says that it ends ──────────────────────────────────────────
// Each gives the place behind the last piece the file names. A file that is cut
// inside its header or index throws, or gives Infinity.

function endOfRw2(b) {
  const T = {}, dir = b.readUInt32LE(4);
  for (let i = 0, p = dir + 2; i < b.readUInt16LE(dir); i++, p += 12) T[b.readUInt16LE(p)] = b.readUInt16LE(p + 2) === 3 ? b.readUInt16LE(p + 8) : b.readUInt32LE(p + 8);
  if (T[0x2d] === 4) return T[0x118] + Math.ceil(T[2] / 14) * T[3] * 16;
  let end = 0;
  for (let i = 0; i < b.readUInt16LE(T[0x44]); i++) end = Math.max(end, b.readUInt32LE(T[0x44] + 2 + 4 * i) + Math.ceil(b.readUInt32LE(T[0x46] + 2 + 4 * i) / 8));
  return T[0x42] * T[0x43] === b.readUInt16LE(T[0x44]) ? end : Infinity;
}
// Behind the end mark of the first picture, or of the last one the index names.
function endOfJpg(b) {
  let p = 2, last = 0;
  if (b.readUInt16BE(0) !== 0xffd8) return Infinity;
  while (b.readUInt16BE(p) !== 0xffd9) {
    const mark = b[p + 1], size = b.readUInt16BE(p + 2);
    if (b[p] !== 0xff) return Infinity;
    if (mark === 0xe2 && b.toString('latin1', p + 4, p + 8) === 'MPF\0') {
      const t = p + 8, d = t + b.readUInt32LE(t + 4);
      for (let i = 0, q = d + 2; i < b.readUInt16LE(d); i++, q += 12) if (b.readUInt16LE(q) === 0xb002) {
        const e = t + b.readUInt32LE(q + 8) + 16;
        last = t + b.readUInt32LE(e + 8);
        last = b.readUInt16BE(last) === 0xffd8 ? last + b.readUInt32LE(e + 4) : Infinity;
      }
    }
    p += 2 + size;
    if (mark === 0xda) while (!(b.readUInt8(p) === 0xff && b.readUInt8(p + 1) !== 0)) p++;
  }
  return last || p + 2;
}
// Behind the last sample of the index and behind each box; no index: Infinity.
function endOfMov(b) {
  const boxes = (from, to) => {
    const list = {};
    for (let p = from; p + 8 <= to;) {
      const type = b.toString('latin1', p + 4, p + 8), size = b.readUInt32BE(p);
      if (!/^[a-zA-Z ]{4}$/.test(type) || size < 8) break;
      list[type] = { from: p + 8, to: p + size };
      p += size;
    }
    return list;
  };
  const top = boxes(0, b.length);
  let end = Math.max(...Object.values(top).map(x => x.to)), at = top.moov;
  if (!at || !top.mdat || end > b.length) return Infinity;
  for (const t of ['trak', 'mdia', 'minf', 'stbl']) at = boxes(at.from, at.to)[t];
  const S = boxes(at.from, at.to), n = (t, i) => b.readUInt32BE(S[t].from + 4 + 4 * i);
  let sample = 0;
  for (let c = 1; c <= n('stco', 0); c++) {
    let per = 0, place = n('stco', c);
    for (let g = 0; g < n('stsc', 0); g++) if (n('stsc', 1 + 3 * g) <= c) per = n('stsc', 2 + 3 * g);
    for (let i = 0; i < per; i++) {
      const size = n('stsz', 2 + sample++);
      if (place < top.mdat.from || place + size > top.mdat.to) return Infinity;
      place += size;
    }
  }
  return sample === n('stsz', 1) ? end : Infinity;
}
const named = (reader, b) => { try { return reader(b); } catch (_) { return Infinity; } };

// ── The test files ──────────────────────────────────────────────────────────

// name, reader, make, options, bytes behind the named end, checksum
const FILES = [
  ['RW2 of the S1 II', endOfRw2, M.makeRw2, {}, 0, '84789dc3bf2d760d'],
  ['RW2 of the S1 II with padding', endOfRw2, M.makeRw2, { padding: 512 }, 512, '89f19ca1acdc72e1'],
  ['RW2 of the GH5', endOfRw2, M.makeRw2, { format: 4 }, 0, '7a73957d2c15edde'],
  ['JPG', endOfJpg, M.makeJpg, {}, 0, '77f10a7bae6ac6f1'],
  ['JPG, gray, sampling 2x2', endOfJpg, M.makeJpg, { gray: true }, 0, 'ac42b6547b640540'],
  ['JPG, progressive', endOfJpg, M.makeJpg, { progressive: true }, 0, 'dd7afeb237771baf'],
  ['JPG with bytes behind the end mark', endOfJpg, M.makeJpg, { behind: 40 }, 40, 'e505a1a5bddc4173'],
  ['JPG with an index and a second picture', endOfJpg, M.makeJpg, { mpf: true }, 0, '921c51077214918f'],
  ['MOV, H.264, index behind', endOfMov, M.makeMov, {}, 0, '5f7547e902767111'],
  ['MOV, H.264, index in front', endOfMov, M.makeMov, { indexFirst: true }, 0, '5346f980a9e34b42'],
  ['MOV with bytes behind the end', endOfMov, M.makeMov, { behind: 40 }, 40, '2f95a50855a1f618'],
  ['MOV, ProRes', endOfMov, M.makeMov, { codec: 'apch' }, 0, '66cbe12a7d754c5c'],
  ['MOV, shape of HEVC', endOfMov, M.makeMov, { codec: 'hvc1' }, 0, '9ddf8edbc692655f'],
  ['MOV, shape of ProRes RAW', endOfMov, M.makeMov, { codec: 'aprn' }, 0, '11b35f61973e0807'],
  ['MP4, H.264', endOfMov, M.makeMp4, {}, 0, '178976eb36462aa7'],
];

console.log('The test files are whole');
for (const [name, reader, make, options, rest, want] of FILES) {
  const b = make(options);
  ok(named(reader, b) === b.length - rest && b.length < 20000, name + ': its named end is in the file, ' + rest + ' bytes in front of the end (' + b.length + ' bytes)');
  const cuts = [M.cut(b, 0.3), M.cut(b, 0.5), M.cut(b, 0.9), b.subarray(0, b.length - rest - 1)].filter(c => c.length < b.length - rest);
  ok(cuts.length >= 3 && cuts.every(c => named(reader, c) > c.length), name + ': cut at 30, 50 and 90 % and by one byte, the named end is missing');
  ok(sum(b) === want, name + ': the same bytes on every machine' + (sum(b) === want ? '' : ', got ' + sum(b)));
  ok(!make(Object.assign({ seed: 2 }, options)).equals(b), name + ': another seed, another file');
}
{
  const text = (b, a, e) => b.toString('latin1', a, e);
  ok(M.makeRw2().includes('DC-S1M2\0') && M.makeRw2({ format: 4 }).includes('DC-GH5\0') && M.makeRw2({ model: 'DC-G9' }).includes('DC-G9\0'), 'an RW2 names its camera');
  ok(M.makeJpg({ model: 'DC-GH5' }).includes('Panasonic\0') && M.makeJpg({ model: 'DC-GH5' }).includes('DC-GH5\0'), 'a JPG names its camera');
  ok(text(M.makeMov(), 4, 12) === 'ftypqt  ' && text(M.makeMp4(), 4, 12) === 'ftypmp42', 'a MOV has the brand qt, an MP4 mp42');
  const order = (b) => b.indexOf('moov') < b.indexOf('mdat');
  ok(order(M.makeMov({ indexFirst: true })) && !order(M.makeMov()), 'the index stands in front of the picture data or behind it, as asked');
  const open = M.makeMov({ open: true });
  ok(!open.includes('moov') && M.makeMov().subarray(0, open.length).equals(open), 'a recording that was never closed is the same file without its index');
}

console.log('The helpers that damage a file');
{
  const b = M.makeJpg(), before = Buffer.from(b);
  ok(M.cut(b, 0.5).equals(b.subarray(0, Math.floor(b.length / 2))) && M.cut(b, 0).length === 0, 'cut keeps the first part, 0 leaves an empty file');
  const z = M.zeros(b, 100, 200);
  ok(z.length === b.length && z.subarray(100, 200).every(v => v === 0) && z.subarray(0, 100).equals(b.subarray(0, 100)) && z.subarray(200).equals(b.subarray(200)), 'zeros writes over that place only');
  const w = M.withBeginningOf(b, M.makeMov(), 64), f = M.withBeginningOf(b, 0xff, 512);
  ok(w.length === b.length && w.subarray(0, 64).equals(M.makeMov().subarray(0, 64)) && w.subarray(64).equals(b.subarray(64)), 'withBeginningOf takes the first bytes from another file');
  ok(f.length === b.length && f.subarray(0, 512).every(v => v === 0xff) && f.subarray(512).equals(b.subarray(512)), 'withBeginningOf takes one byte value too');
  ok(b.equals(before), 'none of them touches the file they were given');
}
{
  const dir = H.fresh('media-card'), mtime = '2026-12-20T08:30:00Z', data = M.makeRw2();
  const [a, b] = M.writeCard(dir, [{ name: 'DCIM/100_PANA/P1000001.RW2', data, mtime }, { name: 'DCIM/100_PANA/P1000002.JPG', data: M.makeJpg() }]);
  ok(a === path.join(dir, 'DCIM', '100_PANA', 'P1000001.RW2') && fs.readFileSync(a).equals(data) && fs.statSync(a).mtimeMs === Date.parse(mtime), 'writeCard writes a file under its name, with its time');
  ok(fs.statSync(b).mtimeMs === Date.parse('2026-12-19T10:00:00Z'), 'without a time every file gets the same fixed one');
}

// ── The rules ───────────────────────────────────────────────────────────────

const dir = H.fresh('judged');
const ask = (name, b) => { const file = path.join(dir, name); fs.writeFileSync(file, b); try { return judge(file); } finally { fs.unlinkSync(file); } };
const said = (r) => r.state + (r.what ? ' ' + r.what : '');
// A file that gets one answer. Whole ones too: "silent" is a check like any other.
const gives = (name, b, want, label) => { const r = ask(name, b); ok(said(r) === want, label + ': ' + want + (said(r) === want ? '' : ', got ' + said(r))); return r; };
// A damaged copy: the bytes changed, the file before was not damaged, the copy is.
const hurt = (name, before, after, want, label) => {
  const same = after.equals(before), was = ask(name, before), r = ask(name, after);
  ok(!same && was.state !== 'damaged' && said(r) === want, label + ': ' + want + (same ? ', but the bytes did not change' : was.state === 'damaged' ? ', but it was damaged before' : said(r) === want ? '' : ', got ' + said(r)));
};
const bytes = (...list) => Buffer.from(list), junk = (n) => H.bytes('junk', n).map(v => v || 1);
const joined = (...list) => Buffer.concat(list.map(x => (typeof x === 'string' ? Buffer.from(x, 'latin1') : x)));
const field = (b, at, n) => { const c = Buffer.from(b); c.writeUInt32BE(n, at); return c; };
// 32 bit places at a time, the low byte first (the numbers of a WAV).
const little = (b, at, n) => { const c = Buffer.from(b); c.writeUInt32LE(n, at); return c; };

console.log('An S1 II photo cut at 99 %');
hurt('P1000001.RW2', M.makeRw2(), M.cut(M.makeRw2(), 0.99), 'damaged end', 'RW2 of the S1 II, the last hundredth is missing');

// name, whole file, does it name its end
const wav = (o) => W.makeWav(Object.assign({ dataBytes: 6000 }, o));
const KINDS = [
  ['RW2', M.makeRw2()], ['RW2', M.makeRw2({ format: 4 })], ['RWL', M.makeRw2({ model: 'LEICA Q3' })],
  ['CR2', M.makeTiffRaw()], ['NEF', M.makeTiffRaw({ order: 'MM', magic: '\0*', sub: true })], ['NRW', M.makeTiffRaw({ sub: true })],
  ['ARW', M.makeTiffRaw({ sub: true, compression: 32767 })], ['DNG', M.makeTiffRaw({ tiles: true, sub: true })], ['ORF', M.makeTiffRaw({ magic: 'RO' })],
  ['ORI', M.makeTiffRaw({ magic: 'RS' })], ['PEF', M.makeTiffRaw({ order: 'MM', magic: '\0*' })], ['SRW', M.makeTiffRaw()], ['GPR', M.makeTiffRaw({ tiles: true })],
  ['RAF', M.makeRaf()], ['X3F', M.makeX3f()], ['CR3', M.makeCr3()], ['HEIC', M.makeHeic()], ['HEIF', M.makeHeic()], ['HIF', M.makeHeic({ brand: 'heix' })],
  ['JPG', M.makeJpg()], ['JPEG', M.makeJpg({ gray: true })], ['JPG', M.makeJpg({ progressive: true })], ['JPG', M.makeJpg({ mpf: true })], ['JPG', M.makeJpg({ small: true, restart: 3 })],
  ['MOV', M.makeMov()], ['MOV', M.makeMov({ indexFirst: true })], ['MOV', M.makeMov({ codec: 'apch' })], ['MOV', M.makeMov({ codec: 'aprn' })], ['MP4', M.makeMp4({ codec: 'hvc1' })],
  ['M4V', M.makeMp4()], ['M4A', M.makeMp4()], ['INSV', M.makeMp4()], ['360', M.makeMp4()], ['LRV', M.makeMp4()], ['LRF', M.makeMp4()],
  ['CRM', M.makeMp4({ codec: 'CRAW', brand: 'crx ' })], ['NEV', M.makeMp4()], ['BRAW', M.makeMov()], ['MXF', M.makeMxf()], ['MXF', M.makeMxf({ metadata: 700, index: 900 })],
  ['WAV', wav()], ['WAV', wav({ rf64: true })], ['BWF', wav()], ['RF64', wav({ rf64: true })],
];
console.log('Every kind with an end: whole, cut, empty, without its beginning');
for (const [ext, b] of KINDS) {
  const name = 'A.' + ext;
  gives(name, b, 'whole', ext + ', whole');
  for (const share of [0.1, 0.5, 0.9]) hurt(name, b, M.cut(b, share), 'damaged end', ext + ' cut at ' + share * 100 + ' %');
  hurt(name, b, M.cut(b, 0), 'damaged empty', ext + ' of 0 bytes');
  hurt(name, b, M.zeros(b, 0, 512), 'damaged beginning', ext + ', the first 512 bytes are zeros');
  hurt(name, b, M.withBeginningOf(b, 0xff, 512), 'damaged beginning', ext + ', the first 512 bytes are FF');
  // Behind the end of a WAV this is less than a second.
  gives(name, joined(b, junk(5000)), 'whole', ext + ' with bytes behind the end');
}
console.log('Nowhere cut without a word, and never a crash');
for (const [ext, b] of KINDS) {
  const silent = [], broken = [];
  for (let n = 1; n < b.length; n += n < 64 ? 1 : n < 600 ? 13 : 97) {
    const r = ask('A.' + ext, b.subarray(0, n));
    if (r.state === 'failed') broken.push(n); else if (r.state !== 'damaged' && !(n < 8 && r.state === 'unknown')) silent.push(n);
  }
  // Two bytes of a JPG are its end mark, four of an X3F the way to its directory: no picture is lost.
  // Up to 7 bytes are no beginning at all: a grey line in some kinds.
  // A cut exactly between two boxes leaves whole boxes, and nothing names the next one.
  const spare = ext === 'X3F' ? 4 : /^JP/.test(ext) ? 2 : 0, fine = silent.filter(n => n < b.length - spare);
  const between = fine.every(n => b.toString('latin1', 4, 8) === 'ftyp' && ask('A.' + ext, b.subarray(0, n)).state === 'noend');
  ok(!broken.length && between, ext + ': ' + (fine.length ? 'only between two boxes no word (' + fine.join(', ') + ')' : 'every cut is found') + (broken.length ? ', FAILED at ' + broken.join(', ') : ''));
}

console.log('Kinds without an end test: empty and beginning only');
{
  const packets = Buffer.alloc(188 * 20, 1), wide = Buffer.alloc(192 * 20, 1);
  for (let i = 0; i < 20; i++) { packets[188 * i] = 0x47; wide[192 * i + 4] = 0x47; }
  const begins = { '3FR': M.makeTiffRaw(), FFF: M.makeTiffRaw(), CRW: joined('II\x1a\0\0\0HEAPCCDR', junk(2000)), MRW: joined('\0MRM', junk(2000)), ERF: M.makeTiffRaw(), DCR: M.makeTiffRaw(),
    KDC: M.makeTiffRaw(), MEF: M.makeTiffRaw(), MOS: M.makeTiffRaw(), SRF: M.makeTiffRaw(), SR2: M.makeTiffRaw(),
    R3D: joined('\0\x01\0\0RED2', junk(2000)), ARI: joined('ARRI', junk(2000)), MTS: wide, M2TS: wide, MPG: joined('\0\0\x01\xba', junk(2000)), AVI: joined('RIFF', junk(4), 'AVI ', junk(2000)),
    MKV: joined('\x1aE\xdf\xa3', junk(2000)), MP3: joined('ID3', junk(2000)), FLAC: joined('fLaC', junk(2000)), AIF: joined('FORM', junk(4), 'AIFF', junk(2000)), AIFF: joined('FORM', junk(4), 'AIFC', junk(2000)), W64: joined('riff', junk(2000)) };
  for (const [ext, b] of Object.entries(begins)) {
    const cut = said(ask('A.' + ext, M.cut(b, 0.5)));
    ok(said(ask('A.' + ext, b)) === 'start' && cut === 'start', ext + ': start, cut too');
    hurt('A.' + ext, b, M.cut(b, 0), 'damaged empty', ext + ' of 0 bytes');
    hurt('A.' + ext, b, M.zeros(b, 0, 512), 'damaged beginning', ext + ', the first 512 bytes are zeros');
  }
  gives('A.MTS', packets, 'start', 'MTS in packets of 188 bytes');
  gives('A.MP3', joined(bytes(0xff, 0xfb, 0x90), junk(2000)), 'start', 'MP3 without ID3');
  gives('A.ARX', Buffer.alloc(0), 'start', 'an ARX of 0 bytes can be normal');
  for (const ext of ['ARX', 'ZRAW']) gives('A.' + ext, junk(2000), 'start', ext + ': nobody knows its beginning');
  gives('A.R3D', M.makeMov(), 'whole', 'an R3D made of boxes (Nikon ZR) is looked at as a clip');
  hurt('A.R3D', M.makeMov(), M.cut(M.makeMov(), 0.5), 'damaged end', 'the same one cut');
}
{
  // The list of endings is the one of days.js: none of them is without an answer.
  const none = [...MEDIA_EXT].filter(ext => !/^(damaged beginning|unknown|start|damaged open)$/.test(said(ask('A.' + ext, junk(2000)))));
  ok(MEDIA_EXT.size > 50 && !none.length, 'every ending of days.js has an answer for an unknown beginning' + (none.length ? ', not: ' + none.join(' ') : ''));
  const photo = 'jpg jpeg heic heif hif rw2 rwl cr2 cr3 crw nef nrw arw raf dng orf ori pef srw 3fr fff iiq x3f gpr mrw erf dcr kdc mef mos srf sr2 mov mp4'.split(' ');
  const got = [...MEDIA_EXT].filter(ext => said(ask('A.' + ext, junk(2000))) === 'damaged beginning');
  ok(got.sort().join() === photo.sort().join(), 'an unknown beginning is damage in photos, MOV and MP4 only: ' + got.length);
  for (const ext of 'MTS M2TS MXF R3D ARI WAV BWF MP3 M4A M4V INSV 360 LRV LRF CRM NEV BRAW AVI MKV FLAC'.split(' ')) gives('A.' + ext, junk(2000), 'unknown', ext + ' with an unknown beginning');
}

console.log('What a file is comes from its first bytes');
{
  for (const [ext, b] of [['JPG', M.makeJpg()], ['MOV', M.makeMov()], ['RW2', M.makeRw2()]]) hurt('A.' + ext, b, M.withBeginningOf(b, M.makeTiffRaw().subarray(1100, 1612), 512), 'damaged beginning', ext + ' that begins with a piece of another file');
  gives('A.JPG', joined('\x89PNG\r\n\x1a\n', junk(3000)), 'noend', 'a PNG under a JPG name');
  for (const [name, head] of [['GIF', 'GIF89a'], ['BMP', 'BM'], ['PSD', '8BPS'], ['BigTIFF', 'II+\0'], ['PDF', '%PDF'], ['WebP', 'RIFF\x10\0\0\0WEBP'], ['JPEG XL', '\0\0\0\x0cJXL '], ['JPEG 2000', '\0\0\0\x0cjP  ']]) gives('A.JPG', joined(head, junk(3000)), 'noend', 'a ' + name + ' under a JPG name');
  gives('A.ARW', joined('\0MRM', junk(3000)), 'noend', 'an MRW under another RAW name');
  gives('A.HEIC', M.makeJpg(), 'whole', 'a JPG under a HEIC name is looked at as a JPG');
  hurt('A.HEIC', M.makeJpg(), M.cut(M.makeJpg(), 0.5), 'damaged end', 'the same one cut');
  gives('A.JPG', M.makeHeic(), 'whole', 'a HEIC under a JPG name');
  gives('A.WAV', joined('FORM', junk(4), 'AIFF', junk(2000)), 'noend', 'an AIFF under a WAV name');
  gives('A.IIQ', M.cut(M.makeTiffRaw(), 0.5), 'noend', 'an IIQ has no end test');
  gives('A.MDT', M.makeMov(), 'damaged open', 'an MDT is never finished, by its name alone');
  gives('A.MDT', Buffer.alloc(2000), 'damaged open', 'an MDT of zeros too');
  gives('A.MDT', Buffer.alloc(0), 'damaged empty', 'an MDT of 0 bytes');
}

console.log('RAW photos');
{
  const other = (b, value) => { const c = Buffer.from(b), at = b.indexOf(bytes(0x2d, 0, 3, 0, 1, 0, 0, 0)); c.writeUInt16LE(value, at + 8); return c; };
  for (const f of [3, 5, 6, 7]) gives('A.RW2', M.cut(other(M.makeRw2(), f), 0.7), 'noend', 'RW2 of format ' + f + ' does not say where it ends');
  gives('A.RW2', M.makeRw2({ padding: 40000 }), 'whole', 'RW2 with more padding');
  gives('A.RW2', M.makeRw2({ model: 'DC-S5M2' }), 'whole', 'RW2 of another camera');
  const b = M.makeRw2(), places = b.indexOf(joined(bytes(2, 0), bytes(0, 4, 0, 0)));
  gives('A.RW2', M.cut(little(little(b, places + 2, 0xffffffff), places + 6, 0xffffffff), 0.8), 'noend', 'RW2 whose strips have the place FFFFFFFF');
  gives('A.RW2', little(b, places + 6, 0xffffffff), 'whole', 'RW2 with one such place');
  gives('A.CR2', M.makeTiffRaw({ preview: [900000, 5000] }), 'whole', 'a preview outside the file does not count');
  hurt('A.CR2', M.makeTiffRaw({ preview: [900000, 5000] }), M.makeTiffRaw({ preview: [900000, 5000] }).subarray(0, -1), 'damaged end', 'the same one short by one byte');
  gives('A.ARW', M.makeTiffRaw({ compression: 32767, stated: 9000 }), 'whole', 'Sony compression 32767 states more than width x height');
  gives('A.ARW', M.makeTiffRaw({ compression: 1, stated: 9000 }), 'damaged end', 'any other compression that states more than there is');
  const none = M.makeTiffRaw(), pair = none.indexOf(bytes(0x11, 1, 4, 0)); none.writeUInt16LE(0x999, pair);
  gives('A.DNG', M.cut(none, 0.6), 'noend', 'a RAW photo that names no picture data');
  const loop = M.makeTiffRaw(); loop.writeUInt32LE(8, 10 + 12 * loop.readUInt16LE(8));
  gives('A.CR2', loop, 'whole', 'tables that lead to each other in a circle');
  // The Sony A100 names its picture data with the tag that other cameras use for a table.
  const sony = (model) => { const b = M.makeTiffRaw({ sub: true, model }).fill(5, 512); b.writeUInt16LE(28, 512); b.writeUInt32LE(0x7ffffff0, 512 + 2 + 12 * 28); return b; };
  gives('A.ARW', sony('DSLR-A100'), 'noend', 'an ARW of the Sony A100, whose picture data look like a table');
  gives('A.ARW', sony('DSLR-A200'), 'damaged end', 'the same bytes from another camera: a table that leads out of the file');
  gives('A.ARW', M.makeTiffRaw({ sub: true, model: 'DSLR-A200' }), 'whole', 'a whole ARW of another camera');
  const x = M.makeX3f();
  gives('A.X3F', joined(x, 'SECd', junk(3000)), 'whole', 'X3F with a word like its directory behind the end');
  gives('A.X3F', joined(M.cut(x, 0.5), 'SECd', junk(300)), 'damaged end', 'that word alone is no directory');
  hurt('A.MXF', M.makeMxf(), M.makeMxf().subarray(0, -40), 'damaged end', 'MXF cut inside its last part');
  gives('A.MXF', M.cut(M.makeMxf({ noFooter: true }), 0.5), 'noend', 'MXF whose header does not name the last part');
  // What the last part says of itself: the bytes of metadata and of index behind its head.
  for (const [o, label] of [[{ metadata: 700 }, 'metadata'], [{ index: 900 }, 'an index'], [{ metadata: 700, index: 900 }, 'metadata and an index'], [{ index: 900, list: true }, 'an index and a list of parts']]) {
    const m = M.makeMxf(o), end = m.length - (o.list ? 48 : 0);
    gives('A.MXF', m, 'whole', 'MXF with ' + label + ' behind its last part');
    gives('A.MXF', joined(m, junk(300)), 'whole', 'the same with bytes behind the end');
    hurt('A.MXF', m, m.subarray(0, end - 1), 'damaged end', 'the same, one byte of it missing');
    hurt('A.MXF', m, m.subarray(0, end - 690), 'damaged end', 'the same, 690 bytes of it missing');
  }
  gives('A.MXF', M.makeMxf({ list: true }), 'whole', 'MXF with nothing but a list of parts behind the last one');
  const m = M.makeMxf(), at = m.lastIndexOf(Buffer.from('060e2b34', 'hex')), counts = at + 20 + 32;
  const says = (b, place, n) => { const c = Buffer.from(b); c.writeBigUInt64BE(BigInt(n), place); return c; };
  hurt('A.MXF', m, says(m, counts, 1), 'damaged end', 'one byte of metadata that is not there');
  hurt('A.MXF', m, says(m, counts + 8, 1), 'damaged end', 'one byte of index that is not there');
  gives('A.MXF', says(M.makeMxf({ index: 900, list: true }), counts + 8, 1200), 'noend', 'an index stated too long in a file that is closed by its list of parts');
  for (const n of ['0xffffffffffffffff', '0x7fffffffffffffff', 2 ** 40]) gives('A.MXF', says(m, counts + 8, n), 'noend', 'an index of ' + n + ' bytes, which no such file has');
  gives('A.MXF', says(m, 20 + 24, '0xffffffffffffffff'), 'noend', 'a place of the last part that is none');
  for (const n of [17, 18, 19]) hurt('A.MXF', m, m.subarray(0, at + n), 'damaged end', 'MXF cut ' + n + ' bytes behind the place of its last part');
  gives('A.MXF', M.zeros(m, at, m.length), 'noend', 'zeros where the last part should be');
  gives('A.MXF', joined(m.subarray(0, at), junk(108)), 'noend', 'other bytes there');
  gives('A.MXF', joined(m.subarray(0, at), m.subarray(108, 124), m.subarray(at + 16)), 'noend', 'a name there that is no part');
}

console.log('HEIC');
{
  gives('A.HEIC', M.makeHeic({ thumb: [900000, 500] }), 'whole', 'a small picture outside the file does not count');
  const b = M.makeHeic(), far = b.indexOf('iloc') + 12 + 14 + 6;
  hurt('A.HEIC', b, field(b, far, 900000), 'damaged end', 'a piece of the picture outside the file');
  gives('A.HEIC', M.makeHeic({ brand: 'mp42' }), 'whole', 'a box file with meta and without an index is a picture');
}

console.log('JPG');
{
  const b = M.makeJpg({ small: true }), scan = b.indexOf(bytes(0xff, 0xda), b.lastIndexOf(bytes(0xff, 0xc4))), smallEnd = b.indexOf(bytes(0xff, 0xd9)) + 2;
  ok(smallEnd < scan && scan < b.length, 'the small picture stands in the header, in front of the picture data');
  hurt('A.JPG', b, M.cut(b, 0.5), 'damaged end', 'JPG with a small picture, cut at 50 %');
  hurt('A.JPG', b, b.subarray(0, smallEnd), 'damaged end', 'JPG cut right behind the end mark of its small picture');
  hurt('A.JPG', b, b.subarray(0, scan - 20), 'damaged end', 'JPG cut inside its header');
  const p = M.makeJpg({ progressive: true });
  hurt('A.JPG', p, M.cut(p, 0.95), 'damaged end', 'progressive JPG cut at 95 %');
  hurt('A.JPG', p, p.subarray(0, -2), 'damaged end', 'progressive JPG without its end mark');
  for (const [o, label] of [[{}, 'baseline'], [{ gray: true }, 'gray, sampling 2 x 2'], [{ restart: 3 }, 'with restart marks'], [{ blank: true }, 'half of it blank'], [{ width: 90, height: 50 }, 'size no multiple of 16']]) {
    const x = M.makeJpg(o);
    gives('A.JPG', x, 'whole', 'JPG, ' + label);
    gives('A.JPG', x.subarray(0, -2), 'whole', 'the same without its end mark, decoded to the last block');
    gives('A.JPG', x.subarray(0, -1), 'whole', 'the same with half of the mark');
    hurt('A.JPG', x, x.subarray(0, -6), 'damaged end', 'the same, four bytes of the picture missing');
    hurt('A.JPG', x, joined(x.subarray(0, -400), Buffer.alloc(400)), 'damaged end', 'the same, its last 400 bytes are zeros');
  }
  const x = M.makeJpg();
  gives('A.JPG', joined(x.subarray(0, -2), bytes(0xff, 0xd0, 0xff, 0xd9)), 'whole', 'one restart mark too many in front of the end mark');
  gives('A.JPG', joined(M.makeJpg({ restart: 4 }).subarray(0, -2), bytes(0xff, 0xd5)), 'whole', 'the same without the end mark');
  gives('A.JPG', joined(x, Buffer.alloc(9 * 1024 * 1024, 5)), 'whole', '9 MB behind the end');
  gives('A.JPG', joined(x.subarray(0, -2), junk(40), 'SEFT'), 'noend', 'a Samsung block in place of the end mark');
  const m = M.makeJpg({ mpf: true }), second = m.lastIndexOf(bytes(0xff, 0xd8));
  hurt('A.JPG', m, m.subarray(0, second + 300), 'damaged end', 'JPG with an index, cut inside the second picture');
  hurt('A.JPG', joined(m, junk(9)), joined(M.zeros(m, second, second + 2), junk(9)), 'damaged end', 'the second picture does not begin where the index says');
  // A header longer than 64 KB, with the index behind it.
  const wide = joined(m.subarray(0, 2), ...[1, 2].map(() => joined(bytes(0xff, 0xe4, 0xff, 0xff), Buffer.alloc(65533, 7))), m.subarray(2));
  gives('A.JPG', joined(wide, junk(9)), 'whole', 'an index behind 128 KB of header');
  hurt('A.JPG', wide, wide.subarray(0, -200), 'damaged end', 'the same one cut');
  // A header longer than what reached the card: from there on the file is zeros, or FF.
  const app = bytes(0xff, 0xe4, 0xff, 0xff), next = b.indexOf(bytes(0xff, 0xdb), smallEnd);
  const header = (fill) => joined(b.subarray(0, next), app, Buffer.alloc(65533, fill), b.subarray(next)), tall = header(7), scanAt = tall.lastIndexOf(bytes(0xff, 0xda));
  gives('A.JPG', tall, 'whole', 'a small picture and 64 KB in the header');
  gives('A.JPG', header(0), 'whole', 'a header part that holds only zeros');
  gives('A.JPG', header(0xff), 'whole', 'a header part that holds only FF');
  gives('A.JPG', joined(tall.subarray(0, next), Buffer.alloc(40, 0xff), tall.subarray(next)), 'whole', 'FF as filling between two parts');
  for (const from of [smallEnd + 100, 32768, 65536]) {
    hurt('A.JPG', tall, M.zeros(tall, from, tall.length), 'damaged end', 'zeros from byte ' + from + ' of the header on');
    hurt('A.JPG', tall, joined(tall.subarray(0, from), Buffer.alloc(tall.length - from, 0xff)), 'damaged end', 'FF from byte ' + from + ' of the header on');
  }
  for (const v of [0, 0xff]) hurt('A.JPG', tall, joined(tall.subarray(0, 32768), Buffer.alloc(9 * 1024 * 1024, v)), 'damaged end', '9 MB of ' + (v ? 'FF' : 'zeros') + ' from there on');
  const behindPart = next + 4 + 65533;
  ok(behindPart + 40 < scanAt, 'the gap below lies in the header');
  gives('A.JPG', M.zeros(tall, 32768, behindPart + 40), 'noend', 'a gap of zeros in the header, the end mark is there');
  gives('A.JPG', joined(M.zeros(tall, 32768, behindPart + 40), Buffer.alloc(5000)), 'noend', 'the same with zeros behind the end mark');
  gives('A.JPG', joined(tall.subarray(0, behindPart), junk(3000).map(v => v % 200)), 'noend', 'other bytes where a header part should be');
}

console.log('Clips');
{
  const back = M.makeMov(), front = M.makeMov({ indexFirst: true }), mdat = (b) => b.indexOf('mdat') - 4, moov = (b) => b.indexOf('moov') - 4;
  hurt('A.MOV', back, M.makeMov({ open: true }), 'damaged open', 'a clip that was never closed');
  hurt('A.MOV', back, back.subarray(0, moov(back) + 60), 'damaged end', 'a clip cut inside its index');
  hurt('A.MOV', front, M.zeros(front, moov(front), mdat(front)), 'damaged open', 'a clip whose index area is zeros');
  hurt('A.MOV', front, M.zeros(front, moov(front) + 8, mdat(front)), 'damaged open', 'the same, only the head of the index is left');
  const crm = (o) => M.makeMp4(Object.assign({ codec: 'CRAW', brand: 'crx ' }, o)), canon = crm({ indexFirst: true });
  hurt('A.CRM', crm(), crm({ open: true }), 'damaged open', 'a CRM that was never closed');
  gives('A.CRM', canon, 'whole', 'a CRM with its index in front');
  hurt('A.CRM', canon, M.zeros(canon, moov(canon), mdat(canon)), 'damaged open', 'the same, its index area is zeros');
  gives('A.CR3', crm({ open: true }), 'noend', 'the same brand in a photo is never "not finished"');
  hurt('A.BRAW', back, M.makeMov({ open: true }), 'damaged open', 'a BRAW that was never closed');
  for (const t of ['wide', 'skip', 'free']) gives('A.MOV', joined(bytes(0, 0, 0, 8), t, M.makeMov({ open: true }).subarray(20), bytes(0, 0, 0, 1, 0x0a)), 'damaged open', 'an open clip that starts with ' + t);
  // The same start in a whole clip: its places move by as much as the head shrinks.
  for (const t of ['wide', 'skip']) gives('A.MOV', joined(bytes(0, 0, 0, 20), t, back.subarray(8)), 'whole', 'a clip that starts with ' + t);
  gives('A.MOV', joined(back, bytes(0, 0, 0, 1, 0x0a)), 'whole', '00 00 00 01 0A at the end');
  gives('A.MOV', joined(field(front, mdat(front), front.length - mdat(front) + 900), Buffer.alloc(900)), 'whole', 'zeros at the end of the picture data');
  gives('A.MOV', front.subarray(0, mdat(front)), 'noend', 'an index without picture data');
  // Picture data of open size: the places of the index are the only word about its end.
  const endless = field(front, mdat(front), 0);
  gives('A.MOV', endless, 'whole', 'picture data without a stated size');
  hurt('A.MOV', endless, M.cut(endless, 0.8), 'damaged end', 'the same one cut');
  hurt('A.MOV', endless, endless.subarray(0, -1), 'damaged end', 'the same one short by one byte');
  const places = back.indexOf('stco') + 12, mixed = field(field(back, places, 0x7fff0000), places + 4, 5);
  gives('A.MOV', mixed, 'noend', 'places without sense in every track');
  const far = field(back, places + 4, 0x7fff0000);
  gives('A.MOV', far, 'noend', 'a place behind the end, the picture data whole in the file');
  const pieces = joined(back, bytes(0, 0, 0, 8), 'moof', bytes(0, 0, 0, 16), 'mdat', junk(8));
  gives('A.MP4', pieces, 'whole', 'a clip in fragments');
  hurt('A.MP4', pieces, pieces.subarray(0, -3), 'damaged end', 'a clip in fragments, the last one cut');
  gives('A.MOV', joined(M.makeMov({ open: true }), bytes(0, 0, 0, 16), 'moov', bytes(0, 0, 0, 8), 'cmov'), 'noend', 'a packed index');
  // moov with its head (mvhd) and no track, as macOS writes an empty sound file.
  const noTrack = joined(bytes(0, 0, 0, 116), 'moov', bytes(0, 0, 0, 108), 'mvhd', Buffer.alloc(100)), brand = M.makeMov({ open: true }).subarray(0, 20);
  gives('A.M4A', joined(brand, bytes(0, 0, 0, 8), 'mdat', noTrack), 'noend', 'a closed file with no recording in it');
  gives('A.M4A', joined(M.makeMov({ open: true }), noTrack), 'damaged open', 'an index without a track, but there are picture data');
  const kinds = [['avc1', 'H.264'], ['avc3', 'H.264'], ['ai12', 'H.264'], ['ai15', 'H.264'], ['ai1q', 'H.264'], ['ai5p', 'H.264'], ['ai32', 'ai32'], ['aivx', 'H.264'], ['hvc1', 'H.265'], ['hev1', 'H.265'], ['dvh1', 'H.265'], ['dvhe', 'H.265'], ['apco', 'ProRes'], ['apcs', 'ProRes'],
    ['apcn', 'ProRes'], ['apch', 'ProRes'], ['ap4h', 'ProRes'], ['ap4x', 'ProRes'], ['aprn', 'ProRes RAW'], ['aprh', 'ProRes RAW'], ['CRAW', 'Canon RAW'], ['mjpg', 'mjpg'], ['dvc ', 'dvc']];
  const wrong = kinds.filter(([code, name]) => { const b = Buffer.from(back); b.write(code, b.indexOf('avc1', moov(back)), 'latin1'); return ask('A.MOV', b).kind !== 'MOV in ' + name; });
  ok(!wrong.length, 'the codec stands in the kind, for ' + kinds.length + ' codes' + (wrong.length ? ', not: ' + wrong.join(' ') : ''));
  ok(ask('a.mp4', M.makeMp4({ codec: 'hvc1' })).kind === 'MP4 in H.265' && ask('a.mov', M.cut(front, 0.9)).kind === 'MOV in H.264' && ask('a.mov', M.makeMov({ open: true })).kind === 'MOV', 'the kind in capitals; without an index no codec');
  ok(ask('a.lrv', M.makeMp4()).kind === 'LRV' && ask('a.braw', back).kind === 'BRAW', 'other endings stand alone');
}

console.log('Sound');
{
  const SECOND = 48000 * 3, sound = (n) => H.bytes('take', n), base = W.makeWav({ dataBytes: 0 }), head = base.subarray(0, base.length - 8);
  // A WAV of its header, the stated size, the sound and what stands behind it.
  const make = (stated, ...rest) => { const n = Buffer.alloc(4); n.writeUInt32LE(stated); return joined(head, 'data', n, ...rest); };
  const part = (n) => joined('LIST', little(Buffer.alloc(4), 0, n), Buffer.alloc(n, 65)), take = sound(SECOND * 3), whole = make(take.length, take);
  hurt('A.WAV', whole, M.cut(whole, 0.5), 'damaged end', 'WAV cut in its sound');
  hurt('A.WAV', whole, whole.subarray(0, -1), 'damaged end', 'WAV short by one byte');
  hurt('A.WAV', whole, whole.subarray(0, 200), 'damaged end', 'WAV cut in front of its sound');
  hurt('A.WAV', whole, whole.subarray(0, head.length), 'damaged end', 'WAV without a sound part');
  hurt('A.WAV', whole, make(0, take), 'damaged open', 'the header says 0 while sound follows');
  hurt('A.WAV', whole, make(0xffffffff, take), 'damaged open', 'the header says FFFFFFFF while sound follows');
  hurt('A.WAV', whole, make(SECOND, take), 'damaged open', 'the header says less than there is');
  hurt('A.WAV', whole, make(0), 'damaged empty-sound', 'a header and nothing else');
  hurt('A.WAV', whole, make(0xffffffff), 'damaged empty-sound', 'the same with the size FFFFFFFF');
  gives('A.WAV', make(0, part(40)), 'whole', 'closed without sound, a named part behind it');
  gives('A.WAV', make(take.length, take, part(40), part(SECOND * 2)), 'whole', 'named parts behind the sound');
  gives('A.WAV', make(take.length, take, part(40), sound(SECOND * 2)), 'whole', 'anything behind those');
  gives('A.WAV', make(take.length - 1, take.subarray(1), part(SECOND * 2)), 'whole', 'a missing pad byte');
  gives('A.WAV', make(take.length, take, Buffer.alloc(1), part(SECOND * 2)), 'whole', 'a pad byte too many');
  gives('A.WAV', make(take.length, take, Buffer.alloc(SECOND * 2)), 'whole', 'zeros behind the sound');
  gives('A.WAV', make(take.length, take, sound(SECOND)), 'whole', 'one second behind the sound');
  gives('A.WAV', make(take.length, take, sound(SECOND + 2)), 'damaged open', 'more than one second behind the sound');
  gives('A.WAV', make(take.length, Buffer.alloc(SECOND), take.subarray(0, SECOND), Buffer.alloc(SECOND)), 'whole', 'silence, also at the end');
  gives('A.WAV', W.makeWav({ junkChunks: 3, originator: 'New firmware 9.9', ixml: { scene: '1' }, dataBytes: 960 }), 'whole', 'another firmware text and odd parts in front');
  gives('A.WAV', W.makeWav({ bextAfterData: true, dataBytes: 960 }), 'whole', 'the text of the recorder behind the sound');
  const big = W.makeWav({ rf64: true, dataBytes: 6000, random: true }), real = big.indexOf('ds64') + 16;
  ok(big.readUInt32LE(big.indexOf('data') + 4) === 0xffffffff, 'a whole RF64 states FFFFFFFF as the size of its sound');
  hurt('A.WAV', big, little(big, real, 0), 'damaged open', 'RF64 whose ds64 says 0');
  hurt('A.WAV', big, big.subarray(0, -1), 'damaged end', 'RF64 short by one byte');
  gives('A.WAV', joined('BW64', big.subarray(4)), 'whole', 'a whole BW64');
}

console.log('Files over 4 GB');
{
  // Holes of the file system: they take no room on the disk.
  const file = path.join(dir, 'LONG'), FAR = 5 * 2 ** 30, put = (name, pieces, size) => {
    const fd = fs.openSync(file + name, 'w');
    for (const [at, b] of pieces) fs.writeSync(fd, b, 0, b.length, at);
    fs.ftruncateSync(fd, size); fs.closeSync(fd);
    const r = said(judge(file + name)); fs.unlinkSync(file + name); return r;
  };
  const big = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; }, clip = M.makeMov(), moov = Buffer.from(clip.subarray(clip.indexOf('moov') - 4));
  // The head of the picture data is 8 bytes longer, so the first pictures lie 8 bytes further on.
  for (const i of [1, 2]) { const p = moov.indexOf('stco') + 8 + 4 * i; moov.writeUInt32BE(moov.readUInt32BE(p) + 8, p); }
  const start = joined(clip.subarray(0, 20), bytes(0, 0, 0, 1), 'mdat', big(FAR - 20));
  ok(put('.MOV', [[0, start], [FAR, moov]], FAR + moov.length) === 'whole' && put('.MOV', [[0, start]], FAR - 1) === 'damaged end' && put('.MOV', [[0, start]], FAR) === 'damaged open', 'MOV of 5 GB: whole, cut, not closed');
  const wavHead = W.makeWav({ rf64: true, dataBytes: 0 }), at = wavHead.indexOf('ds64') + 16; wavHead.writeBigUInt64LE(BigInt(FAR), at);
  ok(put('.WAV', [[0, wavHead]], wavHead.length + FAR) === 'whole' && put('.WAV', [[0, wavHead]], FAR) === 'damaged end', 'RF64 of 5 GB: whole, cut');
  const wrapped = little(W.makeWav({ dataBytes: 0 }), W.makeWav({ dataBytes: 0 }).length - 4, FAR - 2 ** 32);
  ok(put('.WAV', [[0, wrapped], [FAR - 2 ** 20, junk(4096)], [wrapped.length + FAR - 2 ** 32, junk(4096)]], wrapped.length + FAR) === 'noend', 'WAV of 5 GB: its size field starts again at 4 GB, no alarm');
  ok(put('.JPG', [[0, M.makeJpg().subarray(0, -2)]], 501 * 2 ** 20) === 'noend', 'a JPG over 500 MB is not read whole');
}

console.log('The camera, the errors, how much is read');
{
  const model = (name, b) => ask(name, b).model;
  ok(model('A.RW2', M.makeRw2()) === 'DC-S1M2' && model('A.JPG', M.makeJpg()) === 'DC-S1M2' && model('A.RW2', M.cut(M.makeRw2(), 0.7)) === 'DC-S1M2', 'RW2 and JPG name their camera, a cut one too');
  ok(model('A.CR2', M.makeTiffRaw()) === 'Test RAW' && model('A.NEF', M.makeTiffRaw({ order: 'MM', magic: '\0*', sub: true })) === 'Test RAW' && model('A.CR3', M.makeCr3()) === 'Canon EOS Test' && model('A.RAF', M.makeRaf()) === 'X-Test', 'so do CR2, NEF, CR3 and RAF');
  ok(['A.MOV', 'A.HEIC', 'A.WAV', 'A.X3F'].every((n, i) => model(n, [M.makeMov(), M.makeHeic(), wav(), M.makeX3f()][i]) === ''), 'other files name none');
  const gone = judge(path.join(dir, 'NONE.RW2')), folder = judge(dir);
  ok(gone.state === 'failed' && gone.what === 'ENOENT' && gone.kind === 'RW2' && folder.state === 'failed' && folder.what === 'EISDIR', 'a file that is not there, and a folder: failed, with the code');
  const file = path.join(dir, 'LONG.MOV'), clip = M.makeMov({ codec: 'aprn', frames: 4000 }), index = clip.length - clip.indexOf('moov');
  fs.writeFileSync(file, clip);
  const before = sum(fs.readFileSync(file)), read = fs.readSync, open = fs.openSync;
  let n = 0; const flags = [];
  fs.readSync = (...a) => { const k = read(...a); n += k; return k; };
  fs.openSync = (...a) => { flags.push(a[1]); return open(...a); };
  const r = judge(file);
  const error = Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO', syscall: 'read' });
  fs.readSync = () => { throw error; };
  const bad = judge(file);
  fs.readSync = () => { throw new RangeError('a fault in the code'); };
  const fault = judge(file);
  fs.readSync = read; fs.openSync = open;
  ok(r.state === 'whole' && index > 20000 && n < 4096, 'a clip with an index of ' + index + ' bytes: ' + n + ' bytes read');
  ok(flags.every(x => x === 'r') && sum(fs.readFileSync(file)) === before, 'opened to read only');
  ok(bad.state === 'failed' && bad.what === 'EIO', 'a read error is told as failed, never as damage');
  ok(fault.state === 'noend' && !fault.what, 'a fault in the code is no word about the drive or the file');
}

// ── As a process of its own ─────────────────────────────────────────────────

(async () => {
  console.log('As a process of its own');
  const files = M.writeCard(H.fresh('child'), [{ name: 'A.RW2', data: M.makeRw2() }, { name: 'B.MOV', data: M.makeMov({ open: true }) }, { name: 'C.JPG', data: Buffer.alloc(0) }]).concat(path.join(dir, 'NONE.JPG'));
  const start = () => fork(CHILD, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const left = (p) => new Promise(res => { const t = setTimeout(() => { p.kill('SIGKILL'); res('still running'); }, 5000); p.on('exit', (code) => { clearTimeout(t); res(code); }); });
  const p = start(), answers = [], end = left(p);
  await new Promise(res => {
    p.on('message', (m) => { answers.push(m); if (answers.length === files.length) res(); }); p.on('exit', res);
    p.send('nonsense');
    files.forEach((file, i) => p.send({ id: 10 + i, file }));
  });
  ok(JSON.stringify(answers) === JSON.stringify([
    { id: 10, state: 'whole', what: '', kind: 'RW2', model: 'DC-S1M2' }, { id: 11, state: 'damaged', what: 'open', kind: 'MOV', model: '' },
    { id: 12, state: 'damaged', what: 'empty', kind: 'JPG', model: '' }, { id: 13, state: 'failed', what: 'ENOENT', kind: 'JPG', model: '' }].map(({ id, ...a }) => ({ id, ...a }))),
  'one answer for each file, with its id: ' + answers.map(said).join(', '));
  p.disconnect();
  ok(await end === 0, 'it ends by itself when the app lets go of it');
  const q = start(), over = left(q);
  files.forEach((file, i) => q.send({ id: i, file }));
  q.disconnect();
  ok(await over === 0, 'also while files are waiting');
  finish();
})().catch(e => { ok(false, 'the process: ' + e.message); finish(); });

function finish() {
  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
