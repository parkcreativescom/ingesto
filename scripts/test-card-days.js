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
const { cardDays, cardFileList } = require('../src/main/card-days');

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

  console.log('\nthrough the IPC');
  {
    const { call } = H.loadMain();
    const r4 = await call('card-days', card, 4);
    ok(r4 && byDay(r4)['2026-12-05'] && byDay(r4)['2026-12-05'].files === 3, "'card-days' answers with rollover 4");
    const r0 = await call('card-days', card);
    ok(r0 && byDay(r0)['2026-12-06'].files === 3, 'no rollover given: midnight');
    const rs = await call('card-days', card, '4');
    ok(JSON.stringify(rs) === JSON.stringify(r4), 'a rollover sent as text is read as a number');
    ok(JSON.stringify(r4) === JSON.stringify(cardDays(card, 4)), 'the same answer as the function');
    ok(!('keys' in r4.days[0]) && Object.keys(r4.days[0]).sort().join() === 'bytes,day,files,mediaFiles', 'the answer stays small: no file list per day');
  }

  ok(snapshot(card) === before, 'nothing on the card was created, changed or touched');

  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); H.cleanup(); process.exit(1); });
