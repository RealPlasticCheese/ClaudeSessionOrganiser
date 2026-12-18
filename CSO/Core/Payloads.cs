namespace SessionOrganiser;

// What the host sends the board — see Push for the names and StatePayload for the
// opening state. Serialised with Bridge.JsonOpts, so these property names,
// camelCased, are the ones index.html reads; a test keeps the two in step.

/// <summary>A fresh scan: the watcher fired, or the board asked.</summary>
public sealed record SessionsPayload(List<SessionInfo> Sessions, FolderDiagnostic Diagnostic);

/// <summary>Every session a running Claude Code process holds, and what it is doing
/// (see <see cref="LiveSessions"/>). Sent whole, after the opening state and
/// whenever it changes; a session that isn't in it isn't running.</summary>
public sealed record LivePayload(List<LiveSession> Sessions);

/// <summary>A host-side condition for the status line; <paramref name="Level"/> is
/// <c>warn</c> or <c>ok</c>.</summary>
public sealed record NoticePayload(string Level, string Text);

/// <summary><paramref name="Text"/> is the usage windows, one per line, for the
/// Refresh button's tooltip; <paramref name="Json"/> is the usage endpoint's
/// response body verbatim for the toolbar's JSON viewer (null until the first
/// successful poll).</summary>
public sealed record UsagePayload(string Text, string? Json);

/// <summary>A native Ctrl+/− or Ctrl+scroll zoom happened; the board syncs its label.</summary>
public sealed record ZoomPayload(double Factor);

/// <summary>The title-bar text, for a board shown in a browser tab (the desktop
/// app puts it on its window instead).</summary>
public sealed record TitlePayload(string Text);

/// <summary>Text for the viewer's clipboard, for a board shown in a browser tab:
/// the host can't reach that clipboard, so the page writes it.</summary>
public sealed record ClipboardPayload(string Text);

/// <summary>The web host is stopping: send any save still waiting out its debounce
/// now (the desktop app runs <c>flushSave()</c> in the page directly).</summary>
public sealed record FlushPayload;

/// <summary>One prompt and everything Claude said in reply, as raw Markdown, each
/// half capped and flagged when it was.</summary>
public sealed record ExchangePayload(
    string Prompt, string? PromptTimestampUtc, bool PromptTruncated,
    string Reply, string? ReplyTimestampUtc, bool ReplyTruncated, int ReplyTurns);

/// <summary>The conversation tail, newest first. <paramref name="Tag"/> is the
/// request's, echoed so the board can route the reply; <paramref name="Omitted"/>
/// counts exchanges that didn't fit in <paramref name="MaxChars"/>, the ceiling
/// this read had, which the board names when it says so.</summary>
public sealed record ExchangesPayload(string Id, string? Tag, bool Found, IReadOnlyList<ExchangePayload> Exchanges, int Omitted, int MaxChars);

/// <summary>One session's hits; <paramref name="Truncated"/> when the per-file cap was reached.</summary>
public sealed record FindGroupPayload(string Id, List<SessionSearcher.LineMatch> Matches, bool Truncated);

/// <summary>Search results in board order. <paramref name="Error"/> replaces
/// results for a query that couldn't be compiled (an invalid regex).</summary>
public sealed record FindResultsPayload(
    string Query, IReadOnlyList<FindGroupPayload> Groups, int FilesSearched, int TotalMatches,
    bool Capped = false, string? Error = null);

/// <summary>The answer to a saveImage or a saveFile, carrying its
/// <paramref name="Token"/> back: the <c>file:///</c> reference to write into the
/// note, or why there isn't one.</summary>
public sealed record ImageSavedPayload(string? Token, string? Id, bool Ok, string? Uri, string? Error);

/// <summary>What git says each clone currently holds.</summary>
public sealed record GitInventoryPayload(List<GitInventory.RepoInventory> Repos);

/// <summary>What the store folder holds, for the maintenance panel (see <see cref="StoreStats"/>).</summary>
public sealed record StoreStatsPayload(
    long StoreBytes, string StorePath,
    int SnapshotCount, long SnapshotBytes, string BackupDirectory,
    int ImageCount, long ImageBytes, long LogBytes);

/// <summary>What the purge did (see <see cref="SessionPurger"/>): the sessions whose
/// transcripts went to the Recycle Bin, the ones it would not or could not touch
/// and why, and the side folders of purged sessions that stayed where they were.</summary>
public sealed record PurgeSessionsPayload(
    int OlderThanDays, List<string> Purged, List<PurgeSkipped> Skipped, List<string> Leftovers);

/// <summary>A session the purge left alone, and why, in words for the board to show.</summary>
public sealed record PurgeSkipped(string Id, string Reason);
