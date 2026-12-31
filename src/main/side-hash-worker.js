// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// One worker thread of side-hash.js: takes the pieces of files, in order, and
// answers with the MD5 of each file. It reads nothing from disk itself.
//
//   in   { id, b, n, back }  a piece: the first n bytes of b; back: return b
//        { id, end: true }   the file is complete
//        { id, drop: true }  the file was thrown away, no answer wanted
//   out  { cap, b }          a piece is done (b only when it was asked back)
//        { id, hex }         the MD5 of a file
//
// An error is not caught here: it ends the thread, and side-hash.js goes on
// without it.
'use strict';

const { parentPort } = require('worker_threads');
const { createHash } = require('crypto');

const open = new Map();   // id -> the hash being worked out

parentPort.on('message', (m) => {
  if (m.drop) { open.delete(m.id); return; }
  let h = open.get(m.id);
  if (!h) { h = createHash('md5'); open.set(m.id, h); }
  if (m.end) { open.delete(m.id); parentPort.postMessage({ id: m.id, hex: h.digest('hex') }); return; }
  h.update(new Uint8Array(m.b, 0, m.n));
  const cap = m.b.byteLength;
  if (m.back) parentPort.postMessage({ cap, b: m.b }, [m.b]);
  else parentPort.postMessage({ cap });
});
