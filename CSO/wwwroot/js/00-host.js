// Claude Session Organiser — the board script, before part 1: which host the page is in.
// The desktop app and the standalone preview load this copy, which names none: the
// board then talks to WebView2 (window.chrome.webview) or, with no host at all,
// draws the demo board. The web host (SessionOrganiser.exe --serve) answers this
// path with a copy of its own that sets CSO_HOST to {kind:'web'}, which is what
// turns the browser bridge on (00-web-bridge.js, picked up in 01-state.js).
window.CSO_HOST=null;
