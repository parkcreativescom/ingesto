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
// "no complete copy" for a roll with none, in the done list.
function copiesWord(n) { return n === 1 ? '1 copy' : n > 0 ? n + ' copies' : 'no complete copy'; }
// The clip count of a card's facts; a sound card with none leaves it out.
function clipsWord(facts, media) {
  if (!facts || !Number.isFinite(facts.clips)) return '';
  if (media === 'sound' && !facts.clips) return '';
  return facts.clips + (facts.clips === 1 ? ' clip' : ' clips');
}
// What to say of a card that could not be read, or not all of it; '' when nothing is wrong.
// days, facts: main's answers about the card (card-days, card-facts), days null when that
// one failed. Both count what they could not read, each in a walk of its own: the higher
// number is said.
function unreadText(days, facts) {
  const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  const missed = (what) => Math.max(...[days, facts].map(a => num(a && a.unread && a.unread[what])));
  const NONE = 'This card could not be read. Do not format it.';
  if (!days) return NONE;
  const folders = missed('folders'), files = missed('files');
  if (!folders && !files) return '';
  if (!num(days.total && days.total.files)) return NONE;
  const parts = [folders ? folders + (folders === 1 ? ' folder' : ' folders') : '', files ? filesWord(files) : ''].filter(Boolean);
  return parts.join(' and ') + ' could not be read. Do not format this card.';
}
// Where the roll number came from, under it.
function rollSourceText(su) {
  if (su.rollSource === 'A') return 'From the card name ' + su.reel + ' (A)';
  if (su.media === 'sound') return 'Next sound roll in the project (M)';
  if (su.letterSource === 'roll') return 'Same card as ' + su.sameAs + ': next roll for this camera (M)';
  if (su.letterSource === 'free' && su.card && !cameraLabel(su.card.camera)) return 'Camera not recognized: next free letter (M)';
  return 'Next roll for this camera in the project (M)';
}
// The Shooting Days two dates share, said once: "Day01, Day02 and Day03 are
// already used for other dates." / "Day03 is already used for another date."
function dayConflictText(rows) {
  const nums = [...new Set((rows || []).filter(r => r.dayConflict).map(r => r.dayNo))];
  if (!nums.length) return '';
  const names = nums.map(dayLabel);
  if (names.length === 1) return names[0] + ' is already used for another date.';
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] + ' are already used for other dates.';
}
// Under the list of a stopped offload that can be resumed.
const RESUME_NOTE = 'Resume copies the rest. It is offered here until you press Done.';
const BACK_NOTE = 'Put the card back to resume. Offered here until you press Done.';
const RETRY_NOTE = 'To try again, set up the card once more: dates already offloaded come up unticked.';
// The line under a stopped result: what Resume does while its card is in the
// slot, or what to do when the card was pulled (the button is off then).
// '' when the result offers no Resume. Both done screens use it.
function resumeNote(dn, cardMounted) {
  if (!holdsResume(dn)) return '';
  const note = cardMounted ? RESUME_NOTE : BACK_NOTE;
  // A roll that failed is behind the one Resume goes on with: it is not copied again. One
  // whose refused entries are all that failed has nothing another try would bring.
  const out = (dn.run && dn.run.outcome) || {}, from = dn.resume.from;
  // The same goes for one that was not started because the engine refused it.
  const rows = dn.multi ? dn.summary.rows : [], list = (xs) => (xs.length > 1 ? xs.slice(0, -1).join(', ') + ' and ' : '') + xs[xs.length - 1];
  const lost = rows.filter((r, i) => i < from && (r.kind === 'refused' || (r.kind === 'failed' && !onlyRefused([out[i]], null))));
  if (!lost.length) return note;
  return (!cardMounted ? BACK_NOTE + ' ' : lost.some(r => r.kind === 'refused') ? 'Resume copies ' + list(rows.slice(from).map(r => r.roll)) + '. ' : 'Resume copies the rolls that were not started or not finished. ')
    + list(lost.map(r => r.roll)) + (lost.length > 1 ? ' have' : ' has') + ' to be offloaded again.';
}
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
// The prefs as they were when a roll was started: the level it was copied with
// is in its own request. A result is judged by that level, never by the setting
// as it is when the result is drawn (Stop, Settings, Resume would otherwise
// call size-checked copies Verified).
function startedWith(payload, prefs) {
  const k = payload && payload.options && payload.options.offload && payload.options.offload.verifyLevel;
  return LEVEL_ENGINE[k] ? Object.assign({}, prefs, { verifyLevel: k }) : prefs;
}
// What main decided for a roll overrules a "verified" the panel worked out:
// { verified } from offload-finish. A summary that is not verified stays. With damaged files
// only what the lead says about the copies changes.
function withMainVerdict(summary, fin) {
  if (summary && summary.kind === 'damaged' && fin && fin.verified === false) return Object.assign({}, summary, { lead: summary.leadMade });
  if (!summary || (summary.kind !== 'verified' && summary.kind !== 'nolist') || !fin || fin.verified !== false) return summary;
  // A list that is missing was in the lead, which goes: it is a line then.
  return Object.assign({}, summary, summary.missing ? { lines: [summary.missing].concat(summary.lines) } : null, { kind: 'copied', title: 'Copied, not verified', lead: 'The copies were not read back. Verify them before formatting the card.' });
}
// Main's answer to a finish step, put into what the done screen holds already
// (null: nothing yet). A card ejected with the button stays ejected, whatever an
// answer that comes later says of main's own eject. Never null: an answer has come.
function mergeFinish(before, fin) {
  const out = Object.assign({}, before, fin);
  if ((before && before.ejected) || out.ejected) { out.ejected = true; out.ejectError = null; }
  return out;
}
// "Also write MD5" in Settings: off unless it was switched on. "Look for damaged files": on unless it was switched off.
function md5On(prefs) { return !!prefs && prefs.writeMd5 === true; }
function damageCheckOn(prefs) { return !prefs || prefs.damageCheck !== false; }
function levelLabel(prefs) { return (VERIFY_LEVELS.find(l => l.key === levelOf(prefs)) || VERIFY_LEVELS[0]).label; }

// ── What the setup shows ────────────────────────────────────────────────────
// One rule (brief 6b, N4): what the operator sets by hand is kept in su.hand as it
// was set, and everything else on screen is worked out from it, by workOut and
// nothing else. So a visit to the other kind of card, a tick made and taken back or
// a project read again can never move a choice to another date, or drop it.
// hand: {
//   media: '' | 'camera' | 'sound'     the kind, when Camera or Sound was pressed
//   ticks: { date: true | false }      the dates ticked or unticked; the others follow
//                                      the project's check
//   date: { camera, sound }            the Shooting Date picked for that kind:
//                                      { day, roll } (roll: it made a roll then)
//   day: { camera, sound }             Shooting Days set for a date: { date: n }
//   letter: ''                         the camera letter
//   roll: { A: 5, S: 10 }              roll numbers, each with its letter (S: sound)
// }
function emptyHand() { return { media: '', ticks: {}, date: {}, day: { camera: {}, sound: {} }, letter: '', roll: {} }; }
// A project was picked: its proposal's numbers and Shooting Date are taken. The kind and
// the ticks stay.
function dropNumbers(su) { su.hand = Object.assign(emptyHand(), { media: su.hand.media, ticks: su.hand.ticks }); }
// Whether the numbers and the Shooting Date take no press: nothing is known yet, or the
// answer of the project just picked replaces them. While a name is typed they work.
function numbersWait(su) { return !su.loaded || !!su.fresh; }
const projectDays = (su) => (su.state && su.state.days) || {};
const cardDates = (su) => (su.allDays || []).map(d => (typeof d === 'string' ? d : d.day));
// The Shooting Day set by hand for a date, 0 when none was. One set for that date on
// the other kind of card counts, unless one was set on this one.
function handDay(su, day) {
  const d = (su.hand && su.hand.day) || {}, own = d[su.media] || {}, other = d[su.media === 'sound' ? 'camera' : 'sound'] || {};
  return own[day] || other[day] || 0;
}
// The Shooting Date: the one picked, else the last date that makes a roll (a camera
// card: the last one ticked; the day just shot, older dates on an unformatted card
// are leftovers). A date picked because it made a roll counts only while it does;
// today, or a date that made none, was picked for what it is and always counts.
function shootingDate(su, today) {
  const makes = effective(su).ticked, p = su.hand.date[su.media];
  if (p && (!p.roll || makes.includes(p.day))) return { day: p.day, picked: true };
  if (makes.length) return { day: makes[makes.length - 1], picked: false };
  return { day: su.days ? su.days.latestDay || today || '' : '', picked: false };
}
// Works out every field of the setup that the operator did not set: from the card
// (su.card, su.days, su.allDays), the project (su.state, su.check) and su.hand. Fields of a setup without a hand (nothing set) are the proposal.
function workOut(su) {
  const S = SH();
  if (!su.hand) su.hand = emptyHand();
  const h = su.hand, state = su.state || {}, cam = su.card && su.card.camera;
  su.media = h.media || (cam && cam.audio ? 'sound' : 'camera');
  // Every date ticked, except a date whose media files are all in the project
  // already (a card not formatted since an earlier day).
  const all = cardDates(su), per = (su.check && su.check.perDay) || {};
  su.ticked = all.filter(d => { const c = per[d]; return d in h.ticks ? h.ticks[d] : !(c && c.media > 0 && c.ingested >= c.media); });
  const date = shootingDate(su, su.today);
  su.fileUnder = date.day; su.datePicked = date.picked;
  const own = handDay(su, su.fileUnder);
  su.dayNo = own || (su.fileUnder ? S.nextDayNumber(projectDays(su), su.fileUnder).n : 1); su.dayTouched = own > 0;
  // The letter: by hand, from the card's name (A003), of the roll that has this card's files
  // (the first of main's list), the one the project remembers for this camera, or the first
  // free one. The roll before the memory: that is one letter per model, and there can be two bodies.
  const reel = S.rollFromVolumeName(su.card && (su.card.label || su.card.name));
  const same = ((su.check && su.check.cameraRolls) || [])[0];
  su.reel = reel ? reel.reel : ''; su.sameAs = same ? same.letter + pad3(same.n) : '';
  if (h.letter) { su.letter = h.letter; su.letterSource = 'manual'; }
  else if (reel) { su.letter = reel.letter; su.letterSource = 'reel'; }
  else if (same) { su.letter = same.letter; su.letterSource = 'roll'; }
  else if (rememberedLetter(su)) { su.letter = rememberedLetter(su); su.letterSource = 'memory'; }
  else { su.letter = S.firstFreeLetter(state.byLetter, state.cameras); su.letterSource = 'free'; }
  const L = rollLetter(su), named = !!reel && su.media === 'camera' && reel.letter === L && !h.roll[L];
  su.rollNo = h.roll[L] || (named ? reel.n : ((state.byLetter && state.byLetter[L]) || 0) + 1);
  su.rollSource = named ? 'A' : 'M';
  return su;
}
// The letter the project remembers for this card's camera, '' for none.
function rememberedLetter(su) { const c = cameraLabel(su.card && su.card.camera); return (c && su.state && su.state.cameras && su.state.cameras[c]) || ''; }
function rollLetter(su) { return su.media === 'sound' ? 'S' : su.letter; }
// What is proposed for a card before anything is set by hand. ctx: { card (volume),
// days (card-days), state (project-state, or an empty one for a new project), check
// (project-card-check or null), today }
function proposeFor(ctx) {
  const days = ctx.days || { days: [], latestDay: '' };
  const su = workOut({ card: ctx.card, days, allDays: days.days || [], state: ctx.state, check: ctx.check, today: ctx.today, onlyNew: false });
  const out = {};
  for (const k of ['ticked', 'fileUnder', 'dayNo', 'media', 'letter', 'letterSource', 'rollNo', 'rollSource', 'reel', 'sameAs']) out[k] = su[k];
  return out;
}
// The operator's changes: each is kept as it was set, then the rest is worked out.
function setHand(su, part) { su.hand = Object.assign({}, su.hand || emptyHand(), part); workOut(su); }
function setKind(su, media) { setHand(su, { media }); }
// list: the dates ticked now. Those that changed are the ones set by hand.
function setTicks(su, list) {
  const ticks = Object.assign({}, su.hand.ticks);
  for (const day of cardDates(su)) if (list.includes(day) !== su.ticked.includes(day)) ticks[day] = list.includes(day);
  setHand(su, { ticks });
}
function setOnlyNew(su, on) { su.onlyNew = on; workOut(su); }
function setDate(su, day) {
  setHand(su, { date: Object.assign({}, su.hand.date, { [su.media]: { day, roll: effective(su).ticked.includes(day) } }) });
}
// n: the number for that date (the setup's one roll, or a row of a split).
function setDay(su, day, n) {
  if (!day) return;
  const d = su.hand.day;
  setHand(su, { day: Object.assign({}, d, { [su.media]: Object.assign({}, d[su.media], { [day]: Math.max(1, n) }) }) });
}
function stepLetter(su, d) {
  let c = su.letter.charCodeAt(0) + d;
  if (c === 83) c += d;                       // S is sound
  if (c < 65) c = 90; if (c > 90) c = 65;
  setHand(su, { letter: String.fromCharCode(c) });
}
// The number is that of the roll on screen, so its camera letter stays with it (A005
// must not become C009 when a project remembers this camera as C).
function setRoll(su, n) { setHand(su, { letter: su.media === 'sound' ? su.hand.letter : su.letter, roll: Object.assign({}, su.hand.roll, { [rollLetter(su)]: Math.max(1, n) }) }); }
// Whether another date of the project has the setup's Shooting Day. Asked at every
// drawing, never kept. The project's own number for the date is no conflict.
function dayTaken(su) {
  const days = projectDays(su);
  return days[su.fileUnder] !== su.dayNo && Object.entries(days).some(([k, m]) => m === su.dayNo && k !== su.fileUnder);
}

// ── The main drive: a first and a second choice (PLAN section 12) ──────────
// Main decides which folder is used (src/main/main-drive.js); here its answer is put
// into the settings and into words. No drive is compared or asked in the panel.
// The answer, when it was made for the folders the settings hold now, else null.
function driveOf(prefs, drive) {
  return drive && prefs && prefs.projectsRoot2 === drive.second.folder && prefs.projectsRoot === drive.first.folder ? drive : null;
}
// The settings with the decided folder as the projects folder: what the Destination block
// draws and the request is built from. When nothing may start, the first choice is shown.
function withDrive(prefs, drive) {
  const d = driveOf(prefs, drive);
  return d ? Object.assign({}, prefs, { projectsRoot: d.folder || d.first.folder, drive: d }) : prefs;
}
function sameDrive(a, b) { return (a ? a.key : '') === (b ? b.key : ''); }
// Why a press on Offload started nothing when the drives had changed meanwhile. '' when
// nothing may start at all: that reason is the answer's own.
const DRIVES_CHANGED = 'The drives have changed. Check the numbers and press Offload.';
function driveChangeText(before, now) {
  if (!now || now.refused) return '';
  if (before && before.folder === now.folder) return DRIVES_CHANGED;
  return now.choice === 2 ? now.first.name + ' is not connected any more, so the offload goes to the second choice. Check the folder and press Offload.'
    : now.first.name + ' is connected now, so the offload goes there. Check the folder and press Offload.';
}
// On the result of an offload to the second choice. drive: the answer it started with.
function secondUsedText(drive) {
  return drive && drive.choice === 2 ? drive.first.name + ' was not connected: the main copy is on ' + drive.second.name + '.' : '';
}
// By the names of the folders only: the same /Volumes/<name>, or both anywhere else.
function volumeName(p) { const m = /^\/+Volumes\/+([^/]+)/.exec(String(p || '')); return m ? m[1] : ''; }
function onOneDrive(a, b) { return !!a && !!b && volumeName(a) === volumeName(b); }
function sameFolder(a, b) {
  const n = (p) => String(p || '').replace(/\/+/g, '/').replace(/\/$/, '').normalize('NFC').toLowerCase();
  return !!a && !!b && n(a) === n(b);
}
// Why a folder picked in Settings is not taken; '' when it is. The second choice cannot
// be the projects folder or the backup folder, whichever of them is picked last. onCard:
// main says that it is the top level of a volume that looks like a card.
function pickRefusal(key, folder, prefs, onCard) {
  const NEXT = ' Choose another folder.';
  if (onCard) return 'That looks like a card. If it is your drive, choose a folder on it, not the drive itself.';
  if (key !== 'projectsRoot2') return sameFolder(folder, prefs.projectsRoot2) ? 'That is the second choice already.' + NEXT : '';
  if (sameFolder(folder, prefs.projectsRoot)) return 'That is the projects folder already.' + NEXT;
  return sameFolder(folder, prefs.backupRoot) ? 'That is the backup folder.' + NEXT : '';
}
// The one hint line under the second choice in Settings: the first that applies.
function secondHint(prefs, drive, refusedPick) {
  if (refusedPick) return refusedPick;
  const one = prefs.projectsRoot, two = prefs.projectsRoot2, d = driveOf(prefs, drive);
  if (!one || !two) return '';
  if (!volumeName(one) || (d && d.first.mac)) return 'Not used now: the projects folder is on this Mac, which is always connected.';
  if (onOneDrive(one, two)) return 'On the same drive as the projects folder, so it is away when that one is.';
  if (onOneDrive(two, prefs.backupRoot)) return 'On the same drive as the backup folder: when this one is used, both copies are on one drive.';
  return d && d.choice === 2 ? d.first.name + ' is not connected: offloads go here now.' : '';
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
// Where the roll will land, for the main and the backup destinations. hint: said under
// the path, only while the second choice for the main drive is used.
function destPreview(su, prefs, now) {
  const S = SH();
  const name = su.projectName || '';
  const out = [];
  const segs = S.buildFolderSegments(templateFor(su, prefs), sourceFor(su, prefs), now || new Date());
  const rel = segs.join('/');
  if (prefs.projectsRoot) out.push({ role: 'Main', root: prefs.projectsRoot, project: name, rel, full: joinPath(prefs.projectsRoot, name, rel) });
  if (prefs.backupRoot) out.push({ role: 'Backup', root: prefs.backupRoot, project: name, rel, full: joinPath(prefs.backupRoot, name, rel) });
  if (prefs.drive && prefs.drive.choice === 2) {
    Object.assign(out[0], { role: 'Main, second choice', hint: prefs.drive.first.name + ' is not connected. Plug it in and the offload goes there.' });
    if (out[1] && onOneDrive(prefs.projectsRoot, prefs.backupRoot)) out[1].hint = 'Main and backup are on one drive now. Two drives before formatting is the norm.';
  }
  return out;
}
function joinPath(...parts) { return parts.filter(Boolean).map((p, i) => i ? String(p).replace(/^\/+|\/+$/g, '') : String(p).replace(/\/+$/, '')).join('/'); }

// "Copy only what is new" on a sound card: a ticked date whose every media
// file is in the project already has nothing new. It makes no roll (a numbered
// roll with no recording in it, verified, would only mislead); it stays on the
// card like an unticked date, and the panel says so under the button.
function nothingNewDays(su) {
  if (!su || su.media !== 'sound' || !su.onlyNew || !su.check || !su.check.skipKeysByDay || !Array.isArray(su.ticked)) return [];
  return su.ticked.filter(day => {
    const n = mediaFilesOn(su, day), keys = su.check.skipKeysByDay[day];
    return n > 0 && Array.isArray(keys) && keys.length >= n;
  });
}
// The setup as the offload will use it: the dates with nothing new left out.
// The same object when there are none. Only the ticks differ: the Shooting Date
// and Shooting Day are the setup's own (workOut), so what
// the screen shows is what is copied.
function effective(su) {
  const out = nothingNewDays(su);
  if (!out.length) return su;
  return Object.assign({}, su, { ticked: su.ticked.filter(d => !out.includes(d)) });
}
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function shortDay(day) { const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(day)); return m ? Number(m[2]) + ' ' + SHORT_MONTHS[Number(m[1]) - 1] : String(day); }
// "Nothing new on 29 Nov", "Nothing new on 29 Nov and 1 Dec"; '' when every ticked date has something.
function nothingNewText(su) {
  const out = nothingNewDays(su).map(shortDay);
  if (!out.length) return '';
  return 'Nothing new on ' + (out.length < 2 ? out[0] : out.slice(0, -1).join(', ') + ' and ' + out[out.length - 1]);
}
// ── What the ticked dates hold ──────────────────────────────────────────────
// The bytes an offload of the ticked dates copies: the media files of those
// dates and every file that is not media (always copied, whatever the dates),
// less what "Copy only what is new" skips. The engine applies the same day
// filter (engine.js, dayFilter), so this is what lands on each destination.
// The card not read yet: the whole card (facts), the safe side.
// A sound card (PLAN section 11): each ticked date is a roll with its media,
// the files of its own folders (side), and the files every roll gets
// (shared), so the shared ones count once per roll.
function selectionBytes(su) {
  su = effective(su);
  const d = su && su.days;
  if (!d || !Array.isArray(d.days)) return su && su.facts ? Number(su.facts.bytes) || 0 : 0;
  const on = new Set(su.ticked || []);
  let b = 0;
  if (su.media === 'sound' && d.shared) {
    b = on.size * (Number(d.shared.bytes) || 0);
    for (const x of d.days) if (on.has(x.day)) b += (Number(x.bytes) || 0) + ((x.side && Number(x.side.bytes)) || 0);
  } else {
    b = (d.nonMedia && Number(d.nonMedia.bytes)) || 0;
    for (const x of d.days) if (on.has(x.day)) b += Number(x.bytes) || 0;
  }
  if (su.onlyNew && su.check && su.check.skipKeysByDay) {
    // A key is 'rel|size|mtimeSec'; the name may hold '|', the last two fields do not.
    for (const day of on) for (const k of su.check.skipKeysByDay[day] || []) {
      const parts = String(k).split('|'); b -= Number(parts[parts.length - 2]) || 0;
    }
  }
  return Math.max(0, b);
}
// Every date on the card ticked (or the dates not known yet).
function wholeCard(su) { su = effective(su); return !su.days || !Array.isArray(su.days.days) || (su.ticked || []).length >= su.days.days.length; }

// ── Why Offload cannot start yet (empty: it can) ────────────────────────────
// extra.quiet: without the project that is read, for what is said on screen meanwhile.
function startReasons(su, prefs, extra) {
  const S = SH();
  const x = extra || {};
  const why = [];
  const nothing = nothingNewText(su), raw = su;
  su = effective(su);
  if (x.busy) why.push('Another offload is running.');
  // The numbers on screen are still those of the project before.
  if (raw.reading && !x.quiet) why.push('Reading the project.');
  if (!prefs.projectsRoot) why.push('Choose a projects folder in Settings.');
  if (prefs.drive && prefs.drive.refused) why.push(prefs.drive.refused);
  if (!su.projectName) why.push(su.projectMode === 'new' && String(su.newTitle || '').trim() ? 'Enter the client.' : 'Name the project.');
  // Not while the dates are still to come.
  if ((!su.ticked || !su.ticked.length) && !(raw.reading && raw.loaded === false)) why.push(nothing ? nothing + '. Untick Copy only what is new to copy ' + (nothingNewDays(raw).length > 1 ? 'them' : 'it') + ' again.' : 'Tick at least one recording date.');
  if (su.media === 'camera' && !/^[A-Z]$/.test(su.letter || '')) why.push('Pick a camera letter.');
  if (!(su.rollNo > 0)) why.push('Pick a roll number.');
  if (!(su.dayNo > 0)) why.push('Pick a Shooting Day.');
  const tpl = templateFor(su, prefs);
  if (!tpl || !S.templateSegments || !(S.templateHasCardToken ? S.templateHasCardToken(tpl) : /\{roll\}|\{counter\}/.test(tpl))) why.push('The roll folder template in Settings needs {roll} in its last level.');
  if (prefs.backupRoot && prefs.projectsRoot && prefs.backupRoot.replace(/\/+$/, '') === prefs.projectsRoot.replace(/\/+$/, '')) why.push('The backup destination is the same folder as the main one.');
  if (x.cardGone) why.push('The card is no longer mounted.');
  if (x.collision) why.push((x.collision.letter && x.collision.n ? x.collision.letter + pad3(x.collision.n) : rollName(su)) + ' already exists in ' + x.collision.folder + '. Pick another roll number.');
  if (x.destMissing) why.push(x.destMissing + ' is not reachable. Is the drive connected?');
  return why;
}

// ── The start payload (window.ingesto.startCopy) ────────────────────────────
function startPayload(su, prefs, extra) {
  su = effective(su);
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
      operator: src.cameraman, role: prefs.role || 'DIT', verifyLabel: levelLabel(prefs), verifyLevel: levelOf(prefs),
      appName: 'Offload', appVersion: x.appVersion || '', autoStarted: !!x.autoStarted,
      damageCheck: damageCheckOn(prefs),
    },
  };
  // Beside xxHash64, never instead of it. The engine leaves it out at a level that does not read back.
  if (md5On(prefs)) options.extraHash = 'md5';
  if (filtered) options.dayFilter = { days: su.ticked.slice(), rolloverHour: readHour(su, prefs) };
  if (su.onlyNew && Array.isArray(x.skipKeys) && x.skipKeys.length) options.skipKeys = x.skipKeys.slice();
  return { sources: [src], destinations, options };
}

// ── A sound card: one roll per recording date (PLAN section 11) ────────────
// More than one date ticked on a sound card: the offload is one roll per
// date, copied one after another. One date ticked: one roll, as before.
function isSplit(su) { su = effective(su); return !!su && su.media === 'sound' && Array.isArray(su.ticked) && su.ticked.length > 1; }
const pad2 = n => String(n).padStart(2, '0');
function dayLabel(n) { return 'Day' + pad2(n); }

// The rolls of the offload, in date order: [{ day, shootDate, dayNo,
// dayConflict, rollNo, roll }]. One roll: the setup's own fields. A split:
// each ticked date with its Shooting Day, the project's number for that date
// or else the next free one, given in date order so that a second new date
// follows the first (nextDayNumber, as for one roll); a number the operator
// set for a date (su.hand.day) stays. Roll numbers count up from the first
// (su.rollNo). A Shooting Day another date already has is a conflict, as
// for one roll.
function rollsOf(su) {
  su = effective(su);
  const S = SH();
  if (!isSplit(su)) return [{ day: su.fileUnder, shootDate: S.compactDay(su.fileUnder), dayNo: su.dayNo, dayConflict: dayTaken(su), rollNo: su.rollNo, roll: rollName(su) }];
  const days = Object.assign({}, (su.state && su.state.days) || {});
  const rows = su.ticked.slice().sort().map((day, i) => {
    const n = handDay(su, day) || S.nextDayNumber(days, day).n;
    days[day] = n;
    const rollNo = (Number(su.rollNo) || 0) + i;
    return { day, shootDate: S.compactDay(day), dayNo: n, dayConflict: false, rollNo, roll: 'S' + pad3(rollNo) };
  });
  for (const r of rows) r.dayConflict = Object.entries(days).some(([k, m]) => m === r.dayNo && k !== r.day);
  return rows;
}
// The dates of the card that are not ticked: they stay on it.
function leftOnCard(su) {
  su = effective(su);
  const on = new Set(su.ticked || []);
  return cardDates(su).filter(d => d && !on.has(d)).sort();
}
// How many media files the card had on a date when the panel read it, or
// undefined when that is not known. The engine refuses a sound roll that finds
// fewer (offload-engine.js mediaCountRefusal).
function mediaFilesOn(su, day) {
  const list = (su.days && Array.isArray(su.days.days)) ? su.days.days : [];
  const d = list.find(x => x && x.day === day);
  return d && Number.isInteger(d.mediaFiles) && d.mediaFiles >= 0 ? d.mediaFiles : undefined;
}
// The engine's request for each roll: [{ roll, day, dayNo, payload }].
// A split roll takes its date's media, the files of its own folders and the
// files every roll gets (dayFilter.nonMediaByDay), and says in its manifest
// where the other dates went (offload.split). A sound roll of one date out
// of several does the same. A camera roll is unchanged.
function rollPayloads(su, prefs, extra) {
  su = effective(su);
  const x = extra || {};
  const rows = rollsOf(su);
  const left = leftOnCard(su);
  const sound = su.media === 'sound';
  const split = sound && (rows.length > 1 || left.length > 0) ? { rolls: rows.map(r => ({ day: isSplit(su) ? r.day : su.ticked[0], roll: r.roll })), leftOnCard: left } : null;
  const byDay = (x.skipKeysByDay && typeof x.skipKeysByDay === 'object') ? x.skipKeysByDay : null;
  return rows.map((r) => {
    if (!isSplit(su)) {
      const one = startPayload(su, prefs, x);
      if (split && one.options.dayFilter) {
        one.options.dayFilter.nonMediaByDay = true; one.options.offload.split = split;
        const n = mediaFilesOn(su, su.ticked[0]); if (n !== undefined) one.options.dayFilter.mediaFiles = n;
      }
      return { roll: r.roll, day: r.day, dayNo: r.dayNo, payload: one };
    }
    const keys = su.onlyNew && byDay ? (byDay[r.day] || []) : [];
    const p = startPayload(Object.assign({}, su, { fileUnder: r.day, dayNo: r.dayNo, rollNo: r.rollNo, ticked: [r.day] }), prefs,
      Object.assign({}, x, { skipKeys: keys }));
    p.options.dayFilter = { days: [r.day], rolloverHour: readHour(su, prefs), nonMediaByDay: true };
    const n = mediaFilesOn(su, r.day); if (n !== undefined) p.options.dayFilter.mediaFiles = n;
    p.options.offload.split = split;
    return { roll: r.roll, day: r.day, dayNo: r.dayNo, payload: p };
  });
}
// The destination line of a split: "3 rolls: <first folder> to <last folder>".
// { count, first, last, text }, or null for one roll.
function splitPreview(su, prefs, now) {
  if (!isSplit(su)) return null;
  const S = SH();
  const rows = rollsOf(su);
  const rel = (r) => S.buildFolderSegments(templateFor(su, prefs), sourceFor(Object.assign({}, su, { fileUnder: r.day, dayNo: r.dayNo, rollNo: r.rollNo }), prefs), now || new Date()).join('/');
  const first = rel(rows[0]), last = rel(rows[rows.length - 1]);
  return { count: rows.length, first, last, text: rows.length + ' rolls: ' + first + ' to ' + last };
}
// Under the Offload button of a split: "3 rolls, one per recording date" (the
// rows may share a Shooting Day, so the count is of recording dates).
function splitLine(su) {
  const nothing = nothingNewText(su);
  // No date left: the reason above the button says it, not a second time under it.
  if (!effective(su).ticked.length) return '';
  if (!isSplit(su)) return nothing;
  const n = effective(su).ticked.length;
  return n + ' rolls, one per recording date' + (nothing ? '. ' + nothing : '');
}

// ── Running the rolls, one after another (PLAN section 8: one job at a time) ─
// rolls: rollPayloads(); from: the roll to start with; api: { start(i,
// payload) -> results, finish(i, results), stopped() -> true once Stop was
// confirmed, sameCard() -> true while the card in the slot is the one the
// offload began with }. Each roll is one ordinary engine run. A stopped roll
// ends the offload: the rolls after it are not started. A failed or refused
// roll does not: each date is its own roll. Returns { done: [{ i, results }],
// next, halt }: next is the roll a resume starts with (the stopped one, or the
// first not started), -1 when every roll ran; halt says why the offload ended
// when it was not a stop: { i, kind: 'card' | 'refused' | 'finish', text }, and for a
// finish step that failed the bare reason too (why).
// opts.resume: this run is a Resume; opts.stoppedRoll: the roll whose folder
// the Resume goes back into (the check then says "not resumed", not "not
// started").
// Before every roll but the first of a new offload, and always on a Resume,
// the card is compared with the one the offload began with: a card swapped
// after a stop, mounted under the same name, must never be copied into this
// project as if it were the first one. api.sameCard() answers true, or why
// not: 'unreadable' or 'other' (cardVerdict). A card that differs or cannot
// be read ends the offload there. No sameCard in the api counts as a card
// that cannot be read. Stop pressed while the card is compared is a stop.
async function runRolls(rolls, from, api, opts) {
  const resume = !!(opts && opts.resume);
  const done = [];
  for (let i = from; i < rolls.length; i++) {
    if (api.stopped()) return { done, next: i, halt: null };
    if (i > from || resume) {
      let v = 'unreadable';
      try { v = typeof api.sameCard === 'function' ? await api.sameCard() : 'unreadable'; } catch (_) { v = 'unreadable'; }
      if (v !== true) {
        const end = (opts && opts.stoppedRoll === i ? ' was not resumed.' : ' was not started.');
        const text = v === 'unreadable' || v === undefined || v === null
          ? 'The card cannot be read, so ' + rolls[i].roll + end
          : 'This is not the card the offload started with, or its files have changed, so ' + rolls[i].roll + end;
        return { done, next: i, halt: { i, kind: 'card', text } };
      }
      if (api.stopped()) return { done, next: i, halt: null };
    }
    let results;
    try { results = await api.start(i, rolls[i].payload); }
    catch (e) { results = [thrownResult(e)]; }
    if (!Array.isArray(results)) results = [];
    done.push({ i, results });
    // A finish step that throws ends the offload: this roll is copied, its reports are
    // not there, and the rolls after it are not started (a Resume starts them).
    let broke = null;
    try { await api.finish(i, results); }
    catch (e) {
      const later = rolls.slice(i + 1).map(x => x.roll);
      broke = { i, kind: 'finish', why: String((e && e.message) || e), text: 'The reports of ' + rolls[i].roll + ' are missing (' + String((e && e.message) || e) + ')'
        + (later.length ? ', so ' + later.join(', ') + (later.length === 1 ? ' was' : ' were') + ' not started.' : '.') };
    }
    if (results.some(r => r && r.canceled)) return { done, next: i, halt: broke };
    // The first roll of a Resume refused (its folder is not the one this card
    // left): nothing was written, and the offload ends here.
    if (resume && i === from && !results.some(r => r && !r.refused)) {
      const r0 = results.find(r => r && r.refused);
      return { done, next: i, halt: { i, kind: 'refused', text: rolls[i].roll + ': ' + (r0 && r0.refusalCode ? r0.refusalCode + ': ' : '') + (r0 ? refusalText(r0) : 'The engine refused this offload.') } };
    }
    if (broke) return { done, next: i + 1 < rolls.length ? i + 1 : -1, halt: broke };
  }
  return { done, next: -1, halt: null };
}
// The result of a roll whose copy step gave no answer but an error. Nothing was written only
// when main did not begin, because another ingest runs; else nobody knows how far the copy
// came, so it has failed (threw). Electron puts the name of the call before main's text.
function thrownResult(e) {
  const error = String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '') || 'no reason given';
  if (/another ingest is already running/.test(error)) return { refused: true, refusalCode: '', errorList: [{ error }] };
  return { threw: true, success: false, errors: 1, errorList: [{ error }] };
}
const THREW = 'The copy ended with an error. Do not format this card.';
const threwText = (R) => { const r = (R || []).find(x => x && x.threw); return r ? r.errorList[0].error : ''; };
// Whether the card in the slot is the one the offload began with: a fresh
// card-days answer against the one the setup read, by their `print` (main
// hashes every file's path, size and date and a sample of the bytes of the
// largest ones, so two cards of the same names, sizes and dates are told
// apart). true, 'unreadable' (no answer, no print: gone, or nothing read
// before) or 'other' (another card, or its files have changed).
function cardVerdict(before, now) {
  if (!before || !before.print || !now || !now.print) return 'unreadable';
  return before.print === now.print ? true : 'other';
}

// What a roll's results become in the run's outcome. The first roll of a Resume
// refused: the stopped roll's own results stay, so that Resume is still
// offered once the right card is back.
function rollOutcome(prior, results) {
  const R = Array.isArray(results) ? results : [];
  const refused = R.length > 0 && R.every(r => r && r.refused);
  return refused && Array.isArray(prior) && prior.some(r => r && r.canceled) ? prior : R;
}
// One rule for "this roll can be resumed", for the words and for the button:
// it was stopped and every destination it started on can be resumed.
function resumableRoll(R) {
  const L = Array.isArray(R) ? R : [];
  const started = L.filter(r => r && !r.refused);
  return L.some(r => r && r.canceled) && started.length > 0 && started.every(r => r.resumable);
}
// What a resume starts: { from, payload } with the stopped roll going back
// into its folder (the engine checks that the folder is the one this card
// left, resume.js), or the first roll not started. null when there is
// nothing to resume, or when the stopped roll's folder cannot be resumed
// (then why says so).
function resumePlan(rolls, outcome, next) {
  if (!(next >= 0) || next >= rolls.length) return null;
  const R = outcome && outcome[next];
  if (!R || !R.length) return { from: next, payload: rolls[next].payload };
  // Every result refused: nothing was written (a drive not connected), so the
  // roll starts again as one not started.
  if (R.every(r => r && r.refused)) return { from: next, payload: rolls[next].payload };
  if (!R.some(r => r && r.canceled)) return null;
  const rel = (R.find(r => r && r.relFolder) || {}).relFolder;
  if (!rel || !resumableRoll(R)) return { from: next, payload: null, why: rolls[next].roll + ' cannot be resumed: its folder is not one a stopped offload of this card left.' };
  const p = JSON.parse(JSON.stringify(rolls[next].payload));
  p.sources[0].resume = { relFolder: rel };
  return { from: next, payload: p };
}
// Whether a result on the done screen still offers Resume.
function holdsResume(dn) { return !!(dn && dn.resume && dn.resume.payload); }
// Whether main still writes the reports of this result (finish, or runFinish for
// several rolls, is null until it has answered). Eject and Resume wait for it: main
// may eject the card itself, and a Resume must not overtake the stopped roll's reports.
const WRITING = 'Writing the reports.', EJECTING = 'Ejecting the card.', CHECKING = 'Checking the drives.';
function awaitsMain(dn) { return !!dn && !(dn.multi ? dn.runFinish : dn.finish); }
// The Resume button: there for as long as the result holds one, so that "Done" never stands
// where it was. Not usable without its card, while main writes the reports, or while
// another offload copies (the full window): it would do nothing at all.
function resumeButton(dn, cardMounted, busy) {
  const shown = holdsResume(dn), title = !shown ? '' : awaitsMain(dn) ? WRITING : dn.ejecting ? EJECTING : dn.checking ? CHECKING : !cardMounted ? 'Put the card back to resume.' : busy ? 'Another offload is running' : '';
  return { shown, disabled: !!title, title };
}
// The Eject button: there for as long as the result is, so that nothing moves under the
// pointer; off once the card is out, ejected (main may have done it) or pulled by hand.
function ejectButton(dn, cardMounted) {
  const fin = (dn && (dn.multi ? dn.runFinish : dn.finish)) || {}, shown = !!dn;
  const title = !shown ? '' : awaitsMain(dn) ? WRITING : dn.ejecting ? EJECTING : dn.checking ? CHECKING : fin.ejected ? 'The card was ejected.' : !cardMounted ? 'The card is not in.' : '';
  return { shown, disabled: !!title, title };
}
// The Report button of one roll: there while main writes it, and off when it wrote none.
function reportButton(dn) {
  const r = (dn && dn.finish && dn.finish.reports) || {}, has = !!(r.rollPdf || r.rollHtml), waits = awaitsMain(dn);
  return { shown: !!dn && !dn.multi && (waits || has || !!dn.asked), disabled: !has, title: has ? '' : waits ? WRITING : 'No report was written.' };
}
// The card of a result is mounted again: that it was ejected, or why not, is over.
function cardBack(dn) {
  const k = dn.multi ? 'runFinish' : 'finish';
  if (dn[k]) dn[k] = Object.assign({}, dn[k], { ejected: false, ejectError: null });
}
// What the running screen says between two copy events. A roll that finished
// has its reports written (reporting), then the card is compared with the one
// the offload began with (checking), then the next roll starts: each its own
// word, so a slow card check is never called "Writing the reports". run:
// { reporting, checking }.
function runPhaseWord(run) {
  if (run && run.reporting) return 'Writing the reports';
  if (run && run.checking) return 'Checking the card';
  return 'Starting';
}
// The two phases of the damage check on the running screen, after the copy is done:
// "check" counts files, "check-card" reads the damaged ones from the card once more.
function isCheckPhase(phase) { return phase === 'check' || phase === 'check-card'; }
// What that screen shows of an event: { word, files, fraction, left }; left in seconds, 0
// when it is not known. again: an object kept over the reading of the card, filled in here
// (where it began). now: milliseconds.
function checkGauge(d, again, now) {
  const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  const files = num(d.totalFiles) ? num(d.copiedFiles) + ' of ' + d.totalFiles : '-';
  if (d.phase === 'check') return { word: 'Checking for damage', files, fraction: num(d.totalFiles) ? Math.min(1, num(d.copiedFiles) / d.totalFiles) : 0, left: 0 };
  const done = num(d.bytes), total = num(d.totalBytes);
  if (!again.at || done < again.bytes) { again.at = now; again.bytes = done; }
  const rate = (done - again.bytes) / Math.max(1, now - again.at);   // bytes per millisecond
  return { word: 'Reading the card again', files, fraction: total ? Math.min(1, done / total) : 0, left: rate > 0 ? Math.max(0, total - done) / rate / 1000 : 0 };
}
// How a roll that returned ended, for the stop question asked before the next
// one starts: 'finished', 'stopped' or 'refused' (nothing of it was written).
function rollEnding(R) {
  const k = rollState(R).kind;
  return k === 'cancelled' ? 'stopped' : k === 'refused' || k === 'none' ? 'refused' : 'finished';
}
// ended 'waiting': a Resume that begins with a roll never started, so nothing of it is unfinished.
const ENDING_WORDS = { finished: ' has finished', stopped: ' was stopped', refused: ' was not started' };
// The stop question. ended: '' while the roll copies; once it has returned
// (its reports are written, the card is checked), how it ended (rollEnding). stopping:
// Stop was pressed already, so nothing is asked any more.
// A roll that leaves files out (skipKeys) has no resume marker (engine.js leavesMarker): no
// Resume is promised for it.
function stopText(rolls, i, ended, stopping) {
  const r = rolls[i], ask = (stopping ? 'Stopping.' : 'Stop this offload?') + ' The card is untouched. ';
  const later = rolls.slice(i + 1).map(x => x.roll);
  const wait = (l) => l.join(', ') + (stopping ? ' will not be started.' : (l.length === 1 ? ' is' : ' are') + ' not started yet.');
  if (r && ENDING_WORDS[ended] && rolls.length > 1) return ask + r.roll + ENDING_WORDS[ended]
    + (later.length ? '; ' + later.join(', ') + ' will not be started.' : '.');
  if (r && ended === 'waiting') return ask + wait([r.roll].concat(later));
  const skips = !!r && !!r.payload && (r.payload.options.skipKeys || []).length > 0;
  if (!r || rolls.length < 2) return ask + 'The roll folder stays unfinished' + (skips ? '.' : ' and can be resumed here.');
  return ask + r.roll + ' stays unfinished' + (skips ? '' : ' and can be resumed') + (later.length ? '; ' + wait(later) : '.');
}

// ── The damage check, in words ─────────────────────────────────────────────
// main puts the same answer on every result of a roll, as `damage` (its fields:
// src/main/media-check.js, "The answer"). It is never
// trusted to be whole: whatever is missing or of another kind counts as nothing, so
// that the check can never take the result of a finished copy down.
function damageOf(results) {
  const list = (v) => (Array.isArray(v) ? v : []);
  const files = (v) => list(v).filter(e => e && typeof e === 'object').map(e => Object.assign({}, e, { path: String(e.path || 'A file') }));
  const paths = (v) => list(v).filter(p => typeof p === 'string' && p);
  const num = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  const kinds = (v) => Object.entries(v && typeof v === 'object' ? v : {}).map(([k, n]) => [k, num(n)]).filter(([, n]) => n);
  const found = list(results).map(r => r && r.damage).find(d => d && typeof d === 'object' && !Array.isArray(d)) || {};
  const all = files(found.damaged), known = files(found.known);
  // The card gave a good file: only the copy is damaged. It gave other data: nothing is
  // known about the file, and it is no damaged one. The roll has failed in both cases.
  const copyOnly = all.filter(e => e.card === 'whole');
  const other = [...new Set(paths(found.readAgain).concat(all.filter(e => e.card === 'other').map(e => e.path)))];
  const own = all.filter(e => e.card !== 'whole' && e.card !== 'other');
  return { off: !!found.off, own, known, n: own.length + known.length, copyOnly, other, fails: copyOnly.length + other.length > 0,
    whole: kinds(found.whole), start: kinds(found.start), noend: kinds(found.noend), unknown: kinds(found.unknown),
    unknownFiles: paths(found.unknownFiles), sameContent: list(found.sameContent).map(paths).filter(p => p.length > 1),
    files: num(found.files), left: num(found.left), skipped: !!found.skipped && found.left !== 0, failed: !!found.failed };
}
const filesWord = (n) => n + (n === 1 ? ' file' : ' files');
const damagedTitle = (n) => filesWord(n) + ' damaged';
// A file by its name alone; with its folders when two files that are named share it.
function shortNames(paths) {
  const base = (p) => String(p).split('/').pop() || String(p), n = {};
  for (const p of new Set(paths)) n[base(p)] = (n[base(p)] || 0) + 1;
  return (p) => (n[base(p)] > 1 ? String(p) : base(p));
}
const damagePaths = (d) => d.own.concat(d.known, d.copyOnly).map(e => e.path).concat(d.other, d.unknownFiles, ...d.sameContent);
const errorPaths = (results) => (results || []).flatMap(r => ((r && r.errorList) || []).map(e => (e && (e.file || e.path)) || '')).filter(Boolean);
const extOf = (p) => { const m = /\.([^./]+)$/.exec(String(p)); return m ? m[1].toLowerCase() : ''; };
const isSound = (p) => SH().AUDIO_EXT.has(extOf(p));
// Every other ending of the media list that is no clip and no sound is a RAW photo.
const NO_RAW_PHOTO = ['jpg', 'jpeg', 'heic', 'heif', 'hif', 'r3d', 'ari', 'arx', 'nev', 'mdt', 'lrv', 'lrf', 'zraw'];
function isRawPhoto(p) { const S = SH(), x = extOf(p); return S.MEDIA_EXT.has(x) && !S.VIDEO_EXT.has(x) && !S.AUDIO_EXT.has(x) && !NO_RAW_PHOTO.includes(x); }
const DAMAGE_WORDS = { empty: 'empty file', beginning: 'the beginning is missing', end: 'the end is missing', open: 'recording not finished', 'empty-sound': 'empty recording' };
// "P1000001.RW2: empty file"; one offloaded earlier says as which roll.
function damagedLine(e, name) {
  const known = Object.prototype.hasOwnProperty.call(DAMAGE_WORDS, e.what), repair = e.what === 'open' || e.what === 'empty-sound';
  return name(e.path) + ': ' + (known ? DAMAGE_WORDS[e.what] : 'damaged') + (e.roll ? ' (offloaded as ' + e.roll + ')' : '')
    + (repair ? '. The ' + (isSound(e.path) ? 'recorder' : 'camera') + ' may repair it.' : '');
}
const otherLine = (path, name) => name(path) + ': the card gave other data when it was read again. Tick its date and offload the card once more, best with another reader.';
const copyOnlyLine = (e, name) => name(e.path) + ': the copy on ' + (e.copy || 'the drive') + ' is damaged, the file on the card is not. Offload the card again.';
// An entry of the engine's errorList. The file could not be read from the card, or not a
// second time, or came out differently: in the words of the check. Everything else, a card
// that went silent and a file that changed under the copy among it, as the engine says it.
function errorLine(e, name) {
  const file = e.file || e.path || '';
  if (e.reread === 'other') return otherLine(file, name);
  if (e.reread === 'failed') return name(file) + ': the card could not read it a second time. The copy is there.';
  if (e.phase === 'copy' && e.origin === 'source' && !e.stalled && !/^this file changed on the card/.test(e.error || '')) return name(file) + ': the card could not read it.';
  return file + (e.error ? ': ' + e.error : '');
}
// The lines of the errors of one result. A file of which only the copy is damaged has its
// own line (copyOnlyLine), not a second one for the error main counts for it.
function errorLines(r, d, name) {
  return ((r && r.errorList) || []).filter(e => e && !(e.phase !== 'copy' && d.copyOnly.some(x => x.path === (e.file || e.path)))).map(e => errorLine(e, name));
}
// How many copies each of these results has of its roll; 0 when one of them copied nothing
// (every file was passed over), so nothing is said about copies then.
const newCopies = (each) => (each.every(R => R.every(r => r && r.totalFiles > 0)) ? Math.min(...each.map(R => R.length)) : 0);
// The new roll, after damaged files that only earlier ones copied; roll '': several rolls.
// Main says the same words in the notification (src/main/offload-report.js; compared in
// scripts/test-damage-return.js).
function newRollLine(roll, copies, verified) {
  return !copies ? '' : ' ' + (roll || 'New rolls') + ': ' + (copies === 1 ? '1 copy' : copies + ' copies') + (roll ? '' : ' of each') + (verified ? ' verified.' : ' made, not verified.');
}
// The lead of a result whose copies are complete and whose card has damaged files. each:
// several rolls. Files that earlier offloads found, and none of this one, have a lead of
// their own, with a last sentence about the new roll (line: newRollLine).
function damagedLead(own, known, copies, verified, each, line) {
  const keep = 'Do not format this card. ', still = ' may still be recovered from it.';
  if (!own) return keep + (known === 1 ? '1 file offloaded earlier is damaged and' : known + ' files offloaded earlier are damaged and') + still + line;
  return keep + (own + known === 1 ? 'This file' : 'These files') + still + ' ' + (copies === 1 ? '1 copy' : copies + ' copies') + (each ? ' of each' : '')
    + (verified ? ' verified, with the same damage.' : ' made, not verified.');
}
const MAX_NAMES = 6, MAX_GREY = 3;
// The lines of the check for one roll, or for several (each then starts with its roll).
// parts: [{ roll: '' or the roll's name, d: damageOf() }]. Returns { files, notes, hint, grey }:
//   files  the damaged files, six at most, how many more there are, and why the card was not
//          read again
//   notes  that the check did not reach every file
//   hint   what to do with the card
//   grey   what the check cannot say, three at most, those that name a file first
function damageLines(parts, name) {
  const each = parts.flatMap(({ roll, d }) => d.own.concat(d.known).map(e => (roll ? roll + ': ' : '') + damagedLine(e, name)));
  const files = each.slice(0, MAX_NAMES);
  if (each.length > MAX_NAMES) files.push((each.length - MAX_NAMES) + ' more in the report.');
  // The same sentence about several rolls is one line.
  let said = new Map();
  const note = (roll, t) => said.set(t, (said.get(t) || []).concat(roll || []));
  const told = () => { const l = [...said].map(([t, rolls]) => (rolls.length ? rolls.join(', ') + ': ' : '') + t); said = new Map(); return l; };
  for (const { roll, d } of parts) {
    if (d.own.some(e => e.card === 'gone')) note(roll, 'The card is not in, so it was not read again.');
    if (d.own.some(e => e.card === 'skipped' || e.card === 'unread')) note(roll, 'The card was not read again.');
  }
  files.push(...told());
  for (const { roll, d } of parts) {
    // Skip pressed because something hung: that it did not finish says more.
    if (d.skipped && !d.failed) note(roll, 'The damage check was skipped.');
    else if (d.failed || d.left) note(roll, 'The damage check did not finish' + (d.left && d.files ? ': ' + d.left + ' of ' + filesWord(d.files) + (d.left === 1 ? ' was' : ' were') + ' not checked.' : '.'));
  }
  const notes = told();
  const raw = parts.some(({ d }) => d.own.concat(d.known).some(e => isRawPhoto(e.path)));
  const hint = 'Set this card aside. What to do next is in the report.' + (raw ? ' A damaged RAW photo can still look fine in the camera.' : '');
  return { files, notes, hint, grey: greyLines(parts.map(p => p.d), name) };
}
// "3 MOV files in ProRes RAW" of the kind "MOV in ProRes RAW".
function kindFiles(kind, n) {
  const m = /^(\S+) in (.+)$/.exec(kind);
  return (m ? m[1] : kind) + (n === 1 ? ' file' : ' files') + (m ? ' in ' + m[2] : '');
}
// "an MTS file", "a WAV file": by how the letters are said.
const anEnding = (x) => (/^[AEFHILMNORSX8]/.test(x) && x !== 'FLAC' ? 'an ' : 'a ') + x;
function greyLines(list, name) {
  const sum = (key) => {
    const m = new Map();
    for (const d of list) for (const [k, n] of d[key]) m.set(k, (m.get(k) || 0) + n);
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  const out = [], unknown = new Map(), counts = new Map(sum('unknown'));
  for (const d of list) for (const p of d.unknownFiles) { const x = extOf(p).toUpperCase(); unknown.set(x, (unknown.get(x) || []).concat(p)); }
  for (const [x, p] of unknown) {
    const more = Math.max(p.length, counts.get(x) || 0) - 1;
    out.push(more ? name(p[0]) + ' and ' + more + ' more do not begin like ' + x + ' files. Look at them before you format.'
      : name(p[0]) + ' does not begin like ' + anEnding(x) + ' file. Look at it before you format.');
  }
  for (const d of list) for (const [a, b] of d.sameContent) out.push(name(a) + ' and ' + name(b) + ' hold the same content. Look at both.');
  for (const [k, n] of sum('noend')) out.push(n + ' ' + kindFiles(k, n) + (n === 1 ? ' does not say where it ends, so it was' : ' do not say where they end, so they were') + ' only checked for empty.');
  for (const [k, n] of sum('start')) out.push('This app cannot check ' + kindFiles(k, 2) + ' for damage (' + filesWord(n) + ').');
  for (const [k, n] of sum('whole')) out.push(n + ' ' + kindFiles(k, n) + ': only checked for empty or cut short.');
  return out.slice(0, MAX_GREY);
}
// Whether a result names a damaged file.
function holdsDamage(dn) { return !!(dn && dn.summary && dn.summary.namesDamage); }

// Whether a result must not be missed: the panel opens for it and the mark stays beside the
// icon (bindings.js tellResult). Not for a verified one, for a Stop that the person pressed
// when no roll failed or lacks its checksum file (byHand), nor for an offload of which
// nothing ran because it was refused; a copy step that ended with an error is no refusal
// (thrownResult). broke: a step of the panel or main after the copy failed.
function badResult(dn) {
  const s = dn && dn.summary;
  if (!s || !s.kind) return false;
  if (dn.broke || s.namesDamage) return true;
  if (s.kind === 'verified' || s.kind === 'refused') return false;
  const kinds = (s.rows || []).map(r => r.kind);
  if (s.kind === 'cancelled') return dn.byHand ? kinds.includes('failed') || kinds.includes('nolist') : !(kinds.includes('refused') && kinds.every(k => k === 'refused' || k === 'none'));
  // Stopped before the engine had begun: it answers with nothing at all.
  return !(dn.byHand && dn.results && !dn.results.length);
}
// Whether a result stays on screen until Done or Resume when the next card comes in: one that
// offers Resume, names a damaged file, or is bad. Not one without verification because that is
// the level chosen in Settings: every offload ends like that then.
function holdsResult(dn) { return holdsResume(dn) || holdsDamage(dn) || (badResult(dn) && (!!dn.broke || !dn.summary.byLevel)); }

// The card on the setup: what earlier offloads found on it, one line per roll with damaged
// files, whatever project is on the screen. before: `damagedBefore` of the card's dates.
function damagedBeforeOf(days) { return (days && Array.isArray(days.damagedBefore) ? days.damagedBefore : []).filter(x => x && x.n > 0); }
// Those of before whose project and roll are not in now.
function damagedMissing(before, now) { return before.filter(x => !now.some(y => y.project === x.project && y.roll === x.roll)); }
// An entry main does not name any more has ended, or the drive it is on is away: main's
// answer is the same for both. It has ended only when every folder an entry can be on is
// there. The folders to ask about, each with its volume: a folder left behind where a drive
// was mounted is not the drive.
function damageFolders(prefs) {
  const roots = [prefs.projectsRoot, prefs.projectsRoot2, prefs.backupRoot].filter(Boolean);
  return roots.concat(roots.map(r => (/^\/Volumes\/[^/]+/.exec(r) || [''])[0]).filter(Boolean));
}
// there: the answers of checkPaths for them. drive: main's last answer about two choices for
// the main drive; it reads only the one in use and the other one when that answered.
function damageAllRead(folders, there, drive) {
  const here = folders.every((f, i) => { const t = (there || [])[i]; return !!t && t.ok && !(t.isMount === false && /^\/Volumes\/[^/]+$/.test(f)); });
  return here && (!drive || [drive.first, drive.second].every(x => !!x && x.state === 'here' && (x.folder === drive.folder || x.answered)));
}
// Each line in three parts, the date a project's name begins with in the middle ('' without
// one): the page does not cut it at its hyphens.
function damagedBeforeLines(before) {
  return (before || []).map(x => {
    const date = (/^\d{4}-\d{2}-\d{2}/.exec(x.project) || [''])[0];
    return [filesWord(x.n) + ' on this card ' + (x.n === 1 ? 'was' : 'were') + ' damaged when it was offloaded as ' + x.roll + ' in ', date, String(x.project).slice(date.length) + '. Do not format this card.'];
  });
}
// Under a date of the picked project, after how many of its files are offloaded already.
function damagedOfThem(n) { return n > 0 ? n + (n === 1 ? ' of them is' : ' of them are') + ' damaged. Do not format this card.' : ''; }

// ── A list the engine could not write ───────────────────────────────────────
// The copies were read back and match, the ASC MHL or another list of a destination is not
// there (`sidecarFailed` of its result): kind 'nolist', yellow and never green. The
// sentence names what is missing and where, '' when nothing is. Main says the same words in
// the notification and the report (src/main/offload-report.js).
const LIST_NAMES = [['ASC MHL manifest', 'ASC MHL'], ['MHL manifest', 'MHL'], ['checksum list', 'checksum list']];
const NOLIST = 'Verified, no checksum file', ONE_COPY = 'Verified on one copy. Make a second copy before formatting.';
function listsMissing(results) {
  const by = new Map();
  (Array.isArray(results) ? results : []).forEach((r, i) => {
    const f = [...new Set(r && Array.isArray(r.sidecarFailed) ? r.sidecarFailed : [])];
    if (!f.length) return;
    const names = LIST_NAMES.filter(x => f.includes(x[0])).map(x => x[1]).concat(f.filter(k => !LIST_NAMES.some(x => x[0] === k)));
    const what = 'The checksum file' + (names.length > 1 ? 's (' + names.slice(0, -1).join(', ') + ' and ' : ' (') + names[names.length - 1] + ') could not be written on ';
    by.set(what, (by.get(what) || []).concat(i ? 'Backup' : 'Main'));
  });
  return [...by].map(([what, on]) => what + on.join(' and ') + '.').join(' ');
}
// Of several rolls. parts: [{ roll, text: listsMissing() }]; the same sentence is said once.
function listsMissingIn(parts) {
  const by = new Map();
  for (const p of parts) if (p.text) by.set(p.text, (by.get(p.text) || []).concat(p.roll));
  return [...by].map(([t, rolls]) => rolls.join(', ') + ': ' + t);
}
function nolistLead(copies, missing) { return (copies === 1 ? 'The copy matches' : 'The copies match') + ' the card. ' + missing; }
// What the engine noted beside the copy, such as a damaged ASC MHL index on the card. Not
// OF-1: that is the PARTIAL line.
const noteLines = (results) => (results || []).flatMap(r => (r && Array.isArray(r.notes) ? r.notes : [])).filter(n => n && n.text && n.code !== 'OF-1').map(n => n.text);

// How a roll of a split ended, in the words of the done screen.
function rollState(R) {
  const L = Array.isArray(R) ? R : null;
  if (!L || !L.length) return { kind: 'none', word: 'Not started' };
  if (L.every(r => r && r.refused)) return { kind: 'refused', word: 'Not started' };
  if (L.some(r => r && r.canceled)) return { kind: 'cancelled', word: 'Stopped' };
  if (L.some(r => !r || !r.success || (r.errors || 0) > 0) || damageOf(L).fails) return { kind: 'failed', word: 'Failed' };
  return { kind: 'ok', word: '' };
}
// Whether entries the engine refuses on every try (`notTaken`: their names, links, what is no
// ordinary file) are all that went wrong in an offload whose rolls all ran. each: the results
// of every roll. A warning and a missing checksum file are no failed file.
function onlyRefused(each, halt) {
  if (halt || !each || each.some(R => !Array.isArray(R) || !R.length || R.some(r => !r || r.refused || r.canceled) || damageOf(R).fails)) return false;
  const bad = each.flat().filter(r => !r.success || (r.errors || 0) > 0), errs = (r) => (r.errorList || []).filter(e => e && e.phase !== 'warning' && e.phase !== 'sidecar');
  return bad.length > 0 && bad.every(r => errs(r).length > 0 && errs(r).every(e => e.notTaken));
}
// A result for an offload whose own result could not be worked out (a fault in the
// panel): which rolls were copied, as the engine said, and nothing called verified.
function plainResult(rolls, outcome, text) {
  const good = (R) => Array.isArray(R) && R.length > 0 && R.every(r => r && r.success && !r.canceled && !(r.errors > 0));
  const names = (want) => rolls.filter((x, i) => good(outcome && outcome[i]) === want).map(x => x.roll).join(', ');
  const copied = names(true), rest = names(false);
  const missing = rolls.length > 1 ? listsMissingIn(rolls.map((x, i) => ({ roll: x.roll, text: listsMissing(outcome && outcome[i]) }))) : [listsMissing(outcome && outcome[0])];
  return { roll: rolls.length ? rolls[0].roll + (rolls.length > 1 ? ' to ' + rolls[rolls.length - 1].roll : '') : '', kind: 'failed', title: 'Reports missing',
    namesDamage: rolls.some((x, i) => { const d = damageOf(outcome && outcome[i]); return d.n + d.copyOnly.length > 0; }),
    lead: 'Do not format this card.', copies: '',
    lines: [copied ? 'Copied, not verified: ' + copied + '.' : '', rest ? 'Not copied, or not completely: ' + rest + '.' : '', ...missing, 'The reports are missing: ' + text].filter(Boolean) };
}
// The done screen of a split: one row per roll and one verdict. outcome:
// { [i]: results } of the rolls that ran. halt: why the offload ended when it
// was not a stop (runRolls), said once under the rows.
function summarizeRun(rolls, outcome, su, prefs, halt, finishes) {
  const out = { multi: true, roll: rolls.length ? rolls[0].roll + ' to ' + rolls[rolls.length - 1].roll : '', kind: 'failed', title: '', lead: '', rows: [], lines: [], copies: '' };
  let nDest = 0;
  const kinds = [];   // how each roll was copied, whatever its files and its lists are like
  const missing = listsMissingIn(rolls.map((x, i) => ({ roll: x.roll, text: listsMissing(outcome && outcome[i]) })));
  const parts = rolls.map((x, i) => ({ roll: x.roll, d: damageOf(outcome && outcome[i]) }));
  const name = shortNames(parts.flatMap(p => damagePaths(p.d)).concat(...rolls.map((x, i) => errorPaths(outcome && outcome[i]))));
  // A file that failed on Main and on Backup is one line, said once.
  const say = (t) => { if (!out.lines.includes(t)) out.lines.push(t); };
  for (let i = 0; i < rolls.length; i++) {
    const R = outcome && outcome[i];
    const st = rollState(R);
    const okN = (R || []).filter(r => r && r.success && !r.canceled && !(r.errors > 0)).length;
    if (R && R.length) nDest = Math.max(nDest, R.length);
    // Each roll by the level it was started with, and by what main decided for it.
    const lv = LEVEL_ENGINE[levelOf(startedWith(rolls[i].payload, prefs))];
    const fin = finishes && finishes[i];
    const verifies = lv.verifies && !(fin && fin.verified === false);
    const word = st.kind === 'ok' ? (verifies ? 'Verified' : 'Copied, not verified') : st.word;
    const kind = st.kind === 'ok' ? (verifies ? 'verified' : 'copied') : st.kind;
    kinds.push(kind);
    // Damaged files are said in the row of a roll whose copies are complete.
    const d = parts[i].d, hurt = st.kind === 'ok' && d.n > 0;
    const nolist = kind === 'verified' && !hurt && !!listsMissing(R);
    const r0 = (R || []).find(r => r && !r.refused) || {};
    out.rows.push({ roll: rolls[i].roll, day: rolls[i].day, dayNo: rolls[i].dayNo, files: r0.totalFiles || 0, bytes: r0.totalBytes || 0,
      skipped: r0.skippedFiles || 0, copies: okN, state: hurt ? damagedTitle(d.n) : nolist ? 'No checksum file' : word, kind: hurt ? 'damaged' : nolist ? 'nolist' : kind });
    for (const r of (R || [])) {
      if (r && r.refused) { say(rolls[i].roll + ': ' + (r.refusalCode ? r.refusalCode + ': ' : '') + refusalText(r)); break; }
    }
    if (threwText(R)) say(rolls[i].roll + ': ' + threwText(R));
    else if (st.kind === 'failed') {
      for (const r of (R || [])) for (const t of errorLines(r, d, name).slice(0, 3)) say(rolls[i].roll + ': ' + t);
      for (const t of d.other.map(p => otherLine(p, name)).concat(d.copyOnly.map(e => copyOnlyLine(e, name))).slice(0, 3)) say(rolls[i].roll + ': ' + t);
    }
  }
  const damage = damageLines(parts, name);
  const own = parts.reduce((a, p) => a + p.d.own.length, 0), known = parts.reduce((a, p) => a + p.d.known.length, 0);
  out.namesDamage = own + known + parts.reduce((a, p) => a + p.d.copyOnly.length, 0) > 0;
  const copied = kinds.every(k => k === 'verified' || k === 'copied');
  const n = rolls.length, days = new Set(rolls.map(r => r.day)).size;
  const head = n + ' rolls on ' + days + (days === 1 ? ' recording date' : ' recording dates');
  if (copied && own + known) {
    out.kind = 'damaged'; out.title = damagedTitle(own + known);
    const verified = kinds.every(k => k === 'verified');
    out.lead = damagedLead(own, known, nDest, verified, true, newRollLine('', newCopies(rolls.map((x, i) => outcome[i])), verified));
  } else if (kinds.every(k => k === 'verified') && missing.length) {
    out.kind = 'nolist'; out.title = NOLIST; out.lead = nolistLead(nDest, missing.join(' '));
    if (nDest === 1) out.lines.push(ONE_COPY);
  } else if (kinds.every(k => k === 'verified')) {
    out.kind = 'verified'; out.title = 'Verified';
    out.lead = nDest === 1 ? head + ', verified on one copy. Make a second copy before formatting.' : head + ', ' + nDest + ' copies of each verified.';
  } else if (copied) {
    out.kind = 'copied'; out.title = 'Copied, not verified';
    out.lead = head + '. The copies were not read back. Verify them before formatting the card.';
    out.byLevel = !missing.length && rolls.every(x => !LEVEL_ENGINE[levelOf(startedWith(x.payload, prefs))].verifies);
  } else if (kinds.some(k => k === 'cancelled' || k === 'none') || (halt && halt.kind === 'refused' && kinds.includes('refused'))) {
    out.kind = 'cancelled'; out.title = 'Stopped';
    // A roll refused is one that was not started, said with those that were not.
    const stopped = out.rows.filter(r => r.kind === 'cancelled').map(r => r.roll), waiting = out.rows.filter(r => r.kind === 'none' || r.kind === 'refused').map(r => r.roll);
    out.lead = 'Do not format this card.' + (stopped.length ? ' ' + stopped.join(', ') + ' is incomplete.' : '')
      + (waiting.length ? ' ' + waiting.join(', ') + (waiting.length === 1 ? ' was' : ' were') + ' not started.' : '');
  } else if (kinds.every(k => k === 'refused')) {
    out.kind = 'refused'; out.title = 'Not started'; out.lead = 'Nothing was written. Your card is untouched.';
  } else {
    out.kind = 'failed'; out.title = 'Failed'; out.lead = rolls.some((x, i) => threwText(outcome && outcome[i])) ? THREW : 'Do not format this card.';
  }
  if (out.kind === 'verified' || out.kind === 'nolist' || out.kind === 'copied') out.copies = nDest === 1 ? '1 copy. Netflix asks for three before a card is wiped.' : nDest + ' copies. Netflix asks for three before a card is wiped.';
  out.files = damage.files;
  out.lines.push(...damage.files);
  if (out.kind === 'damaged') { out.hint = damage.hint; out.lines.push(damage.hint); }
  if (out.kind !== 'nolist') missing.forEach(say);
  if (halt && halt.text) say(halt.text);
  // Only under a Failed verdict (a roll refused in the middle included). A
  // stopped result offers Resume, which says the opposite.
  // Not when refused entries are all that failed: the next try refuses them again.
  if (out.kind === 'failed' && !onlyRefused(outcome && rolls.map((x, i) => outcome[i]), halt)) say(RETRY_NOTE);
  if (leftOnCard(su).length) out.lines.push('PARTIAL: media from other recording dates stayed on the card. Do not format the card from this result.');
  const skipped = out.rows.reduce((a, r) => a + r.skipped, 0);
  if (skipped) out.lines.push(skippedLine(skipped));
  for (let i = 0; i < rolls.length; i++) for (const t of noteLines(outcome && outcome[i])) say(rolls[i].roll + ': ' + t);
  out.lines.push(...damage.notes, ...(copied ? damage.grey : []));
  return out;
}

// ── A new project's folder name: Date_Client_Project ────────────────────────
// date 'YYYY-MM-DD'; client and title typed. Each part is cleaned to the
// legal characters; empty parts are left out. No name without a client or a
// project: the date alone names nothing.
function newProjectName(date, client, title) {
  const S = SH();
  // Client and project in capitals (bp 2026-12-07, Netflix's examples: CHEFS_TABLE).
  const c = S.cleanProjectName(client || '').toUpperCase(), t = S.cleanProjectName(title || '').toUpperCase();
  if (!c) return '';   // the client is required (bp 2026-12-29), the project is not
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
//   done      stays (Eject and Resume are off once the card is gone)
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
// The rollover hour the setup's dates were read with: the engine must cut the
// days with that hour, not with the setting as it is now (a change in Settings
// while the setup is open would otherwise leave a recording between the two
// hours in none of the rolls). The setting when the dates were not read.
function readHour(su, prefs) {
  const h = su && su.rolloverRead;
  return Number.isInteger(h) && h >= 0 && h <= 11 ? h : prefs.rolloverHour;
}
// Back from Settings: the setup's dates were read with another hour than the
// setting now, so they are read again.
function needsReread(su, prefs) { return !!su && !!prefs && su.rolloverRead !== prefs.rolloverHour; }
// The dates are not known until the card is read again: nothing ticked, so Offload
// stays off. Gone: the ticks, those set by hand too, the anchor of a range and what was
// checked against the old reading. The rest of su.hand stays: a Shooting Day belongs to
// its date.
function forgetDates(su) {
  su.days = null; su.allDays = []; su.cardRead = false; su.loaded = false;
  su.dayAnchor = ''; su.check = null;
  setHand(su, { ticks: {} });
}
// Whether a card announced as mounted is new here, and no offload runs: the panel opens
// for it. known: it was in the panel's list before this announcement. The path is not the
// card: two transmitters both mount as the same name. A card listed already was announced
// twice and changes nothing.
function isNewCard(view, path) { return !!path && !view.known && !view.running; }
// Which screen a new card finds: true, its setup opens. view: { screen, back, done,
// shown }; shown: the panel was on screen when it came. The setup of another card stays,
// and so does a result that is held (holdsResult; the card is listed), on screen or behind
// Settings; other Settings stay when they were on screen.
function opensSetup(view) {
  const v = view || {}, at = v.screen === 'settings' && !v.shown ? v.back : v.screen;
  return at === 'idle' || (at === 'done' && !holdsResult(v.done));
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
  if (su.touched) return false;                                         // the operator is at it
  if (prefs.drive && prefs.drive.choice !== 1) return false;            // onto the first choice only
  if (!prefs.autoStart || !prefs.lastProject || su.projectName !== prefs.lastProject || !su.projectExists) return false;
  // A known camera of this project, also when its letter is that of a roll with this card's files.
  if (su.letterSource !== 'memory' && !(su.letterSource === 'roll' && rememberedLetter(su))) return false;
  const days = (c.days && c.days.days) || [];
  if (!days.length || days.some(d => d.day !== c.today)) return false;  // only today's media
  if (c.check && c.check.totalIngested > 0) return false;               // nothing already offloaded
  if ((su.damagedBefore || []).length || damagedBeforeOf(c.days).length) return false;   // no card with damaged files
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
  const d = damageOf(R), name = shortNames(damagePaths(d).concat(errorPaths(R))), damage = damageLines([{ roll: '', d }], name);
  // The same reason on Main and on Backup is said once.
  const say = (t) => { if (!out.lines.includes(t)) out.lines.push(t); };
  if (!R.length) { out.title = 'Did not run'; out.lead = 'Nothing was written.'; return out; }
  if (R.every(r => r.refused)) {
    out.kind = 'refused'; out.title = 'Not started';
    out.lead = 'Nothing was written. Your card is untouched.';
    for (const r of R) say((r.refusalCode ? r.refusalCode + ': ' : '') + refusalText(r));
    return out;
  }
  if (threwText(R)) { out.title = 'Failed'; out.lead = THREW; say(threwText(R)); return out; }
  if (R.some(r => r.canceled)) {
    out.kind = 'cancelled'; out.title = 'Stopped';
    out.lead = 'Do not format this card. The roll is incomplete.';
    return out;
  }
  const missing = listsMissing(R);
  out.namesDamage = d.n + d.copyOnly.length > 0;
  out.files = damage.files;
  const bad = R.filter(r => !r.success || (r.errors || 0) > 0);
  if (bad.length || d.fails) {
    out.kind = 'failed'; out.title = 'Failed';
    out.lead = 'Do not format this card.';
    const lists = bad.map(r => errorLines(r, d, name)).concat([d.other.map(p => otherLine(p, name)).concat(d.copyOnly.map(e => copyOnlyLine(e, name)))]);
    for (const l of lists) for (const t of l.slice(0, 6)) say(t);
    const more = new Set(lists.flat()).size - out.lines.length;
    if (more > 0) out.lines.push(more + ' more in the report.');
    // Damaged files are lines here, no more: the copy is what failed.
    out.lines.push(...damage.files);
    if (missing) out.lines.push(missing);
    noteLines(R).forEach(say);
    out.lines.push(...damage.notes);
    return out;
  }
  const n = R.length;
  if (d.n) {
    out.kind = 'damaged'; out.title = damagedTitle(d.n);
    const lead = (verified) => damagedLead(d.own.length, d.known.length, n, verified, false, newRollLine(roll, newCopies([R]), verified));
    out.lead = lead(lv.verifies); out.leadMade = lead(false);
    out.hint = damage.hint; out.lines.push(...damage.files, damage.hint);
    if (missing) out.lines.push(missing);
  } else if (lv.verifies && missing) {
    out.kind = 'nolist'; out.title = NOLIST; out.missing = missing; out.lead = nolistLead(n, missing);
    if (n === 1) out.lines.push(ONE_COPY);
  } else if (lv.verifies) {
    out.kind = 'verified'; out.title = 'Verified';
    out.lead = n === 1 ? ONE_COPY : n + ' copies verified.';
  } else {
    out.kind = 'copied'; out.title = 'Copied, not verified';
    out.lead = 'The copies were not read back. Verify them before formatting the card.';
    out.byLevel = !missing;   // gives way to the next card, but not when a list is missing
    if (missing) out.lines.push(missing);
  }
  if (!d.n) out.copies = n === 1 ? '1 copy. Netflix asks for three before a card is wiped.' : n + ' copies. Netflix asks for three before a card is wiped.';
  if (out.partial) out.lines.push('PARTIAL: media from other recording dates stayed on the card. Do not format the card from this result.');
  const skipped = R[0].skippedFiles || 0;
  if (skipped) out.lines.push(skippedLine(skipped));
  noteLines(R).forEach(say);
  out.lines.push(...damage.notes, ...damage.grey);
  return out;
}
function skippedLine(n) {
  return n === 1 ? '1 file was already offloaded: not copied again, not checked for damage.' : n + ' files were already offloaded: not copied again, not checked for damage.';
}
function refusalText(r) {
  const e = (r.errorList || [])[0];
  if (e && e.error) return e.error;
  const n = (r.notes || [])[0];
  return n ? (n.text || '') : 'The engine refused this offload.';
}
