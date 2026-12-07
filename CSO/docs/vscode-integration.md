# VS Code Integration

The organiser is designed to sit next to VS Code: the board is where you triage,
VS Code (with the Claude Code extension) is where you work. This page explains
exactly how the two connect, what's required, and what to expect.

## Requirements

- **VS Code** installed with its URL-protocol handler registered (the default —
  the installer registers `vscode://` automatically).
- The **Claude Code extension** (`anthropic.claude-code`) installed in VS Code —
  required for resuming sessions and starting new ones. Plain file-opens (from
  Find in files) need only VS Code itself.
- For a resumed session to land in the right place, VS Code should have the
  matching **project folder open as its workspace** (the folder whose sessions
  you're browsing). More below.

Nothing needs configuring in the organiser — the integration works through
standard `vscode://` URIs dispatched to the operating system.

## What you can do

### Resume a session

Click a card's **title** or its **`</>` button**. The organiser dispatches:

```
vscode://anthropic.claude-code/open?session=<session-guid>
```

The Claude Code extension picks this up, focuses the VS Code window, and resumes
that conversation in its panel. If VS Code isn't running, the URI launches it
first.

![The organiser on the left and VS Code on the right, with the Claude Code panel open](images/vscode-resume.png)

*The organiser beside VS Code with the Claude Code panel open. A card's `</>`
button, or its title, resumes that session in the panel; the `<1/>` badge marks
the session you resumed most recently.*

**Caveat — workspace matching:** the extension resumes a session in the context
of the workspace VS Code currently has open. If your VS Code has a *different*
project open than the one the board is showing, the session may not resume where
you expect. Keep the board's sessions folder and VS Code's open workspace
pointing at the same project.

### Start a new session

The **`+ New session`** button at the top of Backlog dispatches the same URI with
no session id:

```
vscode://anthropic.claude-code/open
```

The extension starts a fresh conversation. The new session's `.jsonl` appears in
the watched folder within moments, so its card lands in Backlog automatically —
which is exactly why the button lives in that column.

A non-Claude item's **`Convert`** button dispatches the very same URI. The
difference is what happens to the card: instead of a new one appearing, the item
waits for the session's first prompt to create the `.jsonl` and then becomes that
session, carrying its notes and title across. See
[Converting an item into a session](user-guide.md#converting-an-item-into-a-session).
The workspace caveat above applies with force here — a session started in a
different project writes its `.jsonl` somewhere the board isn't watching, and the
item waits forever (well, 12 hours).

### Open a transcript at an exact line

Clicking a match in [Find in files](user-guide.md#find-in-files) uses VS Code's
built-in file URI:

```
vscode://file/<path-to-jsonl>:<line>:<column>
```

This is a plain file open (not a session resume): the raw `.jsonl` opens in the
editor with the caret on the matched record — useful for reading exactly what was
said around a match.

### Renaming, in both directions

Renaming a card (F2 / pencil) appends a `custom-title` record to the session's
`.jsonl` — the identical mechanism the extension uses when you rename a session
inside VS Code. Both tools take the *last* such record as the title, so:

- renames made in the organiser show up in VS Code's session picker, and
- renames made in VS Code show up on the board (on the next auto-refresh).

## The resume history: `<n/>` badges and the Recent filter

Every resume from the board is recorded in a most-recently-used list (capped at
99, persisted in `organiser.json`). So is every session started while the board
is open — with **New session**, or from VS Code or the CLI: it goes to the front
when its first prompt lands, without its `</>` being clicked.

- The `</>` button of the most recently resumed session shows **`<1/>`** and is
  highlighted; the previous one shows `<2/>`, and so on up to the larger Recent
  size (`<10/>` with the default 5 / 10). Sessions further back than that show the
  plain icon.
- The **Recent** toolbar filter (**Off / 5 / 10** by default) narrows the board to
  just those sessions — a one-click "show me what I was just doing". Both sizes can
  be changed, anywhere from 1 to 99, with **Recent filter sizes…** in the ☰ menu.
- The largest badge among the cards currently *on screen* is coloured (bright
  yellow in dark mode, deep red in light mode) — the least recently resumed of what
  you're looking at. The card's title and the title of the bucket holding it take
  the same colour, and the `<1/>` card's title and its bucket's title go blue.
  Filtered-out cards, cards in a collapsed bucket, and hidden
  cards while the Hidden panel is shut don't compete for it, so the highlight always
  sits on a badge you can see. Nor does a card you've parked by right-clicking one
  of its tags, which is how a card that's waiting on someone stays out of the way
  while you work round the rest (see
  [Parking a card out of the highlight](user-guide.md#parking-a-card-out-of-the-highlight)).
  The exception is the parked filter set to show only parked cards: the yellow and
  the blue then go to the oldest and newest badge among those cards.
- **Skipping a card.** `Ctrl`+click or middle-click (press the mouse wheel) a
  card's `</>` or its title to move it to `<1/>` without opening the session. It counts as resumed — the badges shift and
  the Recent filter treats it like any other resume — but VS Code isn't asked to
  open anything. Use it when the coloured badge is on a card you aren't picking up
  yet, so the colour moves on to the next oldest.

Note this tracks resumes *initiated from the board*. Sessions you open purely
inside VS Code aren't in this list (the board has no way to see them), though
their activity timestamps still update.

## How session discovery relates to VS Code

Claude Code (the extension and CLI) writes one transcript per session into:

```
%UserProfile%\.claude\projects\<project-slug>\<session-guid>.jsonl
```

where `<project-slug>` is the project's absolute path with separators dashed
(`C:\build\MyApp` → `C--build-MyApp`). The organiser reads these files —
titles, timestamps, everything on a card comes from the same data VS Code's own
session list uses, so the two always agree:

- The **title** preference order (custom rename → AI title → legacy summary →
  first prompt) mirrors VS Code's.
- The **Claude last timestamp** counts only genuine conversation turns, skipping
  the bookkeeping records Claude appends after the fact, precisely so the board's
  ordering matches the session list in VS Code.

The organiser also knows about the **scratchpad** — the per-session temp
workspace Claude Code creates at:

```
%LOCALAPPDATA%\Temp\claude\<project-slug>\<session-guid>\scratchpad
```

The scratchpad button on each card opens it (or the nearest existing parent
folder when the session never wrote one) — handy for retrieving files a session
generated outside the repo.

## Working live alongside VS Code

The board and VS Code operate on the same files at the same time without
stepping on each other:

- A running session writes to its `.jsonl` constantly; the board's file watcher
  debounces this into a refresh about half a second after writes pause, and even
  then holds the refresh while you're mid-drag or mid-edit
  (see [Refresh](user-guide.md#refresh-and-the-file-watcher)).
- The rename write uses a shared-access append, so it succeeds even while VS
  Code holds the transcript open.
- Everything else is strictly read-only.

## Troubleshooting the integration

| Symptom | Likely cause / fix |
|---|---|
| Clicking `</>` does nothing | The Claude Code extension isn't installed, or `vscode://` isn't registered. Install the extension; reinstall VS Code if the protocol handler is missing. |
| VS Code opens but no session appears | VS Code has a different workspace open than the project the session belongs to. Open the matching folder in VS Code first. |
| A rename didn't stick | The write is best-effort; a locked/vanished file means it silently didn't take. Try again, or rename in VS Code. |
| Wrong editor opens for Find-in-files results | `vscode://file/` URIs always target VS Code; if another app claims the protocol, repair the VS Code install. |

More in [Troubleshooting & FAQ](troubleshooting.md).
