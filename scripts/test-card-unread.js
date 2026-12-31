#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// A card that cannot be read, or not all of it, must not look like an empty one: main
// counts what its walk could not read, and the panel says it in the setup and in the card
// list. The same for what the copy refuses. Main's side on real folders without permissions, the page's with panel-page.js.
//
//   node scripts/test-card-unread.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const H = require('./lib/harness');
const { SND, CAM, CARD_DAYS, withSetup, pickLast, held, PP, prefsAnswer, PROJECT, OK_RESULT, ANSWER } = require('./lib/panel-card');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l + (JSON.stringify(a) === JSON.stringify(b) ? '' : ': ' + JSON.stringify(a)));
process.exitCode = 1;   // a test that ends before its last line has failed

// Folders without permissions, given back before the end: they could not be deleted otherwise.
const shut = new Set();
const close = (p, mode) => { fs.chmodSync(p, mode || 0); shut.add(p); };
const reopen = () => { for (const p of [...shut].reverse()) { try { fs.chmodSync(p, 0o755); } catch (_) {} } shut.clear(); };
process.on('exit', () => { reopen(); H.cleanup(); });
process.on('SIGINT', () => process.exit(1));

const NONE = 'This card could not be read. Do not format it.';
const SOME = (what) => what + ' could not be read. Do not format this card.';
const EMPTY = 'No picture or sound files on this card.';
const FILES = { 'DCIM/100MSDCF/A.JPG': 500, 'DCIM/100MSDCF/B.JPG': 600, 'CLIP/C.MP4': 700 };

const { call } = H.loadMain();
const { listAllFiles } = require('../src/main/sentinel');

async function mainSide() {
  console.log('\nmain: what the walk could not read is counted');
  const ask = async (card) => { const d = await call('card-days', card, 4), f = await call('card-facts', card); return { d, f, got: [d.unread, f.unread, d.total.files, f.files] }; };
  const n = (folders, files) => ({ folders, files });

  const clean = H.card(H.fresh('clean'), FILES);
  eq((await ask(clean)).got, [n(0, 0), n(0, 0), 3, 3], 'a clean card: nothing');
  eq((await ask(H.fresh('empty'))).got, [n(0, 0), n(0, 0), 0, 0], 'an empty card: nothing either');
  if (process.getuid && process.getuid() === 0) { console.log('  skip the unreadable folders (running as root, chmod does not stop it)'); return; }

  const root = H.card(H.fresh('root'), FILES); close(root);
  eq((await ask(root)).got, [n(1, 0), n(1, 0), 0, 0], 'the root cannot be listed: one folder, no file');

  const part = H.card(H.fresh('part'), FILES); close(path.join(part, 'DCIM'));
  eq((await ask(part)).got, [n(1, 0), n(1, 0), 1, 1], 'DCIM cannot be listed, another folder can: one folder, and the file beside it');
  const listed = listAllFiles(part);
  ok(Array.isArray(listed) && listed.map(f => f.p).join() === 'CLIP/C.MP4', 'without the third argument the walk answers as before');

  // Listed, but nothing in it can be measured (read without search permission).
  const files = H.card(H.fresh('files'), Object.assign({ 'DCIM/100MSDCF/._A.JPG': 'x' }, FILES)); close(path.join(files, 'DCIM/100MSDCF'), 0o444);
  eq((await ask(files)).got, [n(0, 2), n(0, 2), 1, 1], 'two files that cannot be measured are counted, the ._ file beside them is not');

  const LITTER = ['.Trashes', '.Spotlight-V100', '.fseventsd', '.TemporaryItems', '.DocumentRevisions-V100', 'System Volume Information', '$RECYCLE.BIN'];
  const sys = H.card(H.fresh('sys'), FILES);
  for (const d of LITTER) { fs.mkdirSync(path.join(sys, d)); close(path.join(sys, d)); }
  fs.mkdirSync(path.join(sys, 'CLIP', '.TemporaryItems')); close(path.join(sys, 'CLIP', '.TemporaryItems'));
  fs.mkdirSync(path.join(sys, 'CLIP', '.DocumentRevisions-V100', 'x'), { recursive: true }); close(path.join(sys, 'CLIP', '.DocumentRevisions-V100', 'x'));
  eq((await ask(sys)).got, [n(0, 0), n(0, 0), 3, 3], 'the system\'s own folders do not count, at the root, below it, and what is in them');

  console.log('\nthe engine judges the copy: such a card does not end verified');
  const levels = { reread: { mode: 'pro', proDoubleRead: true }, verify: { mode: 'pro' }, size: { mode: 'normal' }, fast: { mode: 'fast' } };
  const run = (card, name, o) => call('start-copy', { sources: [{ name: 'CARD', path: card, counter: '001' }], destinations: [{ name: 'D', path: H.fresh('dst-' + name) }],
    options: Object.assign({ proAlgo: 'xxh64', folderTemplate: '{counter}_{cardname}', writeSentinel: false }, o) });
  for (const [name, o] of Object.entries(levels)) {
    const [r] = await run(part, name, o);
    ok(!r.success && r.errors > 0 && r.errorList.some(e => e.file === 'DCIM' && e.origin === 'source'), name + ': not a success, the error names DCIM (' + r.errors + ')');
  }
  { const [r] = await run(files, 'files', levels.verify); ok(!r.success && r.errors === 2, 'files that cannot be measured: ' + r.errors + ' errors'); }
  { const [r] = await run(root, 'root', levels.verify); ok(!r.success, 'the whole card: not a success'); }
  { const [r] = await run(sys, 'sys', levels.verify); ok(r.success && !r.errors, 'only the system\'s folders: a success'); }

  console.log('\nthe panel over the real main: said before, and not verified after');
  const projects = H.fresh('projects'); fs.mkdirSync(path.join(projects, 'SHOW'));
  await call('offload-prefs-save', { projectsRoot: projects, backupRoot: '', lastProject: 'SHOW', verifyLevel: 'verify', autoStart: false });
  const API = { offloadPrefsLoad: 'offload-prefs-load', offloadPrefsSave: 'offload-prefs-save', projectsList: 'projects-list', projectState: 'project-state', projectCardCheck: 'project-card-check', projectEnsure: 'project-ensure',
    cardDays: 'card-days', cardFacts: 'card-facts', checkRollCollision: 'check-roll-collision', startCopy: 'start-copy', offloadFinish: 'offload-finish', offloadFinishRun: 'offload-finish-run' };
  const api = { checkPaths: async (l) => l.map(() => ({ ok: true })), diskFree: async () => ({ free: 1e15 }) };
  for (const [k, ch] of Object.entries(API)) api[k] = (...a) => call(ch, ...a);
  const page = await PP.load({ api }), P = page.get('P');
  page.events.onCardInserted(Object.assign({}, CAM, { path: part }));
  const read = () => P.su && P.su.loaded && !P.su.reading;
  await page.until(read, 'the setup'); await pickLast(page); await page.until(read, 'the project'); await page.settle(300);
  ok(said(page) === SOME('1 folder'), 'the setup: "' + said(page) + '"');
  ok(!page.el('su-go').disabled, 'Offload can be pressed');
  page.fire('#su-go', 'click');
  await page.until(() => P.screen === 'done' && P.done && P.done.finish, 'the result');
  ok(P.done.summary.kind === 'failed' && !P.done.finish.verified, 'the result: ' + P.done.summary.kind + ', "' + P.done.summary.title + '", verified ' + P.done.finish.verified);

  console.log('\nthe check against the project counts it too');
  const check = (card) => call('project-card-check', 'SHOW', card, 4);
  reopen();
  eq([(await check(part)).unread, (await check(part)).total], [n(0, 0), { files: 3 }], 'a card that can be read: nothing');
  close(path.join(part, 'DCIM'));
  eq([(await check(part)).unread, (await check(part)).total], [n(1, 0), { files: 1 }], 'DCIM cannot be listed: one folder, and the file beside it');
  reopen(); close(part);
  eq([(await check(part)).unread, (await check(part)).total], [n(1, 0), { files: 0 }], 'the root cannot: one folder, no file');
  reopen();
  eq((await call('project-card-check', 'SHOW', '', 4)).unread, n(0, 0), 'no card named: nothing');
  for (const later of [false, true]) {
    // Read well and then DCIM fails before the project is picked, or the other way round.
    const dcim = path.join(part, 'DCIM'); reopen(); if (later) close(dcim);
    const p = await PP.load({ api }), Q = p.get('P'), quiet = () => Q.su && Q.su.loaded && !Q.su.reading;
    p.events.onCardInserted(Object.assign({}, CAM, { path: part })); await p.until(quiet, 'the setup'); const first = said(p);
    if (later) reopen(); else close(dcim);
    await pickLast(p); await p.until(quiet, 'the project'); await p.settle(300); await p.until(quiet, 'the card');
    if (!later) ok(first === '' && said(p) === SOME('1 folder'), 'a folder fails after the reading, a project is picked: "' + said(p) + '"');
    else ok(first === SOME('1 folder') && said(p) === '' && Q.su.days.total.files === 3, 'a folder answers again: the text goes, and the card is read again with all its files (' + Q.su.days.total.files + ')');
  }
}

// What the engine refuses to copy (engine.js, scanCard, notTaken) is counted with the rest.
async function refusedSide() {
  console.log('\nmain: what the copy refuses is counted');
  const n = (folders, files) => ({ folders, files });
  const off = H.card(H.fresh('off'), { 'X.MP4': 300, 'dir/Y.MP4': 300 });
  const make = (name, links, files) => {
    const c = H.card(H.fresh(name), files || FILES);
    for (const [rel, to] of Object.entries(links)) { fs.mkdirSync(path.dirname(path.join(c, rel)), { recursive: true }); fs.symlinkSync(to, path.join(c, rel)); }
    return c;
  };
  // Both answers of main, and the list with and without the count: it must be the same one.
  const is = async (card, unread, files, l, inFacts) => {
    const d = await call('card-days', card, 4), f = await call('card-facts', card);
    eq([d.unread, f.unread, d.total.files, f.files], [unread, unread, files, inFacts || files], l);
    ok(JSON.stringify(listAllFiles(card)) === JSON.stringify(listAllFiles(card, undefined, n(0, 0))), '  and the list is the same with and without the count');
    return { d, f };
  };

  await is(make('l-off', { 'CLIP/X.MP4': path.join(off, 'X.MP4') }), n(0, 1), 3, 'a link to a file off the card: one file');
  await is(make('l-offdir', { 'CLIP/more': path.join(off, 'dir') }), n(0, 1), 3, 'a link to a folder off the card: one file, and nothing behind it is walked');
  await is(make('l-none', { 'CLIP/X.MP4': 'gone.MP4' }), n(0, 1), 3, 'a link to nothing, on the card by its path: one file');
  await is(make('l-loop', { 'CLIP/X.MP4': 'X.MP4' }), n(0, 1), 3, 'a link to itself: one file');
  await is(make('l-on', { 'CLIP/D.MP4': 'C.MP4' }), n(0, 0), 3, 'a link to a file on the same card: nothing');
  await is(make('l-ondir', { 'CLIP/pics': '../DCIM' }), n(0, 1), 3, 'a link to a folder on the same card: one file, the copy cannot take it');
  {
    const c = make('l-abs', {}); fs.symlinkSync(path.join(c, 'CLIP/C.MP4'), path.join(c, 'D.MP4'));
    await is(c, n(0, 0), 3, 'a link on the card by its whole path: nothing');
    console.log('       (this folder is ' + (fs.realpathSync(c) !== c ? 'itself reached through a link, as /var is on a Mac)' : 'reached by its real path)'));
    const twin = H.fresh('l-abs-2'); fs.symlinkSync(path.join(twin, 'X.MP4'), path.join(c, 'E.MP4')); H.card(twin, { 'X.MP4': 5 });
    await is(c, n(0, 1), 3, 'a link to a card whose name only begins the same: one file');
  }
  await is(make('l-own', { '.ingesto.json': 'CLIP/C.MP4', 'CLIP/.ingesto.json': 'C.MP4' }), n(0, 1), 3, 'a link at the root with the name of the app\'s journal: one file, below the root it is any link');
  await is(H.card(H.fresh('own'), Object.assign({ '.ingesto.json': '{}' }, FILES)), n(0, 0), 3, 'the journal itself: nothing');
  await is(make('l-dot', { 'CLIP/._X.MP4': path.join(off, 'X.MP4') }), n(0, 1), 3, 'a link that leads off with a ._ name: one file, only real ._ files are left out by the copy');
  await is(make('l-sys', { '.Trashes/a': off, '.TemporaryItems/b': off, 'CLIP/.DocumentRevisions-V100': off, '.Spotlight-V100': off, '.DS_Store': off }), n(0, 0), 3, 'links in the system\'s folders, or with their names: nothing');

  if (path.sep === '/') {
    const bs = H.card(H.fresh('bs'), Object.assign({ 'CLIP/a\\b.MP4': 40 }, FILES));
    await is(bs, n(0, 1), 4, 'a file with a backslash in its name: one file, and it is still listed');
    ok(listAllFiles(bs).some(f => f.p === 'CLIP/a\\b.MP4'), '  under its own name');
    await is(H.card(H.fresh('bsdir'), Object.assign({ 'x\\y/A.MP4': 40, 'x\\y/c\\d.MP4': 40, 'x\\y/z\\z/B.MP4': 40 }, FILES)), n(1, 0), 6, 'a folder with one: one folder, once, whatever is in it, and that is still listed');
    await is(make('bslink', { 'CLIP/a\\b.MP4': 'C.MP4', 'CLIP/c\\d.MP4': path.join(off, 'X.MP4') }), n(0, 2), 3, 'links with one: a file each, wherever they lead');
    await is(H.card(H.fresh('bssys'), Object.assign({ '.TemporaryItems/a\\b': 4, 'CLIP/._a\\b.MP4': 4 }, FILES)), n(0, 0), 3, 'in a system folder, or a ._ file: nothing', 4);   // card-facts lists what is in .TemporaryItems, as before
    if (!(process.getuid && process.getuid() === 0)) {
      const c = H.card(H.fresh('bsshut'), Object.assign({ 'x\\y/A.MP4': 40 }, FILES)); close(path.join(c, 'x\\y'));
      await is(c, n(1, 0), 3, 'a folder with one that cannot be listed either: still one');
    }
  } else console.log('  skip the names with a backslash (Windows has none)');

  {
    const c = make('l-only', { 'X.MP4': path.join(off, 'X.MP4') }, {});
    const { d, f } = await is(c, n(0, 1), 0, 'a card that holds only a link that leads off it: one file, none listed');
    const page = await withSetup({ card: CAM, api: { cardDays: async () => d, cardFacts: async () => f } });
    ok(said(page) === NONE, 'the setup: "' + said(page) + '"');
  }

  // What it costs: nothing without the count, and with it only for a link.
  const cost = (card, unread) => {
    const real = {}, native = fs.realpathSync.native, seen = { realpath: 0, other: 0 };
    for (const k of ['statSync', 'lstatSync', 'readdirSync', 'readlinkSync']) { real[k] = fs[k]; fs[k] = function (...a) { seen.other++; return real[k].apply(fs, a); }; }
    fs.realpathSync.native = (...a) => { seen.realpath++; return native(...a); };
    try { listAllFiles(card, undefined, unread); } finally { Object.assign(fs, real); fs.realpathSync.native = native; }
    return seen;
  };
  const linked = make('c-link', { 'CLIP/D.MP4': 'C.MP4', 'CLIP/X.MP4': path.join(off, 'X.MP4') }), plain = H.card(H.fresh('c-plain'), FILES);
  const base = cost(linked), counted = cost(linked, n(0, 0));
  ok(base.realpath === 0 && counted.other === base.other + 1 && counted.realpath > 0, 'without the third argument no link is followed (' + JSON.stringify([base, counted]) + ')');
  eq(cost(plain, n(0, 0)), cost(plain), 'a card without links costs the same with it');
}

// Every kind of entry the engine refuses, offloaded for real: the entries its result names are
// the ones the walk of the same card counts, folders apart from files, no more and no less.
async function realCopy() {
  console.log('\nthe real copy: what it names is what the walk counts');
  if (path.sep !== '/') { console.log('  skip (no name with a backslash and no pipe on Windows)'); return; }
  const off = H.card(H.fresh('rc-off'), { 'X.MP4': 300, 'dir/Y.MP4': 300 }), X = path.join(off, 'X.MP4'), DIR = path.join(off, 'dir');
  const projects = H.fresh('rc-projects'); fs.mkdirSync(path.join(projects, 'SHOW'));
  await call('offload-prefs-save', { projectsRoot: projects, backupRoot: '', lastProject: 'SHOW', verifyLevel: 'verify', autoStart: false });
  const LEVELS = { reread: { mode: 'pro', proDoubleRead: true }, verify: { mode: 'pro' }, size: { mode: 'normal' }, fast: { mode: 'fast' } };

  // What is made at a path: a file of so many bytes, a link, a pipe, a folder with things in it.
  const link = (to) => (p) => fs.symlinkSync(to, p), pipe = (p) => execFileSync('mkfifo', [p]);
  const dir = (inside) => (p) => { fs.mkdirSync(p); put(p, inside); };
  const put = (root, all) => { for (const [rel, what] of Object.entries(all)) { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); if (typeof what === 'function') what(p); else H.card(root, { [rel]: what }); } };
  const clips = dir({ 'C9.MP4': 90, 'sub/C8.MP4': 80 });
  let cards = 0;
  const cardOf = (files, all) => { const c = H.card(H.fresh('rc-' + (++cards)), files); put(c, all); return c; };

  // The card offloaded, then read again, and the setup with these answers.
  const offload = async (card, level) => {
    const [r] = await call('start-copy', { sources: [{ name: 'CARD', path: card, counter: '001' }], destinations: [{ name: 'D', path: H.fresh('rc-dst') }],
      options: Object.assign({ proAlgo: 'xxh64', folderTemplate: '{counter}_{cardname}', writeSentinel: false }, LEVELS[level]) });
    // A warning is about the run, not about an entry: "(card read)", what the computer kept in memory.
    const named = r.errorList.filter(e => e.phase !== 'warning').map(e => e.file).sort(), folders = named.filter(f => fs.lstatSync(path.join(card, f)).isDirectory()).length;
    return { r, named, count: { folders, files: named.length - folders } };
  };
  const reading = async (card) => {
    const d = await call('card-days', card, 4), f = await call('card-facts', card), c = await call('project-card-check', 'SHOW', card, 4);
    const page = await withSetup({ card: CAM, api: { cardDays: async () => d, cardFacts: async () => f, projectCardCheck: async () => c } });
    return { counts: [d.unread, f.unread, c.unread], listed: [d.total.files, f.files, c.total.files], text: said(page), list: JSON.stringify(listAllFiles(card)) === JSON.stringify(listAllFiles(card, undefined, { folders: 0, files: 0 })) };
  };
  const words = (n) => SOME([n.folders && n.folders + (n.folders === 1 ? ' folder' : ' folders'), n.files && n.files + (n.files === 1 ? ' file' : ' files')].filter(Boolean).join(' and '));
  const same = (label, e, w, names, count, listedToo, text) => {
    const got = [e.r.success, e.named, e.count, w.counts, w.listed, w.text, w.list];
    eq(got, [false, names.slice().sort(), count, [count, count, count], [listedToo, listedToo, listedToo], text, true], label);
  };

  // [what it is, its name, how it is made, folder or file, how many files of it are listed].
  // alone: a disk that ignores capitals has another one of these under that name already.
  const KINDS = [
    ['a file with a backslash', 'CLIP/a\\b.MP4', 40, 'file', 1],
    ['a folder with a backslash', 'CLIP/x\\y', dir({ 'A.MP4': 40, 'c\\d.MP4': 40, 'far.MP4': link(X) }), 'folder', 2],
    ['a link with a backslash, to a file on the card', 'CLIP/l\\n.MP4', link('C.MP4'), 'file', 0],
    ['a link with a backslash that leads off the card', 'CLIP/o\\f.MP4', link(X), 'file', 0],
    ['a link to a file off the card', 'CLIP/OFF.MP4', link(X), 'file', 0],
    ['a link to a folder off the card', 'CLIP/off', link(DIR), 'file', 0],
    ['a link to nothing', 'CLIP/GONE.MP4', link('none.MP4'), 'file', 0],
    ['a link to a folder on the card', 'CLIP/pics', link('../DCIM'), 'file', 0],
    ['other capitals, a file', '.INGESTO.JSON', 40, 'file', 1],
    ['other capitals, a folder', '.INGESTO.JSON.d', dir({ 'C9.MP4': 90, 'a\\b.MP4': 9, 'far.MP4': link(X) }), 'folder', 2],
    ['other capitals, a link to a file on the card', '.INGESTO.JSON.on', link('CLIP/C.MP4'), 'file', 0],
    ['other capitals, a link that leads off the card', '.INGESTO.JSON.off', link(X), 'file', 0],
    ['other capitals, a pipe', '.INGESTO.JSON.pipe', pipe, 'file', 0],
    ['other capitals and a backslash', '.INGESTO.JSON.a\\b', 40, 'file', 1],
    ['other capitals, the marker of a stopped copy', '.INGESTO-RESUME.JSON', 40, 'file', 1],
    ['other capitals, the write test', '.Ingesto_wtest_1', 40, 'file', 1],
    ['a long s', '.inge\u017Fto.json.s', 40, 'file', 1],
    ['an st ligature', '.inge\uFB06o.json.st', 40, 'file', 1],
    ['exact name, a link to a file on the card', '.ingesto.json.on1', link('CLIP/C.MP4'), 'file', 0],
    ['exact name, a link that leads off the card', '.ingesto.json.off1', link(X), 'file', 0],
    ['exact name, a folder', '.ingesto.json.d1', clips, 'folder', 0],
    ['exact name of the marker, a folder', '.ingesto-resume.json', clips, 'folder', 0, 'alone'],
    ['exact name of the write test, a folder', '.ingesto_wtest_2', clips, 'folder', 0],
    ['exact name, a pipe', '.ingesto.json.pipe1', pipe, 'file', 0],
    ['begins with the exact name, a file with a backslash', '.ingesto.json.A\\B.MP4', 40, 'file', 0],
    ['begins with the exact name, a folder with a backslash', '.ingesto.json.C\\D', clips, 'folder', 0],
    ['begins with the exact name, a file with a line break', '.ingesto.json.A\nB.MP4', 40, 'file', 0],
    ['a file with a line break', 'CLIP/a\nb.MP4', 40, 'file', 1],
    ['a file with a Unicode line break', 'CLIP/a\u2028b.MP4', 40, 'file', 1],
    ['a folder with a line break', 'CLIP/x\ny', dir({ 'A.MP4': 40, 'c\nd.MP4': 40, 'far.MP4': link(X) }), 'folder', 2],
    ['a link with a line break, to a file on the card', 'CLIP/l\nn.MP4', link('C.MP4'), 'file', 0],
    ['the name of the Finder\'s icon file, not empty', 'CLIP/Icon\r', 40, 'file', 1],
    ['a pipe among the clips', 'CLIP/P.MP4', pipe, 'file', 0],
    ['a pipe with a ._ name', 'CLIP/._P.MP4', pipe, 'file', 0],
    ['a link to a pipe on the card', 'CLIP/LP.MP4', (p) => { pipe(p + '.sys'); fs.mkdirSync(path.join(path.dirname(p), '.TemporaryItems'), { recursive: true }); fs.renameSync(p + '.sys', path.join(path.dirname(p), '.TemporaryItems', 'p')); link('.TemporaryItems/p')(p); }, 'file', 0],
  ];
  const names = Object.keys(LEVELS), one = (kind) => ({ folders: kind === 'folder' ? 1 : 0, files: kind === 'folder' ? 0 : 1 });
  for (const [i, [what, name, make, kind, more]] of KINDS.entries()) {
    const card = cardOf(FILES, { [name]: make }), level = names[i % names.length];
    same(what + ' (' + level + ')', await offload(card, level), await reading(card), [name], one(kind), 3 + more, words(one(kind)));
  }

  const ALL = KINDS.filter(k => !k[5]), all = cardOf(FILES, Object.fromEntries(ALL.map(k => [k[1], k[2]]))), sum = { folders: ALL.filter(k => k[3] === 'folder').length, files: ALL.filter(k => k[3] === 'file').length };
  for (const level of names) same('all of them on one card, ' + level + ' (' + JSON.stringify(sum) + ')', await offload(all, level), await reading(all), ALL.map(k => k[1]), sum, 3 + ALL.reduce((a, k) => a + k[4], 0), words(sum));

  // Nothing else on the card: what is listed decides between the two texts.
  for (const [what, name, more, text] of [['only a folder with the exact name', '.ingesto.json.d', 0, NONE], ['only one in other capitals', '.INGESTO.JSON.d', 2, SOME('1 folder')]]) {
    const card = cardOf({}, { [name]: clips });
    same(what + ': "' + text + '"', await offload(card, 'verify'), await reading(card), [name], one('folder'), more, text);
  }

  console.log('\nand what it passes over without a word is not counted');
  const OWN = { '.ingesto.json': '{}', '.ingesto.json.tmp': 'x', '.ingesto.json.unreadable': 'x', '.ingesto-resume.json': '{}', '.ingesto_wtest_1': 'x' };
  const LEFT = { '._A.JPG': 'x', 'CLIP/._C.MP4': 'x', '.DS_Store': 'x', '.Trashes/T.MP4': 5, '.Trashes/far': link(X), '.fseventsd/a': 5, '.Spotlight-V100': link(DIR), 'System Volume Information/a\\b': 5, 'CLIP/D.MP4': link('C.MP4'), 'CLIP/Icon\r': '', '.ingesto-resume.json.ingesto-tmp': 'x' };
  const good = cardOf(FILES, Object.assign({}, OWN, LEFT));
  for (const level of names) {
    const e = await offload(good, level), w = await reading(good), no = { folders: 0, files: 0 };
    eq([e.r.success, e.r.errors, e.named, w.counts, w.listed, w.text, w.list], [true, 0, [], [no, no, no], [3, 3, 3], '', true], level + ': a success, nothing counted, nothing said');
  }
}

const said = (page) => (page.el('su-unread').hidden ? '' : page.el('su-unread').textContent);
const box = (page) => page.el('su-days').children.map(c => c.textContent).join('|');
const facts = (page) => page.el('su-card-facts').children.map(c => c.textContent).join('|');
// The yellow line of each card in the list, by its path.
const listed = (page) => Object.fromEntries(page.el('idle-cards').children.map(r => [r.dataset.path, r.children[0].children.filter(c => c.className === 'warn').map(c => c.textContent).join('|')]));
const none = { days: [], nonMedia: { files: 0, bytes: 0 }, shared: { files: 0, bytes: 0 }, total: { files: 0, bytes: 0 }, latestDay: '', oldestDay: '', print: '' };
const U = (folders, files) => ({ unread: { folders, files } });

async function pageSide() {
  console.log('\nthe text');
  {
    const t = (await PP.load({})).get('unreadText'), d = (n, u) => Object.assign({ total: { files: n } }, u);
    eq([t(d(0, U(1, 0)), null), t(d(0, U(0, 2)), null), t(null, null), t(null, { files: 6, bytes: 1 })], [NONE, NONE, NONE, NONE], 'nothing listed and an error, or no answer');
    eq([t(d(3, U(1, 0))), t(d(3, U(2, 0))), t(d(3, U(0, 1))), t(d(3, U(0, 3))), t(d(3, U(2, 1))), t(d(3, U(1, 2)))],
      [SOME('1 folder'), SOME('2 folders'), SOME('1 file'), SOME('3 files'), SOME('2 folders and 1 file'), SOME('1 folder and 2 files')], 'files and errors, singular and plural');
    eq([t(d(3, U(0, 0)), U(0, 0)), t(d(0, U(0, 0)), U(0, 0)), t(d(3)), t({}, {}), t(d(3, { unread: 7 })), t(d(3, U('2', NaN)), { unread: { folders: -1, files: null } })], ['', '', '', '', '', ''], 'nothing wrong, or nothing that is a number: no text');
    ok(t(d(3, U(0, 0)), U(1, 0)) === SOME('1 folder') && t(d(3, U(1, 0)), U(1, 0)) === SOME('1 folder'), 'both answers count the same card: the higher number, not the sum');
  }

  console.log('\nin the setup and in the list');
  const show = async (days, f, card) => withSetup({ card: card || CAM, api: { cardDays: async () => days, cardFacts: async () => f } });
  {
    const page = await show(Object.assign({}, none, U(1, 0)), Object.assign({ files: 0, bytes: 0, clips: 0 }, U(1, 0)));
    ok(said(page) === NONE && box(page) === 'No recording dates found.', 'nothing listed: "' + said(page) + '" / "' + box(page) + '"');
    ok(!/\b0 (B|files|clips)/.test(facts(page)) && /Sony FX3/.test(facts(page)), 'the facts line leaves the zeros out: ' + facts(page));
    page.fire('#su-close', 'click');
    ok(listed(page)[CAM.path] === NONE, 'the list says it too');
    page.events.onCardInserted(SND); await page.settle(250); page.fire('#su-close', 'click');
    eq(listed(page)[CAM.path], NONE, 'another card comes in: the line stays with its own card');
  }
  {
    const page = await show(Object.assign({}, CARD_DAYS, U(2, 0)), Object.assign({ files: 6, bytes: 600, clips: 6 }, U(2, 0)));
    ok(said(page) === SOME('2 folders') && page.el('su-days').children.length === 3, 'files and two folders: "' + said(page) + '", and the dates that were found');
    ok(/6 files\|600 B\|6 clips/.test(facts(page)) && !page.el('su-go').disabled, 'the facts stay, and Offload can be pressed: ' + facts(page));
    page.fire('#su-close', 'click'); ok(listed(page)[CAM.path] === SOME('2 folders'), 'the list says it too');
  }
  {
    const page = await show(null, null);
    ok(said(page) === NONE && box(page) === 'No recording dates found.' && !/\b0 B/.test(facts(page)), 'main gave no answer: "' + said(page) + '" / "' + box(page) + '"');
  }
  {
    const page = await show(none, { files: 0, bytes: 0, clips: null });
    ok(said(page) === '' && box(page) === EMPTY && /0 files\|0 B/.test(facts(page)), 'an empty card that can be read: "' + box(page) + '"');
    page.fire('#su-close', 'click'); ok(listed(page)[CAM.path] === '', 'and no line in the list');
  }
  {
    const gate = held(), page = await withSetup({ pick: false, card: CAM, api: { cardDays: async () => { await gate.p; return CARD_DAYS; } } });
    ok(said(page) === '' && box(page) === 'Reading the card...', 'while the card is read nothing is said of it');
    page.fire('#su-close', 'click'); ok(listed(page)[CAM.path] === '', 'nor in the list, for a card never read');
    gate.release();
  }
  {
    // The dates are there and the project is still read.
    const gate = held(), page = await withSetup({ pick: false, card: CAM, api: { offloadPrefsLoad: prefsAnswer({ autoStart: true }), projectState: async () => { await gate.p; return PROJECT; }, cardDays: async () => Object.assign({}, CARD_DAYS, U(1, 0)) } });
    ok(said(page) === SOME('1 folder') && box(page) === '', 'dates found, the project still read: not "No recording dates found."');
    gate.release(); await page.settle(100); ok(page.el('su-days').children.length === 3, 'then the dates');
  }

  console.log('\nwhen it goes');
  const open = (page) => { page.fire('#idle-cards', 'click', { target: { closest: () => ({ dataset: { path: CAM.path } }) } }); return page.settle(250); };
  const bad = async () => {
    let good = false;
    const page = await withSetup({ card: CAM, api: { cardDays: async () => (good ? CARD_DAYS : Object.assign({}, none, U(1, 0))), cardFacts: async () => (good ? { files: 6, bytes: 600, clips: 6 } : Object.assign({ files: 0, bytes: 0, clips: 0 }, U(1, 0))) } });
    page.good = () => { good = true; }; return page;
  };
  {
    const page = await bad(); page.fire('#su-close', 'click'); page.good();
    ok(listed(page)[CAM.path] === NONE, 'said from the reading before'); await open(page);
    ok(said(page) === '' && page.el('su-days').children.length === 3, 'set up again and read well: gone'); page.fire('#su-close', 'click');
    ok(listed(page)[CAM.path] === '', 'and gone from the list');
  }
  {
    // Another rollover hour reads the open setup's card again, its facts too.
    const page = await bad(); page.good();
    page.fire('#btn-settings', 'click'); page.sel('.step').dataset.step = 'rollover'; page.sel('.step').dataset.d = '1'; page.fire('.step', 'click'); await page.settle(20);
    page.fire('#btn-back', 'click'); await page.settle(250);
    ok(said(page) === '' && /6 files\|600 B/.test(facts(page)), 'read again behind Settings: gone, with the new facts: ' + facts(page));
  }
  {
    const page = await bad(); page.events.onCardGone(CAM.path);
    ok(!Object.keys(page.get('P').unread).length, 'the card went: forgotten');
    page.good(); page.events.onCardInserted(CAM); ok(said(page) === '', 'a card new at that path starts without it');
    await page.settle(250); page.fire('#su-close', 'click'); ok(listed(page)[CAM.path] === '', 'also in the list');
  }

  console.log('\na later reading of the same card');
  {
    let check = {}, days = CARD_DAYS;
    const total = (n) => ({ total: { files: n } }), page = await withSetup({ card: CAM, api: { projectCardCheck: async () => Object.assign({ perDay: {}, skipKeysByDay: {}, totalIngested: 0 }, check), cardDays: async () => days } });
    const P = page.get('P'), checked = async (c) => { check = c; await page.get('loadProject')(false); return said(page); }, asked = async (d) => { days = d; await page.get('askDamaged')(P.su); return said(page); };
    ok(said(page) === '', 'read well: nothing');
    ok(await checked(Object.assign(total(4), U(1, 0))) === SOME('1 folder'), 'the check against the project could not read a folder: "' + said(page) + '"');
    ok(await checked({}) === SOME('1 folder'), 'an answer that says nothing of it changes nothing');
    ok(await checked(Object.assign(total(6), U(0, 0))) === '', 'one without errors clears it');
    ok(await checked(Object.assign(total(3), U(0, 2), { totalMedia: 0 })) === SOME('2 files'), 'no media listed, but other files: not "This card could not be read"');
    ok(await checked(Object.assign(total(0), U(1, 0))) === NONE, 'nothing at all listed now: that');
    check = {};
    ok(await asked(Object.assign({}, CARD_DAYS, U(0, 0))) === '', 'the dates asked for again, without errors: gone');
    ok(await asked(Object.assign({}, CARD_DAYS, { print: 'less' }, U(2, 0))) === SOME('2 folders'), 'with errors: "' + said(page) + '", though the card then looks like another one');
    ok(await asked(null) === SOME('2 folders'), 'no answer: it stays');
    const g = held(), old = (async () => { days = g.p.then(() => Object.assign({}, CARD_DAYS, U(0, 0))); await page.get('askDamaged')(P.su); })();
    ok(await checked(Object.assign(total(4), U(1, 0))) === SOME('1 folder'), 'an older question still open, a newer one answered');
    g.release(); await old; ok(said(page) === SOME('1 folder'), '  the older answer does not clear it');
    page.fire('#su-close', 'click'); ok(listed(page)[CAM.path] === SOME('1 folder'), 'the list says it');
  }
  {
    // The dates on screen come from a reading that missed a folder: they are read again, once.
    let reads = 0; const part = Object.assign({}, CARD_DAYS, U(1, 0));
    const page = await withSetup({ pick: false, card: CAM, api: { cardDays: async () => { reads++; return part; }, projectCardCheck: async () => ({ perDay: {}, skipKeysByDay: {}, totalIngested: 0, total: { files: 6 }, unread: { folders: 0, files: 0 } }) } });
    page.fire('#su-days', 'click', { target: { closest: () => ({ querySelector: () => ({ dataset: { day: '2026-12-21' }, disabled: false }) }) } });
    await pickLast(page, 300); const n = reads; await page.get('loadProject')(false); await page.settle(50);
    ok(n === 2 && reads === 2 && said(page) === SOME('1 folder') && page.get('P').su.loaded, 'a card that answers now so, now so: read again once, and the text stays (' + reads + ' readings)');
    eq(page.get('P').su.ticked, ['2026-12-19', '2026-12-22'], '  a date unticked by hand stays so');
  }

  console.log('\nafter the offload');
  const offload = async (o) => {
    const gate = held(); if (!o.late) gate.release();
    const page = await withSetup({ card: CAM, api: Object.assign({ cardDays: async () => Object.assign({}, CARD_DAYS, U(1, 0)), startCopy: async () => [OK_RESULT(), OK_RESULT()], offloadFinish: async () => { await gate.p; return ANSWER({ verified: o.verified }); }, offloadFinishRun: async () => ANSWER({ verified: o.verified }) }, o.api || {}) });
    if (o.multi) { page.sel('.seg-btn').dataset.media = 'sound'; page.fire('.seg-btn', 'click'); }
    page.gate = gate; ok(said(page) === SOME('1 folder'), 'said before');
    page.fire('#su-go', 'click'); await page.until(() => page.get('P').screen === 'done', 'the result');
    if (!o.late) { await page.settle(50); ok(!!page.get('P').done.multi === !!o.multi, '  ' + (o.multi ? 'several rolls' : 'one roll')); page.fire('#dn-done', 'click'); }
    return page;
  };
  for (const multi of [false, true]) for (const verified of [true, false]) {
    const page = await offload({ multi, verified });
    ok(listed(page)[CAM.path] === (verified ? '' : SOME('1 folder')), '  main ' + (verified ? 'confirms it as verified: gone from the list' : 'does not confirm it: the text stays'));
  }
  {
    const page = await offload({ late: true, verified: true }); page.fire('#dn-done', 'click');
    ok(listed(page)[CAM.path] === SOME('1 folder'), '  Done before main has answered: still there');
    page.gate.release(); await page.settle(50); ok(listed(page)[CAM.path] === '', '  and gone from the list on screen with the answer');
  }
  for (const other of [false, true]) {
    const page = await offload({ late: true, verified: true }); page.fire('#dn-done', 'click');
    if (other) { page.events.onCardGone(CAM.path); page.events.onCardInserted(CAM); } else page.fire('#idle-cards', 'click', { target: { closest: () => ({ dataset: { path: CAM.path } }) } });
    await page.settle(250); page.gate.release(); await page.settle(50);
    if (!page.el('scr-setup').hidden) page.fire('#su-close', 'click');
    ok(listed(page)[CAM.path] === SOME('1 folder'), '  ' + (other ? 'another card at its place' : 'the card set up once more') + ' before that, with an error of its own: that one stays');
  }
  {
    // The announcement that it went was missed, and the panel looks at the cards itself.
    const page = await withSetup({ card: CAM, api: { cardDays: async () => null, cardsRefresh: async () => [SND] } });
    page.fire('#su-close', 'click'); await page.events.onPopoverShown(); await page.settle(20);
    eq([listed(page), Object.keys(page.get('P').unread)], [{ [SND.path]: '' }, []], 'gone when the panel looks again');
  }
}

(async () => {
  await mainSide();
  reopen();
  await refusedSide();
  reopen();
  await realCopy();
  await pageSide();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
