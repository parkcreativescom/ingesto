// What ingesto writes beside the footage and reads back from it: checksum
// lists, MHL and ASC MHL manifests, and the rules that tell ingesto's own
// files (manifests, temporary files, the shooting note) from footage.
'use strict';

const { app } = require('electron');
const { ATOMIC_TMP_SUFFIX, FAILED_SUFFIX, PART_SUFFIX, RESUME_FILE } = require('./copy-io');
const { freeName, isoSec, nameKey, nfc, xmlBlocks, xmlEsc } = require('./util');
const { SOURCE_STALL_MS, settleWithin } = require('./io-deadline');   // Offload
const { PRO_EXT, getHashWasm } = require('./hashing');
const { safeRename, safeUnlink, safeWriteTarget } = require('./source-lock');
const fs = require('fs');
const nocache = require('./nocache');
const os = require('os');
const path = require('path');

// Write a file the way the copy engine writes media: to a temp name in the same
// folder, then rename over the target. `writeFileSync` truncates the target
// FIRST, so a drive unplugged (or an app killed) mid-write would leave a
// zero-length manifest, report or sentinel, destroying the very record it was
// updating.
// Rename within a folder is atomic on every filesystem we target.
// Offload: `tmp`: a temporary name of the caller's own (freeTmp).
function writeFileAtomic(target, content, tmp = target + ATOMIC_TMP_SUFFIX) {
  // NOT PART_SUFFIX: that one means "an interrupted media copy", and a stranded
  // manifest temp would then be reported to the user as a lost clip.
  try {
    safeWriteTarget(target); safeWriteTarget(tmp);
    // Atomic is not enough: the rename cannot be undone, but the CONTENT can
    // still be in the drive's cache when the power goes. The footage is flushed
    // file by file (F_FULLFSYNC); the checksum list, the MHL, the ASC MHL, the
    // report and the shooting note go through here, and left unflushed, a
    // power cut could leave a green run's drive with its rushes and no list.
    // Flush the file, then the directory entry that names it.
    // Offload: what an earlier write left under the temporary name goes first, a link too,
    // and the name is made anew: nothing is ever written through a link. A folder there is
    // the error it is.
    let left = null;
    try { left = fs.lstatSync(tmp); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (left) safeUnlink(tmp);
    const fd = fs.openSync(tmp, 'wx');
    try {
      fs.writeFileSync(fd, content, 'utf8');
      try { if (!nocache.fullFsync(fd)) fs.fsyncSync(fd); } catch (_) {}
    } finally { try { fs.closeSync(fd); } catch (_) {} }
    safeRename(tmp, target);
    try { const dfd = fs.openSync(path.dirname(target), 'r'); try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); } } catch (_) {}
    return true;
  } catch (e) {
    try { safeUnlink(tmp); } catch (_) {}
    throw e;
  }
}
// Offload: is there anything under this name, a link that leads nowhere too?
function isThere(p) { try { fs.lstatSync(p); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } }
// Offload: a temporary name nothing has, for a folder that also holds files of the card.
function freeTmp(target) {
  for (let i = 1; ; i++) { const p = target + (i > 1 ? '-' + i : '') + ATOMIC_TMP_SUFFIX; if (!isThere(p)) return p; }
}

// Offload: A CARD THAT BRINGS MANIFESTS OF ITS OWN (a delivered roll that is copied again).
//
// A checksum list or a classic MHL has no history: ours would take the place of the one
// that was just copied and verified. So when the card has a file at its root with one of
// the four names (<roll>.xxh, .xxh3, .md5, .mhl), or with the temporary name of one, ours
// are <roll>.offload.<ext>, and <roll>.offload-2.<ext> when the card brings those as well.
// The highest number in a folder is therefore ours, and every reader below takes that one.
// Only an ordinary file is a list: a folder of the card with such a name is passed over by
// the readers, and ours steps aside for it as for a file.
//
// An ASC MHL history is made to go on: ours is its next generation (writeAscMhl). Its index
// changes with that, so what is below ascmhl/ is in none of the lists.
const ownStem = (base, n) => base + (n > 1 ? '.offload-' + n : n === 1 ? '.offload' : '');
// The number in the name of a file at the root of a roll: 0 for <roll>.xxh, 1 for
// <roll>.offload.xxh, 2 for <roll>.offload-2.xxh, and -1 for any other file.
function sidecarNumber(base, name) {
  const b = nameKey(base), k = nameKey(name);
  const m = k.startsWith(b) ? /^(?:\.offload(?:-(\d{1,9}))?)?\.(?:xxh3?|md5|mhl)$/.exec(k.slice(b.length)) : null;
  return !m ? -1 : m[1] ? Number(m[1]) : m[0].startsWith('.offload') ? 1 : 0;
}
// The name without its extension for the lists of a new roll. cardRels: the files of the
// card that have their place in the roll, by the path they have there.
function ownSidecarStem(destPath, cardRels) {
  const base = path.basename(destPath);
  // What stands at the root and is no ordinary file: an empty folder is in no list of files.
  let there = []; try { there = fs.readdirSync(destPath, { withFileTypes: true }).filter(e => !e.isFile()).map(e => e.name); } catch (_) {}
  let n = -1;
  for (const name of new Set(cardRels.map(rel => rel.split('/')[0]).concat(there))) {
    const k = nameKey(name);
    n = Math.max(n, sidecarNumber(base, k.endsWith(ATOMIC_TMP_SUFFIX) ? k.slice(0, -ATOMIC_TMP_SUFFIX.length) : k));
  }
  return ownStem(base, n + 1);
}
// The same for the lists a roll holds: the ones with the highest number.
function newestSidecarStem(destPath) {
  const base = path.basename(destPath);
  let names = []; try { names = fs.readdirSync(destPath, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name); } catch (_) {}
  return ownStem(base, names.reduce((n, x) => Math.max(n, sidecarNumber(base, x)), 0));
}
// Is this file of a roll part of the ASC MHL history at its root?
function inHistory(rel) { return nameKey(String(rel).replace(/\\/g, '/')).startsWith('ascmhl/'); }
// The one file of a card that grows in the roll.
function isHistoryIndex(rel) { return nameKey(String(rel).replace(/\\/g, '/')) === 'ascmhl/ascmhl_chain.xml'; }
// One question of a kind at a time goes to a card, and settleWithin takes a second one beside
// it for a card that is silent. So whoever asks the same (what) meanwhile gets the same answer,
// and another question of the kind waits for its turn.
const asking = new Map();
async function askedOnce(key, what, ask) {
  for (let q = asking.get(key); q; q = asking.get(key)) { if (q.what === what) return q.answer; await q.answer.catch(() => {}); }
  const q = { what, answer: ask() };
  asking.set(key, q);
  try { return await q.answer; } finally { asking.delete(key); }
}
// Did this list at the root of a roll come with the card? true, false, or null when the card
// or the drive gives no answer. A retry writes ours anew, never the card's, and says so when
// it cannot know.
function cameWithCard(cardRoot, destPath, file) {
  return askedOnce('came:' + path.join(cardRoot, file), destPath, () => askCame(cardRoot, destPath, file));
}
async function askCame(cardRoot, destPath, file) {
  const x = await settleWithin('came:' + path.join(cardRoot, file), async () => {
    const ours = await fs.promises.readFile(path.join(destPath, file));
    for (const n of await fs.promises.readdir(cardRoot)) {
      if (nameKey(n) !== nameKey(file)) continue;
      const p = path.join(cardRoot, n);
      let st; try { st = await fs.promises.stat(p); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }   // a link that leads nowhere: nothing came from it
      if (st.isFile() && st.size === ours.length && ours.equals(await fs.promises.readFile(p))) return true;
    }
    return false;
  }, SOURCE_STALL_MS);
  return x.timeout || x.err ? null : x.v;
}
// The names (nameKey) in the ASC MHL history at the root of a card, an empty set when it has
// none, or null when the card gives no answer.
function historyNames(cardRoot) { return askedOnce('history:' + cardRoot, '', () => askHistory(cardRoot)); }
async function askHistory(cardRoot) {
  const x = await settleWithin('history:' + cardRoot, async () => {
    const has = new Set();
    for (const d of await fs.promises.readdir(cardRoot, { withFileTypes: true })) {
      if (nameKey(d.name) !== 'ascmhl' || d.isFile()) continue;
      let names; try { names = await fs.promises.readdir(path.join(cardRoot, d.name)); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') continue; throw e; }
      for (const n of names) has.add(nameKey(n));
    }
    return has;
  }, SOURCE_STALL_MS);
  return x.timeout || x.err ? null : x.v;
}
// Does the roll's ASC MHL history hold a generation the card did not bring? Without one
// the offload wrote no ASC MHL, and a retry does not begin with it. null: not known.
async function historyIsOurs(cardRoot, destPath) {
  let ours; try { ours = fs.readdirSync(path.join(destPath, 'ascmhl')).filter(n => /\.mhl$/i.test(n)); } catch (_) { return false; }
  const has = await historyNames(cardRoot);
  return has && ours.some(n => !has.has(nameKey(n)));
}
// The lists among the files of a card, by their path in the roll: the manifests of every
// ASC MHL history, at any depth (a drive with delivered rolls in folders), and the checksum
// lists and MHLs at the root, beside a history, or with the name of their folder. Whatever
// their name, because a folder can get theirs later. The ones nearest to the root first.
function listsAmong(rels) {
  const deep = (r) => r.split('/').length, dirOf = (r) => r.split('/').slice(0, -1).join('/');
  const beside = new Set(rels.filter(isGeneration).map(r => nameKey(dirOf(dirOf(r)))));
  return rels.filter(rel => {
    if (isGeneration(rel)) return true;
    const p = rel.split('/'), name = p[p.length - 1];
    if (!/\.(xxh3?|md5|mhl)$/i.test(name) || inHistory(rel)) return false;
    return p.length === 1 || beside.has(nameKey(dirOf(rel))) || sidecarNumber(p[p.length - 2], name) >= 0;
  }).sort((a, b) => deep(a) - deep(b) || (a < b ? -1 : a > b ? 1 : 0));
}
function isGeneration(rel) { return /(^|\/)ascmhl\/[^/]+\.mhl$/.test(nameKey(rel)); }
// Which lists of a roll did this app make for it? Not the ones its card brought: they speak
// of the copy before this one, and at a level that reads nothing back they are the only ones
// there. No list can say that of itself, because a delivered roll is copied with all of its
// lists. So it is noted in the project before the first byte (projects.js rememberBrought),
// and what is noted is never ours (brought: { history(name), list(name) }). For a roll without
// a note the card in the reader is asked: what it has itself is not taken for ours (onCard:
// historyNames). No dates: they change when a project is copied to another drive.
//   -> { history(name, stat) -> bool, lists() -> Promise<Set of rel> }
function ownLists(rollPath, cardRoot, onCard, brought) {
  return {
    history: (name, st) => !!onCard && st.isFile() && !onCard.has(nameKey(name)) && !brought.history(name),
    // What our checksum list and MHL name: a roll can have these and no generation of ours.
    async lists() {
      const out = new Set();
      for (const read of [readChecksumListFile, readMHLFile]) {
        try {
          const l = read(rollPath);
          if (l && !brought.list(l.file) && await cameWithCard(cardRoot, rollPath, l.file) === false) for (const e of l.entries) out.add(e.rel);
        } catch (_) {}
      }
      return out;
    },
  };
}

// Write a TeraCopy-style checksum list at the root of a destination folder.
// Offload: `stem`: its name without the extension, when that is not the folder's.
function writeChecksumList(destPath, algo, entries, stem) {
  try {
    const ext  = PRO_EXT[algo] || '.xxh3';
    const name = (stem || path.basename(destPath)) + ext;
    const lines = entries.filter(e => !inHistory(e.rel))
      .sort((a,b)=> a.rel<b.rel?-1 : a.rel>b.rel?1 : 0)
      .map(e => `${e.hash} *${nfc(e.rel.replace(/\\/g,'/'))}`);
    writeFileAtomic(path.join(destPath, name), lines.join('\n') + '\n');
    return name;
  } catch(_) { return null; }
}
// A manifest is a text file listing files. 256 MB is already absurd for one
// (a million files at 250 bytes a line). Past that it is either corrupt or not
// a manifest, and reading it whole into memory is how the app dies on a folder
// somebody else's tool wrote.
const MANIFEST_MAX_BYTES = 256 * 1024 * 1024;
// ─── ASC MHL v2.0 ──────────────────────────────────────────────────────────
// Written IN ADDITION to the classic .mhl, never instead of it: the classic
// manifest is what most tools on set read today, ASC MHL is where the industry
// is going. Everything here reuses fingerprints already computed during the
// ingest — nothing is hashed twice.
//
// Validated against the ASC's own reference implementation (the `ascmhl`
// Python package): our four algorithms produce byte-identical values, and the
// C4 identifier below matches theirs on a real manifest.
//
// Deliberately NOT written: directory and root hashes. They are optional in the
// schema, and the verifiers that consume ASC MHL (Pomfort MediaVerify among
// them) check the folder against the manifest's FILE LIST and then re-hash each
// file — a missing file is caught either way. A directory hash that was subtly
// wrong would make a verifier reject a perfectly good folder, which is the one
// failure this application must never produce.

const ASCMHL_ALGOS = { xxh64:'xxh64', xxh128:'xxh128', xxh3:'xxh3', md5:'md5', sha1:'sha1' };
const C4_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
// C4 identifier of a buffer: SHA-512, base58, left-padded to 88 characters
// after the "c4" prefix — 90 characters in all. The chain file demands one and
// the schema makes it mandatory, so a folder without it is not an ASC MHL
// history, only something that looks like one.
async function c4Id(buf){
  const hw = getHashWasm();
  const hex = await hw.sha512(buf);
  let n = BigInt('0x' + hex), out = '';
  const B = 58n;
  while (n > 0n) { const r = n % B; out = C4_ALPHABET[Number(r)] + out; n = n / B; }
  return 'c4' + out.padStart(88, '1');
}
// ISO timestamp with a UTC offset, the shape the reference implementation emits.
function ascIso(ms){
  let d = new Date(ms);
  if (isNaN(d.getTime())) d = new Date();
  return d.toISOString().replace(/\.\d{3}Z$/, '+00:00');
}
// Next free generation number in an existing ascmhl folder.
// Offload: past the ones the folder's index names too, and the ones the card brings
// (`more`, names of files): a manifest that could not be copied keeps its number.
const ASC_GENERATION = /^(\d{4,15})_.*\.mhl$/i;
function ascNextSeq(dir, more){
  let max = 0;
  const chain = readChain(path.join(dir, 'ascmhl_chain.xml'));
  for (const r of (chain && chain.rows) || []) if (r.nr > max) max = r.nr;
  for (const f of more || []) { const m = ASC_GENERATION.exec(f); if (m && Number(m[1]) > max) max = Number(m[1]); }
  try {
    for (const f of fs.readdirSync(dir)) {
      const m = ASC_GENERATION.exec(f);
      if (m) { const n = parseInt(m[1], 10); if (n > max) max = n; }
    }
  } catch (_) {}
  return max + 1;
}
// Offload: <author role="DIT">Name</author>, the AuthorType of ASC MHL v2.0
// (email and phone are attributes too; Offload has neither).
function ascAuthor(a) {
  const name = String(a.name || '').trim();
  if (!name) return '';
  const role = String(a.role || '').trim();
  return `    <author${role ? ` role="${xmlEsc(role)}"` : ''}>${xmlEsc(name)}</author>\n`;
}
// Offload: the MD5 of an entry that carries one (side-hash.js), in front of the
// hash that was compared: the schema fixes that order. "original", because it
// was taken from the card and not compared; with "verified" the ASC's own tool
// would take it for the checked one and leave the other hash out.
function ascSideMd5(e, tag, created) {
  if (tag === 'md5' || !/^[0-9a-f]{32}$/.test(e.md5 || '')) return '';
  return `      <md5 action="original" hashdate="${created}">${e.md5}</md5>\n`;
}
// Offload: the index of an ASC MHL history, read without changing it.
//   null                    there is none, or an empty file
//   { damaged: true }       there is something that is not such an index
//   { text, end, rows }     its text, where its closing tag begins, and the generations it
//                           names: [{ nr, file }]
// Real ones have some hundred bytes for each generation. A larger one than CHAIN_MAX_BYTES is
// taken for damaged; and it is read by searching forward, never with a pattern that starts
// again at every tag: a file made for that would hold the app for minutes.
const CHAIN_MAX_BYTES = 4 * 1024 * 1024;
function withoutComments(text) {
  let out = '', at = 0;
  for (;;) {
    const a = text.indexOf('<!--', at), b = a < 0 ? -1 : text.indexOf('-->', a + 4);
    if (b < 0) return out + text.slice(at);
    out += text.slice(at, a); at = b + 3;
  }
}
function readChain(chainPath) {
  let st; try { st = fs.lstatSync(chainPath); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  if (st.isFile() && st.size === 0) return null;
  // Measured before it is read: the chain lives on the destination, where
  // other tools and other people write too.
  if (!st.isFile() || st.size > CHAIN_MAX_BYTES) return { damaged: true };
  const buf = fs.readFileSync(chainPath), text = buf.toString('utf8');
  const tail = /<\/ascmhldirectory\s*>\s*$/.exec(text);
  const said = /^\uFEFF?<\?xml[^>]*\sencoding\s*=\s*["']([^"']*)/.exec(text);
  if (!tail || !Buffer.from(text, 'utf8').equals(buf) || (said && said[1].toLowerCase() !== 'utf-8')) return { damaged: true };
  let body = withoutComments(text.slice(0, tail.index)).replace(/^\uFEFF/, '').trimStart();
  if (body.startsWith('<?xml')) { const e = body.indexOf('?>'); body = e < 0 ? '' : body.slice(e + 2).trimStart(); }
  const root = /^<ascmhldirectory\b[^<>]*[^<>/]>/.exec(body);
  if (!root) return { damaged: true };
  const rows = [];
  const rest = body.slice(root[0].length).trimStart();
  for (let at = 0; at < rest.length;) {
    // One <hashlist> after the other, and nothing between them.
    const open = /<hashlist\b([^<>]*)>/y; open.lastIndex = at;
    const m = open.exec(rest), end = m ? rest.indexOf('</hashlist', open.lastIndex) : -1;
    if (end < 0) return { damaged: true };
    const row = rest.slice(open.lastIndex, end), close = /<\/hashlist\s*>\s*/y; close.lastIndex = end;
    const nr = /\bsequencenr\s*=\s*["']\s*(\d{1,15})\s*["']/.exec(m[1]), file = /<path\b[^<>]*>([^<]+)<\/path\s*>/.exec(row);
    if (!close.exec(rest) || !nr || !file || !/<c4\b[^<>]*>\s*c4\w+\s*<\/c4\s*>/.test(row) || /<hashlist\b/.test(row)) return { damaged: true };
    rows.push({ nr: Number(nr[1]), file: file[1].trim().replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&') });
    at = close.lastIndex;
  }
  return { text, end: tail.index, rows };
}
// Offload: puts a generation into the index of the history (`own`: { seq, name, c4 }, or
// null for none), and every manifest of the folder the index does not name. What it says
// already stays as it is, byte for byte: a delivered roll brings its history, and that is
// continued, not written anew. Without an index one is made from the manifests, which are
// the truth. A damaged one is set aside under another name first (meta.setAside), because
// it can be the card's.
async function addToChain(dir, own, meta) {
  const chainPath = path.join(dir, 'ascmhl_chain.xml');
  const chain = readChain(chainPath), whole = chain && !chain.damaged ? chain : null;
  const named = new Set((whole ? whole.rows : []).map(r => nameKey(r.file)));
  const row = (nr, file, c4) => `  <hashlist sequencenr="${nr}">\n`
    + `    <path>${xmlEsc(file)}</path>\n`
    + `    <c4>${c4}</c4>\n`
    + '  </hashlist>';
  const rows = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const m = ASC_GENERATION.exec(e.name);
    if (!m || !e.isFile() || named.has(nameKey(e.name)) || (own && e.name === own.name)) continue;
    try {
      const f = path.join(dir, e.name);
      if (fs.statSync(f).size <= MANIFEST_MAX_BYTES) rows.push(row(Number(m[1]), e.name, await c4Id(fs.readFileSync(f))));
    } catch (_) {}
  }
  if (own) rows.push(row(own.seq, own.name, own.c4));
  if (!rows.length) return;
  const head = whole ? whole.text.slice(0, whole.end) : '<?xml version="1.0" encoding="UTF-8"?>\n<ascmhldirectory xmlns="urn:ASC:MHL:DIRECTORY:v2.0">\n';
  const content = head + rows.join('\n') + '\n' + (whole ? whole.text.slice(whole.end) : '</ascmhldirectory>\n');
  if (!chain || whole) { writeFileAtomic(chainPath, content, freeTmp(chainPath)); return; }
  const aside = freeName(path.join(dir, 'ascmhl_chain.unreadable.xml'));
  safeRename(chainPath, aside);
  try { writeFileAtomic(chainPath, content, freeTmp(chainPath)); }
  catch (e) { try { safeRename(aside, chainPath); } catch (_) {} throw e; }
  if (meta) meta.setAside = path.basename(aside);
}
// destPath/ascmhl/NNNN_<folder>_<YYYY-MM-DD>_<HHMMSSZ>.mhl  +  ascmhl_chain.xml
async function writeAscMhl(destPath, algo, entries, meta){
  try {
    const tag = ASCMHL_ALGOS[algo];
    if (!tag || !entries || !entries.length) return null;
    const dir = path.join(destPath, 'ascmhl');
    // Offload: a folder, or nothing yet. Never through a link.
    if (!isThere(dir)) fs.mkdirSync(dir, { recursive: true });
    else if (!fs.lstatSync(dir).isDirectory()) return null;
    const listed = entries.filter(e => !inHistory(e.rel));
    // Offload: only files of the history itself were copied again. The index may be the
    // card's anew, and then our own generations are missing in it.
    if (!listed.length) { await addToChain(dir, null, meta); return null; }

    const now = new Date();
    let seq = ascNextSeq(dir, ((meta && meta.cardRels) || []).filter(inHistory).map(r => path.posix.basename(r)));
    const iso = now.toISOString();                       // 2026-08-29T14:49:15.000Z
    const day = iso.slice(0, 10);
    const hms = iso.slice(11, 19).replace(/:/g, '') + 'Z';
    const folder = path.basename(destPath);
    const nameOf = (n) => `${String(n).padStart(4, '0')}_${folder}_${day}_${hms}.mhl`;
    while (isThere(path.join(dir, nameOf(seq)))) seq++;   // Offload: no file is ever replaced
    const name = nameOf(seq);

    let user = ''; try { user = os.userInfo().username || ''; } catch(_) {}
    const host = os.hostname() || '';
    const created = ascIso(now.getTime());

    const hashes = listed
      .sort((a, b) => a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0)
      .map(e => {
        const rel = nfc(String(e.rel).replace(/\\/g, '/'));
        const mt  = ascIso(e.mtimeMs || now.getTime());
        // action="verified": every entry in this list was read back from the
        // destination and compared during V1. Saying "original" would understate
        // what ingesto actually did.
        return '    <hash>\n'
             + `      <path size="${e.size || 0}" lastmodificationdate="${mt}">${xmlEsc(rel)}</path>\n`
             + ascSideMd5(e, tag, created)
             + `      <${tag} action="verified" hashdate="${created}">${xmlEsc(e.hash)}</${tag}>\n`
             + '    </hash>';
      }).join('\n');

    // "transfer": these files were copied here from somewhere else, which is
    // exactly what an ingest is. "in-place" would claim we merely fingerprinted
    // a folder that was already there.
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n'
      + '<hashlist version="2.0" xmlns="urn:ASC:MHL:v2.0">\n'
      + '  <creatorinfo>\n'
      + `    <creationdate>${created}</creationdate>\n`
      + `    <hostname>${xmlEsc(host)}</hostname>\n`
      + `    <tool version="${xmlEsc(app.getVersion())}">ingesto</tool>\n`
      // Offload: an author and a comment given by the caller are written the
      // way the ASC MHL schema has them (name as text, role as an attribute,
      // comment last). Without them the line above is unchanged.
      + (meta && meta.author ? ascAuthor(meta.author) : user ? `    <author name="${xmlEsc(user)}"></author>\n` : '')
      + (meta && meta.comment ? `    <comment>${xmlEsc(meta.comment)}</comment>\n` : '')
      + '  </creatorinfo>\n'
      + '  <processinfo>\n'
      + '    <process>transfer</process>\n'
      + '    <ignore>\n'
      + '      <pattern>.DS_Store</pattern>\n'
      + '      <pattern>ascmhl</pattern>\n'
      + '    </ignore>\n'
      + '  </processinfo>\n'
      + '  <hashes>\n' + hashes + '\n  </hashes>\n'
      + '</hashlist>\n';

    writeFileAtomic(path.join(dir, name), xml, freeTmp(path.join(dir, name)));

    // The chain references every generation by its C4 identifier. It is READ
    // BACK from disk rather than hashed from the string above, so the recorded
    // identifier is the one covering the bytes that actually landed.
    const onDisk = fs.readFileSync(path.join(dir, name));
    const c4 = await c4Id(onDisk);

    await addToChain(dir, { seq, name, c4 }, meta);

    return name;
  } catch (_) { return null; }
}
function writeMHL(destPath, algo, entries, meta){
  try {
    if (algo!=='md5' && algo!=='xxh64') return null;      // classic MHL: MD5 or xxHash64 only
    const tag = algo==='md5' ? 'md5' : 'xxhash64be';
    const name = ((meta && meta.stem) || path.basename(destPath)) + '.mhl';
    const startIso  = isoSec(meta && meta.startMs ? meta.startMs : Date.now());
    const finishIso = isoSec(Date.now());
    let user=''; try { user = os.userInfo().username || ''; } catch(_){}
    const host = os.hostname() || '';
    const hashes = entries.filter(e => !inHistory(e.rel))
      .sort((a,b)=> a.rel<b.rel?-1 : a.rel>b.rel?1 : 0)
      .map(e => {
        const rel = nfc(e.rel.replace(/\\/g,'/'));
        const mtime = isoSec(e.mtimeMs || Date.now());
        return '  <hash>\n'+
               '    <file>'+xmlEsc(rel)+'</file>\n'+
               '    <size>'+(e.size||0)+'</size>\n'+
               '    <lastmodificationdate>'+mtime+'</lastmodificationdate>\n'+
               '    <'+tag+'>'+e.hash+'</'+tag+'>\n'+
               '    <hashdate>'+finishIso+'</hashdate>\n'+
               '  </hash>';
      }).join('\n');
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n'+
      '<hashlist version="1.0">\n'+
      '  <creatorinfo>\n'+
      '    <username>'+xmlEsc(user)+'</username>\n'+
      '    <hostname>'+xmlEsc(host)+'</hostname>\n'+
      '    <tool>INGESTO '+app.getVersion()+'</tool>\n'+
      '    <startdate>'+startIso+'</startdate>\n'+
      '    <finishdate>'+finishIso+'</finishdate>\n'+
      '  </creatorinfo>\n'+
      hashes+'\n'+
      '</hashlist>\n';
    writeFileAtomic(path.join(destPath, name), xml);
    return name;
  } catch(_) { return null; }
}
// ── Verify Folder: read back an existing checksum list or MHL and re-check ──
const VERIFY_SKIP = new Set(['.DS_Store','.Spotlight-V100','.Trashes','.fseventsd','.TemporaryItems']);
// AppleDouble sidecars: on filesystems without native macOS metadata support
// (exFAT cards, SMB/NAS), macOS shadows every file with a "._<name>" companion
// holding Finder metadata. They are not media, and the OS rewrites them behind
// our back on the destination — so in SECURE/PRO they show up as checksum
// mismatches on files that are actually fine (reported in the field: 5/10
// "corrupted" files, all of them ._*.m4v). Skip them everywhere: transfer scan,
// sentinel tracking, and Verify's extra-file listing. Directories are never
// filtered by this (a folder legitimately named "._x" is copied normally).
function isAppleDouble(entry) {
  return entry.isFile() && entry.name.startsWith('._');
}
// Recursively list every file under root as {abs, rel} (rel uses forward slashes).
function scanDirFiles(root) {
  const out = [];
  (function walk(dir) {
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch(_) { return; }
    for (const e of entries) {
      if (VERIFY_SKIP.has(e.name) || isAppleDouble(e)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else out.push({ abs: full, rel: nfc(path.relative(root, full).replace(/\\/g, '/')) });
    }
  })(root);
  return out;
}
// Look for a TeraCopy-style checksum list (<basename>.xxh/.xxh3/.md5) at the root
// of destPath. Prefer this over MHL when both exist — it also covers xxHash128,
// which classic MHL cannot express.
// Offload: ours, when the card brought one of its own (ownSidecarStem). `stem`: its name
// without the extension.
function readChecksumListFile(destPath) {
  const base = newestSidecarStem(destPath);
  const EXT_ALGO = { '.xxh':'xxh64', '.xxh3':'xxh128', '.md5':'md5' };
  for (const ext of Object.keys(EXT_ALGO)) {
    const file = base + ext;
    const fp = path.join(destPath, file);
    let cst = null; try { cst = fs.statSync(fp); } catch (_) { continue; }
    if (!cst.isFile() || cst.size > MANIFEST_MAX_BYTES) continue;
    try {
      const lines = fs.readFileSync(fp, 'utf8').replace(/^﻿/, '').split('\n').map(l => l.replace(/\r?\n?$/, '').replace(/^\s+/, '')).filter(Boolean);
      const entries = [];
      for (const line of lines) {
        const m = line.match(/^([0-9a-fA-F]+)\s+\*(.+)$/);
        if (m) entries.push({ rel: nfc(m[2].replace(/\\/g,'/')), hash: m[1] });
      }
      if (entries.length) return { algo: EXT_ALGO[ext], file, stem: base, entries };
    } catch(_) {}
  }
  return null;
}
// Every path an ASC MHL history vouches for, across all its generations.
// Only the paths: this is used to answer "is this file covered by a manifest",
// never to verify a hash.
function readAscMhlRels(destPath) {
  const out = new Set();
  const dir = path.join(destPath, 'ascmhl');
  let names; try { names = fs.readdirSync(dir); } catch (_) { return out; }
  for (const n of names) {
    if (!/\.mhl$/i.test(n)) continue;
    const fp = path.join(dir, n);
    try {
      // A manifest is data, and data has no business being 300 MB. Checked
      // before reading, not after: readFileSync on a huge file is the crash.
      const st = fs.statSync(fp);
      if (!st.isFile() || st.size > MANIFEST_MAX_BYTES) continue;
      const xml = fs.readFileSync(fp, 'utf8');
      const re = /<path\b[^<>]*>([^<]*)<\/path>/g;   // Offload: no "<" in it, or a broken file takes minutes
      let m;
      while ((m = re.exec(xml))) {
        const rel = m[1].trim()
          .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
          .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
        if (rel) out.add(nfc(rel.replace(/\\/g, '/')));
      }
    } catch (_) {}
  }
  return out;
}
// "Is this file covered by a manifest in this folder?"
//
// Offload: the files of the history itself are in no list. Its index vouches for each
// manifest it names, and for itself.
function readHistoryRels(destPath) {
  const out = new Set();
  const chain = readChain(path.join(destPath, 'ascmhl', 'ascmhl_chain.xml'));
  if (!chain || chain.damaged || !chain.rows.length) return out;
  out.add('ascmhl/ascmhl_chain.xml');
  for (const r of chain.rows) out.add(nameKey('ascmhl/' + r.file));
  return out;
}
// Handed to inspectCard, which decides which files may be SKIPPED on the next
// ingest of the same card. A sentinel record plus a file of the right size is
// not proof that a good copy is there: a truncated file repadded to its old
// size, a file replaced by another of the same length, a folder restored from
// an incomplete backup all pass that test. The proof a Verify run would use
// tomorrow is the manifest, so it is the proof used here.
//
// One read per folder per inspection, no hashing: the decision has to be
// instant on a card the operator has just plugged in.
function hasManifestFile(folder) {
  const base = newestSidecarStem(folder);
  for (const ext of ['.xxh', '.xxh3', '.md5', '.mhl'])
    try { if (fs.statSync(path.join(folder, base + ext)).isFile()) return true; } catch (_) {}   // Offload: a folder is no list
  try { return fs.readdirSync(path.join(folder, 'ascmhl')).some(n => /\.mhl$/i.test(n)); }
  catch (_) { return false; }
}
function makeManifestHas() {
  const cache = new Map(), histories = new Map();
  const setFor = (folder) => {
    let set = cache.get(folder);
    if (!set) {
      set = new Set();
      try { const ck = readChecksumListFile(folder); if (ck) for (const e of ck.entries) set.add(nfc(e.rel)); } catch (_) {}
      try { const mh = readMHLFile(folder);          if (mh) for (const e of mh.entries) set.add(nfc(e.rel)); } catch (_) {}
      try { for (const r of readAscMhlRels(folder)) set.add(r); } catch (_) {}
      cache.set(folder, set);
    }
    return set;
  };
  const historyFor = (folder) => {   // Offload
    if (!histories.has(folder)) { let set = new Set(); try { set = readHistoryRels(folder); } catch (_) {} histories.set(folder, set); }
    return histories.get(folder);
  };
  return {
    // Does this folder carry a manifest at all? Not every verified ingest
    // leaves one: the checksum list is a switch the operator can turn off, and
    // a manifest write can fail. Demanding an entry from a folder that has no
    // manifest would make "copy new files only" re-copy a 512 GB card in full
    // for those users, which is not a safety gain, only a cost.
    // The FILE, not the entries. A manifest that exists but reads as empty (a
    // truncated write, a tool that rewrote it, a hand-edited list) is not the
    // same as a folder that never had one: it claims to vouch for the folder,
    // so it is what decides, and a file it does not list is copied again.
    any:  (folder)      => setFor(folder).size > 0 || hasManifestFile(folder),
    has:  (folder, rel) => (inHistory(rel) && historyFor(folder).has(nameKey(String(rel).replace(/\\/g, '/'))))   // Offload
                           || setFor(folder).has(nfc(String(rel).replace(/\\/g, '/'))),
  };
}
// Look for a classic MHL (<basename>.mhl) at the root of destPath. Only MD5 and
// xxHash64 exist in classic MHL, matching what ingesto itself ever writes.
function readMHLFile(destPath) {
  const base = newestSidecarStem(destPath);   // Offload
  const file = base + '.mhl';
  const fp = path.join(destPath, file);
  let mst = null; try { mst = fs.statSync(fp); } catch (_) { return null; }
  if (!mst.isFile() || mst.size > MANIFEST_MAX_BYTES) return null;
  try {
    const xml = fs.readFileSync(fp, 'utf8');
    const blocks = xmlBlocks(xml, 'hash').map(x => x.body);   // Offload
    if (!blocks.length) return null;
    let algo = null;
    const entries = [];
    for (const b of blocks) {
      const relM = b.match(/<file>([^<]*)<\/file>/);
      const md5M = b.match(/<md5>([0-9a-fA-F]+)<\/md5>/);
      const xxhM = b.match(/<xxhash64be>([0-9a-fA-F]+)<\/xxhash64be>/);
      if (!relM) continue;
      // Unescape in REVERSE order of xmlEsc (which does & first): &lt;/&gt; must
      // come before &amp;, or "a&amp;lt;b" wrongly becomes "a<b".
      const rel = nfc(relM[1].replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&'));
      // Size and modification date are parsed too, so a manifest that has to be
      // rewritten (after a retry) keeps them instead of resetting every entry
      // to size 0 and today's date.
      const szM = b.match(/<size>(\d+)<\/size>/);
      const mtM = b.match(/<lastmodificationdate>([^<]*)<\/lastmodificationdate>/);
      const size = szM ? Number(szM[1]) : 0;
      let mtimeMs = 0;
      if (mtM) { const t = Date.parse(mtM[1].trim()); if (isFinite(t)) mtimeMs = t; }
      if (md5M) { algo = 'md5'; entries.push({ rel, hash: md5M[1], size, mtimeMs }); }
      else if (xxhM) { algo = 'xxh64'; entries.push({ rel, hash: xxhM[1], size, mtimeMs }); }
    }
    if (entries.length) return { algo, file, stem: base, entries, complete: entries.length === blocks.length };
  } catch(_) {}
  return null;
}
// Sidecar files ingesto itself writes — excluded from the "extra files" list,
// since they're not footage the user needs to be alerted about.
// Residue this app leaves behind on purpose: a quarantined bad copy, or a temp
// file from a run that was killed. Neither is an "extra file the user added".
function isIngestoResidue(name) {
  return name.endsWith(FAILED_SUFFIX) || name.endsWith(PART_SUFFIX);
}
// A half-written sidecar/report temp: our own bookkeeping, not the user's media.
function isIngestoTemp(name) { return name.endsWith(ATOMIC_TMP_SUFFIX); }
// The shooting note written after the copy. It is deliberately NOT in the
// manifest: a text file people open and correct would then be read back as
// "corrupted". Recognised by its name AND by its first line, so a rush that
// happens to be called "001_note.txt" is never waved through on the name alone.
// The note is markdown, "001_note.md", and its first line is the same header
// as a level-1 title. Folders written by earlier versions hold the .txt form:
// both stay ours.
const NOTE_HEADER = 'ingesto - Shooting Note';
function isShootingNote(rel, abs) {
  if (!/^[^/]*_note\.(txt|md)$/.test(rel)) return false;   // root of the folder only
  if (!abs) return false;
  try {
    if (!fs.lstatSync(abs).isFile()) return false;   // Offload: a pipe would hold the app for ever
    const fd = fs.openSync(abs, 'r');
    const buf = Buffer.alloc(64);
    let n = 0;
    try { n = fs.readSync(fd, buf, 0, 64, 0); } finally { fs.closeSync(fd); }
    const head = buf.subarray(0, n).toString('utf8');
    return /\.md$/.test(rel) ? head.startsWith('# ' + NOTE_HEADER) : head.startsWith(NOTE_HEADER);
  } catch (_) { return false; }
}
// A value from the interface written into the markdown header of the note:
// "A_001" or "*B*" must read as typed, not as italics.
function mdEscapeText(v) { return String(v == null ? '' : v).replace(/[\\`*_{}\[\]<>#|~]/g, '\\$&'); }
function isIngestoSidecar(rel, destBase, abs) {
  // `rel` is the path RELATIVE TO THE DESTINATION FOLDER, forward slashes, and
  // it keeps its folders: the ASC MHL test below needs them. Passing a
  // basename here would make that test unmatchable and push the whole ascmhl
  // directory into "extra files" on every Verify.
  // The ASC MHL history and the recovery copies of an unreadable report are
  // files ingesto writes itself; listing them back as "extra files (not in
  // manifest)" would make the operator doubt a folder the application had just
  // produced.
  if (inHistory(rel)) return true;   // Offload: a card can bring the folder in other capitals
  if (rel === RESUME_FILE) return true;   // an ingest that was stopped (resume.js)
  if (/^INGESTO_report(\.unreadable)?(-\d+)?\.(html|csv|json)$/.test(rel)) return true;
  // Offload: <roll>.offload.xxh and so on as well (ownSidecarStem). Capitals count, accents do not.
  { const n = sidecarNumber(destBase, rel), stem = nfc(ownStem(destBase, n));
    if (n >= 0 && ['.xxh', '.xxh3', '.md5', '.mhl'].some(x => nfc(rel) === stem + x)) return true; }
  return isShootingNote(rel, abs);
}

module.exports = { inHistory, isHistoryIndex, ownSidecarStem, cameWithCard, historyNames, historyIsOurs, listsAmong, isGeneration, ownLists, ATOMIC_TMP_SUFFIX, writeFileAtomic, writeChecksumList, MANIFEST_MAX_BYTES, ASCMHL_ALGOS, C4_ALPHABET, c4Id, ascIso, ascNextSeq, ascSideMd5, writeAscMhl, writeMHL, VERIFY_SKIP, isAppleDouble, scanDirFiles, readChecksumListFile, readAscMhlRels, hasManifestFile, makeManifestHas, readMHLFile, isIngestoResidue, isIngestoTemp, NOTE_HEADER, isShootingNote, mdEscapeText, isIngestoSidecar };
