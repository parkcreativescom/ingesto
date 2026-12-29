#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Which folder the main copy goes to (src/main/main-drive.js, PLAN section 12): the
// state of a folder and the choice between two, with stand-ins for the disk.
//
//   node scripts/test-main-drive.js
//
'use strict';
const M = require('../src/main/main-drive');
const Prefs = require('../src/main/offload-prefs');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

const RAID = '/Volumes/RAID/FOOTAGE', SHUTTLE = '/Volumes/SHUTTLE/FOOTAGE', BACKUP = '/Volumes/BACKUP/FOOTAGE';
const settings = (o) => Object.assign({ projectsRoot: RAID, projectsRoot2: SHUTTLE, backupRoot: BACKUP }, o || {});
const no = (code) => Object.assign(new Error(code), { code });
const DIR = (dev) => ({ dev, isDirectory: () => true, isSymbolicLink: () => false });
const LINK = { dev: 1, isDirectory: () => false, isSymbolicLink: () => true };
const FILE = { dev: 2, isDirectory: () => false, isSymbolicLink: () => false };
// The deadlines of the app do not keep a process alive; without this, a look that never
// answers would end the test early, and in silence.
setInterval(() => {}, 1000);
const never = () => new Promise(() => {});
// A disk: { path: a stat, 'an error code' or a function }. '/' is device 1, a drive any other.
let n = 0;
function on(world, o) {
  const asked = [], get = (how) => async (p) => {
    asked.push(how + ' ' + p);
    const x = p === '/' ? DIR(1) : world[p] === undefined ? 'ENOENT' : world[p];
    if (typeof x === 'function') return x();
    if (typeof x === 'string') throw no(x);
    return x;
  };
  // A path of its own per case: a look that never answers stays under way for ever.
  return Object.assign(M.decider(Object.assign({ lstat: get('lstat'), stat: get('stat'), ms: 60, isCard: () => false }, o || {})), { asked, world });
}
const drive = (name, folder) => ({ ['/Volumes/' + name]: DIR(2), ['/Volumes/' + name + '/FOOTAGE']: folder === undefined ? DIR(2) : folder });
const own = (p) => p.replace(/^\/Volumes\/([^/]+)/, '/Volumes/$1' + (++n));

(async () => {
  console.log('\nthe choice between the two folders');
  const NOF = 'RAID is connected, but the folder FOOTAGE is not on it. Choose the projects folder again in Settings.';
  const first = { here: drive('RAID'), nofolder: drive('RAID', 'ENOENT'), away: {} };
  const second = { here: drive('SHUTTLE'), nofolder: drive('SHUTTLE', 'ENOENT'), away: {} };
  const TABLE = [
    ['here', 'here', RAID, 1, ''], ['here', 'nofolder', RAID, 1, ''], ['here', 'away', RAID, 1, ''],
    ['nofolder', 'here', '', 0, NOF], ['nofolder', 'nofolder', '', 0, NOF], ['nofolder', 'away', '', 0, NOF],
    ['away', 'here', SHUTTLE, 2, ''],
    ['away', 'away', '', 0, 'Neither RAID nor SHUTTLE is connected.'],
    ['away', 'nofolder', '', 0, 'RAID is not connected, and the second choice FOOTAGE was not found.'],
  ];
  for (const [a, b, folder, choice, refused] of TABLE) {
    const d = await on(Object.assign({}, first[a], second[b])).decide(settings());
    ok(d.first.state === a && d.second.state === b && d.folder === folder && d.choice === choice && d.refused === refused,
      a + ' / ' + b + ': ' + (folder || 'nothing starts, "' + d.refused + '"'));
    ok(d.first.name === 'RAID' && d.second.name === 'SHUTTLE', '  and both drives are named');
  }
  for (const [why, o] of [['not set', { projectsRoot2: '' }], ['the first folder', { projectsRoot2: '/Volumes/raid/FOOTAGE/' }], ['the backup folder', { projectsRoot2: BACKUP + '/' }], ['set without a first', { projectsRoot: '' }]]) {
    const D = on({});
    ok(await D.decide(settings(o)) === null && await D.last(settings(o)) === null && D.asked.length === 0, 'a second choice that is ' + why + ': no answer, and no drive is asked');
  }

  console.log('\nthe state of one folder');
  const one = async (world, o, p) => { const D = on(Object.assign(drive('SHUTTLE'), world), o); const d = await D.decide(settings(p)); return Object.assign({ D, d }, d.first); };
  let r = await one({ '/Volumes/RAID': DIR(1), [RAID]: DIR(1) });
  ok(r.state === 'away' && r.d.choice === 2, 'a plain folder left behind under /Volumes, on the Mac\'s own disk: away');
  ok(!r.D.asked.includes('stat ' + RAID), 'and what is in it is not looked at');
  r = await one({ '/Volumes/RAID': 'ENOTDIR' });
  ok(r.state === 'away', 'ENOTDIR for the volume: away');
  r = await one({ '/Volumes/RAID': DIR(2), [RAID]: 'ENOTDIR' });
  ok(r.state === 'nofolder', 'ENOTDIR for the folder: nofolder');
  r = await one({ '/Volumes/RAID': DIR(2), [RAID]: FILE });
  ok(r.state === 'nofolder', 'a file of that name is not the folder');
  const HD = '/Volumes/Macintosh HD/Users/FOOTAGE';
  r = await one({ '/Volumes/Macintosh HD': LINK, [HD]: DIR(1) }, {}, { projectsRoot: HD });
  ok(r.state === 'here' && r.mac === true && r.name === 'this Mac' && r.d.folder === HD, 'the link of the Mac\'s own disk: this Mac, here');
  r = await one({ '/Volumes/Macintosh HD': LINK }, {}, { projectsRoot: HD });
  ok(r.state === 'nofolder' && r.d.refused === 'The projects folder FOOTAGE is not on this Mac. Choose the projects folder again in Settings.', 'its folder gone: "' + r.d.refused + '"');
  r = await one({ '/Users/x/FOOTAGE': DIR(1) }, {}, { projectsRoot: '/Users/x/FOOTAGE' });
  ok(r.state === 'here' && r.mac && r.d.choice === 1 && !r.D.asked.includes('lstat /Volumes'), 'a folder on this Mac: here when it exists');
  r = await one({}, {}, { projectsRoot: '/Users/x/FOOTAGE' });
  ok(r.state === 'nofolder' && r.d.choice === 0, 'and nofolder when it does not: never the second');

  console.log('\na drive that is slow, or refuses the question, is connected');
  for (const [what, x] of [['does not answer', never], ['refuses (EACCES)', 'EACCES'], ['refuses (EPERM)', 'EPERM']]) {
    let F = own(RAID);
    r = await one({ [F.replace('/FOOTAGE', '')]: x, [F]: x }, {}, { projectsRoot: F });
    ok(r.state === 'here' && r.answered === false && r.d.choice === 1 && r.d.folder === F, 'the drive of the first choice ' + what + ': the first, never the second');
    F = own(RAID);
    r = await one({ [F.replace('/FOOTAGE', '')]: DIR(2), [F]: x }, {}, { projectsRoot: F });
    ok(r.state === 'here' && r.d.choice === 1, 'its folder ' + what + ': the same');
    F = own(RAID);
    r = await one({ [F.replace('/FOOTAGE', '')]: x, [F]: 'ENOENT' }, {}, { projectsRoot: F });
    ok(r.state === 'nofolder', 'the drive ' + what + ', the folder is clearly not there: nofolder');
  }
  {
    const F = own(RAID), D = on(Object.assign({ [F.replace('/FOOTAGE', '')]: never, [F]: never }, drive('SHUTTLE')));
    await D.decide(settings({ projectsRoot: F }));
    const t = Date.now(), again = await D.decide(settings({ projectsRoot: F }));
    ok(again.choice === 1 && Date.now() - t < 5000 && D.asked.filter(x => x === 'stat ' + F).length === 1, 'asked again while the first look still hangs: the first, and no second call on that drive');
    // The volume list's own look at the same paths hangs: the drive question has keys of its own.
    const IO = require('../src/main/io-deadline'), G = own(RAID), top = G.replace('/FOOTAGE', '');
    for (const p of [top, G]) for (const k of ['stat:', 'lstat:']) IO.settleWithin(k + p, never, 5);
    const free = await on({ [top]: DIR(2), [G]: DIR(2) }).decide(settings({ projectsRoot: G }));
    ok(free.first.state === 'here' && free.first.answered === true, 'another look at the same paths is under way: this one asks for itself');
    const S = own(SHUTTLE), E = on(Object.assign({ [S.replace('/FOOTAGE', '')]: never, [S]: never }, drive('RAID')));
    const d = await E.decide(settings({ projectsRoot2: S }));
    ok(d.choice === 1 && d.second.state === 'here' && d.second.answered === false && M.readable(d).map(x => x.folder).join() === RAID, 'the second does not answer, the first is in use: connected, but not to be read');
    const e = await on(Object.assign({}, drive('RAID'), drive('SHUTTLE'))).decide(settings());
    ok(M.readable(e).length === 2, 'both answer: both may be read');
    ok(M.readable(again).map(x => x.folder).join() === [F, SHUTTLE].join(), 'the one in use is read as it always was');
  }

  console.log('\na drive\'s top level');
  {
    const TOP = '/Volumes/Untitled', cards = [];
    r = await one({ [TOP]: DIR(2) }, { isCard: (f) => { cards.push(f); return true; } }, { projectsRoot: TOP });
    ok(r.state === 'away' && r.d.choice === 2 && cards.join() === TOP, 'a card is mounted under the drive\'s name: away');
    r = await one({ [TOP]: DIR(2) }, {}, { projectsRoot: TOP });
    ok(r.state === 'here' && r.d.folder === TOP, 'the drive itself: here');
    const HUNG = own(TOP); let asked = 0;
    r = await one({ [HUNG]: never }, { isCard: () => { asked++; return true; } }, { projectsRoot: HUNG });
    ok(r.state === 'here' && asked === 0, 'a volume that does not answer: here, and it is not read to see whether it is a card');
    // Two kinds of volume that are listed as a card, at the place of either choice (brief 7b, Q1).
    const A = '/Volumes/RAID', B = '/Volumes/SHUTTLE', tops = { projectsRoot: A, projectsRoot2: B };
    const like = (what, f) => 'The ' + what + ' ' + f + ' looks like a card, so nothing is written there. If it is your drive, choose a folder on it in Settings, not the drive itself.';
    const NONE = 'Neither RAID nor SHUTTLE is connected.';
    // What is mounted there: a drive, a card for sure, what only looks like one, nothing.
    for (const [a, b, folder, refused] of [
      ['drive', 'like', A, ''], ['drive', 'card', A, ''],
      ['like', 'drive', '', like('projects folder', A)], ['like', 'like', '', like('projects folder', A)], ['like', 'card', '', like('projects folder', A)], ['like', '', '', like('projects folder', A)],
      ['card', 'drive', B, ''], ['card', 'like', '', like('second choice', B)], ['card', 'card', '', NONE], ['card', '', '', NONE],
      ['', 'like', '', like('second choice', B)], ['', 'card', '', NONE]]) {
      const w = {}; if (a) w[A] = DIR(2); if (b) w[B] = DIR(2);
      const d = await on(w, { isCard: (f) => { const k = f === A ? a : b; return k === 'drive' ? '' : k; } }).decide(settings(tops));
      ok(d.folder === folder && d.refused === refused && M.readable(d).every(x => (x.folder === A ? a : b) === 'drive'), (a || 'nothing') + ' / ' + (b || 'nothing') + ': ' + (folder || '"' + d.refused + '"'));
    }
    asked = 0; await one(drive('RAID'), { isCard: () => { asked++; return true; } });
    ok(asked === 0, 'a folder below the top level: the question is not asked');
  }

  console.log('\nthe first drive mounted under another name, beside a folder left behind (7b, Q8)');
  {
    const AS = 'RAID is connected as RAID 1, so its folder is not where Settings has it. Restart the Mac.', ONE = '/Volumes/RAID 1', left = { '/Volumes/RAID': DIR(1) };
    const at = async (w, o, p) => on(Object.assign(drive('SHUTTLE'), w), o).decide(settings(p)), second = (d) => d.choice === 2 && d.refused === '', none = (d) => d.choice === 0 && d.refused === AS;
    ok(none(await at(Object.assign({ [ONE]: DIR(2) }, left))), 'the folder left behind and RAID 1 mounted: nothing starts, "' + AS + '"');
    ok(none(await at(Object.assign({ [ONE]: DIR(2) }, left), {}, { projectsRoot: '/Volumes/RAID' })), 'the same when the setting is the top level');
    ok(none(await at(Object.assign({ [ONE]: 'EACCES' }, left))), 'RAID 1 there and refusing the question: connected as well');
    ok(second(await at(left)) && second(await at(Object.assign({ [ONE]: DIR(1) }, left))) && second(await at(Object.assign({ [ONE]: LINK }, left))), 'no RAID 1, or a plain folder or a link of that name: the second choice');
    ok(second(await at({ [ONE]: DIR(2) })), 'RAID 1 mounted and nothing at the place of RAID: another drive, the second choice');
    ok(second(await at(Object.assign({ [ONE]: DIR(2) }, left), { isCard: (f) => (f === ONE ? 'card' : '') })), 'RAID 1 is a card of that name: the second choice');
    ok(none(await at(Object.assign({ [ONE]: DIR(2) }, left), { isCard: (f) => (f === ONE ? 'like' : '') })), 'RAID 1 only looks like a card: it can be the drive, nothing starts');
    // 7d, T2: a card for sure has the drive's name, and the drive went beside it.
    const T = { projectsRoot: '/Volumes/RAID' }, sure = (...p) => ({ isCard: (f) => (p.includes(f) ? 'card' : '') }), both = (x) => Object.assign({ '/Volumes/RAID': DIR(2) }, x === undefined ? {} : { [ONE]: x });
    const CARD = 'RAID is connected as RAID 1, because a card has its name. Eject both, then plug in the drive first.', eject = (x) => x.choice === 0 && x.refused === CARD;
    ok(eject(await at(both(DIR(3)), sure('/Volumes/RAID'), T)), 'a card at the name of the drive and the drive as RAID 1: nothing starts, "' + CARD + '"');
    ok(eject(await at(both('EACCES'), sure('/Volumes/RAID'), T)) && eject(await at(both(DIR(3)), { isCard: (f) => (f === ONE ? 'like' : 'card') }, T)), 'the same when RAID 1 refuses the question, or only looks like a card');
    ok(second(await at(both(), sure('/Volumes/RAID'), T)) && second(await at(both(LINK), sure('/Volumes/RAID'), T)) && second(await at(both(Object.assign({}, LINK, { dev: 5 })), sure('/Volumes/RAID'), T)) && second(await at(both(DIR(1)), sure('/Volumes/RAID'), T)) && second(await at(both(DIR(3)), sure('/Volumes/RAID', ONE), T)), 'no RAID 1, a link or a plain folder of that name, or a second card for sure: the second choice');
    // 7f, V3: the same when the setting is a folder on the drive, and the folder is not there.
    const NOF = 'RAID is connected, but the folder FOOTAGE is not on it. Choose the projects folder again in Settings.', gone = (x) => x.choice === 0 && x.refused === NOF;
    ok(second(await at(both(), sure('/Volumes/RAID'))) && second(await at(Object.assign({ [RAID]: FILE }, both()), sure('/Volumes/RAID'))), 'a folder on the drive is the setting, a card has the drive\'s name: the drive is away, the second choice');
    ok(eject(await at(both(DIR(3)), sure('/Volumes/RAID'))) && eject(await at(both('EACCES'), sure('/Volumes/RAID'))), 'and the drive as RAID 1: nothing starts, the same words');
    ok(second(await at(both(LINK), sure('/Volumes/RAID'))) && second(await at(both(DIR(1)), sure('/Volumes/RAID'))) && second(await at(both(DIR(3)), sure('/Volumes/RAID', ONE))), 'RAID 1 is a link, a plain folder or a second card: the second choice');
    ok(gone(await at(both(), { isCard: () => 'like' })) && gone(await at(both(DIR(3)), { isCard: () => 'like' })) && gone(await at(both(DIR(3)))), 'what is there only looks like a card, or is a drive: "' + NOF + '"');
    let asked = 0; const there = await at(Object.assign({ [ONE]: DIR(3) }, drive('RAID')), { isCard: () => { asked++; return 'card'; } });
    ok(there.choice === 1 && asked === 0, 'the folder is there: the first choice, and the question is not asked');
    const F = own(RAID); asked = 0; const mute = await at({ [F.replace('/FOOTAGE', '')]: never, [F]: 'ENOENT' }, { isCard: () => { asked++; return 'card'; } }, { projectsRoot: F });
    ok(mute.first.state === 'nofolder' && asked === 0, 'the volume does not answer: it is not read to see whether it is a card');
    const d = await on(Object.assign({ '/Volumes/SHUTTLE': DIR(1), '/Volumes/SHUTTLE 1': DIR(2) })).decide(settings());
    ok(d.refused === 'Neither RAID nor SHUTTLE is connected.', 'the second choice: as before');
  }

  console.log('\nboth folders on one drive');
  {
    const p = { projectsRoot: '/Volumes/RAID/A', projectsRoot2: '/Volumes/RAID/B' };
    let D = on({}), d = await D.decide(settings(p));
    ok(d.first.state === 'away' && d.second.state === 'away' && d.refused === 'RAID is not connected.' && D.asked.filter(x => x === 'lstat /Volumes/RAID').length === 1, 'away: the drive is asked once, and named once');
    D = on({ '/Volumes/RAID': DIR(2), '/Volumes/RAID/B': DIR(2) }); d = await D.decide(settings(p));
    ok(d.choice === 0 && /the folder A is not on it/.test(d.refused), 'there without the first folder: nothing, never the second');
  }

  console.log('\none decision at a time');
  {
    // The folder of a drive can be there a moment before its volume is.
    const w = Object.assign({ '/Volumes/RAID': DIR(1) }, drive('SHUTTLE')), D = on(w);
    const a = await D.decide(settings()); Object.assign(w, drive('RAID'));
    const b = await D.decide(settings());
    ok(a.choice === 2 && b.choice === 1 && a.key !== b.key, 'the mount point first, the volume a moment later: away, then here at the next look');
    ok((await D.decide(settings())).key === b.key, 'nothing has changed: the same key');
  }
  {
    // A decision held open, the drive appears, two more callers.
    let let1; const gate = new Promise(res => { let1 = res; });
    const w = drive('SHUTTLE'); w['/Volumes/SHUTTLE'] = () => gate.then(() => DIR(2));
    const D = on(w, { ms: 5000 }), one = D.decide(settings());
    await new Promise(res => setTimeout(res, 20));
    Object.assign(w, drive('RAID'));
    const two = D.decide(settings()), three = D.decide(settings());
    await new Promise(res => setTimeout(res, 20));
    ok(D.asked.filter(x => x === 'lstat /Volumes/RAID').length === 1, 'while one runs, no second one starts');
    let1();
    const [x, y, z] = await Promise.all([one, two, three]);
    ok(x.choice === 2 && y.choice === 1 && z === y, 'the first looked before the drive was there; the two who came later get "first"');
    ok(D.asked.filter(q => q === 'lstat /Volumes/RAID').length === 2, 'and the disk was asked once for the two of them');
    ok(await D.last(settings()) === y && D.asked.filter(q => q === 'lstat /Volumes/RAID').length === 2, 'last() gives that answer without asking');
    const other = settings({ projectsRoot: '/Volumes/NEW/FOOTAGE' });
    const [p, q] = await Promise.all([D.decide(settings()), D.decide(other)]);
    ok(p.first.folder === RAID && q.first.folder === other.projectsRoot, 'the settings changed meanwhile: each answer is for its own folders');
    ok((await D.last(settings())).first.folder === RAID, 'and last() never answers for other folders');
  }

  console.log('\nthe setting');
  {
    ok(Prefs.DEFAULTS.projectsRoot2 === '' && Prefs.clean({ projectsRoot: '/a' }).projectsRoot2 === '', 'an old settings file: none');
    ok(Prefs.clean({ projectsRoot2: '/b' }).projectsRoot2 === '/b' && Prefs.clean({ projectsRoot2: 'b' }).projectsRoot2 === '' && Prefs.clean({ projectsRoot2: 7 }, { projectsRoot2: '/c' }).projectsRoot2 === '/c', 'a full path only; anything else keeps what was there');
    ok(Prefs.clean({ projectsRoot2: '' }, { projectsRoot2: '/c' }).projectsRoot2 === '', 'and it can be removed');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
