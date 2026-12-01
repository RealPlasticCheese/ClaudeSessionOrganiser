// Claude Session Organiser — the board script, part 11 of 14: Markdown, links and pictures.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.

// ---- Markdown ----
// A deliberately partial Markdown renderer for the summary notes, covering the
// subset a pasted Claude response actually uses: ATX headings, bold / italic /
// strikethrough, inline and fenced code, nested bullet and numbered lists,
// "- [ ]" / "- [x]" checklists, blockquotes, pipe tables, horizontal rules and
// links — plus <u>underline</u>, which Markdown has no mark of its own for, so
// the formatting buttons write it the way most Markdown viewers read it. Anything it doesn't
// recognise falls through as the literal text you typed — which is exactly what
// the plain-text card view shows anyway, so a failed parse never hides anything.
//
// Two rules keep it safe and predictable:
//   • Blocks are matched on the *raw* line and escaping happens at emit time,
//     never up front. Escaping first would turn "> quote" into "&gt; quote" and
//     the blockquote would stop being one.
//   • Every leaf of text goes through esc() before any tag is added, so the output
//     only ever contains the tags this code writes. Nothing pasted into a note can
//     inject markup, however it was authored.
const MD_FENCE=/^\s*(```+|~~~+)\s*(\S*)\s*$/;
const MD_HEAD=/^(#{1,6})\s+(.*)$/;
const MD_HR=/^\s*([-*_])\s*(?:\1\s*){2,}$/;
const MD_BULLET=/^(\s*)[-*+]\s+(.*)$/;
const MD_ORDERED=/^(\s*)(\d{1,9})[.)]\s+(.*)$/;
const MD_QUOTE=/^\s*>\s?(.*)$/;
const MD_TABLE_SEP=/^[\s|:-]*-[\s|:-]*$/;
// A checklist item is a list item whose text opens with [ ] or [x], then a space or
// nothing. MD_TASK reads that off the item's text; MD_TASK_LINE finds the same box on
// the raw source line — through any > quote markers and the list marker — so a tick
// in the rendered view can be written back into exactly the characters it came from.
const MD_TASK=/^\[([ xX])\](?:\s+(.*))?$/;
const MD_TASK_LINE=/^((?:\s*>\s?)*\s*(?:[-*+]|\d{1,9}[.)])\s+\[)[ xX](?=\](?:\s|$))/;
// When a box was ticked, on the end of its line: " [Completed: dd/MM/yy HH:mm]", in
// the board's own stamp format (clock). setTaskMark puts it on and takes it off.
const MD_TASK_DONE=/[ \t]*\[Completed: \d{2}\/\d{2}\/\d{2} \d{2}:\d{2}\][ \t]*$/;
// Only web and mail links are ever made clickable. Anything else stays literal
// text, so a note can't hand the shell a scheme that launches something — see
// OpenExternalUrl on the host, which enforces the same rule again.
function mdUrl(u){ return /^(https?:\/\/|mailto:)[^\s"'<>]+$/i.test(u) ? u : null; }
// The anchor every link on the board is built from, wherever it came from. Ctrl+click
// is the gesture that opens one (see wireLinks), so the tooltip says so rather than
// just repeating the address.
function linkHtml(href, text){ return `<a class="lnk" href="${esc(href)}" data-mdlink title="Ctrl+click to open in your browser — ${esc(href)}">${text}</a>`; }
// A path is a different kind of link and gets a different attribute: the host reveals
// it in Explorer rather than opening it (RevealLocalPath), so nothing a note names can
// be launched by clicking it. No href — there is no address here to navigate to.
function pathHtml(path, text){ return `<a class="lnk" data-path="${esc(path)}" title="Ctrl+click to show in Explorer — ${esc(path)}">${text}</a>`; }
// A session id written in a note is a third kind of link: it goes nowhere on disk
// and nowhere on the web — it drops its short form into the Search sessions box,
// the same thing the fork-family and git-tree searches do.
function sidHtml(short, text){ return `<a class="lnk" data-sid="${esc(short)}" title="Ctrl+click to search the board for session ${esc(short)}">${text}</a>`; }
// ---- images lifted out of a transcript ----
// A pasted screenshot reaches the board as a Markdown image whose target is the
// file the reader wrote it to (SessionImages, host side). A path is what belongs
// in stored text — it survives in a card's notes, it means something to Explorer,
// and it doesn't depend on a host that exists only while the app is running — but
// a page can't load one, so it becomes a URL here, at the moment of drawing.
//
// Extensions the board is willing to put in an <img>: an image block whose
// media_type the host didn't recognise is written as .bin and stays a link.
const IMG_EXT=/\.(png|jpe?g|gif|webp|bmp)$/i;
// The URL for a file:// URI inside the image cache, or null for anything else — a
// path elsewhere on disk, a web address, an unknown extension. The cache is the
// only folder outside the install directory the WebView is mapped to, so refusing
// everything else is also what stops a reference typed into a note from reaching
// the rest of the machine.
function imgSrc(u){
  if(!imagesRoot || !imagesBase) return null;          // demo mode: no host, no cache
  const uri=String(u||'');
  if(uri.length<=imagesRoot.length) return null;
  if(uri.slice(0,imagesRoot.length).toLowerCase()!==imagesRoot.toLowerCase()) return null;
  const rest=uri.slice(imagesRoot.length);
  if(!rest || rest.includes('..') || !IMG_EXT.test(rest)) return null;
  return imagesBase+rest;
}
// The same URI as a local path, for the reveal-in-Explorer gesture. file:///C:/x
// is a drive path; file://server/share is a UNC one and keeps its two slashes.
function imgFilePath(u){
  const uri=String(u||'');
  if(!/^file:\/\//i.test(uri)) return '';
  const rest=uri.slice(7);
  let path;
  if(rest.startsWith('/')) path=rest.slice(1);
  else path='//'+rest;
  try{ path=decodeURIComponent(path); }catch{ /* leave it encoded rather than lose it */ }
  return path.replace(/\//g,'\\');
}
// One image, ready to drop into a document. Null when the target isn't a cached
// image, which is the caller's cue to render what it would have rendered before —
// a link, or the raw text.
function imgHtml(alt, uri){
  const src=imgSrc(uri);
  if(!src) return null;
  const path=imgFilePath(uri);
  const label=alt||'image';
  return `<a class="imglink" data-img="${esc(src)}" data-imgalt="${esc(label)}"${path?` data-path="${esc(path)}"`:''}`
       + ` title="Click to see it full size — Ctrl+click to show the file in Explorer">`
       + `<img class="md-img" src="${esc(src)}" alt="${esc(label)}" loading="lazy"></a>`;
}
// What an image reference looks like in stored text. Shared by the Markdown
// renderer and by the report's prompt view, which is not Markdown and pulls them
// out by hand.
const MD_IMAGE=/!\[([^\]\n]*)\]\(([^)\s]+)\)/g;
// Undo esc(). linkify works on already-escaped text, so a URL it matches can carry
// entities — "&amp;" in a query string — that the href itself must not. &amp; is
// undone last, or "&amp;lt;" would come back as "<".
function unesc(t){ return String(t).replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&'); }
// What linkify hunts for, in one pass so the leftmost thing on a line wins:
//   1. a web or mail address, ending at whitespace or a backslash (a URL never
//      contains one, and stopping there keeps an adjacent Windows path out of it);
//   2. a local, UNC or file:// path — greedy to the end of the LINE, because a
//      Windows path may contain spaces ("C:\tmp\Release notes 2.4"). How much of that
//      line is really the path is decided in pathMatch below.
//   3. a session id — a whole GUID, or the 8-hex short form on its own.
// The bare "www." form refuses a preceding \ or / so the host of a UNC path
// (\\www.corp.local\share) doesn't read as a website. A backtick ends either kind:
// it's how a pasted response wraps a path, and it is never part of one.
// The id comes last of the three, so an id inside a URL or a .jsonl path is left to
// whichever of those started first — leftmost wins, and both start before it does.
// The text is escaped by now, so a "<" or ">" that ends a link arrives as &lt; or
// &gt; — the </u> closing an underlined link, say — and neither can be part of a URL
// or a Windows path.
const LINK_SCAN=/(?:https?:\/\/|mailto:|(?<![\\/\w.])www\.)(?:(?!&[lg]t;)[^\s<>\\`])+|(?:file:\/\/\/?(?:(?!&[lg]t;)[^\s<>\\`])+|(?:[A-Za-z]:\\|\\\\)(?:(?!&[lg]t;)[^\n<>|?*`])*)|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b[0-9a-f]{8}\b/gi;
// The same id shapes, anchored, for telling one match from the others. Whether the
// id belongs to a session on the board is not asked: the search it runs answers that
// for itself, and an id that matches nothing simply empties the board like any other
// search that found nothing.
const SID_TOKEN=/^[0-9a-f]{8}(?:(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})?$/i;
// The URL half of that, without /g — a sticky lastIndex on a shared regex makes
// .test() alternate true/false across calls, which is never what a check wants.
const HAS_BARE_URL=/(?:https?:\/\/|mailto:|(?<![\\/\w.])www\.)[^\s<>\\]/i;
// Trailing punctuation is nearly always the sentence's, not the link's. Entities are
// peeled first so the ";" ending "&amp;" is never read as punctuation, and a closing
// bracket only goes if the link didn't open it itself. Returns [link, tail].
// An emphasis mark on the end is the emphasis closing (**see https://x.com**), not
// part of the address: a * or a ~~ always — no address ends in one — and a _ or a lone
// ~ when `marked` says one of them sits just in front of the link too, since a path
// can end in either (a backup file's name~).
function trimLinkTail(m, marked=false){
  const pairs={')':'(', ']':'[', '}':'{'};
  let tail='';
  for(;;){
    const ent=m.match(/&(?:amp|lt|gt|quot);$/) || m.match(/~{2,}$/);
    if(ent){ m=m.slice(0,-ent[0].length); tail=ent[0]+tail; continue; }
    const ch=m.slice(-1);
    if('.,;:!?\'* \t'.includes(ch) || (marked && '_~'.includes(ch))){ m=m.slice(0,-1); tail=ch+tail; continue; }
    if(pairs[ch] && m.split(ch).length > m.split(pairs[ch]).length){ m=m.slice(0,-1); tail=ch+tail; continue; }
    break;
  }
  return [m, tail];
}
// How much of a path match to actually take. Spaces are the problem: they're legal in
// a Windows path and they're also how prose separates words, and no amount of staring
// at "C:\tmp\report and the rest" settles which it is. So the rule is positional — a
// path gets to span spaces only when it has its line to itself, which is how a pasted
// path almost always arrives. Inside a sentence it stops at the first space.
// Either way it stops early if a second link starts inside it.
// A path wrapped in backticks, quotes or brackets is explicitly bounded, so it can
// hold spaces wherever it sits in the line — and that is how a pasted response writes
// one: "file created at `C:\tmp\Alice export of album IDs\report.csv`". Bold, italic,
// strikethrough and underline marks round it bound it the same way.
const PATH_FENCE={'`':'`', '&quot;':'&quot;', '\'':'\'', '(':')', '[':']', '{':'}', '*':'*', '~~':'~~', '&lt;u&gt;':'&lt;/u&gt;'};
function fencedPath(text, before){
  for(const open in PATH_FENCE){
    if(!before.endsWith(open)) continue;
    const i=text.indexOf(PATH_FENCE[open]);
    return i>=0 ? text.slice(0,i) : text;
  }
  return null;
}
function pathMatch(text, before){
  const fenced=fencedPath(text, before);
  if(fenced!==null) return fenced;
  const ownLine=/(^|\n)[ \t]*$/.test(before);   // nothing but whitespace to our left
  // A second link further along means the line is prose that mentions a path, not a
  // line that *is* one — so the space rule below applies even at the start of a line.
  const second=text.slice(1).search(/https?:\/\/|mailto:|\s(?:[A-Za-z]:\\|\\\\)/);
  if(ownLine && second<0) return text;          // the line is the path, spaces and all
  if(second>=0) text=text.slice(0, second+1);
  // Inside a sentence a space ends the path — unless the word after it carries a
  // separator of its own, which means the path simply had a space in it.
  let cut=text.search(/\s/);
  while(cut>=0){
    const rest=text.slice(cut+1);
    if(!/^[^\s]*\\/.test(rest)) break;          // next word has no backslash: prose
    const nx=rest.search(/\s/);
    cut = nx<0 ? -1 : cut+1+nx;
  }
  return cut>=0 ? text.slice(0,cut) : text;
}
// Bare URLs and paths — the ones nobody wrote [like this](…) — made clickable. Takes
// text that is ALREADY escaped and returns HTML, so it's always the last thing done
// to a fragment. `hold` lets a caller park the finished anchor behind a placeholder
// so its own later passes can't chew on a link that contains _ or *.
//
// Scanning is a loop rather than a .replace() because a match can be given back in
// part: whatever a path doesn't claim has to be re-scanned, or the URL after it on
// the same line would never be seen.
function linkify(escaped, hold){
  const keep = hold || (h=>h);
  const s=String(escaped);
  const re=new RegExp(LINK_SCAN.source, 'gi');   // a fresh lastIndex per call
  let out='', last=0, m;
  while((m=re.exec(s))!==null){
    const start=m.index;
    let text=m[0];
    const isPath=/^(?:file:|[A-Za-z]:\\|\\\\)/i.test(text);
    const isSid=!isPath && SID_TOKEN.test(text);
    if(isPath) text=pathMatch(text, s.slice(0,start));
    let tail;
    // An id ends exactly where the scan said it does — there is no sentence
    // punctuation inside it to peel off.
    if(!isSid) [text, tail] = trimLinkTail(text, /[*_~]$/.test(s.slice(0,start)));
    let html=text;
    if(text){
      const raw=unesc(text);
      if(isSid){
        // Whole GUID or short form, the search is on the short form — that's what
        // the board's search box is filled with everywhere else.
        html=keep(sidHtml(shortSessionId(raw).toLowerCase(), text));
      } else if(isPath){
        html=keep(pathHtml(raw, text));
      } else {
        // A bare "www.x" has no scheme; https is the only one worth guessing.
        const href=mdUrl(/^www\./i.test(raw) ? 'https://'+raw : raw);
        if(href) html=keep(linkHtml(href, text));
      }
    }
    out += s.slice(last, start) + html;
    last = start + text.length;
    re.lastIndex = last;                        // hand back the tail to be re-scanned
    if(!text) re.lastIndex = start + 1;         // ...but never stand still
  }
  return out + s.slice(last);
}
// ---- the full-size image view ----
// A transcript screenshot is shown small wherever it appears, because it sits in
// the middle of something to read. This is the other half of that bargain: one
// click and it fills the window. It holds no state worth keeping, so it opens and
// closes by hand rather than through a render.
//
// It opens fitted to the window, and from there it's a viewer: the wheel zooms
// about the pointer, a double-click on the picture goes to full resolution at the
// point clicked (and from any other zoom back to fitted), and a picture bigger than
// the window drags. So a click on the picture itself does nothing — it's where a
// drag starts — and only a click on the backdrop, or Escape, puts the view away.
let imgViewOpen=false;
// The picture as the view draws it: its natural size, the scale it's drawn at (CSS
// pixels per picture pixel), the window position of its top-left corner, and
// whether that scale is the fitted one — which a resize has to know, to refit it.
let imgView=null;
let imgPress=null;         // the mouse press in progress on the view, if any
const IMG_VIEW_PAD=28;     // a fitted picture's margin from the window edge
const IMG_ZOOM_MAX=8;      // the wheel stops at 8× full resolution
const IMG_CLICK_SLOP=4;    // how far a press can wander and still be a click
// The scale that fits the picture into a vw×vh window, margin and all. Never above
// 1: a picture smaller than the window is drawn at its own size, as it always was,
// rather than blown up to fill it.
function imgFitScale(nw, nh, vw, vh){
  return Math.min(1, Math.max(vw-2*IMG_VIEW_PAD, 1)/nw, Math.max(vh-2*IMG_VIEW_PAD, 1)/nh);
}
// Full resolution: one pixel of the picture to one pixel of the screen, which is
// what the view calls 100%. A CSS pixel is devicePixelRatio screen pixels — Windows'
// display scaling times the board's own zoom — so this is the scale that undoes both.
function imgFullScale(){ return 1/(window.devicePixelRatio||1); }
// No smaller than the lesser of fitted and full resolution, no bigger than
// IMG_ZOOM_MAX times the greater.
function imgClampScale(scale, fit, full){
  return Math.min(Math.max(fit, full)*IMG_ZOOM_MAX, Math.max(Math.min(fit, full), scale));
}
// Where one wheel event takes the scale. A mouse wheel's notch (100 pixels of
// deltaY) is 20%, and a touchpad's finer deltas zoom as finely. A step that would
// carry the scale past fitted or full resolution stops on it instead, so both are
// always a notch away and never overshot — and it lands on them exactly, which is
// what keeps full resolution crisp rather than a hair off it.
function imgWheelScale(scale, deltaY, deltaMode, fit, full){
  const px=deltaY*(deltaMode===1 ? 33 : deltaMode===2 ? 800 : 1);   // lines and pages, as pixels
  let next=imgClampScale(scale*Math.pow(1.2, -Math.max(-300, Math.min(300, px))/100), fit, full);
  for(const stop of [fit, full]){
    const crossed=(scale<stop && next>stop) || (scale>stop && next<stop);
    if(crossed || Math.abs(next-stop)<=stop*1e-9) next=stop;
  }
  return next;
}
// One axis of the picture's position. Narrower than the window, it's centred;
// wider, it moves, but never so far that a gap opens at either edge.
function imgClampAxis(pos, size, room){
  return size<=room ? (room-size)/2 : Math.min(0, Math.max(room-size, pos));
}
// The view at a new scale, with the point of the picture that was under (cx, cy)
// kept there — so a zoom goes into whatever the pointer is on.
function imgZoomAt(v, scale, cx, cy, vw, vh){
  const k=scale/v.scale;
  return {...v, scale, x:imgClampAxis(cx-(cx-v.x)*k, v.nw*scale, vw), y:imgClampAxis(cy-(cy-v.y)*k, v.nh*scale, vh)};
}
// The window the view has to work in, and the two scales everything is measured
// against — both of which move with the window's size and the screen's scaling.
function imgRoom(){
  const ov=document.getElementById('imgOverlay');
  const vw=ov.clientWidth, vh=ov.clientHeight;
  return {ov, vw, vh, fit:imgFitScale(imgView.nw, imgView.nh, vw, vh), full:imgFullScale()};
}
function openImgView(src, alt){
  const ov=document.getElementById('imgOverlay');
  if(!ov || !src) return;
  const label=alt||'image';
  // draggable=false: a press on the picture starts a pan, not a drag of the file.
  ov.innerHTML=`<img src="${esc(src)}" alt="${esc(label)}" draggable="false"><div class="img-cap">${esc(label)}</div>`;
  ov.style.display='block';
  imgViewOpen=true;
  imgView={label, nw:0, nh:0, scale:1, x:0, y:0, fitted:true, pressedIn:false};
  // It can only be placed once its size is known: straight away if the thumbnail
  // has already loaded it, which is nearly always, or else when it arrives. Until
  // then it stays hidden rather than showing for a frame at the wrong size.
  const img=ov.querySelector('img');
  const place=()=>{ if(imgView && img.isConnected && img.naturalWidth){ imgView.nw=img.naturalWidth; imgView.nh=img.naturalHeight; fitImgView(); } };
  const failed=()=>{ const cap=img.isConnected && ov.querySelector('.img-cap'); if(cap) cap.textContent=`${label} — couldn't be loaded · click anywhere, or press Escape, to close`; };
  if(img.complete) (img.naturalWidth ? place : failed)();
  else { img.addEventListener('load', place, {once:true}); img.addEventListener('error', failed, {once:true}); }
}
function closeImgView(){
  const ov=document.getElementById('imgOverlay');
  if(!ov) return;
  endImgPress();
  ov.style.display='none';
  ov.innerHTML='';                               // don't keep the bytes decoded behind a hidden layer
  ov.classList.remove('img-pannable');
  imgViewOpen=false;
  imgView=null;
}
// Fitted to the window and centred: how the view opens, what a double-click goes
// back to, and what a resize redoes while it's there.
function fitImgView(){
  if(!imgView || !imgView.nw) return;
  const r=imgRoom();
  imgView={...imgView, scale:r.fit, fitted:true, x:imgClampAxis(0, imgView.nw*r.fit, r.vw), y:imgClampAxis(0, imgView.nh*r.fit, r.vh)};
  drawImgView();
}
// Put the picture where imgView says, and have the caption say how big it's being
// drawn and what the mouse can do from here.
function drawImgView(){
  const r=imgRoom(), v=imgView;
  const img=r.ov.querySelector('img'), cap=r.ov.querySelector('.img-cap');
  if(!img || !v.nw) return;
  const w=v.nw*v.scale, h=v.nh*v.scale;
  const pannable=w>r.vw+0.5 || h>r.vh+0.5;
  // On whole screen pixels, so at full resolution each pixel of the picture lands
  // on one pixel of the screen rather than smeared across two.
  const dpr=window.devicePixelRatio||1, px=n=>Math.round(n*dpr)/dpr+'px';
  img.style.width=w+'px';
  img.style.height=h+'px';
  img.style.transform=`translate(${px(v.x)},${px(v.y)})`;
  img.style.visibility='visible';
  r.ov.classList.toggle('img-pannable', pannable);
  const hints=['scroll to zoom'];
  if(pannable) hints.push('drag to move');
  if(!v.fitted) hints.push('double-click to fit');
  else if(r.fit!==r.full) hints.push('double-click for full resolution');
  if(cap) cap.textContent=`${v.label} — ${Math.round(v.scale/r.full*100)}% · ${hints.join(', ')} · click outside it, or press Escape, to close`;
}
function onImgWheel(ev){
  // Taken whatever it does: the board behind mustn't scroll, and Ctrl+wheel — which
  // is also how a touchpad pinch arrives — zooms the picture here, not the board.
  ev.preventDefault();
  if(!imgView || !imgView.nw) return;
  const r=imgRoom();
  const scale=imgWheelScale(imgView.scale, ev.deltaY, ev.deltaMode, r.fit, r.full);
  if(scale===imgView.scale) return;
  imgView=imgZoomAt(imgView, scale, ev.clientX, ev.clientY, r.vw, r.vh);
  imgView.fitted=scale===r.fit;
  drawImgView();
}
function onImgDblClick(ev){
  // Only on the picture, and only once a click has begun in here: a double-click on
  // the thumbnail opens the view on its first half and finishes in it, and that
  // second half is still the thumbnail's.
  if(!imgView || !imgView.nw || !imgView.pressedIn || ev.target.tagName!=='IMG') return;
  ev.preventDefault();
  if(!imgView.fitted){ fitImgView(); return; }
  const r=imgRoom();
  imgView=imgZoomAt(imgView, r.full, ev.clientX, ev.clientY, r.vw, r.vh);
  imgView.fitted=r.full===r.fit;
  drawImgView();
}
function onImgPress(ev){
  if(ev.button!==0 || !imgView) return;
  ev.preventDefault();                           // no text selection, and no dragging the <img> out
  // A press past the first of its click sequence is the second half of a
  // double-click, which never closes the view — see onImgDblClick for whose it is.
  const first=!(ev.detail>1);
  if(first) imgView.pressedIn=true;
  const onImg=ev.target.tagName==='IMG';
  imgPress={x:ev.clientX, y:ev.clientY, x0:imgView.x, y0:imgView.y, onImg, first, moved:false};
  const ov=document.getElementById('imgOverlay');
  if(onImg && ov.classList.contains('img-pannable')) ov.classList.add('img-panning');
  // On the document, capture phase, like the column resize: the drag has to keep
  // going when the pointer leaves the picture, or the window.
  document.addEventListener('mousemove', onImgDrag, true);
  document.addEventListener('mouseup', onImgRelease, true);
}
function onImgDrag(ev){
  const p=imgPress;
  if(!p) return;
  if(!(ev.buttons&1)){ endImgPress(); return; }  // let go somewhere that never told us
  const dx=ev.clientX-p.x, dy=ev.clientY-p.y;
  if(Math.abs(dx)>IMG_CLICK_SLOP || Math.abs(dy)>IMG_CLICK_SLOP) p.moved=true;
  if(!p.onImg || !imgView.nw) return;
  const r=imgRoom();
  imgView={...imgView, x:imgClampAxis(p.x0+dx, imgView.nw*imgView.scale, r.vw), y:imgClampAxis(p.y0+dy, imgView.nh*imgView.scale, r.vh)};
  drawImgView();
}
function onImgRelease(ev){
  const p=imgPress;
  endImgPress();
  // Pressed and let go on the backdrop with no drag in between: the click that puts
  // the view away. A press that began on the picture never closes it, even when a
  // drag carries it past the edge and lets go outside.
  if(p && p.first && !p.onImg && !p.moved && ev.target===document.getElementById('imgOverlay')) closeImgView();
}
function endImgPress(){
  document.removeEventListener('mousemove', onImgDrag, true);
  document.removeEventListener('mouseup', onImgRelease, true);
  const ov=document.getElementById('imgOverlay');
  if(ov) ov.classList.remove('img-panning');
  imgPress=null;
}
// A resize refits a fitted picture. Otherwise the zoom stays as it was (within the
// new limits), and so does the picture's place, as far as the new edges allow.
function onImgResize(){
  if(!imgView || !imgView.nw) return;
  if(imgView.fitted){ fitImgView(); return; }
  const r=imgRoom();
  const scale=imgClampScale(imgView.scale, r.fit, r.full);
  imgView=imgZoomAt(imgView, scale, r.vw/2, r.vh/2, r.vw, r.vh);
  imgView.fitted=scale===r.fit;
  drawImgView();
}
// Attached once at startup, like wireLinks: the overlay survives every open and
// close, and only what's in it is replaced.
function wireImgView(){
  const ov=document.getElementById('imgOverlay');
  ov.addEventListener('wheel', onImgWheel, {passive:false});   // not passive: it has to call the scroll off
  ov.addEventListener('mousedown', onImgPress);
  ov.addEventListener('dblclick', onImgDblClick);
  window.addEventListener('resize', onImgResize);
  // Screen scaling can change with no resize at all — the window dragged onto a
  // monitor scaled differently — and full resolution moves with it. A media query
  // for the current ratio stops matching when it does, so that's what is watched,
  // re-armed for the new ratio each time.
  const watchScaling=()=>matchMedia(`(resolution: ${window.devicePixelRatio||1}dppx)`).addEventListener('change', ()=>{ onImgResize(); watchScaling(); }, {once:true});
  watchScaling();
}
// One handler for every link on the page — card fields and rendered notes alike.
// The anchors are rebuilt on each render, so wiring them individually would mean
// re-wiring them constantly; this is attached once instead.
//
// Capture phase, on the document: the click has to be taken before the card's own
// handler sees it, or following a link would toggle the card open at the same time.
// A plain click is deliberately left to whatever is underneath — the text a link
// sits in is a click target in its own right (a card body opens the card, the
// rendered notes drop into the editor), so only Ctrl+click means "open this".
// Either way the WebView never navigates: a real navigation would replace the
// board with the page, so the host opens the URL in your browser instead.
function wireLinks(){
  document.addEventListener('click', ev=>{
    const a=ev.target.closest && ev.target.closest('a[data-mdlink],a[data-path],a[data-sid]');
    if(!a) return;
    ev.preventDefault();
    // An image is the one link a PLAIN click does something with: the thing it
    // points at is already on screen, and what you want is a closer look. Ctrl+click
    // still means "show me the file", which falls through to the path branch below.
    if(!(ev.ctrlKey||ev.metaKey) && a.hasAttribute('data-img')){
      ev.stopPropagation();                      // ...and not "open the card underneath"
      openImgView(a.getAttribute('data-img'), a.getAttribute('data-imgalt'));
      return;
    }
    if(!(ev.ctrlKey||ev.metaKey)) return;
    ev.stopPropagation();
    // A path is shown in Explorer, never opened — see RevealLocalPath on the host.
    const path=a.getAttribute('data-path');
    const sid=a.getAttribute('data-sid');
    if(sid) runSidSearch(sid);
    else if(path) send(MSG.revealPath,{path});
    else send(MSG.openUrl,{url:a.getAttribute('href')});
  }, true);
  // Ctrl held = every link lights up (see body.ctrl-link), so what a Ctrl+click
  // would hit is visible before you press the button. Tracked rather than assumed:
  // the key can go up while the window is in the background, so a mouse move
  // re-syncs from whatever the real modifier state turns out to be.
  //
  // Ctrl held over a session id also lights up the card that id names (setSidHover),
  // so you can see whether it's already on screen — and which card it is — before
  // the click searches for it. The link under the pointer comes from the last mouse
  // event: a key event's target is whatever has focus, not what the mouse is over.
  let sidLink=null;
  const sync=(e, over)=>{
    if(over!==undefined) sidLink=over;
    const on=!!(e.ctrlKey||e.metaKey);
    document.body.classList.toggle('ctrl-link', on);
    setSidHover(on && sidLink && sidLink.isConnected ? sidLink.getAttribute('data-sid') : '');
  };
  const sidLinkAt=e=>e.target && e.target.closest ? e.target.closest('a[data-sid]') : null;
  document.addEventListener('keydown', e=>sync(e));
  document.addEventListener('keyup',   e=>sync(e));
  document.addEventListener('mousemove',e=>sync(e, sidLinkAt(e)));
  document.addEventListener('mouseout', e=>{ if(!e.relatedTarget) sync(e, null); });   // left the window
  window.addEventListener('blur', ()=>{ sidLink=null; document.body.classList.remove('ctrl-link'); setSidHover(''); });
}
// Is this card the one a Ctrl+hovered session id names? Compared on the short id,
// the same form the Ctrl+click search uses, so the card that lights up is the one
// the click would find. An item's 'item-…' id never matches an id link.
function isSidHover(id){ return !!sidHover && shortSessionId(id).toLowerCase()===sidHover; }
// Light up (or, with '', clear) the cards a session id names. Runs on every mouse
// move while the board is under the pointer, so an unchanged id costs nothing; a
// card drawn after this — a re-render mid-hover — picks the class up in cardEl.
function setSidHover(sid){
  sid=String(sid||'').toLowerCase();
  if(sid===sidHover) return;
  sidHover=sid;
  document.querySelectorAll('.card[data-card-id]').forEach(el=>el.classList.toggle('sid-hover', isSidHover(el.dataset.cardId)));
}
// Inline spans, on text that is ALREADY escaped. Code spans are lifted out first
// so their contents can't be re-read as emphasis, then put back at the end.
// Placeholders that park code spans and links while the emphasis passes run. Private-
// use code points rather than C0 controls: a note pasted from a terminal can carry
// NUL/SOH/STX, and those used to be mistaken for placeholders. Anything in the source
// that could collide is stripped first (CTRL_RE), together with the other C0 controls
// nothing renders anyway (tab, newline and carriage return are kept).
const SENT_CODE='\uE000', SENT_LINK='\uE001', SENT_SPLIT='\uE002';
const CTRL_RE=/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uE000-\uE002]/g;
function mdInline(t){
  const code=[];
  let s=String(t).replace(CTRL_RE,'').replace(/`([^`\n]+)`/g,(m,c)=>{ code.push(c); return SENT_CODE+(code.length-1)+SENT_CODE; });
  // Explicit [text](url) links first, then whatever bare URLs are left in the text.
  // Both are parked behind placeholders so the emphasis passes below can't chew on a
  // URL containing _ or * — for an explicit link only the opening tag is parked, so
  // its label still takes emphasis, unless the label is itself a URL (park the lot,
  // or linkify would nest a second anchor inside this one).
  const links=[];
  const hold=html=>{ links.push(html); return SENT_LINK+(links.length-1)+SENT_LINK; };
  // Images first, or the link pass below reads ![alt](src) as a stray "!" in front
  // of a link. One that doesn't point at a cached image is left exactly as it was
  // and falls through to that pass — the old behaviour, and the right one for a
  // reference the board can't resolve.
  s=s.replace(MD_IMAGE,(m,alt,url)=>{
    const html=imgHtml(unesc(alt), unesc(url));
    return html ? hold(html) : m;
  });
  s=s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g,(m,txt,url)=>{
    // A link to a file — a document dropped on the notes (saveNoteFiles) — is a
    // path, so it shows the file in Explorer like any other path does, never opens
    // it. Parked whole: a file name is not prose, and __init__.py isn't bold.
    if(/^file:\/\//i.test(url)) return hold(pathHtml(unesc(url), txt));
    const safe=mdUrl(url);
    if(!safe) return m;
    const [open,close]=linkHtml(safe,SENT_SPLIT).split(SENT_SPLIT);
    return HAS_BARE_URL.test(txt) ? hold(open+txt+close) : hold(open)+txt+close;
  });
  s=linkify(s, hold);
  // Bold may hold a single * — an *italic* word inside a bold sentence — but never
  // open on one, so ***both*** is bold inside italic rather than bold with a stray *.
  s=s.replace(/\*\*(?!\*)((?:[^*\n]|\*(?!\*))+)\*\*/g,'<strong>$1</strong>');
  s=s.replace(/__([^_\n]+)__/g,'<strong>$1</strong>');
  s=s.replace(/~~([^~\n]+)~~/g,'<del>$1</del>');
  // <u>…</u>, escaped by now like any other angle bracket in the text.
  s=s.replace(/&lt;u&gt;((?:(?!&lt;\/?u&gt;)[^\n])+)&lt;\/u&gt;/gi,'<u>$1</u>');
  // The leading/trailing non-word guards stop 2*3*4 turning into emphasis.
  s=s.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g,'$1<em>$2</em>');
  s=s.replace(/(^|[^\w_])_([^_\n]+)_(?=[^\w_]|$)/g,'$1<em>$2</em>');
  s=s.replace(/\uE001(\d+)\uE001/g,(m,n)=>links[n]);
  // Code spans come back last, linkified on the way in: a response writes a path or a
  // URL `like this` as often as not, and being in backticks is no reason for it to
  // stop being the thing you want to click. Nothing runs over them afterwards, so the
  // anchors this adds can't be chewed on by the emphasis passes above.
  return s.replace(/\uE000(\d+)\uE000/g,(m,n)=>`<code>${linkify(code[n])}</code>`);
}
// One list, including anything nested inside it. Indentation decides nesting: a
// deeper item opens a sub-list, a shallower one closes back out. An indented line
// with no marker is a continuation of the item above it. Returns the HTML plus the
// index of the first line that wasn't part of the list.
//
// A checklist item's box carries the number of the source line it was written on
// (`base` is where these `lines` start in the whole note — see mdToHtml), and it is
// drawn disabled: a record of what's done, wherever the Markdown is shown. The
// maximised card's notes are the one place that turns the boxes on (wireCardMax).
//
// `tasks`, when given, collects the list's checklist items as they're drawn — one
// array per list that has any, each item its state, its source line, its nesting
// depth and its words as plain text, and as HTML with only the links left in — which
// is how checklistOf reads a card's checklists without a second parser that could
// disagree with this one about what a box is.
//
// `origins` is mdToHtml's collector, handed down: each item's lines, as they're drawn.
function mdList(lines, start, base=0, tasks=null, origins=null){
  const items=[];
  let i=start;
  while(i<lines.length){
    const line=lines[i];
    const b=line.match(MD_BULLET), o=line.match(MD_ORDERED);
    if(b||o){
      const indent=(b?b[1]:o[1]).replace(/\t/g,'  ').length;
      const text=b?b[2]:o[3];
      const task=text.match(MD_TASK);
      const words=task ? task[2]||'' : text;
      // The words run to the end of the line, so that's where they start from.
      items.push({indent, tag:b?'ul':'ol', text:[words],
                  task: task ? {done:task[1]!==' ', line:base+i} : null,
                  origins:[{line:base+i, col:line.length-words.length}]});
      i++; continue;
    }
    // A blank line ends the list unless another item (or a continuation) follows —
    // that's a "loose" list, and the blank is just spacing inside it.
    if(!line.trim()){
      const nx=lines[i+1];
      if(nx!==undefined && (MD_BULLET.test(nx)||MD_ORDERED.test(nx)||/^\s{2,}\S/.test(nx))){ i++; continue; }
      break;
    }
    if(items.length && /^\s{2,}\S/.test(line)){
      const it=items[items.length-1];
      it.text.push(line.trim());
      it.origins.push({line:base+i, col:line.length-line.trimStart().length});
      i++; continue;
    }
    break;
  }
  let html='';
  const open=[], found=[];
  items.forEach(it=>{
    const li=it.task ? '<li class="task">' : '<li>';
    while(open.length && it.indent < open[open.length-1].indent) html+=`</li></${open.pop().tag}>`;
    if(!open.length || it.indent > open[open.length-1].indent){
      open.push({indent:it.indent, tag:it.tag});
      html+=`<${it.tag}>${li}`;
    } else if(it.tag!==open[open.length-1].tag){
      html+=`</li></${open.pop().tag}>`;
      open.push({indent:it.indent, tag:it.tag});
      html+=`<${it.tag}>${li}`;
    } else {
      html+='</li>'+li;
    }
    const inner=it.text.map(t=>mdInline(esc(t))).join('<br>');
    if(it.task){
      html+=`<input type="checkbox" class="md-task" data-task-line="${it.task.line}"${it.task.done?' checked':''} disabled>`;
      // Plain text from the item's own HTML: it holds only tags mdInline wrote, and
      // no attribute of theirs carries a raw "<" or ">", so stripping them is safe.
      // The checklist popup takes the same words with the link anchors kept, so a
      // URL, path or session id in an item Ctrl+clicks there as it does here. A
      // picture goes from both, its anchor and all.
      if(tasks){
        const words=inner.replace(/<br>/g,' ');
        found.push({done:it.task.done, line:it.task.line, depth:open.length-1,
                    text:unesc(words.replace(/<[^>]*>/g,'')).trim(),
                    html:words.replace(/<a class="imglink"[^>]*><img[^>]*><\/a>/g,'').replace(/<(?!\/?a[\s>])[^>]*>/g,'').trim()});
      }
    }
    if(origins) origins.push(...it.origins);
    html+=inner;
  });
  while(open.length) html+=`</li></${open.pop().tag}>`;
  if(tasks && found.length) tasks.push(found);
  return {html, next:i};
}
// `base` is the number of the note's line that `source` starts on. It's only ever
// passed by the blockquote branch below, which renders its body as a note of its own:
// a quote's body has one line per quoted line, so counting on from where the quote
// began keeps a checklist box inside it pointing at the right line of the whole note.
// `tasks` is mdList's collector, handed down to every list, quoted ones included.
//
// `origins`, when given, collects where each row of text that's drawn came from — a
// paragraph line, a list item or a line carried on under one, a heading, a table row,
// a line of code — as {line, col}: the source line, and the column on it where the
// row's text starts, after any #, list marker, checkbox or "> " in front of it. One
// per row, in the order they're drawn, so the nth <p>, <br>, <li>, <h1>…<h6>, <tr>,
// <pre> or line break inside a <pre> in the output is the nth entry. mdTextMap reads
// a click in the rendered notes back to the source with it.
function mdToHtml(source, base=0, tasks=null, origins=null){
  const lines=String(source||'').replace(CTRL_RE,'').replace(/\r\n?/g,'\n').split('\n');
  let out='', i=0, para=[];
  // Lines inside a paragraph are joined with <br>: a pasted document tends to hard
  // wrap one sentence per line, and collapsing those into flowing prose would
  // reshape it into something the author didn't write.
  const flushPara=()=>{
    if(!para.length) return;
    out+='<p>'+para.map(k=>mdInline(esc(lines[k]))).join('<br>')+'</p>';
    if(origins) para.forEach(k=>origins.push({line:base+k, col:0}));
    para=[];
  };
  const cells=row=>{
    let t=row.trim();
    if(t.startsWith('|')) t=t.slice(1);
    if(t.endsWith('|')) t=t.slice(0,-1);
    return t.split('|').map(x=>x.trim());
  };
  while(i<lines.length){
    const line=lines[i];
    // Fenced code — verbatim, no inline parsing, closed by a bare run of the same
    // marker (or by the end of the note, so an unterminated fence still renders).
    const fence=line.match(MD_FENCE);
    if(fence){
      flushPara();
      const marker=fence[1][0], body=[], from=i+1;
      i++;
      while(i<lines.length){
        const t=lines[i].trim();
        if(t.length>=3 && t[0]===marker && /^[`~]+$/.test(t)){ i++; break; }
        body.push(lines[i]); i++;
      }
      // Linkified for the same reason as an inline code span: a path in a block of
      // pasted output is still a path you want to open.
      out+=`<pre><code>${linkify(esc(body.join('\n')))}</code></pre>`;
      // A row per line of code — and one even when there are none, for the <pre>.
      if(origins) for(let k=0; k<Math.max(1, body.length); k++) origins.push({line:base+from+k, col:0});
      continue;
    }
    if(!line.trim()){ flushPara(); i++; continue; }
    if(MD_HR.test(line)){ flushPara(); out+='<hr>'; i++; continue; }
    const head=line.match(MD_HEAD);
    if(head){
      flushPara();
      const n=head[1].length;
      out+=`<h${n}>${mdInline(esc(head[2].trim()))}</h${n}>`;
      if(origins) origins.push({line:base+i, col:line.length-head[2].length});
      i++; continue;
    }
    if(MD_QUOTE.test(line)){
      flushPara();
      const body=[], cut=[], from=i, first=origins ? origins.length : 0;
      // Each pass strips one "> ", so nested quotes recurse and always terminate.
      while(i<lines.length && MD_QUOTE.test(lines[i])){
        const q=lines[i].match(MD_QUOTE)[1];
        body.push(q);
        cut.push(lines[i].length-q.length);
        i++;
      }
      out+=`<blockquote>${mdToHtml(body.join('\n'), base+from, tasks, origins)}</blockquote>`;
      // The body's columns are counted from after the "> " it lost, line by line.
      if(origins) for(let k=first; k<origins.length; k++) origins[k].col+=cut[origins[k].line-base-from];
      continue;
    }
    // A pipe table is a header row followed by a |---|---| separator. Without the
    // separator the pipes are just text, which is what a note usually means.
    if(line.includes('|') && i+1<lines.length && lines[i+1].includes('-') && MD_TABLE_SEP.test(lines[i+1])){
      flushPara();
      const head=cells(line);
      const aligns=cells(lines[i+1]).map(a=>{
        const l=a.startsWith(':'), r=a.endsWith(':');
        return l&&r ? 'center' : r ? 'right' : l ? 'left' : '';
      });
      if(origins) origins.push({line:base+i, col:0});
      i+=2;
      const rows=[];
      while(i<lines.length && lines[i].trim() && lines[i].includes('|')){
        rows.push(cells(lines[i]));
        if(origins) origins.push({line:base+i, col:0});
        i++;
      }
      const al=n=>aligns[n] ? ` style="text-align:${aligns[n]}"` : '';
      const th=head.map((c,n)=>`<th${al(n)}>${mdInline(esc(c))}</th>`).join('');
      const tb=rows.map(r=>'<tr>'+head.map((_,n)=>`<td${al(n)}>${mdInline(esc(r[n]||''))}</td>`).join('')+'</tr>').join('');
      out+=`<div class="md-table"><table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table></div>`;
      continue;
    }
    if(MD_BULLET.test(line)||MD_ORDERED.test(line)){
      flushPara();
      const r=mdList(lines,i,base,tasks,origins);
      out+=r.html;
      i=r.next;
      continue;
    }
    para.push(i);
    i++;
  }
  flushPara();
  return out;
}
// A ticked or unticked checklist box, written back into the Markdown: line `line` of
// `source` gets `x` or a space in its brackets, and a tick stamps the end of the line
// with when it was done (MD_TASK_DONE). An untick takes the stamp off, and a tick
// replaces one already there — left behind by a hand edit, say — rather than adding a
// second. Nothing else in the note moves. Lines are counted exactly as mdToHtml
// counts them, line endings and all, which is what makes a box's data-task-line an
// address in the source. Null when that line isn't a checklist item — the note
// changed since the box was drawn.
function setTaskMark(source, line, done){
  const parts=String(source||'').split(/(\r\n?|\n)/);   // lines at the even indexes, their endings between
  const k=2*line;
  if(!(line>=0) || k>=parts.length || !MD_TASK_LINE.test(parts[k])) return null;
  const item=parts[k].replace(MD_TASK_LINE, (m,pre)=>pre+(done?'x':' ')).replace(MD_TASK_DONE,'');
  parts[k]=done ? item.replace(/[ \t]+$/,'')+` [Completed: ${clock(new Date())}]` : item;
  return parts.join('');
}
// ---- from the rendered notes back to their source ----
// A click on the maximised card's rendered notes opens the editor with the caret on
// the character that was clicked (setNotesMode), so a place in what's drawn has to be
// found again in the Markdown it was drawn from. The renderer keeps no record of that
// as it goes, but it doesn't need to: what it draws is the source's own characters in
// the source's order. Markdown only ever leaves things out — a #, the **, a list
// marker, a link's (url), a picture — and never adds a word. So each run of drawn text
// is found in the source by searching on from where the run before it was found.
//
// Two things keep the search from settling on the wrong copy of a short run. Each row
// of text starts it afresh, from where mdToHtml's `origins` says that row's text
// begins — past its # or list marker, on its own line — so nothing left out of one row
// can be taken for the next. And a link's (url) and a picture are stepped over whole,
// so the "." after a link is never found inside the address.
const MD_ROW_TAGS=new Set(['p','br','li','h1','h2','h3','h4','h5','h6','tr','pre']);
// What a [label](url) leaves in the source after its label's last drawn character:
// any emphasis, underline or code marks closing inside the label, then the ](url).
const MD_LINK_TAIL=/(?:[*_~`]|<\/u>)*\]\([^)\s]+\)/i;
// The rendered notes' text — what Range.toString() reads off the drawn page — and
// where its runs came from: segs of {v, n, s, e}, the n characters from text offset v
// being the source's from s on, and the place just after them source e. A run the
// search couldn't place is `lost`, and every place in it stands for s. Offsets are
// into the text with control characters dropped, as mdToHtml drops them (`clean`);
// `at` maps one back to the source as given.
//
// The same walk notes what the formatting buttons need to know (mdFormatCore): the
// row or table cell each run is drawn in (`cell`) and whether it's in a fenced block
// (`pre`); the fenced blocks themselves, by the source lines their code is on
// (`blocks`); and the inline formats as `spans` — every bold, italic, underline,
// strikethrough, code span and link, the drawn text it covers and where its marks
// are in the source (mdSpanMarks).
function mdTextMap(source){
  const raw=String(source||''), at=[];
  let clean='', from=0;
  const keep=end=>{ clean+=raw.slice(from, end); for(let i=from; i<end; i++) at.push(i); };
  for(const m of raw.matchAll(CTRL_RE)){ keep(m.index); from=m.index+1; }
  keep(raw.length);
  at.push(raw.length);
  const starts=[0];
  for(const m of clean.matchAll(/\r\n?|\n/g)) starts.push(m.index+m[0].length);
  const origins=[];
  const html=mdToHtml(clean, 0, null, origins);
  const rowStart=r=>{
    const o=origins[r], ls=o && starts[o.line];
    return ls===undefined ? clean.length : Math.min(ls+o.col, clean.length);
  };
  let text='', row=-1, pos=0, end=clean.length, cell=0, inPre=false, block=null;
  const segs=[], spans=[], open=[], blocks=[];
  const nextRow=()=>{ row++; cell++; pos=rowStart(row); end=Math.max(pos, rowStart(row+1)); };
  const run=piece=>{
    if(!piece) return;
    const i=clean.indexOf(piece, pos);
    if(i>=0 && i+piece.length<=end){ segs.push({v:text.length, n:piece.length, s:i, e:i+piece.length, cell, pre:inPre}); pos=i+piece.length; }
    else segs.push({v:text.length, n:piece.length, s:pos, e:pos, cell, pre:inPre, lost:true});
    text+=piece;
  };
  // A line break inside a block of code: the end of this line, then the next row —
  // in a quote, past the "> " the drawn text leaves out.
  const lineBreak=()=>{
    const v=text.length, s=pos;
    text+='\n';
    nextRow();
    segs.push({v, n:1, s, e:pos, cell, pre:inPre});
  };
  const line=()=>origins[row] ? origins[row].line : 0;
  const tail=new RegExp(MD_LINK_TAIL.source, 'iy'), img=new RegExp(MD_IMAGE.source, 'g');
  // The output holds only the tags this file writes, and esc() leaves no "<" or ">"
  // inside any of their attributes, so splitting on tags is exact.
  for(const part of html.split(/(<[^>]*>)/)){
    if(!part) continue;
    if(part[0]!=='<'){ unesc(part).split('\n').forEach((piece, n)=>{ if(n) lineBreak(); run(piece); }); continue; }
    const m=/^<(\/?)(\w+)/.exec(part);
    if(!m) continue;
    const name=m[2].toLowerCase(), closing=!!m[1];
    if(!closing && MD_ROW_TAGS.has(name)) nextRow();
    else if(!closing && (name==='td' || name==='th')) cell++;
    if(name==='pre'){
      if(!closing){ inPre=true; block={ks:text.length, first:line()}; }
      else if(block){ inPre=false; blocks.push({...block, ke:text.length, last:line()}); block=null; }
    }
    // A span opens with the place its marks start from and closes by name — the
    // renderer can cross two (**a *b***), and the browser sorts that out when it draws.
    // A link notes whether it's a web link, which decides whether its words are prose.
    const kind=MD_SPAN_TAGS[name];
    if(kind && !(kind==='code' && inPre)){
      if(!closing){ const sp={kind, open:pos, from:segs.length, depth:open.length, web:/\sdata-mdlink/.test(part)}; open.push(sp); spans.push(sp); }
      else { const i=open.map(x=>x.kind).lastIndexOf(kind); if(i>=0) open.splice(i,1)[0].to=segs.length; }
    }
    if(closing && name==='a'){ tail.lastIndex=pos; if(tail.test(clean)) pos=tail.lastIndex; }
    else if(!closing && name==='img'){
      img.lastIndex=pos;
      const p=img.exec(clean);
      if(p && p.index+p[0].length<=end) pos=p.index+p[0].length;
    }
    // <u> and </u> are the one markup with letters in it, and a "u", "<" or ">" in the
    // text beside one mustn't be found inside it.
    else if(name==='u'){
      const i=clean.toLowerCase().indexOf(closing ? '</u>' : '<u>', pos);
      if(i>=0 && i<end) pos=i+(closing ? 4 : 3);
    }
  }
  return {text, segs, at, clean, blocks, spans:mdSpanMarks(clean, segs, spans, text)};
}
// The tags mdInline writes for inline formats, as the format each one is. Code inside
// a <pre> belongs to the block, not to a span.
const MD_SPAN_TAGS={strong:'bold', em:'italic', u:'under', del:'strike', code:'code', a:'link'};
// The marks mdSpanMarks reads: emphasis runs, underline tags, a backtick, a link's
// "[" and its "](url)".
const MD_MARK=/<\/?u>|\*\*|__|~~|\*|_|`|\[|\]\([^)\s]*\)/iy;
function mdMarkKind(t, closing){
  if(t==='**' || t==='__') return 'bold';
  if(t==='*' || t==='_') return 'italic';
  if(t==='~~') return 'strike';
  if(t==='`') return 'code';
  const l=t.toLowerCase();
  if(l==='<u>' || l==='</u>') return (l==='</u>')===closing ? 'under' : null;
  if(t==='[') return closing ? null : 'link';
  return closing ? 'link' : null;
}
// The marks in clean[from, to), left to right. With `stop` the first character that
// isn't one ends the list; without, it's stepped over.
function mdMarks(clean, from, to, stop){
  const re=new RegExp(MD_MARK.source, 'iy'), out=[];
  for(let i=from; i<to;){
    re.lastIndex=i;
    const m=re.exec(clean);
    if(m){ out.push({t:m[0], pos:i, len:m[0].length}); i=re.lastIndex; continue; }
    if(stop) break;
    i++;
  }
  return out;
}
// Where each span is and where its marks are. Its text is its first run to its last:
// ks..ke drawn, cs..ce in the source. Its opening mark is in the markup between the
// end of the text before it and its first character — along with those of anything
// else that starts on that character, inside it or around it — and its closing mark in
// the markup after its last, up to the next text. Each stretch is read for marks, and
// the innermost span takes the mark of its kind nearest its text, the next one out the
// next one along, and so on. Where those marks are the same characters (***both***)
// which ones go to which span makes no difference: taking out any two * of three
// leaves the same text. A bare link has no marks — its words are the whole of it — so
// it gets empty ones, at either end of its text.
//
// `o` and `c` are {pos, len} for the two marks, or null where none was found. A span
// with no text (a picture's link) is dropped. A link is `whole` when mdInline parked
// it whole, words and all, so nothing inside it is ever read as a format: every link
// but a [label](https://…) whose label isn't itself an address.
function mdSpanMarks(clean, segs, spans, text){
  const live=[];
  for(const sp of spans){
    const mine=segs.slice(sp.from, sp.to ?? segs.length).filter(g=>g.n);
    if(!mine.length) continue;
    const a=mine[0], z=mine[mine.length-1];
    live.push({kind:sp.kind, depth:sp.depth, open:sp.open, web:sp.web, ks:a.v, ke:z.v+z.n, cs:a.s, ce:z.e,
               cell:a.cell, lost:mine.some(g=>g.lost), o:null, c:null});
  }
  const groups=key=>{
    const m=new Map();
    for(const sp of live){ const k=key(sp); if(!m.has(k)) m.set(k, []); m.get(k).push(sp); }
    return [...m.values()].map(g=>g.sort((x,y)=>y.depth-x.depth));   // innermost first
  };
  for(const group of groups(sp=>sp.cs)){
    const marks=mdMarks(clean, Math.min(...group.map(sp=>sp.open)), group[0].cs, false);
    for(const sp of group) for(let i=marks.length-1; i>=0; i--)
      if(marks[i] && mdMarkKind(marks[i].t, false)===sp.kind){ sp.o={pos:marks[i].pos, len:marks[i].len}; marks[i]=null; break; }
  }
  for(const group of groups(sp=>sp.ce)){
    const marks=mdMarks(clean, group[0].ce, clean.length, true);
    // A link with no "[" of its own is a bare one — an id linkified inside a label, say —
    // and the "](url)" after it belongs to the link around it.
    for(const sp of group) if(!(sp.kind==='link' && !sp.o)) for(let i=0; i<marks.length; i++)
      if(marks[i] && mdMarkKind(marks[i].t, true)===sp.kind){ sp.c={pos:marks[i].pos, len:marks[i].len}; marks[i]=null; break; }
  }
  for(const sp of live) if(sp.kind==='link'){
    sp.whole=!(sp.web && sp.o && !HAS_BARE_URL.test(text.slice(sp.ks, sp.ke)));
    if(!sp.o) sp.o={pos:sp.cs, len:0};
    if(!sp.c) sp.c={pos:sp.ce, len:0};
  }
  return live;
}
// The source offset of the place `k` characters into the rendered notes' text. Where k
// falls between two runs — the end of a bold word and the space after it — `back`
// takes the end of the run before (inside the closing **) over the start of the one
// after (past it), which is how the click that found k leaned.
function mdSourceOffset(source, k, back=false){
  const {segs, at}=mdTextMap(source);
  const c=mdCleanOffset(segs, k, back);
  // Leaning back, the place is just after the character before it; otherwise just
  // before the one after. Those differ only by a control character the text left out.
  return back && c>0 ? at[c-1]+1 : at[c];
}
// The same place as an offset into the clean text, from mdTextMap's runs.
function mdCleanOffset(segs, k, back){
  let fwd=null, bwd=null;
  for(const g of segs){
    if(k>=g.v && k<g.v+g.n){ fwd=g.lost ? g.s : g.s+k-g.v; break; }
    if(k===g.v+g.n) bwd=g.e;
  }
  return (back ? (bwd ?? fwd) : (fwd ?? bwd)) ?? (segs.length ? segs[segs.length-1].e : 0);
}
// And the other way: the place in the drawn text of clean offset c. Leaning forward
// it's at the first character drawn at or after c, leaning back just past the last one
// drawn before it — so a selection's two ends, taken in, never take in a mark.
function mdTextOffset(segs, c, back){
  if(back){
    for(let i=segs.length-1; i>=0; i--){ const g=segs[i]; if(!g.lost && g.s<c) return g.v+Math.min(g.n, c-g.s); }
    return 0;
  }
  for(const g of segs) if(!g.lost && g.e>c) return g.v+Math.min(g.n, Math.max(0, c-g.s));
  const z=segs[segs.length-1];
  return z ? z.v+z.n : 0;
}
// A raw offset — control characters and all — as an offset into the clean text: how
// many clean characters come before it.
function mdCleanOf(at, r){
  let lo=0, hi=at.length-1;
  while(lo<hi){ const mid=(lo+hi)>>1; if(at[mid]<r) lo=mid+1; else hi=mid; }
  return lo;
}
// ---- formatting: bold, italic, underline, strikethrough and code ----
// The maximised card's B / I / U / S / code buttons and their keys (Ctrl+B, Ctrl+I,
// Ctrl+U, Ctrl+Shift+X, Ctrl+E), in the rendered notes or the raw editor, and the
// keys in an open card's notes. They work the way a word processor's do — on what's
// drawn, not on the characters. Select a bold word and press Ctrl+B and it stops
// being bold, wherever its ** are; select half of a bold sentence and only that half
// does; select a sentence with a bold word in it and the whole sentence turns bold,
// the word's own ** taken out so the two don't fight. That takes knowing which text
// each format covers and where its marks are, which mdTextMap reads off the
// renderer's own output — so a format here is exactly one the rendered view draws.
//
// Everything is worked out on the source and comes back as new source text with the
// same words selected in it, so a second press takes the first back off and two
// different presses stack.
const MD_FORMATS={
  bold:  {open:'**',  close:'**'},
  italic:{open:'*',   close:'*'},
  under: {open:'<u>', close:'</u>'},
  strike:{open:'~~',  close:'~~'},
  code:  {open:'`',   close:'`'},
};
const MD_FMT_IN_CODE='Formatting can\'t go inside a code block — its marks would show as they are. Use the code button to take the block out of code first.';
const MD_FMT_PART_CODE='Part of that is in a code block — select inside the block to take it out of code, or outside it to make a new one.';
const MD_FMT_LOST='That text couldn\'t be matched to the notes\' Markdown, so it was left as it is.';
const MD_FMT_CODE_LINK='Code can\'t hold a link — it would show the link\'s Markdown instead. Select the words around the link, or inside its label.';
// Format drawn text k0..k1 of map m: {edits, S, E} — the edits (see mdApplyEdits) and
// the selection, trimmed of its outer spaces, as clean offsets of the text before
// them — or {refused} with why it can't, or null for nothing to do.
function mdFormatCore(m, k0, k1, kind){
  const F=MD_FORMATS[kind], text=m.text, ws=k=>/\s/.test(text[k]);
  const trimmed=(a,b)=>{ while(a<b && ws(a)) a++; while(b>a && ws(b-1)) b--; return [a,b]; };
  [k0, k1]=trimmed(k0, k1);
  // The renderer only reads a * as italic at the edge of a word (2*3*4 is sums, not
  // emphasis), so italic takes in the whole of a word the selection starts or ends in.
  if(kind==='italic' && k0<k1){
    const w=k=>/\w/.test(text[k]||'');
    while(k0>0 && w(k0-1) && w(k0)) k0--;
    while(k1<text.length && w(k1-1) && w(k1)) k1++;
  }
  // Nothing inside a link drawn whole is read as a format, and — but for code itself —
  // nothing inside a code span is either, so a selection reaching into one takes in
  // all of it rather than leaving marks among its characters.
  const sealed=sp=>sp.whole || (sp.kind==='code' && kind!=='code');
  for(const sp of m.spans) if(sealed(sp) && sp.ks<k1 && sp.ke>k0){ k0=Math.min(k0, sp.ks); k1=Math.max(k1, sp.ke); }
  const segs=m.segs.filter(g=>g.n && g.v<k1 && g.v+g.n>k0);
  if(k0>=k1 || !segs.length) return null;
  if(segs.some(g=>g.lost)) return {refused:MD_FMT_LOST};
  const fwd=k=>mdCleanOffset(m.segs, k, false), back=k=>mdCleanOffset(m.segs, k, true);
  const S=fwd(k0), E=back(k1), edits=[];
  const wrap=(s,e)=>edits.push({at:s, ins:F.open}, {at:e, ins:F.close, close:true});
  const unmark=sp=>edits.push({at:sp.o.pos, len:sp.o.len}, {at:sp.c.pos, len:sp.c.len});
  // A fenced block's text is literal, so the only format that means anything in one is
  // code itself: selected inside a block, the code button takes the fences away. Over
  // more than one line, it puts a block around them.
  if(segs.some(g=>g.pre)){
    if(kind!=='code') return {refused:MD_FMT_IN_CODE};
    const b=m.blocks.find(b=>b.ks<=k0 && k1<=b.ke);
    return b ? {edits:mdUnfence(m.clean, b), S, E} : {refused:MD_FMT_PART_CODE};
  }
  if(kind==='code' && /\n/.test(m.clean.slice(S, E))) return {edits:mdFence(m.clean, S, E), S, E};
  const mine=m.spans.filter(sp=>sp.kind===kind);
  const hit=mine.filter(sp=>sp.ks<k1 && sp.ke>k0);
  if(hit.some(sp=>sp.lost || !sp.o || !sp.c)) return {refused:MD_FMT_LOST};
  // Where the marks for drawn text a..b go: just inside its text, at s..e — unless
  // that lands them among the characters of a sealed span the stretch reaches into, or
  // between the marks and the words of another format it takes in whole with more
  // besides. Then they go out past that span's marks, so the two nest.
  const outside=(a, b, s, e, taken)=>{
    for(const sp of m.spans){
      if(sp.kind===kind || (taken && taken.has(sp)) || sp.lost || !sp.o || !sp.c) continue;
      const touches=sp.ks<b && sp.ke>a, whole=a<=sp.ks && sp.ke<=b && (a<sp.ks || sp.ke<b);
      if(sealed(sp) ? touches : whole){
        a=Math.min(a, sp.ks); b=Math.max(b, sp.ke); s=Math.min(s, sp.o.pos); e=Math.max(e, sp.c.pos+sp.c.len);
      }
    }
    return [s, e];
  };
  let all=true;
  for(let k=k0; k<k1 && all; k++) if(!ws(k) && !mine.some(sp=>sp.ks<=k && k<sp.ke)) all=false;
  // All of it has the format already: take it off. Each span it touches loses its
  // marks, and the parts of that span outside the selection get them back.
  if(all){
    for(const sp of hit){
      unmark(sp);
      for(const [a,b] of [trimmed(sp.ks, k0), trimmed(k1, sp.ke)]) if(a<b) wrap(...outside(a, b, fwd(a), back(b)));
    }
    return {edits, S, E};
  }
  // Put it on, a row (or table cell) at a time: Markdown's marks can't reach across a
  // line, and a pipe between two cells would break them apart.
  for(const cell of new Set(segs.map(g=>g.cell))){
    const own=segs.filter(g=>g.cell===cell), z=own[own.length-1];
    let [a,b]=trimmed(Math.max(k0, own[0].v), Math.min(k1, z.v+z.n));
    if(a>=b) continue;
    let s=fwd(a), e=back(b);
    // The same format on part of it already merges into this one. And code can't hold
    // a format, so one code takes in, even partly, comes off — one round all of the
    // code stays, `inside` it. Either can widen the stretch onto another such span, so
    // round again until nothing more joins.
    const taken=new Set();
    for(let more=true; more;){
      more=false;
      for(const sp of m.spans){
        if(taken.has(sp) || sp.cell!==cell || sp.lost || !sp.o || !sp.c || !(sp.ks<b && sp.ke>a)) continue;
        const around=sp.ks<=a && b<=sp.ke;
        // A [label](url) inside code would be its Markdown, shown as it is.
        if(kind==='code' && sp.kind==='link' && sp.o.len && (sp.whole || !around)) return {refused:MD_FMT_CODE_LINK};
        if(sp.kind!==kind && !(kind==='code' && sp.kind!=='link' && !around)) continue;
        unmark(sp); taken.add(sp); more=true;
        a=Math.min(a, sp.ks); b=Math.max(b, sp.ke); s=Math.min(s, sp.cs); e=Math.max(e, sp.ce);
      }
    }
    wrap(...outside(a, b, s, e, taken));
  }
  return edits.length ? {edits, S, E} : null;
}
// The clean text's lines, as {s, e, next}: where each starts, where its text ends,
// and where the next one starts — past a \n or \r\n.
function mdLines(clean){
  const out=[];
  let p=0;
  for(const m of clean.matchAll(/\r\n?|\n/g)){ out.push({s:p, e:m.index, next:m.index+m[0].length}); p=m.index+m[0].length; }
  out.push({s:p, e:clean.length, next:clean.length});
  return out;
}
const MD_QUOTE_LEAD=/^(?:[ \t]*>[ \t]?)*/;
// A fenced block around the whole lines S..E are on — a block can't start halfway
// along one — with a quote's "> " carried onto the fences, so a block made inside a
// quote stays in it: the shallowest quote among the lines, which they're all inside.
function mdFence(clean, S, E){
  const lines=mdLines(clean), on=c=>lines.findIndex(l=>l.next>c);
  const from=Math.max(0, on(S)), to=on(E-1)<0 ? lines.length-1 : on(E-1);
  const nl=/\r\n/.test(clean) ? '\r\n' : '\n';
  const q=lines.slice(from, to+1).map(l=>MD_QUOTE_LEAD.exec(clean.slice(l.s, l.e))[0])
    .reduce((x,y)=>(y.split('>').length<x.split('>').length ? y : x));
  return [{at:lines[from].s, ins:q+'```'+nl}, {at:lines[to].e, ins:nl+q+'```', close:true}];
}
// The fences taken off block b: the opening line, and the closing one if the block has
// one — an unterminated block runs to the end of the notes.
function mdUnfence(clean, b){
  const lines=mdLines(clean), edits=[];
  const fence=i=>lines[i] && /^(`{3,}|~{3,})/.test(clean.slice(lines[i].s, lines[i].e).replace(MD_QUOTE_LEAD,'').trim());
  if(fence(b.first-1)) edits.push({at:lines[b.first-1].s, len:lines[b.first].s-lines[b.first-1].s});
  if(fence(b.last+1)) edits.push({at:lines[b.last].e, len:lines[b.last+1].e-lines[b.last].e});
  return edits;
}
// The source with edits made: each {at, len, ins} takes len characters of the clean
// text out from `at` and puts `ins` in front of it — a closing mark ahead of an
// opening one where both land on one spot. Positions are clean ones, carried onto the
// raw text through `at`, so control characters the renderer ignored stay where they
// were. before(c) / after(c) is where clean offset c ends up: in front of anything
// that went in there, or after it.
function mdApplyEdits(raw, at, edits){
  const gone=new Set(), put=new Map();
  for(const e of edits){
    for(let i=e.at; i<e.at+(e.len||0); i++) gone.add(at[i]);
    if(e.ins){ const p=at[e.at]; if(!put.has(p)) put.set(p, []); put.get(p).push(e); }
  }
  let text='';
  const pre=[], post=[];
  for(let i=0; i<=raw.length; i++){
    pre[i]=text.length;
    const here=put.get(i);
    if(here) text+=here.sort((x,y)=>(y.close?1:0)-(x.close?1:0)).map(e=>e.ins).join('');
    post[i]=text.length;
    if(i<raw.length && !gone.has(i)) text+=raw[i];
  }
  return {text, before:c=>pre[at[c]], after:c=>post[at[c]]};
}
// Format the source's own selection s..e — an editor's — giving {text, s, e}: the new
// source and the same words selected in it. Or {refused} saying why it can't, or null
// for nothing to do. A selection with no drawn text in it at all (a ** on its own)
// has nothing to format.
function mdFormatText(source, s, e, kind){
  const raw=String(source||'');
  if(s===e) return mdFormatCaret(raw, s, kind);
  const m=mdTextMap(raw);
  const r=mdFormatCore(m, mdTextOffset(m.segs, mdCleanOf(m.at, s), false), mdTextOffset(m.segs, mdCleanOf(m.at, e), true), kind);
  if(!r || r.refused) return r;
  const out=mdApplyEdits(raw, m.at, r.edits);
  return {text:out.text, s:out.after(r.S), e:out.before(r.E)};
}
// Format drawn text k0..k1 — a selection in the rendered notes — giving {text, k0, k1}:
// the new source, and where the same words are in what it draws.
function mdFormatDrawn(source, k0, k1, kind){
  const raw=String(source||''), m=mdTextMap(raw);
  const r=mdFormatCore(m, k0, k1, kind);
  if(!r || r.refused) return r;
  const out=mdApplyEdits(raw, m.at, r.edits), n=mdTextMap(out.text);
  return {text:out.text, k0:mdTextOffset(n.segs, mdCleanOf(n.at, out.after(r.S)), false),
                         k1:mdTextOffset(n.segs, mdCleanOf(n.at, out.before(r.E)), true)};
}
// Nothing selected, in an editor: a pair of marks with the caret between them, ready
// for the words — or, where the caret is between a pair with nothing in it, the pair
// taken away again. Code on an otherwise empty line starts a fenced block instead, the
// caret on the empty line inside it.
function mdFormatCaret(raw, c, kind){
  const {open:o, close:cl}=MD_FORMATS[kind];
  const ls=c>0 ? raw.lastIndexOf('\n', c-1)+1 : 0, nl=raw.indexOf('\n', c);
  if(kind==='code' && !raw.slice(ls, nl<0 ? raw.length : nl).trim()){
    const eol=/\r\n/.test(raw) ? '\r\n' : '\n', at=c+3+eol.length;
    return {text:raw.slice(0,c)+'```'+eol+eol+'```'+raw.slice(c), s:at, e:at};
  }
  // A mark of one character repeated is only a bare pair when it isn't part of a
  // longer run: ** with the caret in the middle of ****** is bold around an empty italic.
  const one=o===o[0].repeat(o.length);
  const bare=c>=o.length && raw.slice(c-o.length, c)===o && raw.slice(c, c+cl.length)===cl
    && !(one && (raw[c-o.length-1]===o[0] || raw[c+cl.length]===cl[0]));
  if(bare) return {text:raw.slice(0, c-o.length)+raw.slice(c+cl.length), s:c-o.length, e:c-o.length};
  return {text:raw.slice(0,c)+o+cl+raw.slice(c), s:c+o.length, e:c+o.length};
}
