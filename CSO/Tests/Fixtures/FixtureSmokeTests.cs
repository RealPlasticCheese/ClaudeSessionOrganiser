namespace SessionOrganiser.Tests.Fixtures;

public class FixtureSmokeTests
{
    [Fact]
    public void TranscriptBuilder_two_line_transcript_titles_from_first_prompt()
    {
        using var dir = new TempDir();
        new TranscriptBuilder().User("Fix the login bug").Assistant("Done.").WriteTo(dir.Path);
        var scan = SessionReader.ScanFolder(dir.Path, new[] { "*.jsonl" }, false);
        Assert.Single(scan.Sessions);
        Assert.Equal("Fix the login bug", scan.Sessions[0].Title);
    }

    [Fact]
    public void TempDir_is_created_and_removed()
    {
        string p;
        using (var dir = new TempDir()) { p = dir.Path; Assert.True(Directory.Exists(p)); }
        Assert.False(Directory.Exists(p));
    }

    [Fact]
    public void FakeGitRepo_writes_plumbing_files()
    {
        using var dir = new TempDir();
        var clone = FakeGitRepo.Clone(dir.Sub("repo"), "main");
        var wt = FakeGitRepo.Worktree(clone, dir.Sub("wt"), "feature", "feature/x", 1_700_000_000);
        Assert.Equal("ref: refs/heads/main\n", File.ReadAllText(Path.Combine(clone, ".git", "HEAD")));
        Assert.StartsWith("gitdir:", File.ReadAllText(Path.Combine(wt, ".git")));
        Assert.True(File.Exists(FakeGitRepo.ReflogPath(wt)));
    }
}
