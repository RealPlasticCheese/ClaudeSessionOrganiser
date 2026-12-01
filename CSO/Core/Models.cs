using System.Text.Json.Serialization;

namespace SessionOrganiser;

/// <summary>
/// A session discovered on disk. This is read-only data sourced from the
/// .jsonl files — never written back.
/// </summary>
public sealed class SessionInfo
{
    /// <summary>The .jsonl filename without extension (the session GUID). Stable key.</summary>
    public string Id { get; set; } = "";

    /// <summary>Human-readable title (summary or first prompt).</summary>
    public string Title { get; set; } = "";

    /// <summary>Last write time of the .jsonl file, UTC. The UI formats this
    /// into the relative-age label client-side so it stays current without a
    /// server round-trip.</summary>
    public DateTime ModifiedUtc { get; set; }

    /// <summary>The newest in-file "timestamp" record (latest recorded
    /// activity), UTC. Distinct from <see cref="ModifiedUtc"/> (the OS file
    /// write time): this is what Claude actually stamped on the last event.
    /// Null if the file has no timestamped records. The UI shows it under the
    /// card title.</summary>
    public DateTime? LatestActivityUtc { get; set; }

    /// <summary>The oldest in-file "timestamp" record, UTC — when the session was
    /// first created, judged the same way <see cref="LatestActivityUtc"/> judges the
    /// last activity: only genuine conversation turns count, so a bookkeeping record
    /// written before the first prompt can't backdate it. Null if the file has no
    /// timestamped turns. The maximised card shows it above the card-edit stamp.</summary>
    public DateTime? FirstActivityUtc { get; set; }

    /// <summary>The git trees this session worked in, busiest first — a worktree or
    /// a clone per entry. Resolved from <see cref="CwdCounts"/> by
    /// <see cref="GitTrees"/> after the scan, because the answer needs the disk and
    /// the reader only reads .jsonl. Empty for a session that never sat inside a
    /// repository.</summary>
    public List<SessionTree> Trees { get; set; } = [];

    /// <summary>Every distinct working directory the session's conversation turns
    /// were stamped with — how many carried it, and when the first and last of them
    /// were. Raw material for <see cref="Trees"/>: a session living in
    /// <c>…\MyApp.Api\src\Uploads\Handlers</c> names one tree, not one folder, the
    /// counts are what say which tree the session was really about, and the time
    /// span is what lets the branch be read off the tree's checkout history rather
    /// than off whatever it happens to hold today. Host-side only — the UI has no
    /// use for the unfolded list.</summary>
    [JsonIgnore]
    public Dictionary<string, CwdUse> CwdCounts { get; set; } = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Token usage summed over the session's assistant turns, or null when
    /// the transcript carries no usage records (older format).</summary>
    public UsageTotals? Usage { get; set; }

    /// <summary>The watched folder this session's file was found under, and that
    /// folder's leaf name — the Claude Code project (<c>C--build</c>). Set by the
    /// scan; the board's Project filter keys off them.</summary>
    public string Root { get; set; } = "";
    public string Project { get; set; } = "";
}

/// <summary>How one working directory figured in a session: how many conversation
/// turns were stamped with it, and *when* — as merged spans of continuous
/// activity rather than one first-to-last window. The distinction matters: a
/// session can graze a folder on Monday and again the following Sunday, and a
/// window would claim the whole week — crediting it with every branch and commit
/// that passed through in between. Spans claim only the time records actually
/// cover. Empty when no record carried a usable stamp.</summary>
public sealed class CwdUse
{
    public int Records { get; set; }
    public List<ActivitySpan> Spans { get; set; } = [];
}

/// <summary>One stretch of continuous session activity: records no further than
/// <see cref="MergeGapMinutes"/> apart, folded into a first-to-last pair.</summary>
public sealed class ActivitySpan
{
    /// <summary>How far apart two records may be and still count as one continuous
    /// stretch of work. Generous on purpose: within an active session the gap
    /// between records is seconds, and a half-hour think or build between two of
    /// them is still the same sitting — what this must NOT bridge is the hours-long
    /// silence between one day's work and the next.</summary>
    public const int MergeGapMinutes = 30;

    public DateTime FirstUtc { get; set; }
    public DateTime LastUtc { get; set; }
}

/// <summary>
/// One git tree a session worked in — a clone, or a linked worktree from
/// <c>git worktree add</c>. Derived per scan and never persisted; the durable half
/// is <see cref="WorktreeInfo"/>, which is what lets a tree that has since been
/// pruned still carry the branch it was on.
/// </summary>
public sealed class SessionTree
{
    /// <summary>Absolute path of the tree root — the folder holding its .git.</summary>
    public string Path { get; set; } = "";

    /// <summary>The tree root's folder name ("api-412"). Short enough to label a
    /// card with, unlike the branch it usually stands for.</summary>
    public string Name { get; set; } = "";

    /// <summary>The branches this session actually *committed* on in this tree,
    /// most recent commit first — a commit event (from the tree's reflog,
    /// remembered in <see cref="WorktreeInfo.Commits"/>) landed on the branch
    /// during one of the session's stretches of activity there ("" = a detached
    /// HEAD). This is the only branch claim a session gets to make: being in the
    /// folder while a branch happened to be checked out — which for a busy shared
    /// clone is most visitors — claims nothing. Empty for a tree the session only
    /// read or ran things in; such trees still appear here (they carry the name
    /// and the reveal target) but draw no branch rows.</summary>
    public List<string> CommittedBranches { get; set; } = [];

    /// <summary>The branches this session *created* in this tree — or that it cut
    /// this worktree to hold — most recent first, judged the same way as
    /// <see cref="CommittedBranches"/>: the creation landed during one of the
    /// session's stretches of activity here. The claim a session has before it has
    /// committed anything, which for a worktree opened on a fresh ticket can be the
    /// whole first sitting. A branch that was both created and committed on appears
    /// in both lists; the commit is the stronger statement and the UI leads with it.
    /// </summary>
    public List<string> CreatedBranches { get; set; } = [];

    /// <summary>For each entry of <see cref="CommittedBranches"/>, the sha of the
    /// session's latest commit on that branch here — the "open the commit" target
    /// when the branch never had a PR. Absent for a commit whose sha the store
    /// never learned (witnessed before shas were kept, tree pruned since).</summary>
    public Dictionary<string, string> CommitShas { get; set; } = [];

    /// <summary>For each entry of <see cref="CommittedBranches"/>, when the session's
    /// latest commit on that branch here landed — the same event that gave
    /// <see cref="CommitShas"/> its sha. Dates a branch row that
    /// <see cref="BranchCreated"/> can't, which is the usual case for a branch that
    /// arrived from the remote rather than being cut here.</summary>
    public Dictionary<string, DateTime> CommitDates { get; set; } = [];

    /// <summary>When each branch this tree names was created: from the branch's own
    /// reflog (<c>branch: Created from …</c>), or failing that from the moment a
    /// worktree was cut to hold it. Not a claim — unlike <see cref="CreatedBranches"/>
    /// this is filled for every branch the card's list shows, whoever created it,
    /// because a branch's age is the same fact regardless of who was there. Absent
    /// for a branch fetched from the remote, or one whose reflog has been pruned or
    /// left with the worktree.</summary>
    public Dictionary<string, DateTime> BranchCreated { get; set; } = [];

    /// <summary>The clone this tree belongs to, when it could be resolved. Same as
    /// <see cref="Path"/> for a main clone.</summary>
    public string? RepoRoot { get; set; }

    /// <summary>True for a linked worktree, false for the clone itself.</summary>
    public bool IsWorktree { get; set; }

    /// <summary>The tree is still on disk. False for one that's been removed — the
    /// sessions that worked in it are still on the board, so the card still names
    /// it, just as gone.</summary>
    public bool Live { get; set; }

    /// <summary>Conversation turns stamped inside this tree. Orders the list.</summary>
    public int Records { get; set; }
}

/// <summary>
/// What we learned about a git tree while it still existed. Worktrees are
/// disposable, and git can't answer for one that's been pruned, so the answer is
/// written down the first time a session is seen working in it and reused from then
/// on. Host-owned: <see cref="GitTrees"/> maintains it during the scan and the web
/// UI only ever reads it.
/// </summary>
public sealed class WorktreeInfo
{
    /// <summary>The clone this tree belongs to; empty when it couldn't be resolved.</summary>
    public string RepoRoot { get; set; } = "";

    /// <summary>The last branch this tree was seen on. Empty for a detached HEAD, or
    /// when it was never readable.</summary>
    public string Branch { get; set; } = "";

    /// <summary>True for a linked worktree, false for the clone itself.</summary>
    public bool IsWorktree { get; set; }

    /// <summary>When a session was first seen working in this tree, UTC.</summary>
    public DateTime FirstSeenUtc { get; set; }

    /// <summary>When the tree was last confirmed present on disk, UTC. Null means it
    /// has never been seen alive — everything known about it was remembered from a
    /// path in a transcript.</summary>
    public DateTime? LastSeenLiveUtc { get; set; }

    /// <summary>The tree's branch switches, oldest first, as read from its reflog
    /// while it was alive. This is what dates a session's branch: git prunes reflog
    /// entries after ~90 days and a removed worktree takes its reflog with it, so
    /// whatever was read while readable is kept here — the same bargain as
    /// <see cref="Branch"/>, extended from "the last branch" to "every switch we
    /// witnessed". Empty for trees whose reflog held no checkouts (a worktree that
    /// lived and died on one branch — <see cref="Branch"/> already says which) and
    /// for entries written before this list existed.</summary>
    public List<CheckoutEvent> Checkouts { get; set; } = [];

    /// <summary>Every commit witnessed in the tree's reflog while it was alive,
    /// oldest first, each resolved to the branch that was checked out when it
    /// landed. Same bargain as <see cref="Checkouts"/>: the reflog forgets (~90
    /// days, or entirely on <c>git worktree remove</c>), this doesn't. This is what
    /// separates the sessions that *changed* a branch from the ones that merely
    /// worked in the folder while it was checked out.</summary>
    public List<CommitEvent> Commits { get; set; } = [];

    /// <summary>Every branch- or worktree-creation witnessed for this tree, oldest
    /// first. Same bargain as <see cref="Commits"/> — and the same reason for
    /// existing: a worktree cut for a ticket often carries hours of work before its
    /// first commit, and until then creation is the only claim its session has.
    /// </summary>
    public List<CreationEvent> Creations { get; set; } = [];
}

/// <summary>One commit from a tree's HEAD reflog: at <see cref="AtUtc"/> a commit
/// landed on <see cref="Branch"/> ("" when it landed on a detached HEAD). Only
/// actual <c>commit</c> entries count — the commits a pull or rebase replays are
/// the machinery of syncing, not the tree changing its branch.</summary>
/// <summary>
/// A branch or a worktree coming into existence. The other half of a session's
/// claim on a branch: a commit says the work progressed, but creating
/// <c>feature/api-418-…</c> — or cutting a worktree to hold it — is the act that
/// says what the work <i>is</i>, and it happens before there is anything to commit.
/// </summary>
public sealed class CreationEvent
{
    public DateTime AtUtc { get; set; }

    /// <summary>The branch created, or the branch the new worktree was cut to hold.
    /// "" for a worktree added at a detached HEAD.</summary>
    public string Branch { get; set; } = "";

    /// <summary>True when this is the worktree itself being added, false when it's
    /// the branch being created. Both are claims; the distinction is only worth
    /// keeping because a worktree added for a branch someone else created is a
    /// weaker story than having created the branch.</summary>
    public bool Worktree { get; set; }
}
public sealed class CommitEvent
{
    public DateTime AtUtc { get; set; }
    public string Branch { get; set; } = "";

    /// <summary>The commit's own id, from the reflog line's new-sha column. This
    /// is what lets "open this commit in Azure DevOps" outlive the branch: a
    /// commit page is addressed by sha, not by ref, so it still answers after the
    /// branch is deleted. "" on events stored before this field existed — the
    /// merge backfills them from the reflog while the tree is still readable.</summary>
    public string Sha { get; set; } = "";
}

/// <summary>One branch switch in a tree, from its HEAD reflog: from
/// <see cref="AtUtc"/> the tree was on <see cref="To"/>, and before the
/// earliest recorded switch it was on that switch's <see cref="From"/>. A branch is
/// "" when the reflog named a bare commit — a detached HEAD.</summary>
public sealed class CheckoutEvent
{
    public DateTime AtUtc { get; set; }
    public string From { get; set; } = "";
    public string To { get; set; } = "";
}

/// <summary>
/// Per-session organiser state. Stored locally in organiser.json, keyed by
/// session GUID. Completely separate from anything Claude reads.
/// </summary>
public sealed class CardState
{
    public string Bucket { get; set; } = "b0";          // bucket id; b0 = Backlog
    public List<string> Tags { get; set; } = [];      // freetext tag names
    public string Description { get; set; } = "";         // short freetext
    public string Notes { get; set; } = "";               // longer freetext
    public bool Hidden { get; set; } = false;             // hidden from board
    public bool Deleted { get; set; } = false;            // flagged deleted in the organiser; never shown in any view. Restore from the maintenance panel.

    /// <summary>True for a "non-Claude" item — a free-form card the user added
    /// that isn't backed by any session .jsonl on disk. These live only in the
    /// store; the UI renders them lighter and shows "NON-Claude item" in place of
    /// the Claude timestamp, with no VS Code / reveal-in-Explorer actions. False or
    /// absent for ordinary session cards.</summary>
    public bool NonClaude { get; set; } = false;

    /// <summary>A non-Claude item's display title — it has no disk file, so the
    /// user-entered title lives here. On a session card, the last title the board saw
    /// on disk: the board writes it so the card can still be named once Claude Code has
    /// pruned the transcript (the maintenance panel's lists). The board itself always
    /// shows the title from the file, and a card holding nothing but this is still
    /// content-free, so it is dropped with its session.</summary>
    public string Title { get; set; } = "";

    /// <summary>When the user last edited a text field or moved the card between
    /// columns, UTC. Null for cards never touched since this was introduced.
    /// The UI formats this into the "Last edited" label.</summary>
    public DateTime? LastEditedUtc { get; set; }

    /// <summary>When the card was most recently hidden, UTC. Re-stamped on each
    /// hide (not cleared on restore), so it reflects the latest hide action.
    /// Null for cards never hidden since this was introduced. Lets the Hidden
    /// panel offer a "recently hidden" ordering independent of the board sort.</summary>
    public DateTime? HiddenUtc { get; set; }

    /// <summary>The card's position within its bucket under the "User" sort mode.
    /// Lower sorts first. Null until the user first reorders by hand (or the UI
    /// lazily seeds it from the Claude-timestamp order when User sort is selected).
    /// Persisted so a manual ordering survives switching sort modes and restarts.</summary>
    public int? Order { get; set; }

    /// <summary>Set on a non-Claude item that the user has asked to turn into a real
    /// Claude session ("Convert"). A new session doesn't exist on disk until its
    /// first prompt is sent, so the click can only open a blank VS Code session and
    /// leave the card waiting; this is when that wait started, UTC. Cleared when the
    /// item adopts a session, when the user cancels, or when the wait goes stale.
    /// Null on every ordinary card.</summary>
    public DateTime? PendingSessionSince { get; set; }

    /// <summary>The session ids that existed on disk at the moment "Convert" was
    /// clicked. Whatever turns up outside this baseline is the session the user just
    /// started, which is how the waiting item finds the session to become. Persisted
    /// alongside <see cref="PendingSessionSince"/> so a conversion survives a restart
    /// while the user is still deciding what to type. Null on every ordinary card.</summary>
    public List<string>? PendingSessionKnown { get; set; }

    /// <summary>The session this one was forked from, stamped by the web UI at fork
    /// time (both the CLI and copy methods). Null on everything that isn't a fork.
    /// This single upward link carries the whole family tree: a session's children
    /// are the cards whose value points at it, so no child list is kept anywhere.</summary>
    public string? ForkParentId { get; set; }

    /// <summary>True once the session has been resumed in VS Code from the board,
    /// set by the web UI alongside <see cref="OrganiserStore.VsCodeMru"/>. Unlike that
    /// capped history it never lapses, so the "Recent" filter can let through the
    /// cards never resumed at all without also letting through the ones that have
    /// only dropped off the end of the history. Not content: a card holding nothing
    /// else still goes when its session leaves the disk.</summary>
    public bool VsCodeOpened { get; set; }

    /// <summary>The tags parked on this card: right-clicked on the card's chip, which
    /// turns it the stale-badge colour. A card carrying one sits out the board's
    /// "least recently resumed" highlight on the &lt;n/&gt; badges, so it can be left
    /// waiting while the others are worked round. Each is one of <see cref="Tags"/>.
    /// Null when nothing is parked, which is nearly every card.</summary>
    public List<string>? ParkedTags { get; set; }
}

/// <summary>
/// Last window position and size, so the app reopens exactly where the user
/// left it. Stored as the Win32 "normal" (restored) bounds in physical pixels
/// plus a maximized flag, and re-applied through SetWindowPlacement — which
/// means the OS, not us, handles the awkward parts: the rect is always the
/// un-maximized size (so un-maximizing returns to the right place), and a
/// window that would open off every current monitor (e.g. a laptop undocked
/// from a second screen) is clamped back onto a visible one. Null until the
/// first close, in which case the XAML's centered default is used.
/// </summary>
public sealed class WindowPlacement
{
    public int Left { get; set; }
    public int Top { get; set; }
    public int Width { get; set; }
    public int Height { get; set; }

    /// <summary>True if the window was maximized when last closed. Reopened
    /// maximized while Left/Top/Width/Height keep the size to return to.</summary>
    public bool Maximized { get; set; }
}

public sealed class Bucket
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";

    /// <summary>Column width in CSS pixels, set by dragging the column's resize
    /// handle. Null until the user first resizes it, in which case the UI falls
    /// back to its default width — so an old store (and every freshly-added
    /// bucket) keeps working untouched.</summary>
    public int? Width { get; set; }

    /// <summary>Which horizontal slot ("stack") on the board this bucket lives in.
    /// Buckets sharing a stack render vertically stacked, in list order; stacks are
    /// laid out left→right by ascending value. Null in an old store, in which case
    /// the UI migrates each bucket into its own column (preserving order).</summary>
    public int? Stack { get; set; }

    /// <summary>True when the bucket is collapsed to just its header bar (cards
    /// hidden). Persisted so the collapsed/expanded state survives restarts.</summary>
    public bool Collapsed { get; set; }
}

/// <summary>
/// The full persisted document. This is the only thing the app writes.
/// </summary>
public sealed class OrganiserStore
{
    /// <summary>Shape of this file; see <see cref="Migrations"/>. 0 means written
    /// before versioning existed. A build refuses to overwrite a file whose version
    /// it doesn't understand.</summary>
    public int SchemaVersion { get; set; } = 0;

    /// <summary>The sessions folders watched — one per Claude Code project, in the
    /// order the board lists them. Schema v2; a v1 file has only <see cref="Root"/>.</summary>
    public List<string> Roots { get; set; } = [];

    /// <summary>The first watched folder. Still written to the file, so an older
    /// build reading a v2 file sees a root where it expects one; and reading a v1
    /// file, which has only this, seeds <see cref="Roots"/> with it. Setting it once
    /// the list has anything in it does nothing.</summary>
    public string Root
    {
        get => Roots is { Count: > 0 } ? Roots[0] : "";
        set
        {
            Roots ??= [];
            if (Roots.Count == 0 && !string.IsNullOrWhiteSpace(value)) Roots.Add(value);
        }
    }

    /// <summary>Last window position/size. Null = use the XAML default (centered).</summary>
    public WindowPlacement? Window { get; set; }

    /// <summary>Auto-refresh preference.</summary>
    public bool AutoRefresh { get; set; } = true;

    /// <summary>WebView zoom factor (1.0 = 100%). Persisted so the board reopens at
    /// the zoom the user left it on. The same value backs the +/- buttons, Ctrl+/-,
    /// and Ctrl+scroll — they all funnel through the WebView2 ZoomFactor.</summary>
    public double Zoom { get; set; } = 1.0;

    /// <summary>How cards are ordered within each column: "claude" (Claude
    /// timestamp), "edited" (card last edited), or "user" (manual drag order).</summary>
    public string SortMode { get; set; } = "claude";

    /// <summary>Sort direction for the timestamp modes: "asc" or "desc". Has no
    /// effect in "user" mode, where the persisted manual order is used as-is.</summary>
    public string SortDir { get; set; } = "desc";

    /// <summary>UI colour theme: "system" (follow the OS), "light", or "dark". The
    /// web UI resolves and applies this; "system" tracks the OS preference live.</summary>
    public string Theme { get; set; } = "system";

    /// <summary>Session id most recently resumed in VS Code. Kept in sync with the
    /// head of <see cref="VsCodeMru"/> for legacy/simple readers.</summary>
    public string? LastVsCodeId { get; set; }

    /// <summary>Recently-resumed sessions, most-recent first (capped at 99 by the UI,
    /// the most a <see cref="RecentOpenSizes"/> entry may be). Drives the
    /// &lt;1/&gt;, &lt;2/&gt;… sequence badges on the </> button — numbered through
    /// the whole list, whatever the Recent sizes — and the "Recent" open filter.</summary>
    public List<string> VsCodeMru { get; set; } = [];

    /// <summary>"Recent" open filter: 0 = off, else show only the last N sessions
    /// resumed in VS Code, where N is one of <see cref="RecentOpenSizes"/>. The web
    /// UI turns anything else back to 0.</summary>
    public int RecentOpenFilter { get; set; }

    /// <summary>The two sizes the "Recent" filter's buttons offer, smaller first,
    /// set from the ☰ menu's "Recent filter sizes…". Whole numbers from 1 to 99 that
    /// differ; the web UI sorts a pair in the wrong order and puts anything else
    /// back to the default, 5 and 10.</summary>
    public List<int> RecentOpenSizes { get; set; } = [5, 10];

    /// <summary>"Type" filter: which kind of card the board shows — "all" (both),
    /// "items" (non-Claude items only) or "sessions" (Claude sessions only). The
    /// web UI coerces anything else back to "all". Persisted alongside
    /// <see cref="RecentOpenFilter"/>; every other filter is runtime-only.</summary>
    public string TypeFilter { get; set; } = "all";

    /// <summary>How the ticked tag chips combine: "or" (a card carrying any of them
    /// shows) or "and" (only a card carrying all of them). The web UI coerces
    /// anything else back to "or". Persisted alongside <see cref="TypeFilter"/>: it
    /// is a way of reading the chips rather than a filter, so it survives a restart
    /// even though the chips themselves don't.</summary>
    public string TagFilterMode { get; set; } = "or";

    /// <summary>What the tag bar does with a chip left at 0 while a filter narrows the
    /// counts: "hide" takes it off the bar, "grey" leaves it there greyed out. Which
    /// chips those are is the same either way. Set from the ☰ menu's "Tags at 0". The
    /// web UI coerces anything else back to "hide".</summary>
    public string ZeroTagChips { get; set; } = "hide";

    /// <summary>How many exchanges (prompt + reply) each of the report's folding
    /// sections shows: 1, 3, 5 or 10. Reading ten costs the host the same file walk
    /// as reading one, so this only changes how much is sent back.</summary>
    public int ReportExchanges { get; set; } = 1;

    /// <summary>How many lines of the status note the maximised card shows before
    /// the note scrolls, set by dragging the divider under it. One value for every
    /// card. Null until the divider is first dragged, and again after a double-click
    /// resets it: the note then takes its natural height, up to about a third of the
    /// window. The web UI drops anything that isn't a whole number from 1 to 500.</summary>
    public int? StatusNoteLines { get; set; }

    /// <summary>The maximised card's "Word wrap" tick box. Off, no line in the status
    /// note or the summary notes wraps: each runs on past the edge and the field
    /// scrolls sideways. One value for every card, like <see cref="StatusNoteLines"/>.</summary>
    public bool MaxCardWordWrap { get; set; } = true;

    /// <summary>The branches report's "hide what's gone from disk" toggle: drop the
    /// rows whose tree the scan can no longer find. Persisted because it is a way of
    /// reading the board rather than a one-off — the same reasoning as
    /// <see cref="ReportExchanges"/>.</summary>
    public bool BranchReportHideGone { get; set; }

    /// <summary>The branches report's "hidden only" toggle: report on the hidden
    /// cards alone and leave every card still on the board out. Unlike the report's
    /// ordinary rule this does not wait for the Hidden panel to be open. Persisted
    /// alongside <see cref="BranchReportHideGone"/>.</summary>
    public bool BranchReportHiddenOnly { get; set; }

    /// <summary>The branches report's "hide trunk branches" toggle: drop the rows
    /// sitting on a trunk — the same set of names the delete script refuses to arm.
    /// Persisted alongside <see cref="BranchReportHideGone"/>.</summary>
    public bool BranchReportHideTrunk { get; set; }

    /// <summary>The branches report's "check against git" toggle: ask git what each
    /// clone still holds and drop the rows it no longer recognises. Off by default —
    /// it runs a process per clone, and the report is useful without it. Persisted
    /// alongside <see cref="BranchReportHideGone"/>.</summary>
    public bool BranchReportVerifyGit { get; set; }

    /// <summary>User-defined buckets. b0 (Backlog) is created if missing.</summary>
    public List<Bucket> Buckets { get; set; } = [];

    /// <summary>The tag bar's tags, in bar order (so empty tags survive). A tag
    /// deleted from the bar leaves this list only; the cards carrying it keep it
    /// in <see cref="CardState.Tags"/>.</summary>
    public List<string> Tags { get; set; } = [];

    /// <summary>Per-session state keyed by session GUID.</summary>
    public Dictionary<string, CardState> Cards { get; set; } = [];

    /// <summary>
    /// Every git tree the board's sessions have been seen working in, keyed by
    /// absolute tree path. Host-owned — <see cref="GitTrees"/> fills it during the
    /// scan and carries it across the UI's saves, which never send it back. This is
    /// the memory that outlives <c>git worktree remove</c>: once a worktree is
    /// pruned, nothing on disk can name the branch it held, but the sessions that
    /// worked in it are still on the board.
    /// </summary>
    public Dictionary<string, WorktreeInfo> Worktrees { get; set; } = [];

    /// <summary>
    /// Glob patterns used to discover session files under <see cref="Root"/>.
    /// Defaults to Claude Code's current ".jsonl" transcripts. Exposed here —
    /// and editable via the "Open organiser.json" button — so a future change to
    /// Claude's on-disk format (a new extension, or several file types) can be
    /// absorbed by editing this list, with no rebuild. Empty/missing falls back
    /// to "*.jsonl" at read time, so an old store keeps working.
    /// </summary>
    public List<string> SessionFilePatterns { get; set; } = ["*.jsonl"];

    /// <summary>
    /// Whether session discovery recurses into subfolders. Claude currently keeps
    /// one flat folder per project, so this defaults to false. If you flip it on,
    /// note that two files sharing a base name in different subfolders would
    /// collapse to the same card key (the id is the filename without extension).
    /// </summary>
    public bool SessionSearchRecursive { get; set; } = false;

    /// <summary>
    /// Normalised, de-duplicated, non-empty discovery patterns. Always returns at
    /// least "*.jsonl" so a blank or absent <see cref="SessionFilePatterns"/> can
    /// never silently match nothing.
    /// </summary>
    public List<string> EffectiveSessionPatterns() => NormalisePatterns(SessionFilePatterns);

    /// <summary>Trimmed, de-duplicated, never empty: the one rule for turning the
    /// configured patterns into the ones the reader and the watcher use.</summary>
    public static List<string> NormalisePatterns(IEnumerable<string>? patterns)
    {
        var pats = (patterns ?? Array.Empty<string>())
            .Where(p => !string.IsNullOrWhiteSpace(p))
            .Select(p => p.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        return pats.Count > 0 ? pats : ["*.jsonl"];
    }

    /// <summary>Trimmed, without trailing separators (a drive root keeps its own),
    /// de-duplicated case-blind, blanks dropped: the one rule for the folder list.</summary>
    public static List<string> NormaliseRoots(IEnumerable<string?>? roots)
    {
        var list = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var raw in roots ?? Array.Empty<string?>())
        {
            if (string.IsNullOrWhiteSpace(raw)) continue;
            var r = raw.Trim();
            if (r.Length > 3) r = r.TrimEnd('\\', '/');
            if (seen.Add(r)) list.Add(r);
        }
        return list;
    }

    public static OrganiserStore CreateDefault(string root) => new()
    {
        Roots = [root],
        AutoRefresh = true,
        Buckets =
        [
            new Bucket { Id = "b0", Name = "Backlog" },
            new Bucket { Id = "b1", Name = "To do" },
            new Bucket { Id = "b2", Name = "In progress" },
            new Bucket { Id = "b3", Name = "Follow up" },
            new Bucket { Id = "b4", Name = "Done" },
        ],
        Tags = [],
        Cards = [],
    };
}

/// <summary>
/// Why the board looks the way it does after a folder scan. Sent alongside the
/// session list so the UI can explain an empty board (folder not set, folder
/// missing, or — the dangerous one — folder present but no files matched the
/// patterns, which is what a Claude format change would look like) instead of
/// silently showing nothing.
/// </summary>
public sealed class FolderDiagnostic
{
    /// <summary>A root folder is configured (non-blank).</summary>
    [JsonPropertyName("rootSet")] public bool RootSet { get; set; }

    /// <summary>The configured root folder exists on disk.</summary>
    [JsonPropertyName("rootExists")] public bool RootExists { get; set; }

    /// <summary>Files that matched the discovery patterns.</summary>
    [JsonPropertyName("matchedFiles")] public int MatchedFiles { get; set; }

    /// <summary>When nothing matched, how many other files the folder holds —
    /// a non-zero value means "the folder has content, just not in a shape we
    /// recognise" (the format-changed signal). Only probed when matched = 0.</summary>
    [JsonPropertyName("otherFiles")] public int OtherFiles { get; set; }

    /// <summary>True when the other-files probe hit its cap (so the UI shows "N+").</summary>
    [JsonPropertyName("otherFilesCapped")] public bool OtherFilesCapped { get; set; }

    /// <summary>Whether the scan recursed into subfolders.</summary>
    [JsonPropertyName("recursive")] public bool Recursive { get; set; }

    /// <summary>The patterns actually used for this scan.</summary>
    [JsonPropertyName("patterns")] public List<string> Patterns { get; set; } = [];

    /// <summary>One entry per watched folder, in the order configured — the board's
    /// folder list shows which exist and how many files each matched.</summary>
    [JsonPropertyName("roots")] public List<RootDiagnostic> Roots { get; set; } = [];
}

/// <summary>What one watched folder looked like to the scan.</summary>
public sealed class RootDiagnostic
{
    [JsonPropertyName("path")] public string Path { get; set; } = "";
    [JsonPropertyName("exists")] public bool Exists { get; set; }
    [JsonPropertyName("matchedFiles")] public int MatchedFiles { get; set; }
    [JsonPropertyName("otherFiles")] public int OtherFiles { get; set; }
    [JsonPropertyName("otherFilesCapped")] public bool OtherFilesCapped { get; set; }
}

/// <summary>Payload sent to the web UI on load / refresh.</summary>
public sealed class StatePayload
{
    [JsonPropertyName("root")] public string Root { get; set; } = "";
    [JsonPropertyName("roots")] public List<string> Roots { get; set; } = [];
    [JsonPropertyName("sessions")] public List<SessionInfo> Sessions { get; set; } = [];
    [JsonPropertyName("store")] public OrganiserStore Store { get; set; } = new();
    [JsonPropertyName("diagnostic")] public FolderDiagnostic Diagnostic { get; set; } = new();

    /// <summary>
    /// The image cache as a <c>file:///</c> URI ending in a slash, and the URL it is
    /// served from, also ending in a slash — the desktop app's <c>https://img.local/</c>
    /// virtual host, or the web host's <c>/img/</c> route. Together they let the board
    /// turn a path stored in a prompt or in a card's notes into a URL it can actually
    /// load: strip the one, prefix the other. They travel with the opening state
    /// rather than with the exchanges, because a card's notes can hold an image and
    /// are rendered long before anything reads a transcript.
    /// </summary>
    [JsonPropertyName("imagesRoot")] public string ImagesRoot { get; set; } = "";

    /// <inheritdoc cref="ImagesRoot"/>
    [JsonPropertyName("imagesBase")] public string ImagesBase { get; set; } = "";
}

/// <summary>
/// Token usage across a session, read from the <c>usage</c> block Claude Code
/// writes on each assistant record. Output is also split by model, because a
/// session can move between models and the per-model weekly caps are what the
/// usage title tracks.
/// </summary>
public sealed class UsageTotals
{
    public long InputTokens { get; set; }
    public long OutputTokens { get; set; }
    public long CacheReadTokens { get; set; }
    public long CacheWriteTokens { get; set; }

    /// <summary>Assistant messages counted (one per message id, not per streamed block).</summary>
    public int Turns { get; set; }

    public Dictionary<string, long> OutputByModel { get; set; } = new(StringComparer.Ordinal);
}
