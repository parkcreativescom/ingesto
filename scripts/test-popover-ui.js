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
  const one = L('startPayload')(setup(), Object.assign({}, PREFS, { backupRoot: '' }), {});
  ok(one.destinations.length === 1, 'no backup set: one destination');
}

console.log('\na new project\'s folder name');
{
  const N = (d, c, t) => L('newProjectName')(d, c, t);
  ok(N('2026-03-21', 'Nike', 'Spring Spot') === '2026-03-21_NIKE_SPRING_SPOT', 'Date_CLIENT_PROJECT in capitals, spaces as underscores');
  ok(N('2026-03-21', '', 'Showreel') === '2026-03-21_SHOWREEL', 'no client: Date_PROJECT');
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
  ok(can.kind === 'cancelled' && can.lines.some(l => /resume/.test(l)), 'stopped: how to resume');
  const prt = L('summarize')([Object.assign({}, ok1, { partial: true })], su, PREFS);
  ok(prt.kind === 'verified' && prt.lines.some(l => /^PARTIAL/.test(l)), 'a partial roll says PARTIAL');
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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
