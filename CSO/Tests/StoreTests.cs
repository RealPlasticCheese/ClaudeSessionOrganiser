using System.Text.Json;

namespace SessionOrganiser.Tests;

/// <summary>T05: <see cref="Store"/> persistence — atomic save, .bak rollover,
/// corruption recovery, emergency copies, the no-throw contract, and the clock
/// behind the snapshot throttle and the stamps in file names. Each test has its
/// own folder and its own instance, so they run in parallel.</summary>
public class StoreTests : IDisposable
{
    private readonly TempDir _dir = new();
    private readonly TestClock _clock = new();
    private readonly Store _store;

    public StoreTests() => _store = new Store(_dir.Path, _clock);
    public void Dispose() => _dir.Dispose();

    private static OrganiserStore Sample(string note)
    {
        var s = OrganiserStore.CreateDefault(@"C:\root");
        s.Cards["abc"] = new CardState { Notes = note };
        return s;
    }

    private static string NoteOf(string path) =>
        JsonDocument.Parse(File.ReadAllText(path)).RootElement.GetProperty("cards").GetProperty("abc").GetProperty("notes").GetString()!;

    private string[] Snapshots() => Directory.Exists(_store.BackupDirectory)
        ? Directory.GetFiles(_store.BackupDirectory, "organiser-*.json").Select(f => Path.GetFileName(f)!).OrderBy(f => f).ToArray()
        : [];

    [Fact]
    public void A_store_needs_a_folder()
    {
        Assert.Throws<ArgumentException>(() => new Store(" "));
        Assert.Equal(@"C:\x\y", new Store(@" C:\x\y ").Directory);
    }

    [Fact]
    public void A_store_with_null_collections_loads_and_saves_with_empty_ones_and_a_backlog()
    {
        File.WriteAllText(_store.StorePath, "{\"schemaVersion\":" + Migrations.Current + ",\"roots\":[\"C:\\\\x\"],\"buckets\":null,\"tags\":null,\"cards\":null}");
        var s = _store.Load();
        Assert.Equal("b0", Assert.Single(s.Buckets).Id);
        Assert.Empty(s.Tags);
        Assert.Empty(s.Cards);

        var saved = JsonDocument.Parse(_store.Serialize(new OrganiserStore { Buckets = null!, Tags = null!, Cards = null! })).RootElement;
        Assert.Equal("b0", Assert.Single(saved.GetProperty("buckets").EnumerateArray()).GetProperty("id").GetString());
        Assert.Equal(0, saved.GetProperty("tags").GetArrayLength());
        Assert.Empty(saved.GetProperty("cards").EnumerateObject());
    }

    [Fact]
    public void Every_path_hangs_off_the_one_folder()
    {
        Assert.Equal(Path.Combine(_dir.Path, "organiser.json"), _store.StorePath);
        Assert.Equal(Path.Combine(_dir.Path, "organiser.json.bak"), _store.BackupPath);
        Assert.Equal(Path.Combine(_dir.Path, "Backups"), _store.BackupDirectory);
        Assert.Equal(Path.Combine(_dir.Path, "Images"), _store.ImagesDirectory);
        Assert.Equal(Path.Combine(_dir.Path, "logs"), _store.LogDirectory);
        Assert.Equal(Path.Combine(_dir.Path, "WebView2"), _store.WebViewProfileDirectory);
    }

    [Fact]
    public void The_default_folder_honours_the_environment_override()
    {
        var prior = Environment.GetEnvironmentVariable("CSO_STORE_DIR");
        try
        {
            Environment.SetEnvironmentVariable("CSO_STORE_DIR", @" C:\copy\of\store ");
            Assert.Equal(@"C:\copy\of\store", Store.DefaultDirectory);
            Environment.SetEnvironmentVariable("CSO_STORE_DIR", "");
            Assert.Equal(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "ClaudeSessionOrganiser"), Store.DefaultDirectory);
        }
        finally
        {
            Environment.SetEnvironmentVariable("CSO_STORE_DIR", prior);
        }
    }

    [Fact]
    public void Save_then_load_round_trips_and_rolls_bak()
    {
        Assert.True(_store.Save(Sample("one")));
        Assert.True(_store.Save(Sample("two")));
        Assert.Equal("two", NoteOf(_store.StorePath));
        Assert.Equal("one", NoteOf(_store.BackupPath));
        Assert.False(File.Exists(_store.StorePath + ".tmp"));
        Assert.Equal("two", _store.Load().Cards["abc"].Notes);
    }

    [Fact]
    public void Save_records_what_it_wrote()
    {
        Assert.Null(_store.LastWritten);
        _store.Save(Sample("x"));
        var fi = new FileInfo(_store.StorePath);
        Assert.Equal((fi.Length, fi.LastWriteTimeUtc), _store.LastWritten);
    }

    [Fact]
    public void Save_returns_false_and_does_not_throw_when_store_path_is_a_directory()
    {
        Directory.CreateDirectory(_store.StorePath);          // a folder where the file should be
        var ok = _store.Save(Sample("x"), out var error);
        Assert.False(ok);
        Assert.False(string.IsNullOrEmpty(error));
    }

    [Fact]
    public void Load_recovers_from_bak_when_live_file_is_corrupt_and_quarantines_it_with_the_clock_s_stamp()
    {
        _store.Save(Sample("good"));
        _store.Save(Sample("newer"));
        File.WriteAllText(_store.StorePath, "{ this is not json");

        var loaded = _store.Load();

        Assert.Equal("good", loaded.Cards["abc"].Notes);
        Assert.True(File.Exists(Path.Combine(_dir.Path, "organiser.corrupt-20260310-150000.json")));
        Assert.Equal("good", NoteOf(_store.StorePath));         // recovered copy re-saved as live
    }

    [Fact]
    public void Load_creates_default_store_when_nothing_exists()
    {
        var s = _store.Load();
        Assert.Contains(s.Buckets, b => b.Id == "b0");
        Assert.True(File.Exists(_store.StorePath));
    }

    [Fact]
    public void Load_adopts_newer_emergency_copy_and_removes_it()
    {
        _store.Save(Sample("live"));
        File.SetLastWriteTimeUtc(_store.StorePath, DateTime.UtcNow.AddMinutes(-5));
        _store.WriteEmergencyCopy(Sample("rescued"));
        Assert.True(File.Exists(Path.Combine(_dir.Path, "organiser.unsaved-20260310-150000.json")));

        var loaded = _store.Load();

        Assert.Equal("rescued", loaded.Cards["abc"].Notes);
        Assert.Equal("rescued", NoteOf(_store.StorePath));
        Assert.Empty(Directory.GetFiles(_dir.Path, "organiser.unsaved-*.json"));
    }

    [Fact]
    public void Load_ignores_older_emergency_copy_but_still_removes_it()
    {
        _store.WriteEmergencyCopy(Sample("stale"));
        var copy = Directory.GetFiles(_dir.Path, "organiser.unsaved-*.json").Single();
        File.SetLastWriteTimeUtc(copy, DateTime.UtcNow.AddMinutes(-5));
        _store.Save(Sample("live"));
        Assert.Equal("live", _store.Load().Cards["abc"].Notes);
        Assert.Empty(Directory.GetFiles(_dir.Path, "organiser.unsaved-*.json"));
    }

    [Fact]
    public void Load_takes_a_baseline_snapshot()
    {
        _store.Save(Sample("x"));
        _clock.Advance(TimeSpan.FromHours(1));
        _store.Load();
        Assert.Equal(new[] { "organiser-20260310-150000.json", "organiser-20260310-160000.json" }, Snapshots());
    }

    [Fact]
    public void Snapshots_are_throttled_to_one_per_window_by_the_clock()
    {
        _store.Save(Sample("a"));                                // the first write snapshots at once
        _store.Save(Sample("b"));                                // same instant: throttled
        _clock.Advance(TimeSpan.FromMinutes(4));
        _store.Save(Sample("c"));                                // still inside the window
        Assert.Equal(new[] { "organiser-20260310-150000.json" }, Snapshots());

        _clock.Advance(TimeSpan.FromMinutes(1));
        _store.Save(Sample("d"));                                // five minutes on: a new one
        Assert.Equal(new[] { "organiser-20260310-150000.json", "organiser-20260310-150500.json" }, Snapshots());
        Assert.Equal("d", NoteOf(Path.Combine(_store.BackupDirectory, "organiser-20260310-150500.json")));   // taken after the write: it is the live file, .bak holds "c"
        Assert.Equal("c", NoteOf(_store.BackupPath));
    }

    [Fact]
    public void Snapshots_are_thinned_by_the_clock_s_idea_of_now()
    {
        Directory.CreateDirectory(_store.BackupDirectory);
        File.WriteAllText(Path.Combine(_store.BackupDirectory, "organiser-20250101-120000.json"), "{}");   // over a year before the clock
        File.WriteAllText(Path.Combine(_store.BackupDirectory, "organiser-20260310-140000.json"), "{}");   // an hour before: kept
        _store.Save(Sample("x"));
        Assert.Equal(new[] { "organiser-20260310-140000.json", "organiser-20260310-150000.json" }, Snapshots());
    }

    [Fact]
    public void SnapshotNow_writes_a_stamped_copy_whatever_the_throttle_says()
    {
        Assert.Null(_store.SnapshotNow());                                        // nothing saved yet
        _store.Save(Sample("a"));                                                 // snapshots at once: 15:00:00
        _clock.Advance(TimeSpan.FromSeconds(30));
        Assert.Equal("organiser-20260310-150030.json", _store.SnapshotNow());     // inside the throttle window, still written
        Assert.Equal(new[] { "organiser-20260310-150000.json", "organiser-20260310-150030.json" }, Snapshots());
    }

    [Fact]
    public void Load_of_store_missing_backlog_bucket_recreates_it()
    {
        File.WriteAllText(_store.StorePath, "{\"root\":\"C:\\\\x\",\"buckets\":[{\"id\":\"b7\",\"name\":\"Other\"}],\"cards\":{}}");
        var s = _store.Load();
        Assert.Equal("b0", s.Buckets[0].Id);
        Assert.Contains(s.Buckets, b => b.Id == "b7");
    }

    [Fact]
    public void Two_stores_in_two_folders_do_not_share_state()
    {
        using var other = new TempDir();
        var second = new Store(other.Path, _clock);
        _store.Save(Sample("first"));
        second.Save(Sample("second"));
        Assert.Equal("first", _store.Load().Cards["abc"].Notes);
        Assert.Equal("second", second.Load().Cards["abc"].Notes);
        Assert.NotEqual(_store.LastWritten, second.LastWritten);
    }

    [Fact]
    public void Live_store_copy_loads_and_round_trips_card_count()
    {
        LiveData.RequireStore();
        var src = Path.Combine(LiveData.Store!, "organiser.json");
        Assert.SkipWhen(!File.Exists(src), "no organiser.json in CSO_LIVE_STORE");
        File.Copy(src, _store.StorePath);
        var before = JsonDocument.Parse(File.ReadAllText(src)).RootElement.GetProperty("cards").EnumerateObject().Count();
        var loaded = _store.Load();
        Assert.Equal(before, loaded.Cards.Count);
        Assert.True(_store.Save(loaded));
        Assert.Equal(before, _store.Load().Cards.Count);
    }
}
