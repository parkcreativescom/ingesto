// ═══════════════════════════════════════════════════════
// Ingest history: on the drives, and on this computer
// ═══════════════════════════════════════════════════════
// The centre column holds more than the volumes, or it would sit empty as
// soon as they are listed. It carries the history, in one of two views:
//   Drives    what was ingested on the destinations currently loaded, READ
//             BACK from the reports written on those drives: it survives a
//             restart, and a drive that arrives from another machine brings
//             its history with it.
//   Computer  what THIS computer ingested, kept in its own data folder
//             (local-history.js): it stays when a drive is erased or
//             unplugged. Recorded only while S.historyLocal is on.
// Nothing here is kept in memory.
let _sessBusy = false, _sessAgain = false;
let _sessRows = [];   // what is on screen right now, so Clear hides exactly that
// One line of the history, identified by what the report records about it.
// The date carries the minute, so a counter and a card name reused on another
// shoot make another key.
function historyKey(r){ return [r && r.n, r && r.card, r && r.date].map(x => String(x == null ? '' : x)).join('|'); }
// Clearing the history hides the lines currently listed. It deletes nothing:
// the history is read from the INGESTO_report files on the destinations, which
// are the record handed to the client, and the app has no business erasing
// them. The hidden keys are kept in the preferences so a cleared history stays
// cleared after a restart, and the empty state offers to show it again.
async function clearIngestHistory(){
  if(historyViewNow() === 'computer') return deleteLocalHistory();
  if(!_sessRows.length) return;
  if(!await askConfirm({ title: tr('Clear the ingest history?'),
                         paragraphs: [tr('The lines are only hidden in ingesto. The reports on the drives are kept, untouched.')],
                         action: tr('Clear history') })) return;
  const keep = Array.isArray(S.historyHidden) ? S.historyHidden : [];
  const add = _sessRows.map(row => historyKey(row.rec));
  // Capped so the preferences file cannot grow without end: the oldest keys go
  // first, and they belong to drives long gone from the list anyway.
  S.historyHidden = [...new Set(keep.concat(add))].slice(-5000);
  S.historyClearedAt = new Date().toISOString();
  persistPrefs();
  refreshSessionLog();
}
function restoreIngestHistory(){
  S.historyHidden = [];
  S.historyClearedAt = '';
  persistPrefs();
  refreshSessionLog();
}
// The history kept on this computer, deleted for good, after a confirmation
// that says so. The reports on the drives are not involved.
async function deleteLocalHistory(){
  if(!await askConfirm({ title: tr('Delete the history kept on this computer?'),
                         paragraphs: [tr('Every ingest recorded on this computer is removed from it. The reports on the drives are kept, untouched.')],
                         action: tr('Delete history') })) return;
  try{ await window.ingesto.historyLocalClear(); }catch(_){}
  refreshSessionLog();
  renderHistorySettings();
}
// Records a run in the history kept on this computer: its cards, when it
// ended and where they were written. A failure is said, not hidden: the person
// counts on this history when the drives are gone.
async function keepLocalHistory(built){
  const ts = Date.now();
  const dests = built.runDests.map(d => ({ name: d.name || '', path: d.path }));
  let ok = false;
  try{ ok = await window.ingesto.historyLocalAppend(built.newRecs.map(rec => ({ ts, rec, dests }))); }catch(_){ ok = false; }
  if(ok === false) showToast('This ingest could not be added to the history kept on this computer. The reports on the drives are not affected.', 'warn', 9000);
}
// Which view is shown. Without a destination there is no drive to read, so
// the view is the computer's, whatever was chosen.
function historyViewNow(){ return (S.historyView === 'computer' || !S.dests.length) ? 'computer' : 'drives'; }
function setHistoryView(v){
  if(v !== 'drives' && v !== 'computer') return;
  S.historyView = v;
  refreshSessionLog();
}
// Offload: a roll of the panel with files that are damaged on the card. This
// computer's record says the copies are fine and keeps the number beside it
// (rec.offload.damaged); the report on the drives calls the card suspect. The
// record is shown and exported in the words of that report (buildRunRecords).
// Any other record, a failed one too, is given back as it is.
function historyShownRec(rec){
  const n = rec && rec.offload && rec.offload.damaged;
  if(!Number.isInteger(n) || n <= 0 || rec.rclass !== 'r-ok') return rec;
  return Object.assign({}, rec, { rclass: 'r-suspect',
    result: String(rec.result || 'OK').replace(/^OK/, `${n} file${n>1?'s':''} damaged`) });
}
// Offload: the sentence about a checksum file that was not written, '' when there is none. The
// copies are verified, but the line is yellow, as the panel's result was. This computer's record
// of a roll has the sentence; any other one has the engine's own entry for each list.
function historyNoList(rec){
  if(!rec || rec.rclass !== 'r-ok') return '';
  const said = rec.offload && rec.offload.listsMissing;
  if(typeof said === 'string' && said) return said;
  return (Array.isArray(rec.errs) ? rec.errs : []).some(e => e && e.phase === 'sidecar') ? 'Not every checksum file could be written.' : '';
}
// The entries of the computer's history, as rows of the list. A card whose
// folder is still on one of its drives can be opened there; one whose drives
// were erased or unplugged keeps its line and says so.
function localHistoryRows(entries){
  return (Array.isArray(entries) ? entries : []).map(e => {
    const here = e.dests.filter(d => d.present);
    return { rec: historyShownRec(e.rec), ts: e.ts, local: true,
             drives: e.dests.map(d => d.name || d.path), paths: e.dests.map(d => d.path),
             gone: here.length === 0,
             destPath: here.length ? here[0].path : '' };
  }).sort((a,b) => b.ts - a.ts);
}
async function refreshSessionLog(){
  const card = document.getElementById('sess-card');
  if(!card) return;
  const dests = S.dests.slice();
  // One read at a time: it touches the drives. A call that arrives during a
  // read is REMEMBERED rather than dropped. Dropping it would mean that dropping
  // two destinations in quick succession leaves the log describing only the
  // first.
  if(_sessBusy){ _sessAgain = true; return; }
  _sessBusy = true;
  try{
    const view = historyViewNow();
    if(view === 'computer'){
      let entries = [];
      try{ entries = await window.ingesto.historyLocalRead(); }catch(_){ entries = []; }
      const rows = localHistoryRows(entries);
      // Without a destination and with nothing kept, there is nothing to
      // show: the window stays as light as it opens.
      if(!dests.length && !rows.length){ card.style.display='none'; return; }
      _sessRows = rows;
      renderHistoryChoice(view);
      renderSessionLog(rows);
      card.style.display='flex';
      return;
    }
    renderHistoryChoice(view);
    // Each destination answers with the records of ITS report. The same ingest
    // written to two drives appears once, with both drive names beside it. The
    // date is part of the key: a roll offloaded again is a line of its own.
    const byKey = new Map();
    for(const d of dests){
      let res=null;
      try{ res = await window.ingesto.reportRead(d.path); }catch(_){ res=null; }
      if(!res || res.unreadable || !Array.isArray(res.records)) continue;
      for(const r of res.records){
        const key = historyKey(r);
        const prev = byKey.get(key);
        if(prev){
          prev.drives.push(d.name||d.path); prev.paths.push(d.path);
          // A card that failed on ANY destination is a card that failed.
          if(r.rclass==='r-err' || prev.rec.rclass==='r-err'){
            prev.rec = (r.rclass==='r-err') ? r : prev.rec;
          }
        }else{
          byKey.set(key, { rec:r, drives:[d.name||d.path], paths:[d.path], destPath:d.path });
        }
      }
    }
    // Lines cleared by the operator are hidden here, and only here: the reports
    // on the drives are the archival record and are never touched.
    const hidden = new Set(Array.isArray(S.historyHidden) ? S.historyHidden : []);
    // Of one name the newest comes first, by the date the report writes (dd.mm.yyyy hh:mm).
    const when = row => String(row.rec.date||'').replace(/^(\d\d)\.(\d\d)\.(\d{4})/, '$3$2$1');
    const rows=[...byKey.values()]
      .filter(row => !hidden.has(historyKey(row.rec)))
      .sort((a,b)=>String(b.rec.n||'').localeCompare(String(a.rec.n||'')) || when(b).localeCompare(when(a)));
    _sessRows = rows;
    renderSessionLog(rows);
    card.style.display='flex';
  } finally {
    _sessBusy = false;
    if(_sessAgain){ _sessAgain = false; refreshSessionLog(); }
  }
}
// Which lines are open. Kept across redraws (a new ingest redraws the list),
// not across restarts: it is a way of looking, not a setting.
const _sessOpen = new Set();
// The second line of an entry. Everything comes from the record written in the
// report on the drive: nothing is measured again, nothing is kept elsewhere.
// A report written by an older version may lack the timings: they read "-".
function sessDetails(row){
  const r=row.rec||{};
  const num=x=>(typeof x==='number'&&isFinite(x)&&x>0)?x:0;
  const copy=num(r.copyMs), v1=num(r.v1Ms), v2=num(r.v2Ms), total=copy+v1+v2;
  const bytes=num(Number(r.bytes));
  // Offload: none for a stopped card: its size is what the drives have, the time that of one run.
  const speed=(copy&&bytes&&r.result!=='canceled')?bytes/(copy/1000):0;
  const phases=[copy?`copy ${fmtReportDur(copy)}`:'', v1?`verify ${fmtReportDur(v1)}`:'', v2?`card re-read ${fmtReportDur(v2)}`:'']
    .filter(Boolean).join(' · ');
  const who=[r.operator, r.cam, r.pp].filter(x=>x).join(' · ');
  // user=true: the value is the user's (names, note), never translated.
  const cell=(k,v,wide,user)=>`<div class="sd-cell${wide?' sd-wide':''}"><div class="sd-k">${k}</div><div class="sd-v"${user?' data-i18n-skip':''}>${v}</div></div>`;
  return `<div class="sess-det">`
    + cell('DATE', esc(r.date||'-'))
    + (Number.isFinite(r.clips)?cell('CLIPS', esc(String(r.clips))):'')
    + cell('FILES', esc(String(r.files!=null?r.files:'-')))
    + cell('SIZE', bytes?esc(fmtSize(bytes)):'-')
    + cell('DURATION', total?esc(fmtReportDur(total)):'-')
    + cell('COPY SPEED', speed?esc(fmtSpd(speed)):'-')
    + cell('MODE', esc(r.mode||'-'))
    + (phases?cell('PHASES', esc(phases), true):'')
    + cell('DESTINATIONS', esc(row.drives.join(', ')), true, true)
    + (who?cell('OPERATOR · CAMERA · PROFILE', esc(who), true, true):'')
    + (r.note?cell('NOTE', `<div class="md-note">${mdToHtml(r.note)}</div>`, true, true):'')
    + (r.rclass==='r-err'||r.rclass==='r-suspect'?cell('RESULT', esc(r.result||''), true):historyNoList(r)?cell('RESULT', esc(historyNoList(r)), true):'')
    + `</div>`;
}
// "02.11.2026", from a time in ms.
function fmtDay(ts){
  const d=new Date(ts), p=x=>String(x).padStart(2,'0');
  return isNaN(d) ? '-' : `${p(d.getDate())}.${p(d.getMonth()+1)}.${d.getFullYear()}`;
}
// The two choices beside the title, the line under the list and the eraser
// follow the view shown.
function renderHistoryChoice(view){
  document.querySelectorAll('#sess-card .ss-opt').forEach(b => {
    const on = b.dataset.v === view;
    b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
    // Without a destination there is no drive to read.
    if(b.dataset.v === 'drives') b.disabled = !S.dests.length;
  });
  const fd=document.getElementById('sess-ft-drives'), fc=document.getElementById('sess-ft-computer');
  if(fd) fd.style.display = view === 'computer' ? 'none' : '';
  if(fc) fc.style.display = view === 'computer' ? '' : 'none';
  const clr=document.getElementById('sess-clear');
  if(clr){
    const t = view === 'computer' ? 'Delete the history kept on this computer' : 'Clear the history (the reports on the drives are kept)';
    clr.title = t; clr.setAttribute('aria-label', view === 'computer' ? t : 'Clear the ingest history');
  }
}
// How an ingest of the history ended, for its look (data-kind on the line).
// A copy that nothing read back is "copied", as in the summary. Offload: a card
// that is suspect because of damaged files has the panel's mark for them; both
// views say so at the start of the result.
function sessKind(rclass, readBack, result){
  return rclass==='r-err' ? 'failed' : rclass==='r-suspect' ? (/^\d+ files? damaged/.test(result||'') ? 'damaged' : 'partial') : readBack ? 'verified' : 'copied';
}
function renderSessionLog(rows){
  const list=document.getElementById('sess-list');
  const sum=document.getElementById('sess-sum');
  if(!list) return;
  const clr=document.getElementById('sess-clear');
  if(clr) clr.disabled = !rows.length;
  const local = historyViewNow() === 'computer';
  if(!rows.length && local){
    list.innerHTML = `<div class="sess-empty">${S.historyLocal
      ? 'Nothing has been ingested on this computer yet.'
      : 'The history is not kept on this computer. It can be switched on in Settings.'}</div>`;
    if(sum) sum.textContent='';
    return;
  }
  if(!rows.length){
    if(S.historyClearedAt){
      const d=new Date(S.historyClearedAt), p=x=>String(x).padStart(2,'0');
      const when=isNaN(d)?'':` on ${p(d.getDate())}.${p(d.getMonth()+1)}.${d.getFullYear()} at ${p(d.getHours())}:${p(d.getMinutes())}`;
      list.innerHTML=`<div class="sess-empty">History cleared${when}. The reports on the drives are untouched.`+
        `<button class="sess-restore">Show again</button></div>`;
      list.querySelector('.sess-restore').onclick = function(){ restoreIngestHistory(); };
    } else {
      list.innerHTML='<div class="sess-empty">Nothing has been ingested on these destinations yet.</div>';
    }
    if(sum) sum.textContent='';
    return;
  }
  const bytes=rows.reduce((a,r)=>a+(Number(r.rec.bytes)||0),0);
  // "Show it again" lives here too, not in the empty state only. Plug a second
  // drive that has its own history and the list is not empty any more: the way
  // back would disappear while the first drive's lines stayed hidden for ever.
  const hiddenN = local ? 0 : (Array.isArray(S.historyHidden) ? S.historyHidden : []).length;
  // The computer's history says how far back it goes: that is what an export
  // of a whole shoot is checked against.
  const since = local ? ` · since ${fmtDay(rows[rows.length-1].ts)}` : '';
  if(sum) sum.innerHTML = esc(`${rows.length} roll${rows.length>1?'s':''} · ${fmtSize(bytes)}${since}`)
    + (hiddenN ? ` · <button class="sess-restore">${hiddenN} hidden, show again</button>` : '');
  { const rb = sum && sum.querySelector('.sess-restore'); if(rb) rb.onclick = function(){ restoreIngestHistory(); }; }
  // Offload: the drive a destination is on, as driveName (main-drive.js) has it:
  // the destination is the project's folder, its name says nothing about the drive.
  // '' for a folder of this Mac. The top of a Windows drive, and a destination
  // without a path, keep the name they have.
  const driveOf=(p, name)=>{
    const s = String(p||''), mac = /^\/+Volumes\/+([^/]+)/.exec(s);
    if(mac) return mac[1];
    if(s.startsWith('/')) return '';
    const win = /^(?:([A-Za-z]:)|\\\\[^\\/]+[\\/]+([^\\/]+))[\\/]+[^\\/]/.exec(s);   // D:\x, \\server\share\x
    return win ? (win[1] ? win[1].toUpperCase() : win[2]) : (name||s);
  };
  list.innerHTML=rows.map((row,idx)=>{
    const r=row.rec;
    const cls=['r-ok','r-err','r-suspect'].includes(r.rclass)?r.rclass:'r-ok';
    // "VERIFIED" only for a mode that read the copy back (SECURE, PRO). A
    // FAST or SIZE CHECK line that went fine is COPIED: VERIFIED here would
    // contradict its own details, which say "not verified".
    const readBack = !['m-fast','m-sizecheck','m-verified'].includes(r.modeClass);
    const state=cls==='r-err'?'FAILED':(cls==='r-suspect'?'SUSPECT':(readBack?'VERIFIED':'COPIED'));
    // Two drives is the common case and reads better as a count; one drive is
    // named, because knowing WHICH one is the useful part. The name is the
    // user's and never translated; the hint on the box around it is ours, and
    // so is "this Mac". Offload: the whole path is in the hint.
    const paths=(row.paths||[]).filter(Boolean).join(', '), one=driveOf((row.paths||[])[0], row.drives[0]);
    const drives=row.drives.length>1?`${row.drives.length} drives`:(one||!row.drives.length)?`<span data-i18n-skip>${esc(one)}</span>`:'this Mac';
    const hint=row.gone?`Not on a connected drive any more${paths?': '+paths:''}`:paths;
    const open = _sessOpen.has(historyKey(r));
    return `<div class="sess-item${open?' open':''}" data-kind="${readBack && historyNoList(r) ? 'partial' : sessKind(cls, readBack, r.result)}"><div class="sess-row" role="button" tabindex="0" data-i="${idx}"
      aria-expanded="${open?'true':'false'}" aria-label="Details of ${esc(r.card||'')}">
      <svg class="sess-chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
      <span class="sess-n">${esc(r.n||'')}</span>
      <span class="sess-name">${esc(r.card||'')}</span>
      <span class="sess-folder">${esc(r.folder||r.card||'')}</span>
      <span class="sess-drives${row.gone?' gone':''}"${hint?` title="${esc(hint)}"`:''}>${drives}</span>
      <span class="sess-state">${state}</span>
      ${row.gone ? '<span class="sess-rev-off"></span>' : `<button class="sess-rev" data-i="${idx}" aria-label="Reveal ${esc(r.card||'')} on the destination" title="Reveal on the destination"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg></button>`}
    </div>${sessDetails(row)}</div>`;
  }).join('');
  // A click on the line, or Enter / Space, opens its details. The reveal
  // button keeps its own job.
  list.querySelectorAll('.sess-row').forEach(el=>{
    const row=rows[+el.dataset.i]; if(!row) return;
    const toggle=()=>{
      const k=historyKey(row.rec);
      if(_sessOpen.has(k)) _sessOpen.delete(k); else _sessOpen.add(k);
      const item=el.parentElement, on=_sessOpen.has(k);
      item.classList.toggle('open', on); el.setAttribute('aria-expanded', on?'true':'false');
    };
    el.addEventListener('click', e=>{ if(e.target.closest('.sess-rev')) return; toggle(); });
    el.addEventListener('keydown', e=>{ if(e.target!==el) return; if(e.key==='Enter'||e.key===' '){ e.preventDefault(); toggle(); } });
  });
  // The path is bound in a closure rather than interpolated into an onclick:
  // a folder name comes from a card, and a card is named by whoever formatted
  // it. Same rule as the volume rows.
  list.querySelectorAll('.sess-rev').forEach(btn=>{
    const row=rows[+btn.dataset.i]; if(!row) return;
    btn.addEventListener('click',()=>{
      // The folder comes from a report that lives on the destination, and that
      // drive can be a share anyone writes to. Keep the plain segments only:
      // no "..", no leading slash, nothing that could climb out of the drive.
      const folder=String(row.rec.folder||'').replace(/\\/g,'/').split('/')
        .filter(seg => seg && seg !== '.' && seg !== '..').join('/');
      const full=folder ? (row.destPath.replace(/\/+$/,'') + '/' + folder) : row.destPath;
      try{ window.ingesto.revealPath(full); }catch(_){}
    });
  });
}

function setCenterView(v){
  S.centerView = v;
  const onTf = (v === 'transfers') && S.copying;
  document.getElementById('tf-list').classList.toggle('on', onTf);
  // The queue takes the whole column. Left under it, the ingest history would
  // squeeze three cards and their destinations into a 200-pixel window.
  document.body.classList.toggle('tf-on', onTf);
  document.getElementById('vols-grid').style.display = onTf ? 'none' : '';
  // During an ingest the heading is the one beside the ring — INGEST QUEUE (N).
  // Keeping "Transfers" here as well would repeat the same word twice in 20
  // pixels.
  { const ct = document.getElementById('center-title');
    ct.textContent = 'Mounted Volumes';
    ct.style.display = onTf ? 'none' : ''; }
  { const vc = document.getElementById('vcnt');
    if(vc) vc.style.display = onTf ? 'none' : ''; }
  ['fb-system','fb-network','fb-showhidden','refresh-btn','vcnt-hidden'].forEach(id => {
    const el = document.getElementById(id); if(el) el.style.display = onTf ? 'none' : '';
  });
  if(onTf) tfPaint(); else renderVolumes();
}

// Sources and Destinations are locked for the whole ingest. The engine works
// from the list, the template, the counter and the mode as they were at START;
// a control that still answers a click during a run is a control that promises
// a change the copy will never make. Cancel, Pause and the view switch stay
// live — they are the two things the operator legitimately needs mid-run.
function setIngestLock(on){
  document.body.classList.toggle('ingesting', !!on);
  applyIngestLock();
}
// The CSS (body.ingesting .lockable) is what actually stops the clicks, and it
// keeps working on rows redrawn mid-ingest. Setting `disabled` on top of it is
// belt and braces — keyboard focus and Enter cannot reach a locked field
// either — so it is re-applied after every redraw of a locked area.
function applyIngestLock(){
  const on = document.body.classList.contains('ingesting');
  document.querySelectorAll('.lockable').forEach(root => {
    const els = root.matches('input,textarea,button,select')
      ? [root] : root.querySelectorAll('input,textarea,button,select');
    els.forEach(el => { el.disabled = on; });
    root.querySelectorAll('[draggable]').forEach(el => el.setAttribute('draggable', on ? 'false' : 'true'));
    // The formatted notes view is not a form field: disabled does not exist
    // for it, contenteditable does.
    root.querySelectorAll('[data-mdn-ed]').forEach(el => el.setAttribute('contenteditable', on ? 'false' : 'true'));
  });
}

function tfEnter(){
  tfInit();
  document.getElementById('tf-ring').style.display = '';
  document.getElementById('tf-stats').classList.add('on');
  setCenterView('transfers');
}

function tfExit(){
  S.tf = null; S._tfSig = ''; S.centerView = 'volumes';
  const rg = document.getElementById('tf-ring');   if(rg) rg.style.display = 'none';
  const st = document.getElementById('tf-stats');  if(st) st.classList.remove('on');
  const tl = document.getElementById('tf-list');   if(tl) tl.classList.remove('on');
  document.body.classList.remove('tf-on');
  const vg = document.getElementById('vols-grid'); if(vg) vg.style.display = '';
  const ct = document.getElementById('center-title');
  if(ct){ ct.textContent = 'Mounted Volumes'; ct.style.display = ''; }
  const vc = document.getElementById('vcnt'); if(vc) vc.style.display = '';
  ['fb-system','fb-network','fb-showhidden','refresh-btn'].forEach(id => {
    const el = document.getElementById(id); if(el) el.style.display = '';
  });
  renderVolumes();
}

function onProgress(d){
  // The model FIRST: the kiosk ring and the header ring both read the queue
  // figure straight out of it. Updating it afterwards would leave them one
  // event behind, and the ring would never reach 100% on the last card.
  tfProgress(d);
  if(S.kioskMode) kioskProgress(d);
  pushSpark(d.speed);

  const phase = d.phase==='verify' ? (d.pass==='source'?'Card re-read':'Verifying') : d.resumed ? 'Resuming' : 'Copying';
  const col   = d.phase==='verify' ? (d.pass==='source'?TF_COL.source:TF_COL.verify) : TF_COL.copy;
  const strip = document.getElementById('tf-stats');
  if(strip) strip.style.setProperty('--pb-color', col);

  const set = (id, html) => { const el=document.getElementById(id); if(el) el.innerHTML = html; };
  const txt = (id, t)    => { const el=document.getElementById(id); if(el) el.textContent = t; };

  { const t=document.getElementById('h-title');
    if(t) t.textContent = phase; }
  txt('h-file', d.currentFile || '-');
  // During verification the engine counts CHECKS — one per file per
  // destination, plus the source pass — because that is what its progress
  // measures. Labelling that figure "Files" would make a 168-file card read as
  // 504 files; the card heading keeps the card's own count, and this tile says
  // what it is actually counting.
  txt('h-files-label', d.phase === 'verify' ? 'Checks Remaining' : 'Files Remaining');
  set('h-files', `${d.remainingFiles} <span class="stot">(${d.totalFiles})</span>`);
  set('h-size',  fmtSizePair(d.totalBytes-d.copiedBytes, d.totalBytes));
  txt('h-spd', fmtSpd(d.speed));
  txt('h-eta', fmtEta(d.eta));
  txt('h-err', String(d.errors||0));
  const eb = document.getElementById('h-errbox');
  if(eb) eb.style.display = d.errors>0 ? '' : 'none';
}

function onComplete(R){
  dismissStopAsk();
  S.copying=false;
  setIngestLock(false);
  // Back to the volumes: the ingest is over, and the summary takes the stage.
  tfExit();
  // Increment counter by number of sources (not multiplied by destinations).
  // Count by PATH so two identically-named cards still advance it by two.
  const srcCount=[...new Set(R.map(r=>r.sourcePath||r.sourceName))].length;
  // The numbers actually written on disk, not whatever the field holds by now.
  const reportBase=(S.run && S.run.base!=null) ? S.run.base : S.counter;
  // A start the engine refused altogether wrote nothing: it is not an ingest.
  // It takes no counter and leaves no line in the reports or the history
  // (it used to: "FAILED, 0 files" for a card that was never touched).
  const notStarted = R.length>0 && R.every(r=>r.refused);
  { const after = counterAfterRun(S.run, R);
    S.counter = notStarted ? reportBase : (after != null ? after : reportBase+srcCount); }
  // If user had not overridden, keep auto mode
  renderCounter();
  updateBtn();persistPrefs();
  window.ingesto.setPowerBlock(false);
  // The records of this run, built once: the reports on the drives and the
  // history kept on this computer hold the same ones.
  let built = null;
  if(!notStarted){ try{ built = buildRunRecords(R, reportBase, S.run); }catch(e){ console.error('records', e); } }
  // The log reads the reports and the computer's history, so it is refreshed
  // AFTER both are written.
  const kept = (built && S.historyLocal) ? keepLocalHistory(built) : Promise.resolve();
  const reports = (built && S.run && S.run.report && S.run.report.any)
    ? updateReports(R, reportBase, S.run, built) : Promise.resolve();
  Promise.allSettled([kept, reports]).then(()=>{ refreshSessionLog(); renderHistorySettings(); });
  // Both read S.run.dests / S.run.sources and are asynchronous, so the snapshot
  // is handed to them explicitly and released only once they hold it.
  const run = S.run;
  // The window is already open by the time this settles, so a failure to
  // deliver comes back as a late remark rather than as nothing at all.
  sendIngestNotification(R, reportBase, run).then(()=>{
    if(S._ntfyFailed) addSummaryNote({ code:'NTFY',
      text:'The phone notification could not be sent.',
      detail: (S.ntfyServer||'ntfy.sh')+' did not answer ('+S._ntfyFailed+'). '+
              'Check the network or the topic name.' });
  }).catch(()=>{});
  runPostHook(R, run);
  runHandoff(R, run);
  // S.run is released at the END of this function, not here. The window is
  // built below, and driveNameOf, the mode line and the "every card is
  // accounted for" check all read the snapshot: released early, they would
  // silently fall back to whatever is on screen at that moment.

  // A refusal is not a result. When the engine turned the whole run away before
  // touching anything, an end-of-ingest window saying "Finished with Errors",
  // with a red cross, an errors count and a reason buried in a scrolling list,
  // would read as "the copy went wrong", and the operator would look at the
  // drive for half-written files that were never there.
  // It gets its own window, and only when EVERY card was refused: one refused
  // card out of three still leaves two real ingests to report.
  if(R.length && R.every(r=>r.refused)){
    // showSummary is what normally resets these; without it a late remark from
    // the hook or from ntfy would render the PREVIOUS run's notes.
    S._summaryNotes=[]; S._lateNotes=[]; renderSummaryNotes([]);
    // The kiosk plays its own sound; playing one here too would make it stutter.
    if(!S.kioskMode) playIngestSound(false);
    if(S.kioskMode) kioskAfterIngest(R); else showEngineRefusal(R);
    S.run = null;
    return;
  }
  if(S.kioskMode) kioskAfterIngest(R); else showSummary(R);
  S.run = null;
}

// The DRIVE, not the last folder before the card. Taking the second-to-last
// path segment works only for templates one level deep: with
// "{YYYY}-{MM}-{DD}/{counter}_{cardname}" it would name the date folder, and
// the window would read "the copy to 2026-09-09" instead of "the copy to
// NAS_BACKUP".
function driveNameOf(r){
  const dp = String((r && r.destPath) || '');
  const rel = String((r && r.relFolder) || '');
  // First answer: the drive the operator actually dropped in the destination
  // zone, by its own name. Everything else is a guess from a path.
  try{
    const known = ((S.run && S.run.dests) || S.dests || []);
    const norm = dp.replace(/\\/g,'/');
    for(const d of known){
      const dpath = String(d && d.path || '').replace(/\\/g,'/').replace(/\/+$/,'');
      if(dpath && (norm === dpath || norm.startsWith(dpath + '/')))
        return d.name || dpath.split('/').filter(Boolean).pop() || tr('the destination');
    }
  }catch(_){}
  let root = dp;
  if(rel){
    const tail = '/' + rel.replace(/\\/g,'/');
    const norm = dp.replace(/\\/g,'/');
    if(norm.endsWith(tail)) root = norm.slice(0, norm.length - tail.length);
  } else {
    root = dp.replace(/\\/g,'/').split('/').slice(0,-1).join('/');
  }
  const base = root.split('/').filter(Boolean).pop();
  return base || tr('the destination');
}

// Offload: what the errors of a result say about the CARD. An entry the engine refused
// (notTaken) counts as an error of the scan, but nothing failed to read: it was seen, and is
// still on the card. For the window, the kiosk and the phone.
//   left    the refused entries
//   scan    part of the card could not be listed
//   src     something could not be read from the card (scan errors too)
//   same    what a re-copy left alone because of the card (engine.js, notSameCard and scanCard),
//           or because it did not run at all (phase 'retry'): no drive had a part in it
//   failed  the files that failed, others: how many errors there are, without the refused and these
function cardTrouble(r){
  const errs=(r.errorList||[]), left=errs.filter(e=>e.notTaken), src=errs.filter(e=>e.origin==='source' && !e.notTaken), same=errs.filter(e=>e.notSame||e.gone||e.absent||e.notFound||e.phase==='retry');
  if(same.some(e=>e.phase==='retry')) return { left, same, src:false, scan:false, failed:[], others:0 };
  const aside=new Set(left.concat(same).map(e=>e.file)), failed=(r.failedFiles||[]).filter(f=>!aside.has(f));
  return { left, same, src:src.length>0, scan:!!r.scanIncomplete && (!left.length || src.some(e=>e.phase==='scan')),
           failed, others:Math.max((r.errors||0)-left.length-same.length, failed.length) };
}
// What the end-of-ingest window is allowed to say when something went wrong.
// The rule the twelve failures share: the title names the DRIVE or the CARD,
// never the number of errors, and the constant line is
// "Do not format this card." Which is true in all twelve.
function failureVerdict(R, ctx){
  const nameOf = driveNameOf;
  const KEEP = 'Do not format this card.';
  // The engine call itself failed and returned nothing. Without this case the
  // fall-through would produce "0 FILES DID NOT SURVIVE THE COPY TO 0 DRIVES".
  if(!R.length) return { title:['THE INGEST DID NOT','RUN'], cls:'t-bad', ico:'err',
    lead:'Nothing was written.', leadKind:'bad' };
  if(ctx.canceled){
    // In a batch, some cards may have finished. Naming the one that stopped
    // beats telling a complete card that it is incomplete.
    const stopped=[...new Set(R.filter(r=>r.canceled).map(r=>r.sourceName||'the card'))];
    return { title:['TRANSFER STOPPED'], cls:'t-warn', ico:'cancel', icoShape:'stop',
      lead:'Nothing was deleted. '+(stopped.length===1?stopped[0]:stopped.join(', '))+
           ' '+(stopped.length===1?'is':'are')+' not complete anywhere.', leadKind:'warn' };
  }

  // A card with nothing on it is not a failure. It must not come back as
  // "Finished with Errors", with the kiosk shouting "Call the boss!" and the
  // phone announcing an error, for an empty card.
  // EVERY entry, not "every entry with at most one error". An empty card sets
  // errors:1, and so does a refusal and a card that lost exactly one clip, so
  // the looser test would print "nothing was lost" over a batch that lost a
  // file.
  const empty = R.find(r=>r.emptyReason);
  if(empty && R.every(r=>r.emptyReason)){
    const n = empty.seenFiles||0;
    // Offload: the panel's date selection, not a file filter, left nothing.
    if(empty.emptyReason==='dates-out')
      return { title:['NO MEDIA FROM THE','SELECTED\u00a0DATES'], cls:'t-warn', ico:'cancel',
               lead:'Nothing was copied, and nothing was lost.', leadKind:'ok' };
    return empty.emptyReason==='filtered-out'
      ? { title:['THE FILE FILTER EXCLUDED', n===1?'THE ONLY FILE ON THIS\u00a0CARD'
                                                 :`ALL ${n}\u00a0FILES`], cls:'t-warn',
          ico:'cancel', lead:'Nothing was copied, and nothing was lost.', leadKind:'ok' }
      : { title:['THERE WAS NOTHING','ON THIS\u00a0CARD'], cls:'t-warn', ico:'cancel',
          lead:'Nothing was copied, and nothing was lost.', leadKind:'ok' };
  }
  // A card the engine refused is not a card that lost files: nothing was ever
  // written for it. It must not be counted among the failures below.
  // A refused card and an empty card are both "nothing happened here", and
  // both carry errors:1. Neither may be counted as a lost file below.
  const inert = r => !!(r.refused || r.emptyReason);
  const refusedCards = R.filter(r=>r.refused);
  // Offload: under a re-copy the first run did write: a drive that is not there now makes no
  // card "not started", and the files are as open as before.
  if(ctx.recopy && refusedCards.length && R.every(r=>inert(r) || r.success===true) && !ctx.canceled)
    return { title: R.some(r=>!inert(r) && (r.copiedFiles||0)>0) ? ['PART OF THIS CARD','WAS NOT\u00a0COPIED'] : ['NOTHING WAS COPIED','FROM THIS\u00a0CARD'], cls:'t-bad', ico:'err',
      lead:KEEP+(refusedCards.every(r=>r.refusalCode==='PF-E8') ? ' Connect the drive and re-copy\u00a0again.' : ' Re-copy\u00a0again.'), leadKind:'bad' };
  if(refusedCards.length && R.every(r=>inert(r) || r.success===true) && !ctx.canceled){
    const names=[...new Set(refusedCards.map(r=>r.sourceName||'a card'))];
    const copied = R.some(r=>!inert(r) && r.success===true && (r.copiedFiles||0)>0);
    return { title:[ names.length===1 ? `${names[0]} WAS NOT\u00a0STARTED`
                                      : `${names.length} CARDS WERE NOT\u00a0STARTED`,
                     copied ? 'THE OTHERS WERE\u00a0COPIED' : 'NOTHING WAS\u00a0COPIED' ],
             cls:'t-warn', ico:'cancel',
             lead:'Nothing was written for '+(names.length===1?'it':'them')+'.', leadKind:'warn' };
  }
  // Offload: a re-copy looks at single files, not at the whole card or at which drive answers,
  // so it never says that the card can go. A whole offload that reads every copy back does.
  const many=new Set(R.map(r=>r.sourcePath||r.sourceName)).size>1, it=many?'them':'it';
  // ctx.first: notes of this window say what comes before Start Ingest (summary.js, beforeStart).
  const NOT_YET=(many ? 'Do not format these cards yet.' : 'Do not format this card yet.')+' Offload '+it+' once more'+(ctx.readBack ? '' : ' in SECURE or\u00a0PRO')
    +(ctx.first ? ': read the notes below first, then press Start Ingest.' : ': press Start Ingest, and '+(many ? 'each whole card' : 'the whole card')+' goes into a new folder.')+' A green result clears\u00a0'+it+'.';
  if(ctx.ok && ctx.recopy) return { title:ctx.missingSidecars.length ? ctx.okTitle.split('\n') : [ctx.okTitle, 'THIS DOES NOT CLEAR THE\u00a0CARD'+(many?'S':'')], cls:'t-warn', ico:'cancel',
    lead:(ctx.missingSidecars.length && ctx.noVerify && !ctx.first ? ctx.noVerify+' cannot be re-verified later. ' : '')+NOT_YET, leadKind:'warn' };
  if(ctx.ok){
    if(ctx.missingSidecars.length) return { title:ctx.okTitle.split('\n'), cls:'t-warn', ico:'cancel',
      lead:'Every file was copied and verified.'+(ctx.noVerify ? ' '+ctx.noVerify+' cannot be re-verified later.' : ''),   // Offload
      leadKind:'warn' };
    return { title:[ctx.okTitle], cls:'t-ok', ico:'ok', lead:'', leadKind:'ok' };
  }
  // The worst outcome this application can produce: it gets the title, not
  // one line in a scrolling list.
  // Only when the copy really failed its comparison. A drive pulled out of the
  // socket also fails to rename the bad copy aside, and that headline would
  // then accuse a folder of holding a corrupt file that does not exist.
  if(R.some(r=>(r.errorList||[]).some(e=>e.notQuarantined && /mismatch/i.test(String(e.error||'')))))
    return { title:['A CORRUPT FILE IS SITTING','IN THE DELIVERED\u00a0FOLDER'], cls:'t-bad',
             ico:'err', lead:KEEP, leadKind:'bad' };
  // The re-copy worked, and the card is still the one the first run could not
  // read. Said here rather than in a remark, because the title is what decides
  // whether the card gets formatted.
  // Only when the re-copy itself went through. A retry that copied nothing
  // because the drive is full is a DRIVE failure, and this title would point
  // the operator at the card and the reader instead.
  if(ctx.retrySuspect && R.every(r=>r.success===true))
    return { title:['THE FILES WERE\u00a0RE-COPIED','THIS CARD IS STILL\u00a0SUSPECT'],
    cls:'t-bad', ico:'err', lead:KEEP+' Copy it again on another\u00a0reader.', leadKind:'bad' };
  // Offload: the same for a card with entries the engine never takes (notTaken): the re-copy
  // is good, and they are still on the card. Another reader would change nothing.
  if(ctx.retryLeft && R.every(r=>r.success===true))
    return { title:['THE FILES WERE\u00a0RE-COPIED','SOME ENTRIES ARE STILL ON THE\u00a0CARD'],
    cls:'t-bad', ico:'err', lead:KEEP+' Copy the entries below by\u00a0hand.', leadKind:'bad' };
  // Offload: and for a card of the run that is not complete: refused, files not proven yet on
  // a drive, or without its list. This window is about the files of the re-copy only, and
  // green here is read as "all of them may be formatted". open: retryOpen (summary.js). A file
  // that only another offload can bring is not left to copy.
  const open=ctx.retryOpen||[];
  if(open.length && R.every(r=>r.success===true)){
    const names=open.map(o=>o.name), n=open.reduce((a,o)=>a+o.can,0);
    return { title:['THE FILES WERE\u00a0RE-COPIED', open.length===1 ? `${names[0]} IS\u00a0NOT\u00a0COMPLETE` : `${open.length} CARDS ARE\u00a0NOT\u00a0COMPLETE`],
    cls:'t-bad', ico:'err', lead:'Do not format '+names.slice(0,3).join(', ')+(open.length>3?` and ${open.length-3} more`:'')+'.'
      +(open.some(o=>o.touched) ? '' : (open.length===1?' It was':' They were')+' not part of this\u00a0re-copy.')
      +(n ? ` ${n} file${n===1?' is':'s are'} left to\u00a0copy.` : open.every(o=>o.again) ? (open.length===1 ? ' Offload it\u00a0again.' : ' Offload them\u00a0again.') : ''), leadKind:'bad' };
  }
  // The card is the problem. Opposite conclusion from a drive failure, so it is
  // a different window: it does not talk about drives, and EJECT is withheld.
  const unstable=R.reduce((a,r)=>a+((r.unstableFiles&&r.unstableFiles.length)||0),0);
  if(unstable) return { title:['THIS CARD IS NOT GIVING','THE SAME DATA\u00a0TWICE'], cls:'t-bad',
    ico:'err', lead:KEEP+' Copy it again on another\u00a0reader.', leadKind:'bad' };
  // Offload: a re-copy without its card. Nothing of it was read, and no drive had a part in it.
  if(R.some(r=>(r.errorList||[]).some(e=>e.absent))) return { title:['THE CARD IS\u00a0NOT','CONNECTED'],
    cls:'t-bad', ico:'err', lead:KEEP+' Put the card in and re-copy\u00a0again.', leadKind:'bad' };
  // Offload: refused entries (notTaken) are all that went wrong: the card was read in full,
  // and no reader changes a name. With another error beside them that one has the title.
  { const T=R.filter(r=>!inert(r)).map(cardTrouble);
    if(T.some(t=>t.left.length) && T.every(t=>!t.others && !t.same.length)) return { title:['PART OF THIS CARD','WAS NOT\u00a0COPIED'],
      cls:'t-bad', ico:'err', lead:KEEP+' Copy the entries below by\u00a0hand.', leadKind:'bad' }; }
  // A share failing its SMB signature check: another reader would change
  // nothing, another way to reach the card would.
  if(R.some(r=>cardTrouble(r).scan)) return { title:['PART OF THIS CARD','COULD NOT BE\u00a0READ'],
    cls:'t-bad', ico:'err', leadKind:'bad',
    lead: R.some(r=>(r.errorList||[]).some(e=>isUnlistedFolder(e) && isSmbSignature(e.error)))
      ? KEEP+' Copy it again from another computer or\u00a0share.'
      : KEEP+' Copy it again on another\u00a0reader.' };
  const srcFail=R.some(r=>cardTrouble(r).src);
  if(srcFail) return { title:['THIS CARD COULD NOT','BE READ IN\u00a0FULL'], cls:'t-bad', ico:'err',
    lead:KEEP+' Copy it again on another\u00a0reader.', leadKind:'bad' };
  // Offload: a re-copy with another card in the reader: no drive had a part in it.
  const RIGHT=KEEP+' Put in the card of the first run and re-copy\u00a0again.';
  if(R.some(r=>(r.errorList||[]).some(e=>e.notSame==='other'))) return { title:['THIS IS NOT','THE SAME\u00a0CARD'],
    cls:'t-bad', ico:'err', lead:RIGHT, leadKind:'bad' };
  // Offload: the same for files that changed on the card since, or a card nothing is known of.
  // again: the card of the first run can still be known (engine.js, UNSURE_CARD).
  const BY_HAND=' Copy the entries left on the card by\u00a0hand.';
  { const T=R.filter(r=>!inert(r)).map(cardTrouble), has=f=>T.some(t=>t.same.some(f));
    if(T.some(t=>t.same.length) && T.every(t=>!t.others)) return { title:R.some(r=>r.copiedFiles>0) ? ['PART OF THIS CARD','WAS NOT\u00a0COPIED'] : ['NOTHING WAS COPIED','FROM THIS\u00a0CARD'],
      cls:'t-bad', ico:'err', lead:(has(e=>e.again||e.nothingSeen) ? RIGHT : has(e=>e.notSame) ? KEEP+' Offload it\u00a0again.' : has(e=>e.gone) ? KEEP+' A file deleted from it may still be\u00a0recovered.' : KEEP+' Re-copy\u00a0again.')+(ctx.retryLeft || T.some(t=>t.left.length) ? BY_HAND : ''), leadKind:'bad' }; }
  // The common case: the card is intact, a drive did not keep up. Name the
  // drive, and say how many files it lost.
  // Offload: refused entries are errors on every drive and accuse none of them.
  const bad=R.filter(r=>!inert(r) && cardTrouble(r).others>0);
  const LEAD=KEEP+(ctx.retryLeft || R.some(r=>cardTrouble(r).left.length) ? BY_HAND : '');
  if(!bad.length) return { title:['THIS INGEST DID NOT','FINISH CLEANLY'], cls:'t-bad', ico:'err',
    lead:LEAD, leadKind:'bad' };
  const drives=[...new Set(bad.map(nameOf))];
  const n=new Set(bad.flatMap(r=>cardTrouble(r).failed.map(f=>(r.sourcePath||r.sourceName||'')+'\u0000'+f))).size   // Offload: the same name on two cards is two files
    || bad.reduce((a,r)=>a+cardTrouble(r).others,0);
  return { title:[`${n} FILE${n>1?'S':''} DID NOT\u00a0SURVIVE`,
                  `THE COPY TO ${drives.length===1?drives[0]:drives.length+' DRIVES'}`],
           cls:'t-bad', ico:'err', lead:LEAD, leadKind:'bad' };
}

// ── Failures, grouped by cause ─────────────────────────────────────────────
// Raw system codes are for bug reports, not for the person holding the card.
// The code is kept, small and grey, at the end of the sentence.
function humanErrno(msg){
  const t=String(msg||'');
  const M=[
    [/ENOSPC/i,      'The drive ran out of space.',                  'ENOSPC'],
    [/EDQUOT/i,      'The drive quota was reached.',                 'EDQUOT'],
    [/EIO\b/i,       'The drive or the card stopped answering.',     'EIO'],
    [/ENXIO|ENODEV/i,'The drive was disconnected during the copy.',  'ENODEV'],
    [/EACCES|EPERM/i,'ingesto was not allowed to write there.',      'EACCES'],
    [/EROFS/i,       'The drive is read-only.',                      'EROFS'],
    [/ENOENT/i,      'The file was gone when ingesto reached it.',   'ENOENT'],
    [/ENAMETOOLONG/i,'The path is too long for this filesystem.',    'ENAMETOOLONG'],
    [/EBUSY/i,       'The file was in use by another program.',      'EBUSY'],
    [/ETIMEDOUT|ESTALE|ECONNRESET/i,'The network drive stopped responding.','network'],
  ];
  for(const [re,text,code] of M) if(re.test(t)) return { text, code };
  return null;
}
// A folder of the card the engine could not list (engine.js, scanFail).
function isUnlistedFolder(e){
  return !!e && e.phase==='scan' && /^folder could not be read on the source: /.test(String(e.error||''));
}
// Windows refusing the answer of a network share whose signature does not
// check out (0x80090006, "Invalid Signature"; Node names it "Unknown system
// error -214689381..."). Seen with a share served by a Mac.
function isSmbSignature(msg){
  return /Invalid Signature|Unknown system error -21468938/i.test(String(msg||''));
}
// What the system answered, without the path it repeats: "Unknown system error
// -214689381: Unknown system error -214689381, scandir 'M:\\...'" becomes
// "Unknown system error -214689381".
function unlistedReason(msg){
  if(isSmbSignature(msg)) return 'invalid SMB signature';
  let t=String(msg||'').replace(/^folder could not be read on the source: /,'').replace(/, (scandir|opendir) '.*$/,'').trim();
  const i=t.indexOf(': ');
  if(i>0 && t.slice(i+2)===t.slice(0,i)) t=t.slice(0,i);
  return t.slice(0,160);
}
// One entry per CAUSE, each carrying its files. Order matters: the most serious
// first, because the operator reads the top of the block and acts.
function buildFailureGroups(R, recopy){
  const add=(map,key,what,why,code,unit)=>{
    if(!map.has(key)) map.set(key,{ what, why, code:code||'', unit:unit||'file', files:[] });
    return map.get(key);
  };
  const g=new Map();
  // The worst thing this application can produce: a corrupt file wearing its
  // real name in the delivered folder. It must not get lost as one line in a
  // scrolling list: it comes first, and it names the file.
  for(const r of R) for(const e of (r.errorList||[])){
    if(!e.notQuarantined) continue;
    add(g,'quarantine-failed','A corrupt file is still in the delivered folder',
      'It failed verification and could not be set aside, so it wears its real name and nothing '+
      'downstream will know it is bad. Delete it by hand, or copy the card again.')
      // Named per DRIVE: the same file failing on two destinations leaves two
      // corrupt files in two folders, and the operator has to visit both.
      .files.push(driveNameOf(r)+'/'+(r.relFolder?r.relFolder+'/':'')+(e.destRel||e.file));
  }
  const unstable=[...new Set(R.flatMap(r=>r.unstableFiles||[]))];
  if(unstable.length){
    add(g,'unstable','Read twice from the card, two different answers',
      'A card near the end of its life returns changing data. The copies on the drives may both be '+
      'wrong, so check these files by eye in your edit software and prefer another copy if one '+
      'exists. Copying the card again will not help. They were left out of the verification list.')
      .files.push(...unstable);
  }
  // A folder of the card that could not be listed is named here, with what the
  // system answered: it is a folder (its files were never seen), not a file
  // that failed to copy.
  // Offload: refused entries (notTaken) count as scan errors too, but they were seen and are
  // named below. This group is for what really could not be listed.
  // Not for a re-copy whose card is not there, or whose card gave no sample back: those have
  // their own group.
  const unlisted=r=>{ const x=(r.errorList||[]).filter(e=>e.origin==='source' && !e.notTaken);
    return cardTrouble(r).scan && !(x.length && x.every(e=>e.sample || (e.cardGone && r.errorList.some(y=>y.absent)))); };
  if(R.some(unlisted)){
    const dirs=R.flatMap(r=>(r.errorList||[]).filter(isUnlistedFolder));
    // A network share that refuses its own answer is not a failing card: said
    // so, or the operator throws away a good card or a good reader.
    const share=dirs.some(e=>isSmbSignature(e.error));
    const x=add(g,'scan','Part of the card could not be read at all',
      share ? 'The network share refused to list these folders: its answer failed the SMB signature check. '+
              'The card is not in question. This happens between Windows and the file sharing of macOS: '+
              'copy the card from the computer that shares it, or from another share.'
            : 'The file counts above describe what ingesto could see. There may be more on the card.',
      '', 'folder');
    if(dirs.length) x.files.push(...dirs.map(e=>{ const why=unlistedReason(e.error); return why ? `${e.file}  (${why})` : e.file; }));
    else x.files.push('(the card could not be listed completely)');
  }
  // Offload: a file name that failed on two cards is two files, so it is named with its card.
  // Two cards can have one name as well: then the path says which.
  const cardsOf=new Map(), named=new Map();
  for(const r of R) if(r.sourcePath) named.set(r.sourceName,(named.get(r.sourceName)||new Set()).add(r.sourcePath));
  for(const r of R) if(r.sourcePath||r.sourceName) for(const f of r.failedFiles||[]) cardsOf.set(f,(cardsOf.get(f)||new Set()).add(r.sourcePath||r.sourceName));
  const at=(r,e,f)=>{ const c=cardsOf.get(f), card=e.card||r.sourceName, name=(named.get(card)||{}).size>1 && (e.cardPath||r.sourcePath) || card; return c && c.size>1 && name ? name+': '+f : f; };
  for(const r of R) for(const e of (r.errorList||[])){
    if(e.phase==='warning' || e.notQuarantined) continue;   // remarks live elsewhere
    // A refusal that reached the summary (one refused card in a batch) has its
    // whole explanation in this line. Filtering every "(...)" file name would
    // delete it, leaving a window that announces a lost file and explains
    // nothing.
    if(e.refused || e.phase==='setup'){
      add(g,'refused-'+(r.sourceName||''), recopy ? 'Not copied again' : `${r.sourceName||'This card'} was not started`,   // Offload
       
        String(e.error||'').replace(/\s+/g,' '), '', 'card').files.push(r.sourceName||'(card)');
      continue;
    }
    // Offload: an entry the engine refused (engine.js, scanCard): a name with a backslash or
    // a line break, a name of the app's own files, a link that leads off the card or to a
    // folder, or something that is no ordinary file. The engine's sentence is the reason.
    // Before the line below: a name on the card can begin with "(" as well.
    if(e.notTaken){
      const t=String(e.error);
      add(g,'not-taken:'+t,'Left on the card', t.charAt(0).toUpperCase()+t.slice(1), '', e.folder?'folder':'file').files.push(at(r,e,e.file));
      continue;
    }
    if(e.phase==='retry'){   // Offload: main.js did not take the re-copy
      const t=/already running/.test(String(e.error)) ? 'Another offload is running. Re-copy when it has ended.' : String(e.error);
      add(g,'retry:'+t,'Not copied again', t.charAt(0).toUpperCase()+t.slice(1)).files.push(...(r.failedFiles||[]).map(f=>at(r,e,f)));
      continue;
    }
    if(e.sample) continue;   // Offload: a file asked to know the card by; the files that were not copied are named below
    if(e.file && String(e.file).startsWith('(')) continue;   // sidecars have their own remark
    if(isUnlistedFolder(e)) continue;                          // named under "could not be read at all"
    // The second read of the card: the copy is there, and the file is named in
    // the group "unstable" above. The destination has nothing to do with it.
    if(e.reread) continue;
    // Offload: a retry with another card in the reader, one that nothing is known of, or a file
    // that is not the one of the first run any more.
    if(e.notSame){
      const t=String(e.error);
      add(g,'same:'+t, e.notSame==='other' ? 'Not the same card' : e.notSame==='changed' ? 'Changed on the card since the first run' : 'Not known to be the same card', t.charAt(0).toUpperCase()+t.slice(1)).files.push(at(r,e,e.file));
      continue;
    }
    // Offload: a file a retry was asked for and the card does not have any more, or that
    // could not be looked for. No drive had a part in it.
    if(e.gone || e.absent || e.notFound){
      const t=String(e.error).replace(/\.$/,'')+'.';
      add(g,'gone:'+t, e.absent ? 'The card is not connected' : e.notFound ? 'Could not be looked for' : e.nothingSeen ? 'Not on this card' : 'No longer on the card', t.charAt(0).toUpperCase()+t.slice(1)).files.push(at(r,e,e.file));
      continue;
    }
    // Offload: a retry that found a link in its way on the drive (engine.js, linkInTheWay).
    // The drive refused nothing, the app did not write: its sentence is the reason.
    if(e.ownReason){
      const t=String(e.error);
      add(g,'own:'+t,'Not written again, something is in the way', t.charAt(0).toUpperCase()+t.slice(1)).files.push(at(r,e,e.file));
      continue;
    }
    // Order matters. A read-back that fails with EIO is a verify failure, not a
    // file that was never copied: the copy IS on the drive, quarantined. Saying
    // "not copied" would send the operator looking for a file that is there.
    // A verify failure is "corrupt on arrival" only when the comparison itself
    // disagreed. A drive unplugged mid-verify also fails in this phase, and
    // testing the phase alone would report ENODEV as content corruption, with a
    // headline about a corrupt file in the delivered folder.
    if(e.phase==='verify' && /mismatch/i.test(String(e.error||''))){
      add(g,'verify','Corrupt on arrival. Read back and compared, they differ',
        'The bad copies were set aside as .ingesto-failed so no wrong file wears a good name.')
        .files.push(at(r,e,e.file));
      continue;
    }
    const h=humanErrno(e.error);
    if(h){
      // A scan error carries no origin and is by definition a read of the CARD.
      const onCard = e.origin==='source' || e.phase==='scan';
      add(g,'errno:'+h.code+(onCard?':src':':dst'), h.text,
        (onCard ? 'On the card.' : 'On the destination.')+
        (e.phase==='verify'
          ? ' The files below were copied but could not be read back and checked.'
          : ' The files below were not copied.'), h.code).files.push(at(r,e,e.file));
      continue;
    }
    if(e.origin==='source'){
      add(g,'src-read','These files could not be read from the card',
        'The card answered with an error. Try another reader before copying again.').files.push(at(r,e,e.file));
      continue;
    }
    add(g,'dest-write','These files could not be written to the destination',
      'The drive refused or interrupted the write. Nothing was left under a real name.')
      .files.push(at(r,e,e.file));
  }
  // Same file failing on two destinations is one file, not two.
  return [...g.values()].map(x=>({ ...x, files:[...new Set(x.files)] })).filter(x=>x.files.length);
}
function toggleFailGroup(gi){
  const box=document.getElementById('fg-f-'+gi), car=document.getElementById('fg-car-'+gi);
  if(!box) return;
  const open=box.style.display==='none';
  box.style.display=open?'':'none';
  if(car) car.classList.toggle('open', open);
}

// The engine's own refusals, in the same window as the interface's. Same nine
// situations, so the same nine texts: the operator must not be told two
// different things depending on which side noticed.
function showEngineRefusal(R){
  // One window per distinct refusal, opened in turn: a batch refused for two
  // different reasons would otherwise show the first and drop the second
  // silently.
  const byCode=new Map();
  for(const r of R){ const k=(r.refusalCode||'')+'|'+(r.sourceName||'');
                     if(!byCode.has(k)) byCode.set(k, r); }
  const distinct=[...byCode.values()];
  if(distinct.length>1){
    (async()=>{ for(const one of distinct) await showOneEngineRefusal([one]); })();
    return;
  }
  showOneEngineRefusal(R);
}
// A stopped ingest that cannot be resumed, and why. Said by the engine when a
// resume is refused (PF-E12), and at Start when the stopped ingest of a card
// is found but the engine says it cannot be resumed (launch.js, askResume).
// `d`: { folder, dest, reason, file, absPath }. `first`: the button that
// opens the window.
function resumeRefusedSpec(d, first){
  const m = x => `<span class="m">${esc(x)}</span>`;
  return { title:['This ingest cannot','be resumed'],
    cause:`<div>${m(d.folder||'')} on ${m(d.dest||'the destination')} is not a folder ingesto can prove it was filling with `+
          `this card.</div>`+
          `<div style="margin-top:8px">${esc(d.reason || 'It could not be checked against the card.')}</div>`+
          (d.file ? `<div>${m(d.file)}</div>` : ''),
    action:'Start a new ingest of this card, with another counter or another folder name.',
    buttons:[first]
      .concat(d.absPath?[{ label:'REVEAL FOLDER', value:'reveal', act:()=>revealPath(d.absPath) }]:[])
      .concat([{ label:'CANCEL', value:'cancel', style:'ghost' }]) };
}
function showOneEngineRefusal(R){
  const r0=R[0]||{};
  const d=r0.refusalData||{};
  const m = x => `<span class="m">${esc(x)}</span>`;
  const NUM=['zero','one','two','three','four','five','six','seven','eight','nine','ten'];
  const CANCEL={ label:'CANCEL', value:'cancel', style:'ghost' };
  const EDIT=tok=>({ label:'EDIT TEMPLATE', value:'edit', style:'fix', act:()=>pfEditTemplate(tok) });
  const card=d.card||r0.sourceName||'this card';
  const dest=d.dest||'the destination';
  const S9={
    'PF-E1':{ title:['This card would be written','into the destination root'],
      cause:`The template gives card ${m(card)} no folder of its own. Every card would land side by `+
            `side in ${m(dest)}, each one overwriting the last.`,
      action:`Add ${m('{counter}')} or ${m('{cardname}')} to the last level of the template.`,
      buttons:[EDIT('{counter}'), CANCEL] },
    'PF-E2':{ title:['This card would share a folder','with every other card'],
      cause:`The last level of the template, the <span class="g">green</span> part, produces nothing `+
            `for card ${m(card)}. It would be written into ${m((d.shared||'')+'/')}, the folder it `+
            `shares with the whole day.`,
      action:'Put something in the last level, or fill the field it uses.',
      buttons:[EDIT('{cardname}'), CANCEL] },
    'PF-E3':{ title:['One folder level is not','a usable name'],
      cause:`The template produces ${m(d.seg||'(empty)')} as a level for card ${m(card)}. No drive `+
            `accepts that as a folder name.`,
      action:'Fix that level of the template.', buttons:[EDIT(null), CANCEL] },
    'PF-E4':{ title:['The template asks for',`${NUM[d.levels]||d.levels} levels of folders`],
      cause:`The limit is ${NUM[d.limit]||d.limit}. Deeper trees make long paths that Windows refuses `+
            `and that nobody can read on a drive.`,
      action:`Remove a ${m('/')} from the template.`, buttons:[EDIT('/'), CANCEL] },
    'PF-E5':{ title:['The counter is not',"in the card's folder"],
      cause:`${m('{counter}')} sits on a subfolder level. It numbers cards, not days or cameras: on a `+
            `shared level it would give every card of the day the same number.`,
      action:`Move it after the last ${m('/')}, into the <span class="g">green</span> part.`,
      buttons:[EDIT('{counter}'), CANCEL] },
    'PF-E6':{ title:['The destination is','the card itself'],
      cause:`${m(d.destPath||dest)} is the source card ${m(card)}, or a folder inside it. The card `+
            `would be copied into itself, then flagged as ingested and offered for ejection.`,
      action:'Remove one of the two.',
      buttons:[{ label:'REMOVE DESTINATION', value:'removed', style:'fix',
                 act:()=>{ if(d.destPath) removeFromZone('dst', d.destPath); } }, CANCEL] },
    'PF-E7':{ title:['The file filter would','copy nothing'],
      cause:'The filter is on and no format is checked. Not a single file would be copied, and the '+
            'ingest would still report a success.',
      action:'Check at least one format, or turn the filter off.',
      buttons:[{ label:'OPEN FILTER', value:'filter', style:'fix', act:()=>pfOpenFilter() }, CANCEL] },
    'PF-E8':{ title:[`${dest} disappeared`,'between the check and the copy'],
      cause:'The drive was there when ingesto checked, and gone when it started to write. Nothing was '+
            'copied.',
      action:'Reconnect it and start again.',
      // The button has to DO the recheck: without an act it would be decoration.
      buttons:[{ label:'RECHECK DRIVES', value:'recheck', style:'fix',
                 act:()=>{ setIngestLock(false); setTimeout(()=>startCopy(), 0); } }, CANCEL] },
    'PF-E9':{ title:['That folder already exists','and holds files'],
      cause:`${m(d.folder||'')} on ${m(dest)} is not empty. ingesto never writes into an existing card `+
            `folder, that is how footage gets overwritten.`,
      action:'Use another counter, or check what is already in there.',
      buttons:[{ label:'CHANGE COUNTER', value:'counter', style:'fix', act:()=>pfChangeCounter() }]
        .concat(d.absPath?[{ label:'REVEAL FOLDER', value:'reveal', act:()=>revealPath(d.absPath) }]:[])
        .concat([CANCEL]) },
    'PF-E12':resumeRefusedSpec(d, { label:'CHANGE COUNTER', value:'counter', style:'fix', act:()=>pfChangeCounter() }),
  };
  const spec = S9[r0.refusalCode];
  // An unknown code must still produce a refusal window, not a summary window:
  // the one thing that must never change is "nothing has been written".
  const fallback = {
    title:['This ingest was not started','by ingesto'],
    cause: esc(((r0.errorList||[])[0]||{}).error || 'The ingest was refused before it began.'),
    action:'Nothing is on the drive. Fix what the message names and start again.',
    buttons:[CANCEL] };
  return showRefusal(Object.assign({ kind:'block', lead:'Nothing has been written.',
                                     code:r0.refusalCode }, spec || fallback));
}

// ─── Export of the computer's history ───────────────────────────────────────
// One report for a period: the same HTML, CSV and JSON as on a destination,
// built from the entries this computer kept. The period is asked in days,
// both ends included.
const isoDay = (ts) => { const d=new Date(ts), p=x=>String(x).padStart(2,'0'); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`; };
function historyPeriod(entries, fromDay, toDay){
  const from = new Date(fromDay + 'T00:00:00').getTime(), to = new Date(toDay + 'T23:59:59.999').getTime();
  if(!Number.isFinite(from) || !Number.isFinite(to) || from > to) return [];
  return entries.filter(e => e.ts >= from && e.ts <= to).sort((a,b) => a.ts - b.ts);
}
async function exportLocalHistory(){
  let entries = [];
  try{ entries = await window.ingesto.historyLocalRead(); }catch(_){ entries = []; }
  if(!entries.length){ showToast('Nothing to export: no ingest is kept on this computer.', 'info', 5000); return; }
  const first = Math.min(...entries.map(e => e.ts));
  const choice = await askHistoryExport(isoDay(first), isoDay(Date.now()));
  if(!choice) return;
  const picked = historyPeriod(entries, choice.from, choice.to);
  if(!picked.length){ showToast('No ingest in this period.', 'info', 5000); return; }
  const records = picked.map(e => historyShownRec(e.rec));
  const created = new Date(picked[0].ts).toISOString(), now = new Date().toISOString();
  const label = trf('History of this computer, {from} to {to}', { from: fmtDay(new Date(choice.from+'T12:00:00').getTime()), to: fmtDay(new Date(choice.to+'T12:00:00').getTime()) });
  const stem = `INGESTO_history_${choice.from.replace(/-/g,'')}_${choice.to.replace(/-/g,'')}`;
  const files = [];
  if(choice.html) files.push({ name: stem+'.html', content: await buildReportHtml(created, now, label, records) });
  if(choice.csv)  files.push({ name: stem+'.csv',  content: buildReportCsv(records) });
  if(choice.json) files.push({ name: stem+'.json', content: buildReportJson(created, now, label, records) });
  let res = null;
  try{ res = await window.ingesto.historyExport(files); }catch(_){ res = null; }
  if(res && res.canceled) return;
  if(!res || !res.ok){ showToast('The history could not be exported. Check that the folder can be written to.', 'error', 8000); return; }
  showToast(`History exported: ${picked.length} ingest${picked.length>1?'s':''}, in "${res.dir}".`, 'success', 7000);
}
// Asks the period and the formats. Resolves { from, to, html, csv, json }
// (days as YYYY-MM-DD), or null on Cancel, Escape or a click outside.
function askHistoryExport(fromDay, toDay){
  return new Promise(resolve => {
    const ov = document.createElement('div');
    ov.id = 'histexport-ov';
    ov.style.cssText = 'position:fixed;inset:0;background:var(--veil);z-index:6000;display:flex;align-items:center;justify-content:center;padding:16px;';
    const sw = (id, label, on) => `<span class="hx-fmt"><label class="switch"><input type="checkbox" id="${id}" aria-label="${label}"${on?' checked':''}><span class="slider"></span></label><span data-i18n-skip>${label}</span></span>`;
    ov.innerHTML = `<div class="mi-card" style="max-width:400px;">`+
      `<div class="mi-h">${esc(tr('Export history'))}</div>`+
      `<div class="mi-sub">${esc(tr('One report for every ingest of the period.'))}</div>`+
      `<div class="hx-row"><label>${esc(tr('From'))}<input type="date" id="hx-from" value="${esc(fromDay)}" max="${esc(toDay)}"></label>`+
      `<label>${esc(tr('To'))}<input type="date" id="hx-to" value="${esc(toDay)}"></label></div>`+
      `<div class="hx-fmts">${sw('hx-html','HTML',true)}${sw('hx-csv','CSV',true)}${sw('hx-json','JSON',false)}</div>`+
      `<div class="vp-actions"><button class="vp-ign" id="hx-no">${esc(tr('Cancel'))}</button>`+
      `<button class="vp-use" id="hx-ok">${esc(tr('Export'))}</button></div></div>`;
    document.body.appendChild(ov);
    const $ = id => ov.querySelector('#'+id);
    let done = false;
    const finish = (v) => { if(done) return; done = true; document.removeEventListener('keydown', onKey, true); ov.remove(); resolve(v); };
    const onKey = (e) => { if(e.key === 'Escape'){ e.preventDefault(); finish(null); } };
    document.addEventListener('keydown', onKey, true);
    // Nothing to write without a format, nor with a period that ends before it starts.
    const check = () => { $('hx-ok').disabled = !($('hx-html').checked || $('hx-csv').checked || $('hx-json').checked)
                                               || !$('hx-from').value || !$('hx-to').value || $('hx-from').value > $('hx-to').value; };
    ['hx-html','hx-csv','hx-json','hx-from','hx-to'].forEach(id => { $(id).addEventListener('change', check); $(id).addEventListener('input', check); });
    $('hx-ok').onclick = () => finish({ from: $('hx-from').value, to: $('hx-to').value,
                                        html: $('hx-html').checked, csv: $('hx-csv').checked, json: $('hx-json').checked });
    $('hx-no').onclick = () => finish(null);
    ov.onclick = (e) => { if(e.target === ov) finish(null); };
    check();
    setTimeout(() => $('hx-ok').focus(), 0);
  });
}
