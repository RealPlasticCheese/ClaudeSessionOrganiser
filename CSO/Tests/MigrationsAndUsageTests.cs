using System.Text.Json;

namespace SessionOrganiser.Tests;

/// <summary>E07: schema migrations and the read-only guard.</summary>
public class MigrationsTests : IDisposable
{
    private readonly TempDir _dir = new();
    private readonly Store _store;
    public MigrationsTests() => _store = new Store(_dir.Path);
    public void Dispose() => _dir.Dispose();

    private const string PreStacks = "{\"root\":\"C:\\\\x\",\"lastVsCodeId\":\"abc\",\"typeFilter\":\"weird\",\"reportExchanges\":7,"
        + "\"buckets\":[{\"id\":\"b0\",\"name\":\"Backlog\"},{\"id\":\"b1\",\"name\":\"Doing\"}],"
        + "\"cards\":{\"s1\":{\"bucket\":\"gone\",\"tags\":null,\"description\":null,\"notes\":\"n\"}}}";

    [Fact]
    public void V0_store_is_migrated_once_snapshotted_and_saved_as_v1()
    {
        File.WriteAllText(_store.StorePath, PreStacks);
        var s = _store.Load();
        Assert.Equal(Migrations.Current, s.SchemaVersion);
        Assert.Equal([0, 1], s.Buckets.Select(b => b.Stack).ToArray());
        Assert.Equal(new[] { "abc" }, s.VsCodeMru);
        Assert.Equal("all", s.TypeFilter);
        Assert.Equal(1, s.ReportExchanges);
        Assert.Equal("b0", s.Cards["s1"].Bucket);
        Assert.NotNull(s.Cards["s1"].Tags);
        Assert.Equal("", s.Cards["s1"].Description);
        Assert.False(_store.ReadOnly);

        // Written back as v1, and the pre-migration bytes are in a snapshot.
        var onDisk = JsonDocument.Parse(File.ReadAllText(_store.StorePath)).RootElement;
        Assert.Equal(Migrations.Current, onDisk.GetProperty("schemaVersion").GetInt32());
        var snaps = Directory.GetFiles(_store.BackupDirectory, "organiser-*.json");
        Assert.Contains(snaps, f => File.ReadAllText(f) == PreStacks);
    }

    [Fact]
    public void Migrated_store_is_not_rewritten_on_the_next_load()
    {
        File.WriteAllText(_store.StorePath, PreStacks);
        _store.Load();
        var stamp = File.GetLastWriteTimeUtc(_store.StorePath);
        Thread.Sleep(30);
        _store.Load();
        Assert.Equal(stamp, File.GetLastWriteTimeUtc(_store.StorePath));
    }

    [Fact]
    public void Newer_schema_loads_read_only_and_is_never_saved_over()
    {
        var json = "{\"schemaVersion\":99,\"root\":\"C:\\\\x\",\"buckets\":[{\"id\":\"b0\",\"name\":\"B\"}],\"cards\":{},\"futureField\":true}";
        File.WriteAllText(_store.StorePath, json);
        var s = _store.Load();
        Assert.True(_store.ReadOnly);
        Assert.Contains("v99", _store.ReadOnlyReason);
        s.Cards["x"] = new CardState { Notes = "should not land" };
        Assert.False(_store.Save(s, out var err));
        Assert.Contains("v99", err ?? "");
        Assert.Equal(json, File.ReadAllText(_store.StorePath));

        // The guard belongs to this store alone: another folder is not read-only.
        using var other = new TempDir();
        var second = new Store(other.Path);
        second.Load();
        Assert.False(second.ReadOnly);
    }

    /// <summary>Loading fills missing collections before the steps run (see
    /// Store.TryReadStore), so this hands the step a store with them missing directly.</summary>
    [Fact]
    public void A_v0_store_with_its_collections_missing_migrates_to_empty_ones()
    {
        var s = new OrganiserStore { SchemaVersion = 0, Buckets = null!, Tags = null!, Cards = null!, VsCodeMru = null!, LastVsCodeId = "abc" };

        Assert.True(Migrations.Apply(s));

        Assert.Equal(Migrations.Current, s.SchemaVersion);
        Assert.Empty(s.Buckets);
        Assert.Empty(s.Tags);
        Assert.Empty(s.Cards);
        Assert.Equal(new[] { "abc" }, s.VsCodeMru);              // the old single id heads the new list
    }

    [Fact]
    public void Setting_root_when_roots_is_missing_starts_the_list()
    {
        var s = new OrganiserStore { Roots = null! };
        s.Root = @"C:\one";
        Assert.Equal(new[] { @"C:\one" }, s.Roots);
    }

    [Fact]
    public void V1_root_becomes_the_first_of_roots_and_is_still_written_for_older_builds()
    {
        File.WriteAllText(_store.StorePath, "{\"schemaVersion\":1,\"root\":\"C:\\\\one\\\\\",\"buckets\":[{\"id\":\"b0\",\"name\":\"B\",\"stack\":0}],\"cards\":{}}");
        var s = _store.Load();
        Assert.Equal(2, s.SchemaVersion);
        Assert.Equal(new[] { @"C:\one" }, s.Roots);
        Assert.Equal(@"C:\one", s.Root);

        var onDisk = JsonDocument.Parse(File.ReadAllText(_store.StorePath)).RootElement;
        Assert.Equal(@"C:\one", onDisk.GetProperty("root").GetString());
        Assert.Equal(@"C:\one", onDisk.GetProperty("roots")[0].GetString());
    }

    [Fact]
    public void A_store_from_before_the_recent_sizes_reads_them_as_5_and_10_and_a_chosen_pair_round_trips()
    {
        File.WriteAllText(_store.StorePath, "{\"schemaVersion\":2,\"roots\":[\"C:\\\\x\"],\"recentOpenFilter\":10,\"buckets\":[{\"id\":\"b0\",\"name\":\"B\",\"stack\":0}],\"cards\":{}}");
        var s = _store.Load();
        Assert.Equal(new[] { 5, 10 }, s.RecentOpenSizes);
        Assert.Equal(10, s.RecentOpenFilter);

        s.RecentOpenSizes = [3, 25];
        Assert.True(_store.Save(s));
        Assert.Equal(new[] { 3, 25 }, _store.Load().RecentOpenSizes);   // replaced, not appended to the default
    }

    [Fact]
    public void Roots_are_normalised_and_the_mirror_follows_the_first()
    {
        Assert.Equal(new[] { @"C:\a", @"D:\b", @"C:\" },
            OrganiserStore.NormaliseRoots(new[] { " C:\\a\\ ", "", null, @"c:\A", @"D:\b/", @"C:\" }));

        var s = OrganiserStore.CreateDefault(@"C:\first");
        Assert.Equal(@"C:\first", s.Root);
        s.Roots.Add(@"C:\second");
        Assert.Equal(@"C:\first", s.Root);
        s.Roots.Clear();
        Assert.Equal("", s.Root);
        s.Root = @"C:\seeded";                                   // the v1 path in: only while the list is empty
        Assert.Equal(new[] { @"C:\seeded" }, s.Roots);
        s.Root = @"C:\ignored";
        Assert.Equal(new[] { @"C:\seeded" }, s.Roots);
    }

    [Fact]
    public void Fresh_store_is_written_at_the_current_version()
    {
        var s = _store.Load();
        Assert.Equal(Migrations.Current, s.SchemaVersion);
    }

    [Fact]
    public void Apply_is_idempotent_and_reports_change()
    {
        var s = OrganiserStore.CreateDefault(@"C:\r");
        Assert.True(Migrations.Apply(s));
        Assert.False(Migrations.Apply(s));
        Assert.True(s.Buckets.All(b => b.Stack is not null));
    }
}

/// <summary>E09: token usage totals from assistant records.</summary>
public class UsageTotalsTests
{
    [Fact]
    public void Usage_is_summed_once_per_message_id_and_split_by_model()
    {
        using var dir = new TempDir();
        var b = new TranscriptBuilder().User("q", "2026-01-01T10:00:00Z");
        // one message streamed as three records (same id, repeated usage) → counted once
        for (var i = 0; i < 3; i++) b.AssistantUsage("part" + i, "2026-01-01T10:00:0" + i + "Z", "claude-opus-5", 100, 40, 1000, 200, "msg_1");
        b.AssistantUsage("next", "2026-01-01T10:01:00Z", "claude-sonnet-5", 50, 10, 0, 0, "msg_2");
        b.AssistantUsage("sub-agent", "2026-01-01T10:02:00Z", "claude-haiku", 999, 999, 0, 0, "msg_3", side: true);
        b.Assistant("no usage at all", "2026-01-01T10:03:00Z");
        var path = b.WriteTo(dir.Path);

        foreach (var fast in new[] { true, false })
        {
            var (_, _, _, _, usage) = SessionReader.ScanWith(path, fast);
            Assert.NotNull(usage);
            Assert.Equal(2, usage!.Turns);
            Assert.Equal(150, usage.InputTokens);
            Assert.Equal(50, usage.OutputTokens);
            Assert.Equal(1000, usage.CacheReadTokens);
            Assert.Equal(200, usage.CacheWriteTokens);
            Assert.Equal(40, usage.OutputByModel["claude-opus-5"]);
            Assert.Equal(10, usage.OutputByModel["claude-sonnet-5"]);
            Assert.False(usage.OutputByModel.ContainsKey("claude-haiku"));
        }
        var s = SessionReader.ScanFolder(dir.Path, new[] { "*.jsonl" }, false).Sessions.Single();
        Assert.Equal(50, s.Usage!.OutputTokens);
    }

    [Fact]
    public void Transcript_without_usage_has_null_totals()
    {
        using var dir = new TempDir();
        var path = new TranscriptBuilder().User("q").Assistant("a").WriteTo(dir.Path);
        Assert.Null(SessionReader.ScanWith(path, true).Usage);
        Assert.Null(SessionReader.ScanWith(path, false).Usage);
    }

    [Fact]
    public void Live_usage_totals_agree_between_readers_and_are_plausible()
    {
        LiveData.RequireTranscripts();
        long total = 0;
        foreach (var f in Directory.GetFiles(LiveData.Transcripts!, "*.jsonl"))
        {
            var fast = SessionReader.ScanWith(f, true).Usage;
            var slow = SessionReader.ScanWith(f, false).Usage;
            Assert.True(slow is null == fast is null, $"usage presence differs for {Path.GetFileName(f)}: slow={(slow is null ? "null" : "set")} fast={(fast is null ? "null" : "set")}");
            if (fast is null) continue;
            Assert.Equal(slow!.InputTokens, fast.InputTokens);
            Assert.Equal(slow.OutputTokens, fast.OutputTokens);
            Assert.Equal(slow.Turns, fast.Turns);
            Assert.Equal(slow.OutputByModel, fast.OutputByModel);
            total += fast.OutputTokens;
        }
        Assert.True(total > 0);
    }
}
