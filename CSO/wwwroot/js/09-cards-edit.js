// Claude Session Organiser — the board script, part 9 of 14: buckets, undo, keyboard selection, card mutations and the tag combo.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- buckets ----
// A new bucket goes at the top of the first column. A stack takes its width from
// its first bucket, which is now this one, so it carries the column's width over.
function addBucket(){
  let n=1; while(store.buckets.some(b=>b.id==='b'+n)) n++;
  const first=stackGroups()[0];
  const b={id:'b'+n, name:'New bucket', stack:first?first.stack:0, collapsed:false};
  if(first && first.buckets[0].width!==undefined) b.width=first.buckets[0].width;
  store.buckets.unshift(b); save(); render();
}
function renameBucket(id,v){ const b=store.buckets.find(x=>x.id===id); if(b){b.name=v; save();} }
function delBucket(id){
  if(id==='b0') return;
  const bucketsBefore=JSON.parse(JSON.stringify(store.buckets)); const moved={};
  Object.entries(store.cards).forEach(([k,c])=>{ if(c.bucket===id){ moved[k]=c.bucket; c.bucket='b0'; } });
  const name=bucketName(id);
  store.buckets=store.buckets.filter(b=>b.id!==id); renumberStacks();
  const n=Object.keys(moved).length;
  pushUndo(`Bucket '${name}' deleted${n?` (${n} card${n===1?'':'s'} moved to Backlog)`:''}`, ()=>{
    store.buckets=bucketsBefore;
    Object.entries(moved).forEach(([k,b])=>{ if(store.cards[k]) store.cards[k].bucket=b; });
  });
  save(); render();
}
// Collapse a bucket to just its header bar, or expand it again. Persisted.
function toggleCollapse(id){ const b=store.buckets.find(x=>x.id===id); if(b){ b.collapsed=!b.collapsed; save(); render(); } }
// The double chevron: leave this bucket the only one open in its stack —
// expanded if it wasn't, and every other bucket in the stack collapsed.
function soloInStack(id){
  const b=store.buckets.find(x=>x.id===id); if(!b) return;
  b.collapsed=false;
  store.buckets.forEach(x=>{ if(x!==b && bucketStack(x)===bucketStack(b)) x.collapsed=true; });
  save(); render();
}

// ---- undo ----
// A short stack of inverses for the destructive gestures — hide, delete, untag,
// tag delete, bucket delete, a move between columns. Each mutator snapshots what
// it is about to change and pushes a closure that puts it back; a toast offers the
// undo for a few seconds and Ctrl+Z (outside a text field) takes the latest one
// any time after. Runtime-only, like the filters: nothing here is persisted.
const undoStack=[]; const UNDO_MAX=20;
function pushUndo(label, apply, silent=false){
  undoStack.push({label, apply});
  if(undoStack.length>UNDO_MAX) undoStack.shift();
  if(!silent) showToast(label, undo);
}
function undo(){
  const u=undoStack.pop(); if(!u) return;
  u.apply(); invalidateHay(); save(); renderAll(true); hideToast();
}
function snapCard(id){ const c=store.cards[id]; return c ? JSON.parse(JSON.stringify(c)) : null; }
function restoreCardSnap(id, snap){ if(snap) store.cards[id]=snap; else delete store.cards[id]; }
let toastTimer=null;
function showToast(text, onUndo){
  let t=document.getElementById('toast');
  if(!t){ t=document.createElement('div'); t.id='toast'; t.className='toast'; t.setAttribute('role','status'); document.body.appendChild(t); }
  t.innerHTML='';
  const label=document.createElement('span'); label.textContent=text;
  const btn=document.createElement('button'); btn.className='toast-undo'; btn.title='Undo (Ctrl+Z)'; btn.textContent='Undo'; btn.onclick=()=>onUndo();
  t.appendChild(label); t.appendChild(btn);
  t.style.display='flex';
  if(toastTimer) clearTimeout(toastTimer);
  const arm=()=>{ toastTimer=setTimeout(hideToast, 6000); };
  arm();
  t.onmouseenter=()=>{ if(toastTimer) clearTimeout(toastTimer); };
  t.onmouseleave=arm;
}
function hideToast(){ const t=document.getElementById('toast'); if(t) t.style.display='none'; if(toastTimer){ clearTimeout(toastTimer); toastTimer=null; } }
document.addEventListener('keydown', e=>{
  if(!(e.ctrlKey||e.metaKey) || e.shiftKey || e.altKey || (e.key!=='z' && e.key!=='Z')) return;
  if(askOpen || editingTextField() || (e.target && e.target.closest && e.target.closest('input,textarea,select'))) return;
  if(!undoStack.length) return;
  e.preventDefault(); undo();
});

// ---- keyboard selection ----
// A visual selection independent of the open card: arrows move it within a column,
// Ctrl+arrows across columns, Enter opens, H hides, M maximises, R reports, / jumps
// to search. Off while typing, while a dialog or full-window view is up.
let selectedId=null;
function cardsInDom(){ return [...document.querySelectorAll('#board .card')]; }
function selectCard(id){
  selectedId=id;
  document.querySelectorAll('.card.selected').forEach(e=>e.classList.remove('selected'));
  const el=id && document.querySelector(`#board .card[data-card-id="${CSS.escape(id)}"]`);
  if(el){ el.classList.add('selected'); el.focus({preventScroll:true}); el.scrollIntoView({block:'nearest'}); }
}
function moveSelection(dx,dy){
  const cards=cardsInDom(); if(!cards.length) return;
  const cur=cards.findIndex(c=>c.dataset.cardId===selectedId);
  if(cur<0){ selectCard(cards[0].dataset.cardId); return; }
  if(dy){
    const col=cards[cur].closest('.col'); const inCol=cards.filter(c=>c.closest('.col')===col);
    const i=inCol.indexOf(cards[cur])+dy;
    if(inCol[i]) selectCard(inCol[i].dataset.cardId);
    return;
  }
  const cols=[...document.querySelectorAll('#board .col')].filter(c=>c.querySelector('.card'));
  const ci=cols.indexOf(cards[cur].closest('.col'))+dx;
  if(cols[ci]) selectCard(cols[ci].querySelector('.card').dataset.cardId);
}
function dialogOpen(){ const f=document.getElementById('findModal'); return askOpen || forkDlgId!==null || usageJsonOpen() || maintOpen() || foldersOpen() || recentSizesOpen() || (f && f.style.display==='flex'); }
// The board's keys for the selected card. Named, so the tests can press them.
function cardKeydown(e){
  if(dialogOpen() || maxId!==null || reportOpen || branchReportOpen || editingTextField()) return;
  if(e.target && e.target.closest && e.target.closest('input,textarea,select')) return;
  if(e.ctrlKey || e.metaKey || e.altKey){
    if(e.key==='ArrowLeft'){ e.preventDefault(); moveSelection(-1,0); }
    else if(e.key==='ArrowRight'){ e.preventDefault(); moveSelection(1,0); }
    return;
  }
  if(e.key==='/'){ e.preventDefault(); const inp=document.getElementById('search'); inp.focus(); inp.select(); return; }
  if(e.key==='ArrowUp'){ e.preventDefault(); moveSelection(0,-1); return; }
  if(e.key==='ArrowDown'){ e.preventDefault(); moveSelection(0,1); return; }
  if(selectedId===null || !store.cards && false) return;
  if(!allItems().some(x=>x.id===selectedId)) return;
  if(e.key==='Enter'){ e.preventDefault(); openId = openId===selectedId ? null : selectedId; if(openId===null && workId===selectedId) workId=null; tagPickerOpen=null; renderCards(); selectCard(selectedId); }
  else if(e.key==='h'||e.key==='H'){ e.preventDefault(); hideCard(selectedId); }
  else if(e.key==='m'||e.key==='M'){ e.preventDefault(); openCardMax(selectedId); }
  else if(e.key==='r'||e.key==='R'){ e.preventDefault(); openReport(selectedId); }
  else if(e.key==='t'||e.key==='T'){ e.preventDefault(); touchCard(selectedId); selectCard(selectedId); }
}
document.addEventListener('keydown', cardKeydown);

// ---- card mutations ----
// Stamp the card's "last edited" time. Called on any text-field edit or a
// move between columns — the events the user thinks of as editing the card. So it
// also makes the card the one you're working on, which the board keeps in view
// while an edit takes it out of the filters (see updateKept).
function touch(id){ ensureCard(id).lastEditedUtc=new Date().toISOString(); workId=id; }
// The same stamp with nothing else changed: Ctrl+click or middle-click a card's
// "Card last edited" (see wireSharedCardControls), or T with the card selected —
// a card never edited too, whose stamp reads "never" until then. A card left alone
// for a while comes back under the 15m filter and to the top of the Edited sort.
// Undoable, because the old stamp is gone otherwise (or there was none, and the
// undo takes away the store entry the touch made).
function touchCard(id){
  const before=snapCard(id);
  pushUndo('Card last edited set to now', ()=>restoreCardSnap(id,before));
  touch(id); save(); renderCards(); renderDayFilter();
}
function moveCard(id,bucket){
  const c=ensureCard(id); if(c.bucket===bucket) return;
  const before=snapCard(id);
  touch(id); c.bucket=bucket;
  pushUndo(`Moved to '${bucketName(bucket)}'`, ()=>restoreCardSnap(id,before));
  save(); render(); renderDayFilter();
}
function setDesc(id,v){ ensureCard(id).description=v; touch(id); invalidateHay(id); save(); }
function setNotes(id,v){ ensureCard(id).notes=v; touch(id); invalidateHay(id); save(); }
// Tagging and untagging both redraw the tag bar so the chip counts stay live.
function addCardTag(id,t,isNew){
  t=(t||'').trim(); if(!t) return;
  if(isNew && !store.tags.includes(t)) store.tags.push(t);
  const c=ensureCard(id); if(!c.tags.includes(t)){ c.tags.push(t); touch(id); invalidateHay(id); }
  save(); renderTagbar(); renderCards();
}
function untag(id,t){ const before=snapCard(id); const c=ensureCard(id); c.tags=c.tags.filter(x=>x!==t); unparkTag(c,t); touch(id); invalidateHay(id); pushUndo(`Removed tag '${t}'`, ()=>restoreCardSnap(id,before)); save(); renderTagbar(); renderCards(); }

// Right-click on a card's tag chip parks the tag, or unparks it (see isParkedCard).
// It isn't an edit — it says nothing about the work — so "Card last edited" stays
// put, and nothing goes on the undo stack: the same right-click takes it back.
// It does make this the card you're working on, though (workId, without touch's
// stamp): under the parked filter the right-click takes the card out of the filter,
// and like any other change that does, the card stays, dashed, until a click away
// (see updateKept), so a slip of the mouse can be right-clicked straight back.
function toggleParkedTag(id,t){
  if(!cardOf(id).tags.includes(t)) return;
  const c=ensureCard(id);
  if(isParkedTag(c,t)) unparkTag(c,t);
  else c.parkedTags=[...(Array.isArray(c.parkedTags) ? c.parkedTags : []), t];
  workId=id;
  save(); renderCards();
  if(parkedFilter!==null) renderDayFilter(false);   // the card just crossed the parked filter, so the counts move
}

// ---- the card's tag combo ----
// One control where there used to be two. The old chips row offered a picker of
// existing tags *and*, beside it, a "+ new" box — so before typing anything you
// had to decide which of them you were in, and adding a tag nobody had made yet
// meant a second click to get to the right box. The combo collapses that: the
// field is the filter, the filter is the name of the new tag, and the list of
// what already exists hangs underneath it.
//
// That list is a floating element on the body rather than markup in the chips
// row, for the same reason the ⋯ menu is: a card sits in a column that scrolls
// and clips its overflow, and a popup parented there would be cut off by it.
let tagListCtx=null;   // {cardId, input} while the list is up — null when it isn't
let tagListHi=-1;      // highlighted row (↓/↑); -1 = none, and Enter takes the typed text instead

// The chips-row control. Both halves drive the same field, so the caller names it
// once — 'ed-' on a board/Hidden card, 'mx-' in the maximised view.
function tagComboHtml(inputId){
  return `<span class="tagcombo"><input id="${inputId}" class="tagcombo-input" autocomplete="off" spellcheck="false" placeholder="tag…" title="Type to narrow the tags listed below — Enter takes the highlighted one, and the last row makes a new tag out of whatever you typed. ↓ and ↑ walk the list, Escape folds it away and the chevron brings it back."><button class="tagcombo-chev" tabindex="-1" title="Show the existing tags"><svg class="ic" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg></button></span>`;
}
// Wire one rendered combo. Called with the element that holds it — a card, or the
// maximised overlay — because the same ids are drawn in more than one view at once.
function wireTagCombo(root, cardId, inputId){
  const input=root.querySelector('#'+inputId);
  if(!input) return;
  const chev=input.parentElement && input.parentElement.querySelector('.tagcombo-chev');
  input.addEventListener('focus',()=>{ editorFocused=true; openTagList(cardId,input); });
  input.addEventListener('blur',()=>{ editorFocused=false; flushPending(); });
  input.addEventListener('input',()=>openTagList(cardId,input));
  input.addEventListener('keydown',ev=>tagComboKey(ev,cardId,input));
  // mousedown, not click: a click blurs the field first, and a field losing focus
  // is exactly what the chevron is here to undo.
  if(chev) chev.addEventListener('mousedown',ev=>{
    ev.preventDefault(); ev.stopPropagation();
    if(tagListCtx && tagListCtx.input===input) closeTagList();
    else openTagList(cardId,input);
    input.focus();
  });
  // The point of the "+tag" button is that one click leaves you typing, so the
  // field takes the focus as soon as it exists — and focusing it is what opens
  // the list, so that one click gets both.
  //
  // Next frame, not now: a card is wired inside cardEl, before the column it
  // belongs to is appended to the board, and neither focus() nor a bounding rect
  // means anything on an element that isn't in the document yet. By the frame
  // after the render it is — unless the render dropped it, which is what
  // isConnected catches.
  requestAnimationFrame(()=>{
    // A field that the render took away never fired a blur — removing a focused
    // element doesn't — so the flag that pauses auto-refresh has to be put back
    // by hand wherever this doesn't end in a focused field. (The focus handler
    // sets it again a line later in the case that does, and when this combo
    // stands down for the overlay's, the overlay's own focus sets it.)
    if(!input.isConnected){ editorFocused=false; flushPending(); return; }
    // The same card is drawn in up to three places at once and every copy wires
    // its own combo, so the view on top takes the focus: while the maximised card
    // is up, the board's copy (and the Hidden panel's, wired last of all) leaves
    // it alone rather than yanking the caret out of the overlay.
    if(maxId!==null && !inputId.startsWith('mx-')){ editorFocused=false; return; }
    input.focus();
  });
}
function openTagList(cardId, input){
  tagListCtx={cardId, input};
  // With text in the field the first row is pre-selected, so Enter needs no
  // aiming; with the field empty nothing is, because an Enter on an unfiltered
  // list would otherwise add whichever tag happened to sort first.
  tagListHi = input.value.trim() ? 0 : -1;
  renderTagList();
}
function closeTagList(){
  if(!tagListCtx) return;
  tagListCtx=null; tagListHi=-1;
  const m=document.getElementById('tagList');
  if(m){ m.style.display='none'; m.innerHTML=''; }
}
// The rows: every tag this card doesn't already carry, narrowed to what's been
// typed, and then the typed text itself as a tag to make. That last row is what
// lets one field do both jobs — and it goes last, under the matches, because the
// board is already carrying tags that only differ by how far someone got through
// typing them. Enter aims at the first row, so a half-typed "Ali" lands on Alice
// and making a separate "Ali" takes a deliberate ↓ past it.
function tagListRows(){
  if(!tagListCtx) return [];
  // cardOf, not store.cards[...] — a card nobody has touched yet has no entry in
  // the store, and treating that as "no card" once made the list come up empty
  // (reading as "every tag is on this card already") on every brand-new session.
  const have=cardOf(tagListCtx.cardId).tags||[];
  const v=tagListCtx.input.value.trim();
  const q=v.toLowerCase();
  const rows=store.tags
    .filter(t=>!have.includes(t) && (!q || t.toLowerCase().includes(q)))
    .map(t=>({tag:t,isNew:false}));
  if(v && !store.tags.some(t=>t.toLowerCase()===q)) rows.push({tag:v,isNew:true});
  return rows;
}
function renderTagList(){
  const m=document.getElementById('tagList');
  if(!m || !tagListCtx) return;
  const rows=tagListRows();
  let h='';
  if(!rows.length){
    h=`<div class="taglist-empty">${store.tags.length?'Every tag is on this card already':'No tags yet — type one and press Enter'}</div>`;
  }
  rows.forEach((r,i)=>{
    h+=`<button class="taglist-item${i===tagListHi?' hi':''}" data-tagrow="${i}"><span class="chip">${esc(r.tag)}</span>${r.isNew?'<span class="taglist-new">new tag</span>':''}</button>`;
  });
  m.innerHTML=h;
  if(!positionTagList()) return;
  m.querySelectorAll('[data-tagrow]').forEach(b=>b.addEventListener('mousedown',ev=>{
    ev.preventDefault(); ev.stopPropagation();   // keep the focus in the field — see the chevron
    applyTagRow(tagListCtx && tagListCtx.cardId, rows[+b.getAttribute('data-tagrow')]);
  }));
}
// Under the field, flipped above it when there's no room below and pulled back
// inside the window at either edge — the ⋯ menu's placement, for the same reason.
// A field that has gone (its card filtered off the board, say) takes the list with it.
function positionTagList(){
  const m=document.getElementById('tagList');
  if(!m || !tagListCtx) return false;
  const r=anchorRect(tagListCtx.input);
  if(!r){ closeTagList(); return false; }
  m.style.visibility='hidden';
  m.style.display='block';
  m.style.left='0px'; m.style.top='0px';
  const w=m.offsetWidth, h=m.offsetHeight;
  const left=Math.max(8, Math.min(r.left, window.innerWidth-w-8));
  let top=r.bottom+4;
  if(top+h > window.innerHeight-8) top=Math.max(8, r.top-h-4);
  m.style.left=left+'px';
  m.style.top=top+'px';
  m.style.visibility='';
  return true;
}
// Add the row and stay open. Tags arrive in handfuls, and the whole point of the
// rewrite is not paying a click for the second one: addCardTag re-renders the
// card, which rebuilds the combo, which focuses itself and reopens the list —
// minus the tag just added. Escape or a click elsewhere ends the run.
function applyTagRow(cardId,row){
  if(!cardId || !row) return;
  closeTagList();
  addCardTag(cardId,row.tag,row.isNew);
}
function tagComboKey(ev,cardId,input){
  ev.stopPropagation();   // the board's own Escape / F2 handling stays out of the field
  const rows=tagListRows();
  if(ev.key==='ArrowDown'||ev.key==='ArrowUp'){
    ev.preventDefault();
    if(!tagListCtx){ openTagList(cardId,input); return; }
    if(!rows.length) return;
    tagListHi = ev.key==='ArrowDown'
      ? (tagListHi+1>=rows.length ? 0 : tagListHi+1)
      : (tagListHi-1<0 ? rows.length-1 : tagListHi-1);
    renderTagList();
    const hi=document.querySelector('#tagList .taglist-item.hi');
    if(hi) hi.scrollIntoView({block:'nearest'});
    return;
  }
  if(ev.key==='Enter'){
    ev.preventDefault();
    if(tagListHi>=0 && tagListHi<rows.length){ applyTagRow(cardId,rows[tagListHi]); return; }
    // Nothing highlighted means the list is folded away (Escape) or empty, so the
    // typed text is all there is to go on.
    const v=input.value.trim();
    if(!v) return;
    // A name typed out in full that already exists is that tag, not a second one
    // spelled differently — so it comes back with its original capitalisation.
    const exact=store.tags.find(t=>t.toLowerCase()===v.toLowerCase());
    applyTagRow(cardId, exact ? {tag:exact,isNew:false} : {tag:v,isNew:true});
    return;
  }
  if(ev.key==='Escape'){
    ev.preventDefault();
    // One layer at a time, like every other nested control here: the list folds
    // away first (the chevron brings it back), the combo itself on the next press.
    if(tagListCtx){ closeTagList(); return; }
    tagPickerOpen=null;
    editorFocused=false;   // the render below removes this field without a blur
    renderCards();
    flushPending();
    return;
  }
  if(ev.key==='Tab') closeTagList();
}
function hideCard(id){ const before=snapCard(id); pushUndo('Card hidden', ()=>restoreCardSnap(id,before)); const c=ensureCard(id); c.hidden=true; c.hiddenUtc=new Date().toISOString(); if(openId===id) openId=null; if(workId===id) workId=null; save(); renderAll(); }
function restoreCard(id){ const before=snapCard(id); ensureCard(id).hidden=false; pushUndo('Card restored', ()=>restoreCardSnap(id,before)); save(); renderAll(); }
// An orphan (see orphanItems) back on the board, as a non-Claude item: in the column
// it was in, with its tags and notes, under the title it was last seen with, and no
// longer hidden. It keeps its session's id, so a note naming that id still finds it
// and its fork links still hold — and if the transcript turns up again (its folder
// watched once more), the scan makes it the session's card again (reclaimSessionCards).
function keepAsItem(id){
  const c=store.cards[id];
  if(!c || c.nonClaude || sessionOnDisk(id)) return;
  const before=snapCard(id);
  pushUndo('Kept as an item', ()=>restoreCardSnap(id,before));
  c.nonClaude=true;
  c.title=(c.title||'').trim() || `Session ${shortSessionId(id)}`;
  c.hidden=false;
  touch(id);                // ...which also holds it on screen if the filters would drop it (updateKept)
  scrollToCardId=id;
  invalidateHay(id); save(); renderAll(true);
}
// Flags the card as deleted in organiser.json. Nothing is removed from disk; the
// card simply disappears from every view. Restore from the Maintenance panel.
function deleteCard(id){ const before=snapCard(id); pushUndo('Card flagged deleted', ()=>restoreCardSnap(id,before)); ensureCard(id).deleted=true; if(openId===id) openId=null; if(workId===id) workId=null; save(); renderAll(); }
