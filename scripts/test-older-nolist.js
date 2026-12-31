#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// A roll whose copies match the card and whose ASC MHL or checksum list could not be
// written (B4): one word for it everywhere, never green, and no eject. The panel's own page
// (lib/panel-page.js) offloads a made-up sound card through the real start-copy, something
// really stands in the way of the list, and the real finishRoll and finishRun answer. The
// panel, the notification, the reports, the history, the quit question and a retry are read.
//
//   node scripts/test-older-nolist.js            WORDS=<file> also writes every word there
//
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('./lib/harness');
const { makeWav } = require('./lib/wav');
const PC = require('./lib/panel-card');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const eq = (a, b, l) => { const x = JSON.stringify(a), y = JSON.stringify(b); ok(x === y, l + (x === y ? '' : ': ' + x + ' and not ' + y)); };
process.exitCode = 1;          // a test that ends before its last line has failed
const { call } = H.loadMain({ version: 'test-older' });
const F = require('../src/main/offload-finish'), report = require('../src/main/offload-report'), offload = require('../src/main/offload-main');
const MC = require('../src/main/media-check'), LH = require('../src/main/local-history'), realAnswer = MC.answer;
setInterval(() => {}, 1000).unref();

const DATES = ['2026-12-19', '2026-12-21', '2026-12-22'], PROJECT = 'NIGHT_MARKET', words = [];
const wav = (seed) => makeWav({ dataBytes: 90000 + seed, random: true });
const list = (page, id) => page.el(id).children.map(c => c.textContent);
const textOf = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ');
const notesOf = (html) => [...html.matchAll(/<div class="note([^"]*)">([\s\S]*?)<\/div>/g)].map(m => (m[1].trim() || 'plain') + ': ' + textOf(m[2]).trim());

// What a roll folder gets while its first file takes its name, so before any list is written.
// asc: a file where the folder ascmhl belongs. ro: that folder, and nothing can be written in
// it. list, mhl: the drive refuses that file, whatever its name (a folder with the name of a
// list keeps nothing back: ours steps aside for it, scripts/test-older-reader.js).
const barred = [], realOpen = fs.openSync;
fs.openSync = (p, ...a) => { if (barred.some(([dir, end]) => String(p).startsWith(dir + '/') && String(p).endsWith(end + '.ingesto-tmp'))) throw Object.assign(new Error('EIO: i/o error, open'), { code: 'EIO' }); return realOpen(p, ...a); };
const BLOCK = {
  asc: (dir) => fs.writeFileSync(path.join(dir, 'ascmhl'), 'in the way'),
  ro: (dir) => fs.mkdirSync(path.join(dir, 'ascmhl'), { mode: 0o500 }),
  list: (dir) => barred.push([dir, '.xxh']),
  mhl: (dir) => barred.push([dir, '.mhl']),
};
const realRename = fs.renameSync;
let cases = 0;
// o: { rolls: 1 or 3, oneDate: one roll and the other dates stay on the card, block: [[number of the roll or 0 for all, 'Main' | 'Backup', kind]],
// spoil: the number of the roll whose copy on Main is damaged, damaged: a file of the card is
// cut short, lists: checksum list and MHL too, eject, backup: false, prefs, card: more files, results(R) }
async function offloaded(name, o) {
  const W = H.fresh('case-' + (++cases)), rootM = path.join(W, 'main'), rootB = path.join(W, 'backup'), card = path.join(W, 'SND'), userData = path.join(W, 'user');
  for (const d of [rootM, rootB, userData]) fs.mkdirSync(path.join(d, d === userData ? '' : PROJECT), { recursive: true });
  // One roll is a card with one date, so that nothing is said about dates left on it.
  DATES.forEach((day, i) => (o.rolls === 3 || o.oneDate || i === 1 ? [1, 2] : []).forEach(k => {
    const f = path.join(card, 'T' + i, 'T' + i + k + '.WAV'), whole = wav(i * 10 + k), at = new Date(day + 'T12:00:00');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, o.damaged && i === 1 && k === 1 ? whole.subarray(0, whole.length / 2) : whole); fs.utimesSync(f, at, at);
  }));
  for (const [rel, data] of Object.entries(o.card || {})) { const f = path.join(card, rel), at = new Date(DATES[1] + 'T12:00:00'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); fs.utimesSync(f, at, at); }
  const out = { notes: [], ejects: 0, R: [], fins: [], runFin: null, name }, done = new Set();
  let n = 0;
  fs.renameSync = (from, to) => {
    realRename(from, to);
    const m = /^(.*\/(S\d{3}))\/(.*)$/.exec(String(to));
    if (!m || !String(from).endsWith('.ingesto-part')) return;
    const role = to.startsWith(rootM) ? 'Main' : 'Backup';
    for (const [roll, on, kind] of o.block || []) if ((!roll || roll === n) && on === role && !done.has(m[1] + kind)) { done.add(m[1] + kind); BLOCK[kind](m[1]); }
    if (o.spoil === n && role === 'Main' && /1\.WAV$/.test(to)) { const b = fs.readFileSync(to); b[b.length - 9] ^= 255; fs.writeFileSync(to, b); }
  };
  let last = null;
  const deps = () => ({ userData, runDests: last.destinations, mode: last.options.mode, damage: out.R[out.R.length - 1][0].damage || null, fontUrl: '', appVersion: '1',
    notify: (x) => { out.notes.push(x); return true; }, eject: async () => { out.ejects++; return { ok: true }; }, mounted: async () => true, cardPrint: () => 'print-A' });
  const slot = (p) => Object.assign({}, p, { source: { path: '/Volumes/SND', name: 'SND', print: 'print-A' } });
  const page = await PC.withSetup({ card: Object.assign({}, PC.SND, { path: card }), api: {
    offloadPrefsLoad: PC.prefsAnswer(Object.assign({ projectsRoot: rootM, backupRoot: o.backup === false ? '' : rootB, ejectAfterVerified: !!o.eject }, o.prefs)),
    cardDays: async () => (o.rolls === 3 || o.oneDate ? PC.CARD_DAYS : Object.assign({}, PC.CARD_DAYS, { days: PC.CARD_DAYS.days.slice(1, 2), total: { files: 2, bytes: 200 }, oldestDay: DATES[1], latestDay: DATES[1] })),
    startCopy: async (p) => {
      n++; last = p; if (o.lists) Object.assign(p.options, { cksumList: true, cksumMhl: true });
      let R = await call('start-copy', p); if (o.results) R = o.results(R) || R;
      out.R.push(R); return R;
    },
    offloadFinish: async (p) => { out.sent = p; const f = await F.finishRoll(slot(p), deps()); out.fins.push(f); return f; },
    offloadFinishRun: async (p) => (out.runFin = await F.finishRun(slot(p), deps())),
  } });
  if (o.oneDate) PC.one(page);
  page.fire('#su-go', 'click');
  try { await page.until(() => { const d = page.get('P').done; return d && (d.multi ? d.runFinish : d.finish); }, name); await page.settle(20); } finally { fs.renameSync = realRename; }
  const dn = page.get('P').done;
  Object.assign(out, { page, dn, s: dn.summary, kind: page.el('scr-done').dataset.kind, title: page.el('dn-verdict').textContent, lead: page.el('dn-lead').textContent,
    lines: list(page, 'dn-lines').filter(t => !/only checked for empty/.test(t)), after: list(page, 'dn-after'), note: out.notes[0] || {}, fin: out.runFin || out.fins[0], card, roll: (i, k) => out.R[i][k].destPath,
    html: out.fins.map(f => fs.readFileSync(f.reports.rollHtml, 'utf8')), day: out.fins.map(f => fs.readFileSync(f.reports.dayHtml, 'utf8')).join('\n'),
    csv: out.fins.map(f => fs.readFileSync(f.reports.rollCsv, 'utf8')), history: LH.readEntries(userData).map(e => e.rec.offload) });
  out.verdict = out.html.map(h => /class="verdict ([^"]*)">([^<]*)/.exec(h).slice(1).join(': '));
  out.count = out.html.map(h => ({ fails: />Failures</.test(h), warnings: />Warnings</.test(h), format: /Do not format this card/.test(h), failed: /files? failed/.test(h) }));
  words.push(['== ' + name, 'panel: ' + [out.kind, out.title, out.lead].join(' | '), ...dn.multi ? dn.summary.rows.map(r => '  row: ' + r.roll + ' | ' + r.state) : [], ...out.lines.map(t => '  line: ' + t),
    '  copies: ' + page.el('dn-copies').textContent, ...out.after.map(t => '  under the buttons: ' + t), 'notification: ' + out.note.title + ' | ' + out.note.body,
    ...out.html.flatMap((h, i) => ['report ' + out.dn.run.rolls[i].roll + ': ' + out.verdict[i], ...notesOf(h).map(t => '  note, ' + t), '  Manifest: ' + textOf(/<dt>Manifest<\/dt><dd>([\s\S]*?)<\/dd>/.exec(h)[1]), '  results: ' + out.R[i].map((r, k) => ['Main', 'Backup'][k] + ' ' + out.history[i].destResults[k].state).join(', ')]),
    ...notesOf(out.day).map(t => 'Day report note, ' + t), ''].join('\n'));
  return out;
}
const T = 'Verified, no checksum file', STAYS = 'The checksum file is missing; the card stays in.';
const states = (x) => x.history.map(o => o.destResults.map(d => d.state).join()).join(' ');
const wrote = (what, on) => 'The checksum file' + (/ and /.test(what) ? 's' : '') + ' (' + what + ') could not be written on ' + on + '.';

(async () => {
  console.log('\nan ordinary roll is as it was');
  {
    const x = await offloaded('ordinary, one roll', { eject: true });
    eq([x.kind, x.title, x.lead, x.lines], ['verified', 'Verified', '2 copies verified.', []], 'the panel');
    ok(x.note.title === 'S003 verified', 'the notification: ' + x.note.title); ok(/2 copies verified\.$/.test(x.note.body), x.note.body);
    ok(x.ejects === 1 && x.fin.ejected && x.fin.kind === 'verified' && x.fin.verified, 'ejected'); eq(x.verdict, ['ok: Verified'], 'the report is green'); eq(notesOf(x.html[0]), [], 'without a note');
    ok(!('listsMissing' in x.history[0]) && !/checksum file/.test(x.html[0] + x.day), 'nothing about a list in history and reports'); ok(/ascmhl folder at the root of the roll<\/dd>/.test(x.html[0]), 'the row Manifest');
    const y = await offloaded('ordinary, three rolls', { rolls: 3, eject: true });
    ok(y.kind === 'verified' && y.ejects === 1 && y.note.title === '3 rolls on 3 recording dates, verified' && y.s.rows.every(r => r.kind === 'verified' && r.state === 'Verified'), 'three rolls: ' + y.note.title);
  }

  console.log('\none roll, a list that could not be written');
  for (const [what, on, o] of [
    ['ASC MHL', 'Main', { block: [[0, 'Main', 'asc']] }], ['ASC MHL', 'Backup', { block: [[0, 'Backup', 'ro']] }], ['ASC MHL', 'Main and Backup', { block: [[0, 'Main', 'ro'], [0, 'Backup', 'asc']] }],
    ['checksum list', 'Main', { lists: true, block: [[0, 'Main', 'list']] }], ['checksum list', 'Backup', { lists: true, block: [[0, 'Backup', 'list']] }],
    ['ASC MHL and checksum list', 'Main and Backup', { lists: true, block: [[0, 'Main', 'asc'], [0, 'Main', 'list'], [0, 'Backup', 'asc'], [0, 'Backup', 'list']] }],
    ['ASC MHL, MHL and checksum list', 'Main', { lists: true, block: [[0, 'Main', 'asc'], [0, 'Main', 'mhl'], [0, 'Main', 'list']] }],
  ]) {
    const l = what + ', ' + on + ': ', x = await offloaded('one roll, ' + what + ' on ' + on, Object.assign({ eject: true }, o)), t = wrote(what, on), R = x.R[0], roll = x.dn.summary.roll;
    ok(R.every(r => r.success && r.errors === 0) && R.some(r => r.sidecarFailed.length), l + 'the engine calls it a success, as before');
    eq([x.kind, x.title, x.lead, x.lines], ['nolist', T, 'The copies match the card. ' + t, []], l + 'the panel');
    ok(/^2 copies\. Netflix/.test(x.s.copies), l + 'the copies are counted');
    ok(x.note.title === roll + ': ' + T && x.note.body.endsWith('2 copies verified. ' + t), l + 'the notification: ' + x.note.title + ' / ' + x.note.body);
    ok(x.sent.eject === true && x.ejects === 0 && !x.fin.ejected && x.fin.ejectError === STAYS && x.after.includes(STAYS), l + 'not ejected, and the panel says why');
    ok(x.fin.verified === true && x.fin.kind === 'nolist', l + 'main: verified, and the kind beside it');
    eq(x.verdict, ['warn: ' + T], l + 'the report is yellow'); eq(notesOf(x.html[0]), ['warn: ' + T + '. The copies match the card. ' + t], l + 'its note');
    eq(x.count, [{ fails: false, warnings: true, format: false, failed: false }], l + 'no failed file, no "Do not format this card", a warning');
    ok(states(x) === 'Verified,Verified' && x.history[0].listsMissing === t, l + 'the history says Verified for both'); ok(notesOf(x.day).includes('warn: ' + roll + ': ' + t) && !/not verified/.test(textOf(x.day)), l + 'the Day report');
    const m = textOf(/<dt>Manifest<\/dt><dd>([\s\S]*?)<\/dd>/.exec(x.html[0])[1]), asc = /ASC/.test(what);
    eq(m, !asc ? 'ASC MHL, ascmhl folder at the root of the roll' : on === 'Main and Backup' ? 'None, the ASC MHL could not be written' : 'ASC MHL, ascmhl folder at the root of the roll, not on ' + on, l + 'the row Manifest');
    ok(/,[0-9a-f]{16},([0-9a-f]{32},)?verified,verified,/.test(x.csv[0]) === !(asc && on === 'Main and Backup'), l + 'the CSV takes the checksums where they were written');
  }
  {
    const x = await offloaded('one roll, another list on each drive', { lists: true, block: [[0, 'Main', 'asc'], [0, 'Backup', 'list']] });
    ok(x.lead === 'The copies match the card. ' + wrote('ASC MHL', 'Main') + ' ' + wrote('checksum list', 'Backup') && x.fin.ejectError === null, 'another one on each drive: ' + x.lead);
    const y = await offloaded('one roll, one copy', { backup: false, block: [[0, 'Main', 'asc']] });
    eq([y.kind, y.lead, y.lines], ['nolist', 'The copy matches the card. ' + wrote('ASC MHL', 'Main'), ['Verified on one copy. Make a second copy before formatting.']], 'one copy');
    ok(/One verified copy\. Make a second copy/.test(y.html[0]), 'and its report asks for a second one');
  }

  {
    const x = await offloaded('one roll, no ASC MHL, other dates left on the card', { oneDate: true, eject: true, block: [[0, 'Main', 'asc']] });
    ok(x.kind === 'partial' && x.title === T && /^PARTIAL/.test(x.lines[0]) && x.note.body.endsWith(' PARTIAL.') && x.verdict[0] === 'warn: ' + T && x.ejects === 0, 'dates left on the card: the band of PARTIAL, yellow too, and the line');
  }

  console.log('\nseveral rolls');
  {
    const t = wrote('ASC MHL', 'Backup'), x = await offloaded('three rolls, the ASC MHL of the second on Backup', { rolls: 3, eject: true, block: [[2, 'Backup', 'asc']] }), [a, b, c] = x.s.rows.map(r => r.roll);
    eq([x.kind, x.title, x.lead], ['nolist', T, 'The copies match the card. ' + b + ': ' + t], 'the panel, the lead names the roll');
    eq(x.s.rows.map(r => r.kind + ' ' + r.state), ['verified Verified', 'nolist No checksum file', 'verified Verified'], 'the rows');
    ok(x.note.title === a + ' to ' + c + ': ' + T && x.note.body.endsWith('2 copies verified. ' + b + ': ' + t), 'the notification: ' + x.note.title + ' / ' + x.note.body);
    ok(x.ejects === 0 && x.fin.ejectError === STAYS && x.fin.verified === true, 'not ejected: ' + x.fin.ejectError); eq(x.verdict, ['ok: Verified', 'warn: ' + T, 'ok: Verified'], 'the reports');
    ok(states(x) === 'Verified,Verified Verified,Verified Verified,Verified', 'the history'); eq(notesOf(x.day).filter(n => /checksum/.test(n)), ['warn: ' + b + ': ' + t], 'the Day report of that date alone');
    const y = await offloaded('three rolls, the ASC MHL of all on Main', { rolls: 3, block: [[0, 'Main', 'ro']] });
    ok(y.lead === 'The copies match the card. ' + [a, b, c].join(', ') + ': ' + wrote('ASC MHL', 'Main'), 'the same of all is said once: ' + y.lead);
    const z = await offloaded('three rolls, the first without its ASC MHL, the third failed', { rolls: 3, eject: true, block: [[1, 'Main', 'asc']], spoil: 3 });
    ok(z.kind === 'failed' && z.title === 'Failed' && z.lead === 'Do not format this card.' && z.lines.includes(a + ': ' + wrote('ASC MHL', 'Main')), 'a failed roll beats it, the missing file is a line');
    ok(z.note.title === '2 of 3 rolls verified' && z.note.body.includes(a + ' verified, no checksum file, ' + b + ' verified, ' + c + ' failed. Do not format this card. ' + a + ': ' + wrote('ASC MHL', 'Main')), 'the notification: ' + z.note.body);
    ok(z.ejects === 0 && !z.fin.ejected, 'not ejected');
  }

  console.log('\nwhat beats it');
  {
    const t = wrote('ASC MHL', 'Main'), block = [[0, 'Main', 'asc']];
    const d = await offloaded('one roll, a damaged file and no ASC MHL', { eject: true, damaged: true, block });
    ok(d.kind === 'damaged' && d.title === '1 file damaged' && /^Do not format this card\./.test(d.lead) && d.lines.includes(t), 'damaged: the title stays, the missing file is a line');
    ok(d.note.title.endsWith(': 1 file damaged') && d.note.body.includes(t) && /damaged; the card stays in/.test(d.fin.ejectError), 'its notification: ' + d.note.body);
    ok(d.verdict[0] === 'warn: 1 file damaged' && notesOf(d.html[0]).includes('warn: ' + t) && !d.count[0].failed, 'its report');
    const f = await offloaded('one roll, failed and no ASC MHL', { eject: true, spoil: 1, block });
    ok(f.kind === 'failed' && f.lead === 'Do not format this card.' && f.lines.includes(t) && f.note.body.includes('Do not format this card. ' + t), 'failed: ' + f.note.body);
    ok(f.verdict[0] === 'bad: Failed' && /<\/b> 1 file failed; listed below/.test(f.html[0]) && notesOf(f.html[0]).includes('warn: ' + t), 'its report counts one failed file, not two'); ok(states(f) === 'Failed,Verified', 'and the history ' + states(f));
    // The panel's word is not enough: here main finds that the mode did not read the copies back.
    const p = f.page, su = p.get('P').done.run.su, R = [PC.OK_RESULT({ sidecarFailed: ['ASC MHL manifest'] }), PC.OK_RESULT()];
    const s = p.get('summarize')(R, su, { verifyLevel: 'verify' }), v = p.get('withMainVerdict')(s, { verified: false });
    ok(s.kind === 'nolist' && v.kind === 'copied' && v.title === 'Copied, not verified' && v.lines[0] === t, 'main says not verified: copied, not verified, with the line');
    const rolls = [0, 1].map(i => ({ roll: 'S00' + (i + 1), day: DATES[i], dayNo: i + 1, payload: null })), run = (fins, out2) => p.get('summarizeRun')(rolls, out2 || [R, [PC.OK_RESULT(), PC.OK_RESULT()]], su, { verifyLevel: 'verify' }, null, fins);
    const c = run([{ verified: true }, { verified: false }]); ok(c.kind === 'copied' && c.lines.includes('S001: ' + t), 'several, one not verified: copied');
    const h = run([], [R, [PC.STOPPED(), PC.STOPPED()]]); ok(h.kind === 'cancelled' && h.lines.includes('S001: ' + t), 'several, one stopped: stopped');
    ok(run([]).kind === 'nolist', 'and without those: nolist');
  }

  console.log('\nthe words are the same in the panel and in main');
  {
    const page = await PC.withSetup({}), names = ['ASC MHL manifest', 'MHL manifest', 'checksum list', 'something new'], bad = [];
    for (let m = 0; m < 256; m++) {
      const of = (bits) => ({ sidecarFailed: names.filter((_, i) => bits & (1 << i)) }), R = [of(m & 15), of(m >> 4)];
      if (page.get('listsMissing')(R) !== report.listsMissing(R)) bad.push(m);
    }
    eq(bad, [], 'every mix of lists on both drives'); ok(page.get('NOLIST') === report.NOLIST && [1, 2].every(n => page.get('nolistLead')(n, 'x') === report.nolistLead(n, 'x')), 'title and lead');
    const css = fs.readFileSync(path.join(H.ROOT, 'src/renderer/popover/popover.css'), 'utf8');
    ok(/#scr-done\[data-kind="nolist"\]\{--fill:var\(--warn\)/.test(css) && /\.dr-state\.nolist[^{]*\{background:var\(--warn\)/.test(css), 'its color is the yellow one, in the band and in the row');
  }

  console.log('\na note of the engine: the damaged index of a history the card brought');
  {
    const x = await offloaded('one roll, a damaged ASC MHL index on the card', { eject: true, card: { 'ascmhl/ascmhl_chain.xml': 'no index', 'ascmhl/0001_X_2026-12-01_100000Z.mhl': '<hashlist></hashlist>' } }), t = 'The ASC MHL history on this card has a damaged index.';
    ok(x.R[0].some(r => r.notes.some(n => n.code === 'OF-3')), 'the engine notes it');
    ok(x.kind === 'verified' && x.lines.filter(l => l === t).length === 1 && x.ejects === 1, 'a line in the panel, once, and no other kind: ' + x.kind); ok(notesOf(x.html[0]).some(n => n.startsWith('plain: ' + t)), 'a note in the report');
  }

  console.log('\na retry in the full window');
  {
    const W = H.fresh('retry'), at = (...p) => path.join(W, ...p), CARD = { 'DCIM/A.MOV': 'clip one', 'DCIM/B.MOV': 'the second clip' };
    const retry = async (name, block, o) => {
      const x = Object.assign({}, o), root = at(name), drives = ['drive', 'backup'].map(d => path.join(root, d)); drives.forEach(d => fs.mkdirSync(d, { recursive: true }));
      const card = path.join(root, 'R001'); fs.mkdirSync(card); H.card(card, CARD);
      const seen = new Set();
      fs.renameSync = (from, to) => { realRename(from, to); if (!String(from).endsWith('.ingesto-part')) return; const dir = path.dirname(path.dirname(to)), k = drives.findIndex(d => to.startsWith(d));
        if (block && block[0] === k && !seen.has(dir)) { seen.add(dir); BLOCK[block[1]](dir); }
        if (k === 0 && to.endsWith('B.MOV')) { const b = fs.readFileSync(to); b[0] ^= 255; fs.writeFileSync(to, b); } };
      let R; try { R = await call('start-copy', { sources: [{ name: 'R001', path: card, counter: '001' }], destinations: drives.map(p => ({ name: path.basename(p), path: p })),
        options: { mode: 'pro', proAlgo: 'xxh64', proDoubleRead: false, folderTemplate: '{cardname}', skipKeys: [], writeSentinel: false, writeChecksum: true, cksumList: true, cksumMhl: true, ascMhl: true, fileFilter: null } }); } finally { fs.renameSync = realRename; }
      const r = R[0]; if (x.before) x.before(r.destPath);
      const again = () => call('recopy-failed', { sourcePath: card, sourceName: 'R001', destPath: r.destPath, destName: 'drive', destIndex: 0, mode: 'pro', proAlgo: 'xxh64', files: r.failedFiles, destRelMap: r.failedMap, sameCard: r.sameCard, quarantined: r.quarantinedPaths });
      return { first: r, r: await again(), again };
    };
    const good = await retry('good', null); ok(good.first.failedFiles.length === 1 && good.r.success && !good.r.sidecarFailed.length && !good.r.errorList.length, 'nothing was missing: green, as before');
    const a = await retry('asc', [0, 'ro'], { before: (d) => fs.chmodSync(path.join(d, 'ascmhl'), 0o700) });
    ok(a.first.sidecarFailed.join() === 'ASC MHL manifest' && a.r.success && a.r.sidecarFailed.join() === 'ASC MHL manifest' && a.r.errorList.some(e => e.phase === 'sidecar'), 'the ASC MHL still missing: said again, so no green');
    ok(!fs.readdirSync(path.join(a.first.destPath, 'ascmhl')).length, 'and no history of the retried file alone is begun'); ok((await a.again()).sidecarFailed.length === 1, 'a second retry says it too');
    const l = await retry('list', [0, 'list']); ok(l.r.success && l.r.sidecarFailed.join() === 'checksum list', 'the checksum list still missing: said again');
    const b = await retry('other', [1, 'asc']); ok(b.first.sidecarFailed.length === 0 && b.r.success && /^ASC MHL manifest of the copy on /.test(b.r.sidecarFailed.join()), 'missing on the other drive only: said too (' + b.r.sidecarFailed + ')');
    const now = await retry('now', null, { before: (d) => fs.mkdirSync(path.join(d, 'R001.xxh.ingesto-tmp')) });
    ok(now.first.sidecarFailed.length === 0 && now.r.sidecarFailed.join() === 'checksum list', 'a list that cannot be brought up to date is not green either');
  }

  console.log('\nQuit during the damage check');
  {
    let q = ''; MC.answer = async (...a) => { q = offload.quitText('detail'); return realAnswer(...a); };
    const end = ' Quitting now ends the check, and the reports are not written.';
    await offloaded('quit, one roll', { block: [[0, 'Main', 'asc']] }); eq(q, 'The copies are verified, but a checksum file is missing.' + end, 'one roll'); words.push('quit question, a list missing: ' + q);
    await offloaded('quit, three rolls', { rolls: 3, block: [[1, 'Main', 'asc']] }); eq(q, 'The copies are verified, but a checksum file is missing.' + end, 'an earlier roll of the offload');
    await offloaded('quit, ordinary', {}); eq(q, 'The copies are verified.' + end, 'an ordinary roll'); MC.answer = realAnswer;
  }

  if (process.env.WORDS) fs.writeFileSync(process.env.WORDS, words.join('\n') + '\n');
  console.log(`\n${pass} passed, ${fail} failed`);
  H.cleanup();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); H.cleanup(); process.exit(1); });
