// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Every handler of the panel, bound here (popover.html holds no code), the
// flow from a card to a finished roll, and the start-up: first screen, events
// from main, then "rendered" so main may show the window.
'use strict';

const API = window.ingesto;

function bind(selector, type, handler) {
  const els = document.querySelectorAll(selector);
  if (!els.length) console.error('popover bindings: nothing matches ' + selector);
  for (const e of els) e.addEventListener(type, handler);
}
const today = () => window.OffloadShared.dayOf(Date.now(), P.prefs ? P.prefs.rolloverHour : 4);

// ── Dropdowns: positioned lists inside the page, never a native select ──────
let openDD = null, openDDBtn = null;
function openDropdown(list, items, onPick) {
  closeDropdown();
  fillDropdown(list, items, onPick);
  openPopup(list, list.parentElement.querySelector('.dd-btn'));
}
function fillDropdown(list, items, onPick) {
  list.textContent = '';
  for (const it of items) {
    const li = el('li', null, null);
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(!!it.selected));
    li.dataset.value = String(it.value);
    li.appendChild(el('span', null, it.label));
    if (it.sub) li.appendChild(el('span', 'sub', it.sub));
    li.addEventListener('click', (e) => { e.stopPropagation(); closeDropdown(); onPick(it.value); });
    list.appendChild(li);
  }
}
// Moves the mark to the chosen item; the rows stay the elements they are.
function markChosen(list, items) {
  for (const li of list.children) li.setAttribute('aria-selected', String(items.some(it => it.selected && String(it.value) === li.dataset.value)));
}
// Shows a list or the calendar under its button and holds the panel open.
function openPopup(pop, btn) {
  pop.hidden = false;
  if (btn) btn.setAttribute('aria-expanded', 'true');
  openDD = pop; openDDBtn = btn || null;
  API.popoverHold(true);
  // A popup near the bottom would be cut by the window edge: ask for the room.
  const over = pop.getBoundingClientRect().bottom - $('panel').getBoundingClientRect().bottom;
  if (over > 0) API.popoverResize(Math.ceil($('panel').getBoundingClientRect().height + over + 8));
}
function closeDropdown() {
  if (!openDD) return;
  const pop = openDD, btn = openDDBtn;
  // Focus inside the popup goes back to its button, not to the page.
  const hadFocus = pop.contains(document.activeElement);
  pop.hidden = true;
  if (btn) btn.setAttribute('aria-expanded', 'false');
  openDD = null; openDDBtn = null;
  API.popoverHold(false);
  if (hadFocus && btn) btn.focus();
  reportHeight();
}
document.addEventListener('click', (e) => {
  if (openDD && !openDD.contains(e.target) && !(openDDBtn && openDDBtn.contains(e.target))) closeDropdown();
});

// ── Setup ───────────────────────────────────────────────────────────────────
async function openSetup(card, auto) {
  stopCountdown();
  P.pickRefused = '';   // Settings can be left for a card's setup without Back
  // The room question belongs to the setup it was asked for.
  show('su-space', false);
  P.su = newSetup(card);
  const su = P.su;
  // The setup takes the place of a result: its mark goes with it, and an answer of main that
  // comes later finds it gone. No card waits any more; the others are in the list.
  P.done = null; P.waiting = []; tellResult();
  // Emptied here: renderSetup leaves the field with the cursor alone, and a hidden panel
  // keeps its cursor, so the client of the card before would stand in this setup.
  for (const id of ['su-new-client', 'su-new-title']) $(id).value = '';
  // A new project always has a date: today until the card is read.
  su.newDate = su.today = today();
  // The kind is known from the card alone, so that a press on the other one counts.
  workOut(su);
  beginReading(su);
  showScreen('setup');
  // The rollover the dates are read with: Resume compares the card again with it.
  su.rolloverRead = P.prefs.rolloverHour;
  // The menu is there while the card is still read, and with auto-start the project proposed.
  if (await readProjects(su)) renderSetup();
  if (!(await readCard(su, true))) return;
  if (auto) maybeAutoStart();
}

// Reads the project list for the menu. Every card starts with a new project (bp 2026-12-29),
// and that starts empty: the field shows the pattern to type (bp 2026-12-07). Only with
// auto-start on the last project used is proposed when it still exists: the countdown can
// start into nothing else. One picked or named meanwhile stays then: the list can answer
// late, and it is read again when a drive comes or goes. Returns whether the setup got
// another project.
let listReads = 0, listMounts = 0;   // listMounts: mountChanges when the list was read last
async function readProjects(su) {
  const mine = ++listReads; listMounts = mountChanges;
  let list = [];
  try { list = (await API.projectsList()) || []; } catch (_) {}
  // A read that began later answers for the drives as they are now.
  if (mine !== listReads) return false;
  const old = P.projects, changed = list.length !== old.length || list.some(p => !old.some(q => q.name === p.name));
  P.projects = list;
  const free = P.prefs.autoStart && P.su === su && !su.projectTouched && su.projectMode !== 'existing' && !(P.run && P.run.setup === su);
  // Whatever its spelling: the two choices can hold it in capitals or not.
  const last = free && (list.find(p => p.name === P.prefs.lastProject) || list.find(p => sameFolder(p.name, P.prefs.lastProject)));
  if (last) { su.projectMode = 'existing'; su.projectName = last.name; su.projectExists = true; }
  // The menu is open: other names, other rows. With the same names no row goes from under a
  // press; only the mark moves when another project was proposed. By name: the order can differ.
  if (openDD === $('su-project-list')) {
    const menu = projectMenu(P.su);
    if (changed) { fillDropdown(openDD, ...menu); openPopup(openDD, openDDBtn); }
    else markChosen(openDD, menu[0]);
  }
  return !!last;
}

// ── The main drive (PLAN section 12) ────────────────────────────────────────
// Whether a setup is open: on screen, or behind Settings. Not one whose offload runs or
// whose result is on screen: those stay with the drive they started on.
function setupOpen() { return !!P.su && !P.run && (P.screen === 'setup' || (P.screen === 'settings' && P.back === 'setup')); }
// Main decided again: a drive came or went, a folder was changed, or a press on Offload
// found another folder than the one on screen. The project is read again there, and
// Offload stays off until its numbers are on screen; what the operator set stays.
function driveChanged(d) {
  const before = P.drive, su = P.su, open = setupOpen(), same = sameDrive(before, d);
  P.drive = d;
  if (P.screen === 'settings') renderSettings();
  if (!open) return;
  if (!same) {
    su.destMissing = '';
    // A press under way ends here (awaitProject counts as a change): it says why.
    su.refused = su.starting ? driveChangeText(before, d) : '';
    loadProject(false);
  }
  rereadList(su);
}
function rereadList(su) { askDamaged(su); readProjects(su).then((other) => { if (other && P.su === su && setupOpen()) loadProject(false); }); }
// What earlier offloads found on this card, over all listed projects: main says it with the
// card's dates. The project drive is often plugged in after the card, so it is asked once more
// when the project list is read again; of that answer only this is taken. The answer to
// the question asked last counts, whenever it comes.
// And what could not be read this time.
async function askDamaged(su) {
  const mine = ++su.damageAsked, walk = ++su.walks;
  const days = await API.cardDays(su.card.path, su.rolloverRead).catch(() => null);
  if (!days) return;
  const hurt = takeDamaged(su, days, mine), here = P.su === su && setupOpen();
  const before = P.unread[su.card.path], again = here && takeUnread(su, days, walk);
  if (again) { await againCard(su); return; }
  if (here && P.screen === 'setup' && (hurt || before !== P.unread[su.card.path])) renderSetup();
}
// ── What could not be read of a card ────────────────────────────────────────
// Kept for the card list too, until the card goes, a later reading finds nothing wrong, or
// its offload is verified (takeFinish). An offload that is not over yet is told that this is
// newer than its copy.
function keepUnread(cardPath, text) {
  if (text) P.unread[cardPath] = text; else delete P.unread[cardPath];
  for (const r of P.open) if (r.su.card.path === cardPath) r.cardNewer = true;
}
// Another walk of the whole card, for the setup that is open: main's answer to card-days or
// to the check against the project. walk: which question it answers; one asked before the
// last answer says nothing any more. Returns true when the card has to be read again: this
// walk found nothing wrong, but the dates on screen are from one that did, so some can be
// missing. Once only: of a card that answers now so, now so, the text stays.
function takeUnread(su, answer, walk) {
  if (!answer.unread || walk < su.walkTaken) return false;
  su.walkTaken = walk;
  const text = unreadText(answer);
  if (!text && su.cardRead && unreadText(su.days, su.facts)) return !su.readAgain && !su.starting;
  keepUnread(su.card.path, text);
  return false;
}
// The dates ticked by hand stay: nobody asked for this reading.
function againCard(su) {
  const ticks = su.hand.ticks;
  su.readAgain = true;
  forgetDates(su); su.hand.ticks = ticks;
  awaitProject(su);
  return readCard(su, false);
}
function takeDamaged(su, days, asked) {
  // Another card under the same name has an announcement of its own.
  if (asked < su.damageTaken || (su.days && su.days.print !== days.print)) return false;
  // The card is still the same: what was said about it stays, also when the drive that knows
  // it has gone, until it is sure that the entry has ended.
  const now = damagedBeforeOf(days), missing = su.damagePrint === days.print ? damagedMissing(su.damagedBefore, now) : [];
  su.damageTaken = asked; su.damagePrint = days.print; su.damagedBefore = now.concat(missing);
  if (su.damagedBefore.length && P.su === su) stopCountdown();
  if (missing.length) dropEnded(su, missing, asked);
  return true;
}
// The drives are looked at after the answer: one that went while main read is away then too.
// A question asked meanwhile decides for itself. With one of two choices away or silent the
// line stays in any case: then no drive is asked, or a silent one would hold the whole app.
async function dropEnded(su, missing, asked) {
  if (su.damageAsked !== asked || !damageAllRead([], [], P.drive)) return;
  const folders = damageFolders(P.prefs), there = await API.checkPaths(folders.map(p => ({ path: p }))).catch(() => null);
  if (su.damageAsked !== asked || !damageAllRead(folders, there, P.drive)) return;
  su.damagedBefore = damagedMissing(su.damagedBefore, missing);
  if (P.su === su && P.screen === 'setup' && !P.run) renderSetup();
}
// An answer that came with a project just read: its numbers are for that folder. The list
// is read again when it is not the folder the page knew.
function takeDrive(su, d) {
  const before = P.drive;
  if (sameDrive(before, d)) return;
  P.drive = d;
  su.destMissing = ''; su.refused = '';
  // For the setup on screen: the answer can be one to the setup of the card before.
  if (before && setupOpen()) rereadList(P.su);
}
API.onMainDrive(driveChanged);
// Other volumes are mounted than before: a drive that was missing at the last press, or when
// the project was read, may be back. Without a second choice nothing else says so. Only when
// its folder answers: the drive that goes is a change too, and a project read without it has
// the wrong numbers. Asked once more a moment later: a drive just mounted may not answer yet.
let mountChanges = 0;   // a project whose reading began before the last one asks for itself (loadProject)
const missingOf = (su) => [su.destMissing].concat((su.state && su.state.missing) || []).filter(Boolean);
API.onVolumesChanged(() => { mountChanges++; return drivesBack(P.su); });
async function drivesBack(su) {
  for (const last of [false, true]) {
    if (!su || P.su !== su || !setupOpen()) return;
    const gone = missingOf(su), there = gone.length ? await API.checkPaths(gone.map(p => ({ path: p }))).catch(() => null) : null;
    if (P.su !== su || !setupOpen()) return;
    const back = missingOf(su).filter(p => { const i = gone.indexOf(p); return i >= 0 && there && there[i] && there[i].ok; });
    if (back.length) readWithDrives(su, back);
    // Nothing was missing, but the list is from before a drive came (the card was still read,
    // or Settings were open), or the drive had not answered when it was read. Not before the
    // setup is read: a card's own mount event would have its project read twice.
    else if (su.loaded && (listMounts !== mountChanges || (last && !P.projects.length))) rereadList(su);
    if (!last) await new Promise(r => setTimeout(r, 2000));
  }
}
// The project once more, with the drives that are back. A press under way ends here
// (awaitProject counts as a change): it says why. That stays when the mount event of the
// same drive comes while the project is read. What is over is that a folder was not there.
const NOT_MADE = 'The project folder could not be made';
function readWithDrives(su, back) {
  if (back.includes(su.destMissing)) su.destMissing = '';
  if (su.starting) su.refused = DRIVES_CHANGED;
  else if (!su.reading || su.refused.startsWith(NOT_MADE)) su.refused = '';
  loadProject(false);
  rereadList(su);
}
// Main's answer now, where no project is read with it (the start, a folder changed in
// Settings). Not asked without a second choice: then the last answer no longer counts.
async function askDrive() {
  if (!P.prefs) return;
  if (!P.prefs.projectsRoot2) { P.drive = null; return; }
  try { P.drive = await API.mainDrive(); } catch (_) {}
  if (P.screen === 'settings') renderSettings();
}

// Reads the card's dates (and, the first time, its facts) with the rollover
// hour of the settings now, and keeps that hour in su.rolloverRead: the
// payloads and the card check use it, so the engine cuts the days as the
// panel showed them. Then the project is read. Returns false when the answer
// was dropped: another setup or a run began, or the hour changed again.
async function readCard(su, first) {
  const hour = P.prefs.rolloverHour;
  su.rolloverRead = hour;
  const asked = ++su.damageAsked, walk = ++su.walks;
  // Facts of a card that could not be read are asked for again: this reading may go better.
  if (P.unread[su.card.path]) su.facts = null;
  const [facts, days] = await Promise.all([
    // The facts once: the first reading, or when an earlier one was dropped before they came.
    first || !su.facts ? API.cardFacts(su.card.path).catch(() => null) : Promise.resolve(su.facts),
    API.cardDays(su.card.path, hour).catch(() => null),
  ]);
  // Only another card's setup drops this read: a name typed or a project
  // picked while the card was read must not lose its dates (that left the
  // Date field empty, bp 2026-12-07).
  if (P.su !== su || su.rolloverRead !== hour || (P.run && P.run.setup === su)) return false;
  su.facts = facts; su.days = days; su.allDays = (days && days.days) || []; su.cardRead = true;
  // Whatever was asked since: these are the dates on screen.
  su.walkTaken = Math.max(su.walkTaken, walk);
  keepUnread(su.card.path, unreadText(days, facts));
  if (days) takeDamaged(su, days, asked);
  // A new project's date is suggested from the card's latest recording date,
  // unless one was picked meanwhile.
  if (!su.dateTouched && days && days.latestDay) su.newDate = days.latestDay;
  if (su.projectMode === 'new') su.projectName = newProjectName(su.newDate, su.newClient, su.newTitle);
  // Not a project picked: what was set by hand while the card was read stays.
  await loadProject(false);
  return P.su === su && su.rolloverRead === hour;
}
// Back from Settings with another rollover hour: the dates on screen were made
// with the old one, so they go (Offload stays off) and the card is read again.
function rereadCard(su) {
  forgetDates(su);
  awaitProject(su);
  return readCard(su, false);
}

// The project on screen is not the one chosen any more (picked, named, its drives
// changed): Offload stays off until its answer is drawn, and an answer still on its
// way for the one before is dropped. anew: this begins a reading; else it goes on with
// the one under way, if there is one (a typed name is read a moment after its key).
function awaitProject(su, anew) {
  stopCountdown();
  su.seq++; su.rev++;
  if (anew || !su.reading) beginReading(su);
  // The room question was about the offload as it was.
  show('su-space', false);
  renderSetup();
}
// Offload is off from now on. That is said, and seen on the button, only when the reading
// takes longer than READ_QUIET: at every key of a name the panel would jump.
const READ_QUIET = 400;
let readTimer = null;
function beginReading(su) {
  su.reading = true;
  clearTimeout(readTimer);
  if (!su.slow) readTimer = setTimeout(() => { if (su.reading) { su.slow = true; if (P.su === su) renderStartButton(); } }, READ_QUIET);
}
// (Re)reads the chosen project and works the setup out again. `fresh`: a project was
// picked, so its proposal's numbers and dates are taken; otherwise what the operator
// set by hand is kept.
async function loadProject(fresh) {
  const su = P.su; if (!su) return;
  // Kept on the setup until an answer is taken: a second read that overtakes this one
  // (the card read meanwhile, Settings and Back) is still about a project just picked.
  if (fresh) su.fresh = true;
  awaitProject(su, fresh);
  const seq = su.seq, mounts = mountChanges;
  let state = null, check = null, walk = 0, drive, missing = [];
  // A project without a name yet still shows where it would go.
  if (!su.projectName && P.prefs.projectsRoot2) { try { drive = await API.mainDrive(); } catch (_) {} }
  if (drive) takeDrive(su, drive);
  // And whether a drive is away: its projects are not in the menu then.
  if (!su.projectName && !P.prefs.projectsRoot2) { const none = await API.projectState('').catch(() => null); missing = (none && none.missing) || []; }
  if (su.projectName) {
    try { state = await API.projectState(su.projectName); } catch (_) { state = null; }
    if (state && P.prefs.projectsRoot2) takeDrive(su, state.drive || null);
    // Not for a setup that is out of date already: a newer reading asks by itself.
    if (state && state.exists && P.su === su && seq === su.seq) {
      walk = ++su.walks;
      try { check = await API.projectCardCheck(su.projectName, su.card.path, su.rolloverRead); } catch (_) { check = null; }
    }
  }
  // A run works on what it was started with; its setup is not changed under it.
  if (P.su !== su || seq !== su.seq || (P.run && P.run.setup === su)) return;
  const again = !!check && takeUnread(su, check, walk);
  su.projectExists = !!(state && state.exists);
  // A press was refused for a folder that was not there, and now none is missing.
  if (state && !(state.missing || []).length && ((su.state && su.state.missing) || []).length && su.refused.startsWith(NOT_MADE)) su.refused = '';
  su.state = state || { days: {}, byLetter: {}, cameras: {}, missing };
  su.check = check;
  su.today = today();
  if (su.fresh) dropNumbers(su);
  su.fresh = false;
  workOut(su);
  if (again) { await againCard(su); return; }
  // The card is still read: another answer follows, with its dates.
  su.loaded = su.cardRead; su.reading = !su.cardRead;
  if (!su.reading) su.slow = false;
  renderSetup();
  checkCollision();
  if (mounts !== mountChanges || (su.loaded && listMounts !== mountChanges)) drivesBack(su);
}

let collisionTimer = null;
function checkCollision() {
  clearTimeout(collisionTimer);
  collisionTimer = setTimeout(async () => {
    // A project that is read asks for itself when its answer is there.
    const su = P.su; if (!su || !su.state || su.reading) return;
    const rev = su.rev;
    const roots = [su.state.path, su.state.backupPath].filter(Boolean);
    let hit = null;
    if (roots.length && su.projectExists) {
      try { hit = await API.checkRollCollision(roots, su.media === 'sound' ? 'S' : su.letter, rollsOf(su).map(r => r.rollNo), templateFor(su, P.prefs)); } catch (_) { hit = null; }
    }
    // An answer about the setup as it was: the change since asks for its own.
    if (P.su !== su || su.rev !== rev) return;
    su.collision = hit;
    renderStartButton();
  }, 150);
}

// The room question was about what was ticked before.
function edited() { P.su.rev++; P.su.refused = ''; stopCountdown(); show('su-space', false); renderSetup(); checkCollision(); }

// The rows of the project menu, and what a pick does.
function projectMenu(su) {
  const items = [{ label: 'New project', value: '', selected: su.projectMode === 'new' }]
    .concat(P.projects.map(p => ({ label: p.name, value: p.name, selected: su.projectMode === 'existing' && su.projectName === p.name })));
  return [items, (v) => {
    stopCountdown();
    su.projectTouched = true; su.refused = '';
    if (!v) { su.projectMode = 'new'; su.projectName = newProjectName(su.newDate, su.newClient, su.newTitle); }
    else { su.projectMode = 'existing'; su.projectName = v; }
    loadProject(true);
  }];
}
bind('#su-project-btn', 'click', (e) => {
  e.stopPropagation();
  if (openDD === $('su-project-list')) { closeDropdown(); return; }
  openDropdown($('su-project-list'), ...projectMenu(P.su));
});
let nameTimer = null;
// The three parts of a new project's name. The folder name follows each key.
function onNewPart() {
  const su = P.su; stopCountdown();
  // Typed in capitals as they go in (the folder name uses capitals).
  for (const id of ['su-new-client', 'su-new-title']) { const e = $(id), at = e.selectionStart; const up = e.value.toUpperCase(); if (up !== e.value) { e.value = up; e.setSelectionRange(at, at); } }
  su.newClient = $('su-new-client').value;
  su.newTitle = $('su-new-title').value;
  newNameChanged();
}
function newNameChanged() {
  const su = P.su;
  su.projectTouched = true; su.refused = '';
  su.projectName = newProjectName(su.newDate, su.newClient, su.newTitle);
  awaitProject(su, true);
  clearTimeout(nameTimer);
  nameTimer = setTimeout(() => loadProject(false), 300);
}
for (const id of ['#su-new-client', '#su-new-title']) bind(id, 'input', onNewPart);

// The project date: a calendar in the panel, beside the dates suggested from
// the card. It always holds a date: there is nothing to clear (the native date
// field could be emptied by its Clear button or Backspace, bp 2026-12-07).
function calFocus(day, focus) {
  const su = P.su;
  su.calFocus = day;
  if (monthOf(day) !== su.calMonth) su.calMonth = monthOf(day);
  renderCalendar();
  if (focus) { const b = $('su-cal-grid').querySelector('[data-day="' + day + '"]'); if (b) b.focus(); }
}
function pickNewDate(day) {
  const su = P.su; if (!su || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  stopCountdown();
  su.newDate = day; su.dateTouched = true;
  closeDropdown();
  newNameChanged();
}
bind('#su-new-date', 'click', (e) => {
  e.stopPropagation();
  const su = P.su; if (!su) return;
  if (openDD === $('su-cal')) { closeDropdown(); return; }
  closeDropdown();
  su.calFocus = su.newDate; su.calMonth = monthOf(su.newDate);
  renderCalendar();
  openPopup($('su-cal'), $('su-new-date'));
  const sel = $('su-cal-grid').querySelector('[data-day="' + su.newDate + '"]'); if (sel) sel.focus();
});
bind('#su-new-date', 'keydown', (e) => {
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && openDD !== $('su-cal')) { e.preventDefault(); $('su-new-date').click(); }
});
bind('#su-cal-prev', 'click', (e) => { e.stopPropagation(); const su = P.su; su.calMonth = addMonths(su.calMonth, -1); su.calFocus = sameDayIn(su.calFocus || su.newDate, su.calMonth); renderCalendar(); });
bind('#su-cal-next', 'click', (e) => { e.stopPropagation(); const su = P.su; su.calMonth = addMonths(su.calMonth, 1); su.calFocus = sameDayIn(su.calFocus || su.newDate, su.calMonth); renderCalendar(); });
bind('#su-cal-grid', 'click', (e) => { const b = e.target.closest('button[data-day]'); if (b) { e.stopPropagation(); pickNewDate(b.dataset.day); } });
bind('#su-cal-sugg', 'click', (e) => { const b = e.target.closest('button[data-day]'); if (b) { e.stopPropagation(); pickNewDate(b.dataset.day); } });
// Tab out of the calendar closes it (what is under it would get the focus unseen).
bind('#su-cal', 'focusout', (e) => {
  const t = e.relatedTarget;
  if (openDD === $('su-cal') && t && !$('su-cal').contains(t) && t !== $('su-new-date')) closeDropdown();
});
bind('#su-cal-grid', 'keydown', (e) => {
  const b = e.target.closest('button[data-day]'); if (!b) return;
  const to = calendarKey(b.dataset.day, e.key);
  if (to) { e.preventDefault(); calFocus(to, true); }
});
// A date row: a click on the box or its text, with Shift, Option, Control or
// Command for several dates at once (logic.js dayClick). The page decides the
// new state itself, so the box never toggles on its own first. On a Mac,
// Control-click arrives as a context-menu click, handled the same way.
function onDayClick(e) {
  const row = e.target.closest && e.target.closest('.day');
  if (!row) return;
  const cb = row.querySelector('input[data-day]');
  if (!cb || cb.disabled) return;
  e.preventDefault();
  const su = P.su;
  const r = dayClick(su.allDays.map(d => d.day), su.ticked, cb.dataset.day,
    { shift: e.shiftKey, alt: e.altKey, invert: e.ctrlKey || e.metaKey || e.type === 'contextmenu' }, su.dayAnchor);
  su.dayAnchor = r.anchor;
  setTicked(r.ticked);
}
bind('#su-days', 'click', onDayClick);
bind('#su-days', 'contextmenu', onDayClick);
function setTicked(list) { setTicks(P.su, list); edited(); }
bind('#su-only-new', 'change', function () { setOnlyNew(P.su, this.checked); edited(); });
// The rows of the Shooting Date menu. Any date of the card, or today: a card shot
// before midnight and offloaded the next morning is filed under the day it was shot.
function dateMenu(su) {
  const opts = [...new Set(su.allDays.map(d => d.day).concat([today()]))].sort();
  return opts.map(d => ({ label: window.OffloadShared.displayDay(d), value: d, selected: d === su.fileUnder, sub: d === today() ? 'today' : '' }));
}
bind('#su-date-btn', 'click', (e) => {
  e.stopPropagation();
  const su = P.su; if (numbersWait(su)) return;
  if (openDD === $('su-date-list')) { closeDropdown(); return; }
  openDropdown($('su-date-list'), dateMenu(su), (v) => { setDate(su, v); edited(); });
});
bind('.step', 'click', function () {
  const d = Number(this.dataset.d), what = this.dataset.step;
  if (what === 'rollover') { P.prefs.rolloverHour = Math.max(0, Math.min(11, P.prefs.rolloverHour + d)); savePrefs({ rolloverHour: P.prefs.rolloverHour }); renderSettings(); return; }
  const su = P.su; if (!su || numbersWait(su)) return;
  if (what === 'day') setDay(su, su.fileUnder, su.dayNo + d);
  if (what === 'letter') stepLetter(su, d);
  if (what === 'roll') setRoll(su, su.rollNo + d);
  edited();
});
// A split's rows: the Shooting Day of one date (screens.js renderRollRows).
bind('#su-roll-list', 'click', (e) => {
  const b = e.target.closest && e.target.closest('button.step[data-day]');
  const su = P.su; if (!b || !su || numbersWait(su)) return;
  const row = rollsOf(su).find(r => r.day === b.dataset.day); if (!row) return;
  setDay(su, row.day, row.dayNo + Number(b.dataset.d));
  edited();
});
bind('.seg-btn', 'click', function () {
  const su = P.su; if (!su || !this.dataset.media || su.media === this.dataset.media) return;
  setKind(su, this.dataset.media);
  edited();
});
bind('#su-eject', 'click', async () => {
  const su = P.su; if (!su) return;
  const r = await API.ejectVolume(su.card.path).catch(() => null);
  // The answer can take seconds. By now another card's setup can be on screen, or an offload.
  if (P.su !== su || P.screen !== 'setup' || P.run) return;
  if (r && r.ok) { stopCountdown(); P.su = null; showScreen('idle'); }
  else setText('su-reason', 'The card could not be ejected' + (r && r.error ? ': ' + r.error : '.'));
});
bind('#su-close', 'click', () => {
  if (P.su && P.su.countdown > 0) { stopCountdown(); renderStartButton(); return; }
  P.su = null; showScreen('idle');
});
// Any press on the setup means that somebody is there: no countdown begins after it. One on
// a control that is off comes as a pointerdown only.
for (const t of ['pointerdown', 'click', 'input']) $('scr-setup').addEventListener(t, () => { if (P.su) P.su.touched = true; }, true);
bind('#su-go', 'click', () => startOffload(false));
bind('#su-space-cancel', 'click', () => { show('su-space', false); });
bind('#su-space-go', 'click', () => { show('su-space', false); startOffload(true); });

// ── Auto-start (opt-in): a 10 second countdown, cancelled by any edit ───────
function maybeAutoStart() {
  const su = P.su;
  // Not behind Settings: nobody would see the countdown.
  if (!su || P.screen !== 'setup' || !autoStartOk(su, usedPrefs(), { days: su.days, check: su.check, collision: su.collision, today: today(), busy: P.busy })) return;
  su.countdown = 10;
  renderStartButton();
  su.countdownTimer = setInterval(() => {
    if (P.su !== su) { clearInterval(su.countdownTimer); return; }
    su.countdown--;
    renderStartButton();
    if (su.countdown <= 0) { stopCountdown(); startOffload(false, true); }
  }, 1000);
}
function stopCountdown() {
  const su = P.su; if (!su || !su.countdownTimer) return;
  clearInterval(su.countdownTimer); su.countdownTimer = null; su.countdown = 0;
}

// ── Start ───────────────────────────────────────────────────────────────────
// One start at a time: a second press while the first one asks would start the same roll twice.
// auto: the countdown started it, nobody pressed.
async function startOffload(spaceConfirmed, auto) {
  const su = P.su; if (!su || su.starting) return;
  su.starting = true;
  try { await tryStart(su, spaceConfirmed, !!auto); }
  finally { su.starting = false; if (P.su === su && P.screen === 'setup' && !P.run) renderStartButton(); }
}
async function tryStart(su, spaceConfirmed, autoStarted) {
  stopCountdown();
  // The room question was the press before's.
  show('su-space', false);
  const go = $('su-go');
  // Kept on the setup, not only on screen: the project read again or a late answer draws
  // the button once more, and the reason must still be there.
  const fail = (t) => { su.refused = t; renderStartButton(); };
  su.refused = ''; renderStartButton(); go.disabled = true;
  // The settings with the folder on screen; every roll's request is built from them.
  const prefs = usedPrefs();
  if (startReasons(su, prefs, { busy: P.busy, collision: su.collision }).length) { renderStartButton(); return; }
  // After each wait: the card pulled meanwhile took its setup, or something was changed
  // on screen (another project, a tick, a number). What was asked is then not what the
  // screen shows, so nothing starts; the button is as the change left it.
  const rev = su.rev, changed = () => P.su !== su || su.rev !== rev;
  // The project folders, on both drives: the engine refuses a destination that
  // does not exist, and it must never create one by itself.
  // With a second choice for the main drive it decides once more, and makes nothing when
  // its answer is not the folder on screen.
  const ens = await API.projectEnsure(su.projectName, su.card.path, ...(P.prefs.projectsRoot2 ? [prefs.projectsRoot] : [])).catch(e => ({ ok: false, error: String(e) }));
  // Taken whatever was changed on screen meanwhile: main will not say it a second time.
  if (ens && !ens.ok && ens.drive) { driveChanged(ens.drive); return; }
  if (changed()) return;
  // A folder that is on a card: said as main says it, with the setting to change.
  if (ens && ens.onCard) return fail(ens.error);
  if (!ens || !ens.ok) {
    // A folder that has gone since the project was read is missing from now on: when it is
    // back, the project is read again (drivesBack).
    if (su.state && ens && (ens.missing || []).length) su.state.missing = ens.missing;
    return fail(NOT_MADE + (ens && ens.error ? ': ' + ens.error : '.'));
  }
  // Every folder is there now. Numbers read while one was not are not copied under.
  if (su.state && (su.state.missing || []).length) return readWithDrives(su, []);
  const roots = ens.paths || [];
  // Card and destinations still there.
  const checks = await API.checkPaths([{ path: su.card.path, isMount: true }].concat(roots.map(p => ({ path: p })))).catch(() => null);
  if (changed()) return;
  if (!checks || !checks[0] || !checks[0].ok) { su.cardGone = true; renderStartButton(); go.disabled = true; return; }
  const deadRoot = checks.slice(1).findIndex(c => !c || !c.ok);
  if (deadRoot >= 0) { su.destMissing = roots[deadRoot]; renderStartButton(); return; }
  // The roll folders must not exist yet, on either drive.
  const hit = await API.checkRollCollision(roots, su.media === 'sound' ? 'S' : su.letter, rollsOf(su).map(r => r.rollNo), templateFor(su, P.prefs)).catch(() => null);
  if (changed()) return;
  if (hit) { su.collision = hit; renderStartButton(); return; }
  // Room on every destination, unless the operator said start anyway.
  const skipKeys = su.onlyNew && su.check && su.check.skipKeysByDay ? effective(su).ticked.flatMap(d => su.check.skipKeysByDay[d] || []) : [];
  // Only what is ticked is copied: the room needed is the selection's size,
  // every roll of a split counted.
  const need = selectionBytes(su);
  if (!spaceConfirmed && need > 0) {
    const short = [];
    for (const r of roots) { const f = await API.diskFree(r).catch(() => null); if (f && f.free < need) short.push(r + ': ' + fmtBytes(f.free) + ' free'); }
    if (changed()) return;
    if (short.length) {
      const what = wholeCard(su) ? 'The card holds ' + fmtBytes(need) + '.' : 'The ticked dates hold ' + fmtBytes(need) + '.';
      setText('su-space-text', what + ' Not enough room on ' + short.join(', ') + '. Files that do not fit will fail, so do not format the card.');
      show('su-space', true); go.disabled = false; return;
    }
  }
  if (changed()) return;
  const cam = cameraLabel(su.card.camera);
  if (cam && su.media === 'camera') API.projectRememberCamera(su.projectName, cam, su.letter).catch(() => {});
  savePrefs({ lastProject: su.projectName });
  // One roll, or one per recording date of a sound card (PLAN section 11).
  const rolls = rollPayloads(su, prefs, { appVersion: P.appVersion, autoStarted, skipKeys,
    skipKeysByDay: su.check && su.check.skipKeysByDay });
  const lv = LEVEL_ENGINE[levelOf(P.prefs)];
  // su: a copy, made now; setup: the one on screen, which can change after the run.
  // drive: main's answer the offload starts with, for its result.
  P.run = { su: Object.assign({}, su), setup: su, drive: prefs.drive || null, autoStarted, rolls, i: 0, outcome: {}, finishes: {}, runId: rolls.length > 1 ? 'r' + Date.now().toString(36) : '',
    started: Date.now(), rollStarted: Date.now(), stopRequested: false, ended: '', state: {},
    plan: { destinations: rolls[0].payload.destinations.length, verifies: lv.verifies, reread: lv.proDoubleRead } };
  showScreen('running');
  await runFrom(P.run, 0, null, false, null);
}

// The rolls from `from` on, one engine run each; a resume's first roll goes
// back into its folder (firstPayload). Then the done screen. resume: this is
// a Resume (the card is compared with the one the offload began with before
// its first roll too); prior: the done screen it came from.
// Main is told the card of every open offload, one entry each, whenever one begins or is
// over, its reports included: the reports of one roll can still be written while another
// card's offload starts and ends. The panel stays open and on top as long as there is one
// (between two rolls main is not busy, and a click elsewhere would hide it for good), and
// main holds the quit guard and the power block by the same list.
function tellOpen() { API.popoverRun(P.open.map(r => r.su.card.path)); }
async function runFrom(run, from, firstPayload, resume, prior) {
  run.cardNewer = false;   // whether its card went, or was read again, since the copy began (keepUnread)
  P.open.push(run); tellOpen();
  // Whatever goes wrong in the panel, the running screen is never the end of it.
  try { await runRollsFrom(run, from, firstPayload, resume, prior); }
  catch (e) { showBroken(run, e); }
  finally { P.open.splice(P.open.indexOf(run), 1); tellOpen(); }
}
// A fault while the rolls ran or their result was drawn: what the engine did is said.
function showBroken(run, e) {
  console.error(e);
  // Its result was closed, or another card is on screen meanwhile: that stays.
  if (P.run !== run && !ownResult(run)) return;
  P.run = null;
  P.done = { told: ownResult(run) && P.done.told, broke: true, results: run.outcome[0] || [], summary: plainResult(run.rolls, run.outcome, String((e && e.message) || e)), finish: {}, cardPath: run.su.card.path, run, resume: null };
  tellResult();
  show('rn-stop', false);
  showScreen('done');
  renderDone();
}
// Whether the result held now is this run's (another card can have come since).
function ownResult(run) { return !!P.done && P.done.run === run; }
// Main's mark beside the icon follows the result on hand, and the panel opens for a new bad
// one (logic.js badResult). Called wherever P.done changes; only what differs from the last
// word is sent. told: this result was called bad once, so it is not new again: one that comes
// back because its Resume did not run takes it along.
let toldBad = false;
function tellResult() {
  const dn = P.done, bad = badResult(dn), isNew = bad && !dn.told;
  if (isNew) dn.told = true;
  if (bad === toldBad && !isNew) return;
  toldBad = bad;
  API.popoverResult(bad, isNew);
}
async function runRollsFrom(run, from, firstPayload, resume, prior) {
  run.i = from; run.stopRequested = false; run.halt = null; run.prior = prior;
  // A Resume may begin with a roll that never started.
  run.ended = resume && !firstPayload.sources[0].resume ? 'waiting' : '';
  run.reporting = false; run.checking = false;
  renderRunning(null);
  const res = await runRolls(run.rolls, from, {
    start: (i, payload) => {
      run.i = i; run.state = {}; run.skipped = -1; run.ended = ''; run.reporting = false; run.checking = false; run.rollStarted = Date.now();
      // A stop question left open belongs to the roll that starts now.
      setText('rn-stop-text', stopText(run.rolls, i));
      if (P.run === run) renderRunning(null);
      return API.startCopy(i === from && firstPayload ? firstPayload : payload);
    },
    finish: async (i, results) => {
      try { await finishRoll(run, i, results); }
      catch (e) {
        // The engine's word stays; without main's the roll is not called verified.
        console.error(e);
        run.outcome[i] = run.outcome[i] || results;
        run.finishes[i] = run.finishes[i] || { verified: false, errors: [] };
        if (run.rolls.length < 2 && ownResult(run)) takeFinish(P.done, run.finishes[i]);
        throw e;
      }
    },
    stopped: () => run.stopRequested,
    // The card comparison is its own phase on screen (it walks the whole card).
    sameCard: async () => {
      run.checking = true; if (P.run === run && P.screen === 'running') renderRunning(null);
      try { return cardVerdict(run.su.days, await API.cardDays(run.su.card.path, run.su.rolloverRead).catch(() => null)); }
      finally { run.checking = false; }
    },
  }, { resume: !!resume, stoppedRoll: firstPayload && firstPayload.sources[0].resume ? from : -1 });
  run.next = res.next; run.halt = res.halt;
  if (run.rolls.length > 1) { await finishRun(run, res); return; }
  // One roll: its result is on screen already. The card was not the one, or a
  // refused Resume: say so under it. Nothing ran (the card was not the one, or
  // Stop was pressed while it was compared): the result as it was, or the
  // setup again when there was no result before.
  if (!res.halt && res.done.length) return;
  if (P.run === run) {
    // Its finish step failed before there was a result (showBroken makes one).
    if (res.halt && res.halt.kind === 'finish') throw new Error(res.halt.why);
    P.run = null; show('rn-stop', false);
    if (prior) { P.done = prior; showScreen('done'); }
    else { showScreen(P.su ? 'setup' : 'idle'); if (P.su) loadProject(false); }
  }
  if (ownResult(run)) { P.done.halt = res.halt ? res.halt.text : ''; if (res.halt && res.halt.kind === 'finish') P.done.broke = true; tellResult(); if (P.screen === 'done') renderDone(); }
}

// ── Running ─────────────────────────────────────────────────────────────────
API.onCopyProgress((d) => { if (P.run && P.screen === 'running') renderRunning(d); });
// Skip counts only for a press that began when the button took one (screens.js, SKIP_QUIET):
// a mouse button, Return or Space can be held down while Cancel becomes Skip, and a held
// Return clicks again and again. A press is over a moment after its release, since the click
// comes with the release.
let pressTooSoon = false;
const skipOpen = () => !!P.run && !!P.run.checksDamage && !!P.run.skipOpen;
const isPressKey = (e) => e.key === 'Enter' || e.key === ' ';
bind('#rn-cancel', 'pointerdown', () => { pressTooSoon = !skipOpen(); });
bind('#rn-cancel', 'keydown', (e) => { if (isPressKey(e) && !e.repeat) pressTooSoon = !skipOpen(); });
const pressOver = () => setTimeout(() => { pressTooSoon = false; }, 0);
document.addEventListener('pointerup', pressOver);
document.addEventListener('pointercancel', pressOver);
document.addEventListener('keyup', (e) => { if (isPressKey(e)) pressOver(); });
bind('#rn-cancel', 'click', () => {
  // Only the damage check is left: it ends for this roll, and nothing is asked, because the
  // copy is complete. The next roll is checked again.
  if (P.run && P.run.checksDamage) {
    const run = P.run, i = run.i;
    if (run.skipped === i || pressTooSoon || !run.skipOpen) return;
    run.skipped = i; drawCancel(run);
    API.skipDamageCheck().catch(() => { if (run.skipped === i) run.skipped = -1; if (P.run === run) drawCancel(run); });
    return;
  }
  if (P.run) setText('rn-stop-text', stopText(P.run.rolls, P.run.i, P.run.ended, P.run.stopRequested));
  // Stopped already: the question only says what happens, there is nothing to keep or stop.
  const over = !!P.run && P.run.stopRequested;
  setText('rn-stop-no', over ? 'Close' : 'Keep copying'); show('rn-stop-yes', !over);
  show('rn-stop', true); $('rn-stop-no').focus();
});
bind('#rn-stop-no', 'click', () => show('rn-stop', false));
// The engine stops the roll copying now; the rolls after it are not started
// (between two rolls the engine has nothing to stop, so the flag is what counts).
bind('#rn-stop-yes', 'click', () => { show('rn-stop', false); if (P.run) P.run.stopRequested = true; API.cancelCopy(); setText('rn-phase', 'Stopping'); });

// ── Done ────────────────────────────────────────────────────────────────────
// After each roll. One roll: the done screen at once, then its reports, the
// history, the notification and the eject, done by main, as before. A roll
// of several: its reports and history line while the next one waits; the
// notification and the eject come once, after the last (finishRun).
async function finishRoll(run, i, results) {
  const su = run.su;
  const fresh = Array.isArray(results) ? results : [];
  // A Resume refused keeps the stopped roll's own results (logic.js rollOutcome).
  const R = rollOutcome(run.outcome[i], fresh);
  run.outcome[i] = R;
  const multi = run.rolls.length > 1;
  const r = run.rolls[i];
  // Whether the reports of this roll are written now (a refused roll has none).
  const reports = R === fresh && fresh.length > 0 && !fresh.every(x => x && x.refused);
  // The level this roll was started with, not the setting as it is now.
  const pf = startedWith(r.payload, P.prefs);
  const summary = Object.assign(summarize(R, su, pf), { roll: r.roll });
  // Its card was copied once more: put back for a Resume, it waits for no setup.
  if (reports) P.waiting = P.waiting.filter(p => p !== su.card.path);
  if (!multi) {
    const resume = R.some(x => x && x.canceled) ? resumePlan(run.rolls, run.outcome, i) : null;
    P.run = null;
    // finish: null until main has answered; empty when main is not asked (nothing
    // was written). A refused Resume keeps the roll's own (its Report button).
    // How the roll was stopped stays as it was when its Resume is refused.
    const was = R !== fresh ? run.prior : null;
    P.done = { byHand: was ? was.byHand : run.stopRequested, told: !!was && was.told, broke: !!was && !!was.broke, results: R, summary, finish: reports ? null : R !== fresh ? (run.finishes[i] || null) : {}, cardPath: su.card.path, run, resume, asked: reports || R !== fresh };
    tellResult();
    show('rn-stop', false);
    showScreen('done');
    renderDone();
  } else {
    run.ended = rollEnding(R);
    run.reporting = reports;
    // The roll has returned: an open stop question says how it ended.
    setText('rn-stop-text', stopText(run.rolls, i, run.ended, run.stopRequested));
    if (P.run === run && P.screen === 'running') renderRunning(null);
  }
  const mine = P.done;
  if (!reports) return;
  const off = r.payload.options.offload;
  let fin;
  try {
    fin = await API.offloadFinish({
      results: R, summary: { kind: summary.kind, title: summary.title, lead: summary.lead },
      project: su.projectName, roll: r.roll, media: su.media, dayNo: r.dayNo, shootDate: r.day,
      camera: cameraLabel(su.card.camera), operator: off.operator, role: off.role,
      verifyLevel: levelOf(pf), verifyLabel: levelLabel(pf),
      partialDays: multi ? [r.day] : (effective(su).ticked.length < su.allDays.length ? effective(su).ticked : null),
      split: off.split || null, runId: run.runId || '',
      // Nothing of this offload is copied any more: Quit may say so.
      last: i === run.rolls.length - 1 || summary.kind === 'cancelled',
      autoStarted: run.autoStarted, startedAt: multi ? run.rollStarted : run.started, endedAt: Date.now(),
      source: cardOf(su),
      eject: !multi && asksEject(summary),
    });
  } catch (e) { fin = { verified: false, errors: ['The report of ' + r.roll + ' could not be written: ' + String((e && e.message) || e)] }; }
  run.finishes[i] = fin || {};
  if (multi) { run.reporting = false; if (P.run === run && P.screen === 'running') renderRunning(null); }
  // What main decided about the verification overrules the panel's word.
  if (!multi) takeFinish(mine, fin);
}
// With damaged files or without a checksum file too: main then keeps the card in, and says why.
function asksEject(summary) { return !!P.prefs.ejectAfterVerified && ['verified', 'nolist', 'damaged'].includes(summary.kind); }
// The card for main's finish steps: its print too, so that only this card is ejected.
function cardOf(su) { return { path: su.card.path, name: su.card.label || su.card.name, print: (su.days && su.days.print) || '' }; }
// Main has answered for this result: the answer goes into what it holds already.
function takeFinish(dn, fin) {
  if (dn.multi) dn.runFinish = mergeFinish(dn.runFinish, fin);
  else { dn.finish = mergeFinish(dn.finish, fin); dn.summary = withMainVerdict(dn.summary, fin); }
  // Verified as a whole: the engine's own scan has read every folder of this card.
  if (fin && fin.verified === true && !dn.run.cardNewer) { delete P.unread[dn.cardPath]; if (P.screen === 'idle') renderIdle(); }
  if (P.done === dn) { tellResult(); renderDone(); }
}
// After the last roll of several (or a stop): the done screen with every roll,
// then the one notification and the eject.
async function finishRun(run, res) {
  const su = run.su;
  const summary = summarizeRun(run.rolls, run.outcome, su, P.prefs, res.halt, run.finishes);
  // Said once, after a pass in which a roll really ran. runFinish: null until main
  // has answered; empty when it is not asked.
  const ran = res.done.some(d => (d.results || []).some(x => x && !x.refused));
  // Nothing of a Resume ran: the result is the one before, and how it was stopped too. An end
  // that is not a Stop (halt) counts as that, Stop pressed or not.
  const was = ran ? null : run.prior;
  const result = { byHand: was ? was.byHand : run.stopRequested && !res.halt, told: !!was && was.told, broke: !!(res.halt && res.halt.kind === 'finish') || !!(was && was.broke), multi: true, run, summary, finishes: run.finishes, runFinish: ran ? null : {}, cardPath: su.card.path,
    resume: run.next >= 0 ? resumePlan(run.rolls, run.outcome, run.next) : null };
  if (P.run === run) P.run = null;
  P.done = result;
  tellResult();
  show('rn-stop', false);
  showScreen('done');
  renderDone();
  if (!ran) return;
  const done = P.done;
  let fin = null;
  try {
    fin = await API.offloadFinishRun({
      runId: run.runId, project: su.projectName, source: cardOf(su),
      rolls: run.rolls.map(x => ({ roll: x.roll, dayNo: x.dayNo, shootDate: x.day })), leftOnCard: leftOnCard(su),
      eject: asksEject(summary),
    });
  } catch (_) { fin = null; }
  takeFinish(done, fin);
}
// The first roll folder written, in the Finder.
function firstRollPath(dn) {
  const all = dn.multi ? Object.keys(dn.run.outcome).sort((a, b) => a - b).flatMap(k => dn.run.outcome[k] || []) : (dn.results || []);
  const r = all.find(x => x && !x.refused && x.destPath);
  return r ? r.destPath : '';
}
bind('#dn-finder', 'click', () => { const p = P.done && firstRollPath(P.done); if (p) API.revealPath(p); });
bind('#dn-report', 'click', () => { const f = P.done && P.done.finish; if (f && f.reports) API.openReport(f.reports.rollPdf || f.reports.rollHtml); });
// A roll's own report, from the list of an offload of several.
bind('#dn-rolls', 'click', (e) => {
  const b = e.target.closest && e.target.closest('button[data-i]');
  const f = b && P.done && P.done.finishes && P.done.finishes[b.dataset.i];
  if (f && f.reports) API.openReport(f.reports.rollPdf || f.reports.rollHtml);
});
// Resume: the stopped roll goes back into its folder, then the rolls not
// started. Only with the card still there and nothing else running, and when main says
// that its folders are not on a card: a drive that went may have left its place to one.
// Settings opened while main looks: nothing starts behind them.
bind('#dn-resume', 'click', async () => {
  const dn = P.done, ready = () => P.done === dn && P.screen === 'done' && !P.run && !resumeButton(dn, P.cards.some(c => c.path === dn.cardPath), P.busy).disabled;
  if (!dn || !holdsResume(dn) || !ready()) return;
  dn.checking = true; dn.refusal = ''; dn.halt = ''; renderDone();
  const why = await API.resumeRefusal(dn.resume.payload.destinations.map(d => d.path), dn.cardPath).catch(() => 'The drives could not be checked, so nothing was started.');
  dn.checking = false; dn.refusal = why || '';
  if (!ready()) { if (P.done === dn) renderDone(); return; }
  if (why) { renderDone(); return; }
  const run = dn.run;
  P.done = null; P.run = run;
  tellResult();   // the mark goes: the Resume has a result of its own
  showScreen('running');
  await runFrom(run, dn.resume.from, dn.resume.payload, true, dn);
});
// Main compares the card once more before it ejects: another one may be in by now.
bind('#dn-eject', 'click', async () => {
  const dn = P.done; if (!dn || ejectButton(dn, P.cards.some(c => c.path === dn.cardPath)).disabled) return;
  dn.ejecting = true; renderDone();
  const r = await API.offloadEject(cardOf(dn.run.su)).catch(() => null);
  dn.ejecting = false;
  // The done screen of several rolls reads runFinish, the one of a roll finish.
  const k = dn.multi ? 'runFinish' : 'finish';
  dn[k] = mergeFinish(dn[k], r ? { ejected: r.ejected, ejectError: r.ejectError } : { ejectError: 'The card could not be ejected.' });
  if (P.done === dn) renderDone();
});
// The first card that came in while the result was held gets its setup now, as if it had just
// come in; so not while the full window copies. The result's own card, out and in again, gets
// no countdown: a Stop must not turn into a second offload that nobody pressed.
bind('#dn-done', 'click', () => {
  const own = P.done && P.done.cardPath, next = P.busy ? null : P.waiting.map(p => P.cards.find(c => c.path === p)).find(Boolean);
  P.done = null; P.su = null; P.waiting = [];
  tellResult();
  if (next) openSetup(next, next.path !== own); else showScreen('idle');
});

// ── Settings ────────────────────────────────────────────────────────────────
const FOLDERS = ['projectsRoot', 'projectsRoot2', 'backupRoot'];
async function savePrefs(part) {
  try { P.prefs = await API.offloadPrefsSave(part); } catch (_) {}
  const folder = FOLDERS.some(k => k in part);
  // What was said about the folder before is over.
  if (folder && P.su) { P.su.refused = ''; P.su.destMissing = ''; }
  // So is the project list: the next reading of the project reads it again (loadProject).
  if (folder) listMounts = -1;
  if (P.screen === 'settings') { renderSettings(); if (folder) askDrive(); }
  // The folder dialog answered after Back: the setup on screen shows the old folder.
  else if (P.screen === 'setup' && P.su && folder) loadProject(false);
}
// An auto-start countdown stops: it would start the offload behind Settings.
// A start whose questions are not answered yet stops too: what is changed there is not
// what it asked about.
bind('#btn-settings', 'click', () => { stopCountdown(); if (P.su) { P.su.rev++; P.su.touched = true; } P.back = P.screen; showScreen('settings'); });
// Back to where Settings was opened from; a setup is re-read, since a
// changed root, template or rollover changes what it proposes.
bind('#btn-back', 'click', () => {
  P.pickRefused = '';
  if (P.back === 'setup' && P.su) { showScreen('setup'); if (needsReread(P.su, P.prefs)) rereadCard(P.su); else loadProject(false); return; }
  if (P.back === 'done' && P.done) { showScreen('done'); renderDone(); return; }
  showScreen('idle');
});
async function chooseFolder(key) {
  const p = await API.browseFolderHeld().catch(() => null);
  if (!p) return;
  const onCard = await API.pickedCard(p).catch(() => false);
  P.pickRefused = pickRefusal(key, p, P.prefs, onCard); P.pickRow = key;
  if (P.pickRefused) { if (P.screen === 'settings') renderSettings(); return; }
  await savePrefs({ [key]: p });
}
bind('#idle-set-root', 'click', async () => { await chooseFolder('projectsRoot'); renderIdle(); });
bind('#st-root-btn', 'click', () => chooseFolder('projectsRoot'));
bind('#st-root2-btn', 'click', () => chooseFolder('projectsRoot2'));
bind('#st-root2-rm', 'click', () => { P.pickRefused = ''; savePrefs({ projectsRoot2: '' }); });
bind('#st-backup-btn', 'click', () => chooseFolder('backupRoot'));
bind('#st-backup-rm', 'click', () => { P.pickRefused = ''; savePrefs({ backupRoot: '' }); });
bind('#st-verify', 'change', (e) => { if (e.target && e.target.name === 'verify') savePrefs({ verifyLevel: e.target.value }); });
bind('#st-auto-open', 'change', function () { savePrefs({ autoOpen: this.checked }); });
bind('#st-auto-start', 'change', function () { savePrefs({ autoStart: this.checked }); });
bind('#st-md5', 'change', function () { savePrefs({ writeMd5: this.checked }); });
bind('#st-damage', 'change', function () { savePrefs({ damageCheck: this.checked }); });
bind('#st-eject', 'change', function () { savePrefs({ ejectAfterVerified: this.checked }); });
bind('#st-login', 'change', async function () { P.loginItem = await API.setLoginItem(this.checked).catch(() => P.loginItem); renderSettings(); });
bind('#st-operator', 'change', function () { savePrefs({ operator: this.value.trim() }); });
bind('#st-role', 'change', function () { savePrefs({ role: this.value.trim() || 'DIT' }); });
function templateError(t) {
  const S = window.IngestoShared;
  if (!t.trim()) return 'Empty.';
  const segs = String(t).split('/');
  if (segs.length > 4) return 'Four folder levels at most.';
  if (!S.templateHasCardToken || !S.templateHasCardToken(t)) return 'The last level needs {roll}.';
  const sample = S.buildFolderSegments(t, { shootDate: '20261206', dayNo: 3, camLetter: 'A', rollNo: 2, name: 'CARD', counter: '002' }, new Date());
  if (sample.length !== segs.length || !sample.every(s => S.isSafeFolderName(s))) return 'A level resolves to an empty or unsafe folder name.';
  return '';
}
function bindTemplate(inputId, errId, key, resetId, def) {
  // The field wraps, but its value is one line: a pasted line break goes out, the caret stays.
  const oneLine = (t) => t.replace(/[\r\n]+/g, '');
  bind(inputId, 'input', function () {
    if (oneLine(this.value) !== this.value) {
      const at = oneLine(this.value.slice(0, this.selectionStart)).length;
      this.value = oneLine(this.value); this.setSelectionRange(at, at);
    }
    setText(errId, templateError(this.value));
  });
  bind(inputId, 'change', function () { const t = oneLine(this.value).trim(); if (!templateError(t)) savePrefs({ [key]: t }); });
  // Enter commits and stays in the field, as in a field of one line: leaving it is what sends the change.
  bind(inputId, 'keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); this.blur(); this.focus(); } });
  bind(resetId, 'click', () => { setText(errId, ''); savePrefs({ [key]: def }); });
}
bindTemplate('#st-cam-tpl', 'st-cam-err', 'cameraTemplate', '#st-cam-reset', '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}');
bindTemplate('#st-snd-tpl', 'st-snd-err', 'soundTemplate', '#st-snd-reset', '{shootdate}_Day{day}/Sound_Media/{roll}');
bind('#st-full', 'click', () => API.openFullWindow());

// ── Appearance: light, dark or as the Mac ───────────────────────────────────
// Main keeps the value (appearance.js). The page sends a choice and draws what main
// answers, and hears of a change made in the full window.
function drawLook(v) {
  for (const b of document.querySelectorAll('#st-look .seg-btn')) {
    const on = b.dataset.look === v;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  }
}
async function chooseLook(b) { const v = await API.setAppearance(b.dataset.look).catch(() => null); if (v) drawLook(v); }
bind('#st-look .seg-btn', 'click', function () { chooseLook(this); });
// The arrow keys move and choose, as in any group of radio buttons.
bind('#st-look', 'keydown', (e) => {
  const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
  const all = [...document.querySelectorAll('#st-look .seg-btn')], i = all.indexOf(e.target);
  if (!d || i < 0) return;
  e.preventDefault();
  const b = all[(i + d + all.length) % all.length];
  b.focus(); chooseLook(b);
});
// A stand-in for main, as a test has it, may not know these calls.
if (API.onAppearance) { API.onAppearance(drawLook); API.appearance().then(v => { if (v) drawLook(v); }).catch(() => {}); }

// ── Cards ───────────────────────────────────────────────────────────────────
bind('#idle-cards', 'click', (e) => {
  const row = e.target.closest('.card-row'); if (!row) return;
  const card = P.cards.find(c => c.path === row.dataset.path);
  if (card && !P.run) openSetup(card, false);
});
function upsertCard(v) {
  if (!v || !v.path) return;
  P.cards = P.cards.filter(c => c.path !== v.path).concat([v]);
}
// shown: whether the panel was on screen when the card came, as main says.
API.onCardInserted((v, shown) => {
  // Whether the card was listed before this announcement decides, not its path.
  const known = !!v && P.cards.some(c => c.path === v.path);
  upsertCard(v);
  // Another card may have the same path: what was said of the one before is not about it.
  if (v && !known) keepUnread(v.path, '');
  if (v && !known && P.done && P.done.cardPath === v.path) cardBack(P.done);
  // The panel opens for every new card, whatever was left on it. While an offload runs,
  // here or in the full window, the card is only listed.
  const comes = !!v && isNewCard({ known, running: !!P.run || P.busy }, v.path);
  if (comes) API.popoverCard();
  if (comes && opensSetup({ screen: P.screen, back: P.back, done: P.done, shown })) openSetup(v, true);
  // Its setup opens after Done.
  else if (comes && holdsResult(P.done)) P.waiting = P.waiting.filter(p => p !== v.path).concat(v.path);
  if (P.screen === 'idle') renderIdle();
  // A stopped card put back: its Resume comes back.
  else if (P.screen === 'done') renderDone();
});
// A card that went: off the list, and its setup off every screen but a run's
// (logic.js afterCardGone). Before, only a setup on screen went: one left
// behind Settings came back with Back and stayed for good (BRAVO, bp 2026-12-08).
function cardGone(p) {
  P.cards = P.cards.filter(c => c.path !== p);
  P.waiting = P.waiting.filter(x => x !== p);
  keepUnread(p, '');
  const r = afterCardGone({ screen: P.screen, back: P.back, su: P.su, done: P.done }, p);
  if (r.dropSetup) { stopCountdown(); P.su = null; show('su-space', false); }
  P.back = r.back;
  if (r.screen !== P.screen) { showScreen(r.screen); return; }
  if (P.screen === 'idle') renderIdle();
  if (P.screen === 'done') renderDone();
}
API.onCardGone(cardGone);
// Each time the panel opens, main looks at the cards again (a mount event
// missed, a card pulled while the panel was hidden). Main announces what
// changed as usual; the panel also drops whatever it still holds that is not
// in the answer, in case it missed an announcement.
let cardsChecking = false;
API.onPopoverShown(async (d) => {
  // Main opened the panel for a bad result: not on the Settings left open over it.
  if (d && d.reason === 'result' && P.done && P.screen === 'settings') { showScreen('done'); renderDone(); }
  if (cardsChecking) return;
  cardsChecking = true;
  let now = null;
  try { now = await API.cardsRefresh(); } catch (_) { now = null; }
  finally { cardsChecking = false; }
  if (!Array.isArray(now)) return;
  for (const p of goneCards(P.cards.map(c => c.path), P.su ? P.su.card.path : '', now)) cardGone(p);
  // A card put back whose announcement was missed.
  if (P.done && now.some(c => c.path === P.done.cardPath) && !P.cards.some(c => c.path === P.done.cardPath)) cardBack(P.done);
  now.forEach(upsertCard);
  if (P.screen === 'idle') renderIdle();
  if (P.screen === 'done') renderDone();
});
API.onIngestBusy((on) => { P.busy = !!on; if (P.screen === 'idle') renderIdle(); if (P.screen === 'setup') renderStartButton(); if (P.screen === 'done') renderDone(); });

// Escape closes a menu first, then the panel, as it closes a menu.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  if (openDD) { closeDropdown(); return; }
  API.popoverHide();
});

// ── Start-up ────────────────────────────────────────────────────────────────
(async () => {
  try { P.prefs = await API.offloadPrefsLoad(); } catch (_) { P.prefs = { projectsRoot: '', backupRoot: '', autoOpen: true, verifyLevel: 'reread', rolloverHour: 4, role: 'DIT', cameraTemplate: '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}', soundTemplate: '{shootdate}_Day{day}/Sound_Media/{roll}' }; }
  // Not waited for: a drive that sleeps would hold the first screen, and a card that comes
  // in meanwhile would lose its setup to it.
  askDrive();
  try { P.appVersion = await API.getVersion(); } catch (_) {}
  try { P.loginItem = await API.getLoginItem(); } catch (_) { P.loginItem = false; }
  try { P.busy = await API.ingestRunning(); } catch (_) {}
  try { (await API.cardsCurrent() || []).forEach(upsertCard); } catch (_) {}
  showScreen('idle');
  new ResizeObserver(() => { if (!openDD) reportHeight(); }).observe($('panel'));
  reportHeight();
  API.popoverRendered();
})();
