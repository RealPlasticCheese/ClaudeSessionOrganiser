// Claude Session Organiser — the board script, part 4 of 14: zoom, board paging and theme.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- zoom ----
// The actual zoom lives on the WebView2 control (host-side), so the buttons just
// compute the next factor, update the label + persist it, then ask the host to
// apply it. Ctrl+/- and Ctrl+scroll travel the other way: the host echoes a
// 'zoom' message back and we land in the message handler above. Bounds mirror
// the host's clamp so the label never shows a value the host won't honour.
const ZOOM_MIN=0.5, ZOOM_MAX=3, ZOOM_STEP=0.1;
function setZoom(z){
  z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z*100)/100));
  store.zoom = z; updateZoomLabel(); save();
  send(MSG.setZoom,{factor:z});
}
function zoomStep(dir){ setZoom((store.zoom||1) + dir*ZOOM_STEP); }
function zoomReset(){ setZoom(1); }
// Pick the zoom that makes the whole board (all columns) span the viewport
// width — shrinking when columns overflow, enlarging when there's slack.
// We measure the real content extent from the columns' rects (first.left to
// last.right) rather than scrollWidth: scrollWidth clamps to clientWidth once
// content fits, which would kill the enlarge case. FIT_PAD covers the resize
// handle that overhangs the last column (right:-7px) plus a little air so the
// horizontal scrollbar never survives. Both measurements are at the current
// zoom, so avail/content is the relative scale; × the current factor gives the
// absolute target (one-shot — the column extent is zoom-independent).
const FIT_PAD=12;
function zoomFit(){
  const board=document.getElementById('board');
  if(!board) return;
  const cols=board.querySelectorAll('.stack');
  if(!cols.length) return;
  const cur=store.zoom||1;
  const left=cols[0].getBoundingClientRect().left;
  const right=cols[cols.length-1].getBoundingClientRect().right;
  const content=(right-left)+FIT_PAD, avail=board.clientWidth;
  if(content<=0 || avail<=0) return;
  setZoom(Math.floor(cur*(avail/content)*100)/100);
}
function updateZoomLabel(){
  const el=document.getElementById('zoomlbl');
  if(el) el.textContent = Math.round((store.zoom||1)*100)+'%';
}

// ---- board paging ----
// Past a handful of columns the horizontal scrollbar is the only way across the
// board, which is fiddly and gives no sense of pages. The four toolbar chevrons
// drive it instead: single = one column, double = one screenful.
// Every distance is measured off live rects at click time rather than from stored
// widths, which is what makes it zoom-aware for free — WebView2 zoom scales the
// CSS pixel, so board.clientWidth already shrinks as you zoom in and a "screenful"
// is however many columns are genuinely on screen right now (~6 at 100%, ~4 at
// 130%). The same live measurement absorbs column resizes, bucket adds/removes and
// window resizes without any bookkeeping.
// Every landing snaps to a stack's left edge, so a jump never parks a sliced
// column against the left rail.
const BOARD_GAP=12;   // keep in step with .board's gap

function boardNode(){ return document.getElementById('board'); }
// Each stack's left edge in the board's scroll-content coordinates (0 = far left
// of the board, regardless of where it's currently scrolled to).
function boardColLefts(){
  const b=boardNode(); if(!b) return [];
  const base=b.getBoundingClientRect().left - b.scrollLeft;
  return [...b.querySelectorAll('.stack')].map(s=>Math.round(s.getBoundingClientRect().left - base));
}
function boardMaxScroll(){
  const b=boardNode(); return b ? Math.max(0, b.scrollWidth - b.clientWidth) : 0;
}
// Instant, not smooth: a page jump crosses most of the board, and animating that
// distance reads as lag on a repeated press — you end up waiting on the scroll
// rather than driving it. Landing straight on the boundary keeps held/rapid
// presses one-to-one with columns travelled.
function scrollBoardTo(x){
  const b=boardNode(); if(!b) return;
  b.scrollLeft = Math.max(0, Math.min(boardMaxScroll(), Math.round(x)));
  updatePageBtns();
}
// One column per press: the next boundary in the direction of travel.
function stepBoard(dir){
  const b=boardNode(); if(!b) return;
  const lefts=boardColLefts(), at=b.scrollLeft;
  if(dir>0){
    const next=lefts.find(l=>l>at+1);
    scrollBoardTo(next===undefined ? boardMaxScroll() : next);
  }else{
    const prev=[...lefts].reverse().find(l=>l<at-1);
    scrollBoardTo(prev===undefined ? 0 : prev);
  }
}
// One screenful per press.
// Forward: the first column the right edge currently cuts off becomes the new
// left-hand column — nothing is skipped, and nothing arrives half-shown at the rail.
// Back: aim a full viewport left, then snap outward to the nearest column boundary
// at or after that point — travelling slightly less than a screen when the
// arithmetic doesn't divide evenly, rather than slicing the leading column.
function pageBoard(dir){
  const b=boardNode(); if(!b) return;
  const stacks=[...b.querySelectorAll('.stack')];
  if(!stacks.length) return;
  const at=b.scrollLeft, view=b.clientWidth, base=b.getBoundingClientRect().left - at;
  const lefts=stacks.map(s=>Math.round(s.getBoundingClientRect().left - base));
  if(dir>0){
    const edge=at+view;
    let target;
    for(let i=0;i<stacks.length;i++){
      const right=Math.round(stacks[i].getBoundingClientRect().right - base);
      // …and only ever forward, so a column wider than the viewport can't stall it.
      if(right>edge+1 && lefts[i]>at+1){ target=lefts[i]; break; }
    }
    scrollBoardTo(target===undefined ? boardMaxScroll() : target);
  }else{
    const behind=lefts.filter(l=>l<at-1);
    if(!behind.length){ scrollBoardTo(0); return; }
    const snap=behind.find(l=>l>=at-view);
    scrollBoardTo(snap===undefined ? behind[behind.length-1] : snap);
  }
}
// Extra scroll runway past the last column. Without it the board stops the moment
// the last column's right edge meets the viewport's, so the final bucket can only
// ever be read squeezed against the right rail — there's no way to bring it over
// to where you actually read cards. The spacer buys exactly enough room for that
// last column to travel to the left rail and no further: viewport minus the last
// column minus the gap in front of the spacer. It's only fitted when the columns
// genuinely overflow, so a board that already fits never grows a scrollbar.
function updateBoardRunway(){
  const b=boardNode(); if(!b) return;
  const stacks=[...b.querySelectorAll('.stack')];
  let sp=b.querySelector(':scope > .board-runway');
  if(!stacks.length){ if(sp) sp.remove(); updatePageBtns(); return; }
  if(!sp){
    sp=document.createElement('div');
    sp.className='board-runway';
    sp.setAttribute('aria-hidden','true');
  }
  if(b.lastElementChild!==sp) b.appendChild(sp);   // renderNow rebuilds the stacks; re-park it at the end
  const first=stacks[0].getBoundingClientRect(), last=stacks[stacks.length-1].getBoundingClientRect();
  const view=b.clientWidth;
  // Measured from the stacks alone, so the spacer's current width can't feed back in.
  const want = (last.right-first.left) > view ? Math.max(0, view - last.width - BOARD_GAP) : 0;
  // display:none rather than width:0 — a visible zero-width flex item would still
  // pull the 12px gap along with it and leave the board hanging 12px past its end.
  const vis = want>0 ? '' : 'none';
  if(sp.style.display!==vis) sp.style.display=vis;
  const px=Math.round(want)+'px';
  if(sp.style.width!==px) sp.style.width=px;
  updatePageBtns();
}
function updatePageBtns(){
  const b=boardNode(); if(!b) return;
  const max=boardMaxScroll(), at=b.scrollLeft;
  const atStart=at<=1, atEnd=at>=max-1;
  ['bpg-pl','bpg-sl'].forEach(id=>{ const e=document.getElementById(id); if(e) e.disabled=atStart; });
  ['bpg-sr','bpg-pr'].forEach(id=>{ const e=document.getElementById(id); if(e) e.disabled=atEnd; });
}

// ---- theme ----
// store.theme is 'system' | 'light' | 'dark'. We resolve it to a concrete light/
// dark and write it to <html data-theme>, which the CSS keys off. In 'system' mode
// we track the OS preference live via the media query listener below.
const themeMql = matchMedia('(prefers-color-scheme: dark)');
function themePref(){ return (store && store.theme) || 'system'; }
function resolvedTheme(){
  const t=themePref();
  if(t==='light'||t==='dark') return t;
  return themeMql.matches ? 'dark' : 'light';
}
function applyTheme(){ document.documentElement.dataset.theme = resolvedTheme(); }
function setTheme(mode){
  if(mode!=='light' && mode!=='dark') mode='system';
  store.theme=mode; save(); updateThemeUI(); applyTheme();
}
function updateThemeUI(){
  const pref=themePref();
  [['system','theme-system'],['light','theme-light'],['dark','theme-dark']].forEach(([m,id])=>{
    const b=document.getElementById(id); if(b) b.classList.toggle('active', pref===m);
  });
}
// Re-apply when the OS flips, but only while we're following it.
themeMql.addEventListener('change', ()=>{ if(themePref()==='system') applyTheme(); });

// A card's state for reading. A session with no card yet gets a default view,
// not a stored entry: rendering, sorting and counting used to create a card for
// every session they merely looked at, and the store filled with hundreds of
// empty entries for sessions long pruned from disk — each one serialised on
// every save. Writers call ensureCard(). The default view is a proxy, so a
// writer that slips through still works (the write materialises the card) and
// says so in the console, where a missed conversion can be found.
const DEFAULT_CARD=Object.freeze({bucket:'b0',tags:Object.freeze([]),description:'',notes:'',hidden:false,deleted:false});
function cardOf(id){
  const c=store.cards[id];
  if(c) return c;
  return new Proxy({...DEFAULT_CARD, tags:[]}, {
    set(target, prop, value){
      if(typeof prop==='string' && prop.startsWith('_')){ target[prop]=value; return true; }   // runtime-only caches stay off the store
      console.warn('cardOf(): write through a read-only view — use ensureCard()', id, prop);
      ensureCard(id)[prop]=value;
      return true;
    },
    deleteProperty(target, prop){ const live=store.cards[id]; if(live) delete live[prop]; else delete target[prop]; return true; },
  });
}
function ensureCard(id){
  if(!store.cards[id]) store.cards[id]={bucket:'b0',tags:[],description:'',notes:'',hidden:false,deleted:false};
  return store.cards[id];
}
// Does this card hold anything a person put there? Decides whether a card may
// be adopted by an item conversion and whether a card whose session has gone
// from disk is worth keeping. Manual order and edit stamps alone are not content.
function hasUserContent(c){
  return !!(c && ((c.tags&&c.tags.length) || c.description || c.notes || c.hidden || c.deleted || c.nonClaude
            || (c.bucket && c.bucket!=='b0') || c.forkParentId || c.pendingSessionSince));
}
function isNonClaude(id){ const c=store.cards[id]; return !!(c && c.nonClaude); }
// Non-Claude items have no .jsonl on disk — they live only in the store. We
// surface them as session-shaped objects so the existing render/sort/hidden code
// treats them uniformly; nonClaude:true switches off the Claude-only affordances.
function nonClaudeItems(){
  return Object.keys(store.cards)
    .filter(id=>store.cards[id].nonClaude)
    .map(id=>({id, title:store.cards[id].title||'Untitled item', nonClaude:true}));
}
// The full board working set: real sessions discovered on disk plus the synthetic
// non-Claude items. Everything that draws/orders cards iterates this, not the raw
// disk list (which the host overwrites on every refresh).
function allItems(){ return sessions.concat(nonClaudeItems()); }
// Orphans: session cards whose transcript is in no watched folder. A card that holds
// something a person put there outlives its session (normaliseStore drops the rest),
// but the board is drawn from the disk scan, so such a card sits on no column. The
// Hidden panel's two Gone views draw them, as session-shaped objects the way the
// non-Claude items are: the title is the last one the board saw (rememberTitles), and
// orphan:true switches off everything that needs the transcript. Not in allItems():
// the board, the report and Find in files never take them.
function orphanItems(){
  const onDisk=new Set(sessions.map(s=>s.id));
  return Object.keys(store.cards).filter(id=>!store.cards[id].nonClaude && !onDisk.has(id)).map(orphanItem);
}
function orphanItem(id){
  const c=store.cards[id]||{};
  return {id, title:(c.title||'').trim() || `Session ${shortSessionId(id)}`, orphan:true};
}
function isOrphan(id){ const c=store.cards[id]; return !!c && !c.nonClaude && !sessionOnDisk(id); }
// Any card by id, wherever it is drawn — the board's working set, then the orphans —
// for the views that open one card (the maximised card, its export).
function findItem(id){ return allItems().find(x=>x.id===id) || (isOrphan(id) ? orphanItem(id) : null); }
// Create a new non-Claude item in Backlog and drop straight into renaming it.
// It shows whatever the filters say, and stays until they change (pinNewItem).
function newItem(){
  const id='item-'+Date.now()+'-'+Math.floor(Math.random()*1e6);
  store.cards[id]={bucket:'b0',tags:[],description:'',notes:'',hidden:false,deleted:false,nonClaude:true,title:'New item'};
  touch(id);
  pinNewItem(id);
  openId=id; tagPickerOpen=null; titleEditId=id;   // open it and jump straight into naming it
  scrollToCardId=id;                                // and bring the new card into view (it may land below the fold)
  save(); renderAll(true);
}
