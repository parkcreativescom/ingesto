#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The first and the second choice for the main drive, in the panel (PLAN section 12):
// the page's real handlers (scripts/lib/panel-page.js) over a main that answers with
// the real choice of src/main/main-drive.js, while drives come and go. The last part
// has the real main process behind the page, and temporary folders for the drives.
//
//   node scripts/test-panel-drive.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const PP = require('./lib/panel-page'), { pickProject, pickLast, isNew } = require('./lib/panel-card');
const M = require('../src/main/main-drive');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

const ONE = '/Volumes/RAID/FOOTAGE', TWO = '/Volumes/SHUTTLE/OVERFLOW', BACK = '/Volumes/BACKUP/FOOTAGE';
const SND = { name: 'SND', label: 'SND', path: '/Volumes/SND', fsType: 'sdcard', camera: { brand: 'ZOOM', model: 'F6', audio: true } };
const CAM = { name: 'CAM', label: 'CAM', path: '/Volumes/CAM', fsType: 'sdcard', camera: { brand: 'Sony', model: 'FX3' } };
const D = (day, n) => ({ day, files: n, bytes: 100 * n, mediaFiles: n, side: { files: 0, bytes: 0 } });
const CARD_DAYS = { days: [D('2026-12-19', 2), D('2026-12-21', 2), D('2026-12-22', 2)], nonMedia: { files: 0, bytes: 0 }, shared: { files: 0, bytes: 0 },
  total: { files: 6, bytes: 600 }, latestDay: '2026-12-22', oldestDay: '2026-12-19', print: 'print-A' };
const DONE = (p, o) => p.destinations.map(d => Object.assign({ success: true, canceled: false, errors: 0, errorList: [], destPath: d.path + '/x', totalFiles: 2, totalBytes: 200, skippedFiles: 0, relFolder: 'x' }, o || {}));
const STOP = { success: false, canceled: true, resumable: true };
const held = () => { const h = {}; h.p = new Promise(r => { h.release = r; }); return h; };

// A page with a card in its setup. w: the drives, { one, two }: the state of each choice.
async function open(w, o) {
  o = o || {};
  const answer = (pf) => (M.secondOf(pf) ? M.choose({ folder: pf.projectsRoot, state: w.one, answered: true, name: M.driveName(pf.projectsRoot), mac: !/^\/Volumes/.test(pf.projectsRoot) },
    { folder: pf.projectsRoot2, state: w.two, answered: true, name: M.driveName(pf.projectsRoot2), mac: !/^\/Volumes/.test(pf.projectsRoot2) }) : null);
  let page; const now = () => answer(page ? page.get('P').prefs : prefs);
  const prefs = Object.assign({ projectsRoot: ONE, projectsRoot2: TWO, backupRoot: BACK, verifyLevel: 'verify', rolloverHour: 4, role: 'DIT', operator: '', operatorDefault: 'bp', autoOpen: true, autoStart: false,
    lastProject: 'NIGHT_MARKET', cameraTemplate: '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}', soundTemplate: '{shootdate}_Day{day}/Sound_Media/{roll}' }, o.prefs || {});
  page = await PP.load({ api: Object.assign({
    offloadPrefsLoad: async () => Object.assign({}, prefs),
    mainDrive: async () => now(),
    projectsList: async () => [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }],
    projectState: async (name) => { const d = now(), root = d ? d.folder : page.get('P').prefs.projectsRoot; return Object.assign({ name, exists: true, path: root && root + '/' + name, backupPath: BACK + '/' + name, days: { '2026-12-16': 1, '2026-12-18': 2, '2026-12-19': 3 }, byLetter: { S: 2, A: 4 }, cameras: {} }, d ? { drive: d } : null); },
    projectCardCheck: async () => ({ perDay: {}, skipKeysByDay: {}, totalIngested: 0 }),
    projectEnsure: async (name, card, shown) => { const d = now(); if (d && (d.refused || d.folder !== shown)) return { ok: false, paths: [], error: d.refused, drive: d };
      const b = page.get('P').prefs.backupRoot; return { ok: true, paths: [d ? d.folder : page.get('P').prefs.projectsRoot].concat(b ? [b] : []).map(r => r + '/' + name) }; },
    cardFacts: async () => ({ bytes: 600, files: 6 }), cardDays: async () => CARD_DAYS,
    checkPaths: async (l) => l.map(() => ({ ok: true })), checkRollCollision: async () => null, diskFree: async () => ({ free: 1e15 }),
    startCopy: async (p) => DONE(p),
    offloadFinish: async () => ({ verified: true, reports: {}, errors: [], notes: [] }), offloadFinishRun: async () => ({ notified: true }),
  }, o.api ? o.api(w) : {}) });
  page.w = w;
  // A drive comes or goes, and main says so after its scan.
  page.plug = async (states) => { Object.assign(w, states); page.events.onMainDrive(now()); await page.settle(20); };
  page.now = now;
  page.events.onCardInserted(o.card || SND);
  await page.settle(250);
  if (o.pick !== false) await pickLast(page);
  return page;
}
const P = (page) => page.get('P');
const text = (e) => e.textContent + e.children.map(text).join('');
const dests = (page) => page.el('su-dests').children.map(text);
const dest = (page, i) => page.el('su-dests').children[i].children.map(text);
const reason = (page) => page.el('su-reason').textContent;
const go = async (page, ms) => { page.fire('#su-go', 'click'); await page.settle(ms || 300); };
const starts = (page) => page.calledWith('startCopy').map(c => c.args[0].destinations[0].path);
const lines = (page) => page.el('dn-lines').children.map(c => c.textContent);
const dayClick = (page, day) => page.fire('#su-days', 'click', { target: { closest: () => ({ querySelector: () => ({ dataset: { day }, disabled: false }) }) } });
const step = (page, what, d) => { Object.assign(page.sel('.step').dataset, { step: what, d: String(d) }); page.fire('.step', 'click'); };
const everywhere = (page) => JSON.stringify(page.calls.filter(c => ['projectEnsure', 'startCopy', 'checkPaths', 'diskFree', 'offloadFinish', 'offloadFinishRun', 'checkRollCollision'].includes(c.name)));
const NOW1 = 'RAID is connected now, so the offload goes there. Check the folder and press Offload.';
const NOW2 = 'RAID is not connected any more, so the offload goes to the second choice. Check the folder and press Offload.';
const WAS = 'RAID was not connected: the main copy is on SHUTTLE.';
const HINT = 'RAID is not connected. Plug it in and the offload goes there.';

(async () => {
  for (const card of [CAM, SND]) {
    const what = card === CAM ? 'one roll' : 'a sound card of three dates', n = card === CAM ? 1 : 3;
    console.log('\n1, 2: ' + what);
    for (const two of ['here', 'away', 'nofolder']) {
      const page = await open({ one: 'here', two }, { card });
      const d = dest(page, 0);
      ok(d[0] === 'Main' && d[1].startsWith(ONE + '/NIGHT_MARKET/') && d.length === (n > 1 ? 3 : 2), 'the first connected, the second ' + two + ': ' + d[1] + ', no hint');
      await go(page);
      ok(page.calledWith('projectEnsure')[0].args.join() === ['NIGHT_MARKET', card.path, ONE].join() && starts(page).length === n && starts(page).every(p => p === ONE + '/NIGHT_MARKET'), 'main is told that folder, and ' + n + ' of ' + n + ' copies name it');
      ok(!everywhere(page).includes(TWO) && !lines(page).some(t => /not connected/.test(t)), 'the second is in no call, and the result says nothing of it');
    }
    const page = await open({ one: 'away', two: 'here' }, { card });
    const d = dest(page, 0), b = dest(page, 1);
    ok(d[0] === 'Main, second choice' && d[1].startsWith(TWO + '/NIGHT_MARKET/') && d[d.length - 1] === HINT, 'the first away: "' + d[0] + '", ' + d[1] + ', "' + d[d.length - 1] + '"');
    ok(b[0] === 'Backup' && !b.some(t => /one drive/.test(t)), 'the backup is on another drive: no more is said');
    await go(page);
    ok(starts(page).length === n && starts(page).every(p => p === TWO + '/NIGHT_MARKET') && !everywhere(page).includes(ONE), 'every copy goes to the second, the first is in no call');
    ok(lines(page).filter(t => t === WAS).length === 1, 'the result says it once: "' + WAS + '"');
  }

  console.log('\n3: the first plugged in while the setup is open');
  for (const behind of [false, true]) {
    const slow = held(); let wait = false;
    const page = await open({ one: 'away', two: 'here' }, { api: () => ({ projectCardCheck: async () => { if (wait) await slow.p; return { perDay: {}, skipKeysByDay: {}, totalIngested: 0 }; } }) });
    const su = P(page).su;
    dayClick(page, '2026-12-22'); dayClick(page, '2026-12-19'); step(page, 'day', 1); step(page, 'day', 1);   // 21 Dec, Day06
    su.destMissing = TWO + '/NIGHT_MARKET';
    if (behind) page.fire('#btn-settings', 'click');
    const reads = page.calledWith('projectsList').length; wait = true;
    await page.plug({ one: 'here' });
    if (!behind) await page.settle(450);
    if (!behind) ok(page.el('su-go').disabled && reason(page) === 'Reading the project.', 'Offload is off until the project is read there');
    slow.release(); await page.settle(20);
    ok(page.calledWith('projectsList').length === reads + 1 && su.destMissing === '', (behind ? 'behind Settings: ' : '') + 'the list is read again, "not reachable" is over');
    if (behind) { page.fire('#btn-back', 'click'); await page.settle(20); }
    ok(dest(page, 0)[0] === 'Main' && dest(page, 0)[1].startsWith(ONE) && su.ticked.join() === '2026-12-21' && su.dayNo === 6 && !page.el('su-go').disabled && reason(page) === '', 'the first is on screen; the tick and Day06 stay');
  }
  {
    // A name typed, and the list that answers late.
    const late = held(); let slow = false;
    const page = await open({ one: 'away', two: 'here' }, { prefs: { lastProject: '' }, api: () => ({ projectsList: async () => { if (slow) await late.p; return [{ name: 'NIGHT_MARKET' }]; } }) });
    page.el('su-new-client').value = 'ACME'; page.el('su-new-client').setSelectionRange = () => {}; page.fire('#su-new-client', 'input');
    await page.settle(350); const name = P(page).su.projectName;
    P(page).prefs.lastProject = 'NIGHT_MARKET'; slow = true;
    await page.plug({ one: 'here' }); late.release(); await page.settle(20);
    ok(/_ACME$/.test(name) && P(page).su.projectName === name && P(page).su.projectMode === 'new' && dest(page, 0)[1].startsWith(ONE + '/' + name), 'a typed name stays, on the first drive (' + dest(page, 0)[1] + ')');
  }
  {
    // A project picked before the list of this setup has answered (open point of round 6b).
    const late = held(); let n = 0;
    const page = await open({ one: 'here', two: 'here' }, { prefs: { projectsRoot2: '' }, api: () => ({ projectsList: async () => { if (++n === 2) await late.p; return [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }]; } }) });
    page.fire('#su-close', 'click'); page.get('openSetup')(SND, false); await page.settle(5);
    page.fire('#su-project-btn', 'click');
    page.el('su-project-list').children.find(li => li.children[0].textContent === 'OTHER').listeners.click[0]({ stopPropagation() {} });
    late.release(); await page.settle(50);
    ok(P(page).su.projectName === 'OTHER' && page.el('su-project-text').textContent === 'OTHER', 'a project picked before the list has answered is not replaced by the last one');
  }
  {
    // Two reads of the list, the first answers last.
    const late = held(); let n = 0; const page = await open({ one: 'here', two: 'here' }, { api: () => ({ projectsList: async () => { const k = ++n; if (k === 2) await late.p; return [{ name: 'NIGHT_MARKET' }, { name: 'READ_' + k }]; } }) });
    page.get('rereadList')(P(page).su); page.get('rereadList')(P(page).su); await page.settle(5); late.release(); await page.settle(20);
    ok(n === 3 && P(page).projects.some(p => p.name === 'READ_3'), 'an older answer does not replace the newer list (' + P(page).projects.map(p => p.name).join(', ') + ')');
  }
  {
    // The last project in another spelling, as the other drive has it.
    const page = await open({ one: 'here', two: 'here' }, { prefs: { lastProject: 'Night_Market', autoStart: true } });
    ok(P(page).su.projectName === 'NIGHT_MARKET', 'auto-start on: the last project is found in capitals too');
    const plain = await open({ one: 'here', two: 'here' }, { pick: false }), other = await open({ one: 'here', two: 'here' }, { pick: false, prefs: { lastProject: 'Night_Market' } });
    ok(isNew(plain) && isNew(other) && dest(plain, 0)[0] === 'Main', 'off: a new project in any spelling, with a second choice too');
  }
  for (const auto of [false, true]) {
    // Card A's project answer, with a new decision, comes when card B's setup is open and its list is still on its way.
    const state = held(), list = held(); let a = false, b = false;
    const page = await open({ one: 'away', two: 'here' }, { card: CAM, prefs: { autoStart: auto }, api: () => ({ projectsList: async () => { if (b) await list.p; return [{ name: 'NIGHT_MARKET' }]; }, projectState: async (name) => { if (a) { a = false; await state.p; } return { name, exists: true, path: '/x', backupPath: '', days: {}, byLetter: {}, cameras: {}, drive: page.now() }; } }) });
    a = true; page.get('loadProject')(false); await page.settle(5);
    page.fire('#su-close', 'click'); b = true; page.get('openSetup')(SND, false); await page.settle(5);
    page.w.one = 'here'; state.release(); await page.settle(10); list.release(); await page.settle(100);
    ok(P(page).su.card.path === SND.path && (auto ? P(page).su.projectName === 'NIGHT_MARKET' && !page.el('su-go').disabled : isNew(page)) && dest(page, 0)[1].startsWith(ONE), 'a late answer for the card before: the next card ' + (auto ? 'keeps the last project (auto-start on)' : 'stays on New project'));
  }
  {
    const page = await open({ one: 'away', two: 'here' }, { prefs: { lastProject: '' } });
    ok(dest(page, 0)[0] === 'Main, second choice' && page.calledWith('mainDrive').length >= 1 && !page.calledWith('projectState').length, 'a new project without a name: the decision is asked and drawn all the same');
  }

  for (const [title, from, to, first, then, line] of [['4: the first plugged in', 'away', 'here', TWO, ONE, NOW1], ['5: the first unplugged', 'here', 'away', ONE, TWO, NOW2]]) {
    console.log('\n' + title + ' between the last drawing and the press');
    for (const how of ['the press finds it', 'main says it while the press is checked']) {
      const gate = held();
      const page = await open({ one: from, two: 'here' }, { api: (w) => (how === 'the press finds it' ? {} : { checkPaths: async (l) => { await gate.p; return l.map(() => ({ ok: true })); } }) });
      ok(dest(page, 0)[1].startsWith(first), how + ': ' + first + ' is on screen');
      if (how === 'the press finds it') { page.w.one = to; await go(page); page.events.onMainDrive(page.now()); }
      else { page.fire('#su-go', 'click'); await page.settle(5); await page.plug({ one: to }); gate.release(); }
      await page.settle(400);
      ok(starts(page).length === 0 && P(page).screen === 'setup' && P(page).run === null && !page.calledWith('projectRememberCamera').length, 'no copy');
      ok(dest(page, 0)[1].startsWith(then) && reason(page) === line && !page.el('su-go').disabled, 'the other folder is on screen, and why, after all has settled: "' + reason(page) + '"');
      await page.get('loadProject')(false); await page.settle(200);
      ok(reason(page) === line, 'the project read once more: still there');
      const again = await open({ one: from, two: 'here' }); again.w.one = to; await go(again); step(again, 'roll', 1);
      ok(reason(again) === '', 'a change takes it away');
      const other = await open({ one: from, two: 'here' }); other.w.one = to; await go(other); const had = reason(other); pickProject(other, 'OTHER'); await other.settle(20); ok(had === line && reason(other) === '', 'so does another project');
      const typed = await open({ one: from, two: 'here' }, { prefs: { lastProject: '' } }), key = async (t) => { typed.el('su-new-client').value = t; typed.el('su-new-client').setSelectionRange = () => {}; typed.fire('#su-new-client', 'input'); await typed.settle(400); };
      await key('ACME'); typed.w.one = to; await go(typed); const said = reason(typed); await key('ACMES'); ok(said === line && reason(typed) === '', 'and a typed name');
      await go(page);
      ok(starts(page).length === 3 && starts(page).every(p => p === then + '/NIGHT_MARKET') && lines(page).includes(WAS) === (then === TWO), 'the second press copies there');
    }
  }
  {
    // The line must not outlive the drives it speaks of.
    const page = await open({ one: 'away', two: 'here' }); page.w.one = 'here'; await go(page);
    await page.plug({ one: 'away' });
    ok(reason(page) === '' && dest(page, 0)[0] === 'Main, second choice', 'the first gone again before the next press: "connected now" is not said any more');
    const other = await open({ one: 'here', two: 'here' }, { api: () => ({ checkPaths: async (l) => { await new Promise(() => {}); } }) });
    other.fire('#su-go', 'click'); await other.settle(5); await other.plug({ two: 'away' });
    ok(starts(other).length === 0, 'only the second choice went while a press was checked: that press does not start');
  }

  {
    // Something is changed on screen while main looks at the drives for a press.
    const gate = held();
    const page = await open({ one: 'away', two: 'here' }, { api: (w) => ({ projectEnsure: async () => { await gate.p; return { ok: false, paths: [], error: '', drive: page.now() }; } }) });
    page.w.one = 'here'; page.fire('#su-go', 'click'); await page.settle(5); step(page, 'roll', 1); gate.release(); await page.settle(300);
    ok(!starts(page).length && dest(page, 0)[1].startsWith(ONE) && !page.el('su-go').disabled, 'a number stepped while the press asks: the answer about the drives is not lost');
  }

  console.log('\n6: drives that change during an offload');
  {
    const gate = held(); let n = 0;
    const page = await open({ one: 'away', two: 'here' }, { api: () => ({ startCopy: async (p) => { if (++n === 1) await gate.p; return DONE(p, n === 2 ? STOP : {}); } }) });
    await go(page, 50); await page.plug({ one: 'here' }); gate.release(); await page.settle(300);
    ok(P(page).screen === 'done' && n === 2 && starts(page).every(p => p === TWO + '/NIGHT_MARKET') && lines(page).includes(WAS), 'the first plugged in during the first of three rolls: the second goes where the first went');
    await page.plug({ two: 'nofolder' }); await page.plug({ two: 'here' });
    ok(P(page).screen === 'done' && lines(page).includes(WAS), 'on the result nothing changes');
    page.fire('#dn-resume', 'click'); await page.settle(300);
    ok(n === 4 && starts(page).every(p => p === TWO + '/NIGHT_MARKET') && lines(page).includes(WAS), 'Resume with the first connected: the stopped roll and the last one, on the drive the offload began on');
    ok(!everywhere(page).includes(ONE), 'the first is in no call');
  }

  console.log('\n7: nothing starts');
  for (const [one, two, why] of [['nofolder', 'here', 'RAID is connected, but the folder FOOTAGE is not on it. Choose the projects folder again in Settings.'], ['away', 'away', 'Neither RAID nor SHUTTLE is connected.'], ['away', 'nofolder', 'RAID is not connected, and the second choice OVERFLOW was not found.']]) {
    const page = await open({ one, two });
    ok(page.el('su-go').disabled && reason(page) === why && dest(page, 0)[1].startsWith(ONE), one + ' / ' + two + ': Offload is off, "' + why + '"');
    await go(page); ok(!page.calledWith('projectEnsure').length && !starts(page).length, 'a press starts nothing');
    const at = await open({ one: 'here', two: 'here' }); Object.assign(at.w, { one, two }); await go(at);
    ok(!starts(at).length && at.el('su-go').disabled && reason(at) === why, 'the same when the press finds it');
  }

  console.log('\n8: no second choice');
  {
    const page = await open({ one: 'away', two: 'here' }, { prefs: { projectsRoot2: '' } });
    ok(dest(page, 0).length === 3 && dest(page, 0)[0] === 'Main' && dest(page, 0)[1].startsWith(ONE), 'the setup as before');
    await go(page);
    ok(page.calledWith('projectEnsure')[0].args.length === 2 && starts(page).every(p => p === ONE + '/NIGHT_MARKET') && starts(page).length === 3 && !page.calledWith('mainDrive').length && lines(page).length === 0, 'the same calls, the same words; main is never asked which drive');
  }

  console.log('\n9: auto-start');
  for (const [one, counts] of [['here', true], ['away', false]]) {
    let t = '', page = null;
    page = await open({ one, two: 'here' }, { card: CAM, prefs: { autoStart: true }, api: () => ({ cardDays: async () => Object.assign({}, CARD_DAYS, { days: [D(t, 2)], latestDay: t }),
      projectState: async (name) => ({ name, exists: true, path: '/x', backupPath: '/y', days: {}, byLetter: { A: 4 }, cameras: { 'Sony FX3': 'A' }, drive: page ? page.now() : null }) }) });
    page.get('stopCountdown')();
    t = page.get('today')(); page.fire('#su-close', 'click');
    await page.get('openSetup')(CAM, true);
    ok((P(page).su.countdown === 10) === counts && P(page).su.projectExists, 'the first ' + one + ': ' + (counts ? 'it counts down' : 'no countdown, Offload waits for a press') );
    ok(counts || !page.el('su-go').disabled, 'and Offload can be pressed');
    if (counts) { await page.plug({ one: 'away' }); ok(P(page).su.countdown === 0 && !P(page).su.countdownTimer && !starts(page).length, 'the first unplugged during the countdown: it stops'); }
  }

  for (const [what, camera, autoStart, counts] of [['on, a camera the project remembers', CAM.camera, true, true], ['off, the same camera', CAM.camera, false, false], ['on, a camera nobody knows', null, true, false], ['on, a camera new to the project', { brand: 'DJI', model: 'Osmo' }, true, false]]) {
    // On one drive only: with all of it offloaded nothing would count down.
    let t = '', page = null; const card = Object.assign({}, CAM, { camera });
    page = await open({ one: 'here', two: 'here' }, { card, prefs: { autoStart }, api: () => ({ cardDays: async () => Object.assign({}, CARD_DAYS, { days: [D(t, 2)], latestDay: t }), projectCardCheck: async () => ({ perDay: {}, skipKeysByDay: {}, totalIngested: 0, totalOnSomeDrives: 2, cameraRolls: [{ letter: 'B', n: 1, files: 2, made: '' }] }),
      projectState: async (name) => ({ name, exists: true, path: '/x', backupPath: '/y', days: {}, byLetter: { A: 4, B: 1 }, cameras: { 'Sony FX3': 'A' }, drive: page ? page.now() : null }) }) });
    page.get('stopCountdown')(); t = page.get('today')(); page.fire('#su-close', 'click');
    await page.get('openSetup')(card, true); const n = P(page).su.countdown; if (!autoStart) await pickLast(page);
    ok((n === 10) === counts && page.el('su-roll').textContent === 'B002', 'auto-start ' + what + ', its files in B001: ' + (counts ? 'it counts down' : 'no countdown') + ', ' + page.el('su-roll').textContent);
    page.get('stopCountdown')(); page.fire('#su-close', 'click');
  }

  {
    const page = await open({ one: 'here', two: 'here' }, { card: CAM });
    page.w.one = 'away'; await page.get('startOffload')(false, true); await page.settle(300); await go(page);
    ok(starts(page).length === 1 && page.calledWith('startCopy')[0].args[0].options.offload.autoStarted === false, 'a countdown that ran out on another drive, then a press: not "started automatically"');
  }

  console.log('\nwhat a press was refused for, in one place');
  {
    let made = false; const hit = held(); let n = 0;
    const page = await open({ one: 'here', two: 'here' }, { prefs: { projectsRoot2: '' }, api: () => ({ projectEnsure: async () => (made ? { ok: true, paths: ['/r'] } : { ok: false, paths: [], error: 'disk full' }), diskFree: async () => ({ free: 1 }),
      checkRollCollision: async () => { if (++n === 2) await hit.p; return null; } }) });
    step(page, 'roll', 1); await page.settle(200);          // a collision question that is still open
    await go(page, 20);
    const why = 'The project folder could not be made: disk full';
    ok(reason(page) === why, '"' + why + '"');
    hit.release(); await page.settle(20); ok(reason(page) === why, 'the late collision answer does not wipe it');
    page.events.onIngestBusy(true); page.events.onIngestBusy(false); ok(reason(page) === why, 'nor another offload that came and went');
    made = true; await go(page, 20);
    ok(page.el('su-space').hidden === false && reason(page) === '', 'the next press asks about the room: the old line is gone');
  }

  {
    const page = await open({ one: 'here', two: 'here' }, { prefs: { projectsRoot2: '' }, api: () => ({ projectEnsure: async () => ({ ok: false, paths: [], error: 'disk full' }) }) });
    await go(page, 20); const said = reason(page); page.fire('#btn-settings', 'click'); page.fire('#btn-back', 'click'); await page.settle(200);
    ok(/disk full/.test(said) && reason(page) === said, 'no folder was missing: the project read again does not take the reason away');
  }

  console.log('\nSettings');
  {
    const page = await open({ one: 'here', two: 'here' }, { api: () => ({ checkPaths: async (l) => l.map((x, i) => ({ ok: i !== 1 })), browseFolderHeld: async () => '/Volumes/NEW/FOOTAGE' }) });
    await go(page); const said = reason(page);
    page.fire('#btn-settings', 'click'); page.fire('#st-root-btn', 'click'); await page.settle(20); page.fire('#btn-back', 'click'); await page.settle(20);
    ok(/is not reachable/.test(said) && reason(page) === '' && !page.el('su-go').disabled, 'a folder that was not reachable, another one chosen: Offload is on again');
  }
  {
    let pick = ''; const page = await open({ one: 'here', two: 'here' }, { api: () => ({ browseFolderHeld: async () => pick }) });
    page.fire('#btn-settings', 'click');
    const hint = () => page.el('st-root2-hint').textContent, at = (row) => page.el('st-' + row + '-hint').textContent, pf = () => P(page).prefs;
    const choose = async (id, folder) => { pick = folder; page.fire(id, 'click'); await page.settle(20); };
    ok(page.el('st-root2').children.map(c => c.textContent).join('') === TWO && !page.el('st-root2-rm').hidden && hint() === '', 'the second choice, with nothing to say about it');
    await choose('#st-root2-btn', ONE + '/'); ok(pf().projectsRoot2 === TWO && hint() === 'That is the projects folder already. Choose another folder.', '"' + hint() + '"');
    await choose('#st-root2-btn', BACK); ok(pf().projectsRoot2 === TWO && hint() === 'That is the backup folder. Choose another folder.', '"' + hint() + '"');
    await choose('#st-root-btn', TWO); ok(pf().projectsRoot === ONE && /^That is the second choice already\./.test(at('root')) && hint() === '' && at('backup') === '', 'the projects folder picked where the second is: refused in its own row, "' + at('root') + '"');
    await choose('#st-backup-btn', TWO.toLowerCase().replace('/volumes', '/Volumes')); ok(pf().backupRoot === BACK && /^That is the second choice already\./.test(at('backup')) && hint() === '' && at('root') === '', 'the backup folder there: refused in its row, and the row before says nothing any more');
    await choose('#st-root2-btn', '/Volumes/RAID/B'); ok(pf().projectsRoot2 === '/Volumes/RAID/B' && hint() === 'On the same drive as the projects folder, so it is away when that one is.', '"' + hint() + '"');
    await choose('#st-backup-btn', '/Volumes/RAID/B'); ok(at('backup') !== '' && hint() === 'On the same drive as the projects folder, so it is away when that one is.', 'a backup folder refused: the second choice keeps its own hint');
    await choose('#st-root2-btn', '/Volumes/BACKUP/B'); ok(at('backup') === '' && hint() === 'On the same drive as the backup folder: when this one is used, both copies are on one drive.', '"' + hint() + '"');
    await page.plug({ one: 'away' }); page.fire('#btn-back', 'click'); await page.settle(20);
    ok(dest(page, 1).includes('Main and backup are on one drive now. Two drives before formatting is the norm.'), 'and in use, the setup says it under the backup');
    page.fire('#btn-settings', 'click'); await choose('#st-root2-btn', TWO);
    ok(hint() === 'RAID is not connected: offloads go here now.', '"' + hint() + '"');
    await page.plug({ one: 'here' }); ok(hint() === '', 'the first plugged in while Settings are open: gone');
    await choose('#st-root-btn', '/Users/x/FOOTAGE'); ok(hint() === 'Not used now: the projects folder is on this Mac, which is always connected.', '"' + hint() + '"');
    { const HD = '/Volumes/Macintosh HD/F', two = pf().projectsRoot2; ok(page.get('secondHint')({ projectsRoot: HD, projectsRoot2: two }, { first: { folder: HD, mac: true }, second: { folder: two } }, '') === hint(), 'the same through the link of the Mac\'s own disk'); }
    page.fire('#st-root2-rm', 'click'); await page.settle(20);
    ok(pf().projectsRoot2 === '' && page.el('st-root2').textContent === 'None' && page.el('st-root2-rm').hidden && hint() === '', 'removed: None');
    page.fire('#btn-back', 'click'); await page.settle(20);
    ok(dest(page, 0)[0] === 'Main' && dest(page, 0)[1].startsWith('/Users/x/FOOTAGE/'), 'and the setup is that of one folder');
  }

  {
    // The second choice was set first; the projects folder is picked on the first screen.
    let pick = TWO; const page = await open({ one: 'here', two: 'here' }, { prefs: { projectsRoot: '' }, api: () => ({ browseFolderHeld: async () => pick }) });
    page.fire('#su-close', 'click'); const hint = () => page.el('idle-root-hint').textContent;
    page.fire('#idle-set-root', 'click'); await page.settle(20);
    ok(P(page).prefs.projectsRoot === '' && hint() === 'That is the second choice already. Choose another folder.', 'refused on the first screen too, with a word: "' + hint() + '"');
    page.fire('#btn-settings', 'click'); ok(page.el('st-root-hint').textContent === hint() && page.el('st-root2-hint').textContent === '', 'and in Settings, opened to see why, in the row of the projects folder');
    page.fire('#btn-back', 'click'); pick = ONE; page.fire('#idle-set-root', 'click'); await page.settle(20);
    ok(P(page).prefs.projectsRoot === ONE && hint() === '', 'another folder: taken');
  }

  console.log('\n7c, R6: the mount event of the drive that a press has just found');
  for (const [what, press] of [['a press found the drive', true], ['no press', false]]) {
    const gate = held(); let gone = true, slow = false;
    const page = await open({ one: 'here', two: 'here' }, { prefs: { projectsRoot2: '' }, api: () => ({ checkPaths: async (l) => l.map(() => ({ ok: !gone })),
      projectState: async (name) => ({ name, exists: true, path: ONE + '/' + name, backupPath: BACK + '/' + name, days: {}, byLetter: { S: gone ? 2 : 7 }, cameras: {}, missing: gone ? [BACK] : [] }),
      projectCardCheck: async () => { if (slow) await gate.p; return { perDay: {}, skipKeysByDay: {}, totalIngested: 0 }; } }) });
    gone = false; slow = true; if (press) { page.fire('#su-go', 'click'); await page.settle(20); }
    const had = reason(page); page.events.onVolumesChanged(); await page.settle(20); const then = reason(page); slow = false; gate.release(); await page.settle(3000);
    const CHANGED = 'The drives have changed. Check the numbers and press Offload.', want = press ? CHANGED : '';
    ok(had === want && then === want && reason(page) === want && !page.el('su-go').disabled && page.get('rollsOf')(P(page).su)[0].roll === 'S008' && !starts(page).length, what + ': ' + (press ? 'the reason stands to the end of the reading and after it' : 'the new numbers, and no reason'));
    if (press) { step(page, 'roll', 1); ok(reason(page) === '', 'a change takes it away'); }
  }

  console.log('\n7c, R7: the list and the mount events, without a second choice');
  for (const auto of [false, true]) {
    // The mount event of the card itself comes right after the card.
    const page = await open({ one: 'here', two: 'here' }, { prefs: { projectsRoot2: '', autoStart: auto }, api: () => ({ cardDays: async () => { await new Promise(r => setTimeout(r, 20)); return CARD_DAYS; } }) });
    await page.settle(100); page.fire('#su-close', 'click'); const n = page.calledWith('projectCardCheck').length;
    page.events.onCardInserted(CAM); page.events.onVolumesChanged(); await page.settle(3000);
    const checks = page.calledWith('projectCardCheck').length - n;
    ok(P(page).su.card.path === CAM.path && (auto ? checks === 1 && P(page).su.projectName === 'NIGHT_MARKET' && !page.el('su-go').disabled : checks === 0 && isNew(page)), 'a card\'s own mount event: ' + (auto ? 'the project proposed (auto-start on) is compared with the card once' : 'still New project, no project is compared with the card') + ' (' + checks + ')');
  }
  for (const auto of [false, true]) for (const where of ['the card is read', 'Settings are open']) {
    // The drive is mounted, and its folder answers a moment later.
    const slow = held(); let there = false;
    const page = await open({ one: 'here', two: 'here' }, { prefs: { projectsRoot2: '', autoStart: auto }, api: () => ({ cardDays: async () => { if (where === 'the card is read') await slow.p; return CARD_DAYS; }, projectsList: async () => (there ? [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }] : []) }) });
    if (where === 'Settings are open') page.fire('#btn-settings', 'click');
    page.events.onVolumesChanged(); await page.settle(300); there = true;
    if (where === 'the card is read') await page.settle(2600);   // longer than the second look waits
    slow.release(); if (where === 'Settings are open') page.fire('#btn-back', 'click'); await page.settle(3500);
    ok(P(page).projects.length === 2 && (auto ? P(page).su.projectName === 'NIGHT_MARKET' : isNew(page)), (auto ? 'auto-start on, ' : '') + where + ', the folder answers after the event: the list is read once more (' + P(page).projects.map(p => p.name).join(', ') + ')');
  }

  await real();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

// ── The real main process behind the page ───────────────────────────────────
async function real() {
  console.log('\nthe real main process, temporary folders for the drives');
  const H = require('./lib/harness');
  let more = [];     // other volumes beside the card
  // Its real path, as /Volumes is: the temporary folder is behind a link on a Mac.
  const VOL = fs.realpathSync.native(H.fresh('Volumes')), mounted = new Set(['RAID', 'SHUTTLE', 'BACKUP']);
  // A mounted volume is on a device of its own; a folder not in the set is a leftover.
  M.disk.volumes = VOL;
  M.disk.lstat = async (p) => { const st = await fs.promises.lstat(p); if (path.dirname(p) === VOL && mounted.has(path.basename(p))) st.dev = -1; return st; };
  const cardVol = { name: 'CARD', label: 'CARD', path: '', isSystem: false, isNetwork: false, fsType: 'sdcard', totalSize: 64e9, camera: { brand: 'Sony', model: 'FX3' } };
  require('../src/main/volumes').getMountedVolumes = async () => [cardVol].concat(more);
  // What diskutil says of a volume: Removable, Fixed or nothing for those in these sets.
  const U = require('../src/main/util'), exec = U.tryExecFile, fixed = new Set(), silent = new Set();
  U.tryExecFile = async (cmd, a, ...r) => (cmd === 'diskutil' && a[0] === 'info' ? (silent.has(path.basename(a[1])) ? '' : '   Removable Media:           ' + (fixed.has(path.basename(a[1])) ? 'Fixed' : 'Removable') + '\n') : exec(cmd, a, ...r));
  const { call, made } = H.loadMain({ ready: true });
  await new Promise(r => setTimeout(r, 30));
  const F = (n) => { const d = path.join(VOL, n, 'FOOTAGE'); fs.mkdirSync(d, { recursive: true }); return d; };
  const one = F('RAID'), two = F('SHUTTLE'), back = F('BACKUP');
  const T = new Date(2026, 11, 22, 14, 0, 0);
  // Whole clips and recordings: the damage check looks at every copy.
  const FILES = require('./lib/media'), SOUND = require('./lib/wav');
  const card = cardVol.path = H.fresh('CARD');
  FILES.writeCard(card, [1, 2].map(n => ({ name: 'CLIP/C000' + n + '.MP4', data: FILES.makeMp4({ seed: n }), mtime: T })));
  await call('offload-prefs-save', { projectsRoot: one, projectsRoot2: two, backupRoot: back, verifyLevel: 'verify', lastProject: 'NIGHT_MARKET' });
  // Names, sizes and dates of everything under a folder, the folder itself included.
  const tree = (d) => [d].concat(fs.readdirSync(d, { recursive: true }).sort().map(x => path.join(d, x))).map(p => { const s = fs.lstatSync(p); return path.relative(VOL, p) + '|' + s.size + '|' + s.mtimeMs; }).join('\n');
  const N = { offloadPrefsLoad: 'offload-prefs-load', offloadPrefsSave: 'offload-prefs-save', mainDrive: 'main-drive-now', projectsList: 'projects-list', projectState: 'project-state', projectCardCheck: 'project-card-check',
    projectEnsure: 'project-ensure', pickedCard: 'picked-card', projectRememberCamera: 'project-remember-camera', cardDays: 'card-days', checkRollCollision: 'check-roll-collision', startCopy: 'start-copy', offloadFinish: 'offload-finish', offloadFinishRun: 'offload-finish-run' };
  const pages = [];
  // What main sends to the panel's window reaches the page that is open.
  const popover = made.windows.find(w => /popover/.test(String(w.file || '')));
  popover.webContents.send = (ch, d) => { if (ch === 'main-drive' && pages.length) pages[pages.length - 1].events.onMainDrive(d); if (ch === 'volumes-changed' && pages.length) pages[pages.length - 1].events.onVolumesChanged(); };
  // The first ready() after a load picks the last project used, as the operator does; not with pick: false.
  const load = async (over, pick) => {
    const api = { cardFacts: async () => ({ files: 2, bytes: 9000 }), checkPaths: async (l) => l.map(x => ({ ok: fs.existsSync(x.path) })), diskFree: async () => ({ free: 1e15 }) };
    for (const [k, ch] of Object.entries(N)) api[k] = (...a) => call(ch, ...a);
    const page = await PP.load({ api: Object.assign(api, over || {}) }); pages.push(page); page.toPick = pick !== false;
    page.events.onCardInserted(cardVol); return page;
  };
  const until = async (page, f, what) => { for (let i = 0; i < 400 && !f(); i++) await new Promise(r => setTimeout(r, 25)); if (!f()) throw new Error('waited in vain for ' + what); await new Promise(r => setTimeout(r, 60)); };
  const read = (page) => until(page, () => P(page).su && P(page).su.days && !P(page).su.reading, 'the setup');
  const ready = async (page) => { await read(page); if (!page.toPick) return; page.toPick = false; await pickLast(page); await read(page); };
  const done = (page) => until(page, () => P(page).screen === 'done' && P(page).done.finish, 'the result');
  const name = async (page, client) => { page.el('su-new-client').value = client || 'ACME'; page.el('su-new-client').setSelectionRange = () => {}; page.fire('#su-new-client', 'input'); await new Promise(r => setTimeout(r, 100)); await ready(page); };
  const roll = (root, r, day) => { const p = fs.readdirSync(root)[0]; return !!p && fs.existsSync(path.join(root, p, '20261222_' + day, 'Camera_Media', r[0] + '_CAM', r, 'CLIP', 'C0001.MP4')); };

  let page = await load(); await ready(page); await name(page);
  let was = tree(two);
  page.fire('#su-go', 'click'); await done(page);
  ok(P(page).done.summary.kind === 'verified' && roll(one, 'A001', 'Day01') && roll(back, 'A001', 'Day01'), 'both connected: A001 on RAID and on the backup, verified');
  ok(tree(two) === was, 'the second choice is as it was before: names, sizes and dates');
  const PROJ = fs.readdirSync(one)[0];

  // 7e: the next card, with that project in the menu.
  was = tree(VOL); page = await load({}, false); await ready(page); page.fire('#su-go', 'click'); await new Promise(r => setTimeout(r, 80));
  ok(isNew(page) && P(page).prefs.lastProject === PROJ && P(page).projects.some(p => p.name === PROJ) && page.el('su-new-date-text').textContent === '2026-12-22' && P(page).su.dayNo === 1 && !page.calledWith('startCopy').length && tree(VOL) === was, 'the next card after it: New project, 2026-12-22, Day01, Offload off, nothing made on any drive; ' + PROJ + ' is in the menu');
  page.fire('#su-close', 'click');

  // The first goes; its mount point stays behind as a plain folder, with something in it.
  mounted.delete('RAID'); was = tree(path.join(VOL, 'RAID'));
  page = await load(); await ready(page);
  ok(page.el('su-roll').textContent === 'A002' && P(page).su.dayNo === 1 && P(page).su.letterSource === 'roll' && dest(page, 0)[0] === 'Main, second choice' && P(page).su.ticked.length === 1 && P(page).su.check.totalIngested === 0, 'RAID away, the second empty: A002, Day01, letter A, from its roll on the backup, the number from there and this Mac\'s history; a copy on RAID does not count as offloaded');
  // A full window ingest of that day on the choice not used: the Day report has it too.
  await call('history-local-append', [{ ts: Date.now(), rec: { n: 'B009', card: 'B009', folder: '20261222_Day01/Camera_Media/B_CAM/B009', rclass: 'r-ok', modeClass: 'm-pro', result: 'OK', files: 7, bytes: 7000, cam: 'Sony VENICE', date: '22.12.2026 15:00', fileList: [] }, dests: [{ name: 'RAID', path: path.join(one, PROJ) }] }]);
  // It comes back between the press and the camera memory.
  const orig = N.projectRememberCamera; let remembered;
  page.fire('#su-close', 'click');
  page = await load({ projectRememberCamera: async (...a) => { mounted.add('RAID'); remembered = await call(orig, ...a); return remembered; } });
  await ready(page); page.fire('#su-go', 'click'); await done(page);
  ok(roll(two, 'A002', 'Day01') && lines(page).includes('RAID was not connected: the main copy is on SHUTTLE.'), 'A002 is on SHUTTLE, and the result says so');
  ok(remembered === true && fs.existsSync(path.join(two, PROJ, '.offload.json')) && tree(path.join(VOL, 'RAID')) === was, 'the camera memory went there too, with RAID back meanwhile: RAID is as it was');
  const day = fs.readFileSync(path.join(two, PROJ, '20261222_Day01', 'Reports', '20261222_Day01_report.html'), 'utf8');
  ok(day.includes('Main (RAID): ') && day.includes('Main (SHUTTLE): '), 'the Day report says which drive each roll is on');
  ok(day.includes('B009'), 'and lists the full window ingest on RAID');

  // Both are there: the numbers go on, and what was offloaded to SHUTTLE is not "offloaded".
  was = tree(two); page = await load(); await ready(page);
  ok(page.el('su-roll').textContent === 'A003' && dest(page, 0)[1].startsWith(one), 'both connected again: A003, on RAID');
  ok(P(page).su.ticked.length === 0 && P(page).su.check.totalIngested === 2, 'the card is on RAID and the backup since A001: its date comes unticked');
  dayClick(page, '2026-12-22');
  // The press finds RAID gone, through the real project-ensure.
  const before = tree(VOL); mounted.delete('RAID');
  page.fire('#su-go', 'click'); await until(page, () => /not connected any more/.test(reason(page)), 'the reason'); await ready(page);
  ok(tree(VOL) === before && P(page).screen === 'setup' && dest(page, 0)[1].startsWith(two), 'RAID unplugged before the press: nothing is made anywhere, SHUTTLE is on screen');
  // The card watch scans, and main tells the panel by itself.
  mounted.add('RAID'); await call('cards-refresh'); await until(page, () => dest(page, 0)[1].startsWith(one), 'RAID on screen'); await ready(page);
  ok(reason(page) === '' && !page.el('su-go').disabled, 'RAID plugged in: after the scan main tells the panel, RAID is on screen');
  // The page learns from a project it reads, before any scan, that RAID went.
  mounted.delete('RAID'); page.fire('#btn-settings', 'click'); page.fire('#btn-back', 'click'); await until(page, () => dest(page, 0)[1].startsWith(two), 'SHUTTLE on screen');
  mounted.add('RAID'); await call('cards-refresh'); await until(page, () => dest(page, 0)[1].startsWith(one), 'RAID back on screen'); await ready(page);
  ok(!page.el('su-go').disabled, 'RAID gone and back, the page told of the first only by a project it read: the scan after it is still announced');
  const told = popover.webContents.send; let n = 0; popover.webContents.send = (ch, d) => { if (ch === 'main-drive') n++; told(ch, d); };
  await call('cards-refresh'); await call('cards-refresh'); await new Promise(r => setTimeout(r, 60));
  ok(n === 0, 'scans that find the same: nothing is sent');
  page.fire('#su-go', 'click'); await done(page);
  ok(roll(one, 'A003', 'Day01') && tree(two) === was, 'A003 is on RAID, and SHUTTLE is as it was');
  // The names of both choices, and what is on neither.
  fs.mkdirSync(path.join(two, 'ONLY_TWO')); fs.mkdirSync(path.join(two, 'Night Shoot'));
  const list = (await call('projects-list')).map(x => x.name);
  ok([PROJ, 'ONLY_TWO', 'Night Shoot'].every(x => list.includes(x)) && list.length === new Set(list).size, 'the list has the projects of both, each once (' + list.join(', ') + ')');
  const st = await call('project-state', 'Night Shoot'), mk = await call('project-ensure', 'Night Shoot', card, one);
  ok(st.name === 'Night Shoot' && st.exists === false && mk.ok === true && fs.existsSync(path.join(one, 'Night Shoot')), 'a project of the second whose name has a space can be used on the first');
  // RAID goes away during a copy: that roll's number and Shooting Day are used.
  const unplug = () => { fs.renameSync(path.join(VOL, 'RAID'), path.join(H.TMP, 'RAID-away')); mounted.delete('RAID'); };
  const plugIn = () => { fs.renameSync(path.join(H.TMP, 'RAID-away'), path.join(VOL, 'RAID')); mounted.add('RAID'); };
  const cut = (r) => r.map(x => (x.destPath.startsWith(VOL) && x.destPath.includes('/RAID/') ? Object.assign({}, x, { success: false, errors: 1, errorList: [{ file: 'CLIP/C0002.MP4', error: 'ENXIO' }] }) : x));
  const shoot = (...days) => { fs.rmSync(card, { recursive: true, force: true }); FILES.writeCard(card, days.map(d => ({ name: 'D' + d + '/C' + d + '.' + (cardVol.camera.audio ? 'WAV' : 'MP4'), data: cardVol.camera.audio ? SOUND.makeWav({ dataBytes: 3000 + 2 * d }) : FILES.makeMp4({ seed: d }), mtime: new Date(2026, 11, d, 14) }))); };
  await call('offload-prefs-save', { backupRoot: '' });
  shoot(23); page = await load({ startCopy: async (o) => { const r = await call('start-copy', o); unplug(); return cut(r); } }); await ready(page);
  const at = [page.el('su-roll').textContent, P(page).su.dayNo].join(' Day');
  page.fire('#su-go', 'click'); await done(page);
  ok(at === 'A004 Day2' && P(page).done.summary.kind === 'failed' && dest(page, 0)[1].startsWith(one), 'RAID, the only destination, goes during A004 on a new date, Day02 (' + at + ')');
  shoot(24); page = await load(); await ready(page);
  ok(page.el('su-roll').textContent === 'A005' && P(page).su.dayNo === 3 && dest(page, 0)[1].startsWith(two), 'SHUTTLE proposes A005, and the next new date is Day03 (' + page.el('su-roll').textContent + ' Day' + P(page).su.dayNo + ')');
  plugIn();
  cardVol.camera = { brand: 'ZOOM', model: 'F6', audio: true }; shoot(25, 26, 27);
  let nth = 0; page = await load({ startCopy: async (o) => { const r = await call('start-copy', o); if (++nth !== 2) return r; unplug(); return cut(r); } }); await ready(page);
  const rows = page.get('rollsOf')(P(page).su).map(r => r.roll + ' Day' + r.dayNo).join();
  page.fire('#su-go', 'click'); await until(page, () => P(page).screen === 'done' && P(page).done.runFinish, 'the result of three rolls');
  const ends = P(page).done.summary.rows.map(r => r.state).join();
  ok(rows === 'S001 Day3,S002 Day4,S003 Day5' && nth === 3 && ends === 'Verified,Failed,Not started', 'a sound card of three dates, RAID gone in the second roll: ' + ends + ' (' + rows + ')');
  page = await load(); await ready(page);
  const after = page.get('rollsOf')(P(page).su).map(r => r.day.slice(8) + ' Day' + r.dayNo).join();
  ok(dest(page, 0)[1].startsWith(two) && page.el('su-roll-list').children[0].children[2].textContent === 'S003' && after === '25 Day3,26 Day4,27 Day5', 'the card again, on SHUTTLE: the first roll is S003, each date with its own Shooting Day (' + after + ')');
  plugIn(); n = 0;
  await call('offload-prefs-save', { projectsRoot2: '' }); await call('cards-refresh'); await new Promise(r => setTimeout(r, 30));
  const plain = await call('project-state', PROJ);
  ok(await call('main-drive-now') === null && n === 0 && !('drive' in plain), 'the second choice removed: main answers and sends nothing about it');

  console.log('\n7b, Q2: the drive is away when the setup opens, no second choice');
  const vol = (n, o) => Object.assign({ name: n, label: n, path: path.join(VOL, n), isSystem: false, isNetwork: false, fsType: 'usb', totalSize: 4e12, camera: null }, o || {});
  const away = (n) => { fs.renameSync(path.join(VOL, n), path.join(H.TMP, n + '-away')); mounted.delete(n); more = more.filter(v => v.name !== n); };
  const back2 = (n) => { fs.renameSync(path.join(H.TMP, n + '-away'), path.join(VOL, n)); mounted.add(n); more = more.concat(vol(n)); };
  cardVol.camera = { brand: 'Sony', model: 'FX3' }; shoot(28);
  more = [vol('RAID'), vol('BACKUP')]; await call('cards-refresh');
  for (const [n, backup, roll2, d, second] of [['RAID', '', 'A011', '20261201_Day07/Camera_Media/A_CAM/A010'], ['BACKUP', back, 'A021', '20261202_Day08/Camera_Media/A_CAM/A020'], ['BACKUP', back, 'A031', '20261203_Day09/Camera_Media/A_CAM/A030', two]]) for (const press of [false, true]) {
    await call('offload-prefs-save', { projectsRoot2: second || '', backupRoot: backup, lastProject: PROJ });
    fs.mkdirSync(path.join(VOL, n, 'FOOTAGE', PROJ, d), { recursive: true });
    away(n); await call('cards-refresh'); page = await load(); await ready(page);
    const shown = page.el('su-roll').textContent; if (press) { page.fire('#su-go', 'click'); await until(page, () => reason(page), 'the reason'); }
    const said = reason(page), reads = page.calledWith('projectState').length;
    more = more.concat(vol('OTHER')); await call('cards-refresh'); await new Promise(r => setTimeout(r, 500));
    ok(page.calledWith('projectState').length === reads && reason(page) === said && /could not be made/.test(said) === press, n + ' away' + (second ? ', a second choice set' : '') + (press ? ', a press refused' : '') + ', another volume comes: nothing changes');
    more = more.filter(v => v.name !== 'OTHER'); back2(n); await call('cards-refresh'); await until(page, () => page.calledWith('projectState').length > reads, 'a new reading'); await ready(page);
    ok(shown !== roll2 && page.el('su-roll').textContent === roll2 && reason(page) === '' && !page.el('su-go').disabled, 'it is plugged in: ' + shown + ' becomes ' + page.el('su-roll').textContent + ', no reason left');
    page.fire('#su-close', 'click');
  }

  console.log('\n7c, R3: the drive is pulled between the opening and the press');
  let next = 40;
  for (const [n, backup, second, how] of [['RAID', '', '', ''], ['BACKUP', back, '', ''], ['BACKUP', back, two, ''], ['BACKUP', back, '', ', while the project is read']]) {
    await call('offload-prefs-save', { projectsRoot2: second, backupRoot: backup, lastProject: PROJ }); await call('cards-refresh');
    let gate = null; page = await load({ projectCardCheck: async (...a) => { const r = await call('project-card-check', ...a); if (gate) await gate.p; return r; } }); await ready(page); const free = !page.el('su-go').disabled;
    away(n); await call('cards-refresh'); page.fire('#su-go', 'click'); await until(page, () => reason(page), 'the reason'); const said = reason(page);
    // The numbers on that drive have gone on meanwhile, on another Mac.
    next += 10; fs.mkdirSync(path.join(H.TMP, n + '-away', 'FOOTAGE', PROJ, '20261204_Day10/Camera_Media/A_CAM/A0' + next), { recursive: true });
    if (how) { gate = held(); page.get('loadProject')(false); await new Promise(r => setTimeout(r, 60)); }
    back2(n); await call('cards-refresh'); if (how) { await new Promise(r => setTimeout(r, 60)); gate.release(); gate = null; }
    await until(page, () => page.el('su-roll').textContent === 'A0' + (next + 1), 'the numbers of ' + n + how); await ready(page);
    ok(free && /^The project folder could not be made: /.test(said) && reason(page) === '' && !page.el('su-go').disabled, n + (second ? ', a second choice set' : '') + ': refused, "' + said.slice(0, 60) + '..."; back again' + how + ': ' + page.el('su-roll').textContent + ', no reason left');
    page.fire('#su-close', 'click');
  }
  // 7d, T5: refused, Settings, the drive plugged in, and Back before main has seen it.
  for (const [n, backup, second] of [['RAID', '', ''], ['BACKUP', back, two]]) {
    await call('offload-prefs-save', { projectsRoot2: second, backupRoot: backup, lastProject: PROJ }); await call('cards-refresh');
    page = await load(); await ready(page); away(n); await call('cards-refresh'); page.fire('#su-go', 'click'); await until(page, () => reason(page), 'the reason'); const said = reason(page);
    page.fire('#btn-settings', 'click'); page.fire('#btn-back', 'click'); await new Promise(r => setTimeout(r, 60)); await ready(page); const still = reason(page);
    page.fire('#btn-settings', 'click'); back2(n); page.fire('#btn-back', 'click'); await new Promise(r => setTimeout(r, 60)); await ready(page); await call('cards-refresh'); await new Promise(r => setTimeout(r, 500)); await ready(page);
    ok(/^The project folder could not be made: /.test(said) && still === said && reason(page) === '' && !page.el('su-go').disabled, n + (second ? ', a second choice set' : '') + ', Back before the mount event: the reason goes with the drive back, and not before');
    page.fire('#su-close', 'click');
  }
  await call('offload-prefs-save', { projectsRoot2: '', backupRoot: '' });

  console.log('\n7c, R7: the drive comes while the card is read, or behind Settings');
  for (const auto of [false, true]) for (const how of ['the card is read', 'Settings are open']) {
    const late = F('LATER'), gate = held(); for (const p of ['Far Film', 'Near Film']) fs.mkdirSync(path.join(late, p, '20261227_Day04/Camera_Media/A_CAM/A003'), { recursive: true });
    fs.writeFileSync(path.join(late, 'Far Film', '.offload.json'), '{"cameras":{"Sony FX3":"A"}}');
    more = more.concat(vol('LATER')); await call('offload-prefs-save', { projectsRoot: late, lastProject: 'Far Film', autoStart: auto }); away('LATER'); await call('cards-refresh');
    page = await load(how === 'the card is read' ? { cardDays: async (...a) => { await gate.p; return call('card-days', ...a); } } : {}, false);
    if (how === 'the card is read') { await new Promise(r => setTimeout(r, 60)); back2('LATER'); await call('cards-refresh'); await new Promise(r => setTimeout(r, 60)); gate.release(); await ready(page); }
    else { await ready(page); page.fire('#btn-settings', 'click'); back2('LATER'); page.fire('#btn-back', 'click'); await ready(page); await call('cards-refresh'); }
    await new Promise(r => setTimeout(r, 300)); await ready(page);
    ok(P(page).projects.map(p => p.name).sort().join() === 'Far Film,Near Film' && (auto ? P(page).su.projectName === 'Far Film' && page.el('su-roll').textContent === 'A004' && !page.el('su-go').disabled : isNew(page)), how + ': the menu has the projects of the drive, ' + (auto ? 'the last one is proposed, auto-start on' : 'the setup stays on New project') + ' (' + P(page).projects.map(p => p.name).join(', ') + ', "' + P(page).su.projectName + '" ' + page.el('su-roll').textContent + ')');
    const lists = page.calledWith('projectsList').length; await call('cards-refresh'); await new Promise(r => setTimeout(r, 500));
    ok(page.calledWith('projectsList').length === lists, 'and it is not read again without a change');
    page.fire('#su-close', 'click'); more = more.filter(v => v.name !== 'LATER'); mounted.delete('LATER'); fs.rmSync(path.join(VOL, 'LATER'), { recursive: true });
  }

  console.log('\n7d, T1: another projects folder chosen while a setup is open');
  for (const auto of [false, true]) for (const how of ['with a second choice', 'without one', 'the dialog answered after Back']) {
    const was = F('OLDP'), now = F('NEWP'), two2 = how === 'with a second choice', gate = held(); mounted.add('OLDP').add('NEWP'); more = more.concat(vol('OLDP'), vol('NEWP'));
    fs.mkdirSync(path.join(was, 'Night Film')); for (const p of ['Day Film', 'Dusk Film']) fs.mkdirSync(path.join(now, p, '20261227_Day04/Camera_Media/A_CAM/A003'), { recursive: true });
    fs.writeFileSync(path.join(now, 'Day Film', '.offload.json'), '{"cameras":{"Sony FX3":"A"}}');
    await call('offload-prefs-save', { projectsRoot: was, projectsRoot2: '', backupRoot: '', lastProject: 'Day Film', autoStart: auto }); await call('cards-refresh');
    let pick = now; page = await load({ browseFolderHeld: async () => { if (/after Back/.test(how)) await gate.p; return pick; } }, false); await ready(page); const had = P(page).projects.map(p => p.name).join();
    page.fire('#btn-settings', 'click'); page.fire('#st-root-btn', 'click'); await new Promise(r => setTimeout(r, 80));
    if (two2) { pick = was; page.fire('#st-root2-btn', 'click'); await new Promise(r => setTimeout(r, 80)); }
    page.fire('#btn-back', 'click'); await new Promise(r => setTimeout(r, 80)); gate.release(); await new Promise(r => setTimeout(r, 300)); await ready(page);
    const menu = P(page).projects.map(p => p.name).sort().join();
    ok(had === 'Night Film' && menu === (two2 ? 'Day Film,Dusk Film,Night Film' : 'Day Film,Dusk Film') && dest(page, 0)[1].startsWith(now), how + ': the menu has the projects of the new folder (' + menu + ')');
    ok(auto ? P(page).su.projectName === 'Day Film' && page.el('su-roll').textContent === 'A004' && !page.el('su-go').disabled : isNew(page), auto ? 'and the last project is proposed, auto-start on: ' + page.el('su-roll').textContent : 'and the setup stays on New project');
    page.fire('#su-close', 'click'); more = more.filter(v => !/^(OLDP|NEWP)$/.test(v.name)); for (const n of ['OLDP', 'NEWP']) { mounted.delete(n); fs.rmSync(path.join(VOL, n), { recursive: true }); }
  }
  await call('offload-prefs-save', { projectsRoot: one, projectsRoot2: '', autoStart: false }); await call('cards-refresh');

  // The card is in first, the drive with the projects second, and this Mac knows nothing of them.
  for (const auto of [false, true]) for (const typed of [false, true]) {
    const late = F('LATE'); fs.mkdirSync(path.join(late, 'Late Film', '20261227_Day04/Camera_Media/A_CAM/A003'), { recursive: true }); fs.writeFileSync(path.join(late, 'Late Film', '.offload.json'), '{"cameras":{"Sony FX3":"A"}}'); more = more.concat(vol('LATE'));
    await call('offload-prefs-save', { projectsRoot: late, backupRoot: '', lastProject: 'Late Film', autoStart: auto }); away('LATE'); await call('cards-refresh');
    page = await load({}, false); await ready(page); const none = P(page).projects.length, mode = P(page).su.projectMode; if (typed) await name(page); const had = P(page).su.projectName;
    back2('LATE'); await call('cards-refresh'); await until(page, () => P(page).projects.length, 'the list'); await ready(page);
    ok(none === 0 && mode === 'new' && P(page).projects.map(p => p.name).join() === 'Late Film', 'the drive comes second' + (typed ? ', a name typed' : '') + ': the menu has its projects');
    if (typed) ok(P(page).su.projectName === had && P(page).su.projectMode === 'new', 'the name typed stays');
    else ok(auto ? P(page).su.projectName === 'Late Film' && page.el('su-roll').textContent === 'A004' && !page.el('su-go').disabled : isNew(page), auto ? 'and the last project is proposed, auto-start on: ' + page.el('su-roll').textContent : 'and the setup stays on New project');
    page.fire('#su-close', 'click'); more = more.filter(v => v.name !== 'LATE'); mounted.delete('LATE'); fs.rmSync(path.join(VOL, 'LATE'), { recursive: true });
  }

  await call('offload-prefs-save', { autoStart: false });

  console.log('\n7b, Q1: the first choice is a drive\'s top level, and looks like a card');
  {
    const { detectCamera } = require('../src/main/camera-detect'), WAV = require('./lib/wav');
    const TOP = path.join(VOL, 'TOP'), NEXT = path.join(VOL, 'NEXT'), see = async () => { more = ['TOP', 'NEXT'].filter(n => mounted.has(n)).map(n => vol(n, { totalSize: 64e9, camera: detectCamera(path.join(VOL, n)) || null })); await call('cards-refresh'); };
    const put = (n, fill) => { const p = path.join(VOL, n); fs.rmSync(p, { recursive: true, force: true }); fs.mkdirSync(p); fill(p); mounted.add(n); };
    const words = (what, p) => 'The ' + what + ' ' + p + ' looks like a card, so nothing is written there. If it is your drive, choose a folder on it in Settings, not the drive itself.';
    const misc = (p) => fs.mkdirSync(path.join(p, 'Misc')), sound = (p) => { for (const f of ['a.wav', 'b.wav']) WAV.writeWav(path.join(p, f), {}); };
    put('NEXT', () => {}); await call('offload-prefs-save', { projectsRoot: TOP, projectsRoot2: NEXT, backupRoot: '', lastProject: '' });
    for (const [what, fill] of [['a folder Misc', misc], ['loose sound files', sound]]) {
      put('TOP', fill); await see(); const was = tree(VOL);
      page = await load(); await ready(page); await name(page);
      ok(page.el('su-go').disabled && reason(page) === words('projects folder', TOP), what + ' on it: Offload is off, "' + reason(page).replace(TOP, '/Volumes/RAID') + '"');
      page.fire('#su-go', 'click'); await new Promise(r => setTimeout(r, 100));
      const no = await call('project-ensure', 'ACME', card, NEXT);
      ok(!page.calledWith('startCopy').length && no.ok === false && no.error === words('projects folder', TOP) && tree(VOL) === was, 'no copy, and nothing is made on either drive');
    }
    put('TOP', misc); fs.mkdirSync(path.join(TOP, 'OLD')); fs.writeFileSync(path.join(TOP, 'OLD', '.offload.json'), '{}'); await see();
    await until(page, () => reason(page) === '' && !page.el('su-go').disabled, 'the drive'); const empty = tree(NEXT); page.fire('#su-go', 'click'); await done(page);
    ok(dest(page, 0)[0] === 'Main' && P(page).done.summary.kind === 'verified' && fs.readdirSync(TOP).some(x => /_ACME$/.test(x)) && tree(NEXT) === empty, 'a project of this app on it: it is the drive, and the roll is there');
    put('TOP', (p) => H.card(p, { 'DCIM/100GOPRO/GX010001.MP4': 500 })); await see(); const cam = tree(TOP);
    page = await load(); await ready(page);
    ok(dest(page, 0)[0] === 'Main, second choice' && dest(page, 0)[1].startsWith(NEXT) && tree(TOP) === cam, 'the drive away, a camera card of its name on USB: the second choice, as before');
    page.fire('#su-close', 'click'); mounted.delete('TOP'); fs.rmSync(TOP, { recursive: true }); put('NEXT', misc); await see();
    page = await load(); await ready(page); ok(page.el('su-go').disabled && reason(page) === words('second choice', NEXT), 'the first away, the second looks like a card: it is named, not "not connected"');
    // Settings take no such folder.
    let pick = NEXT; await call('offload-prefs-save', { projectsRoot: one, projectsRoot2: two, backupRoot: back });
    page = await load({ browseFolderHeld: async () => pick }); await ready(page); page.fire('#btn-settings', 'click');
    const choose = async (id, folder) => { pick = folder; page.fire(id, 'click'); await new Promise(r => setTimeout(r, 60)); return ['root', 'root2', 'backup'].map(k => page.el('st-' + k + '-hint').textContent).join('|'); }, IDS = [['#st-root-btn', 'projectsRoot'], ['#st-root2-btn', 'projectsRoot2'], ['#st-backup-btn', 'backupRoot']];
    for (const [i, [id, key]] of IDS.entries()) { const had = P(page).prefs[key]; const rows = (await choose(id, NEXT)).split('|'); ok(rows.every((t, k) => (t === 'That looks like a card. If it is your drive, choose a folder on it, not the drive itself.') === (k === i)) && P(page).prefs[key] === had, key + ': not taken, and said in that row only'); }
    fs.mkdirSync(path.join(NEXT, 'F')); await choose('#st-backup-btn', path.join(NEXT, 'F')); ok(P(page).prefs.backupRoot === path.join(NEXT, 'F'), 'a folder on it is');
    fs.mkdirSync(path.join(NEXT, 'OLD')); fs.writeFileSync(path.join(NEXT, 'OLD', '.offload.json'), '{}'); await choose('#st-backup-btn', NEXT); ok(P(page).prefs.backupRoot === NEXT, 'and so is a drive in that list with a project of this app on it');
    page.fire('#btn-back', 'click'); page.fire('#su-close', 'click');

    console.log('\n7c, R1: the first choice is plugged in, with camera material at its top level');
    const sized = async (o) => { more = [...mounted].filter(n => o[n]).map(n => vol(n, Object.assign({ camera: detectCamera(path.join(VOL, n)) || null }, o[n]))); await call('cards-refresh'); };
    const listed = async () => (await call('cards-current')).map(c => c.name).sort().join();
    const rollDir = (p) => { fs.mkdirSync(path.join(p, 'Misc')); H.card(p, { 'A001_1203/A001_C001.MOV': 500 }); }, dcim = (p) => H.card(p, { 'DCIM/100GOPRO/GX010001.MP4': 500 }), braw = (p) => H.card(p, { 'A001_C001.braw': 500 }), arri = (p) => fs.mkdirSync(path.join(p, 'FILM.ARRI'));
    put('NEXT', () => {}); await call('offload-prefs-save', { projectsRoot: TOP, projectsRoot2: NEXT, backupRoot: '', lastProject: '' });
    for (const [what, fill, size, isFixed] of [['4 TB, a roll folder', rollDir, 4e12, true], ['4 TB, a DCIM', dcim, 4e12, false], ['4 TB, a loose .braw', braw, 4e12, true], ['4 TB, FILM.ARRI', arri, 4e12, true], ['1 TB and Fixed, a roll folder', rollDir, 1e12, true], ['1 TB and Fixed, a DCIM', dcim, 1e12, true]]) {
      put('TOP', fill); fixed.clear(); if (isFixed) fixed.add('TOP'); await sized({ TOP: { totalSize: size }, NEXT: { totalSize: 4e12 } }); const was = tree(VOL), cam = detectCamera(TOP);
      page = await load(); await ready(page); await name(page); const off = page.el('su-go').disabled, said = reason(page);
      page.fire('#su-go', 'click'); await new Promise(r => setTimeout(r, 80));
      const no = [await call('project-ensure', 'ACME', card, NEXT), await call('project-ensure', 'ACME', card, TOP)];
      ok(!!cam && off && said === words('projects folder', TOP) && no.every(x => !x.ok && x.error === said) && !page.calledWith('startCopy').length && tree(VOL) === was, what + ' (' + (cam && cam.brand) + '): Offload is off, no copy, nothing made on either drive, the known words');
      page.fire('#su-close', 'click');
    }
    put('TOP', rollDir); fixed.clear(); await sized({ TOP: { totalSize: 128e9 }, NEXT: { totalSize: 4e12 } });
    page = await load(); await ready(page);
    ok(dest(page, 0)[0] === 'Main, second choice' && dest(page, 0)[1].startsWith(NEXT), 'a removable card of 128 GB with the drive\'s name: the second choice, as before'); page.fire('#su-close', 'click');
    // diskutil gives no answer in time: whether it is the drive or a card is not clear.
    put('TOP', rollDir); fixed.clear(); silent.add('TOP'); await sized({ TOP: { totalSize: 1e12 }, NEXT: { totalSize: 4e12 } });
    {
      const was = tree(VOL); page = await load(); await ready(page); await name(page); const off = page.el('su-go').disabled, said = reason(page);
      page.fire('#su-go', 'click'); await new Promise(r => setTimeout(r, 80)); const no = await call('project-ensure', 'ACME', card, NEXT);
      ok(off && said === words('projects folder', TOP) && !no.ok && !page.calledWith('startCopy').length && tree(VOL) === was, 'diskutil does not answer for it: Offload is off, no copy, nothing made on either drive, the known words');
      silent.clear(); await call('cards-refresh'); await until(page, () => dest(page, 0)[1].startsWith(NEXT), 'the second choice'); await ready(page);
      ok(dest(page, 0)[0] === 'Main, second choice' && !page.el('su-go').disabled, 'Removable at the next scan: a card, the second choice'); page.fire('#su-close', 'click');
    }
    // The drive mounted as "TOP 1", beside a folder left behind at its place.
    for (const [what, root] of [['a folder on it', path.join(TOP, 'FOOTAGE')], ['its top level', TOP]]) for (const [size, isFixed, mute] of [[1e12, true], [4e12, true], [1e12, true, true], [128e9, false]]) {
      put('TOP', (p) => fs.mkdirSync(path.join(p, 'FOOTAGE'))); mounted.delete('TOP'); put('TOP 1', dcim); fixed.clear(); if (isFixed) fixed.add('TOP 1'); if (mute) silent.add('TOP 1');
      await call('offload-prefs-save', { projectsRoot: root, projectsRoot2: NEXT }); await sized({ 'TOP 1': { totalSize: size }, NEXT: { totalSize: 4e12 } });
      silent.clear(); const was = tree(VOL), d = await call('main-drive-now'), no = isFixed && await call('project-ensure', 'ACME', card, NEXT);
      ok(isFixed ? d.choice === 0 && /^TOP is connected as TOP 1,/.test(d.refused) && no.ok === false && tree(VOL) === was : d.choice === 2, what + ' is the setting, camera material on "TOP 1", ' + size / 1e9 + ' GB' + (isFixed ? (mute ? ', no answer from diskutil' : ', Fixed') + ': it is the drive, nothing starts and nothing is made' : ', removable: a card, the second choice'));
    }
    // 7d, T2: a camera card has the name of the drive, and the drive is beside it.
    put('TOP', dcim); put('TOP 1', (p) => H.card(p, { 'DCIM/100GOPRO/GX010001.MP4': 500, 'OTHER/x.txt': 5 })); fixed.clear(); fixed.add('TOP 1'); silent.clear();
    // And 7f, V3: the setting is a folder on the drive.
    for (const root of [TOP, path.join(TOP, 'FOOTAGE')]) {
      await call('offload-prefs-save', { projectsRoot: root, projectsRoot2: NEXT }); await sized({ TOP: { totalSize: 128e9 }, 'TOP 1': { totalSize: 1e12 }, NEXT: { totalSize: 4e12 } });
      const was = tree(VOL); page = await load(); await ready(page); await name(page); const off = page.el('su-go').disabled, said = reason(page);
      page.fire('#su-go', 'click'); await new Promise(r => setTimeout(r, 80)); const no = [await call('project-ensure', 'ACME', card, NEXT), await call('project-ensure', 'ACME', card, root)];
      ok(off && said === 'TOP is connected as TOP 1, because a card has its name. Eject both, then plug in the drive first.' && no.every(x => !x.ok) && !page.calledWith('startCopy').length && tree(VOL) === was, (root === TOP ? '' : 'a folder on the drive is the setting, ') + 'a card has the drive\'s name, the drive is "TOP 1": no copy, nothing made on any of the three, "' + said + '"');
      page.fire('#su-close', 'click');
    }
    silent.clear(); mounted.delete('TOP 1'); fs.rmSync(path.join(VOL, 'TOP 1'), { recursive: true });
    // The same card without the drive: the drive is away.
    await sized({ TOP: { totalSize: 128e9 }, NEXT: { totalSize: 4e12 } }); page = await load(); await ready(page); await name(page);
    ok(dest(page, 0)[0] === 'Main, second choice' && dest(page, 0)[1].startsWith(NEXT) && !page.el('su-go').disabled && reason(page) === '', 'and the drive not plugged in: the second choice'); page.fire('#su-close', 'click');
    put('TOP', (p) => { rollDir(p); dcim(p); fs.mkdirSync(path.join(p, 'FOOTAGE')); }); put('NEXT', dcim); fixed.add('TOP'); await call('offload-prefs-save', { projectsRoot: path.join(TOP, 'FOOTAGE'), projectsRoot2: '' });
    await sized({ TOP: { totalSize: 4e12 }, NEXT: { totalSize: 128e9 } }); const big = await listed(); await sized({ TOP: { totalSize: 1e12 }, NEXT: { totalSize: 128e9 } });
    ok(big === 'CARD,NEXT' && await listed() === big, 'the projects folder on a drive with camera material, 4 TB or 1 TB and Fixed: not listed; a camera card is (' + big + ')');

    if (fs.existsSync(VOL.toLowerCase())) {   // a disk that ignores capitals, as /Volumes does
      await call('offload-prefs-save', { projectsRoot: path.join(VOL, 'Top', 'FOOTAGE') }); await call('cards-refresh'); await new Promise(r => setTimeout(r, 60));
      ok(await listed() === 'CARD,NEXT', '7c, R9: the setting says Top, the drive is named TOP: not listed either');
    }

    console.log('\n7c, R5: the drive of the backup folder, picked at its top level');
    put('TOP', (p) => { misc(p); fs.mkdirSync(path.join(p, 'BACKUP')); }); await call('offload-prefs-save', { projectsRoot: one, projectsRoot2: two, backupRoot: path.join(TOP, 'BACKUP') }); await sized({ TOP: {} });
    pick = TOP; page = await load({ browseFolderHeld: async () => pick }); await ready(page); page.fire('#btn-settings', 'click');
    ok(await listed() === 'CARD' && /^That looks like a card\./.test(await choose('#st-root-btn', TOP)) && P(page).prefs.projectsRoot === one, 'it is not listed as a card, and not taken as projects folder');
    await call('offload-prefs-save', { projectsRoot: TOP }); page = await load(); await ready(page);
    ok((await call('main-drive-now')).first.state === 'like' && page.el('su-go').disabled && reason(page) === words('projects folder', TOP), 'set all the same: it says so from the opening, not at the press');
    page.fire('#su-close', 'click');

    console.log('\n7c, R2: a folder chosen on a drive whose own setup is open');
    const send = popover.webContents.send; popover.webContents.send = (ch, d, s) => { if (ch === 'card-gone') page.events.onCardGone(d); else send(ch, d, s); };
    for (const second of [false, true]) for (const [what, sd] of [['a footage drive', false], ['a card for sure', true]]) {
      put('TOP', (p) => { misc(p); fs.mkdirSync(path.join(p, 'FOOTAGE')); }); await call('offload-prefs-save', { projectsRoot: one, projectsRoot2: second ? two : '', backupRoot: '' });
      const o = sd ? { fsType: 'sdcard', totalSize: 64e9 } : {}; await sized({ TOP: o });
      page = await load({ browseFolderHeld: async () => path.join(TOP, 'FOOTAGE') }); await ready(page); page.fire('#su-close', 'click');
      page.events.onCardInserted(vol('TOP', o)); await new Promise(r => setTimeout(r, 100)); const was = P(page).su && P(page).su.card.name;
      page.fire('#btn-settings', 'click'); page.fire(second ? '#st-root2-btn' : '#st-root-btn', 'click'); await new Promise(r => setTimeout(r, 200)); page.fire('#btn-back', 'click'); await new Promise(r => setTimeout(r, 100));
      const now = [P(page).screen, P(page).su ? P(page).su.card.name : '', P(page).cards.map(c => c.name).sort().join()].join(' ');
      ok(was === 'TOP' && P(page).prefs[second ? 'projectsRoot2' : 'projectsRoot'] === path.join(TOP, 'FOOTAGE') && now === (sd ? 'setup TOP CARD,TOP' : 'idle  CARD'), what + (second ? ', as second choice' : '') + ': after Back ' + (sd ? 'its setup is still there' : 'the first screen, and it is not listed') + ' (' + now + ')');
    }
    popover.webContents.send = send;
  }

  console.log('\na card that comes back, copied by the real engine');
  {
    // Not formatted since: the clips of the days before are on it still.
    more = []; await call('offload-prefs-save', { projectsRoot: one, projectsRoot2: '', backupRoot: back, autoStart: false });
    const FX3 = { brand: 'Sony', model: 'FX3' }, line = () => page.el('su-roll').textContent + ' ' + page.el('su-roll-src').textContent, SAME = (r) => ' Same card as ' + r + ': next roll for this camera (M)', M_LINE = ' Next roll for this camera in the project (M)';
    const setUp = async (camera, days, client) => { cardVol.camera = FX3; shoot(...days); cardVol.camera = camera; page = await load({}, !client); await ready(page); if (client) await name(page, client); };
    const copy = async () => { page.fire('#su-go', 'click'); await done(page); if (P(page).done.summary.kind !== 'verified') throw new Error('not verified: ' + JSON.stringify(P(page).done.summary)); };
    const has = (r) => [one, back].every(root => fs.readdirSync(path.join(root, P(page).prefs.lastProject), { recursive: true }).some(p => p.endsWith(path.join('Camera_Media', r[0] + '_CAM', r))));
    await setUp(null, [11], 'LETTER'); let was = line(); await copy();
    ok(was === 'A001 Camera not recognized: next free letter (M)' && has('A001'), 'a camera nobody knows, a new project: ' + was);
    await setUp(null, [11, 12]); was = line(); const ticked = P(page).su.ticked.join(); await copy();
    ok(was === 'A002' + SAME('A001') && ticked === '2026-12-12' && has('A002') && !has('B001'), 'the card on its second day: ' + was + ', in A_CAM on both drives');
    await setUp(null, [13]); was = line(); await copy(); ok(was === 'B001 Camera not recognized: next free letter (M)' && has('B001'), 'another card like it: ' + was);
    await setUp(FX3, [14]); was = line(); await copy(); ok(was === 'C001' + M_LINE && has('C001'), 'an FX3: ' + was);
    await setUp(FX3, [15]); was = line(); step(page, 'letter', 1); await copy(); ok(was === 'C002' + M_LINE && has('D001'), 'a second FX3, set to D by hand (proposed: ' + was + ')');
    await setUp(FX3, [14, 16]); was = line(); await copy(); ok(was === 'C002' + SAME('C001') && has('C002'), 'the first body\'s card comes back: ' + was);
    await setUp(FX3, [15, 17]); was = line(); await copy(); ok(was === 'D002' + SAME('D001') && has('D002'), 'and the second body\'s: ' + was);
  }
  H.cleanup();
}
