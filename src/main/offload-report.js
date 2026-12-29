// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The reports of a roll offloaded from the panel, written into the day
// folder's Reports folder (<project>/<YYYYMMDD>_Day<NN>/Reports), never inside
// a roll: Netflix wants the roll folder to be an exact copy of the card.
//
//   rollReportHtml(d)  the roll report: production header, the roll, one line
//                      per destination, the verification and the manifest
//   rollCsv(d)         one line per file: path, size, date, hash, state on
//                      each destination, skipped
//   dayReportHtml(d)   every roll of the day from the history of this computer,
//                      totals per camera and per destination, copies per roll
//   manifestHashes(rollFolder) -> Map(rel -> { hash, algo, md5, size })   from the
//                      roll's newest ASC MHL generation
//   names(roll, when) / dayNames(dayFolder)
//   dayFolderOf(relFolder) -> '20261206_Day03' | ''
//
// Pure functions of their data: no Electron here (PDF printing lives in
// offload-finish.js), so scripts/test-reports.js runs them in plain Node.
'use strict';

const fs = require('fs');
const path = require('path');
const { driveName, samePath } = require('./main-drive');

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
function manifestHashes(rollFolder) {
  const out = new Map();
  const dir = path.join(rollFolder, 'ascmhl');
  let files;
  try { files = fs.readdirSync(dir).filter(n => /^\d{4}_.*\.mhl$/.test(n)).sort(); } catch (_) { return out; }
  if (!files.length) return out;
  let xml;
  try { const fp = path.join(dir, files[files.length - 1]); if (fs.statSync(fp).size > 256 * 1024 * 1024) return out; xml = fs.readFileSync(fp, 'utf8'); } catch (_) { return out; }
  const un = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const re = /<hash>\s*<path\b([^>]*)>([\s\S]*?)<\/path>([\s\S]*?)<\/hash>/g;
  let m;
  while ((m = re.exec(xml))) {
    const size = (/size="(\d+)"/.exec(m[1]) || [])[1];
    const by = {};
    for (const x of m[3].matchAll(/<(xxh64|xxh128|md5|xxh3)\b[^>]*>([^<]*)<\/\1>/g)) by[x[1]] = x[2].trim();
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
.verdict{font-family:var(--disp);font-size:var(--t4);line-height:1;letter-spacing:.02em;text-align:center;margin-top:var(--s1);padding:5pt var(--s2) 3pt;color:var(--blue);border:1pt solid var(--blue);}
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
// skippedCount, autoStarted, note, manifest, hashes (manifestHashes), csvName, fontUrl }
function rollReportHtml(d) {
  const R = d.results || [];
  const r0 = R[0] || {};
  const word = { verified: 'ok', copied: 'warn', failed: 'bad', cancelled: 'bad', refused: 'warn' }[d.verdict && d.verdict.kind] || '';
  const files = r0.totalFiles || 0, size = r0.totalBytes || 0;
  const secs = Math.max(0.001, ((d.endedAt || 0) - (d.startedAt || 0)) / 1000);
  const skippedN = Number.isFinite(d.skippedCount) ? d.skippedCount : (d.skipped || []).length;
  const destRows = R.map((r, i) => {
    const dest = (d.destinations || [])[i] || {};
    const state = destState(r, d, i);
    const sc = state === 'Verified' ? 'ok' : state.startsWith('Copied') ? 'warn' : 'bad';
    return `<tr><td>${h(dest.role || (i ? 'Backup' : 'Main'))}</td><td class="mono">${pathParts(r.destPath || dest.path)}</td><td class="${sc}">${h(state)}${r.errors ? ' (' + r.errors + ' errors)' : ''}</td></tr>`;
  }).join('');
  const fails = R.flatMap((r, i) => (r.errorList || []).map(e => ({ dest: ((d.destinations || [])[i] || {}).role || '', file: e.file || '', error: e.error || '' })));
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
      : ' Format the card only when every roll of this offload is verified.';
    notes.push(`<div class="note warn">${t}</div>`);
  } else if (d.partialDays && d.partialDays.length) notes.push(`<div class="note warn"><b>PARTIAL.</b> Only media recorded on ${h(d.partialDays.map(displayDate).join(', '))} was copied; media from other dates stayed on the card. Do not format the card from this result.</div>`);
  else if (d.partial) notes.push('<div class="note warn"><b>PARTIAL.</b> Media from dates that were not ticked stayed on the card. Do not format the card from this result.</div>');
  if (fails.length) notes.push(`<div class="note bad"><b>Do not format this card.</b> ${fails.length} file${fails.length === 1 ? '' : 's'} failed; listed below.</div>`);
  if (d.verdict && d.verdict.kind === 'verified' && R.length === 1 && destState(R[0], d, 0) === 'Verified') notes.push('<div class="note">One verified copy. Make a second copy before formatting the card; Netflix asks for three before a card is wiped.</div>');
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
<dt>Files</dt><dd>${files} files, ${h(bytes(size))}${Number.isFinite(r0.clips) && r0.clips != null ? ', ' + r0.clips + ' clips' : ''}${skippedN ? `; ${skippedN} already offloaded, not copied again` : ''}</dd>
<dt>Started</dt><dd>${h(stamp(d.startedAt))}${d.autoStarted ? ' (started automatically)' : ''}</dd>
<dt>Finished</dt><dd>${h(stamp(d.endedAt))}, ${h(dur((d.endedAt || 0) - (d.startedAt || 0)))}, ${h(bytes(size / secs))}/s on average</dd>
<dt>Verification</dt><dd>${h(d.verifyLabel)}</dd>
<dt>Checksum</dt><dd>${h(checksumText(d))}</dd>
<dt>Manifest</dt><dd>${d.manifest ? 'ASC MHL, ascmhl folder at the root of the roll' : 'None (not verified)'}</dd>
<dt>Operator</dt><dd>${h([d.operator, d.role].filter(Boolean).join(', '))}</dd>
${d.note ? `<dt>Note</dt><dd>${h(d.note)}</dd>` : ''}
</dl>
<h2>Destinations</h2>
<table><thead><tr><th>Role</th><th>Roll folder</th><th>Result</th></tr></thead><tbody>${destRows}</tbody></table>
${fails.length ? `<h2>Failures</h2><table><thead><tr><th>Destination</th><th>File</th><th>Error</th></tr></thead><tbody>${fails.slice(0, 200).map(f => `<tr><td>${h(f.dest)}</td><td class="mono">${h(f.file)}</td><td>${h(f.error)}</td></tr>`).join('')}</tbody></table>` : ''}
<h2>Files</h2>
<p>${files} files. The list with every file's size, date, checksum and state on each destination is in ${h(d.csvName || 'the CSV report')} beside this report.</p>
<footer>${h(HIDDEN_LINE)}<br>${h(d.appName || 'Offload')}, a fork of ingesto by Just Edit.</footer>`;
  return page(`${d.roll} ${d.project} report`, body, d.fontUrl);
}

// One line per file. Hashes from the roll's manifest on the main destination; the column
// MD5 is there only when the roll has one.
function csvCell(v) { const s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
// A file is 'verified' on a destination only when the run's mode read the
// copies back (d.verifies === true); otherwise 'copied'.
function rollCsv(d) {
  const R = d.results || [];
  const roles = (d.destinations || []).map((x, i) => x.role || (i ? 'Backup' : 'Main'));
  const hashes = d.hashes || new Map();
  const algoName = ALGO[d.algo] || d.algo || 'hash';
  const md5 = md5Count(hashes) > 0;
  const head = ['path', 'size', 'modified', algoName].concat(md5 ? ['MD5'] : []).concat(roles.map(r => r + ' state')).concat(['skipped']);
  const rows = [head.map(csvCell).join(',')];
  const failed = R.map(r => new Set((r.failedFiles || []).map(String)));
  const seen = new Set();
  const all = [];
  for (const r of R) for (const f of (r.fileList || [])) if (!seen.has(f.path)) { seen.add(f.path); all.push(f); }
  for (const r of R) for (const rel of (r.failedFiles || [])) if (!seen.has(rel)) { seen.add(rel); all.push({ path: rel, size: '', mtime: null }); }
  all.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const verified = d.verifies === true;
  const listed = R.map(r => new Set((r.fileList || []).map(x => x.path)));
  for (const f of all) {
    const hh = hashes.get(f.path);
    const mt = Number.isFinite(f.mtime) && f.mtime ? new Date(f.mtime * 1000).toISOString() : '';
    rows.push([f.path, f.size, mt, hh ? hh.hash : ''].concat(md5 ? [hh ? hh.md5 : ''] : []).concat(R.map((r, i) => failed[i].has(f.path) ? 'failed'
      : listed[i].has(f.path) ? (verified ? 'verified' : 'copied') : 'missing')).concat(['no']).map(csvCell).join(','));
  }
  // A skipped file: a path, or { path, size, mtime (seconds) } from the run's skip keys.
  for (const x of (d.skipped || [])) {
    const f = typeof x === 'string' ? { path: x, size: '', mtime: null } : x;
    const mt = Number.isFinite(f.mtime) && f.mtime ? new Date(f.mtime * 1000).toISOString() : '';
    rows.push([f.path, f.size, mt, ''].concat(md5 ? [''] : []).concat(R.map(() => 'already offloaded')).concat(['yes']).map(csvCell).join(','));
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
      split: o.split && Array.isArray(o.split.rolls) ? o.split : null };
  });
  const byCam = new Map(), byDest = new Map();
  for (const r of rolls) {
    const k = r.media === 'sound' ? 'Sound' : (r.camera || '-');
    const c = byCam.get(k) || { rolls: 0, files: 0, bytes: 0 }; c.rolls++; c.files += r.files; c.bytes += r.bytes; byCam.set(k, c);
    for (const x of r.results) { const t = byDest.get(x.name) || { rolls: 0, bytes: 0, failed: 0 }; t.rolls++; t.bytes += r.bytes; if (x.state !== 'Verified' && x.state !== 'Copied, not verified') t.failed++; byDest.set(x.name, t); }
  }
  const total = rolls.reduce((a, r) => ({ files: a.files + r.files, bytes: a.bytes + r.bytes }), { files: 0, bytes: 0 });
  const failures = rolls.filter(r => !r.ok);
  const body = `
<header><div><div class="prod">${h(d.project)}</div>
<div class="sub">Day report, Shooting Day ${h(d.dayNo)}, ${h(displayDate(d.shootDate))}</div></div>
<div class="big">${h(d.dayFolder.replace(/^\d{8}_/, ''))}</div></header>
${failures.length ? `<div class="note bad"><b>${failures.length} roll${failures.length === 1 ? '' : 's'} not verified:</b> ${h(failures.map(f => f.roll + ' (' + f.result + ')').join(', '))}. Do not format those cards.</div>` : ''}
<dl><dt>Rolls</dt><dd>${rolls.length}</dd><dt>Files</dt><dd>${total.files} files, ${h(bytes(total.bytes))}</dd></dl>
<h2>Rolls</h2>
<table><thead><tr><th>Roll</th><th>Camera</th><th class="n">Files</th><th class="n">Size</th><th>Destinations</th><th class="n">Copies</th><th>Time</th></tr></thead><tbody>
${rolls.map(r => `<tr><td><b>${h(r.roll)}</b>${rollMark(r)}</td><td>${h(r.media === 'sound' ? 'Sound' : r.camera)}</td><td class="n">${r.files}${r.clips != null && Number.isFinite(r.clips) ? ' (' + r.clips + ' clips)' : ''}</td><td class="n">${h(bytes(r.bytes))}</td>`
  + `<td>${r.results.map(x => `${h(x.name)}: <span class="${x.state === 'Verified' ? 'ok' : x.state.startsWith('Copied') ? 'warn' : 'bad'}">${h(x.state)}</span>`).join('<br>')}</td><td class="n">${r.copies}</td><td>${h(stamp(r.time).slice(11, 16))}</td></tr>`).join('')}
</tbody></table>
${rolls.filter(r => r.split).map(r => `<div class="note${r.split.leftOnCard.length ? ' warn' : ''}">${h(splitNote(r))}</div>`).join('')}
<h2>Per camera</h2>
<table><thead><tr><th>Camera</th><th class="n">Rolls</th><th class="n">Files</th><th class="n">Size</th></tr></thead><tbody>
${[...byCam].map(([k, c]) => `<tr><td>${h(k)}</td><td class="n">${c.rolls}</td><td class="n">${c.files}</td><td class="n">${h(bytes(c.bytes))}</td></tr>`).join('')}
</tbody></table>
<h2>Per destination</h2>
<table><thead><tr><th>Destination</th><th class="n">Rolls</th><th class="n">Size</th><th class="n">Failed</th></tr></thead><tbody>
${[...byDest].map(([k, t]) => `<tr><td>${h(k)}</td><td class="n">${t.rolls}</td><td class="n">${h(bytes(t.bytes))}</td><td class="n">${t.failed}</td></tr>`).join('')}
</tbody></table>
<footer>${h(HIDDEN_LINE)}<br>From the offload history of this computer. ${h(d.appName || 'Offload')} ${h(d.appVersion || '')}, a fork of ingesto by Just Edit. Updated ${h(stamp(d.now || Date.now()))}.</footer>`;
  return page(`${d.dayFolder} ${d.project} day report`, body, d.fontUrl);
}

// The marker next to a roll in the Day report. PARTIAL means media stayed on the
// card. A roll that is one date of a card split by recording date, with every
// other date in a roll of the same offload, is not that: it says so in a note.
function rollMark(r) {
  const whole = r.split && Array.isArray(r.split.leftOnCard) && r.split.leftOnCard.length === 0;
  return r.partial && !whole ? ' <span class="warn">PARTIAL</span>' : '';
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
    : ' Format the card only when every roll of this offload is verified.';
  return t;
}

module.exports = { rollReportHtml, rollCsv, dayReportHtml, manifestHashes, names, dayNames, dayFolderOf, ALGO, HIDDEN_LINE };
