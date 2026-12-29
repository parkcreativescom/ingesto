#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Draws the menu bar icons: an SD card outline (no card) and a filled card
// (a card is mounted). Template images, black on transparent: macOS tints them
// for light and dark menu bars because the file names end in "Template".
// Written here rather than drawn by hand so the glyph can be adjusted and
// rebuilt without an image editor, and nothing is downloaded.
//
//   node scripts/make-tray-icons.js     writes build-resources/tray*Template*.png
'use strict';
const fs   = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'build-resources');

// ── The glyph, in points on a 16 x 16 grid ──────────────────────────────────
// Card body: a portrait rectangle with the top right corner cut, as SD cards
// are. Square corners, as everything in the panel: R only takes the point off.
const BODY = [[3, 1], [10, 1], [13, 4], [13, 15], [3, 15]];
const R = 0.3;        // corner radius
const STROKE = 1.35;  // outline weight
// Contacts: short bars under the top edge.
const CONTACTS = [[5.0, 3.0, 6.1, 6.2], [7.2, 3.0, 8.3, 6.2], [9.4, 3.6, 10.5, 6.2]];

// Inset a convex polygon (clockwise in screen coordinates) by d.
function inset(poly, d) {
  const n = poly.length, lines = [];
  for (let i = 0; i < n; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % n];
    const len = Math.hypot(x2 - x1, y2 - y1);
    // Inward normal for a clockwise polygon with y pointing down.
    const nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
    lines.push([[x1 + nx * d, y1 + ny * d], [x2 + nx * d, y2 + ny * d]]);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const [p1, p2] = lines[(i + n - 1) % n], [p3, p4] = lines[i];
    const den = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
    const a = p1[0] * p2[1] - p1[1] * p2[0], b = p3[0] * p4[1] - p3[1] * p4[0];
    out.push([(a * (p3[0] - p4[0]) - (p1[0] - p2[0]) * b) / den, (a * (p3[1] - p4[1]) - (p1[1] - p2[1]) * b) / den]);
  }
  return out;
}
// Distance from a point to a convex polygon, 0 inside.
function distTo(poly, x, y) {
  const n = poly.length;
  let inside = true, best = Infinity;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % n];
    const cross = (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1);
    if (cross < 0) inside = false;
    const dx = x2 - x1, dy = y2 - y1;
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)));
  }
  return inside ? 0 : best;
}
const CORE = inset(BODY, R), HOLE = inset(BODY, STROKE);
const inContact = (x, y) => CONTACTS.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);

// Coverage of one point of the glyph: 1 ink, 0 transparent.
function ink(kind, x, y) {
  const d = distTo(CORE, x, y);
  if (d > R) return 0;                              // outside the card
  if (kind === 'filled') return inContact(x, y) ? 0 : 1;
  if (distTo(HOLE, x, y) > 0) return 1;             // the outline
  return inContact(x, y) ? 1 : 0;                   // the contacts inside
}

// ── Raster and PNG ──────────────────────────────────────────────────────────
function render(kind, scale) {
  const size = 16 * scale, SS = 8;                  // 8 x 8 samples per pixel
  const px = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) for (let qx = 0; qx < size; qx++) {
    let hit = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++)
      hit += ink(kind, (qx + (sx + 0.5) / SS) / scale, (py + (sy + 0.5) / SS) / scale);
    const a = Math.round(255 * hit / (SS * SS));
    px.writeUInt32BE(a, (py * size + qx) * 4);       // r = g = b = 0, alpha
  }
  return png(size, size, px);
}
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;   // 8-bit RGBA
  const rows = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(rows, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const FILES = [
  ['trayTemplate.png', 'outline', 1], ['trayTemplate@2x.png', 'outline', 2],
  ['trayCardTemplate.png', 'filled', 1], ['trayCardTemplate@2x.png', 'filled', 2],
];
if (require.main === module) {
  for (const [name, kind, scale] of FILES) {
    fs.writeFileSync(path.join(OUT, name), render(kind, scale));
    console.log('wrote build-resources/' + name);
  }
}
module.exports = { render, FILES, ink, png };
