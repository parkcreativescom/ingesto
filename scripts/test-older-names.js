#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Names and entries that lost a clip or held the app (src/main/engine.js):
//   B1  two names that are one on the drive: Reorganize keeps both, without it the card
//       is refused before the first byte (OF-E3), and PF-E10 compares the same way
//   B2  "Copy failed files again" after Reorganize, for a name with two dots in it
//   B5  the same, when a folder of the roll or the temporary file has become a link
//   B6  a pipe and a link to a folder are errors of that entry, never opened
//   B7  a stopped card with such an entry can still be resumed at the next Start
//   B8  a name with a line break is an error of that entry
//
//   node scripts/test-older-names.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const H = require('./lib/harness');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
process.exitCode = 1;          // a test that ends before its last line has failed
if (path.sep !== '/') { console.log('No such names and no pipes here: nothing to test.'); process.exit(0); }
const { call } = H.loadMain({ version: 'test-older' });

const LEVELS = [['PRO', { mode: 'pro', proDoubleRead: true }], ['SECURE', { mode: 'slow' }], ['SIZE CHECK', { mode: 'normal' }], ['FAST', { mode: 'fast' }]];
const REORG = { fileFilter: { extCat: { mov: 'VIDEO', wav: 'AUDIO' }, copyEmpty: false, reorganize: true } };
let n = 0;
function place(files) { const W = H.fresh('case-' + (++n)), at = (...p) => path.join(W, ...p); for (const d of ['card', 'drive', 'home']) fs.mkdirSync(at(d)); H.card(at('card'), files); return { at, card: at('card'), drive: at('drive') }; }
const request = (w, o) => ({ sources: [{ name: 'CARD', path: w.card, counter: '001' }], destinations: [{ name: 'DRIVE', path: w.drive }],
  options: Object.assign({ mode: 'slow', proAlgo: 'xxh128', proDoubleRead: false, folderTemplate: '{counter}_{cardname}', skipKeys: [], writeSentinel: false, writeChecksum: true, cksumList: true, cksumMhl: false, ascMhl: false, fileFilter: null }, o) });
const start = async (w, o) => (await call('start-copy', request(w, o)))[0];
const again = async (w, r, files, o) => call('recopy-failed', Object.assign({ sourcePath: w.card, sourceName: 'CARD', destPath: r.destPath, destName: 'DRIVE', destIndex: 0, mode: 'slow', files, destRelMap: r.failedMap, quarantined: r.quarantinedPaths, sameCard: r.sameCard || await H.sameCard(w.card, files) }, o));
const read = (...p) => { try { return fs.readFileSync(path.join(...p), 'utf8'); } catch (_) { return null; } };
// Every file of a roll with its text, but for the checksum list.
function holds(dir) { const out = {}; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (!/\.(xxh\w*|md5)$/.test(e.name)) out[path.relative(dir, p)] = read(p); } })(dir); return out; }
const texts = (dir) => JSON.stringify(Object.values(holds(dir)).sort());
const errorsOf = (r, file) => r.errorList.filter(e => e.file === file).map(e => e.error);
// A card that tells capitals apart, on a disk that does not: `extra` also stands in its listing.
async function alsoListed(dir, extra, fn) {
  const real = fs.promises.readdir;
  fs.promises.readdir = async (d, ...a) => { const v = await real.call(fs.promises, d, ...a); if (d !== dir) return v; const like = v.find(e => e.isFile()); return v.concat(extra.map(name => Object.create(like, { name: { value: name } }))); };
  try { return await fn(); } finally { fs.promises.readdir = real; }
}
const nothing = (w) => fs.readdirSync(w.drive).length === 0;
const E1 = '\u00c9t\u00e9.MOV', E2 = 'E\u0301te\u0301.MOV';     // one name, stored in two ways

// A pipe, in a process of its own: whoever opens it waits for ever.
async function pipe() {
  const w = place({ 'DCIM/A.MOV': 'a clip' }); spawnSync('mkfifo', [path.join(w.card, 'DCIM', 'P.MOV')]);
  fs.symlinkSync('P.MOV', path.join(w.card, 'DCIM', 'Q.MOV'));
  const r = await start(w, { mode: process.argv[3] });
  fs.writeSync(1, '\n' + JSON.stringify({ r, holds: holds(r.destPath) })); H.cleanup(); process.exit(0);
}

(async () => {
  if (process.argv[2] === '--pipe') return pipe();
  for (const [label, o] of LEVELS) {
    console.log('\nB1, two names that are one on the drive, ' + label);
    {
      const w = place({ ['100/' + E1]: 'first', ['101/' + E2]: 'second!', '100/Stra\u00dfe.MOV': 'third', '101/STRASSE.MOV': 'fourth', '102/\u00c9t\u00e9_2.MOV': 'fifth' });
      const r = await start(w, Object.assign({}, o, REORG));
      ok(r.success === true && r.copiedFiles === 5 && texts(r.destPath) === JSON.stringify(['fifth', 'first', 'fourth', 'second!', 'third']), 'Reorganize: every clip is on the drive under a name of its own: ' + Object.keys(holds(r.destPath)).join(', '));
    }
    {
      const w = place({ 'DCIM/A.MOV': 'first', 'DCIM/B.MOV': 'x' });
      const r = await alsoListed(w.at('card', 'DCIM'), ['a.MOV'], () => start(w, o)), e = (r.errorList[0] || {}).error;
      ok(r.refused === true && r.refusalCode === 'OF-E3' && e === 'This card holds 2 files whose names are the same on most drives (DCIM/A.MOV and DCIM/a.MOV). Nothing was written.', 'capitals: refused, both names said: ' + e);
      ok(r.success === false && r.errorList[0].refused === true && r.refusalData.card === 'CARD' && r.refusalData.count === 2 && nothing(w), 'capitals: nothing is written');
    }
    {
      const w = place({ 'C1.MOV': 'clip', 'c1.mov.INGESTO-PART': 'other' }), r = await start(w, o);
      ok(r.refused === true && r.refusalCode === 'PF-E10' && nothing(w), 'C1.MOV beside c1.mov.INGESTO-PART: refused (' + (r.refusalCode || r.copiedFiles + ' copied') + ')');
    }
  }

  console.log('\nB1, how many names are said, and what is not refused');
  {
    const w = place(Object.fromEntries('ABCDE'.split('').map(c => [c + '.MOV', c])));
    const r = await alsoListed(w.card, ['a.MOV', 'b.MOV', 'c.MOV', 'd.MOV'], () => start(w)), e = (r.errorList[0] || {}).error;
    ok(e === 'This card holds 8 files whose names are the same on most drives (A.MOV and a.MOV, B.MOV and b.MOV, C.MOV and c.MOV). Nothing was written.', 'four pairs, three of them said: ' + e);
    const w2 = place({ '100/C.MOV': '1', '101/C.MOV': '2', '101/c_2.MOV': '3', '100/C.XML': '4' }), a = await start(w2), b = await start(Object.assign(w2, { drive: w2.at('home') }), REORG);
    ok(a.success === true && a.copiedFiles === 4, 'the same name in two folders is an ordinary card');
    ok(b.success === true && texts(b.destPath) === '["1","2","3"]', 'Reorganize with a card that has a _2 of its own: ' + Object.keys(holds(b.destPath)).join(', '));
  }

  console.log('\nB1, only what is new: a file that is passed over');
  {
    const key = (w, rel) => { const s = fs.statSync(path.join(w.card, rel)); return rel + '|' + s.size + '|' + Math.floor(s.mtimeMs / 1000); };
    const bare = { mode: 'fast', writeChecksum: false, cksumList: false };
    const w = place({ 'A.MOV': 'first' }), r = await alsoListed(w.card, ['a.MOV'], () => start(w, Object.assign({ skipKeys: [key(w, 'A.MOV')] }, bare)));
    ok(r.success === true && r.copiedFiles === 1 && r.skippedFiles === 1, 'its copy is in another roll: the other one is copied');
    for (const [label, first, more, listed, code] of [['a clip whose temporary name it has', 'x.mov.ingesto-part', { 'X.MOV': 'new' }, [], 'PF-E10'], ['a file with the same name', 'x.ingesto-part', {}, ['X.ingesto-part'], 'OF-E3']]) {
      const v = place({ [first]: 'the only copy' }), r1 = await start(v, bare), copy = path.join(r1.destPath, first);
      const old = Date.now() / 1000 - 600; fs.utimesSync(copy, old, old); H.card(v.card, more);
      const r2 = await alsoListed(v.card, listed, () => start(v, Object.assign({ skipKeys: [key(v, first)] }, bare)));
      ok(r1.success === true && r2.refused === true && r2.refusalCode === code && read(copy) === 'the only copy', 'its copy is in this folder, and ' + label + ' is new: refused, the copy stays (' + (r2.refusalCode || 'not refused') + ')');
    }
  }

  // The copy of `rel` is spoiled at its last rename: the read-back finds it.
  async function spoiled(w, rel, o) {
    const real = fs.renameSync;
    fs.renameSync = (from, to) => { real(from, to); if (String(to).endsWith('/' + rel) && String(from).endsWith('.ingesto-part')) { const b = fs.readFileSync(to); b[0] ^= 255; fs.writeFileSync(to, b); } };
    try { return await start(w, o); } finally { fs.renameSync = real; }
  }

  console.log('\nB2, copy failed files again after Reorganize, two dots in the name');
  for (const mode of ['slow', 'pro']) {
    const w = place({ '100/A..1.MOV': 'clip one', 'VIDEO/A..1.MOV': 'clip two' }), r = await spoiled(w, 'VIDEO/A..1_2.MOV', Object.assign({}, REORG, { mode }));
    ok(r.success === false && r.failedMap['VIDEO/A..1.MOV'] === 'VIDEO/A..1_2.MOV', mode + ': the second clip failed its check');
    const r2 = await again(w, r, r.failedFiles, { mode, proAlgo: 'xxh128' }), have = JSON.stringify(holds(r.destPath));
    ok(r2.success === true && have === JSON.stringify({ 'VIDEO/A..1.MOV': 'clip one', 'VIDEO/A..1_2.MOV': 'clip two' }), mode + ': copied again, both clips are there: ' + have);
  }
  {
    const w = place({ 'S/A.MOV': 'clip' }), r = await start(w);
    for (const to of ['../../home/mine.txt', '..\\..\\home\\mine.txt', 'S/../../../home/mine.txt', w.at('home', 'mine.txt')]) await again(w, r, ['S/A.MOV'], { destRelMap: { 'S/A.MOV': to } });
    ok(fs.readdirSync(w.at('home')).length === 0 && read(r.destPath, 'S/A.MOV') === 'clip', 'a place out of the roll is still not taken');
    const v = place({ '100/A.MOV': 'one', '101/A.MOV': 'two' }), s = await start(v, REORG), had = JSON.stringify(holds(s.destPath));
    const t = await again(v, s, ['100/A.MOV', '101/A.MOV'], { destRelMap: { '100/A.MOV': 'VIDEO/A.MOV', '101/A.MOV': 'VIDEO/a.mov' } });
    ok(t.refused === true && t.refusalCode === 'OF-E3' && JSON.stringify(holds(s.destPath)) === had, 'two files asked for with one place: refused, the roll is as it was (' + (t.refusalCode || 'not refused') + ')');
  }

  console.log('\nB5, copy failed files again, with a link in the roll');
  const FOLDER = 'not copied, because its folder on the drive is a link.', OUT = 'not copied, because its folder on the drive leads out of this roll.';
  const PART = 'not copied, because a link or something else that is not an ordinary file has the name of its temporary file on the drive (X.MOV.ingesto-part).';
  for (const [label, make, why] of [
    ['the folder is a link out of the roll', (w, S) => { fs.renameSync(S, w.at('gone')); fs.symlinkSync(w.at('home'), S); }, OUT],
    ['the folder above it is one', (w, S) => { fs.renameSync(path.dirname(S), w.at('gone')); fs.mkdirSync(w.at('home', 'S')); fs.symlinkSync(w.at('home'), path.dirname(S)); }, OUT],
    ['the folder is a link to another one of the roll', (w, S) => { fs.renameSync(S, w.at('gone')); fs.symlinkSync('T', S); }, FOLDER],
    ['the folder is a link to nothing', (w, S) => { fs.renameSync(S, w.at('gone')); fs.symlinkSync('NONE', S); }, FOLDER],
    ['the temporary file is a link', (w, S) => fs.symlinkSync(w.at('home', 'X.MOV'), path.join(S, 'X.MOV.ingesto-part')), PART],
    ['the temporary file is a hard link', (w, S) => fs.linkSync(w.at('home', 'X.MOV'), path.join(S, 'X.MOV.ingesto-part')), PART],
  ]) {
    const w = place({ 'D/S/X.MOV': 'from the card', 'D/T/X.MOV': 'another clip', 'OTHER.MOV': 'other' }), r = await start(w);
    H.card(w.at('home'), { 'X.MOV': 'mine' }); make(w, path.join(r.destPath, 'D/S'));
    fs.unlinkSync(path.join(r.destPath, 'OTHER.MOV')); if (why === PART) fs.unlinkSync(path.join(r.destPath, 'D/S/X.MOV'));
    const part = path.join(r.destPath, 'D/S/X.MOV.ingesto-part'), had = why === PART ? fs.lstatSync(part).ino : 0;
    const r2 = await again(w, r, ['D/S/X.MOV', 'OTHER.MOV'], { destRelMap: {} });
    const home = JSON.stringify(holds(w.at('home')));
    ok(home === '{"X.MOV":"mine"}' && (why === OUT || read(r.destPath, 'D/T/X.MOV') === 'another clip'), label + ': no other file is written to: ' + home);
    ok(r2.success === false && r2.errors === 1 && errorsOf(r2, 'D/S/X.MOV').join() === why && r2.failedFiles.join() === 'D/S/X.MOV' && r2.failedMap['D/S/X.MOV'] === 'D/S/X.MOV', label + ': an error of that file: ' + errorsOf(r2, 'D/S/X.MOV'));
    ok(read(r.destPath, 'OTHER.MOV') === 'other' && (!had || fs.lstatSync(part).ino === had), label + ': the other file is copied, the link is left alone');
  }
  {
    const w = place({ 'S/X.MOV': 'from the card' }), r = await start(w);
    fs.rmSync(path.join(r.destPath, 'S'), { recursive: true }); const a = await again(w, r, ['S/X.MOV']);
    fs.unlinkSync(path.join(r.destPath, 'S/X.MOV')); fs.writeFileSync(path.join(r.destPath, 'S/X.MOV.ingesto-part'), 'half'); const b = await again(w, r, ['S/X.MOV']);
    ok(a.success === true && b.success === true && JSON.stringify(holds(r.destPath)) === '{"S/X.MOV":"from the card"}', 'a folder that is gone and a half file left behind: copied as before');
    fs.unlinkSync(path.join(r.destPath, 'S/X.MOV')); fs.symlinkSync(w.drive, w.at('way')); const c = await again(w, r, ['S/X.MOV'], { destPath: path.join(w.at('way'), path.basename(r.destPath)) });
    ok(c.success === true, 'a drive reached through a link: copied as before');
  }

  console.log('\nB6, only ordinary files');
  const PIPE = 'not copied, because it is not an ordinary file.', DIRLINK = 'not copied, because it is a link to a folder.';
  for (const [label, o] of LEVELS) {
    const c = spawnSync(process.execPath, [__filename, '--pipe', o.mode], { env: Object.assign({}, process.env, { INGESTO_STALL_MS: '3000' }), encoding: 'utf8', timeout: 12000, killSignal: 'SIGKILL' });
    let v = null; try { v = JSON.parse(c.stdout.split('\n').pop()); } catch (_) {}
    ok(!!v && v.r.success === false && v.r.errors === 2 && errorsOf(v.r, 'DCIM/P.MOV').join() === PIPE && errorsOf(v.r, 'DCIM/Q.MOV').join() === PIPE && JSON.stringify(v.holds) === '{"DCIM/A.MOV":"a clip"}', label + ', a pipe and a link to it: named, the clip is copied' + (v ? '' : ' (no answer)'));
  }
  {
    const w = place({ 'DCIM/A.MOV': 'a clip' }); fs.symlinkSync('DCIM', path.join(w.card, 'LINK')); fs.symlinkSync('A.MOV', path.join(w.card, 'DCIM/B.MOV'));
    const r = await start(w);
    ok(r.success === false && r.errors === 1 && errorsOf(r, 'LINK').join() === DIRLINK && r.errorList[0].notTaken === true && r.failedFiles.length === 0, 'a link to a folder of the card: ' + errorsOf(r, 'LINK'));
    ok(JSON.stringify(holds(r.destPath)) === '{"DCIM/A.MOV":"a clip","DCIM/B.MOV":"a clip"}', 'a link to a file of the card is copied as before');
  }

  console.log('\nB7, resume for a card with a refused entry');
  {
    const files = Object.fromEntries([1, 2, 3, 4].map(i => ['DCIM/C' + i + '.MOV', 'clip ' + i])), w = place(files);
    fs.symlinkSync('DCIM', path.join(w.card, 'LINK')); fs.writeFileSync(path.join(w.card, 'A\\B.MOV'), 'x');
    const real = fs.createReadStream, req = request(w), rel = '001_CARD';
    fs.createReadStream = function (p) { if (String(p).endsWith('C3.MOV')) call('cancel-copy'); return real.apply(this, arguments); };
    let r; try { r = await start(w); } finally { fs.createReadStream = real; }
    const probe = () => call('resume-probe', { source: req.sources[0], destinations: req.destinations, options: req.options, relFolder: rel });
    const p = await probe();
    ok(r.canceled === true && r.resumable === true && p.ok === true, 'stopped: Start may offer to resume it' + (p.ok ? '' : ': ' + p.why));
    fs.mkdirSync(path.join(w.card, 'SHUT')); fs.chmodSync(path.join(w.card, 'SHUT'), 0);
    const q = await probe(); fs.chmodSync(path.join(w.card, 'SHUT'), 0o755); fs.rmdirSync(path.join(w.card, 'SHUT'));
    ok(q.ok === false && q.why === 'unreadable', 'a card with a folder that cannot be read: refused as before (' + q.why + ')');
    req.sources[0].resume = { relFolder: rel }; const [r2] = await call('start-copy', req);
    ok(r2.resumed === true && r2.copiedFiles === 4 && r2.errors === 2 && r2.success === false && texts(r2.destPath) === JSON.stringify(Object.values(files)), 'resumed: every clip is there, the two entries are named, not a success');
  }

  console.log('\nB8, a line break in a name');
  for (const [label, o] of LEVELS) {
    const WHY = 'not copied, because its name has a line break. Copy it by hand.', bad = ['A\nB.MOV', 'A\rB.MOV', 'A\u2028B.MOV', 'A\u2029B.MOV', 'Icon\r'].map(x => 'DCIM/' + x);
    const w = place(Object.assign({ 'DCIM/A.MOV': 'a clip', 'one\ntwo/C.MOV': 'x', 'S/Icon\r': '', 'Icon\r': '' }, Object.fromEntries(bad.map(b => [b, 'x'])))), r = await start(w, o);
    ok(r.success === false && r.errors === 6 && bad.every(b => errorsOf(r, b).join() === WHY) && errorsOf(r, 'one\ntwo').join() === 'this folder was ' + WHY && r.errorList.every(e => e.notTaken), label + ': each one is named as on the card, with its reason');
    ok(JSON.stringify(holds(r.destPath)) === '{"DCIM/A.MOV":"a clip"}', label + ': the clip is copied, nothing else');
    if (o.mode === 'slow') { const v = await call('verify-folder', r.destPath); ok(v.matched === 1 && v.missing.length === 0 && v.extra.length === 0 && v.corrupted.length === 0, 'a later check of the folder finds nothing wrong'); }
    if (o.mode === 'pro') { const v = place({ 'A.MOV': 'a clip', '.ingesto.json.a\nb': 'x' }), s = await start(v, o); ok(s.success === false && errorsOf(s, '.ingesto.json.a\nb').join() === 'not copied, because this app uses that name for its own files. Copy it by hand.', "one beside the app's own names is named too"); }
    if (o.mode === 'fast') {
      const v = place({ 'DCIM/A.MOV': 'a clip', 'Icon\r': '', 'S/Icon\r': '' }), s = await start(v, o);
      ok(s.success === true && s.errors === 0 && s.copiedFiles === 1, "the Finder's empty Icon file is passed over without a word");
      const ctx = vm.createContext({}); vm.runInContext(['humanErrno', 'isUnlistedFolder', 'isSmbSignature', 'unlistedReason', 'cardTrouble', 'buildFailureGroups'].map(f => require('./lib/source').extractFn(require('./lib/source').RENDERER, f)).join('\n'), ctx);
      const g = ctx.buildFailureGroups([r]).find(x => x.files.includes('DCIM/A\nB.MOV'));
      ok(!!g && g.what === 'Left on the card' && g.why === WHY[0].toUpperCase() + WHY.slice(1), 'the full window: ' + (g ? g.what + '. ' + g.why : 'not named'));
    }
  }

  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); H.cleanup(); process.exit(1); });
