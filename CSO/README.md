# Claude Session Organiser

A small Windows desktop app for organising your Claude Code sessions into a
kanban-style board. It reads the session list straight from your `.claude`
session folder (read-only) and lets you sort sessions into buckets, tag them,
and attach a short description and longer notes — all stored separately so
nothing you do here ever touches what Claude reads.

## Documentation

**New here? Start with the [Quick Start](docs/quick-start.md) — up and running
in 5 minutes.** The manual is also built into the app: choose **User manual**
from the ☰ menu at the top-right of the toolbar (the docs ship beside the exe, so
the viewer works offline).

| Guide | What's in it |
|---|---|
| [Quick Start](docs/quick-start.md) | The TL;DR: prerequisites, build, point at your sessions, cheat sheet. |
| [Installation & Building](docs/installation.md) | Prerequisites, dependencies, building from source, publishing a standalone exe, first launch. |
| [User Guide](docs/user-guide.md) | Every feature in detail: buckets, cards, tags, filters, search, sorting, hiding, refresh, theme/zoom, keyboard shortcuts. |
| [VS Code Integration](docs/vscode-integration.md) | Resuming sessions, starting new ones, opening transcripts at a line, renames, the `<n/>` resume history — and what it all requires. |
| [Configuration](docs/configuration.md) | The `organiser.json` reference, session-file patterns, backups and recovery. |
| [Architecture](docs/architecture.md) | Technical internals: the C#↔JS bridge, session parsing, persistence, design principles. |
| [Troubleshooting & FAQ](docs/troubleshooting.md) | Empty board? Blank window? Resume not working? Answers by symptom. |

## How it works

- **WPF + WebView2.** The window hosts a single WebView2 control. The board UI
  is plain HTML/JS in `wwwroot/index.html` and `wwwroot/js/`. C# does the file work that JS can't.
- **Or in a browser.** `SessionOrganiser.exe --serve` serves the same board to a
  browser on this machine — loopback only, behind an access token — instead of
  showing the window. See [Using it in a browser](docs/user-guide.md#using-it-in-a-browser).
- **Read-only session list.** `SessionReader` enumerates `*.jsonl` files in the
  chosen folder, pulls a title (the session's auto-summary, falling back to the
  first user message, then the GUID), and uses the file's last-write time for
  the "4h / 2d" age. The app writes to them only when you ask: a rename appends a
  title record, and Maintenance's **Purge hidden sessions** sends hidden sessions
  older than the days you pick to the Recycle Bin.
- **Local sidecar.** Your buckets, tags, descriptions, notes and hidden flags
  live in `organiser.json` under
  `%AppData%\ClaudeSessionOrganiser\organiser.json`, keyed by session GUID.
  Because state is keyed by GUID and kept separate, deleting or renaming
  sessions in VS Code never corrupts your board.

## Features

- Drag sessions between buckets; add / rename / delete buckets (Backlog can't
  be deleted — it's the home for unfiled and newly-discovered sessions).
- Freetext **tags** (zero, one, or many per card), managed globally in the top
  bar — create, rename everywhere, or delete from the bar (the cards keep a
  deleted tag, so search still finds them). Right-click a tag on a card to
  **park** the card: the chip turns yellow and the card stops taking the
  coloured "least recently resumed" `<n/>` badge until you right-click it again.
  A toolbar checkbox shows only the parked cards, or hides them.
- A short **description** line and longer **summary notes** per card.
- **Formatting in the summary notes**: bold, italic, underline, strikethrough and
  code, from `Ctrl+B` / `Ctrl+I` / `Ctrl+U` / `Ctrl+Shift+X` / `Ctrl+E` or the
  maximised card's buttons. They work on text highlighted in the rendered notes as
  well as in the editor, and like a word processor's: press again to take it off.
- **Clickable URLs, file paths and session ids** in both note fields, typed bare
  or written as Markdown links: `Ctrl`+click opens a URL in your browser, shows a
  local or UNC path in Explorer (revealed, never run), and searches the board for
  a session id — whole GUID or short form — so a note naming another session is a
  way of getting to it. Holding `Ctrl` underlines every link on the board so you
  can see what you're about to hit.
- **Pictures in the summary notes** — paste a screenshot, or drop image files
  from Explorer, and they're saved beside the board and shown in the maximised
  card, the way an issue tracker handles a pasted image. A paste that is both
  text and a picture (cells copied from a spreadsheet) asks which you meant.
- **Report**: one full-window read of every card the current filters show, in
  the current sort order — name (click to resume the session in VS Code),
  status note, tags, and the tail of the conversation (your prompt + Claude's
  reply, rendered Markdown) in a folding section. Choose 1, 3, 5, 10, 15, 20 or
  **Max** exchanges per session; the transcript is walked once either way, so
  depth is near-free. Chevrons in the footer step through it: one exchange at a
  time, landing on your prompt, or one session at a time.
  Also runs for a single session, from a card's **⋯** menu or the maximised card.
- **Pull an exchange into a card's notes** — your prompt and Claude's reply, as
  raw Markdown straight from the `.jsonl` with its `##` and `**` intact, inserted
  **at the top** between two `---` rules, so the newest is the one you land on.
  The maximised card's **Pull last exchange** takes the newest one;
  every exchange heading in the report takes the one you're reading — or copies it
  to the clipboard instead, **as Markdown** or **as plaintext**.
- **Branch and worktree per card** — where the session was actually working,
  behind a button on the card: every git tree its records were stamped in, with
  the branch each holds, **newest branch first**. Each row names the clone on the
  right and says underneath the branch which tree the commits landed in — the
  worktree by name, or that this one isn't a worktree — and when the branch was
  opened, in local time. Clicking a tree narrows
  the board to every session that worked there. Branches are written down while a
  worktree exists, so a card keeps its label after `git worktree remove`.
- **Hide** any session; view and **restore** hidden ones via the "Hidden" button —
  a hidden card keeps every board card's behaviour (notes, tags, editing), plus
  Restore/Delete. **Purge** hidden sessions older than 30–180 days from the
  Maintenance panel: their files go to the Recycle Bin, and a card with notes stays.
- **Cards whose session has gone** — pruned by Claude Code, or in a folder you
  don't watch — stay if you'd written on them, and the Hidden panel shows them in
  two more views, **Gone from disk** and **Gone, hidden**. Read them in full, then **Keep as item** to
  put one back in its column as a non-Claude item, or **Remove** it.
- **Folder bar** at the top naming the sessions folders being watched — click it to
  add another project's folder, add every project at once, or remove one. The
  **Clear filters** / **Reapply filters** button sits beside it.
- **Built-in manual**: **User manual** in the ☰ menu opens this documentation in a
  viewer window, rendered from the Markdown shipped with the build.
- **Auto-refresh** via a file watcher, with a pause toggle and a manual Refresh
  button beside it in the ☰ menu. Refreshes are debounced (~500ms) and automatically held while you're
  dragging a card or editing one (so the list never reshuffles under you);
  queued updates show as a badge on Refresh (and on the ☰ button) and apply when you're done.

## Run it

Requirements: .NET 10 SDK, Windows 10/11. The WebView2 runtime ships with modern
Windows; if missing, install the Evergreen runtime from Microsoft.

From the project folder:

```
dotnet restore
dotnet run
```

Or open `SessionOrganiser.csproj` in Visual Studio 2026 and press F5.

On first launch it points at:

```
%UserProfile%\.claude\projects\C--build
```

Click the folder label to add another project's folder, add every project at once,
or remove one. Your choice is remembered.

## Publish a single-file exe

```
dotnet publish SessionOrganiser.csproj -c Release -r win-x64 --self-contained true ^
  -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true
```

The exe lands in `bin\Release\net10.0-windows\win-x64\publish\`. Copy that folder
anywhere and double-click `SessionOrganiser.exe`.

## Project layout

Two projects: `SessionOrganiser.csproj` is the WPF window, and `Core\SessionOrganiser.Core.csproj` is
everything that isn't (plain .NET 10, no desktop dependency). The tests in `Tests\` reference both.

| File | Role |
|------|------|
| `MainWindow.xaml(.cs)` | Hosts WebView2, the C#↔JS message bridge, and the `FileSystemWatcher`. |
| `Core/SessionReader.cs` | Parses `.jsonl` files for title, age, branch and working directories. Read-only. |
| `Core/GitTrees.cs` | Resolves those working directories to git clones / worktrees and their branches; remembers them so pruned worktrees keep their labels. |
| `Core/Store.cs` | Loads/saves `organiser.json`. The only thing the app writes. |
| `Core/Models.cs` | Data types shared across the bridge. |
| `wwwroot/index.html`, `wwwroot/js/*.js` | The entire board UI — markup and styles in the page, the script split by concern into files it loads in order (no external dependencies). |

## Notes

- The UI has a tiny standalone demo mode: open `wwwroot/index.html` directly in
  a browser (outside the app) and it renders sample data so you can tweak styles
  without launching the full app.
- DevTools are enabled in the WebView (right-click → Inspect) to make UI tweaks
  easy.
