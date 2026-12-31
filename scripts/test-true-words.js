#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Words that must not say more than is true: about copies on a drive that went away, under a
// file that failed, about a stopped roll, beside Resume, and in the history. And one question
// asked about a card twice at the same moment gets one answer.
//
//   node scripts/test-true-words.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./lib/harness');
const SRC = require('./lib/source');
const { withSetup, PROJECT, held, SND, CARD_DAYS } = require('./lib/panel-card');
const PP = require('./lib/panel-page');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const eq = (a, b, l) => { const x = JSON.stringify(a), y = JSON.stringify(b); ok(x === y, l + (x === y ? '' : ': ' + x + ' and not ' + y)); };
process.exitCode = 1;          // a test that ends before its last line has failed
const { call } = H.loadMain({ version: 'test-words' });
const M = require('../src/main/manifests'), P = require('../src/main/projects'), nocache = require('../src/main/nocache');
const report = require('../src/main/offload-report'), UR = require('../src/main/upstream-report'), { ctl } = require('../src/main/run-control');
setInterval(() => {}, 1000).unref();

const realRename = fs.renameSync, realPurge = nocache.purgeFileCache;
let n = 0;
function place(files, drives) {
  const W = H.fresh('case-' + (++n)), card = path.join(W, 'CARD'); fs.mkdirSync(card); H.card(card, files);
  return { W, card, drives: (drives || ['RAID', 'BACKUP']).map(d => { const p = path.join(W, d); fs.mkdirSync(p); return p; }) };
}
const CLIPS = Object.fromEntries([1, 2, 3, 4, 5, 6].map(i => ['CLIP/C000' + i + '.MOV', Buffer.alloc(40000 + i, 'clip ' + i)]));
const run = (w, o) => call('start-copy', { sources: [{ name: 'A001', path: w.card, counter: '001' }], destinations: w.drives.map(p => ({ name: path.basename(p), path: p })),
  options: Object.assign({ mode: 'pro', proAlgo: 'xxh64', proDoubleRead: false, folderTemplate: '{cardname}', skipKeys: [], writeSentinel: false, writeChecksum: true, cksumList: true, cksumMhl: false, ascMhl: true, fileFilter: null }, o) });
// before(to), after(to): around the moment a copied file gets its name.
async function during(before, after, fn) {
  fs.renameSync = (a, b) => { const part = String(a).endsWith('.ingesto-part'); if (part && before) before(String(b)); realRename(a, b); if (part && after) after(String(b)); };
  try { return await fn(); } finally { fs.renameSync = realRename; nocache.purgeFileCache = realPurge; }
}
const spoil = (f) => { const b = fs.readFileSync(f); b[7] ^= 255; fs.writeFileSync(f, b); };
const textOf = (html) => String(html).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

(async () => {
  console.log('\n1  one question about a card, asked twice at the same moment');
  {
    const w = place(CLIPS), [r] = await run(w, { cksumList: false }), count = () => P.cardVsProject([w.drives[0]], w.card, 4).then(x => x.totalIngested);
    eq(await count(), 6, 'asked alone: every clip is there already');
    const real = fs.promises.readdir;
    fs.promises.readdir = async function (p, ...a) { if (String(p) === w.card) await new Promise(res => setTimeout(res, 15)); return real.call(this, p, ...a); };
    try { eq(await Promise.all([count(), count(), count()]), [6, 6, 6], 'three at once, and the card takes a moment: the same answer three times'); } finally { fs.promises.readdir = real; }
    eq(await count(), 6, 'and afterwards it is asked anew');
    // Two rolls whose lists have one name: each question has its own answer.
    const a = path.join(w.W, 'a'), b = path.join(w.W, 'b'); fs.mkdirSync(a); fs.mkdirSync(b);
    fs.writeFileSync(path.join(w.card, 'X.xxh'), 'of the card'); fs.writeFileSync(path.join(a, 'X.xxh'), 'of the card'); fs.writeFileSync(path.join(b, 'X.xxh'), 'of another');
    eq(await Promise.all([a, b, a, b].map(d => M.cameWithCard(w.card, d, 'X.xxh'))), [true, false, true, false], 'two rolls with a list of the same name, at once: each its own answer');
    ok(r.success, 'the roll itself was good');
  }
  {
    // The project is picked twice in a row: only the newer reading asks the card.
    const gate = held(); let slow = false, asked = 0;
    const page = await withSetup({ api: { projectState: async () => { if (slow) await gate.p; return PROJECT; }, projectCardCheck: async () => { asked++; return { perDay: {}, skipKeysByDay: {}, totalIngested: 0 }; } } });
    await page.settle(50); asked = 0; slow = true;
    page.get('loadProject')(false); page.get('loadProject')(false); await page.settle(20); gate.release(); await page.settle(100);
    eq(asked, 1, 'a reading that is out of date does not ask the card');
  }

  console.log('\n2  a drive that is unplugged during the copy');
  {
    const w = place(CLIPS), away = path.join(w.W, 'away');
    const R = await during((to) => { if (to.startsWith(w.drives[0]) && /C0005/.test(to)) { realRename(w.drives[0], away); throw Object.assign(new Error('ENXIO: no such device or address, rename'), { code: 'ENXIO' }); } }, null, () => run(w));
    const there = fs.readdirSync(path.join(away, 'A001/CLIP')).filter(f => /\.MOV$/.test(f)).sort();
    ok(there.length === 4 && there.every(f => fs.readFileSync(path.join(away, 'A001/CLIP', f)).equals(CLIPS['CLIP/' + f])), 'the four clips copied before are on it, as on the card');
    ok(!R[0].success && R[0].failedFiles.length === 6, 'the result is a failed one, for every clip');
    eq(R[0].errorList.filter(e => e.notQuarantined || /Delete it by hand/.test(e.error)).length, 0, 'nobody is told to delete a copy by hand');
    ok(R[1].success, 'the other drive is good');
  }
  {
    const w = place(CLIPS, ['RAID']);
    fs.renameSync = (a, b) => { if (/\.ingesto-failed/.test(String(b))) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' }); realRename(a, b); if (/C0002\.MOV$/.test(String(b))) spoil(b); };
    let R; try { R = await run(w); } finally { fs.renameSync = realRename; }
    eq(R[0].errorList.filter(e => e.notQuarantined).map(e => e.file), ['CLIP/C0002.MOV'], 'a bad copy that is there and cannot be set aside is still named');
  }

  console.log('\n3  "fully verified" and the memory of the computer');
  {
    const DOUBLE = { proDoubleRead: true }, SAFE = /All files are still fully verified/, line = (R) => (R.flatMap(r => r.errorList).find(e => e.file === '(card double-check)') || { error: '' }).error;
    // The card cannot be taken out of the memory in its second read.
    const second = (w) => { const seen = new Set(); nocache.purgeFileCache = (f) => { if (!String(f).startsWith(w.card)) return realPurge(f); if (!seen.has(f)) { seen.add(f); return true; } return false; }; };
    let w = place(CLIPS), R = await during(null, (to) => { if (to.startsWith(w.drives[0]) && /C0002/.test(to)) spoil(to); }, () => { second(w); return run(w, DOUBLE); });
    ok(!R[0].success && /answered from its memory\.$/.test(line(R)) && !SAFE.test(line(R)), 'a clip failed: the line ends after the memory');
    w = place(CLIPS); R = await during(null, null, () => { second(w); return run(w, DOUBLE); });
    ok(R.every(r => r.success) && SAFE.test(line(R)), 'a good roll keeps the whole sentence');
    // A card pulled during the copy.
    w = place(CLIPS); let out = false;
    nocache.purgeFileCache = (f) => (out && String(f).startsWith(w.card) ? false : true);
    R = await during(null, (to) => { if (!out && /C0003/.test(to)) { out = true; realRename(w.card, w.card + '-away'); } }, () => run(w, DOUBLE));
    ok(R.every(r => !r.success) && !R.some(r => r.errorList.some(e => /in its memory|from its memory/.test(e.error))), 'a card that was pulled: no word about the memory of the computer');
  }

  console.log('\n4  a stopped roll');
  {
    const w = place(CLIPS); let k = 0;
    const R = await during(null, () => { if (++k === 4) ctl.cancelCopy = true; }, () => run(w));
    const got = R.map(r => r.copiedFiles), size = (c) => Object.values(CLIPS).slice(0, c).reduce((a, b) => a + b.length, 0);
    ok(R.every(r => r.canceled) && got[0] === got[1] && got[0] > 0 && got[0] < 6, 'stopped after ' + got.join(' and ') + ' of 6 clips');
    const rec = UR.buildRecords(R, { roll: 'A001', source: { path: w.card, name: 'CARD' }, dests: w.drives.map(p => ({ path: p, name: '' })) }).newRecs[0];
    eq([rec.files, rec.bytes], [got[0], size(got[0])], 'history and Day report: the files of one drive, not of both together');
    const one = R.map((r, i) => (i ? Object.assign({}, r, { copiedFiles: 1, fileList: (r.fileList || []).slice(0, 1) }) : r));
    eq(UR.buildRecords(one, { roll: 'A001', source: { path: w.card, name: 'CARD' }, dests: w.drives.map(p => ({ path: p, name: '' })) }).newRecs[0].files, 1, 'two drives with different numbers: the smallest');
    const doc = (x, v) => textOf(report.rollReportHtml({ project: 'P', roll: 'A001', results: x, destinations: [{ role: 'Main' }, { role: 'Backup' }], verdict: v, startedAt: 1, endedAt: 5000 }));
    const t = doc(R, { kind: 'cancelled', title: 'Stopped' }), many = got[0] + ' of 6 files';
    ok(t.includes('Do not format this card. The roll is incomplete.'), 'the roll report says not to format the card');
    ok(t.split('Stopped, ' + many).length === 3 && t.includes('Files ' + many) && t.includes(many + ' were copied to every drive before the stop.') && !/\D6 files|clips/.test(t.replace(/of 6 files/g, '')), 'and "' + many + '" for each drive, nowhere the files of the whole card as those of the roll');
    const g = place(CLIPS), good = doc(await run(g), { kind: 'verified', title: 'Verified' });
    ok(good.includes('Files 6 files') && !/incomplete| of 6 files/.test(good) && good.includes("The list with every file's size"), 'a whole roll reads as before');
  }

  {
    // Stopped in the middle of a clip, resumed and stopped again before the clips of the first time.
    const files = Object.fromEntries([1, 2, 3, 4, 5, 6].map(i => ['CLIP/C000' + i + '.MOV', Buffer.alloc(i === 4 || i === 2 ? 60e6 + i : 40000 + i, 'clip ' + i)]));
    const w = place(files), go = (o, src) => call('start-copy', { sources: [Object.assign({ name: 'A001', path: w.card, counter: '001' }, src)], destinations: w.drives.map(p => ({ name: path.basename(p), path: p })),
      options: { mode: 'pro', proAlgo: 'xxh64', proDoubleRead: false, folderTemplate: '{cardname}', skipKeys: [], writeSentinel: false, writeChecksum: true, cksumList: false, cksumMhl: false, ascMhl: true, fileFilter: null, offload: { roll: 'A001' } } });
    // Stop is pressed as the reading of that clip begins.
    const stopAt = (name) => { nocache.purgeFileCache = (f) => { if (String(f) === path.join(w.card, 'CLIP', name)) setTimeout(() => { ctl.cancelCopy = true; }, 12); return realPurge(f); }; };
    const there = (r) => fs.readdirSync(path.join(r.destPath, 'CLIP')).filter(f => /\.MOV$/.test(f)).map(f => fs.statSync(path.join(r.destPath, 'CLIP', f)).size);
    const said = (R, what) => { const on = there(R[0]), rec = UR.buildRecords(R, { roll: 'A001', source: { path: w.card, name: 'CARD' }, dests: w.drives.map(p => ({ path: p, name: '' })) }).newRecs[0];
      const t = textOf(report.rollReportHtml({ project: 'P', roll: 'A001', results: R, destinations: [{ role: 'Main' }, { role: 'Backup' }], verdict: { kind: 'cancelled', title: 'Stopped' } }));
      eq([on.length, rec.files, rec.bytes, t.split('Stopped, 3 of 6 files').length - 1], [3, 3, on.reduce((a, b) => a + b, 0), 2], what); };
    let R; try { stopAt('C0004.MOV'); R = await go(); said(R, 'stopped inside a large clip: its bytes are not counted'); stopAt('C0002.MOV'); R = await go({}, { resume: { relFolder: R[0].relFolder } }); } finally { nocache.purgeFileCache = realPurge; }
    ok(R[0].canceled && R[0].copiedFiles < 3, 'resumed, and stopped again at the second clip'); said(R, 'the files of the first time are still counted');
    ok(!/on average/.test(textOf(report.rollReportHtml({ project: 'P', roll: 'A001', results: R, destinations: [{ role: 'Main' }], verdict: { kind: 'cancelled', title: 'Stopped' }, startedAt: 1, endedAt: 5000 }))), 'and no average speed: the size is of both runs, the time of the last one');
  }
  {
    // A copy of the first time went bad while the roll waited. Stop, right after the Resume has set it aside.
    const w = place(CLIPS), go = (src) => call('start-copy', { sources: [Object.assign({ name: 'A001', path: w.card, counter: '001' }, src)], destinations: w.drives.map(p => ({ name: path.basename(p), path: p })),
      options: { mode: 'pro', proAlgo: 'xxh64', proDoubleRead: false, folderTemplate: '{cardname}', skipKeys: [], writeSentinel: false, writeChecksum: true, cksumList: false, cksumMhl: false, ascMhl: true, fileFilter: null, offload: { roll: 'A001' } } });
    let R; nocache.purgeFileCache = (f) => { if (String(f) === path.join(w.card, 'CLIP/C0005.MOV')) ctl.cancelCopy = true; return realPurge(f); };
    try { R = await go(); } finally { nocache.purgeFileCache = realPurge; }
    const bad = path.join(R[0].destPath, 'CLIP/C0002.MOV'), st = fs.statSync(bad); spoil(bad); fs.utimesSync(bad, st.atime, st.mtime);
    fs.renameSync = (a, b) => { realRename(a, b); if (/\.ingesto-failed$/.test(String(b))) ctl.cancelCopy = true; };
    try { R = await go({ resume: { relFolder: R[0].relFolder } }); } finally { fs.renameSync = realRename; }
    ok(R[0].canceled && fs.existsSync(bad + '.ingesto-failed') && !fs.existsSync(bad), 'a bad copy was set aside, then Stop');
    eq([R[0].onDrive.files, R[0].onDrive.bytes], [5, Object.values(CLIPS).reduce((a, b) => a + b.length, 0) - CLIPS['CLIP/C0002.MOV'].length], 'it is not counted among those that are whole');
  }
  {
    // The full window: Main took three of the six files, Stop while the other drive is read back.
    const w = place(CLIPS); let R;
    fs.renameSync = (a, b) => { if (String(a).endsWith('.ingesto-part') && String(b).startsWith(w.drives[0]) && /C000[456]/.test(String(b))) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); realRename(a, b); };
    nocache.purgeFileCache = (f) => { if (String(f).startsWith(w.drives[1]) && /C0002/.test(String(f))) ctl.cancelCopy = true; return realPurge(f); };
    try { R = await run(w); } finally { fs.renameSync = realRename; nocache.purgeFileCache = realPurge; }
    const rec = UR.buildRecords(R, { roll: 'A001', source: { path: w.card, name: 'CARD' }, dests: w.drives.map(p => ({ path: p, name: '' })) }).newRecs[0];
    eq([rec.files, rec.bytes], [3, [1, 2, 3].reduce((a, i) => a + CLIPS['CLIP/C000' + i + '.MOV'].length, 0)], 'the full window: three files and their bytes, not those of the whole card');
  }

  console.log('\n5  Resume with a failed roll before it');
  {
    const page = await PP.load({}), note = page.get('resumeNote');
    const bad = [{ success: false, errors: 1, failedFiles: ['T.WAV'], errorList: [{ file: 'T.WAV', error: 'EIO', phase: 'copy' }] }], odd = [{ success: false, errors: 1, errorList: [{ file: 'A\\B', error: 'not copied', phase: 'copy', notTaken: true }] }];
    const dn = (kinds, outcome) => ({ multi: true, resume: { from: kinds.length - 1, payload: {} }, summary: { rows: kinds.map((kind, i) => ({ roll: 'S00' + (i + 1), kind })) }, run: { outcome } });
    eq(note(dn(['verified', 'failed', 'none'], { 1: bad }), true), 'Resume copies the rolls that were not started or not finished. S002 has to be offloaded again.', 'one failed');
    eq(note(dn(['failed', 'failed', 'cancelled'], { 0: bad, 1: bad }), true), 'Resume copies the rolls that were not started or not finished. S001 and S002 have to be offloaded again.', 'two failed');
    eq(note(dn(['verified', 'failed', 'none'], { 1: bad }), false), 'Put the card back to resume. Offered here until you press Done. S002 has to be offloaded again.', 'the card is out');
    { const d = dn(['failed', 'refused', 'cancelled', 'none'], { 0: bad }); d.resume.from = 2; eq(note(d, true), 'Resume copies S003 and S004. S001 and S002 have to be offloaded again.', 'one failed and one refused before the stopped one');
      const e = dn(['verified', 'refused'], {}); eq(note(e, true), 'Resume copies the rest. It is offered here until you press Done.', 'a refused roll that Resume starts with is not named'); }
    eq(note(dn(['verified', 'none'], {}), true), 'Resume copies the rest. It is offered here until you press Done.', 'none failed: as before');
    eq(note(dn(['failed', 'none'], { 0: odd }), true), 'Resume copies the rest. It is offered here until you press Done.', 'only entries failed that are refused on every try: offloading again would not bring them');
  }

  console.log('\n6  a roll without its checksum file, in the history of the full window');
  {
    const els = {}, c = vm.createContext({ S: { dests: [], historyView: 'computer', historyLocal: true, historyHidden: [] }, _sessOpen: new Set(), Date, Number, mdToHtml: x => x, document: { getElementById: (id) => (els[id] = els[id] || { innerHTML: '', textContent: '', querySelector: () => null, querySelectorAll: () => [] }) } });
    vm.runInContext(['fmtSize', 'fmtSpd', 'esc', 'fmtReportDur', 'historyKey', 'historyViewNow', 'historyShownRec', 'historyNoList', 'localHistoryRows', 'sessDetails', 'fmtDay', 'sessKind', 'renderSessionLog'].map(f => SRC.extractFn(SRC.RENDERER, f)).join('\n'), c);
    const SAID = 'The checksum file (ASC MHL) could not be written on Main.';
    const row = (o) => { c.renderSessionLog(c.localHistoryRows([{ ts: 1, dests: [{ path: '/Volumes/RAID/P', name: 'P', present: true }], rec: Object.assign({ n: 'A001', card: 'A001', files: 2, bytes: 5, modeClass: 'm-pro', rclass: 'r-ok', result: 'OK', errs: [] }, o) }]));
      const h = els['sess-list'].innerHTML; row.speed = (/>COPY SPEED<\/div><div class="sd-v">([^<]*)/.exec(h) || [])[1]; return [/data-kind="([^"]*)"/.exec(h)[1], (/>RESULT<\/div><div class="sd-v">([^<]*)/.exec(h) || ['', ''])[1]]; };
    eq(row({ offload: { listsMissing: SAID } }), ['partial', SAID], 'yellow, and the opened line has the sentence of the panel');
    eq(row({ errs: [{ file: '(checksum list)', phase: 'sidecar', error: 'could not be written to destination' }] }), ['partial', 'Not every checksum file could be written.'], 'an ingest of the full window too');
    row({ bytes: 5e6, copyMs: 1000 }); const fast = row.speed; row({ bytes: 5e6, copyMs: 1000, result: 'canceled', rclass: 'r-err' }); ok(/MB\/s/.test(fast) && row.speed === '-', 'a stopped roll has no copy speed: ' + fast + ', ' + row.speed);
    eq(row({ offload: {} }), ['verified', ''], 'a good roll is green, as before');
    eq(row({ rclass: 'r-err', result: '1 error', offload: { listsMissing: SAID } }), ['failed', '1 error'], 'a failed one stays failed');
    eq(row({ modeClass: 'm-fast', errs: [{ phase: 'warning' }] }), ['copied', ''], 'a copy that nothing read back stays "copied", and a warning is no list');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  H.cleanup();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
