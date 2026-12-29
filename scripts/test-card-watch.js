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

  console.log('\nwhich drive is a card (review 2 and 6)');
  {
    const named = { brand: 'Sound Devices', model: '702T', audio: true }, unnamed = { brand: 'Audio recorder', model: 'Audio recorder', audio: true };
    ok(W.isCard(vol({ camera: unnamed, fsType: 'sdcard' })) && W.isCard(vol({ camera: unnamed, fsType: 'usb', totalSize: 64e9 })), 'sound and nothing else, no name: a card on the SD protocol and on a removable USB drive');
    ok(!W.isCard(vol({ camera: unnamed, fsType: 'ssd', totalSize: 1e12 })) && !W.isCard(vol({ camera: unnamed, fsType: 'external', totalSize: 1e12 })), 'but not on an SSD or an external drive');
    ok(!W.isCard(vol({ camera: unnamed, fsType: 'usb', totalSize: 4e12 })) && W.isCard(vol({ camera: unnamed, fsType: 'usb', totalSize: 2e12 })) && W.isCard(vol({ camera: unnamed, fsType: 'usb', totalSize: 0 })), 'nor on a USB drive over 2 TB (2 TB, and a size not known, are inside)');
    ok(W.isCard(vol({ camera: named, fsType: 'ssd', totalSize: 4e12 })) && W.isCard(vol({ camera: named, fsType: 'external' })), 'a recorder named by its layout or header stays a card on any volume');
    ok(W.isCard(vol({ camera: unnamed, fsType: 'external', path: dir('dcim2', 'DCIM') })), 'a volume with a card\'s folders is a card whatever the walk said');
    ok(W.canBeCard(vol({ fsType: 'sdcard' })) && !W.canBeCard(vol({ fsType: 'ssd' })), 'canBeCard');
    // G6: a USB protocol says nothing about a portable SSD; what diskutil says of removable media does.
    ok(W.isCard(vol({ camera: unnamed, fsType: 'external', removable: true, totalSize: 32e9 })) && W.isCard(vol({ camera: unnamed, fsType: 'ssd', removable: true, totalSize: 64e9 })), 'removable media (a disk image, a reader, a stick): a card whatever the protocol');
    ok(!W.isCard(vol({ camera: unnamed, fsType: 'usb', removable: false, totalSize: 1e12 })), 'a portable SSD on USB, "Fixed": not a card');
    ok(!W.isCard(vol({ camera: unnamed, fsType: 'usb', removable: true, totalSize: 4e12 })) && W.isCard(vol({ camera: unnamed, fsType: 'usb', removable: true, totalSize: 2e12 })), 'removable but over 2 TB: not a card');
    ok(W.isCard(vol({ camera: named, fsType: 'usb', removable: false })) && W.isCard(vol({ camera: unnamed, fsType: 'sdcard', removable: false })), 'a named recorder, and the SD protocol, do not depend on it');
    ok(W.removableFrom('   Removable Media:          Removable\n') === true && W.removableFrom('   Removable Media:          Fixed') === false && W.removableFrom('   Removable Media:          Unknown') === null && W.removableFrom('') === null && W.removableFrom(null) === null, 'diskutil\'s answer: Removable, Fixed, anything else is no answer');
    if (process.platform === 'darwin') {
      const real = require('child_process').spawnSync('diskutil', ['info', '/'], { encoding: 'utf8' });
      ok(real.status !== 0 || W.removableFrom(real.stdout) === false, 'the real diskutil on the startup volume: Fixed');
    }
    {
      const asked = [];
      const vs = [{ path: '/Volumes/A', fsType: 'usb', camera: unnamed }, { path: '/Volumes/B', fsType: 'sdcard', camera: unnamed }, { path: '/Volumes/C', fsType: 'usb', camera: named },
        { path: '/Volumes/D', fsType: 'usb', camera: null }, { path: '/Volumes/E', fsType: 'usb', camera: unnamed }, { path: '/Volumes/F', fsType: 'usb', camera: unnamed }];
      const out = await W.markRemovable(vs, async (p) => { asked.push(p); if (p === '/Volumes/E') throw new Error('x'); return p === '/Volumes/A' ? false : p === '/Volumes/F' ? null : true; });
      ok(asked.join() === '/Volumes/A,/Volumes/E,/Volumes/F', 'only the volumes with the unnamed answer, off the SD protocol, are asked (' + asked.join() + ')');
      ok(out[0].removable === false && out[1] === vs[1] && out[2] === vs[2] && out[3] === vs[3] && !('removable' in out[4]) && !('removable' in out[5]), 'the answer goes on the volume; no answer, or an error: nothing is put there (as now)');
      ok(W.isCard(out[4]) && !W.isCard(out[0]), 'and isCard follows: the one macOS did not answer for stays a USB card, the Fixed one is not');
    }
    {
      // The whole of it, with stand-ins for the volume list and for diskutil.
      const asked = [];
      const list = [{ path: '/Volumes/RAID', fsType: 'ssd', camera: named }, { path: '/Volumes/Stick', fsType: 'usb', camera: unnamed }, { path: '/Volumes/SSD', fsType: 'usb', camera: unnamed }];
      const got = await W.watchedVolumes({ getVolumes: async () => list, roots: ['/Volumes/RAID/Projects'], exists: (p) => p === '/Volumes/RAID/Projects',
        ask: async (p) => { asked.push(p); return p === '/Volumes/Stick'; } });
      ok(got[0].camera === null && got[1].removable === true && got[2].removable === false && asked.join() === '/Volumes/Stick,/Volumes/SSD', 'watchedVolumes: the destination loses its sound answer, only the unnamed ones are asked');
      ok(W.isCard(got[1]) && !W.isCard(got[2]) && !W.isCard(got[0]), 'so the stick is a card, the portable SSD and the destination are not');
    }
    {
      // R1: what is at the place of a configured folder is asked too when a camera was seen on it, and nothing else is.
      const asked = [], cam = { brand: 'RED', model: '' };
      const vs = [{ path: '/Volumes/RAID', fsType: 'usb', camera: cam }, { path: '/Volumes/TOP', fsType: 'usb', camera: cam }, { path: '/Volumes/CARD', fsType: 'usb', camera: cam }, { path: '/Volumes/EMPTY', fsType: 'usb', camera: null }, { path: '/Volumes/SD', fsType: 'sdcard', camera: cam }];
      const got = await W.watchedVolumes({ getVolumes: async () => vs, roots: ['/Volumes/RAID/FOOTAGE', '/Volumes/TOP', '/Volumes/EMPTY/x', '/Volumes/SD'], exists: () => true, ask: async (p) => { asked.push(p); return false; } });
      ok(asked.join() === '/Volumes/RAID,/Volumes/TOP' && got[0].removable === false && got[2] === vs[2], 'a camera on the volume of a configured folder: asked whether it is removable (' + asked.join() + '), no other volume is');
      asked.length = 0; await W.markRemovable(['RAID 1', 'RAID 2', 'OTHER 1'].map(n => ({ path: '/Volumes/' + n, fsType: 'usb', camera: cam })), async (p) => { asked.push(p); return false; }, ['/Volumes/RAID/FOOTAGE']);
      ok(asked.join() === '/Volumes/RAID 1', 'and the one mounted as "RAID 1", where the drive goes beside a folder left behind (' + asked.join() + ')');
      asked.length = 0; await W.markRemovable([{ path: '/Volumes/SSD 1', fsType: 'usb', camera: cam }], async (p) => { asked.push(p); return false; }, ['/Volumes/SSD 1/FOOTAGE']);
      ok(asked.join() === '/Volumes/SSD 1', 'and a drive whose own name ends in " 1"');
      // S2: diskutil can be too slow for a drive that is spinning up.
      const mute = await W.markRemovable([{ path: '/Volumes/RAID', fsType: 'usb', totalSize: 1e12, camera: cam }, { path: '/Volumes/CARD', fsType: 'usb', totalSize: 1e12, camera: cam }, { path: '/Volumes/RAID', fsType: 'usb', camera: unnamed }], async (p) => { if (p === '/Volumes/RAID') throw new Error('x'); return null; }, ['/Volumes/RAID/FOOTAGE']);
      ok(!W.isSureCard(mute[0]) && W.isCard(mute[0]), 'asked and no answer: it only looks like a card, and is still listed');
      ok(W.isSureCard(mute[1]) && !('removable' in mute[1]) && W.isCard(mute[2]), 'a volume nobody asked about stays a card for sure, an unnamed recorder without an answer is still offered');
      const sure = (o) => W.isSureCard(Object.assign({ path: '/Volumes/X', fsType: 'usb', totalSize: 128e9, camera: cam }, o));
      ok(sure({}) && sure({ removable: true }) && sure({ fsType: 'sdcard', totalSize: 4e12, removable: false }) && sure({ fsType: 'sdcard', camera: null }), 'a camera on a volume that can be a card, and the SD protocol: a card for sure');
      ok(!sure({ totalSize: 4e12 }) && !sure({ totalSize: 1e12, removable: false }) && !sure({ camera: null }) && !sure({ camera: unnamed }), 'above 2 TB, Fixed, no camera, or a recorder without a name: it only looks like one');
      ok(W.isCard({ path: '/Volumes/X', fsType: 'usb', totalSize: 4e12, removable: false, camera: cam }), 'and it is still listed');
    }
    const H2 = W.holdsDestination;
    ok(H2('/Volumes/RAID', ['/Volumes/RAID/Projects']) && H2('/Volumes/RAID/', ['/Volumes/RAID']) && H2('/Volumes/RAID', ['/Volumes/RAID/']), 'a volume that holds a configured root');
    ok(!H2('/Volumes/RAID', ['/Volumes/RAID2/Projects']) && !H2('/Volumes/RAID', ['/Volumes/Other']) && !H2('/Volumes/RAID', []) && !H2('', ['/x']) && !H2('/Volumes/RAID', ['']) && !H2('/Volumes/RAID', null), 'a volume of a similar name, or none: no');
    // R9: the setting can spell the drive's name another way.
    ok(H2('/Volumes/RAID', ['/Volumes/Raid/FOOTAGE']) && H2('/Volumes/Raid', ['/Volumes/RAID']) && H2('/Volumes/Caf\u00e9', ['/Volumes/Cafe\u0301/F']) && !H2('/Volumes/RAID', ['/Volumes/Raid2/F']), 'capitals and the form of an accent make no difference');
    {
      const snd = { path: '/Volumes/RAID', fsType: 'ssd', camera: { brand: 'Sound Devices', model: '702T', audio: true } };
      ok(W.dropDestinationSound([snd], ['/Volumes/Raid/FOOTAGE'], () => true)[0].camera === null, 'its sound answer goes, for a folder on it');
      ok(W.dropDestinationSound([snd], ['/Volumes/Raid'], () => false, ['P'])[0] === snd && W.dropDestinationSound([snd], ['/Volumes/Raid'], (p) => p === '/Volumes/Raid/P', ['P'])[0].camera === null, 'and for its top level, with the project of an open offload on it only');
      const d = dir('Spelled', 'Misc'), v = vol({ name: 'Spelled', path: d }), low = path.join(path.dirname(d), 'sPELLED'); fs.mkdirSync(path.join(d, 'FOOTAGE'));
      if (fs.existsSync(low)) {
        ok(W.isOurDrive(v, [path.join(low, 'FOOTAGE')]) && !W.isOurDrive(v, [low]), 'and such a drive is not listed; by its top level only with a project of this app on it');
        fs.mkdirSync(path.join(d, 'OLD')); fs.writeFileSync(path.join(d, 'OLD', '.offload.json'), '{}'); ok(W.isOurDrive(v, [low]), 'which it then has');
      }
    }
    const mc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'offload-main.js'), 'utf8');
    ok(/getVolumes: cardVolumes/.test(mc) && /cardWatch\.watchedVolumes\(/.test(mc), 'main gives the card watch watchedVolumes (the wiring, read: it is inside ready())');
    // G7: only the sound answer goes, and only from a drive that holds a destination now.
    const there = (p) => p === '/Volumes/RAID/Projects';
    const vols = [{ path: '/Volumes/RAID', fsType: 'ssd', camera: { brand: 'Sound Devices', model: '702T', audio: true } },
      { path: '/Volumes/Untitled', fsType: 'sdcard', camera: { brand: 'Sony', model: 'FX3' } },
      { path: '/Volumes/Zoom', fsType: 'sdcard', camera: { brand: 'ZOOM', model: 'F6', audio: true } }];
    const out = W.dropDestinationSound(vols, ['/Volumes/RAID/Projects', '/Volumes/Untitled/Backup'], there);
    ok(out.length === 3 && out[0].camera === null && out[0].path === '/Volumes/RAID', 'the drive that holds a configured folder now: its sound answer goes, it stays in the list');
    ok(out[1] === vols[1] && out[1].camera.brand === 'Sony', 'a backup folder named only (the drive is not there): a camera card mounted under that name is left alone');
    ok(out[2] === vols[2], 'another recorder card is left alone');
    ok(!W.isCard(out[0]) && W.isCard(out[1]) && W.isCard(out[2]), 'isCard decides as before: the destination SSD is no card, the camera card and the recorder card are');
    ok(W.dropDestinationSound(vols, ['/Volumes/RAID/Projects'], () => false) === vols && W.dropDestinationSound(vols, [], there) === vols, 'no folder there, no folder configured: the list as it was');
    // J1: nothing is asked of a volume that has no sound answer, and only the folders under a sound volume's path.
    {
      const calls = [];
      const rec = (p) => { calls.push(p); return true; };
      const net = { path: '/Volumes/NAS', isNetwork: true, fsType: 'smbfs', camera: null };
      const cam = { path: '/Volumes/Untitled', fsType: 'sdcard', camera: { brand: 'Sony', model: 'FX3' } };
      const r1 = W.dropDestinationSound([cam, net], ['/Volumes/RAID/Projects', '/Volumes/NAS/Backup'], rec);
      ok(calls.length === 0 && r1[0] === cam && r1[1] === net, 'a camera card and a network volume with the backup folder on it: no call');
      const snd = { path: '/Volumes/RAID', fsType: 'ssd', camera: { brand: 'Sound Devices', model: '702T', audio: true } };
      const r2 = W.dropDestinationSound([cam, net, snd], ['/Volumes/RAID/Projects', '/Volumes/NAS/Backup'], rec);
      ok(calls.length === 1 && calls[0] === '/Volumes/RAID/Projects', 'a sound volume with one of the two folders on it: one call, for that folder');
      ok(r2[2].camera === null && r2[0] === cam && r2[1] === net, 'and its answer is dropped as before');
      calls.length = 0;
      const r3 = W.dropDestinationSound([snd], ['/Volumes/NAS/Backup', '/Volumes/RAID2/x'], rec);
      ok(calls.length === 0 && r3[0] === snd, 'a sound volume with neither folder under its path: no call, the answer stays');
    }
    // The whole chain on a real folder: a destination whose first roll is half copied, with a template of its own.
    const WAV = require('./lib/wav'), { detectCamera } = require('../src/main/camera-detect');
    const drive = dir('dest-own-template', 'NIGHT_MARKET/Sound/S001');
    WAV.writeWav(path.join(drive, 'NIGHT_MARKET', 'Sound', 'S001', 'T001.WAV'), { originator: 'Sound Dev: 702T S#1' });
    const seen = detectCamera(drive);
    ok(seen && seen.audio === true, 'without the rule such a drive looks like a recorder card (the walk finds sound and nothing else)');
    const vol2 = { name: 'RAID', path: drive, isSystem: false, isNetwork: false, fsType: 'ssd', camera: seen };
    const kept = W.dropDestinationSound([vol2], [path.join(drive, 'NIGHT_MARKET')], fs.existsSync);
    ok(!W.isCard(kept[0]) && kept.length === 1, 'the configured folder is on it: no card, and no Sound_Media needed to tell');
    // K1: the configured folder is the drive's top level, so its path is there for whatever is mounted under that name.
    const chain = async (v, projects) => (await W.watchedVolumes({ getVolumes: async () => [v], roots: [v.path + '/'], projects, ask: async () => true }))[0];
    for (const fsType of ['usb', 'sdcard']) {
      const recorder = dir('named-like-the-drive-' + fsType, '20261221');
      WAV.writeWav(path.join(recorder, '20261221', 'T001.WAV'), { originator: 'Sound Dev: 702T S#1' });
      const got = await chain({ name: 'Untitled', path: recorder, isSystem: false, isNetwork: false, fsType, camera: detectCamera(recorder) }, ['NIGHT_MARKET']);
      ok(got.camera && got.camera.audio === true && W.isCard(got), 'a recorder\'s card named like a drive that is away (' + fsType + '), the drive\'s top level configured: it keeps its answer, a card');
    }
    const got1 = await chain(vol2, ['NIGHT_MARKET']);
    ok(got1.camera === null && !W.isCard(got1), 'the drive itself, the project folder on it: the answer goes, no card');
    ok((await chain(vol2, ['OTHER'])).camera === seen && (await chain(vol2, [])).camera === seen && (await chain(vol2, ['..', '.', '', null, 'a/b'])).camera === seen,
      'without the sign (another project, none, a name that is no folder name): the answer stays');
    const below = [];
    W.dropDestinationSound([vol2], [path.join(drive, 'NIGHT_MARKET')], (p) => { below.push(p); return true; }, ['X']);
    ok(below.join() === path.join(drive, 'NIGHT_MARKET'), 'a folder below the top level: asked for itself, as before');
  }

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

  console.log('\nthe fallback poll (a mount event missed: BRAVO stayed in the panel, bp 2026-12-08)');
  {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const until = async (f, ms) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await wait(10); return f(); };
    const BRAVO = vol({ name: 'BRAVO', path: dir('BRAVO', 'PRIVATE/M4ROOT') });
    const LUMIX = vol({ name: 'LUMIX', path: dir('LUMIX', 'DCIM') });
    let list = [BRAVO, LUMIX], calls = 0;
    const cards = [], gone = [];
    await W.start({ getVolumes: async () => { calls++; return list; }, onCard: v => cards.push(v.name), onGone: p => gone.push(p),
      pollMs: 40, probeMs: 200, listMounts: null });
    ok(W.current().length === 2, 'two cards at launch');
    await wait(150);
    ok(gone.length === 0 && calls === 1, 'cards that still answer: the poll looks no further (no scan)');
    // BRAVO pulled: its folder is gone and the volume list no longer has it.
    // Nobody calls refresh(): no mount event came.
    fs.rmSync(BRAVO.path, { recursive: true, force: true });
    list = [LUMIX];
    ok(await until(() => gone.length > 0, 2000) && gone.join() === BRAVO.path, 'the poll announces the card whose path vanished, with no refresh() call');
    ok(W.current().map(v => v.name).join() === 'LUMIX', 'and it is off the list; the other card stays');
    await wait(150);
    ok(gone.length === 1, 'announced once');
    W.stop();
    fs.rmSync(LUMIX.path, { recursive: true, force: true });
    list = [];
    const before = gone.length;
    await wait(150);
    ok(gone.length === before, 'stop() ends the poll');
  }
  {
    // A missed mount: a new name under /Volumes leads to a scan.
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const NEW = vol({ name: 'NEW', path: dir('NEW', 'DCIM') });
    let names = 'Macintosh HD', list = [];
    const cards = [];
    await W.start({ getVolumes: async () => list, onCard: v => cards.push(v.name), pollMs: 40, probeMs: 200, listMounts: async () => names });
    list = [NEW]; names = 'Macintosh HD\nNEW';
    const end = Date.now() + 2000;
    while (!cards.length && Date.now() < end) await wait(10);
    ok(cards.join() === 'NEW', 'the poll announces a card whose mount event was missed (a new name in /Volumes)');
    W.stop();
  }
  {
    // A card that is only slow (a busy reader, the stat takes longer than the
    // poll's deadline) is waited for, not announced gone.
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const SLOW = vol({ name: 'SLOW', path: dir('SLOW', 'DCIM') });
    let calls = 0; const gone = [];
    await W.start({ getVolumes: async () => { calls++; return [SLOW]; }, onGone: p => gone.push(p), pollMs: 40, probeMs: 30, listMounts: null });
    const realStat = fs.promises.stat;
    fs.promises.stat = (p, ...a) => p === SLOW.path ? new Promise(r => setTimeout(() => r(realStat(p, ...a)), 120)) : realStat(p, ...a);
    await wait(400);
    fs.promises.stat = realStat;
    W.stop();
    ok(gone.length === 0 && calls === 1, 'a slow card (stat 120 ms, deadline 30 ms) is waited for: no scan, not announced gone');
  }
  ok(W.POLL_MS === 3000 && W.PROBE_MS === 1000, 'in the app: a poll every 3 s, each card asked with a 1 s deadline');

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
