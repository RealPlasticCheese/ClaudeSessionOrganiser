using System.Diagnostics;
using System.Text.Json;

namespace SessionOrganiser.Tests;

/// <summary>
/// L01: which sessions are running, read from the file Claude Code keeps per
/// running process — and the host telling the board. The reader is driven with a
/// stand-in process table, except where the point is the real one.
/// </summary>
public class LiveSessionsTests : IDisposable
{
    private readonly TempDir _dir = new();
    private string Folder => _dir.Path;

    public void Dispose() => _dir.Dispose();

    /// <summary>A process file the way Claude Code writes one (procStart as a string).</summary>
    private void Write(int pid, string session, string status, long? statusMs = null, string? procStart = null, string? domain = "win32:host", string? file = null, string? waitingFor = null)
    {
        var o = new Dictionary<string, object?>
        {
            ["pid"] = pid,
            ["sessionId"] = session,
            ["status"] = status,
            ["kind"] = "interactive",
            ["entrypoint"] = "claude-vscode",
        };
        if (statusMs is not null) o["statusUpdatedAt"] = statusMs;
        if (waitingFor is not null) o["waitingFor"] = waitingFor;
        if (procStart is not null) o["procStart"] = procStart;
        if (domain is not null) o["pidDomain"] = domain;
        File.WriteAllText(Path.Combine(Folder, (file ?? pid.ToString()) + ".json"), JsonSerializer.Serialize(o));
    }

    /// <summary>A reader whose process table holds exactly <paramref name="running"/>.</summary>
    private static LiveSessions Reader(params int[] running) => new((pid, _) => running.Contains(pid));

    [Fact]
    public void Busy_and_idle_come_through_for_running_processes_and_a_dead_process_drops_out()
    {
        Write(100, "s-busy", "busy");
        Write(200, "s-idle", "idle");
        Write(300, "s-crashed", "busy");   // its process is gone, its file left behind

        var live = Reader(100, 200).Read(Folder);

        Assert.Equal([("s-busy", "busy"), ("s-idle", "idle")], live.Select(l => (l.Id, l.Status)));
    }

    [Fact]
    public void Since_is_the_status_stamp_as_utc_iso()
    {
        var at = new DateTimeOffset(2026, 12, 11, 3, 20, 48, TimeSpan.Zero);
        Write(100, "s", "busy", statusMs: at.ToUnixTimeMilliseconds());
        Write(200, "t", "idle");

        var live = Reader(100, 200).Read(Folder);

        Assert.Equal(at.UtcDateTime, DateTime.Parse(live.Single(l => l.Id == "s").SinceUtc!, null, System.Globalization.DateTimeStyles.RoundtripKind));
        Assert.Null(live.Single(l => l.Id == "t").SinceUtc);
    }

    [Fact]
    public void Two_processes_on_one_session_read_as_busy_if_either_is_else_the_newer()
    {
        Write(100, "both", "idle", statusMs: 5_000);
        Write(200, "both", "busy", statusMs: 1_000);
        Write(300, "older", "idle", statusMs: 1_000);
        Write(400, "older", "busy", statusMs: 9_000);
        Write(500, "two-idle", "idle", statusMs: 2_000);
        Write(600, "two-idle", "idle", statusMs: 8_000);

        var live = Reader(100, 200, 300, 400, 500, 600).Read(Folder).ToDictionary(l => l.Id);

        Assert.Equal("busy", live["both"].Status);
        Assert.Equal("busy", live["older"].Status);
        Assert.Equal(DateTimeOffset.FromUnixTimeMilliseconds(8_000).UtcDateTime.ToString("o"), live["two-idle"].SinceUtc);
    }

    [Fact]
    public void Two_processes_on_one_session_read_as_needing_you_if_either_does()
    {
        // Resumed in two windows, one stopped at a prompt: that one is what the card must say.
        Write(100, "prompt-and-busy", "busy", statusMs: 9_000);
        Write(200, "prompt-and-busy", "waiting", statusMs: 1_000, waitingFor: "permission prompt");
        Write(300, "prompt-and-idle", "waiting", statusMs: 1_000);
        Write(400, "prompt-and-idle", "idle", statusMs: 9_000);
        // A status nobody here knows ranks with waiting: better a card that says
        // "needs you?" than a spinner over a session that is stuck.
        Write(500, "unknown-and-busy", "busy", statusMs: 9_000);
        Write(600, "unknown-and-busy", "compacting", statusMs: 1_000);

        var live = Reader(100, 200, 300, 400, 500, 600).Read(Folder).ToDictionary(l => l.Id);

        Assert.Equal(("waiting", "permission prompt"), (live["prompt-and-busy"].Status, live["prompt-and-busy"].WaitingFor));
        Assert.Equal("waiting", live["prompt-and-idle"].Status);
        Assert.Equal("compacting", live["unknown-and-busy"].Status);
    }

    [Fact]
    public void What_a_waiting_session_waits_on_comes_through_as_written()
    {
        Write(100, "prompt", "waiting", waitingFor: "permission prompt");
        Write(200, "blank", "waiting", waitingFor: "  ");
        Write(300, "none", "waiting");

        var live = Reader(100, 200, 300).Read(Folder).ToDictionary(l => l.Id);

        Assert.Equal("permission prompt", live["prompt"].WaitingFor);
        Assert.Null(live["blank"].WaitingFor);
        Assert.Null(live["none"].WaitingFor);
    }

    [Fact]
    public void An_unknown_status_passes_through_lower_cased_for_the_board_to_place()
    {
        Write(100, "s", "Compacting");
        Assert.Equal("compacting", Assert.Single(Reader(100).Read(Folder)).Status);
    }

    [Fact]
    public void A_file_short_of_pid_session_or_status_is_skipped()
    {
        File.WriteAllText(Path.Combine(Folder, "1.json"), """{"sessionId":"s","status":"busy"}""");
        File.WriteAllText(Path.Combine(Folder, "2.json"), """{"pid":2,"status":"busy"}""");
        File.WriteAllText(Path.Combine(Folder, "3.json"), """{"pid":3,"sessionId":"s"}""");
        File.WriteAllText(Path.Combine(Folder, "4.json"), """not json""");
        File.WriteAllText(Path.Combine(Folder, "5.json"), """[1,2]""");
        Write(6, "ok", "busy");

        Assert.Equal("ok", Assert.Single(Reader(1, 2, 3, 4, 5, 6).Read(Folder)).Id);
    }

    [Fact]
    public void A_file_caught_mid_write_keeps_its_last_good_reading_until_it_goes()
    {
        var reader = Reader(100);
        Write(100, "s", "busy");
        Assert.Single(reader.Read(Folder));

        File.WriteAllText(Path.Combine(Folder, "100.json"), """{"pid":100,"sessionId":"s","sta""");
        Assert.Equal("busy", Assert.Single(reader.Read(Folder)).Status);

        File.Delete(Path.Combine(Folder, "100.json"));
        Assert.Empty(reader.Read(Folder));
    }

    [Fact]
    public void A_process_id_from_another_kind_of_machine_is_not_looked_up_here()
    {
        Write(100, "wsl", "busy", domain: "linux:box");
        Write(200, "old-format", "busy", domain: null);
        Write(300, "here", "busy", domain: "win32:rac-pc");

        Assert.Equal(["here", "old-format"], Reader(100, 200, 300).Read(Folder).Select(l => l.Id));
    }

    [Fact]
    public void A_missing_folder_is_no_sessions()
    {
        Assert.Empty(Reader(1).Read(Path.Combine(Folder, "not-there")));
    }

    [Fact]
    public void The_process_check_takes_this_process_and_refuses_a_reused_id()
    {
        using var me = Process.GetCurrentProcess();
        var started = me.StartTime.ToUniversalTime().ToFileTimeUtc();

        Assert.True(LiveSessions.ProcessIsRunning(me.Id, null));
        Assert.True(LiveSessions.ProcessIsRunning(me.Id, started));
        // The same id on a process started an hour earlier: Windows reused it.
        Assert.False(LiveSessions.ProcessIsRunning(me.Id, started - TimeSpan.FromHours(1).Ticks));
        // Windows hands out ids in multiples of four, nowhere near this.
        Assert.False(LiveSessions.ProcessIsRunning(int.MaxValue - 2, null));
    }

    [Fact]
    public void ProcStart_written_as_a_string_is_read_and_checked()
    {
        using var me = Process.GetCurrentProcess();
        var started = me.StartTime.ToUniversalTime().ToFileTimeUtc();
        Write(me.Id, "mine", "busy", procStart: started.ToString());
        // A file left by an earlier process that had this id: its start time is an hour off.
        Write(me.Id, "reused", "busy", procStart: (started - TimeSpan.FromHours(1).Ticks).ToString(), file: "earlier");

        Assert.Equal("mine", Assert.Single(new LiveSessions().Read(Folder)).Id);
    }

    // ---- the host ----------------------------------------------------------

    /// <summary>A process file in the rig's folder for a process that is running:
    /// the test's own.</summary>
    private static void WriteLive(HostRig rig, string session, string status, string name = "me")
    {
        var o = new { pid = Environment.ProcessId, sessionId = session, status, statusUpdatedAt = 1_796_959_248_484L };
        File.WriteAllText(Path.Combine(rig.Live, name + ".json"), JsonSerializer.Serialize(o));
    }

    private static List<(string Id, string Status)> Sessions(JsonElement live) =>
        live.GetProperty("sessions").EnumerateArray()
            .Select(s => (s.GetProperty("id").GetString()!, s.GetProperty("status").GetString()!)).ToList();

    [Fact]
    public async Task The_board_hears_what_is_running_after_the_state_and_again_when_it_changes()
    {
        await using var rig = await HostRig.StartAsync();
        WriteLive(rig, "s-1", "busy");

        var mark = rig.Shell.Mark();
        await rig.ReadyAsync();
        // Straight after the state, whatever the folder held when it was last read —
        // and then the read that sees s-1, if the first came before it.
        var first = await rig.Shell.WaitFor(Push.Live, l => Sessions(l).Count == 1, since: mark);
        Assert.Equal([("s-1", "busy")], Sessions(first));
        var types = rig.Shell.Posts.Skip(mark).Select(p => p.Type).ToList();
        Assert.True(types.IndexOf(Push.State) < types.IndexOf(Push.Live), "live came before the state it belongs with");

        mark = rig.Shell.Mark();
        WriteLive(rig, "s-1", "idle");
        var turned = await rig.Shell.WaitFor(Push.Live, since: mark);
        Assert.Equal([("s-1", "idle")], Sessions(turned));

        mark = rig.Shell.Mark();
        File.Delete(Path.Combine(rig.Live, "me.json"));
        var closed = await rig.Shell.WaitFor(Push.Live, since: mark);
        Assert.Empty(Sessions(closed));
    }

    [Fact]
    public async Task Nothing_is_sent_before_the_board_has_its_state_nor_when_nothing_changed()
    {
        await using var rig = await HostRig.StartAsync();
        WriteLive(rig, "s-1", "busy");
        await Task.Delay(400, TestContext.Current.CancellationToken);
        Assert.Empty(rig.Shell.All(Push.Live));          // no page yet to send it to

        await rig.ReadyAsync();
        await rig.Shell.WaitFor(Push.Live, l => Sessions(l).Count == 1);
        var mark = rig.Shell.Mark();
        // Rewritten the same: an event, a read, and the same answer.
        WriteLive(rig, "s-1", "busy");
        await Task.Delay(400, TestContext.Current.CancellationToken);
        Assert.Empty(rig.Shell.All(Push.Live, mark));
    }

    [Fact]
    public async Task A_folder_made_after_the_start_is_found_by_the_poll_and_watched_from_then_on()
    {
        // Claude Code makes the folder the first time it runs, which can be after us.
        string later = "";
        await using var rig = await HostRig.StartAsync(options: (r, o) =>
        {
            later = Path.Combine(r.Dir.Path, "made-later");
            return o with { LiveSessionsDirectory = later, LivePoll = TimeSpan.FromMilliseconds(150) };
        });
        await rig.ReadyAsync();
        Directory.CreateDirectory(later);
        File.WriteAllText(Path.Combine(later, "me.json"),
            JsonSerializer.Serialize(new { pid = Environment.ProcessId, sessionId = "late", status = "idle" }));
        Assert.Equal([("late", "idle")], Sessions(await rig.Shell.WaitFor(Push.Live, l => Sessions(l).Count == 1)));

        var mark = rig.Shell.Mark();
        File.WriteAllText(Path.Combine(later, "me.json"),
            JsonSerializer.Serialize(new { pid = Environment.ProcessId, sessionId = "late", status = "busy" }));
        Assert.Equal([("late", "busy")], Sessions(await rig.Shell.WaitFor(Push.Live, since: mark)));
    }
}
