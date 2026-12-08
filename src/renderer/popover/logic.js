// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// The panel's decisions, without the page: what to propose for a card, why
// Offload is not possible yet, what the engine is asked to do, and how a
// result is said. No DOM here, so scripts/test-popover-ui.js runs this file
// as it is, in a vm context.
'use strict';

const SH = () => Object.assign({}, window.IngestoShared || {}, window.OffloadShared || {});

// ── Formatting ──────────────────────────────────────────────────────────────
function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v >= 1e12) return (v / 1e12).toFixed(2) + ' TB';
  if (v >= 1e9) return (v / 1e9).toFixed(1) + ' GB';
  if (v >= 1e6) return Math.round(v / 1e6) + ' MB';
  if (v >= 1e3) return Math.round(v / 1e3) + ' KB';
  return v + ' B';
}
function fmtRate(bps) { const v = Number(bps) || 0; return v > 0 ? Math.round(v / 1e6) + ' MB/s' : '-'; }
function fmtLeft(sec) {
  const s = Math.round(Number(sec) || 0);
  if (s <= 0) return '-';
  if (s < 60) return s + ' s';
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' min ' + String(s % 60).padStart(2, '0') + ' s';
  return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min';
}
function cameraLabel(cam) {
  if (!cam) return '';
  const b = String(cam.brand || ''), m = String(cam.model || '');
  if (!m || m === b) return b;
  return m.toLowerCase().startsWith(b.toLowerCase()) ? m : b + ' ' + m;
}
function protocolLabel(v) {
  return v && v.fsType === 'sdcard' ? 'SD card' : v && v.fsType === 'usb' ? 'USB' : v && v.fsType === 'ssd' ? 'SSD' : 'Disk';
}
const pad3 = n => String(Math.max(0, Number(n) || 0)).padStart(3, '0');
function rollName(su) {
  const L = su.media === 'sound' ? 'S' : su.letter;
  return L && su.rollNo > 0 ? L + pad3(su.rollNo) : '';
}

// The verification levels Settings offers, with what each one costs.
const VERIFY_LEVELS = [
  { key: 'reread', label: 'Verify copies and re-read card (recommended)', cost: 'Reads every copy back and the card a second time. Re-reading the card doubles the card read time.' },
  { key: 'verify', label: 'Verify copies', cost: 'Reads every copy back and compares it with the card.' },
  { key: 'size', label: 'Size check only (not verified)', cost: 'Compares file sizes only. Not proof that the copy is intact.' },
  { key: 'fast', label: 'Copy only (not verified)', cost: 'No check at all.' },
];
const LEVEL_ENGINE = {
  reread: { mode: 'pro', proDoubleRead: true, ascMhl: true, verifies: true },
  verify: { mode: 'pro', proDoubleRead: false, ascMhl: true, verifies: true },
  size:   { mode: 'normal', proDoubleRead: false, ascMhl: false, verifies: false },
  fast:   { mode: 'fast', proDoubleRead: false, ascMhl: false, verifies: false },
};
function levelOf(prefs) { return LEVEL_ENGINE[prefs && prefs.verifyLevel] ? prefs.verifyLevel : 'reread'; }
function levelLabel(prefs) { return (VERIFY_LEVELS.find(l => l.key === levelOf(prefs)) || VERIFY_LEVELS[0]).label; }

// ── What to propose for a card ──────────────────────────────────────────────
// ctx: { card (volume), days (card-days), state (project-state, or an empty
// one for a new project), check (project-card-check or null), today }
function proposeFor(ctx) {
  const S = SH();
  const days = (ctx.days && ctx.days.days) || [];
  const state = ctx.state || { days: {}, byLetter: {}, cameras: {} };
  const check = ctx.check && ctx.check.perDay ? ctx.check.perDay : {};
  // Every date ticked, except a date whose media files are all in the project
  // already (a card not formatted since an earlier day).
  const ticked = days.filter(d => { const c = check[d.day]; return !(c && c.media > 0 && c.ingested >= c.media); }).map(d => d.day);
  // The Shooting Date: the latest date ticked (the day just shot; older days
  // on an unformatted card are leftovers).
  const fileUnder = ticked.length ? ticked[ticked.length - 1] : (ctx.days && ctx.days.latestDay) || ctx.today;
  const dn = S.nextDayNumber(state.days || {}, fileUnder);
  const cam = ctx.card && ctx.card.camera;
  const media = cam && cam.audio ? 'sound' : 'camera';
  const label = cameraLabel(cam);
  const reel = S.rollFromVolumeName(ctx.card && (ctx.card.label || ctx.card.name));
  let letter, letterSource;
  if (reel && media === 'camera') { letter = reel.letter; letterSource = 'reel'; }
  else if (label && state.cameras && state.cameras[label]) { letter = state.cameras[label]; letterSource = 'memory'; }
  else { letter = S.firstFreeLetter(state.byLetter, state.cameras); letterSource = 'free'; }
  const L = media === 'sound' ? 'S' : letter;
  let rollNo, rollSource;
  if (reel && media === 'camera') { rollNo = reel.n; rollSource = 'A'; }
  else { rollNo = ((state.byLetter && state.byLetter[L]) || 0) + 1; rollSource = 'M'; }
  return { ticked, fileUnder, dayNo: dn.n, dayConflict: dn.conflict, media, letter, letterSource, rollNo, rollSource, reel: reel ? reel.reel : '' };
}

// ── The template and the engine's source ───────────────────────────────────
function templateFor(su, prefs) { return su.media === 'sound' ? prefs.soundTemplate : prefs.cameraTemplate; }
function sourceFor(su, prefs) {
  const card = su.card || {};
  return {
    path: card.path, name: card.label || card.name || '',
    counter: pad3(su.rollNo), cameraman: (prefs.operator || prefs.operatorDefault || ''),
    camera: cameraLabel(card.camera), pp: '', note: '', nameRule: 'ascii',
    shootDate: SH().compactDay(su.fileUnder), dayNo: su.dayNo,
    camLetter: su.media === 'sound' ? 'S' : su.letter, rollNo: su.rollNo,
  };
}
// Where the roll will land, for the main and the backup destinations.
function destPreview(su, prefs, now) {
  const S = SH();
  const name = su.projectName || '';
  const out = [];
  const segs = S.buildFolderSegments(templateFor(su, prefs), sourceFor(su, prefs), now || new Date());
  const rel = segs.join('/');
  if (prefs.projectsRoot) out.push({ role: 'Main', root: prefs.projectsRoot, project: name, rel, full: joinPath(prefs.projectsRoot, name, rel) });
  if (prefs.backupRoot) out.push({ role: 'Backup', root: prefs.backupRoot, project: name, rel, full: joinPath(prefs.backupRoot, name, rel) });
  return out;
}
function joinPath(...parts) { return parts.filter(Boolean).map((p, i) => i ? String(p).replace(/^\/+|\/+$/g, '') : String(p).replace(/\/+$/, '')).join('/'); }

// ── What the ticked dates hold ──────────────────────────────────────────────
// The bytes an offload of the ticked dates copies: the media files of those
// dates and every file that is not media (always copied, whatever the dates),
// less what "Copy only what is new" skips. The engine applies the same day
// filter (engine.js, dayFilter), so this is what lands on each destination.
// The card not read yet: the whole card (facts), the safe side.
function selectionBytes(su) {
  const d = su && su.days;
  if (!d || !Array.isArray(d.days)) return su && su.facts ? Number(su.facts.bytes) || 0 : 0;
  const on = new Set(su.ticked || []);
  let b = (d.nonMedia && Number(d.nonMedia.bytes)) || 0;
  for (const x of d.days) if (on.has(x.day)) b += Number(x.bytes) || 0;
  if (su.onlyNew && su.check && su.check.skipKeysByDay) {
    // A key is 'rel|size|mtimeSec'; the name may hold '|', the last two fields do not.
    for (const day of on) for (const k of su.check.skipKeysByDay[day] || []) {
      const parts = String(k).split('|'); b -= Number(parts[parts.length - 2]) || 0;
    }
  }
  return Math.max(0, b);
}
// Every date on the card ticked (or the dates not known yet).
function wholeCard(su) { return !su.days || !Array.isArray(su.days.days) || (su.ticked || []).length >= su.days.days.length; }

// ── Why Offload cannot start yet (empty: it can) ────────────────────────────
function startReasons(su, prefs, extra) {
  const S = SH();
  const x = extra || {};
  const why = [];
  if (x.busy) why.push('Another offload is running.');
  if (!prefs.projectsRoot) why.push('Choose a projects folder in Settings.');
  if (!su.projectName) why.push('Name the project.');
  if (!su.ticked || !su.ticked.length) why.push('Tick at least one recording date.');
  if (su.media === 'camera' && !/^[A-Z]$/.test(su.letter || '')) why.push('Pick a camera letter.');
  if (!(su.rollNo > 0)) why.push('Pick a roll number.');
  if (!(su.dayNo > 0)) why.push('Pick a Shooting Day.');
  const tpl = templateFor(su, prefs);
  if (!tpl || !S.templateSegments || !(S.templateHasCardToken ? S.templateHasCardToken(tpl) : /\{roll\}|\{counter\}/.test(tpl))) why.push('The roll folder template in Settings needs {roll} in its last level.');
  if (prefs.backupRoot && prefs.projectsRoot && prefs.backupRoot.replace(/\/+$/, '') === prefs.projectsRoot.replace(/\/+$/, '')) why.push('The backup destination is the same folder as the main one.');
  if (x.cardGone) why.push('The card is no longer mounted.');
  if (x.collision) why.push(rollName(su) + ' already exists in ' + x.collision.folder + '. Pick another roll number.');
  if (x.destMissing) why.push(x.destMissing + ' is not reachable. Is the drive connected?');
  return why;
}

// ── The start payload (window.ingesto.startCopy) ────────────────────────────
function startPayload(su, prefs, extra) {
  const x = extra || {};
  const lv = LEVEL_ENGINE[levelOf(prefs)];
  const src = sourceFor(su, prefs);
  const allDays = (su.allDays || []);
  const filtered = su.ticked.length < allDays.length;
  const destinations = [{ path: joinPath(prefs.projectsRoot, su.projectName), name: su.projectName }];
  if (prefs.backupRoot) destinations.push({ path: joinPath(prefs.backupRoot, su.projectName), name: su.projectName + ' (Backup)' });
  const options = {
    mode: lv.mode, proAlgo: 'xxh64', proDoubleRead: lv.proDoubleRead,
    folderTemplate: templateFor(su, prefs),
    writeChecksum: lv.verifies, cksumList: false, cksumMhl: false, ascMhl: lv.ascMhl,
    writeSentinel: false, note: '', copyEmpty: true,
    offload: {
      project: su.projectName, day: su.dayNo, shootDate: src.shootDate, roll: rollName(su),
      camera: src.camera, cameraLetter: src.camLetter, media: su.media,
      operator: src.cameraman, role: prefs.role || 'DIT', verifyLabel: levelLabel(prefs),
      appName: 'Offload', appVersion: x.appVersion || '', autoStarted: !!x.autoStarted,
    },
  };
  if (filtered) options.dayFilter = { days: su.ticked.slice(), rolloverHour: prefs.rolloverHour };
  if (su.onlyNew && Array.isArray(x.skipKeys) && x.skipKeys.length) options.skipKeys = x.skipKeys.slice();
  return { sources: [src], destinations, options };
}

// ── A new project's folder name: Date_Client_Project ────────────────────────
// date 'YYYY-MM-DD'; client and title typed. Each part is cleaned to the
// legal characters; empty parts are left out. No name without a client or a
// project: the date alone names nothing.
function newProjectName(date, client, title) {
  const S = SH();
  // Client and project in capitals (bp 2026-12-07, Netflix's examples: CHEFS_TABLE).
  const c = S.cleanProjectName(client || '').toUpperCase(), t = S.cleanProjectName(title || '').toUpperCase();
  if (!c && !t) return '';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : '';
  return S.cleanProjectName([d, c, t].filter(Boolean).join('_'));
}

// ── The new project's date: suggestions and a month calendar ────────────────
// The calendar opens beside its suggestions: every recording date on the card
// and today, latest first. days: cardDays().days; today 'YYYY-MM-DD'.
// Returns [{ day, files, today }] (files: media files recorded that day).
function dateSuggestions(days, today) {
  const out = (days || []).filter(d => d && /^\d{4}-\d{2}-\d{2}$/.test(d.day))
    .map(d => ({ day: d.day, files: Number(d.mediaFiles != null ? d.mediaFiles : d.files) || 0, today: d.day === today }));
  if (today && !out.some(s => s.day === today)) out.push({ day: today, files: 0, today: true });
  return out.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
}
// What a suggestion says under its date.
function suggestionSub(s) {
  const n = s.files ? s.files + (s.files === 1 ? ' file' : ' files') : '';
  return s.today ? (n ? 'Today, ' + n : 'Today') : n;
}

const pad2 = n => String(n).padStart(2, '0');
// Local noon, so a change to or from summer time never moves the day.
function dayDate(day) { const [y, m, d] = String(day).split('-').map(Number); return new Date(y, m - 1, d, 12); }
function isoOf(dt) { return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()); }
function addDays(day, n) { const dt = dayDate(day); dt.setDate(dt.getDate() + n); return isoOf(dt); }
// month 'YYYY-MM'
function monthOf(day) { return String(day).slice(0, 7); }
function addMonths(month, n) { const [y, m] = month.split('-').map(Number); return isoOf(new Date(y, m - 1 + n, 1, 12)).slice(0, 7); }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function monthTitle(month) { const [y, m] = month.split('-').map(Number); return MONTHS[m - 1] + ' ' + y; }
// The same day number in another month, or that month's last day (31 Jan + 1 month: 28 Feb).
function sameDayIn(day, month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(y, m, 0, 12).getDate();
  return month + '-' + pad2(Math.min(Number(String(day).slice(8, 10)) || 1, last));
}
// Six weeks, Monday first: [{ day, inMonth }] x 42; the days of the months
// either side fill the first and last rows.
function monthGrid(month) {
  const [y, m] = month.split('-').map(Number);
  const lead = (new Date(y, m - 1, 1, 12).getDay() + 6) % 7;
  const out = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(y, m - 1, 1 - lead + i, 12);
    out.push({ day: isoOf(dt), inMonth: dt.getMonth() === m - 1 });
  }
  return out;
}
// A key in the calendar: the day it moves to, or '' for a key it does not use.
function calendarKey(day, key) {
  switch (key) {
    case 'ArrowLeft': return addDays(day, -1);
    case 'ArrowRight': return addDays(day, 1);
    case 'ArrowUp': return addDays(day, -7);
    case 'ArrowDown': return addDays(day, 7);
    case 'PageUp': return sameDayIn(day, addMonths(monthOf(day), -1));
    case 'PageDown': return sameDayIn(day, addMonths(monthOf(day), 1));
    case 'Home': return addDays(day, -((dayDate(day).getDay() + 6) % 7));
    case 'End': return addDays(day, 6 - ((dayDate(day).getDay() + 6) % 7));
    default: return '';
  }
}

// ── Ticking dates, with the modifier keys ───────────────────────────────────
// all: every date on the card, in order; ticked: the dates ticked now; day:
// the date clicked; mods: { shift, alt, invert }; anchor: the date clicked
// before (the start of a Shift range). Returns { ticked, anchor }.
//   click          this date on or off
//   Shift-click    every date from the anchor to this one takes the state
//                  this one gets (a range, as in Finder lists)
//   Option-click   only this date; on the date already ticked alone: all
//   Control- or Command-click  invert: every date flips
function dayClick(all, ticked, day, mods, anchor) {
  const m = mods || {};
  const on = new Set(ticked || []);
  const days = (all || []).slice();
  if (!days.includes(day)) return { ticked: days.filter(d => on.has(d)), anchor: anchor || '' };
  if (m.invert) return { ticked: days.filter(d => !on.has(d)), anchor: day };
  if (m.alt) {
    const alone = on.size === 1 && on.has(day);
    return { ticked: alone ? days : [day], anchor: day };
  }
  const want = !on.has(day);
  if (m.shift && anchor && days.includes(anchor)) {
    const a = days.indexOf(anchor), b = days.indexOf(day);
    for (const d of days.slice(Math.min(a, b), Math.max(a, b) + 1)) { if (want) on.add(d); else on.delete(d); }
  } else if (want) on.add(day); else on.delete(day);
  return { ticked: days.filter(d => on.has(d)), anchor: day };
}

// ── A card that goes ────────────────────────────────────────────────────────
// What the panel does when the card at `path` is pulled. view: { screen, back,
// su, done }. Returns { dropSetup, screen, back }: the screen and the Back
// target to set, and whether the setup on hand goes (it is that card's).
//   setup     the setup goes, idle shows
//   settings  opened from that card's setup: Back lands on idle, not on a
//             setup of a card that is gone (BRAVO, bp 2026-12-08)
//   done      stays (renderDone hides Eject once the card is gone)
//   running   untouched: the engine reports the pull itself
// Another card's setup is untouched on every screen.
function afterCardGone(view, path) {
  const v = view || {};
  const out = { dropSetup: false, screen: v.screen, back: v.back };
  if (!path || !v.su || !v.su.card || v.su.card.path !== path || v.screen === 'running') return out;
  out.dropSetup = true;
  if (v.screen === 'setup') out.screen = 'idle';
  if (v.screen === 'settings' && v.back === 'setup') out.back = 'idle';
  return out;
}
// After main looked at the cards again (the panel opens): the paths the panel
// still holds that are not mounted any more. known: the panel's card paths;
// setupPath: the setup's card, or ''; now: the cards main has now.
function goneCards(known, setupPath, now) {
  const have = new Set((Array.isArray(now) ? now : []).map(c => c && c.path).filter(Boolean));
  const held = (known || []).concat(setupPath ? [setupPath] : []);
  return [...new Set(held)].filter(p => p && !have.has(p));
}

// ── Auto-start (opt-in): every condition, or no countdown ───────────────────
function autoStartOk(su, prefs, ctx) {
  const c = ctx || {};
  if (!prefs.autoStart || !prefs.lastProject || su.projectName !== prefs.lastProject || !su.projectExists) return false;
  if (su.letterSource !== 'memory') return false;                       // a known camera of this project
  const days = (c.days && c.days.days) || [];
  if (!days.length || days.some(d => d.day !== c.today)) return false;  // only today's media
  if (c.check && c.check.totalIngested > 0) return false;               // nothing already offloaded
  if (c.collision) return false;                                        // roll folder free
  return startReasons(su, prefs, c).length === 0;
}

// ── How a result is said ────────────────────────────────────────────────────
// results: the copy-complete array, one per destination (engine makeResult).
function summarize(results, su, prefs) {
  const R = Array.isArray(results) ? results : [];
  const lv = LEVEL_ENGINE[levelOf(prefs)];
  const roll = rollName(su);
  const out = { roll, kind: 'failed', title: '', lead: '', lines: [], copies: '', partial: R.some(r => r && r.partial) };
  if (!R.length) { out.title = 'Did not run'; out.lead = 'Nothing was written.'; return out; }
  if (R.every(r => r.refused)) {
    out.kind = 'refused'; out.title = 'Not started';
    out.lead = 'Nothing was written. Your card is untouched.';
    for (const r of R) out.lines.push((r.refusalCode ? r.refusalCode + ': ' : '') + refusalText(r));
    return out;
  }
  if (R.some(r => r.canceled)) {
    out.kind = 'cancelled'; out.title = 'Stopped';
    out.lead = 'Do not format this card. The roll is incomplete.';
    if (R.some(r => r.resumable)) out.lines.push('To finish it, open the full ingesto window: it offers to resume the stopped roll on the same destination.');
    return out;
  }
  const bad = R.filter(r => !r.success || (r.errors || 0) > 0);
  if (bad.length) {
    out.kind = 'failed'; out.title = 'Failed';
    out.lead = 'Do not format this card.';
    for (const r of bad) for (const e of (r.errorList || []).slice(0, 6)) out.lines.push((e.file || e.path || '') + (e.error ? ': ' + e.error : ''));
    const more = bad.reduce((a, r) => a + Math.max(0, (r.errorList || []).length - 6), 0);
    if (more) out.lines.push(more + ' more in the report.');
    return out;
  }
  const n = R.length;
  if (lv.verifies) {
    out.kind = 'verified'; out.title = 'Verified';
    out.lead = n === 1 ? 'Verified on one copy. Make a second copy before formatting.' : n + ' copies verified.';
  } else {
    out.kind = 'copied'; out.title = 'Copied, not verified';
    out.lead = 'The copies were not read back. Verify them before formatting the card.';
  }
  out.copies = n === 1 ? '1 copy. Netflix asks for three before a card is wiped.' : n + ' copies. Netflix asks for three before a card is wiped.';
  if (out.partial) out.lines.push('PARTIAL: media from unticked dates stayed on the card. Do not format the card from this result.');
  const skipped = R[0].skippedFiles || 0;
  if (skipped) out.lines.push(skipped + ' files were already offloaded and were not copied again.');
  return out;
}
function refusalText(r) {
  const e = (r.errorList || [])[0];
  if (e && e.error) return e.error;
  const n = (r.notes || [])[0];
  return n ? (n.text || '') : 'The engine refused this offload.';
}
