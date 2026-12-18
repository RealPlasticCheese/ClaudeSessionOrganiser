using System.Diagnostics;
using System.Text;
using System.Text.Json;

namespace SessionOrganiser;

/// <summary>What a <see cref="BoardHost"/> can be given in place of the defaults —
/// the real app takes them all as they are; tests swap the clock, the usage
/// endpoint and the projects folder, and shorten the debounces.</summary>
public sealed record BoardHostOptions
{
    /// <summary>The URL the image cache is served from, ending in a slash (see
    /// <see cref="StatePayload.ImagesBase"/>). The desktop app's virtual host by default.</summary>
    public string ImagesBase { get; init; } = "https://img.local/";

    /// <summary>What "now" is for the usage poll's pacing, and what the timers run on.</summary>
    public TimeProvider Clock { get; init; } = TimeProvider.System;

    /// <summary>Reads the Claude usage endpoint. Never throws (see <see cref="ClaudeUsage.FetchAsync"/>).</summary>
    public Func<Task<ClaudeUsage.UsageSnapshot>> FetchUsage { get; init; } = ClaudeUsage.FetchAsync;

    /// <summary>Where <c>addAllProjects</c> looks: Claude Code's projects folder.</summary>
    public string ProjectsDirectory { get; init; } = Store.ProjectsDirectory;

    /// <summary>How long the sessions folders must be quiet before a rescan.</summary>
    public TimeSpan FolderDebounce { get; init; } = TimeSpan.FromMilliseconds(500);

    /// <summary>How long organiser.json must be quiet before a hand edit is adopted.</summary>
    public TimeSpan StoreDebounce { get; init; } = TimeSpan.FromMilliseconds(400);

    /// <summary>Where Claude Code keeps a file per running process (see <see cref="LiveSessions"/>).</summary>
    public string LiveSessionsDirectory { get; init; } = LiveSessions.DefaultDirectory;

    /// <summary>How long that folder must be quiet before it is read again.</summary>
    public TimeSpan LiveDebounce { get; init; } = TimeSpan.FromMilliseconds(200);

    /// <summary>How often that folder is read whether or not it changed: a process
    /// that crashed leaves its file behind and never writes to it again.</summary>
    public TimeSpan LivePoll { get; init; } = TimeSpan.FromSeconds(10);

    /// <summary>Removes what the maintenance panel's purge sends: the paths to go →
    /// null when they went, else why not. The Recycle Bin by default (see
    /// <see cref="RecycleBin.Send"/>); tests delete instead, so nothing lands in the
    /// machine's Recycle Bin.</summary>
    public Func<IReadOnlyList<string>, string?> Recycle { get; init; } = RecycleBin.Send;

    /// <summary>Where the purge looks for a session's temp workspace: <c>%TEMP%</c>
    /// when null, as Claude Code uses.</summary>
    public string? TempRoot { get; init; }
}

/// <summary>
/// The board's host: every message handler, the folder scan and its watchers, the
/// store and its saves, the usage poll — everything that does the file work the
/// page can't. The desktop window and the web host each wrap one of these, so the
/// board behaves the same in both; what differs (delivering a message, the title,
/// the clipboard, dialogs, zoom, the manual) goes through <see cref="IBoardShell"/>.
/// <para>
/// One thread owns the store: every <see cref="IBridgeHost"/> method, <see cref="Start"/>,
/// <see cref="ClientConnected"/>, <see cref="SetWindowPlacement"/> and
/// <see cref="Shutdown"/> must be called on <see cref="IHostLoop"/>'s thread, and
/// everything the host starts — watcher events, timers, pool reads — comes back
/// to it through that loop.
/// </para>
/// </summary>
public sealed class BoardHost : IBridgeHost
{
    private readonly IBoardShell _shell;
    private readonly IHostLoop _loop;
    private readonly BoardHostOptions _options;
    private readonly TimeProvider _clock;

    private OrganiserStore _store;
    private readonly List<FileSystemWatcher> _watchers = [];     // one per watched folder
    private readonly Debouncer _folderDebounce;
    // Second watcher, on organiser.json itself: a hand edit while the app is open
    // used to be overwritten by the next UI save. See StartStoreWatcher.
    private FileSystemWatcher? _storeWatcher;
    private readonly Debouncer _storeDebounce;
    // Third, on Claude Code's running-process files, with a poll beside it. See ReadLiveAsync.
    private readonly LiveSessions _live = new();
    private FileSystemWatcher? _liveWatcher;
    private readonly Debouncer _liveDebounce;
    private ITimer? _liveTimer;
    private List<LiveSession> _liveNow = [];
    private string? _liveSentJson;
    private bool _liveReading, _liveQueued;
    private ITimer? _usageTimer;
    private ClaudeUsage.UsageSnapshot? _lastGoodUsage;
    private DateTime _usageNextFetch = DateTime.MinValue;
    private DateTime _usageLastFetch = DateTime.MinValue;
    private int _usageFailures;
    private bool _usageFetching;
    // Both halves of the title suffix arrive independently — the board's card
    // counts on a web message, the usage windows from the poller — so each is
    // held here and the title is rebuilt from whichever we have.
    private string? _titleCounts;
    private string _titleUsage = "usage n/a";
    // Close handshake: the shell asks the page to flush its debounced save and
    // waits for it to arrive here (see NextSave).
    private TaskCompletionSource<bool>? _saveSeen;
    // Whether the last store save failed, so the UI can be told once when it
    // recovers rather than on every successful save.
    private bool _saveFailing;
    // The file on disk this host persists to, and the image cache beside it.
    private readonly Store _storeFile;
    private readonly SessionImages _images;
    // The reader's per-file cache, loaded from beside the store at start and written
    // back as scans change it, so a restart parses only what changed while closed.
    private readonly ParseCache _parseCache = new();
    private DateTime _parseCacheSavedUtc = DateTime.MinValue;
    private static readonly TimeSpan ParseCacheSaveEvery = TimeSpan.FromMinutes(1);
    // The store's single background writer: every save is serialised here, on the
    // thread that owns the store, and written over there; a burst is one write.
    private readonly SaveQueue _saves;
    private bool _shutDown;

    /// <param name="storeFile">The store this host persists to, built once at
    /// startup so every path — the file, its backups, the image cache, the
    /// browser profile — comes from one place. It is loaded here.</param>
    /// <param name="shell">The surface the board is shown in.</param>
    /// <param name="loop">The thread that owns the store; the constructor is called on it.</param>
    public BoardHost(Store storeFile, IBoardShell shell, IHostLoop loop, BoardHostOptions? options = null)
    {
        _storeFile = storeFile;
        _shell = shell;
        _loop = loop;
        _options = options ?? new BoardHostOptions();
        _clock = _options.Clock;
        _images = new SessionImages(storeFile.ImagesDirectory);
        _saves = new SaveQueue(storeFile);
        _saves.Completed += OnSaveCompleted;
        _store = storeFile.Load();
        _parseCache.Load(storeFile.ParseCachePath);
        _folderDebounce = new Debouncer(loop, _options.FolderDebounce, PushSessions, _clock);
        _storeDebounce = new Debouncer(loop, _options.StoreDebounce, OnStoreFileQuiet, _clock);
        _liveDebounce = new Debouncer(loop, _options.LiveDebounce, ReadLive, _clock);
    }

    /// <summary>The store as the host holds it now. The board's saves replace the
    /// instance, so read it when it is needed rather than keeping it.</summary>
    public OrganiserStore Store => _store;

    /// <summary>The image cache folder, for the shell to serve.</summary>
    public string ImagesDirectory => _images.Root;

    /// <summary>
    /// Start watching: the sessions folders, organiser.json itself and the files
    /// Claude Code keeps for its running sessions. Then age out
    /// cached images nothing points at any more — once per start, and off the
    /// owning thread, since it walks a folder and deletes, and neither the board nor
    /// the first scan is waiting on the answer. What must NOT happen off that
    /// thread is reading the store, so the text the prune consults is gathered
    /// here, while nothing can be editing it.
    /// </summary>
    public void Start()
    {
        StartWatchers(_store.Roots);
        StartStoreWatcher();
        StartLive();
        var referenced = ImageReferences();
        _ = Task.Run(() => PruneImageCache(referenced));
    }

    /// <summary>
    /// A new page has taken the board — the web host's next tab. Until it says
    /// <c>ready</c> it has no store, so a rescan must not reach it as a bare
    /// <c>sessions</c> update; and it has no title yet, so it gets the current one.
    /// </summary>
    public void ClientConnected()
    {
        _stateSent = false;
        UpdateTitle();
    }

    /// <summary>
    /// A task that completes when the board's next <c>save</c> has been taken in —
    /// the close handshake, which asks the page to flush its debounced save and
    /// waits for it before the last write.
    /// </summary>
    public Task NextSave()
    {
        _saveSeen = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        return _saveSeen.Task;
    }

    /// <summary>Everything queued for the disk so far, landed (or failed).</summary>
    public Task FlushSavesAsync() => _saves.FlushAsync();

    /// <summary>Record where the desktop window was, and queue the save that keeps
    /// it; <see cref="Shutdown"/> waits for the writer and parks the store for the
    /// next start if the last write failed.</summary>
    public void SetWindowPlacement(WindowPlacement placement)
    {
        _store.Window = placement;
        SaveStore();
    }

    /// <summary>
    /// Stop: the watchers, the debounces and the poll; then the one save with no
    /// "make another change to retry" after it — wait for the writer, and if the
    /// disk still refused, park the store as an emergency copy for the next start
    /// to adopt. Then the parse cache, so a restart doesn't re-read every file.
    /// </summary>
    public void Shutdown()
    {
        if (_shutDown) return;
        _shutDown = true;
        // The watchers before the debounces they feed, so no event arrives at one
        // that has gone.
        foreach (var w in _watchers) w.Dispose();
        _watchers.Clear();
        _storeWatcher?.Dispose();
        _liveWatcher?.Dispose();
        _liveTimer?.Dispose();
        _folderDebounce.Dispose();
        _storeDebounce.Dispose();
        _liveDebounce.Dispose();
        _usageTimer?.Dispose();
        if (!_saves.FlushAsync().Wait(TimeSpan.FromSeconds(5)) || !_saves.LastWriteOk)
            _storeFile.WriteEmergencyCopy(_store);
        SaveParseCache(force: true);
    }

    /// <summary>How long a cached image survives without being touched. For a
    /// screenshot lifted out of a transcript it is only a cache — the transcript
    /// still holds the bytes, and re-opening the report writes it back — so this is
    /// about disk, not about keeping anything. A picture pasted or dropped into a
    /// note has no other copy, but it is named in that note, and an image a card's
    /// notes point at is exempt whatever its age.</summary>
    private static readonly TimeSpan ImageCacheKeepFor = TimeSpan.FromDays(60);

    /// <summary>Every card's summary notes and status note — the two fields a pulled
    /// exchange can end up in (the first is also where a pasted or dropped picture
    /// goes), and so the only places an image reference can be written down. Read
    /// on the owning thread; see the caller.</summary>
    private List<string> ImageReferences()
    {
        try
        {
            return _store.Cards.Values
                .SelectMany(c => new[] { c.Notes, c.Description })
                .Where(t => !string.IsNullOrEmpty(t))
                .Select(t => t!)
                .ToList();
        }
        catch (Exception ex)
        {
            Log.Warn("BoardHost.ImageReferences", ex);
            return [];
        }
    }

    private void PruneImageCache(List<string> referenced)
    {
        try
        {
            _images.Prune(referenced, ImageCacheKeepFor);
        }
        catch (Exception ex)
        {
            Log.Warn("BoardHost.PruneImageCache", ex);
        }
    }

    // ---- Messaging ---------------------------------------------------------
    //
    // The board's messages arrive as JSON. BridgeRouter parses each into its typed
    // record (Inbound) and calls the matching IBridgeHost method below; anything
    // unknown, malformed or incomplete is dropped and logged there, and a handler
    // that throws is logged rather than allowed to take the bridge down. Nothing
    // in this class reads a JsonElement.

    private static Task Done => Task.CompletedTask;

    Task IBridgeHost.Ready(Inbound.Ready m)
    {
        PushState();
        StartUsagePolling();
        if (_storeFile.ReadOnly)
            Post(Push.Notice, new NoticePayload("warn", _storeFile.ReadOnlyReason ?? "organiser.json is read-only."));
        return Done;
    }

    Task IBridgeHost.Refresh(Inbound.Refresh m) { PushSessions(); return Done; }
    Task IBridgeHost.RefreshUsage(Inbound.RefreshUsage m) { _ = RefreshUsageAsync(force: true); return Done; }
    Task IBridgeHost.Counts(Inbound.Counts m) { ShowCountsInTitle(m.Text); return Done; }
    Task IBridgeHost.Browse(Inbound.Browse m) { if (string.IsNullOrWhiteSpace(m.Path)) BrowseFolder(); else AddFolder(m.Path); return Done; }
    Task IBridgeHost.SetRoot(Inbound.SetRoot m) { SetRoots(new[] { m.Path! }); return Done; }
    Task IBridgeHost.RemoveRoot(Inbound.RemoveRoot m) { SetRoots(_store.Roots.Where(r => !string.Equals(r, m.Path, StringComparison.OrdinalIgnoreCase))); return Done; }
    Task IBridgeHost.AddAllProjects(Inbound.AddAllProjects m) { AddAllProjects(); return Done; }
    Task IBridgeHost.OpenFolder(Inbound.OpenFolder m) { OpenSessionInExplorer(m.Id!); return Done; }
    Task IBridgeHost.CopySessionPath(Inbound.CopySessionPath m) { CopySessionPath(m.Id!, m.Prefix); return Done; }
    Task IBridgeHost.OpenVsCode(Inbound.OpenVsCode m) { OpenSessionInVsCode(m.Id!); return Done; }
    Task IBridgeHost.OpenScratchpad(Inbound.OpenScratchpad m) { OpenSessionScratchpad(m.Id!); return Done; }
    Task IBridgeHost.NewVsCodeSession(Inbound.NewVsCodeSession m) { NewSessionInVsCode(); return Done; }
    Task IBridgeHost.ForkSession(Inbound.ForkSession m) { ForkSessionInTerminal(m.Id!, m.NewId!, m.Prompt); return Done; }

    async Task IBridgeHost.ForkSessionCopy(Inbound.ForkSessionCopy m)
    {
        // Fork by copying the transcript, its sidecar folder and its temp workspace
        // (SessionForker). The paths come off the store here, on the owning thread;
        // the copy — a whole transcript, possibly tens of megabytes, plus two folders —
        // runs on the pool. The watcher sees the new .jsonl and the card appears.
        var locator = Locator;
        var (id, newId) = (m.Id!, m.NewId!);
        if (locator.Resolve(id) is not { } file) return;
        var project = locator.ProjectOf(file);
        var (from, to) = (locator.TempWorkspaceIn(project, id), locator.TempWorkspaceIn(project, newId));
        await Task.Run(() => SessionForker.CopyFork(file, id, newId, from, to));
    }

    Task IBridgeHost.RenameSession(Inbound.RenameSession m) { RenameSession(m.Id!, m.Title); return Done; }
    Task IBridgeHost.SetZoom(Inbound.SetZoom m) { _shell.SetZoom(m.Factor!.Value); return Done; }
    Task IBridgeHost.OpenFileAtLine(Inbound.OpenFileAtLine m) { OpenFileAtLineInVsCode(m.Id!, m.Line, m.Col); return Done; }

    async Task IBridgeHost.GetExchanges(Inbound.GetExchanges m)
    {
        // The report asks for every visible session's tail at once, and a pull for
        // one; each is a transcript read — tens of megabytes for a long session. The
        // file is resolved here, on the thread that owns the store, and read on the
        // pool (ExchangeReply), so a dozen sections opening never stalls typing.
        // Replies land as each read finishes; the board matches them by id.
        var file = Locator.Resolve(m.Id);
        var (id, count, tag, one) = (m.Id!, m.Count, m.Tag, m.OneSession);
        var reply = await Task.Run(() => ExchangeReply.Build(id, tag, file, count, _images, one));
        Post(Push.Exchanges, reply);
    }

    Task IBridgeHost.OpenUrl(Inbound.OpenUrl m) { Shell.OpenUrl(m.Url); return Done; }
    Task IBridgeHost.RevealPath(Inbound.RevealPath m) { Shell.RevealPath(m.Path); return Done; }

    Task IBridgeHost.GitInventory(Inbound.GitInventory m)
    {
        // The branches report's "check against git" filter. The reflogs GitTrees
        // reads outlive the branches they describe, which is exactly right for
        // history and exactly wrong for a cleanup list — so this asks git what each
        // clone still holds. Off the owning thread: it is a process per clone.
        var roots = m.Roots!.Where(r => r is not null).ToList();
        _ = Task.Run(() => Post(Push.GitInventory, new GitInventoryPayload(GitInventory.ReadAll(roots))));
        return Done;
    }

    Task IBridgeHost.GitDelete(Inbound.GitDelete m)
    {
        // The branches report's delete buttons — the one thing in this app that
        // changes a repository. The UI has already greyed out everything it knows
        // better than to offer and confirmed the exact command with the user;
        // GitInventory.Delete guards it again anyway, and hands back git's own
        // words either way. The force flag is only ever set by the UI's second,
        // informed confirmation.
        _ = Task.Run(() => Post(Push.GitDelete, GitInventory.Delete(m.Kind, m.Root, m.Branch, m.Path, m.Force)));
        return Done;
    }

    Task IBridgeHost.FindPr(Inbound.FindPr m)
    {
        // The branch-row submenu's Azure DevOps lookup. All the work — resolving
        // the remote, querying by source branch, reporting — happens in the console
        // window AzureDevOps opens. The sha is the session's latest commit on the
        // branch: the no-PR fallback.
        AzureDevOps.OpenPrFinder(m.RepoRoot, m.Path, m.Branch!, m.Sha);
        return Done;
    }

    Task IBridgeHost.OpenStore(Inbound.OpenStore m) { OpenStoreFile(); return Done; }
    Task IBridgeHost.OpenDocs(Inbound.OpenDocs m) { _shell.OpenDocs(_store.Theme); return Done; }
    Task IBridgeHost.OpenStoreFolder(Inbound.OpenStoreFolder m) { OpenStoreFolder(); return Done; }
    Task IBridgeHost.ReloadStore(Inbound.ReloadStore m) { ReloadStoreFromDisk(); return Done; }

    Task IBridgeHost.Snapshot(Inbound.Snapshot m)
    {
        // The maintenance panel asks for this before it removes cards, so Backups\
        // holds the store as it was. The panel's own save follows on the bridge, so
        // the copy taken here is of the file before the removal.
        var name = _storeFile.SnapshotNow();
        Post(Push.Notice, name is null
            ? new NoticePayload("warn", "No snapshot was written: organiser.json has not been saved yet, or the Backups folder could not be written.")
            : new NoticePayload("ok", $"Snapshot written: {name}"));
        return Done;
    }

    Task IBridgeHost.StoreStats(Inbound.StoreStats m)
    {
        // A folder walk (the image cache can hold thousands of files): off the owning thread.
        var storeFile = _storeFile;
        _ = Task.Run(() => Post(Push.StoreStats, StoreStats.Compute(storeFile)));
        return Done;
    }

    async Task IBridgeHost.PurgeSessions(Inbound.PurgeSessions m)
    {
        // The maintenance panel's purge — the one message that removes a session's
        // files. The board has picked hidden sessions old enough to go and the person
        // has confirmed them; SessionPurger checks each again against what is known
        // here (the card still hidden, the transcript old enough, no process holding
        // it) and sends the files to the Recycle Bin. The cards' flags and the running
        // ids are copied off the store on this thread; the checks and the deletes run
        // on the pool. The answer goes back before the rescan, so the board removes
        // the cards it no longer needs before the scan shows their sessions gone.
        var locator = Locator;
        var days = m.OlderThanDays;
        var ids = m.Ids!.ToList();
        var cards = new Dictionary<string, SessionPurger.CardFlags>(StringComparer.Ordinal);
        foreach (var id in ids)
            if (id is not null && _store.Cards.TryGetValue(id, out var c))
                cards[id] = new SessionPurger.CardFlags(c.Hidden, c.Deleted, c.NonClaude);
        var live = _liveNow.Select(l => l.Id).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var claudeDir = Path.GetDirectoryName(_options.ProjectsDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)) ?? "";
        var now = _clock.GetUtcNow().UtcDateTime;
        var (recycle, tempRoot) = (_options.Recycle, _options.TempRoot);

        var result = await Task.Run(() =>
        {
            var (targets, skipped) = SessionPurger.Plan(ids, days, cards, locator, live, claudeDir, now, tempRoot);
            return SessionPurger.Execute(days, targets, skipped, recycle);
        });
        Log.Info("BoardHost.PurgeSessions", $"older than {days} days: {result.Purged.Count} purged, {result.Skipped.Count} skipped, {result.Leftovers.Count} side folders left");
        Post(Push.PurgeSessions, result);
        if (result.Purged.Count > 0) DebouncedPush();
    }
    Task IBridgeHost.SaveTextFile(Inbound.SaveTextFile m) { SaveTextFile(m.SuggestedName, m.Text); return Done; }

    Task IBridgeHost.SaveImage(Inbound.SaveImage m)
    {
        // A picture pasted or dropped into a card's summary notes. The page can
        // read the clipboard or a dropped file but can't write one, so the bytes
        // come here as base64 and go into the store a transcript's screenshots use
        // — the reference that goes back draws exactly like theirs. Off the owning
        // thread: a big image is megabytes to decode, hash and write. Always
        // answers, and echoes the page's token, so the placeholder waiting in the
        // note is always resolved one way or the other.
        _ = Task.Run(() =>
        {
            var (uri, error) = _images.SaveForNotes(m.Id, m.Base64, m.MediaType);
            Post(Push.ImageSaved, new ImageSavedPayload(m.Token, m.Id, uri != null, uri, error));
        });
        return Done;
    }

    Task IBridgeHost.SaveFile(Inbound.SaveFile m)
    {
        // Any other file dropped on a card's summary notes: the same trip as a
        // picture, into the same store under its own name, and the same answer —
        // the page links to it rather than drawing it.
        _ = Task.Run(() =>
        {
            var (uri, error) = _images.SaveFileForNotes(m.Id, m.Name, m.Base64);
            Post(Push.ImageSaved, new ImageSavedPayload(m.Token, m.Id, uri != null, uri, error));
        });
        return Done;
    }

    Task IBridgeHost.Save(Inbound.Save m)
    {
        // The UI owns the organiser state and sends the whole store back on every
        // change; we persist it verbatim. The folders, window placement and the
        // worktree registry are owned by us (the host), not the web UI — it doesn't
        // send them back, so carry the current values forward or this save would
        // null them. Losing the registry would cost every pruned worktree its
        // branch name for good.
        var incoming = m.Store!;
        incoming.Roots = _store.Roots;
        incoming.Window = _store.Window;
        incoming.Worktrees = _store.Worktrees;
        _store = incoming;
        SaveStore();
        _saveSeen?.TrySetResult(true);
        return Done;
    }

    // ---- Scanning ----------------------------------------------------------
    //
    // Reading the folder is the one genuinely expensive thing this app does — a
    // few hundred megabytes of transcript, parsed line by line — and a scan runs
    // on every file-watcher tick, which on an active machine is every few
    // seconds. Doing that on the UI thread stalled the whole window, including
    // typing into the board, because WebView2's input is pumped by that thread:
    // keystrokes queued and arrived in a burst when the scan finished.
    //
    // So the read happens on the thread pool and only the parts that touch shared
    // host state come back to the owning thread. The reader keeps its own per-file
    // cache, so a tick that grew one transcript re-parses one transcript.

    /// <summary>A scan is in flight; another request coalesces into <see cref="_scanQueued"/>.</summary>
    private bool _scanBusy;

    /// <summary>A request arrived mid-scan. One follow-up pass covers any number of them.</summary>
    private bool _scanQueued;

    /// <summary>…and at least one of those wanted the full state payload.</summary>
    private bool _queuedAsState;

    /// <summary>The board has had its opening "state" message, so it has a store to
    /// apply a bare "sessions" update against.</summary>
    private bool _stateSent;

    private void PushState() => _ = ScanAndPushAsync(asState: true);

    private void PushSessions() => _ = ScanAndPushAsync(asState: false);

    /// <summary>
    /// Scan the folder, label each session with the git trees it worked in, and
    /// send the result to the board. The labelling is done here rather than in the
    /// reader because it needs the disk, and it's persisted immediately when it
    /// learns something: a worktree's branch can only be read while the worktree
    /// exists, so the scan that first sees one is the only chance to write it down.
    /// <para>
    /// Only the read is backgrounded. <see cref="GitTrees.Attach"/> writes the
    /// worktree registry into the live store and persists it, and the store is
    /// also written by the message handlers — so it stays on the owning thread and
    /// one thread owns the store. Its own disk work is a reflog per tree, which is
    /// kilobytes.
    /// </para>
    /// </summary>
    private async Task ScanAndPushAsync(bool asState)
    {
        if (_scanBusy)
        {
            _scanQueued = true;
            _queuedAsState |= asState;
            return;
        }

        _scanBusy = true;
        try
        {
            while (true)
            {
                // Read the store's scan settings here, on the thread that owns
                // them, rather than from the background closure.
                var roots = _store.Roots.ToList();
                var patterns = _store.EffectiveSessionPatterns();
                var recursive = _store.SessionSearchRecursive;

                var cache = _parseCache;
                var sw = Stopwatch.StartNew();
                var scan = await Task.Run(
                    () => SessionReader.ScanFolders(roots, patterns, recursive, cache));
                Log.Info("Scan", $"{scan.Sessions.Count} sessions from {scan.Diagnostic.MatchedFiles} files in {roots.Count} folder(s) in {sw.ElapsedMilliseconds} ms "
                               + $"({cache.Hits} cached, {cache.Resumed} resumed, {cache.Parsed} parsed)");

                // The folders can change while a scan is in flight, and this one
                // read the old list. SetRoots always asks for a fresh push, so there
                // is a pass behind us that read the right one — say nothing and let
                // it speak, rather than flashing the old folders' cards.
                if (_scanQueued && !roots.SequenceEqual(_store.Roots, StringComparer.OrdinalIgnoreCase))
                {
                    _scanQueued = false;
                    // This pass posted nothing, so whatever it was asked for is
                    // still owed — carry it into the next one rather than replacing it.
                    asState |= _queuedAsState;
                    _queuedAsState = false;
                    continue;
                }

                if (GitTrees.Attach(scan.Sessions, _store)) SaveStore();
                SaveParseCache(force: false);

                if (asState)
                {
                    Post(Push.State, new StatePayload
                    {
                        Root = _store.Root,
                        Roots = _store.Roots,
                        Sessions = scan.Sessions,
                        Store = _store,
                        Diagnostic = scan.Diagnostic,
                        ImagesRoot = _images.RootUri,
                        ImagesBase = _options.ImagesBase,
                    });
                    _stateSent = true;
                    // A new page knows nothing of what's running until told, and
                    // the folder may not change again for a while.
                    PostLive(force: true);
                }
                else if (_stateSent)
                {
                    Post(Push.Sessions, new SessionsPayload(scan.Sessions, scan.Diagnostic));
                }
                // Otherwise the board hasn't had its opening state yet: a bare
                // "sessions" message would reach it before it has a store to apply
                // it to. Drop it — the state push on its way carries the same scan.

                if (!_scanQueued) break;
                _scanQueued = false;
                asState = _queuedAsState;
                _queuedAsState = false;
            }
        }
        finally
        {
            _scanBusy = false;
        }
    }

    /// <summary>
    /// Write the parse cache beside the store: at most once a minute while scans
    /// keep changing it — the watcher ticks every few seconds and the file is a few
    /// hundred kilobytes — and once more, synchronously, at shutdown. Off the owning
    /// thread otherwise; the cache is safe to snapshot while a scan runs.
    /// </summary>
    private void SaveParseCache(bool force)
    {
        if (!_parseCache.Dirty) return;
        var now = UtcNow;
        if (!force && now - _parseCacheSavedUtc < ParseCacheSaveEvery) return;
        _parseCacheSavedUtc = now;
        var path = _storeFile.ParseCachePath;
        if (force) _parseCache.Save(path);
        else _ = Task.Run(() => _parseCache.Save(path));
    }

    private DateTime UtcNow => _clock.GetUtcNow().UtcDateTime;

    // ---- Claude usage ------------------------------------------------------
    //
    // The usage endpoint rate-limits (it 429s under a tight poll), and the two
    // windows move slowly anyway, so we ask every five minutes and back off hard
    // when it complains. The UI shows each window's reset as a wall-clock time
    // rather than a countdown, so nothing goes stale between polls.

    private static readonly TimeSpan UsageTick = TimeSpan.FromMinutes(1);
    internal static readonly TimeSpan UsageInterval = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan UsageMaxBackoff = TimeSpan.FromMinutes(30);

    // A click on the readout is deliberate, so it skips the interval - but not
    // so far that a flurry of clicks can rate-limit us.
    internal static readonly TimeSpan UsageForcedFloor = TimeSpan.FromSeconds(15);

    private void StartUsagePolling()
    {
        // "ready" arrives again whenever the page reloads; don't stack timers.
        _usageTimer ??= _clock.CreateTimer(_ => _loop.Post(() => _ = RefreshUsageAsync()), null, UsageTick, UsageTick);
        _ = RefreshUsageAsync(force: true);
    }

    private async Task RefreshUsageAsync(bool force = false)
    {
        var now = UtcNow;
        if (_usageFetching) return;
        if (now < (force ? _usageLastFetch + UsageForcedFloor : _usageNextFetch)) return;

        _usageFetching = true;
        _usageLastFetch = now;
        try
        {
            // FetchAsync never throws - it reports failures as an unavailable
            // snapshot so the UI can explain itself rather than just going blank.
            var snapshot = await _options.FetchUsage();

            if (snapshot.Unavailable is null)
            {
                _lastGoodUsage = snapshot;
                _usageFailures = 0;
                _usageNextFetch = UtcNow + UsageInterval;
                ShowUsageInTitle(snapshot);
                return;
            }

            // Back off geometrically, and keep the last good figures on screen
            // with the reason attached rather than blanking a working readout.
            _usageFailures++;
            var backoff = TimeSpan.FromTicks(Math.Min(
                UsageMaxBackoff.Ticks,
                UsageInterval.Ticks * (1L << Math.Min(_usageFailures, 3))));
            _usageNextFetch = UtcNow + backoff;

            ShowUsageInTitle(_lastGoodUsage is null
                ? snapshot
                : _lastGoodUsage with { Unavailable = snapshot.Unavailable });
        }
        finally
        {
            _usageFetching = false;
        }
    }

    // The usage readout lives in the window title rather than on the board, so
    // it costs the toolbar nothing. Reset points are shown as a wall-clock time
    // rather than a countdown, so they don't shift between polls - bare time for
    // the 5-hour window (always today), weekday-prefixed for the 7-day one.
    // Only these two go in the title — the rest of the response is behind the
    // toolbar's JSON viewer.
    internal const string BaseTitle = "Claude Session Organiser";

    private void ShowUsageInTitle(ClaudeUsage.UsageSnapshot? u)
    {
        var parts = new List<string>(2);
        if (ClaudeUsage.UsagePart("5h", u?.FiveHour, withDay: false) is { } five) parts.Add(five);
        // The weekly window is the one readers look for, so when the server sends
        // no figure for it say so outright - dropping it silently reads as a bug
        // in here rather than as an absent number over there. An enterprise or
        // team seat is the usual reason: the weekly cap is pooled at the
        // organisation and the per-seat endpoint carries no figure to show.
        string? whyNoWeekly = null;
        if (ClaudeUsage.UsagePart("7d", u?.SevenDay, withDay: true) is { } seven)
            parts.Add(seven);
        else if (u?.FiveHour is not null)
        {
            parts.Add("7d n/a");
            whyNoWeekly = "7d n/a - the usage API reports no weekly window for this account.";
        }
        // The same two windows, one per line, for the Refresh button's tooltip — the
        // title bar truncates when the window is narrow, and has no room to say why
        // a window is missing. The response body rides along verbatim for the JSON
        // viewer: the title carries these two and nothing else, so everything the
        // response also holds — per-model caps, the credit pool, whatever ships
        // next — stays one click away instead of crowding the title bar.
        Post(Push.Usage, new UsagePayload(
            parts.Count == 0 ? "" : string.Join("\n", parts)
                + (whyNoWeekly is null ? "" : "\n\n" + whyNoWeekly)
                + (u?.Unavailable is null ? "" : "\n(last known: " + u.Unavailable + ")"),
            u?.Raw));

        if (parts.Count == 0)
            _titleUsage = "usage n/a";
        else
            // A reason alongside real figures means the last poll failed and these
            // are the previous ones - say so rather than silently pretending.
            _titleUsage = string.Join("  |  ", parts) + (u?.Unavailable is null ? "" : "  (last known)");

        UpdateTitle();
    }

    // The board's "N sessions / M items" readout lives in the title bar too, ahead
    // of the usage windows. The web UI owns the counting (it knows which cards are
    // deleted, hidden or non-Claude) and posts the finished string.
    private void ShowCountsInTitle(string? counts)
    {
        _titleCounts = string.IsNullOrWhiteSpace(counts) ? null : counts.Trim();
        UpdateTitle();
    }

    private void UpdateTitle()
    {
        var suffix = _titleCounts is null ? _titleUsage : $"{_titleCounts}  |  {_titleUsage}";
        _shell.SetTitle($"{BaseTitle}  —  {suffix}");
    }

    /// <summary>
    /// Every routine save goes through here. The store is serialised now, on this
    /// thread, which owns it, and written by the queue's single background writer,
    /// so a burst of edits becomes one write of the latest state and the disk never
    /// holds up the owning thread. The outcome comes back through <see cref="OnSaveCompleted"/>.
    /// </summary>
    private void SaveStore() => _saves.Enqueue(_store);

    /// <summary>
    /// A write landed or failed (called on a pool thread). A failure reaches the
    /// user: the UI shows a persistent warning until a later write succeeds, at
    /// which point it is told once that things are fine again. The in-memory store
    /// is still current either way — the next change retries.
    /// </summary>
    private void OnSaveCompleted(bool ok, string? error) => _loop.Post(() =>
    {
        if (ok)
        {
            if (!_saveFailing) return;
            _saveFailing = false;
            Post(Push.Notice, new NoticePayload("ok", "Saved."));
            return;
        }
        _saveFailing = true;
        Log.Warn("Store.Save", null, error);
        Post(Push.Notice, new NoticePayload("warn",
            $"Could not save organiser.json: {error}. Changes are held in memory; fix the problem and make any change to retry."));
    });

    /// <summary>Ask where to save a text the UI built (a report export), then write
    /// it as UTF-8 without a BOM. The outcome goes back on the status line; a
    /// cancelled dialog is silent. Never throws.</summary>
    private void SaveTextFile(string? suggestedName, string? text)
    {
        if (text is null) return;
        try
        {
            var name = string.IsNullOrWhiteSpace(suggestedName) ? "export.md" : Path.GetFileName(suggestedName);
            if (_shell.PickSaveFile(name) is not { } file) return;
            File.WriteAllText(file, text, new UTF8Encoding(false));
            Post(Push.Notice, new NoticePayload("ok", $"Saved {Path.GetFileName(file)}."));
        }
        catch (Exception ex)
        {
            Log.Warn("BoardHost.SaveTextFile", ex);
            Post(Push.Notice, new NoticePayload("warn", "Could not save the file: " + ex.Message));
        }
    }

    private void Post(string type, object payload) => _shell.Post(Bridge.Envelope(type, payload));

    // ---- Folder selection --------------------------------------------------

    /// <summary>Browse adds a folder to the watched list. The picker starts where
    /// the last folder came from — Claude Code keeps one folder per project under
    /// one parent, so the next one is usually a sibling.</summary>
    private void BrowseFolder()
    {
        var last = _store.Roots.LastOrDefault(Directory.Exists);
        var start = last is null ? null : Path.GetDirectoryName(last);
        var initial = start is not null && Directory.Exists(start) ? start
                    : Directory.Exists(_options.ProjectsDirectory) ? _options.ProjectsDirectory : "";
        var chosen = _shell.PickFolder(initial);
        if (!string.IsNullOrWhiteSpace(chosen))
            SetRoots(_store.Roots.Append(chosen));
    }

    /// <summary>
    /// A folder the board named itself — a browser has no folder picker, so it asks
    /// for the path. It has to be a full path to a folder that exists: a picker
    /// can't produce anything else, and a typed one gets the same rule, with a
    /// status line instead of a silent nothing when it misses.
    /// </summary>
    private void AddFolder(string path)
    {
        var p = path.Trim().Trim('"').Trim();
        string? full = null;
        try
        {
            if (Path.IsPathRooted(p)) full = Path.GetFullPath(p);
        }
        catch (Exception ex)
        {
            Log.Warn("BoardHost.AddFolder", ex);
        }
        if (full is null || !Directory.Exists(full))
        {
            Post(Push.Notice, new NoticePayload("warn", $"Not added: \"{p}\" is not a folder on this machine. Give its full path."));
            return;
        }
        SetRoots(_store.Roots.Append(full));
    }

    /// <summary>Replace the watched folders — setRoot's one folder, or the board's
    /// list after an add or a remove — then persist, restart the watchers and push
    /// a fresh state.</summary>
    private void SetRoots(IEnumerable<string> roots)
    {
        _store.Roots = OrganiserStore.NormaliseRoots(roots);
        Log.Info("Roots", string.Join(" | ", _store.Roots));
        SaveStore();
        StartWatchers(_store.Roots);
        PushState();
    }

    /// <summary>Every folder under Claude Code's projects directory that holds a
    /// session file — one per project that has had a session — added to the list.</summary>
    private void AddAllProjects() =>
        SetRoots(_store.Roots.Concat(SessionLocator.ProjectFolders(_options.ProjectsDirectory, _store.EffectiveSessionPatterns())));

    /// <summary>
    /// Open Windows Explorer at the sessions folder with this session's file
    /// pre-selected, so the user can see exactly which file backs the card they
    /// clicked. The backing file is resolved against the configured patterns
    /// rather than assuming ".jsonl", so it keeps working if Claude's format
    /// changes; if it can't be found we just open the folder. The id is validated
    /// (see <see cref="SessionLocator.IsSafeId"/>) to keep the shell-out safe.
    /// </summary>
    private void OpenSessionInExplorer(string id)
    {
        var locator = Locator;
        var file = locator.Resolve(id);
        var folder = file is null ? locator.Roots.FirstOrDefault(Directory.Exists) : null;
        if (file is null && folder is null) return;
        Shell.OpenInExplorer(file != null ? $"/select,\"{file}\"" : $"\"{folder}\"");
    }

    /// <summary>
    /// Copy the full on-disk path of a session's .jsonl to the clipboard. The
    /// backing file is resolved the same way as "reveal in Explorer" (recursive
    /// search + configured patterns), so it reflects wherever the file actually
    /// lives; if it can't be found we fall back to the conventional
    /// "&lt;root&gt;\&lt;id&gt;.jsonl". The id is validated to keep this consistent
    /// with the other id-driven handlers. With a <paramref name="prefix"/> — the
    /// card's "id - title" — the copy is <c>prefix (path)</c>, and the path is
    /// quoted when it holds a character a command line would split or act on (see
    /// <see cref="Shell.QuotePathIfNeeded"/>); the bare path copy stays as it was.
    /// </summary>
    private void CopySessionPath(string id, string? prefix = null)
    {
        if (_store.Roots.Count == 0 || !SessionLocator.IsSafeId(id)) return;

        var locator = Locator;
        var file = locator.Resolve(id) ?? locator.ConventionalPath(id);
        _shell.CopyText(string.IsNullOrWhiteSpace(prefix)
            ? file
            : $"{prefix.Trim()} ({Shell.QuotePathIfNeeded(file)})");
    }

    /// <summary>
    /// Open the session's scratchpad folder in Explorer: the deepest existing
    /// segment of the per-session temp workspace Claude Code keeps (see
    /// <see cref="SessionLocator.ScratchpadFor"/>), so a session that never wrote
    /// one still lands somewhere sensible.
    /// </summary>
    private void OpenSessionScratchpad(string id)
    {
        if (Locator.ScratchpadFor(id) is { } target)
            Shell.OpenInExplorer($"\"{target}\"");
    }

    /// <summary>The session finder for the store's current scan settings — root,
    /// patterns, recursion — which the user can change while the app runs.</summary>
    private SessionLocator Locator => SessionLocator.For(_store);

    /// <summary>Resume the session in VS Code through the Claude Code extension's
    /// URI scheme (see <see cref="Shell.VsCodeSessionUri"/>).</summary>
    private void OpenSessionInVsCode(string id)
    {
        if (SessionLocator.IsSafeId(id))
            Shell.Launch(Shell.VsCodeSessionUri(id), "BoardHost.OpenSessionInVsCode");
    }

    /// <summary>Start a brand-new Claude Code session in VS Code.</summary>
    private void NewSessionInVsCode() =>
        Shell.Launch(Shell.VsCodeSessionUri(null), "BoardHost.NewVsCodeSession");

    /// <summary>
    /// Fork a session via the Claude CLI: a terminal window running
    /// <c>claude --resume &lt;id&gt; --fork-session --session-id &lt;newId&gt; ["prompt"]</c>,
    /// which clones the conversation into a brand-new session and leaves the
    /// terminal attached to the fork; the original is untouched. The web UI chose
    /// the fork's id — so it could seed the fork's card before the file exists —
    /// and both ids are re-validated here because they end up on a command line.
    /// The optional prompt is the fork's first message; the CLI writes the forked
    /// .jsonl on that first message, so a prompt is what makes the fork's card
    /// appear without the user typing into the terminal. The terminal starts in
    /// the session's own working directory, recovered from the transcript. How
    /// the command line is built is <see cref="Shell.ForkLaunch"/>.
    /// </summary>
    private void ForkSessionInTerminal(string id, string newId, string? prompt)
    {
        if (!SessionLocator.IsSafeId(id) || !SessionLocator.IsSafeId(newId)) return;

        var file = Locator.Resolve(id);
        if (file == null) return;

        var cwd = SessionLocator.ReadCwd(file);
        Shell.Start(Shell.ForkLaunch(Shell.ResolveClaudeCli(), id, newId, prompt, cwd), "BoardHost.ForkSessionInTerminal");
    }

    /// <summary>
    /// "Find in files": search across the session files the UI asked for. The web
    /// UI owns the notion of "visible" — it sends the exact set of session ids to
    /// search (already filtered by Hidden / date range / tags), the query and the
    /// match options. Ids are resolved to files on the owning thread (cheap — the
    /// common case is the exact "&lt;id&gt;.jsonl"), then the files are scanned on
    /// a background thread so a large search never freezes the window, and the
    /// grouped results posted back. Per-file matches are capped so one huge
    /// transcript can't dominate the results (the UI shows a "+" when capped).
    /// </summary>
    Task IBridgeHost.FindInFiles(Inbound.FindInFiles m)
    {
        var query = m.Query;
        if (string.IsNullOrEmpty(query))
        {
            Post(Push.FindResults, new FindResultsPayload("", Array.Empty<FindGroupPayload>(), 0, 0));
            return Done;
        }

        var re = SessionSearcher.Compile(query, new SessionSearcher.SearchOptions(m.MatchCase, m.Regex, m.WholeWord), out var reError);
        if (re is null)
        {
            Post(Push.FindResults, new FindResultsPayload(query, Array.Empty<FindGroupPayload>(), 0, 0, Error: reError));
            return Done;
        }

        // Resolve ids → files now, while we're on the owning thread and own _store.
        var locator = Locator;
        var targets = new List<(string Id, string Path)>();
        foreach (var id in m.Ids ?? [])
            if (id is not null && locator.Resolve(id) is { } file) targets.Add((id, file));

        const int MaxMatchesPerFile = 100;
        const int MaxMatchesTotal = 2000;
        _ = Task.Run(() =>
        {
            // Files are searched in parallel (each is independent) and the results
            // reassembled in the order the UI sent — board order — so the groups
            // read the same as before.
            var perFile = new SessionSearcher.FileResult?[targets.Count];
            Parallel.For(0, targets.Count,
                new ParallelOptions { MaxDegreeOfParallelism = Math.Max(2, Environment.ProcessorCount - 1) },
                i => perFile[i] = SessionSearcher.SearchFile(targets[i].Path, re, MaxMatchesPerFile));

            var groups = new List<FindGroupPayload>();
            var totalMatches = 0;
            var capped = false;
            for (var i = 0; i < targets.Count; i++)
            {
                var fr = perFile[i];
                if (fr is null || fr.Matches.Count == 0) continue;
                if (totalMatches >= MaxMatchesTotal) { capped = true; break; }
                totalMatches += fr.Matches.Count;
                groups.Add(new FindGroupPayload(targets[i].Id, fr.Matches, fr.Truncated));
            }
            Post(Push.FindResults, new FindResultsPayload(query, groups, targets.Count, totalMatches, capped));
        });
        return Done;
    }

    /// <summary>
    /// Open a session's .jsonl in VS Code with the caret on a specific line/column,
    /// via the built-in <c>vscode://file/&lt;path&gt;:&lt;line&gt;:&lt;col&gt;</c> URI — the
    /// same dispatch mechanism as <see cref="OpenSessionInVsCode"/>, but a plain
    /// file open (the find result points at the raw transcript record, not a
    /// resumable session). The id is validated and the path percent-encoded so it
    /// survives the URI; line/col are floored at 1.
    /// </summary>
    private void OpenFileAtLineInVsCode(string id, int line, int col)
    {
        if (Locator.Resolve(id) is { } file)
            Shell.Launch(Shell.BuildVsCodeFileUri(file, line, col), "BoardHost.OpenFileAtLineInVsCode");
    }

    /// <summary>
    /// Rename a session by appending a "custom-title" record to its .jsonl —
    /// the same mechanism the Claude Code VS Code extension uses (there is no
    /// external rename API), so the new title shows up both here and in VS
    /// Code's session list. The title is sanitised before it touches the file:
    /// CR/LF stripped (they'd break the one-record-per-line format) and length
    /// bounded. An empty title after trimming is treated as "no change" — the UI
    /// also treats Escape / empty as a cancel. The FileSystemWatcher picks up the
    /// write and pushes a refreshed list; the UI updated optimistically too, so
    /// the rename is visible immediately and confirmed on the next scan.
    /// </summary>
    private void RenameSession(string id, string? title)
    {
        if (SessionWriter.CleanTitle(title) is not { } clean) return;
        if (Locator.Resolve(id) is { } file)
            SessionWriter.AppendCustomTitle(file, id, clean);
    }

    /// <summary>
    /// Launch organiser.json in the user's default editor. If the file
    /// doesn't exist yet (no save has happened), reveal the store folder
    /// in Explorer instead so the user can still find it.
    /// </summary>
    private void OpenStoreFile()
    {
        if (File.Exists(_storeFile.StorePath))
            Shell.Launch(_storeFile.StorePath, "BoardHost.OpenStoreFile");
        else if (Directory.Exists(_storeFile.Directory))
            Shell.OpenInExplorer($"\"{_storeFile.Directory}\"");
    }

    /// <summary>
    /// Reveal the folder that contains organiser.json in Explorer. If the file
    /// exists, select it; otherwise just open the containing folder.
    /// </summary>
    private void OpenStoreFolder()
    {
        if (File.Exists(_storeFile.StorePath))
            Shell.OpenInExplorer($"/select,\"{_storeFile.StorePath}\"");
        else if (Directory.Exists(_storeFile.Directory))
            Shell.OpenInExplorer($"\"{_storeFile.Directory}\"");
    }

    // ---- File watching -----------------------------------------------------

    /// <summary>One watcher per folder that exists; a folder that doesn't is
    /// skipped (the board's folder list says so) and picked up by the next SetRoots.</summary>
    private void StartWatchers(IEnumerable<string> roots)
    {
        foreach (var w in _watchers) w.Dispose();
        _watchers.Clear();
        if (_shutDown) return;

        foreach (var root in roots)
        {
            if (string.IsNullOrWhiteSpace(root) || !Directory.Exists(root)) continue;
            try
            {
                // Watch the same patterns / depth the reader discovers with, so the
                // live refresh tracks whatever session-file shape the store is
                // configured for.
                var watcher = new FileSystemWatcher(root)
                {
                    // Size as well as LastWrite: NTFS defers the last-write stamp while
                    // Claude holds the transcript open for append, so growth is the
                    // signal that reliably fires.
                    NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.CreationTime | NotifyFilters.Size,
                    IncludeSubdirectories = _store.SessionSearchRecursive,
                    // The 8 KB default overflows on a busy transcript folder (many small
                    // writes per second); 64 KB is the maximum Windows allows.
                    InternalBufferSize = 64 * 1024,
                };
                foreach (var pattern in _store.EffectiveSessionPatterns())
                    watcher.Filters.Add(pattern);
                watcher.Changed += OnFolderChanged;
                watcher.Created += OnFolderChanged;
                watcher.Deleted += OnFolderChanged;
                watcher.Renamed += OnFolderChanged;
                // A buffer overflow drops events without saying which; the only safe
                // answer is a full rescan, which is what a push is anyway.
                watcher.Error += (_, args) => { Log.Warn("Watcher", args.GetException(), "buffer overflow; rescanning"); DebouncedPush(); };
                // Enabled last, after the handlers are attached, so no event slips past.
                watcher.EnableRaisingEvents = true;
                _watchers.Add(watcher);
            }
            catch (Exception ex)
            {
                Log.Warn("BoardHost.StartWatchers", ex);
                // A folder that can't be watched still scans on Refresh.
            }
        }
    }

    private void OnFolderChanged(object sender, FileSystemEventArgs e) => DebouncedPush();

    // ---- The store file itself ----------------------------------------------
    //
    // organiser.json is documented as hand-editable (restoring a deleted card,
    // changing the session patterns), but the UI holds its own copy and sends the
    // whole thing back on every change, so an edit made while the app was open
    // was silently overwritten by the next save. Watching the file closes that
    // gap: an external write is adopted into memory and pushed to the board as a
    // fresh state. The file on disk wins over unsaved UI state — the same rule as
    // a restart, which is what the hand-editing docs told people to do.

    private void StartStoreWatcher()
    {
        try
        {
            Directory.CreateDirectory(_storeFile.Directory);
            _storeWatcher = new FileSystemWatcher(_storeFile.Directory, Path.GetFileName(_storeFile.StorePath))
            {
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.Size | NotifyFilters.FileName,
            };
            // Created/Renamed too: editors that save via a temp file and rename
            // land here rather than in Changed. Our own File.Replace does as well,
            // which is what the LastWritten check below is for.
            _storeWatcher.Changed += OnStoreFileEvent;
            _storeWatcher.Created += OnStoreFileEvent;
            _storeWatcher.Renamed += OnStoreFileEvent;
            _storeWatcher.EnableRaisingEvents = true;
        }
        catch (Exception ex)
        {
            Log.Warn("BoardHost.StartStoreWatcher", ex);
            // Best-effort: without the watcher the explicit Reload button still works.
        }
    }

    private void OnStoreFileEvent(object sender, FileSystemEventArgs e) => _storeDebounce.Trigger();

    private void OnStoreFileQuiet()
    {
        if (IsOwnWrite()) return;
        ReloadStoreFromDisk();
    }

    /// <summary>The file on disk is byte-for-byte what this process last saved
    /// (same length and write stamp), so the event is our own echo.</summary>
    private bool IsOwnWrite()
    {
        try
        {
            var fi = new FileInfo(_storeFile.StorePath);
            if (!fi.Exists) return true;            // mid-replace; the next event will tell
            return _storeFile.LastWritten is { } w && w.Length == fi.Length && w.WriteUtc == fi.LastWriteTimeUtc;
        }
        catch
        {
            return true;
        }
    }

    /// <summary>
    /// Adopt organiser.json as it is on disk. Window placement is kept from memory
    /// (the file's copy is from the last save, and the window may have moved). If
    /// the file doesn't parse, say so and keep the in-memory store — the next UI
    /// save will overwrite the broken file, which is the documented "restart"
    /// behaviour too, so the notice tells the user to fix it first.
    /// </summary>
    private void ReloadStoreFromDisk()
    {
        if (!SessionOrganiser.Store.TryReadStore(_storeFile.StorePath, out var fresh))
        {
            Post(Push.Notice, new NoticePayload("warn",
                "organiser.json on disk is not valid JSON — not loaded. Fix it before making changes here, or the next save overwrites it."));
            return;
        }

        fresh.Window = _store.Window;
        var scanSettingsChanged =
            !fresh.Roots.SequenceEqual(_store.Roots, StringComparer.OrdinalIgnoreCase) ||
            fresh.SessionSearchRecursive != _store.SessionSearchRecursive ||
            !fresh.EffectiveSessionPatterns().SequenceEqual(_store.EffectiveSessionPatterns(), StringComparer.OrdinalIgnoreCase);
        _store = fresh;
        if (scanSettingsChanged) StartWatchers(_store.Roots);
        Log.Info("Store", "organiser.json reloaded from disk (external edit)");
        PushState();
        Post(Push.Notice, new NoticePayload("ok", "organiser.json reloaded from disk."));
    }

    // ---- Running sessions ---------------------------------------------------
    //
    // Claude Code writes a small file per running process, saying which session it
    // holds and whether Claude is working in it ("busy") or has finished its turn
    // ("idle"). The board draws a spinner or a tick from it and filters on it, so
    // it has to be current: the folder is watched, and read again every LivePoll
    // as well, because a process that crashed leaves its file behind and the only
    // way to notice is to look for the process. The read is off the owning thread
    // (it opens files and asks the process table) and the board is told only when
    // the answer changes.

    private void StartLive()
    {
        StartLiveWatcher();
        // Due now, so the first answer is ready for the opening state.
        _liveTimer ??= _clock.CreateTimer(_ => _loop.Post(ReadLive), null, TimeSpan.Zero, _options.LivePoll);
    }

    /// <summary>Watch the folder, once it exists. Until then the poll keeps
    /// looking: Claude Code makes it the first time it runs.</summary>
    private void StartLiveWatcher()
    {
        if (_liveWatcher is not null || _shutDown) return;
        var dir = _options.LiveSessionsDirectory;
        if (string.IsNullOrWhiteSpace(dir) || !Directory.Exists(dir)) return;
        try
        {
            var watcher = new FileSystemWatcher(dir, "*.json")
            {
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.Size | NotifyFilters.FileName,
            };
            watcher.Changed += OnLiveFolderChanged;
            watcher.Created += OnLiveFolderChanged;
            watcher.Deleted += OnLiveFolderChanged;
            watcher.Renamed += OnLiveFolderChanged;
            // An overflow, or the folder going away: start over with a fresh watcher
            // (the read makes one again if the folder is still there).
            watcher.Error += (_, args) =>
            {
                Log.Warn("LiveWatcher", args.GetException(), "restarting");
                _loop.Post(() => { _liveWatcher?.Dispose(); _liveWatcher = null; ReadLive(); });
            };
            watcher.EnableRaisingEvents = true;
            _liveWatcher = watcher;
        }
        catch (Exception ex)
        {
            Log.Warn("BoardHost.StartLiveWatcher", ex);
            // The poll still reads it.
        }
    }

    private void OnLiveFolderChanged(object sender, FileSystemEventArgs e) => _liveDebounce.Trigger();

    private void ReadLive() => _ = ReadLiveAsync();

    /// <summary>Read the folder and tell the board if anything changed. One read at
    /// a time; a request mid-read is one more read after it.</summary>
    private async Task ReadLiveAsync()
    {
        if (_shutDown) return;
        if (_liveReading) { _liveQueued = true; return; }
        _liveReading = true;
        try
        {
            do
            {
                _liveQueued = false;
                StartLiveWatcher();
                var dir = _options.LiveSessionsDirectory;
                var now = await Task.Run(() => _live.Read(dir));
                if (_shutDown) return;
                _liveNow = now;
                PostLive(force: false);
            } while (_liveQueued);
        }
        finally
        {
            _liveReading = false;
        }
    }

    /// <summary>Send what's running — once the board has a store to apply it to,
    /// and, unless <paramref name="force"/>d, only when it differs from what the
    /// board was last sent.</summary>
    private void PostLive(bool force)
    {
        if (!_stateSent) return;
        var payload = new LivePayload(_liveNow);
        var json = JsonSerializer.Serialize(payload, Bridge.JsonOpts);
        if (!force && json == _liveSentJson) return;
        _liveSentJson = json;
        Post(Push.Live, payload);
    }

    /// <summary>
    /// VS Code writes to .jsonl files constantly during a session, so we
    /// coalesce a burst of events into a single refresh ~500ms after the
    /// last one. The UI decides whether to apply it (auto-refresh on, and
    /// not mid-drag/edit) or queue it behind the Refresh badge. Called on the
    /// watcher's thread-pool thread; the debouncer brings the push back to the
    /// owning thread without ever blocking this one, since blocking it on a busy
    /// owner is how the watcher's buffer fills up in the first place.
    /// </summary>
    private void DebouncedPush() => _folderDebounce.Trigger();
}
