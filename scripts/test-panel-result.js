#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The result of an offload (brief 6c): what stands above its buttons and what main adds
// under them, the words of a stop and of a failed roll, a Resume that main refuses, and the
// eject from the page's request to diskutil's place, through the real handlers of
// src/main/offload-finish.js. The page is the real one (scripts/lib/panel-page.js).
//
//   node scripts/test-panel-result.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('./lib/harness');
const WAV = require('./lib/wav');
// A card in the slot, for the default print of the card: /Volumes/SND is this folder.
const CD = require('../src/main/card-days'), slot = { dir: '' }, print = CD.cardPrint;
CD.cardPrint = (p, ...a) => print(p === '/Volumes/SND' ? slot.dir : p, ...a);
const F = require('../src/main/offload-finish');
const { SND, CAM, CARD_DAYS, OK_RESULT, prefsAnswer, withSetup, su, dayClick, held, lines, opened, ANSWER, STOPPED, stoppable, one, REFUSED } = require('./lib/panel-card');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const list = (page, id) => page.el(id).children.map(c => c.textContent);
const go = async (page, ms) => { page.fire('#su-go', 'click'); await page.settle(ms || 300); };
const FAILED = (list) => OK_RESULT({ success: false, errors: list.length, errorList: list });

(async () => {
  console.log('\nM6: what comes with main\'s answer stands under the buttons');
  const html = fs.readFileSync(path.join(H.ROOT, 'src', 'renderer', 'popover.html'), 'utf8');
  const order = ['id="dn-lines"', 'id="dn-copies"', 'id="dn-finder"', 'id="dn-eject"', 'id="dn-resume"', 'id="dn-after"'].map(x => html.indexOf(x));
  ok(order.every((x, i) => x > 0 && (!i || x > order[i - 1])) && /<ul id="dn-after" class="lines"/.test(html) && /<ul id="dn-lines" class="lines"/.test(html), 'the page: the lines, the buttons, then the second list, of the same look');
  const above = (page) => JSON.stringify([page.el('dn-verdict').textContent, page.el('dn-lead').textContent, list(page, 'dn-lines'), page.el('dn-rolls').children.length, page.el('dn-copies').textContent]);
  const BUTTONS = ['dn-finder', 'dn-report', 'dn-eject', 'dn-done', 'dn-resume'], row = (page) => BUTTONS.filter(id => !page.el(id).hidden).join(' ');
  for (const multi of [false, true]) for (const stop of [false, true]) {
    const gate = held(), what = (multi ? 'several rolls' : 'one roll') + (stop ? ', stopped' : '');
    const said = { verified: !stop, errors: ['Roll PDF: Printing the PDF took too long'], notes: ['The history on this computer is off.'], ejectError: 'Another card is in now. It was not ejected.' };
    const page = await withSetup({ api: { startCopy: async () => (stop ? [STOPPED(), STOPPED()] : [OK_RESULT(), OK_RESULT()]),
      offloadFinish: async () => { if (!multi) await gate.p; return ANSWER(multi ? { verified: !stop, notes: ['a note on this roll'] } : said); }, offloadFinishRun: async () => { await gate.p; return { ejectError: said.ejectError }; } } });
    if (!multi) one(page);
    await go(page); const was = above(page), buttons = row(page);
    ok(page.get('P').screen === 'done' && !list(page, 'dn-after').length && list(page, 'dn-lines').includes('a note on this roll') === multi, what + ', main still writes: nothing under the buttons' + (multi ? ', the notes of the rolls above' : ''));
    gate.release(); await page.settle(20);
    ok(above(page) === was && row(page) === buttons, what + ', the answer: above the buttons, and in their row, nothing has changed');
    ok(list(page, 'dn-after').join('|') === (multi ? [said.ejectError] : [...said.errors, ...said.notes, said.ejectError]).join('|'), 'it is under them: ' + list(page, 'dn-after').join(' | '));
  }
  // macOS takes the card off the list before main has answered.
  for (const multi of [false, true]) for (const by of ['main', 'the button']) {
    const gate = held(), what = (multi ? 'several rolls' : 'one roll') + ', the card ejected by ' + by, main = by === 'main';
    const page = await withSetup({ api: { offloadPrefsLoad: prefsAnswer({ ejectAfterVerified: main }), startCopy: async () => [OK_RESULT(), OK_RESULT()],
      offloadFinish: async () => { if (main && !multi) await gate.p; return ANSWER({ ejected: main && !multi, reports: { rollPdf: '/r.pdf' } }); }, offloadFinishRun: async () => { if (main) await gate.p; return { ejected: main }; },
      offloadEject: async () => { await gate.p; return { ejected: true, ejectError: null }; } } });
    if (!multi) one(page);
    await go(page); const was = above(page), buttons = row(page);
    if (!main) { page.fire('#dn-eject', 'click'); await page.settle(5); }
    page.events.onCardGone(SND.path); await page.settle(5);
    ok(row(page) === buttons && page.el('dn-eject').disabled, what + ': gone from the list before the answer, the buttons stay (' + row(page) + ')');
    gate.release(); await page.settle(20);
    ok(row(page) === buttons && above(page) === was && list(page, 'dn-after').join() === 'The card was ejected.' && page.el('dn-eject').disabled, 'and after it');
  }

  console.log('\n7b, Q4: Resume and Eject keep their place');
  for (const multi of [false, true]) for (const stop of [false, true]) {
    let ejected = false; const what = (multi ? 'several rolls' : 'one roll') + (stop ? ', stopped: ' : ': ');
    const page = await withSetup({ api: { startCopy: async () => (stop ? [STOPPED(), STOPPED()] : [OK_RESULT(), OK_RESULT()]), offloadFinish: async () => ANSWER({ verified: !stop, reports: { rollPdf: '/r.pdf' } }), offloadFinishRun: async () => ({}), resumeRefusal: async () => 'no',
      offloadEject: async () => { ejected = true; return { ejected: true, ejectError: null }; } } });
    if (!multi) one(page);
    await go(page); const buttons = row(page), P = page.get('P');
    const state = () => ['dn-eject', 'dn-resume'].map(id => (page.el(id).disabled ? 'off, ' + page.el(id).title : 'on' + page.el(id).title)).slice(0, stop ? 2 : 1).join(' | ') + ' | ' + page.el('dn-done').className;
    const done = stop ? 'btn btn-quiet' : 'btn btn-primary', want = (e, r) => [e].concat(stop ? [r] : [], done).join(' | ');
    const is = (e, r, l) => ok(row(page) === buttons && state() === want(e, r), what + l + ': ' + state());
    ok(buttons.includes('dn-eject') && buttons.includes('dn-resume') === stop, what + 'the row is ' + buttons); is('on', 'on', 'the card in');
    const asked = () => page.calledWith('offloadEject').length + page.calledWith('resumeRefusal').length;
    const press = async () => { page.fire('#dn-eject', 'click'); page.fire('#dn-resume', 'click'); await page.settle(20); };
    page.events.onCardGone(SND.path); is('off, The card is not in.', 'off, Put the card back to resume.', 'pulled by hand');
    await press(); ok(asked() === 0 && P.screen === 'done' && !!P.done.resume === stop, what + 'a press at either place does nothing, the result stays');
    page.events.onCardInserted(SND, true); await page.settle(20);
    if (!stop) { ok(P.screen === 'setup', what + 'the card put back: its setup, as before'); continue; }
    is('on', 'on', 'put back');
    page.fire('#dn-eject', 'click'); await page.settle(20); page.events.onCardGone(SND.path);
    ok(ejected, what + 'the button ejects'); is('off, The card was ejected.', 'off, Put the card back to resume.', 'ejected by main');
    const n = asked(); await press(); ok(asked() === n && P.screen === 'done' && !!P.done.resume, what + 'a second press does nothing, the offer to resume is still held');
  }

  console.log('\n7b, Q9: no promise of a Resume with "Copy only what is new"');
  for (const multi of [false, true]) for (const skip of [true, false]) {
    const st = stoppable(), what = (multi ? 'several rolls' : 'one roll') + (skip ? ', files left out: ' : ', nothing left out: '), RETRY = 'To try again, set up the card once more: dates already offloaded come up unticked.';
    const page = await withSetup({ check: { perDay: {}, skipKeysByDay: skip ? { '2026-12-19': ['a|1|1'], '2026-12-21': ['a|1|1'], '2026-12-22': ['a|1|1'] } : {}, totalIngested: 1 }, api: { startCopy: async () => (await st.copy()).map(r => Object.assign(r, { resumable: !skip })), cancelCopy: st.cancelCopy, offloadFinish: async () => ANSWER({ verified: false }), offloadFinishRun: async () => ({}) } });
    if (!multi) one(page);
    page.fire('#su-only-new', 'change', { checked: true }); await go(page);
    page.fire('#rn-cancel', 'click'); const said = page.el('rn-stop-text').textContent.replace('Stop this offload? The card is untouched. ', '');
    ok(said === (multi ? 'S003 stays unfinished' + (skip ? '' : ' and can be resumed') + '; S004, S005 are not started yet.' : 'The roll folder stays unfinished' + (skip ? '.' : ' and can be resumed here.')), what + '"' + said + '"');
    page.fire('#rn-stop-yes', 'click'); await page.settle(100);
    ok(list(page, 'dn-lines').filter(t => t === RETRY).length === (skip ? 1 : 0) && page.el('dn-resume').hidden === skip, what + 'the result says ' + (skip ? 'how to try again' : 'nothing of it, and offers Resume'));
  }

  console.log('\nM3: main refuses a Resume');
  for (const multi of [false, true]) {
    const why = 'The projects folder /Volumes/RAID looks like a card, so nothing is written there.'; let answer = why; const gate = held(); let n = 0;
    const page = await withSetup({ api: { startCopy: async () => (++n === (multi ? 2 : 1) ? [STOPPED(), STOPPED()] : [OK_RESULT(), OK_RESULT()]), offloadFinish: async () => ANSWER({ verified: n !== (multi ? 2 : 1) }), offloadFinishRun: async () => ({}),
      resumeRefusal: async () => { if (answer === 'later') { await gate.p; return ''; } if (answer === 'throws') throw new Error('x'); return answer; } } });
    if (!multi) one(page);
    await go(page); const was = above(page), P = page.get('P'), at = n, what = multi ? 'several rolls: ' : 'one roll: ';
    page.fire('#dn-resume', 'click'); await page.settle(20);
    ok(page.calledWith('resumeRefusal')[0].args[0].join() === '/Volumes/RAID/Projects/NIGHT_MARKET,/Volumes/BACKUP/Projects/NIGHT_MARKET' && page.calledWith('resumeRefusal')[0].args[1] === SND.path, what + 'main is asked about the folders of the request, and told the card');
    ok(P.screen === 'done' && n === at && above(page) === was && list(page, 'dn-after').join() === why && !page.el('dn-resume').disabled && opened(page) === 'SND,-', 'refused: nothing starts, the result stays as it was, the reason under it');
    answer = 'throws'; page.fire('#dn-resume', 'click'); await page.settle(20);
    ok(n === at && /could not be checked, so nothing was started/.test(list(page, 'dn-after').join()), 'no answer to the question: nothing starts either');
    answer = 'later'; page.fire('#dn-resume', 'click'); page.fire('#dn-resume', 'click'); page.fire('#dn-eject', 'click');
    ok(page.calledWith('resumeRefusal').length === 3 && !page.calledWith('offloadEject').length && page.el('dn-resume').title === 'Checking the drives.' && page.el('dn-eject').disabled && !list(page, 'dn-after').length, 'while main looks: asked once, no eject, the old reason gone');
    gate.release(); await page.settle(300);
    ok(n === at + (multi ? 2 : 1) && P.done.summary.kind === 'verified', 'allowed: it goes on');
  }
  console.log('\n7c, R4: the engine refuses a Resume');
  for (const multi of [false, true]) {
    let n = 0; const NO = [1, 2].map(() => ({ refused: true, refusalCode: 'OF-E1', errorList: [{ error: 'The backup drive is not there.' }] }));
    const page = await withSetup({ api: { startCopy: async () => (++n === 1 ? [STOPPED(), STOPPED()] : NO), offloadFinish: async () => ANSWER({ verified: false }), offloadFinishRun: async () => ({}), resumeRefusal: async () => '' } });
    if (!multi) one(page);
    await go(page); const was = above(page), buttons = row(page); page.fire('#dn-resume', 'click'); await page.settle(300);
    const said = (id) => list(page, id).filter(t => /The backup drive is not there\./.test(t)).length;
    if (multi) ok(n === 2 && said('dn-lines') === 1 && said('dn-after') === 0, 'several rolls: one of the lines of the result, as before');
    else ok(n === 2 && above(page) === was && row(page) === buttons && said('dn-lines') === 0 && said('dn-after') === 1, 'one roll: what is above the buttons stays as it was, the reason is under them: "' + list(page, 'dn-after').join(' | ') + '"');
  }

  {
    // 7d, T4: refused by the engine first, then by main for another reason.
    let n = 0, why = ''; const NO = [1, 2].map(() => ({ refused: true, refusalCode: 'OF-E1', errorList: [{ error: 'The backup drive is not there.' }] }));
    const page = await withSetup({ api: { startCopy: async () => (++n === 1 ? [STOPPED(), STOPPED()] : NO), offloadFinish: async () => ANSWER({ verified: false }), resumeRefusal: async () => why } });
    one(page); await go(page); page.fire('#dn-resume', 'click'); await page.settle(300); const first = list(page, 'dn-after').join('|');
    why = 'The projects folder looks like a card.'; page.fire('#dn-resume', 'click'); await page.settle(50);
    ok(/The backup drive is not there\./.test(first) && list(page, 'dn-after').join('|') === why, 'a second Resume refused for another reason: only that one is said (' + list(page, 'dn-after').join(' | ') + ')');
  }

  {
    const gate = held(); let n = 0;
    const page = await withSetup({ api: { startCopy: async () => { n++; return [STOPPED(), STOPPED()]; }, offloadFinish: async () => ANSWER({ verified: false }), resumeRefusal: async () => { await gate.p; return ''; } } });
    one(page); await go(page); page.fire('#dn-resume', 'click'); page.fire('#dn-done', 'click'); gate.release(); await page.settle(50);
    ok(n === 1 && page.get('P').screen === 'idle', 'Done pressed while main looks: nothing is resumed');
  }

  {
    const gate = held(); let n = 0, slow = true;
    const page = await withSetup({ api: { startCopy: async () => { n++; return [STOPPED(), STOPPED()]; }, offloadFinish: async () => ANSWER({ verified: false }), resumeRefusal: async () => { if (slow) await gate.p; return ''; } } });
    one(page); await go(page); page.fire('#dn-resume', 'click'); page.fire('#btn-settings', 'click'); slow = false; gate.release(); await page.settle(50);
    ok(n === 1 && page.get('P').screen === 'settings', 'Settings opened while main looks: nothing starts behind them');
    page.fire('#btn-back', 'click'); ok(!page.el('dn-resume').disabled, 'Back: Resume can be pressed'); page.fire('#dn-resume', 'click'); await page.settle(50); ok(n === 2, 'and goes on');
  }

  console.log('\nM9: after Stop nothing is asked');
  for (const multi of [true, false]) {
    const st = stoppable(), end = held(); let n = 0;
    const page = await withSetup({ api: { startCopy: async () => (++n === (multi ? 2 : 1) ? st.copy() : [OK_RESULT(), OK_RESULT()]), cancelCopy: async () => { await end.p; return st.cancelCopy(); }, offloadFinish: async () => ANSWER(), offloadFinishRun: async () => ({}) } });
    if (!multi) one(page);
    await go(page); const said = () => page.el('rn-stop-text').textContent;
    page.fire('#rn-cancel', 'click'); ok(/^Stop this offload\? /.test(said()), 'before: "' + said() + '"');
    page.fire('#rn-stop-yes', 'click'); page.fire('#rn-cancel', 'click');
    ok(said() === (multi ? 'Stopping. The card is untouched. S004 stays unfinished and can be resumed; S005 will not be started.' : 'Stopping. The card is untouched. The roll folder stays unfinished and can be resumed here.') && page.el('rn-stop-yes').hidden, 'after: "' + said() + '"');
    end.release(); await page.settle(100);
    ok(page.calledWith('offloadFinish').map(c => c.args[0].last).join() === (multi ? 'false,true' : 'true'), 'the reports of the stopped roll are the last step');
  }

  console.log('\nM9, M11: the reasons of a roll');
  {
    const real = console.error; console.error = () => {};
    const page = await withSetup({ api: { startCopy: async () => [OK_RESULT(), OK_RESULT()], offloadFinish: async () => ANSWER() } });
    one(page); let once = false; const sum = page.ctx.summarize;
    page.ctx.summarize = (...a) => { if (!once) { once = true; throw new Error('boom'); } return sum(...a); };
    await go(page); console.error = real;
    ok(lines(page).filter(t => /missing/.test(t)).join() === 'The reports are missing: boom', 'the reports of one roll missing: said once ("' + lines(page).join(' ') + '")');
    const css = fs.readFileSync(path.join(H.ROOT, 'src', 'renderer', 'popover', 'popover.css'), 'utf8');
    ok(/\.reason\{[^}]*overflow-wrap:anywhere/.test(css), 'a long folder name breaks in the reason');
  }
  {
    const e = (i) => ({ file: 'T00' + i + '.WAV', error: 'the copy differs' });
    const page = await withSetup({ api: { startCopy: async () => [FAILED([1, 2, 3, 4, 5, 6, 7, 8].map(e)), FAILED([1, 2, 9].map(e))], offloadFinish: async () => ANSWER({ verified: false }) } });
    one(page); await go(page); const said = list(page, 'dn-lines');
    ok(said.filter(t => /T001/.test(t)).length === 1 && said.filter(t => /T002/.test(t)).length === 1 && said.length === 8, 'one roll failed on both drives: each file once (' + said.length + ' lines)');
    ok(said[said.length - 1] === '2 more in the report.', 'and the rest counted: "' + said[said.length - 1] + '"');
    const few = await withSetup({ api: { startCopy: async () => [FAILED([e(1)]), FAILED([e(1)])], offloadFinish: async () => ANSWER({ verified: false }) } });
    one(few); await go(few); ok(list(few, 'dn-lines').join() === 'T001.WAV: the copy differs', 'the same file on both, nothing more: one line');
    const multi = await withSetup({ api: { startCopy: async () => [FAILED([e(1)]), FAILED([e(1)])], offloadFinish: async () => ANSWER({ verified: false }), offloadFinishRun: async () => ({}) } });
    await go(multi); ok(list(multi, 'dn-lines').filter(t => /T001/.test(t)).join('|') === 'S003: T001.WAV: the copy differs|S004: T001.WAV: the copy differs|S005: T001.WAV: the copy differs', 'several rolls: once for each roll');
  }

  console.log('\nM7, M11: the finish steps and the eject, from the page to the real handlers');
  {
    const card = (name, take) => { const d = H.fresh(name); for (const [day, f] of [['20261219', 'T001.WAV'], ['20261221', 'T002.WAV'], ['20261222', 'T003.WAV']]) { fs.mkdirSync(path.join(d, day)); WAV.writeWav(path.join(d, day, f), { originator: 'Sound Dev: 702T S#1', description: take }); } return d; };
    const right = card('pr-card', 'one'), wrong = H.card(H.fresh('pr-other'), { '20261219/T001.WAV': 'another card' });
    const handlers = {}, ejects = [], open = [], ud = H.fresh('pr-ud'); let there = true, before = null, last = [];
    F.register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { userData: () => ud, lastRun: () => ({ dests: [], mode: 'pro' }), openCards: () => open,
      deps: { printPdf: async () => null, notify: () => true, mounted: async () => there, eject: async (p) => { ejects.push(p); return { ok: true }; } } });
    // As preload.js and offload-main.js pass it on.
    const main = (over) => ({ cardDays: async () => Object.assign({}, CARD_DAYS, { print: await print(right, 4) }), startCopy: async () => [OK_RESULT(), OK_RESULT()], popoverRun: async (l) => { open.splice(0, open.length, ...l); },
      offloadFinish: async (p) => { if (before) await before(); const a = handlers['offload-finish']({}, p); last.push(F.writingLast()); return a; }, offloadFinishRun: async (p) => { if (before) await before(); return handlers['offload-finish-run']({}, p); }, offloadEject: async (c) => handlers['offload-eject']({}, c), ...over });
    const USED = 'Another offload is using the card. It was not ejected.';
    // From the setup, read, to main's last answer: a print of a card and real finish steps take their time.
    const run = async (api, multi) => {
      const page = await withSetup({ api }), P = page.get('P'); await page.until(() => P.su && P.su.days && !P.su.reading, 'the setup'); if (!multi) one(page);
      page.fire('#su-go', 'click'); await page.until(() => P.done && !page.get('awaitsMain')(P.done), 'the result'); return page;
    };
    for (const multi of [false, true]) {
      const what = multi ? 'several rolls' : 'one roll', eject = { offloadPrefsLoad: prefsAnswer({ ejectAfterVerified: true }) };
      slot.dir = right; ejects.length = 0; last = []; before = null; there = true;
      let page = await run(main(eject), multi);
      ok(ejects.join() === SND.path && list(page, 'dn-after').includes('The card was ejected.'), what + ', main\'s own eject: the card of the page\'s request is the one in the slot, it is ejected');
      ok(last.join() === (multi ? '0,0,1' : '1'), 'its last step is counted as the last one, no other (' + last.join() + ')');
      slot.dir = wrong; ejects.length = 0;
      page = await run(main(eject), multi);
      ok(!ejects.length && list(page, 'dn-after').includes('Another card is in now. It was not ejected.'), 'another card in the slot: it stays in');
      page = await run(main(), multi);
      const press = async () => { page.fire('#dn-eject', 'click'); await page.until(() => !page.get('P').done.ejecting, 'the eject'); return list(page, 'dn-after').pop(); };   // after main's words on the made-up folders of these results
      ok(await press() === 'Another card is in now. It was not ejected.' && !ejects.length, 'the button, the same: said');
      slot.dir = path.join(H.TMP, 'nothing-here'); ok(await press() === 'The card gave no answer. It was not ejected.' && !ejects.length, 'a card that cannot be read: "' + list(page, 'dn-after').pop() + '"');
      slot.dir = right; there = null; ok(await press() === 'The card gave no answer. It was not ejected.' && !ejects.length, 'a volume that gives no answer: the same'); there = true;
      open.push(SND.path); ok(await press() === USED && !ejects.length, 'another open offload has the card: "' + list(page, 'dn-after').pop() + '"');
      open.splice(0); ok(await press() === 'The card was ejected.' && ejects.join() === SND.path, 'over: the button ejects it');
      // The same card is offloaded once more while the first reports are written.
      ejects.length = 0; before = async () => { if (open.length === 1) open.push(SND.path); };
      page = await run(main(eject), multi);
      ok(!ejects.length && list(page, 'dn-after').includes(USED), what + ': the card is offloaded once more while the reports are written: main does not eject it');
      open.splice(0); before = null;
    }
    const other = await F.ejectCard({ path: SND.path, print: await print(right, 0) }, { mounted: async () => true, inUse: (() => { let n = 0; return () => ++n > 1; })(), eject: async (p) => { ejects.push(p); return { ok: true }; } });
    ok(other.ejectError === USED && !ejects.length, 'an offload that begins while the card is read for the eject: it stays in');
  }

  console.log('\nthe damage check on the running screen and on the result');
  {
    const D = (o) => Object.assign({ files: 2, checked: 2, whole: { WAV: 2 }, start: {}, noend: {}, unknown: {}, unknownFiles: [], damaged: [], known: [], sameContent: [], readAgain: [], models: [], left: 0, skipped: false, failed: false }, o || {});
    const BAD = { path: 'T/T2.WAV', size: 1, mtime: 1, kind: 'WAV', what: 'end', card: 'same', copy: 'Main' };
    const with2 = (d) => [OK_RESULT({ damage: d }), OK_RESULT({ damage: d })];
    const said = (page) => ['rn-phase', 'rn-files', 'rn-bytes', 'rn-speed', 'rn-cancel'].map(id => page.el(id).textContent).join('|');
    for (const multi of [false, true]) {
      const what = (multi ? 'several rolls' : 'one roll') + ': ', gates = [held(), held(), held()]; let n = 0, skips = 0;
      const page = await withSetup({ api: { startCopy: async () => { const k = n++; await gates[k].p; return with2(D({ skipped: k === 0, left: k === 0 ? 1 : 0 })); }, skipDamageCheck: async () => { skips++; }, offloadFinish: async () => ANSWER(), offloadFinishRun: async () => ({}) } });
      if (!multi) one(page);
      await go(page, 100);
      const tell = (o) => page.events.onCopyProgress(o);
      tell({ phase: 'verify', pass: 'dest', destIndex: 0, copiedFiles: 1, totalFiles: 4, copiedBytes: 50, totalBytes: 400, speed: 9e6, eta: 9, errors: 2 });
      ok(page.el('rn-cancel').textContent === 'Cancel', what + 'while it verifies the button is Cancel');
      page.fire('#rn-cancel', 'click'); const asked = page.el('rn-stop').hidden === false;
      tell({ phase: 'check', copiedFiles: 120, totalFiles: 512 });
      ok(asked && page.el('rn-stop').hidden === true, what + 'an open stop question closes when the check appears');
      ok(said(page) === 'Checking for damage|120 of 512|-|-|Skip damage check' && page.el('rn-eta').textContent === '-', what + said(page));
      const plain = page.el('rn-bar').className;
      ok(!page.el('rn-errors').hidden && page.el('rn-errors').textContent === '2 errors so far. Do not format this card.', what + 'the red line with the errors stays');
      tell({ phase: 'check-card', copiedFiles: 1, totalFiles: 1, bytes: 10, totalBytes: 100 });
      ok(said(page) === 'Reading the card again|1 of 1|-|-|Skip damage check', what + said(page));
      const again = page.el('rn-bar').className;
      await page.settle(700); page.fire('#rn-cancel', 'click'); page.fire('#rn-cancel', 'click'); await page.settle(5);
      tell({ phase: 'check', copiedFiles: 121, totalFiles: 512 });
      ok(plain === 'bar-fill' && again === 'bar-fill reread' && page.el('rn-bar').className === 'bar-fill', what + 'the bar has the color of a card read again only while the card is read again: ' + [plain, again, page.el('rn-bar').className].join(', '));
      ok(skips === 1 && page.el('rn-stop').hidden === true && !page.calledWith('cancelCopy').length && page.el('rn-cancel').disabled, what + 'Skip asks nothing, stops no copy, and is sent once');
      gates[0].release(); await page.settle(200);
      if (multi) {
        ok(page.get('P').run.i === 1 && page.el('rn-cancel').textContent === 'Cancel' && !page.el('rn-cancel').disabled && page.el('rn-errors').hidden, what + 'the next roll: Cancel again, nothing left of the check');
        // A press 300 ms after the change is still one meant for Cancel (screens.js, SKIP_QUIET).
        tell({ phase: 'check', copiedFiles: 1, totalFiles: 2 }); await page.settle(300); page.fire('#rn-cancel', 'click'); await page.settle(5); const early = skips; await page.settle(700); page.fire('#rn-cancel', 'click'); ok(early === 1 && skips === 2, what + 'its check can be skipped on its own');
        gates[1].release(); gates[2].release(); await page.settle(300);
      }
      ok(page.get('P').screen === 'done' && page.el('dn-verdict').textContent === 'Verified' && list(page, 'dn-lines').includes((multi ? 'S003: ' : '') + 'The damage check was skipped.'), what + 'the result is verified and says that the check was skipped');
    }
    // A press on Cancel that is under way when the button becomes Skip.
    {
      const down = { mouse: (p) => p.fire('#rn-cancel', 'pointerdown'), Return: (p) => p.fire('#rn-cancel', 'keydown', { key: 'Enter' }), Space: (p) => p.fire('#rn-cancel', 'keydown', { key: ' ' }) };
      const up = { mouse: (p) => { p.fireDoc('pointerup'); p.fire('#rn-cancel', 'click'); }, Return: (p) => p.fireDoc('keyup', { key: 'Enter' }), Space: (p) => { p.fireDoc('keyup', { key: ' ' }); p.fire('#rn-cancel', 'click'); } };
      // Return clicks when it goes down and at every repeat, the others when they are let go.
      const hold = (p, by, n) => { if (by === 'Return') for (let i = 0; i < n; i++) { p.fire('#rn-cancel', 'keydown', { key: 'Enter', repeat: true }); p.fire('#rn-cancel', 'click'); } };
      for (const by of ['mouse', 'Return', 'Space']) for (const ms of [100, 900]) {
        const g = held(); let skips = 0;
        const page = await withSetup({ api: { startCopy: async () => { await g.p; return with2(D()); }, skipDamageCheck: async () => { skips++; }, offloadFinish: async () => ANSWER() } }); one(page); await go(page, 100);
        const b = page.el('rn-cancel'), what = by + ', let go ' + ms + ' ms after the change: ';
        down[by](page); page.events.onCopyProgress({ phase: 'check', copiedFiles: 1, totalFiles: 2 });
        ok(b.textContent === 'Skip damage check' && !b.disabled, what + 'the button says Skip and does not look off');
        hold(page, by, 3); await page.settle(ms); hold(page, by, 3); up[by](page); await page.settle(10);
        ok(skips === 0 && page.el('rn-stop').hidden === true && !page.calledWith('cancelCopy').length && !b.disabled, what + 'nothing is skipped, nothing is asked');
        await page.settle(700); down[by](page); if (by === 'Return') page.fire('#rn-cancel', 'click'); up[by](page); await page.settle(5);
        ok(skips === 1 && b.disabled, what + 'the first press after it skips'); g.release(); await page.settle(50);
      }
    }
    // A call that main refuses: the button works again.
    { const g = held(), page = await withSetup({ api: { startCopy: async () => { await g.p; return with2(D()); }, skipDamageCheck: async () => { throw new Error('x'); }, offloadFinish: async () => ANSWER() } }); one(page); await go(page, 100);
      page.events.onCopyProgress({ phase: 'check', copiedFiles: 1, totalFiles: 2 }); await page.settle(700); page.fire('#rn-cancel', 'click'); await page.settle(5);
      ok(!page.el('rn-cancel').disabled, 'a Skip that did not arrive can be pressed again'); g.release(); await page.settle(50); }
    for (const multi of [false, true]) {
      const what = (multi ? 'several rolls' : 'one roll') + ', a damaged file: ', stays = '1 file is damaged; the card stays in.'; let n = 0; const asks = [], kinds = [];
      const page = await withSetup({ api: { offloadPrefsLoad: prefsAnswer({ ejectAfterVerified: true }), startCopy: async () => with2(D(n++ === 0 ? { damaged: [BAD] } : {})),
        offloadFinish: async (p) => { kinds.push(p.summary.kind); if (!multi) asks.push(p.eject); return ANSWER(multi ? {} : { ejectError: stays }); }, offloadFinishRun: async (p) => { asks.push(p.eject); return { ejectError: stays }; } } });
      if (!multi) one(page);
      await go(page, 500); const P = page.get('P');
      ok(page.el('dn-verdict').textContent === '1 file damaged' && page.el('scr-done').dataset.kind === 'damaged' && kinds[0] === 'damaged', what + 'the title, and the band of its own');
      if (multi) ok(page.el('dn-rolls').children[0].children[0].children[2].className === 'dr-state damaged', what + 'its row says so');
      ok(page.el('dn-lines').children[0].className === 'file' && list(page, 'dn-lines')[0] === (multi ? 'S003: ' : '') + 'T2.WAV: the end is missing', what + 'the line of the file');
      ok(asks.join() === 'true' && list(page, 'dn-after').includes(stays), what + 'main is asked for the eject and says why the card stays in');
      page.events.onCardInserted(CAM, true); await page.settle(100);
      ok(P.screen === 'done' && P.cards.length === 2 && !P.su.countdown && P.done.summary.namesDamage, what + 'the next card is only listed');
      page.fire('#dn-done', 'click'); ok(P.screen === 'setup' && P.su.card.path === CAM.path && P.cards.length === 2, what + 'after Done its setup opens, both cards are in the list'); await page.settle(100);
    }
    { const page = await withSetup({ api: { startCopy: async () => with2(D({ damaged: [BAD] })).map(r => Object.assign(r, { partial: true })), offloadFinish: async () => ANSWER() } }); one(page); await go(page);
      ok(list(page, 'dn-lines').some(t => /^PARTIAL/.test(t)) && page.el('scr-done').dataset.kind === 'damaged', 'dates left on the card as well: the damaged look wins, the PARTIAL line stays'); }
    { const page = await withSetup({ api: { startCopy: async () => with2({ damaged: 'odd', left: {} }), offloadFinish: async () => ANSWER() } }); one(page); await go(page);
      ok(page.el('dn-verdict').textContent === 'Verified', 'an odd answer of the check: the result is there, Verified'); }
  }

  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
