// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The panel's settings, in their own file (offload-prefs.json in userData).
// Separate from ingesto-prefs.json on purpose: the full window rewrites that
// one from its own table and would drop keys it does not know.
//
//   load(dir) -> prefs     every field checked, a default for anything missing or wrong
//   save(dir, prefs) -> prefs as saved
//   verifyOptions(level) -> { mode, proDoubleRead, ascMhl }   the engine settings of a level
'use strict';

const fs = require('fs');
const path = require('path');
const { MODE } = require('../shared/modes');
const { safeRename } = require('./source-lock');

const CAMERA_TEMPLATE = '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}';
const SOUND_TEMPLATE = '{shootdate}_Day{day}/Sound_Media/{roll}';

// The verification levels, with the labels the panel shows. ASC MHL is only
// written by the two that read every copy back.
const VERIFY_LEVELS = {
  reread: { label: 'Verify copies and re-read card (recommended)', mode: MODE.PRO, proDoubleRead: true, ascMhl: true },
  verify: { label: 'Verify copies', mode: MODE.PRO, proDoubleRead: false, ascMhl: true },
  size:   { label: 'Size check only (not verified)', mode: MODE.SIZE_CHECK, proDoubleRead: false, ascMhl: false },
  fast:   { label: 'Copy only (not verified)', mode: MODE.FAST, proDoubleRead: false, ascMhl: false },
};

const DEFAULTS = Object.freeze({
  projectsRoot: '',
  projectsRoot2: '',      // used when the drive of the first is not connected (main-drive.js)
  backupRoot: '',
  autoOpen: true,
  verifyLevel: 'reread',
  writeMd5: false,        // an MD5 beside xxHash64, at the levels that read every copy back. Not alsoMd5: that was saved as true without anybody choosing it
  damageCheck: true,      // look for files that are already damaged on the card (media-check.js)
  ejectAfterVerified: false,
  rolloverHour: 4,
  operator: '',
  role: 'DIT',
  cameraTemplate: CAMERA_TEMPLATE,
  soundTemplate: SOUND_TEMPLATE,
  autoStart: false,
  lastProject: '',
  appearance: 'system',   // light or dark: only appearance.js changes it
});

const APPEARANCES = ['system', 'light', 'dark'];

const FILE = 'offload-prefs.json';
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max || 1000) : null);

// base: the values a refused field keeps (the saved ones when saving).
function clean(raw, base) {
  const r = (raw && typeof raw === 'object') ? raw : {};
  const out = Object.assign({}, DEFAULTS, base || {});
  for (const k of ['projectsRoot', 'projectsRoot2', 'backupRoot']) {
    const v = str(r[k], 4096);
    if (v !== null && (v === '' || path.isAbsolute(v))) out[k] = v;
  }
  for (const k of ['autoOpen', 'writeMd5', 'damageCheck', 'ejectAfterVerified', 'autoStart']) if (typeof r[k] === 'boolean') out[k] = r[k];
  if (typeof r.verifyLevel === 'string' && VERIFY_LEVELS[r.verifyLevel]) out.verifyLevel = r.verifyLevel;
  const h = Number(r.rolloverHour);
  if (Number.isInteger(h) && h >= 0 && h <= 11) out.rolloverHour = h;
  for (const k of ['operator', 'role', 'lastProject']) { const v = str(r[k], 200); if (v !== null) out[k] = v.trim(); }
  for (const k of ['cameraTemplate', 'soundTemplate']) { const v = str(r[k], 400); if (v && v.trim()) out[k] = v.trim(); }
  if (APPEARANCES.includes(r.appearance)) out.appearance = r.appearance;
  if (!out.role) out.role = DEFAULTS.role;
  return out;
}

function load(dir) {
  try { return clean(JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8'))); }
  catch (_) { return clean({}); }
}

function save(dir, prefs) {
  const cur = load(dir);
  const p = clean(Object.assign({}, cur, prefs || {}), cur);
  const target = path.join(dir, FILE), tmp = target + '.tmp';
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(p, null, 2));
  safeRename(tmp, target);
  return p;
}

function verifyOptions(level) {
  const l = VERIFY_LEVELS[level] || VERIFY_LEVELS.reread;
  return { mode: l.mode, proDoubleRead: l.proDoubleRead, ascMhl: l.ascMhl, label: l.label };
}

module.exports = { load, save, clean, verifyOptions, DEFAULTS, APPEARANCES, VERIFY_LEVELS, CAMERA_TEMPLATE, SOUND_TEMPLATE };
