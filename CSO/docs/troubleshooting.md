# Troubleshooting & FAQ

Answers grouped by symptom. If your question isn't here, the
[User Guide](user-guide.md) and [Configuration](configuration.md) pages cover
every feature and setting in detail.

## Check the log first

Anything the app deliberately shrugs off — a rename that didn't take, a reflog
it couldn't read, a save that failed, a usage poll that errored — is written to
`%AppData%\ClaudeSessionOrganiser\logs\cso-<yyyyMMdd>.log` (one file per day,
kept for a week; under the store folder, so **Open CSO db folder** in the ☰ menu
gets you there). Each line names the area and the exception. Repeats are rate-limited,
so the file stays small.

## The board is empty

The app tells you why — read the banner above the board:

| Banner | Meaning | Fix |
|---|---|---|
| *No sessions folder selected* | No folder is being watched. | Use the banner's **Add folder…** and pick your `%UserProfile%\.claude\projects\<project-slug>` folder, or **Add all projects**. |
| *That folder wasn't found* | The saved path no longer exists (moved/deleted/renamed project). | Click the folder label, remove the stale folder and add its current location. |
| *No session files here yet* | The folder exists but is empty. | Start a Claude Code session in that project; its card appears automatically. Or you picked the wrong project's folder. |
| *Found the folder, but none of its N file(s) match the session patterns* | The folder has content the app doesn't recognise — most likely Claude Code changed its transcript format since this app was built. | Open `organiser.json` (toolbar button), edit [`sessionFilePatterns`](configuration.md#sessionfilepatterns) to match the new files, then Refresh. No rebuild needed. |

Also check: are all your cards simply **hidden** (see the Hidden button's count)
or filtered out? The **Clear filters** button, the bucket-header `shown(total)`
counts and the Hidden button's own `matched (total)` count reveal this
instantly. Note the banner only appears when
the *disk scan* found nothing.

**Picking the right folder:** Claude Code names each project folder after the
project's absolute path with separators dashed — `C:\build\MyApp` →
`C--build-MyApp`. When in doubt, open `%UserProfile%\.claude\projects\` in
Explorer and match the name to your working folder.

## The app won't start / opens a blank white window

Almost always the **WebView2 Runtime**. It ships with modern Windows, but on a
stripped-down or older machine install the Evergreen runtime from
<https://developer.microsoft.com/microsoft-edge/webview2/>.

If the window frame appears but the board area is blank after moving binaries
around by hand: check that `wwwroot\index.html` and a `wwwroot\js` folder sit next to
`SessionOrganiser.exe` — the UI file ships beside the exe.

If the runtime is missing the app now says so in a dialog (with the download
link and the folders involved) and exits, rather than crashing silently.

**Launching it again just brings the existing window to the front.** That's by
design: two copies would overwrite each other's `organiser.json`. For
development, `SessionOrganiser.exe --allow-multiple` runs a second copy against
a separate `ClaudeSessionOrganiser-dev` store folder.

## In a browser (`--serve`)

| What you see | Why | Fix |
|---|---|---|
| *Open the board with the link the Session Organiser shows* | This browser has no cookie for the board yet — another browser or profile, or the cookie was cleared. | Use **Open in browser** or **Copy link** in the server's window: the link carries the access token, once. |
| *That link's token is not this board's* | The link is from before the token changed (its `server-token` file was deleted), or from another store. | Copy the link again from the server's window. |
| *This server only answers to 127.0.0.1 and localhost* | The address used a name or IP other than the loopback ones. | Use `http://127.0.0.1:<port>/`. The board is deliberately not reachable from other machines. |
| The server's window says it could not start, *address already in use* | Something else has the port (default 47380) — possibly another copy serving a different store. | Start it with `--port` and another number. |
| *The board was opened in another tab* over the board | Only one tab drives the board; a newer tab took it. | Close the other tab and click **Use the board in this tab**, or carry on in the other one. |
| *Lost the connection to the Session Organiser — reconnecting…* | The server stopped (its window was closed) or is restarting. | Start it again; the tab reconnects by itself and sends what you changed meanwhile. |
| The zoom buttons are missing | In a browser the browser's own zoom is used. | `Ctrl` `+`/`−`, or `Ctrl`+mouse-wheel. |

## VS Code buttons don't work

See the dedicated table in
[VS Code Integration → Troubleshooting](vscode-integration.md#troubleshooting-the-integration).
Short version: the `</>` / `+ New session` buttons need the **Claude Code
extension** installed in VS Code, and a resumed session lands correctly only when
VS Code has the **matching project folder** open.

## Cards / titles look wrong

**Q: A card's title is just a GUID.**
The session has no title yet — no rename, no AI title, no summary, and no
readable first prompt (e.g. a brand-new or aborted session). It will improve as
the session accrues content, or press F2 and name it yourself.

**Q: I renamed a session but the old name came back / nothing changed.**
The rename appends to the `.jsonl` best-effort; a locked or vanished file means
it silently didn't take. Try again. If it keeps happening, check the file isn't
read-only and the folder isn't on a share that blocks shared-write appends.

**Q: The "Claude last timestamp" differs from the file's modified time.**
Deliberate. The card shows the last *genuine conversation activity* recorded in
the file; the OS write time also bumps on housekeeping records Claude appends
after the fact (titles, attachments, snapshots). The card's value is the one
that matches VS Code's session ordering.

**Q: Times look shifted by some hours.**
Timestamps are stored UTC and displayed in your local timezone — check the
machine's timezone setting.

## Branches and worktrees

**Q: A card has no branch/worktree button.**
The session **neither committed nor created** anything — the button lists
branches the session committed on or created, and nothing else, so a session
that only read code, ran scripts, or grepped around (most investigations)
doesn't get one, however many repos it worked in. It also won't appear for a
session that never sat inside a git repository at all, and never for non-Claude
items, which have no records.

**Q: A branch the session worked on doesn't appear in its list.**
Only branches the session *committed on* or *created* are listed. Standing in a
folder while a branch happened to be checked out — reading, running, grepping —
isn't a claim on the branch. Likewise the branch search: a branch name matches
only those sessions, while a tree's *name* matches every session that worked
there, which is how you find the read-only ones.

**Q: I created a worktree and did work in it, but the card shows nothing.**
Check whether you've committed. Creating the branch or the worktree *is* a
claim and appears immediately as `created here, no commits yet` — but only when
the creation happened **during that session's activity in that tree**. If the
worktree was made in a different session (or by hand outside Claude), this
session has no claim on it until its first commit lands there.

**Q: A row says `created here, no commits yet`.**
That session made the branch — or cut the worktree to hold it — and hasn't
committed on it yet. It's the normal state of a worktree opened this morning
with work still in progress. The row turns into an ordinary committed row on
your first commit.

**Q: How does it know which session made a commit?**
Each tree's reflog records every commit and every checkout with timestamps, so
the board knows which branch a commit landed on and matches it against each
session's stretches of activity in that tree. Two sessions active in the same
tree at the same instant as the commit would share the credit — in practice
their activity separates them.

**Q: The same repo appears twice in a card's branch list.**
The session worked more than one branch in that tree — each gets its own row,
the one it ended up on first. A branch it both created *and* committed on still
gets only one row, shown as committed.

**Q: A row says "not a worktree" under the branch.**
Then the commits landed in the clone itself — the repository folder you cloned —
and not in a linked worktree of it. The line always says one or the other, so a
branch with no worktree named under it is an answer, not a gap in what the board
knows.

**Q: The name on the right of a row isn't the folder the session was working in.**
That cell names the **repository**; the folder is the line under the branch when
it's a worktree. A worktree's folder name isn't its repo's, so the two are shown
separately — `worktree: api-412` under the branch, `MyApp.Api` on
the right — which is also what lets two rows from the same repo agree on the repo
whichever tree the work happened in. **Reveal … in Explorer** and **Copy path to
clipboard** in the row's ⋯ menu always target the actual tree. The one exception:
a worktree pruned before the board ever resolved its clone has no repo name to
show, so its own name appears on the right instead.

**Q: I switched branches and old cards didn't pick the new branch up. Is that a bug?**
No — that's the point. A commit is dated against the branch that was checked out
*when it landed*, so a clone moving from `main` to `fix/x` doesn't retroactively
move last month's commits (or their cards) onto `fix/x`.

**Q: A very old card's branches look wrong or missing.**
Commit history only reaches as far as the evidence: git prunes reflog entries
after ~90 days, and a removed worktree takes its reflog with it. Everything the
board reads while a tree is alive is saved into `organiser.json` from then on —
once witnessed, history is never lost again — but commits that were already
pruned before the board first ran are unrecoverable, and sessions whose commits
fall in that blind spot show no rows for them.

## Filters and counts confuse me

**Q: A card vanished after I dragged it to another column!**
A day/recency filter was active, and the move changed which window the card falls
in (moving a card counts as editing it, which updates its "last edited" stamp).
It stayed, dashed, until your next click somewhere else. Watch the filter
buttons: one **flashes green** where the card landed, **red** where it left.
Click the green one (or **Clear filters**) to see it.

**Q: Why does one card have a dashed outline?**
It's the card you've just changed, and the change (removing a tag, any edit under
a day filter, ticking a checklist box) took it out of the filters. It stays so you
can finish with it, and goes when you click away from it, hide it, or change a
filter. See [When an edit takes a card out of the filters](user-guide.md#when-an-edit-takes-a-card-out-of-the-filters).

**Q: What do the numbers on the bucket headers mean — `1(2)`?**
One card visible under the current filters; two cards live in the bucket in
total. Hidden and deleted cards are in neither number.

**Q: Why did all my filters disappear after restarting?**
By design: filters are view state and reset on every launch (only the Recent
filter, with the sizes you chose for it, and the Type filter persist). After any restart, **Reapply filters** is empty too —
it only remembers combinations used this session.

**Q: What's the difference between the search box and Find in files?**
The search box filters cards by **title, session id (full or partial GUID),
status note and tags** — your metadata.
**Find in files** (Ctrl+Shift+F) searches the **contents of the transcripts**
themselves and opens matches in VS Code at the exact line. They bridge: the
search button next to a Find-in-files result title closes the dialog and puts
that session's short id in the search box, filtering the board to its card; the
**Show all … sessions on the board** button above the results does the same for
every session listed, `|`-joined.

## Hidden, deleted, restored

**Q: How do I un-hide a card?**
Toolbar → the eye button (👁 **(N)**) → **Restore** on the card.

**Q: How do I undo a delete?**
Deleting only flags the card in `organiser.json` — the transcript is untouched.
Close the app, open `organiser.json` (toolbar button), find the card's GUID, set
`"deleted": false`, reopen. Details in
[Configuration → Restoring a deleted card](configuration.md#restoring-a-deleted-card).

**Q: Does deleting a card free disk space?**
No. The app never deletes session files. To truly remove a session, delete its
`.jsonl` from the sessions folder yourself (or via VS Code); the card then
disappears on its own.

## Refresh behaviour

**Q: The ☰ button (and the refresh button (↻) inside that menu) shows a badge (`+2` or `•`). What is it?**
Updates arrived while you were mid-drag/mid-edit (or auto-refresh is off), so
they're queued rather than reshuffling the board under you. `+N` = N brand-new
sessions; `•` = changes to existing ones. They apply the moment you finish, or
when you click Refresh (☰ menu, to the right of **Auto-refresh**).

**Q: New sessions aren't appearing.**
Check **Auto-refresh** is ticked in the ☰ menu and the status text doesn't say paused;
check you're watching the right folder; click Refresh (beside it in the menu) to force a scan. Note a
card that's open for editing holds refreshes until it's closed.

## Data safety

**Q: Can this app corrupt my Claude sessions?**
The only write it ever performs on a session file is appending one
`custom-title` line when *you* rename — the same record VS Code writes. Every
other session-file operation is read-only. Your organisation lives in a separate
file under `%AppData%`.

**Q: My organiser.json got corrupted / I deleted it by accident.**
The app self-heals: a corrupt live file is quarantined (not overwritten) and the
newest good backup is restored automatically. Manual options — `.bak` next to
the store, and 20 rolling snapshots under `Backups\` — are described in
[Configuration → Durability](configuration.md#durability-backups-and-recovery).

**Q: Where exactly is my data?**
`%AppData%\ClaudeSessionOrganiser\organiser.json` (plus `Backups\` and the
WebView2 cache in the same folder). The sessions folder itself is only ever
read.

## Miscellaneous

**Q: Can I run it against two projects at once?**
One window watches one folder. Your buckets/tags are global, but cards key by
session GUID, so switching folders back and forth is safe — each project's cards
keep their state. (Running two instances of the app simultaneously is not
supported: both would write the same store, last save wins.)

**Q: The scratchpad button opened some parent folder, not a scratchpad.**
That session never wrote a scratchpad. The button opens the deepest existing
segment of `%LOCALAPPDATA%\Temp\claude\<project>\<session-id>\scratchpad` so you
still land somewhere useful.

**Q: Columns are too narrow / the action buttons clip.**
Drag the resize handle right of the column; double-click it to reset. The
minimum width is chosen so buttons *don't* clip — if you see clipping at minimum
width, that's a bug worth reporting.

**Q: Can I tweak the UI's styling?**
Yes — the whole UI is `wwwroot/index.html` plus the scripts in `wwwroot/js/`. Open it directly in a browser for a
demo-data preview, or right-click → Inspect inside the running app (DevTools are
enabled). See [Architecture](architecture.md#the-web-ui-in-brief).

**Q: Is there a macOS/Linux version?**
No — it's a WPF app, Windows-only by construction. The UI layer would port, the
host would need rewriting.
