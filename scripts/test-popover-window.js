#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The menu bar shell, run through main.js's ready path with the harness's
// stand-in for Electron: no window and no Dock icon at launch, a tray and its
// panel instead, the full window on demand with its Dock icon, the quit guard
// still in place, and a run's progress going only to the window that started it.
//
//   node scripts/test-popover-window.js
//
'use strict';
const path = require('path');
const H = require('./lib/harness');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

(async () => {
  // What main hands to the card watch (onCard, getVolumes), kept to send it a card.
  const cw = require(path.join(H.ROOT, 'src', 'main', 'card-watch'));
  const realStart = cw.start; let watch = null;
  cw.start = (o) => { watch = o; return realStart(o); };
  const asked = [];   // the questions main asked
  const { call, handlers, made, sent } = H.loadMain({ ready: true, dialog: { showMessageBox: async (_, o) => { asked.push(o); return { response: 1 }; } } });
  // whenReady resolves on the next turn of the event loop.
  await new Promise(r => setTimeout(r, 20));
  const { ctl } = require(path.join(H.ROOT, 'src', 'main', 'run-control'));
  const isFull = w => w.opts && w.opts.minWidth === 1200;
  const isPanel = w => w.opts && w.opts.width === 420 && w.opts.frame === false;

  console.log('\nat launch');
  {
    ok(made.dock.includes('hide'), 'the Dock icon is hidden');
    ok(made.trays.length === 1, 'one tray icon');
    ok(/trayTemplate\.png$/.test(made.trays[0].image.path), 'with the template image (tinted by macOS)');
    ok(!made.windows.some(isFull), 'no full window is created');
    const panels = made.windows.filter(isPanel);
    ok(panels.length === 1 && panels[0].visible === false, 'the panel exists, hidden, 420 px wide');
    ok(panels[0] && /popover\.html$/.test(panels[0].file), 'and loads popover.html');
    ok(panels[0] && panels[0].opts.skipTaskbar && panels[0].opts.alwaysOnTop && panels[0].opts.webPreferences.contextIsolation === true
       && panels[0].opts.webPreferences.nodeIntegration === false, 'frameless, on top, isolated like the full window');
  }

  console.log('\nthe panel\'s IPC');
  for (const ch of ['popover-rendered', 'popover-resize', 'popover-hold', 'popover-hide', 'open-full-window'])
    ok(typeof handlers[ch] === 'function', ch + ' is registered');
  for (const ch of ['cards-current', 'cards-refresh'])
    ok(typeof handlers[ch] === 'function', ch + ' is registered');
  {
    const real = cw.refresh; let looks = 0;
    cw.refresh = (...a) => { looks++; return real.apply(cw, a); };
    const got = await call('cards-refresh');
    cw.refresh = real;
    ok(looks === 1 && Array.isArray(got), 'cards-refresh looks again (one scan) and answers the cards mounted now');
  }

  const panel = made.windows.find(isPanel);
  const tray = made.trays[0];
  console.log('\nshowing and hiding');
  {
    tray.events.click[0]();
    ok(!panel.visible, 'a click before the page is drawn shows nothing yet');
    call('popover-rendered');
    ok(panel.visible, 'and the panel opens once the page says it is drawn');
    call('popover-resize', 300);
    ok(panel.bounds.height === 300 && panel.bounds.width === 420, 'it takes the height its page asks for');
    ok(panel.bounds.x === Math.round(1200 + 12 - 210) && panel.bounds.y === 30, 'centred under the icon, just below the menu bar');
    call('popover-resize', 5000);
    ok(panel.bounds.height === 875 - 40, 'and never more than the screen');
    panel.emit('blur');
    ok(!panel.visible, 'it hides when it loses the focus, like a menu');
    tray.events.click[0]();
    call('popover-hold', true);
    panel.emit('blur');
    ok(panel.visible, 'except while it holds itself open (one of its menus, a dialog)');
    ok(panel.alwaysOnTop === false, 'and then it drops "always on top", so a dialog is never under it');
    call('popover-hold', false);
    ok(panel.alwaysOnTop === true, 'back on top afterwards');
    call('popover-hide');
    ok(!panel.visible, 'Escape (popover-hide) closes it');
    tray.events.click[0](); tray.events.click[0]();
    ok(!panel.visible, 'a second click on the icon closes it');
  }

  console.log('\nan offload is on in the panel (G1)');
  {
    const trayMod = require(path.join(H.ROOT, 'src', 'main', 'tray'));
    ok(typeof handlers['popover-run'] === 'function', 'popover-run is registered');
    tray.events.click[0]();
    ok(panel.visible && panel.alwaysOnTop === true, 'the panel is open and on top');
    call('popover-run', true);
    ok(trayMod.isRun() === true && panel.alwaysOnTop === true, 'an offload on: nothing else changes, the panel stays on top');
    panel.emit('blur');
    ok(panel.visible && panel.alwaysOnTop === true, 'a click elsewhere: still open, still on top');
    trayMod.setBusy(false);
    panel.emit('blur');
    ok(panel.visible && panel.alwaysOnTop === true, 'between two rolls (main not busy): the same');
    trayMod.setBusy(true); trayMod.setBusy(false);
    call('popover-hold', true);
    ok(panel.alwaysOnTop === false && trayMod.isRun() === true, 'a menu or a dialog during the offload still drops "on top"');
    panel.emit('blur');
    ok(panel.visible, 'and holds it open');
    call('popover-hold', false);
    ok(panel.alwaysOnTop === true && panel.visible, 'and gives it back');
    call('popover-run', false);
    panel.emit('blur');
    ok(!panel.visible && trayMod.isRun() === false, 'the offload over: a click elsewhere hides it again');
    // A page that is drawn again has no offload of its own.
    tray.events.click[0](); call('popover-run', true); call('popover-rendered');
    ok(trayMod.isRun() === false, 'a page drawn again clears a flag left behind');
    panel.emit('blur'); ok(!panel.visible, 'so it hides on blur');
  }

  console.log('\nthe percentage beside the icon (K10), a card inserted between two rolls (K9)');
  {
    const trayMod = require(path.join(H.ROOT, 'src', 'main', 'tray'));
    call('popover-run', true);
    trayMod.setBusy(true); trayMod.setStatusText(' 42%');
    trayMod.setBusy(false);
    ok(tray.title === ' 42%', 'between two rolls the percentage stays (' + tray.title + ')');
    trayMod.setBusy(true); call('popover-run', false);
    ok(tray.title === ' 42%', 'the offload over while main still copies (a full window ingest): it stays');
    trayMod.setBusy(false);
    ok(tray.title === '', 'and goes with that copy');
    call('popover-run', true); trayMod.setBusy(true); trayMod.setStatusText(' 100%'); trayMod.setBusy(false);
    call('popover-run', false);
    ok(tray.title === '', 'the end of the offload clears it');
    call('popover-run', true); trayMod.setStatusText(' 7%'); call('popover-rendered');
    ok(tray.title === '', 'and so does a page drawn again');

    const card = { name: 'NEW', path: '/Volumes/NEW', fsType: 'sdcard', camera: null };
    const listed = () => panel.webContents.sent.filter(m => m.ch === 'card-inserted').length;
    panel.visible = false;
    call('popover-run', true);
    let n = listed();
    watch.onCard(card);
    ok(!panel.visible && listed() === n + 1, 'a card inserted between two rolls: listed, the panel stays closed');
    call('popover-run', false);
    n = listed();
    watch.onCard(card);
    ok(!panel.visible && listed() === n + 1, 'with no offload on: listed, and main leaves the panel to the page (N6)');
    call('popover-card');
    ok(panel.visible, 'the page opens the card\'s setup: the panel opens');
    panel.visible = false; call('popover-run', true); call('popover-card');
    ok(panel.visible, 'also while the reports of one roll are written (the page opened a setup)');
    call('popover-run', false); panel.visible = false;
    await call('offload-prefs-save', { autoOpen: false }); call('popover-card');
    ok(!panel.visible, 'not with "open when a card is inserted" off');
    await call('offload-prefs-save', { autoOpen: true });
  }

  console.log('\nthe tray menu');
  {
    tray.events['right-click'][0]();
    const items = (made.menus[0] && made.menus[0].items) || [];
    const labels = items.map(i => i.label || i.type);
    ok(labels.join('|') === 'Open Offload|Open full ingesto window|separator|Start at login|separator|Quit',
       'Open Offload, Open full ingesto window, Start at login, Quit');
    ok(items.find(i => i.label === 'Start at login').type === 'checkbox', 'Start at login is a checkbox');
  }

  console.log('\nthe full window');
  {
    await call('open-full-window');
    const full = made.windows.filter(isFull);
    ok(full.length === 1, 'opens on demand');
    ok(made.dock[made.dock.length - 1] === 'show', 'with its Dock icon');
    await call('open-full-window');
    ok(made.windows.filter(isFull).length === 1, 'a second request shows the same window, no second one');
    full[0].close();
    ok(made.dock[made.dock.length - 1] === 'hide', 'the Dock icon goes when it closes');
    await call('open-full-window');
    ok(made.windows.filter(isFull).length === 2 && made.windows.filter(w => isFull(w) && !w.destroyed).length === 1,
       'and it opens again later as a new window');
    made.windows.filter(w => isFull(w) && !w.destroyed).forEach(w => w.close());
  }

  console.log('\nactivate and a second launch show the panel');
  {
    panel.visible = false;
    made.appEvents.activate[0]();
    ok(panel.visible, 'activate (Finder, Spotlight) shows the panel');
    panel.visible = false;
    made.appEvents['second-instance'][0]();
    ok(panel.visible, 'a second launch shows the panel');
  }

  console.log('\nquitting mid-ingest still asks');
  {
    const guard = made.appEvents['before-quit'][0];
    let prevented = false;
    ctl.activeCopyCount = 1;
    guard({ preventDefault: () => { prevented = true; } });
    ok(prevented, 'before-quit refuses while an ingest runs');
    ctl.activeCopyCount = 0;
    prevented = false;
    guard({ preventDefault: () => { prevented = true; } });
    ok(!prevented, 'and lets the app quit otherwise');
    // K3: between two rolls no copy is active, but the offload is on.
    call('popover-run', true); asked.length = 0;
    guard({ preventDefault: () => { prevented = true; } });
    ok(asked.length === 1 && asked[0].message === 'An ingest is currently running.', 'the question says an ingest runs');
    ok(prevented, 'between two rolls of an offload (no copy active): refused as well');
    // N9: one roll copied, its reports still written: the words are about the reports.
    {
      const F = require(path.join(H.ROOT, 'src', 'main', 'offload-finish'));
      let release; const slow = new Promise(r => { release = r; });
      const steps = [F.inTurn(false, () => slow)];
      asked.length = 0; guard({ preventDefault() {} });
      ok(/An ingest is currently running/.test(asked[0].message), 'the reports of one roll of several: the ordinary words, more rolls follow');
      steps.push(F.inTurn(true, () => {}));
      asked.length = 0; guard({ preventDefault() {} });
      ok(/reports of the last offload are still being written/.test(asked[0].message) && !/stop the copy|incomplete/.test(asked[0].detail) && /Nothing is being copied any more/.test(asked[0].detail), 'nothing copies any more: "' + asked[0].message + ' ' + asked[0].detail + '"');
      const om = require(path.join(H.ROOT, 'src', 'main', 'offload-main'));
      om.runStarted({}, { mode: 'pro' }, []); asked.length = 0; guard({ preventDefault() {} }); om.runEnded();
      ok(/An ingest is currently running/.test(asked[0].message), 'another card copies meanwhile: the ordinary words');
      release(); await Promise.all(steps); await new Promise(r => setImmediate(r));
      asked.length = 0; guard({ preventDefault() {} });
      ok(/An ingest is currently running/.test(asked[0].message), 'the reports done: no longer');
    }
    prevented = false; ctl.forceQuit = true;
    guard({ preventDefault: () => { prevented = true; } });
    ok(!prevented, 'Quit Anyway still quits');
    ctl.forceQuit = false; call('popover-run', false);
    guard({ preventDefault: () => { prevented = true; } });
    ok(!prevented, 'the offload over: the app quits');
  }

  console.log('\nthe project main looks for on a drive whose top level is a destination (K1)');
  {
    const real = cw.watchedVolumes, seen = [];
    cw.watchedVolumes = async (o) => { seen.push(o); return []; };
    await call('offload-prefs-save', { lastProject: 'LAST_ONE' });
    await watch.getVolumes();
    const om = require(path.join(H.ROOT, 'src', 'main', 'offload-main'));
    om.runStarted({}, { mode: 'pro', offload: { project: 'RUNNING_ONE' } }, []);
    await watch.getVolumes();
    om.runEnded();
    om.runStarted({}, { mode: 'pro' }, []);
    await watch.getVolumes();
    om.runEnded();
    cw.watchedVolumes = real;
    ok(seen.map(o => o.projects.join()).join('|') === 'LAST_ONE|RUNNING_ONE|LAST_ONE', 'the project of the offload that runs, else the last one used (' + seen.map(o => o.projects.join()).join('|') + ')');
  }

  console.log('\na run reports to the window that started it');
  {
    await call('open-full-window');
    const full = made.windows.find(w => isFull(w) && !w.destroyed);
    const card = H.card(H.fresh('pw-card'), { 'DCIM/100TEST/A.JPG': 200000, 'DCIM/100TEST/B.JPG': 300000 });
    const dest = H.fresh('pw-dest');
    tray.titles.length = 0;
    panel.webContents.sent.length = 0;
    const results = await call('start-copy', {
      sources: [{ path: card, name: 'PWCARD', counter: '001' }],
      destinations: [{ path: dest, name: 'DEST' }],
      options: { mode: 'pro', proAlgo: 'xxh64', proDoubleRead: false, folderTemplate: '{counter}_{cardname}' },
    });
    ok(Array.isArray(results) && results.length === 1 && results[0].success, 'the run completes');
    ok(sent.some(m => m.ch === 'copy-progress') && sent.some(m => m.ch === 'copy-complete'),
       'its starter (here the harness, standing for the panel) gets the progress and the result');
    ok(!full.webContents.sent.some(m => m.ch === 'copy-progress' || m.ch === 'copy-complete'),
       'the full window, open meanwhile, gets neither (it would count the run as its own)');
    const busy = panel.webContents.sent.filter(m => m.ch === 'ingest-busy').map(m => m.payload);
    ok(busy.join() === 'true,false', 'the panel is told an ingest runs, then that it ended');
    ok(tray.titles.some(t => / \d+%$/.test(t)), 'the tray title shows the percentage while it runs');
    ok(tray.titles.includes(' 100%') || tray.titles.some(t => / 9\d%$/.test(t)), 'up to (nearly) 100%');
    ok(tray.title === '', 'and is cleared at the end');
    full.close();
  }

  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
