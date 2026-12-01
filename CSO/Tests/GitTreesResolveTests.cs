namespace SessionOrganiser.Tests;

/// <summary>T04: turning a recorded working directory into the tree it belongs
/// to — from the disk while the tree exists, from the registry once it is gone,
/// and by inference from its siblings when it was never seen alive.</summary>
public class GitTreesResolveTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    private static Dictionary<string, WorktreeInfo> Registry() => new(StringComparer.OrdinalIgnoreCase);
    private static Dictionary<string, GitTrees.TreeRef?> Memo() => new(StringComparer.OrdinalIgnoreCase);

    private static GitTrees.TreeRef? Resolve(string cwd, Dictionary<string, WorktreeInfo>? registry = null) =>
        GitTrees.Resolve(cwd, registry ?? Registry(), Memo());

    private static string C(string p) => GitTrees.Canon(p)!;

    /// <summary>Paths compared as the app compares them: canonical and case-blind.</summary>
    private static void SamePath(string expected, string? actual)
    {
        Assert.NotNull(actual);
        Assert.Equal(C(expected), C(actual!), ignoreCase: true);
    }

    [Fact]
    public void A_folder_deep_inside_a_clone_resolves_to_the_clone()
    {
        var clone = FakeGitRepo.Clone(Path.Combine(_dir.Path, "Repo"), "main");
        var deep = Path.Combine(clone, "src", "a", "b");
        Directory.CreateDirectory(deep);

        var t = Resolve(deep)!;
        SamePath(clone, t.Path);
        Assert.Equal("main", t.Branch);
        SamePath(clone, t.RepoRoot);
        Assert.False(t.IsWorktree);
        Assert.True(t.Live);
        SamePath(Path.Combine(clone, ".git"), t.GitDir);
    }

    [Fact]
    public void A_folder_inside_a_linked_worktree_resolves_to_the_worktree_with_the_clone_as_repo_root()
    {
        var clone = FakeGitRepo.Clone(Path.Combine(_dir.Path, "Repo"));
        var wt = FakeGitRepo.Worktree(clone, Path.Combine(_dir.Path, "_wt", "t1"), "t1", "fix/t1", 1000);
        var deep = Path.Combine(wt, "src", "x");
        Directory.CreateDirectory(deep);

        var t = Resolve(deep)!;
        SamePath(wt, t.Path);
        Assert.Equal("fix/t1", t.Branch);
        SamePath(clone, t.RepoRoot);
        Assert.True(t.IsWorktree);
        Assert.True(t.Live);
        SamePath(Path.Combine(clone, ".git", "worktrees", "t1"), t.GitDir);
    }

    [Fact]
    public void A_worktree_nested_inside_the_clone_folder_wins_over_the_clone_above_it()
    {
        var clone = FakeGitRepo.Clone(Path.Combine(_dir.Path, "Repo"));
        var wt = FakeGitRepo.Worktree(clone, Path.Combine(clone, "_wt", "t2"), "t2", "fix/t2", 1000);
        var deep = Path.Combine(wt, "src");
        Directory.CreateDirectory(deep);

        SamePath(wt, Resolve(deep)!.Path);
        SamePath(clone, Resolve(Path.Combine(clone, "_wt"))!.Path);   // the folder of worktrees itself is the clone's
    }

    [Fact]
    public void A_detached_head_reads_as_an_empty_branch_and_a_missing_head_as_null()
    {
        var clone = FakeGitRepo.Clone(Path.Combine(_dir.Path, "Repo"));
        File.WriteAllText(Path.Combine(clone, ".git", "HEAD"), FakeGitRepo.Sha(7) + "\n");
        Assert.Equal("", Resolve(clone)!.Branch);

        File.Delete(Path.Combine(clone, ".git", "HEAD"));
        Assert.Null(Resolve(clone)!.Branch);
    }

    [Fact]
    public void A_folder_outside_every_repository_resolves_to_nothing()
    {
        Assert.Null(Resolve(_dir.Sub("plain")));
        Assert.Null(Resolve("   "));
    }

    [Fact]
    public void A_pruned_worktree_in_the_registry_beats_the_clone_above_it_and_is_reported_dead()
    {
        var clone = FakeGitRepo.Clone(Path.Combine(_dir.Path, "Repo"));
        var gone = Path.Combine(clone, "_wt", "gone");                       // never created on disk
        var registry = Registry();
        registry[gone] = new WorktreeInfo { Branch = "fix/gone", RepoRoot = clone, IsWorktree = true };

        var t = Resolve(Path.Combine(gone, "src", "deep"), registry)!;
        SamePath(gone, t.Path);
        Assert.Equal("fix/gone", t.Branch);
        SamePath(clone, t.RepoRoot);
        Assert.True(t.IsWorktree);
        Assert.False(t.Live);
        Assert.Null(t.GitDir);
    }

    [Fact]
    public void A_registry_entry_for_a_tree_still_on_disk_defers_to_the_disk()
    {
        var clone = FakeGitRepo.Clone(Path.Combine(_dir.Path, "Repo"), "main");
        var registry = Registry();
        registry[clone] = new WorktreeInfo { Branch = "stale-branch", RepoRoot = clone };

        var t = Resolve(Path.Combine(clone, "src"), registry)!;
        Assert.Equal("main", t.Branch);
        Assert.True(t.Live);
    }

    [Fact]
    public void A_pruned_worktree_outside_every_repository_is_still_found_in_the_registry()
    {
        var gone = Path.Combine(_dir.Path, "_wt", "gone");
        var registry = Registry();
        registry[gone] = new WorktreeInfo { Branch = "fix/gone", IsWorktree = true };

        var t = Resolve(Path.Combine(gone, "x"), registry)!;
        SamePath(gone, t.Path);
        Assert.False(t.Live);
        Assert.Null(t.RepoRoot);     // an empty stored root comes back as "unknown", not ""
    }

    [Theory]
    [InlineData(@"C:\b\_wt\api-41\x", @"C:\b\_wt\api-41", true)]
    [InlineData(@"C:\b\_wt\api-41", @"C:\b\_wt\api-41", true)]
    [InlineData(@"c:\B\_WT\api-41\x", @"C:\b\_wt\api-41", true)]
    [InlineData(@"C:\b\_wt\api-41/x", @"C:\b\_wt\api-41", true)]
    [InlineData(@"C:\b\_wt\api-412", @"C:\b\_wt\api-41", false)]
    [InlineData(@"C:\b\_wt", @"C:\b\_wt\api-41", false)]
    public void IsSameOrUnder_compares_on_the_separator_boundary(string path, string ancestor, bool expected)
        => Assert.Equal(expected, GitTrees.IsSameOrUnder(path, ancestor));

    [Fact]
    public void LongestKnownAncestor_is_the_innermost_tree()
    {
        var registry = Registry();
        registry[@"C:\b\Repo"] = new();
        registry[@"C:\b\Repo\_wt\t1"] = new();
        registry[@"C:\b\Repo\_wt\t10"] = new();
        registry[""] = new();

        Assert.Equal(@"C:\b\Repo\_wt\t1", GitTrees.LongestKnownAncestor(registry, @"C:\b\Repo\_wt\t1\src"));
        Assert.Equal(@"C:\b\Repo", GitTrees.LongestKnownAncestor(registry, @"C:\b\Repo\_wt\t100"));
        Assert.Null(GitTrees.LongestKnownAncestor(registry, @"C:\elsewhere"));
    }

    [Fact]
    public void InferPrunedTrees_infers_a_missing_sibling_of_known_worktrees_and_nothing_else()
    {
        var clone = FakeGitRepo.Clone(Path.Combine(_dir.Path, "Repo"));
        var wt = FakeGitRepo.Worktree(clone, Path.Combine(_dir.Path, "_wt", "t1"), "t1", "fix/t1", 1000);
        var stillHere = _dir.Sub(Path.Combine("_wt", "notatree"));           // exists, is not a repository
        var gone = Path.Combine(_dir.Path, "_wt", "gone");                    // missing, beside a live worktree
        var elsewhere = Path.Combine(_dir.Path, "other", "gone2");            // missing, beside nothing
        var registry = Registry();
        var byCwd = new Dictionary<string, GitTrees.TreeRef?>(StringComparer.OrdinalIgnoreCase)
        {
            [wt] = GitTrees.Resolve(wt, registry, Memo()),
            [Path.Combine(gone, "src", "deep")] = null,
            [stillHere] = null,
            [elsewhere] = null,
        };

        GitTrees.InferPrunedTrees(byCwd, registry);

        var inferred = byCwd[Path.Combine(gone, "src", "deep")]!;
        SamePath(gone, inferred.Path);
        Assert.True(inferred.IsWorktree);
        Assert.False(inferred.Live);
        Assert.Null(inferred.Branch);
        Assert.Null(inferred.RepoRoot);
        Assert.Null(byCwd[stillHere]);
        Assert.Null(byCwd[elsewhere]);
    }

    [Fact]
    public void InferPrunedTrees_also_trusts_worktree_parents_the_registry_remembers()
    {
        var registry = Registry();
        registry[Path.Combine(_dir.Path, "_wt2", "old")] = new WorktreeInfo { IsWorktree = true };
        var missing = Path.Combine(_dir.Path, "_wt2", "gone");
        var byCwd = new Dictionary<string, GitTrees.TreeRef?>(StringComparer.OrdinalIgnoreCase) { [missing] = null };

        GitTrees.InferPrunedTrees(byCwd, registry);

        SamePath(missing, byCwd[missing]!.Path);
    }

    [Fact]
    public void Canon_normalises_and_rejects_blank_input()
    {
        Assert.Null(GitTrees.Canon(null));
        Assert.Null(GitTrees.Canon("  "));
        Assert.Equal(@"C:\a\b", GitTrees.Canon(@"C:\a\b\"));
        Assert.Equal(@"C:\a\b", GitTrees.Canon(@"C:\a\b/"));
        Assert.Equal(@"C:\a\b", GitTrees.Canon(@" C:\a\x\..\b "));
        Assert.Equal(@"C:\", GitTrees.Canon(@"C:\"));
        Assert.True(Path.IsPathRooted(GitTrees.Canon("relative")));
    }

    [Fact]
    public void CaseInsensitive_merges_keys_differing_only_in_case_keeping_the_older_entry()
    {
        var older = new WorktreeInfo { FirstSeenUtc = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc), Branch = "old" };
        var newer = new WorktreeInfo { FirstSeenUtc = new DateTime(2026, 1, 2, 0, 0, 0, DateTimeKind.Utc), Branch = "new" };
        var source = new Dictionary<string, WorktreeInfo>(StringComparer.Ordinal) { [@"c:\x\"] = newer, [@"C:\X"] = older };

        var merged = GitTrees.CaseInsensitive(source);

        var (key, value) = Assert.Single(merged);
        Assert.Same(older, value);
        Assert.Equal(@"C:\X", key, ignoreCase: true);
        Assert.Same(merged, GitTrees.CaseInsensitive(merged));      // already case-blind: handed back as is
        Assert.Empty(GitTrees.CaseInsensitive(null));
    }

    [Fact]
    public void RepoRootOf_needs_a_dot_git_folder_to_point_at()
    {
        var clone = FakeGitRepo.Clone(Path.Combine(_dir.Path, "Repo"));
        FakeGitRepo.Worktree(clone, Path.Combine(_dir.Path, "_wt", "t1"), "t1", "fix/t1", 1000);

        SamePath(clone, GitTrees.RepoRootOf(Path.Combine(clone, ".git", "worktrees", "t1")));   // via commondir
        Assert.Equal(@"C:\nope", GitTrees.RepoRootOf(@"C:\nope\.git\worktrees\x"));              // no commondir: two levels up is .git
        Assert.Null(GitTrees.RepoRootOf(@"C:\nope\repo.git\worktrees\x"));                          // a separate git dir can't be labelled
    }
}
