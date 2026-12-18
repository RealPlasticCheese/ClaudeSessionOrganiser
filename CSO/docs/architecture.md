# Architecture & Technical Reference

How the app is put together — for anyone maintaining it, extending it, or just
curious what's underneath. For build instructions see
[Installation & Building](installation.md).

## Overview

```
┌─────────────────────────── WPF window (MainWindow) ───────────────────────────┐
│  ┌──────────────────────── WebView2 control ─────────────────────────────┐    │
│  │            https://app.local/index.html  (wwwroot/index.html)         │    │
│  │       the entire board UI — plain HTML/CSS/JS, no dependencies        │    │
│  └──────────────────▲─────────────────────────────┬──────────────────────┘    │
│                     │ PostWebMessageAsJson        │ postMessage(JSON)         │
│                     │ (host → UI)                 │ (UI → host)               │
│  C# host: SessionReader · GitTrees · SessionSearcher · SessionWriter · Store  │
│           FileSystemWatcher · shell-outs (Explorer, vscode:// URIs)           │
└───────────────────────────────────────────────────────────────────────────────┘
        │ read-only            │ read-only             │ read/write
        ▼                      ▼                       ▼
  <root>\*.jsonl        <cwd>\.git\HEAD    %AppData%\ClaudeSessionOrganiser\organiser.json
  (Claude's transcripts) (git plumbing)
```

That is the desktop app. The same board can instead be served to a browser on
the same machine (`--serve`, see [The web host](#the-web-host)): the page and the
host are the same, and only what joins them changes —

```
  Chrome / Edge tab  ── http://127.0.0.1:47380/ ──  Kestrel (loopback only)
  index.html + js/       page, js/, /img/ (image cache)    │
  bridge = WebSocket ──────────── /ws ──────────── WebBoardShell
  (00-web-bridge.js)                                       │
                                     BoardHost — the same one the window wraps
```

The split is simple: **JS owns all UI state and rendering; C# does the file work
JS can't** (disk scanning, the watcher, dialogs, shell-outs, persistence). The
UI sends the store back on every change — everything but the three host-owned
fields (`root`, `window`, `worktrees`), which the host carries forward — and the
host hands it to its single background writer (`SaveQueue`): the store is
serialised on the UI thread, which owns it, and written on the pool, with a
burst of edits becoming one write of the latest state. The close handshake waits
for the writer; a last write that still fails is parked as an emergency copy.

## Project layout

Three projects. `SessionOrganiser.csproj` (net10.0-windows) is the desktop app: the WPF window around
WebView2, and the composition root that decides between it and the web host. `Core\SessionOrganiser.Core.csproj`
(plain net10.0) is everything else that doesn't need a window — the board's host itself (`BoardHost`: every
message handler, the scans and watchers, the saves, the usage poll), readers, store, git plumbing, usage,
images, log, message names — and has no desktop dependency, so it builds and tests anywhere.
`Server\SessionOrganiser.Server.csproj` (net10.0 + the ASP.NET Core shared framework) is the web host: Kestrel,
the WebSocket bridge and the way in. All three share the `SessionOrganiser` namespace; the split is about
dependencies. `Tests\SessionOrganiser.Tests.csproj` references all three.

| File | Role |
|---|---|
| `MainWindow.xaml(.cs)` | The desktop shell (`IBoardShell`): hosts WebView2 and delivers its messages to `BoardHost` on the window's own thread (the host's loop, `DispatcherLoop`), and does what only a window can — the title bar, the clipboard, the folder and Save dialogs, zoom sync, the manual's window, the close handshake and Win32 window-placement persistence. |
| `Core/BoardHost.cs` | The board's host, shared by both shells: one `IBridgeHost` method per message, the scan-and-push pipeline, the folder and store watchers, the save queue and its notices, the usage poll and the title text, and the shell-outs (Explorer, `vscode://`, the CLI fork, Find PR). Everything it does to its state runs on one thread, its `IHostLoop`'s. |
| `Core/BoardShell.cs` | `IBoardShell`: the few things that depend on where the board is shown — deliver a message, set the title, put text on the clipboard, pick a folder, pick a file to save, zoom, open the manual. |
| `Core/HostLoop.cs` | `IHostLoop`, the thread that owns the store (the WPF dispatcher on the desktop); `HostLoopThread`, the web host's own such thread, with a `SynchronizationContext` so awaits come back to it; and `Debouncer`, which replaced the window's stop-and-restart `DispatcherTimer`s. |
| `Server/BoardServer.cs` | The web host: Kestrel on 127.0.0.1, the token cookie, the Host and Origin checks, the page and the image cache as static files, `js/00-host.js` answered with its own copy, the `/ws` bridge, and the stop that asks the page for its last save. See [The web host](#the-web-host). |
| `Server/WebBoardShell.cs` | The browser as an `IBoardShell` (title and clipboard become messages; dialogs, zoom and the manual are the page's), the one-tab-at-a-time rule, and `BoardConnection`, one tab's socket with its send queue. |
| `Server/ServeArguments.cs` | `--serve [--port N] [--no-browser]`, parsed. |
| `ServerWindow.xaml(.cs)` | What `--serve` shows instead of the board: the address, Open in browser, Open as app (Chrome's — or Edge's — `--app` window, found by `Shell.ResolveAppBrowser` and started by `Shell.AppWindowLaunch`), Copy link, and Stop (which is closing it). |
| `Core/ParseCache.cs` | The reader's per-file cache — each transcript's last parse keyed by path and file identity — kept across scans and persisted beside the store (`scan-cache.json`), so a restart parses only what changed while the app was closed. An entry carries the pass's own state and stopping point, so a transcript that has only grown is parsed from there, not from byte zero. |
| `Core/SessionReader.cs` | Scans the sessions folder; parses each `.jsonl` for title, latest-activity timestamp, and the working directories the conversation happened in (with activity spans). Strictly read-only. |
| `Core/GitTrees.cs` | Turns those working directories into the git trees they belong to — clone or linked worktree — and credits each session with the branches it *committed on* or *created*, dated off the tree's reflog; reads git's plumbing files directly, and remembers what it finds so a pruned worktree keeps its history. |
| `Core/SessionSearcher.cs` | Line-by-line plain-text search over transcripts for Find in files. Read-only. |
| `Core/LiveSessions.cs` | Which sessions are running right now: reads the file Claude Code keeps per running process (`~/.claude/sessions/<pid>.json` — the session it holds and whether Claude is `busy`, `idle` or `waiting` for you to answer, and what on), keeping only those whose process is still running and is the same process (its start time against the file's `procStart`). Read-only, and lenient: Claude Code's folder is undocumented. See [Running sessions](#running-sessions). |
| `Core/SessionWriter.cs` | The **one** writer to Claude's files: appends a `custom-title` record for renames. |
| `Core/SessionImages.cs` | The image store: screenshots pasted into a prompt, lifted out of the transcript's base64 and written to `%AppData%\ClaudeSessionOrganiser\Images\<session>\`, named by content hash — and pictures pasted or dropped into a card's summary notes, under the card's id, with any other file dropped there in a hash-named folder under its own name. Written to by the on-demand exchange read and by `saveImage` / `saveFile`, never by the scan. |
| `Core/Store.cs` | Loads/saves `organiser.json` with atomic writes, backups, snapshots and corruption recovery. |
| `Core/Models.cs` | The data types crossing the bridge (`SessionInfo`, `SessionTree`, `WorktreeInfo`, `CardState`, `Bucket`, `OrganiserStore`, `FolderDiagnostic`, `StatePayload`). |
| `Core/Bridge.cs`, `Core/Messages.cs`, `Core/BridgeRouter.cs`, `Core/Payloads.cs` | The contract with the board: the message names both ways, a typed record for each inbound message (`Inbound.<Name>`), the `IBridgeHost` interface the window implements and the router that parses and dispatches, and the typed `*Payload` records the host posts. |
| `Core/SessionLocator.cs` | From a session id to its files: the id check every id-driven action runs first, the transcript under the configured root and patterns, its recorded working directory, its scratchpad. |
| `Core/Shell.cs` | The shell-outs, split into the pure half that decides what would run (allowed URLs, the Explorer argument for a note's path, `vscode://` URIs, the Claude CLI command line) and the launchers, which never throw. |
| `Core/SessionForker.cs` | Fork by copying: the transcript under a new id, its sidecar folder and its temp workspace. |
| `Core/SessionPurger.cs`, `Core/RecycleBin.cs` | Maintenance's purge: which hidden sessions may go (checked again on the host), and sending each one's transcript and side folders to the Recycle Bin through the shell (`SHFileOperation`, undoable, no dialogs). |
| `wwwroot/index.html` | The board's markup and styles, plus a one-line theme bootstrap; it loads the board script from `wwwroot/js/`. |
| `wwwroot/js/00-host.js`, `wwwroot/js/00-web-bridge.js` | Which host the page is in (this copy names none; the web host serves one that says `web`), and the browser's bridge: a WebSocket with WebView2's `postMessage` / `message` shape, plus the page-side half of what the desktop host does with a window. |
| `wwwroot/js/*.js` | The board script, ~6,800 lines of vanilla JS split by concern and loaded in order — state and the bridge first, rendering and the reports last. Classic scripts, not modules: top-level `let`/`const` are shared across the files, so any file's functions can call another's once all have loaded, and `Tests/js/harness.js` loads them the same way. |
| `DocsWindow.xaml(.cs)` | The manual viewer: a second WebView2 window pointed at `docs.html`; external links are handed to the system browser. |
| `wwwroot/docs.html` | The documentation viewer UI: sidebar nav, back/forward history, and a small hand-rolled Markdown renderer scoped to the constructs the manual uses. |
| `App.xaml(.cs)`, `app.manifest`, `app.ico` | WPF scaffolding (PerMonitorV2 DPI awareness) and the composition root: it decides the store folder (`CSO_STORE_DIR`, `--allow-multiple`), builds the one `Store` instance, points the log at it, takes the single-instance mutex and opens `MainWindow` with it — or, with `--serve`, `ServerWindow`. The mutex covers both: a window and a server on one store would overwrite each other's saves. |

## Hosting the UI

- The WebView2 **user-data folder** is placed under the store directory
  (`%AppData%\ClaudeSessionOrganiser\WebView2`), keeping caches out of the
  install dir.
- `wwwroot` is mapped to a **virtual host** `app.local` and navigated as
  `https://app.local/index.html` — a proper origin, so clipboard and other
  browser APIs behave.
- **DevTools are enabled**: right-click → Inspect inside the app to tweak the
  UI live.
- **Demo mode:** opening `wwwroot/index.html` directly in a browser (no bridge)
  renders sample data — a zero-setup way to iterate on styling.

### The web host

`--serve` runs `BoardServer` instead of the window: the same `BoardHost` on a
thread of its own (`HostLoopThread`), the page and `js/` served from `wwwroot`, the
image cache served under `/img/` (`StatePayload.imagesBase`, which the desktop sets
to `https://img.local/`), and the bridge as a WebSocket at `/ws`. On the page,
`js/00-host.js` — which the server answers with its own copy, setting
`CSO_HOST.kind` to `web` — makes `01-state.js` take `createWebBridge()` as `bridge`
in place of `window.chrome.webview`. The bridge has the same two members the board
uses, so nothing else in the board knows the difference, and it does in the page
what the desktop host does with a window: `saveTextFile` becomes a download,
`openDocs` a tab, `browse` asks for a path (and sends it as `browse`'s `path`),
`setZoom` is dropped for the browser's own zoom, and the `title`, `clipboard` and
`flush` pushes are taken before the board's handler sees them.

**The way in.** The host can rename transcripts, delete branches, write files and
launch programs, and in WebView2 only the app's own page could ask it to. A server
on localhost can be reached by any page in any browser on the machine — a WebSocket
isn't covered by CORS — so:

- Kestrel listens on `127.0.0.1` only. The empty builder is used, so no settings
  file or environment variable can add an endpoint.
- Every request needs the cookie `cso-<port>` carrying the store's access token
  (`server-token` beside `organiser.json`, 32 random bytes, kept so a bookmark and
  the cookie survive a restart). The launch link carries the token as `?token=`; the
  server swaps it for the cookie — HttpOnly, SameSite=Strict, so no other site's
  page can send it — and redirects to drop it from the address bar. Without the
  cookie: 401; with a wrong token: 403.
- A `Host` header other than `127.0.0.1`, `localhost` or `[::1]` at the server's
  port is refused (400), which is what stops a DNS-rebinding page reaching it under
  a name of its own; the WebSocket also wants an `Origin` of one of those (403).
- `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, `no-referrer`,
  `no-store`. Only pictures are served from the image cache.

**One tab at a time.** Two tabs would each send the whole store on every change and
the last would silently win — the reason the desktop app has its single-instance
lock — so a new connection takes the board and the previous one is closed with
status 4001; its page stops sending and covers the board with a note and a button
to take it back (which says `ready`, since the other tab may have changed things).
A message is checked against the active tab as it arrives, not when it runs, so a
save that arrived before a takeover is handled ahead of the new tab's `ready` and is
in the state it gets. While the connection is down the page keeps what it sends —
only the latest `save`, since each is the whole store — and on reconnecting sends it
and then `ready`.

**Stopping** is the close handshake again: the server pushes `flush`, the page
sends any save still in its 350 ms debounce, the server waits (≤ 700 ms) for it,
closes the socket (1001) and runs `BoardHost.Shutdown` — the writer flushed, the
emergency copy if the last write failed, the parse cache.

## The message bridge

All communication is JSON messages. UI → host via
`window.chrome.webview.postMessage`, host → UI via `PostWebMessageAsJson` — or, in
a browser, both ways over the web host's WebSocket, with the same messages.

On the host side nothing reads JSON by hand. `BridgeRouter.Dispatch` parses each
message into its typed record (`Inbound.<Name>`, one per row below, in
`Core/Messages.cs`) and calls the matching method on `IBridgeHost`, which
`BoardHost` implements — so a new message needs a record, a routing line and a
handler before anything builds, and a test walks the names to make sure none was
forgotten. An unknown name, malformed JSON or a message missing a field it needs is
dropped and logged; a handler that throws is logged rather than allowed to take the
bridge down. Replies are the `*Payload` records in `Core/Payloads.cs`, serialised
camelCase, and a test checks they carry every property the board reads.

### UI → host

| `type` | Payload | Action |
|---|---|---|
| `ready` | — | UI booted; host replies with `state`. |
| `refresh` | — | Rescan the folder; host replies with `sessions`. |
| `browse` | `path`? | Add a sessions folder to the watched list: `path` when the page sends one (a browser has no folder picker, so it asks for the path; it must be a full path to a folder that exists, or a `notice` says why not), else the one the folder-picker dialog comes back with. |
| `setRoot` | `path` | Replace the watched folders with this one (persist, restart the watchers, push `state`). |
| `removeRoot` | `path` | Stop watching that folder — its cards stay in the store — then persist, restart the watchers, push `state`. |
| `addAllProjects` | — | Add every folder under `%UserProfile%\.claude\projects` that holds a session file — one per Claude Code project — then persist, restart the watchers, push `state`. |
| `save` | `store` | Persist the store — everything but the host-owned `root`, `window` and `worktrees`, which the host carries forward — through the background `SaveQueue`; a burst of edits is one write. |
| `openVsCode` | `id` | Dispatch `vscode://anthropic.claude-code/open?session=<id>`. |
| `newVsCodeSession` | — | Dispatch `vscode://anthropic.claude-code/open`. |
| `openFolder` | `id` | Explorer with the session's file pre-selected. |
| `openScratchpad` | `id` | Explorer at the session's scratchpad (deepest existing segment). |
| `copySessionPath` | `id`, `prefix`? | Resolve the `.jsonl` path and copy to clipboard. With `prefix` (the card's `id - title`) the copy is `prefix (path)`, the path in double quotes when it holds whitespace or a character `cmd` needs quoted. |
| `renameSession` | `id`, `title` | Sanitise + append a `custom-title` record. |
| `findInFiles` | `query`, `ids`, `matchCase`, `regex`, `wholeWord` | Search those files on a background thread; reply `findResults`. |
| `openFileAtLine` | `id`, `line`, `col` | Dispatch `vscode://file/<path>:<line>:<col>`. |
| `getExchanges` | `id`, `count`, `tag`, `oneSession` | Read the last `count` exchanges (prompt + reply) from the transcript on a thread-pool thread (`ExchangeReply`), so a report opening many sections never stalls the window; reply `exchanges` as each read finishes. `tag` is echoed back untouched so the UI can tell a report section's read (no tag) from a pull into a card's notes (`pull`). `oneSession` marks a report on that session alone, which may send up to 5,000,000 characters instead of 250,000. |
| `setZoom` | `factor` | Apply zoom to the WebView2 control. (In a browser the page keeps it: the browser's own zoom is the zoom.) |
| `openStore` / `openStoreFolder` | — | Open `organiser.json` / reveal it in Explorer. |
| `reloadStore` | — | Re-read `organiser.json` from disk and push a fresh `state` (the file wins). |
| `snapshot` | — | Write a point-in-time snapshot of `organiser.json` to `Backups\` now — the maintenance panel asks before it removes cards; reply `notice`. |
| `storeStats` | — | Measure the store folder — `organiser.json`, the snapshots, the image cache, the log — off the UI thread; reply `storeStats`. |
| `purgeSessions` | `ids`, `olderThanDays` | Maintenance's purge: send these hidden sessions' files to the Recycle Bin (`SessionPurger`, on a thread-pool thread); reply `purgeSessions`, then rescan. The only message that removes a session's files. Each id is checked again against the host's store before anything is touched — the card hidden, not flagged deleted, not a non-Claude item; the transcript in a watched folder and last written more than `olderThanDays` days ago; no Claude Code process holding it. The transcript goes alone and first, then its sidecar folder, `file-history\<id>`, `session-env\<id>` and temp workspace together. The cards are left to the board. |
| `openDocs` | — | Open (or re-activate) the documentation viewer window. (In a browser the page opens `docs.html` in a tab instead.) |
| `counts` | `text` | The board's "N sessions / M items" readout for the title bar. |
| `refreshUsage` | — | Poll the Claude usage endpoint now (rate-limited by the host). |
| `openUrl` | `url` | Open an http(s) link in the system browser. |
| `revealPath` | `path` | Reveal a local path named in a note in Explorer (never launched). |
| `findPr` | `branch`, `repoRoot`, `path`, `sha` | Open a console that looks up the branch's pull requests in Azure DevOps. |
| `gitDelete` | `kind` (`branch`/`worktree`), `root`, `branch`, `path`, `force` | Delete a branch, or remove a linked worktree, in that clone; reply `gitDelete`. The only message that changes a repository — it refuses a trunk name, a name starting with `-`, a path that isn't a folder, and the clone itself, and it never passes `--force`. |
| `gitInventory` | `roots` | Ask git what each clone still holds — its local branches and its attached worktrees; reply `gitInventory`. The one place the app runs `git`, and it only ever lists. |
| `forkSession` | `id`, `newId`, `prompt` | Fork the session in a terminal via the Claude CLI, optionally seeding a first prompt. |
| `forkSessionCopy` | `id`, `newId` | Fork by copying the transcript, its sidecar folder and its temp workspace to a new session id (`SessionForker`, on a thread-pool thread). |
| `saveTextFile` | `suggestedName`, `text` | Show a Save dialog and write the text as UTF-8 (report export). (In a browser the page downloads it instead.) |
| `saveImage` | `token`, `id`, `mediaType`, `base64` | Write a picture pasted or dropped into card `id`'s summary notes to the image store; reply `imageSaved`. Only the types the board draws (PNG, JPEG, GIF, WebP, BMP), 32 MB at most. |
| `saveFile` | `token`, `id`, `name`, `base64` | Write any other file dropped on card `id`'s summary notes to the image store, as `<card>\<hash>\<name>`; reply `imageSaved`. The name is the page's, so it is sanitised; 32 MB at most. |

### Host → UI

| `type` | Payload | Meaning |
|---|---|---|
| `state` | `root`, `roots`, `sessions`, `store`, `diagnostic` | Full state on load / folder change. Each session carries `root` and `project` (the folder it was found under and that folder's leaf name); `diagnostic.roots` says per folder whether it exists and how many files matched. |
| `sessions` | `sessions`, `diagnostic` | Fresh scan results (watcher or manual refresh). |
| `live` | `sessions` (`id`, `status`, `sinceUtc`, `waitingFor`) | Every session a running Claude Code process holds: `status` is `busy` (Claude is working), `idle` (its turn is done) or `waiting` (stopped mid-turn until you answer), `sinceUtc` when it became so, `waitingFor` what a waiting one waits on in Claude Code's words (`permission prompt`), when the file says. Sent after every `state`, then whenever it changes. A session not listed isn't running. See [Running sessions](#running-sessions). |
| `zoom` | `factor` | A native Ctrl+/−/scroll zoom happened; sync the label and persist. |
| `findResults` | `query`, `groups`, `filesSearched`, `totalMatches`, `capped`?, `error`? | Search results, grouped per session; each match carries `role` and highlight `spans`. `error` replaces results for an invalid regex. |
| `exchanges` | `id`, `tag`, `found`, `exchanges`, `omitted`, `maxChars` | The conversation tail, newest first. Routed on `tag` by the UI. `omitted` counts the older exchanges that didn't fit in `maxChars`, the ceiling this read had, which the report names when it says so. |
| `gitDelete` | `ok`, `kind`, `root`, `branch`, `path`, `command`, `error` | What the delete did. `command` is the exact command line that ran, so the report can show it beside the outcome. |
| `gitInventory` | `repos` (`root`, `ok`, `error`, `branches`, `worktrees` — each `path` + the `branch` it has checked out) | What git says each clone currently holds. `ok` false means git could not be asked — which is not the same as "the branch is gone", and the UI keeps such rows rather than judging them. |
| `notice` | `level` (`warn`/`ok`), `text` | Host-side condition for the status line — today, a failed or recovered `organiser.json` save. |
| `usage` | `text`, `json` | `text` is the 5-hour and 7-day windows, one per line, for the Refresh button's tooltip. `json` is the usage endpoint's response body verbatim, for the toolbar's JSON viewer — the host picks no keys out of it, so per-model caps and anything that ships later are readable without a change on either side. Null until the first successful poll; a later failure keeps the last good body. |
| `imageSaved` | `token`, `id`, `ok`, `uri`, `error` | The answer to `saveImage` or `saveFile`, carrying its `token` back. `uri` is the `file:///` reference to write into the note (the same shape a transcript's screenshot gets); `error` says in words why there isn't one. Always sent, so the page never waits on nothing. |
| `storeStats` | `storeBytes`, `storePath`, `snapshotCount`, `snapshotBytes`, `backupDirectory`, `imageCount`, `imageBytes`, `logBytes` | Sizes and counts for the maintenance panel. |
| `purgeSessions` | `olderThanDays`, `purged`, `skipped` (`id`, `reason`), `leftovers` | What the purge did: the ids whose transcripts went to the Recycle Bin, the ones it left alone and why, in words, and the side folders of purged sessions that stayed. The board then removes the purged sessions' cards that hold nothing written on them. |
| `title` | `text` | Web host only: the title-bar text (the board's counts and the usage windows), which the page puts on its tab. The desktop app sets its window's title instead. |
| `clipboard` | `text` | Web host only: text for the viewer's clipboard (Copy session path) — the host can't reach a browser's clipboard, so the page writes it. |
| `flush` | — | Web host only, as it stops: send any save still waiting out its debounce now — the browser's half of the close handshake. |

### Security at the bridge

Session ids arrive from the UI and end up in shell-outs (`explorer.exe`,
`vscode://` URIs) and file paths, so every id-driven handler validates them
first (`SessionLocator.IsSafeId`): ≤128 chars, only `[A-Za-z0-9._-]`, no `..`. This
deliberately doesn't assume Claude's current GUID shape — any future id format
passes as long as it's shell- and path-safe.

## Reading sessions (`SessionReader`)

`ScanFolder(root, patterns, recursive)` enumerates files matching the configured
patterns (default `*.jsonl`; a file matched by several patterns is read once)
and makes a single line-by-line pass over each file, extracting:

- **Title**, preference order matching VS Code's session list:
  1. last `custom-title` record (user rename)
  2. last `ai-title` record (Claude-generated)
  3. last `summary` record (older format)
  4. first user message text
  5. the GUID (fallback)
- **Latest activity**: the max `timestamp` across *genuine conversation turns
  only* — assistant messages, or user messages carrying real prompt text.
  Everything else is skipped — bookkeeping records (for example `attachment`,
  `ai-title`, `mode`, `queue-operation`, `file-history-*`; only `user` and
  `assistant` are recognised, the rest aren't enumerated), machine-only user
  records (a bare `tool_result`, a slash command's `<command-name>` envelope, a
  `<task-notification>`, a compaction summary) and sub-agent (`isSidechain`)
  traffic — because they can be written days after the conversation ended and
  would make the board disagree with VS Code's ordering. A user record that is
  only pasted images counts, as `[image]`. The scan never decodes an image — it
  runs over every transcript on every watcher tick, and a screenshot is a third of
  a megabyte of base64. Extracting them belongs to the on-demand read below.
- **Working directories**: a tally of the `cwd` on each of those same turns,
  case-insensitive (`c:\build` and `C:\build` are one folder), each with its
  timestamps folded into **activity spans** — stretches of records ≤30 min apart
  — which is what `GitTrees` matches a tree's commits against. It rides on
  records already being parsed, so it costs a few property lookups, and it uses
  the genuine-conversation-turn gate for the same reason the timestamp does — a
  bookkeeping record written days later from somewhere else would misreport where
  the work happened. The tally stays host-side (`[JsonIgnore]`); what reaches the
  UI is the resolved trees, below. (The records also carry a `gitBranch`, but
  it's deliberately ignored: Claude stamps the literal `HEAD` whenever the
  session's start folder isn't a repository — every session on a board rooted at
  a folder of repositories — and the tree history answers better anyway.)

Everything degrades instead of throwing: unreadable files are skipped, malformed
lines ignored, a bad pattern skipped. When *nothing* matches, the scan probes
how many other files the folder holds (capped at 1000) so the UI can distinguish
"empty folder" from "folder full of files we don't recognise" — the signature of
a transcript-format change (`FolderDiagnostic`).

ISO-8601 UTC timestamps sort lexicographically, so the max is found with plain
string comparison — no per-line date parsing.

`LastExchanges(path, count, maxChars, out dropped)` is the other read: the last
`count` exchanges, newest first, where an exchange is one prompt plus every
assistant text turn that followed it before you spoke again. It backs both the
report and the two pull buttons, so there is one definition of "an exchange" in the
app rather than one per caller. Machine-only user records (a bare `tool_result`)
don't start one, sub-agent traffic (`isSidechain`) is skipped entirely, and the file
is walked once front to back holding at most `count` of them — the read is the
expensive part, not the keeping, which is why depth is near-free at the UI.

A prompt is **every** text block of its user record, with the harness's context
stripped out (`<system-reminder>`, and the IDE's `<ide_selection>` /
`<ide_opened_file>` — what was selected or open in the editor when you sent it).
Both matter: a prompt sent with a selection attached arrives as two blocks with the
IDE context *first*, so reading only the first block and stripping it left nothing,
the record was taken for machinery, and Claude's reply folded into the previous
exchange. A record that is nothing but such context still doesn't start one.

`count <= 0` means **every** exchange (the report's **Max**). That would otherwise
hold a whole transcript in memory, so `maxChars` bounds the text retained: the
oldest are dropped until it fits, and the newest is never dropped however big it is
on its own. `dropped` is the shortfall — what was asked for, minus what came back —
worked out once at the end rather than attributed per removal, since an exchange
dropped early for size may have fallen outside `count` anyway. The host passes its
own reply budget as `maxChars`, so there is a single ceiling rather than one per
layer.

## Branches and worktrees (`GitTrees`)

`Attach(sessions, store)` labels each `SessionInfo` with the git trees it worked
in (`SessionInfo.Trees`) and returns whether the store learned anything worth
saving. `BoardHost.ScanAndPushAsync()` calls it after every scan — both
`PushState` and `PushSessions` go through it — and saves when it says so.

**Why the transcript alone isn't enough.** Claude's `gitBranch` is only as good
as the folder the session started in: it reads `HEAD` when that folder isn't a
repository, so a board rooted at a folder *of* repositories gets no branch from
any of its sessions. The `cwd` is the signal that holds up, but it moves around
during a session and points at whatever depth the work was at, so the folders
have to be folded up into trees. Several `cwd`s regularly fold into one tree and
their counts add up: what orders a session's list is how much of it happened in
the tree, not how many folders it touched there.

**Resolution, per distinct folder, no subprocesses:**

1. Walk up from the folder looking for `.git`. A **directory** means the main
   clone and its `HEAD` names the branch. A **file** means a linked worktree and
   holds `gitdir: …/.git/worktrees/<name>`, whose own `HEAD` names *its* branch
   and whose `commondir` leads back to the clone.
2. If the walk found nothing (or something less specific), fall back to the
   store's registry — the pruned-worktree case, where the folder is gone and the
   walk sails past it onto whatever sits above.
3. Failing both, infer from the siblings: a missing folder sitting directly
   inside a folder that holds known worktrees was one too. That claims only what
   the path says — the name, that it was a worktree, and that it's gone.

Reading the plumbing rather than shelling out to `git worktree list` matters
because the board rescans on every watcher tick; a process per repository per
tick would not do. The cost is a handful of small reads per *distinct* folder,
cached for the scan and deliberately not longer — a branch can be switched
underneath us and this is the only thing that notices.

**Commits are the only branch claim a session makes.** The same git directory's
`logs/HEAD` reflog is read in the same pass: its `checkout: moving from A to B`
entries date every branch switch, and its `commit…:` entries (plain, amend,
initial, merge — a pull's replayed commits land as `pull` entries and don't
count) date every commit. The switches place each commit on the branch that was
checked out when it landed — correct even in a long-lived clone that changes
branches constantly — and a session is credited with a branch
(`SessionTree.CommittedBranches`) when such a commit fell inside one of its
**activity spans** in that tree, ±2 min slack. Spans — the reader folds each
`cwd`'s timestamps into stretches of continuous work (records ≤30 min apart) —
rather than one first-to-last window, because a session that visits on Monday
and again on Sunday wasn't there for anything the week did in between. Merely
working in a folder while a branch was checked out credits nothing, which for a
busy shared clone is the signal that matters: six sessions can stand in the
folder while one branch is checked out, and the reflog says which one of them
actually changed it. Attribution is by time-overlap, so two sessions active in
the same tree at the same instant as a commit would share the credit — their
spans separate them in practice.

**Creation is the other claim** (`SessionTree.CreatedBranches`), judged by the
same span test. A commit says the work progressed; creating
`feature/api-418-…`, or cutting a worktree to hold it, says what the work *is* —
and it is the only claim available before the first commit exists, which for a
worktree opened on a fresh ticket can cover a whole sitting. Two records carry
it, and neither is in the checkout/commit stream:

- `logs/refs/heads/<branch>` — the branch's own reflog, in the repository's
  **shared** git directory (reachable from any worktree via `commondir`). Its
  first line is a creation when the old sha is all zeros *and* the message is
  `branch: Created from …`. Both conditions matter: a clone opens `main`'s reflog
  with `clone: from …` and a pruned one opens with whatever survived, so
  requiring the literal message is what stops `main` being claimed. Read for
  every branch a tree is known to have held — the one it's on now plus both ends
  of every switch — so a branch created here and since switched away from still
  counts. `File.ReadLines` is lazy, so this is one buffered read whatever the
  reflog's size.
- The tree's own `logs/HEAD` — `git worktree add` opens it with a bare line
  carrying **no tab and no message**, which is the only trace that the worktree
  was created. The parser accepts a zero old sha with an empty message and dates
  the worktree, taking whichever branch the tree held at that moment.

Everything the UI shows (the card button, the branch rows with their claimant
counts, the branch search) keys off the union of the two lists, committed first;
a branch both created and committed on appears once, as committed. Trees with
neither still reach the UI for their names and the reveal action, but draw no
rows.

**Why the store remembers.** A pruned worktree can't be interrogated: nothing on
disk holds the branch it had. So every tree seen alive is written into
`store.worktrees` (keyed by absolute path — see
[Configuration](configuration.md#worktrees)) and reused from then on, which is
why the registry is host-owned and carried across the UI's saves. The checkout
and commit history is remembered the same way (`checkouts`, `commits`): git
prunes reflog entries after ~90 days and a removed worktree takes its whole
reflog with it, so everything witnessed while a tree was readable is folded into
the store and the merged timelines only ever grow — `creations` alongside them,
for the same reason and with the same merge. Per-session facts
(`committedBranches`, `createdBranches`) are deliberately *not* stored — they're recomputed each
scan from the transcripts plus this evidence, so they can never go stale and
cost nothing to keep right. Only a live tree ever updates an entry;
describing a dead one from its own remembered record would just erase it. The
`lastSeenLiveUtc` stamp is refreshed at most hourly so the passage of time alone
can't dirty the store on every scan.

Ordering puts worktrees before clones, then busiest first. A session working from
a folder of repositories reads across most of them — eight clones, all on `main`
— and by record count that noise can outrank the one worktree the session was
actually for.

## Images in a prompt, and in the notes (`SessionImages`)

Claude Code stores a pasted screenshot as a base64 `image` block inside the user
record. The board can't put that on screen as it stands — it would mean pushing
the whole payload across the WebView bridge — and it can't survive in a card's
notes at all. So `SessionReader.LastExchanges` takes an optional `IImageStore`:

- **without one** (the folder scan, and any caller that doesn't ask) the blocks are
  counted, exactly as before: `[image]`, `[3 images]`;
- **with one** (`SendExchanges`, the only caller that passes one) each block is
  written to the cache and named in the prompt text as a Markdown image pointing at
  the file — `![image 1](file:///…/Images/<session>/<hash>.png)`.

A **path**, not a URL, is what goes in the text: it is what survives being pulled
into a card's notes, what Explorer understands, and what still means something once
the app has closed. The page can't load one, so the board converts it at the moment
of drawing (`imgSrc`) against a second virtual host, `img.local`, mapped to the
cache folder — the only place outside the install directory the WebView can reach.
(Served to a browser, the same folder is the web host's `/img/` route, which serves
its pictures and nothing else; the state's `imagesBase` says which.)
A reference pointing anywhere else is left as a link and never becomes an `<img>`.

Naming by content hash makes writing idempotent: re-reading an exchange costs one
existence check, and a path already written into somebody's notes keeps pointing at
the same bytes. The cache is pruned at startup — 60 days untouched — with anything
a card's notes or status note names exempt, because notes are not a cache.

### Pictures pasted or dropped into the notes

The same store takes pictures put into a card's summary notes directly — pasted into
either notes editor, or dropped on the open card's notes or the maximised card's
notes panel. Since the notes already draw a reference into the store, putting one in
is only a matter of writing the file, which the page can't do:

1. The page reads the image — `clipboardData` on a paste, `dataTransfer.files` on a
   drop — as base64 and sends `saveImage` with a fresh `token`, having first put a
   placeholder (`![Saving image…](#saving-<token>)`) where the picture is to go.
2. The host writes it with `SessionImages.SaveForNotes`, under
   `Images\<card id>\<hash>.<ext>` — a session's GUID or an item's `item-…` id, both
   folder-safe — on a thread-pool thread, and answers `imageSaved`.
3. The page swaps the placeholder for `![image](<uri>)`, or takes it out and says
   why in the status line. The swap looks up the live editor rather than remembering
   the one it started in, because a render can rebuild either while it waits. A
   placeholder the person deleted meanwhile is left deleted.

The placeholder, not an offset, marks the spot so it travels with the text if typing
carries on. The pointer turns to `progress` if a save outlasts 200 ms, and a save
with no answer after 30 s gives up rather than leaving the placeholder up for good.

A clipboard carrying both a picture and plain text — a spreadsheet puts a bitmap of
the copied cells beside their text — raises an `askModal` with a second button: **Paste
text** (Enter, what a plain paste would do) or **Paste image**. The dialog takes the
focus, and an open card's editor closes itself on blur, so the paste reopens it
(`reopenNotesEditor`) and restores the selection before inserting.

Only the types the board draws (PNG, JPEG, GIF, WebP, BMP) go through `saveImage`,
on both sides; anything else would be written as `.bin` and could only ever be a
link. A picture put in this way is the **only** copy — there is no transcript to
write it out again from — and it is kept safe by the same rule that protects a pulled
exchange: the prune never touches an image a card's notes name.

### Other files dropped on the notes

Any other file dropped on the notes takes the same trip, one placeholder and one
insert with the pictures it came with, but through `saveFile` and
`SessionImages.SaveFileForNotes`, and it goes in as a link rather than a picture:
`[name](file:///…/Images/<card>/<hash>/<name>)`.

- **Its own name, in a hash folder.** Explorer is where the link leads, so the file
  keeps the name you know it by; the folder above it is the content hash a picture
  would have been named by. That keeps writing idempotent and collision-free, and it
  gives the prune something to find: a file's own name reaches the note
  percent-encoded, but the 16 hex characters of its folder don't change. `Prune`
  therefore walks each card folder recursively and, for a file in a subfolder, looks
  for the subfolder's name. Without the recursion a card folder holding only
  documents would look empty and be deleted whole. The name is the page's, so
  `SafeFileName` keeps its last segment only, replaces what Windows won't take,
  defuses device names (`CON`, `NUL`, …) and caps it at 100 characters.
- **A link, revealed and never opened.** `mdInline` renders an explicit
  `[text](file://…)` link as a path anchor (`pathHtml`), parked whole so the emphasis
  passes can't touch a file name. Ctrl+click sends `revealPath`, and
  `Shell.RevealArgument` answers a `file:` URI with `/select`, so a dropped `.exe`
  is highlighted in its folder, not run. On the board's plain-text face, `linkify`
  already finds the URI between the parentheses.
- **Folders.** A dropped folder is in `dataTransfer.files` too, as an entry nothing
  can read. `droppedFiles` uses `items[i].webkitGetAsEntry()` to tell them apart
  (`items` lines up with `files`) and leaves folders out, with a status line.

**Stray drops.** A drop the page doesn't take is left to WebView2, which opens the
dropped file — or a dragged link — in a bare browser window of its own
(`NewWindowRequested` isn't handled, so nothing stops it), a window that outlives
the app if nobody closes it. Before
this, only the board's columns took drops — every drop, quietly ignoring anything
that wasn't a card — so a file let go anywhere else got that window. Now the columns
ignore drags from outside, the notes fields take files, and a document-level
`refuseExternalDrop` (bubble phase, so it only sees what no field claimed) turns
everything else away with `dropEffect='none'` on `dragenter` and `dragover`. Text
dragged into a text field is left to the browser.

## Writing (`SessionWriter`)

Renames append one JSON line:

```json
{"type":"custom-title","customTitle":"New name","sessionId":"<guid>"}
```

- Append-only by design: JSONL tolerates appends, VS Code holding the file open
  tolerates appends (`FileShare.ReadWrite`), and earlier records can't be
  corrupted.
- The record lands at the end of the file — inside the 64KB tail VS Code's
  session picker scans, so the rename shows up there too.
- UTF-8 without BOM, LF line endings, and a guard that only adds a leading
  newline if the file was caught mid-write without its terminator.
- Best-effort: a failed write means "rename didn't take", never a crash.

The title is sanitised host-side before writing: CR/LF stripped (they'd break
one-record-per-line), trimmed, capped at 200 chars.

## Persistence (`Store`)

See [Configuration → Durability](configuration.md#durability-backups-and-recovery)
for the user-facing description. Implementation notes:

- Saves serialise camelCase, indented; loads are case-insensitive so hand-edits
  are forgiving.
- `File.Replace` gives atomic promotion on NTFS and rolls the previous copy to
  `.bak` in the same call.
- `EnsureInvariants` runs on both load and save: `root`/collections non-null,
  Backlog (`b0`) recreated if missing.
- Load order on corruption: quarantine the bad file → `.bak` → newest parseable
  snapshot → fresh default store.
- `Save` never throws but returns whether it worked (one retry after 250 ms for
  transient locks). The host posts a `notice` on failure and on recovery. A
  failure during the exit save writes `organiser.unsaved-<stamp>.json`, which
  `Load` adopts next start if it is newer than the live file.
- **Hand edits.** A second `FileSystemWatcher` on `organiser.json` adopts external
  writes (a 400 ms debounce, then `TryReadStore`; the process's own writes are
  recognised by `Store.LastWritten`'s length + stamp) and pushes a new `state`.
  Unparseable edits are reported via `notice` and left alone.
- **Close handshake.** The UI debounces `save` by 350 ms, so the host's first
  `OnClosing` is cancelled while it runs `flushSave()` in the page and waits (at
  most ~1 s) for that save to be processed; only then does it save the window
  placement and close. Text fields also call `flushSave()` on blur.

## The file watcher and refresh pipeline

`FileSystemWatcher` on the root (filters = the configured patterns,
`IncludeSubdirectories` = the recursive setting, 64 KB buffer) fires for
create/change/delete/rename/size → **500 ms debounce** on the dispatcher →
rescan → push `sessions`. A buffer overflow (`Error`) is treated as "something
changed" and forces the same rescan, so dropped events can't leave the board stale.

The UI then decides: if the user is mid-interaction (`dragging`, a field
focused, a card open, expand-all on, or auto-refresh off), the new list is
**queued** (`pending`) and surfaced as a badge on the Refresh button (`+N` new
sessions or `•`) — and, by `showPendingBadge`, on the ☰ button too, because
Refresh lives inside that menu and a shut menu would hide it; it's applied
automatically the moment the interaction ends.
Otherwise it applies immediately. Renders requested while a text field has focus
are similarly deferred and replayed on blur, so the caret and the bucket's
scroll position survive.

Scroll positions are cached per bucket (`bucketScroll`) from real scroll events
and re-applied after render — twice, because an open card's textareas auto-grow
a frame later and would otherwise clamp the restore.

## Running sessions

The spinner and tick in front of a card's "Claude last timestamp", and the
toolbar's **Live** filter, come from Claude Code itself rather than the
transcript. The transcript can't answer "is Claude working in this session right
now": its activity stamps only move on genuine turns, so they stand still through
a long tool call or a sub-agent, and they say nothing about whether the session is
still open. Claude Code keeps one small file per running process in
`~/.claude/sessions/<pid>.json` (under `CLAUDE_CONFIG_DIR` when that is set) with
the session it holds, its `status` — `busy`, `idle` or `waiting` — when that was set,
and, while `waiting`, what for (`waitingFor`: `permission prompt` is the one seen so far).

`LiveSessions.Read` takes each file whose process is still running and is the same
process — Windows reuses ids, so the process's start time has to match the file's
`procStart` (a FILETIME, written as a string) — and folds them into one entry per
session (when two processes hold one, `LiveSessions.Rank` picks: needs you, then busy, then
idle, the newer between two the same). A process that crashed leaves its
file behind; that check is what drops it. The folder is undocumented, so a file
that doesn't parse is skipped (or its last good reading kept, since a read can land
mid-write), and an unknown `status` passes through for the board to place.

`BoardHost` watches the folder (200 ms debounce) and also reads it every 10 s, the
only way to notice a crashed process. Each read runs off the owning thread, and
`live` is posted only when the answer differs from the last one sent — and always
straight after a `state`, since a new page knows nothing yet. `CSO_LIVE_SESSIONS_DIR`
points it at another folder; the test driver gives every scratch board an empty
one, so it never shows the sessions running on the machine.

On the board, `onLive` paints the icons in place (`paintLiveIcons`; an icon whose
state hasn't changed keeps its element, so its spinner isn't restarted, and every
spinner is started at the wall clock's phase so one rebuilt by a render carries on
smoothly). Under the Live filter a session starting or finishing moves a card into
or out of view, so the board is redrawn — but not while it's paused (a drag, an open
card, a menu): `liveRedrawOwed` holds the redraw for `flushPending`, as a held scan is.
Any other change redraws just the day-filter bar (`renderDayFilter`), because the Live
buttons' own counts move with every session. `dayFilterCounts` counts them in its one
pass over the board, as `.live`: every filter applies to them except Live's own.
`liveFilterKey` says which button a card answers to: `busy`, `idle` or `waiting` from its
status (`liveStateOfEntry`, which puts a status the board doesn't know with `waiting`, so
an open session can't fall between the buttons), `closed` for a session missing from
`liveSessions`, and none for an item or a gone card. `liveFilterMoved` compares those
buttons, not raw statuses. A closed session draws no icon, so `actRowParts`
ends the timestamp row's tooltip with *Not open in Claude Code* instead, and
`paintLiveIcons` keeps that line in step with each push.

## The web UI in brief

One file, no framework. State lives in module-level variables (`sessions`,
`store`, plus runtime-only view state like filters); every mutation calls
`save()` (350 ms debounce → `save` message) and re-renders. Points worth knowing
before editing:

- **Rendering is full rebuilds** (`render()` → innerHTML), with targeted
  exceptions for hot paths: `tickAges()` (every 10 s) patches only the relative
  timestamp labels and filter counts in place, so it can never disturb a drag,
  edit or scroll. A scan that only moved activity stamps (`applySessions`, in any
  sort but Claude) is patched the same way, plus the newest/oldest stamp tints
  (`paintActRows`) — unless a changed session now passes the filters where it
  failed or fails where it passed (`filtersMoved`, asked of `passesBoardFilters`,
  old copy against new). The day filter's windows go by that stamp, so a session
  picked up again today has to leave "Tuesday", and that takes a full render.
- **Stacks**: buckets carry a numeric `stack` (horizontal slot); buckets sharing
  a slot render vertically. Legacy stores migrate on load (each bucket gets its
  own column). Bucket drag-and-drop distinguishes column edges (become own
  column) from bucket halves (stack above/below), including drops on empty board
  space. This is historically the most regression-prone area of the UI.
- **Drag auto-scroll**: one rAF loop, running for the life of any drag, scrolls
  two axes — the hovered column vertically, and the board horizontally — while
  the pointer sits in an edge band, ramping with proximity and saturating once
  it passes the edge. `dragover` only fires on pointer movement, so the loop
  holds its last velocity: a card parked against an edge keeps the content
  coming. The horizontal half is driven from a **document-level** `dragover`
  (capture phase), not the board's own — past the board's edge the pointer is
  over the side panel or nothing at all, and no board or column handler would
  fire at exactly the moment the sideways scroll is wanted.
- **Filters** are mostly runtime-only by design (a fresh open starts unfiltered);
  only the Recent-open filter (and its two user-chosen sizes, `recentOpenSizes`)
  and the session/item Type filter persist. The
  clear/reapply button snapshots the last active combination in memory. Each
  filter is one small predicate (`inRecentOpen`, `inSelectedDay`, `inTypeFilter`,
  `passesTagFilter`, `match`), and the four places that decide what is showing —
  `renderNow`, `filterCount` (the day-filter counts), `renderHidden` and
  `reportItems` — apply the same set, which is what keeps the board, the counts,
  the Hidden panel and the report agreeing with each other. `renderHidden` runs
  its share (`filterHiddenList`) before the early return for a closed panel, so
  the eye button's `matched (total)` count stays right whether the panel is open
  or not. The bucket count-badge peek deliberately suspends the lot.
- **Theme** is a `data-theme` attribute on `<html>`, seeded from the OS before
  first paint (no flash), then driven by the saved preference; "system" tracks
  the OS media query live.
- **Zoom** lives host-side on the WebView2 control; the UI and host echo changes
  to each other (with a self-echo filter host-side, `_selfSetZoom`). In a browser
  the browser's own zoom is the zoom, and the board's zoom buttons are hidden
  (`.web-host .zoomctl`).
- **Non-Claude items** are synthesised as session-shaped objects
  (`nonClaudeItems()`) so all render/sort/filter code treats them uniformly;
  `allItems()` = disk sessions + items.

## Window placement

Saved/restored via Win32 `GetWindowPlacement`/`SetWindowPlacement` rather than
WPF properties, because the OS handles the hard cases: the stored rect is always
the *restored* bounds (so closing maximised reopens maximised but un-maximises
correctly), off-screen rects are clamped back onto a visible monitor (undocking
a laptop can't strand the window), and the rect is physical pixels (no DPI
mismatch under PerMonitorV2).

## Design principles worth preserving

1. **Never write to Claude's files** — except the append-only rename, which
   mirrors the extension's own mechanism exactly.
2. **Degrade, don't throw.** Every file operation, shell-out and clipboard call
   is wrapped; a failure means a missing nicety, never a crash.
3. **Format changes are configuration, not code.** Discovery patterns and
   recursion live in `organiser.json`; the empty-board diagnostic tells the user
   when to touch them.
4. **Old stores keep working.** Every new persisted field is nullable/optional
   with a load-time migration (stacks, widths, MRU, order…).
5. **The user's hands win.** No refresh, render or scroll change while dragging
   or editing; queue it and apply after. (Drag auto-scroll is the exception that
   proves it: the hands are the ones asking.)
