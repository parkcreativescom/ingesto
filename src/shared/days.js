// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Shooting-day arithmetic, shared by the engine (the day filter), main (the
// dates on a card) and the panel, so all three agree on which day a file
// belongs to.
//
//   dayOf(epochMs, rolloverHour) -> 'YYYY-MM-DD'   local time; a file made
//                      before rolloverHour belongs to the day before (a clip
//                      shot at 01:30 is part of the previous shooting day)
//   compactDay('YYYY-MM-DD') -> 'YYYYMMDD'
//   displayDay('YYYY-MM-DD') -> 'Sat 6 Dec 2026'
//   isMediaFile(name) -> true for picture, video and sound files
//   VIDEO_EXT          the clip extensions clips.js counts (one list, here)
//   MEDIA_EXT          what the day filter applies to, a camera's small copies of
//                      its clips (LRV, LRF) included; everything else on a card
//                      (XML, index files, BDMV) is copied whatever the date
//   AUDIO_EXT          the sound files among them (recorders, phones)
//   folderDays(entries) -> Map(folder rel -> Set of days)   entries:
//                      [{ rel, media, day }]; every folder ('' is the card's
//                      root) gets the recording dates of the media under it,
//                      its subfolders included
//   nonMediaDay(rel, dirDays) -> 'YYYY-MM-DD' | ''   for a sound roll per
//                      date (PLAN section 11): a file that is not media goes
//                      with the one date of the media in its folder (a take
//                      folder's sidecar); '' when that folder holds media of
//                      no date or of several, and the file then goes into
//                      every roll (root settings, a project file across days)
//   folderGoesWith(rel, dirDays, days) -> bool   a folder goes into a roll
//                      of `days` unless all the media under it is from other dates
(function (root) {
'use strict';

const VIDEO_EXT = new Set(['mxf', 'mp4', 'mov', 'braw', 'crm', 'mts', 'm2ts', 'avi', 'mkv', 'm4v', 'mpg', 'insv', '360']);
// Video that clips.js counts in its own way or not at all: lrv and lrf are a camera's small
// copies of its clips, and in VIDEO_EXT each would count as a clip.
const RAW_VIDEO_EXT = ['r3d', 'ari', 'arx', 'dng', 'nev', 'mdt', 'lrv', 'lrf', 'zraw'];
const STILL_EXT = ['jpg', 'jpeg', 'heic', 'heif', 'hif', 'arw', 'cr2', 'cr3', 'nef', 'raf', 'rw2', 'orf', 'dng',
  'nrw', 'crw', 'pef', 'srw', '3fr', 'fff', 'iiq', 'x3f', 'ori', 'rwl', 'gpr', 'mrw', 'erf', 'dcr', 'kdc', 'mef', 'mos', 'srf', 'sr2'];
// m4a and flac: phones and some recorders (bp 2026-12-24). w64 and rf64: long takes. A sound
// ending has to be in this list: recorder-detect.js takes any other media for picture or video.
const AUDIO_EXT = new Set(['wav', 'bwf', 'mp3', 'aif', 'aiff', 'm4a', 'flac', 'w64', 'rf64']);
const MEDIA_EXT = new Set([...VIDEO_EXT, ...RAW_VIDEO_EXT, ...STILL_EXT, ...AUDIO_EXT]);

const pad2 = n => String(n).padStart(2, '0');

function dayOf(epochMs, rolloverHour) {
  const h = Math.max(0, Math.min(23, Number(rolloverHour) || 0));
  // Local wall-clock arithmetic: a Date built from the local fields and moved
  // back h hours by its own setHours, so a DST change does not shift it by one.
  const d = new Date(Number(epochMs));
  if (isNaN(d.getTime())) return '';
  if (h) d.setHours(d.getHours() - h);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
function compactDay(day) {
  const m = DAY_RE.exec(String(day || ''));
  return m ? m[1] + m[2] + m[3] : '';
}
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function displayDay(day) {
  const m = DAY_RE.exec(String(day || ''));
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return WD[d.getDay()] + ' ' + d.getDate() + ' ' + MO[d.getMonth()] + ' ' + d.getFullYear();
}
function extOf(name) {
  const base = String(name || '').split(/[\\/]/).pop();
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}
function isMediaFile(name) { return MEDIA_EXT.has(extOf(name)); }

// The folder of a relative path ('a/b/c.wav' -> 'a/b', 'c.wav' -> '').
function parentOf(rel) {
  const s = String(rel || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const i = s.lastIndexOf('/');
  return i > 0 ? s.slice(0, i) : '';
}
function folderDays(entries) {
  const out = new Map();
  for (const f of entries || []) {
    if (!f || !f.media || !f.day) continue;
    let dir = parentOf(f.rel);
    for (;;) {
      let set = out.get(dir);
      if (!set) { set = new Set(); out.set(dir, set); }
      set.add(f.day);
      if (dir === '') break;
      dir = parentOf(dir);
    }
  }
  return out;
}
// The dates of the media under a folder: its own, or when it holds none, those of
// its nearest ancestor that does (an empty folder inside a take folder goes with
// that take). The card's root does not count as an ancestor: an empty folder
// beside the takes belongs to no date. undefined when there is none.
function datesFor(dirDays, dir) {
  if (!dirDays) return undefined;
  let d = String(dir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  for (;;) {
    const set = dirDays.get(d);
    if (set && set.size) return set;
    if (d === '') return undefined;
    d = parentOf(d);
    if (d === '') return undefined;
  }
}
function nonMediaDay(rel, dirDays) {
  const set = datesFor(dirDays, parentOf(rel));
  return set && set.size === 1 ? [...set][0] : '';
}
function folderGoesWith(rel, dirDays, days) {
  const set = datesFor(dirDays, rel);
  if (!set || !set.size) return true;
  for (const d of set) if (days.has(d)) return true;
  return false;
}

const api = { dayOf, compactDay, displayDay, isMediaFile, extOf, VIDEO_EXT, MEDIA_EXT, AUDIO_EXT,
  folderDays, nonMediaDay, folderGoesWith };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.OffloadShared = Object.assign(root.OffloadShared || {}, api);
})(typeof window !== 'undefined' ? window : this);
