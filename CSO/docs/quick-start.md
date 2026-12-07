# Quick Start — up and running in 5 minutes

The TL;DR for people who don't read manuals. Everything here is covered in more
depth in the [User Guide](user-guide.md).

## What is this?

A Windows desktop kanban board for your **Claude Code sessions**. It reads the
session transcripts (`*.jsonl`) straight out of your `.claude` projects folder,
shows each one as a card, and lets you sort them into columns, tag them, annotate
them, and jump back into any session in VS Code with one click.

Your organisation lives in a separate sidecar file — **the app never modifies
Claude's session files** (with one deliberate exception: renaming a session, which
uses the same mechanism the VS Code extension itself uses).

## 1. Prerequisites (2 minutes)

| Requirement | Notes |
|---|---|
| Windows 10/11 | WPF app — Windows only. |
| [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0) | `dotnet --version` should print 10.x. Only needed to build; a published exe needs nothing. |
| WebView2 Runtime | Ships with modern Windows. If missing, install the [Evergreen runtime](https://developer.microsoft.com/microsoft-edge/webview2/). |
| VS Code + [Claude Code extension](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code) | Optional, but required for the "resume session in VS Code" features. |

## 2. Build and run (1 minute)

```powershell
git clone <this-repo>
cd <the folder holding SessionOrganiser.csproj>
dotnet run
```

Or open `SessionOrganiser.csproj` in Visual Studio 2026 and press **F5**.

Want a standalone exe instead? See [Installation & Building](installation.md#publish-a-single-file-exe).

## 3. Point it at your sessions (1 minute)

On first launch the folder bar points at a default path. Point it at **your**
project's session folder:

```
%UserProfile%\.claude\projects\<your-project-slug>
```

Claude Code keeps one folder per project you've used it in; the folder name is the
project's full path with separators turned into dashes (e.g. working folder
`C:\build\MyApp` becomes `C--build-MyApp`). Click the folder label, then **Add folder…**
and pick the folder — or **Add all projects** to watch every project at once. Your
choice is remembered.

![The folder bar: the sessions folder on the left, Reapply filters beside it, and Report, Branches, zoom, the board pager and the menu on the right](images/quickstart-folder-bar.png)

*The folder bar. Click the path on the left to open the folders list.*

Every `.jsonl` in that folder appears as a card in **Backlog**, newest activity
first, titled with the session's own title (the same one VS Code shows).

## 4. Organise (1 minute)

- **Drag cards** between columns (Backlog / To do / In progress / Follow up / Done
  by default — add or rename your own).
- **Click a card** to open it: add a one-line *status note*, longer *summary
  notes*, and *tags*.
- **Click a card's title** (or its `</>` button) to **resume that session in
  VS Code**. The `+ New session` button in Backlog starts a fresh one.
- **Hide** cards you're done with using the card's crossed-out-eye button; the
  toolbar's matching eye button (👁 with a count) shows and restores them.
- **Search** (Ctrl+S), filter by **tag**, by **day/recency**, by **recently
  resumed**, or by **type** (All / I = items only / S = Claude sessions only) —
  filters combine.
- **Find in files** (Ctrl+Shift+F) greps *inside* the transcripts and opens
  matches in VS Code at the exact line.

![The board: five columns of cards under the toolbar and the tag bar, with one card open in the Follow up column](images/quickstart-board.png)

*The whole board, with the tag chips above it. The open card in **Follow up** shows
its status note, tags and action buttons.*

## The 60-second cheat sheet

| Action | How |
|---|---|
| Resume session in VS Code | Click the card title, or the `</>` button |
| Skip a card (make it `<1/>` without opening it) | `Ctrl`+click or middle-click (press the mouse wheel) the card title, or the `</>` button |
| Bring an old card back under `15m` | `Ctrl`+click or middle-click its **Card last edited** stamp (`never` on a card not edited yet), or select the card and press `T` — it becomes now |
| Start new Claude session | `+ New session` (top of Backlog) |
| Turn an item into a session | `Convert` on the item card — it becomes the session once you send its first prompt |
| Open/close a card | Click the card body |
| Rename a session | `F2` (open card) or the pencil button |
| Search titles/notes/tags | `Ctrl+S`, type |
| Search inside transcripts | `Ctrl+Shift+F` |
| Timestamp a note | `F3` inserts `[dd/MM/yy HH:mm]` at caret, `Ctrl+F3` stamps the start of the field |
| Add a checklist box | `F4` on an empty line of the summary notes inserts `- [ ] ` |
| Indent in the maximised card | `Tab` types a tab, or indents every selected line; `Shift+Tab` removes one level. `Escape` leaves the field |
| Bold, italic, underline, strikethrough, code | Select text in the summary notes, then `Ctrl+B`, `Ctrl+I`, `Ctrl+U`, `Ctrl+Shift+X`, `Ctrl+E` — or the B I U S `<>` buttons on the maximised card |
| Open a URL in a note | `Ctrl`+click it — hold `Ctrl` and every link on the board underlines |
| Open a file path in a note | `Ctrl`+click it — local, UNC and `file:` paths are shown in Explorer (never run) |
| Find a session id written in a note | `Ctrl`+click it — the id goes into the search box and the board narrows to it |
| Copy a session's id | ⋯ menu → **Copy ID (4f2a91c7)** (the short form, shown on the item), or **Copy ID and Title** for `4f2a91c7 - <session name>` |
| Zoom | `Ctrl` + `+`/`−`/scroll, or the toolbar buttons; ⛶ = zoom-to-fit |
| Move a whole column | Drag its ⠿ grip; drop on another column's edge (side-by-side) or middle (stacked) |
| Drag to an off-screen column | Hold the card (or column) against the left/right edge of the board — it scrolls sideways while you hold |
| Resize a column | Drag the handle in the gap to its right; `Ctrl`+drag = all columns; double-click = reset |
| Show hidden cards | Eye button (👁 with a count) in the toolbar — `12 (124)` = 12 of 124 hidden cards match the current filters |
| Clear every filter | **Clear filters** button, beside the folders label (click again to reapply them) |
| Read this manual in-app | **User manual** in the ☰ menu (top right of the toolbar) |

## Where your data lives

| What | Where |
|---|---|
| Session transcripts (read-only) | The folder you pointed the app at |
| Your board, tags, notes | `%AppData%\ClaudeSessionOrganiser\organiser.json` |
| Automatic backups | `%AppData%\ClaudeSessionOrganiser\Backups\` (20 rolling snapshots + a `.bak` of the last write) |

Delete `organiser.json` and you lose your organisation (not your sessions);
delete a session in VS Code and its card just disappears — nothing corrupts.

## Next steps

- [User Guide](user-guide.md) — every feature, in detail
- [VS Code Integration](vscode-integration.md) — how the resume/open features work and what they need
- [Configuration](configuration.md) — the `organiser.json` reference, backups, session-file patterns
- [Troubleshooting & FAQ](troubleshooting.md) — empty board? resume not working?
