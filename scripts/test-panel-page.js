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

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

const { PP, SND, CAM, D, CARD_DAYS, PROJECT, OK_RESULT, prefsAnswer, withSetup, su, dayClick, step, plan, pickDate, seg, held, lines, opened, ANSWER, STOPPED, stoppable, one, row, pickProject, pickLast, REFUSED } = require('./lib/panel-card');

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
    ok(s.dayNo === 1 && s.dayTouched === false && Object.keys(s.hand.day.sound).length === 0, 'another project picked: the proposal\'s Day01, and dayTouched is cleared with it');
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
      startCopy: async () => { seen.push('start' + n++ + ':' + opened(page)); return [OK_RESULT(), OK_RESULT()]; },
      offloadFinish: async () => ({ verified: true, reports: {}, errors: [], notes: [] }),
      offloadFinishRun: async () => ({ notified: true }),
    } });
    const before = page.calls.length;   // the menu the project was picked from
    page.fire('#su-go', 'click');
    await page.settle(300);
    ok(opened(page) === 'SND,-', 'main is told its card at the start, and that nothing is open at the end, once: ' + opened(page));
    ok(seen.length === 3 && seen.every(x => /^start\d:SND$/.test(x)), 'the card was on the list while each roll was started (' + seen.join(' ') + ')');
    ok(!page.calls.slice(before).some(c => c.name === 'popoverHold' && c.args[0] === true), 'and the hold of a menu or dialog is not used for it');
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


  console.log('\nJ2: Camera and Sound');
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
    page.get('forgetDates')(s);
    ok(s.ticked.length === 0 && s.fileUnder === '', 'forgetDates: no date until the card is read again');
  }

  console.log('\nJ4: the project read again');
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

  console.log('\nK2, N2, N7: the buttons of the result');
  const BUTTONS = ['dn-finder', 'dn-report', 'dn-eject', 'dn-done', 'dn-resume'];
  const there = (page) => BUTTONS.filter(id => !page.el(id).hidden).join(' ');
  const off = (page) => BUTTONS.filter(id => !page.el(id).hidden && page.el(id).disabled).join(' ');
  for (const multi of [false, true]) for (const stop of [false, true]) {
    const what = (multi ? 'several rolls' : 'one roll') + (stop ? ', stopped: ' : ': '), gate = held();
    const page = await withSetup({ api: {
      startCopy: async () => (stop ? [STOPPED(), STOPPED()] : [OK_RESULT(), OK_RESULT()]),
      offloadFinish: async () => { if (!multi) await gate.p; return ANSWER({ verified: !stop, reports: { rollPdf: '/r.pdf' } }); },
      offloadFinishRun: async () => { await gate.p; return { notified: true, ejected: false, ejectError: null }; },
    } });
    if (!multi) one(page);
    page.fire('#su-go', 'click'); await page.settle(250);
    const P = page.get('P'), before = there(page), waits = ['dn-eject'].concat(multi ? [] : ['dn-report'], stop ? ['dn-resume'] : []);
    ok(P.screen === 'done' && !!P.done.multi === multi && waits.every(id => off(page).includes(id) && page.el(id).title === 'Writing the reports.') && !off(page).includes('dn-finder'),
      what + 'main still writes: there, but off with the reason: ' + off(page));
    if (stop) { page.fire('#dn-resume', 'click'); await page.settle(10); ok(P.screen === 'done' && page.calledWith('startCopy').length === 1, what + 'a press on Resume now does nothing'); }
    page.fire('#dn-eject', 'click'); await page.settle(10);
    ok(page.calledWith('offloadEject').length === 0, what + 'nor does one on Eject');
    gate.release(); await page.settle(20);
    ok(there(page) === before && off(page) === '', what + 'main has answered: the same buttons (' + there(page) + '), all on');
  }
  for (const multi of [false, true]) {
    const what = multi ? 'several rolls: ' : 'one roll: ';
    let answer = { ejected: false, ejectError: 'The card could not be ejected: in use' };
    const page = await withSetup({ api: { startCopy: async () => [STOPPED(), STOPPED()], offloadFinish: async () => ANSWER({ verified: false }), offloadFinishRun: async () => ({ notified: true }),
      offloadEject: async () => answer } });
    if (!multi) one(page);
    page.events.onCardInserted(SND);
    page.fire('#su-go', 'click'); await page.settle(250);
    page.fire('#dn-eject', 'click'); page.fire('#dn-eject', 'click');
    ok(off(page).includes('dn-eject') && page.calledWith('offloadEject').length === 1, what + 'pressed twice: asked once, off meanwhile');
    await page.settle(10);
    const sent = page.calledWith('offloadEject')[0].args[0];
    ok(sent.path === SND.path && sent.print === 'print-A', what + 'main is told which card: ' + JSON.stringify(sent));
    ok(lines(page).includes('The card could not be ejected: in use') && !page.el('dn-eject').hidden && !page.el('dn-eject').disabled, what + 'macOS refuses: said, with the reason, and the button stays');
    answer = { ejected: false, ejectError: 'Another card is in now. It was not ejected.' };
    page.fire('#dn-eject', 'click'); await page.settle(10);
    ok(lines(page).includes('Another card is in now. It was not ejected.') && !lines(page).some(t => /in use/.test(t)), what + 'another card: said, the reason before is gone');
    answer = { ejected: true, ejectError: null };
    page.fire('#dn-eject', 'click'); await page.settle(10);
    ok(lines(page).includes('The card was ejected.') && !page.el('dn-eject').hidden && page.el('dn-eject').disabled && page.el('dn-eject').title === 'The card was ejected.' && !lines(page).some(t => /not ejected/.test(t)), what + 'ejected: said, the button stays in its place, off');
    page.get('takeFinish')(page.get('P').done, ANSWER({ ejectError: 'x' }));
    ok(lines(page).includes('The card was ejected.') && !lines(page).includes('x'), what + 'a late second answer from main: still ejected');
    page.events.onCardGone(SND.path); page.events.onCardInserted(SND); await page.settle(10);
    ok(page.get('P').screen === 'done' && !lines(page).includes('The card was ejected.') && !page.el('dn-eject').hidden && !page.el('dn-eject').disabled && !page.el('dn-resume').hidden, what + 'the card back in: the line is gone, Eject and Resume are offered');
    // The eject reads the card again first: no Resume meanwhile.
    const out = held(); answer = out.p;
    page.fire('#dn-eject', 'click');
    ok(off(page).includes('dn-resume') && page.el('dn-resume').title === 'Ejecting the card.', what + 'Resume is off while the card is ejected');
    page.fire('#dn-resume', 'click'); await page.settle(10);
    ok(page.get('P').screen === 'done' && page.calledWith('startCopy').length === 1, what + 'and a press does nothing');
    out.release(); await page.settle(10);
  }
  {
    const page = await withSetup({ api: { startCopy: async () => [STOPPED(), STOPPED()], offloadFinish: async () => ANSWER({ verified: false }), offloadEject: async () => ({ ejected: true, ejectError: null }), cardsRefresh: async () => [SND] } });
    one(page); page.fire('#su-go', 'click'); await page.settle(250);
    page.fire('#dn-eject', 'click'); await page.settle(10);
    page.events.onCardGone(SND.path); page.events.onPopoverShown({}); await page.settle(20);
    ok(!lines(page).includes('The card was ejected.') && !page.el('dn-eject').hidden, 'a card back whose announcement was missed: seen when the panel opens');
  }
  for (const multi of [false, true]) {
    const gate = held();
    const page = await withSetup({ api: { offloadPrefsLoad: prefsAnswer({ ejectAfterVerified: true }), startCopy: async () => [OK_RESULT(), OK_RESULT()],
      offloadFinish: async () => { if (!multi) await gate.p; return ANSWER({ ejected: !multi, reports: { rollPdf: '/r.pdf' } }); }, offloadFinishRun: async () => { await gate.p; return { ejected: true }; } } });
    if (!multi) one(page);
    page.fire('#su-go', 'click'); await page.settle(250);
    const before = there(page);
    page.events.onCardGone(SND.path); gate.release(); await page.settle(20);
    ok(there(page) === before && off(page) === 'dn-eject', (multi ? 'several rolls' : 'one roll') + ', main ejects the card itself: no button moves (' + there(page) + ')');
  }
  for (const multi of [false, true]) {
    const page = await withSetup({ api: { startCopy: async () => [OK_RESULT(), OK_RESULT()], offloadFinish: async () => { throw new Error('ipc'); }, offloadFinishRun: async () => ({}) } });
    if (!multi) one(page);
    page.fire('#su-go', 'click'); await page.settle(300);
    ok(page.el('dn-verdict').textContent === 'Copied, not verified' && lines(page).some(t => /could not be written: ipc/.test(t)), (multi ? 'several rolls' : 'one roll') + ', main gives no word: not called verified');
  }
  for (const multi of [false, true]) {
    // Main is not asked when nothing was written: the button is on at once.
    const page = await withSetup({ api: { startCopy: async () => [REFUSED(), REFUSED()] } });
    if (!multi) one(page);
    page.fire('#su-go', 'click'); await page.settle(250);
    ok(page.get('P').done.summary.kind === 'refused' && !page.calledWith('offloadFinish').length && !page.calledWith('offloadFinishRun').length && !page.el('dn-eject').hidden && !page.el('dn-eject').disabled && page.el('dn-report').hidden,
      (multi ? 'several rolls' : 'one roll') + ' refused, main never asked: Eject is offered, no Report');
    const said = lines(page).filter(t => /Fewer recordings/.test(t));
    ok(said.length === (multi ? 3 : 1), (multi ? 'several rolls' : 'one roll') + ' refused on both drives: each reason once (N9)');
  }

  console.log('\nN1: a folder on a card is said on the setup');
  {
    const why = 'The backup folder /Volumes/Untitled is on a card. Connect the drive, or choose the folder again in Settings.';
    const page = await withSetup({ api: { projectEnsure: async () => ({ ok: false, paths: [], onCard: true, error: why }) } });
    page.fire('#su-go', 'click'); await page.settle(20);
    ok(page.calledWith('projectEnsure')[0].args.join() === 'NIGHT_MARKET,/Volumes/SND', 'main is told the project and the card that is copied');
    ok(page.el('su-reason').textContent === why && page.get('P').screen === 'setup' && !page.calledWith('startCopy').length && !page.calledWith('offloadPrefsSave').length, 'nothing starts, and the reason is main\'s: "' + page.el('su-reason').textContent + '"');
  }

  console.log('\nN5: the flags stay while any offload is open');
  for (const first of ['A', 'B']) {
    const gate = { A: held(), B: held() }; let n = 0;
    const page = await withSetup({ api: { startCopy: async () => { n++; return [OK_RESULT(), OK_RESULT()]; }, offloadFinish: async (p) => { await gate[p.source.path === CAM.path ? 'B' : 'A'].p; return ANSWER(); } } });
    one(page); page.fire('#su-go', 'click'); await page.settle(250);
    page.events.onCardInserted(CAM); await page.settle(250); await pickLast(page, 250);
    page.fire('#su-go', 'click'); await page.settle(150);
    const last = first === 'A' ? 'B' : 'A', flags = () => opened(page), card = { A: 'SND', B: 'CAM' };
    ok(n === 2 && flags() === 'SND,SND+CAM', 'card A and card B are copied, the reports of both are written');
    gate[first].release(); await page.settle(30);
    ok(flags() === 'SND,SND+CAM,' + card[last], first + ' ends: ' + last + ' is still open (' + flags() + ')');
    gate[last].release(); await page.settle(30);
    ok(flags() === 'SND,SND+CAM,' + card[last] + ',-' && !page.calledWith('setPowerBlock').length, last + ' ends: nothing is open; the power block of the full window is never touched');
  }
  {
    // A Resume that ends at once while the stopped roll's reports are written (the button waits, so the run is started by hand).
    const gate = held(); let n = 0;
    const page = await withSetup({ api: { startCopy: async () => (++n === 1 ? [STOPPED(), STOPPED()] : [REFUSED(), REFUSED()]), offloadFinish: async () => { await gate.p; return ANSWER(); } } });
    one(page); page.fire('#su-go', 'click'); await page.settle(250);
    const dn = page.get('P').done;
    page.get('P').run = dn.run; page.get('P').done = null;
    page.get('runFrom')(dn.run, dn.resume.from, dn.resume.payload, true, dn); await page.settle(50);
    ok(n === 2 && opened(page) === 'SND,SND+SND,SND', 'a Resume refused while the stopped roll\'s reports are written: one is still open');
    gate.release(); await page.settle(30);
    ok(opened(page) === 'SND,SND+SND,SND,-', 'main has answered: none');
  }
  {
    const gate = held();
    const page = await withSetup({ api: { startCopy: async () => [OK_RESULT(), OK_RESULT()], offloadFinish: async () => ANSWER(), offloadFinishRun: async () => { await gate.p; return {}; } } });
    page.fire('#su-go', 'click'); await page.settle(300);
    ok(page.get('P').screen === 'done' && opened(page) === 'SND', 'several rolls: held through the last step (the notification and the eject)');
    gate.release(); await page.settle(20);
    ok(opened(page) === 'SND,-', 'then released');
  }

  console.log('\nN6, M1: the panel is asked for');
  {
    const gate = held(), copy = held(); let n = 0;
    const page = await withSetup({ api: { startCopy: async () => { n++; if (n === 2) await copy.p; return [OK_RESULT(), OK_RESULT()]; }, offloadFinish: async () => { await gate.p; return ANSWER(); } } });
    const asked = () => page.calledWith('popoverCard').length;
    ok(asked() === 1 && page.get('P').screen === 'setup', 'a card over idle: its setup, and main is asked to open the panel');
    page.events.onCardInserted(CAM); await page.settle(20);
    ok(asked() === 2 && su(page).card.path === SND.path, 'a second card over that setup: the setup stays, the panel is asked for (M1)');
    page.events.onCardGone(CAM.path);
    one(page); page.fire('#su-go', 'click'); await page.settle(250);
    page.events.onCardInserted(CAM); await page.settle(50);
    ok(page.get('P').screen === 'setup' && su(page).card.path === CAM.path && asked() === 3, 'a card while one roll\'s reports are written: its setup, and the panel');
    gate.release(); await page.settle(20);
  }
  {
    const gate = held();
    const page = await withSetup({ api: { startCopy: async () => [OK_RESULT(), OK_RESULT()], offloadFinish: async () => { await gate.p; return ANSWER(); }, offloadFinishRun: async () => ({}) } });
    page.fire('#su-go', 'click'); await page.settle(250);
    page.events.onCardInserted(CAM); await page.settle(20);
    ok(page.get('P').screen === 'running' && page.calledWith('popoverCard').length === 1 && page.get('P').cards.some(c => c.path === CAM.path), 'a card between two rolls: listed, the panel is not asked for');
    gate.release(); await page.settle(150);
  }
  {
    const page = await PP.load({ api: { offloadPrefsLoad: prefsAnswer() } });
    page.events.onIngestBusy(true); page.events.onCardInserted(SND); await page.settle(20);
    ok(page.get('P').screen === 'idle' && page.calledWith('popoverCard').length === 0, 'a card while the full window copies: listed, no setup and no panel');
  }

  console.log('\nN3: Offload waits until the project has been read');
  {
    const gate = held(), started = [], fins = [];
    const OTHER = Object.assign({}, PROJECT, { days: { '2026-12-21': 7, '2026-12-22': 8 }, byLetter: { S: 40 } });
    const page = await withSetup({ api: {
      projectsList: async () => [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }],
      projectState: async (name) => { if (name === 'OTHER') { await gate.p; return OTHER; } return PROJECT; },
      projectCardCheck: async (name) => (name === 'OTHER' ? { perDay: { '2026-12-21': { media: 2, ingested: 2 }, '2026-12-22': { media: 2, ingested: 2 } }, skipKeysByDay: {}, totalIngested: 4 } : { perDay: {}, skipKeysByDay: {}, totalIngested: 0 }),
      startCopy: async (p) => { started.push(p); return [OK_RESULT(), OK_RESULT()]; }, offloadFinish: async (p) => { fins.push(p); return ANSWER(); }, offloadFinishRun: async () => ({}) } });
    ok(page.el('su-go').disabled === false, 'the first project is read: Offload is on');
    pickProject(page, 'OTHER');
    await page.settle(450);
    ok(page.el('su-go').disabled === true && page.el('su-reason').textContent === 'Reading the project.', 'another project picked: Offload is off, "' + page.el('su-reason').textContent + '"');
    page.fire('#su-go', 'click'); await page.settle(50);
    ok(started.length === 0 && page.calledWith('projectEnsure').length === 0, 'a press now starts nothing');
    gate.release(); await page.settle(20);
    ok(page.el('su-go').disabled === false && plan(page) === '19:Day1' && page.el('su-roll').textContent === 'S041', 'the answer is on screen: 19 Dec, Day01, S041, Offload is on (' + plan(page) + ')');
    page.fire('#su-go', 'click'); await page.settle(200);
    ok(started.length === 1 && started[0].options.offload.roll === 'S041' && fins[0].roll === 'S041' && fins[0].project === 'OTHER' && page.el('dn-roll').textContent === 'S041', 'and that is what is copied, reported and shown');
  }
  {
    // The pick falls between two questions of a start already pressed.
    const gate = held(), started = [];
    const page = await withSetup({ api: { projectsList: async () => [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }], checkPaths: async (l) => { await gate.p; return l.map(() => ({ ok: true })); }, startCopy: async (p) => { started.push(p); return [OK_RESULT(), OK_RESULT()]; } } });
    page.fire('#su-go', 'click'); await page.settle(10);
    pickProject(page, 'OTHER'); await page.settle(10);
    gate.release(); await page.settle(50);
    ok(started.length === 0 && page.get('P').screen === 'setup' && page.el('su-go').disabled === false, 'another project picked while the start checks the drives: nothing starts, Offload waits for a new press');
  }
  for (const [id, key, tpl] of [['#st-cam-tpl', 'cameraTemplate', '{shootdate}/{cam}_CAM/{roll}'], ['#st-snd-tpl', 'soundTemplate', '{shootdate}/Sound/{roll}']]) {
    // The field of a folder pattern has two lines, its value has one.
    const page = await withSetup({}), t = page.sel(id), saved = () => page.calledWith('offloadPrefsSave').map(c => c.args[0][key]).filter(Boolean), did = [];
    let caret = -1; t.setSelectionRange = (a) => { caret = a; };
    page.fire('#btn-settings', 'click');
    t.value = tpl.slice(0, 11) + '\r\n' + tpl.slice(11, 13) + '\n' + tpl.slice(13); t.selectionStart = 16; page.fire(id, 'input');
    ok(t.value === tpl && caret === 13 && saved().length === 0, key + ': pasted line breaks go out, the caret stays behind what was pasted');
    // Chromium sends the change when the field is left.
    t.blur = () => { did.push('blur'); page.fire(id, 'change'); }; t.focus = () => did.push('focus');
    const enter = (o) => { did.length = 0; page.fire(id, 'keydown', Object.assign({ key: 'Enter', preventDefault() { did.push('no break'); } }, o)); return did.join(); };
    ok(enter() === 'no break,blur,focus' && saved().join() === tpl, 'Enter puts no line break in, saves, and stays in the field');
    ok(enter({ isComposing: true }) === '' && enter({ key: 'a' }) === '' && enter({ key: 'Tab' }) === '' && enter({ key: 'Escape' }) === '', 'every other key, and an Enter that ends a composed letter, is left alone');
    t.value = tpl.replace('/', '\n/'); page.fire(id, 'change'); await page.settle(20);
    ok(saved().every(v => v === tpl) && page.get('P').prefs[key] === tpl, 'a break never reaches the settings');
  }
  for (const what of ['another rollover hour', 'another folder', 'nothing']) {
    // Settings opened while a start still asks its questions.
    const gate = held(), started = [];
    const page = await withSetup({ api: { projectEnsure: async () => { await gate.p; return { ok: true, paths: ['/r/A'] }; }, browseFolderHeld: async () => '/other', startCopy: async (p) => { started.push(p); return [OK_RESULT(), OK_RESULT()]; } } });
    page.fire('#su-go', 'click'); await page.settle(5);
    page.fire('#btn-settings', 'click');
    if (what === 'another folder') { page.fire('#st-root-btn', 'click'); await page.settle(5); gate.release(); await page.settle(30); }
    if (what === 'another rollover hour') { Object.assign(page.sel('.step').dataset, { step: 'rollover', d: '1' }); page.fire('.step', 'click'); await page.settle(5); page.fire('#btn-back', 'click'); }
    gate.release(); await page.settle(50);
    ok(started.length === 0 && page.get('P').run === null, 'Settings opened while a start asks, ' + what + ' changed: nothing starts');
  }
  {
    // The folder dialog is still open when Back is pressed; the folder comes after.
    const dialog = held(), gate = held(), started = []; let slow = false;
    const page = await withSetup({ api: { browseFolderHeld: async () => { await dialog.p; return '/Volumes/NEW'; }, projectState: async () => { if (slow) await gate.p; return PROJECT; },
      startCopy: async (p) => { started.push(p); return [OK_RESULT(), OK_RESULT()]; }, offloadFinish: async () => ANSWER(), offloadFinishRun: async () => ({}) } });
    page.fire('#btn-settings', 'click'); page.fire('#st-backup-btn', 'click'); page.fire('#btn-back', 'click'); await page.settle(10);
    slow = true; dialog.release(); await page.settle(900);
    ok(page.el('su-go').disabled && page.el('su-reason').textContent === 'Reading the project.', 'a folder chosen after Back: Offload is off until the project is read there');
    gate.release(); await page.settle(20);
    const shown = page.el('su-dests').children[1].children[1].children.map(c => c.textContent).join('');
    page.fire('#su-go', 'click'); await page.settle(50);
    ok(shown.startsWith('/Volumes/NEW/NIGHT_MARKET/') && started[0].destinations[1].path === '/Volumes/NEW/NIGHT_MARKET', 'then the new folder is on screen, and it is the one copied to (' + shown + ')');
    await page.settle(200);
  }
  {
    const page = await withSetup({ api: { diskFree: async () => ({ free: 250 }), projectEnsure: async () => ({ ok: true, paths: ['/r'] }), startCopy: async () => [OK_RESULT(), OK_RESULT()] } });
    one(page); page.get('P').su.days.days[1].bytes = 300;
    page.fire('#su-go', 'click'); await page.settle(20);
    ok(page.el('su-space').hidden === false && page.calledWith('startCopy').length === 0, 'no room: the question is asked');
    dayClick(page, '2026-12-22');
    ok(page.el('su-space').hidden === true, 'another date ticked: the question about the old size goes');
    CARD_DAYS.days[1].bytes = 200;
  }
  {
    // A second press while the first still asks: the check that turns the button on again comes in between.
    const gate = held(); let n = 0;
    const page = await withSetup({ api: { projectEnsure: async () => { await gate.p; return { ok: true, paths: [] }; }, startCopy: async () => { n++; return [OK_RESULT(), OK_RESULT()]; }, offloadFinish: async () => ANSWER(), offloadFinishRun: async () => ({}) } });
    step(page, 'roll', 1); page.fire('#su-go', 'click'); await page.settle(200);
    ok(page.el('su-go').disabled === true, 'a start that still asks: the button stays off');
    page.fire('#su-go', 'click'); gate.release(); await page.settle(300);
    ok(n === 3 && page.get('P').done.summary.kind === 'verified', 'a second press starts nothing twice (' + n + ' rolls)');
  }
  {
    // A pick overtaken by another read is still a pick.
    const gate = held(); let n = 0;
    const page = await withSetup({ card: CAM, api: { projectsList: async () => [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }], projectState: async (name) => { if (name !== 'OTHER') return PROJECT; if (++n === 1) await gate.p; return { exists: true, days: { '2026-12-22': 7 }, byLetter: { A: 8 }, cameras: { 'Sony FX3': 'A' } }; } } });
    step(page, 'roll', 1); step(page, 'day', 1);
    pickProject(page, 'OTHER'); page.fire('#btn-settings', 'click'); page.fire('#btn-back', 'click'); await page.settle(10); gate.release(); await page.settle(10);
    ok(page.el('su-roll').textContent === 'A009' && su(page).dayNo === 7, 'a project picked, Settings and Back before its answer: its own A009 and Day07 (' + page.el('su-roll').textContent + ' Day' + su(page).dayNo + ')');
  }
  {
    // A roll number set by hand keeps its letter when a project read later knows this camera by another one.
    const page = await withSetup({ card: CAM, project: { exists: false, days: {}, byLetter: {}, cameras: {} } });
    step(page, 'roll', 1); step(page, 'roll', 1); const was = page.el('su-roll').textContent;
    su(page).state = { exists: true, days: {}, byLetter: { C: 8 }, cameras: { 'Sony FX3': 'C' } }; page.get('workOut')(su(page)); page.get('renderSetup')();
    ok(was === 'A003' && page.el('su-roll').textContent === was, 'the roll set to A003 by hand, a project that calls this camera C: still ' + page.el('su-roll').textContent);
  }
  {
    // The collision answer of the project before comes late.
    const gate = held(); let n = 0;
    const page = await withSetup({ pick: false, api: { projectsList: async () => [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }], checkRollCollision: async () => { if (++n === 1) { await gate.p; return { letter: 'S', n: 3, folder: 'x' }; } return null; } } });
    pickProject(page, 'NIGHT_MARKET'); await page.settle(200); pickProject(page, 'OTHER'); await page.settle(200); gate.release(); await page.settle(20);
    ok(n === 2 && page.el('su-go').disabled === false, 'a late collision answer about the project before is dropped');
  }
  {
    // Auto-start: no countdown behind Settings.
    const gate = held(); let t = '';
    const page = await PP.load({ api: { offloadPrefsLoad: prefsAnswer({ autoStart: true }), projectsList: async () => [{ name: 'NIGHT_MARKET' }], projectState: async () => Object.assign({}, PROJECT, { cameras: { 'Sony FX3': 'A' } }), projectCardCheck: async () => null,
      cardDays: async () => { await gate.p; return Object.assign({}, CARD_DAYS, { days: [D(t, 2)], latestDay: t }); } } });
    t = page.get('today')();
    page.events.onCardInserted(CAM); await page.settle(5); page.fire('#btn-settings', 'click'); gate.release(); await page.settle(20);
    ok(page.get('P').screen === 'settings' && su(page).countdown === 0 && !su(page).countdownTimer, 'auto-start: no countdown while Settings are open');
    page.fire('#su-close', 'click'); await page.get('openSetup')(CAM, true);
    ok(su(page).countdown === 10, 'the same card with its setup on screen: it counts'); page.get('stopCountdown')();
  }
  {
    const gate = held(); let slow = false;
    const page = await withSetup({ api: { projectState: async () => { if (slow) await gate.p; return PROJECT; } } });
    slow = true;
    page.el('su-new-client').value = 'ACME'; page.el('su-new-client').setSelectionRange = () => {};
    su(page).projectMode = 'new'; page.fire('#su-new-client', 'input');
    ok(page.el('su-go').disabled && page.el('su-reason').textContent === '', 'a name typed: off from the first key');
    page.fire('#btn-settings', 'click'); page.fire('#btn-back', 'click'); await page.settle(450);
    ok(page.get('P').screen === 'setup' && page.el('su-go').disabled && page.el('su-reason').textContent === 'Reading the project.', 'Back from Settings (a drive changed): off until it is read again');
    gate.release(); await page.settle(400);
    ok(page.el('su-go').disabled === false, 'read: on');
  }
  {
    // A run works on what it was started with, whatever becomes of the setup.
    const gate = held(), fins = [];
    const page = await withSetup({ api: { startCopy: async () => { await gate.p; return [OK_RESULT(), OK_RESULT()]; }, offloadFinish: async (p) => { fins.push(p); return ANSWER(); }, offloadFinishRun: async () => ({}) } });
    page.fire('#su-go', 'click'); await page.settle(50);
    const s = su(page);
    page.get('setTicks')(s, ['2026-12-22']); s.projectName = 'ELSEWHERE'; s.card = CAM;
    await page.get('loadProject')(false);
    ok(s.projectName === 'ELSEWHERE' && s.reading === true, 'a project read for the setup of a running offload: its answer is dropped');
    gate.release(); await page.settle(300);
    ok(fins.map(p => [p.roll, p.shootDate.slice(8), p.dayNo, p.project, p.source.path].join(' ')).join() === ['S003 19 3', 'S004 21 4', 'S005 22 5'].map(x => x + ' NIGHT_MARKET /Volumes/SND').join(), 'the setup changed under a run: rolls, dates, days, project and card as started');
  }
  for (const at of [1, 2, 3]) {
    let n = 0;
    const page = await withSetup({ api: { startCopy: async () => { n++; return [OK_RESULT(), OK_RESULT()]; }, offloadFinish: async () => ANSWER(), offloadFinishRun: async () => ({}) } });
    const real = page.ctx.summarize, err = console.error; console.error = () => {};
    page.ctx.summarize = (...a) => { if (n === at) throw new Error('boom'); return real(...a); };
    page.fire('#su-go', 'click'); await page.settle(300);
    console.error = err;
    const P = page.get('P'), rows = P.done && P.done.summary.rows.map(r => r.roll + ' ' + r.state).join(' | ');
    const want = ['S003', 'S004', 'S005'].map((x, i) => x + ' ' + (i + 1 < at ? 'Verified' : i + 1 === at ? 'Copied, not verified' : 'Not started')).join(' | ');
    ok(P.screen === 'done' && P.run === null && n === at && rows === want && lines(page).some(t => /The reports of S00\d are missing \(boom\)/.test(t)), 'a finish step that throws in roll ' + at + ' of 3: a result, ' + rows);
    ok(!!(P.done.resume && P.done.resume.payload) === (at < 3) && opened(page) === 'SND,-', (at < 3 ? 'the rest is offered with Resume' : 'nothing is left to resume') + ', the flags are released');
  }
  for (const multi of [false, true]) {
    const page = await withSetup({ api: { startCopy: async () => [STOPPED(), STOPPED()], offloadFinish: async () => ANSWER({ verified: false }), offloadFinishRun: async () => ({}) } });
    if (!multi) one(page);
    const err = console.error; console.error = () => {};
    page.ctx.resumePlan = () => { throw new Error('boom'); };
    page.fire('#su-go', 'click'); await page.settle(300);
    console.error = err;
    ok(page.get('P').screen === 'done' && page.get('P').run === null && /boom/.test(lines(page).join(' ')), (multi ? 'several rolls' : 'one roll') + ' stopped, the Resume plan throws: a result all the same');
  }
  for (const [name, fn] of [['the summary of one roll', 'summarize'], ['the verdict of one roll', 'withMainVerdict'], ['the result of several rolls', 'summarizeRun']]) {
    const page = await withSetup({ api: { startCopy: async () => [OK_RESULT(), OK_RESULT()], offloadFinish: async () => ANSWER(), offloadFinishRun: async () => ({}) } });
    if (fn !== 'summarizeRun') one(page);
    const err = console.error; console.error = () => {};
    let once = false; const real = page.ctx[fn];
    page.ctx[fn] = (...a) => { if (!once) { once = true; throw new Error('boom'); } return real(...a); };
    page.fire('#su-go', 'click'); await page.settle(300);
    console.error = err;
    const said = lines(page).join(' ');
    ok(page.get('P').screen === 'done' && page.get('P').run === null && /reports.*missing/.test(said) && /boom/.test(said) && (fn === 'withMainVerdict' || /Copied, not verified: S003/.test(said)) && opened(page) === 'SND,-', name + ' throws: the running screen is not the end (' + said + ')');
  }

  console.log('\nK5: the settings stay whole after Offload, and the eject is asked for a verified run only');
  for (const multi of [false, true]) for (const level of ['verify', 'size']) {
    const fins = [], runs = [];
    const page = await withSetup({ api: { offloadPrefsLoad: prefsAnswer({ verifyLevel: level, ejectAfterVerified: true }),
      startCopy: async () => [OK_RESULT(), OK_RESULT()],
      offloadFinish: async (p) => { fins.push(p); return ANSWER({ verified: level === 'verify' }); },
      offloadFinishRun: async (p) => { runs.push(p); return { notified: true }; } } });
    const before = JSON.stringify(page.get('P').prefs);
    if (!multi) { dayClick(page, '2026-12-19'); dayClick(page, '2026-12-22'); }
    page.fire('#su-go', 'click'); await page.settle(300);
    const pf = page.get('P').prefs;
    if (level === 'size') ok(page.calledWith('offloadPrefsSave').length === 1 && pf.verifyLevel === 'size' && /\{roll\}/.test(pf.cameraTemplate) && /\{roll\}/.test(pf.soundTemplate) && pf.projectsRoot === '/Volumes/RAID/Projects'
      && pf.backupRoot === '/Volumes/BACKUP/Projects' && pf.rolloverHour === 4 && pf.lastProject === 'NIGHT_MARKET' && Object.keys(JSON.parse(before)).every(k => k in pf), 'after Offload the level, the templates, the roots and the rollover hour are still there');
    const asked = multi ? runs.map(p => p.eject) : fins.map(p => p.eject);
    ok(asked.length === 1 && asked[0] === (level === 'verify') && (!multi || (fins.length === 3 && fins.every(p => p.eject === false))),
      (multi ? 'several rolls' : 'one roll') + ', "' + level + '": the eject is ' + (level === 'verify' ? 'asked for' + (multi ? ', once, after the last' : '') : 'not asked for'));
  }

  console.log('\nK6: the stop question says how the roll ended');
  {
    // Stop is pressed while roll 2 copies.
    const gate = held(), st = stoppable(); let n = 0;
    const page = await withSetup({ api: { startCopy: async () => (++n === 2 ? st.copy() : [OK_RESULT(), OK_RESULT()]), cancelCopy: st.cancelCopy,
      offloadFinish: async () => { if (n === 2) await gate.p; return ANSWER(); }, offloadFinishRun: async () => ({}) } });
    page.fire('#su-go', 'click'); await page.settle(250);
    page.fire('#rn-cancel', 'click');
    ok(page.el('rn-stop-text').textContent === 'Stop this offload? The card is untouched. S004 stays unfinished and can be resumed; S005 is not started yet.' && page.el('rn-stop-no').textContent === 'Keep copying' && !page.el('rn-stop-yes').hidden, 'S004 copies: "' + page.el('rn-stop-text').textContent + '"');
    page.fire('#rn-stop-yes', 'click'); await page.settle(30);
    ok(n === 2 && page.calledWith('cancelCopy').length === 1 && page.el('rn-stop').hidden === true, 'Stop: the engine is told, once');
    page.fire('#rn-cancel', 'click');
    ok(page.el('rn-stop-no').textContent === 'Close' && page.el('rn-stop-yes').hidden === true, 'Cancel once more: no "Keep copying" and no second Stop, only Close');
    ok(page.el('rn-stop-text').textContent === 'Stopping. The card is untouched. S004 was stopped; S005 will not be started.', 'S004 stopped, its reports are written: "' + page.el('rn-stop-text').textContent + '"');
    gate.release(); await page.settle(50);
    page.fire('#dn-resume', 'click'); await page.settle(50);
    ok(n === 4 && page.get('P').done.summary.rows.every(x => x.kind === 'verified'), 'Resume after a real Stop goes on: S004 and S005 are copied');
  }
  {
    // Stop between two rolls: S004 never started, so a Resume begins with it.
    const st = held(), look = held(); let n = 0, looks = 0;
    const page = await withSetup({ api: { startCopy: async () => { n++; return [OK_RESULT(), OK_RESULT()]; }, cardDays: async () => { if (++looks === 2) await look.p; return CARD_DAYS; },
      offloadFinish: async () => { if (n === 1) await st.p; return ANSWER(); }, offloadFinishRun: async () => ({}) } });
    page.fire('#su-go', 'click'); await page.settle(250);
    page.fire('#rn-cancel', 'click'); page.fire('#rn-stop-yes', 'click'); st.release(); await page.settle(50);
    ok(n === 1 && page.get('P').done.summary.rows.map(x => x.state).join() === 'Verified,Not started,Not started', 'Stop while S003\'s reports are written: S004 and S005 are not started');
    page.fire('#dn-resume', 'click'); await page.settle(20); page.fire('#rn-cancel', 'click');
    ok(page.el('rn-phase').textContent === 'Checking the card' && page.el('rn-stop-text').textContent === 'Stop this offload? The card is untouched. S004, S005 are not started yet.', 'Resume, the card is checked: "' + page.el('rn-stop-text').textContent + '" (N9)');
    look.release(); await page.settle(100);
  }
  {
    const gate = held(); let n = 0, looks = 0;
    const page = await withSetup({ api: { startCopy: async () => (++n === 2 ? [REFUSED(), REFUSED()] : [OK_RESULT(), OK_RESULT()]),
      cardDays: async () => { if (++looks === 3) await gate.p; return CARD_DAYS; }, offloadFinish: async () => ANSWER(), offloadFinishRun: async () => ({}) } });
    page.fire('#su-go', 'click'); await page.settle(250);
    page.fire('#rn-cancel', 'click');
    ok(n === 2 && page.el('rn-phase').textContent === 'Checking the card' && page.el('rn-stop-text').textContent === 'Stop this offload? The card is untouched. S004 was not started; S005 will not be started.',
      'S004 refused, the card is checked: "' + page.el('rn-stop-text').textContent + '"');
    gate.release(); await page.settle(100);
  }
  {
    const gate = held(); let n = 0;
    const page = await withSetup({ api: { startCopy: async () => { n++; return [OK_RESULT(), OK_RESULT()]; }, offloadFinish: async () => { if (n === 1) await gate.p; return ANSWER(); }, offloadFinishRun: async () => ({}) } });
    page.fire('#su-go', 'click'); await page.settle(250);
    page.fire('#rn-cancel', 'click');
    ok(page.el('rn-stop-text').textContent === 'Stop this offload? The card is untouched. S003 has finished; S004, S005 will not be started.', 'S003 complete, its reports are written: it has finished');
    gate.release(); await page.settle(150);
  }

  console.log('\nN4, K7: Camera and Sound, what the operator set stays as set');
  {
    const sent = (page) => page.get('rollPayloads')(su(page), page.get('P').prefs, {}).map(r => { const x = r.payload.sources[0]; return x.shootDate.slice(6) + ':Day' + x.dayNo + ':' + r.payload.options.offload.roll; }).join(' ');
    const today = (page) => page.get('OffloadShared').displayDay(page.get('today')());
    const td = (page) => page.get('today')().slice(8);
    let page = await withSetup({ card: CAM });
    // K7
    dayClick(page, '2026-12-19'); step(page, 'day', 1); step(page, 'day', 1);
    ok(su(page).fileUnder === '2026-12-22' && su(page).dayNo === 6, 'a camera card, 21 and 22 Dec ticked, 22 Dec stepped to Day06');
    seg(page, 'sound');
    ok(plan(page) === '21:Day4 22:Day6', 'Sound: 22 Dec keeps Day06, 21 Dec has the next free number (' + plan(page) + ')');
    row(page, '2026-12-22', 1); seg(page, 'camera');
    ok(su(page).dayNo === 6, 'set to Day07 on Sound: Camera keeps its own Day06');
    seg(page, 'sound'); ok(plan(page) === '21:Day4 22:Day7', 'and Sound its own Day07 (' + plan(page) + ')');
    // F20, F21, F22 (c): today, a number set for it, Camera and back.
    page = await withSetup(); one(page);
    pickDate(page, today(page)); step(page, 'day', 1); step(page, 'day', 1); const nT = su(page).dayNo;
    dayClick(page, '2026-12-22');
    const rows = plan(page); ok(rows === '21:Day4 22:Day5', 'F20: today picked with a number of its own, then 22 Dec ticked: ' + rows);
    seg(page, 'camera'); ok(su(page).fileUnder === '2026-12-22' && su(page).dayTouched === false, 'Camera: its own Shooting Date, and not today\'s number (Day' + su(page).dayNo + ')');
    seg(page, 'sound'); ok(plan(page) === rows, 'Sound: the rows as they were (' + plan(page) + ')');
    dayClick(page, '2026-12-22'); ok(su(page).fileUnder === page.get('today')() && su(page).dayNo === nT, '22 Dec unticked: today again, with its number');
    page = await withSetup({ card: CAM }); dayClick(page, '2026-12-19');
    pickDate(page, today(page)); step(page, 'day', 1);
    const cam = sent(page); seg(page, 'sound');
    ok(plan(page) === '21:Day4 22:Day5', 'F21: today and its number set on Camera, then Sound: they go to no row (' + plan(page) + ')');
    seg(page, 'camera'); ok(sent(page) === cam && cam.startsWith(td(page) + ':'), 'F19: back on Camera the picked today and its number are there (' + sent(page) + ')');
    seg(page, 'sound'); ok(plan(page) === '21:Day4 22:Day5', 'and once more Sound: no number has moved');
    // F22 (a), F23
    page = await withSetup();
    row(page, '2026-12-22', 1); seg(page, 'camera'); dayClick(page, '2026-12-22'); seg(page, 'sound');
    ok(plan(page) === '19:Day3 21:Day4', 'F22 a: 22 Dec set to Day06, on Camera unticked, Sound: 21 Dec has its own Day04 (' + plan(page) + ')');
    dayClick(page, '2026-12-22'); ok(plan(page) === '19:Day3 21:Day4 22:Day6' && sent(page) === '19:Day3:S003 21:Day4:S004 22:Day6:S005', 'ticked again: Day06, and that is sent (' + sent(page) + ')');
    page = await withSetup();
    row(page, '2026-12-21', 1); row(page, '2026-12-22', 1); const f23 = plan(page);
    seg(page, 'camera'); pickDate(page, page.get('OffloadShared').displayDay('2026-12-21')); seg(page, 'sound');
    ok(plan(page) === f23, 'F23: both rows set by hand, 21 Dec picked on Camera, Sound: both as set (' + plan(page) + ')');
    // F22 (b)
    page = await withSetup(); one(page); step(page, 'day', 1); step(page, 'day', 1);
    seg(page, 'camera'); pickDate(page, page.get('OffloadShared').displayDay('2026-12-19')); ok(su(page).dayNo === 3, 'F22 b: on Camera 19 Dec is picked: its own Day03');
    seg(page, 'sound'); ok(plan(page) === '21:Day6', 'Sound: 21 Dec still has Day06 (' + plan(page) + ')');
    // F11: the kind stays when a project is picked; F12: also when it is set while the card is read.
    for (const [card, to] of [[CAM, 'sound'], [SND, 'camera']]) {
      page = await withSetup({ card, api: { projectsList: async () => [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }], projectState: async (name) => (name === 'OTHER' ? { exists: true, days: { '2026-12-01': 8 }, byLetter: { S: 20, A: 9 }, cameras: {} } : PROJECT) } });
      seg(page, to); step(page, 'roll', 1);
      if (to === 'sound') row(page, '2026-12-22', 1); else step(page, 'day', 1);
      pickProject(page, 'OTHER'); await page.settle(20);
      ok(su(page).media === to && sent(page) === (to === 'sound' ? '19:Day9:S021 21:Day10:S022 22:Day11:S023' : '22:Day9:B001'), 'F11: ' + to + ' set by hand, another project picked: the kind stays, the numbers are the project\'s (' + sent(page) + ')');
    }
    const gate = held();
    page = await PP.load({ api: { offloadPrefsLoad: prefsAnswer(), projectsList: async () => [{ name: 'NIGHT_MARKET' }], projectState: async () => PROJECT, projectCardCheck: async () => null, cardDays: async () => { await gate.p; return CARD_DAYS; }, checkPaths: async (l) => l.map(() => ({ ok: true })) } });
    page.events.onCardInserted(CAM); await page.settle(20); await pickLast(page, 20);
    seg(page, 'sound');
    ok(su(page).media === 'sound', 'F12: Sound pressed while the card is read: the press counts');
    seg(page, 'camera'); seg(page, 'sound'); gate.release(); await page.settle(50);
    ok(su(page).media === 'sound' && su(page).ticked.length === 3 && su(page).rollNo === 3, 'the card is read: still Sound, three rolls from the project\'s next number (S00' + su(page).rollNo + ')');
    // F14
    page = await withSetup({ card: Object.assign({}, CAM, { name: 'A003', label: 'A003' }) });
    const src = () => page.el('su-roll').textContent + ' ' + page.el('su-roll-src').textContent;
    const a3 = src(); ok(a3 === 'A003 From the card name A003 (A)', 'F14: a card named A003: ' + a3);
    seg(page, 'sound'); step(page, 'roll', 1); step(page, 'roll', 1); seg(page, 'camera');
    ok(src() === a3, 'Sound and back: ' + src());
    seg(page, 'sound'); ok(su(page).rollNo === 5, 'and the first sound roll set by hand is there too (S00' + su(page).rollNo + ')'); seg(page, 'camera');
    step(page, 'letter', 1); ok(src().startsWith('B001'), 'another letter: its own next number (' + src() + ')'); step(page, 'roll', 1); step(page, 'roll', 1);
    step(page, 'letter', -1); ok(src() === 'A003 Next roll for this camera in the project (M)' || src() === a3, 'the letter back: A003 (' + src() + ')');
    step(page, 'letter', 1); ok(src().startsWith('B003'), 'and B with the number set for it (' + src() + ')');
    // C5 and the coder's note: the warning is worked out at every drawing, on Camera too.
    const warn = () => /Day03 is already used for another date in this project\./.test(page.el('su-date-warn').textContent), D3 = (d) => page.get('OffloadShared').displayDay(d);
    page = await withSetup(); one(page); step(page, 'day', -1); seg(page, 'camera');
    ok(warn(), 'C5: 21 Dec on Day03, which 19 Dec has, then Camera: said');
    pickDate(page, D3('2026-12-19')); ok(!warn(), '19 Dec picked, whose number it is: not said');
    pickDate(page, D3('2026-12-21')); ok(su(page).dayNo === 3 && warn(), '21 Dec picked again: said again');
    step(page, 'day', 1); ok(!warn(), 'a step up: gone'); step(page, 'day', -1); ok(warn(), 'a step down: said');
    page = await withSetup({ card: CAM }); one(page); step(page, 'day', -1); ok(su(page).dayNo === 3 && warn(), 'a camera card that never saw Sound: the stepper says it too');
  }

  console.log('\nN4: random presses against a small model of the rule');
  {
    // Written from the brief's text: what is set by hand is stored, the rest follows from it.
    let seed = 20261227; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
    const DATES = CARD_DAYS.days.map(d => d.day), OLD = { '2026-12-19': ['a|1|1', 'b|1|1'], '2026-12-22': ['c|1|1', 'd|1|1'] };
    const PROJ = {
      NIGHT_MARKET: { state: Object.assign({}, PROJECT, { byLetter: { S: 2, A: 1 } }), done: ['2026-12-19'] },
      OTHER: { state: { exists: true, path: '/x', days: { '2026-12-20': 1, '2026-12-22': 2, '2026-12-23': 2 }, byLetter: { B: 4 }, cameras: { 'Sony FX3': 'B' } }, done: ['2026-12-22'] },
    };
    const auto = (days, d) => days[d] || Math.max(0, ...Object.keys(days).filter(k => k < d).map(k => days[k])) + 1;
    // A date ticked or unticked by hand is as it was set, whatever the project; the others follow its check.
    const ticksOf = (m) => DATES.filter(d => (d in m.ticks ? m.ticks[d] : !PROJ[m.project].done.includes(d)));
    const model = (m) => {
      const pr = PROJ[m.project], days = pr.state.days, kind = m.kind || m.card.auto, snd = kind === 'sound';
      const ticks = ticksOf(m);
      const makes = snd && m.onlyNew ? ticks.filter(d => !pr.done.includes(d)) : ticks;
      const byHand = (d) => m.day[kind][d] || m.day[snd ? 'camera' : 'sound'][d];
      const L = snd ? 'S' : m.letter || m.card.reel[0] || (m.card.same && m.card.same[m.project]) || (m.card.fx3 && pr.state.cameras['Sony FX3']) || 'ABCD'.split('').find(x => !(x in pr.state.byLetter) && !Object.values(pr.state.cameras).includes(x));
      const roll = m.roll[L] || (!snd && L === m.card.reel[0] ? Number(m.card.reel.slice(1)) : (pr.state.byLetter[L] || 0) + 1);
      const name = (i) => L + String(roll + i).padStart(3, '0');
      if (!makes.length) return { kind, none: true };
      if (snd && makes.length > 1) {
        const seen = Object.assign({}, days);
        const rows = makes.map((d, i) => { const n = byHand(d) || auto(seen, d); seen[d] = n; return { d, n, roll: name(i) }; });
        return { kind, split: true, rows, warn: rows.some(x => Object.keys(seen).some(k => k !== x.d && seen[k] === x.n)) };
      }
      const p = m.date[kind], d = p && (!p.wasRoll || makes.includes(p.d)) ? p.d : makes[makes.length - 1], n = byHand(d) || auto(days, d);
      return { kind, split: false, rows: [{ d, n, roll: name(0) }], warn: days[d] !== n && Object.keys(days).some(k => k !== d && days[k] === n) };
    };
    let bad = '', presses = 0, back = 0; const seen = new Set();
    for (let w = 0; w < 30 && !bad; w++) {
      const card = [{ v: SND, auto: 'sound', reel: '' }, { v: CAM, auto: 'camera', reel: '', fx3: true }, { v: Object.assign({}, CAM, { name: 'A003', label: 'A003', camera: null }), auto: 'camera', reel: 'A003' },
        { v: Object.assign({}, CAM, { name: 'R003', label: 'R003', camera: null }), auto: 'camera', reel: 'R003' },
        { v: CAM, auto: 'camera', reel: '', fx3: true, same: { NIGHT_MARKET: 'A', OTHER: 'D' } }][w % 5];   // files of this card are in a roll of each project
      const page = await withSetup({ card: card.v, api: { projectsList: async () => Object.keys(PROJ).map(name => ({ name })), projectState: async (n) => PROJ[n].state,
        projectCardCheck: async (n) => { const o = { perDay: {}, skipKeysByDay: {}, totalIngested: 0, cameraRolls: card.same ? [{ letter: card.same[n], n: 1, files: 2, made: '' }] : [] }; for (const d of PROJ[n].done) { o.perDay[d] = { media: 2, ingested: 2 }; o.skipKeysByDay[d] = OLD[d]; } return o; } } });
      const S = page.get('OffloadShared'), disp = S.displayDay, today = page.get('today')();
      const m = { card, project: 'NIGHT_MARKET', kind: '', ticks: {}, onlyNew: false, date: {}, day: { camera: {}, sound: {} }, letter: '', roll: {} };
      const dd = (n) => 'Day' + String(n).padStart(2, '0');
      const screen = () => {
        const split = !page.el('su-rolls').hidden;
        return split ? page.el('su-roll-list').children.map(li => li.children[0].textContent + ' ' + li.children[1].children[1].textContent + ' ' + li.children[2].textContent).join(' | ')
          : page.el('su-date-text').textContent + ' ' + page.el('su-day').textContent + ' ' + page.el('su-roll').textContent;
      };
      const request = () => page.get('rollPayloads')(su(page), page.get('P').prefs, {}).map(r => { const x = r.payload.sources[0], o = r.payload.options; return disp(x.shootDate.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3')) + ' ' + dd(x.dayNo) + ' ' + o.offload.roll + (o.offload.media === su(page).media ? '' : ' MEDIA'); }).join(' | ');
      const log = [];
      const check = () => {
        const v = model(m), said = /already used/.test(page.el('su-date-warn').textContent);
        if (v.kind !== su(page).media) return 'kind ' + su(page).media + ' for ' + v.kind;
        if (v.none) return page.el('su-go').disabled ? '' : 'nothing to copy, Offload on';
        const want = v.rows.map(x => disp(x.d) + ' ' + dd(x.n) + ' ' + x.roll).join(' | ');
        return screen() !== want ? 'screen "' + screen() + '" for "' + want + '"' : request() !== want ? 'request "' + request() + '" for "' + want + '"' : said !== v.warn ? 'warning ' + said : '';
      };
      for (let i = 0; i < 60 && !bad; i++) {
        const v = model(m), kind = v.kind, other = kind === 'sound' ? 'camera' : 'sound', up = rnd(2) ? 1 : -1, d = DATES[rnd(3)], o = rnd(10); presses++;
        if (o < 2) { log.push(other); seg(page, other); m.kind = other; }
        else if (o < 4) { const t = ticksOf(m), alone = t.join() === d, alt = !rnd(4); log.push((alt ? 'only ' : 'tick ') + d);
          for (const x of DATES) { const on = alt ? alone || x === d : t.includes(x) !== (x === d); if (on !== t.includes(x)) m.ticks[x] = on; } dayClick(page, d, { altKey: alt }); }
        else if (o === 4) { m.onlyNew = !m.onlyNew; log.push('new ' + m.onlyNew); page.fire('#su-only-new', 'change', { checked: m.onlyNew }); }
        else if (o === 5 && !v.none) { log.push('roll ' + up); const L = v.rows[0].roll[0]; m.roll[L] = Math.max(1, Number(v.rows[0].roll.slice(1)) + up); step(page, 'roll', up); }
        else if (o === 6 && kind === 'camera' && !v.none) { log.push('letter ' + up); const l = 'ABCDEFGHIJKLMNOPQRTUVWXYZ'; m.letter = l[(l.indexOf(v.rows[0].roll[0]) + up + 25) % 25]; step(page, 'letter', up); }
        else if (o === 7 && !v.split && !v.none) { const p = rnd(4) ? d : today; log.push('date ' + p); const t = ticksOf(m); m.date[kind] = { d: p, wasRoll: t.includes(p) && !(kind === 'sound' && m.onlyNew && PROJ[m.project].done.includes(p)) }; pickDate(page, disp(p)); }
        else if (o === 8 && !v.none) { const x = v.rows[rnd(v.rows.length)]; log.push('day ' + x.d + ' ' + up); m.day[kind][x.d] = Math.max(1, x.n + up); if (v.split) row(page, x.d, up); else step(page, 'day', up); }
        else if (o === 9 && rnd(2)) { m.project = rnd(2) ? 'OTHER' : 'NIGHT_MARKET'; log.push('project ' + m.project); m.date = {}; m.day = { camera: {}, sound: {} }; m.letter = ''; m.roll = {}; pickProject(page, m.project); await page.settle(1); }
        else if (o === 9) {
          // Another rollover hour reads the dates again: the ticks set by hand go, nothing else.
          const hour = rnd(2); log.push('Settings' + (hour ? ', another hour' : '') + ', Back'); page.fire('#btn-settings', 'click');
          if (hour) { m.ticks = {}; step(page, 'rollover', page.get('P').prefs.rolloverHour === 4 ? -1 : 1); await page.settle(1); }
          page.fire('#btn-back', 'click'); await page.settle(5);
        }
        bad = check(); for (const x of model(m).rows || []) seen.add(x.roll[0]);
        // The other kind and back with nothing touched: the same screen and the same request.
        if (!bad && !model(m).none) { const was = screen() + request() + page.el('su-date-warn').textContent + page.el('su-roll-src').textContent, k = model(m).kind; seg(page, k === 'sound' ? 'camera' : 'sound'); seg(page, k); back++; m.kind = k; if (screen() + request() + page.el('su-date-warn').textContent + page.el('su-roll-src').textContent !== was) bad = 'there and back: ' + screen(); }
        if (bad) bad += ' after ' + log.slice(-14).join(', ');
      }
    }
    ok(!bad, presses + ' presses, ' + back + ' times to the other kind and back: screen, request and model agree' + (bad ? ': ' + bad : ''));
    ok(seen.has('R') && seen.has('T'), 'among them a camera stepped past R, to T (' + [...seen].sort().join('') + ')');
  }

  console.log('\nK8: the Day stepper of one sound roll says a used number at once');
  {
    const page = await withSetup();
    const s = su(page), warn = () => page.el('su-date-warn').textContent;
    dayClick(page, '2026-12-19'); dayClick(page, '2026-12-22');   // 21 Dec alone, Day04
    ok(plan(page) === '21:Day4' && !/already used/.test(warn()), '21 Dec alone, Day04: no warning');
    step(page, 'day', -1);
    ok(s.dayNo === 3 && /Day03 is already used for another date in this project\./.test(warn()), 'one step down, 19 Dec has Day03: said at once ("' + warn() + '")');
    step(page, 'day', 1);
    ok(s.dayNo === 4 && s.dayTouched === true && !/already used/.test(warn()), 'one step up: gone');
    step(page, 'day', -1); step(page, 'day', -1); step(page, 'day', -1); step(page, 'day', -1);
    ok(s.dayNo === 1 && /Day01 is already used/.test(warn()), 'never under Day01, and that one is used too');
  }

  console.log('\nK11: size check, Stop during roll 2, the level raised in Settings, Resume (review item 1)');
  {
    let n = 0; const started = [], fins = [], runs = [], st = stoppable();
    const page = await withSetup({ api: { offloadPrefsLoad: prefsAnswer({ verifyLevel: 'size', ejectAfterVerified: true }),
      startCopy: async (p) => { started.push(p); return ++n === 2 ? st.copy() : [OK_RESULT(), OK_RESULT()]; }, cancelCopy: st.cancelCopy,
      // As main judges it: verified only when that run's mode reads the copies back.
      offloadFinish: async (p) => { fins.push(p); return ANSWER({ verified: p.summary.kind === 'verified' && started[started.length - 1].options.mode === 'pro' }); },
      offloadFinishRun: async (p) => { runs.push(p); return { notified: true, ejected: false, ejectError: null }; } } });
    const P = page.get('P');
    page.fire('#su-go', 'click'); await page.settle(250);
    ok(P.screen === 'running' && n === 2, 'S004 copies');
    page.fire('#rn-cancel', 'click'); page.fire('#rn-stop-yes', 'click'); await page.settle(50);
    ok(P.screen === 'done' && page.el('dn-verdict').textContent === 'Stopped' && P.done.resume.from === 1 && page.el('dn-resume').hidden === false, 'three dates at the size check, S004 stopped: Resume is offered');
    page.fire('#btn-settings', 'click');
    page.fire('#st-verify', 'change', { target: { name: 'verify', value: 'verify' } }); await page.settle(20);
    page.fire('#btn-back', 'click');
    ok(P.screen === 'done' && P.prefs.verifyLevel === 'verify' && page.el('dn-verdict').textContent === 'Stopped', 'Settings: Verify copies; Back: the result is still there');
    page.fire('#dn-resume', 'click'); await page.settle(300);
    ok(P.screen === 'done' && page.el('dn-verdict').textContent === 'Copied, not verified' && P.done.summary.rows.map(r => r.roll + ' ' + r.state).join() === 'S003 Copied, not verified,S004 Copied, not verified,S005 Copied, not verified',
      'Resume: Copied, not verified, on the whole and on every row (' + P.done.summary.rows.map(r => r.state).join(' / ') + ')');
    ok(started.length === 4 && started.every(p => p.options.offload.verifyLevel === 'size' && p.options.mode === 'normal') && !!started[2].sources[0].resume, 'all four starts at the size check, the third into the stopped folder');
    ok(fins.every(p => p.verifyLevel === 'size' && p.summary.kind !== 'verified'), 'and main is told the size check for every roll, never verified');
    ok(fins.length === 4 && runs.length === 2 && fins.concat(runs).every(p => p.eject === false), 'the eject is never asked for');
  }

  console.log('\nAlso write MD5: the switch in Settings');
  {
    // Main's answer here has no such key: off.
    const page = await withSetup({ card: CAM, api: { startCopy: async () => [OK_RESULT(), OK_RESULT()], offloadFinish: async () => ANSWER() } });
    const P = page.get('P'), box = page.el('st-md5'), asks = () => page.calledWith('startCopy').map(c => c.args[0].options.extraHash || 'none').join();
    const press = async (on) => { page.fire('#btn-settings', 'click'); page.fire('#st-md5', 'change', { checked: on }); await page.settle(20); };
    page.fire('#btn-settings', 'click'); ok(box.checked === false, 'off in Settings when nothing was set'); page.fire('#btn-back', 'click'); await page.settle(50);
    page.fire('#su-go', 'click'); await page.settle(250);
    ok(asks() === 'none', 'an offload now asks the engine for no MD5');
    page.calls.length = 0; await press(true);
    ok(P.prefs.writeMd5 === true && box.checked === true && JSON.stringify(page.calledWith('offloadPrefsSave').map(c => c.args[0])) === '[{"writeMd5":true}]', 'switched on: kept as writeMd5, alone');
    page.fire('#btn-back', 'click'); await page.settle(50);
    page.fire('#dn-done', 'click'); page.events.onCardGone(CAM.path); page.events.onCardInserted(CAM); await page.settle(250); await pickLast(page);
    page.fire('#su-go', 'click'); await page.settle(250);
    ok(asks() === 'md5', 'the next one asks for it');
    await press(false); ok(P.prefs.writeMd5 === false && box.checked === false, 'and off again');
  }

  console.log('\nLook for damaged files: the switch in Settings');
  {
    // Main keeps the setting (src/main/offload-prefs.js); here a stand-in does.
    let kept = await prefsAnswer()();
    const page = await withSetup({ card: CAM, api: { offloadPrefsLoad: async () => Object.assign({}, kept), offloadPrefsSave: async (p) => (kept = Object.assign({}, kept, p)), startCopy: async () => [OK_RESULT(), OK_RESULT()], offloadFinish: async () => ANSWER() } });
    const box = page.el('st-damage'), asks = () => page.calledWith('startCopy').map(c => c.args[0].options.offload.damageCheck).join();
    const back = async () => { page.fire('#btn-back', 'click'); await page.settle(50); };
    page.fire('#btn-settings', 'click'); ok(box.checked === true, 'on when nothing was set');
    page.fire('#st-damage', 'change', { checked: false }); await page.settle(20);
    ok(kept.damageCheck === false && box.checked === false && JSON.stringify(page.calledWith('offloadPrefsSave').map(c => c.args[0])) === '[{"damageCheck":false}]', 'switched off: kept as damageCheck, alone');
    await back(); page.fire('#su-go', 'click'); await page.settle(250); ok(asks() === 'false', 'an offload now asks for no check');
    page.fire('#btn-settings', 'click'); page.fire('#st-damage', 'change', { checked: true }); await page.settle(20); await back();
    page.fire('#dn-done', 'click'); page.events.onCardGone(CAM.path); page.events.onCardInserted(CAM); await page.settle(250); await pickLast(page);
    page.fire('#su-go', 'click'); await page.settle(250); ok(asks() === 'false,true', 'switched on again: the next one asks for it');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
