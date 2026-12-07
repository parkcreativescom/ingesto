// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Project naming rules shared by main (projects.js) and the panel, so the name
// the panel shows while typing is the folder main creates.
//
//   cleanProjectName(name) -> 'Night_Market' ('' when nothing usable is left)
//   defaultProjectName(date) -> 'YYYY-MM-DD_CLIENT_PROJECT' (bp 2026-12-07); date: a Date or 'YYYY-MM-DD'
//   rollFromVolumeName(label) -> { letter, n, reel } | null   a card whose name
//                         already is a roll (A003, ARRI A003R2VJ, RED A001_C001,
//                         Venice A001C001)
//   nextDayNumber(days, date) -> { n, conflict }   days: { 'YYYY-MM-DD': n }
//   firstFreeLetter(byLetter, cameras) -> 'B'
(function (root) {
'use strict';

const FN = (typeof module !== 'undefined' && module.exports) ? require('./folder-names') : root.IngestoShared;

// Netflix's legal characters: letters, digits, underscore, hyphen; no spaces.
function cleanProjectName(name) {
  const folded = FN.asciiFold(String(name == null ? '' : name)).replace(/[^A-Za-z0-9_\- ]/g, '');
  const out = FN.cleanSegment(folded.trim()).replace(/ +/g, '_').replace(/^[_-]+|[_-]+$/g, '');
  return out && FN.isSafeFolderName(out) ? out : '';
}

function defaultProjectName(date) {
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) return date + '_CLIENT_PROJECT';
  const d = date instanceof Date ? date : new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_CLIENT_PROJECT';
}

const ROLL_NAMES = [
  /^([A-Z])(\d{3})$/,                 // A003
  /^([A-Z])(\d{3})R\d[A-Z0-9]{2}$/,   // ARRI A003R2VJ
  /^([A-Z])(\d{3})_C\d{3}/,           // RED A001_C001
  /^([A-Z])(\d{3})C\d{3}/,            // Sony Venice A001C001
];
function rollFromVolumeName(label) {
  const s = String(label || '').trim();
  for (const re of ROLL_NAMES) {
    const m = re.exec(s);
    if (m) { const n = parseInt(m[2], 10); if (n > 0) return { letter: m[1], n, reel: s }; }
  }
  return null;
}

// The Shooting Day for a date. Same date already in the project: its number.
// A new date: one past the highest number used by an EARLIER date (1 when
// there is none), which is also the slot between two days when the date falls
// between them. When that number already belongs to a later date (no gap was
// left), it is still proposed but flagged as a conflict: the panel says so and
// the operator picks.
function nextDayNumber(days, date) {
  const d = (days && typeof days === 'object') ? days : {};
  if (Object.prototype.hasOwnProperty.call(d, date)) return { n: d[date], conflict: false };
  let maxEarlier = 0;
  for (const [k, n] of Object.entries(d)) if (k < date && n > maxEarlier) maxEarlier = n;
  const n = maxEarlier + 1;
  const conflict = Object.entries(d).some(([k, m]) => m === n && k !== date);
  return { n, conflict };
}

function firstFreeLetter(byLetter, cameras) {
  const used = new Set([...Object.keys(byLetter || {}), ...Object.values(cameras || {})]);
  for (let c = 65; c <= 90; c++) {
    const L = String.fromCharCode(c);
    if (L !== 'S' && !used.has(L)) return L;   // S is sound
  }
  return 'A';
}

const api = { cleanProjectName, defaultProjectName, rollFromVolumeName, nextDayNumber, firstFreeLetter };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.OffloadShared = Object.assign(root.OffloadShared || {}, api);
})(typeof window !== 'undefined' ? window : this);
