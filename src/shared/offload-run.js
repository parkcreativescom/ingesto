// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// One figure for a whole offload, shared by the tray title (main) and the
// panel's progress bar: the bytes of the queue done over the bytes of the
// queue. The queue is the copy, then one read-back of every destination when
// the mode verifies, then one more read of the card when it is re-read.
// The engine reports each phase on its own scale (copy: card bytes; verify:
// every read-back plus the re-read), so the two are put end to end here.
// The damage check comes after all of that and has a figure of its own: files
// ("check"), or the bytes read from the card once more ("check-card").
(function (root) {
'use strict';

// plan: { destinations, verifies, reread } from the options of the run.
function queueBytes(cardBytes, plan) {
  const p = plan || {};
  const reads = (p.verifies ? Math.max(1, p.destinations || 1) : 0) + (p.verifies && p.reread ? 1 : 0);
  return cardBytes * (1 + reads);
}
function secondsLeft(done, total, speed) { return speed > 0 && total > done ? (total - done) / speed : 0; }
// prog: a copy-progress event. state: an object kept across events of one
// card ({ cardBytes }), filled in here. Returns { done, total, fraction }, and while it
// copies or verifies { left }: the seconds of all that is still to come, 0 when they
// cannot be told. The engine's own eta ends with the phase it is in.
function overallProgress(prog, plan, state) {
  const st = state || {};
  const d = prog || {};
  if (d.phase === 'copy') {
    if (d.totalBytes > 0) st.cardBytes = d.totalBytes;
    const card = st.cardBytes || 0;
    const total = queueBytes(card, plan);
    const done = Math.min(card, d.copiedBytes || 0);
    // No eta beside a speed: either all is copied (progress 1) and the read-back is still
    // to come, or the sizes of this card are only known once read, and no time is.
    const known = d.eta > 0 || d.progress >= 1;
    return { done, total, fraction: total > 0 ? Math.min(1, done / total) : 0, left: known ? secondsLeft(done, total, d.speed) : 0 };
  }
  if (d.phase === 'check' || d.phase === 'check-card') {
    const card = d.phase === 'check-card';
    const total = Math.max(0, (card ? d.totalBytes : d.totalFiles) || 0), done = Math.min(total, (card ? d.bytes : d.copiedFiles) || 0);
    return { done, total, fraction: total > 0 ? done / total : 0 };
  }
  // Verify: the engine's totalBytes here is every read of this phase.
  const card = st.cardBytes || 0;
  const vTotal = d.totalBytes > 1 ? d.totalBytes : Math.max(0, queueBytes(card, plan) - card);
  const total = card + vTotal;
  const done = card + Math.min(vTotal, d.copiedBytes || 0);
  return { done, total, fraction: total > 0 ? Math.min(1, done / total) : 0, left: secondsLeft(done, total, d.speed) };
}

const api = { queueBytes, overallProgress };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.OffloadShared = Object.assign(root.OffloadShared || {}, api);
})(typeof window !== 'undefined' ? window : this);
