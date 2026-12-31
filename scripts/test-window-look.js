#!/usr/bin/env node
// Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
//
// Offload: the look of the full window, which has the colors and marks of the panel.
//   the colors   every literal of the window went through scripts/retint.js
//   data-kind    how an ingest ended, on the summary, a line of the history and
//                a chip of the queue: the page decides, window.css draws it
//   the font, the corners   of both windows: from theme.css, nothing of upstream's
//
//   node scripts/test-window-look.js
//
const vm = require('vm'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { spawnSync } = require('child_process');
const SRC = require('./lib/source'), REND = SRC.RENDERER, fn = (n) => SRC.extractFn(REND, n);
const { retint, files, REND: DIR, SKIP } = require('./retint');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok   ' + l); } else { fail++; console.log('  FAIL ' + l); } };

console.log('\nevery color of the window is a token');
{
  const r = spawnSync(process.execPath, [path.join(__dirname, 'retint.js'), '--check'], { encoding: 'utf8' });
  ok(r.status === 0, 'retint --check: ' + (r.stdout + r.stderr).trim());
  const css = (t, u) => retint('styles.css', t, u);
  const twice = files().filter(f => { const once = retint(f, fs.readFileSync(path.join(DIR, f), 'utf8')); return retint(f, once) !== once; });
  ok(!twice.length, 'a second run changes nothing' + twice.map(f => ' ' + f).join(''));
  ok(css('.a{color:#35c98b;background:rgba(53,201,139,.2);border:1px solid #35C98B}') === '.a{color:var(--ok-t);background:var(--ok-s);border:1px solid var(--ok-t)}', 'one color, three tokens: type, ground, border');
  ok(css('.a{box-shadow:0 8px 32px rgba(0,0,0,.6), inset 0 0 0 1px rgba(255,255,255,.18)}') === '.a{box-shadow:0 8px 32px transparent, inset 0 0 0 1px var(--text)}', 'a shadow goes, a ring that shows the focus stays');
  ok(css('.ov{background:rgba(0,0,0,.7)}') === '.ov{background:var(--veil)}', 'black over the page is the veil');
  ok(css('.a{color:var(--orange,#f2a33e)}') === '.a{color:var(--orange)}', 'a fallback goes with its color');
  ok(css(':root{\n--bg:#0a0b0e; --new-one:4px;\n}\n.a{color:red}'.replace('red', 'white')) === ':root{\n--new-one:4px;\n}\n.a{color:var(--text)}', 'what theme.css declares leaves :root, the rest stays');
  ok(css("@font-face{font-family:'Poppins';src:url('fonts/Poppins-Bold.ttf');font-weight:700;}\n.a{top:0}") === '.a{top:0}', 'a font of styles.css goes: the fonts are theme.css\'s');
  const u = []; css('.a{top:0}\n.b{color:#123456}\n.c{color:rebeccapurple;background:tomato}', u);
  ok(u[0] === 'styles.css:2: #123456' && u.some(x => x === 'styles.css:3: tomato'), 'a color it does not know is named with its line: ' + u.join(', '));
  const v = []; css('/* #123456 */ #fade{animation:x} .red{top:0}', v);
  ok(!v.length, 'a comment and a selector are no colors');
  ok(SKIP.has('reports.js') && SKIP.has('report-template.js') && !files().some(f => /report/.test(f)), 'the reports written to the drives are left alone');
  const template = fs.readFileSync(path.join(DIR, 'scripts', 'report-template.js'), 'utf8') + fs.readFileSync(path.join(DIR, 'scripts', 'reports.js'), 'utf8');
  ok(!/--(act|ok-t|pick|night)\b|MARK_A|MARK_M|sessKind/.test(template), 'and use nothing of the window: a report opens without theme.css');
}

console.log('\nevery kind has its band');
{
  const css = fs.readFileSync(path.join(DIR, 'window.css'), 'utf8');
  const want = { verified: ['ok', 'check'], partial: ['warn', 'half'], copied: ['warn', 'open'], failed: ['bad', 'cross'], stopped: ['bad', 'stop'] };
  for (const [k, [fill, glyph]] of Object.entries(want))
    ok(css.includes(`[data-kind="${k}"]{--fill:var(--${fill});--on-fill:var(--night);--glyph:var(--g-${glyph});}`), `${k}: --${fill} with the glyph ${glyph}`);
  ok(css.includes('[data-kind]{--fill:var(--band);--on-fill:var(--text);--glyph:var(--g-none);}'), 'none: neutral, a bar');
  const sizes = new Set([...css.matchAll(/font-size:([^;}]+)/g)].map(m => m[1]));
  ok([...sizes].every(s => /^var\(--t-(xs|sm|md|cap|lg|xl|roll)\)$|^inherit$/.test(s)), 'type sizes come from the scale only: ' + [...sizes].join(' '));
  ok(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(css), 'and no color is written in window.css');
  // The ground of the two hover looks wins with !important, so a rule for a button that is off cannot take it back.
  const hovers = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => /background:var\(--(act-h|pick)\) !important/.test(m[2]))
    .flatMap(m => m[1].split(',')).map(s => s.trim()).filter(s => s.includes(':hover'));
  const lit = hovers.filter(s => !s.includes(':not(:disabled):hover'));
  ok(hovers.length > 30 && !lit.length, 'a button that is off does not light up under the pointer (' + hovers.length + ' selectors)' + (lit.length ? ': ' + lit.join(' ') : ''));
  ok(/\.mini-btn\.done,\.mini-btn\.ej:disabled:hover\{border-color:var\(--text\);color:var\(--text\);\}/.test(css), 'and neither EJECTED nor EJECT, off while the card is being ejected, takes the red of .mini-btn.ej:hover (styles.css)');
  ok(/#vf-r-grid \.sr-val\{white-space:normal;\}/.test(css), 'a folder checked: "1202 of 1860" goes on a second line and is not cut');
}

// The sheets a window loads, without their comments, as its page names them.
const plain = (f) => fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const sheets = (page) => [...fs.readFileSync(path.join(DIR, page), 'utf8').matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1]);

console.log('\nthe font of both windows');
{
  const theme = plain('theme.css'), faces = [...theme.matchAll(/@font-face\{([^}]*)\}/g)].map(m => ({ name: /font-family:'([^']+)'/.exec(m[1])[1], file: /url\('([^']+)'\)/.exec(m[1])[1], weight: (/font-weight:([^;]+)/.exec(m[1]) || [])[1] }));
  const FONT = 'fonts/AtkinsonHyperlegibleNext.ttf', LICENSE = path.join(DIR, 'fonts', 'AtkinsonHyperlegibleNext-OFL.txt');
  ok(faces.length === 2 && faces.every(f => f.file === FONT), 'theme.css loads one file: ' + [...new Set(faces.map(f => f.file))].join(', '));
  // The sum of the file that was checked: one cut short or exchanged falls back to the system font without a word.
  const sum = fs.existsSync(path.join(DIR, FONT)) ? crypto.createHash('sha256').update(fs.readFileSync(path.join(DIR, FONT))).digest('hex') : 'no file';
  ok(sum === '5a455d1cfa099b601ab70751bb9673e8fe1854dc4500c80e1a220d0d75e31745', 'the file is there, whole, and the one that was checked: ' + sum.slice(0, 12));
  const text = fs.existsSync(LICENSE) ? fs.readFileSync(LICENSE, 'utf8') : '';
  ok(/^Copyright .*Atkinson Hyperlegible Next Project Authors/.test(text) && /SIL OPEN FONT LICENSE Version 1\.1/.test(text) && /PERMISSION & CONDITIONS[\s\S]*TERMINATION[\s\S]*DISCLAIMER[\s\S]*OTHER DEALINGS IN THE FONT SOFTWARE/.test(text), 'its license is beside it, whole, with the copyright line');
  const first = (v) => (new RegExp('--' + v + ":'([^']+)'").exec(theme) || [])[1];
  ok(first('font') && first('font-display') && first('font') !== first('font-display') && ['font', 'font-display'].every(v => faces.some(f => f.name === first(v))), 'text and titles use its two faces: ' + first('font') + ', ' + first('font-display'));
  const weight = (v) => (faces.find(f => f.name === first(v)) || {}).weight;
  ok(weight('font') === '200 800' && weight('font-display') === '800', 'text has every weight of the file, titles are its 800: ' + weight('font') + ', ' + weight('font-display'));
  for (const page of ['index.html', 'popover.html']) { const all = sheets(page), bad = all.filter(f => /poppins/i.test(plain(f)) || (f !== 'theme.css' && /@font-face/.test(plain(f))));
    ok(all.includes('theme.css') && all.length > 1 && !bad.length && !/poppins/i.test(fs.readFileSync(path.join(DIR, page), 'utf8')), page + ' loads no other font, Poppins neither' + bad.map(f => ' ' + f).join(''));
    const csp = (/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(fs.readFileSync(path.join(DIR, page), 'utf8')) || [])[1] || '';
    ok(csp.split(';').some(d => d.trim() === "font-src 'self'"), page + ' may load it'); }
  const yml = fs.readFileSync(path.join(__dirname, '..', 'electron-builder.yml'), 'utf8').replace(/^\s*#.*$/gm, '');
  const packed = (/^files:\n((?:[ \t]+-.*\n|[ \t]*\n)+)/m.exec(yml) || [])[1] || '', out = [...yml.matchAll(/^\s*-\s*["']?(!.*?)["']?\s*$/gm)].map(m => m[1]);
  ok(/^\s*- src\/\*\*\/\*\s*$/m.test(packed) && out.every(p => p.startsWith('!**/node_modules/')), 'the build takes all of src, and leaves out parts of node_modules only' + out.filter(p => !p.startsWith('!**/node_modules/')).map(p => ' ' + p).join(''));
}

console.log('\nthe corners of both windows');
{
  const theme = plain('theme.css'), R = 'var\\(--r-(?:area|ctl|mark|small)\\)', px = (n) => (new RegExp('--r-' + n + ':(\\d+px)').exec(theme) || [])[1];
  ok(['area', 'ctl', 'mark', 'small'].map(px).join() === '12px,8px,6px,4px', 'theme.css has the four: area, control, mark, small');
  // One to four of: a token, a token less the frame of 1 px (the ring inside a frame), 0.
  const good = new RegExp(`^(?:(?:${R}|calc\\(${R} - 1px\\)|0)(?: |$))+$`), round = new Set(['input[type="radio"]', '.kp-dots span']);
  for (const f of ['theme.css', 'window.css', 'popover/popover.css']) {
    const all = [...plain(f).matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap(m => [...m[2].matchAll(/(?:^|;)\s*(border(?:-\w+)*-radius|--rad):([^;]+)/g)].map(d => [m[1].trim(), d[1], d[2].trim()]));
    const bad = all.filter(([sel, , v]) => !good.test(v) && !(v === '50%' && round.has(sel)) && v !== 'var(--rad,0) !important');
    ok(all.length && !bad.length, f + ': ' + all.length + ' corners, none a number of its own' + bad.map(b => ' | ' + b[0].slice(-40) + ' ' + b[2]).join(''));
  }
  const win = plain('window.css');
  ok(/@property --rad\{syntax:"\*";inherits:false;\}/.test(win) && /@layer shape\{\s*\*:not\(\[type="radio"\]\),\*::before,\*::after\{border-radius:var\(--rad,0\) !important;/.test(win), 'the layer decides every corner of the full window but the thumb of a scroll bar, so none of styles.css comes back');
  ok((win.match(/border(?:-\w+)*-radius:/g) || []).length === 1, 'and window.css sets its own with --rad only: a border-radius there would do nothing');
  // A corner that is lost is square again and breaks nothing else: the main kinds by name, each in a rule of its own sheet.
  const corner = (f, sel) => [...plain(f).matchAll(/([^{};]+)\{([^{}]*)\}/g)].filter(m => m[1].split(',').some(s => s.trim() === sel))
    .map(m => (/(?:^|;)\s*(?:border-radius|--rad):([^;]+)/.exec(m[2]) || [])[1]).filter(Boolean).pop() || 'none';
  for (const [f, kinds] of Object.entries({
    'theme.css': { ctl: ['.seg'] },
    'window.css': {
      area: ['.drop-zone', '.src-info-card', '.zi', '.memory-list', '.vc', '.mbtn', '.tf-card', '.mi-card', '.sum-card', '.vf-card', '.kp-card', '.kr-card', '.pf-card', '.s-note', '.nm-list', '.k-card', '.k-browse', '.k-loaded'],
      ctl: ['.pillbtn', '#start-btn', '.sif-input', '.set-select', '.seg', '.tpl-box', '.ctx-menu', '.toast'],
      mark: ['.mini-btn', '.vc-bar', '.tf-bar', '.tok', '.mbadge', '.tf-chip', '.sess-state', '.tip'],
      small: ['.switch .slider.slider', '.vc-tag', '.zi-dot', '.tok-rm', '.tf-net'] },
    'popover/popover.css': {
      area: ['.slate', '.day', '.card-row', '#rn-errors', '.done-hd', '.lead', '.lines li.left'],
      ctl: ['.btn', '.input', '.dd-btn', '.dd-list', '.cal-pop', '.confirm', '.stepper', '.warn.damaged'],
      mark: ['.warn', '.reason', '.bar', '.cal-grid button', '.link-btn'], small: ['input[type="checkbox"]'] } })) {
    const all = Object.entries(kinds).flatMap(([t, l]) => l.map(s => [s, t, corner(f, s)])), bad = all.filter(([, t, v]) => !v.split(' ').includes(`var(--r-${t})`));
    ok(!bad.length, f + ': ' + all.length + ' kinds have the corner of their size' + bad.map(([s, t, v]) => ` | ${s} ${t}: ${v}`).join(''));
  }
}

console.log('\nthe summary');
{
  let els = {};
  const el = () => ({ className: '', innerHTML: '', textContent: '', style: {}, dataset: {}, disabled: false, onclick: null,
    querySelector: () => null, querySelectorAll: () => [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false } });
  const c = vm.createContext({ ...require('../src/shared/modes'), console, S: {},
    document: { getElementById: id => els[id] || (els[id] = el()) },
    window: { ingesto: { platform: 'darwin', isRemovable: async () => false, detectCamera: async () => null } },
    playIngestSound() {}, setupEjectButtons() {}, redoDoubleRead() {}, revealAt() {} });
  vm.runInContext(['fmtSize', 'fmtSpd', 'fmtEta', 'esc', 'tr', 'renderSummaryNotes', 'humanErrno', 'isUnlistedFolder', 'isSmbSignature',
    'unlistedReason', 'buildFailureGroups', 'driveNameOf', 'failureVerdict', 'cardTrouble', 'openSet', 'beforeStart', 'showSummary'].map(fn).join('\n'), c);
  const card = (o) => Object.assign({ success: true, canceled: false, errors: 0, errorList: [], failedFiles: [], unstableFiles: [],
    sourceName: 'A_CAM_01', sourcePath: '/Volumes/A_CAM_01', destPath: '/Volumes/RAID_SHOOT/001_A', totalFiles: 9, copiedFiles: 9, skippedFiles: 0,
    totalBytes: 9e9, duration: 9e3, copyMs: 5e3, verify1Ms: 4e3, verify2Ms: 0, mode: 'slow', coldVerify: true }, o);
  const kind = (R, opt) => { els = {}; c.S = { dests: [], sources: [] }; c.showSummary(R, opt); return els['sum-ov'].dataset.kind; };
  const lost = { success: false, errors: 1, failedFiles: ['A.MOV'], errorList: [{ file: 'A.MOV', phase: 'copy', error: 'EIO' }] };
  const refused = { success: false, refused: true, errors: 1, totalFiles: 0, copiedFiles: 0, errorList: [{ file: '(setup)', phase: 'setup', refused: true, error: 'no' }] };
  for (const [want, what, R, opt] of [
    ['verified', 'SECURE, everything read back', [card()]],
    ['verified', 'PRO', [card({ mode: 'pro', proAlgo: 'xxh128' })]],
    ['copied', 'FAST: nothing was read back', [card({ mode: 'fast', verify1Ms: 0 })]],
    ['copied', 'SIZE CHECK: only sizes', [card({ mode: 'normal' })]],
    ['partial', 'verified, but no manifest', [card({ mode: 'pro', sidecarFailed: ['checksum list'] })]],
    ['partial', 'one card copied, one refused', [card(), card({ sourceName: 'B', sourcePath: '/Volumes/B', ...refused })]],
    ['none', 'the only card refused', [card(refused)]],
    ['none', 'an empty card', [card({ success: false, errors: 1, totalFiles: 0, copiedFiles: 0, emptyReason: 'empty' })]],
    ['stopped', 'stopped by hand', [card({ success: false, canceled: true, copiedFiles: 3 })]],
    ['failed', 'a file lost', [card(lost)]],
    ['failed', 'a file lost in FAST', [card({ ...lost, mode: 'fast' })]],
    ['failed', 'a card that reads differently twice', [card({ success: false, unstableFiles: ['A.MOV'] })]],
    ['failed', 'a re-copy of a suspect card', [card()], { retryOf: [card({ success: false, unstableFiles: ['A.MOV'] })] }],
    ['failed', 'nothing came back at all', []],
  ]) { const k = kind(R, opt); ok(k === want, `${what}: ${k}`); }
}

console.log('\na line of the history');
{
  const els = {};
  const c = vm.createContext({ S: {}, _sessOpen: new Set(), historyKey: r => r.n, historyViewNow: () => 'drives', esc: x => String(x == null ? '' : x), fmtSize: () => '1 GB', sessDetails: () => '',
    document: { getElementById: (id) => (els[id] = els[id] || { innerHTML: '', textContent: '', querySelector: () => null, querySelectorAll: () => [] }) } });
  vm.runInContext(fn('sessKind') + '\n' + fn('historyNoList') + '\n' + fn('renderSessionLog'), c);
  const row = (modeClass, rclass) => ({ rec: { n: modeClass + rclass, card: 'A', modeClass, rclass }, drives: ['D'] });
  c.renderSessionLog([row('m-secure', 'r-ok'), row('m-pro', 'r-ok'), row('m-fast', 'r-ok'), row('m-sizecheck', 'r-ok'), row('m-verified', 'r-ok'), row('m-secure', 'r-suspect'), row('m-fast', 'r-err')]);
  const got = [...els['sess-list'].innerHTML.matchAll(/data-kind="(\w+)"[\s\S]*?class="sess-state">(\w+)</g)].map(m => m[1] + ' ' + m[2]).join(', ');
  ok(got === 'verified VERIFIED, verified VERIFIED, copied COPIED, copied COPIED, copied COPIED, partial SUSPECT, failed FAILED', got);
}

console.log('\na chip of the queue');
{
  const list = { innerHTML: '' };
  const c = vm.createContext({ S: {}, Math, esc: String, fmtSize: String, fmtSpd: String, plurClips: String, plurFiles: String, document: { getElementById: () => list } });
  const consts = ['TF_LBL', 'TF_COL', 'TF_FILL', 'TF_INK'].map(n => REND.match(new RegExp(`^const ${n}\\s*= \\{[\\s\\S]*?\\};`, 'm'))[0]).join('\n');
  vm.runInContext(consts + '\n' + REND.match(/^const TF_TICK[\s\S]*?<\/svg>`;/m)[0] + '\n' + ['tfKind', 'tfBar', 'tfDoneClean', 'tfRingInner', 'tfCardPct', 'tfCardDone', 'tfRender'].map(fn).join('\n'), c);
  const draw = (mode, phase, dests, errors) => { c.S.tf = { multi: true, nD: 2, segs: 3, hasV1: mode !== 'fast', sizeOnly: mode === 'normal',
      cards: [{ name: 'A', phase, frac: 1, file: '', speed: 0, errors: errors || 0, dests: dests.map(p => ({ name: 'D', phase: p, frac: 1, speed: 0 })) }] };
    c.tfRender(); return [...list.innerHTML.matchAll(/class="tf-chip \w+" data-kind="(\w+)"/g)].map(m => m[1]).join(' '); };
  for (const [want, what, ...a] of [
    ['verified verified verified', 'SECURE, done', 'slow', 'done', ['done', 'done']],
    ['copied copied copied', 'FAST, done', 'fast', 'done', ['done', 'done']],
    ['copied copied copied', 'SIZE CHECK, done', 'normal', 'done', ['done', 'done']],
    ['none none none', 'copying', 'slow', 'copy', ['copy', 'copy']],
    ['none verified none', 'verifying, one drive done, one waiting', 'slow', 'verify', ['done', 'copied']],
    ['none none none', 'queued', 'slow', 'queued', ['queued', 'queued']],
    ['failed copied copied', 'an error on the card: no drive is called verified', 'slow', 'err', ['copied', 'copied'], 1],
  ]) { const k = draw(...a); ok(k === want, `${what}: ${k}`); }
  draw('fast', 'done', ['done', 'done']);
  ok(!/--ok\b|--ok-t/.test(list.innerHTML) && /background:var\(--warn\)/.test(list.innerHTML), 'and nothing on a FAST card is green');
  draw('slow', 'copy', ['copy', 'copy']);
  ok(!/--(ok|warn|bad)\b/.test(list.innerHTML), 'nor on a card that is still copying');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
