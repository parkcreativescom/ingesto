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
  list.textContent = '';
  for (const it of items) {
    const li = el('li', null, null);
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(!!it.selected));
    li.appendChild(el('span', null, it.label));
    if (it.sub) li.appendChild(el('span', 'sub', it.sub));
    li.addEventListener('click', (e) => { e.stopPropagation(); closeDropdown(); onPick(it.value); });
    list.appendChild(li);
  }
  openPopup(list, list.parentElement.querySelector('.dd-btn'));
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
  // The room question belongs to the setup it was asked for.
  show('su-space', false);
  P.su = newSetup(card);
  const su = P.su;
  // A new project always has a date: today until the card is read.
  su.newDate = today();
  showScreen('setup');
  const seq = ++su.seq;
  // The rollover the dates are read with: Resume compares the card again with it.
  su.rolloverRead = P.prefs.rolloverHour;
  try { P.projects = await API.projectsList(); } catch (_) { P.projects = []; }
  // The last project used, when it still exists; else a new one.
  const last = P.projects.find(p => p.name === P.prefs.lastProject);
  if (last) { su.projectMode = 'existing'; su.projectName = last.name; su.projectExists = true; }
  // A new project starts empty: the field shows the pattern to type (bp 2026-12-07).
  else { su.projectMode = 'new'; su.projectName = ''; }
  if (!(await readCard(su, true))) return;
  if (auto) maybeAutoStart();
}

// Reads the card's dates (and, the first time, its facts) with the rollover
// hour of the settings now, and keeps that hour in su.rolloverRead: the
// payloads and the card check use it, so the engine cuts the days as the
// panel showed them. Then the project is read. Returns false when the answer
// was dropped: another setup or a run began, or the hour changed again.
async function readCard(su, first) {
  const hour = P.prefs.rolloverHour;
  su.rolloverRead = hour;
  const [facts, days] = await Promise.all([
    // The facts once: the first reading, or when an earlier one was dropped before they came.
    first || !su.facts ? API.cardFacts(su.card.path).catch(() => null) : Promise.resolve(su.facts),
    API.cardDays(su.card.path, hour).catch(() => null),
  ]);
  // Only another card's setup drops this read: a name typed or a project
  // picked while the card was read must not lose its dates (that left the
  // Date field empty, bp 2026-12-07).
  if (P.su !== su || su.rolloverRead !== hour || (P.run && P.run.su === su)) return false;
  su.facts = facts; su.days = days; su.allDays = (days && days.days) || [];
  // A new project's date is suggested from the card's latest recording date,
  // unless one was picked meanwhile.
  if (!su.dateTouched && days && days.latestDay) su.newDate = days.latestDay;
  if (su.projectMode === 'new') su.projectName = newProjectName(su.newDate, su.newClient, su.newTitle);
  await loadProject(first);
  return P.su === su && su.rolloverRead === hour;
}
// Back from Settings with another rollover hour: the dates on screen were made
// with the old one, so they go (Offload stays off) and the card is read again.
function rereadCard(su) {
  forgetDates(su);
  renderSetup();
  return readCard(su, false);
}

// (Re)reads the chosen project and proposes the naming again. `fresh`: every
// field follows the proposal; otherwise what the operator changed is kept.
async function loadProject(fresh) {
  const su = P.su; if (!su) return;
  const seq = ++su.seq;
  let state = null, check = null;
  if (su.projectName) {
    try { state = await API.projectState(su.projectName); } catch (_) { state = null; }
    if (state && state.exists) {
      try { check = await API.projectCardCheck(su.projectName, su.card.path, su.rolloverRead); } catch (_) { check = null; }
    }
  }
  if (P.su !== su || seq !== su.seq) return;
  su.projectExists = !!(state && state.exists);
  const prop = proposeFor({ card: su.card, days: su.days, state: state || { days: {}, byLetter: {}, cameras: {} }, check, today: today() });
  // The project read again is a change of what makes a roll (logic.js settleSetup).
  // The answers it depends on (the project's state, the check, the card's kind and
  // roll number) are set inside the change, so that settleSetup judges "is it one
  // roll" with the answers it had before.
  const opts = {};
  settleSetup(su, (s) => {
    s.state = state || { days: {}, byLetter: {}, cameras: {} };
    s.check = check;
    // The card's kind first: the Shooting Day below depends on it.
    if (fresh || !s.rollTouched) {
      s.media = prop.media; s.letter = prop.letter; s.letterSource = prop.letterSource;
      s.rollNo = prop.rollNo; s.rollSource = prop.rollSource; s.reel = prop.reel;
    }
    // A date picked by hand: kept while it is a ticked date (a sound card: one that
    // makes a roll) or not a date of the card (today). A project picked takes the
    // proposal's date.
    const picked = !fresh && s.datePicked ? s.fileUnder : '';
    // Dates the operator ticked or unticked stay as they are when the project
    // is read again (a name typed, a project picked, the card read).
    if (s.daysTouched) {
      const have = new Set((s.allDays || []).map(d => d.day));
      s.ticked = s.ticked.filter(d => have.has(d));
      if (!s.ticked.includes(s.fileUnder)) s.fileUnder = s.ticked.length ? s.ticked[s.ticked.length - 1] : prop.fileUnder;
    } else { s.ticked = prop.ticked; s.fileUnder = prop.fileUnder; }
    if (picked) {
      const onCard = (s.allDays || []).some(d => d.day === picked);
      const makes = (s.media === 'sound' ? effective(s) : s).ticked || [];
      if (!onCard || makes.includes(picked)) { s.fileUnder = picked; opts.keepDate = true; }
    }
    if (!picked || s.fileUnder !== picked) s.datePicked = false;
    // A project picked takes the proposal's numbers: the ones set by hand are dropped.
    if (fresh) { s.dayFor = {}; s.dayTouched = false; }
  }, opts);
  renderSetup();
  checkCollision();
}

// Re-proposes the roll number for the current letter (after a letter or media change).
function reproposeRoll() {
  const su = P.su;
  const L = su.media === 'sound' ? 'S' : su.letter;
  su.rollNo = ((su.state.byLetter && su.state.byLetter[L]) || 0) + 1;
  su.rollSource = 'M';
}

let collisionTimer = null;
function checkCollision() {
  clearTimeout(collisionTimer);
  collisionTimer = setTimeout(async () => {
    const su = P.su; if (!su || !su.state) return;
    const roots = [su.state.path, su.state.backupPath].filter(Boolean);
    let hit = null;
    if (roots.length && su.projectExists) {
      try { hit = await API.checkRollCollision(roots, su.media === 'sound' ? 'S' : su.letter, rollsOf(su).map(r => r.rollNo), templateFor(su, P.prefs)); } catch (_) { hit = null; }
    }
    if (P.su !== su) return;
    su.collision = hit;
    renderStartButton();
  }, 150);
}

function edited() { stopCountdown(); renderSetup(); checkCollision(); }

bind('#su-project-btn', 'click', (e) => {
  e.stopPropagation();
  const su = P.su;
  if (openDD === $('su-project-list')) { closeDropdown(); return; }
  const items = [{ label: 'New project', value: '', selected: su.projectMode === 'new' }]
    .concat(P.projects.map(p => ({ label: p.name, value: p.name, selected: su.projectMode === 'existing' && su.projectName === p.name })));
  openDropdown($('su-project-list'), items, (v) => {
    stopCountdown();
    if (!v) { su.projectMode = 'new'; su.projectName = newProjectName(su.newDate, su.newClient, su.newTitle); }
    else { su.projectMode = 'existing'; su.projectName = v; }
    loadProject(true);
  });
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
  su.projectName = newProjectName(su.newDate, su.newClient, su.newTitle);
  renderSetup();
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
function setTicked(list) {
  settleSetup(P.su, (s) => { s.daysTouched = true; s.ticked = list; });
  edited();
}
bind('#su-only-new', 'change', function () { const on = this.checked; settleSetup(P.su, (s) => { s.onlyNew = on; }); edited(); });
bind('#su-date-btn', 'click', (e) => {
  e.stopPropagation();
  const su = P.su;
  if (openDD === $('su-date-list')) { closeDropdown(); return; }
  // Any date of the card, or today: a card shot before midnight and offloaded
  // the next morning is filed under the day it was shot.
  const opts = [...new Set(su.allDays.map(d => d.day).concat([today()]))].sort();
  openDropdown($('su-date-list'), opts.map(d => ({ label: window.OffloadShared.displayDay(d), value: d, selected: d === su.fileUnder,
    sub: d === today() ? 'today' : '' })), (v) => {
    // A sound card's number set by hand stays with the date it was set for.
    if (su.media === 'sound') settleSetup(su, (s) => { s.fileUnder = v; s.datePicked = true; }, { keepDate: true });
    else {
      su.fileUnder = v; su.datePicked = true;
      if (!su.dayTouched) { const dn = window.OffloadShared.nextDayNumber(su.state.days || {}, v); su.dayNo = dn.n; su.dayConflict = dn.conflict; }
    }
    edited();
  });
});
bind('.step', 'click', function () {
  const d = Number(this.dataset.d), what = this.dataset.step;
  if (what === 'rollover') { P.prefs.rolloverHour = Math.max(0, Math.min(11, P.prefs.rolloverHour + d)); savePrefs({ rolloverHour: P.prefs.rolloverHour }); renderSettings(); return; }
  const su = P.su; if (!su) return;
  if (what === 'day') { su.dayNo = Math.max(1, su.dayNo + d); su.dayTouched = true; su.dayConflict = false; }
  if (what === 'letter') {
    let c = su.letter.charCodeAt(0) + d;
    if (c === 83) c += d;                       // S is sound
    if (c < 65) c = 90; if (c > 90) c = 65;
    su.letter = String.fromCharCode(c); su.letterSource = 'manual'; su.rollTouched = true; reproposeRoll();
  }
  if (what === 'roll') { su.rollNo = Math.max(1, su.rollNo + d); su.rollSource = 'M'; su.rollTouched = true; }
  edited();
});
// A split's rows: the Shooting Day of one date (screens.js renderRollRows).
bind('#su-roll-list', 'click', (e) => {
  const b = e.target.closest && e.target.closest('button.step[data-day]');
  const su = P.su; if (!b || !su) return;
  const row = rollsOf(su).find(r => r.day === b.dataset.day); if (!row) return;
  su.dayFor = Object.assign({}, su.dayFor, { [row.day]: Math.max(1, row.dayNo + Number(b.dataset.d)) });
  edited();
});
bind('.seg-btn', 'click', function () {
  const su = P.su; if (!su || su.media === this.dataset.media) return;
  const media = this.dataset.media;
  // Through settleSetup like the other changes: the dates that make a roll, the Shooting Date
  // and the Shooting Day follow the kind of card (a number set by hand stays with its date).
  settleSetup(su, (s) => { s.media = media; s.rollTouched = true; reproposeRoll(); });
  edited();
});
bind('#su-eject', 'click', async () => {
  const p = P.su && P.su.card.path; if (!p) return;
  const r = await API.ejectVolume(p).catch(() => null);
  if (r && r.ok) { stopCountdown(); P.su = null; showScreen('idle'); }
  else setText('su-reason', 'The card could not be ejected' + (r && r.error ? ': ' + r.error : '.'));
});
bind('#su-close', 'click', () => {
  if (P.su && P.su.countdown > 0) { stopCountdown(); renderStartButton(); return; }
  P.su = null; showScreen('idle');
});
bind('#su-go', 'click', () => startOffload(false));
bind('#su-space-cancel', 'click', () => { show('su-space', false); });
bind('#su-space-go', 'click', () => { show('su-space', false); startOffload(true); });

// ── Auto-start (opt-in): a 10 second countdown, cancelled by any edit ───────
function maybeAutoStart() {
  const su = P.su;
  if (!su || !autoStartOk(su, P.prefs, { days: su.days, check: su.check, collision: su.collision, today: today(), busy: P.busy })) return;
  su.countdown = 10; su.autoStarted = true;
  renderStartButton();
  su.countdownTimer = setInterval(() => {
    if (P.su !== su) { clearInterval(su.countdownTimer); return; }
    su.countdown--;
    renderStartButton();
    if (su.countdown <= 0) { clearInterval(su.countdownTimer); su.countdownTimer = null; startOffload(false); }
  }, 1000);
}
function stopCountdown() {
  const su = P.su; if (!su || !su.countdownTimer) return;
  clearInterval(su.countdownTimer); su.countdownTimer = null; su.countdown = 0; su.autoStarted = false;
}

// ── Start ───────────────────────────────────────────────────────────────────
async function startOffload(spaceConfirmed) {
  const su = P.su; if (!su) return;
  stopCountdownKeepFlag();
  const go = $('su-go'); go.disabled = true;
  const fail = (t) => { renderStartButton(); setText('su-reason', t); };
  if (startReasons(su, P.prefs, { busy: P.busy, collision: su.collision }).length) { renderStartButton(); return; }
  // The project folders, on both drives: the engine refuses a destination that
  // does not exist, and it must never create one by itself.
  const ens = await API.projectEnsure(su.projectName).catch(e => ({ ok: false, error: String(e) }));
  // After each wait: the card pulled meanwhile took its setup, another may be
  // on screen now; nothing here is said about it.
  if (P.su !== su) return;
  if (!ens || !ens.ok) return fail('The project folder could not be made' + (ens && ens.error ? ': ' + ens.error : '.'));
  const roots = ens.paths || [];
  // Card and destinations still there.
  const checks = await API.checkPaths([{ path: su.card.path, isMount: true }].concat(roots.map(p => ({ path: p })))).catch(() => null);
  if (P.su !== su) return;
  if (!checks || !checks[0] || !checks[0].ok) { su.cardGone = true; renderStartButton(); go.disabled = true; return; }
  const deadRoot = checks.slice(1).findIndex(c => !c || !c.ok);
  if (deadRoot >= 0) { su.destMissing = roots[deadRoot]; renderStartButton(); return; }
  // The roll folders must not exist yet, on either drive.
  const hit = await API.checkRollCollision(roots, su.media === 'sound' ? 'S' : su.letter, rollsOf(su).map(r => r.rollNo), templateFor(su, P.prefs)).catch(() => null);
  if (P.su !== su) return;
  if (hit) { su.collision = hit; renderStartButton(); return; }
  // Room on every destination, unless the operator said start anyway.
  const skipKeys = su.onlyNew && su.check && su.check.skipKeysByDay ? effective(su).ticked.flatMap(d => su.check.skipKeysByDay[d] || []) : [];
  // Only what is ticked is copied: the room needed is the selection's size,
  // every roll of a split counted.
  const need = selectionBytes(su);
  if (!spaceConfirmed && need > 0) {
    const short = [];
    for (const r of roots) { const f = await API.diskFree(r).catch(() => null); if (f && f.free < need) short.push(r + ': ' + fmtBytes(f.free) + ' free'); }
    if (P.su !== su) return;
    if (short.length) {
      const what = wholeCard(su) ? 'The card holds ' + fmtBytes(need) + '.' : 'The ticked dates hold ' + fmtBytes(need) + '.';
      setText('su-space-text', what + ' Not enough room on ' + short.join(', ') + '. Files that do not fit will fail, so do not format the card.');
      show('su-space', true); go.disabled = false; return;
    }
  }
  if (P.su !== su) return;
  const cam = cameraLabel(su.card.camera);
  if (cam && su.media === 'camera') API.projectRememberCamera(su.projectName, cam, su.letter).catch(() => {});
  savePrefs({ lastProject: su.projectName });
  // One roll, or one per recording date of a sound card (PLAN section 11).
  const rolls = rollPayloads(su, P.prefs, { appVersion: P.appVersion, autoStarted: su.autoStarted, skipKeys,
    skipKeysByDay: su.check && su.check.skipKeysByDay });
  const lv = LEVEL_ENGINE[levelOf(P.prefs)];
  P.run = { su, rolls, i: 0, outcome: {}, finishes: {}, runId: rolls.length > 1 ? 'r' + Date.now().toString(36) : '',
    started: Date.now(), rollStarted: Date.now(), stopRequested: false, writing: false, state: {},
    plan: { destinations: rolls[0].payload.destinations.length, verifies: lv.verifies, reread: lv.proDoubleRead } };
  showScreen('running');
  await runFrom(P.run, 0, null, false, null);
}

// The rolls from `from` on, one engine run each; a resume's first roll goes
// back into its folder (firstPayload). Then the done screen. resume: this is
// a Resume (the card is compared with the one the offload began with before
// its first roll too); prior: the done screen it came from.
async function runFrom(run, from, firstPayload, resume, prior) {
  run.i = from; run.stopRequested = false; run.halt = null; run.writing = false; run.reporting = false; run.checking = false;
  renderRunning(null);
  API.setPowerBlock(true).catch(() => {});
  // The panel stays open, and on top, for the whole offload: between two rolls main
  // is not busy for a moment, and a click elsewhere would hide it for good.
  API.popoverRun(true);
  let res = { done: [], next: -1, halt: null };
  try {
    res = await runRolls(run.rolls, from, {
      start: (i, payload) => {
        run.i = i; run.state = {}; run.writing = false; run.reporting = false; run.checking = false; run.rollStarted = Date.now();
        // A stop question left open belongs to the roll that starts now.
        setText('rn-stop-text', stopText(run.rolls, i));
        if (P.run === run) renderRunning(null);
        return API.startCopy(i === from && firstPayload ? firstPayload : payload);
      },
      finish: (i, results) => finishRoll(run, i, results),
      stopped: () => run.stopRequested,
      // The card comparison is its own phase on screen (it walks the whole card).
      sameCard: async () => {
        run.checking = true; if (P.run === run && P.screen === 'running') renderRunning(null);
        try { return cardVerdict(run.su.days, await API.cardDays(run.su.card.path, run.su.rolloverRead).catch(() => null)); }
        finally { run.checking = false; }
      },
    }, { resume: !!resume, stoppedRoll: firstPayload && firstPayload.sources[0].resume ? from : -1 });
  } finally { API.setPowerBlock(false).catch(() => {}); API.popoverRun(false); }
  run.next = res.next; run.halt = res.halt;
  if (run.rolls.length > 1) { await finishRun(run, res); return; }
  // One roll: its result is on screen already. The card was not the one, or a
  // refused Resume: say so under it. Nothing ran (the card was not the one, or
  // Stop was pressed while it was compared): the result as it was, or the
  // setup again when there was no result before.
  if (res.halt || !res.done.length) {
    if (!P.done && prior) { P.run = null; P.done = prior; show('rn-stop', false); showScreen('done'); }
    else if (!P.done) { P.run = null; show('rn-stop', false); showScreen(P.su ? 'setup' : 'idle'); if (P.su) renderSetup(); }
    if (P.done) { P.done.halt = res.halt ? res.halt.text : ''; renderDone(); }
  }
}
function stopCountdownKeepFlag() {
  const su = P.su; if (!su || !su.countdownTimer) return;
  clearInterval(su.countdownTimer); su.countdownTimer = null; su.countdown = 0;
}

// ── Running ─────────────────────────────────────────────────────────────────
API.onCopyProgress((d) => { if (P.run && P.screen === 'running') renderRunning(d); });
bind('#rn-cancel', 'click', () => {
  if (P.run) setText('rn-stop-text', stopText(P.run.rolls, P.run.i, P.run.writing));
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
  const summary = summarize(R, multi ? Object.assign({}, su, { rollNo: rollsOf(su)[i].rollNo }) : su, pf);
  if (!multi) {
    P.run = null;
    // A refused Resume keeps the roll's own finish (its Report button).
    P.done = { results: R, summary, finish: R !== fresh ? (run.finishes[i] || null) : null, cardPath: su.card.path, run, resume: null };
    if (R.some(x => x && x.canceled)) P.done.resume = resumePlan(run.rolls, run.outcome, i);
    show('rn-stop', false);
    showScreen('done');
    renderDone();
  } else {
    run.writing = true;
    run.reporting = reports;
    // The roll is complete: an open stop question says so, not that it stays unfinished.
    setText('rn-stop-text', stopText(run.rolls, i, true));
    if (P.run === run && P.screen === 'running') renderRunning(null);
  }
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
      autoStarted: su.autoStarted, startedAt: multi ? run.rollStarted : run.started, endedAt: Date.now(),
      source: { path: su.card.path, name: su.card.label || su.card.name },
      eject: !multi && !!P.prefs.ejectAfterVerified && summary.kind === 'verified',
    });
  } catch (e) { fin = { errors: ['The report of ' + r.roll + ' could not be written: ' + String((e && e.message) || e)] }; }
  run.finishes[i] = fin;
  if (multi) { run.reporting = false; if (P.run === run && P.screen === 'running') renderRunning(null); }
  // What main decided about the verification overrules the panel's word.
  if (!multi && P.done && P.done.results === R) { P.done.finish = fin; P.done.summary = withMainVerdict(P.done.summary, fin); renderDone(); }
}
// After the last roll of several (or a stop): the done screen with every roll,
// then the one notification and the eject.
async function finishRun(run, res) {
  const su = run.su;
  if (P.run === run) P.run = null;
  const summary = summarizeRun(run.rolls, run.outcome, su, P.prefs, res.halt, run.finishes);
  P.done = { multi: true, run, summary, finishes: run.finishes, runFinish: null, cardPath: su.card.path,
    resume: run.next >= 0 ? resumePlan(run.rolls, run.outcome, run.next) : null };
  show('rn-stop', false);
  showScreen('done');
  renderDone();
  // Said once, after a pass in which a roll really ran.
  const ran = res.done.some(d => (d.results || []).some(x => x && !x.refused));
  if (!ran) return;
  const done = P.done;
  try {
    done.runFinish = await API.offloadFinishRun({
      runId: run.runId, project: su.projectName, source: { path: su.card.path, name: su.card.label || su.card.name },
      rolls: run.rolls.map(x => ({ roll: x.roll, dayNo: x.dayNo, shootDate: x.day })), leftOnCard: leftOnCard(su),
      eject: !!P.prefs.ejectAfterVerified && summary.kind === 'verified',
    });
  } catch (_) { done.runFinish = null; }
  if (P.done === done) renderDone();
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
// started. Only with the card still there and nothing else running.
bind('#dn-resume', 'click', async () => {
  const dn = P.done;
  if (!dn || !dn.resume || !dn.resume.payload || P.run || P.busy) return;
  if (!P.cards.some(c => c.path === dn.cardPath)) { renderDone(); return; }
  const run = dn.run;
  P.done = null; P.run = run;
  showScreen('running');
  await runFrom(run, dn.resume.from, dn.resume.payload, true, dn);
});
bind('#dn-eject', 'click', async () => {
  const p = P.done && P.done.cardPath; if (!p) return;
  const r = await API.ejectVolume(p).catch(() => null);
  if (r && r.ok) {
    // The done screen of several rolls reads runFinish, the one of a roll finish.
    if (P.done.multi) P.done.runFinish = Object.assign({}, P.done.runFinish, { ejected: true });
    else P.done.finish = Object.assign({}, P.done.finish, { ejected: true });
    renderDone();
  }
});
bind('#dn-done', 'click', () => { P.done = null; P.su = null; showScreen('idle'); });

// ── Settings ────────────────────────────────────────────────────────────────
async function savePrefs(part) {
  try { P.prefs = await API.offloadPrefsSave(part); } catch (_) {}
  if (P.screen === 'settings') renderSettings();
}
// An auto-start countdown stops: it would start the offload behind Settings.
bind('#btn-settings', 'click', () => { stopCountdown(); P.back = P.screen; showScreen('settings'); });
// Back to where Settings was opened from; a setup is re-read, since a
// changed root, template or rollover changes what it proposes.
bind('#btn-back', 'click', () => {
  if (P.back === 'setup' && P.su) { showScreen('setup'); if (needsReread(P.su, P.prefs)) rereadCard(P.su); else loadProject(false); return; }
  if (P.back === 'done' && P.done) { showScreen('done'); renderDone(); return; }
  showScreen('idle');
});
async function chooseFolder(key) {
  const p = await API.browseFolderHeld().catch(() => null);
  if (p) await savePrefs({ [key]: p });
}
bind('#idle-set-root', 'click', async () => { await chooseFolder('projectsRoot'); renderIdle(); });
bind('#st-root-btn', 'click', () => chooseFolder('projectsRoot'));
bind('#st-backup-btn', 'click', () => chooseFolder('backupRoot'));
bind('#st-backup-rm', 'click', () => savePrefs({ backupRoot: '' }));
bind('#st-verify', 'change', (e) => { if (e.target && e.target.name === 'verify') savePrefs({ verifyLevel: e.target.value }); });
bind('#st-auto-open', 'change', function () { savePrefs({ autoOpen: this.checked }); });
bind('#st-auto-start', 'change', function () { savePrefs({ autoStart: this.checked }); });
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
  bind(inputId, 'input', function () { setText(errId, templateError(this.value)); });
  bind(inputId, 'change', function () { if (!templateError(this.value)) savePrefs({ [key]: this.value.trim() }); });
  bind(resetId, 'click', () => { setText(errId, ''); savePrefs({ [key]: def }); });
}
bindTemplate('#st-cam-tpl', 'st-cam-err', 'cameraTemplate', '#st-cam-reset', '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}');
bindTemplate('#st-snd-tpl', 'st-snd-err', 'soundTemplate', '#st-snd-reset', '{shootdate}_Day{day}/Sound_Media/{roll}');
bind('#st-full', 'click', () => API.openFullWindow());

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
API.onCardInserted((v) => {
  // Whether the card was listed before this announcement decides, not its path.
  const known = !!v && P.cards.some(c => c.path === v.path);
  upsertCard(v);
  if (v && opensSetup({ screen: P.screen, running: !!P.run, done: P.done, known }, v.path)) openSetup(v, true);
  else if (P.screen === 'idle') renderIdle();
  // A stopped card put back: its Resume comes back.
  else if (P.screen === 'done') renderDone();
});
// A card that went: off the list, and its setup off every screen but a run's
// (logic.js afterCardGone). Before, only a setup on screen went: one left
// behind Settings came back with Back and stayed for good (BRAVO, bp 2026-12-08).
function cardGone(p) {
  P.cards = P.cards.filter(c => c.path !== p);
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
API.onPopoverShown(async () => {
  if (cardsChecking) return;
  cardsChecking = true;
  let now = null;
  try { now = await API.cardsRefresh(); } catch (_) { now = null; }
  finally { cardsChecking = false; }
  if (!Array.isArray(now)) return;
  for (const p of goneCards(P.cards.map(c => c.path), P.su ? P.su.card.path : '', now)) cardGone(p);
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
  try { P.appVersion = await API.getVersion(); } catch (_) {}
  try { P.loginItem = await API.getLoginItem(); } catch (_) { P.loginItem = false; }
  try { P.busy = await API.ingestRunning(); } catch (_) {}
  try { (await API.cardsCurrent() || []).forEach(upsertCard); } catch (_) {}
  showScreen('idle');
  new ResizeObserver(() => { if (!openDD) reportHeight(); }).observe($('panel'));
  reportHeight();
  API.popoverRendered();
})();
