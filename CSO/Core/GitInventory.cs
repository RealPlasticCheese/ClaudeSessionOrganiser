using System.Diagnostics;
using System.IO;
using System.Text;

namespace SessionOrganiser;

/// <summary>
/// What a clone <em>currently</em> holds, asked of git itself: the local branches
/// that still exist, and the worktrees still attached.
/// </summary>
/// <remarks>
/// <para>
/// This is the one place in the app that runs <c>git</c>. Everything else —
/// <see cref="GitTrees"/> and the whole branch-claim story behind a card — is read
/// straight off disk from reflogs, which is fast, needs no git on the PATH, and
/// works on a worktree that has since been removed. It has one weakness, and it is
/// the reason this class exists: <b>a reflog outlives what it describes</b>. Delete
/// a branch and its <c>logs/refs/heads/…</c> entry goes, but the tree's own HEAD
/// reflog still records every commit that ever landed on it — so the board goes on
/// naming a branch that no clone has held for months.
/// </para>
/// <para>
/// That is history, and it is worth keeping: it is what lets a card say what its
/// session did. But a <i>cleanup</i> list needs the opposite — what is still there
/// to delete — so the branches report can ask for this inventory and drop the rows
/// git no longer recognises. Two questions, two sources; neither replaces the other.
/// </para>
/// <para>
/// Two of the three commands here only list. The third, <see cref="Delete"/>, is
/// the branches report's delete button, and it is the only thing in this app that
/// changes a repository — so every guard it could want is in one place, below,
/// and the UI's own guards sit on top of these rather than instead of them.
/// </para>
/// </remarks>
public static class GitInventory
{
    /// <summary>One clone's answer. <see cref="Ok"/> false means git could not be
    /// asked at all (not installed, not a repository, timed out) — which is not the
    /// same as "the branch is gone", so the UI keeps such rows rather than judging
    /// them on an answer it never got.</summary>
    public sealed class RepoInventory
    {
        public string Root { get; set; } = "";
        public bool Ok { get; set; }
        public string? Error { get; set; }

        /// <summary>Local branch names, exactly as <c>refs/heads/…</c> spells them.</summary>
        public List<string> Branches { get; set; } = [];

        /// <summary>Every tree git lists for this repository — the main clone first,
        /// then each linked worktree.</summary>
        public List<WorktreeRef> Worktrees { get; set; } = [];
    }

    /// <summary>One tree git currently knows about, and what it has checked out.
    /// The branch matters as much as the path: git refuses to delete a branch that
    /// is checked out somewhere, so this is what lets the UI say "remove that
    /// worktree first" instead of offering a button that can only fail.</summary>
    public sealed class WorktreeRef
    {
        public string Path { get; set; } = "";

        /// <summary>The branch checked out there, bare. Empty for a detached HEAD.</summary>
        public string Branch { get; set; } = "";
    }

    /// <summary>How long one git call is given before it is abandoned. Generous for
    /// two commands that only read refs, and short enough that a repository on a
    /// sleeping network drive can't hold the reply up.</summary>
    private const int TimeoutMs = 15_000;

    /// <summary>The most clones one request may ask about, so a board with a
    /// pathological store can't turn one click into hundreds of processes.</summary>
    public const int MaxRoots = 64;

    /// <summary>
    /// Ask git about each root, in order, skipping anything that isn't a fully
    /// qualified existing directory — the paths arrive over the bridge, and while
    /// they originate in the host's own scan, nothing downstream should depend on
    /// that. Duplicates (case-insensitively) are asked once.
    /// </summary>
    public static List<RepoInventory> ReadAll(IEnumerable<string?> roots)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var results = new List<RepoInventory>();
        foreach (var raw in roots)
        {
            if (results.Count >= MaxRoots) break;
            var root = (raw ?? "").Trim();
            if (root.Length == 0 || !seen.Add(root)) continue;
            results.Add(Read(root));
        }
        return results;
    }

    /// <summary>One clone. Never throws: every failure comes back as
    /// <see cref="RepoInventory.Ok"/> false with a line the UI can show.</summary>
    public static RepoInventory Read(string root)
    {
        var inv = new RepoInventory { Root = root };
        try
        {
            if (!Path.IsPathFullyQualified(root) || !Directory.Exists(root))
            {
                inv.Error = "not a folder on this machine";
                return inv;
            }

            // for-each-ref rather than `git branch`: no column formatting, no "* "
            // marker on the checked-out branch, and no pager to fight.
            var refs = Run(root, "for-each-ref", "--format=%(refname:short)", "refs/heads");
            if (!refs.Ok) { inv.Error = refs.ErrLine; return inv; }
            foreach (var line in Lines(refs.Out)) inv.Branches.Add(line);

            // The porcelain form is the stable one: a "worktree <path>" line opens
            // each record — the main clone is the first — and a "branch <ref>" line
            // inside it names what that tree has checked out. A detached tree says
            // "detached" instead and keeps an empty branch.
            var trees = Run(root, "worktree", "list", "--porcelain");
            if (!trees.Ok) { inv.Error = trees.ErrLine; return inv; }
            WorktreeRef? open = null;
            foreach (var line in Lines(trees.Out))
            {
                if (line.StartsWith("worktree ", StringComparison.Ordinal))
                {
                    open = new WorktreeRef { Path = line["worktree ".Length..].Trim() };
                    inv.Worktrees.Add(open);
                }
                else if (open != null && line.StartsWith("branch ", StringComparison.Ordinal))
                {
                    var r = line["branch ".Length..].Trim();
                    open.Branch = r.StartsWith("refs/heads/", StringComparison.Ordinal) ? r["refs/heads/".Length..] : r;
                }
            }

            inv.Ok = true;
        }
        catch (Exception ex)
        {
            inv.Ok = false;
            inv.Error = ex.Message;
        }
        return inv;
    }

    private static IEnumerable<string> Lines(string s) =>
        s.Split('\n').Select(l => l.TrimEnd('\r')).Where(l => l.Length > 0);

    // ---- deleting ----

    /// <summary>The branch names this app will not delete, whoever asks and however
    /// the UI is feeling. The board's own list is checked against this one by a test,
    /// so the two can't drift: the UI's copy exists to grey the button out, and this
    /// one exists because a guard that only lives in the caller isn't a guard.</summary>
    public static readonly string[] Trunks = ["main", "master", "develop", "trunk", "release"];

    public static bool IsTrunk(string? branch) =>
        Trunks.Contains((branch ?? "").Trim(), StringComparer.OrdinalIgnoreCase);

    /// <summary>What one delete did. <see cref="Command"/> is the exact command line
    /// that ran (or would have), because the UI shows it both in the confirmation
    /// and in the result — a destructive action should never leave you wondering
    /// what was actually run.</summary>
    public sealed class DeleteResult
    {
        public bool Ok { get; set; }
        public string Kind { get; set; } = "";     // "branch" or "worktree"
        public string Root { get; set; } = "";
        public string Branch { get; set; } = "";
        public string Path { get; set; } = "";
        public string Command { get; set; } = "";
        public string? Error { get; set; }

        /// <summary>This attempt already carried the force flag.</summary>
        public bool Forced { get; set; }

        /// <summary>The refusal is one that forcing would get past — an unmerged
        /// branch, a worktree with changes in it. The UI turns this into a second,
        /// informed confirmation rather than a flag anyone flips blind. False for
        /// every other failure, so "it didn't work" never becomes "try harder".</summary>
        public bool CanForce { get; set; }

        /// <summary>What forcing would cost, in git's own words: the whole of its
        /// refusal, and for a worktree the list of files that would go with it.
        /// Shown in that second confirmation.</summary>
        public string Detail { get; set; } = "";
    }

    /// <summary>
    /// Delete a branch (<c>kind</c> "branch") or remove a linked worktree
    /// (<c>kind</c> "worktree"). Never throws, never forces, and never runs a shell:
    /// the arguments go to git as a list, so a path with a space or a quote in it is
    /// one argument rather than something for a parser to reinterpret.
    /// </summary>
    /// <remarks>
    /// The guards here are the last ones before the destructive call, and they do
    /// not assume the UI ran its own. <c>--force</c> is deliberately absent from
    /// both commands: git refuses an unmerged branch and a dirty worktree, and its
    /// refusal is information, not an obstacle to route around. The copy-a-script
    /// button is where someone who means <c>--force</c> goes.
    /// </remarks>
    public static DeleteResult Delete(string? kind, string? root, string? branch, string? path, bool force = false)
    {
        var res = new DeleteResult
        {
            Kind = (kind ?? "").Trim(),
            Root = (root ?? "").Trim(),
            Branch = (branch ?? "").Trim(),
            Path = (path ?? "").Trim(),
            Forced = force,
        };
        try
        {
            if (!Path_IsFolder(res.Root)) return Fail(res, "the clone is not a folder on this machine");

            if (res.Kind == "branch")
            {
                if (res.Branch.Length == 0) return Fail(res, "no branch named");
                // A leading dash would be read as an option rather than a name, and
                // ArgumentList passes it through verbatim. Refuse it outright.
                if (res.Branch.StartsWith("-", StringComparison.Ordinal)) return Fail(res, "a branch name may not start with '-'");
                if (res.Branch.Any(char.IsControl)) return Fail(res, "the branch name holds a control character");
                if (IsTrunk(res.Branch)) return Fail(res, $"'{res.Branch}' is a trunk branch — this app will not delete it");
                // -d, not -D: git refuses a branch whose commits aren't merged
                // anywhere, and that refusal is the whole point — it is the only
                // warning you get that work is about to go. -D happens only when
                // the caller comes back having been told.
                var bflag = force ? "-D" : "-d";
                res.Command = $"git -C \"{res.Root}\" branch {bflag} \"{res.Branch}\"";
                var br = Run(res.Root, "branch", bflag, res.Branch);
                if (!br.Ok)
                {
                    Fail(res, br.ErrLine);
                    if (!force && br.Err.Contains("not fully merged", StringComparison.OrdinalIgnoreCase))
                    {
                        res.CanForce = true;
                        res.Detail = br.Err;
                    }
                    return res;
                }
                res.Ok = true;
                return res;
            }

            if (res.Kind == "worktree")
            {
                if (!Path_IsFolder(res.Path)) return Fail(res, "the worktree is not a folder on this machine");
                // Removing the clone itself is not a thing git will do, and asking
                // reads as a bug on our side rather than a request.
                if (SamePath(res.Path, res.Root)) return Fail(res, "that is the clone itself, not a linked worktree");
                res.Command = force
                    ? $"git -C \"{res.Root}\" worktree remove --force \"{res.Path}\""
                    : $"git -C \"{res.Root}\" worktree remove \"{res.Path}\"";
                var wt = force
                    ? Run(res.Root, "worktree", "remove", "--force", res.Path)
                    : Run(res.Root, "worktree", "remove", res.Path);
                if (!wt.Ok)
                {
                    Fail(res, wt.ErrLine);
                    // Only a refusal about the tree's contents is forceable, and only
                    // once we can say what would be lost — which means asking git,
                    // not paraphrasing it.
                    if (!force && (wt.Err.Contains("contains modified or untracked files", StringComparison.OrdinalIgnoreCase)
                                   || wt.Err.Contains("is dirty", StringComparison.OrdinalIgnoreCase)))
                    {
                        res.CanForce = true;
                        res.Detail = DirtyListing(res.Path);
                    }
                    return res;
                }
                res.Ok = true;
                return res;
            }

            return Fail(res, "unknown kind '" + res.Kind + "'");
        }
        catch (Exception ex)
        {
            return Fail(res, ex.Message);
        }
    }

    /// <summary>The most files a "you are about to lose these" list will show —
    /// enough to recognise the folder, short of pasting a build output into a
    /// dialog.</summary>
    private const int DirtyListMax = 40;

    /// <summary>What is actually in a worktree that git won't remove, as
    /// <c>git status --porcelain</c> tells it: one <c>XY path</c> line per file,
    /// <c>??</c> for untracked. Best-effort — if this can't be read the second
    /// confirmation simply has less to say, and still names the folder.</summary>
    private static string DirtyListing(string treePath)
    {
        var st = Run(treePath, "status", "--porcelain");
        if (!st.Ok) return "";
        var lines = Lines(st.Out).ToList();
        if (lines.Count == 0) return "";
        var shown = lines.Take(DirtyListMax).ToList();
        var extra = lines.Count - shown.Count;
        return string.Join("\n", shown) + (extra > 0 ? $"\n… and {extra} more" : "");
    }

    private static DeleteResult Fail(DeleteResult r, string why) { r.Ok = false; r.Error = why; return r; }
    private static bool Path_IsFolder(string p) => p.Length > 0 && Path.IsPathFullyQualified(p) && Directory.Exists(p);
    private static bool SamePath(string a, string b) =>
        string.Equals(a.Replace('\\', '/').TrimEnd('/'), b.Replace('\\', '/').TrimEnd('/'), StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Run git in <paramref name="dir"/> and hand back stdout. Arguments go through
    /// <see cref="ProcessStartInfo.ArgumentList"/>, so a path with a space or a
    /// quote in it is passed as one argument rather than re-parsed by a shell, and
    /// no shell is involved at all.
    /// </summary>
    /// <summary>One git call. <see cref="ErrLine"/> is the first line of stderr —
    /// what a UI shows — while <see cref="Err"/> keeps the whole of it, because
    /// git's advice about how to get past a refusal is usually on the second
    /// line.</summary>
    private sealed record RunResult(bool Ok, string Out, string Err, string ErrLine);

    private static RunResult Run(string dir, params string[] args)
    {
        var psi = new ProcessStartInfo("git")
        {
            WorkingDirectory = dir,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        // -C first, so git is rooted at the folder even if the working directory
        // somehow isn't honoured; then the caller's own arguments.
        psi.ArgumentList.Add("-C");
        psi.ArgumentList.Add(dir);
        foreach (var a in args) psi.ArgumentList.Add(a);

        Process? p;
        try { p = Process.Start(psi); }
        catch (Exception ex) { return new RunResult(false, "", "", "git could not be run — " + ex.Message); }
        if (p == null) return new RunResult(false, "", "", "git could not be run");

        using (p)
        {
            // Read both pipes before waiting: a process that fills one of them while
            // we block on Wait would deadlock.
            var outTask = p.StandardOutput.ReadToEndAsync();
            var errTask = p.StandardError.ReadToEndAsync();
            if (!p.WaitForExit(TimeoutMs))
            {
                try { p.Kill(entireProcessTree: true); } catch { /* already gone */ }
                return new RunResult(false, "", "", "git did not answer within " + (TimeoutMs / 1000) + "s");
            }
            var stdout = outTask.GetAwaiter().GetResult();
            var stderr = (errTask.GetAwaiter().GetResult() ?? "").Trim();
            if (p.ExitCode != 0)
                return new RunResult(false, stdout, stderr,
                                     FirstLine(stderr) is { Length: > 0 } f ? f : "git exited " + p.ExitCode);
            return new RunResult(true, stdout, stderr, "");
        }
    }

    private static string FirstLine(string s)
    {
        var i = s.IndexOfAny(['\r', '\n']);
        return (i < 0 ? s : s[..i]).Trim();
    }
}
