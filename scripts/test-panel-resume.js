#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// A drive whose top level is the projects folder (brief 6c, M3): the first sound rolls onto
// it, a second card after them, and a Resume after it was unplugged and a recorder's card of
// its name was put in. The real page, the real main process and the engine; temporary
// folders stand in for the volumes.
//
//   node scripts/test-panel-resume.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('./lib/harness');
const WAV = require('./lib/wav');
const { PP, pickLast } = require('./lib/panel-card');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

(async () => {
  let vols = [];
  require('../src/main/volumes').getMountedVolumes = async () => vols;
  const U = require('../src/main/util'), exec = U.tryExecFile;
  U.tryExecFile = async (cmd, a, ...r) => (cmd === 'diskutil' && a[0] === 'info' ? '   Removable Media:           Removable\n' : exec(cmd, a, ...r));
  require('../src/main/main-drive').disk.volumes = H.TMP;
  const { detectCamera } = require('../src/main/camera-detect'), cw = require('../src/main/card-watch');
  const { call, made } = H.loadMain({ ready: true });
  await new Promise(r => setTimeout(r, 30));
  const vol = (p) => ({ name: path.basename(p), label: path.basename(p), path: p, isSystem: false, isNetwork: false, fsType: 'usb', totalSize: 64e9, camera: detectCamera(p) || null });
  const see = async (...paths) => { vols = paths.map(vol); await call('cards-refresh'); return cw.current().map(c => path.basename(c.path)).sort().join(); };
  const recorder = (name, days, dir) => { const d = H.fresh(name); for (const n of days) { const p = path.join(d, dir || '202612' + n, 'T0' + n + '.WAV'); fs.mkdirSync(path.dirname(p), { recursive: true }); WAV.writeWav(p, { originator: 'Sound Dev: 702T S#1' }); const t = new Date(2026, 11, n, 14); fs.utimesSync(p, t, t); } return d; };
  const tree = (d) => fs.readdirSync(d, { recursive: true }).sort().join();
  const popover = made.windows.find(w => /popover/.test(String(w.file || '')));
  const N = { offloadPrefsLoad: 'offload-prefs-load', offloadPrefsSave: 'offload-prefs-save', projectsList: 'projects-list', projectState: 'project-state', projectCardCheck: 'project-card-check', projectEnsure: 'project-ensure', cardsRefresh: 'cards-refresh',
    cardDays: 'card-days', checkRollCollision: 'check-roll-collision', startCopy: 'start-copy', cancelCopy: 'cancel-copy', offloadFinish: 'offload-finish', offloadFinishRun: 'offload-finish-run', resumeRefusal: 'resume-refusal', popoverRun: 'popover-run' };
  const load = async (card, over) => {
    const api = { cardFacts: async () => ({ files: 3, bytes: 3000 }), checkPaths: async (l) => l.map(x => ({ ok: fs.existsSync(x.path) })), diskFree: async () => ({ free: 1e15 }) };
    for (const [k, ch] of Object.entries(N)) api[k] = async (...a) => call(ch, ...a);
    const page = await PP.load({ api: Object.assign(api, over || {}) });
    popover.webContents.send = (ch, ...a) => { const on = { 'card-gone': 'onCardGone', 'volumes-changed': 'onVolumesChanged' }[ch]; if (on) page.events[on](...a); };
    page.events.onCardInserted(vol(card)); await until(page, () => P(page).su && P(page).su.loaded && !P(page).su.reading, 'the setup'); await pickLast(page); await until(page, () => !P(page).su.reading, 'the project'); return page;
  };
  const P = (page) => page.get('P');
  const until = async (page, f, what) => { for (let i = 0; i < 800 && !f(); i++) await new Promise(r => setTimeout(r, 25)); if (!f()) throw new Error('waited in vain for ' + what); await new Promise(r => setTimeout(r, 40)); };
  const name = async (page, t) => { page.el('su-new-client').value = t; page.el('su-new-client').setSelectionRange = () => {}; page.fire('#su-new-client', 'input'); await new Promise(r => setTimeout(r, 90)); await until(page, () => !P(page).su.reading, 'the name'); };
  const done = (page) => until(page, () => P(page).screen === 'done' && (P(page).done.multi ? P(page).done.runFinish : P(page).done.finish), 'the result');
  const rows = (page) => P(page).done.summary.rows.map(r => r.roll + ' ' + r.state).join(', ');
  const after = (page) => page.el('dn-after').children.map(c => c.textContent).join(' | ');

  console.log('\nthe first sound rolls onto an empty drive\'s top level');
  const drive = H.fresh('Untitled'), one = recorder('MIXER-1', [21, 22]), two = recorder('MIXER-2', [23, 24]);
  await call('offload-prefs-save', { projectsRoot: drive, projectsRoot2: '', backupRoot: '', verifyLevel: 'verify', lastProject: '' });
  ok(await see(drive, one, two) === 'MIXER-1,MIXER-2', 'the empty drive is no card');
  const during = [];
  let page = await load(one, { offloadFinish: async (p) => { const a = await call('offload-finish', p); during.push(await see(drive, one, two)); return a; }, startCopy: async (o) => { const r = await call('start-copy', o); during.push(await see(drive, one, two)); return r; } });
  await name(page, 'ACME'); page.fire('#su-go', 'click'); await done(page);
  ok(rows(page) === 'S001 Verified, S002 Verified' && during.length === 4 && during.every(x => x === 'MIXER-1,MIXER-2'), 'two rolls, and at no scan during them is the drive a card (' + rows(page) + ')');
  ok(await see(drive, one, two) === 'MIXER-1,MIXER-2', 'nor after them, with nothing open any more: the marks on it say so');
  const project = fs.readdirSync(drive).find(n => /_ACME$/.test(n));
  page = await load(two); if (P(page).su.projectName !== project) throw new Error('not the last project');
  page.fire('#su-go', 'click'); await done(page);
  ok(rows(page) === 'S003 Verified, S004 Verified', 'the second card, right after: ' + rows(page));

  console.log('\nstopped between two rolls, the drive gone, a card of its name in (G17)');
  const three = recorder('MIXER-3', [25, 26, 27]); await see(drive, three);
  let n = 0;
  page = await load(three, { offloadFinish: async (p) => { if (++n === 1) { page.fire('#rn-cancel', 'click'); page.fire('#rn-stop-yes', 'click'); } return call('offload-finish', p); } });
  page.fire('#su-go', 'click'); await done(page);
  ok(rows(page) === 'S005 Verified, S006 Not started, S007 Not started' && !page.el('dn-resume').hidden, 'one roll done, two to come: Resume is offered');
  const away = path.join(H.TMP, 'away'); fs.renameSync(drive, away);
  // The mixer names the folder on its card after the production, as the project is named.
  recorder('Untitled', [28], project); const was = tree(drive), listed = await see(drive, three);
  ok(listed === 'MIXER-3,Untitled', 'the recorder\'s card is listed under the drive\'s name (' + listed + ')');
  const shown = rows(page); page.fire('#dn-resume', 'click'); await until(page, () => after(page), 'the reason');
  ok(tree(drive) === was, 'Resume: nothing is written on that card');
  ok(P(page).screen === 'done' && rows(page) === shown && after(page) === 'The projects folder ' + drive + ' looks like a card, so nothing is written there. If it is your drive, choose a folder on it in Settings, not the drive itself.', 'the result stays and says why: "' + after(page).replace(drive, '/Volumes/Untitled') + '"');
  // Unplugged again, the drive is back.
  fs.rmSync(drive, { recursive: true }); fs.renameSync(away, drive); await see(drive, three);
  page.fire('#dn-resume', 'click'); await until(page, () => P(page).screen === 'done' && P(page).done.runFinish && P(page).done.summary.kind === 'verified', 'the rest');
  ok(rows(page) === 'S005 Verified, S006 Verified, S007 Verified' && after(page) === '', 'the drive back: Resume copies the rest (' + rows(page) + ')');

  console.log('\nthe first roll cut short before its reports, a sound template of one\'s own');
  {
    const bare = H.fresh('Bare'), four = recorder('MIXER-4', [21, 22]);
    await call('offload-prefs-save', { projectsRoot: bare, soundTemplate: '{shootdate}_Day{day}/SOUND/{roll}', lastProject: '' }); await see(bare, four);
    // The drive goes when the roll is copied: no report can be written on it.
    const off = path.join(H.TMP, 'bare-away'); let m = 0;
    page = await load(four, { startCopy: async (o) => { const r = await call('start-copy', o); if (++m > 1) return r; fs.renameSync(bare, off); return r.map(x => Object.assign({}, x, { success: false, errors: 1, errorList: [{ file: 'x', error: 'ENXIO' }] })); } });
    await name(page, 'BARE'); page.fire('#su-go', 'click'); await done(page);
    fs.renameSync(off, bare); await see(bare, four);
    const again = await load(four); again.fire('#su-go', 'click'); await until(again, () => P(again).screen === 'done' || again.el('su-reason').textContent, 'an answer');
    if (P(again).screen === 'done') await done(again);
    ok(m > 0 && P(again).screen === 'done' && P(again).done.summary.kind === 'verified', 'the drive back, no report on it: it is still the drive (' + (P(again).screen === 'done' ? P(again).done.summary.title : again.el('su-reason').textContent) + ')');
  }

  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
