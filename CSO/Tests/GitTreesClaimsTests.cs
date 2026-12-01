namespace SessionOrganiser.Tests;

/// <summary>T04: activity spans and what a session may claim from them — the
/// merge, the slack rule, and the one-per-branch commit and creation lists.</summary>
public class GitTreesClaimsTests
{
    private static readonly DateTime T = new(2026, 1, 1, 10, 0, 0, DateTimeKind.Utc);
    private static DateTime M(double minutes) => T.AddMinutes(minutes);
    private static ActivitySpan Span(double from, double to) => new() { FirstUtc = M(from), LastUtc = M(to) };
    private static List<ActivitySpan> Spans(params ActivitySpan[] s) => s.ToList();

    [Fact]
    public void MergeSpans_folds_overlapping_and_near_touching_stretches_and_sorts_unsorted_input()
    {
        var merged = GitTrees.MergeSpans(Spans(Span(60, 70), Span(15, 45), Span(0, 30), Span(180, 185), Span(20, 25)));
        // 0-30 and 15-45 overlap; 60-70 starts 15 minutes after 45, inside the merge gap; 180-185 stands alone.
        Assert.Equal(new[] { (M(0), M(70)), (M(180), M(185)) }, merged.Select(s => (s.FirstUtc, s.LastUtc)));
    }

    [Fact]
    public void MergeSpans_does_not_bridge_a_gap_longer_than_the_merge_window()
    {
        var gap = ActivitySpan.MergeGapMinutes;
        Assert.Single(GitTrees.MergeSpans(Spans(Span(0, 10), Span(10 + gap, 20 + gap))));              // exactly the gap: one stretch
        Assert.Equal(2, GitTrees.MergeSpans(Spans(Span(0, 10), Span(10 + gap + 0.5, 20 + gap))).Count);
    }

    [Fact]
    public void MergeSpans_keeps_the_later_end_when_a_shorter_span_sits_inside_a_longer_one()
    {
        var merged = GitTrees.MergeSpans(Spans(Span(0, 60), Span(10, 20)));
        var only = Assert.Single(merged);
        Assert.Equal((M(0), M(60)), (only.FirstUtc, only.LastUtc));
    }

    [Fact]
    public void Covers_is_inclusive_at_both_edges_and_stretches_by_the_slack()
    {
        var spans = Spans(Span(0, 30));
        Assert.True(GitTrees.Covers(spans, M(0), TimeSpan.Zero));
        Assert.True(GitTrees.Covers(spans, M(30), TimeSpan.Zero));
        Assert.False(GitTrees.Covers(spans, M(30).AddSeconds(1), TimeSpan.Zero));
        Assert.False(GitTrees.Covers(spans, M(-1), TimeSpan.Zero));

        var two = TimeSpan.FromMinutes(2);
        Assert.True(GitTrees.Covers(spans, M(32), two));
        Assert.True(GitTrees.Covers(spans, M(-2), two));
        Assert.False(GitTrees.Covers(spans, M(32).AddSeconds(1), two));
        Assert.False(GitTrees.Covers([], M(0), two));
    }

    [Fact]
    public void Landing_inside_the_session_s_own_activity_is_a_claim_whoever_else_was_there()
    {
        var mine = Spans(Span(0, 30));
        var theirs = Spans(Span(0, 60));
        Assert.True(GitTrees.Claims(mine, mine.Concat(theirs).ToList(), M(15)));
    }

    [Fact]
    public void Slack_applies_only_when_nobody_was_demonstrably_in_the_tree()
    {
        var mine = Spans(Span(0, 30));                       // my turn ended at 10:30
        var at = M(31);                                      // a minute later: inside my slack, outside my span
        var theirs = Spans(Span(30.5, 35));                  // and somebody else's turn was open

        Assert.False(GitTrees.Claims(mine, mine.Concat(theirs).ToList(), at));
        Assert.True(GitTrees.Claims(mine, mine, at));                                                       // alone: the slack applies
        Assert.False(GitTrees.Claims(mine, mine, M(30).Add(GitTrees.CommitSlack).AddSeconds(1)));          // beyond the slack: nothing
    }

    [Fact]
    public void CommittedOn_keeps_the_newest_claimed_commit_per_branch_newest_first()
    {
        var mine = Spans(Span(0, 30));
        var commits = new List<CommitEvent>
        {
            new() { AtUtc = M(5), Branch = "main", Sha = "s1" },
            new() { AtUtc = M(10), Branch = "feat", Sha = "s2" },
            new() { AtUtc = M(20), Branch = "main", Sha = "s3" },
            new() { AtUtc = M(120), Branch = "main", Sha = "s4" },     // outside every span: not mine
            new() { AtUtc = M(130), Branch = "other", Sha = "s5" },
        };
        var got = GitTrees.CommittedOn(commits, mine, mine);
        Assert.Equal(new[] { ("main", "s3"), ("feat", "s2") }, got.Select(c => (c.Branch, c.Sha)));
    }

    [Fact]
    public void CreatedOn_yields_one_entry_per_branch_preferring_the_newest_event()
    {
        var mine = Spans(Span(0, 30));
        var creations = new List<CreationEvent>
        {
            new() { AtUtc = M(5), Branch = "feat", Worktree = false },
            new() { AtUtc = M(6), Branch = "feat", Worktree = true },
            new() { AtUtc = M(90), Branch = "late", Worktree = false },
        };
        var only = Assert.Single(GitTrees.CreatedOn(creations, mine, mine));
        Assert.Equal(("feat", true), (only.Branch, only.Worktree));
    }

    [Fact]
    public void EarliestCreation_picks_the_oldest_of_the_asked_kind_and_nothing_across_kinds()
    {
        var creations = new List<CreationEvent>
        {
            new() { AtUtc = M(0), Branch = "feat", Worktree = true },
            new() { AtUtc = M(30), Branch = "feat", Worktree = false },
            new() { AtUtc = M(-60), Branch = "feat", Worktree = false },    // a reused name: the older date stands
            new() { AtUtc = M(-90), Branch = "Feat", Worktree = false },    // branch names are case-sensitive
        };
        Assert.Equal(M(-60), GitTrees.EarliestCreation(creations, "feat", worktree: false));
        Assert.Equal(M(0), GitTrees.EarliestCreation(creations, "feat", worktree: true));
        Assert.Null(GitTrees.EarliestCreation(creations, "other", worktree: false));
        Assert.Null(GitTrees.EarliestCreation(creations, "Feat", worktree: true));
    }
}
