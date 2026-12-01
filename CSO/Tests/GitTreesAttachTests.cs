namespace SessionOrganiser.Tests;

/// <summary>T04: <see cref="GitTrees.Attach"/> end to end against a fake clone and
/// worktree — which session gets credited, how trees are ordered, and what the
/// store remembers across scans and after the worktree is removed.</summary>
public class GitTreesAttachTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    private static readonly DateTime T = new(2026, 1, 1, 10, 0, 0, DateTimeKind.Utc);
    private static DateTime M(double minutes) => T.AddMinutes(minutes);
    private static long E(double minutes) => FakeGitRepo.Epoch(M(minutes));
    private static string C(string p) => GitTrees.Canon(p)!;

    private static SessionInfo Session(string id, params (string Cwd, int Records, double From, double To)[] use)
    {
        var s = new SessionInfo { Id = id, Title = id };
        foreach (var (cwd, records, from, to) in use)
            s.CwdCounts[cwd] = new CwdUse
            {
                Records = records,
                Spans = [new ActivitySpan { FirstUtc = M(from), LastUtc = M(to) }],
            };
        return s;
    }

    /// <summary>A clone on main and a worktree on fix/t1: the worktree cut at 09:30,
    /// the branch created at 10:02 (per its own reflog), one commit at 10:10.</summary>
    private (string Clone, string Wt) Repo()
    {
        var clone = FakeGitRepo.Clone(Path.Combine(_dir.Path, "Repo"), "main");
        var wt = FakeGitRepo.Worktree(clone, Path.Combine(_dir.Path, "_wt", "t1"), "t1", "fix/t1", E(-30));
        FakeGitRepo.BranchCreated(clone, "fix/t1", FakeGitRepo.Sha(1), E(2));
        FakeGitRepo.Commit(wt, FakeGitRepo.Sha(1), FakeGitRepo.Sha(2), E(10));
        Directory.CreateDirectory(Path.Combine(wt, "src"));
        Directory.CreateDirectory(Path.Combine(clone, "proj"));
        return (clone, wt);
    }

    [Fact]
    public void Commits_and_creations_are_credited_only_to_the_session_whose_activity_covers_them()
    {
        var (clone, wt) = Repo();
        var a = Session("A", (Path.Combine(wt, "src"), 5, 0, 20), (Path.Combine(clone, "proj"), 100, 0, 20));
        var b = Session("B", (wt, 50, 30, 40));
        var store = OrganiserStore.CreateDefault(_dir.Path);

        Assert.True(GitTrees.Attach(new[] { a, b }, store));

        // The worktree leads although the clone saw twenty times the records.
        Assert.Equal(new[] { C(wt), C(clone) }, a.Trees.Select(t => C(t.Path)), StringComparer.OrdinalIgnoreCase);
        var at = a.Trees[0];
        Assert.Equal(new[] { "fix/t1" }, at.CommittedBranches);
        Assert.Equal(FakeGitRepo.Sha(2), at.CommitShas["fix/t1"]);
        Assert.Equal(M(10), at.CommitDates["fix/t1"]);
        Assert.Equal(new[] { "fix/t1" }, at.CreatedBranches);
        Assert.Equal(M(2), at.BranchCreated["fix/t1"]);            // the branch's own reflog, not the worktree-add at 09:30
        Assert.True(at.IsWorktree);
        Assert.True(at.Live);
        Assert.Equal("t1", at.Name);
        Assert.Equal(C(clone), C(at.RepoRoot!), ignoreCase: true);
        Assert.Equal(5, at.Records);
        Assert.Empty(a.Trees[1].CommittedBranches);
        Assert.Empty(a.Trees[1].CreatedBranches);

        var bt = Assert.Single(b.Trees);
        Assert.Equal(C(wt), C(bt.Path), ignoreCase: true);
        Assert.Empty(bt.CommittedBranches);
        Assert.Empty(bt.CreatedBranches);
        Assert.Empty(bt.BranchCreated);
    }

    [Fact]
    public void The_registry_remembers_every_tree_and_a_second_scan_changes_nothing()
    {
        var (clone, wt) = Repo();
        SessionInfo S() => Session("A", (Path.Combine(wt, "src"), 5, 0, 20), (Path.Combine(clone, "proj"), 1, 0, 20));
        var store = OrganiserStore.CreateDefault(_dir.Path);

        Assert.True(GitTrees.Attach(new[] { S() }, store));

        Assert.Equal(2, store.Worktrees.Count);
        var info = store.Worktrees[C(wt)];
        Assert.Equal("fix/t1", info.Branch);
        Assert.Equal(C(clone), C(info.RepoRoot), ignoreCase: true);
        Assert.True(info.IsWorktree);
        Assert.NotNull(info.LastSeenLiveUtc);
        Assert.Equal(FakeGitRepo.Sha(2), Assert.Single(info.Commits).Sha);
        Assert.Equal(2, info.Creations.Count);       // the branch reflog's creation and the worktree-add
        Assert.Empty(info.Checkouts);
        Assert.False(store.Worktrees[C(clone)].IsWorktree);

        Assert.False(GitTrees.Attach(new[] { S() }, store));
    }

    [Fact]
    public void A_branch_switch_is_noticed_and_a_removed_worktree_keeps_what_the_registry_holds()
    {
        var (clone, wt) = Repo();
        SessionInfo S() => Session("A", (Path.Combine(wt, "src"), 5, 0, 60));
        var store = OrganiserStore.CreateDefault(_dir.Path);
        Assert.True(GitTrees.Attach(new[] { S() }, store));

        // Switch the worktree to another branch at 10:30: HEAD changes and the reflog grows.
        FakeGitRepo.Checkout(wt, "fix/t1", "fix/t2", E(30), FakeGitRepo.Sha(2), FakeGitRepo.Sha(2));
        File.WriteAllText(Path.Combine(clone, ".git", "worktrees", "t1", "HEAD"), "ref: refs/heads/fix/t2\n");
        var s = S();
        Assert.True(GitTrees.Attach(new[] { s }, store));
        Assert.Equal("fix/t2", store.Worktrees[C(wt)].Branch);
        Assert.Single(store.Worktrees[C(wt)].Checkouts);
        Assert.Equal(new[] { "fix/t1" }, s.Trees[0].CommittedBranches);     // the 10:10 commit stays on the branch held then

        // Remove the worktree: the session still gets the tree, now dead, from memory.
        Directory.Delete(wt, recursive: true);
        s = S();
        Assert.False(GitTrees.Attach(new[] { s }, store));
        var dead = Assert.Single(s.Trees);
        Assert.False(dead.Live);
        Assert.True(dead.IsWorktree);
        Assert.Equal(C(wt), C(dead.Path), ignoreCase: true);
        Assert.Equal(new[] { "fix/t1" }, dead.CommittedBranches);            // remembered commits still credit the session
        Assert.Equal("fix/t2", store.Worktrees[C(wt)].Branch);               // a dead tree never overwrites its entry
    }

    [Fact]
    public void Remember_starts_an_entry_with_the_history_it_was_given_or_with_none()
    {
        var registry = new Dictionary<string, WorktreeInfo>(StringComparer.OrdinalIgnoreCase);
        var bare = new GitTrees.TreeRef(@"C:\x\a", "main", @"C:\x", IsWorktree: false, Live: true);
        var known = bare with { Path = @"C:\x\b" };
        var history = new GitTrees.TreeHistory(
            [new() { AtUtc = T, From = "main", To = "fix/b" }],
            [new() { AtUtc = T, Branch = "fix/b", Sha = "abc1234" }],
            [new() { AtUtc = T, Branch = "fix/b" }],
            ShaBackfilled: false);

        Assert.True(GitTrees.Remember(registry, bare, null, T));
        Assert.True(GitTrees.Remember(registry, known, history, T));

        Assert.Empty(registry[bare.Path].Checkouts);
        Assert.Empty(registry[bare.Path].Commits);
        Assert.Empty(registry[bare.Path].Creations);
        Assert.Same(history.Checkouts, registry[known.Path].Checkouts);
        Assert.Same(history.Commits, registry[known.Path].Commits);
        Assert.Same(history.Creations, registry[known.Path].Creations);
    }

    [Fact]
    public void Remember_refreshes_a_live_stamp_only_when_it_has_gone_stale_and_never_from_a_dead_tree()
    {
        var registry = new Dictionary<string, WorktreeInfo>(StringComparer.OrdinalIgnoreCase);
        var t = new GitTrees.TreeRef(@"C:\x\t", "main", @"C:\x", IsWorktree: false, Live: true);

        Assert.True(GitTrees.Remember(registry, t, null, T));
        Assert.Equal(T, registry[@"C:\x\t"].LastSeenLiveUtc);
        Assert.False(GitTrees.Remember(registry, t, null, T.AddMinutes(30)));                                     // fresh enough
        Assert.True(GitTrees.Remember(registry, t, null, T + GitTrees.LiveStampMaxAge + TimeSpan.FromSeconds(1)));
        Assert.True(GitTrees.Remember(registry, t with { Branch = "other" }, null, T.AddDays(1)));                 // a switch
        Assert.False(GitTrees.Remember(registry, t with { Live = false, Branch = "dead" }, null, T.AddDays(2)));   // dead: never writes
        Assert.Equal("other", registry[@"C:\x\t"].Branch);
    }
}
