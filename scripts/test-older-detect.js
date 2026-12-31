#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The camera detection opens ordinary files that lie on the card and nothing else
// (src/main/camera-detect.js, fileOnCard). It runs in the main process and is synchronous:
// a pipe under a name it reads, or a link to one, would hold the whole app, and a link to a
// file off the card would name the camera of a file on the Mac. A link that stays on the
// card is read. Every look runs in a process of its own with a limit of some seconds, since
// one that hangs cannot be stopped from within.
// The hidden "._" twin macOS leaves beside a file on ExFAT does not hide the camera.
//
//   node scripts/test-older-detect.js
//
'use strict';
const path = require('path');

// The process of its own: prints what detectCamera says of the card it is given.
if (process.argv[2] === '--look') {
  const { detectCamera } = require('../src/main/camera-detect');
  process.stdout.write(JSON.stringify(detectCamera(process.argv[3])));
  return;
}

const fs = require('fs');
const { spawnSync, execFileSync } = require('child_process');
const H = require('./lib/harness');
const W = require('./lib/wav');
const M = require('./lib/media');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
process.exitCode = 1;          // a test that ends before its last line has failed
if (path.sep !== '/') { console.log('No named pipes here: nothing to test.'); process.exit(0); }

const LIMIT_MS = 5000;
// 'Sony FX6', 'null', or 'no answer' when it was still busy at the limit.
function look(card) {
  const r = spawnSync(process.execPath, [__filename, '--look', card], { encoding: 'utf8', timeout: LIMIT_MS, killSignal: 'SIGKILL' });
  if (r.error && r.error.code === 'ETIMEDOUT') return 'no answer';
  if (r.status !== 0) return 'broke off: ' + String(r.stderr).slice(0, 300);
  const c = JSON.parse(r.stdout);
  return c ? c.brand + ' ' + c.model : 'null';
}
function is(card, want, l) { const got = look(card); ok(got === want, l + (got === want ? '' : ' (' + got + ', expected ' + want + ')')); }

// A folder of its own per case: the card, and beside it what is on the Mac.
let cases = 0;
function place(files) {
  const w = H.fresh('case-' + (++cases)), at = (...p) => path.join(w, ...p);
  H.card(at('card'), Object.assign({ 'notes.txt': 'x' }, files));
  H.card(at('mac'), { 'fx6.xml': media('ILME-FX6V'), 'fx3.wav': 'Pocket Cinema Camera 6K Pro', 'M4ROOT/MEDIAPRO.XML': media('ILME-FX6V') });
  return { card: at('card'), at, on: (rel) => { const p = at('card', rel); fs.mkdirSync(path.dirname(p), { recursive: true }); return p; } };
}
const pipe = (p) => { fs.mkdirSync(path.dirname(p), { recursive: true }); execFileSync('mkfifo', [p]); return p; };
const media = (kind) => `<?xml version="1.0"?><MediaProfile><Properties><System systemKind="${kind} ver.6.000"/></Properties></MediaProfile>`;
const XML = 'M4ROOT/MEDIAPRO.XML', BRAW = 'A001_12050900_C001.braw', BMD = 'xx Pocket Cinema Camera 4K xx';

console.log('\na whole file read as text (MEDIAPRO.XML)');
{
  is(place({ [XML]: media('ILME-FX3') }).card, 'Sony FX3', 'an ordinary file names the camera');
  is(place({ [XML]: media('ILME-FX3') + ' '.repeat(100 * 1024) }).card, 'Sony FX3', 'one over the size limit does too, by its beginning');
  let w = place({}); pipe(w.on(XML));
  is(w.card, 'Sony Sony', 'a pipe: an answer, the brand by the folder');
  w = place({ 'M4ROOT/CLIP/C0001M01.XML': '<Device manufacturer="Sony" modelName="ILME-FX3"/>' }); pipe(w.on(XML));
  is(w.card, 'Sony FX3', 'a pipe, and the clip\'s own file beside it still names the camera');
  w = place({}); fs.symlinkSync(pipe(w.at('mac', 'pipe')), w.on(XML));
  is(w.card, 'Sony Sony', 'a link to a pipe off the card: an answer');
  w = place({}); pipe(w.on('M4ROOT/pipe')); fs.symlinkSync('pipe', w.on(XML));
  is(w.card, 'Sony Sony', 'a link to a pipe on the card: an answer');
  w = place({}); fs.symlinkSync(w.at('mac', 'fx6.xml'), w.on(XML));
  is(w.card, 'Sony Sony', 'a link to a file off the card is not read');
  w = place({}); fs.symlinkSync(w.at('mac', 'M4ROOT'), w.on('M4ROOT'));
  is(w.card, 'Sony Sony', 'nor is a file in a folder that is a link off the card');
  w = place({ 'other/real.xml': media('ILME-FX3') }); fs.symlinkSync('../other/real.xml', w.on(XML));
  is(w.card, 'Sony FX3', 'a link that stays on the card is read');
  fs.symlinkSync('card', w.at('way'));
  is(w.at('way'), 'Sony FX3', 'also when the card itself is reached through a link');
  is(w.card + '/', 'Sony FX3', 'and with a slash at the end of its path');
}

console.log('\nthe beginning of a file (a .braw clip)');
{
  is(place({ [BRAW]: BMD }).card, 'BMD Pocket4K', 'an ordinary file names the camera');
  let w = place({}); pipe(w.on(BRAW));
  is(w.card, 'BMD BMD', 'a pipe: an answer, the brand by the name');
  w = place({ 'B001_12050900_C002.braw': BMD }); pipe(w.on(BRAW));
  is(w.card, 'BMD Pocket4K', 'a pipe, and the next clip still names the camera');
  w = place({}); fs.symlinkSync(pipe(w.at('mac', 'pipe')), w.on(BRAW));
  is(w.card, 'BMD BMD', 'a link to a pipe: an answer');
  w = place({}); fs.symlinkSync(w.at('mac', 'fx3.wav'), w.on(BRAW));
  is(w.card, 'BMD BMD', 'a link to a file off the card is not read');
  w = place({ 'clips/real': BMD }); fs.symlinkSync('clips/real', w.on(BRAW));
  is(w.card, 'BMD Pocket4K', 'a link that stays on the card is read');
}

console.log('\nthe card of a sound recorder');
{
  const wav = (name) => W.makeWav({ originator: name, dataBytes: 480 });
  let w = place({ '26Y12M05/S01T01.WAV': wav('Sound Dev: 788T S#ABC12345') });
  fs.writeFileSync(w.at('mac', 'zoom.wav'), wav('ZOOM F6'));
  pipe(w.on('26Y12M05/A.WAV')); pipe(w.on('00.WAV'));
  fs.symlinkSync(w.at('mac', 'zoom.wav'), w.on('26Y12M05/B.WAV')); fs.symlinkSync('A.WAV', w.on('26Y12M05/C.WAV'));
  is(w.card, 'Sound Devices 788T', 'pipes and links beside its takes: still the recorder of the takes');
  w = place({ 'SOUND/x.txt': 'x', 'UTILITY/x.txt': 'x', 'b.wav': 'xx DR-70D xx' }); pipe(w.on('a.wav'));
  is(w.card, 'Tascam DR70D', 'a Tascam card with a pipe before its first file: still the Tascam');
}

console.log('\na hidden ._ twin of macOS beside the first file');
{
  // What macOS writes into one: its own mark, nothing of the camera.
  const twin = Buffer.concat([Buffer.from([0, 5, 0x16, 7, 0, 2, 0, 0]), Buffer.from('Mac OS X        '), Buffer.alloc(4072)]);
  const both = (files, want, l) => {
    const rel = Object.keys(files)[0], beside = path.posix.join(path.posix.dirname(rel), '._' + path.posix.basename(rel));
    is(place(files).card, want, l + ', without a twin');
    is(place({ ...files, [beside]: twin }).card, want, l + ', with one');
  };
  both({ 'DCIM/100MSDCF/DSC00001.JPG': M.makeJpg({ model: 'ILME-FX3' }) }, 'Sony FX3', 'a Sony card with a photo');
  both({ 'XDROOT/Clip/A001C001M01.XML': '<Device manufacturer="Sony" modelName="ILME-FX6V"/>' }, 'Sony FX6', 'a Sony card with a clip\'s own file');
  both({ 'A001.RDM/A001_C001.RDC/A001_C001_001.R3D': 'RED2 KOMODO-X' }, 'RED KomodoX', 'a RED card');
  both({ 'DCIM/Camera01/VID_001.insv': 'Insta360 X4' }, 'Insta360 Insta360X4', 'an Insta360 card');
  is(place({ [BRAW]: 'x', ['._' + BRAW]: BMD }).card, 'BMD Pocket4K', 'a Blackmagic card is still named by the ._ file of its clip');
}

H.cleanup();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
