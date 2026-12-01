using System.Text;

namespace SessionOrganiser.Tests.Fixtures;

/// <summary>
/// Writes the git plumbing files <c>GitTrees</c> reads (<c>.git</c> dir or file,
/// <c>HEAD</c>, <c>config</c>, <c>logs/HEAD</c>, <c>logs/refs/heads/*</c>,
/// <c>commondir</c>) without invoking the git binary.
/// </summary>
public static class FakeGitRepo
{
    private static readonly UTF8Encoding Utf8 = new(false);

    private static void W(string path, string text)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, text, Utf8);
    }

    private static void Append(string path, string text)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.AppendAllText(path, text, Utf8);
    }

    public const string Zero = "0000000000000000000000000000000000000000";
    public static string Sha(int n) => n.ToString("x").PadLeft(40, 'a');

    /// <summary>A clone with <paramref name="branch"/> checked out and an empty reflog.</summary>
    public static string Clone(string path, string branch = "main", string remoteUrl = "https://dev.azure.com/org/proj/_git/repo")
    {
        W(Path.Combine(path, ".git", "HEAD"), $"ref: refs/heads/{branch}\n");
        W(Path.Combine(path, ".git", "config"),
            "[core]\n\trepositoryformatversion = 0\n[remote \"origin\"]\n\turl = " + remoteUrl + "\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n");
        W(Path.Combine(path, ".git", "logs", "HEAD"), "");
        return path;
    }

    /// <summary>A linked worktree of <paramref name="clonePath"/>: the <c>.git</c>
    /// *file* pointing at the worktree gitdir, which holds its own HEAD, reflog and
    /// <c>commondir</c>.</summary>
    public static string Worktree(string clonePath, string wtPath, string name, string branch, long epoch)
    {
        var gitDir = Path.Combine(clonePath, ".git", "worktrees", name);
        W(Path.Combine(wtPath, ".git"), $"gitdir: {gitDir}\n");
        W(Path.Combine(gitDir, "HEAD"), $"ref: refs/heads/{branch}\n");
        W(Path.Combine(gitDir, "commondir"), "../..\n");
        W(Path.Combine(gitDir, "gitdir"), Path.Combine(wtPath, ".git") + "\n");
        // `git worktree add` writes the first reflog line with no tab and no message.
        W(Path.Combine(gitDir, "logs", "HEAD"), $"{Zero} {Sha(1)} Tester <t@x> {epoch} +0000\n");
        return wtPath;
    }

    private static string Line(string from, string to, long epoch, string message) =>
        $"{from} {to} Tester <t@x> {epoch} +0000\t{message}\n";

    /// <summary>Reflog file for a tree: the clone's <c>.git/logs/HEAD</c>, or the
    /// worktree gitdir's.</summary>
    public static string ReflogPath(string treePath)
    {
        var dotGit = Path.Combine(treePath, ".git");
        if (Directory.Exists(dotGit)) return Path.Combine(dotGit, "logs", "HEAD");
        var text = File.ReadAllText(dotGit).Trim();
        var gitDir = text.Substring("gitdir:".Length).Trim();
        return Path.Combine(gitDir, "logs", "HEAD");
    }

    public static void Checkout(string treePath, string from, string to, long epoch, string sha1, string sha2)
        => Append(ReflogPath(treePath), Line(sha1, sha2, epoch, $"checkout: moving from {from} to {to}"));

    public static void Commit(string treePath, string fromSha, string sha, long epoch, string kind = "", string subject = "work")
        => Append(ReflogPath(treePath), Line(fromSha, sha, epoch, $"commit{kind}: {subject}"));

    public static void Pull(string treePath, string fromSha, string sha, long epoch)
        => Append(ReflogPath(treePath), Line(fromSha, sha, epoch, "pull: Fast-forward"));

    /// <summary>The branch's own reflog, whose first line records its creation.</summary>
    public static void BranchCreated(string clonePath, string branch, string sha, long epoch, string from = "main")
        => W(Path.Combine(clonePath, ".git", "logs", "refs", "heads", branch),
            Line(Zero, sha, epoch, $"branch: Created from {from}"));

    public static long Epoch(DateTime utc) => new DateTimeOffset(utc, TimeSpan.Zero).ToUnixTimeSeconds();
}
