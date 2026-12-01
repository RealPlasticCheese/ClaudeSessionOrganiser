// Loads the board script — the wwwroot/js/*.js files, in the order index.html
// lists them — into a Node vm context with a permissive fake DOM, so the pure
// logic (card state, filters, Markdown, caches) can be unit-tested with
// `node --test Tests/js`. Each file runs as its own script, exactly as the browser
// runs them: a top-level statement that reaches into a later file fails here too.
// The bootstrap (DOMContentLoaded) is never fired and there is no bridge unless
// asked for, so nothing renders or posts; tests drive the functions directly.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function stubEl() {
  const e = {
    style: {}, dataset: {}, children: [], childNodes: [], attributes: {},
    innerHTML: '', textContent: '', value: '', checked: false, disabled: false, title: '', className: '', id: '',
    scrollTop: 0, scrollHeight: 0, clientHeight: 0, offsetHeight: 0, offsetWidth: 0, hidden: false, nodeType: 1,
    parentElement: null, nextSibling: null, previousSibling: null, firstChild: null, lastChild: null,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    appendChild(c) { this.children.push(c); return c; }, removeChild(c) { return c; }, insertBefore(c) { return c; }, replaceChildren() {}, remove() {},
    querySelector() { return stubEl(); }, querySelectorAll() { return []; }, closest() { return null; }, contains() { return false; },
    getAttribute(n) { return this.attributes[n] ?? null; }, setAttribute(n, v) { this.attributes[n] = String(v); }, removeAttribute(n) { delete this.attributes[n]; }, hasAttribute(n) { return n in this.attributes; },
    focus() {}, blur() {}, select() {}, click() {}, scrollIntoView() {}, scrollTo() {},
    append() {}, prepend() {}, before() {}, after() {}, replaceWith() {}, matches() { return false; }, cloneNode() { return stubEl(); },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    animate() { return { cancel() {}, finished: Promise.resolve() }; },
  };
  return e;
}

// The board script as index.html loads it: every `<script src="js/…">`, in order.
// Falls back to the largest inline script for a page that still carries one.
function boardScripts() {
  const root = path.join(__dirname, '..', '..', 'wwwroot');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const srcs = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"[^>]*>/g)].map(m => m[1]);
  if (srcs.length) return srcs.map(s => ({ filename: s, code: fs.readFileSync(path.join(root, s), 'utf8') }));
  const inline = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  return [{ filename: 'index.html#script', code: inline.reduce((a, b) => (a.length > b.length ? a : b)) }];
}

// What the web host serves in place of wwwroot/js/00-host.js (BoardServer.HostScript;
// BoardServerTests checks the two agree).
const WEB_HOST_SCRIPT = "window.CSO_HOST={kind:'web'};";

function load(opts = {}) {
  const document = {
    documentElement: stubEl(), body: stubEl(), head: stubEl(), activeElement: stubEl(), title: '',
    getElementById() { return stubEl(); }, querySelector() { return stubEl(); }, querySelectorAll() { return []; },
    createElement() { return stubEl(); }, createTextNode(t) { return { textContent: t, nodeType: 3 }; }, createDocumentFragment() { return stubEl(); },
    addEventListener() {}, removeEventListener() {}, hasFocus() { return true; },
    execCommand() { return true; },
  };
  const sandbox = {
    console, JSON, Date, Math, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, structuredClone,
    document, navigator: { clipboard: { writeText: async () => {} }, userAgent: 'node' },
    location: { href: 'https://app.local/index.html', search: '' },
    innerWidth: 1280, innerHeight: 800,
    matchMedia() { return { matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} }; },
    requestAnimationFrame(fn) { return setTimeout(fn, 0); }, cancelAnimationFrame(id) { clearTimeout(id); },
    getComputedStyle() { return { getPropertyValue() { return ''; } }; },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    Proxy, Map, Set, Promise, Object, Array, String, Number, Boolean, RegExp, Error, TypeError, Symbol, Intl, isNaN, isFinite, parseInt, parseFloat, encodeURIComponent, decodeURIComponent,
  };
  if (opts.web) {
    // The page as the web host serves it: a browser's address and globals, faked by
    // the test (WebSocket above all), and below, the host's own copy of js/00-host.js.
    Object.assign(sandbox, { location: { href: 'http://127.0.0.1:47380/', protocol: 'http:', host: '127.0.0.1:47380', search: '' } }, opts.web);
  }
  if (opts.bridge) {
    // A fake WebView2 bridge: the script picks it up as `bridge` and every send()
    // lands in `posted` as the parsed message.
    sandbox.chrome = { webview: { posted: [], listeners: [], postMessage(j) { this.posted.push(JSON.parse(j)); }, addEventListener(t, fn) { this.listeners.push(fn); } } };
  }
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};
  const ctx = vm.createContext(sandbox);
  for (const { filename, code } of boardScripts())
    vm.runInContext(opts.web && filename === 'js/00-host.js' ? WEB_HOST_SCRIPT : code, ctx, { filename });
  // Top-level `let`/`const` live in the script scope, not on the global object:
  // reach them (and assign to them) by evaluating code in the same context.
  const ev = code => vm.runInContext(code, ctx);
  // Objects from the vm realm have foreign prototypes, which strict deep-equality
  // rejects; `j` hands back a plain JSON clone for such comparisons.
  const j = code => JSON.parse(JSON.stringify(ev(code)));
  const posted = () => (sandbox.chrome ? sandbox.chrome.webview.posted : []);
  return { ctx, ev, j, posted, fn: name => ev(name) };
}

module.exports = { load, stubEl, boardScripts };
