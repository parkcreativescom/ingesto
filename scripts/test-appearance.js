#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Light or dark (src/main/appearance.js): one stored value, given to Electron before a
// window exists, changed from either window and told to both, and kept over a restart.
//
//   node scripts/test-appearance.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('./lib/harness');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

const read = (...p) => fs.readFileSync(path.join(H.ROOT, 'src', ...p), 'utf8');
const css = read('renderer', 'theme.css');
const [LIGHT, DARK] = [...css.matchAll(/--bg:\s*(#[0-9A-Fa-f]{6})/g)].map(m => m[1]);

// Electron's nativeTheme, on a Mac that is dark or not; windowsAt: how many windows there
// were at each change.
function fakeTheme(macDark, windowsAt) {
  let source = 'system', change = () => {};
  return {
    get themeSource() { return source; },
    set themeSource(v) { source = v; if (windowsAt) windowsAt.push(count()); change(); },
    get shouldUseDarkColors() { return source === 'system' ? macDark : source === 'dark'; },
    on(ev, fn) { if (ev === 'updated') change = fn; },
  };
}
let count = () => 0;

(async () => {
  const windowsAt = [], theme = fakeTheme(false, windowsAt);
  const { call, made, userData } = H.loadMain({ ready: true, nativeTheme: theme });
  count = () => made.windows.length;
  await new Promise(r => setTimeout(r, 20));
  const file = path.join(userData, 'offload-prefs.json');
  const stored = () => JSON.parse(fs.readFileSync(file, 'utf8')).appearance;

  console.log('\nthe value');
  ok(await call('appearance-get') === 'system' && theme.themeSource === 'system', 'as the Mac, until somebody chooses');
  ok(windowsAt.length === 1 && windowsAt[0] === 0 && made.windows.length === 1, 'given to Electron once at load, before any window');
  await call('open-full-window');
  const panel = made.windows.find(w => /popover\.html$/.test(w.file)), full = made.windows.find(w => /index\.html$/.test(w.file));
  const grounds = { panel: [panel.opts.backgroundColor], full: [full.opts.backgroundColor] };
  panel.setBackgroundColor = (c) => grounds.panel.push(c); full.setBackgroundColor = (c) => grounds.full.push(c);
  const told = (w) => w.webContents.sent.filter(m => m.ch === 'appearance-changed').map(m => m.payload).join();

  ok(await call('appearance-set', 'dark') === 'dark' && theme.themeSource === 'dark' && stored() === 'dark', 'dark: stored, and given to Electron');
  ok(told(panel) === 'dark' && told(full) === 'dark', 'both windows are told');
  for (const v of ['blue', '', null, undefined, 1, true, ['light'], { appearance: 'light' }, 'Light']) {
    const got = await call('appearance-set', v);
    if (got !== 'dark' || stored() !== 'dark' || theme.themeSource !== 'dark') ok(false, JSON.stringify(v) + ' is refused');
  }
  ok(told(panel) === 'dark', 'anything else is refused: the answer is the value in force, and nobody is told');

  console.log('\none owner');
  const old = Object.assign(await call('offload-prefs-load'), { appearance: 'light', operator: 'Op' });
  const saved = await call('offload-prefs-save', old);
  ok(saved.operator === 'Op' && saved.appearance === 'dark' && stored() === 'dark' && await call('appearance-get') === 'dark', 'the panel saves its settings with an old copy: the appearance stays');
  await call('appearance-set', 'light');
  ok(JSON.parse(fs.readFileSync(file, 'utf8')).operator === 'Op' && stored() === 'light', 'and a new appearance leaves the other settings alone');
  fs.mkdirSync(file + '.tmp');   // the file cannot be written
  const err = console.error; console.error = () => {};
  const got = await call('appearance-set', 'dark');
  console.error = err; fs.rmdirSync(file + '.tmp');
  ok(got === 'light' && theme.themeSource === 'light' && told(full) === 'dark,light', 'what cannot be stored is not applied either');

  console.log('\nthe windows\' ground');
  ok(LIGHT && DARK && LIGHT !== DARK && ['panel', 'full'].every(k => grounds[k].join() === [LIGHT, DARK, LIGHT].join()), 'is --bg of theme.css, light, dark and light again, in both windows: ' + grounds.full.join(', '));
  full.close();
  ok(await call('appearance-set', 'dark') === 'dark' && grounds.full.length === 3 && grounds.panel.length === 4, 'a closed window is left alone');

  console.log('\na restart');
  const start = (dir, macDark) => {
    const f = require.resolve('../src/main/appearance'); delete require.cache[f];
    const t = fakeTheme(macDark), A = require(f), handlers = {};
    A.init({ ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, nativeTheme: t, userData: dir, windows: () => [] });
    return { t, A, get: () => handlers['appearance-get']() };
  };
  {
    const a = start(userData, false);
    ok(await a.get() === 'dark' && a.t.themeSource === 'dark' && a.A.ground() === DARK, 'the choice is there again before anything is drawn');
    fs.writeFileSync(file, JSON.stringify({ appearance: 'blue' }));
    const b = start(userData, true);
    ok(await b.get() === 'system' && b.A.ground() === DARK, 'a value nobody knows in the file: as the Mac');
  }

  console.log('\nthe switch in both Settings');
  for (const [page, id, code] of [['popover.html', 'st-look', read('renderer', 'popover', 'bindings.js')], ['index.html', 'set-look', read('renderer', 'scripts', 'settings.js') + read('renderer', 'scripts', 'bindings.js')]]) {
    const html = read('renderer', page);
    const group = (html.match(new RegExp('<div [^>]*id="' + id + '"[^>]*>[\\s\\S]*?</div>')) || [''])[0];
    ok(/role="radiogroup"/.test(group) && [...group.matchAll(/data-look="([a-z]+)"[^>]*role="radio"[^>]*>([^<]+)</g)].map(m => m.slice(1).join(' ')).join() === 'system System,light Light,dark Dark', page + ': System, Light, Dark');
    ok(html.indexOf('href="theme.css"') > 0 && html.indexOf('href="theme.css"') < html.search(/href="(styles|popover\/popover)\.css"/), page + ' loads theme.css before its own sheet');
    // The page's own functions, over three buttons.
    const buttons = ['system', 'light', 'dark'].map(v => ({ dataset: { look: v }, attrs: {}, focused: 0, setAttribute(k, x) { this.attrs[k] = x; }, focus() { this.focused++; } }));
    const on = {}, sent = []; let hear = null;
    const ingesto = { appearance: async () => 'light', setAppearance: async (v) => { sent.push(v); return v; }, onAppearance: (f) => { hear = f; } };
    const document = { querySelectorAll: () => buttons };
    const bind = (sel, type, f) => { if (sel.startsWith('#' + id)) on[type] = f; };
    const src = page === 'popover.html'
      ? code.slice(code.indexOf('function drawLook'), code.indexOf("bind('#idle-cards'"))
      : code.slice(code.indexOf('function drawLook'), code.indexOf('// Show a section')) + code.slice(code.indexOf("on('#set-look', 'click'"));
    new Function('API', 'window', 'document', 'bind', 'on', src)(ingesto, { ingesto }, document, bind, bind);
    const settle = () => new Promise(r => setTimeout(r, 0));
    const chosen = () => buttons.filter(b => b.attrs['aria-checked'] === 'true' && b.tabIndex === 0).map(b => b.dataset.look).join();
    await settle(); ok(chosen() === 'light', 'it opens on the value in force');
    on.click.call(buttons[2], { target: { closest: () => buttons[2] } }); await settle(); ok(sent.join() === 'dark' && chosen() === 'dark', 'a press chooses');
    const key = async (k, i) => { let stopped = false; on.keydown.call(null, { key: k, target: buttons[i], preventDefault() { stopped = true; } }); await settle(); return stopped; };
    ok(await key('ArrowRight', 2) && chosen() === 'system' && buttons[0].focused === 1 && await key('ArrowLeft', 0) && chosen() === 'dark', 'the arrow keys move and choose, around the ends');
    ok(!(await key('Tab', 2)) && sent.length === 3, 'any other key is left alone');
    hear('light'); ok(chosen() === 'light' && sent.length === 3, 'a change made in the other window is drawn, not sent');
  }

  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
