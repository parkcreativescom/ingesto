#!/usr/bin/env electron
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Draws Offload's app icon: a card and its copy behind it, the check on the
// card, in the colors of the panel (sand, white, park-blue; flat, square
// corners). Drawn here rather than in an image editor, and nothing is
// downloaded. macOS only (iconutil).
//
//   ./node_modules/.bin/electron scripts/make-app-icon.js    writes build-resources/icon.icns
'use strict';
const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const OUT = path.join(__dirname, '..', 'build-resources', 'icon.icns');
// Apple's grid: an 824 square with rounded corners, centred on 1024.
const card = (x, y, attrs) => `<path ${attrs} d="M${x} ${y}h260l110 110v410h-370z"/>`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="100%" height="100%">
<rect x="100" y="100" width="824" height="824" rx="185" fill="#E4D9C6"/>
${card(387, 212, 'fill="#FFFFFF"')}
${card(267, 292, 'fill="#1F3F66" stroke="#E4D9C6" stroke-width="64" paint-order="stroke"')}
<path fill="#FFFFFF" d="M317 342h40v110h-40zM393 342h40v110h-40zM469 342h40v110h-40z"/>
<path fill="none" stroke="#FFFFFF" stroke-width="56" d="M340 635l84 84 146-172"/>
</svg>`;

if (process.platform === 'darwin' && app.setActivationPolicy) app.setActivationPolicy('prohibited');
app.whenReady().then(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offload-icon-')), set = path.join(dir, 'icon.iconset');
  fs.mkdirSync(set);
  try {
    const win = new BrowserWindow({ show: false, width: 1024, height: 1024, frame: false, transparent: true, webPreferences: { offscreen: true } });
    await win.loadURL('data:text/html,' + encodeURIComponent('<body style="margin:0;overflow:hidden">' + SVG));
    await new Promise(r => setTimeout(r, 300));
    const big = await win.webContents.capturePage();
    for (const n of [16, 32, 128, 256, 512]) for (const s of [1, 2]) {
      fs.writeFileSync(path.join(set, `icon_${n}x${n}${s === 2 ? '@2x' : ''}.png`), big.resize({ width: n * s, height: n * s, quality: 'best' }).toPNG());
    }
    execFileSync('iconutil', ['-c', 'icns', set, '-o', OUT]);
    console.log('wrote build-resources/icon.icns');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
