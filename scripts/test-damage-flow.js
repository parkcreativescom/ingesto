#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The damage check around a real offload (src/main/media-check.js): cards with files
// that are already broken go through the real start-copy on real folders, and the answer,
// the results, the project's .offload.json and the card that comes back are looked at.
// What makes a file damaged is tested in test-media-check.js, the screens in test-panel-*.
//
//   node scripts/test-damage-flow.js
//
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const cp = require('child_process');
const H = require('./lib/harness');
const M = require('./lib/media');
const { makeWav } = require('./lib/wav');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l + (JSON.stringify(a) === JSON.stringify(b) ? '' : ': ' + JSON.stringify(a)));
const later = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (f, ms) => { for (const t = Date.now(); Date.now() - t < (ms || 5000);) { if (f()) return true; await later(10); } return false; };

// Every process of the check, and what a test does to it. Before main.js is loaded.
const realFork = cp.fork, kids = [];
let onFork = null;
cp.fork = function (file, args, o) {
  const kid = (onFork && onFork.start) ? onFork.start(kids.length) : realFork(file, args, o);
  kid.asked = []; kid.signals = []; const send = kid.send, kill = kid.kill;
  kid.kill = function (s) { kid.signals.push(s); return kill.apply(kid, arguments); };
  kid.send = function (m) { kid.asked.push(m.file); return send.apply(kid, arguments); };
  kids.push(kid); if (onFork && onFork.then) onFork.then(kid);
  return kid;
};
const alive = () => kids.filter(k => { try { return k.pid && process.kill(k.pid, 0); } catch (_) { return false; } }).length;

const { call, handlers, made } = H.loadMain({ version: 'test-damage' });
const MC = require('../src/main/media-check'), P = require('../src/main/projects'), offload = require('../src/main/offload-main');
const F = require('../src/main/offload-finish'), nocache = require('../src/main/nocache');
setInterval(() => {}, 1000);   // the deadlines of the app do not keep the test alive
process.exitCode = 1;          // a test that ends before its last line has failed
const LIMITS = Object.assign({}, MC.limits);
const { answer } = MC, realPurge = nocache.purgeFileCache, realRead = nocache.createReadStream;

const DAY = '2026-12-19', CAM = '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}', SOUND = '{shootdate}_Day{day}/Sound_Media/{roll}';
const LEVEL = { reread: { mode: 'pro', proDoubleRead: true, ascMhl: true, writeChecksum: true }, verify: { mode: 'pro', proDoubleRead: false, ascMhl: true, writeChecksum: true },
  size: { mode: 'normal', proDoubleRead: false }, fast: { mode: 'fast', proDoubleRead: false } };
const rootM = H.fresh('dmg-projects'), rootB = H.fresh('dmg-backup');
const drives = (name) => [path.join(rootM, name), path.join(rootB, name)];
const project = (name) => { drives(name).forEach(d => fs.mkdirSync(d, { recursive: true })); return name; };
const rollDir = (root, roll, kind) => path.join(root, '20261219_Day01', ...(kind === 'sound' ? ['Sound_Media'] : ['Camera_Media', roll[0] + '_CAM']), roll);
const memory = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, '.offload.json'), 'utf8')); } catch (_) { return {}; } };
const damagedIn = (dir) => memory(dir).damaged || [];
const names = (l) => l.map(d => path.posix.basename(d.path));

// One roll, as the panel asks for it. o: { level, skipKeys, dests, offload, options, on(event) }
async function roll(card, name, rollName, o) {
  const x = o || {}, events = [], sound = rollName[0] === 'S';
  const sender = { isDestroyed: () => false, send: (ch, d) => { if (ch !== 'copy-progress') return; events.push(d); if (x.on) x.on(d); } };
  const res = await handlers['start-copy']({ sender }, {
    sources: [{ name: 'CARD', path: card, shootDate: '20261219', dayNo: 1, camLetter: rollName[0], rollNo: Number(rollName.slice(1)) }],
    destinations: (x.dests || drives(name)).map((d, i) => ({ path: d, name: name + (i ? ' (Backup)' : '') })),
    options: Object.assign({ proAlgo: 'xxh64', folderTemplate: sound ? SOUND : CAM, writeSentinel: false, cksumList: false, copyEmpty: true,
      offload: Object.assign({ project: name, roll: rollName, media: sound ? 'sound' : 'camera', damageCheck: true }, x.offload) },
      LEVEL[x.level || 'verify'], x.skipKeys ? { skipKeys: x.skipKeys } : null, x.options),
  });
  res.events = events; res.d = res[0].damage;
  return res;
}
const newOnly = async (name, card) => { const c = await call('project-card-check', name, card, 4); return { check: c, skipKeys: Object.values(c.skipKeysByDay).flat() }; };

// A damaged file and the whole one it was, checked to be another file.
function hurt(whole, bytes, what) { if (bytes.equals(whole)) throw new Error('the damage of ' + what + ' changed nothing'); return bytes; }
const jpg = (seed) => M.makeJpg({ seed }), cutJpg = (seed) => hurt(jpg(seed), M.cut(jpg(seed), 0.6), 'a JPG');
let cards = 0;
const cardOf = (files) => { const dir = H.fresh('card-' + (++cards)); M.writeCard(dir, files.map(([name, data, mtime]) => ({ name: name.includes('/') ? name : 'DCIM/' + name, data, mtime }))); return dir; };
// Three JPG, the second one cut.
const three = () => cardOf([['P1.JPG', jpg(1)], ['P2.JPG', cutJpg(2)], ['P3.JPG', jpg(3)]]);
const P2 = 'DCIM/P2.JPG';
// Other bytes of the same length and date, in the picture data.
function otherBytes(file) { const st = fs.statSync(file), a = fs.readFileSync(file), b = Buffer.from(a); b[b.length - 40] ^= 0x55; hurt(a, b, file); fs.writeFileSync(file, b); fs.utimesSync(file, st.atime, st.mtime); }
const same = (r, l) => ok(r.length > 0 && r.every(x => x.success && !x.errors && x.fileList.length === x.copiedFiles), l + ': the copy stays verified');
const patch = (o, k, v) => { const old = o[k]; o[k] = v; return () => { o[k] = old; }; };
const reset = () => { onFork = null; Object.assign(MC.limits, LIMITS); };

(async () => {
  await call('offload-prefs-save', { projectsRoot: rootM, backupRoot: rootB, rolloverHour: 4 });

  console.log('\nevery kind of damage of step 1, on both drives');
  {
    const mov = M.makeMov({ seed: 1 }), rw = M.makeRw2({ seed: 2 }), rw4 = M.makeRw2({ seed: 3, format: 4 }), wav = makeWav({ dataBytes: 300000, random: true });
    const at = wav.indexOf(Buffer.from('data')) + 4, open = Buffer.from(wav); open.writeUInt32LE(0, at);
    const card = cardOf([
      ['A1.RW2', rw], ['A2.JPG', jpg(4)], ['A3.MOV', mov], ['A4.WAV', wav], ['A5.JPG', jpg(4)],
      ['B1.RW2', Buffer.alloc(0)], ['B2.RW2', hurt(rw, M.withBeginningOf(rw, 0, 4096), 'an RW2')], ['B3.RW2', hurt(rw, M.cut(rw, 0.99), 'an RW2')],
      ['B4.RW2', hurt(rw4, M.cut(rw4, 0.5), 'an RW2')], ['B5.JPG', cutJpg(5)], ['B6.MOV', hurt(mov, M.cut(mov, 0.5), 'a MOV')], ['B7.MOV', M.makeMov({ open: true })],
      ['B8.MDT', M.makeMov({ seed: 9 })], ['B9.WAV', hurt(wav, M.cut(wav, 0.5), 'a WAV')], ['C1.WAV', hurt(wav, open, 'a WAV')], ['C2.WAV', hurt(wav, open.subarray(0, at + 4), 'a WAV')],
      ['D1.MTS', Buffer.from('nothing known '.repeat(60))], ['D2.R3D', Buffer.concat([Buffer.from([0, 0, 0, 90]), Buffer.from('RED2'), H.bytes('r', 900)])], ['D4.MTS', Buffer.from('not known either '.repeat(60))], ['D3.JPG', Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), H.bytes('p', 900)])],
      // Nothing is said about these.
      ['E1.THM', Buffer.alloc(0)], ['PRIVATE/M4ROOT/THMBNL/E2.JPG', Buffer.alloc(0)], ['E3.TDT', Buffer.alloc(0)], ['._A2.JPG', Buffer.alloc(0)],
    ]);
    fs.symlinkSync(path.join(card, 'DCIM/B1.RW2'), path.join(card, 'DCIM/E4.RW2'));
    const before = kids.length, r = await roll(card, project('KINDS'), 'A001'), d = r.d;
    same(r, 'sixteen files with a fault');
    eq(d.damaged.map(x => path.basename(x.path) + ' ' + x.what), ['B1.RW2 empty', 'B2.RW2 beginning', 'B3.RW2 end', 'B4.RW2 end', 'B5.JPG end', 'B6.MOV end', 'B7.MOV open', 'B8.MDT open', 'B9.WAV end', 'C1.WAV open', 'C2.WAV empty-sound'], 'each is named, with what is wrong');
    ok(d.damaged.every(x => x.card === 'same' && x.copy === 'Main' && x.size === fs.statSync(path.join(card, x.path)).size && x.mtime === Math.floor(fs.statSync(path.join(card, x.path)).mtimeMs / 1000)), 'the card gave the same once more; size and date are the card\'s');
    eq(Object.keys(d).sort(), ['checked', 'damaged', 'failed', 'files', 'known', 'left', 'models', 'noend', 'notChecked', 'readAgain', 'sameContent', 'skipped', 'start', 'unknown', 'unknownFiles', 'whole'], 'every field of the contract');
    ok(d.files === 20 && d.checked === 20 && d.left === 0 && !d.skipped && !d.failed, 'twenty files judged: no THM, no THMBNL, no "._", no link, no other file');
    eq([Object.entries(d.whole).map(e => e.join()).sort(), d.start, d.noend, d.unknown, names(d.unknownFiles.map(p => ({ path: p })))], [['JPG,2', 'MOV in H.264,1', 'RW2,1', 'WAV,1'], { R3D: 1 }, { JPG: 1 }, { MTS: 2 }, ['D1.MTS', 'D4.MTS']], 'the others counted per kind');
    eq(d.notChecked.map(p => path.basename(p)).sort(), ['D1.MTS', 'D2.R3D', 'D3.JPG', 'D4.MTS'], 'notChecked names every file that is neither whole nor damaged');
    eq(d.sameContent.map(p => p.map(x => path.basename(x))), [['A2.JPG', 'A5.JPG']], 'two files with the same content; empty ones do not count');
    ok(d.models.includes('DC-S1M2') && d.models.includes('DC-GH5') && d.models.length === 2, 'the cameras the check read itself');
    ok(r[0].damage === r[1].damage && kids.length === before + 1 && await until(() => alive() === 0), 'one answer on both results, one process, gone afterwards');
    for (const dir of drives('KINDS')) {
      const l = damagedIn(dir);
      ok(l.length === 11 && l.every(x => x.roll === 'A001' && x.dayFolder === '20261219_Day01' && /^[0-9a-f]{40}$/.test(x.sample) && x.kind && x.what && x.card === 'same'), 'in .offload.json of ' + path.basename(path.dirname(dir)));
    }
    ok(r.events.every(e => !/^check/.test(e.phase)), 'a check that is over at once has no phase on the screen');

    console.log('\nthe card comes back');
    const days = await call('card-days', card, 4);
    eq(days.damagedBefore, [{ project: 'KINDS', roll: 'A001', n: 11 }], 'the dates say it, whatever project is picked');
    fs.renameSync(rootM, rootM + '-away');
    eq((await call('card-days', card, 4)).damagedBefore, [], 'its project is not in the list without the drive');
    fs.renameSync(rootM + '-away', rootM);
    const { check, skipKeys } = await newOnly('KINDS', card);
    ok(check.perDay[DAY].damaged === 11 && check.knownDamaged.length === 11 && check.knownDamaged.every(k => k.roll === 'A001' && k.dayFolder === '20261219_Day01' && k.what && k.kind && k.mtimeSec), 'the project too, per date');
    const r2 = await roll(card, 'KINDS', 'A002', { skipKeys });
    eq([r2.d.damaged.length, r2.d.known.length, Object.keys(r2.d.known[0])], [0, 11, ['path', 'kind', 'what', 'roll', 'dayFolder']], '"Copy only what is new" passes over them and says so');
    const r3 = await roll(card, 'KINDS', 'A003', { skipKeys, offload: { damageCheck: false } });
    ok(r3.d.off === true && r3.d.known.length === 11 && Object.keys(r3.d).length === 2 && kids.length === before + 1, 'switched off: no process, but the known ones are still said');
    const r4 = await roll(card, 'KINDS', 'A004', { offload: { damageCheck: false } });
    ok(r4.d.off === true && r4.d.known.length === 11 && r4.d.known.every(k => k.roll === 'A001' && Object.keys(k).length === 5), 'and copied again with the switch off: they are said as well');
  }

  console.log('\nthe four levels: how often the card is read');
  for (const [level, card, reads, asked] of [['reread', '', 1, 0], ['verify', 'same', 1, 0], ['size', 'same', 0, 1], ['fast', 'same', 0, 1]]) {
    const c = three(), src = path.join(c, P2), n = {}; const from = kids.length;
    const off = patch(nocache, 'createReadStream', (f, o) => { n[f] = (n[f] || 0) + 1; return realRead(f, o); });
    const r = await roll(c, project('LEVEL_' + level.toUpperCase()), 'A001', { level }); off();
    const childReads = kids.slice(from).flatMap(k => k.asked).filter(f => f.startsWith(c));
    ok(r.every(x => x.success) && names(r.d.damaged).join() === 'P2.JPG' && r.d.damaged[0].card === card, level + ': found, the card says "' + r.d.damaged[0].card + '"');
    ok((n[src] || 0) === reads && childReads.length === asked && childReads.every(f => f === src), level + ': the damaged file is read ' + (n[src] || 0) + ' times from the card after the copy, and judged there ' + childReads.length + ' times');
    ok(level === 'reread' || !n[path.join(c, 'DCIM/P1.JPG')], level + ': a whole file is not read again');
    ok((await call('card-days', c, 4)).damagedBefore.some(x => x.project === 'LEVEL_' + level.toUpperCase() && x.roll === 'A001' && x.n === 1), level + ': the card is known when it comes back');
  }

  console.log('\nthe second read of the card came from memory');
  {
    // The purge does nothing while the card is read again; then it works, or does not.
    for (const [works, card] of [[true, 'same'], [false, 'unread']]) {
      const c = three(), purge = nocache.purgeFileCache; let inCheck = false;
      const off = patch(nocache, 'purgeFileCache', (f) => (f.startsWith(c) && !(inCheck && works) ? false : purge(f)));
      const back = patch(MC, 'answer', (o) => { inCheck = true; return answer(o); });
      const r = await roll(c, project('MEMORY'), works ? 'A001' : 'A002', { level: 'reread' }); off(); back();
      ok(r[0].doubleReadCached && r.d.damaged[0].card === card && r.every(x => x.success), works ? 'the damaged file is read once more, past the memory' : 'from memory again: the file stays damaged, "unread"');
    }
  }

  console.log('\nthe card says something else the second time');
  {
    const c = three(); onFork = { then: () => otherBytes(path.join(c, P2)) };
    const r = await roll(c, project('OTHER'), 'A001'); reset();
    ok(r.every(x => !x.success && x.errors === 1 && x.unstableFiles.join() === P2 && !x.fileList.some(f => f.path === P2) && x.errorList.some(e => e.file === P2 && e.reread === 'other' && e.phase === 'source' && e.error === 'source read unstable')), 'other data: an error on both drives, out of the file list');
    ok(r.d.damaged.length === 0 && r.d.readAgain.join() === P2 && r.d.notChecked.includes(P2), 'and no damaged file');
    ok(drives('OTHER').every(d => { const l = damagedIn(d); return l.length === 1 && l[0].readAgain === true && !('what' in l[0]); }), '.offload.json has the mark readAgain in place of what');
    const { check } = await newOnly('OTHER', c);
    ok(check.totalIngested === 2 && check.knownDamaged.length === 0 && !(await call('card-days', c, 4)).damagedBefore.length, 'the roll does not count for this file, and nobody calls it damaged');
    fs.writeFileSync(path.join(c, P2), jpg(2)); fs.utimesSync(path.join(c, P2), new Date('2026-12-19T10:00:00Z'), new Date('2026-12-19T10:00:00Z'));
    ok((await newOnly('OTHER', c)).check.totalIngested === 2, 'a file of another size is new, as ever');

    // At the levels without a checksum: the copy on one drive is bad, the card is fine.
    const c2 = cardOf([['P1.JPG', jpg(1)], ['P2.JPG', jpg(2)]]), [main] = drives(project('COPY'));
    onFork = { then: () => { const f = path.join(rollDir(main, 'A001'), P2), b = fs.readFileSync(f); fs.writeFileSync(f, hurt(b, M.cut(b, 0.6), 'the copy')); } };
    const w = await roll(c2, 'COPY', 'A001', { level: 'size' }); reset();
    ok(w.d.damaged.length === 1 && w.d.damaged[0].card === 'whole' && w.d.damaged[0].copy === 'Main', 'only the copy on Main is damaged');
    ok(!w[0].success && w[0].errors === 1 && w[0].errorList.some(e => e.file === P2) && w[0].failedFiles.join() === P2 && w[1].success && w[1].errors === 0, 'an error on that drive, not on the other');
    ok(drives('COPY').every(d => damagedIn(d).length === 0), 'and no entry in .offload.json');

    for (const [what, change, card] of [['the card is pulled', (d) => fs.renameSync(d, d + '-gone'), 'gone'], ['another card of that name', (d) => fs.utimesSync(path.join(d, P2), new Date(), new Date()), 'gone']]) {
      const x = three(); onFork = { then: () => change(x) };
      const g = await roll(x, project('GONE'), what === 'the card is pulled' ? 'A001' : 'A002'); reset();
      same(g, what); ok(g.d.damaged[0].card === card, what + ': "' + g.d.damaged[0].card + '", the file stays damaged');
    }
  }

  // A read of the card that gives nothing for ever.
  const silentStream = () => new (require('stream').Readable)({ read() {} });
  console.log('\nthe card goes silent, or cannot be read a second time');
  {
    const c = cardOf([['P2.JPG', cutJpg(2)], ['P4.JPG', cutJpg(4)]]); MC.limits.stall = 1500; let reads = 0;
    let off = patch(nocache, 'createReadStream', (f, o) => { if (!f.startsWith(c)) return realRead(f, o); reads++; return silentStream(); });
    let r = await roll(c, project('SILENT'), 'A001'); off(); reset();
    same(r, 'a silent card'); ok(r.d.damaged.every(d => d.card === 'unread') && r.d.damaged.length === 2 && reads === 1, 'both stay damaged, and it is waited for once (' + reads + ')');
    off = patch(nocache, 'createReadStream', (f, o) => { if (f !== path.join(c, P2)) return realRead(f, o); throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO', syscall: 'read' }); });
    r = await roll(c, 'SILENT', 'A002'); ok(r.every(x => x.success) && r.d.damaged.map(d => d.card).join() === 'unread,same', 'a read error: this one is "unread", the next is asked');
    r = await roll(c, 'SILENT', 'A003', { level: 'reread' }); off();
    const e = r[0].errorList.find(x => x.file === P2);
    ok(!r[0].success && e.reread === 'failed' && /EIO/.test(e.error) && r.d.damaged.length === 2 && !r.d.readAgain.length, 'at the recommended level: failed, with the reason (' + e.error + '); the damaged files are still named');
  }

  console.log('\na file the card cannot deliver');
  {
    const c = three(), bad = path.join(c, 'DCIM/P3.JPG'), open = fs.createReadStream;
    const off = patch(fs, 'createReadStream', function (f) { if (f === bad) throw Object.assign(new Error('EIO: i/o error, open'), { code: 'EIO' }); return open.apply(this, arguments); });
    const r = await roll(c, project('DELIVER'), 'A001'); off();
    ok(r.every(x => !x.success && x.failedFiles.join() === 'DCIM/P3.JPG' && x.errorList.some(e => e.phase === 'copy' && e.origin === 'source')), 'the roll has failed');
    ok(names(r.d.damaged).join() === 'P2.JPG' && r.d.files === 2 && r.d.left === 0, 'the files that were copied are checked all the same');
  }

  console.log('\nSkip');
  {
    MC.limits.show = 50; const c = three(); let kid = null, early = null;
    onFork = { then: (k) => { kid = k; k.kill('SIGSTOP'); } };
    let phases = 0;
    const r = await roll(c, project('SKIP'), 'A001', { level: 'reread', on: (d) => { if (d.pass === 'source' && early === null) early = call('skip-damage-check'); if (d.phase === 'check' && !phases++) call('skip-damage-check'); } });
    ok(await early === false && kid.asked.length === 1, 'while the check runs but is not on the screen yet it does nothing');
    same(r, 'skipped'); ok(r.d.skipped && !r.d.failed && r.d.left === 3 && r.d.checked === 0 && r.d.notChecked.length === 3 && phases >= 1, 'skipped, three files without an answer');
    const e = r.events.find(d => d.phase === 'check');
    ok(e.copiedFiles === 0 && e.totalFiles === 3 && e.sourcePath === c && e.errors === 0, 'the phase "check" counts files');
    ok(await until(() => alive() === 0), 'the process is gone');
    onFork = null;
    ok(await call('skip-damage-check') === false && (await roll(c, 'SKIP', 'A002')).d.damaged.length === 1, 'the next roll is checked again');

    // While the card is read again: what was found stays.
    const c2 = cardOf([['P2.JPG', cutJpg(2)], ['P4.JPG', cutJpg(4)]]); MC.limits.show = 0;
    const off = patch(nocache, 'createReadStream', (f, o) => (f === path.join(c2, 'DCIM/P4.JPG') ? silentStream() : realRead(f, o)));
    const t = Date.now(), again = [];
    MC.limits.every = 0;
    const r2 = await roll(c2, 'SKIP', 'A003', { on: (d) => { if (d.phase !== 'check-card') return; again.push(d); if (d.copiedFiles === 2) setTimeout(() => call('skip-damage-check'), 50); } }); off(); reset();
    ok(Date.now() - t < 5000 && r2.d.skipped && r2.d.left === 0 && r2.d.damaged.map(d => d.card).join() === 'same,skipped', 'in the second reading: the first was answered, the second says "skipped"');
    const total = r2.d.damaged.reduce((n, d) => n + d.size, 0);
    ok(again.every((d, i) => d.totalBytes === total && d.totalFiles === 2 && (!i || d.bytes >= again[i - 1].bytes)) && again.some(d => d.copiedFiles === 2 && d.bytes === r2.d.damaged[0].size), 'the phase "check-card": the bytes run over all files that are read again');
    same(r2, 'skipped there');
  }

  console.log('\na process that dies, hangs or does not start');
  {
    const c = cardOf([1, 2, 3, 4].map(n => ['P' + n + '.JPG', n === 3 ? cutJpg(3) : jpg(n)])); let n = kids.length;
    onFork = { then: (k) => { if (kids.length === n + 1) { const send = k.send; k.send = function () { if (k.asked.length === 1) k.kill('SIGSTOP'); const s = send.apply(k, arguments); if (k.asked.length === 2) k.kill('SIGKILL'); return s; }; } } };
    let r = await roll(c, project('KILLED'), 'A001'); reset();
    same(r, 'killed at the second file');
    ok(kids.length === n + 2 && r.d.left === 1 && r.d.checked === 3 && !r.d.failed && !Object.keys(r.d.noend).length && r.d.notChecked.join() === P2 && names(r.d.damaged).join() === 'P3.JPG', 'a new one goes on with the next file; only this one is not checked');

    const dead = path.join(H.TMP, 'dead.js'); fs.writeFileSync(dead, 'process.exit(1)'); n = kids.length;
    onFork = { start: () => realFork(dead, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }) };
    r = await roll(c, 'KILLED', 'A002'); ok(r.every(x => x.success) && r.d.failed && r.d.left === 4 && r.d.checked === 0 && !Object.keys(r.d.noend).length && kids.length - n === 3, 'it ends at once every time: given up after three, nothing is said about the files');
    r = await roll(cardOf([['P2.JPG', cutJpg(2)]]), 'KILLED', 'A003'); ok(r.d.failed && r.d.left === 1, 'the same with a single file'); reset();
    onFork = { start: () => { throw new Error('EAGAIN'); } };
    r = await roll(c, 'KILLED', 'A004'); same(r, 'it cannot be started'); ok(r.d.failed && r.d.left === 4, 'did not finish: 4 of 4'); reset();
    onFork = { start: () => cp.spawn(path.join(H.TMP, 'no-such-program'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }) };
    r = await roll(c, 'KILLED', 'A005'); ok(r.every(x => x.success) && r.d.failed && r.d.left === 4, 'the same when the system says so later'); reset();

    // No answer: that drive is left for good, the other copy is asked.
    MC.limits.stall = 1500; n = kids.length;
    onFork = { then: (k) => { if (kids.length === n + 1) k.kill('SIGSTOP'); } };
    r = await roll(c, 'KILLED', 'A006'); same(r, 'a drive that does not answer');
    ok(names(r.d.damaged).join() === 'P3.JPG' && r.d.damaged[0].copy === 'Backup' && r.d.left === 0 && kids.at(-1).asked.every(f => f.startsWith(rootB) || f.startsWith(c)), 'every file comes from the Backup');
    const [m6, b6] = drives('KILLED').map(d => damagedIn(d).filter(x => x.roll === 'A006').length);
    ok(r.d.failed && m6 === 0 && b6 === 1, 'nothing is written to the silent drive, so the check counts as not finished; the entry is on the Backup');
    onFork = { then: (k) => k.kill('SIGSTOP') }; MC.limits.stall = 300;
    r = await roll(c, 'KILLED', 'A007'); reset(); ok(r.every(x => x.success) && r.d.left === 4 && !r.d.damaged.length, 'neither drive answers: no file is called damaged');
    // The Mac sleeps for longer than the limit while the process has a question: nothing
    // runs here, and its answer comes a moment after waking.
    MC.limits.stall = 1200; n = kids.length;
    onFork = { then: (k) => { const send = k.send; k.send = function () {
      if (k.asked.length !== 1) return send.apply(k, arguments);
      k.kill('SIGSTOP'); const s = send.apply(k, arguments);
      setTimeout(() => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1700); setTimeout(() => k.kill('SIGCONT'), 100); }, 20);
      return s; }; } };
    r = await roll(c, 'KILLED', 'A008'); reset(); same(r, 'the Mac sleeps during the check');
    ok(kids.length === n + 1 && r.d.left === 0 && r.d.damaged.length === 1 && r.d.damaged[0].copy === 'Main', 'the drive is not given up: every file is checked, by the one process');
    ok(await until(() => alive() === 0), 'no process is left');
  }

  console.log('\na drive that hangs after the check');
  {
    // The sample of a file on that drive never opens. onOpen: at each such call.
    const hang = (dir, onOpen) => { const h = { n: 0 }, open = fs.promises.open;
      h.off = patch(fs.promises, 'open', function (f) { if (!String(f).startsWith(dir) || !new Error().stack.includes('fileSample')) return open.apply(this, arguments); h.n++; if (onOpen) onOpen(); return new Promise(() => {}); }); return h; };
    const c = cardOf([1, 2, 3].map(n => ['P' + n + '.JPG', cutJpg(n)])), [main, backup] = drives(project('HANG'));
    MC.limits.stall = 600; let h = hang(main), r = await roll(c, 'HANG', 'A001', { level: 'fast' }); h.off(); reset();
    same(r, 'Main hangs'); ok(h.n === 1 && r.d.damaged.length === 3 && r.d.left === 0, 'with three damaged files it is waited for once (' + h.n + ')');
    ok(damagedIn(backup).length === 3 && damagedIn(backup).every(x => /^[0-9a-f]{40}$/.test(x.sample)), 'every entry on the Backup has its sample');
    ok(damagedIn(main).length === 0 && r.d.failed, 'nothing is written to Main, and the check counts as not finished');

    // Skip while it is waited for, with one drive.
    Object.assign(MC.limits, { stall: 2000, skipped: 100, show: 0 }); let at = 0, pressed = null;
    h = hang(main, () => { if (!at) setTimeout(() => { at = Date.now(); pressed = call('skip-damage-check'); }, 50); });
    r = await roll(c, 'HANG', 'A002', { level: 'fast', dests: [main] }); const took = Date.now() - at; h.off(); reset();
    ok(await pressed === true && took < 1000 && h.n === 1, 'Skip ends the wait (' + took + ' ms, ' + h.n + ' wait)');
    ok(r[0].success && r.d.damaged.length === 3 && r.d.failed && !r.d.skipped, 'what was found is said, and that the check did not finish');

    // Skip on healthy drives, while the process has a question open: no drive is called silent.
    Object.assign(MC.limits, { show: 0, every: 0 }); onFork = { then: (k) => { const send = k.send; k.send = function () { if (k.asked.length === 1) k.kill('SIGSTOP'); return send.apply(k, arguments); }; } };
    r = await roll(c, 'HANG', 'A003', { on: (d) => { if (d.phase === 'check' && d.copiedFiles === 1) call('skip-damage-check'); }, level: 'fast' }); reset();
    ok(r.d.skipped && r.d.damaged.length === 1 && [main, backup].every(d => damagedIn(d).filter(x => x.roll === 'A003').length === 1), 'Skip on healthy drives: what was found is on both');

    // Skip in the second reading, and hard disks that wake up: the first sample on each comes
    // after 12 s. All of it 50 times as fast, with the limit the app has.
    {
      const F = 50, cs = cardOf([['P2.JPG', cutJpg(2)], ['P4.JPG', cutJpg(4)]]), dirs = drives(project('ASLEEP')), awake = new Set(), sampled = fs.promises.open; let slept = 0, skippedIt = null;
      const slow = patch(fs.promises, 'open', function (f) { const d = dirs.find(x => String(f).startsWith(x)); if (!d || awake.has(d) || !new Error().stack.includes('fileSample')) return sampled.apply(this, arguments); awake.add(d); slept++; return later(12000 / F).then(() => sampled.apply(this, arguments)); });
      const mute = patch(nocache, 'createReadStream', (f, o) => (f === path.join(cs, 'DCIM/P4.JPG') ? silentStream() : realRead(f, o)));
      Object.assign(MC.limits, { show: 0, every: 0, skipped: LIMITS.skipped / F });
      r = await roll(cs, 'ASLEEP', 'A001', { on: (d) => { if (d.phase === 'check-card' && d.copiedFiles === 2 && !skippedIt) skippedIt = later(20).then(() => call('skip-damage-check')); } }); slow(); mute(); reset();
      ok(await skippedIt === true && slept > 0 && r.d.damaged.map(d => d.card).join() === 'same,skipped', 'Skip in the second reading, and the drive is asleep');
      ok(!r.d.failed && dirs.every(d => damagedIn(d).length === 2), 'it is waited for: the entries are on both drives, and nothing failed (' + dirs.map(d => damagedIn(d).length) + ')');
    }

    // An entry that would end: Main hangs when the whole file is compared with it.
    const w = M.makeRw2({ seed: 6, width: 400, height: 300 }), rel = 'DCIM/P6.RW2', c2 = cardOf([['P6.RW2', hurt(w, M.withBeginningOf(w, 0, 4096), 'an RW2')]]), T = new Date('2026-12-19T10:00:00Z');
    const [main2, backup2] = drives(project('HANG2')); await roll(c2, 'HANG2', 'A001', { level: 'fast' });
    fs.writeFileSync(path.join(c2, rel), w); fs.utimesSync(path.join(c2, rel), T, T);
    MC.limits.stall = 300; h = hang(main2); r = await roll(c2, 'HANG2', 'A002', { level: 'fast' }); h.off(); reset();
    ok(r.d.whole.RW2 === 1 && h.n === 1 && damagedIn(main2).length === 1 && damagedIn(backup2).length === 0, 'an entry ends on the Backup; Main is not written to, and keeps it');
  }

  console.log('\nthe change to "Reading the card again"');
  {
    // The card answers late, and no other message passes the limit.
    const c = three(), stat = fs.promises.stat; let phase = '', seen = '';
    Object.assign(MC.limits, { show: 0, every: 1e6 });
    const off = patch(fs.promises, 'stat', function (f) { if (f !== path.join(c, P2)) return stat.apply(this, arguments); return later(150).then(() => { seen = phase; return stat(f); }); });
    const r = await roll(c, project('PHASE'), 'A001', { level: 'fast', on: (d) => { phase = d.phase + ' ' + d.copiedFiles; } }); off(); reset();
    ok(seen === 'check-card 1' && r.d.damaged[0].card === 'same', 'is on the screen before the card has answered (' + seen + ')');
  }

  console.log('\nthe project drive is pulled');
  {
    const c = three(), pull = (name, l) => l.forEach(d => { if (fs.existsSync(d)) fs.renameSync(d, d + '-gone'); });
    project('PULL1'); onFork = { then: () => pull('PULL1', drives('PULL1').slice(0, 1)) };
    let r = await roll(c, 'PULL1', 'A001', { level: 'fast' }); reset();
    same(r, 'Main is pulled'); ok(r.d.left === 0 && r.d.damaged[0].copy === 'Backup' && r.d.damaged[0].card === 'same', 'the Backup is read');
    ok(r.d.failed && damagedIn(drives('PULL1')[1]).length === 1 && !fs.existsSync(drives('PULL1')[0]), '.offload.json is written on the drive that is there; the other is not made again, and the check counts as not finished');
    project('PULL2'); onFork = { then: () => pull('PULL2', drives('PULL2')) };
    r = await roll(c, 'PULL2', 'A001', { level: 'fast' }); reset();
    same(r, 'both are pulled'); ok(r.d.left === 3 && !r.d.damaged.length && !Object.keys(r.d.whole).length, 'three files are not checked, none is called empty or cut');
  }

  console.log('\nthe check itself throws');
  {
    let no = 0; const c = three(), boom = () => { throw new Error('a fault in the check'); };
    for (const [where, o, k, v] of [['in the line of the engine', MC, 'begin', boom], ['in start-copy', MC, 'answer', boom], ['in start-copy, later', MC, 'answer', async () => { await later(5); boom(); }]]) {
      for (const level of ['verify', 'fast']) {
        const off = patch(o, k, v), r = await roll(c, project('THROWS'), 'A' + String(100 + ++no), { level }).catch(e => ({ thrown: e })); off();
        ok(!r.thrown && r.every(x => x.success) && r.d && r.d.failed && r.d.left === 3, where + ', ' + level + ': "did not finish", 3 of 3' + (r.thrown ? ': ' + r.thrown.message : ''));
      }
    }
    const off = patch(P, 'rememberDamage', boom), r = await roll(c, 'THROWS', 'A900'); off();
    same(r, 'writing .offload.json'); ok(r.d.failed && r.d.left === 0 && r.d.damaged.length === 1, 'what was found is still said');
    const off2 = patch(nocache, 'purgeFileCache', (f) => (f.startsWith(c) && new Error().stack.includes('askCard') ? boom() : realPurge(f))), r2 = await roll(c, 'THROWS', 'A901'); off2();
    same(r2, 'while the card is asked'); ok(r2.d.failed && r2.d.damaged.length === 1 && r2.d.damaged[0].card === 'unread', 'the file stays damaged');
    ok(await until(() => alive() === 0), 'no process is left');
  }

  console.log('\nStop, Quit, and the words of the quit question');
  {
    const c = three(); let n = kids.length, ended = null; onFork = { then: (k) => k.kill('SIGSTOP') };
    const r = await roll(c, project('STOP'), 'A001', { level: 'reread', on: (d) => { if (d.pass !== 'source' || ended !== null) return; call('cancel-copy'); ended = kids[n].signals.includes('SIGKILL'); } }); reset();
    ok(ended === true, 'Stop ends the process at once, not only when the engine has come to its end');
    ok(kids.length === n + 1 && r.every(x => x.canceled) && r.d === null && await until(() => alive() === 0), 'stopped: no answer, and the process is gone');
    MC.limits.show = 30; const q = []; let quit = true, byQuit = false;
    const run = async (rollName, o) => { q.length = 0; onFork = { then: (k) => k.kill('SIGSTOP') }; const x = await roll(c, 'STOP', rollName, Object.assign({ on: (d) => { if (d.phase === 'check' && !q.length) { q.push(offload.quitText('message'), offload.quitText('detail')); if (quit) { made.appEvents['will-quit'].forEach(f => f()); byQuit = kids.at(-1).signals.includes('SIGKILL'); } call('skip-damage-check'); } } }, o)); onFork = null; return x; };
    const rest = ' Quitting now ends the check, and the reports are not written.';
    await run('A002'); eq(q, ['The damage check of the last offload is still running.', 'The copies are verified.' + rest], 'at a level that verifies');
    ok(byQuit && await until(() => alive() === 0), 'the app quits: so does the process'); quit = false;
    await run('A003', { level: 'fast' }); ok(q[1] === 'The copies are finished.' + rest, 'without verification');
    const open = fs.createReadStream, off = patch(fs, 'createReadStream', function (f) { if (f === path.join(c, 'DCIM/P3.JPG')) throw new Error('EIO'); return open.apply(this, arguments); });
    await run('A004'); off(); ok(q[1] === 'The offload has errors. Do not format this card.' + rest, 'after errors');
    {
      // The check itself finds a bad copy; asked while .offload.json is still to be written.
      const c2 = cardOf([['P1.JPG', jpg(1)], ['P2.JPG', jpg(2)]]), [main] = drives(project('STOP_COPY')), real = P.rememberDamage; let words = '';
      onFork = { then: () => { const f = path.join(rollDir(main, 'A001'), P2), b = fs.readFileSync(f); fs.writeFileSync(f, hurt(b, M.cut(b, 0.6), 'the copy')); } };
      const wait = patch(P, 'rememberDamage', async (...a) => { words = words || offload.quitText('detail'); return real(...a); });
      const w = await roll(c2, 'STOP_COPY', 'A001', { level: 'size' }); wait(); onFork = null;
      ok(w[0].errors === 1 && w.d.damaged[0].card === 'whole' && words === 'The offload has errors. Do not format this card.' + rest, 'after the check found a bad copy: ' + words);
    }
    const split = { rolls: [{ day: '2026-12-18', roll: 'A005' }, { day: DAY, roll: 'A006' }] };
    await run('A005', { offload: { split } }); eq(q, ['', ''], 'the first of two rolls: the words of a running copy');
    await run('A006', { offload: { split } }); ok(/damage check of the last/.test(q[0]), 'the last of two'); reset();
    ok(offload.quitText('message') === '', 'and nothing of it afterwards');
  }

  console.log('\na sound card with two dates, the damage in the first roll');
  {
    const w = (seed) => makeWav({ dataBytes: 200000 + seed, random: true }), a = w(1), D2 = '2026-12-21';
    const c = cardOf([['T1/T1.WAV', hurt(a, M.cut(a, 0.5), 'a WAV')], ['T1/T2.WAV', w(2)], ['T2/T3.WAV', w(3), D2 + 'T10:00:00Z']]);
    const split = { rolls: [{ day: DAY, roll: 'S001' }, { day: D2, roll: 'S002' }] }; project('SOUND');
    const at = (day) => ({ dayFilter: { days: [day], rolloverHour: 4, nonMediaByDay: true } });
    const r1 = await roll(c, 'SOUND', 'S001', { offload: { split }, options: at(DAY) }), n = kids.length;
    ok(r1.every(x => x.success) && names(r1.d.damaged).join() === 'T1.WAV' && r1.d.files === 2 && await until(() => alive() === 0), 'the first roll is checked before the next is copied');
    const r2 = await roll(c, 'SOUND', 'S002', { offload: { split }, options: at(D2) });
    ok(kids.length === n + 1 && r2.d.files === 1 && !r2.d.damaged.length && r2.d.whole.WAV === 1, 'the second has an answer of its own');
    eq((await call('card-days', c, 4)).damagedBefore, [{ project: 'SOUND', roll: 'S001', n: 1 }], 'the card comes back: one line, for the first roll');
  }

  console.log('\nthe second transmitter with the same file name');
  {
    const N = 'REC/00001_Wireless PRO.WAV', whole = makeWav({ dataBytes: 300000, random: true });
    const other = makeWav({ dataBytes: whole.length - makeWav({ dataBytes: 0 }).length, random: true });
    // The first is a recording that was never closed: as long as the second one, which is whole.
    const open = Buffer.from(whole); open.writeUInt32LE(0, open.indexOf(Buffer.from('data')) + 4);
    const one = cardOf([[N, hurt(whole, open, 'a WAV')]]), two = cardOf([[N, other]]); project('TX');
    ok(fs.statSync(path.join(one, N)).size === fs.statSync(path.join(two, N)).size, 'same name, size and date');
    const r1 = await roll(one, 'TX', 'S001'); ok(r1.d.damaged.length === 1 && r1.d.damaged[0].what === 'open', 'the first is damaged');
    ok((await call('card-days', two, 4)).damagedBefore.length === 0 && (await newOnly('TX', two)).check.totalIngested === 0, 'the second is not known by it, and new');
    const r2 = await roll(two, 'TX', 'S002'); ok(r2.d.whole.WAV === 1 && drives('TX').every(d => damagedIn(d).length === 1), 'it is whole, and the entry of the first stays');
    const again = await newOnly('TX', two), r3 = await roll(two, 'TX', 'S003', { skipKeys: again.skipKeys });
    ok(again.skipKeys.length === 1 && again.check.knownDamaged.length === 0 && r3.d.known.length === 0, 'again with "Copy only what is new": no damaged file is passed over');
    const back = await newOnly('TX', one), r4 = await roll(one, 'TX', 'S004', { skipKeys: back.skipKeys });
    ok(back.skipKeys.length === 1 && r4.d.known.length === 1 && r4.d.known[0].roll === 'S001', 'the first again: it is');
  }

  console.log('\na card that another reader gives whole');
  // An MTS has no end test: its answer is "start", and that ends the entry as "whole" does.
  const mts = Buffer.concat(Array.from({ length: 1600 }, (_, i) => Buffer.concat([Buffer.from([0x47]), H.bytes('ts' + i, 187)])));
  for (const [kind, backupFails] of [['RW2', false], ['RW2', true], ['MTS', false], ['MTS', true]]) {
    console.log('  ' + kind);
    const name = project('READER_' + kind + (backupFails ? '_B' : '')), rel = 'DCIM/P5.' + kind, w = kind === 'MTS' ? mts : M.makeRw2({ seed: 5, width: 400, height: 300 }), bad = hurt(w, M.withBeginningOf(w, 0, 4096), 'an ' + kind), T = new Date('2026-12-19T10:00:00Z');
    const c = cardOf([['P1.JPG', jpg(1)], ['P5.' + kind, bad]]), put = (b) => { fs.writeFileSync(path.join(c, rel), b); fs.utimesSync(path.join(c, rel), T, T); };
    ok((await roll(c, name, 'A001')).d.damaged[0].what === 'beginning', 'read badly: the beginning is missing');
    put(w); let k = await newOnly(name, c);
    ok(k.check.totalIngested === 2 && k.check.perDay[DAY].damaged === 1 && (await call('card-days', c, 4)).damagedBefore[0].n === 1, 'whole now, not offloaded again: the setup still warns, twice');
    ok((await roll(c, name, 'A002', { skipKeys: k.skipKeys })).d.known.length === 1, 'and "Copy only what is new" is not silent about it');
    const [main, backup] = drives(name), target = path.join(rollDir(backup, 'A003'), rel), purge = nocache.purgeFileCache;
    // The copy on the Backup is spoiled before it is read back.
    const off = patch(nocache, 'purgeFileCache', (f) => { if (backupFails && f === target) otherBytes(f); return purge(f); });
    const r = await roll(c, name, 'A003'); off();
    ok(r[0].success && r[1].success === !backupFails && !r.d.damaged.length && r.d[kind === 'MTS' ? 'start' : 'whole'][kind] === 1, 'offloaded again' + (backupFails ? ', and the copy on the Backup fails' : ''));
    ok(damagedIn(main).length === 0 && damagedIn(backup).length === (backupFails ? 1 : 0), 'the entry has ended on Main' + (backupFails ? ' and stays on the Backup' : ' and on the Backup'));
    k = await newOnly(name, c);
    ok(k.check.knownDamaged.length === (backupFails ? 1 : 0) && k.check.perDay[DAY].damaged === (backupFails ? 1 : 0) && (await call('card-days', c, 4)).damagedBefore.length === (backupFails ? 1 : 0), backupFails ? 'the setup goes on warning' : 'and the setup is silent');
    ok((await roll(c, name, 'A004', { skipKeys: k.skipKeys })).d.known.length === (backupFails ? 1 : 0), 'so does the next offload');
  }
  {
    // The mark readAgain ends the same way.
    const rel = 'DCIM/P7.JPG', c = cardOf([['P1.JPG', jpg(1)], ['P7.JPG', cutJpg(7)]]); project('MARK');
    onFork = { then: () => otherBytes(path.join(c, rel)) }; await roll(c, 'MARK', 'A001'); reset();
    const e = damagedIn(drives('MARK')[0])[0], f = { path: rel, size: e.size, mtime: e.mtime, sample: async () => e.sample };
    await P.rememberDamage(drives('MARK')[0], { roll: 'A002', dayFolder: '', entries: [], answered: [], whole: [Object.assign({}, f, { sample: async () => 'x' })] });
    ok(e.readAgain && damagedIn(drives('MARK')[0]).length === 1, 'a file with another sample does not end the mark');
    await P.rememberDamage(drives('MARK')[0], { roll: 'A002', dayFolder: '', entries: [], answered: [], whole: [f] });
    ok(damagedIn(drives('MARK')[0]).length === 0, 'the same file found whole does');
  }

  console.log('\nthe full window: no check, nothing changes');
  {
    const n = kids.length, c = three();
    const r = await call('start-copy', { sources: [{ name: 'CARD', path: c, counter: '001' }], destinations: [{ path: H.fresh('full'), name: 'D' }], options: { mode: 'pro', proAlgo: 'xxh64', proDoubleRead: true, folderTemplate: '{counter}_{cardname}', writeSentinel: false } });
    ok(r[0].success && !('damage' in r[0]) && kids.length === n, 'no process and no field on the result');
  }

  console.log('\nthe answer as the panel and the reports read it');
  {
    const ctx = { console, Date, Math, JSON }; ctx.window = ctx; ctx.self = ctx; vm.createContext(ctx);
    const html = fs.readFileSync(path.join(H.ROOT, 'src/renderer/popover.html'), 'utf8');
    for (const f of [...html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g)].map(m => 'src/shared/' + m[1]).concat('src/renderer/popover/logic.js')) vm.runInContext(fs.readFileSync(path.join(H.ROOT, f), 'utf8'), ctx, { filename: f });
    const L = (n) => vm.runInContext(n, ctx), copy = (o) => JSON.parse(JSON.stringify(o)), prefs = await call('offload-prefs-load');
    const rw = M.makeRw2({ seed: 8 }), c = cardOf([['P1.JPG', jpg(1)], ['P8.RW2', hurt(rw, M.cut(rw, 0.9), 'an RW2')], ['P9.JPG', Buffer.alloc(0)]]); project('PANEL');
    const setup = async (onlyNew) => {
      const days = await call('card-days', c, 4), state = await call('project-state', 'PANEL'), check = await call('project-card-check', 'PANEL', c, 4);
      const vol = { name: 'CARD', label: 'CARD', path: c, fsType: 'sdcard', camera: { brand: 'Panasonic', model: 'DC-S1M2' } };
      return Object.assign({ card: vol, projectName: 'PANEL', projectMode: 'existing', projectExists: true, days, allDays: days.days, state, check, dayFor: {} }, L('proposeFor')({ card: vol, days, state, check, today: '2026-12-29' }), { onlyNew, ticked: [DAY], fileUnder: DAY });
    };
    const go = async (onlyNew) => {
      const su = await setup(onlyNew), keys = Object.values(su.check.skipKeysByDay).flat();
      const rolls = copy(L('rollPayloads')(su, prefs, { appVersion: '1', skipKeys: keys, skipKeysByDay: su.check.skipKeysByDay }));
      const res = copy(await call('start-copy', rolls[0].payload)), sum = L('summarizeRun')(rolls, { 0: res }, su, prefs), one = L('summarize')(res, su, prefs);
      const said = [];
      const fin = await F.finishRoll(copy({ results: res, summary: { kind: one.kind, title: one.title, lead: one.lead }, project: 'PANEL', roll: rolls[0].roll, media: 'camera', dayNo: rolls[0].dayNo, shootDate: DAY, operator: 'x', role: 'DIT', verifyLevel: 'reread', verifyLabel: 'x',
        startedAt: Date.now() - 1000, endedAt: Date.now(), source: { path: c, name: 'CARD' }, eject: true }), { userData: H.fresh('ud'), runDests: rolls[0].payload.destinations, skipKeys: rolls[0].payload.options.skipKeys || [], mode: 'pro', damage: res[0].damage, appVersion: '1', fontUrl: '',
        printPdf: async () => Buffer.from('%PDF-1.4'), notify: (o) => { said.push(o); return true; }, eject: async () => { said.push('EJECTED'); return { ok: true }; }, mounted: async () => true, cardPrint: async () => 'same' });
      return { su, rolls, res, sum, one, fin, said, csv: fs.readFileSync(fin.reports.rollCsv, 'utf8') };
    };
    let g = await go(false);
    ok(g.rolls[0].payload.options.offload.damageCheck === true && g.res[0].damage.damaged.length === 2, 'the panel asks for the check, the answer survives the way to the page');
    ok(g.one.kind === 'damaged' && g.one.title === '2 files damaged' && g.one.lead === 'Do not format this card. These files may still be recovered from it. 2 copies verified, with the same damage.', 'one roll: ' + g.one.title + '. ' + g.one.lead);
    ok(g.one.lines.includes('P8.RW2: the end is missing') && g.one.lines.includes('P9.JPG: empty file'), 'its lines: ' + g.one.lines.slice(0, 2).join(' / '));
    ok(g.sum.kind === 'damaged' && g.sum.title === '2 files damaged' && g.sum.rows[0].kind === 'damaged' && g.sum.namesDamage, 'summarizeRun: ' + g.sum.title + ', row "' + g.sum.rows[0].state + '"');
    ok(g.fin.verified && g.fin.ejectError === '2 files are damaged; the card stays in.' && !g.said.includes('EJECTED') && g.said[0].title === 'A001: 2 files damaged', 'the finish step: ' + g.said[0].title + ', ' + g.fin.ejectError);
    ok(/P8\.RW2.*damaged: the end is missing/.test(g.csv) && /P9\.JPG.*damaged: empty file/.test(g.csv) && /P1\.JPG.*only partly checked/.test(g.csv), 'the CSV says it per file');
    const su = await setup(true);
    ok(L('damagedBeforeLines')(L('damagedBeforeOf')(su.days))[0].join('') === '2 files on this card were damaged when it was offloaded as A001 in PANEL. Do not format this card.' && L('damagedOfThem')(su.check.perDay[DAY].damaged) === '2 of them are damaged. Do not format this card.', 'the setup warns above the dates and under the date');
    // A card with whole files only, and a sound card with two dates, the damage in the first.
    const go2 = async (card, name, ticked, media) => {
      project(name);
      const days = await call('card-days', card, 4), state = await call('project-state', name), check = await call('project-card-check', name, card, 4);
      const vol = { name: 'CARD', label: 'CARD', path: card, fsType: 'sdcard', camera: media === 'sound' ? { brand: 'Zoom', model: 'F6', audio: true } : { brand: 'Panasonic', model: 'DC-S1M2' } };
      const su = Object.assign({ card: vol, projectName: name, projectMode: 'existing', projectExists: true, days, allDays: days.days, state, check, onlyNew: false, dayFor: {} }, L('proposeFor')({ card: vol, days, state, check, today: '2026-12-29' }), { ticked, fileUnder: ticked[0] });
      const rolls = copy(L('rollPayloads')(su, prefs, { appVersion: '1' })), out = {}, fins = {}, said = [], runId = rolls.length > 1 ? 'r1' : '';
      const deps = (p, dmg) => ({ userData: H.fresh('ud-' + name), runDests: p.destinations, skipKeys: [], mode: 'pro', damage: dmg, appVersion: '1', fontUrl: '', printPdf: async () => Buffer.from('%PDF-1.4'),
        notify: (o) => { said.push(o); return true; }, eject: async () => { said.push('EJECTED'); return { ok: true }; }, mounted: async () => true, cardPrint: async () => 'same' });
      for (const [i, r] of rolls.entries()) {
        out[i] = copy(await call('start-copy', r.payload));
        const s = L('summarize')(out[i], su, prefs);
        fins[i] = await F.finishRoll(copy({ results: out[i], summary: { kind: s.kind, title: s.title, lead: s.lead }, project: name, roll: r.roll, media, dayNo: r.dayNo, shootDate: r.day || ticked[0], operator: 'x', role: 'DIT', verifyLevel: 'reread', verifyLabel: 'x', runId,
          split: r.payload.options.offload.split || null, startedAt: Date.now() - 1000, endedAt: Date.now(), source: { path: card, name: 'CARD' }, eject: !runId }), deps(r.payload, out[i][0].damage));
      }
      const end = runId ? await F.finishRun(copy({ runId, project: name, source: { path: card }, rolls: rolls.map(r => ({ roll: r.roll, dayNo: r.dayNo, shootDate: r.day })), eject: true }), deps(rolls[0].payload, null)) : null;
      return { rolls, out, fins, said, end, su, one: L('summarize')(out[0], su, prefs), sum: L('summarizeRun')(rolls, out, su, prefs, null, fins) };
    };
    const w = await go2(cardOf([['P1.JPG', jpg(21)], ['P2.RW2', M.makeRw2({ seed: 22 })]]), 'WHOLE', [DAY], 'camera');
    ok(w.one.kind === 'verified' && w.sum.kind === 'verified' && !w.one.namesDamage && /^Not a card/.test(w.fins[0].ejectError) && !w.su.days.damagedBefore.length, 'a whole card: green as ever, and the check does not hold the eject back (a test folder is no volume, that is all); ' + w.one.lines.join(' / '));
    const a = makeWav({ dataBytes: 200000, random: true }), D2 = '2026-12-21';
    const s = await go2(cardOf([['T1/T1.WAV', hurt(a, M.cut(a, 0.5), 'a WAV')], ['T2/T2.WAV', makeWav({ dataBytes: 210000, random: true }), D2 + 'T10:00:00Z']]), 'ROLLS', [DAY, D2], 'sound');
    ok(s.rolls.length === 2 && s.sum.kind === 'damaged' && s.sum.title === '1 file damaged' && s.sum.rows.map(r => r.kind).join() === 'damaged,verified' && s.sum.lines.includes('S001: T1.WAV: the end is missing'), 'two rolls: ' + s.sum.title + '; rows "' + s.sum.rows.map(r => r.state).join('", "') + '"; ' + s.sum.lines[0]);
    ok(s.sum.lead === 'Do not format this card. This file may still be recovered from it. 2 copies of each verified, with the same damage.' && s.end.ejectError === '1 file is damaged; the card stays in.' && !s.said.includes('EJECTED') && s.said.at(-1).title === 'S001 to S002: 1 file damaged', 'the lead, the notification and the eject of the whole offload: ' + s.said.at(-1).title + ' / ' + s.said.at(-1).body);
    M.writeCard(c, [{ name: 'DCIM/P10.JPG', data: jpg(10) }]);
    g = await go(true);
    ok(g.one.kind === 'damaged' && g.one.lead === 'Do not format this card. 2 files offloaded earlier are damaged and may still be recovered from it. ' + g.rolls[0].roll + ': 2 copies verified.' && g.said[0].body.startsWith(g.one.lead + ' ') && g.one.lines.includes('P9.JPG: empty file (offloaded as A001)'), 'and a run that passes over them ends yellow: ' + g.one.lines[0]);
  }

  {
    const { overallProgress } = require('../src/shared/offload-run'), st = { cardBytes: 1000 }, plan = { destinations: 2, verifies: true };
    eq([overallProgress({ phase: 'check', copiedFiles: 3, totalFiles: 12 }, plan, st).fraction, overallProgress({ phase: 'check-card', copiedFiles: 1, totalFiles: 2, bytes: 50, totalBytes: 100 }, plan, st).fraction, overallProgress({ phase: 'check' }, plan, st).fraction], [0.25, 0.5, 0], 'the percentage beside the menu bar icon: files, then bytes');
  }
  ok(await until(() => alive() === 0) && MC.running() === 0, 'no process of the check has outlived this test');
  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); MC.endAll(); H.cleanup(); process.exit(1); });
