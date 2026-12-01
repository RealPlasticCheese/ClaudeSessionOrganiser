'use strict';
// The board served to a browser: js/00-web-bridge.js standing in for WebView2's
// channel over a WebSocket, and doing in the page what the desktop host does with
// a window. The board script runs as the web host serves it (harness `web`), with
// a fake socket the test opens, feeds and drops.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness.js');

function rig(extra = {}) {
  const sockets = [];
  class FakeSocket {
    constructor(url) { this.url = url; this.sent = []; this.readyState = 0; sockets.push(this); }
    send(s) { if (this.readyState !== 1) throw new Error('not open'); this.sent.push(s); }
    close() {}
    open() { this.readyState = 1; this.onopen && this.onopen({}); }
    receive(m) { this.onmessage && this.onmessage({ data: JSON.stringify(m) }); }
    drop(code = 1006) { this.readyState = 3; this.onclose && this.onclose({ code }); }
    types() { return this.sent.map(s => JSON.parse(s).type); }
  }
  const opened = [], prompts = [], blobs = [], clips = [];
  const h = load({
    web: {
      WebSocket: FakeSocket,
      open: (url, target, features) => { opened.push([url, target, features]); return null; },
      prompt: (text, value) => { prompts.push(text); return extra.answer === undefined ? null : extra.answer; },
      Blob: class { constructor(parts, o) { this.text = parts.join(''); this.type = o && o.type; } },
      URL: { createObjectURL: b => { blobs.push(b); return 'blob:x'; }, revokeObjectURL() {} },
      // The same timers, but ones that don't hold the test run open (a download's
      // blob URL is let go after half a minute).
      setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref(); return t; },
    },
  });
  h.ev(`var got=[]; bridge.addEventListener('message', e=>got.push(e.data));`);
  h.ev(`navigator.clipboard.writeText=async t=>{ __clips.push(t); };`.replace('__clips', 'globalThis.__clips'));
  h.ctx.__clips = clips;
  return { h, sockets, last: () => sockets[sockets.length - 1], opened, prompts, blobs, clips };
}

test('served by the web host, the board talks over the web bridge, to /ws on its own host', () => {
  const { h, sockets } = rig();
  assert.equal(h.ev(`bridge.state`), 'down');
  assert.equal(h.ev(`window.chrome && window.chrome.webview ? 'webview' : 'web'`), 'web');
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, 'ws://127.0.0.1:47380/ws');
});

test('messages wait for the socket, and go in order once it opens', () => {
  const { h, last } = rig();
  h.ev(`send(MSG.ready); send(MSG.refresh);`);
  assert.deepEqual(last().sent, []);
  last().open();
  assert.deepEqual(last().types(), ['ready', 'refresh']);
  assert.equal(h.ev(`bridge.state`), 'open');
  h.ev(`send(MSG.counts,{text:'1 session'})`);
  assert.deepEqual(last().types(), ['ready', 'refresh', 'counts']);
});

test('while it is down only the latest save waits: each one is the whole store', () => {
  const { h, last } = rig();
  h.ev(`send(MSG.save,{store:{n:1}}); send(MSG.refresh); send(MSG.save,{store:{n:2}}); send(MSG.save,{store:{n:3}});`);
  last().open();
  assert.deepEqual(last().types(), ['refresh', 'save']);
  assert.equal(JSON.parse(last().sent[1]).store.n, 3);
});

test('a message from the host reaches the board as an object, as WebView2 hands it over', () => {
  const { h, last } = rig();
  last().open();
  last().receive({ type: 'notice', payload: { level: 'ok', text: 'hi' } });
  assert.deepEqual(h.j(`got`), [{ type: 'notice', payload: { level: 'ok', text: 'hi' } }]);
});

test('the title and the clipboard are the page\'s, and never reach the board', async () => {
  const { h, last, clips } = rig();
  last().open();
  last().receive({ type: 'title', payload: { text: 'Claude Session Organiser  —  usage n/a' } });
  last().receive({ type: 'clipboard', payload: { text: 'C:\\sessions\\a.jsonl' } });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(h.ev(`document.title`), 'Claude Session Organiser  —  usage n/a');
  assert.deepEqual(clips, ['C:\\sessions\\a.jsonl']);
  assert.deepEqual(h.j(`got`), []);
});

test('the host stopping asks for the save still waiting out its debounce, and gets it at once', () => {
  const { h, last } = rig();
  last().open();
  h.ev(`store={buckets:[],tags:[],cards:{a:{notes:'last keystrokes'}}}; save();`);
  assert.deepEqual(last().types(), []);
  last().receive({ type: 'flush' });
  assert.deepEqual(last().types(), ['save']);
  assert.equal(JSON.parse(last().sent[0]).store.cards.a.notes, 'last keystrokes');
});

test('a report export becomes a download rather than a message', () => {
  const { h, last, blobs } = rig();
  last().open();
  h.ev(`var made=[]; const ce=document.createElement; document.createElement=t=>{ const e=ce(t); made.push(e); return e; };`);
  h.ev(`send(MSG.saveTextFile,{suggestedName:'CSO-report.md', text:'# Report'})`);
  assert.deepEqual(last().sent, []);
  assert.equal(blobs.length, 1);
  assert.equal(blobs[0].text, '# Report');
  assert.equal(h.ev(`made[0].download`), 'CSO-report.md');
  assert.deepEqual(h.j(`got`), [{ type: 'notice', payload: { level: 'ok', text: 'Downloaded CSO-report.md.' } }]);
});

test('the manual opens in a tab in the board\'s theme, and zoom is left to the browser', () => {
  const { h, last, opened } = rig();
  last().open();
  h.ev(`store={theme:'dark'}; send(MSG.openDocs); send(MSG.setZoom,{factor:1.2});`);
  assert.deepEqual(opened, [['docs.html?theme=dark', '_blank', 'noopener']]);
  assert.deepEqual(last().sent, []);
});

test('Add folder asks for the path and sends it with the browse', () => {
  const { h, last, prompts } = rig({ answer: '  C:\\Users\\me\\.claude\\projects\\C--x  ' });
  last().open();
  h.ev(`send(MSG.browse)`);
  assert.equal(prompts.length, 1);
  assert.deepEqual(last().sent.map(s => JSON.parse(s)), [{ type: 'browse', path: 'C:\\Users\\me\\.claude\\projects\\C--x' }]);
});

test('Add folder that is cancelled sends nothing; a browse that already has its path goes as it is', () => {
  const { h, last, prompts } = rig({ answer: null });
  last().open();
  h.ev(`send(MSG.browse)`);
  assert.deepEqual(last().sent, []);
  h.ev(`send(MSG.browse,{path:'D:\\\\x'})`);
  assert.equal(prompts.length, 1);
  assert.deepEqual(last().sent.map(s => JSON.parse(s)), [{ type: 'browse', path: 'D:\\x' }]);
});

test('a tab that is taken over stops sending, and taking the board back asks for the state afresh', () => {
  const { h, sockets, last } = rig();
  last().open();
  last().drop(4001);
  assert.equal(h.ev(`bridge.state`), 'superseded');
  h.ev(`send(MSG.save,{store:{stale:true}})`);
  assert.equal(sockets.length, 1, 'it does not try to reconnect by itself');

  h.ev(`bridge.reclaim()`);
  assert.equal(sockets.length, 2);
  last().open();
  // Only "ready": the stale save from the stood-down tab is never sent.
  assert.deepEqual(last().types(), ['ready']);
  assert.equal(h.ev(`bridge.state`), 'open');
});

test('a dropped connection comes back by itself and asks for the state after what was waiting', async () => {
  const { h, sockets, last } = rig();
  h.ev(`var b2=createWebBridge({retryMs:5})`);
  const s = last();
  s.open();
  s.drop(1006);
  assert.equal(h.ev(`b2.state`), 'down');
  h.ev(`b2.postMessage(JSON.stringify({type:MSG.save,store:{kept:true}}))`);
  await new Promise(r => setTimeout(r, 40));
  assert.notEqual(last(), s, 'it opened a new socket');
  last().open();
  assert.deepEqual(last().types(), ['save', 'ready']);
  assert.equal(JSON.parse(last().sent[0]).store.kept, true);
  assert.equal(sockets.length, 3);
});
