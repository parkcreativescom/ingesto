#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Projects (Offload phase 5): the list under the projects root, what a
// project already holds on the main and the backup drive (days, rolls,
// camera letters), the project folders made on both drives, and the card
// checked against the project's manifests ("already offloaded").
//
// The card check runs a real ingest through the real IPC handler.
//
//   node scripts/test-projects.js
//
const fs   = require('fs');
const path = require('path');
const H    = require('./lib/harness');
const { cleanProjectName, rollFromVolumeName, nextDayNumber, firstFreeLetter, defaultProjectName } = require('../src/shared/offload-projects');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };
const at = (p, t) => fs.utimesSync(p, t, t);
// Every file and folder under dir with its size and dates, to prove a card
// was not written on.
function treeState(dir) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name), st = fs.lstatSync(p);
      out.push(path.relative(dir, p) + '|' + (e.isDirectory() ? 'dir' : st.size) + '|' + st.mtimeMs);
      if (e.isDirectory()) walk(p);
    }
  })(dir);
  return out.join('\n');
}

const CAM   = '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}';
const SOUND = '{shootdate}_Day{day}/Sound_Media/{roll}';

// A folder of this test stands in for /Volumes: a drive in `mounted` is on a device of its
// own, `silent` ones never answer. Set before main.js makes its decider.
const drives = require('../src/main/main-drive').disk, VOL = H.fresh('Volumes'), mounted = new Set(), silent = new Set();
const volOf = (p) => path.relative(VOL, p).split(path.sep)[0];
drives.volumes = VOL; drives.ms = 150;
const answers = (real) => async (p) => {
  if (silent.has(volOf(p))) return new Promise(() => {});
  const st = await real(p); if (path.dirname(p) === VOL && mounted.has(volOf(p))) st.dev = -1; return st;
};
drives.lstat = answers(fs.promises.lstat); drives.stat = answers(fs.promises.stat);
setInterval(() => {}, 1000);   // the deadlines of the app do not keep the test alive

const { call } = H.loadMain({ version: 'test-projects' });
// After loadMain: projects.js pulls in manifests.js, which takes `app` from
// electron, and only the harness's stand-in has one.
const P = require('../src/main/projects');

(async () => {

console.log('\nthe list: folders newest first, hidden ones left out, history merged');
{
  const root = H.fresh('list');
  for (const n of ['OLD', 'MIDDLE', 'NEW', '.hidden', '_archive']) fs.mkdirSync(path.join(root, n));
  fs.writeFileSync(path.join(root, 'loose.txt'), 'not a project');
  at(path.join(root, 'OLD'), new Date('2026-11-01T10:00:00Z'));
  at(path.join(root, 'MIDDLE'), new Date('2026-11-15T10:00:00Z'));
  at(path.join(root, 'NEW'), new Date('2026-12-01T10:00:00Z'));
  const names = P.listProjects(root, []).map(p => p.name);
  ok(names.join() === 'NEW,MIDDLE,OLD', 'newest modification first (' + names.join(', ') + ')');
  ok(!names.includes('.hidden') && !names.includes('_archive'), 'names starting with . or _ are skipped');
  ok(!names.includes('loose.txt'), 'a loose file is not a project');
  const first = P.listProjects(root, [])[0];
  ok(first.path === path.join(root, 'NEW') && typeof first.mtime === 'number', 'each entry has its path and date');

  const hist = [
    { ts: new Date('2026-12-05T10:00:00Z').getTime(), rec: {}, dests: [{ name: 'RAID', path: path.join(root, 'ELSEWHERE') }] },
    { ts: new Date('2026-12-06T10:00:00Z').getTime(), rec: {}, dests: [{ name: 'RAID', path: path.join(root, 'OLD') + '/' }] },
    { ts: new Date('2026-12-07T10:00:00Z').getTime(), rec: {}, dests: [{ name: 'X', path: path.join(H.TMP, 'other', 'FOREIGN') }] },
    { ts: new Date('2026-12-07T10:00:00Z').getTime(), rec: {}, dests: [{ name: 'X', path: path.join(root, '_tmp') }] },
  ];
  const merged = P.listProjects(root, hist);
  const mn = merged.map(p => p.name);
  ok(mn.includes('ELSEWHERE'), 'a project of the history under this root appears even without its folder');
  ok(mn[0] === 'OLD' && mn[1] === 'ELSEWHERE', 'a recent offload puts a project first (' + mn.join(', ') + ')');
  ok(mn.filter(n => n === 'OLD').length === 1, 'a project on disk and in the history is listed once');
  ok(!mn.includes('FOREIGN'), 'a destination under another root is not listed');
  ok(!mn.includes('_tmp'), 'nor a hidden name from the history');
  ok(P.listProjects('', hist).length === 0 && P.listProjects('relative/root', []).length === 0, 'no root, or a relative one: nothing');

  const many = H.fresh('many');
  for (let i = 0; i < 20; i++) {
    const d = path.join(many, 'P' + String(i).padStart(2, '0'));
    fs.mkdirSync(d); at(d, new Date(Date.UTC(2026, 10, 1 + i)));
  }
  const capped = P.listProjects(many, []);
  ok(capped.length === 15 && capped[0].name === 'P19' && capped[14].name === 'P05', 'capped at the 15 newest (' + capped.length + ')');

  // Names the cleaning would change: a folder on the drive keeps its name, a
  // name from the history alone must be clean. Whatever is listed can be used.
  const odd = H.fresh('odd');
  for (const n of ['Night Market', 'Caf\u00e9', ' padded', 'CLEAN']) fs.mkdirSync(path.join(odd, n));
  const oddHist = [{ ts: Date.now(), rec: {}, dests: [{ name: 'X', path: path.join(odd, 'Gone Project') }, { name: 'Y', path: path.join(odd, 'GONE_CLEAN') }] }];
  const on = P.listProjects(odd, oddHist).map(p => p.name).sort();
  ok(on.join() === ['CLEAN', 'Caf\u00e9', 'GONE_CLEAN', 'Night Market'].sort().join(),
     'a folder with a space or an accent is listed, a name with a leading space is not, nor an unclean name from the history alone (' + on.join(', ') + ')');
  ok(on.every(n => P.projectNameOk(n, [odd])), 'every listed name passes projectNameOk');
  ok(!P.projectNameOk('Gone Project', [odd]) && !P.projectNameOk('New Name', [odd]) && P.projectNameOk('New_Name', [odd]),
     'a new name must be clean');
  ok(!P.projectNameOk('../odd', [odd]) && !P.projectNameOk('.', [odd]) && !P.projectNameOk('a/b', [odd]) && !P.projectNameOk('', [odd]),
     'a name that is not one plain folder name is refused');
}

console.log('\nthe Shooting Day, the free camera letter, the default name (shared with the panel)');
{
  const days = { '2026-12-01': 1, '2026-12-03': 2, '2026-12-05': 4 };
  const nd = (d) => JSON.stringify(nextDayNumber(days, d));
  ok(nd('2026-12-03') === JSON.stringify({ n: 2, conflict: false }), 'a date already in the project keeps its number (' + nd('2026-12-03') + ')');
  ok(nd('2026-12-07') === JSON.stringify({ n: 5, conflict: false }), 'a date after all the others: the highest + 1 (' + nd('2026-12-07') + ')');
  ok(nd('2026-12-04') === JSON.stringify({ n: 3, conflict: false }), 'a date between two days takes the free slot (' + nd('2026-12-04') + ')');
  ok(nd('2026-12-02') === JSON.stringify({ n: 2, conflict: true }), 'an earlier date whose slot is taken is flagged (' + nd('2026-12-02') + ')');
  ok(JSON.stringify(nextDayNumber({}, '2026-12-07')) === JSON.stringify({ n: 1, conflict: false }), 'the first day of a project is Day 1');
  ok(firstFreeLetter({}, {}) === 'A', 'an empty project: A');
  ok(firstFreeLetter({ A: 3, B: 1 }, { 'Sony FX3': 'C' }) === 'D', 'letters used by rolls and by remembered cameras are skipped');
  ok(firstFreeLetter({ A: 1, B: 1, C: 1, D: 1, E: 1, F: 1, G: 1, H: 1, I: 1, J: 1, K: 1, L: 1, M: 1, N: 1, O: 1, P: 1, Q: 1, R: 1 }, {}) === 'T',
     'S (sound) is never given to a camera');
  ok(defaultProjectName(new Date(2026, 11, 7, 9)) === '2026-12-07_CLIENT_PROJECT', 'the suggested project name is YYYY-MM-DD_CLIENT_PROJECT');
  ok(defaultProjectName('2026-12-05') === '2026-12-05_CLIENT_PROJECT', 'from a recording date');
  ok(cleanProjectName(defaultProjectName('2026-12-05')) === '2026-12-05_CLIENT_PROJECT', 'and cleaning leaves it as it is');
}

console.log('\nproject state: days, rolls and cameras over the main and the backup drive');
const MAIN = H.fresh('main'), BACKUP = H.fresh('backup');
{
  H.card(path.join(MAIN, 'NIGHT_MARKET'), {
    '20261205_Day02/Camera_Media/A_CAM/A001/CLIP/C0001.MP4': 100,
    '20261205_Day02/Camera_Media/A_CAM/A002/CLIP/C0002.MP4': 100,
    '20261205_Day02/Camera_Media/B_CAM/B001/CLIP/C0001.MP4': 100,
    '20261205_Day02/Reports/A001_20261205_120000.pdf': 'x',
    '20261206_Day03/Sound_Media/S003/TAKE_01.WAV': 100,
    '20261332_Day09/notes.txt': 'not a real date',
  });
  H.card(path.join(BACKUP, 'NIGHT_MARKET'), {
    '20261205_Day02/Camera_Media/A_CAM/A001/CLIP/C0001.MP4': 100,
    '20261206_Day03/Sound_Media/S003/TAKE_01.WAV': 100,
    '20261207_DAY04/Camera_Media/A_CAM/A003/CLIP/C0003.MP4': 100,
    '20261205_Day07/notes.txt': 'the backup numbered this date differently',
  });
  const st = P.projectState(path.join(MAIN, 'NIGHT_MARKET'), path.join(BACKUP, 'NIGHT_MARKET'), [CAM, SOUND]);
  ok(JSON.stringify(st.days) === JSON.stringify({ '2026-12-05': 2, '2026-12-06': 3, '2026-12-07': 4 }),
     'days from the day folders of both drives, _DAY folders too, the main drive wins a date both have (' + JSON.stringify(st.days) + ')');
  ok(!('2026-13-32' in st.days) && Object.keys(st.days).length === 3, 'a folder with a date that does not exist is not a day');
  ok(st.byLetter.A === 3 && st.byLetter.B === 1 && st.byLetter.S === 3,
     'rolls per letter over both drives and both templates (' + JSON.stringify(st.byLetter) + ')');
  ok(JSON.stringify(st.cameras) === '{}', 'no camera remembered yet');
  const one = P.projectState(path.join(MAIN, 'NIGHT_MARKET'), '', [CAM, SOUND]);
  ok(one.byLetter.A === 2 && !('2026-12-07' in one.days), 'with the main drive alone, only what it holds');
  const none = P.projectState(path.join(MAIN, 'NOPE'), path.join(BACKUP, 'NOPE'), [CAM, SOUND]);
  ok(JSON.stringify(none) === JSON.stringify({ days: {}, byLetter: {}, cameras: {} }), 'a project not made yet is empty');
}

console.log('\nthe camera letters a project remembers (.offload.json)');
{
  const proj = path.join(MAIN, 'NIGHT_MARKET');
  fs.writeFileSync(path.join(proj, '.offload.json'), JSON.stringify({ v: 1, note: 'keep me', cameras: { 'ARRI ALEXA 35': 'B' } }));
  ok(P.rememberCamera(proj, 'Sony FX3', 'a') === true, 'a camera is remembered');
  const j = JSON.parse(fs.readFileSync(path.join(proj, '.offload.json'), 'utf8'));
  ok(j.v === 1 && j.note === 'keep me', 'other keys of the file are kept');
  ok(j.cameras['Sony FX3'] === 'A' && j.cameras['ARRI ALEXA 35'] === 'B', 'the letter is stored upper case, next to the others');
  ok(!fs.readdirSync(proj).some(n => n.includes('.offload.json') && n !== '.offload.json'), 'no temp file left behind');
  const st = P.projectState(proj, path.join(BACKUP, 'NIGHT_MARKET'), [CAM, SOUND]);
  ok(st.cameras['Sony FX3'] === 'A' && st.cameras['ARRI ALEXA 35'] === 'B', 'projectState reads them back');
  P.rememberCamera(path.join(BACKUP, 'NIGHT_MARKET'), 'Sony FX3', 'C');
  P.rememberCamera(path.join(BACKUP, 'NIGHT_MARKET'), 'Canon C70', 'D');
  const both = P.projectState(proj, path.join(BACKUP, 'NIGHT_MARKET'), [CAM, SOUND]);
  ok(both.cameras['Sony FX3'] === 'A' && both.cameras['Canon C70'] === 'D', 'the main drive wins, the backup fills in what it lacks');
  ok(throws(() => P.rememberCamera(proj, 'Sony FX3', 'AB')) && throws(() => P.rememberCamera(proj, '  ', 'A')),
     'a letter that is not A to Z, or no name, is refused');
  ok(throws(() => P.rememberCamera(path.join(MAIN, 'NOPE'), 'Sony FX3', 'A'), /does not exist/) && !fs.existsSync(path.join(MAIN, 'NOPE')),
     'a project folder that does not exist is not created for it');
  fs.writeFileSync(path.join(proj, '.offload.json'), '{ broken');
  ok(JSON.stringify(P.projectState(proj, '', [CAM]).cameras) === '{}', 'an unreadable file reads as no memory');
  ok(P.rememberCamera(proj, 'Sony FX3', 'A') && JSON.parse(fs.readFileSync(path.join(proj, '.offload.json'), 'utf8')).cameras['Sony FX3'] === 'A',
     'and is replaced by the next write');
}

console.log('\nthe damaged files a project remembers (.offload.json)');
{
  const proj = path.join(MAIN, 'DAMAGED'); fs.mkdirSync(proj);
  const file = path.join(proj, '.offload.json'), read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ v: 1, note: 'keep me', cameras: { 'Sony FX3': 'A' } }));
  const entry = (i, more) => Object.assign({ path: 'DCIM/P' + i + '.JPG', size: 100 + i, mtime: 1000000 + i, kind: 'JPG', what: 'end', card: 'same', sample: 's' + i }, more);
  const put = (roll, entries, more) => P.rememberDamage(proj, Object.assign({ roll, dayFolder: '20261206_Day03', entries, answered: entries.map(e => e.path), whole: [] }, more));
  await put('A001', [entry(1), entry(2)]);
  ok(JSON.stringify(Object.keys(read().damaged[0])) === '["roll","dayFolder","path","size","mtime","kind","what","card","sample"]' && read().note === 'keep me' && read().cameras['Sony FX3'] === 'A', 'the entries as the plan has them; the other keys are kept');
  const before = fs.statSync(file).mtimeMs; await put('A002', []);
  ok(fs.statSync(file).mtimeMs === before, 'nothing found, nothing ended: the file is not written');
  await put('A001', [entry(1, { what: 'beginning' })]);
  ok(read().damaged.map(x => x.path + x.what).join() === 'DCIM/P2.JPGend,DCIM/P1.JPGbeginning', 'the same roll checked again: its entry is replaced, the newest last');
  const whole = (i, sample, more) => ({ entries: [], answered: [entry(i).path], whole: [Object.assign({ path: entry(i).path, size: 100 + i, mtime: 1000000 + i, sample: async () => sample }, more)] });
  await put('A003', [], whole(1, 'x')); await put('A003', [], whole(1, 's1', { size: 1 })); await put('A003', [], whole(1, 's1', { mtime: 1000005 }));
  ok(read().damaged.length === 2, 'another sample, size or date found whole: the entry stays');
  await put('A003', [], whole(1, 's1', { mtime: 1000002 }));
  ok(read().damaged.map(x => x.path).join() === 'DCIM/P2.JPG', 'the same file found whole in a later roll: it ends');
  await put('A004', Array.from({ length: 2100 }, (_, i) => entry(i + 10)));
  ok(read().damaged.length === 2000 && read().damaged[1999].path === 'DCIM/P2109.JPG' && read().damaged[0].path === 'DCIM/P110.JPG', 'the newest 2,000 are kept');
  const deep = 'D/'.repeat(300);
  await put('A005', Array.from({ length: 1500 }, (_, i) => entry(i, { path: deep + i + '.JPG' })));
  const size = fs.statSync(file).size;
  ok(size <= 1024 * 1024 && size > 900 * 1024 && read().damaged.at(-1).path === deep + '1499.JPG' && read().note === 'keep me', 'never above the 1 MB the app reads: the oldest make room (' + size + ' bytes, ' + read().damaged.length + ' entries)');
  P.rememberCamera(proj, 'X'.repeat(200), 'B'); for (let i = 0; i < 26; i++) P.rememberCamera(proj, i + 'Y'.repeat(190), 'C');
  ok(fs.statSync(file).size <= 1024 * 1024 && P.projectState(proj, '', [CAM]).cameras['Sony FX3'] === 'A', 'a camera letter written into a full file does not push it above that');
  ok(!fs.readdirSync(proj).some(n => n !== '.offload.json'), 'no temp file left behind');
  let e = null; try { await P.rememberDamage(path.join(MAIN, 'NOPE'), { roll: 'A001', dayFolder: '', entries: [entry(1)], answered: [], whole: [] }); } catch (x) { e = x; }
  ok(e && /does not exist/.test(e.message) && !fs.existsSync(path.join(MAIN, 'NOPE')), 'a drive that is gone is refused, no folder is made');
  ok(JSON.stringify(P.rollOf('20261206_Day03/Camera_Media/A_CAM/A001')) === '{"roll":"A001","dayFolder":"20261206_Day03"}', 'the roll and its day folder, from the folder of the copy');
}

console.log('\nensureProject: the folder on both drives, never a missing root');
{
  const r1 = H.fresh('roots1'), r2 = H.fresh('roots2');
  const paths = P.ensureProject([r1, r2], 'Night_Market');
  const memory = path.join(paths[0], '.offload.json'), was = '{ "cameras" : {"Sony FX3":"B"}, "own": 1 }'; fs.writeFileSync(memory, was);
  P.ensureProject([r1, r2], 'Night_Market'); ok(fs.readFileSync(memory, 'utf8') === was, 'the camera memory that is there stays as it is, byte for byte'); fs.writeFileSync(memory, '{}');
  ok(paths.length === 2 && paths[0] === path.join(r1, 'Night_Market') && paths[1] === path.join(r2, 'Night_Market'), 'returns both paths');
  ok(fs.statSync(paths[0]).isDirectory() && fs.statSync(paths[1]).isDirectory(), 'both folders exist');
  ok(P.ensureProject([r1, r2], 'Night_Market').length === 2, 'again: no error when they exist');
  ok(P.ensureProject([r1, r1 + '/'], 'Other').length === 1, 'the same root twice is made once');
  ok(throws(() => P.ensureProject([r1, r2], 'Night Market!'), /project name/), 'a name the cleaning would change is refused');
  ok(throws(() => P.ensureProject([r1], '../escape')) && !fs.existsSync(path.join(path.dirname(r1), 'escape')), 'a name climbing out of the root is refused');
  ok(throws(() => P.ensureProject([r1], '')), 'an empty name is refused');
  const gone = path.join(H.TMP, 'Volumes', 'UNPLUGGED');
  ok(throws(() => P.ensureProject([r1, gone], 'Fresh'), /not available/), 'a root that does not exist is refused');
  ok(!fs.existsSync(gone) && !fs.existsSync(path.join(r1, 'Fresh')), 'and nothing is made, on either drive');
  ok(throws(() => P.ensureProject(['relative/root'], 'Fresh'), /full path/), 'a relative root is refused');
  ok(throws(() => P.ensureProject([], 'Fresh'), /No projects folder/), 'no root at all is refused');
  fs.writeFileSync(path.join(r2, 'AFILE'), 'x');
  ok(throws(() => P.ensureProject([r1, r2], 'AFILE'), /file has the project name/) && !fs.existsSync(path.join(r1, 'AFILE')),
     'a file in the way is refused before anything is made');
}

console.log('\nproject names and rolls from volume names (shared with the panel)');
{
  ok(cleanProjectName('Night Market!') === 'Night_Market', 'cleanProjectName("Night Market!") is Night_Market');
  const r = (s) => JSON.stringify(rollFromVolumeName(s));
  ok(r('A003') === JSON.stringify({ letter: 'A', n: 3, reel: 'A003' }), 'A003 (' + r('A003') + ')');
  ok(r('A003R2VJ') === JSON.stringify({ letter: 'A', n: 3, reel: 'A003R2VJ' }), 'ARRI A003R2VJ');
  ok(r('A001_C001') === JSON.stringify({ letter: 'A', n: 1, reel: 'A001_C001' }), 'RED A001_C001');
  ok(r('A001C001') === JSON.stringify({ letter: 'A', n: 1, reel: 'A001C001' }), 'Venice A001C001');
  ok(rollFromVolumeName('Untitled') === null, 'Untitled is not a roll');
}

console.log('\nthe card against the project: offloaded once, then seen as already offloaded');
const DAY1 = '2026-12-05', DAY2 = '2026-12-06';
const T0 = new Date(2026, 11, 4, 9, 0, 0), T1 = new Date(2026, 11, 5, 14, 0, 0), T2 = new Date(2026, 11, 6, 11, 0, 0);
function makeCard(name, bigger) {
  const dir = H.card(H.fresh(name), {
    'CLIPS/A001C001.MOV': 40000,
    'CLIPS/A001C002.MOV': bigger ? 30001 : 30000,
    'CLIPS/A001C003.MOV': 20000,
    'AUDIO/T001.WAV': 10000,
    'CLIPS/A001.XML': '<clips/>',
  });
  for (const [rel, t] of [['CLIPS/A001C001.MOV', T1], ['CLIPS/A001C002.MOV', T1], ['CLIPS/A001C003.MOV', T2], ['AUDIO/T001.WAV', T2], ['CLIPS/A001.XML', T0]]) at(path.join(dir, rel), t);
  return dir;
}
const PRO = { mode: 'pro', proAlgo: 'xxh64', proDoubleRead: false, folderTemplate: CAM,
  writeChecksum: true, cksumList: false, cksumMhl: false, ascMhl: true, writeSentinel: false };
const card = makeCard('card');
const PROJ = path.join(MAIN, 'RUSHES'), PROJ_B = path.join(BACKUP, 'RUSHES');
let keys = [];
{
  fs.mkdirSync(PROJ); fs.mkdirSync(PROJ_B);
  const cardBefore = treeState(card);
  const before = await P.cardVsProject([PROJ, PROJ_B], card, 4);
  ok(before.totalMedia === 4 && before.totalIngested === 0, 'before: 4 media files, none offloaded');
  ok(before.perDay[DAY1].media === 2 && before.perDay[DAY2].media === 2, 'two per recording date');
  ok(Object.keys(before.perDay).length === 2 && !('2026-12-04' in before.perDay), 'the XML (its own date) has no date entry (not media)');

  const R = await call('start-copy', {
    sources: [{ name: 'A001', path: card, shootDate: '20261206', dayNo: 3, camLetter: 'A', rollNo: 1 }],
    destinations: [{ name: 'Main', path: PROJ }, { name: 'Backup', path: PROJ_B }],
    options: PRO });
  ok(R.every(r => r.success === true), 'the offload succeeds on both drives (' + R.map(r => r.refusalCode || r.success).join() + ')');
  const roll = path.join(PROJ, '20261206_Day03', 'Camera_Media', 'A_CAM', 'A001');
  ok(fs.existsSync(path.join(roll, 'ascmhl')), 'the roll has its ASC MHL history');

  const after = await P.cardVsProject([PROJ, PROJ_B], card, 4);
  ok(after.totalMedia === 4 && after.totalIngested === 4 && after.totalOnSomeDrives === 0, 'after: all 4 media files are already offloaded (' + after.totalIngested + ')');
  ok(after.perDay[DAY1].ingested === 2 && after.perDay[DAY2].ingested === 2, 'per date too');
  ok(JSON.stringify(after.perDay[DAY1].rolls) === JSON.stringify([{ roll: 'A001', dayFolder: '20261206_Day03' }]),
     'the roll and its day folder, once though both drives hold it (' + JSON.stringify(after.perDay[DAY1].rolls) + ')');
  keys = [...after.skipKeysByDay[DAY1], ...after.skipKeysByDay[DAY2]];
  const mt = Math.floor(fs.statSync(path.join(card, 'CLIPS/A001C001.MOV')).mtimeMs / 1000);
  ok(keys.length === 4 && keys.includes('CLIPS/A001C001.MOV|40000|' + mt), 'skip keys in the engine form rel|size|mtimeSec (' + keys[0] + ')');
  ok(!keys.some(k => k.startsWith('CLIPS/A001.XML')), 'no skip key for the XML');

  const alone = await P.cardVsProject([PROJ_B], card, 4);
  ok(alone.totalIngested === 4, 'for a run to the backup drive alone, its own rolls are enough');
  const backupOnly = await P.cardVsProject([path.join(MAIN, 'NOPE'), PROJ_B], card, 4);
  ok(backupOnly.totalIngested === 0 && backupOnly.totalOnSomeDrives === 4 && backupOnly.perDay[DAY1].onSomeDrives === 2,
     'for a two-drive run, a file on one drive only is not offloaded (' + backupOnly.totalIngested + ', on some drives ' + backupOnly.totalOnSomeDrives + ')');
  ok(Object.values(backupOnly.skipKeysByDay).flat().length === 0 && backupOnly.perDay[DAY1].rolls.length === 0, 'and gets no skip key, no roll');

  const other = makeCard('card-bigger', true);
  const diff = await P.cardVsProject([PROJ, PROJ_B], other, 4);
  ok(diff.totalIngested === 3 && diff.perDay[DAY1].ingested === 1, 'a file with the same name and another size is not offloaded');
  ok(!diff.skipKeysByDay[DAY1].some(k => k.startsWith('CLIPS/A001C002.MOV')), 'and gets no skip key');

  // A camera that restarts its numbering after a format: same names, same
  // sizes, another day. Not the same files.
  const later = makeCard('card-later');
  const T9 = new Date(2026, 11, 8, 15, 0, 0);
  for (const rel of ['CLIPS/A001C001.MOV', 'CLIPS/A001C002.MOV', 'CLIPS/A001C003.MOV', 'AUDIO/T001.WAV']) at(path.join(later, rel), T9);
  const lt = await P.cardVsProject([PROJ, PROJ_B], later, 4);
  ok(lt.totalMedia === 4 && lt.totalIngested === 0 && lt.totalOnSomeDrives === 0, 'same names and sizes from another day are not offloaded (' + lt.totalIngested + ')');
  const near = makeCard('card-near');
  at(path.join(near, 'CLIPS/A001C001.MOV'), new Date(T1.getTime() + 1000));
  at(path.join(near, 'CLIPS/A001C002.MOV'), new Date(T1.getTime() + 2000));
  const nr = await P.cardVsProject([PROJ, PROJ_B], near, 4);
  ok(nr.perDay[DAY1].ingested === 1, 'one second of slack on the date (FAT), not two (' + nr.perDay[DAY1].ingested + ')');

  // The manifest lists a file the roll no longer holds at that size.
  const clip3 = path.join(PROJ_B, '20261206_Day03', 'Camera_Media', 'A_CAM', 'A001', 'CLIPS', 'A001C003.MOV');
  const keep = fs.readFileSync(clip3);
  fs.writeFileSync(clip3, keep.subarray(0, 100)); at(clip3, T2);
  const cut = await P.cardVsProject([PROJ, PROJ_B], card, 4);
  ok(cut.totalIngested === 3 && cut.totalOnSomeDrives === 1, 'a copy cut short on one drive makes the file new again (' + cut.totalIngested + ')');
  fs.writeFileSync(clip3, keep); at(clip3, T2);

  const R2 = await call('start-copy', {
    sources: [{ name: 'A001', path: card, shootDate: '20261206', dayNo: 3, camLetter: 'A', rollNo: 2 }],
    destinations: [{ name: 'Main', path: PROJ }],
    options: Object.assign({}, PRO, { skipKeys: keys }) });
  ok(R2[0].success === true, 'a second offload with the skip keys succeeds (' + (R2[0].refusalCode || '') + ')');
  ok(R2[0].skippedFiles === keys.length, 'the engine skips exactly those files (' + R2[0].skippedFiles + ' of ' + keys.length + ')');
  ok(R2[0].copiedFiles === 1, 'only the XML is copied again (' + R2[0].copiedFiles + ')');
  ok(!fs.existsSync(path.join(PROJ, '20261206_Day03', 'Camera_Media', 'A_CAM', 'A002', 'CLIPS', 'A001C001.MOV')), 'no clip in the new roll');
  ok(treeState(card) === cardBefore, 'the card is untouched: same files, sizes and dates, nothing added');
}

console.log('\ntwo look-alike transmitters: same name, size and date, other bytes (review C1)');
{
  // Two Rode transmitters write 00001_Wireless PRO.WAV, and the same size and
  // end second are possible. A recording of the second must never be called
  // offloaded because the first was.
  const WAVNAME = '00001_Wireless PRO.WAV', SIZE = 200000, TT = new Date(2026, 11, 6, 11, 0, 0);
  const tx = (name, flipAt) => {
    const dir = H.card(H.fresh(name), { [WAVNAME]: SIZE });
    if (flipAt != null) { const b = fs.readFileSync(path.join(dir, WAVNAME)); b[flipAt] ^= 0xFF; fs.writeFileSync(path.join(dir, WAVNAME), b); }
    at(path.join(dir, WAVNAME), TT);
    return dir;
  };
  const txA = tx('tx-a'), txB = tx('tx-b', 100000);
  const SND = Object.assign({}, PRO, { folderTemplate: '{shootdate}_Day{day}/Sound_Media/{roll}' });
  const PX = path.join(MAIN, 'TX'), PXB = path.join(BACKUP, 'TX');
  fs.mkdirSync(PX); fs.mkdirSync(PXB);
  const run = (cardDir, rollNo) => call('start-copy', {
    sources: [{ name: 'S', path: cardDir, shootDate: '20261206', dayNo: 1, camLetter: 'S', rollNo }],
    destinations: [{ name: 'Main', path: PX }, { name: 'Backup', path: PXB }], options: SND });
  ok(fs.statSync(path.join(txA, WAVNAME)).size === fs.statSync(path.join(txB, WAVNAME)).size
     && Math.floor(fs.statSync(path.join(txA, WAVNAME)).mtimeMs / 1000) === Math.floor(fs.statSync(path.join(txB, WAVNAME)).mtimeMs / 1000)
     && !fs.readFileSync(path.join(txA, WAVNAME)).equals(fs.readFileSync(path.join(txB, WAVNAME))), 'the two cards: one name, one size, one second, other bytes');
  const rA = await run(txA, 1);
  ok(rA.every(r => r.success), 'the first transmitter is offloaded as S001 on both drives');
  const a1 = await P.cardVsProject([PX, PXB], txA, 4), b1 = await P.cardVsProject([PX, PXB], txB, 4);
  ok(a1.totalIngested === 1 && JSON.stringify(a1.perDay['2026-12-06'].rolls.map(r => r.roll)) === '["S001"]', 'the first is offloaded, in S001');
  ok(b1.totalMedia === 1 && b1.totalIngested === 0 && b1.totalOnSomeDrives === 0 && b1.perDay['2026-12-06'].rolls.length === 0 && Object.values(b1.skipKeysByDay).flat().length === 0,
     'the second is not: its date stays ticked, no skip key, no roll named (' + b1.totalIngested + ')');
  const rB = await run(txB, 2);
  ok(rB.every(r => r.success), 'the second gets its own roll, S002');
  const a2 = await P.cardVsProject([PX, PXB], txA, 4), b2 = await P.cardVsProject([PX, PXB], txB, 4);
  ok(JSON.stringify(a2.perDay['2026-12-06'].rolls.map(r => r.roll)) === '["S001"]' && a2.totalIngested === 1, 'now the first names S001 only');
  ok(JSON.stringify(b2.perDay['2026-12-06'].rolls.map(r => r.roll)) === '["S002"]' && b2.totalIngested === 1, 'and the second names S002 only (' + JSON.stringify(b2.perDay['2026-12-06'].rolls) + ')');
  // A roll on one drive only is a copy of the card there and not here: one drive's roll is bad, the other's is not.
  const copyB = path.join(PXB, '20261206_Day01', 'Sound_Media', 'S002', WAVNAME);
  const goodB = fs.readFileSync(copyB), badB = Buffer.from(goodB); badB[100000] ^= 0xFF;
  const stB = fs.statSync(copyB);
  fs.writeFileSync(copyB, badB); fs.utimesSync(copyB, stB.atime, stB.mtime);
  const b3 = await P.cardVsProject([PX, PXB], txB, 4);
  ok(b3.totalIngested === 0 && b3.totalOnSomeDrives === 1, 'a copy on the backup drive that differs from the card: not offloaded for a run to both drives (' + b3.totalIngested + ')');
  const b3main = await P.cardVsProject([PX], txB, 4);
  ok(b3main.totalIngested === 1, 'and still offloaded for a run to the drive whose copy is good');
  fs.writeFileSync(copyB, goodB); fs.utimesSync(copyB, stB.atime, stB.mtime);
  // A copy that cannot be read counts as not offloaded.
  if (process.getuid && process.getuid() === 0) { console.log('  skip a copy that cannot be read (running as root, chmod does not stop it)'); }
  else {
    const copyA = path.join(PX, '20261206_Day01', 'Sound_Media', 'S001', WAVNAME);
    fs.chmodSync(copyA, 0);
    const a3 = await P.cardVsProject([PX, PXB], txA, 4);
    fs.chmodSync(copyA, 0o644);
    ok(a3.totalIngested === 0 && a3.totalOnSomeDrives === 1 && a3.perDay['2026-12-06'].rolls.length === 0, 'a copy that cannot be read counts as not offloaded (' + a3.totalIngested + ')');
    const a4 = await P.cardVsProject([PX, PXB], txA, 4);
    ok(a4.totalIngested === 1, 'readable again: offloaded again');
  }
  // A camera card is as before: a real copy counts.
  const camAgain = await P.cardVsProject([PROJ, PROJ_B], card, 4);
  ok(camAgain.totalIngested === 4, 'a camera card offloaded earlier: all four files, as before');
  // Small files (whole file) and files that vanished.
  const tiny = H.card(H.fresh('tx-tiny'), { 'T.WAV': 100 }); at(path.join(tiny, 'T.WAV'), TT);
  const tiny2 = H.card(H.fresh('tx-tiny2'), { 'T.WAV': 100 }); { const b = fs.readFileSync(path.join(tiny2, 'T.WAV')); b[50] ^= 1; fs.writeFileSync(path.join(tiny2, 'T.WAV'), b); } at(path.join(tiny2, 'T.WAV'), TT);
  await call('start-copy', { sources: [{ name: 'S', path: tiny, shootDate: '20261206', dayNo: 1, camLetter: 'S', rollNo: 3 }],
    destinations: [{ name: 'Main', path: PX }, { name: 'Backup', path: PXB }], options: SND });
  ok((await P.cardVsProject([PX, PXB], tiny, 4)).totalIngested === 1 && (await P.cardVsProject([PX, PXB], tiny2, 4)).totalIngested === 0, 'a file under 48 KB is compared whole');
}

console.log('\na roll with damaged files, and whether it is a copy of this card');
{
  // Another reader gives the damaged file with other bytes in it: size and date the same.
  const c = makeCard('card-hurt'), clip = 'CLIPS/A001C001.MOV', st = fs.statSync(path.join(c, clip)), day = path.join(MAIN, 'HURT');
  fs.mkdirSync(day);
  await call('start-copy', { sources: [{ name: 'A001', path: c, shootDate: '20261206', dayNo: 3, camLetter: 'A', rollNo: 1 }], destinations: [{ name: 'Main', path: day }], options: PRO });
  const b = fs.readFileSync(path.join(c, clip)), was = b[10000]; b[10000] ^= 0xFF; fs.writeFileSync(path.join(c, clip), b); at(path.join(c, clip), st.mtime);
  ok(fs.readFileSync(path.join(c, clip))[10000] !== was, 'the largest clip has other bytes now, where the sample looks');
  ok((await P.cardVsProject([day], c, 4)).totalIngested === 0, 'without an entry the roll is of another card: everything is new');
  const mark = (more) => fs.writeFileSync(path.join(day, '.offload.json'), JSON.stringify({ damaged: [].concat(more).map(m => Object.assign({ roll: 'A001', dayFolder: '20261206_Day03', path: clip, size: st.size, mtime: Math.floor(st.mtimeMs / 1000), kind: 'MOV', what: 'end', card: 'same', sample: 'x' }, m)) }));
  mark({});
  let r = await P.cardVsProject([day], c, 4);
  ok(r.totalIngested === 4 && r.knownDamaged.length === 1 && r.knownDamaged[0].rel === clip && r.perDay[DAY1].damaged === 1 && r.perDay[DAY2].damaged === 0, 'with one, the other files decide: all four are offloaded, and one of them is damaged');
  ok(JSON.stringify(r.knownDamaged[0]) === JSON.stringify({ rel: clip, size: st.size, mtimeSec: Math.floor(st.mtimeMs / 1000), day: DAY1, kind: 'MOV', what: 'end', roll: 'A001', dayFolder: '20261206_Day03' }), 'named with its roll');
  await call('start-copy', { sources: [{ name: 'A002', path: c, shootDate: '20261206', dayNo: 3, camLetter: 'A', rollNo: 2 }], destinations: [{ name: 'Main', path: day }], options: PRO });
  r = await P.cardVsProject([day], c, 4);
  ok(r.totalIngested === 4 && r.knownDamaged.length === 0 && r.perDay[DAY1].damaged === 0, 'a second roll holds it without an entry and with other bytes: no damaged file any more, though the first still has one');
  fs.rmSync(path.join(day, '20261206_Day03', 'Camera_Media', 'A_CAM', 'A002'), { recursive: true });
  mark({ roll: 'A009' }); ok((await P.cardVsProject([day], c, 4)).totalIngested === 0, 'an entry of another roll does not count for this one');
  mark(['CLIPS/A001C001.MOV', 'CLIPS/A001C002.MOV', 'CLIPS/A001C003.MOV', 'AUDIO/T001.WAV'].map(p => { const s = fs.statSync(path.join(c, p)); return { path: p, size: s.size, mtime: Math.floor(s.mtimeMs / 1000) }; }));
  ok((await P.cardVsProject([day], c, 4)).totalIngested === 0, 'every file has one: then they are compared after all');
  mark({ what: undefined, readAgain: true });
  r = await P.cardVsProject([day], c, 4);
  ok(r.totalIngested === 3 && r.knownDamaged.length === 0 && !r.skipKeysByDay[DAY1].some(k => k.startsWith(clip)), 'the card gave other data for it: the roll does not count for this file, it is new');
}

console.log('\nthe camera rolls that hold files of a card');
{
  const SNDT = '{shootdate}_Day{day}/Sound_Media/{roll}', two = [path.join(MAIN, 'LETTERS'), path.join(BACKUP, 'LETTERS')], c = makeCard('card-letters');
  for (const d of two) fs.mkdirSync(d);
  const run = async (letter, rollNo, o) => { o = o || {}; const R = await call('start-copy', { sources: [{ name: 'X', path: o.card || c, shootDate: '20261206', dayNo: 3, camLetter: letter, rollNo }], destinations: (o.on || two).map((p, i) => ({ name: 'D' + i, path: p })), options: Object.assign({}, PRO, { folderTemplate: o.tpl || CAM }) });
    if (!R.every(r => r.success)) throw new Error('the copy: ' + JSON.stringify(R)); };
  const rolls = async (o) => (await P.cardVsProject((o && o.on) || two, (o && o.card) || c, 4, (o && o.tpls) || [CAM, SNDT])).cameraRolls || [], said = (l) => l.map(r => r.letter + r.n + ':' + r.files).join(' ');
  const at2 = (rel, d) => path.join(d || two[0], '20261206_Day03', 'Camera_Media', rel);
  // Another date in the names of a roll's manifests: when it was made.
  const madeOn = (rel, day) => { for (const d of two) { const m = path.join(at2(rel, d), 'ascmhl'); for (const n of fs.readdirSync(m)) if (/\.mhl$/.test(n)) fs.renameSync(path.join(m, n), path.join(m, n.replace(/\d{4}-\d{2}-\d{2}_\d{6}Z/, day + '_120000Z'))); } };
  ok(said(await rolls()) === '', 'nothing offloaded: none');
  await run('A', 1); let l = await rolls();
  ok(said(l) === 'A1:4' && /^\d{4}-\d{2}-\d{2}_\d{6}Z$/.test(l[0].made), 'A001 on both drives: each file once (' + JSON.stringify(l) + ')');
  ok(said(await rolls({ card: makeCard('card-letters-other', true) })) === 'A1:3', 'a file of another size does not count');
  const alike = makeCard('card-letters-alike'), f0 = path.join(alike, 'CLIPS/A001C001.MOV'), b = fs.readFileSync(f0); b[100] ^= 0xFF; fs.writeFileSync(f0, b); at(f0, T1);
  ok(said(await rolls({ card: alike })) === '', 'another card with the same names, sizes and dates: none');
  await run('S', 1, { tpl: SNDT }); ok(said(await rolls()) === 'A1:4', 'a sound roll with the same files is none');
  await run('B', 1); madeOn('A_CAM/A001', '2026-12-07'); madeOn('B_CAM/B001', '2026-12-08');
  ok(said(await rolls()) === 'B1:4 A1:4', 'as many in two rolls: the newest first (' + said(await rolls()) + ')');
  madeOn('A_CAM/A001', '2026-12-09'); ok(said(await rolls()) === 'A1:4 B1:4', 'by when it was made, not by its name');
  fs.rmSync(at2('A_CAM/A001/CLIPS/A001C003.MOV')); fs.rmSync(at2('A_CAM/A001/CLIPS/A001C003.MOV', two[1]));
  ok(said(await rolls()) === 'B1:4 A1:3', 'the most files before the newest');
  for (const d of two) fs.rmSync(at2('B_CAM', d), { recursive: true });
  await run('C', 4, { on: [two[1]] }); ok(said(await rolls()) === 'C4:4 A1:3', 'a roll on the backup alone counts');
  for (const d of two) fs.rmSync(at2('A_CAM', d), { recursive: true });
  const st = fs.statSync(path.join(c, 'CLIPS/A001C001.MOV'));
  fs.writeFileSync(path.join(two[1], '.offload.json'), JSON.stringify({ damaged: [{ roll: 'C004', dayFolder: '20261206_Day03', path: 'CLIPS/A001C001.MOV', size: st.size, mtime: Math.floor(st.mtimeMs / 1000), kind: 'MOV', what: 'end', card: 'same', sample: 'x' }] }));
  const r = await P.cardVsProject(two, c, 4, [CAM, SNDT]); ok(said(r.cameraRolls || []) === 'C4:4' && r.knownDamaged.length === 1, 'a damaged file still says whose card it is');
  // Other folders, set in Settings: known as projectState knows them.
  const own = '{shootdate}/{roll}_{cardname}', flat = [path.join(MAIN, 'FLAT')]; fs.mkdirSync(flat[0]); await run('D', 7, { on: flat, tpl: own });
  ok(said(await rolls({ on: flat, tpls: [own, SNDT] })) === 'D7:4' && P.projectState(flat[0], '', [own, SNDT]).byLetter.D === 7, 'a template of the operator: D007 in ' + own);
  ok(said(await rolls({ on: flat })) === '' && !P.projectState(flat[0], '', [CAM, SNDT]).byLetter.D, 'a folder the templates do not make is no roll, there and here');
  ok(said(await rolls({ on: two, tpls: ['{roll}'] })) === '' && !P.projectState(two[0], two[1], ['{roll}']).byLetter.C, 'nor one that is deeper than they go');
}

console.log('\nmanifests: escaped paths, entries without a date');
{
  const roll = H.fresh('mhl-roll');
  fs.mkdirSync(path.join(roll, 'ascmhl'));
  fs.writeFileSync(path.join(roll, 'ascmhl', '0001_x.mhl'), [
    '<hashlist>',
    '<hash><path size="10" lastmodificationdate="2026-12-05T13:00:00+00:00">CLIPS/A&amp;B &lt;1&gt;.MOV</path></hash>',
    '<hash><path size="11" lastmodificationdate="2026-12-05T14:00:00+01:00">CLIPS/Caf&#233;&#x41;.MOV</path></hash>',
    '<hash><path size="12" lastmodificationdate="2026-12-05T13:00:00+00:00">CLIPS/lit&amp;#233;.MOV</path></hash>',
    '<hash><path size="13">CLIPS/NODATE.MOV</path></hash>',
    '<directoryhash><path lastmodificationdate="2026-12-05T13:00:00+00:00">CLIPS</path></directoryhash>',
    '</hashlist>'].join('\n'));
  const es = await P.readAscMhlEntries(roll);
  const t = Date.UTC(2026, 11, 5, 13, 0, 0) / 1000;
  ok(es.length === 3, 'a file without a date and a folder are left out (' + es.length + ')');
  ok(es[0].rel === 'CLIPS/A&B <1>.MOV' && es[0].size === 10 && es[0].mtimeSec === t, 'named entities are decoded (' + es[0].rel + ')');
  ok(es[1].rel === 'CLIPS/Caf\u00e9A.MOV' && es[1].mtimeSec === t, 'numeric entities too, and the date keeps its time zone (' + es[1].rel + ')');
  ok(es[2].rel === 'CLIPS/lit&#233;.MOV', 'an escaped ampersand is decoded once only (' + es[2].rel + ')');
}

console.log('\nthe IPC handlers');
{
  const root = H.fresh('ipc-main'), broot = H.fresh('ipc-backup');
  const saved = await call('offload-prefs-save', { projectsRoot: root, backupRoot: broot, cameraTemplate: CAM, soundTemplate: SOUND });
  ok(saved.projectsRoot === root && saved.backupRoot === broot, 'the roots are saved in the settings');

  const ens = await call('project-ensure', 'NIGHT_MARKET');
  ok(ens.ok === true && ens.paths.length === 2 && ens.paths[1] === path.join(broot, 'NIGHT_MARKET'), 'project-ensure makes both folders');
  const bad = await call('project-ensure', 'Night Market!');
  ok(bad.ok === false && /project name/.test(bad.error) && Array.isArray(bad.paths), 'project-ensure refuses a raw name, with the reason');

  await call('history-local-append', [{ ts: Date.now() + 1000, rec: { name: 'A001' }, dests: [{ name: 'RAID', path: path.join(root, 'FROM_HISTORY') }] }]);
  const list = await call('projects-list');
  ok(list.map(p => p.name).join() === 'FROM_HISTORY,NIGHT_MARKET', 'projects-list reads the root and the local history (' + list.map(p => p.name).join(', ') + ')');

  fs.cpSync(PROJ, path.join(root, 'NIGHT_MARKET'), { recursive: true });
  const chkMain = await call('project-card-check', 'NIGHT_MARKET', card, 4);
  ok(chkMain.totalIngested === 0 && chkMain.totalOnSomeDrives === 4, 'project-card-check: on the main drive only, the backup still needs them');
  fs.cpSync(PROJ_B, path.join(broot, 'NIGHT_MARKET'), { recursive: true });
  const st = await call('project-state', 'NIGHT_MARKET');
  ok(st.name === 'NIGHT_MARKET' && st.path === path.join(root, 'NIGHT_MARKET') && st.backupPath === path.join(broot, 'NIGHT_MARKET'),
     'project-state: name and both paths');
  ok(st.exists === true && st.days['2026-12-06'] === 3 && st.byLetter.A === 2, 'exists, days and rolls (' + JSON.stringify(st.byLetter) + ')');
  const missing = await call('project-state', 'NOT_THERE');
  ok(missing.exists === false && JSON.stringify(missing.days) === '{}', 'a project not made yet: exists false');
  const escape = await call('project-state', '../ipc-main');
  ok(escape.exists === false && escape.path === '' && escape.name === '', 'a name that is not clean is not looked up');

  ok(await call('project-remember-camera', 'NIGHT_MARKET', 'Sony FX3', 'A') === true, 'project-remember-camera');
  ok(JSON.parse(fs.readFileSync(path.join(broot, 'NIGHT_MARKET', '.offload.json'), 'utf8')).cameras['Sony FX3'] === 'A',
     'written on the backup drive too');
  ok((await call('project-state', 'NIGHT_MARKET')).cameras['Sony FX3'] === 'A', 'and read back by project-state');
  ok(await call('project-remember-camera', 'NOT_THERE', 'Sony FX3', 'A') === false, 'no folder, nothing remembered');

  const chk = await call('project-card-check', 'NIGHT_MARKET', card, 4);
  ok(chk.totalMedia === 4 && chk.totalIngested === 4 && chk.skipKeysByDay[DAY2].length === 2, 'project-card-check sees the card as offloaded');
  ok((chk.cameraRolls || []).some(r => r.letter === 'A' && r.n === 1 && r.files === 4), 'and names its camera rolls, by the templates in Settings');
  const empty = await call('project-card-check', 'NOT_THERE', card, 4);
  ok(empty.totalMedia === 4 && empty.totalIngested === 0, 'against a project not made yet: nothing offloaded');

  // A bad rollover hour falls back to the one in the settings.
  await call('offload-prefs-save', { rolloverHour: 0 });
  const night = H.card(H.fresh('card-night'), { 'CLIPS/N001.MOV': 1000 });
  at(path.join(night, 'CLIPS/N001.MOV'), new Date(2026, 11, 6, 2, 0, 0));
  const days = async (r) => Object.keys((await call('project-card-check', 'NIGHT_MARKET', night, r)).perDay).join();
  ok(await days(4) === '2026-12-05', 'rollover 4: a 02:00 clip belongs to the day before');
  ok(await days('x') === '2026-12-06' && await days(99) === '2026-12-06' && await days(-1) === '2026-12-06',
     'a rollover that is not 0 to 11 uses the settings (0 here)');
  await call('offload-prefs-save', { rolloverHour: 4 });

  // Only the backup folder is there.
  fs.mkdirSync(path.join(broot, 'BACKUP_ONLY'));
  const bo = await call('project-state', 'BACKUP_ONLY');
  ok(bo.exists === true && bo.backupPath === path.join(broot, 'BACKUP_ONLY'), 'project-state: a project on the backup drive alone exists');

  // Folders made in the Finder: listed, and usable under their own name.
  fs.mkdirSync(path.join(root, 'Night Market'));
  fs.mkdirSync(path.join(root, 'Caf\u00e9'));
  const listed = (await call('projects-list')).map(p => p.name);
  const onDisk = listed.filter(n => fs.existsSync(path.join(root, n)));
  ok(onDisk.includes('Night Market') && onDisk.includes('Caf\u00e9'), 'projects-list shows them (' + listed.join(', ') + ')');
  let allExist = true;
  for (const n of onDisk) { const s = await call('project-state', n); if (!(s.exists && s.name === n && s.path === path.join(root, n))) allExist = false; }
  ok(allExist, 'every project folder projects-list returns gives exists:true from project-state');
  const ensOdd = await call('project-ensure', 'Night Market');
  ok(ensOdd.ok === true && ensOdd.paths[1] === path.join(broot, 'Night Market') && fs.statSync(ensOdd.paths[1]).isDirectory(),
     'project-ensure accepts an existing folder by its name, and makes it on the backup drive (' + (ensOdd.error || '') + ')');
  const ensNew = await call('project-ensure', 'Fresh Name');
  ok(ensNew.ok === false && !fs.existsSync(path.join(root, 'Fresh Name')), 'a new name with a space is still refused');
  ok(await call('project-remember-camera', 'Caf\u00e9', 'Sony FX3', 'B') === true, 'project-remember-camera works on such a folder');

  // No main projects folder: nothing is made, not even on the backup drive.
  await call('offload-prefs-save', { projectsRoot: '' });
  const noMain = await call('project-ensure', 'ONLY_B');
  ok(noMain.ok === false && /No projects folder/.test(noMain.error) && !fs.existsSync(path.join(broot, 'ONLY_B')),
     'project-ensure with no projects folder refuses, and makes nothing on the backup drive');
  await call('offload-prefs-save', { projectsRoot: root });
}

console.log('\nthe numbers carry on across the first and the second choice for the main drive');
{
  const F = (n) => { const d = path.join(VOL, n, 'FOOTAGE'); fs.mkdirSync(d, { recursive: true }); return d; };
  const one = F('RAID'), two = F('SHUTTLE'), else_ = F('ELSE');
  const roll = (root, day, r, project) => H.card(path.join(root, project || 'ACME'), { [day + '/' + (r[0] === 'S' ? 'Sound_Media' : 'Camera_Media/' + r[0] + '_CAM') + '/' + r + '/CLIP/C1.MP4']: 10 });
  const entry = (root, day, dayNo, r, o) => ({ ts: Date.now(), dests: [{ name: 'ACME', path: path.join(root, 'ACME') }],
    rec: Object.assign({ name: r, cam: 'Sony FX3', offload: { project: 'ACME', roll: r, shootDate: day, dayNo: String(dayNo), cameraLetter: r[0] === 'S' ? '' : r[0] } }, o || {}) });
  await call('offload-prefs-save', { projectsRoot: one, projectsRoot2: two, backupRoot: '' });
  roll(one, '20261220_Day01', 'A001'); roll(one, '20261220_Day01', 'A002'); roll(one, '20261221_Day02', 'A003'); roll(one, '20261221_Day02', 'A004');
  fs.writeFileSync(path.join(one, 'ACME', '.offload.json'), JSON.stringify({ v: 1, cameras: { 'Sony FX3': 'A' } }));
  await call('history-local-append', [entry(one, '2026-12-20', 1, 'A001'), entry(one, '2026-12-20', 1, 'A002'), entry(one, '2026-12-21', 2, 'A003', { rclass: 'r-err', result: 'canceled' }), entry(one, '2026-12-21', 2, 'A004', { rclass: 'r-err', result: 'ERROR' }),
    // The same name on a folder that is neither choice, and another project on the first.
    entry(else_, '2026-12-22', 9, 'A050', { cam: 'ARRI' }), Object.assign(entry(one, '2026-12-22', 8, 'A060'), { dests: [{ name: 'X', path: path.join(one, 'OTHER') }] })]);
  const state = () => call('project-state', 'ACME');
  const next = (s) => 'A' + String((s.byLetter.A || 0) + 1).padStart(3, '0'), day = (s, d) => nextDayNumber(s.days, d).n;

  // First away, its mount point left behind as a folder that still holds the rolls.
  roll(one, '20261220_Day01', 'A077'); mounted.add('SHUTTLE');
  let s = await state();
  ok(s.drive.choice === 2 && s.path === path.join(two, 'ACME') && s.exists === false, 'the first away, the second connected and empty: the project does not exist there yet');
  ok(next(s) === 'A005' && s.cameras['Sony FX3'] === 'A', 'the next card of that camera is A005, letter A: stopped and failed rolls count, the folder left behind does not (' + next(s) + ')');
  ok(day(s, '2026-12-22') === 3 && day(s, '2026-12-20') === 1 && day(s, '2026-12-21') === 2, 'a new date is Day03, a known date has its own number (' + JSON.stringify(s.days) + ')');
  ok(!s.cameras.ARRI && !('2026-12-22' in s.days), 'a project of that name on a folder that is neither choice does not count');
  ok((await call('projects-list')).map(p => p.name).sort().join() === 'ACME,OTHER', 'the list has what the history knows of the drive that is away');
  fs.rmSync(path.join(one, 'ACME/20261220_Day01/Camera_Media/A_CAM/A077'), { recursive: true });

  // First back, the second holds A005 and Day03.
  roll(two, '20261222_Day03', 'A005'); mounted.add('RAID');
  fs.writeFileSync(path.join(two, 'ACME', '.offload.json'), JSON.stringify({ v: 1, cameras: { 'Sony FX3': 'C', 'DJI': 'D' } }));
  s = await state();
  ok(s.drive.choice === 1 && next(s) === 'A006' && day(s, '2026-12-23') === 4 && day(s, '2026-12-22') === 3, 'the first back: A006, and a new date is Day04, on the first (' + next(s) + ', ' + JSON.stringify(s.days) + ')');
  ok(s.cameras['Sony FX3'] === 'A' && s.cameras.DJI === 'D', 'the letters of the main folder win, the other one fills in');
  const card = H.card(H.fresh('drive-card'), { 'CLIP/C1.MP4': 10 });
  ok((await call('project-card-check', 'ACME', card, 4)).totalMedia === 1 && s.exists === true && s.backupPath === '', 'exists and the card check are about the folders of the run');
  roll(two, '20261221_Day07', 'B002');
  s = await state(); ok(s.days['2026-12-21'] === 2 && s.byLetter.B === 2, 'a date both have: the number of the first; a letter only the second has counts');
  fs.mkdirSync(path.join(two, 'ONLY_TWO'));
  const names = (await call('projects-list')).map(p => p.name);
  ok(names.includes('ONLY_TWO') && names.filter(x => x === 'ACME').length === 1, 'the list: both, each name once (' + names.join(', ') + ')');
  s = await call('project-state', 'ONLY_TWO'); ok(s.name === 'ONLY_TWO' && s.exists === false, 'a project only the second has does not exist on the first yet');

  // The second is mounted and does not answer: it is not read.
  // The list comes first when a setup opens, so it must look at the drives itself.
  silent.add('SHUTTLE'); roll(two, '20261224_Day09', 'A099');
  await call('history-local-append', [entry(two, '2026-12-22', 3, 'A005')]);
  const reads = [], real = fs.readdirSync; fs.readdirSync = function (p, ...a) { reads.push(String(p)); return real.call(this, p, ...a); };
  const l2 = await call('projects-list'); s = await state(); fs.readdirSync = real;
  ok(s.drive.choice === 1 && s.drive.second.state === 'here' && s.drive.second.answered === false && !reads.some(p => p.startsWith(path.join(VOL, 'SHUTTLE'))) && reads.length > 0, 'the second mounted and silent: none of its folders is read');
  ok(next(s) === 'A006' && s.days['2026-12-22'] === 3 && !('2026-12-24' in s.days) && l2.some(p => p.name === 'ACME'), 'its numbers come from the history (' + next(s) + ')');
  silent.clear();

  // The same project in another spelling: one folder on a Mac's drive, so one project here.
  mounted.delete('RAID');
  await call('history-local-append', [Object.assign(entry(one, '2026-12-27', 4, 'A007'), { dests: [{ name: 'Caf\u00e9', path: path.join(one, 'Cafe\u0301') }], rec: { cam: 'Sony FX3', offload: { project: 'Cafe\u0301', roll: 'A007', shootDate: '2026-12-27', dayNo: '4', cameraLetter: 'A' } } })]);
  fs.mkdirSync(path.join(two, 'CAF\u00c9'));
  s = await call('project-state', 'CAF\u00c9');
  ok(s.drive.choice === 2 && s.byLetter.A === 7 && s.days['2026-12-27'] === 4 && s.cameras['Sony FX3'] === 'A', 'the history has the project in small letters and the other accent form: its numbers count (' + JSON.stringify(s.byLetter) + ')');
  s = await call('project-state', 'acme');
  ok(s.byLetter.A >= 5 && s.days['2026-12-20'] === 1, 'and ACME typed as acme');
  // A date's Shooting Day: the rolls that ended well say it (7b, Q3).
  const good = { rclass: 'r-ok' }, bad = { rclass: 'r-err' }, with_ = (day, n, r, o) => { const e = entry(one, day, n, r, o); e.rec.offload = { project: 'ACME', roll: r, shootDate: day, dayNo: String(n), cameraLetter: 'A' }; return e; };
  await call('history-local-append', [with_('2026-12-28', 2, 'A011', bad), with_('2026-12-28', 6, 'A012', good), with_('2026-12-28', 5, 'A013', good), with_('2026-12-28', 9, 'A017', good), with_('2026-12-28', 3, 'A014', bad), with_('2026-12-29', 8, 'A015', bad), with_('2026-12-29', 7, 'A016', bad)]);
  s = await state();
  ok(s.days['2026-12-28'] === 5 && s.days['2026-12-29'] === 7, 'a date with rolls that ended well: the lowest of those; with none: the lowest (' + JSON.stringify(s.days) + ')');

  // A project this Mac knows by name only, with a space or an accent (7b, Q7).
  const film = (root, n, r) => ({ ts: Date.now(), dests: [{ name: n, path: path.join(root, n) }], rec: { cam: 'Sony FX3', rclass: 'r-ok', offload: { project: n, roll: r, shootDate: '2026-12-20', dayNo: '3', cameraLetter: 'A' } } });
  await call('history-local-append', [film(one, 'Acme Film', 'A004'), film(one, 'Caf\u00e9 Noir', 'A006'), film(else_, 'Other Film', 'A009'), film(one, ' x', 'A001')]);
  const l3 = (await call('projects-list')).map(p => p.name);
  ok(l3.includes('Acme Film') && l3.includes('Caf\u00e9 Noir') && !l3.includes('Other Film') && !l3.includes(' x'), 'listed with the first drive away; not one from elsewhere, nor one that is no plain folder name (' + l3.join(', ') + ')');
  s = await call('project-state', 'Acme Film');
  ok(s.name === 'Acme Film' && s.path === path.join(two, 'Acme Film') && s.exists === false && s.byLetter.A === 4 && s.days['2026-12-20'] === 3, 'its numbers go on (' + JSON.stringify([s.byLetter, s.days]) + ')');
  const made3 = await call('project-ensure', 'Acme Film', card, two);
  ok(made3.ok === true && made3.paths.join() === path.join(two, 'Acme Film') && fs.existsSync(made3.paths[0]), 'and it is made on the second (' + (made3.error || 'ok') + ')');
  for (const n of ['Other Film', 'Never Seen', '../Acme Film']) ok((await call('project-state', n)).name === '' && (await call('project-ensure', n, card, two)).ok === false, '"' + n + '" is not known there: refused as before');
  await call('offload-prefs-save', { projectsRoot: path.join(VOL, 'GONE', 'FOOTAGE'), projectsRoot2: '' });
  await call('history-local-append', [film(path.join(VOL, 'GONE', 'FOOTAGE'), 'Acme Film', 'A004')]);
  ok(!(await call('projects-list')).some(p => p.name === 'Acme Film') && (await call('project-state', 'Acme Film')).name === '', 'without a second choice: the rule of before');
  await call('offload-prefs-save', { projectsRoot: one });
  mounted.add('RAID');
  await call('offload-prefs-save', { projectsRoot2: '' });
  s = await state(); ok(!('drive' in s) && s.byLetter.A === 4, 'without a second choice: the first alone, as before');
}

console.log(`\n${pass} passed, ${fail} failed`);
H.cleanup();
process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); H.cleanup(); process.exit(2); });
