// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// What the fork asks of the copy engine, kept out of engine.js so the upstream
// file only carries a few marked lines.
//
//   dayFilterOf(options) -> { days: Set('YYYY-MM-DD'), rollover } or null
//                     options.dayFilter = { days: [...], rolloverHour } from the
//                     panel. null when there is no filter (the full window).
//   creatorInfo(run) -> { comment, author: { name, role } } for writeAscMhl,
//                     or {} when the run was not started by the panel and left
//                     nothing on the card, so a normal ingest writes the
//                     manifest it always wrote. A day-filtered run without the
//                     panel's info gets { comment: 'PARTIAL: ...' } only.
//   emptyByDayReason(run) -> the error text when the dates left nothing to
//                     copy, or null.
//   keepOwnDays(run, DF, allFiles, allDirs, sourcePath)   a sound roll per
//                     date (dayFilter.nonMediaByDay, PLAN section 11): after
//                     the scan, the files that are not media and the folders
//                     that belong to other dates are taken out of the run
//   noteBrought(run)  async: the lists the card brings, into .offload.json
//                     (projects.js rememberBrought), before the first byte
//   partialNote(run) -> the OF-1 note of a roll that left media out
//   mediaCountRefusal(run, DF, scanErrors) -> the OF-E2 text when the card has
//                     fewer media files of a sound roll's date than the panel
//                     read, or null
'use strict';

const os = require('os');
const path = require('path');
const { app } = require('electron');
const { DEFAULTS } = require('./offload-prefs');
const { isMediaFile, folderDays, nonMediaDay, folderGoesWith } = require('../shared/days');

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ROLL_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

// The names the reports and the manifest print. "xxHash64BE" is how the
// industry (Silverstack, the classic MHL) names the xxh64 value ingesto writes.
const ALGO_LABEL = { xxh64: 'xxHash64BE', xxh128: 'xxHash128', xxh3: 'xxHash3', md5: 'MD5', sha1: 'SHA-1' };

function dayFilterOf(options) {
  const df = options && options.dayFilter;
  if (!df || !Array.isArray(df.days)) return null;
  // A filter without a valid hour gets the panel's default, not midnight: the
  // two must agree on which day a 01:30 clip belongs to. Valid is what the
  // prefs accept (0 to 11); null and '' are missing, not 0.
  const raw = df.rolloverHour;
  const h = raw == null || raw === '' || typeof raw === 'boolean' ? NaN : Number(raw);
  return {
    days: new Set(df.days.filter(d => typeof d === 'string' && DAY_RE.test(d))),
    rollover: Number.isInteger(h) && h >= 0 && h <= 11 ? h : DEFAULTS.rolloverHour,
    // A sound roll per date: the files that are not media go with the date
    // of their folder's media (days.js nonMediaDay). Off for a camera roll,
    // which takes every one of them (an exact card copy but for the media).
    nonMediaByDay: df.nonMediaByDay === true,
    // How many media files of the roll's date the panel's reading counted;
    // null when it did not say.
    mediaFiles: Number.isInteger(df.mediaFiles) && df.mediaFiles >= 0 ? df.mediaFiles : null,
  };
}

// run.mediaDays: every media file the scan saw, with its date, the ones the
// filter left out and the ones already offloaded included (they say which
// date a folder belongs to). Mutates allFiles and allDirs (const arrays of
// scanCard) and run.totalBytes; counts what it took out in run.otherDayFiles.
function keepOwnDays(run, DF, allFiles, allDirs, sourcePath) {
  const dirDays = folderDays(run.mediaDays || []);
  const keep = [];
  let out = 0;
  for (const f of allFiles) {
    const own = isMediaFile(f.rel) ? '' : nonMediaDay(f.rel, dirDays);
    if (own && !DF.days.has(own)) { out++; run.totalBytes -= f.size; continue; }
    keep.push(f);
  }
  allFiles.length = 0;
  for (const f of keep) allFiles.push(f);
  run.otherDayFiles = out;
  // A folder stays when it goes with these dates or holds a file the run
  // takes: the engine makes the tree first and writes the files into it.
  const needed = new Set();
  for (const f of keep) {
    const segs = String(f.rel).split('/');
    for (let i = 1; i < segs.length; i++) needed.add(segs.slice(0, i).join('/'));
  }
  const dirs = allDirs.filter(d => {
    const rel = path.relative(sourcePath, d).split(path.sep).join('/');
    return needed.has(rel) || folderGoesWith(rel, dirDays, DF.days);
  });
  allDirs.length = 0;
  for (const d of dirs) allDirs.push(d);
}

// A sound roll holds every media file of its date. The panel says how many
// there were when it read the card; fewer now means a file moved to another
// date (the Mac's time zone changed between two rolls, or before a Resume) and
// would end up in no roll at all, so nothing is written. More files than
// announced is fine: they are copied. With scan errors nothing changes: what
// can be read is copied and the run cannot come back as a success anyway.
function mediaCountRefusal(run, DF, scanErrors) {
  if (!DF || !DF.nonMediaByDay || DF.mediaFiles == null || DF.days.size !== 1 || !Array.isArray(run.mediaDays)) return null;
  if (scanErrors && scanErrors.length) return null;
  const day = [...DF.days][0];
  const now = run.mediaDays.filter(f => f.day === day).length;
  if (now >= DF.mediaFiles) return null;
  const files = (n) => n + ' media file' + (n === 1 ? '' : 's');
  return 'The card has ' + files(now) + ' of ' + day + ' now and had ' + DF.mediaFiles + ' when its dates were read. Nothing was written. Set up the card again.';
}

// A card that brings checksum lists of its own (a delivered roll): noted in the project on
// every drive of the run. Not on a retry, whose roll has its note. Never stops a run, but it
// is said: without the note the setup may take those lists for ours.
async function noteBrought(run) {
  if (run.options.fixedDestPath) return;
  const { rememberBrought } = require('./projects');
  const rels = run.allFiles.map(f => f.destRel), panel = !!run.options.offload;
  for (let i = 0; i < run.R.length; i++) {
    const r = run.R[i]; let errors;
    try { errors = await rememberBrought(r.destPath, rels, panel ? run.destinations[i].path : ''); } catch (e) { errors = [String((e && e.message) || e)]; }
    if (errors.length) (r.notes || (r.notes = [])).push({ code: 'OF-5',
      text: 'This card brought checksum lists of an earlier copy, and the project could not note them. Its files may later count as offloaded because of those lists.',
      detail: errors.join(' ') });
  }
}

// The rolls of one offload of a sound card split by date, from the panel:
// { rolls: [{ day, roll }], leftOnCard: [day] }, checked; null without one.
function splitOf(run) {
  const o = run && run.options && run.options.offload;
  const s = o && typeof o === 'object' ? o.split : null;
  if (!s || typeof s !== 'object' || !Array.isArray(s.rolls)) return null;
  const rolls = s.rolls.filter(x => x && typeof x.day === 'string' && DAY_RE.test(x.day) && typeof x.roll === 'string' && ROLL_RE.test(x.roll))
    .map(x => ({ day: x.day, roll: x.roll }));
  const left = (Array.isArray(s.leftOnCard) ? s.leftOnCard : []).filter(d => typeof d === 'string' && DAY_RE.test(d)).sort();
  return rolls.length ? { rolls, left } : null;
}
// "a, b and c"
function andList(xs) { return xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]; }
// A split roll's words: which date it holds, where the other dates of the
// card went, which stayed on the card. '' when the run is not a split.
function splitWords(run) {
  const sp = splitOf(run);
  const df = dayFilterOf(run && run.options);
  if (!sp || !df) return '';
  const others = sp.rolls.filter(x => !df.days.has(x.day));
  let t = 'this roll holds ' + andList([...df.days].sort());
  if (others.length) t += ', ' + andList(others.map((x, i) => x.day + (i === 0 ? ' goes to ' : ' to ') + x.roll)) + ' of the same offload';
  if (sp.left.length) t += ', ' + andList(sp.left) + ' stayed on the card';
  return t;
}

function partialNote(run) {
  const n = run.excludedByDay;
  const split = splitWords(run);
  if (split) {
    const sp = splitOf(run);
    return { code: 'OF-1', text: 'PARTIAL: ' + split.charAt(0).toUpperCase() + split.slice(1) + '.',
      detail: sp.left.length ? 'Do not format the card from this result.' : 'Format the card only when every roll of this offload is verified and none of them has damaged files.' };
  }
  return { code: 'OF-1',
    text: `PARTIAL: ${n} media file${n > 1 ? 's' : ''} left on the card by date selection.`,
    detail: 'Do not format the card from this result.' };
}

// The words for a run the dates left with nothing to copy, in place of
// upstream's "excluded by the file filter". null when the dates are not why.
function emptyByDayReason(run) {
  const n = run.excludedByDay || 0;
  if (!n) return null;
  const s = run.seenFiles || 0;
  return n >= s
    ? `none of the ${n} media file${n > 1 ? 's' : ''} on this card is from the selected dates, so nothing was copied`
    : `${n} of the ${s} files on this card are from other dates and the file filter excluded the rest, so nothing was copied`;
}

// One line of plain text: control characters are not allowed in XML 1.0 and
// would make the manifest unreadable.
function oneLine(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// The PARTIAL line goes into the manifest whenever media stayed on the card,
// with or without the panel's creator info.
function partialLine(run) {
  if (!(run && run.excludedByDay > 0)) return '';
  // A roll of a sound card split by date: where the rest of the card went.
  const split = splitWords(run);
  if (split) return 'PARTIAL: ' + split;
  const df = dayFilterOf(run.options);
  const days = df ? [...df.days].sort().join(', ') : '';
  return `PARTIAL: dates ${days}, ${run.excludedByDay} media file${run.excludedByDay > 1 ? 's' : ''} from other dates left on the card`;
}

function creatorInfo(run) {
  const o = run && run.options && run.options.offload;
  if (!o || typeof o !== 'object') {
    const partial = partialLine(run);
    return partial ? { comment: partial } : {};
  }
  let appVersion = oneLine(o.appVersion);
  if (!appVersion) { try { appVersion = oneLine(app.getVersion()); } catch (_) {} }
  let operator = oneLine(o.operator);
  if (!operator) { try { operator = oneLine(os.userInfo().username); } catch (_) {} }
  const role = oneLine(o.role);
  const src = run.source || {};
  const parts = [
    [oneLine(o.appName) || 'Offload', appVersion].filter(Boolean).join(' '),
    o.project && 'Project: ' + oneLine(o.project),
    o.day != null && o.day !== '' && 'Shooting Day: ' + oneLine(o.day),
    o.shootDate && 'Shooting Date: ' + oneLine(o.shootDate),
    o.roll && 'Roll: ' + oneLine(o.roll),
    o.camera && 'Camera: ' + oneLine(o.camera),
    operator && 'Operator: ' + operator + (role ? ' (' + role + ')' : ''),
    (src.name || src.path) && 'Card: ' + oneLine(src.name) + (src.path ? ' (' + oneLine(src.path) + ')' : ''),
    o.verifyLabel && 'Verification: ' + oneLine(o.verifyLabel),
    run.cksumAlgo && 'Algorithm: ' + (ALGO_LABEL[run.cksumAlgo] || run.cksumAlgo),
    o.autoStarted === true && 'Started automatically',
  ];
  // A roll that left media on the card says which dates it holds, in the
  // manifest itself, where it travels with the footage.
  parts.push(partialLine(run));
  const out = { comment: parts.filter(Boolean).join('; ') };
  if (operator) out.author = { name: operator, role };
  return out;
}

module.exports = { dayFilterOf, creatorInfo, emptyByDayReason, keepOwnDays, mediaCountRefusal, noteBrought, partialNote, splitOf, ALGO_LABEL };
