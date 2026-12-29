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
  let vols = [], hold = null, scans = 0;   // hold: a scan that waits, with the volumes as it found them
  const V = require('../src/main/volumes');
  V.getMountedVolumes = async () => { scans++; const now = vols; if (hold) await hold; return now; };
  const { detectCamera } = require('../src/main/camera-detect');
  const cw = require('../src/main/card-watch');
  // The temporary folders are the volumes: each is a drive's top level.
  const M = require('../src/main/main-drive'), U = require('../src/main/util'), exec = U.tryExecFile; M.disk.volumes = H.TMP;
  // Mounted volumes, for the drive question: each on a device of its own.
  const mounted = new Set(), lst = M.disk.lstat;
  M.disk.lstat = async (p) => { const st = await lst(p); if (mounted.has(p)) st.dev = -1; return st; };
  let fixed = false;   // what diskutil says of every volume
  U.tryExecFile = async (cmd, a, ...r) => (cmd === 'diskutil' && a[0] === 'info' ? '   Removable Media:           ' + (fixed ? 'Fixed' : 'Removable') + '\n' : exec(cmd, a, ...r));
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
    ok(a.ok === false && a.onCard === true && a.paths.length === 0 && a.error === 'The backup folder ' + card + ' is on the card being copied. Choose another folder in Settings.', 'it is the card being copied: refused, "' + a.error.replace(card, '<card>') + '"');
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
    for (const last of ['', 'ACME_FILM']) { await call('offload-prefs-save', { projectsRoot: mixer, backupRoot: '', lastProject: last }); ok((await see(vol(mixer), vol(lumix, 'sdcard'))).includes(mixer), 'looked at again: listed' + (last ? ', the last project too (G3)' : '')); ok((await call('project-ensure', 'ACME_FILM', lumix)).onCard === true && tree(mixer) === was3, 'a recorder\'s card with a folder of the project\'s name' + (last ? ', the last project used' : '') + ': refused, nothing new on it'); }
    fs.mkdirSync(path.join(lumix, 'Backup'));
    await call('offload-prefs-save', { projectsRoot: main, backupRoot: path.join(lumix, 'Backup') });
    ok((await call('project-ensure', 'ACME_FILM', lumix)).onCard === true && fs.readdirSync(path.join(lumix, 'Backup')).length === 0, 'a folder below the top level of the card being copied: refused too');
  }

  console.log('\nthe volumes are looked at afresh, as they are found (M3)');
  {
    const lumix = camera('cd-LUMIX-m3'), card = recorder('cd-Untitled-m3'), was = tree(card);
    await see(vol(lumix, 'sdcard')); await call('offload-prefs-save', { projectsRoot: main, backupRoot: card, lastProject: '' });
    vols = [vol(lumix, 'sdcard'), vol(card)];     // plugged in, no scan yet
    const now = await call('project-ensure', 'M3', lumix);
    ok(now.onCard === true && tree(card) === was && now.error === 'The backup folder ' + card + ' looks like a card, so nothing is written there. If it is your drive, choose a folder on it in Settings, not the drive itself.', 'a card plugged in a second ago: "' + now.error.replace(card, '<drive>') + '"');
    // The press comes while a scan is under way that has not seen the card.
    let release; await see(vol(lumix, 'sdcard')); hold = new Promise(r => { release = r; });
    const scan = call('cards-refresh'); await new Promise(r => setImmediate(r)); vols = [vol(lumix, 'sdcard'), vol(card)];
    let answered = false; const press = call('project-ensure', 'M3', lumix).then(a => { answered = true; return a; });
    await new Promise(r => setTimeout(r, 40)); ok(!answered, 'a scan under way: the press waits for one that began after it');
    release(); hold = null; await scan; ok((await press).onCard === true && tree(card) === was && !fs.existsSync(path.join(main, 'M3')), 'and is refused, nothing is made');
    // A folder below a drive's top level costs no scan.
    const drive = H.fresh('cd-drive-m3'); for (const d of ['P', 'B']) fs.mkdirSync(path.join(drive, d));
    await call('offload-prefs-save', { projectsRoot: path.join(drive, 'P'), backupRoot: path.join(drive, 'B') });
    scans = 0; ok((await call('project-ensure', 'M3', lumix)).ok === true && scans === 0, 'folders below the top level: no scan');
    // A drive with a folder a camera could have left.
    const misc = H.fresh('cd-SSD'); fs.mkdirSync(path.join(misc, 'Misc')); fs.mkdirSync(path.join(misc, 'FOOTAGE')); vols = [vol(lumix, 'sdcard'), Object.assign(vol(misc), { totalSize: 4e12 })];
    await call('offload-prefs-save', { projectsRoot: misc, backupRoot: '' }); const no = await call('project-ensure', 'M3', lumix);
    ok(no.error === 'The projects folder ' + misc + ' looks like a card, so nothing is written there. If it is your drive, choose a folder on it in Settings, not the drive itself.', 'a drive with a folder Misc on it: "' + no.error.replace(misc, '<drive>') + '"');
    await call('offload-prefs-save', { projectsRoot: path.join(misc, 'FOOTAGE') }); ok((await call('project-ensure', 'M3', lumix)).ok === true, 'and what it says to do works');
    // The second choice is named so.
    await call('offload-prefs-save', { projectsRoot: path.join(H.TMP, 'cd-away', 'X'), projectsRoot2: misc });
    mounted.add(misc); await see(vol(lumix, 'sdcard')); vols = [vol(lumix, 'sdcard'), vol(misc)];
    const two = await call('project-ensure', 'M3', lumix, misc);
    ok(two.onCard === true && two.error.startsWith('The second choice ' + misc + ' looks like a card, so nothing is written there.'), 'the second choice, the top level of a card just plugged in: "' + two.error.replace(misc, '<drive>') + '"');
    // Once the scan has listed it, the question which drive is used says no by itself.
    const listed = await call('project-ensure', 'M3', lumix, misc);
    ok(listed.ok === false && listed.drive.choice === 0 && !fs.existsSync(path.join(misc, 'M3')), 'and once it is listed: "' + listed.error + '"');
    ok(await call('resume-refusal', [path.join(misc, 'M3')], lumix) === 'The second choice ' + misc + ' looks like a card, so nothing is written there. If it is your drive, choose a folder on it in Settings, not the drive itself.', 'a Resume that goes there: named as Settings name it');
    ok(await call('resume-refusal', [path.join(drive, 'P', 'M3'), path.join(misc, 'M3')], lumix).then(t => /^The second choice /.test(t)) && await call('resume-refusal', [path.join(drive, 'P', 'M3')], lumix) === '' && await call('resume-refusal', null, lumix) === '', 'only the folder that is on a card is named; none, no refusal');
    const onIt = path.join(lumix, 'Backup'); fs.mkdirSync(onIt); await call('offload-prefs-save', { projectsRoot: main, projectsRoot2: '', backupRoot: onIt });
    ok(await call('resume-refusal', [path.join(main, 'M3'), path.join(onIt, 'M3')], lumix) === 'The backup folder ' + onIt + ' is on the card being copied. Choose another folder in Settings.', 'a folder on the card being copied: said so');
    ok(await call('resume-refusal', [path.join(main, 'M3'), path.join(misc, 'M3')], lumix).then(t => t.startsWith('The backup folder ' + misc + ' looks like a card')), 'a second folder that Settings do not name any more is the backup');
    { const real = fs.realpathSync.native(misc), link = path.join(main, 'link'), was = M.disk.volumes; fs.symlinkSync(misc, link); M.disk.volumes = path.dirname(real); ok(M.topLevel(link) === real && M.topLevel(path.join(link, 'FOOTAGE')) === '', 'a link to a drive\'s top level is that top level'); M.disk.volumes = was; fs.unlinkSync(link); }
    // A portable SSD of sound files, and a drive an open offload writes to.
    const ssd = H.fresh('cd-MUSIC'); fs.writeFileSync(path.join(ssd, 'a.mp3'), 'x'); fs.writeFileSync(path.join(ssd, 'b.mp3'), 'x');
    await call('offload-prefs-save', { projectsRoot: ssd, backupRoot: '' }); vols = [vol(lumix, 'sdcard'), vol(ssd)];
    fixed = true; ok((await call('project-ensure', 'M3', lumix)).ok === true, 'a drive of sound files that diskutil calls Fixed is a drive');
    const mark = path.join(ssd, 'M3', '.offload.json'), marked = fs.existsSync(mark); fs.rmSync(path.join(ssd, 'M3'), { recursive: true }); fixed = false; ok((await call('project-ensure', 'M3', lumix)).onCard === true, 'the same, Removable: it looks like a card');
    call('popover-run', [lumix]); const om = require('../src/main/offload-main');
    om.runStarted({}, { mode: 'pro', offload: { project: 'M3' } }, [{ path: path.join(ssd, 'M3'), name: 'M3' }], [{ path: lumix }]); om.runEnded();
    ok(marked && (await call('project-ensure', 'M3', card)).ok === true && fs.existsSync(mark), 'an open offload writes there: it is the drive');
    call('popover-run', []); ok((await call('project-ensure', 'M3', card)).ok === true, 'that one over, no report on it yet: the mark made with the project folder says it is the drive');
    fs.rmSync(mark); ok((await call('project-ensure', 'M3', card)).onCard === true, 'without the mark: judged again');
    // The same through the real start-copy: main.js hands over the card, or nothing is known as open.
    call('popover-run', [lumix]); await call('start-copy', { sources: [{ path: lumix, name: 'LUMIX', counter: '001' }], destinations: [{ path: path.join(ssd, 'M3'), name: 'M3' }], options: { mode: 'fast', folderTemplate: '{roll}', offload: { project: 'M3' } } });
    for (const n of ['.offload.json', 'INGESTO_report.html']) fs.rmSync(path.join(ssd, 'M3', n), { force: true });
    ok((await call('project-ensure', 'M3', card)).ok === true, 'a copy started by start-copy: its drive is known as one, with no mark on it'); fs.rmSync(path.join(ssd, 'M3', '.offload.json')); call('popover-run', []);
    ok((await call('project-ensure', 'M3', card)).onCard === true, 'and is judged again when the offload is over');
    const mute = camera('cd-mute'), wasMute = tree(mute); await call('offload-prefs-save', { projectsRoot: mute, backupRoot: '' }); await see(vol(lumix, 'sdcard'), vol(mute, 'sdcard'));
    vols = [vol(lumix, 'sdcard'), Object.assign(vol(mute, 'sdcard'), { unresponsive: true, camera: null, totalSize: 0 })]; const silent = await call('project-ensure', 'M3', lumix);
    ok(silent.onCard === true && tree(mute) === wasMute && silent.error === 'The projects folder ' + mute + ' gave no answer, so nothing is written there. Try again in a moment.', 'a listed card that gives no answer at the press: "' + silent.error.replace(mute, '<drive>') + '"');
    // While an offload is open elsewhere, a mixer's card with a folder of its project's name: K1 takes the sound answer back, the press judges it as it was found.
    const mix = H.fresh('cd-Untitled-open'); fs.mkdirSync(path.join(mix, 'OPEN')); WAV.writeWav(path.join(mix, 'OPEN', 'T001.WAV'), { originator: 'Sound Dev: 702T S#1' }); const wasMix = tree(mix);
    await call('offload-prefs-save', { projectsRoot: main, backupRoot: mix }); call('popover-run', [lumix]);
    om.runStarted({}, { mode: 'pro', offload: { project: 'OPEN' } }, [{ path: path.join(main, 'OPEN'), name: 'OPEN' }], [{ path: lumix }]); om.runEnded();
    ok(!(await see(vol(lumix, 'sdcard'), vol(mix))).includes(mix) && (await call('project-ensure', 'M3', card)).onCard === true && tree(mix) === wasMix, 'a card that the list leaves out for the open offload\'s project: refused all the same');
    call('popover-run', []);
    // The first drive is plugged in while the scan for the second one's top level runs.
    const first = path.join(H.TMP, 'cd-first', 'X'), second = H.fresh('cd-second-top'); let go; await see(vol(lumix, 'sdcard'));
    mounted.add(second); mounted.add(path.dirname(first));
    await call('offload-prefs-save', { projectsRoot: first, projectsRoot2: second, backupRoot: '' }); await call('cards-refresh');
    hold = new Promise(r => { go = r; }); const late = call('project-ensure', 'M3', lumix, second); await new Promise(r => setTimeout(r, 60));
    fs.mkdirSync(first, { recursive: true }); go(); hold = null; const ans = await late;
    ok(ans.ok === false && ans.drive.choice === 1 && fs.readdirSync(second).length === 0, 'the first drive comes back during the scan: nothing is made on the second');
    await call('offload-prefs-save', { projectsRoot: main, projectsRoot2: '', backupRoot: '' });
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

  console.log('\nthe footage drive in the panel (7b, Q1)');
  {
    const ssd = H.fresh('cd-footage'), at = path.join(ssd, 'FOOTAGE'), lumix = camera('cd-LUMIX-4'), four = () => Object.assign(vol(ssd), { totalSize: 4e12 }), listed = async () => (await see(vol(lumix, 'sdcard'), four())).includes(ssd);
    for (const d of ['Misc', 'FOOTAGE']) fs.mkdirSync(path.join(ssd, d));
    const none = { projectsRoot: main, projectsRoot2: '', backupRoot: '' }, set = (o) => call('offload-prefs-save', Object.assign({}, none, o));
    await set({}); ok(await listed(), 'a drive with Misc on it that no setting names: listed');
    for (const key of ['projectsRoot', 'projectsRoot2', 'backupRoot']) { await set({ [key]: at }); ok(!(await listed()), key + ' is on it: not listed, so the panel does not open for it'); }
    await set({ backupRoot: path.join(ssd, 'GONE') }); ok(await listed(), 'a folder that is not there now: listed');
    await set({ backupRoot: ssd }); ok(await listed(), 'its top level, no project of this app: listed');
    fs.mkdirSync(path.join(ssd, 'OLD')); fs.writeFileSync(path.join(ssd, 'OLD', '.offload.json'), '{}'); ok(!(await listed()), 'with one: not listed');
    const cam = H.card(H.fresh('cd-cam-footage'), { 'DCIM/100GOPRO/GX010001.MP4': 500, 'FOOTAGE/x.txt': 'x' }), sd = H.card(H.fresh('cd-sd-footage'), { 'MISC/x': 'x', 'FOOTAGE/x.txt': 'x' });
    for (const [what, c, fsType] of [['a camera card', cam, 'usb'], ['one on the SD protocol', sd, 'sdcard']]) { await set({ backupRoot: path.join(c, 'FOOTAGE') }); ok((await see(vol(c, fsType))).includes(c), what + ' with a folder of that name: a card'); }
    await set({});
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
    // The last step of an offload of one roll, by the real handler (G4): Quit speaks of the reports.
    const quit = () => require('../src/main/offload-main').quitText('message'); let go; const slow2 = new Promise(r => { go = r; });
    F.register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { userData: () => H.fresh('cd-ud2'), lastRun: () => ({ dests: [{ path: dests.first, name: 'x' }], mode: 'pro' }), deps: { printPdf: async () => { await slow2; return Buffer.from('%PDF'); }, notify: () => true } });
    for (const [what, extra, says] of [['one roll', {}, true], ['a roll of several, more to come', { runId: 'q1', last: false }, false], ['the last roll of several', { runId: 'q1', last: true }, true]]) {
      call('popover-run', ['/Volumes/A']); const p = handlers['offload-finish']({}, Object.assign(roll('A003', 'first'), extra)); await new Promise(r => setTimeout(r, 20));
      ok(/still being written/.test(quit()) === says, what + ': Quit ' + (says ? 'says that the reports are still being written' : 'says that an ingest runs'));
      go(); await p; await new Promise(r => setImmediate(r)); ok(quit() === '', 'and not once they are');
      call('popover-run', []);
    }
    // The history line is there before the printer is asked (brief 7b, Q3): the drive can go while it prints.
    {
      const one = path.join(H.fresh('cd-hist-one'), 'F'), two = path.join(H.fresh('cd-hist-two'), 'F'), rel = '20261221_Day01/Camera_Media/A_CAM/A001', root = path.join(one, 'HIST'), dir = path.join(root, rel); fs.mkdirSync(two); fs.mkdirSync(dir, { recursive: true });
      mounted.add(path.dirname(one)); mounted.add(path.dirname(two));
      await call('offload-prefs-save', { projectsRoot: one, projectsRoot2: two, backupRoot: '' });
      let print, asked; const paper = new Promise(r => { print = r; }), first = new Promise(r => { asked = r; }), ud = H.loadMain().userData;
      const p = F.finishRoll(Object.assign(roll('A001', 'first'), { project: 'HIST', results: [{ success: true, errors: 0, errorList: [], destPath: dir, relFolder: rel, totalFiles: 0, totalBytes: 0, fileList: [] }] }),
        { userData: ud, runDests: [{ path: root, name: 'HIST' }], mode: 'pro', printPdf: async () => { asked(); await paper; return Buffer.from('%PDF'); } });
      await first;
      const has = require('../src/main/local-history').readEntries(ud).filter(e => e.rec.offload && e.rec.offload.project === 'HIST');
      ok(has.length === 1 && has[0].rec.offload.roll === 'A001' && fs.existsSync(path.join(root, 'INGESTO_report.html')), 'while the first PDF is printed: the roll is in the history, and the project report is written');
      const off = path.join(H.TMP, 'cd-hist-off'); fs.renameSync(path.dirname(one), off); mounted.delete(path.dirname(one));
      const st = await call('project-state', 'HIST');
      ok(st.drive.choice === 2 && st.byLetter.A === 1 && st.days['2026-12-21'] === 1, 'the drive pulled then: the second choice goes on after A001 of Day01 (' + JSON.stringify([st.byLetter, st.days]) + ')');
      fs.renameSync(off, path.dirname(one)); print(); const r = await p;
      ok(r.historyAdded && !!r.reports.rollPdf && !!r.reports.dayPdf && !r.errors.length && require('../src/main/local-history').readEntries(ud).filter(e => e.rec.offload && e.rec.offload.project === 'HIST').length === 1, 'and then the PDFs, the roll once in the history');
      await call('offload-prefs-save', { projectsRoot: main, projectsRoot2: '', backupRoot: '' });
    }
    const bad = F.inTurn(true, () => { throw new Error('x'); }).catch(e => e.message), after = F.inTurn(true, () => 'on');
    ok(await bad === 'x' && await after === 'on' && (await new Promise(r => setImmediate(() => r(F.writingLast())))) === 0, 'a step that fails does not hold the next one');
  }

  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
