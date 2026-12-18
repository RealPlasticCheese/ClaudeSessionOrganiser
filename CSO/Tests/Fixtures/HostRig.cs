using System.Text.Json;

namespace SessionOrganiser.Tests.Fixtures;

/// <summary>A shell that does nothing but write down what the host asked of it:
/// every message it posted (parsed back out of its envelope), the titles, the
/// clipboard, and the questions it put to a picker, answered by the test.</summary>
public sealed class FakeShell : IBoardShell
{
    private readonly Lock _gate = new();
    private readonly List<(string Type, JsonElement Payload)> _posts = [];
    private readonly List<string> _titles = [];
    private readonly List<string> _copied = [];
    private readonly List<double> _zooms = [];
    private readonly List<string> _docs = [];

    /// <summary>The picker's answer, given where it was asked to start.</summary>
    public Func<string?, string?> PickFolderAnswer { get; set; } = _ => null;
    public List<string?> FolderAsks { get; } = [];

    /// <summary>The Save dialog's answer, given the suggested name.</summary>
    public Func<string, string?> PickSaveFileAnswer { get; set; } = _ => null;

    public IReadOnlyList<(string Type, JsonElement Payload)> Posts { get { lock (_gate) return _posts.ToList(); } }
    public IReadOnlyList<string> Titles { get { lock (_gate) return _titles.ToList(); } }
    public IReadOnlyList<string> Copied { get { lock (_gate) return _copied.ToList(); } }
    public IReadOnlyList<double> Zooms { get { lock (_gate) return _zooms.ToList(); } }
    public IReadOnlyList<string> Docs { get { lock (_gate) return _docs.ToList(); } }

    /// <summary>How many messages have been posted so far: pass it to
    /// <see cref="WaitFor"/> to wait only for what comes after.</summary>
    public int Mark() { lock (_gate) return _posts.Count; }

    /// <summary>The payloads of every <paramref name="type"/> posted after <paramref name="since"/>.</summary>
    public List<JsonElement> All(string type, int since = 0)
    {
        lock (_gate) return _posts.Skip(since).Where(p => p.Type == type).Select(p => p.Payload).ToList();
    }

    /// <summary>The first <paramref name="type"/> posted after <paramref name="since"/>
    /// that <paramref name="where"/> accepts, waiting up to <paramref name="timeoutMs"/> for it.</summary>
    public async Task<JsonElement> WaitFor(string type, Func<JsonElement, bool>? where = null, int since = 0, int timeoutMs = 15000)
    {
        var until = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (true)
        {
            foreach (var p in All(type, since))
                if (where is null || where(p)) return p;
            if (DateTime.UtcNow > until)
                throw new TimeoutException($"no '{type}' message arrived; posted: {string.Join(", ", Posts.Skip(since).Select(x => x.Type))}");
            await Task.Delay(20);
        }
    }

    public void Post(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var type = doc.RootElement.GetProperty("type").GetString()!;
        var payload = doc.RootElement.GetProperty("payload").Clone();
        lock (_gate) _posts.Add((type, payload));
    }

    public void SetTitle(string title) { lock (_gate) _titles.Add(title); }
    public void CopyText(string text) { lock (_gate) _copied.Add(text); }
    public string? PickFolder(string? initialDirectory) { FolderAsks.Add(initialDirectory); return PickFolderAnswer(initialDirectory); }
    public string? PickSaveFile(string suggestedName) => PickSaveFileAnswer(suggestedName);
    public void SetZoom(double factor) { lock (_gate) _zooms.Add(factor); }
    public void OpenDocs(string theme) { lock (_gate) _docs.Add(theme); }
}

/// <summary>
/// A <see cref="BoardHost"/> on a real <see cref="HostLoopThread"/>, over a temp
/// store and a temp sessions folder, with a <see cref="FakeShell"/> for a window
/// and a fake usage endpoint. Every call into the host goes through the loop, the
/// way both real hosts make them. The store is seeded with its root pointing at the
/// temp sessions folder — left unset, it would default to the real projects folder.
/// </summary>
public sealed class HostRig : IAsyncDisposable
{
    public TempDir Dir { get; } = new();
    public string Sessions { get; }
    public string Projects { get; }
    /// <summary>The host's Claude Code process-file folder — empty, and not the
    /// machine's, so a test never sees the sessions running where it runs.</summary>
    public string Live { get; }
    public string StoreDir { get; }
    public Store StoreFile { get; private set; } = null!;
    public FakeShell Shell { get; } = new();
    public HostLoopThread Loop { get; } = new("TestHostLoop");
    public BoardHost Host { get; private set; } = null!;
    public TestClock Clock { get; } = new(DateTimeOffset.UtcNow);

    /// <summary>What the fake usage endpoint answers next, and how often it was asked.</summary>
    public Func<ClaudeUsage.UsageSnapshot> NextUsage { get; set; } = () => new ClaudeUsage.UsageSnapshot(null, null, null, "no credentials");
    private int _usageFetches;
    public int UsageFetches => Volatile.Read(ref _usageFetches);

    private HostRig()
    {
        Sessions = Dir.Sub("sessions");
        Projects = Dir.Sub("projects");
        Live = Dir.Sub("live");
        StoreDir = Path.Combine(Dir.Path, "store");
    }

    /// <param name="seed">Changes to the seeded store before the host loads it.</param>
    /// <param name="rawStore">organiser.json's text, instead of a seeded store.</param>
    /// <param name="options">Changes to the rig's host options, given the rig.</param>
    public static async Task<HostRig> StartAsync(Action<OrganiserStore>? seed = null, string? rawStore = null, bool start = true,
        Func<HostRig, BoardHostOptions, BoardHostOptions>? options = null)
    {
        var rig = new HostRig();
        Directory.CreateDirectory(rig.StoreDir);
        if (rawStore is not null)
            File.WriteAllText(Path.Combine(rig.StoreDir, "organiser.json"), rawStore.Replace("$SESSIONS", rig.Sessions.Replace(@"\", @"\\")));
        else
        {
            var s = OrganiserStore.CreateDefault(rig.Sessions);
            seed?.Invoke(s);
            Assert.True(new Store(rig.StoreDir).Save(s));
        }
        rig.StoreFile = new Store(rig.StoreDir, rig.Clock);
        var hostOptions = new BoardHostOptions
        {
            ImagesBase = "/img/",
            Clock = rig.Clock,
            FetchUsage = () => { Interlocked.Increment(ref rig._usageFetches); return Task.FromResult(rig.NextUsage()); },
            ProjectsDirectory = rig.Projects,
            FolderDebounce = TimeSpan.FromMilliseconds(50),
            StoreDebounce = TimeSpan.FromMilliseconds(50),
            LiveSessionsDirectory = rig.Live,
            LiveDebounce = TimeSpan.FromMilliseconds(50),
            // The purge deletes here: a test must never fill the machine's Recycle
            // Bin, nor look for temp workspaces in the real %TEMP%.
            Recycle = Delete,
            TempRoot = rig.Dir.Sub("temp"),
        };
        if (options is not null) hostOptions = options(rig, hostOptions);
        rig.Host = await rig.Loop.InvokeAsync(() => new BoardHost(rig.StoreFile, rig.Shell, rig.Loop, hostOptions));
        if (start) await rig.Loop.InvokeAsync(rig.Host.Start);
        return rig;
    }

    /// <summary>The rig's stand-in for the Recycle Bin: deletes outright.</summary>
    public static string? Delete(IReadOnlyList<string> paths)
    {
        foreach (var p in paths)
        {
            if (File.Exists(p)) File.Delete(p);
            else if (Directory.Exists(p)) Directory.Delete(p, true);
        }
        return null;
    }

    /// <summary>A message from the board, handled on the loop.</summary>
    public Task Send(object message) =>
        Loop.InvokeAsync(() => BridgeRouter.Dispatch(Host, message as string ?? JsonSerializer.Serialize(message, Bridge.JsonOpts)));

    public Task On(Action<BoardHost> action) => Loop.InvokeAsync(() => action(Host));
    public Task<T> On<T>(Func<BoardHost, T> func) => Loop.InvokeAsync(() => func(Host));

    /// <summary>Say <c>ready</c> and wait for the opening state.</summary>
    public async Task<JsonElement> ReadyAsync()
    {
        var mark = Shell.Mark();
        await Send(new { type = Msg.Ready });
        return await Shell.WaitFor(Push.State, since: mark);
    }

    /// <summary>A session in the watched folder, titled <paramref name="title"/>.</summary>
    public string AddSession(string title, string? folder = null, string prompt = "a prompt", string reply = "a reply")
    {
        var t = new TranscriptBuilder()
            .User(prompt, "2026-01-01T10:00:00.000Z", cwd: Sessions)
            .Assistant(reply, "2026-01-01T10:00:05.000Z", cwd: Sessions)
            .CustomTitle(title);
        t.WriteTo(folder ?? Sessions);
        return t.SessionId;
    }

    /// <summary>The store the host holds, as the board would send it back.</summary>
    public Task<OrganiserStore> StoreCopy() =>
        On(h => JsonSerializer.Deserialize<OrganiserStore>(JsonSerializer.Serialize(h.Store, Bridge.JsonOpts), Bridge.JsonOpts)!);

    /// <summary>organiser.json as it is on disk, once the writer has caught up.</summary>
    public async Task<OrganiserStore> OnDisk()
    {
        await On(h => { }).ConfigureAwait(false);
        await Host.FlushSavesAsync();
        return JsonSerializer.Deserialize<OrganiserStore>(File.ReadAllText(StoreFile.StorePath), Bridge.JsonOpts)!;
    }

    public async ValueTask DisposeAsync()
    {
        try { await Loop.InvokeAsync(Host.Shutdown); } catch { /* best-effort */ }
        Loop.Dispose();
        Dir.Dispose();
    }
}
