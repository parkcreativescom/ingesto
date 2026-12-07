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
//   MEDIA_EXT          what the day filter applies to; everything else on a
//                      card (XML, index files, BDMV) is copied whatever the date
(function (root) {
'use strict';

const VIDEO_EXT = new Set(['mxf', 'mp4', 'mov', 'braw', 'crm', 'mts', 'm2ts', 'avi', 'mkv', 'm4v', 'mpg', 'insv', '360']);
const RAW_VIDEO_EXT = ['r3d', 'ari', 'arx', 'dng'];
const STILL_EXT = ['jpg', 'jpeg', 'heic', 'hif', 'arw', 'cr2', 'cr3', 'nef', 'raf', 'rw2', 'orf', 'dng'];
const AUDIO_EXT = ['wav', 'bwf', 'mp3', 'aif', 'aiff'];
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

const api = { dayOf, compactDay, displayDay, isMediaFile, extOf, VIDEO_EXT, MEDIA_EXT };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.OffloadShared = Object.assign(root.OffloadShared || {}, api);
})(typeof window !== 'undefined' ? window : this);
