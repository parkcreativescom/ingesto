// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Small WAV files with a real header, for the recorder tests and for the test
// cards (scripts/offload-test-card.sh): a RIFF or RF64 file with a bext chunk
// (the Broadcast Wave header, EBU Tech 3285) that names a recorder, and an
// iXML chunk. The sound itself is silence, or random bytes for a test card.
//
//   const W = require('./lib/wav');
//   const buf = W.makeWav({ originator: 'Sound Dev: 702T S#GR1112089007', description: 'sSPEED=023.976-ND\r\nsTAKE=1', dataBytes: 480 });
//   W.writeWav('/tmp/x.WAV', { rf64: true });
//
//   node scripts/lib/wav.js OUT.WAV [--originator T] [--description T] [--history T]
//        [--date YYYY-MM-DD] [--project T] [--scene T] [--data BYTES] [--random] [--no-bext] [--rf64]
//
// makeWav options (all optional):
//   originator, originatorReference, description, codingHistory   bext text
//   originationDate 'YYYY-MM-DD', originationTime 'HH:MM:SS'
//   ixml        a string (the chunk as it is) or { project, scene }
//   noBext      leave the bext chunk out
//   bextAfterData  put bext and iXML after the data chunk (some recorders do)
//   rf64        RF64 with a ds64 chunk, the real sizes in it
//   dataBytes   the sound, in bytes (default 96)
//   random      random bytes instead of silence
//   cutAt    cut the file to this length (a file that stops in the middle)
//   junkChunks  how many small odd-sized chunks of no meaning go before the bext (default 0)
'use strict';
const fs = require('fs');
const crypto = require('crypto');

function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; }
function u64(n) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; }
function field(text, size) {
  const b = Buffer.alloc(size);
  Buffer.from(String(text == null ? '' : text), 'latin1').copy(b, 0, 0, size);
  return b;
}
// A chunk: id, size, data, a pad byte when the size is odd.
function chunk(id, data, sizeOverride) {
  const d = Buffer.isBuffer(data) ? data : Buffer.from(data);
  return Buffer.concat([Buffer.from(id, 'latin1'), u32(sizeOverride != null ? sizeOverride : d.length), d, d.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

function bextChunk(o) {
  const hist = Buffer.from(String(o.codingHistory || ''), 'latin1');
  const body = Buffer.concat([
    field(o.description, 256), field(o.originator, 32), field(o.originatorReference, 32),
    field(o.originationDate || '2026-12-19', 10), field(o.originationTime || '10:00:00', 8),
    Buffer.alloc(8),                        // TimeReference
    Buffer.from([1, 0]),                    // Version
    Buffer.alloc(64), Buffer.alloc(10), Buffer.alloc(180),   // UMID, loudness, reserved
    hist,
  ]);
  return chunk('bext', body);
}
function ixmlChunk(x) {
  const xml = typeof x === 'string' ? x
    : '<?xml version="1.0" encoding="UTF-8"?><BWFXML><IXML_VERSION>1.5</IXML_VERSION>'
      + (x.project != null ? '<PROJECT>' + x.project + '</PROJECT>' : '') + (x.scene != null ? '<SCENE>' + x.scene + '</SCENE>' : '') + '<TAKE>1</TAKE></BWFXML>';
  return chunk('iXML', Buffer.from(xml, 'utf8'));
}

function makeWav(opts) {
  const o = opts || {};
  const dataBytes = o.dataBytes != null ? o.dataBytes : 96;
  const fmt = chunk('fmt ', Buffer.concat([Buffer.from([1, 0, 1, 0]), u32(48000), u32(48000 * 3), Buffer.from([3, 0, 24, 0])]));
  const data = o.random ? crypto.randomBytes(dataBytes) : Buffer.alloc(dataBytes);
  const dataChunk = chunk('data', data, o.rf64 ? 0xFFFFFFFF : dataBytes);
  const meta = [];
  if (!o.noBext) meta.push(bextChunk(o));
  if (o.ixml) meta.push(ixmlChunk(o.ixml));
  const junk = [];
  for (let i = 0; i < (o.junkChunks || 0); i++) junk.push(chunk('JUNK', Buffer.from('jk' + i)));
  const before = o.bextAfterData ? [fmt, ...junk, dataChunk, ...meta] : [fmt, ...junk, ...meta, dataChunk];
  let body = Buffer.concat(before);
  let head;
  if (o.rf64) {
    const ds64 = chunk('ds64', Buffer.concat([u64(4 + 36 + body.length), u64(dataBytes), u64(0), u32(0)]));
    body = Buffer.concat([ds64, body]);
    head = Buffer.concat([Buffer.from('RF64'), u32(0xFFFFFFFF), Buffer.from('WAVE')]);
  } else {
    head = Buffer.concat([Buffer.from('RIFF'), u32(4 + body.length), Buffer.from('WAVE')]);
  }
  const all = Buffer.concat([head, body]);
  return o.cutAt != null ? all.subarray(0, o.cutAt) : all;
}
function writeWav(file, opts) { fs.writeFileSync(file, makeWav(opts)); return file; }

module.exports = { makeWav, writeWav };

// The command line, for the test cards.
if (require.main === module) {
  const a = process.argv.slice(2);
  const out = a.shift();
  if (!out) { console.error('usage: node wav.js OUT.WAV [--originator T] [--description T] [--history T] [--date D] [--project T] [--scene T] [--data N] [--random] [--no-bext] [--rf64]'); process.exit(2); }
  const o = {};
  while (a.length) {
    const k = a.shift();
    if (k === '--originator') o.originator = a.shift();
    else if (k === '--description') o.description = a.shift();
    else if (k === '--history') o.codingHistory = a.shift();
    else if (k === '--date') o.originationDate = a.shift();
    else if (k === '--project') o.ixml = Object.assign(o.ixml || {}, { project: a.shift() });
    else if (k === '--scene') o.ixml = Object.assign(o.ixml || {}, { scene: a.shift() });
    else if (k === '--data') o.dataBytes = Number(a.shift());
    else if (k === '--random') o.random = true;
    else if (k === '--no-bext') o.noBext = true;
    else if (k === '--rf64') o.rf64 = true;
    else { console.error('unknown option ' + k); process.exit(2); }
  }
  writeWav(out, o);
}
