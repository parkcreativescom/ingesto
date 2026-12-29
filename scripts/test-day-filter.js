#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The day filter in the engine (Offload phase 7): media files from dates that
// were not ticked stay on the card, everything else is copied, the roll says
// PARTIAL, and the ASC MHL carries who made it and how.
//
// Real ingests through the real IPC handler, on real folders.
//
//   node scripts/test-day-filter.js
//
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const H    = require('./lib/harness');

let pass = 0, fail = 0, skip = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const skipped = (l, why) => { skip++; console.log('  --   ' + l + ' (skipped: ' + why + ')'); };

function have(cmd) {
  try { execFileSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'pipe' }); return true; }
  catch (_) { return false; }
}

// Local wall-clock times: the filter works on the local day, with a 04:00 rollover.
const DAY1 = '2026-12-05', DAY2 = '2026-12-06';
const T_DAY1      = new Date(2026, 11, 5, 14, 0, 0);
const T_DAY1_LATE = new Date(2026, 11, 6, 2, 30, 0);   // 02:30 on the 6th: still day 1
const T_DAY2      = new Date(2026, 11, 6, 11, 0, 0);

function makeCard(name) {
  const dir = H.card(H.fresh(name), {
    'CLIPS/A001C001.MOV': 40000,
    'CLIPS/A001C002.MOV': 30000,
    'CLIPS/A001C003.MOV': 20000,
    'AUDIO/T001.WAV': 10000,
    'CLIPS/A001.XML': '<clips/>',
    'EMPTY': null,
  });
  const at = (rel, t) => fs.utimesSync(path.join(dir, rel), t, t);
  at('CLIPS/A001C001.MOV', T_DAY1);
  at('CLIPS/A001C002.MOV', T_DAY1_LATE);
  at('CLIPS/A001C003.MOV', T_DAY2);
  at('AUDIO/T001.WAV', T_DAY2);
  at('CLIPS/A001.XML', T_DAY2);       // not media: copied whatever its date
  return dir;
}

const OFFLOAD = {
  project: 'Test & Co', day: '01', shootDate: DAY1, roll: 'A001', camera: 'A',
  operator: 'Jo Bloggs', role: 'DIT', verifyLabel: 'Verify copies and re-read card',
  appName: 'Offload', appVersion: '0.1.0', autoStarted: false,
};
const opts = extra => Object.assign({
  mode: 'pro', proAlgo: 'xxh64', proDoubleRead: false,
  folderTemplate: 'Day01/Camera_Media/{cardname}',
  writeChecksum: true, cksumList: false, cksumMhl: false, ascMhl: true, writeSentinel: false,
  copyEmpty: true,
}, extra);

function ascmhlOf(roll) {
  const dir = path.join(roll, 'ascmhl');
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.mhl')).sort() : [];
  return names.length ? { file: path.join(dir, names[names.length - 1]), xml: fs.readFileSync(path.join(dir, names[names.length - 1]), 'utf8') } : null;
}
const listed = xml => [...xml.matchAll(/<path [^>]*>([^<]*)<\/path>/g)].map(m => m[1]).sort();
const creatorinfo = xml => (/<creatorinfo>([\s\S]*?)<\/creatorinfo>/.exec(xml) || [])[1] || '';

// The schema, where it is on the machine: scripts/xsd/ASCMHL.xsd (as
// test-ascmhl.js) or ASCMHL_XSD=/path/to/ASCMHL.xsd.
const XSD = [process.env.ASCMHL_XSD, path.join(__dirname, 'xsd', 'ASCMHL.xsd')].find(p => p && fs.existsSync(p));
function schemaCheck(label, file) {
  if (!XSD || !have('xmllint')) { skipped(label, !XSD ? 'no ASCMHL.xsd (scripts/xsd/ or ASCMHL_XSD)' : 'xmllint not installed'); return; }
  let out = '', valid = true;
  try { execFileSync('xmllint', ['--noout', '--schema', XSD, file], { encoding: 'utf8', stdio: 'pipe' }); }
  catch (e) { valid = false; out = String((e.stdout || '') + (e.stderr || '')); }
  ok(valid, label + (valid ? '' : ': ' + out.slice(0, 300)));
}

async function main() {
  const { call } = H.loadMain();

  console.log('\nfilter on day 1: day-1 media and the XML, day-2 media left on the card');
  {
    const card = makeCard('card1');
    const dst = H.fresh('dst1');
    const R = await call('start-copy', {
      sources: [{ name: 'A001', path: card }],
      destinations: [{ name: 'Main', path: dst }],
      options: opts({ dayFilter: { days: [DAY1], rolloverHour: 4 }, offload: OFFLOAD }) });
    const r = R[0];
    const roll = path.join(dst, 'Day01', 'Camera_Media', 'A001');
    ok(r.success === true, 'the run succeeds');
    ok(r.partial === true, 'the result is partial');
    ok(r.totalFiles === 3 && r.copiedFiles === 3, 'three files taken: two clips and the XML (' + r.copiedFiles + '/' + r.totalFiles + ')');
    ok(fs.existsSync(path.join(roll, 'CLIPS', 'A001C001.MOV')), 'the day-1 clip is copied');
    ok(fs.existsSync(path.join(roll, 'CLIPS', 'A001C002.MOV')), 'the 02:30 clip belongs to day 1 (rollover 04:00) and is copied');
    ok(fs.existsSync(path.join(roll, 'CLIPS', 'A001.XML')), 'the XML is copied whatever its date');
    ok(!fs.existsSync(path.join(roll, 'CLIPS', 'A001C003.MOV')), 'the day-2 clip is not copied');
    ok(!fs.existsSync(path.join(roll, 'AUDIO', 'T001.WAV')), 'the day-2 sound file is not copied');
    ok(fs.existsSync(path.join(card, 'CLIPS', 'A001C003.MOV')) && fs.existsSync(path.join(card, 'AUDIO', 'T001.WAV')),
       'the day-2 files are still on the card');
    const note = (r.notes || []).find(n => n.code === 'OF-1');
    ok(!!note && /^PARTIAL: 2 media files left on the card by date selection\.$/.test(note.text),
       'note OF-1 says how many media files stayed (' + (note && note.text) + ')');
    ok(!!note && /Do not format the card/.test(note.detail), 'note OF-1 says not to format the card');
    ok(fs.statSync(path.join(roll, 'EMPTY')).isDirectory(), 'the empty folder on the card exists on the destination');

    const m = ascmhlOf(roll);
    ok(!!m, 'an ASC MHL manifest is written in the roll');
    if (m) {
      ok(JSON.stringify(listed(m.xml)) === JSON.stringify(['CLIPS/A001.XML', 'CLIPS/A001C001.MOV', 'CLIPS/A001C002.MOV']),
         'the manifest lists only the copied files (' + listed(m.xml).join(', ') + ')');
      const ci = creatorinfo(m.xml);
      const comment = (/<comment>([^<]*)<\/comment>/.exec(ci) || [])[1] || '';
      ok(/PARTIAL: dates 2026-12-05, 2 media files/.test(comment), 'the comment says PARTIAL and the dates');
      ok(/Verification: Verify copies and re-read card/.test(comment), 'the comment records the verification level');
      ok(/Algorithm: xxHash64BE/.test(comment), 'the comment names the algorithm as xxHash64BE');
      ok(/Offload 0\.1\.0/.test(comment), 'the comment names the app and its version');
      ok(/Project: Test &amp; Co/.test(comment) && /Roll: A001/.test(comment) && /Card: A001 \(/.test(comment),
         'the comment carries project, roll and card, xml-escaped');
      ok(/<author role="DIT">Jo Bloggs<\/author>/.test(ci), 'the creatorinfo has the author name and role');
      ok(/<\/author>\s*<comment>/.test(ci), 'author comes before comment, as the schema orders them');
      schemaCheck('the manifest validates against ASCMHL.xsd', m.file);

      if (!have('ascmhl')) skipped('ascmhl info -v shows the comment', 'ascmhl not on PATH');
      else {
        let out = '';
        try { out = execFileSync('ascmhl', ['info', '-v', roll], { encoding: 'utf8', stdio: 'pipe' }); }
        catch (e) { out = String((e.stdout || '') + (e.stderr || '')); }
        ok(/PARTIAL: dates 2026-12-05/.test(out) && /Jo Bloggs/.test(out), 'ascmhl info -v shows the comment and the author');
        ok(!/error|traceback/i.test(out), 'ascmhl reads the history without error');
      }
    }
  }

  console.log('\nfilter on both days: everything, not partial');
  {
    const card = makeCard('card2');
    const dst = H.fresh('dst2');
    const R = await call('start-copy', {
      sources: [{ name: 'A001', path: card }],
      destinations: [{ name: 'Main', path: dst }],
      options: opts({ dayFilter: { days: [DAY2, DAY1], rolloverHour: 4 }, offload: OFFLOAD }) });
    const r = R[0];
    const roll = path.join(dst, 'Day01', 'Camera_Media', 'A001');
    ok(r.success === true && r.copiedFiles === 5, 'all five files are copied (' + r.copiedFiles + ')');
    ok(r.partial === false, 'the result is not partial');
    ok(!(r.notes || []).some(n => n.code === 'OF-1'), 'no OF-1 note');
    const m = ascmhlOf(roll);
    ok(!!m && !/PARTIAL/.test(m.xml), 'the manifest comment does not say PARTIAL');
    ok(fs.statSync(path.join(roll, 'EMPTY')).isDirectory(), 'the empty folder exists on the destination');
  }

  console.log('\nno date ticked: refused, nothing written');
  {
    const card = makeCard('card3');
    const dst = H.fresh('dst3'), dstB = H.fresh('dst3b');
    const before = JSON.stringify(H.snapshotTree(card));
    const R = await call('start-copy', {
      sources: [{ name: 'A001', path: card }],
      destinations: [{ name: 'Main', path: dst }, { name: 'Backup', path: dstB }],
      options: opts({ dayFilter: { days: [], rolloverHour: 4 }, offload: OFFLOAD }) });
    ok(R.length === 2 && R.every(r => r.refused === true && r.refusalCode === 'OF-E1'), 'refused with OF-E1 on every destination');
    ok(R.every(r => r.success === false && /No date is selected/.test(r.errorList[0].error)), 'the message says no date is selected');
    ok(fs.readdirSync(dst).length === 0, 'nothing was written on the first destination');
    ok(fs.readdirSync(dstB).length === 0, 'nothing was written on the second destination');
    ok(JSON.stringify(H.snapshotTree(card)) === before, 'nothing was written on the card');
  }

  console.log('\nevery media file from an unticked date: nothing to copy, and the dates are named');
  {
    const card = H.card(H.fresh('card7'), { 'CLIPS/B001C001.MOV': 1000, 'CLIPS/B001C002.MOV': 1000 });
    for (const n of ['B001C001.MOV', 'B001C002.MOV']) fs.utimesSync(path.join(card, 'CLIPS', n), T_DAY2, T_DAY2);
    const R = await call('start-copy', {
      sources: [{ name: 'B001', path: card }],
      destinations: [{ name: 'Main', path: H.fresh('dst7') }],
      options: opts({ dayFilter: { days: [DAY1], rolloverHour: 4 }, offload: OFFLOAD }) });
    const r = R[0];
    ok(r.success === false && r.emptyReason === 'dates-out', 'emptyReason is dates-out (' + r.emptyReason + ')');
    ok(/none of the 2 media files on this card is from the selected dates/.test(r.errorList.map(e => e.error).join(' | ')),
       'the error names the dates, not the file filter');
    ok(!/file filter/.test(r.errorList.map(e => e.error).join(' | ')), 'the file filter is not blamed');
  }

  console.log('\nrolloverHour null or out of range: the panel default (04:00), not midnight');
  for (const [label, hour] of [['null', null], ["''", ''], ['13', 13]]) {
    const card = makeCard('card8');
    const dst = H.fresh('dst8');
    const R = await call('start-copy', {
      sources: [{ name: 'A001', path: card }],
      destinations: [{ name: 'Main', path: dst }],
      options: opts({ dayFilter: { days: [DAY1], rolloverHour: hour }, offload: OFFLOAD }) });
    ok(fs.existsSync(path.join(dst, 'Day01', 'Camera_Media', 'A001', 'CLIPS', 'A001C002.MOV')),
       'rolloverHour ' + label + ': the 02:30 clip is still day 1 (' + R[0].copiedFiles + ' copied)');
  }

  console.log('\na day filter without options.offload still marks the manifest PARTIAL');
  {
    const card = makeCard('card9');
    const dst = H.fresh('dst9');
    const R = await call('start-copy', {
      sources: [{ name: 'A001', path: card }],
      destinations: [{ name: 'Main', path: dst }],
      options: opts({ dayFilter: { days: [DAY1], rolloverHour: 4 } }) });
    ok(R[0].success === true && R[0].partial === true, 'the run succeeds and is partial');
    const m = ascmhlOf(path.join(dst, 'Day01', 'Camera_Media', 'A001'));
    const ci = m ? creatorinfo(m.xml) : '';
    ok(/<comment>PARTIAL: dates 2026-12-05, 2 media files from other dates left on the card<\/comment>/.test(ci),
       'the comment carries only the PARTIAL line');
    ok(!/role=/.test(ci), 'no Offload author without the panel\'s info');
  }

  console.log('\na run without options.offload writes the manifest it always wrote');
  {
    const card = makeCard('card4');
    const dst = H.fresh('dst4');
    const R = await call('start-copy', {
      sources: [{ name: 'A001', path: card }],
      destinations: [{ name: 'Main', path: dst }],
      options: opts({ copyEmpty: undefined }) });
    const r = R[0];
    const roll = path.join(dst, 'Day01', 'Camera_Media', 'A001');
    ok(r.success === true && r.copiedFiles === 5 && r.partial === false, 'everything copied, not partial');
    const m = ascmhlOf(roll);
    const ci = m ? creatorinfo(m.xml) : '';
    ok(!!m && !/<comment>/.test(ci), 'no comment');
    ok(!!m && !/role=/.test(ci) && !/Jo Bloggs/.test(ci), 'no Offload author');
    // The creatorinfo upstream writes, line for line (the harness app reports
    // version "test").
    const x = require('../src/main/util').xmlEsc;
    const re = v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let user = ''; try { user = os.userInfo().username || ''; } catch (_) {}
    const upstream = new RegExp('^\\n    <creationdate>[^<]+</creationdate>\\n'
      + '    <hostname>' + re(x(os.hostname() || '')) + '</hostname>\\n'
      + '    <tool version="test">ingesto</tool>\\n'
      + (user ? '    <author name="' + re(x(user)) + '"></author>\\n' : '')
      + '  $');
    ok(!!m && upstream.test(ci), 'the creatorinfo is exactly the one upstream writes');
    ok(fs.statSync(path.join(roll, 'EMPTY')).isDirectory(), 'the empty folder is still created (no file filter)');
  }

  console.log('\nthe media endings, and a camera\'s small copies follow the ticked dates');
  {
    const { isMediaFile } = require('../src/shared/days');
    const added = ['nrw', 'crw', 'pef', 'srw', '3fr', 'fff', 'iiq', 'x3f', 'ori', 'rwl', 'gpr', 'mrw', 'erf', 'dcr', 'kdc', 'mef', 'mos', 'srf', 'sr2', 'heif',
      'nev', 'mdt', 'lrv', 'lrf', 'zraw', 'w64', 'rf64'];
    const not = added.filter(x => !isMediaFile('CLIPS/A001.' + x) || !isMediaFile('A001.' + x.toUpperCase()));
    ok(added.length === 27 && not.length === 0, 'all 27 endings added for the damage check are media' + (not.length ? ', but not: ' + not.join(' ') : ''));
    ok(!['A001.XML', 'A001.THM', 'A001.SRT', 'A001.RMD'].some(isMediaFile), 'XML, THM, SRT and RMD are still not');

    const files = { 'DCIM/A.XML': '<x/>' }, small = ['GX010001.LRV', 'DJI_0001.LRF', 'A001C001.MDT', 'IMG_0001.PEF'];
    for (const d of ['1', '2']) for (const n of small) files['DCIM/DAY' + d + '/' + n] = 5000;
    const card = H.card(H.fresh('card-small'), files);
    for (const n of small) { fs.utimesSync(path.join(card, 'DCIM/DAY1', n), T_DAY1, T_DAY1); fs.utimesSync(path.join(card, 'DCIM/DAY2', n), T_DAY2, T_DAY2); }
    const dst = H.fresh('dst-small');
    const R = await call('start-copy', {
      sources: [{ name: 'A001', path: card }],
      destinations: [{ name: 'Main', path: dst }],
      options: opts({ dayFilter: { days: [DAY1], rolloverHour: 4 }, offload: OFFLOAD }) });
    const has = (rel) => fs.existsSync(path.join(dst, 'Day01', 'Camera_Media', 'A001', 'DCIM', rel));
    ok(R[0].success === true && small.every(n => has('DAY1/' + n)) && has('A.XML'), 'LRV, LRF, MDT and a RAW photo of the ticked date are copied, and the XML');
    const came = small.filter(n => has('DAY2/' + n));
    ok(came.length === 0 && R[0].partial === true, 'those of the unticked date stay on the card' + (came.length ? ', but these were copied: ' + came.join(' ') : ''));
  }

  console.log('\nthe top-level copyEmpty also counts when a file filter is on');
  {
    const card = makeCard('card5');
    const dst = H.fresh('dst5');
    const extCat = { mov: 'VIDEO', wav: 'AUDIO', xml: 'OTHERS' };
    const R = await call('start-copy', {
      sources: [{ name: 'A001', path: card }],
      destinations: [{ name: 'Main', path: dst }],
      options: opts({ fileFilter: { extCat, copyEmpty: false, reorganize: false }, copyEmpty: true }) });
    ok(R[0].success === true, 'the run succeeds');
    ok(fs.existsSync(path.join(dst, 'Day01', 'Camera_Media', 'A001', 'EMPTY')), 'the empty folder is created');
    const dst6 = H.fresh('dst6');
    await call('start-copy', {
      sources: [{ name: 'A001', path: card }],
      destinations: [{ name: 'Main', path: dst6 }],
      options: opts({ fileFilter: { extCat, copyEmpty: false, reorganize: false }, copyEmpty: undefined }) });
    ok(!fs.existsSync(path.join(dst6, 'Day01', 'Camera_Media', 'A001', 'EMPTY')), 'without it, the filter still leaves empty folders out (upstream behaviour)');
  }

  console.log(`\n${pass} passed, ${fail} failed${skip ? `, ${skip} skipped` : ''}`);
  H.cleanup();
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); H.cleanup(); process.exit(1); });
