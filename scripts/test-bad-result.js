#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// A bad result is not missed: the panel opens by itself without taking the focus, a mark
// stays beside the menu bar icon, and "notified" is true only when macOS showed the
// notification. No Electron: the harness's stand-in records what main does with it. The
// second half is the page (scripts/lib/panel-page.js): which results it calls bad, and that
// a bad one stays on screen until Done or Resume when the next card comes in.
//
//   node scripts/test-bad-result.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./lib/harness');
const { SND, CAM, OK_RESULT, prefsAnswer, withSetup, held, ANSWER, STOPPED, stoppable, one, REFUSED, CARD_DAYS, PP, PROJECT, pickLast } = require('./lib/panel-card');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const later = (ms) => new Promise(r => setTimeout(r, ms));
const TIP = 'Offload: look at the last result before you format the card.';

// ── Main's side: the panel's window, the icon, the notification ─────────────
async function mainSide() {
  const { call, handlers, made, electron } = H.loadMain({ ready: true });
  await later(20);   // whenReady resolves on the next turn of the event loop
  const trayMod = require(path.join(H.ROOT, 'src', 'main', 'tray'));
  const F = require(path.join(H.ROOT, 'src', 'main', 'offload-finish'));
  const panel = made.windows.find(w => w.opts.width === 420 && w.opts.frame === false), tray = made.trays[0];
  const says = (bad, isNew) => call('popover-result', bad, isNew);
  const shown = () => panel.webContents.sent.filter(m => m.ch === 'popover-shown').map(m => m.payload.reason);
  // What happened to the panel and the focus while f ran.
  const during = async (f) => {
    const was = [made.focus, panel.focused || 0, panel.inactive || 0]; panel.webContents.sent.length = 0;
    await f();
    return { app: made.focus - was[0], win: (panel.focused || 0) - was[1], inactive: (panel.inactive || 0) - was[2], shown: shown().join() };
  };
  const is = (d, app, win, inactive, reasons) => d.app === app && d.win === win && d.inactive === inactive && d.shown === reasons;

  console.log('\nthe call from the page to main');
  {
    const sent = []; let api = null;
    const el = { ipcRenderer: { on() {}, invoke: async () => null, send: (...a) => sent.push(a) }, contextBridge: { exposeInMainWorld: (_, v) => { api = v; } } };
    vm.runInNewContext(fs.readFileSync(path.join(H.ROOT, 'src', 'main', 'preload.js'), 'utf8'), { require: () => el, process: { contextIsolated: true, platform: 'darwin' }, console });
    ok(typeof api.popoverResult === 'function', 'popoverResult is on the bridge');
    if (api.popoverResult) { api.popoverResult(true, false); api.popoverResult(false, true); api.popoverResult(1); }
    ok(JSON.stringify(sent) === JSON.stringify([['popover-result', true, false], ['popover-result', false, true], ['popover-result', true, false]]), 'it hands over (bad, isNew), true or false each');
    ok(typeof handlers['popover-result'] === 'function', 'main has a handler for popover-result');
    if (!handlers['popover-result']) handlers['popover-result'] = () => {};   // the rest says what else is missing
  }

  console.log('\na bad result and the panel');
  {
    call('popover-rendered'); panel.visible = false;
    let d = await during(() => says(true, true));
    ok(panel.visible && is(d, 0, 0, 1, 'result'), 'hidden: it opens, nothing takes the focus, the page is told why: ' + JSON.stringify(d));
    d = await during(() => says(true, true));
    ok(panel.visible && is(d, 0, 0, 0, ''), 'on screen already: it is not shown again');
    panel.visible = false;
    d = await during(() => says(true, false));
    ok(!panel.visible && is(d, 0, 0, 0, '') && tray.title === ' !', 'a result that is not new: the mark only');
    d = await during(() => says(false, true));
    ok(!panel.visible && is(d, 0, 0, 0, '') && tray.title === '', 'a good result: neither the panel nor the mark');
    await call('offload-prefs-save', { autoOpen: false });
    says(true, true); ok(panel.visible, '"open when a card is inserted" off: a bad result opens the panel all the same');
    await call('offload-prefs-save', { autoOpen: true });
    says(false, false); ok(panel.visible, 'the mark ends: the panel is left as it is');
    panel.visible = false;
    d = await during(() => call('popover-card'));
    ok(panel.visible && is(d, 1, 1, 0, 'card'), 'a card takes the focus as before');
    panel.visible = false;
    d = await during(() => tray.events.click[0]());
    ok(panel.visible && is(d, 1, 1, 0, 'click'), 'and so does a click on the icon');
    panel.visible = false;
  }

  console.log('\nthe mark beside the icon');
  {
    const at = (title, marked, l) => ok(tray.title === title && tray.toolTip === (marked ? TIP : 'Offload'), l + ': "' + tray.title + '", ' + tray.toolTip);
    at('', false, 'nothing to say');
    says(true, false); at(' !', true, 'the mark alone');
    trayMod.setStatusText(' 42%'); at(' 42% !', true, 'then a percentage');
    says(false, false); at(' 42%', false, 'the mark goes, the percentage stays');
    says(true, false); at(' 42% !', true, 'the mark comes to a percentage');
    trayMod.setStatusText(null); at(' !', true, 'the percentage goes, the mark stays');
    trayMod.setBusy(true); trayMod.setStatusText(' 7%'); trayMod.setBusy(false); at(' !', true, 'the end of a copy leaves it');
    call('popover-run', ['/Volumes/A']); trayMod.setStatusText(' 9%'); call('popover-run', []); at(' !', true, 'the end of an offload leaves it');
    says(false, false); at('', false, 'the page takes it back');
    says(true, false); call('popover-rendered'); at('', false, 'a page drawn again has no result');
    says('yes', 'yes'); at('', false, 'anything but true is not a bad result');
    ok(!panel.visible, 'and none of it opened the panel');
  }

  console.log('\nthe notification: true only when macOS showed it');
  {
    let n = 0;
    const run = () => call('offload-finish-run', { runId: 'bad-' + (++n), project: 'P', rolls: [{ roll: 'S001' }] });
    const roll = () => call('offload-finish', { roll: 'A001', project: 'P', results: [{ refused: true }], summary: { kind: 'failed', title: 'Failed' } });
    const kept = () => (F.notesKept ? F.notesKept() : -1), last = () => made.notes[made.notes.length - 1];
    made.noteSays = 'show';
    ok((await roll()).notified === true && (await run()).notified === true, 'shown: true, for one roll and for several');
    ok(kept() === 2, 'both objects are kept (' + kept() + ')');
    last().emit('close'); made.notes[made.notes.length - 2].emit('click');
    ok(kept() === 0, 'until they are closed or clicked');
    made.noteSays = 'failed';
    const a = await roll(), b = await run();
    ok(a.notified === false && b.notified === false && kept() === 0, 'refused by macOS: false for both, and nothing is kept');
    ok(!a.errors.concat(b.errors).some(e => /Notification/.test(e)), 'a refusal is no error of the offload');
    made.noteSays = '';
    const t = Date.now(), silent = await run(), took = Date.now() - t;
    ok(silent.notified === false && took >= 2900 && took < 6000, 'no answer: false after 3 s (' + took + ' ms)');
    last().emit('close');
    made.noteSays = 'show';
    for (let i = 0; i < 25; i++) await run();
    ok(kept() === 20, 'at most 20 are kept (' + kept() + ')');
    const Real = electron.Notification, count = made.notes.length;
    electron.Notification = class extends Real { static isSupported() { return false; } };
    ok((await run()).notified === false && made.notes.length === count, 'not supported: false, none is made');
    electron.Notification = class extends Real { show() { throw new Error('no centre'); } };
    const thrown = await run();
    ok(thrown.notified === false && thrown.errors.includes('Notification: no centre') && kept() === 20, 'one that throws is in the errors, and is not kept');
    electron.Notification = Real;
  }

  console.log('\nthe answers of a stand-in');
  {
    const rollOf = (notify) => F.finishRoll({ roll: 'A001', results: [{ refused: true }], summary: { kind: 'failed', title: 'Failed' } }, { notify });
    const runOf = (notify) => F.finishRun({ runId: 'stand-in', rolls: [{ roll: 'S001' }] }, { notify });
    for (const [name, finish] of [['one roll', rollOf], ['several rolls', runOf]]) {
      const got = [];
      for (const f of [() => undefined, () => true, () => false, async () => true, async () => false]) got.push((await finish(f)).notified);
      ok(got.join() === 'true,true,false,true,false', name + ': nothing and true count as shown, false does not, a promise is waited for (' + got.join() + ')');
      const r = await finish(async () => { throw new Error('refused'); });
      ok(r.notified === false && r.errors.includes('Notification: refused'), name + ': a promise that rejects is in the errors');
    }
  }
}

// ── The page's side: which result is bad, and what main is told ─────────────
const FAIL_R = () => OK_RESULT({ success: false, errors: 1, errorList: [{ file: 'x.WAV', error: 'gone' }] });
const DMG = (o) => [1, 2].map(() => OK_RESULT({ damage: Object.assign({ files: 2 }, o) }));
const BAD_FILE = { path: 'T2.WAV', what: 'end', card: 'same' };
const GOOD = () => [OK_RESULT(), OK_RESULT()], FAILED = () => [FAIL_R(), FAIL_R()], STOP = () => [STOPPED(), STOPPED()], NOT = () => [REFUSED(), REFUSED()];
const NOLIST_R = () => [OK_RESULT({ sidecarFailed: ['ASC MHL manifest'] }), OK_RESULT()];   // verified, the ASC MHL of Main is missing
// What main was told, one word each: "bad new", "bad", "good".
const told = (page) => page.calledWith('popoverResult').map(c => (c.args[0] ? 'bad' : 'good') + (c.args[1] ? ' new' : '')).join();
const title = (page) => page.el('dn-verdict').textContent;
const texts = (page) => ['dn-verdict', 'dn-lead'].map(id => page.el(id).textContent).concat(page.el('dn-lines').children.map(c => c.textContent)).join('|');
// The rolls answer in this order; the last answer stays.
const inOrder = (list) => { let n = 0; return async () => list[Math.min(n++, list.length - 1)](); };
const done = (page) => page.until(() => page.get('P').screen === 'done' && !page.get('awaitsMain')(page.get('P').done), 'the result');
// An offload to its end. o: { multi, copy: the answers, prefs, api }.
async function ended(o) {
  const page = await withSetup({ api: Object.assign({ offloadPrefsLoad: prefsAnswer(o.prefs), startCopy: inOrder(o.copy || [GOOD]), offloadFinish: async () => ANSWER(), offloadFinishRun: async () => ({}), resumeRefusal: async () => '' }, o.api || {}) });
  if (!o.multi) one(page);
  page.fire('#su-go', 'click');
  if (!o.open) await done(page);
  return page;
}
const pullAndPut = (page, next) => { page.events.onCardGone(SND.path); page.events.onCardInserted(next || CAM, true); };
const at = (page) => { const P = page.get('P'); return P.screen + (P.screen === 'setup' ? ' ' + P.su.card.name : ''); };

async function pageSide() {
  console.log('\nthe page: which result is bad');
  const kinds = [
    ['verified', false, { copy: [GOOD] }], ['failed', true, { copy: [FAILED] }], ['no answer of the engine', true, { copy: [() => []] }],
    ['damaged', true, { copy: [() => DMG({ damaged: [BAD_FILE] })] }], ['damaged, found by an earlier offload', true, { copy: [() => DMG({ known: [Object.assign({ roll: 'A001' }, BAD_FILE)] })] }],
    ['stopped, not by the person', true, { copy: [STOP] }], ['refused', false, { copy: [NOT] }],
    ['verified, no checksum file', true, { copy: [NOLIST_R] }],
    ['copied by the level in Settings', true, { copy: [GOOD], prefs: { verifyLevel: 'size' } }],
  ];
  for (const multi of [false, true]) for (const [name, bad, o] of kinds) {
    const page = await ended(Object.assign({ multi }, o)), want = bad ? 'bad new' : '';
    const was = told(page); page.fire('#dn-done', 'click');
    ok(was === want && told(page) === (bad ? 'bad new,good' : ''), (multi ? 'several rolls, ' : 'one roll, ') + name + ' (' + title(page) + '): "' + was + '", and after Done "' + told(page) + '"');
    ok(at(page) === 'idle' && !page.get('P').done, '  Done leads to the list');
  }
  {
    const page = await ended({ copy: [() => GOOD().map(r => Object.assign(r, { partial: true }))] });
    ok(/PARTIAL/.test(texts(page)) && told(page) === '', 'verified with dates left on the card: not bad');
  }
  for (const [name, list, bad] of [['one of them failed', [GOOD, FAILED, GOOD], true], ['one of them refused', [GOOD, NOT, GOOD], true], ['one of them damaged', [GOOD, () => DMG({ damaged: [BAD_FILE] }), GOOD], true]]) {
    const page = await ended({ multi: true, copy: list }); ok(told(page) === (bad ? 'bad new' : ''), 'several rolls, ' + name + ': "' + told(page) + '"');
  }

  console.log('\nseveral rolls: only the end is a result');
  {
    const gate = held(); let n = 0;
    const page = await ended({ multi: true, open: true, api: { startCopy: async () => { if (++n === 3) await gate.p; return n === 1 ? FAILED() : GOOD(); } } });
    await page.until(() => n === 3, 'the third roll');
    ok(at(page) === 'running' && told(page) === '', 'the first roll failed, the third is copied: nothing is said yet');
    gate.release(); await done(page); ok(told(page) === 'bad new', 'at the end once: ' + told(page));
  }

  console.log('\nmain\'s answer: a verified that it does not confirm');
  {
    const gate = held(), page = await ended({ open: true, api: { offloadFinish: async () => { await gate.p; return ANSWER({ verified: false }); } } });
    await page.until(() => at(page) === 'done', 'the result');
    ok(title(page) === 'Verified' && told(page) === '', 'before it: nothing');
    gate.release(); await done(page); ok(title(page) === 'Copied, not verified' && told(page) === 'bad new', 'after it: bad, and new');
    pullAndPut(page); ok(at(page) === 'done', 'and it stays when the next card comes in');
  }
  {
    const page = await ended({ multi: true, api: { offloadFinish: async (p) => ANSWER({ verified: p.roll !== 'S004' }) } });
    ok(told(page) === 'bad new', 'one roll of several'); pullAndPut(page); ok(at(page) === 'done', 'that stays too');
  }
  {
    const gate = held(), page = await ended({ open: true, copy: [FAILED], api: { offloadFinish: async () => { await gate.p; return ANSWER({ verified: false }); } } });
    await page.until(() => at(page) === 'done', 'the result');
    ok(told(page) === 'bad new', 'a failed roll is said with its first drawing, its reports still being written');
    page.fire('#dn-done', 'click'); gate.release(); await page.settle(50);
    ok(told(page) === 'bad new,good' && at(page) === 'idle', 'Done before main has answered: the late answer sets no mark');
  }
  for (const how of ['Done', 'a new card']) {
    const gate = held(), page = await ended({ open: true, api: { offloadFinish: async () => { await gate.p; return ANSWER({ verified: false }); } } });
    await page.until(() => at(page) === 'done', 'the result');
    if (how === 'Done') page.fire('#dn-done', 'click'); else page.events.onCardInserted(CAM, true);
    gate.release(); await page.settle(50);
    ok(told(page) === '' && at(page) === (how === 'Done' ? 'idle' : 'setup CAM'), 'a verified result gone by ' + how + ', then main does not confirm it: no mark');
  }

  console.log('\nStop');
  for (const multi of [false, true]) {
    const st = stoppable(), page = await ended({ multi, open: true, api: { startCopy: st.copy, cancelCopy: st.cancelCopy, offloadFinish: async () => ANSWER({ verified: false }) } });
    await page.settle(50); page.fire('#rn-stop-yes', 'click'); await done(page);
    ok(title(page) === 'Stopped' && told(page) === '', (multi ? 'several rolls' : 'one roll') + ', pressed by the person: not bad');
  }
  for (const [name, first, bad] of [['failed', FAILED, true], ['verified', GOOD, false], ['verified, no checksum file', NOLIST_R, true], ['damaged', () => DMG({ damaged: [BAD_FILE] }), true]]) {
    const st = stoppable(); let n = 0;
    const page = await ended({ multi: true, open: true, api: { startCopy: async () => (++n === 1 ? first() : st.copy()), cancelCopy: st.cancelCopy } });
    await page.until(() => n === 2, 'the second roll'); page.fire('#rn-stop-yes', 'click'); await done(page);
    ok(title(page) === 'Stopped' && told(page) === (bad ? 'bad new' : ''), 'in the second roll, the first one ' + name + ': "' + told(page) + '"');
  }
  for (const [name, first, bad] of [['verified, no checksum file', NOLIST_R, true], ['verified', GOOD, false]]) {
    // The roll that was stopped offers no Resume: nothing else holds the result.
    const CUT = () => STOP().map(r => Object.assign(r, { resumable: false })), gate = held(); let n = 0;
    const page = await ended({ multi: true, open: true, api: { startCopy: async () => { if (++n === 1) return first(); await gate.p; return CUT(); }, cancelCopy: async () => gate.release() } });
    await page.until(() => n === 2, 'the second roll'); page.fire('#rn-stop-yes', 'click'); await done(page);
    const held0 = page.get('holdsResume')(page.get('P').done); pullAndPut(page); await page.settle(20);
    ok(!held0 && at(page) === (bad ? 'done' : 'setup CAM') && told(page) === (bad ? 'bad new' : ''), 'no Resume, the first roll ' + name + ', the next card comes in: ' + (bad ? 'the result and its mark stay' : 'its setup') + ' ("' + told(page) + '")');
    if (bad) { page.fire('#dn-done', 'click'); ok(at(page) === 'setup CAM' && told(page) === 'bad new,good', '  after Done the setup of that card'); } await page.settle(50);
  }

  console.log('\nan end that is no Stop: another card, a step that fails');
  for (const stop of [false, true]) {
    let n = 0, page = null;
    const cardDays = async () => { if (!n) return CARD_DAYS; if (stop) page.fire('#rn-stop-yes', 'click'); return Object.assign({}, CARD_DAYS, { print: 'print-B' }); };
    page = await withSetup({ api: { startCopy: async () => { n++; return GOOD(); }, cardDays, offloadFinish: async () => ANSWER(), offloadFinishRun: async () => ({}) } });
    page.fire('#su-go', 'click'); await done(page);
    ok(n === 1 && /not the card/.test(texts(page)) && told(page) === 'bad new', 'another card after the first roll' + (stop ? ', Stop pressed as well' : '') + ': bad');
  }
  for (const multi of [false, true]) {
    let page = null, broken = false;
    page = await withSetup({ api: { startCopy: async () => { broken = true; return GOOD(); }, offloadFinish: async () => ANSWER(), offloadFinishRun: async () => ({}) } });
    if (!multi) one(page);
    // The first look at the result fails, once.
    const name = multi ? 'summarizeRun' : 'summarize', real = page.ctx[name], err = page.ctx.console;
    page.ctx.console = Object.assign({}, console, { error() {} });
    page.ctx[name] = (...a) => { if (broken) { broken = false; throw new Error('odd'); } return real(...a); };
    page.fire('#su-go', 'click'); await page.until(() => at(page) === 'done', 'the result'); await page.settle(20); page.ctx.console = err;
    ok(title(page) === 'Reports missing' && told(page) === 'bad new', (multi ? 'several rolls' : 'one roll') + ', a fault in the panel: "' + title(page) + '", bad once');
    pullAndPut(page); ok(at(page) === 'done', 'it stays when the next card comes in');
  }
  for (const stop of [false, true]) {
    // The result is there, and drawing it fails once: the finish step has failed.
    const st = stoppable(), page = await withSetup({ api: { startCopy: async () => (stop ? st.copy() : GOOD()), cancelCopy: st.cancelCopy, offloadFinish: async () => ANSWER() } });
    one(page); const real = page.ctx.renderDone, err = page.ctx.console; let broken = true;
    page.ctx.console = Object.assign({}, console, { error() {} });
    page.ctx.renderDone = () => { if (broken) { broken = false; throw new Error('odd'); } real(); };
    page.fire('#su-go', 'click'); await page.settle(50); if (stop) page.fire('#rn-stop-yes', 'click');
    await page.until(() => at(page) === 'done' && !broken, 'the result'); await page.settle(20); page.ctx.console = err;
    ok(told(page) === 'bad new' && /reports of S003 are missing/i.test(page.el('dn-after').children.map(c => c.textContent).join()), 'a finish step that failed' + (stop ? ' after a Stop of the person' : '') + ': "' + title(page) + '", bad once');
  }

  console.log('\nthe copy step ends with an error: no refusal');
  const THREW = 'The copy ended with an error. Do not format this card.', EIO = "Error invoking remote method 'start-copy': Error: EIO: i/o error, write", boom = () => { throw new Error(EIO); };
  for (const multi of [false, true]) {
    const what = multi ? 'several rolls: ' : 'one roll: ', line = (multi ? 'S003: ' : '') + 'EIO: i/o error, write';
    const page = await ended({ multi, copy: [boom, GOOD] }), all = texts(page);
    ok(title(page) === 'Failed' && page.el('dn-lead').textContent === THREW && all.split('|').includes(line) && !/Nothing was written|untouched|Not started/.test(all) && told(page) === 'bad new', what + all);
    if (multi) ok(page.calledWith('startCopy').length === 3 && page.get('P').done.summary.rows.map(r => r.state).join() === 'Failed,Verified,Verified', '  the rolls after it are copied, as after any that failed');
    ok(page.calledWith('offloadFinish')[0].args[0].summary.kind === 'failed', '  main is told that it failed');
    pullAndPut(page); ok(at(page) === 'done', '  it stays when the next card comes in');
    const busy = await ended({ multi, copy: [() => { throw new Error("Error invoking remote method 'start-copy': Error: another ingest is already running"); }] });
    ok(title(busy) === 'Not started' && told(busy) === '' && /Nothing was written/.test(texts(busy)) && !busy.calledWith('offloadFinish').length, '  another ingest runs: a refusal, as before');
    const again = await ended({ multi, copy: [STOP, boom, GOOD] }); again.fire('#dn-resume', 'click'); await again.until(() => title(again) === 'Failed', 'the Resume');
    ok(told(again) === 'bad new,good,bad new' && again.el('dn-lead').textContent === THREW, '  a Resume that ends so is a new bad result');
    let end; const p = new Promise((_, no) => { end = no; });
    const st = await ended({ multi, open: true, api: { startCopy: () => p, cancelCopy: async () => end(new Error(EIO)) } });
    await st.settle(50); st.fire('#rn-stop-yes', 'click'); await done(st);
    ok(told(st) === 'bad new' && texts(st).split('|').includes(line) && /Do not format this card\./.test(texts(st)), '  after a Stop of the person too: ' + texts(st));
  }

  console.log('\nResume');
  for (const multi of [false, true]) {
    const what = multi ? 'several rolls: ' : 'one roll: ';
    const page = await ended({ multi, copy: [STOP, GOOD] });
    page.fire('#dn-resume', 'click'); await page.until(() => title(page) === 'Verified', 'the Resume');
    ok(told(page) === 'bad new,good', what + 'the mark ends with it, and a verified end sets none: ' + told(page));
    const again = await ended({ multi, copy: [STOP, FAILED] });
    again.fire('#dn-resume', 'click'); await again.until(() => title(again) === 'Failed', 'the Resume');
    ok(told(again) === 'bad new,good,bad new', what + 'one that fails is a new result: ' + told(again));
    for (const [name, copy, days] of [['refused by the engine', [STOP, NOT], null], ['not the same card', [STOP], 'print-B']]) for (const byHand of [false, true]) {
      const st = stoppable(), rest = inOrder(copy.slice(1).concat(GOOD)); let n = 0;
      const p = await ended({ multi, open: true, api: { startCopy: async () => (++n > 1 ? rest() : byHand ? st.copy() : STOP()), cancelCopy: st.cancelCopy, offloadFinish: async () => ANSWER({ verified: false }),
        cardDays: async () => (n && days ? Object.assign({}, CARD_DAYS, { print: days }) : CARD_DAYS) } });
      await p.until(() => n === 1, 'the copy'); if (byHand) p.fire('#rn-stop-yes', 'click');
      await done(p); p.fire('#dn-resume', 'click'); await p.settle(20); await done(p);
      ok(title(p) === 'Stopped' && told(p) === (byHand ? '' : 'bad new,good,bad'), what + name + ', stopped ' + (byHand ? 'by the person: still not bad' : 'by something else: the mark is back, nothing is new') + ' ("' + told(p) + '")');
    }
  }
}

// ── A bad result stays until Done or Resume ────────────────────
async function heldSide() {
  console.log('\na new card on each kind of result');
  const stays = [['failed', { copy: [FAILED] }], ['verified, no checksum file', { copy: [NOLIST_R] }], ['copied by the level, a list missing', { copy: [NOLIST_R], prefs: { verifyLevel: 'size' } }], ['damaged', { copy: [() => DMG({ damaged: [BAD_FILE] })] }], ['stopped, with a Resume', { copy: [STOP] }], ['stopped, without a Resume', { copy: [() => STOP().map(r => Object.assign(r, { resumable: false }))] }]];
  for (const multi of [false, true]) for (const [name, o] of stays) {
    const page = await ended(Object.assign({ multi }, o)), was = texts(page), said = told(page), what = (multi ? 'several rolls, ' : 'one roll, ') + name + ': ';
    page.events.onCardGone(SND.path); const asked = page.calledWith('popoverCard').length;
    page.events.onCardInserted(CAM, true); await page.settle(20);
    ok(at(page) === 'done' && texts(page).startsWith(was.split('|').slice(0, 2).join('|')) && page.get('P').cards.map(c => c.name).join() === 'CAM' && page.calledWith('popoverCard').length === asked + 1 && told(page) === said, what + 'it stays with its words, the card is in the list (which is not on screen, so no row can be pressed), the panel is asked for, nothing is said twice');
    page.fire('#dn-done', 'click'); ok(at(page) === 'setup CAM' && !page.get('P').done && told(page) === said + ',good', '  after Done the setup of that card'); await page.settle(100);
  }
  for (const multi of [false, true]) for (const [name, o] of [['verified', {}], ['refused', { copy: [NOT] }], ['copied by the level in Settings', { prefs: { verifyLevel: 'size' } }]]) {
    const page = await ended(Object.assign({ multi }, o)); pullAndPut(page);
    ok(at(page) === 'setup CAM' && told(page) === (/copied/.test(name) ? 'bad new,good' : ''), (multi ? 'several rolls, ' : 'one roll, ') + name + ': gives way to the card, as before, and its mark goes with it ("' + told(page) + '")'); await page.settle(50);
  }

  console.log('\nthe cards that wait');
  const NEXT = Object.assign({}, CAM, { name: 'NEXT', label: 'NEXT', path: '/Volumes/NEXT' });
  {
    const page = await ended({ copy: [FAILED] }); pullAndPut(page); page.events.onCardGone(CAM.path); page.fire('#dn-done', 'click');
    ok(at(page) === 'idle', 'pulled before Done: the list');
  }
  for (const pulled of [false, true]) {
    const page = await ended({ copy: [FAILED] }); pullAndPut(page); page.events.onCardInserted(NEXT, true); if (pulled) page.events.onCardGone(CAM.path);
    page.fire('#dn-done', 'click');
    ok(at(page) === 'setup ' + (pulled ? 'NEXT' : 'CAM') && page.get('P').cards.length === (pulled ? 1 : 2), 'two' + (pulled ? ', the first one pulled: the second one\'s setup' : ': the first one\'s setup, the other one in the list')); await page.settle(50);
    page.fire('#su-close', 'click'); ok(at(page) === 'idle' && !page.get('P').waiting.length, '  after Close none waits any more');
  }
  {
    const page = await ended({ copy: [FAILED] }); pullAndPut(page); page.events.onCardGone(CAM.path); page.events.onCardInserted(NEXT, true); page.events.onCardInserted(CAM, true); page.fire('#dn-done', 'click');
    ok(at(page) === 'setup NEXT', 'one pulled and put back waits behind the one that came meanwhile'); await page.settle(50);
  }
  {
    const page = await ended({ copy: [FAILED] }); pullAndPut(page, SND); ok(at(page) === 'done' && title(page) === 'Failed', 'the same card put back: the result stays');
    page.fire('#dn-done', 'click'); ok(at(page) === 'setup SND', 'its setup after Done'); await page.settle(50);
  }
  for (const multi of [false, true]) {
    const page = await ended({ multi, copy: [STOP, GOOD] }); page.events.onCardGone(SND.path); page.events.onCardInserted(SND, true); page.events.onCardInserted(CAM, true);
    page.fire('#dn-resume', 'click'); await page.until(() => title(page) === 'Verified', 'the Resume'); await done(page);
    page.fire('#dn-done', 'click'); ok(at(page) === 'setup CAM', (multi ? 'several rolls' : 'one roll') + ': a Resume keeps the card that waits, not its own one that was put back for it'); await page.settle(50);
  }
  {
    const page = await ended({ copy: [FAILED] }); pullAndPut(page); page.events.onIngestBusy(true); page.fire('#dn-done', 'click');
    ok(at(page) === 'idle', 'the full window copies when Done is pressed: the list, as for a card that comes in then');
  }

  console.log('\nauto-start');
  for (const autoStart of [false, true]) {
    // Today's media of a camera this project knows: what the countdown asks for.
    let day = '';
    const days = () => ({ days: [{ day, files: 2, bytes: 200, mediaFiles: 2, side: { files: 0, bytes: 0 } }], nonMedia: { files: 0, bytes: 0 }, shared: { files: 0, bytes: 0 }, total: { files: 2, bytes: 200 }, latestDay: day, oldestDay: day, print: 'print-N' });
    const page = await ended({ copy: [FAILED], prefs: { autoStart }, api: { cardDays: async (p) => (p === CAM.path ? days() : CARD_DAYS),
      projectState: async () => ({ exists: true, path: '/Volumes/RAID/Projects/NIGHT_MARKET', backupPath: '/Volumes/BACKUP/Projects/NIGHT_MARKET', days: {}, byLetter: { S: 2, B: 1 }, cameras: { 'Sony FX3': 'B' } }) } });
    day = page.get('today')(); pullAndPut(page); await page.settle(100);
    ok(at(page) === 'done' && !page.calledWith('startCopy')[1], 'auto-start ' + (autoStart ? 'on' : 'off') + ': nothing counts down behind the result');
    page.fire('#dn-done', 'click'); await page.until(() => page.get('P').su.loaded, 'the setup'); await page.settle(20);
    ok(at(page) === 'setup CAM' && page.get('P').su.countdown > 0 === autoStart, '  after Done: ' + (autoStart ? 'the countdown, as for a card just in' : 'the setup, no countdown'));
    page.fire('#su-close', 'click');
  }

  for (const [name, own] of [['the stopped card itself, out and in again', true], ['another card', false]]) {
    // The same, after a Stop: only a card that is not the one of the result counts down.
    const st = stoppable(), camera = own ? CAM : SND, page = await PP.load({ api: { offloadPrefsLoad: prefsAnswer({ autoStart: true }), projectsList: async () => [{ name: 'NIGHT_MARKET' }],
      projectState: async () => Object.assign({}, PROJECT, { days: {}, byLetter: { B: 1 }, cameras: { 'Sony FX3': 'B' } }), projectCardCheck: async () => ({ perDay: {}, skipKeysByDay: {}, totalIngested: 0 }), cardFacts: async () => ({ files: 2, bytes: 200 }),
      cardDays: async () => { const day = page.get('today')(); return Object.assign({}, CARD_DAYS, { days: [Object.assign({}, CARD_DAYS.days[0], { day })], latestDay: day, oldestDay: day }); },
      checkPaths: async (l) => l.map(() => ({ ok: true })), diskFree: async () => ({ free: 1e15 }), startCopy: st.copy, cancelCopy: st.cancelCopy, offloadFinish: async () => ANSWER({ verified: false }) } });
    const P = page.get('P'); page.events.onCardInserted(camera, true); await page.settle(250); await pickLast(page); await page.settle(250);
    page.fire('#su-go', 'click'); await page.until(() => at(page) === 'running', 'the copy'); await page.settle(20); page.fire('#rn-stop-yes', 'click'); await done(page);
    page.events.onCardGone(camera.path); page.events.onCardInserted(CAM, true); await page.settle(50);
    ok(at(page) === 'done' && title(page) === 'Stopped', 'stopped, then ' + name + ': the result stays');
    page.fire('#dn-done', 'click'); await page.until(() => P.su && P.su.loaded, 'the setup'); await page.settle(50); const n = P.su.countdown;
    ok(at(page) === 'setup CAM' && n > 0 === !own, '  after Done its setup, ' + (own ? 'no countdown' : 'with the countdown') + ' (' + n + ')');
    if (own) { await page.settle(13000); ok(at(page) === 'setup CAM' && page.calledWith('startCopy').length === 1, '  and 13 s later nothing was copied a second time'); }
    else page.fire('#su-close', 'click');
  }

  console.log('\nSettings open over the result');
  for (const shown of [true, false]) {
    const page = await ended({ copy: [FAILED] }); page.fire('#btn-settings', 'click'); page.events.onCardGone(SND.path); page.events.onCardInserted(CAM, shown); await page.settle(20);
    ok(at(page) === 'settings' && told(page) === 'bad new', 'a card, the panel ' + (shown ? 'on screen' : 'hidden') + ': Settings stay, nothing is said again');
    page.fire('#btn-back', 'click'); ok(at(page) === 'done' && title(page) === 'Failed', '  Back: the result');
    page.fire('#dn-done', 'click'); ok(at(page) === 'setup CAM', '  and after Done the setup'); await page.settle(50);
  }
  for (const reason of ['result', 'click']) {
    const gate = held(), page = await ended({ open: true, api: { offloadFinish: async () => { await gate.p; return ANSWER({ verified: false }); } } });
    await page.until(() => at(page) === 'done', 'the result'); page.fire('#btn-settings', 'click'); gate.release(); await page.until(() => told(page), 'the word to main');
    ok(told(page) === 'bad new' && at(page) === 'settings', 'main does not confirm it meanwhile: bad, and new');
    page.events.onPopoverShown({ reason }); await page.settle(20);
    ok(at(page) === (reason === 'result' ? 'done' : 'settings'), '  the panel opened ' + (reason === 'result' ? 'for it shows the result, not Settings' : 'by a click stays on Settings'));
  }
}

(async () => {
  await mainSide();
  await pageSide();
  await heldSide();
  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
