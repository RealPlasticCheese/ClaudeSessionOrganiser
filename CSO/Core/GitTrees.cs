using System.Collections.Concurrent;
using System.IO;

namespace SessionOrganiser;

/// <summary>
/// Works out which git tree each session was actually working in — the main clone,
/// or a linked worktree — from the working directories stamped on its records, and
/// remembers what it finds.
/// <para>
/// Two things make this harder than just asking git. First, the <c>gitBranch</c> on
/// a session's records is only as good as the folder the session started in: Claude
/// writes the literal "HEAD" when that folder isn't a repository at all, so a board
/// rooted at a folder <i>of</i> repositories gets no usable branch from the
/// transcript. The recorded <c>cwd</c> is the reliable signal, and it moves during a
/// session — one that spends its life three folders deep, or hops between three
/// worktrees, says so one record at a time.
/// </para>
/// <para>
/// Second, worktrees are disposable. Once <c>git worktree remove</c> has run there
/// is nothing left to interrogate, and the sessions that worked in it are still on
/// the board asking to be labelled. So whatever is resolved while a tree is alive is
/// written into the store (<see cref="WorktreeInfo"/>) and reused from then on. That
/// makes the store the memory, and this class the thing that keeps it fed.
/// </para>
/// <para>
/// Resolution reads git's plumbing files rather than shelling out: a main clone
/// keeps a <c>.git</c> directory whose <c>HEAD</c> names the branch, and a linked
/// worktree keeps a <c>.git</c> <i>file</i> pointing at
/// <c>…/.git/worktrees/&lt;name&gt;</c>, whose own <c>HEAD</c> names its branch and
/// whose <c>commondir</c> leads back to the repository. The same git directory's
/// <c>logs/HEAD</c> reflog dates every branch switch and every commit: the switches
/// say which branch each commit landed on, and a commit that landed inside a
/// session's activity in the tree is that session's claim on the branch. Commits
/// are the only claim a session gets to make — merely standing in the folder while
/// a branch was checked out says nothing, which in a shared clone is the difference
/// between one committer and six visitors.
/// That's a handful of small reads per distinct folder, which matters because the
/// board rescans on every file-watcher tick — running <c>git worktree list</c> per
/// repository on each of those would not do.
/// </para>
/// Never throws: anything it can't resolve simply goes unlabelled.
/// </summary>
public static class GitTrees
{
    /// <summary>How stale a tree's "last seen alive" stamp may get before it's worth
    /// rewriting the store for. Without a floor here the mere passage of time would
    /// dirty the store on every single scan.</summary>
    internal static readonly TimeSpan LiveStampMaxAge = TimeSpan.FromHours(1);

    /// <summary>A tree as resolved this scan. <see cref="Branch"/> is null when it
    /// couldn't be read and empty when the tree is on a detached HEAD — different
    /// answers, and the UI says so. <see cref="GitDir"/> is the tree's own git
    /// directory (where its HEAD reflog lives), null when the tree is gone or its
    /// .git pointer couldn't be followed.</summary>
    internal sealed record TreeRef(string Path, string? Branch, string? RepoRoot, bool IsWorktree, bool Live, string? GitDir = null);

    /// <summary>
    /// Fill in <see cref="SessionInfo.Trees"/> for every session in a scan, and fold
    /// anything newly learned into <paramref name="store"/>. Returns true when the
    /// store changed and is worth saving.
    /// </summary>
    public static bool Attach(IReadOnlyList<SessionInfo> sessions, OrganiserStore store)
    {
        var now = DateTime.UtcNow;
        var registry = CaseInsensitive(store.Worktrees);
        store.Worktrees = registry;

        // One resolution per distinct folder, not per session: a dozen sessions in
        // the same worktree ask the same question, and the answer involves the disk.
        // Rebuilt each scan on purpose — a branch can be switched under us, and this
        // is the only thing that notices.
        var byCwd = new Dictionary<string, TreeRef?>(StringComparer.OrdinalIgnoreCase);
        // One TreeAt per folder per scan: the cwds of a board share most of their
        // ancestors, and each walk up asked the disk about every one of them again.
        var treeAtMemo = new Dictionary<string, TreeRef?>(StringComparer.OrdinalIgnoreCase);
        foreach (var s in sessions)
            foreach (var cwd in s.CwdCounts.Keys)
                if (!byCwd.ContainsKey(cwd)) byCwd[cwd] = Resolve(cwd, registry, treeAtMemo);

        InferPrunedTrees(byCwd, registry);

        // Each tree's history — checkouts and commits from the reflog while it's
        // alive, merged with whatever the store witnessed before entries were
        // pruned or the tree removed. The checkouts place each commit on the
        // branch that was checked out when it landed; the commits are what a
        // session gets credited with.
        var histories = TreeHistories(byCwd, registry);

        // Fold every session into its trees before crediting any of them. What one
        // session may claim depends on what the others can prove they were doing at
        // the time (see Claims), so the whole scan's activity has to be known first.
        var folded = new List<(SessionInfo Session, Dictionary<string, SessionTree> ByTree,
            Dictionary<string, List<ActivitySpan>> SpansByTree)>(sessions.Count);
        foreach (var s in sessions)
        {
            // Several cwds routinely fold into one tree (the worktree root, a project
            // inside it, a folder inside that), and their record counts add up: what
            // orders the list is how much of the session happened in the tree, not
            // how many distinct folders it touched there. The activity spans pool
            // the same way, then merge — when the session was in the tree, whichever
            // corner of it the records name.
            var byTree = new Dictionary<string, SessionTree>(StringComparer.OrdinalIgnoreCase);
            var spansByTree = new Dictionary<string, List<ActivitySpan>>(StringComparer.OrdinalIgnoreCase);
            foreach (var (cwd, use) in s.CwdCounts)
            {
                if (!byCwd.TryGetValue(cwd, out var tref) || tref is null) continue;

                if (byTree.TryGetValue(tref.Path, out var already)) already.Records += use.Records;
                else byTree[tref.Path] = new SessionTree
                {
                    Path = tref.Path,
                    Name = LeafName(tref.Path),
                    RepoRoot = tref.RepoRoot,
                    IsWorktree = tref.IsWorktree,
                    Live = tref.Live,
                    Records = use.Records,
                };

                if (use.Spans.Count > 0)
                {
                    if (!spansByTree.TryGetValue(tref.Path, out var pool))
                        spansByTree[tref.Path] = pool = [];
                    pool.AddRange(use.Spans);
                }
            }

            foreach (var path in spansByTree.Keys.ToList())
                spansByTree[path] = MergeSpans(spansByTree[path]);

            folded.Add((s, byTree, spansByTree));
        }

        // Every session's activity in each tree, pooled — the evidence Claims weighs
        // a session's slack window against. Left unmerged: these are read only as
        // "did anybody's records cover this instant", and folding sessions together
        // would invent stretches nobody was actually working.
        var allSpans = new Dictionary<string, List<ActivitySpan>>(StringComparer.OrdinalIgnoreCase);
        foreach (var (_, _, spansByTree) in folded)
            foreach (var (path, spans) in spansByTree)
            {
                if (!allSpans.TryGetValue(path, out var pool))
                    allSpans[path] = pool = [];
                pool.AddRange(spans);
            }

        foreach (var (s, byTree, spansByTree) in folded)
        {
            // Credit each tree's commits to the session: a commit counts when it
            // landed inside one of the session's stretches of activity there —
            // spans, not a first-to-last window, so the idle days between two
            // visits credit nothing that happened in between.
            foreach (var t in byTree.Values)
            {
                if (!spansByTree.TryGetValue(t.Path, out var spans) ||
                    !histories.TryGetValue(t.Path, out var history)) continue;

                var everyone = allSpans.TryGetValue(t.Path, out var pooled) ? pooled : spans;

                if (history.Commits.Count > 0)
                {
                    foreach (var c in CommittedOn(history.Commits, spans, everyone))
                    {
                        t.CommittedBranches.Add(c.Branch);
                        if (!string.IsNullOrEmpty(c.Sha)) t.CommitShas[c.Branch] = c.Sha;
                        t.CommitDates[c.Branch] = c.AtUtc;
                    }
                }

                // Creating the branch — or cutting the worktree to hold it — is
                // judged exactly as a commit is, and for the same reason: it
                // happened while this session was working here. It is also the only
                // claim available before the first commit, which for a worktree
                // opened on a fresh ticket can be the whole first sitting.
                if (history.Creations.Count > 0)
                {
                    foreach (var c in CreatedOn(history.Creations, spans, everyone))
                        t.CreatedBranches.Add(c.Branch);
                }

                // Date every branch the card will show, from the tree's whole
                // creation history rather than this session's share of it: a branch
                // someone else cut and this session committed on still has an age,
                // and it's the same one either way. Ordering the list by it is the
                // point — a card naming six branches is naming them in the order
                // they were opened, which is the order the work happened in.
                foreach (var branch in t.CommittedBranches.Concat(t.CreatedBranches).Distinct(StringComparer.Ordinal))
                {
                    if (string.IsNullOrEmpty(branch)) continue;   // detached HEAD: no ref, no reflog
                    var at = EarliestCreation(history.Creations, branch, worktree: false)
                          ?? EarliestCreation(history.Creations, branch, worktree: true);
                    if (at is not null) t.BranchCreated[branch] = at.Value;
                }
            }

            // Worktrees first, then clones, each busiest first. A session working
            // from a folder of repositories reads across most of them — eight
            // clones, all on main — and by record count that noise can outrank the
            // one worktree the session was actually for. A linked worktree is a
            // deliberate act, made for a ticket and thrown away after, so its
            // presence is the answer to "what is this card working on" even when
            // more of the session's turns happened in the clone next door.
            s.Trees = byTree.Values
                .OrderByDescending(t => t.IsWorktree)
                .ThenByDescending(t => t.Records)
                .ThenBy(t => t.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }

        // Write down every tree this scan saw. Done once per tree rather than once
        // per folder that led to it, so the store isn't touched repeatedly for the
        // same answer.
        var dirty = false;
        var remembered = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var tref in byCwd.Values)
        {
            if (tref is null || !remembered.Add(tref.Path)) continue;
            histories.TryGetValue(tref.Path, out var history);
            dirty |= Remember(registry, tref, history, now);
        }
        return dirty;
    }

    /// <summary>A tree's dated history: every branch switch and every commit known
    /// for it, each oldest first. <see cref="ShaBackfilled"/> notes that the merge
    /// filled a sha into an already-stored commit event (one written before shas
    /// were kept) — the store instance was mutated in place, and the flag is what
    /// tells <see cref="Remember"/> the store is worth saving even though nothing
    /// was added.</summary>
    internal sealed record TreeHistory(List<CheckoutEvent> Checkouts, List<CommitEvent> Commits,
        List<CreationEvent> Creations, bool ShaBackfilled);

    /// <summary>
    /// The history of every tree this scan resolved, keyed by tree path: the live
    /// reflog merged with whatever the store already witnessed. The merge matters
    /// twice over — git prunes reflog entries after ~90 days, and a removed
    /// worktree takes its whole reflog with it, so the store keeps everything it
    /// has ever seen and the reflog only ever adds to that. A fresh commit's branch
    /// is resolved against the *merged* checkout timeline, so a commit whose
    /// preceding checkout was pruned before we ever ran can still be placed if the
    /// store remembers the switch.
    /// </summary>
    internal static Dictionary<string, TreeHistory> TreeHistories(
        Dictionary<string, TreeRef?> byCwd, Dictionary<string, WorktreeInfo> registry)
    {
        var histories = new Dictionary<string, TreeHistory>(StringComparer.OrdinalIgnoreCase);
        foreach (var t in byCwd.Values)
        {
            if (t is null || histories.ContainsKey(t.Path)) continue;
            registry.TryGetValue(t.Path, out var info);
            var fresh = t is { Live: true, GitDir: not null } ? ReadReflogCached(t.GitDir) : null;

            var checkouts = MergeCheckouts(info?.Checkouts, fresh?.Checkouts);

            var freshCommits = new List<CommitEvent>();
            foreach (var (at, sha) in fresh?.Commits ?? Enumerable.Empty<(DateTime, string)>())
            {
                // A tree that never switched has no checkout entries to date the
                // commit against; whatever branch it holds is the one everything
                // landed on. No answer at all means the commit can't be placed.
                var branch = checkouts.Count > 0 ? BranchAt(checkouts, at) : t.Branch;
                if (branch != null) freshCommits.Add(new CommitEvent { AtUtc = at, Branch = branch, Sha = sha });
            }
            var (commits, backfilled) = MergeCommits(info?.Commits, freshCommits);

            // Creations come from two places. The branch's own reflog names the
            // branch outright, and is asked about every branch this tree is known
            // to have held — the one it's on now, plus both ends of every switch it
            // ever made, so a branch created here and since switched away from
            // still counts. The tree's HEAD reflog contributes the bare line
            // `git worktree add` opens with, which dates the worktree itself and
            // takes whichever branch the tree held at that moment.
            var freshCreations = new List<CreationEvent>();
            if (t is { Live: true, GitDir: not null })
            {
                var branches = new HashSet<string>(StringComparer.Ordinal);
                if (!string.IsNullOrEmpty(t.Branch)) branches.Add(t.Branch!);
                foreach (var e in checkouts)
                {
                    if (!string.IsNullOrEmpty(e.From)) branches.Add(e.From);
                    if (!string.IsNullOrEmpty(e.To)) branches.Add(e.To);
                }
                freshCreations.AddRange(ReadBranchCreations(CommonGitDir(t.GitDir!), branches));

                foreach (var at in fresh?.TreeCreated ?? Enumerable.Empty<DateTime>())
                {
                    var branch = checkouts.Count > 0 ? BranchAt(checkouts, at) : t.Branch;
                    if (branch != null)
                        freshCreations.Add(new CreationEvent { AtUtc = at, Branch = branch, Worktree = true });
                }
            }
            var creations = MergeCreations(info?.Creations, freshCreations);

            histories[t.Path] = new TreeHistory(checkouts, commits, creations, backfilled);
        }
        return histories;
    }

    /// <summary>What a fresh read of a git directory's HEAD reflog yields: the
    /// branch switches, and the commits (time + sha, not yet placed on a branch —
    /// that needs the merged checkout timeline, which the caller owns).</summary>
    internal sealed record ReflogData(List<CheckoutEvent> Checkouts, List<(DateTime AtUtc, string Sha)> Commits,
        List<DateTime> TreeCreated);

    /// <summary>
    /// One pass over a git directory's HEAD reflog, oldest first. Two kinds of
    /// entry matter: <c>checkout: moving from A to B</c> (the tree changing what
    /// it's working on — the temporary detached checkouts a rebase or pull writes
    /// don't say "moving" and are internal machinery), and <c>commit…:</c> in its
    /// variants (plain, amend, initial, merge — all of them the tree's content
    /// actually changing). The commits a pull replays land as <c>pull</c> entries,
    /// not <c>commit</c>, so syncing doesn't read as authoring. A reflog that
    /// can't be read yields nothing, and the caller falls back to the tree's
    /// current branch.
    /// </summary>
    /// <summary>
    /// Reflog reads remembered by file identity (length + write stamp), across
    /// scans. A scan runs on every watcher tick and nothing in git has usually
    /// changed since the last one; the reflog is re-read only when it has grown
    /// or been rewritten. HEAD itself is not cached — it is tiny, and a branch
    /// switch must be noticed at once.
    /// </summary>
    private static readonly ConcurrentDictionary<string, (long Length, DateTime WriteUtc, ReflogData Data)>
        ReflogCache = new(StringComparer.OrdinalIgnoreCase);

    private static ReflogData ReadReflogCached(string gitDir)
    {
        var log = Path.Combine(gitDir, "logs", "HEAD");
        FileInfo fi;
        try { fi = new FileInfo(log); }
        catch (Exception ex) { Log.Warn("GitTrees.ReadReflogCached", ex); return ReadReflog(gitDir); }
        if (!fi.Exists) return ReadReflog(gitDir);
        if (ReflogCache.TryGetValue(log, out var hit) && hit.Length == fi.Length && hit.WriteUtc == fi.LastWriteTimeUtc)
            return hit.Data;
        var data = ReadReflog(gitDir);
        ReflogCache[log] = (fi.Length, fi.LastWriteTimeUtc, data);
        return data;
    }

    internal static ReflogData ReadReflog(string gitDir)
    {
        var checkouts = new List<CheckoutEvent>();
        var commits = new List<(DateTime AtUtc, string Sha)>();
        var created = new List<DateTime>();
        try
        {
            var log = Path.Combine(gitDir, "logs", "HEAD");
            if (!File.Exists(log)) return new ReflogData(checkouts, commits, created);

            foreach (var raw in File.ReadLines(log))
            {
                // <old-sha> <new-sha> <author> <epoch> <tz>\t<message>
                // The message — and its tab — are optional: `git worktree add`
                // opens the new tree's reflog with a bare line and nothing to say,
                // which is the only record that the worktree was ever created.
                var tab = raw.IndexOf('\t');
                var msg = tab < 0 ? "" : raw.Substring(tab + 1).Trim();

                const string checkoutPrefix = "checkout: moving from ";
                var isCheckout = msg.StartsWith(checkoutPrefix, StringComparison.Ordinal);
                var isCommit = msg.StartsWith("commit", StringComparison.Ordinal) &&
                               msg.Length > 6 && (msg[6] == ':' || msg[6] == ' ');
                // The header's old-sha is all zeros when the ref had no previous
                // value — it came into being at this moment. On a HEAD reflog that
                // means the tree itself was created; `git clone` writes the same
                // shape but says "clone: from …", and an initial commit says
                // "commit (initial):", so requiring silence keeps this to the one
                // event it's after.
                var isTreeCreation = msg.Length == 0;
                if (!isCheckout && !isCommit && !isTreeCreation) continue;

                // The author's name holds spaces; the epoch is always second-last.
                var header = (tab < 0 ? raw : raw.Substring(0, tab)).TrimEnd().Split(' ');
                if (header.Length < 2 || !long.TryParse(header[^2], out var epoch)) continue;
                var at = DateTimeOffset.FromUnixTimeSeconds(epoch).UtcDateTime;

                if (isTreeCreation)
                {
                    if (IsZeroSha(header[0])) created.Add(at);
                    continue;
                }

                if (isCommit)
                {
                    // The line's new-sha IS the commit — the durable address that
                    // still answers after the branch it landed on is deleted.
                    commits.Add((at, header.Length > 1 ? header[1] : ""));
                    continue;
                }

                // Branch names can't contain spaces, so the last " to " is the split.
                var rest = msg.Substring(checkoutPrefix.Length);
                var sep = rest.LastIndexOf(" to ", StringComparison.Ordinal);
                if (sep <= 0 || sep + 4 >= rest.Length) continue;

                checkouts.Add(new CheckoutEvent
                {
                    AtUtc = at,
                    From = BranchName(rest.Substring(0, sep)),
                    To = BranchName(rest.Substring(sep + 4)),
                });
            }
        }
        catch (Exception ex)
        {
            Log.Warn("GitTrees.ReadReflog", ex);
            // Half a reflog still dates whatever it covers.
        }
        checkouts.Sort((a, b) => a.AtUtc.CompareTo(b.AtUtc));
        commits.Sort();
        created.Sort();
        return new ReflogData(checkouts, commits, created);
    }

    /// <summary>Git's marker for "this ref had no previous value" — the all-zero
    /// old-sha column that opens every ref's reflog.</summary>
    internal static bool IsZeroSha(string s) => s.Length >= 7 && s.All(c => c == '0');

    /// <summary>
    /// When each of <paramref name="branches"/> was created, per the branch's own
    /// reflog (<c>logs/refs/heads/&lt;branch&gt;</c>, which lives in the repository's
    /// shared git directory and so is readable from any of its worktrees).
    /// <para>
    /// Only the first line is read, and only when it is a genuine creation: all-zero
    /// old sha and the <c>branch: Created from …</c> message git writes for
    /// <c>switch -c</c>, <c>checkout -b</c> and <c>worktree add -b</c>. Being strict
    /// here is what stops <c>main</c> being claimed — a clone opens main's reflog
    /// with <c>clone: from …</c>, and a long-lived main whose early entries have
    /// been pruned opens with whatever survived (a <c>pull</c>, typically), neither
    /// of which is a creation.
    /// </para>
    /// <para>
    /// <see cref="File.ReadLines(string)"/> is lazy, so this reads one buffer and
    /// stops however long the reflog is — main's runs to 40KB on a busy clone.
    /// </para>
    /// </summary>
    internal static List<CreationEvent> ReadBranchCreations(string commonGitDir, IEnumerable<string> branches)
    {
        var events = new List<CreationEvent>();
        foreach (var branch in branches)
        {
            if (string.IsNullOrEmpty(branch)) continue;          // detached: no ref, no reflog
            var log = BranchLogPath(commonGitDir, branch);
            if (log is null) continue;
            try
            {
                if (!File.Exists(log)) continue;
                // Same identity check as the HEAD reflog: a branch's own log only
                // changes when the branch moves, and its first line never does.
                var fi = new FileInfo(log);
                if (BranchLogCache.TryGetValue(log, out var hit) && hit.Length == fi.Length && hit.WriteUtc == fi.LastWriteTimeUtc)
                {
                    if (hit.Created is { } at) events.Add(new CreationEvent { AtUtc = at, Branch = branch, Worktree = false });
                    continue;
                }
                var created = ReadBranchCreation(log);
                BranchLogCache[log] = (fi.Length, fi.LastWriteTimeUtc, created);
                if (created is { } t) events.Add(new CreationEvent { AtUtc = t, Branch = branch, Worktree = false });
            }
            catch (Exception ex)
            {
                Log.Warn("GitTrees.ReadBranchCreations", ex);
                // An unreadable branch reflog costs this branch its creation date.
            }
        }
        return events;
    }

    private static readonly ConcurrentDictionary<string, (long Length, DateTime WriteUtc, DateTime? Created)>
        BranchLogCache = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>The creation instant a branch reflog opens with, or null when its
    /// first line isn't a "branch: Created from" record.</summary>
    internal static DateTime? ReadBranchCreation(string log)
    {
        foreach (var raw in File.ReadLines(log))
        {
            var tab = raw.IndexOf('\t');
            if (tab < 0) return null;
            var msg = raw.Substring(tab + 1).Trim();
            if (!msg.StartsWith("branch: Created from", StringComparison.Ordinal)) return null;

            var header = raw.Substring(0, tab).TrimEnd().Split(' ');
            if (header.Length < 2 || !IsZeroSha(header[0])) return null;
            if (!long.TryParse(header[^2], out var epoch)) return null;
            return DateTimeOffset.FromUnixTimeSeconds(epoch).UtcDateTime;   // the first line is the creation; the rest is history
        }
        return null;
    }

    /// <summary>
    /// Where a branch's reflog lives, or null if the name can't be trusted to build
    /// a path with. Branch names carry slashes (<c>feature/api-418-…</c>) and become
    /// nested folders under <c>logs/refs/heads</c>; a segment of "." or ".." would
    /// climb out of there, and a name is only ever as trustworthy as the reflog it
    /// was parsed from.
    /// </summary>
    internal static string? BranchLogPath(string commonGitDir, string branch)
    {
        var parts = branch.Split('/', '\\');
        foreach (var p in parts)
            if (p.Length == 0 || p == "." || p == "..") return null;
        return Path.Combine(new[] { commonGitDir, "logs", "refs", "heads" }.Concat(parts).ToArray());
    }

    /// <summary>The repository's shared git directory — where refs and their reflogs
    /// live. A worktree's own git directory points at it through
    /// <c>commondir</c>; a clone's git directory already is it.</summary>
    internal static string CommonGitDir(string gitDir)
    {
        try
        {
            var commonDir = Path.Combine(gitDir, "commondir");
            if (File.Exists(commonDir))
            {
                var rel = File.ReadAllText(commonDir).Trim();
                if (rel.Length > 0)
                    return Canon(Path.IsPathRooted(rel) ? rel : Path.Combine(gitDir, rel)) ?? gitDir;
            }
        }
        catch (Exception ex) { Log.Warn("GitTrees.CommonGitDir", ex); }
        return gitDir;
    }

    /// <summary>The branch a tree held at a moment, per its checkout timeline:
    /// before the earliest recorded switch it was on that switch's From, after any
    /// switch on its To. "" is a detached HEAD; callers treat it like any branch.</summary>
    internal static string BranchAt(List<CheckoutEvent> checkouts, DateTime at)
    {
        var branch = checkouts[0].From;
        foreach (var e in checkouts)
        {
            if (e.AtUtc > at) break;
            branch = e.To;
        }
        return branch;
    }

    /// <summary>A reflog checkout target as a branch name — or "" when it names a
    /// bare commit, which is what a detached checkout writes.</summary>
    internal static string BranchName(string s)
    {
        s = s.Trim();
        return s.Length >= 40 && s.All(Uri.IsHexDigit) ? "" : s;
    }

    /// <summary>Stored and freshly-read switches as one ascending timeline, the
    /// duplicates (everything the reflog still holds that we'd already written
    /// down) folded out by time-and-target.</summary>
    internal static List<CheckoutEvent> MergeCheckouts(List<CheckoutEvent>? stored, List<CheckoutEvent>? fresh)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var all = new List<CheckoutEvent>((stored?.Count ?? 0) + (fresh?.Count ?? 0));
        foreach (var e in (stored ?? Enumerable.Empty<CheckoutEvent>()).Concat(fresh ?? Enumerable.Empty<CheckoutEvent>()))
            if (e is not null && seen.Add($"{e.AtUtc.Ticks}|{e.To}")) all.Add(e);
        all.Sort((a, b) => a.AtUtc.CompareTo(b.AtUtc));
        return all;
    }

    /// <summary>Same fold for commits, keyed by time-and-branch. Stored events come
    /// first, so an event the reflog still holds keeps its stored instance — and
    /// when that instance predates sha-keeping, the fresh duplicate donates its
    /// sha (mutating the store in place; the flag says it happened).</summary>
    internal static (List<CommitEvent> Commits, bool ShaBackfilled) MergeCommits(List<CommitEvent>? stored, List<CommitEvent>? fresh)
    {
        // A commit is its sha. Time-and-branch is only the key for events stored
        // before shas were kept (Sha == ""), and even then two commits can share a
        // second — a scripted commit loop, a rebase replaying several — so a
        // sha-less stored event is backfilled only when exactly one fresh commit
        // matches its second; with several, they all stand as their own events.
        var all = new List<CommitEvent>((stored?.Count ?? 0) + (fresh?.Count ?? 0));
        var bySha = new Dictionary<string, CommitEvent>(StringComparer.OrdinalIgnoreCase);
        var shaless = new Dictionary<string, CommitEvent>(StringComparer.Ordinal);   // "ticks|branch" → stored event with no sha
        var backfilled = false;

        foreach (var e in stored ?? Enumerable.Empty<CommitEvent>())
        {
            if (e is null) continue;
            if (!string.IsNullOrEmpty(e.Sha))
            {
                if (!bySha.TryAdd(e.Sha, e)) continue;          // a duplicate already in the store
            }
            else if (!shaless.TryAdd($"{e.AtUtc.Ticks}|{e.Branch}", e)) continue;
            all.Add(e);
        }

        foreach (var group in (fresh ?? Enumerable.Empty<CommitEvent>()).Where(e => e is not null)
                     .GroupBy(e => $"{e.AtUtc.Ticks}|{e.Branch}"))
        {
            var candidates = group.Where(e => string.IsNullOrEmpty(e.Sha) || !bySha.ContainsKey(e.Sha)).ToList();
            if (candidates.Count == 0) continue;                // everything here already known by sha

            if (shaless.TryGetValue(group.Key, out var kept))
            {
                if (candidates.Count == 1 && !string.IsNullOrEmpty(candidates[0].Sha))
                {
                    kept.Sha = candidates[0].Sha;               // unambiguous: donate the sha
                    bySha[kept.Sha] = kept;
                    shaless.Remove(group.Key);
                    backfilled = true;
                    continue;
                }
                // Several fresh commits in this second: the stored sha-less one is
                // one of them but we can't tell which. Keep it, add the ones with
                // shas alongside, and drop any fresh sha-less duplicate of it.
                candidates = candidates.Where(c => !string.IsNullOrEmpty(c.Sha)).ToList();
            }

            foreach (var c in candidates)
            {
                if (!string.IsNullOrEmpty(c.Sha))
                {
                    if (!bySha.TryAdd(c.Sha, c)) continue;
                }
                else if (!shaless.TryAdd(group.Key, c)) continue;
                all.Add(c);
            }
        }
        all.Sort((a, b) => a.AtUtc.CompareTo(b.AtUtc));
        return (all, backfilled);
    }

    /// <summary>Same fold for creations, keyed by time-and-branch. A branch created
    /// once stays created: the reflog can only re-teach what the store already
    /// holds, never contradict it.</summary>
    internal static List<CreationEvent> MergeCreations(List<CreationEvent>? stored, List<CreationEvent>? fresh)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var all = new List<CreationEvent>((stored?.Count ?? 0) + (fresh?.Count ?? 0));
        foreach (var e in (stored ?? Enumerable.Empty<CreationEvent>()).Concat(fresh ?? Enumerable.Empty<CreationEvent>()))
            if (e is not null && seen.Add($"{e.AtUtc.Ticks}|{e.Branch}|{e.Worktree}")) all.Add(e);
        all.Sort((a, b) => a.AtUtc.CompareTo(b.AtUtc));
        return all;
    }

    /// <summary>One session-tree's pooled activity spans (several cwds' worth),
    /// sorted and folded so overlapping or near-touching stretches read as one.</summary>
    internal static List<ActivitySpan> MergeSpans(List<ActivitySpan> pool)
    {
        var gap = TimeSpan.FromMinutes(ActivitySpan.MergeGapMinutes);
        var sorted = pool.OrderBy(s => s.FirstUtc).ToList();
        var merged = new List<ActivitySpan>();
        foreach (var s in sorted)
        {
            if (merged.Count > 0 && s.FirstUtc - merged[^1].LastUtc <= gap)
            {
                if (s.LastUtc > merged[^1].LastUtc) merged[^1] = new ActivitySpan { FirstUtc = merged[^1].FirstUtc, LastUtc = s.LastUtc };
            }
            else merged.Add(new ActivitySpan { FirstUtc = s.FirstUtc, LastUtc = s.LastUtc });
        }
        return merged;
    }

    /// <summary>Grace either side of an activity span when asking whether a commit
    /// fell inside it. A commit is stamped when git finishes, which can be moments
    /// after the record that asked for it; a sparse session's span can be a single
    /// instant. Two minutes covers both — but only when nobody else can do better;
    /// see <see cref="Claims"/>.</summary>
    internal static readonly TimeSpan CommitSlack = TimeSpan.FromMinutes(2);

    /// <summary>Whether an event at <paramref name="at"/> in a tree belongs to the
    /// session whose activity there is <paramref name="spans"/>, given
    /// <paramref name="everyone"/> — every session's activity in that same tree.
    /// <para>
    /// Landing inside the session's own spans is the claim, and needs no argument.
    /// The slack window is the fallback for the case it was built for — a git
    /// command that finished just after the record that asked for it, or a session
    /// so sparse its span is a single instant — and it applies only when no session
    /// at all was demonstrably in the tree at that moment. That proviso is the whole
    /// point in a shared main clone: two minutes of grace is long enough to reach
    /// over a neighbouring session's <c>checkout -b</c> and claim its branch, and a
    /// session that merely read a file there two minutes earlier should lose that
    /// argument to the one whose turn was still open when the commit landed.
    /// </para>
    /// In a linked worktree — one session, one ticket — nothing else has spans to
    /// weigh, so the slack behaves exactly as it always did.
    /// </summary>
    internal static bool Claims(List<ActivitySpan> spans, List<ActivitySpan> everyone, DateTime at) =>
        Covers(spans, at, TimeSpan.Zero) ||
        (!Covers(everyone, at, TimeSpan.Zero) && Covers(spans, at, CommitSlack));

    /// <summary>Whether any span holds <paramref name="at"/>, stretched by
    /// <paramref name="slack"/> at both ends.</summary>
    internal static bool Covers(List<ActivitySpan> spans, DateTime at, TimeSpan slack)
    {
        foreach (var s in spans)
            if (at >= s.FirstUtc - slack && at <= s.LastUtc + slack) return true;
        return false;
    }

    /// <summary>
    /// The creations this session claims in a tree, one entry per branch. Same test
    /// as <see cref="CommittedOn"/>, via <see cref="Claims"/> — a worktree is
    /// usually created in the same breath as the first prompt about it, so the
    /// boundary needs the same give.
    /// </summary>
    internal static List<CreationEvent> CreatedOn(List<CreationEvent> creations,
        List<ActivitySpan> spans, List<ActivitySpan> everyone)
    {
        var result = new List<CreationEvent>();
        for (var i = creations.Count - 1; i >= 0; i--)   // ascending; newest claim leads
        {
            var c = creations[i];
            if (result.Any(x => x.Branch == c.Branch)) continue;
            if (Claims(spans, everyone, c.AtUtc)) result.Add(c);
        }
        return result;
    }

    /// <summary>
    /// The earliest creation event of one kind for a branch, or null when the
    /// history holds none. Asked for the branch's own reflog first and only then
    /// for a <c>worktree add</c>: cutting a tree to hold a branch that already
    /// existed doesn't date the branch, so it may only answer for a branch nothing
    /// else can date. Earliest rather than latest because a branch name reused
    /// after a delete is, as far as this list is concerned, the same branch — and
    /// the older date is the one that matches the work the card records.
    /// </summary>
    internal static DateTime? EarliestCreation(List<CreationEvent> creations, string branch, bool worktree)
    {
        DateTime? best = null;
        foreach (var c in creations)
            if (c.Worktree == worktree &&
                string.Equals(c.Branch, branch, StringComparison.Ordinal) &&
                (best is null || c.AtUtc < best)) best = c.AtUtc;
        return best;
    }

    /// <summary>
    /// The session's commits in a tree, one per branch — the latest commit event it
    /// <see cref="Claims"/> on each branch, newest branch first. The event carries
    /// the sha, which is what "open this commit" needs when the branch never had a
    /// PR. Time-overlap is the attribution — the reflog doesn't say which of two
    /// exactly-concurrent sessions ran the commit, but their spans separate them in
    /// practice.
    /// </summary>
    internal static List<CommitEvent> CommittedOn(List<CommitEvent> commits,
        List<ActivitySpan> spans, List<ActivitySpan> everyone)
    {
        var result = new List<CommitEvent>();
        for (var i = commits.Count - 1; i >= 0; i--)   // commits are ascending; newest claim leads
        {
            var c = commits[i];
            if (result.Any(x => x.Branch == c.Branch)) continue;
            if (Claims(spans, everyone, c.AtUtc)) result.Add(c);
        }
        return result;
    }

    /// <summary>
    /// Give the folders that resolved to nothing a second chance, on the strength of
    /// their siblings.
    /// <para>
    /// A worktree that was pruned before this ever ran leaves no trace on disk and
    /// nothing in the registry, so <see cref="Resolve"/> can only shrug — which
    /// would leave the sessions that did the work looking like they did it nowhere.
    /// But worktrees are made in batches, in a folder kept for the purpose, and the
    /// live ones name that folder: given six worktrees in <c>…\_wt</c>, a missing
    /// <c>…\_wt\old-search</c> that a session spent two hundred turns in was one too.
    /// </para>
    /// <para>
    /// It's an inference, so it claims only what the path itself says: the tree's
    /// name, that it was a worktree, and that it's gone. The branch stays unknown —
    /// unknowable, in fact, which is exactly why the registry exists for every
    /// worktree seen from here on.
    /// </para>
    /// </summary>
    internal static void InferPrunedTrees(Dictionary<string, TreeRef?> byCwd, Dictionary<string, WorktreeInfo> registry)
    {
        // Folders known to hold worktrees: the parent of every worktree this scan
        // resolved, plus every one the registry remembers.
        var parents = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var t in byCwd.Values)
            if (t is { IsWorktree: true } && Canon(Path.GetDirectoryName(t.Path)) is string p) parents.Add(p);
        foreach (var (key, info) in registry)
            if (info.IsWorktree && Canon(Path.GetDirectoryName(key)) is string p) parents.Add(p);
        if (parents.Count == 0) return;

        foreach (var cwd in byCwd.Keys.ToList())
        {
            if (byCwd[cwd] != null) continue;
            var full = Canon(cwd);
            if (full is null) continue;

            // Walk up to the folder that sits directly inside a known worktree
            // parent; that's the tree root the session was working in.
            for (var dir = full; !string.IsNullOrEmpty(dir); dir = Path.GetDirectoryName(dir))
            {
                var above = Canon(Path.GetDirectoryName(dir));
                if (above is null || !parents.Contains(above)) continue;
                if (Directory.Exists(dir)) break;   // still there and not a tree — nothing to infer
                byCwd[cwd] = new TreeRef(dir!, Branch: null, RepoRoot: null, IsWorktree: true, Live: false);
                break;
            }
        }
    }

    /// <summary>
    /// The tree a recorded working directory belongs to, or null when it belongs to
    /// none (a folder outside every repository — the board's own root usually is one).
    /// </summary>
    internal static TreeRef? Resolve(string cwd, Dictionary<string, WorktreeInfo> registry, Dictionary<string, TreeRef?> treeAtMemo)
    {
        var full = Canon(cwd);
        if (full is null) return null;

        // The disk is the authority while the folder is still there, so it goes
        // first: a worktree added underneath a repository we already know about must
        // read as that worktree, not as the repository above it.
        TreeRef? walked = null;
        for (var dir = full; !string.IsNullOrEmpty(dir); dir = Path.GetDirectoryName(dir))
        {
            if (!treeAtMemo.TryGetValue(dir!, out walked)) treeAtMemo[dir!] = walked = TreeAt(dir!);
            if (walked != null) break;
        }

        // What we remember wins only when it's more specific than what the walk
        // found, which is exactly the pruned-worktree case: the tree itself is gone,
        // so the walk sails past it and lands on whatever sits above — or on nothing
        // at all, when the worktrees live outside every repository.
        var known = LongestKnownAncestor(registry, full);
        if (known != null && (walked is null || known.Length > walked.Path.Length))
        {
            var info = registry[known];
            if (!treeAtMemo.TryGetValue(known, out var knownTree)) treeAtMemo[known] = knownTree = TreeAt(known);
            return knownTree ?? new TreeRef(
                known, NullIfEmpty(info.Branch), NullIfEmpty(info.RepoRoot), info.IsWorktree, Live: false);
        }
        return walked;
    }

    /// <summary>
    /// Read <paramref name="dir"/> as a tree root, or null if it isn't one. A
    /// <c>.git</c> directory means the main clone; a <c>.git</c> file means a linked
    /// worktree and points at where its real git directory lives.
    /// </summary>
    internal static TreeRef? TreeAt(string dir)
    {
        try
        {
            var dotGit = Path.Combine(dir, ".git");
            if (Directory.Exists(dotGit))
                return new TreeRef(dir, ReadBranch(dotGit), dir, IsWorktree: false, Live: true, GitDir: dotGit);

            if (File.Exists(dotGit))
            {
                var gitDir = ReadGitDirPointer(dotGit, dir);
                return gitDir is null
                    ? new TreeRef(dir, null, null, IsWorktree: true, Live: true)
                    : new TreeRef(dir, ReadBranch(gitDir), RepoRootOf(gitDir), IsWorktree: true, Live: true, GitDir: gitDir);
            }
        }
        catch (Exception ex)
        {
            Log.Warn("GitTrees.TreeAt", ex);
            // An unreadable folder is one we can't label; that's all.
        }
        return null;
    }

    /// <summary>The branch a git directory's HEAD names: the branch name, "" for a
    /// detached HEAD (HEAD holding a bare commit), or null if HEAD can't be read.
    /// </summary>
    internal static string? ReadBranch(string gitDir)
    {
        try
        {
            var head = Path.Combine(gitDir, "HEAD");
            if (!File.Exists(head)) return null;
            var line = File.ReadAllText(head).Trim();
            const string prefix = "ref: refs/heads/";
            return line.StartsWith(prefix, StringComparison.Ordinal)
                ? line.Substring(prefix.Length).Trim()
                : "";
        }
        catch (Exception ex) { Log.Warn("GitTrees.ReadBranch", ex); return null; }
    }

    /// <summary>Follow a worktree's <c>.git</c> file to the git directory it names —
    /// <c>gitdir: …/.git/worktrees/&lt;name&gt;</c>, absolute or relative to the
    /// worktree itself.</summary>
    internal static string? ReadGitDirPointer(string dotGitFile, string treeDir)
    {
        try
        {
            const string prefix = "gitdir:";
            foreach (var raw in File.ReadLines(dotGitFile))
            {
                var line = raw.Trim();
                if (!line.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) continue;
                var target = line.Substring(prefix.Length).Trim();
                if (target.Length == 0) return null;
                return Canon(Path.IsPathRooted(target) ? target : Path.Combine(treeDir, target));
            }
        }
        catch (Exception ex)
        {
            Log.Warn("GitTrees.ReadGitDirPointer", ex);
            // A .git file we can't follow leaves the worktree unlabelled, not broken.
        }
        return null;
    }

    /// <summary>
    /// The main clone a worktree's git directory belongs to. <c>commondir</c> points
    /// at the repository's shared <c>.git</c>, whose parent is the clone; failing
    /// that, <c>.git/worktrees/&lt;name&gt;</c> is two levels below the same place.
    /// Null when neither shape holds (a bare or separate-git-dir repository), which
    /// costs nothing but the repository label.
    /// </summary>
    internal static string? RepoRootOf(string gitDir)
    {
        try
        {
            string? common = null;
            var commonDir = Path.Combine(gitDir, "commondir");
            if (File.Exists(commonDir))
            {
                var rel = File.ReadAllText(commonDir).Trim();
                if (rel.Length > 0)
                    common = Canon(Path.IsPathRooted(rel) ? rel : Path.Combine(gitDir, rel));
            }
            common ??= Canon(Path.GetDirectoryName(Path.GetDirectoryName(gitDir)));
            if (common is null) return null;
            if (!string.Equals(LeafName(common), ".git", StringComparison.OrdinalIgnoreCase)) return null;
            return Canon(Path.GetDirectoryName(common));
        }
        catch (Exception ex) { Log.Warn("GitTrees.RepoRootOf", ex); return null; }
    }

    /// <summary>
    /// Record what we now know about a tree, and say whether that changed anything.
    /// A tree that's gone keeps the last branch it was seen on — losing the label
    /// along with the folder is the whole failure this is here to prevent.
    /// </summary>
    internal static bool Remember(Dictionary<string, WorktreeInfo> registry, TreeRef t,
        TreeHistory? history, DateTime now)
    {
        if (!registry.TryGetValue(t.Path, out var info))
        {
            registry[t.Path] = new WorktreeInfo
            {
                RepoRoot = t.RepoRoot ?? "",
                Branch = t.Branch ?? "",
                IsWorktree = t.IsWorktree,
                FirstSeenUtc = now,
                LastSeenLiveUtc = t.Live ? now : null,
                Checkouts = history?.Checkouts ?? [],
                Commits = history?.Commits ?? [],
                Creations = history?.Creations ?? [],
            };
            return true;
        }

        // Only a live tree teaches us anything. A dead one is being described *from*
        // this record, so writing back over it would just erase what it holds.
        if (!t.Live) return false;

        var changed = false;

        // The merged timelines contain everything already stored (the merge started
        // from it), so growth is the whole test for "did the reflog teach us more".
        if (history != null && history.Checkouts.Count > (info.Checkouts?.Count ?? 0))
        {
            info.Checkouts = history.Checkouts;
            changed = true;
        }
        if (history != null && history.Commits.Count > (info.Commits?.Count ?? 0))
        {
            info.Commits = history.Commits;
            changed = true;
        }
        if (history != null && history.Creations.Count > (info.Creations?.Count ?? 0))
        {
            info.Creations = history.Creations;
            changed = true;
        }
        // A sha backfilled into an already-stored event mutated the store in place
        // without growing anything — still worth a save, or it's re-learned (and
        // re-lost) every restart until something else dirties the store.
        if (history is { ShaBackfilled: true }) changed = true;
        if (t.Branch != null && !string.Equals(info.Branch, t.Branch, StringComparison.Ordinal))
        {
            info.Branch = t.Branch;
            changed = true;
        }
        if (!string.IsNullOrEmpty(t.RepoRoot) &&
            !string.Equals(info.RepoRoot, t.RepoRoot, StringComparison.OrdinalIgnoreCase))
        {
            info.RepoRoot = t.RepoRoot!;
            changed = true;
        }
        if (info.IsWorktree != t.IsWorktree)
        {
            info.IsWorktree = t.IsWorktree;
            changed = true;
        }
        if (info.LastSeenLiveUtc is null || now - info.LastSeenLiveUtc.Value > LiveStampMaxAge)
        {
            info.LastSeenLiveUtc = now;
            changed = true;
        }
        return changed;
    }

    /// <summary>
    /// The longest registry key that is <paramref name="path"/> or contains it. Keys
    /// are tree roots, so the longest match is the innermost tree — a worktree beats
    /// the repository it was cut from.
    /// </summary>
    internal static string? LongestKnownAncestor(Dictionary<string, WorktreeInfo> registry, string path)
    {
        string? best = null;
        foreach (var key in registry.Keys)
        {
            if (key.Length == 0) continue;
            if (!IsSameOrUnder(path, key)) continue;
            if (best is null || key.Length > best.Length) best = key;
        }
        return best;
    }

    /// <summary>Whether <paramref name="path"/> is <paramref name="ancestor"/> or
    /// sits inside it. Compared on the separator boundary, so <c>…\_wt\api-41</c>
    /// can't claim <c>…\_wt\api-412</c>.</summary>
    internal static bool IsSameOrUnder(string path, string ancestor)
    {
        if (string.Equals(path, ancestor, StringComparison.OrdinalIgnoreCase)) return true;
        if (path.Length <= ancestor.Length) return false;
        if (!path.StartsWith(ancestor, StringComparison.OrdinalIgnoreCase)) return false;
        var next = path[ancestor.Length];
        return next == Path.DirectorySeparatorChar || next == Path.AltDirectorySeparatorChar;
    }

    /// <summary>
    /// The store's registry as a case-insensitive dictionary. It comes back from JSON
    /// with the default comparer whatever we declared, and Windows paths differing
    /// only in case are the same folder — <c>c:\build</c> and <c>C:\build</c> both
    /// turn up in the transcripts.
    /// </summary>
    internal static Dictionary<string, WorktreeInfo> CaseInsensitive(Dictionary<string, WorktreeInfo>? source)
    {
        if (source is not null && ReferenceEquals(source.Comparer, StringComparer.OrdinalIgnoreCase))
            return source;

        var copy = new Dictionary<string, WorktreeInfo>(StringComparer.OrdinalIgnoreCase);
        if (source is null) return copy;
        foreach (var (key, value) in source)
        {
            var k = Canon(key);
            if (k is null || value is null) continue;
            // Two keys differing only in case are one folder. Keep whichever was
            // seen first; it's the one carrying the older FirstSeenUtc.
            if (!copy.TryGetValue(k, out var kept) || value.FirstSeenUtc < kept.FirstSeenUtc)
                copy[k] = value;
        }
        return copy;
    }

    /// <summary>An absolute path with no trailing separator, or null if it isn't a
    /// usable path. Trailing separators would make two spellings of one folder look
    /// like two folders.</summary>
    internal static string? Canon(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        try
        {
            var full = Path.GetFullPath(path.Trim());
            if (full.Length > 3) full = full.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            return full.Length == 0 ? null : full;
        }
        catch { return null; }
    }

    /// <summary>The last segment of a path — the folder name that labels the card.
    /// Falls back to the whole path for a bare drive root.</summary>
    internal static string LeafName(string path)
    {
        var name = Path.GetFileName(path);
        return string.IsNullOrEmpty(name) ? path : name;
    }

    private static string? NullIfEmpty(string? s) => string.IsNullOrEmpty(s) ? null : s;
}
