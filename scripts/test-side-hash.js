#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Offload: the MD5 written beside xxHash64 (side-hash.js), from the outside:
// the REAL start-copy on real folders, with the real worker threads, and with
// threads that break, are slow, or never answer.
//
//   - every file of the roll gets the MD5 of the card's bytes, whatever its size;
//   - without the option, and at the levels that do not read back, nothing changes;
//   - no more than 256 MB wait for the threads, held back inside a file too,
//     and Cancel, a failed drive, a silent card and Pause work meanwhile;
//   - a broken thread costs MD5s and nothing else, and none outlives the run.
//
//   node scripts/test-side-hash.js
//
const STALL_MS = 1200;                   // a silent card is given up after this
process.env.INGESTO_STALL_MS = String(STALL_MS);
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const wt = require('worker_threads');

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' -> ' + JSON.stringify(x))); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
const MB = 1024 * 1024;

// Every thread the engine starts goes through here: counted, and replaced by
// a bad one when a test asks for it. Set before the engine is loaded.
const RealWorker = wt.Worker;
const threads = { started: 0, living: 0, inside: null, now: [], told: false };
const BAD = {
  // Breaks at the first piece of the n-th file it is given.
  breaks: (n) => `const {parentPort:p}=require('worker_threads'),c=require('crypto');const o=new Map();let seen=0;
    p.on('message',m=>{if(m.drop){o.delete(m.id);return;}if(!o.has(m.id)){if(++seen===${n})throw new Error('broken');o.set(m.id,c.createHash('md5'));}
    if(m.end){p.postMessage({id:m.id,hex:o.get(m.id).digest('hex')});return;}o.get(m.id).update(new Uint8Array(m.b,0,m.n));p.postMessage({cap:m.b.byteLength});});`,
  // Takes everything and never answers.
  mute: `require('worker_threads').parentPort.on('message',()=>{});`,
  // Answers nothing until the test says so (tell), then works through what waited.
  late: `const {parentPort:p}=require('worker_threads'),c=require('crypto');const o=new Map();let q=[];
    const go=m=>{if(m.drop){o.delete(m.id);return;}if(!o.has(m.id))o.set(m.id,c.createHash('md5'));
    if(m.end){p.postMessage({id:m.id,hex:o.get(m.id).digest('hex')});return;}o.get(m.id).update(new Uint8Array(m.b,0,m.n));p.postMessage({cap:m.b.byteLength});};
    p.on('message',m=>{if(m.go){const r=q||[];q=null;r.forEach(go);}else if(q)q.push(m);else go(m);});`,
};
wt.Worker = class extends RealWorker {
  constructor(file, o) {
    if (threads.inside) super(threads.inside, { ...o, eval: true }); else super(file, o);
    threads.started++; threads.living++; threads.now.push(this);
    this.once('exit', () => { threads.living--; threads.now = threads.now.filter(w => w !== this); });
    if (threads.told) this.postMessage({ go: true });
  }
};
const tell = () => { threads.told = true; for (const w of threads.now) w.postMessage({ go: true }); };
async function withThreads(code, fn) { threads.inside = code; threads.started = 0; threads.told = false; try { return await fn(); } finally { threads.inside = null; threads.told = false; } }
async function allGone() { for (let i = 0; i < 50 && threads.living; i++) await sleep(20); return threads.living === 0; }

const H = require('./lib/harness');
const L = H.loadMain({ version: 'test' });
const { call } = L;
const nocache = require('../src/main/nocache');
const { copyFanOut } = require('../src/main/copy-io');
const { newProHasher } = require('../src/main/hashing');
const { createSideHash, MAX_IN_FLIGHT, MAX_WORKERS } = require('../src/main/side-hash');

const opts = (x) => ({ mode: 'slow', proAlgo: 'xxh64', folderTemplate: '{counter}_{cardname}', writeSentinel: false,
  writeChecksum: true, cksumList: false, cksumMhl: false, ascMhl: true, extraHash: 'md5', ...x });
const start = (card, dst, o = {}) => call('start-copy', { sources: [{ name: 'A001', path: card, counter: '001' }],
  destinations: dst.map((p, i) => ({ name: 'D' + (i + 1), path: p })), options: opts(o) });
const mhlOf = (dir) => { const d = path.join(dir, 'ascmhl'); const n = fs.existsSync(d) && fs.readdirSync(d).filter(f => f.endsWith('.mhl')).sort().pop();
  return n ? fs.readFileSync(path.join(d, n), 'utf8') : ''; };
// rel -> { md5, action, first } of a manifest
const listed = (dir) => { const out = {};
  for (const b of mhlOf(dir).match(/<hash>[\s\S]*?<\/hash>/g) || []) {
    const rel = /<path[^>]*>([^<]*)</.exec(b)[1], m = /<md5 action="(\w+)"[^>]*>([0-9a-f]{32})</.exec(b);
    out[rel.normalize('NFC')] = { md5: m && m[2], action: m && m[1], tags: [...b.matchAll(/<(md5|xxh64|xxh128) /g)].map(x => x[1]).join(' ') };
  } return out; };
const right = (dir, card, rels) => { const l = listed(dir);
  return rels.every(r => l[r.normalize('NFC')] && l[r.normalize('NFC')].md5 === md5(fs.readFileSync(path.join(card, r)))) && Object.keys(l).length === rels.length; };
const warned = (R) => R.flatMap(r => r.errorList).filter(e => e.file === '(MD5)');
const big = (dir, name, mb) => { const p = path.join(dir, name); fs.writeFileSync(p, crypto.randomBytes(1000)); fs.truncateSync(p, mb * MB); return p; };
const until = async (f, ms = 60000) => { const t = Date.now(); while (!f() && Date.now() - t < ms) await sleep(10); return f(); };
const inTime = (p, ms) => Promise.race([p, sleep(ms).then(() => 'still waiting')]);

(async () => {
  const CARD = { 'DCIM/A.MOV': 20 * MB + 7, 'DCIM/B.MOV': 8 * MB, 'DCIM/C.RW2': 3 * MB, 'DCIM/D.JPG': 1 * MB, 'DCIM/E.XML': 900,
    'DCIM/EMPTY.JPG': 0, 'MISC/Été.txt': 'accent' };
  for (let i = 0; i < 12; i++) CARD['DCIM/P' + i + '.JPG'] = 200000 + i;
  const RELS = Object.keys(CARD);

  console.log('\nevery file of the roll');
  {
    const c = H.card(H.fresh('all-card'), CARD), d1 = H.fresh('all-1'), d2 = H.fresh('all-2');
    threads.started = 0;
    const R = await start(c, [d1, d2]);
    ok(R.length === 2 && R.every(r => r.success && !r.errors && !r.errorList.length), 'the copy succeeds, without a warning', R.map(r => r.errorList));
    ok(R.every(r => right(r.destPath, c, RELS)), 'both manifests give every file the MD5 of the card\'s bytes (0 bytes to 20 MB)', listed(R[0].destPath));
    ok(Object.values(listed(R[0].destPath)).every(x => x.tags === 'md5 xxh64' && x.action === 'original'), 'in front of xxHash64, as "original": it was not compared');
    ok((mhlOf(R[0].destPath).match(/<xxh64 action="verified"/g) || []).length === RELS.length, 'xxHash64 is still the one marked verified');
    ok(threads.started >= 1 && threads.started <= MAX_WORKERS, 'worked out in up to three threads (' + threads.started + ')');
    ok(await allGone(), 'and none of them is left after the run', threads.living);
    const P = await start(c, [H.fresh('all-pro')], { mode: 'pro', proDoubleRead: true });
    ok(P[0].success && right(P[0].destPath, c, RELS), 'the same when the card is read twice');
    const X = await start(c, [H.fresh('all-128')], { mode: 'pro', proAlgo: 'xxh128' });
    ok(X[0].success && Object.values(listed(X[0].destPath)).every(x => x.tags === 'md5 xxh128'), 'and in front of xxHash128');
    const M = await start(c, [H.fresh('all-md5')], { mode: 'pro', proAlgo: 'md5' });
    ok(M[0].success && Object.values(listed(M[0].destPath)).every(x => x.tags === 'md5' && x.action === 'verified'), 'a run that compares MD5 lists it once, as verified');
  }

  console.log('\nnothing changes without it');
  {
    const c = H.card(H.fresh('no-card'), CARD);
    threads.started = 0;
    for (const [label, o] of [['no option', { extraHash: undefined }], ['another word', { extraHash: 'sha1' }], ['a copy without verification', { mode: 'fast' }], ['size check', { mode: 'normal' }]]) {
      const R = await start(c, [H.fresh('no-d')], o);
      ok(R[0].success && threads.started === 0 && !/<md5/.test(mhlOf(R[0].destPath)), label + ': no thread, no MD5');
    }
  }

  console.log('\na thread that breaks');
  {
    const c = H.card(H.fresh('br-card'), CARD), d1 = H.fresh('br-1'), d2 = H.fresh('br-2');
    const R = await withThreads(BAD.breaks(2), () => start(c, [d1, d2]));
    const l = listed(R[0].destPath), none = RELS.filter(r => !l[r.normalize('NFC')].md5);
    ok(R.every(r => r.success && !r.errors && r.copiedFiles === RELS.length), 'the copy succeeds on both drives');
    ok(none.length > 0 && Object.keys(l).length === RELS.length, 'files without an MD5 stay in the manifest with xxHash64 (' + none.length + ')');
    ok(RELS.filter(r => l[r.normalize('NFC')].md5).every(r => l[r.normalize('NFC')].md5 === md5(fs.readFileSync(path.join(c, r)))), 'no MD5 that is there is wrong');
    const w = warned(R);
    ok(w.length === 1 && w[0].phase === 'warning' && new RegExp('MD5 of ' + none.length + ' file').test(w[0].error), 'one warning with their number', w);
    const A = await withThreads(BAD.breaks(1), () => start(c, [H.fresh('br-3')]));
    ok(A[0].success && warned(A).length === 1 && warned(A)[0].error.includes(' ' + RELS.length + ' files') && !/<md5/.test(mhlOf(A[0].destPath)), 'every thread broken: xxHash64 only, one warning', warned(A));
    const N = await withThreads('syntax error here', () => start(c, [H.fresh('br-4')]));
    ok(N[0].success && warned(N).length === 1, 'a thread that cannot even start: the same');
    ok(await allGone(), 'and none is left');
  }

  console.log('\nno more than 256 MB wait, inside a file too');
  {
    ok(MAX_IN_FLIGHT === 256 * MB, 'the limit');
    const src = big(H.fresh('lim'), 'BIG.MOV', 400), out = path.join(H.fresh('lim-d'), 'x');
    await withThreads(BAD.late, async () => {
      const side = createSideHash(), job = side.begin();
      let got = 0;
      const p = copyFanOut(src, [out], n => { got += n; }, await newProHasher('xxh64'), 1200, job);
      await until(() => got >= 256 * MB);
      await sleep(200);
      ok(got === 256 * MB && side.state().inFlight === 256 * MB, 'the read stops in the middle of the clip at 256 MB', [got / MB, side.state()]);
      tell();
      const r = await p; job.finish(); side.close();
      ok(r.complete && !r.failed[0] && got === 400 * MB && await job.hex === md5(fs.readFileSync(src)), 'and goes on when the threads catch up; the MD5 is right');
      ok(side.state().peak === 256 * MB && await allGone(), 'never more than 256 MB, and the threads end', side.state());
    });
    await withThreads(BAD.mute, async () => {
      const side = createSideHash({ silentMs: 500 }), job = side.begin();
      const r = await inTime(copyFanOut(src, [out], () => {}, await newProHasher('xxh64'), 1200, job), 8000);
      ok(r.complete === true && !r.failed[0] && await job.hex === null, 'threads that stop answering are given up: the copy goes on', r);
      side.stop();
    });
  }

  const held = async (o) => {   // a run held back by threads that do not answer
    const c = H.fresh('h-card'), d = H.fresh('h-dst'); big(c, 'BIG.MOV', 400);
    const make = nocache.createWriteStream, seen = { n: 0, ws: null };
    nocache.createWriteStream = function () { const w = make.apply(this, arguments); seen.ws = w;
      const wr = w.write; w.write = function (b) { seen.n += b.length; return wr.apply(this, arguments); }; return w; };
    try {
      const run = start(c, [d], o);
      await until(() => seen.n >= 256 * MB); await sleep(150);
      return { run, seen, c, d, stopped: seen.n === 256 * MB };
    } finally { nocache.createWriteStream = make; }
  };
  console.log('\nwhile the copy waits for the threads');
  {
    await withThreads(BAD.mute, async () => {
      const h = await held(); const t = Date.now();
      await call('cancel-copy');
      const R = await inTime(h.run, 5000);
      ok(h.stopped && R[0] && R[0].canceled === true && !R[0].errors && Date.now() - t < 1500, 'Cancel ends the run at once (' + (Date.now() - t) + ' ms)', R);
      ok(!fs.existsSync(path.join(h.d, '001_A001/BIG.MOV')) && !fs.existsSync(path.join(h.d, '001_A001/BIG.MOV.ingesto-part')), 'and leaves no half file');
      ok(await allGone(), 'and no thread');
    });
    await withThreads(BAD.mute, async () => {
      const h = await held(); const t = Date.now();
      h.seen.ws.destroy(new Error('drive gone'));
      const R = await inTime(h.run, 5000);
      ok(h.stopped && R[0] && R[0].success === false && R[0].errorList.some(e => /drive gone/.test(e.error) && e.origin === 'destination') && Date.now() - t < 1500, 'a drive that fails is reported at once', R);
      ok(await allGone(), 'and no thread is left');
    });
    await withThreads(BAD.late, async () => {
      const h = await held();
      const early = await inTime(h.run, 2 * STALL_MS);
      tell();
      const R = await inTime(h.run, 60000);
      ok(h.stopped && early === 'still waiting' && R[0] && R[0].success === true && right(R[0].destPath, h.c, ['BIG.MOV']), 'a wait longer than the card may be silent is not blamed on the card', R[0] && R[0].errorList);
    });
    await withThreads(BAD.late, async () => {
      const h = await held();
      await call('pause-copy');
      tell();
      const through = await until(() => h.seen.n === 400 * MB), early = await inTime(h.run, 1500);
      ok(h.stopped && through && early === 'still waiting', 'Pause holds the run once the file is through');
      await call('resume-copy');
      const R = await inTime(h.run, 60000);
      ok(R[0] && R[0].success === true && right(R[0].destPath, h.c, ['BIG.MOV']), 'and it goes on afterwards', R);
    });
    await withThreads(BAD.late, async () => {
      const open = fs.createReadStream; let n = 0;
      fs.createReadStream = (p, o) => new Readable({ highWaterMark: 8 * MB, read() { if (n++ < 40) this.push(Buffer.alloc(8 * MB, n)); } });
      const side = createSideHash(), job = side.begin();
      let err = null;
      until(() => side.state().inFlight === 256 * MB).then(tell);
      try { await inTime(copyFanOut('card', [path.join(H.fresh('sil'), 'x')], () => {}, await newProHasher('xxh64'), STALL_MS, job), 60000); }
      catch (e) { err = e; } finally { fs.createReadStream = open; }
      ok(err && err.stalled === true && side.state().peak === 256 * MB, 'a card that goes silent after such a wait is still noticed', err && err.message);
      side.stop();
    });
    ok(await allGone(), 'no thread is left');
  }

  console.log('\nfiles that are thrown away');
  {
    const c = H.card(H.fresh('ch-card'), { 'A.MOV': 9 * MB, 'B.MOV': 9 * MB, 'C.MOV': 9 * MB });
    const open = fs.createReadStream, target = path.join(c, 'B.MOV');
    fs.createReadStream = function (p) { const s = open.apply(this, arguments);
      if (p === target) s.once('end', () => fs.appendFileSync(p, 'more')); return s; };
    let R; try { R = await start(c, [H.fresh('ch-d')]); } finally { fs.createReadStream = open; }
    ok(R[0].failedFiles.join() === 'B.MOV' && right(R[0].destPath, c, ['A.MOV', 'C.MOV']), 'changed on the card: no copy, no MD5; the others have theirs', R[0].errorList);
    ok(!warned(R).length, 'and it does not count as an MD5 that is missing');
    const side = createSideHash(), a = side.begin(); a.update(Buffer.alloc(100)); a.discard();
    ok(await a.hex === null, 'a job thrown away answers null');
    side.close(); ok(await allGone(), 'and does not keep its thread');
  }

  H.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
