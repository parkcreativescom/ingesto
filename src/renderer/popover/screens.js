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

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v >= 1e12) return (v / 1e12).toFixed(2) + ' TB';
  if (v >= 1e9) return (v / 1e9).toFixed(1) + ' GB';
  if (v >= 1e6) return (v / 1e6).toFixed(0) + ' MB';
  return Math.round(v / 1e3) + ' KB';
}
function cameraLabel(cam) {
  if (!cam) return '';
  const b = String(cam.brand || ''), m = String(cam.model || '');
  return m && m !== b ? (m.toLowerCase().startsWith(b.toLowerCase()) ? m : b + ' ' + m) : b;
}
function protocolLabel(v) {
  return v.fsType === 'sdcard' ? 'SD' : v.fsType === 'usb' ? 'USB' : v.fsType === 'ssd' ? 'SSD' : 'Disk';
}
// Text only, through textContent: a card name is data from the card.
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = String(text);
  return e;
}

function renderIdle() {
  const empty = $('idle-empty'), list = $('idle-cards');
  if (empty) empty.style.display = P.cards.length ? 'none' : '';
  if (!list) return;
  list.textContent = '';
  if (!P.cards.length) return;
  list.appendChild(el('div', 'sec-label', P.cards.length === 1 ? 'Card' : 'Cards'));
  for (const v of P.cards) {
    const row = el('button', 'card-row');
    row.type = 'button';
    row.dataset.path = v.path;
    const main = el('div', 'card-main');
    main.appendChild(el('div', 'card-name', v.label || v.name));
    const facts = [protocolLabel(v), fmtBytes(v.usedSize || v.totalSize), cameraLabel(v.camera)].filter(Boolean).join('  \u00b7  ');
    main.appendChild(el('div', 'card-facts', facts));
    row.appendChild(main);
    row.appendChild(el('span', 'card-go', 'Set up'));
    list.appendChild(row);
  }
}

// The height main gives the window: the panel's natural height. main caps it
// to the screen, and the page scrolls past that.
function reportHeight() {
  const el = $('panel');
  if (!el) return;
  window.ingesto.popoverResize(Math.ceil(el.getBoundingClientRect().height));
}
