// ingesto — Professional Camera Media Ingest
// Copyright (C) 2026 Just Edit (Arnaud Augst)
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.


const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Subscribes `listener` to a channel and returns the function that removes
// that listener, and only that one: another part of the window listening on
// the same channel keeps its subscription.
function subscribe(channel, listener) {
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const ingestoAPI = {
  getVolumes:           ()              => ipcRenderer.invoke('get-volumes'),
  browseFolder:         ()              => ipcRenderer.invoke('browse-folder'),
  exportPresets:        (data)          => ipcRenderer.invoke('export-presets', data),
  importPresets:        ()              => ipcRenderer.invoke('import-presets'),
  pauseCopy:            ()              => ipcRenderer.invoke('pause-copy'),
  resumeCopy:           ()              => ipcRenderer.invoke('resume-copy'),
  onPauseHeld: (cb) => {
    return subscribe('pause-held', () => cb());
  },
  exportSettings:       (data)          => ipcRenderer.invoke('export-settings', data),
  importSettings:       ()              => ipcRenderer.invoke('import-settings'),
  resolvePath:          (p)             => ipcRenderer.invoke('resolve-path', p),
  startCopy:            (args)          => ipcRenderer.invoke('start-copy', args),
  cancelCopy:           ()              => ipcRenderer.invoke('cancel-copy'),
  recopyFailed:         (args)          => ipcRenderer.invoke('recopy-failed', args),
  openExternal:         (url)           => ipcRenderer.invoke('open-external', url),
  revealPath:           (p)             => ipcRenderer.invoke('reveal-path', p),
  ejectVolume:          (p)             => ipcRenderer.invoke('eject-volume', p),
  redoDoubleRead:       (args)          => ipcRenderer.invoke('redo-double-read', args),
  isRemovable:          (p)             => ipcRenderer.invoke('is-removable', p),
  setPowerBlock:        (on)            => ipcRenderer.invoke('set-power-block', on),
  ntfySend:             (opts)          => ipcRenderer.invoke('ntfy-send', opts),
  diskFree:             (p)             => ipcRenderer.invoke('disk-free', p),
  folderSize:           (p)             => ipcRenderer.invoke('folder-size', p),
  checkPaths:           (entries)       => ipcRenderer.invoke('check-paths', entries),
  reportRead:           (p)             => ipcRenderer.invoke('report-read', p),
  handoff:              (doc, argv, keep) => ipcRenderer.invoke('handoff', doc, argv, keep),
  reportWrite:          (p,html,keep)   => ipcRenderer.invoke('report-write', p, html, keep===true),
  reportOpen:           (p)             => ipcRenderer.invoke('report-open', p),
  reportWriteNamed:     (p,name,c,app)  => ipcRenderer.invoke('report-write-named', p, name, c, app),
  runHook:              (argv, tpl)     => ipcRenderer.invoke('run-hook', argv, tpl),
  getVersion:           ()              => ipcRenderer.invoke('get-version'),
  loadPrefs:            ()              => ipcRenderer.invoke('load-prefs'),
  savePrefs:            (p)             => ipcRenderer.invoke('save-prefs', p),
  scanDestCounterFull:  (paths, tpl)    => ipcRenderer.invoke('scan-dest-counter-full', paths, tpl),
  checkCounterCollision:(paths, counter, tpl)=> ipcRenderer.invoke('check-counter-collision', paths, counter, tpl),
  resumeFind:     (paths, tpl)             => ipcRenderer.invoke('resume-find', paths, tpl),
  resumeProbe:    (ask)                    => ipcRenderer.invoke('resume-probe', ask),
  detectCamera:         (p)             => ipcRenderer.invoke('detect-camera', p),
  inspectCard:          (p, probeWrite, destRoots) => ipcRenderer.invoke('inspect-card', p, probeWrite, destRoots),
  cardFacts:            (p)                 => ipcRenderer.invoke('card-facts', p),
  historyLocalRead:     ()                  => ipcRenderer.invoke('history-local-read'),
  historyLocalAppend:   (entries)           => ipcRenderer.invoke('history-local-append', entries),
  historyLocalClear:    ()                  => ipcRenderer.invoke('history-local-clear'),
  historyLocalPurge:    (days)              => ipcRenderer.invoke('history-local-purge', days),
  historyExport:        (files)             => ipcRenderer.invoke('history-export', files),
  verifyFolder:         (p)             => ipcRenderer.invoke('verify-folder', p),
  cancelVerify:         ()              => ipcRenderer.invoke('cancel-verify'),
  onVerifyProgress: (cb) => {
    return subscribe('verify-progress', (_, d) => cb(d));
  },
  onCopyProgress: (cb) => {
    return subscribe('copy-progress', (_, d) => cb(d));
  },
  onCopyComplete: (cb) => {
    return subscribe('copy-complete', (_, d) => cb(d));
  },
  onFinderDrop: (cb) => {
    return subscribe('finder-drop', (_, p, clientX) => cb(p, clientX));
  },
  onVolumesChanged: (cb) => {
    return subscribe('volumes-changed', () => cb());
  },
  onUpdateAvailable: (cb) => {
    return subscribe('update-available', (_, d) => cb(d));
  },
  // A second launch is refused so two windows cannot give two cards the same
  // counter. The window says so, rather than letting it vanish without a word.
  onSecondInstance: (cb) => {
    return subscribe('second-instance-blocked', () => cb());
  },
  platform: process.platform,
  getPathForFile: (file) => {
    try { return webUtils ? webUtils.getPathForFile(file) : (file.path || ''); }
    catch(_) { return file.path || ''; }
  },
  winMinimize:  () => ipcRenderer.send('win-minimize'),
  winMaximize:  () => ipcRenderer.send('win-maximize'),
  winClose:     () => ipcRenderer.send('win-close'),
  onMaximizeChange: (cb) => {
    const offMax   = subscribe('win-maximized',   () => cb(true));
    const offUnmax = subscribe('win-unmaximized', () => cb(false));
    return () => { offMax(); offUnmax(); };
  }
};

// Offload: the menu bar panel's own calls, in one block so upstream merges
// touch nothing above. Inline because a sandboxed preload cannot require a
// file of its own.
Object.assign(ingestoAPI, {
  popoverRendered:      ()              => ipcRenderer.send('popover-rendered'),
  popoverResize:        (h)             => ipcRenderer.send('popover-resize', h),
  popoverHold:          (on)            => ipcRenderer.send('popover-hold', !!on),
  popoverRun:           (cards)         => ipcRenderer.send('popover-run', cards),
  popoverCard:          ()              => ipcRenderer.send('popover-card'),
  popoverResult:        (bad, isNew)    => ipcRenderer.send('popover-result', !!bad, !!isNew),
  popoverHide:          ()              => ipcRenderer.send('popover-hide'),
  openFullWindow:       ()              => ipcRenderer.invoke('open-full-window'),
  ingestRunning:        ()              => ipcRenderer.invoke('ingest-running'),
  skipDamageCheck:      ()              => ipcRenderer.invoke('skip-damage-check'),
  onPopoverShown:       (cb)            => subscribe('popover-shown', (_, d) => cb(d)),
  onIngestBusy:         (cb)            => subscribe('ingest-busy', (_, on) => cb(on)),
  cardsCurrent:         ()              => ipcRenderer.invoke('cards-current'),
  cardsRefresh:         ()              => ipcRenderer.invoke('cards-refresh'),
  onCardInserted:       (cb)            => subscribe('card-inserted', (_, v, shown) => cb(v, shown)),
  onCardGone:           (cb)            => subscribe('card-gone', (_, p) => cb(p)),
  onVolumesChanged:     (cb)            => subscribe('volumes-changed', () => cb()),
  offloadPrefsLoad:     ()              => ipcRenderer.invoke('offload-prefs-load'),
  offloadPrefsSave:     (p)             => ipcRenderer.invoke('offload-prefs-save', p),

  // -- card days (phase 3) --
  cardDays:             (p, rollover)   => ipcRenderer.invoke('card-days', p, rollover),


  // -- rolls (phase 4) --
  scanRolls:            (paths, tpl)    => ipcRenderer.invoke('scan-rolls', paths, tpl),
  checkRollCollision:   (paths, letter, n, tpl) => ipcRenderer.invoke('check-roll-collision', paths, letter, n, tpl),


  // -- projects (phase 5) --
  projectsList:         ()              => ipcRenderer.invoke('projects-list'),
  projectState:         (name)          => ipcRenderer.invoke('project-state', name),
  projectCardCheck:     (name, card, rollover) => ipcRenderer.invoke('project-card-check', name, card, rollover),
  projectEnsure:        (name, card, folder) => ipcRenderer.invoke('project-ensure', name, card, folder),
  resumeRefusal:        (dests, card)   => ipcRenderer.invoke('resume-refusal', dests, card),
  projectRememberCamera: (name, label, letter) => ipcRenderer.invoke('project-remember-camera', name, label, letter),


  // -- the main drive: a first and a second choice --
  mainDrive:            ()              => ipcRenderer.invoke('main-drive-now'),
  onMainDrive:          (cb)            => subscribe('main-drive', (_, d) => cb(d)),


  // -- reports (phase 7b) --
  offloadFinish:        (payload)       => ipcRenderer.invoke('offload-finish', payload),
  offloadFinishRun:     (payload)       => ipcRenderer.invoke('offload-finish-run', payload),
  offloadEject:         (card)          => ipcRenderer.invoke('offload-eject', card),
  openReport:           (p)             => ipcRenderer.invoke('open-report', p),


  // -- end of the panel's calls --
  browseFolderHeld:     ()              => ipcRenderer.invoke('offload-browse-folder'),
  pickedCard:           (p)             => ipcRenderer.invoke('picked-card', p),
  getLoginItem:         ()              => ipcRenderer.invoke('offload-login-item'),
  setLoginItem:         (on)            => ipcRenderer.invoke('offload-login-item', !!on),
});

// Offload: light or dark, for both windows (appearance.js).
Object.assign(ingestoAPI, {
  appearance:           ()              => ipcRenderer.invoke('appearance-get'),
  setAppearance:        (v)             => ipcRenderer.invoke('appearance-set', v),
  onAppearance:         (cb)            => subscribe('appearance-changed', (_, v) => cb(v)),
});

// main.js always creates the window with contextIsolation: true, so the API
// goes through contextBridge. The other branch is a fallback for a window
// created without isolation, where contextBridge is not available.
if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('ingesto', ingestoAPI);
} else {
  // Without isolation: exposed directly on window.
  window.ingesto = ingestoAPI;
}

