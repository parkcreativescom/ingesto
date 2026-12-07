#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Which volumes are cards (src/main/card-watch.js), and that a card arriving
// or leaving is announced once, while the cards present at launch are not.
//
//   node scripts/test-card-watch.js
//
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../src/main/card-watch');
const prefs = require('../src/main/offload-prefs');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'offload-cardwatch-'));
const dir = (name, sub) => { const d = path.join(TMP, name); fs.mkdirSync(path.join(d, sub || ''), { recursive: true }); return d; };
const vol = (o) => Object.assign({ name: 'X', path: dir('plain'), isSystem: false, isNetwork: false, fsType: 'external', camera: null }, o);

(async () => {
  console.log('\nwhat is a card');
  ok(W.isCard(vol({ fsType: 'sdcard' })), 'a volume on the SD protocol');
  ok(W.isCard(vol({ camera: { brand: 'Sony', model: 'FX3' } })), 'a volume where a camera was detected');
  ok(W.isCard(vol({ path: dir('dcim', 'DCIM/100MSDCF') })), 'a volume with a DCIM folder (a USB reader, a test disk image)');
  ok(W.isCard(vol({ path: dir('private', 'PRIVATE/M4ROOT') })), 'a volume with a PRIVATE folder');
  ok(W.isCard(vol({ path: dir('lower', 'dcim') })), 'folder names in any case');
  ok(!W.isCard(vol({})), 'not an ordinary external drive');
  ok(!W.isCard(vol({ path: '/', isSystem: true, fsType: 'ssd' })), 'not the system disk');
  ok(!W.isCard(vol({ path: dir('sysdcim', 'DCIM'), isSystem: true })), 'not a system volume outside /Volumes, whatever it holds');
  ok(!W.isCard(vol({ isNetwork: true, fsType: 'sdcard', path: dir('net', 'DCIM') })), 'not a network share, even one holding DCIM');
  ok(!W.isCard(vol({ isVirtual: true, path: dir('virt', 'DCIM') })), 'not a volume served by a program (FUSE, Codex HDE)');
  ok(!W.isCard(vol({ unresponsive: true, fsType: 'sdcard' })), 'not a volume that does not answer');
  ok(!W.isCard(null) && !W.isCard({}), 'not nothing');
  // The built-in slot: Internal, so system. Only a separate mount under
  // /Volumes can pass, and the boot volume's link there never does.
  ok(!W.isSlotCard({ path: '/Volumes/Macintosh HD', fsType: 'sdcard' }) || !fs.existsSync('/Volumes/Macintosh HD'),
     'the boot volume\'s own link in /Volumes is not a slot card');
  ok(!W.isSlotCard({ path: '/Volumes/../etc', fsType: 'sdcard' }), 'a path that is not directly under /Volumes is not either');

  console.log('\narrivals and departures');
  {
    const A = vol({ name: 'A', path: dir('A', 'DCIM') });
    const B = vol({ name: 'B', path: dir('B', 'PRIVATE') });
    const drive = vol({ name: 'DRIVE', path: dir('DRIVE') });
    const lists = [[A, drive], [A, B, drive], [A, drive], [A, drive]];
    let i = 0;
    const cards = [], gone = [];
    await W.start({ getVolumes: async () => lists[Math.min(i++, lists.length - 1)], onCard: v => cards.push(v.name), onGone: p => gone.push(p) });
    ok(cards.length === 0 && gone.length === 0, 'the cards present at launch are not announced');
    ok(W.current().map(v => v.name).join() === 'A', 'but they are listed (the panel\'s idle screen)');
    await W.refresh();
    ok(cards.join() === 'B', 'a card that arrives is announced once');
    ok(W.current().map(v => v.name).sort().join() === 'A,B', 'and listed');
    await W.refresh();
    ok(gone.length === 1 && gone[0] === B.path && cards.length === 1, 'a card that leaves is announced once, by its path');
    await W.refresh();
    ok(cards.length === 1 && gone.length === 1, 'nothing more when nothing changed');
  }
  {
    // Two mount events during one scan: one more scan, not two in parallel.
    let calls = 0, inFlight = 0, maxInFlight = 0;
    await W.start({ getVolumes: async () => { calls++; inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(r => setTimeout(r, 20)); inFlight--; return []; } });
    calls = 0;
    await Promise.all([W.refresh(), W.refresh(), W.refresh()]);
    ok(maxInFlight === 1 && calls === 2, 'mount events during a scan are folded into one more scan (' + calls + ')');
  }
  {
    // A card in the built-in slot skipped camera detection; enrich fills it in.
    const C = vol({ name: 'C', path: dir('C', 'DCIM') });
    let list = [];
    const seen = [];
    await W.start({ getVolumes: async () => list, onCard: v => seen.push(v), enrich: v => Object.assign({}, v, { camera: { brand: 'Test', model: 'T1' } }) });
    list = [C];
    await W.refresh();
    ok(seen.length === 1 && seen[0].camera && seen[0].camera.model === 'T1', 'the card announced carries what enrich added');
  }

  console.log('\nthe panel\'s settings file');
  {
    const d = path.join(TMP, 'prefs');
    const p0 = prefs.load(d);
    ok(p0.autoOpen === true && p0.verifyLevel === 'reread' && p0.rolloverHour === 4 && p0.autoStart === false && p0.ejectAfterVerified === false,
       'defaults: open on insert, verify and re-read, new day at 04:00, no auto-start, no eject');
    ok(p0.cameraTemplate === '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}' && p0.soundTemplate === '{shootdate}_Day{day}/Sound_Media/{roll}',
       'the two templates');
    const p1 = prefs.save(d, { projectsRoot: '/Volumes/RAID/Projects', rolloverHour: 30, verifyLevel: 'bogus', autoOpen: 'yes', role: '' });
    ok(p1.projectsRoot === '/Volumes/RAID/Projects', 'a path is kept');
    ok(p1.rolloverHour === 4 && p1.verifyLevel === 'reread' && p1.autoOpen === true && p1.role === 'DIT', 'wrong values fall back to the defaults');
    ok(prefs.save(d, { projectsRoot: 'relative/path' }).projectsRoot === '/Volumes/RAID/Projects', 'a relative path is refused');
    ok(prefs.load(d).projectsRoot === '/Volumes/RAID/Projects', 'and it reads back');
    const v = prefs.verifyOptions('reread'), c = prefs.verifyOptions('verify'), s = prefs.verifyOptions('size'), f = prefs.verifyOptions('fast');
    ok(v.mode === 'pro' && v.proDoubleRead && v.ascMhl && c.mode === 'pro' && !c.proDoubleRead && c.ascMhl, 'the two verifying levels are PRO, with a manifest');
    ok(s.mode === 'normal' && !s.ascMhl && f.mode === 'fast' && !f.ascMhl, 'size check and copy only write none');
  }

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
