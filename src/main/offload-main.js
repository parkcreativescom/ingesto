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
//   offloadOn()     an offload of the panel is on, from its first roll to its last
//                   (the quit guard asks it: between two rolls nothing copies)
//   sendPopover(channel, data)
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, ipcMain, dialog } = require('electron');
const tray = require('./tray');
const cardWatch = require('./card-watch');
const offloadPrefs = require('./offload-prefs');
const { getMountedVolumes } = require('./volumes');
const { tryExecFile } = require('./util');
const { detectCamera } = require('./camera-detect');
const { MODE, modeVerifiesContents } = require('../shared/modes');
const { overallProgress } = require('../shared/offload-run');
const { cardDays, cardPrint, cardFileList } = require('./card-days');
const finish = require('./offload-finish');

let ctx = { createWindow: () => {}, getMainWindow: () => null, sendUI: () => {} };
let run = null;   // the ingest in progress: { plan, state, pct, source, project }
// The last ingest started, kept after it ends: the reports are written for
// its destinations only. { dests: [{ path, name }], skipKeys, mode }
let lastRun = null;

const isMac = process.platform === 'darwin';

function init(c) {
  ctx = Object.assign(ctx, c || {});
  // The panel's window plumbing. Fire and forget: nothing waits on them.
  ipcMain.on('popover-rendered', () => tray.onRendered());
  ipcMain.on('popover-resize', (_, h) => tray.onResize(h));
  ipcMain.on('popover-hold', (_, on) => tray.setHold(on));
  ipcMain.on('popover-run', (_, on) => tray.setRun(on));
  // The page opens the setup of a card that came in: the panel opens with it.
  ipcMain.on('popover-card', () => { if (prefs().autoOpen) tray.showPopover('card'); });
  ipcMain.on('popover-hide', () => tray.hidePopover());
  ipcMain.handle('open-full-window', async () => { openFull(); return true; });
  ipcMain.handle('ingest-running', async () => !!run);
  // Cards and settings.
  ipcMain.handle('cards-current', async () => cardWatch.current());
  // The panel opens: look again (a mount event missed, a card pulled while it
  // was hidden). The scan announces what changed; the answer is the list now.
  ipcMain.handle('cards-refresh', async () => { await cardWatch.refresh(); return cardWatch.current(); });
  ipcMain.handle('offload-prefs-load', async () => prefs());
  ipcMain.handle('offload-prefs-save', async (_, p) => withDefaults(offloadPrefs.save(userData(), p)));

  // -- card days (phase 3) --
  // Offload: the card's dates, and a print of the card that tells another card of the same names apart.
  ipcMain.handle('card-days', async (_, p, rollover) => {
    // One walk of the card, for the dates and for the print.
    const hour = Number(rollover) || 0, list = cardFileList(String(p), hour);
    const r = cardDays(String(p), hour, list); r.print = await cardPrint(String(p), hour, list); return r;
  });


  // -- rolls (phase 4) --
  // The highest roll per letter on these destinations (next() stays here:
  // a function does not cross IPC), and the folder a roll would collide with.
  const rolls = require('./counter-scan');
  ipcMain.handle('scan-rolls', async (_, destPaths, template) => ({ byLetter: rolls.scanRollsInDests(destPaths, template).byLetter }));
  ipcMain.handle('check-roll-collision', async (_, destPaths, letter, n, template) => rolls.findRollCollision(destPaths, letter, n, template));


  // -- projects (phase 5) --
  // A project is a name: its folders are that name under the projects root
  // and under the backup root, both from the settings. projects.projectNameOk
  // is the one rule for a name: a clean one, or a folder that already exists
  // (the list offers only those). Any other name is not looked up (it could
  // climb out of the root).
  const projects = require('./projects');
  const localHistory = require('./local-history');
  const rootsOf = (p) => [p.projectsRoot, p.backupRoot].filter(Boolean);
  const projectPaths = (n, p) => {
    const ok = projects.projectNameOk(n, rootsOf(p));
    return {
      path: ok && p.projectsRoot ? path.join(p.projectsRoot, n) : '',
      backupPath: ok && p.backupRoot ? path.join(p.backupRoot, n) : '',
    };
  };
  const isFolder = (p) => { try { return !!p && fs.statSync(p).isDirectory(); } catch (_) { return false; } };
  ipcMain.handle('projects-list', async () => {
    const p = prefs();
    let hist = [];
    try { hist = localHistory.readEntries(userData()); } catch (_) {}
    return p.projectsRoot ? projects.listProjects(p.projectsRoot, hist) : [];
  });
  ipcMain.handle('project-state', async (_, name) => {
    const p = prefs();
    const where = projectPaths(name, p);
    const st = (where.path || where.backupPath)
      ? projects.projectState(where.path, where.backupPath, [p.cameraTemplate, p.soundTemplate])
      : { days: {}, byLetter: {}, cameras: {} };
    return Object.assign({ name: (where.path || where.backupPath) ? name : '' }, where,
      { exists: isFolder(where.path) || isFolder(where.backupPath) }, st);
  });
  // Against the folders of the run the panel would start: main and backup.
  ipcMain.handle('project-card-check', async (_, name, cardPath, rollover) => {
    const p = prefs();
    const where = projectPaths(name, p);
    const h = Number(rollover);
    const hour = Number.isInteger(h) && h >= 0 && h <= 11 ? h : p.rolloverHour;
    if (typeof cardPath !== 'string' || !cardPath) return { perDay: {}, totalMedia: 0, totalIngested: 0, totalOnSomeDrives: 0, skipKeysByDay: {} };
    return projects.cardVsProject([where.path, where.backupPath].filter(Boolean), cardPath, hour);
  });
  // Not on a card, whatever the settings say: with its drive away, a card of the
  // drive's name is mounted where the folder is. Asked before anything is made.
  ipcMain.handle('project-ensure', async (_, name, cardPath) => {
    const p = prefs();
    if (!p.projectsRoot) return { ok: false, paths: [], error: 'No projects folder is set.' };
    for (const [root, what] of [[p.projectsRoot, 'projects'], [p.backupRoot, 'backup']]) {
      if (root && cardWatch.folderOnCard(root, { card: typeof cardPath === 'string' ? cardPath : '', cards: cardWatch.current() }))
        return { ok: false, paths: [], onCard: true, error: 'The ' + what + ' folder ' + root + ' is on a card. Connect the drive, or choose the folder again in Settings.' };
    }
    try { return { ok: true, paths: projects.ensureProject(rootsOf(p), name) }; }
    catch (e) { return { ok: false, paths: [], error: (e && e.message) || String(e) }; }
  });
  // Into every project folder that exists, so the backup drive alone still knows.
  ipcMain.handle('project-remember-camera', async (_, name, label, letter) => {
    const where = projectPaths(name, prefs());
    let done = false;
    for (const dir of [where.path, where.backupPath]) {
      if (!isFolder(dir)) continue;
      try { if (projects.rememberCamera(dir, label, letter)) done = true; } catch (_) {}
    }
    return done;
  });


  // -- reports (phase 7b) --
  // After copy-complete: the roll's reports, the history, the notification
  // and the eject (offload-finish.js), for the destinations of the run main.js
  // started; and opening a report it wrote, nothing else.
  finish.register(ipcMain, { userData, lastRun: () => lastRun, appVersion: () => app.getVersion() });


  // -- end of the panel's IPC --
  // A folder picker for Settings. Its dialog takes the focus, so the panel
  // holds itself open (and off "always on top") while it is up.
  ipcMain.handle('offload-browse-folder', async () => {
    tray.setHold(true);
    try {
      const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
      return r.canceled || !r.filePaths || !r.filePaths[0] ? null : r.filePaths[0];
    } catch (_) { return null; }
    finally { tray.setHold(false); tray.showPopover('dialog'); }
  });
  // Start at login: read, or set and read back.
  ipcMain.handle('offload-login-item', async (_, on) => {
    try { if (typeof on === 'boolean') app.setLoginItemSettings({ openAtLogin: on }); } catch (_) {}
    try { return !!app.getLoginItemSettings().openAtLogin; } catch (_) { return false; }
  });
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
  // Whether the panel opens for it is the page's word ('popover-card'): exactly when
  // the page opens the card's setup, never over an offload that only lists the card.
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
  // A drive the offloads go to holds no recorder's card, even while its first roll is half copied;
  // removable or fixed is asked of the volumes that need it only, without blocking (a copy may be running).
  const cardVolumes = () => {
    const p = prefs();
    return cardWatch.watchedVolumes({ getVolumes: getMountedVolumes, roots: [p.projectsRoot, p.backupRoot].filter(Boolean),
      projects: [(run && run.project) || p.lastProject].filter(Boolean),
      ask: async (vp) => cardWatch.removableFrom(await tryExecFile('diskutil', ['info', vp], 3000)) });
  };
  cardWatch.start({ getVolumes: cardVolumes, onCard, onGone, enrich: enrichCard })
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
  lastRun = {
    dests: (Array.isArray(destinations) ? destinations : []).filter(d => d && typeof d.path === 'string').map(d => ({ path: d.path, name: String(d.name || '') })),
    skipKeys: Array.isArray(o.skipKeys) ? o.skipKeys.slice() : [],
    mode: typeof o.mode === 'string' ? o.mode : null,
  };
  run = {
    plan: {
      destinations: Array.isArray(destinations) ? destinations.length : 1,
      verifies: modeVerifiesContents(o.mode),
      reread: o.mode === MODE.PRO && o.proDoubleRead === true,
    },
    state: {}, pct: -1, source: '',
    project: o.offload && typeof o.offload.project === 'string' ? o.offload.project : '',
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

// The words of the quit question when nothing copies any more and the reports of one
// roll are still written; '' otherwise, and main.js says that an ingest runs.
function quitText(what) {
  if (run || !finish.writingLast()) return '';
  return what === 'message' ? 'The reports of the last offload are still being written.'
    : 'Nothing is being copied any more. Quitting now can leave the reports, the history line or the notification out.';
}

module.exports = { init, ready, showPanel, sendPopover, openFull, fullWindowClosed, runStarted, relay, runEnded,
  volumesChanged, isRunning: () => !!run, offloadOn: () => tray.isRun(), quitText };
