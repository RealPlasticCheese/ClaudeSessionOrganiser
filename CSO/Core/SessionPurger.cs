using System.IO;

namespace SessionOrganiser;

/// <summary>
/// The maintenance panel's purge: send the files of hidden sessions that nobody has
/// touched for a while to the Recycle Bin. Claude Code prunes transcripts itself
/// after <c>cleanupPeriodDays</c> (30 by default); someone who sets that out of
/// reach so nothing is lost uses this instead, and only what they hid here goes.
/// <para>
/// The board picks the sessions and confirms them with the person; this checks
/// each again against what the host knows, because the board's picture can be a
/// moment old. A session is purged only while its card is hidden (not flagged
/// deleted, not a non-Claude item), its transcript is in a watched folder and was
/// last written more than the given number of days ago, and no Claude Code process
/// holds it. Anything else is skipped with the reason in words.
/// </para>
/// <para>
/// What goes, per session: the transcript first, alone — if it won't go, nothing
/// else is touched, so a session is never left half-purged with its conversation
/// still there — then, best-effort, the folders Claude Code keeps for it: the
/// sidecar beside the transcript (subagents, tool results), <c>file-history\&lt;id&gt;</c>
/// and <c>session-env\&lt;id&gt;</c> under the <c>.claude</c> folder, and its temp
/// workspace (the scratchpad). A side folder that won't go is reported as a
/// leftover; the session still counts as purged, because its conversation is gone.
/// </para>
/// <para>
/// The card is the board's business: it decides which purged cards to keep. This
/// never writes organiser.json.
/// </para>
/// </summary>
public static class SessionPurger
{
    /// <summary>The flags of a card the purge looks at, copied off the store on the
    /// thread that owns it so the purge itself can run on the pool.</summary>
    public readonly record struct CardFlags(bool Hidden, bool Deleted, bool NonClaude);

    /// <summary>One session to purge: its id, its transcript, and the side folders
    /// that exist for it.</summary>
    public sealed record Target(string Id, string Transcript, IReadOnlyList<string> SideFolders);

    /// <summary>
    /// Which of <paramref name="ids"/> may be purged, and why each of the others may
    /// not. <paramref name="cards"/> is the host's store by id, <paramref name="live"/>
    /// the ids a running Claude Code process holds, <paramref name="claudeDirectory"/>
    /// the <c>.claude</c> folder (the parent of <c>projects</c>), and
    /// <paramref name="tempRoot"/> where the temp workspaces live (<c>%TEMP%</c> when null).
    /// </summary>
    public static (List<Target> Targets, List<PurgeSkipped> Skipped) Plan(
        IEnumerable<string?> ids, int olderThanDays, IReadOnlyDictionary<string, CardFlags> cards,
        SessionLocator locator, IReadOnlySet<string> live, string claudeDirectory, DateTime nowUtc, string? tempRoot = null)
    {
        var targets = new List<Target>();
        var skipped = new List<PurgeSkipped>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var cutoff = nowUtc - TimeSpan.FromDays(Math.Max(olderThanDays, 1));

        foreach (var raw in ids)
        {
            var id = raw ?? "";
            if (!SessionLocator.IsSafeId(id)) { skipped.Add(new(id, "not a session id")); continue; }
            if (!seen.Add(id)) continue;
            if (!cards.TryGetValue(id, out var card) || !card.Hidden) { skipped.Add(new(id, "not hidden any more")); continue; }
            if (card.Deleted) { skipped.Add(new(id, "flagged deleted, so it is not in the Hidden view")); continue; }
            if (card.NonClaude) { skipped.Add(new(id, "a non-Claude item, which has no transcript")); continue; }
            if (live.Contains(id)) { skipped.Add(new(id, "open in Claude Code right now")); continue; }

            var transcript = locator.Resolve(id);
            if (transcript is null) { skipped.Add(new(id, "its transcript is not in any watched folder")); continue; }

            DateTime written;
            try { written = File.GetLastWriteTimeUtc(transcript); }
            catch (Exception ex)
            {
                Log.Warn("SessionPurger.Plan", ex);
                skipped.Add(new(id, "its transcript could not be read"));
                continue;
            }
            if (written > cutoff)
            {
                skipped.Add(new(id, $"its transcript changed in the last {olderThanDays} days"));
                continue;
            }

            targets.Add(new Target(id, transcript, SideFoldersOf(id, transcript, locator, claudeDirectory, tempRoot)));
        }
        return (targets, skipped);
    }

    /// <summary>The folders Claude Code keeps for session <paramref name="id"/> that
    /// exist now. See the class summary for the list.</summary>
    public static List<string> SideFoldersOf(string id, string transcript, SessionLocator locator, string claudeDirectory, string? tempRoot = null)
    {
        var candidates = new List<string?>
        {
            Path.Combine(Path.GetDirectoryName(transcript) ?? "", id),
            string.IsNullOrEmpty(claudeDirectory) ? null : Path.Combine(claudeDirectory, "file-history", id),
            string.IsNullOrEmpty(claudeDirectory) ? null : Path.Combine(claudeDirectory, "session-env", id),
            locator.TempWorkspaceIn(locator.ProjectOf(transcript), id, tempRoot),
        };
        var found = new List<string>();
        foreach (var dir in candidates)
        {
            try { if (dir is not null && Directory.Exists(dir)) found.Add(dir); }
            catch (Exception ex) { Log.Warn("SessionPurger.SideFoldersOf", ex); }
        }
        return found;
    }

    /// <summary>
    /// Send each target's files to the Recycle Bin through <paramref name="recycle"/>
    /// (the paths to remove → null on success, else why not) and say what happened.
    /// <paramref name="skipped"/> is <see cref="Plan"/>'s, carried into the answer.
    /// </summary>
    public static PurgeSessionsPayload Execute(int olderThanDays, IEnumerable<Target> targets, IEnumerable<PurgeSkipped> skipped,
        Func<IReadOnlyList<string>, string?> recycle)
    {
        var purged = new List<string>();
        var notDone = skipped.ToList();
        var leftovers = new List<string>();

        foreach (var t in targets)
        {
            var error = Recycle(recycle, [t.Transcript]);
            if (error is not null || File.Exists(t.Transcript))
            {
                notDone.Add(new(t.Id, "the transcript did not go to the Recycle Bin: " + (error ?? "it is still there")));
                continue;
            }
            purged.Add(t.Id);

            var sides = t.SideFolders.Where(Directory.Exists).ToList();
            if (sides.Count == 0) continue;
            var sideError = Recycle(recycle, sides);
            if (sideError is not null) Log.Warn("SessionPurger.Execute", null, $"{t.Id}: {sideError}");
            leftovers.AddRange(sides.Where(Directory.Exists));
        }
        return new PurgeSessionsPayload(olderThanDays, purged, notDone, leftovers);
    }

    private static string? Recycle(Func<IReadOnlyList<string>, string?> recycle, IReadOnlyList<string> paths)
    {
        try { return recycle(paths); }
        catch (Exception ex)
        {
            Log.Warn("SessionPurger.Recycle", ex);
            return ex.Message;
        }
    }
}
