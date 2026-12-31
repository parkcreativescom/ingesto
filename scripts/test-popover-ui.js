#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The panel's decisions (src/renderer/popover/logic.js), run in a vm with the
// shared files the panel loads: what it proposes for a card, why Offload is
// disabled, the start payload the engine receives, the destination preview,
// and how a result is said.
//
//   node scripts/test-popover-ui.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

const ROOT = path.join(__dirname, '..');
const ctx = { console, Date, Math, JSON };
ctx.window = ctx; ctx.self = ctx;
vm.createContext(ctx);
// The scripts in the order popover.html loads them.
const html = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover.html'), 'utf8');
const shared = [...html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g)].map(m => m[1]);
for (const f of shared) vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'shared', f), 'utf8'), ctx, { filename: f });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'logic.js'), 'utf8'), ctx, { filename: 'logic.js' });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'state.js'), 'utf8'), ctx, { filename: 'state.js' });
const L = (name) => vm.runInContext(name, ctx);
const S = Object.assign({}, ctx.IngestoShared, ctx.OffloadShared);

const PREFS = { projectsRoot: '/Volumes/RAID/Projects', backupRoot: '/Volumes/BACKUP/Projects', verifyLevel: 'reread',
  rolloverHour: 4, operator: '', operatorDefault: 'bp', role: 'DIT', autoStart: false, lastProject: 'NIGHT_MARKET',
  cameraTemplate: '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}', soundTemplate: '{shootdate}_Day{day}/Sound_Media/{roll}' };
const CARD = { name: 'Untitled', label: 'Untitled', path: '/Volumes/Untitled', fsType: 'sdcard', camera: { brand: 'Sony', model: 'FX3' } };
const DAYS = { days: [{ day: '2026-12-05', files: 3, bytes: 3e9 }, { day: '2026-12-06', files: 10, bytes: 12e9 }], nonMedia: { files: 4, bytes: 2000 }, latestDay: '2026-12-06', oldestDay: '2026-12-05' };
const STATE = { exists: true, path: '/Volumes/RAID/Projects/NIGHT_MARKET', days: { '2026-12-04': 1, '2026-12-05': 2 }, byLetter: { A: 2, B: 1, S: 3 }, cameras: { 'Sony FX3': 'A', 'Canon C70': 'B' } };

function setup(over) {
  const prop = L('proposeFor')({ card: CARD, days: DAYS, state: STATE, check: null, today: '2026-12-06' });
  return Object.assign({ card: CARD, projectName: 'NIGHT_MARKET', projectExists: true, allDays: DAYS.days.map(d => d.day), state: STATE, onlyNew: false }, prop, over || {});
}

(async () => {
console.log('\nwhat the panel proposes');
{
  const su = setup();
  ok(su.ticked.join() === '2026-12-05,2026-12-06', 'every date ticked');
  ok(su.fileUnder === '2026-12-06', 'Shooting Date: the latest recording date');
  ok(su.dayNo === 3 && !su.dayConflict, 'Shooting Day: one past the last day of the project');
  ok(su.media === 'camera' && su.letter === 'A' && su.letterSource === 'memory', 'the camera letter the project remembers for this model');
  ok(su.rollNo === 3 && su.rollSource === 'M' && L('rollName')(su) === 'A003', 'the next roll for that letter: A003 (M)');
  const prev = L('proposeFor')({ card: CARD, days: DAYS, state: STATE, today: '2026-12-06',
    check: { perDay: { '2026-12-05': { media: 3, ingested: 3, rolls: [{ roll: 'A002', dayFolder: '20261205_Day02' }] } } } });
  ok(prev.ticked.join() === '2026-12-06', 'a date already offloaded to the project is unticked');
  const reel = L('proposeFor')({ card: Object.assign({}, CARD, { label: 'B007R2VJ' }), days: DAYS, state: STATE, today: '2026-12-06' });
  ok(reel.letter === 'B' && reel.rollNo === 7 && reel.rollSource === 'A', 'a card named like a roll (ARRI B007R2VJ) gives B007 (A)');
  const snd = L('proposeFor')({ card: Object.assign({}, CARD, { camera: { brand: 'Zoom', model: 'F6', audio: true } }), days: DAYS, state: STATE, today: '2026-12-06' });
  ok(snd.media === 'sound' && L('rollName')(snd) === 'S004', 'a sound recorder: Sound, S004');
  const fresh = L('proposeFor')({ card: Object.assign({}, CARD, { camera: { brand: 'DJI', model: 'Osmo' } }), days: DAYS, state: STATE, today: '2026-12-06' });
  ok(fresh.letter === 'C' && fresh.letterSource === 'free' && fresh.rollNo === 1, 'an unknown camera: the first free letter, roll 1');
  const empty = L('proposeFor')({ card: CARD, days: DAYS, state: null, today: '2026-12-06' });
  ok(L('rollName')(empty) === 'A001' && empty.dayNo === 1, 'a new project: A001, Day01');
}

console.log('\na card that comes back keeps its camera letter');
{
  const NOCAM = Object.assign({}, CARD, { camera: null }), rolls = (...l) => ({ perDay: {}, cameraRolls: l.map(([letter, n, files]) => ({ letter, n, files, made: '' })) });
  const at = (card, check, state) => { const x = { card, days: DAYS, allDays: DAYS.days, state: state === undefined ? STATE : state, check, today: '2026-12-06' }; L('workOut')(x); return x; };
  const says = (x) => L('rollName')(x) + ' ' + L('rollSourceText')(x), NEXT = ': next roll for this camera (M)', TODAY = ' Next roll for this camera in the project (M)', FREE = ' Camera not recognized: next free letter (M)';
  let x = at(NOCAM, rolls(['A', 2, 3]));
  ok(says(x) === 'A003 Same card as A002' + NEXT && x.letterSource === 'roll', 'a camera nobody knows, its files in A002: ' + says(x));
  x = at(NOCAM, rolls(['B', 1, 9], ['A', 2, 3])); ok(says(x) === 'B002 Same card as B001' + NEXT, 'files in two rolls: the first that main names (' + says(x) + ')');
  x = at(NOCAM, rolls(['A', 1, 3])); ok(says(x) === 'A003 Same card as A001' + NEXT, 'A002 is of another card: A003, the next one of that letter');
  x = at(CARD, rolls(['B', 1, 4])); ok(says(x) === 'B002 Same card as B001' + NEXT, 'the second body of a model the project remembers as A: B stays (' + says(x) + ')');
  L('stepLetter')(x, 1); ok(says(x) === 'C001' + TODAY && x.letterSource === 'manual', 'a letter set by hand: ' + says(x));
  L('stepLetter')(x, -1); ok(says(x) === 'B002' + TODAY, 'and stepped back it is still the one set by hand');
  x = at(NOCAM, rolls(['A', 2, 3])); L('setRoll')(x, 7); x.check = rolls(['B', 1, 9]); L('workOut')(x); ok(says(x) === 'A007' + TODAY, 'a number set by hand holds its letter, whatever the project answers later');
  x = at(Object.assign({}, NOCAM, { label: 'B005' }), rolls(['A', 2, 3])); ok(says(x) === 'B005 From the card name B005 (A)', 'a card named B005: ' + says(x));
  x = at(NOCAM, rolls()); ok(says(x) === 'C001' + FREE, 'not recognized, nothing in the project: ' + says(x));
  x = at(NOCAM, null, null); ok(says(x) === 'A001' + FREE, 'nor in a new project: ' + says(x));
  L('stepLetter')(x, 1); ok(says(x) === 'B001' + TODAY, 'its letter set by hand: the line as before');
  x = at(NOCAM, rolls()); L('setKind')(x, 'sound'); ok(says(x) === 'S004 Next sound roll in the project (M)', 'Sound pressed: the line of sound');
  x = at(Object.assign({}, CARD, { camera: { brand: 'DJI', model: 'Osmo' } }), rolls()); ok(says(x) === 'C001' + TODAY, 'a recognized camera that is new to the project: the line as before');
}

console.log('\nthe destination preview is the engine\'s folder');
{
  const su = setup();
  const prev = L('destPreview')(su, PREFS, new Date(2026, 11, 6));
  const segs = S.buildFolderSegments(PREFS.cameraTemplate, L('sourceFor')(su, PREFS), new Date(2026, 11, 6));
  ok(prev.length === 2 && prev[0].role === 'Main' && prev[1].role === 'Backup', 'Main and Backup');
  ok(prev[0].rel === segs.join('/') && prev[0].rel === '20261206_Day03/Camera_Media/A_CAM/A003', 'equals buildFolderSegments: 20261206_Day03/Camera_Media/A_CAM/A003');
  ok(prev[0].full === '/Volumes/RAID/Projects/NIGHT_MARKET/20261206_Day03/Camera_Media/A_CAM/A003', 'under the project folder');
  const snd = L('destPreview')(setup({ media: 'sound', rollNo: 4 }), PREFS, new Date());
  ok(snd[0].rel === '20261206_Day03/Sound_Media/S004', 'sound: 20261206_Day03/Sound_Media/S004');
}

console.log('\nwhy Offload is disabled');
{
  const R = (su, prefs, x) => L('startReasons')(su, prefs || PREFS, x || {});
  ok(R(setup()).length === 0, 'nothing in the way: enabled');
  const cases = [
    ['no projects folder', R(setup(), Object.assign({}, PREFS, { projectsRoot: '' })), /projects folder/],
    ['no project name', R(setup({ projectName: '' })), /Name the project/],
    ['no date ticked', R(setup({ ticked: [] })), /recording date/],
    ['roll folder exists', R(setup(), PREFS, { collision: { folder: '20261206_Day03/Camera_Media/A_CAM/A003' } }), /A003 already exists/],
    ['backup is the main folder', R(setup(), Object.assign({}, PREFS, { backupRoot: PREFS.projectsRoot + '/' })), /same folder/],
    ['card gone', R(setup(), PREFS, { cardGone: true }), /no longer mounted/],
    ['another offload runs', R(setup(), PREFS, { busy: true }), /Another offload/],
    ['template without {roll}', R(setup(), Object.assign({}, PREFS, { cameraTemplate: '{shootdate}/Camera_Media' })), /needs \{roll\}/],
  ];
  for (const [label, why, re] of cases) ok(why.length > 0 && why.some(w => re.test(w)), label + ': "' + (why.find(w => re.test(w)) || why[0] || 'enabled') + '"');
}

console.log('\nthe start payload');
{
  const su = setup();
  const p = L('startPayload')(su, PREFS, { appVersion: '2.16.0' });
  const s = p.sources[0], o = p.options;
  ok(s.path === CARD.path && s.name === 'Untitled' && s.counter === '003' && s.cameraman === 'bp' && s.camera === 'Sony FX3' && s.nameRule === 'ascii',
     'source: card, counter, operator (account name by default), camera, ascii names');
  ok(s.shootDate === '20261206' && s.dayNo === 3 && s.camLetter === 'A' && s.rollNo === 3, 'source: shootDate, dayNo, camLetter, rollNo');
  ok(p.destinations.length === 2 && p.destinations[0].path === '/Volumes/RAID/Projects/NIGHT_MARKET' && p.destinations[1].path === '/Volumes/BACKUP/Projects/NIGHT_MARKET',
     'destinations: the project folder on the main and the backup drive');
  ok(o.mode === 'pro' && o.proAlgo === 'xxh64' && o.proDoubleRead === true && o.ascMhl === true && o.cksumList === false && o.cksumMhl === false && o.writeSentinel === false,
     'PRO, xxh64, card re-read, ASC MHL only, nothing written on the card');
  ok(o.folderTemplate === PREFS.cameraTemplate && o.copyEmpty === true, 'the camera template, empty folders copied');
  ok(!o.dayFilter, 'every date ticked: no date filter');
  ok(o.offload && o.offload.project === 'NIGHT_MARKET' && o.offload.roll === 'A003' && o.offload.day === 3 && o.offload.role === 'DIT'
     && o.offload.verifyLabel === 'Verify copies and re-read card (recommended)' && o.offload.appName === 'Offload', 'offload: project, roll, day, role, level, app');
  const part = L('startPayload')(setup({ ticked: ['2026-12-06'] }), PREFS, {});
  ok(part.options.dayFilter && part.options.dayFilter.days.join() === '2026-12-06' && part.options.dayFilter.rolloverHour === 4, 'a date unticked: dayFilter with the ticked dates and the rollover');
  const nw = L('startPayload')(setup({ onlyNew: true }), PREFS, { skipKeys: ['A/C0001.MP4|10|1700000000'] });
  ok(Array.isArray(nw.options.skipKeys) && nw.options.skipKeys.length === 1, 'copy only what is new: skipKeys');
  ok(!L('startPayload')(setup(), PREFS, { skipKeys: ['x'] }).options.skipKeys, 'not asked: no skipKeys');
  const lv = (k) => L('startPayload')(setup(), Object.assign({}, PREFS, { verifyLevel: k }), {}).options;
  ok(lv('verify').mode === 'pro' && lv('verify').proDoubleRead === false && lv('verify').ascMhl === true, 'Verify copies: PRO without the re-read');
  ok(lv('size').mode === 'normal' && lv('size').ascMhl === false && lv('fast').mode === 'fast' && lv('fast').ascMhl === false, 'size check and copy only: no manifest');
  const md5 = (o) => { const x = L('startPayload')(setup(), Object.assign({}, PREFS, o), {}).options; return x.extraHash + ' ' + x.proAlgo + ' ' + x.cksumList; };
  ok(md5({ writeMd5: true }) === 'md5 xxh64 false', 'Also write MD5: asked for beside xxHash64, which stays the one compared, and no .md5 list');
  ok([{}, { writeMd5: false }, { writeMd5: 'yes' }, { writeMd5: 1 }, { alsoMd5: true }].every(o => !('extraHash' in L('startPayload')(setup(), Object.assign({}, PREFS, o), {}).options)) && L('md5On')(null) === false, 'not asked for when it is off, missing or no real true, nor for the old key');
  ok(/id="st-verify"[^\n]*\n\s*<\/div>\s*<div class="field">\s*<label class="check"><input id="st-md5" type="checkbox" aria-describedby="st-md5-hint"><span>Also write MD5<\/span><\/label>\s*<div id="st-md5-hint" class="hint indent">xxHash64 checks every copy\. Switch this on when a client asks for MD5: it goes into the ASC MHL and the CSV report\. Fast cards copy slower with it\. The two levels without verification use neither\.<\/div>\s*<label class="check"><input id="st-damage" type="checkbox" aria-describedby="st-damage-hint"><span>Look for damaged files<\/span><\/label>\s*<div id="st-damage-hint" class="hint indent">[^<]+<\/div>\s*<\/div>/.test(html), 'in Settings a field behind Verification with two switches, MD5 and Look for damaged files, each with its hint');
  const one = L('startPayload')(setup(), Object.assign({}, PREFS, { backupRoot: '' }), {});
  ok(one.destinations.length === 1, 'no backup set: one destination');
}

console.log('\na new project\'s folder name');
{
  const N = (d, c, t) => L('newProjectName')(d, c, t);
  ok(N('2026-03-21', 'Nike', 'Spring Spot') === '2026-03-21_NIKE_SPRING_SPOT', 'Date_CLIENT_PROJECT in capitals, spaces as underscores');
  ok(N('2026-03-21', '', 'Showreel') === '' && N('2026-03-21', '&!', 'Showreel') === '', 'no client, or none that can be in a name: no name (the client is required, bp 2026-12-29)');
  ok(N('2026-03-21', 'Acme', '') === '2026-03-21_ACME', 'no project: Date_CLIENT');
  ok(N('2026-03-21', '', '') === '', 'the date alone names nothing (Offload stays disabled)');
  ok(N('2026-03-21', 'Café & Co', 'Été!') === '2026-03-21_CAFE_CO_ETE', 'accents folded, illegal characters dropped');
  ok(N('', 'Nike', 'Spot') === 'NIKE_SPOT', 'no date: CLIENT_PROJECT');
}

console.log('\nthe new project\'s date: suggestions and calendar');
{
  const sug = L('dateSuggestions')([{ day: '2026-12-05', files: 3, mediaFiles: 3 }, { day: '2026-12-06', files: 1, mediaFiles: 1 }], '2026-12-07');
  ok(sug.map(s => s.day).join() === '2026-12-07,2026-12-06,2026-12-05', 'the card\'s recording dates and today, latest first');
  ok(L('suggestionSub')(sug[0]) === 'Today' && L('suggestionSub')(sug[1]) === '1 file' && L('suggestionSub')(sug[2]) === '3 files', 'each says today or how many files');
  const same = L('dateSuggestions')([{ day: '2026-12-07', files: 2, mediaFiles: 2 }], '2026-12-07');
  ok(same.length === 1 && L('suggestionSub')(same[0]) === 'Today, 2 files', 'today recorded on the card is listed once');
  ok(L('dateSuggestions')(null, '2026-12-07').map(s => s.day).join() === '2026-12-07', 'a card not read yet: today');
  const g = L('monthGrid')('2026-12');
  ok(g.length === 42 && g[0].day === '2026-11-30' && !g[0].inMonth && g[1].day === '2026-12-01' && g[1].inMonth, 'December 2026 starts on Tuesday, Monday 30 Nov first');
  ok(g.filter(c => c.inMonth).length === 31 && g[41].day === '2027-01-10', 'all 31 days, January fills the last row');
  const mar = L('monthGrid')('2026-03');
  ok(new Set(mar.map(c => c.day)).size === 42 && mar.filter(c => c.inMonth).length === 31, 'March (summer time starts) has no day twice or missing');
  const K = (d, k) => L('calendarKey')(d, k);
  ok(K('2026-12-31', 'ArrowRight') === '2027-01-01' && K('2026-12-01', 'ArrowLeft') === '2026-11-30', 'arrows cross months and years');
  ok(K('2026-12-07', 'ArrowDown') === '2026-12-14' && K('2026-12-07', 'ArrowUp') === '2026-11-30', 'up and down move a week');
  ok(K('2026-01-31', 'PageDown') === '2026-02-28' && K('2026-03-31', 'PageUp') === '2026-02-28', 'Page Up/Down: same day of the next month, or its last day');
  ok(K('2026-12-09', 'Home') === '2026-12-07' && K('2026-12-09', 'End') === '2026-12-13', 'Home and End: Monday and Sunday of the week');
  ok(K('2026-12-09', 'a') === '', 'other keys are left alone');
  ok(L('monthTitle')('2026-12') === 'December 2026' && L('addMonths')('2026-12', 1) === '2027-01' && L('addMonths')('2026-01', -1) === '2025-12', 'month titles and steps');
}

console.log('\nthe size of what is ticked (bp: one date ticked, the whole card sized)');
{
  const days = { days: [{ day: '2026-11-29', files: 8, bytes: 55.6e9 }, { day: '2026-12-01', files: 4, bytes: 30.0e9 }, { day: '2026-12-05', files: 33, bytes: 144.6e9 }, { day: '2026-12-07', files: 149, bytes: 4.1e9 }],
    nonMedia: { files: 20, bytes: 2e6 }, latestDay: '2026-12-07' };
  const su = { days, facts: { bytes: 234.302e9 }, ticked: ['2026-12-07'], onlyNew: false, check: null };
  const SB = (x) => L('selectionBytes')(Object.assign({}, su, x));
  ok(SB() === 4.1e9 + 2e6, 'only 7 Dec ticked: 4.1 GB (its media and the non-media files), not the card\'s 234.3 GB');
  ok(L('fmtBytes')(SB()) === L('fmtBytes')(4.102e9), 'the button reads ' + L('fmtBytes')(SB()));
  ok(SB({ ticked: days.days.map(d => d.day) }) === 55.6e9 + 30.0e9 + 144.6e9 + 4.1e9 + 2e6, 'every date ticked: the whole card');
  ok(SB({ ticked: ['2026-11-29', '2026-12-07'] }) === 55.6e9 + 4.1e9 + 2e6, 'two dates: their sum');
  ok(SB({ days: null }) === 234.302e9, 'the card not read yet: the whole card (the safe side)');
  ok(SB({ onlyNew: true, check: { skipKeysByDay: { '2026-12-07': ['CLIP|A|0001.MP4|1000000000|1796600000'], '2026-11-29': ['X.MP4|5|1'] } } }) === 4.1e9 + 2e6 - 1e9,
    'Copy only what is new: what is already on the drives is left out (only for ticked dates)');
  ok(!L('wholeCard')(su) && L('wholeCard')(Object.assign({}, su, { ticked: days.days.map(d => d.day) })), 'the space warning says "ticked dates" unless every date is ticked');
}

console.log('\nticking dates with the modifier keys');
{
  const D = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'];
  const click = (t, d, m, a) => L('dayClick')(D, t, d, m || {}, a);
  let r = click(D, '2026-12-02');
  ok(r.ticked.join() === '2026-12-01,2026-12-03,2026-12-04,2026-12-05' && r.anchor === '2026-12-02', 'a click unticks that date and sets the anchor');
  r = click(r.ticked, '2026-12-04', { shift: true }, r.anchor);
  ok(r.ticked.join() === '2026-12-01,2026-12-05', 'Shift-click unticks the range from the anchor (02 to 04)');
  r = click(r.ticked, '2026-12-02', { shift: true }, '2026-12-05');
  ok(r.ticked.join() === D.join(), 'Shift-click backwards ticks 02 to 05 again');
  r = click(D, '2026-12-03', { alt: true });
  ok(r.ticked.join() === '2026-12-03', 'Option-click: only this date');
  r = click(r.ticked, '2026-12-03', { alt: true }, r.anchor);
  ok(r.ticked.join() === D.join(), 'Option-click on the date ticked alone: all dates');
  r = click(['2026-12-01', '2026-12-02'], '2026-12-05', { invert: true });
  ok(r.ticked.join() === '2026-12-03,2026-12-04,2026-12-05', 'Control-click inverts');
  r = click(['2026-12-01'], '2026-12-03', { shift: true }, '');
  ok(r.ticked.join() === '2026-12-01,2026-12-03', 'Shift-click with no anchor yet is a plain click');
  ok(click(['2026-12-01'], '1999-01-01').ticked.join() === '2026-12-01', 'a date not on the card changes nothing');
}

console.log('\na card that goes (BRAVO, Sony A7M3, 2470 files, 71.1 GB, pulled 23:58, still shown at 01:48)');
{
  const BRAVO = { name: 'BRAVO', path: '/Volumes/BRAVO' }, LUMIX = { name: 'LUMIX', path: '/Volumes/LUMIX' };
  const su = { card: BRAVO, facts: { files: 2470, bytes: 71.1e9 } };
  const G = (v, p) => L('afterCardGone')(v, p);
  let r = G({ screen: 'setup', back: 'idle', su }, BRAVO.path);
  ok(r.dropSetup && r.screen === 'idle', 'its setup on screen: dropped, idle');
  r = G({ screen: 'settings', back: 'setup', su }, BRAVO.path);
  ok(r.dropSetup && r.screen === 'settings' && r.back === 'idle', 'Settings open over its setup: setup dropped, Back lands on idle');
  r = G({ screen: 'done', back: 'idle', su, done: { cardPath: BRAVO.path } }, BRAVO.path);
  ok(r.dropSetup && r.screen === 'done', 'its result on screen: the result stays');
  r = G({ screen: 'settings', back: 'done', su, done: { cardPath: BRAVO.path } }, BRAVO.path);
  ok(r.back === 'done', 'Settings open over its result: Back still goes to the result');
  r = G({ screen: 'setup', back: 'idle', su: { card: LUMIX } }, BRAVO.path);
  ok(!r.dropSetup && r.screen === 'setup', 'another card\'s setup on screen: untouched');
  r = G({ screen: 'settings', back: 'setup', su: { card: LUMIX } }, BRAVO.path);
  ok(!r.dropSetup && r.back === 'setup', 'Settings over another card\'s setup: Back still goes to it');
  r = G({ screen: 'running', back: 'idle', su }, BRAVO.path);
  ok(!r.dropSetup && r.screen === 'running', 'during its run: untouched (the engine reports the pull)');
  r = G({ screen: 'idle', back: 'idle', su: null }, BRAVO.path);
  ok(!r.dropSetup && r.screen === 'idle', 'no setup: idle stays idle');
  const GC = (k, s, n) => L('goneCards')(k, s, n).join();
  ok(GC([BRAVO.path, LUMIX.path], BRAVO.path, [LUMIX]) === BRAVO.path, 'the panel opens: a card main no longer has is gone, once');
  ok(GC([], BRAVO.path, []) === BRAVO.path, 'a setup whose card the panel had already dropped from its list is gone too');
  ok(GC([LUMIX.path], LUMIX.path, [LUMIX]) === '', 'a card still mounted is kept');
}

console.log('\nauto-start (opt-in)');
{
  const on = Object.assign({}, PREFS, { autoStart: true });
  const today = { days: { days: [{ day: '2026-12-06', files: 4, bytes: 1 }] }, check: { totalIngested: 0 }, today: '2026-12-06' };
  ok(L('autoStartOk')(setup(), on, today), 'last project, known camera, only today, nothing offloaded, folder free: counts down');
  ok(!L('autoStartOk')(setup(), PREFS, today), 'off in Settings: never');
  ok(!L('autoStartOk')(setup(), on, Object.assign({}, today, { days: DAYS })), 'a card with an older date: no');
  ok(!L('autoStartOk')(setup({ letterSource: 'free' }), on, today), 'a camera the project does not know: no');
  const FROM = { letter: 'B', letterSource: 'roll' };
  ok(L('autoStartOk')(setup(FROM), on, today) && !L('autoStartOk')(setup(FROM), PREFS, today), 'a known camera whose letter is that of a roll with this card\'s files: counts down, and not when it is off');
  ok(!L('autoStartOk')(setup(Object.assign({ card: Object.assign({}, CARD, { camera: null }) }, FROM)), on, today) && !L('autoStartOk')(setup(Object.assign({ card: Object.assign({}, CARD, { camera: { brand: 'DJI', model: 'Osmo' } }) }, FROM)), on, today), 'a camera nobody knows, or one new to the project, with such a roll: no');
  ok(!L('autoStartOk')(setup(), on, Object.assign({}, today, { check: { totalIngested: 2 } })), 'files already offloaded: no');
  ok(!L('autoStartOk')(setup(), on, Object.assign({}, today, { collision: { folder: 'x' } })), 'roll folder exists: no');
}

console.log('\nhow a result is said');
{
  const su = setup();
  const ok1 = { success: true, canceled: false, errors: 0, errorList: [], destPath: '/x', skippedFiles: 0 };
  const v2 = L('summarize')([ok1, ok1], su, PREFS);
  ok(v2.kind === 'verified' && /2 copies verified/.test(v2.lead) && /three/.test(v2.copies), 'two destinations: "2 copies verified", Netflix line');
  const v1 = L('summarize')([ok1], su, PREFS);
  ok(/one copy\. Make a second copy/.test(v1.lead) && /^1 copy\./.test(v1.copies), 'one destination: make a second copy');
  const sz = L('summarize')([ok1], su, Object.assign({}, PREFS, { verifyLevel: 'size' }));
  ok(sz.kind === 'copied' && !/erified/.test(sz.title.replace('not verified', '')), 'size check: never "Verified"');
  const bad = L('summarize')([Object.assign({}, ok1, { success: false, errors: 1, errorList: [{ file: 'A/C0002.MP4', error: 'checksum mismatch' }] })], su, PREFS);
  ok(bad.kind === 'failed' && /Do not format/.test(bad.lead) && bad.lines[0].includes('C0002.MP4'), 'a failure: do not format, the file named');
  const ref = L('summarize')([{ refused: true, refusalCode: 'PF-E4', errorList: [{ error: 'The folder exists.' }] }], su, PREFS);
  ok(ref.kind === 'refused' && /Nothing was written/.test(ref.lead) && ref.lines[0] === 'PF-E4: The folder exists.', 'a refusal: nothing written, code and message');
  const can = L('summarize')([Object.assign({}, ok1, { canceled: true, resumable: true })], su, PREFS);
  ok(can.kind === 'cancelled' && !can.lines.some(l => /resume/i.test(l)), 'stopped: the summary leaves the words about Resume to resumeNote (F4)');
  const prt = L('summarize')([Object.assign({}, ok1, { partial: true })], su, PREFS);
  ok(prt.kind === 'verified' && prt.lines.some(l => /^PARTIAL/.test(l)), 'a partial roll says PARTIAL');
}

// ── A sound card with several recording dates (PLAN section 11) ─────────────
const SND = { name: 'Untitled', label: 'Untitled', path: '/Volumes/Untitled', fsType: 'sdcard', camera: { brand: 'ZOOM', model: 'F6', audio: true } };
// The ticks of x, as if each date had been ticked or unticked by hand.
function byHand(x) { x.hand = Object.assign(L('emptyHand')(), x.hand, { ticks: Object.fromEntries(x.allDays.map(d => d.day || d).map(d => [d, x.ticked.includes(d)])) }); return x; }
const SDAYS = {
  days: [
    { day: '2026-12-05', files: 3, bytes: 3000, mediaFiles: 3, side: { files: 1, bytes: 100 } },
    { day: '2026-12-06', files: 2, bytes: 2000, mediaFiles: 2, side: { files: 2, bytes: 50 } },
    { day: '2026-12-07', files: 1, bytes: 500, mediaFiles: 1, side: { files: 0, bytes: 0 } },
  ],
  nonMedia: { files: 5, bytes: 210 }, shared: { files: 2, bytes: 60 }, total: { files: 11, bytes: 5710 }, latestDay: '2026-12-07', oldestDay: '2026-12-05',
};
const SSTATE = { exists: true, path: '/Volumes/RAID/Projects/NIGHT_MARKET', days: { '2026-12-04': 1, '2026-12-05': 2 }, byLetter: { A: 2, S: 3 }, cameras: {} };
function ssetup(over) {
  const prop = L('proposeFor')({ card: SND, days: SDAYS, state: SSTATE, check: null, today: '2026-12-07' });
  return Object.assign({ card: SND, projectName: 'NIGHT_MARKET', projectExists: true, days: SDAYS, allDays: SDAYS.days.map(d => d.day), state: SSTATE, onlyNew: false }, prop, over || {});
}
const plan = (su) => L('rollsOf')(su).map(r => r.day.slice(5) + ' Day' + r.dayNo + ' ' + r.roll + (r.dayConflict ? ' CONFLICT' : '')).join(' | ');

console.log('\na sound card with several dates: Shooting Days and rolls');
{
  const su = ssetup();
  ok(su.media === 'sound' && su.ticked.length === 3 && L('isSplit')(su), 'every date ticked on a sound card: a split of three rolls');
  ok(plan(su) === '12-05 Day2 S004 | 12-06 Day3 S005 | 12-07 Day4 S006', 'a date the project has keeps its day, two new dates follow in a row (' + plan(su) + ')');
  ok(L('rollsOf')(su).every(r => !r.dayConflict), 'no conflict');
  const byHand = (o) => ({ hand: Object.assign(L('emptyHand')(), { day: { camera: {}, sound: o } }) });
  const hand = ssetup(byHand({ '2026-12-06': 7 }));
  ok(plan(hand) === '12-05 Day2 S004 | 12-06 Day7 S005 | 12-07 Day8 S006', 'a number set by hand for one date: the later new date follows it (' + plan(hand) + ')');
  const same = ssetup(byHand({ '2026-12-06': 2 }));
  ok(plan(same).split(' | ').filter(x => /CONFLICT/.test(x)).length === 2 && /^12-05 Day2 S004 CONFLICT \| 12-06 Day2 S005 CONFLICT \|/.test(plan(same)), 'two dates sharing a number: flagged on both (' + plan(same) + ')');
  ok(!/12-07 .*CONFLICT/.test(plan(same)), 'and not on the third');
  ok(plan(ssetup({ rollNo: 10 })) === '12-05 Day2 S010 | 12-06 Day3 S011 | 12-07 Day4 S012', 'roll numbers count up from an edited first number');
  const two = ssetup({ ticked: ['2026-12-05', '2026-12-07'] });
  ok(plan(two) === '12-05 Day2 S004 | 12-07 Day3 S005', 'two dates of three: two rolls, the Shooting Days of those dates (' + plan(two) + ')');
  const one = ssetup({ ticked: ['2026-12-06'], fileUnder: '2026-12-06', dayNo: 3 });
  ok(!L('isSplit')(one) && L('rollsOf')(one).length === 1 && L('rollsOf')(one)[0].roll === 'S004' && L('rollsOf')(one)[0].day === '2026-12-06', 'one date ticked: one roll, the setup\'s own fields');
  ok(!L('isSplit')(setup({ ticked: ['2026-12-05', '2026-12-06'] })), 'a camera card with two dates is not a split');
}

console.log('\na sound card with several dates: the preview and the line under the button');
{
  const su = ssetup();
  const pv = L('splitPreview')(su, PREFS, new Date(2026, 11, 7));
  ok(pv.count === 3 && pv.text === '3 rolls: 20261205_Day02/Sound_Media/S004 to 20261207_Day04/Sound_Media/S006', 'the destination line: first and last folder (' + pv.text + ')');
  ok(L('splitLine')(su) === '3 rolls, one per recording date', 'under the button: 3 rolls, one per recording date');
  const one = ssetup({ ticked: ['2026-12-06'] });
  ok(L('splitPreview')(one, PREFS) === null && L('splitLine')(one) === '', 'one date: no split line, the ordinary preview');
  ok(L('splitPreview')(setup(), PREFS) === null, 'a camera card: none');
  ok(L('leftOnCard')(one).join() === '2026-12-05,2026-12-07' && L('leftOnCard')(su).length === 0, 'the dates not ticked stay on the card');
}

console.log('\na sound card with several dates: what is ticked weighs');
{
  const su = ssetup();
  const SB = (x) => L('selectionBytes')(Object.assign({}, su, x));
  ok(SB() === 3 * 60 + 3000 + 100 + 2000 + 50 + 500, 'every date: each date\'s media and sidecars, the shared files once per roll (' + SB() + ')');
  ok(SB({ ticked: ['2026-12-05', '2026-12-07'] }) === 2 * 60 + 3100 + 500, 'two dates: two copies of the shared files');
  ok(SB({ ticked: ['2026-12-06'] }) === 60 + 2050, 'one date: the shared files once');
  // Dates with something new left (3 and 2 media files, one already offloaded each); 7 Dec has nothing new and is not ticked.
  ok(SB({ onlyNew: true, check: { skipKeysByDay: { '2026-12-05': ['A/T1.WAV|1000|1700000000'], '2026-12-07': ['B/T9.WAV|200|1700000001'], '2026-12-06': ['X|900|1'] } }, ticked: ['2026-12-05', '2026-12-06'] })
     === 2 * 60 + 3100 + 2050 - 1000 - 900, 'only what is new: the skipped files of the ticked dates come off, not those of an unticked date');
  ok(SB({ onlyNew: false, check: { skipKeysByDay: { '2026-12-05': ['A|1000|1'] } } }) === SB(), 'not asked: nothing comes off');
  ok(L('selectionBytes')(Object.assign({}, su, { days: Object.assign({}, SDAYS, { shared: undefined }) })) === 210 + 3000 + 2000 + 500 + 0, 'a sound card read without the shared count falls back to the camera sum');
}

console.log('\na sound card with several dates: why Offload is disabled');
{
  const su = ssetup();
  const why = L('startReasons')(su, PREFS, { collision: { letter: 'S', n: 5, folder: '20261206_Day03/Sound_Media/S005' } });
  ok(why.includes('S005 already exists in 20261206_Day03/Sound_Media/S005. Pick another roll number.'), 'the collision names the roll that collides, not the first one: ' + why.find(w => /exists/.test(w)));
  const camWhy = L('startReasons')(setup(), PREFS, { collision: { folder: '20261206_Day03/Camera_Media/A_CAM/A003' } });
  ok(camWhy.some(w => /^A003 already exists/.test(w)), 'a camera card: the setup\'s roll, as before');
}

console.log('\nthe engine\'s requests for a sound card');
{
  const su = ssetup();
  const rp = L('rollPayloads')(su, PREFS, { appVersion: '0.1.0' });
  ok(rp.length === 3 && rp.map(r => r.roll).join() === 'S004,S005,S006' && rp.map(r => r.day).join() === '2026-12-05,2026-12-06,2026-12-07', 'one request per ticked date, in date order');
  const q = rp.map(r => r.payload);
  ok(q.every((p, i) => p.options.dayFilter.days.join() === su.ticked[i] && p.options.dayFilter.nonMediaByDay === true && p.options.dayFilter.rolloverHour === 4), 'each asks for its own date, with the files of its folders and the shared ones');
  ok(q.map(p => p.sources[0].dayNo + '/' + p.sources[0].rollNo + '/' + p.sources[0].counter + '/' + p.sources[0].shootDate + '/' + p.options.offload.roll).join(' ') === '2/4/004/20261205/S004 3/5/005/20261206/S005 4/6/006/20261207/S006',
     'each has its own Shooting Day, roll number, counter, date and roll name');
  ok(q.every(p => p.options.offload.media === 'sound' && p.options.folderTemplate === PREFS.soundTemplate && p.destinations.length === 2), 'the sound template, both destinations');
  const split = q[0].options.offload.split;
  ok(JSON.stringify(split) === JSON.stringify({ rolls: [{ day: '2026-12-05', roll: 'S004' }, { day: '2026-12-06', roll: 'S005' }, { day: '2026-12-07', roll: 'S006' }], leftOnCard: [] })
     && q.every(p => JSON.stringify(p.options.offload.split) === JSON.stringify(split)), 'every request says where the other dates go, nothing left on the card');
  ok(q.every(p => !p.options.skipKeys), 'no skip keys unless "only what is new"');
  const byDay = { '2026-12-05': ['A/T1.WAV|1000|1700000000', 'A/T2.WAV|10|1'], '2026-12-06': [], '2026-12-07': ['B/T9.WAV|200|1700000001'] };
  const nw = L('rollPayloads')(ssetup({ onlyNew: true }), PREFS, { skipKeysByDay: byDay }).map(r => r.payload);
  ok(nw[0].options.skipKeys.length === 2 && !nw[1].options.skipKeys && nw[2].options.skipKeys.join() === 'B/T9.WAV|200|1700000001', 'only what is new: each roll skips the files of its own date');
  ok(L('rollPayloads')(ssetup({ onlyNew: false }), PREFS, { skipKeysByDay: byDay }).every(r => !r.payload.options.skipKeys), 'not asked: no skip keys even when the card was checked');
  const t1 = L('rollPayloads')(ssetup({ ticked: ['2026-12-06'], fileUnder: '2026-12-06', dayNo: 3 }), PREFS, {});
  ok(t1.length === 1 && t1[0].payload.options.dayFilter.days.join() === '2026-12-06' && t1[0].payload.options.dayFilter.nonMediaByDay === true, 'one date of three on a sound card: one roll, its folders\' sidecars with it');
  ok(JSON.stringify(t1[0].payload.options.offload.split) === JSON.stringify({ rolls: [{ day: '2026-12-06', roll: 'S004' }], leftOnCard: ['2026-12-05', '2026-12-07'] }), 'and the manifest is told which dates stayed on the card');
  const cam = setup();
  const cr = L('rollPayloads')(cam, PREFS, { appVersion: '2.16.0', skipKeys: ['x|1|1'] });
  ok(cr.length === 1 && JSON.stringify(cr[0].payload) === JSON.stringify(L('startPayload')(cam, PREFS, { appVersion: '2.16.0', skipKeys: ['x|1|1'] })), 'a camera card: one request, the one startPayload makes');
  const cp = L('rollPayloads')(setup({ ticked: ['2026-12-06'] }), PREFS, {})[0].payload;
  ok(cp.options.dayFilter && !cp.options.dayFilter.nonMediaByDay && !cp.options.offload.split, 'a camera card with one date: the day filter as before');
}

console.log('\nrunning the rolls, one after another');
{
  const su = ssetup();
  const rolls = L('rollPayloads')(su, PREFS, {});
  const good = { success: true, canceled: false, errors: 0, errorList: [], destPath: '/x', totalFiles: 5, totalBytes: 1000, skippedFiles: 0 };
  // A stand-in for what bindings.js passes: a log, results by roll, a card that is or is not the same.
  function stand(o) {
    const x = o || {}, log = [];
    return { log, api: {
      start: async (i) => { log.push('start' + i); if (x.throwAt === i) throw new Error('engine gone'); return x.results && x.results[i] ? x.results[i] : [good]; },
      finish: async (i) => { log.push('finish' + i); },
      stopped: () => (x.stopAfter != null ? log.filter(l => /^finish/.test(l)).length >= x.stopAfter : false),
      sameCard: x.noCheck ? undefined : async () => { log.push('same'); if (x.sameThrows) throw new Error('unreadable'); if (x.during) x.during(); return x.same ? x.same(log) : true; },
    } };
  }
  let t = stand();
  let r = await L('runRolls')(rolls, 0, t.api);
  ok(t.log.join() === 'start0,finish0,same,start1,finish1,same,start2,finish2' && r.next === -1 && r.done.length === 3 && r.halt === null, 'in order, the card checked before every roll but the first: ' + t.log.join(' '));
  t = stand({ results: { 1: [Object.assign({}, good, { canceled: true, resumable: true })] } });
  r = await L('runRolls')(rolls, 0, t.api);
  ok(r.next === 1 && r.done.length === 2 && !t.log.includes('start2') && r.halt === null, 'a stop during a roll: the next rolls are not started');
  t = stand({ stopAfter: 1 });
  r = await L('runRolls')(rolls, 0, t.api);
  ok(r.next === 1 && r.done.length === 1 && t.log.join() === 'start0,finish0', 'a stop between two rolls: the next is not started, the card not even looked at');
  t = stand({ results: { 1: [Object.assign({}, good, { success: false, errors: 1, errorList: [{ file: 'a', error: 'e' }] })] } });
  r = await L('runRolls')(rolls, 0, t.api);
  ok(r.next === -1 && r.done.length === 3 && r.halt === null, 'a failed roll does not end the offload');
  t = stand({ results: { 0: [{ refused: true, refusalCode: 'PF-E4', errorList: [{ error: 'folder exists' }] }] } });
  r = await L('runRolls')(rolls, 0, t.api);
  ok(r.next === -1 && r.done.length === 3, 'a refused roll of a new offload does not end it either');
  t = stand({ throwAt: 1 });
  r = await L('runRolls')(rolls, 0, t.api);
  ok(r.done.length === 3 && r.done[1].results[0].threw && !r.done[1].results[0].refused && r.done[1].results[0].errorList[0].error === 'engine gone', 'an engine that throws is a failed roll, not a refused one, and the next one runs');
  // Another card in the slot
  t = stand({ same: (log) => (log.includes('finish1') ? 'other' : true) });
  r = await L('runRolls')(rolls, 0, t.api);
  ok(r.done.length === 2 && r.next === 2 && !t.log.includes('start2') && r.halt.kind === 'card' && r.halt.i === 2
     && r.halt.text === 'This is not the card the offload started with, or its files have changed, so S006 was not started.', 'another card before the third roll: it and the later ones are not started, and the result says why: ' + r.halt.text);
  t = stand({ same: () => false });
  r = await L('runRolls')(rolls, 0, t.api);
  ok(r.halt.kind === 'card' && /^This is not the card the offload started with/.test(r.halt.text), 'a plain no is another card');
  t = stand({ same: () => 'unreadable' });
  r = await L('runRolls')(rolls, 0, t.api);
  ok(r.done.length === 1 && r.next === 1 && r.halt.text === 'The card cannot be read, so S005 was not started.', 'a card gone or not readable says so: ' + r.halt.text);
  t = stand({ sameThrows: true });
  r = await L('runRolls')(rolls, 0, t.api);
  ok(r.done.length === 1 && r.next === 1 && r.halt.kind === 'card' && /^The card cannot be read, so S005 was not started/.test(r.halt.text), 'a check that throws is a card that cannot be read');
  t = stand({ noCheck: true });
  r = await L('runRolls')(rolls, 0, t.api);
  ok(r.done.length === 1 && r.halt && r.halt.kind === 'card' && /cannot be read/.test(r.halt.text), 'no card check in the api: the same as a card that cannot be read');
  // Stop pressed while the card is compared (review C2): the roll does not start.
  let pressed = false;
  t = stand({ during: () => { if (t.log.filter(l => l === 'same').length === 1) pressed = true; } });
  t.api.stopped = () => pressed;
  r = await L('runRolls')(rolls, 0, t.api);
  ok(r.done.length === 1 && r.next === 1 && r.halt === null && !t.log.includes('start1'), 'Stop pressed during the card check: the next roll is not started (' + t.log.join(' ') + ')');
  pressed = false;
  t = stand({ during: () => { pressed = true; }, same: () => 'other' });
  t.api.stopped = () => pressed;
  r = await L('runRolls')(rolls, 0, t.api);
  ok(r.halt && r.halt.kind === 'card' && r.done.length === 1, 'Stop and another card at once: the card is what is said');
  pressed = false;
  t = stand({ during: () => { pressed = true; } });
  t.api.stopped = () => pressed;
  r = await L('runRolls')(rolls, 1, t.api, { resume: true, stoppedRoll: 1 });
  ok(r.done.length === 0 && r.next === 1 && !t.log.includes('start1'), 'the same on a Resume: nothing starts');
  // Resume
  t = stand();
  r = await L('runRolls')(rolls, 1, t.api, { resume: true });
  ok(t.log.join() === 'same,start1,finish1,same,start2,finish2' && r.next === -1, 'Resume checks the card before its first roll too: ' + t.log.join(' '));
  t = stand({ same: () => false });
  r = await L('runRolls')(rolls, 1, t.api, { resume: true });
  ok(r.done.length === 0 && r.next === 1 && r.halt.kind === 'card' && /so S005 was not started\.$/.test(r.halt.text) && !t.log.includes('start1'), 'Resume with another card: nothing started, next is still the roll it began with');
  r = await L('runRolls')(rolls, 1, stand({ same: () => 'other' }).api, { resume: true, stoppedRoll: 1 });
  ok(r.halt.text === 'This is not the card the offload started with, or its files have changed, so S005 was not resumed.', 'for the stopped roll itself it says "not resumed": ' + r.halt.text);
  r = await L('runRolls')(rolls, 1, stand({ same: () => 'unreadable' }).api, { resume: true, stoppedRoll: 1 });
  ok(r.halt.text === 'The card cannot be read, so S005 was not resumed.', 'and for a card that cannot be read');
  r = await L('runRolls')(rolls, 1, stand({ same: () => 'unreadable' }).api, { resume: true, stoppedRoll: 0 });
  ok(r.halt.text === 'The card cannot be read, so S005 was not started.', 'a Resume that starts a roll not started says "not started"');
  t = stand();
  r = await L('runRolls')(rolls, 1, t.api);
  ok(t.log[0] === 'start1', 'a new offload that begins at a roll does not check before it');
  t = stand({ results: { 1: [{ refused: true, refusalCode: 'PF-E12', errorList: [{ error: 'Not the folder of this card.' }] }] } });
  r = await L('runRolls')(rolls, 1, t.api, { resume: true });
  ok(r.done.length === 1 && r.next === 1 && !t.log.includes('start2') && r.halt.kind === 'refused' && r.halt.text === 'S005: PF-E12: Not the folder of this card.', 'the first roll of a Resume refused: the offload ends there: ' + r.halt.text);
  t = stand({ results: { 2: [{ refused: true, refusalCode: 'PF-E4', errorList: [{ error: 'x' }] }] } });
  r = await L('runRolls')(rolls, 1, t.api, { resume: true });
  ok(r.done.length === 2 && r.next === -1, 'only the first roll of a Resume ends it when refused');
  // What a refused Resume leaves
  const stopped = [Object.assign({}, good, { canceled: true, resumable: true, relFolder: 'x' })];
  const refused = [{ refused: true, refusalCode: 'PF-E12', errorList: [] }];
  ok(L('rollOutcome')(stopped, refused) === stopped && L('rollOutcome')(undefined, refused).length === 1 && L('rollOutcome')(stopped, [good])[0] === good && L('rollOutcome')([good], refused)[0].refused,
     'a refused Resume keeps the stopped roll\'s results; nothing stopped before, or another result: the new results');
}

console.log('\nthe same card');
{
  // main's card-days answer carries a print: every file's path, size and date and a sample of the bytes of the largest.
  const withPrint = (print) => Object.assign({}, SDAYS, { print });
  const V = (a, b) => L('cardVerdict')(a, b);
  ok(V(withPrint('abc'), withPrint('abc')) === true, 'the same print twice: the same card');
  ok(V(withPrint('abc'), withPrint('abd')) === 'other', 'another print: another card, whatever the counts say');
  const sameCounts = Object.assign(JSON.parse(JSON.stringify(SDAYS)), { print: 'other bytes' });
  ok(V(withPrint('abc'), sameCounts) === 'other', 'the same files, sizes and dates and another print: another card (two transmitters of one make)');
  ok(V(SDAYS, withPrint('abc')) === 'unreadable' && V(withPrint('abc'), SDAYS) === 'unreadable', 'an answer without a print, before or now: cannot be read');
  ok(V(withPrint('abc'), null) === 'unreadable' && V(null, withPrint('abc')) === 'unreadable' && V(null, null) === 'unreadable' && V(withPrint('abc'), withPrint('')) === 'unreadable' && V(withPrint('abc'), {}) === 'unreadable', 'no answer, an empty print (a card that is gone): cannot be read');
  ok(V(null, null) !== true && V(withPrint('x'), {}) !== true, 'never the same without a print');
}

console.log('\nresuming');
{
  const su = ssetup();
  const rolls = L('rollPayloads')(su, PREFS, {});
  const dest = (over) => Object.assign({ success: false, canceled: true, resumable: true, destPath: '/Volumes/RAID/Projects/NIGHT_MARKET/20261206_Day03/Sound_Media/S005', relFolder: '20261206_Day03/Sound_Media/S005' }, over || {});
  let p = L('resumePlan')(rolls, { 0: [{ success: true }], 1: [dest(), dest({ destPath: '/b' })] }, 1);
  ok(p && p.from === 1 && p.payload.sources[0].resume.relFolder === '20261206_Day03/Sound_Media/S005' && p.payload.options.offload.roll === 'S005', 'the stopped roll goes back into its folder');
  ok(!rolls[1].payload.sources[0].resume, 'the plan\'s own request is left as it was');
  p = L('resumePlan')(rolls, { 1: [dest(), dest({ resumable: false })] }, 1);
  ok(p && p.payload === null && /^S005 cannot be resumed/.test(p.why), 'a destination that cannot be resumed: no Resume, and it says why');
  p = L('resumePlan')(rolls, { 1: [dest({ relFolder: '' })] }, 1);
  ok(p && p.payload === null && /S005 cannot be resumed/.test(p.why), 'no folder to go back into: no Resume');
  p = L('resumePlan')(rolls, { 1: [dest(), { refused: true, refusalCode: 'PF-E4', errorList: [] }] }, 1);
  ok(p && p.payload && p.payload.sources[0].resume, 'a destination that did not start does not stop the Resume');
  p = L('resumePlan')(rolls, { 0: [{ success: true }] }, 1);
  ok(p && p.from === 1 && p.payload === rolls[1].payload && !p.payload.sources[0].resume, 'a roll not started: it starts as a new one');
  ok(L('resumePlan')(rolls, { 1: [{ success: true }] }, 1) === null && L('resumePlan')(rolls, {}, -1) === null && L('resumePlan')(rolls, {}, 3) === null, 'nothing to resume: none');
  // A roll refused as the first of a Resume that never started before (review C3): nothing was written, so it starts again.
  p = L('resumePlan')(rolls, { 0: [{ success: true }], 1: [{ refused: true, refusalCode: 'PF-E2', errorList: [{ error: 'The drive is not connected.' }] }, { refused: true, refusalCode: 'PF-E2', errorList: [] }] }, 1);
  ok(p && p.from === 1 && p.payload === rolls[1].payload && !p.payload.sources[0].resume, 'every result refused: the roll starts again as one not started');
  p = L('resumePlan')(rolls, { 1: [{ refused: true, errorList: [] }, Object.assign({}, dest())] }, 1);
  ok(p && p.payload && p.payload.sources[0].resume, 'one refused, one stopped: the stopped one is resumed as before');
  // One rule for the words and the button
  const rr = L('resumableRoll');
  ok(rr([dest(), dest()]) && !rr([dest(), dest({ resumable: false })]) && rr([dest(), { refused: true }]) && !rr([{ refused: true }]) && !rr([{ success: true }]), 'a roll can be resumed when every destination it started on can');
  const su1 = setup();
  const one = L('summarize')([dest({ relFolder: 'a' }), dest({ resumable: false })], su1, PREFS);
  const both = L('summarize')([dest(), dest()], su1, PREFS);
  ok(!one.lines.some(l => /resum/i.test(l)) && !both.lines.some(l => /resum/i.test(l)), 'summarize no longer carries a line about Resume (F4: resumeNote says it, from the plan the button uses)');
  const planOne = (rs) => L('resumePlan')([{ roll: 'S001', payload: { sources: [{}] } }], { 0: rs }, 0);
  ok(L('resumeNote')({ resume: planOne([dest(), dest()]) }, true) === L('RESUME_NOTE') && L('resumeNote')({ resume: planOne([dest(), dest({ resumable: false })]) }, true) === '', 'a single roll: the note follows the plan, so every destination must be resumable, as the button does');
  ok(L('stopText')(rolls, 0, 'finished') === 'Stop this offload? The card is untouched. S004 has finished; S005, S006 will not be started.'
     && L('stopText')(rolls, 1, 'finished') === 'Stop this offload? The card is untouched. S005 has finished; S006 will not be started.'
     && L('stopText')(rolls, 2, 'finished') === 'Stop this offload? The card is untouched. S006 has finished.', 'while the reports of a finished roll are written, the stop question says it has finished');
  ok(L('stopText')(rolls, 1, 'stopped') === 'Stop this offload? The card is untouched. S005 was stopped; S006 will not be started.'
     && L('stopText')(rolls, 1, 'refused') === 'Stop this offload? The card is untouched. S005 was not started; S006 will not be started.', 'a roll that was stopped or refused is said to be so (K6)');
  const end = L('rollEnding');
  ok(end([{ success: true }]) === 'finished' && end([{ success: false, errors: 2 }]) === 'finished' && end([{ success: true }, { canceled: true }]) === 'stopped'
     && end([{ refused: true }, { refused: true }]) === 'refused' && end([]) === 'refused' && end([{ refused: true }, { success: true }]) === 'finished', 'how a roll ended: a failed one ran to its end, one with no result was not started');
  ok(L('stopText')(rolls, 0) === 'Stop this offload? The card is untouched. S004 stays unfinished and can be resumed; S005, S006 are not started yet.'
     && L('stopText')(rolls, 2) === 'Stop this offload? The card is untouched. S006 stays unfinished and can be resumed.', 'the stop question names the roll that copies and those that wait');
}

console.log('\nthe words of the panel (review D)');
{
  ok(L('dayConflictText')([{ dayNo: 3, dayConflict: true }, { dayNo: 3, dayConflict: true }, { dayNo: 4, dayConflict: false }]) === 'Day03 is already used for another date.', 'one Shooting Day used twice: Day03 is already used for another date.');
  const many = [1, 1, 2, 2, 3, 3].map(n => ({ dayNo: n, dayConflict: true }));
  ok(L('dayConflictText')(many) === 'Day01, Day02 and Day03 are already used for other dates.', 'several: one sentence, ' + L('dayConflictText')(many));
  ok(L('dayConflictText')([1, 2].map(n => ({ dayNo: n, dayConflict: true }))) === 'Day01 and Day02 are already used for other dates.' && L('dayConflictText')([{ dayNo: 1, dayConflict: false }]) === '' && L('dayConflictText')(null) === '', 'two, and none');
  ok(L('copiesWord')(0) === 'no complete copy' && L('copiesWord')(1) === '1 copy' && L('copiesWord')(2) === '2 copies', 'a roll with no whole copy says so, not "0 copies"');
  ok(L('clipsWord')({ clips: 0 }, 'sound') === '' && L('clipsWord')({ clips: 0 }, 'camera') === '0 clips' && L('clipsWord')({ clips: 1 }, 'camera') === '1 clip' && L('clipsWord')({ clips: 3 }, 'sound') === '3 clips' && L('clipsWord')(null, 'sound') === '' && L('clipsWord')({}, 'camera') === '', 'no clips on a sound card: left out');
  ok(L('rollSourceText')({ rollSource: 'M', media: 'sound' }) === 'Next sound roll in the project (M)' && L('rollSourceText')({ rollSource: 'M', media: 'camera' }) === 'Next roll for this camera in the project (M)' && L('rollSourceText')({ rollSource: 'A', reel: 'A003R2VJ', media: 'camera' }) === 'From the card name A003R2VJ (A)', 'the roll number\'s source, for a sound roll too');
  ok(L('RESUME_NOTE') === 'Resume copies the rest. It is offered here until you press Done.' && L('RETRY_NOTE') === 'To try again, set up the card once more: dates already offloaded come up unticked.', 'the two notes');
  const su = ssetup(), rolls = L('rollPayloads')(su, PREFS, {});
  const g = (o) => Object.assign({ success: true, canceled: false, errors: 0, errorList: [], destPath: '/x', totalFiles: 5, totalBytes: 1000, skippedFiles: 0 }, o || {});
  const failed = L('summarizeRun')(rolls, { 0: [g()], 1: [g({ success: false, errors: 1, errorList: [{ file: 'a', error: 'e' }] })], 2: [g()] }, su, PREFS);
  ok(failed.kind === 'failed' && failed.lines.filter(l => l === L('RETRY_NOTE')).length === 1, 'one roll of several failed: say what to do next, once');
  ok(!L('summarizeRun')(rolls, { 0: [g()], 1: [g()], 2: [g()] }, su, PREFS).lines.includes(L('RETRY_NOTE')) && !L('summarizeRun')(rolls, { 0: [g()] }, su, PREFS).lines.includes(L('RETRY_NOTE')), 'not on a verified or a stopped offload');
  const html2 = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover.html'), 'utf8'), css = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'popover.css'), 'utf8');
  ok(/If that drive is not connected \(optional\)<\/div>[\s\S]{0,300}id="st-root2"/.test(html2), 'the second choice has its label in Settings');
  ok(html2.includes('This panel opens by itself when a camera or recorder card is mounted.'), 'the idle text names recorders');
  ok(/<span class="btn-pair">\s*<button id="dn-done"[^>]*>Done<\/button>\s*<button id="dn-resume"/.test(html2) && /\.btn-pair\{display:flex;/.test(css), 'Done and Resume are one unit that wraps together');
  const stick = (css.match(/#scr-setup \.actions\{[^}]*\}/) || [''])[0];
  ok(/position:sticky/.test(stick) && /bottom:0/.test(stick) && /background:var\(--bg\)/.test(stick) && /z-index:1\b/.test(stick), 'the setup\'s buttons stick to the bottom of the window, under the lists (z-index 10)');
  ok(/\.dd-list\{[^}]*z-index:10/.test(css) && /\.cal-pop\{[^}]*z-index:10/.test(css), 'the dropdowns and the calendar are above them');
  ok(/\.dd-list\{[^}]*max-height:\d+px;overflow:hidden auto;/.test(css) && !/\.dd-list[^{}]*\{[^}]*overflow(-y)?:hidden[;}]/.test(css), 'a long list of projects scrolls inside its round corners');
  ok(/\.dd-list li span:first-child\{overflow-wrap:anywhere;\}/.test(css), 'and a long name wraps in its row: nothing scrolls sideways, so its end would be cut off');
  ok(/\.lead\{[^}]*margin-bottom:var\(--s4\)/.test(css), 'the done list sits --s4 under its lead');
  const lb = (css.match(/\.link-btn\{[^}]*\}/) || [''])[0];
  const theme = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'theme.css'), 'utf8');
  const tsm = Number((theme.match(/--t-sm:\s*(\d+(?:\.\d+)?)px/) || [])[1]);
  const pad = Number((theme.match(/--s2:\s*(\d+)px/) || [])[1]);
  ok(/padding:var\(--s2\) var\(--s1\)/.test(lb) && /margin:calc\(-1 \* var\(--s2\)\) calc\(-1 \* var\(--s1\)\)/.test(lb) && tsm * 1.4 + 2 * pad >= 24, 'the Report links get padding and the margin that cancels it: a target ' + Math.round(tsm * 1.4 + 2 * pad) + ' px high, the text where it was');
  const Sc2 = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'screens.js'), 'utf8');
  ok(/dayConflictText\(rows\)/.test(Sc2) && /copiesWord\(r\.copies\)/.test(Sc2) && /clipsWord\(f, su\.media\)/.test(Sc2) && /rollSourceText\(su\)/.test(Sc2) && /resumeNote\(dn, P\.cards\.some\(c => c\.path === dn\.cardPath\)\)/.test(Sc2) && !/RESUME_NOTE/.test(Sc2), 'the screens use those words');
  const B2 = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'bindings.js'), 'utf8');
  const rf2 = (B2.match(/async function runRollsFrom\([^)]*\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(/if \(!res\.halt && res\.done\.length\) return;/.test(rf2) && /if \(prior\) \{ P\.done = prior; showScreen\('done'\); \}/.test(rf2), 'runFrom: nothing ran, with or without a halt: the earlier result comes back, or the setup (review E1)');
  ok(!/function sameCard\b/.test(fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'logic.js'), 'utf8')), 'sameCard is gone, cardVerdict is the one check (review E4)');
}

console.log('\nthe Resume button');
{
  const dn = { resume: { from: 1, payload: { x: 1 } }, finish: {} };
  const B = (d, mounted, busy) => JSON.stringify(L('resumeButton')(d, mounted, busy));
  ok(B(dn, true, false) === JSON.stringify({ shown: true, disabled: false, title: '' }), 'a result that offers Resume, its card mounted: shown');
  ok(B(dn, false, false) === JSON.stringify({ shown: true, disabled: true, title: 'Put the card back to resume.' }), 'the card not mounted: in its place, off, and it says why');
  ok(B(dn, true, true) === JSON.stringify({ shown: true, disabled: true, title: 'Another offload is running' }), 'another offload copies (the full window): shown but off, and it says why');
  ok(B({ resume: { from: 1, payload: null, why: 'x' } }, true, false) === JSON.stringify({ shown: false, disabled: false, title: '' }) && B(null, true, false).indexOf('"shown":false') > 0 && B({ resume: null }, true, false).indexOf('"shown":false') > 0, 'no payload, no result: no button');
  ok(B(Object.assign({}, dn, { finish: null }), true, true) === JSON.stringify({ shown: true, disabled: true, title: 'Writing the reports.' }), 'main still writes the reports: shown but off, and it says so');
  ok(L('holdsResume')(dn) === true && L('holdsResume')({ resume: { payload: null, why: 'x' } }) === false && L('holdsResume')({}) === false && L('holdsResume')(null) === false, 'a result holds Resume only with a payload');
}

console.log('\nthe done screen of several rolls');
{
  const su = ssetup();
  const rolls = L('rollPayloads')(su, PREFS, {});
  const g = (over) => Object.assign({ success: true, canceled: false, errors: 0, errorList: [], destPath: '/x', totalFiles: 5, totalBytes: 1000, skippedFiles: 0 }, over || {});
  const S1 = (outcome, prefs, s, halt) => L('summarizeRun')(rolls, outcome, s || su, prefs || PREFS, halt);
  const all1 = { 0: [g()], 1: [g()], 2: [g()] }, all2 = { 0: [g(), g()], 1: [g(), g()], 2: [g(), g()] };
  let s = S1(all1);
  ok(s.kind === 'verified' && s.title === 'Verified' && s.lead === '3 rolls on 3 recording dates, verified on one copy. Make a second copy before formatting.' && /^1 copy\./.test(s.copies) && s.rows.every(r => r.state === 'Verified'), 'verified on one destination: make a second copy');
  s = S1(all2);
  ok(s.kind === 'verified' && s.lead === '3 rolls on 3 recording dates, 2 copies of each verified.' && /^2 copies\./.test(s.copies) && s.rows.length === 3 && s.rows[1].roll === 'S005' && s.rows[1].copies === 2, 'verified on two destinations: the copy count once');
  ok(s.roll === 'S004 to S006', 'the heading is the range of rolls');
  // The rolls are made with the size check (the level is in each request, review 1), then summarized.
  { const sp = Object.assign({}, PREFS, { verifyLevel: 'size' }); s = L('summarizeRun')(L('rollPayloads')(su, sp, {}), all2, su, sp); }
  ok(s.kind === 'copied' && s.title === 'Copied, not verified' && s.rows.every(r => r.state === 'Copied, not verified' && r.kind === 'copied') && /not read back/.test(s.lead), 'copied but not verified: never Verified');
  s = S1({ 0: [g()], 1: [g({ success: false, canceled: true, resumable: true })] });
  ok(s.kind === 'cancelled' && s.title === 'Stopped' && s.rows.map(r => r.state).join() === 'Verified,Stopped,Not started' && s.lead === 'Do not format this card. S005 is incomplete. S006 was not started.' && s.copies === '', 'stopped: Verified, Stopped, Not started, no copy count');
  const fail = { success: false, errors: 1, errorList: [{ file: 'A/T2.WAV', error: 'checksum mismatch' }, { file: 'A/T3.WAV', error: 'missing' }] };
  s = S1({ 0: [g()], 1: [g(fail), g(fail)], 2: [g()] });
  ok(s.kind === 'failed' && s.title === 'Failed' && s.lead === 'Do not format this card.' && s.rows[1].state === 'Failed', 'a failed roll: the offload failed, do not format');
  ok(s.lines.filter(l => l === 'S005: A/T2.WAV: checksum mismatch').length === 1 && s.lines.filter(l => l === 'S005: A/T3.WAV: missing').length === 1, 'a file that failed on Main and on Backup is said once');
  const ref = { refused: true, refusalCode: 'PF-E4', errorList: [{ error: 'The folder exists.' }] };
  s = S1({ 0: [ref, ref], 1: [ref], 2: [ref] });
  ok(s.kind === 'refused' && s.title === 'Not started' && s.lead === 'Nothing was written. Your card is untouched.' && s.lines.filter(l => l === 'S004: PF-E4: The folder exists.').length === 1, 'every roll refused: nothing written, the refusal said once per roll');
  s = S1({ 0: [g()], 1: [ref], 2: [g()] });
  ok(s.kind === 'failed' && s.rows[1].state === 'Not started', 'one roll refused among verified ones: not a verified offload');
  const withSkip = S1({ 0: [g({ skippedFiles: 2 })], 1: [g()], 2: [g({ skippedFiles: 1 })] });
  ok(withSkip.lines.includes('3 files were already offloaded: not copied again, not checked for damage.'), 'files skipped as already offloaded are counted over the rolls');
  ok(!s.lines.some(l => /^PARTIAL/.test(l)) && !S1(all1).lines.some(l => /^PARTIAL/.test(l)), 'every date of the card in a roll: no PARTIAL line');
  const su2 = ssetup({ ticked: ['2026-12-05', '2026-12-06'] });
  const rolls2 = L('rollPayloads')(su2, PREFS, {});
  const p2 = L('summarizeRun')(rolls2, { 0: [g()], 1: [g()] }, su2, PREFS);
  ok(p2.kind === 'verified' && p2.lines.some(l => /^PARTIAL: media from other recording dates stayed on the card/.test(l)) && p2.lead.startsWith('2 rolls on 2 recording dates'), 'a date left on the card: PARTIAL, whatever the rolls say');
  s = S1({ 0: [g()] }, PREFS, su, { i: 1, kind: 'card', text: 'The card is not the one this offload started with, so S005 was not started.' });
  ok(s.kind === 'cancelled' && s.lines.includes('The card is not the one this offload started with, so S005 was not started.') && s.rows.map(r => r.state).join() === 'Verified,Not started,Not started', 'the card was not the one: said under the rows, the rolls not started');
  const refusedHalt = { i: 1, kind: 'refused', text: 'S005: PF-E2: The drive is not connected.' };
  s = S1({ 0: [g()], 1: [{ refused: true, refusalCode: 'PF-E2', errorList: [{ error: 'The drive is not connected.' }] }] }, PREFS, su, refusedHalt);
  ok(s.kind === 'cancelled' && s.lead === 'Do not format this card. S005, S006 were not started.' && s.rows.map(r => r.state).join() === 'Verified,Not started,Not started' && s.lines.includes(refusedHalt.text), 'a roll refused as the first of a Resume is named among those not started: ' + s.lead);
  s = S1({ 0: [g()], 1: [g()], 2: [{ refused: true, refusalCode: 'PF-E2', errorList: [] }] }, PREFS, su, { i: 2, kind: 'refused', text: 'S006: PF-E2: x' });
  ok(s.kind === 'cancelled' && s.lead === 'Do not format this card. S006 was not started.', 'the last roll refused: the same');
  const unstarted = S1({});
  ok(unstarted.kind === 'cancelled' && unstarted.rows.every(r => r.state === 'Not started'), 'no roll ran: every row Not started');
}

console.log('\nthe setup and the wiring of the roll loop');
{
  const st = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'state.js'), 'utf8');
  const nsFn = (st.match(/function newSetup\(card\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(/\bhand: emptyHand\(\)/.test(nsFn), 'newSetup holds what is set by hand with the other fields');
  const B = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'bindings.js'), 'utf8');
  const Sc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'screens.js'), 'utf8');
  const rf = (B.match(/async function runRollsFrom\([^)]*\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(/try \{ return cardVerdict\(run\.su\.days, await API\.cardDays\(run\.su\.card\.path, run\.su\.rolloverRead\)\.catch\(\(\) => null\)\); \}/.test(rf), 'runFrom hands runRolls a card check: a fresh card-days against the setup\'s, a failed read is no card');
  ok(/\{ resume: !!resume, stoppedRoll: firstPayload && firstPayload\.sources\[0\]\.resume \? from : -1 \}\)/.test(rf) && /run\.halt = res\.halt/.test(rf), 'runFrom says whether it is a Resume and keeps why the offload ended');
  ok(/setText\('rn-stop-text', stopText\(run\.rolls, i\)\)/.test(rf), 'the stop question is written again when a roll starts');
  ok(/runFrom\(P\.run, 0, null, false, null\)/.test(B) && /runFrom\(run, dn\.resume\.from, dn\.resume\.payload, true, dn\)/.test(B), 'a new offload is not a Resume, the Resume button is');
  ok(/const R = rollOutcome\(run\.outcome\[i\], fresh\)/.test(B) && /if \(!reports\) return;/.test(B) && /const reports = R === fresh && /.test(B), 'a refused Resume keeps the stopped roll\'s results and writes no report');
  ok(/summarizeRun\(run\.rolls, run\.outcome, su, P\.prefs, res\.halt, run\.finishes\)/.test(B) && /res\.done\.some\(/.test(B), 'the done screen of several rolls says why it ended; the notification only after a pass in which a roll ran');
  ok(/dn\.halt/.test(Sc) && /dn\.resume && dn\.resume\.why/.test((Sc.match(/function renderDone\(\) \{[\s\S]*?\n\}/) || [''])[0]), 'the result of one roll shows why it could not be resumed and why it ended');
  ok(/P\.cards\.some\(c => c\.path === dn\.cardPath\)/.test((B.match(/bind\('#dn-resume'[\s\S]*?\}\);/) || [''])[0]), 'Resume needs a card mounted at that path (and checks it again)');
  // Review C3
  const ins = (B.match(/API\.onCardInserted\([\s\S]*?\n\}\);/) || [''])[0];
  ok(/opensSetup\(\{ screen: P\.screen, back: P\.back, done: P\.done, shown \}\)/.test(ins) && /else if \(P\.screen === 'done'\) renderDone\(\)/.test(ins), 'a new card goes through opensSetup (which keeps a result that is held), and a card arriving draws the result again');
  const shown = (B.match(/API\.onPopoverShown\([\s\S]*?\n\}\);/) || [''])[0];
  ok(/if \(P\.screen === 'done'\) renderDone\(\)/.test(shown), 'the look at the cards when the panel opens draws the result again');
  ok(/API\.onIngestBusy\([^\n]*P\.screen === 'done'\) renderDone\(\)/.test(B), 'another offload starting or ending draws the result again');
  ok(/finish: reports \? null : R !== fresh \? \(run\.finishes\[i\] \|\| null\) : \{\}/.test(B), 'a refused Resume of one roll keeps the roll\'s own finish (its Report button)');
  ok(/stopText\(P\.run\.rolls, P\.run\.i, P\.run\.ended, P\.run\.stopRequested\)/.test(B) && /stopText\(run\.rolls, i, run\.ended, run\.stopRequested\)/.test(B), 'the stop question knows how the roll ended');
  ok(/resumeButton\(dn, P\.cards\.some\(c => c\.path === dn\.cardPath\), P\.busy\)/.test(Sc) && /drawButton\('dn-resume', rb\)/.test(Sc) && /\$\(id\)\.disabled = b\.disabled; \$\(id\)\.title = b\.title/.test(Sc), 'the Resume button is drawn from resumeButton: off, with its title, while another offload runs');
}

console.log('\nF1: the next card under the same name');
{
  // As the page asks: is the card new, and which screen does it find (brief 6c, M1).
  const opens = (x, p) => L('isNewCard')(x || {}, p) && L('opensSetup')(x);
  const resumeDone = { resume: { from: 1, payload: {} } }, plainDone = { resume: null }, whyDone = { resume: { from: 1, payload: null, why: 'x' } };
  const v = (o) => Object.assign({ screen: 'idle', running: false, done: null, known: false }, o || {});
  ok(opens(v(), '/Volumes/WirelessPRO') === true, 'a new mount over idle opens its setup');
  ok(opens(v({ screen: 'done', done: plainDone }), '/Volumes/WirelessPRO') === true, 'the same name after a pull, over a result of the first card: its setup opens, the old "Verified" is not shown for it');
  ok(opens(v({ screen: 'done', done: plainDone, known: true }), '/Volumes/WirelessPRO') === false && opens(v({ known: true }), '/Volumes/WirelessPRO') === false, 'announced twice (in the list already): nothing changes');
  ok(opens(v({ screen: 'done', done: resumeDone }), '/Volumes/WirelessPRO') === false, 'the result offers Resume: the card is listed, not opened');
  ok(opens(v({ screen: 'done', done: whyDone }), '/Volumes/WirelessPRO') === true, 'a result that cannot be resumed (a plan with no payload) does not hold the panel');
  ok(opens(v({ running: true }), '/Volumes/B') === false && opens(v({ screen: 'running', running: true }), '/Volumes/B') === false, 'a run is on: no');
  ok(opens(v({ screen: 'setup' }), '/Volumes/B') === false && opens(v({ screen: 'settings', back: 'idle', shown: true }), '/Volumes/B') === false, 'a setup of another card or Settings on screen: no');
  const hid = (o) => opens(v(Object.assign({ screen: 'settings', shown: false }, o)), '/Volumes/B');
  ok(hid({ back: 'idle' }) === true && hid({ back: 'done', done: plainDone }) === true, 'Settings left in a hidden panel, over idle or a result without Resume: the setup');
  ok(hid({ back: 'setup' }) === false && hid({ back: 'done', done: resumeDone }) === false, 'over the setup of another card or a result with Resume: that stays');
  ok(opens(v(), '') === false && opens(null, '/Volumes/B') === false, 'no path, or no view: no');
  const B = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'bindings.js'), 'utf8');
  const ins = (B.match(/API\.onCardInserted\([\s\S]*?\n\}\);/) || [''])[0];
  ok(/const known = !!v && P\.cards\.some\(c => c\.path === v\.path\);\n\s*upsertCard\(v\)/.test(ins), 'the list is looked at before the card is put into it, and the path of a result is not used');
}

console.log('\nF2: the rollover hour the dates were read with');
{
  const P1 = Object.assign({}, PREFS, { rolloverHour: 3 });
  const su = ssetup({ rolloverRead: 4, ticked: ['2026-12-05', '2026-12-06'], fileUnder: '2026-12-06' });
  ok(L('readHour')(su, P1) === 4 && L('readHour')({}, P1) === 3 && L('readHour')({ rolloverRead: '4' }, P1) === 3 && L('readHour')(null, P1) === 3, 'the hour read with, the setting when it is not known');
  const rp = L('rollPayloads')(su, P1, {});
  ok(rp.length === 2 && rp.every(r => r.payload.options.dayFilter.rolloverHour === 4), 'a split sends the hour of the reading (4), not the setting now (3)');
  const one = L('rollPayloads')(ssetup({ rolloverRead: 4, ticked: ['2026-12-06'], fileUnder: '2026-12-06' }), P1, {})[0].payload;
  ok(one.options.dayFilter.rolloverHour === 4, 'one date of three: the same');
  ok(L('startPayload')(setup({ rolloverRead: 5, ticked: ['2026-12-06'] }), P1, {}).options.dayFilter.rolloverHour === 5, 'a camera card too');
  ok(L('needsReread')({ rolloverRead: 4 }, P1) === true && L('needsReread')({ rolloverRead: 3 }, P1) === false && L('needsReread')(null, P1) === false, 'Back from Settings: read again only with another hour');
  const f = ssetup({ rolloverRead: 4, dayAnchor: '2026-12-05', check: { x: 1 }, projectName: 'KEEP', newClient: 'ACME', newTitle: 'FILM' });
  L('setKind')(f, 'camera'); L('stepLetter')(f, 1); L('setRoll')(f, 8); L('setTicks')(f, ['2026-12-06']); L('setDay')(f, '2026-12-06', 9);
  const letter = f.letter;
  L('forgetDates')(f);
  ok(f.days === null && f.allDays.length === 0 && f.ticked.length === 0 && f.fileUnder === '' && Object.keys(f.hand.ticks).length === 0 && f.dayAnchor === '' && f.check === null, 'the dates are forgotten: none ticked, so Offload is off until the card is read');
  ok(f.projectName === 'KEEP' && f.newClient === 'ACME' && f.newTitle === 'FILM' && f.letter === letter && f.rollNo === 8 && f.media === 'camera', 'the project, the name parts, media, letter and roll stay');
  ok(L('startReasons')(f, P1, { busy: false, collision: null }).some(t => /Tick at least one/.test(t)), 'with no dates Offload cannot start');
  f.days = SDAYS; f.allDays = SDAYS.days; L('workOut')(f); L('setTicks')(f, ['2026-12-06']);
  ok(f.dayNo === 9 && f.dayTouched === true, 'and the Shooting Day set for 6 Dec is there again with that date');
  const B = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'bindings.js'), 'utf8');
  const os = (B.match(/async function openSetup\([\s\S]*?\n\}\n/) || [''])[0], rc = (B.match(/async function readCard\([\s\S]*?\n\}\n/) || [''])[0];
  ok(/await readCard\(su, true\)/.test(os) && !/API\.cardDays/.test(os), 'openSetup reads the card with the function Back uses');
  ok(/API\.cardDays\(su\.card\.path, hour\)/.test(rc) && /su\.rolloverRead = hour/.test(rc) && /su\.rolloverRead !== hour/.test(rc) && /P\.su !== su/.test(rc) && /await loadProject\(false\)/.test(rc), 'readCard: the hour is kept, an answer after another setup or another hour is dropped, then the project is read');
  ok(/first \|\| !su\.facts \? API\.cardFacts\(su\.card\.path\)/.test(rc), 'the facts are asked for on the first reading, and again when an earlier one was dropped before they came (G2)');
  ok(/API\.projectCardCheck\(su\.projectName, su\.card\.path, su\.rolloverRead\)/.test(B) && !/projectCardCheck\([^)]*P\.prefs\.rolloverHour/.test(B), 'the card check uses the hour of the reading');
  ok(/if \(needsReread\(P\.su, P\.prefs\)\) rereadCard\(P\.su\); else loadProject\(false\)/.test(B) && /function rereadCard\(su\) \{\s*forgetDates\(su\);\s*awaitProject\(su\);\s*return readCard\(su, false\);/.test(B), 'Back from Settings: another hour reads the card again, the same hour only reads the project');
}

console.log('\nF3: a roll holds as many recordings as the panel showed');
{
  const su = ssetup({ rolloverRead: 4 });
  const q = L('rollPayloads')(su, PREFS, {}).map(r => r.payload.options.dayFilter);
  ok(q.map(d => d.mediaFiles).join() === '3,2,1', 'every sound roll says how many media files its date had (' + q.map(d => d.mediaFiles).join() + ')');
  const t1 = L('rollPayloads')(ssetup({ ticked: ['2026-12-06'], fileUnder: '2026-12-06', dayNo: 3 }), PREFS, {})[0].payload.options.dayFilter;
  ok(t1.nonMediaByDay === true && t1.mediaFiles === 2, 'one date of three: its count');
  const noDays = L('rollPayloads')(ssetup({ days: null }), PREFS, {}).map(r => r.payload.options.dayFilter);
  ok(noDays.every(d => !('mediaFiles' in d)), 'not known: left out');
  const noCount = L('rollPayloads')(ssetup({ days: { days: [{ day: '2026-12-05' }, { day: '2026-12-06', mediaFiles: -1 }, { day: '2026-12-07', mediaFiles: '3' }] } }), PREFS, {}).map(r => r.payload.options.dayFilter);
  ok(noCount.every(d => !('mediaFiles' in d)), 'no count, a negative one or text: left out');
  const camOne = L('rollPayloads')(setup({ ticked: ['2026-12-06'], days: DAYS }), PREFS, {})[0].payload.options.dayFilter;
  ok(!('mediaFiles' in camOne), 'a camera card: no count, no such check');
  const whole = L('rollPayloads')(ssetup({ ticked: ['2026-12-05', '2026-12-06', '2026-12-07'] }), PREFS, {}).every(r => r.payload.options.dayFilter.mediaFiles > 0);
  ok(whole, 'all three dates ticked: still one count per roll');
}

console.log('\nF4: the notes under a result');
{
  const su = ssetup(), rolls = L('rollPayloads')(su, PREFS, {});
  const g = (o) => Object.assign({ success: true, canceled: false, errors: 0, errorList: [], destPath: '/x', totalFiles: 5, totalBytes: 1000, skippedFiles: 0 }, o || {});
  const bad = g({ success: false, errors: 1, errorList: [{ file: 'a', error: 'e' }] });
  const refused = { refused: true, refusalCode: 'PF-E4', errorList: [{ error: 'The folder exists.' }] };
  const has = (r) => r.lines.includes(L('RETRY_NOTE'));
  ok(has(L('summarizeRun')(rolls, { 0: [g()], 1: [bad], 2: [g()] }, su, PREFS)), 'Failed: the note says what to do next');
  const mid = L('summarizeRun')(rolls, { 0: [g()], 1: [refused], 2: [g()] }, su, PREFS);
  ok(mid.kind === 'failed' && has(mid), 'a roll refused in the middle (Failed): the note too, nothing else says what to do');
  const stoppedFail = L('summarizeRun')(rolls, { 0: [g()], 1: [bad], 2: [g({ success: false, canceled: true, resumable: true })] }, su, PREFS);
  ok(stoppedFail.kind === 'cancelled' && !has(stoppedFail), 'a stopped result with a failed roll: no "set up the card once more" next to Resume');
  ok(!has(L('summarizeRun')(rolls, { 0: [g()], 1: [g()], 2: [g()] }, su, PREFS)) && !has(L('summarizeRun')(rolls, { 0: [g()] }, su, PREFS)), 'not on a verified or a stopped offload');
  const withResume = { resume: { from: 1, payload: {} } }, noPlan = { resume: null };
  ok(L('resumeNote')(withResume, true) === 'Resume copies the rest. It is offered here until you press Done.', 'card in the slot: Resume copies the rest');
  ok(L('resumeNote')(withResume, false) === 'Put the card back to resume. Offered here until you press Done.', 'card pulled: put it back, no Resume button to talk about');
  ok(L('resumeNote')(noPlan, true) === '' && L('resumeNote')(null, false) === '' && L('resumeNote')({ resume: { from: 1, payload: null, why: 'x' } }, true) === '', 'no Resume on offer: no note');
  const sOne = L('summarize')([g({ success: false, canceled: true, resumable: true })], su, PREFS);
  ok(sOne.kind === 'cancelled' && sOne.lines.length === 0, 'one stopped roll: the summary has no Resume line of its own');
  const Sc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'screens.js'), 'utf8');
  ok((Sc.match(/resumeNote\(dn, /g) || []).length === 2, 'both done screens use resumeNote');
}

console.log('\nF5: small');
{
  const B = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'bindings.js'), 'utf8');
  ok(/P\.done\.halt = res\.halt \? res\.halt\.text : '';/.test(B) && !/if \(res\.halt\) P\.done\.halt/.test(B), 'one roll: the refusal text of this pass replaces an earlier one, none when this pass has none');
  const R = fs.readFileSync(path.join(ROOT, 'src', 'main', 'recorder-detect.js'), 'utf8');
  ok(!/headIn/.test(R) && !/s\.endsWith\('\/' \+ d\)/.test(R), 'recorder-detect: headIn and the endsWith half are gone');
}

console.log('\nreview 1: a result is judged by the level the rolls were started with');
{
  const sizePrefs = Object.assign({}, PREFS, { verifyLevel: 'size' }), rereadPrefs = Object.assign({}, PREFS, { verifyLevel: 'reread' });
  const su = ssetup();
  const bySize = L('rollPayloads')(su, sizePrefs, {}), byReread = L('rollPayloads')(su, rereadPrefs, {});
  ok(bySize.every(r => r.payload.options.offload.verifyLevel === 'size' && r.payload.options.mode === 'normal') && byReread.every(r => r.payload.options.offload.verifyLevel === 'reread'), 'every request names the level it was made with');
  ok(L('startedWith')(bySize[0].payload, rereadPrefs).verifyLevel === 'size' && L('startedWith')({ options: {} }, rereadPrefs).verifyLevel === 'reread' && L('startedWith')(null, sizePrefs).verifyLevel === 'size', 'startedWith: the payload\'s level, the prefs when it has none');
  const g = (o) => Object.assign({ success: true, canceled: false, errors: 0, errorList: [], destPath: '/x', totalFiles: 5, totalBytes: 1000, skippedFiles: 0 }, o || {});
  const out = { 0: [g()], 1: [g()], 2: [g()] };
  // Started with the size check, the setting raised to re-read before the result is drawn.
  const a = L('summarizeRun')(bySize, out, su, rereadPrefs);
  ok(a.kind === 'copied' && a.title === 'Copied, not verified' && a.rows.every(r => r.state === 'Copied, not verified'), 'size-checked rolls, setting raised afterwards: Copied, not verified, never Verified');
  const b = L('summarizeRun')(byReread, out, su, sizePrefs);
  ok(b.kind === 'verified' && b.rows.every(r => r.state === 'Verified'), 'the reverse: read back, setting lowered afterwards: still Verified');
  const one = L('rollPayloads')(ssetup({ ticked: ['2026-12-06'], fileUnder: '2026-12-06', dayNo: 3 }), sizePrefs, {})[0].payload;
  ok(L('summarize')([g()], ssetup(), L('startedWith')(one, rereadPrefs)).kind === 'copied', 'one roll the same: the level of its own request');
  // Main's per-roll verdict.
  const fins = { 0: { verified: true }, 1: { verified: false }, 2: { verified: true } };
  const c = L('summarizeRun')(byReread, out, su, rereadPrefs, null, fins);
  ok(c.rows.map(r => r.state).join() === 'Verified,Copied, not verified,Verified' && c.kind === 'copied', 'a roll main did not call verified is shown copied, and so is the offload');
  const c2 = L('summarizeRun')(byReread, out, su, rereadPrefs, null, { 0: { verified: true }, 1: { verified: true }, 2: { verified: true } });
  ok(c2.kind === 'verified', 'main agreeing changes nothing');
  const sv = L('summarize')([g()], ssetup(), rereadPrefs);
  ok(sv.kind === 'verified' && L('withMainVerdict')(sv, { verified: false }).kind === 'copied' && L('withMainVerdict')(sv, { verified: true }) === sv && L('withMainVerdict')(sv, null) === sv && L('withMainVerdict')({ kind: 'failed' }, { verified: false }).kind === 'failed', 'one roll: main\'s "not verified" overrules the panel, nothing else changes');
  const B = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'bindings.js'), 'utf8'), Sc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'screens.js'), 'utf8');
  ok(/const pf = startedWith\(r\.payload, P\.prefs\)/.test(B) && /summarize\(R, [^\n]*, pf\)/.test(B) && /verifyLevel: levelOf\(pf\), verifyLabel: levelLabel\(pf\)/.test(B), 'a roll is summarized and reported with the level it was started with');
  ok(/summarizeRun\(run\.rolls, run\.outcome, su, P\.prefs, res\.halt, run\.finishes\)/.test(B) && /dn\.summary = withMainVerdict\(dn\.summary, fin\)/.test(B), 'the result takes main\'s verdict, for several rolls and for one');
  ok(/else if \(fin\.ejectError\)/.test(Sc), 'the done screens show why the card was not ejected');
}

console.log('\nreview 3, 4, 5: the running screen between rolls');
{
  ok(L('runPhaseWord')({ reporting: true, checking: true }) === 'Writing the reports' && L('runPhaseWord')({ checking: true }) === 'Checking the card' && L('runPhaseWord')({}) === 'Starting' && L('runPhaseWord')(null) === 'Starting', 'the phase word: reports, then the card check, then starting');
  // screens.js in a page of stand-ins: the elements are plain objects.
  const els = {};
  const get = (id) => els[id] || (els[id] = { id, textContent: '', hidden: false, className: '', style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, classList: { toggle() {}, add() {}, remove() {} } });
  const c2 = { console, Date, Math, JSON, document: { getElementById: get, querySelectorAll: () => [], createElement: () => get('x' + Math.random()) } };
  c2.window = c2; c2.self = c2; vm.createContext(c2);
  for (const f of shared) vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'shared', f), 'utf8'), c2, { filename: f });
  for (const f of ['logic.js', 'state.js', 'screens.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', f), 'utf8'), c2, { filename: f });
  const rolls = vm.runInContext('rollPayloads', c2)(ssetup(), PREFS, {});
  const run = { rolls, i: 1, plan: { destinations: 2, verifies: true, reread: false }, state: {}, reporting: false, checking: false, writing: true };
  vm.runInContext('P', c2).run = run;
  const RR = vm.runInContext('renderRunning', c2);
  const d = { phase: 'verify', pass: 'dest', destIndex: 1, totalFiles: 23, remainingFiles: 0, copiedFiles: 23, copiedBytes: 6e9, totalBytes: 6e9, progress: 1, speed: 3e8, eta: 2, errors: 2, currentFile: 'A/last.WAV' };
  RR(d);
  ok(els['rn-bar'].style.width !== '0%' && els['rn-bytes'].textContent !== '' && els['rn-errors'].hidden === false && els['rn-file'].textContent === 'A/last.WAV', 'a copy event fills the gauge');
  run.reporting = true; RR(null);
  ok(els['rn-phase'].textContent === 'Writing the reports' && els['rn-bytes'].textContent !== '' && els['rn-errors'].hidden === false, 'while the reports of the roll are written: its full gauge stays');
  run.reporting = false; run.checking = true; RR(null);
  ok(els['rn-phase'].textContent === 'Checking the card', 'while the card is compared: "Checking the card", not the reports');
  ok(els['rn-bar'].style.width === '0%' && els['rn-bar'].className === 'bar-fill' && els['rn-bar-wrap'].attrs['aria-valuenow'] === '0' && ['rn-bytes', 'rn-files', 'rn-speed', 'rn-eta'].every(id => els[id].textContent === '-') && ['rn-file', 'rn-errors'].every(id => els[id].textContent === '') && els['rn-errors'].hidden === true, 'and the gauge, the counts, the file and the errors of the roll before are gone');
  // TIME LEFT goes with DONE beside it: 2 copies read back and the card read again, 4 times the card.
  {
    const shown = (o, plan) => { run.checking = false; run.state = {}; run.plan = plan || { destinations: 2, verifies: true, reread: true };
      const says = []; for (const x of [].concat(o)) { RR(Object.assign({ totalFiles: 4, remainingFiles: 0, copiedFiles: 1, errors: 0 }, x)); says.push(els['rn-eta'].textContent); } return says.join('|'); };
    const cp = (o) => Object.assign({ phase: 'copy', copiedBytes: 2e8, totalBytes: 1e9, progress: 0.2, speed: 1e8, eta: 8 }, o);
    const over = cp({ copiedBytes: 1e9, progress: 1, eta: 0 }), ver = (o) => Object.assign({ phase: 'verify', pass: 'dest', destIndex: 0, copiedBytes: 0, totalBytes: 3e9, progress: 0, speed: 1e8, eta: 30 }, o);
    ok(shown(cp()) === '38 s', 'while it copies the time left counts the read-back and the second read too (' + shown(cp()) + ')');
    ok(shown([over, ver()]) === '30 s|30 s', 'all copied: the time of the read-back, and the same when it begins (' + shown([over, ver()]) + ')');
    ok(shown([over, ver({ copiedBytes: 1e9, eta: 20 }), ver({ pass: 'source', copiedBytes: 25e8, eta: 5 }), ver({ pass: 'source', copiedBytes: 3e9, progress: 1, eta: 0 })]) === '30 s|20 s|5 s|-', 'it runs down to the end over both passes');
    ok(shown([cp(), over], { destinations: 2, verifies: false }) === '8 s|-', 'a mode without a read-back: the copy alone');
    ok(shown([cp({ speed: 0, eta: 0 }), cp({ copiedBytes: 0, totalBytes: 0, progress: 1, speed: 0, eta: 0 }), over, ver({ speed: 0, eta: 0 })]) === '-|-|30 s|-', 'no speed yet: no time');
    // What the engine sends for a card whose sizes are only known once read: a speed, eta 0, progress by files.
    ok(shown([cp({ eta: 0, progress: 0.25 }), cp({ eta: 0, progress: 0.75, copiedBytes: 2e9 }), cp({ eta: 0, progress: 0.75, totalBytes: 0 })]) === '-|-|-', 'sizes only known once read: no time while it copies, not even past the announced size');
  }
  run.checking = false; RR(null);
  ok(els['rn-phase'].textContent === 'Starting' && els['rn-roll'].textContent === rolls[1].roll && /^Roll 2 of 3/.test(els['rn-step'].textContent), 'a roll about to start: Starting, under its own name and step');
  const B = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'bindings.js'), 'utf8');
  const rf = (B.match(/async function runRollsFrom\([^)]*\) \{[\s\S]*?\n\}\n/) || [''])[0];
  ok(/run\.checking = true;[^\n]*\n[^\n]*try \{ return cardVerdict/.test(rf) && /finally \{ run\.checking = false; \}/.test(rf), 'the card comparison sets its own phase');
  ok(/run\.reporting = false; run\.checking = false;\n\s*renderRunning\(null\)/.test(rf) && /run\.ended = ''; run\.reporting = false; run\.checking = false;/.test(rf), 'a Resume and every start clear the phases first');
  ok(/run\.reporting = reports;/.test(B) && /if \(multi\) \{ run\.reporting = false;/.test(B), 'the reports phase lasts exactly as long as offloadFinish');
}

console.log('\nreview 7: a date with nothing new makes no roll');
{
  const keysAll = { '2026-12-05': ['a|1|1', 'b|1|1', 'c|1|1'], '2026-12-06': ['d|1|1'], '2026-12-07': ['e|1|1'] };   // 3 of 3, 1 of 2, 1 of 1
  // The setup as the panel holds it: the change that turned the box on went through settleSetup.
  const mk = (o) => { const x = ssetup(Object.assign({ onlyNew: true, check: { skipKeysByDay: keysAll }, state: Object.assign({}, SSTATE, { days: { '2026-12-04': 1 } }) }, o || {})); if (o && o.media) x.hand = Object.assign(L('emptyHand')(), { media: o.media }); if (o && o.ticked) byHand(x); return L('workOut')(x); };
  const su = mk();
  ok(JSON.stringify(L('nothingNewDays')(su)) === '["2026-12-05","2026-12-07"]', 'the dates whose every media file is in the project already');
  ok(L('nothingNewDays')(mk({ onlyNew: false })).length === 0 && L('nothingNewDays')(mk({ check: null })).length === 0 && L('nothingNewDays')(mk({ media: 'camera' })).length === 0, 'not without "Copy only what is new", a check, or on a camera card');
  ok(L('nothingNewDays')(mk({ days: { days: [{ day: '2026-12-05', mediaFiles: 0 }] }, ticked: ['2026-12-05'] })).length === 0, 'a date with no media of its own is not "already offloaded"');
  ok(L('isSplit')(su) === false && L('rollsOf')(su).length === 1 && L('rollsOf')(su)[0].day === '2026-12-06', 'one date has something new: one roll, for that date, not a split');
  const rp = L('rollPayloads')(su, PREFS, { skipKeysByDay: keysAll });
  ok(rp.length === 1 && rp[0].payload.options.dayFilter.days.join() === '2026-12-06' && rp[0].payload.options.dayFilter.mediaFiles === 2, 'only that roll is made, with its own count');
  ok(JSON.stringify(rp[0].payload.options.offload.split) === JSON.stringify({ rolls: [{ day: '2026-12-06', roll: 'S004' }], leftOnCard: ['2026-12-05', '2026-12-07'] }), 'the others are left on the card, as for unticked dates');
  ok(rp[0].dayNo === 2 && rp[0].roll === 'S004', 'the one roll follows its own Shooting Day (' + rp[0].dayNo + ')');
  const two = mk({ check: { skipKeysByDay: Object.assign({}, keysAll, { '2026-12-06': ['d|1|1', 'f|1|1'] }) } });
  ok(L('nothingNewDays')(two).join() === '2026-12-05,2026-12-06,2026-12-07' && L('effective')(two).ticked.length === 0 && L('startReasons')(two, PREFS, {}).length > 0, 'all three have nothing new: no date is left to make a roll, Offload is off');
  ok(L('splitLine')(two) === '', 'and the sentence is not said a second time under the button (G9)');
  ok(L('startReasons')(two, PREFS, {}).some(t => /to copy them again\.$/.test(t)) && L('startReasons')(mk({ ticked: ['2026-12-07'], fileUnder: '2026-12-07' }), PREFS, {}).some(t => /^Nothing new on 7 Dec\. Untick Copy only what is new to copy it again\.$/.test(t)), 'several dates: "copy them again"; one date: "copy it again"');
  const part = L('summarizeRun')(L('rollPayloads')(mk(), PREFS, {}), { 0: [{ success: true, canceled: false, errors: 0, errorList: [], destPath: '/x', totalFiles: 5, totalBytes: 10, skippedFiles: 0 }] }, mk(), PREFS);
  ok(part.lines.includes('PARTIAL: media from other recording dates stayed on the card. Do not format the card from this result.') && !part.lines.some(l => /unticked/.test(l)), 'a date ticked with nothing new is not "unticked": PARTIAL says "other recording dates" (G9)');
  ok(L('summarize')([{ success: true, partial: true, errors: 0, errorList: [], destPath: '/x', skippedFiles: 0 }], mk(), PREFS).lines.includes('PARTIAL: media from other recording dates stayed on the card. Do not format the card from this result.'), 'one roll: the same words');
  ok(L('startReasons')(two, PREFS, {}).some(t => /^Nothing new on 5 Dec, 6 Dec and 7 Dec\. Untick Copy only what is new to copy them again\.$/.test(t)), 'then Offload says why: "' + (L('startReasons')(two, PREFS, {}).find(t => /Nothing new/.test(t)) || '') + '"');
  const three = mk({ onlyNew: true, check: { skipKeysByDay: { '2026-12-05': ['a|1|1', 'b|1|1', 'c|1|1'] } } });
  ok(L('splitLine')(three) === '2 rolls, one per recording date. Nothing new on 5 Dec', 'under the button: the split and the date left out: "' + L('splitLine')(three) + '"');
  ok(L('splitLine')(su) === 'Nothing new on 5 Dec and 7 Dec' && L('splitLine')(mk({ onlyNew: false })) === '3 rolls, one per recording date', 'one roll left: only what was left out; not asked: as before');
  ok(L('shortDay')('2026-11-29') === '29 Nov' && L('shortDay')('2026-12-01') === '1 Dec' && L('shortDay')('x') === 'x', 'short dates');
  // The bytes: only what is rolled, none for the date left out.
  ok(L('selectionBytes')(su) === L('selectionBytes')(Object.assign({}, su, { ticked: ['2026-12-06'] })), 'the size under the button is that of the dates that make a roll');
  // Nothing dropped: the same object, so nothing else moves.
  const plain = ssetup();
  ok(L('effective')(plain) === plain, 'nothing left out: the setup itself');
  const B = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'bindings.js'), 'utf8');
  ok(/effective\(su\)\.ticked\.flatMap/.test(B) && /effective\(su\)\.ticked\.length < su\.allDays\.length/.test(B), 'the skip keys and the PARTIAL days follow the dates that make a roll');
}

console.log('\nG3, G4: the setup holds the date and the number that are copied, and a number set by hand stays with its date');
{
  // A project with 16 Dec Day01, 18 Dec Day02, 19 Dec Day03; the card holds 19, 21 and 22 Dec.
  const PST = { exists: true, path: '/Volumes/RAID/Projects/NIGHT_MARKET', days: { '2026-12-16': 1, '2026-12-18': 2, '2026-12-19': 3 }, byLetter: { S: 2 }, cameras: {} };
  const D = (day, n) => ({ day, files: n, bytes: 100 * n, mediaFiles: n, side: { files: 0, bytes: 0 } });
  const CD = { days: [D('2026-12-19', 2), D('2026-12-21', 2), D('2026-12-22', 2)], nonMedia: { files: 0, bytes: 0 }, shared: { files: 0, bytes: 0 }, total: { files: 6, bytes: 600 }, latestDay: '2026-12-22', oldestDay: '2026-12-19' };
  const mk = (o) => L('workOut')(Object.assign({ card: SND, projectName: 'NIGHT_MARKET', projectExists: true, days: CD, allDays: CD.days, state: PST, onlyNew: false, check: null,
    projectMode: 'existing', today: '2026-12-24' }, byHand(Object.assign({ allDays: CD.days, ticked: ['2026-12-21'] }, o || {}))));
  const ticks = (su, list) => L('setTicks')(su, list);
  const plan = (su) => L('rollsOf')(su).map(r => r.day.slice(8) + ':Day' + r.dayNo).join(' ');
  const step = (su, n) => L('setDay')(su, su.fileUnder, su.dayNo + n);   // the stepper (bindings.js)
  // 1. 21 Dec alone, stepped to Day06; tick 22; untick 21; tick 21 again.
  let su = mk(); step(su, 2);
  ok(su.dayNo === 6, 'the stepper: 21 Dec is Day06');
  ticks(su, ['2026-12-21', '2026-12-22']);
  ok(plan(su) === '21:Day6 22:Day7', 'tick 22: 21 Dec Day06, 22 Dec Day07 (' + plan(su) + ')');
  ticks(su, ['2026-12-22']);
  ok(plan(su) === '22:Day4' && su.dayTouched === false, 'untick 21: 22 Dec is Day04, not the number of the other date (' + plan(su) + ')');
  ticks(su, ['2026-12-21', '2026-12-22']);
  ok(plan(su) === '21:Day6 22:Day7' && !L('rollsOf')(su).some(r => r.dayConflict), 'tick 21 again: Day06 and Day07, no conflict (' + plan(su) + ')');
  // 2. 21 Dec alone, stepped; only 22 ticked instead; both ticked.
  su = mk(); step(su, 2);
  ticks(su, ['2026-12-22']);
  ok(su.fileUnder === '2026-12-22' && su.dayNo === 4 && su.dayTouched === false, '22 Dec instead of 21: its own automatic Day04');
  ticks(su, ['2026-12-21', '2026-12-22']);
  ok(plan(su) === '21:Day6 22:Day7', 'both: 21 Dec keeps Day06, 22 Dec follows with Day07, the number did not change owner (' + plan(su) + ')');
  // 3. "Copy only what is new" on, 21 Dec alone, stepped; the box off.
  const keys = { '2026-12-19': ['a|1|1', 'b|1|1'] };
  su = mk({ check: { skipKeysByDay: keys }, onlyNew: true }); step(su, 2);
  L('setOnlyNew')(su, false);
  ok(su.dayNo === 6 && su.fileUnder === '2026-12-21' && su.dayTouched === true, 'the box off: 21 Dec is still Day06');
  L('setOnlyNew')(su, true);
  ok(su.dayNo === 6, 'and on again');
  // 4. 21 Dec alone, stepped; another project without days picked; tick 19 Dec.
  su = mk(); step(su, 2);
  const NEW = { exists: false, days: {}, byLetter: {}, cameras: {} };
  su.state = NEW; L('dropNumbers')(su); L('workOut')(su);
  ok(su.dayNo === 1 && su.dayTouched === false, 'a project picked: the proposal\'s Day01, and dayTouched says it is not by hand');
  ticks(su, ['2026-12-19', '2026-12-21']);
  ok(plan(su) === '19:Day1 21:Day2', 'tick 19 Dec: Day01 and Day02, as at f5f01a6 (' + plan(su) + ')');
  // G3: 19 and 22 Dec offloaded before, 21 Dec new. Tick 22, untick 21, tick 21 again, Copy only what is new.
  const old2 = { '2026-12-19': ['a|1|1', 'b|1|1'], '2026-12-22': ['c|1|1', 'd|1|1'] };
  const PST3 = Object.assign({}, PST, { days: Object.assign({}, PST.days, { '2026-12-22': 5 }) });
  su = mk({ state: PST3, check: { skipKeysByDay: old2 }, ticked: ['2026-12-21'], fileUnder: '2026-12-21', dayNo: 4 });
  ticks(su, ['2026-12-21', '2026-12-22']); ticks(su, ['2026-12-22']); ticks(su, ['2026-12-21', '2026-12-22']);
  L('setOnlyNew')(su, true);
  const shows = (su) => {
    const p = L('rollPayloads')(su, PREFS, { skipKeysByDay: su.check.skipKeysByDay });
    const rel = L('destPreview')(su, PREFS, new Date(2026, 11, 24, 12))[0].rel;
    const fromPayload = S.buildFolderSegments(p[0].payload.options.folderTemplate, p[0].payload.sources[0], new Date(2026, 11, 24, 12)).join('/');
    return { p, rel, fromPayload, shown: su.fileUnder + ' Day' + su.dayNo };
  };
  let sh = shows(su);
  ok(sh.p.length === 1 && sh.p[0].day === '2026-12-21' && su.fileUnder === '2026-12-21' && su.dayNo === 4, 'only 21 Dec has anything new: the setup says 21 Dec Day04 (' + sh.shown + ')');
  ok(sh.rel === sh.fromPayload && /^20261221_Day04\/Sound_Media\/S003$/.test(sh.rel), 'the folder the screen shows is the folder copied to: ' + sh.rel + ' / ' + sh.fromPayload);
  ok(sh.p[0].payload.options.dayFilter.days.join() === '2026-12-21' && sh.p[0].payload.sources[0].shootDate === '20261221', 'and the request, and what the finish is told (r.day is the roll\'s own date)');
  // G3: 19 Dec (nothing new) and 21 Dec ticked, the one roll filed under today by hand.
  su = mk({ check: { skipKeysByDay: { '2026-12-19': ['a|1|1', 'b|1|1'] } }, onlyNew: true, ticked: ['2026-12-19', '2026-12-21'], fileUnder: '2026-12-21', dayNo: 4 });
  L('setDate')(su, '2026-12-24');
  ok(su.fileUnder === '2026-12-24', 'today picked by hand');
  ticks(su, ['2026-12-19', '2026-12-21']);
  ok(su.fileUnder === '2026-12-24', 'a date that is not on the card stays after the next change');
  sh = shows(su);
  ok(sh.p.length === 1 && sh.p[0].day === '2026-12-24' && sh.p[0].payload.sources[0].shootDate === '20261224' && sh.rel === sh.fromPayload && /^20261224_/.test(sh.rel), 'the screen says 24 Dec and it is copied to 24 Dec: ' + sh.rel);
  ok(sh.p[0].payload.options.dayFilter.days.join() === '2026-12-21', 'holding the media of 21 Dec, the only date with anything new');
  // A date of the card that does not make a roll is not kept.
  su = mk({ ticked: ['2026-12-21', '2026-12-22'], fileUnder: '2026-12-22' });
  ticks(su, ['2026-12-21']);
  ok(su.fileUnder === '2026-12-21', 'the Shooting Date follows the date that is left');
  // A camera card: the number is the date's it was set for (brief 6b, N4).
  const cam = () => mk({ card: CARD });
  su = cam(); step(su, 2);
  ticks(su, ['2026-12-19', '2026-12-21']);
  ok(su.dayNo === 6 && su.dayTouched === true && su.fileUnder === '2026-12-21', 'a camera card: the stepped Day06 stays when an earlier date is ticked');
  ticks(su, ['2026-12-21', '2026-12-22']);
  ok(su.fileUnder === '2026-12-22' && su.dayNo === 4 && su.dayTouched === false, 'a later date ticked is the Shooting Date, with its own number');
  ticks(su, ['2026-12-21']);
  ok(su.dayNo === 6, 'back on 21 Dec: Day06');
  // The date list: a number set by hand stays with its date.
  su = mk(); step(su, 2);
  L('setDate')(su, '2026-12-22');
  ok(su.fileUnder === '2026-12-22' && su.dayNo === 4 && su.hand.day.sound['2026-12-21'] === 6, 'another date picked: the hand-set Day06 stays with 21 Dec, 22 Dec gets the automatic one');
}

console.log('\nreview 9, 11, 13: eject on the result of several rolls, one file, the footer');
{
  const B = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'bindings.js'), 'utf8');
  const ej = (B.match(/bind\('#dn-eject'[\s\S]*?\n\}\);/) || [''])[0];
  ok(/const k = dn\.multi \? 'runFinish' : 'finish';/.test(ej) && /dn\[k\] = mergeFinish\(dn\[k\], /.test(ej), 'a manual Eject on the result of several rolls is written where that result reads it (runFinish)');
  const Sc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'screens.js'), 'utf8');
  ok(/fin = \(dn\.multi \? dn\.runFinish : dn\.finish\) \|\| \{\}/.test(Sc), 'and the result of several rolls draws runFinish');
  const g = (o) => Object.assign({ success: true, canceled: false, errors: 0, errorList: [], destPath: '/x', totalFiles: 5, totalBytes: 1000, skippedFiles: 1 }, o || {});
  ok(L('skippedLine')(1) === '1 file was already offloaded: not copied again, not checked for damage.' && L('skippedLine')(2) === '2 files were already offloaded: not copied again, not checked for damage.' && L('skippedLine')(14) === '14 files were already offloaded: not copied again, not checked for damage.', 'the line about files already offloaded: one file, several files');
  const su = ssetup(), rolls = L('rollPayloads')(su, PREFS, {});
  const run = L('summarizeRun')(rolls, { 0: [g()], 1: [g()], 2: [g()] }, su, PREFS);
  ok(run.lines.includes('3 files were already offloaded: not copied again, not checked for damage.'), 'several rolls: the total, in the same words');
  const run1 = L('summarizeRun')(rolls, { 0: [g()], 1: [g({ skippedFiles: 0 })], 2: [g({ skippedFiles: 0 })] }, su, PREFS);
  ok(run1.lines.includes('1 file was already offloaded: not copied again, not checked for damage.') && !run1.lines.some(l => /1 files/.test(l)), 'several rolls, one file: singular');
  ok(L('summarize')([g()], su, PREFS).lines.includes('1 file was already offloaded: not copied again, not checked for damage.'), 'one roll: singular');
  const css = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'popover.css'), 'utf8');
  const foot = (css.match(/#scr-setup \.actions\{[^}]*\}/) || [''])[0];
  ok(/margin-left:calc\(-1 \* var\(--edge\)\)/.test(foot) && /margin-right:calc\(-1 \* var\(--edge\)\)/.test(foot) && /padding-left:var\(--edge\)/.test(foot) && /padding-right:var\(--edge\)/.test(foot) && /--edge:\s*24px/.test(fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'theme.css'), 'utf8')) && /\.screen\{[^}]*padding:var\(--edge\)/.test(css), 'the setup\'s footer reaches the window\'s edges (the screen\'s padding, taken back and put in again)');
  // A rule with :not() counts for more than the one for the chosen date, so it has to leave that date out.
  const out = [...css.matchAll(/^(\.cal-grid button\.out[^{]*)\{[^}]*color:/gm)].map(m => m[1]);
  ok(out.length === 1 && out[0].includes(':not([aria-selected="true"])'), 'the calendar: a chosen date in a neighbouring month keeps the colour of a chosen date (7f, V5)');
  const lead = L('summarizeRun')(rolls, { 0: [g({ skippedFiles: 0 })], 1: [g({ skippedFiles: 0 })], 2: [g({ skippedFiles: 0 })] }, su, PREFS).lead;
  ok(/^3 rolls on 3 recording dates, /.test(lead), 'the lead counts recording dates: "' + lead + '"');
}

console.log('\nthe panel\'s markup and code');
{
  const js = ['state', 'logic', 'screens', 'bindings'].map(f => fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', f + '.js'), 'utf8')).join('\n');
  ok(!/<select\b/i.test(html), 'no native <select> (its menu would blur and hide the panel)');
  ok(!/\son[a-z]+="/i.test(html), 'no inline handlers in the markup');
  ok(!/innerHTML\s*=/.test(js), 'no innerHTML: card and drive names are set as text');
  ok(!/[–—]/.test(html + js), 'no en or em dash');
  const ids = [...js.matchAll(/(?:\$|setText|show)\('([a-z0-9-]+)'/g)].map(m => m[1]);
  const missing = [...new Set(ids)].filter(id => !html.includes('id="' + id + '"'));
  ok(missing.length === 0, 'every element the code names exists in popover.html' + (missing.length ? ': ' + missing.join(', ') : ''));
  const binds = [...js.matchAll(/bind\('(#[a-z0-9-]+)'/g)].map(m => m[1].slice(1));
  const missB = [...new Set(binds)].filter(id => !html.includes('id="' + id + '"'));
  ok(missB.length === 0, 'every bound control exists' + (missB.length ? ': ' + missB.join(', ') : ''));
  // The wiring of a card that goes (bindings.js is not run here, so read).
  const B = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'bindings.js'), 'utf8');
  const cg = (B.match(/function cardGone\(p\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(/afterCardGone\(\{ screen: P\.screen, back: P\.back, su: P\.su/.test(cg) && /r\.dropSetup\) \{ stopCountdown\(\); P\.su = null;/.test(cg)
     && /P\.back = r\.back;/.test(cg) && /showScreen\(r\.screen\)/.test(cg), 'card-gone applies afterCardGone: setup, Back and screen');
  ok(/API\.onCardGone\(cardGone\)/.test(B) && /API\.onPopoverShown\(/.test(B) && /API\.cardsRefresh\(\)/.test(B) && /goneCards\(/.test(B),
     'the panel re-checks the cards each time it opens');
  const pre = fs.readFileSync(path.join(ROOT, 'src', 'main', 'preload.js'), 'utf8');
  const calls = [...new Set([...js.matchAll(/API\.([a-zA-Z]+)\(/g)].map(m => m[1]))];
  const absent = calls.filter(c => !new RegExp('\\b' + c + ':').test(pre));
  ok(absent.length === 0, 'every call the panel makes is in the preload' + (absent.length ? ': ' + absent.join(', ') : ''));
}

console.log('\nthe damage check: the words of a result');
{
  const NAMES = ['empty', 'beginning', 'end', 'open', 'empty-sound'];
  const dm = (o) => Object.assign({ files: 12, checked: 12, whole: {}, start: {}, noend: {}, unknown: {}, unknownFiles: [], damaged: [], known: [], sameContent: [], readAgain: [], models: [], left: 0, skipped: false, failed: false }, o || {});
  const f = (path, what, card, copy) => ({ path, size: 1, mtime: 1, kind: path.split('.').pop(), what, card: card === undefined ? 'same' : card, copy: copy || 'Main' });
  const many = (n, x) => Array.from({ length: n }, (_, i) => f('DCIM/100_PANA/P10000' + String(i + 1).padStart(2, '0') + '.' + (x || 'RW2'), 'empty'));
  const g = (d, o) => Object.assign({ success: true, canceled: false, errors: 0, errorList: [], destPath: '/x', totalFiles: 12, totalBytes: 1000, skippedFiles: 0, damage: d }, o || {});
  const two = (d, o) => [g(d, o), g(d, o)], SIZE = Object.assign({}, PREFS, { verifyLevel: 'size' });
  const say = (R, prefs) => L('summarize')(R, setup(), prefs || PREFS);
  const HINT = 'Set this card aside. What to do next is in the report.', RAW = ' A damaged RAW photo can still look fine in the camera.';
  let s = say(two(dm({ damaged: [f('A/P1000001.RW2', 'empty'), f('A/P1000004.RW2', 'beginning'), f('A/P1000003.JPG', 'end')] })));
  ok(s.kind === 'damaged' && s.title === '3 files damaged' && s.lead === 'Do not format this card. These files may still be recovered from it. 2 copies verified, with the same damage.', 'three files: title and lead');
  ok(s.lines.join('|') === ['P1000001.RW2: empty file', 'P1000004.RW2: the beginning is missing', 'P1000003.JPG: the end is missing', HINT + RAW].join('|') && s.copies === '', 'their lines, the hint with the RAW sentence, and no word on when a card may be wiped');
  s = say([g(dm({ damaged: [f('A/P1.JPG', 'end')] }))]);
  ok(s.title === '1 file damaged' && s.lead === 'Do not format this card. This file may still be recovered from it. 1 copy verified, with the same damage.' && s.lines.join('|') === 'P1.JPG: the end is missing|' + HINT, 'one file, one copy, no RAW: singular');
  ok(say(two(dm({ damaged: many(2) })), SIZE).lead === 'Do not format this card. These files may still be recovered from it. 2 copies made, not verified.' && say([g(dm({ damaged: many(1) }))], SIZE).lead.endsWith(' 1 copy made, not verified.'), 'without verification: made, not verified');
  s = say(two(dm({ damaged: [f('P6.MDT', 'open'), f('C.MOV', 'open'), f('ZOOM0007.WAV', 'open'), f('ZOOM0008.WAV', 'empty-sound')] })));
  ok(s.lines.slice(0, 4).join('|') === 'P6.MDT: recording not finished. The camera may repair it.|C.MOV: recording not finished. The camera may repair it.|ZOOM0007.WAV: recording not finished. The recorder may repair it.|ZOOM0008.WAV: empty recording. The recorder may repair it.', 'not finished, and a recording without sound');
  s = say(two(dm({ damaged: many(6) }))); ok(s.lines.length === 7 && !s.lines.some(l => /more in/.test(l)), 'six files: six names');
  s = say(two(dm({ damaged: many(40) }))); ok(s.title === '40 files damaged' && s.lines[5].startsWith('P1000006.RW2') && s.lines[6] === '34 more in the report.' && s.lines.length === 8, 'forty: six names, then 34 more in the report');
  s = say(two(dm({ damaged: [f('100/P1.JPG', 'end'), f('101/P1.JPG', 'end'), f('101/P2.JPG', 'end')] })));
  ok(s.lines.slice(0, 3).join() === '100/P1.JPG: the end is missing,101/P1.JPG: the end is missing,P2.JPG: the end is missing', 'two files of one name: with their folders');

  const GONE = 'The card is not in, so it was not read again.', UNREAD = 'The card was not read again.', at = (card) => say(two(dm({ damaged: [f('A.JPG', 'end', card), f('B.JPG', 'end', card)] })));
  ok(at('gone').lines.filter(l => l === GONE).length === 1 && at('gone').kind === 'damaged' && ['skipped', 'unread'].every(c => at(c).lines.filter(l => l === UNREAD).length === 1) && ['', 'same'].every(c => !at(c).lines.some(l => /read again/.test(l))), 'why the card was not read again: once, under the files, still yellow');
  ok(at('gone').lines[2] === GONE && at('gone').lines[3] === HINT, 'and before what to do with the card');
  s = say(two(dm({ damaged: [f('A/P3.JPG', 'end', 'whole', 'Main')] })));
  ok(s.kind === 'failed' && s.title === 'Failed' && s.lead === 'Do not format this card.' && s.lines.join() === 'P3.JPG: the copy on Main is damaged, the file on the card is not. Offload the card again.', 'only the copy is damaged: Failed');
  const OTHER = 'P8.JPG: the card gave other data when it was read again. Tick its date and offload the card once more, best with another reader.';
  const err = (e) => ({ success: false, errors: 1, errorList: [].concat(e) }), un = { file: 'A/P8.JPG', phase: 'source', error: 'source read unstable', reread: 'other' };
  s = say(two(dm({ readAgain: ['A/P8.JPG'], damaged: [f('A/P8.JPG', 'end', 'other')] }), err(un)));
  ok(s.kind === 'failed' && s.lines.join() === OTHER && !s.namesDamage, 'the card gave other data: Failed, said once, and not counted as damaged');
  const line = (e) => say(two(null, err(Object.assign({ file: 'A/P4.RW2' }, e)))).lines.join();
  ok(line({ phase: 'source', reread: 'failed', error: 'EIO' }) === 'P4.RW2: the card could not read it a second time. The copy is there.', 'a second reading that failed');
  ok(line({ phase: 'copy', origin: 'source', error: 'EIO' }) === 'P4.RW2: the card could not read it.', 'a file the card could not deliver');
  ok([{ phase: 'copy', origin: 'source', stalled: true, error: 'silent' }, { phase: 'copy', origin: 'source', error: 'this file changed on the card while it was being copied (x).' }, { phase: 'copy', origin: 'destination', error: 'ENOSPC' }].every(e => line(e) === 'A/P4.RW2: ' + e.error), 'a card gone silent, a file changed under the copy, a drive: as the engine says it');
  s = say(two(dm({ damaged: many(8), whole: { RW2: 4 } }), err({ file: 'x', error: 'y' })));
  ok(s.kind === 'failed' && s.lead === 'Do not format this card.' && s.lines[0] === 'x: y' && s.lines[1] === 'P1000001.RW2: empty file' && s.lines[7] === '2 more in the report.' && s.lines.length === 8 && s.namesDamage, 'a failed roll keeps title and lead; damaged files are lines under the errors');

  const kf = (path, what) => ({ path, what, kind: 'RW2', roll: 'A001', dayFolder: 'd' });
  s = say(two(dm({ known: [kf('A/P2.RW2', 'empty')] }), { skippedFiles: 1 }));
  ok(s.kind === 'damaged' && s.title === '1 file damaged' && s.lead === 'Do not format this card. 1 file offloaded earlier is damaged and may still be recovered from it. ' + s.roll + ': 2 copies verified.' && s.lines[0] === 'P2.RW2: empty file (offloaded as A001)' && s.lines.includes('1 file was already offloaded: not copied again, not checked for damage.'), 'passed over with known damage: yellow, one file');
  ok(say(two({ off: true, known: [kf('A', 'empty'), kf('B', 'end'), kf('C', 'end')] })).lead === 'Do not format this card. 3 files offloaded earlier are damaged and may still be recovered from it. ' + s.roll + ': 2 copies verified.', 'three, also with the check switched off');
  s = say(two(dm({ known: [kf('A/P2.RW2', 'empty')], damaged: [f('A/P3.JPG', 'end')] })));
  ok(s.title === '2 files damaged' && /These files may still be recovered from it\. 2 copies verified, with the same damage\.$/.test(s.lead), 'both kinds: all counted, the lead of this run');

  const grey = (o) => say(two(dm(o))), G = (o) => grey(o).lines.join('|');
  ok(grey({ whole: { CR3: 500 } }).kind === 'verified' && G({ whole: { CR3: 500 } }) === '500 CR3 files: only checked for empty or cut short.' && G({ whole: { CR3: 1, 'MOV in ProRes RAW': 3 } }) === '3 MOV files in ProRes RAW: only checked for empty or cut short.|1 CR3 file: only checked for empty or cut short.', 'grey: kinds with the end test, green');
  ok(G({ start: { R3D: 12 } }) === 'This app cannot check R3D files for damage (12 files).' && G({ start: { R3D: 1 } }) === 'This app cannot check R3D files for damage (1 file).', 'grey: kinds without it');
  ok(G({ noend: { MXF: 3 } }) === '3 MXF files do not say where they end, so they were only checked for empty.' && G({ noend: { MXF: 1 } }) === '1 MXF file does not say where it ends, so it was only checked for empty.', 'grey: files that do not name their end');
  ok(G({ unknownFiles: ['S/00012.MTS'] }) === '00012.MTS does not begin like an MTS file. Look at it before you format.' && G({ unknownFiles: ['a.WAV'] }).includes('like a WAV file') && G({ unknown: { MTS: 5 }, unknownFiles: ['00012.MTS', 'b.MTS', 'c.MTS', 'd.MTS', 'e.MTS'] }) === '00012.MTS and 4 more do not begin like MTS files. Look at them before you format.', 'grey: an unknown beginning');
  ok(G({ sameContent: [['A/P10.RW2', 'A/P11.RW2']] }) === 'P10.RW2 and P11.RW2 hold the same content. Look at both.', 'grey: the same content twice');
  s = grey({ whole: { JPG: 900, RW2: 5 }, start: { R3D: 1 }, unknownFiles: ['a.MTS'], sameContent: [['x.JPG', 'y.JPG']] });
  ok(s.lines.length === 3 && /^a\.MTS/.test(s.lines[0]) && /^x\.JPG/.test(s.lines[1]) && s.kind === 'verified', 'three at most, those that name a file first');
  ok(G({ files: 512, left: 112, failed: true }) === 'The damage check did not finish: 112 of 512 files were not checked.' && G({ files: 512, left: 1, failed: true }) === 'The damage check did not finish: 1 of 512 files was not checked.' && grey({ files: 9, left: 9, failed: true }).kind === 'verified', 'broken off: said, green when nothing was found');
  ok(G({ files: 9, left: 5, skipped: true }) === 'The damage check was skipped.' && G({ files: 9, left: 0, skipped: true }) === '', 'skipped; not said when every file had its answer (only the card was not read again)');
  ok(G({ files: 4, left: 2, skipped: true, failed: true }) === 'The damage check did not finish: 2 of 4 files were not checked.', 'skipped after something went wrong: that it did not finish is said, not the skip');
  ok(G({ off: true }) === '', 'switched off: no line');

  // A field missing or of another kind never takes the result down.
  const odd = [undefined, null, 'x', 7, true, [], {}, { failed: true }, { damaged: 'x', known: 5, whole: 3, unknownFiles: {}, sameContent: [1, null, ['a']], readAgain: 'x', left: 'x', files: NaN }, { damaged: [null, 3], known: [null], whole: null }];
  ok(odd.every(d => { const a = say(two(d)), b = L('summarizeRun')([{ roll: 'A001', payload: {} }], { 0: two(d) }, setup(), PREFS); return a.kind === 'verified' && a.title === 'Verified' && b.kind === 'verified'; }) && say(two({ failed: true })).lines.join() === 'The damage check did not finish.', 'a missing or odd answer: the copies stay verified');
  ok(say(two(dm({ damaged: [{}, { path: 'a.JPG', what: 'constructor', card: 9 }] }))).title === '2 files damaged', 'an odd entry still counts');
  const v = say(two(dm({ damaged: many(1) }))), w = L('withMainVerdict')(v, { verified: false });
  ok(w.kind === 'damaged' && w.title === v.title && w.lead.endsWith(' 2 copies made, not verified.') && L('withMainVerdict')(v, { verified: true }) === v, 'main says not verified: the lead follows, the damage stays');
  const all = JSON.stringify([s, v, grey({ start: { R3D: 1 } })]); ok(!/all files are fine|could not be checked/i.test(all + fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', 'logic.js'), 'utf8')), 'never "all files are fine" or "could not be checked"');
  ok(NAMES.every(n => n in L('DAMAGE_WORDS')), 'every word of the contract has its line');

  console.log('\nthe damage check: several rolls');
  const su = ssetup(), rolls = L('rollPayloads')(su, PREFS, {}), run = (o, p, halt) => L('summarizeRun')(p ? L('rollPayloads')(su, p, {}) : rolls, o, su, p || PREFS, halt);
  const wav = [f('T/T1.WAV', 'open'), f('T/T2.WAV', 'end')];
  let m = run({ 0: two(dm()), 1: two(dm({ damaged: wav })), 2: two(dm()) });
  ok(m.kind === 'damaged' && m.title === '2 files damaged' && m.lead === 'Do not format this card. These files may still be recovered from it. 2 copies of each verified, with the same damage.', 'damage in the second roll: title and lead of the whole');
  ok(m.rows.map(r => r.state + '/' + r.kind).join() === 'Verified/verified,2 files damaged/damaged,Verified/verified' && m.lines.slice(0, 2).join('|') === 'S005: T1.WAV: recording not finished. The recorder may repair it.|S005: T2.WAV: the end is missing', 'the row of the roll, and its lines');
  ok(run({ 0: two(dm({ damaged: wav })), 1: two(dm()), 2: two(dm()) }, SIZE).lead.endsWith(' 2 copies of each made, not verified.') && run({ 0: two(dm({ known: [kf('a.WAV', 'end')] })), 1: two(dm()), 2: two(dm()) }).lead === 'Do not format this card. 1 file offloaded earlier is damaged and may still be recovered from it. New rolls: 2 copies of each verified.', 'without verification; known damage alone');
  m = run({ 0: two(dm({ damaged: wav })), 1: two(null, err({ file: 'x', error: 'y' })), 2: two(dm()) });
  ok(m.kind === 'failed' && m.title === 'Failed' && m.lead === 'Do not format this card.' && m.rows.map(r => r.kind).join() === 'damaged,failed,verified' && m.lines.includes('S004: T2.WAV: the end is missing') && m.lines.includes('S005: x: y'), 'one roll failed: the words of today, the damaged roll says so in the list');
  m = run({ 0: two(dm({ damaged: wav })) });
  ok(m.kind === 'cancelled' && m.title === 'Stopped' && m.rows[0].state === '2 files damaged' && m.lines.includes('S004: T2.WAV: the end is missing') && m.namesDamage, 'the others not started: Stopped, as today');
  m = run({ 0: two(dm({ whole: { WAV: 5 }, files: 5, left: 5, skipped: true })), 1: two(dm({ whole: { WAV: 7 }, files: 5, left: 5, skipped: true })), 2: two(dm({ files: 4, left: 2, failed: true })) });
  ok(m.kind === 'verified' && m.lines.join('|') === 'S004, S005: The damage check was skipped.|S006: The damage check did not finish: 2 of 4 files were not checked.|12 WAV files: only checked for empty or cut short.', 'one grey line per ending over all rolls; skipped and broken off by roll');
  m = run({ 0: two(dm({ damaged: many(5) })), 1: two(dm({ damaged: many(5) })), 2: two(dm()) });
  ok(m.title === '10 files damaged' && m.lines.filter(l => /empty file/.test(l)).length === 6 && m.lines.includes('4 more in the report.'), 'six names over all rolls');

  console.log('\nthe damage check: what follows');
  const dn = (s) => ({ summary: s, resume: null });
  ok(L('opensSetup')({ screen: 'done', done: dn(v) }) === false && L('opensSetup')({ screen: 'settings', back: 'done', shown: false, done: dn(v) }) === false && L('opensSetup')({ screen: 'done', done: dn(say(two(dm()))) }) === true, 'the next card is only listed while a result names a damaged file');
  ok(L('opensSetup')({ screen: 'done', done: dn(say(two(dm({ damaged: many(1) }), err({ file: 'x', error: 'y' })))) }) === false, 'one titled Failed too');
  const sp = (p) => L('startPayload')(setup(), Object.assign({}, PREFS, p), {}).options.offload.damageCheck;
  ok(sp({}) === true && sp({ damageCheck: true }) === true && sp({ damageCheck: false }) === false, 'the setting goes to the engine with the start; on when the key is missing');
  const B = (l) => L('damagedBeforeLines')(l).map(x => x.join('')).join('|');
  ok(B([{ project: 'SHOW', roll: 'A001', n: 3 }, { project: 'SHOW', roll: 'A002', n: 1 }]) === '3 files on this card were damaged when it was offloaded as A001 in SHOW. Do not format this card.|1 file on this card was damaged when it was offloaded as A002 in SHOW. Do not format this card.', 'the setup: one line per roll');
  ok(JSON.stringify(L('damageFolders')({ projectsRoot: '/Volumes/RAID', projectsRoot2: '', backupRoot: '/Volumes/B U/x' })) === '["/Volumes/RAID","/Volumes/B U/x","/Volumes/RAID","/Volumes/B U"]' && L('damageFolders')({ projectsRoot: '/Users/x/F' }).join() === '/Users/x/F', 'the folders an entry can be on, with their volumes');
  const F = ['/Volumes/RAID/P', '/Volumes/RAID'], read = (...a) => L('damageAllRead')(...a);
  ok(read(F, [{ ok: true, isMount: false }, { ok: true, isMount: true }], null) && !read(F, [{ ok: true }, { ok: true, isMount: false }], null) && !read(F, [{ ok: false }, { ok: true }], null) && !read(F, null, null), 'all there; a folder left behind is no drive, and no answer is none');
  ok(L('damagedOfThem')(3) === '3 of them are damaged. Do not format this card.' && L('damagedOfThem')(1) === '1 of them is damaged. Do not format this card.' && L('damagedOfThem')(undefined) === '', 'and under the date');
  const again = {}, cg = (b, t) => L('checkGauge')({ phase: 'check-card', copiedFiles: 1, totalFiles: 1, bytes: b, totalBytes: 100e6 }, again, t);
  ok(cg(0, 1000).left === 0 && cg(20e6, 2000).left === 4 && cg(20e6, 2000).word === 'Reading the card again' && cg(20e6, 2000).files === '1 of 1', 'the card read again: the time left by bytes');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
