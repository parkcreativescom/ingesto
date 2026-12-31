// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The reports of a roll offloaded from the panel, written into the day
// folder's Reports folder (<project>/<YYYYMMDD>_Day<NN>/Reports), never inside
// a roll: Netflix wants the roll folder to be an exact copy of the card.
//
//   rollReportHtml(d)  the roll report: production header, the roll, one line
//                      per destination, the verification and the manifest
//   rollCsv(d)         one line per file: path, size, date, hash, state on
//                      each destination, skipped, what the damage check said
//   dayReportHtml(d)   every roll of the day from the history of this computer,
//                      totals per camera and per destination, copies per roll
//   manifestHashes(rollFolder) -> Map(rel -> { hash, algo, md5, size })   from the
//                      roll's newest ASC MHL generation
//   damageOf(damage) -> the answer of the damage check (media-check.js) with every
//                      field there, null without one; it never throws
//   filesDamaged(n), damagedLead(dmg, copies, verified, line), newRollLine(roll, copies, verified)   words shared with offload-finish.js
//   listsMissing(results), listsMissingIn(parts), nolistLead(copies, missing), NOLIST
//                      the words for an ASC MHL or a list the engine could not write
//   names(roll, when) / dayNames(dayFolder)
//   dayFolderOf(relFolder) -> '20261206_Day03' | ''
//
// Pure functions of their data: no Electron here (PDF printing lives in
// offload-finish.js), so scripts/test-reports.js runs them in plain Node.
'use strict';

const fs = require('fs');
const path = require('path');
const { driveName, samePath } = require('./main-drive');
const { nfc, xmlBlocks } = require('./util');
const { isMediaFile, extOf, AUDIO_EXT } = require('../shared/days');

const ALGO = { xxh64: 'xxHash64BE', xxh128: 'xxHash128', md5: 'MD5' };
const HIDDEN_LINE = 'Hidden files (.DS_Store, ._*) were skipped. Do not open the roll folders in the Finder before upload: it recreates them.';

function h(x) { return String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function bytes(n) {
  const v = Number(n) || 0;
  if (v >= 1e12) return (v / 1e12).toFixed(2) + ' TB';
  if (v >= 1e9) return (v / 1e9).toFixed(2) + ' GB';
  if (v >= 1e6) return (v / 1e6).toFixed(1) + ' MB';
  if (v >= 1e3) return Math.round(v / 1e3) + ' KB';
  return v + ' B';
}
const p2 = n => String(n).padStart(2, '0');
function stamp(ms) { const d = new Date(ms); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()); }
function fileStamp(ms) { const d = new Date(ms); return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '_' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds()); }
function dur(ms) {
  const s = Math.round((Number(ms) || 0) / 1000);
  if (s < 60) return s + ' s';
  const m = Math.floor(s / 60);
  return m < 60 ? m + ' min ' + p2(s % 60) + ' s' : Math.floor(m / 60) + ' h ' + p2(m % 60) + ' min';
}
function displayDate(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || '')) || /^(\d{4})(\d{2})(\d{2})$/.exec(String(day || ''));
  if (!m) return String(day || '');
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()] + ' ' + d.getDate() + ' '
    + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][d.getMonth()] + ' ' + d.getFullYear();
}

function dayFolderOf(relFolder) {
  const first = String(relFolder || '').split('/')[0];
  return /^\d{8}_Day\d{2,3}$/i.test(first) ? first : '';
}
function names(roll, when) { const s = fileStamp(when); return { html: `${roll}_${s}.html`, pdf: `${roll}_${s}.pdf`, csv: `${roll}_${s}.csv` }; }
function dayNames(dayFolder) { return { html: `${dayFolder}_report.html`, pdf: `${dayFolder}_report.pdf` }; }

// The newest generation of the roll's ASC MHL history: rel -> { hash, algo, md5, size }.
// A file can have two hashes there, MD5 in front of xxHash64 (the schema's order), so they
// are read by name: hash is the one the copies were compared with, md5 the one written
// beside it ('' when there is none).
const COMPARED = ['xxh64', 'xxh128', 'xxh3', 'md5'];
const manifestNames = (files) => files.filter(n => /^\d{4}_.*\.mhl$/.test(n)).sort();   // the newest last
function manifestHashes(rollFolder) {
  const out = new Map();
  const dir = path.join(rollFolder, 'ascmhl');
  let files;
  try { files = manifestNames(fs.readdirSync(dir)); } catch (_) { return out; }
  if (!files.length) return out;
  let xml;
  try { const fp = path.join(dir, files[files.length - 1]); if (fs.statSync(fp).size > 256 * 1024 * 1024) return out; xml = fs.readFileSync(fp, 'utf8'); } catch (_) { return out; }
  const un = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  for (const b of xmlBlocks(xml, 'hash')) {
    const m = /^\s*<path\b([^<>]*)>([^<]*)<\/path>([\s\S]*)$/.exec(b.body);
    if (!m) continue;
    const size = (/size="(\d+)"/.exec(m[1]) || [])[1];
    const by = {};
    for (const x of m[3].matchAll(/<(xxh64|xxh128|md5|xxh3)\b[^<>]*>([^<]*)<\/\1>/g)) by[x[1]] = x[2].trim();
    const algo = COMPARED.find(k => by[k]);
    if (algo) out.set(un(m[2].trim()), { hash: by[algo], algo, md5: algo === 'md5' ? '' : by.md5 || '', size: size ? Number(size) : null });
  }
  return out;
}

// The files that have an MD5 beside the hash they were compared with.
function md5Count(hashes) { let n = 0; for (const x of (hashes || new Map()).values()) if (x.md5) n++; return n; }
// The row Checksum. A file whose MD5 could not be made is counted, never hidden.
function checksumText(d) {
  const name = ALGO[d.algo] || d.algo || '-', n = md5Count(d.hashes), all = n ? d.hashes.size : 0;
  return !n ? name : name + ' and MD5' + (n < all ? ' (MD5 for ' + n + ' of ' + all + ' files)' : '');
}

// ── The damage check: files that are broken on the card itself ─────────────
// What main holds of a roll's check, with every field in its place whatever came in: a
// check that broke off may have left half an answer, and it never stops a report.
//   own    damaged on the card and copied by this roll
//   known  damaged ones an earlier roll copied: passed over by this one ("Copy only what is
//          new", or their date), or copied again without an answer of the check
//   copies only the copy is damaged, the card has the file whole
//   other  the card gave other data when it was read again: no damaged file, a failed one
//   n      own and known: what the title, the history and the eject count
function damageOf(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const seen = new Set();
  const list = (v) => (Array.isArray(v) ? v : []).filter(f => f && typeof f === 'object' && typeof f.path === 'string' && f.path && !seen.has(f.path) && seen.add(f.path));
  const paths = (v) => (Array.isArray(v) ? v : []).filter(p => typeof p === 'string' && p);
  const num = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  const counts = (o) => Object.entries(o && typeof o === 'object' ? o : {}).map(([k, v]) => [k, num(v)]).filter(e => e[1]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const again = new Set(paths(x.readAgain)), all = list(x.damaged);
  for (const f of all) if (f.card === 'other') again.add(f.path);
  const mine = all.filter(f => !again.has(f.path)), own = mine.filter(f => f.card !== 'whole'), known = list(x.known);
  return { off: x.off === true, failed: x.failed === true, skipped: x.skipped === true && x.left !== 0, files: num(x.files), left: num(x.left),
    whole: counts(x.whole), start: counts(x.start), noend: counts(x.noend), unknown: counts(x.unknown), unknownFiles: paths(x.unknownFiles),
    sameContent: (Array.isArray(x.sameContent) ? x.sameContent : []).filter(p => paths(p).length === 2), models: paths(x.models),
    notChecked: Array.isArray(x.notChecked) ? new Set(paths(x.notChecked)) : null,
    own, known, copies: mine.filter(f => f.card === 'whole'), other: again, n: own.length + known.length };
}
const NO_FORMAT = 'Do not format this card.';
const filesN = (n) => n + (n === 1 ? ' file' : ' files');
function filesDamaged(n) { return filesN(n) + ' damaged'; }
// The lead of a roll with damaged files. Those known from an earlier roll are mostly not in
// these copies, so the new roll has a sentence of its own (line: newRollLine).
function damagedLead(dmg, copies, verified, line) {
  const c = copies === 1 ? '1 copy' : copies + ' copies';
  if (dmg.own.length) return NO_FORMAT + ' ' + c + (verified ? ' verified, with the same damage.' : ' made, not verified.');
  return NO_FORMAT + ' ' + knownLine(dmg.known.length) + line;
}
// The new roll, after damaged files that only earlier ones copied; roll '': several rolls.
// copies 0: it copied nothing, so nothing is said. The panel says the same words
// (popover/logic.js; compared in scripts/test-damage-return.js).
function newRollLine(roll, copies, verified) {
  return !copies ? '' : ' ' + (roll || 'New rolls') + ': ' + (copies === 1 ? '1 copy' : copies + ' copies') + (roll ? '' : ' of each') + (verified ? ' verified.' : ' made, not verified.');
}
function knownLine(n) { return filesN(n) + ' offloaded earlier ' + (n === 1 ? 'is' : 'are') + ' damaged and may still be recovered from it.'; }

// ── A list the engine could not write ──────────────────────────────────────
// The copies were read back and match, the ASC MHL or another list of a destination is not
// there (`sidecarFailed` of its result): the roll stays Verified, its look is yellow. The
// sentence names what is missing and where, '' when nothing is. The panel says the same
// words before main has answered (popover/logic.js; scripts/test-older-nolist.js compares).
const LIST_NAMES = [['ASC MHL manifest', 'ASC MHL'], ['MHL manifest', 'MHL'], ['checksum list', 'checksum list']];
const NOLIST = 'Verified, no checksum file';
function listsMissing(results) {
  const by = new Map();
  (Array.isArray(results) ? results : []).forEach((r, i) => {
    const f = [...new Set(r && Array.isArray(r.sidecarFailed) ? r.sidecarFailed : [])];
    if (!f.length) return;
    const names = LIST_NAMES.filter(x => f.includes(x[0])).map(x => x[1]).concat(f.filter(k => !LIST_NAMES.some(x => x[0] === k)));
    const what = 'The checksum file' + (names.length > 1 ? 's (' + names.slice(0, -1).join(', ') + ' and ' : ' (') + names[names.length - 1] + ') could not be written on ';
    by.set(what, (by.get(what) || []).concat(i ? 'Backup' : 'Main'));
  });
  return [...by].map(([what, on]) => what + on.join(' and ') + '.').join(' ');
}
// Of several rolls. parts: [{ roll, text: listsMissing() }]; the same sentence is said once.
function listsMissingIn(parts) {
  const by = new Map();
  for (const p of parts) if (p.text) by.set(p.text, (by.get(p.text) || []).concat(p.roll));
  return [...by].map(([t, rolls]) => rolls.join(', ') + ': ' + t);
}
function lacksAscMhl(r) { return !!r && Array.isArray(r.sidecarFailed) && r.sidecarFailed.includes('ASC MHL manifest'); }
function nolistLead(copies, missing) { return (copies === 1 ? 'The copy matches' : 'The copies match') + ' the card. ' + missing; }

const WRONG = { empty: 'empty file', beginning: 'the beginning is missing', end: 'the end is missing', open: 'recording not finished', 'empty-sound': 'empty recording' };
function wrongShort(f) { return Object.prototype.hasOwnProperty.call(WRONG, f.what) ? WRONG[f.what] : 'damaged'; }
function whatIsWrong(f) {
  if (f.card === 'whole') return 'the copy on ' + (f.copy === 'Backup' ? 'Backup' : 'Main') + ' is damaged, the file on the card is not. Offload the card again.';
  return wrongShort(f) + (typeof f.roll === 'string' && f.roll ? ' (offloaded as ' + f.roll + ')' : '')
    + (f.what === 'open' || f.what === 'empty-sound' ? '. The ' + (AUDIO_EXT.has(extOf(f.path)) ? 'recorder' : 'camera') + ' may repair it.' : '');
}
const baseName = (p) => String(p).split('/').pop();
// The name of a file in a line; two named files with the same name in two folders keep
// their folders, as in the panel (popover/logic.js shortNames).
function shortNames(paths) {
  const n = {};
  for (const p of new Set(paths)) n['/' + baseName(p)] = (n['/' + baseName(p)] || 0) + 1;
  return (p) => (n['/' + baseName(p)] > 1 ? String(p) : baseName(p));
}
// "3 MOV files in H.265" of the kind "MOV in H.265".
function kindFiles(kind, n) { const i = kind.indexOf(' in '), k = i < 0 ? kind : kind.slice(0, i); return n + ' ' + k + (n === 1 ? ' file' : ' files') + (i < 0 ? '' : kind.slice(i)); }
// "an MTS file", "a WAV file": by the name of the first letter. FLAC is said as a word.
const anOrA = (kind) => (/^[AEFHILMNORSX]/.test(kind) && kind !== 'FLAC' ? 'an ' : 'a ');
const HIDDEN_DAMAGE = 'The check looks for files that are empty, cut short or never finished. Missing pieces inside a file are not found.';
// The row "Damage check": one line per kind of file, then what the check cannot see.
function damageLines(dmg, skippedN) {
  if (dmg.off) return ['off in Settings'];
  const out = [], one = (n, a, b) => (n === 1 ? a : b);
  const name = shortNames(dmg.own.concat(dmg.known, dmg.copies).map(f => f.path).concat([...dmg.other], dmg.unknownFiles, ...dmg.sameContent));
  if (dmg.skipped && !dmg.failed) out.push('The damage check was skipped.');
  else if (dmg.failed || dmg.left) {
    const total = Math.max(dmg.files, dmg.left);
    out.push('The damage check did not finish' + (dmg.left ? ': ' + dmg.left + ' of ' + filesN(total) + one(dmg.left, ' was', ' were') + ' not checked.' : '.'));
  }
  const strange = new Map();
  for (const p of dmg.unknownFiles) { const k = extOf(p).toUpperCase(); strange.set(k, (strange.get(k) || []).concat(p)); }
  for (const [k, n] of dmg.unknown) if (!strange.has(k)) out.push(kindFiles(k, n) + one(n, ' does', ' do') + ' not begin like ' + one(n, anOrA(k) + k + ' file. Look at it', k + ' files. Look at them') + ' before you format.');
  for (const [k, ps] of strange) {
    out.push(name(ps[0]) + (ps.length === 1 ? ' does not begin like ' + anOrA(k) + k + ' file. Look at it before you format.'
      : ' and ' + (ps.length - 1) + ' more do not begin like ' + k + ' files. Look at them before you format.'));
  }
  for (const [a, b] of dmg.sameContent) out.push(name(a) + ' and ' + name(b) + ' hold the same content. Look at both.');
  for (const [k, n] of dmg.whole) out.push(kindFiles(k, n) + ': only checked for empty or cut short.');
  for (const [k, n] of dmg.noend) out.push(kindFiles(k, n) + one(n, ' does not say where it ends, so it was', ' do not say where they end, so they were') + ' only checked for empty.');
  for (const [k, n] of dmg.start) out.push('This app cannot check ' + k + ' files for damage (' + filesN(n) + ').');
  if (skippedN) out.push(filesN(skippedN) + one(skippedN, ' was', ' were') + ' already offloaded: not copied again, not checked for damage.');
  return out.concat(HIDDEN_DAMAGE);
}
const S1M2_MANUAL = 'https://eww.pavc.panasonic.co.jp/dscoi/DC-S1M2/html/DC-S1M2_DVQP3227_eng/0128.html';
const TABLE_MAX = 200;
function damagedSection(dmg, csvName) {
  const rows = dmg.own.concat(dmg.known, dmg.copies);
  if (!rows.length) return '';
  const under = [];
  if (rows.length > TABLE_MAX) under.push(`${rows.length - TABLE_MAX} more in ${csvName || 'the CSV report'}.`);
  if (dmg.own.some(f => f.card === 'gone')) under.push('The card is not in, so it was not read again.');
  if (dmg.own.some(f => f.card === 'skipped' || f.card === 'unread')) under.push('The card was not read again.');
  const lumix = dmg.own.concat(dmg.known).some(f => extOf(f.path) === 'mdt') || dmg.models.some(m => m.trim() === 'DC-S1M2');
  return `<h2>Damaged files</h2>
<table class="files"><thead><tr><th>File</th><th>What is wrong</th></tr></thead><tbody>${rows.slice(0, TABLE_MAX).map(f => `<tr><td class="mono">${pathParts(f.path)}</td><td>${h(whatIsWrong(f))}</td></tr>`).join('')}</tbody></table>
${under.map(t => `<p class="under">${h(t)}</p>`).join('')}
${dmg.n ? `<h2>What to do with this card</h2>
<ol><li>Do not format it and do not record on it.</li>
<li>Look at the damaged files from the copy in an editing program, or use RAW Processing in the camera; playback shows only the preview. If a file is whole after all, this check was wrong about it.</li>
<li>Read the card with another reader: tick its date and leave "Copy only what is new" off, or the damaged files are passed over. If they stay damaged, run recovery software on the card, not on the copies.</li>
<li>Only after that, for a recording that was not finished: put the card back in the camera or recorder that made it. Many can repair it, and they write to the card. Then offload the card again with "Copy only what is new".${lumix ? ` On a LUMIX S1 II: Playback, Video Repair, for MDT of MOV and Apple ProRes (<a href="${S1M2_MANUAL}">manual</a>).` : ''}</li>
<li>If the camera wrote to two cards, look for the same files on the other one.</li></ol>` : ''}`;
}
// Which files the check looks at: photos, clips and sound, without the small pictures
// a camera keeps beside its clips.
function isJudged(rel) { return isMediaFile(rel) && !/(^|\/)THMBNL\//i.test(rel); }
// path -> the last column of the CSV. Never "ok". The answer counts its files per kind, so
// a kind of which some files were not checked is "not checked" as a whole, unless the
// answer names those files (notChecked). Paths are compared in one form (nfc): a card can
// hand out an accented name in two parts.
function damageColumn(dmg, results) {
  const wrong = new Map(), other = new Set(dmg ? [...dmg.other].map(nfc) : []);
  for (const r of results) for (const p of (r.unstableFiles || [])) other.add(nfc(p));
  // Not read a second time: that is no other data, and what the check found counts first.
  const unread = new Set(results.flatMap(r => r.errorList || []).filter(e => e && e.reread === 'failed').map(e => nfc(e.file)));
  for (const f of (dmg ? dmg.own.concat(dmg.known, dmg.copies) : [])) wrong.set(nfc(f.path), 'damaged' + (WRONG[f.what] ? ': ' + wrongShort(f) : ''));
  const ends = (l) => new Set(l.map(e => e[0].split(' in ')[0]));
  const whole = ends(dmg ? dmg.whole : []), not = ends(dmg ? dmg.start.concat(dmg.noend, dmg.unknown) : []);
  const left = dmg && dmg.notChecked ? new Set([...dmg.notChecked].map(nfc)) : null;
  const partly = (rel) => { const k = extOf(rel).toUpperCase(); return whole.has(k) && (left ? !left.has(nfc(rel)) : !dmg.left && !not.has(k)); };
  return { other, of: (rel, copied) => (other.has(nfc(rel)) && !unread.has(nfc(rel)) ? 'the card gave other data' : wrong.get(nfc(rel))
    || (unread.has(nfc(rel)) ? 'the card could not read it a second time' : '')
    || (!isJudged(rel) ? '' : copied && dmg && !dmg.off && partly(rel) ? 'only partly checked' : 'not checked')) };
}

// ── Shared page frame: print first (A4, 1 inch margins), readable on screen ──
// The light colors of the Park Creatives design system: off-white paper, a sand
// block for the header, park-blue type, Bebas Neue (from the app) for the report's own words and
// roll names, Helvetica Neue for everything else, square corners. A project keeps
// the letters it has on disk: Bebas Neue has no lowercase. One type scale, one
// spacing scale. State fills carry dark text and always the word itself.
function page(title, body, fontUrl) {
  const font = fontUrl ? `@font-face{font-family:'Bebas Neue';src:url('${fontUrl}') format('truetype');font-weight:400;}` : '';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src file: data:; img-src data:">
<title>${h(title)}</title><style>${font}
:root{--blue:#1F3F66;--sand:#E4D9C6;--tint:#F2ECE2;--ink:#1E2329;--ink2:#4E5F73;--night:#14181D;
--paper:#FBFAF7;--ok:#1B6B45;--ok-f:#8FD6A8;--bad:#B3321D;--warn:#7A5C0E;--bad-f:#E5533D;--warn-f:#E3B23C;
--disp:'Bebas Neue','Oswald',Impact,'Arial Narrow',sans-serif;--text:'Helvetica Neue',Arial,system-ui,sans-serif;--mono:ui-monospace,Menlo,monospace;
--t1:9pt;--t2:10pt;--t3:12pt;--t4:16pt;--t5:44pt;--s1:4pt;--s2:8pt;--s3:12pt;--s4:18pt;}
@page{size:A4;margin:1in;background:#FBFAF7;}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:var(--text);font-size:var(--t2);line-height:1.45;color:var(--ink);background:var(--paper);-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.sheet{max-width:7.27in;margin:0 auto;}
@media screen{body{background:var(--sand);}.sheet{background:var(--paper);padding:1in;margin:24px auto;}}
header{display:flex;justify-content:space-between;align-items:flex-end;gap:var(--s4);padding:var(--s4);background:var(--sand);color:var(--blue);}
.prod{font-weight:700;font-size:var(--t4);line-height:1.2;overflow-wrap:anywhere;}
.sub{color:var(--ink2);margin-top:var(--s1);}
.big{font-family:var(--disp);font-size:var(--t5);line-height:1;margin-bottom:-4pt;text-align:right;white-space:nowrap;}
.verdict{font-family:var(--disp);font-size:var(--t4);line-height:1;letter-spacing:.02em;text-align:center;white-space:nowrap;margin-top:var(--s1);padding:5pt var(--s2) 3pt;color:var(--blue);border:1pt solid var(--blue);}
.ok{color:var(--ok);}.bad{color:var(--bad);}.warn{color:var(--warn);}
td .ok,td .bad,td .warn,td.ok,td.bad,td.warn{font-weight:700;}
.verdict.ok,.verdict.warn,.verdict.bad{border-color:transparent;}.verdict.ok{background:var(--ok-f);color:var(--night);}.verdict.bad{background:var(--bad-f);color:var(--night);}.verdict.warn{background:var(--warn-f);color:var(--night);}
/* What is not a filled block keeps the left edge of the text in one. */
.sheet>dl,.sheet>h2,.sheet>table,.sheet>p,.sheet>footer{margin-left:var(--s4);margin-right:var(--s4);}
h2{font-family:var(--disp);font-weight:400;font-size:var(--t4);line-height:1.1;letter-spacing:.02em;color:var(--blue);margin-top:var(--s4);margin-bottom:var(--s2);break-after:avoid;}
dl{display:grid;grid-template-columns:1.5in 1fr;gap:var(--s1) var(--s3);margin-top:var(--s3);}
dt{color:var(--ink2);}
dd{overflow-wrap:anywhere;font-variant-numeric:tabular-nums;}
table{width:calc(100% - 2 * var(--s4));border-collapse:collapse;font-size:var(--t1);}
th{text-align:left;font-family:var(--disp);font-weight:400;font-size:var(--t3);line-height:1.1;letter-spacing:.04em;color:var(--blue);border-bottom:1.5pt solid var(--blue);padding:var(--s1) var(--s2) 2pt 0;}
td{border-bottom:.75pt solid var(--sand);padding:var(--s1) var(--s2) var(--s1) 0;vertical-align:top;}
th:last-child,td:last-child{padding-right:0;}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;}
.mono{font-family:var(--mono);font-size:var(--t1);overflow-wrap:anywhere;}
.mono .part{display:inline-block;max-width:100%;vertical-align:top;}
.mark{white-space:nowrap;}
.sum{break-inside:avoid;}
.lines div+div{margin-top:var(--s1);}
.files td:first-child{width:52%;}
.under{margin-top:var(--s2);color:var(--ink2);}
ol{margin:0 var(--s4);padding-left:var(--s4);}li{margin-bottom:var(--s2);padding-left:var(--s1);break-inside:avoid;}
a{color:var(--blue);}
.note{margin-top:var(--s3);padding:var(--s3) var(--s4);background:var(--tint);color:var(--ink);break-inside:avoid;}
.note.bad{background:var(--bad-f);color:var(--night);}
.note.warn{background:var(--warn-f);color:var(--night);}
footer{margin-top:var(--s4);padding-top:var(--s2);border-top:.75pt solid var(--sand);color:var(--ink2);font-size:var(--t1);}
tr{break-inside:avoid;}
</style></head><body><div class="sheet">${body}</div></body></html>`;
}

// A path that breaks between its folders and never inside a name, unless one is longer than
// the line (as addPath in the panel): a roll name cut in two ("A0" and "03") reads as another one.
function pathParts(p) { return (String(p || '').match(/[^/]*\/|[^/]+$/g) || []).map(x => `<span class="part">${h(x)}</span>`).join(''); }

// The failed files, one row for each with every destination it failed on: [{ dest, file,
// errors, folder }]. Where the drives say different things, each reason names its drive.
function failedRows(list) {
  const by = new Map(), and = (l) => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);
  for (const e of list) { if (!by.has(e.file)) by.set(e.file, []); by.get(e.file).push(e); }
  return [...by].map(([file, es]) => {
    const dests = [...new Set(es.map(e => e.dest).filter(Boolean))], why = new Map();
    for (const e of es) why.set(e.error, (why.get(e.error) || new Set()).add(e.dest));
    const errors = [...why].map(([t, on]) => ([...why.values()].every(s => s.size === dests.length) || !dests.length ? t : and([...on].filter(Boolean)) + ': ' + t));
    return { dest: and(dests), file, errors, folder: es.some(e => e.folder) };
  });
}

// What one destination ended as. 'Verified' needs the run's own word that it
// read the copies back, never the verdict alone.
function destState(r, d, i) {
  const given = Array.isArray(d.states) ? d.states[i] : null;
  if (typeof given === 'string' && given) return given;
  if (!r || r.refused) return 'Not started';
  if (r.canceled) return 'Stopped';
  if (r.success && !(r.errors > 0)) return d.verifies === true ? 'Verified' : 'Copied, not verified';
  return 'Failed';
}
// d: { project, roll, camera, cameraLetter, media, operator, role, shootDate,
// dayNo, verifyLabel, algo, appName, appVersion, startedAt, endedAt, source:
// { name, path, bytes }, results, destinations: [{ role, name, path }],
// states (one per result, offload-finish's destStateOf: 'Verified' only
// after a read-back), verifies (the run's mode reads the copies back),
// verdict: { kind, title, lead }, partial, partialDays, split ({ rolls: [{ day,
// roll }], leftOnCard: [day] } for a sound card split by date), skipped,
// skippedCount, damage (main's answer of the damage check, or null), autoStarted, note,
// manifest, hashes (manifestHashes), csvName, fontUrl }
function rollReportHtml(d) {
  const R = d.results || [];
  const r0 = R[0] || {};
  const word = { verified: 'ok', nolist: 'warn', damaged: 'warn', copied: 'warn', failed: 'bad', cancelled: 'bad', refused: 'warn' }[d.verdict && d.verdict.kind] || '';
  const files = Math.max(0, ...R.map(r => (r && r.totalFiles) || 0));
  // A stopped roll: how many of the card's files each drive has. The smallest number counts.
  const stopped = R.some(r => r && r.canceled), kept = (r) => (r && r.onDrive) || { files: (r && r.copiedFiles) || 0, bytes: (r && r.copiedBytes) || 0 }, has = (r) => kept(r).files;
  const least = R.reduce((a, r) => (has(r) < has(a) ? r : a), r0);
  const size = !stopped ? r0.totalBytes || 0 : has(least) ? kept(least).bytes : 0;
  // Not said of a stopped roll: its size can be of two runs, the time is of the last.
  const secs = Math.max(0.001, ((d.endedAt || 0) - (d.startedAt || 0)) / 1000);
  const skippedN = Number.isFinite(d.skippedCount) ? d.skippedCount : (d.skipped || []).length;
  const destRows = R.map((r, i) => {
    const dest = (d.destinations || [])[i] || {};
    const state = destState(r, d, i);
    const sc = state === 'Verified' ? 'ok' : state.startsWith('Copied') ? 'warn' : 'bad';
    return `<tr><td>${h(dest.role || (i ? 'Backup' : 'Main'))}</td><td class="mono">${pathParts(r.destPath || dest.path)}</td><td class="${sc}">${h(state)}${stopped && !r.refused ? ', ' + has(r) + ' of ' + files + ' files' : ''}${r.errors ? ' (' + r.errors + ' errors)' : ''}</td></tr>`;
  }).join('');
  // A plain warning (the card came from memory, a cache that could not be cleared) is no
  // failed file, and a file that failed on both drives is one. A list that could not be
  // written is none either: the footage is there, and a note of its own says what is missing.
  const told = R.flatMap((r, i) => (r.errorList || []).map(e => ({ dest: ((d.destinations || [])[i] || {}).role || '', file: e.file || '', error: e.error || '', folder: e.folder === true, warning: e.phase === 'warning' || e.phase === 'sidecar' })));
  const fails = failedRows(told.filter(e => !e.warning)), warnings = told.filter(e => e.warning).map(e => ({ dest: e.dest, file: e.file, errors: [e.error] })), failedN = fails.length;
  // A refused folder is one entry, however many files it holds: they were never counted.
  const withFolder = fails.some(f => f.folder), failedWord = withFolder ? (failedN === 1 ? 'entry' : 'entries') : failedN === 1 ? 'file' : 'files';
  const errorTable = (title, list) => (list.length ? `<h2>${title}</h2><table><thead><tr><th>Destination</th><th>File</th><th>Error</th></tr></thead><tbody>${list.slice(0, TABLE_MAX).map(f => `<tr><td>${h(f.dest)}</td><td class="mono">${h(f.file)}</td><td>${f.errors.map(h).join('<br>')}</td></tr>`).join('')}</tbody></table>${list.length > TABLE_MAX ? `<p class="under">${list.length - TABLE_MAX} more ${list.length - TABLE_MAX === 1 ? 'is' : 'are'} not listed here.</p>` : ''}` : '');
  const dmg = damageOf(d.damage), checkLines = dmg ? damageLines(dmg, skippedN) : [];
  const notes = [];
  // A roll of a sound card split by recording date (PLAN section 11): which
  // date it holds and where the card's other dates are.
  const sp = d.split && Array.isArray(d.split.rolls) ? d.split : { rolls: [] };
  const others = sp.rolls.filter(x => x.roll !== d.roll);
  const left = Array.isArray(sp.leftOnCard) ? sp.leftOnCard : [];
  // Media stayed on the card: the verdict does not get the look of a card that is safe to format.
  const cls = word === 'ok' && (left.length || (!others.length && (d.partial || (d.partialDays || []).length))) ? 'warn' : word;
  if (others.length || left.length) {
    const mine = sp.rolls.find(x => x.roll === d.roll);
    let t = `<b>PARTIAL.</b> This roll holds the media recorded on ${h(displayDate(mine ? mine.day : d.shootDate))}.`;
    if (others.length) t += ` The card's other dates go to ${h(others.map(x => x.roll + ' (' + displayDate(x.day) + ')').join(', '))} of the same offload.`;
    t += left.length ? ` Media from ${h(left.map(displayDate).join(', '))} stayed on the card. Do not format the card from this result.`
      : ' Format the card only when every roll of this offload is verified and none of them has damaged files.';
    notes.push(`<div class="note warn">${t}</div>`);
  } else if (d.partialDays && d.partialDays.length) notes.push(`<div class="note warn"><b>PARTIAL.</b> Only media recorded on ${h(d.partialDays.map(displayDate).join(', '))} was copied; media from other dates stayed on the card. Do not format the card from this result.</div>`);
  else if (d.partial) notes.push('<div class="note warn"><b>PARTIAL.</b> Media from dates that were not ticked stayed on the card. Do not format the card from this result.</div>');
  if (stopped) notes.push(`<div class="note bad"><b>${NO_FORMAT}</b> The roll is incomplete.</div>`);
  if (fails.length) notes.push(`<div class="note bad"><b>Do not format this card.</b> ${failedN} ${failedWord} failed; listed below.${withFolder ? ' A folder counts as one.' : ''}</div>`);
  if (dmg && dmg.n) {
    // What the copies are is said only when all of them are there.
    const states = R.map((r, i) => destState(r, d, i)), all = (s) => states.length > 0 && states.every(x => x === s);
    const made = states.length > 0 && states.every(x => x === 'Verified' || x === 'Copied, not verified'), several = R.length !== 1;
    const t = !dmg.own.length ? knownLine(dmg.n)
      : `${filesN(dmg.n)} ${dmg.n === 1 ? 'is' : 'are'} damaged on it; listed below.`
        + (all('Verified') ? (several ? ' The copies match the card, so they have the same damage.' : ' The copy matches the card, so it has the same damage.')
          : made ? ` ${R.length} ${several ? 'copies' : 'copy'} made, not verified.` : '');
    // First of all, but under the files that failed.
    notes[fails.length ? 'push' : 'unshift'](`<div class="note warn"><b>${NO_FORMAT}</b> ${h(t)}</div>`);
  }
  const missing = listsMissing(R);
  if (missing) notes.push(`<div class="note warn">${d.verdict && d.verdict.kind === 'nolist' ? `<b>${NOLIST}.</b> ${h(nolistLead(R.length, missing))}` : h(missing)}</div>`);
  // What the engine noted beside the copy, such as a damaged ASC MHL index on the card. Not
  // OF-1: that is the PARTIAL above.
  for (const t of new Set(R.flatMap(r => r.notes || []).filter(n => n && n.text && n.code !== 'OF-1').map(n => [n.text, n.detail].filter(Boolean).join(' ')))) notes.push(`<div class="note">${h(t)}</div>`);
  if (d.verdict && (d.verdict.kind === 'verified' || d.verdict.kind === 'nolist') && R.length === 1 && destState(R[0], d, 0) === 'Verified') notes.push('<div class="note">One verified copy. Make a second copy before formatting the card; Netflix asks for three before a card is wiped.</div>');
  // An ascmhl folder can be there without a manifest of this roll in it.
  const noAsc = R.map((r, i) => (lacksAscMhl(r) ? (i ? 'Backup' : 'Main') : '')).filter(Boolean);
  const manifest = noAsc.length && noAsc.length === R.length ? 'None, the ASC MHL could not be written'
    : d.manifest ? 'ASC MHL, ascmhl folder at the root of the roll' + (noAsc.length ? ', not on ' + noAsc.join(' and ') : '') : 'None (not verified)';
  const body = `
<header><div><div class="prod">${h(d.project)}</div>
<div class="sub">Shooting Day ${h(d.dayNo)}, ${h(displayDate(d.shootDate))}</div>
<div class="sub">${h(d.appName || 'Offload')} ${h(d.appVersion || '')}, report written ${h(stamp(d.endedAt))}</div></div>
<div><div class="big">${h(d.roll)}</div><div class="verdict ${cls}">${h(d.verdict ? d.verdict.title : '')}</div></div></header>
${notes.join('\n')}
<dl>
<dt>Roll</dt><dd>${h(d.roll)}${d.media === 'sound' ? ' (sound)' : ''}</dd>
<dt>Camera</dt><dd>${h([d.cameraLetter, d.camera].filter(Boolean).join(', ') || '-')}</dd>
<dt>Card</dt><dd>${h(d.source && d.source.name)} <span class="mono">${h(d.source && d.source.path)}</span></dd>
<dt>Files</dt><dd>${stopped ? has(least) + ' of ' : ''}${files} files, ${h(bytes(size))}${!stopped && Number.isFinite(r0.clips) && r0.clips != null ? ', ' + r0.clips + ' clips' : ''}${skippedN ? `; ${skippedN} already offloaded, not copied again` : ''}</dd>
<dt>Started</dt><dd>${h(stamp(d.startedAt))}${d.autoStarted ? ' (started automatically)' : ''}</dd>
<dt>Finished</dt><dd>${h(stamp(d.endedAt))}, ${h(dur((d.endedAt || 0) - (d.startedAt || 0)))}${stopped ? '' : `, ${h(bytes(size / secs))}/s on average`}</dd>
<dt>Verification</dt><dd>${h(d.verifyLabel)}</dd>
<dt>Checksum</dt><dd>${h(checksumText(d))}</dd>
${checkLines.length > 1 || (dmg && (dmg.off || dmg.files)) ? `<dt>Damage check</dt><dd class="lines">${checkLines.map(t => `<div>${h(t)}</div>`).join('')}</dd>` : ''}
<dt>Manifest</dt><dd>${manifest}</dd>
<dt>Operator</dt><dd>${h([d.operator, d.role].filter(Boolean).join(', '))}</dd>
${d.note ? `<dt>Note</dt><dd>${h(d.note)}</dd>` : ''}
</dl>
<h2>Destinations</h2>
<table><thead><tr><th>Role</th><th>Roll folder</th><th>Result</th></tr></thead><tbody>${destRows}</tbody></table>
${errorTable('Failures', fails)}
${errorTable('Warnings', warnings)}
${dmg ? damagedSection(dmg, d.csvName) : ''}
<h2>Files</h2>
<p>${stopped ? `${has(least)} of ${files} files were copied${R.length > 1 ? ' to every drive' : ''} before the stop.` : `${files} files. The list with every file's size, date, checksum and state on each destination is in ${h(d.csvName || 'the CSV report')} beside this report.`}</p>
<footer>${h(HIDDEN_LINE)}<br>${h(d.appName || 'Offload')}, a fork of ingesto by Just Edit.</footer>`;
  return page(`${d.roll} ${d.project} report`, body, d.fontUrl);
}

// One line per file. Hashes from the roll's manifest on the main destination; the column
// MD5 is there only when the roll has one.
function csvCell(v) { const s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
// A file is 'verified' on a destination only when the run's mode read the
// copies back (d.verifies === true); otherwise 'copied'. The last column is there when the
// roll has an answer of the damage check, or a file the card gave other data for.
//
// A copied file whose second read went wrong is in no file list and no failed file: the
// engine names it in unstableFiles, or, once the card has gone silent, only in errorList
// with the phase 'source'. It is 'copied' on a destination that names it itself, and
// nowhere else. One file, one line, however its accents are written (nfc).
//
// An entry the engine refused (notTaken) is in none of those lists either. It has its line,
// 'not copied' on every destination: who checks the delivery by this list alone has to see
// that something stayed on the card.
function rollCsv(d) {
  const R = d.results || [];
  const roles = (d.destinations || []).map((x, i) => x.role || (i ? 'Backup' : 'Main'));
  const hashes = d.hashes || new Map();
  const algoName = ALGO[d.algo] || d.algo || 'hash';
  const md5 = md5Count(hashes) > 0;
  const head = ['path', 'size', 'modified', algoName].concat(md5 ? ['MD5'] : []).concat(roles.map(r => r + ' state')).concat(['skipped']);
  const dmg = damageOf(d.damage), col = damageColumn(dmg, R), has = !!dmg || col.other.size > 0;
  if (has) head.push('damage check');
  const last = (rel, copied) => (has ? [col.of(rel, copied)] : []);
  const rows = [head.map(csvCell).join(',')];
  const setOf = (paths) => new Set(paths.map(nfc));
  const failed = R.map(r => setOf(r.failedFiles || []));
  const listed = R.map(r => setOf((r.fileList || []).map(f => f.path)));
  const unproven = R.map(r => (r.unstableFiles || []).concat((r.errorList || []).filter(e => e && e.phase === 'source' && e.file).map(e => e.file)).map(String));
  const named = unproven.map(setOf);
  const seen = new Set();
  const all = [];
  const add = (f) => { const k = nfc(f.path); if (!seen.has(k)) { seen.add(k); all.push(f); } };
  for (const r of R) for (const f of (r.fileList || [])) add(f);
  for (const r of R) for (const rel of (r.failedFiles || [])) add({ path: rel, size: '', mtime: null });
  for (const rel of unproven.flat().concat(dmg ? [...dmg.other] : [])) add({ path: rel, size: (hashes.get(nfc(rel)) || {}).size, mtime: null });
  for (const r of R) for (const e of (r.errorList || [])) if (e && e.notTaken && e.file) add({ path: String(e.file), size: '', mtime: null, left: true });
  all.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const verified = d.verifies === true;
  for (const f of all) {
    const k = nfc(f.path), hh = hashes.get(k);
    const mt = Number.isFinite(f.mtime) && f.mtime ? new Date(f.mtime * 1000).toISOString() : '';
    rows.push([f.path, f.size, mt, hh ? hh.hash : ''].concat(md5 ? [hh ? hh.md5 : ''] : []).concat(R.map((r, i) => f.left ? 'not copied' : failed[i].has(k) ? 'failed'
      : named[i].has(k) ? 'copied' : listed[i].has(k) ? (verified ? 'verified' : 'copied') : 'missing')).concat(['no'], last(f.path, listed.concat(named).some(l => l.has(k)))).map(csvCell).join(','));
  }
  // A skipped file: a path, or { path, size, mtime (seconds) } from the run's skip keys.
  for (const x of (d.skipped || [])) {
    const f = typeof x === 'string' ? { path: x, size: '', mtime: null } : x;
    if (seen.has(nfc(f.path))) continue;   // copied by this roll after all: it has its line
    const mt = Number.isFinite(f.mtime) && f.mtime ? new Date(f.mtime * 1000).toISOString() : '';
    rows.push([f.path, f.size, mt, ''].concat(md5 ? [''] : []).concat(R.map(() => 'already offloaded')).concat(['yes'], last(f.path, false)).map(csvCell).join(','));
  }
  return rows.join('\n') + '\n';
}

// The project folder a roll's main copy went to, '' when it has none there. The entry
// lists the folders that were written to, Main first, so with no main copy the first is
// the backup: its name says so (popover/logic.js startPayload).
function mainFolder(e, results) {
  if (typeof e.mainPath === 'string') return e.mainPath;
  const x = (e.dests || [])[0], r = results[0];
  if (!x || typeof x.path !== 'string' || !r || r.name !== 'Main' || r.state === 'Not started' || / \(Backup\)$/.test(x.name || '')) return '';
  return x.path;
}
// d: { project, dayFolder, shootDate, dayNo, entries (history entries whose
// rec.offload is this day of this project), appName, appVersion, now, fontUrl }
function dayReportHtml(d) {
  const ents = (d.entries || []).slice().sort((a, b) => a.ts - b.ts);
  // Main copies in more than one folder (the second choice for the main drive was used
  // for a part of the day): "Main" alone would hide where a roll is.
  const resultsOf = (e) => (e.rec.offload && e.rec.offload.destResults) || e.destResults || [];
  const mains = ents.map(e => mainFolder(e, resultsOf(e)));
  const several = mains.some(p => p && !samePath(p, mains.find(Boolean)));
  const rolls = ents.map((e, i) => {
    const o = e.rec.offload || {};
    // A full window ingest has no rec.offload: offload-finish gives it
    // e.destResults, worked out from its record and its destinations.
    const results = resultsOf(e).map(x => (several && x.name === 'Main' && mains[i] ? Object.assign({}, x, { name: 'Main (' + driveName(mains[i]) + ')' }) : x));
    const copies = results.filter(x => x.state === 'Verified').length;
    return { roll: o.roll || e.rec.n, camera: [o.cameraLetter, e.rec.cam].filter(Boolean).join(', '), files: e.rec.files || 0, bytes: e.rec.bytes || 0,
      clips: e.rec.clips, results, copies, ok: e.rec.rclass === 'r-ok', result: e.rec.result, time: e.ts, partial: !!o.partial, media: o.media,
      damaged: Number.isInteger(o.damaged) && o.damaged > 0 ? o.damaged : 0, missing: typeof o.listsMissing === 'string' ? o.listsMissing : '',
      split: o.split && Array.isArray(o.split.rolls) ? o.split : null };
  });
  const byCam = new Map(), byDest = new Map();
  for (const r of rolls) {
    const k = r.media === 'sound' ? 'Sound' : (r.camera || '-');
    const c = byCam.get(k) || { rolls: 0, files: 0, bytes: 0 }; c.rolls++; c.files += r.files; c.bytes += r.bytes; byCam.set(k, c);
    for (const x of r.results) { const t = byDest.get(x.name) || { rolls: 0, bytes: 0, failed: 0 }; t.rolls++; t.bytes += r.bytes; if (x.state !== 'Verified' && x.state !== 'Copied, not verified') t.failed++; byDest.set(x.name, t); }
  }
  const total = rolls.reduce((a, r) => ({ files: a.files + r.files, bytes: a.bytes + r.bytes }), { files: 0, bytes: 0 });
  const failures = rolls.filter(r => !r.ok), hurt = rolls.filter(r => r.damaged);
  const body = `
<header><div><div class="prod">${h(d.project)}</div>
<div class="sub">Day report, Shooting Day ${h(d.dayNo)}, ${h(displayDate(d.shootDate))}</div></div>
<div class="big">${h(d.dayFolder.replace(/^\d{8}_/, ''))}</div></header>
${failures.length ? `<div class="note bad"><b>${failures.length} roll${failures.length === 1 ? '' : 's'} not verified:</b> ${h(failures.map(f => f.roll + ' (' + f.result + ')').join(', '))}. Do not format those cards.</div>` : ''}
${hurt.length ? `<div class="note warn"><b>${hurt.length} roll${hurt.length === 1 ? '' : 's'} with damaged files:</b> ${h(hurt.map(r => r.roll + ' (' + filesN(r.damaged) + ')').join(', '))}. Do not format ${hurt.length === 1 ? 'that card' : 'those cards'}.</div>` : ''}
${listsMissingIn(rolls.map(r => ({ roll: r.roll, text: r.missing }))).map(t => `<div class="note warn">${h(t)}</div>`).join('')}
<dl><dt>Rolls</dt><dd>${rolls.length}</dd><dt>Files</dt><dd>${total.files} files, ${h(bytes(total.bytes))}</dd></dl>
<h2>Rolls</h2>
<table><thead><tr><th>Roll</th><th>Camera</th><th class="n">Files</th><th class="n">Size</th><th>Destinations</th><th class="n">Copies</th><th>Time</th></tr></thead><tbody>
${rolls.map(r => `<tr><td><b>${h(r.roll)}</b>${rollMark(r)}</td><td>${h(r.media === 'sound' ? 'Sound' : r.camera)}</td><td class="n">${r.files}${r.clips != null && Number.isFinite(r.clips) ? ' (' + r.clips + ' clips)' : ''}</td><td class="n">${h(bytes(r.bytes))}</td>`
  + `<td>${r.results.map(x => `${h(x.name)}: <span class="${x.state === 'Verified' ? 'ok' : x.state.startsWith('Copied') ? 'warn' : 'bad'}">${h(x.state)}</span>`).join('<br>')}</td><td class="n">${r.copies}</td><td>${h(stamp(r.time).slice(11, 16))}</td></tr>`).join('')}
</tbody></table>
${rolls.filter(r => r.split).map(r => `<div class="note${r.split.leftOnCard.length ? ' warn' : ''}">${h(splitNote(r))}</div>`).join('')}
<h2>Per camera</h2>
<table class="sum"><thead><tr><th>Camera</th><th class="n">Rolls</th><th class="n">Files</th><th class="n">Size</th></tr></thead><tbody>
${[...byCam].map(([k, c]) => `<tr><td>${h(k)}</td><td class="n">${c.rolls}</td><td class="n">${c.files}</td><td class="n">${h(bytes(c.bytes))}</td></tr>`).join('')}
</tbody></table>
<h2>Per destination</h2>
<table class="sum"><thead><tr><th>Destination</th><th class="n">Rolls</th><th class="n">Size</th><th class="n">Failed</th></tr></thead><tbody>
${[...byDest].map(([k, t]) => `<tr><td>${h(k)}</td><td class="n">${t.rolls}</td><td class="n">${h(bytes(t.bytes))}</td><td class="n">${t.failed}</td></tr>`).join('')}
</tbody></table>
<footer>${h(HIDDEN_LINE)}<br>From the offload history of this computer. ${h(d.appName || 'Offload')} ${h(d.appVersion || '')}, a fork of ingesto by Just Edit. Updated ${h(stamp(d.now || Date.now()))}.</footer>`;
  return page(`${d.dayFolder} ${d.project} day report`, body, d.fontUrl);
}

// The markers next to a roll in the Day report. PARTIAL means media stayed on the
// card. A roll that is one date of a card split by recording date, with every
// other date in a roll of the same offload, is not that: it says so in a note.
function rollMark(r) {
  const whole = r.split && Array.isArray(r.split.leftOnCard) && r.split.leftOnCard.length === 0;
  return (r.damaged ? `<div class="mark"><span class="warn">${h(filesDamaged(r.damaged).toUpperCase())}</span></div>` : '') + (r.partial && !whole ? ' <span class="warn">PARTIAL</span>' : '');
}
// What is true of a roll of a sound card split by recording date at any time
// (the Day report is written when the roll ends and not again): which kind of
// roll it is, where the card's other dates go, and when to format. The words of
// the roll report, with the dates. It does not say that the other rolls exist:
// they may be stopped or never started.
function splitNote(r) {
  const sp = r.split, others = sp.rolls.filter(x => x.roll !== r.roll);
  const list = (xs) => xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];
  let t = r.roll + ' holds one recording date of a sound card.';
  if (others.length) t += ' The card\'s other dates go to ' + list(others.map(x => x.roll + ' (' + displayDate(x.day) + ')')) + ' of the same offload.';
  t += sp.leftOnCard.length ? ' Media from ' + list(sp.leftOnCard.map(displayDate)) + ' stayed on the card. Do not format the card from this result.'
    : ' Format the card only when every roll of this offload is verified and none of them has damaged files.';
  return t;
}

module.exports = { listsMissing, listsMissingIn, nolistLead, lacksAscMhl, NOLIST, damageOf, filesDamaged, damagedLead, newRollLine, knownLine, rollReportHtml, rollCsv, dayReportHtml, manifestHashes, manifestNames, names, dayNames, dayFolderOf, ALGO, HIDDEN_LINE };
