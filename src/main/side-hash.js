// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// A second fingerprint beside the one that is compared: the MD5 of the card's
// bytes, worked out in up to three worker threads while the file is copied, so
// that the copy hardly waits for it. It is written into the manifest and never
// compared; xxHash64 stays the only hash that decides about a copy.
//
//   const side = createSideHash({ canceled })      no thread is started yet
//   const job = side.begin()                       one file
//     job.update(chunk)   takes a copy of the piece. Returns null, or a promise
//                         when no more may come until it resolves: too much is
//                         waiting for the threads. Never throws.
//     job.finish()        the file is complete
//     job.discard()       the file was thrown away: its MD5 will be null
//     job.hex             promise of the MD5, or null when there is none
//   side.close()          no more files: the threads end after the last answer
//   side.stop()           they end now; every MD5 still open is null
//
// Whatever goes wrong here costs the MD5 of some files and nothing else: a
// thread that breaks off, or stops answering, takes the files it was working
// on with it, and nobody waits for it any longer.
'use strict';

const path = require('path');
const { Worker } = require('worker_threads');

const MB = 1024 * 1024;
const MAX_WORKERS = 3;
const MAX_IN_FLIGHT = 256 * MB;   // over all files, pieces handed over and not yet done
const BLOCK = 8 * MB;             // the piece the copy reads (copy-io.js, CHUNK)
const SMALL = 1 * MB;             // up to here a piece gets a buffer of its own size
const TICK_MS = 100;
const SILENT_MS = 30000;          // no answer at all for this long while someone waits

function createSideHash(o) {
  const opt = o || {};
  const canceled = opt.canceled || (() => false);
  const maxInFlight = opt.maxInFlight || MAX_IN_FLIGHT;
  const silentTicks = Math.ceil((opt.silentMs || SILENT_MS) / TICK_MS);
  const workerFile = opt.workerFile || path.join(__dirname, 'side-hash-worker.js');

  const workers = [];     // the living ones: { thread, bytes, jobs: Map(id -> job) }
  let spare = [];         // full-size buffers that came back, used again
  let started = 0, nextId = 1, inFlight = 0, peak = 0;
  let closed = false, stopped = false;
  let waiting = [];       // the copies held back: resolve functions
  let timer = null, answers = 0, seenAnswers = 0, quiet = 0;

  const room = () => stopped || inFlight + BLOCK <= maxInFlight;
  const openJobs = () => workers.some(w => w.jobs.size > 0);

  // Someone waits for a thread: look whether Cancel was pressed, and whether
  // the threads still answer. Counted in ticks, not on the clock, so that a
  // Mac that slept does not take its sleep for a silent thread.
  function watch() {
    if (timer || stopped) return;
    seenAnswers = answers; quiet = 0;
    timer = setInterval(() => {
      if (!waiting.length && !(closed && openJobs())) { clearInterval(timer); timer = null; return; }
      if (canceled()) { stop(); return; }
      if (answers !== seenAnswers) { seenAnswers = answers; quiet = 0; return; }
      if (++quiet >= silentTicks) for (const w of workers.slice()) if (w.jobs.size || w.bytes) lose(w);
    }, TICK_MS);
  }
  // After every change: let the copy go on, or end the threads.
  function settle() {
    if (room() && waiting.length) { const go = waiting; waiting = []; for (const f of go) f(); }
    if (closed && !stopped && !openJobs()) stop();
  }
  // A thread that is of no use any more: its files stay without an MD5.
  function lose(w) {
    const i = workers.indexOf(w);
    if (i < 0) return;
    workers.splice(i, 1);
    inFlight -= w.bytes; w.bytes = 0;
    for (const job of w.jobs.values()) job.give(null);
    w.jobs.clear();
    Promise.resolve(w.thread.terminate()).catch(() => {});
    settle();
  }
  function startWorker() {
    started++;
    const w = { thread: new Worker(workerFile), bytes: 0, jobs: new Map() };
    w.thread.on('message', (m) => {
      if (!workers.includes(w)) return;
      answers++;
      if (m.cap) {
        w.bytes -= m.cap; inFlight -= m.cap;
        if (m.b && !closed && inFlight + (spare.length + 1) * BLOCK <= maxInFlight) spare.push(m.b);
      } else {
        const job = w.jobs.get(m.id);
        w.jobs.delete(m.id);
        if (job) job.give(m.hex);
      }
      settle();
    });
    w.thread.on('error', () => lose(w));
    w.thread.on('messageerror', () => lose(w));
    w.thread.on('exit', () => lose(w));
    workers.push(w);
    return w;
  }
  // The thread for the next file: one with nothing to do, a new one, or the
  // one with the least left. null when there is none any more.
  function pick() {
    const idle = workers.find(w => !w.jobs.size && !w.bytes);
    if (idle) return idle;
    if (started < MAX_WORKERS) { try { return startWorker(); } catch (_) {} }
    return workers.reduce((a, w) => (!a || w.bytes < a.bytes ? w : a), null);
  }

  function begin() {
    let give, over = false;
    const job = { hex: new Promise(r => { give = r; }) };
    job.give = (hex) => { over = true; give(hex); };
    const w = stopped || closed ? null : pick();
    const id = nextId++;
    if (w) w.jobs.set(id, job); else job.give(null);
    // `over`: finished, thrown away, or its thread is gone.
    const post = (m, move) => { try { w.thread.postMessage(m, move); } catch (_) { lose(w); } };
    job.update = (chunk) => {
      if (over) return null;
      const n = chunk.length;
      let b;
      try {
        b = n > SMALL && n <= BLOCK ? (spare.pop() || new ArrayBuffer(BLOCK)) : new ArrayBuffer(n);
        new Uint8Array(b).set(chunk);
      } catch (_) { lose(w); return null; }
      const cap = b.byteLength;
      w.bytes += cap; inFlight += cap; if (inFlight > peak) peak = inFlight;
      while (spare.length && inFlight + spare.length * BLOCK > maxInFlight) spare.pop();
      post({ id, b, n, back: cap === BLOCK }, [b]);
      if (room()) return null;
      watch();
      return new Promise(r => { waiting.push(r); });
    };
    job.finish = () => { if (over) return; over = true; post({ id, end: true }); };
    job.discard = () => {
      if (over) return;
      post({ id, drop: true });
      w.jobs.delete(id); job.give(null); settle();
    };
    return job;
  }
  function close() {
    if (closed) return;
    closed = true; spare = [];
    settle();
    if (!stopped) watch();
  }
  function stop() {
    if (stopped) return;
    stopped = true; closed = true; spare = [];
    if (timer) { clearInterval(timer); timer = null; }
    for (const w of workers.slice()) lose(w);
    settle();
  }
  return { begin, close, stop,
    // For the tests: what is running and how much was waiting at most.
    state: () => ({ workers: workers.length, started, inFlight, peak, stopped }) };
}

module.exports = { createSideHash, MAX_WORKERS, MAX_IN_FLIGHT };
