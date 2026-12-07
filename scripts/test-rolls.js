#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The roll counter: one number per camera letter (A001, A002 for camera A,
// S001 for sound), read back from the folders a project already holds. A roll
// missed here would be offered again and refused by the engine at the last
// moment; a day or camera folder read as a roll would push a letter forward
// for nothing.
//
//   node scripts/test-rolls.js
//
const fs   = require('fs');
const path = require('path');
const H    = require('./lib/harness');
const { scanRollsInDests, findRollCollision, walkCardFolders } = require('../src/main/counter-scan');
const { makeRollMatcher, structuralLevelPatterns, templateDepth } = require('../src/shared/folder-names');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

const CAM   = '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}';
const SOUND = '{shootdate}_Day{day}/Sound_Media/{roll}';

const { call } = H.loadMain({ version: 'test-rolls' });

// A project as two days of shooting leave it: camera A twice, camera B once
// on Day 2, the third sound roll on Day 3. Each roll holds a file, and its
// manifest folder, as a real one does.
const dst = H.card(H.fresh('project'), {
  '20261205_Day02/Camera_Media/A_CAM/A001/CLIP/C0001.MP4': 100,
  '20261205_Day02/Camera_Media/A_CAM/A001/ascmhl/0001_A001_2026-12-05_120000Z.mhl': 'x',
  '20261205_Day02/Camera_Media/A_CAM/A002/CLIP/C0002.MP4': 100,
  '20261205_Day02/Camera_Media/B_CAM/B001/CLIP/C0001.MP4': 100,
  '20261205_Day02/Reports/A001_20261205_120000.pdf': 'x',
  '20261206_Day03/Sound_Media/S003/TAKE_01.WAV': 100,
});

(async () => {

console.log('\nthe next roll per letter, camera and sound merged');
{
  const cam = scanRollsInDests([dst], CAM), snd = scanRollsInDests([dst], SOUND);
  const byLetter = {};
  for (const r of [cam, snd]) for (const [k, v] of Object.entries(r.byLetter)) byLetter[k] = Math.max(byLetter[k] || 0, v);
  const next = (l) => (byLetter[l] || 0) + 1;
  ok(next('A') === 3, 'camera A: A001 and A002 are there, the next is A003 (' + next('A') + ')');
  ok(next('B') === 2, 'camera B: the next is B002 (' + next('B') + ')');
  ok(next('S') === 4, 'sound: S003 is there, the next is S004 (' + next('S') + ')');
  ok(next('C') === 1, 'a letter not used yet starts at 1 (' + next('C') + ')');

  // Both templates in one call give the same answer, and next() is the scan's own.
  const both = scanRollsInDests([dst], [CAM, SOUND]);
  ok(both.next('A') === 3 && both.next('B') === 2 && both.next('S') === 4 && both.next('C') === 1,
     'one scan over both templates agrees: ' + JSON.stringify(both.byLetter));
  ok(both.next('a') === 3, 'and next() takes a lower-case letter for its capital');
}

console.log('\nday, media and camera folders are structure, not rolls');
{
  // A matcher that reads EVERY name as a roll: whatever the walk still reports
  // is what it did not recognise as structure.
  const seen = [];
  const all = { extract: (n) => ({ letter: 'Z', n: 1, name: n }) };
  walkCardFolders(dst, all, (r, rel) => { seen.push(rel); }, templateDepth(CAM), structuralLevelPatterns(CAM));
  const names = seen.map(rel => rel.split('/').pop());
  ok(!names.includes('20261205_Day02') && !names.includes('20261206_Day03'), 'the day folders are never offered as rolls');
  ok(!names.includes('Camera_Media'), 'nor the camera media folder');
  ok(!names.includes('A_CAM') && !names.includes('B_CAM'), 'nor the camera folders');
  ok(names.includes('A001') && names.includes('A002') && names.includes('B001'), 'while the rolls are (' + names.join(', ') + ')');

  // And with the real roll matcher, only rolls come back.
  const rolls = [];
  walkCardFolders(dst, makeRollMatcher(CAM), (r, rel) => { rolls.push(rel); }, templateDepth(CAM), structuralLevelPatterns(CAM));
  ok(rolls.every(rel => /^[A-Z]\d{3}$/.test(rel.split('/').pop())), 'the roll matcher reports rolls and nothing else (' + rolls.join(', ') + ')');
  ok(!rolls.some(rel => rel.includes('ascmhl') || rel.includes('Reports')), 'the manifest and report folders are not rolls');

  const pats = structuralLevelPatterns(CAM);
  ok(pats.length === 3, 'the camera template has three structural levels');
  ok(pats.some(rx => rx.test('20261206_Day03')) && pats.some(rx => rx.test('A_CAM')) && pats.some(rx => rx.test('Camera_Media')),
     'the day, media and camera levels are the structural ones');
  ok(!pats.some(rx => rx.test('Day03')) && !pats.some(rx => rx.test('CAM')),
     'a level built with a missing value is not (the engine refuses to build it, PF-E13)');
  ok(!pats.some(rx => rx.test('A001')), 'no structural level ever matches a roll');
}

console.log('\na day level that looks like a card does not hide the cards');
{
  // "{day}" alone is 2 or 3 digits, the shape of a counter: as structure it
  // would hide "001" and "002", the scan would answer 001 and every start be
  // refused. It is read as a card instead, which only over-counts.
  ok(structuralLevelPatterns('{day}/{counter}').length === 0, '{day}/{counter}: the day level is not structure');
  ok(structuralLevelPatterns('{cam}{day}/{roll}').length === 0, '{cam}{day}/{roll}: nor is a level shaped like a roll');
  ok(structuralLevelPatterns('Day{day}/{counter}').length === 1, 'Day{day}/{counter}: a day level with text still is');
  const d = H.card(H.fresh('day-only'), { '03/001/CLIP.MOV': 1, '03/002/CLIP.MOV': 1 });
  const scan = await call('scan-dest-counter-full', [d], '{day}/{counter}');
  ok(scan && scan.max >= 2 && scan.next >= 3, 'the scan sees the cards (next ' + (scan && scan.next) + ')');
  const hit = await call('check-counter-collision', [d], [2], '{day}/{counter}');
  ok(hit && /(^|\/)002$/.test(hit.folder || hit.name || hit.rel || ''), 'and the collision check finds 002 (' + JSON.stringify(hit) + ')');
}

console.log('\nthe roll collision names the existing folder');
{
  const hit = await call('check-roll-collision', [dst], 'A', 2, CAM);
  ok(hit && hit.folder === '20261205_Day02/Camera_Media/A_CAM/A002', 'A002 collides with ' + (hit && hit.folder));
  ok(hit && hit.letter === 'A' && hit.n === 2 && hit.destPath === dst && hit.dest === path.basename(dst),
     'the answer carries the roll and the destination');
  ok(hit && hit.absPath === path.join(dst, hit.folder) && fs.statSync(hit.absPath).isDirectory(),
     'and the absolute path of a folder that is really there');
  ok(await call('check-roll-collision', [dst], 'A', 3, CAM) === null, 'A003 is free');
  ok(await call('check-roll-collision', [dst], 'C', 1, CAM) === null, 'C001 is free');
  const s = await call('check-roll-collision', [dst], 'S', 3, [CAM, SOUND]);
  ok(s && s.folder === '20261206_Day03/Sound_Media/S003', 'S003 collides across templates (' + (s && s.folder) + ')');
  const b = await call('check-roll-collision', [dst], 'b', [5, 1], CAM);
  ok(b && b.folder === '20261205_Day02/Camera_Media/B_CAM/B001', 'a lower-case letter and a list of numbers work too');
  ok(await call('check-roll-collision', [dst], 'AB', 1, CAM) === null && await call('check-roll-collision', [dst], 'A', 'x', CAM) === null,
     'a malformed letter or number is no collision and no crash');
  // The same roll on another day still collides: the count is global to the project.
  const other = H.card(H.fresh('other-day'), { '20261207_Day04/Camera_Media/A_CAM/A001/C.MP4': 10 });
  const o = await call('check-roll-collision', [other], 'A', 1, CAM);
  ok(o && o.folder === '20261207_Day04/Camera_Media/A_CAM/A001', 'a roll of another day collides as well');
}

console.log('\nthe IPC answers plain data, merged over every destination');
{
  const second = H.card(H.fresh('backup'), { '20261206_Day03/Camera_Media/A_CAM/A005/C.MP4': 10 });
  const r = await call('scan-rolls', [dst, second], [CAM, SOUND]);
  ok(r && r.byLetter && r.byLetter.A === 5 && r.byLetter.B === 1 && r.byLetter.S === 3,
     'the highest roll per letter over both destinations: ' + JSON.stringify(r && r.byLetter));
  ok(Object.keys(r).join() === 'byLetter' && JSON.stringify(JSON.parse(JSON.stringify(r))) === JSON.stringify(r),
     'nothing but byLetter, which survives the trip across IPC');
  const empty = await call('scan-rolls', [path.join(dst, 'not-there')], CAM);
  ok(empty && JSON.stringify(empty.byLetter) === '{}', 'a destination that is not there gives no rolls');
  const junk = await call('scan-rolls', null, null);
  ok(junk && JSON.stringify(junk.byLetter) === '{}', 'neither does a call with nothing in it');
  // A file named like a roll is not one.
  const files = H.card(H.fresh('files'), { '20261206_Day03/Sound_Media/S009': 'not a folder' });
  ok(!(await call('scan-rolls', [files], SOUND)).byLetter.S, 'a file named S009 is not a roll');
}

console.log('\nthe roll the scan proposes is one the engine accepts');
{
  const card = H.card(H.fresh('card'), { 'CLIP/C0003.MP4': 100 });
  const next = scanRollsInDests([dst], CAM).next('A');
  const R = await call('start-copy', {
    sources: [{ name: 'NO NAME', path: card, counter: '001', shootDate: '20261205', dayNo: 2, camLetter: 'A', rollNo: next }],
    destinations: [{ name: 'D', path: dst }],
    options: { mode: 'fast', folderTemplate: CAM, writeSentinel: false, writeChecksum: false, ascMhl: false } });
  ok(R[0].success === true && R[0].relFolder === '20261205_Day02/Camera_Media/A_CAM/A003',
     'the ingest lands in A003 (' + (R[0].relFolder || R[0].refusalCode) + ')');
  ok(scanRollsInDests([dst], CAM).next('A') === 4, 'and the next scan moves on to A004');
  const again = await call('start-copy', {
    sources: [{ name: 'NO NAME', path: card, counter: '001', shootDate: '20261205', dayNo: 2, camLetter: 'A', rollNo: 2 }],
    destinations: [{ name: 'D', path: dst }],
    options: { mode: 'fast', folderTemplate: CAM, writeSentinel: false, writeChecksum: false, ascMhl: false } });
  ok(again[0].success === false && again[0].refusalCode === 'PF-E9', 'an existing roll is still refused by the engine (' + again[0].refusalCode + ')');
}

console.log(`\n${pass} passed, ${fail} failed`);
H.cleanup();
process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); H.cleanup(); process.exit(2); });
