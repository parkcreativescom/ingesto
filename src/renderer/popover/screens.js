// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Drawing the panel's screens. Each is a <section data-screen="..."> in
// popover.html; one is shown at a time. Text from a card, a drive or a
// project is set with textContent, never as markup. The window follows the
// panel's height: a ResizeObserver tells main whenever it changes.
'use strict';

function $(id) { return document.getElementById(id); }
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = String(text);
  return e;
}
function setText(id, t) { const e = $(id); if (e) e.textContent = t == null ? '' : String(t); }
// A path that breaks between its folders and never inside a name, unless one is longer than
// the line: a roll name cut in two ("A0" and "03") reads as another one.
function addPath(e, path, tag) {
  for (const part of String(path || '').match(/[^/]*\/|[^/]+$/g) || []) e.appendChild(el(tag || 'span', 'part', part));
}
// The same in a row of Settings, drawn again and again; none: what stands there without a folder.
function setPath(id, path, none) { setText(id, path ? '' : none); if (path) addPath($(id), path); }
function show(id, on) { const e = $(id); if (e) e.hidden = !on; }

// The settings with the folder main decided on (logic.js withDrive). P.prefs stays what
// Settings holds.
function usedPrefs() { return withDrive(P.prefs, P.drive); }

const TITLES = { idle: 'Offload', setup: 'Offload', running: 'Offloading', done: 'Offload', settings: 'Settings' };
function showScreen(name) {
  // A list or the calendar left open belongs to the screen going away.
  if (typeof closeDropdown === 'function') closeDropdown();
  P.screen = name;
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('on', s.dataset.screen === name);
  setText('hd-title', TITLES[name] || 'Offload');
  show('btn-back', name === 'settings');
  show('btn-settings', name !== 'settings' && name !== 'running');
  if (name === 'idle') renderIdle();
  if (name === 'setup') renderSetup();
  if (name === 'settings') renderSettings();
}

// ── Idle ────────────────────────────────────────────────────────────────────
function renderIdle() {
  const list = $('idle-cards');
  show('idle-root', !!P.prefs && !P.prefs.projectsRoot);
  setText('idle-root-hint', P.pickRefused);
  show('idle-empty', !P.cards.length);
  show('idle-busy', P.busy && !P.run);
  list.textContent = '';
  for (const v of P.cards) {
    const row = el('button', 'card-row');
    row.type = 'button';
    row.dataset.path = v.path;
    const main = el('div', 'card-main');
    main.appendChild(el('div', 'card-name', v.label || v.name));
    const facts = el('div', 'facts');
    for (const f of [protocolLabel(v), fmtBytes(v.usedSize || v.totalSize), cameraLabel(v.camera)].filter(Boolean)) facts.appendChild(el('span', null, f));
    main.appendChild(facts);
    if (P.unread[v.path]) main.appendChild(el('div', 'warn', P.unread[v.path]));
    row.appendChild(main);
    row.appendChild(el('span', 'card-go', 'Set up'));
    list.appendChild(row);
  }
}

// ── Setup ───────────────────────────────────────────────────────────────────
// The new project's calendar: suggestions from the card beside one month.
// su.calMonth 'YYYY-MM' is the month shown; su.calFocus the day the keys move.
function renderCalendar() {
  const su = P.su; if (!su || !su.calMonth) return;
  const S = window.OffloadShared;
  const today = S.dayOf(Date.now(), P.prefs.rolloverHour);
  const recorded = new Set((su.allDays || []).map(d => d.day));
  const thisYear = today.slice(0, 4);
  const ul = $('su-cal-sugg'); ul.textContent = '';
  for (const g of dateSuggestions(su.allDays, today)) {
    const b = el('button', null); b.type = 'button'; b.dataset.day = g.day;
    b.setAttribute('aria-current', g.day === su.newDate ? 'date' : 'false');
    // "Sun 6 Dec" this year, "6 Dec 2025" another year (no room for both).
    const label = S.displayDay(g.day);
    b.appendChild(el('span', 's-day', g.day.slice(0, 4) === thisYear ? label.replace(/ \d{4}$/, '') : label.replace(/^\S+ /, '')));
    const sub = suggestionSub(g); if (sub) b.appendChild(el('span', 's-sub', sub));
    const li = el('li', null); li.appendChild(b); ul.appendChild(li);
  }
  setText('su-cal-month', monthTitle(su.calMonth));
  const grid = $('su-cal-grid');
  const refocus = grid.contains(document.activeElement);
  grid.textContent = '';
  const cells = monthGrid(su.calMonth);
  for (let w = 0; w < 6; w++) {
    const row = el('div', null); row.setAttribute('role', 'row'); row.style.display = 'contents';
    for (const c of cells.slice(w * 7, w * 7 + 7)) {
      const b = el('button', [c.inMonth ? '' : 'out', c.day === today ? 'today' : '', recorded.has(c.day) ? 'rec' : ''].filter(Boolean).join(' ') || null, Number(c.day.slice(8)));
      b.type = 'button'; b.dataset.day = c.day;
      b.setAttribute('role', 'gridcell');
      b.setAttribute('aria-selected', String(c.day === su.newDate));
      b.setAttribute('aria-label', S.displayDay(c.day) + (recorded.has(c.day) ? ', recorded on this card' : '') + (c.day === today ? ', today' : ''));
      b.tabIndex = c.day === su.calFocus ? 0 : -1;
      row.appendChild(b);
    }
    grid.appendChild(row);
  }
  // Drawn again while the keys were in it: the focus stays on its day.
  if (refocus) { const b = grid.querySelector('[tabindex="0"]'); if (b) b.focus(); }
}

function renderSetup() {
  const su = P.su; if (!su) return;
  const S = Object.assign({}, window.IngestoShared, window.OffloadShared);
  setText('su-card-name', su.card.label || su.card.name);
  const facts = $('su-card-facts'); facts.textContent = '';
  // Nothing of the card could be listed: "0 files" would say that it is empty. Its size
  // is then the drive's own, as before the card is read.
  const unread = P.unread[su.card.path] || '', f = unread && !(su.facts && su.facts.files) ? null : su.facts;
  const size = f ? f.bytes : (su.card.usedSize || su.card.totalSize);
  const items = [protocolLabel(su.card),
    f ? f.files + (f.files === 1 ? ' file' : ' files') : '',
    unread && !size ? '' : fmtBytes(size),
    clipsWord(f, su.media),
    cameraLabel(su.card.camera)];
  for (const t of items.filter(Boolean)) facts.appendChild(el('span', null, t));

  // Project
  const existing = su.projectMode === 'existing';
  let pattern = '';   // what a new project's name looks like as far as it is typed
  setText('su-project-text', existing ? su.projectName : 'New project');
  show('su-new', !existing);
  if (!existing) {
    setText('su-new-date-text', su.newDate || 'YYYY-MM-DD');
    for (const [id, v] of [['su-new-client', su.newClient], ['su-new-title', su.newTitle]]) {
      const e = $(id); if (document.activeElement !== e) e.value = v || '';
    }
    if (typeof openDD !== 'undefined' && openDD === $('su-cal')) renderCalendar();
    // The folder name as it will be made; the parts not filled yet show
    // their pattern, dimmed.
    const pv = $('su-project-preview'); pv.textContent = '';
    const S = Object.assign({}, window.OffloadShared);
    const parts = [[su.newDate || 'YYYY-MM-DD', !su.newDate], [S.cleanProjectName(su.newClient).toUpperCase() || 'CLIENT', !S.cleanProjectName(su.newClient)],
      [S.cleanProjectName(su.newTitle).toUpperCase() || 'PROJECT', !S.cleanProjectName(su.newTitle)]];
    pattern = parts.map(([t]) => t).join('_');
    parts.forEach(([t, dim], i) => { if (i) pv.appendChild(document.createTextNode('_')); pv.appendChild(el('span', dim ? 'dim' : null, t)); });
  }
  let hint = '';
  if (!existing && su.projectExists) hint = 'A project with this name already exists; the roll goes into it.';
  setText('su-project-hint', hint);

  setText('su-unread', unread);
  show('su-unread', !!unread);
  // What earlier offloads found on this card: said as soon as the card is read.
  const hurt = $('su-damaged'); hurt.textContent = '';
  for (const parts of damagedBeforeLines(su.damagedBefore)) {
    const li = el('li', null);
    // A long project name goes on to the next line behind a "_", not inside a word.
    parts.forEach((t, i) => String(t).split(/(?<=_)/).forEach((x, k) => {
      if (k) li.appendChild(el('wbr'));
      li.appendChild(el('span', i === 1 ? 'whole' : null, x));
    }));
    hurt.appendChild(li);
  }
  show('su-damaged', (su.damagedBefore || []).length > 0);

  // Dates
  const box = $('su-days'); box.textContent = '';
  // Until the project has answered for the first time nothing is known: which dates are
  // offloaded already, and every number. A press would set what is only a placeholder.
  const known = su.loaded, days = known ? su.allDays : [];
  const check = (su.check && su.check.perDay) || {};
  // Of a card that could not be read nobody knows what is on it. Its dates that were found
  // come with the project's answer; until then nothing is said of them.
  const none = unread ? (su.allDays.length ? '' : 'No recording dates found.') : known && su.days ? 'No picture or sound files on this card.' : 'Reading the card...';
  if (days.length === 0 && none) box.appendChild(el('div', 'hint', none));
  for (const d of days) {
    const row = el('label', 'day');
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.dataset.day = d.day;
    cb.checked = su.ticked.includes(d.day);
    // The only date stays ticked; one that came unticked (offloaded already) can be ticked.
    if (days.length === 1 && cb.checked) cb.disabled = true;
    // A ticked date is tinted across the row, not only its box (bp 2026-12-07).
    row.classList.toggle('on', cb.checked);
    row.appendChild(cb);
    const m = el('div', 'day-main');
    m.appendChild(el('div', 'day-name', S.displayDay(d.day)));
    m.appendChild(el('div', 'day-facts', d.files + (d.files === 1 ? ' file, ' : ' files, ') + fmtBytes(d.bytes)));
    const c = check[d.day];
    if (c && c.ingested > 0) {
      const where = (c.rolls || []).map(r => r.roll + (r.dayFolder ? ' (' + r.dayFolder + ')' : '')).join(', ');
      const bad = damagedOfThem(c.damaged);
      m.appendChild(el('div', 'day-done', c.ingested + ' of ' + c.media + ' files already offloaded' + (where ? ' as ' + where : '') + (bad ? '.' : '')));
      if (bad) m.appendChild(el('div', 'warn day-damaged', bad));
    }
    row.appendChild(m);
    box.appendChild(row);
  }
  // bp 2026-12-07: no notes under the dates (non-media count, PARTIAL warning,
  // click hints). PARTIAL is still said on the Done screen and in the reports.
  const someIngested = su.ticked.some(d => check[d] && check[d].ingested > 0);
  show('su-only-new-row', someIngested);
  $('su-only-new').checked = !!su.onlyNew;

  // Slate. A sound card with several dates ticked: a row per roll instead
  // of the one roll, its date and its Shooting Day in the row.
  const split = known && isSplit(su);
  show('su-slate-roll', !split);
  show('su-rolls', split);
  show('su-date-cell', !split);
  show('su-day-cell', !split);
  setText('su-rollno-label', split ? 'First roll number' : 'Roll number');
  const rows = split ? rollsOf(su) : [];
  if (split) renderRollRows(rows, S);
  const val = (t) => (known && t ? t : '-');
  setText('su-roll', val(rollName(su)));
  setText('su-roll-src', known ? rollSourceText(su) : '');
  setText('su-date-text', val(su.fileUnder && S.displayDay(su.fileUnder)));
  // The menu is open while the date moves (the project was read again): the mark goes along.
  if (typeof openDD !== 'undefined' && openDD && openDD === $('su-date-list')) markChosen(openDD, dateMenu(su));
  setText('su-day', val(dayLabel(su.dayNo)));
  for (const b of document.querySelectorAll('.seg-btn')) if (b.dataset.media) b.setAttribute('aria-checked', String(b.dataset.media === su.media));
  show('su-letter-cell', su.media === 'camera');
  setText('su-letter', val(su.letter));
  setText('su-rollno', val(pad3(su.rollNo)));
  const wait = numbersWait(su);
  for (const b of document.querySelectorAll('.slate .step')) b.disabled = wait;
  $('su-date-btn').disabled = wait;
  const warns = [];
  const today = S.dayOf(Date.now(), P.prefs.rolloverHour);
  if (split) {
    // Each row is its own date: only a Shooting Day two dates share is said.
    if (dayConflictText(rows)) warns.push(dayConflictText(rows));
  } else if (known) {
    if (su.fileUnder && su.fileUnder !== today) warns.push('Shooting Date is not today.');
    if (dayTaken(su)) warns.push('Day' + String(su.dayNo).padStart(2, '0') + ' is already used for another date in this project.');
  }
  setText('su-date-warn', warns.join(' '));
  show('su-date-warn', warns.length > 0);

  // Destination
  const dests = $('su-dests'), used = usedPrefs(); dests.textContent = '';
  if (!P.prefs.projectsRoot) dests.appendChild(el('div', 'hint', 'No projects folder yet. Choose one in Settings.'));
  else {
    // Several rolls: the first and the last folder.
    const sp = known ? splitPreview(su, used) : null;
    for (const d of destPreview(su, used)) {
      const row = el('div', 'dest');
      row.appendChild(el('div', 'dest-role', d.role));
      const p = el('div', 'path');
      addPath(p, d.root.replace(/\/+$/, '') + '/' + (d.project || pattern) + '/');
      if (sp) {
        row.appendChild(p);
        const q = el('div', 'path');
        q.appendChild(document.createTextNode(sp.count + ' rolls: '));
        addPath(q, sp.first, 'b');
        q.appendChild(document.createTextNode(' to '));
        addPath(q, sp.last, 'b');
        row.appendChild(q);
      } else {
        addPath(p, known ? d.rel : '', 'b');
        row.appendChild(p);
      }
      if (d.hint) row.appendChild(el('div', 'hint', d.hint));
      dests.appendChild(row);
    }
    if (!P.prefs.backupRoot) dests.appendChild(el('div', 'hint', 'No backup destination set. Two copies before formatting is the norm.'));
  }
  renderStartButton();
}

// The rows of a split: date, Shooting Day with its stepper, roll name. The
// steppers are bound once on the list (bindings.js, #su-roll-list).
function renderRollRows(rows, S) {
  const ol = $('su-roll-list');
  const had = ol.contains(document.activeElement) ? document.activeElement : null;
  const keep = had ? { day: had.dataset.day, d: had.dataset.d } : null;
  ol.textContent = '';
  for (const r of rows) {
    const li = el('li', 'roll-row' + (r.dayConflict ? ' conflict' : ''));
    const when = S.displayDay(r.day);
    li.appendChild(el('span', 'rr-date', when));
    const st = el('div', 'stepper');
    for (const [d, t, what] of [['-1', '\u2212', 'Lower'], ['1', '+', 'Higher']]) {
      const b = el('button', 'step', t);
      b.type = 'button'; b.dataset.day = r.day; b.dataset.d = d;
      b.setAttribute('aria-label', what + ' Shooting Day for ' + when);
      if (d === '1') st.appendChild(el('span', 'step-val', dayLabel(r.dayNo)));
      st.appendChild(b);
    }
    li.appendChild(st);
    li.appendChild(el('span', 'rr-roll', r.roll));
    ol.appendChild(li);
  }
  // Drawn again under a click: the focus stays on the button pressed.
  if (keep) { const b = ol.querySelector('button[data-day="' + keep.day + '"][data-d="' + keep.d + '"]'); if (b) b.focus(); }
  setText('su-rolls-src', 'Numbered from the next sound roll in the project (M).');
}

function renderStartButton() {
  const su = P.su; if (!su) return;
  const reasons = (quiet) => startReasons(su, usedPrefs(), { busy: P.busy, cardGone: su.cardGone, collision: su.collision, destMissing: su.destMissing, quiet });
  const go = $('su-go');
  go.disabled = reasons(false).length > 0 || su.starting;
  // A project that is read for a moment only: what else keeps Offload off is said, and the
  // button looks as it did (bindings.js beginReading).
  const quiet = su.reading && !su.slow, why = reasons(quiet);
  su.lit = !why.length && (quiet ? su.lit : !su.starting);
  go.className = 'btn btn-primary' + (su.lit ? ' lit' : '');
  // The size of what is ticked, not of the card (bp 2026-12-07).
  const bytes = su.loaded && su.ticked.length ? selectionBytes(su) : 0;
  go.textContent = su.countdown > 0 ? 'Starting in ' + su.countdown + ' s' : 'Offload ' + (bytes ? fmtBytes(bytes) : '');
  setText('su-go-sub', su.loaded ? splitLine(su) : '');
  setText('su-close', su.countdown > 0 ? 'Cancel' : 'Close');
  // What a press was refused for stays until the next change or press (su.refused).
  setText('su-reason', why[0] || su.refused);
}

// ── Running ─────────────────────────────────────────────────────────────────
// The bar empty, the counts "-", the file and the error line empty.
function resetGauge() {
  const bar = $('rn-bar');
  bar.style.width = '0%'; bar.className = 'bar-fill';
  $('rn-bar-wrap').setAttribute('aria-valuenow', '0');
  // The four values read "-" (as fmtRate and fmtLeft do for nothing) and the file line
  // keeps its room (popover.css), so the window keeps its height between two rolls.
  for (const id of ['rn-bytes', 'rn-files', 'rn-speed', 'rn-eta']) setText(id, '-');
  for (const id of ['rn-file', 'rn-errors']) setText(id, '');
  show('rn-errors', false);
}
function renderRunning(d) {
  const run = P.run; if (!run) return;
  const cur = run.rolls[run.i] || run.rolls[0];
  setText('rn-roll', cur.roll);
  // Several rolls: which one, its date and its day.
  setText('rn-step', run.rolls.length > 1 ? 'Roll ' + (run.i + 1) + ' of ' + run.rolls.length + ', ' + window.OffloadShared.displayDay(cur.day) + ', ' + dayLabel(cur.dayNo) : '');
  const checks = !!d && isCheckPhase(d.phase);
  if (checks) { renderCheck(run, d); return; }
  // The copy is not done yet, or the check is over: the button stops the offload.
  run.checksDamage = false;
  drawCancel(run);
  if (!d) {
    setText('rn-phase', runPhaseWord(run));
    $('rn-phase').className = 'phase';
    // The reports of a finished roll are written under its full gauge. Any other
    // moment without a copy event (a roll about to start, a card being checked, a
    // Resume) starts from an empty one, so nothing of the roll before shows under
    // this roll's name.
    if (!run.reporting) resetGauge();
    return;
  }
  const reread = d.phase === 'verify' && d.pass === 'source';
  const verify = d.phase === 'verify' && !reread;
  const n = run.plan.destinations;
  const phase = d.phase === 'copy' ? 'Copying'
    : reread ? 'Re-reading card'
    : 'Verifying' + (n > 1 && Number.isFinite(d.destIndex) ? ' copy ' + (d.destIndex + 1) + ' of ' + n : '');
  const ph = $('rn-phase'); ph.textContent = phase; ph.className = 'phase' + (verify ? ' verify' : reread ? ' reread' : '');
  const g = window.OffloadShared.overallProgress(d, run.plan, run.state);
  const bar = $('rn-bar');
  bar.style.width = (g.fraction * 100).toFixed(1) + '%';
  bar.className = 'bar-fill' + (verify ? ' verify' : reread ? ' reread' : '');
  $('rn-bar-wrap').setAttribute('aria-valuenow', String(Math.floor(g.fraction * 100)));
  setText('rn-bytes', fmtBytes(g.done) + ' of ' + fmtBytes(g.total));
  setText('rn-files', d.phase === 'copy' ? (d.totalFiles - d.remainingFiles) + ' of ' + d.totalFiles : (d.copiedFiles || 0) + ' of ' + (d.totalFiles || 0) + ' checks');
  setText('rn-speed', fmtRate(d.speed));
  setText('rn-eta', fmtLeft(g.left));
  setText('rn-file', d.currentFile || '');
  const errs = d.errors || 0;
  setText('rn-errors', errs ? errs + (errs === 1 ? ' error so far.' : ' errors so far.') + ' Do not format this card.' : '');
  show('rn-errors', errs > 0);
}

// How long "Skip damage check" takes no press after it came in the place of Cancel.
const SKIP_QUIET = 600;
// The damage check goes on after the copy: its own word, the files, and a button that ends
// it. The other values read "-"; the errors so far stay as the copy left them.
function renderCheck(run, d) {
  // A stop question asked before is over: there is no copy left to stop.
  if (!run.checksDamage) {
    run.checksDamage = true; show('rn-stop', false);
    // The button said Cancel until now: a press meant for that must not skip the check.
    clearTimeout(run.skipTimer); run.skipOpen = false;
    run.skipTimer = setTimeout(() => { run.skipOpen = true; }, SKIP_QUIET);
  }
  const g = checkGauge(d, run.state.again = run.state.again || {}, Date.now());
  const ph = $('rn-phase'); ph.textContent = g.word; ph.className = 'phase';
  const bar = $('rn-bar'); bar.style.width = (g.fraction * 100).toFixed(1) + '%'; bar.className = 'bar-fill' + (d.phase === 'check-card' ? ' reread' : '');
  $('rn-bar-wrap').setAttribute('aria-valuenow', String(Math.floor(g.fraction * 100)));
  for (const id of ['rn-bytes', 'rn-speed']) setText(id, '-');
  setText('rn-files', g.files);
  setText('rn-eta', fmtLeft(g.left));
  setText('rn-file', d.currentFile || '');
  drawCancel(run);
}
// The one button of the running screen. Pressed once, the skip is under way.
function drawCancel(run) {
  setText('rn-cancel', run.checksDamage ? 'Skip damage check' : 'Cancel');
  $('rn-cancel').disabled = !!run.checksDamage && run.skipped === run.i;
}

// A button as logic.js decided it: { shown, disabled, title }.
function drawButton(id, b) { show(id, b.shown); $(id).disabled = b.disabled; $(id).title = b.title; }

// ── Done ────────────────────────────────────────────────────────────────────
// The verdict, and what the band around it is drawn as (popover.css). A result that left
// media on the card has a look of its own: its band never looks like the band of a card
// that is safe to format.
function drawVerdict(s) {
  // "damaged" wins over dates left on the card; their line stays.
  const v = $('dn-verdict'); v.textContent = s.title; v.className = 'verdict ' + s.kind;
  const left = ['verified', 'nolist', 'copied'].includes(s.kind) && s.lines.some(t => /^PARTIAL/.test(t));
  $('scr-done').dataset.kind = left ? 'partial' : s.kind;
}
// The lines of a result: the damaged files and what to do with the card in the color of
// the text, the rest in grey, the dates left on the card as a band. Under a title of
// today (Failed, Stopped) the damaged files are lines like the errors beside them.
function drawLines(ul, s) {
  const strong = s.kind === 'damaged' ? s.files : [];
  for (const t of s.lines) ul.appendChild(el('li', /^PARTIAL/.test(t) ? 'partial left' : t === s.hint ? 'file hint-card' : strong.includes(t) ? 'file' : null, t));
}
function renderDone() {
  const dn = P.done; if (!dn) return;
  const s = dn.summary;
  setText('dn-roll', s.roll);
  $('dn-roll').classList.toggle('range', !!dn.multi);
  const rb = resumeButton(dn, P.cards.some(c => c.path === dn.cardPath), P.busy);
  const resumable = rb.shown;
  drawButton('dn-resume', rb);
  drawButton('dn-eject', ejectButton(dn, P.cards.some(c => c.path === dn.cardPath)));
  $('dn-done').className = 'btn ' + (resumable ? 'btn-quiet' : 'btn-primary');
  drawAfter(dn);
  if (dn.multi) { renderDoneRun(dn); return; }
  show('dn-rolls', false);
  drawVerdict(s);
  setText('dn-lead', s.lead);
  const ul = $('dn-lines'); ul.textContent = '';
  drawLines(ul, s);
  if (dn.resume && dn.resume.why) drawNoResume(ul, dn);
  { const note = resumeNote(dn, P.cards.some(c => c.path === dn.cardPath)); if (note) ul.appendChild(el('li', null, note)); }
  setText('dn-copies', s.copies);
  const wrote = dn.results.some(r => r && !r.refused && r.destPath);
  drawSecondUsed(ul, dn, wrote);
  show('dn-finder', wrote);
  drawButton('dn-report', reportButton(dn));
}

// What comes while the result is on screen: main's answer, and why a Resume did not start.
// Under the buttons, so that none moves away from the pointer. The notes on the single
// rolls of several are there before the result is, and stand with the rolls.
function drawAfter(dn) {
  const ul = $('dn-after'), fin = (dn.multi ? dn.runFinish : dn.finish) || {}; ul.textContent = '';
  const say = (t, cls) => ul.appendChild(el('li', cls || null, t));
  if (!dn.multi) {
    for (const t of fin.errors || []) say(t, 'partial');
    for (const t of fin.notes || []) say(t);
    // Of several rolls it is one of the result's own lines (summarizeRun).
    if (dn.halt) say(dn.halt, 'partial');
  }
  if (fin.ejected) say('The card was ejected.');
  // Why main kept the card in, when it was asked to eject it.
  else if (fin.ejectError) say(fin.ejectError, 'partial');
  if (dn.refusal) say(dn.refusal, 'partial');
}

// Why a stopped roll cannot go on, and what to do then.
function drawNoResume(ul, dn) {
  ul.appendChild(el('li', 'partial', dn.resume.why));
  if (!dn.summary.lines.includes(RETRY_NOTE)) ul.appendChild(el('li', null, RETRY_NOTE));
}

// The second choice was used: said first, where the main copy is. By the answer the
// offload started with, whatever is connected now.
function drawSecondUsed(ul, dn, wrote) {
  const t = wrote ? secondUsedText(dn.run && dn.run.drive) : '';
  if (t) ul.appendChild(el('li', null, t));
}

// The done screen of an offload of several rolls: a row per roll (date, Day,
// roll, files, size, copies, state), the copy count once.
function renderDoneRun(dn) {
  const s = dn.summary;
  const S = window.OffloadShared;
  drawVerdict(s);
  setText('dn-lead', s.lead);
  const ol = $('dn-rolls'); ol.textContent = '';
  s.rows.forEach((r, i) => {
    const li = el('li', null);
    const top = el('div', 'dr-top');
    top.appendChild(el('span', 'dr-roll', r.roll));
    top.appendChild(el('span', 'dr-when', S.displayDay(r.day) + ', ' + dayLabel(r.dayNo)));
    top.appendChild(el('span', 'dr-state ' + r.kind, r.state));
    li.appendChild(top);
    const ran = r.kind !== 'none' && r.kind !== 'refused';
    if (ran) {
      const sub = el('div', 'dr-sub');
      sub.appendChild(el('span', 'dr-facts', r.files + (r.files === 1 ? ' file, ' : ' files, ') + fmtBytes(r.bytes) + ', '
        + copiesWord(r.copies)));
      const f = (dn.finishes || {})[i];
      if (f && f.reports && (f.reports.rollPdf || f.reports.rollHtml)) {
        const b = el('button', 'link-btn', 'Report'); b.type = 'button'; b.dataset.i = String(i);
        b.setAttribute('aria-label', 'Report of ' + r.roll);
        sub.appendChild(b);
      }
      li.appendChild(sub);
    }
    ol.appendChild(li);
  });
  show('dn-rolls', true);
  const ul = $('dn-lines'); ul.textContent = '';
  drawLines(ul, s);
  if (dn.resume && dn.resume.why) drawNoResume(ul, dn);
  { const note = resumeNote(dn, P.cards.some(c => c.path === dn.cardPath)); if (note) ul.appendChild(el('li', null, note)); }
  const notes = new Set();
  for (const f of Object.values(dn.finishes || {})) {
    for (const t of (f && f.errors) || []) ul.appendChild(el('li', 'partial', t));
    for (const t of (f && f.notes) || []) notes.add(t);
  }
  for (const t of notes) ul.appendChild(el('li', null, t));
  setText('dn-copies', s.copies);
  const wrote = Object.values(dn.run.outcome || {}).some(R => (R || []).some(r => r && !r.refused && r.destPath));
  drawSecondUsed(ul, dn, wrote);
  show('dn-finder', wrote);
  show('dn-report', false);
}

// ── Settings ────────────────────────────────────────────────────────────────
function renderSettings() {
  const p = P.prefs; if (!p) return;
  // Each row says why the folder picked for it was not taken.
  const refused = (key) => (P.pickRow === key ? P.pickRefused : '');
  setPath('st-root', p.projectsRoot, 'Not set');
  setText('st-root-hint', refused('projectsRoot'));
  setPath('st-root2', p.projectsRoot2, 'None');
  show('st-root2-rm', !!p.projectsRoot2);
  setText('st-root2-hint', secondHint(p, P.drive, refused('projectsRoot2')));
  setPath('st-backup', p.backupRoot, 'None');
  show('st-backup-rm', !!p.backupRoot);
  setText('st-backup-hint', refused('backupRoot'));
  const box = $('st-verify'); box.textContent = '';
  for (const l of VERIFY_LEVELS) {
    const row = el('label', 'radio');
    const r = document.createElement('input'); r.type = 'radio'; r.name = 'verify'; r.value = l.key; r.checked = levelOf(p) === l.key;
    row.appendChild(r);
    const t = el('span', null, l.label);
    t.appendChild(el('span', 'cost', l.cost));
    row.appendChild(t);
    box.appendChild(row);
  }
  $('st-md5').checked = md5On(p);
  $('st-damage').checked = damageCheckOn(p);
  $('st-auto-open').checked = !!p.autoOpen;
  $('st-auto-start').checked = !!p.autoStart;
  $('st-eject').checked = !!p.ejectAfterVerified;
  $('st-login').checked = !!P.loginItem;
  setText('st-rollover', String(p.rolloverHour).padStart(2, '0') + ':00');
  const op = $('st-operator'); if (document.activeElement !== op) { op.value = p.operator || ''; op.placeholder = p.operatorDefault || ''; }
  const role = $('st-role'); if (document.activeElement !== role) role.value = p.role || 'DIT';
  const ct = $('st-cam-tpl'); if (document.activeElement !== ct) ct.value = p.cameraTemplate;
  const sd = $('st-snd-tpl'); if (document.activeElement !== sd) sd.value = p.soundTemplate;
}

// The height main gives the window: the panel's natural height. main caps it
// to the screen, and the page scrolls past that.
function reportHeight() {
  const e = $('panel');
  if (e) window.ingesto.popoverResize(Math.ceil(e.getBoundingClientRect().height));
}
