using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace SessionOrganiser.Tests;

/// <summary>
/// H02: the board's host, as both shells run it — the handlers, the scan and its
/// watchers, the store and its saves, the usage poll — moved out of the WPF window
/// so the web host can share it. These pin what the window did before the move;
/// each drives a real <see cref="BoardHost"/> on a real loop through the same
/// JSON the board sends (see <see cref="HostRig"/>).
/// </summary>
public class BoardHostTests
{
    private const string TinyPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    /// <summary>Cancelled when the run is, so a waiting test stops promptly.</summary>
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static string? Text(JsonElement e, string name) => e.GetProperty(name).GetString();

    private static IEnumerable<string?> Ids(JsonElement payload) =>
        payload.GetProperty("sessions").EnumerateArray().Select(s => s.GetProperty("id").GetString());

    /// <summary>A save message as the board sends it: the store less the three
    /// fields the host owns, which <c>storeForSave</c> leaves out.</summary>
    private static string SaveMessage(OrganiserStore store)
    {
        var node = JsonSerializer.SerializeToNode(store, Bridge.JsonOpts)!.AsObject();
        node.Remove("root");
        node.Remove("roots");
        node.Remove("window");
        node.Remove("worktrees");
        return new JsonObject { ["type"] = Msg.Save, ["store"] = node }.ToJsonString();
    }

    // ---- The opening state and the folders ----------------------------------

    [Fact]
    public async Task Ready_pushes_the_state_with_the_folder_s_sessions_and_where_images_are_served()
    {
        await using var rig = await HostRig.StartAsync();
        var id = rig.AddSession("First session");

        var state = await rig.ReadyAsync();

        Assert.Equal(rig.Sessions, state.GetProperty("roots")[0].GetString());
        Assert.Equal(new[] { id }, Ids(state));
        Assert.Equal("First session", state.GetProperty("sessions")[0].GetProperty("title").GetString());
        Assert.Equal("/img/", Text(state, "imagesBase"));
        Assert.StartsWith("file:///", Text(state, "imagesRoot"));
        Assert.Equal(JsonValueKind.Object, state.GetProperty("store").GetProperty("cards").ValueKind);
    }

    [Fact]
    public async Task Ready_on_a_store_from_a_newer_build_warns_that_nothing_will_be_saved()
    {
        await using var rig = await HostRig.StartAsync(rawStore: """{"schemaVersion":999,"roots":["$SESSIONS"],"cards":{}}""");
        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.Ready });

        var notice = await rig.Shell.WaitFor(Push.Notice, since: mark);
        Assert.Equal("warn", Text(notice, "level"));
        Assert.Contains("v999", Text(notice, "text"));
    }

    [Fact]
    public async Task SetRoot_replaces_the_folders_persists_them_pushes_a_fresh_state_and_moves_the_watcher()
    {
        await using var rig = await HostRig.StartAsync();
        rig.AddSession("Old folder");
        await rig.ReadyAsync();
        var other = rig.Dir.Sub("other");
        var there = rig.AddSession("New folder", other);

        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.SetRoot, path = other });

        var state = await rig.Shell.WaitFor(Push.State, since: mark);
        Assert.Equal(new[] { other }, state.GetProperty("roots").EnumerateArray().Select(r => r.GetString()));
        Assert.Equal(new[] { there }, Ids(state));
        Assert.Equal(new[] { other }, (await rig.OnDisk()).Roots);

        // The watcher went with the folder: a session arriving in it is pushed.
        mark = rig.Shell.Mark();
        var arrived = rig.AddSession("Arrived", other);
        await rig.Shell.WaitFor(Push.Sessions, p => Ids(p).Contains(arrived), mark);
    }

    [Fact]
    public async Task RemoveRoot_drops_one_folder_whatever_its_case()
    {
        await using var rig = await HostRig.StartAsync();
        var other = rig.Dir.Sub("other");
        await rig.Send(new { type = Msg.Browse, path = other });
        Assert.Equal(new[] { rig.Sessions, other }, await rig.On(h => h.Store.Roots.ToArray()));

        await rig.Send(new { type = Msg.RemoveRoot, path = rig.Sessions.ToUpperInvariant() });

        Assert.Equal(new[] { other }, await rig.On(h => h.Store.Roots.ToArray()));
        Assert.Equal(new[] { other }, (await rig.OnDisk()).Roots);
    }

    [Fact]
    public async Task Browse_adds_the_folder_the_shell_picks_asking_from_beside_the_last_one()
    {
        await using var rig = await HostRig.StartAsync();
        var other = rig.Dir.Sub("other");
        rig.Shell.PickFolderAnswer = _ => other;

        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.Browse });

        Assert.Equal(new[] { rig.Dir.Path }, rig.Shell.FolderAsks);
        Assert.Equal(new[] { rig.Sessions, other }, await rig.On(h => h.Store.Roots.ToArray()));
        await rig.Shell.WaitFor(Push.State, since: mark);
    }

    [Fact]
    public async Task Browse_that_is_cancelled_changes_nothing()
    {
        await using var rig = await HostRig.StartAsync();
        rig.Shell.PickFolderAnswer = _ => null;

        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.Browse });
        await Task.Delay(300, Ct);

        Assert.Single(rig.Shell.FolderAsks);
        Assert.Equal(new[] { rig.Sessions }, await rig.On(h => h.Store.Roots.ToArray()));
        Assert.Empty(rig.Shell.All(Push.State, mark));
    }

    [Fact]
    public async Task Browse_with_a_path_adds_that_folder_without_asking_the_shell()
    {
        await using var rig = await HostRig.StartAsync();
        var other = rig.Dir.Sub("other");

        await rig.Send(new { type = Msg.Browse, path = "  \"" + other + "\"  " });

        Assert.Empty(rig.Shell.FolderAsks);
        Assert.Equal(new[] { rig.Sessions, other }, await rig.On(h => h.Store.Roots.ToArray()));
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("relative")]
    public async Task Browse_with_a_path_that_is_not_a_folder_says_so_and_adds_nothing(string which)
    {
        await using var rig = await HostRig.StartAsync();
        var path = which == "missing" ? Path.Combine(rig.Dir.Path, "not-there") : "sessions";

        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.Browse, path });

        var notice = await rig.Shell.WaitFor(Push.Notice, since: mark);
        Assert.Equal("warn", Text(notice, "level"));
        Assert.Contains(path, Text(notice, "text"));
        Assert.Equal(new[] { rig.Sessions }, await rig.On(h => h.Store.Roots.ToArray()));
    }

    [Fact]
    public async Task AddAllProjects_adds_every_project_folder_holding_a_session()
    {
        await using var rig = await HostRig.StartAsync();
        var a = Directory.CreateDirectory(Path.Combine(rig.Projects, "C--a")).FullName;
        Directory.CreateDirectory(Path.Combine(rig.Projects, "C--empty"));
        var c = Directory.CreateDirectory(Path.Combine(rig.Projects, "C--c")).FullName;
        rig.AddSession("in a", a);
        rig.AddSession("in c", c);

        await rig.Send(new { type = Msg.AddAllProjects });

        Assert.Equal(new[] { rig.Sessions, a, c }, await rig.On(h => h.Store.Roots.ToArray()));
    }

    // ---- What reaches the board, and when ------------------------------------

    [Fact]
    public async Task A_rescan_before_the_opening_state_is_not_pushed_and_one_after_it_is()
    {
        await using var rig = await HostRig.StartAsync();
        rig.AddSession("Waiting");

        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.Refresh });
        await Task.Delay(400, Ct);
        Assert.Empty(rig.Shell.All(Push.Sessions, mark));

        await rig.ReadyAsync();
        mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.Refresh });
        var sessions = await rig.Shell.WaitFor(Push.Sessions, since: mark);
        Assert.Single(Ids(sessions));
        Assert.True(sessions.TryGetProperty("diagnostic", out _));
    }

    [Fact]
    public async Task A_new_client_gets_the_title_at_once_and_no_bare_sessions_push_before_it_is_ready()
    {
        await using var rig = await HostRig.StartAsync();
        await rig.ReadyAsync();
        await rig.Send(new { type = Msg.Counts, text = "1 session" });
        var titles = rig.Shell.Titles.Count;

        await rig.On(h => h.ClientConnected());

        Assert.Equal(titles + 1, rig.Shell.Titles.Count);
        Assert.Contains("1 session", rig.Shell.Titles[^1]);
        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.Refresh });
        await Task.Delay(400, Ct);
        Assert.Empty(rig.Shell.All(Push.Sessions, mark));
        await rig.ReadyAsync();
    }

    [Fact]
    public async Task A_new_transcript_in_a_watched_folder_reaches_the_board()
    {
        await using var rig = await HostRig.StartAsync();
        await rig.ReadyAsync();

        var mark = rig.Shell.Mark();
        var id = rig.AddSession("Just arrived");

        await rig.Shell.WaitFor(Push.Sessions, p => Ids(p).Contains(id), mark);
    }

    // ---- The store ----------------------------------------------------------

    [Fact]
    public async Task A_save_keeps_the_host_owned_folders_window_and_worktrees_and_reaches_the_disk()
    {
        await using var rig = await HostRig.StartAsync(seed: s =>
        {
            s.Window = new WindowPlacement { Left = 10, Top = 20, Width = 800, Height = 600 };
            s.Worktrees[@"C:\gone\wt"] = new WorktreeInfo { RepoRoot = @"C:\gone", Branch = "feature/x", IsWorktree = true };
        });
        await rig.ReadyAsync();

        var board = await rig.StoreCopy();
        board.Cards["item-1-1"] = new CardState { Notes = "from the board", NonClaude = true, Title = "An item" };
        await rig.Send(SaveMessage(board));

        var disk = await rig.OnDisk();
        Assert.Equal("from the board", disk.Cards["item-1-1"].Notes);
        Assert.Equal(new[] { rig.Sessions }, disk.Roots);
        Assert.Equal(800, disk.Window!.Width);
        Assert.Equal("feature/x", disk.Worktrees[@"C:\gone\wt"].Branch);
    }

    [Fact]
    public async Task The_close_handshake_sees_the_next_save()
    {
        await using var rig = await HostRig.StartAsync();
        await rig.ReadyAsync();

        var seen = await rig.On(h => h.NextSave());
        await Task.Delay(100, Ct);
        Assert.False(seen.IsCompleted);

        await rig.Send(SaveMessage(await rig.StoreCopy()));
        await seen.WaitAsync(TimeSpan.FromSeconds(5), Ct);
    }

    [Fact]
    public async Task SetWindowPlacement_is_saved()
    {
        await using var rig = await HostRig.StartAsync();
        await rig.On(h => h.SetWindowPlacement(new WindowPlacement { Left = 1, Top = 2, Width = 300, Height = 200, Maximized = true }));

        var w = (await rig.OnDisk()).Window!;
        Assert.Equal((1, 2, 300, 200, true), (w.Left, w.Top, w.Width, w.Height, w.Maximized));
    }

    [Fact]
    public async Task A_hand_edit_to_organiser_json_is_adopted_and_pushed()
    {
        await using var rig = await HostRig.StartAsync();
        await rig.ReadyAsync();
        var disk = await rig.OnDisk();
        await Task.Delay(200, Ct);   // let the watcher see the host's own writes go by

        var mark = rig.Shell.Mark();
        disk.Cards["by-hand"] = new CardState { NonClaude = true, Title = "Edited by hand" };
        File.WriteAllText(rig.StoreFile.StorePath, JsonSerializer.Serialize(disk, Bridge.JsonOpts));

        await rig.Shell.WaitFor(Push.Notice, n => Text(n, "text")!.Contains("reloaded"), mark);
        var state = await rig.Shell.WaitFor(Push.State, since: mark);
        Assert.True(state.GetProperty("store").GetProperty("cards").TryGetProperty("by-hand", out _));
        Assert.True(await rig.On(h => h.Store.Cards.ContainsKey("by-hand")));
    }

    [Fact]
    public async Task A_hand_edit_that_is_not_json_is_reported_and_not_adopted()
    {
        await using var rig = await HostRig.StartAsync(seed: s => s.Cards["kept"] = new CardState { NonClaude = true, Title = "Kept" });
        await rig.ReadyAsync();
        await rig.OnDisk();
        await Task.Delay(200, Ct);

        var mark = rig.Shell.Mark();
        File.WriteAllText(rig.StoreFile.StorePath, "{ this is not json");

        var notice = await rig.Shell.WaitFor(Push.Notice, since: mark);
        Assert.Equal("warn", Text(notice, "level"));
        Assert.Contains("not valid JSON", Text(notice, "text"));
        Assert.True(await rig.On(h => h.Store.Cards.ContainsKey("kept")));
    }

    [Fact]
    public async Task The_host_s_own_saves_are_not_taken_for_hand_edits()
    {
        await using var rig = await HostRig.StartAsync();
        await rig.ReadyAsync();
        var mark = rig.Shell.Mark();

        for (var i = 0; i < 3; i++)
        {
            var board = await rig.StoreCopy();
            board.Cards["item-1-1"] = new CardState { NonClaude = true, Title = "Edit " + i };
            await rig.Send(SaveMessage(board));
            await rig.OnDisk();
        }
        await Task.Delay(500, Ct);

        Assert.DoesNotContain(rig.Shell.All(Push.Notice, mark), n => Text(n, "text")!.Contains("reloaded"));
        Assert.Empty(rig.Shell.All(Push.State, mark));
    }

    [Fact]
    public async Task A_failed_save_is_reported_and_so_is_the_recovery()
    {
        await using var rig = await HostRig.StartAsync();
        await rig.ReadyAsync();
        await rig.OnDisk();
        var mark = rig.Shell.Mark();

        using (new FileStream(rig.StoreFile.StorePath, FileMode.Open, FileAccess.Read, FileShare.None))
        {
            await rig.Send(SaveMessage(await rig.StoreCopy()));
            var warn = await rig.Shell.WaitFor(Push.Notice, n => Text(n, "level") == "warn", mark);
            Assert.Contains("Could not save organiser.json", Text(warn, "text"));
            await rig.Host.FlushSavesAsync();
        }

        await rig.Send(SaveMessage(await rig.StoreCopy()));
        await rig.Shell.WaitFor(Push.Notice, n => Text(n, "text") == "Saved.", mark);
    }

    [Fact]
    public async Task Shutdown_parks_the_store_when_the_last_write_failed()
    {
        await using var rig = await HostRig.StartAsync();
        await rig.ReadyAsync();
        await rig.OnDisk();
        var mark = rig.Shell.Mark();

        using (new FileStream(rig.StoreFile.StorePath, FileMode.Open, FileAccess.Read, FileShare.None))
        {
            var board = await rig.StoreCopy();
            board.Cards["item-9"] = new CardState { NonClaude = true, Title = "Only in memory" };
            await rig.Send(SaveMessage(board));
            await rig.Shell.WaitFor(Push.Notice, n => Text(n, "level") == "warn", mark);
            await rig.On(h => h.Shutdown());
        }

        var parked = Directory.GetFiles(rig.StoreDir, "organiser.unsaved-*.json");
        Assert.Single(parked);
        Assert.Contains("Only in memory", File.ReadAllText(parked[0]));
    }

    [Fact]
    public async Task Shutdown_leaves_the_parse_cache_on_disk()
    {
        await using var rig = await HostRig.StartAsync();
        rig.AddSession("Parsed");
        await rig.ReadyAsync();

        await rig.On(h => h.Shutdown());

        Assert.True(File.Exists(rig.StoreFile.ParseCachePath));
    }

    [Fact]
    public async Task Snapshot_reports_what_it_wrote()
    {
        await using var rig = await HostRig.StartAsync();
        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.Snapshot });

        var notice = await rig.Shell.WaitFor(Push.Notice, since: mark);
        Assert.Equal("ok", Text(notice, "level"));
        Assert.StartsWith("Snapshot written: ", Text(notice, "text"));
    }

    [Fact]
    public async Task PurgeSessions_removes_old_hidden_sessions_and_answers_before_the_rescan()
    {
        var (old, young, shown) = (Guid.NewGuid().ToString(), Guid.NewGuid().ToString(), Guid.NewGuid().ToString());
        await using var rig = await HostRig.StartAsync(seed: s =>
        {
            s.Cards[old] = new CardState { Hidden = true };
            s.Cards[young] = new CardState { Hidden = true, Notes = "keep me" };
            s.Cards[shown] = new CardState();
        });
        foreach (var id in new[] { old, young, shown })
            new TranscriptBuilder().User("q", "2026-01-01T10:00:00.000Z").Assistant("a", "2026-01-01T10:00:05.000Z").WriteTo(rig.Sessions, id);
        var now = rig.Clock.GetUtcNow().UtcDateTime;
        File.SetLastWriteTimeUtc(Path.Combine(rig.Sessions, old + ".jsonl"), now.AddDays(-91));
        File.SetLastWriteTimeUtc(Path.Combine(rig.Sessions, shown + ".jsonl"), now.AddDays(-91));
        File.SetLastWriteTimeUtc(Path.Combine(rig.Sessions, young + ".jsonl"), now.AddDays(-89));
        var sidecar = Directory.CreateDirectory(Path.Combine(rig.Sessions, old, "subagents")).Parent!.FullName;
        await rig.ReadyAsync();
        var mark = rig.Shell.Mark();

        await rig.Send(new { type = Msg.PurgeSessions, ids = new[] { old, young, shown }, olderThanDays = 90 });

        var answer = await rig.Shell.WaitFor(Push.PurgeSessions, since: mark);
        Assert.Equal(new[] { old }, answer.GetProperty("purged").EnumerateArray().Select(e => e.GetString()));
        Assert.Equal(new[] { young, shown }, answer.GetProperty("skipped").EnumerateArray().Select(e => Text(e, "id")));
        Assert.False(File.Exists(Path.Combine(rig.Sessions, old + ".jsonl")));
        Assert.False(Directory.Exists(sidecar));
        Assert.True(File.Exists(Path.Combine(rig.Sessions, young + ".jsonl")));
        Assert.True(File.Exists(Path.Combine(rig.Sessions, shown + ".jsonl")));

        // The rescan follows the answer, without the purged session — never ahead of
        // it (a scan the earlier writes set off may land either side, still holding
        // it). The cards are the board's to change, so the host's store keeps all three.
        static List<string?> Ids(JsonElement scan) => scan.GetProperty("sessions").EnumerateArray().Select(e => Text(e, "id")).ToList();
        var answeredAt = rig.Shell.Posts.Select((p, i) => (p.Type, i)).First(x => x.i >= mark && x.Type == Push.PurgeSessions).i;
        var scan = await rig.Shell.WaitFor(Push.Sessions, s => !Ids(s).Contains(old), since: answeredAt);
        Assert.Contains(young, Ids(scan));
        Assert.All(rig.Shell.Posts.Take(answeredAt).Skip(mark).Where(p => p.Type == Push.Sessions), p => Assert.Contains(old, Ids(p.Payload)));
        Assert.True((await rig.StoreCopy()).Cards.ContainsKey(old));
    }

    // ---- The title and the usage poll -------------------------------------------

    [Fact]
    public async Task The_board_s_counts_go_in_the_title_ahead_of_the_usage()
    {
        await using var rig = await HostRig.StartAsync();
        await rig.Send(new { type = Msg.Counts, text = "  3 sessions / 1 item " });
        Assert.Equal("Claude Session Organiser  —  3 sessions / 1 item  |  usage n/a", rig.Shell.Titles[^1]);

        await rig.Send(new { type = Msg.Counts, text = "" });
        Assert.Equal("Claude Session Organiser  —  usage n/a", rig.Shell.Titles[^1]);
    }

    [Fact]
    public async Task Usage_is_fetched_on_ready_and_a_click_inside_the_floor_does_not_fetch_again()
    {
        await using var rig = await HostRig.StartAsync();
        rig.NextUsage = () => new ClaudeUsage.UsageSnapshot(new(42, null), new(7, null), """{"five_hour":{"utilization":42}}""", null);

        var mark = rig.Shell.Mark();
        await rig.ReadyAsync();
        var usage = await rig.Shell.WaitFor(Push.Usage, since: mark);
        Assert.Equal(1, rig.UsageFetches);
        Assert.Equal("5h 42%\n7d 7%", Text(usage, "text"));
        Assert.Equal("""{"five_hour":{"utilization":42}}""", Text(usage, "json"));
        Assert.EndsWith("5h 42%  |  7d 7%", rig.Shell.Titles[^1]);

        await rig.Send(new { type = Msg.RefreshUsage });
        Assert.Equal(1, rig.UsageFetches);

        rig.Clock.Advance(BoardHost.UsageForcedFloor + TimeSpan.FromSeconds(1));
        await rig.Send(new { type = Msg.RefreshUsage });
        Assert.Equal(2, rig.UsageFetches);
    }

    [Fact]
    public async Task A_failed_poll_keeps_the_last_good_figures_and_says_they_are_old()
    {
        await using var rig = await HostRig.StartAsync();
        rig.NextUsage = () => new ClaudeUsage.UsageSnapshot(new(42, null), new(7, null), "{}", null);
        await rig.ReadyAsync();
        await rig.Shell.WaitFor(Push.Usage);

        rig.NextUsage = () => new ClaudeUsage.UsageSnapshot(null, null, null, "HTTP 429");
        rig.Clock.Advance(BoardHost.UsageForcedFloor + TimeSpan.FromSeconds(1));
        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.RefreshUsage });

        var usage = await rig.Shell.WaitFor(Push.Usage, since: mark);
        Assert.Contains("5h 42%", Text(usage, "text"));
        Assert.Contains("(last known: HTTP 429)", Text(usage, "text"));
        Assert.EndsWith("(last known)", rig.Shell.Titles[^1]);
    }

    // ---- Reading transcripts ------------------------------------------------------

    [Fact]
    public async Task Find_in_files_answers_an_empty_query_and_a_bad_regex_without_searching()
    {
        await using var rig = await HostRig.StartAsync();
        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.FindInFiles, query = "", ids = new[] { "x" } });
        var empty = await rig.Shell.WaitFor(Push.FindResults, since: mark);
        Assert.Equal(0, empty.GetProperty("groups").GetArrayLength());

        mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.FindInFiles, query = "([", ids = new[] { "x" }, regex = true });
        var bad = await rig.Shell.WaitFor(Push.FindResults, since: mark);
        Assert.False(string.IsNullOrEmpty(Text(bad, "error")));
    }

    [Fact]
    public async Task Find_in_files_naming_no_sessions_searches_nothing()
    {
        await using var rig = await HostRig.StartAsync();
        rig.AddSession("A", prompt: "find the needle here");

        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.FindInFiles, query = "needle" });          // no ids at all
        var found = await rig.Shell.WaitFor(Push.FindResults, since: mark);
        Assert.Equal(0, found.GetProperty("groups").GetArrayLength());
        Assert.Equal(0, found.GetProperty("filesSearched").GetInt32());
    }

    [Fact]
    public async Task Find_in_files_groups_matches_in_the_order_the_board_sent()
    {
        await using var rig = await HostRig.StartAsync();
        var a = rig.AddSession("A", prompt: "find the needle here");
        var b = rig.AddSession("B", reply: "another needle");
        var c = rig.AddSession("C");

        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.FindInFiles, query = "needle", ids = new[] { b, "not-a-session", a, c } });

        var found = await rig.Shell.WaitFor(Push.FindResults, since: mark);
        Assert.Equal(new[] { b, a }, found.GetProperty("groups").EnumerateArray().Select(g => g.GetProperty("id").GetString()));
        Assert.Equal(3, found.GetProperty("filesSearched").GetInt32());
        Assert.Equal(2, found.GetProperty("totalMatches").GetInt32());
    }

    [Fact]
    public async Task GetExchanges_reads_the_tail_and_echoes_the_tag()
    {
        await using var rig = await HostRig.StartAsync();
        var id = rig.AddSession("Talk", prompt: "hello there", reply: "general kenobi");

        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.GetExchanges, id, count = 1, tag = "pull" });
        var reply = await rig.Shell.WaitFor(Push.Exchanges, since: mark);
        Assert.Equal(id, Text(reply, "id"));
        Assert.Equal("pull", Text(reply, "tag"));
        Assert.True(reply.GetProperty("found").GetBoolean());
        Assert.Contains("hello there", Text(reply.GetProperty("exchanges")[0], "prompt"));
        Assert.Contains("general kenobi", Text(reply.GetProperty("exchanges")[0], "reply"));

        mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.GetExchanges, id = "no-such-session" });
        Assert.False((await rig.Shell.WaitFor(Push.Exchanges, since: mark)).GetProperty("found").GetBoolean());
    }

    // ---- Writing --------------------------------------------------------------------

    [Fact]
    public async Task SaveImage_writes_the_picture_into_the_store_and_answers_with_its_token()
    {
        await using var rig = await HostRig.StartAsync();
        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.SaveImage, token = "t1", id = "item-1-1", mediaType = "image/png", base64 = TinyPng });

        var saved = await rig.Shell.WaitFor(Push.ImageSaved, since: mark);
        Assert.Equal("t1", Text(saved, "token"));
        Assert.True(saved.GetProperty("ok").GetBoolean());
        var path = new Uri(Text(saved, "uri")!).LocalPath;
        Assert.True(File.Exists(path));
        Assert.StartsWith(Path.Combine(rig.StoreDir, "Images", "item-1-1"), path, StringComparison.OrdinalIgnoreCase);

        mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.SaveImage, token = "t2", id = "item-1-1", mediaType = "application/pdf", base64 = TinyPng });
        var refused = await rig.Shell.WaitFor(Push.ImageSaved, since: mark);
        Assert.Equal("t2", Text(refused, "token"));
        Assert.False(refused.GetProperty("ok").GetBoolean());
        Assert.False(string.IsNullOrEmpty(Text(refused, "error")));
    }

    [Fact]
    public async Task SaveFile_keeps_the_file_s_own_name_and_answers_with_its_token()
    {
        await using var rig = await HostRig.StartAsync();
        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.SaveFile, token = "f1", id = "item-1-1", name = "notes.txt", base64 = Convert.ToBase64String(Encoding.UTF8.GetBytes("hi")) });

        var saved = await rig.Shell.WaitFor(Push.ImageSaved, since: mark);
        Assert.True(saved.GetProperty("ok").GetBoolean());
        var path = new Uri(Text(saved, "uri")!).LocalPath;
        Assert.Equal("notes.txt", Path.GetFileName(path));
        Assert.Equal("hi", File.ReadAllText(path));
    }

    [Fact]
    public async Task SaveTextFile_writes_where_the_shell_says_without_a_bom_and_reports_it()
    {
        await using var rig = await HostRig.StartAsync();
        var target = Path.Combine(rig.Dir.Path, "report.md");
        string? suggested = null;
        rig.Shell.PickSaveFileAnswer = name => { suggested = name; return target; };

        var mark = rig.Shell.Mark();
        await rig.Send(new { type = Msg.SaveTextFile, suggestedName = @"..\CSO-report.md", text = "# Report\n" });

        Assert.Equal("CSO-report.md", suggested);
        Assert.Equal(Encoding.UTF8.GetBytes("# Report\n"), File.ReadAllBytes(target));
        Assert.Equal("Saved report.md.", Text(await rig.Shell.WaitFor(Push.Notice, since: mark), "text"));
    }

    [Fact]
    public async Task SaveTextFile_that_is_cancelled_writes_and_says_nothing()
    {
        await using var rig = await HostRig.StartAsync();
        rig.Shell.PickSaveFileAnswer = _ => null;
        var mark = rig.Shell.Mark();

        await rig.Send(new { type = Msg.SaveTextFile, suggestedName = "x.md", text = "x" });

        Assert.Empty(rig.Shell.All(Push.Notice, mark));
    }

    [Fact]
    public async Task RenameSession_appends_a_custom_title_to_the_transcript()
    {
        await using var rig = await HostRig.StartAsync();
        var id = rig.AddSession("Before");

        await rig.Send(new { type = Msg.RenameSession, id, title = "After\r\n" });

        var last = File.ReadAllLines(Path.Combine(rig.Sessions, id + ".jsonl"))[^1];
        using var doc = JsonDocument.Parse(last);
        Assert.Equal("custom-title", Text(doc.RootElement, "type"));
        Assert.Equal("After", Text(doc.RootElement, "customTitle"));
    }

    [Fact]
    public async Task ForkSessionCopy_copies_the_transcript_under_the_new_id()
    {
        await using var rig = await HostRig.StartAsync();
        var id = rig.AddSession("Original");
        var newId = Guid.NewGuid().ToString();

        await rig.Send(new { type = Msg.ForkSessionCopy, id, newId });

        var fork = Path.Combine(rig.Sessions, newId + ".jsonl");
        Assert.True(File.Exists(fork));
        Assert.Contains(newId, File.ReadAllText(fork));
        Assert.DoesNotContain(id, File.ReadAllText(fork));
    }

    // ---- What the shell is asked to do ------------------------------------------------

    [Fact]
    public async Task CopySessionPath_hands_the_transcript_path_to_the_shell_and_refuses_an_unsafe_id()
    {
        await using var rig = await HostRig.StartAsync();
        var id = rig.AddSession("Copied");

        await rig.Send(new { type = Msg.CopySessionPath, id });
        await rig.Send(new { type = Msg.CopySessionPath, id = @"..\..\secrets" });

        Assert.Equal(new[] { Path.Combine(rig.Sessions, id + ".jsonl") }, rig.Shell.Copied);
    }

    [Fact]
    public async Task CopySessionPath_with_a_prefix_puts_the_path_in_brackets_after_it()
    {
        await using var rig = await HostRig.StartAsync();
        var id = rig.AddSession("Copied");
        var path = Path.Combine(rig.Sessions, id + ".jsonl");

        await rig.Send(new { type = Msg.CopySessionPath, id, prefix = "4d9ffa08 - RV resident facility codes" });
        await rig.Send(new { type = Msg.CopySessionPath, id, prefix = "  " });   // blank: the bare path, as before

        Assert.Equal(new[] { $"4d9ffa08 - RV resident facility codes ({Shell.QuotePathIfNeeded(path)})", path }, rig.Shell.Copied);
    }

    [Fact]
    public async Task Zoom_and_the_manual_go_to_the_shell_with_the_store_s_theme()
    {
        await using var rig = await HostRig.StartAsync(seed: s => s.Theme = "dark");

        await rig.Send(new { type = Msg.SetZoom, factor = 1.25 });
        await rig.Send(new { type = Msg.OpenDocs });

        Assert.Equal(new[] { 1.25 }, rig.Shell.Zooms);
        Assert.Equal(new[] { "dark" }, rig.Shell.Docs);
    }
}
