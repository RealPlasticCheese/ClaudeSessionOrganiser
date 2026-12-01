using System.Reflection;

namespace SessionOrganiser.Tests;

/// <summary>E03: decoded search with options.</summary>
public class SearcherTests
{
    private static string Write(TempDir dir) => new TranscriptBuilder()
        .User("Please say \"hi\" to C:\\build\\x and test the latest JOB_NIGHTLY_EXPORT job", "2026-01-01T10:00:00Z")
        .AssistantToolUse().ToolResult()
        .Assistant("I ran the test.\nLatest output: JOB_CACHE_PURGE done", "2026-01-01T10:00:05Z")
        .Bookkeeping("queue-operation", "2026-01-01T10:00:06Z")
        .WriteTo(dir.Path);

    private static SessionSearcher.FileResult Find(string path, string q, bool mc = false, bool rx = false, bool ww = false)
    {
        var re = SessionSearcher.Compile(q, new SessionSearcher.SearchOptions(mc, rx, ww), out var err);
        Assert.Null(err);
        return SessionSearcher.SearchFile(path, re!, 100);
    }

    [Fact]
    public void Decoded_text_finds_quotes_and_backslashes_as_typed_and_reports_role()
    {
        using var dir = new TempDir();
        var p = Write(dir);
        var quoted = Find(p, "say \"hi\"");
        var m = Assert.Single(quoted.Matches);
        Assert.Equal("you", m.Role);
        Assert.Equal(1, m.Line);
        Assert.Contains("say \"hi\"", m.Snippet);
        Assert.Single(m.Spans);
        Assert.Equal("say \"hi\"", m.Snippet.Substring(m.Spans[0][0], m.Spans[0][1]));

        var path = Find(p, "C:\\build\\x");
        Assert.Single(path.Matches);

        var claude = Find(p, "CACHE_PURGE");
        Assert.Equal("claude", Assert.Single(claude.Matches).Role);
        Assert.DoesNotContain("\n", claude.Matches[0].Snippet);
    }

    /// <summary>The raw search is kept as the yardstick for the live equivalence test
    /// below, so it gets a check of its own that runs without live data.</summary>
    [Fact]
    public void The_raw_search_marks_each_hit_inside_its_snippet_and_stops_at_the_cap()
    {
        using var dir = new TempDir();
        var path = Path.Combine(dir.Path, "raw.jsonl");
        File.WriteAllLines(path,
        [
            "needle at the start",
            new string('x', 60) + "NEEDLE right at the padding",
            new string('y', 100) + "needle well past it",
            "nothing here",
            "needle again",
        ]);

        var r = SessionSearcher.SearchFileRaw(path, "needle", matchCase: false, maxMatches: 3);

        Assert.True(r.Truncated);
        Assert.Equal(new[] { 1, 2, 3 }, r.Matches.Select(m => m.Line));
        Assert.Equal(new[] { 0, 60, 61 }, r.Matches.Select(m => Assert.Single(m.Spans)[0]));   // 61: after the "…"
        Assert.All(r.Matches, m => Assert.Equal("needle", m.Snippet.Substring(m.Spans[0][0], m.Spans[0][1]), ignoreCase: true));

        var exact = SessionSearcher.SearchFileRaw(path, "needle", matchCase: true, maxMatches: 10);
        Assert.False(exact.Truncated);
        Assert.Equal(new[] { 1, 3, 5 }, exact.Matches.Select(m => m.Line));
    }

    [Fact]
    public void Tool_results_are_searchable_and_labelled()
    {
        using var dir = new TempDir();
        var p = new TranscriptBuilder().User("q").AssistantToolUse()
            .UserBlocks("2026-01-01T00:00:01Z", @"C:\build", new { type = "tool_result", tool_use_id = "t", content = "the file has NEEDLE inside" })
            .Assistant("a").WriteTo(dir.Path);
        var m = Assert.Single(Find(p, "needle").Matches);
        Assert.Equal("tool", m.Role);
    }

    [Fact]
    public void Whole_word_and_match_case_are_honoured()
    {
        using var dir = new TempDir();
        var p = Write(dir);
        Assert.Equal(2, Find(p, "test").Matches.Count);          // one match per line: the prompt and the reply
        Assert.Equal(2, Find(p, "test", ww: true).Matches.Count);
        Assert.Empty(Find(p, "atest", ww: true).Matches);        // inside "latest" only
        Assert.Equal(2, Find(p, "latest", ww: true).Matches.Count);
        Assert.Empty(Find(p, "TEST", mc: true).Matches);
    }

    [Fact]
    public void Regex_highlights_every_hit_in_the_snippet_and_invalid_patterns_are_reported()
    {
        using var dir = new TempDir();
        var p = Write(dir);
        var r = Find(p, @"JOB_[A-Z_]+", rx: true);
        Assert.Equal(2, r.Matches.Count);
        Assert.Equal("JOB_NIGHTLY_EXPORT", r.Matches[0].Snippet.Substring(r.Matches[0].Spans[0][0], r.Matches[0].Spans[0][1]));
        Assert.Null(SessionSearcher.Compile("(unclosed", new SessionSearcher.SearchOptions(false, true), out var err));
        Assert.StartsWith("Invalid regular expression", err);
        // a plain query with regex characters is literal
        Assert.Empty(Find(p, "(hi").Matches);
        Assert.Single(Find(p, "\"hi\"").Matches);
    }

    [Fact]
    public void Bookkeeping_lines_still_match_raw()
    {
        using var dir = new TempDir();
        var p = Write(dir);
        var m = Assert.Single(Find(p, "queue-operation").Matches);
        Assert.Equal("raw", m.Role);
        Assert.Equal(5, m.Line);
    }

    [Fact]
    public void Column_points_at_the_raw_line_when_the_text_is_found_there()
    {
        using var dir = new TempDir();
        var p = Write(dir);
        var m = Assert.Single(Find(p, "NIGHTLY_EXPORT").Matches);
        var raw = File.ReadAllLines(p)[0];
        Assert.Equal(raw.IndexOf("NIGHTLY_EXPORT", StringComparison.Ordinal) + 1, m.Col);
    }

    [Fact]
    public void Live_decoded_search_finds_every_raw_hit_that_lies_in_message_text()
    {
        LiveData.RequireTranscripts();
        // Smaller files only: this reads every matching line twice, which is a
        // correctness check, not a benchmark.
        var files = Directory.GetFiles(LiveData.Transcripts!, "*.jsonl").Where(f => new FileInfo(f).Length < 3_000_000).Take(25);
        var re = SessionSearcher.Compile("worktree", new SessionSearcher.SearchOptions(false), out _)!;
        foreach (var f in files)
        {
            var raw = SessionSearcher.SearchFileRaw(f, "worktree", false, int.MaxValue);
            var dec = SessionSearcher.SearchFile(f, re, int.MaxValue);
            // Every raw line hit inside a conversation record is also a decoded hit
            // unless the word only occurred in the JSON scaffolding of that line.
            var decLines = dec.Matches.Select(m => m.Line).ToHashSet();
            var lines = File.ReadAllLines(f);
            foreach (var m in raw.Matches)
            {
                var (text, role) = SessionSearcher.DecodedText(lines[m.Line - 1]);
                if (role == "raw" || text.Contains("worktree", StringComparison.OrdinalIgnoreCase))
                    Assert.Contains(m.Line, decLines);
            }
        }
    }
}

/// <summary>R06: the three places that name bridge messages agree.</summary>
public class BridgeDocSyncTests
{
    private static string Root => Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));

    /// <summary>The page and the board script it loads (wwwroot/js/*.js), as one text.</summary>
    private static string BoardSource() => string.Concat(
        new[] { Path.Combine(Root, "wwwroot", "index.html") }
            .Concat(Directory.GetFiles(Path.Combine(Root, "wwwroot", "js"), "*.js").OrderBy(f => f, StringComparer.Ordinal))
            .Select(File.ReadAllText));
    private static string[] Names(Type t) => t.GetFields(BindingFlags.Public | BindingFlags.Static).Select(f => (string)f.GetRawConstantValue()!).ToArray();

    [Fact]
    public void Every_message_constant_is_documented_and_used_by_the_ui()
    {
        var docs = File.ReadAllText(Path.Combine(Root, "docs", "architecture.md"));
        var html = BoardSource();
        foreach (var n in Names(typeof(Msg)))
        {
            Assert.True(docs.Contains("`" + n + "`"), $"UI→host message '{n}' is not in docs/architecture.md");
            Assert.True(html.Contains(n + ":'" + n + "'") , $"UI→host message '{n}' is not in the MSG table in index.html");
        }
        foreach (var n in Names(typeof(Push)))
        {
            Assert.True(docs.Contains("`" + n + "`"), $"host→UI message '{n}' is not in docs/architecture.md");
            Assert.True(html.Contains(n + ":'" + n + "'"), $"host→UI message '{n}' is not in the PUSH table in index.html");
        }
    }

    [Fact]
    public void Ui_sends_only_known_messages_and_handles_only_known_pushes()
    {
        var html = BoardSource();
        var msg = Names(typeof(Msg)).ToHashSet();
        var push = Names(typeof(Push)).ToHashSet();
        foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(html, @"send\(MSG\.(\w+)"))
            Assert.Contains(m.Groups[1].Value, msg);
        foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(html, @"m\.type===PUSH\.(\w+)"))
            Assert.Contains(m.Groups[1].Value, push);
        Assert.DoesNotMatch(@"send\('", html);
    }
}
