// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Every handler of the panel, bound here (popover.html holds no code), and the
// start-up: first screen, events from main, then "rendered" so main may show
// the window.
'use strict';

function bind(selector, type, handler) {
  const els = document.querySelectorAll(selector);
  if (!els.length) console.error('popover bindings: nothing matches ' + selector);
  for (const el of els) el.addEventListener(type, handler);
}

bind('#btn-settings', 'click', () => window.ingesto.openFullWindow());

// Escape closes the panel, as it closes a menu.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); window.ingesto.popoverHide(); }
});

window.ingesto.onIngestBusy((on) => { P.busy = !!on; });

// Cards: the list main keeps, kept in step by its events.
function upsertCard(v) {
  if (!v || !v.path) return;
  P.cards = P.cards.filter(c => c.path !== v.path).concat([v]);
}
window.ingesto.onCardInserted((v) => { upsertCard(v); if (P.screen === 'idle') renderIdle(); });
window.ingesto.onCardGone((p) => {
  P.cards = P.cards.filter(c => c.path !== p);
  if (P.screen === 'idle') renderIdle();
});
window.ingesto.cardsCurrent().then((list) => { (list || []).forEach(upsertCard); if (P.screen === 'idle') renderIdle(); }).catch(() => {});

showScreen('idle');
new ResizeObserver(() => reportHeight()).observe(document.getElementById('panel'));
reportHeight();
window.ingesto.popoverRendered();
