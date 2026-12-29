#!/usr/bin/env node
// The four copy modes are named and drawn in several places, and those places
// used to disagree: SIZE CHECK wore the green that means "verified" on its
// COPY MODE badge while the end-of-ingest window painted it orange.
//
// Offload (bp 2026-12-29): a mode wears no color of a result at all. Its badge
// says how much is checked: the fuller, the more.
//
//   FAST        outline only     no check
//   SIZE CHECK  --hover          partial check (sizes)
//   SECURE      --pick           contents verified
//   PRO         --act, --on-act  verified, with checksum lists
//
// One badge class per mode, used everywhere; this suite pins the class, the
// name and the tokens together, from the real CSS and the real tables.
//
//   node scripts/test-mode-palette.js
//
const REND = require('./lib/source').RENDERER;

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

// The badges, once. Every check below reads back to this table.
const WANT = {
  fast:   { badge: 'bf', name: 'FAST',       token: '--m-fast',   type: 'var(--text)',   fill: 'transparent',  sel: '#mode-fast.on'   },
  normal: { badge: 'bn', name: 'SIZE CHECK', token: '--m-size',   type: 'var(--text)',   fill: 'var(--hover)', sel: '#mode-normal.on' },
  slow:   { badge: 'bs', name: 'SECURE',     token: '--m-secure', type: 'var(--text)',   fill: 'var(--pick)',  sel: '#mode-slow.on'   },
  pro:    { badge: 'bp', name: 'PRO',        token: '--m-pro',    type: 'var(--on-act)', fill: 'var(--act)',   sel: '#mode-pro.on'    },
};
// window.css comes last, so its rule is the one in force.
const last = (re) => [...REND.matchAll(re)].map(m => m[1]).pop() || '';

console.log('\nthe COPY MODE badges');
for (const k of Object.keys(WANT)) {
  const w = WANT[k], rule = last(new RegExp('^\\.' + w.badge + '\\{([^}]*)\\}', 'gm'));
  ok(rule.includes(`color:var(${w.token});`) && rule.includes(`background:var(${w.token}-f);`), `${w.name} badge is ${w.token} (${rule})`);
  ok(REND.includes(`${w.token}:${w.type};`) && REND.includes(`${w.token}-f:${w.fill};`), `which is ${w.type} on ${w.fill}`);
  // "VERIFIED" lived on for two versions after the mode was renamed.
  ok(REND.includes(`class="mbadge ${w.badge}">${w.name}<`), `and it reads "${w.name}"`);
}

console.log('\nthe chosen mode is chosen as everything else is');
{
  const m = /^(#mode-fast\.on,#mode-normal\.on,#mode-slow\.on,#mode-pro\.on)\{([^}]*)\}/m.exec(REND);
  ok(!!m && m[2].includes('background:var(--pick);'), 'one rule for the four, in --pick');
}

console.log('\nthe end-of-ingest window wears the same badges');
{
  const body = (REND.match(/const MODE_UI=\{([\s\S]*?)\};/) || [])[1] || '';
  for (const k of Object.keys(WANT)) {
    const e = body.match(new RegExp(k + ":\\['([^']*)','([^']*)'\\]"));
    ok(!!e && e[1] === WANT[k].name && e[2] === WANT[k].badge, `MODE_UI.${k} is "${WANT[k].name}" in .${WANT[k].badge} (found ${e ? e.slice(1).join(', ') : 'nothing'})`);
  }
  ok(/<span class="mbadge \$\{mBadge\}">\$\{mName\}<\/span>/.test(REND), 'and draws them as badges');
}

console.log('\nthe info panel says the same thing');
for (const w of Object.values(WANT))
  ok(new RegExp('<span class="mi-badge ' + w.badge + '">' + w.name + '(</span>| ·)').test(REND), `the "${w.name}" entry wears .${w.badge}`);
ok(!/>VERIFIED</.test(REND), 'and the old "VERIFIED" name is gone from the interface');

console.log('\ngreen, yellow and signal stay reserved for how a copy ended');
{
  const tokens = Object.values(WANT).map(w => w.type + w.fill).join(' ');
  ok(!/--(ok|warn|bad|green|orange|red)\b/.test(tokens), 'no mode badge wears one of them');
  const phases = (REND.match(/const TF_COL = \{([\s\S]*?)\};/) || [])[1] || '';
  for (const p of ['copy', 'copied', 'verify', 'source']) ok(new RegExp(`${p}:'var\\(--(act|text2|third)\\)'`).test(phases), `the bar of "${p}" is none of them either`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
