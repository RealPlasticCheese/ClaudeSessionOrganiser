// Claude Session Organiser — the board script, part 14 of 14: the hidden view, find in files and the standalone demo.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- hidden view ----
// The panel draws one of three views (hiddenView), picked from the switch in its
// heading:
//   'hidden'     — hidden cards whose session is on disk, and hidden non-Claude items:
//                  the panel as it always was;
//   'gone'       — orphans (see orphanItems) that aren't hidden. The board is drawn
//                  from the disk scan, so these are on no column: this is the only
//                  place they are on screen;
//   'gonehidden' — orphans that are hidden.
// A card is in one view at most, and a card flagged deleted is in none (Maintenance
// lists those), so the three counts add up to what the panel can show.
const HIDDEN_VIEWS=['hidden','gone','gonehidden'];
const HIDDEN_VIEW_LABELS={hidden:'Hidden', gone:'Gone from disk', gonehidden:'Gone, hidden'};
const HIDDEN_VIEW_TIPS={
  hidden:'Hidden cards whose session is still on disk, and hidden non-Claude items',
  gone:'Cards whose session file is in no watched folder, and which aren’t hidden — they’re on no column, so this is the only place they show',
  gonehidden:'Hidden cards whose session file is in no watched folder',
};
function hiddenSessions(){ return allItems().filter(s=>{ const c=cardOf(s.id); return c.hidden && !c.deleted; }); }
function goneSessions(hidden){ return orphanItems().filter(s=>{ const c=cardOf(s.id); return !c.deleted && c.hidden===hidden; }); }
function viewSessions(v){ return v==='gone' ? goneSessions(false) : v==='gonehidden' ? goneSessions(true) : hiddenSessions(); }
// Hidden cards are on screen only while the panel is open on the Hidden view — the
// rule the tag and day counts, the oldest-badge highlight and the board report follow.
function hiddenCardsShown(){ return showHidden && hiddenView==='hidden'; }
// The orphans the panel is drawing, filters aside, for the counts that take in what
// is on screen. Empty unless it is open on one of the Gone views.
function goneCardsShown(){ return showHidden && hiddenView!=='hidden' ? viewSessions(hiddenView) : []; }
// Switch the panel's view. The board renders too: which hidden cards are on screen
// moves the oldest-badge highlight and the tag and day counts (see toggleHiddenView).
function setHiddenView(v){
  if(!HIDDEN_VIEWS.includes(v) || v===hiddenView) return;
  hiddenView=v;
  const panel=document.getElementById('hiddenPanel'); if(panel) panel.scrollTop=0;   // a new list starts at its top
  renderTagbar(); renderHidden(); render(); renderDayFilter(false);
}
// Open the panel on a view — Maintenance's Review button. (The eye button always
// opens it on Hidden: toggleHiddenView.)
function openHiddenView(v){
  hiddenView=HIDDEN_VIEWS.includes(v) ? v : 'hidden';
  showHidden=true;
  const panel=document.getElementById('hiddenPanel'); if(panel) panel.scrollTop=0;
  renderTagbar(); renderHidden(); render(); renderDayFilter(false);
}
// Hidden cards obey the same tag filter, day filter, recent-open window, type
// filter, code filter and search query as the board, so a filtered view stays
// consistent whether a card is on the board or tucked away in the Hidden panel.
function filterHiddenList(items){
  const q=(document.getElementById('search').value||'').toLowerCase();
  return items.filter(s=>{
    const c=cardOf(s.id);
    return passesBoardFilters(s,c,q) || keptIds.has(s.id);
  });
}
// force=true redraws even while a card text field holds focus — see renderAll.
function renderHidden(force){
  // The panel's cards carry editable fields now, so it has the board's deferral
  // problem too: rebuilding it under a focused textarea drops the caret and loses
  // the half-typed value. Deferred renders are replayed by flushRenders on blur.
  if(!force && editingTextField()){ pendingHidden=true; return; }
  pendingHidden=false;
  // The panel draws badges and timestamps too, and it redraws on its own (opening/
  // closing it, or changing its order) — so it recomputes rather than trusting the
  // board's values. Its cards join the pool, so opening it can move a highlight.
  updateKept();
  hiddenShown={filters:keptFilters, ids:new Set()};
  computeStaleMarkers();
  // Every view's list, and how many of each the filters let through: the switch in
  // the heading counts all three, the toolbar button the hidden ones.
  const lists={}, shown={};
  HIDDEN_VIEWS.forEach(v=>{ lists[v]=viewSessions(v); shown[v]=filterHiddenList(lists[v]); });
  // The filtered count is worked out whether or not the panel is open, because
  // the button label carries it: "12 (124)" = 12 of the 124 hidden cards match
  // the current filters. With nothing filtered out it stays the plain "(124)".
  const hAll=lists.hidden.length, hShown=shown.hidden.length;
  const hc=document.getElementById('hcount');
  hc.textContent = hShown===hAll ? '('+hAll+')' : hShown+' ('+hAll+')';
  hc.title = hShown===hAll
    ? hAll+' hidden session'+(hAll===1?'':'s')
    : hShown+' of '+hAll+' hidden sessions match the current filters';
  const panel=document.getElementById('hiddenPanel');
  if(!showHidden){ panel.style.display='none'; return; }
  panel.style.display='block';
  const all=lists[hiddenView], filtered=shown[hiddenView];
  const goneView = hiddenView!=='hidden';
  // Ordering here is the panel's own choice: either follow the board sort, or —
  // when the user picks it — order by when each card was hidden (newest first).
  // For cards hidden before HiddenUtc existed, fall back to the last-edited stamp
  // so they still slot into a sensible spot instead of sinking to the bottom. The
  // Gone view's cards were never hidden, so there it orders by last edited instead.
  const hiddenKey = hiddenView==='gone'
    ? c=>stamp(c.lastEditedUtc)
    : c=>{ const t=c.hiddenUtc||c.lastEditedUtc; return t ? Date.parse(t) : 0; };
  const hs=hiddenOrderRecent
    ? filtered.slice().sort((a,b)=>hiddenKey(cardOf(b.id))-hiddenKey(cardOf(a.id)))
    : sortCards(filtered);
  const recentLbl = hiddenView==='gone' ? 'Last edited' : 'Recently hidden';
  const orderCtl = all.length===0 ? '' :
    `<select id="hiddenorder" title="How this list is ordered (this panel only)" style="font-size:12px;">
       <option value="board"${hiddenOrderRecent?'':' selected'}>Board sort</option>
       <option value="recent"${hiddenOrderRecent?' selected':''}>${recentLbl}</option>
     </select>`;
  // The view switch: each button carries its count, as "n of total" while the
  // filters leave some of its cards out.
  const viewCtl = `<span class="segctl" role="group" aria-label="Which cards the panel shows">${HIDDEN_VIEWS.map(v=>{
      const a=lists[v].length, f=shown[v].length;
      const n = f===a ? `${a}` : `${f} of ${a}`;
      return `<button class="segbtn${hiddenView===v?' active':''}" data-hview="${v}" title="${esc(HIDDEN_VIEW_TIPS[v])}">${HIDDEN_VIEW_LABELS[v]} <span class="muted">${n}</span></button>`;
    }).join('')}</span>`;
  const closeBtn = `<button id="hiddenclose" title="Close hidden sessions" class="iconbtn-card"><svg class="ic" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>`;
  let h=`<div class="row hidhead"><strong style="font-size:13px;">Hidden sessions</strong>${viewCtl}<span style="margin-left:auto; display:flex; align-items:center; gap:8px;">${orderCtl}${closeBtn}</span></div>`;
  if(goneView && all.length) h+=`<div class="hint" style="margin:0 0 6px;">Their session files are in no watched folder, so there is nothing to resume or report on — each card shows what it still holds. <strong>Keep as item</strong> (the box with the up arrow) puts a card back in its column as a non-Claude item; <strong>Remove</strong> (the bin) takes it out of organiser.json, with a snapshot first. A session in a project folder you don’t watch comes back by itself with <em>Add all projects</em> (folders label).</div>`;
  const empty = {
    hidden: 'Nothing hidden. Use a card\'s crossed-out-eye button to tuck it away here.',
    gone: 'Nothing here — every card that isn’t hidden has its session on disk, or is a non-Claude item.',
    gonehidden: 'No hidden cards whose session has gone from disk.',
  };
  if(all.length===0){ h+=`<div class="muted" style="font-size:12px;">${empty[hiddenView]}</div>`; }
  else if(hs.length===0){ h+=`<div class="muted" style="font-size:12px;">${goneView ? 'No cards in this view match the current filter.' : 'No hidden sessions match the current filter.'}</div>`; }
  else {
    // The cards go in below — built by cardEl, so a card in this panel IS a board
    // card: same fields, same tags, same open-to-edit, same ⋯ menu. Only the three
    // differences cardEl's `hidden` flag makes set it apart (and, on an orphan, what
    // its missing transcript takes away — see cardEl).
    h+='<div class="row" id="hiddencards" style="gap:8px; align-items:stretch;"></div>';
  }
  // Emptying the panel collapses its scroll range and the browser clamps
  // scrollTop, so capture it before the rebuild and put it back after — opening a
  // card down the list shouldn't throw you back to the top of the panel.
  const keepY=panel.scrollTop;
  panel.innerHTML=h;
  const wrap=document.getElementById('hiddencards');
  // cardEl wires each card itself (wireCard), so the panel only has its own two
  // header controls left to hook up.
  if(wrap) hs.forEach(s=>wrap.appendChild(cardEl(s,true)));
  panel.scrollTop=keepY;
  const orderSel=document.getElementById('hiddenorder');
  if(orderSel) orderSel.onchange=()=>{ hiddenOrderRecent=orderSel.value==='recent'; renderHidden(); };
  const closeSel=document.getElementById('hiddenclose');
  if(closeSel) closeSel.onclick=()=>toggleHiddenView();
  panel.querySelectorAll('[data-hview]').forEach(b=>b.onclick=()=>setHiddenView(b.getAttribute('data-hview')));
}
// renderTagbar too: the chip counts take the panel's cards in only while it is open.
// Opening the panel on the Hidden view puts hidden cards on screen, so they join the
// contest for the oldest-badge highlight — which can move it off a board card (and
// closing it moves it back). Hence the board render alongside the panel's own.
// The eye button always opens the panel on the Hidden view, whichever view it was
// closed on: the Gone views have their own ways in (openHiddenView).
function toggleHiddenView(){
  showHidden=!showHidden;
  if(showHidden && hiddenView!=='hidden'){
    hiddenView='hidden';
    const panel=document.getElementById('hiddenPanel'); if(panel) panel.scrollTop=0;   // a new list starts at its top
  }
  renderTagbar(); renderHidden(); render(); renderDayFilter(false);
}

// ---- find in files ----
// The host does the file I/O; the UI decides scope and renders results. Scope =
// the real sessions (those with a .jsonl on disk) currently on the board: not
// deleted, not hidden (unless "Include hidden" is ticked), passing any active tag
// filter, and within the optional last-activity date range. Non-Claude items have
// no file, so they're never included.
let findOpener=null, forkOpener=null;
function openFindDialog(){
  const modal=document.getElementById('findModal');
  findOpener=document.activeElement;
  modal.style.display='flex';
  const q=document.getElementById('findQuery');
  // Seed from the toolbar search box if the find box is empty, as a convenience.
  const toolbar=(document.getElementById('search').value||'').trim();
  if(toolbar && !q.value) q.value=toolbar;
  q.focus(); q.select();
}
function closeFindDialog(){ document.getElementById('findModal').style.display='none'; if(findOpener && findOpener.focus){ try{ findOpener.focus(); }catch(_){} } findOpener=null; }
function clearFindDates(){ document.getElementById('findFrom').value=''; document.getElementById('findTo').value=''; }
// A datetime-local value is local wall-clock; Date.parse reads it as local time,
// which lines up with the absolute ms we compare it against. Blank → 0 (no bound).
function parseLocalDt(v){ if(!v) return 0; const t=Date.parse(v); return isNaN(t)?0:t; }
// The same predicates the board applies (see renderNow), so Find searches what is
// showing — plus hidden sessions if asked, and narrowed by the dialog's own date range.
function findCandidateIds(includeHidden, fromMs, toMs){
  const q=(document.getElementById('search').value||'').toLowerCase();
  return sessions.filter(s=>{
    const c=cardOf(s.id);
    if(c.deleted) return false;
    if(c.hidden && !includeHidden) return false;
    if(!passesBoardFilters(s,c,q)) return false;
    const t = s.latestActivityUtc ? Date.parse(s.latestActivityUtc)
            : (s.modifiedUtc ? Date.parse(s.modifiedUtc) : 0);
    if(fromMs && t < fromMs) return false;
    if(toMs && t > toMs) return false;
    return true;
  }).map(s=>s.id);
}
function runFind(){
  const summary=document.getElementById('findSummary');
  const box=document.getElementById('findResults');
  const query=document.getElementById('findQuery').value;
  if(!query.trim()){ summary.textContent='Type some text to search for.'; box.innerHTML=''; return; }
  const includeHidden=document.getElementById('findHidden').checked;
  const matchCase=document.getElementById('findMatchCase').checked;
  const regex=document.getElementById('findRegex').checked;
  const wholeWord=document.getElementById('findWholeWord').checked;
  const fromMs=parseLocalDt(document.getElementById('findFrom').value);
  const toMs=parseLocalDt(document.getElementById('findTo').value);
  const ids=findCandidateIds(includeHidden, fromMs, toMs);
  box.innerHTML='';
  if(!ids.length){ summary.textContent='No sessions in scope — adjust the filters and try again.'; return; }
  summary.textContent=`Searching ${ids.length} session${ids.length===1?'':'s'}…`;
  send(MSG.findInFiles,{query, ids, matchCase, regex, wholeWord});
}
function renderFindResults(p){
  const summary=document.getElementById('findSummary');
  const box=document.getElementById('findResults');
  const groups=p.groups||[];
  if(p.error){ summary.textContent=p.error; box.innerHTML=''; return; }
  if(!groups.length){
    summary.textContent=`No matches for “${p.query}” (searched ${p.filesSearched} file${p.filesSearched===1?'':'s'}).`;
    box.innerHTML=''; return;
  }
  summary.textContent=`${p.totalMatches} match${p.totalMatches===1?'':'es'} in ${groups.length} session${groups.length===1?'':'s'} (searched ${p.filesSearched} file${p.filesSearched===1?'':'s'})${p.capped?' — capped; narrow the query or the scope to see the rest':''}.`;
  // One button above the list for the whole list: every session here goes into
  // the Search sessions box at once (see runSidListSearch), so the board shows
  // just their cards. The ids ride on the attribute, pipe-joined — a GUID never
  // holds a pipe — so the markup says exactly what the click will do.
  const n=groups.length;
  const allLbl = n===1 ? 'Show this session on the board' : `Show all ${n} sessions on the board`;
  const allTip = `Close this view and put the session id${n===1?'':'s'} of ${n===1?'this session':'all '+n+' sessions listed here'} in the Search sessions box (| between ids means either), so the board shows just ${n===1?'its card':'their cards'}. Other filters are left alone.`
               + (p.capped ? ' The results were capped, so this covers the sessions found so far only.' : '');
  let h=`<div class="find-all-row"><button data-sid-search-all="${esc(groups.map(g=>g.id).join('|'))}" class="iconbtn-card find-all-btn" title="${esc(allTip)}" aria-label="${esc(allLbl)}">${menuIc('search')}${esc(allLbl)}</button></div>`;
  groups.forEach(g=>{
    const s=sessions.find(x=>x.id===g.id);
    const title=s?s.title:g.id;
    const copyBtn=copyTitleBtn(title);
    const searchBtn=sidSearchBtn(g.id);
    h+=`<div class="find-group"><div class="find-group-title"><span class="find-group-link" data-find-title="${esc(g.id)}" title="Resume this session in VS Code">${esc(title)}</span>${copyBtn}${searchBtn}<span class="hint">${g.matches.length}${g.truncated?'+':''} match${(g.matches.length===1&&!g.truncated)?'':'es'}</span></div>`;
    g.matches.forEach(m=>{
      const tLocal=formatFindTime(m.timestamp);
      const tCol=`<span class="find-time" title="${m.timestamp?esc('Record timestamp (local) — '+fullTimestamp(m.timestamp)):'No timestamp on this record'}">${tLocal?esc(tLocal):'—'}</span>`;
      const role=m.role||'raw';
      const roleTitle={you:'Your prompt',claude:"Claude's reply",tool:'A tool result',raw:'A raw transcript line'}[role]||role;
      h+=`<div class="find-match" data-fid="${esc(g.id)}" data-line="${m.line}" data-col="${m.col}" title="Open in VS Code at line ${m.line}">${tCol}<span class="find-line">${m.line}</span><span class="find-role" title="${esc(roleTitle)}">${esc(role)}</span><span class="find-snippet">${m.spans&&m.spans.length ? highlightSpans(m.snippet, m.spans) : highlightMatch(m.snippet, p.query)}</span></div>`;
    });
    h+='</div>';
  });
  box.innerHTML=h;
  box.querySelectorAll('.find-match').forEach(el=>el.addEventListener('click',()=>{
    send(MSG.openFileAtLine,{id:el.getAttribute('data-fid'), line:+el.getAttribute('data-line'), col:+el.getAttribute('data-col')});
  }));
  // clicking the group title resumes the session in VS Code, same as a card title
  box.querySelectorAll('[data-find-title]').forEach(t=>t.addEventListener('click',()=>{
    const id=t.getAttribute('data-find-title');
    recordVsCodeOpen(id); save();
    send(MSG.openVsCode,{id});
  }));
  // Search buttons: close the dialog and put the session's short id in the toolbar
  // search box so the board filters to that one session. Other filters are left
  // alone. The id and not the title, because a title is neither unique nor safe to
  // hand to the search box — one holding a pipe reads as the search's OR separator
  // — and it goes stale the moment the session is renamed.
  box.querySelectorAll('[data-sid-search]').forEach(b=>b.addEventListener('click',ev=>{
    ev.stopPropagation();
    runSidSearch(b.getAttribute('data-sid-search'));
  }));
  // The all-sessions button above the list: the same, for every id it carries.
  box.querySelectorAll('[data-sid-search-all]').forEach(b=>b.addEventListener('click',ev=>{
    ev.stopPropagation();
    runSidListSearch(b.getAttribute('data-sid-search-all').split('|'));
  }));
  // copy-title buttons, same clipboard + flash behaviour as the board cards
  box.querySelectorAll('[data-copy-title]').forEach(b=>b.addEventListener('click',async ev=>{
    ev.stopPropagation();
    copyFlash(b.getAttribute('data-copy-title'), b);
  }));
}
// Highlight the [start,length] spans the host matched — the only way to show
// what a regex hit, since the query text can't be searched for again.
function highlightSpans(snippet, spans){
  const sorted=(spans||[]).map(x=>[+x[0],+x[1]]).filter(([a,l])=>l>0 && a>=0 && a<snippet.length).sort((a,b)=>a[0]-b[0]);
  let out='', i=0;
  sorted.forEach(([a,l])=>{ if(a<i) return; out+=esc(snippet.slice(i,a))+'<span class="find-hit">'+esc(snippet.slice(a,a+l))+'</span>'; i=a+l; });
  return out+esc(snippet.slice(i));
}
// Wrap each occurrence of the query in the snippet for display. Honours the
// match-case toggle so the highlight tracks what the host actually matched.
function highlightMatch(snippet, query){
  if(!query) return esc(snippet);
  const mc=document.getElementById('findMatchCase').checked;
  const hay=mc?snippet:snippet.toLowerCase();
  const needle=mc?query:query.toLowerCase();
  if(!needle) return esc(snippet);
  let out='', i=0;
  while(true){
    const idx=hay.indexOf(needle, i);
    if(idx<0){ out+=esc(snippet.slice(i)); break; }
    out+=esc(snippet.slice(i, idx))+'<span class="find-hit">'+esc(snippet.slice(idx, idx+query.length))+'</span>';
    i=idx+query.length;
  }
  return out;
}

// ---- standalone demo (only when opened outside the app) ----
function demo(){
  store={autoRefresh:true,zoom:1,sortMode:'claude',sortDir:'desc',buckets:[{id:'b0',name:'Backlog'},{id:'b1',name:'To do'},{id:'b2',name:'In progress'},{id:'b3',name:'Follow up'},{id:'b4',name:'Done'}],tags:['Uploads','Search'],cards:{}};
  const now=Date.now();
  // Session 1 committed in two trees — a live worktree and the clone — and only
  // read across a third (the removed worktree), which correctly contributes no
  // row: the list shows branches the session committed on or created, nothing
  // else. The fourth tree is the case this exists for — a worktree cut this
  // morning, real work in it, nothing committed yet. Enough to style the
  // folder-git-2 button and its list here without the app.
  sessions=[
    {id:'1',title:'Fix sideways thumbnails for phone photos', modifiedUtc:new Date(now).toISOString(),
     trees:[
       {path:'C:\\build\\_wt\\api-412',name:'api-412',committedBranches:['fix/api-412-thumbnail-rotation-for-phone-photos'],createdBranches:[],repoRoot:'C:\\build\\MyApp.Api',isWorktree:true,live:true,records:236,
        branchCreated:{'fix/api-412-thumbnail-rotation-for-phone-photos':new Date(now - 6*86400*1000).toISOString()},
        commitDates:{'fix/api-412-thumbnail-rotation-for-phone-photos':new Date(now - 3*3600*1000).toISOString()}},
       {path:'C:\\build\\_worktrees\\upload-retry',name:'upload-retry',committedBranches:[],createdBranches:['feature/api-418-upload-retry-with-backoff'],repoRoot:'C:\\build\\MyApp.Api',isWorktree:true,live:true,records:54,
        branchCreated:{'feature/api-418-upload-retry-with-backoff':new Date(now - 5*3600*1000).toISOString()}},
       {path:'C:\\build\\_wt\\old-search',name:'old-search',committedBranches:[],createdBranches:[],repoRoot:null,isWorktree:true,live:false,records:41},
       {path:'C:\\build\\MyApp.Api',name:'MyApp.Api',committedBranches:['main'],createdBranches:[],repoRoot:'C:\\build\\MyApp.Api',isWorktree:false,live:true,records:162,
        commitDates:{'main':new Date(now - 9*86400*1000).toISOString()}},
     ]},
    {id:'2',title:'Find the build script',                     modifiedUtc:new Date(now - 4*3600*1000).toISOString()},
    {id:'3',title:'Tidy up the release checklist',             modifiedUtc:new Date(now - 2*86400*1000).toISOString()},
  ];
  store.cards['1']={bucket:'b2',tags:['Uploads'],description:'Rotation → fixed on upload',notes:'Check on staging.',hidden:false};
  normaliseStore();
  document.getElementById('auto').checked=true;
  updateZoomLabel();
  updateSortUI();
  updateRecentFilterUI();
  updateTypeFilterUI();
  applyTheme(); updateThemeUI();
  renderAll(); setStatus();
}
