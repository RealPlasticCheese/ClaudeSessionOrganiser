namespace SessionOrganiser.Tests;

/// <summary>The maintenance panel's purge: which hidden sessions it may take, and
/// what it takes with them. The recycler here deletes, so nothing reaches the
/// machine's Recycle Bin.</summary>
public class SessionPurgerTests : IDisposable
{
    private readonly TempDir _dir = new();
    private readonly string _claude, _projects, _sessions, _temp;
    private static readonly DateTime Now = new(2026, 12, 19, 12, 0, 0, DateTimeKind.Utc);

    public SessionPurgerTests()
    {
        _claude = _dir.Sub(".claude");
        _projects = Path.Combine(_claude, "projects");
        _sessions = Path.Combine(_projects, "C--build");
        Directory.CreateDirectory(_sessions);
        _temp = _dir.Sub("temp");
    }

    public void Dispose() => _dir.Dispose();

    private SessionLocator Locator => new(_sessions, null, false);

    /// <summary>A transcript last written <paramref name="daysAgo"/> days before <see cref="Now"/>.</summary>
    private string Session(int daysAgo, string? id = null)
    {
        id ??= Guid.NewGuid().ToString();
        var file = new TranscriptBuilder().User("q").Assistant("a").WriteTo(_sessions, id);
        File.SetLastWriteTimeUtc(file, Now.AddDays(-daysAgo));
        return id;
    }

    private static readonly SessionPurger.CardFlags Hidden = new(true, false, false);

    private (List<SessionPurger.Target> Targets, List<PurgeSkipped> Skipped) Plan(
        IEnumerable<string?> ids, Dictionary<string, SessionPurger.CardFlags> cards, int days = 90, IReadOnlySet<string>? live = null) =>
        SessionPurger.Plan(ids, days, cards, Locator, live ?? new HashSet<string>(), _claude, Now, _temp);

    private static string? Delete(IReadOnlyList<string> paths)
    {
        foreach (var p in paths)
        {
            if (File.Exists(p)) File.Delete(p);
            else if (Directory.Exists(p)) Directory.Delete(p, true);
        }
        return null;
    }

    [Fact]
    public void Takes_only_hidden_sessions_older_than_the_days_and_says_why_it_left_each_other_one()
    {
        var old = Session(100);
        var young = Session(89);
        var shown = Session(200);
        var deleted = Session(200);
        var item = Session(200);
        var running = Session(200);
        var noCard = Session(200);
        var gone = Guid.NewGuid().ToString();
        var cards = new Dictionary<string, SessionPurger.CardFlags>
        {
            [old] = Hidden, [young] = Hidden, [shown] = new(false, false, false), [deleted] = new(true, true, false),
            [item] = new(true, false, true), [running] = Hidden, [gone] = Hidden,
        };

        var (targets, skipped) = Plan([old, young, shown, deleted, item, running, noCard, gone, @"..\..\x", null, old],
            cards, live: new HashSet<string>(StringComparer.OrdinalIgnoreCase) { running.ToUpperInvariant() });

        Assert.Equal(new[] { old }, targets.Select(t => t.Id));
        Assert.Equal(Path.Combine(_sessions, old + ".jsonl"), targets[0].Transcript);
        var why = skipped.ToDictionary(s => s.Id, s => s.Reason);
        Assert.Contains("changed in the last 90 days", why[young]);
        Assert.Equal("not hidden any more", why[shown]);
        Assert.Equal("not hidden any more", why[noCard]);
        Assert.Contains("flagged deleted", why[deleted]);
        Assert.Contains("non-Claude", why[item]);
        Assert.Contains("open in Claude Code", why[running]);
        Assert.Contains("not in any watched folder", why[gone]);
        Assert.Equal("not a session id", why[@"..\..\x"]);
        Assert.Equal("not a session id", why[""]);
        Assert.Equal(9, skipped.Count);                     // the repeated id is neither taken twice nor reported
    }

    [Fact]
    public void Finds_the_folders_Claude_Code_keeps_for_the_session_that_exist()
    {
        var id = Session(100);
        var sidecar = Directory.CreateDirectory(Path.Combine(_sessions, id, "subagents")).Parent!.FullName;
        var history = Directory.CreateDirectory(Path.Combine(_claude, "file-history", id)).FullName;
        var temp = Directory.CreateDirectory(Path.Combine(_temp, "claude", "C--build", id, "scratchpad")).Parent!.FullName;
        Directory.CreateDirectory(Path.Combine(_claude, "session-env", "someone-else"));

        var (targets, _) = Plan([id], new() { [id] = Hidden });

        Assert.Equal(new[] { sidecar, history, temp }, Assert.Single(targets).SideFolders);
    }

    [Fact]
    public void Removes_the_transcript_and_then_its_folders_and_reports_the_purge()
    {
        var id = Session(100);
        var sidecar = Directory.CreateDirectory(Path.Combine(_sessions, id)).FullName;
        var env = Directory.CreateDirectory(Path.Combine(_claude, "session-env", id)).FullName;
        var young = Session(1);
        var (targets, skipped) = Plan([id, young], new() { [id] = Hidden, [young] = Hidden });
        var calls = new List<IReadOnlyList<string>>();

        var result = SessionPurger.Execute(90, targets, skipped, paths => { calls.Add(paths); return Delete(paths); });

        Assert.Equal(new[] { id }, result.Purged);
        Assert.Equal(young, Assert.Single(result.Skipped).Id);
        Assert.Empty(result.Leftovers);
        Assert.Equal(90, result.OlderThanDays);
        Assert.False(File.Exists(Path.Combine(_sessions, id + ".jsonl")));
        Assert.False(Directory.Exists(sidecar));
        Assert.False(Directory.Exists(env));
        Assert.True(File.Exists(Path.Combine(_sessions, young + ".jsonl")));
        // The transcript goes on its own, first; the folders follow together.
        Assert.Equal(2, calls.Count);
        Assert.Equal(new[] { Path.Combine(_sessions, id + ".jsonl") }, calls[0]);
        Assert.Equal(new[] { sidecar, env }, calls[1]);
    }

    [Fact]
    public void A_transcript_that_will_not_go_leaves_the_whole_session_alone()
    {
        var id = Session(100);
        var sidecar = Directory.CreateDirectory(Path.Combine(_sessions, id)).FullName;
        var (targets, skipped) = Plan([id], new() { [id] = Hidden });
        var calls = 0;

        var result = SessionPurger.Execute(90, targets, skipped, _ => { calls++; return "Access is denied"; });

        Assert.Empty(result.Purged);
        Assert.Contains("Access is denied", Assert.Single(result.Skipped).Reason);
        Assert.Equal(1, calls);
        Assert.True(Directory.Exists(sidecar));
    }

    [Fact]
    public void A_recycler_that_throws_or_reports_success_without_removing_counts_as_a_failure()
    {
        var a = Session(100);
        var b = Session(100);
        var (targets, skipped) = Plan([a, b], new() { [a] = Hidden, [b] = Hidden });

        var result = SessionPurger.Execute(90, targets, skipped,
            paths => paths[0].Contains(a) ? throw new IOException("in use") : null);

        Assert.Empty(result.Purged);
        var why = result.Skipped.ToDictionary(s => s.Id, s => s.Reason);
        Assert.Contains("in use", why[a]);
        Assert.Contains("still there", why[b]);
    }

    [Fact]
    public void A_side_folder_that_will_not_go_is_a_leftover_and_the_session_still_counts_as_purged()
    {
        var id = Session(100);
        var sidecar = Directory.CreateDirectory(Path.Combine(_sessions, id)).FullName;
        var (targets, skipped) = Plan([id], new() { [id] = Hidden });

        var result = SessionPurger.Execute(90, targets, skipped,
            paths => paths[0].EndsWith(".jsonl", StringComparison.Ordinal) ? Delete(paths) : "in use");

        Assert.Equal(new[] { id }, result.Purged);
        Assert.Equal(new[] { sidecar }, result.Leftovers);
    }
}
