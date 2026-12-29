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
const H    = require('./lib/harness');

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
      offload: Object.assign({}, OFFLOAD, { roll: 'A00' + rollNo }) }, extra || {}) });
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
