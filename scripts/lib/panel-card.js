// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// A card on the panel's page (panel-page.js), for the page's tests: a sound card and a
// camera card of three dates, a project of three days, main's answers, and the presses.
'use strict';
const PP = require('./panel-page');

const SND = { name: 'SND', label: 'SND', path: '/Volumes/SND', fsType: 'sdcard', camera: { brand: 'ZOOM', model: 'F6', audio: true } };
const CAM = { name: 'CAM', label: 'CAM', path: '/Volumes/CAM', fsType: 'sdcard', camera: { brand: 'Sony', model: 'FX3' } };
const D = (day, n) => ({ day, files: n, bytes: 100 * n, mediaFiles: n, side: { files: 0, bytes: 0 } });
const CARD_DAYS = { days: [D('2026-12-19', 2), D('2026-12-21', 2), D('2026-12-22', 2)], nonMedia: { files: 0, bytes: 0 }, shared: { files: 0, bytes: 0 },
  total: { files: 6, bytes: 600 }, latestDay: '2026-12-22', oldestDay: '2026-12-19', print: 'print-A' };
const PROJECT = { exists: true, path: '/Volumes/RAID/Projects/NIGHT_MARKET', backupPath: '/Volumes/BACKUP/Projects/NIGHT_MARKET', days: { '2026-12-16': 1, '2026-12-18': 2, '2026-12-19': 3 }, byLetter: { S: 2 }, cameras: {} };
const OK_RESULT = (o) => Object.assign({ success: true, canceled: false, errors: 0, errorList: [], destPath: '/Volumes/RAID/Projects/NIGHT_MARKET/x', totalFiles: 2, totalBytes: 200, skippedFiles: 0, relFolder: 'x' }, o || {});
const prefsAnswer = (o) => async () => Object.assign({ projectsRoot: '/Volumes/RAID/Projects', backupRoot: '/Volumes/BACKUP/Projects', verifyLevel: 'verify', rolloverHour: 4, role: 'DIT',
  operator: '', operatorDefault: 'bp', autoOpen: true, lastProject: 'NIGHT_MARKET', cameraTemplate: '{shootdate}_Day{day}/Camera_Media/{cam}_CAM/{roll}', soundTemplate: '{shootdate}_Day{day}/Sound_Media/{roll}' }, o || {});

// A page with a sound card in its setup, over a project of three days, picked from the menu.
// pick: false leaves the setup as a card finds it, with a new project.
async function withSetup(over) {
  const o = over || {};
  const page = await PP.load({ api: Object.assign({
    offloadPrefsLoad: prefsAnswer(),
    projectsList: async () => [{ name: 'NIGHT_MARKET' }],
    projectState: async (name) => (name === 'OTHER_NEW' ? { exists: false, days: {}, byLetter: {}, cameras: {} } : (o.project || PROJECT)),
    projectCardCheck: async () => o.check || { perDay: {}, skipKeysByDay: {}, totalIngested: 0 },
    cardFacts: async () => ({ bytes: 600, files: 6 }),
    cardDays: async () => CARD_DAYS,
    checkPaths: async (l) => l.map(() => ({ ok: true })),
    checkRollCollision: async () => null,
    diskFree: async () => ({ free: 1e15 }),
  }, o.api || {}) });
  page.events.onCardInserted(o.card || SND);
  await page.settle(250);
  if (o.pick !== false) await pickLast(page);
  return page;
}
const su = (page) => page.get('P').su;
const dayClick = (page, day, mods) => page.fire('#su-days', 'click', Object.assign({}, mods, { target: { closest: () => ({ querySelector: () => ({ dataset: { day }, disabled: false }) }) } }));
const step = (page, what, d) => { Object.assign(page.sel('.step').dataset, { step: what, d: String(d) }); page.fire('.step', 'click'); };
const plan = (page) => page.get('rollsOf')(su(page)).map(r => r.day.slice(8) + ':Day' + r.dayNo).join(' ');
const pickDate = (page, label) => {
  page.fire('#su-date-btn', 'click');
  const list = page.el('su-date-list');
  const li = list.children.slice().reverse().find(c => c.children[0] && c.children[0].textContent === label);
  li.listeners.click[0]({ stopPropagation() {} });
};

const seg = (page, m) => { page.sel('.seg-btn').dataset.media = m; page.fire('.seg-btn', 'click'); };
const held = () => { const h = {}; h.p = new Promise(r => { h.release = r; }); return h; };
// What the result says, above the buttons and under them (scripts/test-panel-result.js has which is where).
const lines = (page) => ['dn-lines', 'dn-after'].flatMap(id => page.el(id).children.map(c => c.textContent));
// The cards of the open offloads, as main was told one after the other: "SND, SND+CAM, -".
const opened = (page) => page.calledWith('popoverRun').map(c => c.args[0].map(p => p.split('/').pop()).join('+') || '-').join();
const ANSWER = (o) => Object.assign({ verified: true, reports: {}, errors: [], notes: [], ejected: false, ejectError: null }, o || {});
const STOPPED = () => OK_RESULT({ success: false, canceled: true, resumable: true, relFolder: '20261221_Day04/Sound_Media/S004' });
// A copy that runs until Stop is really pressed (cancelCopy), as the engine's does.
const stoppable = () => { let end; const p = new Promise(r => { end = r; }); return { copy: () => p.then(() => [STOPPED(), STOPPED()]), cancelCopy: async () => end() }; };
const one = (page) => { dayClick(page, '2026-12-19'); dayClick(page, '2026-12-22'); };   // 21 Dec alone: one roll
const row = (page, day, d) => page.fire('#su-roll-list', 'click', { target: { closest: () => ({ dataset: { day, d: String(d) } }) } });
const pickProject = (page, name) => {
  page.fire('#su-project-btn', 'click');
  page.el('su-project-list').children.find(li => li.children[0].textContent === name).listeners.click[0]({ stopPropagation() {} });
};
// Every card starts with a new project: the last one used is picked as the operator does it.
// Nothing is done where it is not in the menu, or a project is on screen already.
async function pickLast(page, ms) {
  const P = page.get('P'), last = P.projects.find(p => p.name === P.prefs.lastProject);
  if (!last || P.screen !== 'setup' || !P.su || P.su.projectMode !== 'new' || P.su.projectTouched) return;
  pickProject(page, last.name); await page.settle(ms || 50);
}
// The setup as every card finds it: a new project without a name, and nothing to press.
const isNew = (page) => { const s = page.get('P').su; return !!s && s.projectMode === 'new' && s.projectName === '' && page.el('su-project-text').textContent === 'New project' && page.el('su-go').disabled && page.el('su-reason').textContent === 'Name the project.'; };
const REFUSED = () => ({ refused: true, refusalCode: 'OF-E2', errorList: [{ error: 'Fewer recordings than expected.' }] });

module.exports = { PP, SND, CAM, D, CARD_DAYS, PROJECT, OK_RESULT, prefsAnswer, withSetup, su, dayClick, step, plan, pickDate, seg, held, lines, opened, ANSWER, STOPPED, stoppable, one, row, pickProject, pickLast, isNew, REFUSED };
