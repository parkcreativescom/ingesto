// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Which folder the main copy goes to: the projects folder of the settings, or the
// second choice when the drive of the first is not connected (PLAN section 12). This
// is the only place that decides it. The panel shows the answer and never compares
// drives itself.
//
//   decider(D) -> { decide(prefs), last(prefs) }
//       decide: Promise of the answer, or null when no second choice is set: then the
//       projects folder is used as it always was, and no drive is asked anything
//       last: the answer decided last for these folders, else decide
//   answer: { folder, choice, first, second, refused, key }
//       folder   where the main copy goes, '' when nothing may start
//       choice   1 or 2, 0 when nothing may start
//       first, second   { folder, state, answered, name, mac }   state: 'here' |
//                'away' | 'nofolder' | 'like' (what is there only looks like a card);
//                answered: false for a 'here' that did not answer in time; name: the
//                drive for the words ("RAID", "this Mac"); as: "RAID 1" when it is
//                mounted under that name beside a folder left behind, or beside a card
//                of its name (byCard: true)
//       refused  why nothing may start, ''
//       key      the same for two answers that mean the same to the panel
//   readable(answer) -> the choices whose folder may be read for lists and numbers: the
//       one in use, and the other when it is connected and has answered
//   secondOf(prefs) -> the second choice, '' when it counts as not set
//   topLevel(folder) -> the folder when it is the top level of a volume there, a link to
//       one followed; else ''
//   likeCard(what, folder) -> the reason for a folder on a volume that looks like a card;
//       what: its name in Settings
//   driveName(folder), samePath(a, b), sameName(a, b)
//
// D, the disk calls (the tests give their own): lstat(p), stat(p) -> Promise;
// isCard(folder): 'card' when the volume whose top level is that folder is one for sure,
// 'like' when only what is on it makes it look like one, else ''; ms: the deadline. No
// call here waits on a drive synchronously. isCard does read, so it is only asked about a
// volume that has just answered.
'use strict';

const fs = require('fs');
const path = require('path');
const { settleWithin, VOLUME_PROBE_MS } = require('./io-deadline');

function sameName(a, b) { const n = (x) => String(x).normalize('NFC').toLowerCase(); return n(a) === n(b); }
function samePath(a, b) {
  const n = (p) => path.resolve(String(p)).replace(/[\\/]+$/, '').normalize('NFC');
  return n(a).toLowerCase() === n(b).toLowerCase();   // macOS and Windows ignore case
}
// volumes: where macOS mounts its drives (the tests have a folder of their own).
const disk = { lstat: (p) => fs.promises.lstat(p), stat: (p) => fs.promises.stat(p), ms: VOLUME_PROBE_MS, volumes: '/Volumes' };
// '/Volumes/RAID/FOOTAGE' -> 'RAID', '' for a folder that is not on a volume there.
function volumeOf(folder) {
  const f = path.resolve(String(folder || '/')), at = disk.volumes + '/';
  return f.startsWith(at) ? f.slice(at.length).split('/')[0] : '';
}
const isTop = (folder) => { const vol = volumeOf(folder); return !!vol && path.resolve(folder) === disk.volumes + '/' + vol; };
function topLevel(folder) {
  let r = folder; try { r = fs.realpathSync.native(folder); } catch (_) {}
  return [folder, r].find(isTop) || '';
}
const THIS_MAC = 'this Mac';
function driveName(folder) { return volumeOf(folder) || THIS_MAC; }

// The second choice counts only beside a first one, and not when it is that folder
// or the backup folder: one copy twice in one place is no choice.
function secondOf(prefs) {
  const p = prefs || {};
  if (!p.projectsRoot || !p.projectsRoot2) return '';
  if (samePath(p.projectsRoot2, p.projectsRoot) || (p.backupRoot && samePath(p.projectsRoot2, p.backupRoot))) return '';
  return p.projectsRoot2;
}

const notThere = (r) => !!r.err && (r.err.code === 'ENOENT' || r.err.code === 'ENOTDIR');

// The state of one folder. ask: one look per path in one decision, because two folders
// can be on one drive and a second question on a path under way has no answer.
async function folderState(folder, ask, D) {
  const vol = volumeOf(folder), out = { folder, state: 'here', answered: true, name: driveName(folder), mac: !vol };
  const inFolder = async () => {
    const f = await ask('stat', folder);
    // A drive that is slow or refuses the question is there: only a clear "no" counts.
    if (!f.v && !notThere(f)) out.answered = false;
    return notThere(f) || (f.v && !f.v.isDirectory()) ? 'nofolder' : 'here';
  };
  if (!vol) { out.state = await inFolder(); return out; }
  const at = disk.volumes + '/' + vol, v = await ask('lstat', at);
  if (notThere(v)) { out.state = 'away'; return out; }
  if (v.v && v.v.isSymbolicLink()) {
    // The Mac's own disk has a link there ("Macintosh HD"): always connected.
    out.name = THIS_MAC; out.mac = true;
    out.state = await inFolder(); return out;
  }
  // macOS mounts a drive whose place is taken beside it, as "RAID 1". Not a plain folder, a
  // link or a card of that name; one that does not answer is there.
  const beside = async (root) => {
    const as = at + ' 1', o = await ask('lstat', as);
    if (!notThere(o) && !(o.v && (o.v.isSymbolicLink() || (root.v && o.v.dev === root.v.dev) || (D.isCard && D.isCard(as) === 'card')))) out.as = vol + ' 1';
  };
  if (v.v) {
    // A plain folder left behind where a drive was mounted is on the Mac's own disk.
    const root = await ask('stat', '/');
    if (root.v && root.v.dev === v.v.dev) {
      out.state = 'away';
      await beside(root);
      return out;
    }
  }
  if (isTop(folder)) {
    // The drive's top level: there for whatever is mounted under that name, a card too.
    // What only looks like a card can be the drive: it is not away, and nothing goes there.
    const card = v.v && D.isCard ? D.isCard(folder) : '';
    if (card) out.state = card === 'like' ? 'like' : 'away';
    if (out.state === 'away') { await beside(await ask('stat', '/')); out.byCard = !!out.as; }
    out.answered = !!v.v;
    return out;
  }
  out.state = await inFolder();
  // The folder is not there because a card for sure has the drive's name: the drive is away.
  if (out.state === 'nofolder' && v.v && D.isCard && D.isCard(at) === 'card') { out.state = 'away'; await beside(await ask('stat', '/')); out.byCard = !!out.as; }
  return out;
}

const SECOND = 'second choice', PROJECTS = 'projects folder';
function likeCard(what, folder) {
  return 'The ' + what + ' ' + folder + ' looks like a card, so nothing is written there. If it is your drive, choose a folder on it in Settings, not the drive itself.';
}

// The table of the brief: the first and the second folder give the answer.
function pick(first, second) {
  const out = { folder: '', choice: 0, first, second, refused: '' };
  const base = (x) => path.basename(path.resolve(x.folder));
  const take = (x, n) => Object.assign(out, { folder: x.folder, choice: n });
  if (first.state === 'here') return take(first, 1);
  if (first.state === 'nofolder') {
    out.refused = (first.mac ? 'The projects folder ' + base(first) + ' is not on this Mac.' : first.name + ' is connected, but the folder ' + base(first) + ' is not on it.')
      + ' Choose the projects folder again in Settings.';
    return out;
  }
  if (first.as) { out.refused = first.name + ' is connected as ' + first.as + (first.byCard ? ', because a card has its name. Eject both, then plug in the drive first.' : ', so its folder is not where Settings has it. Restart the Mac.'); return out; }
  if (first.state === 'like') { out.refused = likeCard(PROJECTS, first.folder); return out; }
  if (second.state === 'here') return take(second, 2);
  if (second.state === 'nofolder') out.refused = first.name + ' is not connected, and the second choice ' + base(second) + ' was not found.';
  else if (second.state === 'like') out.refused = likeCard(SECOND, second.folder);
  // Both folders on one drive: it is named once.
  else out.refused = first.name === second.name ? first.name + ' is not connected.' : 'Neither ' + first.name + ' nor ' + second.name + ' is connected.';
  return out;
}

function choose(first, second) {
  const out = pick(first, second);
  // Whether the folder in use answered in time changes nothing on screen; the other one is
  // read for its numbers only when it did, so there it does.
  const part = (x) => [x.folder, x.state, x.folder === out.folder || x.answered];
  out.key = JSON.stringify([out.folder, out.choice, out.refused, part(first), part(second)]);
  return out;
}
function readable(d) { return d ? [d.first, d.second].filter(x => x.state === 'here' && (x.folder === d.folder || x.answered)) : []; }

function decider(over) {
  const D = Object.assign({}, disk, over || {});
  const keyOf = (p) => JSON.stringify([p.projectsRoot, secondOf(p), p.backupRoot]);
  let waiting = null, before = Promise.resolve(), newest = null;   // waiting: { key, answer }; newest: { key, d }
  async function look(prefs) {
    const asked = new Map();
    const ask = (how, p) => {
      const k = how + ':' + p;
      // Keys of its own: the volume list asks 'stat:' of the same paths, and a look that
      // shares its key would come back at once as "no answer".
      if (!asked.has(k)) asked.set(k, settleWithin('drive:' + k, () => D[how](p), D.ms));
      return asked.get(k);
    };
    const [a, b] = await Promise.all([prefs.projectsRoot, secondOf(prefs)].map(f => folderState(f, ask, D)));
    return choose(a, b);
  }
  // One decision runs and at most one waits for it. Whoever comes while one runs gets the
  // next one: the running one can have looked before the first drive was plugged in, and
  // nothing may go to the second choice then. Everybody who came meanwhile shares it,
  // unless the folders in the settings have changed since.
  async function decide(prefs) {
    if (!secondOf(prefs)) return null;
    const key = keyOf(prefs);
    if (!waiting || waiting.key !== key) {
      const mine = { key };
      mine.answer = before.then(() => { if (waiting === mine) waiting = null; return look(prefs); }).then((d) => { newest = { key, d }; return d; });
      waiting = mine;
      before = mine.answer.catch(() => {});
    }
    return waiting.answer;
  }
  async function last(prefs) {
    if (!secondOf(prefs)) return null;
    return newest && newest.key === keyOf(prefs) ? newest.d : decide(prefs);
  }
  return { decide, last };
}

module.exports = { decider, choose, readable, secondOf, driveName, topLevel, likeCard, PROJECTS, SECOND, samePath, sameName, disk };
