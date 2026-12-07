// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The menu bar front end, seen from main.js. main.js calls into this file from
// a handful of lines marked "// Offload:", and everything else the fork adds to
// the main process starts here: the tray and its panel, the panel's IPC, and
// the routing of a run's progress to the window that started it.
//
//   init(ctx)       at load, registers the panel's IPC. ctx = { createWindow,
//                   getMainWindow, sendUI } from main.js
//   ready()         in app.whenReady: tray, panel
//   showPanel(why)  activate, second launch, a card inserted
//   openFull()      the full ingesto window, with its Dock icon
//   fullWindowClosed()
//   runStarted(event, options, destinations) / relay(event, channel, data) / runEnded()
//   sendPopover(channel, data)
'use strict';

const os = require('os');
const path = require('path');
const { app, ipcMain } = require('electron');
const tray = require('./tray');
const cardWatch = require('./card-watch');
const offloadPrefs = require('./offload-prefs');
const { getMountedVolumes } = require('./volumes');
const { detectCamera } = require('./camera-detect');
const { MODE, modeVerifiesContents } = require('../shared/modes');
const { overallProgress } = require('../shared/offload-run');
const { cardDays } = require('./card-days');

let ctx = { createWindow: () => {}, getMainWindow: () => null, sendUI: () => {} };
let run = null;   // the ingest in progress: { plan, state, pct }

const isMac = process.platform === 'darwin';

function init(c) {
  ctx = Object.assign(ctx, c || {});
  // The panel's window plumbing. Fire and forget: nothing waits on them.
  ipcMain.on('popover-rendered', () => tray.onRendered());
  ipcMain.on('popover-resize', (_, h) => tray.onResize(h));
  ipcMain.on('popover-hold', (_, on) => tray.setHold(on));
  ipcMain.on('popover-hide', () => tray.hidePopover());
  ipcMain.handle('open-full-window', async () => { openFull(); return true; });
  ipcMain.handle('ingest-running', async () => !!run);
  // Cards and settings.
  ipcMain.handle('cards-current', async () => cardWatch.current());
  ipcMain.handle('offload-prefs-load', async () => prefs());
  ipcMain.handle('offload-prefs-save', async (_, p) => withDefaults(offloadPrefs.save(userData(), p)));

  // -- card days (phase 3) --
  ipcMain.handle('card-days', (_, p, rollover) => cardDays(String(p), Number(rollover) || 0));


  // -- rolls (phase 4) --
  // The highest roll per letter on these destinations (next() stays here:
  // a function does not cross IPC), and the folder a roll would collide with.
  const rolls = require('./counter-scan');
  ipcMain.handle('scan-rolls', async (_, destPaths, template) => ({ byLetter: rolls.scanRollsInDests(destPaths, template).byLetter }));
  ipcMain.handle('check-roll-collision', async (_, destPaths, letter, n, template) => rolls.findRollCollision(destPaths, letter, n, template));


  // -- projects (phase 5) --


  // -- reports (phase 7b) --


  // -- end of the panel's IPC --
}

function userData() { return app.getPath('userData'); }
// The saved settings, with the operator name defaulting to the account name.
function withDefaults(p) {
  let user = '';
  try { user = os.userInfo().username || ''; } catch (_) {}
  return Object.assign({}, p, { operatorDefault: user });
}
function prefs() { return withDefaults(offloadPrefs.load(userData())); }

// ── Cards ───────────────────────────────────────────────────────────────────
// volumes.js skips the camera detection on system volumes, which is what a
// card in the built-in slot is to it; done here for the cards it lets through.
function enrichCard(v) {
  if (v.camera || !v.isSystem) return v;
  let camera = null;
  try { camera = detectCamera(v.path) || null; } catch (_) {}
  return Object.assign({}, v, { camera });
}
function onCard(v) {
  sendPopover('card-inserted', v);
  tray.setCardPresent(cardWatch.current().length > 0);
  // During an ingest the panel only lists the new card; it opens on its own
  // only when nothing runs.
  if (!run && prefs().autoOpen) tray.showPopover('card');
}
function onGone(p) {
  sendPopover('card-gone', p);
  tray.setCardPresent(cardWatch.current().length > 0);
}
// After a mount event. Once more a moment later: right after the mount point
// appears, the card may not answer yet, and it would then be missed.
function volumesChanged() {
  cardWatch.refresh();
  setTimeout(() => cardWatch.refresh(), 1500);
}

function ready() {
  tray.createTray({ onOpenFull: openFull, onQuit: () => app.quit(), preload: path.join(__dirname, 'preload.js') });
  // For screenshots and checks by hand: open the panel at launch.
  if (process.argv.includes('--show-panel')) tray.showPopover('launch');
  cardWatch.start({ getVolumes: getMountedVolumes, onCard, onGone, enrich: enrichCard })
    .then(() => tray.setCardPresent(cardWatch.current().length > 0)).catch(() => {});
}

function showPanel(reason) { tray.showPopover(reason); }

function sendPopover(channel, data) {
  const p = tray.popover();
  try { if (p && !p.webContents.isDestroyed()) p.webContents.send(channel, data); } catch (_) {}
}

// The full window is upstream's, unchanged. It has a Dock icon only while it
// is open: a menu bar app has none, but a window without one cannot be found
// again with Cmd+Tab or the Dock once it goes behind another app.
function openFull() {
  const w = ctx.getMainWindow();
  if (w && !w.isDestroyed()) {
    if (w.isMinimized()) w.restore();
    w.show(); w.focus();
    return;
  }
  if (isMac && app.dock) { try { app.dock.show(); } catch (_) {} }
  ctx.createWindow();
  try { if (app.focus) app.focus({ steal: true }); } catch (_) {}
}
function fullWindowClosed() {
  if (isMac && app.dock) { try { app.dock.hide(); } catch (_) {} }
}

// ── The run ─────────────────────────────────────────────────────────────────
// Either window can start an ingest (main.js allows one at a time). Its
// progress and its result go to the window that started it and to no other:
// the full window takes every 'copy-complete' it hears for its own run (it
// counts it, writes its reports and shows its summary), so a run started from
// the panel must never reach it.
function runStarted(event, options, destinations) {
  const o = options || {};
  run = {
    plan: {
      destinations: Array.isArray(destinations) ? destinations.length : 1,
      verifies: modeVerifiesContents(o.mode),
      reread: o.mode === MODE.PRO && o.proDoubleRead === true,
    },
    state: {}, pct: -1, source: '',
  };
  tray.setBusy(true);
  sendPopover('ingest-busy', true);
}
function relay(event, channel, data) {
  const s = event && event.sender;
  try { if (s && !(s.isDestroyed && s.isDestroyed())) s.send(channel, data); } catch (_) {}
  if (channel === 'copy-progress' && run && data) {
    // A new card of a batch starts its own queue.
    const src = String(data.sourcePath || data.sourceName || '');
    if (src !== run.source) { run.source = src; run.state = {}; }
    const pct = Math.floor(100 * overallProgress(data, run.plan, run.state).fraction);
    if (pct !== run.pct) { run.pct = pct; tray.setStatusText(' ' + pct + '%'); }
  }
}
function runEnded() {
  run = null;
  tray.setBusy(false);
  sendPopover('ingest-busy', false);
}

module.exports = { init, ready, showPanel, sendPopover, openFull, fullWindowClosed, runStarted, relay, runEnded,
  volumesChanged, isRunning: () => !!run };
