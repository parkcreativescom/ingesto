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
//   runStarted(event, options, destinations, sources) / relay(event, channel, data) / runEnded()
//   offloadOn()     an offload of the panel is open, from its first roll to its last
//                   report (the quit guard asks it: between two rolls nothing copies)
//   checkDamage(event, source, destinations, results, options)   the damage check of the
//                   roll just copied: waits for it and puts its answer on every result, as
//                   `damage`, and into lastRun for the finish step. Never throws
//   copyStopped()   the copy was cancelled: its damage check ends too
//   sendPopover(channel, ...data)
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, ipcMain, dialog, powerSaveBlocker, nativeTheme } = require('electron');
const tray = require('./tray');
const cardWatch = require('./card-watch');
const offloadPrefs = require('./offload-prefs');
const appearance = require('./appearance');
const mainDrive = require('./main-drive');
const { getMountedVolumes } = require('./volumes');
const { tryExecFile } = require('./util');
const { settleWithin } = require('./io-deadline');
const { detectCamera } = require('./camera-detect');
const { MODE, modeVerifiesContents } = require('../shared/modes');
const { overallProgress } = require('../shared/offload-run');
const { cardDays, cardPrint, cardFileList } = require('./card-days');
const finish = require('./offload-finish');
const mediaCheck = require('./media-check');

let ctx = { createWindow: () => {}, getMainWindow: () => null, sendUI: () => {} };
let run = null;   // the ingest in progress: { plan, state, pct, source }
// The last ingest started, kept after it ends: the reports are written for
// its destinations only. { dests: [{ path, name }], skipKeys, mode, damage, lastRoll }
// damage: the answer of the damage check; lastRoll: no other roll of its offload follows.
let lastRun = null;

const isMac = process.platform === 'darwin';

function init(c) {
  ctx = Object.assign(ctx, c || {});
  // Light or dark, before a window is made.
  appearance.init({ ipcMain, nativeTheme, userData: userData(), windows: () => [tray.popover(), ctx.getMainWindow()] });
  // The panel's window plumbing. Fire and forget: nothing waits on them.
  // A page drawn again has no offload of its own.
  ipcMain.on('popover-rendered', () => { setOpen([]); tray.onRendered(); });
  ipcMain.on('popover-resize', (_, h) => tray.onResize(h));
  ipcMain.on('popover-hold', (_, on) => tray.setHold(on));
  ipcMain.on('popover-run', (_, cards) => setOpen(cards));
  // The page has a card that came in, and no offload runs: the panel opens.
  ipcMain.on('popover-card', () => { if (prefs().autoOpen && !tray.isPopoverShown()) tray.showPopover('card'); });
  // The page's word on its result: the mark stays beside the icon while it is a bad one, and
  // a new bad one opens the panel. autoOpen is not asked: that setting is about cards.
  ipcMain.on('popover-result', (_, bad, isNew) => {
    tray.setMark(bad === true);
    if (bad === true && isNew === true && !tray.isPopoverShown()) tray.showPopover('result');
  });
  ipcMain.on('popover-hide', () => tray.hidePopover());
  ipcMain.handle('open-full-window', async () => { openFull(); return true; });
  ipcMain.handle('ingest-running', async () => !!run);
  ipcMain.handle('skip-damage-check', async () => mediaCheck.skip());
  // A process that hangs in a read would outlive the app and keep the drive in use.
  app.on('will-quit', () => mediaCheck.endAll());
  // Cards and settings.
  ipcMain.handle('cards-current', async () => cardWatch.current());
  // The panel opens: look again (a mount event missed, a card pulled while it
  // was hidden). The scan announces what changed; the answer is the list now.
  ipcMain.handle('cards-refresh', async () => { await cardWatch.refresh(); return cardWatch.current(); });
  ipcMain.handle('offload-prefs-load', async () => prefs());
  ipcMain.handle('offload-prefs-save', async (_, p) => {
    // Never the appearance: the page's copy of it can be old, and appearance.js owns it.
    const saved = withDefaults(offloadPrefs.save(userData(), Object.assign({}, p, { appearance: undefined })));
    // A drive with a folder on it is no card any more, or is one again: the scan says so, and tells the drive.
    if (['projectsRoot', 'projectsRoot2', 'backupRoot'].some(k => p && k in p)) cardWatch.refresh();
    return saved;
  });
  // The folder the main copy goes to now, null when no second choice is set.
  ipcMain.handle('main-drive-now', async () => telling(await drive.decide(prefs())));

  // -- card days (phase 3) --
  // Offload: the card's dates, and a print of the card that tells another card of the same names apart.
  ipcMain.handle('card-days', async (_, p, rollover) => {
    // One walk of the card, for the dates and for the print.
    const card = String(p), mine = ++asked, none = { lines: [], files: [], all: true };
    try {
      const hour = Number(rollover) || 0, unread = { folders: 0, files: 0 }, list = cardFileList(card, hour, unread);
      const r = cardDays(card, hour, list, unread); r.print = await cardPrint(card, hour, list);
      // The page gets the lines; the files stay here, for the result (passedOver).
      // It failed, but the card is known: what was found on it before stays.
      const found = await damagedBefore(list, card).catch(() => Object.assign({}, none, { all: false }));
      r.damagedBefore = found.lines;
      keepOnCard(card, mine, r.print, found);
      return r;
    } catch (e) { keepOnCard(card, mine, '', none); throw e; }   // no print: what was found before stays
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
  // climb out of the root). With a second choice for the main drive, the projects
  // root is the one main-drive.js decides on, and the other one is only read.
  const projects = require('./projects');
  const localHistory = require('./local-history');
  const rootsOf = (p) => [p.projectsRoot, p.backupRoot].filter(Boolean);
  // The settings as an offload uses them: the decided folder in place of the first one.
  const decided = (p, d) => (d ? Object.assign({}, p, { projectsRoot: d.folder }) : p);
  const choices = (d) => (d ? [d.first, d.second] : []);
  // A folder that is not read (its drive is away, or gave no answer and is not the one in
  // use) is known from this Mac's history: the reads are synchronous, and a drive that
  // sleeps must not hold the app when nothing goes there.
  const readable = (d) => mainDrive.readable(d).map(x => x.folder);
  const unread = (d) => choices(d).map(x => x.folder).filter(f => !readable(d).includes(f));
  // With a second choice a project can be known from the history alone.
  const byHistory = (n, d) => !!d && projects.knownByHistory(n, choices(d).map(x => x.folder), history());
  const nameOk = (n, p, d) => projects.projectNameOk(n, rootsOf(p).concat(readable(d))) || byHistory(n, d);
  const projectPaths = (n, p, d) => {
    const ok = nameOk(n, p, d);
    return {
      path: ok && p.projectsRoot ? path.join(p.projectsRoot, n) : '',
      backupPath: ok && p.backupRoot ? path.join(p.backupRoot, n) : '',
    };
  };
  const isFolder = (p) => { try { return !!p && fs.statSync(p).isDirectory(); } catch (_) { return false; } };
  // The folders of the settings that are not there.
  const missingRoots = (p) => rootsOf(p).filter(f => !isFolder(f));
  const history = () => { try { return localHistory.readEntries(userData()); } catch (_) { return []; } };
  const listOf = (p, d) => {
    if (!d) return p.projectsRoot ? projects.listProjects(p.projectsRoot, history()) : [];
    // The projects of both choices, the one in use first.
    const all = choices(d).map(x => x.folder).sort((a, b) => (b === d.folder) - (a === d.folder));
    return projects.listProjects(all, history(), unread(d));
  };
  ipcMain.handle('projects-list', async () => {
    // Decided afresh: a drive that has gone to sleep since must not be read for this.
    const p = prefs();
    return listOf(p, await drive.decide(p));
  });
  // What earlier offloads found on this card, over the projects of that list and all their
  // folders that are read: the backup drive alone knows it too. all: every folder of the
  // settings was there and read, so that what is not named any more has ended.
  async function damagedBefore(list, cardPath) {
    const p = prefs(), d = await drive.last(p), before = await allThere(p, d);
    const roots = (d ? readable(d) : [p.projectsRoot]).concat(p.backupRoot).filter(Boolean);
    const found = await projects.damagedOnCard(listOf(p, d).map(x => ({ name: x.name, paths: roots.map(r => path.join(r, x.name)) })), list, cardPath);
    // Looked at once more after the reading: a drive that went meanwhile counts as away.
    return Object.assign(found, { all: before && await allThere(p, await drive.last(p)) });
  }
  // The rule of the page (logic.js damageAllRead). d: main's answer about the two choices; one
  // that is away or gave no answer settles it, and no drive is asked. No call here holds the
  // app. A folder left behind where a drive was mounted is on the Mac's own disk.
  async function allThere(p, d) {
    if (!p.projectsRoot || (d && readable(d).length < 2)) return false;
    const ask = async (how, f) => (await settleWithin('', () => mainDrive.disk[how](f), mainDrive.disk.ms)).v, volumes = mainDrive.disk.volumes + path.sep;
    for (const f of [p.projectsRoot, p.projectsRoot2, p.backupRoot].filter(Boolean)) {
      const st = await ask('stat', f);
      if (!st || !st.isDirectory()) return false;
      if (!path.resolve(f).startsWith(volumes)) continue;
      const vol = await ask('lstat', volumes + path.resolve(f).slice(volumes.length).split(path.sep)[0]), mac = await ask('stat', '/');
      if (!vol || !mac || (!vol.isSymbolicLink() && vol.dev === mac.dev)) return false;
    }
    return true;
  }
  ipcMain.handle('project-state', async (_, name) => {
    const s = prefs(), d = await drive.decide(s), p = decided(s, d);
    const where = projectPaths(name, p, d);
    // The numbers are read without the folders that are not there.
    const missing = missingRoots(p);
    // The numbers carry on across both choices: the one not used is read where it is
    // connected, else this Mac's history says what was offloaded there.
    let more;
    if (d && nameOk(name, p, d)) {
      const at = (l) => l.map(f => path.join(f, name)), away = unread(d);
      more = { name, disk: at(readable(d).filter(f => f !== d.folder)), away: at(away), history: away.length ? history() : [] };
    }
    const st = (where.path || where.backupPath || more)
      ? projects.projectState(where.path, where.backupPath, [p.cameraTemplate, p.soundTemplate], more)
      : { days: {}, byLetter: {}, cameras: {} };
    return Object.assign({ name: (where.path || where.backupPath) ? name : '' }, where,
      { exists: isFolder(where.path) || isFolder(where.backupPath), missing }, st, d ? { drive: telling(d) } : null);
  });
  // Against the folders of the run the panel would start: main and backup.
  // With a second choice: on the folder the project was just read for.
  ipcMain.handle('project-card-check', async (_, name, cardPath, rollover) => {
    const mine = ++asked, s = prefs(), d = await drive.last(s), p = decided(s, d);
    const where = projectPaths(name, p, d);
    const h = Number(rollover);
    const hour = Number.isInteger(h) && h >= 0 && h <= 11 ? h : p.rolloverHour;
    if (typeof cardPath !== 'string' || !cardPath) return { perDay: {}, totalMedia: 0, totalIngested: 0, totalOnSomeDrives: 0, skipKeysByDay: {}, knownDamaged: [], cleared: [], cameraRolls: [], total: { files: 0 }, unread: { folders: 0, files: 0 } };
    // No answer: what an earlier card at this path had does not count for this one.
    const r = await projects.cardVsProject([where.path, where.backupPath].filter(Boolean), cardPath, hour, [p.cameraTemplate, p.soundTemplate]).catch((e) => { keepKnown(cardPath, name, mine, [], []); throw e; });
    keepKnown(cardPath, name, mine, r.knownDamaged, r.cleared);
    return r;
  });
  // Not on a card, whatever the settings say (cardRefusal). Asked before anything is made.
  // shown: the folder on the panel's screen, told when a second choice is set. The drives
  // are looked at once more; when the answer is another folder, or none, nothing is made
  // and the panel gets the answer.
  let pressed = null;   // the project folders of the last press: { name, paths }
  ipcMain.handle('project-ensure', async (_, name, cardPath, shown) => {
    pressed = null;
    const s = prefs(), d = await drive.decide(s), p = decided(s, d);
    const other = (now) => (now && (now.refused || typeof shown !== 'string' || !mainDrive.samePath(now.folder, shown)) ? { ok: false, paths: [], error: now.refused, drive: telling(now) } : null);
    if (other(d)) return other(d);
    if (!p.projectsRoot) return { ok: false, paths: [], error: 'No projects folder is set.' };
    const onCard = await cardRefusal([[p.projectsRoot, d && d.choice === 2 ? SECOND : PROJECTS], [p.backupRoot, BACKUP]], cardPath);
    if (onCard) return { ok: false, paths: [], onCard: true, error: onCard };
    // The volumes may have been looked at meanwhile, and the first drive be back.
    const moved = other(await drive.decide(s));
    if (moved) return moved;
    try {
      // A project without a folder holds nothing, whatever one of its name held before. What
      // the setup said about the card stays: that is of every drive.
      if (!rootsOf(p).some(r => isFolder(path.join(r, name)))) keepKnown(cardPath, name, ++asked, [], []);
      const paths = projects.ensureProject(rootsOf(p), name, readable(d), byHistory(name, d));
      pressed = { name, paths };
      return { ok: true, paths };
    }
    catch (e) { return { ok: false, paths: [], missing: missingRoots(p), error: (e && e.message) || String(e) }; }
  });
  // Before a Resume: dests are the project folders of its request, made when the offload
  // began. The folders are named as the settings name them now, else by their place.
  ipcMain.handle('resume-refusal', async (_, dests, cardPath) => {
    const s = prefs(), is = (a, b) => !!b && mainDrive.samePath(a, b);
    const what = (root, i) => (is(root, s.projectsRoot) ? PROJECTS : is(root, s.projectsRoot2) ? SECOND : i || is(root, s.backupRoot) ? BACKUP : PROJECTS);
    return cardRefusal((Array.isArray(dests) ? dests : []).filter(x => typeof x === 'string' && x).map(path.dirname).map((root, i) => [root, what(root, i)]), cardPath);
  });
  // Into every project folder that exists, so the backup drive alone still knows. The
  // folders are those of the last press: by now the other choice may be connected again,
  // and nothing may be written there. Without a press and a second choice: the settings'.
  ipcMain.handle('project-remember-camera', async (_, name, label, letter) => {
    const p = prefs(), where = mainDrive.secondOf(p) ? {} : projectPaths(name, p);
    const dirs = pressed && pressed.name === name ? pressed.paths : [where.path, where.backupPath];
    let done = false;
    for (const dir of dirs) {
      if (!isFolder(dir)) continue;
      try { if (projects.rememberCamera(dir, label, letter)) done = true; } catch (_) {}
    }
    return done;
  });


  // -- reports (phase 7b) --
  // After copy-complete: the roll's reports, the history, the notification
  // and the eject (offload-finish.js), for the destinations of the run main.js
  // started; and opening a report it wrote, nothing else.
  finish.register(ipcMain, { userData, lastRun: () => lastRun, openCards: () => open, mainRoots: () => { const p = prefs(), two = mainDrive.secondOf(p); return two ? [p.projectsRoot, two] : []; }, appVersion: () => app.getVersion() });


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
  // Whether a folder just picked is the top level of a volume in the panel's card list, one
  // without a project of this app on it.
  ipcMain.handle('picked-card', async (_, p) => { const top = mainDrive.topLevel(String(p)); return !!top && !!cardAt(top); });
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

// ── The main drive ──────────────────────────────────────────────────────────
// The first or the second choice (main-drive.js). A drive's top level may be the place
// where a card of its name is mounted: the card watch's own rule says which. It is only
// told of a card at that path, so that no other card is read for this question. A drive left
// out of the list for the folder on it counts too: its top level still looks like a card.
function cardAt(folder) {
  try {
    const there = cardWatch.current().concat(cardWatch.ownDrives()).filter(c => mainDrive.samePath(c.path, folder));
    return !cardWatch.folderOnCard(folder, { cards: there }) ? '' : there.some(cardWatch.isSureCard) ? 'card' : 'like';
  } catch (_) { return ''; }
}
const drive = mainDrive.decider({ isCard: cardAt });
// After every scan of the card watch (a folder changed in the settings asks for one):
// decided again, and the panel is told when the answer is not the one it has. It also gets
// one with a project it reads and with a press on Offload: those count (telling), or a
// drive that comes back after them would never be announced.
let told = '';
function telling(d) { told = d ? d.key : ''; return d; }
async function tellDrive() {
  try {
    const d = await drive.decide(prefs());
    if ((d ? d.key : '') === told) return;
    if (telling(d)) sendPopover('main-drive', d);
  } catch (_) {}
}

// ── The open offloads ───────────────────────────────────────────────────────
// The panel says which are open ('popover-run'): the card of each, one entry each, from
// the first roll to the last report. While there is one the panel stays, Quit asks first,
// and the Mac does not go to sleep: a block of its own, the full window has another.
let open = [];
let writes = [];    // where they write: { card, project, roots }, from their first roll on
let block = null;
function setOpen(cards) {
  open = (Array.isArray(cards) ? cards : []).filter(c => typeof c === 'string');
  writes = writes.filter(w => open.includes(w.card));
  tray.setRun(open.length > 0);
  try {
    if (open.length && block === null) block = powerSaveBlocker.start('prevent-app-suspension');
    else if (!open.length && block !== null) { const b = block; block = null; powerSaveBlocker.stop(b); }
  } catch (_) {}
}

// ── A card is never a destination ───────────────────────────────────────────
// Why nothing may be written to these folders ([[folder, its name in Settings]]), or ''.
// With its drive away, a card of the drive's name is mounted where a folder is that is a
// drive's top level. For such a folder the volumes are looked at once more, with a scan
// that begins now (a card just plugged in counts), and taken as they were found, before
// the sound answer was taken back from any. A folder below the top level costs no scan,
// and one an open offload writes to is the drive.
const { PROJECTS, SECOND } = mainDrive, BACKUP = 'backup folder';
let found = [];     // the volumes of the last scan, as found
const askRemovable = async (vp) => cardWatch.removableFrom(await tryExecFile('diskutil', ['info', vp], 3000));
async function cardRefusal(folders, cardPath) {
  const list = folders.filter(([root]) => root), card = typeof cardPath === 'string' ? cardPath : '';
  for (const [root, what] of list) if (cardWatch.folderOnCard(root, { card })) return 'The ' + what + ' ' + root + ' is on the card being copied. Choose another folder in Settings.';
  const tops = list.map(([root, what]) => ({ root, what, top: mainDrive.topLevel(root) }))
    .filter(f => f.top && !writes.some(w => w.roots.some(r => mainDrive.samePath(r, f.root))));
  if (!tops.length) return '';
  await cardWatch.refresh();
  for (const { root, what, top } of tops) {
    const at = found.filter(v => v && mainDrive.samePath(v.path, top));
    // What is mounted there did not say what it is: it can be a card.
    if (at.some(v => v.unresponsive)) return 'The ' + what + ' ' + root + ' gave no answer, so nothing is written there. Try again in a moment.';
    const there = await cardWatch.markRemovable(at, askRemovable);
    if (cardWatch.folderOnCard(root, { cards: there.filter(cardWatch.isCard) }))
      return mainDrive.likeCard(what, root);
  }
  return '';
}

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
  // Whether the panel opens for it is the page's word ('popover-card'): not over an
  // offload. The page is told whether the panel is on screen now: Settings stay then.
  sendPopover('card-inserted', v, tray.isPopoverShown());
  tray.setCardPresent(cardWatch.current().length > 0);
}
function onGone(p) {
  sendPopover('card-gone', p);
  tray.setCardPresent(cardWatch.current().length > 0);
}
// After every scan. The panel is told when other volumes are mounted than before: a drive
// it found missing may be back. Which drive is used is decided again (tellDrive).
let mounts = null;
function onScan() {
  const now = found.map(v => v && v.path).sort().join('\n');
  if (mounts !== null && now !== mounts) sendPopover('volumes-changed');
  mounts = now;
  tellDrive();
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
  const roots = () => { const p = prefs(); return [p.projectsRoot, p.projectsRoot2, p.backupRoot].filter(Boolean); };
  const cardVolumes = () => {
    return cardWatch.watchedVolumes({ getVolumes: async () => (found = await getMountedVolumes()), roots: roots(),
      projects: writes.map(w => w.project), ask: askRemovable });
  };
  cardWatch.start({ getVolumes: cardVolumes, onCard, onGone, onScan, enrich: enrichCard, ours: (v) => cardWatch.isOurDrive(v, roots()) })
    .then(() => tray.setCardPresent(cardWatch.current().length > 0)).catch(() => {});
}

function showPanel(reason) { tray.showPopover(reason); }

function sendPopover(channel, ...data) {
  const p = tray.popover();
  try { if (p && !p.webContents.isDestroyed()) p.webContents.send(channel, ...data); } catch (_) {}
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
function runStarted(event, options, destinations, sources) {
  const o = options || {};
  lastRun = {
    dests: (Array.isArray(destinations) ? destinations : []).filter(d => d && typeof d.path === 'string').map(d => ({ path: d.path, name: String(d.name || '') })),
    skipKeys: Array.isArray(o.skipKeys) ? o.skipKeys.slice() : [],
    mode: typeof o.mode === 'string' ? o.mode : null,
    damage: null, lastRoll: isLastRoll(o.offload),
  };
  run = {
    plan: {
      destinations: Array.isArray(destinations) ? destinations.length : 1,
      verifies: modeVerifiesContents(o.mode),
      reread: o.mode === MODE.PRO && o.proDoubleRead === true,
    },
    state: {}, pct: -1, source: '',
  };
  // A roll of the panel: its drives are drives from now on, whatever is on them yet.
  const card = Array.isArray(sources) && sources[0] ? sources[0].path : '';
  if (o.offload && typeof o.offload.project === 'string' && open.includes(card)) {
    writes = writes.filter(w => w.card !== card || w.project !== o.offload.project)
      .concat({ card, project: o.offload.project, roots: lastRun.dests.map(d => path.dirname(path.resolve(d.path))) });
  }
  if (o.offload && card) endedOf({ path: card }, o.offload).add(o.offload.roll);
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
  mediaCheck.drop();   // nothing is left of it, unless the engine itself threw
  tray.setBusy(false);
  sendPopover('ingest-busy', false);
}

// ── The damage check ────────────────────────────────────────────────────────
// The damaged files of earlier rolls that a check of a card against its project named, as
// main found them: a run that passes over them says so, and not on the panel's word.
// The questions are counted when they are asked: an answer to an older one than the answer
// kept changes nothing, and neither does an error of an older one.
let asked = 0;
const knownOf = new Map();   // card and project -> { n, known, cleared } of cardVsProject, the last few
const filesOn = new Map();   // card -> { n, print, files } of damagedOnCard, over all projects and drives, the last few
const knownKey = (card, project) => card + '\n' + project;
const fileKey = (f) => f.rel + '|' + f.size + '|' + f.mtimeSec;   // the engine's skip key
function keep(map, k, x) {
  if (map.has(k) && x.n < map.get(k).n) return;
  map.delete(k); map.set(k, x);
  while (map.size > 20) map.delete(map.keys().next().value);
}
function keepKnown(card, project, n, known, cleared) { keep(knownOf, knownKey(card, project), { n, known, cleared }); }
// The same card: what was found on it stays until an answer for which every folder was read
// (found.all) does not name it, as the setup keeps its lines (bindings.js takeDamaged). An
// answer without a print says nothing about the card: it could not be read, or the question
// failed. Another card at that path has a print of its own.
function keepOnCard(card, n, print, found) {
  const was = filesOn.get(card);
  if (!print && was && was.print) return;
  const id = (f) => f.project + '\n' + f.rel, now = new Set(found.files.map(id));
  const stay = was && was.print === print && !found.all ? was.files.filter(f => !now.has(id(f))) : [];
  keep(filesOn, card, { n, print, files: found.files.concat(stay) });
}
// The damaged files of this card that its project has or had: those of the check of the card
// against the project, and with them what the setup found on the card for this project on
// any drive, under any name a roll had then, unless that check found the project to hold it
// otherwise. Each once.
function knownFiles(source, options) {
  const project = options.offload.project, { known, cleared } = knownOf.get(knownKey(source.path, project)) || { known: [], cleared: [] };
  const said = new Set(known.concat(cleared).map(fileKey));
  return known.concat((filesOn.get(source.path) || { files: [] }).files.filter(f => mainDrive.sameName(f.project, project) && !said.has(fileKey(f))));
}
// { known, again, broken }. known: those this roll passed over. again: the others, which it
// copies again if they are among its files; media-check.js names the ones its check has no
// answer for. broken: those of again by the dates of this roll alone, for when nothing else
// can be asked.
// Passed over by its skip key; and, said once, with the last roll of the offload, by its
// date: a damaged file that stays on the card because this offload does not copy its date
// is no less damaged. A date nobody ticked and one the panel dropped because it has nothing
// new look the same from here.
function passedOver(source, o) {
  const skipped = new Set(Array.isArray(o.skipKeys) ? o.skipKeys : []), own = o.dayFilter && Array.isArray(o.dayFilter.days) ? o.dayFilter.days : null;
  const rolls = splitRolls(o.offload), days = rolls.length ? rolls.map(r => r && r.day) : own;
  const stays = (f) => !!days && isLastRoll(o.offload) && !days.includes(f.day);
  const all = knownFiles(source, o), over = (f) => skipped.has(fileKey(f)) || stays(f), rest = all.filter(f => !over(f));
  const named = (f) => ({ path: f.rel, kind: f.kind, what: f.what, roll: f.roll, dayFolder: f.dayFolder });
  return { known: all.filter(over).map(named), again: rest.map(f => Object.assign(named(f), { size: f.size, mtimeSec: f.mtimeSec })),
    broken: rest.filter(f => !own || own.includes(f.day)).map(named) };
}
function splitRolls(offload) { return offload && offload.split && Array.isArray(offload.split.rolls) ? offload.split.rolls : []; }
function isLastRoll(offload) {
  const rolls = splitRolls(offload);
  return !rolls.length || (rolls[rolls.length - 1] || {}).roll === offload.roll;
}
// The rolls of the offload that began and did not end well (errors, stopped, the engine
// threw), for the quit question. Per roll: one that a Resume ends well is taken out again.
// noList: the rolls whose copies are good and whose checksum file could not be written.
let ended = { key: '', bad: new Set(), noList: new Set() };
const lacksList = (results) => results.some(r => r && (r.sidecarFailed || []).length > 0);
const hasErrors = (results) => results.some(r => r && (r.errors || !r.success));
function endedOf(source, offload) {
  const rolls = splitRolls(offload).map(r => r && r.roll);
  const key = JSON.stringify([source.path, offload.project, rolls.length ? rolls : [offload.roll]]);
  if (ended.key !== key) ended = { key, bad: new Set(), noList: new Set() };
  return ended.bad;
}
async function checkDamage(event, source, destinations, results, options) {
  let old = { known: [], again: [], broken: [] }, damage = null;
  try {
    if (!options || !options.offload) { mediaCheck.drop(); return; }
    old = passedOver(source, options);
    const others = [...endedOf(source, options.offload)].some(r => r !== options.offload.roll);
    ended.noList[lacksList(results) ? 'add' : 'delete'](options.offload.roll);
    if (run) Object.assign(run, { checking: others ? 'errors' : 'good', results });   // the check can still add errors to them
    damage = await mediaCheck.answer({ source, destinations, results, options, known: old.known, again: old.again, tell: (d) => relay(event, 'copy-progress', d) });
  } catch (_) { try { mediaCheck.drop(); damage = mediaCheck.broken(results, old.known, old.again); } catch (e) { damage = { files: 0, left: 0, damaged: [], known: old.known.concat(old.broken), failed: true }; } }
  if (run) run.checking = '';
  if (lastRun) lastRun.damage = damage;
  for (const r of results) if (r) r.damage = damage;
  // After the check: it can have found that a copy is no good one.
  if (!hasErrors(results)) endedOf(source, options.offload).delete(options.offload.roll);
}
function copyStopped() { mediaCheck.stop(); }

// The words of the quit question when nothing copies any more and every open offload is in
// its last finish step; '' otherwise, and main.js says that an ingest runs. The damage check
// comes before that step: the copies are made, but not between two rolls of one offload.
function quitText(what) {
  if (run && run.checking && lastRun && lastRun.lastRoll) return what === 'message' ? 'The damage check of the last offload is still running.'
    : (run.checking === 'errors' || hasErrors(run.results) ? 'The offload has errors. Do not format this card.' : modeVerifiesContents(lastRun.mode) ? (ended.noList.size ? 'The copies are verified, but a checksum file is missing.' : 'The copies are verified.') : 'The copies are finished.')
      + ' Quitting now ends the check, and the reports are not written.';
  if (run || !open.length || finish.writingLast() < open.length) return '';
  return what === 'message' ? 'The reports of the last offload are still being written.'
    : 'Nothing is being copied any more. Quitting now can leave the reports, the history line or the notification out.';
}

module.exports = { init, ready, showPanel, sendPopover, openFull, fullWindowClosed, runStarted, relay, runEnded, checkDamage, copyStopped,
  volumesChanged, isRunning: () => !!run, offloadOn: () => open.length > 0, quitText };
