// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The recording dates on a card, for the panel's Shooting Date choice. Read
// only: one walk of the card, nothing is ever written on it.
//
//   cardDays(cardPath, rolloverHour, fileList?, unread?) -> { days: [{ day, files, bytes, mediaFiles,
//                      side: { files, bytes } }], nonMedia: { files, bytes },
//                      shared: { files, bytes }, total: { files, bytes },
//                      latestDay, oldestDay, unread: { folders, files } }
//                      Media files grouped by shooting day (days ascending);
//                      everything else is counted apart, since it is copied
//                      whatever days are picked. Small, for the panel's IPC.
//                      For a sound card split into one roll per date (PLAN
//                      section 11) the files that are not media are also
//                      counted the way that split takes them: `side` with the
//                      one date of their folder, `shared` into every roll
//                      (days.js nonMediaDay). `unread` is what the walk could
//                      not read; a caller that hands in its own list hands in
//                      the counts of that walk too (without them it reads 0).
//   fileSample(file) -> Promise<string>   async, read only. 16 KB at one
//                      quarter, half and three quarters of the file (all of it
//                      under 48 KB), as a hash; an error code ('err:EIO') for
//                      a file that cannot be read, so the same bad file always
//                      gives the same answer. Two files of one name, size and
//                      date are told apart by this, not by those three.
//   cardPrint(cardPath, rolloverHour, fileList?) -> Promise<string>   a hash over every
//                      file's path, size and date and the samples of the eight
//                      largest media files: the card in the slot against the
//                      one a setup read (the 'card-days' IPC adds it as `print`).
//   cardFileList(cardPath, rolloverHour, unread?) -> [{ rel, size, mtimeSec, day, media }]
//                      Every file the copy would see, for main only (the
//                      already-offloaded check). day is '' for non-media. unread:
//                      an object { folders, files } that what could not be read
//                      is added to (sentinel.js listAllFiles).
//
// Known gaps of the listAllFiles walk, fine for counts but not for picking
// what to copy: it is synchronous (a card that stops answering blocks main),
// it drops symlinks the engine would copy, and it leaves out what it cannot
// read, so counts can be low on a failing card; `unread` says how much that
// was, and the panel says it. The engine's own scan
// errors stay the authority for failures, and a day-selected copy must keep
// any file missing from this list (treat it as non-media, always copied).
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { listAllFiles } = require('./sentinel');
const { OS_LITTER_DIRS } = require('./copy-io');
const { dayOf, isMediaFile, folderDays, nonMediaDay } = require('../shared/days');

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

function cardFileList(cardPath, rolloverHour, unread) {
  const out = [];
  for (const f of listAllFiles(String(cardPath || ''), undefined, unread)) {
    if (!seenByCopy(f.p)) continue;
    const media = isMediaFile(f.p);
    out.push({ rel: f.p, size: f.s, mtimeSec: f.m, day: media ? dayOf(f.m * 1000, rolloverHour) : '', media });
  }
  return out;
}

function cardDays(cardPath, rolloverHour, fileList, unread) {
  const byDay = new Map();
  const nonMedia = { files: 0, bytes: 0 };
  const shared = { files: 0, bytes: 0 };
  const total = { files: 0, bytes: 0 };
  const missed = unread || { folders: 0, files: 0 };
  const list = fileList || cardFileList(cardPath, rolloverHour, missed);
  const dirDays = folderDays(list);
  const dayEntry = (day) => {
    let d = byDay.get(day);
    if (!d) { d = { day, files: 0, bytes: 0, mediaFiles: 0, side: { files: 0, bytes: 0 } }; byDay.set(day, d); }
    return d;
  };
  for (const f of list) {
    total.files++; total.bytes += f.size;
    // A media file with an unreadable date still has to be offered: it goes
    // with the non-media files, copied whatever the days picked.
    if (!f.media || !f.day) {
      nonMedia.files++; nonMedia.bytes += f.size;
      const own = nonMediaDay(f.rel, dirDays);
      if (own) { const s = dayEntry(own).side; s.files++; s.bytes += f.size; }
      else { shared.files++; shared.bytes += f.size; }
      continue;
    }
    const d = dayEntry(f.day);
    d.files++; d.mediaFiles++; d.bytes += f.size;
  }
  const days = [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return {
    days, nonMedia, shared, total,
    latestDay: days.length ? days[days.length - 1].day : '',
    oldestDay: days.length ? days[0].day : '',
    unread: missed,
  };
}

// ── Telling two files of one name apart (PLAN section 11, review C1) ────────
// Two Rode transmitters write 00001_Wireless PRO.WAV with the same size and
// the same end second, so path, size and date are not enough to say a file is
// the one already offloaded: the bytes have to be looked at.
const SAMPLE_BYTES = 16 * 1024;
async function fileSample(file) {
  let fh = null;
  try {
    fh = await fs.promises.open(file, 'r');
    const size = (await fh.stat()).size;
    const h = crypto.createHash('sha1');
    h.update(String(size) + ':');
    if (size < 3 * SAMPLE_BYTES) {
      const b = Buffer.alloc(size);
      const r = await fh.read(b, 0, size, 0);
      h.update(b.subarray(0, r.bytesRead));
    } else {
      for (const q of [1, 2, 3]) {
        const at = Math.min(Math.floor(size * q / 4), size - SAMPLE_BYTES);
        const b = Buffer.alloc(SAMPLE_BYTES);
        const r = await fh.read(b, 0, SAMPLE_BYTES, at);
        h.update(b.subarray(0, r.bytesRead));
      }
    }
    return h.digest('hex');
  } catch (e) { return 'err:' + ((e && e.code) || 'unknown'); }
  finally { if (fh) { try { await fh.close(); } catch (_) {} } }
}
async function cardPrint(cardPath, rolloverHour, fileList) {
  // A card that is gone or cannot be listed has no print at all, which the
  // panel reads as "cannot be read", not as another card.
  try { fs.readdirSync(String(cardPath)); } catch (_) { return ''; }
  const list = (fileList || cardFileList(cardPath, rolloverHour)).slice().sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const h = crypto.createHash('sha1');
  for (const f of list) h.update(f.rel + '|' + f.size + '|' + f.mtimeSec + '\n');
  const big = list.filter(f => f.media).sort((a, b) => b.size - a.size || (a.rel < b.rel ? -1 : 1)).slice(0, 8);
  for (const f of big) h.update(f.rel + '=' + await fileSample(path.join(String(cardPath), f.rel)) + '\n');
  return h.digest('hex');
}

module.exports = { cardDays, cardFileList, fileSample, cardPrint, SAMPLE_BYTES };
