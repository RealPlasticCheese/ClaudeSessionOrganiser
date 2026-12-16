// Claude Session Organiser — the board script, part 12 of 14: the maximised card, its fields, pictures in notes and pulled exchanges.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- maximised card ----
// One card at full window size. It shows the same fields as an open card and
// writes through the same mutators (setDesc / setNotes / addCardTag / untag), so
// it's the card at another size rather than a second editor — but the space is
// spent differently: the status note keeps its natural height (one line by
// default, growing with its content, up to the line count set by dragging the
// divider under it) and the summary notes take everything left over.
// Auto-refresh pauses while it's up (see paused()), so the card can't be rebuilt
// from under the caret — except for the scan that turns the item on show into its
// new session (see holdScan).
function openCardMax(id, fromReport=false){
  maxId=id;
  // From the report, the card layers over it (see .cardmax-overlay.over-report)
  // rather than replacing it, so closing lands back on the report mid-read.
  maxFromReport = !!(fromReport && reportOpen);
  const ov=document.getElementById('cardMaxOverlay');
  if(ov) ov.classList.toggle('over-report', maxFromReport);
  mxDescEdit=false;                     // both fields open read-only, so their links are Ctrl+clickable
  mxNotesEdit=false; mxNotesScroll=0;   // opens rendered — reading is why you came here
  openId=null; tagPickerOpen=null;   // the board's inline editor would only sit hidden behind the overlay
  render();                          // tail-calls renderCardMax, which fills the overlay
}
function closeCardMax(){
  if(maxId===null) return;
  maxId=null; tagPickerOpen=null;
  const back=maxFromReport && reportOpen;
  maxFromReport=false;
  const ov=document.getElementById('cardMaxOverlay');
  if(ov){ ov.style.display='none'; ov.innerHTML=''; ov.classList.remove('over-report'); }
  flushPending();                    // the overlay was pausing auto-refresh; catch up now
  render();
  // Back over the report: redraw it so edits made in the card (title, status note,
  // tags) show, holding its scroll position — expansions are state and survive.
  if(back){
    const body=document.querySelector('#reportOverlay .report-body');
    const sc=body?body.scrollTop:0;
    renderReport();
    const nb=document.querySelector('#reportOverlay .report-body');
    if(nb) nb.scrollTop=sc;
  }
}
// Rebuilt from state on every board render (renderNow's tail call). That render is
// deferred while one of these textareas has focus — the same protection the board's
// card editors get from editingTextField() — so typing never loses the caret.
function renderCardMax(){
  const ov=document.getElementById('cardMaxOverlay');
  if(!ov) return;
  endBlock();                        // its field is about to be rebuilt
  if(maxId===null){ ov.style.display='none'; ov.innerHTML=''; return; }
  // findItem, not allItems: the view opens from the panel's Gone views too, on a card
  // whose session has gone (an orphan — see orphanItems).
  const s=findItem(maxId);
  const c=s ? cardOf(s.id) : null;
  // The card can go away underneath the overlay — flagged deleted, removed, or dropped
  // by a scan — and then there's nothing left to show. Hidden is not one of those: the
  // view opens from the Hidden panel too, and it's the only place a hidden card's
  // summary notes can be read.
  if(!s || !c || c.deleted){ closeCardMax(); return; }
  const nonClaude=!!c.nonClaude;
  const orphan=!!s.orphan;
  const awaiting=isAwaiting(s.id);
  // The card's stacked header lines read better as one meta line at this size.
  const meta=[];
  // First in the line, because it's the one fixed point: when this conversation
  // started. A non-Claude item has no transcript, so it has no created stamp.
  if(!nonClaude && s.firstActivityUtc)
    meta.push(`<span title="First recorded turn in the session log — ${esc(fullTimestamp(s.firstActivityUtc))}">Session created: ${esc(formatCreated(s.firstActivityUtc))}</span>`);
  meta.push(editedStampHtml(s.id, c));
  if(c.hidden) meta.push(c.hiddenUtc ? 'Hidden: '+esc(formatEdited(c.hiddenUtc)) : 'Hidden');
  if(nonClaude) meta.push(awaiting ? 'Waiting for the new session…' : 'NON-Claude item');
  else if(orphan) meta.push(`<span title="The session file is in no watched folder any more. The card keeps what you wrote on it">Session gone from disk</span>`);
  else if(s.latestActivityUtc) meta.push(liveIconHtml(s.id)+'Claude last timestamp: '+esc(formatActivity(s.latestActivityUtc)));
  if(!nonClaude && s.usage) meta.push(`<span title="${esc(usageTooltip(s.usage))}">${esc(usageLine(s.usage))}</span>`);
  // A non-Claude item keeps the colours it has on the board (see .cardmax.nonclaude).
  let h=`<div class="cardmax${maxWordWrap()?'':' nowrap'}${nonClaude?' nonclaude':''}${awaiting?' awaiting':''}">`;
  h+='<div class="cardmax-head"><div class="cardmax-headtext">';
  h+=titleRowHtml(s, titleEditId===s.id, nonClaude);
  if(meta.length) h+=`<div class="cardmax-meta">${meta.join(' · ')}</div>`;
  h+='</div>';
  h+=fmtBarHtml();
  h+=`<label class="mx-toggle" title="Untick to stop the status note and the summary notes wrapping: each line runs on past the edge and the field scrolls sideways — for a pasted log, a table of figures or a long path. It applies to every card"><input type="checkbox" id="mx-wrap"${maxWordWrap()?' checked':''}> Word wrap</label>`;
  h+=`<button id="mx-close" class="iconbtn-card" title="Back to the ${maxFromReport?'report':'board'} (Esc)"><svg class="ic" viewBox="0 0 24 24"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg></button>`;
  h+='</div>';
  h+='<div class="cardmax-body">';
  const lines=statusNoteLines();
  h+=`<div class="cardmax-status${lines?' capped':''}"${lines?` style="--mx-status-lines:${lines}"`:''}>${mxStatusHtml(c)}</div>`;
  h+='<div class="mx-split" id="mx-split" title="Drag to set how many lines of the status note show before it scrolls. It applies to every card · double-click to go back to the default"></div>';
  h+='<div class="chips">';
  c.tags.forEach(t=>{ h+=cardChipHtml(c, t, true); });
  if(tagPickerOpen===s.id) h+=tagComboHtml('mx-tagcombo');
  else                     h+=`<button class="addtag-btn" data-addtag="${s.id}" title="Add a tag — the field opens ready to type: a name that already exists is offered in the list under it, anything else is made on the spot">+tag<svg class="ic" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg></button>`;
  h+='</div>';
  // Summary notes, in one of two modes. Rendered is the default: the field exists
  // to hold documents, and a pasted Claude response is Markdown. Click the text (or
  // the switch) for the raw source, which is what actually gets stored.
  h+=`<div class="cardmax-notes"><div class="cardmax-label">Summary notes<button class="md-toggle" id="mx-notes-toggle" title="${mxNotesEdit?'Show the notes rendered as Markdown':'Edit the raw Markdown source'}">${mxNotesEdit?'Preview':'Edit'}</button></div>`;
  h+= mxNotesEdit
    ? `<textarea class="note-edit" id="mx-notes" placeholder="Edit summary notes…">${esc(c.notes)}</textarea>`
    : `<div class="note-view md" id="mx-notes-view">${c.notes ? mdToHtml(c.notes) : '<div class="md-empty">No Summary notes — click to add</div>'}</div>`;
  h+='</div>';
  h+='</div>';
  // Same ⋯ menu as a board card, minus its Report item — this view carries Report
  // as a labelled button instead. That leaves a non-Claude item nothing to put in
  // it, so it gets no ⋯ button here.
  const menuBtn = cardMenuBtnHtml(s.id, false);
  const vscodeBtn = vscodeBtnHtml(s, nonClaude);
  // Report on just this session: the board's report window, scoped to one card. An
  // orphan has no conversation left to report on.
  const reportBtn = orphan ? '' : `<button data-report-card="${s.id}" title="Report on this session alone — its status note, tags and the tail of the conversation, in the report window">Report</button>`;
  const exportBtn = `<button id="mx-export" title="Export this card as a Markdown file — title, meta, tags, status note and the full summary notes">Export…</button>`;
  const convertBtn = !nonClaude ? '' : awaiting
    ? `<button data-cancel-convert="${s.id}" title="Stop waiting for a new session — the card stays an item.">Cancel</button>`
    : `<button data-convert="${s.id}" title="Open a new Claude session in VS Code and turn this item into it.">Convert</button>`;
  // There's no point offering to hide what's already hidden, so a hidden card gets
  // the Hidden panel's own pair in that slot — and an orphan the Gone views' buttons.
  const stateBtns = orphan ? orphanStateBtns(s.id, c, true)
    : c.hidden
    ? restoreBtnHtml(s.id)+deleteBtnHtml(s.id)
    : hideBtnHtml(s.id);
  // Pull the last exchange straight out of the transcript. Items have no
  // transcript, and an orphan has lost its, so they don't get the button.
  const pullBtn = nonClaude || orphan ? '' : `<button data-pull="${s.id}" title="Read the last exchange in this session — what you asked and everything Claude said in reply, raw Markdown straight from the .jsonl with the ## and ** still in it — and add it to the top of the summary notes">Pull last exchange</button>`;
  // Items keep notes too, so this one is offered on every card.
  const checklistBtn = `<button id="mx-checklist" title="Add a ${CHECKLIST_ITEMS.length}-item checklist to the summary notes — at the caret while you're editing them, otherwise at the top. Tick its boxes in the rendered notes. For one box at a time, press F4 on an empty line while editing.">Add checklist</button>`;
  h+=`<div class="cardmax-foot"><div class="mx-msg" id="mx-msg"></div><div class="card-actions">${vscodeBtn}${menuBtn}${worktreeBtnHtml(s)}${convertBtn}${reportBtn}${exportBtn}${pullBtn}${checklistBtn}${stateBtns}<button id="mx-closebtn" title="Back to the board (Esc)">Close</button><span class="mx-hint">Press F3 to add a timestamp when editing text</span><span class="mx-hint">Ctrl+F3 stamps the start of the field and replaces an existing stamp at the start of the field</span><span class="mx-hint">F4 adds a checklist box on an empty line of the summary notes</span><span class="mx-hint">Alt+drag selects a block of text to type, paste or delete on every line at once</span></div></div>`;
  h+='</div>';
  ov.innerHTML=h;
  ov.style.display='flex';
  wireCardMax(ov,s);
}
function wireCardMax(ov,s){
  document.getElementById('mx-close').onclick=()=>closeCardMax();
  document.getElementById('mx-closebtn').onclick=()=>closeCardMax();
  const mxExport=document.getElementById('mx-export'); if(mxExport) mxExport.onclick=()=>exportCard(s.id);
  // rename / copy-title / resume-in-VS-Code / reveal-in-Explorer / copy-path (shared with board cards)
  wireSharedCardControls(ov);
  ov.querySelectorAll('[data-hide]').forEach(b=>b.onclick=()=>{const id=b.getAttribute('data-hide'); closeCardMax(); hideCard(id);});
  ov.querySelectorAll('[data-restore]').forEach(b=>b.onclick=()=>restoreCard(b.getAttribute('data-restore')));
  ov.querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>confirmDeleteCard(b.getAttribute('data-delete')));
  ov.querySelectorAll('[data-convert]').forEach(b=>b.onclick=()=>convertItem(b.getAttribute('data-convert')));
  ov.querySelectorAll('[data-report-card]').forEach(b=>b.onclick=()=>openReport(b.getAttribute('data-report-card')));
  ov.querySelectorAll('[data-cancel-convert]').forEach(b=>b.onclick=()=>cancelConvert(b.getAttribute('data-cancel-convert')));
  wireOrphanBtns(ov);   // Keep as item / Remove, on an orphan's card
  // Tag controls run off the same shared state as the board card's, so the picker
  // opens in both places at once; the overlay is wired last, so it keeps focus.
  ov.querySelectorAll('[data-addtag]').forEach(b=>b.onclick=()=>{tagPickerOpen=s.id;renderCards();});
  ov.querySelectorAll('[data-untag]').forEach(x=>x.onclick=()=>untag(s.id,x.getAttribute('data-untag')));
  ov.querySelectorAll('[data-park-tag]').forEach(x=>x.oncontextmenu=ev=>{ev.preventDefault();toggleParkedTag(s.id,x.getAttribute('data-park-tag'));});
  wireTagCombo(ov, s.id, 'mx-tagcombo');
  // The status note owns its own wiring — it swaps modes without a full re-render,
  // so the same function has to run again after each swap.
  wireMxStatus(ov,s);
  const split=ov.querySelector('#mx-split');
  if(split){
    split.addEventListener('mousedown', ev=>startStatusSplit(ev, ov, split));
    split.addEventListener('dblclick', ev=>resetStatusSplit(ev, ov));
  }
  // The Word wrap box. Taking the mousedown's default keeps the focus, and the caret,
  // in whichever field had it — and with no blur, no deferred render can rebuild the
  // box between the press and the click, the trap the Preview / Edit switch dodges.
  const wrapLbl=ov.querySelector('.mx-toggle');
  if(wrapLbl) wrapLbl.addEventListener('mousedown', ev=>ev.preventDefault());
  const wrap=ov.querySelector('#mx-wrap');
  if(wrap) wrap.onchange=()=>setMaxWordWrap(ov, wrap.checked);
  // The B / I / U / S / code buttons act on mousedown with its default taken away,
  // like the checklist button below: that keeps the focus in the editor, and the
  // highlight in the rendered notes, so there's still a selection to act on — and no
  // blur gets to redraw the button out from under the click. A click with no mouse
  // behind it (Enter or Space on the focused button) is the keyboard's way in.
  ov.querySelectorAll('[data-fmt]').forEach(b=>{
    const kind=b.getAttribute('data-fmt');
    b.onmousedown=ev=>{ if(ev.button!==0) return; ev.preventDefault(); formatNotes(s.id, kind); };
    b.onclick=ev=>{ if(ev.detail===0) formatNotes(s.id, kind); };
  });
  // Summary notes, wired like the card's: Ctrl+F3 rewrites the leading stamp, F3 inserts
  // one at the caret, F4 a checklist box on an empty line, the formatting keys format
  // the selection, Escape drops back to the rendered view.
  const notes=ov.querySelector('#mx-notes');
  if(notes){
    notes.addEventListener('focus',()=>editorFocused=true);
    // flushPending: a scan held while you typed may be the one that makes this item its session.
    notes.addEventListener('blur',()=>{editorFocused=false;paintChecklistBadges(s.id);flushPending();flushRenders();flushSave();});
    notes.addEventListener('keydown',ev=>{
      const kind=fmtKey(ev);
      if(kind){ ev.preventDefault(); formatEditor(notes, kind); }
      else if(ev.key==='F3' && (ev.ctrlKey||ev.metaKey)){ ev.preventDefault(); stampField(notes); }
      else if(ev.key==='F3' && !ev.ctrlKey && !ev.metaKey){ ev.preventDefault(); insertStamp(notes); }
      else if(plainF4(ev)){ ev.preventDefault(); insertChecklistItem(s.id, notes); }
      // Escape leaves the raw source for the rendered view, which is the same "get
      // me out of this field" gesture one layer out.
      else if(ev.key==='Escape'){ ev.preventDefault(); setNotesMode(false); }
    });
    // No growing here — the field already owns the rest of the panel and scrolls
    // inside it, picking up where the rendered view left off.
    notes.addEventListener('input',()=>setNotes(s.id,notes.value));
    notes.scrollTop=mxNotesScroll;
    wireBlockSelect(notes);          // Alt+drag: see the block selection section
    wireTabs(notes);
  }
  // Pictures: pasted into the editor, or dropped anywhere on the notes panel — at
  // the caret in Edit, at the end in Preview, where they show as soon as they save.
  wireNotesImages(ov.querySelector('.cardmax-notes'), notes, s.id);
  // The Preview / Edit switch fires on mousedown, not click: a click would first
  // blur the textarea, and a blur that triggers a deferred board render would
  // replace this very button before the click could land on it.
  const toggle=ov.querySelector('#mx-notes-toggle');
  if(toggle) toggle.onmousedown=ev=>{ ev.preventDefault(); setNotesMode(!mxNotesEdit); };
  const view=ov.querySelector('#mx-notes-view');
  if(view){
    // Scroll position is carried across mode switches (and pinned to the bottom
    // after a pull, which passes a deliberately huge value the browser clamps).
    view.scrollTop=mxNotesScroll;
    requestAnimationFrame(()=>{ view.scrollTop=mxNotesScroll; });
    // A plain click anywhere in the rendered notes — links included — is "let me
    // edit this", with the caret where the click landed. Only Ctrl+click follows a
    // link, and wireLinks stops that click before it reaches here, so the two
    // gestures never collide. A drag that selected something is left alone, same as
    // the card's fields: that gesture was "let me copy this", and the raw source
    // would throw the selection away.
    view.addEventListener('click',ev=>{
      const sel=window.getSelection && window.getSelection();
      if(sel && !sel.isCollapsed && view.contains(sel.anchorNode)) return;
      setNotesMode(true, notesClickPoint(view, ev.clientX, ev.clientY));
    });
    // Checklist boxes draw disabled (see mdList); here, and only here, they tick. The
    // click stops at the box — a tick is not "let me edit" — and the new state is
    // written straight into the source line the box came from.
    view.querySelectorAll('input.md-task').forEach(cb=>{
      cb.disabled=false;
      cb.addEventListener('click',ev=>ev.stopPropagation());
      cb.addEventListener('change',()=>tickNoteTask(s.id, Number(cb.getAttribute('data-task-line')), cb.checked));
    });
  }
  // Acts on mousedown, like the Preview / Edit switch and for the same reason — and
  // one more: taking the default away keeps the focus in the editor, so the caret
  // the checklist goes in at is still there. A click with no mouse behind it (Enter
  // or Space on the focused button) is the keyboard's way in.
  const checklist=ov.querySelector('#mx-checklist');
  if(checklist){
    checklist.onmousedown=ev=>{ if(ev.button!==0) return; ev.preventDefault(); addChecklist(s.id); };
    checklist.onclick=ev=>{ if(ev.detail===0) addChecklist(s.id); };
  }
  ov.querySelectorAll('[data-pull]').forEach(b=>b.onclick=()=>{
    b.disabled=true; b.textContent='Reading…';
    mxMsg('Reading the transcript…');
    // The same door the report reads through, tagged so the reply lands here
    // rather than in the report's cache.
    send(MSG.getExchanges,{id:b.getAttribute('data-pull'), count:1, tag:'pull'});
  });
}
// ---- a card's text fields, in their two modes ----
// A field reads before it edits: it shows as text until you click it, and goes back
// when it loses focus. That read-only face is the whole point — it's the mode where
// a URL in the text is a real link you can Ctrl+click, which a textarea can never
// be. Everything else about the field is unchanged: same metrics, same auto-grow,
// same F3 / Ctrl+F3 stamping, same save-as-you-type once you're in it.
//
// The text is linkified, not rendered as Markdown. These are the card's own compact
// fields; rendering them would reinterpret the *, # and | in whatever you typed, and
// resize the card every time you started or stopped editing. (The maximised card's
// summary notes ARE rendered — that view exists to read a document in, and it has
// its own Preview / Edit switch. See setNotesMode.)
const F_DESC={
  key:'description', state:'desc', edit:'desc-edit', view:'desc-view', save:setDesc,
  placeholder:'Edit status note…', empty:'No status note',
  hint:'Click to edit · Ctrl+click a link to open it', emptyHint:'Click to add a status note',
};
const F_NOTES={
  key:'notes', state:'notes', edit:'note-edit', view:'note-view', save:setNotes,
  placeholder:'Edit summary notes…', empty:'No Summary notes',
  hint:'Click to edit · Ctrl+click a link to open it', emptyHint:'Click to add summary notes',
};
function fieldHtml(f, c, editing, id){
  const v=c[f.key];
  if(editing) return `<textarea class="${f.edit}" id="${id}" placeholder="${f.placeholder}" rows="1">${esc(v)}</textarea>`;
  return v
    ? `<div class="${f.view}" title="${f.hint}">${linkify(esc(String(v).replace(CTRL_RE,'')))}</div>`
    : `<div class="${f.view} placeholder" title="${f.emptyHint}">${f.empty}</div>`;
}
// Swap a field for the other mode's, in place. A full re-render would rebuild the
// whole card (or the whole overlay) — and since the swap back is triggered by the
// textarea losing focus, that would tear down whatever button you clicked to take
// the focus away, in the gap between its mousedown and its mouseup, so the click you
// meant would never land. `wire` re-attaches the handlers to the new element.
function swapField(scope, f, c, editing, id, wire){
  const cur=scope.querySelector('.'+f.edit+',.'+f.view);
  if(!cur) return;
  const scroll=cur.scrollTop;      // the two faces hold the same text at the same size
  const tmp=document.createElement('div');
  tmp.innerHTML=fieldHtml(f, c, editing, id);
  const next=tmp.firstElementChild;
  cur.replaceWith(next);
  next.scrollTop=scroll;
  wire();
}
// Start editing with the caret where the click landed, so clicking into the field
// feels like clicking into a textarea rather than being bounced to the end.
function focusField(t, caret){
  if(!t) return;
  t.focus();
  const n=(caret===null||caret===undefined) ? t.value.length : Math.min(caret, t.value.length);
  try{ t.setSelectionRange(n,n); }catch{}
  fitField(t);
}
// Tall enough for every line the field holds. scrollHeight comes rounded to a whole
// pixel, and two 18.2px lines rounded down to 36 leave the field scrolling by a
// fraction, scroll bar and all — hence the extra pixel. A sideways scroll bar (the
// maximised card with Word wrap off) is drawn inside the height, so its height is
// added back; a field without one adds nothing.
function fitField(t){
  t.style.height='auto';
  t.style.height=(t.scrollHeight+1+t.offsetHeight-t.clientHeight)+'px';
}
// Handlers for whichever of the two the field currently is. `setMode(edit, caret)`
// is the host's own swap — it re-runs this function afterwards.
function wireField(scope, f, s, id, setMode){
  if(!scope) return;
  const view=scope.querySelector('.'+f.view);
  // Ctrl+click never reaches here — wireLinks takes that one in the capture phase
  // and opens the link — so a click that does get through means "let me edit".
  if(view) view.addEventListener('click',ev=>{
    ev.stopPropagation();          // the card's own click handler would close the card
    // A drag that selected some of the text also ends in a click. That gesture was
    // "let me copy this", so leave the field as it is — swapping in the textarea
    // would throw the selection away.
    const sel=window.getSelection && window.getSelection();
    if(sel && !sel.isCollapsed && view.contains(sel.anchorNode)) return;
    setMode(true, caretOffsetFromPoint(view, ev.clientX, ev.clientY));
  });
  const t=scope.querySelector('#'+id);
  if(!t) return;
  t.addEventListener('focus',()=>editorFocused=true);
  t.addEventListener('blur',()=>{
    editorFocused=false;
    setMode(false);                // click away = back to the readable, clickable view
    // The card stays open, so no render redraws its checklist badge — leaving by
    // Escape, Tab or the other field would otherwise keep the old ticks on it.
    if(f===F_NOTES) paintChecklistBadges(s.id);
    flushPending();
    flushRenders();
    flushSave();
  });
  t.addEventListener('keydown',ev=>{
    // Formatting too: the status note is never rendered, so its marks would only
    // ever show as marks.
    const kind=f===F_NOTES && fmtKey(ev);
    if(kind){ ev.preventDefault(); formatEditor(t, kind); }
    else if(ev.key==='F3' && (ev.ctrlKey||ev.metaKey)){ ev.preventDefault(); stampField(t); }
    else if(ev.key==='F3' && !ev.ctrlKey && !ev.metaKey){ ev.preventDefault(); insertStamp(t); }
    // Checklists are a summary notes thing — the status note isn't rendered, so a box
    // there would never draw.
    else if(f===F_NOTES && plainF4(ev)){ ev.preventDefault(); insertChecklistItem(s.id, t); }
    // Escape drops focus, and the blur above puts the view back — a second press
    // then closes the card, via the global handler.
    else if(ev.key==='Escape'){ ev.preventDefault(); t.blur(); }
  });
  // Grown to however many lines it holds; CSS caps each field (4 lines on a card,
  // a third of the window or the divider's line count for the maximised status
  // note) and scrolls past that.
  const grow=()=>fitField(t);
  requestAnimationFrame(grow);
  t.addEventListener('input',()=>{f.save(s.id,t.value); grow(); paintKept();});
}
// ---- maximised card: the status note ----
function mxStatusHtml(c){
  return '<div class="cardmax-label">Status note</div>'+fieldHtml(F_DESC, c, mxDescEdit, 'mx-desc');
}
function setDescMode(edit, caret){
  const ov=document.getElementById('cardMaxOverlay');
  const box=ov && ov.querySelector('.cardmax-status');
  const s=maxId===null ? null : findItem(maxId);
  if(!box || !s) return;
  mxDescEdit=edit;
  swapField(box, F_DESC, cardOf(s.id), edit, 'mx-desc', ()=>wireMxStatus(ov,s));
  if(edit) focusField(ov.querySelector('#mx-desc'), caret);
}
function wireMxStatus(ov,s){
  const box=ov.querySelector('.cardmax-status');
  wireField(box, F_DESC, s, 'mx-desc', (edit,caret)=>setDescMode(edit,caret));
  if(!box) return;
  wireBlockSelect(box.querySelector('#mx-desc'));
  wireTabs(box.querySelector('#mx-desc'));
  // An Alt+drag can start on the read-only face too. The editor has the same metrics,
  // so it opens with the text exactly where it was, and the block starts in it.
  const view=box.querySelector('.desc-view');
  if(view) view.addEventListener('mousedown', ev=>{
    if(ev.button!==0 || !ev.altKey) return;
    ev.preventDefault();
    // Caret under the pointer, as a click would put it: the end could scroll a long
    // note away from where the drag began.
    setDescMode(true, caretOffsetFromPoint(view, ev.clientX, ev.clientY));
    const ed=box.querySelector('#mx-desc');
    if(ed) blockMouseDown(ev, ed);
  });
}
// ---- maximised card: the divider under the status note ----
// Dragging it sets how many lines of the status note show before the note scrolls.
// It's one setting, not one per card (store.statusNoteLines): set it to five on one
// card and every card opens with at most five lines of status note, fewer if that's
// all it holds. Until it's first dragged, and after a double-click, the note takes
// its natural height up to the stylesheet's cap.
//
// The drag moves in whole lines, so the note never stops halfway through one. It
// can't go past the text this card's note holds, since there's nothing below that
// to show, and it can't squeeze the summary notes below their min-height.
const STATUS_LINES_MAX=500;
function validStatusLines(n){ return Number.isInteger(n) && n>=1 && n<=STATUS_LINES_MAX; }
function statusNoteLines(){ return store && validStatusLines(store.statusNoteLines) ? store.statusNoteLines : null; }
// The cap goes on the note's box, and the field inside it reads it from there: the
// field is swapped for its other face every time you click in or out (swapField),
// and the box stays.
function setStatusLines(box, n){
  if(!box) return;
  box.classList.toggle('capped', n!==null);
  if(n===null) box.style.removeProperty('--mx-status-lines');
  else box.style.setProperty('--mx-status-lines', String(n));
}
function startStatusSplit(e, ov, split){
  if(e.button!==0) return;
  const box=ov.querySelector('.cardmax-status');
  const field=box && box.querySelector('.desc-edit,.desc-view');
  const notes=ov.querySelector('.cardmax-notes');
  if(!field || !notes) return;
  // No text selection while dragging, and an open status note editor keeps the focus.
  e.preventDefault();
  const lineH=parseFloat(getComputedStyle(field).lineHeight) || 18;
  const startH=field.getBoundingClientRect().height, startY=e.clientY;
  // The tolerances absorb the browser rounding a 18.2px line to whole pixels.
  const textLines=Math.max(1, Math.ceil(field.scrollHeight/lineH - 0.05));
  const spare=Math.max(0, notes.getBoundingClientRect().height - (parseFloat(getComputedStyle(notes).minHeight)||0));
  const maxLines=Math.max(1, Math.min(textLines, Math.floor((startH+spare)/lineH + 0.05)));
  let lines=null;
  split.classList.add('active');
  document.body.classList.add('mx-splitting');
  const onMove=ev=>{
    const dy=ev.clientY-startY;
    // A press that wobbles a pixel or two is a click, and saves nothing.
    if(lines===null && Math.abs(dy)<3) return;
    const n=Math.max(1, Math.min(maxLines, Math.round((startH+dy)/lineH)));
    if(n===lines) return;
    lines=n;
    setStatusLines(box, n);
  };
  const onUp=()=>{
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('mouseup', onUp, true);
    split.classList.remove('active');
    document.body.classList.remove('mx-splitting');
    if(lines===null || lines===statusNoteLines()) return;
    store.statusNoteLines=lines;
    save();
  };
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('mouseup', onUp, true);
}
// Double-click: back to the default, on every card.
function resetStatusSplit(e, ov){
  e.preventDefault();
  if(statusNoteLines()===null) return;
  delete store.statusNoteLines;
  setStatusLines(ov.querySelector('.cardmax-status'), null);
  save();
}
// ---- maximised card: word wrap ----
// The Word wrap box in the head. Untick it and no line in the status note or the
// summary notes wraps: each runs on past the edge and the field scrolls sideways.
// Both faces of both fields follow it — the rendered notes keep a paragraph's lines
// apart with <br>, so unwrapped they show the source's own lines. One setting for
// every card (store.maxCardWordWrap), like the divider's line count.
function maxWordWrap(){ return !store || store.maxCardWordWrap!==false; }
// Switched in place rather than by a re-render, so an open editor keeps its caret
// and its scroll.
function setMaxWordWrap(ov, on){
  if(!store) return;
  store.maxCardWordWrap=!!on;
  save();
  endBlock();                        // the rows it was cut from have just rewrapped
  const box=ov.querySelector('.cardmax');
  if(box) box.classList.toggle('nowrap', !on);
  const desc=ov.querySelector('#mx-desc');
  if(desc) fitField(desc);           // it holds a different number of rows now
}
// ---- maximised card: Tab ----
// In the maximised card's two editors Tab types a tab rather than moving the focus on:
// it's the view long notes are written in, where text gets lined up in columns and a
// list item gets nested under the one above. With a selection across lines, Tab
// indents each of them instead — a tab on the front of every line with anything on
// it — and Shift+Tab takes one level back off each line it's on, selection or not: a
// tab, or failing that up to two spaces, which is what nests a list item. Escape is
// still the way out of the field. A board card's fields don't get this; there, Tab is
// the way from the status note to the summary notes.
const TAB_OUTDENT_SPACES=2;
// What Tab (outdent=false) or Shift+Tab does to `value` with s..e selected: the new
// value and selection, as {text, s, e}. The text comes back unchanged when there was
// nothing to take off.
function tabEdit(value, s, e, outdent){
  const v=String(value);
  if(!outdent && !v.slice(s, e).includes('\n')) return {text:v.slice(0, s)+'\t'+v.slice(e), s:s+1, e:s+1};
  // A selection that ends at the very start of a line leaves that line out.
  const last=e>s && v[e-1]==='\n' ? e-1 : e;
  let text='', at=0, ns=s, ne=e;
  for(let ls=s>0 ? v.lastIndexOf('\n', s-1)+1 : 0; ; ){
    const nl=v.indexOf('\n', ls), le=nl<0 ? v.length : nl;
    let add='', cut=0;
    if(!outdent){ if(le>ls) add='\t'; }
    else if(v[ls]==='\t') cut=1;
    else while(cut<TAB_OUTDENT_SPACES && v[ls+cut]===' ') cut++;
    text+=v.slice(at, ls)+add;
    at=ls+cut;
    // An end of the selection past the line's start moves with its text; one right on
    // it stays put, so a selection from the start of a line takes in its new tab.
    if(s>ls) ns+=add.length-Math.min(cut, s-ls);
    if(e>ls) ne+=add.length-Math.min(cut, e-ls);
    if(last<=le) break;
    ls=le+1;
  }
  return {text:text+v.slice(at), s:ns, e:ne};
}
function tabEditor(ta, outdent){
  const r=tabEdit(ta.value, ta.selectionStart, ta.selectionEnd, outdent);
  if(r.text!==ta.value) replaceEditorText(ta, r.text, r.s, r.e);
  else try{ ta.setSelectionRange(r.s, r.e); }catch{}
}
// Ctrl+Tab and Alt+Tab aren't ours to take.
function plainTab(ev){ return ev.key==='Tab' && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.isComposing; }
function wireTabs(ta){
  if(!ta) return;
  ta.addEventListener('keydown', ev=>{
    if(!plainTab(ev)) return;
    ev.preventDefault();
    tabEditor(ta, ev.shiftKey);
  });
}
// The place in the text under a point on screen, as {node, offset}, or null if the
// browser won't say.
function caretFromPoint(x, y){
  if(document.caretRangeFromPoint){
    const r=document.caretRangeFromPoint(x,y);
    return r ? {node:r.startContainer, offset:r.startOffset} : null;
  }
  if(document.caretPositionFromPoint){
    const p=document.caretPositionFromPoint(x,y);
    return p ? {node:p.offsetNode, offset:p.offset} : null;
  }
  return null;
}
// Character offset into `root`'s text at a point on screen, or null if the browser
// won't say (or the point missed the text). The read-only view holds exactly the
// characters the textarea does — linkify only wraps some of them in anchors — so an
// offset counted across its text nodes is an offset into the raw value.
function caretOffsetFromPoint(root, x, y){
  const p=caretFromPoint(x, y);
  if(!p || !root.contains(p.node)) return null;
  let total=0;
  const walk=document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for(let t=walk.nextNode(); t; t=walk.nextNode()){
    if(t===p.node) return total+p.offset;
    total+=t.nodeValue.length;
  }
  return null;   // the hit landed on an element, not in the text — caller falls back to the end
}
// Where a click on the maximised card's rendered notes landed, for setNotesMode: how
// many characters of the drawn text come before it (k), whether it leaned back onto
// the end of a run of text (the right half of a bold word's last letter) rather than
// forward onto the start of the next, and the point on screen. Unlike the card's own
// fields, the drawn text isn't the raw value — mdSourceOffset finds k in that.
function notesClickPoint(view, x, y){
  const p=caretFromPoint(x, y);
  if(!p || !view.contains(p.node)) return null;
  const r=document.createRange();
  r.setStart(view, 0);
  r.setEnd(p.node, p.offset);
  const back=p.node.nodeType===3 && p.offset>0 && p.offset===p.node.nodeValue.length;
  return {k:r.toString().length, back, x, y};
}
// Switch the summary notes between rendered and raw, keeping the reading position
// across the swap so the text doesn't jump under you. `at` is a click on the rendered
// notes (notesClickPoint): the editor opens with the caret on the character clicked,
// scrolled so it's still under the pointer.
function setNotesMode(edit, at){
  const ov=document.getElementById('cardMaxOverlay');
  const cur=ov && (ov.querySelector('#mx-notes')||ov.querySelector('#mx-notes-view'));
  if(cur) mxNotesScroll=cur.scrollTop;
  mxNotesEdit=edit;
  renderCardMax();
  if(!edit) return;
  const t=document.getElementById('mx-notes');
  if(!t) return;
  t.focus();
  if(at){
    caretToPoint(t, mdSourceOffset(t.value, at.k, at.back), at.x, at.y);
    mxNotesScroll=t.scrollTop;       // what a redraw while editing puts back
    return;
  }
  // The Edit switch has no place to go by. Caret at the start, not the end: the
  // gesture was "start editing", and jumping to the bottom of a long document is
  // not what that means.
  try{ t.setSelectionRange(0,0); }catch{}
  t.scrollTop=mxNotesScroll;
}
// Put the caret at offset `c` of textarea `ta` and scroll it so the caret's row sits
// at (x, y) on screen, as near as the field's scroll range allows. Sideways only when
// it has to — Word wrap off, and the caret out past the visible edge.
function caretToPoint(ta, c, x, y){
  try{ ta.setSelectionRange(c, c); }catch{}
  const at=caretSpot(ta, c), r=ta.getBoundingClientRect();
  ta.scrollTop=at.y-(y-r.top-ta.clientTop);
  if(at.x<ta.scrollLeft || at.x>ta.scrollLeft+ta.clientWidth) ta.scrollLeft=at.x-(x-r.left-ta.clientLeft);
}
// The maximised card's own status line — set without a re-render, so it survives
// until the next one.
function mxMsg(text){
  const el=document.getElementById('mx-msg');
  if(el) el.textContent=text||'';
}
// ---- formatting the summary notes ----
// Bold, italic, underline, strikethrough and code: the maximised card's buttons, and
// the keys, which work in an open card's notes too. In an editor they act on its
// selection, as any editor's do. In the rendered notes — or an open card's read-only
// face — they act on the text you've highlighted: the Markdown changes underneath
// and the notes are drawn again with the same words still highlighted, without
// dropping you into the editor. What the Markdown becomes is mdFormatText's and
// mdFormatDrawn's business.
//
// There's no one standard key for strikethrough. Ctrl+Shift+X is Slack's;
// Ctrl+Shift+S, the other common one, sits too close to the board's own Ctrl+S.
// Ctrl+E is GitHub's and Notion's for code.
const FMT_TOOLS=[
  {kind:'bold', keys:'Ctrl+B', word:'bold',
   tip:'Bold (Ctrl+B) — written as **bold**',
   icon:'<path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"/>'},
  {kind:'italic', keys:'Ctrl+I', word:'italic',
   tip:'Italic (Ctrl+I) — written as *italic*',
   icon:'<line x1="19" x2="10" y1="4" y2="4"/><line x1="14" x2="5" y1="20" y2="20"/><line x1="15" x2="9" y1="4" y2="20"/>'},
  {kind:'under', keys:'Ctrl+U', word:'underlined',
   tip:'Underline (Ctrl+U) — Markdown has no underline of its own, so it\'s written as <u>underline</u>, which most Markdown viewers understand',
   icon:'<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" x2="20" y1="20" y2="20"/>'},
  {kind:'strike', keys:'Ctrl+Shift+X', word:'struck through',
   tip:'Strikethrough (Ctrl+Shift+X) — written as ~~strikethrough~~',
   icon:'<path d="M16 4H9a3 3 0 0 0-2.83 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><line x1="4" x2="20" y1="12" y2="12"/>'},
  {kind:'code', keys:'Ctrl+E', word:'code',
   tip:'Code (Ctrl+E) — text on one line becomes `code`, several lines a ``` fenced code block; inside a block, it takes the block away. In the editor, on an empty line, it starts a block',
   icon:'<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>'},
];
function fmtBarHtml(){
  const how='Select text in the summary notes — rendered or raw — first. Press it again to take the format back off.';
  return '<div class="mx-fmtbar" role="toolbar" aria-label="Format the summary notes">'
    + FMT_TOOLS.map(t=>`<button class="iconbtn-card" data-fmt="${t.kind}" aria-label="${esc(t.tip.split(' (')[0])}" title="${esc(t.tip+'. '+how)}"><svg class="ic" viewBox="0 0 24 24">${t.icon}</svg></button>`).join('')
    + '</div>';
}
// The format a key press asks for, or null.
function fmtKey(ev){
  if(!(ev.ctrlKey||ev.metaKey) || ev.altKey) return null;
  const k=String(ev.key||'').toLowerCase();
  if(ev.shiftKey) return k==='x' ? 'strike' : null;
  return {b:'bold', i:'italic', u:'under', e:'code'}[k] || null;
}
// Why a format didn't go on, said where you'll see it: the maximised card's own
// status line, or the board's.
function fmtSay(text){
  if(maxId!==null) mxMsg(text);
  else showNotice({level:'warn', transient:true, text});
}
// A button, or a key the editor didn't take, in the maximised card: whichever face
// of the notes is up.
function formatNotes(id, kind){
  if(maxId!==id) return;
  const ta=mxNotesEdit && document.getElementById('mx-notes');
  if(ta){ formatEditor(ta, kind); return; }
  const view=document.getElementById('mx-notes-view');
  if(view) formatDrawnNotes(id, view, kind);
}
// The editor's own selection, formatted by one edit that Ctrl+Z takes back.
function formatEditor(ta, kind){
  if(blockActive(ta)) endBlock();
  const r=mdFormatText(ta.value, ta.selectionStart, ta.selectionEnd, kind);
  if(!r) return;
  if(r.refused){ fmtSay(r.refused); return; }
  replaceEditorText(ta, r.text, r.s, r.e);
  if(maxId!==null) mxMsg('');
}
// Put `next` in the textarea the way a paste goes in — only the stretch that changed,
// by insertText, so the field's own undo has it and its input handler saves it — then
// select s..e. Assigning the value is only the fallback.
function replaceEditorText(ta, next, s, e){
  const v=ta.value;
  let a=0, z=0;
  while(a<v.length && a<next.length && v[a]===next[a]) a++;
  while(z<v.length-a && z<next.length-a && v[v.length-1-z]===next[next.length-1-z]) z++;
  const scroll=ta.scrollTop, piece=next.slice(a, next.length-z);
  if(document.activeElement!==ta) ta.focus();
  let ok=false;
  try{
    ta.setSelectionRange(a, v.length-z);
    ok=document.execCommand(piece ? 'insertText' : 'delete', false, piece) && ta.value===next;
  }catch{}
  if(!ok){ ta.value=next; ta.dispatchEvent(new Event('input', {bubbles:true})); }
  ta.scrollTop=scroll;
  try{ ta.setSelectionRange(s, e); }catch{}
}
// The notes changed by a format from one of the read-only faces, which have no undo
// of their own: Ctrl+Z outside a text field puts them back, if nothing has changed
// them since. Silently — a toast on every Ctrl+B would be noise.
function setFormattedNotes(id, before, next){
  setNotes(id, next);
  pushUndo('Formatting', ()=>{
    if((cardOf(id).notes||'')!==next) return;
    const view=document.getElementById('mx-notes-view');
    if(view) mxNotesScroll=view.scrollTop;
    ensureCard(id).notes=before;
  }, true);
}
// The highlight in the maximised card's rendered notes, formatted.
function formatDrawnNotes(id, view, kind){
  const at=drawnSelection(view);
  if(!at){ mxMsg(`Select some text in the summary notes to make it ${FMT_TOOLS.find(t=>t.kind===kind).word}.`); return; }
  const before=cardOf(id).notes||'';
  const r=mdFormatDrawn(before, at.k0, at.k1, kind);
  if(!r) return;
  if(r.refused){ mxMsg(r.refused); return; }
  mxNotesScroll=view.scrollTop;
  setFormattedNotes(id, before, r.text);
  renderCards();
  mxMsg('');
  const next=document.getElementById('mx-notes-view');
  if(next) selectDrawn(next, r.k0, r.k1);
}
// The highlight in an open card's read-only notes. That face is the raw text, linkified
// and nothing more, so a place in it is a place in the source — once the control
// characters it leaves out are counted back in.
function formatPlainNotes(id, view, kind){
  const at=drawnSelection(view);
  if(!at) return;
  const before=cardOf(id).notes||'', map=plainOffsets(before);
  const r=mdFormatText(before, map[at.k0], map[at.k1-1]+1, kind);
  if(!r) return;
  if(r.refused){ fmtSay(r.refused); return; }
  setFormattedNotes(id, before, r.text);
  renderCards();
  const next=document.querySelector(`.card[data-card-id="${CSS.escape(id)}"] .note-view`);
  const back=plainOffsets(r.text);
  if(next) selectDrawn(next, mdCleanOf(back, r.s), mdCleanOf(back, r.e));
}
// Where each character of a card field's read-only face comes from in its value,
// which it shows with the control characters taken out (fieldHtml) — the same shape
// as mdTextMap's `at`, the value's length on the end.
function plainOffsets(raw){
  const one=new RegExp(CTRL_RE.source), at=[];
  for(let i=0; i<raw.length; i++) if(!one.test(raw[i])) at.push(i);
  at.push(raw.length);
  return at;
}
// The highlighted part of `root`'s text as offsets into it — the drawn text, counted
// the way notesClickPoint counts it — or null when none of it is highlighted. A
// highlight reaching past either end of it is cut off there.
function drawnSelection(root){
  const sel=window.getSelection && window.getSelection();
  if(!sel || !sel.rangeCount || sel.isCollapsed) return null;
  const r=sel.getRangeAt(0);
  if(!r.intersectsNode(root)) return null;
  const all=document.createRange();
  all.selectNodeContents(root);
  const count=(node, off)=>{ const x=document.createRange(); x.setStart(root, 0); x.setEnd(node, off); return x.toString().length; };
  const k0=r.compareBoundaryPoints(Range.START_TO_START, all)<=0 ? 0 : count(r.startContainer, r.startOffset);
  const k1=r.compareBoundaryPoints(Range.END_TO_END, all)>=0 ? all.toString().length : count(r.endContainer, r.endOffset);
  return k1>k0 ? {k0, k1} : null;
}
// Highlight drawn text k0..k1 of `root`: the start at the front of the character it
// names, the end just after the one before it, so neither spills into a neighbour.
function selectDrawn(root, k0, k1){
  const sel=window.getSelection && window.getSelection();
  if(!sel) return;
  const point=(k, back)=>{
    const w=document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let total=0, last=null;
    for(let t=w.nextNode(); t; t=w.nextNode()){
      const n=t.nodeValue.length;
      if(back ? k<=total+n : k<total+n) return [t, k-total];
      total+=n; last=t;
    }
    return last ? [last, last.nodeValue.length] : [root, root.childNodes.length];
  };
  try{ sel.setBaseAndExtent(...point(k0, false), ...point(k1, true)); }catch{}
}
// The keys outside an editor (the editors take their own: wireCardMax, wireField).
// While the maximised card shows its rendered notes they're its, highlight or not —
// Ctrl+U in a browser would otherwise open the page's source. On the board they're
// only taken when an open card's read-only notes hold the highlight.
document.addEventListener('keydown', ev=>{
  const kind=fmtKey(ev);
  if(!kind || dialogOpen() || imgViewOpen) return;
  if(ev.target && ev.target.closest && ev.target.closest('input,textarea,select')) return;
  if(maxId!==null){ ev.preventDefault(); formatNotes(maxId, kind); return; }
  const sel=window.getSelection && window.getSelection();
  const node=sel && sel.rangeCount && !sel.isCollapsed ? sel.anchorNode : null;
  const el=node && (node.nodeType===1 ? node : node.parentElement);
  const view=el && el.closest('.card .note-view');
  if(!view) return;
  ev.preventDefault();
  formatPlainNotes(view.closest('.card').dataset.cardId, view, kind);
});
// ---- maximised card: block selection (Alt+drag) ----
// Visual Studio's box selection, in the maximised card's two text fields: Alt+drag
// (or Shift+Alt+arrows) marks out a rectangle across lines, and what you type, paste
// or delete then happens on every line of it at once. Escape, a plain click or any
// other key goes back to the one ordinary caret.
//
// A textarea holds one selection and draws one caret, so the block lives here — one
// range per row, as offsets into the value — and is painted on a layer over the
// field. The rectangle is measured in pixels, not characters: the fields use a
// proportional font, so "column 12" lines up with nothing, and each row takes the
// characters that fall inside the rectangle. A row that ends short of it gets a caret
// at its end, so typing there appends. Rows are the rows you see, so a line that
// wraps counts as more than one.
//
// Every edit goes in as one insertText over the span from the first row to the last:
// Ctrl+Z takes the whole edit back in one step, and the field saves it through its
// usual input handler.
let blockSel=null;        // {ta, mir, layer, inner, anchor, focus, ranges} while a block is up
let blockApplying=false;  // our own insertText is running, so its input event is ours
let blockAltUsed=false;   // the Alt being held went into a block, so its release is ours too

// What replacing each range (ascending, not overlapping) with texts[i] does to
// `value`: the one span that covers every range, what goes in its place, and where
// each row's caret lands — just after the text that row got.
function blockSplice(value, ranges, texts){
  const start=ranges[0].s, end=ranges[ranges.length-1].e;
  let text='', at=start, shift=0;
  const carets=[];
  ranges.forEach((r,i)=>{
    text+=value.slice(at, r.s)+texts[i];
    carets.push(r.s+shift+texts[i].length);
    shift+=texts[i].length-(r.e-r.s);
    at=r.e;
  });
  text+=value.slice(at, end);
  return {start, end, text, carets};
}
function blockIsPair(v,i){
  const c=v.charCodeAt(i), d=v.charCodeAt(i+1);
  return c>=0xD800 && c<=0xDBFF && d>=0xDC00 && d<=0xDFFF;
}
// What Backspace (forward=false) or Delete takes out of each row. A block with any
// width loses what it covers; a block of bare carets loses the character beside each
// one — never a line break, so no row is ever pulled up into the one above.
function blockDeleteRanges(value, ranges, forward){
  if(ranges.some(r=>r.e>r.s)) return ranges.map(r=>({s:r.s, e:r.e}));
  return ranges.map(({s})=>{
    if(forward) return (s>=value.length || value[s]==='\n') ? {s, e:s} : {s, e:s+(blockIsPair(value,s)?2:1)};
    return (s<=0 || value[s-1]==='\n') ? {s, e:s} : {s:s-(s>=2 && blockIsPair(value,s-2)?2:1), e:s};
  });
}
// What a paste puts on each of `n` rows: a line apiece when the clipboard holds as
// many lines as there are rows — so a block copied out of here goes back in as the
// block it was — and otherwise the whole of it on every row.
function blockPasteTexts(text, n){
  const t=String(text).replace(/\r\n?/g,'\n');
  const lines=t.replace(/\n$/,'').split('\n');
  return n>1 && lines.length===n ? lines : Array(n).fill(t);
}
function blockCopyText(value, ranges){ return ranges.map(r=>value.slice(r.s, r.e)).join('\n'); }
// Ascending, and no two rows editing the same spot. The rows of a wrapped line meet
// at a point, and a caret there on both would type everything twice.
function blockNormalise(ranges){
  const out=[];
  ranges.slice().sort((a,b)=>a.s-b.s || a.e-b.e).forEach(r=>{
    const p=out[out.length-1];
    if(p && r.s<p.e){ if(r.e<=p.e) return; r={...r, s:p.e}; }
    if(p && r.s===p.e && (r.e===r.s || p.e===p.s)){
      if(p.e===p.s && r.e>r.s) out[out.length-1]=r;
      return;
    }
    out.push(r);
  });
  return out;
}

// The field's text laid out again in a hidden div with the same font, width and
// wrapping — a textarea won't say where its characters are, and a div will. One child
// per line; a line that wraps is split into rows by finding the first character drawn
// on each one. With Word wrap off no line wraps, so each is one row however long.
// Everything it hands back is in the field's own coordinates: from the top left of
// its padding box, as if it weren't scrolled either way.
const BLOCK_MIRROR_STYLE=['fontFamily','fontSize','fontWeight','fontStyle','fontVariant','fontStretch','fontKerning','fontFeatureSettings','fontVariationSettings',
  'lineHeight','letterSpacing','wordSpacing','textTransform','textIndent','tabSize','paddingTop','paddingRight','paddingBottom','paddingLeft','overflowWrap','wordBreak','direction'];
// The hidden div itself, styled like `ta` and not yet in the page.
function fieldMirror(ta, cs){
  const m=document.createElement('div');
  BLOCK_MIRROR_STYLE.forEach(p=>{ m.style[p]=cs[p]; });
  Object.assign(m.style, {position:'fixed', left:'-10000px', top:'0', visibility:'hidden', pointerEvents:'none',
    boxSizing:'border-box', width:ta.clientWidth+'px', margin:'0', border:'0',
    whiteSpace:ta.closest('.cardmax.nowrap') ? 'pre' : 'pre-wrap'});
  return m;
}
// Where the caret at offset `c` of `ta` is drawn, in the same coordinates: {x, y}, its
// left edge and the middle of its row. Only the text up to the end of the caret's
// line is laid out — nothing after it can move the caret — and only the one character
// beside it measured, so unlike blockMirror's every row it costs next to nothing on a
// long note.
function caretSpot(ta, c){
  const v=ta.value, nl=v.indexOf('\n', c), end=nl<0 ? v.length : nl;
  const start=c>0 ? v.lastIndexOf('\n', c-1)+1 : 0;
  const m=fieldMirror(ta, getComputedStyle(ta));
  // An empty line has no character to measure, so a zero-width space stands in.
  const text=document.createTextNode(v.slice(0, end)+(start===end ? '\u200b' : ''));
  m.appendChild(text);
  document.body.appendChild(m);
  // The character after the caret, or at the end of a line the one before it — a
  // whole surrogate pair, never half.
  const before=c===end && c>start;
  const a=before ? c-(c-start>=2 && blockIsPair(v,c-2) ? 2 : 1) : c;
  const range=document.createRange();
  range.setStart(text, a);
  range.setEnd(text, before ? c : a+(blockIsPair(v,a) ? 2 : 1));
  const r=range.getBoundingClientRect(), mr=m.getBoundingClientRect();
  m.remove();
  return {x:(before ? r.right : r.left)-mr.left, y:(r.top+r.bottom)/2-mr.top};
}
function blockMirror(ta){
  const cs=getComputedStyle(ta);
  const m=fieldMirror(ta, cs);
  const value=ta.value, lines=value.split('\n'), starts=[], nodes=[];
  let at=0;
  lines.forEach(l=>{
    starts.push(at); at+=l.length+1;
    const d=document.createElement('div'), t=document.createTextNode(l);
    d.appendChild(t);
    if(!l) d.appendChild(document.createElement('br'));   // an empty line still takes up its row
    m.appendChild(d); nodes.push(t);
  });
  const probe=document.createElement('span'); probe.textContent=' ';
  m.appendChild(probe);
  document.body.appendChild(m);
  const mr=m.getBoundingClientRect();
  const spaceW=probe.getBoundingClientRect().width || 4;
  probe.remove();
  const rowH=parseFloat(cs.lineHeight) || nodes[0].parentNode.getBoundingClientRect().height || 16;
  const x0=parseFloat(cs.paddingLeft) || 0;
  const range=document.createRange();
  // The box character k of line li is drawn in — a whole surrogate pair, never half.
  const charBox=(li,k)=>{
    const v=lines[li];
    let a=k, b=k+1;
    if(blockIsPair(v,k)) b=k+2;
    else if(k>0 && blockIsPair(v,k-1)) a=k-1;
    range.setStart(nodes[li],a); range.setEnd(nodes[li],b);
    const r=range.getBoundingClientRect();
    return {left:r.left-mr.left, right:r.right-mr.left, top:r.top-mr.top};
  };
  const rows=[];
  lines.forEach((l,li)=>{
    const dr=nodes[li].parentNode.getBoundingClientRect();
    const top=dr.top-mr.top, n=Math.max(1, Math.round(dr.height/rowH));
    let a=0;
    for(let r=1; r<n; r++){
      // Row r starts at the first character drawn below the middle of row r-1's
      // bottom edge. Rows only go down the line, so a binary search finds it.
      const edge=top+(r-0.5)*rowH;
      let lo=a, hi=l.length;
      while(lo<hi){ const k=(lo+hi)>>1; if(charBox(li,k).top>=edge) hi=k; else lo=k+1; }
      rows.push({line:li, a:starts[li]+a, b:starts[li]+lo, top:top+(r-1)*rowH});
      a=lo;
    }
    rows.push({line:li, a:starts[li]+a, b:starts[li]+l.length, top:top+(n-1)*rowH});
  });
  // Last row starting at or above y / at or before offset `off`.
  const last=pred=>{ let lo=0, hi=rows.length-1; while(lo<hi){ const k=(lo+hi+1)>>1; if(pred(rows[k])) lo=k; else hi=k-1; } return lo; };
  return {
    value, rows, rowH, spaceW, x0,
    rowAt:y=>last(r=>r.top<=y),
    rowOf:off=>last(r=>r.a<=off),
    // The character boundary on row `ri` nearest to x: the first character whose
    // middle is right of it, or the row's end.
    offsetAt(ri, x){
      const row=rows[ri], base=starts[row.line];
      let lo=row.a, hi=row.b;
      while(lo<hi){ const k=(lo+hi)>>1; const c=charBox(row.line,k-base); if((c.left+c.right)/2>x) hi=k; else lo=k+1; }
      if(lo>row.a && lo<row.b && blockIsPair(value,lo-1)) lo--;
      return lo;
    },
    xOf(ri, off){
      const row=rows[ri], base=starts[row.line];
      if(off<row.b) return charBox(row.line, off-base).left;
      return row.b>row.a ? charBox(row.line, row.b-1-base).right : x0;
    },
    destroy(){ m.remove(); },
  };
}

function blockActive(ta){ return !!blockSel && blockSel.ta===ta; }
function beginBlock(ta, mir, anchor){
  endBlock();
  // The layer goes on the maximised card's overlay — fixed to the window, so it's
  // what the layer's absolute position is measured from.
  const host=ta.closest('.cardmax-overlay');
  if(!host){ mir.destroy(); return false; }
  const layer=document.createElement('div'), inner=document.createElement('div');
  layer.className='blk-layer';
  layer.appendChild(inner);
  host.appendChild(layer);
  ta.classList.add('blocksel');
  blockSel={ta, mir, layer, inner, anchor, focus:anchor, ranges:[]};
  return true;
}
function endBlock(){
  const b=blockSel;
  if(!b) return;
  blockSel=null;
  b.mir.destroy();
  b.layer.remove();
  b.ta.classList.remove('blocksel');
}
// The row the pointer is on and how far across it, in the field's coordinates.
function blockPointAt(ta, mir, ev){
  const r=ta.getBoundingClientRect();
  const x=ev.clientX-r.left-ta.clientLeft+ta.scrollLeft, y=ev.clientY-r.top-ta.clientTop+ta.scrollTop;
  return {row:mir.rowAt(y), x:Math.max(mir.x0, x)};
}
function blockCaretPoint(ta, mir){
  const c=ta.selectionDirection==='backward' ? ta.selectionStart : ta.selectionEnd;
  const ri=mir.rowOf(c);
  return {row:ri, x:mir.xOf(ri,c)};
}
// The focus end is where the pointer or the arrow keys are, and the row the field's
// own caret sits on — so leaving the block carries on from there.
function blockPrimary(b){ return b.focus.row>=b.anchor.row ? b.ranges[b.ranges.length-1] : b.ranges[0]; }
function blockPlaceCaret(){
  const p=blockPrimary(blockSel);
  if(p) try{ blockSel.ta.setSelectionRange(p.e, p.e); }catch{}
}
// Every row between the anchor and the focus, cut to the rectangle's two edges.
function blockFromPoints(){
  const b=blockSel, mir=b.mir;
  const r0=Math.min(b.anchor.row, b.focus.row), r1=Math.max(b.anchor.row, b.focus.row);
  const xl=Math.min(b.anchor.x, b.focus.x), xr=Math.max(b.anchor.x, b.focus.x);
  const ranges=[];
  for(let ri=r0; ri<=r1; ri++) ranges.push({s:mir.offsetAt(ri,xl), e:mir.offsetAt(ri,xr), row:ri});
  b.ranges=blockNormalise(ranges);
  blockPaint();
  blockPlaceCaret();
}
// A highlight for each row with width and a caret for each without, on a layer cut
// to the field's visible box and slid by its scroll.
function blockPaint(){
  const b=blockSel;
  if(!b) return;
  const {ta, mir, layer, inner}=b;
  const tr=ta.getBoundingClientRect(), hr=layer.parentElement.getBoundingClientRect();
  Object.assign(layer.style, {left:(tr.left+ta.clientLeft-hr.left)+'px', top:(tr.top+ta.clientTop-hr.top)+'px',
    width:ta.clientWidth+'px', height:ta.clientHeight+'px'});
  inner.style.transform=`translate(${-ta.scrollLeft}px,${-ta.scrollTop}px)`;
  inner.innerHTML=b.ranges.map(r=>{
    const ri=r.row ?? mir.rowOf(r.s), row=mir.rows[ri], x1=mir.xOf(ri, r.s);
    const pos=`left:${x1}px;top:${row.top}px;height:${mir.rowH}px`;
    return r.e>r.s
      ? `<div class="blk-sel" style="${pos};width:${Math.max(1, mir.xOf(ri, Math.min(r.e, row.b))-x1)}px"></div>`
      : `<div class="blk-caret" style="${pos}"></div>`;
  }).join('');
}
// One row is only a selection, and the textarea can hold that itself — which is what
// an Alt+click with no drag leaves you with: an ordinary caret where you clicked.
function blockSettle(){
  const b=blockSel;
  if(!b || b.ranges.length>1) return;
  const r=b.ranges[0], ta=b.ta, back=b.focus.x<b.anchor.x;
  endBlock();
  if(r) try{ ta.setSelectionRange(r.s, r.e, back?'backward':'forward'); }catch{}
}
// Replace each row's range with texts[i] in a single edit, then carry on with a caret
// on every row just after what it got.
function blockApply(ranges, texts){
  const b=blockSel, ta=b.ta, value=ta.value;
  const sp=blockSplice(value, ranges, texts);
  const next=value.slice(0, sp.start)+sp.text+value.slice(sp.end);
  if(next===value) return;
  const scroll=ta.scrollTop, focusLast=b.focus.row>=b.anchor.row;
  blockApplying=true;
  try{
    ta.setSelectionRange(sp.start, sp.end);
    const ok=document.execCommand(sp.text ? 'insertText' : 'delete', false, sp.text);
    if(!ok || ta.value!==next){ ta.value=next; ta.dispatchEvent(new Event('input', {bubbles:true})); }
  } finally { blockApplying=false; }
  ta.scrollTop=scroll;
  const carets=sp.carets, primary=focusLast ? carets[carets.length-1] : carets[0];
  // A line break pushes the rows apart, so the block ends there, with the caret where
  // its own row's text went in.
  if(texts.some(t=>t.includes('\n'))){ endBlock(); try{ ta.setSelectionRange(primary, primary); }catch{} return; }
  b.mir.destroy();
  const mir=b.mir=blockMirror(ta);
  // Both ends take the primary caret's x, so the block carries on as a straight edge.
  const rowA=mir.rowOf(focusLast ? carets[0] : carets[carets.length-1]), rowF=mir.rowOf(primary);
  const x=mir.xOf(rowF, primary);
  b.anchor={row:rowA, x};
  b.focus={row:rowF, x};
  b.ranges=carets.map(c=>({s:c, e:c}));
  blockPaint();
  blockPlaceCaret();
}
function blockType(text){ const r=blockSel.ranges; blockApply(r, r.map(()=>text)); }
// Shift+Alt+arrows: start a block at the caret, or stretch the one that's up. Right
// past the end of a row goes on into the space after it, a space's width at a time,
// so a short row doesn't stop the block reaching the longer ones.
function blockArrow(ta, key){
  if(!blockActive(ta)){
    const mir=blockMirror(ta);
    if(!beginBlock(ta, mir, blockCaretPoint(ta, mir))) return;
  }
  const b=blockSel, mir=b.mir, f={...b.focus};
  if(key==='ArrowUp') f.row=Math.max(0, f.row-1);
  else if(key==='ArrowDown') f.row=Math.min(mir.rows.length-1, f.row+1);
  else {
    const row=mir.rows[f.row], v=mir.value;
    const end=mir.xOf(f.row, row.b), off=mir.offsetAt(f.row, f.x), at=mir.xOf(f.row, off);
    if(key==='ArrowRight'){
      if(f.x>=end-0.5) f.x+=mir.spaceW;
      else if(at>f.x+0.5) f.x=at;
      else f.x=mir.xOf(f.row, Math.min(row.b, off+(blockIsPair(v,off)?2:1)));
    } else {
      if(f.x>end+0.5) f.x=Math.max(end, f.x-mir.spaceW);
      else if(at<f.x-0.5) f.x=at;
      else if(off>row.a) f.x=mir.xOf(f.row, off-(off-row.a>=2 && blockIsPair(v,off-2)?2:1));
    }
  }
  b.focus=f;
  blockFromPoints();
}
function blockMouseDown(ev, ta){
  if(ev.button!==0) return;
  if(!ev.altKey){ if(blockActive(ta)) endBlock(); return; }
  ev.preventDefault();        // no native drag-select: the block is drawn instead
  blockAltUsed=true;
  const had=blockActive(ta) ? blockSel : null;
  if(document.activeElement!==ta) ta.focus();
  if(!ta.isConnected) return;
  const mir=had ? had.mir : blockMirror(ta);
  const at=blockPointAt(ta, mir, ev);
  // Shift+Alt+click stretches the block that's up — or a new one from the caret —
  // out to the click, as it does in VS.
  const anchor=!ev.shiftKey ? at : had ? had.anchor : blockCaretPoint(ta, mir);
  if(had) had.anchor=anchor;
  else if(!beginBlock(ta, mir, anchor)) return;
  blockSel.focus=at;
  blockFromPoints();
  const move=e=>{
    if(!blockActive(ta)) return;
    // Past the top or bottom edge the field scrolls a row at a time, as a drag-select
    // does — and past the sides, a few spaces at a time, when Word wrap is off.
    const r=ta.getBoundingClientRect();
    if(e.clientY<r.top) ta.scrollTop-=blockSel.mir.rowH;
    else if(e.clientY>r.bottom) ta.scrollTop+=blockSel.mir.rowH;
    if(e.clientX<r.left) ta.scrollLeft-=4*blockSel.mir.spaceW;
    else if(e.clientX>r.right) ta.scrollLeft+=4*blockSel.mir.spaceW;
    blockSel.focus=blockPointAt(ta, blockSel.mir, e);
    blockFromPoints();
  };
  const up=()=>{
    document.removeEventListener('mousemove', move, true);
    document.removeEventListener('mouseup', up, true);
    if(blockActive(ta)) blockSettle();
  };
  document.addEventListener('mousemove', move, true);
  document.addEventListener('mouseup', up, true);
}
const BLOCK_MODIFIER_KEYS=new Set(['Shift','Alt','Control','Meta','AltGraph','CapsLock','NumLock']);
// Keys reach this ahead of the field's own handlers (it listens in the capture phase),
// so the ones it takes — Escape above all — never get to them: the first Escape puts
// the block away, the next leaves the field, and the one after that closes the card.
function blockKey(ev, ta){
  if(ev.key.startsWith('Arrow') && ev.shiftKey && ev.altKey && !ev.ctrlKey && !ev.metaKey){
    ev.preventDefault(); ev.stopImmediatePropagation();
    blockAltUsed=true;
    blockArrow(ta, ev.key);
    return;
  }
  if(!blockActive(ta) || BLOCK_MODIFIER_KEYS.has(ev.key)) return;
  const own=()=>{ ev.preventDefault(); ev.stopImmediatePropagation(); };
  const plain=!ev.ctrlKey && !ev.metaKey && !ev.altKey;
  if(ev.key==='Escape'){ own(); endBlock(); return; }
  if(plain && (ev.key==='Backspace' || ev.key==='Delete')){
    own();
    const rs=blockDeleteRanges(ta.value, blockSel.ranges, ev.key==='Delete');
    blockApply(rs, rs.map(()=>''));
    return;
  }
  // F3 stamps every row; Ctrl+F3 is about the start of the field, so it isn't a block key.
  if(plain && !ev.shiftKey && ev.key==='F3'){ own(); blockType(nowStamp()); return; }
  // Tab types a tab on every row. Shift+Tab is the field's own (wireTabs), over a
  // selection from the block's first row to its last, so every line it crosses loses
  // a level.
  if(plain && ev.key==='Tab' && !ev.isComposing){
    if(!ev.shiftKey){ own(); blockType('\t'); return; }
    const r=blockSel.ranges;
    endBlock();
    try{ ta.setSelectionRange(r[0].s, r[r.length-1].e); }catch{}
    return;
  }
  // Typing arrives as beforeinput, and copy / cut / paste as their own events. AltGr
  // reads as Ctrl+Alt.
  const typing=[...ev.key].length===1 && !ev.metaKey && (!ev.ctrlKey || ev.altKey);
  if(typing || ((ev.ctrlKey || ev.metaKey) && !ev.altKey && /^[cxv]$/i.test(ev.key))) return;
  endBlock();   // anything else is the field's, from an ordinary caret where the block's was
}
function blockBeforeInput(ev, ta){
  if(!blockActive(ta) || blockApplying) return;
  if(ev.inputType==='insertText' && ev.data){ ev.preventDefault(); blockType(ev.data); }
  else endBlock();   // a composition, a drop, a spelling fix: the field's own, at one caret
}
function blockClipboard(ev, ta){
  if(!blockActive(ta)) return;
  const b=blockSel, dt=ev.clipboardData;
  if(ev.type==='paste'){
    // A picture goes in the usual way, at the caret.
    if(!dt || clipboardImages(dt).length){ endBlock(); return; }
    ev.preventDefault(); ev.stopImmediatePropagation();
    const text=dt.getData('text/plain');
    if(text) blockApply(b.ranges, blockPasteTexts(text, b.ranges.length));
    return;
  }
  if(!dt || !b.ranges.some(r=>r.e>r.s)) return;   // nothing in the block to copy
  ev.preventDefault(); ev.stopImmediatePropagation();
  dt.setData('text/plain', blockCopyText(ta.value, b.ranges));
  if(ev.type==='cut') blockApply(b.ranges, b.ranges.map(()=>''));
}
function wireBlockSelect(ta){
  if(!ta) return;
  ta.addEventListener('mousedown', ev=>blockMouseDown(ev, ta));
  ta.addEventListener('keydown', ev=>{ if(ev.key==='Alt' && !ev.repeat) blockAltUsed=false; blockKey(ev, ta); }, true);
  // Letting go of an Alt that went into a block is part of that gesture, not a press
  // of Alt on its own — taking it keeps the window from reading it as one.
  ta.addEventListener('keyup', ev=>{ if(ev.key==='Alt' && blockAltUsed){ blockAltUsed=false; ev.preventDefault(); } }, true);
  ta.addEventListener('beforeinput', ev=>blockBeforeInput(ev, ta), true);
  ['copy','cut','paste'].forEach(t=>ta.addEventListener(t, ev=>blockClipboard(ev, ta), true));
  // Text changed by anything else (a checklist, a picture, a stamp) has moved the
  // offsets the block was made of.
  ta.addEventListener('input', ()=>{ if(blockActive(ta) && !blockApplying) endBlock(); });
  ta.addEventListener('scroll', ()=>{ if(blockActive(ta)) blockPaint(); });
  ta.addEventListener('blur', ()=>{ if(blockActive(ta)) endBlock(); });
}
// A new width rewraps the rows the block was cut from.
window.addEventListener('resize', ()=>endBlock());
// ---- pictures and files pasted or dropped into the summary notes ----
// The notes can already show a picture: a Markdown image whose target is a file in
// the image store draws in the maximised card's Preview (imgSrc). So putting one in
// is a matter of getting the bytes into that store. The page can read the clipboard
// or a dropped file but can't write one, so it hands them to the host (saveImage)
// and writes down the reference that comes back.
//
// The answer takes a moment, so the spot is held by a placeholder, and it is the
// placeholder that gets swapped for the reference: it travels with the text if you
// carry on typing, where a remembered offset would drift. If the wait gets long
// enough to notice, the pointer says so (updateImgBusy).
//
// Only the types the board draws (IMG_EXT) go in as pictures. Any other file dropped
// on the notes takes the same trip under its own name (saveFile) and goes in as a
// link, [name](file:///…), that Ctrl+clicks to the file in Explorer.
const IMG_TYPES=/^image\/(png|jpe?g|gif|webp|bmp)$/i;
// The host refuses anything bigger (SessionImages.MaxImageBytes), picture or not, so
// it isn't sent across the bridge just to be refused.
const IMG_MAX_BYTES=32*1024*1024;
// The host always answers, but a page that somehow missed the answer would keep a
// placeholder and a spinning pointer up for good — so a save gives up after this.
const IMG_SAVE_TIMEOUT=30000;
const imgJobs=new Map();        // token -> {id, placeholder, alt, atEnd, timer, file}
let imgSeq=0;
let imgBusyTimer=null;
function imageFilesOf(list){ return Array.from(list||[]).filter(f=>f && IMG_TYPES.test(f.type||'')); }
// The pictures on the clipboard, from a paste event. Chromium puts a copied image in
// `files`; `items` is the fallback for a source that only offers it there.
function clipboardImages(dt){
  if(!dt) return [];
  const files=imageFilesOf(dt.files);
  if(files.length || !dt.items) return files;
  return Array.from(dt.items).filter(it=>it && it.kind==='file' && IMG_TYPES.test(it.type||''))
                             .map(it=>it.getAsFile()).filter(Boolean);
}
// Files are being dragged — from Explorer, say. What they are can't be read until
// the drop, only that there are some.
function isFileDrag(ev){
  const types=ev && ev.dataTransfer && ev.dataTransfer.types;
  return !!types && Array.from(types).includes('Files');
}
// A drop the page doesn't take is one WebView2 takes instead: it opens the dropped
// file — or a dragged link — in a bare browser window of its own, which outlives the
// app if nobody closes it. So a drag from outside that no handler has claimed is
// refused, which shows "no drop" and leaves nothing to act on. Text dragged into a text field is the
// exception, left to the browser, which puts it in at the pointer. Our own card and
// bucket drags never need this: a drag that started in the page can't load anything.
function refuseExternalDrop(ev){
  if(ev.defaultPrevented || dragActive()) return;
  if(!isFileDrag(ev) && ev.target && ev.target.closest && ev.target.closest('textarea,input')) return;
  ev.preventDefault();
  if(ev.dataTransfer) ev.dataTransfer.dropEffect='none';
}
function readBase64(file){
  return new Promise((resolve,reject)=>{
    const r=new FileReader();
    r.onload=()=>{ const s=String(r.result||''); resolve(s.slice(s.indexOf(',')+1)); };
    r.onerror=()=>reject(r.error);
    r.readAsDataURL(file);
  });
}
// A dropped file's name, fit to go between the brackets of a reference: brackets and
// line breaks would end it early.
function droppedName(file){
  return file && file.name ? String(file.name).replace(/[\[\]\r\n]/g,'').trim() : '';
}
// A dropped picture keeps its name as the alt text — it's usually the only clue to
// what the picture is. A pasted one has no name worth keeping: they all arrive as
// "image.png".
function imgAlt(file, dropped){
  return (dropped && droppedName(file)) || 'image';
}
// The textarea editing card `id`'s summary notes, if one is up — the maximised
// card's or the open card's. Looked up each time rather than remembered, because a
// render can rebuild either while a save is waiting on its answer.
function liveNotesEditor(id){
  if(maxId===id && mxNotesEdit) return document.getElementById('mx-notes');
  if(cardEditing.notes===id) return document.getElementById('ed-notes');
  return null;
}
// The editor for card `id`'s notes, opened again if it has been put away — an open
// card's editor closes itself when it loses the focus, and a dialog takes it.
function reopenNotesEditor(id){
  let ed=liveNotesEditor(id);
  if(!ed && maxId===null && isOpen(id)){
    cardEditing.notes=id;
    renderCards();
    ed=liveNotesEditor(id);
  }
  return ed;
}
// Redraw wherever card `id`'s notes show read-only, after they changed underneath.
// With `pinEnd` the end is brought into sight: that's where the change went, and in
// a long note it would otherwise land out of view and look as if nothing happened.
// It's pinned again as each picture loads, since one arriving makes the note
// taller. Without it the maximised view keeps its place.
function refreshNotes(id, pinEnd){
  const mx=maxId===id ? document.getElementById('mx-notes-view') : null;
  if(mx) mxNotesScroll=pinEnd ? 1e9 : mx.scrollTop;
  renderCards();
  if(!pinEnd) return;
  const view=maxId===id ? document.getElementById('mx-notes-view')
                        : document.querySelector(`.card[data-card-id="${CSS.escape(id)}"] .note-view`);
  if(!view) return;
  const pin=()=>{ view.scrollTop=view.scrollHeight; };
  pin();
  view.querySelectorAll('img').forEach(img=>{ if(!img.complete) img.addEventListener('load', pin, {once:true}); });
}
// Put `text` into card `id`'s summary notes. `at` is {el, start, end} — replace that
// selection in that textarea, caret after — or null for "at the end, on a line of
// its own", which is where a drop on a read-only view goes. If the textarea has
// gone meanwhile, whichever editor is up now takes it at the same place; with none
// up, it goes straight into the card.
function insertIntoNotes(id, text, at){
  const el=(at && at.el && at.el.isConnected) ? at.el : liveNotesEditor(id);
  const v=el ? (el.value||'') : (cardOf(id).notes||'');
  let start=v.length, end=v.length;
  if(at){
    start=Math.min(Math.max(at.start ?? v.length, 0), v.length);
    end=Math.min(Math.max(at.end ?? start, start), v.length);
  } else {
    text=(!v || v.endsWith('\n\n') ? '' : v.endsWith('\n') ? '\n' : '\n\n')+text;
  }
  const next=v.slice(0,start)+text+v.slice(end);
  if(el){
    el.value=next;
    const caret=start+text.length;
    try{ el.setSelectionRange(caret,caret); }catch{}
    el.dispatchEvent(new Event('input',{bubbles:true}));   // the field's own handler saves it
    return;
  }
  setNotes(id, next);
  refreshNotes(id, !at);
}
// Swap a placeholder for `text` wherever the notes are now: in the editor if one is
// up — its value is the newer copy, and its next keystroke would put the placeholder
// back if the card were changed behind it — or else in the card itself. The caret
// and the scroll stay where they were. If the placeholder has gone, nothing happens:
// deleting it while it saved was a way of saying "never mind".
function swapNotePlaceholder(id, ph, text, pinEnd){
  const el=liveNotesEditor(id);
  const v=el ? (el.value||'') : (cardOf(id).notes||'');
  const i=v.indexOf(ph);
  if(i<0) return false;
  const next=v.slice(0,i)+text+v.slice(i+ph.length);
  if(el){
    const d=text.length-ph.length, s0=el.selectionStart, s1=el.selectionEnd, sc=el.scrollTop;
    const map=p=>p==null ? p : p>=i+ph.length ? p+d : p>i ? i+text.length : p;
    el.value=next;
    el.scrollTop=sc;
    try{ el.setSelectionRange(map(s0), map(s1)); }catch{}
    el.dispatchEvent(new Event('input',{bubbles:true}));
    return true;
  }
  setNotes(id, next);
  refreshNotes(id, pinEnd);
  return true;
}
// Save each file into the notes of card `id`: a placeholder now, at `at` (see
// insertIntoNotes), and the reference when the host answers (onImageSaved). A
// picture the board can draw goes in as itself; anything else — which only a drop
// brings — as a link to it, named after the file. All of them go in as one insert,
// so a drop of both kinds lands in one place. `dropped` says where they came from,
// which decides a picture's alt text.
function saveNoteFiles(id, files, at, dropped){
  if(!bridge) return;                              // demo mode: nowhere to save them
  const big=files.filter(f=>f.size>IMG_MAX_BYTES);
  if(big.length) showNotice({level:'warn', transient:true, text:`Too big for the notes (over ${IMG_MAX_BYTES/1048576} MB): ${big.map(f=>f.name||'file').join(', ')}`});
  const jobs=files.filter(f=>f.size<=IMG_MAX_BYTES).map(f=>{
    const token=Date.now().toString(36)+'-'+(++imgSeq);
    const image=IMG_TYPES.test(f.type||'');
    const alt=image ? imgAlt(f, dropped) : droppedName(f)||'file';
    const placeholder=image ? `![Saving image…](#saving-${token})` : `[Saving ${alt}…](#saving-${token})`;
    return {token, id, file:f, image, alt, placeholder, atEnd:!at};
  });
  if(!jobs.length) return;
  insertIntoNotes(id, jobs.map(j=>j.placeholder).join('\n'), at);
  for(const j of jobs){
    j.timer=setTimeout(()=>onImageSaved({token:j.token, ok:false, error:'the app didn\'t answer'}), IMG_SAVE_TIMEOUT);
    imgJobs.set(j.token, j);
    readBase64(j.file).then(
      base64=>{
        if(!imgJobs.has(j.token)) return;
        if(j.image) send(MSG.saveImage,{token:j.token, id, mediaType:j.file.type, base64});
        else send(MSG.saveFile,{token:j.token, id, name:j.file.name, base64});
      },
      ()=>onImageSaved({token:j.token, ok:false, error:'the file couldn\'t be read'}));
  }
  updateImgBusy();
}
// The host's answer: the placeholder becomes the reference, or comes out again with
// a word in the status line about why. A token that isn't waiting any more (it
// timed out, or it's from before a reload) is ignored.
function onImageSaved(p){
  const job=p && imgJobs.get(p.token);
  if(!job) return;
  imgJobs.delete(p.token);
  clearTimeout(job.timer);
  const ok=!!(p.ok && p.uri);
  const ref=job.image ? `![${job.alt}](${p.uri})` : `[${job.alt}](${p.uri})`;
  swapNotePlaceholder(job.id, job.placeholder, ok ? ref : '', job.atEnd);
  if(!ok) showNotice({level:'warn', transient:true, text:`Couldn't save ${job.image ? 'the image' : job.alt} — ${p.error||'no reason given'}.`});
  updateImgBusy();
}
// The "working" pointer, once a save has gone on long enough to notice. A
// screenshot is normally on disk before the 200 ms are up, and a pointer that
// flickers for a frame reads as a glitch rather than as progress.
function updateImgBusy(){
  const root=document.documentElement;
  if(!imgJobs.size){
    clearTimeout(imgBusyTimer); imgBusyTimer=null;
    root.classList.remove('img-busy');
    return;
  }
  if(imgBusyTimer===null && !root.classList.contains('img-busy'))
    imgBusyTimer=setTimeout(()=>{ imgBusyTimer=null; if(imgJobs.size) root.classList.add('img-busy'); }, 200);
}
// Ctrl+V into a summary notes editor. A clipboard with no picture on it is the
// browser's business. One that is only a picture — a screenshot, a "Copy image" —
// goes in as one. One with both asks which you meant, because some programs put a
// picture of what you copied beside its text (spreadsheets do, for cells); Enter takes
// the text, which is what a plain paste would have done.
function onNotesPaste(ev, id, el){
  if(!bridge) return;
  const dt=ev.clipboardData;
  const imgs=clipboardImages(dt);
  if(!imgs.length) return;
  ev.preventDefault();
  const text=dt.getData('text/plain')||'';
  const at={el, start:el.selectionStart, end:el.selectionEnd};
  if(!text.trim()){ saveNoteFiles(id, imgs, at, false); return; }
  return askModal({
    title:'Paste the text or the image?',
    body:'What you copied came as both text and a picture of it — spreadsheets do this when you copy cells. Which should go in the notes?',
    okLabel:'Paste text', altLabel:'Paste image',
  }).then(choice=>{
    // The dialog took the focus, and an open card's editor puts itself away when it
    // loses it — so the editor comes back first, with the selection you pasted over
    // still selected, and cancelling leaves you exactly where you were.
    const ed=reopenNotesEditor(id);
    if(ed){ ed.focus(); try{ ed.setSelectionRange(at.start, at.end); }catch{} }
    const where=ed ? {el:ed, start:at.start, end:at.end} : at;
    if(choice==='alt') saveNoteFiles(id, imgs, where, false);
    else if(choice===true) pasteNoteText(id, text, where);
  });
}
// The text chosen over the picture goes in as a plain paste would have put it — by
// insertText rather than by assigning the value, so Ctrl+Z takes it back out the way
// it would a paste. The assignment is only the fallback.
function pasteNoteText(id, text, at){
  const el=at && at.el;
  if(el && el.isConnected && document.activeElement===el && document.execCommand && document.execCommand('insertText', false, text)) return;
  insertIntoNotes(id, text, at);
}
// Files dropped on a card's summary notes. Into an editor they go at its caret; onto
// the read-only face — the open card's text, the maximised Preview — at the end,
// since there's no caret there to go by.
function wireNotesDrop(target, id){
  if(!target) return;
  let depth=0;                                   // dragenter/leave fire for every child crossed
  const lit=on=>target.classList.toggle('img-drop', on);
  const take=ev=>{
    if(!isFileDrag(ev)) return false;
    ev.preventDefault(); ev.stopPropagation();   // ours: not the column's, not refuseExternalDrop's
    ev.dataTransfer.dropEffect='copy';
    return true;
  };
  target.addEventListener('dragenter', ev=>{ if(take(ev)){ depth++; lit(true); } });
  target.addEventListener('dragover', take);
  target.addEventListener('dragleave', ev=>{ if(isFileDrag(ev) && --depth<=0){ depth=0; lit(false); } });
  target.addEventListener('drop', ev=>{
    if(!take(ev)) return;
    depth=0; lit(false);
    const ed=target.matches('textarea') ? target : target.querySelector('textarea');
    const {files, folders}=droppedFiles(ev.dataTransfer);
    dropNoteFiles(id, files, ed ? {el:ed, start:ed.selectionStart, end:ed.selectionEnd} : null, folders);
  });
}
// The files a drop brought, and how many folders came with them. A folder arrives in
// `files` looking like a file with nothing in it to read; only its entry in `items`,
// which lines up with `files` and lasts as long as the drop event, says what it is.
function droppedFiles(dt){
  const files=Array.from((dt && dt.files)||[]);
  const items=Array.from((dt && dt.items)||[]).filter(it=>it && it.kind==='file');
  if(items.length!==files.length || !items.every(it=>typeof it.webkitGetAsEntry==='function')) return {files, folders:0};
  const isDir=items.map(it=>{ const e=it.webkitGetAsEntry(); return !!(e && e.isDirectory); });
  return {files:files.filter((f,i)=>!isDir[i]), folders:isDir.filter(Boolean).length};
}
// What a drop brought: every file goes in — a picture as itself, anything else as a
// link to it. A folder is left out, with a word in the status line rather than
// silently.
function dropNoteFiles(id, fileList, at, folders=0){
  const files=Array.from(fileList||[]);
  if(folders) showNotice({level:'ok', text:`Left out ${folders===1 ? 'a folder' : folders+' folders'} — drop the files in ${folders===1 ? 'it' : 'them'} instead.`});
  if(files.length) saveNoteFiles(id, files, at, true);
}
// Paste and drop, for one notes field: `editor` is its textarea when it is being
// edited, `dropTarget` the element that takes drops either way.
function wireNotesImages(dropTarget, editor, id){
  if(editor) editor.addEventListener('paste', ev=>onNotesPaste(ev, id, editor));
  wireNotesDrop(dropTarget, id);
}
// ---- pulling an exchange into a card's summary notes ----
// Two buttons do this — the maximised card's "Pull last exchange", and the one on
// every exchange heading in the report — and what they put in the notes has to be
// the same thing in the same shape, so both come through here.
//
// An exchange is the prompt and the reply together: a reply on its own reads as the
// answer to a question the notes never asked. The prompt is plain text you typed, so
// it goes in quoted — that sets it apart from the reply at a glance, and keeps any
// Markdown you happened to type contained inside the quote instead of loose in the
// document (a pasted # still makes a heading, but a heading *within* the quote, which
// can't reshape the notes around it). The reply IS Markdown, straight from the .jsonl
// with its ## and ** intact, and goes in verbatim.
function exchangeBlock(x, verb){
  const prompt=String(x.prompt||'').replace(/\s+$/,'');
  const reply=String(x.reply||'').replace(/\s+$/,'');
  // Two times, and they answer different questions: when you pulled this, and when
  // it was said. The pull time is labelled so it can't be mistaken for the other,
  // which is the one that dates the conversation. The exchange's own time is the
  // same one the report's heading shows — reply, falling back to prompt — so a block
  // in the notes carries the stamp of the heading you pulled it from.
  const when=x.replyTimestampUtc||x.promptTimestampUtc;
  let b=`**[${verb||'Pulled'} - ${clock(new Date())}] Claude exchange${when ? ' · '+formatEdited(when) : ''}**`;
  if(prompt) b+='\n\n**You asked**\n\n'+prompt.split('\n').map(l=>'> '+l).join('\n');
  b+='\n\n**Claude replied**\n\n'+(reply || '_No reply yet — this prompt was the last thing in the transcript._');
  return b;
}
// The same exchange with the markup taken off, for pasting somewhere that has no
// idea what a ## is. It goes through the renderer rather than stripping characters:
// mdToHtml is the only thing in the app that knows what the markup *means*, so
// working back from what it produced keeps the two readings of a document in step —
// a table stays a table, a fenced block keeps its lines, and a > quote loses its
// markers instead of carrying them into the paste.
const MD_PLAIN_BLOCK=/^(P|DIV|H[1-6]|PRE|BLOCKQUOTE|TABLE)$/;
function mdToPlain(md){
  const host=document.createElement('div');
  host.innerHTML=mdToHtml(md);
  let out='';
  const visit=(node,indent)=>{
    node.childNodes.forEach(c=>{
      if(c.nodeType===3){ out+=c.nodeValue; return; }
      if(c.nodeType!==1) return;
      const tag=c.tagName;
      // An image has no text of its own; what it means in a paste is its label.
      if(tag==='IMG'){ out+='['+(c.getAttribute('alt')||'image')+']'; return; }
      // A checklist box is what it was written as, so a done item still reads as done.
      if(tag==='INPUT'){ if(c.type==='checkbox') out+=c.checked ? '[x] ' : '[ ] '; return; }
      if(tag==='BR'){ out+='\n'+indent; return; }
      if(tag==='HR'){ out+='\n\n'+indent+'---'; return; }
      // A list keeps its markers — they're structure a reader needs, not markup —
      // and an ordered one keeps its numbers, which is the whole difference between
      // the two. Items are walked from here rather than falling through as blocks,
      // so they stay on consecutive lines instead of being spaced apart like
      // paragraphs, and a nested list simply indents one level further in.
      if(tag==='UL'||tag==='OL'){
        let n=0;
        // A list stands off from the block above it like any other, but a list
        // nested inside an item belongs to that item and stays tight against it.
        if(c.parentNode && c.parentNode.tagName!=='LI') out+='\n';
        Array.from(c.children).forEach(li=>{
          if(li.tagName!=='LI') return;
          out+='\n'+indent+(tag==='OL' ? (++n)+'. ' : '- ');
          visit(li,indent+'  ');
        });
        out+='\n';
        return;
      }
      // Table rows go out tab-separated, which is what a spreadsheet or an email
      // makes sense of; the header separator row has no text and drops out by itself.
      if(tag==='TR'){ out+='\n'+indent; visit(c,indent); return; }
      if(tag==='TH'||tag==='TD'){ visit(c,indent); out+='\t'; return; }
      if(MD_PLAIN_BLOCK.test(tag)){ out+='\n\n'+indent; visit(c,indent); return; }
      visit(c,indent);
    });
  };
  visit(host,'');
  return out.replace(/[ \t]+$/gm,'').replace(/\n{3,}/g,'\n\n').trim();
}
// Inserted at the top under a rule rather than replacing anything, so notes you
// wrote yourself are never overwritten — and pulling twice stacks the newest first,
// which is the order you read them in. The block is fenced by a rule above and one
// below, so it reads as one thing wherever it lands; the one below is left off when
// the notes already open with a rule, since that rule is the top of the block pulled
// last time and two in a row would just be an empty band. Returns how much text
// landed, which is what both callers report back.
function insertExchangeIntoNotes(id,x){
  const c=cardOf(id); if(!c) return 0;
  const block=exchangeBlock(x);
  const cur=String(c.notes||'').replace(/^\s+|\s+$/g,'');
  const closing=/^-{3,}[ \t]*(\n|$)/.test(cur) ? '' : '\n\n---';
  setNotes(id, cur ? '---\n\n'+block+closing+'\n\n'+cur : '---\n\n'+block+'\n\n---');
  return block.length;
}
// What either caller says afterwards: how much landed, when it was said, and
// whether the host had to cap it on the way through.
function pullMsg(n,x){
  const capped=[];
  if(x.promptTruncated) capped.push('the prompt was capped at 20,000 characters');
  if(x.replyTruncated) capped.push('the reply was capped at 100,000 characters');
  const when=x.replyTimestampUtc||x.promptTimestampUtc;
  return `Added ${n.toLocaleString()} characters at the top of the notes${when ? ', from '+formatEdited(when) : ''}`
       + (capped.length ? ' — '+capped.join(', ')+'.' : '.');
}
// Reply to the maximised card's "Pull last exchange" — its own read, tagged so it
// lands here instead of in the report's cache.
function onPulledExchange(p){
  if(!p || maxId!==p.id) return;          // the view moved on; the reply is stale
  const x=p.found && (p.exchanges||[])[0];
  if(!x){
    renderCardMax();                      // puts the button back
    mxMsg('Nothing to pull — the transcript holds no conversation.');
    return;
  }
  const n=insertExchangeIntoNotes(p.id,x);
  mxNotesEdit=false;                      // show what landed, rendered...
  mxNotesScroll=0;                        // ...scrolled to it, which is now the top
  renderCardMax();
  mxMsg(pullMsg(n,x));
}
// ---- checklists in the summary notes ----
// The maximised card's "Add checklist" puts a short "- [ ]" list in the notes, which
// the rendered view draws as boxes you can tick (mdList draws them, wireCardMax turns
// them on). Where it goes follows what you're doing: while you're editing, in at the
// caret; while you're reading, on top of the notes, the way a pulled exchange goes.
const CHECKLIST_ITEMS=['Item 1','Item 2','Item 3'];
const CHECKLIST_MARK='- [ ] ';
function checklistBlock(){ return CHECKLIST_ITEMS.map(t=>CHECKLIST_MARK+t).join('\n'); }
function addChecklist(id){
  const ed=maxId===id && mxNotesEdit ? document.getElementById('mx-notes') : null;
  if(ed){ insertChecklistAtCaret(id, ed); return; }
  setNotes(id, withChecklistOnTop(cardOf(id).notes));
  mxNotesScroll=0;                        // show it where it landed, which is the top
  renderCardMax();
}
// On top, with a rule between it and what was already there — unless that already
// opens with a rule (a pulled exchange does), since two in a row would just be an
// empty band. Blank lines at the very top go; nothing else in the notes is touched.
function withChecklistOnTop(notes){
  const raw=String(notes||'');
  const cur=raw.trim() ? raw.replace(/^(?:[ \t]*(?:\r\n?|\n))+/,'') : '';
  const sep=!cur ? '' : MD_HR.test(cur.split(/\r\n?|\n/,1)[0]) ? '\n\n' : '\n\n---\n\n';
  return checklistBlock()+sep+cur;
}
// At the caret, on lines of its own — a list can't start halfway along a line — and
// in the way a paste goes, so Ctrl+Z takes it back out. The first item's words are
// left selected, so what you type next replaces them.
function insertChecklistAtCaret(id, ed){
  const v=ed.value||'', a=ed.selectionStart, b=ed.selectionEnd;
  const before=a>0 && v[a-1]!=='\n' ? '\n' : '';
  const after=b<v.length && v[b]!=='\n' ? '\n' : '';
  ed.focus();
  try{ ed.setSelectionRange(a,b); }catch{}
  pasteNoteText(id, before+checklistBlock()+after, {el:ed, start:a, end:b});
  const at=a+before.length+CHECKLIST_MARK.length;
  try{ ed.setSelectionRange(at, at+CHECKLIST_ITEMS[0].length); }catch{}
}
// F4 in a summary notes editor: a single "- [ ] " at the caret, the caret left after
// its space, ready for the words. Only on an empty line — a box can't start halfway
// along one, so anywhere else F4 does nothing rather than guess. A line of nothing
// but spaces counts as empty, since it looks it, and the spaces before the caret
// stay, which is how an item nests under the one above. Goes in the way a paste
// does, so Ctrl+Z takes it back out.
function plainF4(ev){ return ev.key==='F4' && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey; }
function insertChecklistItem(id, ed){
  const v=ed.value||'', a=ed.selectionStart;
  if(a!==ed.selectionEnd) return false;
  const start=a>0 ? v.lastIndexOf('\n', a-1)+1 : 0;
  const nl=v.indexOf('\n', a), end=nl<0 ? v.length : nl;
  if(v.slice(start, end).trim()) return false;
  pasteNoteText(id, CHECKLIST_MARK, {el:ed, start:a, end:a});
  return true;
}
// One box ticked or unticked, from either place a box can be ticked: the maximised
// card's rendered notes, or the popup under a card's checklist badge. Nothing is
// redrawn — the box already shows what you did, and a redraw would take the focus
// and the scroll away, or close the popup — so whatever else shows that box is set
// in place: the badges, the maximised card's notes (the box, and its words, which the
// completed stamp has just changed), and its editor if that's open. The editor
// matters most. Its next keystroke saves its whole text, which would put the old box
// back. False, and nothing written, if the line is no longer a checklist item: the
// notes changed after the box was drawn.
function setChecklistItem(id, line, done){
  const ed=liveNotesEditor(id);
  const next=setTaskMark(ed ? ed.value : cardOf(id).notes, line, done);
  if(next===null) return false;
  if(ed) ed.value=next;
  setNotes(id, next);
  paintChecklistBadges(id);
  if(maxId===id) document.querySelectorAll('#mx-notes-view input.md-task').forEach(cb=>{
    if(Number(cb.getAttribute('data-task-line'))!==line) return;
    cb.checked=done;
    repaintTaskWords(cb, next);
  });
  return true;
}
// The words beside box `cb` in the maximised card's rendered notes, redrawn from
// `notes` as they are now. Only the item's own words are swapped — everything after
// the box up to a list nested under it — so the box keeps its focus, the notes keep
// their scroll, and the nested items are left alone.
function repaintTaskWords(cb, notes){
  if(!cb.parentNode) return;
  const tmp=document.createElement('div');
  tmp.innerHTML=mdToHtml(notes);
  const src=tmp.querySelector(`input.md-task[data-task-line="${cb.getAttribute('data-task-line')}"]`);
  if(!src) return;
  const words=box=>{ const out=[]; for(let n=box.nextSibling; n && !/^(UL|OL)$/.test(n.nodeName); n=n.nextSibling) out.push(n); return out; };
  words(cb).forEach(n=>n.remove());
  cb.after(...words(src));
}
// A box ticked in the maximised card's rendered notes. One whose line has changed
// since it was drawn writes nothing, and the view is redrawn from what's stored.
function tickNoteTask(id, line, done){
  if(setChecklistItem(id, line, done)) return;
  const view=document.getElementById('mx-notes-view');
  if(view) mxNotesScroll=view.scrollTop;
  renderCardMax();
}
// A card's checklists, read off its summary notes by the renderer itself (mdToHtml's
// `tasks` collector), so what counts as a box here is exactly what the maximised card
// draws as one — a "- [ ]" in a code block doesn't. Null when the notes hold none;
// otherwise {total, done, lists}, each list an array of {done, line, depth, text, html}. The
// badge on every card and the checklist filter both ask on every render, so the
// answer is kept per card until its notes change. Most notes have no brackets at all,
// and those skip the render.
const checklistCache=new Map();   // card id -> {notes, info}
function checklistOf(id){
  const notes=cardOf(id).notes||'';
  const hit=checklistCache.get(id);
  if(hit && hit.notes===notes) return hit.info;
  let info=null;
  if(/\[[ xX]\]/.test(notes)){
    const lists=[];
    mdToHtml(notes, 0, lists);
    const items=lists.flat();
    if(items.length) info={total:items.length, done:items.filter(t=>t.done).length, lists};
  }
  checklistCache.set(id, {notes, info});
  return info;
}
// The badge in front of a card's title: an empty box while a checklist in its
// summary notes has a box left to tick, a ticked one once every box is. Hovering it
// lists the items (wireChecklistTips); clicking it opens them in a popup to tick
// (openChecklistMenu). The list is data-tip, not a title, so the browser doesn't
// draw its own slow tooltip on top, and the button is named for a screen reader by
// its count instead.
const CHECK_IC={
  open:'<rect width="18" height="18" x="3" y="3" rx="2"/>',
  done:'<rect width="18" height="18" x="3" y="3" rx="2"/><path d="m9 12 2 2 4-4"/>',
};
function checklistBadgeHtml(id){
  const cl=checklistOf(id);
  if(!cl) return '';
  const all=cl.done===cl.total;
  return `<button class="check-badge${all?' done':''}" data-checklist="${esc(id)}" data-tip="${esc(checklistTooltip(cl))}" aria-label="${esc(checklistCount(cl))}"><svg class="ic" viewBox="0 0 24 24">${all?CHECK_IC.done:CHECK_IC.open}</svg></button>`;
}
// Card `id`'s badges, wherever the card is drawn — board, Hidden panel, maximised —
// brought up to date in place. Replacing them would detach the one a popup hangs from,
// or the one a click is halfway through when a notes editor's blur repaints them. A
// badge only comes or goes with a render: one appearing could re-wrap the title and
// move the card's buttons out from under that same click.
function paintChecklistBadges(id){
  const cl=checklistOf(id);
  const all=!!cl && cl.done===cl.total;
  document.querySelectorAll('.check-badge[data-checklist]').forEach(b=>{
    if(b.getAttribute('data-checklist')!==id) return;
    b.classList.toggle('done', all);
    b.setAttribute('data-tip', cl ? checklistTooltip(cl) : '');
    b.setAttribute('aria-label', cl ? checklistCount(cl) : '');
    const svg=b.querySelector('svg');
    if(svg) svg.innerHTML=all ? CHECK_IC.done : CHECK_IC.open;
  });
}
// The badge's hover list is the branches report's own tooltip (brepTipShow): up in
// 120ms and there for as long as the pointer is, where the browser's takes about a
// second and then times out halfway down the list. One listener for the whole page,
// because the badge is drawn on the board, in the Hidden panel and in the maximised
// card, and all three are rebuilt on every render. The report shares the tooltip, so
// a pointer that isn't on a badge only hides it when a badge is what it's showing for.
// While the checklist popup is up the list is already on screen, boxes and all, so
// no badge shows it again on top — not even the one the pointer is still resting on
// after the click that opened it.
function wireChecklistTips(){
  const onBadge=()=>!!(brepTipFor && brepTipFor.classList.contains('check-badge'));
  const hide=()=>{ if(onBadge()) brepTipHide(); };
  document.addEventListener('mouseover', ev=>{
    const b=ev.target && ev.target.closest && ev.target.closest('.check-badge[data-tip]');
    if(!b || cardMenuKind==='checklist'){ hide(); return; }
    if(brepTipFor===b) return;                 // already showing (or about to) for this one
    brepTipHide();
    brepTipFor=b;
    // Read off the notes as they are now, not as they were at the last render: an
    // open card's notes editor saves as you type, and nothing redraws the card until
    // it closes.
    brepTipTimer=setTimeout(()=>{ paintChecklistBadges(b.getAttribute('data-checklist')); brepTipShow(b); }, 120);
  });
  // A click opens the popup, which lists the same items; a scroll moves the badge.
  document.addEventListener('mousedown', hide, true);
  document.addEventListener('scroll', hide, true);
  document.documentElement.addEventListener('mouseleave', hide);
}
function checklistCount(cl){ return cl.done===cl.total ? `Checklist: all ${cl.total} done` : `Checklist: ${cl.done} of ${cl.total} done`; }
// Every item, list by list with a blank line between them, nested ones indented
// under their parent. A tooltip has no scroll bar, so a very long run of checklists
// stops at CHECKLIST_TIP_MAX items and says how many more there are. The marks are a
// matched pair of colour emoji — ☑ (asked for as one, with U+FE0F) and ⬜ — because
// ☑ comes out as an emoji whether asked or not, and the plain ☐ beside it came out as
// a small text symbol. The indent is no-break spaces, which a tooltip doesn't collapse.
const CHECKLIST_TIP_MAX=40;
function checklistTooltip(cl){
  const out=[checklistCount(cl)];
  let shown=0;
  for(const list of cl.lists){
    if(shown>=CHECKLIST_TIP_MAX) break;
    out.push('');
    for(const t of list.slice(0, CHECKLIST_TIP_MAX-shown)){
      const text=t.text.length>120 ? t.text.slice(0,119)+'…' : t.text;
      out.push('\u00a0\u00a0\u00a0'.repeat(t.depth)+(t.done?'\u2611\uFE0F ':'\u2B1C ')+text);
      shown++;
    }
  }
  if(shown<cl.total) out.push('', `…and ${cl.total-shown} more`);
  out.push('', 'Click the mouse button to edit the checklist');
  return out.join('\n');
}
// ---- the checklist popup ----
// The badge's click: its checklists in a popup, boxes and all, so items can be
// ticked off without opening the card. The ⋯ menu's floating element again, like
// the branch list, and for the same reason — a list anchored to a button in a
// column that clips its overflow — so it closes on the same rules: a press outside
// it, Escape, a scroll, a board redraw.
//
// A tick repaints only what shows that box (setChecklistItem). The rest of the card
// — its notes on the board, whether the filters still let it show — is redrawn once
// the popup has gone, since a redraw is also what closes it.
//
// An item's words are plain text but for its links (mdList's `html`), which are the
// board's own anchors: wireLinks opens them on a Ctrl+click and lights them up while
// Ctrl is held, here as everywhere else.
let checklistStale=false;   // a box was ticked in the popup, and the board hasn't caught up
function openChecklistMenu(id, anchor){
  const m=document.getElementById('cardMenu');
  if(!m) return;
  if(cardMenuId===id && cardMenuKind==='checklist'){ closeCardMenu(); return; }   // the badge again closes it
  closeCardMenu();
  const cl=checklistOf(id);
  if(!cl) return;
  cardMenuKind='checklist';
  cardMenuId=id;
  brepTipHide();                  // the hover list, if it's up: this is the same list (wireChecklistTips)
  m.classList.add('cl');          // before the build, like .wt: it's what caps the popup's size
  let h=`<div class="cl-head">${esc(checklistCount(cl))}</div>`;
  cl.lists.forEach((list,n)=>{
    if(n) h+='<div class="cardmenu-sep"></div>';
    for(const t of list)
      h+=`<label class="cl-item" style="padding-left:${9+18*t.depth}px"><input type="checkbox" data-cl-line="${t.line}"${t.done?' checked':''}><span>${t.html}</span></label>`;
  });
  m.innerHTML=h;
  if(!positionCardMenu(anchor)) return;   // nothing live to hang it from — closeCardMenu already tidied up
  m.querySelectorAll('input[data-cl-line]').forEach(cb=>cb.addEventListener('change',()=>{
    checklistStale=true;
    const line=Number(cb.getAttribute('data-cl-line'));
    // A line that isn't a checklist item any more means the popup is out of date.
    // It goes, and the redraw behind it shows the notes as they are.
    if(!setChecklistItem(id, line, cb.checked)){ closeCardMenu(); return; }
    const now=checklistOf(id);
    m.querySelector('.cl-head').textContent=checklistCount(now);
    // The tick put a completed stamp on the item's words, or took one off.
    const t=now.lists.flat().find(t=>t.line===line);
    if(t && cb.nextElementSibling) cb.nextElementSibling.innerHTML=t.html;
  }));
  // A plain click on a link's words ticks the box, like one on the rest of the item's
  // words. wireLinks calls that click off before the label can pass it to the box;
  // a Ctrl+click it keeps for itself, and that never gets this far.
  m.querySelectorAll('.cl-item').forEach(row=>row.addEventListener('click',ev=>{
    if(ev.target.closest && ev.target.closest('a')) row.querySelector('input').click();
  }));
}
// After the popup closes (closeCardMenu schedules it). If another popup is up by
// then — the press that closed this one opened it — that one's closing does it.
function redrawAfterChecklist(){
  if(!checklistStale || cardMenuId!==null) return;
  checklistStale=false;
  const view=document.getElementById('mx-notes-view');
  if(view) mxNotesScroll=view.scrollTop;    // the maximised card redraws with the board
  renderCards();
}
