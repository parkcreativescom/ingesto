#!/usr/bin/env node
// The bridge between the window and the main process (src/main/preload.js),
// loaded with a stand-in for Electron: what each subscription removes.
//
//   node scripts/test-preload.js
//
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

const ipcRenderer = new EventEmitter();
const passed = [];
ipcRenderer.invoke = async (...a) => { passed.push(a); return null; };
ipcRenderer.send = (...a) => { passed.push(a); };
let api = null;
const electron = { ipcRenderer, webUtils: null, contextBridge: { exposeInMainWorld: (name, value) => { api = value; } } };
const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'preload.js'), 'utf8');
vm.runInNewContext(code, { require: (m) => (m === 'electron' ? electron : require(m)), process: { contextIsolated: true, platform: 'darwin' }, console });

console.log('\nan unsubscribe removes its own listener, not the others');
{
  ok(api && typeof api.onVerifyProgress === 'function', 'the bridge is exposed');
  const got = { a: 0, b: 0 };
  const offA = api.onVerifyProgress(() => got.a++);
  api.onVerifyProgress(() => got.b++);
  ipcRenderer.emit('verify-progress', {}, { index: 1 });
  offA();
  ipcRenderer.emit('verify-progress', {}, { index: 2 });
  ok(got.a === 1, 'the listener that unsubscribed hears nothing more');
  ok(got.b === 2, 'the other listener on the same channel still hears everything');

  const seen = [];
  const off = api.onMaximizeChange(v => seen.push(v));
  const other = []; api.onMaximizeChange(v => other.push(v));
  ipcRenderer.emit('win-maximized'); off(); ipcRenderer.emit('win-unmaximized');
  ok(seen.join() === 'true' && other.join() === 'true,false', 'the same for the two channels of the window size');

  // Every on...() subscription returns its own remover.
  const subs = Object.keys(api).filter(k => /^on[A-Z]/.test(k));
  const counts = subs.map(k => {
    const before = ipcRenderer.eventNames().reduce((n, e) => n + ipcRenderer.listenerCount(e), 0);
    const offK = api[k](() => {});
    const mid = ipcRenderer.eventNames().reduce((n, e) => n + ipcRenderer.listenerCount(e), 0);
    offK();
    const after = ipcRenderer.eventNames().reduce((n, e) => n + ipcRenderer.listenerCount(e), 0);
    return [k, mid > before && after === before];
  });
  const bad = counts.filter(c => !c[1]).map(c => c[0]);
  ok(subs.length >= 8 && bad.length === 0, `every subscription (${subs.length}) removes exactly what it added` + (bad.length ? ' : ' + bad.join(', ') : ''));
}

// Every call of the panel: what the page gives is what main's handler gets (M11, G7). The
// list is read from the page's own code, so a new call without a line here fails.
console.log('\nthe panel\'s calls hand over what they are given');
{
  const DOES = {
    popoverRendered: 'popover-rendered', popoverResize: 'popover-resize', popoverHold: 'popover-hold', popoverRun: 'popover-run', popoverCard: 'popover-card', popoverResult: 'popover-result', popoverHide: 'popover-hide',
    openFullWindow: 'open-full-window', ingestRunning: 'ingest-running', skipDamageCheck: 'skip-damage-check', cardsCurrent: 'cards-current', cardsRefresh: 'cards-refresh', offloadPrefsLoad: 'offload-prefs-load', offloadPrefsSave: 'offload-prefs-save',
    cardDays: 'card-days', checkRollCollision: 'check-roll-collision', projectsList: 'projects-list', projectState: 'project-state', projectCardCheck: 'project-card-check', projectEnsure: 'project-ensure',
    resumeRefusal: 'resume-refusal', projectRememberCamera: 'project-remember-camera', mainDrive: 'main-drive-now', offloadFinish: 'offload-finish', offloadFinishRun: 'offload-finish-run', offloadEject: 'offload-eject',
    openReport: 'open-report', browseFolderHeld: 'offload-browse-folder', pickedCard: 'picked-card', getLoginItem: 'offload-login-item', setLoginItem: 'offload-login-item',
    appearance: 'appearance-get', setAppearance: 'appearance-set',
  };
  // As many arguments as the page gives at most; the switches take true or false.
  const GIVES = { popoverResize: [300], popoverHold: [true], popoverRun: [['/Volumes/A', '/Volumes/B']], popoverResult: [true, false], offloadPrefsSave: [{ a: 1 }], cardDays: ['/c', 4], checkRollCollision: [['/a'], 'A', [1], 't'], projectState: ['N'],
    projectCardCheck: ['N', '/c', 4], projectEnsure: ['N', '/c', '/folder'], resumeRefusal: [['/a', '/b'], '/c'], projectRememberCamera: ['N', 'Sony FX3', 'A'], offloadFinish: [{ p: 1 }], offloadFinishRun: [{ p: 2 }], offloadEject: [{ path: '/c', print: 'x' }], openReport: ['/r'], pickedCard: ['/p'], setLoginItem: [true], setAppearance: ['dark'] };
  const dir = path.join(__dirname, '..', 'src', 'renderer', 'popover');
  const page = ['bindings.js', 'screens.js'].map(n => fs.readFileSync(path.join(dir, n), 'utf8')).join('\n');
  const used = [...new Set([...page.matchAll(/(?:API|window\.ingesto)\.([a-zA-Z]+)\(/g)].map(m => m[1]))].filter(n => !/^on[A-Z]/.test(n));
  // Upstream's own calls, which the full window uses as well.
  const UPSTREAM = ['getVersion', 'cardFacts', 'checkPaths', 'diskFree', 'startCopy', 'cancelCopy', 'revealPath', 'ejectVolume'];
  ok(used.length > 25 && used.every(n => DOES[n] || UPSTREAM.includes(n)), 'the calls the page makes are known here' + used.filter(n => !DOES[n] && !UPSTREAM.includes(n)).map(n => ' : ' + n).join(''));
  const bad = [];
  for (const n of used.filter(n => DOES[n])) {
    passed.length = 0; const give = GIVES[n] || []; api[n](...give);
    const got = passed[0] || [];
    if (passed.length !== 1 || got[0] !== DOES[n] || JSON.stringify(got.slice(1)) !== JSON.stringify(give)) bad.push(n + ' ' + JSON.stringify(got));
  }
  ok(bad.length === 0, 'each to its channel, with every argument in its place' + bad.map(b => ' : ' + b).join(''));
  // And back: what main sends with an event reaches the page whole.
  const got = []; api.onCardInserted((...a) => got.push(a)); ipcRenderer.emit('card-inserted', {}, { path: '/c' }, true);
  let changed = 0; api.onVolumesChanged(() => changed++); ipcRenderer.emit('volumes-changed', {});
  const told = []; api.onMainDrive((...a) => told.push(a)); ipcRenderer.emit('main-drive', {}, { folder: '/f' }); ok(JSON.stringify(told) === '[[{"folder":"/f"}]]', 'main\'s answer about the main drive comes whole');
  ok(JSON.stringify(got) === '[[{"path":"/c"},true]]' && changed === 1, 'a card comes with whether the panel was on screen; other volumes are announced');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
