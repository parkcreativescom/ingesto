#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Writes the recorder cards of scripts/test-recorders.js into
// scripts/fixtures/recorders/: tiny files, a WAV header and a few bytes of
// silence, every folder with a file in it so that git keeps it (a folder that
// real cards leave empty gets a hidden .keep, which the detection ignores).
// The cards are written from the layouts of docs/recorder-layouts.md. Run it
// again after changing a layout here; the test only reads the result.
//
//   node scripts/make-recorder-fixtures.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const { makeWav } = require('./lib/wav');

const OUT = path.join(__dirname, 'fixtures', 'recorders');
fs.rmSync(OUT, { recursive: true, force: true });

function put(card, rel, what) {
  const p = path.join(OUT, card, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, what == null ? '' : what);
}
const wav = (card, rel, o) => put(card, rel, makeWav(Object.assign({ dataBytes: 48 }, o || {})));
const keep = (card, rel) => put(card, rel + '/.keep', '');
const SD = (model) => 'Sound Dev: ' + model + ' S#GR1112089007';
const SDDESC = 'sSPEED=023.976-ND\r\nsTAKE=1\r\nsSCENE=A101\r\nsFILENAME=A101_1.WAV';
const ZDESC = 'zSPEED=023.976-ND\r\nzTAKE=1\r\nzSCENE=Scene001\r\nzTRK1=Mic 1';

// ── Sound Devices ───────────────────────────────────────────────────────────
put('sd-788t', 'SOUNDDEV/788T.SUP', 'user setup');
keep('sd-788t', 'TRASH'); keep('sd-788t', 'FALSETAKES');
wav('sd-788t', '26Y12M19/S01T01.WAV', { originator: SD('788T'), description: SDDESC });
wav('sd-788t', '26Y12M19/S01T02.WAV', { originator: SD('788T'), description: SDDESC });
put('sd-788t', '26Y12M19/Y12M19_REPORT.CSV', 'Scene,Take\nS01,1\n');
wav('sd-788t', '26Y12M21/S01T01.WAV', { originator: SD('788T'), description: SDDESC });
put('sd-788t', '26Y12M21/Y12M21_REPORT.CSV', 'Scene,Take\nS01,1\n');
// The SOUNDDEV folder alone is not enough: nothing at the root says it is a card.
put('sd-sounddev-alone', 'SOUNDDEV/788T.SUP', 'user setup');
put('sd-sounddev-alone', 'notes.txt', 'x');
put('sd-744t-sup', 'SOUNDDEV/SD744T.SUP', 'user setup');
keep('sd-744t-sup', 'FALSETAKES');
wav('sd-744t-sup', '18Y12M31/NAMET01.WAV', { originator: SD('744T') });
wav('sd-daily', '18Y12M31/NAMET01.WAV', { originator: SD('702T'), description: SDDESC });
put('sd-daily-nosound', '18Y12M31/NOTES.TXT', 'x');
wav('sd-daily-nested', 'PROJECT/18Y12M31/NAMET01.WAV', { originator: SD('702T') });
wav('sd-8series', 'ROLL8/S01T01.WAV', { originator: SD('833'), description: SDDESC });
put('sd-8series', 'ROLL8/081320_ROLL8.csv', 'Scene,Take\n');
wav('sd-8series-nohdr', 'ROLL8/S01T01.WAV', {});
put('sd-8series-nohdr', 'ROLL8/081320_ROLL8.csv', 'Scene,Take\n');
wav('sd-mixpre', 'Project1/MIXPRE-001.WAV', { originator: SD('MixPre-6'), description: SDDESC, ixml: { project: 'Project1', scene: '1' } });
put('sd-mixpre', 'Project1/Project1_Report.csv', 'Scene,Take\n');
keep('sd-mixpre', 'UNDO');
put('sd-mixpre', 'Settings/PRESET.XML', '<x/>');
wav('sd-mixpre-nohdr', 'Project1/MIXPRE-001.WAV', {});
put('sd-mixpre-nohdr', 'Project1/Project1_Report.csv', 'Scene,Take\n');
keep('sd-mixpre-nohdr', 'UNDO');
wav('sd-mixpre-nomodel', 'Project1/MIXPRE-001.WAV', { originator: 'Sound Dev: S#1234', description: SDDESC });
put('sd-mixpre-nomodel', 'Project1/Project1_Report.csv', 'Scene,Take\n');
keep('sd-mixpre-nomodel', 'TRASH');

// ── Rode ────────────────────────────────────────────────────────────────────
wav('rode-rodecaster', 'RODECaster/001/Stereo Mix.wav', {});
wav('rode-rodecaster', 'RODECaster/001/Track1-Mic 1.wav', {});
wav('rode-rodecaster', 'RODECaster/002/Stereo Mix.wav', {});
// A RODECaster folder with no session and no mix is not enough.
wav('rode-folder-only', 'RODECaster/readme.wav', {});
put('rode-folder-only', 'RODECaster/readme.txt', 'x');
// The Wireless PRO, GO II and ME have no rule: sound files in a plain folder.
// Rode Wireless PRO (bp's unit, 2026-12-24): each transmitter is a volume named WirelessPRO,
// a second one WirelessPRO 1, with NNNNN_Wireless PRO.WAV at its root and no bext.
wav('rode-wireless-pro', 'WirelessPRO/00001_Wireless PRO.WAV', { noBext: true });
wav('rode-wireless-pro', 'WirelessPRO/00002_Wireless PRO.WAV', { noBext: true });
wav('rode-wireless-pro', 'WirelessPRO 1/00001_Wireless PRO.WAV', { noBext: true });
// The same files on a volume that is not called that: the names say it.
wav('wireless-pro-files', 'Rode/00001_Wireless PRO.WAV', { noBext: true });
// A transmitter that is empty has no files; one volume named so with no such file is nothing.
put('wireless-pro-name-only', 'WirelessPRO/notes.txt', 'x');
wav('rode-wireless', 'REC0001.WAV', { originator: 'RODE Wireless PRO' });
wav('rode-wireless-nohdr', 'REC0001.WAV', {});

// ── Zoom ────────────────────────────────────────────────────────────────────
put('zoom-f6-settings', 'F6_SETTINGS/BACKUP.ZSF', 'x');
wav('zoom-f6-settings', '261219/261219-T001.WAV', { description: ZDESC });
put('zoom-f8-settings-file', 'F8_SETTINGS.ZSF', 'x');
wav('zoom-f8-settings-file', '150101-T001.WAV', {});
put('zoom-f6-csv', '190101/F6_190101.CSV', 'x');
wav('zoom-f6-csv', '190101/190101_001.WAV', {});
put('zoom-f2', 'F2SETTING.ZST', 'x');
wav('zoom-f2', '200101_001.WAV', {});
wav('zoom-take-folder', 'Scene_1_2AG-T001.TAKE/Scene_1_2AG-T001_Tr1.WAV', { description: ZDESC });
wav('zoom-take-folder', 'Scene_1_2AG-T001.TAKE/Scene_1_2AG-T001_Tr2.WAV', { description: ZDESC });
wav('zoom-take-nested', '261219/190101_003.TAKE/190101_003_Tr1.WAV', {});
wav('zoom-take-nohdr', '190101_003.TAKE/190101_003_Tr1.WAV', {});
// A folder named .TAKE without a track file in it is only a folder.
put('zoom-take-empty', '190101_003.TAKE/notes.txt', 'x');
wav('zoom-h6', 'FOLDER01/ZOOM0001/ZOOM0001_LR.WAV', {});
put('zoom-h6', 'FOLDER01/ZOOM0001/ZOOM0001.hprj', 'x');
wav('zoom-h5-multi', 'MULTI/FOLDER01/ZOOM0002/ZOOM0002_TrLR.WAV', {});
put('zoom-h5-multi', 'MULTI/FOLDER01/ZOOM0002/ZOOM0002.hprj', 'x');
wav('zoom-stereo', 'STEREO/FOLDER01/ZOOM0001.WAV', { originator: 'ZOOM Handy Recorder H1n' });
wav('zoom-stereo-nohdr', 'STEREO/FOLDER01/ZOOM0001.WAV', {});
wav('zoom-h8', 'F200101_001/F200101_001_Tr1.WAV', {});
put('zoom-h8', 'F200101_001/F200101_001.h8prj', 'x');
// The four detectors that were already there.
wav('old-zoom', 'ZOOM0001_LR.WAV', {});
wav('old-djimic', 'DJI_Audio_001/MIC_001.WAV', {});
wav('old-tascam', 'SOUND/150101_0001.wav', {});
put('old-tascam', 'UTILITY/dr-701d.sys', 'x');
put('old-tascam', 'dr-701d.sys', 'x');
wav('old-pico', 'PicoRecorder/REC001.wav', {});

// ── Tascam ──────────────────────────────────────────────────────────────────
wav('tascam-dr1sys', 'MUSIC/190129_0001.wav', {});
keep('tascam-dr1sys', 'UTILITY');
put('tascam-dr1sys', 'dr-1.sys', 'x');
wav('tascam-dr1sys-history', 'MUSIC/190129_0001.wav', { codingHistory: 'XRI 00D2;XRI VER=0001;MAKER=TASCAM;MODEL=DR-40X;FW VER=1.20;\r\n' });
keep('tascam-dr1sys-history', 'UTILITY');
put('tascam-dr1sys-history', 'dr-1.sys', 'x');
// MUSIC and UTILITY without the system file is not a rule.
wav('tascam-no-sys', 'MUSIC/190129_0001.wav', {});
keep('tascam-no-sys', 'UTILITY');

// ── What a header says (B4), on a card with no layout of its own ────────────
wav('name-sd-702t', 'A101_1.WAV', { originator: SD('702T'), description: SDDESC, originationDate: '2018-12-31', ixml: { project: 'BMH', scene: 'A101' } });
wav('name-zoom-h5', 'ZOOM0001.WAV', { originator: 'ZOOM Handy Recorder H5' });
wav('name-brand-model', 'R07_0001.WAV', { originator: 'Roland R-07' });
wav('name-history', '0001.WAV', { codingHistory: 'XRI 00D2;XRI VER=0001;MAKER=TASCAM;MODEL=DR-44WL;FW VER=1.20;\r\nA=PCM,F=48000,W=24,M=stereo,T=TASCAM DR-44WL\r\n' });
wav('name-desc-sd', 'T001.WAV', { description: SDDESC });
wav('name-desc-zoom', 'T001.WAV', { description: ZDESC });
wav('name-desc-zoom-f8', 'T001.WAV', { description: ZDESC });
put('name-desc-zoom-f8', 'F8_SETTINGS/X.ZSF', 'x');
wav('name-junk-originator', 'mix.wav', { originator: 'Pro Tools' });
wav('name-library', 'ambience.wav', { originator: 'Sony Sound Forge Pro 10' });
wav('name-ixml-only', 'T001.WAV', { noBext: true, ixml: { project: 'BMH', scene: 'A101' } });
wav('name-first-with-bext', 'A_plain.WAV', { noBext: true });
wav('name-first-with-bext', 'B_named.WAV', { originator: SD('702T') });
wav('name-bext-after-data', 'T001.WAV', { originator: SD('702T'), bextAfterData: true });
wav('name-rf64', 'T001.WAV', { originator: SD('702T'), rf64: true, bextAfterData: true });
wav('name-rf64-before', 'T001.WAV', { originator: 'ZOOM Handy Recorder H5', rf64: true });
wav('name-cut-off', 'T001.WAV', { originator: SD('702T'), description: SDDESC, cutAt: 200 });
put('name-wrong-file', 'T001.WAV', 'this is not a wave file');
wav('name-no-bext', 'take.wav', {});
put('name-no-bext', 'take2.mp3', 'x');

// ── What is not a recorder ──────────────────────────────────────────────────
wav('not-photo', 'take.wav', { originator: SD('702T') });
put('not-photo', 'IMG_0001.JPG', 'x');
wav('not-video', 'take.wav', { originator: SD('702T') });
put('not-video', 'C0001.MP4', 'x');
put('not-no-sound', 'notes.txt', 'x');
put('not-no-sound', 'data/table.csv', 'x');
wav('not-hidden-only', '.hidden/take.wav', {});
put('not-hidden-only', '.hidden.wav', 'x');
wav('hidden-picture', 'take.wav', {});
put('hidden-picture', '._IMG_0001.JPG', 'x');
put('hidden-picture', '.Spotlight-V100/store.db', 'x');
wav('system-folder-picture', 'take.wav', {});
put('system-folder-picture', 'System Volume Information/thumb.jpg', 'x');
// A copy an offload made is not a card, whatever sound it holds (review C5):
// a new backup drive that holds only an offloaded sound roll.
wav('copy-backup-drive', 'NIGHT_MARKET/20261206_Day01/Sound_Media/S001/261206-T001/261206-T001.WAV', { originator: SD('702T') });
put('copy-backup-drive', 'NIGHT_MARKET/20261206_Day01/Sound_Media/S001/ascmhl/0001_S001_2026-12-06_100000Z.mhl', '<hashlist/>');
put('copy-backup-drive', 'NIGHT_MARKET/INGESTO_report.html', '<html/>');
wav('copy-report-only', 'NIGHT_MARKET/take.WAV', { originator: SD('702T') });
put('copy-report-only', 'NIGHT_MARKET/INGESTO_report.html', '<html/>');
wav('copy-mhl-only', 'take.WAV', { originator: SD('702T') });
put('copy-mhl-only', 'manifest.mhl', '<hashlist/>');
// Edit drives with video and the files of a recorder: not cards (review C5).
put('edit-drive-f1', 'footage/shot.mp4', 'x');
put('edit-drive-f1', 'F1_laptimes.csv', 'x');
put('edit-drive-take', 'footage/shot.mp4', 'x');
wav('edit-drive-take', 'Audio/Day1/190101_003.TAKE/190101_003_Tr1.WAV', {});
put('edit-drive-daily', 'footage/shot.mov', 'x');
wav('edit-drive-daily', 'Audio/18Y12M31/NAMET01.WAV', { originator: SD('702T') });
// A Sony card with a WAV on it is a Sony.
put('sony-with-wav', 'PRIVATE/M4ROOT/MEDIAPRO.XML', '<?xml version="1.0"?><MediaProfile><Properties><System systemKind="ILME-FX3 ver.1.000"/></Properties></MediaProfile>');
put('sony-with-wav', 'PRIVATE/M4ROOT/CLIP/C0001.MP4', 'x');
put('sony-with-wav', 'PRIVATE/M4ROOT/CLIP/C0001M01.XML', '<?xml version="1.0"?><NonRealTimeMeta><Device manufacturer="Sony" modelName="ILME-FX3"/></NonRealTimeMeta>');
wav('sony-with-wav', 'AUDIO/take.wav', { originator: SD('702T') });
console.log('wrote ' + fs.readdirSync(OUT).length + ' cards to ' + path.relative(process.cwd(), OUT));
