// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Projects: the folders under the projects root (and the same name under the
// backup root) that the panel offloads into. Main process only. Reads the
// drives; writes nothing but the project folder itself (ensureProject) and
// its .offload.json (rememberCamera, rememberDamage, rememberBrought). Never touches a card: the card is only
// listed (card-days.js), read-only.
//
//   listProjects(root, historyEntries, away) -> [{ name, path, mtime }]   newest first,
//       at most 15. root: one folder or a list (the two choices for the main drive),
//       each name once; away: those of them that are not read, known by history only
//   projectNameOk(name, roots) -> bool   the one rule for a name the IPC looks up
//   projectState(projectPath, backupProjectPath, templates, more)
//       -> { days: { 'YYYY-MM-DD': n }, byLetter: { A: 2, S: 3 }, cameras: { 'Sony FX3': 'A' } }
//       more: { name, disk: [project folders], away: [project folders], history }, the
//       same project on the choice that is not used: read there, or from the history
//   rememberCamera(projectPath, label, letter) -> true
//   rememberDamage(projectPath, { roll, dayFolder, entries, answered, whole })   async
//       what the damage check of a roll found, into the project's .offload.json;
//       rollOf(relFolder) -> { roll, dayFolder } of a roll's folder in the project
//   rememberBrought(rollPath, rels, projectPath) -> [error text]   async
//       the checksum lists a card brings, into the .offload.json of the project the roll
//       lies in, before the first byte is copied
//   damagedOnCard(projects, fileList, cardPath) -> { lines, files }   async
//       lines: [{ project, roll, n }], one per roll with damaged files that are on this
//       card now. projects: [{ name, paths }]
//       files: [{ project, rel, size, mtimeSec, day, kind, what, roll, dayFolder }], those
//       files, each once per project; without the ones that have no date
//   knownByHistory(name, roots, historyEntries) -> bool   a plain name offloaded there before
//   ensureProject(roots, name, known, nameOk) -> [paths]   known: more roots whose folders name a
//       project; nameOk: the name was looked up in the history; throws with a message on refusal
//   cardVsProject(projectPaths, cardPath, rolloverHour, templates)   async
//       -> { perDay: { day: { media, ingested, onSomeDrives, damaged, rolls: [{ roll, dayFolder }] } },
//            totalMedia, totalIngested, totalOnSomeDrives,
//            skipKeysByDay: { day: ['rel|size|mtimeSec'] },
//            knownDamaged: [{ rel, size, mtimeSec, day, kind, what, roll, dayFolder }],
//            cleared: [{ rel, size, mtimeSec }],   an entry, but another roll has other bytes
//            cameraRolls: [{ letter, n, files, made }],   the camera rolls with files of this
//            card, the one with the most first, at a tie the newest
//            total: { files }, unread: { folders, files } }   every file this walk of the card
//            listed, and what it could not read (sentinel.js listAllFiles)
//
// Name rules, the roll from a volume name, the next Shooting Day and the free
// camera letter live in src/shared/offload-projects.js, shared with the panel.
'use strict';

const fs = require('fs');
const path = require('path');
const { writeFileAtomic, historyNames, listsAmong, isGeneration, ownLists, MANIFEST_MAX_BYTES } = require('./manifests');
const { RESUME_FILE } = require('./copy-io');
const { safeWriteTarget } = require('./source-lock');
const { scanRollsInDests } = require('./counter-scan');
const { cardFileList, fileSample } = require('./card-days');
const { manifestHashes, manifestNames } = require('./offload-report');
const { cleanProjectName } = require('../shared/offload-projects');
const { isSafeFolderName, makeRollMatcher, templateDepth, structuralLevelPatterns } = require('../shared/folder-names');
const { samePath, sameName } = require('./main-drive');
const { nameKey } = require('./util');

const MAX_PROJECTS = 15;
const MEMORY_FILE = '.offload.json';
const MEMORY_MAX_BYTES = 1024 * 1024;
// Day folders: 20261205_Day02. Case-insensitive so the _DAY folders of the
// early tests still parse; two or three digits for the day number.
const DAY_FOLDER = /^(\d{8})_Day(\d{2,3})/i;
// How deep a roll can sit under a project: Day/Camera_Media/A_CAM/A001 is 4.
// A little more for templates of the full window; the walk stops at a roll.
const ROLL_DEPTH = 6;

const hidden = (name) => name.startsWith('.') || name.startsWith('_');
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } }

// ── Names ───────────────────────────────────────────────────────────────────
// A folder already on a drive keeps the name it has, even one with a space or
// an accent (made in the Finder, or by the full window): it only has to be one
// plain folder name, so it cannot climb out of the root. A NEW name must be
// clean (letters, digits, _ and -), which is what the panel makes of a typed
// name. The list shows only names this rule accepts, so a project picked from
// it can always be looked up and offloaded into.
function plainFolderName(name) {
  return typeof name === 'string' && name === name.trim() && !hidden(name)
    && !/[\x00-\x1f\x7f]/.test(name) && isSafeFolderName(name);
}
function projectNameOk(name, roots) {
  if (typeof name !== 'string' || !name) return false;
  if (cleanProjectName(name) === name) return true;
  if (!plainFolderName(name)) return false;
  return (Array.isArray(roots) ? roots : [roots])
    .some(r => typeof r === 'string' && r && path.isAbsolute(r) && isDir(path.join(r, name)));
}

// Whether this Mac's history has a project of that name in one of these folders (the two
// choices for the main drive): then a plain folder name will do, its drive can be away.
function knownByHistory(name, roots, entries) {
  return plainFolderName(name) && (Array.isArray(entries) ? entries : []).some(h => ((h && h.dests) || []).some(d => {
    const p = String((d && d.path) || '').replace(/[\\/]+$/, '');
    return sameName(path.basename(p), name) && roots.some(r => samePath(path.dirname(p), r));
  }));
}

// ── The list ────────────────────────────────────────────────────────────────
// The folders on the drive, plus the projects the local history has offloaded
// into this root: a project whose drive is not attached right now still
// appears, under the name it had. The newer of the folder's date and the last
// offload decides the order.
function listProjects(root, historyEntries, away) {
  const byName = new Map();
  const add = (name, p, mtime) => {
    const key = name.normalize('NFC').toLowerCase();
    const cur = byName.get(key);
    if (!cur) byName.set(key, { name, path: p, mtime });
    else if (mtime > cur.mtime) cur.mtime = mtime;
  };
  const roots = (Array.isArray(root) ? root : [root]).filter(r => typeof r === 'string' && r && path.isAbsolute(r));
  if (!roots.length) return [];
  for (const r of roots) {
    // Its drive is away (a folder left behind there is not the drive) or gives no answer.
    if ((away || []).includes(r)) continue;
    let entries = [];
    try { entries = fs.readdirSync(r, { withFileTypes: true }); } catch (_) {}
    for (const e of entries) {
      if (!plainFolderName(e.name)) continue;
      const p = path.join(r, e.name);
      if (!e.isDirectory() && !(e.isSymbolicLink() && isDir(p))) continue;
      let mtime = 0;
      try { mtime = fs.statSync(p).mtimeMs; } catch (_) { continue; }
      add(e.name, p, mtime);
    }
  }
  for (const h of (Array.isArray(historyEntries) ? historyEntries : [])) {
    for (const d of ((h && Array.isArray(h.dests)) ? h.dests : [])) {
      if (!d || typeof d.path !== 'string' || !d.path) continue;
      const name = path.basename(d.path.replace(/[\\/]+$/, ''));
      const r = name && !hidden(name) && roots.find(x => samePath(path.dirname(d.path.replace(/[\\/]+$/, '')), x));
      if (!r) continue;
      // A name from the history whose folder is not here must be a clean one,
      // or the lookups would refuse it (see projectNameOk). With two choices for the main
      // drive (away is given) a plain one will do: see knownByHistory.
      if (!(away && plainFolderName(name)) && cleanProjectName(name) !== name && !byName.has(name.normalize('NFC').toLowerCase())) continue;
      add(name, path.join(r, name), Number(h.ts) || 0);
    }
  }
  return [...byName.values()]
    .sort((a, b) => b.mtime - a.mtime || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, MAX_PROJECTS);
}

// ── What a project holds ────────────────────────────────────────────────────
// 'YYYYMMDD' -> 'YYYY-MM-DD', or '' for a date that does not exist.
function dashedDay(compact) {
  const y = +compact.slice(0, 4), m = +compact.slice(4, 6), d = +compact.slice(6, 8);
  const t = new Date(y, m - 1, d);
  if (t.getFullYear() !== y || t.getMonth() !== m - 1 || t.getDate() !== d) return '';
  return compact.slice(0, 4) + '-' + compact.slice(4, 6) + '-' + compact.slice(6, 8);
}
function dayFoldersIn(root, into) {
  let names = [];
  try { names = fs.readdirSync(root); } catch (_) { return; }
  for (const n of names.sort()) {
    const m = DAY_FOLDER.exec(n);
    if (!m) continue;
    const day = dashedDay(m[1]);
    // The first folder seen for a date keeps it (main before backup).
    if (day && !(day in into) && isDir(path.join(root, n))) into[day] = parseInt(m[2], 10);
  }
}

// The camera letters the project remembers, from <project>/.offload.json.
function readMemory(projectPath) {
  try {
    const p = path.join(projectPath, MEMORY_FILE);
    const st = fs.statSync(p);
    if (!st.isFile() || st.size > MEMORY_MAX_BYTES) return null;
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    return (j && typeof j === 'object' && !Array.isArray(j)) ? j : null;
  } catch (_) { return null; }
}
function camerasOf(memory) {
  const out = {};
  const c = memory && memory.cameras;
  if (!c || typeof c !== 'object') return out;
  for (const [label, letter] of Object.entries(c)) {
    if (typeof letter === 'string' && /^[A-Z]$/.test(letter) && label.trim()) out[label] = letter;
  }
  return out;
}

// What this Mac's history has of a project on drives that are not read: every roll
// offloaded there counts, a stopped or failed one too, because its folder is on the drive.
function historyState(name, folders, entries) {
  const out = { days: {}, byLetter: {}, cameras: {} };
  if (!name || !folders.length) return out;
  const good = {};   // the dates with a roll that ended well: a roll stopped or failed can have had a wrong Day
  for (const e of (Array.isArray(entries) ? entries : [])) {
    const o = e && e.rec && e.rec.offload;
    if (!o || !sameName(o.project, name) || !(e.dests || []).some(d => d && typeof d.path === 'string' && folders.some(f => samePath(d.path, f)))) continue;
    const day = dashedDay(String(o.shootDate || '').replace(/-/g, '')), n = parseInt(o.dayNo, 10);
    // The lowest number of a date, as the folders on a drive give it, among those rolls first.
    const well = e.rec.rclass === 'r-ok';
    if (day && n > 0 && (well || !good[day]) && ((well && !good[day]) || !(out.days[day] <= n))) out.days[day] = n;
    if (day && n > 0 && well) good[day] = true;
    const r = /^([A-Z])(\d+)$/.exec(String(o.roll || ''));
    if (r && !(out.byLetter[r[1]] >= Number(r[2]))) out.byLetter[r[1]] = Number(r[2]);
    const label = String(e.rec.cam || '').trim().slice(0, 200);
    if (label && /^[A-Z]$/.test(o.cameraLetter || '')) out.cameras[label] = o.cameraLetter;
  }
  return out;
}

function projectState(projectPath, backupProjectPath, templates, more) {
  const x = more || {}, away = historyState(x.name, x.away || [], x.history);
  const roots = [projectPath, backupProjectPath].concat(x.disk || []).filter(p => typeof p === 'string' && p && isDir(p));
  const days = {};
  // Main and backup first: they keep their number for a date.
  for (const r of roots) dayFoldersIn(r, days);
  for (const [d, n] of Object.entries(away.days)) if (!(d in days)) days[d] = n;
  const tpls = (Array.isArray(templates) ? templates : [templates]).filter(t => typeof t === 'string' && t);
  const byLetter = roots.length && tpls.length ? scanRollsInDests(roots, tpls).byLetter : {};
  for (const [L, n] of Object.entries(away.byLetter)) if (!(byLetter[L] >= n)) byLetter[L] = n;
  // The main drive's memory first; the backup's fills in what it lacks.
  const cameras = Object.assign({}, away.cameras);
  for (const r of roots.slice().reverse()) Object.assign(cameras, camerasOf(readMemory(r)));
  return { days, byLetter, cameras };
}

// The letter given to a camera model in this project, so its next card gets
// it again. Only into a project folder that already exists; other keys of the
// file are kept.
function rememberCamera(projectPath, label, letter) {
  const l = String(letter || '').toUpperCase();
  const name = String(label == null ? '' : label).trim().slice(0, 200);
  if (!name || !/^[A-Z]$/.test(l)) throw new Error('A camera needs a name and a letter A to Z.');
  if (!isDir(projectPath)) throw new Error('The project folder does not exist: ' + projectPath);
  const mem = readMemory(projectPath) || {};
  const cameras = (mem.cameras && typeof mem.cameras === 'object' && !Array.isArray(mem.cameras)) ? mem.cameras : {};
  writeMemory(projectPath, Object.assign({}, mem, { v: 1, cameras: Object.assign({}, cameras, { [name]: l }) }));
  return true;
}
// A file above MEMORY_MAX_BYTES is not read again, and the camera letters in it would be
// lost: the oldest damaged files make room.
function writeMemory(projectPath, mem) {
  const text = (m) => JSON.stringify(m, null, 2) + '\n';
  let out = text(mem);
  while (Buffer.byteLength(out) > MEMORY_MAX_BYTES && Array.isArray(mem.damaged) && mem.damaged.length) {
    mem = Object.assign({}, mem, { damaged: mem.damaged.slice(Math.ceil(mem.damaged.length / 20)) });
    out = text(mem);
  }
  if (Buffer.byteLength(out) > MEMORY_MAX_BYTES) throw new Error(MEMORY_FILE + ' would grow too large');
  writeFileAtomic(path.join(projectPath, MEMORY_FILE), out);
}

// ── Damaged files ───────────────────────────────────────────────────────────
// .offload.json, `damaged`: [{ roll, dayFolder, path, size, mtime, kind, what, card, sample }],
// the newest last. A file the card gave other data for when it was read again has
// `readAgain: true` in place of `what`: the roll does not count as holding it.
const DAMAGED_MAX = 2000;
const nfc = (s) => String(s).normalize('NFC');
function damagedOf(memory) {
  return (memory && Array.isArray(memory.damaged) ? memory.damaged : []).filter(x => x && typeof x === 'object' && typeof x.path === 'string' && Number.isFinite(x.size) && Number.isFinite(x.mtime));
}
// The roll as rollFolders names it, from its folder in the project.
function rollOf(relFolder) {
  const segs = String(relFolder || '').split(/[\\/]/).filter(Boolean);
  return { roll: segs[segs.length - 1] || '', dayFolder: segs.find(s => DAY_FOLDER.test(s)) || '' };
}
// entries: the damaged files of the roll, without roll and dayFolder. answered: the paths
// the check has an answer for; what this roll had about them before is replaced. whole:
// the files it found whole and this drive has a good copy of, [{ path, size, mtime,
// sample() }]: an entry about the same file ends, whatever roll it is of.
async function rememberDamage(projectPath, o) {
  const same = (x, f) => nfc(x.path) === nfc(f.path) && x.size === f.size && Math.abs(x.mtime - f.mtime) <= MTIME_SLACK_SEC;
  const whole = new Map(o.whole.map(f => [nfc(f.path), f])), ended = new Map();   // path -> { file, sample }
  for (const x of damagedOf(readMemory(projectPath))) {
    const f = whole.get(nfc(x.path));
    if (f && same(x, f) && !ended.has(nfc(x.path))) ended.set(nfc(x.path), { f, sample: await f.sample() });
  }
  // Read again: a camera letter may have been written meanwhile. No wait from here on.
  if (!isDir(projectPath)) { if (!o.entries.length) return; throw new Error('The project folder does not exist: ' + projectPath); }
  const mem = readMemory(projectPath) || {}, old = damagedOf(mem), answered = new Set(o.answered.map(nfc));
  const kept = old.filter(x => {
    if (x.roll === o.roll && x.dayFolder === o.dayFolder && answered.has(nfc(x.path))) return false;
    const e = ended.get(nfc(x.path));
    return !(e && e.sample && e.sample === x.sample && same(x, e.f));
  });
  if (kept.length === old.length && !o.entries.length) return;
  const damaged = kept.concat(o.entries.map(e => Object.assign({ roll: o.roll, dayFolder: o.dayFolder }, e))).slice(-DAMAGED_MAX);
  writeMemory(projectPath, Object.assign({}, mem, { v: 1, damaged }));
}

// ── Lists a card brought ────────────────────────────────────────────────────
// .offload.json, `brought`: [{ folder, lists, others, more }], the newest last. A delivered
// roll that is copied brings the lists of the copy before it, and nothing in them says so;
// they never vouch for the new copy (vouchedEntries).
//   folder  the roll's folder in the project
//   lists   the paths those lists have in the roll, at any depth
//   others  the rolls of the project that had one of these manifests already, [{ folder, ino }]:
//           the roll that was delivered can be the project's own, and its lists go on vouching
//           for it. When the noted roll is not in its folder any more, it may be the one that
//           lies there now: then only the number of the folder on the drive (ino) tells
//   more    not all lists are named: every history below the folder is the card's. Above
//           BROUGHT_LISTS, or when the notes have no room left: then `lists` has only the
//           ones at the root of the roll
//   cut     not even all checksum lists at the root of the roll are named: each one there counts
//           as the card's. Its generations are always named, or there is no note
// The name of a manifest has its date and time in it, so it is known again in a roll whose
// folder has another name or place now. A note about a folder does no harm to another roll
// that has the folder later: that one's own manifests have other names. A version of the app
// that does not know the field leaves it as it is.
const BROUGHT_LISTS = 2000, BROUGHT_FEW = 200, BROUGHT_MAX_BYTES = 400 * 1024;
const leaf = (rel) => rel.slice(rel.lastIndexOf('/') + 1);
const relOf = (root, p) => nfc(path.relative(root, p).split(path.sep).join('/'));
const inoOf = (p) => { try { return fs.statSync(p).ino; } catch (_) { return 0; } };
const manifestKeys = (lists) => new Set(lists.filter(isGeneration).map(l => nameKey(leaf(l))));
function broughtOf(memory) {
  const strings = (v) => (Array.isArray(v) ? v : []).filter(x => typeof x === 'string');
  return (memory && Array.isArray(memory.brought) ? memory.brought : []).filter(x => x && typeof x === 'object' && typeof x.folder === 'string' && Array.isArray(x.lists))
    .map(x => { const lists = strings(x.lists); return { folder: nameKey(x.folder), at: [x.folder, lists.find(isGeneration) || ''], more: x.more === true, cut: x.cut === true,
      others: new Map((Array.isArray(x.others) ? x.others : []).filter(o => o && typeof o.folder === 'string').map(o => [nameKey(o.folder), o.ino])), manifests: manifestKeys(lists), rest: new Set(lists.filter(l => !isGeneration(l)).map(l => nameKey(leaf(l)))) }; });
}
// What the notes say about the lists of one roll. history() is asked first: a manifest that
// is noted tells which notes are about this roll, and so whose the lists beside it are.
function broughtTo(notes, root, rel) {
  const key = nameKey(rel), own = (n) => n.others.has(key) && (fs.existsSync(path.join(root, ...n.at)) || n.others.get(key) === inoOf(path.join(root, rel)));
  const mine = notes.filter(n => !own(n)), about = new Set(mine.filter(n => n.folder === key));
  return {
    history(name) {
      const hit = mine.filter(n => n.manifests.has(nameKey(name)) || (n.more && key.startsWith(n.folder + '/')));
      for (const n of hit) about.add(n);
      return hit.length > 0;
    },
    list: (name) => [...about].some(n => n.cut || n.rest.has(nameKey(name))),
  };
}
// rels: the files of the card by their path in the roll. projectPath: the project of a roll
// from the panel. A roll from the full window can lie in a project too: each folder above it
// that has our file gets the note, and one that has none gets no new file. On an error the
// copy goes on: then only the card in the reader tells whose a list is.
async function rememberBrought(rollPath, rels, projectPath) {
  const among = listsAmong(rels).map(nfc), errors = [];
  if (!among.length) return errors;
  // What is cut is cut from the end: the generations at the root of the roll come first, since
  // one that is not named would pass for ours, then the lists beside them.
  const level = (l) => l.split('/').length, atRoot = (l) => level(l) === (isGeneration(l) ? 2 : 1), own = among.filter(l => isGeneration(l) && atRoot(l));
  const root0 = own.concat(among.filter(l => !isGeneration(l) && atRoot(l))), lists = root0.concat(among.filter(l => !atRoot(l)));
  const first = (n, more) => { if (own.length > n) throw new Error('too many lists to note'); return Object.assign({ lists: lists.slice(0, n) }, more && { more }, root0.length > n && { cut: true }); };
  const few = Math.min(BROUGHT_FEW, root0.length);
  const roots = projectPath ? [projectPath] : [], keys = manifestKeys(lists);
  for (let d = path.dirname(rollPath), i = 0; i < ROLL_DEPTH && d !== path.dirname(d); d = path.dirname(d), i++) {
    try { if (!roots.some(r => samePath(r, d)) && fs.lstatSync(path.join(d, MEMORY_FILE)).isFile()) roots.push(d); } catch (_) {}
  }
  for (const root of roots) {
    try {
      const folder = relOf(root, rollPath), key = nameKey(folder), others = [], alive = new Set();
      for (const r of await rollFolders(root)) {
        const rel = relOf(root, r.path), has = (await fs.promises.readdir(path.join(r.path, 'ascmhl')).catch(() => [])).map(nameKey);
        for (const n of has) alive.add(n);
        if (nameKey(rel) !== key && !nameKey(rel).startsWith(key + '/') && has.some(n => keys.has(n))) others.push({ folder: rel, ino: inoOf(r.path) });
      }
      // Read now, and no wait from here on: a camera letter may have been written meanwhile.
      const mem = readMemory(root), file = path.join(root, MEMORY_FILE);
      if (!mem && fs.existsSync(file)) throw new Error(MEMORY_FILE + ' cannot be read');
      const note = Object.assign({ folder }, first(BROUGHT_LISTS, lists.length > BROUGHT_LISTS), others.length && { others });
      let brought = mem && Array.isArray(mem.brought) ? mem.brought : [];
      // The same card into the same folder, as a resume does: the note is there.
      // In any order: an earlier version had another one.
      const sorted = (ls) => JSON.stringify(ls.slice().sort());
      const noted = (n) => brought.some(x => x && x.folder === folder && Array.isArray(x.lists) && (!n.more || x.more === true) && (!n.cut || x.cut === true) && sorted(x.lists) === sorted(n.lists));
      if (noted(note) || (own.length <= few && noted(first(few, true)))) continue;
      brought = brought.concat(note);
      const size = () => Buffer.byteLength(JSON.stringify(brought, null, 2));
      // Too many: the ones whose roll is not in the project any more go.
      if (size() > BROUGHT_MAX_BYTES) brought = brought.filter(x => x === note || (x && typeof x.folder === 'string' && (fs.existsSync(path.join(root, x.folder)) || broughtOf({ brought: [x] }).some(n => [...n.manifests].some(m => alive.has(m))))));
      // Still too many: the short note, which has a little room of its own.
      if (size() > BROUGHT_MAX_BYTES) Object.assign(note, first(few, true));
      if (size() > BROUGHT_MAX_BYTES * 1.5) throw new Error('too many lists to note');
      writeMemory(root, Object.assign({}, mem, { v: 1, brought }));
    } catch (e) { errors.push(root + ': ' + ((e && e.message) || e)); }
  }
  return errors;
}

// The sample of a file that is there and cannot be read.
const UNREAD = /^err:(?!(ENOENT|ENXIO|ENODEV)$)/;
// Every card starts with a new project, so this is asked over all of them, by path, size,
// date and sample, whatever is on the screen. A project's drives are read together: an
// entry can have ended on one of them only. The files are for the result, which says what
// the setup says: rel, size, date and day as the card's list has them, so that a skip key
// fits. A file that several rolls or both drives have an entry for is named by the first. One
// without a date is copied with every offload: it does not stay on the card. A file that fits
// by path, size and date and cannot be read now is named too; one that is gone, because the
// card was pulled meanwhile, is not.
async function damagedOnCard(list, fileList, cardPath) {
  const card = new Map(fileList.map(f => [nfc(f.rel) + '|' + f.size, f])), samples = new Map(), out = [], files = [];
  for (const p of list) {
    const rolls = new Map(), named = new Set();   // day folder + roll -> its files on this card; all of them
    for (const x of p.paths.flatMap(dir => damagedOf(readMemory(dir)))) {
      const f = x.readAgain ? null : card.get(nfc(x.path) + '|' + x.size);
      if (!f || !x.sample || Math.abs(f.mtimeSec - x.mtime) > MTIME_SLACK_SEC) continue;
      if (!samples.has(f.rel)) samples.set(f.rel, await fileSample(path.join(cardPath, f.rel)));
      if (samples.get(f.rel) !== x.sample && !UNREAD.test(samples.get(f.rel))) continue;
      const k = x.dayFolder + '|' + x.roll;
      if (!rolls.has(k)) { rolls.set(k, new Set()); out.push({ project: p.name, roll: String(x.roll), files: rolls.get(k) }); }
      rolls.get(k).add(f.rel);
      if (!f.day || named.has(f.rel)) continue;
      named.add(f.rel);
      files.push({ project: p.name, rel: f.rel, size: f.size, mtimeSec: f.mtimeSec, day: f.day, kind: x.kind, what: x.what, roll: x.roll, dayFolder: x.dayFolder });
    }
  }
  return { lines: out.map(r => ({ project: r.project, roll: r.roll, n: r.files.size })), files };
}

// The project folder on every root. A root that is not there is refused, not
// created: an unplugged drive's mount point would otherwise become a folder on
// the system disk, and the offload would land there. Everything is checked
// before anything is made, so with the backup drive unplugged nothing is made
// on the main drive either: the operator plugs it in, or removes the backup
// folder in Settings to offload to the main drive alone (fail closed, on
// purpose: a run that silently drops the backup is one copy, not two).
function ensureProject(roots, name, known, nameOk) {
  const n = typeof name === 'string' ? name : '';
  const list = (Array.isArray(roots) ? roots : [roots]).filter(r => typeof r === 'string' && r);
  if (!list.length) throw new Error('No projects folder is set.');
  if (!nameOk && !projectNameOk(n, list.concat(known || []))) throw new Error('Not a usable project name: "' + n + '". Use letters, digits, _ and -.');
  const uniq = [];
  for (const r of list) if (!uniq.some(u => samePath(u, r))) uniq.push(r);
  for (const r of uniq) {
    if (!path.isAbsolute(r)) throw new Error('Not a full path: ' + r);
    if (!isDir(r)) throw new Error('This folder is not available: ' + r + '. Is the drive connected?');
    const p = path.join(r, n);
    if (fs.existsSync(p) && !isDir(p)) throw new Error('A file has the project name: ' + p);
  }
  return uniq.map(r => {
    const p = path.join(r, n);
    safeWriteTarget(p);
    fs.mkdirSync(p, { recursive: true });
    // The mark of this app, on the drive before the first roll: one cut short leaves no
    // report, and the drive would be taken for a recorder's card (card-watch.js folderOnCard).
    const mark = path.join(p, MEMORY_FILE);
    try { if (!fs.existsSync(mark)) writeFileAtomic(mark, JSON.stringify({ cameras: {} }, null, 2) + '\n'); } catch (_) {}
    return p;
  });
}

// ── Already offloaded? ──────────────────────────────────────────────────────
// Every file an ASC MHL history lists: [{ rel, size, mtimeSec }]. The size and
// the modification date (to the second, as the engine writes it) are what tell
// a file from another card with the same name apart: cameras restart their
// numbering after a format, and two takes can be the same length.
// manifests.readAscMhlRels reads the paths only.
function unescapeXml(s) {
  return s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
function parseAscMhl(xml) {
  const out = [];
  const re = /<path\b([^<>]*)>([^<]*)<\/path>/g;   // no "<" in it, or a broken file takes minutes
  let m;
  while ((m = re.exec(xml))) {
    const sz = /\bsize="(\d+)"/.exec(m[1]);
    const lm = /\blastmodificationdate="([^"]+)"/.exec(m[1]);
    if (!sz || !lm) continue;   // a folder entry, or nothing to compare a card file with
    const t = Date.parse(lm[1]);
    if (!Number.isFinite(t)) continue;
    const rel = unescapeXml(m[2].trim()).replace(/\\/g, '/').normalize('NFC');
    if (rel) out.push({ rel, size: Number(sz[1]), mtimeSec: Math.floor(t / 1000) });
  }
  return out;
}
// Parsed manifests, kept while the file is unchanged (same size and date), so
// switching projects or checking the card again does not parse them again.
const MHL_CACHE_MAX = 20000;
const mhlCache = new Map();   // file path -> { size, mtimeMs, entries }
// ours(name, stat): the entries of a list it says no to have `foreign: true`.
async function readAscMhlEntries(rollPath, ours) {
  const out = [];
  const dir = path.join(rollPath, 'ascmhl');
  let names; try { names = await fs.promises.readdir(dir); } catch (_) { return out; }
  for (const n of names) {
    if (!/\.mhl$/i.test(n)) continue;
    const fp = path.join(dir, n);
    try {
      const st = await fs.promises.stat(fp);
      if (!st.isFile() || st.size > MANIFEST_MAX_BYTES) continue;
      let c = mhlCache.get(fp);
      if (!c || c.size !== st.size || c.mtimeMs !== st.mtimeMs) {
        c = { size: st.size, mtimeMs: st.mtimeMs, entries: parseAscMhl(await fs.promises.readFile(fp, 'utf8')) };
        if (mhlCache.size >= MHL_CACHE_MAX) mhlCache.clear();
        mhlCache.set(fp, c);
      }
      const foreign = !!ours && !ours(n, st);
      for (const e of c.entries) out.push(foreign ? Object.assign({ foreign }, e) : e);
    } catch (_) {}
  }
  return out;
}
// The files a roll vouches for: those in a list this app made for it (ownLists). The ASC MHL
// history a card brought names files nobody has compared here, so an entry of it counts only
// when our checksum list or MHL has the file too. A roll that was stopped, and still has its
// marker, vouches for nothing: it is resumed or copied again.
// roll: { path }; gets `ours`, for the hashes of its newest generation (hashOf). notes: what
// the project has noted about lists that came with a card (rememberBrought).
async function vouchedEntries(roll, root, cardPath, onCard, notes) {
  const rollPath = roll.path;
  try { await fs.promises.lstat(path.join(rollPath, RESUME_FILE)); return []; } catch (e) { if (e.code !== 'ENOENT') return []; }
  const own = ownLists(rollPath, cardPath, onCard, broughtTo(notes, root, relOf(root, rollPath))), all = await readAscMhlEntries(rollPath, own.history);
  roll.ours = own.history;
  if (!all.some(e => e.foreign)) return all;
  const listed = await own.lists();
  return all.filter(e => !e.foreign || listed.has(e.rel));
}

// The rolls under a project: every folder holding an ascmhl history, whatever
// template made it (a roll offloaded from the full window counts too). The
// walk does not go into a roll: below it is the card's own tree. Nor into one that was
// stopped: a history in there is the card's.
async function rollFolders(root) {
  const out = [];
  async function walk(dir, depth, rel) {
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (_) { return; }
    if (rel && entries.some(e => e.name === RESUME_FILE)) return;
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'ascmhl') continue;
      const p = path.join(dir, e.name);
      const r = rel ? rel + '/' + e.name : e.name;
      let hasMhl = false;
      try { hasMhl = (await fs.promises.stat(path.join(p, 'ascmhl'))).isDirectory(); } catch (_) {}
      if (hasMhl) {
        const day = r.split('/').find(s => DAY_FOLDER.test(s)) || '';
        out.push({ path: p, roll: e.name, dayFolder: day });
      } else if (depth < ROLL_DEPTH) await walk(p, depth + 1, r);
    }
  }
  await walk(root, 1, '');
  return out;
}

// The card against the project: for each recording date, how many media
// files are already in a roll of the project, and which rolls hold them. A
// file is in a roll when one of the roll's ASC MHL lists the same relative
// path, size and modification date (1 s of slack for FAT cards), and the
// roll still holds a file of that size there. The roll folder is an exact
// copy of the card, so the card's relative path is the manifest's.
//
// projectPaths are the project folders of ONE run (main, backup): a file
// counts as already offloaded only when it is on every one of them, because
// skipKeys leave a file out of the whole run, on every destination. A folder
// that does not exist yet holds nothing. A file on some of the drives only is
// counted in onSomeDrives, and copied again with the new roll.
//
// A roll vouches only for the files in a list this app made for it, never by the history its
// card brought, and not while it is unfinished (vouchedEntries).
//
// A roll counts only when it is a copy of this card: up to three of its
// matched files (the largest) are compared with the card's by a sample of
// their bytes (card-days.js fileSample), since name, size and date alone do
// not tell two Rode transmitters apart (review C1).
//
// Damaged files (.offload.json): a roll whose file the card gave other data for later does
// not count for that file. A damaged file is no proof that a roll is of another card, since
// a reader can give it whole: it is left out of the samples while the roll has others. A
// file counts as known to be damaged when on one of the drives every roll that holds it
// has an entry for it, or holds the same bytes as one that has: a roll made before there
// was a check, with the switch off or with Skip has none. That goes by the hashes in the
// manifests, never by the sample, which passes over the beginning of a file. knownDamaged
// names a file that is on some of the drives only as well: with its date not ticked it
// stays on the card like the others.
//
// cleared names the files with an entry that are not known to be damaged, because a roll
// without one provably holds other bytes than every roll that has one: both manifests have a
// hash of the same kind, and they differ. A roll can have two (xxHash64 and MD5). Without a
// common kind nothing is proved, and the file is in neither list.
//
// cameraRolls is for the letter of a card that comes back: a roll says whose card this is
// on one of the drives already, and with a damaged file too. templates: the camera and the
// sound template; a roll is known by its folder as projectState knows it. S is sound.
//
// skipKeys are the engine's own keys (engine.js scanCard), for "Copy only
// what is new". Media files only: sidecars are small and copied again with
// the new roll. Reads only; async, so the main process stays responsive
// while big projects are read.
const MTIME_SLACK_SEC = 1;
async function cardVsProject(projectPaths, cardPath, rolloverHour, templates) {
  const roots = [];
  for (const p of (Array.isArray(projectPaths) ? projectPaths : [projectPaths])) {
    if (typeof p === 'string' && p && path.isAbsolute(p) && !roots.some(r => samePath(r, p))) roots.push(p);
  }
  // Per root: roll + 'rel|size' -> the entry of a damaged file
  const rollKey = (r) => r.dayFolder + '|' + r.roll + '|';
  const hurt = roots.map(root => new Map(damagedOf(readMemory(root)).map(x => [rollKey(x) + nfc(x.path) + '|' + x.size, x])));
  const entryOf = (i, r, f) => {
    const x = hurt[i].size ? hurt[i].get(rollKey(r) + nfc(f.rel) + '|' + f.size) : null;
    return x && Math.abs(x.mtime - f.mtimeSec) <= MTIME_SLACK_SEC ? x : null;
  };
  // Per root: 'rel|size' -> [{ mtimeSec, roll }]
  const known = [], onCard = roots.length ? await historyNames(cardPath) : null;
  for (const root of roots) {
    const map = new Map(), notes = broughtOf(readMemory(root));
    known.push(map);
    for (const r of (isDir(root) ? await rollFolders(root) : [])) {
      for (const e of await vouchedEntries(r, root, cardPath, onCard, notes)) {
        const k = e.rel + '|' + e.size;
        let list = map.get(k);
        if (!list) { list = []; map.set(k, list); }
        list.push({ mtimeSec: e.mtimeSec, roll: r });
      }
      await new Promise(res => setImmediate(res));
    }
  }
  // The rolls on one root that hold this card file, checked on the disk.
  async function holders(map, f, relNfc) {
    const out = [];
    for (const c of (map.get(relNfc + '|' + f.size) || [])) {
      if (Math.abs(c.mtimeSec - f.mtimeSec) > MTIME_SLACK_SEC) continue;
      try {
        const st = await fs.promises.stat(path.join(c.roll.path, f.rel));
        if (st.isFile() && st.size === f.size) out.push(c.roll);
      } catch (_) {}
    }
    return out;
  }
  // Pass 1: by path, size and date. Every media file of the card with the
  // rolls that seem to hold it, per drive.
  const unread = { folders: 0, files: 0 }, listed = cardFileList(cardPath, rolloverHour, unread);
  const mediaFiles = listed.filter(f => f.media && f.day);
  const matched = [];
  const byRoll = new Map();   // drive index + roll folder -> [card file]
  const damagedIn = new Map();   // the same -> the ones of them that have an entry
  for (const f of mediaFiles) {
    const relNfc = f.rel.normalize('NFC');
    const found = [];
    for (let i = 0; i < known.length; i++) {
      const h = (roots.length ? await holders(known[i], f, relNfc) : []).filter(r => !(entryOf(i, r, f) || {}).readAgain);
      found.push(h);
      for (const r of h) { const k = i + '|' + r.path; const m = entryOf(i, r, f) ? damagedIn : byRoll; if (!m.has(k)) m.set(k, []); m.get(k).push(f); }
    }
    matched.push({ f, found });
  }
  // Pass 2: a roll counts as holding this card's files only when it is a copy
  // of this card. Two transmitters write files of one name, size and end
  // second, so the bytes are looked at: up to three of the matched files of a
  // roll (the largest) against their samples on the card. One that differs or
  // cannot be read: none of the roll's matches count, on that drive.
  for (const [k, files] of damagedIn) if (!byRoll.has(k)) byRoll.set(k, files);
  const bad = new Set();
  const cardSample = new Map();
  for (const [k, files] of byRoll) {
    const rollPath = k.slice(k.indexOf('|') + 1);
    for (const f of files.slice().sort((a, b) => b.size - a.size).slice(0, 3)) {
      if (!cardSample.has(f.rel)) cardSample.set(f.rel, await fileSample(path.join(cardPath, f.rel)));
      const a = cardSample.get(f.rel), b = await fileSample(path.join(rollPath, f.rel));
      if (a !== b || a.startsWith('err:') || b.startsWith('err:')) { bad.add(k); break; }
    }
  }
  // Read for the few files that need it only, and once per roll. manifestHashes blocks:
  // the drive is asked first in the way that does not, so one that hangs holds this check
  // as it does everywhere above, and not the app.
  const hashes = new Map();   // roll folder -> manifestHashes
  const hashOf = async (r, f) => {
    if (!hashes.has(r.path)) {
      const dir = path.join(r.path, 'ascmhl'), newest = manifestNames(await fs.promises.readdir(dir).catch(() => [])).pop();
      // The hashes of a generation the card brought are not those of these copies: none then.
      const st = newest ? await fs.promises.stat(path.join(dir, newest)).catch(() => null) : null;
      hashes.set(r.path, st && r.ours(newest, st) ? manifestHashes(r.path) : new Map());
    }
    return hashes.get(r.path).get(nfc(f.rel)) || {};
  };
  const compared = (x) => (x.hash ? x.algo + ':' + x.hash.toLowerCase() : '');
  const differ = (a, b) => {
    const kinds = (x) => Object.assign({}, x.md5 && { md5: x.md5 }, x.hash && { [x.algo]: x.hash }), p = kinds(a), q = kinds(b);
    return Object.keys(p).some(k => q[k] && p[k].toLowerCase() !== q[k].toLowerCase());
  };
  // x: the entry that makes the file a damaged one on this drive, if one does. other: a
  // roll without an entry holds other bytes than all that have one.
  const damagedOn = async (i, h, f) => {
    const l = h.map(r => entryOf(i, r, f)), x = l.find(Boolean);
    if (!x || l.every(Boolean)) return { x };
    const all = [];
    for (const r of h) all.push(await hashOf(r, f));
    const hurtOnes = all.filter((v, n) => l[n]), damaged = new Set(hurtOnes.map(compared).filter(Boolean));
    if (all.every((v, n) => l[n] || damaged.has(compared(v)))) return { x };
    return { other: all.some((v, n) => !l[n] && hurtOnes.every(d => differ(v, d))) };
  };
  const kinds = (templates || []).filter(t => typeof t === 'string' && t).map(t => ({ roll: makeRollMatcher(t), depth: templateDepth(t), levels: structuralLevelPatterns(t) }));
  const cameras = new Map(), cameraOf = new Map();   // folder in the project, the same on both drives, and roll -> { letter, n, files, on: rolls }, or null
  const cameraRoll = (root, r) => {
    if (cameraOf.has(r)) return cameraOf.get(r);
    const rel = relOf(root, r.path), key = nameKey(rel), segs = rel.split('/'), name = segs[segs.length - 1];
    if (!cameras.has(key)) {
      const x = kinds.filter(k => segs.length <= k.depth && !k.levels.some(rx => rx.test(name))).map(k => k.roll.extract(name)).find(Boolean);
      cameras.set(key, x && x.letter !== 'S' ? { letter: x.letter, n: x.n, files: 0, on: [] } : null);
    }
    const c = cameras.get(key);
    if (c) c.on.push(r);
    cameraOf.set(r, c);
    return c;
  };
  const perDay = {}, skipKeysByDay = {}, rollsSeen = {}, knownDamaged = [], cleared = [];
  let totalMedia = 0, totalIngested = 0, totalOnSomeDrives = 0;
  for (const { f, found: all } of matched) {
    const d = perDay[f.day] || (perDay[f.day] = { media: 0, ingested: 0, onSomeDrives: 0, damaged: 0, rolls: [] });
    if (!skipKeysByDay[f.day]) { skipKeysByDay[f.day] = []; rollsSeen[f.day] = new Set(); }
    d.media++; totalMedia++;
    if (!roots.length) continue;
    const found = all.map((h, i) => h.filter(r => !bad.has(i + '|' + r.path)));
    const onDrives = found.filter(h => h.length).length;
    if (onDrives === 0) continue;
    for (const c of new Set(found.flatMap((h, i) => h.map(r => cameraRoll(roots[i], r))))) if (c) c.files++;
    let x, other = false;
    for (let i = 0; i < found.length && !x; i++) { const r = await damagedOn(i, found[i], f); x = r.x; other = other || !!r.other; }
    if (x) knownDamaged.push({ rel: f.rel, size: f.size, mtimeSec: f.mtimeSec, day: f.day, kind: x.kind, what: x.what, roll: x.roll, dayFolder: x.dayFolder });
    else if (other) cleared.push({ rel: f.rel, size: f.size, mtimeSec: f.mtimeSec });
    if (onDrives < roots.length) { d.onSomeDrives++; totalOnSomeDrives++; continue; }
    d.ingested++; totalIngested++;
    skipKeysByDay[f.day].push(`${f.rel}|${f.size}|${f.mtimeSec}`);
    if (x) d.damaged++;
    for (const h of found) for (const r of h) {
      const k = r.roll + '|' + r.dayFolder;
      if (!rollsSeen[f.day].has(k)) { rollsSeen[f.day].add(k); d.rolls.push({ roll: r.roll, dayFolder: r.dayFolder }); }
    }
  }
  for (const d of Object.values(perDay)) {
    d.rolls.sort((a, b) => (a.roll < b.roll ? -1 : a.roll > b.roll ? 1 : 0));
  }
  // When a roll was made: the date in the name of its first manifest of ours. That stays when
  // a project is copied to another drive, the dates of files and folders may not.
  const cameraRolls = [];
  for (const { letter, n, files, on } of [...cameras.values()].filter(Boolean)) {
    const made = [];
    for (const r of on) {
      const dir = path.join(r.path, 'ascmhl');
      for (const name of await fs.promises.readdir(dir).catch(() => [])) {
        const m = /_(\d{4}-\d{2}-\d{2}_\d{6}Z)\.mhl$/.exec(name), st = m && await fs.promises.stat(path.join(dir, name)).catch(() => null);
        if (st && r.ours(name, st)) made.push(m[1]);
      }
    }
    cameraRolls.push({ letter, n, files, made: made.sort()[0] || '' });
  }
  cameraRolls.sort((a, b) => b.files - a.files || (a.made < b.made ? 1 : a.made > b.made ? -1 : b.n - a.n));
  return { perDay, totalMedia, totalIngested, totalOnSomeDrives, skipKeysByDay, knownDamaged, cleared, cameraRolls, total: { files: listed.length }, unread };
}

module.exports = { listProjects, projectNameOk, knownByHistory, projectState, rememberCamera, rememberDamage, rememberBrought, rollOf, damagedOnCard, ensureProject, cardVsProject,
  readAscMhlEntries, rollFolders, DAY_FOLDER, MAX_PROJECTS };
