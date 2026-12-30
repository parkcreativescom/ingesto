#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// A card with damaged files that comes back to its project: every offload of it ends
// "1 file damaged", whether the date of that file is copied, dropped or not ticked, and
// also when another roll holds the same bytes without an entry. And what the quit question
// says in the last roll of an offload whose first one did not end well. The real page
// (lib/panel-page.js) over the real main, engine and finish step, on real folders.
//
//   node scripts/test-damage-return.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const H = require('./lib/harness');
const M = require('./lib/media');
const { makeWav } = require('./lib/wav');
const { PP, pickLast, dayClick } = require('./lib/panel-card');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l + (JSON.stringify(a) === JSON.stringify(b) ? '' : ': ' + JSON.stringify(a)));
const later = (ms) => new Promise(r => setTimeout(r, ms));
setInterval(() => {}, 1000);   // the deadlines of the app do not keep the test alive
process.exitCode = 1;          // a test that ends before its last line has failed

// Every process of the check, before main.js is loaded.
const realFork = cp.fork; let onFork = null;
cp.fork = (...a) => { const kid = realFork(...a); if (onFork) onFork(kid); return kid; };
const { call, made, userData } = H.loadMain({ version: 'test-return' });
const offload = require('../src/main/offload-main'), MC = require('../src/main/media-check');
const { fileSample } = require('../src/main/card-days'), { detectCamera } = require('../src/main/camera-detect');

const rootM = H.fresh('ret-projects'), rootB = H.fresh('ret-backup');
const drives = (name) => [path.join(rootM, name), path.join(rootB, name)];
const project = async (name) => { drives(name).forEach(d => fs.mkdirSync(d, { recursive: true })); await call('offload-prefs-save', { lastProject: name }); return name; };
const entries = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, '.offload.json'), 'utf8')).damaged || []; } catch (_) { return []; } };
const D1 = '2026-12-19', D2 = '2026-12-21', D3 = '2026-12-22', noon = (day) => new Date(day + 'T12:00:00');
const put = (card, rel, data, day) => M.writeCard(card, [{ name: rel, data, mtime: noon(day) }]);
const jpg = (seed) => M.makeJpg({ seed }), wav = (n) => makeWav({ dataBytes: 200000 + n, random: true, originator: 'Sound Dev: 702T S#1' });
const cut = (b) => { const c = M.cut(b, 0.6); if (c.equals(b)) throw new Error('the damage changed nothing'); return c; };
const IMG = (n) => 'DCIM/100_PANA/P' + n + '.JPG', TAKE = (n) => 'TAKES/T' + n + '.WAV';
// Two files of 19 Dec, the second one cut.
const camera = (name) => { const c = H.fresh(name); put(c, IMG(1), jpg(1), D1); put(c, IMG(2), cut(jpg(2)), D1); return c; };
const sound = (name) => { const c = H.fresh(name); put(c, TAKE(1), wav(1), D1); put(c, TAKE(2), cut(wav(2)), D1); return c; };

const API = { offloadPrefsLoad: 'offload-prefs-load', offloadPrefsSave: 'offload-prefs-save', projectsList: 'projects-list', projectState: 'project-state', projectCardCheck: 'project-card-check', projectEnsure: 'project-ensure',
  cardDays: 'card-days', checkRollCollision: 'check-roll-collision', startCopy: 'start-copy', cancelCopy: 'cancel-copy', skipDamageCheck: 'skip-damage-check', offloadFinish: 'offload-finish', offloadFinishRun: 'offload-finish-run', resumeRefusal: 'resume-refusal' };
const P = (page) => page.get('P');
const until = async (f, what) => { for (let i = 0; i < 1500 && !f(); i++) await later(10); if (!f()) throw new Error('waited in vain for ' + what); };
const over = (page) => until(() => { const d = P(page).screen === 'done' && P(page).done; return d && (d.multi ? d.runFinish : d.finish); }, 'the result');
// The card goes in, and its last project is picked.
async function insert(card, kind, api) {
  const own = { cardFacts: async () => ({ files: 3, bytes: 3000 }), checkPaths: async (l) => l.map(x => ({ ok: fs.existsSync(x.path) })), diskFree: async () => ({ free: 1e15 }) };
  for (const [k, ch] of Object.entries(API)) own[k] = async (...a) => call(ch, ...a);
  const page = await PP.load({ api: Object.assign(own, api) });
  page.finished = [];
  const name = path.basename(card), seen = detectCamera(card);
  page.events.onCardInserted({ name, label: name, path: card, isSystem: false, isNetwork: false, fsType: 'usb', totalSize: 64e9, camera: kind === 'sound' ? { brand: 'Sound Devices', model: '702T', audio: true } : seen || { brand: 'Panasonic', model: 'DC-S1M2' } });
  const read = () => P(page).su && P(page).su.loaded && !P(page).su.reading;
  await until(read, 'the setup'); await pickLast(page); await later(20); await until(read, 'the project');
  if (P(page).su.projectName !== P(page).prefs.lastProject) throw new Error('not the project of this test: ' + P(page).su.projectName);
  return page;
}
// The dates that are ticked, and "Copy only what is new", as the operator sets them.
function choose(page, days, onlyNew) {
  const su = () => P(page).su;
  for (const d of su().allDays.map(x => x.day || x)) if (su().ticked.includes(d) !== days.includes(d)) dayClick(page, d);
  if (!!su().onlyNew !== onlyNew) page.fire('#su-only-new', 'change', { checked: onlyNew });
  if (su().ticked.slice().sort().join() !== days.join()) throw new Error('ticked: ' + su().ticked);
}
async function copyIt(page) {
  const n = made.notifications.length;
  page.fire('#su-go', 'click'); await over(page);
  const dn = P(page).done, end = dn.multi ? dn.runFinish : dn.finish, note = made.notifications.slice(n);
  const results = Object.values(dn.run.outcome).flat();
  return { title: page.el('dn-verdict').textContent, lead: page.el('dn-lead').textContent, lines: page.el('dn-lines').children.map(c => c.textContent), eject: end.ejectError, note: note.length === 1 ? note[0].title + ' / ' + note[0].body : 'notifications: ' + note.length,
    results, kind: dn.summary.kind, partial: results.map(r => !!r.partial), known: Object.values(dn.run.outcome).map(R => R[0].damage.known.length), own: Object.values(dn.run.outcome).map(R => (R[0].damage.damaged || []).length),
    reports: Object.values(dn.run.finishes).map(f => f.reports || {}), rolls: dn.run.rolls.map(r => r.roll) };
}
const again = async (card, kind, days, onlyNew, api) => { const page = await insert(card, kind, api); if (days) choose(page, days, onlyNew); return copyIt(page); };
const LEAD = 'Do not format this card. 1 file offloaded earlier is damaged and may still be recovered from it.', STAYS = '1 file is damaged; the card stays in.';
const lastLine = () => { const LH = require('../src/main/local-history'); return LH.readEntries(userData).map(e => e.rec).slice(-1)[0]; };

(async () => {
  await call('offload-prefs-save', { projectsRoot: rootM, backupRoot: rootB, projectsRoot2: '', rolloverHour: 4, verifyLevel: 'verify', ejectAfterVerified: true });

  // ── Y12, Y11 ──────────────────────────────────────────────────────────────
  for (const kind of ['camera', 'sound']) {
    const snd = kind === 'sound', first = snd ? 'S001' : 'A001', F = snd ? TAKE : IMG, make = snd ? wav : jpg;
    console.log('\na ' + kind + ' card with a damaged file comes back with a new date');
    const card = (snd ? sound : camera)('RET_' + kind.toUpperCase()), name = await project('RETURN_' + kind.toUpperCase());
    const one = await again(card, kind);
    ok(one.title === '1 file damaged' && one.own.join() === '1' && drives(name).every(d => entries(d).length === 1), first + ': one file damaged, kept on both drives');
    put(card, F(3), make(3), D2);
    const is = (r, what) => {
      ok(r.results.every(x => x.success && !x.errors) && r.title === '1 file damaged' && r.kind === 'damaged' && r.lead === LEAD, what + ': ' + r.title + '. ' + r.lead);
      ok(r.lines.some(l => l.includes(path.basename(F(2)) + ': the end is missing (offloaded as ' + first + ')')), 'the file and its roll are named: ' + r.lines[0]);
      ok(r.partial.length > 0 && r.partial.every(Boolean) && r.lines.some(l => /PARTIAL/.test(l)) && / PARTIAL\.$/.test(r.note), 'the PARTIAL line and the word in the notification stay: ' + r.note);
      ok(r.note.includes(': 1 file damaged / ' + LEAD) && r.eject === STAYS, 'the notification says it, and with the eject on: ' + r.eject);
      const html = fs.readFileSync(r.reports.at(-1).rollHtml, 'utf8'), csv = fs.readFileSync(r.reports.at(-1).rollCsv, 'utf8');
      ok(/class="verdict warn">1 file damaged</.test(html) && html.includes('1 file offloaded earlier is damaged') && /PARTIAL/i.test(html), 'so does the roll report, PARTIAL too');
      ok(JSON.stringify(lastLine()).includes('"damaged":1'), 'and the history');
      return csv;
    };
    // The setup unticks the offloaded date by itself.
    const page = await insert(card, kind); eq(Array.from(P(page).su.ticked), [D2], 'the setup ticks the new date alone');
    is(await copyIt(page), 'offloaded as it is proposed');
    if (snd) {
      put(card, F(4), make(4), D3);
      const r = await again(card, kind, [D1, D3], true); eq(r.rolls, ['S003'], 'the old date ticked too, only what is new: its roll is dropped');
      is(r, 'both dates ticked');
      put(card, F(5), make(5), D1); put(card, F(6), make(6), '2026-12-23');
      const s = await again(card, kind, [D1, '2026-12-23'], true);
      ok(s.rolls.join() === 'S004,S005' && s.known.join() === '1,0' && s.title === '1 file damaged' && s.eject === STAYS, 'a new take on the old date: its own roll says it, the last one not again');
      const t = await again(card, kind, [D1, '2026-12-23'], false);
      ok(t.own.join() === '1,0' && t.known.join() === '0,0' && t.title === '1 file damaged', 'copied anew it is a damaged file of that roll, and no known one');
    } else {
      put(card, F(4), make(4), D3);
      const r = await again(card, kind, [D1, D2, D3], true);
      ok(r.known.join() === '1' && r.title === '1 file damaged' && r.lead === LEAD, 'every date ticked, only what is new: counted once');
      put(card, F(5), make(5), '2026-12-23'); await call('offload-prefs-save', { damageCheck: false });
      const o = await again(card, kind); await call('offload-prefs-save', { damageCheck: true });
      ok(o.known.join() === '1' && o.title === '1 file damaged' && o.eject === STAYS, 'the check switched off: said all the same');
      // Main alone has the roll: with the date ticked it is copied again, else it stays on the card.
      for (const d of fs.readdirSync(drives(name)[1])) if (!d.startsWith('.')) fs.rmSync(path.join(drives(name)[1], d), { recursive: true });
      const k = await call('project-card-check', name, card, 4);
      ok(k.totalOnSomeDrives > 0 && k.totalIngested === 0 && k.knownDamaged.length === 1 && k.knownDamaged[0].day === D1 && k.perDay[D1].damaged === 0, 'on one drive only: known, with its date, but not among the offloaded ones');
      put(card, F(6), make(6), '2026-12-24');
      const m = await again(card, kind, ['2026-12-24'], false); ok(m.known.join() === '1' && m.title === '1 file damaged', 'its date not ticked: said');
      const n = await again(card, kind, [D1], true); ok(n.known.join() === '0' && n.own.join() === '1', 'its date ticked: copied again, counted once');
      // The project was thrown away, and the card formatted.
      drives(name).forEach(d => fs.rmSync(d, { recursive: true })); fs.rmSync(path.join(card, 'DCIM'), { recursive: true });
      put(card, F(1), make(11), D1); put(card, F(2), make(12), D2); await project(name);
      drives(name).forEach(d => fs.rmSync(d, { recursive: true }));
      const page2 = await insert(card, kind); choose(page2, [D2], false);
      const z = await copyIt(page2); ok(z.known.join() === '0' && z.title === 'Verified', 'a project thrown away and another card at the same place: nothing is known (' + z.title + ')');
    }
  }

  // ── Y8 ────────────────────────────────────────────────────────────────────
  console.log('\nanother roll holds the same damaged file without an entry');
  const CASES = {
    'a roll of the app before the check, then one that finds it': [{ damageCheck: false, alsoMd5: false }, {}],
    'found, then a roll with the check switched off': [{}, { damageCheck: false }],
    'found, then a roll whose check was skipped': [{}, { skip: true }],
  };
  let n = 0;
  for (const [what, two] of Object.entries(CASES)) {
    const card = camera('RET_HASH' + (++n)), name = await project('HASHES_' + n), rolls = [];
    for (const o of two) {
      await call('offload-prefs-save', { damageCheck: o.damageCheck !== false, alsoMd5: o.alsoMd5 !== false });
      if (o.skip) { MC.limits.show = 5; onFork = (k) => { k.kill('SIGSTOP'); const t = setInterval(async () => { if (await call('skip-damage-check')) clearInterval(t); }, 5); }; }
      rolls.push(await again(card, 'camera', [D1], false)); onFork = null; MC.limits.show = 1000;
    }
    await call('offload-prefs-save', { damageCheck: true, alsoMd5: true });
    const has = (d) => entries(d).map(x => x.roll).join();
    const want = rolls[two[0].damageCheck === false ? 1 : 0].rolls[0];
    ok(rolls.every(r => r.results.every(x => x.success)) && drives(name).every(d => has(d) === want), what + ': only ' + want + ' has an entry');
    put(card, IMG(3), jpg(3), D1);
    const page = await insert(card, 'camera'), k = P(page).su.check; choose(page, [D1], true);
    ok(k.perDay[D1].damaged === 1 && k.knownDamaged.length === 1, 'the line under the date counts it');
    const r = await copyIt(page);
    ok(r.title === '1 file damaged' && r.lead === LEAD && r.known.join() === '1' && r.eject === STAYS && r.lines.some(l => l.includes('(offloaded as ' + want + ')')), 'only what is new: ' + r.title + ', the card stays in');
  }

  console.log('\nby the hash, not by the sample; and what is read for it');
  {
    // The beginning is lost: the sample of the whole file is the same.
    const card = H.fresh('RET_READER'), name = await project('READER'), whole = wav(9), bad = M.withBeginningOf(whole, 0, 4096), N = TAKE(2);
    put(card, TAKE(1), wav(8), D1); put(card, N, bad, D1);
    const a = await again(card, 'sound', [D1], false); const s = await fileSample(path.join(card, N));
    ok(a.own.join() === '1' && entries(drives(name)[0])[0].sample === s, 'a take without its beginning');
    put(card, N, whole, D1); ok(await fileSample(path.join(card, N)) === s && !whole.equals(bad), 'another reader gives it whole: other bytes, the same sample');
    await call('offload-prefs-save', { damageCheck: false }); await again(card, 'sound', [D1], false); await call('offload-prefs-save', { damageCheck: true });
    const k = await call('project-card-check', name, card, 4);
    ok(entries(drives(name)[0]).length === 1 && k.totalIngested === 2 && k.knownDamaged.length === 0 && k.perDay[D1].damaged === 0, 'offloaded again without a check: the project has it whole, and nothing is called damaged');

    const read = fs.readFileSync; let seen = [];
    fs.readFileSync = function (f) { if (/\.mhl$/.test(String(f))) seen.push(String(f)); return read.apply(this, arguments); };
    const reads = async (nm, cd) => { seen = []; const r = await call('project-card-check', nm, cd, 4); return [seen.length, new Set(seen).size, r.knownDamaged.length]; };
    try {
      const three = H.fresh('RET_THREE'), T = await project('THREE'); for (const i of [1, 2, 3]) put(three, IMG(i), cut(jpg(20 + i)), D1); put(three, IMG(4), jpg(24), D1);
      await again(three, 'camera', [D1], false); eq(await reads(T, three), [0, 0, 3], 'every roll has its entries: no hash is read');
      await call('offload-prefs-save', { damageCheck: false }); await again(three, 'camera', [D1], false);
      eq(await reads(T, three), [2, 2, 3], 'three files in two rolls: each manifest once, and the first drive is enough');
      drives(T).forEach(d => fs.writeFileSync(path.join(d, '.offload.json'), '{}')); eq(await reads(T, three), [0, 0, 0], 'nobody has an entry: none');
      await call('offload-prefs-save', { damageCheck: true });
    } finally { fs.readFileSync = read; }
  }

  // ── Y6 ────────────────────────────────────────────────────────────────────
  console.log('\nthe quit question in the last roll, after a first one that did not end well');
  {
    const REST = ' Quitting now ends the check, and the reports are not written.', open = fs.createReadStream;
    const two = (name) => { const c = H.fresh(name); put(c, TAKE(1), wav(1), D1); put(c, TAKE(2), wav(2), D1); put(c, TAKE(3), wav(3), D2); return c; };
    // Asked while the check of the last roll waits.
    const asking = (q) => { let roll = ''; onFork = (k) => { if (roll !== last) return; k.kill('SIGSTOP'); const t = setInterval(() => { const w = offload.quitText('message'); if (!w) return; clearInterval(t); q.push(offload.quitText('detail')); k.kill('SIGCONT'); }, 5); }; let last = '';
      return { startCopy: async (o) => { roll = o.options.offload.roll; last = o.options.offload.split.rolls.at(-1).roll; return call('start-copy', o); } }; };
    const run = async (name, trouble) => {
      const card = two(name), q = []; await project(name);
      const page = await insert(card, 'sound', asking(q)); choose(page, [D1, D2], false);
      let done = false; const target = path.join(card, TAKE(2));
      fs.createReadStream = function (f) { if (f === target && !done) { done = trouble(page) !== 'always'; if (!done) throw new Error('EIO'); } return open.apply(this, arguments); };
      try { page.fire('#su-go', 'click'); await over(page); } finally { fs.createReadStream = open; }
      return { page, q };
    };
    const states = (page) => P(page).done.summary.rows.map(r => r.roll + ' ' + r.state).join(', ');
    const f = await run('QUIT_FAILED', () => 'always');
    ok(/^S001 Failed.*, S002 Verified$/.test(states(f.page)), 'a file of the first roll cannot be read: ' + states(f.page));
    eq(f.q, ['The offload has errors. Do not format this card.' + REST], 'in the second one the question says so');
    const s = await run('QUIT_STOPPED', (page) => { page.fire('#rn-cancel', 'click'); page.fire('#rn-stop-yes', 'click'); });
    ok(/^S001 Stopped.*, S002 Not started$/.test(states(s.page)) && !s.page.el('dn-resume').hidden && !s.q.length, 'stopped in the first roll: ' + states(s.page));
    s.page.fire('#dn-resume', 'click'); await until(() => P(s.page).screen !== 'done', 'the Resume'); await over(s.page); onFork = null;
    ok(states(s.page) === 'S001 Verified, S002 Verified', 'resumed: ' + states(s.page));
    eq(s.q, ['The copies are verified.' + REST], 'and the question no longer speaks of errors');
  }

  // ── Y5 ────────────────────────────────────────────────────────────────────
  console.log('\na new damaged file in one roll, a known one in another');
  {
    const card = H.fresh('RET_NOTE'); await project('NOTE');
    put(card, TAKE(1), wav(1), D1); put(card, TAKE(2), wav(2), D2); put(card, TAKE(3), cut(wav(3)), D2);
    await again(card, 'sound', [D1, D2], false);
    put(card, TAKE(4), cut(wav(4)), D1); put(card, TAKE(5), wav(5), D2);
    const r = await again(card, 'sound', [D1, D2], true);
    ok(r.own.join() === '1,0' && r.known.join() === '0,1', 'S003 has one of its own, S004 passes over one');
    eq(r.note, 'S003 to S004: 2 files damaged / Do not format this card. Damaged files in S003, S004. NOTE.', 'the notification names both');
  }

  await until(() => MC.running() === 0, 'the last process');
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  H.cleanup();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); H.cleanup(); process.exit(1); });
