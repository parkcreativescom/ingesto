#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The panel's real handlers (src/renderer/popover/bindings.js), run in a vm
// over stand-ins for the DOM and for window.ingesto (scripts/lib/panel-page.js):
// a card arrives, the operator clicks dates, steps a Shooting Day, picks a
// date, turns "Copy only what is new" on and off, presses Offload, Stop and
// Resume; the test reads what the page shows and what it sends to main.
//
//   node scripts/test-panel-page.js
//
'use strict';
const PP = require('./lib/panel-page');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

const SND = { name: 'SND', label: 'SND', path: '/Volumes/SND', fsType: 'sdcard', camera: { brand: 'ZOOM', model: 'F6', audio: true } };
const CAM = { name: 'CAM', label: 'CAM', path: '/Volumes/CAM', fsType: 'sdcard', camera: { brand: 'Sony', model: 'FX3' } };
const D = (day, n) => ({ day, files: n, bytes: 100 * n, mediaFiles: n, side: { files: 0, bytes: 0 } });
const CARD_DAYS = { days: [D('2026-12-19', 2), D('2026-12-21', 2), D('2026-12-22', 2)], nonMedia: { files: 0, bytes: 0 }, shared: { files: 0, bytes: 0 },
  total: { files: 6, bytes: 600 }, latestDay: '2026-12-22', oldestDay: '2026-12-19', print: 'print-A' };
const PROJECT = { exists: true, path: '/Volumes/RAID/Projects/NIGHT_MARKET', backupPath: '/Volumes/BACKUP/Projects/NIGHT_MARKET', days: { '2026-12-16': 1, '2026-12-18': 2, '2026-12-19': 3 }, byLetter: { S: 2 }, cameras: {} };
const OK_RESULT = (o) => Object.assign({ success: true, canceled: false, errors: 0, errorList: [], destPath: '/Volumes/RAID/Projects/NIGHT_MARKET/x', totalFiles: 2, totalBytes: 200, skippedFiles: 0, relFolder: 'x' }, o || {});
const prefsAnswer = (o) => async () => Object.assign({ projectsRoot: '/Volumes/RAID/Projects', backupRoot: '/Volumes/BACKUP/Projects', verifyLevel: 'verify', rolloverHour: 4, role: 'DIT',
  operator: '', operatorDefault: 'bp', autoOpen: true, lastProject: 'NIGHT_MARKET', cameraTemplate: '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}', soundTemplate: '{shootdate}_Day{day}/Sound_Media/{roll}' }, o || {});

// A page with a sound card in its setup, over a project of three days.
async function withSetup(over) {
  const o = over || {};
  const page = await PP.load({ api: Object.assign({
    offloadPrefsLoad: prefsAnswer(),
    projectsList: async () => [{ name: 'NIGHT_MARKET' }],
    projectState: async (name) => (name === 'OTHER_NEW' ? { exists: false, days: {}, byLetter: {}, cameras: {} } : (o.project || PROJECT)),
    projectCardCheck: async () => o.check || { perDay: {}, skipKeysByDay: {}, totalIngested: 0 },
    cardFacts: async () => ({ bytes: 600, files: 6 }),
    cardDays: async () => CARD_DAYS,
    checkPaths: async (l) => l.map(() => ({ ok: true })),
    checkRollCollision: async () => null,
    diskFree: async () => ({ free: 1e15 }),
  }, o.api || {}) });
  page.events.onCardInserted(o.card || SND);
  await page.settle(250);
  return page;
}
const su = (page) => page.get('P').su;
const dayClick = (page, day) => page.fire('#su-days', 'click', { target: { closest: () => ({ querySelector: () => ({ dataset: { day }, disabled: false }) }) } });
const step = (page, what, d) => { Object.assign(page.sel('.step').dataset, { step: what, d: String(d) }); page.fire('.step', 'click'); };
const plan = (page) => page.get('rollsOf')(su(page)).map(r => r.day.slice(8) + ':Day' + r.dayNo).join(' ');
const pickDate = (page, label) => {
  page.fire('#su-date-btn', 'click');
  const list = page.el('su-date-list');
  const li = list.children.slice().reverse().find(c => c.children[0] && c.children[0].textContent === label);
  li.listeners.click[0]({ stopPropagation() {} });
};

(async () => {
  console.log('\nthe setup of a sound card, through the real handlers');
  {
    const page = await withSetup({ check: { perDay: { '2026-12-19': { media: 2, ingested: 2 } }, skipKeysByDay: { '2026-12-19': ['a|1|1', 'b|1|1'] }, totalIngested: 2 } });
    const s = su(page);
    ok(page.get('P').screen === 'setup' && s.media === 'sound' && s.ticked.join() === '2026-12-21,2026-12-22', 'the card arrives: a sound setup, 19 Dec unticked (offloaded before)');
    // G4.1: 21 Dec alone, stepped to Day06; tick 22; untick 21; tick 21 again.
    ok(plan(page) === '21:Day4 22:Day5', 'both new dates: Day04 and Day05 (' + plan(page) + ')');
    dayClick(page, '2026-12-22');
    step(page, 'day', 1); step(page, 'day', 1);
    ok(s.dayNo === 6 && s.dayTouched === true && plan(page) === '21:Day6', '21 Dec alone, stepped to Day06');
    dayClick(page, '2026-12-22');
    ok(plan(page) === '21:Day6 22:Day7', 'tick 22: Day06 and Day07 (' + plan(page) + ')');
    dayClick(page, '2026-12-21');
    ok(plan(page) === '22:Day4' && s.dayTouched === false, 'untick 21: 22 Dec is Day04 (' + plan(page) + ')');
    dayClick(page, '2026-12-21');
    ok(plan(page) === '21:Day6 22:Day7' && !page.get('rollsOf')(s).some(r => r.dayConflict), 'tick 21 again: Day06 and Day07, no conflict (' + plan(page) + ')');
  }
  {
    const page = await withSetup();
    const s = su(page);
    dayClick(page, '2026-12-19'); dayClick(page, '2026-12-22');   // 21 Dec alone
    step(page, 'day', 1); step(page, 'day', 1);
    ok(plan(page) === '21:Day6', '21 Dec alone, stepped: Day06 (' + plan(page) + ')');
    // Only 22 ticked instead of 21, then both.
    dayClick(page, '2026-12-22'); dayClick(page, '2026-12-21');
    ok(s.fileUnder === '2026-12-22' && s.dayNo === 4 && s.dayTouched === false, 'only 22 Dec instead: its own Day04 (' + plan(page) + ')');
    dayClick(page, '2026-12-21');
    ok(plan(page) === '21:Day6 22:Day7', 'both ticked: 21 Dec Day06, 22 Dec Day07, the number did not change owner (' + plan(page) + ')');
  }
  {
    // G4.3: Copy only what is new on, 21 Dec alone, stepped; the box off.
    const page = await withSetup({ check: { perDay: { '2026-12-19': { media: 2, ingested: 2 } }, skipKeysByDay: { '2026-12-19': ['a|1|1', 'b|1|1'] }, totalIngested: 2 } });
    const s = su(page);
    dayClick(page, '2026-12-22');
    page.fire('#su-only-new', 'change', { checked: true });
    step(page, 'day', 1); step(page, 'day', 1);
    page.fire('#su-only-new', 'change', { checked: false });
    ok(s.dayNo === 6 && s.fileUnder === '2026-12-21' && s.onlyNew === false, 'the box off: 21 Dec is still Day06');
    page.fire('#su-only-new', 'change', { checked: true });
    ok(s.dayNo === 6, 'and on again');
  }
  {
    // G4.4: another project without days picked, then tick 19 Dec.
    const page = await withSetup();
    const s = su(page);
    dayClick(page, '2026-12-19'); dayClick(page, '2026-12-22');
    step(page, 'day', 1); step(page, 'day', 1);
    s.projectName = 'OTHER_NEW'; s.projectMode = 'existing';
    page.fire('#su-project-list', 'click');   // nothing: the project is read through its own handler below
    await page.get('loadProject')(true);
    ok(s.dayNo === 1 && s.dayTouched === false && Object.keys(s.dayFor).length === 0, 'another project picked: the proposal\'s Day01, and dayTouched is cleared with it');
    dayClick(page, '2026-12-19');
    ok(plan(page) === '19:Day1 21:Day2', 'tick 19 Dec: Day01 and Day02 (' + plan(page) + ')');
  }

  console.log('\nG3: what the screen shows is what is copied');
  {
    const check = { perDay: { '2026-12-19': { media: 2, ingested: 2 }, '2026-12-22': { media: 2, ingested: 2 } },
      skipKeysByDay: { '2026-12-19': ['a|1|1', 'b|1|1'], '2026-12-22': ['c|1|1', 'd|1|1'] }, totalIngested: 4 };
    const project = Object.assign({}, PROJECT, { days: Object.assign({}, PROJECT.days, { '2026-12-22': 5 }) });
    const started = [], finished = [];
    const page = await withSetup({ check, project, api: {
      startCopy: async (p) => { started.push(p); return [OK_RESULT(), OK_RESULT()]; },
      offloadFinish: async (p) => { finished.push(p); return { verified: true, reports: {}, errors: [], notes: [] }; },
    } });
    const s = su(page);
    ok(s.ticked.join() === '2026-12-21', 'proposal: 21 Dec only');
    dayClick(page, '2026-12-22'); dayClick(page, '2026-12-21'); dayClick(page, '2026-12-21');
    page.fire('#su-only-new', 'change', { checked: true });
    ok(s.fileUnder === '2026-12-21' && s.dayNo === 4, 'tick 22, untick 21, tick 21, Copy only what is new: the setup says 21 Dec Day04 (' + s.fileUnder + ' Day' + s.dayNo + ')');
    const preview = page.get('destPreview')(s, page.get('P').prefs, new Date(2026, 11, 24, 12))[0].rel;
    ok(/^20261221_Day04\/Sound_Media\/S003$/.test(preview), 'and the folder it shows: ' + preview);
    page.fire('#su-go', 'click');
    await page.settle(200);
    ok(started.length === 1, 'one roll is started (' + started.length + ')');
    const p = started[0];
    ok(p.sources[0].shootDate === '20261221' && p.sources[0].dayNo === 4 && p.options.dayFilter.days.join() === '2026-12-21', 'its request: 21 Dec, Day04, the media of 21 Dec');
    ok(finished.length === 1 && finished[0].shootDate === '2026-12-21' && finished[0].dayNo === 4 && finished[0].roll === 'S003', 'and the report is told the same: 21 Dec, Day04, S003 (' + (finished[0] && finished[0].shootDate) + ')');
  }
  {
    // 19 Dec nothing new, 21 Dec new, the one roll filed under today by hand.
    const check = { perDay: { '2026-12-19': { media: 2, ingested: 2 } }, skipKeysByDay: { '2026-12-19': ['a|1|1', 'b|1|1'] }, totalIngested: 2 };
    const started = [], finished = [];
    const page = await withSetup({ check, api: {
      startCopy: async (p) => { started.push(p); return [OK_RESULT(), OK_RESULT()]; },
      offloadFinish: async (p) => { finished.push(p); return { verified: true, reports: {}, errors: [], notes: [] }; },
    } });
    const s = su(page);
    const today = page.get('today')();
    dayClick(page, '2026-12-22');   // 21 Dec alone
    dayClick(page, '2026-12-19');   // and 19 Dec, which has nothing new
    page.fire('#su-only-new', 'change', { checked: true });
    pickDate(page, page.get('OffloadShared').displayDay(today));
    ok(s.fileUnder === today, 'today picked by hand: ' + s.fileUnder);
    page.fire('#su-only-new', 'change', { checked: false }); page.fire('#su-only-new', 'change', { checked: true });
    ok(s.fileUnder === today, 'it survives the box off and on');
    page.fire('#su-go', 'click');
    await page.settle(200);
    const p = started[0];
    ok(p && p.sources[0].shootDate === today.replace(/-/g, '') && p.options.dayFilter.days.join() === '2026-12-21', 'the screen says today and it is copied to today, holding the media of 21 Dec');
    ok(finished[0] && finished[0].shootDate === today, 'and the report says today');
  }

  console.log('\nG1: the panel is held open for the whole offload');
  {
    const seen = [];
    let n = 0;
    const page = await withSetup({ api: {
      startCopy: async () => { seen.push('start' + n++ + ':' + page.calledWith('popoverRun').map(c => c.args[0]).join(',')); return [OK_RESULT(), OK_RESULT()]; },
      offloadFinish: async () => ({ verified: true, reports: {}, errors: [], notes: [] }),
      offloadFinishRun: async () => ({ notified: true }),
    } });
    page.fire('#su-go', 'click');
    await page.settle(300);
    const runs = page.calledWith('popoverRun').map(c => c.args[0]);
    ok(runs[0] === true && runs[runs.length - 1] === false && runs.filter(x => x === true).length === 1, 'popoverRun(true) at the start, popoverRun(false) at the end, once: ' + runs.join(','));
    ok(seen.length === 3 && seen.every(x => /^start\d:true$/.test(x)), 'the flag was on while each roll was started (' + seen.join(' ') + ')');
    ok(!page.calledWith('popoverHold').some(c => c.args[0] === true), 'and the hold of a menu or dialog is not used for it');
  }

  console.log('\nG2: after a Resume, the stop question is the ordinary one');
  {
    let call = 0, release;
    const gate = new Promise(r => { release = r; });
    let cardDaysCalls = 0;
    const page = await withSetup({ api: {
      startCopy: async () => {
        call++;
        if (call === 1) return [OK_RESULT(), OK_RESULT()];
        if (call === 2) return [OK_RESULT({ success: false, canceled: true, resumable: true, relFolder: '20261221_Day04/Sound_Media/S003' }), OK_RESULT({ success: false, canceled: true, resumable: true, relFolder: '20261221_Day04/Sound_Media/S003' })];
        return [OK_RESULT(), OK_RESULT()];
      },
      offloadFinish: async () => ({ verified: true, reports: {}, errors: [], notes: [] }),
      offloadFinishRun: async () => ({ notified: true }),
      cardDays: async () => { cardDaysCalls++; if (cardDaysCalls >= 3) await gate; return CARD_DAYS; },
    } });
    page.fire('#su-go', 'click');
    await page.settle(400);
    const P = page.get('P');
    ok(P.screen === 'done' && P.done.resume && P.done.resume.payload, 'S003 done, S004 stopped: the result offers Resume');
    page.sel('#dn-resume').listeners.click.forEach(f => f());
    await page.settle(50);
    ok(P.screen === 'running' && page.el('rn-phase').textContent === 'Checking the card', 'Resume: "Checking the card" is up');
    page.fire('#rn-cancel', 'click');
    const t = page.el('rn-stop-text').textContent;
    ok(!/has finished/.test(t) && /S004 stays unfinished and can be resumed/.test(t), 'the stop question names S004 as unfinished: "' + t + '"');
    release(); await page.settle(300);
  }

  console.log('\nG8, G9: main\'s word on one roll, the gauge between rolls');
  {
    const page = await withSetup({ api: {
      startCopy: async () => [OK_RESULT(), OK_RESULT()],
      offloadFinish: async () => ({ verified: false, reports: {}, errors: [], notes: [] }),
    } });
    dayClick(page, '2026-12-19'); dayClick(page, '2026-12-22');   // 21 Dec alone: one roll
    page.fire('#su-go', 'click');
    await page.settle(250);
    const P = page.get('P');
    ok(P.screen === 'done' && !P.done.multi, 'one roll done');
    ok(P.done.summary.kind === 'copied' && page.el('dn-verdict').textContent === 'Copied, not verified', 'the panel said verified, main said not: the result says Copied, not verified (' + page.el('dn-verdict').textContent + ')');
  }
  {
    const page = await withSetup({ api: { startCopy: async () => [OK_RESULT(), OK_RESULT()], offloadFinish: async () => ({ verified: true, reports: {}, errors: [], notes: [] }), offloadFinishRun: async () => ({}) } });
    const P = page.get('P');
    page.fire('#su-go', 'click');
    await page.settle(200);
    // The gauge of the roll before is gone when the next starts: four values "-", a line kept for the file.
    P.run = { rolls: page.get('rollPayloads')(P.su, P.prefs, {}), i: 1, plan: { destinations: 2, verifies: true }, state: {}, reporting: false, checking: false };
    page.get('renderRunning')({ phase: 'verify', pass: 'dest', destIndex: 0, totalFiles: 4, remainingFiles: 0, copiedFiles: 4, copiedBytes: 100, totalBytes: 100, progress: 1, speed: 3e8, eta: 2, errors: 0, currentFile: 'a/b.WAV' });
    ok(page.el('rn-bytes').textContent !== '-' && page.el('rn-speed').textContent === '300 MB/s', 'a copy event fills the values');
    P.run.checking = true;
    page.get('renderRunning')(null);
    ok(['rn-bytes', 'rn-files', 'rn-speed', 'rn-eta'].every(id => page.el(id).textContent === '-') && page.el('rn-file').textContent === '', 'between two rolls the four values read "-"');
    ok(page.el('rn-speed').textContent === page.get('fmtRate')(0) && page.el('rn-eta').textContent === page.get('fmtLeft')(0), 'the same "-" that fmtRate and fmtLeft give for nothing');
    const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'renderer', 'popover', 'popover.css'), 'utf8');
    ok(/#scr-running \.val\{[^}]*min-height:2lh/.test(css) && ['rn-bytes', 'rn-files', 'rn-speed', 'rn-eta'].every(id => new RegExp('id="' + id + '" class="val"').test(require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'renderer', 'popover.html'), 'utf8'))), 'J6: the four values of the running screen have the room of two lines (min-height:2lh on #scr-running .val)');
    ok(/#rn-file\{[^}]*min-height:1\.5em/.test(css) && /\.path\{[^}]*line-height:1\.5/.test(css), 'and the file line has the room of one line (a rule of popover.css, as tall as .path\'s line)');
  }


  console.log('\nJ2: Camera and Sound go through settleSetup');
  {
    // 19 and 22 Dec offloaded before; a camera card, 21 and 22 ticked, Shooting Date 22 Dec, Copy only what is new, then Sound.
    const check = { perDay: { '2026-12-19': { media: 2, ingested: 2 }, '2026-12-22': { media: 2, ingested: 2 } },
      skipKeysByDay: { '2026-12-19': ['a|1|1', 'b|1|1'], '2026-12-22': ['c|1|1', 'd|1|1'] }, totalIngested: 4 };
    const project = Object.assign({}, PROJECT, { days: Object.assign({}, PROJECT.days, { '2026-12-22': 5 }) });
    const page = await withSetup({ card: CAM, check, project });
    const s = su(page);
    ok(s.media === 'camera' && s.ticked.join() === '2026-12-21', 'a camera card, 21 Dec new');
    dayClick(page, '2026-12-22');
    page.fire('#su-only-new', 'change', { checked: true });
    pickDate(page, page.get('OffloadShared').displayDay('2026-12-22'));
    ok(s.fileUnder === '2026-12-22' && s.ticked.join() === '2026-12-21,2026-12-22', '21 and 22 ticked, Shooting Date 22 Dec');
    page.sel('.seg-btn').dataset.media = 'sound'; page.fire('.seg-btn', 'click');
    ok(s.media === 'sound' && s.fileUnder === '2026-12-21' && s.dayNo === 4 && plan(page) === '21:Day4', 'then Sound: one roll, 21 Dec, Day04 (' + s.fileUnder + ' Day' + s.dayNo + ', ' + plan(page) + ')');
  }
  {
    // A number set by hand on one sound roll survives Camera, a second date ticked in between, and Sound.
    const page = await withSetup();
    const s = su(page);
    dayClick(page, '2026-12-19'); dayClick(page, '2026-12-22');
    step(page, 'day', 1); step(page, 'day', 1);
    ok(plan(page) === '21:Day6', 'one sound roll, Day06 by hand');
    const seg = (m) => { page.sel('.seg-btn').dataset.media = m; page.fire('.seg-btn', 'click'); };
    seg('camera'); dayClick(page, '2026-12-22'); dayClick(page, '2026-12-22');
    seg('sound');
    ok(s.media === 'sound' && s.dayNo === 6 && plan(page) === '21:Day6', 'Camera, a date ticked and unticked, Sound: Day06 is still there (' + plan(page) + ')');
    seg('camera'); dayClick(page, '2026-12-22'); seg('sound');
    dayClick(page, '2026-12-22');
    ok(plan(page) === '21:Day6', 'and with the second date ticked while on Camera, then unticked on Sound (' + plan(page) + ')');
  }

  console.log('\nJ3: a Shooting Date picked by hand stays when the project is read again');
  {
    // The app's today (the rollover hour applies), not the calendar date.
    // A sound card with one new date, today picked, Settings and Back.
    const check = { perDay: { '2026-12-19': { media: 2, ingested: 2 }, '2026-12-22': { media: 2, ingested: 2 } }, skipKeysByDay: {}, totalIngested: 4 };
    let page = await withSetup({ check });
    const T = page.get('today')(), lbl = (pg) => pg.get('OffloadShared').displayDay(T);
    let s = su(page);
    ok(s.ticked.join() === '2026-12-21' && s.fileUnder === '2026-12-21', 'a sound card, one new date: 21 Dec');
    pickDate(page, lbl(page));
    ok(s.fileUnder === T && s.datePicked === true, 'today picked: the flag is set');
    await page.get('loadProject')(false);
    ok(s.fileUnder === T && s.datePicked === true, 'the project read again (Settings and Back): today stays');
    // A name typed on a sound card (new project): the same.
    s.projectMode = 'new'; s.newClient = 'ACME'; page.get('newNameChanged')(); await page.settle(500);
    ok(s.fileUnder === T, 'a name typed on a sound card: today stays (' + s.fileUnder + ')');
    // A project picked takes the proposal's date, and the flag is gone.
    await page.get('loadProject')(true);
    ok(s.fileUnder === '2026-12-21' && s.datePicked === false, 'a project picked: the proposal\'s 21 Dec, no longer a picked date (' + s.fileUnder + ')');
    // A picked date that is a ticked date of the card stays; once its tick is gone it does not.
    page = await withSetup({ check: { perDay: {}, skipKeysByDay: {}, totalIngested: 0 } });
    s = su(page);
    pickDate(page, page.get('OffloadShared').displayDay('2026-12-21'));
    ok(s.fileUnder === '2026-12-21' && s.datePicked === true && s.ticked.length === 3, 'sound, three new dates: 21 Dec picked');
    await page.get('loadProject')(false);
    ok(s.fileUnder === '2026-12-21' && s.datePicked === true, 'read again: 21 Dec stays, it is a ticked date');
    dayClick(page, '2026-12-21');
    ok(s.fileUnder === '2026-12-22' && s.datePicked === false, 'its tick gone: the last date that makes a roll, and no longer a picked one (' + s.fileUnder + ')');
    s.datePicked = true; s.fileUnder = '2026-12-21';
    await page.get('loadProject')(false);
    ok(s.fileUnder === '2026-12-22' && s.datePicked === false, 'a picked date whose tick is gone does not stay after the project is read again (' + s.fileUnder + ')');
    // A camera card and a new project, today picked, then the client's name typed.
    page = await withSetup({ card: CAM });
    s = su(page);
    ok(s.media === 'camera' && s.fileUnder === '2026-12-22', 'a camera card: the latest date');
    s.projectMode = 'new';
    pickDate(page, lbl(page));
    s.newClient = 'ACME'; page.get('newNameChanged')(); await page.settle(500);
    ok(s.fileUnder === T && s.datePicked === true, 'a name typed: today stays (' + s.fileUnder + ')');
    await page.get('loadProject')(true);
    ok(s.fileUnder === '2026-12-22' && s.datePicked === false, 'a project picked: the card\'s latest date, flag gone');
    // A tick on a camera card does what it did: the Shooting Date follows when it is not ticked.
    dayClick(page, '2026-12-21');
    ok(s.fileUnder === '2026-12-22', 'a tick on a camera card: unchanged behaviour (' + s.fileUnder + ')');
    // forgetDates clears the flag.
    s.datePicked = true; page.get('forgetDates')(s);
    ok(s.datePicked === false && s.fileUnder === '', 'forgetDates clears the flag');
  }

  console.log('\nJ4: loadProject changes the answers inside settleSetup');
  {
    // 19 Dec (nothing new) and 21 Dec ticked, Copy only what is new, the one roll stepped to Day06;
    // the project is read again where nothing was offloaded yet.
    const check = { perDay: { '2026-12-19': { media: 2, ingested: 2 } }, skipKeysByDay: { '2026-12-19': ['a|1|1', 'b|1|1'] }, totalIngested: 2 };
    let now = check;
    const page = await withSetup({ api: { projectCardCheck: async () => now } });
    const s = su(page);
    dayClick(page, '2026-12-22'); dayClick(page, '2026-12-19');
    page.fire('#su-only-new', 'change', { checked: true });
    step(page, 'day', 1); step(page, 'day', 1);
    ok(s.ticked.join() === '2026-12-19,2026-12-21' && plan(page) === '21:Day6', '19 Dec and 21 Dec ticked, one roll, Day06 (' + plan(page) + ')');
    now = { perDay: {}, skipKeysByDay: {}, totalIngested: 0 };
    await page.get('loadProject')(false);
    ok(plan(page) === '19:Day3 21:Day6', 'the project read again with nothing offloaded: 19 Dec Day03, 21 Dec Day06 (' + plan(page) + ')');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
