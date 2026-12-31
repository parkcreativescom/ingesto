// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The menu bar face of the app: the tray icon, its menu, and the panel that
// drops down under it (popover.html).
//
//   createTray({ onOpenFull, onQuit, preload })   once, when the app is ready
//   showPopover(reason) / hidePopover() / isPopoverShown()
//   setBusy(bool)          an ingest runs: the panel stays open when it loses focus
//   setStatusText(text)    text beside the icon (' 42%'), null to clear
//   setMark(bool)          ' !' beside the icon, after the percentage when there is one:
//                          a bad result waits in the panel (the page says when)
//   setCardPresent(bool)   swaps in the filled card icon while a card is mounted
//   popover()              the panel's BrowserWindow, or null
//
// The panel hides when it loses focus, like a menu, except while an ingest
// runs or while the panel itself holds it open (one of its own menus or a
// system dialog is up: both take the focus away from it).
'use strict';

const path = require('path');
const { app, Tray, Menu, BrowserWindow, nativeImage, screen } = require('electron');
const appearance = require('./appearance');

const WIDTH = 420;
const GAP = 6;               // between the menu bar and the panel
const MARGIN = 8;            // between the panel and the screen edge
const ICONS = path.join(__dirname, '..', '..', 'build-resources');

let tray = null, win = null, opts = {};
let rendered = false;        // the panel told us its page is drawn
let pending = null;          // a show asked for before that, replayed once drawn
let busy = false, hold = false, run = false, cardPresent = false;
let contentHeight = 560;
let status = '', mark = false;   // what stands beside the icon: the percentage, and the mark

function image(name) {
  const img = nativeImage.createFromPath(path.join(ICONS, name));
  // The name ends in Template, which already marks it; said again in case a
  // build renames the file.
  try { img.setTemplateImage(true); } catch (_) {}
  return img;
}

function createTray(o) {
  opts = o || {};
  tray = new Tray(image('trayTemplate.png'));
  tray.setToolTip(tip());
  // No setContextMenu: on macOS it would open the menu on a LEFT click too,
  // and the left click belongs to the panel.
  tray.on('click', () => togglePopover());
  tray.on('right-click', () => tray.popUpContextMenu(buildMenu()));
  createPopover();
  return tray;
}

function buildMenu() {
  let login = false;
  try { login = !!app.getLoginItemSettings().openAtLogin; } catch (_) {}
  return Menu.buildFromTemplate([
    { label: 'Open Offload', click: () => showPopover('menu') },
    { label: 'Open full ingesto window', click: () => { hidePopover(); if (opts.onOpenFull) opts.onOpenFull(); } },
    { type: 'separator' },
    { label: 'Start at login', type: 'checkbox', checked: login,
      click: (item) => { try { app.setLoginItemSettings({ openAtLogin: !!item.checked }); } catch (_) {} } },
    { type: 'separator' },
    // app.quit() goes through main.js's before-quit, which refuses mid-ingest.
    { label: 'Quit', click: () => { if (opts.onQuit) opts.onQuit(); else app.quit(); } },
  ]);
}

function createPopover() {
  win = new BrowserWindow({
    width: WIDTH, height: contentHeight, show: false, frame: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, transparent: false,
    backgroundColor: appearance.ground(),
    webPreferences: { preload: opts.preload || path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  // Over full-screen apps too. skipTransformProcessType: the Dock icon is
  // ours to show and hide (main.js does it around the full window); without
  // it Electron would hide the Dock icon here as a side effect.
  try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true }); } catch (_) {}
  win.loadFile(path.join(__dirname, '..', 'renderer', 'popover.html'));
  // Same rules as the full window: the panel never navigates and never opens
  // windows; an http(s) link goes to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    try { const u = new URL(url); if (u.protocol === 'https:' || u.protocol === 'http:') require('electron').shell.openExternal(u.href); } catch (_) {}
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // --pin-panel (checks and screenshots by hand): never hide on blur.
  const pinned = process.argv.includes('--pin-panel');
  win.on('blur', () => { if (!busy && !hold && !run && !pinned) hidePopover(); });
  win.on('closed', () => { win = null; rendered = false; });
  if (process.argv.includes('--dev-popover')) win.webContents.openDevTools({ mode: 'detach' });
}

function popover() { return win && !win.isDestroyed() ? win : null; }

// Where the panel goes: centred under the icon, kept inside the screen the
// icon is on. Asked again at every show, because the icon moves when other
// menu bar items come and go.
function placement(w, h) {
  const b = tray ? tray.getBounds() : { x: 0, y: 0, width: 0, height: 0 };
  const d = screen.getDisplayNearestPoint({ x: Math.round(b.x), y: Math.round(b.y) });
  const wa = d.workArea;
  let x = Math.round(b.x + b.width / 2 - w / 2);
  x = Math.max(wa.x + MARGIN, Math.min(x, wa.x + wa.width - w - MARGIN));
  let y = process.platform === 'darwin' ? Math.round(b.y + b.height + GAP) : Math.round(b.y - h - GAP);
  if (y < wa.y) y = wa.y + GAP;
  const maxH = Math.max(200, wa.height - 40);
  return { x, y, maxH };
}

function applySize() {
  const p = popover(); if (!p) return;
  const { maxH } = placement(WIDTH, contentHeight);
  const h = Math.max(120, Math.min(Math.round(contentHeight), maxH));
  p.setSize(WIDTH, h);
  const pos = placement(WIDTH, h);
  p.setPosition(pos.x, pos.y);
}

function showPopover(reason) {
  const p = popover(); if (!p) return;
  if (!rendered) { pending = reason || 'show'; return; }
  // A bad result opens the panel by itself: somebody may be typing elsewhere, and a
  // Return must not press a button of the panel. It is shown, the focus stays where it is.
  if (reason === 'result') { applySize(); p.showInactive(); }
  else {
    try { if (app.focus) app.focus({ steal: true }); } catch (_) {}
    applySize();
    p.show();
    p.focus();
  }
  try { p.webContents.send('popover-shown', { reason: reason || 'show' }); } catch (_) {}
}
function hidePopover() {
  const p = popover();
  if (p && p.isVisible()) p.hide();
}
function isPopoverShown() { const p = popover(); return !!(p && p.isVisible()); }
function togglePopover() { if (isPopoverShown()) hidePopover(); else showPopover('click'); }

// ── Messages from the panel (main.js registers the IPC, see offload-ipc.js) ──
function onRendered() {
  rendered = true;
  setRun(false);   // a page drawn again has no offload of its own running
  setMark(false);  // and no result
  if (pending) { const r = pending; pending = null; showPopover(r); }
}
function onResize(h) {
  const n = Number(h);
  if (!Number.isFinite(n) || n <= 0) return;
  contentHeight = n;
  if (isPopoverShown()) applySize();
}
// The panel's own menus and the system dialogs it opens take the focus; the
// panel holds itself open meanwhile. alwaysOnTop is dropped during the hold
// so a dialog is never drawn under the panel.
function setHold(on) {
  hold = !!on;
  const p = popover();
  if (p) { try { p.setAlwaysOnTop(!hold); } catch (_) {} }
}

// An offload is on in the panel, from its first roll to its last: the panel stays
// open, and on top, between two rolls too (main is not busy for a moment then).
// The percentage beside the icon stays as long, and goes with the offload. It
// changes nothing else: a menu's or a dialog's hold works as before.
function setRun(on) { run = !!on; if (!run && !busy) setStatusText(null); }

function setBusy(on) { busy = !!on; if (!busy && !run) setStatusText(null); }
function setStatusText(text) { status = text ? String(text) : ''; drawTitle(); }
// The mark is the page's alone: the end of a copy or of an offload clears the
// percentage and leaves the mark.
function setMark(on) {
  mark = !!on;
  drawTitle();
  if (tray) try { tray.setToolTip(tip()); } catch (_) {}
}
function tip() { return mark ? 'Offload: look at the last result before you format the card.' : 'Offload'; }
function drawTitle() {
  if (!tray) return;
  try { tray.setTitle(status + (mark ? ' !' : '')); } catch (_) {}
}
function setCardPresent(on) {
  const next = !!on;
  if (!tray || next === cardPresent) return;
  cardPresent = next;
  try { tray.setImage(image(cardPresent ? 'trayCardTemplate.png' : 'trayTemplate.png')); } catch (_) {}
}

module.exports = {
  createTray, showPopover, hidePopover, isPopoverShown, togglePopover, popover,
  setBusy, setStatusText, setMark, setCardPresent, setHold, setRun, onRendered, onResize,
  isBusy: () => busy, isHeld: () => hold, isRun: () => run, WIDTH,
};
