namespace SessionOrganiser.Tests;

/// <summary>B04/B05: what counts as typed text in a user record.</summary>
public class CleanPromptTests
{
    [Theory]
    [InlineData("system-reminder")]
    [InlineData("ide_selection")]
    [InlineData("ide_opened_file")]
    [InlineData("command-name")]
    [InlineData("command-message")]
    [InlineData("command-args")]
    [InlineData("local-command-stdout")]
    [InlineData("local-command-stderr")]
    [InlineData("local-command-caveat")]
    [InlineData("task-notification")]
    public void Text_wrapped_entirely_in_a_harness_tag_is_machinery(string tag)
    {
        Assert.Null(SessionReader.CleanPrompt($"<{tag}>stuff\nmore</{tag}>"));
        Assert.Equal("typed", SessionReader.CleanPrompt($"<{tag}>stuff</{tag}>\n typed "));
    }

    [Fact]
    public void Real_slash_command_record_is_machinery()
    {
        var text = "<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>";
        Assert.Null(SessionReader.CleanPrompt(text));
        Assert.Null(SessionReader.CleanPrompt("<local-command-stdout>Compacted </local-command-stdout>"));
    }

    [Fact]
    public void Unknown_tag_only_envelope_is_machinery_but_tag_plus_text_is_not()
    {
        Assert.Null(SessionReader.CleanPrompt("<future-thing attr=\"1\">x</future-thing>\n<other>y</other>"));
        Assert.Equal("<future-thing>x</future-thing> hello", SessionReader.CleanPrompt("<future-thing>x</future-thing> hello"));
        Assert.Equal("<b>bold</b> is markup someone typed", SessionReader.CleanPrompt("<b>bold</b> is markup someone typed"));
        Assert.Equal("< 5 and > 3", SessionReader.CleanPrompt("< 5 and > 3"));
        Assert.Equal("<unclosed>", SessionReader.CleanPrompt("<unclosed>"));
    }

    [Fact]
    public void Compaction_summary_is_machinery()
    {
        Assert.Null(SessionReader.CleanPrompt("This session is being continued from a previous conversation that ran out of context. The summary…"));
        Assert.Null(SessionReader.CleanPrompt("<system-reminder>x</system-reminder>\nThis session is being continued from a previous conversation"));
    }

    [Fact]
    public void Unclosed_harness_tag_is_stripped_to_end()
    {
        Assert.Equal("before", SessionReader.CleanPrompt("before <system-reminder>truncated"));
    }

    [Fact]
    public void Scan_ignores_machine_records_for_title_and_activity()
    {
        using var dir = new TempDir();
        new TranscriptBuilder()
            .User("<command-name>/init</command-name><command-message>init</command-message><command-args></command-args>", "2026-01-01T09:00:00Z")
            .User("<local-command-stdout>done</local-command-stdout>", "2026-01-01T09:00:01Z")
            .User("Actual first prompt", "2026-01-01T10:00:00Z")
            .Assistant("reply", "2026-01-01T10:01:00Z")
            .User("This session is being continued from a previous conversation. Summary: …", "2026-01-02T10:00:00Z")
            .WriteTo(dir.Path);
        var s = SessionReader.ScanFolder(dir.Path, new[] { "*.jsonl" }, false).Sessions.Single();
        Assert.Equal("Actual first prompt", s.Title);
        Assert.Equal(new DateTime(2026, 1, 1, 10, 0, 0, DateTimeKind.Utc), s.FirstActivityUtc);
        Assert.Equal(new DateTime(2026, 1, 1, 10, 1, 0, DateTimeKind.Utc), s.LatestActivityUtc);
    }

    [Fact]
    public void Scan_sidechain_records_do_not_move_activity_or_cwds()
    {
        using var dir = new TempDir();
        new TranscriptBuilder()
            .User("p", "2026-01-01T10:00:00Z")
            .Assistant("r", "2026-01-01T10:01:00Z")
            .Assistant("sub-agent", "2026-01-05T10:00:00Z", @"C:\subagent", side: true)
            .WriteTo(dir.Path);
        var s = SessionReader.ScanFolder(dir.Path, new[] { "*.jsonl" }, false).Sessions.Single();
        Assert.Equal(new DateTime(2026, 1, 1, 10, 1, 0, DateTimeKind.Utc), s.LatestActivityUtc);
        Assert.Single(s.CwdCounts);
    }

    [Fact]
    public void Scan_keeps_title_found_before_a_truncated_line()
    {
        using var dir = new TempDir();
        var b = new TranscriptBuilder().User("p").CustomTitle("kept");
        var path = b.WriteTo(dir.Path);
        File.AppendAllText(path, "{\"type\":\"user\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"trunc");
        var s = SessionReader.ScanFolder(dir.Path, new[] { "*.jsonl" }, false).Sessions.Single();
        Assert.Equal("kept", s.Title);
    }

    [Fact]
    public void Image_only_prompt_counts_as_a_turn_named_image()
    {
        using var dir = new TempDir();
        new TranscriptBuilder()
            .User("first", "2026-01-01T10:00:00Z").Assistant("a1", "2026-01-01T10:00:30Z")
            .ImageOnly("2026-01-01T11:00:00Z").Assistant("a2", "2026-01-01T11:00:30Z")
            .UserBlocks("2026-01-01T12:00:00Z", @"C:\build",
                new { type = "image", source = new { type = "base64", media_type = "image/png", data = "AA" } },
                new { type = "image", source = new { type = "base64", media_type = "image/png", data = "BB" } },
                new { type = "text", text = "two shots" })
            .Assistant("a3", "2026-01-01T12:00:30Z")
            .WriteTo(dir.Path);
        var path = Directory.GetFiles(dir.Path).Single();
        var ex = SessionReader.LastExchanges(path, 10, 0, out _);
        Assert.Equal(3, ex.Count);
        Assert.Equal("two shots\n\n[2 images]", ex[0].Prompt);
        Assert.Equal("[image]", ex[1].Prompt);
        Assert.Equal("a2", ex[1].Reply);
        var s = SessionReader.ScanFolder(dir.Path, new[] { "*.jsonl" }, false).Sessions.Single();
        Assert.Equal(new DateTime(2026, 1, 1, 12, 0, 30, DateTimeKind.Utc), s.LatestActivityUtc);
    }

    [Fact]
    public void Tool_result_with_image_is_still_machinery()
    {
        using var dir = new TempDir();
        var path = new TranscriptBuilder()
            .User("q").UserBlocks("2026-01-01T00:00:01Z", @"C:\build",
                new { type = "tool_result", tool_use_id = "t", content = new object[] { new { type = "image", source = new { } } } },
                new { type = "image", source = new { } })
            .Assistant("a").WriteTo(dir.Path);
        var ex = SessionReader.LastExchanges(path, 10, 0, out _);
        Assert.Single(ex);
        Assert.Equal("q", ex[0].Prompt);
    }

    [Fact]
    public void Live_report_has_no_prompt_starting_with_a_harness_tag()
    {
        LiveData.RequireTranscripts();
        // The live transcripts that carry a harness tag at all are the ones whose
        // prompts could start with one. Smaller files only, as the other live tests.
        var tagged = Directory.GetFiles(LiveData.Transcripts!, "*.jsonl")
            .Where(f => new FileInfo(f).Length < 3_000_000)
            .Where(f => File.ReadAllText(f) is var t && (t.Contains("<command-name>") || t.Contains("<task-notification>") || t.Contains("<local-command")))
            .Take(25)
            .ToList();
        Assert.SkipWhen(tagged.Count == 0, "no live transcript carries a harness tag");
        var exchanges = tagged.SelectMany(f => SessionReader.LastExchanges(f, 0, int.MaxValue, out _)).ToList();
        Assert.NotEmpty(exchanges);
        Assert.DoesNotContain(exchanges, e => e.Prompt != null && (e.Prompt.StartsWith("<command-name>") || e.Prompt.StartsWith("<task-notification>") || e.Prompt.StartsWith("<local-command")));

        var scan = SessionReader.ScanFolder(LiveData.Transcripts!, new[] { "*.jsonl" }, false);
        Assert.DoesNotContain(scan.Sessions, s => s.Title.StartsWith("<"));
        Assert.DoesNotContain(scan.Sessions, s => s.Title.StartsWith("This session is being continued"));
    }
}
