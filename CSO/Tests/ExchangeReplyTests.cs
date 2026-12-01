namespace SessionOrganiser.Tests;

/// <summary>B02: the reply behind a report section or a pull — count clamping,
/// the per-half caps, the budget, and the "not found" answer.</summary>
public class ExchangeReplyTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    private static string Ts(int i) => new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMinutes(i * 2).ToString("o");

    /// <summary>A transcript of <paramref name="n"/> exchanges, prompt "p1".."pN" and a
    /// reply of <paramref name="replyChars"/> characters each.</summary>
    private string Transcript(int n, int replyChars = 10)
    {
        var b = new TranscriptBuilder();
        for (var i = 1; i <= n; i++)
            b.User($"p{i}", Ts(2 * i - 1)).Assistant(new string((char)('a' + i % 26), replyChars), Ts(2 * i));
        return b.WriteTo(_dir.Path);
    }

    [Fact]
    public void A_session_without_a_file_answers_not_found_with_the_tag_echoed()
    {
        var r = ExchangeReply.Build("abc", "pull", null, 1, null);
        Assert.Equal(("abc", "pull", false, 0, 0), (r.Id, r.Tag, r.Found, r.Exchanges.Count, r.Omitted));
    }

    [Fact]
    public void Count_is_clamped_to_the_picker_and_zero_means_every_exchange()
    {
        var file = Transcript(25);
        Assert.Equal(20, ExchangeReply.Build("id", null, file, 25, null).Exchanges.Count);
        Assert.Equal(20, ExchangeReply.Build("id", null, file, ExchangeReply.MaxCount + 100, null).Exchanges.Count);
        Assert.Equal(25, ExchangeReply.Build("id", null, file, 0, null).Exchanges.Count);
        Assert.Equal(25, ExchangeReply.Build("id", null, file, -3, null).Exchanges.Count);

        var three = ExchangeReply.Build("id", null, file, 3, null);
        Assert.True(three.Found);
        Assert.Equal(new[] { "p25", "p24", "p23" }, three.Exchanges.Select(x => x.Prompt));      // newest first
        Assert.Equal(0, three.Omitted);
        Assert.Equal(1, three.Exchanges[0].ReplyTurns);
    }

    [Fact]
    public void Long_halves_are_cut_and_flagged()
    {
        var b = new TranscriptBuilder()
            .User(new string('q', ExchangeReply.PromptMaxChars + 5000), Ts(1))
            .Assistant(new string('r', ExchangeReply.LastResponseMaxChars + 50_000), Ts(2));
        var file = b.WriteTo(_dir.Path);

        var only = Assert.Single(ExchangeReply.Build("id", null, file, 1, null).Exchanges);
        Assert.True(only.PromptTruncated);
        Assert.Equal(ExchangeReply.PromptMaxChars, only.Prompt.Length);
        Assert.True(only.ReplyTruncated);
        Assert.Equal(ExchangeReply.LastResponseMaxChars, only.Reply.Length);
        Assert.NotNull(only.PromptTimestampUtc);
        Assert.NotNull(only.ReplyTimestampUtc);
    }

    [Fact]
    public void Short_halves_are_untouched_and_unflagged()
    {
        var only = Assert.Single(ExchangeReply.Build("id", "pull", Transcript(1, 40), 1, null).Exchanges);
        Assert.Equal(("p1", false, false, 40), (only.Prompt, only.PromptTruncated, only.ReplyTruncated, only.Reply.Length));
    }

    [Fact]
    public void Older_exchanges_beyond_the_budget_are_counted_as_omitted_not_sent()
    {
        // Four replies of 100k characters: the newest always goes, the second fits,
        // the third would take the total past 250k.
        var r = ExchangeReply.Build("id", null, Transcript(4, 100_000), 0, null);
        Assert.Equal(2, r.Exchanges.Count);
        Assert.Equal(2, r.Omitted);
        Assert.Equal("p4", r.Exchanges[0].Prompt);
        Assert.True(r.Exchanges.Sum(x => x.Prompt.Length + x.Reply.Length) <= ExchangeReply.TotalMaxChars);
        Assert.Equal(ExchangeReply.TotalMaxChars, r.MaxChars);
    }

    [Fact]
    public void A_report_on_one_session_gets_the_higher_ceiling_and_says_so()
    {
        // The same four 100k replies that a section among many cuts to two all fit.
        var file = Transcript(4, 100_000);
        var r = ExchangeReply.Build("id", null, file, 0, null, oneSession: true);
        Assert.Equal((4, 0, ExchangeReply.OneSessionMaxChars), (r.Exchanges.Count, r.Omitted, r.MaxChars));
        Assert.Equal(new[] { "p4", "p3", "p2", "p1" }, r.Exchanges.Select(x => x.Prompt));

        // A numbered depth reads backwards through a cache keyed on the ceiling, so
        // the low read must not hand its trimmed result to the high one.
        Assert.Equal(2, ExchangeReply.Build("id", null, file, 4, null).Exchanges.Count);
        Assert.Equal(4, ExchangeReply.Build("id", null, file, 4, null, oneSession: true).Exchanges.Count);
    }

    [Fact]
    public void A_report_on_one_session_still_stops_at_its_ceiling()
    {
        // 60 replies capped at 100k each is 6 million characters: past the higher
        // ceiling, so the oldest still drop out — but ten times later than before.
        var r = ExchangeReply.Build("id", null, Transcript(60, ExchangeReply.LastResponseMaxChars), 0, null, oneSession: true);
        Assert.True(r.Omitted > 0);
        Assert.Equal(60, r.Exchanges.Count + r.Omitted);
        Assert.True(r.Exchanges.Sum(x => x.Prompt.Length + x.Reply.Length) <= ExchangeReply.OneSessionMaxChars);
    }
}
