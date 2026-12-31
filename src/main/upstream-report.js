// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// upstream's ingest report, written for a roll offloaded from the panel. The
// full window keeps its history of a drive in INGESTO_report.html at the root
// of each destination (here the project folder) and in the history file of
// this computer. Both are written with upstream's OWN code: the report
// builders of src/renderer/scripts are loaded here, by function name, in a vm
// context with the few globals they use (the technique upstream's tests use),
// so the record and the page are exactly what the full window would write and
// read back. Nothing of the window is changed.
//
//   buildRecords(results, ctx) -> { newRecs, RP }   one record per card, upstream's shape
//   writeProjectReport(destPath, newRecs) -> { ok, path, error }
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const { writeFileAtomic } = require('./manifests');
const { safeRename } = require('./source-lock');

const SCRIPTS = path.join(__dirname, '..', 'renderer', 'scripts');
const REPORT_MAX_BYTES = 64 * 1024 * 1024;
const REPORT_JSON_MAX_BYTES = 256 * 1024 * 1024;

// A top-level `function name(...) {...}` out of a script's text.
function fnSource(src, name) {
  const m = new RegExp('(^|\\n)(async )?function ' + name + '\\(').exec(src);
  if (!m) throw new Error('upstream report: function ' + name + ' not found');
  let i = src.indexOf('{', m.index + m[0].length), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(m.index + m[1].length, i + 1); }
  }
  throw new Error('upstream report: unbalanced ' + name);
}
function constSource(src, name) {
  const m = new RegExp('^const ' + name + ' = .*;$', 'm').exec(src);
  if (!m) throw new Error('upstream report: const ' + name + ' not found');
  return m[0];
}
const read = (f) => fs.readFileSync(path.join(SCRIPTS, f), 'utf8');

let context = null;
function loadContext() {
  if (context) return context;
  const ctx = {
    console, Date, Math, JSON, String, Number, Array, Object, Set, Map, RegExp, Promise, Uint8Array,
    TextEncoder, Blob, Response, CompressionStream,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    S: { dests: [], sources: [], counterWidth: 3 },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const run = (code, name) => vm.runInContext(code, ctx, { filename: name });
  run(fs.readFileSync(path.join(__dirname, '..', 'shared', 'records.js'), 'utf8'), 'records.js');
  run(fs.readFileSync(path.join(__dirname, '..', 'shared', 'modes.js'), 'utf8'), 'modes.js');
  run('var MODE = window.IngestoShared.MODE;', 'mode');
  const notify = read('notify.js'), state = read('state.js'), utils = read('utils.js');
  const copyInfo = read('copy-info.js'), launch = read('launch.js'), history = read('history.js');
  run([fnSource(notify, 'tr'), fnSource(notify, 'trf'), constSource(state, 'COUNTER_WIDTHS'), fnSource(state, 'padCounter'),
       fnSource(utils, 'fmtSize'), fnSource(copyInfo, 'mdEscape'), fnSource(copyInfo, 'mdInline'), fnSource(copyInfo, 'mdToHtml'),
       fnSource(copyInfo, 'mdInlineOf'), fnSource(launch, 'runCounterOf'), fnSource(history, 'driveNameOf')].join('\n'), 'helpers');
  // The two report files as they are: definitions and constants only.
  run(read('report-template.js'), 'report-template.js');
  run(read('reports.js'), 'reports.js');
  context = ctx;
  return ctx;
}

// results: copy-complete; ctx: { roll, source: { path, name }, dests: [{ path, name }],
// operator, camera, note, damagedOnCard (files broken on the card itself; 0 or none:
// the record as the full window makes it) }
function buildRecords(results, c) {
  const ctx = loadContext();
  const run = {
    sources: [{ path: c.source.path, name: c.source.name, operator: c.operator || '', camera: c.camera || '', pp: '', note: c.note || '' }],
    dests: c.dests.map(d => ({ path: d.path, name: d.name || '' })),
    report: { html: true, csv: false, json: false, full: true, any: true },
    counterWidth: 3,
    // The number column of the report holds the roll name (A002): it is what
    // names the folder here, as the counter does in the full window.
    counters: [c.roll],
    damagedOnCard: c.damagedOnCard || 0,
  };
  ctx.S.dests = run.dests; ctx.S.sources = run.sources;
  ctx.__args = { R: results, run };
  const built = vm.runInContext('buildRunRecords(__args.R, 0, __args.run)', ctx);
  return { newRecs: built.newRecs, RP: built.RP };
}

// Same reading rules as main.js's report-read: sizes checked before reading,
// the gzip block bounded, plain JSON from older versions accepted.
function readExisting(destPath) {
  const fp = path.join(destPath, 'INGESTO_report.html');
  let st;
  try { st = fs.statSync(fp); } catch (_) { return { created: null, records: [] }; }
  if (!st.isFile() || st.size > REPORT_MAX_BYTES) return { unreadable: true, records: [] };
  try {
    const html = fs.readFileSync(fp, 'utf8');
    const mz = html.match(/<script id="ingesto-report-data" type="application\/gzip\+base64">([\s\S]*?)<\/script>/);
    if (mz) return JSON.parse(zlib.gunzipSync(Buffer.from(mz[1].trim(), 'base64'), { maxOutputLength: REPORT_JSON_MAX_BYTES }).toString('utf8'));
    const m = html.match(/<script id="ingesto-report-data" type="application\/json">([\s\S]*?)<\/script>/);
    if (m) return JSON.parse(m[1]);
  } catch (_) {}
  return { unreadable: true, records: [] };
}

async function writeProjectReport(destPath, newRecs) {
  try {
    const ctx = loadContext();
    const iso = new Date().toISOString();
    const ex = readExisting(destPath);
    const target = path.join(destPath, 'INGESTO_report.html');
    if (ex.unreadable) {
      // Kept beside the new one, never overwritten: a history we failed to
      // parse is still a history (same rule as the full window).
      let bak = path.join(destPath, 'INGESTO_report.unreadable.html');
      for (let i = 2; fs.existsSync(bak) && i < 100; i++) bak = path.join(destPath, `INGESTO_report.unreadable-${i}.html`);
      try { safeRename(target, bak); } catch (_) {}
    }
    const created = (!ex.unreadable && ex.created) || iso;
    const records = ctx.IngestoShared.dropResumedStops(Array.isArray(ex.records) ? ex.records : [], newRecs).concat(newRecs);
    ctx.__args = { created, iso, destPath, records };
    const html = await vm.runInContext('buildReportHtml(__args.created, __args.iso, __args.destPath, __args.records)', ctx);
    writeFileAtomic(target, html);
    return { ok: true, path: target };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
}

module.exports = { buildRecords, writeProjectReport, readExisting, loadContext };
