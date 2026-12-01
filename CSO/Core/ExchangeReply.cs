namespace SessionOrganiser;

/// <summary>
/// The reply to a <c>getExchanges</c>: the last N exchanges of a transcript — your
/// prompt plus everything Claude said in reply — as raw Markdown, newest first,
/// capped so one reply can't push megabytes across the WebView bridge. The one
/// door for reading a conversation tail, serving both the report (which shows the
/// exchanges) and a pull (which writes one into a card's notes); reading ten
/// costs the same file walk as reading one, so <c>count</c> only changes how much
/// comes back. Pure apart from reading the file, so it runs on any thread — the
/// host calls it from the thread pool.
/// </summary>
public static class ExchangeReply
{
    /// <summary>
    /// How much of one reply is handed to the UI. A pulled exchange goes into
    /// organiser.json, which is loaded whole on every start, so an enormous one is
    /// capped rather than allowed to bloat the store; the UI says so when it happens.
    /// </summary>
    public const int LastResponseMaxChars = 100_000;

    /// <summary>Most exchanges the report will ever ask for by number. Zero is the
    /// separate case — the picker's <b>Max</b> — and means "every one in the file",
    /// bounded by <see cref="TotalMaxChars"/> rather than by a count.</summary>
    public const int MaxCount = 20;

    /// <summary>
    /// Ceiling on one reply as a whole. The newest exchange always goes out however
    /// big it is; older ones only while there's budget left, so a session full of
    /// enormous responses can't push megabytes through the bridge at once. It
    /// bounds the reader too, which is what makes "every exchange" a safe thing to
    /// ask for: without it, an unlimited read would hold a whole transcript in
    /// memory before any of this got a say.
    /// </summary>
    public const int TotalMaxChars = 250_000;

    /// <summary>
    /// The same ceiling for a report on one session (a card's ⋯ → Report). There
    /// the worry behind <see cref="TotalMaxChars"/> — Expand all multiplying it by
    /// every section — doesn't arise, and asking for one conversation on Max means
    /// wanting all of it. Measured over 83 transcripts on 2026-11-17, the largest
    /// held 2.5 million characters of conversation, 15 were over 250,000 and none
    /// were near this; it is here only so a freak transcript costs seconds to draw
    /// rather than taking the board down.
    /// </summary>
    public const int OneSessionMaxChars = 5_000_000;

    /// <summary>A prompt is usually a line or two, but it can carry a pasted wall of
    /// text. Capped well below a response, which is the part worth reading.</summary>
    public const int PromptMaxChars = 20_000;

    /// <summary>
    /// Build the reply for session <paramref name="id"/> from <paramref name="file"/>
    /// (null when the session has no file: the reply then says "not found"). The
    /// count is clamped to what the picker offers, with 0 passing through as "every
    /// exchange". <paramref name="tag"/> is echoed untouched so the board can route
    /// the reply. <paramref name="oneSession"/> is a report on that session alone,
    /// which gets <see cref="OneSessionMaxChars"/> instead of
    /// <see cref="TotalMaxChars"/>; the ceiling used goes back in the reply so the
    /// board can name it. Always answers, so the UI never waits on nothing.
    /// </summary>
    public static ExchangesPayload Build(string id, string? tag, string? file, int count, IImageStore? images, bool oneSession = false)
    {
        if (count < 0) count = 0;
        if (count > MaxCount) count = MaxCount;

        var maxChars = oneSession ? OneSessionMaxChars : TotalMaxChars;
        var kept = new List<ExchangePayload>();
        var omitted = 0;

        if (file is not null)
        {
            var budget = maxChars;
            // The reader drops what it couldn't afford to hold; the loop below
            // drops what won't fit in the reply. Both are the same shortfall to
            // the person reading, so they're reported as one number.
            var list = SessionReader.LastExchanges(file, count, maxChars, out omitted, images);
            foreach (var x in list)   // newest first
            {
                var prompt = x.Prompt ?? "";
                var promptTruncated = prompt.Length > PromptMaxChars;
                if (promptTruncated) prompt = prompt.Substring(0, PromptMaxChars);

                var reply = x.Reply;
                var replyTruncated = reply.Length > LastResponseMaxChars;
                if (replyTruncated) reply = reply.Substring(0, LastResponseMaxChars);

                var cost = prompt.Length + reply.Length;
                if (kept.Count > 0 && cost > budget) { omitted++; continue; }
                budget -= cost;

                kept.Add(new ExchangePayload(prompt, x.PromptTimestampUtc, promptTruncated,
                                             reply, x.ReplyTimestampUtc, replyTruncated, x.ReplyTurns));
            }
        }

        return new ExchangesPayload(id, tag, kept.Count > 0, kept, omitted, maxChars);
    }
}
