// Shared test harness: the real engine, run outside Electron.
//
// Loads src/main/main.js with a stand-in for the `electron` module, keeps
// every IPC handler it registers, and gives the tests what they need to run
// a real ingest on real folders: temporary folders, deterministic card
// contents, and a way to describe what an ingest left on disk.
//
//   const H = require('./lib/harness');
//   const { call } = H.loadMain();                // once per process
//   const card = H.card(H.fresh('card'), H.CARD_CLASSIC);
//   const results = await call('start-copy', {...});
//   const snap = H.snapshotTree(dest);            // {rel: {size, hash}} for every file
//
// Nothing here knows about any particular test: it is the part every
// outside-in test used to copy.
const fs     = require('fs');
const path   = require('path');
const os     = require('os');
const crypto = require('crypto');
const Module = require('module');

const ROOT = path.join(__dirname, '..', '..');

// ── Temporary folders ──────────────────────────────────────────────────────
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ingesto-test-'));
function fresh(name) {
  const d = path.join(TMP, name);
  fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function cleanup() { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {} }

// ── Deterministic file contents ────────────────────────────────────────────
// The same name and size always give the same bytes, on every machine, so a
// hash recorded on one machine means the same thing on another.
function bytes(name, size) {
  const out = Buffer.alloc(size);
  let seed = crypto.createHash('sha256').update(name).digest();
  for (let off = 0; off < size; off += seed.length) {
    seed.copy(out, off, 0, Math.min(seed.length, size - off));
    seed = crypto.createHash('sha256').update(seed).digest();
  }
  return out;
}
// Writes the files of a card: { 'DIR/FILE.EXT': size | 'literal text' | null (empty folder) }.
// Every file gets a fixed modification time, so a run on another day leaves
// the same card behind.
const FIXED_MTIME = new Date('2026-01-15T10:00:00Z');
function card(dir, files) {
  for (const [rel, what] of Object.entries(files)) {
    const p = path.join(dir, rel);
    if (what === null) { fs.mkdirSync(p, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, typeof what === 'number' ? bytes(rel, what) : what);
    fs.utimesSync(p, FIXED_MTIME, FIXED_MTIME);
  }
  return dir;
}
// Offload: what a result says of its failed files (main.js markCards), for a retry of files that
// did not fail: size, date and sample as they are on the card now.
async function sameCard(dir, rels) {
  const { fileSample } = require('../../src/main/card-days');
  const seen = rels.map(rel => { const s = fs.statSync(path.join(dir, rel)); return { rel, size: s.size, mtimeMs: s.mtimeMs }; });
  return { seen, proven: await Promise.all(seen.map(async f => ({ ...f, sample: await fileSample(path.join(dir, f.rel)) }))) };
}
// A card the way a camera leaves it: nested folders, big and small files, an
// empty folder, the litter macOS adds, a file with an accent in its name.
const CARD_CLASSIC = {
  'PRIVATE/M4ROOT/CLIP/C0001.MP4': 3 * 1024 * 1024 + 123,
  'PRIVATE/M4ROOT/CLIP/C0001M01.XML': 4096,
  'PRIVATE/M4ROOT/CLIP/C0002.MP4': 1024 * 1024,
  'PRIVATE/M4ROOT/CLIP/C0002M01.XML': 4100,
  'PRIVATE/M4ROOT/MEDIAPRO.XML': 900,
  'DCIM/100MSDCF/DSC00001.JPG': 50 * 1024,
  'DCIM/100MSDCF/DSC00002.JPG': 0,
  'DCIM/100MSDCF/Été_01.JPG': 1200,
  'AUDIO/take 1.wav': 70000,
  'EMPTY': null,
  '.DS_Store': 'litter',
  'DCIM/._DSC00001.JPG': 'apple double',
};

// ── The real engine ────────────────────────────────────────────────────────
let loaded = null;
function loadMain(opts = {}) {
  if (loaded) return loaded;
  const handlers = {};
  const sent = [];                           // every message sent to the window
  const userData = fresh('userData');
  const webContents = { send: (ch, payload) => sent.push({ ch, payload }), isDestroyed: () => false };
  // Offload: stand-ins for what the menu bar front end uses (tray, windows,
  // Dock, notifications), each keeping a record of what was done with it, so a
  // test can run the ready path (opts.ready) and look at the result.
  const made = { blocks: [], windows: [], trays: [], dock: [], notifications: [], notes: [], noteSays: 'show', focus: 0, appEvents: {}, menus: [] };
  class FakeWindow {
    constructor(o) {
      this.opts = o || {}; this.visible = false; this.destroyed = false; this.events = {}; this.bounds = { x: 0, y: 0, width: (o && o.width) || 0, height: (o && o.height) || 0 };
      const self = this;
      this.webContents = { sent: [], send(ch, payload, ...more) { this.sent.push({ ch, payload, more }); }, isDestroyed: () => self.destroyed,
        on() {}, once() {}, setWindowOpenHandler() {}, openDevTools() {} };
      made.windows.push(this);
    }
    static getAllWindows() { return made.windows.filter(w => !w.destroyed); }
    on(ev, fn) { (this.events[ev] = this.events[ev] || []).push(fn); return this; }
    once(ev, fn) { return this.on(ev, fn); }
    emit(ev, ...a) { for (const fn of (this.events[ev] || [])) fn(...a); }
    loadFile(f) { this.file = f; return Promise.resolve(); }
    show() { this.visible = true; } showInactive() { this.visible = true; this.inactive = (this.inactive || 0) + 1; } hide() { this.visible = false; } focus() { this.focused = (this.focused || 0) + 1; }
    isVisible() { return this.visible; } isDestroyed() { return this.destroyed; } isMinimized() { return false; }
    restore() {} minimize() {} maximize() {} unmaximize() {} isMaximized() { return false; }
    close() { this.destroyed = true; this.emit('closed'); }
    setSize(w, h) { this.bounds.width = w; this.bounds.height = h; } setPosition(x, y) { this.bounds.x = x; this.bounds.y = y; }
    getBounds() { return Object.assign({}, this.bounds); }
    setAlwaysOnTop(on) { this.alwaysOnTop = on; } setVisibleOnAllWorkspaces() {}
  }
  class FakeTray {
    constructor(img) { this.image = img; this.title = ''; this.titles = []; this.events = {}; made.trays.push(this); }
    on(ev, fn) { (this.events[ev] = this.events[ev] || []).push(fn); }
    setToolTip(t) { this.toolTip = t; } setImage(img) { this.image = img; } setTitle(t) { this.title = t; this.titles.push(t); }
    getBounds() { return { x: 1200, y: 0, width: 24, height: 24 }; } popUpContextMenu(m) { made.menus.push(m); }
  }
  // made.noteSays: the event macOS answers with, 'show', 'failed' or '' for none.
  class FakeNotification {
    constructor(o) { this.o = o; this.events = {}; made.notes.push(this); }
    show() { made.notifications.push(this.o); if (made.noteSays) setImmediate((ev) => this.emit(ev), made.noteSays); }
    on(ev, fn) { (this.events[ev] = this.events[ev] || []).push(fn); return this; }
    emit(ev, ...a) { for (const fn of (this.events[ev] || [])) fn({}, ...a); }
    static isSupported() { return true; }
  }
  const electron = {
    app: { whenReady: () => (opts.ready ? Promise.resolve() : new Promise(() => {})),
           on: (ev, fn) => { (made.appEvents[ev] = made.appEvents[ev] || []).push(fn); },
           requestSingleInstanceLock: () => true, quit: () => {},
           getVersion: () => opts.version || 'test', getPath: () => userData, getName: () => 'ingesto',
           isPackaged: false, setAboutPanelOptions: () => {},
           dock: { hide: () => made.dock.push('hide'), show: () => { made.dock.push('show'); return Promise.resolve(); } },
           focus: () => { made.focus++; }, getLoginItemSettings: () => ({ openAtLogin: false }), setLoginItemSettings: () => {} },
    BrowserWindow: FakeWindow,
    Tray: FakeTray,
    Notification: FakeNotification,
    nativeImage: { createFromPath: (p) => ({ path: p, setTemplateImage() {}, isEmpty: () => false }) },
    Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => ({ items: t }) },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; }, on: (ch, fn) => { handlers[ch] = fn; } },
    dialog: Object.assign({ showMessageBox: async () => ({ response: 1 }) }, opts.dialog || {}),
    screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 875 }, workArea: { x: 0, y: 25, width: 1440, height: 875 } }),
              getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 25, width: 1440, height: 875 } }) },
    shell: { openPath: async () => {}, showItemInFolder: () => {}, openExternal: async () => {} },
    nativeTheme: opts.nativeTheme,   // Offload: light or dark; most tests have none
    // Offload: which blocks are held, by their number.
    powerSaveBlocker: { start: () => { made.nextBlock = (made.nextBlock || 0) + 1; made.blocks.push(made.nextBlock); return made.nextBlock; }, stop: (id) => { made.blocks = made.blocks.filter(b => b !== id); }, isStarted: (id) => made.blocks.includes(id) },
  };
  const realLoad = Module._load;
  Module._load = function (req, ...rest) { if (req === 'electron') return electron; return realLoad.call(this, req, ...rest); };
  require(path.join(ROOT, 'src', 'main', 'main.js'));
  const call = (ch, ...args) => {
    if (!handlers[ch]) throw new Error('no IPC handler for ' + ch);
    return handlers[ch]({ sender: webContents }, ...args);
  };
  loaded = { call, handlers, sent, userData, electron, made };   // Offload: made
  return loaded;
}

// ── What an ingest left on disk ────────────────────────────────────────────
function sha(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 16); }
// Every file under `dir`, with its size and a hash of its bytes. Empty
// folders are listed too (as "DIR/"): the engine recreates them on purpose.
function snapshotTree(dir, normalise) {
  const out = {};
  (function walk(d) {
    const entries = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    if (!entries.length && d !== dir) { out[path.relative(dir, d).split(path.sep).join('/') + '/'] = { dir: true }; return; }
    for (const e of entries) {
      const p = path.join(d, e.name), rel = path.relative(dir, p).split(path.sep).join('/');
      if (e.isDirectory()) walk(p);
      else {
        const st = fs.statSync(p);
        // The engine copies the card's dates onto the copies: a file that
        // kept the card's date says "card", one written by the run says "run".
        const mtime = Math.abs(st.mtimeMs - FIXED_MTIME.getTime()) < 2000 ? 'card' : 'run';
        // A file described by its text (after `normalise` blanked what depends
        // on the machine) is compared by that text alone: its size in bytes
        // still depends on the user and machine names it carried.
        const text = normalise ? normalise(rel, fs.readFileSync(p, 'utf8')) : null;
        out[rel] = text != null ? { mtime, text } : { size: st.size, mtime, hash: sha(p) };
      }
    }
  })(dir);
  return out;
}

module.exports = { ROOT, TMP, fresh, cleanup, bytes, card, sameCard, CARD_CLASSIC, FIXED_MTIME, loadMain, snapshotTree, sha };
