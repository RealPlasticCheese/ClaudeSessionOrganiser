using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace SessionOrganiser;

/// <summary>
/// "Find the PR for this branch": resolves a tree's <c>origin</c> remote to an
/// Azure DevOps organisation / project / repository and opens a console window
/// that queries for pull requests by <b>source branch across every status</b> —
/// a completed PR is found even after its branch was deleted, because the PR
/// record keeps the ref name it was raised from.
/// <para>
/// The query itself runs in the console through the <c>az</c> CLI rather than in
/// this process: the CLI already holds the user's DevOps login, the output (PR
/// ids, states, links) is exactly what the user asked to see, and a visible
/// window is its own error reporting — no az, not logged in, extension missing
/// all land as readable text with the repo's pull-request page as the fallback
/// link. Never throws; a finder window that failed to open is not worth crashing
/// the board over.
/// </para>
/// </summary>
public static partial class AzureDevOps
{
    /// <summary>One Azure DevOps remote, parsed. <see cref="OrgUrl"/> keeps the
    /// remote's own host style (dev.azure.com/org or org.visualstudio.com) so the
    /// links the console prints look like the ones the user already knows.</summary>
    internal sealed record Target(string OrgUrl, string Project, string Repo);

    /// <summary>
    /// Open the PR-finder console for a branch. <paramref name="repoRoot"/> is
    /// preferred over <paramref name="treePath"/> — a removed worktree's clone
    /// usually still exists, and the remote lives with the clone — and everything
    /// that can't be resolved becomes an explanation in the console instead of a
    /// failure. With no PR, the fallback order is: the branch itself (files view,
    /// when it still exists on the server and is not the repo's default branch —
    /// main's files view says nothing about the session's work), then
    /// <paramref name="commitSha"/> — the session's latest commit on the branch,
    /// which a sha addresses even after the branch is gone — then the repo's
    /// PR list.
    /// </summary>
    public static void OpenPrFinder(string? repoRoot, string? treePath, string branch, string? commitSha = null)
    {
        try
        {
            var dir = FirstExistingDir(repoRoot, treePath);
            var remote = dir is null ? null : OriginUrl(dir);
            var target = remote is null ? null : Parse(remote);
            var script = target is null ? ErrorScript(branch, dir, remote) : FinderScript(target, branch, commitSha);

            // The script deletes itself when its console is closed normally; a
            // console killed mid-way leaves it behind, so sweep the strays too.
            SweepOldScripts();
            var tmp = Path.Combine(Path.GetTempPath(), $"SessionOrganiser-findpr-{Guid.NewGuid():N}.ps1");
            File.WriteAllText(tmp, script, new UTF8Encoding(encoderShouldEmitUTF8Identifier: true));
            Process.Start(new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = $"-NoProfile -ExecutionPolicy Bypass -File \"{tmp}\"",
                UseShellExecute = true,
            });
        }
        catch (Exception ex)
        {
            Log.Warn("AzureDevOps.OpenPrFinder", ex);
            // Opening a diagnostics window is best-effort by definition.
        }
    }

    internal static string? FirstExistingDir(params string?[] candidates)
    {
        foreach (var c in candidates)
            if (!string.IsNullOrWhiteSpace(c) && Directory.Exists(c)) return c;
        return null;
    }

    /// <summary>The tree's <c>origin</c> URL (or its first remote, when origin
    /// isn't one), read straight from git's config file — same no-subprocess rule
    /// as <see cref="GitTrees"/>.</summary>
    internal static string? OriginUrl(string treeDir)
    {
        try
        {
            var config = ConfigPath(treeDir);
            if (config is null || !File.Exists(config)) return null;

            string? section = null, firstUrl = null;
            foreach (var raw in File.ReadLines(config))
            {
                var line = raw.Trim();
                if (line.StartsWith("[", StringComparison.Ordinal)) { section = line.ToLowerInvariant(); continue; }
                if (!line.StartsWith("url", StringComparison.OrdinalIgnoreCase)) continue;
                var eq = line.IndexOf('=');
                if (eq < 0) continue;
                var url = line.Substring(eq + 1).Trim();
                if (url.Length == 0) continue;
                if (section == "[remote \"origin\"]") return url;
                if (section != null && section.StartsWith("[remote ", StringComparison.Ordinal)) firstUrl ??= url;
            }
            return firstUrl;
        }
        catch (Exception ex) { Log.Warn("AzureDevOps.OriginUrl", ex); return null; }
    }

    /// <summary>Where the tree's shared git config lives: <c>.git/config</c> for a
    /// clone; for a linked worktree, follow the <c>.git</c> file's gitdir pointer
    /// and its <c>commondir</c> back to the clone's <c>.git</c> — remotes are
    /// shared state and live only there.</summary>
    internal static string? ConfigPath(string treeDir)
    {
        try
        {
            var dotGit = Path.Combine(treeDir, ".git");
            if (Directory.Exists(dotGit)) return Path.Combine(dotGit, "config");
            if (!File.Exists(dotGit)) return null;

            foreach (var raw in File.ReadLines(dotGit))
            {
                var line = raw.Trim();
                if (!line.StartsWith("gitdir:", StringComparison.OrdinalIgnoreCase)) continue;
                var gitDir = line.Substring("gitdir:".Length).Trim();
                if (gitDir.Length == 0) return null;
                if (!Path.IsPathRooted(gitDir)) gitDir = Path.GetFullPath(Path.Combine(treeDir, gitDir));

                var commonFile = Path.Combine(gitDir, "commondir");
                var common = File.Exists(commonFile) ? File.ReadAllText(commonFile).Trim() : "../..";
                if (!Path.IsPathRooted(common)) common = Path.GetFullPath(Path.Combine(gitDir, common));
                return Path.Combine(common, "config");
            }
        }
        catch (Exception ex) { Log.Warn("AzureDevOps.ConfigPath", ex); }
        return null;
    }

    /// <summary>An Azure DevOps remote in any of its three spellings — modern
    /// https (with or without a user@ prefix), SSH v3, and the legacy
    /// visualstudio.com host — or null for anything else (another git host, a file
    /// share…). Project and repo come back %-decoded: the remote URL escapes
    /// spaces, the az CLI wants them raw.</summary>
    internal static Target? Parse(string url)
    {
        var m = HttpsRemote.Match(url);
        if (m.Success)
            return new Target($"https://dev.azure.com/{m.Groups["org"].Value}",
                Uri.UnescapeDataString(m.Groups["proj"].Value), Uri.UnescapeDataString(m.Groups["repo"].Value));

        m = SshRemote.Match(url);
        if (m.Success)
            return new Target($"https://dev.azure.com/{m.Groups["org"].Value}",
                Uri.UnescapeDataString(m.Groups["proj"].Value), Uri.UnescapeDataString(m.Groups["repo"].Value));

        m = VisualStudioRemote.Match(url);
        if (m.Success)
            return new Target($"https://{m.Groups["org"].Value}.visualstudio.com",
                Uri.UnescapeDataString(m.Groups["proj"].Value), Uri.UnescapeDataString(m.Groups["repo"].Value));

        return null;
    }

    // A URL is not words, so its case is matched the same in every culture (in
    // Turkish, "_GIT" would otherwise not match "_git").
    [GeneratedRegex(@"dev\.azure\.com[:/](?<org>[^/@]+)/(?<proj>[^/]+)/_git/(?<repo>[^/]+?)(?:\.git)?/?$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex HttpsRemote { get; }

    [GeneratedRegex(@"ssh\.dev\.azure\.com[:/]v3/(?<org>[^/]+)/(?<proj>[^/]+)/(?<repo>[^/]+?)/?$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex SshRemote { get; }

    [GeneratedRegex(@"(?<org>[^./@]+)\.visualstudio\.com[:/](?:DefaultCollection/)?(?<proj>[^/]+)/_git/(?<repo>[^/]+?)(?:\.git)?/?$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex VisualStudioRemote { get; }

    /// <summary>A value on its way into a single-quoted PowerShell string.</summary>
    internal static string Ps(string s) => s.Replace("'", "''");

    /// <summary>
    /// The console script. Query by source branch with <c>--status all</c>, so
    /// active, completed and abandoned PRs all answer — the completed-and-branch-
    /// deleted case is the whole reason this exists. Every failure path prints why
    /// and falls back to the repo's PR-list page in the browser; a single hit
    /// opens straight in the browser too.
    /// </summary>
    internal static string FinderScript(Target t, string branch, string? commitSha)
    {
        var projEsc = Uri.EscapeDataString(t.Project);
        var repoEsc = Uri.EscapeDataString(t.Repo);
        var prBase = $"{t.OrgUrl}/{projEsc}/_git/{repoEsc}";
        // A sha is hex from the reflog, but it travelled through the UI — keep the
        // script safe against anything that isn't one.
        var sha = commitSha != null && CommitSha.IsMatch(commitSha) ? commitSha : "";

        return Template
            .Replace("__TITLE__", Ps($"Find PR — {branch}"))
            .Replace("__ORG__", Ps(t.OrgUrl))
            .Replace("__PROJ__", Ps(t.Project))
            .Replace("__REPO__", Ps(t.Repo))
            .Replace("__BRANCH__", Ps(branch))
            .Replace("__LISTURL__", Ps($"{prBase}/pullrequests?_a=all"))
            .Replace("__PRBASE__", Ps($"{prBase}/pullrequest/"))
            .Replace("__COMMITURL__", sha.Length == 0 ? "" : Ps($"{prBase}/commit/{sha}"))
            .Replace("__BRANCHURL__", Ps($"{prBase}?version=GB{Uri.EscapeDataString(branch)}"))
            .Replace("__SHA__", Ps(sha));
    }

    [GeneratedRegex("^[0-9a-fA-F]{7,64}$")]
    private static partial Regex CommitSha { get; }

    private const string Template = @"
$host.UI.RawUI.WindowTitle = '__TITLE__'
$org = '__ORG__'; $proj = '__PROJ__'; $repo = '__REPO__'; $branch = '__BRANCH__'
$listUrl = '__LISTURL__'
Write-Host ''
Write-Host ""Repository:    $repo   ($org / $proj)""
Write-Host ""Source branch: $branch""
Write-Host ''
$az = Get-Command az -ErrorAction SilentlyContinue
if (-not $az) {
    Write-Host 'The Azure CLI (az) is not installed, so the PR query cannot run here.' -ForegroundColor Yellow
    Write-Host 'Install it (winget install Microsoft.AzureCLI, then: az extension add --name azure-devops),'
    Write-Host 'or filter by the branch on the pull-request page (opening now):'
    Write-Host ""  $listUrl""
    Start-Process $listUrl
} else {
    Write-Host 'Querying Azure DevOps for pull requests with this source branch - any status,'
    Write-Host 'so a completed PR is found even after its branch was deleted...'
    Write-Host ''
    # stderr goes to its own file: az chats there (update notices, extension
    # warnings), and merging it into stdout corrupts the JSON we parse.
    $errFile = Join-Path $env:TEMP ('SessionOrganiser-findpr-' + [guid]::NewGuid().ToString('N') + '.err')
    $out = az repos pr list --organization $org --project $proj --repository $repo --source-branch $branch --status all --output json 2>$errFile
    $err = ''
    if (Test-Path $errFile) {
        # PowerShell wraps a native command's redirected stderr in ErrorRecord
        # dressing (At <file>…, + az repos…, ~~~, CategoryInfo…); peel it back to
        # the words az actually said.
        # …and the At-line wraps at console width before it's written, so its
        # position suffix can land on a fragment line of its own.
        $err = (@(Get-Content $errFile) |
            Where-Object { $_ -and $_ -notmatch '^(At |\s*[+~])' -and $_ -notmatch 'char:\d+\s*$' } |
            ForEach-Object { $_ -replace '^az : ','' }) -join [Environment]::NewLine
        Remove-Item $errFile -Force -ErrorAction SilentlyContinue
    }
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'The query failed:' -ForegroundColor Yellow
        if ($err.Trim()) { Write-Host ($err.Trim()) } else { Write-Host (($out | Out-String).Trim()) }
        Write-Host ''
        Write-Host 'Usual causes: not logged in (az login), or the DevOps extension is missing'
        Write-Host '(az extension add --name azure-devops).'
        Write-Host ''
        Write-Host 'Fallback - the pull-request page (opening now):'
        Write-Host ""  $listUrl""
        Start-Process $listUrl
    } else {
        if ($err.Trim()) {
            # Warnings only — the JSON on stdout is unaffected, so say what az
            # said and use the result anyway.
            Write-Host ($err.Trim()) -ForegroundColor DarkYellow
            Write-Host ''
        }
        # Joined before parsing (piping an array feeds ConvertFrom-Json one line
        # at a time), and belt-and-braces stripped of any warning line that some
        # az builds print to stdout. JSON content lines never start bare like that.
        $clean = @($out) | Where-Object { $_ -notmatch '^(WARNING|ERROR)[:\s]' }
        $prs = $null
        # Two steps on purpose: @(cmdlet-pipeline) counts OUTPUT OBJECTS, and
        # Windows PowerShell's ConvertFrom-Json emits a JSON array as one object —
        # an empty [] would count as one (empty) PR. Assigning first and wrapping
        # the variable flattens the array, so [] counts as zero.
        try { $parsed = ($clean -join [Environment]::NewLine) | ConvertFrom-Json; $prs = @($parsed) }
        catch {
            Write-Host 'The query returned something that is not JSON:' -ForegroundColor Yellow
            Write-Host (($out | Out-String).Trim())
            Write-Host ''
            Write-Host 'Fallback - the pull-request page (opening now):'
            Write-Host ""  $listUrl""
            Start-Process $listUrl
        }
        if ($null -ne $prs) {
            if ($prs.Count -eq 0) {
                Write-Host ""No pull request has '$branch' as its source branch (searched active, completed and abandoned)."" -ForegroundColor Yellow
                $opened = $false
                # The default branch is different: work committed straight to main
                # never had a PR by design, and main's files view says nothing
                # about this session's work - there the commit itself is the story.
                $defaultRef = ''
                try { $defaultRef = ""$((az repos show --organization $org --project $proj --repository $repo --query defaultBranch --output tsv 2>$null) | Select-Object -First 1)"".Trim() } catch { }
                $isDefault = ($defaultRef -eq ""refs/heads/$branch"")
                # First choice for a topic branch: the branch itself, when it still
                # exists on the server - a commit page offers no way to navigate to
                # its branch, the branch's files view does everything.
                $refsRaw = az repos ref list --organization $org --project $proj --repository $repo --filter ""heads/$branch"" --output json 2>$null
                $refHit = $false
                try {
                    $refs = ($refsRaw -join [Environment]::NewLine) | ConvertFrom-Json
                    # @(...) around the Where result too: under Windows PowerShell
                    # a single matching PSCustomObject has no .Count of its own.
                    $refHit = @(@($refs) | Where-Object { $_.name -eq ""refs/heads/$branch"" }).Count -gt 0
                } catch { }
                if ($refHit -and -not $isDefault) {
                    Write-Host ''
                    Write-Host 'The branch still exists on the server. Opening it instead:'
                    Write-Host '  __BRANCHURL__'
                    Start-Process '__BRANCHURL__'
                    $opened = $true
                }
                if (-not $opened -and '__SHA__') {
                    # The session's own latest commit on the branch, known by sha.
                    # Verified before opening: the reflog records the LOCAL sha, and
                    # a pull --rebase rewrites local commits (or the commit was
                    # simply never pushed) - the server then has no such id and its
                    # commit page falls over.
                    az devops invoke --organization $org --area git --resource commits --route-parameters project=$proj repositoryId=$repo commitId='__SHA__' --api-version '7.1' --output none 2>$null
                    if ($LASTEXITCODE -eq 0) {
                        Write-Host ''
                        if ($isDefault) { Write-Host ""'$branch' is the repository's default branch - opening the session's commit on it instead:"" }
                        else { Write-Host 'The branch is gone from the server; opening the session''s latest commit on it instead:' }
                        Write-Host ""  commit __SHA__""
                        Write-Host '  __COMMITURL__'
                        Start-Process '__COMMITURL__'
                        $opened = $true
                    } else {
                        Write-Host ''
                        Write-Host ""The session's latest local commit (__SHA__) is not on the server -""
                        Write-Host 'it was probably rewritten by a pull --rebase, or never pushed.'
                    }
                }
                if (-not $opened -and $refHit) {
                    # Default branch with no verifiable commit: the branch still
                    # beats the PR list.
                    Write-Host ''
                    Write-Host 'Opening the branch instead:'
                    Write-Host '  __BRANCHURL__'
                    Start-Process '__BRANCHURL__'
                    $opened = $true
                }
                if (-not $opened) {
                    Write-Host ''
                    Write-Host 'Neither the branch nor the commit exists on the server. Browse the pull-request list:'
                    Write-Host ""  $listUrl""
                    Start-Process $listUrl
                }
            } else {
                Write-Host (""Found {0} pull request(s):"" -f $prs.Count) -ForegroundColor Green
                Write-Host ''
                foreach ($pr in $prs) {
                    Write-Host (""  PR {0}  [{1}]  {2}"" -f $pr.pullRequestId, $pr.status, $pr.title)
                    Write-Host (""      __PRBASE__"" + $pr.pullRequestId)
                    Write-Host ''
                }
                if ($prs.Count -eq 1) {
                    Write-Host 'Opening it in the browser...'
                    Start-Process ('__PRBASE__' + $prs[0].pullRequestId)
                }
            }
        }
    }
}
Write-Host ''
Read-Host 'Press Enter to close this window' | Out-Null
Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
";

    /// <summary>Delete Find PR scripts from earlier sessions that outlived their
    /// console (killed before Enter). A day old is safely past any live one.</summary>
    private static void SweepOldScripts()
    {
        try
        {
            var cutoff = DateTime.UtcNow.AddDays(-1);
            foreach (var f in Directory.EnumerateFiles(Path.GetTempPath(), "SessionOrganiser-findpr-*.ps1"))
                if (File.GetLastWriteTimeUtc(f) < cutoff) File.Delete(f);
        }
        catch (Exception ex)
        {
            Log.Warn("AzureDevOps.SweepOldScripts", ex);
            // Best-effort housekeeping.
        }
    }

    /// <summary>The console for a branch whose remote can't be resolved — says
    /// which link of the chain broke instead of silently doing nothing.</summary>
    internal static string ErrorScript(string branch, string? dir, string? remote)
    {
        var reason = dir is null
            ? "The tree this branch was committed in is no longer on disk, so its git remote cannot be read."
            : remote is null
                ? $"No remote URL could be read from the git config of: {dir}"
                : $"The remote is not an Azure DevOps repository: {remote}";

        return $@"
$host.UI.RawUI.WindowTitle = '{Ps($"Find PR — {branch}")}'
Write-Host ''
Write-Host 'Cannot look up pull requests for branch ''{Ps(branch)}''.' -ForegroundColor Yellow
Write-Host '{Ps(reason)}'
Write-Host ''
Read-Host 'Press Enter to close this window' | Out-Null
Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
";
    }
}
