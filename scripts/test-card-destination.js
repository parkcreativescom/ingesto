#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// A card is never a destination (brief 6b, N1), and the finish steps run in the
// order they came (N7): the real handlers of the main process, with temporary
// folders standing in for the volumes. A projects or backup folder that is a drive's
// top level is there for whatever is mounted under that name, a card too.
//
//   node scripts/test-card-destination.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('./lib/harness');
const WAV = require('./lib/wav');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

(async () => {
  // The volumes main sees: set by each case, before main.js takes the function.
  let vols = [];
  const V = require('../src/main/volumes');
  V.getMountedVolumes = async () => vols;
  const { detectCamera } = require('../src/main/camera-detect');
  const cw = require('../src/main/card-watch');
  const { call } = H.loadMain({ ready: true });
  await new Promise(r => setTimeout(r, 30));
  const vol = (p, fsType) => ({ name: path.basename(p), label: path.basename(p), path: p, isSystem: false, isNetwork: false, fsType: fsType || 'usb', totalSize: 64e9, camera: detectCamera(p) || null });
  const see = async (...l) => { vols = l; return (await call('cards-refresh')).map(c => c.path); };
  const recorder = (name) => { const d = H.fresh(name); for (const [day, f] of [['20261221', 'T001.WAV'], ['20261222', 'T002.WAV']]) { fs.mkdirSync(path.join(d, day)); WAV.writeWav(path.join(d, day, f), { originator: 'Sound Dev: 702T S#1' }); } return d; };
  const camera = (name) => H.card(H.fresh(name), { 'DCIM/100_PANA/P1.MP4': 5000, 'DCIM/100_PANA/P2.MP4': 6000 });
  const tree = (d) => fs.readdirSync(d, { recursive: true }).sort().join();
  const main = H.fresh('cd-raid');

  console.log('\nthe backup folder is a drive\'s top level, the drive is away, a card has its name');
  for (const fsType of ['usb', 'sdcard']) {
    const card = recorder('cd-Untitled-' + fsType), was = tree(card);
    await call('offload-prefs-save', { projectsRoot: main, backupRoot: card, lastProject: '' });
    ok((await see(vol(card, fsType))).join() === card, fsType + ': the recorder\'s card is listed');
    const a = await call('project-ensure', 'ACME_FILM', card);
    ok(a.ok === false && a.onCard === true && a.paths.length === 0 && a.error === 'The backup folder ' + card + ' is on a card. Connect the drive, or choose the folder again in Settings.', 'it is the card being copied: refused, "' + a.error.replace(card, '<card>') + '"');
    ok(tree(card) === was && !fs.existsSync(path.join(main, 'ACME_FILM')), 'nothing new on the card, and nothing on the main drive');
    const now = (await see(vol(card, fsType))).join();
    ok(now === card && cw.current()[0].camera && cw.current()[0].camera.audio === true, 'looked at again: still listed, still a recorder');
  }

  console.log('\nanother card is copied while that one is in');
  {
    const rec = recorder('cd-Untitled-2'), lumix = camera('cd-LUMIX'), was = tree(rec);
    await see(vol(rec), vol(lumix, 'sdcard'));
    await call('offload-prefs-save', { projectsRoot: main, backupRoot: rec });
    const b = await call('project-ensure', 'ACME_FILM', lumix);
    ok(b.ok === false && b.onCard === true && /^The backup folder /.test(b.error), 'the backup folder is on the other card: refused');
    await call('offload-prefs-save', { projectsRoot: rec, backupRoot: '' });
    const p = await call('project-ensure', 'ACME_FILM', lumix);
    ok(p.ok === false && /^The projects folder /.test(p.error), 'the projects folder there: refused, and it says which setting');
    ok(tree(rec) === was && !fs.existsSync(path.join(main, 'ACME_FILM')) && (await see(vol(rec), vol(lumix, 'sdcard'))).length === 2, 'nothing new on either card, both still listed');
    const cam2 = camera('cd-Untitled-cam'), was2 = tree(cam2);
    await see(vol(cam2, 'sdcard'), vol(lumix, 'sdcard'));
    await call('offload-prefs-save', { projectsRoot: main, backupRoot: cam2 + '/' });
    ok((await call('project-ensure', 'ACME_FILM', lumix)).onCard === true && tree(cam2) === was2, 'a camera card of that name, the setting with a slash at its end: the same');
    // A mixer that names the card's folder after the production, as the project is named.
    const mixer = H.fresh('cd-Untitled-mixer'); fs.mkdirSync(path.join(mixer, 'ACME_FILM')); WAV.writeWav(path.join(mixer, 'ACME_FILM', 'T001.WAV'), { originator: 'Sound Dev: 702T S#1' });
    const was3 = tree(mixer); await see(vol(mixer), vol(lumix, 'sdcard'));
    for (const last of ['', 'ACME_FILM']) { await call('offload-prefs-save', { projectsRoot: mixer, backupRoot: '', lastProject: last }); ok((await call('project-ensure', 'ACME_FILM', lumix)).onCard === true && tree(mixer) === was3, 'a recorder\'s card with a folder of the project\'s name' + (last ? ', the last project used' : '') + ': refused, nothing new on it'); }
    fs.mkdirSync(path.join(lumix, 'Backup'));
    await call('offload-prefs-save', { projectsRoot: main, backupRoot: path.join(lumix, 'Backup') });
    ok((await call('project-ensure', 'ACME_FILM', lumix)).onCard === true && fs.readdirSync(path.join(lumix, 'Backup')).length === 0, 'a folder below the top level of the card being copied: refused too');
  }

  console.log('\ndrives work as before');
  {
    const lumix = camera('cd-LUMIX-2');
    const drive = H.fresh('cd-drive'); fs.mkdirSync(path.join(drive, 'Backup'));
    await see(vol(lumix, 'sdcard'), vol(drive));
    await call('offload-prefs-save', { projectsRoot: main, backupRoot: path.join(drive, 'Backup'), lastProject: '' });
    const a = await call('project-ensure', 'ONE', lumix);
    ok(a.ok === true && a.paths.length === 2 && fs.existsSync(path.join(drive, 'Backup', 'ONE')), 'a folder below the drive\'s top level');
    await call('offload-prefs-save', { backupRoot: drive });
    ok((await call('project-ensure', 'TWO', lumix)).ok === true, 'the top level of a drive that is not listed as a card');
    // A drive that looks like a card (it holds DCIM) but has the projects of this app on it.
    const like = camera('cd-drive-dcim'); fs.mkdirSync(path.join(like, 'OLD_ONE')); fs.writeFileSync(path.join(like, 'OLD_ONE', '.offload.json'), '{}');
    ok((await see(vol(lumix, 'sdcard'), vol(like))).includes(like), 'a drive with a DCIM folder is listed as a card');
    await call('offload-prefs-save', { backupRoot: like, lastProject: 'ELSEWHERE' });
    ok((await call('project-ensure', 'NEW_ONE', lumix)).ok === true && (await call('project-ensure', 'OLD_ONE', lumix)).ok === true, 'an earlier project of this app is on it: it is the drive, for that project and for a new one');
    fs.rmSync(path.join(like, 'OLD_ONE', '.offload.json')); fs.writeFileSync(path.join(like, 'OLD_ONE', 'INGESTO_report.html'), 'x');
    ok((await call('project-ensure', 'NEXT_ONE', lumix)).ok === true, 'known by the project report as well');
  }

  console.log('\nthe second choice for the main drive is no card either');
  {
    // Sound and nothing else on it, as while its first sound roll is being copied there.
    const lumix = camera('cd-LUMIX-3'), second = recorder('cd-second'); fs.mkdirSync(path.join(second, 'FOOTAGE'));
    await call('offload-prefs-save', { projectsRoot: main, projectsRoot2: '', backupRoot: '' });
    ok((await see(vol(lumix, 'sdcard'), vol(second))).includes(second), 'a drive of sound files that is no destination is listed');
    await call('offload-prefs-save', { projectsRoot2: path.join(second, 'FOOTAGE') });
    ok(!(await see(vol(lumix, 'sdcard'), vol(second))).includes(second), 'with the second choice on it, it is not');
    await call('offload-prefs-save', { projectsRoot2: '' });
  }

  console.log('\nthe finish steps run in the order they came');
  {
    const F = require('../src/main/offload-finish');
    const log = []; let release; const slow = new Promise(r => { release = r; });
    const handlers = {}, dests = { first: H.fresh('cd-run-first'), second: H.fresh('cd-run-second') }; let last = 'first';
    F.register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { userData: () => H.fresh('cd-ud'), lastRun: () => ({ dests: [{ path: dests[last], name: last }], mode: 'pro' }),
      deps: { printPdf: async (f) => { const roll = /A00\d/.exec(f)[0]; log.push('print ' + roll); if (roll === 'A001') await slow; log.push('printed ' + roll); return Buffer.from('%PDF'); }, notify: (o) => { log.push('say ' + o.title); return true; }, eject: async () => ({ ok: true }) } });
    const roll = (name, dir) => { const rel = '20261221_Day01/Camera_Media/A_CAM/' + name, d = path.join(dests[dir], rel); fs.mkdirSync(d, { recursive: true });
      return { roll: name, project: 'P', media: 'camera', dayNo: 1, shootDate: '2026-12-21', summary: { kind: 'verified', title: 'Verified', lead: '' }, source: { path: '/x', name: 'x' },
        results: [{ success: true, errors: 0, errorList: [], destPath: d, relFolder: rel, totalFiles: 0, totalBytes: 0, fileList: [] }] }; };
    const p1 = handlers['offload-finish']({}, roll('A001', 'first'));
    last = 'second';
    const p2 = handlers['offload-finish']({}, roll('A002', 'second'));
    await new Promise(r => setTimeout(r, 150));
    ok(log.join() === 'print A001', 'the first one\'s PDF is slow: the second waits (' + log.join() + ')');
    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    ok(log.filter(x => /^say/.test(x)).join() === 'say A001 verified,say A002 verified' && log.indexOf('say A001 verified') < log.indexOf('print A002'), 'then one after the other: ' + log.join(', '));
    ok(r1.verified && r2.verified && /cd-run-first/.test(r1.reports.rollPdf) && /cd-run-second/.test(r2.reports.rollPdf), 'each for the drives of its own run, not of the last one started');
    const bad = F.inTurn(true, () => { throw new Error('x'); }).catch(e => e.message), after = F.inTurn(true, () => 'on');
    ok(await bad === 'x' && await after === 'on' && (await new Promise(r => setImmediate(() => r(F.writingLast())))) === false, 'a step that fails does not hold the next one');
  }

  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
