using System.Text;
using System.Text.Json;

namespace SessionOrganiser.Tests;

/// <summary>P03: a transcript that has only grown is parsed from where the last
/// pass stopped, and the result is indistinguishable from parsing it whole.</summary>
public class IncrementalScanTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    private static readonly string[] Jsonl = ["*.jsonl"];
    private static readonly UTF8Encoding Utf8 = new(false);

    private static string Ts(int minutes) => new DateTime(2026, 1, 1, 10, 0, 0, DateTimeKind.Utc).AddMinutes(minutes).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'");

    /// <summary>Everything a scan says about the one session in the folder, as JSON.</summary>
    private static string Fingerprint(SessionReader.FolderScan scan)
    {
        var s = Assert.Single(scan.Sessions);
        return JsonSerializer.Serialize(new
        {
            s.Id, s.Title, s.FirstActivityUtc, s.LatestActivityUtc, s.Usage,
            Cwds = s.CwdCounts.OrderBy(c => c.Key).Select(c => new { c.Key, c.Value.Records, c.Value.Spans }),
        });
    }

    /// <summary>The folder scanned by a cache that has never seen it: the reference.</summary>
    private string Whole() => Fingerprint(SessionReader.ScanFolder(_dir.Path, Jsonl, false, new ParseCache()));

    private string Path_ => Path.Combine(_dir.Path, "s.jsonl");

    private TranscriptBuilder FirstPart() => new TranscriptBuilder()
        .User("first prompt", Ts(0), @"C:\a")
        .AssistantUsage("reply", Ts(1), "claude-fable-5-1", 10, 20, 0, 0, "m1")
        .User("second prompt", Ts(2), @"C:\a")
        .AssistantUsage("reply two", Ts(3), "claude-fable-5-1", 10, 20, 0, 0, "m2");

    [Fact]
    public void Appended_records_are_parsed_from_the_offset_and_match_a_whole_parse()
    {
        var b = FirstPart();
        var file = b.WriteTo(_dir.Path, "s");
        var cache = new ParseCache();
        SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);
        Assert.Equal((1, 0), (cache.Parsed, cache.Resumed));
        var state = cache.Previous(file)!;
        Assert.Equal(new FileInfo(file).Length, state.Offset);
        Assert.NotNull(state.Anchor);

        // An hour later: a new cwd, a rename, more usage on a new message, an older-format summary.
        File.AppendAllText(file, new TranscriptBuilder()
            .User("third prompt", Ts(70), @"C:\b")
            .AssistantUsage("reply three", Ts(71), "claude-opus-5", 5, 7, 1, 2, "m3")
            .CustomTitle("Renamed by hand")
            .Summary("ignored: custom wins")
            .Text(), Utf8);

        var scan = SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);
        Assert.Equal((0, 1), (cache.Parsed, cache.Resumed));
        Assert.Equal(Whole(), Fingerprint(scan));

        var s = scan.Sessions.Single();
        Assert.Equal("Renamed by hand", s.Title);
        Assert.Equal(3, s.Usage!.Turns);
        Assert.Equal(new DateTime(2026, 1, 1, 11, 11, 0, DateTimeKind.Utc), s.LatestActivityUtc);
        Assert.Equal(2, s.CwdCounts[@"C:\a"].Records);          // the first two prompts
        Assert.Equal(1, s.CwdCounts[@"C:\b"].Records);          // the third
        Assert.Equal(3, s.CwdCounts[@"C:\build"].Records);      // the three replies
    }

    [Fact]
    public void A_streamed_message_split_across_two_passes_is_counted_once()
    {
        var file = new TranscriptBuilder()
            .User("p", Ts(0), @"C:\a")
            .AssistantUsage("block one", Ts(1), "claude-fable-5-1", 10, 20, 0, 0, "shared")
            .WriteTo(_dir.Path, "s");
        var cache = new ParseCache();
        SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);

        File.AppendAllText(file, new TranscriptBuilder()
            .AssistantUsage("block two", Ts(1), "claude-fable-5-1", 10, 20, 0, 0, "shared")
            .AssistantUsage("next message", Ts(2), "claude-fable-5-1", 1, 1, 0, 0, "other")
            .Text(), Utf8);
        var scan = SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);
        Assert.Equal(1, cache.Resumed);
        Assert.Equal(2, scan.Sessions.Single().Usage!.Turns);
        Assert.Equal(Whole(), Fingerprint(scan));
    }

    [Fact]
    public void A_rewritten_file_is_read_from_the_start()
    {
        var file = FirstPart().WriteTo(_dir.Path, "s");
        var cache = new ParseCache();
        SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);

        // Longer than before, but not the same bytes at the old stopping point.
        File.WriteAllText(file, new TranscriptBuilder().User("a different session altogether", Ts(0), @"C:\z")
            .Assistant(new string('x', 500), Ts(1)).Text(), Utf8);
        var scan = SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);
        Assert.Equal((1, 0), (cache.Parsed, cache.Resumed));
        Assert.Equal(Whole(), Fingerprint(scan));
        Assert.Equal("a different session altogether", scan.Sessions.Single().Title);
    }

    [Fact]
    public void A_truncated_file_is_read_from_the_start()
    {
        var b = FirstPart();
        var file = b.WriteTo(_dir.Path, "s");
        var cache = new ParseCache();
        SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);

        File.WriteAllText(file, new TranscriptBuilder().User("only this", Ts(0), @"C:\a").Text(), Utf8);
        var scan = SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);
        Assert.Equal((1, 0), (cache.Parsed, cache.Resumed));
        Assert.Equal("only this", scan.Sessions.Single().Title);
        Assert.Null(scan.Sessions.Single().Usage);
    }

    [Fact]
    public void A_complete_final_record_without_a_newline_is_counted_once()
    {
        var file = FirstPart().WriteTo(_dir.Path, "s", trailingNewline: false);
        var cache = new ParseCache();
        var first = SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);
        Assert.Equal(2, first.Sessions.Single().Usage!.Turns);                  // the unterminated tail was read
        Assert.True(cache.Previous(file)!.TailLength > 0);

        File.AppendAllText(file, "\n" + new TranscriptBuilder().User("after", Ts(5), @"C:\a").Text(), Utf8);
        var scan = SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);
        Assert.Equal(1, cache.Resumed);
        Assert.Equal(2, scan.Sessions.Single().Usage!.Turns);                   // not three
        Assert.Equal(3, scan.Sessions.Single().CwdCounts[@"C:\a"].Records);
        Assert.Equal(Whole(), Fingerprint(scan));
        Assert.Equal(0, cache.Previous(file)!.TailLength);
    }

    [Fact]
    public void A_half_written_final_record_is_picked_up_once_it_is_complete()
    {
        var whole = FirstPart().Text();
        var cut = whole.LastIndexOf('{');                                          // inside the last record
        File.WriteAllText(Path_, whole[..(cut + 40)], Utf8);
        var cache = new ParseCache();
        var first = SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);
        Assert.Equal(1, first.Sessions.Single().Usage!.Turns);                  // the torn record was skipped
        Assert.Equal(0, cache.Previous(Path_)!.TailLength);

        File.AppendAllText(Path_, whole[(cut + 40)..], Utf8);
        var scan = SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);
        Assert.Equal(1, cache.Resumed);
        Assert.Equal(2, scan.Sessions.Single().Usage!.Turns);
        Assert.Equal(Whole(), Fingerprint(scan));
    }

    [Fact]
    public void An_unchanged_file_is_a_hit_and_a_resumed_state_round_trips_through_the_cache_file()
    {
        var file = FirstPart().WriteTo(_dir.Path, "s");
        var cache = new ParseCache();
        SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);
        File.AppendAllText(file, new TranscriptBuilder().User("more", Ts(9), @"C:\a").Text(), Utf8);
        SessionReader.ScanFolder(_dir.Path, Jsonl, false, cache);
        Assert.Equal(1, cache.Resumed);

        var cacheFile = Path.Combine(_dir.Path, "c", "scan-cache.json");
        Assert.True(cache.Save(cacheFile));
        var loaded = new ParseCache();
        loaded.Load(cacheFile);
        Assert.Equal(cache.Previous(file)!.Offset, loaded.Previous(file)!.Offset);
        Assert.Equal(cache.Previous(file)!.Anchor, loaded.Previous(file)!.Anchor);

        File.AppendAllText(file, new TranscriptBuilder().User("even more", Ts(12), @"C:\a").Text(), Utf8);
        var scan = SessionReader.ScanFolder(_dir.Path, Jsonl, false, loaded);
        Assert.Equal((0, 1, 0), (loaded.Parsed, loaded.Resumed, loaded.Hits));
        Assert.Equal(Whole(), Fingerprint(scan));
    }

    [Fact]
    public void Live_transcripts_split_in_two_parse_the_same_incrementally_as_whole()
    {
        LiveData.RequireTranscripts();
        var files = Directory.GetFiles(LiveData.Transcripts!, "*.jsonl")
            .Select(f => new FileInfo(f))
            .Where(f => f.Length is > 100_000 and < 25_000_000)
            .OrderByDescending(f => f.Length)
            .Take(25)
            .ToList();
        Assert.SkipWhen(files.Count == 0, "no transcripts between 100 KB and 25 MB");

        foreach (var fi in files)
        {
            var bytes = File.ReadAllBytes(fi.FullName);
            var cut = Array.IndexOf(bytes, (byte)'\n', (int)(bytes.Length * 0.6));   // a line boundary about 60% in
            Assert.SkipWhen(cut < 0, "no line boundary");
            cut++;

            using var dir = new TempDir();
            var copy = Path.Combine(dir.Path, fi.Name);
            File.WriteAllBytes(copy, bytes[..cut]);
            var cache = new ParseCache();
            SessionReader.ScanFolder(dir.Path, Jsonl, false, cache);

            using (var fs = new FileStream(copy, FileMode.Append)) fs.Write(bytes, cut, bytes.Length - cut);
            var incremental = SessionReader.ScanFolder(dir.Path, Jsonl, false, cache);
            Assert.True(cache.Resumed == 1, $"{fi.Name}: expected a resume, got parsed={cache.Parsed}");

            var whole = SessionReader.ScanFolder(dir.Path, Jsonl, false, new ParseCache());
            Assert.True(Fingerprint(whole) == Fingerprint(incremental), $"{fi.Name}: incremental parse differs from the whole parse");
        }
    }
}
