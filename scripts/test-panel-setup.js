#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The setup of a card while something is on its way (brief 6c): the card or the project is
// read, a name is typed, a countdown runs, a start asks its questions, a drive comes back,
// a card is ejected. The page's real handlers (scripts/lib/panel-page.js).
//
//   node scripts/test-panel-setup.js
//
'use strict';
const { PP, SND, CAM, D, CARD_DAYS, PROJECT, OK_RESULT, prefsAnswer, withSetup, su, dayClick, step, plan, pickDate, seg, held, opened, ANSWER, one, row, pickProject, pickLast, isNew } = require('./lib/panel-card');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const READING = 'Reading the project.';
const reason = (page) => page.el('su-reason').textContent;
// How the button looks, whether or not it takes a press.
const looksOn = (page) => !page.el('su-go').disabled || /\blit\b/.test(page.el('su-go').className);
const starts = (page) => page.calledWith('startCopy').map(c => c.args[0]);
const COPY = { startCopy: async () => [OK_RESULT(), OK_RESULT()], offloadFinish: async () => ANSWER(), offloadFinishRun: async () => ({}) };
const NEW = { exists: false, days: {}, byLetter: {}, cameras: {} };

(async () => {
  console.log('\nM2: typing a project\'s name is quiet');
  const type = (page, text) => { const e = page.el('su-new-client'); e.setSelectionRange = () => {}; e.value = text; page.fire('#su-new-client', 'input'); };
  // Every state the line and the button were in, each change once.
  const watch = (page) => {
    const seen = [], real = page.ctx.renderStartButton, note = () => { const s = reason(page) + '/' + (looksOn(page) ? 'on' : 'off'); if (seen[seen.length - 1] !== s) seen.push(s); };
    note(); page.ctx.renderStartButton = (...a) => { real(...a); note(); };
    return seen;
  };
  for (const apart of [120, 420, 900]) {
    const page = await withSetup({ api: { projectsList: async () => [], projectState: async () => NEW } });
    const seen = watch(page);
    ok(seen.join() === 'Name the project./off', 'a new project without a name: "' + seen[0] + '"');
    for (const t of ['A', 'AC', 'ACM', 'ACME']) { type(page, t); if (!page.el('su-go').disabled) seen.push('PRESSABLE'); await page.settle(apart); }
    await page.settle(2000);
    ok(seen.length === 3 && seen[2] === '/on' && !seen.some(s => s.includes(READING)), 'keys ' + apart + ' ms apart: the line goes once, the button lights once (' + seen.slice(1).join(' ') + ')');
    seen.length = 1; seen[0] = '/on';
    for (const t of ['ACMES', 'ACMEST']) { type(page, t); await page.settle(apart); }
    await page.settle(2000);
    ok(seen.length === 1 && !page.el('su-go').disabled, 'two more keys: nothing changes');
  }
  {
    const gate = held(); let slow = false;
    const page = await withSetup({ api: Object.assign({}, COPY, { projectsList: async () => [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }], projectState: async () => { if (slow) await gate.p; return PROJECT; } }) });
    slow = true; pickProject(page, 'OTHER');
    await page.settle(300);
    ok(page.el('su-go').disabled && looksOn(page) && reason(page) === '', 'a pick with a slow answer, 300 ms: off, and it does not show');
    page.fire('#su-go', 'click'); await page.settle(20);
    ok(!page.calledWith('projectEnsure').length && !starts(page).length, 'a press now starts nothing');
    await page.settle(600);
    ok(page.el('su-go').disabled && !looksOn(page) && reason(page) === READING, 'after 400 ms: "' + reason(page) + '", and the button looks off');
    gate.release(); await page.settle(20);
    ok(!page.el('su-go').disabled && reason(page) === '', 'the answer: both go with it');
  }
  {
    // A key while the words are up, and one before they are: counted from the last key.
    const gate = held(); let slow = false;
    const page = await withSetup({ api: { projectsList: async () => [], projectState: async () => { if (slow) await gate.p; return NEW; } } });
    slow = true; type(page, 'A'); await page.settle(250); type(page, 'AC'); await page.settle(250);
    ok(reason(page) === '', 'a slow answer, 500 ms after the first key and 250 after the last: nothing said yet');
    await page.settle(750); ok(reason(page) === READING, 'half a second later at the latest: said');
    const seen = watch(page); type(page, 'ACM'); await page.settle(500);
    ok(seen.length === 1, 'one more key while it is said: it stays, no flicker');
    gate.release(); await page.settle(900); ok(reason(page) === '' && !page.el('su-go').disabled, 'read: on');
    const next = watch(page); type(page, 'ACME'); await page.settle(1000); ok(next.length === 1, 'the next key after a slow answer: quiet again');
    ok(/\.btn\.lit:disabled\{opacity:1;\}/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'renderer', 'popover', 'popover.css'), 'utf8')), 'and the button that is off for a moment keeps its look (read in the css)');
  }
  for (const what of ['a date', 'Back from Settings']) {
    const page = await withSetup({ api: { projectsList: async () => [], projectState: async () => NEW } });
    type(page, 'ACME'); await page.settle(900);
    const seen = watch(page);
    if (what === 'a date') page.get('pickNewDate')('2026-12-20'); else { page.fire('#btn-settings', 'click'); page.fire('#btn-back', 'click'); }
    ok(page.el('su-go').disabled, what + ': off at once'); await page.settle(1000);
    ok(seen.length === 1 && !page.el('su-go').disabled, 'and nothing of it shows');
  }
  {
    // What else keeps Offload off is still said while a project is read.
    const gate = held(); let slow = false;
    const page = await withSetup({ api: { projectsList: async () => [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }], projectState: async () => { if (slow) await gate.p; return PROJECT; } } });
    for (const d of CARD_DAYS.days) dayClick(page, d.day);
    slow = true; pickProject(page, 'OTHER');
    ok(reason(page) === 'Tick at least one recording date.' && !looksOn(page), 'nothing ticked, another project picked: that is still said');
    gate.release(); await page.settle(20);
  }

  console.log('\nM4: what is not known yet takes no press');
  const NUMS = ['su-roll', 'su-date-text', 'su-day', 'su-letter', 'su-rollno'];
  const KNOWS_C = { exists: true, path: '/x', backupPath: '/y', days: { '2026-12-21': 7, '2026-12-22': 8 }, byLetter: { C: 8 }, cameras: { 'Sony FX3': 'C' } };
  const screen = (page) => NUMS.map(id => page.el(id).textContent).join(' ');
  // Every control of the numbers, pressed whatever it looks like.
  const pressAll = (page) => { for (const w of ['roll', 'letter', 'day']) step(page, w, 1); page.fire('#su-date-btn', 'click'); row(page, '2026-12-22', 1); };
  const waits = (page) => page.sel('.slate .step').disabled === true && page.el('su-date-btn').disabled === true;
  for (const auto of [false, true]) for (const phase of ['the card is read', 'the project is read']) {
    const gate = held(), late = async (v) => { await gate.p; return v; };
    const page = await PP.load({ api: { offloadPrefsLoad: prefsAnswer({ autoStart: auto }), projectsList: async () => [{ name: 'NIGHT_MARKET' }], projectState: async () => (phase === 'the card is read' ? KNOWS_C : late(KNOWS_C)),
      projectCardCheck: async () => null, cardFacts: async () => ({ bytes: 600, files: 6 }), cardDays: async () => (phase === 'the card is read' ? late(CARD_DAYS) : CARD_DAYS), checkRollCollision: async () => null } });
    page.events.onCardInserted(CAM); await page.settle(20); const first = page.el('su-project-text').textContent; await pickLast(page, 20);
    const days = () => page.el('su-days').children.map(c => c.textContent).join();
    ok(screen(page) === '- - - - -' && days() === 'Reading the card...' && waits(page), phase + ': "' + screen(page) + '", no dates, and no stepper takes a press');
    ok(first === (auto ? 'NIGHT_MARKET' : 'New project') && page.el('su-project-text').textContent === 'NIGHT_MARKET', auto ? 'auto-start on: the last project is proposed, and on screen already' : '"New project" until one is picked, and that one is on screen already');
    ok(page.el('su-roll-src').textContent === '' && page.el('su-date-warn').hidden && page.el('su-go').textContent === 'Offload ' && !page.el('su-dests').children[0].children.map(c => c.children.map(x => x.textContent).join('')).join('').includes('Day'), 'nor is a placeholder anywhere else on the screen');
    pressAll(page); ok(page.el('su-date-list').children.length === 0, 'the Shooting Date list does not open');
    seg(page, 'sound'); pressAll(page);
    ok(su(page).media === 'sound' && screen(page) === '- - - - -' && days() === 'Reading the card...' && page.el('su-rolls').hidden && !page.el('su-dests').children.some(d => /rolls: /.test(d.children.map(c => c.children.map(x => x.textContent).join('')).join(' '))), 'Sound pressed: the kind counts, the rest stays unknown, the folders too');
    seg(page, 'camera'); await page.settle(900);
    ok(reason(page) === READING, 'after 400 ms it is said');
    gate.release(); await page.settle(20);
    ok(screen(page) === 'C009 Tue 22 Dec 2026 Day08 C 009' && !waits(page) && su(page).letterSource === 'memory', 'the answer: ' + screen(page) + ', the letter the project knows, whatever was pressed before');
    step(page, 'roll', 1); ok(page.el('su-roll').textContent === 'C010', 'and now the steppers work');
  }
  {
    // The kind the card has is on screen from the first drawing: a press on the other one is a press.
    const gate = held();
    const page = await PP.load({ api: { offloadPrefsLoad: prefsAnswer(), projectsList: async () => [{ name: 'NIGHT_MARKET' }], projectState: async () => PROJECT, projectCardCheck: async () => null, cardDays: async () => { await gate.p; return CARD_DAYS; } } });
    page.events.onCardInserted(SND); await page.settle(20);
    ok(su(page).media === 'sound', 'a sound card is on Sound while it is read');
    seg(page, 'camera'); gate.release(); await page.settle(20);
    ok(su(page).media === 'camera' && page.el('su-roll').textContent === 'A001', 'Camera pressed meanwhile stays');
  }
  {
    // The project answers before the card does: its numbers are not all there is to know.
    const gate = held();
    const page = await PP.load({ api: { offloadPrefsLoad: prefsAnswer(), projectsList: async () => [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }], projectState: async () => KNOWS_C, projectCardCheck: async () => null, cardDays: async () => { await gate.p; return CARD_DAYS; } } });
    page.events.onCardInserted(CAM); await page.settle(20);
    pickProject(page, 'OTHER'); await page.settle(20);
    ok(screen(page) === '- - - - -' && waits(page) && page.el('su-go').disabled, 'a project picked and read while the card still is: still unknown, Offload off');
    gate.release(); await page.settle(20);
    ok(su(page).projectName === 'OTHER' && screen(page) === 'C009 Tue 22 Dec 2026 Day08 C 009', 'the card: ' + screen(page));
  }
  {
    const gate = held(); let slow = false;
    const page = await withSetup({ card: CAM, api: { projectsList: async () => [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }], projectState: async (n) => { if (n !== 'OTHER') return PROJECT; if (slow) await gate.p; return KNOWS_C; } } });
    const was = screen(page); slow = true; pickProject(page, 'OTHER'); pressAll(page);
    ok(screen(page) === was && waits(page) && was !== '- - - - -', 'a project picked: the numbers stay (' + was + ') and take no press (' + screen(page) + ')');
    dayClick(page, '2026-12-22'); seg(page, 'sound');
    gate.release(); await page.settle(20);
    ok(su(page).media === 'sound' && su(page).ticked.join() === '2026-12-19,2026-12-21' && !waits(page) && plan(page) === '19:Day1 21:Day7', 'the kind and a tick set meanwhile stay (' + plan(page) + ')');
  }
  {
    // While a name is typed everything works.
    const page = await withSetup({ card: CAM, api: { projectsList: async () => [], projectState: async () => NEW } });
    type(page, 'ACME'); step(page, 'roll', 1); step(page, 'day', 1); await page.settle(900);
    ok(!waits(page) && su(page).rollNo === 2 && su(page).dayNo === 2, 'a roll number and a day set right after a key: they count');
  }

  console.log('\n7e, U1: every card starts a new project');
  for (const [what, card] of [['a sound card', SND], ['a camera card', CAM]]) for (const auto of [false, true]) {
    const page = await withSetup({ card, pick: false, api: Object.assign({ offloadPrefsLoad: prefsAnswer({ autoStart: auto }) }, COPY) }), P = page.get('P');
    const inMenu = () => P.projects.map(p => p.name).join() === 'NIGHT_MARKET', used = () => su(page).projectName === 'NIGHT_MARKET' && su(page).projectMode === 'existing';
    if (auto) { ok(used() && !page.el('su-go').disabled, what + ', auto-start on: the last project is proposed'); continue; }
    ok(isNew(page) && inMenu() && page.el('su-new-date-text').textContent === '2026-12-22' && su(page).newClient === '' && su(page).newTitle === '' && plan(page).split(' ')[0].endsWith(':Day1'), what + ': New project, the card\'s date, Client and Project empty, Day01, Offload off, "' + reason(page) + '"');
    page.fire('#su-go', 'click'); await page.settle(100);
    ok(!starts(page).length && !page.calledWith('projectEnsure').length, 'a press makes nothing and starts nothing');
    page.fire('#su-close', 'click'); page.fire('#idle-cards', 'click', { target: { closest: () => ({ dataset: { path: card.path } }) } }); await page.settle(100);
    ok(P.screen === 'setup' && isNew(page), 'opened from the list: the same');
    if (card === SND) one(page); pickProject(page, 'NIGHT_MARKET'); await page.settle(100); if (card === SND) one(page); page.fire('#su-go', 'click'); await page.settle(300);
    const verified = P.screen === 'done' && P.done.summary.kind === 'verified' && P.prefs.lastProject === 'NIGHT_MARKET', next = card === SND ? CAM : SND;
    page.events.onCardInserted(next); await page.settle(150);
    ok(verified && P.screen === 'setup' && su(page).card.path === next.path && isNew(page), 'verified into the last project, the next card: a new one again');
    page.fire('#su-close', 'click'); page.get('openSetup')(card, false); await page.settle(150);
    ok(su(page).card.path === card.path && isNew(page) && inMenu(), 'and so for the same card again');
  }

  console.log('\n7e, U4: the destination of a project without a name');
  {
    const deep = (e) => e.textContent + e.children.map(deep).join(''), paths = (page) => page.el('su-dests').children.map(deep);
    const type = async (page, id, t) => { const e = page.el(id); e.setSelectionRange = () => {}; e.value = t; page.fire('#' + id, 'input'); await page.settle(900); };
    const away = { folder: '/Users/x/FOOTAGE', choice: 2, refused: '', key: 'k', first: { folder: '/Volumes/RAID/Projects', state: 'away', name: 'RAID', mac: false, answered: true }, second: { folder: '/Users/x/FOOTAGE', state: 'here', name: 'this Mac', mac: true, answered: true } };
    for (const [what, card, second] of [['one roll', CAM, false], ['several rolls', SND, false], ['the second choice', CAM, true]]) {
      const page = await withSetup({ card, pick: false, api: Object.assign({ mainDrive: async () => away }, second ? { offloadPrefsLoad: prefsAnswer({ projectsRoot2: '/Users/x/FOOTAGE' }), projectState: async () => Object.assign({}, NEW, { drive: away }) } : { projectState: async () => NEW }) });
      const roots = [second ? 'Main, second choice/Users/x/FOOTAGE' : 'Main/Volumes/RAID/Projects', 'Backup/Volumes/BACKUP/Projects'], all = (name) => { const l = paths(page); return l.length === 2 && l.every((t, i) => t.startsWith(roots[i] + '/' + name + '/') && !t.includes('//')); };
      ok(isNew(page) && all('2026-12-22_CLIENT_PROJECT') && page.get('destPreview')(su(page), page.get('usedPrefs')()).every(d => d.project === ''), what + ': main and backup show the pattern of the field above, on screen only: "' + paths(page)[0] + '"');
      await type(page, 'su-new-title', 'Film');
      page.fire('#su-go', 'click'); await page.settle(100);
      ok(su(page).projectName === '' && all('2026-12-22_CLIENT_FILM') && page.el('su-go').disabled && reason(page) === 'Enter the client.' && !page.calledWith('projectEnsure').length, 'Project typed, no Client: Offload is off, "' + reason(page) + '", and the pattern as above');
      await type(page, 'su-new-client', 'Acme');
      ok(su(page).projectName === '2026-12-22_ACME_FILM' && all('2026-12-22_ACME_FILM') && !page.el('su-go').disabled && reason(page) === '', 'both typed: the name, and Offload is on');
      await type(page, 'su-new-title', '');
      ok(su(page).projectName === '2026-12-22_ACME' && all('2026-12-22_ACME') && !page.el('su-go').disabled, 'Client alone is enough');
      await type(page, 'su-new-client', '  '); ok(su(page).projectName === '' && page.el('su-go').disabled, 'spaces are no Client');
      if (what !== 'one roll') continue;
      su(page).projectName = su(page).newDate = su(page).newClient = su(page).newTitle = ''; page.get('renderSetup')(); ok(all('YYYY-MM-DD_CLIENT_PROJECT'), 'no date either: YYYY-MM-DD');
    }
  }

  ok(/id="st-auto-start"[\s\S]*?<div class="hint indent">[^<]*you can cancel\. While this is on, every card starts with the last project instead of a new one\.<\/div>/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'renderer', 'popover.html'), 'utf8')), 'Settings say it under auto-start (U2)');

  console.log('\n7f, V1: the client typed for the card before is not in the next card\'s setup');
  for (const how of ['pulled, then the next one', 'both at once', 'closed, then the next one']) for (const at of ['su-new-client', 'su-new-title']) {
    const page = await withSetup({ card: SND, pick: false, api: { projectState: async () => NEW } }), doc = page.ctx.document;
    const field = (id) => { const e = page.el(id); e.setSelectionRange = () => {}; return e; };
    const key = async (id, t) => { field(id).value = t; doc.activeElement = field(id); page.fire('#' + id, 'input'); await page.settle(900); };
    await key('su-new-client', 'ACME'); await key('su-new-title', 'FILM');
    const was = su(page).projectName; doc.activeElement = field(at);   // the panel is hidden with the cursor there, and keeps it
    if (how.startsWith('closed')) page.fire('#su-close', 'click'); else page.events.onCardGone(SND.path);
    if (!how.startsWith('both')) await page.settle(1500);
    page.events.onCardInserted(CAM); await page.settle(300);
    ok(was === '2026-12-22_ACME_FILM' && su(page).card.path === CAM.path && field('su-new-client').value === '' && field('su-new-title').value === '' && isNew(page), how + ', the cursor in ' + (at === 'su-new-client' ? 'Client' : 'Project') + ': both fields are empty, "' + reason(page) + '"');
    await key('su-new-title', 'NIGHT');
    ok(su(page).projectName === '' && su(page).newClient === '' && page.el('su-go').disabled && reason(page) === 'Enter the client.', 'Project typed alone: no name, "' + reason(page) + '"');
    await key('su-new-client', 'NIKE'); page.get('renderSetup')();
    ok(su(page).projectName === '2026-12-22_NIKE_NIGHT' && field('su-new-client').value === 'NIKE' && field('su-new-title').value === 'NIGHT', 'what is typed now stays');
  }
  {
    // Typed while the new card is still read: that is for the new card.
    const gate = held(), page = await withSetup({ pick: false, api: { projectState: async () => NEW, cardDays: async () => { await gate.p; return CARD_DAYS; } } });
    type(page, 'ACME'); page.ctx.document.activeElement = page.el('su-new-client'); gate.release(); await page.settle(900);
    ok(su(page).projectName === '2026-12-22_ACME' && page.el('su-new-client').value === 'ACME', 'typed while the card is read: it stays');
  }

  console.log('\n7f, V2: a project menu that is open when the list comes');
  {
    const rows = (page) => page.el('su-project-list').children, names = (page) => rows(page).map(li => li.children[0].textContent).join();
    const chosen = (page) => rows(page).filter(li => li.attrs['aria-selected'] === 'true').map(li => li.children[0].textContent).join();
    const open = (page) => page.get('openDD') === page.el('su-project-list') && page.el('su-project-list').hidden === false;
    for (const auto of [false, true]) {
      const gate = held(); let list = [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }];
      const page = await withSetup({ card: CAM, pick: false, api: { offloadPrefsLoad: prefsAnswer({ autoStart: auto }), projectsList: async () => { await gate.p; return list; } } });
      page.fire('#su-project-btn', 'click'); const before = names(page);
      gate.release(); await page.settle(50);
      ok(before === 'New project' && open(page) && names(page) === 'New project,NIGHT_MARKET,OTHER' && chosen(page) === (auto ? 'NIGHT_MARKET' : 'New project'), 'auto-start ' + (auto ? 'on' : 'off') + ', opened before the list has answered: then the projects are in it, "' + chosen(page) + '" is the chosen one');
      const had = rows(page).slice(), again = async () => { const n = page.calledWith('projectsList').length; page.events.onVolumesChanged(); await page.settle(100); return page.calledWith('projectsList').length > n; };
      const read = await again(); list = list.slice().reverse(); const turned = await again();
      ok(read && turned && open(page) && rows(page).length === 3 && rows(page).every((li, i) => li === had[i]), 'the same names again, in another order too: the same rows');
      list = [{ name: 'THIRD' }].concat(list); await again();
      ok(open(page) && names(page) === 'New project,THIRD,OTHER,NIGHT_MARKET', 'a drive comes with one more: it is in the menu');
      rows(page)[1].listeners.click[0]({ stopPropagation() {} }); await page.settle(50);
      ok(!open(page) && su(page).projectName === 'THIRD' && su(page).projectMode === 'existing' && page.el('su-project-text').textContent === 'THIRD', 'a pick works');
      const closed = rows(page).slice(); list = [{ name: 'OTHER' }]; await again();
      ok(!open(page) && rows(page).every((li, i) => li === closed[i]) && su(page).projectName === 'THIRD', 'a menu that is closed is left alone, and the pick stays');
    }
  }

  {
    // The second card: the names are known from the first one, so the list brings none that is
    // new, and the project is proposed while the menu is open.
    let gate = null;
    const page = await withSetup({ card: CAM, pick: false, api: { offloadPrefsLoad: prefsAnswer({ autoStart: true }), projectsList: async () => { if (gate) await gate.p; return [{ name: 'OTHER' }, { name: 'NIGHT_MARKET' }]; } } });
    const rows = () => page.el('su-project-list').children, chosen = () => rows().filter(li => li.attrs['aria-selected'] === 'true').map(li => li.children[0].textContent).join();
    page.events.onCardGone(CAM.path); await page.settle(50);
    gate = held(); page.events.onCardInserted(SND); await page.settle(50);
    page.fire('#su-project-btn', 'click'); const had = rows().slice(), first = chosen();
    gate.release(); await page.settle(50);
    ok(had.length === 3 && first === 'New project' && su(page).projectName === 'NIGHT_MARKET' && page.get('openDD') === page.el('su-project-list'), 'a second card, the menu opened before the list has answered: "' + first + '" is marked, then NIGHT_MARKET is proposed');
    ok(rows().length === 3 && rows().every((li, i) => li === had[i]) && chosen() === 'NIGHT_MARKET', 'the rows are the same elements, and the mark is on the proposed project (' + chosen() + ')');
  }

  // The Shooting Date menu: the answer about the project moves the date on screen while it is open.
  for (const how of ['the main drive changes', 'a drive comes back', 'a name is typed', 'a Control-click on a date']) {
    let gate = null, state = PROJECT, check = null;
    const own = how === 'the main drive changes' ? { projectsRoot2: '/Volumes/SSD/Projects' } : {};
    const page = await withSetup({ card: CAM, pick: how !== 'a name is typed', api: { offloadPrefsLoad: prefsAnswer(own), projectState: async () => { if (gate) await gate.p; return state; }, projectCardCheck: async () => check } });
    const drive = (n) => ({ key: 'k' + n, choice: n, folder: n === 1 ? '/Volumes/RAID/Projects' : '/Volumes/SSD/Projects', refused: '', first: { folder: '/Volumes/RAID/Projects', name: 'RAID' }, second: { folder: '/Volumes/SSD/Projects', name: 'SSD' } });
    if (how === 'a drive comes back') { state = Object.assign({}, PROJECT, { missing: ['/Volumes/BACKUP/Projects'] }); page.get('loadProject')(false); await page.settle(50); state = PROJECT; }
    const rows = () => page.el('su-date-list').children, chosen = () => rows().filter(li => li.attrs['aria-selected'] === 'true').map(li => li.dataset.value).join();
    // 22 Dec is in the project already, so that date comes up unticked.
    const press = () => { page.fire('#su-date-btn', 'click'); return [rows().slice(), chosen()]; };
    let had, first, from = '2026-12-22', to = '2026-12-21';
    if (how === 'a Control-click on a date') {
      // 22 Dec unticked, then every date flips: it is ticked alone.
      dayClick(page, '2026-12-22'); [from, to] = [to, from]; [had, first] = press();
      page.fire('#su-days', 'contextmenu', { ctrlKey: true, target: { closest: () => ({ querySelector: () => ({ dataset: { day: '2026-12-22' }, disabled: false }) }) } });
    } else {
      gate = held(); check = { perDay: { '2026-12-22': { media: 2, ingested: 2, rolls: [] } }, skipKeysByDay: {}, totalIngested: 2 };
      if (how === 'the main drive changes') { state = Object.assign({}, PROJECT, { drive: drive(2) }); page.events.onMainDrive(drive(2)); }
      else if (how === 'a drive comes back') page.events.onVolumesChanged();
      else type(page, 'ACME');
      await page.settle(20); [had, first] = press();
      gate.release(); await page.settle(500);
    }
    ok(first === from && su(page).fileUnder === to && !page.el('su-date-list').hidden && page.get('openDD') === page.el('su-date-list'), how + ', the Shooting Date menu is open: ' + first + ' is marked, then the date on screen is ' + su(page).fileUnder);
    ok(had.length > 2 && rows().length === had.length && rows().every((li, i) => li === had[i]) && chosen() === su(page).fileUnder, 'the rows are the same elements, and the mark is on it (' + chosen() + ')');
  }

  console.log('\n7f, V4: the answer of a project that is not the chosen one, and New project picked by hand');
  {
    const gate = held();
    const page = await withSetup({ card: CAM, pick: false, api: { projectsList: async () => [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }], projectState: async (n) => { if (n === 'OTHER') await gate.p; return Object.assign({}, PROJECT, { byLetter: { A: n === 'OTHER' ? 20 : 4 }, cameras: { 'Sony FX3': 'A' } }); } } });
    pickProject(page, 'OTHER'); await page.settle(20); pickProject(page, 'NIGHT_MARKET'); await page.settle(50);
    const was = page.el('su-roll').textContent; gate.release(); await page.settle(100);
    ok(was === 'A005' && page.el('su-roll').textContent === 'A005' && su(page).projectName === 'NIGHT_MARKET' && !page.el('su-go').disabled, 'OTHER picked, NIGHT_MARKET picked, OTHER answers late: ' + page.el('su-roll').textContent + ' of NIGHT_MARKET stays');
  }
  {
    const page = await withSetup({ card: CAM, pick: false, api: { offloadPrefsLoad: prefsAnswer({ autoStart: true }) } }), was = su(page).projectName;
    pickProject(page, 'New project'); await page.settle(50); const n = page.calledWith('projectsList').length;
    page.events.onVolumesChanged(); await page.settle(100);
    ok(was === 'NIGHT_MARKET' && page.calledWith('projectsList').length > n && isNew(page), 'auto-start on, New project picked, then a mount event: still New project');
  }

  console.log('\nM5: ticks set by hand belong to their date');
  {
    const WITH21 = { '2026-12-21': { media: 2, ingested: 2 } };
    const make = (first) => withSetup({ api: { offloadPrefsLoad: prefsAnswer({ lastProject: first }), projectsList: async () => [{ name: 'A' }, { name: 'B' }], projectState: async (n) => Object.assign({}, PROJECT, { byLetter: { S: n === 'A' ? 5 : 20 } }),
      projectCardCheck: async (n) => ({ perDay: n === 'A' ? WITH21 : {}, skipKeysByDay: {}, totalIngested: 0 }) } });
    const end = (page) => plan(page) + ' ' + page.el('su-days').children.map(r => r.children[0].checked).join() + ' ' + JSON.stringify(page.get('rollPayloads')(su(page), page.get('P').prefs, {}).map(r => [r.roll, r.day, r.payload.options.dayFilter && r.payload.options.dayFilter.days]));
    for (const [title, press, want] of [['22 off and on', ['2026-12-22', '2026-12-22'], '2026-12-19,2026-12-21,2026-12-22'], ['19 off', ['2026-12-19'], '2026-12-21,2026-12-22']]) {
      const x = await make('A'); for (const d of press) dayClick(x, d); pickProject(x, 'B'); await x.settle(20);
      const y = await make('A'); pickProject(y, 'B'); await y.settle(20); for (const d of press) dayClick(y, d);
      ok(su(x).ticked.join() === want && end(x) === end(y), title + ' in A, then B, or B first: the same screen and request (' + su(x).ticked.join() + ')');
    }
    const x = await make('B'); dayClick(x, '2026-12-19'); pickProject(x, 'A'); await x.settle(20);
    const y = await make('B'); pickProject(y, 'A'); await y.settle(20); dayClick(y, '2026-12-19');
    ok(su(x).ticked.join() === '2026-12-22' && end(x) === end(y), '19 off in B, then A which has 21, or A first: only 22 Dec');
    dayClick(x, '2026-12-22', { altKey: true });   // alone already: all of them
    ok(su(x).ticked.length === 3 && Object.keys(su(x).hand.ticks).sort().join() === '2026-12-19,2026-12-21', 'Option on the only one: all, and the two it changed are the ones set by hand');
    const z = await make('A'); dayClick(z, '2026-12-19'); dayClick(z, '2026-12-22', { shiftKey: true });
    ok(su(z).ticked.length === 0 && Object.keys(su(z).hand.ticks).sort().join() === '2026-12-19,2026-12-22', 'a range: each date it changed');
    z.fire('#btn-settings', 'click'); step(z, 'rollover', 1); await z.settle(10); z.fire('#btn-back', 'click'); await z.settle(20);
    ok(su(z).ticked.join() === '2026-12-19,2026-12-22' && Object.keys(su(z).hand.ticks).length === 0, 'another rollover hour: the dates are read again, the ticks are the project\'s');
    { const s = su(z); z.get('forgetDates')(s); ok(s.cardRead === false && s.loaded === false, 'until then neither the card nor the numbers count as known'); }
  }

  console.log('\nM8: auto-start');
  // The pages that wait out a countdown wait side by side.
  const counting = [];
  const auto = async (over, first) => {
    let t = ''; const gate = held();
    const page = await PP.load({ api: Object.assign({ offloadPrefsLoad: prefsAnswer({ autoStart: true }), projectsList: async () => [{ name: 'NIGHT_MARKET' }, { name: 'OTHER' }], projectState: async () => KNOWS_C, projectCardCheck: async () => null,
      cardFacts: async () => ({ bytes: 600, files: 6 }), cardDays: async () => { if (first) await gate.p; return Object.assign({}, CARD_DAYS, { days: [D(t, 2)], latestDay: t }); }, checkPaths: async (l) => l.map(() => ({ ok: true })),
      checkRollCollision: async () => null, diskFree: async () => ({ free: 1e15 }) }, COPY, over || {}) });
    t = page.get('today')(); page.events.onCardInserted(CAM); await page.settle(5);
    if (first) { first(page); gate.release(); }
    await page.settle(20); return page;
  };
  counting.push((async () => {
    const page = await auto(); ok(su(page).countdown === 10 && page.el('su-go').textContent === 'Starting in 10 s', 'nobody touches it: "' + page.el('su-go').textContent + '"');
    await page.settle(13000); await page.settle(50);
    ok(starts(page).length === 1 && starts(page)[0].options.offload.autoStarted === true && page.calledWith('offloadFinish')[0].args[0].autoStarted === true, 'the countdown starts it: "started automatically", for the engine and for the report');
  })());
  for (const [what, press] of [['the kind', (p) => { seg(p, 'sound'); seg(p, 'camera'); }], ['the project list opened', (p) => p.fire('#su-project-btn', 'click')], ['the other project and back', (p) => { pickProject(p, 'OTHER'); pickProject(p, 'NIGHT_MARKET'); }], ['Settings and Back', (p) => { p.fire('#btn-settings', 'click'); p.fire('#btn-back', 'click'); }],
    // Off while the card is read (7b, Q10).
    ['a stepper that is off', (p) => step(p, 'day', 1)], ['the Shooting Date, off', (p) => p.fire('#su-date-btn', 'click')], ['Offload, off', (p) => p.fire('#su-go', 'click')]]) {
    const page = await auto({}, press);
    ok(su(page).projectName === 'NIGHT_MARKET' && su(page).countdown === 0 && !su(page).countdownTimer && !page.el('su-go').disabled, what + ' pressed while the card is read: no countdown, Offload waits for a press');
  }
  counting.push((async () => {
    let hit = { letter: 'C', n: 9, folder: '/x' }, checked = 0;
    // The countdown begins before the first collision answer; that of the start itself says no.
    const page = await auto({ checkRollCollision: async () => (++checked > 1 ? hit : null) });
    await page.settle(13000); await page.settle(20);
    ok(!starts(page).length && /^C009 already exists/.test(reason(page)), 'the start of the countdown is refused: "' + reason(page) + '"');
    hit = null; step(page, 'roll', 1); await page.settle(200); page.fire('#su-go', 'click'); await page.settle(100);
    ok(starts(page).length === 1 && starts(page)[0].options.offload.roll === 'C010' && starts(page)[0].options.offload.autoStarted === false && page.calledWith('offloadFinish')[0].args[0].autoStarted === false, 'then C010 by hand: not "started automatically"');
  })());
  counting.push((async () => {
    let free = 1;
    const page = await auto({ projectEnsure: async () => ({ ok: true, paths: ['/r'] }), diskFree: async () => ({ free }) });
    await page.settle(13000); await page.settle(20);
    ok(!page.el('su-space').hidden && !starts(page).length, 'no room at the end of the countdown: it asks');
    page.fire('#su-space-go', 'click'); await page.settle(100);
    ok(starts(page).length === 1 && starts(page)[0].options.offload.autoStarted === false, '"Start anyway" is a press');
  })());

  // G9: a countdown that runs, then a hand on the setup.
  for (const [what, press] of [['the roll stepped', (p) => step(p, 'roll', 1)], ['the kind', (p) => seg(p, 'sound')], ['another project', (p) => pickProject(p, 'OTHER')], ['a name typed', (p) => { su(p).projectMode = 'new'; type(p, 'ACME'); }], ['Settings', (p) => p.fire('#btn-settings', 'click')], ['Cancel', (p) => p.fire('#su-close', 'click')]]) counting.push((async () => {
    const page = await auto(); await page.settle(3000); const at = su(page).countdown;
    press(page); await page.settle(12000);
    ok(at > 0 && at < 10 && su(page).countdown === 0 && !starts(page).length && !page.calledWith('projectEnsure').length, what + ' at ' + at + ' s: it stops, and nothing starts');
  })());
  await Promise.all(counting);
  console.log('\nM11, G11: an edit while a start asks its questions');
  for (const [what, press] of [['the roll', (p) => step(p, 'roll', 1)], ['a tick', (p) => dayClick(p, '2026-12-22')], ['the kind', (p) => seg(p, 'camera')], ['"only what is new"', (p) => p.fire('#su-only-new', 'change', { checked: true })]]) {
    const gate = held();
    const page = await withSetup({ api: Object.assign({}, COPY, { projectEnsure: async () => ({ ok: true, paths: ['/r'] }), diskFree: async () => { await gate.p; return { free: 1e15 }; } }) });
    page.fire('#su-go', 'click'); await page.settle(20); press(page); gate.release(); await page.settle(200);
    ok(!starts(page).length && page.get('P').screen === 'setup' && !page.el('su-go').disabled, what + ': that press starts nothing, Offload waits for another');
  }
  console.log('\nM11, G21: the source of a roll number');
  {
    const page = await withSetup({ card: Object.assign({}, CAM, { name: 'A003', label: 'A003' }) });
    const src = () => page.el('su-roll').textContent + ' ' + page.el('su-roll-src').textContent;
    const was = src(); step(page, 'roll', 1);
    ok(was === 'A003 From the card name A003 (A)' && src() === 'A004 Next roll for this camera in the project (M)', 'a card named A003 stepped to A004: not "from the card name" any more (' + src() + ')');
    for (let i = 0; i < 17; i++) step(page, 'letter', 1);
    ok(su(page).letter === 'R', 'seventeen letters up: R'); step(page, 'letter', 1); ok(su(page).letter === 'T', 'the next is T, S is sound'); step(page, 'letter', -1); ok(su(page).letter === 'R', 'and back');
    su(page).fileUnder = ''; page.get('setDay')(su(page), '', 5); ok(!('' in su(page).hand.day.camera), 'a Shooting Day without a date is not kept');
  }

  console.log('\na card that comes back: what stands on the screen is what is copied');
  {
    const NOCAM = Object.assign({}, CAM, { camera: null }), AB = Object.assign({}, PROJECT, { byLetter: { A: 1, B: 4 } }), of = (letter, n) => ({ perDay: {}, skipKeysByDay: {}, totalIngested: 0, cameraRolls: [{ letter, n, files: 2, made: '' }] });
    const line = (page) => page.el('su-roll').textContent + ' ' + page.el('su-roll-src').textContent, SAME = 'A002 Same card as A001: next roll for this camera (M)';
    const sent = (page) => page.calledWith('startCopy').map(c => c.args[0].sources[0].camLetter + ' ' + c.args[0].options.offload.roll).join();
    // check: main's answer, the later ones when gate is released.
    const back = async (o) => { const w = Object.assign({ check: of('A', 1), gate: null }, o); w.page = await withSetup({ card: NOCAM, project: AB, api: Object.assign({}, COPY, { projectCardCheck: async () => { const c = w.check; if (w.gate) await w.gate.p; return c; }, projectEnsure: async () => { if (w.ask) await w.ask.p; return { ok: true, paths: ['/r'] }; } }, o && o.api) }); return w; };
    let w = await back(); ok(line(w.page) === SAME && w.page.el('su-letter').textContent === 'A', 'on the page: ' + line(w.page));
    w.page.fire('#su-go', 'click'); await w.page.settle(200); ok(sent(w.page) === 'A A002', 'and copied as that: ' + sent(w.page));

    w = await back(); w.gate = held(); w.check = of('B', 4); w.page.get('loadProject')(false); await w.page.settle(20);
    w.page.fire('#su-go', 'click'); await w.page.settle(100); ok(line(w.page) === SAME && w.page.el('su-go').disabled && !sent(w.page), 'read once more, with another answer on its way: the line stays, and a press starts nothing');
    w.gate.release(); await w.page.settle(50); ok(line(w.page) === 'B005 Same card as B004: next roll for this camera (M)' && !sent(w.page), 'the answer is drawn first'); w.page.fire('#su-go', 'click'); await w.page.settle(200); ok(sent(w.page) === 'B B005', 'then a press copies it: ' + sent(w.page));

    w = await back({ ask: held() }); w.page.fire('#su-go', 'click'); await w.page.settle(20); w.check = of('B', 4); w.page.get('loadProject')(false); await w.page.settle(20); w.ask.release(); await w.page.settle(200);
    ok(!sent(w.page) && line(w.page).startsWith('B005 Same card'), 'an answer that comes while a press asks its questions: that press starts nothing, the new letter is on screen');

    const end = held(); w = await back({ api: { startCopy: async () => { await end.p; return [OK_RESULT(), OK_RESULT()]; }, offloadFinish: async () => ANSWER() } });
    w.page.fire('#su-go', 'click'); await w.page.until(() => sent(w.page), 'the copy'); w.check = of('B', 4); w.page.get('loadProject')(false); await w.page.settle(50); end.release();
    await w.page.until(() => w.page.get('P').screen === 'done', 'the result'); ok(sent(w.page) === 'A A002' && w.page.get('P').done.summary.roll === 'A002', 'one that comes while it copies changes nothing: A002 to the end');

    w = await back(); step(w.page, 'letter', 1); w.check = of('C', 9); w.page.get('loadProject')(false); await w.page.settle(50);
    ok(line(w.page) === 'B005 Next roll for this camera in the project (M)', 'a letter set by hand stays when the project is read again: ' + line(w.page));
    w = await back(); step(w.page, 'roll', 1); w.check = of('B', 4); w.page.get('loadProject')(false); await w.page.settle(50); ok(line(w.page).startsWith('A003 '), 'so does a number with its letter: ' + line(w.page));
    w = await back({ check: { perDay: {}, skipKeysByDay: {}, totalIngested: 0, cameraRolls: [] } }); ok(line(w.page) === 'C001 Camera not recognized: next free letter (M)', 'nothing of it in the project: ' + line(w.page));
  }

  console.log('\nM9: the roll folder is not asked about while the project is read');
  {
    const gate = held(); let slow = false; const asked = [];
    const page = await withSetup({ api: { projectState: async () => { if (slow) await gate.p; return PROJECT; }, checkRollCollision: async (r, L, n) => { asked.push(n.join('+')); return null; } } });
    asked.length = 0; slow = true; page.get('loadProject')(false); dayClick(page, '2026-12-22'); await page.settle(300);
    ok(asked.length === 0, 'a tick meanwhile: no question');
    gate.release(); await page.settle(300); ok(asked.join() === '3+4', 'the answer asks once, for the rolls on screen (' + asked.join() + ')');
  }

  console.log('\nM10: a drive that comes back');
  for (const behind of [false, true]) {
    let there = false, reads = 0;
    const page = await withSetup({ api: Object.assign({}, COPY, { projectState: async () => { reads++; return PROJECT; }, projectEnsure: async () => ({ ok: true, paths: ['/Volumes/RAID/Projects/NIGHT_MARKET'] }), checkPaths: async (l) => l.map((x, i) => ({ ok: /SND$/.test(x.path) || there })) }) });
    page.fire('#su-go', 'click'); await page.settle(20);
    ok(/ is not reachable\. Is the drive connected\?$/.test(reason(page)) && page.el('su-go').disabled, 'the drive is away at the press: "' + reason(page) + '"');
    if (behind) page.fire('#btn-settings', 'click');
    reads = 0; page.events.onVolumesChanged(); await page.settle(20);
    ok(reads === 0 && su(page).destMissing !== '', 'other volumes, the drive still away: nothing is read without it, Offload stays off');
    there = true; page.events.onVolumesChanged(); await page.settle(20);
    ok(reads === 1, (behind ? 'behind Settings: ' : '') + 'other volumes are mounted: the project is read again');
    if (behind) { page.fire('#btn-back', 'click'); await page.settle(20); }
    ok(reason(page) === '' && !page.el('su-go').disabled, 'and Offload is on');
    reads = 0; page.events.onVolumesChanged(); await page.settle(20); ok(reads === 0, 'nothing was missing: such a message changes nothing');
    // Mounted, and its folder answers a moment later.
    there = false; page.fire('#su-go', 'click'); await page.settle(20); page.events.onVolumesChanged(); await page.settle(500); const still = su(page).destMissing; there = true; await page.settle(2000);
    ok(still !== '' && su(page).destMissing === '' && !page.el('su-go').disabled, 'a drive that is slow to answer after its mount: asked once more');
    page.fire('#su-go', 'click'); await page.settle(200); ok(starts(page).length === 3, 'the next press starts');
  }

  console.log('\n7b, Q5, Q6: one date that is offloaded already, and the room question');
  {
    const day = '2026-12-22', check = { perDay: { [day]: { media: 2, ingested: 2 } }, skipKeysByDay: {}, totalIngested: 2 };
    const page = await withSetup({ card: CAM, check, api: Object.assign({}, COPY, { cardDays: async () => Object.assign({}, CARD_DAYS, { days: [D(day, 2)] }) }) });
    const box = () => page.el('su-days').children[0].children[0], press = () => page.fire('#su-days', 'click', { target: { closest: () => ({ querySelector: () => box() }) } });
    ok(!box().checked && !box().disabled && page.el('su-go').disabled && /^Tick at least one/.test(reason(page)), 'offloaded already: unticked, and its box takes a press');
    press(); ok(box().checked && box().disabled && !page.el('su-go').disabled, 'ticked: Offload is on, and the box is off as before');
    press(); ok(su(page).ticked.join() === day, 'a press more: still ticked');
  }
  {
    let made = true; const page = await withSetup({ api: Object.assign({}, COPY, { diskFree: async () => ({ free: 1 }), projectEnsure: async () => (made ? { ok: true, paths: ['/r'] } : { ok: false, paths: [], error: 'disk full' }) }) });
    page.fire('#su-go', 'click'); await page.settle(20); const asked = !page.el('su-space').hidden; made = false; page.fire('#su-go', 'click'); await page.settle(20);
    ok(asked && page.el('su-space').hidden && /disk full/.test(reason(page)), 'the next press is refused: the room question is gone, "' + reason(page) + '"');
  }

  console.log('\n7b, Q2: a project read without its drive');
  for (const behind of [false, true]) {
    const RAID = '/Volumes/RAID/Projects', BACK = '/Volumes/BACKUP/Projects', away = new Set([RAID, BACK]); let reads = 0, late = null;
    const page = await withSetup({ api: Object.assign({}, COPY, { projectState: async () => { reads++; const missing = [...away]; if (late) await late.p; return Object.assign({}, PROJECT, { missing, byLetter: { S: missing.length ? 2 : 7 } }); },
      projectEnsure: async () => (away.size ? { ok: false, paths: [], error: 'This folder is not available' } : { ok: true, paths: [RAID + '/NIGHT_MARKET'] }), checkPaths: async (l) => l.map(x => ({ ok: !away.has(x.path) })) }) });
    const changed = async (ms) => { page.events.onVolumesChanged(); await page.settle(ms || 20); }, first = () => page.get('rollsOf')(su(page))[0].roll;
    su(page).countdown = 7; su(page).countdownTimer = 1; reads = 0; await changed(2500);
    ok(reads === 0 && su(page).countdown === 7, 'both drives away, another volume comes: nothing is read, a countdown goes on'); su(page).countdown = 0; su(page).countdownTimer = null;
    page.fire('#su-go', 'click'); await page.settle(20); const said = reason(page);
    step(page, 'day', 1); step(page, 'day', 1); const day = su(page).dayNo; page.fire('#su-go', 'click'); await page.settle(20);
    if (behind) page.fire('#btn-settings', 'click');
    away.delete(BACK); await changed(); ok(reads === 1 && su(page).state.missing.join() === RAID, (behind ? 'behind Settings: ' : '') + 'the backup comes: the project is read again');
    away.delete(RAID); reads = 0; await changed(); if (behind) { page.fire('#btn-back', 'click'); await page.settle(20); }
    ok(reads >= 1 && first() === 'S008' && /could not be made/.test(said) && reason(page) === '' && su(page).dayNo === day, 'the projects drive comes: ' + first() + ', "' + said + '" is gone, the Shooting Day set by hand stays');
    reads = 0; await changed(2500); ok(reads === 0, 'nothing is missing any more: nothing is read');
    // It comes while the answer without it is still on its way.
    away.add(RAID); late = held(); page.get('loadProject')(false); await page.settle(5); away.delete(RAID); await changed(); const h = late; late = null; h.release(); await page.settle(20);
    ok(first() === 'S008', 'a drive that comes while the project is read without it: read once more (' + first() + ')');
    // It is in, and the press comes before main has said so.
    away.add(RAID); page.get('loadProject')(false); await page.settle(20); const old = first(); away.delete(RAID); page.fire('#su-go', 'click'); await page.settle(20);
    ok(old === 'S003' && !starts(page).length && first() === 'S008' && reason(page) === 'The drives have changed. Check the numbers and press Offload.', 'a press before the scan: no copy with ' + old + ', "' + reason(page) + '"');
    page.fire('#su-go', 'click'); await page.settle(300); ok(starts(page).length === 3, 'the next press starts');
  }

  console.log('\nM10: an eject that takes its time');
  for (const [what, then] of [['the next card\'s setup', async (p) => { p.fire('#su-close', 'click'); p.get('openSetup')(CAM, false); await p.settle(20); }],
    ['the running offload of the next card', async (p) => { p.fire('#su-close', 'click'); p.get('openSetup')(CAM, false); await p.settle(20); p.fire('#su-go', 'click'); await p.settle(50); }],
    ['its own offload, running', async (p) => { p.fire('#su-go', 'click'); await p.settle(50); }]]) {
    for (const answer of [{ ok: true }, { ok: false, error: 'in use' }]) {
      const gate = held(), copy = held();
      const page = await withSetup({ api: Object.assign({}, COPY, { ejectVolume: async () => { await gate.p; return answer; }, startCopy: async () => { await copy.p; return [OK_RESULT(), OK_RESULT()]; } }) });
      page.fire('#su-eject', 'click'); await then(page);
      const at = page.get('P').screen, card = su(page), said = reason(page);
      gate.release(); await page.settle(20);
      ok(page.get('P').screen === at && su(page) === card && reason(page) === said && at !== 'idle', (answer.ok ? 'ejected' : 'refused') + ' over ' + what + ': that stays (' + at + ')');
      copy.release(); await page.settle(300);
    }
  }
  {
    let answer = { ok: false, error: 'in use' };
    const page = await withSetup({ api: { ejectVolume: async () => answer } });
    page.fire('#su-eject', 'click'); await page.settle(10); ok(reason(page) === 'The card could not be ejected: in use' && page.get('P').screen === 'setup', 'still on its setup, refused: "' + reason(page) + '"');
    answer = { ok: true }; page.fire('#su-eject', 'click'); await page.settle(10); ok(page.get('P').screen === 'idle' && su(page) === null, 'ejected: the first screen');
  }

  console.log('\nA path on the setup');
  {
    const page = await withSetup({}), parts = [];
    page.ctx.addPath({ appendChild: (n) => parts.push(n.textContent) }, '/Volumes/RAID/2026-12-22_NIKE_SPOT/20261222_Day01/Camera_Media/A_CAM/A003');
    ok(parts.join('') === '/Volumes/RAID/2026-12-22_NIKE_SPOT/20261222_Day01/Camera_Media/A_CAM/A003' && parts[parts.length - 1] === 'A003' && parts.includes('2026-12-22_NIKE_SPOT/'), 'whole, and a roll or a project in one piece: ' + parts.join(' '));
    ok(/\n\.path \.part\{[^}]*display:inline-block;max-width:100%/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'renderer', 'popover', 'popover.css'), 'utf8')), 'a piece breaks only when it is longer than the line');
    // The three paths of Settings, drawn twice: in the same pieces, each once.
    const pf = page.get('P').prefs, T7 = '/Volumes/SAMSUNG_T7_SHIELD/FOOTAGE_2026/PROJECTS', pieces = (id) => page.el(id).children.map(c => (c.className === 'part' ? c.textContent : '?')).join('|');
    Object.assign(pf, { projectsRoot: T7, projectsRoot2: T7 + '_2', backupRoot: T7 + '_3' }); page.get('renderSettings')(); page.get('renderSettings')();
    const want = '/|Volumes/|SAMSUNG_T7_SHIELD/|FOOTAGE_2026/|PROJECTS', got = ['st-root', 'st-root2', 'st-backup'].map(pieces);
    ok(got.join() === [want, want + '_2', want + '_3'].join(), 'Settings breaks its paths between folders too: ' + got[0]);
    Object.assign(pf, { projectsRoot: '', projectsRoot2: '', backupRoot: '' }); page.get('renderSettings')();
    ok(['st-root', 'st-root2', 'st-backup'].map(id => page.el(id).textContent + page.el(id).children.length).join() === 'Not set0,None0,None0', 'no folder: "Not set" and "None", as plain text');
  }

  console.log('\nA card with damaged files comes back');
  {
    const HURT = [{ project: 'SHOW', roll: 'A001', n: 3 }, { project: 'OTHER', roll: 'A004', n: 1 }], L1 = '3 files on this card were damaged when it was offloaded as A001 in SHOW. Do not format this card.', L2 = '1 file on this card was damaged when it was offloaded as A004 in OTHER. Do not format this card.';
    const said = (page) => (page.el('su-damaged').hidden ? '' : page.el('su-damaged').children.map(c => c.children.map(x => x.textContent).join('')).join('|'));
    const withHurt = (l) => Object.assign({}, CARD_DAYS, { damagedBefore: l });
    const page = await withSetup({ pick: false, api: { cardDays: async () => withHurt(HURT) } });
    ok(su(page).projectMode === 'new' && said(page) === L1 + '|' + L2, 'no project picked: one line per roll');
    const none = await withSetup({}); ok(said(none) === '' && none.el('su-damaged').hidden, 'a card without: no line');
    // The project drive comes after the card.
    let days = CARD_DAYS, names = [], gate = null;
    const late = await withSetup({ pick: false, api: { projectsList: async () => names, cardDays: async () => { const d = days; if (gate) await gate.p; return d; } } });
    const n = late.calledWith('cardDays').length; names = [{ name: 'SHOW' }]; days = withHurt([HURT[0]]);
    const ticked = su(late).ticked.join(); late.events.onVolumesChanged(); await late.settle(100);
    ok(said(late) === L1 && late.calledWith('cardDays').length > n && su(late).ticked.join() === ticked, 'the project list is read again: the card is asked once more, and only that is taken');
    days = Object.assign(withHurt([]), { print: 'another' }); late.events.onVolumesChanged(); await late.settle(100);
    ok(said(late) === L1, 'an answer about another card is not taken');
    // The project drive goes: main answers without the entry, as it does for one that has ended.
    const RAID = '/Volumes/RAID/Projects', BACK = '/Volumes/BACKUP/Projects', away = new Set(), gone = (...l) => { away.clear(); for (const f of l) { away.add(f); away.add(f.replace(/\/Projects$/, '')); } };
    for (const second of [false, true]) {
      let now = withHurt(HURT), drive = null, plain = '', ask = null;
      const two = '/Users/x/FOOTAGE', state = (folder, s) => ({ folder, state: s, answered: true, name: folder, mac: false }), what = second ? 'a second choice: ' : '';
      const decided = () => ({ folder: away.has(RAID) ? two : RAID, choice: 1, refused: '', key: String(away.has(RAID)), first: state(RAID, away.has(RAID) ? 'away' : 'here'), second: state(two, 'here') });
      gone(); drive = decided();
      const p = await withSetup({ pick: false, api: Object.assign({ cardDays: async () => { const d = now; if (ask) await ask.p; return d; }, mainDrive: async () => drive,
        checkPaths: async (l) => l.map(x => ({ ok: !away.has(x.path), isMount: x.path !== plain })) }, second ? { offloadPrefsLoad: prefsAnswer({ projectsRoot2: two }) } : {}) });
      const again = async (l) => { now = withHurt(l); p.events.onVolumesChanged(); await p.settle(100); };
      if (second) p.events.onMainDrive(drive);
      gone(RAID); await again([]); ok(said(p) === L1 + '|' + L2, what + 'the project drive goes: the warning stays');
      gone(); plain = '/Volumes/RAID'; await again([]); ok(said(p) === L1 + '|' + L2, what + 'only the folder it was mounted on is there: it stays'); plain = '';
      gone(BACK); await again([Object.assign({}, HURT[0], { n: 2 })]); ok(said(p) === L1.replace('3 files', '2 files') + '|' + L2, what + 'one drive answers with one of them: that line is renewed, the other stays');
      if (second) { gone(); drive = Object.assign(decided(), { key: 'old', first: state(RAID, 'away'), folder: two }); p.events.onMainDrive(drive); await again([]); ok(said(p).includes(L2), what + 'main has not seen yet that the drive is back: it stays'); drive = decided(); p.events.onMainDrive(drive); }
      // An older question, answered when a newer one is under way, ends nothing.
      gone(); now = withHurt([]); ask = held(); const h = ask; p.ctx.askDamaged(su(p)); ask = held(); const h2 = ask; now = withHurt(HURT); p.ctx.askDamaged(su(p)); h.release(); await p.settle(20);
      const kept = said(p) !== ''; h2.release(); ask = null; await p.settle(20); ok(kept && said(p) === L1 + '|' + L2, what + 'a newer question is under way: its answer decides');
      await again([HURT[1]]); ok(said(p) === L2, what + 'every drive is there and one entry has ended: its line goes, the other stays');
      await again([]); ok(said(p) === '' && p.el('su-damaged').hidden, what + 'the last one has ended: no line');
    }
    // The second choice is not in use and gives no answer: asking about its folder would hold the whole app.
    { const slow = '/Volumes/SLOW/P', at = (folder, answered) => ({ folder, state: 'here', answered, name: folder, mac: false }), asked = [];
      const decided = (answered) => ({ folder: RAID, choice: 1, refused: '', key: String(answered), first: at(RAID, true), second: at(slow, answered) }); let now = withHurt(HURT), drive = decided(true);
      const p = await withSetup({ pick: false, api: { offloadPrefsLoad: prefsAnswer({ projectsRoot2: slow }), cardDays: async () => now, mainDrive: async () => drive, checkPaths: async (l) => { asked.push(...l.map(x => x.path)); return l.map(() => ({ ok: true })); } } });
      const tell = async (answered) => { asked.length = 0; drive = decided(answered); p.events.onMainDrive(drive); await p.settle(100); now = withHurt([]); p.events.onVolumesChanged(); await p.settle(100); return asked.filter(f => f.startsWith('/Volumes/SLOW')); };
      const silent = await tell(false); ok(!silent.length && said(p) === L1 + '|' + L2, 'the second choice gives no answer: it is not asked about (' + silent.join(', ') + '), the lines stay');
      const back = await tell(true); ok(back.includes(slow) && back.includes('/Volumes/SLOW') && said(p) === '', 'it answers again and names no entry: the lines go'); }
    // The second choice, away or silent, is removed in Settings: its last answer no longer counts.
    for (const [what, last] of [['away', { state: 'away', answered: true }], ['silent', { state: 'here', answered: false }]]) {
      const two = '/Volumes/SLOW/P', at = (folder, o) => Object.assign({ folder, name: folder, mac: false }, o); let now = withHurt(HURT), set = two;
      const drive = { folder: RAID, choice: 1, refused: '', key: what, first: at(RAID, { state: 'here', answered: true }), second: at(two, last) };
      const p = await withSetup({ pick: false, api: { offloadPrefsLoad: prefsAnswer({ projectsRoot2: two }), cardDays: async () => now, mainDrive: async () => (set ? drive : null), checkPaths: async (l) => l.map(() => ({ ok: true })) } });
      now = withHurt([]); p.events.onVolumesChanged(); await p.settle(100); const before = said(p);
      p.fire('#btn-settings', 'click'); set = ''; p.fire('#st-root2-rm', 'click'); await p.settle(50); p.fire('#btn-back', 'click'); p.events.onVolumesChanged(); await p.settle(200);
      ok(before === L1 + '|' + L2 && !p.get('P').prefs.projectsRoot2 && said(p) === '', 'the second choice is ' + what + ' and the lines stay; removed in Settings, they go');
    }
    // Another card under the same name, read again with another rollover hour while the drive is away.
    { let now = withHurt(HURT); gone(RAID); const p = await withSetup({ pick: false, api: { cardDays: async () => now, checkPaths: async (l) => l.map(x => ({ ok: !away.has(x.path) })) } }), hour = async () => { p.fire('#btn-settings', 'click'); step(p, 'rollover', 1); await p.settle(20); p.fire('#btn-back', 'click'); await p.settle(100); };
      now = withHurt([]); await hour(); ok(said(p) === L1 + '|' + L2, 'the same card read again while the drive is away: the warning stays');
      now = Object.assign(withHurt([]), { print: 'another' }); await hour(); ok(su(p).days.print === 'another' && said(p) === '', 'another card at that place: it takes over no line'); }
    // Under the date, for the picked project.
    const per = (d) => ({ perDay: { '2026-12-19': { media: 512, ingested: 512, rolls: [{ roll: 'A001' }], damaged: d } }, skipKeysByDay: {}, totalIngested: 512 });
    const under = async (d) => { const p = await withSetup({ check: per(d) }); return p.el('su-days').children[0].children[1].children.slice(2).map(c => c.textContent).join(' / '); };
    ok(await under(3) === '512 of 512 files already offloaded as A001. / 3 of them are damaged. Do not format this card.' && await under(1) === '512 of 512 files already offloaded as A001. / 1 of them is damaged. Do not format this card.', 'under the date: how many of them are damaged');
    ok(await under(0) === '512 of 512 files already offloaded as A001', 'none: the line of today');
    // Auto-start.
    const today = none.get('today')(), TODAY = (l) => ({ days: [D(today, 2)], nonMedia: { files: 0, bytes: 0 }, shared: { files: 0, bytes: 0 }, total: { files: 2, bytes: 200 }, latestDay: today, oldestDay: today, print: 'p', damagedBefore: l });
    const auto = async (first, then) => { let k = 0; const p = await withSetup({ card: CAM, pick: false, project: Object.assign({}, PROJECT, { cameras: { 'Sony FX3': 'A' } }), api: { offloadPrefsLoad: prefsAnswer({ autoStart: true }), cardDays: async () => TODAY(k++ ? then : first) } }); return p; };
    ok(su(await auto([])).countdown > 0, 'auto-start on, a known camera, media of today: the countdown runs');
    ok(!su(await auto([HURT[0]])).countdown, 'the same card with damaged files: no countdown');
    const p2 = await auto([], [HURT[0]]); const ran = su(p2).countdown > 0; p2.ctx.rereadList(su(p2)); await p2.settle(50);
    ok(ran && !su(p2).countdown && !su(p2).countdownTimer && said(p2) === L1, 'known only when the project drive comes: the countdown stops');
  }

  console.log('\nThe look of a result');
  {
    const page = await withSetup({}), kind = (k, lines) => { page.ctx.drawVerdict({ title: 'x', kind: k, lines: lines || [] }); return page.el('scr-done').dataset.kind; };
    const LEFT = ['PARTIAL: media from other recording dates stayed on the card.'];
    ok(['verified', 'copied', 'failed', 'cancelled', 'refused'].every(k => kind(k) === k), 'the band is drawn by how the offload ended');
    ok(kind('verified', LEFT) === 'partial' && kind('copied', LEFT) === 'partial', 'media left on the card: never the band of a card that is safe to format');
    ok(kind('failed', LEFT) === 'failed' && kind('cancelled', LEFT) === 'cancelled', 'a failure stays a failure');
    const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'renderer', 'theme.css'), 'utf8');
    const val = (block, name) => (new RegExp('--' + name + ':(#[0-9A-Fa-f]{6})').exec(block) || [])[1];
    const lum = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (x, y) => { const a = lum(x), b = lum(y); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
    const light = css.slice(css.indexOf(':root{'), css.indexOf('@media (prefers-color-scheme:dark)')), dark = css.slice(css.indexOf('@media (prefers-color-scheme:dark)'));
    for (const [name, block] of [['light', light], ['dark', dark]]) {
      const v = (n) => val(block, n) || val(light, n), pairs = [];
      for (const g of ['bg', 'band', 'field', 'hover']) for (const t of ['text', 'text2', 'cap']) pairs.push([t, g]);
      for (const k of ['ok', 'warn', 'bad']) { pairs.push(['night', k]); for (const g of ['bg', 'band', 'field', k + '-s']) pairs.push([k + '-t', g]); }
      pairs.push(['text', 'pick'], ['on-act', 'act'], ['on-act', 'act-h']);
      const low = pairs.filter(([t, g]) => !(ratio(v(t), v(g)) >= 4.5));
      ok(!low.length, name + ': every text has 4.5:1 on every ground it is used on' + (low.length ? ' (' + low.map(x => x.join(' on ')).join(', ') + ')' : ''));
    }
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
