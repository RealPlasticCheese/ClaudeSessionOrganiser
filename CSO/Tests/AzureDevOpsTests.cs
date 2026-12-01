namespace SessionOrganiser.Tests;

/// <summary>T06: resolving a tree's remote to an Azure DevOps target and building
/// the finder script — no network, no az, no PowerShell run.</summary>
public class AzureDevOpsTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    [Theory]
    [InlineData("https://dev.azure.com/org/proj/_git/repo", "https://dev.azure.com/org", "proj", "repo")]
    [InlineData("https://dev.azure.com/org/proj/_git/repo/", "https://dev.azure.com/org", "proj", "repo")]
    [InlineData("https://org@dev.azure.com/org/My%20Proj/_git/repo.git", "https://dev.azure.com/org", "My Proj", "repo")]
    [InlineData("git@ssh.dev.azure.com:v3/org/proj/repo", "https://dev.azure.com/org", "proj", "repo")]
    [InlineData("https://org.visualstudio.com/proj/_git/repo", "https://org.visualstudio.com", "proj", "repo")]
    [InlineData("https://org.visualstudio.com/DefaultCollection/proj/_git/repo.git", "https://org.visualstudio.com", "proj", "repo")]
    // Hosts and keywords match in any case; the names keep theirs.
    [InlineData("HTTPS://DEV.AZURE.COM/Org/Proj/_GIT/Repo.GIT", "https://dev.azure.com/Org", "Proj", "Repo")]
    [InlineData("git@SSH.DEV.AZURE.COM:V3/Org/Proj/Repo/", "https://dev.azure.com/Org", "Proj", "Repo")]
    [InlineData("https://ORG.VisualStudio.com/defaultcollection/Proj/_git/Repo/", "https://ORG.visualstudio.com", "Proj", "Repo")]
    [InlineData("https://dev.azure.com/org/proj/_git/repo.git/", "https://dev.azure.com/org", "proj", "repo")]
    [InlineData("https://dev.azure.com/org/proj/_git/My%20Repo", "https://dev.azure.com/org", "proj", "My Repo")]
    [InlineData("ssh://git@ssh.dev.azure.com/v3/org/proj/repo", "https://dev.azure.com/org", "proj", "repo")]
    [InlineData("git@ssh.dev.azure.com:v3/org/My%20Proj/repo.git", "https://dev.azure.com/org", "My Proj", "repo.git")]   // the SSH form keeps a .git
    [InlineData("https://user@org.visualstudio.com/proj/_git/repo", "https://org.visualstudio.com", "proj", "repo")]
    public void Parses_every_azure_devops_remote_spelling(string url, string org, string proj, string repo)
    {
        var t = AzureDevOps.Parse(url);
        Assert.NotNull(t);
        Assert.Equal((org, proj, repo), (t!.OrgUrl, t.Project, t.Repo));
    }

    [Theory]
    [InlineData("https://example.com/o/r.git")]
    [InlineData("git@example.org:o/r.git")]
    [InlineData(@"\\share\repo")]
    [InlineData("")]
    [InlineData("https://dev.azure.com/org/proj/repo")]                  // no _git
    [InlineData("https://dev.azure.com/org/proj/_git/")]                 // no repo
    [InlineData("https://dev.azure.com/org/proj/_git/repo/extra")]
    [InlineData("git@ssh.dev.azure.com:v2/org/proj/repo")]
    [InlineData("org@vs-ssh.visualstudio.com:v3/org/proj/repo")]         // the legacy host's SSH form
    public void Rejects_everything_else(string url) => Assert.Null(AzureDevOps.Parse(url));

    [Fact]
    public void OriginUrl_reads_the_clone_config_and_follows_a_worktree_back_to_it()
    {
        var clone = FakeGitRepo.Clone(Path.Combine(_dir.Path, "Repo"), remoteUrl: "https://dev.azure.com/o/p/_git/r");
        var wt = FakeGitRepo.Worktree(clone, Path.Combine(_dir.Path, "_wt", "t1"), "t1", "fix/t1", 1000);

        Assert.Equal("https://dev.azure.com/o/p/_git/r", AzureDevOps.OriginUrl(clone));
        Assert.Equal("https://dev.azure.com/o/p/_git/r", AzureDevOps.OriginUrl(wt));
        Assert.Equal(Path.Combine(clone, ".git", "config"), AzureDevOps.ConfigPath(clone));
        Assert.Equal(Path.GetFullPath(Path.Combine(clone, ".git", "config")), AzureDevOps.ConfigPath(wt), ignoreCase: true);
        Assert.Null(AzureDevOps.OriginUrl(_dir.Sub("plain")));
        Assert.Null(AzureDevOps.ConfigPath(_dir.Sub("plain2")));
    }

    [Fact]
    public void Origin_wins_over_other_remotes_whatever_the_order_and_a_lone_remote_is_used()
    {
        var clone = FakeGitRepo.Clone(Path.Combine(_dir.Path, "Repo"));
        var config = Path.Combine(clone, ".git", "config");

        File.WriteAllText(config, "[core]\n\tbare = false\n[remote \"upstream\"]\n\turl = https://dev.azure.com/o/p/_git/up\n[remote \"origin\"]\n\turl = https://dev.azure.com/o/p/_git/origin\n");
        Assert.Equal("https://dev.azure.com/o/p/_git/origin", AzureDevOps.OriginUrl(clone));

        File.WriteAllText(config, "[remote \"upstream\"]\n\turl = https://dev.azure.com/o/p/_git/up\n[branch \"main\"]\n\tremote = upstream\n");
        Assert.Equal("https://dev.azure.com/o/p/_git/up", AzureDevOps.OriginUrl(clone));

        File.WriteAllText(config, "[core]\n\tbare = false\n");
        Assert.Null(AzureDevOps.OriginUrl(clone));
    }

    [Fact]
    public void Ps_doubles_single_quotes() => Assert.Equal("it''s ''quoted''", AzureDevOps.Ps("it's 'quoted'"));

    [Fact]
    public void FinderScript_replaces_every_token_escapes_quotes_and_validates_the_sha()
    {
        var target = new AzureDevOps.Target("https://dev.azure.com/o", "My Proj", "r");

        var s = AzureDevOps.FinderScript(target, "fix/it's", "0123456789abcdef");
        Assert.DoesNotMatch("__[A-Z]+__", s);
        Assert.Contains("$branch = 'fix/it''s'", s);
        Assert.Contains("$proj = 'My Proj'", s);
        Assert.Contains("https://dev.azure.com/o/My%20Proj/_git/r/pullrequests?_a=all", s);
        Assert.Contains("commitId='0123456789abcdef'", s);
        Assert.Contains("/_git/r/commit/0123456789abcdef", s);
        Assert.Contains("?version=GBfix%2Fit%27s", s);

        var bad = AzureDevOps.FinderScript(target, "main", "not a sha");
        Assert.DoesNotMatch("__[A-Z]+__", bad);
        Assert.Contains("-and '')", bad);                  // an unusable sha is dropped, not passed through
        Assert.Contains("commitId=''", bad);
        Assert.DoesNotContain("not a sha", bad);

        Assert.DoesNotMatch("__[A-Z]+__", AzureDevOps.FinderScript(target, "main", null));
    }

    [Theory]
    [InlineData("abcdef0", true)]                                        // 7, the shortest git prints
    [InlineData("abcdef", false)]
    [InlineData("ABCDEF0123", true)]
    [InlineData("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", true)]    // 64, SHA-256
    [InlineData("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0", false)]
    [InlineData("abcdefg", false)]
    [InlineData(" abcdef0", false)]
    [InlineData("abc def0", false)]
    public void FinderScript_links_the_commit_only_for_a_hex_sha_of_7_to_64(string sha, bool linked)
    {
        var s = AzureDevOps.FinderScript(new AzureDevOps.Target("https://dev.azure.com/o", "p", "r"), "main", sha);
        Assert.Equal(linked, s.Contains("/_git/r/commit/" + sha));
        Assert.Equal(linked, s.Contains($"commitId='{sha}'"));
    }

    [Fact]
    public void ErrorScript_names_the_link_of_the_chain_that_broke()
    {
        Assert.Contains("no longer on disk", AzureDevOps.ErrorScript("b", null, null));
        Assert.Contains(@"No remote URL could be read from the git config of: C:\x", AzureDevOps.ErrorScript("b", @"C:\x", null));
        Assert.Contains("not an Azure DevOps repository: https://github.com/o/r", AzureDevOps.ErrorScript("b", @"C:\x", "https://github.com/o/r"));

        var quoted = AzureDevOps.ErrorScript("it's", @"C:\x", null);
        Assert.Contains("branch ''it''s''", quoted);
        Assert.Contains("Find PR — it''s", quoted);
    }

    [Fact]
    public void FirstExistingDir_prefers_the_earlier_candidate_that_exists()
    {
        var a = _dir.Sub("a");
        Assert.Equal(a, AzureDevOps.FirstExistingDir(null, "", Path.Combine(_dir.Path, "missing"), a, _dir.Path));
        Assert.Null(AzureDevOps.FirstExistingDir(null, Path.Combine(_dir.Path, "missing")));
    }
}
