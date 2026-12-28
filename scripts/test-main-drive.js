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
    asked = 0; await one(drive('RAID'), { isCard: () => { asked++; return true; } });
    ok(asked === 0, 'a folder below the top level: the question is not asked');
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
