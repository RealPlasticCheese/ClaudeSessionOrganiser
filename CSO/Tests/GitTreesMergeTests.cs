namespace SessionOrganiser.Tests;

/// <summary>B09: merging stored and freshly read commit events.</summary>
public class GitTreesMergeTests
{
    private static readonly DateTime T = new(2026, 1, 1, 10, 0, 0, DateTimeKind.Utc);
    private static CommitEvent C(DateTime at, string branch, string sha) => new() { AtUtc = at, Branch = branch, Sha = sha };

    [Fact]
    public void Two_same_second_commits_are_both_kept_when_stored_one_is_sha_less()
    {
        var stored = new List<CommitEvent> { C(T, "main", "") };
        var fresh = new List<CommitEvent> { C(T, "main", "aaa"), C(T, "main", "bbb") };
        var (commits, backfilled) = GitTrees.MergeCommits(stored, fresh);
        Assert.Equal(new[] { "", "aaa", "bbb" }.OrderBy(x => x), commits.Select(c => c.Sha).OrderBy(x => x));
        Assert.False(backfilled);
    }

    [Fact]
    public void Single_fresh_match_backfills_sha_less_stored_event()
    {
        var stored = new List<CommitEvent> { C(T, "main", "") };
        var fresh = new List<CommitEvent> { C(T, "main", "aaa") };
        var (commits, backfilled) = GitTrees.MergeCommits(stored, fresh);
        var only = Assert.Single(commits);
        Assert.Equal("aaa", only.Sha);
        Assert.True(backfilled);
        Assert.Same(stored[0], only);
    }

    [Fact]
    public void Same_sha_is_not_duplicated_and_not_backfilled()
    {
        var stored = new List<CommitEvent> { C(T, "main", "aaa") };
        var fresh = new List<CommitEvent> { C(T, "main", "aaa") };
        var (commits, backfilled) = GitTrees.MergeCommits(stored, fresh);
        Assert.Single(commits);
        Assert.False(backfilled);
    }

    [Fact]
    public void Two_fresh_same_second_commits_with_no_stored_are_both_kept_in_order()
    {
        var fresh = new List<CommitEvent> { C(T.AddSeconds(5), "main", "bbb"), C(T, "main", "aaa"), C(T, "main", "ccc") };
        var (commits, _) = GitTrees.MergeCommits(null, fresh);
        Assert.Equal(3, commits.Count);
        Assert.Equal("bbb", commits[^1].Sha);
    }

    [Fact]
    public void Sha_less_fresh_duplicate_of_sha_less_stored_is_dropped()
    {
        var stored = new List<CommitEvent> { C(T, "main", "") };
        var fresh = new List<CommitEvent> { C(T, "main", "") };
        var (commits, _) = GitTrees.MergeCommits(stored, fresh);
        Assert.Single(commits);
    }

    [Fact]
    public void Different_branches_in_same_second_are_distinct()
    {
        var fresh = new List<CommitEvent> { C(T, "main", "aaa"), C(T, "feature", "bbb") };
        var (commits, _) = GitTrees.MergeCommits([], fresh);
        Assert.Equal(2, commits.Count);
    }
}
