// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The damage check, step 1: looks at one photo, clip or sound file after another
// and says whether it is empty, has lost its beginning, ends too early or was
// never finished. A process of its own (media-check.js starts it with fork), so
// that a drive which does not answer never holds up the app. Files are opened to
// read only, and little is read of them.
//
//   message in   { id, file }     file with its whole path
//   message out  { id, state, what, kind, model }
//       state  'whole'    the end the file names is there
//              'start'    a kind without an end test: only empty and beginning were tested
//              'noend'    a kind with an end test, but this file does not say where it ends
//              'damaged'  what: 'empty' | 'beginning' | 'end' | 'open' (never finished) |
//                         'empty-sound' (a header and nothing else)
//              'unknown'  it does not begin like a file of its ending
//              'failed'   it could not be read; what is the error code
//       kind   the ending in capitals; MOV and MP4 with the codec, "MOV in H.265"
//       model  the camera as a RAW photo or a JPG names it (tag 0x0110), else ''
//   judge(file)  the same answer without the id, for tests; it never throws
//
// The rules are look() below and the tests of each format in media-formats/. When
// none of them fits, the answer is 'noend' or 'start', never 'damaged'.
'use strict';

const fs = require('fs');
const { extOf, MEDIA_EXT, VIDEO_EXT, AUDIO_EXT } = require('../shared/days');
const boxes = require('./media-formats/boxes');
const tiff = require('./media-formats/tiff');
const jpeg = require('./media-formats/jpeg');
const sound = require('./media-formats/sound');
const raw = require('./media-formats/raw-heads');

const HEAD = 512;
const set = (text) => new Set(text.split(' '));
// Endings whose end is not tested. The older RAW photos among them name lengths
// that cannot be trusted.
const OLD_RAW = set('3fr fff crw mrw erf dcr kdc mef mos srf sr2');
const NO_END = new Set([...OLD_RAW, ...set('r3d ari arx zraw mts m2ts avi mkv mpg mp3 aif aiff flac w64')]);
// Nobody here knows how these begin, so nothing is said about it.
const NO_BEGINNING = set('arx zraw');
// The endings that are neither sound nor counted as clips, and no photos either.
const RAW_CLIPS = set('r3d ari arx nev mdt lrv lrf zraw');
const isPhoto = (ext) => MEDIA_EXT.has(ext) && !VIDEO_EXT.has(ext) && !AUDIO_EXT.has(ext) && !RAW_CLIPS.has(ext);
// With an unknown beginning these are damaged; every other ending gets a grey line.
const mustBegin = (ext) => isPhoto(ext) || ext === 'mov' || ext === 'mp4';

// Reads of one file, never behind its end. Places are plain numbers, so a file
// may be larger than 4 GB.
class Reader {
  constructor(file) {
    this.fd = fs.openSync(file, 'r');
    try { this.size = fs.fstatSync(this.fd).size; } catch (e) { this.close(); throw e; }
  }
  // n bytes from place o; fewer at the end of the file, none outside of it.
  at(o, n) {
    const length = o >= 0 ? Math.max(0, Math.min(n, this.size - o)) : 0;
    const b = Buffer.alloc(length || 0);
    let got = 0;
    while (got < b.length) {
      const k = fs.readSync(this.fd, b, got, b.length - got, o + got);
      if (!k) return b.subarray(0, got);
      got += k;
    }
    return b;
  }
  close() { try { fs.closeSync(this.fd); } catch (_) {} }
}

// What the first bytes say a file is: a test, or 'known' for a format that has
// none here. '' when they name no format at all. A format missing from this list
// makes a false alarm on a photo or clip with that beginning.
const TIFF = ['II*\0', 'MM\0*', 'IIRO', 'IIRS', 'MMOR'];
const TIFF_LIKE = ['II+\0', 'MM\0+', 'IIII', 'MMMM', 'II\x1a\0'];
const BOXES = ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot', 'uuid', 'styp'];
const OTHERS = ['\0MRM', '\x89PNG', 'GIF8', 'BM', '%PDF', '8BPS', '\xff\x0a', '\x1aE\xdf\xa3', '\0\0\x01\xba', '\0\0\x01\xb3',
  'RIFF', 'RF64', 'BW64', 'RIFX', 'FORM', 'riff', 'fLaC', 'OggS', 'ARRI'];
function formatOf(h, ext) {
  const text = h.toString('latin1'), four = text.slice(0, 4), second = text.slice(4, 8);
  if (text.startsWith('\xff\xd8')) return jpeg.check;
  if (TIFF.includes(four)) return tiff.check;
  if (four === 'IIU\0') return raw.rw2;
  if (TIFF_LIKE.includes(four)) return 'known';
  if (BOXES.includes(second)) return boxes.check;
  if (second === 'jP  ' || second === 'JXL ') return 'known';
  if (text.startsWith('FUJIFILM')) return raw.raf;
  if (four === 'FOVb') return raw.x3f;
  if (four === '\x06\x0e\x2b\x34') return raw.mxf;
  if (/^(RIFF|RF64|BW64)$/.test(four) && (text.slice(8, 12) === 'WAVE' || (h.length < 12 && sound.ENDINGS.has(ext)))) return sound.check;
  if (OTHERS.some(m => text.startsWith(m)) || text.slice(4, 7) === 'RED') return 'known';
  // A transport stream has the same byte in front of each of its packets.
  if (h.length > 376 && [0, 4].some(o => { const step = o ? 192 : 188; return [0, 1, o ? 1 : 2].every(k => h[o + k * step] === 0x47); })) return 'known';
  if (ext === 'mp3' && (text.startsWith('ID3') || (h[0] === 0xff && h[1] >= 0xe0))) return 'known';
  return '';
}

function look(f, ext, say) {
  if (!f.size) return ext === 'arx' ? say('start') : say('damaged', 'empty');
  // The camera gives this ending to a recording it could not close, whatever is in it.
  if (ext === 'mdt') return say('damaged', 'open');
  const h = f.at(0, HEAD), rest = NO_END.has(ext) ? 'start' : 'noend';
  if (h.every(v => v === 0) || h.every(v => v === 0xff)) return say('damaged', 'beginning');
  const test = formatOf(h, ext);
  if (!test) return NO_BEGINNING.has(ext) ? say('start') : mustBegin(ext) ? say('damaged', 'beginning') : say('unknown');
  if (test === 'known' || (test === tiff.check && OLD_RAW.has(ext))) return say(rest);
  const r = test(f, ext);
  const name = r.codec && (ext === 'mov' || ext === 'mp4') ? ' in ' + r.codec : '';
  return say(r.what ? 'damaged' : r.end ? 'whole' : rest, r.what, name);
}

// The camera, also of a file that is damaged or whose end is not tested.
function modelOf(f, ext) {
  const format = formatOf(f.at(0, HEAD), ext);
  if (format === jpeg.check) return jpeg.model(f, 0);
  if (!isPhoto(ext)) return '';
  if (format === tiff.check || format === raw.rw2) return tiff.model(f, 0);
  if (format === raw.raf) return raw.rafModel(f);
  return format === boxes.check ? boxes.model(f) : '';
}

function judge(file) {
  const ext = extOf(file);
  const say = (state, what, codec) => ({ state, what: what || '', kind: ext.toUpperCase() + (codec || ''), model: '' });
  // Only an error of the system means that the drive did not give the file. A
  // fault in the code here is no reason to leave a drive, nor to alarm; nor does it
  // say that the beginning was tested, as 'start' would.
  const failed = (e) => (e && e.syscall ? say('failed', e.code || 'EIO') : say('noend'));
  let f;
  try { f = new Reader(file); } catch (e) { return say('failed', (e && e.code) || 'EIO'); }
  try {
    const r = look(f, ext, say);
    try { r.model = modelOf(f, ext); } catch (e) { if (e && e.syscall) throw e; }
    return r;
  } catch (e) { return failed(e); } finally { f.close(); }
}

module.exports = { judge };

if (require.main === module && process.send) {
  const leave = () => process.exit(0);
  process.on('disconnect', leave);
  process.on('message', (m) => {
    if (!m || typeof m !== 'object') return;
    // Without a parent to hear the answer there is nothing left to do.
    try { process.send(Object.assign({ id: m.id }, judge(m.file)), (e) => { if (e) leave(); }); } catch (_) { leave(); }
  });
}
