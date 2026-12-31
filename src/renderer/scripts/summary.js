// Offload: what is open of the run on the screen, over any number of re-copies (S._stand).
//   by        card and drive -> { r, files, map, lists, broken }
//             r: its result in the first run, for the paths, the mode and the algorithm
//             files: not proven yet; one goes only when a re-copy has it copied and checked
//             map: where Reorganize put them. lists: not written; main says when one is
//             some, verify: of a drive without a list, what main.js says of it (lackOf)
//             broken: refused, stopped, or without a drive: no re-copy mends that
//   lost      card -> file -> the error of a re-copy that says no other one can bring it: it is
//             not the file of the first run any more, or gone, or the first run left nothing to
//             know the card by. It stays open in `files`
//   suspect   the card was not read cleanly, in the first run or in a re-copy: for good.
//             suspectLater: a re-copy found it. Not one that ran while the card was not
//             connected, or another card was in its place: it read nothing of this card (the
//             engine gives notSame no origin, so it is no trouble of the card), and its files
//             stay open
//   left      entries the engine never takes, still on the card
//   missing   cards of the run that never reported back
function openSet(R, retryOf, unaccounted){
  const absent = r => { const src=(r.errorList||[]).filter(e=>e.origin==='source' && !e.notTaken);
    return src.length>0 && src.every(e=>e.cardGone) && !(r.unstableFiles||[]).length; };
  const key = r => String(r.sourcePath||r.sourceName||'')+'\u0000'+String(r.destPath||r.destName||'');
  const trouble = r => (r.unstableFiles||[]).length>0 || cardTrouble(r).scan || cardTrouble(r).src;
  const facts = m => m ? { some:!!m.some, verify:!!m.verify } : {};
  const begin = (first, missing) => {
    const o={ by:{}, lost:{}, suspect:first.some(trouble), suspectLater:false, left:first.flatMap(r=>cardTrouble(r).left), missing };
    for(const r of first){
      const t=cardTrouble(r), files=[...new Set(r.failedFiles||[])];
      o.by[key(r)]={ r, files, map:Object.assign({}, r.failedMap), lists:[...(r.sidecarFailed||[])],
        broken:!r.emptyReason && r.success!==true && (!!r.canceled || !!r.refused || (!files.length && t.others>0)) };
      Object.assign(o.by[key(r)], facts((r.missingLists||[])[0]));
    }
    return o;
  };
  if(!retryOf){ S._lastRun=R; S._stand=begin(R, unaccounted.map(s=>s.name||s.path)); return S._stand; }
  if(!S._stand || S._lastRun!==retryOf){ S._lastRun=retryOf; S._stand=begin(retryOf, []); }
  const o=S._stand;
  for(const r of R){
    let e=o.by[key(r)]; if(!e) e=o.by[key(r)]={ r, files:[], map:{}, lists:[], broken:false };
    // fileList: what this re-copy has copied and checked. Without one (it never ran) nothing
    // is proven, unless it says it is a success.
    const proven=new Set((r.fileList||[]).map(f=>f.path)), all=r.success===true && !r.fileList;
    e.files=[...new Set((all?[]:e.files.filter(f=>!proven.has(f))).concat(r.failedFiles||[]))];
    e.map=Object.assign({}, r.failedMap, e.map);
    const said=r.missingLists || (r.sidecarFailed||[]).map(what=>({ what, on:r.destPath }));
    const own=said.filter(m=>m.on===r.destPath).map(m=>m.what);
    e.lists=[...new Set(r.fileList||all ? own : e.lists.concat(own))];
    for(const m of said){
      const other=m.on===r.destPath ? e : Object.values(o.by).find(x=>x.r.destPath===m.on);
      if(other && !other.lists.includes(m.what)) other.lists.push(m.what);
      if(other) Object.assign(other, facts('verify' in m ? m : null));
    }
    // A file that is gone counts only when the card was there and could be listed.
    const card=String(r.sourcePath||r.sourceName||''), lost=o.lost[card]||(o.lost[card]=Object.create(null));   // a file can be named "constructor"
    for(const x of (r.errorList||[])) if(x.notSame==='changed' || (x.notSame==='unknown' && !x.again) || (x.gone && !x.nothingSeen && !cardTrouble(r).scan)) lost[x.file]=x;
    if(trouble(r) && !absent(r)) o.suspect=o.suspectLater=true;
    for(const x of (r.stillOnCard||[])) if(!o.left.some(y=>y.file===x.file && y.error===x.error)) o.left.push(x);
  }
  return o;
}

// ═══════════════════════════════════════════════════════
// Summary
// ═══════════════════════════════════════════════════════
// `opt.retryOf` — the results of the run this one is fixing up. A retry copies
// a handful of files back into folders an earlier run created, and its window
// must not be built as though those files were the whole ingest: two files
// recopied would read "ALL FILES COPIED & VERIFIED", and a card the first run
// had called suspect would come back green.
// Offload: the window of a good re-copy sends the operator to Start Ingest. What the window is set
// to now can keep that from being the whole card in a new folder: said as notes, [] when nothing does.
function beforeStart(cards){
  const out=[];
  if(S.fileFilter) out.push({ code:'OF-7', text:'The file filter is on.', detail:'Switch it off before you press Start Ingest. With it, not every file of the card is copied.' });
  if(typeof buildTplStr==='function' && !buildTplStr().includes('{counter}')) out.push({ code:'OF-8', text:'The folder template has no {counter}.',
    detail:'Add {counter} to its last level before you press Start Ingest. Without it the folder can have the name of the one that is there, and then nothing starts.' });
  if((S.sources||[]).some(s=>s._skipIntent && cards.has(s.path))) out.push({ code:'OF-9', text:'COPY NEW is chosen in the list of cards.', detail:'Files already verified on these drives are passed over. The others go into a new folder.' });
  return out;
}
function showSummary(R, opt){
  const retryOf = (opt && Array.isArray(opt.retryOf)) ? opt.retryOf : null;
  // R holds ONE ENTRY PER (source × destination). Card contents and timings are
  // shared by all the destinations of the same card — the card is read once and
  // the phase timestamps are taken once — so summing R blindly would count a
  // 170-file card as 340 files and make COPY+V1+V2 exceed TOTAL. Collapse to
  // one entry per source first, then add up across cards.
  const bySrc=new Map();
  R.forEach(r=>{ const k=r.sourcePath||r.sourceName||''; if(!bySrc.has(k)) bySrc.set(k,[]); bySrc.get(k).push(r); });
  const G=[...bySrc.values()];
  const sum=(f)=>G.reduce((a,g)=>a+(f(g)||0),0);
  const tf=sum(g=>g[0].totalFiles);
  // Clips of what was ingested. Shown only when every card has a count: a
  // total over some of the cards would read as the total of all of them.
  // A file only counts as copied once it made it to EVERY destination of that
  // card — the weakest destination is the honest number.
  // Offload: a re-copy brings each drive what that drive lacks: there it is the different files
  // of a card, over all its drives.
  const again=g=>{ const m=new Map(); for(const r of g) for(const f of r.fileList||[]) m.set(f.path,f.size||0); return m; };
  const copiedOf=g=>retryOf && g.every(r=>r.fileList || !r.copiedFiles) ? again(g).size : Math.min(...g.map(r=>r.copiedFiles));
  const cf=sum(copiedOf);
  // Offload: the engine counts the clips a re-copy was asked for. When not all of it came
  // through on every drive, that is not the number of clips copied now, so none is given.
  const clipsOf=g=>retryOf && g.some(r=>(r.fileList||[]).length<Math.max(r.totalFiles||0, again(g).size, 1)) ? null : g[0].clips;
  const clipsKnown = G.length>0 && G.every(g=>clipsOf(g)!=null);
  const tc = clipsKnown ? sum(clipsOf) : null;
  const tb=sum(g=>retryOf && g.every(r=>r.fileList) ? [...again(g).values()].reduce((a,b)=>a+b,0) : g[0].totalBytes);
  const er=R.reduce((a,r)=>a+r.errors,0);
  const dur=sum(g=>g[0].duration);
  // The verdict is the ENGINE's, never re-derived here. A cancel is not an
  // error (errors:0), so "ok = no errors" would say "Transfer Complete!" for a
  // batch whose second card was stopped at 1 file of 3: green tick, EJECT lit,
  // phone told "all verified". `every(canceled)` is also wrong: one stopped
  // card out of three makes the whole run incomplete.
  const canceled=R.some(r=>r.canceled);
  // Every card the run STARTED with has to be accounted for. "every card
  // succeeded" is a claim about the list in hand, and a batch that came back
  // short (the engine stopped between cards, a result was lost on the way)
  // would make it true of a list missing two of three: green tick, EJECT lit,
  // and the source list emptied for cards that were never copied.
  const startedCards = (S.run && Array.isArray(S.run.sources)) ? S.run.sources : [];
  const seenCards = new Set(R.map(r=>r.sourcePath||r.sourceName));
  const unaccounted = startedCards.filter(s=>!seenCards.has(s.path) && !seenCards.has(s.name));
  // A re-copy cannot clear what the CARD did in the first run. A file that
  // copies on the second attempt says the drive took it this time; it says
  // nothing about a card that gave different data twice, or a card part of
  // which could not be read. Left out of `ok`, the retry would come back with a
  // green tick, a lit EJECT button and the card cleared from the source list:
  // the three things a DIT actually acts on, all saying "format me".
  // The same three things failureVerdict blames the CARD for: a card giving
  // different data twice, a card part of which could not be read, and any
  // error the engine attributed to the source.
  // Offload: an entry the engine refused (notTaken) is none of them: the card was read. It
  // is still on the card, though, so the re-copy is not green either (retryLeft). Known from
  // the first run, or found by the retry itself (stillOnCard).
  // Offload: all of this is asked of what is open since the first run, over every re-copy
  // (openSet), not of the last one alone.
  const stand = openSet(R, retryOf, unaccounted);
  const retrySuspect = !!retryOf && stand.suspect;
  const leftEntries = !retryOf ? [] : stand.left;
  const retryLeft = leftEntries.length>0;
  // Offload: the cards that are not complete although this re-copy is good: files or a drive
  // still open, or another card without a list. A missing list of a card that is in this
  // re-copy has its own title (missingSidecars). can: files another re-copy can bring, again:
  // files only another offload can, gone: neither can. touched: it was part of this re-copy.
  // unseen: something of it is open that no line of this window names.
  const lostOf = r => stand.lost[String(r.sourcePath||r.sourceName||'')] || Object.create(null);
  const retryOpen = [];
  if(retryOf){
    for(const e of Object.values(stand.by)){
      const touched=seenCards.has(e.r.sourcePath||e.r.sourceName);
      if(!e.files.length && !e.broken && (touched || !e.lists.length)) continue;
      const name=e.r.sourceName||'a card', card=e.r.sourcePath||name;
      let x=retryOpen.find(o=>o.card===card); if(!x) retryOpen.push(x={ name, card, can:0, again:0, gone:0, broken:false, refused:null, unseen:false, touched:false });
      const why=e.files.map(f=>lostOf(e.r)[f]), now=R.find(r=>r.sourcePath===e.r.sourcePath && r.destPath===e.r.destPath);
      x.can+=why.filter(w=>!w).length; x.again+=why.filter(w=>w && w.notSame).length; x.gone+=why.filter(w=>w && w.gone).length;
      x.broken=x.broken||e.broken; x.touched=x.touched||touched; if(e.r.refused) x.refused=e.r;
      x.unseen=x.unseen||e.broken||e.files.some((f,i)=>!why[i] && !(now && (now.failedFiles||[]).includes(f)));
    }
    for(const name of stand.missing) retryOpen.push({ name, can:0, again:0, gone:0, unseen:true, touched:false });
  }
  // The lists this window speaks of: under a re-copy those still missing on any drive of its cards.
  const listsOpen = Object.values(stand.by).filter(e=>e.lists.length && seenCards.has(e.r.sourcePath||e.r.sourceName));
  const ok=R.length>0 && !er && !canceled && R.every(r=>r.success===true)
           && !unaccounted.length && !retrySuspect && !retryLeft && !retryOpen.length;
  const missingSidecars=[...new Set(retryOf ? listsOpen.flatMap(e=>e.lists) : R.flatMap(r=>r.sidecarFailed||[]))];
  // Offload: of the drives without a list: how many lists, whether any drive has one, and the
  // folders Verify would not take. A result that does not say so is taken for the worse.
  const lacking = (retryOf ? listsOpen : Object.values(stand.by).filter(e=>e.lists.length)), nLists=lacking.reduce((a,e)=>a+e.lists.length,0);
  const someList = Object.values(stand.by).some(e=>seenCards.has(e.r.sourcePath||e.r.sourceName) && (!e.lists.length || e.some));
  const noVerify = lacking.filter(e=>!e.verify), noVerifyOn=[...new Set(noVerify.map(e=>driveNameOf(e.r)))];
  const oneFolder = Object.values(stand.by).filter(e=>seenCards.has(e.r.sourcePath||e.r.sourceName)).length===1;
  const noVerifyWhat = !noVerify.length ? '' : oneFolder ? 'This folder' : (noVerify.length===1?'The folder':'The folders')+' on '+noVerifyOn.join(' and ');
  S._clearSrcOnClose = ok && !missingSidecars.length && !retryOf;      // sources are cleared only after a run that is complete on every card

  const ico=document.getElementById('s-ico');
  // Set again below, once failureVerdict() has decided; this keeps the element
  // in a known state if anything throws in between.
  ico.className='sum-ico '+(canceled?'cancel':ok?'ok':'err');
  const ICO_CHECK='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.801 10A10 10 0 1 1 17 3.335"/><path d="m9 11 3 3L22 4"/></svg>';
  const ICO_X='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>';
  const ICO_STOP='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="5" y="5" rx="2"/></svg>';
  const ICO_WARN='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';
  ico.innerHTML=canceled?ICO_STOP:ok?ICO_CHECK:ICO_X;
  // The mode the run actually used, taken from the results, not the selector —
  // which can be changed by importing settings mid-ingest, and would then
  // headline a FAST run as "Secure Transfer Complete".
  const runMode = (R && R[0] && R[0].mode) || (S.run && S.run.mode) || S.mode;
  // NORMAL compares sizes, FAST compares nothing: neither may be headlined as
  // "verified". The word is reserved for a run whose every file was read back
  // from the destination and compared (SECURE, PRO).
  const r0=R[0]||{};
  const ALGN={xxh64:'xxHash64',xxh128:'xxHash128',md5:'MD5'};
  // The headline states the RESULT, and it is invariable: no count to make
  // agree, no batch total to add up. The exact figure lives in its own tile.
  // "ALL" is a promise, so it drops the moment it stops being true: after a
  // card where files were passed over, the title reads "62 OF 248".
  // Non-breaking after the ampersand: a line ending on a lone "&" is the one
  // wrap this title must never make.
  const CHECKED={fast:'',normal:' &\u00a0SIZE-CHECKED',slow:' &\u00a0VERIFIED',pro:' &\u00a0VERIFIED'};
  // A manifest that was not written is not a detail. In a scrolling error list
  // under a green "Complete!" tick, it would go unseen and the operator would
  // eject the card. The title has to lose its promise.
  // Two lines, broken by hand: left to wrap on its own this one would put
  // "COPIED &" alone on the first line.
  // The engine counts what was LEFT to copy: on a card whose files were passed
  // over, totalFiles already excludes them, so `cf<tf` can never become true
  // and cannot drop the promise. The number of files passed over is what
  // says it, and it has to be the sum over the cards, not the biggest of them.
  const skippedTotal = G.reduce((a,g)=>a+Math.max(0,...g.map(r=>r.skippedFiles||0)),0);
  // "ALL" is a promise about a card. A retry knows nothing about the rest of
  // the card, so it never says it.
  const headline = retryOf
    ? `${cf} FILE${cf===1?'':'S'} RE-COPIED`
    : skippedTotal>0
      ? `${cf} NEW FILE${cf===1?'':'S'} COPIED`
      : (cf<tf?`${cf} OF ${tf} FILES COPIED`:'ALL FILES COPIED');
  const okTitle = missingSidecars.length
    ? headline+(CHECKED[runMode]||'')+(someList ? '\nCHECKSUM FILE'+(nLists===1?'':'S')+' NOT\u00a0WRITTEN' : '\nNO MANIFEST WRITTEN')   // Offload
    : headline+(CHECKED[runMode]||'');
  const tEl=document.getElementById('s-title');
  // What failed decides what the title says. "FINISHED WITH ERRORS" tells the
  // operator nothing: it does not say whether to throw away the drive or the
  // card, and those are opposite conclusions. The title names the drive or the
  // card, never the number of errors.
  const first = retryOf && ok ? beforeStart(new Set(R.map(r=>r.sourcePath))) : [];   // Offload
  const V = failureVerdict(R, { first:first.length>0, canceled, ok, okTitle, missingSidecars, retrySuspect, retryLeft, retryOpen, noVerify:noVerifyWhat,
    recopy:!!retryOf, readBack:runMode===MODE.SECURE || runMode===MODE.PRO });
  tEl.className='sum-h1 '+V.cls;
  tEl.innerHTML=V.title.map(esc).join('<br>');
  const lead=document.getElementById('s-lead');
  if(lead){
    lead.style.display = V.lead ? 'block' : 'none';
    lead.className = 'sum-lead '+(V.leadKind||'bad');
    lead.textContent = V.lead || '';
  }
  // The band of the window (window.css). The verdict is the one above; a copy
  // that nothing read back is yellow, not green, and a run that wrote nothing
  // is neutral.
  document.getElementById('sum-ov').dataset.kind =
      V.ico==='err' ? 'failed' : V.icoShape==='stop' ? 'stopped'
    : V.ico==='ok' ? (runMode===MODE.SECURE||runMode===MODE.PRO ? 'verified' : 'copied')
    : R.some(r=>r.success===true) ? 'partial' : 'none';
  // Under it: the card, the algorithm, and in FAST and SIZE CHECK the word the
  // operator must not be allowed to assume.
  ico.className='sum-ico '+V.ico;
  ico.innerHTML = V.ico==='ok'?ICO_CHECK : V.ico==='err'?ICO_X : V.icoShape==='stop'?ICO_STOP : ICO_WARN;
  const cardNames=[...new Set(R.map(r=>r.sourceName))];
  const algoTxt = runMode===MODE.PRO ? (ALGN[r0.proAlgo]||r0.proAlgo||'')
                : runMode===MODE.SECURE ? 'xxHash64' : '';
  const caveat  = runMode===MODE.FAST ? 'not verified'
                : runMode===MODE.SIZE_CHECK ? 'content not verified' : '';
  document.getElementById('s-sub').innerHTML =
    (cardNames.length>1 ? `${cardNames.length} cards` : esc(cardNames[0]||''))+
    (algoTxt?` · ${esc(algoTxt)}`:'')+
    (caveat?` · <span class="caveat">${caveat}</span>`:'');
  const copyMs=sum(g=>g[0].copyMs);
  const v1Ms=sum(g=>g[0].verify1Ms);
  const v2Ms=sum(g=>g[0].verify2Ms);
  const srow=(l,v,st)=>`<div class="srow"><div class="sr-lbl">${l}</div><div class="sr-val"${st?` style="${st}"`:''}>${v}</div></div>`;
  // MODE tile: mode name in its copy-mode badge, algorithm on a
  // smaller sub-line (nothing left to truncate). Fixed 4×2 grid:
  //   MODE · FILES COPIED · TOTAL SIZE · AVG SPEED
  //   COPY · 1ST VERIFY  · 2ND VERIFY · TOTAL
  // The same badge as in COPY MODE: the two must never disagree on what a mode
  // looks like.
  const MODE_UI={fast:['FAST','bf'],normal:['SIZE CHECK','bn'],slow:['SECURE','bs'],pro:['PRO','bp']};
  const [mName,mBadge]=MODE_UI[runMode]||['',''];
  // The double read is an option OF the mode, so it rides in the mode tile, on
  // the same line, smaller. When it is off, nothing is written: never "double
  // read: no". The algorithm has left this tile and lives under the title.
  const dbl = R.some(r=>r.proDoubleRead===true);
  const modeTile=`<div class="srow"><div class="sr-lbl">Mode</div>`+
    `<div class="sr-mode"><span class="mbadge ${mBadge}">${mName}</span>`+
    (dbl?`<span class="sr-opt"> + CARD RE-READ</span>`:'')+`</div></div>`;
  const dash='<span>-</span>';
  // Per card, then summed: three cards passing over 10 files each is 30, and
  // taking the max across the whole run would report 10.
  const skipped=skippedTotal;
  // Row 1: what was moved. Row 2: how long it took, and how fast.
  // `tf` already excludes what was passed over, so "62/62" would repeat one
  // number twice. When files were skipped, the second figure worth showing is what
  // the card holds in total.
  const onCard = skipped>0 ? cf+skipped : tf;
  const rows=[ modeTile, ...(tc!=null ? [srow('Clips', String(tc))] : []),
               srow('Files', skipped>0?`${cf}/${onCard}`:String(cf)),
               srow('Total size', fmtSize(tb)) ];
  // Only the tempos the mode actually spent. FAST has no verify pass, SECURE
  // has no second read: an empty cell invites the question "why is it empty".
  const t2=[ srow('Copy', copyMs>0?fmtEta(copyMs/1000):dash) ];
  if(runMode===MODE.SECURE||runMode===MODE.PRO) t2.push(srow('Verify', v1Ms>0?fmtEta(v1Ms/1000):dash));
  // The tile is narrow: the short form, as in the report columns.
  if(dbl) t2.push(srow('Re-read', v2Ms>0?fmtEta(v2Ms/1000):dash));
  t2.push(srow('Total', fmtEta(dur/1000)));
  // Speed comes AFTER the tempos: they add up to the total, the speed is a
  // conclusion of another kind. On a batch it would average cards of different
  // throughputs and describe none of them, so the tile disappears entirely
  // rather than showing a dash.
  // A tile is 90 to 110 px wide: one decimal on a three-digit speed pushes
  // "107.1 MB/s" into an ellipsis. Above 10 the decimal says nothing.
  const spdTile=(v)=>{ const t=fmtSpd(v); const m=/^(\d+)\.(\d) (.*)$/.exec(t);
                       return (m && +m[1]>=10) ? `${m[1]} ${m[3]}` : t; };
  if(G.length===1) t2.push(srow('Avg speed', spdTile(tb/(dur/1000))));
  // No "Errors: 3" tile: the title already carries the number, and the block
  // below says what each of them was. Such a tile would only repeat the bad
  // news without adding a single thing to do about it.
  // Prose, not a value: the body font, not the monospace reserved for paths and
  // figures. Last two words glued so neither ends up alone on a line.
  if(skipped>0) t2.push(`<div class="srow" style="grid-column:1/-1"><div class="sr-lbl">Not copied</div>`+
    `<div class="sr-note">${skipped} file${skipped>1?'s':''} already verified on this destination, `+
    `left out on&nbsp;purpose</div></div>`);
  // Both rows stand on the same columns.
  const cols='repeat('+Math.max(rows.length, Math.min(t2.length,5))+',1fr)';
  { const g1=document.getElementById('s-grid');
    g1.style.gridTemplateColumns=cols;
    g1.innerHTML = rows.join(''); }
  const g2=document.getElementById('s-grid2');
  g2.className='sum-grid2'+(t2.length>=5?' n5':'');
  g2.style.gridTemplateColumns=cols;
  g2.innerHTML=t2.join('');

  // ── One block per card ──────────────────────────────────────────────────
  // A single card shows everything. From the SECOND card on, the list shows
  // names only and the NAME is what unfolds that card's destinations: you open
  // the card whose path you want, not the whole batch inventory.
  S._revealPaths = R.map(r => r.destPath || '');
  S._cardGroups  = G.map(g => ({ name: g[0].sourceName, path: g[0].sourcePath }));
  const many = G.length>1;
  const cardsHtml = G.map((g,gi)=>{
    const cfg=copiedOf(g);
    const dests=g.map(x=>({ path:x.destPath||'', idx:R.indexOf(x) }))
      .map(d=>`<div class="sc-dest"><div class="sc-path">${esc(d.path)}</div>`+
               `<button class="mini-btn" data-js="reveal" data-idx="${d.idx}">REVEAL</button></div>`).join('');
    return `<div class="sc">`+
      `<div class="sc-row">`+
        `<div class="sc-open${many?' clk':''}"${many?` data-js="toggle-card"`:''}>`+
          (many?`<span class="sc-caret" id="sc-car-${gi}">&#9656;</span>`:'')+
          `<span class="sc-name">${esc(g[0].sourceName)}</span>`+
          `<span class="sc-count">${clipsOf(g)!=null ? esc(plurClips(clipsOf(g)))+' · ' : ''}${cfg} file${cfg===1?'':'s'}</span>`+
        `</div>`+
        `<button class="mini-btn ej" id="sc-ej-${gi}" style="display:none">EJECT</button>`+
      `</div>`+
      `<div class="sc-dests" id="sc-d-${gi}"${many?' style="display:none"':''}>${dests}</div>`+
    `</div>`;
  }).join('');
  // Remarks come from the engine (a card log that could not be written, a note
  // file that did not land) and from whatever finishes after this window opens
  // (the post-ingest command, the phone notification).
  S._lateNotes = [];
  // The engine attaches a card-level remark to every destination result, so
  // without this a two-drive ingest would show the same sentence twice, word
  // for word.
  S._summaryNotes = [];
  { const seen=new Set();
    for(const n of R.flatMap(r => r.notes || [])){
      const k=(n.code||'')+'|'+(n.text||'');
      if(seen.has(k)) continue; seen.add(k); S._summaryNotes.push(n);
    } }
  if(retryOf){
    S._summaryNotes = S._summaryNotes.concat([{
      code:'CV-12',
      text:'This window describes the re-copy, not the whole card.',
      detail:(R.some(r=>(r.fileList ? r.fileList.length : r.copiedFiles)>0) ? 'The files copied now went into the folders the first run created. ' : '')+   // Offload
             'Everything the first run had already delivered is unchanged.' }]);
    S._summaryNotes = first.concat(S._summaryNotes);   // Offload: before anything else
    // Offload: Card Tracking knows the files of the first run only when it was on then, and only
    // from a level that read them back (sentinel.js usableKeysOnRoot).
    if(ok && !first.some(n=>n.code==='OF-9') && S.writeSentinel && (runMode===MODE.SECURE || runMode===MODE.PRO) && G.every(g=>retryOf.some(r=>r.sourcePath===g[0].sourcePath && r.tracked)))
      S._summaryNotes = S._summaryNotes.concat([{
        code:'OF-6',
        text:'With Card Tracking not every file has to be copied again.',
        detail:'Take the card out of the list, add it again and choose COPY NEW: files already verified on these drives are passed over.' }]);
    // A successful re-copy says the drive took the file this time. It says
    // nothing about a card that gave different data twice.
    const suspect = retryOf.some(r=>(r.unstableFiles||[]).length) || retryOf.some(r=>cardTrouble(r).scan);
    if(!suspect && stand.suspectLater) S._summaryNotes = S._summaryNotes.concat([{   // Offload
      code:'CV-13',
      text:'A re-copy could not read this card cleanly.',
      detail:'A file that copies on another attempt does not clear that. Do not format this card, and copy it again on another reader.' }]);
    if(suspect) S._summaryNotes = S._summaryNotes.concat([{
      code:'CV-13',
      text:'The first run could not read this card cleanly.',
      detail:'A file that copies on the second attempt does not clear that. Do not format this card, and copy it again on another reader.' }]);
  }
  // Offload: what is left to do for each card that is not complete. Not when the title, the
  // groups and the button of this window have said all of it already.
  { const todo=new Map();
    for(const o of retryOpen){
      if(G.length===1 && o.touched && retryOpen.length===1 && !o.unseen && !o.gone && !(o.can && o.again)) continue;
      if(o.refused){ S._summaryNotes = S._summaryNotes.concat([{
        code:o.refused.refusalCode||'OF-4', text:o.name+' was not started.',
        detail:String(((o.refused.errorList||[])[0]||{}).error||'').replace(/\s+/g,' '),
        todo:'Do not format that card. '+(o.refused.refusalCode==='PF-E9' ? 'Use another counter, or check what is already in there.' : 'Fix this first, then offload it again.') }]); continue; }
      const k = o.can ? (o.again?'both':'copy') : o.gone && !o.again && !o.broken ? 'gone' : 'again';
      todo.set(k, (todo.get(k)||[]).concat(o.name));
    }
    for(const [k,names] of todo){
      const one=names.length===1, it=one?'it':'them';
      S._summaryNotes = S._summaryNotes.concat([{
        code:'OF-4',
        text: names.join(', ')+(one?' is':' are')+' not complete.',
        detail:'A file or a list of '+it+' is still open on a drive since the first run. Do not format '+(one?'that card':'those cards')+
               { copy:': copy the files that are left first.', both:': copy the files that are left, then offload '+it+' again.',
                 gone:': a file deleted from '+it+' may still be recovered.', again:': offload '+it+' again.' }[k] }]);
    } }
  // Offload: the title and the lead name another card then, and this one is as little cleared.
  if(retryOpen.length && !retrySuspect && !retryLeft && R.every(r=>r.success===true)){
    const rest=[...new Set(R.filter(r=>!retryOpen.some(o=>o.card===(r.sourcePath||r.sourceName))).map(r=>r.sourceName))];
    if(rest.length) S._summaryNotes = S._summaryNotes.concat([{
      code:'OF-10', text:'This re-copy does not clear '+rest.join(', ')+' either.',
      detail:rest.length===1 ? 'Do not format that card before a whole offload of it ends green.' : 'Do not format those cards before a whole offload of each ends green.' }]);
  }
  if(unaccounted.length){
    S._summaryNotes = S._summaryNotes.concat([{
      code:'CV-11',
      text: unaccounted.length===1
        ? (unaccounted[0].name||'One card')+' did not report back.'
        : unaccounted.length+' cards did not report back.',
      detail:'Nothing is known about '+(unaccounted.length===1?'it':'them')+
             ', so nothing about '+(unaccounted.length===1?'it':'them')+
             ' is claimed here. '+(unaccounted.length===1?'It is':'They are')+
             ' still in the source list. Ingest '+(unaccounted.length===1?'it':'them')+' again.' }]);
  }
  if(missingSidecars.length){
    // Which drive. "the destination" would be anonymous, and on a two-drive
    // ingest the other folder is perfectly re-verifiable.
    // Offload: a re-copy to one drive also says what another drive of the same card lacks:
    // each list with its own drive, and drives that lack the same ones in one sentence.
    const by=new Map();
    for(const e of (retryOf ? listsOpen : R.map(r=>({ r, lists:r.sidecarFailed||[] })))) for(const what of e.lists){
      const d=driveNameOf(e.r);
      by.set(d, (by.get(d)||new Set()).add(what));
    }
    const on=[...by.keys()], same=new Map();
    for(const [d,what] of by){ const k=[...what].sort().join('|'); if(!same.has(k)) same.set(k,{ what:[...what], on:[] }); same.get(k).on.push(d); }
    // The names and the sentence of the panel (listsMissing).
    const NAMES=[['ASC MHL manifest','ASC MHL'],['MHL manifest','MHL'],['checksum list','checksum list']];
    const said=[...same.values()].map(x=>{ const n=NAMES.filter(k=>x.what.includes(k[0])).map(k=>k[1]).concat(x.what.filter(w=>!NAMES.some(k=>k[0]===w)));
      return 'The checksum file'+(n.length>1 ? 's ('+n.slice(0,-1).join(', ')+' and ' : ' (')+n[n.length-1]+') could not be written on '+x.on.join(' and ')+'.'; });
    S._summaryNotes = S._summaryNotes.concat([{
      code:'SIDECAR',
      text: said.join(' '),
      // "Every file was copied and verified" is only true when nothing else
      // failed. On a run that also lost files, this remark would sit under a
      // red title and tell the operator the opposite of what the title says.
      // Offload: a folder Verify still takes by another list is not called lost for it.
      detail: noVerify.length
        ? (ok ? 'Every file was copied and verified. But ' : 'On top of what failed above, ')+
          (noVerify.length<lacking.length ? noVerifyWhat.replace(/^T/,'t') : noVerify.length>1?'those folders':'that folder')+
          ' cannot be re-verified later, and EJECT stays off: the card is the only original left.'
        : (ok ? 'Every file was copied and verified.' : 'This comes on top of what failed above.')+
          ' EJECT stays off because not every checksum file was written.' }]);
  }
  renderSummaryNotes(S._summaryNotes);
  document.getElementById('s-cards').innerHTML =
    (many?`<div class="sc-hd"><span class="sc-hd-l">${G.length} cards</span>`+
          `<button class="mini-btn ej" id="sc-ej-all" style="display:none">EJECT ALL</button></div>`:'')+
    cardsHtml;
  { const box = document.getElementById('s-cards');
    box.querySelectorAll('[data-js="reveal"]').forEach(b => { b.onclick = function(){ revealAt(+this.dataset.idx); }; });
    box.querySelectorAll('.sc').forEach((card, gi) => {
      const open = card.querySelector('[data-js="toggle-card"]'); if(open) open.onclick = function(){ toggleCard(gi); };
      const ej = card.querySelector('#sc-ej-' + gi); if(ej) ej.onclick = function(){ ejectCard(gi); };
    });
    const all = document.getElementById('sc-ej-all'); if(all) all.onclick = function(){ ejectAllCards(); }; }
  // Cold-verify hint: a verified ingest (SECURE/PRO) whose read-back was NOT
  // cache-bypassed (i.e. not on macOS) can, on the tail of a big transfer, have
  // compared cached RAM against itself. Suggest an independent cold Verify.
  const cv=document.getElementById('s-coldverify');
  if(cv){
    const verified = R.some(r => r && r.coldVerify !== null && r.coldVerify !== undefined);
    const cold     = R.some(r => r && r.coldVerify === true);
    // Strongest signal first: the PRO source re-read was answered from RAM, so
    // it verified nothing about the card. Say it plainly.
    const dblCached = R.some(r => r && r.doubleReadCached);
    // Never over a window headlined with lost files: "Your footage is fine"
    // would sit six lines under "3 FILES DID NOT SURVIVE THE COPY TO NAS_BACKUP".
    if(dblCached && !canceled && ok){
      cv.style.display='block';
      const dr = R.find(r => r && r.doubleReadCached) || {};
      const sp = v => (typeof v === 'number' && v > 0) ? fmtSpd(v) : '-';
      // Offer a real re-check only when we can actually do it: macOS, a known
      // source, and the per-file hashes from the copy.
      const canRedo = window.ingesto.platform === 'darwin'
        && dr.sourcePath && Array.isArray(dr.recheckList) && dr.recheckList.length;
      S._redo = canRedo ? { sourcePath: dr.sourcePath, sourceName: dr.sourceName,
                            algo: dr.proAlgoUsed || 'xxh128', files: dr.recheckList } : null;
      cv.style.display='block';
      // Wording aimed at shooters/DITs/editors, not engineers: lead with
      // "your footage is safe", explain simply, keep the numbers as a small
      // technical footnote for those who want them.
      cv.innerHTML =
        `<div class="s-note cv-note">`+
        `<b>The extra card check did not really run</b><br>`+
        // Offload: a re-copy speaks of its own files only.
        (retryOf ? `The files copied now were verified on the destination. The card re-read was answered by the computer's memory, not by the card itself, so it couldn't test the card's health.` :
        `Your footage is fine: every file was copied and verified on the destination.<br>`+
        `But the card re-read was answered by the computer's memory, not by the card itself, `+
        `so it couldn't test the card's health. Consider this ingest verified at <b>SECURE</b> level.`)+
        `<div class="s-note-d">`+
        // The footnote must state what was actually measured, not an inference
        // from pass speeds: the verdict comes from a direct test, so the
        // numbers shown are that test's.
        (dr.cacheProbe
          ? `Test: an 8 MB read taken right after clearing the computer's memory took `+
            `${esc(dr.cacheProbe.coldMs.toFixed(1))} ms, against `+
            `${esc(dr.cacheProbe.warmMs.toFixed(1))} ms for the same data read from memory. `+
            `Too close to be a real read of the card.`
          : `The computer's memory could not be cleared before re-reading, so the card itself was never asked.`)+
        `</div>`+
        (canRedo
          ? `<div class="cv-more">`+
            `You can run the card check for real: the card stays in the reader, and your copied files are untouched.`+
            `<button id="dr-redo" class="sum-close">`+
            `⟳ Check card</button></div>`
          : ``)+
        `<div id="dr-result"></div>`+
        `</div>`;
      const rb = document.getElementById('dr-redo');
      if(rb) rb.onclick = () => redoDoubleRead();
    } else if(verified && !cold && !canceled && ok){
      cv.style.display='block';
      cv.innerHTML =
        `<div class="s-note cv-note cv-info">`+
        `<b>You can double-check this later</b><br>`+
        `Today's check ran right after the copy, so part of it may have been answered by the computer's memory. `+
        `For extra peace of mind: another day, re-plug the drive and press <b>Verify</b> on this folder, `+
        `that reads every file straight from the drive.</div>`;
    } else cv.style.display='none';
  }
  // ── What failed, grouped by CAUSE ───────────────────────────────────────
  // One scrolling list under a red "Transfer Errors" would mix real failures,
  // remarks and raw system codes, and thirty corrupt files would make thirty
  // identical lines. Here the twelve failures are grouped by
  // what the operator has to conclude from them, and the system codes are
  // translated with the raw code kept small and grey at the end, for the person
  // reading a bug report, not for the shooter.
  const eb=document.getElementById('s-errs');
  // Offload: under a re-copy, the refused entries that are still on the card too.
  // And the files that no re-copy can bring, also when this one was not asked for them.
  const lostEntries = !retryOf ? [] : Object.values(stand.by).flatMap(e=>e.files.map(f=>lostOf(e.r)[f]).filter(Boolean).map(x=>({ ...x, card:e.r.sourceName, cardPath:e.r.sourcePath })));
  const groups = buildFailureGroups(R.concat({ errorList:leftEntries.concat(lostEntries) }), !!retryOf);
  if(groups.length){
    eb.style.display='block';
    document.getElementById('s-errlist').innerHTML = groups.map((g,gi)=>
      `<div class="fg">`+
        `<div class="fg-h" data-js="fail-group">`+
          `<span class="sc-caret" id="fg-car-${gi}">&#9656;</span>`+
          `<span class="fg-what">${esc(g.what)}</span>`+
          `<span class="fg-n">${g.files.length} ${g.unit||'file'}${g.files.length>1?'s':''}</span>`+
        `</div>`+
        `<div class="fg-why">${esc(g.why)}`+
          (g.code?` <span class="fg-code">${esc(g.code)}</span>`:'')+`</div>`+
        `<div class="fg-files" id="fg-f-${gi}" style="display:none">`+
          g.files.map(f=>`<div class="fg-file">${esc(f)}</div>`).join('')+
        `</div>`+
      `</div>`).join('');
    document.getElementById('s-errlist').querySelectorAll('[data-js="fail-group"]').forEach((h, gi) => { h.onclick = function(){ toggleFailGroup(gi); }; });
  } else eb.style.display='none';
  // Sound notification (only when the copy was not cancelled)
  // Offload: a re-copy never clears the card, so a good one has the sound of the other yellow results.
  if(!canceled) playIngestSound(ok && !retryOf);
  // No separate "This card may be failing" panel: the title, the constant line
  // and the cause block already say it, and the advice (check the files by
  // eye, prefer another copy) lives in the cause block itself.

  // Collect files that failed copy/verify, grouped by source+destination,
  // so the user can re-copy only those (into the same folder).
  // Kept for the retry window, which has to be able to say what it is fixing.
  // Set aside copies ACCUMULATE across attempts. A first failure leaves
  // "X.MOV.ingesto-failed", a second leaves "X.MOV.ingesto-failed-2", and each
  // run only knows about its own: handing the retry just the latest list would
  // leave every earlier generation on the drive for ever. Verify would then
  // report that folder as holding a bad copy, and re-ingesting it would be
  // refused outright,
  // because a folder carrying both "X.MOV" and "X.MOV.ingesto-failed" is
  // exactly what PF-E10 turns away.
  if(!retryOf) S._quarantineSeen = {};
  const qKey = r => String(r.sourcePath||r.sourceName||'')+'\u0000'+String(r.destPath||'');
  { const seen = (S._quarantineSeen || (S._quarantineSeen = {}));
    for(const r of R){
      const k = qKey(r);
      seen[k] = [...new Set((seen[k]||[]).concat(r.quarantinedPaths||[]))];
    } }
  // Offload: every file that is open since the first run, not only what the last re-copy
  // failed: a file it was stopped before is as unproven as one that failed. Not the ones that
  // no re-copy can bring (lost): those stay open, and only another offload of the card helps.
  S._failedGroups = Object.values(stand.by).map(e => ({ ...e, files:e.files.filter(f=>!lostOf(e.r)[f]) })).filter(e => e.files.length).map(({ r, files, map }) => ({
    sourcePath: r.sourcePath, sourceName: r.sourceName,
    destPath:   r.destPath,  destName: (r.destPath||'').split(/[\\/]/).pop(),
    mode:       r.mode,      files,
    destRelMap: map,         // original destination paths (Reorganize runs)
    sameCard:   r.sameCard,  // Offload: how the first run's card is known again (main.js markCards)
    // The exact *.ingesto-failed paths THIS run created. The retry deletes
    // those and nothing else: deriving them from a name pattern could erase a
    // delivered file the card itself carried under that name.
    quarantined: (S._quarantineSeen && S._quarantineSeen[qKey(r)]) || r.quarantinedPaths || [],
    // Carried so the retry can be judged against what the first run found,
    // instead of replacing its verdict.
    _pro: { algo: r.proAlgo || null, dbl: r.proDoubleRead === true },
  }));
  const nFailed = S._failedGroups.reduce((a,g)=>a+g.files.length,0);
  const reBtn = document.getElementById('sum-recopy');
  if (reBtn){
    reBtn.style.display = nFailed>0 ? '' : 'none';
    reBtn.textContent   = `↻ Re-copy ${nFailed} file${nFailed>1?'s':''}`;
  }

  // A stopped ingest the engine says can be resumed: Resume, from this window.
  // Worked out here, while the run is still known: the counter the stopped
  // card had, and the cards the run completed before it.
  // Only when every other card of the run is complete: with a card that
  // failed or was refused, this window has more than one thing to settle, and
  // the stopped ingest is offered again at the next Start (askResume).
  { const stopped = (canceled && S.run && Array.isArray(S.run.counters)) ? R.find(r=>r.canceled && r.resumable) : null;
    const others = stopped ? [...new Set(R.map(r=>r.sourcePath))].filter(p=>p!==stopped.sourcePath) : [];
    const complete = others.every(p=>R.filter(r=>r.sourcePath===p).every(r=>r.success===true));
    const i = stopped ? S.run.sources.findIndex(s=>s.path===stopped.sourcePath) : -1;
    S._resumeFrom = (stopped && complete && i>=0)
      ? { sourcePath: stopped.sourcePath, relFolder: stopped.relFolder, counter: S.run.counters[i], completed: others } : null;
    const rs=document.getElementById('sum-resume');
    if(rs) rs.style.display = S._resumeFrom ? '' : 'none'; }

  if(!missingSidecars.length && !retryOf) setupEjectButtons(R, G, { ok });
  document.getElementById('sum-ov').classList.add('open');
}
function closeSummary(){
  document.getElementById('sum-ov').classList.remove('open');
  S._resumeFrom=null;   // the offer goes with its window; Start makes it again
  // Clear sources after a completed ingest so the next card starts fresh
  if(S._clearSrcOnClose){ S._clearSrcOnClose=false; clearSources(); }
}

// Re-copy only the files that failed copy/verify, into the same folders.
async function recopyFailed(){
  const groups = S._failedGroups || [];
  if(!groups.length) return;
  // Leave the summary without triggering the "clear sources" behaviour
  S._clearSrcOnClose=false;
  document.getElementById('sum-ov').classList.remove('open');
  S.copying=true; S.recopyCanceled=false; updateBtn();
  // A retry writes just as much as the original ingest did, and over a slow
  // destination it runs just as long. Like the ingest, it blocks power save,
  // or the machine could sleep in the middle of the write that is supposed to
  // repair the copy. Released in the same place as the ingest's.
  try{ window.ingesto.setPowerBlock(true); }catch(_){}
  setIngestLock(true);
  // Same view as a normal ingest. A retry over a slow network destination can
  // run for a long time, and watching it through a one-line strip would tell
  // the operator nothing about which card or which drive is being redone.
  tfInitFromGroups(groups);
  document.getElementById('tf-ring').style.display = '';
  document.getElementById('tf-stats').classList.add('on');
  setCenterView('transfers');
  { const t=document.getElementById('h-title'); if(t){ t.textContent='Re-copying failed files'; t.style.color=''; } }
  resetSpark();
  const results=[];
  let busy=false;   // Offload: main.js refused the first one, because another offload is running
  for(const g of groups){
    // A cancel during the retry must stop the remaining groups. Each
    // recopyFailed() call clears the cancel flag in the main process, so
    // without this the next destination would start copying right after the
    // user pressed Cancel.
    if(S.recopyCanceled) break;
    try{
      const r = await window.ingesto.recopyFailed({
        sourcePath:g.sourcePath, sourceName:g.sourceName,
        destPath:g.destPath, destName:g.destName, destIndex:g._di||0,
        // The RUN's algorithm, not whatever the selector shows at retry time: a
        // retry with a different algorithm would leave the recopied file out of
        // the manifest, and Verify would then pass over a folder holding a file
        // nothing had ever checksummed.
        mode:g.mode, proAlgo:(g._pro&&g._pro.algo)||S.proAlgo,
        proDoubleRead:(g._pro?g._pro.dbl:S.proDoubleRead), files:g.files,
        destRelMap:g.destRelMap||{}, quarantined:g.quarantined||[], sameCard:g.sameCard,
      });
      if(r) results.push(r);
    }catch(e){
      // A group that rejects must not vanish from the results, or a retry where
      // one destination failed outright would still show "Transfer Complete"
      // and the re-copy button would disappear for the destination never
      // retried.
      if(!results.length && /already running/.test(String(e && e.message))){ busy=true; break; }   // Offload
      console.error('recopyFailed', e);
      results.push({ success:false, canceled:false, sourceName:g.sourceName, sourcePath:g.sourcePath,
        destPath:g.destPath, mode:g.mode, totalFiles:g.files.length, copiedFiles:0,
        totalBytes:0, copiedBytes:0, errors:g.files.length,
        errorList:[{ file:'(retry)', phase:'retry',
          error:'this destination could not be retried: '+((e&&e.message)||'unexpected error') }],
        failedFiles:g.files.slice(), failedMap:g.destRelMap||{}, unstableFiles:[],
        copyMs:0, verify1Ms:0, verify2Ms:0, duration:0 });
    }
  }
  dismissStopAsk();   // the retry ended while "Stop this ingest?" was on screen
  S.copying=false;
  try{ window.ingesto.setPowerBlock(false); }catch(_){}
  setIngestLock(false);
  tfExit();
  updateBtn();
  // Offload: nothing was tried, so the window is the one it was, with the reason in it.
  if(busy){
    S._lateNotes=(S._lateNotes||[]).filter(n=>n.code!=='OF-5');
    addSummaryNote({ code:'OF-5', text:'Another offload is running. Re-copy when it has ended.' });
    document.getElementById('sum-ov').classList.add('open');
    const last=document.getElementById('s-notes').lastElementChild; if(last) last.scrollIntoView({ block:'nearest' });
    return;
  }
  // The window of the retry, told as a retry: the first run's results are
  // handed over so it cannot present a handful of recopied files as a card.
  showSummary(results, { retryOf: S._lastRun || [] });
}

// Reset the source list (keeps destinations, template, counter)
function clearSources(){
  S.sources=[];
  // addToZone pre-fills a new card's fields from S.copyDefaults, so whatever
  // stays in them is inherited by the NEXT card.
  // Operator, camera and picture profile are KEPT for the next card: on a
  // shoot they change rarely, and typing them again for every card is where
  // inconsistent metadata comes from. The (A)/(M) mark on the next card says
  // where its camera came from, and the broom beside the title clears them all
  // in one click. Notes describe ONE card, so they go.
  S.copyDefaults.note = '';
  persistPrefs();
  renderZoneList('src');
  renderVolumes();
  renderSourceInfoCards();
  updateBtn();
  persistPrefs();
}

// Modes explanation modal
function showModesInfo(){ document.getElementById('modes-info-ov').classList.add('open'); }
function hideModesInfo(){ document.getElementById('modes-info-ov').classList.remove('open'); }

// Card tracking (sentinel) switch. OFF by default; enabling requires confirmation.
async function onSentinelToggle(el){
  if(el.checked){
    // Each paragraph through the dictionary, or this message would stay in
    // English in a translated interface.
    const ok = await askConfirm({ title: tr('Enable card tracking?'), paragraphs: [
      tr('ingesto will write a small log file (.ingesto.json) on the SOURCE card after each copy, so it can detect an already-ingested card next time.'),
      tr('This requires write access to the card. While this option is OFF, ingesto never writes anything on your cards.'),
      tr('Do you want ingesto to write on the source card?')
    ], action: tr('Enable tracking') });
    if(!ok){ el.checked=false; S.writeSentinel=false; persistPrefs(); return; }
    S.writeSentinel=true;
  } else {
    S.writeSentinel=false;
  }
  persistPrefs();
}

// Info modals: counter and card re-read
function showCounterInfo(){ document.getElementById('counter-info-ov').classList.add('open'); }
function showDrInfo(){ document.getElementById('dr-info-ov').classList.add('open'); }
function hideDrInfo(){ document.getElementById('dr-info-ov').classList.remove('open'); }
function hideCounterInfo(){ document.getElementById('counter-info-ov').classList.remove('open'); }
