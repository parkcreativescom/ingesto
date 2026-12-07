// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Which mounted volumes are camera cards, and when one arrives or goes.
//
//   start({ getVolumes, onCard, onGone, enrich })  the first refresh fills the
//                    baseline: cards already there at launch are listed, not
//                    announced
//   refresh()        after every mount event (main.js startVolumeWatch)
//   current()        the cards mounted now
//   isCard(volume)   the rule, exported for the tests
//
// Read-only: a card is looked at with readdir and stat, nothing else.
'use strict';

const fs = require('fs');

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

function isCard(v) {
  if (!v || typeof v.path !== 'string' || !v.path) return false;
  if (v.isNetwork || v.isVirtual || v.unresponsive || v.hde) return false;
  if (v.isSystem) return isSlotCard(v);
  return v.fsType === 'sdcard' || v.camera != null || hasAnyDir(v.path, CARD_DIRS);
}

let opts = { getVolumes: async () => [], onCard: () => {}, onGone: () => {}, enrich: null };
let known = new Map();      // path -> volume, cards only
let baseline = false;
let running = null, again = false;

async function start(o) {
  opts = Object.assign({}, opts, o || {});
  known = new Map(); baseline = false;
  await refresh();
}

async function scan() {
  let vols = [];
  try { vols = await opts.getVolumes(); } catch (_) { return; }
  const next = new Map();
  for (const v of (Array.isArray(vols) ? vols : [])) {
    if (!isCard(v)) continue;
    // A card in the built-in slot skipped the camera detection (system
    // volumes do); the caller may fill it in.
    let card = v;
    if (opts.enrich) { try { card = opts.enrich(v) || v; } catch (_) {} }
    next.set(card.path, card);
  }
  const prev = known;
  known = next;
  if (!baseline) { baseline = true; return; }
  for (const [p, v] of next) if (!prev.has(p)) { try { opts.onCard(v); } catch (_) {} }
  for (const p of prev.keys()) if (!next.has(p)) { try { opts.onGone(p); } catch (_) {} }
}

// One scan at a time; a mount event during a scan asks for one more after it.
async function refresh() {
  if (running) { again = true; return running; }
  running = (async () => {
    do { again = false; await scan(); } while (again);
  })();
  try { await running; } finally { running = null; }
}

function current() { return [...known.values()]; }

module.exports = { start, refresh, current, isCard, isSlotCard, CARD_DIRS };
