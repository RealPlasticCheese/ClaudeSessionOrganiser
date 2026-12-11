// Claude Session Organiser — the board script, part 2 of 14: the bridge, saving, and the opening state.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- bridge ----
// Every message name crossing the bridge, in one place each side (Bridge.cs on the
// host). A test checks the two tables and docs/architecture.md agree, so a new
// message can't be added on one side and forgotten on the other.
const MSG=Object.freeze({addAllProjects:'addAllProjects',browse:'browse',copySessionPath:'copySessionPath',counts:'counts',findInFiles:'findInFiles',findPr:'findPr',forkSession:'forkSession',forkSessionCopy:'forkSessionCopy',getExchanges:'getExchanges',gitDelete:'gitDelete',gitInventory:'gitInventory',newVsCodeSession:'newVsCodeSession',openDocs:'openDocs',openFileAtLine:'openFileAtLine',openFolder:'openFolder',openScratchpad:'openScratchpad',openStore:'openStore',openStoreFolder:'openStoreFolder',openUrl:'openUrl',openVsCode:'openVsCode',ready:'ready',refresh:'refresh',refreshUsage:'refreshUsage',reloadStore:'reloadStore',removeRoot:'removeRoot',renameSession:'renameSession',revealPath:'revealPath',save:'save',saveFile:'saveFile',saveImage:'saveImage',saveTextFile:'saveTextFile',setRoot:'setRoot',setZoom:'setZoom',snapshot:'snapshot',storeStats:'storeStats'});
// clipboard, flush and title only reach a page served to a browser, and the bridge
// there (00-web-bridge.js) takes them before the board's handler below sees them.
const PUSH=Object.freeze({clipboard:'clipboard',exchanges:'exchanges',findResults:'findResults',flush:'flush',gitDelete:'gitDelete',gitInventory:'gitInventory',imageSaved:'imageSaved',live:'live',notice:'notice',sessions:'sessions',state:'state',storeStats:'storeStats',title:'title',usage:'usage',zoom:'zoom'});
function send(type, extra){
  const msg = Object.assign({type}, extra||{});
  // Keys starting with "_" are runtime caches (parsed timestamps) and never persist.
  if(bridge) bridge.postMessage(JSON.stringify(msg, (k,v)=>(typeof k==='string' && k.startsWith('_')) ? undefined : v));
}
let saveTimer=null;
// The store as the host wants it back. Root, window placement and the worktree
// registry are the host's own — it carries them forward whatever arrives, and the
// registry alone is a sixth of the file — so they stay out of every save message.
function storeForSave(){ const {root, window: placement, worktrees, ...rest}=store; return rest; }
function save(){
  if(saveTimer) clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>send(MSG.save,{store:storeForSave()}), 350);
}
// Send a debounced save now rather than in 350 ms. The host calls this on close
// (and waits for the save to land) so an edit made just before Alt+F4 isn't
// lost; the text fields call it on blur so "type, alt-tab away, machine sleeps"
// doesn't lose the last keystrokes either. Returns whether anything was pending.
function flushSave(){
  if(!saveTimer) return false;
  clearTimeout(saveTimer); saveTimer=null;
  send(MSG.save,{store:storeForSave()});
  return true;
}
window.addEventListener('pagehide', flushSave);
if(bridge){
  bridge.addEventListener('message', e=>{
    const m = e.data;                 // already an object (PostWebMessageAsJson)
    if(!m || !m.type) return;
    if(m.type!=='state' && !store) return;   // nothing to apply a message to yet (a zoom echo can beat the first state)
    if(m.type===PUSH.state){
      undoStack.length=0; hideToast();
      sessions = m.payload.sessions||[];
      newSessionsSince = Date.now();
      store = m.payload.store;
      lastDiagnostic = m.payload.diagnostic||null;
      imagesRoot = m.payload.imagesRoot||'';
      imagesBase = m.payload.imagesBase||'';
      normaliseStore();
      // A kept item whose session is back is that session's card again (reclaimSessionCards),
      // and the first sight of a session names its card (rememberTitles).
      const reclaimed=reclaimSessionCards(sessions);
      if(rememberTitles(sessions) || reclaimed) save();
      renderRoots(m.payload.roots || (m.payload.root ? [m.payload.root] : []));
      document.getElementById('auto').checked = !!store.autoRefresh;
      updateZoomLabel();
      updateSortUI();
      updateRecentFilterUI();
      updateTypeFilterUI();
      updateLiveFilterUI();
      applyTheme(); updateThemeUI();
      renderAll(); setStatus();
    } else if(m.type===PUSH.sessions){
      lastDiagnostic = m.payload.diagnostic||null;
      onSessions(m.payload.sessions||[]);
    } else if(m.type===PUSH.live){
      onLive(m.payload);
    } else if(m.type===PUSH.notice){
      showNotice(m.payload||{});
    } else if(m.type===PUSH.usage){
      // The two headline windows go on the Refresh button's tooltip; the response
      // body goes to the JSON viewer, which redraws underneath if it is open.
      const rb=document.getElementById('refbtn');
      if(rb) rb.title='Refresh — rescan the sessions folder now'+((m.payload&&m.payload.text)?'\n\nClaude usage:\n'+m.payload.text:'');
      // A failed poll still carries the last good body, so the viewer keeps showing
      // it rather than emptying out; only a run that never read one leaves it null.
      if(m.payload && m.payload.json){ usageJsonRaw=m.payload.json; usageJsonAt=new Date(); }
      if(usageJsonOpen()) renderUsageJson();
    } else if(m.type===PUSH.zoom){
      // Native Ctrl+/- or Ctrl+scroll happened in the host — sync the label and persist it.
      store.zoom = m.payload.factor; updateZoomLabel(); save();
    } else if(m.type===PUSH.findResults){
      renderFindResults(m.payload);
    } else if(m.type===PUSH.exchanges){
      onExchanges(m.payload);
    } else if(m.type===PUSH.gitInventory){
      onGitInventory(m.payload);
    } else if(m.type===PUSH.gitDelete){
      onGitDelete(m.payload);
    } else if(m.type===PUSH.storeStats){
      onStoreStats(m.payload);
    } else if(m.type===PUSH.imageSaved){
      onImageSaved(m.payload);
    }
  });
}
window.addEventListener('DOMContentLoaded', ()=>{
  document.getElementById('newtag').addEventListener('keydown',ev=>{if(ev.key==='Enter')createTag();});
  // A chip dragged along the tag bar lands anywhere on the bar — gaps, the label,
  // the "+ new tag" box — against whichever chip is nearest (see tagDropTarget).
  // On the wrapper rather than the chips because the chips are rebuilt on every
  // renderTagbar, and the wrapper is what the gaps belong to.
  const tagWrap=document.getElementById('tagbar').closest('.tagwrap');
  tagWrap.addEventListener('dragover',ev=>{
    if(draggingTag===null) return;
    ev.preventDefault(); ev.dataTransfer.dropEffect='move';
    markTagDrop(ev.clientX, ev.clientY);
  });
  tagWrap.addEventListener('drop',ev=>{
    if(draggingTag===null) return;
    ev.preventDefault(); ev.stopPropagation();
    const d=tagDropTarget(ev.clientX, ev.clientY);
    clearTagDropMarks();
    if(d) moveTag(draggingTag, d.tag, d.before);
  });
  // The ⋯ menu closes on a click anywhere else, and on any scroll — it's anchored
  // to a button that a scrolling column will carry away from it.
  document.addEventListener('mousedown',ev=>{
    // The tag list closes on the same rule, but separately: it can be up while the
    // ⋯ menu isn't, and its own rows and chevron call off the press before this.
    if(tagListCtx && !(ev.target.closest && ev.target.closest('#tagList,.tagcombo'))) closeTagList();
    // The ☰ menu closes on a press anywhere but itself or its button (whose own
    // click is the toggle).
    if(appMenuOpen() && !(ev.target.closest && ev.target.closest('#appMenu,#appMenuBtn'))) closeAppMenu();
    if(cardMenuId===null) return;
    if(ev.target.closest && ev.target.closest('#cardMenu,[data-cardmenu],[data-worktree],[data-checklist]')) return;
    closeCardMenu();
  }, true);
  // The ⋯ menu gives up on a scroll; the tag list follows its field instead,
  // because the field still has the focus and the user is still typing into it —
  // and because focusing a freshly drawn combo can scroll its column by itself.
  // Capture-phase, so it sees every element's scroll — including the menu's own
  // branch list, whose first wheel notch must not close the menu under the pointer.
  // The ☰ menu hangs from a button whose place depends on the window width.
  window.addEventListener('resize',()=>closeAppMenu());
  document.addEventListener('scroll',ev=>{
    const t=ev.target;
    const inMenu=t && t.nodeType===1 && t.closest && t.closest('#cardMenu');
    if(!inMenu) closeCardMenu();
    if(tagListCtx) positionTagList();
  }, true);
  wireLinks();   // Ctrl+click on any URL, wherever it was rendered
  wireChecklistTips();   // the checklist badge's hover list, wherever the badge is drawn
  // Find-in-files dialog: Enter runs the search, Escape closes, a backdrop click closes.
  document.getElementById('findQuery').addEventListener('keydown',ev=>{ if(ev.key==='Enter'){ ev.preventDefault(); runFind(); } });
  document.getElementById('findModal').addEventListener('keydown',ev=>{ if(ev.key==='Escape'){ ev.preventDefault(); closeFindDialog(); } });
  document.getElementById('findModal').addEventListener('mousedown',ev=>{ if(ev.target.id==='findModal') closeFindDialog(); });
  // Fork dialog: Ctrl+Enter forks, Escape (or a backdrop click) cancels outright.
  // Plain Enter stays with the textarea, where it makes a new line.
  document.getElementById('forkModal').addEventListener('keydown',ev=>{
    if(ev.key==='Escape'){ ev.preventDefault(); closeForkDialog(); }
    else if(ev.key==='Enter' && (ev.ctrlKey||ev.metaKey)){ ev.preventDefault(); confirmFork(); }
  });
  document.getElementById('forkModal').addEventListener('mousedown',ev=>{ if(ev.target.id==='forkModal') closeForkDialog(); });
  // Usage JSON viewer: a backdrop click closes it, copy takes what is on screen
  // (the indented form, which is what anyone pasting it wants to read). Escape is
  // handled on the document below, not here — see why there.
  document.getElementById('usageModal').addEventListener('mousedown',ev=>{ if(ev.target.id==='usageModal') closeUsageJson(); });
  document.getElementById('usageX').addEventListener('click',()=>closeUsageJson());
  document.getElementById('usageCopy').addEventListener('click',ev=>copyFlash(usageJsonText(), ev.currentTarget));
  // The folders list and store maintenance: same shape as the usage viewer.
  document.getElementById('foldersModal').addEventListener('mousedown',ev=>{ if(ev.target.id==='foldersModal') closeFolders(); });
  document.getElementById('foldersX').addEventListener('click',()=>closeFolders());
  document.getElementById('maintModal').addEventListener('mousedown',ev=>{ if(ev.target.id==='maintModal') closeMaintenance(); });
  document.getElementById('maintX').addEventListener('click',()=>closeMaintenance());
  document.getElementById('maintRefresh').addEventListener('click',()=>{ maintStats=null; renderMaintenance(); send(MSG.storeStats); });
  // Recent filter sizes: the same backdrop and ✕, and Enter in either box means OK.
  // Escape is taken on the document below, which sees it wherever the focus went.
  document.getElementById('recentSizesModal').addEventListener('mousedown',ev=>{ if(ev.target.id==='recentSizesModal') closeRecentSizes(); });
  document.getElementById('recentSizesX').addEventListener('click',()=>closeRecentSizes());
  document.getElementById('recentSizesCancel').addEventListener('click',()=>closeRecentSizes());
  document.getElementById('recentSizesOk').addEventListener('click',()=>confirmRecentSizes());
  document.getElementById('recentSizesReset').addEventListener('click',()=>fillRecentSizes(RECENT_SIZES_DEFAULT));
  ['recentSizeA','recentSizeB'].forEach(id=>document.getElementById(id).addEventListener('keydown',ev=>{ if(ev.key==='Enter'){ ev.preventDefault(); confirmRecentSizes(); } }));
  document.getElementById('usagePoll').addEventListener('click',()=>send(MSG.refreshUsage));
  // The full-size image: the wheel, a double-click and a drag work the picture, and
  // a click on the backdrop around it puts it away (see wireImgView).
  wireImgView();
  // Ctrl+S focuses the search box (overrides the browser's Save dialog).
  document.addEventListener('keydown', e=>{
    if(askOpen) return;               // the ask dialog owns the keyboard while it is up
    // The full-size image sits over everything, so it takes Escape before anything
    // else — including the ⋯ menu, which it can be opened from the far side of.
    if(e.key==='Escape' && imgViewOpen){ e.preventDefault(); closeImgView(); return; }
    // The ☰ menu is a popup like the ⋯ menu below: Escape puts it away first.
    if(e.key==='Escape' && appMenuOpen()){ e.preventDefault(); closeAppMenu(); return; }
    // The ⋯ menu is the innermost thing on screen, so it takes Escape first.
    if(e.key==='Escape' && cardMenuId!==null){ e.preventDefault(); closeCardMenu(); return; }
    // The usage JSON viewer holds nothing you can type into, so a click into the
    // JSON to select some of it leaves the focus on the body — outside the dialog,
    // where a keydown bound to the dialog would never see Escape. Take it here,
    // where the focus doesn't matter.
    if(e.key==='Escape' && usageJsonOpen()){ e.preventDefault(); closeUsageJson(); return; }
    if(e.key==='Escape' && maintOpen() && !askOpen){ e.preventDefault(); closeMaintenance(); return; }
    if(e.key==='Escape' && foldersOpen()){ e.preventDefault(); closeFolders(); return; }
    if(e.key==='Escape' && recentSizesOpen()){ e.preventDefault(); closeRecentSizes(); return; }
    if(e.ctrlKey && !e.shiftKey && !e.altKey && (e.key==='s'||e.key==='S')){
      e.preventDefault();
      const inp=document.getElementById('search');
      inp.focus(); inp.select();
    }
    // Ctrl+Shift+F opens the Find-in-files dialog (mirrors VS Code's shortcut).
    else if(e.ctrlKey && e.shiftKey && !e.altKey && (e.key==='f'||e.key==='F')){
      e.preventDefault();
      openFindDialog();
    }
    // The branches report is the report's peer — same full-window footprint, same
    // Escape. They are never up together (opening either closes the other), so the
    // order of these two branches doesn't matter; it only has to leave Escape to a
    // field that has the focus, exactly as the report does.
    else if(e.key==='Escape' && branchReportOpen){
      if(document.getElementById('findModal').style.display!=='none') return;
      if(e.target.closest && e.target.closest('input,textarea,select')) return;
      e.preventDefault();
      closeBranchReport();
    }
    // Escape closes the report, which is a full-window reading view like the
    // maximised card below — and, like it, leaves Escape to any field that has
    // the focus first. A card maximised OVER the report owns Escape ahead of it
    // (the branch below), which is what peels the layers off in order.
    else if(e.key==='Escape' && reportOpen && maxId===null){
      if(document.getElementById('findModal').style.display!=='none') return;
      if(e.target.closest && e.target.closest('input,textarea,select')) return;
      e.preventDefault();
      closeReport();
    }
    // The maximised card owns F2 and Escape while it's up: it has no board
    // selection of its own (openId is null there), so the branches below skip it.
    else if(e.key==='F2' && maxId!==null && titleEditId!==maxId){
      e.preventDefault();
      beginTitleEdit(maxId);
    }
    // Escape returns the maximised card to the board. Same deal as the open card
    // below: nested controls own Escape first (the textareas blur, the new-tag box
    // dismisses the picker, the find dialog closes itself), so bail for those.
    // A checklist box in the notes isn't one of them: it has no editing to back out
    // of, and keeps the focus after it's ticked, so it would swallow Escape for good.
    else if(e.key==='Escape' && maxId!==null){
      if(document.getElementById('findModal').style.display!=='none') return;
      if(e.target.closest && e.target.closest('input:not(.md-task),textarea,select')) return;
      e.preventDefault();
      if(tagPickerOpen!==null){ tagPickerOpen=null; render(); return; }
      closeCardMax();
    }
    // F2 renames the selected (open) card's title. The title turns into an inline
    // input (Enter saves, Escape / blur cancels — see beginTitleEdit / wireCard).
    else if(e.key==='F2' && openId!==null && titleEditId!==openId){
      e.preventDefault();
      beginTitleEdit(openId);
    }
    // Escape closes the open card — the keyboard twin of clicking outside it.
    // Nested controls own Escape first and are left to it: the title editor stops
    // propagation, the desc/notes textareas blur, the new-tag box dismisses the
    // picker, and the find dialog closes itself. So bail while focus sits in a
    // field or that dialog is up, and unwind the tag picker one layer at a time.
    else if(e.key==='Escape' && openId!==null){
      if(document.getElementById('findModal').style.display!=='none') return;
      if(e.target.closest && e.target.closest('input,textarea,select')) return;
      e.preventDefault();
      if(tagPickerOpen!==null){ tagPickerOpen=null; render(); return; }
      flushPending();
      if(workId===openId) workId=null;   // closed: done with it, so a card kept on screen goes too
      openId=null;
      render(); renderHidden();
    }
  });
  // Remember which card the mouse press began in. A drag-select that starts in a
  // card's text field but releases just outside it produces a click whose target
  // is outside the card — without this we'd wrongly close the card (and the
  // re-render would drop focus and the selection). The tag combo below rides on
  // the same press for the same reason.
  let pressCardId=null;
  document.addEventListener('mousedown', e=>{
    const card=e.target.closest('.card');
    pressCardId = card ? card.dataset.cardId : null;
  }, true);
  // Close the open card when the click is anywhere outside it, and fold the tag
  // combo back to its "+tag" button on the same rule.
  // Capture phase: runs before per-card click handlers, so clicking another card still opens that card.
  document.addEventListener('click', e=>{
    const card=e.target.closest('.card');
    const cardId=card ? card.dataset.cardId : null;
    let redraw=false;
    // The combo unwinds on its own rather than riding along with the open card
    // below: the tag controls work in view mode too, so it can be up on a card
    // that isn't the open one — and while no card is open at all, which is how it
    // used to be left standing until some other card was clicked. Its floating
    // list, and the maximised copy of the same card, count as inside it.
    if(tagPickerOpen!==null && cardId!==tagPickerOpen && pressCardId!==tagPickerOpen
       && !(e.target.closest && e.target.closest('#tagList,.cardmax'))){
      tagPickerOpen=null;
      closeTagList();
      // The field usually blurs on the way out and its own handler clears this;
      // if the press never moved focus, the render below takes the field away
      // without a blur, so clear it here.
      const a=document.activeElement;
      if(a && a.classList && a.classList.contains('tagcombo-input')) editorFocused=false;
      redraw=true;
    }
    if(openId!==null && cardId!==openId && pressCardId!==openId){   // pressCardId: drag-select ended outside the card; keep it open
      openId=null; tagPickerOpen=null; redraw=true;
    }
    // The card you last changed, kept on screen while it no longer matches the
    // filters (updateKept), goes on the same rule — except that its own popups (the
    // tag list, the ⋯ menu, the checklist) and its maximised view are part of it.
    let redrawHidden=false;
    if(workId!==null && cardId!==workId && pressCardId!==workId
       && !(e.target.closest && e.target.closest('#tagList,#cardMenu,.cardmax'))){
      if(keptIds.has(workId) && !newItemPins.ids.has(workId)) redraw=redrawHidden=true;   // a new item stays held either way
      workId=null;
    }
    pressCardId=null;   // one press, one decision — a keyboard-driven click after it inherits nothing
    if(redraw){ flushPending(); render(); }
    if(redrawHidden) renderHidden();
  }, true);
  // Bucket drags over the board's empty areas — the gaps between stacks, the
  // space below a short stack, the run-out past the last column — resolve to a
  // drop target too, so placing a bucket doesn't require pixel-hunting a column.
  // (Attached once here: the board element survives render()'s innerHTML reset.)
  // Sideways auto-scroll for every drag, card or bucket. On the document because
  // the pointer that most needs it is the one sitting past the board's edge —
  // over the side panel, or over the window chrome — where no board or column
  // handler fires. Capture phase so a handler that stops propagation can't mute it.
  document.addEventListener('dragover',e=>{ if(dragActive()) updateBoardAutoScroll(e.clientX); }, true);
  document.addEventListener('dragend',stopAutoScroll,true);
  document.addEventListener('drop',stopAutoScroll,true);
  // Whatever is dragged in from outside and not taken by a summary notes field is
  // refused here, last, after every handler below the document has had its chance.
  document.addEventListener('dragenter',refuseExternalDrop);
  document.addEventListener('dragover',refuseExternalDrop);
  document.addEventListener('drop',refuseExternalDrop);
  const boardEl=document.getElementById('board');
  boardEl.addEventListener('dragover',e=>{
    if(!draggingBucket) return;
    if(e.target.closest('.col')) return;      // the column's own handler marks these
    e.preventDefault();
    markBoardDrop(e.clientX, e.clientY);
  });
  boardEl.addEventListener('drop',e=>{
    if(!draggingBucket) return;
    if(e.target.closest('.col')) return;      // the column's own handler took it (and stops propagation)
    e.preventDefault();
    const t=boardBucketTarget(e.clientX, e.clientY);
    clearColMarks();
    if(!t) return;
    if(t.type==='stackAt') dropBucket(draggingBucket, t.col.dataset.bucket, t.zone);
    else dropBucketAsColumn(draggingBucket, t.beforeStack);
  });
  // Pager upkeep. The observer covers everything that changes the board's own box —
  // window resize, zoom (WebView2 zoom resizes the layout viewport), the hidden
  // panel opening — while renderNow and the column-resize commit call the runway
  // directly for the changes that only move content inside an unchanged box.
  boardEl.addEventListener('scroll', updatePageBtns, {passive:true});
  new ResizeObserver(()=>updateBoardRunway()).observe(boardEl);
  if(bridge) send(MSG.ready);
  else { demo(); }   // standalone preview when opened outside the app
  // 10s cadence keeps the "Claude last timestamp" relative labels current.
  // Only touches their textContent, so it never disturbs drag / edit / scroll / open card.
  setInterval(tickAges, 10000);
});
