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
  let vols = [];
  require(path.join(H.ROOT, 'src', 'main', 'volumes')).getMountedVolumes = async () => vols;
  const cw = require(path.join(H.ROOT, 'src', 'main', 'card-watch'));
  const realStart = cw.start; let watch = null;
  cw.start = (o) => { watch = o; return realStart(o); };
  const asked = [];   // the questions main asked
  const theme = { shouldUseDarkColors: false, on(ev, fn) { if (ev === 'updated') this.change = fn; } };
  // The eject without a card: what would go to diskutil.
  const Fin = require(path.join(H.ROOT, 'src', 'main', 'offload-finish')), register = Fin.register, ejects = [];
  Fin.register = (ipc, ctx) => register(ipc, Object.assign({}, ctx, { deps: { mounted: async () => true, cardPrint: async () => 'p', eject: async (p) => { ejects.push(p); return { ok: true }; } } }));
  const { call, handlers, made, sent } = H.loadMain({ ready: true, nativeTheme: theme, dialog: { showMessageBox: async (_, o) => { asked.push(o); return { response: 1 }; } } });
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

  console.log('\n7f, V5: the window\'s ground follows the Mac');
  {
    const p = made.windows.find(isPanel), css = require('fs').readFileSync(path.join(H.ROOT, 'src', 'renderer', 'popover', 'popover.css'), 'utf8'), got = [p.opts.backgroundColor];
    p.setBackgroundColor = (c) => got.push(c);
    for (const dark of [true, false]) { theme.shouldUseDarkColors = dark; if (theme.change) theme.change(); }
    const bg = [...css.matchAll(/--bg:\s*(#[0-9A-Fa-f]{6})/g)].map(m => m[1].toUpperCase()), light = bg[0], dark = bg[1];
    ok(light && dark && got.join() === [light, dark, light].join(), 'light at the start, then dark, then light: ' + got.join(', ') + ', as --bg in popover.css');
    p.destroyed = true; let threw = false; try { theme.change(); } catch (_) { threw = true; } p.destroyed = false;
    ok(!threw && got.length === 3, 'a window that is gone is left alone');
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
    call('popover-run', ['/Volumes/A']);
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
    call('popover-run', []);
    panel.emit('blur');
    ok(!panel.visible && trayMod.isRun() === false, 'the offload over: a click elsewhere hides it again');
    // A page that is drawn again has no offload of its own.
    tray.events.click[0](); call('popover-run', ['/Volumes/A']); call('popover-rendered');
    ok(trayMod.isRun() === false, 'a page drawn again clears a flag left behind');
    panel.emit('blur'); ok(!panel.visible, 'so it hides on blur');
  }

  console.log('\nthe percentage beside the icon (K10), a card inserted between two rolls (K9)');
  {
    const trayMod = require(path.join(H.ROOT, 'src', 'main', 'tray'));
    call('popover-run', ['/Volumes/A']);
    trayMod.setBusy(true); trayMod.setStatusText(' 42%');
    trayMod.setBusy(false);
    ok(tray.title === ' 42%', 'between two rolls the percentage stays (' + tray.title + ')');
    trayMod.setBusy(true); call('popover-run', []);
    ok(tray.title === ' 42%', 'the offload over while main still copies (a full window ingest): it stays');
    trayMod.setBusy(false);
    ok(tray.title === '', 'and goes with that copy');
    call('popover-run', ['/Volumes/A']); trayMod.setBusy(true); trayMod.setStatusText(' 100%'); trayMod.setBusy(false);
    call('popover-run', []);
    ok(tray.title === '', 'the end of the offload clears it');
    call('popover-run', ['/Volumes/A']); trayMod.setStatusText(' 7%'); call('popover-rendered');
    ok(tray.title === '', 'and so does a page drawn again');

    const card = { name: 'NEW', path: '/Volumes/NEW', fsType: 'sdcard', camera: null };
    const listed = () => panel.webContents.sent.filter(m => m.ch === 'card-inserted').length;
    panel.visible = false;
    call('popover-run', ['/Volumes/A']);
    let n = listed();
    watch.onCard(card);
    ok(!panel.visible && listed() === n + 1, 'a card inserted between two rolls: listed, the panel stays closed');
    call('popover-run', []);
    n = listed();
    watch.onCard(card);
    ok(!panel.visible && listed() === n + 1, 'with no offload on: listed, and main leaves the panel to the page (N6)');
    call('popover-card');
    ok(panel.visible, 'the page opens the card\'s setup: the panel opens');
    panel.visible = false; call('popover-run', ['/Volumes/A']); call('popover-card');
    ok(panel.visible, 'also while the reports of one roll are written (the page opened a setup)');
    call('popover-run', []); panel.visible = false;
    await call('offload-prefs-save', { autoOpen: false }); call('popover-card');
    ok(!panel.visible, 'not with "open when a card is inserted" off');
    await call('offload-prefs-save', { autoOpen: true });
  }

  console.log('\nM7: the Mac stays awake, the full window\'s block is its own');
  {
    const n = () => made.blocks.length;
    ok(n() === 0, 'nothing is open: no block');
    call('popover-run', ['/Volumes/A']); ok(n() === 1, 'an offload of the panel: one');
    await call('set-power-block', true); ok(n() === 2, 'an ingest in the full window: its own');
    call('popover-run', ['/Volumes/A', '/Volumes/B']); call('popover-run', ['/Volumes/B']); ok(n() === 2, 'a second card, then the first is over: nothing changes');
    call('popover-run', []); ok(n() === 1, 'the panel\'s last one over: the full window\'s block is still held');
    call('popover-run', ['/Volumes/A']); await call('set-power-block', false); ok(n() === 1, 'the other way round: the panel\'s is still held');
    call('popover-rendered'); ok(n() === 0, 'a page drawn again: released');
    const eject = () => call('offload-eject', { path: '/Volumes/A', print: 'p' });
    call('popover-run', ['/Volumes/A', '/Volumes/B']); const no = await eject(); call('popover-run', ['/Volumes/B']); const yes = await eject(); call('popover-run', []);
    ok(no.ejectError === 'Another offload is using the card. It was not ejected.' && yes.ejected && ejects.join() === '/Volumes/A', 'the eject goes by the same list: a card an open offload has stays in');
    call('popover-run', true); ok(n() === 0 && !require(path.join(H.ROOT, 'src', 'main', 'offload-main')).offloadOn(), 'anything but a list of cards counts as none');
  }

  console.log('\nM1: a card opens the panel, whatever was left on it');
  {
    // The real page on the real main: what main sends the panel's window reaches the page, and the page asks main.
    const C = require('./lib/panel-card'), sendWas = panel.webContents.send;
    const vol = (n) => ({ name: n, label: n, path: '/Volumes/' + n, fsType: 'sdcard', camera: { brand: 'Sony', model: 'FX3' } });
    const load = async (copy) => {
      const page = await C.PP.load({ api: { offloadPrefsLoad: C.prefsAnswer(), projectsList: async () => [{ name: 'NIGHT_MARKET' }], projectState: async () => C.PROJECT, projectCardCheck: async () => null, cardFacts: async () => ({ files: 6, bytes: 600 }),
        cardDays: async () => C.CARD_DAYS, checkPaths: async (l) => l.map(() => ({ ok: true })), checkRollCollision: async () => null, diskFree: async () => ({ free: 1e15 }),
        startCopy: async () => copy(), offloadFinish: async () => C.ANSWER(), offloadFinishRun: async () => ({}), popoverCard: async () => call('popover-card'), popoverRun: async (l) => call('popover-run', l) } });
      panel.webContents.send = (ch, ...a) => { if (ch === 'card-inserted') page.events.onCardInserted(...a); if (ch === 'card-gone') page.events.onCardGone(...a); };
      panel.visible = false; return page;
    };
    const comes = async (page, n) => { watch.onCard(vol(n)); await page.settle(100); if (n === 'A') await C.pickLast(page); };
    const at = (page) => { const P = page.get('P'); return (panel.visible ? 'open' : 'closed') + ' ' + P.screen + (P.screen === 'setup' ? ' ' + P.su.card.name : '') + ', ' + P.cards.map(c => c.name).join('+'); };
    const OKS = () => [C.OK_RESULT(), C.OK_RESULT()], STOPS = () => [C.STOPPED(), C.STOPPED()];
    // The screens the panel can be left on, each hidden by a click elsewhere.
    const LEFT = {
      'the first screen': async () => load(OKS),
      'a result': async () => { const p = await load(OKS); await comes(p, 'A'); p.fire('#su-go', 'click'); await p.settle(200); return p; },
      'a stopped result': async () => { const p = await load(STOPS); await comes(p, 'A'); p.fire('#su-go', 'click'); await p.settle(200); return p; },
      'the setup of another card': async () => { const p = await load(OKS); await comes(p, 'A'); return p; },
    };
    const want = { 'the first screen': 'open setup NEW, NEW', 'a result': 'open setup NEW, A+NEW', 'a stopped result': 'open done, A+NEW', 'the setup of another card': 'open setup A, A+NEW' };
    for (const [name, make] of Object.entries(LEFT)) {
      let p = await make(); panel.visible = false; await comes(p, 'NEW');
      ok(at(p) === want[name], 'left on ' + name + ', hidden: ' + at(p));
      p = await make(); p.fire('#btn-settings', 'click'); panel.visible = false; await comes(p, 'NEW');
      ok(at(p) === (/ setup NEW/.test(want[name]) ? want[name] : 'open settings, A+NEW'), 'left on Settings over ' + name + ', hidden: ' + at(p));
      p = await make(); p.fire('#btn-settings', 'click'); panel.visible = true; await comes(p, 'NEW');
      ok(/^open settings, /.test(at(p)) && at(p).endsWith('NEW'), 'Settings over ' + name + ' on screen: ' + at(p));
    }
    {
      const p = await load(OKS); p.fire('#btn-settings', 'click'); Object.assign(p.get('P'), { pickRefused: 'That is the backup folder. Choose another folder.', pickRow: 'projectsRoot2' }); await comes(p, 'NEW'); p.fire('#btn-settings', 'click');
      ok(p.get('P').screen === 'settings' && p.el('st-root2-hint').textContent === '', 'Settings left for the setup: a folder refused there is not said again');
    }
    {
      const p = await LEFT['a stopped result'](); watch.onGone('/Volumes/A'); panel.visible = false; await comes(p, 'A');
      ok(at(p) === 'open done, A' && !p.el('dn-resume').hidden, 'a stopped result, its card put back: open, with Resume');
      await comes(p, 'A'); panel.visible = false; await comes(p, 'A'); ok(at(p) === 'closed done, A', 'the same card announced twice: nothing');
    }
    {
      const gate = C.held(); let n = 0;
      const p = await load(OKS); await comes(p, 'A'); C.seg(p, 'sound');
      const real = p.ctx.runRolls; p.ctx.runRolls = (rolls, from, api, o) => real(rolls, from, Object.assign({}, api, { sameCard: async () => { if (++n === 1) await gate.p; return api.sameCard(); } }), o);
      p.fire('#su-go', 'click'); await p.settle(200); panel.visible = false; await comes(p, 'NEW');
      ok(at(p) === 'closed running, A+NEW', 'between two rolls: listed only (' + at(p) + ')');
      gate.release(); await p.settle(300);
    }
    {
      const p = await load(OKS); p.events.onIngestBusy(true); await comes(p, 'NEW'); ok(at(p) === 'closed idle, NEW', 'while the full window copies: listed only');
      await call('offload-prefs-save', { autoOpen: false });
      for (const [name, make] of Object.entries(LEFT)) { const q = await make(); panel.visible = false; await comes(q, 'NEW'); ok(at(q) === want[name].replace('open', 'closed'), '"open when a card is inserted" off, left on ' + name + ': ' + at(q)); }
      await call('offload-prefs-save', { autoOpen: true });
    }
    {
      // A panel on screen is not shown again: a folder dialog over it would go under.
      const p = await LEFT['the setup of another card'](); panel.visible = true; let shows = 0; const show = panel.show; panel.show = () => { shows++; };
      await comes(p, 'NEW'); panel.show = show; ok(shows === 0, 'the panel is on screen already: it is not brought up once more');
    }
    panel.webContents.send = sendWas; panel.visible = false; call('popover-run', []);
  }

  console.log('\nM10: main says when other volumes are mounted');
  {
    const at = (...n) => n.map(x => ({ name: x, path: '/Volumes/' + x, fsType: 'ssd', isSystem: false, camera: null }));
    ok(await call('main-drive-now') === null, 'no second choice is set');
    const said = async (...n) => { vols = at(...n); panel.webContents.sent.length = 0; await call('cards-refresh'); return panel.webContents.sent.filter(m => m.ch === 'volumes-changed').length; };
    await said('X');
    ok(await said('X') === 0 && await said('X', 'RAID') === 1 && await said('RAID', 'X') === 0 && await said('X') === 1, 'a drive comes and goes: one message each, none after a scan that finds the same');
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
    call('popover-run', ['/Volumes/A']); asked.length = 0;
    guard({ preventDefault: () => { prevented = true; } });
    ok(asked.length === 1 && asked[0].message === 'An ingest is currently running.', 'the question says an ingest runs');
    ok(prevented, 'between two rolls of an offload (no copy active): refused as well');
    // N9: one roll copied, its reports still written: the words are about the reports.
    {
      const F = require(path.join(H.ROOT, 'src', 'main', 'offload-finish'));
      let release; const slow = new Promise(r => { release = r; });
      const steps = [F.inTurn(false, () => slow)]; call('popover-run', ['/Volumes/A']);
      asked.length = 0; guard({ preventDefault() {} });
      ok(/An ingest is currently running/.test(asked[0].message), 'the reports of one roll of several: the ordinary words, more rolls follow');
      steps.push(F.inTurn(true, () => {}));
      asked.length = 0; guard({ preventDefault() {} });
      ok(/reports of the last offload are still being written/.test(asked[0].message) && !/stop the copy|incomplete/.test(asked[0].detail) && /Nothing is being copied any more/.test(asked[0].detail), 'nothing copies any more: "' + asked[0].message + ' ' + asked[0].detail + '"');
      // M7: card A's reports are slow, card B stands between two rolls.
      call('popover-run', ['/Volumes/A', '/Volumes/B']); asked.length = 0; guard({ preventDefault() {} });
      ok(/An ingest is currently running/.test(asked[0].message), 'another card has rolls to come: the ordinary words');
      steps.push(F.inTurn(true, () => {})); asked.length = 0; guard({ preventDefault() {} });
      ok(/still being written/.test(asked[0].message), 'both in their last step: the reports');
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
    ctl.forceQuit = false; call('popover-run', []);
    guard({ preventDefault: () => { prevented = true; } });
    ok(!prevented, 'the offload over: the app quits');
  }

  console.log('\nthe project main looks for on a drive whose top level is a destination (K1, M3)');
  {
    const real = cw.watchedVolumes, seen = [];
    cw.watchedVolumes = async (o) => { seen.push(o.projects.join()); return []; };
    const om = require(path.join(H.ROOT, 'src', 'main', 'offload-main'));
    const roll = (project, card) => { om.runStarted({}, { mode: 'pro', offload: project ? { project } : undefined }, [{ path: '/Volumes/RAID/' + project, name: 'x' }], [{ path: card }]); };
    await call('offload-prefs-save', { lastProject: 'LAST_ONE' }); await watch.getVolumes();
    call('popover-run', ['/Volumes/A']); await watch.getVolumes();
    roll('RUNNING_ONE', '/Volumes/A'); await watch.getVolumes();
    om.runEnded(); await watch.getVolumes();
    call('popover-run', ['/Volumes/A', '/Volumes/B']); roll('OTHER_ONE', '/Volumes/B'); om.runEnded(); await watch.getVolumes();
    call('popover-run', ['/Volumes/B']); await watch.getVolumes();
    call('popover-run', []); await watch.getVolumes();
    roll('', '/Volumes/C'); await watch.getVolumes(); om.runEnded();
    cw.watchedVolumes = real;
    ok(seen.join('|') === '||RUNNING_ONE|RUNNING_ONE|RUNNING_ONE,OTHER_ONE|OTHER_ONE||', 'those of the open offloads, from the first roll to the last report, never the last one used (' + seen.join('|') + ')');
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
