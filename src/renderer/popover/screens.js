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
function show(id, on) { const e = $(id); if (e) e.hidden = !on; }

const TITLES = { idle: 'Offload', setup: 'Offload', running: 'Offloading', done: 'Offload', settings: 'Settings' };
function showScreen(name) {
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
    row.appendChild(main);
    row.appendChild(el('span', 'card-go', 'Set up'));
    list.appendChild(row);
  }
}

// ── Setup ───────────────────────────────────────────────────────────────────
function renderSetup() {
  const su = P.su; if (!su) return;
  const S = Object.assign({}, window.IngestoShared, window.OffloadShared);
  setText('su-card-name', su.card.label || su.card.name);
  const facts = $('su-card-facts'); facts.textContent = '';
  const f = su.facts;
  const items = [protocolLabel(su.card),
    f ? f.files + (f.files === 1 ? ' file' : ' files') : '',
    fmtBytes(f ? f.bytes : (su.card.usedSize || su.card.totalSize)),
    f && Number.isFinite(f.clips) ? f.clips + (f.clips === 1 ? ' clip' : ' clips') : '',
    cameraLabel(su.card.camera)];
  for (const t of items.filter(Boolean)) facts.appendChild(el('span', null, t));

  // Project
  const existing = su.projectMode === 'existing';
  setText('su-project-text', existing ? su.projectName : 'New project');
  show('su-new', !existing);
  if (!existing) {
    for (const [id, v] of [['su-new-date', su.newDate], ['su-new-client', su.newClient], ['su-new-title', su.newTitle]]) {
      const e = $(id); if (document.activeElement !== e) e.value = v || '';
    }
    // The folder name as it will be made; the parts not filled yet show
    // their pattern, dimmed.
    const pv = $('su-project-preview'); pv.textContent = '';
    const S = Object.assign({}, window.OffloadShared);
    const parts = [[su.newDate || 'YYYY-MM-DD', !su.newDate], [S.cleanProjectName(su.newClient).toUpperCase() || 'CLIENT', !S.cleanProjectName(su.newClient)],
      [S.cleanProjectName(su.newTitle).toUpperCase() || 'PROJECT', !S.cleanProjectName(su.newTitle)]];
    parts.forEach(([t, dim], i) => { if (i) pv.appendChild(document.createTextNode('_')); pv.appendChild(el('span', dim ? 'dim' : null, t)); });
  }
  let hint = '';
  if (!existing && su.projectExists) hint = 'A project with this name already exists; the roll goes into it.';
  setText('su-project-hint', hint);

  // Dates
  const box = $('su-days'); box.textContent = '';
  const days = su.allDays;
  const check = (su.check && su.check.perDay) || {};
  if (days.length === 0) box.appendChild(el('div', 'hint', su.days ? 'No picture or sound files on this card.' : 'Reading the card...'));
  for (const d of days) {
    const row = el('label', 'day');
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.dataset.day = d.day;
    cb.checked = su.ticked.includes(d.day);
    if (days.length === 1) cb.disabled = true;
    row.appendChild(cb);
    const m = el('div', 'day-main');
    m.appendChild(el('div', 'day-name', S.displayDay(d.day)));
    m.appendChild(el('div', 'day-facts', d.files + (d.files === 1 ? ' file, ' : ' files, ') + fmtBytes(d.bytes)));
    const c = check[d.day];
    if (c && c.ingested > 0) {
      const where = (c.rolls || []).map(r => r.roll + (r.dayFolder ? ' (' + r.dayFolder + ')' : '')).join(', ');
      m.appendChild(el('div', 'day-done', c.ingested + ' of ' + c.media + ' files already offloaded' + (where ? ' as ' + where : '')));
    }
    row.appendChild(m);
    box.appendChild(row);
  }
  // bp 2026-12-07: no notes under the dates (non-media count, PARTIAL warning,
  // click hints). PARTIAL is still said on the Done screen and in the reports.
  const someIngested = su.ticked.some(d => check[d] && check[d].ingested > 0);
  show('su-only-new-row', someIngested);
  $('su-only-new').checked = !!su.onlyNew;

  // Slate
  setText('su-roll', rollName(su) || '-');
  setText('su-roll-src', su.rollSource === 'A' ? 'From the card name ' + su.reel + ' (A)' : 'Next roll for this camera in the project (M)');
  setText('su-date-text', su.fileUnder ? S.displayDay(su.fileUnder) : '-');
  setText('su-day', 'Day' + String(su.dayNo).padStart(2, '0'));
  for (const b of document.querySelectorAll('.seg-btn')) b.setAttribute('aria-checked', String(b.dataset.media === su.media));
  show('su-letter-cell', su.media === 'camera');
  setText('su-letter', su.letter);
  setText('su-rollno', String(su.rollNo).padStart(3, '0'));
  const warns = [];
  const today = S.dayOf(Date.now(), P.prefs.rolloverHour);
  if (su.fileUnder && su.fileUnder !== today) warns.push('Shooting Date is not today.');
  if (su.dayConflict) warns.push('Day' + String(su.dayNo).padStart(2, '0') + ' is already used for another date in this project.');
  setText('su-date-warn', warns.join(' '));
  show('su-date-warn', warns.length > 0);

  // Destination
  const dests = $('su-dests'); dests.textContent = '';
  if (!P.prefs.projectsRoot) dests.appendChild(el('div', 'hint', 'No projects folder yet. Choose one in Settings.'));
  else {
    for (const d of destPreview(su, P.prefs)) {
      const row = el('div', 'dest');
      row.appendChild(el('div', 'dest-role', d.role));
      const p = el('div', 'path');
      p.appendChild(document.createTextNode(d.root.replace(/\/+$/, '') + '/' + d.project + '/'));
      p.appendChild(el('b', null, d.rel));
      row.appendChild(p);
      dests.appendChild(row);
    }
    if (!P.prefs.backupRoot) dests.appendChild(el('div', 'hint', 'No backup destination set. Two copies before formatting is the norm.'));
  }
  renderStartButton();
}

function renderStartButton() {
  const su = P.su; if (!su) return;
  const why = startReasons(su, P.prefs, { busy: P.busy, cardGone: su.cardGone, collision: su.collision, destMissing: su.destMissing });
  const go = $('su-go');
  go.disabled = why.length > 0;
  const bytes = su.facts ? su.facts.bytes : 0;
  go.textContent = su.countdown > 0 ? 'Starting in ' + su.countdown + ' s' : 'Offload ' + (bytes ? fmtBytes(bytes) : '');
  setText('su-close', su.countdown > 0 ? 'Cancel' : 'Close');
  setText('su-reason', why[0] || '');
}

// ── Running ─────────────────────────────────────────────────────────────────
function renderRunning(d) {
  const run = P.run; if (!run) return;
  setText('rn-roll', rollName(run.su));
  if (!d) { setText('rn-phase', 'Starting'); return; }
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
  setText('rn-eta', fmtLeft(d.eta));
  setText('rn-file', d.currentFile || '');
  const errs = d.errors || 0;
  setText('rn-errors', errs ? errs + (errs === 1 ? ' error so far.' : ' errors so far.') + ' Do not format this card.' : '');
  show('rn-errors', errs > 0);
}

// ── Done ────────────────────────────────────────────────────────────────────
function renderDone() {
  const dn = P.done; if (!dn) return;
  const s = dn.summary;
  setText('dn-roll', s.roll);
  const v = $('dn-verdict'); v.textContent = s.title; v.className = 'verdict ' + s.kind;
  setText('dn-lead', s.lead);
  const ul = $('dn-lines'); ul.textContent = '';
  for (const t of s.lines) ul.appendChild(el('li', /^PARTIAL/.test(t) ? 'partial' : null, t));
  const fin = dn.finish || {};
  if (fin.errors && fin.errors.length) for (const t of fin.errors) ul.appendChild(el('li', 'partial', t));
  if (fin.notes && fin.notes.length) for (const t of fin.notes) ul.appendChild(el('li', null, t));
  if (fin.ejected) ul.appendChild(el('li', null, 'The card was ejected.'));
  setText('dn-copies', s.copies);
  const wrote = dn.results.some(r => r && !r.refused && r.destPath);
  show('dn-finder', wrote);
  show('dn-report', !!(fin.reports && (fin.reports.rollPdf || fin.reports.rollHtml)));
  show('dn-eject', !fin.ejected && P.cards.some(c => c.path === dn.cardPath));
}

// ── Settings ────────────────────────────────────────────────────────────────
function renderSettings() {
  const p = P.prefs; if (!p) return;
  setText('st-root', p.projectsRoot || 'Not set');
  setText('st-backup', p.backupRoot || 'None');
  show('st-backup-rm', !!p.backupRoot);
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
