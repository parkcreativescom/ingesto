// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The panel's page without a window: state.js, logic.js, screens.js and
// bindings.js run in a vm, in the order popover.html loads them, over stand-ins
// for the DOM (plain objects, one per id or selector) and for window.ingesto
// (every call answers null unless the test gives it an answer, and is
// recorded). The real handlers run: a test fires a click or a change on a
// selector and reads what the page did (P, the elements, the calls to main).
// The settings are kept: what the page saves is merged into what it loaded, with
// the rules of src/main/offload-prefs.js, and the whole is answered, as main does.
//
// The page's own delays (setTimeout, setInterval) and the one of settle are divided
// by SPEED, so that a test does not wait out the pauses meant for a person. Their
// order stays. A test waits with page.settle, never with Node's own setTimeout.
//
//   const page = await require('./lib/panel-page').load({ api: { cardDays: async () => ... } });
//   page.fire('#su-only-new', 'change', { checked: true });
//   page.el('rn-phase').textContent; page.calls.filter(c => c.name === 'popoverRun');
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const offloadPrefs = require('../../src/main/offload-prefs');

// PANEL_PAGE_SPEED=1 runs the page at its real pace.
const SPEED = Number(process.env.PANEL_PAGE_SPEED) > 0 ? Number(process.env.PANEL_PAGE_SPEED) : 5;
const sooner = (timer) => (f, ms, ...a) => timer(f, (Number(ms) || 0) / SPEED, ...a);

function makeEl(id) {
  const listeners = {};
  let text = '';
  const e = {
    // Text set on an element takes its children away, as in a browser.
    get textContent() { return text; }, set textContent(t) { text = String(t); this.children = []; },
    id, hidden: false, className: '', value: '', checked: false, disabled: false, title: '', type: '', name: '',
    style: {}, dataset: {}, attrs: {}, children: [], listeners,
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k]; },
    appendChild(c) { this.children.push(c); return c; },
    removeChild() {}, remove() {}, focus() {}, blur() {}, scrollIntoView() {},
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },
    contains() { return false; },
    parentElement: { querySelector() { return null; } },
    closest() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { top: 0, bottom: 0, height: 0, width: 0 }; },
  };
  return e;
}

// opts.api: answers for window.ingesto calls ({ name: fn }); opts.now: Date.now stand-in.
async function load(opts) {
  const o = opts || {};
  const els = new Map(), sels = new Map(), calls = [], events = {};
  const el = (id) => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); };
  const sel = (s) => { if (!sels.has(s)) sels.set(s, makeEl(s)); return sels.get(s); };
  const docListeners = {};
  const document = {
    getElementById: el,
    querySelectorAll: (s) => [sel(s)],
    querySelector: (s) => sel(s),
    createElement: () => makeEl('x'),
    createTextNode: (t) => { const n = makeEl('#text'); n.textContent = String(t); return n; },
    addEventListener(t, f) { (docListeners[t] = docListeners[t] || []).push(f); },
    activeElement: null,
  };
  // window.ingesto: the events are kept for the test to send; every other call is recorded.
  const EVENT_CALLS = new Set(['onCardInserted', 'onCardGone', 'onPopoverShown', 'onIngestBusy', 'onCopyProgress', 'onMainDrive', 'onVolumesChanged']);
  const answers = Object.assign({
    offloadPrefsLoad: async () => ({ projectsRoot: '/Volumes/RAID/Projects', backupRoot: '/Volumes/BACKUP/Projects', verifyLevel: 'verify', rolloverHour: 4,
      role: 'DIT', operator: '', operatorDefault: 'bp', cameraTemplate: '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}', soundTemplate: '{shootdate}_Day{day}/Sound_Media/{roll}', autoOpen: true }),
    getVersion: async () => '0.0.0', getLoginItem: async () => false, ingestRunning: async () => false, cardsCurrent: async () => [],
    projectsList: async () => [], projectEnsure: async () => ({ ok: true, paths: [] }),
  }, o.api || {});
  // The settings as main keeps them: loaded once, each saved part merged in.
  let kept = null;
  const loadPrefs = answers.offloadPrefsLoad;
  answers.offloadPrefsLoad = async () => { kept = await loadPrefs(); return Object.assign({}, kept); };
  if (!(o.api && o.api.offloadPrefsSave)) answers.offloadPrefsSave = async (p) => {
    kept = Object.assign({}, kept, offloadPrefs.clean(Object.assign({}, kept, p), kept));
    return Object.assign({}, kept);
  };
  const ingesto = new Proxy({}, { get(_, name) {
    if (EVENT_CALLS.has(name)) return (cb) => { events[name] = cb; };
    return (...args) => { calls.push({ name, args }); return Promise.resolve(typeof answers[name] === 'function' ? answers[name](...args) : null); };
  } });
  const ctx = { console, Date, Math, JSON, Promise, Number, String, Array, Object, Set, Map, Error,
    setTimeout: sooner(setTimeout), clearTimeout, setInterval: sooner(setInterval), clearInterval, document, ResizeObserver: class { observe() {} } };
  ctx.window = ctx; ctx.self = ctx; ctx.ingesto = ingesto;
  vm.createContext(ctx);
  const html = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover.html'), 'utf8');
  const shared = [...html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g)].map(m => m[1]);
  for (const f of shared) vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'shared', f), 'utf8'), ctx, { filename: f });
  for (const f of ['state.js', 'logic.js', 'screens.js', 'bindings.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'popover', f), 'utf8'), ctx, { filename: f });
  }
  // The start-up of bindings.js is async: let it finish (first screen, "rendered").
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  const page = {
    ctx, calls, events, el, sel,
    get: (name) => vm.runInContext(name, ctx),
    fire(selector, type, props) {
      const target = sel(selector);
      const ev = Object.assign({ type, target, preventDefault() {}, stopPropagation() {}, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false }, props || {});
      if (props && 'checked' in props) target.checked = props.checked;
      // The setup hears every press on anything in it before that thing does. A press is a
      // pointerdown and then a click; of one on a control that is off Chromium sends the first only.
      if (/^(#su-|\.step|\.seg-btn)/.test(selector)) {
        const off = selector === '.step' ? sel('.slate .step').disabled : selector[0] === '#' && el(selector.slice(1)).disabled;
        for (const t of (type === 'click' ? ['pointerdown'] : []).concat(off ? [] : type)) for (const f of el('scr-setup').listeners[t] || []) f.call(el('scr-setup'), Object.assign({}, ev, { type: t }));
      }
      for (const f of target.listeners[type] || []) f.call(target, ev);
    },
    // Lets pending promises and the short timers of the page run.
    async settle(ms) { await new Promise(r => setTimeout(r, (ms || 0) / SPEED)); await new Promise(r => setImmediate(r)); },
    // Waits until the page is as far as f says; on a busy Mac that takes longer than any fixed pause.
    async until(f, what) {
      for (let i = 0; i < 1000 && !f(); i++) await new Promise(r => setTimeout(r, 10));
      if (!f()) throw new Error('waited in vain for ' + (what || 'the page'));
      await new Promise(r => setImmediate(r));
    },
    // An event that reaches the document only: a mouse button or a key let go.
    fireDoc(type, props) { for (const f of docListeners[type] || []) f(Object.assign({ type, preventDefault() {}, stopPropagation() {} }, props || {})); },
    calledWith: (name) => calls.filter(c => c.name === name),
  };
  return page;
}

module.exports = { load };
