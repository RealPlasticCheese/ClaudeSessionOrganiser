using System.Diagnostics;

namespace SessionOrganiser.Tests;

/// <summary>P02 / P09 / P10: the fast paths must agree with the original ones.</summary>
public class ReaderEquivalenceTests
{
    private static void AssertSameScan(string path)
    {
        var slow = SessionReader.ScanWith(path, fast: false);
        var fast = SessionReader.ScanWith(path, fast: true);
        Assert.Equal(slow.Title, fast.Title);
        Assert.Equal(slow.FirstActivityUtc, fast.FirstActivityUtc);
        Assert.Equal(slow.LatestActivityUtc, fast.LatestActivityUtc);
        Assert.Equal(slow.Cwds.Keys.OrderBy(k => k), fast.Cwds.Keys.OrderBy(k => k));
        foreach (var (cwd, use) in slow.Cwds)
        {
            Assert.Equal(use.Records, fast.Cwds[cwd].Records);
            Assert.Equal(use.Spans.Select(s => (s.FirstUtc, s.LastUtc)), fast.Cwds[cwd].Spans.Select(s => (s.FirstUtc, s.LastUtc)));
        }
    }

    private static void AssertSameExchanges(string path, int count, int maxChars)
    {
        // Forward reference: the public entry with count <= 0 walks the file front to
        // back; emulate the bounded forward semantics by asking for everything and
        // trimming like the forward Trim() does — or simply compare against a fresh
        // forward run through the unlimited path where the count doesn't bind.
        var back = SessionReader.LastExchangesBackward(path, count, maxChars, out var backDropped);
        var all = SessionReader.LastExchanges(path, 0, 0, out _);          // every exchange, newest first
        // Forward semantics for a bounded count: keep the newest `count`, then trim
        // oldest while over maxChars (newest always kept); dropped = min(count, seen) - kept.
        var expected = all.Take(count).ToList();
        if (maxChars > 0)
        {
            long chars = expected.Sum(e => (long)(e.Prompt?.Length ?? 0) + e.Reply.Length);
            while (expected.Count > 1 && chars > maxChars)
            {
                var last = expected[^1];
                chars -= (last.Prompt?.Length ?? 0) + last.Reply.Length;
                expected.RemoveAt(expected.Count - 1);
            }
        }
        var expectedDropped = Math.Max(0, Math.Min(count, all.Count) - expected.Count);

        Assert.Equal(expected.Count, back.Count);
        for (var i = 0; i < expected.Count; i++)
        {
            Assert.Equal(expected[i].Prompt, back[i].Prompt);
            Assert.Equal(expected[i].Reply, back[i].Reply);
            Assert.Equal(expected[i].PromptTimestampUtc, back[i].PromptTimestampUtc);
            Assert.Equal(expected[i].ReplyTimestampUtc, back[i].ReplyTimestampUtc);
            Assert.Equal(expected[i].ReplyTurns, back[i].ReplyTurns);
        }
        Assert.Equal(expectedDropped, backDropped);
    }

    private static TranscriptBuilder Mixed()
    {
        var b = new TranscriptBuilder();
        b.Bookkeeping("queue-operation", "2026-01-01T09:59:00Z");
        b.Assistant("opening reply of a resumed session", "2026-01-01T09:59:30Z");
        for (var i = 1; i <= 12; i++)
        {
            b.User($"prompt {i} <system-reminder>x</system-reminder>", $"2026-01-01T10:{i:00}:00Z", i % 3 == 0 ? @"c:\other" : @"C:\build");
            b.AssistantToolUse($"2026-01-01T10:{i:00}:05Z").ToolResult($"2026-01-01T10:{i:00}:06Z");
            b.Assistant($"reply {i} part a", $"2026-01-01T10:{i:00}:10Z");
            if (i % 2 == 0) b.Assistant($"reply {i} part b " + new string('x', 40 * i), $"2026-01-01T10:{i:00}:20Z");
            if (i == 5) b.User("sub", "2026-01-01T10:05:30Z", side: true).Assistant("sub reply", "2026-01-01T10:05:40Z", side: true);
            if (i == 7) b.ImageOnly("2026-01-01T10:07:30Z").Assistant("about the image", "2026-01-01T10:07:40Z");
            if (i == 9) b.User("<command-name>/x</command-name>", "2026-01-01T10:09:30Z").User("<local-command-stdout>ok</local-command-stdout>", "2026-01-01T10:09:31Z");
        }
        b.CustomTitle("Mixed").RawLine("{bad json").RawLine("");
        b.UserString("old style string prompt", "2026-01-01T11:00:00Z").Assistant("last", "2026-01-01T11:00:10Z");
        return b;
    }

    [Fact]
    public void Fast_scan_equals_slow_scan_on_synthetic_transcript()
    {
        using var dir = new TempDir();
        AssertSameScan(Mixed().WriteTo(dir.Path));
        AssertSameScan(new TranscriptBuilder().User("p").WriteTo(dir.Path, "b", trailingNewline: false));
        // "message" before "type" in a record — the skimmer must still attribute it.
        var path = Path.Combine(dir.Path, "c.jsonl");
        File.WriteAllText(path, "{\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"first!\"}]},\"type\":\"user\",\"timestamp\":\"2026-01-01T00:00:00Z\",\"cwd\":\"C:\\\\b\"}\n"
                              + "{\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"text\",\"text\":\"big\"}]},\"type\":\"assistant\",\"timestamp\":\"2026-01-01T00:00:01Z\"}\n");
        AssertSameScan(path);
        Assert.Equal("first!", SessionReader.ScanWith(path, true).Title);
    }

    [Fact]
    public void Fast_scan_handles_lines_longer_than_the_buffer_and_crlf()
    {
        using var dir = new TempDir();
        var huge = new string('y', 600_000);
        var b = new TranscriptBuilder().User("small first").Assistant(huge).CustomTitle("after huge");
        var path = Path.Combine(dir.Path, "big.jsonl");
        File.WriteAllText(path, b.Text().Replace("\n", "\r\n"));
        AssertSameScan(path);
        Assert.Equal("after huge", SessionReader.ScanWith(path, true).Title);
    }

    [Theory]
    [InlineData(1, 0)]
    [InlineData(3, 0)]
    [InlineData(5, 0)]
    [InlineData(20, 0)]
    [InlineData(50, 0)]
    [InlineData(5, 200)]
    [InlineData(20, 150)]
    [InlineData(1, 10)]
    public void Backward_exchanges_equal_forward_on_synthetic_transcript(int count, int maxChars)
    {
        using var dir = new TempDir();
        AssertSameExchanges(Mixed().WriteTo(dir.Path), count, maxChars);
    }

    [Fact]
    public void Backward_reader_stitches_lines_across_blocks()
    {
        using var dir = new TempDir();
        var b = new TranscriptBuilder();
        for (var i = 0; i < 40; i++) b.User("q" + i, $"2026-01-01T00:{i:00}:00Z").Assistant("r" + i + new string('z', 7000), $"2026-01-01T00:{i:00}:30Z");
        var path = b.WriteTo(dir.Path);
        Assert.True(new FileInfo(path).Length > 3 * 65536);
        AssertSameExchanges(path, 7, 0);
        AssertSameExchanges(path, 40, 0);
    }

    [Fact]
    public void Tail_cache_returns_fresh_results_after_the_file_grows()
    {
        using var dir = new TempDir();
        var b = new TranscriptBuilder().User("q1").Assistant("a1");
        var path = b.WriteTo(dir.Path);
        Assert.Equal("q1", SessionReader.LastExchanges(path, 1, 0, out _).Single().Prompt);
        File.AppendAllText(path, new TranscriptBuilder().User("q2", "2026-02-01T00:00:00Z").Assistant("a2", "2026-02-01T00:00:01Z").Text());
        Assert.Equal("q2", SessionReader.LastExchanges(path, 1, 0, out _).Single().Prompt);
    }

    [Theory]
    [InlineData("{\"type\":\"user\",\"timestamp\":\"2026-08-25T09:29:59.812Z\",\"x\":1}", "2026-08-25T09:29:59.812Z")]
    [InlineData("  {\"timestamp\":\"2026-01-01T00:00:00Z\"}", "2026-01-01T00:00:00Z")]
    [InlineData("{\"message\":{\"timestamp\":\"nope\"},\"timestamp\":\"2026-01-01T00:00:00+00:00\"}", "2026-01-01T00:00:00+00:00")]
    [InlineData("{\"timestamp\":12345}", null)]
    [InlineData("not json at all", null)]
    [InlineData("{\"other\":\"x\"}", null)]
    public void Timestamp_extractor_fast_path_matches_expectations(string line, string? expected)
        => Assert.Equal(expected, SessionSearcher.ExtractTimestamp(line));

    [Fact]
    public void Live_fast_scan_equals_slow_scan_on_every_transcript()
    {
        LiveData.RequireTranscripts();
        var files = Directory.GetFiles(LiveData.Transcripts!, "*.jsonl");
        Assert.NotEmpty(files);
        foreach (var f in files) SessionReader.ScanWith(f, false);          // warm the OS file cache first
        var sw = Stopwatch.StartNew();
        foreach (var f in files) SessionReader.ScanWith(f, false);
        var slowMs = sw.ElapsedMilliseconds;
        sw.Restart();
        foreach (var f in files) SessionReader.ScanWith(f, true);
        var fastMs = sw.ElapsedMilliseconds;
        foreach (var f in files) AssertSameScan(f);
        // Informational: surfaces in the test output.
        Assert.True(fastMs < slowMs, $"fast {fastMs} ms should beat slow {slowMs} ms");
    }

    [Fact]
    public void Live_backward_exchanges_equal_forward_on_every_transcript()
    {
        LiveData.RequireTranscripts();
        foreach (var f in Directory.GetFiles(LiveData.Transcripts!, "*.jsonl"))
            foreach (var count in new[] { 1, 3, 5, 10, 20 })
                AssertSameExchanges(f, count, 0);
    }

    [Fact]
    public void Live_backward_exchanges_with_budget_equal_forward()
    {
        LiveData.RequireTranscripts();
        foreach (var f in Directory.GetFiles(LiveData.Transcripts!, "*.jsonl"))
            AssertSameExchanges(f, 20, 200_000);
    }
}
