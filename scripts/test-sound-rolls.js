#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// A sound recorder card with several recording dates (PLAN section 11): one
// roll per date, in date order, each a normal engine run. Real ingests
// through the real IPC handler on real folders, with the panel's own logic
// (src/renderer/popover/logic.js, run in a vm) making the proposal and the
// engine's requests from what main answers (card-days, project-state,
// project-card-check), and the finish step (offload-finish.js) after each
// roll with a stand-in PDF printer.
//
//   node scripts/test-sound-rolls.js
//
'use strict';
const fs   = require('fs');
const path = require('path');
const vm   = require('vm');
const H    = require('./lib/harness');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

// ── The panel's logic, as popover.html loads it ─────────────────────────────
const ctx = { console, Date, Math, JSON };
ctx.window = ctx; ctx.self = ctx;
vm.createContext(ctx);
const html = fs.readFileSync(path.join(H.ROOT, 'src', 'renderer', 'popover.html'), 'utf8');
for (const f of [...html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g)].map(m => m[1]))
  vm.runInContext(fs.readFileSync(path.join(H.ROOT, 'src', 'shared', f), 'utf8'), ctx, { filename: f });
vm.runInContext(fs.readFileSync(path.join(H.ROOT, 'src', 'renderer', 'popover', 'logic.js'), 'utf8'), ctx, { filename: 'logic.js' });
const L = (name) => vm.runInContext(name, ctx);
// What crosses the IPC is a structured copy: the same here.
const copy = (o) => JSON.parse(JSON.stringify(o));

// Local wall-clock times, as the day filter reads them (04:00 rollover).
const D1 = '2026-11-29', D2 = '2026-12-01', D3 = '2026-12-05';
const T1 = new Date(2026, 10, 29, 14, 0, 0), T1_LATE = new Date(2026, 10, 30, 2, 30, 0);   // 02:30 on the 30th: still the 29th
const T2 = new Date(2026, 11, 1, 10, 0, 0), T3 = new Date(2026, 11, 5, 16, 0, 0);

// A recorder card with take folders (one folder per take, its sidecar in
// it), a settings file at the root, a mix folder across two dates, a folder
// for false takes left empty, and the Finder's litter.
function makeCard(name, extra) {
  const files = Object.assign({
    'F6_SETTINGS.ZSET': 'settings',
    '.DS_Store': 'litter',
    'FALSE_TAKE': null,
    '261201/EMPTY_SUB': null,
    '261129/261129-T001/261129-T001.WAV': 30000,
    '261129/261129-T001/261129-T001_Tr1.WAV': 20000,
    '261129/261129-T001/261129-T001.hprj': 'take 1',
    '261129/261129-T002/261129-T002.WAV': 25000,
    '261201/261201-T001/261201-T001.WAV': 31000,
    '261201/261201-T001/261201-T001.hprj': 'take 1, 1 Dec',
    '261205/261205-T001/261205-T001.WAV': 32000,
    '261205/261205-T001/261205-T001.hprj': 'take 1, 5 Dec',
    'MIX/MIX_1129.WAV': 9000,
    'MIX/MIX_1205.WAV': 9500,
    'MIX/MIX.INFO': 'mixes of two days',
  }, extra && extra.files);
  const dir = H.card(H.fresh(name), files);
  const at = (rel, t) => fs.utimesSync(path.join(dir, rel), t, t);
  for (const r of ['261129/261129-T001/261129-T001.WAV', '261129/261129-T001/261129-T001_Tr1.WAV', 'MIX/MIX_1129.WAV']) at(r, T1);
  at('261129/261129-T002/261129-T002.WAV', T1_LATE);
  at('261201/261201-T001/261201-T001.WAV', T2);
  for (const r of ['261205/261205-T001/261205-T001.WAV', 'MIX/MIX_1205.WAV']) at(r, T3);
  // The sidecars and the settings carry other dates on purpose: their own
  // date never decides where they go, their folder's media does.
  for (const r of ['261129/261129-T001/261129-T001.hprj', '261201/261201-T001/261201-T001.hprj', '261205/261205-T001/261205-T001.hprj', 'F6_SETTINGS.ZSET', 'MIX/MIX.INFO'])
    at(r, T3);
  for (const [rel, t] of Object.entries((extra && extra.times) || {})) at(rel, t);
  return dir;
}
// Every file and folder under a roll, the manifest folder left out.
function tree(dir) {
  const out = [];
  (function walk(d, rel) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (!rel && e.name === 'ascmhl') continue;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { const n = out.length; walk(path.join(d, e.name), r); if (out.length === n) out.push(r + '/'); }
      else out.push(r);
    }
  })(dir, '');
  return out.sort();
}
function snap(dir) {
  const out = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else { const st = fs.statSync(p); out.push(path.relative(dir, p) + ':' + st.size + ':' + st.mtimeMs); } } })(dir);
  return out.sort().join('\n');
}
function mhlOf(roll) {
  const dir = path.join(roll, 'ascmhl');
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.mhl')).sort() : [];
  return names.length ? fs.readFileSync(path.join(dir, names[names.length - 1]), 'utf8') : '';
}
const listed = xml => [...xml.matchAll(/<path [^>]*>([^<]*)<\/path>/g)].map(m => m[1]).sort();
const comment = xml => ((/<comment>([^<]*)<\/comment>/.exec(xml) || [])[1] || '').replace(/&amp;/g, '&');

(async () => {
  const { call, userData } = H.loadMain();
  const F  = require('../src/main/offload-finish');
  const LH = require('../src/main/local-history');
  const CD = require('../src/main/card-days');

  const rootMain = H.fresh('snd-projects'), rootBackup = H.fresh('snd-backup');
  let prefs = await call('offload-prefs-save', { projectsRoot: rootMain, backupRoot: rootBackup, rolloverHour: 4, verifyLevel: 'verify', operator: 'Jo Bloggs', role: 'Sound' });
  const TODAY = '2026-12-24';
  const printed = [], notes = [], ejects = [];
  const deps = (runDests, extra) => Object.assign({
    userData, runDests, skipKeys: [], mode: 'pro', appVersion: '0.1.0', fontUrl: '',
    printPdf: async (f) => { printed.push(f); return Buffer.from('%PDF-1.4 stand-in for ' + path.basename(f)); },
    notify: (o) => { notes.push(o); return true; },
    eject: async (p) => { ejects.push(p); return { ok: true }; },
    // The volumes named here are not there: they stand for a card still in, the one the offload began with.
    mounted: async () => true, cardPrint: async () => 'same',
  }, extra || {});

  // The setup the panel makes for this card in this project: the answers of
  // main, then the panel's own proposal (bindings.js openSetup, loadProject).
  async function setupFor(card, project, over) {
    const days = await call('card-days', card, 4);
    const state = await call('project-state', project);
    const check = state.exists ? await call('project-card-check', project, card, 4) : null;
    const cardVol = { name: path.basename(card), label: path.basename(card), path: card, fsType: 'sdcard', camera: (over && over.camera) || { brand: 'Zoom', model: 'F6', audio: true } };
    const prop = L('proposeFor')({ card: cardVol, days, state, check, today: TODAY });
    return Object.assign({ card: cardVol, projectName: project, projectMode: 'existing', projectExists: state.exists, days, allDays: days.days,
      state, check, onlyNew: false, dayFor: {} }, prop, (over && over.su) || {});
  }
  // The offload as the panel runs it (bindings.js startOffload, runFrom):
  // the project folders, then the rolls one after another, each finished.
  async function offload(su, opt) {
    const o = opt || {};
    const ens = await call('project-ensure', su.projectName);
    const runDests = ens.paths.map((p, i) => ({ path: p, name: su.projectName + (i ? ' (Backup)' : '') }));
    const rolls = copy(L('rollPayloads')(su, prefs, { appVersion: '0.1.0', skipKeys: o.skipKeys || [], skipKeysByDay: su.check && su.check.skipKeysByDay }));
    const run = { rolls, outcome: {}, finishes: {}, runId: rolls.length > 1 ? 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) : '' };
    // The card in the slot against the one the setup read (bindings.js runFrom).
    const sameNow = async () => { let n = null; try { n = await call('card-days', su.card.path, 4); } catch (_) { n = null; } return L('cardVerdict')(su.days, n); };
    const api = (from, firstPayload) => ({
      start: (i, payload) => (o.start ? o.start(i, payload, from, firstPayload) : call('start-copy', copy(i === from && firstPayload ? firstPayload : payload))),
      sameCard: o.sameCard || sameNow,
      finish: async (i, results) => {
        const kept = L('rollOutcome')(run.outcome[i], results);
        run.outcome[i] = kept;
        // A Resume refused keeps the stopped roll's results and writes no report.
        if (kept !== results) return;
        const r = rolls[i];
        const off = r.payload.options.offload;
        const summary = L('summarize')(results, Object.assign({}, su, { rollNo: L('rollsOf')(su)[i].rollNo }), prefs);
        run.finishes[i] = await F.finishRoll(copy({
          results, summary: { kind: summary.kind, title: summary.title, lead: summary.lead },
          project: su.projectName, roll: r.roll, media: su.media, dayNo: r.dayNo, shootDate: rolls.length > 1 ? r.day : su.fileUnder,
          camera: 'Zoom F6', operator: off.operator, role: off.role, verifyLevel: 'verify', verifyLabel: 'Verify copies',
          partialDays: rolls.length > 1 ? [r.day] : (su.ticked.length < su.allDays.length ? su.ticked : null),
          split: off.split || null, runId: run.runId, startedAt: Date.now() - 1000, endedAt: Date.now(),
          source: { path: su.card.path, name: su.card.label }, eject: false,
        }), deps(runDests, { mode: r.payload.options.mode }));
        if (o.afterRoll) await o.afterRoll(i);
      },
      stopped: () => !!(o.stopAfter != null && Object.keys(run.outcome).length >= o.stopAfter),
    });
    run.go = async (from, firstPayload, resume) => {
      const res = await L('runRolls')(rolls, from, api(from, firstPayload), { resume: !!resume, stoppedRoll: firstPayload && firstPayload.sources[0].resume ? from : -1 });
      run.next = res.next;
      return res;
    };
    run.sameNow = sameNow;
    run.end = (extra) => F.finishRun(copy(Object.assign({ runId: run.runId, project: su.projectName, source: { path: su.card.path },
      rolls: rolls.map(x => ({ roll: x.roll, dayNo: x.dayNo, shootDate: x.day })), eject: false }, extra || {})), deps(runDests));
    run.runDests = runDests;
    return run;
  }
  const rollDir = (root, project, dayFolder, roll) => path.join(root, project, dayFolder, 'Sound_Media', roll);

  // Stop when the second take of 1 Dec is opened, as Stop in the panel does:
  // the second roll of the offload, the first start of it only.
  function stopInSecondRoll(cardDir) {
    return (i, payload, from, firstPayload) => {
      const p = copy(i === from && firstPayload ? firstPayload : payload);
      if (i !== 1 || firstPayload) return call('start-copy', p);
      const open = fs.createReadStream;
      const target = path.join(cardDir, '261201/261201-T002/261201-T002.WAV');
      let done = false;
      fs.createReadStream = function (q) { if (!done && q === target) { done = true; call('cancel-copy'); } return open.apply(this, arguments); };
      return call('start-copy', p).finally(() => { fs.createReadStream = open; });
    };
  }
  const BIG = { '261201/261201-T001/261201-T001.WAV': 4 * 1024 * 1024, '261201/261201-T002/261201-T002.WAV': 3 * 1024 * 1024 };
  const BIG_AT = { '261201/261201-T001/261201-T001.WAV': T2, '261201/261201-T002/261201-T002.WAV': T2 };

  // ── 1. Three dates on a card: three rolls ─────────────────────────────────
  console.log('\nthree recording dates on a sound card: three rolls in three day folders');
  const P1 = 'SOUND_TEST';
  // The project before the card: 20 Nov is Day01 with sound roll S001, and
  // 1 Dec is already Day03 (camera rolls of that day).
  for (const root of [rootMain]) {
    fs.mkdirSync(path.join(root, P1, '20261120_Day01', 'Sound_Media', 'S001'), { recursive: true });
    fs.writeFileSync(path.join(root, P1, '20261120_Day01', 'Sound_Media', 'S001', 'OLD.WAV'), 'x');
    fs.mkdirSync(path.join(root, P1, '20261201_Day03', 'Camera_Media', 'A_CAM', 'A001'), { recursive: true });
    fs.writeFileSync(path.join(root, P1, '20261201_Day03', 'Camera_Media', 'A_CAM', 'A001', 'C0001.MP4'), 'x');
  }
  fs.mkdirSync(path.join(rootBackup, P1), { recursive: true });
  const card1 = makeCard('snd-card1');
  const cardBefore = snap(card1);
  const su1 = await setupFor(card1, P1);
  ok(su1.media === 'sound' && su1.ticked.join() === [D1, D2, D3].join() && L('isSplit')(su1), 'a sound card, every date ticked: a split');
  const plan1 = L('rollsOf')(su1);
  ok(plan1.map(r => r.day + ' ' + r.dayNo + ' ' + r.roll).join(' | ') === `${D1} 2 S002 | ${D2} 3 S003 | ${D3} 4 S004`,
     'Day02 for 29 Nov (new), Day03 for 1 Dec (the project has it), Day04 for 5 Dec; S002, S003, S004 (' + plan1.map(r => r.day + ' Day' + r.dayNo + ' ' + r.roll).join(', ') + ')');
  ok(plan1.every(r => !r.dayConflict), 'no Shooting Day conflict');
  ok(L('splitPreview')(su1, prefs).text === '3 rolls: 20261129_Day02/Sound_Media/S002 to 20261205_Day04/Sound_Media/S004', 'the destination preview: first and last folder');
  ok(L('splitLine')(su1) === '3 rolls, one per recording date', 'under the button: 3 rolls, one per recording date');
  const run1 = await offload(su1);
  const notesBefore = notes.length;
  const histBefore = LH.readEntries(userData).length;
  const res1 = await run1.go(0);
  ok(res1.next === -1 && res1.done.length === 3, 'three engine runs, one after another, none left');
  const R = (i) => run1.outcome[i];
  ok([0, 1, 2].every(i => R(i).length === 2 && R(i).every(r => r.success && !r.canceled && r.errors === 0)), 'each roll succeeds on Main and Backup');
  ok([0, 1, 2].every(i => R(i).every(r => r.partial === true)), 'each roll is PARTIAL: it is not the whole card');
  const dirs1 = [rollDir(rootMain, P1, '20261129_Day02', 'S002'), rollDir(rootMain, P1, '20261201_Day03', 'S003'), rollDir(rootMain, P1, '20261205_Day04', 'S004')];
  ok(dirs1.every(d => fs.existsSync(d)) && dirs1.every(d => fs.existsSync(d.replace(rootMain, rootBackup))), 'the three roll folders on both drives: ' + dirs1.map(d => path.relative(path.join(rootMain, P1), d)).join(', '));
  const t0 = tree(dirs1[0]), t1 = tree(dirs1[1]), t2 = tree(dirs1[2]);
  ok(t0.join() === ['261129/261129-T001/261129-T001.WAV', '261129/261129-T001/261129-T001.hprj', '261129/261129-T001/261129-T001_Tr1.WAV',
    '261129/261129-T002/261129-T002.WAV', 'F6_SETTINGS.ZSET', 'FALSE_TAKE/', 'MIX/MIX.INFO', 'MIX/MIX_1129.WAV'].join(),
     'S002 holds the 29 Nov takes (the 02:30 one too), their sidecar, the settings, the empty folder, the mix of that day and the mix info: ' + t0.join(', '));
  ok(t1.join() === ['261201/261201-T001/261201-T001.WAV', '261201/261201-T001/261201-T001.hprj', '261201/EMPTY_SUB/', 'F6_SETTINGS.ZSET', 'FALSE_TAKE/', 'MIX/MIX.INFO'].join(),
     'S003 holds the 1 Dec take with its sidecar, its own empty subfolder and the files every roll gets: ' + t1.join(', '));
  ok(t2.join() === ['261205/261205-T001/261205-T001.WAV', '261205/261205-T001/261205-T001.hprj', 'F6_SETTINGS.ZSET', 'FALSE_TAKE/', 'MIX/MIX.INFO', 'MIX/MIX_1205.WAV'].join(),
     'S004 holds the 5 Dec take, its sidecar, its mix and the shared files: ' + t2.join(', '));
  ok(!t0.some(p => /^26120[15]/.test(p)) && !t1.some(p => /^261129|^261205/.test(p)) && !t2.some(p => /^261201|^261129/.test(p)), 'no empty folder of another date in a roll, an empty subfolder of another date\'s folder included (review 15)');
  ok(!t0.concat(t1, t2).some(p => /\.DS_Store|(^|\/)\._/.test(p)), 'hidden files are not copied');
  ok(H.sha(path.join(dirs1[0], '261129/261129-T001/261129-T001.WAV')) === H.sha(path.join(card1, '261129/261129-T001/261129-T001.WAV')), 'the copies are the card\'s bytes');
  ok(snap(card1) === cardBefore, 'nothing on the card was created, changed or touched');
  const m = dirs1.map(mhlOf);
  ok(m.every(Boolean) && m.every((x, i) => listed(x).join() === tree(dirs1[i]).filter(p => !p.endsWith('/')).join()), 'an ASC MHL in each roll, listing that roll\'s files and only them');
  ok(/PARTIAL: this roll holds 2026-11-29, 2026-12-01 goes to S003 and 2026-12-05 to S004 of the same offload/.test(comment(m[0])),
     'the manifest says which date the roll holds and where the others went (' + comment(m[0]).replace(/^.*PARTIAL/, 'PARTIAL') + ')');
  ok(/PARTIAL: this roll holds 2026-12-05, 2026-11-29 goes to S002 and 2026-12-01 to S003 of the same offload/.test(comment(m[2])), 'the same in the last roll');
  ok(/Roll: S003/.test(comment(m[1])) && /Shooting Day: 3/.test(comment(m[1])) && /Shooting Date: 20261201/.test(comment(m[1])), 'each manifest carries its own roll, day and date');
  ok(R(0).every(r => (r.notes || []).some(n => n.code === 'OF-1' && /^PARTIAL: This roll holds 2026-11-29/.test(n.text) && n.detail === 'Format the card only when every roll of this offload is verified and none of them has damaged files.')), 'note OF-1 says the same, and to format only when every roll is verified and none has damaged files');
  const reps = ['20261129_Day02', '20261201_Day03', '20261205_Day04'].map(d => path.join(rootMain, P1, d, 'Reports'));
  ok(reps.every((d, i) => fs.existsSync(d) && fs.readdirSync(d).some(n => n.startsWith(plan1[i].roll + '_') && n.endsWith('.html'))
     && fs.readdirSync(d).some(n => n.endsWith('.csv')) && fs.readdirSync(d).some(n => n.startsWith(plan1[i].roll + '_') && n.endsWith('.pdf'))), 'a roll report (HTML, CSV, PDF) in each day\'s Reports');
  ok(reps.every(d => fs.existsSync(path.join(d, path.basename(path.dirname(d)) + '_report.html')) && fs.existsSync(path.join(d, path.basename(path.dirname(d)) + '_report.pdf'))), 'a Day report in each day\'s Reports');
  ok(reps.every(d => fs.existsSync(d.replace(rootMain, rootBackup))), 'and the same on the backup');
  const rep0 = fs.readFileSync(run1.finishes[0].reports.rollHtml, 'utf8');
  ok(/This roll holds the media recorded on Sunday 29 November 2026/.test(rep0) && /other dates go to S003 \(Tuesday 1 December 2026\), S004 \(Saturday 5 December 2026\) of the same offload/.test(rep0),
     'the roll report says which date it holds and where the others are');
  const day3 = fs.readFileSync(path.join(reps[1], '20261201_Day03_report.html'), 'utf8');
  ok(/<b>S003<\/b>/.test(day3) && !/<b>S002<\/b>|<b>S004<\/b>/.test(day3), 'the Day report of 1 Dec lists S003 only');
  ok(!/PARTIAL/.test(day3) && day3.includes('S003 holds one recording date of a sound card. The card\'s other dates go to S002 (Sunday 29 November 2026) and S004 (Saturday 5 December 2026) of the same offload. Format the card only when every roll of this offload is verified and none of them has damaged files.'), 'and does not call it PARTIAL: it says where the other dates go and when to format (review 8, G5)');
  const hist = LH.readEntries(userData).slice(histBefore);
  ok(hist.length === 3 && hist.map(e => e.rec.offload.roll + ' ' + e.rec.offload.dayFolder).join(', ') === 'S002 20261129_Day02, S003 20261201_Day03, S004 20261205_Day04',
     'a history line per roll (' + hist.map(e => e.rec.offload.roll).join(', ') + ')');
  ok(notes.length === notesBefore, 'no notification per roll');
  ok([0, 1, 2].every(i => run1.finishes[i].errors.length === 0 && run1.finishes[i].verified === true), 'each roll judged verified by main, without errors');
  const end1 = await run1.end({ eject: true, source: { path: '/Volumes/SNDTEST', print: 'same' } });
  ok(end1.notified && notes.length === notesBefore + 1 && notes[notes.length - 1].title === '3 rolls on 3 recording dates, verified',
     'one notification at the end: "' + (notes[notes.length - 1] || {}).title + '"');
  ok(/^SOUND_TEST\. S002 to S004, Day02 to Day04\. 2 copies verified\.$/.test(notes[notes.length - 1].body), 'its body: ' + notes[notes.length - 1].body);
  ok(end1.ejected === true && ejects[ejects.length - 1] === '/Volumes/SNDTEST', 'eject after the last roll, every roll verified');
  const sum1 = L('summarizeRun')(run1.rolls, run1.outcome, su1, prefs);
  ok(sum1.kind === 'verified' && sum1.rows.length === 3 && sum1.rows.every(r => r.state === 'Verified' && r.copies === 2) && /^2 copies\./.test(sum1.copies) && sum1.lead === '3 rolls on 3 recording dates, 2 copies of each verified.',
     'the done screen: three rows, Verified, the copy count once (' + sum1.lead + ')');
  ok(!sum1.lines.some(l => /^PARTIAL/.test(l)), 'no PARTIAL line: every date of the card is in a roll');
  ok(sum1.rows[0].files === 7 && sum1.rows[1].files === 4 && sum1.rows[2].files === 5, 'each row has its files (' + sum1.rows.map(r => r.files).join(', ') + ')');

  // ── 2. The same card again ─────────────────────────────────────────────────
  console.log('\nthe same card again: its dates are already offloaded');
  const again = await setupFor(card1, P1);
  ok(again.ticked.length === 0, 'every date unticked: already offloaded (' + JSON.stringify(again.check && again.check.perDay[D2]) + ')');
  ok(L('rollsOf')(Object.assign({}, again, { ticked: [] })).length === 1 && L('startReasons')(again, prefs, {}).includes('Tick at least one recording date.'), 'Offload waits for a date to be ticked');
  const sel = L('selectionBytes')(Object.assign({}, su1));
  const dd = su1.days;
  const expect = dd.days.reduce((a, d) => a + d.bytes + d.side.bytes, 0) + 3 * dd.shared.bytes;
  ok(sel === expect && sel === [0, 1, 2].reduce((a, i) => a + R(i)[0].totalBytes, 0), 'the size of the ticked dates is what the three rolls wrote (' + sel + ' bytes)');

  // ── 3. Stop in the second roll, then resume ───────────────────────────────
  console.log('\nstopped in the second roll: the third is not started, and Resume finishes both');
  const P2 = 'SOUND_STOP';
  const card2 = makeCard('snd-card2', { files: BIG, times: BIG_AT });
  const su2 = await setupFor(card2, P2);
  const run2 = await offload(su2, { start: stopInSecondRoll(card2) });
  const plan2 = run2.rolls.map(r => r.roll);
  const res2 = await run2.go(0);
  ok(plan2.join() === 'S001,S002,S003', 'a new project: S001 to S003');
  ok(res2.next === 1 && res2.done.length === 2, 'the run ends at the stopped roll');
  ok(run2.outcome[0].every(r => r.success) && run2.outcome[1].every(r => r.canceled && r.resumable), 'S001 complete; S002 stopped and resumable');
  {
    // G5: the Day report of S001 is written when S001 ends. S002 was stopped and S003 never started, so it must not say they exist.
    const dayF = run2.outcome[0].find(r => r.relFolder).relFolder.split('/')[0];
    const dayRep = fs.readFileSync(path.join(rootMain, P2, dayF, 'Reports', dayF + '_report.html'), 'utf8');
    ok(!/PARTIAL/.test(dayRep) && dayRep.includes('S001 holds one recording date of a sound card. The card\'s other dates go to S002 (Tuesday 1 December 2026) and S003 (Saturday 5 December 2026) of the same offload. Format the card only when every roll of this offload is verified and none of them has damaged files.'), 'the Day report of S001, with S002 stopped and S003 not started: the dates go to them, and when to format; no PARTIAL');
    ok(!/are in S00|stayed on the card/.test(dayRep), 'it does not say the other dates are in rolls that never ran');
  }
  const s3 = rollDir(rootMain, P2, '20261205_Day03', 'S003');
  ok(!fs.existsSync(s3) && !fs.existsSync(path.join(rootMain, P2, '20261205_Day03')), 'S003 was not started: no folder for it');
  const sum2 = L('summarizeRun')(run2.rolls, run2.outcome, su2, prefs);
  ok(sum2.kind === 'cancelled' && sum2.rows.map(r => r.state).join() === 'Verified,Stopped,Not started' && /S002 is incomplete\. S003 was not started\./.test(sum2.lead),
     'the done screen: Verified, Stopped, Not started (' + sum2.lead + ')');
  ok(sum2.copies === '', 'no copy count on a stopped offload');
  const end2 = await run2.end({ eject: true, source: { path: '/Volumes/SNDTEST', print: 'same' } });
  ok(end2.notified && /^1 of 3 rolls verified$/.test(notes[notes.length - 1].title) && /S002 stopped, S003 not started\. Do not format this card\./.test(notes[notes.length - 1].body),
     'one notification for the stop: ' + notes[notes.length - 1].title + '; ' + notes[notes.length - 1].body);
  ok(end2.ejected === false && /Not every roll/.test(end2.ejectError || ''), 'no eject');
  ok(L('stopText')(run2.rolls, 1) === 'Stop this offload? The card is untouched. S002 stays unfinished and can be resumed; S003 is not started yet.', 'the stop question names the rolls');
  const rp = L('resumePlan')(run2.rolls, run2.outcome, run2.next);
  ok(rp && rp.from === 1 && rp.payload && rp.payload.sources[0].resume && rp.payload.sources[0].resume.relFolder === '20261201_Day02/Sound_Media/S002', 'Resume goes back into S002\'s folder');
  const res2b = await run2.go(rp.from, rp.payload, true);
  ok(res2b.next === -1 && run2.outcome[1].every(r => r.success && r.resumed) && run2.outcome[2].every(r => r.success), 'the resume finishes S002 in its folder, then S003');
  ok(tree(rollDir(rootMain, P2, '20261201_Day02', 'S002')).join() === ['261201/261201-T001/261201-T001.WAV', '261201/261201-T001/261201-T001.hprj', '261201/261201-T002/261201-T002.WAV', '261201/EMPTY_SUB/', 'F6_SETTINGS.ZSET', 'FALSE_TAKE/', 'MIX/MIX.INFO'].join(),
     'S002 holds what it should, nothing twice');
  ok(H.sha(path.join(rollDir(rootMain, P2, '20261201_Day02', 'S002'), '261201/261201-T002/261201-T002.WAV')) === H.sha(path.join(card2, '261201/261201-T002/261201-T002.WAV')), 'the take that was stopped is whole');
  const sum2b = L('summarizeRun')(run2.rolls, run2.outcome, su2, prefs);
  ok(sum2b.kind === 'verified' && sum2b.rows.every(r => r.state === 'Verified'), 'after the resume: every roll Verified');
  const end2b = await run2.end();
  ok(notes[notes.length - 1].title === '3 rolls on 3 recording dates, verified', 'and one notification for it');
  const day2 = fs.readFileSync(path.join(rootMain, P2, '20261201_Day02', 'Reports', '20261201_Day02_report.html'), 'utf8');
  ok((day2.match(/<b>S002<\/b>/g) || []).length === 1 && !/Stopped/.test(day2), 'the Day report lists S002 once, as it ended');
  // Stop between two rolls: nothing to cancel in the engine, the next roll is simply not started.
  const P3 = 'SOUND_GAP';
  const su3 = await setupFor(makeCard('snd-card3'), P3);
  const run3 = await offload(su3, { stopAfter: 1 });
  const res3 = await run3.go(0);
  ok(res3.next === 1 && res3.done.length === 1 && !fs.existsSync(path.join(rootMain, P3, '20261201_Day02')), 'stopped between two rolls: the next is not started');
  const rp3 = L('resumePlan')(run3.rolls, run3.outcome, res3.next);
  ok(rp3 && rp3.from === 1 && !rp3.payload.sources[0].resume, 'Resume starts the next roll as a new one');

  // ── 4. Copy only what is new, per day ─────────────────────────────────────
  console.log('\ncopy only what is new: per recording date');
  const P4 = 'SOUND_NEW';
  const card4 = makeCard('snd-card4');
  // First offload: 29 Nov alone (one date of three ticked: one roll).
  const first = await setupFor(card4, P4, { su: { } });
  const one = Object.assign({}, first, { ticked: [D1], fileUnder: D1 });
  ok(!L('isSplit')(one) && L('rollPayloads')(one, prefs, {}).length === 1, 'one date ticked: one roll');
  const p1 = L('rollPayloads')(one, prefs, {})[0].payload;
  ok(p1.options.dayFilter.nonMediaByDay === true && p1.options.offload.split.leftOnCard.join() === [D2, D3].join(), 'a sound roll of one date out of three takes its own sidecars and says what stayed');
  const run4 = await offload(one);
  await run4.go(0);
  const s1 = rollDir(rootMain, P4, '20261129_Day01', 'S001');
  ok(run4.outcome[0].every(r => r.success) && !tree(s1).some(p => /261201|261205|MIX_1205/.test(p)), 'S001 has 29 Nov only: no sidecar of the dates left on the card');
  ok(/PARTIAL: this roll holds 2026-11-29, 2026-12-01 and 2026-12-05 stayed on the card/.test(comment(mhlOf(s1))), 'its manifest says which dates stayed on the card');
  // A new take on 29 Nov, recorded after the first offload.
  H.card(card4, { '261129/261129-T003/261129-T003.WAV': 12000 });
  fs.utimesSync(path.join(card4, '261129/261129-T003/261129-T003.WAV'), T1, T1);
  const second = await setupFor(card4, P4);
  ok(second.ticked.join() === [D1, D2, D3].join() && second.check.perDay[D1].ingested === 4 && second.check.perDay[D1].media === 5, '29 Nov is partly offloaded (4 of 5): still ticked');
  const su4 = Object.assign({}, second, { onlyNew: true });
  const rolls4 = L('rollPayloads')(su4, prefs, { skipKeysByDay: su4.check.skipKeysByDay });
  ok(rolls4.length === 3 && rolls4[0].payload.options.skipKeys.length === 4 && !rolls4[1].payload.options.skipKeys && !rolls4[2].payload.options.skipKeys,
     'only what is new: the first roll skips the 4 files already offloaded, the other dates skip nothing');
  ok(rolls4.map(r => r.roll + ' ' + r.dayNo).join(', ') === 'S002 1, S003 2, S004 3', 'the new take goes to S002 in Day01 (the project\'s day for 29 Nov), the others to new days');
  const run4b = await offload(su4);
  await run4b.go(0);
  ok(run4b.outcome[0].every(r => r.success && r.skippedFiles === 4 && r.copiedFiles === 4), 'S002 copies the new take, the sidecar, the settings and the mix info, skips the 4 already offloaded (' + run4b.outcome[0][0].copiedFiles + ' copied)');
  const s2 = rollDir(rootMain, P4, '20261129_Day01', 'S002');
  ok(fs.existsSync(path.join(s2, '261129/261129-T003/261129-T003.WAV')) && !fs.existsSync(path.join(s2, '261129/261129-T001/261129-T001.WAV')), 'the new take is in S002, the old ones are not copied again');
  // Every date offloaded now: the card again unticks all of them.
  const third = await setupFor(card4, P4);
  ok(third.ticked.length === 0, 'the card again: every date unticked');

  // ── 5. A camera card is still one roll ─────────────────────────────────────
  console.log('\na camera card: one roll, as before');
  const P5 = 'CAMERA_TEST';
  const cam = H.card(H.fresh('cam-card'), { 'CLIPS/A001C001.MOV': 40000, 'CLIPS/A001C002.MOV': 30000, 'CLIPS/A001.XML': '<clips/>', 'AUDIO/T001.WAV': 10000 });
  fs.utimesSync(path.join(cam, 'CLIPS/A001C001.MOV'), T1, T1); fs.utimesSync(path.join(cam, 'CLIPS/A001C002.MOV'), T2, T2);
  fs.utimesSync(path.join(cam, 'AUDIO/T001.WAV'), T2, T2); fs.utimesSync(path.join(cam, 'CLIPS/A001.XML'), T2, T2);
  const su5 = await setupFor(cam, P5, { camera: { brand: 'Sony', model: 'FX3' } });
  ok(su5.media === 'camera' && su5.ticked.length === 2 && !L('isSplit')(su5), 'two dates ticked on a camera card: not a split');
  const r5 = L('rollPayloads')(su5, prefs, { appVersion: '0.1.0' });
  ok(r5.length === 1 && JSON.stringify(r5[0].payload) === JSON.stringify(L('startPayload')(su5, prefs, { appVersion: '0.1.0' })), 'one roll, the same request as before');
  const su5b = Object.assign({}, su5, { ticked: [D2], fileUnder: D2 });
  const p5 = L('rollPayloads')(su5b, prefs, {})[0].payload;
  ok(p5.options.dayFilter && !p5.options.dayFilter.nonMediaByDay && !p5.options.offload.split, 'one date ticked on a camera card: the day filter of before, every file that is not media copied');
  const run5 = await offload(su5b);
  await run5.go(0);
  const a1 = path.join(rootMain, P5, '20261201_Day01', 'Camera_Media', 'A_CAM', 'A001');
  ok(run5.outcome[0].every(r => r.success && r.partial) && tree(a1).join() === ['AUDIO/T001.WAV', 'CLIPS/A001.XML', 'CLIPS/A001C002.MOV'].join(), 'A001 holds 1 Dec\'s media and the XML: ' + tree(a1).join(', '));
  ok(/PARTIAL: dates 2026-12-01, 1 media file from other dates left on the card/.test(comment(mhlOf(a1))), 'its manifest line is the camera one');


  // ── 6. A card swapped before Resume (PLAN section 11, review A1) ───────────
  console.log('\na card swapped after a stop, mounted under the same name: no roll is copied from it');
  const P6 = 'SOUND_SWAP';
  const card6 = makeCard('snd-card6', { files: BIG, times: BIG_AT });
  const su6 = await setupFor(card6, P6);
  const run6 = await offload(su6, { start: stopInSecondRoll(card6) });
  const res6 = await run6.go(0);
  ok(res6.next === 1 && run6.outcome[1].every(r => r.canceled && r.resumable) && !res6.halt, 'S002 stopped, as before the swap');
  ok(await run6.sameNow() === true, 'the card still there is the one the offload began with');
  // Another card, same name: the same three dates, other sizes and a note.
  const otherFiles = { 'SECOND_CARD_NOTE.TXT': 'the other card', '261201/261201-T001/261201-T001.WAV': 4 * 1024 * 1024 + 8, '261201/261201-T002/261201-T002.WAV': 3 * 1024 * 1024 };
  makeCard('snd-card6', { files: otherFiles, times: BIG_AT });
  ok(await run6.sameNow() === 'other', 'the swapped card is not the same card (same dates, other contents)');
  const projBefore = snap(path.join(rootMain, P6)) + '\n' + snap(path.join(rootBackup, P6));
  const rp6 = L('resumePlan')(run6.rolls, run6.outcome, run6.next);
  const res6b = await run6.go(rp6.from, rp6.payload, true);
  ok(res6b.done.length === 0 && res6b.next === 1 && res6b.halt && res6b.halt.kind === 'card'
     && res6b.halt.text === 'This is not the card the offload started with, or its files have changed, so S002 was not resumed.', 'Resume on the swapped card starts nothing and says why: ' + (res6b.halt && res6b.halt.text));
  ok(snap(path.join(rootMain, P6)) + '\n' + snap(path.join(rootBackup, P6)) === projBefore, 'nothing of the second card landed in the project, on either drive');
  ok(!fs.existsSync(rollDir(rootMain, P6, '20261205_Day03', 'S003')) && !fs.existsSync(path.join(rollDir(rootMain, P6, '20261201_Day02', 'S002'), 'SECOND_CARD_NOTE.TXT')), 'no S003, and no file of the other card in S002');
  const sum6 = L('summarizeRun')(run6.rolls, run6.outcome, su6, prefs, res6b.halt);
  ok(sum6.kind === 'cancelled' && sum6.lines.includes(res6b.halt.text), 'the done screen says the card is not the one');
  const rp6b = L('resumePlan')(run6.rolls, run6.outcome, res6b.next);
  ok(rp6b && rp6b.payload && rp6b.payload.sources[0].resume, 'Resume is still offered, into the same folder');
  // The right card back: Resume checks again, and finishes.
  makeCard('snd-card6', { files: BIG, times: BIG_AT });
  const res6c = await run6.go(rp6b.from, rp6b.payload, true);
  ok(res6c.next === -1 && !res6c.halt && run6.outcome[1].every(r => r.success && r.resumed) && run6.outcome[2].every(r => r.success), 'the first card back: Resume finishes S002 and S003');
  ok(!fs.existsSync(path.join(rollDir(rootMain, P6, '20261201_Day02', 'S002'), 'SECOND_CARD_NOTE.TXT')), 'and still nothing of the other card');

  // The engine's own refusal is the second line of defence: with the check
  // taken away, the stopped roll is refused (its files are not this card's)
  // and the offload ends there, the later rolls not started.
  const P6b = 'SOUND_SWAP_ENGINE';
  const card6b = makeCard('snd-card6b', { files: BIG, times: BIG_AT });
  const su6b = await setupFor(card6b, P6b);
  const run6b = await offload(su6b, { start: stopInSecondRoll(card6b), sameCard: () => true });
  await run6b.go(0);
  makeCard('snd-card6b', { files: otherFiles, times: BIG_AT });
  const rp6c = L('resumePlan')(run6b.rolls, run6b.outcome, run6b.next);
  const before6b = snap(path.join(rootMain, P6b));
  const res6d = await run6b.go(rp6c.from, rp6c.payload, true);
  ok(res6d.halt && res6d.halt.kind === 'refused' && res6d.done.length === 1 && res6d.next === 1 && /^S002: /.test(res6d.halt.text), 'a refused first roll of a Resume ends the offload: ' + (res6d.halt && res6d.halt.text));
  ok(run6b.outcome[1].every(r => r.canceled && r.resumable), 'the stopped roll keeps its own results, so Resume is offered again');
  ok(snap(path.join(rootMain, P6b)) === before6b && !fs.existsSync(rollDir(rootMain, P6b, '20261205_Day03', 'S003')), 'nothing written, S003 not started');

  // Swapped between two rolls of an offload that was never stopped.
  const P6c = 'SOUND_SWAP_GAP';
  const card6c = makeCard('snd-card6c');
  const su6c = await setupFor(card6c, P6c);
  const run6c = await offload(su6c, { afterRoll: async (i) => { if (i === 0) makeCard('snd-card6c', { files: otherFiles, times: BIG_AT }); } });
  const res6e = await run6c.go(0);
  ok(res6e.done.length === 1 && res6e.next === 1 && res6e.halt && res6e.halt.kind === 'card' && /so S002 was not started/.test(res6e.halt.text), 'a swap between two rolls ends the offload before the next one: ' + (res6e.halt && res6e.halt.text));
  ok(!fs.existsSync(path.join(rootMain, P6c, '20261201_Day02')), 'no folder of the second roll');
  // Stopped between two rolls, swapped, Resume: the roll not started is not started.
  const P6d = 'SOUND_SWAP_STOPGAP';
  const card6d = makeCard('snd-card6d');
  const su6d = await setupFor(card6d, P6d);
  const opt6d = { stopAfter: 1 };
  const run6d = await offload(su6d, opt6d);
  const res6f = await run6d.go(0);
  makeCard('snd-card6d', { files: otherFiles, times: BIG_AT });
  const rp6d = L('resumePlan')(run6d.rolls, run6d.outcome, res6f.next);
  opt6d.stopAfter = null;
  const res6g = await run6d.go(rp6d.from, rp6d.payload, true);
  ok(rp6d.from === 1 && res6g.done.length === 0 && res6g.halt && res6g.halt.kind === 'card' && !fs.existsSync(path.join(rootMain, P6d, '20261201_Day02')),
     'a Resume of a roll not started also checks the card first');

  // The same names, sizes and dates, other bytes (review C1): two transmitters
  // of one make write files that look alike. Counts cannot tell them apart.
  const P6f = 'SOUND_SWAP_BYTES';
  const card6f = makeCard('snd-card6f', { files: BIG, times: BIG_AT });
  const su6f = await setupFor(card6f, P6f);
  const run6f = await offload(su6f, { start: stopInSecondRoll(card6f) });
  await run6f.go(0);
  const flipRel = path.join(card6f, '261201/261201-T001/261201-T001.WAV');
  const flipSt = fs.statSync(flipRel);
  const flipBuf = fs.readFileSync(flipRel); flipBuf[Math.floor(flipBuf.length / 2) + 5] ^= 0xFF;
  fs.writeFileSync(flipRel, flipBuf); fs.utimesSync(flipRel, flipSt.atime, flipSt.mtime);
  const nowDays = await call('card-days', card6f, 4);
  const strip = (d) => JSON.stringify(Object.assign({}, d, { print: '' }));
  ok(strip(nowDays) === strip(su6f.days) && nowDays.print !== su6f.days.print, 'one byte changed in a take: every count, size and date as before, only the print differs');
  ok(await run6f.sameNow() === 'other', 'the card is another card');
  const before6f = snap(path.join(rootMain, P6f)) + '\n' + snap(path.join(rootBackup, P6f));
  const rp6f = L('resumePlan')(run6f.rolls, run6f.outcome, run6f.next);
  const res6h = await run6f.go(rp6f.from, rp6f.payload, true);
  ok(res6h.done.length === 0 && res6h.halt && res6h.halt.kind === 'card' && /^This is not the card the offload started with/.test(res6h.halt.text) && /was not resumed\.$/.test(res6h.halt.text), 'Resume starts nothing: ' + (res6h.halt && res6h.halt.text));
  ok(snap(path.join(rootMain, P6f)) + '\n' + snap(path.join(rootBackup, P6f)) === before6f, 'and nothing lands in the project');
  // The card pulled: it cannot be read.
  const gone = H.fresh('snd-card6g'); fs.rmSync(gone, { recursive: true, force: true });
  ok(L('cardVerdict')(su6f.days, await call('card-days', gone, 4)) === 'unreadable', 'a card that is gone has no print: "cannot be read", not another card');

  // ── 7. What main says is verified (review A8) ─────────────────────────────
  console.log('\ncopied but not verified, and a panel that says verified: neither is verified, neither ejects');
  {
    // A size check: the engine mode is normal, the copies are not read back.
    prefs = await call('offload-prefs-save', { verifyLevel: 'size' });
    const P7 = 'SOUND_SIZE';
    const su = await setupFor(makeCard('snd-size'), P7);
    const run = await offload(su);
    ok(run.rolls.every(r => r.payload.options.mode === 'normal'), 'the size check asks the engine for mode normal');
    await run.go(0);
    ok([0, 1, 2].every(i => run.outcome[i].every(r => r.success)), 'the rolls copied');
    ok([0, 1, 2].every(i => run.finishes[i].verified === false), 'main does not call a size-checked roll verified');
    const ejectsBefore = ejects.length;
    const end = await run.end({ eject: true, source: { path: '/Volumes/SNDSIZE' } });
    ok(end.verified === false && end.notified && notes[notes.length - 1].title === '3 rolls on 3 recording dates, copied, not verified', 'the one notification says copied, not verified: "' + notes[notes.length - 1].title + '"');
    ok(end.ejected === false && /Not every roll was verified/.test(end.ejectError || '') && ejects.length === ejectsBefore, 'no eject');
    const sum = L('summarizeRun')(run.rolls, run.outcome, su, prefs);
    ok(sum.kind === 'copied' && sum.rows.every(r => r.state === 'Copied, not verified'), 'and the done screen says so');
  }
  {
    // The panel says verified for rolls the engine ran in mode normal: the
    // finish step overrules it, for one roll and for the offload.
    const P7b = 'SOUND_LIAR';
    const su = await setupFor(makeCard('snd-liar'), P7b);
    const run = await offload(su);
    await run.go(0);
    const lie = (r, i, over) => copy(Object.assign({
      results: r.outcome[i], summary: { kind: 'verified', title: 'Verified', lead: 'Verified.' },
      project: r.project, roll: r.rolls[i].roll, media: 'sound', dayNo: r.rolls[i].dayNo, shootDate: r.rolls[i].day, camera: 'Zoom F6', operator: 'Jo', role: 'Sound',
      verifyLevel: 'verify', verifyLabel: 'Verify copies', partialDays: [r.rolls[i].day], split: null, runId: '',
      startedAt: Date.now() - 1000, endedAt: Date.now(), source: { path: su.card.path, name: 'x' }, eject: false }, over || {}));
    run.project = P7b;
    const ejectsBefore = ejects.length;
    const one = await F.finishRoll(lie(run, 0, { eject: true, source: { path: '/Volumes/SNDLIAR', name: 'x' } }), deps(run.runDests, { mode: 'normal' }));
    ok(one.verified === false, 'main\'s verdict on one roll with no run id (G8): the size check is not verified, whatever the panel says');
    ok(one.verified !== true && !one.ejected && /Not every copy was verified/.test(one.ejectError || '') && ejects.length === ejectsBefore, 'one roll, panel says verified, engine mode normal: no eject (' + one.ejectError + ')');
    ok(notes[notes.length - 1].title === run.rolls[0].roll + ': Copied, not verified', 'its notification says copied: "' + notes[notes.length - 1].title + '"');
    const runId = 'liarrun' + Date.now().toString(36);
    for (let i = 0; i < 3; i++) await F.finishRoll(lie(run, i, { runId }), deps(run.runDests, { mode: 'normal' }));
    const end = await F.finishRun(copy({ runId, project: P7b, source: { path: '/Volumes/SNDLIAR' },
      rolls: run.rolls.map(x => ({ roll: x.roll, dayNo: x.dayNo, shootDate: x.day })), eject: true }), deps(run.runDests));
    ok(end.verified === false && end.ejected === false && ejects.length === ejectsBefore && /Not every roll was verified/.test(end.ejectError || ''), 'three rolls, panel says verified, engine mode normal: not verified, no eject');
    ok(/copied, not verified/.test(notes[notes.length - 1].title), 'the notification does not say verified: "' + notes[notes.length - 1].title + '"');
    // Rolls the engine did read back: the same panel is then right, so the check can pass.
    prefs = await call('offload-prefs-save', { verifyLevel: 'verify' });
    const su2 = await setupFor(makeCard('snd-pro'), 'SOUND_PRO');
    const run2 = await offload(su2);
    await run2.go(0);
    run2.project = 'SOUND_PRO';
    const proId = 'proid' + Date.now().toString(36);
    for (let i = 0; i < 3; i++) await F.finishRoll(lie(run2, i, { runId: proId }), deps(run2.runDests, { mode: 'pro' }));
    const endPro = await F.finishRun(copy({ runId: proId, project: 'SOUND_PRO', source: { path: '/Volumes/SNDPRO', print: 'same' },
      rolls: run2.rolls.map(x => ({ roll: x.roll, dayNo: x.dayNo, shootDate: x.day })), eject: true }), deps(run2.runDests));
    const proOne = await F.finishRoll(lie(run2, 0, { runId: '' }), deps(run2.runDests, { mode: 'pro' }));
    ok(proOne.verified === true, 'one roll the engine read back, no run id: main says verified');
    ok(endPro.verified === true && endPro.ejected === true, 'the same panel on rolls the engine verified: verified, ejected');
    // Every eject compares the card first (brief 6b, N2). One roll, several, and the button of the result.
    const refuses = { eject: async (p) => { ejects.push(p); return { ok: false, error: 'in use' }; } }, AT = '/Volumes/WirelessPRO';
    const three = (d, print) => [
      ['one roll', () => F.finishRoll(lie(run2, 0, { eject: true, source: { path: AT, name: 'x', print } }), deps(run2.runDests, Object.assign({ mode: 'pro' }, d)))],
      ['several rolls', () => F.finishRun(copy({ runId: proId, project: 'SOUND_PRO', source: { path: AT, print }, rolls: run2.rolls.map(x => ({ roll: x.roll, dayNo: x.dayNo, shootDate: x.day })), eject: true }), deps(run2.runDests, d))],
      ['the button', () => F.ejectCard({ path: AT, print }, deps(run2.runDests, d))],
    ];
    const gives = async (what, d, print, asked, want) => {
      for (const [who, go] of three(d, print)) {
        const n = ejects.length, a = await go();
        ok(ejects.length === n + asked && a.ejected === want.ejected && a.ejectError === want.ejectError, who + ', ' + what + ': ' + (a.ejected ? 'ejected' : a.ejectError || 'not ejected, nothing said'));
      }
    };
    // Two transmitters with files of the same names, sizes and dates: their real prints.
    const tx = (name, byte) => { const d = H.fresh(name); H.card(d, { '00001_Wireless PRO.WAV': 'RIFF' + byte.repeat(60000), '00002_Wireless PRO.WAV': 'RIFF' + byte.repeat(50000) }); return d; };
    const tx1 = tx('snd-tx1', 'a'), tx2 = tx('snd-tx2', 'b'), print1 = (await call('card-days', tx1, 4)).print;
    const reads = (dir) => ({ cardPrint: (p) => (p === AT ? CD.cardPrint(dir, 4) : '') });
    const OTHER = 'Another card is in now. It was not ejected.', SILENT = 'The card gave no answer. It was not ejected.';
    await gives('the card it was', reads(tx1), print1, 1, { ejected: true, ejectError: null });
    await gives('swapped for the second transmitter while the copies were read back', reads(tx2), print1, 0, { ejected: false, ejectError: OTHER });
    await gives('the card gives no answer', { cardPrint: async () => '' }, print1, 0, { ejected: false, ejectError: SILENT });
    let read = 0;
    await gives('the volume does not answer', { mounted: async () => null, cardPrint: async () => { read++; return print1; } }, print1, 0, { ejected: false, ejectError: SILENT });
    ok(read === 0, 'and such a volume is not read (that would hold the main process)');
    await gives('reading it fails', { cardPrint: async () => { throw new Error('EIO'); } }, print1, 0, { ejected: false, ejectError: SILENT });
    await gives('a panel that sends no print', reads(tx1), '', 0, { ejected: false, ejectError: OTHER });
    await gives('macOS refuses', Object.assign({}, refuses, reads(tx1)), print1, 1, { ejected: false, ejectError: 'The card could not be ejected: in use' });
    await gives('the eject throws', Object.assign({ eject: async (p) => { ejects.push(p); throw new Error('no diskutil'); } }, reads(tx1)), print1, 1, { ejected: false, ejectError: 'The card could not be ejected: no diskutil' });
    // A card taken out by hand is no card that stayed in (round 6, K2): gone before, and gone while it was tried.
    await gives('the card is not mounted any more', Object.assign({}, reads(tx1), { mounted: undefined }), print1, 0, { ejected: false, ejectError: null });
    let left = 0;
    await gives('taken out during the eject', Object.assign({}, refuses, reads(tx1), { mounted: async () => ++left % 2 === 1 }), print1, 1, { ejected: false, ejectError: null });
    const notCard = await F.ejectCard({ path: tx1, print: print1 }, deps(run2.runDests));
    ok(!notCard.ejected && /^Not a card: /.test(notCard.ejectError), 'a path that is no volume is never ejected');
  }

  // Damaged files on the card: the number is kept per roll, and
  // the notification and the eject look at all rolls. The answer of the check is made here.
  console.log('\ndamaged files on a sound card with several dates');
  {
    prefs = await call('offload-prefs-save', { verifyLevel: 'verify' });
    const P = 'SOUND_DAMAGE', su = await setupFor(makeCard('snd-damage'), P), run = await offload(su);
    await run.go(0);
    const names = run.rolls.map(x => x.roll).join();
    ok(names === 'S001,S002,S003', 'three rolls: ' + names);
    const check = (o) => Object.assign({ files: 2, checked: 2, whole: { WAV: 2 }, start: {}, noend: {}, unknown: {}, unknownFiles: [], damaged: [], known: [], sameContent: [], readAgain: [], models: [], left: 0, skipped: false, failed: false }, o);
    const bad = (...ps) => check({ damaged: ps.map(p => ({ path: p, kind: 'WAV', what: 'open', card: 'same', copy: 'Main' })) });
    const old = (...ps) => check({ known: ps.map(p => ({ path: p, kind: 'WAV', what: 'empty', roll: 'S009', dayFolder: '20261101_Day01' })) });
    let nr = 0;
    // damage and over: one per roll. A roll whose over is null is not finished at all.
    const whole = async (damage, over, end, mode) => {
      const runId = 'hurt' + (nr++) + Date.now().toString(36), fins = [];
      for (let i = 0; i < 3; i++) {
        if (over && over[i] === null) continue;
        fins.push(await F.finishRoll(copy(Object.assign({ results: run.outcome[i], summary: { kind: 'verified', title: 'Verified', lead: '' }, project: P, roll: run.rolls[i].roll, media: 'sound',
          dayNo: run.rolls[i].dayNo, shootDate: run.rolls[i].day, camera: 'Zoom F6', operator: 'Jo', role: 'Sound', verifyLabel: 'Verify copies', partialDays: [run.rolls[i].day], split: run.rolls[i].payload.options.offload.split,
          runId, startedAt: Date.now() - 1000, endedAt: Date.now(), source: { path: '/Volumes/SNDHURT', name: 'x' }, eject: false }, (over && over[i]) || {})), deps(run.runDests, { mode: mode || 'pro', damage: damage[i] })));
      }
      const n = ejects.length;
      const fin = await F.finishRun(copy(Object.assign({ runId, project: P, source: { path: '/Volumes/SNDHURT', print: 'same' }, rolls: run.rolls.map(x => ({ roll: x.roll, dayNo: x.dayNo, shootDate: x.day })), eject: true }, end || {})), deps(run.runDests));
      return { fins, fin, note: notes[notes.length - 1], ejected: ejects.length > n };
    };
    const is = (r, title, body, eject, what) => ok(r.note.title === title && r.note.body === body && !r.ejected && r.fin.ejectError === eject, what + ': ' + r.note.title + ' / ' + r.note.body + ' / ' + r.fin.ejectError);
    const A = '261201/261201-T001/261201-T001.WAV', B = '261205/261205-T001/261205-T001.WAV';
    let r = await whole([check({}), bad(A, 'B.WAV'), check({})]);
    is(r, 'S001 to S003: 2 files damaged', 'Do not format this card. Damaged files in S002. SOUND_DAMAGE.', '2 files are damaged; the card stays in.', 'every roll copied');
    ok(r.fin.verified === true && r.fins.every(f => f.verified === true), 'the copies of every roll are verified: that is about the copies alone');
    const page = fs.readFileSync(r.fins[1].reports.rollHtml, 'utf8');
    ok(page.includes('Format the card only when every roll of this offload is verified and none of them has damaged files.') && page.includes('recording not finished. The recorder may repair it.') && /class="verdict warn">2 files damaged</.test(page), 'the roll report of S002: its title, the sentence for several dates, and the recorder may repair it');
    ok(/class="verdict ok">Verified</.test(fs.readFileSync(r.fins[0].reports.rollHtml, 'utf8')), 'that of S001 is verified');
    r = await whole([bad(A), null, null], [null, null, null].map(() => ({ summary: { kind: 'damaged', title: '1 file damaged', lead: '' } })), { leftOnCard: ['2026-12-20'] });
    is(r, 'S001 to S003: 1 file damaged', 'Do not format this card. Damaged files in S001. SOUND_DAMAGE. PARTIAL.', '1 file is damaged; the card stays in.', 'one file, dates left on the card, a panel that says damaged, no answer for two rolls');
    r = await whole([bad(A), bad(B), null], null, null, 'normal');
    is(r, 'S001 to S003: 2 files damaged', 'Do not format this card. Damaged files in S001, S002. SOUND_DAMAGE.', '2 files are damaged; the card stays in.', 'two rolls, copies not read back');
    ok(r.fin.verified === false, 'and not verified');
    r = await whole([null, old(A), old(B)]);
    is(r, 'S001 to S003: 2 files damaged', 'Do not format this card. 2 files offloaded earlier are damaged and may still be recovered from it. New rolls: 2 copies of each verified. SOUND_DAMAGE.', '2 files are damaged; the card stays in.', 'only files of an earlier offload');
    r = await whole([bad(A), old(B), null]);
    is(r, 'S001 to S003: 2 files damaged', 'Do not format this card. Damaged files in S001, S002. SOUND_DAMAGE.', '2 files are damaged; the card stays in.', 'both kinds: all are counted, and every roll that has some is named');
    const FAILED = { summary: { kind: 'failed', title: 'Failed', lead: '' }, results: run.outcome[1].map(x => Object.assign({}, x, { success: false, errors: 1 })) };
    r = await whole([bad(A), null, null], [{}, FAILED, null]);
    is(r, '1 of 3 rolls verified', 'SOUND_DAMAGE. S001 1 file damaged, S002 failed, S003 not started. Do not format this card.', 'Not every roll was verified; the card stays in.', 'one failed and one not started: the words of today');
    r = await whole([null, { off: true, known: [] }, check({ skipped: true, left: 1 })]);
    ok(r.note.title === '3 rolls on 3 recording dates, verified' && r.ejected && r.fin.ejected, 'nothing found, switched off or skipped: verified and ejected as before');
  }

  // J5: main's verdict is set where it is made; a step of the reports that throws later does not change it.
  console.log('\na step of the reports that throws: the verdict main made stays');
  {
    prefs = await call('offload-prefs-save', { verifyLevel: 'verify' });
    const throwing = (d) => { Object.defineProperty(d, 'fontUrl', { enumerable: true, get() { throw new Error('the font is gone'); } }); return d; };
    const lie = (r, i, over) => copy(Object.assign({
      results: r.outcome[i], summary: { kind: 'verified', title: 'Verified', lead: 'Verified.' },
      project: r.project, roll: r.rolls[i].roll, media: 'sound', dayNo: r.rolls[i].dayNo, shootDate: r.rolls[i].day, camera: 'Zoom F6', operator: 'Jo', role: 'Sound',
      verifyLevel: 'verify', verifyLabel: 'Verify copies', partialDays: [r.rolls[i].day], split: null, runId: '',
      startedAt: Date.now() - 1000, endedAt: Date.now(), source: { path: '/Volumes/SNDTHROW', name: 'x' }, eject: false }, over || {}));
    const su = await setupFor(makeCard('snd-throw'), 'SOUND_THROW');
    const run = await offload(su);
    await run.go(0);
    run.project = 'SOUND_THROW';
    const one = await F.finishRoll(lie(run, 0), throwing(deps(run.runDests, { mode: 'pro' })));
    ok(one.verified === true && one.errors.some(e => /the font is gone/.test(e)), 'one roll, read back, a report step throws: verified, and the error is listed (' + one.errors.join(' / ') + ')');
    const runId = 'throwrun' + Date.now().toString(36);
    const fins = [];
    for (let i = 0; i < 3; i++) fins.push(await F.finishRoll(lie(run, i, { runId }), throwing(deps(run.runDests, { mode: 'pro' }))));
    ok(fins.every(f => f.verified === true && f.errors.some(e => /the font is gone/.test(e))), 'one roll of several: the same, for each of the three');
    const end = await F.finishRun(copy({ runId, project: 'SOUND_THROW', source: { path: '/Volumes/SNDTHROW' },
      rolls: run.rolls.map(x => ({ roll: x.roll, dayNo: x.dayNo, shootDate: x.day })), eject: false }), deps(run.runDests));
    ok(end.verified === true && /verified/.test(notes[notes.length - 1].title) && !/not started/.test(notes[notes.length - 1].title), 'finishRun calls the run verified: "' + notes[notes.length - 1].title + '"');
    // The size check: still false.
    const sized = await F.finishRoll(lie(run, 0), throwing(deps(run.runDests, { mode: 'normal' })));
    ok(sized.verified === false && sized.errors.some(e => /the font is gone/.test(e)), 'with the size check (the copies were not read back): still not verified');
    const sizedId = 'throwsize' + Date.now().toString(36);
    for (let i = 0; i < 3; i++) await F.finishRoll(lie(run, i, { runId: sizedId }), throwing(deps(run.runDests, { mode: 'normal' })));
    const end2 = await F.finishRun(copy({ runId: sizedId, project: 'SOUND_THROW', source: { path: '/Volumes/SNDTHROW' },
      rolls: run.rolls.map(x => ({ roll: x.roll, dayNo: x.dayNo, shootDate: x.day })), eject: false }), deps(run.runDests));
    ok(end2.verified === false, 'and for several rolls with the size check: the run is not verified');
  }

  // ── 8. A roll holds as many recordings as the panel showed (F3) ───────────
  console.log('\na file that changed date after the panel read the card: that roll is refused, the others run');
  {
    prefs = await call('offload-prefs-save', { verifyLevel: 'verify' });
    const refusalOf = (R) => (R || []).find(r => r && r.refused) || null;
    // The payloads carry the count each date had.
    const P8 = 'SOUND_COUNT';
    const card8 = makeCard('snd-card8');
    const su8 = await setupFor(card8, P8);
    const run8 = await offload(su8, { sameCard: () => true });
    ok(run8.rolls.map(r => r.payload.options.dayFilter.mediaFiles).join() === '4,1,2', 'the three requests say 4, 1 and 2 media files, as the card holds them (' + run8.rolls.map(r => r.payload.options.dayFilter.mediaFiles).join() + ')');
    // The take of 1 Dec is now dated 5 Dec, as after a change of time zone.
    const moved = path.join(card8, '261201/261201-T001/261201-T001.WAV');
    fs.utimesSync(moved, T3, T3);
    const res8 = await run8.go(0);
    ok(res8.done.length === 3 && res8.next === -1 && !res8.halt, 'a refused roll does not end the offload: all three were tried');
    const ref8 = refusalOf(run8.outcome[1]);
    ok(ref8 && run8.outcome[1].every(r => r.refused && r.refusalCode === 'OF-E2'), 'the roll of 1 Dec is refused on every destination with OF-E2');
    ok(L('refusalText')(ref8) === 'The card has 0 media files of 2026-12-01 now and had 1 when its dates were read. Nothing was written. Set up the card again.', 'with the words of the brief: "' + L('refusalText')(ref8) + '"');
    ok(!fs.existsSync(path.join(rootMain, P8, '20261201_Day02')) && !fs.existsSync(path.join(rootBackup, P8, '20261201_Day02')), 'nothing written for it, on either drive');
    ok(run8.outcome[0].every(r => r.success) && run8.outcome[2].every(r => r.success), 'the other two rolls ran and verified');
    const r3 = run8.outcome[2].find(r => r.destPath).destPath;
    ok(fs.existsSync(path.join(r3, '261201/261201-T001/261201-T001.WAV')), 'the moved file went with the date it has now (more files than announced is fine)');

    // One file more than announced: copied.
    const P8b = 'SOUND_MORE';
    const card8b = makeCard('snd-card8b');
    const su8b = await setupFor(card8b, P8b);
    const run8b = await offload(su8b, { sameCard: () => true });
    fs.mkdirSync(path.join(card8b, '261205/261205-T002'), { recursive: true });
    fs.writeFileSync(path.join(card8b, '261205/261205-T002/261205-T002.WAV'), Buffer.alloc(4000, 7));
    fs.utimesSync(path.join(card8b, '261205/261205-T002/261205-T002.WAV'), T3, T3);
    const res8b = await run8b.go(0);
    ok(res8b.done.length === 3 && [0, 1, 2].every(i => run8b.outcome[i].every(r => r.success)), 'a file more than announced: every roll copies');
    ok(fs.existsSync(path.join(run8b.outcome[2].find(r => r.destPath).destPath, '261205/261205-T002/261205-T002.WAV')), 'and the new file is in its roll');

    // A Resume with fewer files: refused, Resume still on offer.
    const P8c = 'SOUND_RESUME_FEWER';
    const card8c = makeCard('snd-card8c', { files: BIG, times: BIG_AT });
    const su8c = await setupFor(card8c, P8c);
    const run8c = await offload(su8c, { start: stopInSecondRoll(card8c), sameCard: () => true });
    await run8c.go(0);
    ok(run8c.next === 1 && run8c.outcome[1].some(r => r.canceled), 'stopped in the second roll');
    const rp8c = L('resumePlan')(run8c.rolls, run8c.outcome, run8c.next);
    fs.utimesSync(path.join(card8c, '261201/261201-T002/261201-T002.WAV'), T3, T3);
    const before8c = snap(path.join(rootMain, P8c)) + '\n' + snap(path.join(rootBackup, P8c));
    const res8c = await run8c.go(rp8c.from, rp8c.payload, true);
    const ref8c = refusalOf(res8c.done[0] && res8c.done[0].results);
    ok(ref8c && ref8c.refusalCode === 'OF-E2' && /^The card has 1 media file of 2026-12-01 now and had 2 when its dates were read\./.test(L('refusalText')(ref8c)), 'the Resume is refused with OF-E2: ' + (ref8c && L('refusalText')(ref8c)));
    ok(res8c.halt && res8c.halt.kind === 'refused' && res8c.next === 1, 'the offload ends there');
    ok(snap(path.join(rootMain, P8c)) + '\n' + snap(path.join(rootBackup, P8c)) === before8c, 'nothing written by the refused Resume');
    const rp8d = L('resumePlan')(run8c.rolls, run8c.outcome, res8c.next);
    ok(run8c.outcome[1].every(r => r.canceled && r.resumable) && rp8d && rp8d.payload && rp8d.payload.sources[0].resume, 'the stopped roll keeps its results: Resume is still on offer');
    // The card as it was: the same Resume now finishes.
    fs.utimesSync(path.join(card8c, '261201/261201-T002/261201-T002.WAV'), T2, T2);
    const res8d = await run8c.go(rp8d.from, rp8d.payload, true);
    ok(res8d.next === -1 && !res8d.halt && run8c.outcome[1].every(r => r.success && r.resumed) && run8c.outcome[2].every(r => r.success), 'with the dates as they were, Resume finishes S002 and S003');

    // No such check without a sound roll's filter: a camera filter, or no filter at all.
    const P8d = 'SOUND_NOCHECK';
    const card8d = makeCard('snd-card8d');
    const su8d = await setupFor(card8d, P8d);
    fs.utimesSync(path.join(card8d, '261129/261129-T001/261129-T001.WAV'), T3, T3);
    const camFilter = await offload(su8d, { sameCard: () => true, stopAfter: 1, start: (i, payload) => {
      const p = copy(payload); delete p.options.dayFilter.nonMediaByDay; p.options.dayFilter.mediaFiles = 99; delete p.options.offload.split;
      return call('start-copy', p);
    } });
    await camFilter.go(0);
    ok(camFilter.outcome[0].every(r => !r.refused && r.success), 'a camera filter (no nonMediaByDay) with a count that cannot be met: no check, the roll runs');
    const P8e = 'SOUND_NOFILTER';
    const su8e = await setupFor(card8d, P8e);
    const noFilter = await offload(su8e, { sameCard: () => true, stopAfter: 1, start: (i, payload) => {
      const p = copy(payload); delete p.options.dayFilter; delete p.options.offload.split;
      return call('start-copy', p);
    } });
    await noFilter.go(0);
    ok(noFilter.outcome[0].every(r => !r.refused && r.success), 'a single roll without a filter: no check');
    // More direct: a sound filter with the right count passes, and one more than the card has refuses.
    const P8f = 'SOUND_TOOMANY';
    const su8f = await setupFor(card8d, P8f);
    const tooMany = await offload(su8f, { sameCard: () => true, stopAfter: 1, start: (i, payload) => {
      const p = copy(payload); p.options.dayFilter.mediaFiles += 1; return call('start-copy', p);
    } });
    await tooMany.go(0);
    ok(tooMany.outcome[0].every(r => r.refused && r.refusalCode === 'OF-E2'), 'a count one above what the card holds: refused (the check can fail)');
  }

  // ── 9. Review fixes ───────────────────────────────────────────────────────
  console.log('\nreview 8: a date left on the card is PARTIAL in the Day report, and says why');
  {
    prefs = await call('offload-prefs-save', { verifyLevel: 'verify' });
    const P9 = 'SOUND_LEFT';
    const su9 = await setupFor(makeCard('snd-card9'), P9, { su: { ticked: [D2, D3], fileUnder: D3 } });
    const run9 = await offload(su9);
    await run9.go(0);
    const dayDir = fs.readdirSync(path.join(rootMain, P9)).find(n => /_Day\d+$/.test(n) && n.startsWith('20261201'));
    const day = fs.readFileSync(path.join(rootMain, P9, dayDir, 'Reports', dayDir + '_report.html'), 'utf8');
    const end9 = await run9.end({ leftOnCard: L('leftOnCard')(su9) });
    ok(end9.notified && /^2 rolls on 2 recording dates, verified$/.test(notes[notes.length - 1].title) && / PARTIAL\.$/.test(notes[notes.length - 1].body), 'the one notification of a split with a date left on the card says PARTIAL: "' + notes[notes.length - 1].body + '"');
    ok(/leftOnCard: leftOnCard\(su\)/.test(fs.readFileSync(path.join(H.ROOT, 'src', 'renderer', 'popover', 'bindings.js'), 'utf8')), 'the panel sends the dates left on the card with the end of the offload');
    ok(/PARTIAL/.test(day) && day.includes('Media from Sunday 29 November 2026 stayed on the card. Do not format the card from this result.') && day.includes('holds one recording date of a sound card.'), 'a date left on the card: PARTIAL, and the note says it stayed and not to format');
  }

  console.log('\nreview 1: the level a roll was started with decides, whatever the setting says later');
  {
    prefs = await call('offload-prefs-save', { verifyLevel: 'size' });
    const su1 = await setupFor(makeCard('snd-card91'), 'SOUND_LEVEL');
    const run1 = await offload(su1);
    await run1.go(0);
    prefs = await call('offload-prefs-save', { verifyLevel: 'reread' });
    const sum = L('summarizeRun')(run1.rolls, run1.outcome, su1, prefs, null, run1.finishes);
    ok(sum.kind === 'copied' && sum.rows.every(r => r.state === 'Copied, not verified'), 'size-checked rolls, the setting raised to re-read afterwards: still Copied, not verified');
    ok([0, 1, 2].every(i => run1.finishes[i].verified === false), 'and main said so for each roll');
    prefs = await call('offload-prefs-save', { verifyLevel: 'verify' });
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  H.cleanup();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
