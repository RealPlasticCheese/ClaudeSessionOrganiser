// Claude Session Organiser — the board script, part 3 of 14: store helpers, the card menu, forks and the card's git trees.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- store helpers ----
function normaliseStore(){
  store.buckets ||= [];
  store.tags ||= [];
  store.cards ||= {};
  store.zoom ||= 1;
  store.sortMode ||= 'claude';
  store.sortDir ||= 'desc';
  store.theme ||= 'system';
  // Resume-in-VS-Code history: an MRU list of session ids (most-recent first,
  // capped at VSCODE_MRU_MAX) that drives the <1/>, <2/>… sequence badges on the
  // </> button. Migrate the old single-id `lastVsCodeId` into it so the current
  // session still shows <1/> on first load after upgrade.
  store.vsCodeMru ||= [];
  if(!store.vsCodeMru.length && store.lastVsCodeId) store.vsCodeMru=[store.lastVsCodeId];
  // Everything in the history has been resumed from the board, so its card says
  // so (see recordVsCodeOpen) — which carries a store from before the flag over,
  // ahead of any of it falling off the end below or in a later resume.
  store.vsCodeMru.forEach(id=>{ ensureCard(id).vsCodeOpened=true; });
  if(store.vsCodeMru.length>VSCODE_MRU_MAX) store.vsCodeMru.length=VSCODE_MRU_MAX;
  // Recent-open filter: the two sizes its buttons offer (the user's to choose, see
  // setRecentSizes) — a hand-edited pair in the wrong order is put right, anything
  // else falls back to the defaults. The filter itself is 0 = off, else one of
  // those sizes: show only the last N sessions resumed in VS Code.
  const rs=Array.isArray(store.recentOpenSizes) ? [...store.recentOpenSizes].sort((a,b)=>a-b) : null;
  store.recentOpenSizes = validRecentSizes(rs) ? rs : [...RECENT_SIZES_DEFAULT];
  if(!store.recentOpenSizes.includes(store.recentOpenFilter)) store.recentOpenFilter=0;
  // Type filter: which kind of card the board shows — 'all', 'items' (non-Claude
  // items only) or 'sessions' (Claude sessions only). Anything else → 'all'.
  if(!TYPE_FILTERS.includes(store.typeFilter)) store.typeFilter='all';
  // Tag-chip switch: how the ticked chips combine — 'or' (a card carrying any of
  // them shows) or 'and' (only a card carrying all of them). Anything else → 'or'.
  if(!TAG_FILTER_MODES.includes(store.tagFilterMode)) store.tagFilterMode='or';
  // The tag bar's chips at 0 while a filter narrows the counts: 'hide' them or
  // 'grey' them out (refreshTagCounts). Set from the ☰ menu. Anything else → 'hide'.
  if(!ZERO_TAG_CHIPS.includes(store.zeroTagChips)) store.zeroTagChips='hide';
  // Report: how many exchanges each folding section shows. One by default, and
  // only ever one of the values the picker offers (see reportCount).
  if(!REPORT_COUNTS.includes(store.reportExchanges)) store.reportExchanges=1;
  // The maximised card's status-note divider: how many lines of the note show
  // before it scrolls, one setting for every card. Absent until it's first dragged,
  // and a value it could never have set is dropped (see statusNoteLines).
  if(!validStatusLines(store.statusNoteLines)) delete store.statusNoteLines;
  // Its Word wrap tick box, also one setting for every card. On unless it was
  // unticked, so a store from before the box existed wraps as it always did.
  store.maxCardWordWrap = store.maxCardWordWrap!==false;
  if(!store.buckets.some(b=>b.id==='b0')) store.buckets.unshift({id:'b0',name:'Backlog'});
  // Layout migration: every bucket carries a numeric `stack` (its horizontal
  // slot) so buckets can be stacked vertically. An old store has none — give each
  // its own column, preserving order. A bucket added after the feature shipped
  // (e.g. a freshly unshifted b0) just gets a new column at the far right.
  if(store.buckets.some(b=>typeof b.stack!=='number')){
    if(store.buckets.every(b=>typeof b.stack!=='number')){
      store.buckets.forEach((b,i)=>b.stack=i);
    } else {
      let mx=Math.max(...store.buckets.filter(b=>typeof b.stack==='number').map(b=>b.stack));
      store.buckets.forEach(b=>{ if(typeof b.stack!=='number') b.stack=++mx; });
    }
  }
  store.buckets.forEach(b=>{ if(typeof b.collapsed!=='boolean') b.collapsed=false; });
  // Cards too: organiser.json is hand-editable, and a card missing `tags` (or
  // pointing at a bucket that no longer exists) used to throw inside the render
  // and blank the whole board. Fill in what cardOf() would have given a new card.
  const bucketIds=new Set(store.buckets.map(b=>b.id));
  for(const id of Object.keys(store.cards)){
    const c=store.cards[id];
    if(!c || typeof c!=='object' || Array.isArray(c)){ delete store.cards[id]; continue; }
    if(!Array.isArray(c.tags)) c.tags=[];
    if(typeof c.bucket!=='string' || !bucketIds.has(c.bucket)) c.bucket='b0';
    if(typeof c.description!=='string') c.description='';
    if(typeof c.notes!=='string') c.notes='';
    c.hidden=!!c.hidden; c.deleted=!!c.deleted;
    if('nonClaude' in c) c.nonClaude=!!c.nonClaude;
    if('title' in c && typeof c.title!=='string') c.title=String(c.title ?? '');
    // A parked tag (see isParkedCard) is one the card still carries, listed once;
    // anything else is dropped, and an empty list goes with it.
    if('parkedTags' in c){
      const p=Array.isArray(c.parkedTags) ? c.parkedTags.filter((t,i,a)=>c.tags.includes(t) && a.indexOf(t)===i) : [];
      if(p.length) c.parkedTags=p; else delete c.parkedTags;
    }
  }
  // Cards that hold nothing a person put there, for sessions no longer on disk,
  // are the residue of the old cardOf() — nothing was ever stored in them, so
  // dropping them loses nothing and stops them riding along in every save.
  const onDisk=new Set(sessions.map(s=>s.id));
  for(const id of Object.keys(store.cards))
    if(!onDisk.has(id) && !hasUserContent(store.cards[id])) delete store.cards[id];
}

// ---- resume-in-VS-Code sequence tracking ----
// The </> button shows how recently each session was resumed: the current one is
// <1/>, the previous <2/>, and so on, back through the whole history. Reopening a
// session moves it back to the front and demotes the rest. The history keeps
// VSCODE_MRU_MAX — also the most either Recent size may be — so a Recent filter of
// any size finds the older sessions still there.
//
// The card keeps its own note that it has been resumed (`vsCodeOpened`), which
// outlasts the history: the Recent filter lets through cards that were never
// resumed, and one that has merely dropped off the end of the history mustn't
// pass for one of those. It isn't content (see hasUserContent), so it goes with
// the card when the session leaves the disk.
const VSCODE_MRU_MAX = 99;
function recordVsCodeOpen(id){
  const mru = store.vsCodeMru = (store.vsCodeMru||[]).filter(x=>x!==id);
  mru.unshift(id);
  if(mru.length>VSCODE_MRU_MAX) mru.length=VSCODE_MRU_MAX;
  store.lastVsCodeId = id; // kept in sync for any host-side/legacy readers
  ensureCard(id).vsCodeOpened = true;
}
// 1-based position in the MRU list (1 = most recent), or 0 when untracked. The
// Recent sizes don't limit it: they choose what the filter shows, not how far the
// badges count, so with 5 / 10 a card can still read <11/>.
function vsCodeSeq(id){
  const i = (store.vsCodeMru||[]).indexOf(id);
  return i<0 ? 0 : i+1;
}
// A session started while the board is open — New session, or straight from VS
// Code or the CLI — goes to the head of the history as though it had been resumed
// from here: it's the work in hand, and shouldn't sit on a plain </> until its
// card is clicked. "Started" goes by its first turn, which comes with the first
// prompt, not by the file turning up: that can be earlier (a bookkeeping record
// before anything is typed) or much later (a folder just added to the scan, a
// restored file). A fork stays out: it's a copy of other work, not new work, and
// its card says so (seedForkCard) before its file exists. Each session is taken
// once — the record marks its card resumed, and a marked card is passed over — so
// resuming something else demotes it like any other. Oldest first, so the newest
// of a batch ends up <1/>. Returns whether the history changed.
function recordNewSessions(list){
  if(!newSessionsSince) return false;        // no state push yet: nothing to measure against
  const fresh=list.filter(s=>{
    const c=cardOf(s.id);
    return stamp(s.firstActivityUtc)>=newSessionsSince && !c.vsCodeOpened && !c.forkParentId;
  }).sort((a,b)=>stamp(a.firstActivityUtc)-stamp(b.firstActivityUtc));
  fresh.forEach(s=>recordVsCodeOpen(s.id));
  return fresh.length>0;
}
// ---- parked tags ----
// Right-click a tag on a card and it turns the stale-badge colour: the tag is
// parked. A card carrying a parked tag sits out the race for the coloured <n/>
// badge below (and the column-title tint that follows it), so you can loop round
// the board resuming whatever is coloured without landing on the same waiting card
// every lap. Per card and per tag, as many as you like; right-click it again to
// unpark. The tag is the handle because it's usually the reason — "waiting on Amy".
// The same goes for the oldest "Claude last timestamp" tint, the other "left alone
// the longest" signal. The newest-stamp blue still counts a parked card.
function isParkedTag(c,t){ return !!(c && Array.isArray(c.parkedTags) && c.parkedTags.includes(t)); }
function isParkedCard(c){ return !!(c && Array.isArray(c.parkedTags) && c.parkedTags.some(t=>(c.tags||[]).includes(t))); }
function unparkTag(c,t){
  if(!isParkedTag(c,t)) return;
  c.parkedTags=c.parkedTags.filter(x=>x!==t);
  if(!c.parkedTags.length) delete c.parkedTags;
}
// The parked list follows a tag through a rename, or a merge into another tag.
function renameParkedTag(c,old,nv){ if(isParkedTag(c,old)) c.parkedTags=[...new Set(c.parkedTags.map(t=>t===old?nv:t))]; }
// The largest badge number among the cards actually on screen — i.e. the least
// recently resumed of the ones you can currently see. 0 when nothing on screen
// carries a badge. Recomputed at the top of renderNow and renderHidden, the two
// renders that draw badge-bearing cards.
let staleSeq = 0;
// The bucket whose column draws the card carrying staleSeq, so its title can take
// the same tint (see .col-title.stale) — the column to look in, picked out from
// across the board. Empty when no badge is showing, or when the card carrying it
// sits in the Hidden panel rather than a column.
let staleSeqBucket = '';
// The other end of the badge range: the badge that wears blue, and the bucket whose
// column draws it, so its title can take the blue <1/> stands out in (see
// .col-title.recent). Normally that's <1/> (the session resumed most recently),
// coloured only while it's drawn. With the parked filter showing only parked cards
// it's the smallest badge on screen instead, the most recently resumed of what's
// showing, since <1/> is rarely parked and the view would otherwise have no blue.
// Same "drawn" rule as staleSeqBucket, but parking doesn't stop a card holding it:
// parking only sits a card out of the oldest highlight. When one bucket holds both,
// the stale tint wins (see buildCol).
let recentSeq = 1;
let recentSeqBucket = '';
// The same "oldest / newest of what's showing" idea applied to the other clock on
// a card, "Claude last timestamp": the ids holding the oldest and the newest
// activity stamp among the cards drawn. Empty when nothing on screen carries one;
// when a single card is drawn it holds both, and oldest wins the tint.
let staleActId = '', freshActId = '';
// A card with a parked tag (see isParkedCard) never holds staleSeq or staleActId:
// the badge goes to the least recently resumed of the rest, and the oldest-stamp
// tint to the oldest stamp of the rest. It can still hold freshActId. The exception
// is the parked filter showing only parked cards (parkedFilter===true): every card
// on screen is parked then, so none sits out, and both colours go to the oldest and
// newest of what's showing as they would on a board with nothing parked.
//
// "On screen" is stricter than "passes the filters": a card also has to be drawn.
// So on top of the board's own filter set (tag / day / recent-open / type / code /
// search, exactly as renderNow applies them) this drops
//   • cards in a collapsed bucket — the column is a header bar, it draws no cards;
//   • hidden cards, unless the Hidden panel is open — the same rule the board
//     report follows (see reportItems).
// Collapse a bucket and the highlights move to the oldest/newest still visible;
// expand it again and they move back.
function computeStaleMarkers(){
  const q=(document.getElementById('search').value||'').toLowerCase();
  const collapsed=new Set(store.buckets.filter(b=>b.collapsed).map(b=>b.id));
  const parkedOnly = parkedFilter===true;
  let mx=0, mxBucket='', mn=0, mnBucket='', oldT=0, newT=0;
  staleActId=''; freshActId='';
  allItems().forEach(s=>{
    const c=cardOf(s.id);
    if(c.deleted) return;
    if(c.hidden){ if(!hiddenCardsShown()) return; }   // in the panel, and only while it's open on the Hidden view
    else if(collapsed.has(c.bucket)) return;       // its column isn't drawing cards
    if(!passesBoardFilters(s,c,q) && !keptIds.has(s.id)) return;   // a card an edit took out, or a new item, is still drawn
    // MRU positions are unique, so exactly one card holds the largest, and exactly
    // one the smallest.
    const sitsOut = !parkedOnly && isParkedCard(c);
    const rawSeq=vsCodeSeq(s.id);
    if(rawSeq>0 && (!mn || rawSeq<mn)){ mn=rawSeq; mnBucket=c.hidden ? '' : c.bucket; }
    const seq=sitsOut ? 0 : rawSeq;
    if(seq>mx){ mx=seq; mxBucket=c.hidden ? '' : c.bucket; }
    // Only cards that actually draw the line can win it: a non-Claude item shows
    // "NON-Claude item" in its place, and an unparseable stamp shows nothing.
    if(c.nonClaude || !s.latestActivityUtc) return;   // the card decides, exactly as cardEl does
    const t=new Date(s.latestActivityUtc).getTime();
    if(isNaN(t)) return;
    if(!freshActId || t>newT){ newT=t; freshActId=s.id; }
    // A parked card sits out the oldest-stamp tint exactly as it sits out the
    // badge: both say "left alone the longest", and parking says "not this one".
    if(sitsOut) return;
    if(!staleActId || t<oldT){ oldT=t; staleActId=s.id; }
  });
  staleSeq = mx;
  staleSeqBucket = mxBucket;
  // <1/> is the smallest badge whenever it's drawn, so outside the parked-only view
  // the blue stays on <1/> and simply goes when <1/> isn't on screen.
  recentSeq = parkedOnly ? mn : 1;
  recentSeqBucket = mn>0 && mn===recentSeq ? mnBucket : '';
}
// Which colour a card's </> badge is wearing: 'stale' when it's the oldest badge
// showing (yellow / red, see staleSeq), 'recent' when it's the blue one (<1/>, or
// the newest showing in the parked-only view, see recentSeq), '' otherwise.
// A card that is both — the only one showing — is 'stale', as the badge itself is
// (the .seqlabel.stale span beats the .active button). The card's title takes the
// same colour (see titleRowHtml), so this is the one place both read it from.
function seqMark(s, nonClaude){
  if(nonClaude || s.orphan) return '';   // neither draws a badge (an orphan's </> is greyed)
  const seq = vsCodeSeq(s.id);
  if(seq>0 && seq===staleSeq) return 'stale';
  return seq>0 && seq===recentSeq ? 'recent' : '';
}
// The badge and the title both say that Ctrl+click or a middle-click skips the card
// (resumeFromCard).
const SKIP_RESUME_TIP = 'Ctrl+click or middle-click to make it &lt;1/&gt; without opening it';
// "Card last edited: …", on the card and in the maximised view — "never" on a card
// not edited yet, so every card has one. Ctrl+click or a middle-click on it, or T
// with the card selected, makes the stamp now (touchCard, wired via data-touch).
const TOUCH_TIP = 'Ctrl+click or middle-click (or T with the card selected) to make it now, without changing anything else — so a card left alone for a while shows under 15m again';
function editedStampHtml(id, c){
  const when = c.lastEditedUtc ? esc(formatEdited(c.lastEditedUtc)) : 'never';
  return `<span data-touch="${esc(id)}" title="${TOUCH_TIP}">Card last edited: ${when}</span>`;
}
// The </> resume button. Tracked sessions show their sequence badge (<n/>) with
// #1 keeping the active highlight; untracked sessions show the plain code icon.
// The badge matching staleSeq is tinted (see .seqlabel.stale), and a blue badge
// other than <1/> (the parked-only view's newest, see recentSeq) goes blue in the
// same way, since it has no .active styling of its own to say so.
function vscodeBtnHtml(s, nonClaude){
  if(nonClaude) return '';
  if(s.orphan) return `<button class="iconbtn-card" disabled title="The session file is in no watched folder any more, so there is nothing to resume">${menuIc('vscode')}</button>`;
  const seq = vsCodeSeq(s.id);
  const mark = seqMark(s, nonClaude);
  const stale = mark==='stale', recent = mark==='recent' && seq!==1;
  const cls = 'iconbtn-card' + (seq===1 ? ' active' : '');
  const inner = seq
    ? `<span class="seqlabel${stale?' stale':recent?' recent':''}">&lt;${seq}/&gt;</span>`
    : `<svg class="ic" viewBox="0 0 24 24"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/><line x1="14" y1="4" x2="10" y2="20"/></svg>`;
  // In the parked-only view a parked card can take the colour, so it isn't flagged.
  const parked = seq>0 && parkedFilter!==true && isParkedCard(cardOf(s.id));
  const title = (seq
    ? `Resume this session in VS Code (#${seq} most recently opened${stale?' — the least recent of the cards showing':''}${recent?' — the most recent of the cards showing':''}${parked?' — parked, so it never takes the colour':''})`
    : 'Resume this session in VS Code') + `. ${SKIP_RESUME_TIP}`;
  return `<button data-vscode="${s.id}" title="${title}" class="${cls}">${inner}</button>`;
}
// One tag chip on a card — the board, the Hidden panel and the maximised view all
// draw them here. `withX` adds the × that takes the tag off the card. A parked
// chip drops its own colours for the stale-badge colour (see .chip.parked).
function cardChipHtml(c, t, withX){
  const x = withX ? `<span class="x" data-untag="${esc(t)}">×</span>` : '';
  if(isParkedTag(c,t))
    return `<span class="chip parked" data-park-tag="${esc(t)}" title="Parked — this card sits out the coloured &lt;n/&gt; badge while you work round the others. Right-click to unpark">${esc(t)}${x}</span>`;
  return `<span class="chip" data-park-tag="${esc(t)}" title="Right-click to park: this card sits out the coloured &lt;n/&gt; badge until you right-click again">${esc(t)}${x}</span>`;
}
// The "Claude last timestamp" row. The oldest stamp of the cards currently drawn
// is tinted like the oldest </> badge and the newest is picked out in white (see
// .card-activity.stale / .fresh) — the two ends of the range you're looking at.
// A card that is both takes the oldest tint: "left alone the longest" is the
// signal worth seeing. A parked card never takes the oldest tint (see
// computeStaleMarkers).
// A session no Claude Code process holds wears no icon in front of the row, and an
// empty slot takes no room to hover, so the row's own tooltip says it's closed.
const CLOSED_TIP='Not open in Claude Code';
function actRowParts(s){
  const stale = s.id===staleActId, fresh = !stale && s.id===freshActId;
  const note = stale ? ' — the oldest of the cards showing'
             : fresh ? ' — the most recent of the cards showing' : '';
  return { mark: stale ? 'stale' : fresh ? 'fresh' : '',
           title: 'Latest recorded activity in the session log — '+fullTimestamp(s.latestActivityUtc)+note
                  +(liveSessions.has(s.id) ? '' : '\n'+CLOSED_TIP),
           text: 'Claude last timestamp: '+formatActivity(s.latestActivityUtc) };
}
function actRowHtml(s){
  const p=actRowParts(s);
  return `<div class="card-activity${p.mark?' '+p.mark:''}" data-act-sid="${esc(s.id)}" title="${esc(p.title)}">${liveIconHtml(s.id)}<span class="act-text">${esc(p.text)}</span></div>`;
}
// The same rows set in place, with no render: a scan that only moved stamps (see
// applySessions) can still hand the newest stamp to another card. The cards drawn
// haven't changed then, so recomputing the markers leaves the </> badges as they are.
// Only the text span is rewritten, so the running-session icon in front of it stays.
function paintActRows(){
  computeStaleMarkers();
  document.querySelectorAll('.card-activity[data-act-sid]').forEach(el=>{
    const s=sessions.find(x=>x.id===el.dataset.actSid); if(!s) return;
    const p=actRowParts(s);
    el.classList.toggle('stale', p.mark==='stale');
    el.classList.toggle('fresh', p.mark==='fresh');
    el.title=p.title; actTextOf(el).textContent=p.text;
  });
}
// The text part of a "Claude last timestamp" row — the row itself for one drawn
// before the icon went in front of it.
function actTextOf(el){ return el.querySelector('.act-text') || el; }
// ---- running sessions ----
// In front of "Claude last timestamp", what the session is doing right now, as
// Claude Code itself says (the host reads its process files — see LiveSessions.cs):
// a spinner while Claude is working, a tick once its turn is done and the session
// sits open, a speech bubble with a "!" while Claude is stopped until you answer
// (a permission prompt, a question, a dialog: Claude Code's "waiting"), nothing
// when no Claude Code process holds it. The transcript can't tell these apart: its
// stamps stand still through a long tool call, and say nothing about whether the
// session is still open.
// A status the board doesn't know is put with 'waiting', not dropped: the session is
// open, and a card wrongly saying "needs you" costs less than one that vanishes from
// every Live button (which is how 'waiting' itself went unseen until it had a button).
const LIVE_STATES=['busy','idle','waiting'];
function liveStateOfEntry(l){
  if(!l) return '';
  return LIVE_STATES.includes(l.status) ? l.status : 'waiting';
}
function liveStateOf(id){ return liveStateOfEntry(liveSessions.get(id)); }
// One turn of the spinner. Every spinner is started this far into its turn by the
// clock, so all of them turn in step, and one drawn again by a render (a scan
// redraws the board every few seconds while a session works) carries on from where
// the old one was instead of jumping back to the top.
const LIVE_SPIN_MS=1000;
function liveIconSvg(state){
  if(state==='busy') return `<svg class="ic live-spin" viewBox="0 0 24 24" style="animation-delay:-${Date.now()%LIVE_SPIN_MS}ms"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`;
  if(state==='idle') return `<svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>`;
  if(state==='waiting') return `<svg class="ic" viewBox="0 0 24 24"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>`;
  return '';
}
// A waiting session's tooltip says what it waits on in Claude Code's own words
// ("permission prompt"), as they come: there's no list of them to translate from.
function liveIconTitle(id){
  const l=liveSessions.get(id), st=liveStateOf(id);
  const since = l && l.sinceUtc ? fmtIso(l.sinceUtc) : '';
  if(st==='busy') return 'Claude is working in this session right now'+(since?' — since '+since:'');
  if(st==='idle') return 'Open in Claude Code — Claude finished its turn'+(since?' at '+since:'');
  if(st==='waiting' && l.status!=='waiting')
    return `Needs you? Claude Code says this session is “${l.status}”, which this board doesn't know yet`+(since?' — since '+since:'');
  if(st==='waiting') return 'Needs you — Claude is waiting for you'+(l.waitingFor?' ('+l.waitingFor+')':'')+(since?' — since '+since:'');
  return '';
}
// The icon's slot, empty (and collapsed by CSS) when the session isn't running, so
// paintLiveIcons can fill it in place as sessions start and stop.
function liveIconHtml(id){
  const st=liveStateOf(id);
  return `<span class="live-ic" data-live-sid="${esc(id)}" data-live="${st}" title="${esc(liveIconTitle(id))}">${liveIconSvg(st)}</span>`;
}
// Every icon on screen — board, Hidden panel and the maximised card — brought up to
// date without a render, and the tooltip of the timestamp row it sits in, which says
// when the session is closed. One whose state hasn't changed keeps its element, so
// its spinner isn't restarted.
function paintLiveIcons(){
  document.querySelectorAll('.live-ic[data-live-sid]').forEach(el=>{
    const id=el.dataset.liveSid, st=liveStateOf(id);
    el.title=liveIconTitle(id);
    const row=el.parentElement, s=row && row.dataset && row.dataset.actSid ? sessions.find(x=>x.id===id) : null;
    if(s) row.title=actRowParts(s).title;
    if(el.dataset.live===st) return;
    el.dataset.live=st;
    el.innerHTML=liveIconSvg(st);
  });
}
// Maximise-this-card button. Blows the card up to fill the window — the only place
// the whole summary note is visible at once (a card caps both of its notes at
// 4 lines, wherever it is drawn — board or Hidden panel).
function maximiseBtnHtml(id){
  return `<button data-maximise="${id}" title="Maximise this card to the whole window — full room for the summary notes" class="iconbtn-card"><svg class="ic" viewBox="0 0 24 24"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg></button>`;
}
// Git-trees button — the branches the session committed on, listed on click (see
// openWorktreeMenu).
// The branch rows a tree contributes: the branches this session COMMITTED on
// there, plus the ones it CREATED there. A session that did neither in a tree
// contributes no rows for it — and a card that did neither anywhere gets no
// branch button at all. Working in a folder while a branch happened to be
// checked out still isn't a claim on the branch; making the branch is, and so is
// cutting the worktree to hold it. That's the act that says what the work IS,
// and it comes before there is anything to commit — a worktree opened on a fresh
// ticket can carry a whole sitting's work before its first commit exists.
// One rule, shared by the list, the button, its +N and the search haystack —
// they must all agree on what a row is.
function shownBranches(t){
  const committed=(t&&t.committedBranches)||[];
  const created=(t&&t.createdBranches)||[];
  return committed.concat(created.filter(b=>!committed.includes(b)));
}
// Which claim a row rests on. A branch both created and committed on reads as
// committed: it's the stronger statement, and it's the later one.
function claimOf(t,b){ return ((t&&t.committedBranches)||[]).includes(b) ? 'committed' : 'created'; }
// The card's newest branch row, as [tree, branch] — the same choice
// renderWtList's sort makes, without the claimant counts the full list needs:
// dated branches beat undated ones, later beats earlier, and a tie falls to the
// order the trees are listed in (worktrees first, busiest first). Only called for
// a card that has at least one row.
function newestBranch(trees){
  let best=null, bestAt=null;
  (trees||[]).forEach(t=>shownBranches(t).forEach(b=>{
    const w=branchWhen(t,b);
    const at=w ? Date.parse(w.iso) : NaN;
    if(isNaN(at)){ if(best===null) best=[t,b]; return; }   // undated: a last resort only
    if(bestAt===null || at>bestAt){ best=[t,b]; bestAt=at; }
  }));
  return best;
}
function worktreeBtnHtml(s){
  const trees=(s&&s.trees)||[];
  const rows=trees.reduce((n,x)=>n+shownBranches(x).length,0);
  if(!rows) return '';
  const more=rows-1;
  // The tooltip carries the answer, branch first, so the common case — one tree,
  // one branch — needs no click at all. It names the NEWEST branch, because that
  // is the row the list will lead with, and a tooltip that names a different
  // branch than the list opens on is worse than no tooltip.
  const [t,b0]=newestBranch(trees);
  const verb=claimOf(t,b0)==='committed' ? 'Committed on' : 'Created';
  const when=branchWhen(t,b0);
  const title=`${verb} ${b0||'a detached HEAD'} — ${t.isWorktree?'worktree':'repo'} ${t.name}`
    + (when ? ` · ${when.verb} ${branchStamp(when.iso)}` : '')
    + (more?`, and ${more} more`:'')
    + '. Click for the list.';
  return `<button data-worktree="${esc(s.id)}" title="${esc(title)}" class="iconbtn-card">${menuIc('worktree')}${more?`<span class="seqlabel">+${more}</span>`:''}</button>`;
}
// Hide-this-card button. Wears the same crossed-out eye as the toolbar's Hidden
// button, so the icon that tucks a card away matches the one that brings it back.
function hideBtnHtml(id){
  return `<button data-hide="${id}" title="Hide this item" class="iconbtn-card"><svg class="ic" viewBox="0 0 24 24"><path d="M3 12s3-7 9-7 9 7 9 7-3 7-9 7-9-7-9-7z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg></button>`;
}
// The pair that takes the hide button's place once a card IS hidden — on its card
// in the Hidden panel and in the maximised view. Together with the "Hidden:" stamp
// they are the whole of what a hidden card has that a board card doesn't.
// lucide archive-restore and lucide trash-2, sized like every other action icon.
function restoreBtnHtml(id){
  return `<button data-restore="${esc(id)}" title="Restore this card to the board" class="iconbtn-card"><svg class="ic" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h2"/><path d="M20 8v11a2 2 0 0 1-2 2h-2"/><path d="m9 15 3-3 3 3"/><path d="M12 12v9"/></svg></button>`;
}
function deleteBtnHtml(id){
  return `<button data-delete="${esc(id)}" title="Flag as deleted in the organiser (nothing is removed from disk)" class="iconbtn-card danger"><svg class="ic" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg></button>`;
}
// ---- an orphan's card (the Hidden panel's Gone views, see orphanItems) ----
// Where the Claude timestamp goes on a session card: the transcript has gone.
function goneRowHtml(){
  return `<div class="card-activity gone" title="The session file is in no watched folder any more — Claude Code prunes old transcripts, or its project folder isn't watched. The card keeps what you wrote on it">Session gone from disk</div>`;
}
// The buttons in the hide button's slot. There's no column to restore an orphan to,
// so Restore and the deleted flag give way to Keep as item (keepAsItem) and Remove
// (out of organiser.json — it asks first, and writes a snapshot); Hide stays while
// the card isn't hidden. Remove wears the trash can, which the flag would otherwise.
// On a card, Keep as item is the Restore button's icon (both put a card back on the
// board) — six buttons in words and icons don't fit a card's width; the maximised
// card has the room, so it says it (`labelled`).
function orphanStateBtns(id, c, labelled=false){
  const keepTip='Keep as item — put this card back on the board, in its column, as a non-Claude item; its tags, status and notes come with it';
  const keep = labelled
    ? `<button data-keep-item="${esc(id)}" title="${keepTip}">Keep as item</button>`
    : `<button data-keep-item="${esc(id)}" title="${keepTip}" aria-label="Keep as item" class="iconbtn-card"><svg class="ic" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h2"/><path d="M20 8v11a2 2 0 0 1-2 2h-2"/><path d="m9 15 3-3 3 3"/><path d="M12 12v9"/></svg></button>`;
  const remove=`<button data-remove-orphan="${esc(id)}" title="Remove this card from organiser.json — it asks first, writes a snapshot to the Backups folder, and Undo brings it back" class="iconbtn-card danger">${menuIc('trash')}</button>`;
  return keep + (c.hidden ? '' : hideBtnHtml(id)) + remove;
}
function wireOrphanBtns(scope){
  scope.querySelectorAll('[data-keep-item]').forEach(b=>b.addEventListener('click',ev=>{ ev.stopPropagation(); keepAsItem(b.getAttribute('data-keep-item')); }));
  scope.querySelectorAll('[data-remove-orphan]').forEach(b=>b.addEventListener('click',ev=>{ ev.stopPropagation(); purgeCards([b.getAttribute('data-remove-orphan')], 'orphaned card'); }));
}

// ---- the card's ⋯ menu ----
// The action row was filling up, so the three "where does this session live on
// disk" actions moved behind one button, with the single-session report above
// them. Every view that draws a card gets the same menu — board, Hidden panel and
// the maximised card — because "⋯ is where the disk actions are" is only useful if
// it's true everywhere.
//
// The menu is one floating element on the body rather than markup inside the card:
// a card sits in a column that scrolls and clips its own overflow, and a popup
// parented there would be cut off by it.
let cardMenuId=null;
// Which list the floating element is currently showing: the ⋯ menu, or the git
// trees behind the folder-git-2 button. They share the element and every closing
// rule that goes with it, so the only thing that has to be told apart is whether a
// second click on the same button is a toggle or a swap.
let cardMenuKind=null;
const MENU_IC={
  report:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="14" y2="17"/>',
  folder:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  scratch:'<path d="M15 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8z"/><polyline points="15 3 15 9 21 9"/><line x1="8" y1="13" x2="14" y2="13"/><line x1="8" y1="17" x2="12" y2="17"/>',
  copy:'<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  fork:'<circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9"/><path d="M12 12v3"/>',
  // fork-family marks: one node splitting into two below = forks were made from
  // this session (parent); a ↳ corner arrow = this session is a fork (child).
  forkparent:'<circle cx="12" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/><path d="M6 15v-2c0-.6.4-1 1-1h10c.6 0 1 .4 1 1v2"/><path d="M12 9v3"/>',
  forkchild:'<path d="M6 4v8a4 4 0 0 0 4 4h8"/><polyline points="14 12 18 16 14 20"/>',
  // lucide folder-git-2 — the card button for the branches a session committed on.
  worktree:'<path d="M18 19a5 5 0 0 1-5-5v8"/><path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5"/><circle cx="13" cy="12" r="2"/><circle cx="20" cy="19" r="2"/>',
  // lucide git-branch — the branch rows inside that button's list.
  branch:'<line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  // lucide arrow-left / copy / git-pull-request-arrow — the branch row's submenu:
  // its Back row, the two copy actions, and the Azure DevOps PR lookup.
  back:'<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
  copy:'<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  pr:'<circle cx="5" cy="6" r="3"/><path d="M5 9v12"/><circle cx="19" cy="18" r="3"/><path d="M15 9l-3-3 3-3"/><path d="M12 6h5a2 2 0 0 1 2 2v7"/>',
};
function menuIc(k){ return `<svg class="ic" viewBox="0 0 24 24">${MENU_IC[k]}</svg>`; }
// The two small buttons every title row carries, built in one place: the board
// card, the maximised view and the Find results all drew their own copies.
MENU_IC.pencil='<path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>';
// lucide terminal — the delete-script copy button in the branches report: what
// it hands over is a script to run, not a list to read.
// lucide trash-2 and folder-x — the branches report's two delete buttons: the
// branch, and the worktree it lived in.
MENU_IC.trash='<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/>';
MENU_IC.treex='<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><line x1="9.5" y1="10.5" x2="14.5" y2="15.5"/><line x1="14.5" y1="10.5" x2="9.5" y2="15.5"/>';
MENU_IC.script='<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>';
MENU_IC.download='<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>';
// lucide search — the “show me this one card” button that the branches report
// and the Find-in-files results both carry.
MENU_IC.search='<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>';
// The card's </> — resume in VS Code — where a row rather than a card offers it.
MENU_IC.vscode='<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/><line x1="14" y1="4" x2="10" y2="20"/>';
function iconBtn(attrs, iconKey, extraCls=''){ return `<button ${attrs} class="iconbtn-card${extraCls?' '+extraCls:''}">${menuIc(iconKey)}</button>`; }
function copyTitleBtn(title){ return iconBtn(`data-copy-title="${esc(title)}" title="Copy title to clipboard" aria-label="Copy title to clipboard"`, 'copy', 'copy-title-btn'); }
function editTitleBtn(id){ return iconBtn(`data-edit-title="${esc(id)}" title="Rename (F2)" aria-label="Rename"`, 'pencil', 'edit-title-btn'); }
// The magnifying glass that closes the view it sits in and filters the board down
// to one session. It searches by the short session id, not by the title: two
// sessions can carry the same title, and a title holding a pipe would be read as
// the search's OR separator and match half the board. The id is unique, stable
// under a rename, and it is the same id the ⋯ menu copies and a branch name
// carries — so what lands in the box is recognisable.
function sidSearchBtn(id){
  const sid=shortSessionId(id);
  return iconBtn(`data-sid-search="${esc(id)}" title="Close this view and put the session id (${esc(sid)}) in the Search sessions box" aria-label="Find this session on the board"`, 'search', 'copy-title-btn');
}
// A card's title row — the fork badges, the title (or its editor), and the rename
// and copy buttons. `editing` decides whether the editor is drawn here: the board
// copy of a maximised card leaves it to the overlay on top (see cardEl).
// The title wears its </> badge's colour (see seqMark): yellow / red on the oldest
// badge showing, blue on <1/>, so the card is picked out from its headline down.
function titleRowHtml(s, editing, nonClaude){
  const mark = seqMark(s, nonClaude);
  const note = mark==='stale' ? ' — the least recently opened of the cards showing'
             : mark==='recent' ? (recentSeq===1 ? ' — the most recently opened session' : ' — the most recently opened of the cards showing') : '';
  const titleEl = editing
    ? `<textarea class="title-edit" data-title-edit="${esc(s.id)}" rows="1" spellcheck="false" title="Enter to save · Escape to cancel">${esc(s.title)}</textarea>`
    : nonClaude
      ? `<span class="card-title" style="cursor:default" title="Non-Claude item (F2 to rename)">${esc(s.title)}</span>`
    : s.orphan
      ? `<span class="card-title" style="cursor:default" title="The last title the board saw for this session, whose file has gone from disk. Session ID ${esc(s.id)}">${esc(s.title)}</span>`
      : `<span class="card-title${mark?' '+mark:''}" data-vscode-title="${esc(s.id)}" title="Resume this session in VS Code (F2 to rename)${note}. ${SKIP_RESUME_TIP}. Session ID ${esc(s.id)}">${esc(s.title)}</span>`;
  return `<div class="card-top">${forkBadgesHtml(s.id)}${checklistBadgeHtml(s.id)}${titleEl}${editing ? '' : editTitleBtn(s.id)+copyTitleBtn(s.title)}</div>`;
}
// A session's short id: the first segment of its GUID (8 hex chars — plenty to
// be unique on one board). It's the id the fork-family search puts in the Search
// box and the id a git branch for the session carries, so everything that shows
// or copies a short id comes through here.
function shortSessionId(id){ return String(id==null?'':id).split('-')[0]; }
// That id with the session's name after it — "4f2a91c7 - Fix the tag dropdown".
// A card being renamed while the menu is open isn't a worry: the menu is rebuilt
// from scratch each time it opens, so the title copied is the one on the card.
// An untitled session falls back to its id alone rather than a dangling dash.
function sidAndTitle(id){
  const s=sessions.find(x=>x.id===id), c=store.cards[id];
  const title=((s&&s.title)||(c&&c.title)||'').trim();   // an orphan's is the one its card remembers
  return title ? `${shortSessionId(id)} - ${title}` : shortSessionId(id);
}
// `withReport` is off for the maximised card, which carries Report as a labelled
// button of its own — the same command twice in one view is just noise.
// A non-Claude item's menu holds nothing but Report (it has no .jsonl, scratchpad
// or session to fork), so without Report there's no menu, and no button for it.
function cardMenuBtnHtml(id, withReport=true){
  if(!withReport && isNonClaude(id)) return '';
  const what = withReport ? 'report on this session, reveal' : 'reveal';
  return `<button data-cardmenu="${esc(id)}" data-cardmenu-report="${withReport?1:0}" title="More — ${what} the .jsonl, open the scratchpad folder, copy the path, fork the session" class="iconbtn-card"><svg class="ic" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button>`;
}
function closeCardMenu(){
  // Both halves of the open state, because a menu that failed to place itself is
  // torn down mid-open — kind set, id not yet. (Still a cheap no-op for the scroll
  // handler, which calls this on every scroll event with nothing open.)
  if(cardMenuId===null && cardMenuKind===null) return;
  cardMenuId=null;
  cardMenuKind=null;
  wtCtx=null;                    // its anchor is only good while the menu is up
  const m=document.getElementById('cardMenu');
  if(m){ m.style.display='none'; m.innerHTML=''; m.classList.remove('wt','cl'); }
  // Boxes ticked in the checklist popup leave the rest of their card to be redrawn
  // now it's gone (see openChecklistMenu). Not straight away: this also runs at the
  // start of every board render, and from each popup about to open in this one's place.
  if(checklistStale) setTimeout(redrawAfterChecklist, 0);
}
function openCardMenu(id, anchor, withReport){
  const m=document.getElementById('cardMenu');
  if(!m) return;
  if(cardMenuId===id && cardMenuKind==='menu'){ closeCardMenu(); return; }   // clicking the same ⋯ again closes it
  closeCardMenu();
  cardMenuKind='menu';
  const nonClaude=isNonClaude(id);
  // An orphan (see orphanItems) has lost its transcript, so the report, the disk
  // actions and forking go too — what's left is copying the id it went by.
  const orphan=isOrphan(id);
  const copyIdItems=()=>
    `<button class="cardmenu-item" data-copy-text="${esc(shortSessionId(id))}" title="Copy the short session id (${esc(shortSessionId(id))}) — the first GUID segment, the same id a git branch for this card carries">${menuIc('copy')}Copy ID (${esc(shortSessionId(id))})</button>`
    + `<button class="cardmenu-item" data-copy-text="${esc(sidAndTitle(id))}" title="Copy the short session id and the session's title — ${esc(sidAndTitle(id))}">${menuIc('copy')}Copy ID and Title</button>`;
  let h='';
  if(withReport && !orphan) h+=`<button class="cardmenu-item" data-report-one="${esc(id)}">${menuIc('report')}Report on this session</button>`;
  if(orphan) h+=copyIdItems();
  // A non-Claude item has no .jsonl and no scratchpad, so the disk actions are
  // simply not there for it — same as on the card itself.
  else if(!nonClaude){
    if(withReport) h+='<div class="cardmenu-sep"></div>';
    h+=`<button class="cardmenu-item" data-open="${esc(id)}">${menuIc('folder')}Reveal .jsonl in Explorer</button>`;
    h+=`<button class="cardmenu-item" data-scratchpad="${esc(id)}">${menuIc('scratch')}Open the scratchpad folder</button>`;
    h+=`<button class="cardmenu-item" data-copy-path="${esc(id)}">${menuIc('copy')}Copy the .jsonl path</button>`;
    // The session's short id — the first GUID segment, which is also what a
    // branch row hands you, so the two copies agree.
    h+=`<button class="cardmenu-item" data-copy-text="${esc(shortSessionId(id))}" title="Copy the short session id (${esc(shortSessionId(id))}) — the first GUID segment, the same id a git branch for this card carries">${menuIc('copy')}Copy ID (${esc(shortSessionId(id))})</button>`;
    // ...and the same id with the session's name after it, for a note or a commit
    // message that has to say which session it means to a reader.
    h+=`<button class="cardmenu-item" data-copy-text="${esc(sidAndTitle(id))}" title="Copy the short session id and the session's title — ${esc(sidAndTitle(id))}">${menuIc('copy')}Copy ID and Title</button>`;
    // ...and that again with where the transcript lives — "4f2a91c7 - Title (C:\…\<id>.jsonl)".
    // Only the host knows the path, so it gets the "id - title" half and adds the
    // path itself, in quotes when the path needs them.
    h+=`<button class="cardmenu-item" data-copy-path="${esc(id)}" data-copy-prefix="${esc(sidAndTitle(id))}" title="Copy the short session id, the session's title and the full .jsonl path — ${esc(sidAndTitle(id))} (path)">${menuIc('copy')}Copy ID, Title and .jsonl path</button>`;
    h+='<div class="cardmenu-sep"></div>';
    h+=`<button class="cardmenu-item" data-fork="${esc(id)}" title="Clone this session into a new one (claude --fork-session, in a terminal window) so it can head down a different path — this session keeps its own history">${menuIc('fork')}Fork this session (Claude CLI method)</button>`;
    h+=`<button class="cardmenu-item" data-fork-copy="${esc(id)}" title="Clone this session by copying its files on disk — the fork&#39;s card appears immediately and nothing else opens. Resume the fork from its card whenever you&#39;re ready">${menuIc('fork')}Fork this session (copy method)</button>`;
    // Only offered when the session actually has findable relatives — a lone
    // session has no family to show.
    const fam=visibleForkFamily(id);
    if(fam.length>1){
      h+=`<button class="cardmenu-item" data-fork-family="${esc(id)}" title="Fill the Search sessions box with this family&#39;s short session ids (${fam.length} sessions, | = OR) so the board shows the whole fork family — this session, its parents and its forks">${menuIc('forkparent')}Find all parent/children</button>`;
    }
  }
  // An empty menu would still draw its padded frame, a sliver under the button.
  if(!h){ closeCardMenu(); return; }
  m.innerHTML=h;
  cardMenuId=id;
  if(!positionCardMenu(anchor)) return;   // nothing live to hang it from — closeCardMenu already tidied up
  // The disk actions are the card's own actions, so they wire exactly as they do
  // in a card — including the copy button's confirmation flash.
  wireSharedCardControls(m);
  m.querySelectorAll('[data-open],[data-scratchpad],[data-copy-path],[data-copy-text]').forEach(b=>b.addEventListener('click',()=>{
    // Let the copy flash be seen before the menu goes; the others are instant.
    if(b.hasAttribute('data-copy-path')||b.hasAttribute('data-copy-text')) setTimeout(closeCardMenu, 650);
    else closeCardMenu();
  }));
  m.querySelectorAll('[data-report-one]').forEach(b=>b.addEventListener('click',ev=>{
    ev.stopPropagation();
    const rid=b.getAttribute('data-report-one');
    closeCardMenu();
    openReport(rid);
  }));
  m.querySelectorAll('[data-fork]').forEach(b=>b.addEventListener('click',ev=>{
    ev.stopPropagation();
    const fid=b.getAttribute('data-fork');
    closeCardMenu();
    forkSession(fid);
  }));
  m.querySelectorAll('[data-fork-copy]').forEach(b=>b.addEventListener('click',ev=>{
    ev.stopPropagation();
    const fid=b.getAttribute('data-fork-copy');
    closeCardMenu();
    forkSessionCopy(fid);
  }));
}

// ---- fork a session ----
// Clone a session so the copy can head down a different path while the original
// keeps its own history. Two methods, one seeding step in common: we pick the
// fork's session id up front and write its card into the store immediately —
// the original's column, tags, description and notes, with a stamped
// "Forked from" line on top of the notes. The card shows up on the board once
// the fork's .jsonl is on disk (cards are drawn from the disk scan), and the
// pre-existing card entry also keeps a pending item conversion from adopting
// the fork (see adoptPendingSessions, which skips ids that already have a card).
//
// Method 1 — "Fork this session (Claude CLI method)": --fork-session, run in a
// terminal window the host opens. The CLI writes the forked .jsonl only once a
// first message is sent, so the menu item first opens a modal dialog asking for
// the fork's first prompt (multi-line — Enter makes a new line, Ctrl+Enter
// forks): with a prompt the card appears seconds after the terminal opens;
// without one it waits for the first thing typed into the terminal. Escape /
// backdrop-click cancels the fork outright — no seed, no terminal.
//
// Method 2 — "Fork this session (copy method)": the host copies the session's
// files itself (transcript with its internal ids rewritten, sidecar folder,
// scratchpad) — no dialog, no terminal, and the card appears immediately.
// Resume the fork from its card whenever.
function seedForkCard(s, newId){
  const src=store.cards[s.id]||{};
  const note=`${nowStamp()} Forked from '${(s.title||'').trim()||s.id}'`;
  store.cards[newId]={
    bucket:src.bucket||'b0',
    tags:(src.tags||[]).slice(),
    description:src.description||'',
    notes:src.notes ? `${note}\n${src.notes}` : note,
    hidden:false, deleted:false,
    forkParentId:s.id,
    lastEditedUtc:new Date().toISOString(),
  };
}

// ---- the fork family (parents and children) ----
// seedForkCard stamps forkParentId on every fork's card, so the family tree is
// derivable from that one upward link: a session's children are the cards that
// point at it, and the whole family is "climb to the root ancestor, then take
// every descendant". Forks made before the link existed aren't in the graph —
// only their "Forked from '…'" note remembers them.
function sessionOnDisk(id){ return sessions.some(x=>x.id===id); }
function forkChildrenOf(id){
  return Object.keys(store.cards).filter(k=>{
    const c=store.cards[k];
    return c && !c.deleted && c.forkParentId===id;
  });
}
function forkFamilyOf(id){
  // Climb to the root ancestor. `seen` guards against a cycle hand-edited into
  // the store — without it a bad organiser.json would hang the UI here.
  let root=id;
  const seen=new Set([root]);
  for(;;){
    const c=store.cards[root];
    const p=c && c.forkParentId;
    if(!p || seen.has(p)) break;
    seen.add(p);
    root=p;
  }
  const fam=[], stack=[root], got=new Set();
  while(stack.length){
    const cur=stack.pop();
    if(got.has(cur)) continue;
    got.add(cur);
    fam.push(cur);
    forkChildrenOf(cur).forEach(k=>stack.push(k));
  }
  return fam;
}
// The family members a search could actually surface: on disk and not flagged
// deleted. A CLI-method fork whose first message hasn't been sent yet has a
// seeded card but no .jsonl, so it drops out here until it lands.
function visibleForkFamily(id){
  return forkFamilyOf(id).filter(x=>{
    const c=store.cards[x];
    return sessionOnDisk(x) && !(c && c.deleted);
  });
}
// "Find all parent/children": fill the Search box with the family's short ids
// (the first GUID segment — 8 hex chars is plenty to be unique on one board)
// joined by the search's OR separator: 123e4567|456a1234|731b7789. Going
// through the ordinary search box means the result is visible, editable and
// clearable like any other search — no separate filter state to forget about.
function runForkFamilySearch(id){
  const fam=visibleForkFamily(id);
  if(!fam.length) return;
  const inp=document.getElementById('search');
  inp.value=fam.map(shortSessionId).join('|');
  onSearchInput();
}
// Title-row badges for the family. A session forked once and then forked again
// wears both. Clicking either badge runs the same family search as the ⋯ menu's
// "Find all parent/children" (wired via data-fork-family in
// wireSharedCardControls, which every card-drawing view calls).
function forkBadgesHtml(id){
  if(isNonClaude(id)) return '';
  const c=store.cards[id];
  let h='';
  if(c && c.forkParentId){
    const p=sessions.find(x=>x.id===c.forkParentId);
    const from=p ? `'${(p.title||'').trim()||c.forkParentId}'` : `${c.forkParentId} — no longer on the board`;
    h+=`<button class="fork-badge" data-fork-family="${esc(id)}" title="Fork (child) — forked from ${esc(from)}. Click to show the whole fork family on the board."><svg class="ic" viewBox="0 0 24 24">${MENU_IC.forkchild}</svg></button>`;
  }
  // Count only forks whose .jsonl actually landed — a CLI-method fork abandoned
  // before its first message has a seeded card but no session, and shouldn't
  // dress its parent up as one.
  const kids=forkChildrenOf(id).filter(sessionOnDisk);
  if(kids.length){
    h+=`<button class="fork-badge" data-fork-family="${esc(id)}" title="Fork parent — ${kids.length} fork${kids.length===1?'':'s'} made from this session. Click to show the whole fork family on the board."><svg class="ic" viewBox="0 0 24 24">${MENU_IC.forkparent}</svg></button>`;
  }
  return h;
}
let forkDlgId=null;
function forkSession(id){
  const s=sessions.find(x=>x.id===id);
  if(!s || isNonClaude(id)) return;
  forkDlgId=id;
  forkOpener=document.activeElement;
  document.getElementById('forkFromTitle').textContent=
    `Forking '${(s.title||'').trim()||id}'.`;
  const ta=document.getElementById('forkPrompt');
  ta.value='';
  document.getElementById('forkModal').style.display='flex';
  setTimeout(()=>ta.focus(),0);
}
function closeForkDialog(){
  forkDlgId=null;
  document.getElementById('forkModal').style.display='none';
  if(forkOpener && forkOpener.focus){ try{ forkOpener.focus(); }catch(_){} } forkOpener=null;
}
function confirmFork(){
  const id=forkDlgId;
  const s=sessions.find(x=>x.id===id);
  closeForkDialog();
  if(!s) return;
  // Newlines are kept — the host launches claude.exe directly with proper
  // argument escaping, so a multi-line prompt arrives intact. (Only the
  // cmd-shim fallback path flattens it, host-side.)
  const prompt=document.getElementById('forkPrompt').value.replace(/\r\n?/g,'\n').trim();
  const newId=crypto.randomUUID();
  seedForkCard(s, newId);
  send(MSG.forkSession,{id, newId, prompt});
  save();
}
function forkSessionCopy(id){
  const s=sessions.find(x=>x.id===id);
  if(!s || isNonClaude(id)) return;
  const newId=crypto.randomUUID();
  seedForkCard(s, newId);
  send(MSG.forkSessionCopy,{id, newId});
  save();
}
// ---- the card's git-trees list ----
// What the session committed to: one row per branch it committed on, per tree it
// committed on it in, worktree rows first. Trees it merely read across draw
// nothing here.
//
// Same floating element and same row format as the ⋯ menu, because it's the same
// problem — a list anchored to a button inside a column that clips its overflow —
// and it inherits every closing rule that comes with it.
function openWorktreeMenu(id, anchor){
  const m=document.getElementById('cardMenu');
  if(!m) return;
  if(cardMenuId===id && cardMenuKind==='wt'){ closeCardMenu(); return; }   // same button again closes it
  closeCardMenu();
  const s=sessions.find(x=>x.id===id);
  const trees=(s&&s.trees)||[];
  if(!trees.length) return;
  cardMenuKind='wt';
  // Before the list is built, not after: .wt is what caps the menu's width and
  // height (and so what makes the long branch names ellipsise). Added afterwards,
  // the first view of the list was measured at its unclamped size and fitted to
  // the window edges against numbers it never had.
  m.classList.add('wt');

  wtCtx={anchor, trees, rows:[]};
  if(!renderWtList()){ closeCardMenu(); return; }   // committed nothing anywhere, or nothing left to anchor to — no list
  cardMenuId=id;
}
// Context of the open branch list — the anchor it hangs from and one entry per
// row — so the per-row submenu and its Back row can rebuild either view in place.
let wtCtx=null;
// The list view: one row per committed branch. Clicking the row filters the board
// to that branch's committers; the ⋯ at its right opens the row's own submenu
// (reveal / copy path / copy branch / find its PR).
// The leaf of a path — the folder's own name, without its parents.
function leafOf(p){
  const s=String(p||'').replace(/[\\/]+$/,'');
  const i=Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  return i<0 ? s : s.slice(i+1);
}
// The clone a tree belongs to, named. A linked worktree's own folder name isn't
// the repository's, so the row's right-hand cell names the clone and the worktree
// gets its own line under the branch. When the clone was never resolved — a
// pruned worktree remembered by nothing but its path — the tree's own name is all
// there is to show.
function repoNameOf(t){ return leafOf(t.repoRoot) || t.name; }
// The line under a branch name: which tree the commits landed in. A worktree is
// named; anything else says outright that it isn't one, so a missing worktree
// name never has to be read as missing information. Takes either a tree or a
// built row — both carry name and isWorktree — so the list and the submenu
// heading can't drift apart.
function treeSubline(t, extra, when){
  const stamp = when ? ` <span class="wt-when">· ${esc(when.verb)} ${esc(branchStamp(when.iso))}</span>` : '';
  const tail = stamp + (extra ? ` <span class="wt-claim">· ${esc(extra)}</span>` : '');
  return t.isWorktree
    ? `<span class="wt-sub">worktree: ${esc(t.name)}${tail}</span>`
    : `<span class="wt-sub plain">not a worktree — the main clone${tail}</span>`;
}
// When a branch row happened, for the row's subline and for the list's order: the
// branch's own creation date when git recorded one, otherwise the session's last
// commit on it here. Two different facts, so the row names which one it is rather
// than printing a bare date and letting it be read as a birthday. Null when the
// branch has neither — a branch fetched from the remote that this session only
// created (no commit of its own) and whose reflog left with its worktree.
// A branch row's date, local. Dd DD/MM HH:MM while it's this year and Dd
// DD/MM/YYYY once it isn't — the same call formatCreated makes for a session's
// first turn, and for the same reason: a bare DD/MM reads as recent, which is
// exactly wrong for the branch a stale card has been sitting on since November.
function branchStamp(iso){
  const d=new Date(iso);
  if(isNaN(d.getTime())) return '';
  return d.getFullYear()===new Date().getFullYear() ? formatEdited(iso) : formatCreated(iso);
}
function branchWhen(t,b){
  const cut=((t&&t.branchCreated)||{})[b];
  if(cut) return {iso:cut, verb:'cut'};
  const last=((t&&t.commitDates)||{})[b];
  if(last) return {iso:last, verb:'last commit'};
  return null;
}
function renderWtList(){
  const m=document.getElementById('cardMenu');
  if(!m || !wtCtx) return false;
  const rows=[];
  wtCtx.trees.forEach(t=>{
    // One row per branch the session COMMITTED on in this tree — nothing else.
    // The branch is what a card is *for*, so it leads the row; the clone it was
    // changed in sits on the right, and the tree inside that clone — the worktree
    // by name, or "not a worktree" — sits under the branch. Trees the session
    // only read or ran things in contribute no rows: working in a folder while
    // a branch happened to be
    // checked out isn't a claim on the branch — the commit is.
    shownBranches(t).forEach(b=>{
      // A branch this session made but hasn't committed on yet says so, so the
      // row is never read as "this session changed the branch". It's the normal
      // state of a worktree cut this morning and still uncommitted.
      const created = claimOf(t,b)==='created';
      // The bracketed count is how many sessions claim this branch here — the
      // population the click filters to, so the number and the click agree.
      const claimants = claimantsOf(t.path, b).length;
      const when = branchWhen(t,b);
      const at = when ? Date.parse(when.iso) : NaN;
      const title=[
        t.path,
        t.isWorktree ? 'Linked worktree' : 'Clone',
        t.repoRoot && t.repoRoot!==t.path ? `of ${t.repoRoot}` : null,
        t.live ? null : 'no longer on disk',
        created ? 'This session created it; nothing committed on it yet' : null,
        when ? (when.verb==='cut' ? `Branch created ${fullTimestamp(when.iso)}`
                                  : `This session's last commit here ${fullTimestamp(when.iso)}`)
             : 'No creation date recorded for this branch',
        `${t.records} turn${t.records===1?'':'s'} of this session recorded in this folder`,
        claimants>1 ? `Click to show all ${claimants} sessions that worked this branch here`
                    : 'The only session that worked this branch here',
      ].filter(Boolean).join(' · ');
      rows.push({path:t.path, name:t.name, repo:repoNameOf(t), isWorktree:!!t.isWorktree,
                 repoRoot:t.repoRoot||'', live:t.live, branch:b, created, when,
                 at:isNaN(at)?null:at, claimants, title,
                 sha:(t.commitShas||{})[b]||''});
    });
  });
  if(!rows.length) return false;
  // Newest branch first, across every tree the card names: which repository a
  // branch lives in is a detail of the row, but *when it was opened* is the order
  // the work actually happened in, and that is what a card with six branches on
  // it needs to be read by. An undated row — no reflog left to say — sinks to the
  // bottom rather than claiming to be either new or old. Ties keep the order the
  // trees were listed in (worktrees first, busiest first), which stable sort gives
  // us for free.
  rows.sort((x,y)=>{
    if(x.at===y.at) return 0;
    if(x.at===null) return 1;
    if(y.at===null) return -1;
    return y.at - x.at;
  });

  let h='';
  rows.forEach((r,i)=>{
    // A div, not a button: the row holds the ⋯ sub-button, and interactive
    // elements can't nest inside a <button>.
    h+=`<div class="cardmenu-item wt-row${r.live?'':' gone'}${r.created?' created':''}" data-wt-row="${i}" title="${esc(r.title)}">`
      + menuIc('branch')
      + `<span class="wt-main">`
      +   `<span class="wt-top"><span class="wt-name">${esc(r.branch||'detached HEAD')}</span><span class="wt-commit">(${r.claimants})</span></span>`
      +   treeSubline(r, r.created ? 'created here, no commits yet' : '', r.when)
      + `</span>`
      + `<span class="wt-branch">${esc(r.repo)}${r.live?'':' · removed'}</span>`
      + `<button class="wt-more" data-wt-sub="${i}" title="Actions for this branch — reveal, copy, find its PR…">⋯</button>`
      + `</div>`;
  });
  wtCtx.rows=rows;
  m.innerHTML=h;

  // A branch row narrows the board to the sessions that committed on that branch
  // in that tree — the same search-box OR query the fork-family rows use, and it
  // closes over the top of itself for the same reason: the list is sitting on the
  // board it just filtered.
  m.querySelectorAll('[data-wt-row]').forEach(el=>el.addEventListener('click',ev=>{
    ev.stopPropagation();
    const r=wtCtx.rows[+el.getAttribute('data-wt-row')];
    closeCardMenu();
    closeCardMax();
    if(r) runTreeSearch(r.path, r.branch);
  }));
  m.querySelectorAll('[data-wt-sub]').forEach(el=>el.addEventListener('click',ev=>{
    ev.stopPropagation();
    renderWtSubmenu(+el.getAttribute('data-wt-sub'));
  }));
  return positionCardMenu(wtCtx.anchor);
}
// One branch row's submenu, swapped into the same floating element (a true
// nested flyout would need a second element and its own closing rules; a swap
// with a Back row inherits everything). Every action keeps the menu open — the
// lit row is the confirmation — so a branch can be revealed, copied and looked
// up without reopening the list between each one.
function renderWtSubmenu(i){
  const m=document.getElementById('cardMenu');
  const r=wtCtx && wtCtx.rows && wtCtx.rows[i];
  if(!m || !r) return;
  const branch=r.branch || 'detached HEAD';

  let h=`<button class="cardmenu-item" data-wt-back="1">${menuIc('back')}Back</button>`;
  h+='<div class="cardmenu-sep"></div>';
  h+=`<div class="cardmenu-item wt-row wt-subhead${r.created?' created':''}" title="${esc(r.path)}">${menuIc('branch')}`
    + `<span class="wt-main"><span class="wt-top"><span class="wt-name">${esc(branch)}</span></span>`
    + treeSubline(r, r.created ? 'created here, no commits yet' : '', r.when) + `</span>`
    + `<span class="wt-branch">${esc(r.repo)}</span></div>`;
  h+='<div class="cardmenu-sep"></div>';
  if(r.live)
    h+=`<button class="cardmenu-item" data-wt-act="reveal" title="${esc(r.path)}">${menuIc('folder')}Reveal ${esc(r.name)} in Explorer</button>`;
  h+=`<button class="cardmenu-item" data-wt-act="copypath" title="${esc(r.path)}">${menuIc('copy')}Copy path to clipboard</button>`;
  // A detached-HEAD row has no branch name to copy or to look up.
  if(r.branch){
    h+=`<button class="cardmenu-item" data-wt-act="copybranch" title="${esc(r.branch)}">${menuIc('copy')}Copy branch name to clipboard</button>`;
    h+=`<button class="cardmenu-item" data-wt-act="findpr" title="Queries Azure DevOps (az CLI) for pull requests whose SOURCE branch is ${esc(r.branch)} — any status, so a completed PR is found even after the branch was deleted. When no PR exists, the session's latest commit on the branch opens instead. Opens a console window with the results and links.">${menuIc('pr')}Find PR for this branch in Azure DevOps</button>`;
  }

  m.innerHTML=h;
  m.querySelector('[data-wt-back]').addEventListener('click',ev=>{ ev.stopPropagation(); renderWtList(); });
  m.querySelectorAll('[data-wt-act]').forEach(el=>el.addEventListener('click',ev=>{
    ev.stopPropagation();
    const act=el.getAttribute('data-wt-act');
    if(act==='reveal'){ send(MSG.revealPath,{path:r.path}); flashItem(el); }
    else if(act==='copypath'){ copyFlash(r.path, el); }
    else if(act==='copybranch'){ copyFlash(r.branch, el); }
    else if(act==='findpr'){ send(MSG.findPr,{repoRoot:r.repoRoot, path:r.path, branch:r.branch, sha:r.sha||''}); flashItem(el); }
  }));
  positionCardMenu(wtCtx.anchor);
}
// Every session on the board with a claim on a branch in a tree — committed on it
// or created it ("" is a real branch value: a detached HEAD) — deleted cards
// aside. This is both the number a row shows and the population its click filters
// *to*, so it must use the same rule the rows do (shownBranches), and the board's
// current filters deliberately don't come into it.
function claimantsOf(path, branch){
  const want=(path||'').toLowerCase();
  return sessions.filter(x=>(x.trees||[]).some(t=>
                   (t.path||'').toLowerCase()===want &&
                   shownBranches(t).includes(branch)))
                 .map(x=>x.id)
                 .filter(id=>{ const c=store.cards[id]; return !(c && c.deleted); });
}
// Fill the Search sessions box with the claimants' short ids (| = OR), exactly
// as runForkFamilySearch does for a fork family.
function runTreeSearch(path, branch){
  const fam=claimantsOf(path, branch);
  if(!fam.length) return;
  const inp=document.getElementById('search');
  inp.value=fam.map(shortSessionId).join('|');
  onSearchInput();
}
// Ctrl+click on a session id written in a note (see sidHtml) — the same search box,
// filled with just that id. The id is usually read in the maximised card, a
// report or the Find-in-files results, and all of those sit on top of the board
// the search just filtered, so they close first; each is a no-op when it isn't
// open, and closeReport is asked before closeCardMax because it can hand you back
// to the maximised card it was opened from.
function runSidSearch(short){ runSidListSearch([short]); }
// The list form, for the Find-in-files button that shows every session in its
// results at once: the short ids joined with |, the search's OR, exactly as a
// fork family or a tree's claimants are written down. Blanks are dropped, a
// repeated id lands once, and an empty list does nothing.
function runSidListSearch(ids){
  const sids=[...new Set((ids||[]).map(shortSessionId).filter(Boolean))];
  if(!sids.length) return;
  closeCardMenu();
  closeFindDialog();
  closeReport();
  closeCardMax();
  closeBranchReport();
  const inp=document.getElementById('search');
  inp.value=sids.join('|');
  onSearchInput();
}
// The button's rect, or null if it hasn't got one to measure: an element that has
// left the document — or one sitting in a view that's currently display:none —
// reports 0x0 at the origin, and the edge-fitting below would dutifully fit that
// to the top-left corner of the window. Which is exactly where the branch list
// used to strand itself.
function anchorRect(el){
  if(!el || !el.isConnected) return null;
  const r=el.getBoundingClientRect();
  if(!r.width && !r.height) return null;
  return r;
}
// The live button for the same card, when the one we were handed has gone stale.
// The anchor is captured at the click and re-used for every later view of the menu
// (a branch row's submenu, and Back out of it), and not every rebuild of a card
// goes through renderNow — which closes the menu first. renderCardMax and
// renderHidden each rebuild their own copy of a card in place, and that detaches
// the very button an open menu is anchored to.
//
// The same card is drawn in up to three places at once, so the view on top is
// asked first. A closed overlay or panel can't win by accident: its buttons are
// display:none, so they have no rect either.
function liveAnchor(el){
  if(anchorRect(el)) return el;
  const attr = !el ? null
             : el.hasAttribute('data-worktree') ? 'data-worktree'
             : el.hasAttribute('data-cardmenu') ? 'data-cardmenu'
             : el.hasAttribute('data-checklist') ? 'data-checklist' : null;
  const id = attr && el.getAttribute(attr);
  if(!id) return null;
  for(const rootId of ['cardMaxOverlay','hiddenPanel','board']){
    const root=document.getElementById(rootId);
    if(!root) continue;
    for(const cand of root.querySelectorAll('['+attr+']'))
      if(cand.getAttribute(attr)===id && anchorRect(cand)) return cand;
  }
  return null;
}
// Anchored under the button, flipped above it when there's no room below and
// pulled back inside the window at either edge. Returns false when the card it
// belongs to is no longer drawn anywhere — the menu closes instead, because a
// list of actions for a card that isn't on screen has nothing to point at.
function positionCardMenu(anchor){
  const m=document.getElementById('cardMenu');
  if(!m) return false;
  const a=liveAnchor(anchor);
  if(!a){ closeCardMenu(); return false; }
  if(wtCtx) wtCtx.anchor=a;      // the replacement is what the next view hangs from
  m.style.visibility='hidden';
  m.style.display='block';
  m.style.left='0px'; m.style.top='0px';
  const r=a.getBoundingClientRect();
  const w=m.offsetWidth, h=m.offsetHeight;
  const left=Math.max(8, Math.min(r.left, window.innerWidth-w-8));
  let top=r.bottom+4;
  if(top+h > window.innerHeight-8) top=Math.max(8, r.top-h-4);
  m.style.left=left+'px';
  m.style.top=top+'px';
  m.style.visibility='';
  return true;
}
