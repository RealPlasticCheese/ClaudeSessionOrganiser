#!/usr/bin/env node
// Drives Claude Session Organiser — a WPF window whose whole UI is one WebView2 page
// (https://app.local/index.html) — over the Chrome DevTools Protocol. With --web it
// drives the same board served to Chrome instead: the exe runs with --serve and a
// Chrome of the driver's own shows the page, so every command works on either.
//
// `launch` starts the built exe against a throwaway store with remote debugging on.
// Every other command attaches to the running board, does one thing and detaches,
// so the app stays up between commands. `quit` closes it and sweeps up any WebView2
// (or Chrome) window it left behind. See SKILL.md beside this file.
//
// Windows only (the app is WPF). Node 22+ for the global fetch and WebSocket.
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEMO_CARDS, DEMO_ROOT_LABEL, demoId, seedDemo, seedEmpty } from './demo-board.mjs';
import { png } from './png.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UNIT = path.resolve(HERE, '..', '..', '..');
const EXE = path.join(UNIT, 'bin', 'Debug', 'net10.0-windows', 'SessionOrganiser.exe');
// The long spelling of %TEMP%: it can come back as an 8.3 name (ALICE~1.EXA), and a
// path compared with what the app writes has to be spelled the way the app spells it.
const WORK = path.join(fs.realpathSync.native(os.tmpdir()), 'session-organiser-run');
const STATE = path.join(WORK, 'state.json');
const SHOTS = path.join(WORK, 'shots');
// Where the board reads Claude Code's running-process files (CSO_LIVE_SESSIONS_DIR):
// empty, so a scratch board never shows the sessions running on this machine. Write
// a <pid>.json here ({pid, sessionId, status:'busy'|'idle'}, with the pid of a
// running process) to put a spinner or a tick on a card.
const LIVE = path.join(WORK, 'live');
const BOARD = 'https://app.local/index.html';
const DEFAULT_PORT = 9347;
// The web board's HTTP port: not the app's own default (47380), so a scratch board
// can be served beside a real one.
const WEB_PORT = 47392;
// The page every command attaches to: the desktop app's, or the served one's.
const boardOf = s => (s && s.board) || BOARD;
// Chrome for --web (Edge will do): CSO_CHROME, else the usual install places.
function chromePath() {
  const pf = process.env.ProgramFiles || 'C:\\Program Files', pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const found = [process.env.CSO_CHROME,
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].find(p => p && fs.existsSync(p));
  if (!found) throw new Error('no Chrome (or Edge) found - set CSO_CHROME to its exe');
  return found;
}
// What the seed puts on the board.
const SESSION_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const ITEM_ID = 'item-1-1';

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 15000, step = 150) {
  const t0 = Date.now();
  for (;;) {
    let v = null;
    try { v = await fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}
const print = v => console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return null; } };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
function portOf() {
  const s = readState();
  if (!s) throw new Error('nothing launched - run: launch');
  return s.port;
}
function flag(args, name) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; }
// The first argument that is neither a --flag nor the value one of them takes.
const VALUED = ['--store', '--port', '--http-port', '--el', '--pad', '--size', '--scale', '--out'];
function positional(args) {
  for (let i = 0; i < args.length; i++) {
    if (VALUED.includes(args[i])) i++;
    else if (!args[i].startsWith('--')) return args[i];
  }
}
// PowerShell by -EncodedCommand, so no quoting has to survive the trip. Its progress
// records ("Preparing modules for first use") would otherwise arrive on stderr as
// CLIXML, so progress is switched off and stderr kept.
function ps(script) {
  const encoded = Buffer.from("$ProgressPreference='SilentlyContinue'; " + script, 'utf16le').toString('base64');
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
const pages = async port => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter(t => t.type === 'page');

// Attach to the board's page (or to the target `id`, when a browser has more than
// one tab on the board), run `fn` with a CDP handle, detach.
async function withBoard(fn, port = portOf(), id = null) {
  const board = boardOf(readState());
  const page = (await pages(port)).find(t => (id ? t.id === id : t.url.startsWith(board)));
  if (!page) throw new Error(`no board page on port ${port} - is it running? (launch)`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('could not attach to the board')); });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = m => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  };
  const cdp = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, msg => (msg.error ? rej(new Error(`${method}: ${msg.error.message}`)) : res(msg.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const ev = async expr => {
    const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  try { return await fn({ cdp, ev }); } finally { ws.close(); }
}

// The middle of the element `sel` matches, scrolled into view, in the CSS pixels
// CDP's Input events take. Give ONE selector: a list ("a, b") matches in document
// order, so an ancestor listed last still wins when it comes first in the page.
// `scroll` 'nearest' leaves an element already in view where it is, which a
// screenshot needs: 'center' scrolls the board to put it in the middle.
async function centre(ev, sel, scroll = 'center') {
  const pt = await ev(`(()=>{ const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null;
    e.scrollIntoView({block:${JSON.stringify(scroll)}, inline:${JSON.stringify(scroll)}}); const r=e.getBoundingClientRect();
    return {x:Math.round(r.left+r.width/2), y:Math.round(r.top+r.height/2)}; })()`);
  if (!pt) throw new Error(`nothing matches ${sel}`);
  return pt;
}

// A real press and release at the element's centre. `modifiers` as CDP counts them
// (MODS below: Ctrl = 2), for a Ctrl+click. `button` 'middle' is a press of the
// mouse wheel, which Chromium answers with auxclick rather than click.
async function clickAt(cdp, ev, sel, { modifiers = 0, scroll, button = 'left' } = {}) {
  const { x, y } = await centre(ev, sel, scroll);
  const buttons = button === 'middle' ? 4 : 1;
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons, clickCount: 1, modifiers });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1, modifiers });
}

// Two frames and a beat: long enough for a render, a resize or a class change to
// reach the screen before it's captured.
const settle = ev => ev('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 150))))');

// Lay the page out at WxH CSS pixels, one image pixel each, whatever size the window
// is and however the screen is scaled — so a screenshot comes out the same on every
// machine. It holds only while the CDP session that set it stays attached.
async function setViewport(cdp, ev, size) {
  const [width, height] = String(size).split('x').map(Number);
  if (!(width > 0 && height > 0)) throw new Error(`a size is WxH, e.g. 1600x900 - not ${size}`);
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await settle(ev);
}

// Screenshot the page into `out`: all of it, the element `el` matches plus `pad`
// pixels (one number, or [top, right, bottom, left]), or an explicit `rect`
// ({x, y, width, height} in CSS pixels). A clip is kept inside the page, and
// `scale` 2 renders it at twice the pixels, for a close-up.
async function capture(cdp, ev, out, { el, pad = 8, rect, scale = 1 } = {}) {
  const params = { format: 'png' };
  if (el) {
    const r = await ev(`(()=>{ const e=document.querySelector(${JSON.stringify(el)}); if(!e) return null; const b=e.getBoundingClientRect(); return {x:b.left, y:b.top, width:b.width, height:b.height}; })()`);
    if (!r) throw new Error(`nothing matches ${el}`);
    const [t, rt, b, l] = Array.isArray(pad) ? pad : [pad, pad, pad, pad];
    rect = { x: r.x - l, y: r.y - t, width: r.width + l + rt, height: r.height + t + b };
  }
  if (rect) {
    const { w, h } = await ev('({w:innerWidth, h:innerHeight})');
    const x = Math.max(0, Math.floor(rect.x)), y = Math.max(0, Math.floor(rect.y));
    params.clip = { x, y, width: Math.min(w, Math.ceil(rect.x + rect.width)) - x, height: Math.min(h, Math.ceil(rect.y + rect.height)) - y, scale };
  }
  const shot = await cdp('Page.captureScreenshot', params);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  return out;
}

const NAMED = { Enter: [13, '\r'], Escape: [27], Tab: [9], Backspace: [8], Delete: [46], Home: [36], End: [35], ArrowUp: [38], ArrowDown: [40], ArrowLeft: [37], ArrowRight: [39], F2: [113], F3: [114], F4: [115] };
const MODS = { Alt: 1, Ctrl: 2, Meta: 4, Shift: 8 };
async function pressKey(cdp, combo) {
  const parts = combo.split('+');
  const key = parts.pop();
  let modifiers = 0;
  for (const m of parts) { if (!(m in MODS)) throw new Error(`unknown modifier ${m}`); modifiers |= MODS[m]; }
  let vk, text, code;
  if (NAMED[key]) { [vk, text] = NAMED[key]; code = key; }
  else if (/^[A-Za-z0-9]$/.test(key)) { vk = key.toUpperCase().charCodeAt(0); text = key; code = /\d/.test(key) ? 'Digit' + key : 'Key' + key.toUpperCase(); }
  else throw new Error(`unknown key ${key} - use type for other text`);
  if (modifiers & (MODS.Alt | MODS.Ctrl | MODS.Meta)) text = undefined;   // a shortcut, not typing
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
  await cdp('Input.dispatchKeyEvent', { ...base, type: text ? 'keyDown' : 'rawKeyDown', ...(text ? { text } : {}) });
  await cdp('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

// A small PNG to paste: a gradient with a white band, so it's obvious in a screenshot.
function testPng(w = 160, h = 90) {
  return png(w, h, (x, y) => Math.abs(x - y * 1.8) < 10 ? [255, 255, 255] : [30, 70 + y, 120 + (x >> 1)]);
}

// `sample` in place of a file name means the test PNG in the scratch folder, so a
// command line works the same in bash and PowerShell (no %TEMP% vs $env:TEMP).
function fileArg(f) {
  if (f !== 'sample') return path.resolve(f);
  const p = path.join(WORK, 'sample.png');
  if (!fs.existsSync(p)) { fs.mkdirSync(WORK, { recursive: true }); fs.writeFileSync(p, testPng()); }
  return p;
}

// Empty store and sessions folders for a launch. The retries cover a WebView2 of
// the previous launch that is still letting go of its profile.
function freshDirs() {
  const store = path.join(WORK, 'store'), sessions = path.join(WORK, 'sessions');
  for (const d of [store, sessions]) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
    catch (e) { throw new Error(`can't clear ${d} (${e.code}) - something still has it open; run quit`); }
    fs.mkdirSync(d, { recursive: true });
  }
  fs.mkdirSync(SHOTS, { recursive: true });
  return { store, sessions };
}

// A fresh throwaway board: one Claude session (a real transcript, so SessionReader has
// something to read) and one non-Claude item with Markdown notes. `root` points at an
// empty-but-for-that folder: left unset, the app would scan your real transcripts.
function seed() {
  const { store, sessions } = freshDirs();
  const now = Date.now(), iso = ms => new Date(ms).toISOString();
  const rec = (type, ts, message) => JSON.stringify({ parentUuid: null, isSidechain: false, type, message, uuid: crypto.randomUUID(), timestamp: ts, cwd: sessions, gitBranch: 'HEAD', sessionId: SESSION_ID, version: '2.1.251' });
  fs.writeFileSync(path.join(sessions, SESSION_ID + '.jsonl'), [
    rec('user', iso(now - 120000), { role: 'user', content: [{ type: 'text', text: 'Seeded prompt from the run skill.' }] }),
    rec('assistant', iso(now - 60000), { role: 'assistant', content: [{ type: 'text', text: '## Seeded reply\n\nSome **Markdown** for the report to render.' }] }),
    JSON.stringify({ type: 'custom-title', customTitle: 'Driver test session', sessionId: SESSION_ID }),
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(store, 'organiser.json'), JSON.stringify({
    schemaVersion: 1, root: sessions, autoRefresh: true, zoom: 1.0, theme: 'light',
    buckets: [{ id: 'b0', name: 'Backlog', stack: 0 }, { id: 'b1', name: 'Doing', stack: 1 }],
    tags: ['driver'],
    cards: {
      [SESSION_ID]: { bucket: 'b0', tags: [], description: 'Seeded session', notes: '', hidden: false, deleted: false },
      [ITEM_ID]: { bucket: 'b1', tags: ['driver'], description: 'Seeded non-Claude item', notes: '# Seeded notes\n\n- rendered as Markdown in the maximised card\n- **bold** and `code`', hidden: false, deleted: false, nonClaude: true, title: 'Driver test item' },
    },
  }, null, 2));
  return store;
}

const commands = {
  async launch(args) {
    const port = +(flag(args, '--port') || DEFAULT_PORT);
    const s = readState();
    if (s && alive(s.pid)) throw new Error(`already running (pid ${s.pid}) - run quit first`);
    if (!fs.existsSync(EXE)) throw new Error(`no build at ${EXE} - run: dotnet build SessionOrganiser.csproj`);
    if (await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false)) throw new Error(`something already answers on port ${port} - pass --port`);
    fs.mkdirSync(WORK, { recursive: true });
    fs.rmSync(LIVE, { recursive: true, force: true });
    fs.mkdirSync(LIVE, { recursive: true });
    let store = flag(args, '--store');
    if (store) {
      store = fs.realpathSync.native(path.resolve(store));
      const live = path.join(process.env.APPDATA || '', 'ClaudeSessionOrganiser');
      if (fs.existsSync(live) && store.toLowerCase() === fs.realpathSync.native(live).toLowerCase())
        throw new Error('that is your real board - copy the folder somewhere and pass the copy');
    } else if (args.includes('--demo')) {
      const dirs = freshDirs();
      seedDemo({ ...dirs, repos: path.join(WORK, 'demo-repos'), rich: args.includes('--rich') });
      store = dirs.store;
    } else if (args.includes('--empty')) {
      const dirs = freshDirs();
      seedEmpty(dirs);
      store = dirs.store;
    } else store = seed();
    if (args.includes('--web')) return launchWeb(args, port, store);
    const child = spawn(EXE, [], {
      detached: true, stdio: 'ignore',
      env: { ...process.env, CSO_STORE_DIR: store, CSO_LIVE_SESSIONS_DIR: LIVE, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
    });
    child.unref();
    fs.writeFileSync(STATE, JSON.stringify({ pid: child.pid, port, store }, null, 2));
    const up = await waitFor(async () => (await pages(port)).some(t => t.url.startsWith(BOARD)), 45000);
    if (!up) throw new Error(`the board never came up on port ${port} (pid ${child.pid})`);
    await withBoard(({ ev }) => waitFor(() => ev(`typeof store!=='undefined' && !!store && !!store.cards`), 20000), port);
    const browser = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).Browser;
    print({ pid: child.pid, port, store, browser, shots: SHOTS });
  },

  async eval([expr]) { if (!expr) usage(); print(await withBoard(({ ev }) => ev(expr))); },

  async wait([expr, ms]) {
    if (!expr) usage();
    const v = await withBoard(({ ev }) => waitFor(() => ev(expr), +(ms || 15000)));
    if (!v) throw new Error(`timed out waiting for: ${expr}`);
    print(v);
  },

  // --size lays the page out at that size for this one capture (it springs back
  // when the command detaches); --el crops to one element, --scale zooms the crop.
  async ss(args) {
    const out = path.resolve(positional(args) || path.join(SHOTS, stamp() + '.png'));
    const size = flag(args, '--size'), el = flag(args, '--el'), pad = flag(args, '--pad'), scale = flag(args, '--scale');
    if (scale && !el) throw new Error('--scale zooms an --el crop');
    await withBoard(async ({ cdp, ev }) => {
      if (size) await setViewport(cdp, ev, size);
      await capture(cdp, ev, out, { el, pad: pad == null ? 8 : +pad, scale: scale ? +scale : 1 });
    });
    console.log(out);
  },

  // Real mouse events, not element.click(): some controls act on mousedown (the
  // maximised card's Preview/Edit switch), and a synthetic click never sends one.
  // --ctrl holds Ctrl through the click; --middle presses the mouse wheel instead.
  async click(args) {
    const sel = args.find(a => !a.startsWith('--'));
    if (!sel) usage();
    const modifiers = args.includes('--ctrl') ? MODS.Ctrl : 0, button = args.includes('--middle') ? 'middle' : 'left';
    await withBoard(({ cdp, ev }) => clickAt(cdp, ev, sel, { modifiers, button }));
    console.log(`clicked ${sel}${modifiers ? ' with Ctrl' : ''}${button === 'middle' ? ' (middle)' : ''}`);
  },

  async type([text]) { if (text == null) usage(); await withBoard(({ cdp }) => cdp('Input.insertText', { text })); console.log('typed'); },

  async key([combo]) { if (!combo) usage(); await withBoard(({ cdp }) => pressKey(cdp, combo)); console.log(`pressed ${combo}`); },

  // Files dragged in from outside, the way Explorer would: the page sees
  // dataTransfer.types include 'Files'. Reports any window the drop opened — an
  // unhandled drop opens the file in a WebView2 window of its own, and the board's
  // own location never shows it.
  async drop([sel, ...files]) {
    if (!sel || !files.length) usage();
    const abs = files.map(fileArg);
    for (const f of abs) if (!fs.existsSync(f)) throw new Error(`no such file ${f}`);
    const port = portOf();
    const before = (await pages(port)).length;
    await withBoard(async ({ cdp, ev }) => {
      const { x, y } = await centre(ev, sel);
      for (const type of ['dragEnter', 'dragOver', 'drop'])
        await cdp('Input.dispatchDragEvent', { type, x, y, data: { items: [], files: abs, dragOperationsMask: 1 } });
    }, port);
    await sleep(1000);
    const after = await pages(port);
    console.log(`dropped ${abs.length} file(s) on ${sel}; pages open: ${after.length}`);
    if (after.length > before) console.log('  NEW WINDOW: ' + after.filter(p => !p.url.startsWith(boardOf(readState()))).map(p => p.url).join(', '));
  },

  // A paste event carrying an image (and, optionally, text too — the spreadsheet case).
  // Built in the page; the real clipboard is never touched, because it's the user's.
  async 'paste-image'([sel, img, text]) {
    if (!sel || !img) usage();
    const file = fileArg(img);
    const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp' }[path.extname(file).toLowerCase()];
    if (!type) throw new Error('paste-image takes a .png, .jpg, .gif, .webp or .bmp');
    const b64 = fs.readFileSync(file).toString('base64');
    const taken = await withBoard(({ ev }) => ev(`(()=>{
      const t=document.querySelector(${JSON.stringify(sel)}); if(!t) throw new Error(${JSON.stringify('nothing matches ' + sel)});
      const bytes=Uint8Array.from(atob(${JSON.stringify(b64)}),c=>c.charCodeAt(0));
      const dt=new DataTransfer(); dt.items.add(new File([bytes], ${JSON.stringify(path.basename(file))}, {type:${JSON.stringify(type)}}));
      ${text != null ? `dt.setData('text/plain', ${JSON.stringify(text)});` : ''}
      t.focus();
      const e=new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true});
      t.dispatchEvent(e); return e.defaultPrevented; })()`));
    console.log(taken ? 'paste taken by the page' : 'paste not taken - the page left it to the browser');
  },

  async targets() {
    for (const t of await pages(portOf())) console.log((t.url.startsWith(boardOf(readState())) ? 'board  ' : 'OTHER  ') + t.url);
  },

  async quit() {
    const s = readState();
    if (!s) { console.log('nothing launched'); return; }
    if (s.mode === 'web') return quitWeb(s);
    let how = 'was not running';
    if (alive(s.pid))
      how = ps(`$p=Get-Process -Id ${s.pid} -ErrorAction SilentlyContinue; if(-not $p){'was gone'} elseif($p.CloseMainWindow() -and $p.WaitForExit(15000)){'closed'} else { Stop-Process -Id ${s.pid} -Force; 'killed' }`);
    // A window a stray drop opened belongs to the WebView2 browser, not the app, and
    // outlives it. Everything WebView2 runs for this board has the store in its
    // command line (the profile lives under it), which is how they're found.
    const dir = s.store.toLowerCase().replace(/'/g, "''");
    const swept = ps(`$d='${dir}'; $n=0; Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.ToLower().Contains($d) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $n++ }; $n`);
    fs.rmSync(STATE, { force: true });
    console.log(`app ${how}; leftover WebView2 processes swept: ${swept}`);
  },

  // The board script under Node — Tests/js/harness.js loads wwwroot/js/*.js into
  // a vm with a fake DOM. No app, no bridge: for the page's pure logic.
  async harness([expr]) {
    if (!expr) usage();
    const require = createRequire(import.meta.url);
    const { load } = require(path.join(UNIT, 'Tests', 'js', 'harness.js'));
    print(load().ev(expr));
  },

  // The golden path end to end: launch, read the seed, open a card, paste a picture,
  // see it drawn, close, let go of a stray file, quit. PASS/FAIL per step.
  // --web runs the same path on the board served to Chrome, plus what only a
  // browser has: the socket, the tab's title and a second tab taking the board.
  async smoke(args = []) {
    const results = [];
    const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? '  [' + detail + ']' : ''}`); };
    const item = JSON.stringify(ITEM_ID);
    const web = args.includes('--web');
    await commands.launch(args.filter(a => a === '--web' || a === '--headed'));
    const { store: storeDir } = readState();
    const imagesAt = web ? boardOf(readState()) + 'img/' : 'https://img.local/';
    const notesOnDisk = () => { try { return JSON.parse(fs.readFileSync(path.join(storeDir, 'organiser.json'), 'utf8')).cards[ITEM_ID].notes; } catch { return ''; } };
    try {
      if (web) await withBoard(async ({ ev }) => {
        check('the page talks to the host over the web bridge', await waitFor(() => ev(`!!bridge && bridge.state==='open' && !(window.chrome && window.chrome.webview)`), 10000));
        // A tab's title collapses runs of spaces, so the window's "  —  " reads as " — " here.
        const title = await waitFor(() => ev(`/^Claude Session Organiser — .*usage/.test(document.title) && document.title`), 10000);
        check('the tab carries the title the window would', title, title);
      });
      await withBoard(async ({ ev }) => {
        check('the seeded transcript is read as a session', (await ev(`sessions.length===1 && sessions[0].title`)) === 'Driver test session');
        check('both cards are drawn', await waitFor(() => ev(`document.querySelectorAll('#board .card').length===2`), 5000));
      });
      await commands.ss([path.join(SHOTS, 'smoke-1-board.png')]);
      await commands.click([`.card[data-card-id="${ITEM_ID}"] [data-maximise]`]);
      await withBoard(async ({ ev }) => {
        check('the maximise button opens the card', await waitFor(() => ev(`maxId===${item}`), 5000));
        check('its notes render as Markdown', (await waitFor(() => ev(`(document.querySelector('#mx-notes-view h1')||{}).textContent`), 5000)) === 'Seeded notes');
      });
      // Edit puts the caret at the start; a picture pasted there would sit in front of
      // the "# Seeded notes" heading and stop it being one. So: end, blank line, paste.
      await commands.click(['#mx-notes-toggle']);                     // to Edit
      await commands.key(['Ctrl+End']);
      await commands.key(['Enter']);
      await commands.key(['Enter']);
      await commands['paste-image'](['#mx-notes', 'sample']);
      await withBoard(async ({ ev }) => {
        const ok = await waitFor(() => ev(`/\\n\\n!\\[image\\]\\(file:\\/\\/\\/[^)]+\\)$/.test(store.cards[${item}].notes)`), 10000);
        check('a pasted picture comes back as a reference into the store, on its own line', ok);
      });
      check('...and the note with it reaches organiser.json', await waitFor(() => /!\[image\]\(file:\/\/\//.test(notesOnDisk()), 10000));
      await commands.click(['#mx-notes-toggle']);                     // back to Preview
      await withBoard(async ({ ev }) => {
        const src = await waitFor(() => ev(`(()=>{ const i=document.querySelector('#mx-notes-view img.md-img'); return i && i.complete && i.naturalWidth>0 ? i.src : null; })()`), 10000);
        check('Preview draws it from the image store', src && src.startsWith(imagesAt), src);
        check('...below the notes, which still render', (await ev(`(document.querySelector('#mx-notes-view h1')||{}).textContent`)) === 'Seeded notes');
      });
      await commands.ss([path.join(SHOTS, 'smoke-2-maximised.png')]);
      await commands.key(['Escape']);
      await withBoard(async ({ ev }) => check('Escape closes the maximised card', await waitFor(() => ev(`maxId===null`), 5000)));
      await commands.drop(['#root', 'sample']);
      check('a file let go on the toolbar opens no window', (await pages(portOf())).length === 1);
      if (web) await secondTab(check);
    } finally {
      await commands.quit();
    }
    console.log(`\n${results.filter(Boolean).length}/${results.length} passed - screenshots in ${SHOTS}`);
    if (!results.every(Boolean)) process.exitCode = 1;
  },

  // Retake every screenshot the docs show (docs/images/README.md lists them): the
  // first-run board, then the demo board. --out writes them somewhere else.
  async 'docs-shots'(args) {
    const dir = path.resolve(flag(args, '--out') || path.join(UNIT, 'docs', 'images'));
    for (const [board, scenes] of [['--empty', shootFirstLaunch], ['--demo', shootDemo]]) {
      await commands.launch([board]);
      try { await withBoard(b => scenes(shooter(b, dir))); }
      finally { await commands.quit(); }
      // The next launch wants the debugging port back.
      await waitFor(() => fetch(`http://127.0.0.1:${DEFAULT_PORT}/json/version`).then(() => false, () => true), 10000);
    }
    console.log(`\nscreenshots in ${dir}`);
  },
};

// ---- the docs screenshots ----
// Every picture of the app in docs/, taken on the made-up boards in demo-board.mjs
// at fixed sizes, so they can all be retaken in one go when the UI changes.

// One CDP session's helpers for staging a scene and taking it. The session stays
// attached for the whole board, which is what keeps setViewport's size in force.
function shooter({ cdp, ev }, dir) {
  return {
    cdp, ev,
    // Run `fn` in the page with JSON arguments.
    js: (fn, ...args) => ev(`(${fn})(${args.map(a => JSON.stringify(a)).join(',')})`),
    size: size => setViewport(cdp, ev, size),
    wait: (expr, ms) => waitFor(() => ev(expr), ms),
    click: (sel, modifiers = 0) => clickAt(cdp, ev, sel, { modifiers, scroll: 'nearest' }),
    key: combo => pressKey(cdp, combo),
    async hover(sel) {
      const { x, y } = await centre(ev, sel, 'nearest');
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    },
    // The pointer to the page's corner, where it lights nothing up.
    park: () => cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 }),
    // The folders label reads DEMO_ROOT_LABEL, not the scratch folder's path (which
    // carries the Windows user name); re-applied per shot in case a scan redrew it.
    async shot(name, opts) {
      await ev(`renderRoots([${JSON.stringify(DEMO_ROOT_LABEL)}])`);
      await settle(ev);
      const out = await capture(cdp, ev, path.join(dir, name), opts);
      console.log('  ' + out);
      return out;
    },
  };
}

// Full-window shots are this size; the demo board's five columns fill its width.
const WINDOW = '1440x900';

async function shootFirstLaunch(s) {
  await s.size('1440x340');   // the empty columns are only headers: nothing below them
  if (!await s.wait(`document.getElementById('emptyState').style.display==='flex'`, 20000))
    throw new Error('the empty-folder banner never showed');
  await s.park();
  await s.shot('install-first-launch.png');
}

async function shootDemo(s) {
  const card = key => `#board .card[data-card-id="${demoId(key)}"]`;
  await s.size(WINDOW);
  if (!await s.wait(`document.querySelectorAll('#board .card').length===${DEMO_CARDS} && sessions.some(x => (x.trees||[]).length)`, 30000))
    throw new Error('the demo board never finished loading');
  await s.park();
  await s.shot('guide-board-overview.png');
  await s.shot('quickstart-folder-bar.png', { el: '.row.rowtop', pad: 8 });

  // The filter row: Today, then Ctrl+click Yesterday, and one count caught mid-flash.
  await s.click(await dayButton(s, 'Today'));
  await s.click(await dayButton(s, 'Yesterday'), MODS.Ctrl);
  for (let tries = 1; ; tries++) {
    // A count that changes flashes its button green for 2 s. Freeze one a fifth of
    // the way in; the row is rebuilt every 10 s, so check it survived the shot.
    await s.js(() => {
      const b = [...document.querySelectorAll('#dayfilter .segbtn')].find(x => x.textContent.startsWith('15m ('));
      b.dataset.shot = 'flash';
      b.classList.add('flash-up');
      const a = b.getAnimations()[0];
      a.pause();
      a.currentTime = 400;
    });
    await s.park();
    await s.shot('guide-filters.png', { el: '.row.rowfilter', pad: 8 });
    if (await s.ev(`!!document.querySelector('#dayfilter [data-shot="flash"]')`) || tries === 3) break;
  }
  await s.click(await dayButton(s, 'All'));

  // One open card with its parts numbered. The card's body opens it; its title
  // would resume the session in VS Code.
  await s.click(card('thumbs') + ' .card-edited');
  await s.wait(`openId===${JSON.stringify(demoId('thumbs'))}`);
  await s.js(() => { selectedId = null; renderCards(); });   // no selection ring
  await s.hover(card('thumbs') + ' .card-tokens');        // the title's pencil and copy show on hover
  const rect = await s.js(stageCallouts, demoId('thumbs'), ANATOMY);
  await s.shot('guide-card-anatomy.png', { rect, scale: 2 });
  await s.js(unstageCallouts);
  await closeCard(s);

  // Quick Start: the board with one card open, at the top of its column.
  await s.click(card('contrast') + ' .card-edited');
  await s.wait(`openId===${JSON.stringify(demoId('contrast'))}`);
  await s.park();
  await s.shot('quickstart-board.png');
  await closeCard(s);

  // Find in files, over the last fortnight: the dialog and a margin of dimmed board.
  await s.click('button[onclick="openFindDialog()"]');
  await s.wait(`document.getElementById('findModal').style.display==='flex'`);
  await s.cdp('Input.insertText', { text: 'idempotency' });
  await s.js(() => {
    const local = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const from = new Date(); from.setDate(from.getDate() - 14); from.setHours(0, 0, 0, 0);
    const to = new Date(); to.setHours(23, 59, 0, 0);
    document.getElementById('findFrom').value = local(from);
    document.getElementById('findTo').value = local(to);
  });
  await s.click('#findRunBtn');
  if (!await s.wait(`/ in \\d+ sessions? \\(/.test(document.getElementById('findSummary').textContent)`, 20000))
    throw new Error('Find in files never answered');
  await s.park();
  await s.shot('guide-find-in-files.png', { el: '#findModal .modal', pad: 28 });
  await s.key('Escape');
  await s.wait(`document.getElementById('findModal').style.display!=='flex'`, 5000);

  // Last, since it leaves a drag in the air: "Follow up" picked up by its grip and
  // held over the top half of "Waiting on others", about to stack above it — between
  // it and "In progress". (Over the top bucket of a column the indicator line is
  // clipped by the column, so it wouldn't show.) The shot is those two columns.
  await s.js(() => { selectedId = null; renderCards(); });
  await holdBucketOver(s, 'b3', 'b5');
  const stacking = await s.js(() => {
    const a = document.querySelector('.col[data-bucket="b5"]').closest('.stack').getBoundingClientRect();
    const b = document.querySelector('.col[data-bucket="b3"]').closest('.stack').getBoundingClientRect();
    return { x: a.left - 10, y: a.top - 10, width: b.right - a.left + 20, height: a.height + 20 };
  });
  await s.shot('guide-bucket-stacking.png', { rect: stacking });
}

// The day-filter button labelled `label`, tagged so a selector finds it — the row
// is rebuilt on every click and every recount, so tag it just before using it.
async function dayButton(s, label) {
  await s.js(l => {
    const b = [...document.querySelectorAll('#dayfilter .segbtn')].find(x => x.textContent.startsWith(l + ' ('));
    if (!b) throw new Error('no day-filter button ' + l);
    b.dataset.shot = l;
  }, label);
  return `#dayfilter [data-shot="${label}"]`;
}

// Escape closes an open card while no field has focus.
async function closeCard(s) {
  await s.key('Escape');
  if (!await s.wait('openId===null', 3000)) throw new Error('Escape left the card open');
}

// Pick up bucket `drag` by its grip and hold it over the top half of bucket `over`.
// With drags intercepted, Chromium hands the drag to CDP instead of to Windows:
// the page sees dragstart, then the dragover this sends, as from a real mouse.
async function holdBucketOver(s, drag, over) {
  const { cdp, ev } = s;
  const from = await centre(ev, `.col[data-bucket="${drag}"] .col-grip`, 'nearest');
  const to = await s.js(id => {
    const r = document.querySelector(`.col[data-bucket="${id}"]`).getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 4) };
  }, over);
  await cdp('Input.setInterceptDrags', { enabled: true });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...from });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 5; i++) {
    const x = Math.round(from.x + (to.x - from.x) * i / 5), y = Math.round(from.y + (to.y - from.y) * i / 5);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
  }
  const data = { items: [{ mimeType: 'bucket', data: drag }], dragOperationsMask: 16 };   // 16 = move
  await cdp('Input.dispatchDragEvent', { type: 'dragEnter', ...to, data });
  await cdp('Input.dispatchDragEvent', { type: 'dragOver', ...to, data });
  if (!await s.wait(`draggingBucket===${JSON.stringify(drag)} && !!document.querySelector('.col[data-bucket="${over}"].drop-row-before')`, 3000))
    throw new Error(`bucket ${drag} never showed as held over ${over}`);
}

// The card-anatomy callouts: the number, what it points at in the card, and the
// side of the card the marker sits on. docs/user-guide.md lists them in this order.
const ANATOMY = [
  [1, '.card-edited', 'left'], [2, '.card-title', 'left'], [3, '.edit-title-btn', 'right'],
  [4, '.card-activity', 'left'], [5, '.card-tokens', 'left'], [6, '.desc-view', 'left'],
  [7, '.chips', 'left'], [8, '.note-view', 'left'],
  [9, '[data-vscode]', 'below'], [10, '[data-cardmenu]', 'below'], [11, '[data-worktree]', 'below'],
  [12, '[data-maximise]', 'below'], [13, '[data-hide]', 'below'],
];

// In the page: blank out everything around one card, put numbered markers beside
// the parts `marks` names, and return the rectangle that holds the lot.
function stageCallouts(id, marks) {
  const card = document.querySelector(`#board .card[data-card-id="${id}"]`);
  card.dataset.shotCard = '';
  card.closest('.stack').dataset.shotKeep = '';
  const accent = '#f59e0b';
  const css = document.createElement('style');
  css.id = 'shot-css';
  css.textContent = `
    #board .stack:not([data-shot-keep]), [data-shot-keep] .col-head, [data-shot-keep] .card:not([data-shot-card]) { visibility: hidden; }
    [data-shot-keep] .col { background: transparent; }
    [data-shot-keep] .cards { scrollbar-width: none; }
    .shot-mark { position: fixed; z-index: 5000; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%;
      background: ${accent}; color: #1f1e1c; font: 700 11px/18px "Segoe UI", system-ui, sans-serif; text-align: center; }
    .shot-lead { position: fixed; z-index: 4999; background: ${accent}; }`;
  document.head.appendChild(css);
  const C = card.getBoundingClientRect();
  const GAP = 18, STEP = 22, placed = [];
  const add = (cls, style, text) => {
    const e = document.createElement('div');
    e.className = cls;
    e.dataset.callout = '';
    Object.assign(e.style, style);
    if (text != null) e.textContent = text;
    document.body.appendChild(e);
  };
  for (const [n, sel, side] of marks) {
    const el = card.querySelector(sel);
    if (!el) throw new Error('nothing in the card matches ' + sel);
    const r = el.getBoundingClientRect();
    let x, y;
    if (side === 'below') {
      x = r.left + r.width / 2;
      y = C.bottom + GAP;
      add('shot-lead', { left: `${x - 0.75}px`, top: `${C.bottom}px`, width: '1.5px', height: `${GAP - 9}px` });
    } else {
      const out = side === 'left' ? -1 : 1, edge = side === 'left' ? C.left : C.right;
      y = r.top + Math.min(r.height, 18) / 2;   // level with the element's first line
      x = edge + out * GAP;
      // Lines sit closer than a marker is tall: a marker that would overlap one
      // already placed steps further out.
      while (placed.some(p => Math.abs(p.x - x) < 20 && Math.abs(p.y - y) < 20)) x += out * STEP;
      add('shot-lead', { left: `${Math.min(edge, x)}px`, top: `${y - 0.75}px`, width: `${Math.abs(x - edge)}px`, height: '1.5px' });
    }
    placed.push({ x, y });
    add('shot-mark', { left: `${x}px`, top: `${y}px` }, n);
  }
  const boxes = [C, ...[...document.querySelectorAll('[data-callout]')].map(e => e.getBoundingClientRect())];
  const M = 8;
  const left = Math.min(...boxes.map(b => b.left)) - M, top = Math.min(...boxes.map(b => b.top)) - M;
  return { x: left, y: top, width: Math.max(...boxes.map(b => b.right)) + M - left, height: Math.max(...boxes.map(b => b.bottom)) + M - top };
}

function unstageCallouts() {
  document.querySelectorAll('[data-callout], #shot-css').forEach(e => e.remove());
  document.querySelectorAll('[data-shot-keep], [data-shot-card]').forEach(e => { delete e.dataset.shotKeep; delete e.dataset.shotCard; });
}

// ---- the board served to a browser (--web) ----

// The exe with --serve on the scratch store, then a Chrome of the driver's own
// (its own profile, remote debugging on, headless unless --headed) opening the
// token link, which the server swaps for its cookie.
async function launchWeb(args, port, store) {
  const httpPort = +(flag(args, '--http-port') || WEB_PORT);
  const board = `http://127.0.0.1:${httpPort}/`;
  if (await fetch(board).then(() => true, () => false)) throw new Error(`something already answers on port ${httpPort} - pass --http-port`);
  const server = spawn(EXE, ['--serve', '--port', String(httpPort), '--no-browser'], { detached: true, stdio: 'ignore', env: { ...process.env, CSO_STORE_DIR: store, CSO_LIVE_SESSIONS_DIR: LIVE } });
  server.unref();
  if (!await waitFor(() => fetch(board).then(r => r.status === 401, () => false), 30000))
    throw new Error(`the server never came up on ${board} (pid ${server.pid})`);
  const token = fs.readFileSync(path.join(store, 'server-token'), 'utf8').trim();
  const profile = path.join(WORK, 'chrome-profile');
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  const chrome = spawn(chromePath(), [
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--window-size=1440,900', ...(args.includes('--headed') ? [] : ['--headless=new']), `${board}?token=${token}`,
  ], { detached: true, stdio: 'ignore' });
  chrome.unref();
  fs.writeFileSync(STATE, JSON.stringify({ mode: 'web', pid: server.pid, chromePid: chrome.pid, port, httpPort, store, board, profile }, null, 2));
  if (!await waitFor(async () => (await pages(port)).some(t => t.url.startsWith(board)), 45000))
    throw new Error(`Chrome never showed the board on port ${port} (pid ${chrome.pid})`);
  await withBoard(({ ev }) => waitFor(() => ev(`typeof store!=='undefined' && !!store && !!store.cards`), 20000), port);
  const browser = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).Browser;
  print({ mode: 'web', pid: server.pid, chromePid: chrome.pid, port, board, store, browser, shots: SHOTS });
}

// Chrome first — closing the tab is what a person does, and its pagehide flush has a
// server to go to — then the server's window, which stops it the way its own Stop
// button does: one last save, then the port is let go.
async function quitWeb(s) {
  try {
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${s.port}/json/version`)).json();
    const ws = new WebSocket(webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
    await waitFor(() => !alive(s.chromePid), 10000);
  } catch { /* already gone */ }
  let how = 'was not running';
  if (alive(s.pid))
    how = ps(`$p=Get-Process -Id ${s.pid} -ErrorAction SilentlyContinue; if(-not $p){'was gone'} elseif($p.CloseMainWindow() -and $p.WaitForExit(15000)){'stopped'} else { Stop-Process -Id ${s.pid} -Force; 'killed' }`);
  const dir = s.profile.toLowerCase().replace(/'/g, "''");
  const swept = ps(`$d='${dir}'; $n=0; Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.ToLower().Contains($d) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $n++ }; $n`);
  fs.rmSync(STATE, { force: true });
  console.log(`server ${how}; leftover Chrome processes swept: ${swept}`);
}

// A second tab on the same board takes it over; the first one stands down and says
// so, and takes it back when asked.
async function secondTab(check) {
  const s = readState();
  const first = (await pages(s.port)).find(t => t.url.startsWith(s.board));
  const tab = await (await fetch(`http://127.0.0.1:${s.port}/json/new?${encodeURIComponent(s.board)}`, { method: 'PUT' })).json();
  try {
    await withBoard(async ({ ev }) => {
      check('a second tab takes the board over and the first stands down', await waitFor(() => ev(`bridge.state==='superseded' && !!document.querySelector('#hostLink.superseded')`), 10000));
    }, s.port, first.id);
  } finally {
    await fetch(`http://127.0.0.1:${s.port}/json/close/${tab.id}`);
  }
  await waitFor(async () => (await pages(s.port)).length === 1, 5000);
  await withBoard(async ({ cdp, ev }) => {
    await clickAt(cdp, ev, '#hostLink button');
    check('...and takes it back when asked', await waitFor(() => ev(`bridge.state==='open' && !document.getElementById('hostLink')`), 10000));
  }, s.port, first.id);
}

function usage() {
  console.log(`usage: node .claude/skills/run-session-organiser/driver.mjs <command> [...]
  launch [--store DIR] [--port N]   start the built app on a fresh seeded scratch board (or a COPY you name)
         [--demo | --empty]         ...or on the made-up demo board, or a first run on an empty folder
         [--demo --rich]            ...the demo board with deep conversations and full summary notes
         [--web [--http-port N] [--headed]]   ...served to a Chrome of the driver's own instead (--serve)
  smoke [--web [--headed]]          launch, drive the golden path, screenshot, quit - PASS/FAIL
  docs-shots [--out DIR]            retake every screenshot in docs/images on the demo boards
  eval "<js>"                       evaluate in the board page, print the result as JSON
  wait "<js>" [ms]                  poll until the expression is truthy, print it
  ss [file.png] [--size WxH]        screenshot the board (default: ${SHOTS}), laid out at WxH
     [--el "<selector>"] [--pad N]  ...or just one element, N px around it (default 8)
     [--scale N]                    ...at N times the pixels, for a close-up
  click "<selector>"                real mouse click at the element's centre
        [--ctrl] [--middle]         ...with Ctrl held, or with the mouse wheel's button
  type "<text>"                     insert text where the focus is
  key <Key|Ctrl+Key>                Enter Escape Tab Backspace Delete Home End arrows F2 F3 F4, letters, digits
  drop "<selector>" <file>...       drag files in from outside onto the element ("sample" = a test PNG)
  paste-image "<selector>" <img> [text]   paste an image (plus text, if given) into the element
  targets                           every page the WebView2 has open (a stray drop opens its own)
  quit                              close the app (or Chrome, then the server), sweep leftover windows
  harness "<js>"                    evaluate in the board script under Node - no app`);
  process.exit(2);
}

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd || !commands[cmd]) usage();
try { await commands[cmd](rest); }
catch (e) { console.error(`error: ${e.message}`); process.exit(1); }
