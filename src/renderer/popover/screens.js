// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The panel's screens. Each is a <section data-screen="..."> in popover.html;
// one is shown at a time. The window follows the height of what is shown:
// a ResizeObserver tells main whenever the panel's content changes size.
'use strict';

function $(id) { return document.getElementById(id); }

function showScreen(name) {
  P.screen = name;
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('on', s.dataset.screen === name);
  if (name === 'idle') renderIdle();
}

function renderIdle() {
  const empty = $('idle-empty');
  if (empty) empty.style.display = P.cards.length ? 'none' : '';
}

// The height main gives the window: the panel's natural height. main caps it
// to the screen, and the page scrolls past that.
function reportHeight() {
  const el = $('panel');
  if (!el) return;
  window.ingesto.popoverResize(Math.ceil(el.getBoundingClientRect().height));
}
