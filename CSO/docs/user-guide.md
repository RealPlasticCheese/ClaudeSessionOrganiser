# User Guide

Every feature of the Claude Session Organiser, in detail. If you just want to get
going, read the [Quick Start](quick-start.md) instead and come back here when you
hit a question.

## Contents

- [The big picture](#the-big-picture)
- [The folder bar](#the-folder-bar)
- [Buckets (columns)](#buckets-columns)
- [Cards](#cards)
- [Non-Claude items](#non-claude-items)
- [Tags](#tags)
- [Filters](#filters)
- [Search and Find in files](#search-and-find-in-files)
- [Sorting](#sorting)
- [The report](#the-report)
- [The branches report](#the-branches-report)
- [Store maintenance](#store-maintenance)
- [Hiding and deleting cards](#hiding-and-deleting-cards)
- [Refresh and the file watcher](#refresh-and-the-file-watcher)
- [Claude usage](#claude-usage)
- [Using it in a browser](#using-it-in-a-browser)
- [Theme and zoom](#theme-and-zoom)
- [Keyboard shortcuts](#keyboard-shortcuts)

## The big picture

The app watches one folder of Claude Code session transcripts (`*.jsonl`) and
shows each session as a **card** on a **kanban board**. Cards carry the session's
real title and two timestamps; everything else on a card — which column it's in,
tags, notes, hidden state — is *your* organisation, stored in a separate sidecar
file (`organiser.json`, see [Configuration](configuration.md)).

Because your state is keyed by session GUID and stored separately:

- deleting or renaming sessions in VS Code never corrupts the board — the card
  just disappears (one you'd written on is kept, in the Hidden panel's
  [Gone from disk](#cards-whose-session-has-gone) view);
- nothing you do here changes what Claude reads (one deliberate exception:
  renaming a session, see [Cards](#renaming-a-session)).

![The whole window: folder bar and toolbar, the tag bar, and six buckets in five columns, In progress and Waiting on others stacked in one](images/guide-board-overview.png)

*The whole window: the folder bar and toolbar, the tag bar, and a board of six
buckets in five columns. **In progress** and **Waiting on others** are stacked in
one column.*

## The folder bar

The top row of the window controls which sessions you see and gives access to the
app's own data file.

| Control | What it does |
|---|---|
| Folders label | The sessions folder being watched — or *N sessions folders* when there are several. Hover for the list; click to manage it: add a folder, add every Claude Code project, remove one, copy a path. |
| **Clear filters** / **Reapply filters** | Sits straight after the folders label, on the left. Clears every active filter, or brings the last set back — see *Clear filters / Reapply filters* under [Filters](#filters). |
| **Sort** | The sort mode and the ascending / descending icons, after Clear filters; see [Sorting](#sorting). |
| **Report** | Opens the [report](#the-report) — every card the current filters show, in one scrollable window, each with the tail of its conversation. |
| **Branches** | Opens the [branches report](#the-branches-report) — every branch and worktree the cards now on the board have a claim on, grouped by bucket, with tick boxes for hidden-cards-only, for checking against git, for hiding trunk branches and for hiding whatever has already gone from disk, copy buttons at every level, per-row buttons that delete a branch or remove a worktree, and one that copies a git delete script. |
| **− 100% + ⛶** | Zoom controls; see [Theme and zoom](#theme-and-zoom). |
| Status text | `N sessions / M items` — cards actually on the board (hidden and deleted ones aren't counted) — plus "Auto-refresh paused" or "Update waiting" when relevant. |
| **☰** menu | Everything that isn't about the board in front of you. **Auto-refresh** (a tick) turns the background rescan on or off; the **Refresh** (↻) button to its right rescans now and carries the pending-update badge, which the ☰ button repeats while the menu is shut (see [Refresh and the file watcher](#refresh-and-the-file-watcher)). **Theme** S / L / D — System, Light, Dark; *System* follows the OS live. **Tags at 0** Hide / Grey — whether a tag chip left at 0 leaves the tag bar or stays there greyed out (see [Tags](#tags)). **Recent filter sizes…** sets the two numbers the [Recent filter](#the-recent-filter) offers. **Open CSO db folder** reveals `organiser.json` in Explorer — the sidecar store holding the advanced settings described in [Configuration](configuration.md). **Reload db** re-reads it from disk after a hand edit. **Maintenance…** opens the [store maintenance](#store-maintenance) panel. **Claude usage JSON…** shows the whole usage response behind the title bar's figures. **User manual** opens this manual in a built-in viewer window (the docs ship with the app); choosing it again re-focuses the open viewer. The three settings rows keep the menu open; a command — Refresh included — closes it, as do Escape and a click elsewhere. The arrow keys move between rows. |

The second row holds the hidden-sessions (👁) button with its count — `(124)` for
124 hidden cards, or `12 (124)` when the active filters match only 12 of them — **+ bucket**,
the search box, **Find in files**, the **Recent**, **Type** and **Live** filters,
the **Code**, checklist and parked checkboxes and the day/recency **Filter** buttons — all covered
below. The hidden button and the three checkboxes' labels are icons only; hover for a tooltip naming them.

Each Claude Code *project* gets its own session folder under
`%UserProfile%\.claude\projects\`. The board watches as many of them as you add —
click the folders label for the list, and **Add all projects** to take in every
folder there that holds a session file — and shows their sessions together; with
more than one folder a **Project** control appears in the filter row to narrow the
board to one of them (see [Filters](#filters)). Cards are keyed by session id, so
each session keeps its own card whichever folder it is found in.

### The empty-board banner

If a scan finds no session files, the board explains itself rather than showing
nothing:

- **No sessions folder selected** — nothing is being watched yet; the banner's **Add folder…** and **Add all projects** buttons fix that.
- **That folder wasn't found** — the saved path no longer exists.
- **No session files here yet** — folder exists but is empty.
- **Found the folder, but none of its N file(s) match the session patterns** —
  the folder has content the app doesn't recognise. This is the signature of a
  Claude Code session-format change; see
  [Configuration → session file patterns](configuration.md#sessionfilepatterns)
  for the no-rebuild fix.

## Buckets (columns)

The default board is **Backlog · To do · In progress · Follow up · Done**. All of
it is editable:

- **+ bucket** (toolbar) adds a new bucket at the top of the first column.
- **Rename** by clicking the title and typing.
- **Delete** with the ✕ in the column header. Its cards move to Backlog.
- **Backlog is special**: it can't be deleted, and it's where unfiled and
  newly-discovered sessions land. It also hosts the
  [`+ New session` / `+ New item`](#non-claude-items) buttons.
- **Collapse/expand** with the chevron next to the title — a collapsed bucket is
  just its header bar. Persisted across restarts. A
  [stacked](#moving-and-stacking-buckets) bucket also has a **double chevron**
  (pointing down) to its left, which makes it the only bucket open in the stack:
  it collapses the other buckets in the stack and expands this one if it was
  collapsed.

Buckets aren't limited to statuses. A workflow that works well: status columns
(*In progress*, *On hold*, *Done*) alongside per-project or per-topic buckets,
stacked vertically to save width.

### The header count

Each bucket header shows `shown(total)` — e.g. `1(2)` means one card is visible
but the bucket holds two (the rest are filtered out by tag/day/search filters).
The *shown* number lights up bright green whenever the bucket has any visible
cards, so occupied buckets stand out at a glance. The total ignores view filters
(only hidden and deleted cards are excluded from it).

### Moving and stacking buckets

Drag a bucket by the **⠿ grip** in its header:

- Drop on the **left or right edge** of another column → the bucket becomes its
  own column at that position.
- Drop on the **top or bottom half** of another bucket → the buckets **stack
  vertically**, sharing one column slot. Stacked buckets share the column's
  width and split its height; each bucket's card list scrolls independently,
  and an empty stacked bucket collapses to just its header rather than
  reserving dead space.
- Drop on empty board space (gaps, below a short stack, past the last column)
  also works — a blue indicator previews where the bucket will land.
- Holding the drag against the **left or right edge of the board** scrolls it
  sideways, so a column can be moved to a slot that's off-screen when you pick
  it up.

![Follow up, dimmed, held over the top half of Waiting on others, with a blue line above Waiting on others](images/guide-bucket-stacking.png)

*A bucket mid-drag: **Follow up** is dimmed while it's carried, held over the top
half of **Waiting on others**. The blue line along the top of **Waiting on others**
shows it will land there, between it and **In progress**.*

### Resizing columns

An invisible handle sits in the gap to the right of every column (the cursor
changes over it):

- **Drag** to resize that column — from one card wide (245 px) up to the full
  width of the board.
- **Ctrl+drag** to resize *every* column proportionally.
- **Double-click** to reset to the default width; **Ctrl+double-click** resets
  all.

Widths persist. The minimum width is tuned so a card's action-button row never
clips. As a column widens, its cards stretch until another card fits beside
them, then the list splits into another lane. There is no limit on lanes; a
wide column shows more cards side by side, not wider cards.

A column is never drawn wider than the window. If you narrow the window, any
wider column shrinks to fit, and it returns to its saved width when the window
is wide enough again.

## Cards

A card in its collapsed (default) state shows:

- **Card last edited** — when *you* last touched it (moved columns or edited a
  text field). It reads `never` until you first do. Shown as
  `Mo 21/08 14:05` — dates throughout the app carry a two-letter weekday code.
  `Ctrl`+click or middle-click the stamp (it underlines while `Ctrl` is held), or
  press `T` with the card selected, to make it now without changing anything
  else — so a card you've left alone for a while, or never edited, comes back
  under the `15m` [filter](#the-day--recency-filter). `Ctrl+Z` (or the toast's
  **Undo**) puts the old stamp back. A plain click on it opens the card, like the
  rest of its body.
- **Title** — the session's title, exactly as VS Code shows it. Preference
  order: your custom rename → Claude's AI-generated title → legacy summary →
  the first user message → the session GUID.
- **Claude last timestamp** — the session's latest *real conversation activity*
  (assistant turns or genuine user prompts, not housekeeping records), shown as
  live relative text ("4 minutes ago"), then "Yesterday HH:MM", then a
  day-coded date (`We 20/08 09:15`). Hover for the full timestamp.
  In front of it, what the session is doing right now:
  - a **spinner** while Claude is working in it;
  - a **tick** (✓ in a circle) while it's open in Claude Code and Claude has
    finished its turn;
  - a **speech bubble with a "!"** while Claude is stopped in the middle of its
    turn until you answer something: a permission prompt, a question or a
    dialog. Hover it to see what it's waiting on, in Claude Code's words
    (*Needs you — Claude is waiting for you (permission prompt)*);
  - nothing when no Claude Code process has it open. The row's tooltip ends
    *Not open in Claude Code* then.

  This comes from Claude Code itself, not from the timestamp. The timestamp stands
  still through a long build, test run or sub-agent, so a session can be busy
  while its timestamp is minutes old. Hover the icon for when it started working,
  finished, or stopped to wait for you. The [Live filter](#the-live-filter)
  narrows the board to any of the four: working, finished, needs you or closed.
- **Tokens** — the session's input (↑) and output (↓) tokens. Hover for the cache
  reads and writes, the number of replies, and the output by model.
- **Status note** — your one-line description (italic placeholder when empty),
  clamped to 4 lines.
- **Tag chips**, plus a `+tag ⌄` button to add one.
- **Summary notes** — your longer notes, clamped to 4 lines as well.
- The **action row**: resume in VS Code (`</>`), the **⋯** menu (reveal the
  `.jsonl`, the scratchpad folder, copy the path and more), the branches button
  when the session committed on or created a branch, **maximise the card to the
  whole window**, and **hide the card** (crossed-out eye). See
  [Card actions](#card-actions).

**Click anywhere on the card body to open it** — the status note and summary
notes become editable textareas. Click outside the card, or press `Escape`
while no field has focus, to close it.

**Dragging:** grab a card anywhere outside a text field and drop it on another
bucket. While you hover near the top or bottom edge of a column, its list
auto-scrolls (faster the closer to the edge), so taller-than-screen columns are
fully reachable mid-drag. Hold the card against the **left or right edge of the
board** and the board scrolls sideways the same way, so a card in the first
column can be carried to one several screens away — keep holding and the columns
come to you; the further past the edge you push, the faster they arrive. (The
same applies to dragging a whole column by its ⠿ grip.) A click-drag that
*starts inside a text field* selects text instead — the card deliberately
doesn't move when you're highlighting its notes.

![An open card with its parts numbered 1 to 13, as listed below](images/guide-card-anatomy.png)

1. **Card last edited** (`never` on a card not edited yet). `Ctrl`+click or
   middle-click it, or press `T` with the card selected, to make it now.
2. **Title**. Click it to resume the session in VS Code. `Ctrl`+click or
   middle-click it to make the card `<1/>` without opening the session.
3. **Rename** (the pencil, or `F2`) and **copy title**. They brighten when you
   hover the card.
4. **Claude last timestamp**.
5. **Tokens**.
6. **Status note**. Click it to edit.
7. **Tags**. The × takes one off this card (shown while the card is open), and
   `+tag ⌄` adds one.
8. **Summary notes**. Click to edit.
9. **Resume in VS Code** (`</>`). This one shows `<1/>`: it's the session you
   resumed most recently (see [the `<n/>` badges](#the-n-badges)).
10. **⋯**, the card's menu (see [below](#the--menu)).
11. **Branches**: what this session committed on or created (see
    [Branches and worktrees](#branches-and-worktrees)).
12. **Maximise** the card to the whole window.
13. **Hide** the card.

Hover a card and small **copy buttons** appear for the title, status note and
summary notes; each copies that text to the clipboard.

### Editing notes

- **Status note** — a short "where this is at" line ("rotation fixed, check on
  staging"). Wraps and grows if you write more, up to **4 lines**; past that the
  field scrolls.
- **Summary notes** — free-form, multi-line, growing up to **4 lines** before
  it starts scrolling.
- Both fields in an open card start **read-only**: click one to edit it (the caret
  lands where you clicked), click away — or press `Escape` — and it goes back.
  Opening a card is "let me look at this", and the read-only state is the one where
  a URL in the text is a [link](#links) you can `Ctrl`+click. Drag-selecting text
  leaves the field alone, so you can still select and copy without editing.
- The cap is the same 4 lines whether the card is collapsed, open or being
  edited, so a card is the same height however you are looking at it and one
  wordy note can't stretch down the whole column. To see a long note in full —
  and rendered, if it's Markdown — [maximise the card](#the-maximised-card).
- Both save automatically as you type (350 ms debounce).
- **F3** inserts a `[dd/MM/yy HH:mm]` timestamp at the caret. **Ctrl+F3** stamps
  the *start* of the field, replacing any existing leading stamp — a quick "last
  reviewed" marker. The rewrite is deliberately the two-key one, so a stray
  single keypress can't overwrite a stamp you wanted to keep.
- **F4**, in the summary notes, puts a single `- [ ] ` checklist box at the caret
  and leaves the caret after it, ready for the words. It only works on an empty
  line; anywhere else it does nothing. See
  [Checklists in the summary notes](#checklists-in-the-summary-notes).
- **Ctrl+B**, **Ctrl+I**, **Ctrl+U**, **Ctrl+Shift+X** and **Ctrl+E**, in the
  summary notes, make the selected text bold, italic, underlined, struck through
  or code. They also work on text you've highlighted in the read-only notes, without
  opening the editor. A card shows its notes as plain text, so what you'll see there
  is the Markdown marks going in. See
  [Formatting the summary notes](#formatting-the-summary-notes).
- **Escape** leaves the field (nothing is lost — edits were already saved as
  you typed).
- **Tab** moves on to the next control, as it does anywhere else. In the
  [maximised card](#the-maximised-card) it types a tab instead.
- **Pictures** — paste a screenshot into the summary notes, or drop image files
  on them. See [Pictures in the summary notes](#pictures-in-the-summary-notes).

While you're typing in a card, board refreshes are held back so the list never
reshuffles under you — see [Refresh](#refresh-and-the-file-watcher).

### The maximised card

The arrows-into-opposite-corners icon in the action row blows the card up to
**fill the whole window** — where a card caps each of its notes at 4 lines, this
view is for the times you want the entire summary note in front of you. It's on
every card, in the [Hidden panel](#hiding-and-deleting-cards) as well as on the
board.

The layout spends the space where it's needed:

- **Status note** — one line by default, growing to however many lines it
  actually holds (it stops at a third of the window so it can't crowd the rest).
  **Drag the divider under it** to choose how many lines show before it scrolls:
  up as far as you like, down as far as the note has text. The drag moves a whole
  line at a time. The setting applies to **every card**. Set it to five lines and
  a card with ten opens showing five, with a scroll bar, and a card with three
  shows its three. Drag again to change it, or double-click the divider to go back
  to the default. If the window is too short for both, the status note gives up
  room before the summary notes do.
  Like the summary notes, it starts **read-only**: click it to edit (the caret lands
  where you clicked), click away — or press `Escape` — and it goes back. That
  read-only state is what makes a URL in it a [link](#links) you can `Ctrl`+click.
  Unlike the summary notes it is not rendered as Markdown, only linkified: it's a
  one-line field, and rendering it would start reinterpreting the `*` and `#` in
  what you typed. The same is true of both fields on a board card — those are
  compact, and rendering them would resize the card every time you started typing.
- **Summary notes** — everything left over, which is most of the window,
  **rendered as Markdown**. It scrolls inside itself rather than pushing the panel
  around. See [Markdown in the summary notes](#markdown-in-the-summary-notes).
- **Formatting buttons** — **B**, *I*, U, S and `<>` in the top-right corner, left
  of Word wrap: bold, italic, underline, strikethrough and code for the summary
  notes. They work on text you've highlighted in the rendered notes as well as in
  the raw editor. See [Formatting the summary notes](#formatting-the-summary-notes).
- **Word wrap** — the tick box beside the close button in the top-right corner.
  It's ticked by default. Untick it and no line in the status note or the summary
  notes wraps any more: each line runs on past the edge, and the field gets a
  scroll bar to move sideways. That's handy for a pasted log, a table of figures
  or a long path. It applies to both views of the summary notes. In Preview, each
  line of the source stays on one line on screen. Like the divider, the setting
  applies to **every card**. Clicking the box doesn't take you out of a field
  you're editing.
- Title (with the same pencil and copy buttons), then one meta line reading
  **Session created** (the session's first recorded turn, carrying the year
  because it can be months back — hover it for the full stamp) followed by the
  last-edited and Claude timestamps, the tag chips, and the same action row. The
  created stamp is the one thing here the board card doesn't show; a non-Claude
  item has no transcript, so it has none. A hidden card also shows when it was
  hidden, and its row carries the same **Restore** / **Delete** icon pair a
  hidden card carries, in place of Hide.
- Three buttons the board card doesn't have room for: **Report**, which opens
  [the report](#the-report) for this session alone (closing it brings you back
  here),
  **Pull last exchange** — see
  [below](#pulling-an-exchange-into-the-summary-notes) — and **Add checklist**,
  which puts a three-item checklist in the summary notes — see
  [Checklists in the summary notes](#checklists-in-the-summary-notes).
  A non-Claude item has no transcript, so it has no **Pull last exchange**.
  The three disk actions sit in the [⋯ menu](#the--menu), same as on a card. A
  non-Claude item has none of them, and Report has its own button here, so its
  maximised card has no ⋯ button. It keeps the colours it has on the board.

Everything is live: notes save as you type, `F3` / `Ctrl+F3` stamp, `F4` adds a
checklist box, `F2` renames,
tags add and remove — all the same fields as the card, so it's the card at
another size rather than a separate editor. Board refreshes are held back the
whole time it's up.

One key works differently here. While you're editing the status note or the
summary notes, **Tab** types a tab instead of moving to the next control. This view
is where long notes get written, so you can line text up in columns, and a tab in
front of a list item nests it under the item above.

- With a selection that spans lines, **Tab** indents every selected line that has
  text on it.
- **Shift+Tab** removes one level from the start of the caret's line, or from
  every selected line. A level is one tab, or up to two spaces if there's no tab.
- **Ctrl+Z** undoes either in one step.
- **Escape** is how you leave the field from the keyboard.

Past the **Close** button the action row ends with four plain lines of text —
*Press F3 to add a timestamp when editing text*, *Ctrl+F3 stamps the start of
the field and replaces an existing stamp at the start of the field*, *F4 adds
a checklist box on an empty line of the summary notes* and *Alt+drag selects a
block of text to type, paste or delete on every line at once* — reminders, not
buttons. This is the view you read and write long notes in, so it's where those
keys are worth knowing about; see [Editing notes](#editing-notes) and
[Block selection](#block-selection-altdrag).

Close it with the button in the top-right corner, the **Close** button in the
action row, or `Escape` (press it once to leave a text field, again to close the
view). Hiding a card from here closes the view and drops you back on the board;
restoring one leaves the view up, since the card is now on the board behind it.

### Block selection (Alt+drag)

The status note and the summary notes in the maximised card do Visual Studio's
*box selection*. Hold `Alt` and drag to mark out a rectangle across several lines.
Whatever you do next happens on every line of it at once:

- **Type** to replace what's selected on each line. If the block has no width
  (you dragged straight down), the text goes in on each line at that point.
- **Backspace** / **Delete** remove what's selected. With no width, they remove
  one character beside each caret. They never remove a line break, so lines don't
  merge.
- **Ctrl+C** / **Ctrl+X** copy or cut the block, one line per row.
- **Ctrl+V** puts one line on each row if the clipboard holds as many lines as the
  block has rows, so a copied block pastes back as a block. Otherwise every row
  gets the whole clipboard.
- **F3** stamps every row.
- **Tab** types a tab on every row. **Shift+Tab** puts the block away and removes
  one level from the start of every line it covered.
- **Ctrl+Z** undoes the whole edit in one step.

`Shift`+`Alt`+arrows start a block at the caret, or stretch the current one.
`Shift`+`Alt`+click stretches it to the click. `Escape`, a plain click or any
other key puts the block away and leaves one ordinary caret where the block's
caret was. The first `Escape` only puts the block away; it doesn't leave the
field. On the status note you can start the drag on the read-only text; the field
opens for editing where you pressed.

Some differences from Visual Studio:

- The rectangle is measured on screen, not in characters. These fields use a
  proportional font, so each line takes the characters that fall inside the
  rectangle.
- A line that ends before the rectangle gets its caret at the end of the line,
  and typing there appends. No spaces are added to pad it out.
- A wrapped line counts as one row per line on screen. With **Word wrap** off,
  nothing wraps, so every line is one row. Dragging past either side of the field
  scrolls it sideways.
- A line break typed or pasted into a block ends the block.

### Markdown in the summary notes

In the maximised card the summary notes are **rendered**, not shown raw — headings,
bold, lists, tables and code come out formatted. This is the point of having the
space: a pasted document reads as a document.

Click the text to get the raw Markdown back in a textarea, with the caret on the
character you clicked and that line still under the pointer — the `**`, `#` and
link addresses appear around it, but the words you were looking at stay put. The
**Edit** switch next to the *Summary notes* label opens the textarea too, with the
caret at the start. `Escape` or the **Preview** switch returns you to the rendered
view. Editing always happens on the source — nothing rewrites what you typed, and
what's stored in `organiser.json` is exactly the text you entered. Your reading
position is carried across the switch, so the text doesn't jump.

What's supported: `#` through `######` headings, `**bold**`, `*italic*`,
`~~strikethrough~~`, `<u>underline</u>` (Markdown has no underline of its own;
this is the HTML tag most Markdown viewers accept), `` `inline code` ``, fenced code blocks, bullet and numbered
lists (including nested ones), `- [ ]` / `- [x]` checklists (see
[below](#checklists-in-the-summary-notes)), `>` blockquotes, `|` pipe tables with alignment,
`---` rules, `[text](url)` links, and `![image](…)` pictures kept in the app's own
image store (see [Pictures in the summary notes](#pictures-in-the-summary-notes)).
Anything else stays as the literal text you typed, so nothing is ever hidden by a
parse that didn't understand it.

Two deliberate choices worth knowing:

- **A single newline becomes a line break.** Documents like these tend to hard-wrap
  one sentence per line, and reflowing them into running prose would reshape
  something you didn't write.
- **Only `http`, `https` and `mailto` links become clickable** — anything else is
  left as plain text. See [Links](#links) for how you open one.

Collapsed and open cards still show plain text. A 3-line clamp and a 15-line box
aren't worth rendering headings into — but URLs in them are still live links, as
below.

### Formatting the summary notes

Select some text in the summary notes and make it **bold**, *italic*, underlined,
~~struck through~~ or code, with the buttons in the maximised card's top-right
corner or with the keys:

| Button | Key | Written as |
|---|---|---|
| **B** | `Ctrl+B` | `**bold**` |
| *I* | `Ctrl+I` | `*italic*` |
| U | `Ctrl+U` | `<u>underline</u>` — Markdown has no underline of its own |
| S | `Ctrl+Shift+X` | `~~strikethrough~~` |
| `<>` | `Ctrl+E` | `` `code` `` on one line; a ```` ``` ```` fenced block round several |

There's no single standard key for strikethrough. `Ctrl+Shift+X` is the one Slack
uses.

They work in either view of the notes:

- **In the rendered notes**, highlight the words with the mouse and press a button
  or key. The Markdown changes underneath, and the notes redraw with the same words
  still highlighted, so you can stack formats (`Ctrl+B` then `Ctrl+I`) without
  selecting again. You stay in the rendered view.
- **In the raw editor**, they act on the editor's selection, the way any editor's
  do. `Ctrl+Z` in the editor takes the change back.
- **On a card on the board**, the keys work too, in the open card's summary notes:
  highlighted in its read-only text, or selected in its editor. There are no
  buttons there, and the card shows its notes as plain text, so what you see is the
  `**` and `~~` going in.

They work on what you see, the way a word processor's buttons do, not on the
characters:

- **Press it again to take it off.** Select bold text and press `Ctrl+B`, and it
  stops being bold, wherever its `**` are. Select a few letters in the middle of a
  bold word and only those letters lose it.
- **Partly formatted joins up.** Select a sentence with one bold word in it and press
  `Ctrl+B`, and the whole sentence becomes bold. The word's own `**` are taken out so
  the two don't clash.
- **Formats nest.** Italic inside bold, underline round a link, strikethrough over a
  path: each goes where the Markdown still draws it.
- **A selection across lines** is formatted a line at a time, and a table a cell at
  a time, because Markdown's marks can't reach across either. List markers, `#`
  and checklist boxes are left out.
- **Italic takes in whole words.** The notes only read a `*` as italic at the edge
  of a word (so `2*3*4` stays a sum), so a selection that starts or ends inside a
  word is widened to the whole word.
- **Links and code are kept whole.** A web address, file path or session id is
  never split by a mark: select part of one and the format covers all of it. The
  same goes for a `` `code` `` span.
- **Nothing selected, in the editor**: the button puts an empty pair of marks at the
  caret, ready to type into. Pressed again straight away, it takes them back out.
  The code button on an empty line starts a fenced block instead, with the caret on
  the empty line inside it.

Code is the odd one out, because nothing inside code can be formatted:

- On one line it makes an inline `` `code` `` span. Across lines it puts the lines
  in a fenced block. A block made inside a `>` quote stays inside the quote.
- Highlight text inside a fenced block and press it to take the block away. The
  fences go and the lines inside become ordinary notes again.
- Bold, italic and the rest come off whatever code takes in. Code inside bold stays
  bold: ``**`like this`**``.
- It won't go round a `[label](url)` link, which would show up as its Markdown.
  Select the words around the link instead, or the words inside its label.
- Bold, italic, underline and strikethrough don't go *inside* a fenced block,
  where their marks would show as they are. The status line says why.

Formatting from the rendered notes or a card's read-only text goes on the board's
[undo](#undo) history, so `Ctrl+Z` takes it back there too.

### Checklists in the summary notes

A list item that starts with `[ ]` or `[x]` is a checklist item, and in the
maximised card it's drawn as a checkbox where the bullet would be:

```markdown
- [x] Write the release notes
- [ ] Submit for review
```

**Click a box to tick or untick it.** The change goes straight into the notes (the
`[ ]` becomes `[x]`, or back), and you stay in the rendered view. A tick also stamps
the end of the item with when you did it:

```markdown
- [x] Write the release notes [Completed: 30/09/26 17:14]
```

Untick it and the stamp comes off again. Tick an item that already ends in a
`[Completed: …]` stamp (one left on an open box by a hand edit, say) and the old
stamp is replaced with the current time, never doubled. Clicking the item's
text still opens the editor, as it does anywhere else in the notes. Numbered items
(`1. [ ] …`) and items inside a `>` quote work the same way. Only the maximised card's
notes let you tick boxes. The [report](#the-report) shows a checklist in Claude's
reply with boxes you can't change. With a box ticked, `Escape` still closes the
card: a checkbox isn't a text field, so there's nothing to leave first.

A card with a checklist in its summary notes wears a **checklist badge** in front of
its title, after any [fork badges](#fork-family-badges). It's there on the board,
in the Hidden panel and in the maximised card:

- **Empty blue box**: at least one box is still unticked.
- **Ticked green box**: every box is ticked.

**Hover the badge** to see every item. The list appears in a fraction of a second
and stays for as long as the pointer is on the badge, like the tooltips in the
[branches report](#the-branches-report). It starts with a count (*Checklist: 2 of 4
done*), then shows each list in turn with its items ticked (☑️) or not (⬜), nested
items indented under their parent and any `[Completed: …]` stamps included. It ends
with *Click the mouse button to edit the checklist*, which is the popup below. A very
long run of checklists stops at 40 items in the tooltip and says how many more there
are.

**Click the badge** to open the same checklists in a popup, with boxes you can tick.
You don't need to open the card first, and it works from the board, the Hidden panel
or the maximised card. Click an item's box or its words to tick or untick it. Any
[link](#links), [file path](#file-paths) or [session id](#session-ids) in an item
works here as it does anywhere else: hold `Ctrl` to see them light up, and Ctrl+click
one to open it. A plain click on a link ticks the box, the same as a click on the
rest of the item's words. The change goes straight into the summary notes, with the
same `[Completed: …]` stamp.
The count at the top of the popup, the item's words and the badge update as you go,
and the popup stays open for the next one. While it's open, hovering a badge doesn't
bring the hover list up over it, since the popup already shows the same items. It
closes the way the ⋯ menu does: click anywhere else, press `Escape`, scroll, or click
the badge again. Then the card behind it catches up: its notes on the board show the
new ticks, and if the [checklist filter](#the-checklist-filter) no longer lets it
show, it [stays, dashed, until you click away from it](#when-an-edit-takes-a-card-out-of-the-filters).
If the maximised card is open on that card, its rendered notes (or its
editor, in **Edit**) follow each tick as you make it.

Boxes inside a code block aren't checklist items: they get no badge and don't count.
To narrow the board to one badge or the other, use the
[checklist filter](#the-checklist-filter).

**Add checklist**, in the maximised card's action row, writes three `- [ ] Item n`
lines for you. Where they go depends on the mode the notes are in:

- **Preview**: at the top of the notes, with a `---` rule between the checklist and
  what was already there. If the notes already start with a rule (a
  [pulled exchange](#pulling-an-exchange-into-the-summary-notes) does), no second
  rule is added.
- **Edit**: at the caret, on lines of its own, as if you had pasted it. `Ctrl`+`Z`
  takes it back out. *Item 1* is left selected, so you can type the first item
  straight over it.

To add one box at a time, press **F4** while you're editing the summary notes, in
an open card or the maximised card's **Edit** view. It puts `- [ ] ` at the caret
and leaves the caret after the space, so you can type the item straight away.
`Ctrl`+`Z` takes it back out.

- It only works on an **empty line**. On a line that already has something on it,
  or with text selected, F4 does nothing.
- A line with only spaces on it counts as empty. The spaces stay, so you can indent
  first to nest the new item under the one above it.
- F4 doesn't work in the status note. It isn't rendered as Markdown, so a box there
  would never be drawn.

### Pictures in the summary notes

Paste a picture into the summary notes, or drop an image file on them, and it's
saved beside your board and shown in the notes — the way an issue tracker or a
code-review site handles a pasted screenshot.

- **Paste** — `Ctrl`+`V` in either notes editor (an open card's, or the maximised
  card's **Edit** view) with a screenshot or a copied image on the clipboard.
- **Drop** — drag image files from Explorer onto an open card's summary notes, or
  anywhere on the maximised card's notes panel. The field gets a dashed outline
  when it will take them. Nothing else on the board takes a dropped file: the
  pointer shows "no drop" everywhere else. Any other kind of file you drop goes in
  as a link to it — see [Other files dropped on the
  notes](#other-files-dropped-on-the-notes).

Where it goes: at the caret if you're editing, otherwise at the end of the notes on
a line of its own — so a drop on the maximised card's **Preview** shows the picture
straight away.

While it saves, a placeholder — `![Saving image…](…)` — holds its place and you can
carry on typing; if the save takes long enough to notice, the pointer turns to the
arrow-with-spinner. Then the placeholder becomes a reference like
`![image](file:///C:/Users/…/Images/<card>/<hash>.png)` (a dropped file keeps its
name as the text in the brackets). Delete the placeholder before it's done and the
picture is left out.

The picture shows in the maximised card's **Preview** as a thumbnail — click it to
see it full size, `Ctrl`+click to show the file in Explorer, the same as [a
screenshot from a prompt](#screenshots-you-pasted-into-a-prompt). A card on the
board shows the reference as text, with the path a `Ctrl`+click link to the file.

**Copied from a spreadsheet?** Spreadsheet apps put a picture of the cells on the
clipboard beside their text, so a paste like that asks which you meant: **Paste text** (`Enter` —
what a plain paste would have done), **Paste image**, or **Cancel**.

Good to know:

- PNG, JPEG, GIF, WebP and BMP, up to 32 MB each. A picture that's too big or
  couldn't be saved is left out, and the status line says so.
- Pictures are stored in `%AppData%\ClaudeSessionOrganiser\Images\<card>\`, each
  named after its own content, so the same picture pasted twice is stored once.
- **That file is the only copy.** A screenshot pulled from a prompt can always be
  written out again from the transcript; a pasted one can't. It's kept for as long
  as any card's notes name it — deleted and hidden cards included. Once nothing
  does, it's cleared at startup like any other image nobody has used for 60 days,
  so don't cut one out of the notes meaning to put it back next month. See
  [Configuration](configuration.md#durability-backups-and-recovery) before
  deleting or moving that folder.

### Other files dropped on the notes

Drop a PDF, a spreadsheet, a log — any file that isn't one of the pictures above —
on the summary notes the same way, and it's saved beside the pictures and put in the
notes as a link named after the file:

`[Quarterly report.pdf](file:///C:/Users/…/Images/<card>/<hash>/Quarterly%20report.pdf)`

`Ctrl`+click it — the link in the maximised card's **Preview**, or the path on a card
on the board — and Explorer opens on its folder with the file selected. Nothing is
opened from the board itself, so a dropped program or script is shown, never run.

A drop of pictures and other files together puts them all in at the same spot, each
on its own line, and the placeholder for a file names it — `[Saving
report.pdf…](…)` — until it's saved.

- Up to 32 MB each, like a picture. A file that's too big or couldn't be saved is
  left out, and the status line says why.
- It keeps its own name, in a folder of its own named after its content —
  `Images\<card>\<hash>\<name>` — so the same file dropped twice is stored once,
  and two different files that happen to share a name never overwrite each other.
  Characters Windows won't take in a name become `_`.
- It's kept on the same terms as a picture: for as long as any card's notes link to
  it, and **it's the only copy**.
- A folder can't be dropped; the status line says so. Drop the files in it instead.

### Links

URLs, file paths and session ids are clickable **wherever they appear** — in a card's status note
and summary notes on the board, in the Hidden panel, and in both fields of the
maximised card. Opening a card doesn't take them away: both its fields stay
read-only — and therefore clickable — until you click into one to type. The only
place a link isn't live is the field you're actually editing, since a textarea holds
text and nothing else.

You don't have to write them `[like this](url)`: a bare URL you typed or
pasted (`https://…`, `www.…`, `mailto:…`) is picked up on its own, trailing
sentence punctuation left out of the link. So are file paths — see
[File paths](#file-paths) below — and session ids, see
[Session ids](#session-ids).

**Ctrl+click opens one**, in your normal browser — the board itself never navigates
away. Plain click is left alone on purpose, because the text around a link is a
click target in its own right: clicking a card body opens the card, and clicking
either field of the maximised card drops you into its editor. **Hold Ctrl** and
every link on the page underlines and highlights, so you can see what a Ctrl+click
would hit before you press the button.

Only `http`, `https` and `mailto` addresses are ever opened in a browser. Any other
scheme stays as plain text — the same rule the app enforces a second time before
handing anything to Windows.

#### File paths

Local paths (`C:\tmp\report.txt`), UNC paths (`\\fileserver01\Shared\…`) and
`file:///…` URLs are clickable too, but they behave differently: `Ctrl`+click
**shows them in Explorer** rather than opening them. A file is revealed with it
highlighted in its folder, a folder is opened, and a path that no longer exists
falls back to the nearest folder above it that does.

That's deliberate, and it's the whole reason paths are allowed at all. Notes are
pasted text, and "open this path" would mean handing an arbitrary string to Windows
to run — and the thing at the end of a path can be an `.exe`, a `.ps1` or a `.lnk`.
Revealing it in Explorer shows you the item without ever running it, so the worst a
bad paste can do is open a window somewhere odd.

**Paths with spaces** work. In order of preference, a path claims its spaces when:

- it's **wrapped** in backticks, quotes or brackets — which is how a pasted response
  writes one (``file created at `C:\tmp\Alice export\report.csv` ``);
- it's **on a line of its own** (`C:\tmp\Release notes - Bob 25 Aug 26`);
- the next word carries a `\` of its own, which means the path simply had a space in
  it (`see C:\tmp\a b\c.txt in a sentence`).

Otherwise a path in the middle of a sentence stops at the first space. If one comes
out short, wrap it in backticks or give it its own line.

A path or URL inside **`code ticks`** — inline or in a fenced block — is clickable
too. A pasted Claude response usually writes them that way, and being in backticks
is no reason to stop being the thing you want to open.

#### Session ids

A session id written in a note is the third kind of link, and it goes nowhere on
disk or on the web: `Ctrl`+click **puts it in the [search box](#the-search-box)**,
so the board narrows to that session. Both forms are picked up — a whole GUID
(`4f2a91c7-3b6e-4d0a-9e51-7c8d2b6a0f13`) and the short id on its own
(`4f2a91c7`) — and either way it's the **short id** that lands in the box. That's
what the fork-family and branch searches fill in, and it's the form a note or a
branch name normally references a session by, so the search finds the session
*and* everything pointing at it rather than only the one card.

This is how a note that names another session becomes a way of getting there —
write the id, and it's a link. The ⋯ menu's
[**Copy ID**](#the--menu) is the other half: it copies the short id ready to
paste into whatever note you're writing, and **Copy ID and Title** copies it with
the session's name after it, which still leaves the id clickable.

Hold `Ctrl` and point at an id, and **the card it names gets a thick yellow
border** — wherever it is on screen, the board or the [Hidden
panel](#hiding-and-deleting-cards) — so you can see which card it is before you click. Let
go of `Ctrl` or move off the id and the border goes back to normal. If nothing
lights up, the card isn't on screen: the filters have it out, or it isn't a
session this board knows.

An id that matches nothing just empties the board, like any other search that
found nothing — there's no check that an id is real, so an 8-character run of hex
that happens to be a word (`deadbeef`) is a link too. Clear the box with the × to
come back.

An id **inside** a URL or a `.jsonl` path stays part of that link — the path or
URL starts first and claims it, so `Ctrl`+clicking
`C:\…\4f2a91c7-3b6e-4d0a-9e51-7c8d2b6a0f13.jsonl` still reveals the file in
Explorer.

Clicking one from [the maximised card](#the-maximised-card) or
[the report](#the-report) closes it on the way: both sit on top of the board the
search just narrowed, and the point of the click is to see what's left.

### Pulling an exchange into the summary notes

Two buttons put a piece of a conversation into a card's summary notes, and both put
the same thing there:

- **Pull last exchange**, in the maximised card's action row, takes the newest
  exchange in that session;
- **Pull this exchange into the summary notes**, on every exchange heading in
  [the report](#the-report), takes the one you are reading — however far back it is.

That same heading carries two more actions, which put the identical block on the
**clipboard** instead of into a card:

- **Copy as Markdown** — exactly what the pull would have written, `##` and `**`
  intact, for pasting somewhere that renders Markdown (a ticket, a PR, a wiki).
- **Copy as plaintext** — the same thing with the markup taken off, for pasting
  somewhere that would show the markers instead of acting on them (an email, a
  chat box, a comment field). Headings lose their `#`, bold and code lose their
  wrappers, links keep their words, and quoted text loses its `>`; bullets keep
  their `-`, numbered lists keep their numbers, tables come out tab-separated so a
  spreadsheet or an email client makes sense of them, and fenced code keeps its
  lines. This is worked out from the *rendered* document rather than by stripping
  characters, so what you paste matches what the report showed you.

Neither copy changes the card, and both stamp the block `[Copied - …]` rather than
`[Pulled - …]`, so a block that reached a document by clipboard still says how it
got there.

An *exchange* is **your prompt and Claude's reply together**. A reply on its own
reads as the answer to a question the notes never asked, so the prompt comes with
it.

This exists because of a clipboard problem. Copying a response out of the VS Code
chat view gives you the *rendered* text — the `##` and `**` markers have already
been stripped by whatever drew it on screen, so what lands in the field is flat
prose that no renderer can rescue. The session's `.jsonl` still holds the original,
markers and all, and the app already knows where that file is. So the button skips
the clipboard entirely and takes the source.

What lands in the notes:

```markdown
**[Pulled - 04/09 16:57] Claude exchange · Fr 04/09 14:59**

**You asked**

> Add these columns:
> Upload_Count
> Failed (%)

**Claude replied**

Added. `C:\build\upload-stats\Upload_Stats_2026-09-04.csv` …
```

The prompt is quoted; the reply goes in **verbatim**, `##` and `**` intact, so it
renders as the document it was. Quoting the prompt sets it apart at a glance and
keeps any Markdown you happened to type inside the quote rather than loose in the
notes — a `#` you pasted still makes a heading, but one *within* the quote, where it
can't reshape the document around it.

- The heading carries **two times, and they answer different questions**:
  `[Pulled - dd/MM/yy HH:mm]` is when you pressed the button, and the one after
  `Claude exchange ·` is **when the exchange happened** — the same time the
  report's heading showed, so a block in the notes can be traced back to the
  heading you pulled it from. An exchange with no usable timestamp (rare) just
  omits the second one.
- It goes in **at the top**, between a `---` rule above and one below, so the
  newest thing you pulled is the first thing you read. **Nothing you wrote is
  overwritten**, and pulling twice stacks them newest-first — so you can build a
  card's notes up out of several exchanges, in whatever order you pull them, and
  the exchange times keep them straight however you ordered them. When the notes
  already open with a rule (the top of the block you pulled last time), that rule
  serves as the new block's closing one rather than a second being written, so
  the rules never double up.
- A *reply* is every assistant turn that followed the prompt, joined together, so
  a reply Claude broke across several turns (speak, run a tool, speak again)
  arrives whole. Turns where it only ran tools contribute nothing, so you get what
  it *said*.
- Prompts are capped at 20,000 characters and replies at 100,000 (the notes live in
  `organiser.json`, which is read whole at startup). The result line tells you if
  that happened.
- Non-Claude items have no transcript, so they don't get the button.

Both buttons report what landed on a result line — above the action row in the
maximised card, in the footer in the report — and the report's button also says so
on itself for a moment, since the notes it wrote into aren't on screen.

The maximised card's button reads the transcript when you press it. The report's
does not: that section already holds the text, so the pull is instant.

### Renaming a session

Press **F2** (with the card open) or click the **pencil** button on any card.
Enter saves, Escape cancels, clicking away saves.

This is the one write the app ever makes to a session file: it appends a
`custom-title` record to the session's `.jsonl` — the *same mechanism the Claude
Code VS Code extension uses* — so the new name shows up in VS Code's session list
too. Nothing existing in the file is modified; the record is appended, and the
last one wins. Non-Claude items have no file, so their titles live in
`organiser.json` instead.

### Card actions

| Button | Action |
|---|---|
| `</>` (or clicking the title) | Resume this session in VS Code. `Ctrl`+click or middle-click (press the mouse wheel) either one to skip the card instead: it becomes `<1/>`, as if you had resumed it, but VS Code isn't opened — so a card you aren't picking up yet stops being the oldest badge showing. Hovering the title also shows the session's full id (GUID) in the tooltip. See [VS Code Integration](vscode-integration.md). |
| **⋯** | The card's menu — see below. |
| Folder-with-a-branch icon | The branches this session **committed on or created**, and in which tree — see [Branches and worktrees](#branches-and-worktrees). Only on cards whose session did one of those. |
| Maximise icon | Open the card full-window, with the summary notes rendered as Markdown — see [The maximised card](#the-maximised-card). |
| Crossed-out eye icon | Tuck the card away into the [Hidden panel](#hiding-and-deleting-cards) — the same icon the toolbar uses to open that panel. |
| Box-with-an-up-arrow icon | **Restore** — put a hidden card back on the board. Only on a card in the Hidden panel (and in the maximised view of one), where it replaces the crossed-out eye. |
| Bin icon | **Delete** (with confirmation) — flag the card as deleted in `organiser.json`. Nothing leaves the disk. Same placement as Restore. |

#### The ⋯ menu

The row was filling up, so the actions about *where the session lives on disk*
sit behind one button. The same menu appears on a board card, on a card in the
[Hidden panel](#hiding-and-deleting-cards), and in
[the maximised card](#the-maximised-card).

| Item | Action |
|---|---|
| **Report on this session** | Open [the report](#the-report) for this one session — its status note, tags and the tail of the conversation, already unfolded. Everything else on the board is left out. |
| **Reveal .jsonl in Explorer** | Open Explorer with this session's `.jsonl` pre-selected. |
| **Open the scratchpad folder** | The per-session temp workspace Claude Code keeps under `%LOCALAPPDATA%\Temp\claude\<project>\<session-id>\scratchpad`. If the session never wrote a scratchpad, the nearest existing parent opens instead. |
| **Copy the .jsonl path** | Copy the full path of the `.jsonl` to the clipboard. |
| **Copy ID** | Copy the session's **short id** — the first segment of its GUID, `4f2a91c7` out of `4f2a91c7-3b6e-4d0a-9e51-7c8d2b6a0f13`. The menu item shows it, e.g. **Copy ID (4f2a91c7)**. That's the id a [branch row](#branches-and-worktrees) hands you and the id the [search box](#the-search-box) matches on, so it's the form worth pasting into a note or a branch name. |
| **Copy ID and Title** | The same id with the session's name after it — `4f2a91c7 - Fix sideways thumbnails for phone photos` — for a note or a commit message that has to say *which* session it means to someone reading it later. The id half is still a [link](#session-ids) once pasted into a note. An untitled session copies as the bare id. |
| **Copy ID, Title and .jsonl path** | The same again with the full path of the `.jsonl` in brackets after it — `4f2a91c7 - Fix sideways thumbnails for phone photos (C:\Users\you\.claude\projects\C--build\4f2a91c7-3b6e-4d0a-9e51-7c8d2b6a0f13.jsonl)` — so whoever reads it can go straight to the transcript. A path with a space (or another character a command line would trip over, such as `&` or a bracket) is wrapped in double quotes: `4f2a91c7 - Fix sideways thumbnails for phone photos ("C:\Users\Some One\.claude\projects\C--build\4f2a91c7-….jsonl")`. |
| **Fork this session (Claude CLI method)** | Clone the session so the copy can head down a different path while the original keeps its own history. A modal dialog asks for the fork's first prompt (multi-line — `Enter` makes a new line, `Ctrl+Enter` forks, `Esc` cancels), then a terminal window opens running `claude --resume <id> --fork-session`, attached to the fork, in the session's own working directory. With a prompt the fork's card lands on the board within seconds; left empty, the card waits for the first thing typed into the terminal — Claude Code writes a session's `.jsonl` (fork or not) only on its first message. The new card carries the original card's column, tags and notes with a stamped `[dd/MM/yy HH:mm] Forked from '…'` line on top of the summary notes. Needs the Claude CLI — a standalone install on `PATH`, or the copy bundled with the Claude Code VS Code extension (found automatically). |
| **Fork this session (copy method)** | The same clone, made by copying the session's files on disk instead of running the CLI — no dialog, no terminal, and the fork's card appears immediately. The transcript is copied under a fresh session id (with its internal id references rewritten), along with the session's sidecar folder (subagent transcripts, tool results) and its scratchpad workspace. The new card carries the same inherited details and stamped `Forked from` note as the CLI method; resume the fork from its card whenever you're ready. |
| **Find all parent/children** | Only offered when the session is part of a **fork family** (it was forked, or forks were made from it). Fills the [search box](#the-search-box) with every family member's short session id joined by `\|` — e.g. `123e4567\|456a1234\|731b7789` — which is an OR search, so the board narrows to exactly the family: this session, its parents and its forks. Edit or × the search box to widen out again. |

#### Fork family badges

Forking links the two cards (the fork's card records which session it came
from), and related cards wear small badges in front of the title:

- **⑂ splitting downward** — *parent*: forks were made from this session. The
  tooltip counts them.
- **↳ corner arrow** — *child*: this session is a fork. The tooltip names the
  session it was forked from.

A session forked from one session and then forked again wears both. Clicking
either badge runs the same family search as **Find all parent/children**. The
link is recorded at fork time, so forks made in versions before it existed
aren't badged — only their stamped `Forked from '…'` summary-note line remembers
them.

A non-Claude item has no file on disk, so its menu offers only the report. The
menu closes on a click elsewhere, on `Escape`, or if the board scrolls underneath
it. In the maximised card the report is a labelled **Report** button instead, so
the menu there holds just the disk actions and **Fork**.

#### Branches and worktrees

The button between **⋯** and the maximise icon — a folder with a branch on it —
says what the session **worked on**: one row per branch it committed on **or
created**, per git tree it did so in. Those two acts are the only things that
earn a row — working in a folder while a branch happened to be checked out isn't
a claim on the branch — and a session that did neither anywhere (an
investigation) doesn't get the button at all. The branch leads the row, because
the branch is
what a card is *for*; the **clone** it belongs to sits on the right, and the
tree *inside* that clone the commits actually landed in goes on a second line
under the branch — the worktree by name, or the plain statement that this one
isn't a worktree — followed by **when the branch was opened**, in your local
time (`Dd DD/MM HH:MM`, gaining the year once it isn't this one). **Newest branch first**, across every tree the card names:

| Row | Branch line | Under it | On the right |
|---|---|---|---|
| A worktree | `fix/api-412-thumbnail-rotation-for-phone-photos (1)` | `worktree: api-412 · cut Th 04/09 09:41` | `MyApp.Api` |
| A clone | `main (3)` | `not a worktree — the main clone · last commit Mo 01/09 12:15` | `MyApp.Api` |
| Made, not yet committed | `feature/api-418-upload-retry-with-backoff (1)` | `worktree: upload-retry · cut Th 10/09 16:20 · created here, no commits yet` | `MyApp.Api` |

**`cut` is the branch's own birthday; `last commit` is a fallback.** A branch
created here — `git switch -c`, `checkout -b`, `worktree add -b` — leaves a
`branch: Created from …` line in its reflog, and its date is what the row shows
and what the list sorts by, whoever created it: a branch a colleague cut and this
session committed on has the same age either way. A branch that arrived from the
remote never had that line written locally, and neither does `main`, so those
rows show **this session's last commit on the branch there** instead, labelled as
such. A row with neither — a branch whose reflog was pruned, or that left with
its worktree — carries no date and sorts to the **bottom** rather than pretending
to be new or old. The hover tooltip gives the full timestamp, to the second, and
says which of the two it is.

The right-hand cell names the **repository**, not the folder: a worktree's own
folder name isn't the repository's, so naming the clone there is what lets two
rows from the same repo agree on the repo, whichever tree the work happened in
— and it's why the worktree gets its own line rather than being left to stand in
for the repo. A worktree so long gone that the board never resolved its clone
(**Removed worktrees keep their history**, below) has nothing but its own name to
show, so that's what appears on the right.

The green bracketed number is **how many sessions worked that branch in that
tree** — `(1)` means this card's session is the only one. A session that worked
several branches in one tree gets a row for each. The button's
tooltip names the top row, so the common case needs no click at all; a `+2` next
to the icon means the list holds three rows.

**Creating a branch counts, before any commit exists.** Cutting
`feature/api-418-…` — or adding a worktree to hold it — is the act that says what
the work *is*, and a worktree opened on a fresh ticket routinely carries a whole
sitting's work before its first commit. Such a row says `created here, no commits
yet` under the branch and drops the green from its count, so it can never be
misread as "this session changed the branch". It becomes an ordinary committed
row the moment you commit. A branch both created and committed on appears **once**,
as committed — the stronger and later statement.

This is also why `main` is never claimed by creation: the board only accepts
git's `branch: Created from …` reflog record, which a clone or a fetch of an
existing branch never writes.

**Clicking a row narrows the board to exactly those committers**, the same way
[Find all parent/children](#the--menu) narrows to a fork family: it fills the
[search box](#the-search-box) with their short ids joined by `|`, so the count
and the click always agree. Edit or × the search box to widen out again.

The **⋯ at the right of each row** opens that branch's own submenu. It leads with
a **Back** row, then repeats the branch exactly as the list drew it — branch,
worktree-or-not and its date underneath, clone on the right — so a row reads the same either
side of the ⋯ and you never have to go back to check which tree you picked.
Under that:

- **Reveal … in Explorer** — the tree the branch was worked in, named as the
  folder it will open (absent for a tree no longer on disk).
- **Copy path to clipboard** / **Copy branch name to clipboard**.
- **Find PR for this branch in Azure DevOps** — opens a console window that
  resolves the tree's `origin` remote and queries for pull requests whose
  **source branch** matches, across **every status** — so a completed PR is
  found even after its branch was deleted, because the PR record keeps the ref
  it was raised from. Each hit is printed with its link; a single hit opens
  straight in the browser. When **no PR exists**, it falls back down a
  verified chain: the **branch itself** (the repo's files view at that branch)
  when it still exists on the server — unless it's the repo's *default* branch,
  whose files view says nothing about this session's work — then the
  **session's latest commit on the branch** (so work pushed straight to `main`
  lands on the commit) — checked against the server first, because the reflog
  records the *local* sha and a `pull --rebase` rewrites those (an unverified
  sha would open a broken page) — then the repo's PR list when nothing else
  resolves. The console says which step it took and why. Needs
  the Azure CLI (`az`, with the `azure-devops` extension and a login); without
  it the console says so and opens the repo's pull-request page instead.

Three things are worth knowing about where the rows come from:

- **Commits are dated against the tree's own history.** Each tree's reflog
  records every checkout and every commit with a timestamp, so the board knows
  which branch each commit landed on — even in a long-lived clone that switches
  branches constantly — and which session's activity it landed inside. That's
  what separates the session that *changed* a branch from the five others that
  happened to run something in the same clone while the branch was checked out.
- **Investigations have no rows on purpose.** A session that only read code,
  ran scripts, or grepped around changed nothing, whatever branch was checked
  out at the time — so it makes no branch claims. Find those cards by title,
  notes, tags, or the repo's name (tree names stay searchable for every session
  that worked in them).
- **Removed worktrees keep their history.** A pruned worktree can't be
  interrogated — nothing on disk remembers what it held. So the board writes
  down each tree's checkouts and commits while it can still read them (git
  prunes reflog entries after ~90 days), and keeps them after
  `git worktree remove`. Commits witnessed once are never forgotten.

### The `<n/>` badges

The `</>` button remembers your resume history: the most recently resumed
session shows `<1/>`, the one before `<2/>`, and so on. The history is persisted
and remembers up to 99 sessions, and every one of them is numbered, whatever the
[Recent filter](#the-recent-filter) sizes are and whether the filter is on. A
session you have never resumed, or one further back than 99, shows the plain
`</>` icon. Resuming a session moves it back to `<1/>` and demotes the rest.

A session you **start while the board is open** — with **New session**, or
straight from VS Code or the CLI — takes `<1/>` by itself as soon as its first
prompt lands, as though you had resumed it from here; there's no need to click
its `</>` first. It counts from the first prompt, not from when the file turns
up, so a folder you add to the scan, or an old file that reappears, doesn't
reshuffle the history. A fork doesn't take a badge this way (it's a copy of
work already on the board), and neither does a session started while the board
was closed.

The **highest badge currently on screen** is coloured — bright yellow in dark
mode, deep red in light mode — so the session you've left alone the longest is
findable without scanning every column. The **card's title** and the **title of
the bucket holding it** take the same colour, so you can tell which column to look
in at a glance. (When the card carrying it is in the open Hidden panel, no bucket
title is coloured.)

The `<1/>` card works the same way in blue: its title is blue, and so is the
title of the bucket holding it, while it's on screen. A bucket holding both the
oldest badge and `<1/>` takes the yellow (red in light mode). With the
[parked filter](#the-parked-filter) showing only parked cards, the blue goes to
the smallest badge showing instead, which is the most recently resumed of those
cards. Its badge number turns blue too.

It tracks what you can actually see, not the whole history. A card is in the
running only if it's drawn, so the highlight skips:

- cards filtered out by a tag, day, type, Recent or search filter — a hidden
  `<8/>` cedes the colour to a showing `<7/>`;
- cards in a [collapsed bucket](#buckets-columns) — the column is just a header
  bar, so it draws no cards. Collapse the bucket holding the oldest badge and the
  colour moves to the next one visible; expand it again and it moves back;
- hidden cards, unless the [Hidden panel](#hiding-and-deleting-cards) is open.
  While it is, the panel's cards count as on screen and can take the highlight off
  the board — closing it hands the colour back.

It also skips any card you've [parked](#parking-a-card-out-of-the-highlight) by
right-clicking one of its tags.

With a single card showing, that card carries it (which is why the colour beats
the blue `<1/>` styling, on the badge and on the card's title).

### Parking a card out of the highlight

Working round the board by always resuming the coloured badge stalls on a card
that's waiting on someone else. It's the least recently resumed, so the colour
keeps coming back to it. **Right-click one of its tags** (`Amy`, `WaitingOn`…)
to park it. The chip fills with the badge colour (yellow in dark mode, red in
light mode) and the card drops out of the running. The badge colour, and the
column-title tint that goes with it, moves to the least recently resumed of the
*other* cards on screen. Right-click the chip again to unpark it.

- Park as many cards as you like, and as many tags on a card as you like. One
  parked tag is enough to take a card out.
- It works wherever a card's tags are drawn: the board, the Hidden panel and the
  maximised card.
- The card keeps its `<n/>` number, and the badge's tooltip says it's parked.
- The card also drops out of the **oldest *Claude last timestamp*** tint (the
  same yellow or red). That colour moves to the oldest timestamp among the
  *other* cards on screen. The blue for the newest timestamp still counts a
  parked card.
- Parking isn't an edit. **Card last edited** doesn't change, and `Ctrl+Z`
  doesn't undo it (right-click again instead). It is saved, so a parked card
  stays parked across restarts until you unpark it.
- It follows the tag. Renaming the tag, or merging it into another, keeps it
  parked. Removing the tag from the card unparks it.
- If every card on screen with a badge is parked, no badge is coloured. The
  exception is the parked filter set to show only parked cards (below).
- The [parked filter](#the-parked-filter) on the toolbar shows only the parked
  cards, or takes them off the board altogether. While it shows only the parked
  cards, parking doesn't take a card out of the colours. Every card showing is
  parked, so the yellow (red in light mode) and the blue go to the oldest and
  newest of them, on the badges, the timestamps and the titles alike.

## Non-Claude items

`+ New item` (top of Backlog, next to `+ New session`) creates a **free-form
card** not backed by any session — for reminders, follow-ups, and tasks that
belong on the same board ("chase finance sign-off") but have no transcript.

A new item always appears, whatever the board is filtered on — even with the
[Type filter](#the-type-filter) on **S**, a search it doesn't match, or a tag
filter. If the filters leave it out it has a **dashed outline** round it, and it
stays on the board until you change a filter; then it follows the new filters like
any other card. Clicking away from it doesn't drop it, so you can make several in a
row. Hiding or deleting it ends the hold too.

Non-Claude items:

- render visibly different (grey in the light theme, near-black in the dark one,
  with a dashed border), maximised as well as on the board, and say
  **NON-Claude item** where a session card shows its Claude timestamp;
- have no VS Code / Explorer / scratchpad / copy-path actions;
- carry a `Convert` button that turns them into a real session (below);
- support everything else — buckets, tags, notes, hide, rename (F2), sort;
- live entirely in `organiser.json` and survive refreshes.

The status bar counts them separately: `43 sessions / 12 items`. To see one kind
on its own, use the toolbar's [Type filter](#the-type-filter) — **I** for items,
**S** for Claude sessions.

### Converting an item into a session

An item that turns out to be real work can become a Claude session in place.
Press **`Convert`** on the card and the board opens a blank Claude session in
VS Code — exactly what `+ New session` does — but instead of a new card
appearing in Backlog, *this* card becomes that session.

It happens in two steps, because a new session doesn't exist anywhere until you
send its first prompt:

1. **Convert** opens the blank session and the card starts **waiting** — it
   keeps its column, tags, notes and position, but its border turns blue and it
   reads *Waiting for the new session…* instead of *NON-Claude item*.
2. When you send that first prompt, Claude writes the session's `.jsonl` into
   the watched folder. The board sees a session it has never seen before, and
   the waiting card **becomes it**: column, tags, status note, summary notes and
   manual order all move across, the item disappears, and the item's title is
   applied to the session (the same rename mechanism as F2), so the board reads
   the same before and after. The new session also jumps to `<1/>` in the
   [resume history](#the-n-badges).

Things worth knowing:

- **`Cancel`** (the same button while waiting) stops the wait and leaves the
  card as an ordinary item. Nothing on disk is touched either way.
- The session has to be started **under the sessions folder this board
  watches**. If VS Code opens a different project, its `.jsonl` lands in a
  different folder, the board never sees it, and the card keeps waiting.
- A card only ever adopts a session that appeared **after** you pressed
  Convert and that carries no card of its own, so a conversion can't hijack
  an existing session or overwrite anyone's notes.
- Convert from an **open or maximised card** and you can stay on it: it turns
  into the session in front of you, even though an open card otherwise holds
  the board's refreshes. If you're typing in one of its fields at that moment,
  it waits until you click out of the field.
- Convert two items and the conversions are honoured **in the order you
  started them**.
- A wait that goes unanswered for **12 hours** expires — the card quietly
  goes back to being a plain item rather than adopting some unrelated session
  you start days later.

## Tags

Tags are free-text labels, zero or more per card, with a global tag bar above the
board.

- **Add one to a card** with the `+tag ⌄` button on its chips row. One click
  turns it into a field with the cursor already in it and the list of existing
  tags open underneath — see [the tag combo](#the-tag-combo) below.
- **Create** a tag without attaching it to anything: the tag bar's `+ new tag`
  box (Enter).
- **Remove from one card** with the × on the chip (visible while the card is
  open).
- **Park on one card**: right-click the chip on the card. It turns the badge
  colour and the card stops taking the coloured `<n/>` badge. Right-click again
  to unpark (see [Parking a card out of the highlight](#parking-a-card-out-of-the-highlight)).
- **Rename everywhere**: right-click a tag's chip in the tag bar.
- **Delete from the tag bar**: click the × on the tag bar chip (confirms first).
  Only the chip goes. The cards carrying the tag keep it, so it still shows on
  them and [the search box](#the-search-box) still finds them. Create the tag
  again (the `+ new tag` box, or type it in full into a card's tag combo) and the
  chip comes back, counting those cards. To take a tag off the cards as well,
  tick its chip to gather them and remove it from each card before deleting it.
- **Reorder**: drag a chip along the tag bar. A bar in the gap shows where it
  will land. The card's tag list follows the same order. `Ctrl+Z` puts a
  moved tag back.

Every tag chip is white with black text and a black border, in either theme. A
chip shows a count of how many cards carry it. The count reflects live cards; hidden cards are
included only while the Hidden panel is open. The filters outside the tag bar
narrow it too: the search box, the day and recency buttons, Recent, Type, Code,
Checklist and the project. With a search for `etien`, a chip counts only the
matching cards that carry it.

The other chips narrow the count too, and a count is always the number of cards
that ticking that chip would show:

- **AND**: ticking `Sharni` recounts every other chip as the cards carrying both
  it and `Sharni`. Tick `Paula` as well and they count the cards carrying all
  three.
- **OR**: ticking a chip doesn't change the other counts, because ticking
  another chip only adds its cards to the board.
- **Crossed chips**, in either mode: crossing `Paula` takes the cards carrying
  `Paula` out of every other chip's count, because a crossed tag hides its cards
  whatever else is ticked. The crossed chip's own count is the cards that
  ticking it instead would show.

The tagged-cards checkbox doesn't change the counts.

While any filter narrows the counts (a filter outside the tag bar, a ticked
chip with AND, or a crossed chip), the tag bar hides each chip left at 0, so it
only offers tags that would show something. A ticked or crossed chip stays
whatever its count, so you can always click it off. So does a chip whose name
contains the search text, in any case: searching `stand` keeps `Standup` on the
bar even when no card carries it. With nothing narrowing the counts, every chip
shows, including the 0s. An empty tag (applied to nothing) survives, which is
handy for pre-creating a labelling scheme.

To keep those chips in view, set **Tags at 0** in the ☰ menu to **Grey**: a chip
that would leave the bar stays where it is, greyed out, instead. Which chips that
is doesn't change, in OR or AND, and a greyed chip still works — click it to tick
it like any other. **Hide**, the default, takes them off the bar.

### The tag combo

Picking an existing tag and inventing a new one are the same gesture. `+tag ⌄`
opens a single editable field with the existing tags listed beneath it:

| Do this | What happens |
|---|---|
| **Type** | Narrows the list. Whatever you type also appears as the **last row**, marked *new tag* — that row is how a tag that doesn't exist yet gets made. |
| `Enter` | Adds the **highlighted** row. With text in the field the first row is highlighted for you, so half-typing `Ali` and pressing Enter lands on `Alice` rather than minting a near-duplicate; press `↓` past the matches to make `Ali` its own tag on purpose. With the field empty nothing is highlighted and Enter does nothing. |
| `↓` `↑` | Walk the list. |
| *Click a row* | Adds that tag. |
| `Esc` | First press folds the list away, second closes the field. The chevron reopens the list. |

The field **stays open after each tag is added**, minus the one you just used,
so tagging a card three ways costs one click and three words. Click anywhere
else on the board to finish.

The same combo appears on [the maximised card](#the-maximised-card) and on cards
in the [Hidden panel](#hiding-and-deleting-cards).

## Filters

Nine things can narrow the board: search, tags, the day filter and the Project,
Recent, Code, checklist, Type and Live filters. **They all combine (AND across features, OR
within one — or AND within the tag chips, when their switch says so)** and — apart
from the Recent and Type filters — reset when the app restarts.

![The toolbar's second row: search, Find in files, Sort, the Recent and Type switches and the Code checkbox, over the day-filter row with Today and Yesterday picked and 15m flashing green](images/guide-filters.png)

*The toolbar's filter area: the **Recent** switch (Off / 5 / 10, the default
sizes), the **Type** switch (All / I / S), the **Code** checkbox, and the day
filter. **Today** and **Yesterday** are picked (Ctrl+click adds the second), and
**15m** is flashing green, the way a button does when a card arrives in it.*

### The search box

Filters cards by **title, session id, status note, summary notes, tags, and the
worktrees and branches the session worked in** (case-insensitive substring). A
tag deleted from the tag bar is still searched: its cards keep it. A
partial GUID works — paste `a7c3e5d1` from a commit-attribution report and the
board narrows to that session. `Ctrl+S` focuses it; the × clears it. This
searches card metadata — to search *inside* the transcripts, use
[Find in files](#find-in-files). To see a card's session id, hover its title —
the tooltip shows the full GUID, and the ⋯ menu's [**Copy ID**](#the--menu)
copies its short form.

An id already written in a note doesn't need pasting at all: `Ctrl`+click it and
it lands here — see [Session ids](#session-ids).

Typing a ticket number is usually enough to pull a workstream together:
`api-412` matches the worktree of that name **and** any branch carrying the
number. Branch names match in full or in part — `fix/` narrows to fix branches,
`feature/api-415` to that one — and match **only the sessions that committed
on or created them**; tree names match every session that worked in the tree,
claim or no claim, so investigations stay findable by repo. Tree *paths* are not searched, on
purpose: every tree on a board shares most of its path, so `build` would match
everything and narrow nothing.

The precise version of the same question is a click: the
[branch/worktree button](#branches-and-worktrees) lists a card's branches, and
clicking one fills this box with the exact set of sessions that committed on or
created that branch in that tree rather than a substring that could also catch a
card merely mentioning it.

A `|` makes the query an **OR** of its parts: `123e4567|456a1234` shows every
card matching either term (spaces around the pipes are fine). This is what the
⋯ menu's [**Find all parent/children**](#fork-family-badges) fills in to show a
whole fork family at once, and it works hand-typed too — `bugfix|hotfix` shows
both workstreams together. A query with no pipe behaves exactly as it always
has.

### Tag filters

Every tag-bar chip carries its own **tri-state checkbox**. Clicking anywhere on
the chip except its × cycles it:

1. *off* (`☐`) — no effect;
2. *include* (`✓`) — only cards carrying that tag;
3. *exclude* (`✕`, chip dimmed and its name struck through) — hide every card
   carrying that tag.

Included chips combine the way the small **OR / AND** switch beside the "Tags:"
label says:

- **OR** (the default) — a card carrying *any* of the ticked tags shows. Tick
  `Blocked` and `Alice` and you see everything that's blocked, plus everything
  of Alice's.
- **AND** — only a card carrying *every* ticked tag shows. The same two chips
  now find just Alice's blocked cards.

An excluded chip **wins outright** either way, so a card carrying both an
included and an excluded tag stays hidden. With one chip ticked (or none) the
switch makes no difference. It is remembered between runs, like the Recent and
Type filters, because it's a way of reading the chips rather than a filter in
itself — which is also why **Clear filters** leaves it where it is (see below).

The small **tri-state checkbox** in front of the "Tags:" label works the same way
for tagging in general:

1. *off* (indeterminate) — no effect;
2. *checked* — only cards with at least one tag;
3. *unchecked* — only cards with **no** tags.

A tag deleted from the tag bar still counts here, because the card still
carries it.

### The day / recency filter

The **Filter:** row quick-filters cards by *when they last changed*. A card's
reference time is the **newer** of its two stamps — "card last edited" vs
"Claude last timestamp" — so each card lands in exactly one window.

- **Recency bands** — `15m 30m 1h 2h 3h 4h 4h+`: disjoint "how long ago"
  windows (e.g. `2h` = 1–2 hours ago). `4h+` reaches back only to midnight, so
  it never overlaps Yesterday.
- **Calendar days** — `Today`, `Yesterday`, then the preceding week by weekday
  name (older ones prefixed "Last "), nine days back.
- **Older** — everything before that.
- **All** — filter off. Its count is the **grand total**: every card the other
  filters leave on the board. Because the calendar days and **Older** between them
  cover the whole timeline, it normally equals `Today + Yesterday + … + Older`; it
  reads higher only when a card has neither timestamp, so it belongs to no window
  at all. The recency bands are *not* part of that sum — they re-slice today's
  cards rather than adding new ones. While any window is selected it reads
  **(shown/total)** — e.g. `All (1/36)` — where *shown* is how many cards the
  selected windows let through and *total* is that same grand total. With several
  windows selected, a card in two of them (say `15m` and `Today`) counts once.

Each button shows a live count of the cards it would show. Click = select just
that window; **Ctrl+click** toggles windows in/out; **Shift+click** selects a
range. Counts re-evaluate every 10 seconds as cards age from one band into the
next, and when a count changes the button **flashes green** (gained a card) or
**red** (lost one) — so when you move a card and it vanishes from your filtered
view, the flash shows where it went.

### The Project filter

Shown only while more than one sessions folder is watched: **All**, then one
button per folder named after the folder — the Claude Code project. Pick one to
see just that project's sessions; non-Claude items stay on the board, since they
belong to no folder. Runtime-only, like the tag filter, and part of what
**Clear filters** clears and **Reapply filters** brings back. The day-filter
counts follow it.

### The Recent filter

**Recent: Off / 5 / 10** narrows the board (and the Hidden panel) to the last
5 or 10 sessions you resumed in VS Code (the `<n/>` badge holders) — "what was
I just working on?". Clicking the active option again turns it off. This one
*is* persisted.

Cards you have **never resumed from the board** always stay in view as well: a
session that turned up while the board was closed, and every non-Claude item.
New work doesn't vanish because the filter is on. (A session started while the
board is open takes `<1/>` straight away, so it's in the window anyway — see
[the `<n/>` badges](#the-n-badges).) Resume one with **</>** and from then on it
is in the window like any other, until enough later resumes push it out. A session that
falls off the end of the 99-entry history still counts as resumed, so it
doesn't come back.

5 and 10 are only the defaults. **Recent filter sizes…** in the ☰ menu lets you
choose both numbers:

- Each is a whole number from **1 to 99**, and the two must differ. You can type
  them in either order; the smaller one becomes the left-hand button.
- **OK** stays greyed out, with the reason shown under the boxes, until the pair
  is valid. **Reset to 5 / 10** puts the defaults back in the boxes, and OK
  applies them. Cancel, Escape or a click outside the dialog changes nothing.
- If a Recent button is lit when you change its size, it stays lit and uses the
  new size. Change 10 to 15 while **10** is on, and the board now shows the last
  15 resumed.
- The sizes only decide what the filter shows. The [`<n/>` badges](#the-n-badges)
  count through the whole history either way, so with 5 / 10 a card can still
  read `<11/>`.

For one number at a time, **right-click** a size button: it turns into a
small box holding its number, selected, so you can just type. **Enter** or a
click away applies it, **Escape** backs out. The same rules hold — a number
outside 1–99, or the same as the other button's, is outlined and Enter won't
take it (a click away drops it). Typing past the larger size swaps the two
buttons round, and a lit button stays lit on its new number.

The sizes are saved in `organiser.json` (`recentOpenSizes`) and kept between runs.

### The Code filter

The **Code** tri-state checkbox (on the filter row, just before the day filter) is labelled with the
branches icon a card carries — a folder with a git branch on it — rather than the word, and narrows the board by
whether a session **committed code** — the same fact behind the
[branch button](#branches-and-worktrees):

1. *off* (indeterminate) — no effect (the default; not persisted);
2. *checked* — only cards whose session committed on at least one branch;
3. *unchecked* — only cards whose session committed nothing (investigations —
   non-Claude items count here too, having no session at all).

It combines with every other filter, applies to the Hidden panel and to
[reports](#the-report-button), and the day-filter counts re-evaluate to match.

### The checklist filter

The checklist filter is the tri-state checkbox straight after **Code**, labelled
with a checklist icon. It narrows the board by the
[checklists in a card's summary notes](#checklists-in-the-summary-notes), the same
fact behind the checklist badge in front of a card's title. Clicking it moves
through three states:

1. *off* (indeterminate): no effect. This is the default, and it isn't saved
   between runs.
2. *checked*: only cards whose checklists are **all ticked** (the ticked green
   badge).
3. *unchecked*: only cards with **a box still to tick** (the empty blue badge).

When the filter is on, a card with no checklist never shows, whichever state it's
in. Non-Claude items take part like sessions do, since they have summary notes too.
Like **Code**, it combines with every other filter, applies to the Hidden panel and
to reports, and the day-filter counts re-evaluate to match.

### The parked filter

The parked filter is the tri-state checkbox straight after the checklist one,
labelled with a tag drawn in the badge colour (yellow in dark mode, red in light
mode). It narrows the board by whether a card is
[parked](#parking-a-card-out-of-the-highlight), that is, carries a tag you've
right-clicked yellow. Clicking it moves through three states:

1. *off* (indeterminate): no effect. This is the default, and it isn't saved
   between runs.
2. *checked*: only cards with a parked tag.
3. *unchecked*: only cards without one, so the cards you've set aside are off
   the board while you work round the rest.

Parking or unparking a card while the filter is on takes it out of the filter,
but not off the board there and then: like
[any edit that takes a card out of the filters](#when-an-edit-takes-a-card-out-of-the-filters),
it stays, dashed, until you click away from it, so a tag you unparked by mistake
can be right-clicked straight back. With only parked cards showing, the [coloured badges](#the-n-badges)
and titles work on those cards as though none were parked: the least recently
resumed takes the yellow (red in light mode) and the most recently resumed the blue.
Like the others, it combines with every other filter, applies to the Hidden panel
and to reports, and the day-filter counts re-evaluate to match.

### The Type filter

**Type: All / I / S** narrows the board to one *kind* of card:

- **All** — both Claude sessions and non-Claude items (the default).
- **I** — **items only**: just the [non-Claude items](#non-claude-items) you
  added by hand with the dashed **+ New item** button.
- **S** — **sessions only**: just the Claude sessions read from the sessions
  folder.

Clicking the active option again returns to **All**. Like Recent, this one *is*
persisted, so a board left on **I** or **S** comes back that way.

It combines with everything else — tag chips, the day filter, the Recent window
and the search box all still apply on top, and the day-filter buttons' counts
re-evaluate to match. The Hidden panel narrows the same way. An item that is
mid-conversion into a session (waiting for its new session to appear) still
counts as an item until the conversion completes.

Two caveats worth knowing:

- **Bucket count badges** are unaffected: the `1 (2)` badge's bracketed total
  is deliberately a stable "how many live here" number, and press-and-hold to
  peek suspends the Type filter along with all the others.
- **Find in files** only ever searches Claude transcripts, so the Type filter
  makes no difference to it — non-Claude items have no `.jsonl` to search.

### The Live filter

**Live: Off / ⟳ / ✓ / 💬! / ⊘**, straight after Type, narrows the board by what
each session is doing in Claude Code right now. ⟳, ✓ and the speech bubble carry
the same icons the cards show in front of **Claude last timestamp**:

- **Off** — every card, whatever its session is doing (the default).
- **⟳** — only the cards **Claude is working in** right now.
- **✓** — only the cards **open where Claude has finished its turn**.
- **💬!** (a speech bubble with a "!") — only the cards that **need you**:
  Claude stopped in the middle of its turn and can't go on until you answer a
  permission prompt, a question or a dialog. Hover a card's icon to see which.
  Claude Code calls this state `waiting`. A status Claude Code adds later that
  the board doesn't know yet goes here too, with a tooltip starting *Needs you?*
  and naming it. That way an open session can't drop out of every button.
- **⊘** — only the **closed** sessions: no Claude Code process has them open.
  Their cards wear no icon. Closed is what most of the board is, and an icon on
  every one would only make the spinners and ticks harder to spot. Hover a closed
  card's **Claude last timestamp** and the tooltip ends *Not open in Claude Code*.

Non-Claude items and cards whose session has gone from disk pass none of the
four, since no process could hold either. Clicking the lit button again (or
**Off**) turns the filter off.

**Ctrl+click** a button to add it to the lit ones, or take it out, the same as on
the day buttons. The board then shows the cards of any lit button: ✓, 💬! and ⊘
together show every session Claude isn't working in right now. A plain click goes
back to just the button you clicked.

Each icon carries a count — **⟳ (2)**, **✓ (5)**, **💬! (1)**, **⊘ (28)** — of the cards that button would
show, as the other filters stand: the day buttons, tags, search and the rest all
narrow it, but the Live filter itself doesn't, so the unlit button still says what
clicking it would bring up. The counts move as sessions start and finish, whether
the filter is on or not.

**✓ doesn't mean the session needs you; 💬! does.** ✓ means a Claude Code panel
still has the session open and Claude has finished its turn. A panel left open in
VS Code stays under ✓ until you close it, so a big ✓ count is usually old
conversations nobody closed. Close a Claude panel and its card leaves ✓ within a
few seconds. 💬! means Claude is stuck until you answer, so that's the count to
keep at zero. When two Claude Code windows hold the same session, the card shows
💬! if either is waiting for you, even while the other is working.

A Claude Code process that crashed leaves its file behind, but the board only counts
files whose process is still running. Hidden cards aren't counted unless the Hidden
panel is showing them, the same as on the day buttons.

This filter changes by itself as sessions start and finish. With **⟳** on, a card
leaves the board when Claude finishes its turn, and another arrives when a session
starts working. With **💬!** on, a card arrives when Claude stops at a prompt and
leaves once you've answered it. With **⊘** on, a card arrives when you close its Claude panel. That waits while you're in the middle of something: dragging, a
card open or maximised, a menu or report up. Once you're done, the board catches
up. For the same reason it isn't kept between runs, unlike Recent and Type: the
app always opens with Live on **Off**.

It combines with every other filter, applies to the Hidden panel, and the
day-filter counts follow it.

Where the board gets this from: Claude Code keeps a small file for each session it
has running, in `%UserProfile%\.claude\sessions\` (or under `CLAUDE_CONFIG_DIR`
when that's set). That folder isn't documented, so a Claude Code update could
change it. If it does, the icons stop showing, ⟳, ✓ and 💬! empty the board, and
⊘ shows every session. No card is touched.

### Clear filters / Reapply filters

One button on the top row, straight after the folders label, with two jobs:

- While anything is filtering, it reads **Clear filters** and clears the
  lot — tag chips, tri-state checkboxes (tagged, Code, checklist and parked), day filter, Recent
  window, Type and Live filters and search. The chips' **OR / AND** switch stays as it
  is: on its own it hides nothing.
- Once the board is unfiltered, it flips to **Reapply filters** and
  restores the last combination that was active (its tooltip lists exactly
  what it will bring back — two or more ticked tags read "`alpha and beta`" or
  "`alpha or beta`", and the switch goes back to match). Disabled until you've
  used a filter this session.

### When an edit takes a card out of the filters

Some edits take a card out of the filters: removing the tag the board is filtered
on, ticking the last box while the checklist filter shows unfinished checklists,
parking or unparking a tag under the [parked filter](#the-parked-filter), or any
change at all under a day filter such as **Yesterday**, since a change dates the
card today. The card you've just changed stays on the board anyway,
with a **dashed outline** round it (not the thin dashed border a non-Claude item
has), so you can carry on with it: hide it, move it, give it another tag. That
holds whether the card is open or not, so a tag added from its **+tag**, a drag
to another column and a change made in the maximised card all keep it too.

It goes when you're done with it: a click anywhere outside it (which closes it,
if it's open), `Escape` on an open card, or hiding or deleting it. Clicks in its
own popups (the tag list, the ⋯ menu, the checklist) and in its maximised view
don't count. Changing a filter is different: the whole board follows the new
filters, the dashed card included.

A [new item](#non-claude-items) the filters leave out is held the same way from the
moment you make it, except that only a filter change (or hiding or deleting it) ends
the hold — a click away doesn't.

## Undo

Hiding, restoring or deleting a card, removing a tag, deleting a tag or a
bucket, and moving a card to another column each show a toast at the bottom
left with an **Undo** button for a few seconds. **Ctrl+Z** (outside a text
field) undoes the latest of the last twenty such actions at any time. The undo
history is not saved: it starts empty each launch.

Formatting applied to [read-only notes](#formatting-the-summary-notes) goes on the
same history, without a toast, so **Ctrl+Z** takes that back too. It is skipped if
the notes have changed since. Formatting done in an editor is the editor's own, and
its own **Ctrl+Z** undoes it.

## Keyboard

Click a card (or press an arrow key) to select it, then: **↑/↓** move within
the column, **Ctrl+←/→** jump between columns, **Enter** opens or closes the
card, **H** hides it, **M** maximises it, **R** reports on it, **T** makes its
**Card last edited** now (see [Cards](#cards)), **/** focuses the search box. Keys are ignored while you are typing or a dialog is open.

## Search and Find in files

### Find in files

**Find in files** (toolbar button, or `Ctrl+Shift+F`) searches for plain text
**inside the session transcripts** — every prompt, response and tool record.

Scope: the sessions currently on the board — respecting the tag and day filters —
plus, optionally, hidden ones (checkbox). You can also bound it by a
last-activity date range. Deleted cards and non-Claude items are never searched.

Options: **Match case**, **Whole word**, **Regex** (a .NET regular expression; an invalid one is reported in place of results), **Include hidden sessions**, **from/to** datetime
pickers. The query box is pre-seeded from the toolbar search when empty.

Results are grouped by session, each match showing the record's timestamp (local
time), its line number in the file, and a highlighted snippet:

- **Click a match** → the `.jsonl` opens in VS Code at that exact line and
  column.
- **Click a session's title** → resume that session in VS Code.
- **Copy button** (next to each title) → copies the session title to the
  clipboard.
- **Search button** (next to the copy button) → closes the dialog and puts the
  session's short id in the toolbar search box, filtering the board to that
  session so you can find its card. Every other active filter (tags, day,
  Recent) is left untouched.
- **Show all N sessions on the board** (the button above the first result) →
  the same, for every session in the list at once: the dialog closes and the
  search box holds all their short ids with `|` between them (the search's OR),
  so the board shows just those cards. A hidden session among them only shows
  while the Hidden panel is open.
- Matches are capped at 100 per file; a `+` on the count means there were more.

![The Find in files dialog: the query idempotency, a date range, 8 matches in 4 sessions, grouped by session with highlighted snippets](images/guide-find-in-files.png)

*Find in files for "idempotency" over the last fortnight: 8 matches in 4 sessions.
Each match shows its timestamp, line number and who wrote it (you, Claude or a
tool). The small buttons after each session title copy the title and find the
card on the board.*

## Sorting

**Sort:** on the top row, after **Clear filters**, orders cards *within each column*:

| Mode | Order |
|---|---|
| **Claude timestamp** (default) | Latest session activity. |
| **Last edited** | When you last touched the card. |
| **User** | Your manual order — drag cards up/down within a column; a blue line previews the insertion point. The order persists and survives switching modes. |

The two icons after the dropdown set the direction: ascending (short line on top,
oldest first) and descending (long line on top, newest first). Hover either for its
name. They apply to the timestamp modes (User mode is always your exact order, so
the toggle disables).

## The report

**Report** in the toolbar opens a full-window read of the board: every card the
current filters leave showing, one after another, in the order **Sort** would put
them in. It's for the read-through the board can't give you — the board shows
titles and a clipped status note across several columns, and reading all of it
means opening card after card.

The same window does one session on its own: **Report on this session** in a
card's [⋯ menu](#the--menu), or the **Report** button in
[the maximised card](#the-maximised-card). Scoped that way it holds a single row
with its conversation already unfolded, the board's filters and sort don't apply,
and a hidden card is fair game. Closing a report opened from the maximised card
puts you back on that card rather than the board.

Three **copy buttons next to the Report heading** copy every heading in the list
to the clipboard as a dot-point outline, grouped under their buckets (in the
order the report first meets each bucket). Hidden sessions in the report leave
their bucket for this outline and gather under a **Hidden/Closed** heading at
the end. The first button copies just the headings; the second also carries
each card's status note, one sub point per line of it:

```text
• Photo uploads
	• Check Bob's notes on the upload queue
	• Plan the thumbnail service split
		• [27/08 11:22] https://example.com/wiki/thumbnail-service
	• Measure upload times on large albums
```

The third (the copy icon with a tick in it) carries the status note too, and
adds the card's [checklist](#checklists-in-the-summary-notes) items under a **Checklist** sub point,
each marked ☑️ done or ⬜ still to do, nested items a level deeper. Every
checklist in the card's summary notes goes under the one point; a card with no
checklist doesn't get one:

```text
• Photo uploads
	• Plan the thumbnail service split
		• [27/08 11:22] https://example.com/wiki/thumbnail-service
		• Checklist
			• ☑️ Agree the API
				• ⬜ Write it up
			• ⬜ Book the review
```

The **download button** beside them saves the report as a Markdown file:
buckets as headings, each card's heading linking to its session, then its
timestamps, tags, status note, its checklists as a **Checklist** section of real
`- [x]` / `- [ ]` items, and any conversation sections you have unfolded. A
section you haven't opened is marked as not loaded rather than read for the
export.

Each entry carries:

- the **session or item name**. Click it and the session resumes in VS Code —
  the same thing clicking a result heading in [Find in files](#find-in-files)
  does, and it counts towards the `<n/>` badges and the **Recent** filter the
  same way. Non-Claude items have no session, so their names aren't clickable.
  A small **copy button** to the right of the name copies just that heading;
- its bucket, timestamps, **status note** (links Ctrl+clickable, as everywhere)
  and **tags**;
- a folded **Last exchange** section. Its heading names the *setting* until the
  section has been read (`Every exchange`, `Last 20 exchanges`), and the *session*
  once it has — `All 27 exchanges`, or `42 of 90 exchanges` when the size cap
  trimmed the oldest. It keeps saying so after you fold it away again. The count
  can't be there before the read: knowing it means walking the transcript, which is
  the work the fold exists to put off. Open it and the end of the conversation is
  read straight out of the `.jsonl`: **your prompt**, then **everything Claude
  said in reply** before you spoke again, rendered as Markdown. Every exchange
  heading in it carries **Pull this exchange into the summary notes**, which
  adds what you are reading to the top of that card's notes — see
  [Pulling an exchange into the summary notes](#pulling-an-exchange-into-the-summary-notes).
  Nothing else in the report writes anything.

### How much of the conversation

**Show [1] per session** in the footer sets how many exchanges each section
shows: **1**, **3**, **5**, **10**, **15**, **20** or **Max**. One is the
default, and the setting is remembered between runs.

**Max** is every exchange in the transcript. It is not unbounded: in a report on
the board or a bucket, each section holds at most **250,000 characters**, and a
conversation over that is trimmed from its *oldest* end, with the section saying
how many were left out. In practice most conversations fit whole — measured
across the 470 transcripts in one folder here, only **10** were long enough for
the cap to bite, and only **26** had more than 20 exchanges at all, so for the
great majority of sessions **20** and **Max** return the same thing.

A report on **one session** (a card's **⋯ → Report on this session**, or **R**)
has room for **5,000,000 characters**, so there Max really is the whole
conversation. Measured across 83 transcripts in another folder, the largest held
about 2.5 million characters, 15 were over 250,000, and none came near 5 million.
The ceiling is there only so a freak transcript takes seconds to show rather than
taking the board down.

Depth is close to free. Finding the tail means walking the whole transcript
either way, so Max costs the host the same read as one exchange — only the amount
sent back to the board changes. Raising the setting re-reads the sections you have
open; lowering it just shows fewer of what has already been read, with no second
read.

The one combination worth thinking about is **Max plus Expand all on a large,
unfiltered report**: that is every section holding its whole conversation at once.
Over those same 470 sessions it came to about **6.4 MB** of text against **2.7 MB**
at a depth of 10 — more to render, but the per-session cap keeps it from running
away. A single-session report (a card's **⋯ → Report**) has no such concern, and
is where Max earns its keep.

An *exchange* is one prompt plus every assistant turn that followed it, so a
reply Claude broke across several turns (speak, run a tool, speak again) arrives
whole — the section says "3 turns" when it did. Sub-agent traffic is left out;
it's Claude talking to itself, not to you. So are the `<system-reminder>` blocks
the harness injects into a prompt, and the context VS Code attaches about what you
had selected or open in the editor when you sent it, so what you see is what you
typed — a prompt sent with a selection attached is still your prompt.

Two things you may see instead of a reply: **"No reply yet"** when your last
prompt is the final thing in the transcript, and a note that older exchanges were
**not shown** when the conversation is longer than the report's ceiling. The
note names the ceiling, and in a report on several sessions it points you at the
card's own report, which holds far more.

### Moving through it

Four chevron buttons to the right of **Show [1] per session** move you through
the report. They work like the toolbar's board pager turned on its side:

- The **single chevrons** step to the previous or next **exchange**, landing its
  heading at the top of the window with **You asked** right under it, so the
  prompt is the first thing you read. They carry on from one session's exchanges
  into the next, and only an unfolded section has exchanges to stop at.
- The **double chevrons** step to the previous or next **session**, landing its name at
  the top. From partway down a session, back goes to that session's own top
  first. Past the last session is the bottom of the report.
- In a report on **one session**, the double chevrons are that session's **top**
  and **bottom**.

A chevron greys out when there is nowhere further to go that way. The oldest
exchanges sit at the very end of the report, too near the bottom to scroll up to
the top edge on their own, so stepping to one adds just enough blank room under
the last card for it to get there. That room goes away again once you scroll back
up past it.

### Screenshots you pasted into a prompt

A prompt you pasted a screenshot into shows the screenshot. Claude Code keeps the
picture inside the transcript, so unfolding a section writes any it finds out to
an image cache beside the store and shows them as thumbnails under what you typed.

- **Click one** and it fills the window, fitted to it. **Scroll** to zoom in and
  out about the pointer (`Ctrl`+scroll too — it zooms the picture, not the
  board). **Double-click** the picture for full resolution, one pixel of the
  picture to one of the screen (the caption's 100%), and double-click again to
  fit it back to the window. Once it's bigger than the window, **drag** it to
  look around. A click on the picture itself does nothing; click outside it, or
  press **Escape**, to put it away.
- **Ctrl+click** shows the file itself in Explorer, the same gesture a path in a
  note answers to.
- **Pull the exchange into the summary notes** and the pictures come with it — the
  notes hold the same reference, and render the same thumbnails. That reference is
  a path, so it keeps working after the app has closed, and a **Copy as Markdown**
  of the exchange carries it to anything else that renders Markdown.

The cache lives at `%AppData%\ClaudeSessionOrganiser\Images\<session>\`, one folder
per session, each image named after its own content — so the same screenshot is
only ever stored once, however many times you read the exchange. It is only a
cache: the transcript still holds the bytes, and images nothing has looked at for
60 days are cleared out at startup. Anything a card's notes point at is kept
regardless of age, so a pulled exchange doesn't lose its pictures. The same rule
keeps the [pictures you paste or drop into the notes](#pictures-in-the-summary-notes)
and the [other files you drop there](#other-files-dropped-on-the-notes), which share
the folder but aren't a cache — they have no other copy.

Notes on how it behaves:

- **The filters are the report.** Tag chips, the tagged-cards checkbox, the day,
  **Recent**, **Type** and **Code** filters and the search box all apply, exactly
  as they do on the board; the line under the heading spells out which were in
  force — including `items only` / `Claude sessions only` when the Type filter
  is on.
  Deleted cards are never included. Hidden cards join the board report only while the
  [Hidden panel](#hiding-and-deleting-cards) is open — the heading says how many
  came from it, and each of those rows carries its **Hidden** timestamp. A
  bucket's report never includes them, since the column itself doesn't show
  them. A collapsed bucket still contributes its cards — the report follows the
  filters, not the board's layout.
- **Sort order follows the toolbar.** *Claude timestamp* and *Last edited* are
  times, so the report is one flat list across every column. *User* order is a
  position within a column, so in that mode the report walks the buckets in board
  order and uses your manual order inside each.
- **It's a snapshot.** Auto-refresh pauses while it's open (as it does for the
  maximised card) so nothing reorders itself while you read. Change a filter and
  open it again to re-run it.
- Transcripts are only read when you unfold a section, and one at a time — a
  report over a hundred sessions doesn't touch a hundred files just to draw
  itself. **Expand all** in the footer opens every section; the footer counts
  down as they load. A report holding no Claude sessions — the whole board on
  **Type: I**, or a bucket of items only — has nothing to unfold, so **Expand
  all** disables itself and says why.
- Close with the **✕**, the **Close** button, or **Escape**.

## The branches report

**Branches** in the toolbar, next to **Report**, opens the board's other
full-window read. Where the report reads what the cards *say*, this one reads
what they have **left on disk**: every branch a showing card committed on or
created, and every worktree those commits landed in, grouped by the bucket the
card sits in.

It's the view for the question the board can't answer — *the Done column is full,
so what is still sitting in `C:\build\_wt` because of it?* Which is why it copies
two ways: one button hands over the list, the other hands over the git commands
that would clear it.

Each row is the same row [a card's branch button](#branches-and-worktrees) draws,
built by the same rule and in the same order: the branch on top, the tree it
lives in underneath — the worktree by name, or the plain statement that this one
isn't a worktree — with when the branch was opened, and the clone on the right.
Newest branch first within each card. A card's title is clickable, and resumes
the session in VS Code exactly as a heading in the report does.

**Click a branch name and it looks that branch's pull request up in Azure
DevOps** — the same lookup the card's branch list keeps behind its **⋯**, with
the same fallbacks, described in full under
[Branches and worktrees](#branches-and-worktrees). It's the click here because
it's the question you actually have of a branch on a cleanup list: *did this
ship?* A detached-HEAD row names no branch, so it isn't clickable.

### Check against git

The board's branch facts come out of **reflogs**, read straight off disk — which
is what lets a card name the branch a since-removed worktree held, and why none
of this needs git on your PATH. It has one weakness, and it is the one worth
knowing about here: **a reflog outlives what it describes.** Delete a branch and
its own reflog goes, but the tree's `HEAD` reflog still records every commit that
ever landed on it — so a card goes on naming a branch no clone has held for
months, and a cleanup list offers you work that was done long ago.

Tick **Check against git** and the report asks git itself. For every clone in the
list it runs two read-only commands — `git for-each-ref refs/heads` and
`git worktree list` — and drops the rows git no longer recognises, from the list
and from both copy buttons. Nothing is written: this is the only place in the app
that runs git at all, and it can only list.

A row survives if **its branch still exists, or its worktree does**. Those are two
separate facts and either one is work left to do: a branch deleted out of a clone
whose worktree is still attached leaves a folder to remove.

Three things are worth knowing:

- **No answer is not a no.** A clone git couldn't be asked about — no git on the
  PATH, the folder gone, a timeout — keeps *all* of its rows, and the line under
  the heading says how many clones that happened to. The filter only ever removes
  rows git positively denied.
- **It is asked fresh.** The answer is thrown away when the report closes and when
  you tick the box, so re-ticking re-asks. While it's waiting the head says
  `asking git about N clones…` and the full list stays on screen — a report that
  showed nothing while it waited would read as a report with nothing in it.
- **It costs a process per clone**, which is why it's off by default. A board
  spanning a dozen clones takes a moment the first time.

Ticking it is also what enables the
[delete buttons](#deleting-a-branch-and-the-worktree-it-lived-in): they need to
know what git holds, and what each worktree has checked out, before they can
offer anything.

### Hidden only

The first **tick box at the top of the report** narrows it to the **hidden**
cards and leaves every card still on the board out — of the list and of both copy
buttons. It's the mode a cleanup usually wants: the hidden pile *is* the closed
work, and its worktrees are the ones with nothing left to do in them.

It **doesn't wait for the [Hidden panel](#hiding-and-deleting-cards) to be
open** — asking for the hidden cards is asking to see them, and a tick box that
quietly returned nothing because an unrelated panel was shut would be a trap. Two
other rules fall away with it: a collapsed bucket has nothing to say about cards
that are in no column, and the bucket grouping collapses to the single
**Hidden/Closed** heading the report already gathers hidden cards under. The
board's filters and sort still apply. The setting is remembered between runs.

The four tick boxes stack: **Hidden only** picks the cards, then **Check against
git**, **Hide trunk branches** and **Hide what's gone from disk** prune the rows.
When one of them is what emptied the report, the message in its place names the
box to untick.

### Hide trunk branches

The second tick box drops every row sitting on a **trunk** — `main`, `master`,
`develop`, `trunk` or `release` — from the list and from both copy buttons, and
with them any card whose only rows were those. A hotfix committed straight onto
`main` is a real claim and earns a row, but it is never a branch you are about to
delete, so on a cleanup list it is noise.

These are **exactly the rows the delete script refuses to arm**, so the box and
the disarm rule are one judgement rather than two: tick it and the commented-out
lines stop being written, because their rows aren't in the list.

It goes by **name**. Nothing in this app asks a clone which branch its `HEAD`
actually points at — every branch fact comes out of a reflog — so a repository
whose trunk is called something else keeps its rows, and a feature branch merely
*named after* one (`fix/main-nav`) is untouched.

### Hide what's gone from disk

The **tick box at the top of the report** drops every row whose tree the scan can
no longer find — the ones marked `removed` — and with them any card, and any
bucket, left with nothing to show. **Both copy buttons follow it**: what they hand
over is always exactly what is on screen, so a cleanup list stops re-offering work
already done. The number beside the tick box counts what is being hidden, and goes
on saying so while it's hidden. The setting is remembered between runs.

It can only speak for **trees**. The board learns that a worktree has gone by
going to look for it, but it never asks git whether a *branch* still exists —
every branch fact in this app comes out of a reflog, which outlives the branch it
describes (see **Removed worktrees keep their history** under
[Branches and worktrees](#branches-and-worktrees)). So a branch deleted out of a
clone that is still on disk keeps its row, and its delete line will simply fail
harmlessly when you run it.

### What it covers

**What the board is drawing right now**, which is a stricter rule than the
report's:

- the **current filters** apply — tag chips, the day / **Recent** / **Type** /
  **Code** filters and the search box, as everywhere else. The line under the
  heading spells out which were in force;
- **a collapsed bucket contributes nothing.** A collapsed column is a header bar
  that draws no cards, so its cards are out — this is the one place the two
  reports disagree, and it's deliberate: this report claims to describe what is
  on screen. The heading says how many cards a collapsed bucket is keeping out,
  so a short list never reads as a wrong one;
- **hidden cards join only while the [Hidden panel](#hiding-and-deleting-cards)
  is open**, and then under a single **Hidden/Closed** heading at the end rather
  than in a bucket — on the board a hidden card isn't in any column. The heading
  says how many came from it. To read the hidden cards *instead of* the board's,
  use [Hidden only](#hidden-only) rather than opening the panel;
- the rows are what the **cards recorded**, not what git holds today — see
  [Check against git](#check-against-git), which is the tick box for exactly that
  difference;
- deleted cards are never included, and **a card with no branch claim at all is
  left out**. This is a list of things on disk, and an investigation that
  committed nothing has nothing to put in it. So is a tree a session merely read
  or ran things in: being in a folder was never a claim on what's in it, and it
  is certainly not grounds for a delete line.

Buckets come in **board order** — left to right by column, top to bottom within a
stack — and inside each bucket the cards come in whatever order **Sort** is set
to. Like the report, it's a **snapshot**: auto-refresh pauses while it's up, so
nothing reshuffles under a script you are halfway through reading. Change a
filter, collapse a column, and open it again to re-run it.

### Copying

Three sizes of copy, all of them following whatever the
[tick boxes](#hidden-only) have left showing:

- the **copy button beside the report heading** takes the whole list, as a
  dot-point outline (below);
- the **copy button beside a card's title** takes that card's branches and
  worktrees, **one per line** — the branch name, plus the worktree's path where
  the work happened in one. No bullets, no decoration: it is meant to be pasted
  into a git command or a script;
- **each row carries its own**: one for the **branch name**, and on a worktree
  row a second for the **worktree's path**. The two
  [delete buttons](#deleting-a-branch-and-the-worktree-it-lived-in) sit beside
  them. All four are always on the row — dimmed at rest, full strength under the
  pointer, and dimmer still when disabled, so you can see at a glance which of
  them will do anything.

The heading's outline is the same shape the report's copy buttons use, so the two
paste into a standup note the same way:

```text
• Doing
	• Fix sideways thumbnails
		• fix/api-412-thumbnail-rotation — worktree api-412 (MyApp.Api)
		• main — main clone (MyApp.Api)
• Done
	• Upload retry with backoff
		• feature/api-418-upload-retry — worktree upload-retry (MyApp.Api) — created, no commits yet
```

A tree that has left the disk still earns a line; it says `removed from disk`
instead of pretending otherwise — unless **Hide what's gone from disk** is
ticked, in which case it isn't in the list and isn't in the copy either.

### Deleting a branch, and the worktree it lived in

Two more buttons on every row, beside the copy ones: a **bin** deletes the
branch, and on a worktree row a **folder-with-a-cross** removes the worktree.
Both ask first, and the confirmation **spells out the exact command** — a
destructive action should never leave you guessing what ran. The result lands in
the footer, with that same command on its tooltip.

They run git in the app rather than opening a console, which is what lets the
report keep up: a deleted branch leaves the list, the counts move, and the
worktree's own button unlocks, all without re-asking git about everything. When
git refuses, **its own words are hung on the row it refused** — `contains
modified or untracked files`, `checked out at …` — where they are worth reading,
rather than scrolling past in a window you're about to close.

**Neither button forces anything on the first attempt.** They run the safe form:
`git branch -d`, and `git worktree remove` with no `--force`. Both refuse when
there is something to lose, and that refusal is the only warning anyone gets.

**If git refuses for a reason forcing would get past, you are asked a second
time — with the reasons in front of you.** Deleting an unmerged branch shows
git's own "not fully merged" complaint; removing a dirty worktree shows the
actual `git status` listing of the files that would go with the folder. Only
then, and only on that second yes, does `-D` or `--force` run, and the footer
says `(forced)` afterwards. Any other failure is reported and left alone: "it
didn't work" never turns into "try harder".

**A button is never hidden, only disabled, and its tooltip says why.** Those
tooltips are drawn by the report rather than by the browser — they appear in a
fraction of a second and stay while you read, and, more to the point, a disabled
button gets one at all (a browser won't show a tooltip on a control it considers
switched off, which is the one place the text matters most). The reasons, in the
order you'll meet them:

| Greyed out because | What to do |
|---|---|
| *Tick "Check against git"* | Deleting off a card's memory is the very mistake [that check](#check-against-git) exists to prevent. The buttons need git's answer, so they wait for it. |
| *Still asking git about this clone* | The answer is on its way. |
| *git couldn't be asked about this clone* | No git on the PATH, the folder has gone, or it timed out. The report won't delete on a guess. |
| *"main" is a trunk branch* | `main`, `master`, `develop`, `trunk` and `release` are never deletable here. The board greys the button out and the host refuses the command as well, so neither can be talked round. |
| *A detached HEAD names no branch* | Nothing to delete. |
| *Checked out in ‹worktree›* | git won't delete a branch that is checked out somewhere — the one real constraint between the two objects. The row itself says **checked out here** (see below), so you can see it without hovering. The tooltip offers both ways out: remove that worktree, or detach it. |
| *Checked out in the clone ‹name› — switch it to another branch first* | The same rule, but the tree holding it is the clone, which this app won't touch. Switch it yourself and the button comes alive. |
| *git no longer has this branch / no longer lists this worktree* | Already gone. The row is still there because the other half of it isn't. |

Two things a row tells you about itself here, both of them from git and so both
only while [Check against git](#check-against-git) is on:

- **checked out here**, in amber under the branch, means this tree is *sitting
  on* that branch. It is the normal state of a worktree cut with
  `git worktree add -b`, which is also why such a row so often reads
  *created here, no commits yet* as well — and it is exactly why the bin beside
  it is greyed out.
- a refusal from a **worktree removal** is shown against the worktree
  (`worktree ‹name› — git refused: …`), once, however many of its rows you
  pressed the button on. A refusal from a **branch delete** is shown plainly
  under that branch. The two can't be confused for one another.

**Two cases the buttons don't cover**, both named in the tooltips and in the
delete script's header:

- **you want the folder but not the branch** — a worktree with uncommitted work
  you're not ready to lose, sitting on a branch you want gone. Detach it and the
  branch is free while the folder and its files stay exactly as they are:
  `git -C "<worktree>" switch --detach`
- **git lists a worktree whose folder you deleted in Explorer** —
  `git worktree prune` in the clone clears the record, and the branch is free.

A **locked** worktree needs `git worktree remove --force --force`, which is
script territory rather than a button.

### Getting a worktree and its branch off your disk

A worktree does not *contain* branches. It is a folder with **exactly one**
branch checked out, the same as your main clone. When the report shows several
rows under one worktree, that is **history** — the branches a session worked in
that folder over its life. Only the one marked *checked out here* is in it now.

So the canonical order is two clicks, and it is the short one:

1. **Remove the worktree.** git takes the folder whenever it is clean; nothing
   has to be cleared out of it first. The rows for it stay, with any deleted
   branch struck through.
2. **Delete the branch**, which is deletable the moment nothing has it checked
   out.

Branches the tree is *not* sitting on can go in any order, before or after —
they were never holding anything up.

One delete runs at a time; the rest grey out while it does. Closing and
re-opening the report forgets any refusal and asks git again.

### Copy a delete script

The **terminal button** next to it copies a git script: **one command per line**,
each under a comment naming **the card and its bucket**, in the report's own
order. Paste it into a terminal, read it, delete the lines you want to keep, and
run what's left.

```text
# Delete script — branches & worktrees, 23/09/2026 14:05:11
# 2 worktrees and 3 branches, from 2 cards in 2 buckets.
#
# Read it before you run it. None of this can be undone, and a branch that was
# never pushed goes with the worktree that held it.
# Worktrees come first: git will not delete a branch that is checked out in one.
#
# Every line is the SAFE form, so git can still say no:
#   branch -d        refuses a branch that isn't merged anywhere. Swap in -D to
#                    delete it regardless.
#   worktree remove  refuses a folder holding uncommitted or untracked files.
#                    Add --force to lose them, --force twice for a locked one.
# Two things no line here does, for when a delete will not go through:
#   to free a branch but keep its folder:  switch --detach, run in that worktree
#   to clear a worktree deleted by hand:   worktree prune, run in the clone
# Left out: 1 worktree already off disk (git worktree prune clears those).

# ---- worktrees ----

# Fix sideways thumbnails — Doing
git -C "C:\build\MyApp.Api" worktree remove "C:\build\_wt\api-412"

# ---- branches ----

# Fix sideways thumbnails — Doing
git -C "C:\build\MyApp.Api" branch -d "fix/api-412-thumbnail-rotation"

# Fix sideways thumbnails — Doing  ·  trunk branch — left disarmed on purpose
# git -C "C:\build\MyApp.Api" branch -d "main"
```

The script is written to be read, not trusted blindly, and four things follow
from that:

- **Worktrees are a section of their own, ahead of the branches**, because git
  won't delete a branch that is checked out in a worktree — and the worktree
  holding a branch needn't belong to the same card that named it.
- **A branch is deleted in its clone, not in the worktree that had it checked
  out**, so every command runs `git -C <clone>`. That also means two trees of one
  repository naming the same branch collapse to a single line.
- **Nothing is written twice.** Two cards that worked the same branch — or cut
  the same worktree — produce one command, and its comment names them both,
  separated by `;`.
- **A trunk branch goes in disarmed.** `main`, `master`, `develop`, `trunk` and
  `release` earn a row like any other, but their command is written **commented
  out** with a note saying so: there to be read and uncommented by hand, never to
  be run by accident. Anything the script can't address at all — a worktree
  already off disk, a removed tree whose clone was never resolved, a detached
  HEAD with no branch to name — is **counted in the header** rather than quietly
  dropped, so the script never looks shorter than it is without saying why. With
  **[Hide what's gone from disk](#hide-whats-gone-from-disk)** or
  **[Hide trunk branches](#hide-trunk-branches)** ticked those rows aren't in the
  list at all, so the header and the disarmed lines stop mentioning them: the
  script only ever accounts for what you can see.

When there is nothing at all to delete, the button is disabled. Close the report
with the **✕**, the **Close** button, or **Escape**.

## Store maintenance

**Maintenance…** in the ☰ menu opens a panel over the board with three parts.

**Store** counts what `organiser.json` holds — cards, non-Claude items, hidden and
flagged-deleted cards — against the sessions on disk, and measures the file, the
snapshots in `Backups\`, the image cache and the log (the host measures off the UI
thread; the ↻ in the panel's corner measures again). **Snapshot now** writes a
point-in-time copy of `organiser.json` to `Backups\` whatever the usual five-minute
throttle says; **Open db folder** reveals the file in Explorer.

**Flagged deleted** lists every card you flagged deleted, most recently touched
first, with the bucket it was in. Each row names the card — short session id and
title — and, after it, what the card holds: its status note or the first line of
its notes, and its tags (hover for the lot). The `</>` button resumes the session in
VS Code, to see what it was before deciding; it is greyed when the transcript is no
longer on disk, because there is nothing left to open. **Restore** puts a card back
on the board (an undoable action, like hiding); **Remove all permanently** takes
them out of `organiser.json` for good.

**Orphaned cards** are cards whose session file is no longer in any watched
folder. A card that held nothing is dropped on its own when its session goes; the
ones listed here still hold notes, tags, a status or a flag, which is why they were
kept — and each row shows what that is, the same way. A session that lives in a
project folder you don't watch is not gone: **Add all projects** (from the folders
label) brings its card straight back. What stays listed has been pruned from disk,
so there is nothing to open in VS Code. **Remove** takes one out, **Remove all** the
lot. **Review in panel** closes Maintenance and opens the Hidden panel on these
cards as full cards — notes and all — with **Keep as item** on each (see
[Cards whose session has gone](#cards-whose-session-has-gone)); it opens on the
ones that aren't hidden if there are any, else on the hidden ones. Non-Claude items
never have a file, so they are never orphans.

A card keeps the last title the board saw for its session (`title` in
`organiser.json`), so a card that outlives its transcript is still named in these
lists rather than showing its id alone. Cards from before this build pick theirs up
the first time the new build sees their session on disk.

Every removal asks first, then has the host write a snapshot of `organiser.json`
before the cards go, and shows an **Undo** toast — so a removal can be taken back at
once with Ctrl+Z, and later from the snapshot in `Backups\`.

## Hiding and deleting cards

- **Hide** — the crossed-out eye on every card — removes it from the board
  without losing anything.
  The toolbar's eye button — the same icon plus a count — opens a resizable panel listing hidden
  cards. **A card in that panel is the same card it was on the board**: status
  note, tag chips, summary notes, the ⋯ menu, click-to-open editing, rename,
  copy, resume-in-VS-Code and [maximise](#the-maximised-card) all work exactly as
  they do in a column. Only three things differ — the card carries a **Hidden**
  stamp under its last-edited line, its crossed-out eye is replaced by the
  **Restore** and **Delete** icons, and it can't be dragged (the panel is a
  wrapping row, not a column to drop into). Hidden cards respect the active
  search/tag/day/Recent filters. The panel can order by the board sort or by
  **recently hidden**. Its header — the title, the view switch (below), that order
  dropdown and the **×** that closes the panel — stays pinned to the top of the
  panel while the cards scroll beneath it, so the controls are in reach however far
  down the list you are. Hidden cards never leak onto the main board.
  The eye button's count follows those same filters: **(N)** is the plain total
  while everything hidden matches, and it becomes **M (N)** — e.g. `12 (124)` —
  when the filters exclude some, so you can see how much of the hidden pile is in
  scope without opening the panel. Hover it for the same thing in words. The
  panel's **Hidden** button repeats it as *"Hidden 12 of 124"*.
- **Delete** (the bin icon, on a hidden card only, with confirmation) flags the card as
  deleted in `organiser.json`. **Nothing is removed from disk** — the `.jsonl`
  stays put; the card just stops appearing in any view. To bring one back, open
  **Maintenance…** from the ☰ menu and press **Restore** beside it (see
  [Store maintenance](#store-maintenance)); the file can still be edited by hand
  instead (see [Configuration](configuration.md#restoring-a-deleted-card)).

A hidden session that's still active keeps accumulating activity silently; a
deleted one is simply ignored forever.

### Cards whose session has gone

Claude Code prunes old transcripts, and a session can live in a project folder the
board doesn't watch. Either way its file is in no watched folder, and since the
board is drawn from the files it finds, the card has no column to sit in. A card
that held nothing is simply dropped. One you'd written on — a status note, notes,
tags — is kept, and the Hidden panel is where you see it.

The switch in the panel's header picks one of three views, each with its count:

| View | What it shows |
|---|---|
| **Hidden** | Hidden cards whose session is still on disk, and hidden non-Claude items — the panel as it always was. |
| **Gone from disk** | Cards whose session has gone and which aren't hidden. They show nowhere else on the board. |
| **Gone, hidden** | Cards whose session has gone and which you'd hidden. |

A card is in one view at most, and a card [flagged deleted](#store-maintenance) is
in none. The board's search, tag and other filters narrow every view, and a
button then reads *"Gone from disk 1 of 2"*. The eye button always opens the panel
on **Hidden**; Maintenance's **Review in panel** opens it on a Gone view. In the Gone from disk view the order dropdown
offers **Last edited** in place of *Recently hidden*, since those cards were never
hidden.

A card in the Gone views is the full card — status note, tags, notes, the
[maximised view](#the-maximised-card) to read everything, editing and renaming —
less what needs the transcript: the line under the title reads **Session gone from
disk**, the `</>` is greyed, the title doesn't resume anything, and the ⋯ menu only
copies the session id. Report and Pull last exchange aren't offered. In place of
Restore and Delete it has:

- **Keep as item** (the box with the up arrow; spelled out in the maximised card)
  puts the card back on the board, in the column it was in, as a
  [non-Claude item](#non-claude-items) — title, status note, tags and notes
  included, and no longer hidden. It keeps the session's id, so a note that names
  the session still finds it. If the transcript ever comes back (you watch its
  folder again), the card turns back into the session's card. Undoable, like
  hiding.
- **Hide** (on a card in Gone from disk only) moves it to Gone, hidden.
- **Remove** (the bin) takes the card out of `organiser.json`. Like Maintenance's
  Remove, it asks first, has a snapshot written, and shows an **Undo** toast.

While the panel shows a Gone view, the tag chips and day buttons count its cards
instead of the hidden ones. The [report](#the-report) and the oldest-badge
highlight only take in hidden cards while the panel shows the **Hidden** view.

## Refresh and the file watcher

The app watches the sessions folder and refreshes the board automatically —
about half a second after Claude stops writing (events are debounced, because a
live session writes constantly).

Refreshes are **held back** while you're interacting: dragging a card, editing a
field, having a card open or maximised, or in Expand-all mode. The board never reshuffles
under your hands. While updates are queued, the refresh button shows a badge —
`+N` when N *new* sessions arrived, `•` for changes to existing ones — and so
does the ☰ button, since Refresh lives inside that menu. The queued update
applies as soon as you're done (or when you click refresh).

- **Auto-refresh** (a tick in the ☰ menu): pause/resume
  watching entirely (persisted). While paused, the status text reads
  "Auto-refresh paused" and changes queue behind the badge.
- Refresh button (the ↻ icon in the ☰ menu, to the right of **Auto-refresh**):
  applies whatever is queued, or forces a fresh scan, then closes the menu.

## Claude usage

The window's title bar carries a compact readout of your Claude subscription
usage — the same two figures Claude Code's own usage panel shows:

```text
Claude Session Organiser  —  5h 4% (19:30)  |  7d 20% (Su 07:00)
```

- **5h** is the rolling 5-hour session window; **7d** is the weekly one. Those
  two are all the title bar carries; the Refresh button's tooltip repeats them
  one per line, in case the title bar is too narrow to show both.
- The time in brackets is when that window *resets*, shown as a local wall-clock
  time rather than a countdown so it doesn't shift while you read it. The weekly
  one is prefixed with the day, since it's usually days away.

The app reads this from Anthropic's usage endpoint using the credentials Claude
Code has already stored on this machine, so it works only when you're signed in
to Claude Code with a Claude subscription — with an API key, or signed out, the
title shows `usage n/a`. It never writes to those credentials and never signs you
in or out; if the stored sign-in has expired, running Claude Code once refreshes it.

Figures refresh every five minutes on their own, and the refresh (↻) button in the ☰ menu pulls
them again on the spot along with the board. The endpoint rate-limits, so a failed
poll keeps the last known figures and marks them `(last known)` rather than
blanking them.

### The whole response

The usage endpoint returns a good deal more than those two windows: per-model
weekly caps (Claude Code's own panel shows a **Fable limit**, for instance), the
extra-usage credit pool, and a rotating set of unreleased feature codenames.
Which of those an account gets, and under which keys, changes as models ship —
so rather than have the app learn each one, the **{} button** next to Refresh
shows the response whole:

- It is the body exactly as the endpoint sent it, indented so it can be read.
  Nothing is dropped, renamed or reordered, and a body that won't parse is shown
  raw rather than not at all.
- **Copy** puts what you're looking at on the clipboard; **↻** reads the endpoint
  again on the spot; **Esc**, the ✕, or a click on the backdrop closes it.
- Opening it before the first poll has landed asks for one, so it doesn't sit
  empty waiting for the five-minute tick.

Anything you want to keep an eye on lives in there — look for `limits` for the
per-model caps, and `extra_usage` for the credit pool.

## Using it in a browser

The same board can be served to a web browser on this machine instead of shown in
the app's window — the same store, the same cards, the same everything:

```powershell
SessionOrganiser.exe --serve                 # serve it, and open it in your default browser
SessionOrganiser.exe --serve --port 5200     # on another port (the default is 47380)
SessionOrganiser.exe --serve --no-browser    # serve it without opening a browser
```

Instead of the board, a small window shows the address the board is served at
(`http://127.0.0.1:47380/`) with **Open in browser**, **Open as app**, **Copy link**
and **Stop**. **Open as app** opens the board in a Chrome window of its own — just a
title bar with the app's icon, the counts and the usage, no tabs and no address bar
— so it looks like the desktop app. It is your own Chrome, with your own profile;
Edge is used when there is no Chrome, and `CSO_CHROME` names the browser's exe if
it is somewhere unusual.
Closing that window stops the server, after asking the open tab for its last save —
the same care the board's own window takes when it closes. It is still one copy of
the app per store: starting it again while it serves just opens the board in the
browser, and the window and the server can't run on one store at once (they would
overwrite each other's saves).

**Who can reach it.** Only this machine: the server listens on `127.0.0.1` and
nothing else. And not every page on this machine either — the board can rename
transcripts, delete branches and open programs, so the server only answers a browser
that was given the link. **Open in browser** and **Copy link** carry the board's
access token (so does **Open as app**); the first visit swaps it for a cookie and takes it out of the address
bar, and from then on the plain address is enough, so it can be bookmarked. Another
browser, or another browser profile, needs the link once too (**Copy link**). The
token is kept in `server-token` beside `organiser.json`; to make a new one, which
signs every browser out, stop the server and delete that file.

**What's different in a browser:**

| In the window | In a browser |
|---|---|
| One window per store | One **tab** drives the board at a time. Opening it in a second tab takes it over, and the first tab says so over the board, with **Use the board in this tab** to take it back — anything done in a tab that has been taken over would not be saved. |
| The −/+ zoom buttons and **⛶** | The browser's own zoom: `Ctrl` `+`/`−` or `Ctrl`+mouse-wheel. The board's zoom buttons are hidden. |
| **Add folder…** opens a folder picker | **Add folder…** asks for the folder's full path (paste it from the address bar of Explorer). **Add all projects** works the same as ever. |
| **Export…** asks where to save | The Markdown is downloaded, to wherever the browser keeps downloads. |
| **User manual** opens a viewer window | The manual opens in a new tab. |
| The counts and usage are in the title bar | They are in the tab's title. |

Everything that opens something on the computer — a session in VS Code, a folder
in Explorer, a fork in a terminal, **Find PR**, a link `Ctrl`+clicked in a note —
opens it on the machine running the server, which is this one. **Copy session path**
puts the path on the browser's clipboard.

If the server stops while the tab is open, a strip across the top says it is
reconnecting; changes you make meanwhile are kept and sent when it is back, and the
board then reloads its state from the server. A bookmark or shortcut can open the
app window too: `chrome --app=http://127.0.0.1:47380/`.

## Theme and zoom

- **Theme** (in the ☰ menu): **S** = System (follows the OS light/dark setting live), **L** =
  Light, **D** = Dark. Hover a button for the full name.
- **Zoom**: the −/+ buttons, `Ctrl` `+`/`−`, or `Ctrl`+mouse-wheel (50%–300%).
  Click the percentage to reset to 100%. The **⛶ zoom-to-fit** button picks the
  zoom that makes every column exactly span the window width — great after
  adding/removing columns. Zoom persists. (In a browser the browser's own zoom
  takes over — see [Using it in a browser](#using-it-in-a-browser).)

Window size, position and maximised state are also remembered — including the
awkward cases (closing while maximised, un-docking the monitor the window was
on).

## Keyboard shortcuts

| Key | Where | Action |
|---|---|---|
| `Ctrl+S` | anywhere | Focus + select the search box |
| `Ctrl+Shift+F` | anywhere | Open Find in files |
| `F2` | open or maximised card | Rename the session title inline |
| `Enter` / `Escape` | title editor | Save / cancel the rename |
| `F3` | status note / summary notes | Insert `[dd/MM/yy HH:mm]` at the caret |
| `Ctrl+F3` | status note / summary notes | Stamp `[dd/MM/yy HH:mm]` at the start of the field (replaces an existing leading stamp, with or without the year) |
| `F4` | summary notes, on an empty line | Insert a `- [ ] ` checklist box at the caret (see [Checklists in the summary notes](#checklists-in-the-summary-notes)) |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+U` | summary notes: selected text, in the editor or highlighted in the read-only notes | Bold / italic / underline; again takes it off (see [Formatting the summary notes](#formatting-the-summary-notes)) |
| `Ctrl+Shift+X` | same | Strikethrough |
| `Ctrl+E` | same | Code: `inline` on one line, a fenced block over several; inside a block, takes the block away. In the editor, on an empty line, starts a block |
| `Alt`+drag | maximised card's status note / summary notes | Select a block across lines — then type, paste or delete on every line at once (see [Block selection](#block-selection-altdrag)) |
| `Shift`+`Alt`+arrows | maximised card's status note / summary notes | Start a block at the caret, or stretch it |
| `Tab` / `Shift+Tab` | maximised card's status note / summary notes, while editing | Type a tab, or indent the selected lines / remove one level of indent (see [The maximised card](#the-maximised-card)). On a board card, `Tab` moves to the next control |
| `Escape` | block selection | Put the block away (the field stays open) |
| `Escape` | note fields | Leave the field |
| `Enter` | tag combo | Add the highlighted tag (see [The tag combo](#the-tag-combo)) |
| `↓` / `↑` | tag combo | Walk the list of existing tags |
| `Escape` | tag combo | Fold the list away; again closes the field |
| `Enter` | `+ new tag` box / find query | Create the tag / run the search |
| `Escape` | find dialog | Close |
| `Escape` | open card (no field focused) | Close the card |
| `Escape` | maximised card (no field focused) | Back to the board |
| `Escape` | report | Back to the board |
| `Escape` | branches report | Back to the board |
| `Ctrl` + `+`/`−`/scroll | anywhere | Zoom |
| `Ctrl+click` | a URL in any note | Open it in your browser — holding `Ctrl` underlines every link (see [Links](#links)) |
| `Ctrl+click` | a file path in any note | Show it in Explorer (see [File paths](#file-paths)) |
| `Ctrl+click` | a session id in any note | Search the board for it (see [Session ids](#session-ids)) |
| `Ctrl` + hover | a session id in any note | Give the card it names a thick yellow border (see [Session ids](#session-ids)) |
| `Ctrl+click` / `Shift+click` | day-filter buttons | Multi-select / range-select windows |
| `Ctrl+click` / middle-click | a card's title or `</>` | Skip the card: make it `<1/>` without opening the session |
| `Ctrl+click` / middle-click | **Card last edited** | Make it now, so the card shows under `15m` again |
| `T` | selected card | The same: make its **Card last edited** now |
| Right-click | a tag chip on a card | Park / unpark the card out of the coloured `<n/>` badge (see [Parking a card out of the highlight](#parking-a-card-out-of-the-highlight)) |
| `Ctrl`+drag / double-click | column resize handle | Resize all columns / reset width |
