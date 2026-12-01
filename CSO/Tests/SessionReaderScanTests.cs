namespace SessionOrganiser.Tests;

/// <summary>T02: title selection, activity stamps, cwd tally and resilience of
/// <see cref="SessionReader.ScanFolder"/>.</summary>
public class SessionReaderScanTests
{
    private static SessionInfo ScanOne(TempDir dir, TranscriptBuilder b, bool trailingNewline = true)
    {
        b.WriteTo(dir.Path, trailingNewline: trailingNewline);
        var scan = SessionReader.ScanFolder(dir.Path, new[] { "*.jsonl" }, false);
        return Assert.Single(scan.Sessions);
    }

    [Fact]
    public void Title_prefers_custom_over_ai_over_summary_over_first_prompt()
    {
        using var dir = new TempDir();
        var s = ScanOne(dir, new TranscriptBuilder()
            .User("first prompt").Assistant("reply")
            .Summary("summary title").AiTitle("ai title").CustomTitle("custom title"));
        Assert.Equal("custom title", s.Title);
    }

    [Fact]
    public void Title_uses_last_custom_title_when_several()
    {
        using var dir = new TempDir();
        var s = ScanOne(dir, new TranscriptBuilder().User("p").CustomTitle("one").CustomTitle("two"));
        Assert.Equal("two", s.Title);
    }

    [Fact]
    public void Title_falls_back_to_ai_then_summary_then_prompt()
    {
        using var dir1 = new TempDir();
        Assert.Equal("ai", ScanOne(dir1, new TranscriptBuilder().User("p").Summary("sum").AiTitle("ai")).Title);
        using var dir2 = new TempDir();
        Assert.Equal("sum", ScanOne(dir2, new TranscriptBuilder().User("p").Summary("sum")).Title);
        using var dir3 = new TempDir();
        Assert.Equal("p", ScanOne(dir3, new TranscriptBuilder().User("p")).Title);
    }

    [Fact]
    public void Title_falls_back_to_file_id_when_nothing_usable()
    {
        using var dir = new TempDir();
        var b = new TranscriptBuilder().ToolResult().Bookkeeping("queue-operation", "2026-01-01T00:00:00Z");
        var s = ScanOne(dir, b);
        Assert.Equal(b.SessionId, s.Title);
    }

    [Fact]
    public void Title_strips_harness_context_and_skips_machine_only_first_record()
    {
        using var dir = new TempDir();
        var s = ScanOne(dir, new TranscriptBuilder()
            .ToolResult()
            .User("<system-reminder>ctx</system-reminder><ide_selection>sel</ide_selection>Real prompt"));
        Assert.Equal("Real prompt", s.Title);
    }

    [Fact]
    public void Title_uses_all_text_blocks_of_a_prompt()
    {
        using var dir = new TempDir();
        var s = ScanOne(dir, new TranscriptBuilder().UserBlocks("2026-01-01T00:00:00Z", @"C:\build",
            new { type = "text", text = "<ide_opened_file>f.cs</ide_opened_file>" },
            new { type = "text", text = "Typed text" }));
        Assert.Equal("Typed text", s.Title);
    }

    [Fact]
    public void Title_is_single_line_and_capped_at_120()
    {
        using var dir = new TempDir();
        var s = ScanOne(dir, new TranscriptBuilder().User("line1\r\nline2 " + new string('x', 200)));
        Assert.DoesNotContain("\n", s.Title);
        Assert.Equal(118, s.Title.Length);   // 117 chars + the ellipsis
        Assert.EndsWith("…", s.Title);
    }

    [Fact]
    public void Activity_stamps_come_from_conversation_turns_only()
    {
        using var dir = new TempDir();
        var s = ScanOne(dir, new TranscriptBuilder()
            .Bookkeeping("file-history-snapshot", "2025-12-31T00:00:00Z")
            .User("p", "2026-01-01T10:00:00Z")
            .Assistant("r", "2026-01-01T10:05:00Z")
            .ToolResult("2026-01-01T10:06:00Z")
            .Bookkeeping("ai-title-ish", "2026-01-09T00:00:00Z")
            .Bookkeeping("last-prompt", "2026-01-10T00:00:00Z"));
        Assert.Equal(new DateTime(2026, 1, 1, 10, 0, 0, DateTimeKind.Utc), s.FirstActivityUtc);
        Assert.Equal(new DateTime(2026, 1, 1, 10, 5, 0, DateTimeKind.Utc), s.LatestActivityUtc);
    }

    [Fact]
    public void Cwd_tally_is_case_insensitive_and_ignores_bookkeeping()
    {
        using var dir = new TempDir();
        var s = ScanOne(dir, new TranscriptBuilder()
            .User("p", "2026-01-01T10:00:00Z", @"c:\build\repo")
            .Assistant("r", "2026-01-01T10:01:00Z", @"C:\build\repo")
            .Bookkeeping("queue-operation", "2026-01-01T10:02:00Z", @"C:\other"));
        var use = Assert.Single(s.CwdCounts);
        Assert.Equal(2, use.Value.Records);
        Assert.Single(use.Value.Spans);
    }

    [Fact]
    public void Cwd_spans_split_on_gap()
    {
        using var dir = new TempDir();
        var gap = ActivitySpan.MergeGapMinutes + 1;
        var s = ScanOne(dir, new TranscriptBuilder()
            .User("p", "2026-01-01T10:00:00Z")
            .Assistant("r", "2026-01-01T10:01:00Z")
            .User("p2", $"2026-01-01T{10 + (gap + 1) / 60:00}:{(1 + gap) % 60:00}:00Z")
            .Assistant("r2", $"2026-01-01T{10 + (gap + 2) / 60:00}:{(2 + gap) % 60:00}:00Z"));
        Assert.Equal(2, s.CwdCounts.Single().Value.Spans.Count);
    }

    [Fact]
    public void Malformed_lines_and_blank_lines_are_skipped()
    {
        using var dir = new TempDir();
        var s = ScanOne(dir, new TranscriptBuilder()
            .RawLine("").RawLine("{not json").RawLine("[1,2]").RawLine("\"str\"")
            .User("good prompt").RawLine("{\"type\":\"user\",\"message\":5}"));
        Assert.Equal("good prompt", s.Title);
    }

    [Fact]
    public void File_without_trailing_newline_parses_last_line()
    {
        using var dir = new TempDir();
        var s = ScanOne(dir, new TranscriptBuilder().User("p").CustomTitle("tail"), trailingNewline: false);
        Assert.Equal("tail", s.Title);
    }

    [Fact]
    public void Cache_returns_new_title_when_file_grows()
    {
        using var dir = new TempDir();
        var b = new TranscriptBuilder().User("p");
        var path = b.WriteTo(dir.Path);
        Assert.Equal("p", SessionReader.ScanFolder(dir.Path, new[] { "*.jsonl" }, false).Sessions.Single().Title);
        File.AppendAllText(path, b.CustomTitle("renamed").Text().Split('\n')[^2] + "\n");
        Assert.Equal("renamed", SessionReader.ScanFolder(dir.Path, new[] { "*.jsonl" }, false).Sessions.Single().Title);
    }

    [Fact]
    public void Folder_diagnostics_report_missing_root_and_unmatched_files()
    {
        var missing = SessionReader.ScanFolder(@"C:\definitely\not\here\" + Guid.NewGuid(), new[] { "*.jsonl" }, false);
        Assert.False(missing.Diagnostic.RootExists);
        Assert.Empty(missing.Sessions);

        using var dir = new TempDir();
        File.WriteAllText(Path.Combine(dir.Path, "other.txt"), "x");
        var scan = SessionReader.ScanFolder(dir.Path, new[] { "*.jsonl" }, false);
        Assert.Equal(0, scan.Diagnostic.MatchedFiles);
        Assert.Equal(1, scan.Diagnostic.OtherFiles);
    }

    [Fact]
    public void Sessions_sort_newest_activity_first()
    {
        using var dir = new TempDir();
        new TranscriptBuilder().User("old", "2026-01-01T00:00:00Z").WriteTo(dir.Path, "aaa");
        new TranscriptBuilder().User("new", "2026-02-01T00:00:00Z").WriteTo(dir.Path, "bbb");
        var scan = SessionReader.ScanFolder(dir.Path, new[] { "*.jsonl" }, false);
        Assert.Equal(new[] { "bbb", "aaa" }, scan.Sessions.Select(s => s.Id).ToArray());
    }

    [Fact]
    public void Live_folder_scans_without_throwing_and_titles_have_no_harness_tags()
    {
        LiveData.RequireTranscripts();
        var scan = SessionReader.ScanFolder(LiveData.Transcripts!, new[] { "*.jsonl" }, false);
        Assert.NotEmpty(scan.Sessions);
        foreach (var s in scan.Sessions)
        {
            Assert.DoesNotContain("<system-reminder", s.Title);
        }
    }
}
