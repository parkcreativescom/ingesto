// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The damage check, step 1: are the photos, clips and sound files of a card
// whole? The copy check proves that a copy equals the card; a file the camera
// saved badly is copied just as badly. This one looks at the verified copies of
// a roll, one file after another, in a process of its own (media-check-child.js
// has the rules), and asks the card once more about a damaged one.
//
//   begin(run)     from engine.js, once the copies are read back; the second read
//                  of the card runs beside it. Only for an offload of the panel
//   answer({ source, destinations, results, options, known, again, tell }) -> Promise
//                  from start-copy, which waits for it: null (not an offload of the
//                  panel, or stopped), { off: true, known } (switched off in Settings),
//                  or the object below. A file the card gave other data for, or whose
//                  copy alone is damaged, is taken out of `results` as an error, and the
//                  damaged files go into .offload.json on every drive (projects.js).
//                  known: damaged files an earlier roll holds and this one passed over.
//                  again: the others earlier rolls have found, with size and mtimeSec: one
//                  that this roll copied again goes into `known` of the answer, unless the
//                  check found it whole or damaged, or the card gave other data for it
//                  tell(event): the copy-progress messages, from one second on
//   broken(results, known, again)   the answer when the check itself failed
//   skip()         "Skip damage check": the check of the roll on the screen ends
//   stop()         the offload was stopped
//   endAll()       the app quits
//
// The answer, the same object on each result as `damage`. Paths count from the roll.
//   files, checked   media files of the roll, and how many of them got an answer
//   whole, start, noend, unknown   how many per kind, as { RW2: 12 }; what each of the
//                  four means is in media-check-child.js
//   unknownFiles   the paths of all `unknown`
//   notChecked     for the CSV: the paths of all without the answer whole or damaged, and
//                  of those the card gave other data for
//   damaged        [{ path, size, mtime, kind, what, card, copy }]. mtime in seconds; kind
//                  and what: media-check-child.js; copy: which one was read, 'Main' or
//                  'Backup'. card: what the card gave when it was asked once more:
//                  '' not asked, 'same', 'other' (other data), 'whole' (only the copy is
//                  damaged), 'gone', 'skipped', 'unread' (it could not be read, gave no
//                  answer, or the data came from the computer's memory)
//   known          [{ path, kind, what, roll, dayFolder }], see above
//   sameContent    [[path, path]], two files with the same bytes
//   readAgain      the paths the card gave other data for when it was asked once more
//   models         the cameras that the photos name
//   left           files without an answer, one its process died on among them
//   skipped, failed   Skip was pressed; the check broke off
//
// Nothing in here may harm a finished copy: whatever goes wrong ends in
// `failed` or `left`, never in an error of the offload.
'use strict';

const cp = require('child_process');
const path = require('path');
const { ctl } = require('./run-control');
const { isMediaFile } = require('../shared/days');
const { MODE } = require('../shared/modes');
const { hashPro, newProHasher } = require('./hashing');
const { probeCacheEviction } = require('./copy-io');
const { SOURCE_STALL_MS, settleWithin, statWithin } = require('./io-deadline');
const nocache = require('./nocache');

const CHILD = path.join(__dirname, 'media-check-child.js');
// stall: no answer for so long, and a drive or the card is given up. show: the check has a
// phase of its own on the screen when it still runs so long after the copy. skipped: how
// long a drive is still waited for once Skip was pressed: a hard disk that has gone to sleep
// takes up to 20 s to answer. The tests shorten them.
const limits = { stall: SOURCE_STALL_MS, show: 1000, every: 100, skipped: 25000 };
const DUDS = 3;            // so many processes in a row that ended before a first answer

let job = null;            // the check of the roll that is copied now
const children = new Set();

const ofPanel = (options) => !!(options && options.offload && typeof options.offload === 'object');
const switchedOff = (options) => options.offload.damageCheck === false;

// ── The files of a roll ─────────────────────────────────────────────────────
// Photos, clips and sound by their ending; not the small pictures a camera keeps in
// THMBNL, nor the "._" files of macOS. (THM is no media ending.)
function isJudged(rel) { return isMediaFile(rel) && !path.posix.basename(rel).startsWith('._') && !/(^|\/)THMBNL\//i.test(rel); }
// lists: per destination, Main first, the files copied well to it. One entry per file of
// the card, with every good copy of it in that order.
function filesOf(lists) {
  const by = new Map();
  lists.forEach((list, di) => {
    for (const c of list) {
      if (!isJudged(c.rel)) continue;
      let f = by.get(c.rel);
      if (!f) { f = { rel: c.rel, size: c.size, mtimeMs: c.mtimeMs, hash: c.hash || null, src: c.src || '', copies: [], answer: null, copy: null, card: '' }; by.set(c.rel, f); }
      f.copies.push({ di, file: c.dest });
    }
  });
  return [...by.values()];
}
const filesOfResults = (results) => filesOf(results.map(r => ((r && r._copiedForSentinel) || [])
  .map(f => ({ rel: f.p, size: f.s, mtimeMs: f.m * 1000, dest: path.join(r.destPath, f.d || f.p) }))));

// ── One process, asked about one file at a time ─────────────────────────────
// ask(file) -> its answer, { died: true } when it ended, or { silent: true } when nothing
// came in time. A process that is given up is killed and not waited for: one that hangs in
// a read of a dead drive ends only when the drive lets go of it.
function startChild() {
  const kid = cp.fork(CHILD, [], { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const c = { alive: true, worked: false };
  let settle = null, id = 0;
  const give = (r) => { const s = settle; settle = null; if (s) s(r); };
  const over = () => { c.alive = false; give({ died: true }); };
  children.add(kid);
  kid.on('exit', () => { children.delete(kid); over(); });
  // It did not start, or a message did not reach it.
  kid.on('error', () => { if (!kid.pid) children.delete(kid); c.kill(); });
  kid.on('message', (m) => { if (m && m.id === id) { c.worked = true; give(m); } });
  c.kill = () => { try { kid.kill('SIGKILL'); } catch (_) {} over(); };
  c.ask = async (file) => {
    const r = await settleWithin(null, () => new Promise((res) => {
      if (!c.alive) { res({ died: true }); return; }
      settle = res;
      id++;
      try { kid.send({ id, file }, (e) => { if (e) c.kill(); }); } catch (_) { c.kill(); }
    }), limits.stall);
    if (!r.timeout) return r.v;
    c.kill();
    return { silent: true };
  };
  return c;
}
function endAll() {
  stop();                  // or the next file would get a new process
  for (const kid of children) { try { kid.kill('SIGKILL'); } catch (_) {} }
}

// ── The check of one roll ───────────────────────────────────────────────────
function newJob() {
  const j = { files: [], done: 0, now: '', kid: null, over: false, failed: false, skipped: false, shown: false, again: null,
    away: new Set(),       // drives that gave an error or no answer: nothing more is read from them
    silent: new Set(),     // the ones among them that gave no answer: not written to either
    step: () => {}, abort: new AbortController() };
  j.finished = new Promise(res => { j.finish = res; });
  j.ended = new Promise(res => j.abort.signal.addEventListener('abort', () => res({ ended: true }), { once: true }));
  return j;
}
function end(j) {
  j.over = true;
  if (j.kid) j.kid.kill();
  j.finish();
}
function drop() { if (job) end(job); job = null; }
function kidOf(j) { if (!j.kid || !j.kid.alive) j.kid = startChild(); return j.kid; }

function begin(run) {
  if (!ofPanel(run.options) || switchedOff(run.options) || ctl.cancelCopy) return;
  drop();
  const j = job = newJob();
  try {
    j.files = filesOf(run.R.map(r => r.copied.filter(c => c._writeOk !== false && !run.links.has(c.rel))
      .map(c => ({ rel: c.rel, dest: c.dest, src: c.src, size: c.size, mtimeMs: c.mtimeMs, hash: c.srcHash }))));
    look(j).catch(() => { j.failed = true; }).then(() => end(j));
  } catch (_) { j.failed = true; end(j); }
}

async function look(j) {
  let duds = [], worked = false;
  for (const f of j.files) {
    j.now = f.rel;
    while (!f.answer) {
      const copy = f.copies.find(c => !j.away.has(c.di));
      if (!copy) break;                       // no drive is left that has it: no answer
      const kid = kidOf(j), r = await kid.ask(copy.file);
      if (j.over) return;
      if (kid.worked) { worked = true; duds = []; }
      if (r.died) {
        // The next file gets a new process; this one has no answer, it is not checked.
        if (!kid.worked) duds.push(f);
        break;
      } else if (r.silent || r.state === 'failed') {
        // Pulled, broken or silent. Never a file that is empty or cut: the other copy is asked.
        j.away.add(copy.di);
        if (r.silent) j.silent.add(copy.di);
      } else { f.answer = r; f.copy = copy; }
    }
    if (duds.length >= DUDS) break;
    j.done++; j.step();
  }
  // No process works here: the check broke off.
  if (duds.length >= DUDS || (duds.length && !worked)) j.failed = true;
}

function stop() { if (!job) return; job.skipped = true; job.abort.abort(); end(job); }
// Only a check that is on the screen: a press that comes late must not end the next roll's.
function skip() {
  if (!job || !job.shown || job.skipped) return false;
  stop();
  return true;
}

// ── The card, once more, about a damaged file ───────────────────────────────
const GONE = new Set(['ENOENT', 'ENOTDIR', 'ENXIO', 'ENODEV']);
// 'same' | 'other' (it gave other data) | 'whole' (only the copy is damaged) |
// 'gone' | 'skipped' | 'unread' (the reading failed, gave no answer or came from memory)
async function askCard(j, f, how) {
  const st = await Promise.race([statWithin(f.src, limits.stall), j.ended]);
  if (j.skipped) return 'skipped';
  if (st.timeout) { how.silent = true; return 'unread'; }
  if (st.err) return GONE.has(st.err.code) ? 'gone' : 'unread';
  if (st.v.size !== f.size || Math.abs(st.v.mtimeMs - f.mtimeMs) > 1000) return 'gone';   // another card of that name
  const purged = nocache.purgeFileCache(f.src);
  let card;
  if (f.hash) {
    // The copy was compared with this hash, so the card is compared with it too.
    try {
      how.hasher = how.hasher || await newProHasher(how.algo);
      const hash = await hashPro(f.src, how.hasher, { stallMs: limits.stall, signal: j.abort.signal, onBytes: (n) => { j.again.bytes += n; j.step(); } });
      card = String(hash) === String(f.hash) ? 'same' : 'other';
    } catch (e) {
      if (j.skipped) return 'skipped';
      if (e && e.stalled) { how.silent = true; return 'unread'; }
      const now = await Promise.race([statWithin(f.src, limits.stall), j.ended]);
      if (j.skipped) return 'skipped';
      return now.err && GONE.has(now.err.code) ? 'gone' : 'unread';
    }
  } else {
    // Nothing was compared at this level: the card's own file gets the same test.
    const r = await kidOf(j).ask(f.src);
    if (j.skipped) return 'skipped';
    if (r.silent) { how.silent = true; return 'unread'; }
    if (r.died) return 'unread';
    if (r.state === 'failed') return GONE.has(r.what) ? 'gone' : 'unread';
    card = r.state === 'damaged' ? 'same' : 'whole';
  }
  if (card !== 'same') return card;
  if (!purged || how.memory) return 'unread';
  // Whether this medium can be read past the memory at all is measured once per roll.
  if (!how.probe && f.size >= 1024 * 1024) how.probe = probeCacheEviction(f.src);
  return how.probe && (how.probe.purgeFailed || (how.probe.ok && !how.probe.evicted)) ? 'unread' : 'same';
}
async function askAboutDamaged(j, files, results, options) {
  // The card was read twice in full already, and it was the card that answered.
  if (results.some(r => r.proDoubleRead) && !results.some(r => r.doubleReadCached)) return;
  const how = { algo: options.mode === MODE.PRO ? options.proAlgo || 'xxh128' : 'xxh64', hasher: null, probe: null, memory: results.some(r => r.cacheProbe),
    silent: results.some(r => (r.errorList || []).some(e => e && e.stalled)) };
  if (!files.length) return;
  j.again = { n: 0, of: files.length, bytes: 0, total: files.reduce((a, f) => a + f.size, 0) };
  let before = 0;
  for (const f of files) {
    f.card = 'unread';                        // unless the card says something below
    if (j.skipped) { f.card = 'skipped'; continue; }
    j.again.n++; j.now = f.rel; j.step();
    if (!how.silent) f.card = await askCard(j, f, how);
    before += f.size; j.again.bytes = before; j.step();
  }
}

// ── The answer ──────────────────────────────────────────────────────────────
const blank = (known) => ({ files: 0, checked: 0, whole: {}, start: {}, noend: {}, unknown: {}, unknownFiles: [], notChecked: [], damaged: [],
  known, sameContent: [], readAgain: [], models: [], left: 0, skipped: false, failed: false });
const seconds = (f) => Math.floor(f.mtimeMs / 1000);

// A file earlier rolls found to be damaged and this one copied again: without an answer about
// it here it still is. files: those of this roll nothing better is known about. Found by path,
// size and date.
function copiedAgain(files, again) {
  const key = (rel, size, sec) => rel + '|' + size + '|' + sec, mine = new Set(files.map(f => key(f.rel, f.size, seconds(f))));
  return (again || []).filter(k => mine.has(key(k.path, k.size, k.mtimeSec))).map(({ path: p, kind, what, roll, dayFolder }) => ({ path: p, kind, what, roll, dayFolder }));
}
// unstable: files the card gave other data for in its second read. They are errors of the
// copy already, and nothing is said about them here.
function tally(j, unstable, known, again) {
  const open = j.files.filter(f => !unstable.has(f.rel) && f.card !== 'other' && !(f.answer && /^(whole|start|damaged)$/.test(f.answer.state)));
  const a = Object.assign(blank(known.concat(copiedAgain(open, again))), { files: j.files.length, skipped: j.skipped, failed: j.failed });
  const models = new Set(), byContent = new Map();
  for (const f of j.files) {
    const r = f.answer, odd = unstable.has(f.rel) || f.card === 'other';
    if (f.card === 'other') a.readAgain.push(f.rel);
    if (r) a.checked++; else a.left++;
    if (r && r.model) models.add(r.model);
    if (f.hash && f.size > 0 && !odd) { const k = f.size + ':' + f.hash, l = byContent.get(k); if (l) a.sameContent.push([l, f.rel]); else byContent.set(k, f.rel); }
    if (!r || odd || (r.state !== 'whole' && r.state !== 'damaged')) a.notChecked.push(f.rel);
    if (!r || odd) continue;
    if (r.state === 'damaged') {
      a.damaged.push({ path: f.rel, size: f.size, mtime: seconds(f), kind: r.kind, what: r.what, card: f.card, copy: f.copy.di === 0 ? 'Main' : 'Backup' });
      continue;
    }
    const kinds = a[r.state] || a.noend;
    kinds[r.kind] = (kinds[r.kind] || 0) + 1;
    if (r.state === 'unknown') a.unknownFiles.push(f.rel);
  }
  a.models = [...models];
  return a;
}
function broken(results, known, again) {
  const list = filesOfResults(Array.isArray(results) ? results : []), files = list.map(f => f.rel);
  return Object.assign(blank((known || []).concat(copiedAgain(list, again))), { files: files.length, left: files.length, notChecked: files, failed: true });
}

// What the card said the second time counts for the copy too: the file is no good copy on
// the drives concerned, and the roll has failed there.
function takeOut(j, results) {
  for (const f of j.files) {
    if (f.card !== 'other' && f.card !== 'whole') continue;
    results.forEach((r, di) => {
      if (f.card === 'whole' ? di !== f.copy.di : !(r._copiedForSentinel || []).some(x => x.p === f.rel)) return;
      r.success = false; r.errors++;
      r._copiedForSentinel = (r._copiedForSentinel || []).filter(x => x.p !== f.rel);
      if (f.card === 'other') {
        r.errorList.push({ file: f.rel, error: 'source read unstable', phase: 'source', reread: 'other' });
        r.unstableFiles.push(f.rel);
      } else {
        r.errorList.push({ file: f.rel, error: 'the copy is damaged, the file on the card is not', phase: 'check', origin: 'destination' });
        r.failedFiles.push(f.rel); r.failedMap[f.rel] = f.rel;
      }
    });
  }
}

// Into .offload.json on every drive of the offload, so that a card that comes back is
// known; and the entries of earlier rolls end where this roll has the file whole. For a
// kind without an end test "start" says as much: only an empty file or a lost beginning
// can have been damaged there, and both were tested.
async function remember(j, a, unstable, destinations, results) {
  const { rememberDamage, rollOf } = require('./projects');
  const byRel = new Map(j.files.map(f => [f.rel, f]));
  // A drive that hangs here is waited for once, and not as long after Skip.
  const sample = async (f) => {
    const { fileSample } = require('./card-days');
    for (const c of [f.copy].concat(f.copies.filter(x => x !== f.copy))) {
      if (j.silent.has(c.di)) continue;
      const read = settleWithin(null, () => fileSample(c.file), limits.stall);
      const s = await Promise.race([read, j.ended.then(() => settleWithin(null, () => read, Math.min(limits.skipped, limits.stall))).then(x => x.v || x)]);
      if (s.timeout) j.silent.add(c.di);
      if (s.v && !s.v.startsWith('err:')) return s.v;
    }
    return '';
  };
  const entries = [];
  for (const d of a.damaged) if (d.card !== 'whole') entries.push({ path: d.path, size: d.size, mtime: d.mtime, kind: d.kind, what: d.what, card: d.card, sample: await sample(byRel.get(d.path)) });
  for (const rel of a.readAgain) { const f = byRel.get(rel); entries.push({ path: rel, size: f.size, mtime: seconds(f), kind: f.answer.kind, readAgain: true, card: 'other', sample: await sample(f) }); }
  const answered = j.files.filter(f => f.answer).map(f => f.rel);
  const whole = j.files.filter(f => f.answer && /^(whole|start)$/.test(f.answer.state) && f.card !== 'other' && !unstable.has(f.rel));
  let failed = false;
  for (let i = 0; i < results.length; i++) {
    const r = results[i], root = destinations[i] && destinations[i].path;
    if (!root || r.refused) continue;
    // Nothing is written to a silent drive: that would hold the whole app.
    if (j.silent.has(i)) { if (entries.length) failed = true; continue; }
    const good = new Set((r._copiedForSentinel || []).map(x => x.p));
    try {
      await rememberDamage(root, Object.assign(rollOf(r.relFolder), { entries, answered,
        whole: whole.filter(f => good.has(f.rel)).map(f => ({ path: f.rel, size: f.size, mtime: seconds(f), sample: async () => {
          const s = await sample(f);
          if (j.silent.has(i)) throw new Error('the drive stopped answering');   // before it is written to
          return s;
        } })) }));
    } catch (_) { if (entries.length || !j.silent.has(i)) failed = true; }   // the other drive is still told
  }
  if (failed) a.failed = true;
}

async function answer(o) {
  const { source, destinations, results, options, tell, again } = o, known = o.known || [];
  if (!ofPanel(options) || results.some(r => r && r.canceled)) { drop(); return null; }
  if (switchedOff(options)) { drop(); return { off: true, known: known.concat(copiedAgain(filesOfResults(results), again)) }; }
  const j = job = job || Object.assign(newJob(), { failed: true });
  // It could not even begin. Without a file to look at (nothing copied) that is no fault.
  if (j.failed && !j.files.length) { j.files = filesOfResults(results); j.failed = j.files.length > 0; end(j); }
  let last = 0, card = false;                 // card: the last message was about the card
  const say = (now) => {
    last = now; card = !!j.again;
    tell(Object.assign({ sourceName: source.name, sourcePath: source.path, currentFile: j.now, errors: results.reduce((n, r) => n + (r.errors || 0), 0) },
      j.again ? { phase: 'check-card', copiedFiles: j.again.n, totalFiles: j.again.of, remainingFiles: j.again.of - j.again.n, bytes: Math.min(j.again.bytes, j.again.total), totalBytes: j.again.total }
        : { phase: 'check', copiedFiles: j.done, totalFiles: j.files.length, remainingFiles: j.files.length - j.done }));
  };
  j.step = () => { const now = Date.now(); if (j.shown && !j.skipped && (now - last >= limits.every || card !== !!j.again)) say(now); };
  const timer = setTimeout(() => { if (j.skipped) return; j.shown = true; say(Date.now()); }, limits.show);
  const unstable = new Set(results.flatMap(r => (r.errorList || []).filter(e => e && e.reread === 'other').map(e => e.file)));
  // The job stays until .offload.json is written: a drive can hang there too, and Skip has to work.
  try {
    try {
      await j.finished;
      await askAboutDamaged(j, j.files.filter(f => f.answer && f.answer.state === 'damaged' && !unstable.has(f.rel)), results, options);
    } catch (_) { j.failed = true; }
    end(j);
    const a = tally(j, unstable, known, again);
    takeOut(j, results);
    try { await remember(j, a, unstable, destinations, results); } catch (_) { a.failed = true; }
    return a;
  } finally { clearTimeout(timer); if (job === j) job = null; end(j); }
}

module.exports = { begin, answer, broken, skip, stop, endAll, drop, limits, running: () => children.size };
