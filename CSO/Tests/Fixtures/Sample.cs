namespace SessionOrganiser.Tests.Fixtures;

/// <summary>
/// Fully populated model instances with fixed values, so a serialised payload is
/// deterministic and every property is present in the JSON. Used by the bridge
/// contract tests, which check the names the board reads are the names the host
/// writes.
/// </summary>
public static class Sample
{
    public static readonly DateTime T0 = new(2026, 3, 4, 5, 6, 7, DateTimeKind.Utc);
    public const string SessionId = "11111111-2222-4333-8444-555555555555";
    public const string Sha = "0123456789abcdef0123456789abcdef01234567";
    public const string WorktreePath = @"C:\build\_wt\api-412";
    public const string ClonePath = @"C:\build\MyApp.Api";
    public const string Root = @"C:\Users\me\.claude\projects\C--build";

    public static SessionTree Tree() => new()
    {
        Path = WorktreePath,
        Name = "api-412",
        CommittedBranches = ["fix/api-412"],
        CreatedBranches = ["fix/api-412"],
        CommitShas = new() { ["fix/api-412"] = Sha },
        CommitDates = new() { ["fix/api-412"] = T0.AddHours(2) },
        BranchCreated = new() { ["fix/api-412"] = T0.AddHours(1) },
        RepoRoot = ClonePath,
        IsWorktree = true,
        Live = true,
        Records = 42,
    };

    public static SessionInfo Session() => new()
    {
        Id = SessionId,
        Title = "Sample session",
        ModifiedUtc = T0.AddHours(3),
        LatestActivityUtc = T0.AddHours(3),
        FirstActivityUtc = T0,
        Trees =
        [
            Tree(),
            new SessionTree { Path = ClonePath, Name = "MyApp.Api", RepoRoot = ClonePath, Live = true, Records = 7 },
        ],
        CwdCounts = new(StringComparer.OrdinalIgnoreCase)
        {
            [WorktreePath + @"\src"] = new CwdUse
            {
                Records = 42,
                Spans = [new ActivitySpan { FirstUtc = T0, LastUtc = T0.AddHours(3) }],
            },
        },
        Usage = new UsageTotals
        {
            InputTokens = 1000, OutputTokens = 200, CacheReadTokens = 5000, CacheWriteTokens = 300, Turns = 4,
            OutputByModel = new(StringComparer.Ordinal) { ["claude-fable-5-1"] = 200 },
        },
        Root = Root,
        Project = "C--build",
    };

    public static CardState Card() => new()
    {
        Bucket = "b1",
        Tags = ["driver"],
        Description = "desc",
        Notes = "# notes",
        Hidden = false,
        Deleted = false,
        NonClaude = false,
        Title = "",
        LastEditedUtc = T0.AddMinutes(1),
        HiddenUtc = T0.AddMinutes(2),
        Order = 3,
        PendingSessionSince = T0.AddMinutes(4),
        PendingSessionKnown = ["a"],
        ForkParentId = "parent-id",
        VsCodeOpened = true,
        ParkedTags = ["driver"],
    };

    public static WorktreeInfo Worktree() => new()
    {
        RepoRoot = ClonePath,
        Branch = "fix/api-412",
        IsWorktree = true,
        FirstSeenUtc = T0,
        LastSeenLiveUtc = T0.AddHours(3),
        Checkouts = [new CheckoutEvent { AtUtc = T0, From = "main", To = "fix/api-412" }],
        Commits = [new CommitEvent { AtUtc = T0.AddHours(2), Branch = "fix/api-412", Sha = Sha }],
        Creations = [new CreationEvent { AtUtc = T0.AddHours(1), Branch = "fix/api-412", Worktree = false }],
    };

    public static OrganiserStore Store()
    {
        var s = OrganiserStore.CreateDefault(Root);
        s.SchemaVersion = Migrations.Current;
        s.Window = new WindowPlacement { Left = 10, Top = 20, Width = 1200, Height = 800, Maximized = true };
        s.Zoom = 1.25;
        s.SortMode = "edited";
        s.SortDir = "asc";
        s.Theme = "dark";
        s.LastVsCodeId = SessionId;
        s.VsCodeMru = [SessionId];
        s.RecentOpenFilter = 5;
        s.RecentOpenSizes = [5, 20];
        s.TypeFilter = "sessions";
        s.TagFilterMode = "and";
        s.ZeroTagChips = "grey";
        s.ReportExchanges = 3;
        s.StatusNoteLines = 6;
        s.MaxCardWordWrap = false;
        s.BranchReportHideGone = true;
        s.BranchReportHiddenOnly = true;
        s.BranchReportHideTrunk = true;
        s.BranchReportVerifyGit = true;
        s.Buckets[0].Width = 320;
        s.Buckets[0].Stack = 0;
        s.Buckets[0].Collapsed = true;
        s.Tags = ["driver"];
        s.Cards[SessionId] = Card();
        s.Worktrees[WorktreePath] = Worktree();
        return s;
    }

    public static FolderDiagnostic Diagnostic() => new()
    {
        RootSet = true, RootExists = true, MatchedFiles = 1, OtherFiles = 2, OtherFilesCapped = true,
        Recursive = false, Patterns = ["*.jsonl"],
        Roots = [new RootDiagnostic { Path = Root, Exists = true, MatchedFiles = 1, OtherFiles = 2, OtherFilesCapped = true }],
    };

    public static StatePayload StatePayload() => new()
    {
        Root = Root,
        Roots = [Root],
        Sessions = [Session()],
        Store = Store(),
        Diagnostic = Diagnostic(),
        ImagesRoot = "file:///C:/Users/me/AppData/Roaming/ClaudeSessionOrganiser/Images/",
        ImagesBase = "https://img.local/",
    };
}
