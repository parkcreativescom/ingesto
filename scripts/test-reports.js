#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The reports of a roll offloaded from the panel (Offload phase 7b): real
// ingests through the real IPC handler into a project with two destinations,
// then the finish step (src/main/offload-finish.js) with a stand-in PDF
// printer. Checks where every file lands (the day's Reports folder, never the
// roll), the CSV, the roll report, upstream's INGESTO_report.html, the history
// of this computer, the Day report, and what open-report agrees to open.
//
//   node scripts/test-reports.js
//
const fs   = require('fs');
const path = require('path');
const crypto = require('crypto');
const hw   = require('hash-wasm');
process.env.INGESTO_STALL_MS = '3000';   // a silent card is given up after this
const H    = require('./lib/harness');

process.exitCode = 1;          // a test that ends before its last line has failed
setInterval(() => {}, 1000);   // the deadlines of the app do not keep the test alive
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

(async () => {
const { call, handlers, userData, made } = H.loadMain();
const F  = require('../src/main/offload-finish');
const RP = require('../src/main/offload-report');
const UR = require('../src/main/upstream-report');
const LH = require('../src/main/local-history');

const TPL = '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}';
const PROJECT = '20261205_TEST';
const main = path.join(H.fresh('projects'), PROJECT);
const backup = path.join(H.fresh('backup'), PROJECT);
fs.mkdirSync(main, { recursive: true }); fs.mkdirSync(backup, { recursive: true });
const DAYF = '20261205_Day01';
const runDests = [{ path: main, name: PROJECT }, { path: backup, name: PROJECT + ' (Backup)' }];

// Local wall-clock times, as the day filter reads them (04:00 rollover).
const T_DAY1 = new Date(2026, 11, 5, 14, 0, 0), T_DAY2 = new Date(2026, 11, 6, 11, 0, 0);
const card = H.card(H.fresh('card'), {
  'CLIPS/A001C001.MOV': 40000,
  'CLIPS/A001C002.MOV': 30000,
  'CLIPS/A001C003.MOV': 20000,
  'CLIPS/A001.XML': '<clips/>',
  '.DS_Store': 'litter',
});
const at = (rel, t) => fs.utimesSync(path.join(card, rel), t, t);
at('CLIPS/A001C001.MOV', T_DAY1); at('CLIPS/A001C002.MOV', T_DAY1); at('CLIPS/A001C003.MOV', T_DAY2);

const OFFLOAD = { project: PROJECT, day: 1, shootDate: '20261205', camera: 'ARRI ALEXA 35', cameraLetter: 'A', media: 'camera',
  operator: 'Jo Bloggs', role: 'DIT', verifyLabel: 'Verify copies', appName: 'Offload', appVersion: '0.1.0', autoStarted: false };
function start(rollNo, extra) {
  return call('start-copy', {
    sources: [{ name: 'A00' + rollNo, path: card, counter: '00' + rollNo, cameraman: 'Jo Bloggs', camera: 'ARRI ALEXA 35', pp: '', note: '',
                nameRule: 'ascii', shootDate: '20261205', dayNo: 1, camLetter: 'A', rollNo }],
    destinations: runDests,
    options: Object.assign({ mode: 'pro', proAlgo: 'xxh64', proDoubleRead: false, folderTemplate: TPL,
      writeChecksum: true, cksumList: false, cksumMhl: false, ascMhl: true, writeSentinel: false, note: '', copyEmpty: true,
      offload: Object.assign({}, OFFLOAD, { roll: 'A00' + rollNo, damageCheck: false }) }, extra || {}) });   // made-up bytes under clip names
}
function payloadOf(R, roll, extra) {
  return Object.assign({
    results: R, summary: { kind: 'verified', title: 'Verified', lead: '2 copies verified.' },
    project: PROJECT, roll, media: 'camera', dayNo: 1, shootDate: '2026-12-05', camera: 'ARRI ALEXA 35',
    operator: 'Jo Bloggs', role: 'DIT', verifyLevel: 'verify', verifyLabel: 'Verify copies', partialDays: null,
    autoStarted: false, startedAt: Date.now() - 5000, endedAt: Date.now(), source: { path: card, name: 'A00' + roll.slice(-1) }, eject: false,
  }, extra || {});
}
const printed = [], notes = [], ejects = [];
const deps = (extra) => Object.assign({
  userData, runDests, skipKeys: [], mode: 'pro', appVersion: '0.1.0', fontUrl: '',
  printPdf: async (f) => { printed.push(f); return Buffer.from('%PDF-1.4 stand-in for ' + path.basename(f)); },
  notify: (o) => { notes.push(o); return true; },
  eject: async (p) => { ejects.push(p); return { ok: true }; },
}, extra || {});
// Every file under a folder, with its size: what a roll folder holds.
function tree(dir) {
  const out = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(path.relative(dir, p) + ':' + fs.statSync(p).size); } })(dir);
  return out.sort().join('\n');
}
const parseCsv = (t) => t.trim().split('\n').map(l => l.split(','));
// Every file of the card with its size, mtime and contents (sha1), hidden
// files included: what "untouched" means.
function snap(dir) {
  const out = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { const st = fs.statSync(p);
    out.push(path.relative(dir, p) + ':' + st.size + ':' + st.mtimeMs + ':' + crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex')); } } })(dir);
  return out.sort().join('\n');
}
async function xxh64(file) { const x = await hw.createXXHash64(); x.init(); x.update(fs.readFileSync(file)); return x.digest('hex'); }
const cardBefore = snap(card);

console.log('\nthe IPC is registered');
{
  ok(typeof handlers['offload-finish'] === 'function' && typeof handlers['open-report'] === 'function', 'offload-finish and open-report have handlers');
}

console.log('\nfirst roll: one date of two ticked, two destinations');
const R1 = await start(1, { dayFilter: { days: ['2026-12-05'], rolloverHour: 4 } });
const roll1 = path.join(main, DAYF, 'Camera_Media', 'A_CAM', 'A001');
const roll1b = path.join(backup, DAYF, 'Camera_Media', 'A_CAM', 'A001');
ok(R1.length === 2 && R1.every(r => r.success && r.partial) && R1[0].relFolder === DAYF + '/Camera_Media/A_CAM/A001',
   'the engine wrote A001, PARTIAL, on both destinations (' + R1.map(r => r.relFolder || r.refusalCode).join(', ') + ')');
const before1 = tree(roll1), before1b = tree(roll1b);
const out1 = await F.finishRoll(payloadOf(R1, 'A001', { partialDays: ['2026-12-05'] }), deps());
ok(out1.errors.length === 0, 'no errors' + (out1.errors.length ? ': ' + out1.errors.join(' | ') : ''));
const rep = path.join(main, DAYF, 'Reports'), repb = path.join(backup, DAYF, 'Reports');
const r = out1.reports;
ok(r.rollHtml && path.dirname(r.rollHtml) === rep && /^A001_\d{8}_\d{6}\.html$/.test(path.basename(r.rollHtml)), 'roll HTML in <project>/<day>/Reports (' + r.rollHtml + ')');
ok(r.rollCsv && path.dirname(r.rollCsv) === rep && r.rollCsv.endsWith('.csv'), 'roll CSV there too');
ok(r.rollPdf && path.dirname(r.rollPdf) === rep && r.rollPdf.endsWith('.pdf'), 'roll PDF there too');
ok(r.dayHtml === path.join(rep, DAYF + '_report.html') && r.dayPdf === path.join(rep, DAYF + '_report.pdf'), 'Day report HTML and PDF there too');
ok(r.projectReport === path.join(main, 'INGESTO_report.html'), 'INGESTO_report.html at the project root');
const names1 = fs.readdirSync(rep).sort();
ok(names1.join() === fs.readdirSync(repb).sort().join() && names1.length === 5, 'the backup has the same five reports (' + names1.join(', ') + ')');
ok(fs.existsSync(path.join(backup, 'INGESTO_report.html')), 'and its own INGESTO_report.html');
ok(fs.readFileSync(r.rollPdf).equals(fs.readFileSync(path.join(repb, path.basename(r.rollPdf)))), 'the same PDF bytes on both destinations');
ok(printed.length === 2 && printed[0] === r.rollHtml && printed[1] === r.dayHtml, 'the PDFs are printed once each, from the HTML written on Main');
ok(tree(roll1) === before1 && tree(roll1b) === before1b, 'nothing was written inside either roll folder');
ok(!/\.(html|csv|pdf)$/m.test(tree(roll1).replace(/:\d+$/gm, '')), 'no report file in the roll folder');
ok(snap(card) === cardBefore && cardBefore.split('\n').length === 5, 'the card is untouched (names, sizes, dates and contents)');

console.log('\nthe CSV');
{
  const rows = parseCsv(fs.readFileSync(r.rollCsv, 'utf8'));
  ok(rows[0].join(',') === 'path,size,modified,xxHash64BE,Main state,Backup state,skipped', 'header: ' + rows[0].join(','));
  const copied = R1[0].fileList.map(f => f.path).sort();
  ok(rows.length - 1 === copied.length && copied.length === 3, 'one row per copied file (' + (rows.length - 1) + ' rows, ' + copied.length + ' copied)');
  const own = await Promise.all(rows.slice(1).map(c => xxh64(path.join(card, c[0]))));
  ok(rows.slice(1).every((c, k) => /^[0-9a-f]{16}$/.test(c[3]) && c[3] === own[k]), 'every row carries the xxHash64 of its file, hashed here from the card');
  ok(rows.slice(1).every(c => c[4] === 'verified' && c[5] === 'verified' && c[6] === 'no'), 'verified on Main and Backup, not skipped');
  ok(rows.slice(1).every(c => Number(c[1]) === fs.statSync(path.join(roll1, c[0])).size), 'sizes match the copies');
  const c1 = rows.find(c => c[0] === 'CLIPS/A001C001.MOV');
  ok(c1 && new Date(c1[2]).getTime() === Math.floor(T_DAY1.getTime() / 1000) * 1000, 'modified is the recording date (' + (c1 && c1[2]) + ')');
  ok(!rows.some(c => /\.DS_Store|A001C003/.test(c[0])), 'no hidden file and no file from the unticked date');
}

console.log('\nthe roll report');
{
  const html = fs.readFileSync(r.rollHtml, 'utf8');
  for (const [what, s] of [['project', PROJECT], ['Shooting Day', 'Shooting Day 1'], ['the roll', 'A001'], ['operator', 'Jo Bloggs'], ['role', 'DIT'],
    ['verification level', 'Verify copies'], ['algorithm', 'xxHash64BE'], ['hidden files line', RP.HIDDEN_LINE], ['PARTIAL', 'PARTIAL'],
    ['the CSV name', path.basename(r.rollCsv)], ['the manifest', 'ASC MHL']]) ok(html.includes(s), 'names ' + what);
  ok(!/<script/i.test(html), 'no script in the page');
}

console.log("\nupstream's report of the drive and the history");
{
  const ex = UR.readExisting(main);
  ok(!ex.unreadable && ex.records.length === 1 && ex.records[0].n === 'A001', 'readExisting gives the roll as record n (' + (ex.records[0] && ex.records[0].n) + ')');
  ok(ex.records[0].folder === DAYF + '/Camera_Media/A_CAM/A001', 'with the roll folder');
  const H1 = LH.readEntries(userData);
  const o = H1[0] && H1[0].rec.offload;
  ok(out1.historyAdded && H1.length === 1 && o, 'one history entry with rec.offload');
  ok(o && o.project === PROJECT && o.roll === 'A001' && o.dayFolder === DAYF && o.shootDate === '2026-12-05' && String(o.dayNo) === '1'
     && o.cameraLetter === 'A' && o.media === 'camera' && o.partial === true, 'rec.offload: project, roll, day, letter, media, PARTIAL');
  ok(o && JSON.stringify(o.destResults) === JSON.stringify([{ name: 'Main', state: 'Verified' }, { name: 'Backup', state: 'Verified' }]), 'rec.offload.destResults');
  ok(H1[0].dests.map(d => d.path).join() === [main, backup].join(), 'the entry names both project folders');
  ok(H1[0].rec.n === 'A001' && H1[0].rec.folder === ex.records[0].folder, 'the same record as the drive report');
}

console.log('\nthe notification and the eject');
{
  ok(out1.notified && notes.length === 1 && notes[0].title === 'A001 verified', 'title: ' + (notes[0] && notes[0].title));
  ok(notes[0] && notes[0].body.includes(PROJECT) && notes[0].body.includes('Shooting Day 1') && notes[0].body.includes('2 copies verified'), 'body: ' + (notes[0] && notes[0].body));
  ok(ejects.length === 0 && !out1.ejected, 'no eject when not asked');
}

console.log('\nsecond roll: copy only what is new, the Day report');
{
  const st = fs.statSync(path.join(card, 'CLIPS/A001C001.MOV'));
  const skipKeys = ['CLIPS/A001C001.MOV|' + st.size + '|' + Math.floor(st.mtimeMs / 1000)];
  const R2 = await start(2, { skipKeys });
  ok(R2.every(x => x.success && !x.partial && x.skippedFiles === 1), 'A002 written, one file skipped (' + R2.map(x => x.relFolder + ' ' + x.skippedFiles).join(', ') + ')');
  const out2 = await F.finishRoll(payloadOf(R2, 'A002', { eject: true }), deps({ skipKeys }));
  ok(out2.errors.length === 0, 'no errors' + (out2.errors.length ? ': ' + out2.errors.join(' | ') : ''));
  ok(!out2.ejected && /Not a card/.test(out2.ejectError || '') && ejects.length === 0, 'a source outside /Volumes is never ejected (' + out2.ejectError + ')');
  const rows = parseCsv(fs.readFileSync(out2.reports.rollCsv, 'utf8'));
  const sk = rows.find(c => c[0] === 'CLIPS/A001C001.MOV');
  ok(sk && sk[6] === 'yes' && sk[4] === 'already offloaded' && sk[1] === String(st.size), 'the skipped file is a row with skipped = yes');
  ok(rows.filter(c => c[6] === 'no').length === 3, 'and the three copied files are rows too');
  const html = fs.readFileSync(out2.reports.rollHtml, 'utf8');
  ok(html.includes('1 already offloaded') && !html.includes('PARTIAL'), 'the roll report says 1 already offloaded, not PARTIAL');
  const day = fs.readFileSync(out2.reports.dayHtml, 'utf8');
  ok((day.match(/<td><b>A00[12]<\/b>/g) || []).length === 2 && day.indexOf('A001') < day.indexOf('A002'), 'the Day report lists two rolls, in order');
  {
    const rep = (o) => /class="verdict ([a-z]*)"/.exec(RP.rollReportHtml(Object.assign({ project: 'P', roll: 'A001', results: [], verdict: { kind: 'verified', title: 'Verified' } }, o)))[1];
    ok(rep({}) === 'ok' && rep({ partial: true }) === 'warn' && rep({ partialDays: ['2026-12-06'] }) === 'warn', 'a verdict with media left on the card does not look like one that is safe to format');
    ok(rep({ partial: true, split: { rolls: [{ day: '2026-12-06', roll: 'A001' }, { day: '2026-12-07', roll: 'A002' }], leftOnCard: [] } }) === 'ok' && rep({ split: { rolls: [{ day: '2026-12-06', roll: 'A001' }], leftOnCard: ['2026-12-07'] } }) === 'warn', 'every date in a roll: verified; one left: not');
  }
  {
    const where = '/Volumes/RAID/A & B <x>/20261222_Day04/Camera_Media/A_CAM/A003';
    const doc = RP.rollReportHtml({ project: 'P', roll: 'A003', results: [{ success: true, destPath: where }], destinations: [{ role: 'Main' }], verdict: { kind: 'verified', title: 'Verified' } });
    const cell = (/<td>Main<\/td><td class="mono">([\s\S]*?)<\/td>/.exec(doc) || [])[1] || '';
    const parts = [...cell.matchAll(/<span class="part">([^<]*)<\/span>/g)].map(m => m[1]);
    ok(parts[parts.length - 1] === 'A003' && parts.includes('20261222_Day04/') && parts.includes('A &amp; B &lt;x&gt;/'), 'the folder of a copy: every folder and the roll in one piece, escaped: ' + parts.join(' '));
    ok(cell.replace(/<[^>]*>/g, '') === where.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;'), 'and nothing between the pieces: the text is the path as it is');
    ok(/\.mono \.part\{[^}]*display:inline-block;max-width:100%/.test(doc), 'a piece breaks only when it is longer than the line');
  }
  for (const [what, doc] of [['roll', html], ['Day', day]]) {
    const paper = (/--paper:(#[0-9A-Fa-f]{6})/.exec(doc) || [])[1], sheet = (/@page\{([^}]*)\}/.exec(doc) || [])[1] || '';
    ok(!!paper && sheet.split(';').includes('background:' + paper), 'the ' + what + ' report\'s sheet has the paper colour to its edge, margins too (7f, V5)');
  }
  ok(day.includes('<dt>Rolls</dt><dd>2</dd>') && day.includes('PARTIAL'), 'with the count and the PARTIAL roll marked');
  ok(fs.readFileSync(path.join(repb, DAYF + '_report.html'), 'utf8') === day, 'the same Day report on the backup');
  ok(UR.readExisting(main).records.map(x => x.n).join() === 'A001,A002', 'INGESTO_report.html holds both rolls');
  ok(LH.readEntries(userData).length === 2, 'two history entries');
  ok(fs.readdirSync(rep).length === 8, 'Reports: two rolls of three files, one Day report of two');
}

console.log('\nwhat finish refuses');
{
  const R = await start(3);
  const before = tree(main);
  const o1 = await F.finishRoll(payloadOf(R, 'A003'), deps({ runDests: [{ path: H.fresh('elsewhere'), name: 'X' }] }));
  ok(o1.errors.some(e => /not a destination/.test(e)) && !o1.reports.rollHtml && tree(main) === before, 'a destination the run did not have gets nothing');
  ok(o1.errors.some(e => /no report and no history entry were written for A003/.test(e)) && !o1.historyAdded, 'and the Done screen is told that no report and no history entry were written');
  const o2 = await F.finishRoll(payloadOf(R, '../A003'), deps());
  ok(o2.errors.length === 1 && !o2.reports.rollHtml && tree(main) === before, 'a roll name that is not a file name: nothing written');
  const flat = R.map(x => Object.assign({}, x, { relFolder: '' }));
  const o3 = await F.finishRoll(payloadOf(flat, 'A003'), deps());
  ok(o3.errors.some(e => /no project folder/.test(e)) && tree(main) === before, 'a roll at the root of a destination: nothing written (its Reports would be inside it)');
  const o4 = await F.finishRoll(null, {});
  ok(Array.isArray(o4.errors) && o4.errors.length === 1, 'a missing payload is an error, not a throw');
  const fails = deps({ printPdf: async () => { throw new Error('no printer'); } });
  const o5 = await F.finishRoll(payloadOf(R, 'A003', { summary: { kind: 'failed', title: 'Failed' }, eject: true }), fails);
  ok(o5.reports.rollHtml && !o5.reports.rollPdf && o5.errors.some(e => /Roll PDF: no printer/.test(e)), 'a PDF that fails is an error; the HTML is still written');
  ok(!o5.ejected && /verified/.test(o5.ejectError || ''), 'a run that is not verified is not ejected');
  ok(notes[notes.length - 1].title === 'A003: Failed' && /Do not format/.test(notes[notes.length - 1].body), 'its notification: ' + notes[notes.length - 1].title);
}

console.log('\nopen-report');
{
  ok(await call('open-report', r.rollPdf) === true, 'opens a report it wrote');
  ok(await call('open-report', path.join(roll1, 'CLIPS', 'A001C001.MOV')) === false, 'refuses a clip');
  const stranger = path.join(rep, 'not-ours.html');
  fs.writeFileSync(stranger, '<p>written by someone else</p>');
  ok(fs.existsSync(stranger) && await call('open-report', stranger) === false, 'refuses a file in Reports that it did not write');
  ok(await call('open-report', path.join(rep, '..', 'Reports', path.basename(r.rollPdf))) === true, 'the same report through another spelling of its path opens');
  ok(await call('open-report', 42) === false && await call('open-report', '') === false, 'refuses what is not a path');
}

console.log('\nthrough the IPC: the last run is the one main.js started');
{
  const R = await start(4);
  const o = await call('offload-finish', payloadOf(R, 'A004'));
  ok(o.reports.rollHtml && path.dirname(o.reports.rollHtml) === rep, 'the roll report is written for the destinations of the run');
  ok(o.errors.some(e => /PDF/.test(e)) && !o.reports.rollPdf, 'the stand-in window cannot print: the PDF is an error, nothing more');
  ok(made.notifications.length === 1 && made.notifications[0].title === 'A004 verified' && made.notifications[0].silent === false, 'a macOS notification with sound');
}

console.log('\na mode that does not read the copies back is never "verified"');
{
  const nH = LH.readEntries(userData).length;
  const R = await start(5, { mode: 'fast' });
  ok(R.every(x => x.success), 'A005 written in Copy only mode');
  // A failed run (Backup failed on one file) whose level does not verify,
  // with a renderer that claims a verifying level: main goes by the mode.
  const Rb = R.map((x, k) => k === 1 ? Object.assign({}, x, { success: false, errors: 1, failedFiles: [x.fileList[0].path],
    fileList: x.fileList.slice(1), errorList: [{ file: x.fileList[0].path, error: 'stand-in failure' }] }) : x);
  const o = await F.finishRoll(payloadOf(Rb, 'A005', { summary: { kind: 'failed', title: 'Failed' }, verifyLevel: 'verify' }), deps({ mode: 'fast' }));
  ok(o.errors.length === 0, 'no errors' + (o.errors.length ? ': ' + o.errors.join(' | ') : ''));
  const html = fs.readFileSync(o.reports.rollHtml, 'utf8');
  const destTable = html.slice(html.indexOf('<h2>Destinations</h2>'), html.indexOf('</table>', html.indexOf('<h2>Destinations</h2>')));
  ok(!/Verified/.test(destTable) && /Copied, not verified/.test(destTable) && /Failed/.test(destTable), 'roll report: Main copied, not verified; Backup failed');
  const rows = parseCsv(fs.readFileSync(o.reports.rollCsv, 'utf8')).slice(1);
  ok(rows.length && !rows.some(c => /verified/.test(c[4] + c[5])), 'CSV: no file is verified anywhere');
  ok(rows.every(c => c[4] === 'copied') && rows.filter(c => c[5] === 'failed').length === 1, 'CSV: copied on Main, the one failure on Backup');
  const e = LH.readEntries(userData).slice(-1)[0];
  ok(LH.readEntries(userData).length === nH + 1 && JSON.stringify(e.rec.offload.destResults) === JSON.stringify([{ name: 'Main', state: 'Copied, not verified' }, { name: 'Backup', state: 'Failed' }]),
     'the history says the same as the reports');
  const o2 = await F.finishRoll(payloadOf(R, 'A005', { verifyLevel: 'verify' }), deps({ mode: undefined }));
  ok(!/Verified</.test(fs.readFileSync(o2.reports.rollHtml, 'utf8').split('<h2>Destinations</h2>')[1].split('</table>')[0]) && /cop(y|ies), not verified\./.test(notes[notes.length - 1].body),
     'no run mode known to main: nothing is called verified, whatever the renderer says (' + notes[notes.length - 1].body + ')');
  ok(!/class="verdict ok">Verified/.test(fs.readFileSync(o2.reports.rollHtml, 'utf8')) && notes[notes.length - 1].title === 'A005: Copied, not verified', 'nor in the header or the notification title (' + notes[notes.length - 1].title + ')');
  ok(/report written/.test(html.split('</header>')[0]) && html.split('</header>')[0].includes('Offload 0.1.0'), 'the header names the app, its version and the time');
}

console.log('\nthe Day report: a full window ingest, and the history switched off');
{
  const camB = path.join(main, DAYF, 'Camera_Media');
  fs.mkdirSync(path.join(camB, 'B_CAM', 'B001'), { recursive: true });
  const fwRec = { n: '001', card: 'B001', folder: 'B_CAM/B001', rclass: 'r-ok', modeClass: 'm-pro', result: 'OK', files: 7, bytes: 7000, cam: 'Sony VENICE', date: '05.12.2026 15:00', fileList: [] };
  const other = H.fresh('otherproject');
  ok(LH.append(userData, [
    { ts: Date.now() - 1000, rec: fwRec, dests: [{ name: 'Shuttle', path: camB }, { name: 'Elsewhere', path: other }] },
    { ts: Date.now() - 900, rec: Object.assign({}, fwRec, { n: '002', card: 'C001', folder: DAYF + '/C001' }), dests: [{ name: 'Elsewhere', path: other }] },
  ]) !== false, 'two full window entries in the history: one in this project, one elsewhere');
  const nH = LH.readEntries(userData).length;
  const R = await start(6);
  const o = await F.finishRoll(payloadOf(R, 'A006'), deps({ historyLocal: false }));
  ok(o.errors.length === 0, 'no errors' + (o.errors.length ? ': ' + o.errors.join(' | ') : ''));
  ok(!o.historyAdded && LH.readEntries(userData).length === nH && o.notes.some(t => /history on this computer is off/.test(t)), 'history off: nothing appended, and the Done screen says so');
  const day = fs.readFileSync(o.reports.dayHtml, 'utf8');
  ok(day.includes('<td><b>A006</b>'), 'the Day report still lists this roll');
  const row = (day.split('<td><b>001</b>')[1] || '').split('</tr>')[0];
  ok(row.includes('Main: <span class="ok">Verified</span>') && /<td class="n">1<\/td>/.test(row), 'the full window roll in a subfolder of the project: Main, verified, one copy');
  ok(!day.includes('<td><b>002</b>'), 'the full window roll of another project is left out');
  const perDest = day.split('<h2>Per destination</h2>')[1];
  const mainRow = (perDest.split('<td>Main</td>')[1] || '').split('</tr>')[0];
  ok(/<td class="n">(\d+)<\/td>/.test(mainRow) && Number(/<td class="n">(\d+)<\/td>/.exec(mainRow)[1]) >= 7, 'and it counts in the totals per destination');
  ok(F.historyLocalOn(H.fresh('prefs-none')) === true, 'no preferences file: the history is on');
  const pd = H.fresh('prefs-off'); fs.writeFileSync(path.join(pd, 'ingesto-prefs.json'), JSON.stringify({ historyLocal: false }));
  ok(F.historyLocalOn(pd) === false, 'historyLocal false in ingesto-prefs.json: off');
}

console.log('\nthe Day report: main copies on two drives');
{
  const E = (roll, root, o) => Object.assign({ ts: Date.now() + Number(roll.slice(1)), dests: [{ name: PROJECT, path: root + '/' + PROJECT }, { name: PROJECT + ' (Backup)', path: '/Volumes/BACKUP/' + PROJECT }],
    rec: { n: roll, files: 1, bytes: 1000, cam: 'Sony FX3', rclass: 'r-ok', offload: { roll, cameraLetter: 'A', destResults: [{ name: 'Main', state: 'Verified' }, { name: 'Backup', state: 'Verified' }] } } }, o || {});
  const page = (entries) => RP.dayReportHtml({ project: PROJECT, dayFolder: DAYF, shootDate: '2026-12-05', dayNo: 1, entries, now: 1 });
  const per = (x) => x.split('<h2>Per destination</h2>')[1], rows = (x) => x.split('<h2>Per camera</h2>')[0];
  const RAID = '/Volumes/RAID/FOOTAGE', SH = '/Volumes/SHUTTLE/FOOTAGE';
  const same = page([E('A001', RAID), E('A002', RAID + '/')]);
  ok(!/Main \(/.test(same) && (rows(same).match(/Main: <span/g) || []).length === 2 && /<td>Main<\/td><td class="n">2/.test(per(same)), 'all in one folder: "Main", as before');
  const two = page([E('A001', RAID), E('A002', SH), E('A003', '/Users/x/FOOTAGE')]);
  ok(['RAID', 'SHUTTLE', 'this Mac'].every(n => rows(two).includes('Main (' + n + '): <span') && per(two).includes('<td>Main (' + n + ')</td><td class="n">1')), 'on several: Main (RAID), Main (SHUTTLE), Main (this Mac), in the rows and per destination');
  ok(!/<td>Main<\/td>/.test(per(two)) && /<td>Backup<\/td><td class="n">3/.test(per(two)) && !/Backup \(/.test(two), 'the backup keeps its name');
  // Nothing was written on Main: the only folder in the entry is the backup's.
  const none = E('A004', RAID); none.dests.shift(); none.rec.offload.destResults[0].state = 'Not started';
  const lone = page([E('A001', RAID), none]);
  ok(!/Main \(/.test(lone), 'a roll without a main copy: the backup folder is not taken for the main one');
}

console.log('\na drive that goes away during the copy, and the other choice for the main drive');
{
  // Two projects folders of the same project: RAID goes, SHUTTLE is used next.
  const base = fs.realpathSync(H.fresh('choices')), raid = path.join(base, 'RAID', PROJECT), shuttle = path.join(base, 'SHUTTLE', PROJECT);
  const ud = H.fresh('choices-ud'), REL = DAYF + '/Camera_Media/A_CAM/';
  const R = (roots, roll, o) => roots.map(x => Object.assign({ success: true, errors: 0, errorList: [], destPath: path.join(x, REL + roll), relFolder: REL + roll, totalFiles: 1, totalBytes: 10, fileList: [] }, o || {}));
  const made = (rs) => { rs.forEach(x => fs.mkdirSync(x.destPath, { recursive: true })); return rs; };
  const D = (roots, o) => deps(Object.assign({ userData: ud, runDests: roots.map((x, i) => ({ path: x, name: PROJECT + (i ? ' (Backup)' : '') })), mainRoots: [path.dirname(raid), path.dirname(shuttle)] }, o || {}));
  const last = () => LH.readEntries(ud).slice(-1)[0];
  const FAILED = { summary: { kind: 'failed', title: 'Failed', lead: '' } };
  const gone = R([raid], 'A001', { success: false, errors: 1, errorList: [{ file: 'x', error: 'ENOENT' }] });
  let o = await F.finishRoll(payloadOf(gone, 'A001', FAILED), D([raid]));
  ok(o.historyAdded && !o.reports.rollHtml && o.errors.some(e => /is not there/.test(e)) && !fs.existsSync(raid), 'the drive is gone: no report and nothing made there, but the line in the history');
  ok(last().rec.offload.roll === 'A001' && last().rec.offload.dayFolder === DAYF && last().dests[0].path === raid && last().rec.offload.destResults[0].state === 'Failed' && last().rec.offload.shootDate === '2026-12-05' && last().rec.rclass !== 'r-ok', 'it says Failed, with the roll, date, Shooting Day and folder it was started with');
  o = await F.finishRoll(payloadOf(made(R([raid], 'A002', { success: false, canceled: true })).concat(), 'A002', { summary: { kind: 'cancelled', title: 'Stopped' } }), D([raid]));
  ok(last().rec.offload.destResults[0].state === 'Stopped', 'a stopped one says Stopped');
  // The backup is still there: the line names both folders, the main one first.
  const bk = path.join(base, 'BACKUP', PROJECT), both = R([path.join(base, 'AWAY', PROJECT)], 'A003', { success: false, errors: 1 }).concat(made(R([bk], 'A003')));
  o = await F.finishRoll(payloadOf(both, 'A003', FAILED), D([path.join(base, 'AWAY', PROJECT), bk]));
  ok(o.historyAdded && last().dests.map(x => x.path).join() === [path.join(base, 'AWAY', PROJECT), bk].join() && fs.existsSync(path.join(bk, DAYF, 'Reports')), 'the main drive gone, the backup there: reports on the backup, both folders in the history');
  const n = LH.readEntries(ud).length;
  o = await F.finishRoll(payloadOf(R([raid], 'A004', { refused: true, success: false }), 'A004', FAILED), D([raid]));
  ok(!o.historyAdded && LH.readEntries(ud).length === n, 'a roll the engine refused gets none');
  o = await F.finishRoll(payloadOf(gone, 'A001', FAILED), D([raid], { historyLocal: false }));
  ok(!o.historyAdded && LH.readEntries(ud).length === n && o.notes.length === 1 && !/Day report/.test(o.notes[0]), 'nor does one with the history switched off, and that is said');
  // The Day report on SHUTTLE: a full window ingest on RAID, the choice not used, is of the day too.
  LH.append(ud, [{ ts: Date.now() - 5000, rec: { n: 'B001', card: 'B001', folder: DAYF + '/Camera_Media/B_CAM/B001', rclass: 'r-ok', modeClass: 'm-pro', result: 'OK', files: 7, bytes: 7000, cam: 'Sony VENICE', fileList: [] }, dests: [{ name: 'RAID', path: raid }] }]);
  const day = async (roots) => fs.readFileSync((await F.finishRoll(payloadOf(made(R([shuttle], 'A005')), 'A005'), D([shuttle], roots))).reports.dayHtml, 'utf8');
  ok(!(await day({ mainRoots: [] })).includes('<b>B001</b>'), 'one choice: the full window ingest elsewhere is not listed, as before');
  ok((await day()).includes('<b>B001</b>'), 'two choices: it is');
  // The project in another spelling on the other drive: its rolls count for the numbers, and for the Day report (6c, M10).
  const low = path.join(fs.realpathSync(H.fresh('raid-low')), PROJECT.toLowerCase()); fs.mkdirSync(low, { recursive: true });
  const D2 = (root, project) => deps({ userData: ud, runDests: [{ path: root, name: project }], mainRoots: [path.dirname(low), path.dirname(shuttle)], fontUrl: '' });
  LH.append(ud, [{ ts: Date.now() - 4000, rec: { n: 'C001', card: 'C001', folder: DAYF + '/Camera_Media/C_CAM/C001', rclass: 'r-ok', modeClass: 'm-pro', result: 'OK', files: 7, bytes: 7000, cam: 'Sony VENICE', fileList: [] }, dests: [{ name: 'LOW', path: low }] }]);
  await F.finishRoll(payloadOf(made(R([low], 'A006')), 'A006', { project: PROJECT.toLowerCase() }), D2(low, PROJECT.toLowerCase()));
  const spelt = fs.readFileSync((await F.finishRoll(payloadOf(made(R([shuttle], 'A007')), 'A007'), D2(shuttle, PROJECT))).reports.dayHtml, 'utf8');
  ok(PROJECT !== PROJECT.toLowerCase() && ['A005', 'A006', 'A007', 'C001'].every(x => spelt.includes('<b>' + x + '</b>')), 'the project in capitals on one drive and not on the other: one day, the rolls of both, the full window\'s too');
}

console.log('\nMD5 beside xxHash64');
{
  // Manifests as the engine writes them, with <md5> in front of <xxh64> (the schema's order).
  const md5of = (rel) => crypto.createHash('md5').update(fs.readFileSync(path.join(card, rel))).digest('hex');
  const addMd5 = (rollDir, which) => {
    const dir = path.join(rollDir, 'ascmhl'), f = path.join(dir, fs.readdirSync(dir).filter(n => n.endsWith('.mhl')).sort().pop());
    let n = 0;
    const xml = fs.readFileSync(f, 'utf8').replace(/(<path\b[^>]*>)([^<]*)(<\/path>\s*)(<xxh64 )/g, (all, a, rel, b, c) => (which(rel) ? (n++, a + rel + b + `<md5 action="original" hashdate="2026-12-05T14:00:00Z">${md5of(rel)}</md5>\n      ` + c) : all));
    fs.writeFileSync(f, xml); return n;
  };
  const ud = H.fresh('userdata-md5'), D = () => deps({ userData: ud });
  const folder = (roll) => path.join(main, DAYF, 'Camera_Media', 'A_CAM', roll);
  const row = (o) => (/<dt>Checksum<\/dt><dd>([^<]*)<\/dd>/.exec(fs.readFileSync(o.reports.rollHtml, 'utf8')) || [])[1];
  const csvOf = (o) => parseCsv(fs.readFileSync(o.reports.rollCsv, 'utf8'));
  const states = (rows, at) => rows.slice(1).every(c => c[at] === 'verified' && c[at + 1] === 'verified' && c[at + 2] === 'no');

  const R7 = await start(7), old = await F.finishRoll(payloadOf(R7, 'A007'), D()), was = csvOf(old);
  ok(was[0].join() === 'path,size,modified,xxHash64BE,Main state,Backup state,skipped' && row(old) === 'xxHash64BE' && states(was, 4), 'a roll with xxHash64 only: the CSV and the row Checksum as before (' + row(old) + ')');
  ok([...RP.manifestHashes(folder('A007')).values()].every(x => x.algo === 'xxh64' && /^[0-9a-f]{16}$/.test(x.hash) && x.md5 === ''), 'and its manifest reads as before');

  const st = fs.statSync(path.join(card, 'CLIPS/A001C002.MOV')), skipKeys = ['CLIPS/A001C002.MOV|' + st.size + '|' + Math.floor(st.mtimeMs / 1000)];
  const R8 = await start(8, { skipKeys }), n = addMd5(folder('A008'), () => true);
  const both = await F.finishRoll(payloadOf(R8, 'A008'), deps({ userData: ud, skipKeys })), rows = csvOf(both), done = rows.filter(c => c[7] === 'no');
  ok(rows[0].join() === 'path,size,modified,xxHash64BE,MD5,Main state,Backup state,skipped', 'a roll with both: ' + rows[0].join());
  const xx = await Promise.all(done.map(c => xxh64(path.join(card, c[0]))));
  ok(n === 3 && done.length === 3 && done.every((c, i) => c[3] === xx[i] && c[4] === md5of(c[0])), 'each hash under its own name, both worked out here from the card');
  ok(rows.every(c => c.length === 8) && done.every(c => c[5] === 'verified' && c[6] === 'verified') && rows.filter(c => c[7] === 'yes').map(c => c.slice(3).join()).join(';') === ',,already offloaded,already offloaded,yes', 'the states stay under their names, and a skipped file has neither hash');
  ok(row(both) === 'xxHash64BE and MD5', 'the row Checksum: ' + row(both));

  const R9 = await start(9); addMd5(folder('A009'), (rel) => rel !== 'CLIPS/A001C003.MOV');
  const some = await F.finishRoll(payloadOf(R9, 'A009'), D()), part = csvOf(some);
  ok(part.find(c => c[0] === 'CLIPS/A001C003.MOV')[4] === '' && part.slice(1).filter(c => c[4]).length === 3 && states(part, 5) && row(some) === 'xxHash64BE and MD5 (MD5 for 3 of 4 files)', 'one file without its MD5: an empty cell, and the report says it (' + row(some) + ')');

  const day = fs.readFileSync(some.reports.dayHtml, 'utf8');
  ok(!old.errors.concat(both.errors, some.errors).length && ['A007', 'A008', 'A009'].every(x => day.includes('<b>' + x + '</b>')) && !/not verified/.test(day), 'a Day with old and new rolls: the Day report lists them all as verified');
  ok(!tree(main).split('\n').some(f => /\.md5:/.test(f)), 'no .md5 list anywhere');

  // By name, in either order; a manifest with MD5 alone has it as its one hash.
  const lone = H.fresh('md5-order'), hx = '0123456789abcdef', m5 = 'd41d8cd98f00b204e9800998ecf8427e';
  fs.mkdirSync(path.join(lone, 'ascmhl'));
  const file = (rel, inner) => `<hash><path size="5" lastmodificationdate="x">${rel}</path>${inner}</hash>`, X = `<xxh64 action="original">${hx}</xxh64>`, M = `<md5 action="original">${m5}</md5>`;
  fs.writeFileSync(path.join(lone, 'ascmhl', '0001_a.mhl'), '<hashes>' + file('a &amp; b', M + X) + file('b', X + M) + file('c', M) + file('d', X) + '</hashes>');
  const got = RP.manifestHashes(lone), say = (k) => { const x = got.get(k); return x && [x.algo, x.hash, x.md5, x.size].join(); };
  ok(say('a & b') === ['xxh64', hx, m5, 5].join() && say('b') === say('a & b') && say('c') === ['md5', m5, '', 5].join() && say('d') === ['xxh64', hx, '', 5].join(), 'the hashes of a file are read by name, never by place');
}

console.log('\ndamaged files on the card');
{
  // The answer of the check as main holds it, made here.
  const check = (o) => Object.assign({ files: 3, checked: 3, whole: { MOV: 2 }, start: {}, noend: {}, unknown: {}, unknownFiles: [], damaged: [], known: [], sameContent: [], readAgain: [], models: [], left: 0, skipped: false, failed: false }, o);
  const C1 = 'CLIPS/A001C001.MOV', C2 = 'CLIPS/A001C002.MOV', C3 = 'CLIPS/A001C003.MOV';
  const bad = (p, what, o) => Object.assign({ path: p, size: 1, mtime: 1, kind: 'MOV', what, card: 'same', copy: 'Main' }, o || {});
  const ud = H.fresh('userdata-damage');
  const go = async (R, roll, damage, over, d) => {
    const nN = notes.length, nE = ejects.length;
    const o = await F.finishRoll(payloadOf(R.map(r => Object.assign({}, r, { sourcePath: '/Volumes/DAMAGED' })), roll, Object.assign({ eject: true, source: { path: '/Volumes/DAMAGED', name: roll, print: 'same' } }, over || {})),
      deps(Object.assign({ userData: ud, damage, mounted: async () => true, cardPrint: async () => 'same' }, d || {})));
    const at = (k) => (o.reports[k] ? fs.readFileSync(o.reports[k], 'utf8') : '');
    return { o, html: at('rollHtml'), day: at('dayHtml'), csv: parseCsv(at('rollCsv')), note: notes[nN] || {}, ejected: ejects.length > nE, hist: (LH.readEntries(ud).slice(-1)[0] || { rec: {} }).rec };
  };
  const text = (x) => x.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]*>/g, '');
  const verdict = (x) => (/class="verdict ([a-z]*)">([^<]*)</.exec(x) || []).slice(1).join(' ');
  const lines = (x) => [...((/<dt>Damage check<\/dt><dd class="lines">([\s\S]*?)<\/dd>/.exec(x) || [])[1] || '').matchAll(/<div>([^<]*)<\/div>/g)].map(m => m[1]);
  const column = (x) => { const k = x.csv[0].indexOf('damage check'); return Object.fromEntries(x.csv.slice(1).map(c => [c[0], k < 0 ? null : c[k]])); };
  const HIDDEN = 'The check looks for files that are empty, cut short or never finished. Missing pieces inside a file are not found.';

  const R = await start(10), SAID = { summary: { kind: 'damaged', title: 'whatever the panel says', lead: '' } };
  let x = await go(R, 'A010', check({ whole: { MOV: 1 }, damaged: [bad(C1, 'end'), bad(C2, 'empty')] }), SAID);
  ok(x.o.errors.length === 0 && x.o.verified === true, 'verified goes by the copies alone: true with damaged files' + x.o.errors.join(' | '));
  ok(verdict(x.html) === 'warn 2 files damaged', 'the title of the roll report, on yellow: ' + verdict(x.html));
  ok(text(x.html).includes('Do not format this card. 2 files are damaged on it; listed below. The copies match the card, so they have the same damage.'), 'its note');
  ok(x.html.includes('<h2>Damaged files</h2>') && x.html.includes('<th>File</th><th>What is wrong</th>') && /A001C001\.MOV<\/span><\/td><td>the end is missing<\/td>/.test(x.html) && /A001C002\.MOV<\/span><\/td><td>empty file<\/td>/.test(x.html), 'the table of the damaged files');
  ok(x.html.includes('<h2>What to do with this card</h2>') && (x.html.match(/<li>/g) || []).length === 5 && !x.html.includes('LUMIX'), 'what to do with this card: five steps, no LUMIX without one');
  ok(lines(x.html).join('|') === ['1 MOV file: only checked for empty or cut short.', HIDDEN].join('|'), 'the row Damage check: ' + lines(x.html).join(' '));
  ok(x.csv[0].slice(-2).join() === 'skipped,damage check' && x.csv.every(c => c.length === x.csv[0].length), 'the CSV has the column last');
  ok(JSON.stringify(column(x)) === JSON.stringify({ 'CLIPS/A001.XML': '', [C1]: 'damaged: the end is missing', [C2]: 'damaged: empty file', [C3]: 'only partly checked' }), 'per file: ' + JSON.stringify(column(x)));
  ok(x.note.title === 'A010: 2 files damaged' && x.note.body === `Do not format this card. 2 copies verified, with the same damage. ${PROJECT}, Shooting Day 1, 2026-12-05.`, 'the notification: ' + x.note.title + ' / ' + x.note.body);
  ok(!x.ejected && x.o.ejectError === '2 files are damaged; the card stays in.', 'the eject: ' + x.o.ejectError);
  ok(x.hist.offload.damaged === 2 && x.hist.rclass === 'r-ok', 'the number is in the history line');
  ok(x.hist.note === '2 files were damaged on the card, see the roll report' && UR.readExisting(main).records.slice(-1)[0].note === x.hist.note, 'the note of the project report: ' + x.hist.note);
  ok(x.day.includes('<span class="warn">2 FILES DAMAGED</span>') && text(x.day).includes('1 roll with damaged files: A010 (2 files). Do not format that card.'), 'the Day report: the mark and the line on top');

  x = await go(R, 'A011', check({ damaged: [bad(C1, 'beginning')] }), { note: 'Reel of the storm', partialDays: ['2026-12-05'] });
  ok(verdict(x.html) === 'warn 1 file damaged' && text(x.html).includes('1 file is damaged on it; listed below.') && text(x.html).includes('PARTIAL.') && x.o.ejectError === '1 file is damaged; the card stays in.' && / PARTIAL\.$/.test(x.note.body), 'one file: every line in the singular, PARTIAL stays');
  ok(x.hist.note === 'Reel of the storm\n1 file was damaged on the card, see the roll report', 'the operator\'s note stays in front');
  ok(text(x.day).includes('2 rolls with damaged files: A010 (2 files), A011 (1 file). Do not format those cards.') && x.day.includes('>1 FILE DAMAGED<'), 'two rolls in the Day report');

  x = await go(R, 'A012', check({ damaged: [bad(C1, 'open')] }), { summary: { kind: 'copied', title: 'Copied, not verified' } }, { mode: 'normal' });
  ok(x.o.verified === false && verdict(x.html) === 'warn 1 file damaged' && /Do not format this card\. 2 copies made, not verified\. /.test(x.note.body) && text(x.html).includes('2 copies made, not verified.') && !/copies match|cop(y|ies) verified/.test(x.html + x.note.body), 'copies that were not read back: never "the copies match the card"');
  x = await go(R.slice(0, 1), 'A012', check({ damaged: [bad(C1, 'open')] }));
  ok(/ 1 copy verified, with the same damage\./.test(x.note.body) && text(x.html).includes('The copy matches the card, so it has the same damage.') && !x.html.includes('One verified copy'), 'one copy: in the singular');
  ok(x.html.includes('recording not finished. The camera may repair it.'), 'a clip: the camera may repair it');

  // Files an earlier roll copied, passed over by "Copy only what is new".
  const st = fs.statSync(path.join(card, C2)), skipKeys = [C2 + '|' + st.size + '|' + Math.floor(st.mtimeMs / 1000)], known = [{ path: C2, kind: 'MOV', what: 'empty', roll: 'A001', dayFolder: DAYF }];
  const Rk = await start(13, { skipKeys });
  x = await go(Rk, 'A013', check({ files: 2, known }), null, { skipKeys });
  ok(verdict(x.html) === 'warn 1 file damaged' && x.note.title === 'A013: 1 file damaged' && x.note.body.startsWith('Do not format this card. 1 file offloaded earlier is damaged and may still be recovered from it. A013: 2 copies verified. ' + PROJECT) && x.o.ejectError === '1 file is damaged; the card stays in.' && x.hist.offload.damaged === 1, 'passed over: yellow, counted, its own lead: ' + x.note.body);
  ok(x.html.includes('empty file (offloaded as A001)') && text(x.html).includes('1 file offloaded earlier is damaged and may still be recovered from it.') && !x.html.includes('copies match'), 'in the table with its roll');
  ok(column(x)[C2] === 'damaged: empty file' && column(x)[C1] === 'only partly checked' && lines(x.html).includes('1 file was already offloaded: not copied again, not checked for damage.'), 'and in the CSV');
  x = await go(Rk, 'A013', check({ files: 2, damaged: [bad(C1, 'end')], known }), null, { skipKeys });
  ok(verdict(x.html) === 'warn 2 files damaged' && / 2 copies verified, with the same damage\. /.test(x.note.body), 'with one of its own: all counted, the lead of the copies');
  x = await go(Rk, 'A013', { off: true, known }, null, { skipKeys });
  ok(verdict(x.html) === 'warn 1 file damaged' && lines(x.html).join() === 'off in Settings' && column(x)[C2] === 'damaged: empty file' && column(x)[C1] === 'not checked', 'the check is off: known damage is still said');
  x = await go(Rk, 'A013', check({ files: 2 }), null, { skipKeys });
  ok(column(x)[C2] === 'not checked' && x.ejected, 'passed over and not known as damaged: not checked');

  // Nothing found, off, no answer, half an answer.
  x = await go(R, 'A014', { off: true });
  ok(verdict(x.html) === 'ok Verified' && lines(x.html).join() === 'off in Settings' && column(x)[C1] === 'not checked' && column(x)['CLIPS/A001.XML'] === '' && x.ejected, 'switched off: green, "off in Settings", not checked');
  const plain = await go(R, 'A014', null);
  ok(!/Damage|damage/.test(text(plain.html)) && plain.csv[0].slice(-1)[0] === 'skipped' && plain.ejected && plain.note.title === 'A014 verified' && plain.hist.offload.damaged === 0, 'no check: nothing in the report or the CSV');
  for (const odd of [undefined, 'boom', 7, [], [1]]) { const y = await go(R, 'A014', odd); ok(y.o.errors.length === 0 && y.o.verified && text(y.html).replace(/\d\d:\d\d:\d\d|_\d{6}/g, '') === text(plain.html).replace(/\d\d:\d\d:\d\d|_\d{6}/g, ''), 'an odd answer changes nothing: ' + JSON.stringify(odd)); }
  for (const odd of [{}, { failed: true }, { damaged: 'x', known: 3, whole: null, left: 'a', failed: true, unknownFiles: [null, 4], sameContent: [1, ['a']], models: {}, readAgain: 'q' }, { damaged: [null, 5, {}, { path: C1 }, { path: C1 }], failed: true, left: 2, files: 3 }]) {
    const y = await go(R, 'A014', odd);
    ok(y.o.errors.length === 0 && y.html && y.csv.length > 1 && y.o.verified && (!odd.failed || lines(y.html)[0].startsWith('The damage check did not finish')), 'half an answer: the reports are written, ' + (lines(y.html)[0] || 'no line') + ' ' + verdict(y.html));
  }
  x = await go(R, 'A014', check({ files: 512, failed: true, left: 112 }));
  ok(lines(x.html)[0] === 'The damage check did not finish: 112 of 512 files were not checked.' && verdict(x.html) === 'ok Verified' && x.ejected && column(x)[C1] === 'not checked', 'broken off and nothing found: green, and never more than was checked in the CSV');
  x = await go(R, 'A014', check({ left: 1, notChecked: [C2] }));
  ok(lines(x.html)[0] === 'The damage check did not finish: 1 of 3 files was not checked.' && column(x)[C1] === 'only partly checked' && column(x)[C2] === 'not checked', 'with the names of the files left out, the others keep their word');
  x = await go(R, 'A014', check({ skipped: true, left: 1, damaged: [bad(C1, 'end', { card: 'skipped' })] }));
  ok(lines(x.html)[0] === 'The damage check was skipped.' && text(x.html).includes('The card was not read again.') && verdict(x.html) === 'warn 1 file damaged', 'skipped: what was found stays');
  x = await go(R, 'A014', check({ skipped: true, left: 0, damaged: [bad(C1, 'end', { card: 'skipped' })] }));
  ok(!lines(x.html).some(t => /was skipped/.test(t)) && text(x.html).includes('The card was not read again.'), 'skipped when every file had its answer: only the card was not read again');
  x = await go(R, 'A014', check({ files: 4, checked: 2, skipped: true, failed: true, left: 2, damaged: [bad(C1, 'end', { card: 'skipped' })] }));
  ok(lines(x.html)[0] === 'The damage check did not finish: 2 of 4 files were not checked.' && !lines(x.html).some(t => /was skipped/.test(t)), 'skipped after something went wrong: that it did not finish is said, not the skip');
  x = await go(R, 'A014', check({ damaged: [bad(C1, 'end', { card: 'gone' })] }));
  ok(text(x.html).includes('The card is not in, so it was not read again.'), 'the card was gone');

  // The words of the grey lines, and what a camera does in Settings.
  const words = (o) => lines(RP.rollReportHtml({ project: 'P', roll: 'A001', results: [], verdict: { kind: 'verified', title: 'Verified' }, damage: check(Object.assign({ whole: {} }, o)) })).slice(0, -1).join('|');
  const says = (o, want) => ok(words(o) === want, want);
  says({ whole: { CR3: 500, 'MOV in ProRes RAW': 3 } }, '500 CR3 files: only checked for empty or cut short.|3 MOV files in ProRes RAW: only checked for empty or cut short.');
  says({ start: { R3D: 12, MTS: 1 } }, 'This app cannot check MTS files for damage (1 file).|This app cannot check R3D files for damage (12 files).');
  says({ noend: { MXF: 3 } }, '3 MXF files do not say where they end, so they were only checked for empty.');
  says({ noend: { MXF: 1 } }, '1 MXF file does not say where it ends, so it was only checked for empty.');
  says({ unknown: { MTS: 1 }, unknownFiles: ['A/00012.MTS'] }, '00012.MTS does not begin like an MTS file. Look at it before you format.');
  says({ unknown: { WAV: 1 }, unknownFiles: ['T.WAV'] }, 'T.WAV does not begin like a WAV file. Look at it before you format.');
  says({ whole: { JPG: 1 }, unknown: { MTS: 5 }, unknownFiles: ['A/00012.MTS', 'b.MTS', 'c.MTS', 'd.MTS', 'e.MTS'] }, '00012.MTS and 4 more do not begin like MTS files. Look at them before you format.|1 JPG file: only checked for empty or cut short.');
  says({ sameContent: [['A/P1000010.RW2', 'A/P1000011.RW2']] }, 'P1000010.RW2 and P1000011.RW2 hold the same content. Look at both.');
  says({ sameContent: [['DCIM/100/P1.RW2', 'COPY/P1.RW2'], ['DCIM/100/P2.RW2', 'DCIM/100/P3.RW2']] }, 'DCIM/100/P1.RW2 and COPY/P1.RW2 hold the same content. Look at both.|P2.RW2 and P3.RW2 hold the same content. Look at both.');
  says({ unknown: { MTS: 1 }, unknownFiles: ['A/1.MTS'], damaged: [bad('B/1.MTS', 'empty')] }, 'A/1.MTS does not begin like an MTS file. Look at it before you format.');
  const page = (damage, o) => RP.rollReportHtml(Object.assign({ project: 'P', roll: 'A001', results: [{ success: true, destPath: '/x/A001' }], destinations: [{ role: 'Main' }], states: ['Verified'], verdict: { kind: 'damaged', title: '1 file damaged' }, damage: check(damage) }, o || {}));
  const lumix = (doc) => /On a LUMIX S1 II: Playback, Video Repair, for MDT of MOV and Apple ProRes \(<a href="https:\/\/eww\.pavc\.panasonic\.co\.jp\/dscoi\/DC-S1M2\/html\/DC-S1M2_DVQP3227_eng\/0128\.html">manual<\/a>\)\./.test(doc);
  ok(lumix(page({ damaged: [bad('A/P1.MDT', 'open')] })) && lumix(page({ damaged: [bad('A/P1.RW2', 'end')], models: ['DC-S1M2'] })) && !lumix(page({ damaged: [bad('A/P1.RW2', 'end')], models: ['DC-GH5'] })), 'Video Repair of the S1 II, with its link: with an MDT or that camera, and only then');
  const evil = page({ damaged: [bad('A/<img src=x>&.MOV', '<b>x', { roll: '"><script>' })], unknown: { MTS: 1 }, unknownFiles: ['<i>.MTS'], whole: { '<u>': 1 } });
  ok(!/<img|<script|<i>|<u>|<b>x/.test(evil) && evil.includes('&lt;img src=x&gt;&amp;.MOV'), 'names from the card are escaped');
  ok((page({ damaged: Array.from({ length: 205 }, (_, k) => bad('A/' + k + '.MOV', 'end')) }).match(/<td>the end is missing/g) || []).length === 200 && page({ damaged: Array.from({ length: 205 }, (_, k) => bad('A/' + k + '.MOV', 'end')) }).includes('5 more in the CSV report.'), 'a very long table says how many more there are');
  ok(JSON.stringify(column({ csv: parseCsv(RP.rollCsv({ results: [{ fileList: [{ path: 'PRIVATE/M4ROOT/THMBNL/C1.JPG' }, { path: 'C1.JPG' }] }], destinations: [{ role: 'Main' }], damage: check({ whole: { JPG: 1 }, noend: { JPG: 1 } }) })) })) === JSON.stringify({ 'C1.JPG': 'not checked', 'PRIVATE/M4ROOT/THMBNL/C1.JPG': '' }), 'the small pictures of a camera are not judged, and a kind of which some files were not checked, and no names: none is said to be checked');

  // A roll that failed keeps its title, and names the damaged files besides.
  const Rb = R.map((r, k) => (k ? Object.assign({}, r, { success: false, errors: 1, failedFiles: [C3], fileList: r.fileList.filter(f => f.path !== C3), errorList: [{ file: C3, error: 'stand-in failure', phase: 'verify' }] }) : r));
  x = await go(Rb, 'A015', check({ damaged: [bad(C1, 'end')] }), { summary: { kind: 'failed', title: 'Failed' } });
  ok(verdict(x.html) === 'bad Failed' && x.note.title === 'A015: Failed' && / Do not format this card\.$/.test(x.note.body) && !x.o.verified && !x.ejected && x.hist.offload.damaged === 1, 'a failed roll: title, color and notification as before');
  ok(text(x.html).includes('1 file is damaged on it; listed below.') && !x.html.includes('copies match') && x.html.indexOf('note bad') < x.html.lastIndexOf('class="note warn"') && x.html.includes('<h2>Damaged files</h2>'), 'the damaged file under the failed one, nothing about the copies');
  x = await go(Rb, 'A015', check({ damaged: [bad(C1, 'end')] }), SAID);
  ok(verdict(x.html) === 'bad Failed' && !x.o.verified, 'whatever the panel says');
  x = await go(R, 'A015', check({ damaged: [bad(C1, 'end', { card: 'whole', copy: 'Backup' })] }), { summary: { kind: 'copied', title: 'Copied, not verified' } }, { mode: 'fast' });
  ok(verdict(x.html) === 'bad Failed' && x.html.includes('the copy on Backup is damaged, the file on the card is not. Offload the card again.') && !x.html.includes('What to do with this card') && x.hist.offload.damaged === 0, 'only the copy is damaged: failed, and the card is not called damaged');

  // The card gave other data: out of the file list, still a line in the CSV.
  const Ru = R.map(r => Object.assign({}, r, { success: false, errors: 1, unstableFiles: [C1], fileList: r.fileList.filter(f => f.path !== C1), errorList: [{ file: C1, error: 'source read unstable', phase: 'source', reread: 'other' }] }));
  for (const damage of [null, check({ readAgain: [C1], damaged: [bad(C1, 'end', { card: 'other' })] })]) {
    x = await go(Ru, 'A016', damage, { summary: { kind: 'failed', title: 'Failed' } });
    const row = x.csv.find(c => c[0] === C1) || [];
    ok(row.slice(4).join() === 'copied,copied,no,the card gave other data' && row[1] === '40000' && x.html.includes('source read unstable') && !x.html.includes('<h2>Damaged files</h2>') && x.hist.offload.damaged === 0, 'the card gave other data: ' + row.join());
  }
  // The second read failed: the copy is there, and nobody knows what the card holds.
  const Rf = Ru.map(r => Object.assign({}, r, { errorList: [{ file: C1, error: 'could not be read a second time: EIO', phase: 'source', reread: 'failed' }] }));
  for (const [damage, last] of [[null, 'the card could not read it a second time'], [check({ damaged: [bad(C1, 'end', { card: '' })] }), 'damaged: the end is missing']]) {
    const row = (await go(Rf, 'A016', damage, { summary: { kind: 'failed', title: 'Failed' } })).csv.find(c => c[0] === C1) || [];
    ok(row.slice(4).join() === 'copied,copied,no,' + last, 'the second read failed: ' + row.join());
  }

  // The project report: a card with damaged files is not "OK" and not "CLEAN".
  {
    const UP = (o) => UR.buildRecords(R.map(r => Object.assign({}, r, (o && o.r) || {})), { roll: 'A020', source: { path: card, name: 'x' }, dests: runDests, damagedOnCard: o && o.n }).newRecs[0];
    const said = (o) => { const y = UP(o); return y.result + '/' + y.rclass; };
    ok(said({ n: 3 }) === '3 files damaged/r-suspect' && said({ n: 1 }) === '1 file damaged/r-suspect', 'the result: ' + said({ n: 3 }) + ', ' + said({ n: 1 }));
    ok(said({ n: 2, r: { skippedFiles: 41, resumed: true, doubleReadCached: true } }) === '2 files damaged · card re-read came from memory · 41 already on drive, not copied · resumed/r-suspect', 'what stood behind OK stays behind it');
    for (const r of [{ success: false, errors: 2 }, { canceled: true }, { unstableFiles: ['x'] }, { success: false }]) ok(said({ n: 3, r }) === said({ r }) && !/damaged/.test(said({ n: 3, r })), 'a roll with another end keeps its words: ' + said({ r }));
    const bare = (y) => JSON.stringify(Object.assign({}, y, { date: '' }));
    ok(said() === 'OK/r-ok' && [0, null, -1, '3', NaN].every(n => bare(UP({ n })) === bare(UP())), 'without a number: OK, the same record');
    const dir = H.fresh('project-report'), show = () => fs.readFileSync(path.join(dir, 'INGESTO_report.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
    await UR.writeProjectReport(dir, [UP({ n: 3 })]);
    const first = JSON.stringify(UR.readExisting(dir).records[0]);
    ok(show().includes('<span class="r-suspect">3 files damaged</span>') && show().includes('<span>SUSPECT</span>') && !show().includes('CLEAN'), 'the page: the result in the look of a suspect card, the tile SUSPECT');
    await UR.writeProjectReport(dir, [Object.assign(UP(), { n: 'A021' })]);
    ok(JSON.stringify(UR.readExisting(dir).records[0]) === first && show().includes('>3 files damaged<') && !show().includes('CLEAN'), 'the next roll leaves that record as it was');
    x = await go(R, 'A020', check({ damaged: [bad(C1, 'end')] }), SAID);
    const kept = UR.readExisting(main).records.slice(-1)[0];
    ok(kept.result === '1 file damaged' && kept.rclass === 'r-suspect' && x.hist.rclass === 'r-ok' && x.hist.offload.damaged === 1 && !/A020 \(/.test((/note bad">([\s\S]*?)<\/div>/.exec(x.day) || [])[1] || ''), 'through the finish step; the history keeps the roll as copied well, so the Day report does not call it "not verified"');
  }

  // Plain warnings are no failed files (offload-report.js counted them).
  const W = { file: '(card read)', phase: 'warning', error: 'part of this card came from memory' };
  x = await go(R.map(r => Object.assign({}, r, { errorList: [W] })), 'A017', null);
  ok(verdict(x.html) === 'ok Verified' && !/failed; listed below|Do not format/.test(x.html) && !x.html.includes('<h2>Failures</h2>') && x.html.includes('<h2>Warnings</h2>') && x.html.includes(W.error), 'a warning alone: no failed file, and it is still in the report');
  const both = { file: C3, error: 'stand-in failure', phase: 'copy' };
  x = await go(R.map(r => Object.assign({}, r, { success: false, errors: 1, errorList: [W, both] })), 'A017', null, { summary: { kind: 'failed', title: 'Failed' } });
  ok(text(x.html).includes('Do not format this card. 1 file failed; listed below.') && (x.html.match(/stand-in failure/g) || []).length === 1 && x.html.includes('<td>Main and Backup</td>'), 'one file that failed on both drives is one file, one row that names both');
}

console.log('\nthe CSV when the second read, a drive or an accent gets in the way');
{
  // Real runs: photos of a card through start-copy with the damage check, then the finish step.
  const M = require('./lib/media'), nocache = require('../src/main/nocache'), MC = require('../src/main/media-check'), realRead = nocache.createReadStream;
  const { Readable } = require('stream');
  const A = 'DCIM/P1.JPG', B = 'DCIM/P2.JPG', C = 'DCIM/P3.JPG', jpg = (n) => M.makeJpg({ seed: n });
  const ud = H.fresh('userdata-csv'); let no = 0;
  // o.files: name -> bytes; o.blocked: the day folder cannot be made on the Backup; o.read(rel, file, opts):
  // what the card gives in its second read, nothing for "as it is".
  const run = async (o) => {
    const k = ++no, dir = H.fresh('csv-card' + k), roots = ['m', 'b'].map(x => path.join(H.fresh('csv-' + x + k), PROJECT));
    H.card(dir, o.files); roots.forEach(x => fs.mkdirSync(x, { recursive: true }));
    if (o.blocked) fs.writeFileSync(path.join(roots[1], DAYF), 'in the way');
    const dests = roots.map((x, i) => ({ path: x, name: PROJECT + (i ? ' (Backup)' : '') })), stall = MC.limits.stall;
    nocache.createReadStream = (f, opts) => (o.read && f.startsWith(dir + path.sep) && o.read(path.relative(dir, f), f, opts)) || realRead(f, opts);
    MC.limits.stall = 3000;
    let R;
    try {
      R = await call('start-copy', { sources: [{ name: 'A001', path: dir, camera: '', nameRule: 'ascii', shootDate: '20261205', dayNo: 1, camLetter: 'A', rollNo: 1 }], destinations: dests,
        options: { mode: 'pro', proAlgo: 'xxh64', proDoubleRead: true, extraHash: 'md5', folderTemplate: TPL, writeChecksum: true, cksumList: false, cksumMhl: false, ascMhl: true, writeSentinel: false, copyEmpty: true,
          offload: Object.assign({}, OFFLOAD, { roll: 'A001', damageCheck: true }) } });
    } finally { nocache.createReadStream = realRead; MC.limits.stall = stall; }
    const out = await F.finishRoll(payloadOf(R, 'A001', { summary: { kind: R.every(r => r.success) ? 'verified' : 'failed', title: '' } }), deps({ userData: ud, runDests: dests, damage: R[0].damage }));
    const csv = parseCsv(fs.readFileSync(out.reports.rollCsv, 'utf8')), head = csv[0], at = head.indexOf('Main state');
    return { R, dir, roots, csv, lines: csv.slice(1).map(c => c[0] + ' ' + c.slice(at).join()), has: (i, rel) => fs.existsSync(path.join(R[i].destPath, rel)) };
  };
  const is = (x, want, l) => ok(x.lines.join('|') === want.join('|'), l + ': ' + x.lines.join(' | '));
  const silentFrom = (rel) => { let gone = false; return (at) => { if (at === rel) gone = true; return gone ? new Readable({ read() {} }) : null; }; };
  const otherData = (rel) => (at) => (at === rel ? Readable.from([jpg(99)]) : null);
  const three = () => ({ [A]: jpg(1), [B]: M.cut(jpg(2), 0.5), [C]: jpg(3) });

  let x = await run({ files: three(), read: silentFrom(B) });
  ok(x.R.every((r, i) => r.fileList.map(f => f.path).join() === A && !r.failedFiles.length && !r.unstableFiles.length && [B, C].every(f => x.has(i, f) && r.errorList.some(e => e.file === f && e.phase === 'source' && e.stalled)))
    && x.R[0].damage.damaged.map(f => f.path).join() === B, 'the card goes silent from the second of three files: the engine names the rest in errorList alone, the copies are there');
  is(x, [A + ' verified,verified,no,only partly checked', B + ' copied,copied,no,damaged: the end is missing', C + ' copied,copied,no,only partly checked'], 'each file has its line');

  x = await run({ files: three(), blocked: true, read: otherData(C) });
  ok(x.R[1].errorList.some(e => e.file === '(destination)') && !x.R[1].fileList.length && !x.R[1].failedFiles.length && !x.R[1].unstableFiles.length && x.R[0].unstableFiles.join() === C, 'a Backup whose folder could not be made, and a file the card gave other data for');
  is(x, [A + ' verified,missing,no,only partly checked', B + ' verified,missing,no,damaged: the end is missing', C + ' copied,missing,no,the card gave other data'], 'nothing is "copied" to the Backup');
  x = await run({ files: three(), blocked: true, read: silentFrom(B) });
  is(x, [A + ' verified,missing,no,only partly checked', B + ' copied,missing,no,damaged: the end is missing', C + ' copied,missing,no,only partly checked'], 'nor when the card goes silent');

  // An accent in two parts, as a card can hand it out; the manifest has it in one.
  const two = 'DCIM/E\u0301te\u0301.JPG', one = two.normalize('NFC');
  x = await run({ files: { [two]: jpg(5), [B]: jpg(2) } });
  const row = x.csv.find(c => c[0] === two) || [], md5 = crypto.createHash('md5').update(jpg(5)).digest('hex');
  ok(two !== one && x.R[0].fileList.some(f => f.path === two) && x.csv.length === 3 && x.csv[0].slice(3, 5).join() === 'xxHash64BE,MD5'
    && row[3] === await xxh64(path.join(x.dir, two)) && row[4] === md5 && row.slice(5).join() === 'verified,verified,no,only partly checked', 'an accented name has both hashes: ' + row.slice(3).join());
  x = await run({ files: { [two]: M.cut(jpg(5), 0.5), [B]: jpg(2) }, read: silentFrom(two) });
  ok(x.lines.length === 2 && x.lines.includes(two + ' copied,copied,no,damaged: the end is missing'), 'and one line with what was found when the card is silent: ' + x.lines.join(' | '));
  // Both spellings in the lists of one roll: made by hand, the engine takes every path from the card.
  const mixed = parseCsv(RP.rollCsv({ results: [{ fileList: [{ path: two, size: 5, mtime: 1 }] }, { failedFiles: [one] }, { unstableFiles: [one] }], destinations: [{ role: 'Main' }, { role: 'Backup' }, { role: 'Third' }], skipped: [one], verifies: true }));
  ok(mixed.length === 2 && mixed[1].slice(4, 8).join() === 'verified,failed,copied,no', 'two spellings of one name are one line: ' + mixed.slice(1).map(c => c.slice(4).join()).join(' | '));
}

console.log('\nthe CSV of a card with many files');
{
  const N = 50000;
  const fl = Array.from({ length: N }, (_, k) => ({ path: 'F/' + String(k).padStart(6, '0') + '.ari', size: 1, mtime: 1 }));
  const t0 = Date.now();
  const csv = RP.rollCsv({ results: [{ fileList: fl }, { fileList: fl }], destinations: [{ role: 'Main' }, { role: 'Backup' }], algo: 'xxh64', verifies: true });
  const ms = Date.now() - t0;
  ok(csv.split('\n').length === N + 2 && ms < 3000, N + ' files on two destinations in ' + ms + ' ms');
}

console.log(`\n${pass} passed, ${fail} failed`);
H.cleanup();
process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); H.cleanup(); process.exit(2); });
