#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// A name with a backslash or a link that leads off the card is an error of that file
// (src/main/engine.js, scanCard): it is not copied, the roll is not verified, the other
// files are in the roll, and nothing beside the roll folder is made or changed. At every
// level, from the panel's request and from the full window's, and by the other ways into
// the engine: copy again, resume, a Backup, only what is new, a sound card split by date.
// The same for an entry with the name of one of the app's own files that is not one of
// them, and the card's log is written over an ordinary file only (sentinel.js, appendIngest).
//
//   node scripts/test-card-names.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const H = require('./lib/harness');
const SRC = require('./lib/source');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
process.exitCode = 1;          // a test that ends before its last line has failed
if (path.sep !== '/') { console.log('A name cannot hold a backslash here: nothing to test.'); process.exit(0); }

const S = require('../src/main/sentinel');
const { call, userData } = H.loadMain({ version: 'test-names' });
const F = require('../src/main/offload-finish');

// The panel's own request and words, and the full window's list of causes.
const ctx = { console, Date, Math, JSON }; ctx.window = ctx; ctx.self = ctx; vm.createContext(ctx);
const html = fs.readFileSync(path.join(H.ROOT, 'src', 'renderer', 'popover.html'), 'utf8');
for (const m of html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(H.ROOT, 'src', 'shared', m[1]), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(H.ROOT, 'src', 'renderer', 'popover', 'logic.js'), 'utf8'), ctx);
const L = (name) => vm.runInContext(name, ctx);
const win = vm.createContext({});
vm.runInContext(['humanErrno', 'isUnlistedFolder', 'isSmbSignature', 'unlistedReason', 'cardTrouble', 'buildFailureGroups'].map(n => SRC.extractFn(SRC.RENDERER, n)).join('\n'), win);

const DAY = '2026-12-05', NAME = 'not copied, because its name has a backslash (\\). Copy it by hand.';
const FOLDER = 'this folder was ' + NAME, LINK = 'not copied, because it is a link to something that is not on this card.', OWN = 'not copied, because this app uses that name for its own files. Copy it by hand.';
const GOOD = { 'DCIM/100/CLIP1.MOV': 300000, 'DCIM/100/CLIP2.MOV': 5000, 'DCIM/100/CLIP1.XML': 700 };

// A folder of its own per case: the card, a drive with an earlier roll, a second drive and
// someone's own files. The steps up of the names end in it, whatever becomes of them.
let cases = 0;
function place() {
  const W = H.fresh('case-' + (++cases) + '/deep'), at = (...p) => path.join(W, ...p);
  H.card(at('card'), GOOD);
  H.card(at('drive', 'PROJECT'), { 'earlier/CLIP.MOV': 900, 'mine.txt': 'mine' });
  H.card(at('backup', 'PROJECT'), { 'mine.txt': 'mine' });
  H.card(at('home'), { 'mine.txt': 'mine', 'folder/a.txt': 'a' });
  return { W, at, card: at('card') };
}
const file = (p, data) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); fs.utimesSync(p, H.FIXED_MTIME, H.FIXED_MTIME); };
const link = (to, p) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.symlinkSync(to, p); };
const up = (n) => '..\\'.repeat(n);
// Everything the card holds that is not copied: [true name, reason].
function plant(w, steps) {
  const c = w.at('card'), out = [];
  const add = (rel, why, make) => { make(path.join(c, rel)); out.push([rel, why]); };
  add('DCIM/100/A\\B.MOV', NAME, p => file(p, 'x'));
  add(up(steps) + 'home\\new.txt', NAME, p => file(p, 'x'));
  add(up(steps) + 'home\\mine.txt', NAME, p => file(p, 'x'));
  add('DCIM/one\\two', FOLDER, p => file(path.join(p, 'C.MOV'), 'x'));
  add(up(steps) + 'home\\folder', FOLDER, p => file(path.join(p, 'a.txt'), 'x'));
  add('DCIM/100/INFO.XML', LINK, p => link(w.at('home', 'mine.txt'), p));
  add('DCIM/FAR', LINK, p => link(w.at('home', 'folder'), p));
  return out;
}
// Entries at the root with a name of the app's own files as the disk compares it, none of
// them such a file; and one that is, passed over without a word.
function plantOwn(w) {
  const c = w.card, out = [];
  const add = (rel, make) => { make(path.join(c, rel)); out.push([rel, (fs.lstatSync(path.join(c, rel)).isDirectory() ? 'this folder was ' : '') + OWN]); };
  add('.INGESTO-RESUME.JSON', p => file(p, 'x'));
  add('.INGESTO-RESUME.JSON.INGESTO-TMP', p => file(p, 'x'));
  add('.Ingesto_wtest_1', p => file(p, 'x'));
  add('.INGESTO.JSON.E\u0301', p => file(p, 'x'));
  add('.inge\uFB06o.json.x', p => file(p, 'x'));
  add('.inge\u017Fto.json.tmp', p => link('DCIM/100/CLIP1.MOV', p));
  add('.ingesto.json.lnk', p => link('DCIM/100/CLIP2.MOV', p));
  add('.INGESTO.JSON.HARD', p => fs.linkSync(path.join(c, 'DCIM/100/CLIP2.MOV'), p));
  add('.ingesto.json.d', p => file(path.join(p, 'CLIP9.MOV'), 'x'));
  add('.ingesto.json.A\\B.MOV', p => file(p, 'x'));
  file(path.join(c, '.ingesto.json.old'), 'x');
  return out;
}
// Names, dates and bytes of all that is under W but not in a roll folder. Left out: the note
// the app keeps in the project of a panel's offload.
function around(w, rolls) {
  const out = {};
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name), rel = path.relative(w.W, p);
      if (rolls.includes(p) || /^(drive|backup)\/PROJECT\/\.offload\.json$/.test(rel)) continue;
      if (e.isDirectory()) { out[rel + '/'] = 1; walk(p); }
      else out[rel] = e.isSymbolicLink() ? '-> ' + fs.readlinkSync(p) : fs.lstatSync(p).mtimeMs + ' ' + H.sha(p);
    }
  })(w.W);
  return out;
}
// What is new, gone or other; the folders that lead to a roll are the roll's.
const differs = (w, a, rolls) => { const b = around(w, rolls), lead = (k) => k.endsWith('/') && rolls.some(r => r.startsWith(path.join(w.W, k)));
  return [...new Set(Object.keys(a).concat(Object.keys(b)))].filter(k => a[k] !== b[k] && !lead(k)); };
// The files of the card in a roll, all of them with the right bytes, and nothing else.
function rollIs(dir, card, rels) {
  const have = fs.existsSync(dir) ? Object.keys(H.snapshotTree(dir)).filter(k => /^(DCIM|SOUND)\/|\\|^\.\.|^\.inge/i.test(k) && !k.endsWith('/')).sort() : [];
  return JSON.stringify(have) === JSON.stringify(rels.slice().sort()) && rels.every(r => H.sha(path.join(dir, r)) === H.sha(path.join(card, r)));
}
const told = (r, bad) => bad.every(([f, why]) => r.errorList.some(e => e.file === f && e.error === why && e.phase === 'scan' && e.origin === 'source'))
  && r.errorList.filter(e => e.phase === 'scan').length === bad.length;
function check(label, w, R, before, bad, o) {
  const x = o || {}, other = differs(w, before, R.map(r => r.destPath));
  ok(other.length === 0, label + ': nothing beside the roll is made or changed' + (other.length ? ': ' + other.join(', ') : ''));
  ok(R.length > 0 && R.every(r => r.success === false && !r.refused && r.scanIncomplete === true), label + ': not a success');
  ok(R.every(r => rollIs(r.destPath, w.card, x.rels || Object.keys(GOOD))), label + ': the other files are in the roll');
  ok(R.every(r => told(r, bad)), label + ': each one is named as on the card, with its reason' + (R.every(r => told(r, bad)) ? '' : ': ' + JSON.stringify(R[0].errorList)));
}

const prefsOf = (w, o) => Object.assign({ projectsRoot: w.at('drive'), backupRoot: '', verifyLevel: 'verify', rolloverHour: 4, operator: '', operatorDefault: 'x', role: 'DIT', lastProject: 'PROJECT',
  cameraTemplate: '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}', soundTemplate: '{shootdate}_Day{day}/Sound_Media/{roll}' }, o);
function setup(w, o) {
  const x = o || {}, days = { days: (x.days || [DAY]).map(day => ({ day, files: 2, bytes: 1e6, mediaFiles: x.mediaFiles })), nonMedia: { files: 1, bytes: 700 }, latestDay: DAY, oldestDay: DAY };
  const card = { name: 'CARD', label: 'CARD', path: w.card, fsType: 'sdcard', camera: x.camera || { brand: 'Sony', model: 'FX3' } }, state = { exists: true, days: {}, byLetter: {}, cameras: {} };
  return Object.assign({ card, projectName: 'PROJECT', projectExists: true, allDays: days.days.map(d => d.day), days, state, onlyNew: !!x.onlyNew }, L('proposeFor')({ card, days, state, check: null, today: DAY }));
}
const plain = (v) => JSON.parse(JSON.stringify(v));
const panel = (w, prefs, o, extra) => plain(L('startPayload')(setup(w, o), prefsOf(w, prefs), extra || {}));
const full = (w, o) => ({ sources: [{ name: 'CARD', path: w.card, counter: '001' }], destinations: [{ name: 'PROJECT', path: w.at('drive', 'PROJECT') }],
  options: Object.assign({ mode: 'slow', proAlgo: 'xxh128', proDoubleRead: false, folderTemplate: 'cards/{counter}_{cardname}', skipKeys: [], writeSentinel: true, writeChecksum: true, cksumList: true, cksumMhl: true, ascMhl: true, fileFilter: null }, o) });

// A link whose place is never told: one offload in a process of its own, where the deadline is short.
async function silentLink() {
  const w = place(), p = path.join(w.card, 'DCIM/100/LONG.MOV'), real = fs.promises.realpath; link(w.at('home', 'mine.txt'), p);
  fs.promises.realpath = (f, ...a) => (f === p ? new Promise(() => {}) : real(f, ...a));
  setInterval(() => {}, 1000);   // the deadline alone does not keep a process running
  const before = around(w, []), [r] = await call('start-copy', panel(w));
  const roll = fs.existsSync(r.destPath) ? Object.keys(H.snapshotTree(r.destPath)) : [];
  const out = JSON.stringify({ r, roll, other: differs(w, before, [r.destPath]) });
  H.cleanup();
  fs.writeSync(1, '\n' + out); process.exit(0);
}

(async () => {
  if (process.argv[2] === '--silent-link') return silentLink();
  let shown = null;
  for (const verifyLevel of ['reread', 'verify', 'size', 'fast']) {
    console.log('\nthe panel, level ' + verifyLevel);
    const w = place(), bad = plant(w, 6), before = around(w, []), req = panel(w, { verifyLevel });
    const R = await call('start-copy', req);
    check(verifyLevel, w, R, before, bad);
    if (verifyLevel === 'verify') shown = { w, bad, req, R };
  }

  console.log('\nwhat the panel, the roll report and the full window say');
  {
    const { w, bad, req, R } = shown, sum = plain(L('summarize')(R, setup(w), prefsOf(w)));
    ok(sum.kind === 'failed' && sum.title === 'Failed' && sum.lead === 'Do not format this card.', 'the panel: ' + sum.title + '. ' + sum.lead);
    const lines = plain(L('errorLines')(R[0], L('damageOf')(R), x => x));
    ok(bad.every(([f, why]) => lines.includes(f + ': ' + why)), 'the panel: the name and the reason');
    const ejects = [], fin = await F.finishRoll({ results: R, summary: sum, project: 'PROJECT', roll: 'A001', media: 'camera', dayNo: 1, shootDate: DAY, camera: 'FX3', operator: 'x', role: 'DIT', verifyLevel: 'verify', verifyLabel: 'Verify copies',
      partialDays: null, startedAt: Date.now() - 1000, endedAt: Date.now(), source: { path: '/Volumes/NO CARD OF THIS NAME', name: 'CARD' }, eject: true },
      { userData, runDests: req.destinations, skipKeys: [], mode: req.options.mode, appVersion: 'test', fontUrl: '', printPdf: async () => Buffer.from('%PDF-1.4'), notify: () => true, eject: async (p) => { ejects.push(p); return { ok: true }; } });
    ok(!fin.verified && !fin.ejected && ejects.length === 0 && /the card stays in/.test(fin.ejectError || ''), 'the card is not ejected: ' + fin.ejectError);
    const page = fs.readFileSync(fin.reports.rollHtml, 'utf8');
    ok(bad.every(([f, why]) => page.includes(f + '</td><td>' + why)), 'the roll report has each name with its reason');
    const groups = plain(win.buildFailureGroups(R)), cap = (t) => t[0].toUpperCase() + t.slice(1);
    ok(bad.every(([f, why]) => groups.some(g => g.what === 'Left on the card' && g.why === cap(why) && g.files.includes(f))) && !groups.some(g => /could not be read from the card/.test(g.what)), 'the full window too');
  }

  for (const [label, o] of [['PRO', { mode: 'pro', proDoubleRead: true }], ['SECURE', {}], ['SIZE CHECK', { mode: 'normal' }], ['FAST', { mode: 'fast' }]]) {
    console.log('\nthe full window, ' + label + ', card tracking on');
    const w = place(), bad = plant(w, 4);
    // A link with the name of one of the app's own files, wherever it leads.
    link(w.at('home', 'mine.txt'), path.join(w.card, '.ingesto.json.tmp')); bad.push(['.ingesto.json.tmp', OWN]);
    link('DCIM/100/CLIP1.MOV', path.join(w.card, '.ingesto.json.bad')); link('DCIM/100/CLIP2.MOV', path.join(w.card, '.ingesto-resume.json')); bad.push(['.ingesto.json.bad', OWN], ['.ingesto-resume.json', OWN]);
    const before = around(w, []);
    check(label, w, await call('start-copy', full(w, o)), before, bad);
    ok(!fs.existsSync(path.join(w.card, '.ingesto.json')), label + ': the card is not marked as copied');
  }

  const LEVELS = ['reread', 'verify', 'size', 'fast'].map(l => ['the panel, ' + l, w => panel(w, { verifyLevel: l }), false])
    .concat([['PRO', { mode: 'pro', proDoubleRead: true }], ['SECURE', {}], ['SIZE CHECK', { mode: 'normal' }], ['FAST', { mode: 'fast' }]].map(([l, o]) => ['the full window, ' + l, w => full(w, o), true]));
  const noted = (r) => (r.notes || []).some(n => n.code === 'CV-8' && n.text === 'This ingest was not recorded on the card.');
  const TMP = '.ingesto.json.tmp', LOG = '.ingesto.json';
  for (const [label, make, tracks] of LEVELS) {
    console.log("\nthe app's own names, " + label);
    {
      const w = place(), bad = plantOwn(w), before = around(w, []);
      check('not its files', w, await call('start-copy', make(w)), before, bad);
    }
    {
      const w = place(); for (const n of ['.ingesto.json.old', '.ingesto-resume.json', '.ingesto-resume.json.ingesto-tmp', '.ingesto_wtest_1', TMP]) file(path.join(w.card, n), 'old');
      const below = ['DCIM/.ingesto.json.x', 'DCIM/.INGESTO-RESUME.JSON'];   // only at the root is such a name the app's own
      for (const n of below) file(path.join(w.card, n), 'ordinary');
      const before = around(w, []), [r] = await call('start-copy', make(w)), other = differs(w, before, [r.destPath]).sort();
      ok(r.success === true && r.errorList.length === 0 && !noted(r) && rollIs(r.destPath, w.card, Object.keys(GOOD).concat(below)), 'its files: passed over without a word, a success; the same names in a folder are copied');
      ok(JSON.stringify(other) === JSON.stringify(tracks ? ['card/' + LOG, 'card/' + TMP] : []) && (!tracks || S.readSentinel(w.card).ingests.length === 1), tracks ? 'its files: the log is written over an old .tmp' : 'its files: the card is as it was');
    }
    for (const [what, to] of [['a clip on the card', w => path.join(w.card, 'DCIM/100/CLIP1.MOV')], ['a file off the card', w => w.at('home', 'mine.txt')]]) {
      const w = place(); fs.linkSync(to(w), path.join(w.card, TMP));
      const before = around(w, []), [r] = await call('start-copy', make(w));
      ok(r.success === true && r.errorList.length === 0 && rollIs(r.destPath, w.card, Object.keys(GOOD)), 'a hard link to ' + what + ': a success');
      ok(differs(w, before, [r.destPath]).length === 0 && noted(r) === tracks, 'a hard link to ' + what + ': both keep their bytes, no log' + (tracks ? ', and the result says so' : ''));
    }
  }

  console.log("\nthe card's log and what has the name of its .tmp");
  for (const [label, make] of [['a link', (p, w) => link(w.at('home', 'mine.txt'), p)], ['a dead link', (p, w) => link(w.at('home', 'none.txt'), p)], ['a folder', p => fs.mkdirSync(p)],
    ['a hard link', (p, w) => fs.linkSync(w.at('home', 'mine.txt'), p)],
    ['a hard link and an unreadable log', (p, w) => { fs.linkSync(w.at('home', 'mine.txt'), p); file(path.join(w.card, LOG), '{ not json'); }],
    ['a name that cannot be looked up', (p, w) => file(path.join(w.card, LOG), '{ not json'), 'EIO']]) {
    const w = place(), p = path.join(w.card, TMP), real = fs.lstatSync; make(p, w);
    const before = around(w, []);
    if (label.includes('looked up')) fs.lstatSync = (f, ...a) => { if (f === p) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return real(f, ...a); };
    let r; try { r = await S.appendIngest(w.card, [w.at('drive')], [], 'test', {}); } finally { fs.lstatSync = real; }
    const other = differs(w, before, []);
    ok(r.ok === false && !!r.reason && other.length === 0, label + ': not written, nothing is changed' + (other.length ? ': ' + other.join(', ') : ''));
  }

  console.log('\na link to a file on the card');
  for (const [label, make] of [['the panel', w => panel(w)], ['the full window', w => full(w, { writeSentinel: false })]]) {
    const w = place(); link('CLIP1.MOV', path.join(w.card, 'DCIM/100/SAME.MOV'));
    const before = around(w, []), R = await call('start-copy', make(w));
    ok(R[0].success === true && R[0].errors === 0 && rollIs(R[0].destPath, w.card, Object.keys(GOOD).concat('DCIM/100/SAME.MOV')) && differs(w, before, [R[0].destPath]).length === 0, label + ': copied, a success');
  }

  console.log('\na link that leads on, but whose place cannot be found out');
  {
    const w = place(), p = path.join(w.card, 'DCIM/100/LONG.MOV'), real = fs.promises.realpath, native = fs.realpathSync.native; link(w.at('home', 'mine.txt'), p);
    const tooLong = () => Object.assign(new Error('ENAMETOOLONG'), { code: 'ENAMETOOLONG' });
    fs.promises.realpath = (f, ...a) => (f === p ? Promise.reject(tooLong()) : real(f, ...a));
    fs.realpathSync.native = (f, ...a) => { if (f === p) throw tooLong(); return native(f, ...a); };
    let R; try { R = await call('start-copy', panel(w)); } finally { fs.promises.realpath = real; fs.realpathSync.native = native; }
    ok(R[0].success === false && R[0].errors === 1 && R[0].errorList[0].file === 'DCIM/100/LONG.MOV' && /ENAMETOOLONG/.test(R[0].errorList[0].error) && rollIs(R[0].destPath, w.card, Object.keys(GOOD)), 'an error of that file, and it is not copied');
  }

  console.log('\na link whose place is never told');
  {
    const c = spawnSync(process.execPath, [__filename, '--silent-link'], { env: Object.assign({}, process.env, { INGESTO_STALL_MS: '2000' }), encoding: 'utf8', timeout: 120000 });
    let o = null; try { o = JSON.parse(c.stdout.split('\n').pop()); } catch (_) { console.log(c.stdout + c.stderr); }
    ok(!!o && o.r.success === false && o.r.scanIncomplete === true && o.r.errorList.some(e => e.file === 'DCIM/100/LONG.MOV' && e.stalled === true && /a link could not be followed/.test(e.error)), 'the scan stops as with a card that is silent');
    ok(!!o && !o.roll.some(k => /LONG/.test(k)) && o.other.length === 0, 'and nothing off the card is copied');
  }

  console.log('\na card with nothing else on it is not called empty');
  {
    const w = place(); fs.rmSync(path.join(w.card, 'DCIM'), { recursive: true }); file(path.join(w.card, 'A\\B.MOV'), 'x');
    const before = around(w, []), R = await call('start-copy', panel(w));
    ok(R[0].success === false && !R[0].emptyReason && R[0].errors === 1 && told(R[0], [['A\\B.MOV', NAME]]) && R[0].errorList.length === 1, 'one error, the file');
    ok(differs(w, before, []).length === 0, 'nothing is written');
  }

  console.log('\na Backup beside it, and only what is new');
  {
    const w = place(), bad = plant(w, 6), before = around(w, []), st = fs.statSync(path.join(w.card, 'DCIM/100/CLIP2.MOV'));
    const key = (rel, s) => rel + '|' + s.size + '|' + Math.floor(s.mtimeMs / 1000), x = path.join(w.card, up(6) + 'home\\new.txt');
    const R = await call('start-copy', panel(w, { backupRoot: w.at('backup') }, { onlyNew: true }, { skipKeys: [key('DCIM/100/CLIP2.MOV', st), key('../'.repeat(6) + 'home/new.txt', fs.statSync(x))] }));
    ok(R.length === 2 && R.every(r => r.skippedFiles === 1), 'two drives, one file passed over');
    check('both', w, R, before, bad, { rels: Object.keys(GOOD).filter(r => !/CLIP2/.test(r)) });
  }

  console.log('\ncopy again');
  {
    const w = place(), bad = plant(w, 6), R = await call('start-copy', panel(w)), dir = R[0].destPath;
    ok(R[0].failedFiles.length === 0, 'none of them is offered to be copied again');
    fs.unlinkSync(path.join(dir, 'DCIM/100/CLIP2.MOV'));
    const before = around(w, [dir]), rel = up(6) + 'home\\mine.txt', slashed = rel.replace(/\\/g, '/');
    const r = await call('recopy-failed', { sourcePath: w.card, sourceName: 'CARD', destPath: dir, mode: 'slow', files: ['DCIM/100/CLIP2.MOV', rel, 'DCIM/100/INFO.XML'], destRelMap: { [slashed]: slashed, [rel]: rel }, destIndex: 0, destName: 'PROJECT', quarantined: [], sameCard: await H.sameCard(w.card, ['DCIM/100/CLIP2.MOV']) });
    ok(r.success === false && r.copiedFiles === 1 && rollIs(dir, w.card, Object.keys(GOOD)) && bad.every(([f, why]) => (f === rel || f === 'DCIM/100/INFO.XML' ? r.errorList : r.stillOnCard).some(e => e.file === f && e.error === why)) && r.stillOnCard.length === bad.length - 2, 'asked for by name: only the good file is copied, the others are errors; those not asked for are named as still on the card');
    ok(differs(w, before, [dir]).length === 0, 'nothing beside the roll is made or changed');
  }

  console.log('\na stopped roll resumed');
  {
    const w = place(), bad = plant(w, 6), before = around(w, []), req = panel(w), open = fs.createReadStream, target = path.join(w.card, 'DCIM/100/CLIP2.MOV');
    fs.createReadStream = function (p) { if (p === target) call('cancel-copy'); return open.apply(this, arguments); };
    let R; try { R = await call('start-copy', req); } finally { fs.createReadStream = open; }
    ok(R[0].canceled === true && R[0].resumable === true, 'stopped, and it can be resumed');
    const again = panel(w); again.sources[0].resume = { relFolder: R[0].relFolder };
    const R2 = await call('start-copy', again);
    ok(R2[0].resumed === true && R2[0].destPath === R[0].destPath, 'resumed in its folder');
    check('resumed', w, R2, before, bad);
  }

  console.log("\nthe marker's temporary name on the card, stopped and resumed");
  for (const [label, make] of LEVELS) {
    const w = place(); file(path.join(w.card, '.ingesto-resume.json.ingesto-tmp'), 'left by a power cut');
    // Pressed Stop: at the second clip, whichever way the level reads it.
    const real = fs.renameSync; let done = false;
    fs.renameSync = (from, to) => { real(from, to); if (!done && String(from).endsWith('.ingesto-part')) { done = true; call('cancel-copy'); } };
    let r; try { [r] = await call('start-copy', make(w)); } finally { fs.renameSync = real; }
    const req = make(w); req.sources[0].resume = { relFolder: r.relFolder };
    const [r2] = await call('start-copy', req);
    ok(r.resumable === true && r2.success === true && r2.resumed === true && r2.totalFiles === Object.keys(GOOD).length && rollIs(r2.destPath, w.card, Object.keys(GOOD)), label + ': it is no file of the card, the resumed roll is whole');
  }

  console.log('\na sound card split by date');
  {
    const w = place(), D2 = '2026-12-06', dirs = {};
    fs.rmSync(path.join(w.card, 'DCIM'), { recursive: true });
    for (const [n, day] of [['T1', DAY], ['T2', D2]]) { const p = path.join(w.card, 'SOUND', n + '.WAV'); file(p, H.bytes(n, 9000)); const t = new Date(day + 'T12:00:00'); fs.utimesSync(p, t, t); dirs[day] = ['SOUND/' + n + '.WAV']; }
    const bad = plant(w, 5).filter(([f]) => !/CLIP/.test(f)), before = around(w, []);
    const rows = plain(L('rollPayloads')(setup(w, { camera: { brand: 'Zoom', model: 'F6', audio: true }, days: [DAY, D2], mediaFiles: 1 }), prefsOf(w), {})), R = [];
    for (const r of rows) R.push((await call('start-copy', r.payload))[0]);
    ok(rows.length === 2 && rows.every(r => r.payload.options.offload.split), 'two rolls');
    const other = differs(w, before, R.map(r => r.destPath));
    ok(other.length === 0, 'nothing beside the rolls is made or changed' + (other.length ? ': ' + other.join(', ') : ''));
    ok(R.every((r, i) => r.success === false && rollIs(r.destPath, w.card, dirs[rows[i].day]) && told(r, bad)), 'each roll has its take and names the entries');
  }

  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); H.cleanup(); process.exit(1); });
