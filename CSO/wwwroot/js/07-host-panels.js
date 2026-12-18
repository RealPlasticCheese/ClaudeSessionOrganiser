// Claude Session Organiser — the board script, part 7 of 14: incoming sessions, the usage JSON viewer, store maintenance and the folders list.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- incoming session updates ----
function onSessions(list){
  if(holdScan(list)){
    pending=list;
    const known=new Set(sessions.map(s=>s.id));
    const fresh=list.filter(s=>!known.has(s.id)).length;
    showPendingBadge(fresh>0 ? ('+'+fresh) : '•');
    setStatus();
  } else {
    applySessions(list);
  }
}
// The queued-update badge sits on the Refresh button, which lives in the ☰ menu —
// so the ☰ button carries a copy, or a shut menu would hide it. null clears both.
function showPendingBadge(text){
  for(const id of ['badge','menubadge']){
    const b=document.getElementById(id); if(!b) continue;
    b.style.display = text ? 'inline-block' : 'none';
    if(text) b.textContent=text;
  }
}
// What the board draws from a session, as one string, so a fresh scan can be
// compared with the last one drawn. modifiedUtc is left out: it bumps on every
// bookkeeping write and is not displayed.
let sessionPrints=new Map();
function printOf(s){ return s.title+'|'+(s.latestActivityUtc||'')+'|'+(s.firstActivityUtc||'')+'|'+JSON.stringify(s.trees||[]); }
// A card outlives its transcript — Claude Code prunes old sessions — and then the
// maintenance panel had only the id to show for it. So the title is written onto
// the card while the session is on disk (the field non-Claude items already use)
// and stays behind when the file goes. Cards only, never sessions without one: a
// title is not user content, so it neither materialises a card nor keeps one.
function rememberTitles(list){
  let n=0;
  for(const s of list){
    const c=store.cards[s.id]; if(!c || c.nonClaude) continue;
    const t=(s.title||'').trim(); if(!t || c.title===t) continue;
    c.title=t; n++;
  }
  return n;
}
// An orphan kept as an item (keepAsItem) keeps its session's id, so if that session
// turns up on disk again — its project folder watched once more — the card is the
// session's card again: drawn from the scan, with the transcript actions back. Runs
// before rememberTitles, which leaves items alone.
function reclaimSessionCards(list){
  let n=0;
  for(const s of list){
    const c=store.cards[s.id]; if(!c || !c.nonClaude) continue;
    c.nonClaude=false; delete c.pendingSessionSince; delete c.pendingSessionKnown;
    invalidateHay(s.id); n++;
  }
  return n;
}
function applySessions(list){
  const prev=sessionPrints, next=new Map(list.map(s=>[s.id, printOf(s)]));
  let added=false, removed=false; const changed=[];
  for(const [id,p] of next){ const o=prev.get(id); if(o===undefined) added=true; else if(o!==p) changed.push(id); }
  for(const id of prev.keys()) if(!next.has(id)) removed=true;
  const drawn=sessions;   // the copies the board was drawn from, for filtersMoved
  sessions=list; pending=null; sessionPrints=next;
  invalidateHay();
  // Any item waiting to become a session adopts it the moment the session's file
  // shows up in a scan — which the folder watcher makes near-immediate.
  const adopted=adoptPendingSessions(list);
  // A session started since the board opened takes <1/> (see recordNewSessions).
  const started=recordNewSessions(list);
  const reclaimed=reclaimSessionCards(list);
  const titled=rememberTitles(list);
  if(adopted||started||reclaimed||titled) save();
  showPendingBadge(null);
  // A watcher tick during an active session mostly changes nothing the board
  // shows — the file grew, the same title and stamps came back. Rebuilding every
  // card's DOM for that lost scroll positions and hover states for nothing.
  if(!added && !removed && !changed.length && !adopted && !started && !reclaimed && prev.size>0){ setStatus(); return; }
  // Only activity stamps moved, the order can't change (not sorted by them), and no
  // card moves into or out of the filters: patch the stamps in place, the way the
  // age tick does, and move the newest/oldest tints to whichever cards hold them now.
  const onlyStamps = !added && !removed && !adopted && !started && !reclaimed && changed.every(id=>{ const o=prev.get(id).split('|'), n=next.get(id).split('|'); return o[0]===n[0] && o[2]===n[2] && o[3]===n[3]; });
  if(onlyStamps && (store.sortMode||'claude')!=='claude' && !filtersMoved(changed, drawn, list)){ tickAges(); paintActRows(); setStatus(); return; }
  renderAll(); setStatus();
}
// Would any of these sessions, with its new stamp, pass the filters where it didn't,
// or fail where it passed? The day filter's windows (15m … Today … Tuesday … Older)
// go by the stamp, so a Tuesday session picked up again today leaves "Tuesday" and
// joins "Today" — and the stamp-only shortcut above used to leave it where it was.
// Asked of the same test the board draws by, old copy against new, so the two can't
// disagree; a session with no old copy to compare is treated as moved.
function filtersMoved(ids, before, after){
  const q=(document.getElementById('search').value||'').toLowerCase();
  return ids.some(id=>{
    const o=before.find(s=>s.id===id), n=after.find(s=>s.id===id);
    if(!o || !n) return true;
    const c=cardOf(id);
    return passesBoardFilters(o,c,q)!==passesBoardFilters(n,c,q);
  });
}
// Whether a scan waits in `pending` rather than going in now. Whatever pauses the
// board holds it, with one exception: a card open or maximised on an item waiting to
// become its session lets in the scan that brings that session. That change is what
// the card says it's waiting for, and holding it left the card reading "Waiting for
// the new session…", Cancel button and all, until it was closed. Everything else
// that pauses still holds it, a focused editor above all: its handlers are wired to
// the item's id, which the adoption deletes.
function holdScan(list){
  if(!paused()) return false;
  if(pausedBesidesCard()) return true;
  return !planAdoptions(list).pairs.some(([id])=>id===maxId || id===openId);
}
function flushPending(){
  if(pending){
    if(!paused()) applySessions(pending);
    // Let in by holdScan's exception, from an editor's blur. A blur can fire while the
    // maximised card is part-way through being rebuilt, so it goes in once that's done.
    else if(!holdScan(pending)) setTimeout(()=>{ if(pending && !holdScan(pending)) applySessions(pending); }, 0);
  }
  // A session started or finished under the Live filter while the board was held.
  if(liveRedrawOwed && !paused()) redrawForLive();
}

function manualRefresh(){
  if(pending) applySessions(pending);
  else send(MSG.refresh);
  // The usage readout moved to the title bar and lost its own click target, so
  // the board's refresh doubles as its manual refresh (the host rate-limits it).
  send(MSG.refreshUsage);
}
// ---- Claude usage JSON ----
// The title bar carries the 5h and 7d windows and nothing else. Everything else
// the endpoint returns — per-model weekly caps, the extra-usage credit pool, the
// unreleased codenames that come and go — is shown here as it arrived, so a key
// that ships tomorrow needs no change in here to be readable. The host keeps the
// body; this side only formats it.
let usageJsonRaw=null, usageJsonAt=null;
function usageJsonOpen(){ const m=document.getElementById('usageModal'); return !!m && m.style.display==='flex'; }
// Re-indented for reading — the endpoint sends the whole body on one line — but
// nothing is dropped, renamed or reordered. A body that will not parse is shown
// exactly as it came, which is the case where reading it verbatim matters most.
function usageJsonText(){
  if(!usageJsonRaw) return '';
  try{ return JSON.stringify(JSON.parse(usageJsonRaw), null, 2); }catch(_){ return usageJsonRaw; }
}
function renderUsageJson(){
  const pre=document.getElementById('usageJson'), meta=document.getElementById('usageJsonMeta');
  if(!pre||!meta) return;
  pre.textContent=usageJsonText();
  meta.textContent=usageJsonRaw
    ? 'GET api.anthropic.com/api/oauth/usage — read at '+(usageJsonAt?usageJsonAt.toLocaleTimeString():'an unknown time')
    : 'No reading yet. The host polls every five minutes; ↻ asks for one now.';
}
let usageJsonPrev=null;
function openUsageJson(){
  const m=document.getElementById('usageModal');
  if(!m) return;
  usageJsonPrev=document.activeElement;
  renderUsageJson();
  m.style.display='flex';
  // Nothing is shown until the first poll lands, so a viewer opened early asks for
  // one rather than sitting empty until the five-minute tick comes round.
  if(!usageJsonRaw) send(MSG.refreshUsage);
  setTimeout(()=>{ const x=document.getElementById('usageX'); if(x) x.focus(); },0);
}
function closeUsageJson(){
  const m=document.getElementById('usageModal');
  if(!m) return;
  m.style.display='none';
  if(usageJsonPrev && usageJsonPrev.focus){ try{ usageJsonPrev.focus(); }catch(_){} }
  usageJsonPrev=null;
  flushPending();
}

// ---- store maintenance ----
// What organiser.json is carrying, and the two clean-ups it never had a door for:
// bringing a flagged-deleted card back (until now: edit the file by hand), and
// dropping the cards of sessions that no longer exist. Every removal asks the
// host for a snapshot first, so Backups\ holds the store as it was, and pushes an
// undo, so the toast brings the cards straight back.
let maintStats=null, maintPrev=null;
function maintOpen(){ const m=document.getElementById('maintModal'); return !!m && m.style.display==='flex'; }
// Cards flagged deleted, most recently touched first.
function deletedCards(){ return Object.keys(store.cards).filter(id=>store.cards[id].deleted).sort((a,b)=>stamp(store.cards[b].lastEditedUtc)-stamp(store.cards[a].lastEditedUtc)); }
// Cards for sessions that are no longer in the sessions folder. Non-Claude items
// never have a file, so they are not orphans; a card with nothing in it was
// already dropped by normaliseStore — what is left holds something a person put there.
function orphanCards(){ return Object.keys(store.cards).filter(id=>{ const c=store.cards[id]; return !c.nonClaude && !sessionOnDisk(id); }); }
function cardLabel(id){ const c=store.cards[id]||{}; const s=sessions.find(x=>x.id===id); const t=((s&&s.title)||c.title||'').trim(); if(c.nonClaude) return t || id; return t ? `${shortSessionId(id)} - ${t}` : shortSessionId(id); }
// What a card still holds, in a line: the status note, or failing that the first
// line of the notes (Markdown marks shed), then its tags — so a row whose session
// has gone, and whose label may be no more than the short id, still says what it
// was about. Empty when the card holds none of those.
function maintGist(id){
  const c=store.cards[id]||{};
  const line=(c.description||'').trim() || maintFirstLine(c.notes);
  const tags=(c.tags||[]).length ? `tags: ${c.tags.join(', ')}` : '';
  return [line ? maintClip(line, 90) : '', tags].filter(Boolean).join(' · ');
}
function maintFirstLine(notes){
  return String(notes||'').split('\n').map(x=>x.replace(/^[\s#>*\-]+/,'').replace(/\*\*|<\/?u>/gi,'').trim()).find(Boolean) || '';
}
function maintClip(s, n){ s=String(s); return s.length>n ? s.slice(0,n-1).trimEnd()+'…' : s; }
// The row's tooltip: the whole id, and everything the gist clipped.
function maintTip(id){
  const c=store.cards[id]||{};
  const first=maintFirstLine(c.notes);
  return [id, c.description?`Status: ${c.description.trim()}`:'', first?`Notes: ${first}`:'', (c.tags||[]).length?`Tags: ${c.tags.join(', ')}`:''].filter(Boolean).join('\n');
}
// The </> on a row is the card's own resume, so the MRU badges move the same way.
function resumeFromMaintenance(id){ recordVsCodeOpen(id); save(); send(MSG.openVsCode,{id}); renderCards(); }
// Live while the transcript is on disk; greyed, and saying why, once it has gone —
// the rows that are hardest to place are exactly the ones with nothing to open.
function maintVsCodeBtn(id){
  if(isNonClaude(id)) return '<span class="maint-vs-spacer"></span>';   // an item never had a transcript
  return sessionOnDisk(id)
    ? `<button class="iconbtn-card" data-vscode-row="${esc(id)}" title="Resume this session in VS Code — to see what it is before deciding">${menuIc('vscode')}</button>`
    : `<button class="iconbtn-card" disabled title="The transcript is no longer on disk, so there is nothing to open. The row shows what the card still holds">${menuIc('vscode')}</button>`;
}
function maintTitleHtml(id){ const g=maintGist(id); return `<span class="maint-title" title="${esc(maintTip(id))}">${esc(cardLabel(id))}${g?`<span class="maint-gist">${esc(g)}</span>`:''}</span>`; }
function fmtBytes(n){ n=+n||0; return n>=1048576 ? (n/1048576).toFixed(1)+' MB' : n>=1024 ? Math.round(n/1024)+' KB' : n+' B'; }
function openMaintenance(){
  const m=document.getElementById('maintModal'); if(!m) return;
  maintPrev=document.activeElement;
  renderMaintenance();
  m.style.display='flex';
  send(MSG.storeStats);
  setTimeout(()=>{ const x=document.getElementById('maintX'); if(x) x.focus(); },0);
}
function closeMaintenance(){
  const m=document.getElementById('maintModal'); if(!m) return;
  m.style.display='none';
  if(maintPrev && maintPrev.focus){ try{ maintPrev.focus(); }catch(_){} }
  maintPrev=null;
  flushPending();
}
function onStoreStats(p){ maintStats=p; if(maintOpen()) renderMaintenance(); }
function restoreDeleted(id){ const before=snapCard(id); ensureCard(id).deleted=false; pushUndo('Card restored', ()=>restoreCardSnap(id,before)); save(); renderAll(true); renderMaintenance(); }
const PURGE_CONFIRM='A snapshot of organiser.json goes into the Backups folder first, and Undo (Ctrl+Z) brings the cards back while the toast is up. Their notes, tags and status go with them.';
async function purgeCards(ids, what){
  if(!ids.length) return;
  if(await askModal({title:`Remove ${ids.length} ${what} from organiser.json?`, body:PURGE_CONFIRM, okLabel:'Snapshot, then remove', danger:true})===null) return;
  send(MSG.snapshot);
  removeCards(ids, what);
}
function removeCards(ids, what){
  const snaps=ids.map(id=>[id, snapCard(id)]);
  ids.forEach(id=>{ delete store.cards[id]; if(openId===id) openId=null; });
  pushUndo(`${ids.length} ${what} removed`, ()=>snaps.forEach(([id,s])=>restoreCardSnap(id,s)));
  invalidateHay(); save(); renderAll(true); renderMaintenance();
}
// ---- purging hidden sessions ----
// The one clean-up here that reaches past organiser.json: the files of hidden
// sessions that haven't changed for more than N days go to the Recycle Bin.
// Claude Code prunes its own transcripts after cleanupPeriodDays; with that set out
// of reach so nothing is lost by surprise, this is how sessions you have finished
// with go, and only the ones you hid here. The host's SessionPurger checks each
// again (still hidden, old enough, not open in Claude Code) before it touches a
// file. A card that holds something you wrote (notes, a status, tags) stays, under
// Gone, hidden; the rest are removed from organiser.json once the host says their
// session went, with a snapshot first and Undo for the cards.
const PURGE_DAY_CHOICES=[30,60,90,120,180];
let purgeDays=90;          // the panel's choice; runtime-only, so 90 again on each start
let purgeBusy=false;       // a purge is out with the host
let purgeLast=null;        // the host's answer to the last one, for the panel to show
// Sessions the host has purged that the board's scan still lists. The rescan that
// drops them is held while this panel is open (pausedBesidesCard), so without this
// the panel would offer to purge them again. An id leaves the set once a scan
// without it has been applied, so a session restored from the Recycle Bin counts again.
const purgedIds=new Set();
const DAY_MS=86400000;
// Hidden Claude sessions on disk whose transcript was last written more than `days`
// days ago, oldest first. Flagged deleted, non-Claude and running ones never qualify.
function purgeCandidates(days){
  for(const id of purgedIds) if(!sessionOnDisk(id)) purgedIds.delete(id);   // the scan has caught up
  const cutoff=Date.now()-days*DAY_MS;
  return sessions.filter(s=>{
    const c=store.cards[s.id], t=stamp(s.modifiedUtc);
    return !!c && c.hidden && !c.deleted && !c.nonClaude && !liveSessions.has(s.id) && !purgedIds.has(s.id) && t>0 && t<cutoff;
  }).sort((a,b)=>stamp(a.modifiedUtc)-stamp(b.modifiedUtc));
}
// Whether a card holds something a person wrote on it, so it outlives its session.
function cardHoldsWriting(c){
  return !!c && !!(String(c.notes||'').trim() || String(c.description||'').trim() || (c.tags&&c.tags.length));
}
function plural(n, one, many){ return `${n} ${n===1?one:(many||one+'s')}`; }
async function purgeHiddenSessions(){
  if(purgeBusy) return;
  const days=purgeDays, list=purgeCandidates(days);
  if(!list.length) return;
  const keep=list.filter(s=>cardHoldsWriting(store.cards[s.id])).length, drop=list.length-keep;
  const body='Each transcript goes to the Recycle Bin, with the folders Claude Code keeps beside it (subagents, file history, the scratchpad). Restore one from there if you need it back.\n\n'
    + (keep ? `${plural(keep,'card')} with notes, a status or tags ${keep===1?'stays':'stay'}, under Gone, hidden. ` : '')
    + (drop ? `${drop===list.length ? (drop===1?'Its card is':`Their ${drop} cards are`) : (drop===1?'The other card is':`The other ${drop} cards are`)} removed from organiser.json: a snapshot goes into the Backups folder first, and Undo brings the ${drop===1?'card':'cards'} back while the toast is up.` : '');
  if(await askModal({title:`Purge ${plural(list.length,'hidden session')} older than ${days} days?`, body, okLabel:'Purge', danger:true})===null) return;
  purgeBusy=true; purgeLast=null;
  flushSave();                     // the host checks "still hidden" against its own copy of the store
  if(drop) send(MSG.snapshot);
  send(MSG.purgeSessions,{ids:list.map(s=>s.id), olderThanDays:days});
  renderMaintenance();
}
// The host's answer. Only the sessions it says went lose their card, and only a
// card with nothing written on it: one it left alone stays hidden, as it was.
function onPurgeSessions(p){
  purgeBusy=false;
  const res=p||{}, purged=res.purged||[], skipped=res.skipped||[], left=res.leftovers||[];
  purgeLast={days:res.olderThanDays, purged:purged.length, skipped, leftovers:left};
  purged.forEach(id=>purgedIds.add(id));
  const drop=purged.filter(id=>store.cards[id] && !cardHoldsWriting(store.cards[id]));
  const kept=purged.length-drop.length;
  if(drop.length){
    const snaps=drop.map(id=>[id, snapCard(id)]);
    drop.forEach(id=>{ delete store.cards[id]; if(openId===id) openId=null; });
    pushUndo(`${plural(purged.length,'hidden session')} purged to the Recycle Bin`, ()=>snaps.forEach(([id,s])=>restoreCardSnap(id,s)));
    invalidateHay(); save(); renderAll(true);
  }
  const bits=[`Purged ${plural(purged.length,'hidden session')} to the Recycle Bin`];
  if(kept) bits.push(`${plural(kept,'card')} with notes kept under Gone, hidden`);
  if(skipped.length) bits.push(`${plural(skipped.length,'session')} left alone (see Maintenance)`);
  if(left.length) bits.push(`${plural(left.length,'side folder')} could not be moved`);
  showNotice({level:(skipped.length||left.length)?'warn':'ok', transient:true, text:bits.join('; ')+'.'});
  renderMaintenance();
}
// The panel's section: the button reads as the sentence, the days picker in it,
// then what would go, oldest first, and what the last purge left alone and why.
function purgeSectionHtml(){
  const list=purgeCandidates(purgeDays);
  const opts=PURGE_DAY_CHOICES.map(d=>`<option value="${d}"${d===purgeDays?' selected':''}>${d}</option>`).join('');
  const label=purgeBusy ? 'Purging…' : list.length ? `Purge ${plural(list.length,'hidden session')}` : 'Purge hidden sessions';
  let h=`<div class="maint-sec"><div class="maint-h">Purge hidden sessions <span class="hint">${list.length}</span></div>`
    + `<div class="hint" style="margin-top:0;">Hidden sessions whose transcript hasn't changed in more than the days you pick. Purging sends each transcript, and the folders Claude Code keeps beside it, to the Recycle Bin. A card with notes, a status or tags stays, under Gone, hidden; the others are removed (a snapshot is written first). Sessions open in Claude Code, and cards flagged deleted, are left alone.</div>`
    + `<div class="hint maint-cleanup">Claude Code deletes every session that hasn't changed in 30 days on its own, hidden or not, notes or not. To leave that to this purge instead, add <code>"cleanupPeriodDays": 36500</code> to <code>%UserProfile%\\.claude\\settings.json</code> (Claude Code reads it when a session starts). Don't use <code>0</code>: it doesn't mean "never".</div>`
    + `<div class="row maint-purge"><button class="danger" data-purge-hidden${list.length&&!purgeBusy?'':' disabled'} title="Send these sessions' files to the Recycle Bin">${label}</button>`
    + `<span>that are older than</span><select id="maintPurgeDays" aria-label="Days">${opts}</select><span>days</span></div>`;
  h+= list.length
    ? `<div class="maint-list">` + list.map(s=>{
        const age=Math.floor((Date.now()-stamp(s.modifiedUtc))/DAY_MS);
        const note=`${age} days${cardHoldsWriting(store.cards[s.id])?' · card stays':''}`;
        return `<div class="maint-row">${maintTitleHtml(s.id)}<span class="hint">${esc(note)}</span>${maintVsCodeBtn(s.id)}</div>`;
      }).join('') + `</div>`
    : `<div class="muted" style="font-size:12px; margin-top:6px;">None: no hidden session is older than ${purgeDays} days.</div>`;
  if(purgeLast){
    const r=purgeLast;
    h+=`<div class="hint" style="margin-top:8px;">Last purge (older than ${r.days} days): ${plural(r.purged,'session')} sent to the Recycle Bin`
      + (r.skipped.length ? `, ${r.skipped.length} left alone:` : '.') + `</div>`;
    if(r.skipped.length)
      h+=`<div class="maint-list">` + r.skipped.map(x=>`<div class="maint-row">${maintTitleHtml(x.id)}<span class="hint">${esc(x.reason)}</span></div>`).join('') + `</div>`;
    if(r.leftovers.length)
      h+=`<div class="hint" style="margin-top:6px;">These folders stayed where they were — delete them by hand if you want them gone:</div><div class="maint-list mono">`
        + r.leftovers.map(f=>`<div class="maint-row"><span class="maint-title" title="${esc(f)}">${esc(f)}</span></div>`).join('') + `</div>`;
  }
  return h+'</div>';
}
function renderMaintenance(){
  const body=document.getElementById('maintBody'); if(!body) return;
  const ids=Object.keys(store.cards), cards=ids.map(id=>store.cards[id]);
  const n={total:ids.length, deleted:cards.filter(c=>c.deleted).length, hidden:cards.filter(c=>c.hidden&&!c.deleted).length, items:cards.filter(c=>c.nonClaude).length};
  const st=maintStats, row=(k,v)=>`<tr><td class="muted">${k}</td><td>${v}</td></tr>`, measuring='<span class="muted">measuring…</span>';
  let h=`<div class="maint-sec"><div class="maint-h">Store</div><table class="maint-tbl">`
    + row('Sessions on disk', sessions.length)
    + row('Cards in organiser.json', `${n.total} — ${n.items} non-Claude item${n.items===1?'':'s'}, ${n.hidden} hidden, ${n.deleted} flagged deleted`)
    + row('organiser.json', st ? `${fmtBytes(st.storeBytes)} <span class="mono muted">${esc(st.storePath)}</span>` : measuring)
    + row('Snapshots', st ? `${st.snapshotCount} (${fmtBytes(st.snapshotBytes)}) <span class="mono muted">${esc(st.backupDirectory)}</span>` : measuring)
    + row('Image cache', st ? `${st.imageCount} file${st.imageCount===1?'':'s'} (${fmtBytes(st.imageBytes)})` : measuring)
    + row('Log', st ? fmtBytes(st.logBytes) : measuring)
    + `</table><div class="row" style="margin-top:8px; gap:8px;"><button id="maintSnap" title="Write a snapshot of organiser.json to the Backups folder now">Snapshot now</button><button onclick="send(MSG.openStoreFolder)" title="Reveal organiser.json in Explorer">Open db folder</button></div></div>`;
  const del=deletedCards();
  h+=`<div class="maint-sec"><div class="maint-h">Flagged deleted <span class="hint">${del.length}</span></div>`;
  h+= del.length
    ? `<div class="hint" style="margin-top:0;">Deleted in the organiser only — the transcripts are untouched. Each row shows what the card holds; &lt;/&gt; resumes the session in VS Code to see what it was, while its transcript is still on disk. Restore puts the card back on the board.</div><div class="maint-list">`
      + del.map(id=>`<div class="maint-row">${maintTitleHtml(id)}<span class="hint">${esc(bucketName(store.cards[id].bucket))}</span>${maintVsCodeBtn(id)}<button data-restore="${esc(id)}">Restore</button></div>`).join('')
      + `</div><div class="row" style="margin-top:8px;"><button class="danger" data-purge-deleted title="Take them out of organiser.json for good (a snapshot is written first)">Remove all ${del.length} permanently</button></div>`
    : `<div class="muted" style="font-size:12px;">None.</div>`;
  h+='</div>';
  const orph=orphanCards();
  h+=`<div class="maint-sec"><div class="maint-h">Orphaned cards <span class="hint">${orph.length}</span></div>`;
  h+= orph.length
    ? `<div class="hint" style="margin-top:0;">Cards whose session file is no longer in any watched folder. They still hold notes, tags or a flag, which is why they were kept — each row shows what. A session that lives in a project folder you don't watch comes back with <em>Add all projects</em> (folders label); what stays here is gone from disk, so there is nothing to open in VS Code. Remove them once you're sure.</div><div class="maint-list">`
      + orph.map(id=>{ const c=store.cards[id]; const what=[c.notes?'notes':'', c.description?'status':'', (c.tags&&c.tags.length)?`${c.tags.length} tag${c.tags.length===1?'':'s'}`:'', c.hidden?'hidden':'', c.deleted?'deleted':''].filter(Boolean).join(', ');
          return `<div class="maint-row">${maintTitleHtml(id)}<span class="hint">${esc(what||'in '+bucketName(c.bucket))}</span><button class="danger" data-purge-one="${esc(id)}">Remove</button></div>`; }).join('')
      + `</div><div class="row" style="margin-top:8px; gap:8px;"><button data-review-orphans title="Close this and open the Hidden panel on these cards — each one as the full card, notes and all, with Keep as item and Remove on it">Review in panel</button><button class="danger" data-purge-orphans title="Take them all out of organiser.json (a snapshot is written first)">Remove all ${orph.length}</button></div>`
    : `<div class="muted" style="font-size:12px;">None — every card has its session on disk or is a non-Claude item.</div>`;
  h+='</div>';
  h+=purgeSectionHtml();
  body.innerHTML=h;
  body.querySelectorAll('[data-restore]').forEach(b=>b.onclick=()=>restoreDeleted(b.getAttribute('data-restore')));
  body.querySelectorAll('[data-vscode-row]').forEach(b=>b.onclick=()=>resumeFromMaintenance(b.getAttribute('data-vscode-row')));
  body.querySelectorAll('[data-purge-one]').forEach(b=>b.onclick=()=>purgeCards([b.getAttribute('data-purge-one')],'orphaned card'));
  const po=body.querySelector('[data-purge-orphans]'); if(po) po.onclick=()=>purgeCards(orphanCards(),'orphaned cards');
  // The panel's Gone views draw these as full cards: the not-hidden ones first, since
  // nothing else on screen shows them, else the hidden ones.
  const ro=body.querySelector('[data-review-orphans]'); if(ro) ro.onclick=()=>{ closeMaintenance(); openHiddenView(goneSessions(false).length ? 'gone' : 'gonehidden'); };
  const pd=body.querySelector('[data-purge-deleted]'); if(pd) pd.onclick=()=>purgeCards(deletedCards(),'deleted cards');
  const sn=document.getElementById('maintSnap'); if(sn) sn.onclick=()=>send(MSG.snapshot);
  const ph=body.querySelector('[data-purge-hidden]'); if(ph) ph.onclick=()=>purgeHiddenSessions();
  const pdays=document.getElementById('maintPurgeDays');
  if(pdays) pdays.onchange=()=>{ purgeDays=+pdays.value||90; renderMaintenance(); const again=document.getElementById('maintPurgeDays'); if(again) again.focus(); };
}
function toggleAuto(){
  store.autoRefresh = document.getElementById('auto').checked;
  save(); flushPending(); setStatus();
}
// Count only cards that actually appear on the board — deleted and hidden are
// excluded (the tag filter is a transient view filter, so it's ignored here).
// Claude sessions and non-Claude items are counted separately.
function countsText(){
  const visible=s=>{ const c=cardOf(s.id); return !c.deleted && !c.hidden; };
  const n=sessions.filter(visible).length;
  const items=nonClaudeItems().filter(visible).length;
  return `${n} sessions / ${items} items`;
}
// A host notice (today: "could not save organiser.json") takes over the status
// line. A warning stays until an 'ok' notice replaces it, because the condition
// it describes is still true; anything else clears itself after a few seconds.
// So does a `transient` warning — the page's own word that a one-off failed (an
// image that wouldn't save), which is worth the colour but is already over.
let noticeTimer=null;
function showNotice(p){
  const el=document.getElementById('status'); if(!el) return;
  if(noticeTimer){ clearTimeout(noticeTimer); noticeTimer=null; }
  el.textContent=p.text||'';
  el.classList.toggle('warn', p.level==='warn');
  if(p.level!=='warn' || p.transient)
    noticeTimer=setTimeout(()=>{ noticeTimer=null; el.classList.remove('warn'); setStatus(); }, p.level==='warn' ? 8000 : 4000);
}
function setStatus(){
  const el=document.getElementById('status');
  // The counts themselves live in the window's title bar (ahead of the usage
  // windows), so the toolbar keeps only the refresh state and stays empty when
  // there's nothing unusual to say.
  send(MSG.counts,{text:countsText()});
  if(el.classList.contains('warn') || noticeTimer) return;     // a host notice owns the line for now
  if(!store.autoRefresh) el.textContent='Auto-refresh paused';
  else if(pending) el.textContent='Update waiting';
  else el.textContent='';
}

// ---- folder ----
// The sessions folders are only ever displayed here — they are added and removed
// from the list a click opens — so the readout is a label rather than an editable
// box. With nothing watched yet it says so and invites the click.
// The watched sessions folders, as the host last told us — one per Claude Code
// project. The label names one, or counts several; clicking it opens the list.
let sessionRoots=[];
function renderRoots(list){
  sessionRoots=(list||[]).filter(Boolean);
  const el=document.getElementById('root');
  if(el){
    el.textContent = sessionRoots.length===0 ? 'No sessions folder — click to add one' : sessionRoots.length===1 ? sessionRoots[0] : `${sessionRoots.length} sessions folders`;
    el.title = sessionRoots.length===0
      ? 'No sessions folder yet — click to add one, or every Claude Code project at once'
      : `Sessions folder${sessionRoots.length===1?'':'s'} — click to manage\n${sessionRoots.join('\n')}`;
    el.classList.toggle('empty', sessionRoots.length===0);
  }
  renderProjectFilter();
  if(foldersOpen()) renderFolders();
}
// ---- the folders list ----
let foldersPrev=null;
function foldersOpen(){ const m=document.getElementById('foldersModal'); return !!m && m.style.display==='flex'; }
function openFolders(){
  const m=document.getElementById('foldersModal'); if(!m) return;
  foldersPrev=document.activeElement;
  renderFolders();
  m.style.display='flex';
  setTimeout(()=>{ const x=document.getElementById('foldersX'); if(x) x.focus(); },0);
}
function closeFolders(){
  const m=document.getElementById('foldersModal'); if(!m) return;
  m.style.display='none';
  if(foldersPrev && foldersPrev.focus){ try{ foldersPrev.focus(); }catch(_){} }
  foldersPrev=null;
  flushPending();
}
function renderFolders(){
  const body=document.getElementById('foldersBody'); if(!body) return;
  const diag=(lastDiagnostic&&lastDiagnostic.roots)||[];
  const rows=sessionRoots.map(r=>{
    const d=diag.find(x=>x.path===r);
    const n=sessions.filter(s=>s.root===r).length;
    const state = d && !d.exists ? '<span class="hint" style="color:var(--warn-fg);">not found</span>' : `<span class="hint">${n} session${n===1?'':'s'}</span>`;
    return `<div class="maint-row"><span class="maint-title" title="${esc(r)}"><strong>${esc(leafOf(r))}</strong> <span class="mono muted">${esc(r)}</span></span>${state}<button data-copy-root="${esc(r)}" title="Copy the path">Copy</button><button class="danger" data-remove-root="${esc(r)}" title="Stop watching this folder (its cards stay in organiser.json)">Remove</button></div>`;
  }).join('');
  body.innerHTML = (sessionRoots.length ? `<div class="maint-list">${rows}</div>` : '<div class="muted" style="font-size:12px;">No sessions folder yet.</div>')
    + `<div class="hint" style="margin-top:10px;">One folder per Claude Code project. Claude Code keeps them under <span class="mono">%UserProfile%\\.claude\\projects</span>; <em>Add all projects</em> picks up every one that holds a session file. With more than one folder a <em>Project</em> control appears in the filter row.</div>`
    + `<div class="row" style="margin-top:10px; gap:8px;"><button onclick="send(MSG.browse)">Add folder…</button><button onclick="send(MSG.addAllProjects)">Add all projects</button></div>`;
  body.querySelectorAll('[data-copy-root]').forEach(b=>b.onclick=ev=>copyFlash(b.getAttribute('data-copy-root'), ev.currentTarget));
  body.querySelectorAll('[data-remove-root]').forEach(b=>b.onclick=()=>send(MSG.removeRoot,{path:b.getAttribute('data-remove-root')}));
}
// The clipboard, in the one place that knows how to reach it. navigator.clipboard
// is the real path; the textarea is the fallback for when the WebView refuses it
// (an unfocused window, mostly), and every copy in the app goes through here.
async function copyText(text){
  text=String(text==null?'':text);
  try{ await navigator.clipboard.writeText(text); }
  catch{ const ta=document.createElement('textarea'); ta.value=text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
}
// ...and the confirmation every copy button gives: the button lights up briefly,
// unless it was already lit for another reason, which is left alone.
async function copyFlash(text,btn){
  await copyText(text);
  flashItem(btn);
}
// The same 600ms confirmation blink for a menu item whose action isn't a copy —
// the menu stays open, so the lit row is the only sign the click landed.
function flashItem(btn){
  if(!btn) return;
  const was=btn.classList.contains('active');
  btn.classList.add('active');
  setTimeout(()=>{ if(!was) btn.classList.remove('active'); }, 600);
}

// ---- the ☰ menu ----
// The folder bar's settings and utilities behind one button: Auto-refresh (with the
// Refresh button beside it) and the theme (setting rows, which keep the menu open), the
// Recent filter sizes dialog, then the store actions, the Claude usage JSON and the
// manual (commands, which close it). The markup is static in
// index.html so the ids the state hydration and updateThemeUI look for are always
// there; this side only shows, places and puts it away. It does not pause refreshes:
// nothing in it depends on the board, and the bar it hangs from never redraws.
function appMenuOpen(){ const m=document.getElementById('appMenu'); return !!m && m.style.display==='block'; }
function openAppMenu(anchor){
  const m=document.getElementById('appMenu'), b=anchor||document.getElementById('appMenuBtn');
  if(!m || !b) return;
  closeCardMenu();
  m.style.visibility='hidden'; m.style.display='block';
  const r=b.getBoundingClientRect(), w=m.offsetWidth, h=m.offsetHeight;
  // Right-aligned under the button, and never off either edge of the window.
  const left=Math.max(8, Math.min(r.right-w, window.innerWidth-w-8));
  let top=r.bottom+4;
  if(top+h > window.innerHeight-8) top=Math.max(8, r.top-h-4);
  m.style.left=left+'px'; m.style.top=top+'px'; m.style.visibility='';
  b.setAttribute('aria-expanded','true');
  const first=appMenuItems()[0]; if(first) first.focus();
}
function closeAppMenu(){
  const m=document.getElementById('appMenu'); if(!m || m.style.display!=='block') return;
  m.style.display='none';
  const b=document.getElementById('appMenuBtn');
  if(b){ b.setAttribute('aria-expanded','false'); if(m.contains(document.activeElement)) b.focus(); }
}
function toggleAppMenu(anchor){ if(appMenuOpen()) closeAppMenu(); else openAppMenu(anchor); }
// A command row closes the menu once it has run; the setting rows (.stay) do not.
// A command button riding on a setting row (.appmenu-cmd — Refresh, on the
// Auto-refresh row) is found before its row, so it closes the menu too.
function appMenuClick(ev){
  const it=ev.target && ev.target.closest && ev.target.closest('.appmenu-cmd, .cardmenu-item');
  if(it && !it.classList.contains('stay')) closeAppMenu();
}
// What the arrow keys move between: every enabled control in the menu, in order.
function appMenuItems(){
  const m=document.getElementById('appMenu'); if(!m) return [];
  return [...m.querySelectorAll('button, input')].filter(el=>!el.disabled);
}
function appMenuKey(ev){
  const items=appMenuItems(); if(!items.length) return;
  const i=items.indexOf(document.activeElement);
  let to=null;
  if(ev.key==='ArrowDown') to=items[(i+1)%items.length];
  else if(ev.key==='ArrowUp') to=items[(i-1+items.length)%items.length];
  else if(ev.key==='Home') to=items[0];
  else if(ev.key==='End') to=items[items.length-1];
  else return;
  ev.preventDefault(); to.focus();
}
