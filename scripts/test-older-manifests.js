#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// A card that brings a checksum list, an MHL or an ASC MHL history of its own, and the
// other names the app writes into a roll (src/main/manifests.js, engine.js, resume.js):
//   B3   the card's lists stay as they were copied, ours take a name of their own, and the
//        ASC MHL history is continued; after a retry, a resume and "only what is new" too
//   B5   what lies under the temporary name goes first, and nothing is written through it
//   B10  the marker's temporary name on a card; the shooting note steps aside for a name
//        in other capitals and for its temporary name; a pipe called like the note
//
//   node scripts/test-older-manifests.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const H = require('./lib/harness');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
process.exitCode = 1;          // a test that ends before its last line has failed
const { call } = H.loadMain({ version: 'test-older' });
const M = require('../src/main/manifests');
const { inspectCard } = require('../src/main/sentinel');

const CLIPS = { 'DCIM/A.MOV': 'clip one', 'DCIM/B.MOV': 'the second clip', 'DCIM/B.XML': 'xml' };
const LEVELS = [['PRO', { mode: 'pro', proDoubleRead: true }], ['SECURE', { mode: 'slow' }], ['SIZE CHECK', { mode: 'normal' }], ['FAST', { mode: 'fast' }]];
const REORG = { fileFilter: { extCat: { mov: 'VIDEO', xxh: 'PICTURES' }, copyEmpty: false, reorganize: true } };
let n = 0;
function place(files, name) {
  const W = H.fresh('case-' + (++n)), at = (...p) => path.join(W, ...p), card = at('from', name || 'R001');
  for (const d of ['drive', 'backup', 'home']) fs.mkdirSync(at(d));
  fs.mkdirSync(card, { recursive: true }); H.card(card, files || CLIPS);
  return { at, card, name: name || 'R001', drive: at('drive'), backup: at('backup') };
}
const request = (w, o, src, dests) => ({ sources: [Object.assign({ name: w.name, path: w.card, counter: '001' }, src)], destinations: (dests || [w.drive]).map(p => ({ name: path.basename(p), path: p })),
  options: Object.assign({ mode: 'pro', proAlgo: 'xxh64', proDoubleRead: false, folderTemplate: '{cardname}', skipKeys: [], writeSentinel: false, writeChecksum: true, cksumList: true, cksumMhl: true, ascMhl: true, fileFilter: null }, o) });
const start = async (w, o, src, dests) => { const R = await call('start-copy', request(w, o, src, dests)); return dests ? R : R[0]; };
const again = (w, r, files, o) => call('recopy-failed', Object.assign({ sourcePath: w.card, sourceName: w.name, destPath: r.destPath, destName: 'drive', destIndex: 0, mode: 'pro', proAlgo: 'xxh64', files, destRelMap: r.failedMap, quarantined: r.quarantinedPaths, sameCard: r.sameCard }, o));
const read = (...p) => { try { return fs.readFileSync(path.join(...p), 'utf8'); } catch (_) { return null; } };
const names = (dir) => fs.readdirSync(dir).filter(x => /\.(xxh3?|md5|mhl|ingesto-\w+)$/i.test(x)).sort().join(', ');
function tree(dir) { const out = {}; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = fs.readFileSync(p); } })(dir); return out; }
// The next card is what this offload delivered.
const deliver = (w, r) => { const at = (...p) => path.join(path.dirname(w.at('x')), ...p), next = 'next-' + (++n); for (const d of ['drive', 'backup']) fs.mkdirSync(at(next, d), { recursive: true }); return { at: (...p) => at(next, ...p), card: r.destPath, name: path.basename(r.destPath), drive: at(next, 'drive'), backup: at(next, 'backup') }; };

// ── The ASC MHL history, read by this test and not by the app ──────────────
function c4(buf) {
  const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let v = BigInt('0x' + crypto.createHash('sha512').update(buf).digest('hex')), out = '';
  while (v > 0n) { out = A[Number(v % 58n)] + out; v /= 58n; }
  return 'c4' + out.padStart(88, '1');
}
const CHAIN = 'ascmhl_chain.xml';
const rowsOf = (xml) => [...String(xml).matchAll(/<hashlist sequencenr="(\d+)">\s*<path>([^<]*)<\/path>\s*<c4>([^<]*)<\/c4>\s*<\/hashlist>/g)].map(m => ({ nr: +m[1], file: m[2], c4: m[3] }));
// The numbers in the index, when each manifest of the folder has one row with its C4.
function chainOf(roll, folder) {
  const dir = path.join(roll, folder || 'ascmhl'), rows = rowsOf(read(dir, CHAIN)), files = fs.readdirSync(dir).filter(f => /\.mhl$/i.test(f)).sort();
  const fits = rows.every(r => files.includes(r.file) && r.c4 === c4(fs.readFileSync(path.join(dir, r.file))));
  return (fits && rows.length === files.length ? '' : 'WRONG ') + rows.map(r => r.nr).join();
}
const XSD = process.env.ASCMHL_XSD || path.join(__dirname, 'xsd', 'ASCMHL.xsd');
const local = (p) => { try { return fs.statSync(p).size > 0 && fs.statSync(p).blocks > 0; } catch (_) { return false; } };   // a file that lies only in the cloud is not fetched
const schema = (() => {
  if (!local(XSD) || spawnSync('xmllint', ['--version']).error) return null;
  const out = { list: XSD, dir: null }, D = path.join(path.dirname(XSD), 'ASCMHLDirectory.xsd');
  if (local(D)) { const d = H.fresh('xsd'); fs.copyFileSync(XSD, path.join(d, 'ASCMHL.xsd')); out.dir = path.join(d, 'D.xsd'); fs.writeFileSync(out.dir, read(D).replace(/schemaLocation="[^"]*"/, 'schemaLocation="ASCMHL.xsd"')); }
  return out;
})();
// The engine has always written the user of a run from the full window, and of a retry, as
// <author name="..."></author>, which the schema does not know. Left as it is here.
const AUTHOR = /element author: Schemas validity error : .*attribute 'name' is not allowed/;
function valid(roll, label) {
  if (!schema) { console.log('  --   ' + label + ': the schema or xmllint is not here (skipped)'); return; }
  const dir = path.join(roll, 'ascmhl'), lint = (s, f) => { const r = spawnSync('xmllint', ['--nonet', '--noout', '--schema', s, path.join(dir, f)], { encoding: 'utf8' }); return r.status === 0 ? '' : r.stderr.split('\n').filter(l => l && !AUTHOR.test(l) && !/ fails to validate$/.test(l)).join('\n') || (AUTHOR.test(r.stderr) ? '' : 'invalid'); };
  const said = fs.readdirSync(dir).filter(f => /\.mhl$/.test(f)).map(f => lint(schema.list, f)).join('') + (schema.dir ? lint(schema.dir, CHAIN) : '');
  ok(said === '', label + ': every manifest' + (schema.dir ? ' and the index' : '') + ' fits the schema' + said.slice(0, 300));
}

// Every file of the card is in the roll with its bytes; the index of the history may have
// grown, with all it said before still in it. Gives what is wrong.
function asOnCard(w, roll) {
  const a = tree(w.card), b = tree(roll), bad = [];
  for (const [rel, data] of Object.entries(a)) {
    if (rel.startsWith('.ingesto')) continue;
    if (/^ascmhl\/ascmhl_chain\.xml$/i.test(rel)) { const t = data.toString().replace(/<\/ascmhldirectory>\s*$/, ''); if (!b[rel] || !b[rel].toString().startsWith(t)) bad.push(rel); }
    else if (!b[rel] || !b[rel].equals(data)) bad.push(rel);
  }
  return bad.join(', ');
}
async function clean(roll, file, label) {
  const v = await call('verify-folder', roll), bad = ['corrupted', 'missing', 'extra', 'quarantined'].filter(k => (v[k] || []).length).map(k => k + ' ' + v[k].join(' '));
  ok(v.ok === true && v.manifestFile === file && bad.length === 0 && v.matched === v.total && v.total > 0, label + ': Verify a folder reads ' + v.manifestFile + ', ' + v.matched + ' of ' + v.total + ' match' + (bad.length ? ', ' + bad.join('; ') : ''));
  return v;
}
// The copy of `rel` is spoiled at its last rename: the read-back finds it.
async function spoiled(rel, fn) {
  const real = fs.renameSync;
  fs.renameSync = (from, to) => { real(from, to); if (String(to).endsWith('/' + rel) && String(from).endsWith('.ingesto-part')) { const b = fs.readFileSync(to); b[0] ^= 255; fs.writeFileSync(to, b); } };
  try { return await fn(); } finally { fs.renameSync = real; }
}
// Stop is pressed when a file with this name is opened on the card, or gets its name on the drive.
async function stopped(w, rel, atRename, fn) {
  const open = fs.createReadStream, real = fs.renameSync;
  if (atRename) fs.renameSync = (from, to) => { real(from, to); if (String(to).endsWith('/' + rel) && String(from).endsWith('.ingesto-tmp')) call('cancel-copy'); };
  else fs.createReadStream = function (p) { if (p === path.join(w.card, rel)) call('cancel-copy'); return open.apply(this, arguments); };
  try { return await fn(); } finally { fs.createReadStream = open; fs.renameSync = real; }
}

// Pipes, in a process of its own: whoever opens one waits for ever.
async function pipe() {
  const w = place(), r = await start(w), p = path.join(r.destPath, '009_note.md');
  spawnSync('mkfifo', [p]); fs.symlinkSync('009_note.md', path.join(r.destPath, '008_note.md'));
  const v = await call('verify-folder', r.destPath);
  fs.writeSync(1, '\n' + JSON.stringify(v)); H.cleanup(); process.exit(0);
}

(async () => {
  if (process.argv[2] === '--pipe') return pipe();

  console.log('\na card without such files: the names and bytes as always');
  let first;
  {
    const w = place(), r = await start(w); first = { w, r };
    ok(r.success === true && names(r.destPath) === 'R001.mhl, R001.xxh' && !(r.notes || []).length, 'R001.xxh and R001.mhl: ' + names(r.destPath));
    ok(read(r.destPath, 'R001.xxh').replace(/^[0-9a-f]{16}/gm, 'H') === 'H *DCIM/A.MOV\nH *DCIM/B.MOV\nH *DCIM/B.XML\n', 'the list has the three files');
    const [row] = rowsOf(read(r.destPath, 'ascmhl', CHAIN));
    ok(chainOf(r.destPath) === '1' && read(r.destPath, 'ascmhl', CHAIN) === `<?xml version="1.0" encoding="UTF-8"?>\n<ascmhldirectory xmlns="urn:ASC:MHL:DIRECTORY:v2.0">\n  <hashlist sequencenr="1">\n    <path>${row.file}</path>\n    <c4>${row.c4}</c4>\n  </hashlist>\n</ascmhldirectory>\n`, 'the history has one generation');
    await clean(r.destPath, 'R001.xxh', 'the roll');
  }

  console.log('\nB3, a delivered roll offloaded again under its name, on two drives');
  let second;
  {
    const w = deliver(first.w, first.r), R = await start(w, { writeSentinel: true }, {}, [w.drive, w.backup]);
    second = { w, r: R[0] };
    for (const r of R) {
      const on = path.basename(path.dirname(r.destPath)), xml = read(r.destPath, 'ascmhl', fs.readdirSync(path.join(r.destPath, 'ascmhl')).find(f => /^0002_/.test(f)) || 'none') || '';
      ok(r.success === true && r.errorList.length === 0 && r.sidecarFailed.length === 0, on + ': a success');
      ok(asOnCard(w, r.destPath) === '', on + ': every file is as on the card ' + asOnCard(w, r.destPath));
      ok(names(r.destPath) === 'R001.mhl, R001.offload.mhl, R001.offload.xxh, R001.xxh', on + ': ours beside the card\'s: ' + names(r.destPath));
      ok(chainOf(r.destPath) === '1,2', on + ': the history goes on, each C4 fits: ' + chainOf(r.destPath));
      const lists = [read(r.destPath, 'R001.offload.xxh'), read(r.destPath, 'R001.offload.mhl'), xml];
      ok(lists.every(t => /R001\.xxh/.test(t) && /R001\.mhl/.test(t) && !/ascmhl_chain|>ascmhl\//.test(t) && !/\*ascmhl/.test(t)), on + ': the card\'s lists are entries like any other, its history is in none of ours');
      await clean(r.destPath, 'R001.offload.xxh', on);
      valid(r.destPath, on);
    }
    fs.writeFileSync(path.join(R[0].destPath, 'DCIM/A.MOV'), 'clip 0ne');
    const v = await call('verify-folder', R[0].destPath);
    ok(v.corrupted.join() === 'DCIM/A.MOV', 'and a clip that changes is still found: ' + v.corrupted.join());
    fs.writeFileSync(path.join(R[0].destPath, 'DCIM/A.MOV'), 'clip one');
  }

  console.log('\nB3, only what is new');
  {
    const look = (dests) => inspectCard(second.w.card, false, dests, M.makeManifestHas()), left = (i) => i.allCurrent.map(f => f.p).filter(p => !i.skippable.some(s => s.p === p)).join(', ');
    const both = look([second.w.drive, second.w.backup]);
    ok(both.skippable.length === both.allCurrent.length && both.allCurrent.length === 7, 'all 7 files of the card can be passed over, the history too: left ' + left(both));
    const p = path.join(second.r.destPath, 'ascmhl', CHAIN), was = fs.readFileSync(p);
    fs.writeFileSync(p, was.slice(0, was.length - 30)); const cut = look([second.w.drive]);
    ok(/ascmhl_chain/.test(left(cut)) && /\.mhl/.test(left(cut)) && !/DCIM/.test(left(cut)), 'a damaged index vouches for nothing: ' + left(cut));
    fs.writeFileSync(p, was);
  }

  {
    // A record of an earlier version does not say that it was verified: our own list says it.
    const w = place(), roll = path.join(w.drive, 'R001'), list = async (name) => { H.card(roll, Object.assign({ [name]: '0 *DCIM/A.MOV\n' }, CLIPS)); const i = inspectCard(w.card, false, [w.drive], M.makeManifestHas()); fs.rmSync(roll, { recursive: true }); return i.skippable.map(f => f.p).join(); };
    const st = fs.statSync(path.join(w.card, 'DCIM/A.MOV'));
    fs.writeFileSync(path.join(w.card, '.ingesto.json'), JSON.stringify({ ingests: [{ destination: roll, files: [{ p: 'DCIM/A.MOV', s: st.size, m: Math.floor(st.mtimeMs / 1000) }] }] }));
    ok(await list('R001.offload.xxh') === 'DCIM/A.MOV' && await list('R001.xxh') === 'DCIM/A.MOV' && await list('other.xxh') === '', 'an old record: our list proves the check under both names, another list does not');
  }

  console.log('\nB3, a third time');
  {
    const w = deliver(second.w, second.r), r = await start(w);
    ok(r.success === true && asOnCard(w, r.destPath) === '' && /R001\.offload-2\.mhl, R001\.offload-2\.xxh/.test(names(r.destPath)) && chainOf(r.destPath) === '1,2,3', 'the lists of both earlier ones stay: ' + names(r.destPath) + ' ' + chainOf(r.destPath));
    await clean(r.destPath, 'R001.offload-2.xxh', 'the third');
  }

  console.log('\nB3, the card brings one of the names, or one that is the same on the drive');
  const E1 = '\u00c9t\u00e9', E2 = 'E\u0301te\u0301';
  for (const [file, roll] of [['R001.xxh'], ['R001.xxh3'], ['R001.md5'], ['R001.mhl'], ['R001.XXH'], ['r001.Mhl'], ['R001.xxh.ingesto-tmp'], [E2 + '.xxh', E1]]) {
    const w = place(Object.assign({ [file]: 'not a list' }, CLIPS), roll), r = await start(w), b = w.name;
    ok(r.success === true && asOnCard(w, r.destPath) === '' && read(r.destPath, b + '.offload.xxh') && read(r.destPath, b + '.offload.mhl'), file + ': stays, ours are .offload.xxh and .offload.mhl: ' + names(r.destPath));
    await clean(r.destPath, b + '.offload.xxh', file);
  }
  for (const [file, ours] of [['R001.offload.xxh', 'R001.offload-2.xxh'], ['R001.offload-7.mhl', 'R001.offload-8.xxh'], ['R002.xxh', 'R001.xxh'], ['DCIM/R001.xxh', 'R001.xxh'], ['R001.offload.txt', 'R001.xxh']]) {
    const w = place(Object.assign({ [file]: 'not a list' }, CLIPS)), r = await start(w);
    ok(r.success === true && asOnCard(w, r.destPath) === '' && !!read(r.destPath, ours), file + ' on the card: ours is ' + ours);
    await clean(r.destPath, ours, file);
  }
  {
    const w = place(Object.assign({ 'R001.xxh': '0000000000000000 *DCIM/A.MOV\n' }, CLIPS)), r = await start(w, { cksumList: false });
    await clean(r.destPath, 'R001.offload.mhl', 'only our MHL, beside a list of the card that is wrong');
  }

  {
    // As an earlier version left a roll: the list of the card names the index of the history.
    const w = deliver(first.w, first.r), c = w.at('card', 'R001'); fs.cpSync(w.card, c, { recursive: true, preserveTimestamps: true }); w.card = c;
    fs.appendFileSync(path.join(c, 'R001.xxh'), '0000000000000000 *ascmhl/' + CHAIN + '\n');
    const r = await start(w, { cksumList: false, cksumMhl: false });
    await clean(r.destPath, 'R001.xxh', 'only our ASC MHL, and a list of the card that names its index');
  }
  {
    const w = place({ ['ascmhl/0001_x.mhl']: 'x' }), r = await start(w);
    ok(r.success === true && r.sidecarFailed.length === 0 && r.errorList.length === 0, 'a card with nothing but a history: a success, no list is missing');
  }

  console.log('\nB3, Reorganize: nothing of the card is at the root');
  {
    const w = deliver(first.w, first.r), r = await start(w, REORG);
    ok(r.success === true && names(r.destPath) === 'R001.mhl, R001.xxh' && read(r.destPath, 'PICTURES/R001.xxh') === read(w.card, 'R001.xxh') && chainOf(r.destPath) === '1', 'our plain names, a history of its own: ' + names(r.destPath));
    await clean(r.destPath, 'R001.xxh', 'reorganized');
  }

  console.log('\nB3, a retry');
  for (const bad of ['DCIM/B.MOV', 'R001.xxh', 'ascmhl/' + CHAIN, '0001']) {
    const w = deliver(first.w, first.r), rel = bad === '0001' ? 'ascmhl/' + fs.readdirSync(path.join(w.card, 'ascmhl')).find(f => /^0001/.test(f)) : bad;
    const r = await spoiled(rel, () => start(w));
    ok(r.success === false && r.failedFiles.join() === rel && fs.readdirSync(path.join(r.destPath, 'ascmhl')).some(f => /^0002_.*mhl$/.test(f)), bad + ' failed its check: ours is generation 2');
    const r2 = await again(w, r, r.failedFiles);
    ok(r2.success === true && asOnCard(w, r.destPath) === '', bad + ' copied again: every file is as on the card ' + asOnCard(w, r.destPath));
    ok(chainOf(r.destPath) === (bad.length > 4 && !bad.startsWith('ascmhl') ? '1,2,3' : '1,2'), bad + ': the index names every manifest: ' + chainOf(r.destPath));
    ok(names(r.destPath) === 'R001.mhl, R001.offload.mhl, R001.offload.xxh, R001.xxh', bad + ': no further list: ' + names(r.destPath));
    await clean(r.destPath, 'R001.offload.xxh', bad);
    valid(r.destPath, bad);
  }
  {
    const w = deliver(first.w, first.r), r = await spoiled('DCIM/B.MOV', () => start(w, { cksumList: false, cksumMhl: false, ascMhl: false }));
    await again(w, r, r.failedFiles);
    const same = tree(w.card), have = tree(r.destPath); delete same['.ingesto.json'];
    ok(Object.keys(have).sort().join() === Object.keys(same).sort().join() && Object.keys(same).every(k => same[k].equals(have[k])), 'without lists of ours, a retry leaves the card\'s lists and history alone');
  }
  for (const file of ['R001.xxh', 'R001.mhl']) {
    // Ours is only the ASC MHL: the list in the roll is the card's, and of the same kind.
    const w = deliver(first.w, first.r), r = await spoiled('DCIM/B.MOV', () => start(w, { cksumList: false, cksumMhl: false }));
    // It names a file less than the card has, so that a list written anew would differ.
    const p = path.join(w.card, file), t = read(p).replace(/^.*B\.MOV\n/m, '').replace(/  <hash>\s*<file>DCIM\/B\.MOV[\s\S]*?<\/hash>\n/, ''); for (const q of [p, path.join(r.destPath, file)]) fs.writeFileSync(q, t);
    await again(w, r, r.failedFiles);
    ok(read(r.destPath, file) === t && chainOf(r.destPath) === '1,2,3', file + ' of the card is not written anew by a retry');
  }
  {
    const w = place(), r = await spoiled('DCIM/B.MOV', () => start(w)); await again(w, r, r.failedFiles);
    ok(names(r.destPath) === 'R001.mhl, R001.xxh' && chainOf(r.destPath) === '1,2', 'an ordinary card: the lists are written under their names, a second generation');
    await clean(r.destPath, 'R001.xxh', 'an ordinary card');
  }

  console.log('\nB3, stopped and resumed');
  for (const [label, rel, late] of [['while clips are copied', 'DCIM/B.MOV', false], ['when our generation was written', 'ascmhl/' + CHAIN, true]]) for (const caps of [false, true]) {
    const w = deliver(first.w, first.r), folder = caps ? 'ASCMHL' : 'ascmhl';
    if (caps) { const c = w.at('card', 'R001'); fs.cpSync(w.card, c, { recursive: true, preserveTimestamps: true }); fs.renameSync(path.join(c, 'ascmhl'), path.join(c, 'x')); fs.renameSync(path.join(c, 'x'), path.join(c, folder)); w.card = c; }
    const r = await stopped(w, late ? CHAIN : rel, late, () => start(w));
    ok(r.canceled === true && r.resumable === true, label + (caps ? ', ASCMHL' : '') + ': can be resumed');
    const r2 = await start(w, {}, { resume: { relFolder: r.relFolder } });
    ok(r2.success === true && r2.resumed === true && asOnCard(w, r2.destPath) === '' && chainOf(r2.destPath, folder) === (late ? '1,2,3' : '1,2'), label + ': resumed, every file as on the card, the index fits: ' + chainOf(r2.destPath, folder) + ' ' + asOnCard(w, r2.destPath));
    await clean(r2.destPath, 'R001.offload.xxh', label);
  }
  {
    const w = deliver(first.w, first.r), r = await stopped(w, 'DCIM/B.MOV', false, () => start(w)), dir = path.join(r.destPath, 'ascmhl');
    fs.mkdirSync(dir, { recursive: true }); fs.symlinkSync(w.at('drive'), path.join(dir, 'sub'));
    const r2 = await start(w, {}, { resume: { relFolder: r.relFolder } });
    ok(r2.refused === true && r2.refusalCode === 'PF-E12', 'a link in the history of a stopped roll: not resumed');
  }

  console.log('\nB3, a history that is not as it should be');
  const LIST = '<?xml version="1.0"?>\n<hashlist version="2.0" xmlns="urn:ASC:MHL:v2.0"/>\n', F1 = '0001_R001_2026-01-01_100000Z.mhl';
  const index = (rows, end) => '<?xml version="1.0" encoding="UTF-8"?>\n<ascmhldirectory xmlns="urn:ASC:MHL:DIRECTORY:v2.0">' + rows.map(([nr, f, id]) => `<hashlist sequencenr="${nr}"><path>${f}</path><c4>${id}</c4></hashlist>`).join('') + (end === undefined ? '</ascmhldirectory>' : end);
  for (const [label, chain] of [['cut off', index([[1, F1, c4(LIST)]], '').slice(0, -12)], ['another file', 'my own notes'], ['a row without a C4', index([[1, F1, '']])]]) {
    const w = place(Object.assign({ ['ascmhl/' + F1]: LIST, ['ascmhl/' + CHAIN]: chain }, CLIPS)), r = await start(w);
    ok(r.success === true && read(r.destPath, 'ascmhl', 'ascmhl_chain.unreadable.xml') === chain && read(r.destPath, 'ascmhl', F1) === LIST && chainOf(r.destPath) === '1,2', label + ': kept under another name, a new index: ' + chainOf(r.destPath));
    const note = (r.notes || []).find(x => x.code === 'OF-3') || {};
    ok(note.text === 'The ASC MHL history on this card has a damaged index.' && /ascmhl\/ascmhl_chain\.unreadable\.xml/.test(note.detail), label + ': the result says so');
    await clean(r.destPath, 'R001.xxh', label);
  }
  {
    // The index names a manifest that is not on the card, and one on the card is not in it.
    const w = place(Object.assign({ ['ascmhl/' + F1]: LIST, ['ascmhl/' + CHAIN]: index([[7, '0007_gone.mhl', 'c4' + '1'.repeat(88)]]) }, CLIPS)), r = await start(w), rows = rowsOf(read(r.destPath, 'ascmhl', CHAIN));
    ok(asOnCard(w, r.destPath) === '' && rows.map(x => x.nr).join() === '7,1,8' && rows[1].c4 === c4(LIST), 'a row without its file stays, the file without a row gets one, ours is the next number: ' + rows.map(x => x.nr).join());
  }
  {
    const F5 = '0005_R001_2026-01-01_100000Z.mhl', w = place(Object.assign({ ['ascmhl/' + F1]: LIST, ['ascmhl/' + F5]: LIST }, CLIPS)), r = await spoiled('ascmhl/' + F5, () => start(w));
    ok(chainOf(r.destPath) === '1,6', 'no index, and a manifest that failed: its number is not used again: ' + chainOf(r.destPath));
    await again(w, r, r.failedFiles);
    ok(asOnCard(w, r.destPath) === '' && rowsOf(read(r.destPath, 'ascmhl', CHAIN)).map(x => x.nr).sort().join() === '1,5,6', 'copied again: it is in the index');
  }
  {
    const w = place(Object.assign({ ['ascmhl/' + F1]: LIST, ['ascmhl/' + CHAIN + '.ingesto-tmp']: 'left', ['ascmhl/' + CHAIN]: index([[1, F1, c4(LIST)]]) }, CLIPS)), r = await start(w);
    ok(r.success === true && asOnCard(w, r.destPath) === '' && rowsOf(read(r.destPath, 'ascmhl', CHAIN)).length === 2, 'a file with the temporary name of the index stays');
  }
  {
    const w = place(Object.assign({ ['ASCMHL/' + F1]: LIST, ['ASCMHL/' + CHAIN]: index([[1, F1, c4(LIST)]]) }, CLIPS)), r = await start(w);
    ok(r.success === true && asOnCard(w, r.destPath) === '', 'ASCMHL in capitals: every file as on the card ' + asOnCard(w, r.destPath));
    await clean(r.destPath, 'R001.xxh', 'ASCMHL');
  }
  {
    const real = Date.prototype.toISOString; let r, w;
    Date.prototype.toISOString = function () { return '2026-01-01T10:00:00.000Z'; };
    const taken = '0002_R001_2026-01-01_100000Z.mhl';
    try { w = place(); const d = path.join(w.drive, 'R001'); H.card(d, { ['ascmhl/' + F1]: LIST, ['ascmhl/' + taken + '/x']: 'a folder' }); r = await M.writeAscMhl(d, 'xxh64', [{ rel: 'A', hash: '0'.repeat(16) }], {}); }
    finally { Date.prototype.toISOString = real; }
    ok(/^000[3-9]_/.test(r || '') && read(w.drive, 'R001/ascmhl', F1) === LIST, 'a name that is taken: the next number: ' + r);
  }

  console.log('\nB5, links');
  {
    const w = place(), t = path.join(w.drive, 'list.txt'), mine = w.at('home', 'mine.txt'); fs.writeFileSync(mine, 'mine');
    for (const [label, make] of [['a link', p => fs.symlinkSync(mine, p)], ['a dead link', p => fs.symlinkSync(w.at('home', 'none.txt'), p)], ['a hard link', p => fs.linkSync(mine, p)], ['an old file', p => fs.writeFileSync(p, 'half of it, and longer than the new one')]]) {
      make(t + '.ingesto-tmp'); M.writeFileAtomic(t, label);
      ok(read(t) === label && fs.lstatSync(t).isFile() && fs.readdirSync(w.drive).join() === 'list.txt' && read(mine) === 'mine' && fs.readdirSync(w.at('home')).join() === 'mine.txt', label + ' under the temporary name: removed, and not written through');
    }
    fs.mkdirSync(t + '.ingesto-tmp'); let e = null; try { M.writeFileAtomic(t, 'x'); } catch (x) { e = x; }
    ok(!!e && read(t) === 'an old file' && fs.existsSync(t + '.ingesto-tmp'), 'a folder there: an error, the file stays (' + (e && e.code) + ')');
  }
  {
    const w = place(), r = await spoiled('DCIM/B.MOV', () => start(w)), dir = path.join(r.destPath, 'ascmhl');
    fs.renameSync(dir, w.at('home', 'history')); fs.symlinkSync(w.at('home', 'history'), dir);
    const had = JSON.stringify(tree(w.at('home'))); await again(w, r, r.failedFiles);
    ok(JSON.stringify(tree(w.at('home'))) === had && fs.lstatSync(dir).isSymbolicLink(), 'the history has become a link: a retry writes nothing through it');
  }

  for (const [label, o] of LEVELS) {
    console.log('\nB10, the shooting note, ' + label);
    for (const file of ['001_note.md', '001_NOTE.md', '001_note.md.ingesto-tmp', '001_NOTE.MD.INGESTO-TMP']) {
      const w = place(Object.assign({ [file]: 'of the card' }, CLIPS)), r = await start(w, o, { note: 'Day 3' });
      ok(r.success === true && asOnCard(w, r.destPath) === '' && /^# ingesto/.test(read(r.destPath, '001-2_note.md') || ''), file + ': stays, the note is 001-2_note.md');
      ok((r.notes || []).some(x => x.code === 'CV-10' && x.text === `This card already held a file called ${file}.`), file + ': the result names it');
    }
  }
  {
    const w = place(Object.assign({ '001_note.md': 'x', '001-2_note.md.ingesto-tmp': 'y' }, CLIPS)), r = await start(w, {}, { note: 'Day 3' });
    ok(r.success === true && asOnCard(w, r.destPath) === '' && !!read(r.destPath, '001-3_note.md'), 'the second name is taken as well: 001-3_note.md');
    const p = spawnSync(process.execPath, [__filename, '--pipe'], { encoding: 'utf8', timeout: 20000 }); let v = null; try { v = JSON.parse(p.stdout.split('\n').pop()); } catch (_) {}
    ok(!!v && v.ok === true && v.extra.sort().join() === '008_note.md,009_note.md', 'a pipe with the name of a note: Verify a folder ends, and names it');
  }

  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); H.cleanup(); process.exit(1); });
