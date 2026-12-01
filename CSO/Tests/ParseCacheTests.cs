using System.Text.Json;

namespace SessionOrganiser.Tests;

/// <summary>P04: the reader's per-file cache — reuse within a run, the file beside
/// the store that carries it across restarts, and what invalidates it.</summary>
public class ParseCacheTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    private string Root => _dir.Path;
    private string CacheFile => Path.Combine(_dir.Path, "cache", "scan-cache.json");
    private static readonly string[] Jsonl = ["*.jsonl"];

    private void Seed()
    {
        new TranscriptBuilder().User("first prompt", "2026-01-01T10:00:00.000Z", @"C:\a").Assistant("r", "2026-01-01T10:01:00.000Z", @"C:\a")
            .AssistantUsage("more", "2026-01-01T10:02:00.000Z", "claude-fable-5-1", 10, 20, 30, 40, "m1").WriteTo(Root, "s1");
        new TranscriptBuilder().User("second", "2026-01-02T10:00:00.000Z", @"C:\b").CustomTitle("Second session").WriteTo(Root, "s2");
    }

    private static string Fingerprint(SessionReader.FolderScan scan) =>
        JsonSerializer.Serialize(scan.Sessions.OrderBy(s => s.Id).Select(s => new
        {
            s.Id, s.Title, s.FirstActivityUtc, s.LatestActivityUtc, s.Usage,
            Cwds = s.CwdCounts.OrderBy(c => c.Key).Select(c => new { c.Key, c.Value.Records, c.Value.Spans }),
        }));

    [Fact]
    public void A_second_scan_of_unchanged_files_parses_nothing()
    {
        Seed();
        var cache = new ParseCache();
        var first = SessionReader.ScanFolder(Root, Jsonl, false, cache);
        Assert.Equal((2, 0, 0), (cache.Parsed, cache.Hits, cache.Resumed));

        var second = SessionReader.ScanFolder(Root, Jsonl, false, cache);
        Assert.Equal((0, 2), (cache.Parsed, cache.Hits));
        Assert.Equal(Fingerprint(first), Fingerprint(second));
        Assert.Equal("Second session", second.Sessions.Single(s => s.Id == "s2").Title);
    }

    [Fact]
    public void Save_then_load_carries_the_entries_into_a_fresh_cache()
    {
        Seed();
        var cache = new ParseCache();
        var before = SessionReader.ScanFolder(Root, Jsonl, false, cache);
        Assert.True(cache.Dirty);
        Assert.True(cache.Save(CacheFile));
        Assert.False(cache.Dirty);
        Assert.False(cache.Save(CacheFile));                      // nothing new: no write
        Assert.False(File.Exists(CacheFile + ".tmp"));

        var loaded = new ParseCache();
        loaded.Load(CacheFile);
        Assert.Equal(2, loaded.Count);
        Assert.False(loaded.Dirty);
        var after = SessionReader.ScanFolder(Root, Jsonl, false, loaded);
        Assert.Equal((0, 2), (loaded.Parsed, loaded.Hits));
        Assert.Equal(Fingerprint(before), Fingerprint(after));

        var usage = after.Sessions.Single(s => s.Id == "s1").Usage!;
        Assert.Equal((1, 10L, 20L), (usage.Turns, usage.InputTokens, usage.OutputTokens));
        Assert.Equal(20L, usage.OutputByModel["claude-fable-5-1"]);
    }

    [Fact]
    public void A_changed_file_is_read_again_and_a_missing_one_is_dropped()
    {
        Seed();
        var cache = new ParseCache();
        SessionReader.ScanFolder(Root, Jsonl, false, cache);

        File.AppendAllText(Path.Combine(Root, "s2.jsonl"), new TranscriptBuilder().CustomTitle("Renamed").Text().TrimEnd('\n') + "\n");
        var scan = SessionReader.ScanFolder(Root, Jsonl, false, cache);
        Assert.Equal(1, cache.Hits);
        Assert.Equal(1, cache.Parsed + cache.Resumed);
        Assert.Equal("Renamed", scan.Sessions.Single(s => s.Id == "s2").Title);

        File.Delete(Path.Combine(Root, "s1.jsonl"));
        SessionReader.ScanFolder(Root, Jsonl, false, cache);
        Assert.Equal(1, cache.Count);
        Assert.Null(cache.Previous(Path.Combine(Root, "s1.jsonl")));
        Assert.NotNull(cache.Previous(Path.Combine(Root, "s2.jsonl")));
    }

    [Fact]
    public void A_cache_written_by_another_reader_or_format_is_ignored()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(CacheFile)!);
        File.WriteAllText(CacheFile, "{\"format\":1,\"reader\":999,\"files\":{\"C:\\\\x\\\\a.jsonl\":{\"length\":1}}}");
        var cache = new ParseCache();
        cache.Load(CacheFile);
        Assert.Equal(0, cache.Count);

        File.WriteAllText(CacheFile, $"{{\"format\":999,\"reader\":{SessionReader.ReaderVersion},\"files\":{{\"C:\\\\x\\\\a.jsonl\":{{\"length\":1}}}}}}");
        cache.Load(CacheFile);
        Assert.Equal(0, cache.Count);
    }

    [Fact]
    public void A_corrupt_or_missing_cache_file_is_ignored_without_throwing()
    {
        var cache = new ParseCache();
        cache.Load(CacheFile);                                    // nothing there yet
        Assert.Equal(0, cache.Count);

        Directory.CreateDirectory(Path.GetDirectoryName(CacheFile)!);
        File.WriteAllText(CacheFile, "{ not json");
        cache.Load(CacheFile);
        Assert.Equal(0, cache.Count);
    }

    [Fact]
    public void A_save_that_cannot_write_reports_false_and_stays_dirty()
    {
        Seed();
        var cache = new ParseCache();
        SessionReader.ScanFolder(Root, Jsonl, false, cache);
        Directory.CreateDirectory(CacheFile);                     // a folder where the file should be
        Assert.False(cache.Save(CacheFile));
        Assert.True(cache.Dirty);
    }

    [Fact]
    public void Entries_are_never_mutated_after_they_land_in_the_cache()
    {
        Seed();
        var cache = new ParseCache();
        var first = SessionReader.ScanFolder(Root, Jsonl, false, cache);
        var s1 = first.Sessions.Single(s => s.Id == "s1");
        var spansBefore = s1.CwdCounts[@"C:\a"].Spans.Select(x => (x.FirstUtc, x.LastUtc)).ToArray();

        File.AppendAllText(Path.Combine(Root, "s1.jsonl"),
            new TranscriptBuilder().User("later", "2026-01-01T10:10:00.000Z", @"C:\a").Text().TrimEnd('\n') + "\n");
        var second = SessionReader.ScanFolder(Root, Jsonl, false, cache);

        Assert.Equal(spansBefore, s1.CwdCounts[@"C:\a"].Spans.Select(x => (x.FirstUtc, x.LastUtc)).ToArray());   // the old session is untouched
        var span = Assert.Single(second.Sessions.Single(s => s.Id == "s1").CwdCounts[@"C:\a"].Spans);
        Assert.Equal(new DateTime(2026, 1, 1, 10, 10, 0, DateTimeKind.Utc), span.LastUtc);
    }

    [Fact]
    public void Live_folder_scans_from_a_saved_cache_without_parsing_and_agrees_with_a_cold_scan()
    {
        LiveData.RequireTranscripts();
        var cold = new ParseCache();
        var a = SessionReader.ScanFolder(LiveData.Transcripts!, Jsonl, false, cold);
        Assert.True(cold.Parsed > 0);
        Assert.True(cold.Save(CacheFile));

        var warm = new ParseCache();
        warm.Load(CacheFile);
        var b = SessionReader.ScanFolder(LiveData.Transcripts!, Jsonl, false, warm);
        Assert.Equal(0, warm.Parsed + warm.Resumed);
        Assert.Equal(a.Sessions.Count, warm.Hits);
        Assert.Equal(Fingerprint(a), Fingerprint(b));
    }
}
