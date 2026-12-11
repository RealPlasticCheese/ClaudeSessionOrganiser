---
name: run-session-organiser
description: Build, run, and drive Claude Session Organiser (the SessionOrganiser WPF + WebView2 board, or the same board served to Chrome with --serve). Use when asked to start or launch the app, take a screenshot of the board, retake the docs screenshots, click through its UI, check a UI change in the real app (cards, notes, paste or drop, dialogs), check the board in a browser, run its tests, or evaluate the board's JavaScript without the app.
---

Claude Session Organiser is a WPF window whose whole UI is one WebView2 page
(`https://app.local/index.html`). Drive it over the Chrome DevTools Protocol with
`.claude/skills/run-session-organiser/driver.mjs`: `launch` starts the built app on a
throwaway board with remote debugging on, and every other command attaches, does one
thing and detaches, so the app stays up between commands. Windows only.

All paths below are relative to the folder that holds `SessionOrganiser.csproj`.

## Prerequisites

Windows with the WebView2 Runtime (it ships with Windows 11; `launch` prints its
version), a .NET SDK that builds `net10.0-windows`, and Node 22+ (the driver uses the
global `fetch` and `WebSocket`); Chrome or Edge for `--web`. Verified with:

```bash
dotnet --version   # 10.0.400
node --version     # v24.15.0
```

## Build

```bash
dotnet build SessionOrganiser.csproj
```

That writes `bin/Debug/net10.0-windows/SessionOrganiser.exe` with `wwwroot/` beside
it, which is what the driver launches. Rebuild after editing `wwwroot/index.html` or `wwwroot/js/*.js`:
the page is served from the copy in `bin/`.

## Run (agent path)

Start with the smoke. It launches a seeded scratch board, opens a card, pastes a
picture into its notes and checks it renders, closes the card with Escape, lets go
of a stray file on the toolbar, then quits: nine PASS/FAIL lines and two screenshots.

```bash
node .claude/skills/run-session-organiser/driver.mjs smoke
```

The same golden path on the board served to Chrome (`--serve`), plus what only a
browser has — the WebSocket bridge, the tab's title, a second tab taking the board
over and the first taking it back: fourteen lines.

```bash
node .claude/skills/run-session-organiser/driver.mjs smoke --web
```

Then drive it yourself, one command per step. The app keeps running until `quit`:

```bash
node .claude/skills/run-session-organiser/driver.mjs launch
node .claude/skills/run-session-organiser/driver.mjs eval "sessions.map(s => s.title)"
node .claude/skills/run-session-organiser/driver.mjs click ".card[data-card-id='item-1-1'] [data-maximise]"
node .claude/skills/run-session-organiser/driver.mjs wait "maxId === 'item-1-1'"
node .claude/skills/run-session-organiser/driver.mjs ss
node .claude/skills/run-session-organiser/driver.mjs key Escape
node .claude/skills/run-session-organiser/driver.mjs quit
```

Pictures in a card's notes: a paste that carries text as well (the spreadsheet case,
which asks), answered with Enter, then a file dropped on the rendered notes:

```bash
node .claude/skills/run-session-organiser/driver.mjs launch
node .claude/skills/run-session-organiser/driver.mjs click ".card[data-card-id='item-1-1'] [data-maximise]"
node .claude/skills/run-session-organiser/driver.mjs click "#mx-notes-toggle"
node .claude/skills/run-session-organiser/driver.mjs key Ctrl+End
node .claude/skills/run-session-organiser/driver.mjs key Enter
node .claude/skills/run-session-organiser/driver.mjs key Enter
node .claude/skills/run-session-organiser/driver.mjs paste-image "#mx-notes" sample "Qty 3"
node .claude/skills/run-session-organiser/driver.mjs eval "document.getElementById('askTitle').textContent"
node .claude/skills/run-session-organiser/driver.mjs key Enter
node .claude/skills/run-session-organiser/driver.mjs click "#mx-notes-toggle"
node .claude/skills/run-session-organiser/driver.mjs drop ".cardmax-notes" sample
node .claude/skills/run-session-organiser/driver.mjs eval "store.cards['item-1-1'].notes"
node .claude/skills/run-session-organiser/driver.mjs targets
node .claude/skills/run-session-organiser/driver.mjs quit
```

Everything lands in `%TEMP%\session-organiser-run\`: `store\` (the `CSO_STORE_DIR`
the app runs on: `organiser.json`, `Images\`, the `WebView2\` profile), `sessions\`
(the folder the board watches), `live\` (the `CSO_LIVE_SESSIONS_DIR` it reads
running Claude Code sessions from: empty, so the scratch board never shows the ones
running on this machine), `shots\` (screenshots), `sample.png`, and
`state.json` (pid, port and store of the running app). Every `launch` wipes and
re-seeds `store\` and `sessions\`, and empties `live\`.

To put a spinner or a tick on a card, write a process file into `live\` the way
Claude Code does. `pid` must be a running process (the app's own, from
`state.json`, will do), and the board picks it up within a moment:

```bash
W="$LOCALAPPDATA/Temp/session-organiser-run"
PID=$(node -e "console.log(require(process.argv[1]).pid)" "$W/state.json")
echo "{\"pid\":$PID,\"sessionId\":\"aaaaaaaa-0000-4000-8000-000000000001\",\"status\":\"busy\"}" > "$W/live/a.json"
node .claude/skills/run-session-organiser/driver.mjs wait "liveStateOf('aaaaaaaa-0000-4000-8000-000000000001')==='busy'"
```

`"status":"idle"` gives the tick; deleting the file takes the icon away.

The seed: session `aaaaaaaa-0000-4000-8000-000000000001` ("Driver test session", a
real two-turn transcript) in **Backlog**, and non-Claude item `item-1-1` ("Driver
test item", Markdown notes, tag `driver`) in **Doing**.

`launch --demo` seeds a fuller board instead, the one the docs screenshots are
taken on: 14 made-up sessions and 3 items for an imaginary photo-sharing app, in
six buckets across five columns (**In progress** and **Waiting on others** stacked),
with tags, notes, `<1/>`–`<6/>` resume badges, a fork pair and branch history. It
is defined in `demo-board.mjs`, times relative to the launch. `launch --empty` is
a first run: the five default buckets and an empty sessions folder. Both are dark
theme.

`launch --demo --rich` is the same 17 cards with the conversations and notes filled
in, from `demo-rich.mjs`, for trying the report and the maximised card on more than
a paragraph. Sessions run from 1 to 11 exchanges, and `nightly` has 30, which is
over the report's 250,000-character budget, so Max shows "24 of 30". It also has
replies spread over several turns, a sub-agent, screenshots pasted into prompts,
harness text riding on a prompt that the app strips out, and a prompt with no
reply yet. The notes have checklists, tables, code, links, pictures and a pulled
exchange, and one card's notes are long enough to be cut off on its face. The
report starts on **Show Max**; click **Expand all** to open every section. The docs
screenshots never use it, and plain `--demo` is unchanged by it.

| command | what it does |
|---|---|
| `launch [--store DIR] [--port N]` | Start the built exe on a fresh seeded board, or on a *copy* of a store (it refuses the live `%APPDATA%\ClaudeSessionOrganiser`). CDP on 9347. Prints pid, port, store and WebView2 version. |
| `launch --demo [--rich]` / `launch --empty` | The same, on the demo board (with `--rich`, its deep version) or a first run (above). |
| `launch --web [--http-port N] [--headed]` | Any of the above served to a browser instead: the exe with `--serve` on HTTP port 47392 (not the app's default 47380, so it runs beside a real one), and a Chrome of the driver's own — its own profile under the scratch folder, CDP on 9347, headless unless `--headed` — opening the token link. Every other command then works on that tab. `CSO_CHROME` names the browser if it isn't in the usual place (Edge will do). |
| `smoke --web [--headed]` | The golden path on the served board, plus the web bridge, the tab title and the second-tab takeover. |
| `smoke` | The golden path above, PASS/FAIL per step, then quit. |
| `docs-shots [--out DIR]` | Retake every screenshot in `docs/images` (see below), then quit. |
| `eval "<js>"` | Evaluate in the board page and print the result as JSON. |
| `wait "<js>" [ms]` | Poll until truthy (default 15 s); exits 1 on timeout. |
| `ss [file.png] [--size WxH] [--el "<sel>"] [--pad N] [--scale N]` | Screenshot the board and print the path (default `shots\<timestamp>.png`). `--size` lays the page out at W×H, one image pixel per CSS pixel, for this capture only. `--el` crops to one element plus `--pad` px (default 8); `--scale 2` renders that crop at twice the pixels. |
| `click "<selector>" [--ctrl] [--middle]` | Real mouse press and release at the element's centre, scrolled into view. `--ctrl` holds Ctrl; `--middle` presses the mouse wheel instead of the left button. |
| `type "<text>"` | Insert text at the focus. |
| `key <Key>` | Enter, Escape, Tab, Backspace, Delete, Home, End, the arrows, F2, F3, F4, letters, digits; `Ctrl+` / `Shift+` / `Alt+` prefixes. |
| `drop "<selector>" <file>...` | Drag files in from outside onto the element; reports any window the drop opened. |
| `paste-image "<selector>" <img> [text]` | Dispatch a paste carrying the image, and the text if given, at the element. |
| `targets` | Every page the WebView2 has open: the board, and anything else. |
| `quit` | Close the window (the app flushes its save on the way out), then kill any `msedgewebview2.exe` still running for this store. After `launch --web`: close Chrome, then the server's window (its Stop: the last save, then the port is let go), then sweep any Chrome left on the driver's profile. |
| `harness "<js>"` | Evaluate in the board script under Node, no app (below). |

`sample` in place of a file name is a generated 160×90 PNG in the scratch folder.

The page keeps its state in globals, and `eval` can use them: `store` (the UI's copy
of `organiser.json`), `sessions`, `maxId`, `openId`, `MSG`, and functions such as
`openCardMax(id)`, `closeCardMax()`, `setNotesMode(edit)` and `render()`. `send` can
be reassigned to delay or record what goes to the host.

## The docs screenshots

```bash
dotnet build SessionOrganiser.csproj
node .claude/skills/run-session-organiser/driver.mjs docs-shots
```

This launches `--empty`, takes `install-first-launch.png`, quits, then launches
`--demo` and takes the other seven, overwriting `docs/images/*.png` (about a
minute). Pass `--out DIR` to write them elsewhere and look before replacing.
`docs/images/README.md` lists each shot and where it's used. `vscode-resume.png`
is the one that has to be taken by hand, since it needs VS Code on screen.

The scenes are `shootFirstLaunch` and `shootDemo` in `driver.mjs`. They hold one
CDP session per board, so the fixed window size (`setViewport`, 1440×900 for full
windows) stays in force throughout. Each shot writes a generic path over the
folders label (`DEMO_ROOT_LABEL`): the scratch path has the Windows user name in
it. The card close-up's numbered markers come from `stageCallouts`, in the order
of `ANATOMY`. The numbered list under that picture in `docs/user-guide.md` has to
match it.

## Direct invocation (no app)

Most of the UI's logic is the board script in `wwwroot/js/*.js`, and
`Tests/js/harness.js` loads it into a Node `vm` with a fake DOM. `harness` evaluates
one expression there:

```bash
node .claude/skills/run-session-organiser/driver.mjs harness "mdToHtml('# Hi\n\n- a')"
```

## Run (human path)

`bin\Debug\net10.0-windows\SessionOrganiser.exe` opens your real board. `launch` runs
the same exe with `CSO_STORE_DIR` pointing at the scratch store and
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9347`.

## Test

```bash
dotnet test --project Tests/SessionOrganiser.Tests.csproj
node --test Tests/js/board.test.js Tests/js/webbridge.test.js
```

`dotnet test` passes 507 and skips 11: those read live data, and run with
`CSO_LIVE_TRANSCRIPTS` / `CSO_LIVE_STORE` set (see `Tests/README.md`). It runs the
JavaScript suites through Node as well; the second line runs just those (240 tests).

## Gotchas

- **Never run it on the real board.** Without `CSO_STORE_DIR` the app reads and
  writes `%APPDATA%\ClaudeSessionOrganiser\organiser.json`. The single-instance lock
  is keyed on the store folder (`App.xaml.cs`), so a scratch board runs beside
  your own copy of the app rather than being redirected to it.
- **The seed sets `root`.** A store without one falls back to
  `%USERPROFILE%\.claude\projects\C--build` (`Store.DefaultRoot`): your real
  transcripts, read-only, but on the board and in every screenshot.
- **A stray drop opens its own window, and the board never shows it.** A file or
  link dropped where the page doesn't take it opens in a bare WebView2 window
  (`NewWindowRequested` isn't handled). The board's `location` doesn't change, and
  the window outlives the app. The page now refuses such drops
  (`refuseExternalDrop`); if a change breaks that, `drop` prints `NEW WINDOW`,
  `targets` lists it, and `quit` kills it.
- **`%TEMP%` can be an 8.3 path** (`C:\Users\ALICE~1.EXA\...`). The app writes
  whatever `CSO_STORE_DIR` spelling it was given, so comparing that with a long path
  as strings fails. The driver passes the long form; compare with
  `fs.realpathSync.native`.
- **A card's title and its `</>` really resume the session in VS Code.** The
  host opens a `vscode://` link, and VS Code comes up. Open a card by clicking
  its body instead, e.g. `.card[data-card-id='…'] .card-edited`. A Ctrl+click or
  middle-click on either (`click … --ctrl` / `--middle`) only moves the card to
  `<1/>` and opens nothing. The same two on `.card-edited [data-touch]` make the
  card's last-edited stamp now instead of opening it.
- **The size `ss --size` sets lasts only while its CDP session is attached.**
  Every command detaches when it's done, so the page springs back to the
  window's size. A multi-step scene that needs one size has to run in one
  session, the way `docs-shots` does.
- **Use `click`, not `element.click()` in `eval`.** Some controls act on
  `mousedown`, like the maximised card's Preview/Edit switch (`#mx-notes-toggle`),
  and a synthetic click never sends one.
- **Give `click` and `drop` one selector.** `querySelector("a, b")` returns the
  first match in document order, so an ancestor such as `#cardMaxOverlay` wins and
  the pointer lands wherever its centre is.
- **Switching the notes to Edit puts the caret at the start.** Send `key Ctrl+End`
  before `type` or `paste-image`, or they go in ahead of the first line (in front of
  a `#` heading, the heading stops being one).
- **`paste-image` never touches the clipboard** (it's the user's). It dispatches a
  `ClipboardEvent` with a `DataTransfer`, which tests the page's paste handling but
  not Windows' clipboard reaching Chromium. `drop` goes through
  `Input.dispatchDragEvent`, so Chromium treats it as a real external drag: `types`
  includes `Files`, and an unhandled drop opens that window.

## Troubleshooting

- **A window titled `<file> (W×H)` is still open after the app closed**: a stray
  drop's WebView2 window (see Gotchas). `quit` kills it; by hand, stop the
  `msedgewebview2.exe` processes whose command line contains the scratch `store`
  path.
- **`error: already running (pid N) - run quit first`**: `state.json` points at a
  live app from an earlier `launch`. Run `quit`.
