namespace SessionOrganiser.Tests;

/// <summary>T03: <see cref="SessionReader.LastExchanges"/> grouping, ordering,
/// sidechain skipping, count and character budgets.</summary>
public class SessionReaderExchangeTests
{
    private static List<SessionReader.Exchange> Last(TempDir dir, TranscriptBuilder b, int count, int maxChars, out int dropped)
        => SessionReader.LastExchanges(b.WriteTo(dir.Path), count, maxChars, out dropped);

    [Fact]
    public void Groups_prompt_with_all_following_assistant_text_newest_first()
    {
        using var dir = new TempDir();
        var ex = Last(dir, new TranscriptBuilder()
            .User("q1", "2026-01-01T00:00:00Z").AssistantToolUse().Assistant("a1a", "2026-01-01T00:00:02Z").ToolResult().Assistant("a1b", "2026-01-01T00:00:03Z")
            .User("q2", "2026-01-01T00:01:00Z").Assistant("a2", "2026-01-01T00:01:02Z"), 10, 0, out var dropped);
        Assert.Equal(0, dropped);
        Assert.Equal(2, ex.Count);
        Assert.Equal("q2", ex[0].Prompt);
        Assert.Equal("a2", ex[0].Reply);
        Assert.Equal("q1", ex[1].Prompt);
        Assert.Equal("a1a\n\na1b", ex[1].Reply);
        Assert.Equal(2, ex[1].ReplyTurns);
        Assert.Equal("2026-01-01T00:00:03Z", ex[1].ReplyTimestampUtc);
    }

    [Fact]
    public void Sidechain_records_are_ignored()
    {
        using var dir = new TempDir();
        var ex = Last(dir, new TranscriptBuilder()
            .User("main q").User("sub q", side: true).Assistant("sub a", side: true).Assistant("main a"), 10, 0, out _);
        var e = Assert.Single(ex);
        Assert.Equal("main q", e.Prompt);
        Assert.Equal("main a", e.Reply);
    }

    [Fact]
    public void Reply_before_any_prompt_becomes_promptless_exchange()
    {
        using var dir = new TempDir();
        var ex = Last(dir, new TranscriptBuilder().Assistant("resumed reply").User("q").Assistant("a"), 10, 0, out _);
        Assert.Equal(2, ex.Count);
        Assert.Null(ex[1].Prompt);
        Assert.Equal("resumed reply", ex[1].Reply);
    }

    [Fact]
    public void Count_keeps_newest_and_reports_dropped()
    {
        using var dir = new TempDir();
        var b = new TranscriptBuilder();
        for (var i = 1; i <= 5; i++) b.User("q" + i, $"2026-01-01T00:0{i}:00Z").Assistant("a" + i, $"2026-01-01T00:0{i}:30Z");
        var ex = Last(dir, b, 2, 0, out var dropped);
        Assert.Equal(new[] { "q5", "q4" }, ex.Select(e => e.Prompt).ToArray());
        Assert.Equal(0, dropped);   // asking for 2 and getting 2 is not a shortfall
    }

    [Fact]
    public void Unlimited_count_with_char_budget_drops_oldest_and_counts_them()
    {
        using var dir = new TempDir();
        var b = new TranscriptBuilder();
        for (var i = 1; i <= 4; i++) b.User("q" + i).Assistant(new string('x', 100));
        var ex = Last(dir, b, 0, 250, out var dropped);
        Assert.Equal(2, ex.Count);
        Assert.Equal(2, dropped);
        Assert.Equal("q4", ex[0].Prompt);
    }

    [Fact]
    public void Newest_exchange_is_kept_even_when_over_budget()
    {
        using var dir = new TempDir();
        var ex = Last(dir, new TranscriptBuilder().User("q").Assistant(new string('x', 5000)), 0, 100, out var dropped);
        Assert.Single(ex);
        Assert.Equal(0, dropped);
    }

    [Fact]
    public void Prompt_strips_harness_context_and_keeps_typed_text_from_second_block()
    {
        using var dir = new TempDir();
        var ex = Last(dir, new TranscriptBuilder().UserBlocks("2026-01-01T00:00:00Z", @"C:\build",
            new { type = "text", text = "<ide_selection>x</ide_selection>" },
            new { type = "text", text = "typed" }).Assistant("a"), 10, 0, out _);
        Assert.Equal("typed", Assert.Single(ex).Prompt);
    }

    [Fact]
    public void Unreadable_or_malformed_tail_returns_what_was_parsed()
    {
        using var dir = new TempDir();
        var ex = Last(dir, new TranscriptBuilder().User("q").Assistant("a").RawLine("{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"trunc"), 10, 0, out _);
        var e = Assert.Single(ex);
        Assert.Equal("a", e.Reply);
    }

    [Fact]
    public void Missing_file_returns_empty()
    {
        var ex = SessionReader.LastExchanges(@"C:\nope\" + Guid.NewGuid() + ".jsonl", 5, 0, out var dropped);
        Assert.Empty(ex);
        Assert.Equal(0, dropped);
    }
}
