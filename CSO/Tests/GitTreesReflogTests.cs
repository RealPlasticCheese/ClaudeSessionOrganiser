namespace SessionOrganiser.Tests;

/// <summary>T04: reading git's plumbing — the HEAD reflog, branch reflogs, the
/// checkout timeline that places a commit on a branch, and the merges that fold
/// a fresh read into what the store already witnessed.</summary>
public class GitTreesReflogTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    private const string Z = FakeGitRepo.Zero;
    private static readonly string S1 = FakeGitRepo.Sha(1), S2 = FakeGitRepo.Sha(2), S3 = FakeGitRepo.Sha(3);
    private static readonly DateTime T = new(2026, 1, 1, 10, 0, 0, DateTimeKind.Utc);

    private static string L(string old, string @new, long epoch, string? msg, string author = "A Tester <a@x>") =>
        $"{old} {@new} {author} {epoch} +0000" + (msg is null ? "" : "\t" + msg);

    private static DateTime U(long epoch) => DateTimeOffset.FromUnixTimeSeconds(epoch).UtcDateTime;

    private GitTrees.ReflogData Parse(params string[] lines)
    {
        var gitDir = _dir.Sub(Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Path.Combine(gitDir, "logs"));
        File.WriteAllLines(Path.Combine(gitDir, "logs", "HEAD"), lines);
        return GitTrees.ReadReflog(gitDir);
    }

    [Fact]
    public void Checkouts_and_commit_variants_are_kept_and_syncing_entries_are_not()
    {
        var r = Parse(
            L(Z, S1, 1000, null),
            L(S1, S1, 1010, "checkout: moving from main to fix/x"),
            L(S1, S2, 1020, "commit: work"),
            L(S2, S2, 1030, "pull: Fast-forward"),
            L(S2, S3, 1040, "commit (amend): work"),
            L(S3, S3, 1050, "rebase (finish): returning to refs/heads/fix/x"),
            L(S3, S3, 1060, "reset: moving to HEAD~1"),
            L(S3, S3, 1070, "merge main: Fast-forward"),
            L(S3, S1, 1080, "commit (initial): first"),
            L(S1, S2, 1090, "commit (merge): merged"));

        Assert.Equal(new[] { U(1000) }, r.TreeCreated);
        var co = Assert.Single(r.Checkouts);
        Assert.Equal(("main", "fix/x", U(1010)), (co.From, co.To, co.AtUtc));
        Assert.Equal(new[] { (U(1020), S2), (U(1040), S3), (U(1080), S1), (U(1090), S2) }, r.Commits);
    }

    [Fact]
    public void A_detached_checkout_reads_as_an_empty_branch_name_on_either_side()
    {
        var r = Parse(
            L(S1, S2, 1000, $"checkout: moving from main to {S2}"),
            L(S2, S1, 1010, $"checkout: moving from {S2} to main"));
        Assert.Equal(new[] { ("main", ""), ("", "main") }, r.Checkouts.Select(c => (c.From, c.To)));
    }

    [Fact]
    public void Only_a_silent_zero_sha_line_is_a_tree_creation()
    {
        Assert.Empty(Parse(L(S1, S2, 1000, null)).TreeCreated);                        // a non-zero old sha: the ref existed
        Assert.Empty(Parse(L(Z, S1, 1000, "clone: from https://x/y")).TreeCreated);     // a clone says so
        Assert.Empty(Parse(L(Z, S1, 1000, "commit (initial): first")).TreeCreated);
        Assert.Equal(new[] { U(1000) }, Parse(L(Z, S1, 1000, null)).TreeCreated);
    }

    [Fact]
    public void Author_names_with_spaces_parse_and_malformed_lines_are_skipped()
    {
        var r = Parse(
            "not a reflog line at all",
            L(S1, S2, 1000, "commit: ok", author: "Bob van der Berg <b@x>"),
            $"{S2} {S3} Someone <s@x> notanumber +0000\tcommit: bad epoch",
            "",
            L(S3, S1, 1010, "checkout: moving from a to b", author: "A B C D <a@x>"));

        Assert.Equal(new[] { (U(1000), S2) }, r.Commits);
        Assert.Equal(("a", "b"), (r.Checkouts.Single().From, r.Checkouts.Single().To));
        Assert.Empty(r.TreeCreated);
    }

    [Fact]
    public void A_missing_reflog_yields_empty_data()
    {
        var r = GitTrees.ReadReflog(Path.Combine(_dir.Path, "nope"));
        Assert.Empty(r.Checkouts);
        Assert.Empty(r.Commits);
        Assert.Empty(r.TreeCreated);
    }

    [Fact]
    public void Entries_come_back_ascending_whatever_the_file_order()
    {
        var r = Parse(
            L(S1, S2, 3000, "commit: c"),
            L(S2, S3, 1000, "commit: a"),
            L(S3, S1, 2000, "checkout: moving from x to y"),
            L(S1, S1, 1500, "checkout: moving from y to x"),
            L(Z, S1, 900, null),
            L(Z, S1, 800, null));
        Assert.Equal(new[] { U(1000), U(3000) }, r.Commits.Select(c => c.AtUtc));
        Assert.Equal(new[] { U(1500), U(2000) }, r.Checkouts.Select(c => c.AtUtc));
        Assert.Equal(new[] { U(800), U(900) }, r.TreeCreated);
    }

    [Fact]
    public void BranchAt_follows_the_checkout_timeline()
    {
        var checkouts = new List<CheckoutEvent>
        {
            new() { AtUtc = T, From = "main", To = "a" },
            new() { AtUtc = T.AddHours(1), From = "a", To = "b" },
        };
        Assert.Equal("main", GitTrees.BranchAt(checkouts, T.AddHours(-1)));   // before the first switch: its From
        Assert.Equal("a", GitTrees.BranchAt(checkouts, T.AddMinutes(30)));
        Assert.Equal("b", GitTrees.BranchAt(checkouts, T.AddHours(1)));        // the instant of a switch is already after it
        Assert.Equal("b", GitTrees.BranchAt(checkouts, T.AddHours(5)));
    }

    [Theory]
    [InlineData("branch: Created from main", true, true)]
    [InlineData("branch: Created from HEAD", true, true)]
    [InlineData("clone: from https://dev.azure.com/o/p/_git/r", true, false)]
    [InlineData("pull: Fast-forward", false, false)]                 // a pruned main opens with whatever survived
    [InlineData("branch: Created from main", false, false)]          // the words without the zero sha don't count
    public void A_branch_reflog_dates_the_branch_only_from_a_genuine_creation_line(string message, bool zeroOldSha, bool expectDate)
    {
        var log = Path.Combine(_dir.Path, Guid.NewGuid().ToString("N"), "logs", "refs", "heads", "x");
        Directory.CreateDirectory(Path.GetDirectoryName(log)!);
        File.WriteAllLines(log, [L(zeroOldSha ? Z : S1, S2, 1000, message), L(S2, S3, 1010, "commit: later")]);

        Assert.Equal(expectDate ? U(1000) : null, GitTrees.ReadBranchCreation(log));
    }

    [Fact]
    public void A_bare_first_line_dates_nothing()
    {
        var log = Path.Combine(_dir.Path, "bare");
        File.WriteAllLines(log, [L(Z, S1, 1000, null)]);
        Assert.Null(GitTrees.ReadBranchCreation(log));
    }

    [Theory]
    [InlineData("fix/x", @"logs\refs\heads\fix\x")]
    [InlineData("main", @"logs\refs\heads\main")]
    [InlineData(@"a\b", @"logs\refs\heads\a\b")]
    [InlineData("a/../b", null)]
    [InlineData("./a", null)]
    [InlineData("a//b", null)]
    [InlineData("", null)]
    public void BranchLogPath_nests_slashes_and_refuses_to_climb_out(string branch, string? relative)
    {
        var expected = relative is null ? null : Path.Combine(@"C:\repo\.git", relative);
        Assert.Equal(expected, GitTrees.BranchLogPath(@"C:\repo\.git", branch));
    }

    [Fact]
    public void Branch_creations_are_read_from_the_repository_s_common_dir_through_a_worktree()
    {
        var clone = FakeGitRepo.Clone(Path.Combine(_dir.Path, "Repo"));
        FakeGitRepo.Worktree(clone, Path.Combine(_dir.Path, "_wt", "t1"), "t1", "fix/t1", 1000);
        FakeGitRepo.BranchCreated(clone, "fix/t1", S1, 900);
        var cloneGitDir = Path.Combine(clone, ".git");
        var wtGitDir = Path.Combine(cloneGitDir, "worktrees", "t1");

        Assert.Equal(cloneGitDir, GitTrees.CommonGitDir(cloneGitDir));                      // a clone's git dir is the common dir
        Assert.Equal(GitTrees.Canon(cloneGitDir), GitTrees.CommonGitDir(wtGitDir), ignoreCase: true);

        var events = GitTrees.ReadBranchCreations(GitTrees.CommonGitDir(wtGitDir), new[] { "fix/t1", "main", "" });
        var e = Assert.Single(events);
        Assert.Equal(("fix/t1", U(900), false), (e.Branch, e.AtUtc, e.Worktree));
    }

    [Fact]
    public void MergeCheckouts_folds_duplicates_by_time_and_target_keeping_the_stored_instance()
    {
        var stored = new List<CheckoutEvent> { new() { AtUtc = T, From = "main", To = "a" } };
        var fresh = new List<CheckoutEvent>
        {
            new() { AtUtc = T, From = "main", To = "a" },
            new() { AtUtc = T.AddHours(-1), From = "x", To = "main" },
        };
        var merged = GitTrees.MergeCheckouts(stored, fresh);
        Assert.Equal(2, merged.Count);
        Assert.Equal("main", merged[0].To);
        Assert.Same(stored[0], merged[1]);
        Assert.Empty(GitTrees.MergeCheckouts(null, null));
    }

    [Fact]
    public void MergeCreations_folds_duplicates_by_time_branch_and_kind()
    {
        var stored = new List<CreationEvent> { new() { AtUtc = T, Branch = "a", Worktree = false } };
        var fresh = new List<CreationEvent>
        {
            new() { AtUtc = T, Branch = "a", Worktree = false },        // already known
            new() { AtUtc = T, Branch = "a", Worktree = true },         // same instant, other kind: distinct
            new() { AtUtc = T.AddMinutes(-5), Branch = "b", Worktree = false },
        };
        var merged = GitTrees.MergeCreations(stored, fresh);
        Assert.Equal(3, merged.Count);
        Assert.Equal("b", merged[0].Branch);
        Assert.Contains(stored[0], merged);
        Assert.Single(merged, c => c.Worktree);
    }
}
