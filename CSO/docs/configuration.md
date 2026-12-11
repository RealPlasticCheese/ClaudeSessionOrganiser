# Configuration — the `organiser.json` reference

Everything the app remembers lives in one JSON sidecar:

```
%AppData%\ClaudeSessionOrganiser\organiser.json
```

**Open CSO db folder** in the ☰ menu reveals it in Explorer. This is the
*only* file the app writes
(session-title renames excepted), and it is completely separate from Claude's
own data — deleting it resets the board, never your sessions.

Most of the file is state the UI maintains for you (buckets, cards, zoom…).
A few settings are **edit-by-hand only** and exist so you can adapt the app
without rebuilding it. Close the app before hand-editing, or your edit will be
overwritten by the next save.

## Schema version

`schemaVersion` records the shape of the file. The app upgrades an older file
once on load (taking a snapshot first) and writes the current version back:

| Version | Written by | Change |
|---|---|---|
| 0 (absent) | builds before versioning | The UI migrated on every load (bucket stacks, VS Code history, enum coercion). |
| 1 | current | Those migrations run once in the host (`Migrations.cs`); cards are shape-checked. |

A file with a **higher** version than the running build understands is loaded
read-only: the status line says so and nothing is saved over it, so running an
older build by mistake can't strip fields the newer one added.

## Top-level fields

| Field | Type / default | Meaning |
|---|---|---|
| `roots` | string[] | The sessions folders being watched — one per Claude Code project, in the order the Project filter lists them. Managed from the folder bar: the folders label opens the list, with **Add folder…**, **Add all projects** and a per-folder **Remove**. Schema v2. |
| `root` | string | The first of `roots`, written for older builds — and read from a v1 file, where it was the only folder. |
| `window` | object or null | Last window placement (`left/top/width/height`, physical px, plus `maximized`). Null = first run, centre the window. |
| `autoRefresh` | bool, `true` | The Auto-refresh tick in the ☰ menu. |
| `zoom` | number, `1.0` | WebView zoom factor (0.5–3.0). |
| `sortMode` | `"claude"` \| `"edited"` \| `"user"` | Card ordering within columns. |
| `sortDir` | `"asc"` \| `"desc"` | Direction for the two timestamp sort modes. |
| `theme` | `"system"` \| `"light"` \| `"dark"` | Colour theme. |
| `lastVsCodeId` | string or null | Most recently resumed session (kept equal to `vsCodeMru[0]`). |
| `vsCodeMru` | string[] | Resume history, most recent first, capped at 99. Drives the `<n/>` badges (numbered through the whole list, whatever `recentOpenSizes` holds) and the Recent filter, which also shows every card whose `vsCodeOpened` isn't set. |
| `recentOpenFilter` | int, `0` | Recent filter: 0 = off, otherwise one of `recentOpenSizes` = show only the last N resumed. Any other value is read back as 0. |
| `recentOpenSizes` | int[2], `[5, 10]` | The two sizes the Recent filter's buttons offer, smaller first. Set with **Recent filter sizes…** in the ☰ menu. Whole numbers from 1 to 99 that differ. A pair in the wrong order is sorted; anything else is read back as `[5, 10]`. |
| `typeFilter` | string, `"all"` | Type filter: `"all"` = both kinds, `"items"` = non-Claude items only, `"sessions"` = Claude sessions only. Any other value is read back as `"all"`. |
| `tagFilterMode` | string, `"or"` | The tag bar's OR / AND switch — how ticked tag chips combine: `"or"` = a card carrying any of them shows, `"and"` = only a card carrying all of them. Any other value is read back as `"or"`. The chips themselves are not persisted. |
| `zeroTagChips` | string, `"hide"` | What the tag bar does with a chip left at 0 while a filter narrows the counts: `"hide"` takes it off the bar, `"grey"` leaves it there greyed out. Which chips those are is the same either way. Set with **Tags at 0** in the ☰ menu. Any other value is read back as `"hide"`. |
| `statusNoteLines` | int or null, `null` | How many lines of the status note the maximised card shows before it scrolls, set by dragging the divider under it. The same on every card. Null = the note's natural height, up to about a third of the window (double-clicking the divider puts it back to null). Anything that isn't a whole number from 1 to 500 is read back as null. |
| `maxCardWordWrap` | bool, `true` | The maximised card's **Word wrap** tick box. `false` = no line in the status note or the summary notes wraps; each field scrolls sideways instead. The same on every card. Anything but `false` is read back as `true`. |
| `buckets` | Bucket[] | The columns. See below. |
| `tags` | string[] | The tag bar's tags, in bar order (a tag with no cards still survives here). Deleting a tag from the bar removes it from here only — the cards carrying it keep it. |
| `cards` | map GUID → Card | Per-session state. See below. |
| `worktrees` | map path → Worktree | **Host-owned.** What the board has learned about the git trees its sessions worked in. See below. |
| `sessionFilePatterns` | string[], `["*.jsonl"]` | **Hand-edit.** Discovery patterns — see below. |
| `sessionSearchRecursive` | bool, `false` | **Hand-edit.** Recurse into subfolders — see below. |

### Bucket objects

```json
{ "id": "b2", "name": "In progress", "width": 300, "stack": 1, "collapsed": false }
```

| Field | Meaning |
|---|---|
| `id` | Stable id. `b0` is Backlog — always recreated if missing, can't be deleted. |
| `name` | Display title. |
| `width` | Column width in px (243–680). Absent = default (263). Buckets sharing a stack share a width. |
| `stack` | Horizontal slot number. Buckets with the same `stack` render stacked vertically, in array order; stacks are laid out left→right ascending. Absent (old store) = each bucket migrates to its own column. |
| `collapsed` | Collapsed to just the header bar. |

### Card objects (keyed by session GUID)

```json
"7d3b2e90-5c41-4f8a-b2d6-1e9a0c47f385": {
  "bucket": "b2",
  "tags": ["Uploads"],
  "description": "Rotation fixed",
  "notes": "[21/08 09:15] Check on staging.",
  "hidden": false,
  "deleted": false,
  "nonClaude": false,
  "title": "",
  "lastEditedUtc": "2026-08-21T02:10:44.120Z",
  "hiddenUtc": null,
  "order": 3
}
```

| Field | Meaning |
|---|---|
| `bucket` | Column id; `b0` = Backlog. |
| `tags` | Tag names on this card. These can include tags that are no longer in the top-level `tags` list: deleting a tag from the bar leaves it on its cards. |
| `description` | The status note (short). |
| `notes` | The summary notes (long). |
| `hidden` | Tucked away in the Hidden panel. |
| `deleted` | Flagged deleted — never shown in any view. Restore it from the **Maintenance** panel, or flip this back to `false` by hand. |
| `nonClaude` | `true` for a free-form item with no `.jsonl` behind it. |
| `title` | A non-Claude item's title. On a session card, the last title seen on disk — written by the board so the card can still be named in the maintenance panel once Claude Code has pruned the transcript; the board itself always shows the title from the file. |
| `lastEditedUtc` | When you last edited a field or moved the card between columns. |
| `hiddenUtc` | When the card was last hidden (drives the Hidden panel's "recently hidden" ordering). |
| `order` | Manual position within its bucket under the "User" sort mode. |
| `pendingSessionSince` | Set on an item mid-[conversion into a session](user-guide.md#converting-an-item-into-a-session): when `Convert` was pressed. Cleared on adoption, on cancel, or after 12 hours. |
| `pendingSessionKnown` | The session ids that existed when `Convert` was pressed — the baseline the board diffs against to spot the session you just started. Cleared alongside `pendingSessionSince`. |
| `vsCodeOpened` | `true` once the session has been resumed in VS Code from the board, or was started while the board was open (which puts it at the front of `vsCodeMru` the same way). Unlike `vsCodeMru` it never lapses, so the Recent filter can keep showing the cards never resumed without also showing the ones that only dropped off the end of the history. Every id in `vsCodeMru` gets it on load. |
| `parkedTags` | The tags [parked](user-guide.md#parking-a-card-out-of-the-highlight) on this card by right-clicking their chips. A card with any parked tag never takes the coloured `<n/>` badge. Each must be one of the card's `tags`: on load anything else is dropped, and an empty list is removed. Absent or `null` when nothing is parked. |

A card entry appears the first time you touch a session; untouched sessions have
no entry and simply render in Backlog with defaults. Entries for sessions whose
files have vanished are harmless — they're just never rendered (unless
`nonClaude` is true).

### Worktree objects (keyed by absolute tree path)

```json
"C:\\build\\_wt\\api-412": {
  "repoRoot": "C:\\build\\MyApp.Api",
  "branch": "fix/api-412-thumbnail-rotation-for-phone-photos",
  "isWorktree": true,
  "firstSeenUtc": "2026-08-28T04:11:02.880Z",
  "lastSeenLiveUtc": "2026-09-04T02:15:03.410Z",
  "checkouts": [
    { "atUtc": "2026-09-02T04:56:46Z", "from": "main", "to": "feature/api-409-album-sharing-links" },
    { "atUtc": "2026-09-02T10:26:58Z", "from": "feature/api-409-album-sharing-links", "to": "main" }
  ],
  "creations": [
    { "atUtc": "2026-09-09T03:21:38Z", "branch": "feature/api-418-upload-retry-with-backoff", "worktree": true }
  ],
  "commits": [
    { "atUtc": "2026-09-02T06:12:03Z", "branch": "feature/api-409-album-sharing-links", "sha": "9b1f4c7e2a5d8036f1e4b7c9a2d5e8f0c3b6a914" }
  ]
}
```

| Field | Meaning |
|---|---|
| `repoRoot` | The clone this tree belongs to; same as the key for a clone, empty if it couldn't be resolved. Its last path segment is the repository name a [branch row](user-guide.md#branches-and-worktrees) shows on the right; when it's empty the row falls back to the tree's own name. |
| `branch` | The last branch this tree was seen on. Empty for a detached HEAD, or for a tree never seen alive. |
| `isWorktree` | `true` for a linked worktree, `false` for the clone itself. This is what a branch row states under the branch name — the worktree by name, or "not a worktree". |
| `firstSeenUtc` | When a session was first seen working in this tree. |
| `lastSeenLiveUtc` | When the tree was last confirmed on disk. Refreshed at most hourly, so the store isn't rewritten on every scan. **Null means never seen alive** — the entry was inferred from a path in a transcript (see [Branches and worktrees](user-guide.md#branches-and-worktrees)). |
| `checkouts` | Every branch switch witnessed in the tree's reflog while it was readable, oldest first — what places each commit on the branch that was checked out when it landed, whatever the tree holds today. Git prunes reflog entries after ~90 days and a removed worktree loses its reflog entirely, so this list only ever grows: once a switch is written down it survives both. A `to`/`from` of `""` is a detached HEAD. Empty for a tree that never switched (its one branch is already in `branch`) and for entries written before this field existed. |
| `commits` | Every commit witnessed in the tree's reflog while it was readable, oldest first, each resolved to the branch that was checked out when it landed (`""` = detached HEAD) and carrying its `sha` — the durable address that lets "open this commit in Azure DevOps" work after the branch is gone (`""` on events stored before shas were kept; backfilled from the reflog while the tree is still readable). Same only-ever-grows bargain as `checkouts`. This is the evidence behind every branch row, committer count, and branch search hit — the sessions that *changed* a branch, as opposed to the ones that were merely in the folder. Per-session credit is recomputed each scan from these events against each session's activity, never stored. |
| `creations` | Every branch- or worktree-creation witnessed for this tree, oldest first. Two records feed it: the branch's own reflog (`logs/refs/heads/<branch>` in the repository's shared git directory), accepted only when it carries git's literal `branch: Created from …` — which is why a clone or a fetch can never make `main` look created — and the bare, message-less line `git worktree add` opens a new tree's `logs/HEAD` with, which dates the worktree itself (`worktree: true`). Same only-ever-grows bargain as `commits`. This is what lets a card claim a branch **before its first commit**: a worktree cut for a ticket often carries a whole sitting's work uncommitted, and until then creation is the only claim its session has. It is also what dates and orders the [branch rows](user-guide.md#branches-and-worktrees): a row shows the branch's own creation date whoever wrote it — the claim rules apply to the row, not to its date — and falls back to the session's last commit on the branch when no creation was ever recorded for it. |

This map is **owned by the host**, not the board: it's maintained during the
folder scan and carried across the UI's saves. It exists because a pruned
worktree can't be interrogated — once `git worktree remove` has run, nothing on
disk remembers the branch it held — so each tree's branch is written down while
it's still there.

Editing it by hand is safe and occasionally useful: filling in the `branch` of a
worktree that was already gone before the board ever saw it (`lastSeenLiveUtc`
null, `branch` empty) is the one label the app can never recover on its own.
Deleting an entry is also safe — live trees are relearned on the next scan, but
anything about a *removed* tree is gone for good.

## Hand-edit settings

### `sessionFilePatterns`

The glob patterns used to discover session files under `root`.
Default: `["*.jsonl"]`.

This exists as **future-proofing**: if a Claude Code update changes the on-disk
transcript format (a new extension, or several file types), you can absorb that
by editing this list — no rebuild. The board's empty-state banner tells you when
this is the problem ("Found the folder, but none of its N files match the
session patterns"). A blank or missing list safely falls back to `*.jsonl`.

```json
"sessionFilePatterns": [ "*.jsonl", "*.json" ]
```

Files matched by several patterns are read once. The file watcher, the
reveal-in-Explorer action and Find in files all follow the same patterns.

### `sessionSearchRecursive`

Whether discovery recurses into subfolders. Default `false` — Claude currently
keeps one flat folder per project. If you enable it, note that a card's id is the
*filename without extension*, so two files with the same base name in different
subfolders would collapse onto one card.

## Restoring a deleted card

The **Maintenance** panel (☰ menu) lists every card flagged deleted with a **Restore** button, so this is no longer the only way back. By hand:

Deleting a card (Hidden panel → Delete) only sets `"deleted": true` in this file;
the session's `.jsonl` is untouched. To restore:

1. Close the app.
2. Open `organiser.json`, find the card by its GUID (the `.jsonl` filename), and
   set `"deleted": false`.
3. Start the app — the card reappears (hidden if `hidden` is still true).

## Durability: backups and recovery

The store is written defensively, so a crash, a bad disk moment or a corrupting
edit can't silently destroy your board:

| Mechanism | Where | Details |
|---|---|---|
| Atomic writes | `organiser.json` | Every save writes a temp file, then atomically replaces the live one. |
| One-generation undo | `organiser.json.bak` | The previous good copy, rolled on every save. |
| Point-in-time snapshots | `Backups\organiser-<yyyyMMdd-HHmmss>.json` | One baseline per app start, plus at most one snapshot per 5 minutes of active use. Thinned by age: **every** snapshot from the last 2 hours, then one per hour for a day, one per day for a month, one per week for a year (about 60 files at most). |
| Corruption quarantine | `organiser.corrupt-<stamp>.json` | If the live file fails to parse on load, it's renamed aside (for manual rescue), **not** overwritten. |
| Automatic recovery | — | After quarantining, the app restores from `.bak`, then from the newest parseable snapshot, before ever falling back to a blank default board. |

To roll back manually: copy the desired `Backups\organiser-*.json` over
`organiser.json`. The app watches its own store file, so this — like any hand
edit — is picked up within a second while it is running (**Reload db** in the
☰ menu forces it). The file on disk wins over anything not yet saved
from the board. An edit that isn't valid JSON is *not* loaded: the status line
says so, and the next change made on the board will overwrite it.

The same `%AppData%\ClaudeSessionOrganiser\` folder also holds `WebView2\` — the
embedded browser's cache/user-data. Safe to delete when the app is closed.

And it holds `Images\`, one folder per card, which is **not** safe to delete
wholesale. Some of it is cache — screenshots lifted out of transcripts, which come
back the next time the exchange is read — but the pictures pasted or dropped into
a card's summary notes are the only copy there is (see
[Pictures in the summary notes](user-guide.md#pictures-in-the-summary-notes)).
The app clears out what nothing uses by itself: at startup, anything untouched for
60 days that no card's notes name. The backups above cover `organiser.json` only,
so a copy of this folder is the only backup its pictures get.

## Running against a different store folder

Set the `CSO_STORE_DIR` environment variable before launching and the app uses
that folder instead of `%AppData%\ClaudeSessionOrganiser` for `organiser.json`,
its backups, the image store and the WebView2 profile. Handy for trying a new
build against a **copy** of your real board (pictures in the copied notes still
name the originals by full path, so there they show as links rather than
thumbnails):

```powershell
Copy-Item "$env:APPDATA\ClaudeSessionOrganiser" C:	mp\cso-copy -Recurse
$env:CSO_STORE_DIR = 'C:	mp\cso-copy'; .\SessionOrganiser.exe
```

A second variable, `CSO_LIVE_SESSIONS_DIR`, changes where the app looks for
Claude Code's running sessions: the files behind the spinner and tick on a card
and the [Live filter](user-guide.md#the-live-filter). By default that's
`%UserProfile%\.claude\sessions` (or `sessions` under `CLAUDE_CONFIG_DIR` when that
is set). The test driver points it at an empty folder, so a scratch board never
shows the sessions running on your machine.

## Moving your board to another machine

Copy `%AppData%\ClaudeSessionOrganiser\organiser.json` to the same location on
the new machine. Cards re-attach to sessions purely by GUID, so as long as the
session files exist there too (same or different folder — just re-point `root`),
everything lines up. Window placement is clamped back onto a visible monitor
automatically if the geometry doesn't match.

Pictures in the notes don't come along by themselves: they live in `Images\`, and
the notes name them by full path. Copy that folder too, to the same place — which
in practice means the same Windows user name — and they'll show; anywhere else, the
references stay as links to where the files used to be.

## The parse cache (`scan-cache.json`)

Beside `organiser.json` the app keeps `scan-cache.json`: what the reader last learned from each transcript
(title candidates, activity stamps, working directories, token usage) together with the file's length and
last-write time. On the next start every transcript whose length and stamp still match is taken from the
cache and only the ones that changed while the app was closed are parsed, so a cold start reads a few hundred
kilobytes instead of the whole folder. The file is written at most once a minute while scans change it and
once more on close, atomically. Each entry also remembers where the reader stopped, so the transcript Claude is
writing to right now is parsed from that point on every tick rather than from the start — a truncated or
rewritten file fails the check on the bytes before that point and is read whole again. It is a cache, nothing
more: delete it and the next scan rebuilds it, and a build with different parsing rules ignores one written
by an older build.
