// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Light or dark, for both windows. One value, kept in offload-prefs.json and changed
// only here: 'system' (the default), 'light' or 'dark'. It is given to Electron
// (nativeTheme.themeSource); the pages see it as prefers-color-scheme and nothing else.
//
//   init({ ipcMain, nativeTheme, userData, windows })   at load, before a window exists
//                   userData: the settings' folder. windows(): the windows, null among them
//   ground()        the windows' own color, seen until a page is drawn and while a window
//                   grows: --bg of theme.css (test-appearance.js compares them)
'use strict';

const offloadPrefs = require('./offload-prefs');

const GROUND = { light: '#FBFAF7', dark: '#0E0F13' };

let theme = null, value = offloadPrefs.DEFAULTS.appearance;

function init({ ipcMain, nativeTheme, userData, windows }) {
  theme = nativeTheme || null;   // the tests' Electron may have none
  value = offloadPrefs.load(userData).appearance;
  apply();
  const each = (f) => { for (const w of windows()) if (w && !w.isDestroyed()) { try { f(w); } catch (_) {} } };
  if (theme && theme.on) theme.on('updated', () => each(w => w.setBackgroundColor(ground())));
  ipcMain.handle('appearance-get', async () => value);
  // Anything else than the three is refused. The answer is the value in force: the old one
  // too when the file cannot be written.
  ipcMain.handle('appearance-set', async (_, v) => {
    if (!offloadPrefs.APPEARANCES.includes(v) || v === value) return value;
    try { value = offloadPrefs.save(userData, { appearance: v }).appearance; }
    catch (e) { console.error('appearance', e); return value; }
    apply();
    each(w => w.webContents.send('appearance-changed', value));
    return value;
  });
}

function apply() { if (theme) theme.themeSource = value; }

function ground() { return theme && theme.shouldUseDarkColors ? GROUND.dark : GROUND.light; }

module.exports = { init, ground };
