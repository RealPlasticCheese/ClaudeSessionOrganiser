using System.IO;

namespace SessionOrganiser;

/// <summary>
/// Forking a session by copying its files on disk — no CLI, no terminal, and the
/// fork's card appears as soon as the watcher sees the new .jsonl. Three pieces
/// move: the transcript itself, written under the new id with every occurrence of
/// the old id rewritten to the new one (a guid is unique in the text, so one
/// global replace fixes the per-record sessionId fields and any absolute paths
/// into the folders copied next); the sidecar folder <c>&lt;project&gt;\&lt;id&gt;\</c>
/// (subagents, tool results); and the session's temp workspace (scratchpad and
/// friends). The result resumes cleanly by its new id, verified against CLI
/// 2.1.251. The transcript is read with FileShare.ReadWrite so forking a session
/// that is still running doesn't collide with the CLI's open handle.
/// </summary>
public static class SessionForker
{
    /// <summary>
    /// Copy <paramref name="file"/> (session <paramref name="id"/>) into a new
    /// session <paramref name="newId"/> beside it, along with its sidecar folder
    /// and, when both are given, its temp workspace. Returns the new transcript's
    /// path, or null when nothing was written: an unsafe id, a fork by that id
    /// already on disk (never overwritten), or a read that failed. Best-effort
    /// after the transcript: a sidecar that couldn't be copied means a fork with
    /// less history around it, not a failure — the transcript comes first, so a
    /// card only ever appears for a fork whose conversation is complete.
    /// </summary>
    public static string? CopyFork(string file, string id, string newId, string? tempWorkspace = null, string? newTempWorkspace = null)
    {
        if (!SessionLocator.IsSafeId(id) || !SessionLocator.IsSafeId(newId)) return null;
        if (string.Equals(id, newId, StringComparison.OrdinalIgnoreCase)) return null;

        string target;
        try
        {
            var dir = Path.GetDirectoryName(file);
            if (string.IsNullOrEmpty(dir)) return null;
            target = Path.Combine(dir, newId + Path.GetExtension(file));
            if (File.Exists(target)) return null;

            string text;
            using (var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (var sr = new StreamReader(fs))
                text = sr.ReadToEnd();
            File.WriteAllText(target, text.Replace(id, newId, StringComparison.OrdinalIgnoreCase));

            var sidecar = Path.Combine(dir, id);
            if (Directory.Exists(sidecar))
                CopyTree(sidecar, Path.Combine(dir, newId));
        }
        catch (Exception ex)
        {
            Log.Warn("SessionForker.CopyFork", ex);
            return null;
        }

        try
        {
            if (tempWorkspace is not null && newTempWorkspace is not null && Directory.Exists(tempWorkspace))
                CopyTree(tempWorkspace, newTempWorkspace);
        }
        catch (Exception ex)
        {
            Log.Warn("SessionForker.CopyFork(temp)", ex);
            // The fork exists; it just has no scratchpad history.
        }
        return target;
    }

    /// <summary>Recursive folder copy; never overwrites an existing file.</summary>
    internal static void CopyTree(string from, string to)
    {
        Directory.CreateDirectory(to);
        foreach (var f in Directory.EnumerateFiles(from, "*", SearchOption.AllDirectories))
        {
            var dest = Path.Combine(to, Path.GetRelativePath(from, f));
            Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
            if (!File.Exists(dest)) File.Copy(f, dest);
        }
    }
}
