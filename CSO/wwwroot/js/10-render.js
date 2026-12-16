// Claude Session Organiser — the board script, part 10 of 14: rendering the board, the count peek and inline rename.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- rendering ----
// Token counts, compactly: 12.3k, 1.2M.
function fmtTok(n){ n=+n||0; return n>=1e6?(n/1e6).toFixed(1)+'M':n>=1e3?(n/1e3).toFixed(1)+'k':String(n); }
function usageTooltip(u){
  const lines=[`Input ${fmtTok(u.inputTokens)} · Output ${fmtTok(u.outputTokens)}`,
    `Cache read ${fmtTok(u.cacheReadTokens)} · Cache write ${fmtTok(u.cacheWriteTokens)}`,
    `${u.turns} assistant message${u.turns===1?'':'s'}`];
  const by=Object.entries(u.outputByModel||{}).sort((a,b)=>b[1]-a[1]);
  if(by.length) lines.push('Output by model: '+by.map(([m,n])=>`${m} ${fmtTok(n)}`).join(', '));
  return lines.join('\n');
}
function usageLine(u){ return `Tokens ↑${fmtTok(u.inputTokens)} ↓${fmtTok(u.outputTokens)}`; }
function sumUsage(list){
  const t={inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,turns:0,outputByModel:{}}; let any=false;
  list.forEach(s=>{ const u=s.usage; if(!u) return; any=true;
    t.inputTokens+=u.inputTokens||0; t.outputTokens+=u.outputTokens||0; t.cacheReadTokens+=u.cacheReadTokens||0; t.cacheWriteTokens+=u.cacheWriteTokens||0; t.turns+=u.turns||0;
    Object.entries(u.outputByModel||{}).forEach(([m,n])=>{ t.outputByModel[m]=(t.outputByModel[m]||0)+n; }); });
  return any ? t : null;
}
// Two-letter day-of-week code (Mo Tu We Th Fr Sa Su), prefixed to date values.
const DAY_CODES=['Su','Mo','Tu','We','Th','Fr','Sa'];
function dayCode(d){ return DAY_CODES[d.getDay()]; }
// "Last edited" label — local Dd DD/MM HH:MM, shown above each card title.
// One formatter behind the date labels: Dd DD/MM HH:MM by default, with the year
// and/or seconds and without the day code as each label needs.
function fmtDate(d, {year=false, seconds=false, day=true}={}){
  const p=n=>String(n).padStart(2,'0');
  return `${day?dayCode(d)+' ':''}${p(d.getDate())}/${p(d.getMonth()+1)}${year?'/'+d.getFullYear():''} ${p(d.getHours())}:${p(d.getMinutes())}${seconds?':'+p(d.getSeconds()):''}`;
}
function fmtIso(iso, opts){ if(!iso) return ''; const d=new Date(iso); return isNaN(d.getTime()) ? '' : fmtDate(d, opts); }
function formatEdited(iso){ return fmtIso(iso); }
// "Session created" label — the same shape as formatEdited, with the year, since
// a session's first turn can be months back and DD/MM alone would read as recent.
function formatCreated(iso){ return fmtIso(iso, {year:true}); }
// "Claude last timestamp" label. Live-updating relative text under 1 day
// (mirrors the age badge's 10-second sub-minute bucketing so it ticks at the
// same cadence), "Yesterday HH:MM" on the previous calendar day, then DD/MM HH:MM.
function formatActivity(iso){
  if(!iso) return '';
  const d=new Date(iso); if(isNaN(d.getTime())) return '';
  const p=n=>String(n).padStart(2,'0');
  let secs = Math.floor((Date.now() - d.getTime()) / 1000);
  if(secs < 0) secs = 0;
  const DAY = 86400;
  if(secs < DAY){
    if(secs < 10) return 'just now';
    if(secs < 60) return (Math.floor(secs/10)*10) + ' seconds ago';
    const mins = Math.floor(secs/60);
    if(mins < 60) return mins + (mins===1?' minute ago':' minutes ago');
    const hrs = Math.floor(mins/60);
    return hrs + (hrs===1?' hour ago':' hours ago');
  }
  // Beyond 24h, decide Yesterday vs date by calendar day, not elapsed hours.
  const midnight = t => { const x=new Date(t); x.setHours(0,0,0,0); return x.getTime(); };
  const dayDiff = Math.round((midnight(Date.now()) - midnight(d.getTime())) / (DAY*1000));
  if(dayDiff === 1) return `Yesterday ${p(d.getHours())}:${p(d.getMinutes())}`;
  return `${dayCode(d)} ${p(d.getDate())}/${p(d.getMonth()+1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
// Compact local time for a find-in-files match row. The source is the record's
// UTC ISO timestamp; new Date() localises it. Shows DD/MM HH:MM:SS so matches
// spread across days stay distinguishable while the column stays narrow.
function formatFindTime(iso){ return fmtIso(iso, {seconds:true, day:false}); }
// Full local timestamp with seconds, for the hover tooltip.
function fullTimestamp(iso){ return fmtIso(iso, {year:true, seconds:true, day:false}); }
// Ctrl+F3 stamp on description / notes inputs — prepends [dd/MM/yy HH:mm], or
// rewrites an existing leading stamp in place. The caret stays on the same
// character it was on, shifted by however much the leading stamp grew or shrank.
// The year is optional in the pattern so notes stamped before it was added still
// get rewritten in place rather than picking up a second stamp in front.
const STAMP_RE = /^\[\d{2}\/\d{2}(?:\/\d{2})? \d{2}:\d{2}\] ?/;
function clock(d){
  const p=n=>String(n).padStart(2,'0');
  return `${p(d.getDate())}/${p(d.getMonth()+1)}/${p(d.getFullYear()%100)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function nowStamp(){ return `[${clock(new Date())}]`; }
function stampField(el){
  const stamp=nowStamp();
  const v=el.value||'';
  const oldPrefix=(v.match(STAMP_RE)||[''])[0].length;
  const stripped=v.slice(oldPrefix);
  const sep=stripped.length?' ':'';
  const newPrefix=stamp.length+sep.length;
  // Remember where the user was before we rewrite the field.
  const selStart=el.selectionStart, selEnd=el.selectionEnd;
  el.value=stamp+sep+stripped;
  // Anything at or after the old stamp keeps its character, moved by the change
  // in stamp length; a caret inside the old stamp lands just past the new one.
  const map=pos=>pos==null?newPrefix:(pos<oldPrefix?newPrefix:pos-oldPrefix+newPrefix);
  try{ el.setSelectionRange(map(selStart),map(selEnd)); }catch{}
  el.dispatchEvent(new Event('input',{bubbles:true}));
}
// F3 stamp — inserts [dd/MM/yy HH:mm] at the caret, no rewrite logic. Caret lands
// after the inserted stamp.
function insertStamp(el){
  const stamp=nowStamp();
  const v=el.value||'';
  const start=el.selectionStart??v.length, end=el.selectionEnd??v.length;
  el.value=v.slice(0,start)+stamp+v.slice(end);
  const caret=start+stamp.length;
  try{ el.setSelectionRange(caret,caret); }catch{}
  el.dispatchEvent(new Event('input',{bubbles:true}));
}
// Cheap in-place refresh of just the age labels — no full re-render, so it
// won't reset scroll, drag, or any open editor.
function tickAges(){
  document.querySelectorAll('.card-activity[data-act-sid]').forEach(el=>{
    const s = sessions.find(x => x.id === el.dataset.actSid);
    if(s && s.latestActivityUtc) actTextOf(el).textContent = 'Claude last timestamp: ' + formatActivity(s.latestActivityUtc);
  });
  // Recency-band counts drift with the clock (a card ages out of "15m" into "30m"),
  // so refresh the filter labels on the same cadence. Rebuilds only the small buttons.
  renderDayFilter();
}
// The board and the Hidden panel draw the same cards, from the same state, with
// the same handlers — so anything that changes a card (opening it, its tags, its
// text) has to redraw both: the card you clicked may be in either one.
function renderCards(){ render(); renderHidden(); }
// Replay whichever of the two was deferred while a text field held focus. Every
// such field's blur handler calls this.
function flushRenders(){ if(pendingRender) render(); if(pendingHidden) renderHidden(); }
// force=true renders the board even when a card field holds focus — used by the
// title-rename lifecycle, which itself runs while the title editor is focused and
// must swap the field in/out immediately rather than defer. The panel takes the
// same flag, for the same reason: a title can be renamed from a card in it.
// A full redraw reads the Live filter afresh, so it settles any redraw a session
// starting or finishing was owed (see redrawForLive).
function renderAll(force){ liveRedrawOwed=false; renderProjectFilter(); renderDayFilter(); renderTagbar(); (force?renderNow:render)(); renderHidden(force); renderEmptyState(); setStatus(); }

// Turn a blank board into an explanation. We only speak up when the disk scan
// genuinely yielded nothing (matchedFiles===0); if files matched but are all
// hidden/deleted/filtered, the columns, Hidden button and status line already
// account for them. The important case is "folder is there but holds files we
// don't recognise" — the signature of a Claude session-format change.
function renderEmptyState(){
  const el=document.getElementById('emptyState');
  if(!el) return;
  const d=lastDiagnostic;
  if(!d || d.matchedFiles>0){ el.style.display='none'; return; }

  const warnIcon='<svg class="ic" viewBox="0 0 24 24"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12" y2="17"/></svg>';
  const infoIcon='<svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><line x1="12" y1="11" x2="12" y2="16"/><line x1="12" y1="8" x2="12" y2="8"/></svg>';

  let cls='info', icon=infoIcon, body='';
  if(!d.rootSet){
    body = '<div><strong>No sessions folder selected.</strong> Point the organiser at a Claude Code project folder — they live under <code>%UserProfile%\\.claude\\projects</code>, one per project.'
         + '<div class="fix"><button onclick="send(MSG.browse)">Add folder…</button> <button onclick="send(MSG.addAllProjects)">Add all projects</button></div></div>';
  } else if(!d.rootExists){
    cls='warn'; icon=warnIcon;
    body = '<div><strong>That folder wasn’t found.</strong> The configured path no longer exists — it may have moved or been deleted. Click the folders label above to remove it or add its new location.</div>';
  } else if(d.otherFiles>0){
    cls='warn'; icon=warnIcon;
    const n = d.otherFiles + (d.otherFilesCapped?'+':'');
    const pats = (d.patterns||[]).map(p=>`<code>${esc(p)}</code>`).join(', ') || '<code>*.jsonl</code>';
    body = `<div><strong>Found the folder, but none of its ${n} file(s) match the session patterns (${pats}).</strong>`
         + `<div class="fix">Claude’s session-file format may have changed. Open <code>organiser.json</code> (button above), update <code>sessionFilePatterns</code> to match the new files, then Refresh.</div></div>`;
  } else {
    body = '<div><strong>No session files here yet.</strong> This folder is empty — start a session and it’ll appear, or add a different folder from the folders label above.</div>';
  }
  el.className='empty '+cls;
  el.innerHTML=icon+body;
  el.style.display='flex';
}

function onSearchInput(){
  const inp=document.getElementById('search');
  document.getElementById('searchclear').hidden=!inp.value;
  render(); renderHidden(); renderDayFilter(false);
}
function clearSearch(){
  const inp=document.getElementById('search');
  inp.value='';
  document.getElementById('searchclear').hidden=true;
  inp.focus();
  render(); renderHidden(); renderDayFilter(false);
}

// A card's long-text editors (status note, summary notes, inline title rename)
// and the bucket-header name field must not be torn down while the user is
// typing in them: rebuilding the board drops the caret — and for the bucket
// title, which only commits on change/blur, silently discards the half-typed
// name because a removed element never fires change. Because the textareas
// re-grow a frame later the bucket's scrollbar also snaps to the top. So a
// render requested while one of those fields holds focus is deferred and
// replayed once the field blurs (see the blur handlers). Tag inputs are
// deliberately excluded — their renders are the user's own edits and must show
// immediately.
function editingTextField(){
  const a=document.activeElement;
  return !!(a && a.matches && a.matches('.desc-edit,.note-edit,.title-edit,.col-title'));
}
// ---- bucket count peek (press-and-hold on the "1(3)" badge) ----
// Holding the badge for 500ms suspends the filters for that bucket so the
// filtered-out cards show. Releasing starts a 3-second countdown ("3..." "2..."
// "1..." in place of the count); when it hits zero the bucket snaps back to the
// filtered view. Mouseup is caught on the window because the render that reveals
// the cards rebuilds the badge under the pointer.
function beginPeekHold(bucketId){
  cancelPeek(true);   // a peek/countdown on another bucket folds away immediately
  window.addEventListener('mouseup', onPeekMouseUp);
  peek.timer=setTimeout(()=>{ peek.timer=null; peek.bucket=bucketId; render(); },500);
}
function onPeekMouseUp(){
  window.removeEventListener('mouseup', onPeekMouseUp);
  // Released before the 500ms hold matured — never peeked, nothing to unwind.
  if(peek.timer){ clearTimeout(peek.timer); peek.timer=null; return; }
  if(peek.bucket===null) return;
  peek.countdown=3; updatePeekBadge();
  peek.tick=setInterval(()=>{
    peek.countdown--;
    if(peek.countdown<=0) cancelPeek(true);
    else updatePeekBadge();
  },1000);
}
// Ticks rewrite the badge text in place rather than re-rendering the board —
// a full render mid-countdown would be needless churn (and buildCol paints the
// countdown state anyway if one happens for another reason).
function updatePeekBadge(){
  const el=document.querySelector('.col[data-bucket="'+CSS.escape(peek.bucket)+'"] .count');
  if(el) el.textContent=peek.countdown+'...';
}
function cancelPeek(rerender){
  if(peek.timer){ clearTimeout(peek.timer); peek.timer=null; }
  if(peek.tick){ clearInterval(peek.tick); peek.tick=null; }
  const had=peek.bucket!==null;
  peek.bucket=null; peek.countdown=null;
  if(rerender && had) render();
}
function render(){
  if(editingTextField()){ pendingRender=true; return; }
  renderNow();
}
function renderNow(){
  pendingRender=false;
  closeCardMenu();               // its anchor button is about to be rebuilt
  // Same deal for the tag list — except that when the combo is still open, the
  // rebuild redraws it, and wireTagCombo reopens the list against the new field.
  if(tagPickerOpen===null) closeTagList();
  const q=(document.getElementById('search').value||'').toLowerCase();
  const board=document.getElementById('board');
  // Emptying the board collapses its scroll range, so the browser clamps
  // scrollLeft — capture it first so the rebuild can put it back.
  const keepX=board.scrollLeft;
  // The column-width ceiling, read here while the layout is still clean (the
  // scrollLeft read above has just flushed it) rather than once per stack below.
  const maxW=colMaxW();
  board.innerHTML='';
  const userMode=(store.sortMode||'claude')==='user';
  if(userMode) ensureUserOrder();
  updateKept();
  boardShown={filters:keptFilters, ids:new Set()};
  const visible = allItems().filter(s=>{
    const c=cardOf(s.id);
    if(c.deleted) return false;
    if(c.hidden) return false;
    return passesViewFilters(s,c) || keptIds.has(s.id);
  });
  // Flag the oldest badge and the oldest/newest activity stamp on screen before
  // any card is built. Not derived from `visible`: that set is per-board and
  // pre-search, and the highlights also have to weigh collapsed buckets and the
  // Hidden panel (see computeStaleMarkers).
  computeStaleMarkers();
  // Buckets are grouped into stacks (one horizontal slot each); a stack holds one
  // or more buckets arranged vertically.
  stackGroups().forEach(g=>{
    const stackEl=document.createElement('div'); stackEl.className='stack'; stackEl.dataset.stack=g.stack;
    applyColWidth(stackEl, bucketWidth(g.buckets[0], maxW));
    // Lane count is a property of the slot's width, which every bucket in the
    // stack shares — so they all lay their cards out across the same lanes.
    const lanes=laneCount(g.buckets[0], maxW);
    const colsWrap=document.createElement('div'); colsWrap.className='stack-cols';
    g.buckets.forEach(b=>{
      const col=buildCol(b, visible, q, userMode, lanes);
      if(g.buckets.length>1) col.classList.add('stacked');
      colsWrap.appendChild(col);
    });
    stackEl.appendChild(colsWrap);
    const rz=document.createElement('div'); rz.className='col-resize';
    rz.title='Drag to resize this column · hold Ctrl to resize all · double-click to reset';
    rz.addEventListener('mousedown',e=>startColResize(e,g,rz));
    rz.addEventListener('dblclick',e=>resetColWidth(e,g));
    stackEl.appendChild(rz);
    board.appendChild(stackEl);
  });
  // Refit the runway spacer and restore the horizontal scroll before this frame
  // paints. The spacer must come back first: without it the restore clamps to the
  // no-runway maximum whenever the user had scrolled into the runway, and the
  // board jerks sideways on every render (e.g. clicking a card open).
  updateBoardRunway();
  board.scrollLeft=keepX;
  // Re-apply the saved scroll positions after the open card's textareas have
  // auto-grown (they resize on the next frame). buildCol restores them once
  // synchronously, but at that point an open card is still at its collapsed
  // height, so the restore clamps against a too-short column and the bucket
  // reads as scrolled to the top. Reapplying here, post-grow, lands it right.
  // When a card was just created (scrollToCardId), scroll its bucket to it
  // instead — a new item can land below the fold, and restoring the old scroll
  // would hide it (and fight the title field's focus-scroll).
  requestAnimationFrame(()=>{
    const target = scrollToCardId ? board.querySelector('.card[data-card-id="'+CSS.escape(scrollToCardId)+'"]') : null;
    board.querySelectorAll('.col').forEach(c=>{
      const id=c.dataset.bucket; const cards=c.querySelector('.cards');
      if(!id || !cards) return;
      if(target && cards.contains(target)) return;   // this bucket scrolls to the new card instead
      if(bucketScroll[id]!==undefined) cards.scrollTop=bucketScroll[id];
    });
    if(target) target.scrollIntoView({block:'nearest', inline:'nearest'});
    scrollToCardId=null;
    // Stacks were just rebuilt, so the runway spacer needs re-parking and resizing.
    updateBoardRunway();
  });
  // A maximised card is a view of the same state as the board behind it, so it's
  // rebuilt on the same beat.
  renderCardMax();
}
// Build one bucket column. Scroll position is restored from (and recorded into)
// the persistent bucketScroll cache, not re-measured per render.
function buildCol(b, visible, q, userMode, lanes){
  const col=document.createElement('div'); col.className='col'+(b.collapsed?' collapsed':''); col.dataset.bucket=b.id;
  // While this bucket is being peeked (press-and-hold on its count badge), the
  // recency/tag/day/type/search filters are suspended for it — every live card shows.
  const peeking = peek.bucket===b.id;
  const list = peeking
    ? sortCards(allItems().filter(s=>{ const c=cardOf(s.id); return c.bucket===b.id && !c.deleted && !c.hidden; }))
    : sortCards(visible.filter(s=>cardOf(s.id).bucket===b.id && (match(s,q) || keptIds.has(s.id))));
  // An empty bucket carries no cards worth reserving height for, so it opts out
  // of the stacked min-height floor and shrinks to just its header bar.
  // ("no-cards", not "empty" — .empty is the folder-empty-state banner style.)
  if(list.length===0) col.classList.add('no-cards');
  const head=document.createElement('div'); head.className='col-head';
  const grip=document.createElement('span'); grip.className='col-grip'; grip.title='Drag to reorder or stack this bucket'; grip.textContent='⠿'; grip.draggable=true;
  grip.addEventListener('dragstart',e=>{ draggingBucket=b.id; e.dataTransfer.effectAllowed='move'; e.dataTransfer.setData('bucket',b.id); col.classList.add('drag-col'); });
  grip.addEventListener('dragend',()=>{ draggingBucket=null; col.classList.remove('drag-col'); clearColMarks(); stopAutoScroll(); });
  // The tooltip carries the full name, since a long one is clipped by the field.
  // The title takes the colour of the badge it's holding: yellow / red when this
  // column holds the oldest </> badge on screen (see staleSeqBucket), blue when it
  // holds <1/>, or the newest badge showing in the parked-only view (see
  // recentSeqBucket) — so the bucket to look in shows from across the board.
  // Holding both, it takes the stale colour, as a lone card's badge does.
  const ti=document.createElement('input'); ti.value=b.name;
  const tint = staleSeqBucket===b.id ? 'stale' : recentSeqBucket===b.id ? 'recent' : '';
  const tintNote = tint==='stale' ? ' — holds the least recently opened of the cards showing'
                 : tint==='recent' ? (recentSeq===1 ? ' — holds the most recently opened session' : ' — holds the most recently opened of the cards showing') : '';
  ti.className='col-title'+(tint?' '+tint:''); ti.title=b.name+tintNote;
  ti.onchange=()=>{ renameBucket(b.id,ti.value); ti.title=ti.value+tintNote; };
  // A board render requested while this field has focus is deferred (see
  // editingTextField) so a background session update can't steal the caret
  // mid-rename; replay it on the way out. `change` fires before `blur`, so the
  // new name is already saved by the time the deferred render runs.
  ti.addEventListener('blur',()=>{ flushRenders(); });
  ti.addEventListener('keydown',ev=>{
    if(ev.key==='Escape'){ ev.preventDefault(); ti.value=b.name; ti.blur(); }   // revert, no change event
    else if(ev.key==='Enter'){ ev.preventDefault(); ti.blur(); }
  });
  // Report on just this bucket — the board's report window, scoped to this column.
  const rep=document.createElement('button'); rep.className='iconbtn col-report';
  rep.title='Report on this bucket — every card showing in it, in the report window';
  rep.innerHTML='<svg class="ic" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="14" y2="17"/></svg>';
  rep.onclick=()=>openReport(null, b.id);
  // Minimise / maximise toggle — sits between the title and the count.
  const tog=document.createElement('button'); tog.className='iconbtn col-collapse';
  tog.title=b.collapsed?'Expand bucket':'Collapse bucket';
  tog.innerHTML=b.collapsed
    ? '<svg class="ic" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>'
    : '<svg class="ic" viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>';
  tog.onclick=()=>toggleCollapse(b.id);
  // The double chevron to its left leaves this bucket the only one open in its
  // stack, so it always points down — it opens this one, whatever state it's in.
  // A bucket alone in its column has no stack-mates to collapse, so it isn't
  // drawn there.
  const stackMates=store.buckets.some(x=>x!==b && bucketStack(x)===bucketStack(b));
  let solo=null;
  if(stackMates){
    solo=document.createElement('button'); solo.className='iconbtn col-collapse col-collapse-stack';
    solo.title=b.collapsed?'Expand this bucket and collapse the others in its stack':'Collapse the other buckets in this stack';
    solo.innerHTML='<svg class="ic" viewBox="0 0 24 24"><path d="M6 6l6 6 6-6M6 13l6 6 6-6"/></svg>';
    solo.onclick=()=>soloInStack(b.id);
  }
  // The count shows the filtered tally alongside the bucket's full population in
  // brackets — e.g. "1 (2)" means one card is showing but the bucket holds two.
  // The total ignores the recency/tag/search filters (only deleted + hidden cards
  // are ever excluded from it), so it's a stable "how many live here" number.
  const total=allItems().filter(s=>{ const c=cardOf(s.id); return c.bucket===b.id && !c.deleted && !c.hidden; }).length;
  const cnt=document.createElement('span'); cnt.className='count'+(peeking?' peeking':'');
  if(peeking && peek.countdown!==null){
    // Post-release countdown — "3..." → "2..." → "1..." — then the badge (and the
    // filtered-out cards) snap back to normal.
    cnt.textContent=peek.countdown+'...';
  }else{
    const shown=document.createElement('span'); shown.className='shown'+(list.length>0?' has-cards':''); shown.textContent=list.length;
    cnt.append(shown, document.createTextNode('('+total+')'));
  }
  cnt.title='Press and hold for half a second to peek at the filtered-out cards';
  cnt.addEventListener('mousedown',e=>{ if(e.button===0) beginPeekHold(b.id); });
  head.append(...[grip,ti,rep,solo,tog,cnt].filter(Boolean));
  if(b.id!=='b0'){
    const del=document.createElement('button'); del.className='iconbtn'; del.title='Delete bucket'; del.innerHTML='✕';
    del.onclick=()=>delBucket(b.id); head.appendChild(del);
  }
  col.appendChild(head);
  const cards=document.createElement('div'); cards.className='cards';
  // Record real scroll movement into the persistent cache. Scroll events fire
  // asynchronously (after the current task), so a programmatic restore that gets
  // clamped mid-render can't corrupt the value a synchronous re-render reads.
  cards.addEventListener('scroll',()=>{ bucketScroll[b.id]=cards.scrollTop; });
  if(!b.collapsed){
    // Backlog gets a "New session" launcher at the top — it's the home for
    // unfiled/newly-discovered sessions, so a session you start here will land
    // in this column on the next refresh.
    if(b.id==='b0'){
      const newrow=document.createElement('div'); newrow.className='newrow';
      const nb=document.createElement('button'); nb.className='newsession-btn';
      nb.title='Start a brand-new Claude Code session in VS Code';
      nb.innerHTML='<svg class="ic" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg> New session';
      nb.onclick=()=>send(MSG.newVsCodeSession);
      const ni=document.createElement('button'); ni.className='newitem-btn';
      ni.title='Add a non-Claude item — a free-form card not tied to a session';
      ni.innerHTML='<svg class="ic" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg> New item';
      ni.onclick=()=>newItem();
      newrow.append(nb,ni);
      col.appendChild(newrow);
    }
    if(lanes>1){
      cards.classList.add('laned');
      chunkLanes(list, lanes).forEach(chunk=>{
        const lane=document.createElement('div'); lane.className='lane';
        chunk.forEach(s=>lane.appendChild(cardEl(s)));
        cards.appendChild(lane);
      });
    } else {
      list.forEach(s=>cards.appendChild(cardEl(s)));
    }
    col.appendChild(cards);
  }
  col.addEventListener('dragover',e=>{
    // Only our own card and bucket drags land on a column. Something dragged in from
    // outside is left alone here — an open card's summary notes take image files
    // (wireNotesDrop), and refuseExternalDrop turns the rest away.
    if(!dragActive()) return;
    e.preventDefault();
    if(draggingBucket){ markColDrop(col, e.clientX, e.clientY); return; }
    col.classList.add('drag');
    if(!b.collapsed){ updateAutoScroll(cards, e.clientY); if(userMode) markDrop(cards, dropTarget(cards, e.clientX, e.clientY)); }
  });
  col.addEventListener('dragleave',()=>{
    if(draggingBucket) return;   // column marks are managed by the next column's dragover / dragend
    col.classList.remove('drag'); dragScroll.vy=0; if(userMode) clearDropMarks();
  });
  col.addEventListener('drop',e=>{
    if(!dragActive()) return;
    e.preventDefault(); e.stopPropagation();   // handled here — keep the board-level drop handler out of it
    if(draggingBucket){ const zone=bucketDropZone(col, e.clientX, e.clientY); clearColMarks(); dropBucket(draggingBucket, b.id, zone); return; }
    col.classList.remove('drag');
    const id=e.dataTransfer.getData('id'); if(!id) return;
    if(userMode && !b.collapsed){ const t=dropTarget(cards, e.clientX, e.clientY); clearDropMarks(); reorderDrop(b.id, id, t?t.dataset.cardId:null); }
    else moveCard(id,b.id);
  });
  if(!b.collapsed && bucketScroll[b.id]!==undefined) cards.scrollTop=bucketScroll[b.id];
  return col;
}
// The searchable text of a session's git trees: each tree's folder name, and the
// branches the session COMMITTED on there — searching a branch surfaces exactly
// the sessions that changed it. Sessions that only read or ran things in a tree
// contribute its name (so a repo search still finds them) but no branches:
// standing in the folder while a branch was checked out isn't a claim on it.
// Paths are deliberately left out — every tree on this board shares most of its
// path, so 'build' would match everything and narrow nothing.
function treeHay(s){
  const trees=(s&&s.trees)||[];
  if(!trees.length) return '';
  const parts=[];
  trees.forEach(t=>{
    if(t.name) parts.push(t.name);
    shownBranches(t).forEach(b=>{ if(b) parts.push(b); });
  });
  return parts.join(' ');
}
// The searchable text of a card, built once and kept until something in it
// changes: match() runs for every card on every render, every filter-count pass
// and every 60-second age tick, and rebuilding this string each time was most of
// the cost of typing in the search box on a full board. Card edits invalidate
// their own entry; a fresh scan (titles and trees may have changed) clears it all.
const hayCache=new Map();
function hayOf(s){
  let h=hayCache.get(s.id);
  if(h===undefined){
    const c=cardOf(s.id);
    // s.id is included so a session can be found by its GUID (or any part of it),
    // and the tree names/branches so a card can be found by the worktree or branch
    // it was worked on — 'api-412' finds the worktree by name and every branch
    // carrying the ticket number, without having to open a single card. Both of the
    // card's text fields are searched — the one-line status note and the long-form
    // summary notes — so what you wrote up in a card is findable, not just its title.
    h=(s.title+' '+s.id+' '+(c.description||'')+' '+(c.notes||'')+' '+(c.tags||[]).join(' ')+' '+treeHay(s)).toLowerCase();
    hayCache.set(s.id,h);
  }
  return h;
}
function invalidateHay(id){ if(id===undefined) hayCache.clear(); else hayCache.delete(id); }
// The filters that decide what the board shows, in one place: the tag chips, the
// day / recency buttons, Recent, Type, Live, Code, Checklist and Parked. passesBoardFilters adds the search
// box. renderNow, the filter counts, the stale-badge pass, the report and Find in
// files all ask this, so they can't drift apart. passesNonTagFilters is the same
// set without the tag bar's own filters — what the tag chips' counts ask.
function passesNonTagFilters(s){ return inSelectedDay(s) && inRecentOpen(s) && inTypeFilter(s) && inLiveFilter(s) && inCodeFilter(s) && inChecklistFilter(s) && inParkedFilter(s) && inProjectFilter(s); }
function passesViewFilters(s,c){ return passesTagFilter(c) && passesNonTagFilters(s); }
function passesBoardFilters(s,c,q){ return passesViewFilters(s,c) && match(s,q); }
function match(s,q){ return !q || textMatches(hayOf(s), q); }
// Does the lowercased `text` hold the search query `q`? The tag bar asks it of
// tag names too, so a chip the search names stays on the bar.
function textMatches(text,q){
  // A pipe makes the query an OR of its parts: '123e4567|456a1234' matches a
  // card containing either — this is what "Find all parent/children" fills in.
  // No pipe → the exact substring test it has always been, so nothing existing
  // changes. A query that legitimately contained a literal pipe only degrades
  // gracefully: each side still matches its own card, just with less narrowing.
  // Terms are trimmed so a hand-typed 'a | b' works; empty terms (leading /
  // trailing / doubled pipes mid-edit) are ignored rather than matching all.
  if(!q.includes('|')) return text.includes(q);
  const terms=q.split('|').map(t=>t.trim()).filter(Boolean);
  return !terms.length || terms.some(t=>text.includes(t));
}
// ---- the card you're working on, kept ----
// An edit can take a card out of the filters: removing the tag the board is filtered
// on, ticking the box the checklist filter was waiting on, any edit at all under a
// day filter (it dates the card today). Dropped there and then, the card would be
// gone before whatever you meant to do to it next — hide it, move it, tag it again.
// So the card you're working on — the open one, or else the last one you changed
// (touch) — stays where it is, outlined dashed (.card.kept), until you're done with
// it: a click away from it (which closes it, if it's open), hiding or deleting it.
// A change to the filters is a new question that the whole board answers, this card
// included, so it ends the hold — and changing them back doesn't renew it.
//
// A card made with + New item is held the same way from the moment it exists, since
// you've just asked for it: it shows whatever the filters say, even ones it never
// passed. Only a change to the filters ends that hold — clicking away from it
// doesn't, so a run of new items made under one set of filters all stay — and
// hiding or deleting it ends it too.
let workId=null;        // the card you last changed; a click away from it clears it
let keptIds=new Set();  // the cards the board keeps although the filters leave them out
let keptFilters='';     // the filters in force (snapshotFilters, as JSON)
// The new items held on screen, and the filters they were made under (pinNewItem).
let newItemPins={filters:'', ids:new Set()};
// The cards each view drew last time, and under which filters. Only a card that was
// on screen under the filters still in force is kept: that's what makes a filter
// change end the hold. cardEl fills them in.
let boardShown={filters:'', ids:new Set()}, hiddenShown={filters:'', ids:new Set()};
// Both renders call this before they draw, so the board and the Hidden panel agree.
function updateKept(){
  keptFilters=JSON.stringify(snapshotFilters());
  keptIds=new Set();
  const q=(document.getElementById('search').value||'').toLowerCase();
  const filteredOut=id=>{ const s=findItem(id); return !!s && !passesBoardFilters(s,cardOf(id),q); };
  // New items: the filters changed since they were made, or the card was hidden or
  // deleted (or converted away), and the hold is over for good.
  if(newItemPins.filters!==keptFilters) newItemPins.ids.clear();
  newItemPins.ids.forEach(id=>{
    const c=store.cards[id];
    if(!c || c.hidden || c.deleted){ newItemPins.ids.delete(id); return; }
    if(filteredOut(id)) keptIds.add(id);
  });
  const id=openId!==null ? openId : workId;
  if(id===null || !filteredOut(id)) return;
  if([boardShown,hiddenShown].some(v=>v.filters===keptFilters && v.ids.has(id))) keptIds.add(id);
}
// Hold a just-made item on screen under the filters in force (see above).
function pinNewItem(id){
  const f=JSON.stringify(snapshotFilters());
  if(newItemPins.filters!==f) newItemPins={filters:f, ids:new Set()};
  newItemPins.ids.add(id);
}
// The dashes set in place, with no render: typing in a card's field saves as you go
// but redraws nothing (a render would take the caret), and the outline should show
// the moment the text stops matching.
function paintKept(){
  updateKept();
  document.querySelectorAll('#board .card, #hiddenPanel .card').forEach(el=>el.classList.toggle('kept', keptIds.has(el.dataset.cardId)));
}
function esc(t){ return String(t ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function fieldCopyBtn(text,label){ return `<button data-copy-text="${esc(text)}" title="Copy ${esc(label)} to clipboard" class="iconbtn-card field-copy"><svg class="ic" viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>`; }

// ---- inline title rename (F2) ----
// The session title lives on disk in the .jsonl (as a "custom-title" record),
// not in our organiser state — so renaming is a message to the host, which
// appends the record. We update sessions[].title optimistically so the change
// shows at once (the open card pauses auto-refresh, so we can't wait for the
// disk round-trip), and patch any queued refresh so a stale scan can't revert it.
// A title can be edited from a board card or from a hidden-panel card, so these
// re-render everything (renderAll) — the inline input must appear/disappear in
// whichever view holds the card.
function beginTitleEdit(id){ titleEditId=id; renderAll(true); }
function cancelTitleEdit(){ if(titleEditId===null) return; titleEditId=null; renderAll(true); }
function commitTitleEdit(id, value){
  titleEditId=null;
  const v=(value||'').replace(/[\r\n]+/g,' ').trim();
  // Non-Claude items have no .jsonl — their title is persisted in the store. Nor has
  // an orphan any more, so its title (the one it was last seen with) is renamed there too.
  if(isNonClaude(id) || isOrphan(id)){
    const c=ensureCard(id);
    if(v && v!==c.title){ c.title=v; touch(id); invalidateHay(id); save(); }
    renderAll(true); return;
  }
  const s=sessions.find(x=>x.id===id);
  if(s && v && v!==s.title){
    s.title=v;                                              // optimistic
    if(pending){ const p=pending.find(x=>x.id===id); if(p) p.title=v; }
    send(MSG.renameSession,{id,title:v});
  }
  renderAll(true);
}

// One card, built the same way wherever it is drawn. `hidden` says it is going
// into the Hidden panel, and it changes exactly three things: the card carries the
// stamp saying when it was hidden, its hide button becomes Restore + Delete, and
// it can't be dragged (the panel is a wrapping row, with no column to drop into).
// Everything else — both note fields, the tags, opening the card to edit it — is
// the board card's behaviour, because tucking a card away is no reason for it to
// stop working.
//
// An orphan (s.orphan — a card whose session file has gone, drawn by the panel's
// Gone views) is drawn the same way, less what needs the transcript: a "gone from
// disk" line where the Claude timestamp goes, a greyed resume button, a title that
// doesn't resume, and in the hide button's slot Keep as item, Hide (while it isn't
// hidden) and Remove.
function cardEl(s, hidden=false){
  const c=cardOf(s.id);
  const nonClaude=!!c.nonClaude;
  const orphan=!!s.orphan;
  const awaiting=nonClaude && !!c.pendingSessionSince;   // item mid-conversion into a session
  const el=document.createElement('div'); el.className='card'+(nonClaude?' nonclaude':'')+(orphan?' orphan':'')+(awaiting?' awaiting':'')+(hidden?' hiddencard':'')+(!hidden&&s.id===selectedId?' selected':'')+(keptIds.has(s.id)?' kept':'')+(isSidHover(s.id)?' sid-hover':''); el.draggable=!hidden; el.dataset.cardId=s.id;
  (hidden ? hiddenShown : boardShown).ids.add(s.id);   // on screen, so an edit to it can keep it (updateKept)
  el.tabIndex=0; el.setAttribute('role','article'); el.setAttribute('aria-label', s.title||s.id);
  const open = isOpen(s.id);
  let h='';
  h+=`<div class="card-edited">${editedStampHtml(s.id, c)}</div>`;
  if(hidden && c.hidden && c.hiddenUtc) h+=`<div class="card-edited">Hidden: ${esc(formatEdited(c.hiddenUtc))}</div>`;
  // The same card is drawn twice while it's maximised — here on the board, and in
  // the overlay on top of it — but only one of the two can hold the title editor.
  // Two live editors means two focus handlers: the one wired last (the overlay's)
  // takes the focus, which blurs this one, and a blurred title editor commits and
  // tears the rename down before a character has been typed. So the view on top
  // owns the editor and the copy underneath stays a plain title.
  const editingTitle = titleEditId===s.id && maxId!==s.id;
  h+=titleRowHtml(s, editingTitle, nonClaude);
  if(nonClaude)                h+= awaiting
    ? `<div class="card-awaiting" title="A blank Claude session was opened in VS Code. This card becomes that session as soon as its first prompt writes it to disk — it has to be started under the sessions folder this board watches.">Waiting for the new session…</div>`
    : `<div class="card-activity">NON-Claude item</div>`;
  else if(orphan)              h+=goneRowHtml();
  else if(s.latestActivityUtc) h+=actRowHtml(s);
  if(!nonClaude && s.usage) h+=`<div class="card-tokens" title="${esc(usageTooltip(s.usage))}">${esc(usageLine(s.usage))}</div>`;
  // An open card's fields are read-only until you click one (see fieldHtml) —
  // opening a card is "let me look at this", and the look is where its links work.
  if(open)                h+=fieldHtml(F_DESC, c, cardEditing.desc===s.id, 'ed-desc');
  else                    h+=c.description ? `<div class="field-wrap"><div class="desc">${linkify(esc(c.description))}</div>${fieldCopyBtn(c.description,'status note')}</div>` : `<div class="desc placeholder">No status note</div>`;
  {
    h+='<div class="chips">';
    c.tags.forEach(t=>{ h+=cardChipHtml(c, t, open); });
    if(tagPickerOpen===s.id) h+=tagComboHtml('ed-tagcombo');
    else                     h+=`<button class="addtag-btn" data-addtag="${s.id}" title="Add a tag — the field opens ready to type: a name that already exists is offered in the list under it, anything else is made on the spot">+tag<svg class="ic" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg></button>`;
    h+='</div>';
  }
  if(open)          h+=fieldHtml(F_NOTES, c, cardEditing.notes===s.id, 'ed-notes');
  else              h+=c.notes ? `<div class="field-wrap"><div class="note">${linkify(esc(c.notes))}</div>${fieldCopyBtn(c.notes,'summary note')}</div>` : `<div class="note placeholder">No Summary notes</div>`;
  // Reveal-the-.jsonl, scratchpad and copy-path live in the ⋯ menu now, along with
  // this card's own report — the row was getting long enough to wrap.
  const menuBtn = cardMenuBtnHtml(s.id);
  const vscodeBtn = vscodeBtnHtml(s, nonClaude);
  // Item -> session conversion. Only items can convert; while the conversion is in
  // flight the same slot offers a way out of the wait.
  const convertBtn = !nonClaude ? '' : awaiting
    ? `<button data-cancel-convert="${s.id}" title="Stop waiting for a new session — the card stays an item.">Cancel</button>`
    : `<button data-convert="${s.id}" title="Open a new Claude session in VS Code and turn this item into it. The column, tags and notes carry over — and the item&#39;s title is applied to the session — as soon as its first prompt writes it to disk.">Convert</button>`;
  const maxBtn = maximiseBtnHtml(s.id);
  // Between ⋯ and maximise: the branches this session committed on. Empty for a
  // card with none, so the row is unchanged for sessions that changed nothing.
  const wtBtn = worktreeBtnHtml(s);
  // Same action row either way; an open card wraps it in .editor for the divider
  // rule that separates the actions from the fields above them.
  // Hide — or, for a card already hidden, the pair that undoes it. An orphan has no
  // column to be restored to, so it gets Keep as item and Remove instead (see orphanStateBtns).
  const stateBtns = orphan ? orphanStateBtns(s.id, c)
                  : hidden ? restoreBtnHtml(s.id)+deleteBtnHtml(s.id) : hideBtnHtml(s.id);
  const actions=`<div class="card-actions">${vscodeBtn}${menuBtn}${convertBtn}${wtBtn}${maxBtn}${stateBtns}</div>`;
  h += open ? `<div class="editor">${actions}</div>` : actions;
  el.innerHTML=h;
  wireCard(el,s,hidden);
  return el;
}
// The second gesture a card control can take: Ctrl+click (⌘+click on a Mac), or a
// middle-click — a press of the mouse wheel — which does the same with no key held.
function isModClick(ev){ return !!ev && (ev.ctrlKey || ev.metaKey || ev.button===1); }
// The browser fires no click for the middle button, only auxclick, so a control
// that takes a middle-click listens for that. Its press is quietened too: left
// alone, a middle press starts the wheel's autoscroll.
function onMiddleClick(el, fn){
  el.addEventListener('mousedown', ev=>{ if(ev.button===1) ev.preventDefault(); });
  el.addEventListener('auxclick', ev=>{ if(ev.button!==1) return; ev.preventDefault(); ev.stopPropagation(); fn(ev); });
}
// A click on a card's </> badge or its title resumes the session in VS Code.
// Ctrl+click or middle-click (isModClick) does the bookkeeping without the resume:
// the card goes to <1/> but VS Code isn't asked to open it — for skipping past a
// card you aren't picking up yet, so it stops being the oldest badge showing.
// Either way the </> MRU shifts, which moves the <n/> badges and the recent-open
// window in EVERY view, so refresh both the board and the Hidden panel, not just
// the calling view.
function resumeFromCard(id, ev){
  recordVsCodeOpen(id); save();
  if(!isModClick(ev)) send(MSG.openVsCode,{id});
  render(); renderHidden();
}
// Controls shared by board cards and hidden-panel cards: rename (pencil + the
// inline edit input), copy title, resume-in-VS-Code (button + clickable title),
// reveal-.jsonl-in-Explorer.
function wireSharedCardControls(scope){
  // pencil button — same inline rename as F2, but works without opening the card
  scope.querySelectorAll('[data-edit-title]').forEach(b=>b.addEventListener('click',ev=>{
    ev.stopPropagation();
    beginTitleEdit(b.getAttribute('data-edit-title'));
  }));
  // inline title rename (F2) — Enter saves, Escape cancels (reverts), blur (click
  // away / Tab) saves. `handled` stops the blur that a key action itself triggers
  // (both commit/cancel re-render and tear the field down) from running a second,
  // conflicting pass — e.g. Escape reverting only for the blur to re-save.
  const ti=scope.querySelector('[data-title-edit]');
  if(ti){
    // multi-line title: soft-wrap and grow to fit the text (Enter still saves, so
    // the wrap is purely visual — long titles read across lines like the display).
    const grow=()=>{ti.style.height='auto'; ti.style.height=ti.scrollHeight+'px';};
    let handled=false;
    ti.addEventListener('focus',()=>editorFocused=true);
    ti.addEventListener('blur',()=>{
      editorFocused=false;
      if(handled) return;
      handled=true;
      commitTitleEdit(ti.getAttribute('data-title-edit'), ti.value);
    });
    ti.addEventListener('click',ev=>ev.stopPropagation());
    ti.addEventListener('input',grow);
    ti.addEventListener('keydown',ev=>{
      ev.stopPropagation();
      if(ev.key==='Enter'){ ev.preventDefault(); handled=true; commitTitleEdit(ti.getAttribute('data-title-edit'), ti.value); }
      else if(ev.key==='Escape'){ ev.preventDefault(); handled=true; cancelTitleEdit(); }
    });
    requestAnimationFrame(()=>{ ti.focus(); ti.select(); grow(); });
  }
  // the ⋯ menu button, wherever a card is drawn (board, Hidden panel, maximised)
  scope.querySelectorAll('[data-cardmenu]').forEach(b=>b.addEventListener('click',ev=>{
    ev.stopPropagation();
    openCardMenu(b.getAttribute('data-cardmenu'), b, b.getAttribute('data-cardmenu-report')==='1');
  }));
  // the git-trees button, same everywhere the ⋯ menu is
  scope.querySelectorAll('[data-worktree]').forEach(b=>b.addEventListener('click',ev=>{
    ev.stopPropagation();
    openWorktreeMenu(b.getAttribute('data-worktree'), b);
  }));
  // the checklist badge in the title row: its checklists, to tick, in a popup
  scope.querySelectorAll('[data-checklist]').forEach(b=>b.addEventListener('click',ev=>{
    ev.stopPropagation();
    openChecklistMenu(b.getAttribute('data-checklist'), b);
  }));
  // fork-family badges in the title row and the ⋯ menu's "Find all
  // parent/children" — both put the family's short ids in the Search box as an
  // OR query. The menu and the maximised overlay would sit on top of the very
  // board the search just filtered, so both close first (each is a no-op when
  // not open).
  scope.querySelectorAll('[data-fork-family]').forEach(b=>b.addEventListener('click',ev=>{
    ev.stopPropagation();
    const fid=b.getAttribute('data-fork-family');
    closeCardMenu();
    closeCardMax();
    runForkFamilySearch(fid);
  }));
  // reveal-in-Explorer buttons (both collapsed and expanded)
  scope.querySelectorAll('[data-open]').forEach(b=>b.addEventListener('click',ev=>{ev.stopPropagation();send(MSG.openFolder,{id:b.getAttribute('data-open')});}));
  // open-scratchpad-folder buttons — the scratchpad lives under a host-only temp
  // path, so the host resolves the folder for this session id and opens it.
  scope.querySelectorAll('[data-scratchpad]').forEach(b=>b.addEventListener('click',ev=>{ev.stopPropagation();send(MSG.openScratchpad,{id:b.getAttribute('data-scratchpad')});}));
  // copy-full-.jsonl-path buttons — the path (recursive search + configured
  // patterns) is only known host-side, so the host resolves it and copies it.
  // A data-copy-prefix ("id - title") asks for "prefix (path)" instead.
  scope.querySelectorAll('[data-copy-path]').forEach(b=>b.addEventListener('click',ev=>{
    ev.stopPropagation();
    const prefix=b.getAttribute('data-copy-prefix');
    send(MSG.copySessionPath, prefix ? {id:b.getAttribute('data-copy-path'), prefix} : {id:b.getAttribute('data-copy-path')});
    const old=b.classList.contains('active'); b.classList.add('active');
    setTimeout(()=>{ if(!old) b.classList.remove('active'); }, 600);
  }));
  // resume-in-VS-Code buttons (both collapsed and expanded), and the card title,
  // which does the same thing (see resumeFromCard) — a middle-click skips the card
  ['data-vscode','data-vscode-title'].forEach(attr=>scope.querySelectorAll(`[${attr}]`).forEach(b=>{
    const go=ev=>{ ev.stopPropagation(); resumeFromCard(b.getAttribute(attr), ev); };
    b.addEventListener('click', go);
    onMiddleClick(b, go);
  }));
  // "Card last edited": Ctrl+click or middle-click makes it now (touchCard). A plain
  // click goes on to the card, which opens or closes it like the rest of its body.
  scope.querySelectorAll('[data-touch]').forEach(t=>{
    t.addEventListener('click', ev=>{ if(!isModClick(ev)) return; ev.stopPropagation(); touchCard(t.getAttribute('data-touch')); });
    onMiddleClick(t, ()=>touchCard(t.getAttribute('data-touch')));
  });
  // copy-to-clipboard buttons: title (data-copy-title) plus status/summary
  // note fields (data-copy-text). Both collapsed and expanded.
  scope.querySelectorAll('[data-copy-title],[data-copy-text]').forEach(b=>b.addEventListener('click',async ev=>{
    ev.stopPropagation();
    copyFlash(b.getAttribute('data-copy-title') ?? b.getAttribute('data-copy-text'), b);
  }));
}
function wireCard(el,s,hidden=false){
  // A click that lands inside a text field (or its empty area) should let you
  // highlight text, not pick up the whole card. The card is draggable=true, so
  // we briefly turn that off while the press starts on an editable field and
  // restore it once the gesture ends. mousedown recomputes on every press, so a
  // press on the card body re-enables dragging before its dragstart fires.
  // (.desc-view / .note-view are in that list because they're fields too — read-only
  // right now, but still text you should be able to drag-select. The collapsed card's
  // .desc / .note are not: there the note area is most of the card, and dragging it
  // is how you move the card.)
  // A card in the Hidden panel is never draggable, so it skips all of this.
  if(!hidden){
    el.addEventListener('mousedown',e=>{ el.draggable = !e.target.closest('input,textarea,select,.tagcombo,.desc-view,.note-view'); });
    el.addEventListener('mouseup',()=>{ el.draggable=true; });
    el.addEventListener('dragstart',e=>{dragging=true;e.dataTransfer.setData('id',s.id);el.classList.add('dragging');});
    el.addEventListener('dragend',()=>{dragging=false;el.classList.remove('dragging');stopAutoScroll();clearDropMarks();flushPending();});
  }
  el.addEventListener('click',e=>{
    if(!hidden) selectedId=s.id;
    if(e.target.closest('button')||e.target.closest('input')||e.target.closest('select')||e.target.closest('textarea')||e.target.closest('.desc-view,.note-view')||e.target.classList.contains('x')) return;
    openId = openId===s.id ? null : s.id;
    if(openId===null && workId===s.id) workId=null;   // clicked shut: done with it
    tagPickerOpen=null;
    cardEditing.desc=cardEditing.notes=null;   // the card being opened (or closed) starts read-only
    if(openId===null) flushPending();
    renderCards();
  });
  // rename / copy-title / resume-in-VS-Code / reveal-in-Explorer (shared with the hidden panel)
  wireSharedCardControls(el);
  // hide buttons (both collapsed and expanded), and — on a card in the Hidden
  // panel — the two that stand in for the hide button there.
  el.querySelectorAll('[data-hide]').forEach(b=>b.addEventListener('click',ev=>{ev.stopPropagation();hideCard(b.getAttribute('data-hide'));}));
  el.querySelectorAll('[data-restore]').forEach(b=>b.addEventListener('click',ev=>{ev.stopPropagation();restoreCard(b.getAttribute('data-restore'));}));
  el.querySelectorAll('[data-delete]').forEach(b=>b.addEventListener('click',ev=>{
    ev.stopPropagation();
    confirmDeleteCard(b.getAttribute('data-delete'));
  }));
  // an orphan's own pair: back on the board as an item, or out of the store
  wireOrphanBtns(el);
  // maximise — hands the card to the full-window view
  el.querySelectorAll('[data-maximise]').forEach(b=>b.addEventListener('click',ev=>{ev.stopPropagation();openCardMax(b.getAttribute('data-maximise'));}));
  // item -> session conversion, and backing out of one already in flight
  el.querySelectorAll('[data-convert]').forEach(b=>b.addEventListener('click',ev=>{ev.stopPropagation();convertItem(b.getAttribute('data-convert'));}));
  el.querySelectorAll('[data-cancel-convert]').forEach(b=>b.addEventListener('click',ev=>{ev.stopPropagation();cancelConvert(b.getAttribute('data-cancel-convert'));}));
  // tag controls (+ button, picker, untag) are available in both view and edit modes
  el.querySelectorAll('[data-addtag]').forEach(b=>b.addEventListener('click',ev=>{ev.stopPropagation();tagPickerOpen=s.id;renderCards();}));
  wireTagCombo(el, s.id, 'ed-tagcombo');
  el.querySelectorAll('[data-untag]').forEach(x=>x.addEventListener('click',ev=>{ev.stopPropagation();untag(s.id,x.getAttribute('data-untag'));}));
  // right-click a tag chip to park or unpark it, open card or not
  el.querySelectorAll('[data-park-tag]').forEach(x=>x.addEventListener('contextmenu',ev=>{ev.preventDefault();ev.stopPropagation();toggleParkedTag(s.id,x.getAttribute('data-park-tag'));}));
  if(!isOpen(s.id)) return;
  // Both fields swap between read-only and editable without a board render, so they
  // wire themselves (and re-wire themselves after each swap).
  wireCardField(el, s, F_DESC, 'ed-desc');
  wireCardField(el, s, F_NOTES, 'ed-notes');
}
// One of the open card's two fields — the same read-then-edit pair as the maximised
// card's status note, and the same reason for not re-rendering the card to switch.
function wireCardField(el, s, f, id){
  wireField(el, f, s, id, (edit,caret)=>{
    cardEditing[f.state] = edit ? s.id : null;
    swapField(el, f, cardOf(s.id), edit, id, ()=>wireCardField(el,s,f,id));
    if(edit) focusField(el.querySelector('#'+id), caret);
  });
  // The summary notes also take pictures, pasted into the editor or dropped on
  // either face (see wireNotesImages).
  if(f===F_NOTES) wireNotesImages(el.querySelector('.'+f.edit+',.'+f.view), el.querySelector('#'+id), s.id);
}
