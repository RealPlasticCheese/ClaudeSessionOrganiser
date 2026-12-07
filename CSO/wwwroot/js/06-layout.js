// Claude Session Organiser — the board script, part 6 of 14: drag auto-scroll, bucket layout and column widths.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- drag auto-scroll ----
// dragover only fires while the pointer moves, so a card held at the top or
// bottom edge of a taller-than-screen column would otherwise sit still. We run a
// rAF loop for the whole drag that scrolls the hovered column whenever the
// pointer is in an edge band — speed ramps up the closer to (or past) the edge,
// e.g. when the card is dragged off the bottom of the screen. Pausing the loop
// is "set velocity to 0"; held perfectly still at the edge, no drag events fire
// at all, so the last non-zero velocity persists and the column keeps scrolling.
// The same loop scrolls the board sideways, so a card or bucket picked up in the
// first column can be carried to one that's a screen or more away: hold the
// pointer against either edge of the board and the columns come to you. The
// horizontal band is wider than the vertical one because the board's edges are
// effectively the window's edges — the pointer has nowhere further to go before
// it leaves the window, so the band has to start biting earlier.
const DRAG_EDGE=56, DRAG_SPEED_MAX=22;
const DRAG_EDGE_X=90, DRAG_SPEED_X_MAX=26;
let dragScroll={el:null, vy:0, board:null, vx:0, raf:0};
function dragActive(){ return dragging || !!draggingBucket; }
function autoScrollTick(){
  if(!dragActive()){ stopAutoScroll(); return; }
  if(dragScroll.el && dragScroll.vy) dragScroll.el.scrollTop += dragScroll.vy;
  if(dragScroll.board && dragScroll.vx) scrollBoardTo(dragScroll.board.scrollLeft + dragScroll.vx);
  dragScroll.raf=requestAnimationFrame(autoScrollTick);
}
function armAutoScroll(){
  if(!dragScroll.raf && dragActive()) dragScroll.raf=requestAnimationFrame(autoScrollTick);
}
function updateAutoScroll(cardsEl, y){
  const r=cardsEl.getBoundingClientRect();
  let vy=0;
  if(y < r.top + DRAG_EDGE)          vy = -DRAG_SPEED_MAX * Math.min(1, (r.top + DRAG_EDGE - y)/DRAG_EDGE);
  else if(y > r.bottom - DRAG_EDGE)  vy =  DRAG_SPEED_MAX * Math.min(1, (y - (r.bottom - DRAG_EDGE))/DRAG_EDGE);
  dragScroll.el=cardsEl; dragScroll.vy=vy;
  armAutoScroll();
}
// Driven from a document-level dragover rather than the board's own: once the
// pointer is past the board's edge it may be over the side panel — or over
// nothing the board owns at all — and the board would stop hearing about it
// exactly when the sideways scroll is wanted most.
function updateBoardAutoScroll(x){
  const b=boardNode();
  if(!b){ dragScroll.board=null; dragScroll.vx=0; return; }
  const r=b.getBoundingClientRect();
  let vx=0;
  if(x < r.left + DRAG_EDGE_X)        vx = -DRAG_SPEED_X_MAX * Math.min(1, (r.left + DRAG_EDGE_X - x)/DRAG_EDGE_X);
  else if(x > r.right - DRAG_EDGE_X)  vx =  DRAG_SPEED_X_MAX * Math.min(1, (x - (r.right - DRAG_EDGE_X))/DRAG_EDGE_X);
  dragScroll.board=b; dragScroll.vx=vx;
  armAutoScroll();
}
function stopAutoScroll(){
  if(dragScroll.raf) cancelAnimationFrame(dragScroll.raf);
  dragScroll={el:null, vy:0, board:null, vx:0, raf:0};
}
// ---- bucket (column) layout: stacks + reordering ----
// Every bucket has a numeric `stack` (its horizontal slot). Buckets sharing a
// stack render vertically in one column, in store.buckets array order; stacks are
// laid out left→right by ascending stack number.
function bucketStack(b){ return (typeof b.stack==='number') ? b.stack : 0; }
// Group buckets into stacks for rendering: [{stack, buckets:[…]}], ordered.
function stackGroups(){
  const map=new Map();
  store.buckets.forEach(b=>{ const s=bucketStack(b); if(!map.has(s)) map.set(s,[]); map.get(s).push(b); });
  return [...map.keys()].sort((a,b)=>a-b).map(s=>({stack:s, buckets:map.get(s)}));
}
// Compact stack numbers to 0,1,2,… so drops that leave gaps or fractional values
// settle back to contiguous slots.
function renumberStacks(){
  const order=[...new Set(store.buckets.map(bucketStack))].sort((a,b)=>a-b);
  const map=new Map(order.map((v,i)=>[v,i]));
  store.buckets.forEach(b=>b.stack=map.get(bucketStack(b)));
}
function clearColMarks(){ document.querySelectorAll('.drop-col-before,.drop-col-after,.drop-row-before,.drop-row-after').forEach(el=>el.classList.remove('drop-col-before','drop-col-after','drop-row-before','drop-row-after')); }
// Decide, for a bucket drag hovering over `col`, which drop applies: a thin strip
// at the column's left/right edge means "drop as its own column beside this
// stack"; anywhere else, the top/bottom half means "stack above/below this bucket".
const COL_EDGE_W=24;
function bucketDropZone(col, x, y){
  const box=col.getBoundingClientRect();
  if(x < box.left + COL_EDGE_W) return 'left';
  if(x > box.right - COL_EDGE_W) return 'right';
  return y < box.top + box.height/2 ? 'above' : 'below';
}
function markColDrop(col, x, y){
  clearColMarks();
  const z=bucketDropZone(col, x, y);
  if(z==='left'||z==='right') col.closest('.stack').classList.add(z==='left'?'drop-col-before':'drop-col-after');
  else col.classList.add(z==='above'?'drop-row-before':'drop-row-after');
}
// A bucket drag over the board's empty areas (the gaps between stacks, the space
// below a short stack, the run-out on the right) — resolve pointer position to a
// drop target so the whole board is usable, not just the columns themselves.
// Returns {type:'stackAt', col, zone} (stack above/below that bucket) or
// {type:'column', beforeStack, el, before} (become own column at that slot).
function boardBucketTarget(x, y){
  const stacks=[...document.querySelectorAll('#board .stack')];
  if(!stacks.length) return null;
  for(const se of stacks){
    const r=se.getBoundingClientRect();
    if(x>=r.left && x<=r.right){
      const cols=[...se.querySelectorAll('.col')];
      for(const c of cols){
        const cr=c.getBoundingClientRect();
        if(y < cr.top + cr.height/2) return {type:'stackAt', col:c, zone:'above'};
      }
      return {type:'stackAt', col:cols[cols.length-1], zone:'below'};
    }
  }
  for(const se of stacks){
    const r=se.getBoundingClientRect();
    if(x < r.left) return {type:'column', beforeStack:+se.dataset.stack, el:se, before:true};
  }
  return {type:'column', beforeStack:null, el:stacks[stacks.length-1], before:false};
}
function markBoardDrop(x, y){
  clearColMarks();
  const t=boardBucketTarget(x, y);
  if(!t) return;
  if(t.type==='stackAt') t.col.classList.add(t.zone==='above'?'drop-row-before':'drop-row-after');
  else t.el.classList.add(t.before?'drop-col-before':'drop-col-after');
}
// Apply a bucket drop on a column. `above`/`below` stack dragId around targetId;
// `left`/`right` make dragId its own column beside targetId's stack.
function dropBucket(dragId, targetId, zone){
  const drag=store.buckets.find(b=>b.id===dragId), target=store.buckets.find(b=>b.id===targetId);
  if(!drag||!target) return;
  if(zone==='left' || zone==='right'){
    dropBucketAsColumn(dragId, zone==='left' ? bucketStack(target) : bucketStack(target)+1);
    return;
  }
  if(dragId===targetId) return;
  drag.stack=bucketStack(target);
  const arr=store.buckets;
  arr.splice(arr.indexOf(drag),1);              // reposition in array to set vertical order
  const ti=arr.indexOf(target);
  arr.splice(zone==='above'?ti:ti+1, 0, drag);
  renumberStacks(); save(); render();
}
// Make dragId its own column just before stack number `beforeStack` (null = at
// the far right). The half-step value slots between existing stacks and is
// compacted back to whole numbers by renumberStacks.
function dropBucketAsColumn(dragId, beforeStack){
  const drag=store.buckets.find(b=>b.id===dragId);
  if(!drag) return;
  const others=store.buckets.filter(b=>b!==drag);
  drag.stack = beforeStack===null
    ? (others.length ? Math.max(...others.map(bucketStack))+1 : 0)
    : beforeStack-0.5;
  renumberStacks(); save(); render();
}
// ---- column width ----
// Each bucket can carry an explicit pixel width (b.width); absent/invalid falls
// back to the default. Widths persist to organiser.json via the normal save path.
// CARD_MIN_W is the narrowest a card may get — tuned so the card action row
// (vscode / folder / scratchpad / copy-path / Hide) never clips. Cards stretch
// with the column above it; the moment the column is wide enough for one more
// card at this minimum, the list splits into a new lane, so CARD_MIN_W is also
// where each threshold sits. LANE_GAP / COL_PAD / CARDS_PAD_R mirror the .cards
// gap, the .col padding and the .cards padding-right in the stylesheet — the
// threshold maths is only exact while they stay in step.
const CARD_MIN_W=237, LANE_GAP=8, COL_PAD=3, CARDS_PAD_R=2;
// The narrowest column that fits n lanes of minimum-width cards — the threshold
// at which the nth lane appears (dragging wider) or disappears (narrower).
function widthForLanes(n){ return n*CARD_MIN_W + (n-1)*LANE_GAP + 2*COL_PAD + CARDS_PAD_R; }
// How many minimum-width lanes a column width fits. The epsilon stops an exact
// threshold falling to the lane below on a float rounding wobble.
function lanesForWidth(w){
  const inner=w - 2*COL_PAD - CARDS_PAD_R;
  return Math.max(1, Math.floor((inner + LANE_GAP)/(CARD_MIN_W + LANE_GAP) + 1e-6));
}
// The width range is continuous — the drag is free, not snapped. There is no
// fixed lane cap: a column takes as many lanes as its width fits. The ceiling is
// the board's visible width instead, so a column can never be wider than the
// window — past that its own right-hand lanes and its resize handle would sit
// off-screen.
const COL_MIN_W=widthForLanes(1), COL_DEFAULT_W=COL_MIN_W;
// The widest a column may render: the board's visible width. Read it once per
// render or drag and pass it down — reading clientWidth while the board is being
// rebuilt forces a layout on every call. A board with no width yet (not laid
// out, or hidden) gives no ceiling rather than squashing every column to the
// minimum.
function colMaxW(){
  const board=document.getElementById('board'), w=board ? board.clientWidth : 0;
  return w>0 ? Math.max(COL_MIN_W, w) : Infinity;
}
// How far past a lane threshold the resize drag must travel before a lane is
// actually added or removed. Inside that band the column is pinned at the
// threshold width, so the drag visibly stalls — cards stop growing (or
// shrinking) under the mouse — before the lane change pops. The stall is the
// warning; without it the re-slice ambushes you at an invisible line.
const LANE_FRICTION=32;
// Clamp to [MIN, maxW] for display only — the saved b.width is left alone, so a
// column squeezed by a narrow window gets its full width back when the window
// widens again. Loops pass a colMaxW() they read once (see there for why); a
// one-off caller can leave it out.
function bucketWidth(b, maxW=colMaxW()){
  const w=b&&b.width;
  return (typeof w==='number'&&w>0)?Math.max(COL_MIN_W,Math.min(maxW,Math.round(w))):COL_DEFAULT_W;
}
// Lanes a bucket renders in. Width is shared across a stack, so callers read this
// off the stack's first bucket — the same one applyColWidth sizes the stack from.
function laneCount(b, maxW=colMaxW()){ return lanesForWidth(bucketWidth(b, maxW)); }
// Slice a bucket's sorted card list across `lanes` lanes, column-major: lane 1
// takes the first chunk top-to-bottom, lane 2 the next, and so on, so reading the
// lanes left to right walks the sort order. Chunks are balanced by count (the
// remainder goes to the leftmost lanes) rather than filled to the viewport
// height — a measured fill reflows every time a card is opened or a note grows,
// which makes cards jump between lanes while you're reading them.
function chunkLanes(list, lanes){
  const base=Math.floor(list.length/lanes), rem=list.length%lanes;
  const out=[]; let i=0;
  for(let k=0;k<lanes;k++){ const take=base+(k<rem?1:0); out.push(list.slice(i,i+take)); i+=take; }
  return out;
}
function applyColWidth(col, w){ col.style.flexBasis=w+'px'; }
// Drag-resize a column. Without Ctrl only this column changes; with Ctrl held,
// every column scales by the same ratio as the dragged one (a wide column grows
// more than a narrow one), so their relative proportions are preserved.
// The drag is continuous — cards stretch and shrink with the column — and the
// card list re-slices into more or fewer lanes live as the width crosses each
// lane threshold, with LANE_FRICTION of hysteresis so the change announces
// itself as a stall first and can't flap when the mouse hovers on the line.
// The widths shown live are exactly what's persisted on mouse-up.
let colResize=null;
// Write a drag's live widths back onto the buckets. Every bucket in a stack
// shares the stack's width, so the whole group takes the same value. A stack
// sitting at its drag-start width gets back exactly the width it had saved
// before the drag: its start width may be clamped to the current window (see
// bucketWidth), and saving that would permanently shrink a column just because
// the window happened to be narrow. Restoring (rather than skipping) also
// undoes a mid-drag commit if the drag later returns the stack to its start.
function commitColWidths(cr){
  cr.groups.forEach(g=>{
    const w=cr.widths[g.stack];
    if(w===undefined) return;
    const moved=w!==cr.startWidths[g.stack];
    g.buckets.forEach(b=>{
      const was=cr.startStored.get(b);
      if(moved) b.width=w;
      else if(was===undefined) delete b.width;
      else b.width=was;
    });
  });
}
// Width is a property of the whole stack (all buckets in it share it), so the
// handle resizes by stack. `group` is the {stack, buckets} being dragged.
function startColResize(e, group, handle){
  if(e.button!==0) return;
  e.preventDefault(); e.stopPropagation();
  const maxW=colMaxW();   // the window can't change size mid-drag, so read the ceiling once
  const startW=bucketWidth(group.buckets[0], maxW), startX=e.clientX;
  let dragLanes=lanesForWidth(startW);   // hysteresis state: the lane count currently showing on the dragged column
  // Snapshot every stack's width at drag start — the proportional baseline.
  const groups=stackGroups();
  const startWidths={}; groups.forEach(g=>startWidths[g.stack]=bucketWidth(g.buckets[0], maxW));
  const startStored=new Map(); groups.forEach(g=>g.buckets.forEach(b=>startStored.set(b, b.width)));   // what each bucket had saved, for commitColWidths to put back
  let lastSig=groups.map(g=>lanesForWidth(startWidths[g.stack])).join();   // rebuild only when some column's lane count changes
  handle.classList.add('active');
  document.body.classList.add('col-resizing');
  function onMove(ev){
    const raw=Math.max(COL_MIN_W, Math.min(maxW, Math.round(startW + (ev.clientX-startX))));
    // Hysteresis: the lane count moves only once the pointer has pushed
    // LANE_FRICTION past the threshold (loops, not ifs, so one fast yank can
    // cross several thresholds), and the column is pinned inside its count's
    // exact width band. Pinning is what makes the friction visible — through
    // the band the column ignores the mouse — and it keeps the persisted width
    // pure: lanesForWidth(pinned) always equals the count on show, so a reload
    // renders exactly what mouse-up saved, with no hysteresis state stored.
    // Pushing against the ceiling takes whatever lanes it fits even when the
    // next threshold sits inside the last LANE_FRICTION pixels — the column
    // can't grow far enough to clear the friction band there.
    let n=dragLanes;
    while(widthForLanes(n+1)<=raw && (raw>=widthForLanes(n+1)+LANE_FRICTION || raw>=maxW)) n++;
    while(n>1 && raw<=widthForLanes(n)-LANE_FRICTION) n--;
    dragLanes=n;
    const w=Math.min(Math.max(raw, widthForLanes(n)), widthForLanes(n+1)-1, maxW);
    let widths;
    if(ev.ctrlKey){
      // Ctrl scales every column at once; per-column friction would stall them
      // each at a different moment, so the group resize stays pure — every
      // column's lane count (the dragged one included) simply follows its width.
      const ratio=raw/startW;   // grow/shrink all columns by the dragged column's factor
      widths={};
      groups.forEach(g=>{
        widths[g.stack]=Math.max(COL_MIN_W, Math.min(maxW, Math.round(startWidths[g.stack]*ratio)));
      });
      dragLanes=lanesForWidth(widths[group.stack]);   // resync in case Ctrl is released mid-drag
    } else {
      widths=Object.assign({}, startWidths);   // others stay put…
      widths[group.stack]=w;                     // …only the dragged column moves
    }
    document.querySelectorAll('.board .stack').forEach(se=>{
      const s=+se.dataset.stack; if(widths[s]!==undefined) applyColWidth(se, widths[s]);
    });
    colResize={groups, widths, startWidths, startStored};
    // Any column crossing a lane threshold means its card list has to be
    // re-sliced, which only the renderer does — so commit the widths and rebuild.
    // The signature spans every stack because a Ctrl-drag resizes them all. This
    // fires once per threshold crossed, not per mousemove, and the
    // mousemove/mouseup listeners live on document (capture), so a rebuild that
    // replaces the handle mid-drag is harmless: the drag keeps running against
    // the fresh .stack elements.
    const sig=groups.map(g=>lanesForWidth(widths[g.stack])).join();
    if(sig!==lastSig){
      lastSig=sig;
      commitColWidths(colResize);
      render();
      // The rebuild replaced the handle being dragged, so re-mark its successor —
      // otherwise the highlight under the cursor vanishes at each lane boundary.
      const fresh=document.querySelector('.board .stack[data-stack="'+group.stack+'"] .col-resize');
      if(fresh) fresh.classList.add('active');
    }
  }
  function onUp(){
    document.removeEventListener('mousemove',onMove,true);
    document.removeEventListener('mouseup',onUp,true);
    handle.classList.remove('active');
    document.querySelectorAll('.col-resize.active').forEach(el=>el.classList.remove('active'));
    document.body.classList.remove('col-resizing');
    if(colResize){
      commitColWidths(colResize);
      save(); render();   // the final width may not have crossed a lane boundary
    }
    colResize=null;
    updateBoardRunway();   // narrower/wider columns change how far the board must scroll
  }
  document.addEventListener('mousemove',onMove,true);
  document.addEventListener('mouseup',onUp,true);
}
// Double-click the handle to reset to the default width (Ctrl = reset all).
function resetColWidth(e, group){
  e.preventDefault(); e.stopPropagation();
  if(e.ctrlKey) store.buckets.forEach(x=>delete x.width);
  else group.buckets.forEach(b=>delete b.width);
  save(); render();
}
// The column-width ceiling moves with the window. Once a resize settles,
// re-render — but only if some column's on-screen width is now wrong: wider
// than the new board, or still clamped below its saved width when there's room
// for it again. Most window resizes touch no column and cost nothing.
let colCapTimer=null;
window.addEventListener('resize', ()=>{
  clearTimeout(colCapTimer);
  colCapTimer=setTimeout(()=>{
    if(colResize) return;
    const maxW=colMaxW();
    const byStack=new Map(stackGroups().map(g=>[String(g.stack), g]));
    const stale=[...document.querySelectorAll('.board .stack')].some(se=>{
      const g=byStack.get(se.dataset.stack);
      return g && parseFloat(se.style.flexBasis)!==bucketWidth(g.buckets[0], maxW);
    });
    if(stale) render();
  }, 150);
});
function paused(){ return pausedBesidesCard() || openId!==null || maxId!==null; }
// Everything that holds a refresh except a card being open or maximised, which lets
// one kind of scan through (see holdScan).
function pausedBesidesCard(){ return !store.autoRefresh || dragging || draggingTag!==null || editorFocused || reportOpen || branchReportOpen || cardMenuId!==null || forkDlgId!==null || askOpen || usageJsonOpen() || maintOpen() || foldersOpen() || recentSizesOpen(); }
// A card shows its editor view when individually opened, or when "expand all" is on.
function isOpen(id){ return openId===id; }
