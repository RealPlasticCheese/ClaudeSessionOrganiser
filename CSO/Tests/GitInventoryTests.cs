using System.Diagnostics;
using System.Text.Json;

namespace SessionOrganiser.Tests;

/// <summary>
/// The one part of the app that shells out to git. These run it against this very
/// repository, so they need git on the PATH — without it they skip rather than
/// fail, the same bargain <c>JsTests</c> makes with node.
/// </summary>
public class GitInventoryTests
{
    /// <summary>The SessionOrganiser project folder: wwwroot and Tests live here,
    /// and it sits inside the git clone these tests interrogate.</summary>
    private static string ProjectDir => Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));

    private static bool GitOnPath()
    {
        try
        {
            using var p = Process.Start(new ProcessStartInfo("git", "--version")
            {
                RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true,
            });
            if (p == null) return false;
            p.WaitForExit(10_000);
            return p.ExitCode == 0;
        }
        catch { return false; }
    }

    [Fact]
    public void Reads_this_repository_s_branches_and_worktrees()
    {
        Assert.SkipWhen(!GitOnPath(), "git is not on the PATH");

        var inv = GitInventory.Read(ProjectDir);
        Assert.True(inv.Ok, "git could not be asked about the repo this test lives in: " + inv.Error);

        // Whatever this clone is called, it has at least one local branch and it
        // lists at least one tree — itself.
        Assert.NotEmpty(inv.Branches);
        Assert.NotEmpty(inv.Worktrees);

        // Branch names come back bare, not as refs/heads/… and not with git's
        // "* " current-branch marker.
        Assert.All(inv.Branches, b =>
        {
            Assert.False(b.StartsWith("refs/", StringComparison.Ordinal), $"'{b}' is a full ref, not a branch name");
            Assert.False(b.StartsWith("*", StringComparison.Ordinal), $"'{b}' still carries git's current-branch marker");
            Assert.Equal(b.Trim(), b);
        });

        // git names the REPOSITORY root, not the folder it was run in — this project
        // sits inside the clone — so the check is that one of the trees git listed
        // contains it. Compared the way the UI compares: case-insensitively and
        // blind to slash direction, because git prints forward slashes where
        // Windows writes backslashes, and the board holds the Windows spelling.
        static string Key(string p) => p.Replace('\\', '/').TrimEnd('/').ToLowerInvariant();
        Assert.Contains(inv.Worktrees, w => Key(ProjectDir) == Key(w.Path) || Key(ProjectDir).StartsWith(Key(w.Path) + "/", StringComparison.Ordinal));
        Assert.All(inv.Worktrees, w => Assert.True(System.IO.Path.IsPathFullyQualified(w.Path), $"'{w.Path}' is not an absolute path"));
    }

    [Fact]
    public void A_folder_that_is_not_a_repository_reports_why_instead_of_throwing()
    {
        Assert.SkipWhen(!GitOnPath(), "git is not on the PATH");

        using var tmp = new TempDir();
        var inv = GitInventory.Read(tmp.Path);
        Assert.False(inv.Ok);
        Assert.False(string.IsNullOrWhiteSpace(inv.Error));
        Assert.Empty(inv.Branches);
    }

    [Fact]
    public void A_path_that_is_not_a_folder_is_refused_without_running_anything()
    {
        // No Skip: nothing here needs git — the guard turns these back first, which
        // is what keeps a path arriving over the bridge from reaching a process.
        foreach (var bad in new[] { "", "   ", "not-a-rooted-path", @"C:\this\does\not\exist\anywhere-9f3a" })
        {
            var inv = GitInventory.Read(bad);
            Assert.False(inv.Ok);
            Assert.Equal("not a folder on this machine", inv.Error);
        }
    }

    [Fact]
    public void ReadAll_asks_once_per_distinct_root_and_stops_at_the_cap()
    {
        var dupes = new[] { @"C:\nope\a", @"c:\NOPE\A", @"C:\nope\b", null, "", "   " };
        var got = GitInventory.ReadAll(dupes);
        Assert.Equal(2, got.Count);                       // the duplicate and the blanks fall out
        Assert.Equal(@"C:\nope\a", got[0].Root);

        var many = Enumerable.Range(0, GitInventory.MaxRoots + 25).Select(i => $@"C:\nope\{i}");
        Assert.Equal(GitInventory.MaxRoots, GitInventory.ReadAll(many).Count);
    }

    [Theory]
    [InlineData("main")]
    [InlineData("master")]
    [InlineData("MAIN")]
    [InlineData("Develop")]
    public void A_trunk_branch_is_refused_before_git_is_ever_asked(string branch)
    {
        // ProjectDir is a real clone, so nothing but the trunk guard stands between
        // this call and a deletion — which is the point of asserting it here.
        var r = GitInventory.Delete("branch", ProjectDir, branch, null);
        Assert.False(r.Ok);
        Assert.Contains("trunk branch", r.Error);
        Assert.Equal("", r.Command);          // it never got as far as forming one
    }

    [Fact]
    public void A_delete_is_refused_when_anything_about_it_is_wrong()
    {
        void Refused(string why, string? kind, string? root, string? branch, string? path)
        {
            var r = GitInventory.Delete(kind, root, branch, path);
            Assert.False(r.Ok);
            Assert.Contains(why, r.Error);
            Assert.Equal("", r.Command);
        }

        Refused("clone is not a folder", "branch", @"C:\nope\nowhere-3b7f", "feat/x", null);
        Refused("clone is not a folder", "branch", "relative/path", "feat/x", null);
        Refused("no branch named", "branch", ProjectDir, "   ", null);
        // A name starting with '-' would be read as an option, not a branch.
        Refused("may not start with '-'", "branch", ProjectDir, "--all", null);
        Refused("control character", "branch", ProjectDir, "feat/x\ny", null);
        Refused("worktree is not a folder", "worktree", ProjectDir, null, @"C:\nope\nowhere-3b7f");
        // Removing the clone itself is not a request, it is a bug on our side.
        Refused("the clone itself", "worktree", ProjectDir, null, ProjectDir);
        Refused("unknown kind", "purge", ProjectDir, "feat/x", null);
    }

    [Fact]
    public void The_safe_form_of_each_command_is_what_runs_unless_force_is_asked_for()
    {
        // No git needed: the refusals below happen before anything is spawned, and
        // Command is formed before the run, so it shows which form was chosen.
        var b = GitInventory.Delete("branch", @"C:\nope\x", "feat/x", null);
        var bf = GitInventory.Delete("branch", @"C:\nope\x", "feat/x", null, force: true);
        Assert.False(b.Forced);
        Assert.True(bf.Forced);

        // Nothing is forceable until git has said it is: a guard failure is not an
        // invitation to try harder.
        Assert.False(b.CanForce);
        Assert.False(bf.CanForce);
        Assert.Equal("", b.Detail);
    }

    [Fact]
    public void An_unmerged_branch_is_refused_with_git_s_reason_and_marked_forceable()
    {
        Assert.SkipWhen(!GitOnPath(), "git is not on the PATH");

        using var tmp = new TempDir();
        var repo = tmp.Sub("repo");
        void Git(params string[] args)
        {
            var psi = new ProcessStartInfo("git")
            {
                WorkingDirectory = repo, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true,
            };
            foreach (var a in args) psi.ArgumentList.Add(a);
            using var p = Process.Start(psi)!;
            p.StandardOutput.ReadToEnd();
            p.StandardError.ReadToEnd();
            p.WaitForExit(20_000);
        }
        Git("init", "-q", "-b", "trunkless");
        Git("config", "user.email", "t@t");
        Git("config", "user.name", "t");
        File.WriteAllText(Path.Combine(repo, "a.txt"), "one");
        Git("add", "-A");
        Git("commit", "-qm", "init");
        Git("branch", "feat/unmerged");
        Git("checkout", "-q", "feat/unmerged");
        File.WriteAllText(Path.Combine(repo, "a.txt"), "two");
        Git("commit", "-qam", "work");
        Git("checkout", "-q", "trunkless");

        // -d refuses, says why, and the refusal is marked as one force would pass.
        var safe = GitInventory.Delete("branch", repo, "feat/unmerged", null);
        Assert.False(safe.Ok);
        Assert.Contains("branch -d ", safe.Command);
        Assert.True(safe.CanForce, "an unmerged branch should be offered as forceable, got: " + safe.Error);
        Assert.Contains("not fully merged", safe.Detail, StringComparison.OrdinalIgnoreCase);

        // ...and -D, asked for explicitly, goes through.
        var forced = GitInventory.Delete("branch", repo, "feat/unmerged", null, force: true);
        Assert.True(forced.Ok, forced.Error);
        Assert.Contains("branch -D ", forced.Command);
        Assert.DoesNotContain("feat/unmerged", GitInventory.Read(repo).Branches);
    }

    [Fact]
    public void The_board_and_the_host_refuse_the_same_trunk_names()
    {
        // The UI's list greys the button out; this one is the guard. Neither is
        // allowed to know a name the other doesn't.
        var board = string.Concat(Directory.GetFiles(Path.Combine(ProjectDir, "wwwroot", "js"), "*.js").OrderBy(f => f, StringComparer.Ordinal).Select(File.ReadAllText));
        var m = System.Text.RegularExpressions.Regex.Match(board, @"const BRANCH_TRUNKS=\[([^\]]*)\]");
        Assert.True(m.Success, "BRANCH_TRUNKS is not in the board script (wwwroot/js) any more");
        var ui = m.Groups[1].Value.Split(',').Select(x => x.Trim().Trim('\'')).Where(x => x.Length > 0).ToArray();
        Assert.Equal(GitInventory.Trunks.OrderBy(x => x), ui.OrderBy(x => x));
    }

    [Fact]
    public void The_reply_reaches_the_ui_with_the_field_names_it_expects()
    {
        // The UI reads root / ok / error / branches / worktrees off this payload,
        // through the host's camelCase serializer.
        var opts = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
        var json = JsonSerializer.Serialize(new { repos = GitInventory.ReadAll(new[] { @"C:\nope\a" }) }, opts);
        using var doc = JsonDocument.Parse(json);
        var repo = doc.RootElement.GetProperty("repos")[0];
        Assert.Equal(@"C:\nope\a", repo.GetProperty("root").GetString());
        Assert.False(repo.GetProperty("ok").GetBoolean());
        Assert.NotNull(repo.GetProperty("error").GetString());
        Assert.Equal(JsonValueKind.Array, repo.GetProperty("branches").ValueKind);
        Assert.Equal(JsonValueKind.Array, repo.GetProperty("worktrees").ValueKind);
    }
}
