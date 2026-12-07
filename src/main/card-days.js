// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The recording dates on a card, for the panel's Shooting Date choice. Read
// only: one walk of the card, nothing is ever written on it.
//
//   cardDays(cardPath, rolloverHour) -> { days: [{ day, files, bytes, mediaFiles }],
//                      nonMedia: { files, bytes }, total: { files, bytes },
//                      latestDay, oldestDay }
//                      Media files grouped by shooting day (days ascending);
//                      everything else is counted apart, since it is copied
//                      whatever days are picked. Small, for the panel's IPC.
//   cardFileList(cardPath, rolloverHour) -> [{ rel, size, mtimeSec, day, media }]
//                      Every file the copy would see, for main only (the
//                      already-offloaded check). day is '' for non-media.
//
// Known gaps of the listAllFiles walk, fine for counts but not for picking
// what to copy: it is synchronous (a card that stops answering blocks main),
// it drops symlinks the engine would copy, and it skips unreadable folders
// silently, so counts can be low on a failing card. The engine's own scan
// errors stay the authority for failures, and a day-selected copy must keep
// any file missing from this list (treat it as non-media, always copied).
'use strict';

const { listAllFiles } = require('./sentinel');
const { OS_LITTER_DIRS } = require('./copy-io');
const { dayOf, isMediaFile } = require('../shared/days');

// listAllFiles leaves out .DS_Store, ._* files, the root bookkeeping and most
// of the OS folders, but not .TemporaryItems or .DocumentRevisions-V100. The
// engine's scan skips those names at any depth (engine.js SKIP), so they are
// dropped here too: the counts must be what the copy will see.
const SKIP = new Set(['.DS_Store', ...OS_LITTER_DIRS]);
function seenByCopy(rel) {
  const parts = rel.split('/');
  if (parts.some(s => SKIP.has(s))) return false;
  return !parts[parts.length - 1].startsWith('._');
}

function cardFileList(cardPath, rolloverHour) {
  const out = [];
  for (const f of listAllFiles(String(cardPath || ''))) {
    if (!seenByCopy(f.p)) continue;
    const media = isMediaFile(f.p);
    out.push({ rel: f.p, size: f.s, mtimeSec: f.m, day: media ? dayOf(f.m * 1000, rolloverHour) : '', media });
  }
  return out;
}

function cardDays(cardPath, rolloverHour) {
  const byDay = new Map();
  const nonMedia = { files: 0, bytes: 0 };
  const total = { files: 0, bytes: 0 };
  for (const f of cardFileList(cardPath, rolloverHour)) {
    total.files++; total.bytes += f.size;
    // A media file with an unreadable date still has to be offered: it goes
    // with the non-media files, copied whatever the days picked.
    if (!f.media || !f.day) { nonMedia.files++; nonMedia.bytes += f.size; continue; }
    let d = byDay.get(f.day);
    if (!d) { d = { day: f.day, files: 0, bytes: 0, mediaFiles: 0 }; byDay.set(f.day, d); }
    d.files++; d.mediaFiles++; d.bytes += f.size;
  }
  const days = [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return {
    days, nonMedia, total,
    latestDay: days.length ? days[days.length - 1].day : '',
    oldestDay: days.length ? days[0].day : '',
  };
}

module.exports = { cardDays, cardFileList };
