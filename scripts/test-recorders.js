#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Which sound recorder made a card (src/main/recorder-detect.js, hooked into
// src/main/camera-detect.js): by the folders and files of each recorder, by
// the header of the first WAV, and as "sound and nothing else" after every
// camera. The cards are the folders of scripts/fixtures/recorders (written by
// scripts/make-recorder-fixtures.js from docs/recorder-layouts.md); the cases
// that need a lot of files, a link or a broken WAV are made here in a
// temporary folder. Nothing on a card is ever written.
//
//   node scripts/test-recorders.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const H = require('./lib/harness');
const W = require('./lib/wav');
const { detectCamera } = require('../src/main/camera-detect');
const R = require('../src/main/recorder-detect');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

// The label the panel shows for a card (popover/logic.js cameraLabel, as it is run there).
const ctx = { console, Date, Math, JSON };
ctx.window = ctx; ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(H.ROOT, 'src', 'renderer', 'popover', 'logic.js'), 'utf8'), ctx, { filename: 'logic.js' });
const cameraLabel = (c) => vm.runInContext('cameraLabel', ctx)(c);

const FIX = path.join(__dirname, 'fixtures', 'recorders');
const fx = (n) => path.join(FIX, n);
const look = (n) => detectCamera(fx(n));
const label = (n) => { const c = look(n); return c ? cameraLabel(c) : null; };

// Every fixture folder keeps a file in it, or git would not keep the folder.
function emptyDirs(dir) {
  const out = [];
  (function walk(d) {
    const list = fs.readdirSync(d, { withFileTypes: true });
    if (!list.length) out.push(path.relative(FIX, d));
    for (const e of list) if (e.isDirectory()) walk(path.join(d, e.name));
  })(dir);
  return out;
}
function snap(dir) {
  const out = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); const st = fs.lstatSync(p);
    out.push(path.relative(dir, p) + ':' + st.size + ':' + st.mtimeMs); if (e.isDirectory()) walk(p); } })(dir);
  return out.sort().join('\n');
}
const before = snap(FIX);

console.log('\nthe fixtures');
{
  ok(fs.existsSync(FIX) && fs.readdirSync(FIX).length > 40, 'scripts/fixtures/recorders holds the cards (node scripts/make-recorder-fixtures.js writes them)');
  ok(emptyDirs(FIX).length === 0, 'every folder has a file in it' + (emptyDirs(FIX).length ? ': ' + emptyDirs(FIX).join(', ') : ''));
  const big = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (fs.statSync(p).size > 4096) big.push(p); } })(FIX);
  ok(big.length === 0, 'only tiny files');
}

console.log('\nthe four detectors that were already there come first, with the labels they had');
{
  const z = look('old-zoom'), d = look('old-djimic'), t = look('old-tascam'), p = look('old-pico');
  ok(z && z.brand === 'Zoom' && z.model === 'Zoom' && z.audio === true && label('old-zoom') === 'Zoom', 'Zoom (ZOOM0001_LR.WAV at the root): Zoom');
  ok(d && d.brand === 'DJI' && d.model === 'DJIMic' && d.audio === true && label('old-djimic') === 'DJIMic', 'DJI Mic (DJI_Audio_001): DJIMic');
  ok(t && t.brand === 'Tascam' && t.model === 'DR701D' && t.audio === true && label('old-tascam') === 'Tascam DR701D', 'Tascam (SOUND, UTILITY, dr-701d.sys): Tascam DR701D');
  ok(p && p.brand === 'PicoMic' && p.model === 'PicoRecorder' && p.audio === true && label('old-pico') === 'PicoMic PicoRecorder', 'PicoMic (PicoRecorder folder): PicoMic PicoRecorder');
}

console.log('\nthe panel\'s label');
{
  const L = (b, m) => cameraLabel({ brand: b, model: m });
  ok(L('Sound Devices', 'MixPre-6') === 'Sound Devices MixPre-6' && L('ZOOM', 'F6') === 'ZOOM F6' && L('TASCAM', 'DR-40X') === 'TASCAM DR-40X', 'Sound Devices MixPre-6, ZOOM F6, TASCAM DR-40X');
  ok(L('Audio recorder', 'Audio recorder') === 'Audio recorder' && L('ZOOM', 'ZOOM') === 'ZOOM' && L('Sony', 'FX3') === 'Sony FX3', 'a recorder nothing names: the brand once; a camera as before');
  ok(L('Rode', 'RODECaster') === 'RODECaster', 'a model that starts with its brand is said once');
}

console.log('\nSound Devices');
{
  ok(label('sd-788t') === 'Sound Devices 788T', 'SOUNDDEV with TRASH and FALSETAKES at the root: ' + label('sd-788t'));
  ok(label('sd-744t-sup') === 'Sound Devices 744T' && look('sd-744t-sup').audio === true, 'SOUNDDEV and FALSETAKES: the SD prefix of the setup file name is not part of the model (SD744T.SUP)');
  ok(look('sd-sounddev-alone') === null, 'SOUNDDEV with no TRASH or FALSETAKES, no sound: not a recorder');
  ok(label('sd-daily') === 'Sound Devices 702T', 'a daily folder (18Y12M31) holding sound: ' + label('sd-daily'));
  ok(label('sd-daily-nested') === 'Sound Devices 702T', 'the daily folder inside a project folder');
  ok(look('sd-daily-nosound') === null, 'a daily folder with no sound in it: nothing');
  ok(label('sd-8series') === 'Sound Devices 833', 'the 8-series report (081320_ROLL8.csv) with a WAV that says Sound Devices: ' + label('sd-8series'));
  ok(label('sd-8series-nohdr') === 'Audio recorder', 'the same report with a WAV that says nothing: not taken for a Sound Devices (it is sound, so a recorder)');
  ok(label('sd-mixpre') === 'Sound Devices MixPre-6', 'MixPre (a _Report.csv, UNDO, Settings, a WAV that agrees): ' + label('sd-mixpre'));
  ok(label('sd-mixpre-nohdr') === 'Audio recorder', 'MixPre folders with a WAV that does not agree: not a Sound Devices');
  ok(label('sd-mixpre-nomodel') === 'Sound Devices MixPre', 'MixPre when the header gives no model: MixPre');
}

console.log('\nRode');
{
  ok(label('rode-rodecaster') === 'RODECaster' && look('rode-rodecaster').brand === 'Rode', 'a RODECaster folder with numbered sessions and Stereo Mix.wav: ' + label('rode-rodecaster'));
  ok(label('rode-folder-only') === 'Audio recorder', 'a RODECaster folder without a session and a mix has no rule (it is sound, so a recorder)');
  // Changed on purpose (review C5): the Wireless PRO has a rule now, from bp's own unit.
  ok(label('rode-wireless-pro/WirelessPRO') === 'Rode Wireless PRO' && label('rode-wireless-pro/WirelessPRO 1') === 'Rode Wireless PRO' && look('rode-wireless-pro/WirelessPRO').audio === true,
     'a volume named WirelessPRO (or WirelessPRO 1) with 00001_Wireless PRO.WAV at its root: Rode Wireless PRO, no header needed');
  ok(label('wireless-pro-files') === 'Rode Wireless PRO', 'files named NNNNN_Wireless PRO.WAV on a card of sound and nothing else name it too, whatever the volume is called');
  ok(label('wireless-pro-name-only') === null, 'a volume with that name and no such file is nothing');
  ok(label('rode-wireless') === 'Audio recorder' && label('rode-wireless-nohdr') === 'Audio recorder', 'the GO II and ME have no rule: the sound-only card catches them (a header that is not a model gives no name)');
}

console.log('\nZoom');
{
  ok(label('zoom-f6-settings') === 'ZOOM F6', 'F6_SETTINGS at the root: ' + label('zoom-f6-settings'));
  ok(label('zoom-f8-settings-file') === 'ZOOM F8', 'F8_SETTINGS.ZSF: ' + label('zoom-f8-settings-file'));
  ok(label('zoom-f6-csv') === 'ZOOM F6', 'a report named F6_<folder>.CSV: ' + label('zoom-f6-csv'));
  ok(label('zoom-f2') === 'ZOOM F2', 'F2SETTING.ZST: ' + label('zoom-f2'));
  ok(label('zoom-take-folder') === 'ZOOM' && label('zoom-take-nested') === 'ZOOM' && label('zoom-take-nohdr') === 'ZOOM', 'a .TAKE folder with _Tr WAV files: Zoom, no model: ' + label('zoom-take-folder'));
  ok(label('zoom-take-empty') === null, 'a .TAKE folder with no track file: nothing');
  ok(label('zoom-h6') === 'ZOOM H6', 'FOLDER01/ZOOM0001 with a .hprj: ' + label('zoom-h6'));
  ok(label('zoom-h5-multi') === 'ZOOM H5', 'MULTI/FOLDER01/ZOOM0002 with a .hprj: ' + label('zoom-h5-multi'));
  ok(label('zoom-h8') === 'ZOOM H8', 'F200101_001 with a .h8prj: ' + label('zoom-h8'));
  ok(label('zoom-stereo') === 'ZOOM H1n', 'STEREO/FOLDER01/ZOOM0001.WAV, the header names the model: ' + label('zoom-stereo'));
  ok(label('zoom-stereo-nohdr') === 'ZOOM', 'STEREO/FOLDER01/ZOOM0001.WAV alone: Zoom, no model');
  ok(['zoom-f6-settings', 'zoom-h6', 'zoom-h5-multi', 'zoom-h8', 'zoom-stereo', 'zoom-f2'].every(n => look(n).audio === true && look(n).brand === 'ZOOM'), 'every Zoom answer carries audio: true');
}

console.log('\nTascam');
{
  ok(label('tascam-dr1sys') === 'TASCAM' && look('tascam-dr1sys').audio === true, 'MUSIC, UTILITY and dr-1.sys: a Tascam, not which one: ' + label('tascam-dr1sys'));
  ok(label('tascam-dr1sys-history') === 'TASCAM DR-40X', 'the header says which: ' + label('tascam-dr1sys-history'));
  ok(label('tascam-no-sys') === 'Audio recorder', 'MUSIC and UTILITY without dr-1.sys: no rule');
}

console.log('\nthe name a header gives');
{
  const nm = (o) => R.nameFromHeader({ bext: Object.assign({ description: '', originator: '', codingHistory: '' }, o) });
  const j = (x) => JSON.stringify(x);
  ok(label('name-sd-702t') === 'Sound Devices 702T', 'Originator "Sound Dev: 702T S#GR11..." gives Sound Devices 702T');
  ok(!/GR1112089007|S#/.test(j(look('name-sd-702t'))) && !/GR1112089007|S#/.test(j(nm({ originator: 'Sound Dev: 702T S#GR1112089007' }))), 'the serial number never goes into the name');
  ok(j(nm({ originator: 'Sound Dev: MixPre-6 S#1234' })) === j({ brand: 'Sound Devices', model: 'MixPre-6' }), 'a MixPre model');
  ok(label('name-zoom-h5') === 'ZOOM H5' && j(nm({ originator: 'ZOOM Handy Recorder H5' })) === j({ brand: 'ZOOM', model: 'H5' }), 'Originator "ZOOM Handy Recorder H5" gives ZOOM H5');
  ok(label('name-brand-model') === 'Roland R-07' && j(nm({ originator: 'Roland R-07' })) === j({ brand: 'Roland', model: 'R-07' }), 'an Originator that is a brand and a model is used as it is: Roland R-07');
  ok(j(nm({ originator: 'TASCAM DR-60DmkII' })) === j({ brand: 'TASCAM', model: 'DR-60DmkII' }) && j(nm({ originator: 'ZOOM F6' })) === j({ brand: 'ZOOM', model: 'F6' }), 'TASCAM DR-60DmkII, ZOOM F6');
  ok(label('name-history') === 'TASCAM DR-44WL' && j(nm({ codingHistory: 'XRI 00D2;MAKER=TASCAM;MODEL=DR-44WL;FW VER=1.20;' })) === j({ brand: 'TASCAM', model: 'DR-44WL' }), 'CodingHistory MAKER=TASCAM;MODEL=DR-44WL gives TASCAM DR-44WL');
  ok(label('name-desc-sd') === 'Sound Devices' && j(nm({ description: 'sSPEED=023.976-ND\r\nsTAKE=1' })) === j({ brand: 'Sound Devices', model: '' }), 'Description sSPEED= or sTAKE= says Sound Devices, no model');
  ok(j(nm({ description: 'sTAKE=2' })) === j({ brand: 'Sound Devices', model: '' }), 'sTAKE= alone');
  ok(label('name-desc-zoom') === 'ZOOM' && j(nm({ description: 'zSPEED=023.976-ND' })) === j({ brand: 'ZOOM', model: '' }) && j(nm({ description: 'zTAKE=1' })) === j({ brand: 'ZOOM', model: '' }) && j(nm({ description: 'zTRK1=Mic' })) === j({ brand: 'ZOOM', model: '' }), 'Description zSPEED=, zTAKE= or zTRK says ZOOM, no model');
  ok(label('name-desc-zoom-f8') === 'ZOOM F8', 'and the folder F8_SETTINGS gives the model');
  ok(nm({ description: 'SPEED=1\r\nTAKE=1' }) === null && nm({ description: 'xsSPEED=1' }) === null, 'a key that only ends like one is not one');
  ok(label('name-junk-originator') === 'Audio recorder' && nm({ originator: 'Pro Tools' }) === null && nm({ originator: 'Adobe Audition 22' }) === null, 'a program in the Originator is not a recorder\'s name');
  ok(label('name-library') === 'Audio recorder' && nm({ originator: 'Sony Sound Forge Pro 10' }) === null && nm({ originator: 'Sony Vegas 14' }) === null, 'a brand of recorders on a program is not a recorder either');
  ok(nm({}) === null && nm({ originator: 'Pro Tools', description: 'sSPEED=1' }).brand === 'Sound Devices', 'nothing in the header: no name; a program in the Originator and Sound Devices keys: the keys speak');
  ok(nm({ originator: 'Sound Dev: 702T S#1', codingHistory: 'MAKER=TASCAM;MODEL=DR-44WL' }).model === '702T', 'the Originator comes first');
  ok(label('name-ixml-only') === 'Audio recorder', 'an iXML chunk and no bext: counts as the first file, names nothing');
  ok(label('name-first-with-bext') === 'Sound Devices 702T', 'the first WAV that has a bext or iXML decides, a plain one before it is passed over');
  ok(label('name-no-bext') === 'Audio recorder', 'sound without bext: Audio recorder');
  ok(label('name-bext-after-data') === 'Sound Devices 702T', 'a bext after the data chunk');
  ok(label('name-rf64') === 'Sound Devices 702T' && label('name-rf64-before') === 'ZOOM H5', 'RF64, the bext before or after the data');
  ok(label('name-cut-off') === 'Audio recorder' && label('name-wrong-file') === 'Audio recorder', 'a cut-off WAV and a file that is not a WAV: sound, no name, no error');
}

console.log('\nthe header reader by itself');
{
  const dir = H.fresh('bwf');
  const w = (name, o) => W.writeWav(path.join(dir, name), o);
  const rd = (name) => R.readBwf(path.join(dir, name));
  let r = rd(w('a.wav', { originator: 'Sound Dev: 702T S#GR1', description: 'sSPEED=1\r\nsTAKE=1', codingHistory: 'A=PCM\r\n', originationDate: '2018-12-31', ixml: { project: 'BMH', scene: 'A101' } }) && 'a.wav');
  ok(r && r.bext.originator === 'Sound Dev: 702T S#GR1' && r.bext.description === 'sSPEED=1\nsTAKE=1' && r.bext.codingHistory === 'A=PCM' && r.bext.originationDate === '2018-12-31', 'RIFF: Originator, Description, CodingHistory and the date');
  ok(r.ixml.project === 'BMH' && r.ixml.scene === 'A101', 'the iXML PROJECT and SCENE');
  r = rd(w('slash.wav', { originationDate: '2018:12:31' }) && 'slash.wav');
  ok(r.bext.originationDate === '2018-12-31', 'a date with colons reads the same');
  r = rd(w('none.wav', { noBext: true }) && 'none.wav');
  ok(r && r.bext === null && r.ixml === null, 'a WAV with neither chunk: both empty, not an error');
  r = rd(w('rf.wav', { rf64: true, bextAfterData: true, originator: 'ZOOM Handy Recorder H5', dataBytes: 1000 }) && 'rf.wav');
  ok(fs.readFileSync(path.join(dir, 'rf.wav')).toString('latin1', 0, 4) === 'RF64' && r && r.bext.originator === 'ZOOM Handy Recorder H5', 'RF64: the data chunk is skipped by the size in ds64, a bext behind it is found');
  r = rd(w('rfb.wav', { rf64: true, originator: 'x', ixml: { project: 'P' } }) && 'rfb.wav');
  ok(r && r.bext.originator === 'x' && r.ixml.project === 'P', 'RF64 with the chunks before the data');
  // An odd chunk is padded: the chunk after it is where the pad byte ends.
  W.writeWav(path.join(dir, 'odd.wav'), { junkChunks: 3, originator: 'after odd chunks' });
  r = rd('odd.wav');
  ok(r && r.bext.originator === 'after odd chunks', 'odd chunks are padded to an even size');
  // At most 64 chunks.
  W.writeWav(path.join(dir, 'many.wav'), { junkChunks: 70, originator: 'too late' });
  r = rd('many.wav');
  ok(r && r.bext === null, 'at most 64 chunks are looked at: a bext behind 70 is not read');
  W.writeWav(path.join(dir, 'sixty.wav'), { junkChunks: 60, originator: 'in time' });
  ok(rd('sixty.wav').bext.originator === 'in time', 'and one behind 60 is');
  // Text
  r = rd(w('text.wav', { originator: 'ZOOM\u0000junk after the null', description: 'zTAKE=1\u0001\u0007\r\nzTRK1=a\tb\u007f' }) && 'text.wav');
  ok(r.bext.originator === 'ZOOM', 'text is cut at the first null');
  ok(r.bext.description === 'zTAKE=1\nzTRK1=a b', 'control characters are stripped, line ends kept as \\n');
  // Sizes
  const longHist = 'MAKER=TASCAM;MODEL=DR-44WL;' + 'x'.repeat(100 * 1024);
  W.writeWav(path.join(dir, 'hist.wav'), { codingHistory: longHist });
  const lim = (name) => { const real = fs.readSync; let n = 0; fs.readSync = function (fd, b, o, l) { const k = real.apply(this, arguments); n += k; return k; };
    try { return { r: rd(name), n }; } finally { fs.readSync = real; } };
  let x = lim('hist.wav');
  ok(x.r.bext.codingHistory.length <= 64 * 1024 && x.r.bext.codingHistory.startsWith('MAKER=TASCAM;MODEL=DR-44WL;') && x.n < 70 * 1024 + 1024, 'at most 64 KB of CodingHistory are read (' + x.r.bext.codingHistory.length + ' characters, ' + x.n + ' bytes read)');
  W.writeWav(path.join(dir, 'ixml.wav'), { ixml: '<?xml version="1.0"?><BWFXML><PROJECT>BIG</PROJECT>' + '<X>' + 'y'.repeat(200 * 1024) + '</X><SCENE>LATE</SCENE></BWFXML>' });
  x = lim('ixml.wav');
  ok(x.r.ixml.project === 'BIG' && x.r.ixml.scene === '' && x.n < 70 * 1024, 'at most 64 KB of iXML are read: the project is in it, a scene behind 64 KB is not (' + x.n + ' bytes read)');
  // A data chunk that says it is huge is skipped, not read.
  const huge = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0xF0, 0xFF, 0xFF, 0xFF]), Buffer.from('WAVEdata'), Buffer.from([0xE0, 0xFF, 0xFF, 0xFF]), Buffer.alloc(100)]);
  fs.writeFileSync(path.join(dir, 'huge.wav'), huge);
  x = lim('huge.wav');
  ok(x.r && x.r.bext === null && x.n < 200, 'a chunk that claims 4 GB is skipped by its position');
  // Wrong and cut files
  fs.writeFileSync(path.join(dir, 'text.txt'), 'hello there, this is not a wave');
  fs.writeFileSync(path.join(dir, 'empty.wav'), '');
  fs.writeFileSync(path.join(dir, 'avi.wav'), Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('AVI LIST'), Buffer.alloc(40)]));
  fs.mkdirSync(path.join(dir, 'folder.wav'));
  ok(rd('text.txt') === null && rd('empty.wav') === null && rd('avi.wav') === null && rd('folder.wav') === null && rd('nothing-here.wav') === null, 'a text file, an empty file, an AVI, a folder, a file that is not there: nothing, no throw');
  const full = W.makeWav({ originator: 'Sound Dev: 702T', description: 'sTAKE=1', dataBytes: 5000 });
  fs.writeFileSync(path.join(dir, 'cutbext.wav'), full.subarray(0, 12 + 24 + 8 + 300));
  ok(rd('cutbext.wav') === null, 'a file cut off inside the bext: nothing');
  fs.writeFileSync(path.join(dir, 'cutdata.wav'), full.subarray(0, full.length - 3000));
  ok(rd('cutdata.wav') && rd('cutdata.wav').bext.originator === 'Sound Dev: 702T', 'a file cut off in the sound still has its header');
  ok(!/[\u2013\u2014]/.test(fs.readFileSync(path.join(__dirname, 'lib', 'wav.js'), 'utf8') + fs.readFileSync(path.join(H.ROOT, 'src', 'main', 'recorder-detect.js'), 'utf8')), 'no en or em dash in the helper and the detector');
}

console.log('\nsound and nothing else, last');
{
  ok(label('not-photo') === null && label('not-video') === null, 'one picture, or one video, among the sound: not a recorder');
  const w64 = H.fresh('w64');
  W.writeWav(path.join(w64, 'T001.WAV'), {});
  for (const n of ['T002.W64', 'T003.RF64']) fs.writeFileSync(path.join(w64, n), 'x');
  ok(label2(w64) === 'Audio recorder', 'a WAV beside a W64 and an RF64: those are sound, still a recorder');
  fs.writeFileSync(path.join(w64, 'IMG_0001.PEF'), 'x');
  ok(label2(w64) === null, 'with a RAW photo of any make beside them: not a recorder');
  ok(label('not-no-sound') === null, 'no sound at all: not a recorder');
  ok(label('not-hidden-only') === null, 'hidden files and folders do not count: a card of them is not a recorder');
  ok(label('hidden-picture') === 'Audio recorder', 'a hidden picture, a hidden file and a system folder with a picture do not stop it');
  ok(label('system-folder-picture') === 'Audio recorder', 'a picture in System Volume Information is not looked at');
  const s = look('sony-with-wav');
  ok(s && s.brand === 'Sony' && s.model === 'FX3' && !s.audio, 'a Sony card with a WAV on it is still a Sony');
  const dir = H.fresh('links');
  W.writeWav(path.join(dir, 'a.wav'), {});
  const other = H.fresh('links-target');
  fs.writeFileSync(path.join(other, 'IMG_0001.JPG'), 'x');
  fs.symlinkSync(other, path.join(dir, 'LINK'));
  fs.symlinkSync(path.join(dir, 'a.wav'), path.join(dir, 'b.wav'));
  fs.symlinkSync(dir, path.join(dir, 'LOOP'));
  ok(label2(dir) === 'Audio recorder', 'a link to a folder with a picture, a link to a file and a link back are not followed');
  function label2(d) { const c = detectCamera(d); return c ? cameraLabel(c) : null; }
  const onlyLink = H.fresh('only-link');
  fs.symlinkSync(path.join(dir, 'a.wav'), path.join(onlyLink, 'a.wav'));
  ok(label2(onlyLink) === null, 'a link to a WAV is not sound on the card');
}

console.log('\nthe limits of the walk: 500 folders, 5000 files');
{
  const plain = { dataBytes: 48, noBext: true };
  const named = { dataBytes: 48, originator: 'Sound Dev: 702T S#1' };
  const folders = (n, first) => {
    const d = H.fresh('lim-f' + n + (first && first.noBext === false ? 'b' : ''));
    W.writeWav(path.join(d, 'a_first.wav'), first || plain);
    for (let i = 0; i < n; i++) fs.mkdirSync(path.join(d, 'f' + String(i).padStart(4, '0')));
    return d;
  };
  const files = (n, first) => {
    const d = H.fresh('lim-n' + n + (first && first.noBext === false ? 'b' : ''));
    W.writeWav(path.join(d, 'a_first.wav'), first || plain);
    for (let i = 1; i < n; i++) fs.writeFileSync(path.join(d, 'n' + String(i).padStart(5, '0') + '.txt'), '');
    return d;
  };
  // A clock that stands still: these checks test the counts only, so a busy machine
  // cannot reach the one-second limit (it has its own section).
  const lab = (d) => { const c = R.detectSoundOnly(d, { now: () => 0 }); return c ? cameraLabel(c) : null; };
  ok(lab(folders(499)) === 'Audio recorder', 'the card and 499 folders (500 walked): inside the limit, sound without bext is a recorder');
  ok(lab(folders(500)) === null, 'the card and 500 folders (501): a limit is reached, and no bext: not a recorder');
  ok(lab(folders(500, named)) === 'Sound Devices 702T', 'the same with a bext in the first WAV: a recorder, named');
  ok(lab(files(5000)) === 'Audio recorder', '5000 files: inside the limit');
  ok(lab(files(5001)) === null, '5001 files: a limit is reached, no bext: not a recorder');
  ok(lab(files(5001, named)) === 'Sound Devices 702T', 'the same with a bext in the first WAV: a recorder');
  // Changed on purpose (review C5): a limit reached needs a name, not a bext. The header is the first
  // WAV of five that has a bext or iXML chunk, as for any card.
  const bare = { dataBytes: 48, originator: 'Pro Tools' };
  ok(lab(folders(500, bare)) === null && lab(files(5001, bare)) === null, 'a limit reached and a bext that names no recorder (a sound effect library): not a recorder');
  const late = folders(500, plain);
  W.writeWav(path.join(late, 'f0001', 'later.wav'), named);
  ok(lab(late) === 'Sound Devices 702T', 'a limit reached, the first WAV plain, the second names a recorder: a recorder (the header is the first of five that has one)');
  const later = folders(500, plain);
  for (let i = 0; i < 5; i++) W.writeWav(path.join(later, 'b' + i + '.wav'), plain);
  W.writeWav(path.join(later, 'f0001', 'later.wav'), named);
  ok(lab(later) === null, 'but a named WAV behind five plain ones is not looked at');
  const pat = folders(500, plain);
  W.writeWav(path.join(pat, '00001_Wireless PRO.WAV'), plain);
  ok(lab(pat) === 'Rode Wireless PRO', 'a limit reached and a file named like a Wireless PRO\'s: a recorder');
  // A picture past the limit is never seen; a picture before it ends the walk.
  const pic = files(5001, named); fs.writeFileSync(path.join(pic, 'zz.jpg'), 'x');
  ok(lab(pic) === 'Sound Devices 702T', 'a limit reached before the picture: the bext decides');
  const pic2 = files(40, plain); fs.writeFileSync(path.join(pic2, 'b.jpg'), 'x');
  ok(lab(pic2) === null, 'a picture inside the limits: not a recorder');
  const music = H.fresh('music');
  for (let i = 0; i < 6; i++) fs.mkdirSync(path.join(music, 'Album' + i));
  for (let i = 0; i < 5200; i++) fs.writeFileSync(path.join(music, 'Album' + (i % 6), 'track' + String(i).padStart(4, '0') + '.mp3'), '');
  ok(lab(music) === null, 'a drive full of music (mp3 files, more than the limit): not a recorder');
  // The files are made first: only the walk is timed.
  const big = files(5001);
  const t0 = Date.now(); detectCamera(big);
  ok(Date.now() - t0 < 3000, 'the walk of the largest card allowed is quick (' + (Date.now() - t0) + ' ms)');
}

console.log('\nnot a card (review C5)');
{
  ok(label('copy-backup-drive') === null, 'a new backup drive that holds only an offloaded sound roll (an ascmhl folder, INGESTO_report.html) is not a card');
  ok(label('copy-report-only') === null && label('copy-mhl-only') === null, 'INGESTO_report.html alone, and a .mhl file alone, say the same');
  ok(label('edit-drive-f1') === null, 'an edit drive with video and F1_laptimes.csv at its root: not a card');
  ok(label('edit-drive-take') === null && label('edit-drive-daily') === null, 'video with Audio/Day1/x.TAKE/, and video with Audio/18Y12M31/: not cards');
  const dir = H.fresh('copy-case'); W.writeWav(path.join(dir, 'a.wav'), { originator: 'Sound Dev: 702T' });
  fs.mkdirSync(path.join(dir, 'ASCMHL')); fs.writeFileSync(path.join(dir, 'ASCMHL', 'x.txt'), 'x');
  ok(detectCamera(dir) === null, 'the ascmhl folder in any case');
  const own = H.fresh('copy-own'); W.writeWav(path.join(own, 'a.wav'), { originator: 'Sound Dev: 702T' });
  ok(detectCamera(own) !== null, 'the same sound without them is a card');
}

console.log('\na destination drive, first roll half copied (review 2)');
{
  // The first sound roll of an offload on a fresh drive: files there, no manifest, no report yet.
  const drive = H.fresh('dest-mid');
  const roll = path.join(drive, 'NIGHT_MARKET', '20261205_Day01', 'Sound_Media', 'S001');
  fs.mkdirSync(roll, { recursive: true });
  W.writeWav(path.join(roll, 'T001.WAV'), { originator: 'Sound Dev: 702T S#1' });
  ok(detectCamera(drive) === null, 'a drive whose project holds Sound_Media with one WAV copied: not a card');
  // Reports is no sign of a copy: sound mixers keep a folder of that name, and an offload writes its reports after the roll.
  const rep = H.fresh('mixer-reports'); fs.mkdirSync(path.join(rep, 'Reports'), { recursive: true });
  W.writeWav(path.join(rep, 'a.wav'), { originator: 'Sound Dev: 702T S#1' });
  ok(cameraLabel(detectCamera(rep)) === 'Sound Devices 702T', 'a recorder card with a Reports folder keeps its name');
  const mix = H.fresh('mixer-dev'); fs.mkdirSync(path.join(mix, 'SOUNDDEV'), { recursive: true }); fs.mkdirSync(path.join(mix, 'TRASH')); fs.mkdirSync(path.join(mix, 'Reports'));
  fs.writeFileSync(path.join(mix, 'SOUNDDEV', '788T.SUP'), 'x'); fs.writeFileSync(path.join(mix, 'Reports', 'r.csv'), 'x');
  ok(cameraLabel(detectCamera(mix)) === 'Sound Devices 788T', 'a Sound Devices card with Reports: still named by its layout');
  const cam = H.fresh('dest-cam'); fs.mkdirSync(path.join(cam, 'P', 'D', 'Camera_Media'), { recursive: true });
  W.writeWav(path.join(cam, 'a.wav'), { originator: 'Sound Dev: 702T S#1' });
  ok(detectCamera(cam) === null, 'a folder named Camera_Media: a copy');
  const lc = H.fresh('dest-lower'); fs.mkdirSync(path.join(lc, 'sound_media'), { recursive: true }); W.writeWav(path.join(lc, 'a.wav'), { originator: 'Sound Dev: 702T S#1' });
  ok(detectCamera(lc) === null, 'in any case');
  const real = H.fresh('dest-real'); fs.mkdirSync(path.join(real, 'TAKES'), { recursive: true }); W.writeWav(path.join(real, 'TAKES', 'a.wav'), { originator: 'Sound Dev: 702T S#1' });
  ok(detectCamera(real) !== null, 'a recorder\'s own folders are still a card (the control)');
}

console.log('\nthe layout rules read only the root');
{
  const big = H.fresh('many-folders');
  for (let i = 0; i < 600; i++) fs.mkdirSync(path.join(big, 'folder' + i));
  fs.writeFileSync(path.join(big, 'F1_laptimes.csv'), 'x');
  let n = 0; const real = fs.readdirSync;
  const count = (dir) => { n = 0; fs.readdirSync = function () { n++; return real.apply(this, arguments); }; try { return R.detectRecorderLayout(dir); } finally { fs.readdirSync = real; } };
  ok(count(big) === null && n === 1, 'a drive of 600 folders that is not a recorder: one listing (' + n + ')');
  ok(count(fx('sd-788t')).model === '788T' && n === 2, 'SOUNDDEV: the root, then the setup file (' + n + ' listings)');
  ok(count(fx('zoom-f6-settings')).model === 'F6' && n === 1, 'F6_SETTINGS: the root only (' + n + ')');
  ok(count(fx('zoom-f2')).model === 'F2' && n === 1, 'F2SETTING.ZST: the root only');
  ok(count(fx('tascam-dr1sys-history')).model === 'DR-40X' && n === 2, 'MUSIC, UTILITY and dr-1.sys: the root, then MUSIC for the header (' + n + ')');
  ok(count(fx('rode-rodecaster')).brand === 'Rode' && n <= 4, 'RODECaster: the root and its sessions (' + n + ')');
  ok(count(fx('rode-wireless-pro/WirelessPRO')).model === 'Wireless PRO' && n === 1, 'a Wireless PRO: the root only');
  ok(count(fx('sd-daily')) === null && n === 1 && count(fx('zoom-h6')) === null && n === 1 && count(fx('zoom-take-folder')) === null && n === 1, 'daily folders, Zoom projects and takes are not a layout rule: the walk of a card of sound names them');
  ok(count(fx('sony-with-wav')) === null && n === 1, 'a camera card: one listing');
  ok(count(fx('not-photo')) === null && count(path.join(FIX, 'nothing-here')) === null, 'a missing folder: null, no throw');
}

console.log('\nthe walk ends after one second');
{
  const dir = H.fresh('slow-card');
  W.writeWav(path.join(dir, 'a_first.wav'), { noBext: true });
  for (let i = 0; i < 12; i++) fs.mkdirSync(path.join(dir, 'f' + String(i).padStart(2, '0')));
  const clock = (step) => { let t = 0; return () => (t += step); };
  ok(R.detectSoundOnly(dir, { now: clock(0) }) !== null, 'a clock that stands still: the walk finishes, sound without bext is a recorder');
  ok(R.detectSoundOnly(dir, { now: clock(10) }) !== null, 'a quick clock: the same');
  ok(R.detectSoundOnly(dir, { now: clock(400) }) === null, 'a clock that runs out: a limit like the others, no name, not a recorder');
  const named = H.fresh('slow-named'); W.writeWav(path.join(named, 'a_first.wav'), { originator: 'Sound Dev: 702T S#1' });
  for (let i = 0; i < 12; i++) fs.mkdirSync(path.join(named, 'f' + i));
  const r = R.detectSoundOnly(named, { now: clock(400) });
  ok(r && r.brand === 'Sound Devices' && r.model === '702T', 'and a name from the header is enough');
  const wp = H.fresh('slow-wp'); W.writeWav(path.join(wp, '00001_Wireless PRO.WAV'), { noBext: true });
  for (let i = 0; i < 12; i++) fs.mkdirSync(path.join(wp, 'f' + i));
  ok(R.detectSoundOnly(wp, { now: clock(400) }).model === 'Wireless PRO', 'and so is a name from a pattern');
  ok(R.MAX_MS === 1000, 'the budget is one second');
}

console.log('\nhooked into camera-detect.js');
{
  const src = fs.readFileSync(path.join(H.ROOT, 'src', 'main', 'camera-detect.js'), 'utf8');
  const marked = src.split('\n').filter(l => /\/\/ Offload:/.test(l));
  ok(marked.length === 9, 'nine lines or comments of ours in the upstream file, each marked "// Offload:" (' + marked.length + ')');
  const list = (src.match(/const DETECTORS = \[([\s\S]*?)\n\];/) || ['', ''])[1].split('\n').map(l => l.trim().replace(/,.*$/, '')).filter(Boolean);
  const at = (n) => list.indexOf(n);
  ok(at('recorder.detectRecorderLayout') === at('detectZoom') + 1 && at('detectZoom') > Math.max(at('detectDJIMic'), at('detectTascam'), at('detectPicoMic')), 'the layout rules come right after the four that were there');
  ok(at('recorder.detectSoundOnly') === list.length - 1 && at('recorder.detectSoundOnly') > at('detectGenericDCIM'), 'sound only is last, after every camera');
  ok(new Set(look('sd-788t') && Object.keys(look('sd-788t'))).has('audio') && ['sd-788t', 'rode-rodecaster', 'zoom-f6-settings', 'tascam-dr1sys', 'name-no-bext'].every(n => look(n).audio === true), 'every answer carries audio: true');
  ok(detectCamera(path.join(FIX, 'no-such-card')) === null && detectCamera('') === null && R.detectRecorderLayout('') === null && R.detectSoundOnly(null) === null, 'a missing card or no path: null, no throw');
}

console.log('\nthe helper makes the test card\'s WAV files');
{
  const f = path.join(H.fresh('cli'), 'S01T01.WAV');
  execFileSync('node', [path.join(__dirname, 'lib', 'wav.js'), f, '--originator', 'Sound Dev: 788T S#ABC12345', '--description', 'sSPEED=023.976-ND\r\nsTAKE=1', '--date', '2026-12-19', '--data', '2000', '--random']);
  const r = R.readBwf(f);
  ok(fs.statSync(f).size > 2000 && r && r.bext.originator === 'Sound Dev: 788T S#ABC12345' && r.bext.originationDate === '2026-12-19' && R.nameFromHeader(r).model === '788T', 'node scripts/lib/wav.js writes a WAV the reader and the detection understand');
  const sh = fs.readFileSync(path.join(__dirname, 'offload-test-card.sh'), 'utf8');
  ok(/KIND" = "sound-days"/.test(sh) && /KIND" = "sounddevices"/.test(sh) && /lib\/wav\.js/.test(sh), 'offload-test-card.sh has the two layouts and makes their WAV files with the helper');
}

ok(snap(FIX) === before, 'nothing in the fixture cards was created, changed or touched');
H.cleanup();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
