#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The recording dates on a card (src/main/card-days.js): media files grouped
// by shooting day with the rollover hour, everything else counted apart, the
// OS litter left out the way the copy leaves it out, and the card untouched.
//
//   node scripts/test-card-days.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('./lib/harness');
const { cardDays, cardFileList, fileSample, cardPrint } = require('../src/main/card-days');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

// Local times, so the test means the same thing in every time zone.
const T1 = new Date(2026, 11, 5, 14, 0);    // Fri 5 Dec, afternoon
const T2 = new Date(2026, 11, 6, 1, 30);    // Sat 6 Dec, 01:30: the night of the 5th
const T3 = new Date(2026, 11, 6, 15, 0);    // Sat 6 Dec, afternoon

const card = H.card(H.fresh('card-days'), {
  'A001/CLIP/C0001.MXF': 1000,
  'A001/CLIP/C0001M01.XML': 300,
  'A001/CLIP/C0002.MXF': 2000,
  'A001/CLIP/C0002M01.XML': 310,
  'A001/CLIP/C0003.MXF': 3000,
  'DCIM/100MSDCF/DSC00001.JPG': 400,
  'AUDIO/take 1.wav': 500,
  // What the copy never sees: macOS litter, AppleDouble, OS folders at any
  // depth, ingesto's bookkeeping at the root.
  '.DS_Store': 'litter',
  'A001/CLIP/.DS_Store': 'litter',
  'A001/CLIP/._C0001.MXF': 'apple double',
  '._DSC00001.JPG': 'apple double',
  'A001/.TemporaryItems/C0009.MXF': 9000,
  '.Spotlight-V100/store.db': 77,
  '.ingesto.json': '{}',
});
const at = (rel, t) => fs.utimesSync(path.join(card, rel), t, t);
at('A001/CLIP/C0001.MXF', T1); at('A001/CLIP/C0001M01.XML', T1);
at('A001/CLIP/C0002.MXF', T2); at('A001/CLIP/C0002M01.XML', T2);
at('A001/CLIP/C0003.MXF', T3); at('DCIM/100MSDCF/DSC00001.JPG', T3);
at('AUDIO/take 1.wav', T1);

// Everything on the card, with its time, to check nothing was written.
function snapshot(dir) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const st = fs.statSync(p);
      out.push(path.relative(dir, p) + '|' + st.size + '|' + st.mtimeMs);
      if (e.isDirectory()) walk(p);
    }
  })(dir);
  return out.sort().join('\n');
}
const before = snapshot(card);
const byDay = (r) => Object.fromEntries(r.days.map(d => [d.day, d]));

(async () => {
  console.log('\nrollover at midnight');
  {
    const r = cardDays(card, 0);
    const d = byDay(r);
    ok(r.days.map(x => x.day).join() === '2026-12-05,2026-12-06', 'two days, ascending');
    ok(d['2026-12-05'].files === 2 && d['2026-12-05'].bytes === 1500, 'the 5th: C0001 and the sound file (' + JSON.stringify(d['2026-12-05']) + ')');
    ok(d['2026-12-06'].files === 3 && d['2026-12-06'].bytes === 5400, 'the 6th: the 01:30 clip, C0003 and the still (' + JSON.stringify(d['2026-12-06']) + ')');
    ok(r.days.every(x => x.mediaFiles === x.files), 'mediaFiles is the media count of each day');
    ok(r.nonMedia.files === 2 && r.nonMedia.bytes === 610, 'the XML sidecars are counted apart');
    ok(r.total.files === 7 && r.total.bytes === 6900 + 610, 'totals: media plus non-media');
    ok(r.oldestDay === '2026-12-05' && r.latestDay === '2026-12-06', 'oldest and latest day');
  }

  console.log('\nrollover at 04:00');
  {
    const r = cardDays(card, 4);
    const d = byDay(r);
    ok(r.days.map(x => x.day).join() === '2026-12-05,2026-12-06', 'still two days');
    ok(d['2026-12-05'].files === 3 && d['2026-12-05'].bytes === 3500, 'the 01:30 clip moves to the 5th');
    ok(d['2026-12-06'].files === 2 && d['2026-12-06'].bytes === 3400, 'the 6th keeps C0003 and the still');
    ok(r.nonMedia.files === 2 && r.nonMedia.bytes === 610, 'non-media unchanged: they have no day');
    ok(r.total.files === 7, 'same total');
  }

  console.log('\nwhat is left out');
  {
    const rels = cardFileList(card, 0).map(f => f.rel);
    ok(!rels.some(r => r.endsWith('.DS_Store')), '.DS_Store at the root and in a folder');
    ok(!rels.some(r => path.posix.basename(r).startsWith('._')), 'AppleDouble files (._x)');
    ok(!rels.some(r => r.includes('.TemporaryItems') || r.includes('.Spotlight-V100')), 'files inside OS folders, at any depth');
    ok(!rels.includes('.ingesto.json'), "ingesto's bookkeeping at the root");
    ok(rels.length === 7, 'seven files remain');
  }

  console.log('\ncardFileList agrees with cardDays');
  for (const roll of [0, 4]) {
    const list = cardFileList(card, roll);
    const r = cardDays(card, roll);
    const media = list.filter(f => f.media);
    const sum = (a) => a.reduce((n, f) => n + f.size, 0);
    const agree = r.days.every(d => {
      const of = media.filter(f => f.day === d.day);
      return of.length === d.files && sum(of) === d.bytes;
    }) && media.every(f => r.days.some(d => d.day === f.day));
    ok(agree, `rollover ${roll}: every media file is in its day, counts and bytes match`);
    ok(list.filter(f => !f.media).every(f => f.day === '') && list.filter(f => !f.media).length === r.nonMedia.files,
       `rollover ${roll}: non-media files have no day`);
    const c2 = list.find(f => f.rel === 'A001/CLIP/C0002.MXF');
    ok(c2 && c2.size === 2000 && c2.mtimeSec === Math.floor(T2.getTime() / 1000) && c2.day === (roll ? '2026-12-05' : '2026-12-06'),
       `rollover ${roll}: rel, size and mtime in seconds, as the engine's skip keys use them`);
  }

  console.log('\nempty and missing cards');
  {
    const e = cardDays(H.fresh('empty-card'), 4);
    ok(e.days.length === 0 && e.total.files === 0 && e.latestDay === '' && e.oldestDay === '', 'an empty card: no days, empty latest and oldest');
    const m = cardDays(path.join(H.TMP, 'no-such-card'), 4);
    ok(m.days.length === 0 && m.total.files === 0, 'a card that is gone answers empty, no throw');
    const n = cardDays(H.card(H.fresh('xml-only'), { 'MEDIAPRO.XML': 10 }), 0);
    ok(n.days.length === 0 && n.nonMedia.files === 1 && n.latestDay === '', 'no media: nothing to pick, latest is empty');
  }

  console.log('\na sound card: the files of a folder go with its date, the rest with every roll');
  {
    const A = new Date(2026, 11, 5, 14, 0), B = new Date(2026, 11, 6, 15, 0);
    const snd = H.card(H.fresh('card-days-sound'), {
      'T001/T001.WAV': 1000, 'T001/T001_Tr1.WAV': 300, 'T001/T001.hprj': 40,       // 5 Dec, with its sidecar
      'T002/T002.WAV': 2000, 'T002/T002.hprj': 50,                                   // 6 Dec, with its sidecar
      'MIX/MIX_A.WAV': 100, 'MIX/MIX_B.WAV': 200, 'MIX/MIX.INFO': 7,                 // one folder, two dates
      'F6_SETTINGS.ZSF': 9,                                                          // the root holds both dates
      'NOTES/readme.txt': 3,                                                         // a folder with no media at all
      'EMPTY': null,
    });
    const set = (rel, t) => fs.utimesSync(path.join(snd, rel), t, t);
    for (const r of ['T001/T001.WAV', 'T001/T001_Tr1.WAV', 'MIX/MIX_A.WAV']) set(r, A);
    for (const r of ['T002/T002.WAV', 'MIX/MIX_B.WAV']) set(r, B);
    // The sidecars carry other dates on purpose: their own date decides nothing.
    for (const r of ['T001/T001.hprj', 'T002/T002.hprj', 'MIX/MIX.INFO', 'F6_SETTINGS.ZSF', 'NOTES/readme.txt']) set(r, B);
    const r = cardDays(snd, 0);
    const d = byDay(r);
    ok(r.days.map(x => x.day).join() === '2026-12-05,2026-12-06', 'two dates');
    ok(d['2026-12-05'].files === 3 && d['2026-12-05'].bytes === 1400 && d['2026-12-06'].files === 2 && d['2026-12-06'].bytes === 2200, 'the media of each date, the sidecars not counted in it');
    ok(JSON.stringify(d['2026-12-05'].side) === '{"files":1,"bytes":40}' && JSON.stringify(d['2026-12-06'].side) === '{"files":1,"bytes":50}', 'side: the sidecar of the take folder goes with that folder\'s one date');
    ok(JSON.stringify(r.shared) === '{"files":3,"bytes":19}', 'shared: the file of the folder with two dates, the one at the root and the one in a folder without media go into every roll (' + JSON.stringify(r.shared) + ')');
    ok(r.nonMedia.files === 5 && r.nonMedia.bytes === 40 + 50 + 7 + 9 + 3, 'nonMedia is still every file that is not media');
    const sum = r.days.reduce((a, x) => ({ files: a.files + x.side.files, bytes: a.bytes + x.side.bytes }), { files: r.shared.files, bytes: r.shared.bytes });
    ok(sum.files === r.nonMedia.files && sum.bytes === r.nonMedia.bytes, 'side and shared add up to nonMedia, no file counted twice');
    ok(r.total.files === 10 && r.total.bytes === 1000 + 300 + 2000 + 100 + 200 + 40 + 50 + 7 + 9 + 3, 'the total is unchanged by the split');
    // The camera card above: every file that is not media is in side or shared too.
    const c = cardDays(card, 0);
    ok(c.days.reduce((a, x) => a + x.side.files, c.shared.files) === c.nonMedia.files, 'a camera card: the same sum');
    // m4a and flac: phones and some recorders.
    const ph = H.card(H.fresh('card-days-m4a'), { 'Voice/memo.m4a': 500, 'Voice/take.flac': 700, 'Voice/take.txt': 5, 'Voice/song.ogg': 9 });
    for (const f of ['Voice/memo.m4a', 'Voice/take.flac', 'Voice/take.txt', 'Voice/song.ogg']) fs.utimesSync(path.join(ph, f), A, A);
    const p = cardDays(ph, 0);
    ok(p.days.length === 1 && p.days[0].mediaFiles === 2 && p.days[0].bytes === 1200, 'm4a and flac are media');
    ok(p.nonMedia.files === 2 && p.nonMedia.bytes === 14, 'a txt and an ogg are not');
    const l = cardFileList(ph, 0);
    ok(l.filter(f => f.media).map(f => f.rel).sort().join() === 'Voice/memo.m4a,Voice/take.flac', 'the file list says the same');
  }

  console.log('\na sample of the bytes, to tell two files of one name apart (review C1)');
  {
    const dir = H.fresh('samples');
    const mk = (name, size, over) => { const b = Buffer.from(H.bytes(name, size)); if (over) over(b); fs.writeFileSync(path.join(dir, name), b); return path.join(dir, name); };
    const big = mk('big.wav', 200000), same = mk('big2.wav', 200000);
    fs.writeFileSync(path.join(dir, 'copy.wav'), fs.readFileSync(big));
    ok(await fileSample(big) === await fileSample(path.join(dir, 'copy.wav')), 'a copy gives the same sample');
    ok(/^[0-9a-f]{40}$/.test(await fileSample(big)) && await fileSample(big) !== await fileSample(same), 'a hash; another file gives another');
    for (const [label, at] of [['one quarter', 50000], ['half', 100000], ['three quarters', 150000]]) {
      const b = fs.readFileSync(big); b[at + 100] ^= 0xFF; fs.writeFileSync(path.join(dir, 'flip.wav'), b);
      ok(await fileSample(path.join(dir, 'flip.wav')) !== await fileSample(big), 'a byte changed at ' + label + ' of the file is seen');
    }
    const edgeBuf = fs.readFileSync(big); edgeBuf[16 * 1024 + 50000 + 5] ^= 0xFF; fs.writeFileSync(path.join(dir, 'edge.wav'), edgeBuf);
    ok(await fileSample(path.join(dir, 'edge.wav')) === await fileSample(big), 'a byte between the samples is not looked at (the price of a sample)');
    const small = mk('small.wav', 40000), smallFlip = mk('small2.wav', 40000, b => { b[39000] ^= 1; });
    fs.writeFileSync(path.join(dir, 'small3.wav'), Buffer.from(H.bytes('small.wav', 40000)));
    ok(await fileSample(small) === await fileSample(path.join(dir, 'small3.wav')) && await fileSample(small) !== await fileSample(smallFlip), 'under 48 KB the whole file is read');
    const mid = mk('mid.wav', 50000), midCopy = path.join(dir, 'mid3.wav'); fs.writeFileSync(midCopy, fs.readFileSync(mid));
    ok(await fileSample(mid) === await fileSample(midCopy), 'a file just over 48 KB: the last sample stays inside it');
    ok(await fileSample(mk('empty.wav', 0)) === await fileSample(path.join(dir, 'empty.wav')) && /^[0-9a-f]{40}$/.test(await fileSample(path.join(dir, 'empty.wav'))), 'an empty file');
    const e1 = await fileSample(path.join(dir, 'missing.wav')), e2 = await fileSample(path.join(dir, 'missing.wav'));
    ok(e1 === 'err:ENOENT' && e1 === e2, 'a file that cannot be read gives its error code, the same each time (' + e1 + ')');
    ok(/^err:/.test(await fileSample(dir)), 'a folder is not a file: its error code');
    // The file is closed whatever happens: no descriptor is left behind.
    const open = () => { try { return fs.readdirSync('/dev/fd').length; } catch (_) { return -1; } };
    const n0 = open();
    for (let i = 0; i < 60; i++) { await fileSample(big); await fileSample(path.join(dir, 'missing.wav')); await fileSample(dir); }
    ok(n0 < 0 || open() <= n0 + 2, 'no file is left open (' + n0 + ' before, ' + open() + ' after 180 reads)');
    const before = fs.statSync(big).mtimeMs; await fileSample(big);
    ok(fs.statSync(big).mtimeMs === before, 'read only');
  }

  console.log('\nthe print of a card');
  {
    const mkCard = (name, over) => { const d = H.card(H.fresh(name), Object.assign({ 'A/take1.wav': 100000, 'A/take2.wav': 90000, 'A/take1.txt': 'note', 'B/take3.wav': 20 }, over || {})); const t = new Date(2026, 11, 5, 14, 0); for (const r of ['A/take1.wav', 'A/take2.wav', 'B/take3.wav', 'A/take1.txt']) fs.utimesSync(path.join(d, r), t, t); return d; };
    const c1 = mkCard('print1'), c2 = mkCard('print2');
    const p1 = await cardPrint(c1, 4);
    ok(p1 === await cardPrint(c2, 4) && p1 === await cardPrint(c1, 4), 'two cards of the same files, and the same card twice: the same print');
    const flip = mkCard('print3'); const fb = fs.readFileSync(path.join(flip, 'A/take1.wav')); fb[50000 + 3] ^= 0xFF; fs.writeFileSync(path.join(flip, 'A/take1.wav'), fb); fs.utimesSync(path.join(flip, 'A/take1.wav'), new Date(2026, 11, 5, 14, 0), new Date(2026, 11, 5, 14, 0));
    ok(fs.statSync(path.join(flip, 'A/take1.wav')).size === 100000 && await cardPrint(flip, 4) !== p1, 'one byte of the largest file changed, size and date as before: another print');
    const dt = mkCard('print4'); fs.utimesSync(path.join(dt, 'A/take2.wav'), new Date(2026, 11, 5, 14, 0, 7), new Date(2026, 11, 5, 14, 0, 7));
    ok(await cardPrint(dt, 4) !== p1, 'a date another second: another print');
    ok(await cardPrint(mkCard('print5', { 'A/take1.txt': 'note and more' }), 4) !== p1, 'a sidecar of another size: another print');
    ok(await cardPrint(mkCard('print6', { 'C/more.wav': 10 }), 4) !== p1, 'a file more: another print');
    ok(await cardPrint(mkCard('print7'), 0) === p1, 'the rollover does not change it');
    const many = {}; for (let i = 0; i < 10; i++) many['M/f' + i + '.wav'] = 60000 + i;
    const m1 = mkCard('print8', many), m2 = mkCard('print9', many);
    const f0 = path.join(m2, 'M/f0.wav'), f0st = fs.statSync(f0), small = fs.readFileSync(f0); small[30000] ^= 0xFF; fs.writeFileSync(f0, small); fs.utimesSync(f0, f0st.atime, f0st.mtime);
    ok(await cardPrint(m1, 4) === await cardPrint(m2, 4), 'only the eight largest media files are sampled (a change in the smallest of ten is not seen)');
    ok(await cardPrint(path.join(H.TMP, 'no-such-card'), 4) === '' && await cardPrint('', 4) === '', 'a card that is gone has no print');
    const snap1 = snapshot(c1); await cardPrint(c1, 4);
    ok(snapshot(c1) === snap1, 'the card is read only');
  }

  console.log('\none walk of the card for the dates and the print (review E2)');
  {
    const list = cardFileList(card, 4);
    ok(JSON.stringify(cardDays(card, 4, list)) === JSON.stringify(cardDays(card, 4)), 'cardDays given the file list answers as when it walks itself');
    ok(await cardPrint(card, 4, list) === await cardPrint(card, 4), 'and so does cardPrint');
    const { call } = H.loadMain();
    const real = fs.readdirSync; let one = 0, ipc = 0;
    fs.readdirSync = function () { one++; return real.apply(this, arguments); };
    try { cardFileList(card, 4); } finally { fs.readdirSync = real; }
    fs.readdirSync = function () { ipc++; return real.apply(this, arguments); };
    try { await call('card-days', card, 4); } finally { fs.readdirSync = real; }
    ok(one > 3 && ipc <= one + 1, 'the IPC walks the card once, not twice (' + ipc + ' listings, one walk is ' + one + ')');
  }

  console.log('\nthrough the IPC');
  {
    const { call } = H.loadMain();
    const r4 = await call('card-days', card, 4);
    ok(r4 && byDay(r4)['2026-12-05'] && byDay(r4)['2026-12-05'].files === 3, "'card-days' answers with rollover 4");
    const r0 = await call('card-days', card);
    ok(r0 && byDay(r0)['2026-12-06'].files === 3, 'no rollover given: midnight');
    const rs = await call('card-days', card, '4');
    ok(JSON.stringify(rs) === JSON.stringify(r4), 'a rollover sent as text is read as a number');
    // Changed on purpose (review C1): the IPC answer also carries `print`, the function does not.
    // And `damagedBefore`, what earlier offloads found on this card.
    const { print, damagedBefore, ...r4rest } = r4;
    ok(Array.isArray(damagedBefore) && damagedBefore.length === 0, 'no earlier offload found anything on this card');
    ok(JSON.stringify(r4rest) === JSON.stringify(cardDays(card, 4)) && !('print' in cardDays(card, 4)), 'the same answer as the function, plus a print');
    ok(typeof print === 'string' && /^[0-9a-f]{40}$/.test(print) && print === (await call('card-days', card, 4)).print, 'the print is a hash, the same each time');
    ok(!('keys' in r4.days[0]) && Object.keys(r4.days[0]).sort().join() === 'bytes,day,files,mediaFiles,side', 'the answer stays small: no file list per day');
  }

  // A folder with no media of its own takes its nearest ancestor's verdict (review 15).
  {
    const D = require('../src/shared/days');
    const dd = D.folderDays([{ rel: '261129/A.WAV', media: true, day: '2026-11-29' }, { rel: '261201/B.WAV', media: true, day: '2026-12-01' }, { rel: '261201/take/C.WAV', media: true, day: '2026-12-01' }]);
    const one = new Set(['2026-11-29']);
    ok(D.folderGoesWith('261201', dd, one) === false && D.folderGoesWith('261201/EMPTY_SUB', dd, one) === false && D.folderGoesWith('261201/EMPTY_SUB/DEEPER', dd, one) === false, 'an empty folder inside another date\'s folder goes with that folder, however deep');
    ok(D.folderGoesWith('261129/EMPTY_SUB', dd, one) === true, 'and with the date of its own folder when that is ticked');
    ok(D.folderGoesWith('FALSE_TAKE', dd, one) === true && D.folderGoesWith('FALSE_TAKE/SUB', dd, one) === true, 'an empty folder beside the takes belongs to no date: every roll keeps it (the card\'s root is no ancestor)');
    ok(D.nonMediaDay('261201/EMPTY_SUB/x.txt', dd) === '2026-12-01' && D.nonMediaDay('261201/x.txt', dd) === '2026-12-01' && D.nonMediaDay('FALSE_TAKE/x.txt', dd) === '', 'a file in such a folder follows the same rule; at the root it is shared');
  }

  ok(snapshot(card) === before, 'nothing on the card was created, changed or touched');

  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); H.cleanup(); process.exit(1); });
