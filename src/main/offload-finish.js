// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// What happens after a roll offloaded from the panel has finished copying:
// its reports, its line in the history, the notification and the eject.
//
//   finishRoll(payload, deps) -> { reports: { rollHtml, rollPdf, rollCsv, dayHtml,
//                     dayPdf, projectReport }, historyAdded, notified, ejected,
//                     ejectError, verified, kind, errors: [], notes: [] }
//                     kind: the verdict as main judged it. 'nolist' is verified too: the
//                     copies match, and a list of theirs (ASC MHL) could not be written.
//                     payload: what popover/bindings.js finish() sends.
//                     deps: { userData, runDests: [{ path, name }] of the run
//                     main.js started, mode (that run's engine mode: the
//                     copies count as verified only when it reads them back;
//                     the renderer's verifyLevel is a label, never trusted
//                     for this), damage (what the damage check found, main's own
//                     answer too; null without one), skipKeys, historyLocal (false: the
//                     full window's "keep a history on this computer" is
//                     off, so the roll is not recorded there), mainRoots (both
//                     choices for the main drive, for the Day report), appVersion, fontUrl,
//                     printPdf(htmlPath) -> Buffer, notify({ title, body }) -> false
//                     when it was not shown, or a promise of that (waited for),
//                     eject(cardPath) -> { ok, error }, inUse(cardPath), cardPrint
//                     and mounted (ejectCard; the tests give their own) }
//   finishRun(payload, deps) -> { notified, ejected, ejectError, verified }
//                     after the last roll of an offload of several rolls (a
//                     sound card split by recording date, PLAN section 11):
//                     its one notification and its eject. Each of its rolls
//                     went through finishRoll with payload.runId, which
//                     writes the roll's reports and history line but leaves
//                     the notification and the eject to this. Whether a roll
//                     counts as verified is what finishRoll decided for it in
//                     this process, never what the panel says.
//                     payload: { runId, project, rolls: [{ roll, dayNo,
//                     shootDate }] (the whole plan, in order), source, eject }
//   openReport(p, open) -> true only for a report this process wrote
//   register(ipcMain, ctx)   the IPC: 'offload-finish', 'offload-finish-run'
//                     and 'open-report'
//
// Where things go, on every destination that wrote something:
//   <project>/<YYYYMMDD>_Day<NN>/Reports/<roll>_<stamp>.html|.csv|.pdf
//   <project>/<YYYYMMDD>_Day<NN>/Reports/<YYYYMMDD>_Day<NN>_report.html|.pdf
//   <project>/INGESTO_report.html (upstream's history of the drive)
// (<project>/Reports when the template has no day folder). Never inside a roll
// folder (Netflix: the roll is an exact copy of the card) and never on the
// card. Every step is best effort: a failure goes into errors and the next
// step still runs; nothing here throws.
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const report = require('./offload-report');
const upstream = require('./upstream-report');
const localHistory = require('./local-history');
const { writeFileAtomic } = require('./manifests');
const { modeVerifiesContents } = require('../shared/modes');
const { settleWithin } = require('./io-deadline');
const { cardPrint } = require('./card-days');
const { sameName } = require('./main-drive');

const FONT = path.join(__dirname, '..', 'renderer', 'fonts', 'BebasNeue-Regular.ttf');
const ROLL_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const DAY_RE = /^\d{4}-?\d{2}-?\d{2}$/;

// Every report this process wrote, so 'open-report' opens nothing else.
const written = new Set();
// The rolls of the offloads of several rolls, as finishRoll judged them:
// runId -> Map(roll -> { roll, dayNo, shootDate, verified, copied, kind, title, okN,
// newN: its copies, 0 when it copied nothing; own, known: the paths of its damaged files, of this roll and of earlier ones }).
// The last few runs only.
const runs = new Map();
const RUNS_MAX = 20;
const RUN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
function runRecord(runId) {
  let m = runs.get(runId);
  if (!m) {
    m = new Map(); runs.set(runId, m);
    while (runs.size > RUNS_MAX) runs.delete(runs.keys().next().value);
  }
  return m;
}

function msg(e) { return String((e && e.message) || e); }
function real(p) { try { return fs.realpathSync.native(p); } catch (_) { return path.resolve(p); } }
// child is parent or lies under it.
function within(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}
function str(v, max) { return typeof v === 'string' ? v.slice(0, max || 200) : (typeof v === 'number' && Number.isFinite(v) ? String(v) : ''); }
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } }

// The destination root (the project folder) of an engine result: its roll
// folder minus relFolder. null when the result does not say, or when the roll
// IS the root (its reports would then land inside it).
function rootOf(r) {
  if (!r || typeof r.destPath !== 'string' || !r.destPath) return null;
  const segs = String(r.relFolder || '').split(/[\\/]/).filter(Boolean);
  if (!segs.length || segs.some(s => s === '.' || s === '..')) return null;
  const dest = path.resolve(r.destPath);
  const root = path.resolve(dest, ...segs.map(() => '..'));
  return path.join(root, ...segs) === dest ? root : null;
}

// What one destination ended as, in the words of the reports.
function destStateOf(r, verifies) {
  if (!r || r.refused) return 'Not started';
  if (r.canceled) return 'Stopped';
  if (r.success && !(r.errors > 0)) return verifies ? 'Verified' : 'Copied, not verified';
  return 'Failed';
}

// options.skipKeys ('rel|size|mtimeSec', engine.js) of the run, minus what was
// copied anyway: the files the engine passed over as already offloaded.
function skippedOf(skipKeys, results) {
  const copied = new Set();
  for (const r of results) {
    for (const f of (r.fileList || [])) copied.add(String(f.path));
    for (const f of (r.failedFiles || [])) copied.add(String(f));
  }
  const out = [], seen = new Set();
  for (const k of (Array.isArray(skipKeys) ? skipKeys : [])) {
    const parts = String(k).split('|');
    if (parts.length < 3) continue;
    const mt = Number(parts.pop()), size = Number(parts.pop()), rel = parts.join('|');
    if (!rel || copied.has(rel) || seen.has(rel)) continue;
    seen.add(rel);
    out.push({ path: rel, size: Number.isFinite(size) ? size : '', mtime: Number.isFinite(mt) ? mt : null });
  }
  return out;
}

// A full window ingest in the day folder of this project: one of its
// destinations is the project folder or lies inside it, and its roll folder,
// seen from the project folder, starts with the day folder. Its record says
// how the card went, not each drive, so every destination gets that result:
// 'Verified' only when the card is OK and its mode read the copies back.
// Returns the entry with destResults and mainPath (the project folder on Main), or null.
const VERIFYING_CLASS = new Set(['m-secure', 'm-pro']);
function fullWindowEntry(e, roots, dayFolder) {
  if (!e || !e.rec || !Array.isArray(e.dests)) return null;
  const rec = e.rec;
  const results = []; let mainPath = '';
  for (const x of e.dests) {
    if (!x || typeof x.path !== 'string') continue;
    const dp = real(x.path);
    // Whatever the spelling: the project can be "Acme" on one drive and "ACME" on the other.
    const at = dp.split(path.sep), up = (t) => t.root.split(path.sep);
    const hit = roots.find(t => up(t).every((s, i) => i < at.length && sameName(s, at[i])));
    if (!hit) continue;
    const rel = path.join(...at.slice(up(hit).length), String(rec.folder || '')).split(path.sep).join('/');
    if (report.dayFolderOf(rel) !== dayFolder) continue;
    const state = rec.rclass === 'r-ok' ? (VERIFYING_CLASS.has(rec.modeClass) ? 'Verified' : 'Copied, not verified')
      : rec.result === 'canceled' ? 'Stopped' : 'Failed';
    results.push({ name: hit.role, state });
    if (hit.role === 'Main') mainPath = hit.path;
  }
  return results.length ? Object.assign({}, e, { destResults: results, mainPath }) : null;
}

// Every eject of the panel: main's own after a verified offload, and the button of the
// result. card: { path, print }, print being the one the panel read the card with
// (card-days.js cardPrint, what every later roll is compared with). Two transmitters
// mount under one name, so right before the eject the card in the slot is read again:
// another card, or one that gives no answer, stays in. A volume that is not mounted any
// more was taken out by hand: no eject, and no reason why the card "stayed in".
// A card that another open offload is copying stays in as well: between two of its rolls
// nothing on the card is open, and macOS would let it go.
// Answers { ejected, ejectError }. D: { eject(path), cardPrint(path), mounted(path),
// inUse(path) }.
const GONE_MS = 1000, PRINT_MS = 60000;
// true, false (not there), or null: no answer in time.
async function mountedNow(p) {
  const st = await settleWithin('eject:' + p, () => fs.promises.stat(p), GONE_MS);
  return st.timeout ? null : !(st.err && st.err.code === 'ENOENT');
}
async function ejectCard(card, D) {
  const at = card.path, mounted = D.mounted || mountedNow, print = D.cardPrint || ((p) => cardPrint(p, 0));
  if (!/^\/Volumes\/[^/]+\/?$/.test(at)) return { ejected: false, ejectError: 'Not a card: ' + at };
  const there = await mounted(at);
  if (there === false) return { ejected: false, ejectError: null };
  const inUse = () => (D.inUse && D.inUse(at) ? { ejected: false, ejectError: 'Another offload is using the card. It was not ejected.' } : null);
  if (inUse()) return inUse();
  // A card that gives no answer is not read: the walk is synchronous and would hold main.
  let now = '';
  if (there) try { now = await withTimeout(Promise.resolve(print(at)), PRINT_MS, 'Reading the card'); } catch (_) {}
  if (!now || now !== card.print) {
    if ((await mounted(at)) === false) return { ejected: false, ejectError: null };
    return { ejected: false, ejectError: now ? 'Another card is in now. It was not ejected.' : 'The card gave no answer. It was not ejected.' };
  }
  if (inUse()) return inUse();
  let why = '';
  try {
    const r = await D.eject(at);
    if (r && r.ok) return { ejected: true, ejectError: null };
    why = (r && r.error) || '';
  } catch (e) { why = msg(e); }
  return { ejected: false, ejectError: (await mounted(at)) === false ? null : 'The card could not be ejected' + (why ? ': ' + why : '.') };
}
function cardIn(source) { return { path: str(source && source.path, 4096), print: str(source && source.print, 64) }; }

function copyLine(n, verified) {
  const c = n === 1 ? '1 copy' : n + ' copies';
  return verified ? c + ' verified.' : c + ', not verified.';
}

const LIST_STAYS_IN = 'The checksum file is missing; the card stays in.';
function staysIn(n) { return n + (n === 1 ? ' file is' : ' files are') + ' damaged; the card stays in.'; }

function writeReport(file, content) {
  writeFileAtomic(file, content);
  written.add(path.resolve(file));
  return file;
}

async function finishRoll(payload, deps) {
  const out = {
    reports: { rollHtml: null, rollPdf: null, rollCsv: null, dayHtml: null, dayPdf: null, projectReport: null },
    historyAdded: false, notified: false, ejected: false, ejectError: null, verified: false, errors: [], notes: [],
  };
  const err = (what, e) => out.errors.push(what + ': ' + msg(e));
  const D = deps || {};
  try {
    const p = payload && typeof payload === 'object' ? payload : {};
    const R = Array.isArray(p.results) ? p.results.filter(r => r && typeof r === 'object') : [];
    const runDests = (Array.isArray(D.runDests) ? D.runDests : []).filter(d => d && typeof d.path === 'string');
    const verifies = typeof D.mode === 'string' && modeVerifiesContents(D.mode);
    const roll = str(p.roll, 64);
    const project = str(p.project);
    const summary = p.summary && typeof p.summary === 'object' ? p.summary : {};
    const kind = str(summary.kind, 32);
    const media = p.media === 'sound' ? 'sound' : 'camera';
    const cameraLetter = media === 'camera' && /^[A-Z]/.test(roll) ? roll[0] : '';
    const startedAt = Number(p.startedAt) || Date.now(), endedAt = Number(p.endedAt) || Date.now();
    const source = p.source && typeof p.source === 'object' ? { path: str(p.source.path, 4096), name: str(p.source.name) } : { path: '', name: '' };
    const card = source.path ? real(source.path) : '';
    const partialDays = (Array.isArray(p.partialDays) ? p.partialDays : []).filter(d => typeof d === 'string' && DAY_RE.test(d));
    const partial = R.some(r => r.partial) || partialDays.length > 0;
    const shootDate = typeof p.shootDate === 'string' && DAY_RE.test(p.shootDate) ? p.shootDate : '';
    const dayNo = str(p.dayNo, 8);
    // One roll of an offload of several: its notification and eject wait for
    // finishRun.
    const runId = typeof p.runId === 'string' && RUN_ID_RE.test(p.runId) ? p.runId : '';
    // A sound card split by recording date: the dates in the other rolls of
    // the offload and the dates left on the card, for the roll report.
    const split = p.split && typeof p.split === 'object' && Array.isArray(p.split.rolls) ? {
      rolls: p.split.rolls.filter(x => x && typeof x.day === 'string' && DAY_RE.test(x.day) && typeof x.roll === 'string' && ROLL_RE.test(x.roll))
        .slice(0, 400).map(x => ({ day: x.day, roll: x.roll })),
      leftOnCard: (Array.isArray(p.split.leftOnCard) ? p.split.leftOnCard : []).filter(d => typeof d === 'string' && DAY_RE.test(d)).slice(0, 400),
    } : null;
    if (!ROLL_RE.test(roll)) { err('Reports', 'the roll name "' + roll + '" cannot name a file'); return out; }

    // The destinations that wrote something, each checked against the run
    // main.js started: a path the run did not write to gets nothing.
    const rollDirs = R.filter(r => r.destPath).map(r => real(path.resolve(String(r.destPath))));
    const allowed = runDests.map(d => real(path.resolve(d.path)));
    const dests = [];
    // Every destination the engine started on, for the history: one whose drive went away
    // during the copy has the roll too, and its number and Shooting Day are used.
    const started = [];
    // The engine makes no roll folder when there is nothing to copy (a card with refused
    // entries only): then no folder is missing, and one sentence says why there is no report.
    let nothing = false;
    R.forEach((r, i) => {
      if (r.refused || !r.destPath) return;
      const root0 = rootOf(r);
      if (!root0) { err('Reports', 'no project folder for ' + r.destPath); return; }
      // Compared resolved (/var is /private/var on a Mac), written as the
      // run named them.
      const di = allowed.indexOf(real(root0));
      if (di < 0) { err('Reports', root0 + ' is not a destination of this offload'); return; }
      const root = path.resolve(runDests[di].path), rollDir = path.resolve(r.destPath);
      started.push({ root, dayFolder: report.dayFolderOf(r.relFolder), name: str(runDests[di].name) || path.basename(root) });
      if (!isDir(rollDir) && !(r.totalFiles > 0) && !(r.copiedFiles > 0) && !(r.skippedFiles > 0)) { nothing = true; return; }
      if (!isDir(rollDir) || !isDir(root)) { err('Reports', r.destPath + ' is not there'); return; }
      const dayFolder = report.dayFolderOf(r.relFolder);
      const reportsDir = dayFolder ? path.join(root, dayFolder, 'Reports') : path.join(root, 'Reports');
      const realReports = dayFolder ? path.join(real(root), dayFolder, 'Reports') : path.join(real(root), 'Reports');
      if (rollDirs.some(rd => within(rd, realReports)) || (card && within(card, realReports))) {
        err('Reports', reportsDir + ' is inside a roll folder or on the card; nothing written there'); return;
      }
      dests.push({ r, i, root, rollDir, dayFolder, reportsDir, role: di === 0 ? 'Main' : 'Backup', name: str(runDests[di].name) || path.basename(root) });
    });
    if (nothing) out.notes.push((runId ? roll + ': ' : '') + 'Nothing was copied, so there is no roll report.');
    const states = R.map(r => destStateOf(r, verifies));
    const allVerified = R.length > 0 && states.every(s => s === 'Verified');
    // What the damage check found, as main holds it. Damaged files make a roll yellow whose
    // copies are all there; one that failed or was stopped keeps its own title.
    const dmg = report.damageOf(D.damage), damagedN = dmg ? dmg.n : 0;
    const complete = states.length > 0 && states.every(s => s === 'Verified' || s === 'Copied, not verified') && !(dmg && dmg.copies.length);
    const good = kind === 'verified' || kind === 'nolist';
    const found = kind === 'damaged' || ((good || kind === 'copied') && !!dmg && (damagedN > 0 || dmg.copies.length > 0));
    // The renderer's verdict, unless it says verified where main does not.
    const overruled = good && !allVerified;
    // Main goes by the results, not by the panel's kind: a list that is not there is never green.
    const missing = report.listsMissing(R);
    const verdict = found && !complete ? { kind: 'failed', title: 'Failed', lead: '' }
      : found && damagedN ? { kind: 'damaged', title: report.filesDamaged(damagedN), lead: '' }
      : overruled ? { kind: 'copied', title: 'Copied, not verified', lead: '' }
      : good && missing ? { kind: 'nolist', title: report.NOLIST, lead: report.nolistLead(R.length, missing) }
      : { kind, title: str(summary.title), lead: str(summary.lead) };
    out.kind = verdict.kind;
    // Main's word on this roll, for the panel's result: the panel's "verified" counts
    // only when the copies were read back (allVerified), for one roll as for several.
    // Set here, where the verdict is made: a step of the reports that throws later
    // must not turn a roll that was read back into one that was not. For an offload
    // of several rolls the same, as judged here, for finishRun, which says the whole
    // offload once. It goes by the copies alone: damaged files are copied and verified too.
    out.verified = allVerified && (verdict.kind === 'verified' || verdict.kind === 'nolist' || (verdict.kind === 'damaged' && kind !== 'copied'));
    // The copies that hold something new: none when every file was passed over.
    const newN = R.every(r => r.totalFiles > 0) ? R.length : 0;
    if (runId) {
      const okN = states.filter(s => s === 'Verified' || s === 'Copied, not verified').length;
      runRecord(runId).set(roll, { roll, dayNo, shootDate, verified: out.verified,
        copied: verdict.kind === 'copied' || verdict.kind === 'damaged' || out.verified, kind: verdict.kind, title: verdict.title || '', okN, newN, missing,
        own: dmg ? dmg.own.map(f => f.path) : [], known: dmg ? dmg.known.map(f => f.path) : [] });
    }
    if (!started.length && R.some(r => !r.refused && r.destPath)) {
      err('Reports', 'no report and no history entry were written for ' + roll + ': none of its folders belongs to the offload this app started'
        + ' (was the app restarted?). The copies themselves are not affected.');
    }

    // The record of the roll, for the drives' own report and for this computer's history.
    // The drives' report calls a card with damaged files suspect. The history keeps the roll
    // as copied well, with the number beside it: projects.js and the Day report go by that.
    const recordOf = (damagedOnCard) => {
      try {
        return upstream.buildRecords(R, {
          roll, source, operator: str(p.operator), camera: str(p.camera), damagedOnCard,
          note: [str(p.note, 2000), damagedN ? damagedN + (damagedN === 1 ? ' file was' : ' files were') + ' damaged on the card, see the roll report' : ''].filter(Boolean).join('\n'),
          dests: R.map((r, i) => runDests[i] || { path: rootOf(r) || '', name: '' }),
        }).newRecs;
      } catch (e) { err('Project report record', e); return null; }
    };
    // This computer's history, with what the Day report and the next roll's numbers need.
    let current = null;
    const remember = (newRecs) => {
      if (!newRecs || !newRecs.length) return;
      try {
        const rec = Object.assign({}, newRecs[0]);
        rec.offload = {
          project, roll, dayFolder: started[0].dayFolder, shootDate, dayNo, cameraLetter, media, partial, split, damaged: damagedN,
          destResults: R.map((r, i) => ({ name: i === 0 ? 'Main' : 'Backup', state: states[i] })),
        };
        if (missing) rec.offload.listsMissing = missing;   // for the Day report; the states stay as they are
        current = { ts: endedAt, rec, dests: started.map(d => ({ name: d.name, path: d.root })) };
        if (D.historyLocal === false) {
          out.notes.push('The history on this computer is off (full window, Settings), so this roll was not added to it.'
            + (dests.length ? ' The Day report lists it this time only.' : ''));
        } else {
          out.historyAdded = localHistory.append(D.userData, [current]) !== false;
          if (!out.historyAdded) err('History', 'could not be written');
        }
      } catch (e) { err('History', e); }
    };
    // Every drive it was started on has gone: no report, but its line in the history.
    if (!dests.length && started.length) remember(recordOf(0));

    if (dests.length) {
      const main = dests[0];
      const when = endedAt;
      const nm = report.names(roll, when);
      const fontUrl = D.fontUrl !== undefined ? D.fontUrl : (fs.existsSync(FONT) ? pathToFileURL(FONT).href : '');
      const algo = (R[0] && (R[0].proAlgoUsed || R[0].proAlgo)) || (verifies ? 'xxh64' : '');
      const skipped = skippedOf(D.skipKeys, R);
      const skippedCount = (R[0] && R[0].skippedFiles) || 0;
      const destinations = R.map((r, i) => {
        const d = dests.find(x => x.i === i);
        return { role: i === 0 ? 'Main' : 'Backup', name: d ? d.name : '', path: r.destPath || '' };
      });
      const common = {
        project, roll, camera: str(p.camera), cameraLetter, media, operator: str(p.operator), role: str(p.role) || 'DIT',
        shootDate, dayNo, verifyLabel: str(p.verifyLabel), algo, appName: 'Offload', appVersion: str(D.appVersion, 32),
        fontUrl,
      };

      // 1. The roll report, HTML and CSV, the same bytes on every destination.
      let html = null, csv = null;
      // From a destination whose ASC MHL this roll wrote: where it could not be written, the
      // newest one in the folder can be one the card brought. The same for a roll that read
      // nothing back, was stopped or got no file through: it wrote none at all.
      const listed = dests.find(d => verifies && !d.r.canceled && (d.r.fileList || []).length > 0 && !report.lacksAscMhl(d.r));
      const hashes = listed ? report.manifestHashes(listed.rollDir) : new Map();
      try {
        html = report.rollReportHtml(Object.assign({}, common, {
          startedAt, endedAt, source, results: R, destinations, states, verifies,
          verdict,
          partial, partialDays: partialDays.length ? partialDays : null, split,
          skipped, skippedCount, damage: D.damage, autoStarted: !!p.autoStarted, note: str(p.note, 2000),
          manifest: !!listed && isDir(path.join(listed.rollDir, 'ascmhl')), hashes, csvName: nm.csv,
        }));
      } catch (e) { err('Roll report', e); }
      try {
        csv = report.rollCsv({ results: R, destinations, algo, verifies, hashes, skipped, damage: D.damage });
      } catch (e) { err('Roll CSV', e); }
      for (const d of dests) {
        try { fs.mkdirSync(d.reportsDir, { recursive: true }); } catch (e) { err('Reports folder on ' + d.root, e); continue; }
        if (html != null) {
          try { const f = writeReport(path.join(d.reportsDir, nm.html), html); if (d === main) out.reports.rollHtml = f; }
          catch (e) { err('Roll report on ' + d.root, e); }
        }
        if (csv != null) {
          try { const f = writeReport(path.join(d.reportsDir, nm.csv), csv); if (d === main) out.reports.rollCsv = f; }
          catch (e) { err('Roll CSV on ' + d.root, e); }
        }
      }
      // 2. upstream's report of the drive, at the project root, and the
      // record the history keeps. Before the first PDF: printing takes seconds, the panel
      // says "Verified" already, and with the drive pulled meanwhile only the history has
      // this roll's number and Shooting Day.
      const newRecs = recordOf(damagedN);
      if (newRecs && newRecs.length) {
        for (const d of dests) {
          const w = await upstream.writeProjectReport(d.root, newRecs);
          if (w.ok) { written.add(path.resolve(w.path)); if (d === main) out.reports.projectReport = w.path; }
          else err('Project report on ' + d.root, w.error);
        }
        // 3. This computer's history.
        remember(damagedN ? recordOf(0) : newRecs);
      }

      // 4. The roll report's PDF, printed once from the first HTML written.
      const firstHtml = dests.map(d => path.join(d.reportsDir, nm.html)).find(f => written.has(path.resolve(f)));
      if (firstHtml && typeof D.printPdf === 'function') {
        let pdf = null;
        try { pdf = await D.printPdf(firstHtml); } catch (e) { err('Roll PDF', e); }
        if (pdf && pdf.length) {
          for (const d of dests) {
            try { const f = writeReport(path.join(d.reportsDir, nm.pdf), Buffer.from(pdf)); if (d === main) out.reports.rollPdf = f; }
            catch (e) { err('Roll PDF on ' + d.root, e); }
          }
        } else if (pdf != null) err('Roll PDF', 'empty');
      }

      // 5. The Day report, from every roll of that day of that project in the
      // history: the panel's rolls, and a full window ingest that wrote into
      // this day folder of this project.
      if (main.dayFolder && D.userData) {
        let dayHtml = null;
        const dn = report.dayNames(main.dayFolder);
        try {
          const roots = dests.map((d, k) => ({ root: real(d.root), path: d.root, role: k === 0 ? 'Main' : 'Backup' }));
          // The project on the choice for the main drive that this roll did not go to: a
          // full window ingest there is one of the day too. By its path, no disk is asked.
          for (const r of (D.mainRoots || [])) {
            const at = path.join(path.resolve(r), project);
            if (!roots.some(x => x.root === at || x.path === at)) roots.push({ root: at, path: at, role: 'Main' });
          }
          const entries = [];
          const all = localHistory.readEntries(D.userData);
          if (current && !out.historyAdded) all.push(current);
          for (const e of all) {
            const o = e.rec && e.rec.offload;
            if (o) { if (sameName(o.project, project) && o.dayFolder === main.dayFolder) entries.push(e); continue; }
            const fw = fullWindowEntry(e, roots, main.dayFolder);
            if (fw) entries.push(fw);
          }
          dayHtml = report.dayReportHtml(Object.assign({}, common, { dayFolder: main.dayFolder, entries, now: Date.now() }));
        } catch (e) { err('Day report', e); }
        if (dayHtml != null) {
          for (const d of dests) {
            if (!d.dayFolder) continue;
            try { const f = writeReport(path.join(d.reportsDir, dn.html), dayHtml); if (d === main) out.reports.dayHtml = f; }
            catch (e) { err('Day report on ' + d.root, e); }
          }
          const first = dests.map(d => path.join(d.reportsDir, dn.html)).find(f => written.has(path.resolve(f)));
          if (first && typeof D.printPdf === 'function') {
            let pdf = null;
            try { pdf = await D.printPdf(first); } catch (e) { err('Day PDF', e); }
            if (pdf && pdf.length) {
              for (const d of dests) {
                if (!d.dayFolder) continue;
                try { const f = writeReport(path.join(d.reportsDir, dn.pdf), Buffer.from(pdf)); if (d === main) out.reports.dayPdf = f; }
                catch (e) { err('Day PDF on ' + d.root, e); }
              }
            }
          }
        }
      }
    }

    // An offload of several rolls: its notification and eject wait for finishRun.
    if (runId) return out;

    // 6. The notification.
    if (typeof D.notify === 'function' && R.length) {
      try {
        const okN = states.filter(s => s === 'Verified' || s === 'Copied, not verified').length;
        const title = verdict.kind === 'verified' && allVerified ? roll + ' verified' : roll + ': ' + (verdict.title || 'Finished');
        const day = [dayNo ? 'Shooting Day ' + dayNo : '', shootDate].filter(Boolean).join(', ');
        const where = [project, day].filter(Boolean).join(', ') + '.';
        const tail = verdict.kind !== 'failed' && (good || kind === 'copied') ? copyLine(okN, good && verifies) : 'Do not format this card.';
        const body = (verdict.kind === 'damaged' && damagedN ? report.damagedLead(dmg, okN, out.verified, report.newRollLine(roll, newN, out.verified)) + ' ' + where : where + ' ' + tail) + (missing ? ' ' + missing : '') + (partial ? ' PARTIAL.' : '');
        out.notified = (await D.notify({ title, body })) !== false;
      } catch (e) { err('Notification', e); }
    }

    // 7. The eject, asked for and only after every copy was read back.
    if (p.eject === true) {
      if (verdict.kind === 'damaged') out.ejectError = damagedN ? staysIn(damagedN) : (verdict.title || 'Files are damaged') + '; the card stays in.';
      else if (verdict.kind === 'nolist') out.ejectError = LIST_STAYS_IN;
      else if (verdict.kind !== 'verified' || !allVerified) out.ejectError = 'Not every copy was verified; the card stays in.';
      else if (typeof D.eject === 'function') Object.assign(out, await ejectCard(cardIn(p.source), D));
    }
  } catch (e) { err('Finishing the roll', e); }
  return out;
}

// ── An offload of several rolls ends ────────────────────────────────────────
// The rolls are said in the plan's order; one finishRoll did not see is "not
// started". "Verified" only when finishRoll judged every roll of the plan so.
function pad2(n) { return String(n).padStart(2, '0'); }
function dayWord(dayNo) { const n = parseInt(dayNo, 10); return Number.isFinite(n) && n > 0 ? 'Day' + pad2(n) : ''; }
async function finishRun(payload, deps) {
  const out = { notified: false, ejected: false, ejectError: null, verified: false, errors: [] };
  const D = deps || {};
  try {
    const p = payload && typeof payload === 'object' ? payload : {};
    const runId = typeof p.runId === 'string' && RUN_ID_RE.test(p.runId) ? p.runId : '';
    const plan = (Array.isArray(p.rolls) ? p.rolls : []).filter(x => x && typeof x.roll === 'string' && ROLL_RE.test(x.roll)).slice(0, 400);
    if (!runId || !plan.length) { out.errors.push('Finishing the offload: no rolls'); return out; }
    const seen = runs.get(runId) || new Map();
    const rows = plan.map(x => ({ roll: x.roll, dayNo: str(x.dayNo, 8), shootDate: typeof x.shootDate === 'string' && DAY_RE.test(x.shootDate) ? x.shootDate : '', rec: seen.get(x.roll) || null }));
    const n = rows.length;
    const dates = new Set(rows.map(r => r.shootDate).filter(Boolean)).size || n;
    const verified = rows.every(r => r.rec && r.rec.verified);
    const copied = rows.every(r => r.rec && r.rec.copied);
    const nVerified = rows.filter(r => r.rec && r.rec.verified).length;
    out.verified = verified;
    const project = str(p.project);
    const rolls = n + (n === 1 ? ' roll' : ' rolls'), days = dates + (dates === 1 ? ' recording date' : ' recording dates');
    const okN = rows.reduce((m, r) => Math.min(m, r.rec ? r.rec.okN : 0), Infinity);
    const span = (a, b) => (a === b ? a : a + ' to ' + b);
    let title, tail;
    const all = (k) => new Set(rows.flatMap(r => (r.rec ? r.rec[k] : [])));
    const own = all('own'), damaged = new Set([...own, ...all('known')]).size;
    // Damaged files are the title only when every roll was copied: else what failed or did
    // not start is, and the roll says so in the list.
    const hurt = copied && damaged > 0;
    // Lists that could not be written are the title only when every roll is verified and no
    // file is damaged; else they are said after what weighs more.
    const missing = report.listsMissingIn(rows.map(r => ({ roll: r.roll, text: (r.rec && r.rec.missing) || '' })));
    const nolist = verified && !hurt && rows.some(r => r.rec.missing || r.rec.kind === 'nolist');
    if (hurt) {
      title = span(rows[0].roll, rows[n - 1].roll) + ': ' + report.filesDamaged(damaged);
      tail = own.size ? 'Do not format this card. Damaged files in ' + rows.filter(r => r.rec.own.length + r.rec.known.length).map(r => r.roll).join(', ') + '.' : 'Do not format this card. ' + report.knownLine(damaged) + report.newRollLine('', Math.min(...rows.map(r => r.rec.newN)), verified);
    } else if (verified || copied) {
      title = nolist ? span(rows[0].roll, rows[n - 1].roll) + ': ' + report.NOLIST : rolls + ' on ' + days + (verified ? ', verified' : ', copied, not verified');
      const dw = rows.map(r => dayWord(r.dayNo)).filter(Boolean);
      tail = span(rows[0].roll, rows[n - 1].roll) + (dw.length ? ', ' + span(dw[0], dw[dw.length - 1]) : '') + '. '
        + copyLine(Number.isFinite(okN) ? okN : 0, verified);
    } else {
      title = nVerified + ' of ' + rolls + ' verified';
      tail = rows.map(r => r.roll + ' ' + (!r.rec ? 'not started' : r.rec.verified && r.rec.kind !== 'damaged' && r.rec.kind !== 'nolist' ? 'verified' : (r.rec.title || 'not verified').toLowerCase())).join(', ')
        + '. Do not format this card.';
    }
    // Dates left on the card say so, as the notification of one roll does.
    const left = (Array.isArray(p.leftOnCard) ? p.leftOnCard : []).some(d => typeof d === 'string' && DAY_RE.test(d));
    const partial = left ? ' PARTIAL.' : '';
    if (typeof D.notify === 'function') {
      try { out.notified = (await D.notify({ title, body: (hurt ? tail + (project ? ' ' + project + '.' : '') : (project ? project + '. ' : '') + tail) + missing.map(t => ' ' + t).join('') + partial })) !== false; }
      catch (e) { out.errors.push('Notification: ' + msg(e)); }
    }
    // The eject, asked for and only after every copy of every roll was read back.
    if (p.eject === true) {
      if (hurt) out.ejectError = staysIn(damaged);
      else if (nolist) out.ejectError = LIST_STAYS_IN;
      else if (!verified) out.ejectError = 'Not every roll was verified; the card stays in.';
      else if (typeof D.eject === 'function') Object.assign(out, await ejectCard(cardIn(p.source), D));
    }
  } catch (e) { out.errors.push('Finishing the offload: ' + msg(e)); }
  return out;
}

// ── Electron side ───────────────────────────────────────────────────────────
function withTimeout(pr, ms, what) {
  let t;
  return Promise.race([pr, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(what + ' took too long')), ms); })])
    .finally(() => clearTimeout(t));
}
// A report page printed to A4 in a hidden window that runs no script.
async function printPdfElectron(htmlPath) {
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({ show: false, width: 794, height: 1123,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  try {
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await withTimeout(win.loadFile(htmlPath), 30000, 'Loading the report');
    return await withTimeout(win.webContents.printToPDF({ pageSize: 'A4', printBackground: true,
      margins: { top: 1, bottom: 1, left: 1, right: 1 } }), 60000, 'Printing the PDF');
  } finally { try { win.destroy(); } catch (_) {} }
}
// true only when macOS showed it. It can refuse one (event 'failed'), or say nothing at
// all: then the answer is false after NOTIFY_MS. The object is kept until it is closed,
// clicked or failed: one that is garbage collected sends no events.
const notes = new Set(), NOTES_MAX = 20, NOTIFY_MS = 3000;
function notifyElectron(o) {
  const { Notification } = require('electron');
  if (Notification.isSupported && !Notification.isSupported()) return Promise.resolve(false);
  let n = null, t = null;
  return new Promise((resolve) => {
    n = new Notification({ title: o.title, body: o.body, silent: false });
    const gone = () => notes.delete(n);
    n.on('show', () => resolve(true));
    n.on('failed', () => { gone(); resolve(false); });
    n.on('close', gone);
    n.on('click', gone);
    notes.add(n);
    t = setTimeout(() => resolve(false), NOTIFY_MS);
    n.show();
    while (notes.size > NOTES_MAX) notes.delete(notes.values().next().value);
  }).catch((e) => { notes.delete(n); throw e; }).finally(() => clearTimeout(t));
}
function ejectDiskutil(cardPath) {
  const { execFile } = require('child_process');
  return new Promise((resolve) => {
    if (process.platform !== 'darwin') return resolve({ ok: false, error: 'eject is macOS only here' });
    execFile('diskutil', ['eject', cardPath], { encoding: 'utf8', timeout: 15000 }, (e, _out, stderr) => {
      resolve(e ? { ok: false, error: String(stderr || e.message || e).trim() } : { ok: true });
    });
  });
}

async function openReport(p, open) {
  if (typeof p !== 'string' || !p) return false;
  const f = path.resolve(p);
  if (!written.has(f) || !fs.existsSync(f)) return false;
  try { const e = await open(f); return !e; } catch (_) { return false; }
}

// The full window's "keep a history on this computer" (S.historyLocal), read
// from its preferences file as main.js writes it. Missing or not a boolean:
// on, upstream's default.
function historyLocalOn(userData) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(userData, 'ingesto-prefs.json'), 'utf8')).historyLocal;
    return v !== false;
  } catch (_) { return true; }
}

// The finish steps run one after another, in the order they came: a slow one (a PDF
// that is long to print) must not write its history line and the Day report after those
// of the roll that came later. last: nothing of its offload copies after this step; an
// offload has one such step at a time, so writingLast() counts offloads.
let turn = Promise.resolve(), writing = 0;
function inTurn(last, step) {
  if (last) writing++;
  const mine = turn.then(step);
  turn = mine.catch(() => {}).then(() => { if (last) writing--; });
  return mine;
}
const writingLast = () => writing;

// ctx: { userData() , lastRun() -> { dests, skipKeys, mode, damage } | null, appVersion(),
// openCards() -> the card of every open offload, one entry each }
function register(ipcMain, ctx) {
  const electron = Object.assign({ printPdf: printPdfElectron, notify: notifyElectron, eject: ejectDiskutil }, ctx.deps || {});
  // Main's own eject comes while its offload is still open, the button's after it.
  const inUse = (own) => (p) => (ctx.openCards ? ctx.openCards() : []).filter(c => c === p).length > own;
  ipcMain.handle('offload-finish', (_, payload) => {
    // The run it belongs to is the last one now, not when its turn comes.
    const run = (ctx.lastRun && ctx.lastRun()) || {};
    const ud = ctx.userData();
    return inTurn(!(payload && payload.runId) || payload.last === true, () => finishRoll(payload, Object.assign({}, electron, {
      inUse: inUse(1),
      userData: ud, runDests: run.dests || [], skipKeys: run.skipKeys || [], mode: run.mode, damage: run.damage || null,
      historyLocal: historyLocalOn(ud), mainRoots: ctx.mainRoots ? ctx.mainRoots() : [],
      appVersion: ctx.appVersion ? ctx.appVersion() : '',
    })));
  });
  ipcMain.handle('offload-finish-run', (_, payload) => inTurn(true, () => finishRun(payload, Object.assign({}, electron, { inUse: inUse(1) }))));
  ipcMain.handle('offload-eject', (_, card) => ejectCard(cardIn(card), Object.assign({}, electron, { inUse: inUse(0) })));
  ipcMain.handle('open-report', async (_, p) => openReport(p, (f) => require('electron').shell.openPath(f)));
}

module.exports = { finishRoll, finishRun, ejectCard, inTurn, writingLast, notesKept: () => notes.size, openReport, register, printPdfElectron, rootOf, destStateOf, skippedOf, fullWindowEntry, historyLocalOn, wasWritten: (p) => written.has(path.resolve(String(p))) };
