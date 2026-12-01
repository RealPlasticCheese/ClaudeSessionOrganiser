// Claude Session Organiser — the board script, before part 1: the bridge in a browser.
// index.html loads these in order as classic scripts, so top-level let/const are
// shared across the files and any file's functions may call another's once all
// have loaded. Tests/js/harness.js loads them the same way. Rebuild after editing:
// the app serves the copy under bin/.
//
// In the desktop app the page talks to its host over WebView2's channel,
// window.chrome.webview. Served to a browser by the web host (--serve) there is no
// such channel, so this builds one over a WebSocket with the same two members the
// board uses — postMessage(json) and addEventListener('message', e => e.data) —
// and 01-state.js takes it as `bridge` when js/00-host.js says the page is served.
//
// It also does here, in the page, what the desktop host does with a window of its
// own: a report export becomes a download, the manual opens in a tab, a folder is
// asked for by its path, the title and the clipboard are the page's to set, and the
// zoom is the browser's own. And it looks after the connection: messages wait while
// it is down (only the latest save — each one is the whole store), it comes back by
// itself when the server does and asks for the state again, and when another tab
// takes the board over it stops sending, so this tab's stale store can't overwrite
// what the other one does.

const WEB_SUPERSEDED=4001;   // BoardServer.SupersededStatus

// The type of a message as the board's send() writes it — {"type":"…",… — read
// off the front, so a 40 MB saveImage isn't parsed just to learn it is one.
function msgType(json){ const m=/^\{"type":"(\w+)"/.exec(String(json).slice(0,64)); return m ? m[1] : ''; }

function createWebBridge(opts){
  const o=Object.assign({
    url:(location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws',
    WebSocket:window.WebSocket,
    retryMs:2000,
  }, opts||{});
  const listeners=[];
  let queue=[];
  let ws=null, open=false, opened=false, superseded=false, unloading=false, retryTimer=null;

  function deliver(m){ for(const fn of listeners){ try{ fn({data:m}); }catch(e){ console.error(e); } } }
  function notice(level, text){ deliver({type:PUSH.notice, payload:{level, text}}); }

  function connect(){
    retryTimer=null;
    let sock;
    try{ sock=new o.WebSocket(o.url); }catch{ retry(); return; }
    ws=sock;
    sock.onopen=()=>{
      if(ws!==sock) return;
      open=true;
      const again=opened;
      opened=true;
      linkStatus(null);
      const pending=queue; queue=[];
      for(const j of pending) sock.send(j);
      // Back after a drop or a takeover: the host may be a new process, and this
      // page's store may be behind it — ask for the state again, after anything
      // this page still had to say.
      if(again) sock.send(JSON.stringify({type:MSG.ready}));
    };
    sock.onmessage=ev=>{
      if(ws!==sock) return;
      let m;
      try{ m=JSON.parse(ev.data); }catch{ return; }
      if(!m || !m.type || local(m)) return;
      deliver(m);
    };
    sock.onclose=ev=>{
      if(ws!==sock) return;
      open=false; ws=null;
      if(unloading) return;
      if(ev.code===WEB_SUPERSEDED){ superseded=true; queue=[]; linkStatus('superseded'); return; }
      linkStatus('down');
      retry();
    };
    sock.onerror=()=>{};   // onclose follows, and decides
  }
  function retry(){ if(!retryTimer && !superseded && !unloading) retryTimer=setTimeout(connect, o.retryMs); }
  function enqueue(json){
    if(msgType(json)===MSG.save) queue=queue.filter(j=>msgType(j)!==MSG.save);
    queue.push(json);
  }

  // The host's messages that are for the page around the board rather than the board.
  function local(m){
    const p=m.payload||{};
    if(m.type===PUSH.title){ if(p.text) document.title=p.text; return true; }
    if(m.type===PUSH.clipboard){ copyText(p.text||''); return true; }
    if(m.type===PUSH.flush){ if(typeof flushSave==='function') flushSave(); return true; }
    return false;
  }

  // The board's messages the desktop host answers with a window, answered here
  // instead. Null means handled; anything else is what to send.
  function outgoing(json){
    const type=msgType(json);
    if(type===MSG.setZoom) return null;   // the browser's own zoom, Ctrl+/− and Ctrl+scroll, is the zoom here
    if(type===MSG.openDocs){
      const theme=(typeof store!=='undefined' && store && store.theme) || 'system';
      window.open('docs.html?theme='+encodeURIComponent(theme), '_blank', 'noopener');
      return null;
    }
    if(type===MSG.saveTextFile){
      let m={};
      try{ m=JSON.parse(json); }catch{ /* nothing to save */ }
      download(m.suggestedName||'export.md', m.text||'');
      return null;
    }
    if(type===MSG.browse){
      let m={};
      try{ m=JSON.parse(json); }catch{ /* ask */ }
      if(m.path) return json;
      const path=window.prompt('Add a Claude sessions folder: its full path on this machine.\n(Claude Code keeps one per project under .claude/projects in your home folder.)', '');
      return path && path.trim() ? JSON.stringify({type:MSG.browse, path:path.trim()}) : null;
    }
    return json;
  }

  function download(name, text){
    try{
      const url=URL.createObjectURL(new Blob([text], {type:'text/markdown;charset=utf-8'}));
      const a=document.createElement('a');
      a.href=url; a.download=name; a.style.display='none';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(url), 30000);
      notice('ok', 'Downloaded '+name+'.');
    }catch(e){
      notice('warn', 'Could not download the file: '+(e && e.message || e));
    }
  }

  function copyText(text){
    const fallback=()=>{
      const ta=document.createElement('textarea');
      ta.value=text; ta.style.position='fixed'; ta.style.opacity='0';
      document.body.appendChild(ta); ta.select();
      try{ document.execCommand('copy'); }catch{ /* nothing else to try */ }
      ta.remove();
    };
    try{ navigator.clipboard.writeText(text).catch(fallback); }catch{ fallback(); }
  }

  // What the page says about the connection: nothing while it is up; a strip along
  // the top while it is coming back; a sheet over the board once another tab has
  // it, since nothing done here from then on would be saved.
  function linkStatus(state){
    let el=document.getElementById('hostLink');
    if(!state){ if(el) el.remove(); return; }
    if(!el){ el=document.createElement('div'); el.id='hostLink'; document.body.appendChild(el); }
    el.className='hostlink '+state;
    if(state==='down'){
      el.innerHTML='<div class="hostlink-box">Lost the connection to the Session Organiser — reconnecting… Changes are kept and sent when it is back.</div>';
      return;
    }
    el.innerHTML='<div class="hostlink-box"><strong>The board was opened in another tab.</strong>'
      +'<div>Only one tab drives the board at a time, so this one has stopped: nothing done here would be saved.</div>'
      +'<button type="button">Use the board in this tab</button></div>';
    el.querySelector('button').addEventListener('click', reclaim);
  }
  // Take the board back from the other tab: it is told so the same way this one was,
  // and this page asks for the state, since the other tab may have changed it.
  function reclaim(){ superseded=false; linkStatus(null); connect(); }

  window.addEventListener('pagehide', ()=>{ unloading=true; });
  window.addEventListener('pageshow', ev=>{ if(ev && ev.persisted){ unloading=false; if(!ws && !superseded) connect(); } });
  document.documentElement.classList.add('web-host');
  connect();

  return {
    postMessage(json){
      if(superseded) return;
      const out=outgoing(json);
      if(out===null) return;
      if(open && ws){
        try{ ws.send(out); return; }catch{ /* closing: keep it for the next connection */ }
      }
      enqueue(out);
    },
    addEventListener(type, fn){ if(type==='message') listeners.push(fn); },
    reclaim,
    // How the connection stands, for the tests and the run skill's driver.
    get state(){ return superseded ? 'superseded' : open ? 'open' : 'down'; },
  };
}
