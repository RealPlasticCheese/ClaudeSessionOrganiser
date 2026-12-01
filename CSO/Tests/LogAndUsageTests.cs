namespace SessionOrganiser.Tests;

/// <summary>E11: the diagnostic log. The log is process-wide, so these point it
/// at their own folder for the duration and read back only their own lines: a
/// test running alongside may legitimately log a failure path of its own.</summary>
public class LogTests : IDisposable
{
    private readonly TempDir _dir = new();
    private readonly string _prior;
    public LogTests() { _prior = Log.Directory; Log.Directory = Path.Combine(_dir.Path, "logs"); Log.ResetRateLimit(); }
    public void Dispose() { Log.Directory = _prior; _dir.Dispose(); }

    /// <summary>This class's own lines. Another test may be appending a line of its
    /// own at this instant, so the files are opened shared rather than exclusively.</summary>
    private string[] Lines() => AllLines().Where(l => l.Contains(" LogTests.")).ToArray();

    private string[] AllLines()
    {
        if (!Directory.Exists(Log.Directory)) return [];
        var lines = new List<string>();
        foreach (var f in Directory.GetFiles(Log.Directory, "cso-*.log"))
        {
            using var fs = new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var sr = new StreamReader(fs);
            while (sr.ReadLine() is { } line) lines.Add(line);
        }
        return lines.ToArray();
    }

    /// <summary>A writer from another test can hold a file open for an instant.</summary>
    private static void DeleteWithRetry(string dir)
    {
        for (var attempt = 0; ; attempt++)
        {
            try { Directory.Delete(dir, true); return; }
            catch (IOException) when (attempt < 40) { Thread.Sleep(50); }
        }
    }

    [Fact]
    public void Warn_writes_area_type_and_message_without_stack_for_io_errors()
    {
        Log.Warn("LogTests.Io", new IOException("locked"));
        var line = Assert.Single(Lines());
        Assert.Contains("WARN LogTests.Io: locked [IOException] locked", line);
    }

    [Fact]
    public void Unexpected_exception_types_get_a_stack_trace()
    {
        try { throw new InvalidOperationException("boom"); }
        catch (Exception ex) { Log.Warn("LogTests.Boom", ex); }
        var lines = AllLines();
        var i = Array.FindIndex(lines, l => l.Contains("WARN LogTests.Boom"));
        Assert.True(i >= 0 && i + 1 < lines.Length && lines[i + 1].TrimStart().StartsWith("at "), "a stack frame should follow the line");
    }

    [Fact]
    public void Repeats_within_the_rate_window_are_dropped()
    {
        for (var i = 0; i < 50; i++) Log.Warn("LogTests.Tick", new IOException("same"));
        Assert.Single(Lines());
        Log.Warn("LogTests.Tick", new IOException("different"));
        Assert.Equal(2, Lines().Length);
    }

    [Fact]
    public void The_same_line_from_many_threads_at_once_is_written_once()
    {
        using var start = new Barrier(16);
        var threads = Enumerable.Range(0, 16).Select(_ => new Thread(() =>
        {
            start.SignalAndWait();
            Log.Warn("LogTests.Race", new IOException("same"));
        })).ToList();
        threads.ForEach(t => t.Start());
        threads.ForEach(t => t.Join());

        Assert.Single(Lines());
    }

    [Fact]
    public void Different_lines_from_many_threads_at_once_are_all_written_whole()
    {
        Parallel.For(0, 200, i => Log.Info("LogTests.Par", "message " + i));

        var lines = Lines();
        Assert.All(lines, l => Assert.Matches(@"^\S+ \S+Z INFO LogTests\.Par: message \d+$", l));
        Assert.Equal(Enumerable.Range(0, 200).Select(i => "message " + i).Order(),
            lines.Select(l => l[(l.IndexOf(": ", StringComparison.Ordinal) + 2)..]).Order());
    }

    [Fact]
    public void Deleting_the_folder_while_running_does_not_throw_and_it_is_recreated()
    {
        Log.Info("LogTests.App", "start");
        DeleteWithRetry(Log.Directory);
        Log.Info("LogTests.App", "again");
        Assert.True(Directory.Exists(Log.Directory));
        Assert.Contains(Lines(), l => l.Contains("INFO LogTests.App: again"));
    }
}

public class UsageParseTests
{
    [Fact]
    public void Parse_keeps_the_response_body_verbatim_for_the_viewer()
    {
        // Everything the title bar leaves out - the per-model caps, the credit
        // pool, the codenames that come and go - is read off Raw by the UI's JSON
        // viewer, so Parse hands the body back untouched rather than a
        // reserialised copy of the keys it happened to understand.
        var json = "{\"five_hour\":{\"utilization\":10},\"seven_day\":{\"utilization\":84},"
                 + "\"nimbus_quill\":{\"utilization\":0},\"extra_usage\":{\"utilization\":32.4},"
                 + "\"limits\":[{\"kind\":\"weekly_scoped\",\"group\":\"weekly\",\"percent\":15,"
                 + "\"scope\":{\"model\":{\"display_name\":\"Fable\"}}}]}";
        var snap = ClaudeUsage.Parse(json);
        Assert.Equal(json, snap.Raw);
        Assert.Equal(10, snap.FiveHour!.Percent);
        Assert.Equal(84, snap.SevenDay!.Percent);
        Assert.Null(snap.Unavailable);
    }

    [Fact]
    public void Parse_reads_the_two_headline_windows_and_nothing_else()
    {
        // Per-model windows used to be picked out by key and shown in the title.
        // They are not any more, so a response carrying them still yields exactly
        // the two figures - and they stay readable through Raw.
        var json = "{\"five_hour\":{\"utilization\":10,\"resets_at\":\"2026-08-25T09:29:59+00:00\"},"
                 + "\"seven_day\":{\"utilization\":84},\"seven_day_opus\":{\"utilization\":null},"
                 + "\"seven_day_fable\":{\"utilization\":52.5,\"resets_at\":1756000000},\"other\":\"x\"}";
        var snap = ClaudeUsage.Parse(json);
        Assert.Equal(10, snap.FiveHour!.Percent);
        Assert.Equal(new DateTimeOffset(2026, 8, 25, 9, 29, 59, TimeSpan.Zero).ToUnixTimeSeconds(), snap.FiveHour.ResetsAt);
        Assert.Equal(84, snap.SevenDay!.Percent);
        Assert.Equal(json, snap.Raw);
    }

    [Fact]
    public void Parse_falls_back_to_the_limits_array_when_the_legacy_windows_are_null()
    {
        var json = "{\"five_hour\":null,\"seven_day\":null,\"limits\":["
                 + "{\"kind\":\"session\",\"group\":\"session\",\"percent\":24,\"resets_at\":\"2026-09-21T12:00:00+00:00\",\"scope\":null},"
                 + "{\"kind\":\"weekly\",\"group\":\"weekly\",\"percent\":7,\"resets_at\":\"2026-09-26T21:00:00+00:00\",\"scope\":null}]}";
        var snap = ClaudeUsage.Parse(json);
        Assert.Equal(24, snap.FiveHour!.Percent);
        Assert.Equal(7, snap.SevenDay!.Percent);
        Assert.Equal(new DateTimeOffset(2026, 9, 26, 21, 0, 0, TimeSpan.Zero).ToUnixTimeSeconds(), snap.SevenDay.ResetsAt);
    }

    [Fact]
    public void Parse_does_not_let_a_scoped_limit_stand_in_for_the_headline_weekly()
    {
        // A surface-scoped row is a narrower cap; reporting its 0% as the weekly
        // figure would understate the real one.
        var json = "{\"seven_day\":null,\"limits\":[{\"kind\":\"weekly_scoped\",\"group\":\"weekly\",\"percent\":0,"
                 + "\"scope\":{\"model\":null,\"surface\":{\"display_name\":\"Cowork\"}}}]}";
        Assert.Null(ClaudeUsage.Parse(json).SevenDay);
    }

    [Fact]
    public void Parse_prefers_the_legacy_window_over_the_limits_array()
    {
        var json = "{\"seven_day\":{\"utilization\":84},\"limits\":[{\"kind\":\"weekly\",\"group\":\"weekly\",\"percent\":7,\"scope\":null}]}";
        Assert.Equal(84, ClaudeUsage.Parse(json).SevenDay!.Percent);
    }
}
