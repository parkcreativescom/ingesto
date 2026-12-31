#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// A card with damaged files that comes back to its project: every offload of it ends
// "1 file damaged", whether the date of that file is copied, dropped or not ticked, and
// also when another roll holds the same bytes without an entry, or only the setup knows it:
// on the other choice for the main drive, or under the name a roll had then. And what the
// quit question says in the last roll of an offload whose first one did not end well. The
// real page (lib/panel-page.js) over the real main, engine and finish step, on real folders.
// Before that: which settings write an MD5, also after a restart.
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
  return { title: page.el('dn-verdict').textContent, lead: page.el('dn-lead').textContent, lines: page.el('dn-lines').children.map(c => c.textContent), after: page.el('dn-after').children.map(c => c.textContent), eject: end.ejectError, note: note.length === 1 ? note[0].title + ' / ' + note[0].body : 'notifications: ' + note.length,
    results, kind: dn.summary.kind, partial: results.map(r => !!r.partial), known: Object.values(dn.run.outcome).map(R => R[0].damage.known.length), own: Object.values(dn.run.outcome).map(R => (R[0].damage.damaged || []).length),
    reports: Object.values(dn.run.finishes).map(f => f.reports || {}), rolls: dn.run.rolls.map(r => r.roll) };
}
const again = async (card, kind, days, onlyNew, api) => { const page = await insert(card, kind, api); if (days) choose(page, days, onlyNew); return copyIt(page); };
const LEAD = 'Do not format this card. 1 file offloaded earlier is damaged and may still be recovered from it.', STAYS = '1 file is damaged; the card stays in.';
// With the sentence about the new roll, on both drives and read back.
const leadOf = (r, copies, how) => LEAD + ' ' + (r.rolls.length > 1 ? 'New rolls: ' : r.rolls[0] + ': ') + (copies || '2 copies') + (r.rolls.length > 1 ? ' of each' : '') + (how || ' verified.');
const lastLine = () => { const LH = require('../src/main/local-history'); return LH.readEntries(userData).map(e => e.rec).slice(-1)[0]; };

// Files with an MD5 in the manifest of each copy, and the CSV's column.
const md5In = (r) => r.results.map(x => { const d = path.join(x.destPath, 'ascmhl'), xml = fs.readFileSync(path.join(d, fs.readdirSync(d).filter(f => f.endsWith('.mhl')).sort().pop()), 'utf8'); return (xml.match(/<md5 /g) || []).length + ' of ' + (xml.match(/<xxh64 /g) || []).length; })
  .concat(fs.readFileSync(r.reports.at(-1).rollCsv, 'utf8').split('\n')[0].split(',').includes('MD5') ? 'column' : 'no column').join(', ');
const prefsFile = path.join(userData, 'offload-prefs.json');

(async () => {
  // This script again, as the app after a restart: the settings file and a card.
  if (process.argv[2]) {
    fs.copyFileSync(process.argv[2], prefsFile);
    const page = await insert(process.argv[3], 'camera'); page.fire('#btn-settings', 'click'); const on = page.el('st-md5').checked; page.fire('#btn-back', 'click'); await later(50);
    const r = await copyIt(page); await until(() => MC.running() === 0, 'the last process');
    console.log('restarted: ' + on + ', ' + r.title + ', ' + md5In(r)); H.cleanup(); process.exit(0);
  }

  console.log('\nAlso write MD5: off until it is switched on');
  {
    const card = H.fresh('MD5_CARD'); put(card, IMG(1), jpg(1), D1); put(card, IMG(2), jpg(2), D1);
    const NONE = '0 of 2, 0 of 2, no column', BOTH = '2 of 2, 2 of 2, column', held = () => JSON.parse(fs.readFileSync(prefsFile, 'utf8'));
    const is = (r, want, what) => ok(r.title === 'Verified' && md5In(r) === want, what + ': ' + r.title + ', ' + md5In(r));
    if (fs.existsSync(prefsFile)) throw new Error('not a fresh profile');
    await call('offload-prefs-save', { projectsRoot: rootM, backupRoot: rootB });
    await project('MD5_FRESH'); is(await again(card, 'camera'), NONE, 'a fresh profile');
    for (const was of [true, false]) {
      await project('MD5_OLD_' + was); const o = held(); delete o.writeMd5; o.alsoMd5 = was; fs.writeFileSync(prefsFile, JSON.stringify(o));
      is(await again(card, 'camera'), NONE, 'alsoMd5: ' + was + ' from the released version');
      await call('offload-prefs-save', { operator: 'bp' }); ok(!('alsoMd5' in held()) && held().writeMd5 === false, 'after a save the old key is gone');
    }
    await project('MD5_ON'); const page = await insert(card, 'camera');
    page.fire('#btn-settings', 'click'); page.fire('#st-md5', 'change', { checked: true }); await until(() => held().writeMd5 === true, 'the setting'); page.fire('#btn-back', 'click'); await later(50);
    is(await copyIt(page), BOTH, 'switched on in Settings');
    await project('MD5_RESTART'); const kid = cp.spawnSync(process.execPath, [__filename, prefsFile, card], { encoding: 'utf8' });
    ok(kid.status === 0 && kid.stdout.includes('restarted: true, Verified, ' + BOTH), 'main and page loaded anew: ' + (kid.stdout.trim().split('\n').pop() || kid.stderr.slice(-300)));
  }

  // The rest with an MD5: one test below compares by it.
  await call('offload-prefs-save', { projectsRoot: rootM, backupRoot: rootB, projectsRoot2: '', rolloverHour: 4, verifyLevel: 'verify', ejectAfterVerified: true, writeMd5: true });

  for (const kind of ['camera', 'sound']) {
    const snd = kind === 'sound', first = snd ? 'S001' : 'A001', F = snd ? TAKE : IMG, make = snd ? wav : jpg;
    console.log('\na ' + kind + ' card with a damaged file comes back with a new date');
    const card = (snd ? sound : camera)('RET_' + kind.toUpperCase()), name = await project('RETURN_' + kind.toUpperCase());
    const one = await again(card, kind);
    ok(one.title === '1 file damaged' && one.own.join() === '1' && drives(name).every(d => entries(d).length === 1), first + ': one file damaged, kept on both drives');
    put(card, F(3), make(3), D2);
    const is = (r, what) => {
      ok(r.results.every(x => x.success && !x.errors) && r.title === '1 file damaged' && r.kind === 'damaged' && r.lead === leadOf(r), what + ': ' + r.title + '. ' + r.lead);
      ok(r.lines.some(l => l.includes(path.basename(F(2)) + ': the end is missing (offloaded as ' + first + ')')), 'the file and its roll are named: ' + r.lines[0]);
      ok(r.partial.length > 0 && r.partial.every(Boolean) && r.lines.some(l => /PARTIAL/.test(l)) && / PARTIAL\.$/.test(r.note), 'the PARTIAL line and the word in the notification stay: ' + r.note);
      ok(r.note.includes(': 1 file damaged / ' + leadOf(r) + ' ') && r.eject === STAYS, 'the notification says it, and with the eject on: ' + r.eject);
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
      ok(r.known.join() === '1' && r.title === '1 file damaged' && r.lead === leadOf(r), 'every date ticked, only what is new: counted once');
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

  console.log('\nanother roll holds the same damaged file without an entry');
  const CASES = {
    'a roll of the app before the check, then one that finds it': [{ damageCheck: false, writeMd5: false }, {}],
    'found, then a roll with the check switched off': [{}, { damageCheck: false }],
    'found, then a roll whose check was skipped': [{}, { skip: true }],
  };
  let n = 0;
  for (const [what, two] of Object.entries(CASES)) {
    const card = camera('RET_HASH' + (++n)), name = await project('HASHES_' + n), rolls = [];
    for (const o of two) {
      await call('offload-prefs-save', { damageCheck: o.damageCheck !== false, writeMd5: o.writeMd5 !== false });
      if (o.skip) { MC.limits.show = 5; onFork = (k) => { k.kill('SIGSTOP'); const t = setInterval(async () => { if (await call('skip-damage-check')) clearInterval(t); }, 5); }; }
      rolls.push(await again(card, 'camera', [D1], false)); onFork = null; MC.limits.show = 1000;
    }
    await call('offload-prefs-save', { damageCheck: true, writeMd5: true });
    const has = (d) => entries(d).map(x => x.roll).join();
    const want = rolls[two[0].damageCheck === false ? 1 : 0].rolls[0];
    ok(rolls.every(r => r.results.every(x => x.success)) && drives(name).every(d => has(d) === want), what + ': only ' + want + ' has an entry');
    put(card, IMG(3), jpg(3), D1);
    const page = await insert(card, 'camera'), k = P(page).su.check; choose(page, [D1], true);
    ok(k.perDay[D1].damaged === 1 && k.knownDamaged.length === 1, 'the line under the date counts it');
    const r = await copyIt(page);
    ok(r.title === '1 file damaged' && r.lead === leadOf(r) && r.known.join() === '1' && r.eject === STAYS && r.lines.some(l => l.includes('(offloaded as ' + want + ')')), 'only what is new: ' + r.title + ', the card stays in');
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

  console.log('\nwhat the setup says about the card, the result says too');
  {
    const PR = require('../src/main/projects'), MD = require('../src/main/main-drive'), CD = require('../src/main/card-days');
    const set = (o) => call('offload-prefs-save', o), D4 = '2026-12-23';
    // The second day: a new file, and only its date is ticked.
    const day2 = async (card, kind, api, before) => { put(card, kind === 'sound' ? TAKE(3) : IMG(3), kind === 'sound' ? wav(3) : jpg(3), D2); const page = await insert(card, kind, api); choose(page, [D2], false); if (before) await before(page); return copyIt(page); };
    const named = (r, what, roll) => ok(r.results.every(x => x.success) && r.title === '1 file damaged' && r.known.at(-1) === 1 && r.known.reduce((a, b) => a + b, 0) === 1 && r.lines.filter(l => l.includes('(offloaded as ' + (roll || 'A001') + ')')).length === 1
      && r.partial.every(Boolean) && r.lines.some(l => /PARTIAL/.test(l)) && r.eject === STAYS, what + ': ' + r.title + ', known ' + r.known + ', ' + r.eject);
    const notNamed = (r, what) => ok(r.results.every(x => x.success) && r.title === 'Verified' && r.known.every(n => n === 0), 'not named, ' + what + ': ' + r.title + ', known ' + r.known);
    const first = async (id, kind) => { const card = (kind === 'sound' ? sound : camera)('UN_' + id), name = await project('UNION_' + id), r = await again(card, kind || 'camera', [D1], false); if (r.own.join() !== '1') throw new Error('day 1 found nothing'); return { card, name }; };
    // Of one project: the cards of this test hold the same pictures.
    const says = async (card, name) => (await call('card-days', card, 4)).damagedBefore.filter(x => x.project === name).map(x => [x.project, x.roll, x.n].join());
    const renameDay = (name, to) => drives(name).forEach(d => { const at = fs.readdirSync(d).find(x => /_Day/.test(x)); fs.renameSync(path.join(d, at), path.join(d, to)); });
    const forget = (dir) => fs.writeFileSync(path.join(dir, '.offload.json'), '{}');
    const swap = (o, k, f) => { const was = o[k]; o[k] = f(was); return () => { o[k] = was; }; };

    // Two choices for the main drive: a volume, and a folder on this Mac. No backup.
    const VOL = fs.realpathSync.native(H.fresh('UN_VOLUMES')), RAID = path.join(VOL, 'RAID'), off = path.join(VOL, 'off'), one = path.join(RAID, 'FOOTAGE'), two = H.fresh('UN_MAC');
    const volumes = MD.disk.volumes; MD.disk.volumes = VOL;
    const plain = swap(fs.promises, 'lstat', was => async (p, ...a) => { const st = await was(p, ...a); if (p === RAID) st.dev = -1; return st; });   // a mounted volume has a device of its own
    fs.mkdirSync(one, { recursive: true }); const drive = { mainDrive: () => call('main-drive-now') };
    for (const [id, folder] of [['CHOICE', false], ['CHOICE_FOLDER', true]]) {
      const card = camera('UN_' + id), name = 'UNION_' + id; fs.mkdirSync(path.join(two, name));
      await set({ projectsRoot: one, projectsRoot2: two, backupRoot: '', lastProject: name });
      fs.renameSync(RAID, off);
      const r1 = await again(card, 'camera', [D1], false, drive); fs.renameSync(off, RAID);
      ok(r1.own.join() === '1' && entries(path.join(two, name)).length === 1 && !fs.existsSync(path.join(one, name)), 'day 1 went to the second choice, one file damaged');
      if (folder) fs.mkdirSync(path.join(one, name));
      const r = await day2(card, 'camera', drive);
      const on = (d) => fs.existsSync(path.join(d, name)) && fs.readdirSync(path.join(d, name)).some(x => x.startsWith('20261221_'));
      ok(on(one) && !on(two), 'day 2 went to the first');
      named(r, 'two choices, ' + (folder ? 'the project has a folder on the first' : 'no folder on the first yet'));
    }
    {
      // The second choice gives no answer: main reads nothing there, and what was found on it stays.
      const card = path.join(H.TMP, 'UN_CHOICE'), page = await insert(card, 'camera', drive); choose(page, [D2], false);
      const speaks = swap(fs.promises, 'stat', was => (p, ...a) => (p === two ? new Promise(() => {}) : was(p, ...a)));
      await call('projects-list'); const touched = [], backs = ['statSync', 'readdirSync', 'readFileSync', 'openSync', 'lstatSync', 'existsSync'].map(k => swap(fs, k, was => function (p) { if (String(p).startsWith(two)) touched.push(k + ' ' + p); return was.apply(this, arguments); }));
      const l = await says(card, 'UNION_CHOICE'); backs.forEach(f => f());
      ok(!l.length && !touched.length, 'a second choice that does not answer: not read, and not touched in a way that holds the app ' + touched.slice(0, 2));
      speaks();
      const r = await copyIt(page); named(r, 'and its file is still said');
    }
    plain(); MD.disk.volumes = volumes; await set({ projectsRoot: rootM, projectsRoot2: '', backupRoot: rootB });

    { const { card, name } = await first('DAY'); renameDay(name, '20261219_Day07'); named(await day2(card, 'camera'), 'the day folder renamed on both drives'); }
    { const { card, name } = await first('ROLL'); drives(name).forEach(d => { const at = path.join(d, '20261219_Day01', 'Camera_Media', 'A_CAM'); fs.renameSync(path.join(at, 'A001'), path.join(at, 'A007')); }); named(await day2(card, 'camera'), 'the roll folder renamed on both drives'); }
    { await set({ verifyLevel: 'size' }); const { card } = await first('SIZE'); await set({ verifyLevel: 'verify' }); named(await day2(card, 'camera'), 'day 1 at "Size check only"'); }
    // The full window's copy of the card, in the same project.
    const full = async (card, name, algo) => {
      const r = await call('start-copy', { sources: [{ name: 'CARD', path: card, shootDate: '20261219', dayNo: 1, camLetter: 'F', rollNo: 1 }], destinations: drives(name).map((d, i) => ({ path: d, name: name + i })),
        options: { mode: 'pro', proAlgo: algo, ascMhl: true, writeChecksum: true, writeSentinel: false, cksumList: false, copyEmpty: true, folderTemplate: '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}' } });
      const got = require('../src/main/offload-report').manifestHashes(path.join(drives(name)[0], '20261219_Day01/Camera_Media/F_CAM/F001'));
      return r.every(x => x.success && !x.errors) && got.size > 0 && [...got.values()].every(x => x.algo === algo && !x.md5);
    };
    for (const algo of ['md5', 'xxh128']) {
      const { card, name } = await first(algo.toUpperCase()); ok(await full(card, name, algo), 'a second roll from the full window with ' + algo + ' only');
      const k = await call('project-card-check', name, card, 4); eq([k.totalIngested, k.knownDamaged.length, (k.cleared || []).length], [2, 0, 0], 'the check of the project neither names nor clears the file');
      named(await day2(card, 'camera'), 'as ' + algo);
    }
    {
      const { card, name } = await first('ONCE'); await set({ damageCheck: true }); await again(card, 'camera', [D1], false);
      const list = CD.cardFileList(card, 4), found = await PR.damagedOnCard([{ name, paths: drives(name) }], list, card), f = list.find(x => x.rel === IMG(2));
      eq(drives(name).map(d => entries(d).map(x => x.roll).join()), ['A001,A002', 'A001,A002'], 'two rolls and both drives have an entry');
      eq(found.lines, [{ project: name, roll: 'A001', n: 1 }, { project: name, roll: 'A002', n: 1 }], 'a line for each roll');
      eq(found.files, [{ project: name, rel: f.rel, size: f.size, mtimeSec: f.mtimeSec, day: D1, kind: 'JPG', what: 'end', roll: 'A001', dayFolder: '20261219_Day01' }], 'and the file once, as the card\'s list has it');
      const r = await call('card-days', card, 4); eq([r.damagedBefore.filter(x => x.project === name), Object.keys(r).filter(k => /files/i.test(k))], [found.lines, []], 'the page gets the lines and not the files');
      const k = await call('project-card-check', name, card, 4); ok(k.knownDamaged.length === 1, 'the project names the same file');
      named(await day2(card, 'camera'), 'in both lists, said once');
    }
    {
      const { card, name } = await first('THREE', 'sound'); renameDay(name, '20261219_Day07');
      put(card, TAKE(3), wav(3), D2); put(card, TAKE(4), wav(4), D3); put(card, TAKE(5), wav(5), D4);
      const r = await again(card, 'sound', [D2, D3, D4], false);
      eq(r.known, [0, 0, 1], 'a sound card with three rolls: the last one says it'); named(r, 'three rolls', 'S001');
    }

    // Nothing the setup did not say of this card and this project.
    const away = (dir, f) => async (...a) => { fs.renameSync(dir, dir + '-away'); try { return await f(...a); } finally { fs.renameSync(dir + '-away', dir); } };
    const ask = (...a) => call('card-days', ...a);
    {
      const { card, name } = await first('OTHER_CARD'); renameDay(name, '20261219_Day07'); ok((await says(card, name)).join() === name + ',A001,1', 'the card is known');
      fs.rmSync(path.join(card, 'DCIM'), { recursive: true }); put(card, IMG(1), jpg(31), D1); put(card, IMG(2), jpg(32), D1);
      notNamed(await day2(card, 'camera', { cardDays: away(rootB, ask) }), 'a formatted card with the same names at the same place, with the backup away while it is asked');
    }
    {
      const { card, name } = await first('TX', 'sound'), tx = H.fresh('UN_TX2'); put(tx, TAKE(1), wav(1), D1); put(tx, TAKE(2), cut(wav(2)), D1);
      const a = fs.readFileSync(path.join(card, TAKE(2))), b = fs.readFileSync(path.join(tx, TAKE(2)));
      ok(a.length === b.length && !a.equals(b) && (await says(card, name)).join() === name + ',S001,1', 'a second transmitter: name, size and date of the damaged file, other bytes');
      notNamed(await day2(tx, 'sound'), 'the second transmitter');
    }
    {
      const { card, name } = await first('HERE'); await project('UNION_ELSEWHERE'); ok((await says(card, name)).join() === name + ',A001,1', 'the setup says it of the project it is in');
      notNamed(await day2(card, 'camera'), 'the same card into another project');
    }
    {
      const { card, name } = await first('THROWN'); ok((await says(card, name)).length === 1, 'the card is known');
      drives(name).forEach(d => fs.rmSync(d, { recursive: true })); await project(name);
      notNamed(await day2(card, 'camera'), 'the project thrown away and made new');
    }
    // Another reader gives the file whole, and a roll without a check has it: other bytes of the same kind.
    const reader = async (id, how) => {
      const card = H.fresh('UN_' + id), name = await project('UNION_' + id), whole = wav(9), bad = M.withBeginningOf(whole, 0, 4096);
      put(card, TAKE(1), wav(8), D1); put(card, TAKE(2), bad, D1); await again(card, 'sound', [D1], false); put(card, TAKE(2), whole, D1);
      if (whole.equals(bad)) throw new Error('the damage changed nothing');
      await how(card, name);
      const k = await call('project-card-check', name, card, 4);
      ok((await says(card, name)).join() === name + ',S001,1' && k.knownDamaged.length === 0 && (k.cleared || []).map(x => x.rel).join() === TAKE(2), id + ': the setup names it, the check clears it');
      return { card, name };
    };
    const unchecked = async (card) => { await set({ damageCheck: false }); await again(card, 'sound', [D1], false); await set({ damageCheck: true }); };
    { const { card } = await reader('WHOLE', unchecked); notNamed(await day2(card, 'sound'), 'a later roll holds the file whole'); }
    { const { card } = await reader('WHOLE_MD5', (c, n) => full(c, n, 'md5')); notNamed(await day2(card, 'sound'), 'the same from the full window, told by the MD5 both have'); }

    console.log('\nwhat is kept of the card: replaced, added to, and by which answer');
    const known = async (id) => { const x = await first(id); renameDay(x.name, '20261219_Day07'); ok((await says(x.card, x.name)).length === 1, id + ': known, and only to the setup'); return x; };
    // The new file is on the card before the first question: the print stays the same.
    const keptBy = async (id, change, api) => { const x = await first(id); renameDay(x.name, '20261219_Day07'); put(x.card, IMG(3), jpg(3), D2); if ((await says(x.card, x.name)).length !== 1) throw new Error('not known'); change(x.name); return day2(x.card, 'camera', api); };
    notNamed(await keptBy('ENDED', (n) => drives(n).forEach(forget)), 'the entry has ended and every folder was read');
    named(await keptBy('BACKUP_AWAY', (n) => forget(drives(n)[0]), { cardDays: away(rootB, ask) }), 'the backup that knows it is away while the setup asks');
    named(await keptBy('LEFT_BEHIND', (n) => forget(drives(n)[0]), { cardDays: away(rootB, async (...a) => {
      const at = MD.disk.volumes, mac = fs.statSync('/').dev, was = swap(fs.promises, 'lstat', f => async (p, ...b) => { const st = await f(p, ...b); if (p === rootB) st.dev = mac; return st; });
      fs.mkdirSync(rootB); MD.disk.volumes = H.TMP;
      try { return await ask(...a); } finally { MD.disk.volumes = at; was(); fs.rmdirSync(rootB); }
    }) }), 'only an empty folder is left where the backup was mounted');
    {
      // The drive is there before the reading and goes during it.
      const r = await keptBy('LEAVES', () => {}, { cardDays: async (...a) => {
        const back = swap(PR, 'damagedOnCard', was => async (...b) => { fs.renameSync(rootB, rootB + '-away'); fs.renameSync(rootM, rootM + '-away'); try { return await was(...b); } finally { fs.renameSync(rootM + '-away', rootM); } });
        try { return await ask(...a); } finally { back(); fs.renameSync(rootB + '-away', rootB); }
      } });
      named(r, 'the drives go while main reads');
    }
    named(await keptBy('NO_ANSWER', () => {}, { cardDays: async (...a) => { const back = swap(PR, 'damagedOnCard', () => async () => { throw new Error('EIO'); }); try { return await ask(...a); } finally { back(); } } }), 'the reading fails, on the same card');
    {
      // The card cannot be listed for a moment, or the question itself fails.
      const listed = async (card) => { const back = swap(fs, 'readdirSync', was => function (p) { if (p === card) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return was.apply(this, arguments); }); try { return await call('card-days', card, 4); } finally { back(); } };
      const a = await known('NOT_LISTED'); named(await day2(a.card, 'camera', null, async () => { ok((await listed(a.card)).print === '', 'the card cannot be listed: no print'); }), 'what was found before stays');
      const b = await known('THROWS'); named(await day2(b.card, 'camera', null, async () => { ok(await call('card-days', b.card, { valueOf() { throw new Error('EIO'); } }).catch(e => e.message) === 'EIO', 'the question itself fails'); }), 'it stays then too');
      const c = await known('FORMATTED'); await listed(c.card);
      fs.rmSync(path.join(c.card, 'DCIM'), { recursive: true }); put(c.card, IMG(1), jpg(33), D1); put(c.card, IMG(2), jpg(34), D1);
      notNamed(await day2(c.card, 'camera', { cardDays: away(rootB, ask) }), 'a card formatted after it could not be listed');
    }
    {
      // The damaged file got worse: the card gives an error for it.
      const { card, name } = await first('WORSE'), bad = path.join(card, IMG(2));
      const gives = (code) => swap(fs.promises, 'open', was => function (p) { return p === bad ? Promise.reject(Object.assign(new Error(code), { code })) : was.apply(this, arguments); });
      for (const code of ['ENOENT', 'ENXIO', 'ENODEV']) { const back = gives(code), l = await says(card, name); back(); ok(!l.length, code + ': the card is gone, nothing is said'); }
      const back = gives('EIO'); eq(await says(card, name), [name + ',A001,1'], 'EIO: the setup still names the file');
      renameDay(name, '20261219_Day07'); const r = await day2(card, 'camera'); back(); named(r, 'and the result, with the day folder renamed');
    }
    {
      const { card } = await known('LATE'); let release, held = new Promise(r => { release = r; });
      put(card, IMG(3), jpg(3), D2);
      for (const [what, end] of [['with nothing', () => ({ lines: [], files: [] })], ['with an error', () => { throw new Error('EIO'); }]]) {
        const back = swap(PR, 'damagedOnCard', () => async () => { await held; return end(); });
        const old = call('card-days', card, 4); await later(60); back();   // it waits in there
        const page = await insert(card, 'camera'); choose(page, [D2], false);
        release(); const l = await old; held = new Promise(r => { release = r; });
        ok(!l.damagedBefore.length, 'an older question ends late, ' + what); named(await copyIt(page), 'the newer answer counts');
      }
    }
    {
      const { card, name } = await reader('LATE_CHECK', unchecked); let release; const held = new Promise(r => { release = r; });
      const back = swap(PR, 'cardVsProject', () => async () => { await held; throw new Error('EIO'); });
      const old = call('project-card-check', name, card, 4).catch(e => e.message); await later(20); back();
      notNamed(await day2(card, 'sound', null, async () => { release(); ok(await old === 'EIO', 'an older check of the project ends late with an error'); }), 'what the newer check cleared');
    }
  }

  console.log('\na known damaged file is copied again, and the check has no answer for it');
  {
    const swap = (o, k, f) => { const was = o[k]; o[k] = f; return () => { o[k] = was; }; };
    const first = async (id, kind) => { const card = (kind === 'sound' ? sound : camera)('AG_' + id), name = await project('AGAIN_' + id), r = await again(card, kind || 'camera', [D1], false); if (r.own.join() !== '1') throw new Error('day 1 found nothing'); return { card, name, was: drives(name).map(entries) }; };
    const named = (r, x, what, known) => {
      ok(r.results.every(y => y.success) && r.title === '1 file damaged' && r.lead === leadOf(r) && r.known.join() === (known || '1') && r.own.every(n => n === 0) && r.eject === STAYS
        && r.lines.filter(l => /\(offloaded as [AS]001\)/.test(l)).length === 1, what + ': ' + r.title + ', known ' + r.known + ', ' + r.eject);
      eq(drives(x.name).map(entries), x.was, 'and the entries on both drives are as before');
    };
    // The check stands still until Skip is taken, or its process dies on the damaged file.
    const skip = (k) => { k.kill('SIGSTOP'); const t = setInterval(async () => { if (await call('skip-damage-check')) clearInterval(t); }, 5); };
    const dies = (rel) => (k) => { const send = k.send; k.send = function (m) { if (!m.file.endsWith(rel)) return send.apply(k, arguments); k.kill('SIGKILL'); return true; }; };
    const down = () => { throw new Error('the check broke'); };
    const HOW = {
      SKIPPED: ['skipped', () => { MC.limits.show = 5; onFork = skip; return () => { MC.limits.show = 1000; onFork = null; }; }, (d) => d.skipped && d.left > 0],
      DIED: ['its process died on that file', () => { onFork = dies(IMG(2)); return () => { onFork = null; }; }, (d) => !Object.keys(d.noend).length && d.whole.JPG === 1 && d.left === 1 && !d.failed],
      BROKE: ['the check itself broke', () => swap(MC, 'answer', async () => down()), (d) => d.failed && d.left === 2],
      BROKE_TWICE: ['and its answer for that too', () => { const a = swap(MC, 'answer', async () => down()), b = swap(MC, 'broken', down); return () => { a(); b(); }; }, (d) => d.failed && d.files === 0],
    };
    for (const [id, [what, start, really]] of Object.entries(HOW)) {
      const x = await first(id), end = start(); let r;
      try { r = await again(x.card, 'camera', [D1], false); } finally { end(); }
      ok(really(r.results[0].damage), what); named(r, x, what);
      if (id !== 'DIED') continue;
      const T = 'The damage check did not finish: 1 of 2 files was not checked.', html = fs.readFileSync(r.reports[0].rollHtml, 'utf8');
      ok(r.lines.concat(r.after).includes(T) && html.includes(T) && !/where it ends/.test(r.lines.concat(r.after, html).join()), 'panel and report: ' + T);
    }
    {
      // The roll is thrown away and its name used again: nothing found the file whole.
      const x = await first('SAME_NAME'); drives(x.name).forEach(d => fs.rmSync(path.join(d, '20261219_Day01'), { recursive: true }));
      onFork = dies(IMG(2)); const r = await again(x.card, 'camera', [D1], false); onFork = null;
      eq(r.rolls, ['A001'], 'A001 once more, its folders were removed'); named(r, x, 'and the process dies on that file');
    }
    {
      const x = await first('OFF'); await call('offload-prefs-save', { damageCheck: false });
      const r = await again(x.card, 'camera', [D1], false); await call('offload-prefs-save', { damageCheck: true });
      ok(r.results[0].damage.off === true, 'switched off in Settings'); named(r, x, 'switched off');
    }
    {
      // The roll that copies it says it, and the last one not again; the other way round too.
      const x = await first('ROLLS', 'sound'); put(x.card, TAKE(3), wav(3), D2);
      onFork = dies(TAKE(2)); const r = await again(x.card, 'sound', [D1, D2], false); onFork = null;
      eq(r.rolls, ['S002', 'S003'], 'two rolls'); named(r, x, 'the first of two copies it, and its process dies', '1,0');
      const y = await first('ROLLS_LAST', 'sound'); put(y.card, TAKE(3), wav(3), '2026-12-18');
      const down = swap(MC, 'answer', async () => { throw new Error('x'); }), b = swap(MC, 'broken', () => { throw new Error('x'); });
      const s = await again(y.card, 'sound', ['2026-12-18', D1], false); down(); b(); named(s, y, 'the last of two copies it, and the check breaks', '0,1');
    }
    {
      // Whole by another reader: the beginning is there again, and the sample is the same.
      const card = H.fresh('AG_WHOLE'), name = await project('AGAIN_WHOLE'), whole = wav(9), bad = M.withBeginningOf(whole, 0, 4096); if (whole.equals(bad)) throw new Error('the damage changed nothing');
      put(card, TAKE(1), wav(8), D1); put(card, TAKE(2), bad, D1); const one = await again(card, 'sound', [D1], false); put(card, TAKE(2), whole, D1);
      ok(one.own.join() === '1' && (await call('card-days', card, 4)).damagedBefore.some(l => l.project === name), 'a take without its beginning, now whole; the setup still names it');
      const r = await again(card, 'sound', [D1], false);
      ok(r.title === 'Verified' && r.known.join() === '0' && r.own.join() === '0' && drives(name).every(d => entries(d).length === 0), 'the check finds it whole: not named, and the entry has ended on both drives');
    }
    {
      const x = await first('FOUND'), r = await again(x.card, 'camera', [D1], false);
      ok(r.title === '1 file damaged' && r.own.join() === '1' && r.known.join() === '0' && r.eject === STAYS && drives(x.name).every(d => entries(d).length === 2), 'found damaged again: a file of that roll, and no known one');
    }
    {
      // By path, size and date: another file under the name of a known one is another file.
      const card = camera('AG_OTHER'), rel = IMG(2), st = fs.statSync(path.join(card, rel)), sec = Math.floor(st.mtimeMs / 1000), k = { path: rel, size: st.size, mtimeSec: sec, kind: 'JPG', what: 'end', roll: 'A001', dayFolder: '20261219_Day01' };
      const res = [{ destPath: card, _copiedForSentinel: [{ p: rel, s: st.size, m: sec }] }], n = (o) => MC.broken(res, [], [Object.assign({}, k, o)]).known.length;
      eq([n({}), n({ size: st.size + 1 }), n({ mtimeSec: sec + 60 }), n({ path: IMG(3) })], [1, 0, 0, 0], 'matched by path, size and date');
    }
  }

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

  console.log('\nonly known damaged files: what is said about the copies of the new roll');
  {
    const report = require('../src/main/offload-report'), set = (o) => call('offload-prefs-save', o);
    // days: new dates, a file on each. change: what is done to the engine's results of roll i.
    const back = async (id, days, change, api) => {
      const kind = days.length > 1 ? 'sound' : 'camera', card = (kind === 'sound' ? sound : camera)('NR_' + id); await project('NEWROLL_' + id);
      const one = await again(card, kind, [D1], false); if (one.own.join() !== '1') throw new Error('day 1 found nothing');
      days.forEach((d, i) => put(card, (kind === 'sound' ? TAKE : IMG)(3 + i), kind === 'sound' ? wav(3 + i) : jpg(3 + i), d));
      let i = 0; const startCopy = async (o) => { const R = await call('start-copy', o); if (change) change(R, i++); return R; };
      return again(card, kind, days, false, Object.assign({ startCopy }, api));
    };
    const same = (r, want, what) => ok(r.kind === 'damaged' && r.title === '1 file damaged' && r.own.every(n => n === 0) && r.lead === want && r.note.includes(': 1 file damaged / ' + want + ' NEWROLL_'), what + ': ' + r.lead + ' | ' + r.note);
    const MADE = ' made, not verified.', empty = (R) => R.forEach(x => { x.totalFiles = 0; x.copiedFiles = 0; x.skippedFiles = 1; });
    let r = await back('ONE', [D2]); same(r, LEAD + ' A002: 2 copies verified.', 'one roll');
    r = await back('SPLIT', [D2, D3]); same(r, LEAD + ' New rolls: 2 copies of each verified.', 'two rolls');
    r = await back('LIST', [D2], (R) => { R[0].sidecarFailed = ['ASC MHL manifest']; });
    same(r, leadOf(r), 'a checksum file that is missing: the copies were read back'); ok(r.lines.some(l => /could not be written on Main/.test(l)) && / could not be written on Main\./.test(r.note), 'and what is missing is said too');
    r = await back('NOTHING', [D2], empty); same(r, LEAD, 'every file was passed over: nothing about copies');
    r = await back('NOTHING_IN_ONE', [D2, D3], (R, i) => { if (i === 0) empty(R); }); same(r, LEAD, 'the same in one roll of two');
    r = await back('FAILED', [D2], (R) => { R[1].success = false; R[1].errors = 1; });
    ok(r.kind === 'failed' && r.lead === 'Do not format this card.' && !/verified/i.test(r.lead + r.note), 'a copy that failed: ' + r.lead + ' | ' + r.note);
    const no = { offloadFinish: async (p) => Object.assign(await call('offload-finish', p), { verified: false }) };
    r = await back('MAIN_NO', [D2], null, no); ok(r.lead === leadOf(r, '', MADE), 'main says not verified: ' + r.lead);
    r = await back('MAIN_NO_SPLIT', [D2, D3], null, no); ok(r.lead === leadOf(r, '', MADE), 'of several rolls: ' + r.lead);
    for (const level of ['size', 'fast']) {
      await set({ verifyLevel: level });
      r = await back(level.toUpperCase(), [D2]); same(r, LEAD + ' B001: 2 copies made, not verified.', level);
      r = await back(level.toUpperCase() + '_SPLIT', [D2, D3]); same(r, LEAD + ' New rolls: 2 copies of each made, not verified.', level + ', two rolls');
    }
    await set({ verifyLevel: 'verify', backupRoot: '' });
    r = await back('SINGLE', [D2]); same(r, LEAD + ' A002: 1 copy verified.', 'one drive');
    r = await back('SINGLE_SPLIT', [D2, D3]); same(r, LEAD + ' New rolls: 1 copy of each verified.', 'one drive, two rolls');
    await set({ backupRoot: rootB });
    const page = await PP.load({ api: {} }), bad = [];
    for (const roll of ['S002', '']) for (const n of [0, 1, 2, 3]) for (const v of [true, false]) for (const k of [1, 2]) for (const own of roll ? [0, 1] : [0]) {
      const a = page.get('damagedLead')(own, k, n, v, !roll, page.get('newRollLine')(roll, n, v)), b = report.damagedLead({ own: Array(own), known: Array(k) }, n, v, report.newRollLine(roll, n, v));
      if (own ? !b.endsWith(a.slice(a.indexOf(' it.') + 4)) || /S002/.test(a + b) : a !== b) bad.push(a + ' | ' + b);
    }
    eq(bad, [], 'panel and notification: the same words in every case; with damaged files of its own nothing is added');
  }

  await until(() => MC.running() === 0, 'the last process');
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  H.cleanup();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); H.cleanup(); process.exit(1); });
