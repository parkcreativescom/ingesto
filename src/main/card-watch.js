// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Which mounted volumes are camera cards, and when one arrives or goes.
//
//   start({ getVolumes, onCard, onGone, onScan, enrich, ours, pollMs, probeMs, listMounts })
//                    the first refresh fills the baseline: cards already
//                    there at launch are listed, not announced. Then a poll
//                    every pollMs (3 s) catches a mount event that was missed.
//                    onScan: after every scan, once the list is up to date;
//                    ours(volume): a drive of the offloads, never listed
//   refresh()        after every mount event (main.js startVolumeWatch) and
//                    when the panel opens
//   stop()           ends the poll
//   current()        the cards mounted now
//   ownDrives()      the volumes left out of them because `ours` said so
//   isCard(volume)   the rule, exported for the tests
//
// Read-only: a card is looked at with readdir and stat, nothing else.
'use strict';

const fs = require('fs');
const path = require('path');
const { statWithin, settleWithin, _ioInFlight, VOLUME_PROBE_MS } = require('./io-deadline');

// The fallback poll. A card pulled while the /Volumes watcher missed it (or
// failed) stayed in the panel for hours (BRAVO, bp 2026-12-08). Each known
// card is asked with a deadline, never a synchronous stat: a yanked card can
// hang a synchronous call. A card gone or not answering leads to a refresh,
// whose scan decides (gone: dropped; not answering: not a card; both are
// announced). A new name in /Volumes leads to one as well (a missed mount).
const POLL_MS = 3000;
const PROBE_MS = 1000;
// The names under /Volumes, with a deadline; null when they cannot be read.
async function volumesNames(ms) {
  const r = await settleWithin('readdir:/Volumes', () => fs.promises.readdir('/Volumes'), ms);
  return r.timeout || r.err ? null : r.v.slice().sort().join('\n');
}

// Folders a camera or recorder leaves at the root of its card.
const CARD_DIRS = ['DCIM', 'PRIVATE', 'CONTENTS', 'XDROOT', 'BPAV', 'MISC'];

function hasAnyDir(root, names) {
  let entries;
  try { entries = fs.readdirSync(root); } catch (_) { return false; }
  const have = new Set(entries.map(n => String(n).toUpperCase()));
  return names.some(n => have.has(n));
}

// The built-in SD slot reports "Device Location: Internal", so volumes.js
// marks a card in it as a system volume (right for the full window's filter).
// Such a volume still counts as a card when it is its own mount under
// /Volumes (not the boot volume's link there) and looks like a card by its
// protocol or its folders.
function isSlotCard(v) {
  if (!/^\/Volumes\/[^/]+$/.test(String(v.path))) return false;
  try { if (fs.statSync(v.path).dev === fs.statSync('/').dev) return false; } catch (_) { return false; }
  return v.fsType === 'sdcard' || hasAnyDir(v.path, CARD_DIRS);
}

// Whether a volume holds one of the destinations (the project drives of the
// prefs): such a drive is never a card, whatever its folders look like while an
// offload is being copied onto it. roots: the configured root folders.
// Compared as samePath in main-drive.js does: macOS finds "Raid" on the drive "RAID", and
// an accent in either of its two forms.
const bare = (p) => String(p || '').replace(/\/+$/, '');
const plain = (p) => bare(p).normalize('NFC').toLowerCase();
function holdsDestination(volPath, roots) {
  const v = plain(volPath);
  if (!v) return false;
  return (roots || []).some(r => {
    const x = plain(r);
    return !!x && (x === v || x.startsWith(v + '/'));
  });
}

// A recorder the layout or a WAV header named is a card on any volume. The
// answer "Audio recorder" (sound and nothing else, no name) is only accepted
// on a volume that can be a card: the SD protocol, or removable USB under 2 TB.
// Otherwise any drive of podcasts or music without artwork would be offered.
const SOUND_ONLY_CAP = 2e12;
function unnamedRecorder(c) { return !!c && c.audio === true && c.brand === 'Audio recorder'; }
// removable: what diskutil says of the volume (card readers, sticks and disk
// images are "Removable", a portable SSD or hard disk "Fixed"); undefined when
// it did not say, then USB is taken as removable. Every USB drive has the USB
// protocol, so the protocol alone cannot tell a stick from a portable SSD.
function canBeCard(v) {
  if (v.fsType === 'sdcard') return true;
  if (Number(v.totalSize) > SOUND_ONLY_CAP) return false;
  if (v.removable === true) return true;
  if (v.removable === false) return false;
  return v.fsType === 'usb';
}
// "Removable Media: Removable" is true, "Fixed" false, anything else null.
function removableFrom(info) {
  const m = /Removable Media:\s+(\S+)/i.exec(String(info || ''));
  if (!m) return null;
  if (/^removable$/i.test(m[1])) return true;
  if (/^fixed$/i.test(m[1])) return false;
  return null;
}
// Puts `removable` on the volumes that need it: only those whose sound-only answer
// is the unnamed "Audio recorder", and those with a camera at the place of a folder of
// the settings (roots), where a drive with footage on it must be told from a card; also as
// "RAID 1", the name macOS gives the drive beside a folder left behind at its place. Not on
// the SD protocol: that is a card. ask(path) -> Promise<true|false|null>,
// asynchronous with its own deadline: this runs while a copy may be running.
async function markRemovable(vols, ask, roots) {
  return Promise.all((vols || []).map(async (v) => {
    if (!v || !v.camera || v.fsType === 'sdcard' || !(unnamedRecorder(v.camera) || holdsDestination(v.path, roots) || holdsDestination(bare(v.path).replace(/ 1$/, ''), roots))) return v;
    let r = null;
    try { r = await ask(v.path); } catch (_) { r = null; }
    if (typeof r === 'boolean') return Object.assign({}, v, { removable: r });
    // No answer in time, as from a drive that is spinning up: null, so that nothing takes it
    // for a card for sure (isSureCard). An unnamed recorder on USB is offered all the same.
    return unnamedRecorder(v.camera) ? v : Object.assign({}, v, { removable: null });
  }));
}

// The sign that a volume whose top level is a configured folder is that drive, and not
// a card mounted under its name: a project folder of this app on it. names: the
// projects to look for.
function hasProject(root, names, exists) {
  return (names || []).some(n => typeof n === 'string' && n && n !== '.' && n !== '..' && !/[\\/]/.test(n) && exists(path.join(root, n)));
}
// Any folder at the top level that this app has offloaded into: it holds the project's
// report or the camera memory. A folder's name alone is no proof here: sound mixers
// name a card's folder after the production, as the project is named.
const PROJECT_MARKS = ['.offload.json', 'INGESTO_report.html'];
function holdsOurProject(root) {
  let names = [];
  try { names = fs.readdirSync(root); } catch (_) { return false; }
  return names.some(n => !n.startsWith('.') && PROJECT_MARKS.some(m => fs.existsSync(path.join(root, n, m))));
}
// Whether a configured folder is on a card, where nothing may ever be written: it
// lies on the card being copied, or it is the top level of a volume that is listed as
// a card and has no project of this app on it. A folder below a drive's top level is
// not asked about. o: { card (its path), cards (the volumes that are cards) }.
function folderOnCard(root, o) {
  const real = (p) => { try { return fs.realpathSync.native(p); } catch (_) { return bare(p); } };
  const r = real(root);
  if (o.card && holdsDestination(real(o.card), [r])) return true;
  return (o.cards || []).some(c => c && c.path && real(c.path) === r) && !holdsOurProject(root);
}

// The volumes the card watch looks at, with the sound answer taken back from a
// drive the offloads go to: while its first roll is copied there it holds sound
// and nothing else, whatever the template calls the folders. A volume holds a
// destination when a configured folder is there on it now (a name alone, as for
// a drive not connected, proves nothing: a camera card may mount under it).
// A configured folder that is the drive's top level is there for whatever is
// mounted under that name, a recorder's card too: such a volume is the drive
// only when the project of an open offload is on it: once its reports are written, the
// recorder detection says no by itself. projects: the names of those projects.
// Only the audio answer goes; the volume stays in the list and isCard decides
// as before. exists: fs.existsSync, for the tests.
function dropDestinationSound(vols, roots, exists, projects) {
  const ex = exists || fs.existsSync;
  const list = (roots || []).filter(r => r);
  const isThere = (r, vp) => (plain(r) === plain(vp) ? hasProject(r, projects, ex) : ex(r));
  if (!list.length) return vols;
  // Only a volume that has the sound answer is asked (it was just read, so it
  // answers), and only for the folders under its path: a drive that has gone to
  // sleep must not block the main process at every scan.
  let changed = false;
  const out = (vols || []).map(v => {
    if (!v || !v.camera || !v.camera.audio) return v;
    const under = list.filter(r => holdsDestination(v.path, [r]));
    if (!under.some(r => isThere(r, v.path))) return v;
    changed = true;
    return Object.assign({}, v, { camera: null });
  });
  return changed ? out : vols;
}

// What the card watch is given: the volumes, the sound answer taken back from the
// drives the offloads go to, and `removable` on the volumes that need it.
async function watchedVolumes(o) {
  const vols = dropDestinationSound(await o.getVolumes(), o.roots, o.exists, o.projects);
  return markRemovable(vols, o.ask, o.roots);
}

function isCard(v) {
  if (!v || typeof v.path !== 'string' || !v.path) return false;
  if (v.isNetwork || v.isVirtual || v.unresponsive || v.hde) return false;
  if (v.isSystem) return isSlotCard(v);
  const seen = v.camera != null && !(unnamedRecorder(v.camera) && !canBeCard(v));
  return v.fsType === 'sdcard' || seen || hasAnyDir(v.path, CARD_DIRS);
}

// A volume of the list that is a card whatever its folders are called: on the SD protocol,
// or a camera or a recorder was recognised on one that can be a card. The others only look
// like one: a drive with a roll folder or a DCIM copied onto it names a camera too. Nor is
// one sure that was asked whether it is removable and gave no answer (null).
function isSureCard(v) { return v.fsType === 'sdcard' || (!!v.camera && !unnamedRecorder(v.camera) && v.removable !== null && canBeCard(v)); }
// One that only looks like a card and is a drive the offloads go to: a configured folder is
// on it now, or is its top level with a project of this app on it. The panel does not open
// for it.
function isOurDrive(v, roots) {
  return !isSureCard(v) && (roots || []).some(r => holdsDestination(v.path, [r]) && (plain(r) === plain(v.path) ? holdsOurProject(r) : fs.existsSync(r)));
}

const DEFAULTS = { getVolumes: async () => [], onCard: () => {}, onGone: () => {}, onScan: () => {}, enrich: null, ours: null,
  pollMs: POLL_MS, probeMs: PROBE_MS, listMounts: process.platform === 'darwin' ? volumesNames : null };
let opts = Object.assign({}, DEFAULTS);
let known = new Map();      // path -> volume, cards only
let own = [];               // what `ours` left out at the last scan
let baseline = false;
let running = null, again = false;
let pollTimer = null, polling = false, lastNames = null, pollGen = 0;

async function start(o) {
  stop();
  opts = Object.assign({}, DEFAULTS, o || {});
  known = new Map(); own = []; baseline = false; lastNames = null;
  await refresh();
  lastNames = await mountNames();
  const ms = Number(opts.pollMs) > 0 ? Number(opts.pollMs) : POLL_MS;
  pollTimer = setInterval(poll, ms);
  if (pollTimer.unref) pollTimer.unref();
}

function stop() {
  pollGen++;          // a poll already under way scans nothing after this
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

async function mountNames() {
  if (typeof opts.listMounts !== 'function') return null;
  try { return await opts.listMounts(Number(opts.probeMs) > 0 ? Number(opts.probeMs) : PROBE_MS); } catch (_) { return null; }
}

// One poll at a time, and none during a scan (the scan answers the same question).
async function poll() {
  if (polling || running) return;
  polling = true;
  const gen = pollGen;
  try {
    const ms = Number(opts.probeMs) > 0 ? Number(opts.probeMs) : PROBE_MS;
    const paths = [...known.keys()];
    const answers = await Promise.all(paths.map(p => statWithin(p, ms)));
    let look = answers.some(a => a.err);
    // A card that is only slow (a busy reader): its stat is still under way,
    // and the scan's own probe would share it and get no answer at once, so a
    // slow card would be announced gone. Wait for it, up to the scan's own
    // deadline; a card still silent then is looked at. On Linux the volume
    // list has no deadline of its own: a silent card is left to it.
    const slow = paths.filter((p, i) => answers[i].timeout).map(p => _ioInFlight.get('stat:' + p)).filter(Boolean);
    if (slow.length && process.platform !== 'linux') {
      let t = null;
      const late = new Promise(res => { t = setTimeout(() => res('late'), VOLUME_PROBE_MS); if (t.unref) t.unref(); });
      const all = Promise.all(slow).then(rs => rs.some(r => r && r.err) ? 'err' : 'ok');
      const r = await Promise.race([all, late]);
      clearTimeout(t);
      if (r !== 'ok') look = true;
    }
    const names = await mountNames();
    if (names != null) { if (lastNames != null && names !== lastNames) look = true; lastNames = names; }
    if (look && gen === pollGen) await refresh();
  } catch (_) {
  } finally { polling = false; }
}

async function scan() {
  let vols = [];
  try { vols = await opts.getVolumes(); } catch (_) { return; }
  const next = new Map(), mine = [];
  for (const v of (Array.isArray(vols) ? vols : [])) {
    if (!isCard(v)) continue;
    // A card in the built-in slot skipped the camera detection (system
    // volumes do); the caller may fill it in.
    let card = v;
    if (opts.enrich) { try { card = opts.enrich(v) || v; } catch (_) {} }
    if (opts.ours && opts.ours(card)) { mine.push(card); continue; }
    next.set(card.path, card);
  }
  const prev = known;
  known = next; own = mine;
  if (!baseline) { baseline = true; return; }
  for (const [p, v] of next) if (!prev.has(p)) { try { opts.onCard(v); } catch (_) {} }
  for (const p of prev.keys()) if (!next.has(p)) { try { opts.onGone(p); } catch (_) {} }
}

// One scan at a time; a mount event during a scan asks for one more after it.
async function refresh() {
  if (running) { again = true; return running; }
  running = (async () => {
    // Over in the same breath as the last look: who asks after that gets a scan of their own.
    try { do { again = false; await scan(); try { opts.onScan(); } catch (_) {} } while (again); }
    finally { running = null; }
  })();
  return running;
}

function current() { return [...known.values()]; }
function ownDrives() { return own.slice(); }

module.exports = { start, stop, refresh, current, ownDrives, isCard, isSureCard, isOurDrive, isSlotCard, holdsDestination, hasProject, folderOnCard, dropDestinationSound, markRemovable, watchedVolumes, removableFrom, canBeCard, CARD_DIRS, POLL_MS, PROBE_MS };
