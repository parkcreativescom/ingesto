// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// WAV, RF64 and BW64: does the sound end inside the file, and was the header
// closed when the recording stopped?
//
//   check(f) -> { what, end }
//       what  ''  'end'  the sound, or a part in front of it, runs past the end of
//                        the file, or there is no sound part at all
//             'open'     the header states no length (0 or FFFFFFFF) while sound
//                        follows, or a smaller one than there is
//             'empty-sound'  no length and nothing behind it
//       end   false: nothing here to test the end with
//   ENDINGS   the endings these files have
'use strict';

const ENDINGS = new Set(['wav', 'bwf', 'rf64']);
const NO_LENGTH = 0xffffffff, WRAP = 2 ** 32;
const MAX_PARTS = 10000, STEP = 1024 * 1024, MAX_ZEROS = 64 * STEP;
const text = (b) => b.toString('latin1', 0, 4);
const isName = (b) => b.length >= 4 && /^[\x20-\x7e]{4}$/.test(text(b));
const long = (b, o) => Number(b.readBigUInt64LE(o));

// Only zeros from place a to the end. Of a very long run the first 64 MB say it.
function onlyZeros(f, a) {
  for (let p = a; p < f.size && p < a + MAX_ZEROS; p += STEP) if (f.at(p, STEP).some(v => v !== 0)) return false;
  return true;
}
// A part with a name and a size that ends inside the file. Some programs leave the
// byte out that makes a length even, some count it: one byte earlier or later counts too.
const partAt = (f, at) => [0, 1, -1].some(d => {
  const h = f.at(at + d, 8);
  return h.length === 8 && isName(h) && at + d + 8 + h.readUInt32LE(4) <= f.size + 1;
});

function check(f) {
  const missing = { what: 'end', end: true }, whole = { what: '', end: true }, notSaid = { what: '', end: false };
  let p = 12, real = 0, second = 0;
  for (let n = 0; p + 8 <= f.size; n++) {
    const h = f.at(p, 8), size = h.readUInt32LE(4), body = p + 8;
    if (!isName(h) || n > MAX_PARTS) return notSaid;
    if (text(h) === 'data') return soundPart(size);
    if (body + size > f.size) return missing;
    if (text(h) === 'ds64' && size >= 16) real = long(f.at(body, 16), 8);
    // Bytes in a second, as stated or as the size of one sample says; the larger one.
    if (text(h) === 'fmt ' && size >= 14) { const b = f.at(body, 14); second = Math.max(b.readUInt32LE(8), b.readUInt32LE(4) * b.readUInt16LE(12)); }
    p = body + size;
    if (size % 2 && !(isName(f.at(p, 4)) && !isName(f.at(p + 1, 4)))) p++;
  }
  return missing;

  function soundPart(stated) {
    const body = p + 8, there = f.size - body, size = stated === NO_LENGTH && real ? real : stated;
    if (size === 0 || size === NO_LENGTH) {
      if (!there) return { what: 'empty-sound', end: true };
      if (size === 0 && partAt(f, body)) return whole;               // closed without sound
      return onlyZeros(f, body) ? notSaid : { what: 'open', end: true };
    }
    if (size > there) return missing;
    const end = body + size, rest = there - size;
    if (!second || rest <= second || partAt(f, end)) return whole;
    // A length of 32 bits starts again from 0 at 4 GB: the file is whole, its header cannot say so.
    for (let far = end + WRAP; far <= f.size; far += WRAP) if (f.size - far <= 1 || partAt(f, far)) return notSaid;
    return onlyZeros(f, end) ? whole : { what: 'open', end: true };
  }
}

module.exports = { check, ENDINGS };
