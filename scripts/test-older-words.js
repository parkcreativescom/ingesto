#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Words and counts for the entries of a card the engine refuses (B9): a name with a
// backslash or a line break, a name of the app's own files, a link off the card or to a
// folder, what is no ordinary file. Real start-copy and recopy-failed on made-up cards; the
// real end window (showSummary), the panel's own page, finishRoll and finishRun say it.
//   1  full window: title, lead, group "could not be read at all", a name that begins with "("
//   2  one sentence for the three reasons that lie in the name
//   3  a retry with a link in its way: the reason, not "could not be written"
//   4  CSV: a line per refused entry; report: a row per file, how many are not listed, entries
//   5  nothing copied, no roll folder: one sentence
//   6  several rolls: no "To try again" when refused entries are all that failed
//   7  a retry of another file: its result is a success, the window is not green, no EJECT
//   8  a sound card split by date: side files of a refused take go to its date only
//   9  the missing list is said of the right drive, and of a drive on which every file failed
//   10 the phone and the kiosk: "not copied" for refused entries, never "nothing on this card"
//   11 a retry whose file has gone from the card: red, the file named, not called empty
//
//   node scripts/test-older-words.js            WORDS=<file> also writes every word there
//
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const H = require('./lib/harness');
const SRC = require('./lib/source');
const { makeWav } = require('./lib/wav');
const PC = require('./lib/panel-card');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const eq = (a, b, l) => { const x = JSON.stringify(a), y = JSON.stringify(b); ok(x === y, l + (x === y ? '' : ': ' + x + ' and not ' + y)); };
process.exitCode = 1;          // a test that ends before its last line has failed
if (path.sep !== '/') { console.log('No such names and no pipes here: nothing to test.'); process.exit(0); }
const { call } = H.loadMain({ version: 'test-older' });
const F = require('../src/main/offload-finish'), report = require('../src/main/offload-report'), LH = require('../src/main/local-history');
setInterval(() => {}, 1000).unref();

const KEEP = 'Do not format this card.', HAND = KEEP + ' Copy the entries below by hand.', LEFT = KEEP + ' Copy the entries left on the card by hand.', READER = KEEP + ' Copy it again on another reader.';
const SLASH = 'not copied, because its name has a backslash (\\). Copy it by hand.', BREAK = 'not copied, because its name has a line break. Copy it by hand.', OWN = 'not copied, because this app uses that name for its own files. Copy it by hand.';
const LINK = 'not copied, because it is a link to something that is not on this card.', DIRLINK = 'not copied, because it is a link to a folder.', ODD = 'not copied, because it is not an ordinary file.', DIR = 'this folder was ';
const cap = (t) => t[0].toUpperCase() + t.slice(1);
const words = [];
const textOf = (html) => String(html).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/[\s\u00a0]+/g, ' ').trim();
const put = (p, data, day) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); const at = day ? new Date(day + 'T12:00:00') : H.FIXED_MTIME; fs.utimesSync(p, at, at); };
const show = (name) => name.replace(/\n/g, '\\n');

// ── The full window: the real showSummary over a page just big enough ────────
const el = () => { const e = { className: '', style: {}, dataset: {}, onclick: null, querySelector: () => null, querySelectorAll: () => [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, innerHTML: '', _t: null };
  Object.defineProperty(e, 'textContent', { get: () => (e._t == null ? textOf(e.innerHTML) : e._t), set: (v) => { e._t = String(v); } }); return e; };
let els = {}, sounds = [], eject = false, kiosk = {};
const win = vm.createContext(Object.assign({}, require('../src/shared/modes'), { console, S: {}, document: { getElementById: (id) => els[id] || (els[id] = el()) },
  window: { ingesto: { platform: 'darwin', ejectVolume: () => { kiosk.ejected = true; } } }, kioskShowResult: (...a) => { kiosk.said = a; }, playIngestSound: (good) => sounds.push(good), showToast() {}, redoDoubleRead() {}, revealAt() {}, setupEjectButtons: null, reached: () => { eject = true; } }));
vm.runInContext(['fmtSize', 'fmtSpd', 'fmtEta', 'esc', 'tr', 'plurClips', 'renderSummaryNotes', 'humanErrno', 'isUnlistedFolder', 'isSmbSignature', 'unlistedReason', 'buildFailureGroups', 'driveNameOf', 'failureVerdict', 'cardTrouble', 'openSet', 'beforeStart', 'showSummary', 'trf', 'ntfyDur', 'reportModeLabel', 'ntfyCard', 'kioskShort', 'kioskAfterIngest']
  .map(n => SRC.extractFn(SRC.RENDERER, n)).join('\n') + '\n' + SRC.extractFn(SRC.RENDERER, 'setupEjectButtons').replace('const shown=[];', 'reached(); return;')
  + '\n' + ['K_SAFE', 'K_KEEP', 'K_BOSS'].map(n => SRC.extractConst(SRC.RENDERER, n)).join('\n'), win);
const plain = (v) => JSON.parse(JSON.stringify(v));
function windowOf(name, R, w, retryOf) {
  els = {}; sounds = []; eject = false; win.S = { dests: w.drives.map(p => ({ path: p, name: path.basename(p) })), sources: [] };
  win.showSummary(plain(R), retryOf ? { retryOf: plain(retryOf) } : undefined);
  const groups = [...(els['s-errlist'] || { innerHTML: '' }).innerHTML.matchAll(/<div class="fg">[\s\S]*?(?=<div class="fg">|$)/g)].map(([g]) => {
    const of = (cls) => (new RegExp('class="' + cls + '"[^>]*>([\\s\\S]*?)</').exec(g) || [])[1] || '';
    return { what: textOf(of('fg-what')), n: textOf(of('fg-n')), why: textOf(of('fg-why')), files: [...g.matchAll(/class="fg-file">([\s\S]*?)<\/div>/g)].map(m => m[1].replace(/&#39;/g, "'").replace(/&amp;/g, '&')) };
  });
  const out = { title: textOf(els['s-title'].innerHTML.replace(/<br>/g, ' / ')), lead: textOf(els['s-lead'].textContent), kind: els['sum-ov'].dataset.kind, groups, notes: textOf(els['s-notes'] ? els['s-notes'].innerHTML : ''),
    eject, clears: win.S._clearSrcOnClose, sound: sounds.join() };
  words.push(['== ' + name, 'full window (' + out.kind + '): ' + out.title, '  lead: ' + out.lead, ...groups.map(g => '  group: ' + g.what + ' | ' + g.n + ' | ' + g.why + ' | ' + g.files.slice(0, 7).map(show).join(', ') + (g.files.length > 7 ? ' and ' + (g.files.length - 7) + ' more' : '')),
    ...(out.notes ? ['  remarks: ' + out.notes] : []), '  EJECT ' + (out.eject ? 'offered' : 'not offered'), ''].join('\n'));
  return out;
}

// What the phone and the kiosk say of one card's results.
function outside(name, R, w) {
  const r = plain(R); kiosk = {}; els = {}; win.S = { dests: w.drives.map(p => ({ path: p, name: path.basename(p) })), sources: [{ path: w.card, name: 'CARD' }] };
  const phone = win.ntfyCard(r, '001', [], win.S.dests); win.kioskAfterIngest(r);
  const out = { phone: phone.message.split('\n')[0], tags: phone.tags, priority: phone.priority, kiosk: kiosk.said.slice(0, 4), ejected: !!kiosk.ejected };
  words.push(['== ' + name + ', phone and kiosk', 'phone: ' + out.phone, 'kiosk (' + out.kiosk[0] + '): ' + out.kiosk.slice(1).join(' | '), ''].join('\n'));
  return out;
}

// ── Cards and runs ───────────────────────────────────────────────────────────
let n = 0;
const GOOD = { 'DCIM/C1.MOV': 'clip one', 'DCIM/C2.MOV': 'the second clip' };
function place(files, drives) {
  const W = H.fresh('case-' + (++n)), at = (...p) => path.join(W, ...p); fs.mkdirSync(at('card')); H.card(at('card'), files || GOOD);
  const D = (drives || ['MAIN', 'SPARE']).map(d => at(d)); D.forEach(d => fs.mkdirSync(d)); put(at('home', 'mine.txt'), 'mine');
  return { at, card: at('card'), drives: D };
}
// Every kind of entry the engine refuses, on a card: [name, reason].
function plant(card, home) {
  const out = [], add = (rel, why, make) => { const p = path.join(card, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); make(p); out.push([rel, why]); };
  add('DCIM/A\\B.MOV', SLASH, p => put(p, 'x')); add('one\\two', DIR + SLASH, p => put(path.join(p, 'C.MOV'), 'x'));
  add('DCIM/a\nb.MOV', BREAK, p => put(p, 'x')); add('x\ny', DIR + BREAK, p => put(path.join(p, 'C.MOV'), 'x'));
  add('.INGESTO-RESUME.JSON', OWN, p => put(p, 'x')); add('.ingesto.json.d', DIR + OWN, p => put(path.join(p, 'C.MOV'), 'x'));
  add('(1)\\A.MOV', SLASH, p => put(p, 'x')); add('(copy).MOV', LINK, p => fs.symlinkSync(home, p));
  add('NEAR', DIRLINK, p => fs.symlinkSync('DCIM', p)); add('DCIM/P.MOV', ODD, p => spawnSync('mkfifo', [p]));
  return out;
}
const realRename = fs.renameSync;
// spoil(to): this copy is damaged as soon as it has its name. block(to): something is put in the way of a list.
async function run(w, o, spoil, block) {
  fs.renameSync = (from, to) => { realRename(from, to); if (!String(from).endsWith('.ingesto-part')) return; if (block) block(to); if (spoil && spoil(to)) { const b = fs.readFileSync(to); b[0] ^= 255; fs.writeFileSync(to, b); } };
  try { return await call('start-copy', { sources: [{ name: 'CARD', path: w.card, counter: '001' }], destinations: w.drives.map(p => ({ name: path.basename(p), path: p })),
    options: Object.assign({ mode: 'pro', proAlgo: 'xxh64', proDoubleRead: false, folderTemplate: '{counter}_{cardname}', skipKeys: [], writeSentinel: false, writeChecksum: true, cksumList: true, cksumMhl: false, ascMhl: true, fileFilter: null }, o) }); } finally { fs.renameSync = realRename; }
}
const again = (w, r, files) => call('recopy-failed', { sourcePath: w.card, sourceName: 'CARD', destPath: r.destPath, destName: 'x', destIndex: 0, mode: r.mode, proAlgo: r.proAlgo, files: files || r.failedFiles, destRelMap: r.failedMap, quarantined: r.quarantinedPaths, sameCard: r.sameCard });
const says = (r, bad) => bad.every(([f, why]) => r.errorList.some(e => e.file === f && e.error === why && e.notTaken));

// ── The panel's own page ─────────────────────────────────────────────────────
const DATES = ['2026-12-19', '2026-12-21', '2026-12-22'], PROJECT = 'NIGHT_MARKET';
const list = (page, id) => page.el(id).children.map(c => c.textContent);
// make(card): writes the card. rolls: 1 or 3. spoil: the number of the roll whose copies on Main are damaged.
async function offloaded(name, o) {
  const W = H.fresh('panel-' + (++n)), rootM = path.join(W, 'main'), rootB = path.join(W, 'backup'), card = path.join(W, 'SND'), userData = path.join(W, 'user');
  for (const d of [path.join(rootM, PROJECT), path.join(rootB, PROJECT), userData, card]) fs.mkdirSync(d, { recursive: true });
  put(path.join(W, 'mine.txt'), 'mine'); o.make(card, path.join(W, 'mine.txt'));
  const out = { notes: [], R: [], fins: [], runFin: null, ejects: 0 }; let last = null, k = 0;
  fs.renameSync = (from, to) => { realRename(from, to); if (o.spoil === k && to.startsWith(rootM) && String(from).endsWith('.ingesto-part')) { const b = fs.readFileSync(to); b[b.length - 9] ^= 255; fs.writeFileSync(to, b); } };
  const deps = () => ({ userData, runDests: last.destinations, mode: last.options.mode, damage: (out.R[out.R.length - 1][0] || {}).damage || null, fontUrl: '', appVersion: '1',
    notify: (x) => { out.notes.push(x); return true; }, eject: async () => { out.ejects++; return { ok: true }; }, mounted: async () => true, cardPrint: () => 'print-A' });
  const slot = (p) => Object.assign({}, p, { source: { path: '/Volumes/SND', name: 'SND', print: 'print-A' } });
  const page = await PC.withSetup({ card: Object.assign({}, PC.SND, { path: card }), api: {
    offloadPrefsLoad: PC.prefsAnswer({ projectsRoot: rootM, backupRoot: rootB, ejectAfterVerified: true }),
    cardDays: async () => (o.rolls === 3 ? PC.CARD_DAYS : Object.assign({}, PC.CARD_DAYS, { days: PC.CARD_DAYS.days.slice(1, 2), total: { files: 2, bytes: 200 }, oldestDay: DATES[1], latestDay: DATES[1] })),
    startCopy: async (p) => { k++; last = p; const R = await call('start-copy', p); out.R.push(R); return R; },
    offloadFinish: async (p) => { if (o.before) o.before(out.R[out.R.length - 1]); const f = await F.finishRoll(slot(p), deps()); out.fins.push(f); return f; },
    offloadFinishRun: async (p) => (out.runFin = await F.finishRun(slot(p), deps())),
  } });
  page.fire('#su-go', 'click');
  try { await page.until(() => { const d = page.get('P').done; return d && (d.multi ? d.runFinish : d.finish); }, name); await page.settle(20); } finally { fs.renameSync = realRename; }
  const get = (f, key) => (f.reports[key] ? fs.readFileSync(f.reports[key], 'utf8') : '');
  Object.assign(out, { page, dn: page.get('P').done, kind: page.el('scr-done').dataset.kind, title: page.el('dn-verdict').textContent, lead: page.el('dn-lead').textContent, lines: list(page, 'dn-lines'), after: list(page, 'dn-after'),
    html: out.fins.map(f => get(f, 'rollHtml')), csv: out.fins.map(f => get(f, 'rollCsv')), history: LH.readEntries(userData).map(e => e.rec.offload), note: out.notes[0] || {} });
  const some = (l) => l.slice(0, 14).concat(l.length > 14 ? ['  (' + (l.length - 14) + ' more lines like these)'] : []);
  words.push(['== ' + name, 'panel: ' + [out.kind, out.title, out.lead].join(' | '), ...some(out.lines.map(t => '  line: ' + show(t))), ...out.after.map(t => '  under the buttons: ' + t),
    'notification: ' + out.note.title + ' | ' + out.note.body, ...out.html.flatMap((h, i) => (h ? ['report ' + (i + 1) + ': ' + bad(h), ...some(rows(h).map(r => '  row: ' + show(r.join(' | ')))), ...under(h).map(t => '  under the table: ' + t), ...some(out.csv[i].trimEnd().split(/\n(?=[^"]*(?:"[^"]*"[^"]*)*$)/).map(l => '  csv: ' + show(l)))] : ['report ' + (i + 1) + ': none'])), ''].join('\n'));
  return out;
}
const bad = (h) => textOf((/<div class="note bad">([\s\S]*?)<\/div>/.exec(h) || [])[1] || '');
const table = (h) => (/<h2>Failures<\/h2>([\s\S]*?)<h2>/.exec(h) || [])[1] || '';
const cell = (t) => t.replace(/<br>/g, ' / ').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const rows = (h) => [...table(h).matchAll(/<tr><td>([\s\S]*?)<\/td><td class="mono">([\s\S]*?)<\/td><td>([\s\S]*?)<\/td><\/tr>/g)].map(m => m.slice(1).map(cell));
const under = (h) => [...table(h).matchAll(/<p class="under">([\s\S]*?)<\/p>/g)].map(m => textOf(m[1]));
const wav = (seed) => makeWav({ dataBytes: 60000 + seed, random: true });
const takes = (card, which) => (which || [1]).forEach(i => [1, 2].forEach(k => put(path.join(card, 'T' + i, 'T' + i + k + '.WAV'), wav(i * 10 + k), DATES[i])));
const NOTE = 'To try again, set up the card once more: dates already offloaded come up unticked.', NONE = 'Nothing was copied, so there is no roll report.';

(async () => {
  console.log('\n1 and 2, the full window: a card with refused entries');
  {
    const w = place(), all = plant(w.card, w.at('home', 'mine.txt')), R = await run(w);
    ok(R.length === 2 && R.every(r => !r.success && r.errors === all.length && r.copiedFiles === 2 && says(r, all)), 'the engine names each one with its reason, and copies the rest: ' + JSON.stringify(R[0].errorList.map(e => e.error).filter(t => !all.some(b => b[1] === t))));
    const v = windowOf('refused entries of every kind', R, w), files = v.groups.flatMap(g => g.files);
    eq([v.title, v.lead, v.kind], ['PART OF THIS CARD / WAS NOT COPIED', HAND, 'failed'], 'title and lead');
    ok(v.groups.every(g => g.what === 'Left on the card'), 'no group says that part of the card could not be read: ' + v.groups.map(g => g.what).join());
    eq(files.slice().sort(), all.map(b => b[0]).sort(), 'every entry is named once, those that begin with "(" too');
    eq(v.groups.map(g => [g.why, g.n]).sort(), [[cap(SLASH), '2 files'], [cap(DIR + SLASH), '1 folder'], [cap(BREAK), '1 file'], [cap(DIR + BREAK), '1 folder'], [cap(OWN), '1 file'], [cap(DIR + OWN), '1 folder'], [cap(LINK), '1 file'], [cap(DIRLINK), '1 file'], [cap(ODD), '1 file']].sort(), 'grouped by reason');
    ok(!v.eject && v.clears === false && v.sound === 'false', 'no EJECT, the card stays in the list, the sound of an error');
    const x = place({}); put(path.join(x.card, 'A\\B.MOV'), 'x'); const only = windowOf('a card with one refused entry only', await run(x), x);
    eq([only.title, only.lead, only.groups.length], ['PART OF THIS CARD / WAS NOT COPIED', HAND, 1], 'nothing else on the card: the same');
  }
  console.log('\n1, other failures keep their words');
  {
    const w = place(Object.assign({ 'LOCKED/X.MOV': 'x' }, GOOD)); put(path.join(w.card, 'A\\B.MOV'), 'x'); fs.chmodSync(path.join(w.card, 'LOCKED'), 0);
    let R; try { R = await run(w); } finally { fs.chmodSync(path.join(w.card, 'LOCKED'), 0o755); }
    const v = windowOf('a refused entry beside a folder that cannot be read', R, w), scan = v.groups.find(g => /could not be read at all/.test(g.what));
    eq([v.title, v.lead], ['PART OF THIS CARD / COULD NOT BE READ', READER], 'beside an unreadable folder: the older title');
    ok(!!scan && scan.n === '1 folder' && /^LOCKED /.test(scan.files[0]) && v.groups.some(g => g.what === 'Left on the card' && g.files.join() === 'A\\B.MOV'), 'the folder and the refused entry are both named');
    const only = place(Object.assign({ 'LOCKED/X.MOV': 'x' }, GOOD)); fs.chmodSync(path.join(only.card, 'LOCKED'), 0); let O; try { O = await run(only); } finally { fs.chmodSync(path.join(only.card, 'LOCKED'), 0o755); }
    const u = windowOf('a folder that cannot be read, alone', O, only); eq([u.title, u.lead, u.groups.map(g => g.what)], ['PART OF THIS CARD / COULD NOT BE READ', READER, ['Part of the card could not be read at all']], 'the folder alone: as before');
    const d = place(), D = await run(d, null, to => to.startsWith(d.drives[0]) && /C2/.test(to)), dv = windowOf('a copy that went wrong, alone', D, d);
    eq([dv.title, dv.lead], ['1 FILE DID NOT SURVIVE / THE COPY TO MAIN', KEEP], 'a drive that failed: as before');
    const m = place(); put(path.join(m.card, 'A\\B.MOV'), 'x'); const M = await run(m, null, to => to.startsWith(m.drives[0]) && /C2/.test(to)), mv = windowOf('a refused entry beside a copy that went wrong', M, m);
    eq([mv.title, mv.lead, mv.groups.map(g => g.what)], ['1 FILE DID NOT SURVIVE / THE COPY TO MAIN', LEFT, ['Left on the card', 'Corrupt on arrival. Read back and compared, they differ']], 'a refused entry beside it: the title of the copy, its drive alone, and what to do with the entry');
    ok(!mv.eject && mv.clears === false, 'no EJECT');
    const both = await again(m, M[0]); both.errors = 1; both.success = false; both.failedFiles = ['DCIM/C2.MOV']; both.errorList = M[0].errorList.filter(e => !e.notTaken);
    const bv = windowOf('copied again, and it went wrong again', [both], m, M); eq([bv.title, bv.lead], ['1 FILE DID NOT SURVIVE / THE COPY TO MAIN', LEFT], 'the same under a retry that failed');

    console.log('\n10, the phone and the kiosk');
    const NOT = '⚠ CARD. Part of the card was not copied, do not erase', BOSS = 'Do not erase it. Call the person in charge.';
    const p = place(); plant(p.card, p.at('home', 'mine.txt')); const pv = outside('refused entries of every kind', await run(p), p);
    eq([pv.phone, pv.tags, pv.priority, pv.kiosk, pv.ejected], [NOT, 'warning', 'high', ['fail', 'Keep this card', 'Part of the card was not copied.', BOSS], false], 'refused entries beside good clips');
    const o = place({}); put(path.join(o.card, 'A\\B.MOV'), 'x'); const O1 = await run(o), ov = outside('a card with one refused entry only', O1, o);
    eq([O1[0].totalFiles, ov.phone, ov.priority, ov.kiosk, ov.ejected], [0, NOT, 'high', ['fail', 'Keep this card', 'Part of the card was not copied.', BOSS], false], 'nothing else on the card: not "nothing on this card"');
    const xv = outside('a refused entry beside a copy that went wrong', M, m);
    eq([xv.phone, xv.priority, xv.kiosk, xv.ejected], ['⚠ CARD. 1 file failed on MAIN', 'high', ['fail', 'Keep this card', '1 file failed on MAIN.', BOSS], false], 'a failed copy beside it: that one, on its drive, and no drive is called ok');
    const lv = outside('a refused entry beside a folder that cannot be read', R, w); eq([lv.phone, lv.kiosk[2]], ['⚠ CARD. Part of the card could not be read, do not erase', 'Part of the card could not be read.'], 'an unreadable folder beside it: as before');
    const no = place({ 'LOCKED/X.MOV': 'x' }); fs.chmodSync(path.join(no.card, 'LOCKED'), 0); let N; try { N = await run(no); } finally { fs.chmodSync(path.join(no.card, 'LOCKED'), 0o755); }
    const nv = outside('a card with nothing but a folder that cannot be read', N, no); eq([N[0].totalFiles, nv.phone, nv.kiosk[2]], [0, '⚠ CARD. Part of the card could not be read, do not erase', 'Part of the card could not be read.'], 'an unreadable folder and nothing else: not "nothing on this card" either');
    const dv2 = outside('a copy that went wrong, alone', D, d); eq([dv2.phone, dv2.kiosk[2]], ['⚠ CARD. 1 file failed on MAIN · SPARE ok', '1 file failed on MAIN.'], 'a copy that went wrong alone: as before');
    const e = place({}), ev = outside('an empty card', await run(e), e); ok(/Nothing on this card$/.test(ev.phone) && ev.kiosk[1] === 'Nothing to copy' && !ev.ejected, 'an empty card is still an empty one');
    const g = place(), gv = windowOf('an ordinary card', await run(g), g); ok(gv.title === 'ALL FILES COPIED & VERIFIED' && gv.kind === 'verified' && gv.eject && gv.clears, 'an ordinary card is green');
  }

  console.log('\n7, a retry of another file of such a card');
  {
    const w = place(), all = plant(w.card, w.at('home', 'mine.txt')), spoil = to => to.startsWith(w.drives[0]) && /C2/.test(to), R = await run(w, null, spoil);
    eq(R[0].failedFiles, ['DCIM/C2.MOV'], 'one clip failed');
    const r = await again(w, R[0]);
    ok(r.success === true && r.errors === 0 && r.scanIncomplete === false && !r.errorList.length && r.copiedFiles === 1, 'its result counts only what it was asked for');
    eq((r.stillOnCard || []).map(e => e.file).sort(), all.map(b => b[0]).sort(), 'and says what is still on the card');
    const v = windowOf('copy failed files again, refused entries on the card', [r], w, R);
    eq([v.title, v.lead, v.kind], ['THE FILES WERE RE-COPIED / SOME ENTRIES ARE STILL ON THE CARD', HAND, 'failed'], 'the window is not green');
    eq(v.groups.flatMap(g => g.files).sort(), all.map(b => b[0]).sort(), 'the entries are listed below, as the lead says');
    ok(!v.eject && v.clears === false && v.sound === 'false', 'no EJECT, the card is not cleared from the list, no sound of a success');
    ok(!/could not read this card cleanly|another reader/.test(v.notes), 'the card is not accused');
    const by = windowOf('the same, known from the retry alone', [r], w, []); ok(/STILL ON THE CARD/.test(by.title) && !by.eject && !by.clears, 'also when only the retry knows of them');
    const first = plain(r); delete first.stillOnCard; const fv = windowOf('the same, known from the first run alone', [first], w, R); ok(/STILL ON THE CARD/.test(fv.title) && !fv.eject, 'and when only the first run does');
    const s = plain(R); s[0].unstableFiles = ['DCIM/C1.MOV']; const sv = windowOf('the same, and the card gave other data in the first run', [r], w, s); ok(/STILL SUSPECT/.test(sv.title) && /another reader/.test(sv.lead), 'a suspect card stays one');
    const t = plain(R); t[0].errorList.push({ file: 'LOCKED', phase: 'scan', origin: 'source', error: 'folder could not be read on the source: EACCES' }); ok(/STILL SUSPECT/.test(windowOf('the same, and a folder could not be read in the first run', [r], w, t).title), 'so does one that could not be read');
    // A card that fails now is no good card, whatever was asked for.
    fs.mkdirSync(path.join(w.card, 'LOCKED')); fs.chmodSync(path.join(w.card, 'LOCKED'), 0); fs.unlinkSync(path.join(R[0].destPath, 'DCIM/C2.MOV')); let l; try { l = await again(w, R[0]); } finally { fs.chmodSync(path.join(w.card, 'LOCKED'), 0o755); }
    ok(l.success === false && l.scanIncomplete === true && l.errors === 1, 'a folder that cannot be read now is still an error of the retry');
    const a = await again(w, R[0], ['DCIM/C2.MOV', 'DCIM/A\\B.MOV']); ok(a.success === false && a.errorList.some(e => e.file === 'DCIM/A\\B.MOV' && e.notTaken) && a.stillOnCard.length === all.length - 1, 'a refused entry that is asked for is an error');
    fs.unlinkSync(path.join(w.card, 'DCIM/C1.MOV')); fs.unlinkSync(path.join(w.card, 'DCIM/C2.MOV')); const e = await again(w, R[0]);
    ok(e.success === false && !e.emptyReason, 'with the asked file gone the card is not called empty: ' + e.emptyReason);
    const o = place(), O = await run(o, null, to => to.startsWith(o.drives[0]) && /C2/.test(to)), or = await again(o, O[0]), ov = windowOf('copy failed files again, an ordinary card', [or], o, O);
    ok(or.success && !('stillOnCard' in or) && ov.title === '1 FILE RE-COPIED & VERIFIED / THIS DOES NOT CLEAR THE CARD' && !ov.eject && !ov.clears && ov.kind === 'partial', 'an ordinary card: all copied, yellow, and not cleared by that');
    ok(ov.sound === 'false', 'and with the sound of the other yellow results, not the one of a success');
    // Nothing else is told of a retry: phone, handoff, command, kiosk and reports have the first run.
    const src = SRC.extractFn(SRC.RENDERER, 'recopyFailed'); ok(/showSummary\(results, \{ retryOf:/.test(src) && !/ntfy|[hH]andoff|PostHook|kiosk|[rR]eports|RunRecords/.test(src), 'a retry goes to this window alone');
  }

  console.log('\n11, a retry whose file has gone from the card');
  {
    const NO_CLIP = 'not copied, because there is no clip on this card to know it by. Put in the card of the first run and re-copy again. If this is that card, its clips were deleted: do not format it, they may still be recovered.';
    const GONE = 'this file is no longer on the card, so it could not be re-copied', lose = async (files, extra) => {
      const w = place(Object.assign({ 'DCIM/C3.MOV': 'third' }, GOOD)); if (extra) put(path.join(w.card, 'A\\B.MOV'), 'x');
      const R = await run(w, null, to => to.startsWith(w.drives[0]) && /C[23]/.test(to)); files(w); return { w, R, r: await again(w, R[0]) };
    };
    const rm = (...f) => (w) => f.forEach(x => fs.unlinkSync(path.join(w.card, x)));
    for (const [name, files, extra, lost, copied] of [['both files gone', rm('DCIM/C2.MOV', 'DCIM/C3.MOV'), false, 2, 0], ['the card is empty now', rm('DCIM/C1.MOV', 'DCIM/C2.MOV', 'DCIM/C3.MOV'), false, 2, 0], ['one file gone, one copied', rm('DCIM/C2.MOV'), false, 1, 1], ['both gone, a refused entry on the card', rm('DCIM/C2.MOV', 'DCIM/C3.MOV'), true, 2, 0]]) {
      const x = await lose(files, extra), names = ['DCIM/C2.MOV', 'DCIM/C3.MOV'].slice(0, lost), v = windowOf('copy failed files again, ' + name, [x.r], x.w, x.R), none = /empty/.test(name), why = none ? NO_CLIP : GONE, g = v.groups.filter(t => t.what === (none ? 'Not known to be the same card' : 'No longer on the card'));
      ok(x.r.success === false && x.r.emptyReason === null && x.r.errors === lost && x.r.copiedFiles === copied, name + ': not called empty, one error for each file (' + x.r.errors + ', ' + x.r.emptyReason + ')');
      eq([x.r.errorList.map(t => t.file + ': ' + t.error), x.r.failedFiles], [names.map(f => f + ': ' + why), names], name + ': each is named once');
      eq([v.title, v.kind, v.lead], [copied ? 'PART OF THIS CARD / WAS NOT COPIED' : 'NOTHING WAS COPIED / FROM THIS CARD', 'failed', KEEP + (none ? ' Put in the card of the first run and re-copy again.' : ' A file deleted from it may still be recovered.') + (extra ? LEFT.slice(KEEP.length) : '')], name + ': red'); eq([g.map(t => [t.why, t.files]), v.groups.length], [[[cap(why).replace(/\.$/, '') + '.', names]], extra ? 2 : 1], name + ': the sentence is in the window'); ok(!v.eject && v.clears === false, name + ': no EJECT');
    }
    // Asked for, and a link off the card now: one error, with that reason.
    const y = await lose((w) => { rm('DCIM/C2.MOV')(w); fs.symlinkSync(w.at('home', 'mine.txt'), path.join(w.card, 'DCIM/C2.MOV')); });
    ok(y.r.errors === 1 && y.r.errorList.length === 1 && y.r.errorList[0].error === LINK && y.r.failedFiles.join() === 'DCIM/C2.MOV', 'a link stands in its place now: one error, that reason, still on the list to be copied again');
  }

  console.log('\n3, a retry with a link in its way');
  {
    const w = place(), R = await run(w, null, to => to.startsWith(w.drives[0]) && /C2/.test(to)), dir = path.join(R[0].destPath, 'DCIM');
    fs.renameSync(dir, w.at('gone')); fs.symlinkSync(w.at('home'), dir);
    const r = await again(w, R[0]), why = 'Not copied, because its folder on the drive leads out of this roll.', v = windowOf('copy failed files again, a link in the way', [r], w, R);
    eq(v.groups.map(g => [g.what, g.why, g.files.join()]), [['Not written again, something is in the way', why, 'DCIM/C2.MOV']], 'the reason is said');
    ok(v.title === '1 FILE DID NOT SURVIVE / THE COPY TO MAIN' && !v.eject, 'the title is the one of a drive: ' + v.title);
    const f = win.buildFailureGroups([{ errorList: [{ file: 'A', phase: 'copy', origin: 'destination', error: 'something else' }] }]); ok(f[0].what === 'These files could not be written to the destination', 'a write that failed keeps its words');
  }

  console.log('\n9, a list that is missing, after a retry');
  {
    const asc = (k) => (to, w) => { const dir = path.dirname(path.dirname(to)); if (to.startsWith(w.drives[k]) && !fs.existsSync(path.join(dir, 'ascmhl'))) fs.writeFileSync(path.join(dir, 'ascmhl'), 'in the way'); };
    const go = async (name, spoil, block, o) => { const w = place(), R = await run(w, o, to => spoil(to, w), block && (to => block(to, w))); return { w, R, name }; };
    const said = async (x, k) => { const rs = []; for (const i of k) rs.push(await again(x.w, x.R[i])); return { rs, v: windowOf(x.name, rs, x.w, x.R) }; };
    const c2 = (to, w) => to.startsWith(w.drives[0]) && /C2/.test(to);
    const other = await said(await go('copied again on MAIN, the ASC MHL is missing on SPARE', c2, asc(1)), [0]);
    ok(other.rs[0].success && other.v.notes.includes('The checksum file (ASC MHL) could not be written on SPARE.') && !/MAIN|of the copy on/.test(other.v.notes), 'the drive that lacks it is named, once: ' + other.v.notes);
    ok(!other.v.eject && /CHECKSUM FILE NOT WRITTEN/.test(other.v.title) && other.v.kind === 'partial', 'yellow, no EJECT');
    const both = await said(await go('copied again on MAIN, the ASC MHL is missing on both', c2, (to, w) => { asc(0)(to, w); asc(1)(to, w); }), [0]);
    ok(both.v.notes.includes('The checksum file (ASC MHL) could not be written on ') && /on (MAIN and SPARE|SPARE and MAIN)\./.test(both.v.notes) && both.v.notes.split('could not be written').length === 2, 'missing on both: one sentence: ' + both.v.notes);
    const own = windowOf('a first run, another list on each drive', [0, 1].map(i => Object.assign(plain(both.rs[0]), { missingLists: undefined, destPath: other.v && path.join(both.rs[0].destPath.replace(/MAIN|SPARE/, i ? 'SPARE' : 'MAIN')), sidecarFailed: [i ? 'checksum list' : 'ASC MHL manifest'] })), { drives: ['MAIN', 'SPARE'].map(d => both.rs[0].destPath.replace(/\/(MAIN|SPARE)\/.*/, '/' + d)) });
    ok(own.notes.includes('The checksum file (ASC MHL) could not be written on MAIN. The checksum file (checksum list) could not be written on SPARE.'), 'another one on each drive: each with its own: ' + own.notes);
    // Every file failed on MAIN: no list was tried there.
    const none = await go('every file failed on MAIN, all copied again', (to, w) => to.startsWith(w.drives[0]));
    ok(none.R[0].failedFiles.length === 2 && !none.R[0].sidecarFailed.length && !fs.existsSync(path.join(none.R[0].destPath, 'ascmhl')), 'every file failed: no list, and nothing said about it');
    const n1 = await said(none, [0]);
    ok(n1.rs[0].success && n1.rs[0].sidecarFailed.join() === 'checksum list,ASC MHL manifest', 'the full retry says what is missing: ' + n1.rs[0].sidecarFailed);
    ok(!n1.v.eject && n1.v.kind === 'partial' && n1.v.notes.includes('The checksum files (ASC MHL and checksum list) could not be written on MAIN.'), 'yellow, no EJECT: ' + n1.v.title);
    const off = await go('every file failed on MAIN, no lists wanted', (to, w) => to.startsWith(w.drives[0]), null, { writeChecksum: false }), o1 = await said(off, [0]); ok(o1.rs[0].success && !o1.rs[0].sidecarFailed.length && o1.v.kind === 'partial' && !/CHECKSUM|MANIFEST/.test(o1.v.title), 'lists switched off: none is missing');
    const fast = await go('sizes only', (to, w) => false, null, { mode: 'normal' }); ok(!fast.R[0].sidecarFailed.length, 'a level without lists: none is missing');
  }

  console.log('\n4, report and CSV of the panel');
  {
    let all; const x = await offloaded('panel, refused entries of every kind', { make: (c, home) => { takes(c); all = plant(c, home); } }), h = x.html[0];
    ok(x.kind === 'failed' && x.lead === KEEP && x.ejects === 0 && x.R[0].every(r => says(r, all)), 'the panel: failed');
    eq(bad(h), KEEP + ' ' + all.length + ' entries failed; listed below. A folder counts as one.', 'the note counts entries');
    eq(rows(h).map(r => r.join('|')).sort(), all.map(b => ['Main and Backup', b[0], b[1]].join('|')).sort(), 'one row for each, with both drives'); eq(under(h), [], 'nothing is left out');
    const lines = (f) => x.csv[0].split(/\n(?=[^"]*(?:"[^"]*"[^"]*)*$)/).filter(l => l.startsWith(f) || l.startsWith('"' + f));
    ok(all.every(([f]) => lines(f).length === 1 && /,,,,(,)?not copied,not copied,no(,|$)/.test(lines(f)[0].slice(f.length))), 'the CSV has a line for each, without size, date and checksum: ' + show(lines('DCIM/A')[0] || ''));
    ok(lines('T1/').length === 2 && lines('T1/').every(l => /verified,verified,no/.test(l)), 'and the others as before');
    const y = await offloaded('panel, one refused file', { make: (c) => { takes(c); put(path.join(c, 'T1', 'A\\B.WAV'), wav(3), DATES[1]); } });
    eq(bad(y.html[0]), KEEP + ' 1 file failed; listed below.', 'no folder among them: files, as before');
    const z = await offloaded('panel, 210 refused entries', { make: (c) => { takes(c); for (let i = 0; i < 210; i++) put(path.join(c, 'T1', 'A\\' + String(i).padStart(3, '0') + '.XML'), 'x', DATES[1]); } });
    ok(rows(z.html[0]).length === 200 && under(z.html[0]).join() === '10 more are not listed here.' && /210 files failed/.test(bad(z.html[0])), '210 of them: 200 rows and a line that says how many are missing: ' + under(z.html[0]));
    ok(z.csv[0].split('\n').filter(l => /not copied,not copied/.test(l)).length === 210, 'the CSV has all of them');
    const f = await offloaded('panel, a copy that went wrong on Main', { spoil: 1, make: (c) => takes(c) }); ok(rows(f.html[0]).length === 2 && rows(f.html[0]).every(r => r[0] === 'Main') && /2 files failed; listed below\.$/.test(bad(f.html[0])), 'one drive failed: its name alone');
    const two = report.rollReportHtml({ roll: 'A001', results: ['read', 'write'].map((t, i) => ({ errors: 1, errorList: [{ file: 'A.MOV', phase: 'copy', error: t + ' error' }], destPath: '/x' + i })), destinations: [{ role: 'Main' }, { role: 'Backup' }] });
    eq(rows(two), [['Main and Backup', 'A.MOV', 'Main: read error / Backup: write error']], 'another reason on each drive: one row, both said'); ok(/1 file failed/.test(two), 'one file');
  }

  console.log('\n5, nothing copied and no roll folder');
  {
    const x = await offloaded('panel, a card with one refused entry only', { make: (c) => put(path.join(c, 'A\\1.WAV'), wav(1), DATES[1]) });
    ok(x.kind === 'failed' && x.lines.length === 1 && x.lines[0] === 'A\\1.WAV: ' + SLASH, 'the panel names it: ' + x.lines); eq(x.after.filter(t => /report|Reports|there/.test(t)), [NONE], 'one sentence, no paths');
    ok(!x.fins[0].errors.length && x.history.length === 1 && x.fins[0].historyAdded && !fs.existsSync(x.R[0][0].destPath), 'the line in the history stays');
    const y = await offloaded('panel, the drives went away after the copy', { make: (c) => takes(c), before: (R) => R.forEach(r => fs.rmSync(r.destPath, { recursive: true })) });
    ok(!y.after.includes(NONE) && y.fins[0].errors.length === 2 && y.fins[0].errors.every(t => /is not there$/.test(t)), 'a roll folder that has gone is said with its path, as before');
  }

  console.log('\n6 and 8, a sound card split by date');
  {
    const make = (c) => { takes(c, [0, 2]); put(path.join(c, 'T1', 'T\\9.WAV'), wav(9), DATES[1]); put(path.join(c, 'T1', 'n.hprj'), 'side file', DATES[1]); put(path.join(c, 'T1', 'sub', 'T\\8.WAV'), wav(8), DATES[1]); put(path.join(c, 'T1', 'sub', 'm.hprj'), 'side file', DATES[1]); };
    const opened = [], real = { open: fs.open, openSync: fs.openSync, stream: fs.createReadStream, p: fs.promises.open }, spy = (f) => function (p) { opened.push(String(p)); return f.apply(this, arguments); };
    Object.assign(fs, { open: spy(real.open), openSync: spy(real.openSync), createReadStream: spy(real.stream) }); fs.promises.open = spy(real.p);
    let x; try { x = await offloaded('panel, three rolls, the take of the second refused', { rolls: 3, make: (c) => { make(c); opened.length = 0; } }); } finally { Object.assign(fs, { open: real.open, openSync: real.openSync, createReadStream: real.stream }); fs.promises.open = real.p; }
    const has = (rel) => x.R.map(R => R.every(r => fs.existsSync(path.join(r.destPath, rel)))).join();
    eq([has('T1/n.hprj'), has('T1/sub/m.hprj')], ['false,true,false', 'false,true,false'], 'its side files are in the roll of its date only');
    ok(opened.some(p => /T01\.WAV/.test(p)) && !opened.some(p => /T\\[89]/.test(p)), 'the refused takes are never opened');
    ok(x.kind === 'failed' && x.lines.some(t => /T\\9\.WAV: not copied/.test(t)) && !x.lines.includes(NOTE), 'only refused entries: not told to try again');
    const y = await offloaded('panel, three rolls, a refused take and a copy that went wrong', { rolls: 3, spoil: 1, make }); ok(y.kind === 'failed' && y.lines.filter(t => t === NOTE).length === 1, 'a failed copy beside it: told, once');
    const z = await offloaded('panel, three rolls, one with nothing but a refused take', { rolls: 3, make: (c) => { takes(c, [0, 2]); put(path.join(c, 'T1', 'T\\9.WAV'), wav(9), DATES[1]); } });
    ok(z.kind === 'failed' && !z.lines.includes(NOTE), 'a date with a refused take alone: ' + z.lines.join(' / '));
    const g = (o) => PC.OK_RESULT(o), refused = g({ success: false, errors: 1, errorList: [{ file: 'A\\B.WAV', error: SLASH, phase: 'scan', notTaken: true }] }), p = z.page, su = z.dn.run.su, R3 = (b) => p.get('summarizeRun')(z.dn.run.rolls, { 0: [g()], 1: b, 2: [g()] }, su, { verifyLevel: 'verify' });
    ok(!R3([refused]).lines.includes(NOTE) && R3([refused, PC.REFUSED()]).lines.includes(NOTE) && R3([g({ success: false, errors: 1, errorList: [{ file: 'a', error: 'e', phase: 'copy' }] })]).lines.includes(NOTE), 'a drive that was refused beside it, or another error: told');
    // Under a roll that cannot be resumed the note stays: the rest of that roll is not copied.
    const st = p.get('summarizeRun')(z.dn.run.rolls, { 0: [refused], 1: [PC.STOPPED()] }, su, { verifyLevel: 'verify' }); ok(st.kind === 'cancelled' && !st.lines.includes(NOTE), 'stopped: the summary leaves it to the page');
    const ul = p.el('dn-lines'), before = ul.children.length; p.get('drawNoResume')(ul, { resume: { why: 'S004 cannot be resumed.' }, summary: st }); eq(ul.children.slice(before).map(c => c.textContent), ['S004 cannot be resumed.', NOTE], 'and the page says it when there is no Resume');
    // No ordinary file: its date is not taken, as nothing is known about it.
    const day = (w, d) => run(w, { dayFilter: { days: [d], rolloverHour: 4, nonMediaByDay: true } }), side = (r, rel) => fs.existsSync(path.join(r.destPath, rel));
    for (const [what, odd] of [['a link', (f, w) => fs.symlinkSync(w.at('home', 'mine.txt'), f)], ['a pipe', (f) => spawnSync('mkfifo', [f])]]) {
      const q = place({}, ['MAIN']); put(path.join(q.card, 'D1', 'A.WAV'), 'a', DATES[0]); put(path.join(q.card, 'D2', 'n.hprj'), 'side', DATES[1]); odd(path.join(q.card, 'D2', 'O\\1.WAV'), q);
      const [r] = await day(q, DATES[0]); ok(r.errors === 1 && r.copiedFiles === 2 && side(r, 'D2/n.hprj'), what + ' with such a name gives no date');
    }
    // "T\9.WAV" lies beside the folder T, not in it.
    const b = place({}, ['MAIN']); put(path.join(b.card, 'D', 'T\\9.WAV'), 'a', DATES[0]); put(path.join(b.card, 'D', 'A.WAV'), 'a', DATES[0]); put(path.join(b.card, 'D', 'T', 'B.WAV'), 'b', DATES[1]); put(path.join(b.card, 'D', 'T', 's.hprj'), 'side', DATES[1]);
    const [r] = await day(b, DATES[0]); ok(r.copiedFiles === 1 && !side(r, 'D/T/s.hprj'), 'a backslash in a name gives no date to the folder of that name');
  }

  if (process.env.WORDS) fs.writeFileSync(process.env.WORDS, words.join('\n') + '\n');
  console.log(`\n${pass} passed, ${fail} failed`);
  H.cleanup();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); H.cleanup(); process.exit(1); });
