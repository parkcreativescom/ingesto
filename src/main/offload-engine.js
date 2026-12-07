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
'use strict';

const os = require('os');
const { app } = require('electron');
const { DEFAULTS } = require('./offload-prefs');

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
    days: new Set(df.days.filter(d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))),
    rollover: Number.isInteger(h) && h >= 0 && h <= 11 ? h : DEFAULTS.rolloverHour,
  };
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

module.exports = { dayFilterOf, creatorInfo, emptyByDayReason, ALGO_LABEL };
