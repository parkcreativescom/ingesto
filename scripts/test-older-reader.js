#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// What an independent reading of the code found, one part for each:
//   1  a roll counts as offloaded by a list this app made for it, never by the history its
//      card brought, and not while it is unfinished; ordinary rolls count as before. What a
//      card brought is noted in the project (projects.js rememberBrought)
//   2  the capital sharp s and the Greek letters with two accents: two names, two files
//   3  full window: a re-copy is not green while another card of the run is not complete, or
//      a file or a list of this one is open since the first run
//      A re-copy takes nothing from another card at the same place (engine.js notSameCard)
//   4  "Copy only": no manifest and no checksums of the card in report and CSV
//   5  a dotless i is a name of its own: the card is taken
//   6  a roll whose name ends in a sigma knows its own lists
//   7  a card that gives no answer about a list: the list is said to be missing
//   8  a made-up index or manifest does not hold the app
//   9  a folder with the name of a list is no list, and ours steps aside for it
//
//   node scripts/test-older-reader.js            ONLY=3 runs that part alone
//
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const H = require('./lib/harness');
const SRC = require('./lib/source');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const eq = (a, b, l) => { const x = JSON.stringify(a), y = JSON.stringify(b); ok(x === y, l + (x === y ? '' : ': ' + x + ' and not ' + y)); };
process.exitCode = 1;          // a test that ends before its last line has failed
const { call } = H.loadMain({ version: 'test-older' });
const M = require('../src/main/manifests'), P = require('../src/main/projects'), F = require('../src/main/offload-finish'), RP = require('../src/main/offload-report');
const { nameKey } = require('../src/main/util');
setInterval(() => {}, 1000).unref();

let n = 0;
const CLIPS = { 'DCIM/A.MOV': 100000, 'DCIM/B.MOV': 90000, 'DCIM/B.XML': 'xml' };
function place(files, name) {
  const W = H.fresh('case-' + (++n)), at = (...p) => path.join(W, ...p), card = at('from', name || 'R001');
  for (const d of ['drive', 'backup']) fs.mkdirSync(at(d));
  fs.mkdirSync(card, { recursive: true }); H.card(card, files || CLIPS);
  return { at, card, name: name || 'R001', drive: at('drive'), backup: at('backup') };
}
const NONE = { cksumList: false, cksumMhl: false, ascMhl: false };
const run = (w, o, dests, src) => call('start-copy', { sources: [Object.assign({ name: w.name, path: w.card, counter: '001' }, src)], destinations: (dests || [w.drive]).map(p => ({ name: path.basename(p), path: p })),
  options: Object.assign({ mode: 'pro', proAlgo: 'xxh64', proDoubleRead: false, folderTemplate: '{cardname}', skipKeys: [], writeSentinel: false, writeChecksum: true, cksumList: true, cksumMhl: true, ascMhl: true, fileFilter: null }, o) });
const again = (w, r, o) => call('recopy-failed', Object.assign({ sourcePath: w.card, sourceName: w.name, destPath: r.destPath, destName: 'drive', destIndex: 0, mode: r.mode, proAlgo: r.proAlgo, files: r.failedFiles, destRelMap: r.failedMap, quarantined: r.quarantinedPaths, sameCard: r.sameCard }, o));
const realRename = fs.renameSync;
// after(to) is called as soon as a copied file has its name.
async function during(after, fn) { fs.renameSync = (a, b) => { realRename(a, b); if (String(a).endsWith('.ingesto-part')) after(String(b)); }; try { return await fn(); } finally { fs.renameSync = realRename; } }
const flip = (f) => { const st = fs.statSync(f), b = fs.readFileSync(f); b[5000 % b.length] ^= 255; fs.writeFileSync(f, b); fs.utimesSync(f, st.atime, st.mtime); };
const tree = (d) => { const o = []; (function walk(x) { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const p = path.join(x, e.name); if (e.isDirectory()) walk(p); else o.push(path.relative(d, p)); } })(d); return o.sort(); };
const read = (...p) => { try { return fs.readFileSync(path.join(...p), 'utf8'); } catch (_) { return null; } };
const counts = async (w, dirs) => (await P.cardVsProject(dirs || [w.drive], w.card, 4)).totalIngested;
// The next card is what this offload delivered, made `ago` seconds ago.
function deliver(r, ago) {
  const w = place({}), old = new Date(Date.now() - (ago || 0) * 1000);
  fs.rmSync(w.card, { recursive: true }); fs.cpSync(r.destPath, w.card, { recursive: true, preserveTimestamps: true });
  if (ago) for (const f of tree(w.card)) if (!f.startsWith('DCIM')) fs.utimesSync(path.join(w.card, f), old, old);
  return w;
}
// A folder of a drive that is a project: it has the app's file.
const NOTES = '.offload.json', project = (...dirs) => { for (const d of dirs) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, NOTES), '{"cameras":{"Sony FX3":"A"},"own":"kept"}'); } return dirs[0]; };
const notes = (d) => JSON.parse(read(d, NOTES) || '{}').brought || [];
const verify = async (p) => { const v = await call('verify-folder', p); return { ok: v.ok, list: v.manifestFile, all: v.matched === v.total, corrupted: v.corrupted, missing: v.missing, extra: v.extra }; };

const parts = {
  async 1() {
    console.log('\n1  which rolls count as offloaded');
    const levels = [['PRO, all lists', {}], ['PRO without the checksum list', { cksumList: false, cksumMhl: false }], ['PRO xxHash128, card read twice', { proAlgo: 'xxh128', proDoubleRead: true }], ['PRO MD5', { proAlgo: 'md5' }], ['SECURE', { mode: 'slow', cksumMhl: false }]];
    for (const [label, o] of levels) { const w = place(); await run(w, o, [w.drive, w.backup]); eq(await counts(w, [w.drive, w.backup]), 2, 'an ordinary roll counts: ' + label); }
    for (const [label, o] of [['SIZE CHECK', { mode: 'normal' }], ['FAST', { mode: 'fast' }]]) { const w = place(); await run(w, o); eq(await counts(w), 0, 'and does not, as before: ' + label); }
    {
      const w = place();
      await run(w, { folderTemplate: '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}', cksumList: false, cksumMhl: false, offloadUi: true }, null, { shootDate: '20260115', dayNo: 1, camLetter: 'A', rollNo: 1 });
      const v = await P.cardVsProject([w.drive], w.card, 4);
      eq([v.totalIngested, Object.values(v.perDay)[0].rolls], [2, [{ roll: 'A001', dayFolder: '20260115_Day01' }]], 'with the folders of the panel');
    }
    {
      const w = place(), [r] = await during(to => { if (/B\.MOV$/.test(to)) flip(to); }, () => run(w));
      eq([r.success, await counts(w)], [false, 1], 'a clip failed: the other one counts');
      eq([(await again(w, r)).success, await counts(w)], [true, 2], 'copied again: both');
      // An earlier version made it, a month ago, and somebody has given the folder another name.
      const old = new Date(Date.now() - 30 * 864e5), to = path.join(w.drive, 'R001 night');
      fs.renameSync(r.destPath, to);
      for (const f of tree(to)) if (!f.startsWith('DCIM')) fs.utimesSync(path.join(to, f), old, old);
      fs.utimesSync(to, old, old);
      eq(await counts(w), 2, 'a month old, and with another name');
      if (process.platform === 'darwin') { const c = w.at('cloned'); execFileSync('/usr/bin/ditto', [w.drive, c]); eq(await counts(w, [c]), 2, 'the project copied on to another drive'); }
    }
    {
      const w = place(); let k = 0;
      const [r] = await during(() => { if (++k === 2) call('cancel-copy'); }, () => run(w));
      const marked = fs.existsSync(path.join(r.destPath, '.ingesto-resume.json')), before = await counts(w);
      const [q] = await run(w, {}, null, { resume: { relFolder: r.relFolder } });
      eq([r.canceled, marked, before, q.success, await counts(w)], [true, true, 0, true, 2], 'stopped: does not count; resumed: counts');
    }
    // A delivered roll is the card.
    const made = place(), [first] = await run(made);
    for (const [label, ago] of [['', 0], [', delivered an hour ago', 3600]]) {
      const w = deliver(first, ago); project(w.drive); const [r] = await during(to => { if (/A\.MOV$/.test(to)) flip(to); }, () => run(w, { mode: 'fast', ...NONE }));
      eq([r.success, await counts(w)], [true, 0], 'a delivered roll, "Copy only", a byte wrong: does not count' + label);
      if (ago) eq(await counts(made, [w.drive]), 0, 'nor for the camera card it was made from, which has no history itself');
    }
    {
      const w = deliver(first); await run(w); eq(await counts(w), 2, 'a delivered roll at a level that verifies counts by our generation');
      const x = deliver(first); await run(x, { ascMhl: false, cksumMhl: false }); eq(await counts(x), 2, 'and by our checksum list, when no ASC MHL was asked for');
      const y = deliver(first), [r] = await during(to => { if (/A\.MOV$/.test(to)) flip(to); }, () => run(y));
      eq([r.failedFiles, await counts(y)], [['DCIM/A.MOV'], 1], 'a clip that failed there does not count, though the history of the card names it');
    }
    {
      const w = deliver(first), all = tree(w.card).length; let k = 0;
      const [r] = await during(() => { if (++k === all - 1) call('cancel-copy'); }, () => run(w));
      eq([r.canceled, fs.existsSync(path.join(r.destPath, 'ascmhl')), await counts(w)], [true, true, 0], 'stopped before anything was read back: does not count');
      // The marker alone decides as well, whatever lists are there.
      const o = place(), [q] = await run(o); fs.writeFileSync(path.join(q.destPath, '.ingesto-resume.json'), '{}');
      eq(await counts(o), 0, 'a roll with the marker of an unfinished copy does not count');
    }
    const COPY = { mode: 'fast', ...NONE }, bad = (w, fn) => during(to => { if (/A\.MOV$/.test(to)) flip(to); }, fn);
    {
      // A drive that holds the delivered roll in a folder, with a list of its own beside it.
      const w = place({}); fs.rmSync(w.card, { recursive: true }); fs.mkdirSync(w.card); fs.cpSync(first.destPath, path.join(w.card, 'R001'), { recursive: true, preserveTimestamps: true });
      project(w.drive, w.backup);
      const [r] = await bad(w, () => run(w, { ...COPY, folderTemplate: 'Day/SHUTTLE' }, [w.drive, w.backup])), seen = { ...made, drive: w.drive };
      eq([r.success, fs.existsSync(path.join(w.drive, 'Day/SHUTTLE/R001/ascmhl')), await counts(seen), await counts(made, [w.backup])], [true, true, 0, 0], 'a drive with a delivered roll in a folder, "Copy only": does not count, on either drive');
      const [note] = notes(w.drive), gen = tree(first.destPath).find(f => /^ascmhl\/.*\.mhl$/.test(f));
      eq([note.folder, note.lists.sort(), notes(w.backup).length], ['Day/SHUTTLE', ['R001/R001.mhl', 'R001/R001.xxh', 'R001/' + gen], 1], 'noted on both drives, with the paths of the lists');
      eq([JSON.parse(read(w.drive, NOTES)).cameras, JSON.parse(read(w.drive, NOTES)).own], [{ 'Sony FX3': 'A' }, 'kept'], 'what else is in the file stays');
      P.rememberCamera(w.drive, 'ARRI', 'B'); await P.rememberDamage(w.drive, { roll: 'X', dayFolder: '', answered: [], whole: [], entries: [{ path: 'Q', size: 1, mtime: 1 }] });
      eq(notes(w.drive).length, 1, 'and the note, when a camera or a damaged file is written after it');
      fs.renameSync(path.join(w.drive, 'Day/SHUTTLE'), path.join(w.drive, 'Day/other name')); eq(await counts(seen), 0, 'nor with another name');
      const d = w.at('cpR'); execFileSync('/bin/cp', ['-R', w.drive, d]); eq(await counts(made, [d]), 0, 'nor copied on without its dates');
      const zero = new Date(0); fs.utimesSync(path.join(w.drive, 'Day/other name/R001'), zero, zero); eq(await counts(seen), 0, 'nor on a drive that knows no birth time');
    }
    {
      const w = deliver(first); project(w.drive); await bad(w, () => run(w, COPY));
      fs.renameSync(path.join(w.drive, 'R001'), path.join(w.drive, 'R001 b')); const seen = { ...made, drive: w.drive };
      eq(await counts(seen), 0, 'a noted roll with another name does not count');
      // Another roll takes the folder of the note.
      await new Promise(r => setTimeout(r, 1100));   // the name of a manifest has the second in it
      const o = place(null, 'R001'); await run(o, {}, [w.drive]); eq([await counts({ ...o, drive: w.drive }), notes(w.drive).length], [2, 1], 'an ordinary roll in the folder of the note counts; its card brings nothing and changes nothing');
      fs.rmSync(path.join(w.drive, 'R001'), { recursive: true }); await bad(w, () => run(w, COPY)); eq([await counts(seen), notes(w.drive).length], [0, 1], 'the same card into the same folder again: one note');
    }
    {
      // The project's own roll comes back as a card: that roll goes on counting.
      const p = place(); project(p.drive); const [own] = await run(p); eq(fs.readFileSync(path.join(p.drive, NOTES), 'utf8'), '{"cameras":{"Sony FX3":"A"},"own":"kept"}', 'a card without lists writes no note');
      const back = deliver(own); await bad(back, () => run(back, { ...COPY, folderTemplate: 'R002' }, [p.drive]));
      const v = await P.cardVsProject([p.drive], p.card, 4); eq([v.totalIngested, Object.values(v.perDay)[0].rolls.map(r => r.roll)], [2, ['R001']], 'its own roll delivered and copied back unread: the first one counts, the second not');
      fs.renameSync(path.join(p.drive, 'R002'), p.at('away')); eq(await counts(p), 2, 'the second deleted: the first still counts');
      fs.renameSync(p.at('away'), path.join(p.drive, 'R002')); fs.renameSync(path.join(p.drive, 'R001'), p.at('gone')); eq(await counts(p), 0, 'and the second alone does not');
      fs.renameSync(path.join(p.drive, 'R002'), path.join(p.drive, 'R001')); eq(await counts(p), 0, 'nor when it gets the name its checksum list has');
    }
    {
      const w = deliver(first); project(w.drive); await run(w); eq(await counts({ ...made, drive: w.drive }), 2, 'at a level that verifies our own generation is not in the note, and counts');
      const x = deliver(first); project(x.drive); await bad(x, () => run(x)); eq(await counts({ ...made, drive: x.drive }), 1, 'and a clip that failed there does not');
      const y = deliver(first); project(y.drive); await run(y, { ascMhl: false, cksumMhl: false }); eq(await counts({ ...made, drive: y.drive }), 2, 'nor is our checksum list beside the one of the card');
    }
    {
      const w = deliver(first), seen = { ...made, drive: w.drive }; project(w.drive); let k = 0;
      const [r] = await during(() => { if (++k === 1) call('cancel-copy'); }, () => run(w, COPY));
      eq([r.canceled, notes(w.drive).length], [true, 1], 'stopped after the first file: noted already');
      const [q] = await bad(w, () => run(w, COPY, null, { resume: { relFolder: r.relFolder } }));
      eq([q.success, notes(w.drive).length, await counts(seen)], [true, 1, 0], 'resumed: one note, does not count');
      // Without a note: the marker of a stopped copy speaks for what lies in its folders too.
      const s = place({}); fs.rmSync(s.card, { recursive: true }); fs.mkdirSync(s.card); fs.cpSync(first.destPath, path.join(s.card, 'R001'), { recursive: true, preserveTimestamps: true });
      const all = tree(s.card).length; let m = 0; await during(() => { if (++m === all) call('cancel-copy'); }, () => run(s, { ...COPY, folderTemplate: 'SHUTTLE' }));
      eq([fs.existsSync(path.join(s.drive, 'SHUTTLE/.ingesto-resume.json')), fs.existsSync(path.join(s.drive, 'SHUTTLE/R001/ascmhl')), await counts({ ...made, drive: s.drive })], [true, true, 0], 'a stopped copy of a drive with a delivered roll in a folder does not count, without a note either');
    }
    {
      const w = deliver(first); await run(w, COPY); ok(!fs.existsSync(path.join(w.drive, NOTES)), 'the full window into a folder that is no project makes no new file');
      const p = deliver(first); await run(p, { ...COPY, offload: { project: 'x' } }); eq(notes(p.drive).length, 1, 'the panel does');
      const x = deliver(first); fs.writeFileSync(path.join(x.drive, NOTES), 'not json'); const [r] = await run(x, COPY); eq([r.success, read(x.drive, NOTES), await counts(x)], [true, 'not json', 0], 'a file that cannot be read is left alone, the copy goes on, and the card in the reader tells');
      const said = (q) => (q.notes || []).filter(o => o.code === 'OF-5').length, y = deliver(first); project(y.drive); const [q] = await run(y, COPY);
      eq([said(r), said(q), q.success], [1, 0, true], 'and it is said once with the result; not when the note is written');
    }
    if (process.platform === 'darwin') {
      const w = place(), proj = project(path.join(w.drive, 'P')), [r] = await run(w, {}, [proj]), old = new Date(Date.now() - 30 * 864e5);
      for (const f of tree(r.destPath)) if (!f.startsWith('DCIM')) fs.utimesSync(path.join(r.destPath, f), old, old);
      fs.utimesSync(r.destPath, old, old); fs.writeFileSync(path.join(r.destPath, '.DS_Store'), 'x');
      const got = [];
      for (const [c, a] of [['/usr/bin/ditto', (d) => [proj, d]], ['/bin/cp', (d) => ['-Rp', proj, d]], ['/usr/bin/rsync', (d) => ['-a', proj + '/', d]]]) { const d = w.at('to-' + path.basename(c)); execFileSync(c, a(d)); got.push(await counts(w, [d])); }
      eq(got, [2, 2, 2], 'a verified roll the Finder has been in, copied on with ditto, cp -Rp, rsync -a: counts');
    }
    {
      const w = place(), many = Array.from({ length: 2500 }, (_, i) => 'R' + i + '/ascmhl/0001_R' + i + '_2026-01-01_000000Z.mhl'); project(w.drive);
      await P.rememberBrought(path.join(w.drive, 'BIG'), many); const [b] = notes(w.drive); eq([b.lists.length, b.more], [2000, true], 'more than 2000 lists: a flag in place of the rest');
      let e = []; for (let i = 0; i < 12 && !e.length; i++) e = await P.rememberBrought(path.join(w.drive, 'BIG' + i), many.map(x => x.replace('0001_', '000' + (i % 9) + '_' + i)));
      eq([e.length, fs.statSync(path.join(w.drive, NOTES)).size < 700000], [0, true], 'the notes do not grow without end: those of rolls that are gone make room');
      // Rolls that are all there: nothing makes room. The short note still holds back every history.
      const z = deliver(first); project(z.drive); let bad2 = [];
      for (let i = 0; i < 14; i++) { fs.mkdirSync(path.join(z.drive, 'BIG' + i)); bad2 = bad2.concat(await P.rememberBrought(path.join(z.drive, 'BIG' + i), many.map(x => 'long/'.repeat(6) + x.replace('0001_', '0001_' + i + '_')))); }
      bad2 = bad2.concat(await P.rememberBrought(path.join(z.drive, 'R001'), tree(z.card).concat(many.map(x => 'long/'.repeat(6) + x))));
      await bad(z, () => run(z, COPY)); const last = notes(z.drive).pop();
      eq([bad2, last.folder, last.more, last.lists.length > 0 && last.lists.every(l => !l.startsWith('long/')), await counts({ ...made, drive: z.drive })], [[], 'R001', true, true, 0], 'no room left: a short note with the lists at the root, and the copy does not count');
      const before = notes(z.drive).length; await run(z, COPY); eq(notes(z.drive).filter(x => x.folder === 'R001').length + before, 1 + before, 'the same card again: no second short note');
    }
    {
      // So many checksum lists at the root that the names are cut: the generation there is named all the same.
      const md5 = (k) => Array.from({ length: k }, (_, i) => 'A' + String(i).padStart(4, '0') + '.MOV.md5'), gen = tree(first.destPath).find(f => /^ascmhl\/.*\.mhl$/.test(f));
      for (const [k, full, cut] of [[190, true, false], [201, true, true], [1990, false, false], [2001, false, true]]) {
        // Copied unread first and noted by hand, so that only the names are many, not the files.
        const w = deliver(first), roll = path.join(w.drive, 'R001'), rels = md5(k).concat(tree(w.card)); await bad(w, () => run(w, COPY)); project(w.drive);
        if (full) { const long = 'long/'.repeat(12); fs.writeFileSync(path.join(w.drive, NOTES), JSON.stringify({ brought: Array.from({ length: 50 }, (_, i) => { fs.mkdirSync(path.join(w.drive, 'F' + i)); return { folder: 'F' + i, lists: Array.from({ length: 100 }, (_, j) => long + 'F' + i + '/ascmhl/' + j + '.mhl') }; }) })); }
        const e = await P.rememberBrought(roll, rels), note = notes(w.drive).pop(), len = notes(w.drive).length; await P.rememberBrought(roll, rels);
        eq([e, note.lists[0], !!note.more, !!note.cut, note.lists.length, notes(w.drive).length - len, await counts({ ...made, drive: w.drive })], [[], gen, full || k > 2000, cut, Math.min(full ? 200 : 2000, k + 3), 0, 0], k + ' checksum lists at the root' + (full ? ', no room in the notes' : '') + ': the generation is named first, one note, the copy does not count');
      }
      const w = place({}); project(w.drive); const many = Array.from({ length: 2001 }, (_, i) => 'ascmhl/' + i + '.mhl');
      eq([(await P.rememberBrought(path.join(w.drive, 'R001'), many)).length, notes(w.drive).length, (await P.rememberBrought(path.join(w.drive, 'R001'), many.slice(0, 2000))).length], [1, 0, 0], 'generations that do not all fit: an error, so that it is said');
    }
  },
  async 2() {
    console.log('\n2  two names the drive takes for one');
    const RE = { fileFilter: { extCat: { mov: 'VIDEO' }, copyEmpty: false, reorganize: true } };
    for (const mode of ['fast', 'slow']) {
      const w = place({ '100/STRA\u1E9EE.MOV': 'clip one', '101/STRASSE.MOV': 'clip two' }), [r] = await run(w, { ...RE, mode });
      eq([r.success, tree(r.destPath).filter(f => f.startsWith('VIDEO')).map(f => read(r.destPath, f)).sort()], [true, ['clip one', 'clip two']], 'capital sharp s and SS, Reorganize, ' + mode + ': both clips there');
    }
    // Against the drive the test runs on, with every letter that has another case.
    const d = H.fresh('names'), cases = new Map(), wrong = [], RARE = 'q\u0277z q\u027Cz q\uAB4Bz q\uAB4Cz'.split(' ');   // new capitals APFS does not know yet
    if (fs.existsSync(path.join(path.dirname(d), 'NAMES'))) {
      for (let c = 0x80; c < 0x1F000; c++) {
        if (c >= 0xD800 && c < 0xF900) continue;
        const s = String.fromCodePoint(c), v = new Set([s.toUpperCase(), s.toLowerCase(), s.normalize('NFD'), s.toUpperCase().normalize('NFD'), s.toLowerCase().toUpperCase()]);
        v.delete(s); if (v.size) cases.set(s, v);
      }
      for (const [s, v] of cases) {
        const p = path.join(d, 'q' + s + 'z'); try { fs.writeFileSync(p, ''); } catch (_) { continue; }   // a letter this macOS does not know
        for (const x of v) { const same = fs.existsSync(path.join(d, 'q' + x + 'z')), key = nameKey('q' + s + 'z') === nameKey('q' + x + 'z'); if (same !== key && !(key && RARE.includes('q' + s + 'z'))) wrong.push((same ? 'one file, two keys: ' : 'two files, one key: ') + s + ' ' + x); }
        fs.unlinkSync(p);
      }
      eq([cases.size > 2000, wrong], [true, []], 'the key fits the drive for every letter that has another case or form');
    } else console.log('  --   this drive tells capitals apart (skipped)');
    ok(['Stra\u1E9Ee', '\u0390x', 'A\u0130\u0131\u03A3', '\u1FB3'].every(s => nameKey(nameKey(s)) === nameKey(s)), 'a key is its own key');
  },
  async 3() {
    console.log('\n3  the window of a re-copy, with another card in the run');
    let els = {}, eject = false;
    const textOf = (h) => String(h).replace(/<br>/g, ' / ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/[\s\u00a0]+/g, ' ').trim();
    const el = () => ({ className: '', style: {}, dataset: {}, innerHTML: '', textContent: '', querySelector: () => null, querySelectorAll: () => [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false } });
    const win = vm.createContext(Object.assign({}, require('../src/shared/modes'), { console, S: {}, document: { getElementById: (id) => els[id] || (els[id] = el()) }, window: { ingesto: { platform: 'darwin' } }, playIngestSound() {}, showToast() {}, redoDoubleRead() {}, revealAt() {}, reached: () => { eject = true; } }));
    vm.runInContext(['fmtSize', 'fmtSpd', 'fmtEta', 'esc', 'tr', 'plurClips', 'renderSummaryNotes', 'humanErrno', 'isUnlistedFolder', 'isSmbSignature', 'unlistedReason', 'buildFailureGroups', 'driveNameOf', 'failureVerdict', 'cardTrouble', 'openSet', 'beforeStart', 'showSummary'].map(x => SRC.extractFn(SRC.RENDERER, x)).join('\n')
      + '\n' + SRC.extractFn(SRC.RENDERER, 'setupEjectButtons').replace('const shown=[];', 'reached(); return;'), win);
    const plain = (v) => JSON.parse(JSON.stringify(v));
    const show = (w, R, retry, started) => {
      els = {}; eject = false; win.S.dests = [{ path: w.drive, name: 'MAIN' }, { path: w.backup, name: 'BACKUP' }]; win.S.sources = []; win.S.run = started ? { sources: started, dests: win.S.dests } : null;
      win.showSummary(plain(R), retry ? { retryOf: win.S._lastRun } : undefined);
      return { title: textOf(els['s-title'].innerHTML), lead: textOf(els['s-lead'].textContent), notes: textOf(els['s-notes'] ? els['s-notes'].innerHTML : ''), green: els['sum-ov'].dataset.kind === 'verified', eject, clears: win.S._clearSrcOnClose,
        // The best end of a re-copy: yellow, all of it copied, and the card is not cleared by that.
        done: els['sum-ov'].dataset.kind === 'partial' && / \/ THIS DOES NOT CLEAR THE CARDS?$/.test(textOf(els['s-title'].innerHTML)) && !eject && !win.S._clearSrcOnClose };
    };
    const O = { folderTemplate: '{counter}_{cardname}' }, isSpoilt = (w) => (to) => { if (to.startsWith(w.drive) && /B\.MOV$/.test(to)) flip(to); };
    const not = (v) => !v.green && !v.eject && !v.clears && !v.done;
    const A = place(null, 'A001'), B = place(null, 'B001'), refused = [Object.assign((await run(A, O), await run(A, O))[0], { sourceName: 'A001' })], bad = await during(isSpoilt(B), () => run(B, O)), mended = await again(B, bad[0]);
    ok(refused[0].refused && mended.success && not(show(B, refused.concat(bad))), 'A001 was refused, a clip of B001 failed');
    let v = show(B, [mended], true);
    ok(not(v), 'B001 copied again: not green, no EJECT, the source list stays');
    eq([v.title, v.lead], ['THE FILES WERE RE-COPIED / A001 IS NOT COMPLETE', 'Do not format A001. It was not part of this re-copy.'], 'and A001 is named');
    // A card without its list.
    const C = place(null, 'C001'), noList = await run(C, O); noList[0].sidecarFailed = ['checksum list'];
    show(B, noList.concat(bad)); v = show(B, [mended], true);
    ok(not(v) && /C001 IS NOT COMPLETE/.test(v.title), 'C001 lacks its list: the same');
    // A card that never reported back.
    show(B, bad, false, [{ path: B.card, name: 'B001' }, { path: '/none/D001', name: 'D001' }]); v = show(B, [mended], true);
    ok(not(v) && /D001 IS NOT COMPLETE/.test(v.title), 'D001 never reported back: the same');
    // Nothing is held back that is good.
    const fine = await run(place(null, 'E001'), O);
    show(B, fine.concat(bad)); v = show(B, [mended], true);
    eq([v.title, v.done], ['1 FILE RE-COPIED & VERIFIED / THIS DOES NOT CLEAR THE CARD', true], 'the other card is complete: nothing is open, and the card is not cleared');
    const empty = Object.assign(plain(fine[0]), { success: false, errors: 1, emptyReason: 'no-files', sourcePath: '/none/F001', sourceName: 'F001', copiedFiles: 0, totalFiles: 0 });
    show(B, [empty].concat(bad)); ok(show(B, [mended], true).done, 'an empty card beside it holds nothing back');
    // Two re-copies: the first mends one card, the second the other.
    const G = place(null, 'G001'), badG = await during(isSpoilt(G), () => run(G, O)), mendedG = await again(G, badG[0]);
    show(B, badG.concat(bad)); v = show(B, [mendedG, bad[0]], true); const w = show(B, [mended], true);
    eq([not(v), w.done], [true, true], 'mended one after the other: done once both are');
    // The re-copies as the window starts them: with all that is open.
    const remedy = async (after) => { const out = []; for (const g of plain(win.S._failedGroups)) out.push(await during(after || (() => {}), () => again({ card: g.sourcePath, name: g.sourceName }, { destPath: g.destPath, mode: g.mode, proAlgo: g._pro.algo, failedFiles: g.files, failedMap: g.destRelMap, quarantinedPaths: g.quarantined, sameCard: g.sameCard }, { proDoubleRead: g._pro.dbl }))); return out; };
    // A re-copy the window does not offer: the engine answers it all the same.
    const forced = async (K, R) => { const o = []; for (const r of R) o.push(await again(K, r)); return o; };
    const whole = (w, r) => tree(w.card).every(f => { const p = path.join(r.destPath, r.failedMap && r.failedMap[f] ? r.failedMap[f] : f); return fs.existsSync(p) && fs.readFileSync(p).equals(fs.readFileSync(path.join(w.card, f))); });
    const good = (v) => [v.done, !v.eject, !v.clears], FOUR = { 'DCIM/A.MOV': 100000, 'DCIM/B.MOV': 90000, 'DCIM/C.MOV': 80000, 'DCIM/D.MOV': 70000 };
    {
      const K = place(FOUR, 'K001'), hurt = (to) => { if (/[ABC]\.MOV$/.test(to)) flip(to); }, R0 = await during(hurt, () => run(K, O)); show(K, R0);
      let hit = false; const r1 = await (async () => { fs.renameSync = (a, b) => { realRename(a, b); if (String(a).endsWith('.ingesto-part')) hurt(String(b)); if (/ingesto-failed/.test(String(b)) && !hit) { hit = true; call('cancel-copy'); } }; try { return await again(K, R0[0]); } finally { fs.renameSync = realRename; } })();
      show(K, [r1], true); eq([r1.canceled, r1.failedFiles.length, plain(win.S._failedGroups)[0].files], [true, 1, ['DCIM/A.MOV', 'DCIM/B.MOV', 'DCIM/C.MOV']], 'a re-copy stopped after its first failure: all three files are still open');
      const part = await again(K, r1); v = show(K, [part], true); ok(part.success && not(v) && /K001 IS NOT COMPLETE/.test(v.title) && /2 files are left/.test(v.lead), 'one of them copied again: not green, two left');
      const r2 = await remedy(); v = show(K, r2, true); eq([good(v), whole(K, r2[0]), plain(win.S._failedGroups)], [[true, true, true], true, []], 'all of them: green, with EJECT, and every copy is whole');
    }
    {
      const K = place(FOUR, 'K002'), D = { ...O, proDoubleRead: true }, R0 = await during(to => { if (/[AB]\.MOV$/.test(to)) flip(to); }, () => run(K, D)); show(K, R0);
      const r1 = await remedy(to => { if (/A\.MOV$/.test(to)) flip(to); if (/B\.MOV$/.test(to)) flip(path.join(K.card, 'DCIM/B.MOV')); }); ok(r1[0].unstableFiles.includes('DCIM/B.MOV') && not(show(K, r1, true)), 'the card gave other data in the first re-copy');
      const r2 = await remedy(); v = show(K, r2, true); ok(r2[0].success && not(v) && /STILL SUSPECT/.test(v.title) && /re-copy could not read this card cleanly/.test(v.notes), 'the second is good: the card stays suspect');
    }
    {
      // The card was out of the reader for one re-copy: nothing was read, so nothing speaks against it.
      const K = place(FOUR, 'K004'), R0 = await during(to => { if (/B\.MOV$/.test(to)) flip(to); }, () => run(K, O)); show(K, R0);
      fs.renameSync(K.card, K.card + '-out'); const r1 = await remedy(); fs.renameSync(K.card + '-out', K.card); v = show(K, r1, true);
      eq([r1[0].success, not(v), plain(win.S._failedGroups)[0].files], [false, true, ['DCIM/B.MOV']], 'the card was not connected: not green, the file is still open');
      const r2 = await remedy(); v = show(K, r2, true); eq([good(v), whole(K, r2[0])], [[true, true, true], true], 'back in the reader and copied again: green');
      const L = place(FOUR, 'K005'), L0 = await during(to => { if (/B\.MOV$/.test(to)) flip(to); }, () => run(L, O)); show(L, L0);
      fs.chmodSync(path.join(L.card, 'DCIM'), 0); const l1 = await remedy(); fs.chmodSync(path.join(L.card, 'DCIM'), 0o755); show(L, l1, true);
      v = show(L, await forced(L, L0), true); ok(not(v) && /STILL SUSPECT/.test(v.title), 'a folder of the card that could not be read: the card stays suspect');
    }
    {
      const K = place(null, 'K003'), all = (to) => { if (/B\.MOV$/.test(to)) flip(to); }, R0 = await during(all, () => run(K, O, [K.drive, K.backup])); show(K, R0);
      fs.chmodSync(R0[0].destPath, 0o555); let k = 0; const r1 = await remedy(to => { if (to.startsWith(K.backup)) { k++; flip(to); } }); fs.chmodSync(R0[0].destPath, 0o755);
      eq([k, r1[0].sidecarFailed, not(show(K, r1, true))], [1, ['checksum list', 'MHL manifest'], true], 'the lists of the first drive could not be renewed, the second drive failed again');
      const r2 = await remedy(); v = show(K, r2, true); ok(r2.length === 1 && r2[0].success && not(v) && /CHECKSUM FILES NOT WRITTEN/.test(v.title) && /checksum files \(MHL and checksum list\) could not be written on MAIN\./.test(v.notes), 'the second drive is mended: not green, and the lists of the first are named');
      // The window would not ask for a file that is proven: it is taken away, as if it had been lost.
      fs.unlinkSync(path.join(R0[0].destPath, 'DCIM/B.MOV')); const r3 = await again(K, R0[0]); v = show(K, [r3], true); eq([r3.sidecarFailed, good(v), (await verify(R0[0].destPath)).all, /B\.MOV/.test(read(R0[0].destPath, '001_K003.xxh'))], [[], [true, true, true], true, true], 'the lists written since: nothing is missing any more');
    }
    {
      // Two cards, two drives, Reorganize, one after the other in another order.
      const RE = { ...O, fileFilter: { extCat: { mov: 'VIDEO' }, copyEmpty: false, reorganize: true } }, X = place(null, 'X001'), Y = place(null, 'Y001'), hurt = (to) => { if (/B\.MOV$/.test(to)) flip(to); };
      const RX = await during(hurt, () => run(X, RE, [X.drive, X.backup])), RY = await during(hurt, () => run(Y, RE, [Y.drive, Y.backup])); show(X, RX.concat(RY));
      eq(plain(win.S._failedGroups).map(g => [g.sourceName, g.destRelMap]), [['X001', { 'DCIM/B.MOV': 'VIDEO/B.MOV' }], ['X001', { 'DCIM/B.MOV': 'VIDEO/B.MOV' }], ['Y001', { 'DCIM/B.MOV': 'VIDEO/B.MOV' }], ['Y001', { 'DCIM/B.MOV': 'VIDEO/B.MOV' }]], 'two cards on two drives: four places open, with the paths they were written to');
      const seen = []; for (const r of [RY[1], RX[0], RY[0]]) { v = show(X, [await again(r === RX[0] ? X : Y, r)], true); seen.push([not(v), plain(win.S._failedGroups).length]); }
      eq(seen, [[true, 3], [true, 2], [true, 1]], 'mended one by one: never green before the last');
      const last = await remedy(); v = show(X, last, true); eq([good(v), fs.readFileSync(path.join(RX[1].destPath, 'VIDEO/B.MOV')).equals(fs.readFileSync(path.join(X.card, 'DCIM/B.MOV')))], [[true, true, true], true], 'then green, and the file is where Reorganize put it');
    }
    {
      // Another card at the same place, with a file of the same name. The right one mends it afterwards.
      const FAIL = 'Do not format this card. Put in the card of the first run and re-copy again.', NOT = 'This is not the same card, so nothing was copied from it. Put in the card of the first run and re-copy again.';
      const words = () => win.buildFailureGroups(seenR).map(g => [g.what, g.why, plain(g.files).join()]); let seenR = [];
      const look = (K, R) => { seenR = plain(R); return show(K, R, true); }, state = (d) => JSON.stringify(H.snapshotTree(d)), other = (x) => (n) => x.repeat(n);
      const swap = async (K, files, shift, fn) => { fs.renameSync(K.card, K.card + '-out'); H.card(K.card, files); if (shift) move(K.card, shift); try { return await fn(); } finally { for (const d of ['DCIM', 'LOCKED']) if (fs.existsSync(path.join(K.card, d))) fs.chmodSync(path.join(K.card, d), 0o755); fs.rmSync(K.card, { recursive: true }); fs.renameSync(K.card + '-out', K.card); } };
      const move = (dir, sec) => { for (const f of tree(dir)) { const t = new Date(H.FIXED_MTIME.getTime() + sec * 1000); fs.utimesSync(path.join(dir, f), t, t); } };
      const breaks = async (re, fn) => { fs.renameSync = (a, b) => { if (String(a).endsWith('.ingesto-part') && re.test(b)) throw Object.assign(new Error('EIO'), { code: 'EIO' }); realRename(a, b); }; try { return await fn(); } finally { fs.renameSync = realRename; } };
      const x = other('x'), PRO = O, SECURE = { ...O, mode: 'slow', cksumMhl: false }, FAST = { ...O, mode: 'fast', ...NONE }, SIZE = { ...O, mode: 'normal', ...NONE };
      const TWIN = { 'DCIM/A.MOV': x(100000), 'DCIM/B.MOV': x(90000), 'DCIM/B.XML': 'xml' };
      const FOUR_TWIN = Object.fromEntries(Object.entries(FOUR).map(([f, size]) => [f, x(size)]));
      let k = 0;
      for (const [label, o, files, shift] of [
        ['a clip of another length alone on it, PRO', PRO, { 'DCIM/B.MOV': x(70000) }, 0], ['a clip of the same length, SECURE', SECURE, { 'DCIM/B.MOV': x(90000) }, 0],
        ['every name, length and date the same, PRO', PRO, TWIN, 0], ['the same, SECURE', SECURE, TWIN, 0], ['the same, FAST', FAST, TWIN, 0], ['the same, SIZE CHECK', SIZE, TWIN, 0],
        ['the same, dates an hour on', PRO, TWIN, 3600], ['without the clip', PRO, { 'DCIM/Z.MOV': x(5) }, 0], ['an entry it refuses and a folder it cannot list', PRO, { ...TWIN, 'DCIM/A\\B.MOV': 'x', 'LOCKED/X.MOV': 'x' }, 0],
      ]) for (const absent of [false, true]) {
        const K = place(null, 'N' + (++k)), R0 = o.mode === 'fast' || o.mode === 'normal' ? await breaks(/B\.MOV$/, () => run(K, o)) : await during(isSpoilt(K), () => run(K, o)); show(K, R0);
        if (absent) { fs.renameSync(K.card, K.card + '-off'); const r0 = await remedy(); fs.renameSync(K.card + '-off', K.card); show(K, r0, true); }
        const had = state(K.drive), r1 = await swap(K, files, shift, async () => { if (files['LOCKED/X.MOV']) fs.chmodSync(path.join(K.card, 'LOCKED'), 0); return remedy(); });
        v = look(K, r1); const said = [R0[0].failedFiles, r1[0].success, r1[0].copiedFiles, state(K.drive) === had, not(v), v.title, v.lead, words(), plain(win.S._failedGroups).map(g => g.files)];
        const r2 = await remedy(); v = look(K, r2);
        eq([said, v.done, !v.clears, whole(K, R0[0])], [[['DCIM/B.MOV'], false, 0, true, true, 'THIS IS NOT / THE SAME CARD', FAIL, [['Not the same card', NOT, 'DCIM/B.MOV']], [['DCIM/B.MOV']]], true, true, true], 'another card, ' + label + (absent ? ', after a re-copy without a card' : '') + ': nothing written, still open; the right one: mended');
      }
      {
        // One clip on the card, and it failed.
        const K = place({ 'DCIM/B.MOV': 90000 }, 'N-one'), R0 = await during(isSpoilt(K), () => run(K, { ...O, writeChecksum: false })); show(K, R0);
        const r1 = await swap(K, { 'DCIM/B.MOV': x(90000) }, 0, () => remedy()); v = look(K, r1); eq([not(v), v.title], [true, 'THIS IS NOT / THE SAME CARD'], 'a single clip that failed, its twin from another card: not taken');
        move(K.card, 3600); v = look(K, await remedy()); eq(good(v), [true, true, true], 'and the right card, its dates an hour on: green');
      }
      for (const [label, o] of [['PRO', PRO], ['SECURE', SECURE], ['FAST', FAST]]) {
        // A FAT card when the clocks change.
        const K = place(FOUR, 'N-' + label), hurt = /[BC]\.MOV$/, R0 = o === FAST ? await breaks(hurt, () => run(K, o, [K.drive, K.backup])) : await during(to => { if (hurt.test(to)) flip(to); }, () => run(K, o, [K.drive, K.backup])); show(K, R0);
        move(K.card, -3600); const r1 = await remedy(); v = look(K, r1); eq([r1.length, v.done, !v.clears, whole(K, r1[0]), whole(K, r1[1])], [2, true, true, true, true], 'the right card with its dates an hour back, two clips on two drives, ' + label + ': mended');
      }
      {
        const K = place(FOUR, 'N-new'), R0 = await during(to => { if (/[BC]\.MOV$/.test(to)) flip(to); }, () => run(K, O)), had = fs.readFileSync(path.join(K.card, 'DCIM/B.MOV')); show(K, R0);
        const t = new Date(H.FIXED_MTIME.getTime() + 60000); fs.utimesSync(path.join(K.card, 'DCIM/B.MOV'), t, t);
        const r1 = await remedy(); v = look(K, r1);
        eq([not(v), r1[0].copiedFiles, words(), plain(win.S._failedGroups), had.length], [true, 1, [['Changed on the card since the first run', 'This file has another size or date now than in the first run, so it was not copied. Offload the card again.', 'DCIM/B.MOV']], [], 90000], 'the right card, one of its two clips written again: that one is not copied and not offered again, the other is');
      }
      {
        const K = place(FOUR, 'N-old'), R0 = await during(isSpoilt(K), () => run(K, O)), had = state(K.drive), UN = [['Not known to be the same card', 'Not copied, because nothing tells whether this is the same card. Offload the card again.', 'DCIM/B.MOV']];
        const lost = R0.map(r => { const c = plain(r); delete c.sameCard; return c; }); show(K, lost); v = look(K, await remedy()); eq([not(v), words(), state(K.drive) === had], [true, UN, true], 'a result without size and date: not copied, not green');
        show(K, R0); for (const f of ['A', 'C', 'D']) fs.unlinkSync(path.join(R0[0].destPath, 'DCIM', f + '.MOV'));
        const r1 = await remedy(); eq([r1[0].success, r1[0].copiedFiles, r1[0].errorList], [true, 1, []], 'the good clips are gone from the roll: the card is known all the same');
      }
      const UNKNOWN = [['Not known to be the same card', 'Not copied, because nothing tells whether this is the same card. Offload the card again.', 'DCIM/B.MOV']], CHANGED = (f) => ['Changed on the card since the first run', 'This file has another size or date now than in the first run, so it was not copied. Offload the card again.', f];
      const UNSURE = (f) => [['Not known to be the same card', 'Not copied, because nothing tells whether this is the card of the first run. Put in that card and re-copy again. If this is that card, offload it again.', f]];
      const NO_CLIPS = (f) => [['Not known to be the same card', 'Not copied, because there is no clip on this card to know it by. Put in the card of the first run and re-copy again. If this is that card, its clips were deleted: do not format it, they may still be recovered.', f]];
      const AGAIN = 'Do not format this card. Offload it again.', NOTHING = 'NOTHING WAS COPIED / FROM THIS CARD', OTHER = 'THIS IS NOT / THE SAME CARD', MENDED = '1 FILE RE-COPIED & VERIFIED / THIS DOES NOT CLEAR THE CARD';
      const PLAIN = { ...PRO, writeChecksum: false }, rewrite = (K, f, text, sec) => { const p = path.join(K.card, f), t = new Date(H.FIXED_MTIME.getTime() + sec * 1000); fs.writeFileSync(p, text); fs.utimesSync(p, t, t); };
      // The opens of fileSample below a folder: counted, and answered by `as` when it gives something.
      const sampling = async (dir, as, fn) => { const open = fs.promises.open; let c = 0; fs.promises.open = function (f) { if (!String(f).startsWith(dir) || !new Error().stack.includes('fileSample')) return open.apply(this, arguments); c++; return (as && as(f)) || open.apply(this, arguments); }; try { return [await fn(), c]; } finally { fs.promises.open = open; } };
      const copied = (R) => R.reduce((c, r) => c + r.copiedFiles, 0);   // of no re-copy too: nothing was open
      const EIO = () => Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' }));
      for (const [label, o] of [['PRO', PLAIN], ['SECURE', { ...SECURE, writeChecksum: false }], ['FAST', FAST], ['SIZE CHECK', SIZE]]) {
        // Drive and reader on one hub that drops out: the card is gone when the first run ends.
        const N = '00001_Wireless PRO.WAV', K = place({ [N]: 900000 }, 'N-hub'), hub = () => { fs.renameSync = (a, b) => { if (!String(a).endsWith('.ingesto-part')) return realRename(a, b); realRename(K.card, K.card + '-hub'); throw Object.assign(new Error('EIO'), { code: 'EIO' }); }; };
        hub(); let R0; try { R0 = await run(K, o); } finally { fs.renameSync = realRename; } realRename(K.card + '-hub', K.card); show(K, R0); const had = state(K.drive);
        const r1 = await swap(K, { [N]: x(900000) }, 0, () => remedy()); v = look(K, r1); const said = [R0[0].failedFiles, v.title, not(v), copied(r1), state(K.drive) === had];
        v = look(K, await remedy()); eq([said, v.done, whole(K, R0[0])], [[[N], OTHER, true, 0, true], true, true], 'the card gone at the end of the first run, a twin of its only take, ' + label + ': not taken; the right one is');
      }
      {
        // No sample in the first run: nothing changes in it, and nothing is copied afterwards, from whatever card.
        const K = place({ 'DCIM/B.MOV': 90000, 'STATUS.BIN': 'status' }, 'N-none'), [R0] = await sampling(K.card, EIO, () => during(isSpoilt(K), () => run(K, PLAIN))); show(K, R0); const had = state(K.drive);
        eq([R0[0].errorList.length, R0[0].notes.length, R0[0].scanIncomplete, R0[0].sameCard.proven], [1, 0, false, []], 'no sample can be had in the first run: its errors and notes are the same');
        for (const files of [null, { 'DCIM/B.MOV': x(90000), 'STATUS.BIN': 'status' }]) {
          const r1 = await (files ? swap(K, files, 0, () => forced(K, R0)) : forced(K, R0)); v = look(K, r1); eq([v.title, v.lead, words(), not(v), copied(r1), state(K.drive) === had], [NOTHING, AGAIN, UNKNOWN, true, 0, true], 'then ' + (files ? 'a twin' : 'the right card') + ' is not known, nothing is copied and no drive is blamed');
        }
      }
      {
        const K = place({ 'DCIM/B.MOV': 90000, 'STATUS.BIN': 'status' }, 'N-status'), R0 = await during(isSpoilt(K), () => run(K, PLAIN)); show(K, R0); const had = state(K.drive);
        for (const size of [90000, 70000]) { v = look(K, await swap(K, { 'DCIM/B.MOV': x(size), 'STATUS.BIN': 'status' }, 0, () => remedy())); eq([v.title, not(v), state(K.drive) === had], [OTHER, true, true], 'the same STATUS.BIN on both cards, a clip of ' + size + ' bytes: another card'); }
        v = look(K, await remedy()); eq(good(v), [true, true, true], 'the right one: green');
      }
      for (const [label, size, blind] of [['of another length', 65000, false], ['of the same size and date', 60000, false], ['of another length, no sample after the scan', 65000, true]]) {
        // Another card is put in while the copies are read back: the samples at the end are not of the first.
        const K = place({ ...FOUR, 'DCIM/E.MOV': 60000 }, 'N-late'), B2 = { 'DCIM/A.MOV': x(110000), 'DCIM/B.MOV': x(91000), 'DCIM/C.MOV': x(81000), 'DCIM/D.MOV': x(71000), 'DCIM/E.MOV': x(size) }, keep = K.card + '-first'; let out = false;
        const [R0] = await sampling(K.card, () => blind && !out && EIO(), () => during(to => { if (/E\.MOV$/.test(to)) { flip(to); realRename(K.card, keep); H.card(K.card, B2); out = true; } }, () => run(K, O))); show(K, R0);
        const had = state(K.drive), r1 = await remedy(); v = look(K, r1); const said = [out, R0[0].failedFiles, R0[0].sameCard.proven.length, v.title, not(v), copied(r1), state(K.drive) === had];
        fs.rmSync(K.card, { recursive: true }); realRename(keep, K.card); const r2 = await forced(K, R0); v = look(K, r2);
        eq([said, v.title, good(v), whole(K, R0[0])], [[true, ['DCIM/E.MOV'], blind ? 0 : 3, blind ? NOTHING : OTHER, true, 0, true], blind ? NOTHING : MENDED, blind ? [false, true, true] : [true, true, true], !blind], 'another card put in before the end of the first run, its failed clip ' + label + (blind ? ': none is kept, neither card is known' : ': not taken; the first one is mended'));
      }
      {
        const K = place({ 'DCIM/B.MOV': 90000, 'STATUS.BIN': 'status' }, 'N-gone'), R0 = await during(isSpoilt(K), () => run(K, PLAIN)); show(K, R0); fs.unlinkSync(path.join(K.card, 'DCIM/B.MOV')); const had = state(K.drive);
        const r1 = await remedy(); v = look(K, r1); eq([v.title, v.lead, words(), not(v), copied(r1), state(K.drive) === had, plain(win.S._failedGroups).map(g => g.files)], [NOTHING, FAIL, NO_CLIPS('DCIM/B.MOV'), true, 0, true, [['DCIM/B.MOV']]], 'the only clip deleted from the card: not called another card, nothing copied, and the right card can still come');
        H.card(K.card, { 'DCIM/Z.MOV': x(5) }); v = look(K, await forced(K, R0)); eq([v.title, not(v)], [OTHER, true], 'another clip on it and none of the sampled ones: another card');
      }
      for (const [label, files] of [['three clips', { 'DCIM/A.MOV': 100000, 'DCIM/B.MOV': 90000, 'DCIM/C.MOV': 80000 }], ['one clip', { 'DCIM/B.MOV': 90000 }]]) {
        // The card was back in its camera for a look, and that wrote its index files again.
        const K = place({ ...files, 'M4ROOT/MEDIAPRO.XML': 'index', 'STATUS.BIN': 'status' }, 'N-index'), R0 = await during(isSpoilt(K), () => run(K, O)); show(K, R0);
        rewrite(K, 'M4ROOT/MEDIAPRO.XML', 'another index', 600); rewrite(K, 'STATUS.BIN', 'STATUS', 600); v = look(K, await remedy()); eq([v.title, good(v)], [MENDED, [true, true, true]], label + ', index files written again by the camera: the same card');
      }
      {
        const K = place({ 'B.TXT': 900, 'INDEX.XML': 'index' }, 'N-text'), hurt = (to) => { if (/B\.TXT$/.test(to)) flip(to); }, R0 = await during(hurt, () => run(K, O)); show(K, R0);
        rewrite(K, 'INDEX.XML', 'INDEX', 600); v = look(K, await remedy()); eq([v.title, v.lead, not(v), words()], [NOTHING, FAIL, true, UNSURE('B.TXT')], 'no media on the card and its index another one: not known, never another card');
        rewrite(K, 'INDEX.XML', 'index', 0); v = look(K, await remedy()); eq(good(v), [true, true, true], 'every file as it was: offered still, and green');
      }
      for (const [label, o] of [['FAST', FAST], ['SIZE CHECK', SIZE]]) {
        // The drive fails one clip and keeps another one wrongly without a word.
        const K = place(FOUR, 'N-bad'), R0 = await breaks(/B\.MOV$/, () => run(K, o)), bad = path.join(R0[0].destPath, 'DCIM/C.MOV'), was = fs.statSync(bad); show(K, R0);
        fs.writeFileSync(bad, Buffer.alloc(80000)); fs.utimesSync(bad, was.atime, was.mtime); const r1 = await remedy(); v = look(K, r1);
        eq([copied(r1), v.done], [1, true], 'another copy on the drive is damaged, ' + label + ': the right card is known');
      }
      {
        // One clip of the right card was written again, one deleted; both had been sampled.
        const K = place(FOUR, 'N-longer'), R0 = await during(isSpoilt(K), () => run(K, O)); show(K, R0); const had = state(K.drive);
        rewrite(K, 'DCIM/B.MOV', x(95000), 600); const r1 = await remedy(); v = look(K, r1);
        eq([v.title, v.lead, words(), not(v), copied(r1), state(K.drive) === had, plain(win.S._failedGroups).flatMap(g => g.files)], [NOTHING, AGAIN, [CHANGED('DCIM/B.MOV')], true, 0, true, []], 'the right card, its failed clip longer now: nothing copied, and no drive is blamed');
        const L = place(FOUR, 'N-less'), L0 = await during(isSpoilt(L), () => run(L, O)); show(L, L0); fs.unlinkSync(path.join(L.card, 'DCIM/A.MOV')); v = look(L, await remedy()); eq(good(v), [true, true, true], 'the right card, a good clip deleted in the camera since: mended');
      }
      {
        const K = place(FOUR, 'N-mixed'), hurt = (to) => { if (/[BC]\.MOV$/.test(to)) flip(to); }, R0 = await during(hurt, () => run(K, O)); show(K, R0); rewrite(K, 'DCIM/B.MOV', x(95000), 600);
        v = look(K, await remedy(hurt)); eq([v.title, v.lead, words().map(w => w[0]).sort(), not(v)], ['1 FILE DID NOT SURVIVE / THE COPY TO MAIN', 'Do not format this card.', ['Changed on the card since the first run', 'Corrupt on arrival. Read back and compared, they differ'], true], 'one clip changed on the card, one lost on the drive again: the drive has lost one');
        const r2 = await remedy(); v = look(K, r2); eq([v.title, v.lead, copied(r2), not(v)], ['THE FILES WERE RE-COPIED / N-mixed IS NOT COMPLETE', 'Do not format N-mixed. Offload it again.', 1, true], 'then the other is copied: the changed one is still open, and no drive is blamed');
      }
      {
        // Stopped in the first run, with a file that had failed by then.
        const K = place(FOUR, 'N-stop'); let R0; fs.renameSync = (a, b) => { if (String(a).endsWith('.ingesto-part') && /B\.MOV$/.test(b)) { call('cancel-copy'); throw Object.assign(new Error('EIO'), { code: 'EIO' }); } realRename(a, b); };
        try { R0 = await run(K, O); } finally { fs.renameSync = realRename; } show(K, R0);
        v = look(K, await swap(K, FOUR_TWIN, 0, () => remedy())); const said = v.title, r1 = await remedy(); v = look(K, r1);
        eq([R0[0].canceled, R0[0].failedFiles, said, copied(r1), not(v)], [true, ['DCIM/B.MOV'], OTHER, 1, true], 'stopped in the first run: another card is not taken, the right one is, and the card stays not complete');
      }
      {
        const RE = { ...O, fileFilter: { extCat: { mov: 'VIDEO' }, copyEmpty: false, reorganize: true } }, K = place(null, 'N-re'), R0 = await during(to => { if (/B\.MOV$/.test(to)) flip(to); }, () => run(K, RE, [K.drive, K.backup])); show(K, R0);
        v = look(K, await swap(K, TWIN, 0, () => remedy())); const said = v.title; v = look(K, await remedy());
        eq([said, good(v), R0.map(r => fs.readFileSync(path.join(r.destPath, 'VIDEO/B.MOV')).equals(fs.readFileSync(path.join(K.card, 'DCIM/B.MOV'))))], [OTHER, [true, true, true], [true, true]], 'Reorganize, two drives: another card is not taken, the right one mends both');
      }
      {
        // A virtual volume gives no samples: size and date, as before.
        const K = place({ 'B.MOV': 90000 }, 'N_hde'), R0 = await during(isSpoilt(K), () => run(K, O)), r1 = await again(K, R0[0]); eq([R0[0].sameCard.proven, r1.success, r1.copiedFiles], [[], true, 1], 'a virtual volume: copied when size and date fit');
        const L = place({ 'B.MOV': 90000 }, 'M_hde'), L0 = await during(isSpoilt(L), () => run(L, O)); rewrite(L, 'B.MOV', x(90000), 600); const l1 = await again(L, L0[0]); eq([l1.success, l1.copiedFiles], [false, 0], 'and not when they do not');
      }
      {
        const K = place({ ...FOUR, 'DCIM/E.MOV': 60000 }, 'N-cost'), [G0, clean] = await sampling(K.card, null, () => run(K, O, [K.drive, K.backup])), [R0, hurt] = await sampling(K.card, null, () => during(to => { if (/[CDE]\.MOV$/.test(to)) flip(to); }, () => run(K, { ...O, folderTemplate: 'x_{cardname}' }, [K.drive, K.backup])));
        const [r1, back] = await sampling(K.card, null, () => again(K, R0[0]));
        eq([clean, hurt, back, G0.some(r => 'sameCard' in r), G0.concat(R0, r1).some(r => '_scan' in r), r1.success], [3, 6, 5, false, false, true], 'three samples in a good first run, one more for each failed clip without one and one read again before them, and nothing of it in a good result');
        const ud = H.fresh('ud-cost'), f = await F.finishRoll({ results: R0, summary: { kind: 'failed', title: 'x', lead: '' }, project: 'N', roll: 'R001', shootDate: '2026-01-15', dayNo: '01', source: { path: K.card, name: 'R001' }, startedAt: Date.now() - 1000, endedAt: Date.now(), media: 'camera' }, { userData: ud, runDests: [{ path: K.drive, name: 'drive' }], mode: 'pro', fontUrl: '', appVersion: '1', notify: () => true });
        const all = [ud, K.drive].flatMap(d => tree(d).map(p => read(d, p))).concat(JSON.stringify(f)); eq([!!f.reports.rollHtml, all.some(t => /sameCard|proven/.test(t) || R0[0].sameCard.proven.some(p => t.includes(p.sample)))], [true, false], 'reports, history and what the panel is told have nothing of it');
      }
      {
        // Stop while the card gives no answer to the first sample, nor to anything after it.
        const K = place(FOUR, 'N-hang'), stat = fs.promises.stat; let silent = false; fs.promises.stat = function (p) { return silent && String(p).startsWith(K.card) ? new Promise(() => {}) : stat.apply(this, arguments); };
        let t0 = 0; const [R0] = await sampling(K.card, () => { silent = true; setTimeout(() => { t0 = Date.now(); call('cancel-copy'); }, 100); return new Promise(() => {}); }, () => run(K, O)).finally(() => { fs.promises.stat = stat; });
        eq([R0[0].canceled, R0[0].errors, R0[0].errorList, t0 > 0 && Date.now() - t0 < 5000], [true, 0, [], true], 'Stop while a sample gets no answer: ended at once, no error');
      }
      const dict = ['fr', 'zh-CN'].map(l => { const c = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(H.ROOT, 'src/renderer/lang', l + '.js'), 'utf8'), c); return Object.values(c.window)[0].texts; });
      eq([FAIL, NOT, 'THIS IS NOT', 'THE SAME CARD', 'Not the same card', 'Not known to be the same card', 'No longer on the card', 'Changed on the card since the first run', 'NOTHING WAS COPIED', 'FROM THIS CARD', 'PART OF THIS CARD', 'WAS NOT COPIED', AGAIN, 'Not copied, because nothing tells whether this is the same card. Offload the card again.', UNSURE('')[0][1], NO_CLIPS('')[0][1], 'Not copied, because this card could not be read to tell whether it is the one of the first run. Put it in another reader and re-copy again.', 'This file has another size or date now than in the first run, so it was not copied. Offload the card again.'].filter(t => !dict.every(d => d[t])), [], 'every new sentence is there in French and Chinese');
      ok(/sameCard:g\.sameCard/.test(SRC.extractFn(SRC.RENDERER, 'recopyFailed')), 'the window sends along what tells the card');
    }
    show(B, badG.concat(bad)); v = show(B, [mended], true);
    ok(not(v) && /G001 IS NOT COMPLETE/.test(v.title), 'and not when the re-copy was stopped before the second');

    console.log('\n3  every state of the window: color, EJECT, sources, title, button, notes');
    {
      const dicts = ['fr', 'zh-CN'].map(l => { const c = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(H.ROOT, 'src/renderer/lang', l + '.js'), 'utf8'), c); return Object.values(c.window)[0]; }), untold = new Set(), colors = [];
      const told = (t) => { const k = t.replace(/[\s\u00a0]+/g, ' ').trim(); if (k && !dicts.every(d => d.texts[k] || d.patterns.some(p => new RegExp(p[0]).test(k)))) untold.add(k); };
      // [color, EJECT, sources cleared, title, lead, button, notes: heading | line | line]
      const state = (w, R, retry, english) => {
        const x = show(w, R, retry), b = els['sum-recopy'], notes = String(els['s-notes'].innerHTML).split('<div class="s-note">').slice(1).map(n => n.split('</div>').map(t => textOf(t).replace(/&quot;/g, '"')).filter(Boolean));
        if (!english) els['s-title'].innerHTML.replace(/&amp;/g, '&').split('<br>').concat(els['s-lead'].textContent, ...notes).forEach(told);
        colors.push([els['sum-ov'].dataset.kind, x.eject, x.clears].join());
        return [els['sum-ov'].dataset.kind, x.eject, x.clears, x.title, x.lead, b.style.display === 'none' ? '' : b.textContent, notes.map(n => n.join(' | '))];
      };
      const KEEP = 'Do not format this card.', DONE = 'Everything the first run had already delivered is unchanged.', CV = 'This window describes the re-copy, not the whole card. | ', NONE_COPIED = CV + DONE, COPIED = CV + 'The files copied now went into the folders the first run created. ' + DONE;
      const NOT_CLEAR = ' / THIS DOES NOT CLEAR THE CARD', NOT_YET = 'Do not format this card yet. Offload it once more: press Start Ingest, and the whole card goes into a new folder. A green result clears it.';
      const OPEN = ' is not complete. | A file or a list of it is still open on a drive since the first run. Do not format that card: ', NOTHING = 'NOTHING WAS COPIED / FROM THIS CARD', LEFTOVER = 'THE FILES WERE RE-COPIED / ';
      const hurt = (re, k) => (to) => { if (re.test(to) && (!k || k(to))) flip(to); }, both = (w) => [w.drive, w.backup], onBackup = (w) => (to) => to.startsWith(w.backup);
      const remake = (w, f, sec) => { const p = path.join(w.card, f), t = new Date(H.FIXED_MTIME.getTime() + (sec || 600) * 1000); fs.writeFileSync(p, 'n'.repeat(95000)); fs.utimesSync(p, t, t); };
      const files = () => plain(win.S._failedGroups).map(g => g.files), groups = () => [...String(els['s-errlist'] ? els['s-errlist'].innerHTML : '').matchAll(/class="fg-what">([^<]*)</g)].map(m => m[1]);
      const failed = async (name, re, o) => { const w = place(FOUR, name), R = await during(hurt(re, onBackup(w)), () => run(w, o || O, both(w))); show(w, R); return { w, R }; };
      const swapped = async (w, fn) => { fs.renameSync(w.card, w.card + '-out'); H.card(w.card, { 'DCIM/B.MOV': 'x'.repeat(90000) }); try { return await fn(); } finally { fs.rmSync(w.card, { recursive: true }); fs.renameSync(w.card + '-out', w.card); } };

      let x = await failed('S001', /[BC]\.MOV$/);
      eq(state(x.w, await swapped(x.w, remedy), true), ['failed', false, false, 'THIS IS NOT / THE SAME CARD', KEEP + ' Put in the card of the first run and re-copy again.', '\u21bb Re-copy 2 files', [NONE_COPIED]], 'not-same-card');
      eq(state(x.w, await remedy(), true), ['partial', false, false, '2 FILES RE-COPIED & VERIFIED' + NOT_CLEAR, NOT_YET, '', [COPIED]], 'then the right card, recopy-good: yellow, and what to do');

      // What the window is set to now can keep Start Ingest from doing what that sentence says.
      const FIRST = 'Do not format this card yet. Offload it once more: read the notes below first, then press Start Ingest. A green result clears it.', noteOf = (v) => v[6].map(n => n.split(' | ')[0]);
      for (const [name, on, off, want] of [['SA01', () => { win.S.fileFilter = true; }, () => { delete win.S.fileFilter; }, 'The file filter is on.'], ['SA02', () => { win.buildTplStr = () => '{YYYY}/{cardname}'; }, () => { delete win.buildTplStr; }, 'The folder template has no {counter}.']]) {
        x = await failed(name, /B\.MOV$/); const got = await remedy(); on(); v = state(x.w, got, true); off();
        eq([v[4], noteOf(v)[0]], [FIRST, want], 'a good re-copy: ' + want);
      }
      win.buildTplStr = () => '{counter}_{cardname}'; win.S.sources = [{ path: '/c1', _skipIntent: true }, { path: '/c2' }];
      eq([win.beforeStart(new Set(['/c1'])).map(n => n.code), win.beforeStart(new Set(['/c2'])).length], [['OF-9'], 0], 'COPY NEW is named for the card it is chosen for, and a counter needs no word'); delete win.buildTplStr;
      // The drive is not there when Re-copy is pressed.
      x = await failed('SA03', /B\.MOV$/); fs.renameSync(x.w.backup, x.w.backup + '-out'); v = state(x.w, await remedy(), true); fs.renameSync(x.w.backup + '-out', x.w.backup);
      eq([v.slice(0, 6), groups()], [['failed', false, false, NOTHING, KEEP + ' Connect the drive and re-copy again.', '\u21bb Re-copy 1 file'], ['Not copied again']], 'the drive is unplugged: red, and not "was not started"');
      eq(state(x.w, await remedy(), true)[3], '1 FILE RE-COPIED & VERIFIED' + NOT_CLEAR, 'and with the drive back it goes through');
      // Nothing came through: no clips, no size.
      x = await failed('SA04', /B\.MOV$/); fs.writeFileSync(path.join(x.R[1].destPath, 'DCIM/B.MOV'), 'foreign'); state(x.w, await remedy(), true);
      eq([/Clips/.test(els['s-grid'].innerHTML), /Files<\/div><div class="sr-val">0</.test(els['s-grid'].innerHTML), /Total size<\/div><div class="sr-val">0 B/.test(els['s-grid'].innerHTML), /clip/.test(els['s-cards'].innerHTML)], [false, true, true, false], 'a file in the way: 0 files, 0 B and no clip');
      x = await failed('SA06', /B\.MOV$/); state(x.w, await remedy(to => { if (/B\.MOV$/.test(to)) flip(to); }), true);
      eq([/Clips/.test(els['s-grid'].innerHTML), /clip/.test(els['s-cards'].innerHTML)], [false, false], 'copied again and damaged again: no clip either');
      { // Each drive lacked two other files, and one of them failed again: two files in all, but no drive has both of its own.
        const w = place(FOUR, 'SA07'), R = await during(to => { if ((to.startsWith(w.drive) ? /[AB]\.MOV$/ : /[CD]\.MOV$/).test(to)) flip(to); }, () => run(w, O, both(w))); show(w, R); state(w, await remedy(to => { if (/[BC]\.MOV$/.test(to)) flip(to); }), true);
        eq([/Clips/.test(els['s-grid'].innerHTML), /clip/.test(els['s-cards'].innerHTML), /Files<\/div><div class="sr-val">2</.test(els['s-grid'].innerHTML)], [false, false, true], 'two drives with other files each: no number of clips when one failed again on each'); }
      // The second read of the card came from memory: only the files of this re-copy are spoken of.
      x = await failed('SA05', /B\.MOV$/); { const r = await remedy(); r[0].doubleReadCached = true; state(x.w, r, true); const t = textOf(els['s-coldverify'].innerHTML); ok(/The files copied now were verified on the destination\./.test(t) && !/Your footage is fine|every file/.test(t), 'the box about the second read speaks of the files copied now'); }
      // Two cards with one name and a clip of one name.
      { const e = (p) => ({ sourceName: 'DCIM', sourcePath: p, failedFiles: ['B.MOV'], errorList: [{ file: 'B.MOV', phase: 'verify', error: 'checksum mismatch', origin: 'destination' }] }), g = win.buildFailureGroups([e('/Volumes/ONE/DCIM'), e('/Volumes/TWO/DCIM')]);
        eq([g.length, plain(g[0].files)], [1, ['/Volumes/ONE/DCIM: B.MOV', '/Volumes/TWO/DCIM: B.MOV']], 'two cards of one name: two files, each with its path'); }

      x = await failed('S002', /B\.MOV$/); remake(x.w, 'DCIM/B.MOV');
      eq([state(x.w, await remedy(), true), groups()], [['failed', false, false, NOTHING, KEEP + ' Offload it again.', '', [NONE_COPIED]], ['Changed on the card since the first run']], 'nothing-changed (it failed on one drive only)');

      x = await failed('S003', /B\.MOV$/); show(x.w, x.R.map(r => { const c = plain(r); delete c.sameCard; return c; }));
      eq([state(x.w, await remedy(), true), files()], [['failed', false, false, NOTHING, KEEP + ' Offload it again.', '', [NONE_COPIED]], []], 'nothing-unknown');

      // The samples are there, but the card gives none of them back now: the next try is offered, and it copies.
      x = await failed('S010', /B\.MOV$/); { const open = fs.promises.open; let asked = 0, r1;
        fs.promises.open = function (f) { if (!String(f).startsWith(x.w.card) || !new Error().stack.includes('fileSample')) return open.apply(this, arguments); asked++; return Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' })); };
        try { r1 = await remedy(); } finally { fs.promises.open = open; }
        const now = state(x.w, r1, true);
        eq([asked > 0, r1[0].copiedFiles, now.slice(0, 6), files(), [win.buildFailureGroups(plain(r1)).map(g => g.what), win.buildFailureGroups(plain(r1))[0].why]], [true, 0, ['failed', false, false, 'PART OF THIS CARD / COULD NOT BE READ', KEEP + ' Copy it again on another reader.', '\u21bb Re-copy 1 file'], [['DCIM/B.MOV']], [['Not known to be the same card'], 'Not copied, because this card could not be read to tell whether it is the one of the first run. Put it in another reader and re-copy again.']], 'the card could not be read when it was asked: Re-copy stays, and one group says why');
        const r2 = await remedy(); eq([state(x.w, r2, true).slice(0, 6), r2[0].copiedFiles, whole(x.w, r2[0]), files()], [['failed', false, false, LEFTOVER + 'THIS CARD IS STILL SUSPECT', KEEP + ' Copy it again on another reader.', ''], 1, true, []], 'the next try brings the file; the card stays suspect, without EJECT'); }

      x = await failed('S004', /[BC]\.MOV$/); remake(x.w, 'DCIM/B.MOV');
      eq([state(x.w, await remedy(), true), groups()], [['failed', false, false, 'PART OF THIS CARD / WAS NOT COPIED', KEEP + ' Offload it again.', '', [COPIED]], ['Changed on the card since the first run']], 'part-not-copied');

      // A mix: one changed, one the drive has lost again. The button is for that one, and the changed one stays open after it.
      x = await failed('S005', /[BC]\.MOV$/); remake(x.w, 'DCIM/B.MOV');
      eq([state(x.w, await remedy(hurt(/C\.MOV$/)), true), files()], [['failed', false, false, '1 FILE DID NOT SURVIVE / THE COPY TO BACKUP', KEEP, '\u21bb Re-copy 1 file', [NONE_COPIED, 'S005' + OPEN + 'copy the files that are left, then offload it again.']], [['DCIM/C.MOV']]], 'one changed, one failed again: the button counts one, the note says both');
      eq([state(x.w, await remedy(), true), files(), groups()], [['failed', false, false, LEFTOVER + 'S005 IS NOT COMPLETE', 'Do not format S005. Offload it again.', '', [COPIED]], [], ['Changed on the card since the first run']], 'that one copied: red still, the changed file is named, no button');

      // Two drives lack the changed file, and the re-copy was stopped after the first.
      x = { w: place(FOUR, 'S006') }; x.R = await during(hurt(/B\.MOV$/), () => run(x.w, O, both(x.w))); show(x.w, x.R); remake(x.w, 'DCIM/B.MOV');
      eq([state(x.w, [await again(x.w, x.R[0])], true), files()], [['failed', false, false, NOTHING, KEEP + ' Offload it again.', '', [NONE_COPIED]], []], 'changed, two drives, one asked: not offered for the other either');

      // Gone from the right card: no re-copy brings it. An empty card may be another one.
      x = await failed('S007', /D\.MOV$/); fs.unlinkSync(path.join(x.w.card, 'DCIM/D.MOV'));
      eq([state(x.w, await remedy(), true), groups(), files()], [['failed', false, false, NOTHING, KEEP + ' A file deleted from it may still be recovered.', '', [NONE_COPIED, 'S007' + OPEN + 'a file deleted from it may still be recovered.']], ['No longer on the card'], []], 'gone from the card: no re-copy is offered');
      x = await failed('S008', /D\.MOV$/); fs.renameSync(x.w.card, x.w.card + '-out'); fs.mkdirSync(x.w.card); const none = await remedy(); fs.rmdirSync(x.w.card); fs.renameSync(x.w.card + '-out', x.w.card);
      eq([state(x.w, none, true)[5], state(x.w, await remedy(), true).slice(0, 3)], ['\u21bb Re-copy 1 file', ['partial', false, false]], 'an empty card in the reader: offered, and the right one mends it');

      // A virtual volume has no samples: without the file on it, it may be another one.
      x = { w: place({ 'A.MOV': 100000, 'B.MOV': 90000 }, 'S011_hde') }; x.R = await during(hurt(/B\.MOV$/), () => run(x.w, O)); show(x.w, x.R);
      fs.renameSync(x.w.card, x.w.card + '-out'); H.card(x.w.card, { 'Z.MOV': 5 }); const away = await remedy(); fs.rmSync(x.w.card, { recursive: true }); fs.renameSync(x.w.card + '-out', x.w.card);
      eq([state(x.w, away, true)[5], state(x.w, await remedy(), true).slice(0, 3)], ['\u21bb Re-copy 1 file', ['partial', false, false]], 'another virtual volume in its place: offered, and the right one mends it');
      x = { w: place({ 'constructor': 900, 'A.MOV': 90000 }, 'S012') }; x.R = await during(hurt(/constructor$/), () => run(x.w, O));
      eq([state(x.w, x.R)[5], state(x.w, await remedy(hurt(/constructor$/)), true)[5], state(x.w, await remedy(), true)[0]], ['\u21bb Re-copy 1 file', '\u21bb Re-copy 1 file', 'partial'], 'a file named "constructor" failed twice: offered, and mended');

      const P1 = place(null, 'P001'), Q = place(null, 'Q001'); await run(P1, O); const no = await run(P1, O), RQ = await during(hurt(/B\.MOV$/), () => run(Q, O)); show(Q, no.concat(RQ)); const re = await remedy();
      eq(state(Q, re, true), ['failed', false, false, LEFTOVER + 'P001 IS NOT COMPLETE', 'Do not format P001. It was not part of this re-copy.', '', [COPIED, 'P001 was not started. | The folder "001_P001" already exists on destination "drive" and is not empty. Nothing was written. | Do not format that card. Use another counter, or check what is already in there.', 'This re-copy does not clear Q001 either. | Do not format that card before a whole offload of it ends green.']], 'other-card-open: the reason of the first run');
      eq([win.S._summaryNotes[1].code, /P001 IS\u00a0NOT\u00a0COMPLETE/.test(els['s-title'].innerHTML), /re-copy the/.test(els['s-notes'].innerHTML)], ['PF-E9', true, false], 'with its code; IS NOT COMPLETE stays on one line');
      const gone = no.map(r => Object.assign(plain(r), { refusalCode: 'PF-E8', errorList: [{ file: '(pre-flight)', error: 'Destination "drive" is not there any more (/x). Nothing was written.', phase: 'setup', refused: true }] })); show(Q, gone.concat(RQ));
      eq(state(Q, re, true)[6][1], 'P001 was not started. | Destination "drive" is not there any more (/x). Nothing was written. | Do not format that card. Fix this first, then offload it again.', 'and another reason');

      x = await (async () => { const w = place(FOUR, 'S009'); fs.writeFileSync(path.join(w.card, 'DCIM/A\\B.MOV'), 'x'); const R = await during(hurt(/B\.MOV$/), () => run(w, O)); show(w, R); return { w, R }; })();
      eq(state(x.w, await remedy(), true, true), ['failed', false, false, LEFTOVER + 'SOME ENTRIES ARE STILL ON THE CARD', KEEP + ' Copy the entries below by hand.', '', [COPIED]], 'entries-left');

      // The lists: every choice of them, and every way of losing some, in a first run and after a re-copy.
      const KINDS = [['cksumList', 'checksum list', 'checksum list', '.xxh.ingesto-tmp'], ['cksumMhl', 'MHL manifest', 'MHL', '.mhl.ingesto-tmp'], ['ascMhl', 'ASC MHL manifest', 'ASC MHL']];
      const sentence = (kinds, on) => { const t = [2, 1, 0].filter(i => kinds & 1 << i).map(i => KINDS[i][2]); return 'The checksum file' + (t.length > 1 ? 's' : '') + ' (' + (t.length > 1 ? t.slice(0, -1).join(', ') + ' and ' : '') + t[t.length - 1] + ') could not be written on ' + on + '.'; };
      const blocked = async (kinds, drive, fn) => { const open = fs.openSync; fs.openSync = (p, ...a) => { if (String(p).startsWith(drive) && KINDS.some((k, i) => kinds & 1 << i && k[3] && String(p).endsWith(k[3]) && !/ascmhl/.test(p))) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return open(p, ...a); }; try { return await fn(); } finally { fs.openSync = open; } };
      const inTheWay = (kinds, drive) => (to) => { const d = path.dirname(path.dirname(to)); if (kinds & 4 && to.startsWith(drive) && !fs.existsSync(path.join(d, 'ascmhl'))) fs.writeFileSync(path.join(d, 'ascmhl'), 'in the way'); };
      const ALL = 'Every file was copied and verified.', LATER = ' cannot be re-verified later', wrong = [], wide = [];
      for (let want = 1; want < 8; want++) for (let lost = 1; lost < 8; lost++) if (!(lost & ~want)) for (const retry of [false, true]) {
        const w = place(null, 'L001'), o = { ...O, cksumList: !!(want & 1), cksumMhl: !!(want & 2), ascMhl: !!(want & 4) };
        let R = await blocked(lost, w.drive, () => during(to => { inTheWay(lost, w.drive)(to); if (retry && /B\.MOV$/.test(to)) flip(to); }, () => run(w, o))); if (retry) { show(w, R); R = await remedy(); }
        const takes = (await call('verify-folder', R[0].destPath)).ok, many = [0, 1, 2].filter(i => lost & 1 << i).length, got = state(w, R, retry);
        const need = ['partial', false, false, (retry ? '1 FILE RE-COPIED' : 'ALL FILES COPIED') + ' & VERIFIED / ' + (want === lost ? 'NO MANIFEST WRITTEN' : 'CHECKSUM FILE' + (many > 1 ? 'S' : '') + ' NOT WRITTEN'), retry ? (takes ? '' : 'This folder' + LATER + '. ') + NOT_YET : ALL + (takes ? '' : ' This folder' + LATER + '.'), '',
          (retry ? [COPIED] : []).concat(sentence(lost, 'MAIN') + ' | ' + ALL + (takes ? ' EJECT stays off because not every checksum file was written.' : ' But that folder' + LATER + ', and EJECT stays off: the card is the only original left.'))];
        if (JSON.stringify(got) !== JSON.stringify(need)) wrong.push([want, lost, retry, got]); wide.push([want, lost, takes]);
      }
      eq([wide.length, wrong], [38, []], 'no-checksum-file and its re-copy, every choice of lists: what is said is what Verify does');
      eq(wide.filter(([want, lost, takes]) => takes !== !!(want & ~lost & 3)), [], 'Verify takes a folder by its checksum list or its MHL, never by the ASC MHL alone');
      for (const retry of [false, true]) {
        // Two drives, the only list missing on the second: the drive is named, and a list was written.
        const w = place(null, 'L002'), o = { ...O, cksumMhl: false }; let R = await blocked(1, w.backup, () => during(retry ? hurt(/B\.MOV$/, onBackup(w)) : () => {}, () => run(w, o, both(w)))); if (retry) { show(w, R); R = await remedy(); }
        eq(state(w, R, retry), ['partial', false, false, (retry ? '1 FILE RE-COPIED' : 'ALL FILES COPIED') + ' & VERIFIED / CHECKSUM FILE NOT WRITTEN', retry ? 'The folder on BACKUP' + LATER + '. ' + NOT_YET : ALL + ' The folder on BACKUP' + LATER + '.', '', (retry ? [COPIED] : []).concat(sentence(1, 'BACKUP') + ' | ' + ALL + ' But that folder' + LATER + ', and EJECT stays off: the card is the only original left.')], (retry ? 'no-checksum-file-recopy' : 'no-checksum-file') + ', two drives');
      }
      {
        const w = place(FOUR, 'L003'), R = await blocked(1, w.drive, () => during(hurt(/B\.MOV$/), () => run(w, O)));
        eq(state(w, R).slice(0, 7), ['failed', false, false, '1 FILE DID NOT SURVIVE / THE COPY TO MAIN', KEEP, '\u21bb Re-copy 1 file', [sentence(1, 'MAIN') + ' | This comes on top of what failed above. EJECT stays off because not every checksum file was written.']], 'a list missing beside a failed file: red, both are said');
      }
      const BAD = 'failed,false,false', FINE = 'partial,false,false', NOLIST = 'partial,false,false';
      eq(colors, [BAD, FINE, FINE, FINE, BAD, FINE, BAD, BAD, BAD, FINE].concat(Array(9).fill(BAD), BAD, FINE, BAD, FINE, BAD, BAD, FINE, Array(3).fill(BAD), Array(40).fill(NOLIST), BAD), 'color, EJECT and the sources list of every one of them, in order');

      console.log('\n3  a re-copy never says that the card can go');
      const LEVELS = [['PRO', {}], ['PRO, card read twice', { proDoubleRead: true }], ['SECURE', { mode: 'slow', cksumMhl: false }], ['SIZE CHECK', { mode: 'normal', ...NONE }], ['FAST', { mode: 'fast', ...NONE }]];
      const eio = async (re, fn) => { fs.renameSync = (a, b) => { if (String(a).endsWith('.ingesto-part') && re.test(b)) throw Object.assign(new Error('EIO'), { code: 'EIO' }); realRename(a, b); }; try { return await fn(); } finally { fs.renameSync = realRename; } };
      const next = (w, o, more) => run(w, { ...O, ...o, ...more }, both(w), { counter: '002' });
      for (const [label, o] of LEVELS) {
        // One clip failed; two more were recorded before the re-copy.
        const w = place(FOUR, 'T001'), reads = o.mode !== 'normal' && o.mode !== 'fast', R = await eio(/B\.MOV$/, () => run(w, { ...O, ...o, writeSentinel: true }, both(w))); show(w, R); H.card(w.card, { 'DCIM/E.MOV': 50000, 'DCIM/F.MOV': 40000 });
        win.S.writeSentinel = true; const now = state(w, await remedy(), true), CARD = 'With Card Tracking not every file has to be copied again. | Take the card out of the list, add it again and choose COPY NEW: files already verified on these drives are passed over.';
        const lead = reads ? NOT_YET : NOT_YET.replace('once more:', 'once more in SECURE or PRO:');
        eq([now.slice(0, 3), / \/ THIS DOES NOT CLEAR THE CARD$/.test(now[3]), now[4], now[5], now[6].includes(CARD)], [['partial', false, false], true, lead, '', reads], label + ': yellow, no EJECT, the sources stay, and what to do');
        win.S.writeSentinel = false;
        const way = reads ? o : {}, info = await call('inspect-card', w.card, false, both(w));   // what the window asks for COPY NEW
        const N = await next(w, way, { skipKeys: info._skippableKeys, folderTemplate: 'new_{cardname}' }), v1 = show(w, N), A2 = await next(w, way), v2 = show(w, A2);
        eq([info._skippableKeys.length, N[0].copiedFiles, v1.green, v1.eject], [reads ? 3 : 0, reads ? 3 : 6, true, true], label + ': COPY NEW passes over what is verified on both drives, and ends green');
        eq([v2.green, v2.eject, A2.every(r => tree(w.card).filter(f => f[0] !== '.').every(f => fs.readFileSync(path.join(r.destPath, f)).equals(fs.readFileSync(path.join(w.card, f)))))], [true, true, true], label + ': the whole card once more' + (reads ? '' : ', in PRO') + ': green, with all six clips on both drives');
      }
      {
        const U = place(FOUR, 'T002'), V = place(FOUR, 'T003'), R = (await during(hurt(/B\.MOV$/), () => run(U, O))).concat(await during(hurt(/B\.MOV$/), () => run(V, O)));
        const first = state(U, R); eq([first[3], first[5], win.buildFailureGroups(plain(R)).map(g => plain(g.files))], ['2 FILES DID NOT SURVIVE / THE COPY TO 2 DRIVES', '\u21bb Re-copy 2 files', [['T002: DCIM/B.MOV', 'T003: DCIM/B.MOV']]], 'two cards with a clip of the same name: two files, each named with its card');
        const got = state(U, [await again(U, R[0]), await again(V, R[1])], true); eq([got[0], got[3], got[4]], ['partial', '2 FILES RE-COPIED & VERIFIED / THIS DOES NOT CLEAR THE CARDS', NOT_YET.replace('this card', 'these cards').replace(/ it\b/g, ' them').replace('the whole card goes', 'each whole card goes')], 'and both copied again: the words for two cards');
      }
      {
        // B and C fail on one drive, D on the other.
        const w = place(FOUR, 'T004'), R = await during(to => { if (to.startsWith(w.drive) ? /[BC]\.MOV$/.test(to) : /D\.MOV$/.test(to)) flip(to); }, () => run(w, O, both(w))); show(w, R);
        const r1 = await remedy(), got = state(w, r1, true); eq([got[3], R.every(r => whole(w, r))], ['3 FILES RE-COPIED & VERIFIED / THIS DOES NOT CLEAR THE CARD', true], 'three files over two drives are three files');
      }

      console.log('\n3  never over a file that is there under its real name');
      for (const [label, o] of LEVELS) {
        // Two drives of one name come up in the other order; and another drive with another card's roll at the same place.
        const w = place(FOUR, 'T005'), hurtB = (to) => to.startsWith(w.drive) && /B\.MOV$/.test(to), low = o.mode === 'fast' || o.mode === 'normal';
        const R = low ? await (async () => { fs.renameSync = (a, b) => { if (String(a).endsWith('.ingesto-part') && hurtB(String(b))) throw Object.assign(new Error('EIO'), { code: 'EIO' }); realRename(a, b); }; try { return await run(w, { ...O, ...o }, both(w)); } finally { fs.renameSync = realRename; } })() : await during(to => { if (hurtB(to)) flip(to); }, () => run(w, { ...O, ...o }, both(w)));
        show(w, R); const change = () => { realRename(w.drive, w.drive + '-x'); realRename(w.backup, w.drive); realRename(w.drive + '-x', w.backup); };
        change(); const had = JSON.stringify([H.snapshotTree(w.drive), H.snapshotTree(w.backup)]), got = state(w, await remedy(), true); const same = JSON.stringify([H.snapshotTree(w.drive), H.snapshotTree(w.backup)]) === had; change();
        eq([got[0], got[1], got[2], got[5], groups(), same], ['failed', false, false, '\u21bb Re-copy 1 file', ['Not written again, something is in the way'], true], label + ': the drives have changed places: nothing is written, not one byte');
        const twice = state(w, await remedy(), true); eq([twice[0], whole(w, R[0])], ['partial', true], label + ': in their places again: copied');
        const other = path.join(R[0].destPath, 'DCIM/B.MOV'); fs.writeFileSync(other, 'another card'); show(w, R); const k = state(w, await remedy(), true), again2 = state(w, await remedy(), true);
        eq([k[0], again2[0], fs.readFileSync(other, 'utf8')], ['failed', 'failed', 'another card'], label + ': a file of another card there is not replaced, on the second press either');
      }
      {
        // What the run itself left under the real name is replaced: a bad copy that could not be set aside, and one of a stopped re-copy.
        const w = place(FOUR, 'T006'), R = await (async () => { fs.renameSync = (a, b) => { if (/ingesto-failed/.test(String(b))) throw Object.assign(new Error('EIO'), { code: 'EIO' }); realRename(a, b); if (String(a).endsWith('.ingesto-part') && /B\.MOV$/.test(b)) flip(String(b)); }; try { return await run(w, O); } finally { fs.renameSync = realRename; } })(); show(w, R);
        eq([R[0].errorList.some(e => e.notQuarantined), state(w, await remedy(), true)[0], whole(w, R[0])], [true, 'partial', true], 'a bad copy the first run could not set aside: replaced');
        const x = place(FOUR, 'T007'), X = await during(hurt(/[BC]\.MOV$/), () => run(x, O)); show(x, X); let c = 0;
        const stop = await during(() => { if (++c === 1) call('cancel-copy'); }, () => again(x, X[0])); show(x, [stop], true);
        const left = ['B', 'C'].filter(f => fs.existsSync(path.join(X[0].destPath, 'DCIM', f + '.MOV')));
        eq([stop.canceled, left.length, state(x, await remedy(), true)[0], whole(x, X[0])], [true, 1, 'partial', true], 'a copy that a stopped re-copy left there: replaced');
      }

      console.log('\n3  why a file was not copied again');
      for (const [label, o] of LEVELS) {
        const w = place(FOUR, 'T008'), R = await eio(/B\.MOV$/, () => run(w, { ...O, ...o })); show(w, R);
        realRename(w.card, w.card + '-out'); const out = state(w, await remedy(), true), g = groups(); realRename(w.card + '-out', w.card);
        eq([out.slice(0, 6), g], [['failed', false, false, 'THE CARD IS NOT / CONNECTED', KEEP + ' Put the card in and re-copy again.', '\u21bb Re-copy 1 file'], ['The card is not connected']], label + ': the card is not in the reader');
        // It drops out while it is listed, or at the first sample.
        for (const when of ['listed', 'sampled']) {
          const rd = fs.promises.readdir, open = fs.promises.open; let off = false; const pull = () => { if (!off) { off = true; realRename(w.card, w.card + '-out'); } };
          fs.promises.readdir = async function (d) { const x = await rd.apply(this, arguments); if (when === 'listed' && String(d) === w.card) pull(); return x; };
          fs.promises.open = function (f) { if (when === 'sampled' && String(f).startsWith(w.card)) pull(); return open.apply(this, arguments); };
          let r1; try { r1 = await remedy(); } finally { fs.promises.readdir = rd; fs.promises.open = open; if (off) realRename(w.card + '-out', w.card); }
          eq([off, state(w, r1, true)[3], groups()], [true, 'THE CARD IS NOT / CONNECTED', ['The card is not connected']], label + ': it drops out while it is ' + when + ': not another card');
        }
        // A folder of it does not answer, and the clip is in there; the samples are outside.
        const y = place({ 'A/A.MOV': 100000, 'A/C.MOV': 95000, 'A/D.MOV': 92000, 'B/B.MOV': 9000 }, 'T009'), Y = await eio(/B\.MOV$/, () => run(y, { ...O, ...o })); show(y, Y); Y.forEach(r => { r.sameCard.proven = r.sameCard.proven.filter(p => p.rel !== 'B/B.MOV'); }); show(y, Y);
        const rd = fs.promises.readdir; fs.promises.readdir = function (d) { return String(d) === path.join(y.card, 'B') ? Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' })) : rd.apply(this, arguments); };
        let q; try { q = await remedy(); } finally { fs.promises.readdir = rd; }
        const s1 = state(y, q, true); eq([s1[0], s1[3], s1[5], groups()], ['failed', 'PART OF THIS CARD / COULD NOT BE READ', '\u21bb Re-copy 1 file', ['Part of the card could not be read at all', 'Could not be looked for']], label + ': its folder could not be listed: not called deleted, offered again');
        // Another card without a single file.
        show(w, R); realRename(w.card, w.card + '-out'); fs.mkdirSync(w.card); const e1 = state(w, await remedy(), true), ge = groups(); fs.rmdirSync(w.card); realRename(w.card + '-out', w.card);
        eq([e1.slice(3, 6), ge], [[NOTHING, KEEP + ' Put in the card of the first run and re-copy again.', '\u21bb Re-copy 1 file'], ['Not known to be the same card']], label + ': an empty card: no drive is blamed');
        const m = state(w, await remedy(), true); eq([m[0], whole(w, R[0])], ['partial', true], label + ': the right card after all of that: copied');
      }
      {
        // The only clip was still being written during the first run.
        const w = place({ 'DCIM/B.MOV': 90000 }, 'T010'), open = fs.promises.stat, clip = path.join(w.card, 'DCIM/B.MOV'); let grown = false;
        const cr = fs.createReadStream; const R = await (async () => { const r = fs.renameSync; const op = fs.openSync; fs.openSync = function (f) { if (String(f).endsWith('.ingesto-part') && !grown) { grown = true; fs.appendFileSync(clip, 'more'); } return op.apply(this, arguments); }; const cw = fs.createWriteStream; fs.createWriteStream = function (f) { if (String(f).endsWith('.ingesto-part') && !grown) { grown = true; fs.appendFileSync(clip, 'more'); } return cw.apply(this, arguments); }; try { return await run(w, O); } finally { fs.openSync = op; fs.createWriteStream = cw; fs.renameSync = r; } })();
        show(w, R); const got = state(w, await remedy(), true);
        eq([grown, /changed on the card/.test(R[0].errorList[0].error), R[0].sameCard.proven, got.slice(3, 6)], [true, true, [], [NOTHING, KEEP + ' Offload it again.', '']], 'a clip still being written in the first run is no sample: the card is not called another one');
      }
      {
        // Re-copy while the panel offloads: refused before anything is tried.
        const w = place(FOUR, 'T011'), R = await during(hurt(/B\.MOV$/), () => run(w, O)); show(w, R);
        const flow = vm.createContext(Object.assign({}, { console: { error() {} }, S: win.S, open: true, notes: [], shown: 0, block: [] })); let tries = 0;
        const box = { classList: { add() { flow.open = true; }, remove() { flow.open = false; } } };
        Object.assign(flow, { document: { getElementById: (id) => id === 'sum-ov' ? box : id === 's-notes' ? { lastElementChild: null } : Object.assign(el(), {}) }, updateBtn() {}, setIngestLock(x) { flow.lock = x; }, tfInitFromGroups() {}, setCenterView() {}, resetSpark() {}, dismissStopAsk() {}, tfExit() {}, addSummaryNote: (x) => flow.notes.push(x.text), showSummary: (r, o) => { flow.shown++; flow.got = [r, o]; },
          window: { ingesto: { setPowerBlock: (x) => flow.block.push(x), recopyFailed: async () => { tries++; throw new Error("Error invoking remote method 'recopy-failed': Error: another ingest is already running"); } } } });
        vm.runInContext(SRC.extractFn(SRC.RENDERER, 'recopyFailed').replace(/^function/, 'async function'), flow); const had = JSON.stringify(win.S._failedGroups);
        await flow.recopyFailed();
        eq([tries, flow.open, flow.shown, flow.notes, JSON.stringify(win.S._failedGroups) === had, win.S.copying, flow.lock, flow.block], [1, true, 0, ['Another offload is running. Re-copy when it has ended.'], true, false, false, [true, false]], 'another offload is running: the window stays as it was and says so'); told(flow.notes[0]);
        // The second of two is refused: that one is named with its reason, and no drive is blamed.
        const z = place(FOUR, 'T012'), Z = await during(hurt(/B\.MOV$/), () => run(z, O, both(z))); show(z, Z); let k = 0;
        flow.window.ingesto.recopyFailed = async (g) => { if (k++) throw new Error('another ingest is already running'); return again(z, Z[0]); }; await flow.recopyFailed();
        const st = state(z, plain(flow.got[0]), true); eq([st[0], st[3], st[4], st[5], groups()], ['failed', 'PART OF THIS CARD / WAS NOT COPIED', KEEP + ' Re-copy again.', '\u21bb Re-copy 1 file', ['Not copied again']], 'refused after the first drive: the other one is still open, and it says why');
      }
      eq([...untold], [], 'every title, lead and note of these states is there in French and Chinese');
    }
  },
  async 4() {
    console.log('\n4  report and CSV of a delivered roll');
    const made = place(), [first] = await run(made);
    const finish = async (o, stop) => {
      const w = deliver(first), proj = path.join(w.drive, 'NIGHT'); fs.mkdirSync(proj); let k = 0;
      const R = await during(() => { if (stop && ++k === 4) call('cancel-copy'); }, () => run(w, o, [proj]));
      const f = await F.finishRoll({ results: R, summary: { kind: o.mode === 'fast' ? 'copied' : 'verified', title: 'x', lead: '' }, project: 'NIGHT', roll: 'R001', shootDate: '2026-01-15', dayNo: '01', source: { path: w.card, name: 'R001' }, startedAt: Date.now() - 1000, endedAt: Date.now(), media: 'camera' },
        { userData: H.fresh('ud-' + n), runDests: [{ path: proj, name: 'drive' }], mode: o.mode || 'pro', fontUrl: '', appVersion: '1', notify: () => true });
      return { manifest: /<dt>Manifest<\/dt><dd>([\s\S]*?)<\/dd>/.exec(read(f.reports.rollHtml))[1], hash: read(f.reports.rollCsv).split('\n').filter(l => l.startsWith('DCIM/A.MOV')).map(l => l.split(',')[3]).join() };
    };
    eq(await finish({ mode: 'fast', ...NONE }), { manifest: 'None (not verified)', hash: '' }, '"Copy only": no manifest, no checksum');
    eq(await finish({}, true), { manifest: 'None (not verified)', hash: '' }, 'stopped before the read-back: none either');
    const v = await finish({}); ok(v.manifest.startsWith('ASC MHL') && /^[0-9a-f]{16}$/.test(v.hash), 'verified: ours');
  },
  async 5() {
    console.log('\n5  a dotless i');
    const w = place({ 'A/kay\u0131t.MOV': 'one', 'A/kayit.MOV': 'two' }), [r] = await run(w);
    eq([r.refused, r.success, r.copiedFiles], [false, true, 2], 'beside an i: the card is taken');
    ok(nameKey('\u0130x') === nameKey('i\u0307x') && nameKey('\u0131') !== nameKey('I'), 'the capital with a dot has its key as before');
  },
  async 6() {
    console.log('\n6  a roll name that ends in a sigma');
    const N = '\u03A1\u039F\u039B\u039F\u03A3', w = place({ 'A.MOV': 'one' }, N), [r] = await run(w);
    eq(await verify(r.destPath), { ok: true, list: N + '.xxh', all: true, corrupted: [], missing: [], extra: [] }, 'Verify knows our lists');
    const x = place({ 'A.MOV': 'one', [N + '.xxh']: 'card list' }, N), [q] = await run(x);
    eq([q.success, read(q.destPath, N + '.xxh'), fs.existsSync(path.join(q.destPath, N + '.offload.xxh'))], [true, 'card list', true], 'the list of the card stays, ours stands beside it');
  },
  async 7() {
    console.log('\n7  a card that cannot say whose list it is');
    const failing = async () => { const w = place(), [r] = await during(to => { if (/B\.MOV$/.test(to)) flip(to); }, () => run(w, { cksumMhl: false, ascMhl: false })); return { w, r, list: path.join(r.destPath, 'R001.xxh') }; };
    {
      const { w, r, list } = await failing(), before = read(list), f = path.join(w.card, 'R001.xxh');
      fs.writeFileSync(f, 'x'.repeat(before.length)); fs.chmodSync(f, 0);
      const a = await again(w, r); fs.chmodSync(f, 0o644);
      eq([a.failedFiles, a.sidecarFailed, read(list) === before], [[], ['checksum list'], true], 'no answer: the list is left as it is, and said to be missing');
    }
    {
      const { w, r, list } = await failing(), a = await again(w, r);
      eq([a.success, a.sidecarFailed, /DCIM\/B\.MOV/.test(read(list))], [true, [], true], 'the card has none: ours is written anew, nothing to say');
    }
    {
      const { w, r, list } = await failing(); fs.symlinkSync('gone', path.join(w.card, 'R001.xxh'));
      const a = await again(w, r); eq([a.sidecarFailed, /DCIM\/B\.MOV/.test(read(list))], [[], true], 'a link that leads nowhere brought nothing: the same');
    }
  },
  async 8() {
    console.log('\n8  made-up XML');
    const quick = async (label, fn) => { const t = Date.now(), v = await fn(), ms = Date.now() - t; ok(ms < 1000, label + ' (' + ms + ' ms)'); return v; };
    const N = 40000, root = '<ascmhldirectory xmlns="a">', end = '</ascmhldirectory>', E1 = [{ rel: 'A.MOV', hash: '0123456789abcdef', size: 3, mtimeMs: 1e12 }];
    const history = (chain, mhl) => { const roll = path.join(H.fresh('xml-' + (++n)), 'R001'), dir = path.join(roll, 'ascmhl'); fs.mkdirSync(dir, { recursive: true }); if (chain) fs.writeFileSync(path.join(dir, 'ascmhl_chain.xml'), chain); if (mhl) fs.writeFileSync(path.join(dir, '0001_x.mhl'), mhl); return roll; };
    for (const [label, x] of [['<!--', root + '<!--'.repeat(N) + end], ['<hashlist>', root + '<hashlist>'.repeat(N) + end], ['<path in one row', root + '<hashlist sequencenr="1">' + '<path '.repeat(N) + '</hashlist>' + end], ['spaces', ' '.repeat(N) + 'x' + end]]) {
      const roll = history(x), meta = {};
      await quick('an index full of ' + label, () => M.writeAscMhl(roll, 'xxh64', E1, meta));
      ok(meta.setAside === 'ascmhl_chain.unreadable.xml' && read(roll, 'ascmhl', meta.setAside) === x, '  taken for damaged, kept as it was');
    }
    const row = (i) => `<hashlist sequencenr="${i}"><path>${i}.mhl</path><c4>c4${'1'.repeat(88)}</c4></hashlist>`;
    {
      const x = root + Array.from({ length: 32000 }, (_, i) => row(i + 1)).join('') + end, roll = history(x), meta = {};
      await M.writeAscMhl(roll, 'xxh64', E1, meta); ok(x.length > 4 * 1024 * 1024 && !!meta.setAside, 'an index above 4 MB is taken for damaged');
      const y = '\uFEFF<?xml version="1.0" encoding="UTF-8"?>\n<!-- a > b -->\n' + root + '\n' + row(1) + '<!-- x -->\n' + row(2) + '\n' + end + '\n', r2 = history(y), m2 = {};
      await M.writeAscMhl(r2, 'xxh64', E1, m2); const now = read(r2, 'ascmhl', 'ascmhl_chain.xml');
      ok(!m2.setAside && now.startsWith(y.slice(0, y.indexOf(end))) && /sequencenr="3"/.test(now), 'a good one with comments is continued');
    }
    const open = '<hashlist>' + '<path size="1" lastmodificationdate="2026-01-01T00:00:00Z">'.repeat(N) + '</hashlist>', hashes = '<hashlist>' + '<hash><path>'.repeat(N) + '</hashlist>';
    for (const [label, x] of [['<path>', open], ['<hash>', hashes]]) {
      const roll = history(null, x);
      await quick('a manifest full of ' + label + ', coverage', () => M.makeManifestHas().has(roll, 'A.MOV'));
      await quick('  the project', () => P.readAscMhlEntries(roll));
      await quick('  the report', () => RP.manifestHashes(roll));
    }
    const roll = H.fresh('xml-mhl/R001');
    for (const x of ['<hashlist>' + '<hash>'.repeat(N * 2) + '</hashlist>', '<hashlist><hash>' + '<file>'.repeat(N) + '</hash></hashlist>']) { fs.writeFileSync(path.join(roll, 'R001.mhl'), x); await quick('an MHL full of ' + x.slice(-30, -18), () => M.readMHLFile(roll)); }
  },
  async 9() {
    console.log('\n9  a folder with the name of a list');
    for (const [label, dir, want] of [['R001.xxh', 'R001.xxh', 'R001.offload.xxh'], ['R001.offload.xxh', 'R001.offload.xxh', 'R001.offload-2.xxh']]) {
      const w = place({ 'A.MOV': 'one', [dir + '/B.MOV']: 'two' }), [r] = await run(w);
      eq([r.success, r.sidecarFailed], [true, []], 'a card with a folder ' + label + ': every list written');
      eq(await verify(r.destPath), { ok: true, list: want, all: true, corrupted: [], missing: [], extra: [] }, '  and Verify finds it');
    }
    const w = place({ 'A.MOV': 'one' }); fs.mkdirSync(path.join(w.card, 'R001.xxh'));
    const [r] = await run(w, { copyEmpty: true }); eq([r.sidecarFailed, fs.existsSync(path.join(r.destPath, 'R001.offload.xxh'))], [[], true], 'an empty one too');
    const f = place({ 'A.MOV': 'one', 'R001.xxh/B.MOV': 'two' }), [q] = await run(f, { mode: 'fast', ...NONE });
    ok(!M.makeManifestHas().any(q.destPath), 'a roll with such a folder alone has no list');
  },
};
(async () => {
  for (const k of Object.keys(parts)) if (!process.env.ONLY || process.env.ONLY === k) { try { await parts[k](); } catch (e) { ok(false, 'part ' + k + ' ended with an error: ' + (e && e.stack || e)); } }
  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
