// Claude Session Organiser — the board script, part 1 of 14: constants and state.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.


let sessions=[];                 // from disk (read-only)
let store=null;                  // persisted state
let openId=null;                 // card whose editor is open
let maxId=null;                  // card shown full-window in the maximised view (null = none)
let maxFromReport=false;         // ...opened from the report, layered over it — closing returns there
// Which board card (if any) has each of its two fields in edit mode rather than
// read-only. One id per field, not per card: only one field anywhere can hold the
// caret, and the rest stay readable — which is where their links work.
const cardEditing={desc:null, notes:null};
let mxDescEdit=false;            // maximised card: status note showing its textarea instead of the read-only view
let mxNotesEdit=false;           // maximised card: summary notes showing the raw Markdown textarea instead of the rendered view
let mxNotesScroll=0;             // ...and how far it was scrolled, carried across a mode switch so the text stays put
let dragging=false;
let draggingBucket=null;         // bucket id currently being drag-reordered (null = a card or nothing is dragging)
let draggingTag=null;            // tag being drag-reordered along the tag bar (null = none). Not part of dragActive(): the columns have nothing to do with it
let editorFocused=false;
let pending=null;                // queued sessions list while paused
let newSessionsSince=0;          // ms when the last state push gave the board its view of the disk; a session whose first turn is later was started while the board was open (see recordNewSessions). 0 until then
let pendingRender=false;         // a board render was requested while a card field had focus; replayed on blur
let pendingHidden=false;         // ditto for the Hidden panel, which draws the same cards and so has the same hazard
let scrollToCardId=null;         // after the next render, scroll this card into view instead of restoring its bucket's old scroll
const bucketScroll={};           // bucket id -> last scrollTop, updated only by real scroll events (see buildCol) so renders read a value that survives a mid-frame clamp
let lastDiagnostic=null;         // why the last scan looked the way it did (empty-state copy)
// Where screenshots lifted out of a transcript live, and the URL they are served
// from (the desktop app's img.local virtual host, or the web host's /img/ route) —
// both from the host with the opening state (see StatePayload). The
// stored text names a file (portable, and what Explorer wants); the page can only
// load a URL; imgSrc turns one into the other. Empty in demo mode, where there is
// no host and no cache, and an image reference simply stays a link.
let imagesRoot='';
let imagesBase='';
let showHidden=false;
let hiddenOrderRecent=false;     // Hidden panel only: order by most-recently-hidden (in the Gone view, last-edited) instead of the board sort
let hiddenView='hidden';         // which cards the Hidden panel draws: 'hidden', 'gone' (session off disk, not hidden) or 'gonehidden' (off disk, hidden) — see HIDDEN_VIEWS. The eye button always opens it on 'hidden'
let tagPickerOpen=null;          // card id whose inline tag picker is visible (null = none)
let titleEditId=null;            // card id whose title is being inline-edited via F2 (null = none)
let sidHover='';                 // short session id (lower case) under the pointer while Ctrl is held — the card(s) it names wear .sid-hover (setSidHover). '' = none
let tagFilter=new Map();         // per-tag tri-state chips: tag -> true (only cards carrying it; the ticked tags OR or AND together per store.tagFilterMode) / false (hide every card carrying it). Absent = that chip is off.
let taggedFilter=null;           // tri-state checkbox in front of "Tags:": null = off, true = only tagged cards, false = only untagged cards. Runtime-only, starts off.
let codeFilter=null;             // tri-state "Code" checkbox: null = off, true = only cards whose session committed somewhere, false = only ones that didn't. Runtime-only, starts off.
let checklistFilter=null;        // tri-state checklist checkbox: null = off, true = only cards whose summary-notes checklists are all ticked, false = only ones with a box still to tick. Cards without a checklist pass neither. Runtime-only, starts off.
let parkedFilter=null;           // tri-state parked checkbox: null = off, true = only cards with a parked (yellow) tag, false = only ones without. Runtime-only, starts off.
let liveFilter=new Set();        // the Live buttons lit: empty = off; 'busy' = cards Claude is working in right now, 'idle' = ones open where Claude has finished its turn, 'waiting' = ones where Claude is stopped until you answer (needs you), 'closed' = sessions no Claude Code process holds. Several lit (ctrl+click) show any of them. Runtime-only, starts off.
let liveSessions=new Map();      // session id -> {status, sinceUtc, waitingFor} for every session a running Claude Code process holds (PUSH.live). A session not in it isn't running.
let liveRedrawOwed=false;        // a session started or finished under the Live filter while the board was paused: redraw once it isn't (flushPending)
let projectFilter='';            // a watched folder's path, or '' for every folder (runtime-only)
let dayFilterKeys=new Set();     // active quick-filter keys, OR'd (empty = All/off). Runtime-only, defaults off on every open.
let dayFilterAnchor=null;        // last plainly-clicked filter key — the anchor shift+click ranges from
let peek={bucket:null, timer:null, countdown:null, tick:null};   // press-and-hold on a bucket's count badge — runtime-only, see beginPeekHold
// ---- Claude usage ----
// The 5-hour and 7-day subscription windows live in the window's title bar, not
// on the board: the host polls them and formats the title itself, so there's
// nothing to render here. Refresh rides along with the board's Refresh button.

// The host's channel: WebView2's in the desktop app; in a browser served by the
// web host, the WebSocket stand-in for it (00-web-bridge.js); with neither, none —
// the standalone preview, which draws the demo board.
const bridge = window.chrome && window.chrome.webview ? window.chrome.webview
             : window.CSO_HOST && window.CSO_HOST.kind==='web' ? createWebBridge() : null;
