// Claude Session Organiser — the board script, part 8 of 14: tags, the ask dialog, the day filter and clear / reapply.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- tags (global) ----
// The two tag filters applied together (AND): the tri-state checkbox in front of
// the "Tags:" label — does the card carry any tag at all, one deleted from the bar
// included (the card still carries it) — and then the per-tag chips, each of
// which is tri-state in the same way. Ticked chips (✓) combine the
// way the OR/AND switch beside the label says: OR shows a card carrying any of
// them, AND only a card carrying all of them. A crossed chip (✕) hides every card
// carrying that tag either way and beats an include, so ticking a tag and crossing
// another the same card carries hides it.
function passesTagFilter(c){
  const tags=c.tags||[];
  if(taggedFilter===true && !tags.length) return false;
  if(taggedFilter===false && tags.length) return false;
  return passesTagChips(tags);
}
// The chips alone. `asTicked` reads that one tag's chip as ticked whatever it says,
// which is how the tag bar's counts ask what ticking a chip would show.
function passesTagChips(tags, asTicked){
  const all=tagFilterMode()==='and';
  let anyIncluded=false, matched=all;   // OR: one hit is enough; AND: one miss is enough
  const chips=asTicked===undefined ? tagFilter : new Map(tagFilter).set(asTicked, true);
  for(const [t,on] of chips){
    if(!on){ if(tags.includes(t)) return false; continue; }
    anyIncluded=true;
    const has=tags.includes(t);
    if(all){ if(!has) matched=false; } else if(has) matched=true;
  }
  if(anyIncluded && !matched) return false;
  return true;
}
// The OR/AND switch itself. Persisted, like the Recent and Type filters: it is a
// way of reading the chips rather than a filter of its own — with no chip ticked,
// or one, the two modes show the same board — so "Clear filters" leaves it alone,
// while "Reapply filters" puts back the mode the remembered chips were read under.
const TAG_FILTER_MODES=['or','and'];
function tagFilterMode(){
  const v=store && store.tagFilterMode;
  return TAG_FILTER_MODES.includes(v) ? v : 'or';
}
function setTagFilterMode(v){
  if(!TAG_FILTER_MODES.includes(v)) v='or';
  if(tagFilterMode()===v) return;
  store.tagFilterMode=v;
  save(); renderTagbar(); render(); renderHidden(); renderDayFilter(false);
}
function updateTagFilterModeUI(){
  const v=tagFilterMode();
  const or=document.getElementById('tagmodeor'), and=document.getElementById('tagmodeand');
  if(or) or.classList.toggle('active', v==='or');
  if(and) and.classList.toggle('active', v==='and');
}
// indeterminate can't be expressed in markup, so the checkbox's look is always
// driven from taggedFilter here rather than from the browser's own toggle.
function updateTaggedFilterUI(){
  const el=document.getElementById('taggedonly');
  el.indeterminate = taggedFilter===null;
  el.checked = taggedFilter===true;
  el.title = taggedFilter===null ? 'Tagged-card filter is off — click to show only cards that carry at least one tag'
           : taggedFilter===true ? 'Showing only cards that carry at least one tag — click to hide them instead'
           : 'Hiding every card that carries a tag — click to turn the filter off';
}
// Click cycles off → only tagged → only untagged → off. The browser has already
// flipped .checked by the time this runs; updateTaggedFilterUI puts it right.
function cycleTaggedFilter(){
  taggedFilter = taggedFilter===null ? true : (taggedFilter===true ? false : null);
  updateTaggedFilterUI(); render(); renderHidden(); renderDayFilter(false);
}
// The "Code" filter, same tri-state pattern: a card "has code changes" when its
// session committed on at least one branch somewhere (see committedBranches).
// Non-Claude items have no session, so they count as no code changes.
function inCodeFilter(s){
  if(codeFilter===null) return true;
  return codeFilter === (s.trees||[]).some(t=>(t.committedBranches||[]).length>0);
}
function updateCodeFilterUI(){
  const el=document.getElementById('codefilter');
  el.indeterminate = codeFilter===null;
  el.checked = codeFilter===true;
  el.title = codeFilter===null ? 'Code-changes filter is off — click to show only cards whose session committed code'
           : codeFilter===true ? 'Showing only cards whose session committed code — click to show the ones that didn’t instead'
           : 'Showing only cards whose session committed nothing — click to turn the filter off';
  // The label is an icon with no word beside it, so it carries the same tooltip.
  const lbl=document.getElementById('codefilterlbl'); if(lbl) lbl.title=el.title;
}
function cycleCodeFilter(){
  codeFilter = codeFilter===null ? true : (codeFilter===true ? false : null);
  updateCodeFilterUI(); render(); renderHidden(); renderDayFilter(false);
}
// The checklist filter, same tri-state pattern again, over the checkboxes in a card's
// summary notes (checklistOf). Only a card that has a checklist ever passes it: ticked
// shows the ones whose every box is ticked, unticked the ones with a box still to
// tick — the same two states as the badge in front of a card's title. Items take part
// as much as sessions do: they keep summary notes too.
function inChecklistFilter(s){
  if(checklistFilter===null) return true;
  const cl=checklistOf(s.id);
  return !!cl && checklistFilter===(cl.done===cl.total);
}
function updateChecklistFilterUI(){
  const el=document.getElementById('checklistfilter');
  el.indeterminate = checklistFilter===null;
  el.checked = checklistFilter===true;
  el.title = checklistFilter===null ? 'Checklist filter is off — click to show only cards whose checklists are all ticked'
           : checklistFilter===true ? 'Showing only cards whose checklists are all ticked — click to show the ones with boxes still to tick instead'
           : 'Showing only cards with checklist boxes still to tick — click to turn the filter off';
  const lbl=document.getElementById('checklistfilterlbl'); if(lbl) lbl.title=el.title;
}
function cycleChecklistFilter(){
  checklistFilter = checklistFilter===null ? true : (checklistFilter===true ? false : null);
  updateChecklistFilterUI(); render(); renderHidden(); renderDayFilter(false);
}
// The parked filter, same tri-state pattern once more, over the tags right-clicked
// yellow (isParkedCard): ticked shows only the cards set aside, unticked only the
// ones still in the loop.
function inParkedFilter(s){
  if(parkedFilter===null) return true;
  return parkedFilter===isParkedCard(cardOf(s.id));
}
function updateParkedFilterUI(){
  const el=document.getElementById('parkedfilter');
  el.indeterminate = parkedFilter===null;
  el.checked = parkedFilter===true;
  el.title = parkedFilter===null ? 'Parked filter is off — click to show only cards with a parked (yellow) tag'
           : parkedFilter===true ? 'Showing only cards with a parked tag — click to hide them instead'
           : 'Hiding every card with a parked tag — click to turn the filter off';
  const lbl=document.getElementById('parkedfilterlbl'); if(lbl) lbl.title=el.title;
}
function cycleParkedFilter(){
  parkedFilter = parkedFilter===null ? true : (parkedFilter===true ? false : null);
  updateParkedFilterUI(); render(); renderHidden(); renderDayFilter(false);
}
// How many cards carry each tag — the "(N)" on every chip. Counts live cards only:
// deleted ones are gone for good, hidden ones count only while the Hidden panel is
// open on its Hidden view, and cards whose session has gone from disk only while it
// is open on the Gone view that draws them. Every filter outside the tag bar narrows it too — the search box, the
// day/recency buttons, Recent, Type, Live, Code, Checklist, Parked and the project — and so do
// the other chips, read as ticking this one would leave them: a chip counts the
// cards that would be on the board if it were ticked. So with AND, ticking one
// chip recounts every other chip as the cards carrying both; with OR, a tick
// narrows nothing, since ticking another chip only adds its cards. A crossed chip
// takes its cards out of every other count in either mode, since crossing beats
// ticking; its own count is the cards ticking it instead would show. The tagged
// checkbox is left out: "untagged only" would read every chip as 0.
function tagCounts(){
  const q=(document.getElementById('search').value||'').toLowerCase();
  const chips=tagFilter.size>0;
  const n={};
  allItems().concat(goneCardsShown()).forEach(s=>{
    const c=cardOf(s.id);
    if(c.deleted) return;
    if(c.hidden && !s.orphan && !hiddenCardsShown()) return;   // goneCardsShown() is already the panel's own population
    if(!(c.tags||[]).length) return;     // nothing to count, so skip the filter checks
    if(!passesNonTagFilters(s) || !match(s,q)) return;
    c.tags.forEach(t=>{ if(!chips || passesTagChips(c.tags, t)) n[t]=(n[t]||0)+1; });
  });
  return n;
}
// Do the chips narrow the counts? A tick does with AND, a cross does with either.
function tagChipsNarrow(){
  const and=tagFilterMode()==='and';
  for(const on of tagFilter.values()) if(and || !on) return true;
  return false;
}
// Is anything narrowing the counts? While something is, the bar drops the chips it
// leaves at 0; with nothing, every chip shows, 0s included.
function tagCountsNarrowed(){ return nonTagFilterActive() || tagChipsNarrow(); }
// Is a filter outside the tag bar narrowing the board?
function nonTagFilterActive(){
  return codeFilter!==null
      || checklistFilter!==null
      || parkedFilter!==null
      || dayFilterKeys.size>0
      || !!(store && store.recentOpenFilter)
      || typeFilterMode()!=='all'
      || liveFilter.size>0
      || !!projectFilter
      || !!(document.getElementById('search').value||'').trim();
}
// The chip is on the bar unless another filter is narrowing the board and leaves it
// no card. A ticked or crossed chip stays whatever its count, so it can always be
// clicked off again, and so does one whose name the search box matches (any case,
// any part of it): typing part of a tag's name is looking for that tag, even one
// no card carries. `q` is the search, trimmed and lowercased.
function tagChipShown(t, n, narrowing, q=''){
  return !narrowing || n>0 || tagFilter.has(t) || (!!q && textMatches(t.toLowerCase(), q));
}
// What the bar does with a chip tagChipShown leaves off it: 'hide' it, or 'grey' it
// out (.chip.unmatched) and leave it in its place. Set from the ☰ menu's "Tags at 0"
// and persisted. Which chips that is, and how a chip behaves, is the same either
// way: a greyed chip is still a chip, and clicking it ticks it as before.
const ZERO_TAG_CHIPS=['hide','grey'];
function greyZeroTagChips(){ return !!store && store.zeroTagChips==='grey'; }
function setZeroTagChips(v){
  if(!ZERO_TAG_CHIPS.includes(v)) v='hide';
  if((greyZeroTagChips() ? 'grey' : 'hide')===v) return;
  store.zeroTagChips=v;
  save(); updateZeroTagChipsUI(); refreshTagCounts();
}
function updateZeroTagChipsUI(){
  const v=greyZeroTagChips() ? 'grey' : 'hide';
  ZERO_TAG_CHIPS.forEach(m=>{ const b=document.getElementById('zerotags-'+m); if(b) b.classList.toggle('active', v===m); });
}
// Brings the chips' counts up to date in place, showing or hiding (or greying) each
// as above. renderDayFilter calls it, so it runs on every filter change and on the
// minute tick; updating the chips rather than rebuilding them means a drag along
// the bar or a hover is never torn down underneath it.
function refreshTagCounts(){
  const counts=tagCounts(), narrowing=tagCountsNarrowed();
  const q=(document.getElementById('search').value||'').trim().toLowerCase();
  document.querySelectorAll('#tagbar .chip').forEach(s=>{
    const t=s.dataset.tag, n=counts[t]||0;
    const cnt=s.querySelector('.n');
    cnt.textContent='('+n+')';
    cnt.title=(n===1 ? '1 card carries this tag' : n+' cards carry this tag')
             +(narrowing ? ', of the cards ticking it would show as the other filters stand' : '');
    const shown=tagChipShown(t, n, narrowing, q), grey=!shown && greyZeroTagChips();
    s.hidden=!shown && !grey;
    s.classList.toggle('unmatched', grey);
  });
}
function renderTagbar(){
  updateTaggedFilterUI();
  updateCodeFilterUI();   // rides along: renderTagbar runs on load and every state push, and the Code checkbox needs its indeterminate state driven from JS just like the tagged one
  updateChecklistFilterUI();   // ...and so does the checklist one
  updateParkedFilterUI();      // ...and the parked one
  updateTagFilterModeUI();
  updateZeroTagChipsUI();   // the ☰ menu's Hide / Grey, so a store reloaded from disk shows in it
  const el=document.getElementById('tagbar'); el.innerHTML='';
  // clean stale filter entries (in case tag was deleted)
  for(const t of [...tagFilter.keys()]) if(!store.tags.includes(t)) tagFilter.delete(t);
  store.tags.forEach(t=>{
    const on=tagFilter.get(t);          // undefined = off, true = include only, false = exclude
    const s=document.createElement('span'); s.className='chip'+(on===true?' filtering':on===false?' excluding':'');
    s.dataset.tag=t;
    // A click anywhere on the chip but its × cycles the filter — the checkbox is
    // just where the state shows. Renaming moved to a right-click so the name,
    // the widest part of the chip, could be the thing you click to filter.
    s.title=(on===true  ? 'Showing only cards that carry this tag — click to hide them instead'
           : on===false ? 'Hiding every card that carries this tag — click to turn this chip off'
           :              'This chip is off — click to show only cards that carry this tag')
           +'. Drag to reorder, right-click to rename.';
    s.onclick=()=>cycleTagFilter(t);
    s.oncontextmenu=ev=>{ ev.preventDefault(); renameTag(t); };
    s.draggable=true;
    s.addEventListener('dragstart',ev=>{ draggingTag=t; ev.dataTransfer.effectAllowed='move'; ev.dataTransfer.setData('tag',t); s.classList.add('drag-tag'); });
    s.addEventListener('dragend',()=>{ draggingTag=null; s.classList.remove('drag-tag'); clearTagDropMarks(); flushPending(); });
    const ck=document.createElement('span'); ck.className='ck'+(on===undefined?' off':'');
    ck.textContent= on===true ? '✓' : on===false ? '✕' : '☐';
    const lbl=document.createElement('span'); lbl.className='lbl'; lbl.textContent=t;
    const cnt=document.createElement('span'); cnt.className='n';   // refreshTagCounts fills it in
    const x=document.createElement('span'); x.className='x'; x.textContent='×'; x.title='Delete from the tag bar — the cards carrying it keep it'; x.onclick=ev=>{ev.stopPropagation();deleteTag(t);};
    s.append(ck,lbl,cnt,x); el.appendChild(s);
  });
  refreshTagCounts();
}
// ---- tag bar reordering ----
// The bar's order is store.tags itself, so moving a tag here moves it in the
// card's tag list too (tagListRows walks store.tags). A drop is placed against
// the chip nearest the pointer on the pointer's own line — the bar wraps, so a
// chip further right on the line above is not "after" where you let go — and
// the gaps between chips count, so it never takes pixel-hunting to hit one.
function tagDropTarget(x, y){
  // A chip hidden at 0 has no box, so it would read as a line of its own at the top.
  const chips=[...document.querySelectorAll('#tagbar .chip:not([hidden])')].map(el=>({el, r:el.getBoundingClientRect()}));
  if(!chips.length) return null;
  // The lines, top to bottom. Chips on one line share a top; the 6px between
  // lines is split between the line above and the one below.
  const lines=[];
  chips.forEach(c=>{ const l=lines.find(l=>Math.abs(l[0].r.top-c.r.top)<2); if(l) l.push(c); else lines.push([c]); });
  const line=lines.find(l=>y<=l[0].r.bottom+3) || lines[lines.length-1];
  const hit=line.find(c=>x < c.r.left+c.r.width/2);
  return hit ? {tag:hit.el.dataset.tag, el:hit.el, before:true} : {tag:line[line.length-1].el.dataset.tag, el:line[line.length-1].el, before:false};
}
function clearTagDropMarks(){ document.querySelectorAll('#tagbar .tag-drop-before,#tagbar .tag-drop-after').forEach(el=>el.classList.remove('tag-drop-before','tag-drop-after')); }
function markTagDrop(x, y){
  clearTagDropMarks();
  const d=tagDropTarget(x, y);
  if(d) d.el.classList.add(d.before?'tag-drop-before':'tag-drop-after');
}
// Move tag `t` to just before (or after) `target`. Undo takes it back, silently
// like a card reorder: nothing was lost, so a toast would only be in the way.
// The undo moves the one tag back to its old slot rather than restoring the whole
// list, so a tag made or renamed in between survives it.
function moveTag(t, target, before){
  if(t===target || !store.tags.includes(t) || !store.tags.includes(target)) return;
  const from=store.tags.indexOf(t);
  const next=store.tags.filter(x=>x!==t);
  next.splice(next.indexOf(target)+(before?0:1), 0, t);
  if(next.indexOf(t)===from) return;   // let go where it already was
  store.tags=next;
  pushUndo(`Moved tag '${t}'`, ()=>{
    const i=store.tags.indexOf(t); if(i<0) return;
    store.tags.splice(i,1); store.tags.splice(Math.min(from, store.tags.length), 0, t);
  }, true);
  save(); renderTagbar();
}
// Click cycles off → only this tag → hide this tag → off, matching the tri-state
// checkbox in front of "Tags:".
function cycleTagFilter(t){
  const on=tagFilter.get(t);
  if(on===undefined) tagFilter.set(t,true);
  else if(on===true) tagFilter.set(t,false);
  else tagFilter.delete(t);
  renderTagbar(); render(); renderHidden(); renderDayFilter(false);
}
function createTag(){
  const i=document.getElementById('newtag'); const v=i.value.trim();
  if(v && !store.tags.includes(v)){ store.tags.push(v); save(); renderTagbar(); }
  i.value='';
}
// ---- ask dialog ----
// One in-app dialog for every "are you sure?" and "what should it be called?".
// Resolves to null when cancelled (Esc, ✕, Cancel, backdrop), to true for a plain
// confirm, or to the field's text when `input` is given — or to 'alt' when an
// `altLabel` offers a second answer and that one is taken ("this, or that?").
// Enter presses whichever button has the focus, and OK when none does. Refreshes
// queue while it is up (paused() reads askOpen) so the board can't re-render under it.
let askOpen=false;
function askModal({title, body='', input=null, okLabel='OK', altLabel=null, danger=false}){
  return new Promise(resolve=>{
    const m=document.getElementById('askModal'), inp=document.getElementById('askInput'), ok=document.getElementById('askOk');
    const alt=document.getElementById('askAlt');
    document.getElementById('askTitle').textContent=title;
    document.getElementById('askBody').textContent=body;
    inp.style.display=input===null?'none':''; inp.value=input===null?'':input;
    ok.textContent=okLabel; ok.classList.toggle('danger', !!danger);
    alt.style.display=altLabel?'':'none'; alt.textContent=altLabel||'';
    const prev=document.activeElement;
    askOpen=true; m.style.display='flex';
    const done=v=>{
      askOpen=false; m.style.display='none'; m.onkeydown=null; m.onmousedown=null;
      if(prev && prev.focus) { try{ prev.focus(); }catch(_){} }
      resolve(v);
      flushPending();
    };
    ok.onclick=()=>done(input===null?true:inp.value);
    alt.onclick=()=>done('alt');
    document.getElementById('askCancel').onclick=document.getElementById('askX').onclick=()=>done(null);
    m.onmousedown=ev=>{ if(ev.target===m) done(null); };
    m.onkeydown=ev=>{
      ev.stopPropagation();                       // the board's own Escape/shortcut handlers stay out of it
      if(ev.key==='Escape'){ ev.preventDefault(); done(null); }
      else if(ev.key==='Enter' && !ev.shiftKey){
        ev.preventDefault();
        // Tabbing to a button and pressing Enter means that button — the only way to
        // reach a second answer from the keyboard. From the text box, it means OK.
        const f=document.activeElement;
        (f && f.tagName==='BUTTON' && m.contains(f) ? f : ok).click();
      }
    };
    setTimeout(()=>{ if(input===null) ok.focus(); else { inp.focus(); inp.select(); } },0);
  });
}
async function renameTag(old){
  const v=await askModal({title:'Rename tag', body:`Rename "${old}" to:`, input:old, okLabel:'Rename'}); if(v===null) return;
  const nv=String(v).trim(); if(!nv||nv===old) return;
  // Renaming onto a tag that already exists (in any case) is a merge, not a
  // duplicate: every card carrying the old one gets the existing one instead.
  const clash=store.tags.find(t=>t!==old && t.toLowerCase()===nv.toLowerCase());
  if(clash){
    const n=Object.values(store.cards).filter(c=>(c.tags||[]).includes(old)).length;
    const r=await askModal({title:'Tag already exists', body:`"${clash}" already exists. Merge "${old}" into it? ${n} card${n===1?'':'s'} will carry "${clash}" instead.`, okLabel:`Merge into "${clash}"`});
    if(r===null) return;
    Object.values(store.cards).forEach(c=>{
      const tags=c.tags||[];
      if(!tags.includes(old)) return;
      c.tags=tags.filter(t=>t!==old); if(!c.tags.includes(clash)) c.tags.push(clash);
      renameParkedTag(c, old, clash);
    });
    store.tags=store.tags.filter(t=>t!==old);
    if(tagFilter.has(old)){ const on=tagFilter.get(old); tagFilter.delete(old); if(!tagFilter.has(clash)) tagFilter.set(clash,on); }
    invalidateHay(); save(); renderAll(); return;
  }
  store.tags=store.tags.map(t=>t===old?nv:t);
  // A card can already carry the new name — deleting a tag from the bar leaves it
  // on its cards — so the rename leaves it carrying that name once, not twice.
  Object.values(store.cards).forEach(c=>{c.tags=[...new Set((c.tags||[]).map(t=>t===old?nv:t))]; renameParkedTag(c, old, nv);});
  if(tagFilter.has(old)){ const on=tagFilter.get(old); tagFilter.delete(old); tagFilter.set(nv,on); }
  invalidateHay(); save(); renderAll();
}
// Deleting a tag takes its chip off the bar and nothing else. Every card carrying
// it keeps it — still drawn on the card and still found by the search box — so a
// tag can leave the bar without losing what it recorded. Making the tag again
// (the "+ new tag" box, or typing it into a card's combo) brings the chip back,
// counting those cards. Undo puts the one tag back in its old slot, as a reorder's
// does, so a tag made in between survives it.
async function deleteTag(t){
  const n=Object.values(store.cards).filter(c=>(c.tags||[]).includes(t)).length;
  const body=n ? `Delete "${t}" from the tag bar? The ${n} card${n===1?'':'s'} carrying it keep${n===1?'s':''} it, and search still finds ${n===1?'it':'them'}.`
               : `Delete "${t}" from the tag bar? No card carries it.`;
  if(await askModal({title:'Delete tag', body, okLabel:'Delete'})===null) return;
  const from=store.tags.indexOf(t); if(from<0) return;
  store.tags=store.tags.filter(x=>x!==t);
  tagFilter.delete(t);
  pushUndo(`Deleted tag '${t}' from the tag bar`, ()=>{
    if(!store.tags.includes(t)) store.tags.splice(Math.min(from, store.tags.length), 0, t);
  });
  save(); renderAll();
}
// The one wording for "flag deleted", used by both the card and the maximised view.
const DELETE_CARD_CONFIRM='Nothing is removed from disk — the .jsonl file stays put. To bring it back, use Undo now or the Maintenance panel later.';
async function confirmDeleteCard(id){
  if(await askModal({title:'Flag this session as deleted in the organiser?', body:DELETE_CARD_CONFIRM, okLabel:'Flag deleted', danger:true})===null) return;
  deleteCard(id);
}

// ---- day / recency filter ----
// A transient view filter (like the tag filter): show only cards whose last-edited
// or Claude-activity timestamp falls in a chosen window. Runtime-only, so it always
// starts on "All" (no filter) when the app opens. Two kinds of button:
//   • calendar days  — Today, Yesterday, then the eight preceding days by weekday
//     name (labels rebuilt each renderAll so they follow the date). Days 7+ back
//     repeat this week's weekday names, so they're prefixed "Last " to disambiguate.
//   • recency bands  — 15m/30m/1h/2h/3h/4h/4h+ : disjoint "how long ago" windows.
// Bands are half-open on age (>= fromMin and < toMin) so no card-age falls in two of
// them. 4h+ has no upper bound but is floored at today's midnight, so it never reaches
// into yesterday (that's what the Yesterday button is for).
//
// Several buttons can be active at once, OR'd like the tag filter — a card shows if it
// falls in ANY selected window. Plain click selects just that one, ctrl/cmd+click toggles
// one in or out, shift+click selects the whole run between the last plain click and here.
const WEEKDAY_NAMES=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const FILTER_BANDS=[
  {key:'m15', label:'15m', fromMin:0,   toMin:15,   title:'Updated in the last 0–15 minutes'},
  {key:'m30', label:'30m', fromMin:15,  toMin:30,   title:'Updated 15–30 minutes ago'},
  {key:'h1',  label:'1h',  fromMin:30,  toMin:60,   title:'Updated 30–60 minutes ago'},
  {key:'h2',  label:'2h',  fromMin:60,  toMin:120,  title:'Updated 1–2 hours ago'},
  {key:'h3',  label:'3h',  fromMin:120, toMin:180,  title:'Updated 2–3 hours ago'},
  {key:'h4',  label:'4h',  fromMin:180, toMin:240,  title:'Updated 3–4 hours ago'},
  {key:'h4p', label:'4h+', fromMin:240, toMin:null, sinceMidnight:true, title:'Updated 4+ hours ago, back to the start of today — never into yesterday'},
];
// The last weekday button sits MAX_DAY_AGO days back; "Older" covers everything from
// before that day begins, all the way back.
const MAX_DAY_AGO=9;
function dayFilterDefs(){
  // Chronological, most-recent → oldest: All, recency bands, calendar days, then Older.
  const defs=[{key:null, label:'All', title:'No date filter — show every card the other filters leave on the board'}];
  FILTER_BANDS.forEach(b=>defs.push(Object.assign({kind:'band'}, b)));
  defs.push(
    {key:'d0', kind:'day', daysAgo:0, label:'Today',     title:'Cards last edited or last active today'},
    {key:'d1', kind:'day', daysAgo:1, label:'Yesterday', title:'Cards last edited or last active yesterday'},
  );
  let oldest='';
  for(let d=2; d<=MAX_DAY_AGO; d++){
    const dt=new Date(); dt.setHours(0,0,0,0); dt.setDate(dt.getDate()-d);
    // Weekday names repeat after a week, so 7+ days back gets a "Last " prefix
    // (e.g. "Last Wednesday" vs today's Wednesday).
    const label=(d>=7?'Last ':'')+WEEKDAY_NAMES[dt.getDay()];
    oldest=label;
    defs.push({key:'d'+d, kind:'day', daysAgo:d, label, title:'Cards last edited or last active on '+label});
  }
  defs.push({key:'older', kind:'older', label:'Older', title:'Cards last edited or last active before '+oldest+' — older than the earliest day shown'});
  return defs;
}
// The defs behind the currently-selected keys. Empty when the filter is off ("All").
function activeDefs(){ return dayFilterKeys.size ? dayFilterDefs().filter(d=>d.key!==null && dayFilterKeys.has(d.key)) : []; }
// Does a single timestamp t (epoch ms) fall in the active filter's window, as of `now`?
function tsMatches(t, now, def){
  if(def.kind==='day'){
    const start=new Date(now); start.setHours(0,0,0,0); start.setDate(start.getDate()-def.daysAgo);
    const end=new Date(start); end.setDate(end.getDate()+1);
    return t>=start.getTime() && t<end.getTime();          // [start, end)
  }
  if(def.kind==='older'){
    const start=new Date(now); start.setHours(0,0,0,0); start.setDate(start.getDate()-MAX_DAY_AGO);
    return t < start.getTime();                            // before the earliest day button's day
  }
  if(t>now) return false;                                   // ignore future stamps
  const ageMin=(now-t)/60000;
  if(ageMin<def.fromMin) return false;                      // too recent for this band
  if(def.toMin!==null && ageMin>=def.toMin) return false;   // too old for this band
  if(def.sinceMidnight){
    const mid=new Date(now); mid.setHours(0,0,0,0);
    if(t<mid.getTime()) return false;                       // don't spill into yesterday
  }
  return true;
}
// The MORE RECENT of a card's two stamps (card last-edited vs Claude last-activity).
// Only this is tested against a window, so each card lands in exactly one — a card
// edited today but last active yesterday counts as today only. NaN if it has neither.
function latestStamp(s){
  let latest=editedMs(cardOf(s.id));
  const t=activityMs(s);
  if(!isNaN(t) && (isNaN(latest)||t>latest)) latest=t;
  return latest;
}
// Would this item pass `def`'s window? Off / no def → always. No timestamp → never.
function itemMatchesDef(s, def, now){
  if(!def || def.key===null) return true;
  const t=latestStamp(s);
  return isNaN(t) ? false : tsMatches(t, now, def);
}
// Does this item fall in ANY selected window? No filter → always true.
function inSelectedDay(s){
  if(!dayFilterKeys.size) return true;
  const now=Date.now();
  return activeDefs().some(def=>itemMatchesDef(s, def, now));
}
// How many cards a given button would filter in — respecting the tag filter and the
// search box, and counting hidden cards only while the Hidden panel is visible on its
// Hidden view (that's the only time they're actually on-screen), and the cards whose
// session has gone only while it shows the Gone view that draws them. This is the
// "(N)" beside each button.
// "All" (def.key===null) matches everything, so it counts the whole board as the other
// filters leave it — the grand total. That normally equals Today + the weekday buttons
// + Older, since those windows partition the timeline; it can read higher when a card
// has neither timestamp (so it lands in no window at all) or is stamped in the future.
// The recency bands are NOT part of that sum — they re-slice today's cards (and can
// reach into yesterday in the small hours), so adding them would double-count.
// One pass over the board for every button at once: the shared predicates are
// evaluated once per card and its timestamp read once, then each window it falls
// in is incremented. This runs on every render and every age tick, and doing it
// once per button (nineteen passes) was what made the search box lag.
// The same pass also counts the cards in ANY selected window, as the map's .selected
// (a property, so the entries stay one per button) — the numerator of "All (1/36)".
// That's a union, not a sum of the selected buttons' counts, since one card can sit
// in two selected windows at once (15m and Today).
// The Live buttons' "(N)" comes out of the same pass, as .live ({busy, idle, waiting, closed}):
// the same cards, but counted the other way round — through the day buttons and every
// other filter except Live's own, so each button says what clicking it would show.
function dayFilterCounts(defs){
  const q=(document.getElementById('search').value||'').toLowerCase();
  const now=Date.now();
  const counts=new Map(defs.map(d=>[d.key,0]));
  const selected=defs.filter(d=>d.key!==null && dayFilterKeys.has(d.key));
  counts.selected=0;
  counts.live={busy:0, idle:0, waiting:0, closed:0};
  allItems().concat(goneCardsShown()).forEach(s=>{
    const c=cardOf(s.id);
    if(c.deleted) return;
    if(c.hidden && !s.orphan && !hiddenCardsShown()) return;   // goneCardsShown() is already the panel's own population
    if(!passesTagFilter(c)) return;
    if(!inRecentOpen(s)) return;
    if(!inTypeFilter(s)) return;
    if(!inCodeFilter(s)) return;
    if(!inChecklistFilter(s)) return;
    if(!inParkedFilter(s)) return;
    if(!inProjectFilter(s)) return;
    if(!match(s,q)) return;
    const t=latestStamp(s);
    const inDays=!selected.length || (!isNaN(t) && selected.some(def=>tsMatches(t, now, def)));
    const st=liveFilterKey(s);
    if(st && inDays) counts.live[st]++;
    if(!inLiveFilter(s)) return;
    defs.forEach(def=>{ if(def.key===null || (!isNaN(t) && tsMatches(t, now, def))) counts.set(def.key, counts.get(def.key)+1); });
    if(selected.length && inDays) counts.selected++;
  });
  return counts;
}
// Click a filter button. "All" (key null) always clears everything. Otherwise:
//   plain        — select only this one, and make it the shift-range anchor
//   ctrl/cmd     — toggle this one in or out of the selection, leaving the rest alone
//   shift        — select the run of buttons between the anchor and this one (inclusive),
//                  replacing the selection; with no anchor yet it acts like a plain click
function setDayFilter(key, ev){
  if(key===null){ dayFilterKeys.clear(); dayFilterAnchor=null; }
  else if(ev && (ev.ctrlKey || ev.metaKey)){
    if(dayFilterKeys.has(key)) dayFilterKeys.delete(key); else dayFilterKeys.add(key);
    dayFilterAnchor=key;
  }
  else if(ev && ev.shiftKey && dayFilterAnchor!==null){
    const keys=dayFilterDefs().filter(d=>d.key!==null).map(d=>d.key);
    const a=keys.indexOf(dayFilterAnchor), b=keys.indexOf(key);
    if(a<0 || b<0){ dayFilterKeys=new Set([key]); dayFilterAnchor=key; }
    else dayFilterKeys=new Set(keys.slice(Math.min(a,b), Math.max(a,b)+1));   // anchor stays put
  }
  else { dayFilterKeys=new Set([key]); dayFilterAnchor=key; }
  renderDayFilter(); render(); renderHidden();
}
let prevFilterCounts={};   // key -> last shown count, so a change can flash the button
function renderDayFilter(animate=true){
  const el=document.getElementById('dayfilter'); if(!el) return;
  el.innerHTML='';
  const defs=dayFilterDefs();
  const counts=dayFilterCounts(defs);
  defs.forEach(def=>{
    const b=document.createElement('button');
    const on = def.key===null ? dayFilterKeys.size===0 : dayFilterKeys.has(def.key);
    b.className='segbtn'+(on?' active':'');
    const n = counts.get(def.key);       // "All" counts the whole board — the grand total
    // While a window is selected, "All" reads (shown/total): the cards the selection
    // lets through over that same grand total. The flash below still follows the total.
    b.textContent = def.key===null && dayFilterKeys.size
      ? `${def.label} (${counts.selected}/${n})`
      : `${def.label} (${n})`;
    b.title=(def.title||'')+(def.key===null?'':' — ctrl+click to add/remove, shift+click for a range');
    b.onclick=e=>setDayFilter(def.key, e);
    const prev=prevFilterCounts[def.key];
    // Flash green when a card lands in this filter, red when one leaves. Skipped
    // (animate=false) for view-only changes — typing in search or toggling a tag /
    // the Hidden panel shift many counts at once and shouldn't strobe.
    if(animate && prev!==undefined && n!==prev) b.classList.add(n>prev ? 'flash-up' : 'flash-down');
    prevFilterCounts[def.key]=n;
    el.appendChild(b);
  });
  paintLiveCounts(counts.live);
  updateClearFiltersUI();   // every filter change redraws this bar, so it's the one hook that sees them all
  refreshTagCounts();       // ...and the tag chips' counts follow those same filters
}

// ---- clear / reapply all filters ----
// The six things that hide cards from the board: the tri-state tagged checkbox,
// the per-tag chips, the day/recency buttons, the recent-open window, the
// session/item type filter and the search box. Sort, zoom, theme, expand-all and
// the Hidden panel are views rather than filters, so the button leaves them alone.
// So is the chips' OR/AND switch, which hides nothing on its own: clearing keeps
// it, reapplying sets it back to what the remembered chips were read under.
//
// One button, two jobs. While anything is filtering it reads "Clear filters".
// Once the board is unfiltered it flips to "Reapply filters" and puts back the
// last combination that WAS active — however the board came to be clear, whether by
// this button or by the user unpicking the last chip by hand. A fresh session with no
// filter used yet has nothing to put back, so the button sits disabled.
function anyFilterActive(){
  return tagFilter.size>0
      || taggedFilter!==null
      || nonTagFilterActive();
}
let prevFilters=null;    // last combination seen active — runtime-only, like the filters it mirrors
function snapshotFilters(){
  return {
    tags:[...tagFilter],
    tagMode:tagFilterMode(),
    tagged:taggedFilter,
    code:codeFilter,
    checklist:checklistFilter,
    parked:parkedFilter,
    days:[...dayFilterKeys],
    anchor:dayFilterAnchor,
    recent:(store && store.recentOpenFilter)||0,
    type:typeFilterMode(),
    live:[...liveFilter],
    project:projectFilter,
    search:document.getElementById('search').value||''
  };
}
// Push a snapshot back onto the controls — or, with snap null, clear the lot.
function applyFilters(snap){
  const inp=document.getElementById('search');
  tagFilter.clear();
  dayFilterKeys.clear();
  if(snap){
    // A tag deleted or renamed while the board was unfiltered just doesn't come back.
    const known=(store && store.tags)||[];
    snap.tags.forEach(([t,on])=>{ if(known.includes(t)) tagFilter.set(t,on); });
    if(store && TAG_FILTER_MODES.includes(snap.tagMode)) store.tagFilterMode=snap.tagMode;
    snap.days.forEach(k=>dayFilterKeys.add(k));
    taggedFilter=snap.tagged;
    codeFilter=snap.code ?? null;
    checklistFilter=snap.checklist ?? null;
    parkedFilter=snap.parked ?? null;
    dayFilterAnchor=snap.anchor;
    // A size changed while the board was unfiltered is no longer a button to light.
    if(store) store.recentOpenFilter=recentSizes().includes(snap.recent) ? snap.recent : 0;
    if(store) store.typeFilter=TYPE_FILTERS.includes(snap.type) ? snap.type : 'all';
    liveFilter=new Set([].concat(snap.live||[]).filter(v=>LIVE_FILTERS.includes(v)));
    projectFilter=sessionRoots.includes(snap.project) ? snap.project : '';
    inp.value=snap.search;
  } else {
    taggedFilter=null;
    codeFilter=null;
    checklistFilter=null;
    parkedFilter=null;
    dayFilterAnchor=null;
    if(store) store.recentOpenFilter=0;
    if(store) store.typeFilter='all';
    liveFilter=new Set();
    projectFilter='';
    inp.value='';
  }
  document.getElementById('searchclear').hidden=!inp.value;
  save();                                    // only recentOpenFilter, typeFilter and tagFilterMode are persisted; the rest are runtime-only
  updateTaggedFilterUI(); updateCodeFilterUI(); updateChecklistFilterUI(); updateParkedFilterUI(); updateRecentFilterUI(); updateTypeFilterUI(); updateLiveFilterUI(); renderProjectFilter();
  renderTagbar(); render(); renderHidden(); renderDayFilter(false);
}
// The button itself: clear while filtering, otherwise put the last set back.
function clearAllFilters(){
  if(anyFilterActive()) applyFilters(null);
  else if(prevFilters) applyFilters(prevFilters);
}
// What the reapply tooltip promises to bring back.
function describeFilters(s){
  const bits=[];
  const inc=s.tags.filter(([,on])=>on).map(([t])=>t), exc=s.tags.filter(([,on])=>!on).map(([t])=>t);
  // Two or more ticked tags read "a, b and c" or "a, b or c" — however the switch combined them.
  if(inc.length)       bits.push('tags '+(inc.length>1 ? inc.slice(0,-1).join(', ')+(s.tagMode==='and' ? ' and ' : ' or ')+inc[inc.length-1] : inc[0]));
  if(exc.length)       bits.push('without '+exc.join(', '));
  if(s.tagged===true)  bits.push('tagged cards only');
  if(s.tagged===false) bits.push('untagged cards only');
  if(s.code===true)    bits.push('code changes only');
  if(s.code===false)   bits.push('no code changes only');
  if(s.checklist===true)  bits.push('finished checklists only');
  if(s.checklist===false) bits.push('unfinished checklists only');
  if(s.parked===true)  bits.push('parked cards only');
  if(s.parked===false) bits.push('no parked cards');
  if(s.days.length)    bits.push(s.days.length+' day filter'+(s.days.length>1?'s':''));
  if(s.recent)         bits.push('last '+s.recent+' resumed');
  if(s.type==='items')    bits.push('items only');
  if(s.type==='sessions') bits.push('Claude sessions only');
  // Several lit Live buttons read "needs you or closed sessions only".
  const live=LIVE_FILTERS.filter(v=>[].concat(s.live||[]).includes(v))
    .map(v=>({busy:'Claude working now', idle:'turn finished', waiting:'needs you', closed:'closed sessions'})[v]);
  if(live.length)      bits.push(live.join(' or ')+' only');
  if(s.project)        bits.push('project '+leafOf(s.project));
  if(s.search.trim())  bits.push('search “'+s.search.trim()+'”');
  return bits.join(' · ');
}
function updateClearFiltersUI(){
  const b=document.getElementById('clearfilters'); if(!b) return;
  const on=anyFilterActive();
  // Every filter change lands here, so the remembered set is always the newest active
  // one — no need to catch the moment the board goes clear.
  if(on) prevFilters=snapshotFilters();
  b.disabled = !on && !prevFilters;
  document.getElementById('clearfilterslbl').textContent = on ? 'Clear filters' : 'Reapply filters';
  // While filtering, prevFilters is the snapshot just taken above, so the clear tooltip
  // lists the same things the reapply one would bring back.
  b.title = on          ? 'Clear every active filter at once — tag chips, the tagged-cards checkbox, the day filter, the recent-open window, the session/item type filter and the search box'
                          +'\n\nCurrent filters: '+describeFilters(prevFilters)
          : prevFilters ? 'Put the last set of filters back: '+describeFilters(prevFilters)
          :               'Nothing to reapply — no filter has been used yet this session';
}
