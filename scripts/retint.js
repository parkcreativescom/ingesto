#!/usr/bin/env node
/* Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE. */
// Turns the literal colors of ingesto's window into the tokens of theme.css.
// styles.css stays upstream's: after a merge take theirs, then run this.
//
//   node scripts/retint.js           rewrites styles.css, index.html, scripts/*.js
//   node scripts/retint.js --check   changes nothing, fails if something is left
//
// Run twice, it changes nothing the second time. A color it does not know stops
// it with file:line: give the color a line in TABLE, or in EXCEPT when it means
// something else in one place. What a color means is in docs/BRAND.md; what a
// token cannot say (shape, type, roles) is in window.css.
// The reports written to the drives are never touched: SKIP.
'use strict';
const fs = require('fs');
const path = require('path');

const REND = path.join(__dirname, '..', 'src', 'renderer');
const SKIP = new Set(['reports.js', 'report-template.js']);

// One line per color: [type and glyphs, ground, border and ring].
const S = v => `var(--${v})`;
const row = (ink, ground, edge) => ({ ink: S(ink), ground: S(ground), edge: S(edge) });
const OK = row('ok-t', 'ok-s', 'ok-t'), WARN = row('warn-t', 'warn-s', 'warn-t'), BAD = row('bad-t', 'bad-s', 'bad-t');
const ACT = row('act', 'hover', 'act'), PRO = row('act', 'pick', 'act');
const TABLE = {
  // signs of a result
  '53,201,139': OK, '143,217,182': OK, '15,44,29': OK,
  '242,160,61': WARN, '242,163,62': WARN, '43,36,16': WARN, '44,31,14': WARN,
  '242,85,90': BAD, '231,160,162': BAD, '52,24,25': BAD, '232,17,35': BAD,
  // what can be pressed or was chosen
  '77,144,240': ACT, '94,155,255': ACT, '168,128,255': PRO, '139,111,240': PRO,
  // type
  '232,234,240': row('text', 'text', 'text'),
  '174,179,189': row('text2', 'hover', 'text2'), '139,144,155': row('text2', 'hover', 'text2'),
  '111,117,127': row('text2', 'text2', 'text'), '92,98,112': row('text2', 'text2', 'text'),
  // surfaces, from the page up
  '10,11,14': row('bg', 'bg', 'line'), '14,15,19': row('bg', 'bg', 'line'), '14,16,20': row('bg', 'bg', 'line'),
  '18,19,24': row('field', 'field', 'line'), '20,22,28': row('field', 'field', 'line'), '22,24,29': row('field', 'field', 'line'),
  '22,24,30': row('field', 'field', 'line'), '27,29,36': row('field', 'field', 'line'),
  '35,38,46': row('hover', 'hover', 'line'), '37,40,50': row('hover', 'hover', 'line'),
  // borders of fields, and the scroll bars
  '31,31,36': row('line', 'line', 'line'), '38,38,44': row('text', 'field', 'text'), '51,51,58': row('text2', 'field', 'text2'),
  '42,45,54': row('text2', 'text2', 'text2'), '58,62,74': row('text', 'text', 'text'),
  // a tint of white: a line, a hover, or the ring that shows the focus
  '255,255,255': { ink: S('text'), ground: S('hover'), edge: S('line'), ring: S('text') },
  // a tint of black: what lies over the page
  '0,0,0': { ink: S('on-act'), ground: S('veil'), edge: S('line') }, '5,6,8': { ink: S('text'), ground: S('veil'), edge: S('line') },
  // the QR code, the same in light and dark
  '12,12,14': row('night', 'night', 'night'),
  // the wordmark of Just Edit in the footer: one color
  '89,54,216': { ink: 'currentColor', ground: 'currentColor', edge: 'currentColor' },
};
// The places where one color means two things: selector (or the text before it), color, token.
const EXCEPT = [
  [/slider::before$/, '255,255,255', S('on-act')],
  [/^\.win-btn\.close:hover$/, '255,255,255', S('night')],
  [/^\.win-btn\.close:hover$/, '232,17,35', S('bad')],
  [/^\.ntfy-qr$/, '255,255,255', S('white')],
  [/<rect width="29" height="29" $/, '255,255,255', S('white')],
];

const NAMED = { white: '255,255,255', black: '0,0,0' };
const OTHER = 'red|green|blue|orange|yellow|purple|violet|gr[ae]y|silver|gold|pink|brown|cyan|magenta|teal|navy|lime|olive|maroon|crimson|tomato|coral|salmon|indigo|beige|ivory|(?:dark|light|medium|dim|slate|pale|deep|hot)[a-z]+';
// A color as it can be written. `&#9656;` and `#i-disk` are none, nor is a name inside --green or .red.
const LITERAL = new RegExp('(?<![&\\w#-])#[0-9a-fA-F]{3,8}(?![\\w-])|\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\\((?!\\s*var)[^()]*\\)', 'g');
const NAME = new RegExp(`(?<![\\w.#$'-])(?:${Object.keys(NAMED).join('|')}|${OTHER})(?![\\w(-])`, 'g');
const PROPERTY = /(?:^|[;{"'`\s])(-{0,2}[a-z][a-zA-Z-]*)\s*(?::|=\s*["'`]?)\s*[^;{}]*$/;
const COLORED = /color|background|border|shadow|outline|fill|stroke|^--/i;

function rgb(lit) {
  let h = lit.toLowerCase();
  if (NAMED[h]) return NAMED[h];
  if (h[0] === '#') {
    h = h.slice(1); if (h.length < 5) h = h.replace(/./g, '$&$&');
    return h.length === 6 || h.length === 8 ? [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)).join() : null;
  }
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(h);
  return m ? m.slice(1, 4).join() : null;
}
// The token for a literal: `prop` is the property it is written in, `before` the
// text of that value in front of it, `where` the selector or the markup.
function token(lit, prop, before, where) {
  const c = rgb(lit), t = c && TABLE[c];
  if (!t) return null;
  for (const [re, color, to] of EXCEPT) if (color === c && re.test(where)) return to;
  if (/shadow/i.test(prop)) return /inset 0 0 0 [\d.]+px\s*$/.test(before) ? t.ring || t.edge : 'transparent';
  if (/background/i.test(prop)) return t.ground;
  if (/border|outline/i.test(prop)) return t.edge;
  return t.ink;
}

const blank = s => s.replace(/[^\n]/g, ' ');
const lineOf = (s, i) => s.slice(0, i).split('\n').length;
// `text` with its literals turned into tokens. `code` is the same text with what must
// not be read (comments) blanked, so that places agree.
function swap(text, code, file, whereOf, unknown) {
  const hits = [];
  for (const re of [LITERAL, NAME]) for (const m of code.matchAll(re)) {
    const p = PROPERTY.exec(code.slice(Math.max(0, m.index - 400), m.index)), prop = p ? p[1] : '';
    if (re === NAME && !COLORED.test(prop)) continue;
    const before = p ? p[0].split(',').slice(-1)[0] : '';
    const to = token(m[0], prop, before, whereOf(m.index));
    if (to) hits.push([m.index, m[0].length, to]); else unknown.push(`${file}:${lineOf(code, m.index)}: ${m[0]}`);
  }
  hits.sort((a, b) => b[0] - a[0]);
  for (const [i, n, to] of hits) text = text.slice(0, i) + to + text.slice(i + n);
  // A fallback for a token that is always there says nothing: var(--x, var(--y)) is var(--x).
  return hits.length ? text.replace(/var\((--[\w-]+),\s*var\(--[\w-]+\)\)/g, 'var($1)') : text;
}

const noComments = s => s.replace(/\/\*[\s\S]*?\*\//g, blank);
const THEME = noComments(fs.readFileSync(path.join(REND, 'theme.css'), 'utf8'));
const DECLARED = new Set([...THEME.matchAll(/(?:^|[;{\s])(--[\w-]+)\s*:/g)].map(m => m[1]));

// styles.css: what theme.css declares goes out of the :root blocks, and its @font-face.
function css(text, file, unknown) {
  const out = (from, to) => { text = text.slice(0, from) + text.slice(to).replace(/^\n/, ''); };
  for (const m of [...noComments(text).matchAll(/:root\s*\{([^{}]*)\}/g)].reverse()) {
    const left = m[1].split(';').map(d => d.trim()).filter(d => d && !DECLARED.has(d.split(':')[0].trim()));
    if (!left.length) out(m.index, m.index + m[0].length);
    else if (left.length < m[1].split(';').filter(d => d.trim()).length) text = text.slice(0, m.index) + ':root{\n' + left.join(';\n') + ';\n}' + text.slice(m.index + m[0].length);
  }
  const face = s => /font-family:\s*'([^']+)'/.exec(s)[1] + (/font-weight:\s*(\w+)/.exec(s) || [])[1];
  const mine = new Set((THEME.match(/@font-face\s*\{[^}]*\}/g) || []).map(face));
  for (const m of [...noComments(text).matchAll(/@font-face\s*\{[^}]*\}/g)].reverse()) if (mine.has(face(m[0]))) out(m.index, m.index + m[0].length);
  // Only what stands between { and } is a value; a selector like #fade is not.
  const code = noComments(text).replace(/[^{}]*\{/g, blank);
  const plain = noComments(text);
  const selector = (i) => { const open = plain.lastIndexOf('{', i); return plain.slice(Math.max(plain.lastIndexOf('}', open), plain.lastIndexOf('{', open - 1)) + 1, open).trim(); };
  return swap(text, code, file, selector, unknown);
}
// index.html and the scripts: colors in style="...", in attributes and in strings.
function page(text, file, unknown) {
  const code = file.endsWith('.html') ? text.replace(/<!--[\s\S]*?-->/g, blank)
    : text.replace(/(^|\s)\/\/[^\n]*/g, blank).replace(/data:image[^"']*/g, blank);
  return swap(text, code, file, i => code.slice(Math.max(0, i - 60), i).replace(/fill="$/, ''), unknown);
}
const files = () => ['styles.css', 'index.html', ...fs.readdirSync(path.join(REND, 'scripts')).filter(f => f.endsWith('.js') && !SKIP.has(f)).sort().map(f => 'scripts/' + f)];
function retint(rel, text, unknown = []) { return rel.endsWith('.css') ? css(text, rel, unknown) : page(text, rel, unknown); }

function main(check) {
  const unknown = [], todo = [];
  for (const rel of files()) {
    const p = path.join(REND, rel), was = fs.readFileSync(p, 'utf8'), is = retint(rel, was, unknown);
    if (is !== was) todo.push([rel, p, is]);
  }
  if (unknown.length) { console.error('Colors that are not in the table of scripts/retint.js:\n  ' + unknown.join('\n  ')); return 1; }
  if (check) {
    if (todo.length) console.error('Colors that are not tokens yet, run node scripts/retint.js: ' + todo.map(t => t[0]).join(', '));
    else console.log('retint: every color of the window is a token of theme.css');
    return todo.length ? 1 : 0;
  }
  for (const [rel, p, is] of todo) { fs.writeFileSync(p, is); console.log('retinted ' + rel); }
  return 0;
}
module.exports = { retint, files, REND, SKIP };
if (require.main === module) process.exit(main(process.argv.includes('--check')));
