// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Which sound recorder made a card (PLAN section 11). camera-detect.js runs
// two of these, each in its own place in its list:
//
//   detectRecorderLayout(root)  what the root folder of the volume itself
//                       shows: one listing of it, a second one only after a
//                       name matched. Runs for every drive each time the panel
//                       opens, so it never walks. Right after the four audio
//                       detectors camera-detect.js has always had.
//   detectSoundOnly(root, opts)  last, after every camera: one walk of a card
//                       whose pictures, videos and sounds are all sound. The
//                       other rules (daily folders, Zoom projects and takes,
//                       MixPre, the files of a Wireless PRO) are patterns on
//                       the paths that walk saw; they only name a card already
//                       found to be sound and nothing else. Not a card: a copy
//                       an offload made (an ascmhl folder, a .mhl file,
//                       INGESTO_report.html). opts.now: the clock, for tests.
//
// Both answer { brand, model, audio: true } or null, as the other detectors
// do. The model is the brand when nothing names it (cameraLabel then says the
// brand once). Read only: nothing is ever written on a card, a file is read in
// small pieces at chunk positions, never whole.
//
//   readBwf(file) -> { bext: { description, originator, originationDate,
//                       codingHistory } | null, ixml: { project, scene } | null }
//                    or null for a file that is not a WAV, or is cut off in
//                    the middle of a header chunk. RIFF and RF64.
//   nameFromHeader(info) -> { brand, model } | null   what the header says
//                    about the recorder; the serial number never goes in.
'use strict';

const fs = require('fs');
const path = require('path');
const { AUDIO_EXT, MEDIA_EXT } = require('../shared/days');

const MAX_FOLDERS = 500;      // the walk of a card (PLAN section 11)
const MAX_FILES = 5000;
const MAX_MS = 1000;          // and one second
const MAX_CHUNKS = 64;        // chunks looked at in one WAV
const MAX_IXML = 64 * 1024;
const MAX_HISTORY = 64 * 1024;
const MAX_WAVS = 5;           // WAV files looked at for the name

// ── Files and folders, read only ────────────────────────────────────────────
function entries(dir) { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return []; } }
const shown = e => !e.name.startsWith('.');
function extOf(name) { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(i + 1).toLowerCase() : ''; }
const isWav = name => /\.(wav|bwf)$/i.test(name);
const base = rel => rel.slice(rel.lastIndexOf('/') + 1);

// What stops a card being sound only: a picture or a video file. Everything
// the days list counts as media except the sound, and the common pictures.
const SOLID_EXT = new Set([...MEDIA_EXT].filter(x => !AUDIO_EXT.has(x)).concat(['png', 'tif', 'tiff', 'gif', 'bmp', 'webp', 'heif', 'jpe', 'wmv', 'webm', '3gp', 'mpeg', 'm2v', 'vob']));
const SYSTEM_DIRS = new Set(['system volume information', '$recycle.bin', 'found.000', 'lost.dir']);

// The walk: folders and files without following links, hidden files and
// system folders skipped, the first picture or video ends it, and so does the
// first sign of a copy an offload made. Names in order, a folder's files
// before its folders, so "the first WAV" is the same every time. Ends at the
// limits too (500 folders, 5000 files, one second).
// { sound: [abs path], dirs: [rel], files: [rel], solid, copy, limited }
const COPY_DIRS = new Set(['camera_media', 'sound_media']);
function walk(root, opts) {
  const now = (opts && opts.now) || Date.now;
  const t0 = now();
  const out = { sound: [], dirs: [], files: [], solid: false, copy: false, limited: false };
  let folders = 0, files = 0;
  const stack = [{ abs: root, rel: '' }];
  while (stack.length) {
    const { abs, rel } = stack.pop();
    if (++folders > MAX_FOLDERS || now() - t0 > MAX_MS) { out.limited = true; return out; }
    const list = entries(abs).filter(shown).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const subs = [];
    for (const e of list) {
      if (e.isSymbolicLink()) continue;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        const low = e.name.toLowerCase();
        // An offload's own folders are no recorder's (Camera_Media, Sound_Media):
        // a destination drive is a copy from the first roll's first file on, before
        // its manifest exists. Not Reports: sound mixers keep a folder of that name,
        // and an offload writes its reports after the roll, when Sound_Media is there.
        if (low === 'ascmhl' || COPY_DIRS.has(low)) { out.copy = true; return out; }
        if (!SYSTEM_DIRS.has(low)) { subs.push({ abs: path.join(abs, e.name), rel: r }); out.dirs.push(r); }
        continue;
      }
      if (!e.isFile()) continue;
      if (++files > MAX_FILES || (files % 200 === 0 && now() - t0 > MAX_MS)) { out.limited = true; return out; }
      const x = extOf(e.name);
      if (x === 'mhl' || e.name.toLowerCase() === 'ingesto_report.html') { out.copy = true; return out; }
      if (SOLID_EXT.has(x)) { out.solid = true; return out; }
      out.files.push(r);
      if (AUDIO_EXT.has(x)) out.sound.push(path.join(abs, e.name));
    }
    for (let i = subs.length - 1; i >= 0; i--) stack.push(subs[i]);
  }
  return out;
}

// ── The header of a WAV ─────────────────────────────────────────────────────
function readAt(fd, pos, len) {
  const b = Buffer.alloc(len);
  const n = fs.readSync(fd, b, 0, len, pos);
  return n === len ? b : b.subarray(0, n);
}
// Text of a field: cut at the first null, line ends as \n, other control
// characters gone. one: a single line (tabs and line ends become spaces).
function text(buf, one) {
  let end = buf.indexOf(0);
  if (end < 0) end = buf.length;
  let s = buf.toString('latin1', 0, end).replace(/\r\n?/g, '\n');
  s = one ? s.replace(/[\n\t]+/g, ' ') : s.replace(/\t/g, ' ');
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
}
function unxml(s) { return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }
function tagOf(xml, name) {
  const m = new RegExp('<' + name + '>([^<]*)</' + name + '>', 'i').exec(xml);
  return m ? text(Buffer.from(unxml(m[1]), 'latin1'), true) : '';
}

function readBwf(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size < 12) return null;
    const size = st.size;
    const head = readAt(fd, 0, 12);
    const kind = head.toString('latin1', 0, 4);
    if ((kind !== 'RIFF' && kind !== 'RF64') || head.toString('latin1', 8, 12) !== 'WAVE') return null;
    const out = { bext: null, ixml: null };
    let pos = 12, bigData = null;
    for (let n = 0; n < MAX_CHUNKS && pos + 8 <= size; n++) {
      const h = readAt(fd, pos, 8);
      if (h.length < 8) break;
      const id = h.toString('latin1', 0, 4);
      let len = h.readUInt32LE(4);
      const body = pos + 8;
      if (id === 'ds64') {
        // RF64: the real size of the data chunk is in here.
        const d = readAt(fd, body, Math.min(len, 28));
        if (d.length >= 16) bigData = Number(d.readBigUInt64LE(8));
      } else if (id === 'data' && kind === 'RF64' && len === 0xFFFFFFFF && bigData != null) {
        len = bigData;
      } else if (id === 'bext' || id === 'iXML') {
        if (body + len > size) return null;                      // cut off inside a header chunk
        if (id === 'bext') {
          const b = readAt(fd, body, Math.min(len, 602 + MAX_HISTORY));
          const date = text(b.subarray(320, 330), true).match(/^(\d{4})\D(\d{2})\D(\d{2})/);
          out.bext = {
            description: text(b.subarray(0, 256)), originator: text(b.subarray(256, 288), true),
            originationDate: date ? date[1] + '-' + date[2] + '-' + date[3] : '',
            codingHistory: b.length > 602 ? text(b.subarray(602)) : '',
          };
        } else {
          const x = readAt(fd, body, Math.min(len, MAX_IXML));
          let end = x.indexOf(0); if (end < 0) end = x.length;
          const xml = x.toString('utf8', 0, end);
          out.ixml = { project: tagOf(xml, 'PROJECT'), scene: tagOf(xml, 'SCENE') };
        }
      }
      pos = body + len + (len % 2);                              // chunks are padded to an even size
    }
    return out;
  } catch (_) { return null; }
  finally { if (fd != null) { try { fs.closeSync(fd); } catch (_) {} } }
}

// ── The name a header gives ─────────────────────────────────────────────────
// Brands of sound recorders, as they write themselves in a header, and how
// the panel says them.
const BRANDS = {
  'zoom': 'ZOOM', 'tascam': 'TASCAM', 'sound devices': 'Sound Devices', 'rode': 'Rode', 'roland': 'Roland', 'marantz': 'Marantz',
  'sony': 'Sony', 'olympus': 'Olympus', 'dji': 'DJI', 'sennheiser': 'Sennheiser', 'zaxcom': 'Zaxcom', 'fostex': 'Fostex', 'nagra': 'Nagra',
};
const BRAND_KEYS = Object.keys(BRANDS).sort((a, b) => b.length - a.length);
function brandOf(s) { return BRANDS[String(s || '').trim().toLowerCase()] || ''; }
function cutSerial(s) { return s.replace(/\s*(?:S#|SN\s*[:#=]|serial\b).*$/i, '').trim(); }
const MODEL_CHARS = /^[A-Za-z0-9][A-Za-z0-9 ._+\/-]{0,23}$/;

function nameFromOriginator(orig) {
  const o = String(orig || '').replace(/\s+/g, ' ').trim();
  if (!o) return null;
  // Sound Devices write "Sound Dev: 702T S#GR1112089007": the model, then the serial number.
  const sd = /^Sound Dev(?:ices)?\b:?\s*(.*)$/i.exec(o);
  if (sd) {
    const m = cutSerial(sd[1]);
    return { brand: 'Sound Devices', model: m && MODEL_CHARS.test(m) && m.split(' ').length <= 2 ? m : '' };
  }
  const low = o.toLowerCase();
  const key = BRAND_KEYS.find(k => low === k || low.startsWith(k + ' '));
  if (!key) return null;                      // a sound library, an editing program: not a recorder's name
  let m = cutSerial(o.slice(key.length).trim()).replace(/^(?:(?:handy|field|portable|digital|multitrack|audio)\s+)?recorder\s*/i, '');
  if (!m) return { brand: BRANDS[key], model: '' };
  const words = m.split(' ');
  // A brand and a model: a model has a digit and is one or two words, not a program ("Sony Sound Forge").
  if (!MODEL_CHARS.test(m) || words.length > 2 || !/\d/.test(m) || (/^[A-Za-z]{5,}$/.test(words[0]))) return null;
  return { brand: BRANDS[key], model: m };
}
function nameFromHistory(h) {
  const mk = /MAKER=([^;,\r\n]+)/i.exec(h || ''), md = /MODEL=([^;,\r\n]+)/i.exec(h || '');
  if (!mk) return null;
  const maker = mk[1].trim();
  const model = md ? cutSerial(md[1].trim()) : '';
  return { brand: brandOf(maker) || maker.slice(0, 24), model: model && MODEL_CHARS.test(model) ? model : '' };
}
function nameFromDescription(d) {
  const t = String(d || '');
  if (/^s(?:SPEED|TAKE)=/m.test(t)) return { brand: 'Sound Devices', model: '' };
  if (/^z(?:SPEED|TAKE|TRK)/m.test(t)) return { brand: 'ZOOM', model: '' };
  return null;
}
function nameFromHeader(info) {
  const b = info && info.bext;
  if (!b) return null;
  return nameFromOriginator(b.originator) || nameFromHistory(b.codingHistory) || nameFromDescription(b.description);
}
// The first WAV of the card that has a bext or an iXML chunk, looking at five
// files at most: { info, name } or null.
function headerOf(wavs) {
  let seen = 0;
  for (const f of wavs) {
    if (!isWav(f)) continue;
    if (++seen > MAX_WAVS) break;
    const info = readBwf(f);
    if (info && (info.bext || info.ixml)) return { info, name: nameFromHeader(info) };
  }
  return null;
}

// ── Putting the answer together ─────────────────────────────────────────────
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// layout: what the folders say ({ brand, model? } or null); header: what the
// WAV says. The folders decide the brand, the header gives the model when it
// is the same brand.
function answer(layout, header) {
  const brand = layout ? layout.brand : (header && header.brand) || 'Audio recorder';
  let model = '';
  if (header && header.model && (!layout || norm(layout.brand) === norm(header.brand))) model = header.model;
  if (!model && layout && layout.model) model = layout.model;
  return { brand, model: model || brand, audio: true };
}

// ── By the root folder alone ────────────────────────────────────────────────
const DAILY = /^\d{2}Y\d{2}M\d{2}$/i;
// A model from a user setup file in SOUNDDEV: "788T.SUP", "SD744T.SUP" (744T).
function supModel(dir) {
  const f = entries(dir).filter(e => e.isFile() && !e.name.startsWith('.')).map(e => e.name).sort().find(n => /\.sup$/i.test(n));
  const m = f && f.replace(/\.sup$/i, '').replace(/^SD(?=\d)/i, '');
  return m && /\d/.test(m) && /^[A-Za-z0-9-]{2,12}$/.test(m) ? m : '';
}
// The header of the first WAVs in a folder (a listing of it, after a name matched).
function headerIn(dir) {
  const wavs = entries(dir).filter(e => e.isFile() && !e.name.startsWith('.') && isWav(e.name)).map(e => path.join(dir, e.name)).sort();
  const h = headerOf(wavs);
  return h && h.name;
}

// The recorders a volume's root folder shows by itself. Not a camera: needs no
// picture profile. One listing of the root; a second one only after a name
// matched (the setup file of a Sound Devices, the sessions of a RODECaster,
// the WAV files that name a Tascam). A card that is not one of these is a
// recorder only when detectSoundOnly finds it sound and nothing else.
function detectRecorderLayout(root) {
  if (!root) return null;
  const list = entries(root).filter(shown);
  const dirs = list.filter(e => e.isDirectory()).map(e => e.name);
  const files = list.filter(e => e.isFile()).map(e => e.name);
  const low = dirs.map(d => d.toLowerCase());
  const has = n => low.includes(n);
  const dirNamed = n => dirs[low.indexOf(n)];
  const all = dirs.concat(files);
  const find = re => all.find(n => re.test(n)) || '';
  // Sound Devices 7-series: SOUNDDEV with TRASH or FALSETAKES
  if (has('sounddev') && (has('trash') || has('falsetakes'))) return answer({ brand: 'Sound Devices', model: supModel(path.join(root, dirNamed('sounddev'))) }, null);
  // Zoom F-series: the settings backup folder or file; F2: its settings file
  const st = find(/^F[68]_SETTINGS(?:\.\w{1,4})?$/i);
  if (st) return answer({ brand: 'ZOOM', model: st.slice(0, 2).toUpperCase() }, headerOfRootWavs(root, files));
  if (files.some(n => /^F2SETTING\.ZST$/i.test(n))) return answer({ brand: 'ZOOM', model: 'F2' }, headerOfRootWavs(root, files));
  // Tascam: MUSIC, UTILITY and dr-1.sys (not which one: the WAV files may say)
  if (has('music') && has('utility') && files.some(n => /^dr-1\.sys$/i.test(n))) return answer({ brand: 'TASCAM', model: '' }, headerIn(path.join(root, dirNamed('music'))));
  // Rode: RODECaster with a numbered session and Stereo Mix.wav
  const rc = dirs.find(n => /^rodecaster$/i.test(n));
  if (rc) {
    const sessions = entries(path.join(root, rc)).filter(e => e.isDirectory() && /^(?:session\s*)?\d+$/i.test(e.name)).slice(0, 3);
    if (sessions.some(e => entries(path.join(root, rc, e.name)).some(f => f.isFile() && /^stereo mix\.wav$/i.test(f.name)))) return answer({ brand: 'Rode', model: 'RODECaster' }, null);
  }
  // Rode Wireless PRO: each transmitter is a volume named WirelessPRO (WirelessPRO 1 for a second), files NNNNN_name.WAV at its root
  if (/^WirelessPRO(?: \d+)?$/i.test(path.basename(String(root))) && files.some(n => /^\d{5}_.+\.wav$/i.test(n))) return answer({ brand: 'Rode', model: 'Wireless PRO' }, null);
  return null;
}
function headerOfRootWavs(root, files) {
  const h = headerOf(files.filter(isWav).sort().map(n => path.join(root, n)));
  return h && h.name;
}

// ── Sound and nothing else, last (B3) ───────────────────────────────────────
// What the paths of the walk say about the recorder: { brand, model } or null.
// Patterns, not folder reads: the walk has seen every path already.
function hintFromPaths(w) {
  const under = (dir, re) => w.files.some(f => f.startsWith(dir + '/') && re.test(f.slice(dir.length + 1)));
  const baseOf = f => base(f);
  if (w.files.some(f => /^\d{5}_Wireless PRO\.wav$/i.test(baseOf(f)))) return { brand: 'Rode', model: 'Wireless PRO' };
  if (w.dirs.some(d => DAILY.test(base(d)) && w.sound.some(s => s.includes('/' + d + '/')))) return { brand: 'Sound Devices', model: '' };
  const rep = w.files.map(baseOf).find(n => /^F[68]_.+\.csv$/i.test(n));
  if (rep) return { brand: 'ZOOM', model: rep.slice(0, 2).toUpperCase() };
  if (w.dirs.some(d => /^[FMP]\d{6}_\d{3}$/i.test(base(d)) && under(d, /^[^/]+\.h8prj$/i))) return { brand: 'ZOOM', model: 'H8' };
  if (w.files.some(f => /^FOLDER\d{2}\/ZOOM\d{4}\/[^/]+\.hprj$/i.test(f))) return { brand: 'ZOOM', model: 'H6' };
  if (w.files.some(f => /^MULTI\/FOLDER\d{2}\/ZOOM\d{4}\/[^/]+\.hprj$/i.test(f))) return { brand: 'ZOOM', model: 'H5' };
  if (w.dirs.some(d => /\.take$/i.test(base(d)) && under(d, /^[^/]*_Tr[^/]*\.wav$/i))) return { brand: 'ZOOM', model: '' };
  if (w.files.some(f => /^STEREO\/FOLDER\d{2}\/ZOOM\d{4}\.wav$/i.test(f))) return { brand: 'ZOOM', model: '' };
  return null;
}
// MixPre: its report, and its UNDO or TRASH folder or its Settings presets.
function mixpreLike(w) {
  return w.files.some(f => /_Report\.csv$/i.test(base(f))) && (w.dirs.some(d => /^(?:undo|trash)$/i.test(d)) || w.files.some(f => /^Settings\/[^/]+\.xml$/i.test(f)));
}

// A walk that ended inside its limits with sound on the card is a recorder,
// named by the paths and the header of the first WAV. One that hit a limit
// (500 folders, 5000 files, one second) only when a pattern or the header
// names a recorder: a bext chunk alone is not enough, sound effect libraries
// have it too and one on a drive should not open the panel.
function detectSoundOnly(root, opts) {
  if (!root) return null;
  const w = walk(root, opts);
  if (w.copy || w.solid || !w.sound.length) return null;
  const h = headerOf(w.sound);
  let hint = hintFromPaths(w);
  const name = h && h.name;
  if (!hint && name && norm(name.brand) === 'sounddevices' && !name.model && mixpreLike(w)) hint = { brand: 'Sound Devices', model: 'MixPre' };
  if (w.limited && !hint && !name) return null;
  return answer(hint, name);
}

module.exports = { detectRecorderLayout, detectSoundOnly, readBwf, nameFromHeader, nameFromOriginator, MAX_FOLDERS, MAX_FILES, MAX_MS, MAX_CHUNKS };
