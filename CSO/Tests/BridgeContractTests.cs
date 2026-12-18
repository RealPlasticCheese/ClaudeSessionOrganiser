using System.Text.Json;

namespace SessionOrganiser.Tests;

/// <summary>
/// T09: the JSON the host posts carries the property names the board reads. The
/// host serialises models with camelCase options and the board reads them by
/// name, so a renamed C# property would silently blank part of a card. These
/// tests make that a loud, named failure instead.
/// </summary>
public class BridgeContractTests
{
    private static string Root => Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));
    private static string SnapshotPath => Path.Combine(Root, "Tests", "Snapshots", "state.json");

    private static string Json(object o) => JsonSerializer.Serialize(o, Bridge.JsonOpts);

    /// <summary>Every key the board reads off the <c>state</c> / <c>sessions</c>
    /// payload, each with where index.html reads it (line numbers as of the commit
    /// that wrote this list; a grep for the name finds the consumer when they
    /// drift). A failure here names the reader, not just the missing key.</summary>
    private static readonly (string Path, string Consumer)[] UiKeys =
    [
        ("root", "index.html:1143 applyState"),
        ("roots", "index.html applyState/renderRoots"),
        ("sessions", "index.html:1137 applyState"),
        ("store", "index.html:1138 applyState"),
        ("diagnostic", "index.html:1139 applyState"),
        ("imagesRoot", "index.html:1140 applyState"),
        ("imagesBase", "js/02-bridge.js applyState"),

        ("sessions[0].id", "index.html:1208 cardOf"),
        ("sessions[0].title", "index.html:285 titleOf"),
        ("sessions[0].modifiedUtc", "index.html:2539 sort keys"),
        ("sessions[0].latestActivityUtc", "index.html:1502 activityMs"),
        ("sessions[0].firstActivityUtc", "index.html:3086 maximised card meta"),
        ("sessions[0].trees", "index.html:1580 shownBranches"),
        ("sessions[0].usage", "index.html:751 usage lines"),
        ("sessions[0].root", "index.html inProjectFilter/renderFolders"),
        ("sessions[0].project", "index.html project filter"),
        ("sessions[0].usage.inputTokens", "index.html:4029 report totals"),
        ("sessions[0].usage.outputTokens", "index.html:2591 tokens sort"),
        ("sessions[0].usage.cacheReadTokens", "index.html:4030 report totals"),
        ("sessions[0].usage.cacheWriteTokens", "index.html:4030 report totals"),
        ("sessions[0].usage.turns", "index.html:4031 report totals"),
        ("sessions[0].usage.outputByModel", "index.html:4032 report totals"),

        ("sessions[0].trees[0].path", "index.html:2034 renderWtList"),
        ("sessions[0].trees[0].name", "index.html:1591 treeSubline"),
        ("sessions[0].trees[0].committedBranches", "index.html:1557 shownBranches"),
        ("sessions[0].trees[0].createdBranches", "index.html:1558 shownBranches"),
        ("sessions[0].trees[0].commitShas", "index.html:2053 renderWtList sha"),
        ("sessions[0].trees[0].commitDates", "index.html:2011 branchWhen"),
        ("sessions[0].trees[0].branchCreated", "index.html:2009 branchWhen"),
        ("sessions[0].trees[0].repoRoot", "index.html:1980 repoNameOf"),
        ("sessions[0].trees[0].isWorktree", "index.html:1591 treeSubline"),
        ("sessions[0].trees[0].live", "index.html:2041 renderWtList"),
        ("sessions[0].trees[0].records", "index.html:2046 renderWtList title"),

        ("store.root", "index.html:1143 applyState"),
        ("store.autoRefresh", "index.html:1144 applyState"),
        ("store.zoom", "index.html:1165 zoom label"),
        ("store.sortMode", "index.html:1398 normaliseStore"),
        ("store.sortDir", "index.html:1399 normaliseStore"),
        ("store.theme", "index.html:10 theme bootstrap"),
        ("store.lastVsCodeId", "index.html:1406 normaliseStore"),
        ("store.vsCodeMru", "index.html:1405 normaliseStore"),
        ("store.recentOpenFilter", "index.html:1409 normaliseStore"),
        ("store.recentOpenSizes", "js/05-items-sort-filters.js recentSizes"),
        ("store.typeFilter", "index.html:1412 normaliseStore"),
        ("store.tagFilterMode", "js/03-store-cards.js normaliseStore"),
        ("store.zeroTagChips", "js/03-store-cards.js normaliseStore"),
        ("store.reportExchanges", "index.html:1415 normaliseStore"),
        ("store.statusNoteLines", "js/12-card-max.js statusNoteLines"),
        ("store.maxCardWordWrap", "js/12-card-max.js maxWordWrap"),
        ("store.branchReportHideGone", "index.html:6662 branches report"),
        ("store.branchReportHiddenOnly", "index.html:6669 branches report"),
        ("store.branchReportHideTrunk", "index.html:6960 branches report"),
        ("store.branchReportVerifyGit", "index.html:6694 branches report"),
        ("store.buckets", "index.html:1394 normaliseStore"),
        ("store.buckets[0].id", "index.html:1208 bucket lookup"),
        ("store.buckets[0].name", "index.html:1591 column header"),
        ("store.buckets[0].width", "index.html:2191 column width"),
        ("store.buckets[0].stack", "index.html:176 stackGroups"),
        ("store.buckets[0].collapsed", "index.html:187 collapsed columns"),
        ("store.tags", "index.html:1395 normaliseStore"),
        ("store.cards", "index.html:242 normaliseStore"),
        ("store.worktrees", "index.html:6950 branches report"),
        ("store.cards." + Sample.SessionId + ".bucket", "index.html:1376 cardOf"),
        ("store.cards." + Sample.SessionId + ".tags", "index.html:1395 tags"),
        ("store.cards." + Sample.SessionId + ".description", "index.html:1439 ensureCard"),
        ("store.cards." + Sample.SessionId + ".notes", "index.html:1440 ensureCard"),
        ("store.cards." + Sample.SessionId + ".hidden", "index.html:1441 ensureCard"),
        ("store.cards." + Sample.SessionId + ".deleted", "index.html:658 deleted filter"),
        ("store.cards." + Sample.SessionId + ".nonClaude", "index.html:1442 ensureCard"),
        ("store.cards." + Sample.SessionId + ".title", "index.html:285 titleOf"),
        ("store.cards." + Sample.SessionId + ".lastEditedUtc", "index.html:2558 editedMs"),
        ("store.cards." + Sample.SessionId + ".hiddenUtc", "index.html:2556 hidden panel order"),
        ("store.cards." + Sample.SessionId + ".order", "index.html:2557 user sort"),
        ("store.cards." + Sample.SessionId + ".pendingSessionSince", "index.html:2451 adoptPendingSessions"),
        ("store.cards." + Sample.SessionId + ".pendingSessionKnown", "index.html:2501 adoptPendingSessions"),
        ("store.cards." + Sample.SessionId + ".forkParentId", "index.html:1828 fork family"),
        ("store.cards." + Sample.SessionId + ".vsCodeOpened", "js/05-items-sort-filters.js inRecentOpen"),
        ("store.cards." + Sample.SessionId + ".parkedTags", "js/03-store-cards.js isParkedCard"),

        ("diagnostic.rootSet", "index.html:4182 renderEmptyState"),
        ("diagnostic.rootExists", "index.html:4184 renderEmptyState"),
        ("diagnostic.matchedFiles", "index.html:4176 renderEmptyState"),
        ("diagnostic.otherFiles", "index.html:4187 renderEmptyState"),
        ("diagnostic.otherFilesCapped", "index.html:4189 renderEmptyState"),
        ("diagnostic.patterns", "index.html:4190 renderEmptyState"),
        ("diagnostic.roots", "index.html renderFolders"),
        ("diagnostic.roots[0].path", "index.html renderFolders"),
        ("diagnostic.roots[0].exists", "index.html renderFolders"),
        ("diagnostic.roots[0].matchedFiles", "index.html renderFolders"),
    ];

    [Fact]
    public void State_payload_has_every_key_the_ui_reads()
    {
        using var doc = JsonDocument.Parse(Json(Sample.StatePayload()));
        foreach (var (path, consumer) in UiKeys)
            Assert.True(Has(doc.RootElement, path), $"the state payload has no '{path}', which the board reads at {consumer}");
    }

    [Fact]
    public void The_sessions_push_carries_the_same_session_and_diagnostic_shapes()
    {
        // MainWindow posts `new { sessions, diagnostic }` after a rescan; the board
        // reads those two exactly as it reads them off the opening state.
        var payload = new { sessions = new List<SessionInfo> { Sample.Session() }, diagnostic = Sample.Diagnostic() };
        using var doc = JsonDocument.Parse(Json(payload));
        foreach (var (path, consumer) in UiKeys.Where(k => k.Path.StartsWith("sessions", StringComparison.Ordinal) || k.Path.StartsWith("diagnostic", StringComparison.Ordinal)))
            Assert.True(Has(doc.RootElement, path), $"the sessions push has no '{path}', which the board reads at {consumer}");
    }

    /// <summary>The reply payloads, each with every key the board reads off it.</summary>
    [Fact]
    public void Reply_payloads_carry_the_keys_the_board_reads()
    {
        Check(new ExchangesPayload("id", "pull", true,
                new[] { new ExchangePayload("p", "2026-01-01T00:00:00Z", false, "r", "2026-01-01T00:00:01Z", true, 2) }, 1, 250_000),
            ("id", "index.html:5964 exchanges handler"), ("tag", "index.html:6441 pull routing"),
            ("found", "index.html:5965"), ("exchanges", "index.html:5965"), ("omitted", "index.html:6447 report"),
            ("maxChars", "js/13-reports.js omittedNote"),
            ("exchanges[0].prompt", "index.html report section"), ("exchanges[0].promptTimestampUtc", "index.html:5881"),
            ("exchanges[0].promptTruncated", "index.html:5955"), ("exchanges[0].reply", "index.html report section"),
            ("exchanges[0].replyTimestampUtc", "index.html:5881"), ("exchanges[0].replyTruncated", "index.html:5956"),
            ("exchanges[0].replyTurns", "index.html:6364"));

        var match = new SessionSearcher.LineMatch { Line = 1, Col = 2, Snippet = "s", Role = "you", Timestamp = "t", Spans = [[0, 1]] };
        Check(new FindResultsPayload("q", new[] { new FindGroupPayload("id", [match], true) }, 1, 1, true, "err"),
            ("query", "index.html find panel"), ("groups", "index.html:7607"), ("groups[0].id", "index.html find groups"),
            ("groups[0].matches", "index.html find groups"), ("groups[0].truncated", "index.html:7620"),
            ("groups[0].matches[0].snippet", "index.html:7626"), ("groups[0].matches[0].line", "index.html open at line"),
            ("groups[0].matches[0].col", "index.html open at line"), ("groups[0].matches[0].role", "index.html role badge"),
            ("groups[0].matches[0].spans", "index.html highlightSpans"), ("groups[0].matches[0].timestamp", "index.html find row"),
            ("filesSearched", "index.html:7610"), ("totalMatches", "index.html:7613"), ("capped", "index.html:7613"), ("error", "index.html find panel"));

        Check(new LivePayload([new LiveSession("id", "waiting", "2026-01-01T00:00:00.0000000Z", "permission prompt")]),
            ("sessions", "js/05-items-sort-filters.js onLive"), ("sessions[0].id", "js/05-items-sort-filters.js onLive"),
            ("sessions[0].status", "js/03-store-cards.js liveStateOfEntry"), ("sessions[0].sinceUtc", "js/03-store-cards.js liveIconTitle"),
            ("sessions[0].waitingFor", "js/03-store-cards.js liveIconTitle"));
        Check(new NoticePayload("warn", "t"), ("level", "index.html:3184 showNotice"), ("text", "index.html:3183 showNotice"));
        Check(new UsagePayload("t", "{}"), ("text", "index.html:1160"), ("json", "index.html:1163"));
        Check(new ZoomPayload(1.5), ("factor", "index.html:1167"));
        Check(new ImageSavedPayload("tok", "id", true, "file:///x", null),
            ("token", "index.html:5762"), ("id", "index.html imageSaved"), ("ok", "index.html:5766"), ("uri", "index.html:5766"), ("error", "index.html:5768"));
        Check(new StoreStatsPayload(1, @"C:\s\organiser.json", 2, 3, @"C:\s\Backups", 4, 5, 6),
            ("storeBytes", "index.html renderMaintenance"), ("storePath", "index.html renderMaintenance"),
            ("snapshotCount", "index.html renderMaintenance"), ("snapshotBytes", "index.html renderMaintenance"),
            ("backupDirectory", "index.html renderMaintenance"), ("imageCount", "index.html renderMaintenance"),
            ("imageBytes", "index.html renderMaintenance"), ("logBytes", "index.html renderMaintenance"));
        Check(new PurgeSessionsPayload(90, ["a"], [new PurgeSkipped("b", "why")], [@"C:\x"]),
            ("olderThanDays", "js/07-host-panels.js onPurgeSessions"), ("purged", "js/07-host-panels.js onPurgeSessions"),
            ("skipped", "js/07-host-panels.js onPurgeSessions"), ("skipped[0].id", "js/07-host-panels.js purgeSectionHtml"),
            ("skipped[0].reason", "js/07-host-panels.js purgeSectionHtml"), ("leftovers", "js/07-host-panels.js onPurgeSessions"));
        Check(new GitInventoryPayload(
            [
                new() { Root = @"C:\r", Ok = true, Branches = ["main"], Worktrees = [new() { Path = @"C:\w", Branch = "b" }] },
            ]),
            ("repos", "index.html:6939"), ("repos[0].root", "index.html branches report"), ("repos[0].ok", "index.html branches report"),
            ("repos[0].error", "index.html branches report"), ("repos[0].branches", "index.html branches report"),
            ("repos[0].worktrees[0].path", "index.html branches report"), ("repos[0].worktrees[0].branch", "index.html branches report"));
    }

    private static void Check(object payload, params (string Path, string Consumer)[] keys)
    {
        using var doc = JsonDocument.Parse(Json(payload));
        foreach (var (path, consumer) in keys)
            Assert.True(Has(doc.RootElement, path), $"{payload.GetType().Name} has no '{path}', which the board reads at {consumer}");
    }

    [Fact]
    public void Host_only_fields_do_not_cross_the_bridge()
    {
        using var doc = JsonDocument.Parse(Json(Sample.StatePayload()));
        Assert.False(Has(doc.RootElement, "sessions[0].cwdCounts"), "CwdCounts is host-side raw material and must stay [JsonIgnore]");
    }

    [Fact]
    public void State_payload_matches_the_checked_in_snapshot()
    {
        var actual = Normalise(Json(Sample.StatePayload()));
        if (Environment.GetEnvironmentVariable("CSO_UPDATE_SNAPSHOTS") == "1")
        {
            Directory.CreateDirectory(Path.GetDirectoryName(SnapshotPath)!);
            File.WriteAllText(SnapshotPath, actual + Environment.NewLine);
            return;
        }
        Assert.True(File.Exists(SnapshotPath), $"no snapshot at {SnapshotPath}; run the tests once with CSO_UPDATE_SNAPSHOTS=1 to write it");
        Assert.Equal(Normalise(File.ReadAllText(SnapshotPath)), actual);
    }

    [Fact]
    public void Live_store_round_trips_without_loss_and_has_no_key_the_model_would_drop()
    {
        LiveData.RequireStore();
        var src = Path.Combine(LiveData.Store!, "organiser.json");
        Assert.SkipWhen(!File.Exists(src), "no organiser.json in CSO_LIVE_STORE");

        var text = File.ReadAllText(src);
        var store = JsonSerializer.Deserialize<OrganiserStore>(text, Bridge.JsonOpts)!;
        var again = JsonSerializer.Deserialize<OrganiserStore>(Json(store), Bridge.JsonOpts)!;
        Assert.Equal(store.Cards.Count, again.Cards.Count);
        Assert.Equal(store.Buckets.Count, again.Buckets.Count);
        Assert.Equal(store.Tags.Count, again.Tags.Count);
        Assert.Equal(store.Worktrees.Count, again.Worktrees.Count);
        Assert.Equal(store.Worktrees.Sum(w => w.Value.Commits.Count), again.Worktrees.Sum(w => w.Value.Commits.Count));

        // Every key the file holds is a property the model knows; anything else
        // would vanish on the next save.
        var known = typeof(OrganiserStore).GetProperties().Select(p => JsonNamingPolicy.CamelCase.ConvertName(p.Name)).ToHashSet(StringComparer.Ordinal);
        using var doc = JsonDocument.Parse(text);
        foreach (var p in doc.RootElement.EnumerateObject())
            Assert.True(known.Contains(p.Name), $"organiser.json has a top-level '{p.Name}' that OrganiserStore has no property for");
    }

    private static string Normalise(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return JsonSerializer.Serialize(doc.RootElement, new JsonSerializerOptions { WriteIndented = true });
    }

    /// <summary>Walks <c>a.b[0].c</c> through a JSON element. Dictionary keys are
    /// plain segments, so a key may not itself contain a dot.</summary>
    private static bool Has(JsonElement root, string path)
    {
        var el = root;
        foreach (var raw in path.Split('.'))
        {
            var seg = raw;
            int? index = null;
            var bracket = seg.IndexOf('[');
            if (bracket >= 0)
            {
                index = int.Parse(seg[(bracket + 1)..^1]);
                seg = seg[..bracket];
            }
            if (el.ValueKind != JsonValueKind.Object || !el.TryGetProperty(seg, out el)) return false;
            if (index is { } i)
            {
                if (el.ValueKind != JsonValueKind.Array || el.GetArrayLength() <= i) return false;
                el = el[i];
            }
        }
        return true;
    }
}
