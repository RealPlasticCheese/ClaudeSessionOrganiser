// Claude Session Organiser — the board script, part 5 of 14: non-Claude items, sorting, and the recent / type / project filters.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- item -> session conversion --------------------------------------------
// Turning an item card into a real Claude session takes two steps, because a new
// session exists nowhere until its first prompt is sent: "Convert" only opens a
// blank VS Code session (exactly what the New session button does) and flags the
// card as *awaiting*. The card keeps its column, tags and notes on the board
// while it waits. When a session the board has never seen before turns up on
// disk, applySessions() hands the scan to adoptPendingSessions(), which moves the
// item's content onto that session's card and drops the item. The item's title is
// written onto the session too (the same custom-title append the rename button
// uses), so the board reads the same before and after.
//
// The set of session ids known at click time is persisted on the card, so a
// conversion survives a restart while the user is still deciding what to type.
// It expires after CONVERT_TTL_MS: a forgotten conversion must not silently
// swallow some unrelated session started days later.
const CONVERT_TTL_MS = 12*60*60*1000;   // 12 hours
const CONVERT_SKEW_MS = 5*60*1000;      // tolerance on file timestamps vs the click
function isAwaiting(id){ const c=store.cards[id]; return !!(c && c.nonClaude && c.pendingSessionSince); }
function stamp(v){ const t=Date.parse(v||''); return isNaN(t) ? 0 : t; }
// Convert (or, on an already-waiting card, cancel the wait).
function convertItem(id){
  const c=ensureCard(id);
  if(!c.nonClaude) return;                      // sessions are already sessions
  if(c.pendingSessionSince){ cancelConvert(id); return; }
  c.pendingSessionSince=new Date().toISOString();
  c.pendingSessionKnown=sessions.map(x=>x.id);  // the baseline to diff against
  send(MSG.newVsCodeSession);
  touch(id); save(); renderAll(true);
}
function cancelConvert(id){
  const c=store.cards[id]; if(!c) return;
  delete c.pendingSessionSince; delete c.pendingSessionKnown;
  save(); renderAll(true);
}
// Match awaiting items against the sessions in `list` that were not on disk when
// Convert was clicked. Returns true if the store changed (so the caller saves).
function adoptPendingSessions(list){
  const {stale, pairs}=planAdoptions(list);
  // A stale wait — a blank session was opened and never typed into — just ends.
  stale.forEach(id=>{ const c=store.cards[id]; delete c.pendingSessionSince; delete c.pendingSessionKnown; });
  pairs.forEach(([id, s])=>adoptSession(id, s));
  return stale.length>0 || pairs.length>0;
}
// What adoptPendingSessions would do with `list`, without doing it: the waits too
// old to keep (`stale`), and each item that adopts, paired with its session
// (`pairs`, as [itemId, session]). onSessions asks it too, to let in a scan it would
// otherwise hold (see holdScan). Conversions are served oldest-first and each claims
// the earliest new session it can, so two conversions started in order adopt in that
// same order.
function planAdoptions(list){
  const stale=[], pairs=[];
  const waiting=Object.keys(store.cards).filter(isAwaiting)
    .sort((a,b)=>stamp(store.cards[a].pendingSessionSince)-stamp(store.cards[b].pendingSessionSince));
  const now=Date.now();
  const claimed=new Set();
  waiting.forEach(id=>{
    const c=store.cards[id];
    if(now-stamp(c.pendingSessionSince) > CONVERT_TTL_MS){ stale.push(id); return; }
    const baseline=new Set(c.pendingSessionKnown||[]);
    const since=stamp(c.pendingSessionSince);
    // A candidate is on disk now, was not in the baseline, has not been claimed by
    // another conversion in this same pass, and carries no card with content of
    // its own (so an adoption can never clobber an existing session's notes). The timestamp guard
    // keeps an old file that merely became visible late — a restored backup, a
    // changed sessions folder — from being mistaken for the new session.
    const cand=list.filter(x=>
        !baseline.has(x.id) && !claimed.has(x.id) && !hasUserContent(store.cards[x.id]) &&
        stamp(x.modifiedUtc||x.latestActivityUtc) >= since-CONVERT_SKEW_MS)
      .sort((a,b)=>stamp(a.modifiedUtc)-stamp(b.modifiedUtc));
    if(!cand.length) return;                    // still waiting — try again next scan
    claimed.add(cand[0].id);
    pairs.push([id, cand[0]]);
  });
  return {stale, pairs};
}
// Move everything the item card carried onto the session that replaces it, then
// delete the item. `s` is the live session object from the current scan, so the
// optimistic title update lands on the board without waiting for a re-scan.
function adoptSession(itemId, s){
  const it=store.cards[itemId];
  const c=ensureCard(s.id);
  c.bucket=it.bucket; c.tags=(it.tags||[]).slice();
  c.description=it.description||''; c.notes=it.notes||'';
  c.hidden=!!it.hidden; if(it.hiddenUtc) c.hiddenUtc=it.hiddenUtc;
  c.order=it.order; c.nonClaude=false; c.title='';
  c.lastEditedUtc=new Date().toISOString();
  delete store.cards[itemId];
  invalidateHay(s.id); invalidateHay(itemId);
  // The session's own title is whatever Claude derived from the first prompt; the
  // item's title is what the user decided this work is called, so it wins — pushed
  // into the .jsonl exactly the way the rename button does it.
  const title=(it.title||'').replace(/[\r\n]+/g,' ').trim();
  if(title){ s.title=title; send(MSG.renameSession,{id:s.id,title}); }
  // It was just opened in VS Code, so it belongs at the head of the </> history.
  recordVsCodeOpen(s.id);
  if(openId===itemId) openId=s.id;
  if(maxId===itemId){
    maxId=s.id;
    // The maximised card redraws as the session, with its notes scrolled where they are now.
    const notes=document.getElementById('mx-notes')||document.getElementById('mx-notes-view');
    if(notes) mxNotesScroll=notes.scrollTop;
  }
  if(titleEditId===itemId) titleEditId=null;
  if(newItemPins.ids.delete(itemId)) newItemPins.ids.add(s.id);   // a new item still held on screen stays held as its session
  scrollToCardId=s.id;   // the replacement may sort to a different spot in the column
}

// ---- sorting ----
// Three modes: 'claude' (latest activity timestamp), 'edited' (card last-edited
// stamp), 'user' (manual drag order persisted per card). Asc/Desc apply to the
// two timestamp modes only — 'user' always uses the stored order verbatim.
// Parsed timestamps, cached on the objects they come from (keys starting with
// "_" are stripped before the store is sent to the host, see send()). Date.parse
// in the sort and filter loops was a measurable share of every render.
function activityMs(s){
  if(s._msKey!==s.latestActivityUtc){ s._msKey=s.latestActivityUtc; s._ms=s.latestActivityUtc ? Date.parse(s.latestActivityUtc) : NaN; }
  return s._ms;
}
function editedMs(c){
  if(!c.lastEditedUtc) return NaN;
  if(c._edKey!==c.lastEditedUtc){ c._edKey=c.lastEditedUtc; c._editedMs=Date.parse(c.lastEditedUtc); }
  return c._editedMs;
}
function sortKey(s, mode){
  if(mode==='tokens') return (s.usage && s.usage.outputTokens) || 0;
  if(mode==='edited'){ const t=editedMs(cardOf(s.id)); return isNaN(t) ? 0 : t; }
  const t=activityMs(s); return isNaN(t) ? 0 : t;
}
function sortCards(list){
  const mode=store.sortMode||'claude';
  if(mode==='user'){
    // Stable sort by the persisted order; ties keep their incoming (claude-desc) order.
    return list.slice().sort((a,b)=>(cardOf(a.id).order??0)-(cardOf(b.id).order??0));
  }
  const dir=(store.sortDir||'desc')==='asc' ? 1 : -1;
  return list.slice().sort((a,b)=>{
    const ka=sortKey(a,mode), kb=sortKey(b,mode);
    return ka===kb ? 0 : (ka-kb)*dir;
  });
}
function setSortMode(m){
  store.sortMode=m;
  if(m==='user') ensureUserOrder();   // seed any unordered cards from current order
  save(); updateSortUI(); render(); renderHidden();
}
function setSortDir(d){
  if((store.sortMode||'claude')==='user') return;   // no effect in user mode
  store.sortDir=d; save(); updateSortUI(); render(); renderHidden();
}
function updateSortUI(){
  const mode=store.sortMode||'claude', dir=store.sortDir||'desc';
  const sel=document.getElementById('sortmode'); if(sel) sel.value=mode;
  const asc=document.getElementById('sortasc'), desc=document.getElementById('sortdesc');
  if(asc) asc.classList.toggle('active', dir==='asc');
  if(desc) desc.classList.toggle('active', dir==='desc');
  const dirCtl=document.getElementById('sortdir');
  if(dirCtl) dirCtl.classList.toggle('disabled', mode==='user');
}
// ---- recent-open filter ----
// Narrows the board to the last N sessions resumed in VS Code (the <n/> badges),
// plus every card never resumed from the board at all — a session that turned up
// while the board was closed, or an item — so new work doesn't vanish while the
// filter is on. (One started while it was open is already <1/>: recordNewSessions.)
// 0 = off. Combines with the tag/day filters and search.
//
// N is one of two sizes the user sets (☰ → Recent filter sizes…), kept in
// store.recentOpenSizes: whole numbers from 1 to VSCODE_MRU_MAX, the two different,
// smaller first — the left-hand button.
const RECENT_SIZES_DEFAULT=[5,10];
function validRecentSizes(v){
  return Array.isArray(v) && v.length===2
      && v.every(n=>Number.isInteger(n) && n>=1 && n<=VSCODE_MRU_MAX) && v[0]<v[1];
}
// The pair in force, defensive about a store normaliseStore hasn't seen yet.
function recentSizes(){
  const v=store && store.recentOpenSizes;
  return validRecentSizes(v) ? v : RECENT_SIZES_DEFAULT;
}
function setRecentFilter(n){
  store.recentOpenFilter = (store.recentOpenFilter===n) ? 0 : n;   // click the active one to clear
  save(); updateRecentFilterUI(); render(); renderHidden(); renderDayFilter();
}
// Put in a new pair, in either order. The lit button stays lit: a filter on the
// old larger size moves to the new larger size, rather than dropping to Off.
// Returns false, changing nothing, for a pair that isn't valid.
function setRecentSizes(a,b){
  const next=[a,b].sort((x,y)=>x-y);
  if(!validRecentSizes(next)) return false;
  const was=recentSizes().indexOf(store.recentOpenFilter);
  store.recentOpenSizes=next;
  if(was>=0) store.recentOpenFilter=next[was];
  save(); updateRecentFilterUI(); render(); renderHidden(); renderDayFilter();
  return true;
}
function recentBtnTitle(k){
  return (k===1 ? 'Only the session resumed most recently in VS Code (<1/>)'
                : `Only the last ${k} sessions resumed in VS Code (<1/>..<${k}/>)`)
       + ', and the cards never resumed from here';
}
function updateRecentFilterUI(){
  const n=store.recentOpenFilter||0, [small,large]=recentSizes();
  const off=document.getElementById('recoff');
  if(off) off.classList.toggle('active', n===0);
  [['recsmall',small],['reclarge',large]].forEach(([id,k])=>{
    const b=document.getElementById(id); if(!b) return;
    b.textContent=String(k);
    b.title=recentBtnTitle(k)+' — right-click to change the number';
    b.classList.toggle('active', n===k);
  });
}
// A button's size, read at click time — the markup carries no number of its own.
function setRecentFilterAt(i){ setRecentFilter(recentSizes()[i]); }

// ---- right-click a size button to retype it in place ----
// The quick road to what the dialog below does for one number: the button hides
// behind a small box holding its size, selected. Enter or a click away applies it
// alongside the other button's size (setRecentSizes sorts the pair, so typing past
// the larger one swaps the buttons); Escape backs out. A size the pair can't take
// marks the box and keeps it open on Enter, and is dropped on a click away.
let recentInlineEdit=null;
function beginRecentSizeEdit(i,ev){
  if(ev) ev.preventDefault();
  if(recentInlineEdit) return;
  const btn=document.getElementById(i===0 ? 'recsmall' : 'reclarge'); if(!btn) return;
  const other=recentSizes()[1-i];
  const input=document.createElement('input');
  input.type='text'; input.inputMode='numeric'; input.maxLength=2;
  input.className='segedit';
  input.value=String(recentSizes()[i]);
  input.setAttribute('aria-label', i===0 ? 'Smaller Recent size' : 'Larger Recent size');
  input.title=`A whole number from 1 to ${VSCODE_MRU_MAX}, not ${other}. Enter applies, Escape cancels.`;
  let done=false;
  const finish=apply=>{
    if(done) return;
    const v=Number((input.value||'').trim());
    if(apply && recentSizesError(v,other)) return false;
    done=true; recentInlineEdit=null; editorFocused=false;
    input.remove(); btn.style.display='';
    if(apply) setRecentSizes(v,other);
    flushPending();
    return true;
  };
  input.addEventListener('input',()=>{
    input.value=input.value.replace(/\D/g,'');
    input.classList.toggle('bad', !!recentSizesError(Number(input.value||'x'),other));
  });
  input.addEventListener('keydown',e=>{
    if(e.key==='Enter'){ e.preventDefault(); if(finish(true)===false) input.classList.add('bad'); }
    else if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  input.addEventListener('blur',()=>{ if(finish(true)===false) finish(false); });
  recentInlineEdit={i,input};
  editorFocused=true;
  btn.style.display='none';
  btn.parentNode.insertBefore(input,btn);
  input.focus(); input.select();
}

// ---- the Recent filter sizes dialog ----
// Opened from the ☰ menu. Two number boxes, in either order; OK stays disabled,
// with the reason underneath, until the pair is one setRecentSizes will take.
// Reset only fills the boxes with the defaults — nothing changes until OK.
let recentSizesPrev=null;
function recentSizesOpen(){ const m=document.getElementById('recentSizesModal'); return !!m && m.style.display==='flex'; }
// What's wrong with the pair in the boxes, or '' when there's nothing.
function recentSizesError(a,b){
  const ok=n=>Number.isInteger(n) && n>=1 && n<=VSCODE_MRU_MAX;
  if(!ok(a) || !ok(b)) return `Each size is a whole number from 1 to ${VSCODE_MRU_MAX}.`;
  if(a===b) return 'The two sizes must differ.';
  return '';
}
function recentSizesInputs(){
  const num=id=>{ const v=(document.getElementById(id).value||'').trim(); return v==='' ? NaN : Number(v); };
  return [num('recentSizeA'), num('recentSizeB')];
}
function checkRecentSizes(){
  const err=recentSizesError(...recentSizesInputs());
  document.getElementById('recentSizesErr').textContent=err;
  document.getElementById('recentSizesOk').disabled=!!err;
  return !err;
}
function fillRecentSizes([a,b]){
  document.getElementById('recentSizeA').value=String(a);
  document.getElementById('recentSizeB').value=String(b);
  checkRecentSizes();
}
function openRecentSizes(){
  const m=document.getElementById('recentSizesModal'); if(!m) return;
  recentSizesPrev=document.activeElement;
  const [d0,d1]=RECENT_SIZES_DEFAULT;
  document.getElementById('recentSizesHint').textContent=
    `The two numbers the toolbar's Recent buttons offer — each one narrows the board to the last that many sessions you resumed in VS Code, plus the cards you have never resumed from here. Whole numbers from 1 to ${VSCODE_MRU_MAX}, in either order: the smaller becomes the left-hand button.`;
  ['recentSizeA','recentSizeB'].forEach(id=>document.getElementById(id).max=String(VSCODE_MRU_MAX));
  const reset=document.getElementById('recentSizesReset');
  reset.textContent=`Reset to ${d0} / ${d1}`;
  reset.title=`Put the default sizes, ${d0} and ${d1}, in the boxes (OK applies them)`;
  fillRecentSizes(recentSizes());
  m.style.display='flex';
  setTimeout(()=>{ const a=document.getElementById('recentSizeA'); if(a){ a.focus(); a.select(); } },0);
}
function closeRecentSizes(){
  const m=document.getElementById('recentSizesModal'); if(!m) return;
  m.style.display='none';
  if(recentSizesPrev && recentSizesPrev.focus){ try{ recentSizesPrev.focus(); }catch(_){} }
  recentSizesPrev=null;
  flushPending();
}
// OK: the dialog goes first, so the render setRecentSizes asks for isn't held
// behind it.
function confirmRecentSizes(){
  if(!checkRecentSizes()) return;
  const [a,b]=recentSizesInputs();
  closeRecentSizes();
  setRecentSizes(a,b);
}
// Does this session fall inside the active recent-open window? Off → always true.
// A card with no badge is in when it was never resumed from the board, out when
// it was and has since dropped off the end of the history.
function inRecentOpen(s){
  const n=store.recentOpenFilter||0;
  if(!n) return true;
  const seq=vsCodeSeq(s.id);
  return seq ? seq<=n : !cardOf(s.id).vsCodeOpened;
}

// ---- type filter ----
// Narrows the board (and the Hidden panel, the day-filter counts and the report)
// to one kind of card: 'all' = both, 'items' = the non-Claude items you added by
// hand, 'sessions' = the Claude sessions read from disk. Combines with the
// tag/day/recent filters and search. Persisted, like the recent-open window.
const TYPE_FILTERS=['all','items','sessions'];
// The active mode, defensive about an old or hand-edited store.
function typeFilterMode(){
  const v=store && store.typeFilter;
  return TYPE_FILTERS.includes(v) ? v : 'all';
}
function setTypeFilter(v){
  if(!TYPE_FILTERS.includes(v)) v='all';
  store.typeFilter = (typeFilterMode()===v) ? 'all' : v;   // click the active one to clear
  save(); updateTypeFilterUI(); render(); renderHidden(); renderDayFilter();
}
function updateTypeFilterUI(){
  const v=typeFilterMode();
  [['typeall','all'],['typeitems','items'],['typesessions','sessions']].forEach(([id,key])=>{
    const b=document.getElementById(id);
    if(b) b.classList.toggle('active', v===key);
  });
}
// Does this card's kind pass the type filter? 'all' → always true.
// ---- the Project filter ----
// One folder per Claude Code project, so "project" is which watched folder a
// session was found under. Shown only with two or more folders; a non-Claude item
// belongs to no folder and always passes, and so does an orphan (the Hidden panel's
// Gone views), whose folder went with its file.
function projectCounts(){ const m=new Map(); for(const s of sessions){ if(cardOf(s.id).deleted) continue; m.set(s.root, (m.get(s.root)||0)+1); } return m; }
function inProjectFilter(s){ return !projectFilter || isNonClaude(s.id) || !!s.orphan || s.root===projectFilter; }
function setProjectFilter(r){ projectFilter = (r && sessionRoots.includes(r)) ? r : ''; renderAll(); }
function renderProjectFilter(){
  const wrap=document.getElementById('projectctl'), seg=document.getElementById('projectfilter');
  if(!wrap||!seg) return;
  if(sessionRoots.length<2){ projectFilter=''; wrap.style.display='none'; seg.innerHTML=''; return; }
  wrap.style.display='';
  const counts=projectCounts();
  const btn=(r,label,title)=>`<button class="segbtn${projectFilter===r?' active':''}" data-project="${esc(r)}" title="${esc(title)}">${esc(label)}</button>`;
  seg.innerHTML = btn('', 'All', 'Every watched folder')
    + sessionRoots.map(r=>{ const n=counts.get(r)||0; return btn(r, leafOf(r), `${r}\n${n} session${n===1?'':'s'}`); }).join('');
  seg.querySelectorAll('[data-project]').forEach(b=>b.onclick=()=>setProjectFilter(b.getAttribute('data-project')));
}
function inTypeFilter(s){
  const v=typeFilterMode();
  if(v==='all') return true;
  return isNonClaude(s.id) ? v==='items' : v==='sessions';
}
// ---- the Live filter ----
// Narrows the board by what each session is doing in Claude Code right now:
// 'busy' the ones Claude is working in (the cards wearing the spinner), 'idle'
// the ones open where Claude has finished its turn (the tick), 'waiting' the ones
// where Claude is stopped until you answer something (needs you: the bubble with
// a "!"), 'closed' the ones no Claude Code process holds (no icon). Items and gone
// cards pass none of them: no process can hold either. Runtime-only, unlike Type
// and Recent beside it: what it shows changes by itself, so a board that opened on
// yesterday's "busy" would show something nobody asked for.
const LIVE_FILTERS=['busy','idle','waiting','closed'];
// The button a card answers to, or '' for none: an item or a gone card. Every
// session answers to one — a status the board doesn't know goes with 'waiting'
// (see liveStateOfEntry), so an open session can't fall between the buttons.
function liveFilterKey(s){
  if(s.orphan || isNonClaude(s.id)) return '';
  return liveSessions.has(s.id) ? liveStateOf(s.id) : 'closed';
}
function inLiveFilter(s){ return !liveFilter.size || liveFilter.has(liveFilterKey(s)); }
// Click a button to show just its cards, the only lit one (or Off) to stop
// filtering. Ctrl+click adds a button to the lit ones or takes it out, as on the
// day buttons, so ✓ and ⊘ together show every session Claude has finished with or closed.
function setLiveFilter(v, ev){
  if(!LIVE_FILTERS.includes(v)) liveFilter=new Set();
  else if(ev && (ev.ctrlKey || ev.metaKey)){
    const next=new Set(liveFilter);
    if(next.has(v)) next.delete(v); else next.add(v);
    liveFilter=next;
  }
  else liveFilter = (liveFilter.size===1 && liveFilter.has(v)) ? new Set() : new Set([v]);
  updateLiveFilterUI(); render(); renderHidden(); renderDayFilter(false);
}
const LIVE_BUTTONS=[['livebusy','busy'],['liveidle','idle'],['livewaiting','waiting'],['liveclosed','closed']];
function updateLiveFilterUI(){
  [['liveoff',''], ...LIVE_BUTTONS].forEach(([id,key])=>{
    const b=document.getElementById(id);
    if(b) b.classList.toggle('active', key ? liveFilter.has(key) : !liveFilter.size);
  });
}
// The "(N)" after each icon: how many cards that button would show, as the other
// filters stand. dayFilterCounts counts them alongside the day buttons, and
// renderDayFilter hands them here. The icons carry their names in aria-label, which
// a screen reader reads instead of the button's content, so the count goes in it too.
const LIVE_LABELS={busy:'Claude working', idle:'Finished its turn', waiting:'Needs you', closed:'Closed'};
function paintLiveCounts(n){
  LIVE_BUTTONS.forEach(([id,key])=>{
    const b=document.getElementById(id); if(!b) return;
    const cnt=b.querySelector('.live-n'); if(cnt) cnt.textContent=`(${n[key]})`;
    b.setAttribute('aria-label', `${LIVE_LABELS[key]} (${n[key]})`);
  });
}
// What's running, from the host: whenever it changes, and once after the opening
// state. The icons are set in place. Under the filter a session starting or
// finishing moves its card into or out of view, so the board is drawn again;
// otherwise only the counts move, the Live buttons' own among them.
function onLive(p){
  const before=liveSessions;
  liveSessions=new Map(((p && p.sessions)||[]).filter(x=>x && x.id).map(x=>[x.id, {status:x.status, sinceUtc:x.sinceUtc||null, waitingFor:x.waitingFor||null}]));
  paintLiveIcons();
  if(liveFilter.size && liveFilterMoved(before, liveSessions)) redrawForLive();
  else renderDayFilter(false);
}
// Does any session now pass the filter where it didn't, or the other way round?
// Only ids in one map or the other can have moved: one in neither was closed and is.
// Each is compared by the button it answers to, not its raw status, so a status the
// board doesn't know moves in and out of 'waiting' like 'waiting' itself.
function liveFilterMoved(before, after){
  const state=(m,id)=>m.has(id) ? liveStateOfEntry(m.get(id)) : 'closed';
  for(const id of new Set([...before.keys(), ...after.keys()]))
    if(liveFilter.has(state(before,id))!==liveFilter.has(state(after,id))) return true;
  return false;
}
// Not under the pointer while you're busy with the board — a drag, an open card,
// a menu: whatever holds a scan holds this too, and flushPending catches it up.
function redrawForLive(){
  if(paused()){ liveRedrawOwed=true; return; }
  renderAll();
}
// Give every not-yet-ordered card an explicit position so manual drags have a
// stable baseline. New cards are appended after existing ordered ones, newest
// (by Claude timestamp) first. Only writes — and only saves — if something was
// missing, so it's cheap to call on every render in user mode.
function ensureUserOrder(){
  let changed=false;
  const items=allItems();
  store.buckets.forEach(b=>{
    const inB=items.filter(s=>{const c=cardOf(s.id); return !c.deleted && !c.hidden && c.bucket===b.id;});
    const missing=inB.filter(s=>typeof cardOf(s.id).order!=='number');
    if(!missing.length) return;
    const maxOrder=inB.reduce((m,s)=>{const o=cardOf(s.id).order; return (typeof o==='number'&&o>m)?o:m;},-1);
    missing.sort((a,b2)=>{
      const ta=a.latestActivityUtc?Date.parse(a.latestActivityUtc):0;
      const tb=b2.latestActivityUtc?Date.parse(b2.latestActivityUtc):0;
      return tb-ta;   // newest first, mirroring the default Claude-timestamp order
    });
    let next=maxOrder+1;
    missing.forEach(s=>{ensureCard(s.id).order=next++; changed=true;});
  });
  if(changed) save();
}
// Reorder for a hand drag in user mode. Moves the card into bucketId (if it
// changed columns) and renumbers that bucket so the dragged card lands just
// before beforeId (null = drop at the end). Renumbering spans the whole bucket,
// not just visible cards, so an active tag filter can't scramble hidden ones.
function reorderDrop(bucketId, draggedId, beforeId){
  if(draggedId===beforeId) return;
  const dc=ensureCard(draggedId);
  const oldBucket=dc.bucket;
  const before=snapCard(draggedId);
  pushUndo(oldBucket!==bucketId ? `Moved to '${bucketName(bucketId)}'` : 'Card reordered', ()=>restoreCardSnap(draggedId,before), oldBucket===bucketId);
  dc.bucket=bucketId;
  const inB=allItems().filter(s=>{const c=cardOf(s.id); return !c.deleted && !c.hidden && c.bucket===bucketId;});
  inB.sort((a,b)=>(cardOf(a.id).order??0)-(cardOf(b.id).order??0));
  const ids=inB.map(s=>s.id).filter(id=>id!==draggedId);
  let idx = beforeId ? ids.indexOf(beforeId) : ids.length;
  if(idx<0) idx=ids.length;
  ids.splice(idx,0,draggedId);
  ids.forEach((id,i)=>ensureCard(id).order=i);
  if(oldBucket!==bucketId) touch(draggedId);   // matches moveCard: only column changes count as edits
  save(); render(); renderDayFilter();
}
// While dragging in user mode: find the card the pointer is hovering above, so
// we can drop *before* it. Returns null when past every card (= append).
// In a laned bucket x picks the lane and y the position within it. Running off the
// bottom of one lane resolves to "before the first card of the next lane" — under
// the column-major fill that's the same slot in the flat sorted sequence, so the
// gap below a lane isn't a dead zone.
function dropTarget(cardsEl, x, y){
  const lanes=[...cardsEl.querySelectorAll('.lane')];
  const scope=lanes.length ? laneAt(lanes, x) : cardsEl;
  for(const el of scope.querySelectorAll('.card:not(.dragging)')){
    const box=el.getBoundingClientRect();
    if(y < box.top + box.height/2) return el;
  }
  for(let k=lanes.indexOf(scope)+1; k<lanes.length; k++){
    const first=lanes[k].querySelector('.card:not(.dragging)');
    if(first) return first;
  }
  return null;
}
// The lane under x — or the nearest one when the pointer is in a lane gap, in the
// column padding, or past the last lane.
function laneAt(lanes, x){
  let best=lanes[0], bd=Infinity;
  for(const l of lanes){
    const r=l.getBoundingClientRect();
    if(x>=r.left && x<=r.right) return l;
    const d = x<r.left ? r.left-x : x-r.right;
    if(d<bd){ bd=d; best=l; }
  }
  return best;
}
function clearDropMarks(){
  document.querySelectorAll('.drop-before,.drop-after').forEach(el=>el.classList.remove('drop-before','drop-after'));
}
function markDrop(cardsEl, beforeEl){
  clearDropMarks();
  if(beforeEl){ beforeEl.classList.add('drop-before'); return; }
  // Appending — mark the last card in the flat sequence. DOM order is the fill
  // order, so that's simply the last card, laned or not (:last-child wouldn't do:
  // in a laned bucket the last children are the lanes).
  const all=cardsEl.querySelectorAll('.card:not(.dragging)');
  if(all.length) all[all.length-1].classList.add('drop-after');
}
