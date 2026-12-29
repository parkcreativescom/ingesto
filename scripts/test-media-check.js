#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The damage check: is a photo, clip or recording of a card whole? First part:
// the test files are whole. scripts/lib/media.js makes them; here the end that
// each file names is read again, by a reader that shares no code with it, and
// the bytes are held against checksums, so they are the same on every machine.
//
//   node scripts/test-media-check.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const H = require('./lib/harness');
const M = require('./lib/media');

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

H.cleanup();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
