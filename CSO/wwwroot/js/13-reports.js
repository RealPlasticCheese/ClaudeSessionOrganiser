// Claude Session Organiser — the board script, part 13 of 14: the report and the branches report.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- report view ----
// A read-across of the board: every card the current filters leave showing, in the
// current sort order, each with its status note, its tags and — on demand — the
// tail of the conversation.
//
// It's a snapshot, not a live view. The list is built when you open it and left
// alone after that (auto-refresh is paused while it's up, the same as for the
// maximised card), so nothing reorders itself under you mid-read. Reopening it is
// how you pick up a changed filter.
let reportOpen=false;
const reportShown=new Set();   // ids whose exchange section is expanded
const reportEx={};             // id -> {state:'loading'|'ok'|'none', count, exchanges, omitted}
let reportRespIds=[];          // ids in the current report that HAVE a transcript (drives Expand all)
let reportCopyText='';         // headings grouped by bucket, ready for the head's copy button
let reportCopyNotesText='';    // same, plus each card's status note as sub points
let reportCopyChecklistText='';// same again, plus each card's checklist items under a "Checklist" sub point
let reportOnlyId=null;         // when set, the report covers this one card instead of the board
let reportBucketId=null;       // when set, the report covers this one bucket instead of the board
let reportPeekBucket=null;     // bucket report opened mid-peek — the view filters stay suspended for it, matching what was on screen
let reportFromMax=null;        // ...and closing it goes back to the maximised card it was opened from

// How many exchanges a section shows. The host walks the whole transcript either
// way, so a deeper setting costs no more to read — only more to send back.
// Zero is "Max": every exchange in the file, which the host bounds by size rather
// than by count. It sorts above every number, so depth comparisons go through
// exDepth rather than comparing the stored values directly.
const REPORT_COUNTS=[1,3,5,10,15,20,0];
function exDepth(n){ return n===0 ? Infinity : n; }
function exCountLabel(n){ return n===0 ? 'Max' : String(n); }
function reportCount(){ const n=store&&store.reportExchanges; return REPORT_COUNTS.includes(n)?n:1; }
function setReportCount(v){
  const n=REPORT_COUNTS.includes(+v)?+v:1;
  if(n===reportCount()) return;
  store.reportExchanges=n; save();
  // A section already read at least this deep just shows fewer of what it has; a
  // shallower one is dropped so it reads again. The in-flight read is left alone —
  // dropping it would strand the queue — and re-checks its own depth on arrival.
  Object.keys(reportEx).forEach(id=>{
    if(id===reportInFlight) return;
    if(exDepth(reportEx[id].count)<exDepth(n)) delete reportEx[id];
  });
  renderReport();                                  // rebuilt from state, expansions intact
  reportShown.forEach(id=>{ requestReportEx(id); paintReportEx(id); });
}

// With no argument this reports on the board; with a card id it reports on that
// one session — same window, same depth setting, one row. A bucket id instead
// scopes it to that column: the cards the bucket is currently showing.
function openReport(onlyId, bucketId){
  if(!store) return;
  // Opened from the maximised card? Then closing the report belongs back there,
  // not on the board — you never left that card.
  reportFromMax = (onlyId && maxId===onlyId) ? onlyId : null;
  closeBranchReport();               // its peer — same footprint, only one at a time
  if(maxId!==null) closeCardMax();   // both are full-window views; only one at a time
  reportOnlyId = onlyId || null;
  reportBucketId = onlyId ? null : (bucketId || null);
  // Opened while this bucket is peeked (count-badge press-and-hold, including the
  // post-release countdown)? The report covers what the peek shows — every live
  // card — and the snapshot keeps it that way even if the countdown expires while
  // the report is open.
  reportPeekBucket = (reportBucketId && peek.bucket===reportBucketId) ? reportBucketId : null;
  reportOpen=true;
  reportShown.clear();
  reportRespIds=[];
  resetReportQueue();
  for(const k in reportEx) delete reportEx[k];
  renderReport();
  // Asking to report on one session IS asking to read it, so it opens unfolded.
  if(reportOnlyId && reportRespIds.length){
    toggleReportEx(reportOnlyId);
    updateReportAllBtn();
  }
}
function closeReport(){
  if(!reportOpen) return;
  reportOpen=false;
  resetReportQueue();
  const back=reportFromMax;
  reportFromMax=null; reportOnlyId=null; reportBucketId=null; reportPeekBucket=null;
  const ov=document.getElementById('reportOverlay');
  if(ov){ ov.style.display='none'; ov.innerHTML=''; }
  flushPending();                    // the report was pausing auto-refresh; catch up now
  render();
  if(back) openCardMax(back);        // straight back to the card it was opened from
}
// The same working set the screen draws, flattened. Deleted cards are out, hidden
// cards are in only while the Hidden panel is open, and the tag / day / recent-open
// filters and the search box all apply — exactly as in renderNow, because that's
// what "report on the selected filter" means.
function reportItems(){
  // Scoped to one card: the board's filters have nothing to say about it, and a
  // hidden card qualifies too — the maximised view opens from the Hidden panel.
  if(reportOnlyId){
    const s=allItems().find(x=>x.id===reportOnlyId);
    return (s && !cardOf(s.id).deleted) ? [s] : [];
  }
  const q=(document.getElementById('search').value||'').toLowerCase();
  const visible=allItems().filter(s=>{
    const c=cardOf(s.id);
    if(c.deleted) return false;
    // Hidden cards join the board report while the Hidden panel is open on its
    // Hidden view — the panel is part of "what the screen is showing", the same rule
    // the tag-chip and day-filter counts follow. A bucket report never takes them: the
    // column it reports on doesn't draw hidden cards, panel or no panel. (The Gone
    // views' cards never join: there's no transcript to report on.)
    if(c.hidden && !(hiddenCardsShown() && !reportBucketId)) return false;
    // Scoped to one bucket: same filters, just this column's cards.
    if(reportBucketId && c.bucket!==reportBucketId) return false;
    // Mid-peek bucket report: the peek suspends the view filters on the board, so
    // the report suspends them too — every live card in the column rides along.
    if(reportPeekBucket) return true;
    return passesBoardFilters(s,c,q);
  });
  // Claude / Last-edited order is a timestamp, which compares across the whole
  // board, so the report is one flat run. "User" order isn't — it's a position
  // within one bucket — so that mode walks the buckets in board order and sorts
  // inside each, which is the reading order the board itself has.
  if((store.sortMode||'claude')!=='user') return sortCards(visible);
  ensureUserOrder();
  if(reportBucketId) return sortCards(visible);   // one bucket — its user order stands alone
  const out=[];
  stackGroups().forEach(g=>g.buckets.forEach(b=>{
    out.push(...sortCards(visible.filter(s=>cardOf(s.id).bucket===b.id)));
  }));
  return out;
}
function bucketName(id){ const b=store.buckets.find(x=>x.id===id); return b ? b.name : ''; }
// The report as a Markdown document: the same grouping as the copy text (hidden
// cards gathered last), each card a heading that resumes the session, its meta
// line, tags and status note, and — for the sections that have been read — the
// exchanges exactly as the pull button would write them. Pure: it reads state and
// returns a string, so it can be tested without a window.
function reportMarkdown(list, {fullNotes=false, heading=null}={}){
  const out=[`# ${heading||'Report'} — ${fullTimestamp(new Date().toISOString())}`, ''];
  const metaEl=document.querySelector('#reportOverlay .report-meta');
  if(!heading && metaEl && metaEl.textContent) out.push(`_${metaEl.textContent}_`, '');
  const groups=[];
  list.forEach(s=>{ const c=cardOf(s.id); const bn=c.hidden ? 'Hidden/Closed' : (bucketName(c.bucket)||'(no bucket)');
    let g=groups.find(x=>x.name===bn); if(!g){ g={name:bn, items:[]}; groups.push(g); } g.items.push(s); });
  const hi=groups.findIndex(g=>g.name==='Hidden/Closed'); if(hi>=0) groups.push(groups.splice(hi,1)[0]);
  groups.forEach(g=>{
    out.push(`## ${g.name}`, '');
    g.items.forEach(s=>{
      const c=cardOf(s.id), nonClaude=!!c.nonClaude;
      out.push(nonClaude || s.orphan ? `### ${s.title}` : `### [${s.title}](vscode://anthropic.claude-code/open?session=${s.id})`);   // an orphan has nothing to open
      const meta=[];
      if(!nonClaude && s.firstActivityUtc) meta.push('Session created: '+formatCreated(s.firstActivityUtc));
      if(!nonClaude && s.latestActivityUtc) meta.push('Claude last timestamp: '+fullTimestamp(s.latestActivityUtc));
      if(c.lastEditedUtc) meta.push('Card last edited: '+fullTimestamp(c.lastEditedUtc));
      if(!nonClaude && s.usage) meta.push(usageLine(s.usage));
      if(meta.length) out.push('', `_${meta.join(' · ')}_`);
      if(c.tags && c.tags.length) out.push('', 'Tags: '+c.tags.map(t=>'`'+t+'`').join(' '));
      out.push('', c.description ? c.description : '_No status note_');
      // The report doesn't carry the summary notes, so the checklists in them are
      // lifted out on their own. A card export has the notes whole, boxes and all.
      const cl=!fullNotes && checklistOf(s.id);
      if(cl){
        out.push('', '#### Checklist');
        cl.lists.forEach(list=>{
          out.push('');
          list.forEach(t=>out.push(`${'  '.repeat(t.depth)}- [${t.done?'x':' '}] ${t.text}`));
        });
      }
      if(fullNotes && c.notes) out.push('', '#### Summary notes', '', c.notes);
      if(!nonClaude && !fullNotes){
        const r=reportEx[s.id];
        if(reportShown.has(s.id) && r && r.state==='ok') (r.exchanges||[]).slice(0, exDepth(reportCount())).forEach(x=>out.push('', exchangeBlock(x,'Exported')));
        else if(reportShown.has(s.id) && r && r.state==='none') out.push('', '_No exchanges — the transcript holds no conversation._');
        else out.push('', '_(conversation not loaded)_');
      }
      out.push('');
    });
  });
  return out.join('\n');
}
function exportName(prefix){ const d=new Date(), p=n=>String(n).padStart(2,'0'); return `${prefix}-${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.md`; }
function exportReport(){ send(MSG.saveTextFile, {suggestedName: exportName('CSO-report'), text: reportMarkdown(reportItems())}); }
function exportCard(id){
  const s=findItem(id); if(!s) return;   // an orphan's card exports too, from the maximised view
  send(MSG.saveTextFile, {suggestedName: exportName('CSO-card'), text: reportMarkdown([s], {fullNotes:true, heading:s.title})});
}
// Built entirely from state — expanded sections and anything already read are
// honoured — so it can be called again to redraw (a depth change does exactly that).
function renderReport(){
  const ov=document.getElementById('reportOverlay');
  if(!ov) return;
  if(!reportOpen){ ov.style.display='none'; ov.innerHTML=''; return; }
  const list=reportItems();
  reportRespIds=list.filter(s=>!cardOf(s.id).nonClaude).map(s=>s.id);
  // What the head's copy buttons hand over: each bucket a dot point, its cards
  // indented beneath it, buckets in the order the report first meets them. Built
  // here so it always matches exactly what the report shows. The second variant
  // adds the status note, one sub point per line of it; the third adds the card's
  // checklist items too, under a "Checklist" sub point of their own.
  const copyGroups=[];
  list.forEach(s=>{
    // Hidden cards leave their bucket for the copy text: on the board they're not
    // in any column, and a standup report reads better with the closed work
    // gathered under one heading at the end.
    const bn=cardOf(s.id).hidden ? 'Hidden/Closed' : bucketName(cardOf(s.id).bucket);
    let g=copyGroups.find(x=>x.name===bn);
    if(!g){ g={name:bn, items:[]}; copyGroups.push(g); }
    g.items.push(s);
  });
  const hiddenGroupIx=copyGroups.findIndex(g=>g.name==='Hidden/Closed');
  if(hiddenGroupIx>=0) copyGroups.push(copyGroups.splice(hiddenGroupIx,1)[0]);
  const buildCopy=(withNotes, withChecklist)=>copyGroups.map(g=>{
    const lines=[];
    if(g.name) lines.push('• '+g.name);
    const ind=g.name?'\t':'';        // a card with no bucket sits at the top level
    g.items.forEach(s=>{
      lines.push(ind+'• '+s.title);
      if(withNotes) (cardOf(s.id).description||'').split(/\r\n|\r|\n/)
        .map(t=>t.trim()).filter(Boolean)
        .forEach(t=>lines.push(ind+'\t• '+t));
      // Every list in the notes under the one point, nested items a level deeper,
      // each marked done or not with the badge tooltip's pair of boxes.
      const cl=withChecklist && checklistOf(s.id);
      if(cl){
        lines.push(ind+'\t• Checklist');
        cl.lists.flat().forEach(t=>lines.push(ind+'\t\t'+'\t'.repeat(t.depth)+'• '+(t.done?'☑️ ':'⬜ ')+t.text));
      }
    });
    return lines.join('\n');
  }).join('\n');
  reportCopyText=buildCopy(false, false);
  reportCopyNotesText=buildCopy(true, false);
  reportCopyChecklistText=buildCopy(true, true);
  const mode=store.sortMode||'claude';
  const modeLbl={claude:'Claude timestamp', edited:'last edited', tokens:'output tokens', user:'user order'}[mode]||mode;
  const dirLbl = mode==='user' ? '' : ', '+((store.sortDir||'desc')==='asc' ? 'oldest first' : 'newest first');
  const filterLbl = reportPeekBucket
    ? 'filters suspended by the count-badge peek — every live card in the bucket'
    : anyFilterActive()
      ? 'filtered by '+esc(describeFilters(snapshotFilters()))
      : 'no filters active — every card on the board';
  // Hidden cards ride along only in the board report, and only while the panel is
  // open (see reportItems) — the head says so, so the count doesn't look wrong.
  const hiddenIn = (!reportOnlyId && !reportBucketId && hiddenCardsShown())
    ? list.filter(s=>cardOf(s.id).hidden).length : 0;
  const hiddenLbl = hiddenIn ? ` (${hiddenIn} hidden — the Hidden panel is open)` : '';
  const metaLbl = reportOnlyId
    ? 'One session — the board’s filters and sort don’t apply here'
    : `${reportBucketId?'Bucket “'+esc(bucketName(reportBucketId))+'” · ':''}${list.length} card${list.length===1?'':'s'}${hiddenLbl} · ${filterLbl} · sorted by ${esc(modeLbl)}${dirLbl}`;
  let h='<div class="report">';
  h+='<div class="report-head"><div class="report-headtext">';
  h+='<strong><svg class="ic" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="14" y2="17"/></svg>Report';
  // Copy every heading at once, grouped under their buckets as a dot-point list —
  // plain, with each card's status note as sub points, or with its checklist as well.
  h+=`<button id="rep-copyall" class="iconbtn-card" title="Copy all headings to the clipboard as dot points, grouped by bucket"${list.length?'':' disabled'}><svg class="ic" viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>`;
  h+=`<button id="rep-copyall-notes" class="iconbtn-card" title="Copy all headings grouped by bucket, with each card's status note as sub points"${list.length?'':' disabled'}><svg class="ic" viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/><line x1="12" y1="13" x2="17" y2="13"/><line x1="12" y1="16" x2="17" y2="16"/></svg></button>`;
  h+=`<button id="rep-copyall-checklist" class="iconbtn-card" title="Copy all headings grouped by bucket, with each card's status note and its checklist items as sub points"${list.length?'':' disabled'}><svg class="ic" viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/><polyline points="11.5 14.5 13.5 16.5 17.5 12.5"/></svg></button>`;
  h+=iconBtn(`id="rep-export" title="Export this report as a Markdown file — headings, notes, checklists, tags and every expanded conversation" aria-label="Export report"${list.length?'':' disabled'}`, 'download');
  h+='</strong>';
  h+=`<div class="report-meta">${metaLbl}</div>`;
  h+='</div>';
  h+='<button id="rep-close" class="iconbtn-card" title="Back to the board (Esc)" style="font-size:15px;">✕</button>';
  h+='</div>';
  h+='<div class="report-body">';
  if(!list.length) h+= reportOnlyId
    ? '<div class="md-empty">That card is no longer on the board.</div>'
    : reportBucketId
      ? '<div class="md-empty">Nothing showing in this bucket — it may be empty, or the current filters hide all of its cards.</div>'
      : '<div class="md-empty">No cards match the current filters — clear or widen them and open the report again.</div>';
  // A list of one needs no numbering.
  list.forEach((s,i)=>h+=reportItemHtml(s, reportOnlyId ? 0 : i+1));
  h+='<div class="rep-runway" aria-hidden="true"></div>';   // see reportScrollTo
  h+='</div>';
  h+='<div class="report-foot">';
  if(!reportOnlyId) h+='<button id="rep-all" onclick="toggleReportAll()">Expand all</button>';
  h+=`<label class="rep-countctl" title="How much of each conversation a section shows. Finding the tail means walking the whole transcript either way, so a deeper setting costs the host the same read — it only changes how much comes back. Max is every exchange in the file, trimmed from the oldest end if the whole conversation won't fit in one reply; the section says how many were left out when that happens.">Show <select id="rep-count" onchange="setReportCount(this.value)">${REPORT_COUNTS.map(n=>`<option value="${n}"${n===reportCount()?' selected':''}>${exCountLabel(n)}</option>`).join('')}</select> per session</label>`;
  // With one session there is no previous or next one, so the double chevrons
  // are its top and bottom instead.
  const one=list.length<=1;
  h+='<div class="rep-nav" title="Move through the report — single chevrons step one exchange, double chevrons one session. An exchange lands with its “You asked” at the top; only unfolded sections have exchanges to stop at.">';
  h+=`<button id="rep-sprev" onclick="stepReportSession(-1)" title="${one?'Top of the session':'Previous session — from partway down one, its own top first'}"><svg class="ic" viewBox="0 0 24 24"><polyline points="5 17 12 10 19 17"/><polyline points="5 10 12 3 19 10"/></svg></button>`;
  h+='<button id="rep-xprev" onclick="stepReportExchange(-1)" title="Previous exchange"><svg class="ic" viewBox="0 0 24 24"><polyline points="5 15 12 8 19 15"/></svg></button>';
  h+='<button id="rep-xnext" onclick="stepReportExchange(1)" title="Next exchange"><svg class="ic" viewBox="0 0 24 24"><polyline points="5 9 12 16 19 9"/></svg></button>';
  h+=`<button id="rep-snext" onclick="stepReportSession(1)" title="${one?'Bottom of the session':'Next session — past the last one, the bottom of the report'}"><svg class="ic" viewBox="0 0 24 24"><polyline points="5 7 12 14 19 7"/><polyline points="5 14 12 21 19 14"/></svg></button>`;
  h+='</div>';
  h+='<span id="rep-progress" class="rep-sub" style="margin:0;"></span>';
  const tot=sumUsage(list);
  if(tot) h+=`<span class="rep-sub" style="margin:0 0 0 auto;" title="${esc(usageTooltip(tot))}">${esc(usageLine(tot))} across ${list.filter(s=>s.usage).length} session${list.filter(s=>s.usage).length===1?'':'s'}</span>`;
  h+='<span id="rep-msg" class="rep-sub" style="margin:0;"></span>';
  h+='<span class="spacer"></span>';
  h+='<button id="rep-closebtn" title="Back to the board (Esc)">Close</button>';
  h+='</div>';
  h+='</div>';
  ov.innerHTML=h;
  ov.style.display='flex';
  wireReport(ov);
}
// The disclosure's caret, shared: the label is rewritten in place once a section
// has been read, so both places that draw the button need the same markup.
const REP_CARET='<svg class="ic caret" viewBox="0 0 24 24"><polyline points="9 5 16 12 9 19"/></svg>';
// What the fold is offering, before anything has been read. A count can't go here:
// knowing how many exchanges a session holds means walking its transcript, which is
// the exact work the fold exists to put off until you ask for it.
function exLabel(n){ return n===0 ? 'Every exchange' : n===1 ? 'Last exchange' : 'Last '+n+' exchanges'; }
// ...and what it says afterwards, when the numbers are known and cost nothing. Read
// once, the label stops describing the setting and starts describing the session —
// and it keeps saying so after you fold it away again.
function exToggleLabel(id){
  const want=reportCount();
  const r=reportEx[id];
  if(!r || r.state==='loading') return exLabel(want);
  if(r.state==='none') return 'No exchanges';
  const shown=Math.min((r.exchanges||[]).length, exDepth(want));
  const omitted=r.omitted||0;
  if(!shown) return 'No exchanges';
  // Something was left out, so the label has to say what of what rather than "all".
  // On Max the total is the whole conversation; on a number it's what you asked for.
  if(omitted) return `${shown} of ${shown+omitted} exchanges`;
  if(shown===1) return want===1 ? 'Last exchange' : '1 exchange';
  // Fewer than asked for and nothing omitted means the conversation simply ends
  // there — so this is all of it, whether Max asked or a number did.
  return (want===0 || shown<want) ? `All ${shown} exchanges` : exLabel(want);
}
function reportItemHtml(s, n){
  const c=cardOf(s.id);
  const nonClaude=!!c.nonClaude;
  // The title goes where "Find in files" sends you from a result heading: straight
  // into the session, resumed in VS Code. An item has no session to resume.
  const title = nonClaude
    ? `<span class="rep-title plain" title="Non-Claude item — there is no session to resume">${esc(s.title)}</span>`
    : `<span class="rep-title" data-report-open="${esc(s.id)}" title="Resume this session in VS Code. Session ID ${esc(s.id)}">${esc(s.title)}</span>`;
  const sub=[];
  const bn=bucketName(c.bucket); if(bn) sub.push(esc(bn));
  if(nonClaude) sub.push(isAwaiting(s.id) ? 'Waiting for the new session…' : 'NON-Claude item');
  else if(s.latestActivityUtc) sub.push('Claude last timestamp: '+esc(formatActivity(s.latestActivityUtc)));
  if(c.lastEditedUtc) sub.push('Card last edited: '+esc(formatEdited(c.lastEditedUtc)));
  if(c.hidden) sub.push(c.hiddenUtc ? 'Hidden: '+esc(formatEdited(c.hiddenUtc)) : 'Hidden');
  // The same tiny title-copy the cards carry — this one hands over just the heading.
  const copyBtn=`<button data-copy-title="${esc(s.title)}" title="Copy this heading to clipboard" class="iconbtn-card copy-title-btn"><svg class="ic" viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>`;
  // ...and the cards' maximise arrows, sized to match — this one layers the card's
  // full-window view over the report; closing it comes back here.
  const maxBtn=`<button data-report-max="${esc(s.id)}" title="Open this card in the maximised view — Esc comes back to the report" class="iconbtn-card copy-title-btn"><svg class="ic" viewBox="0 0 24 24"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg></button>`;
  let h=`<div class="rep-item" data-report-item="${esc(s.id)}">`;
  h+=`<div>${n ? `<span class="rep-num">${n}.</span>` : ''}${title}${copyBtn}${maxBtn}</div>`;
  if(sub.length) h+=`<div class="rep-sub">${sub.join(' · ')}</div>`;
  // Status note: the card's own read-only face — linkified plain text, not
  // Markdown, exactly as the board card and the maximised card show it.
  h+= c.description
    ? `<div class="rep-desc" title="Ctrl+click a link to open it">${linkify(esc(c.description))}</div>`
    : '<div class="rep-desc placeholder">No status note</div>';
  h+='<div class="chips">';
  if(c.tags.length){
    c.tags.forEach(t=>{
      h+=`<span class="chip">${esc(t)}</span>`;
    });
  } else {
    h+='<span class="rep-sub" style="margin:0;">No tags</span>';
  }
  h+='</div>';
  // The conversation tail, folded away and only read off disk when it's unfolded:
  // the host walks the whole .jsonl to find it, so a report over a hundred sessions
  // must not touch a hundred transcripts just to draw itself. Items have no
  // transcript, so they don't get a section.
  if(!nonClaude){
    const open=reportShown.has(s.id);
    h+='<div class="rep-resp">';
    h+=`<button class="rep-toggle${open?' open':''}" data-report-toggle="${esc(s.id)}" title="Show the end of this conversation — your prompt and Claude's reply, rendered as Markdown">${REP_CARET}${esc(exToggleLabel(s.id))}</button>`;
    h+=`<div class="rep-respbody" data-report-resp="${esc(s.id)}"${open?'':' hidden'}>${open?reportExHtml(s.id):''}</div>`;
    h+='</div>';
  }
  h+='</div>';
  return h;
}
// A prompt as the report shows it: the plain text you typed, linkified — plus any
// screenshots that came with it, which the reader wrote in as Markdown image
// references. The text around them is NOT rendered as Markdown and shouldn't be (a
// # you typed is a #, not a heading), so the references are lifted out by hand
// rather than by handing the whole prompt to mdToHtml: everything between them is
// linkified exactly as before, and only the images become pictures. A reference
// that doesn't resolve to a cached image is left in the text, where linkify makes
// its path clickable — which is still better than nothing to go on.
function promptHtml(text){
  const s=esc(String(text||''));
  let out='', last=0, m;
  MD_IMAGE.lastIndex=0;
  while((m=MD_IMAGE.exec(s))!==null){
    const html=imgHtml(unesc(m[1]), unesc(m[2]));
    if(!html) continue;
    out+=linkify(s.slice(last,m.index))+html;
    last=m.index+m[0].length;
  }
  return out+linkify(s.slice(last));
}
// One exchange: what you asked, then everything Claude said before you spoke again.
// The prompt is plain text you typed, so it's linkified rather than rendered — the
// same treatment the status note gets, plus the screenshots that came with it (see
// promptHtml). The reply IS Markdown, and is rendered.
function exchangeHtml(x, i, id){
  const head=[i===0 ? 'Latest' : i+' exchange'+(i>1?'s':'')+' earlier'];
  const when=x.replyTimestampUtc||x.promptTimestampUtc;
  if(when) head.push(esc(formatEdited(when)));
  // Three things you can do with the exchange you're reading, all working off text
  // this section already holds — none of them goes back to the transcript. The pull
  // is the maximised card's "Pull last exchange", offered on any exchange in the list
  // rather than only the newest; the other two put the same block on the clipboard,
  // with its markup or without it.
  const act=(what,label,title)=>
    `<button class="rep-xact" data-report-x="${what}" data-report-xid="${esc(id)}" data-report-xix="${i}" title="${title}">${label}</button>`;
  const acts=[
    act('pull','Pull this exchange into the summary notes',
        "Add this exchange — your prompt and Claude's reply — to the top of this card's summary notes"),
    act('md','Copy as Markdown',
        'Copy this exchange to the clipboard as Markdown, with the ## and ** still in it'),
    act('txt','Copy as plaintext',
        'Copy this exchange to the clipboard with the Markdown taken off — for pasting somewhere that would show the markers'),
  ].join('');
  let h=`<div class="rep-x"><div class="rep-xhead"><span>${head.join(' · ')}</span><span class="rep-xacts">${acts}</span></div>`;
  if(x.prompt){
    h+=`<div class="rep-plabel">You asked${x.promptTruncated?' · capped at 20,000 characters':''}</div>`;
    h+=`<div class="rep-ptext" title="Ctrl+click a link to open it">${promptHtml(x.prompt)}</div>`;
  }
  const turns=x.replyTurns>1 ? ' · '+x.replyTurns+' turns' : '';
  h+=`<div class="rep-plabel">Claude replied${turns}${x.replyTruncated?' · capped at 100,000 characters':''}</div>`;
  h+= x.reply
    ? `<div class="md">${mdToHtml(x.reply)}</div>`
    : '<div class="md-empty">No reply yet — this prompt is the last thing in the transcript.</div>';
  h+='</div>';
  return h;
}
// The body of one section, in whichever of its three states it is.
function reportExHtml(id){
  const r=reportEx[id];
  if(!r || r.state==='loading') return '<div class="md-empty">Reading the transcript…</div>';
  if(r.state==='none') return '<div class="md-empty">Nothing to show — the transcript holds no conversation.</div>';
  const list=(r.exchanges||[]).slice(0, exDepth(reportCount()));   // read deeper than asked → just show fewer
  let h=list.map((x,i)=>exchangeHtml(x,i,id)).join('');
  if(r.omitted && list.length>=r.exchanges.length) h+=`<div class="md-empty">${omittedNote(r, id)}</div>`;
  return h;
}
// Why the oldest exchanges aren't here, naming the ceiling the host used. A section
// in a report on many sessions has the low one, so it points at the card's own
// report, which has room for nearly every conversation whole.
function omittedNote(r, id){
  const n=r.omitted;
  const what=`${n} older exchange${n===1?'':'s'} not shown`;
  const cap=r.maxChars ? `${r.maxChars.toLocaleString('en')} characters` : 'a set amount';
  return reportOnlyId===id
    ? `${what} — a report shows at most ${cap} of a session.`
    : `${what} — a report on several sessions shows at most ${cap} of each. This card's own report (⋯ → Report on this session) shows far more.`;
}
function paintReportEx(id){
  const ov=document.getElementById('reportOverlay');
  const body=ov && ov.querySelector('[data-report-resp="'+CSS.escape(id)+'"]');
  if(body) body.innerHTML=reportExHtml(id);
  // The heading is part of what the read tells us, so it repaints with the body.
  const btn=ov && ov.querySelector('[data-report-toggle="'+CSS.escape(id)+'"]');
  if(btn) btn.innerHTML=REP_CARET+esc(exToggleLabel(id));
  updateReportNav();                 // exchanges arrived (or went) — the stops moved
}
function toggleReportEx(id){
  const ov=document.getElementById('reportOverlay'); if(!ov) return;
  const body=ov.querySelector('[data-report-resp="'+CSS.escape(id)+'"]');
  const btn=ov.querySelector('[data-report-toggle="'+CSS.escape(id)+'"]');
  if(!body || !btn) return;
  if(reportShown.has(id)){
    reportShown.delete(id); btn.classList.remove('open'); body.hidden=true;
    updateReportNav();
    return;
  }
  reportShown.add(id); btn.classList.add('open'); body.hidden=false;
  requestReportEx(id);
  paintReportEx(id);
}
// One transcript read at a time. Each read walks a whole .jsonl on the host's UI
// thread, so firing "Expand all" as a burst of a hundred messages would stall the
// app; queued one-deep it stays responsive and the footer can say how far it has got.
const reportQueue=[];
let reportInFlight=null;
function resetReportQueue(){ reportQueue.length=0; reportInFlight=null; }
function requestReportEx(id){
  const want=reportCount();
  const r=reportEx[id];
  if(r && exDepth(r.count)>=exDepth(want)) return;   // already read, or being read, at least this deep
  reportEx[id]={state:'loading', count:want};
  if(!reportQueue.includes(id)) reportQueue.push(id);
  pumpReportQueue();
}
function pumpReportQueue(){
  while(reportInFlight===null && reportQueue.length){
    const id=reportQueue.shift();
    const r=reportEx[id];
    if(!r || r.state!=='loading') continue;   // dropped, or already read this deep
    reportInFlight=id;
    // A report on this one session may have far more of it than a section among
    // many, where Expand all multiplies whatever each one holds.
    send(MSG.getExchanges,{id, count:r.count, oneSession:reportOnlyId===id});
  }
  updateReportProgress();
}
function updateReportProgress(){
  const el=document.getElementById('rep-progress'); if(!el) return;
  const queued=reportQueue.filter(id=>reportEx[id] && reportEx[id].state==='loading').length;
  const left=queued + (reportInFlight!==null ? 1 : 0);
  el.textContent = left ? `Reading ${left} transcript${left===1?'':'s'}…` : '';
}
// Reply to a section's read. Cached and painted where it sits. A pull comes back
// through the same message and is peeled off first: it writes into a card's notes
// and never joins the queue or the cache.
function onExchanges(p){
  if(!p) return;
  // A pull asked for this one, not the report — it writes into a card's notes and
  // has nothing to do with the queue or the cache.
  if(p.tag==='pull'){ onPulledExchange(p); return; }
  // ?? and not ||: Max is stored as 0, and a falsy-zero fallback here would record
  // the read as depth 1, leave it looking shallower than what's on screen, and send
  // the section round again on every reply — a transcript read that never settles.
  const at=(reportEx[p.id] && reportEx[p.id].count) ?? 1;
  reportEx[p.id] = p.found
    ? {state:'ok', count:at, exchanges:p.exchanges||[], omitted:p.omitted||0, maxChars:p.maxChars||0}
    : {state:'none', count:at};
  if(reportInFlight===p.id) reportInFlight=null;
  // The depth went up while this read was in flight — go round again at the new one.
  if(reportShown.has(p.id) && exDepth(at)<exDepth(reportCount())){ delete reportEx[p.id]; requestReportEx(p.id); }
  paintReportEx(p.id);
  pumpReportQueue();
}
function toggleReportAll(){
  const ids=reportRespIds;
  const allOpen = ids.length>0 && ids.every(id=>reportShown.has(id));
  ids.forEach(id=>{ if(allOpen === reportShown.has(id)) toggleReportEx(id); });
  updateReportAllBtn();
}
function updateReportAllBtn(){
  const b=document.getElementById('rep-all'); if(!b) return;
  const ids=reportRespIds;
  const allOpen = ids.length>0 && ids.every(id=>reportShown.has(id));
  b.disabled=!ids.length;
  b.textContent = allOpen ? 'Collapse all' : 'Expand all';
  b.title = !ids.length ? 'No sessions in this report have a transcript to read'
          : allOpen     ? 'Fold every conversation away'
          :               'Open every section — each one reads that session’s transcript, so this takes a moment on a long list';
}
// The report's own status line — set without a re-render, so it survives until the
// next one. Twin of the maximised card's mxMsg.
function repMsg(text){
  const el=document.getElementById('rep-msg');
  if(el) el.textContent=text||'';
}
// The three exchange-heading actions. Each one takes the exchange the heading sits
// on — already in hand, so none of them reads the transcript again — and none of
// them changes anything on screen, so each says what it did on the button for a
// moment as well as on the report's status line.
function reportExAction(btn){
  const what=btn.getAttribute('data-report-x');
  const id=btn.getAttribute('data-report-xid');
  const r=reportEx[id];
  const x=r && r.state==='ok' && (r.exchanges||[])[+btn.getAttribute('data-report-xix')];
  if(!x){ repMsg('That exchange is no longer loaded — fold the section away and open it again.'); return; }

  if(what==='pull'){
    const n=insertExchangeIntoNotes(id,x);
    flashAct(btn,'Pulled into the summary notes ✓');
    repMsg(pullMsg(n,x));
    return;
  }
  const md=what==='txt';
  const text=md ? mdToPlain(exchangeBlock(x,'Copied')) : exchangeBlock(x,'Copied');
  copyText(text);
  flashAct(btn, md ? 'Copied as plaintext ✓' : 'Copied as Markdown ✓');
  repMsg(`Copied ${text.length.toLocaleString()} characters to the clipboard${md ? ', with the Markdown taken off' : ' as Markdown'}.`);
}
// Say it on the button itself and put it back. The width changes as the label does,
// which is the point: the row is quiet until something happens in it.
function flashAct(btn,said){
  const was=btn.textContent;
  btn.textContent=said;
  btn.classList.add('done');
  setTimeout(()=>{ btn.textContent=was; btn.classList.remove('done'); }, 1600);
}
function wireReport(ov){
  document.getElementById('rep-close').onclick=()=>closeReport();
  document.getElementById('rep-closebtn').onclick=()=>closeReport();
  // Same gesture as a Find-in-files result heading, and the same bookkeeping: the
  // resume is recorded so the <n/> badges and the recent-open filter stay honest.
  ov.querySelectorAll('[data-report-open]').forEach(t=>t.onclick=()=>{
    const id=t.getAttribute('data-report-open');
    recordVsCodeOpen(id); save();
    send(MSG.openVsCode,{id});
  });
  ov.querySelectorAll('[data-report-toggle]').forEach(b=>b.onclick=()=>{
    toggleReportEx(b.getAttribute('data-report-toggle'));
    updateReportAllBtn();
  });
  // Hand the card to the full-window view, layered over the report — Escape or
  // the card's minimise button comes straight back here.
  ov.querySelectorAll('[data-report-max]').forEach(b=>b.onclick=()=>openCardMax(b.getAttribute('data-report-max'), true));
  const repCopy=copyFlash;
  const copyAll=document.getElementById('rep-copyall');
  if(copyAll) copyAll.onclick=()=>repCopy(reportCopyText, copyAll);
  const copyAllNotes=document.getElementById('rep-copyall-notes');
  if(copyAllNotes) copyAllNotes.onclick=()=>repCopy(reportCopyNotesText, copyAllNotes);
  const copyAllChecklist=document.getElementById('rep-copyall-checklist');
  if(copyAllChecklist) copyAllChecklist.onclick=()=>repCopy(reportCopyChecklistText, copyAllChecklist);
  const exp=document.getElementById('rep-export');
  if(exp) exp.onclick=()=>exportReport();
  ov.querySelectorAll('[data-copy-title]').forEach(b=>b.onclick=()=>repCopy(b.getAttribute('data-copy-title'), b));
  // The pull buttons are wired by delegation rather than one by one: a section's
  // body is repainted whenever its read lands or the depth changes, which would
  // strand a handler bound to a button inside it. The scrolling body is rebuilt on
  // every renderReport, so assigning onclick here can't stack up duplicates.
  const rb=ov.querySelector('.report-body');
  if(rb) rb.onclick=ev=>{
    const b=ev.target.closest && ev.target.closest('[data-report-x]');
    if(b) reportExAction(b);
  };
  if(rb) rb.onscroll=onReportScroll;
  updateReportAllBtn();
  updateReportProgress();
  updateReportNav();
}

// ---- moving through the report ----
// The board pager's « ‹ › » turned on its side, in the footer: the single chevrons
// step one exchange, the double ones one session. Like the board's, every distance
// is measured off live rects at the press, so a section that has just unfolded, a
// screenshot that has just loaded or a zoom change needs no bookkeeping. Only what
// is showing counts: a folded section's exchanges aren't stops.
//
// An exchange lands with its heading just under the top edge and "You asked" right
// below it, so the prompt is the first thing you read. A session lands with its
// title where the first one sits when the report opens.
const REP_X_GAP=6;   // above an exchange's heading — keeps the dashed rule over it out of view

function reportBody(){ const ov=document.getElementById('reportOverlay'); return ov && ov.querySelector('.report-body'); }
// Where scrollTop has to be for each match to sit `gap` below the body's top edge,
// top to bottom. A folded section's exchanges have no box, so they drop out.
function reportStops(b, sel, gap){
  const base=b.getBoundingClientRect().top - b.scrollTop;
  return [...b.querySelectorAll(sel)].map(e=>e.getBoundingClientRect()).filter(r=>r.height)
    .map(r=>Math.max(0, Math.round(r.top - base - gap)));
}
// A session's gap is the body's own top padding, so the first one lands exactly
// where it sat when the report opened, at scrollTop 0.
function reportSessionStops(b){ return reportStops(b, '.rep-item', parseFloat(getComputedStyle(b).paddingTop)||0); }
// How far the body scrolls on its content alone — the runway left out.
function reportScrollMax(b){
  const rw=b.querySelector('.rep-runway');
  return Math.max(0, b.scrollHeight - (rw ? rw.offsetHeight : 0) - b.clientHeight);
}
// The runway is room under the last card. Without it the oldest exchanges, the ones
// at the bottom, could never reach the top: the body stops scrolling as soon as its
// end meets the bottom edge. It's sized at each press to exactly what that press
// needs (nothing, mostly), and folded away again once you have scrolled up clear of
// it, so it's never blank space you didn't ask for. Instant, not smooth, for the
// board pager's reason: a held or repeated press stays one-to-one with stops.
function reportScrollTo(b, y){
  const rw=b.querySelector('.rep-runway');
  if(rw) rw.style.height=Math.max(0, Math.ceil(y - reportScrollMax(b)))+'px';
  b.scrollTop=Math.max(0, Math.round(y));
  updateReportNav();
}
// One exchange per press: the next heading below where you are, or the last one
// above it.
function stepReportExchange(dir){
  const b=reportBody(); if(!b) return;
  const stops=reportStops(b, '.rep-xhead', REP_X_GAP), at=b.scrollTop;
  const to = dir>0 ? stops.find(y=>y>at+1) : [...stops].reverse().find(y=>y<at-1);
  if(to!==undefined) reportScrollTo(b, to);
}
// One session per press. Back from partway down a session goes to its own top
// first, the rule the board pager keeps for a part-shown column. Past the last one
// is the bottom of the report and before the first is the top, so on a report of
// one session that is all these do.
function stepReportSession(dir){
  const b=reportBody(); if(!b) return;
  const stops=reportSessionStops(b), at=b.scrollTop;
  const to = dir>0 ? stops.find(y=>y>at+1) : [...stops].reverse().find(y=>y<at-1);
  reportScrollTo(b, to!==undefined ? to : dir>0 ? reportScrollMax(b) : 0);
}
// Grey out what has nowhere to go, as the board pager does — measured once a frame
// at most, since a scroll fires far more often than that.
let reportNavFrame=0;
function onReportScroll(){
  const b=reportBody(); if(!b) return;
  const rw=b.querySelector('.rep-runway');
  // Scrolled up clear of the runway: it has done its job. It's below the view, so
  // folding it moves nothing.
  if(rw && rw.offsetHeight && rw.getBoundingClientRect().top>=b.getBoundingClientRect().bottom) rw.style.height='0px';
  if(!reportNavFrame) reportNavFrame=requestAnimationFrame(()=>{ reportNavFrame=0; updateReportNav(); });
}
function updateReportNav(){
  const b=reportBody(); if(!b) return;
  const at=b.scrollTop, xs=reportStops(b, '.rep-xhead', REP_X_GAP);
  const set=(id,on)=>{ const e=document.getElementById(id); if(e) e.disabled=!on; };
  set('rep-xprev', xs.some(y=>y<at-1));
  set('rep-xnext', xs.some(y=>y>at+1));
  set('rep-sprev', at>1);
  set('rep-snext', reportSessionStops(b).some(y=>y>at+1) || at<reportScrollMax(b)-1);
}

// ---- the branches & worktrees report ----
// The board's second report. The report reads what the cards SAY; this one reads
// what they have LEFT BEHIND — every branch a showing card committed on or
// created, and every worktree those commits landed in — grouped by the bucket the
// card sits in.
//
// It answers the question the board can't: the Done column is full, so what is
// still on disk because of it? Which is why it copies two ways. The first button
// hands over the list; the second hands over the git commands that would clear it,
// one line per deletion with the card and its bucket named on the line above, so
// the script can be read as a to-do list and edited down before it is run.
//
// A snapshot, like the report: built when it opens and left alone afterwards
// (auto-refresh pauses while it's up, see paused()), so the list can't reshuffle
// itself under a script you are halfway through reading.
let branchReportOpen=false;
let branchCopyText='';      // the list as dot points — the first copy button
let branchScriptText='';    // the delete script — the second
let brepRows=[];            // every row drawn, in draw order — what a branch click looks up
const treeErrShown=new Set();   // trees whose refusal this draw has already shown

// Which cards it covers. Not the report's rule but the *stale markers'* rule (see
// computeStaleMarkers), because this report claims to describe what is on the
// board right now: the current filters, hidden cards only while the Hidden panel
// is open, and — the difference that matters — nothing out of a collapsed bucket,
// since a collapsed column is a header bar that draws no cards at all.
function branchReportItems(){
  const q=(document.getElementById('search').value||'').toLowerCase();
  const collapsed=new Set(store.buckets.filter(b=>b.collapsed).map(b=>b.id));
  const only=branchHiddenOnly();
  const visible=allItems().filter(s=>{
    const c=cardOf(s.id);
    if(c.deleted) return false;
    // "Hidden only" picks the population outright; the collapsed-bucket rule has
    // nothing to say about a card that isn't in a column in the first place.
    if(only) return c.hidden && passesBoardFilters(s,c,q);
    if(c.hidden){ if(!hiddenCardsShown()) return false; }   // in the panel, and only while it's open on the Hidden view
    else if(collapsed.has(c.bucket)) return false;  // its column isn't drawing cards
    return passesBoardFilters(s,c,q);
  });
  if((store.sortMode||'claude')==='user') ensureUserOrder();
  return visible;
}
// How many cards a collapsed bucket is keeping out — for the head, so a short
// list never looks like a wrong one.
function branchReportCollapsedOut(){
  if(branchHiddenOnly()) return 0;   // no board card is in play, collapsed or not
  const collapsed=new Set(store.buckets.filter(b=>b.collapsed).map(b=>b.id));
  if(!collapsed.size) return 0;
  const q=(document.getElementById('search').value||'').toLowerCase();
  return allItems().filter(s=>{
    const c=cardOf(s.id);
    return !c.deleted && !c.hidden && collapsed.has(c.bucket) && passesBoardFilters(s,c,q);
  }).length;
}
// One card's rows, by the same rule, in the same order and carrying the same facts
// as the card's own git-trees button (shownBranches, newest first) — a row has to
// read the same whichever list you meet it in. A tree the session only read or ran
// things in contributes nothing: being in a folder was never a claim on what's in
// it, and it is certainly not grounds for a delete line.
function branchRowsOf(s){
  const rows=[];
  ((s&&s.trees)||[]).forEach(t=>shownBranches(t).forEach(b=>{
    const when=branchWhen(t,b);
    const at=when ? Date.parse(when.iso) : NaN;
    rows.push({branch:b, path:t.path, name:t.name, repo:repoNameOf(t), repoRoot:t.repoRoot||'',
               isWorktree:!!t.isWorktree, live:!!t.live, created:claimOf(t,b)==='created',
               records:t.records||0, when, at:isNaN(at)?null:at,
               sha:(t.commitShas||{})[b]||''});
  }));
  rows.sort((x,y)=>{
    if(x.at===y.at) return 0;
    if(x.at===null) return 1;
    if(y.at===null) return -1;
    return y.at-x.at;
  });
  return rows;
}
// The report's spine: [{key, name, items:[{session, card, rows}]}]. Buckets in
// board order — left to right by stack, top to bottom within one — with the hidden
// cards gathered under a single heading at the end, the same arrangement the
// report's copy text uses and for the same reason: on the board a hidden card
// isn't in any column. A card with no branch claim anywhere is left out; this is a
// list of things on disk, and such a card has nothing to put in it.
function branchReportGroups(){
  const order=[];
  stackGroups().forEach(g=>g.buckets.forEach(b=>order.push(b.id)));
  const groups=[];
  branchReportItems().forEach(s=>{
    const rows=branchRowsOf(s);
    if(!rows.length) return;
    const c=cardOf(s.id);
    const key=c.hidden ? '\u0000hidden' : (c.bucket||'\u0000none');
    let g=groups.find(x=>x.key===key);
    if(!g){
      const ix=order.indexOf(c.bucket);
      // A bucket the board doesn't know about sorts after the real ones but ahead
      // of the hidden pile, rather than silently leading the list.
      g={key, name: c.hidden ? 'Hidden/Closed' : (bucketName(c.bucket)||'(no bucket)'),
         rank: c.hidden ? 2e6 : (ix<0 ? 1e6 : ix), items:[]};
      groups.push(g);
    }
    g.items.push({session:s, card:c, rows});
  });
  groups.sort((a,b)=>a.rank-b.rank);
  // Inside a bucket, whatever order the board is currently showing.
  groups.forEach(g=>{
    const pos=new Map(sortCards(g.items.map(x=>x.session)).map((s,i)=>[s.id,i]));
    g.items.sort((a,b)=>pos.get(a.session.id)-pos.get(b.session.id));
  });
  return groups;
}
// Whether the report is hiding the rows whose tree has left the disk. Persisted,
// like the report's depth setting: it is a way of reading the board rather than a
// one-off, and a cleanup list you have half worked through should come back the
// way you left it.
function branchHideGone(){ return !!(store && store.branchReportHideGone); }
// The other head toggle: report on the hidden cards alone. Persisted for the same
// reason, and it deliberately does NOT wait for the Hidden panel to be open the
// way the ordinary rule does — asking for the closed work IS asking to see it,
// and a tick box that quietly returns nothing because an unrelated panel is shut
// is a trap. Everything else still applies: the board's filters, the sort, and
// deleted cards staying out.
function branchHiddenOnly(){ return !!(store && store.branchReportHiddenOnly); }
function setBranchHiddenOnly(on){
  if(!store) return;
  store.branchReportHiddenOnly=!!on; save();
  renderBranchReport();            // rebuilt from state — both copy texts follow it
}
function setBranchHideGone(on){
  if(!store) return;
  store.branchReportHideGone=!!on; save();
  renderBranchReport();            // rebuilt from state — both copy texts follow it
}
// ---- what git actually still holds ----
// The reflogs GitTrees reads outlive the branches they describe: delete a branch
// and the tree's HEAD reflog still remembers every commit that landed on it, so a
// card goes on naming a branch no clone has held for months. That is right for
// history and wrong for a cleanup list — hence this filter, which asks git.
//
// Keyed by the clone's path, normalised. Cleared whenever the report opens and
// whenever the box is ticked: a cached answer is exactly the staleness the filter
// exists to cure, so each asking is a fresh one.
const gitInv={};        // key -> {state:'loading'|'ok'|'error', branches:Set, trees:Set, error}
// Windows paths compare case-insensitively, and git prints them with forward
// slashes where the board holds backslashes — so neither side's spelling is
// allowed to decide whether two paths are the same place.
function pathKey(p){ return String(p==null?'':p).replace(/\\/g,'/').replace(/\/+$/,'').toLowerCase(); }
function branchVerifyGit(){ return !!(store && store.branchReportVerifyGit); }
function setBranchVerifyGit(on){
  if(!store) return;
  store.branchReportVerifyGit=!!on; save();
  // Ticking it is the user asking the question again, so it is asked again.
  if(on) for(const k in gitInv) delete gitInv[k];
  renderBranchReport();
}
// Which clone a row would be verified against — the same target its delete line
// runs in, so the two can't disagree about which repository a row belongs to.
function branchVerifyRoot(r){ return r.repoRoot || (r.live ? r.path : ''); }
// What git says about one row:
//   'ok'      — the branch still exists, or its worktree does: there is something left
//   'gone'    — neither does; the reflog is remembering what nothing holds
//   'unknown' — no clone to ask about, or git could not be asked. Never filtered:
//               "we didn't get an answer" is not "the answer was no".
function gitVerdict(r){
  const root=branchVerifyRoot(r);
  if(!root) return 'unknown';
  const inv=gitInv[pathKey(root)];
  if(!inv || inv.state!=='ok') return 'unknown';
  if(r.branch && inv.branches.has(r.branch)) return 'ok';
  if(r.isWorktree && inv.trees.has(pathKey(r.path))) return 'ok';
  return 'gone';
}
// The clones this list needs an answer about and hasn't got one for yet.
function branchVerifyRootsNeeded(groups){
  const need=[], seen=new Set();
  groups.forEach(g=>g.items.forEach(it=>it.rows.forEach(r=>{
    const root=branchVerifyRoot(r);
    if(!root) return;
    const k=pathKey(root);
    if(seen.has(k)) return;
    seen.add(k);
    if(!gitInv[k]) need.push(root);
  })));
  return need;
}
// How the check is going, for the head: how many clones are still being asked and
// how many couldn't answer. A clone that couldn't answer keeps all of its rows.
function branchVerifyProgress(groups){
  let loading=0, failed=0, total=0;
  const seen=new Set();
  groups.forEach(g=>g.items.forEach(it=>it.rows.forEach(r=>{
    const root=branchVerifyRoot(r);
    if(!root) return;
    const k=pathKey(root);
    if(seen.has(k)) return;
    seen.add(k);
    total++;
    const inv=gitInv[k];
    if(!inv || inv.state==='loading') loading++;
    else if(inv.state==='error') failed++;
  })));
  return {loading, failed, total};
}
// ---- deleting a branch, and the worktree it lived in ----
// Both buttons are on every row they could ever apply to, and say why when they
// can't be pressed: a button that vanishes teaches nothing, and "why is this
// greyed out" has a real answer every time.
//
// The first condition is the same for both: the row must have been checked
// against git. Deleting off a reflog's memory is exactly the mistake this report
// was corrected for — the list can name a branch that has not existed for months.
//
// Returns '' when the button is live, or the reason it isn't.
function branchDeleteBlocked(r){
  if(!branchVerifyGit()) return 'Tick \u201cCheck against git\u201d to delete from this report — without it the list is the cards\u2019 memory, not what git holds.';
  if(brepBusy) return 'Another delete is still running.';
  const root=branchVerifyRoot(r);
  if(!root) return 'No clone to run this in — the tree is gone and its repository was never resolved.';
  const inv=gitInv[pathKey(root)];
  if(!inv || inv.state==='loading') return 'Still asking git about this clone.';
  if(inv.state!=='ok') return 'git couldn\u2019t be asked about this clone — '+(inv.error||'no answer')+'.';
  return '';
}
// Why the branch can't be deleted, or '' if it can.
function branchDeleteBranchBlocked(r){
  if(!r.branch) return 'A detached HEAD names no branch.';
  if(isTrunkBranch(r.branch)) return '\u201c'+r.branch+'\u201d is a trunk branch — this app won\u2019t delete it.';
  const blocked=branchDeleteBlocked(r);
  if(blocked) return blocked;
  const inv=gitInv[pathKey(branchVerifyRoot(r))];
  if(!inv.branches.has(r.branch)) return 'git no longer has this branch.';
  // git refuses to delete a branch that is checked out anywhere, so say which
  // tree holds it rather than offering a button that can only fail — and say the
  // right thing about it: a linked worktree can be removed from here, the clone
  // itself can only be switched to something else, which is not ours to do.
  const holder=branchCheckedOutIn(inv, r.branch);
  if(holder) return pathKey(holder)===pathKey(branchVerifyRoot(r))
    ? 'Checked out in the clone '+leafOf(holder)+' — switch it to another branch first.'
    // Nearly always this row's own tree, and then the board's own spelling of the
    // path is the one to show — it is what every other mention of it says.
    : 'Checked out in '+leafOf(holder)+' — remove that worktree (the button beside this one), '
      + 'or keep the folder and free the branch with: git -C "'
      + (pathKey(holder)===pathKey(r.path) ? r.path : holder) + '" switch --detach';
  return '';
}
// Which tree, if any, has this branch checked out.
// A row the filter is keeping only because its worktree is still there — the
// branch itself has gone. Usually because you just deleted it: the row stays to
// carry the worktree button, so it has to stop looking like a live branch.
function branchGoneFromGit(r){
  if(!branchVerifyGit() || !r.branch) return false;
  const inv=gitInv[pathKey(branchVerifyRoot(r))];
  return !!inv && inv.state==='ok' && !inv.branches.has(r.branch);
}
// Is this row's branch the one its own tree has checked out? The single most
// useful thing to know about a row you are trying to delete — it is why the bin
// is greyed out — so the row says it rather than leaving it to a tooltip. Only
// git can answer, so it is silent until the check is on.
function branchIsCheckedOutHere(r){
  if(!r || !r.branch || !branchVerifyGit()) return false;
  const inv=gitInv[pathKey(branchVerifyRoot(r))];
  if(!inv || inv.state!=='ok') return false;
  return (inv.trees.get(pathKey(r.path))||{}).branch===r.branch;
}
// The tree holding this branch, by the path git gave us — not the comparison key.
function branchCheckedOutIn(inv, branch){
  if(!inv || inv.state!=='ok' || !branch) return '';
  for(const t of inv.trees.values()) if(t.branch===branch) return t.path;
  return '';
}
// ...and why the worktree can't be removed. There is no waiting for its branches:
// a worktree is a folder, and git will remove it whenever it is clean, whatever
// branches happen to exist. The report used to make you empty it first — an
// invented rule, and one built on a misreading of what a worktree is. The rows
// under a tree are the branches a session worked there over time, which is
// history; only one of them is checked out now, and that is git's only constraint.
function branchDeleteTreeBlocked(r){
  if(!r.isWorktree) return 'Not a linked worktree — the main clone stays.';
  const blocked=branchDeleteBlocked(r);
  if(blocked) return blocked;
  const inv=gitInv[pathKey(branchVerifyRoot(r))];
  if(!inv.trees.has(pathKey(r.path))) return 'git no longer lists this worktree.';
  return '';
}
let brepBusy=null;      // {rowKey, failKey} while a delete runs — one at a time
let brepMsg=null;       // {ok, text, command} — the last delete, for the footer
// git's refusals, kept until the report is re-opened. Keyed by what was refused
// rather than by the row the button was on: removing a worktree is the tree's
// business, not the branch's, and trying it from two different rows of the same
// tree is one fact, not two. Shown once, against the thing it was about.
const brepFailed={};
function brepRowKey(r){ return (r.branch||'')+'\u0000'+pathKey(r.path); }
function brepFailKey(kind, branch, path){
  return kind==='worktree' ? 'w\u0000'+pathKey(path) : 'b\u0000'+(branch||'')+'\u0000'+pathKey(path);
}
// Ask, then do. The confirmation spells out the exact command, because a
// destructive action should never leave you guessing what was run — and the
// result line below repeats it next to git's answer.
//
// The first attempt is always the safe form of the command: `branch -d`, and
// `worktree remove` with no --force. Both refuse when there is something to lose,
// and that refusal is the only warning anyone gets — so rather than pre-empting
// it, we let git give it and come back with what it said (see brepOfferForce).
async function brepDelete(kind, r){
  if(brepBusy) return;
  const root=branchVerifyRoot(r);
  const cmd = kind==='branch'
    ? `git -C "${root}" branch -d "${r.branch}"`
    : `git -C "${root}" worktree remove "${r.path}"`;
  const what = kind==='branch'
    ? `Delete the branch \u201c${r.branch}\u201d from ${leafOf(root)}?`
    : `Remove the worktree ${leafOf(r.path)}?`;
  const body = kind==='branch'
    ? `This runs:\n\n${cmd}\n\nLower-case -d, so git will refuse if the branch holds commits that aren\u2019t merged anywhere. If it does, you\u2019ll be shown what it said before anything is forced.`
    : `This runs:\n\n${cmd}\n\nThe folder goes. git will refuse if there are uncommitted or untracked files in it — if so, you\u2019ll be shown exactly which before anything is forced.`;
  if(await askModal({title:what, body, okLabel: kind==='branch' ? 'Delete branch' : 'Remove worktree', danger:true})===null) return;
  brepSend(kind, r, false, cmd);
}
// The one place a gitDelete goes out, so the busy state, the footer and the
// request can't disagree about what is running.
function brepSend(kind, r, force, cmd){
  brepBusy={rowKey:brepRowKey(r), failKey:brepFailKey(kind, r.branch, r.path),
            req:{kind, root:branchVerifyRoot(r), branch:r.branch||'', path:r.path||'', force:!!force}, row:r};
  delete brepFailed[brepBusy.failKey];
  brepMsg={ok:null, text:(kind==='branch'?'Deleting ':'Removing ')+(kind==='branch'?r.branch:leafOf(r.path))+'\u2026', command:cmd};
  renderBranchReport();
  // Both facts go every time, whichever kind this is: the host uses the one its
  // kind needs, and the pair is what identifies the row the answer belongs to.
  send(MSG.gitDelete, brepBusy.req);
}
// git refused, and said so in a way that forcing would get past. This is the only
// route to -D or --force in the whole app, and it exists so that forcing is a
// choice made looking at what it costs: git's own refusal, and — for a worktree —
// the list of files that would go with the folder.
async function brepOfferForce(res, was){
  const r=was.row;
  const cmd = res.kind==='branch'
    ? `git -C "${res.root}" branch -D "${res.branch}"`
    : `git -C "${res.root}" worktree remove --force "${res.path}"`;
  const lead = res.kind==='branch'
    ? `git refused:\n\n${(res.detail||res.error||'').trim()}\n\nForcing deletes those commits. If the branch was never pushed they are gone for good.`
    : `git refused because the folder isn\u2019t clean:\n\n${(res.detail||'').trim() || (res.error||'')}\n\nForcing deletes the folder and everything listed above with it.`;
  const ok = await askModal({
    title: res.kind==='branch' ? `Force-delete \u201c${res.branch}\u201d?` : `Force-remove ${leafOf(res.path)}?`,
    body: `${lead}\n\nThis would run:\n\n${cmd}`,
    okLabel: res.kind==='branch' ? 'Delete anyway' : 'Remove anyway',
    danger: true,
  });
  if(ok===null){
    // Declined: the refusal stands, and is recorded where the row can show it.
    brepFailed[was.failKey]=res.error||'git refused';
    brepMsg={ok:false, text:res.error||'git refused', command:res.command||''};
    renderBranchReport();
    return;
  }
  brepSend(res.kind, r, true, cmd);
}
// git's answer. On success the inventory is amended in place rather than re-asked:
// we know exactly what changed, and a whole re-scan of every clone to learn one
// branch is gone would be slower and no more true.
function onGitDelete(p){
  const res=p||{};
  // The row that asked, not one reconstructed from the reply: a worktree removal
  // carries no branch, so a key rebuilt from the answer could never match the row
  // it came from. One delete runs at a time, so this is unambiguous.
  const was=brepBusy;
  const key=was && was.failKey;
  brepBusy=null;
  // A refusal git itself says forcing would get past: don't record it as a
  // failure yet, ask. Declining there is what writes it down.
  if(!res.ok && res.canForce && was && was.row){ brepOfferForce(res, was); return; }
  const inv=gitInv[pathKey(res.root)];
  if(res.ok && inv && inv.state==='ok'){
    if(res.kind==='branch') inv.branches.delete(res.branch);
    else inv.trees.delete(pathKey(res.path));
  }
  if(res.ok){
    brepMsg={ok:true,
             text:(res.kind==='branch' ? 'Deleted '+res.branch : 'Removed '+leafOf(res.path))
                  +(res.forced ? ' (forced)' : ''),
             command:res.command||''};
  } else {
    // Keep the row and hang git's own words on it: the refusal is the useful part
    // ("checked out at …", "contains modified files"), and it belongs beside the
    // thing it refused, not only in a footer.
    if(key) brepFailed[key]=res.error||'git refused, without saying why';
    brepMsg={ok:false, text:(res.error||'git refused'), command:res.command||''};
  }
  if(branchReportOpen) renderBranchReport();
}
function branchDropUnknownToGit(groups){ return branchDropRows(groups, r=>gitVerdict(r)!=='gone'); }
function onGitInventory(p){
  (((p&&p.repos)||[])).forEach(rp=>{
    const k=pathKey(rp&&rp.root);
    if(!k) return;
    gitInv[k] = (rp && rp.ok)
      ? {state:'ok', branches:new Set(rp.branches||[]),
         // comparable key -> {path as git spells it, branch checked out there}.
         // Which branch matters as much as which tree: git refuses to delete a
         // branch that is checked out somewhere, so this is what lets a button say
         // "remove that worktree first" instead of failing when pressed. The path
         // is kept beside it because the key is lower-cased and slash-flattened for
         // comparing, which is no good in a command line or a folder name on screen.
         trees:new Map((rp.worktrees||[]).map(w=>[pathKey(w&&w.path),
                        {path:(w&&w.path)||'', branch:(w&&w.branch)||''}])), error:''}
      : {state:'error', branches:new Set(), trees:new Map(), error:(rp&&rp.error)||'git could not be asked'};
  });
  if(branchReportOpen) renderBranchReport();
}

// The third: drop the rows sitting on a trunk. It hides exactly the rows the
// delete script refuses to arm (see BRANCH_TRUNKS), so the two can't drift — tick
// it and the disarmed lines stop being written, because their rows are gone.
function branchHideTrunk(){ return !!(store && store.branchReportHideTrunk); }
function setBranchHideTrunk(on){
  if(!store) return;
  store.branchReportHideTrunk=!!on; save();
  renderBranchReport();            // rebuilt from state — both copy texts follow it
}
// Both pruning toggles do the same shape of work: drop rows by a predicate, and
// let any card — and any bucket — left with nothing go with them. Pure: the groups
// handed in are copied, not edited, so the unfiltered list is still there to be
// counted afterwards, which is what the head's numbers are drawn from.
function branchDropRows(groups, keep){
  return groups.map(g=>Object.assign({}, g, {
           items: g.items.map(it=>Object.assign({}, it, {rows: it.rows.filter(keep)}))
                         .filter(it=>it.rows.length),
         }))
         .filter(g=>g.items.length);
}
function branchCountRows(groups, pred){
  return groups.reduce((n,g)=>n+g.items.reduce((m,it)=>m+it.rows.filter(pred).length,0),0);
}
// What "gone" can and can't mean is worth being plain about: the board learns
// that a TREE has disappeared by going to look for it, but it never asks git
// whether a BRANCH still exists — every branch fact here comes out of a reflog,
// which outlives the branch it describes. So this hides what the board knows has
// already been cleaned up, and leaves the rest to the script.
function branchDropGone(groups){ return branchDropRows(groups, r=>r.live); }
function branchGoneCount(groups){ return branchCountRows(groups, r=>!r.live); }
// Trunk goes by NAME, for the same reason: the board never asks a clone which
// branch its HEAD points at, so "the root branch" here is the list of names that
// are one in this shop, not a fact read off the repository.
function branchDropTrunk(groups){ return branchDropRows(groups, r=>!isTrunkBranch(r.branch)); }
function branchTrunkCount(groups){ return branchCountRows(groups, r=>isTrunkBranch(r.branch)); }
// What a row is worth putting on the clipboard: the branch name, and — when the
// work happened in a linked worktree — that worktree's path too. Both are things
// you paste into a git command, which the decorated line the report draws is not.
// A detached HEAD has no name, so its tree's path is all it can offer.
function branchCopyables(rows){
  const out=[];
  (rows||[]).forEach(r=>{
    if(r.branch) out.push(r.branch);
    if(r.isWorktree && r.path) out.push(r.path);
  });
  return [...new Set(out)];
}
function branchRowCount(groups){ return groups.reduce((n,g)=>n+g.items.reduce((m,it)=>m+it.rows.length,0),0); }
function branchCardCount(groups){ return groups.reduce((n,g)=>n+g.items.length,0); }
// The distinct worktrees the list names — counted by path, because one worktree
// holding three branches is still one folder to remove.
function branchTreePaths(groups){
  const set=new Set();
  groups.forEach(g=>g.items.forEach(it=>it.rows.forEach(r=>{ if(r.isWorktree) set.add(String(r.path).toLowerCase()); })));
  return set;
}
// Where a row lives, in one line — for the copy text. The report's own rows say
// the same thing across two lines and a right-hand cell.
function branchRowLine(r){
  const where = r.isWorktree ? `worktree ${r.name}` : 'main clone';
  return `${r.branch||'(detached HEAD)'} — ${where} (${r.repo})`
    + (r.created ? ' — created, no commits yet' : '')
    + (r.live ? '' : ' — removed from disk');
}
// The list, as the first copy button hands it over: bucket, then card, then its
// rows — the same dot-point outline shape the report's copy buttons use, so the
// two reports paste into a standup note the same way.
function buildBranchCopy(groups){
  const out=[];
  groups.forEach(g=>{
    out.push('• '+g.name);
    g.items.forEach(it=>{
      out.push('\t• '+it.session.title);
      it.rows.forEach(r=>out.push('\t\t• '+branchRowLine(r)));
    });
  });
  return out.join('\n');
}
// Branch names that are never a session's to delete, however its reflog reads. A
// commit straight onto the trunk earns a row like any other, but it must not come
// back as an armed delete line — so the line is written commented out: there to be
// read and uncommented by hand, rather than quietly dropped. The head's "Hide
// trunk branches" hides exactly this set, so the box and the disarm rule are the
// same judgement made once.
//
// It is a list of NAMES, not a question put to the repository: nothing here asks
// a clone which branch its HEAD points at, so a shop whose trunk is called
// something else would add it here.
const BRANCH_TRUNKS=['main','master','develop','trunk','release'];
function isTrunkBranch(b){ return BRANCH_TRUNKS.includes(String(b||'').toLowerCase()); }
// A path or branch name as a git argument. Always quoted: every path in this shop
// has backslashes in it and a good few have spaces.
function gitArg(v){ return '"'+String(v==null?'':v)+'"'; }
// The delete script: one command per line, each under a comment naming the card
// and the bucket it sits in, in the report's own order. Three things shape it —
//   • worktrees are a section of their own, ahead of the branches, because git
//     won't delete a branch that is checked out in a worktree — and the worktree
//     holding a branch need not belong to the card that named the branch;
//   • nothing is written twice: two cards that worked the same branch (or cut the
//     same worktree) produce one command, and its comment names them both;
//   • what it can't address, it says so rather than shortening itself in silence —
//     a trunk branch goes in disarmed, and a row with no clone to run against, or
//     no branch to name, is counted in the header instead.
// Returns '' when there is nothing to delete, which is what disables the button.
function buildBranchScript(groups){
  const wt=[], br=[];
  const byKey=new Map();
  let goneTrees=0, noTarget=0, detached=0;
  const add=(bag, key, label, cmd, opts)=>{
    const cur=byKey.get(key);
    if(cur){ if(!cur.cards.includes(label)) cur.cards.push(label); return; }
    const op={cards:[label], cmd, commented:!!(opts&&opts.commented), note:(opts&&opts.note)||''};
    byKey.set(key, op); bag.push(op);
  };
  groups.forEach(g=>g.items.forEach(it=>{
    const label=`${it.session.title} — ${g.name}`;
    // The trees this card names, once each: a worktree holding three branches is
    // one folder, and so one removal.
    const trees=[];
    it.rows.forEach(r=>{ if(!trees.some(t=>t.path===r.path)) trees.push(r); });
    trees.forEach(t=>{
      if(!t.isWorktree) return;                       // the clone itself is never removed
      if(!t.live){ goneTrees++; return; }             // already off disk — that's prune's job
      // Run from the clone when it's known: `worktree remove` works from any tree
      // of the repository, and the one being removed is about to stop being one.
      add(wt, 'wt:'+String(t.path).toLowerCase(), label,
          `git -C ${gitArg(t.repoRoot||t.path)} worktree remove ${gitArg(t.path)}`);
    });
    it.rows.forEach(r=>{
      if(!r.branch){ detached++; return; }            // a detached HEAD names no branch
      // The branch lives in the clone, not in the worktree that had it checked
      // out, so the clone is what the delete runs against — which also means two
      // trees of one repo naming the same branch dedupe down to a single line. A
      // tree that has left the disk with its clone unresolved leaves us nothing to
      // address at all.
      const target=r.repoRoot || (r.live ? r.path : '');
      if(!target){ noTarget++; return; }
      add(br, 'br:'+target.toLowerCase()+'|'+r.branch, label,
          `git -C ${gitArg(target)} branch -d ${gitArg(r.branch)}`,
          isTrunkBranch(r.branch) ? {commented:true, note:'trunk branch — left disarmed on purpose'} : null);
    });
  }));
  if(!wt.length && !br.length) return '';
  const cards=branchCardCount(groups);
  const out=[];
  out.push(`# Delete script — branches & worktrees, ${fullTimestamp(new Date().toISOString())}`);
  out.push(`# ${brPl(wt.length,'worktree')} and ${brPl(br.length,'branch','branches')}, from ${brPl(cards,'card')} in ${brPl(groups.length,'bucket')}.`);
  out.push('#');
  out.push('# Read it before you run it. None of this can be undone, and a branch that was');
  out.push('# never pushed goes with the worktree that held it.');
  out.push('# Worktrees come first: git will not delete a branch that is checked out in one.');
  // No header line may begin "# git": every one of those is a disarmed command,
  // and a note that looks like one is a note that gets uncommented by accident.
  out.push('#');
  out.push('# Every line is the SAFE form, so git can still say no:');
  out.push('#   branch -d        refuses a branch that isn\'t merged anywhere. Swap in -D to');
  out.push('#                    delete it regardless.');
  out.push('#   worktree remove  refuses a folder holding uncommitted or untracked files.');
  out.push('#                    Add --force to lose them, --force twice for a locked one.');
  out.push('# Two things no line here does, for when a delete will not go through:');
  out.push('#   to free a branch but keep its folder:  switch --detach, run in that worktree');
  out.push('#   to clear a worktree deleted by hand:   worktree prune, run in the clone');
  const left=[];
  if(goneTrees) left.push(`${brPl(goneTrees,'worktree')} already off disk (git worktree prune clears those)`);
  if(noTarget) left.push(`${brPl(noTarget,'branch row')} whose clone could not be resolved`);
  if(detached) left.push(`${brPl(detached,'row')} on a detached HEAD, which names no branch`);
  if(left.length) out.push('# Left out: '+left.join(', ')+'.');
  const section=(title, bag)=>{
    if(!bag.length) return;
    out.push('', `# ---- ${title} ----`);
    bag.forEach(op=>{
      out.push('', '# '+op.cards.join('  ;  ')+(op.note?'  ·  '+op.note:''));
      out.push((op.commented?'# ':'')+op.cmd);
    });
  };
  section('worktrees', wt);
  section('branches', br);
  out.push('');
  return out.join('\n');
}
// "1 card" / "3 cards", for the head, the footer and the script header.
function brPl(n,one,many){ return `${n} ${n===1?one:(many||one+'s')}`; }
// Both reports are full-window views, so opening this one puts the other away —
// and the ⋯ menu with it, since that is anchored to a button on the board below.
function openBranchReport(){
  if(!store) return;
  closeCardMenu();
  closeReport();
  closeCardMax();
  branchReportOpen=true;
  for(const k in gitInv) delete gitInv[k];   // a snapshot, and git's answer is part of it
  for(const k in brepFailed) delete brepFailed[k];
  brepBusy=null; brepMsg=null;
  renderBranchReport();
}
function closeBranchReport(){
  if(!branchReportOpen) return;
  branchReportOpen=false;
  brepTipHide();
  const ov=document.getElementById('branchOverlay');
  if(ov){ ov.style.display='none'; ov.innerHTML=''; }
  flushPending();                    // it was pausing auto-refresh; catch up now
  render();
}
function renderBranchReport(){
  const ov=document.getElementById('branchOverlay');
  if(!ov) return;
  if(!branchReportOpen){ ov.style.display='none'; ov.innerHTML=''; return; }
  // Built whole, then filtered: the full list is what the head counts the hidden
  // rows from, and the copy buttons must hand over exactly what is on screen.
  const all=branchReportGroups();
  const gone=branchGoneCount(all);
  const trunk=branchTrunkCount(all);
  const hiding=branchHideGone();
  const cuttingTrunk=branchHideTrunk();
  const only=branchHiddenOnly();
  const verifying=branchVerifyGit();
  // Asking git is the one thing here that leaves the browser. Start it before the
  // filtering, and draw the unfiltered list meanwhile: a report that showed nothing
  // while it waited would look like a report with nothing in it.
  if(verifying){
    const need=branchVerifyRootsNeeded(all);
    if(need.length){
      need.forEach(rt=>{ gitInv[pathKey(rt)]={state:'loading', branches:new Set(), trees:new Map(), error:''}; });
      send(MSG.gitInventory,{roots:need});
    }
  }
  const git=verifying ? branchVerifyProgress(all) : {loading:0, failed:0, total:0};
  const gitGone=verifying ? branchCountRows(all, r=>gitVerdict(r)==='gone') : 0;
  let groups=all;
  if(cuttingTrunk) groups=branchDropTrunk(groups);
  if(hiding) groups=branchDropGone(groups);
  if(verifying) groups=branchDropUnknownToGit(groups);
  brepRows=[];
  treeErrShown.clear();     // one worktree refusal per tree, per draw
  branchCopyText=buildBranchCopy(groups);
  branchScriptText=buildBranchScript(groups);
  const rows=branchRowCount(groups), cards=branchCardCount(groups), trees=branchTreePaths(groups).size;
  const filterLbl = anyFilterActive()
    ? 'filtered by '+esc(describeFilters(snapshotFilters()))
    : 'no filters active';
  const leftOut=branchReportCollapsedOut();
  const hiddenIn=groups.reduce((n,g)=>n+(g.name==='Hidden/Closed'?g.items.length:0),0);
  const metaLbl=[
    // In hidden-only mode every card is in the one Hidden/Closed group, so
    // counting buckets would just say "1" about a distinction that isn't there.
    only
      ? `${brPl(rows,'branch row')} · ${brPl(trees,'worktree')} · ${brPl(cards,'hidden card')}`
      : `${brPl(rows,'branch row')} · ${brPl(trees,'worktree')} · ${brPl(cards,'card')} in ${brPl(groups.length,'bucket')}`,
    only ? 'hidden cards only — the board\u2019s columns are out' : null,
    filterLbl,
    leftOut ? `${brPl(leftOut,'card')} left out by a collapsed bucket` : null,
    (!only && hiddenIn) ? `${hiddenIn} hidden — the Hidden panel is open` : null,
    hiding && gone ? `${brPl(gone,'row')} gone from disk, hidden` : null,
    cuttingTrunk && trunk ? `${brPl(trunk,'trunk row')} hidden` : null,
    (verifying && git.loading) ? `asking git about ${brPl(git.loading,'clone')}…` : null,
    (verifying && !git.loading && gitGone) ? `${brPl(gitGone,'row')} git no longer has, hidden` : null,
    (verifying && git.failed) ? `${brPl(git.failed,'clone')} git couldn\u2019t answer for — their rows kept` : null,
  ].filter(Boolean).join(' · ');
  let h='<div class="report">';
  h+='<div class="report-head"><div class="report-headtext">';
  h+='<strong>'+menuIc('branch')+'Branches &amp; worktrees';
  h+=`<button id="brep-copy" class="iconbtn-card" title="Copy the list to the clipboard as dot points, grouped by bucket — each card, then every branch and worktree it claims"${rows?'':' disabled'}>${menuIc('copy')}</button>`;
  h+=`<button id="brep-copyscript" class="iconbtn-card" title="Copy a git delete script to the clipboard — one command per branch and worktree, each under a comment naming its card and bucket. Worktrees go first and trunk branches go in commented out. Read it before you run it: nothing it does can be undone."${branchScriptText?'':' disabled'}>${menuIc('script')}</button>`;
  h+='</strong>';
  h+=`<div class="report-meta">${metaLbl}</div>`;
  h+='</div>';
  h+='<div class="brep-toggles">';
  h+=`<label class="brep-toggle" title="Report on the hidden cards alone — the closed work, which is usually what a cleanup is about — and leave every card still on the board out of the list and out of both copy buttons. It doesn\u2019t wait for the Hidden panel to be open; asking for the hidden cards is asking to see them. The board\u2019s filters and sort still apply.">`
    + `<input type="checkbox" id="brep-hiddenonly"${only?' checked':''}> Hidden only`
    + '</label>';
  h+=`<label class="brep-toggle" title="Ask git what each clone still holds — its local branches and its attached worktrees — and drop the rows it no longer recognises. Everything else in this app is read from reflogs, which outlive the branches they describe, so without this a card goes on naming a branch nothing has held for months. A clone git can\u2019t be asked about (no git on the PATH, folder gone, a timeout) keeps all of its rows: no answer is not the same as a no.">`
    + `<input type="checkbox" id="brep-verifygit"${verifying?' checked':''}> Check against git`
    + ((verifying && git.loading) ? ' <span class="brep-count">…</span>' : (verifying && gitGone) ? ` <span class="brep-count">(${gitGone})</span>` : '')
    + '</label>';
  h+=`<label class="brep-toggle" title="Drop every row sitting on a trunk — ${BRANCH_TRUNKS.join(', ')} — from the list and from both copy buttons. These are the rows the delete script refuses to arm anyway, so ticking this is the same judgement made once instead of twice. It goes by name: nothing here asks a clone which branch its HEAD actually points at.">`
    + `<input type="checkbox" id="brep-hidetrunk"${cuttingTrunk?' checked':''}> Hide trunk branches`
    + (trunk?` <span class="brep-count">(${trunk})</span>`:'')
    + '</label>';
  h+=`<label class="brep-toggle" title="Drop every row whose tree the scan can no longer find on disk — the ones marked &quot;removed&quot; — from the list and from both copy buttons, so a cleanup list stops re-offering work already done. It can only speak for trees: the board learns a branch from a reflog, which outlives the branch, so a branch deleted out of a clone that is still on disk keeps its row.">`
    + `<input type="checkbox" id="brep-hidegone"${hiding?' checked':''}> Hide what's gone from disk`
    + (gone?` <span class="brep-count">(${gone})</span>`:'')
    + '</label>';
  h+='</div>';
  h+='<button id="brep-close" class="iconbtn-card" title="Back to the board (Esc)" style="font-size:15px;">✕</button>';
  h+='</div>';
  h+='<div class="report-body">';
  if(!groups.length){
    // When a tick box is what emptied the list, name it — the way out of an empty
    // report should not be a puzzle.
    const undo=[];
    if(cuttingTrunk && trunk) undo.push('Hide trunk branches');
    if(hiding && gone) undo.push('Hide what\u2019s gone from disk');
    if(verifying && gitGone) undo.push('Check against git');
    h+= undo.length
      ? `<div class="md-empty">Every branch and worktree showing is being held back by the tick boxes above — untick <em>${undo.join('</em> or <em>')}</em> to see them.</div>`
      : only
        ? '<div class="md-empty">No hidden card has a branch or a worktree to its name — or the current filters are keeping every one that does out of sight. Untick <em>Hidden only</em> for the board\u2019s own cards.</div>'
        : '<div class="md-empty">Nothing showing has a branch or a worktree to its name — or the current filters, or a collapsed bucket, are keeping every such card out of sight.</div>';
  }
  groups.forEach(g=>{
    const n=g.items.reduce((m,it)=>m+it.rows.length,0);
    h+='<div class="brep-group">';
    h+=`<div class="brep-bucket">${esc(g.name)}<span class="brep-count">${brPl(g.items.length,'card')} · ${brPl(n,'branch row')}</span></div>`;
    g.items.forEach(it=>{
      const s=it.session, nonClaude=!!it.card.nonClaude;
      h+='<div class="brep-card">';
      // The button on the title copies the CARD's branches and worktrees, not its
      // title: on this report that is what the heading is standing over.
      const cardCopy=branchCopyables(it.rows).join('\n');
      h+='<div class="brep-title">'
        + (nonClaude
            ? `<span class="rep-title plain">${esc(s.title)}</span>`
            : `<span class="rep-title" data-brep-open="${esc(s.id)}" title="Resume this session in VS Code">${esc(s.title)}</span>`)
        + iconBtn(`data-brep-copy="${esc(cardCopy)}" title="Copy every branch and worktree on this card — one per line, ready to paste into a git command" aria-label="Copy this card\u2019s branches and worktrees"`, 'copy', 'copy-title-btn')
        // A non-Claude item has no session id worth searching for — its id is a
        // synthetic 'item-...' string, not a GUID — so it gets no glass, the same
        // way it gets none of the other id-shaped actions.
        + (nonClaude ? '' : sidSearchBtn(s.id))
        + '</div>';
      h+='<div class="brep-rows">';
      it.rows.forEach(r=>{
        const title=[
          r.path,
          r.isWorktree ? 'Linked worktree' : 'Clone',
          r.repoRoot && r.repoRoot!==r.path ? `of ${r.repoRoot}` : null,
          r.live ? null : 'no longer on disk',
          r.created ? 'This session created it; nothing committed on it yet' : null,
          r.when ? (r.when.verb==='cut' ? `Branch created ${fullTimestamp(r.when.iso)}`
                                        : `This session's last commit here ${fullTimestamp(r.when.iso)}`)
                 : 'No creation date recorded for this branch',
        ].filter(Boolean).join(' · ');
        const stamp = r.when ? ` <span class="brep-when">· ${esc(r.when.verb)} ${esc(branchStamp(r.when.iso))}</span>` : '';
        const claim = r.created ? ' <span>· created here, no commits yet</span>' : '';
        // A worktree cut with `worktree add -b` is sitting on the branch it was cut
        // for, which is exactly the "created here, no commits yet" case — so this
        // is the line that explains the greyed-out bin next to it.
        const onIt = branchIsCheckedOutHere(r) ? ' <span class="brep-onit">· checked out here</span>' : '';
        // The branch name is the row's one command — the PR lookup that the card's
        // branch list keeps behind its ⋯. It is the question you actually have of a
        // branch on a cleanup list ("did this ship?"), so here it is the click. The
        // row is held by index rather than written into the markup: the lookup needs
        // the clone, the tree and the sha as well as the name.
        const ix=brepRows.push(r)-1;
        const rowKey=brepRowKey(r);
        const busy=!!brepBusy && brepBusy.rowKey===rowKey;
        // The branch's own refusal, and — separately — the one its worktree gave.
        // The second belongs to the tree, so it is drawn once however many of the
        // tree's rows are on screen, and says whose refusal it is.
        const failed=brepFailed[brepFailKey('branch', r.branch, r.path)]||'';
        let treeFailed='';
        if(r.isWorktree){
          const tk=brepFailKey('worktree', '', r.path);
          if(brepFailed[tk] && !treeErrShown.has(tk)){ treeFailed=brepFailed[tk]; treeErrShown.add(tk); }
        }
        // Worked out per row rather than per render: both answers depend on what
        // the rest of the list still holds, and the list changes as rows go.
        const wasDeleted=branchGoneFromGit(r);
        const delBranch=busy ? 'This row is busy.' : branchDeleteBranchBlocked(r);
        const delTree=r.isWorktree ? (busy ? 'This row is busy.' : branchDeleteTreeBlocked(r)) : 'x';
        const prTitle='Find this branch\u2019s pull request in Azure DevOps — queries for PRs raised FROM '
          +r.branch+', any status, so a completed one is found even after the branch was deleted. '
          +'With no PR, the session\u2019s latest commit on the branch opens instead. Opens a console window with the results.';
        h+=`<div class="brep-row${r.live?'':' gone'}${r.created?' created':''}${busy?' busy':''}${failed?' failed':''}${wasDeleted?' deleted':''}" title="${esc(title)}">`
          + menuIc('branch')
          + '<span class="brep-main">'
          +   (r.branch
                ? `<span class="brep-branch pr" data-brep-pr="${ix}" title="${esc(prTitle)}">${esc(r.branch)}</span>`
                : '<span class="brep-branch">detached HEAD</span>')
          +   `<span class="brep-tree">${r.isWorktree
                 ? `worktree: ${esc(r.name)}`
                 : '<span class="plain">not a worktree — the main clone</span>'}${stamp}${claim}${onIt}</span>`
          +   (wasDeleted ? '<span class="brep-sub-gone">· branch deleted — the worktree is all that\u2019s left</span>' : '')
          +   (failed ? `<span class="brep-err">git refused: ${esc(failed)}</span>` : '')
          +   (treeFailed ? `<span class="brep-err">worktree ${esc(r.name)} — git refused: ${esc(treeFailed)}</span>` : '')
          + '</span>'
          + `<span class="brep-repo">${esc(r.repo)}${r.live?'':' · removed'}</span>`
          + '<span class="brep-acts">'
          +   (r.branch ? iconBtn(`data-brep-copy="${esc(r.branch)}" title="Copy the branch name — ${esc(r.branch)}" aria-label="Copy branch name"`, 'copy') : '')
          +   (r.isWorktree ? iconBtn(`data-brep-copy="${esc(r.path)}" title="Copy the worktree\u2019s path — ${esc(r.path)}" aria-label="Copy worktree path"`, 'worktree') : '')
          +   iconBtn(`data-brep-del="branch" data-brep-row="${ix}"${delBranch?` aria-disabled="true" title="Can\u2019t delete — ${esc(delBranch)}"`:` title="Delete the branch — runs git -C &quot;${esc(branchVerifyRoot(r))}&quot; branch -d &quot;${esc(r.branch)}&quot;, after asking. Lower-case -d, so if the branch isn&#39;t merged anywhere git refuses and you are shown what it said before anything is forced."`} aria-label="Delete this branch"`, 'trash', 'danger')
          +   (r.isWorktree
                ? iconBtn(`data-brep-del="worktree" data-brep-row="${ix}"${delTree?` aria-disabled="true" title="Can\u2019t remove — ${esc(delTree)}"`:` title="Remove the worktree — runs git -C &quot;${esc(branchVerifyRoot(r))}&quot; worktree remove &quot;${esc(r.path)}&quot;, after asking. No --force, so if the folder holds uncommitted or untracked files git refuses and you are shown exactly which before anything is forced."`} aria-label="Remove this worktree"`, 'treex', 'danger')
                : '')
          + '</span>'
          + '</div>';
      });
      h+='</div></div>';
    });
    h+='</div>';
  });
  h+='</div>';
  h+='<div class="report-foot">';
  h+=`<span class="rep-sub" style="margin:0;">${brPl(rows,'branch row')} across ${brPl(cards,'card')}</span>`;
  // What the last delete did, with the command that did it — the same line the
  // confirmation showed, so there is never a question of what actually ran.
  if(brepMsg)
    h+=`<span id="brep-msg" class="rep-sub${brepMsg.ok===false?' bad':''}" style="margin:0;" title="${esc(brepMsg.command||'')}">${esc(brepMsg.text)}</span>`;
  h+='<span class="spacer"></span>';
  h+='<button id="brep-closebtn" title="Back to the board (Esc)">Close</button>';
  h+='</div>';
  h+='</div>';
  ov.innerHTML=h;
  ov.style.display='flex';
  wireBranchReport(ov);
}
// ---- the report's own tooltips ----
// The native ones are wrong for this report on three counts: they take about a
// second to appear, they time out while you are still reading a command, and a
// disabled control never shows one at all — which is exactly where the useful
// text is. So the titles are drawn here instead: same text, up in 120ms, and it
// stays as long as the pointer does.
let brepTipEl=null, brepTipTimer=null, brepTipFor=null;
function brepTipHide(){
  clearTimeout(brepTipTimer); brepTipTimer=null; brepTipFor=null;
  if(brepTipEl) brepTipEl.style.display='none';
}
function brepTipShow(el){
  const text=el.getAttribute('data-tip')||'';
  if(!text) return;
  if(!brepTipEl){
    brepTipEl=document.createElement('div');
    brepTipEl.className='brep-tip';
    brepTipEl.setAttribute('role','tooltip');
    document.body.appendChild(brepTipEl);      // on the body: the overlay's innards are rebuilt
  }
  const t=brepTipEl;
  t.textContent=text;
  t.style.left='0px'; t.style.top='0px';       // measured unclamped, then fitted
  t.style.display='block';
  const r=el.getBoundingClientRect(), b=t.getBoundingClientRect(), pad=8;
  const left=Math.min(Math.max(pad, r.left + r.width/2 - b.width/2), Math.max(pad, window.innerWidth - b.width - pad));
  let top=r.bottom + 6;
  if(top + b.height > window.innerHeight - pad) top = r.top - b.height - 6;   // no room below: above
  t.style.left=Math.round(left)+'px';
  t.style.top=Math.round(Math.max(pad, top))+'px';
}
// One delegated listener for the whole overlay, so a rebuilt body needs no
// rewiring — and added once, because the overlay element itself outlives every
// render. A title is moved to data-tip the first time its element is met:
// leaving it there would give us both tooltips at once.
function wireBranchTips(ov){
  if(ov.__tipsWired) return;
  ov.__tipsWired=true;
  ov.addEventListener('mouseover', ev=>{
    const el=ev.target && ev.target.closest && ev.target.closest('[title],[data-tip]');
    if(!el || !ov.contains(el)){ brepTipHide(); return; }
    if(el.hasAttribute('title')){ el.setAttribute('data-tip', el.getAttribute('title')); el.removeAttribute('title'); }
    if(brepTipFor===el) return;                // already showing for this one
    brepTipHide();
    brepTipFor=el;
    brepTipTimer=setTimeout(()=>brepTipShow(el), 120);
  });
  ov.addEventListener('mouseleave', brepTipHide);
  // A click, or the list moving under the pointer, invalidates what it was over.
  ov.addEventListener('mousedown', brepTipHide, true);
  ov.addEventListener('scroll', brepTipHide, true);
}
function wireBranchReport(ov){
  wireBranchTips(ov);
  document.getElementById('brep-close').onclick=()=>closeBranchReport();
  document.getElementById('brep-closebtn').onclick=()=>closeBranchReport();
  const copy=document.getElementById('brep-copy');
  if(copy) copy.onclick=()=>copyFlash(branchCopyText, copy);
  const script=document.getElementById('brep-copyscript');
  if(script) script.onclick=()=>copyFlash(branchScriptText, script);
  const hiddenOnly=document.getElementById('brep-hiddenonly');
  if(hiddenOnly) hiddenOnly.onchange=()=>setBranchHiddenOnly(hiddenOnly.checked);
  const verifyGit=document.getElementById('brep-verifygit');
  if(verifyGit) verifyGit.onchange=()=>setBranchVerifyGit(verifyGit.checked);
  const hideTrunk=document.getElementById('brep-hidetrunk');
  if(hideTrunk) hideTrunk.onchange=()=>setBranchHideTrunk(hideTrunk.checked);
  const hideGone=document.getElementById('brep-hidegone');
  if(hideGone) hideGone.onchange=()=>setBranchHideGone(hideGone.checked);
  // A branch name looks its PR up — the same host call, with the same four facts,
  // that the card's branch list makes from its ⋯ submenu.
  ov.querySelectorAll('[data-brep-pr]').forEach(el=>el.onclick=()=>{
    const r=brepRows[+el.getAttribute('data-brep-pr')];
    if(!r || !r.branch) return;
    send(MSG.findPr,{repoRoot:r.repoRoot, path:r.path, branch:r.branch, sha:r.sha||''});
    flashItem(el);
  });
  // Same gesture, and the same bookkeeping, as a heading in the report or in Find
  // in files: the resume is recorded so the <n/> badges and the Recent filter stay
  // honest about it.
  ov.querySelectorAll('[data-brep-open]').forEach(t=>t.onclick=()=>{
    const id=t.getAttribute('data-brep-open');
    recordVsCodeOpen(id); save();
    send(MSG.openVsCode,{id});
  });
  // Every copy button in the report — a card's whole list and each row's own
  // branch name or worktree path — carries the exact text it hands over.
  ov.querySelectorAll('[data-brep-copy]').forEach(b=>b.onclick=ev=>{
    ev.stopPropagation();                       // the row around it is not the target
    copyFlash(b.getAttribute('data-brep-copy'), b);
  });
  // The magnifying glass: put this session's id in the board's search box and get
  // out of the way. runSidSearch closes this report itself, so there is nothing to
  // close here — and nothing left on top of the board it just filtered.
  ov.querySelectorAll('[data-sid-search]').forEach(b=>b.onclick=ev=>{
    ev.stopPropagation();
    runSidSearch(b.getAttribute('data-sid-search'));
  });
  ov.querySelectorAll('[data-brep-del]').forEach(b=>b.onclick=ev=>{
    ev.stopPropagation();
    if(b.getAttribute('aria-disabled')==='true') return;   // the tooltip has said why
    const r=brepRows[+b.getAttribute('data-brep-row')];
    if(r) brepDelete(b.getAttribute('data-brep-del'), r);
  });
}
