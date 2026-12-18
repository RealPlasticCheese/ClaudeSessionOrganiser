using System.Diagnostics;
using System.Text.Json;

namespace SessionOrganiser;

/// <summary>One session a running Claude Code process holds, as its process file
/// says. <paramref name="Status"/> is Claude Code's own word for it: <c>busy</c>
/// while Claude is working, <c>idle</c> once its turn is done, <c>waiting</c>
/// while Claude is stopped mid-turn until you answer something (a permission
/// prompt, a question, a dialog). Anything else is passed on as it is; the board
/// puts it with <c>waiting</c>, so an open session never drops out of sight.
/// <paramref name="SinceUtc"/> is when that status was set (ISO 8601), when the
/// file says. <paramref name="WaitingFor"/> is what a <c>waiting</c> session is
/// waiting on, in Claude Code's words (<c>permission prompt</c> is the one seen
/// so far), when the file says.</summary>
public sealed record LiveSession(string Id, string Status, string? SinceUtc, string? WaitingFor = null);

/// <summary>
/// Which sessions are running right now, read from the folder Claude Code keeps
/// one small file in per running process (<c>~/.claude/sessions/&lt;pid&gt;.json</c>):
/// the session it holds, and whether Claude is working in it or waiting for you.
/// That is the answer the board wants — the transcript can't give it: its stamps
/// stand still through a long tool call, and say nothing about whether the
/// session is still open.
/// <para>
/// The folder is Claude Code's own and undocumented, so everything here is
/// lenient: a file that doesn't parse is skipped, a missing folder is no
/// sessions, and an unknown status goes through untouched (the board shows it
/// as needing you). A process that crashed leaves its file behind, so each file's process
/// must still be running — and, since Windows reuses process ids, be the same
/// process, which the file's <c>procStart</c> (the process's start time as a
/// FILETIME) settles.
/// </para>
/// </summary>
public sealed class LiveSessions
{
    /// <summary>
    /// The folder Claude Code writes its process files to: <c>CSO_LIVE_SESSIONS_DIR</c>
    /// when set (the test driver points it at an empty scratch folder, so a
    /// scratch board never shows the sessions running on this machine), else
    /// <c>sessions</c> under Claude Code's config folder — <c>CLAUDE_CONFIG_DIR</c>
    /// when set, else <c>~/.claude</c>.
    /// </summary>
    public static string DefaultDirectory
    {
        get
        {
            var env = Environment.GetEnvironmentVariable("CSO_LIVE_SESSIONS_DIR");
            if (!string.IsNullOrWhiteSpace(env)) return env.Trim();
            var config = Environment.GetEnvironmentVariable("CLAUDE_CONFIG_DIR");
            if (string.IsNullOrWhiteSpace(config))
                config = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".claude");
            return Path.Combine(config.Trim(), "sessions");
        }
    }

    /// <summary>How far a process's start time may sit from the file's
    /// <c>procStart</c> and still be the same process. A reused id belongs to a
    /// process started after the first one ended, which is far more than this.</summary>
    private static readonly long ProcStartTolerance = TimeSpan.FromSeconds(1).Ticks;

    /// <summary>What one process file says.</summary>
    internal sealed record ProcessFile(int Pid, string SessionId, string Status, long? ProcStart, long? StatusUpdatedMs, string? WaitingFor = null);

    private readonly Func<int, long?, bool> _isRunning;

    // The last good reading of each file. Claude Code rewrites a file every time
    // its status changes, and a read that lands mid-write fails; falling back to
    // the previous reading keeps the card's icon from blinking out for a moment.
    private readonly Dictionary<string, ProcessFile> _lastGood = new(StringComparer.OrdinalIgnoreCase);

    /// <param name="isRunning">Whether the process with this id (and, when the file
    /// gives one, this start time) is running. The real process table by default;
    /// tests answer it themselves.</param>
    public LiveSessions(Func<int, long?, bool>? isRunning = null) => _isRunning = isRunning ?? ProcessIsRunning;

    /// <summary>
    /// The sessions running now, one per session id, in id order. Two processes
    /// on one session (it was resumed twice) read as the one that matters most
    /// (see <see cref="Rank"/>): needs you, then busy, then idle; the newer status
    /// between two the same. Never throws. Not safe to call from two threads at
    /// once — the host calls it from one read at a time.
    /// </summary>
    public List<LiveSession> Read(string directory)
    {
        var byId = new Dictionary<string, (LiveSession Live, long Since)>(StringComparer.OrdinalIgnoreCase);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        try
        {
            if (!Directory.Exists(directory)) { _lastGood.Clear(); return []; }
            foreach (var path in Directory.EnumerateFiles(directory, "*.json"))
            {
                seen.Add(path);
                var file = TryReadFile(path);
                if (file is null)
                {
                    if (!_lastGood.TryGetValue(path, out file)) continue;
                }
                else _lastGood[path] = file;

                if (!_isRunning(file.Pid, file.ProcStart)) continue;

                var since = file.StatusUpdatedMs ?? 0;
                var live = new LiveSession(file.SessionId, file.Status,
                    file.StatusUpdatedMs is { } ms ? DateTimeOffset.FromUnixTimeMilliseconds(ms).UtcDateTime.ToString("o") : null,
                    file.WaitingFor);
                if (byId.TryGetValue(file.SessionId, out var had))
                {
                    var hadRank = Rank(had.Live.Status);
                    var isRank = Rank(live.Status);
                    if (hadRank > isRank) continue;
                    if (hadRank == isRank && had.Since >= since) continue;
                }
                byId[file.SessionId] = (live, since);
            }
        }
        catch (Exception ex)
        {
            Log.Warn("LiveSessions.Read", ex);
        }
        // A file that has gone takes its fallback with it.
        foreach (var gone in _lastGood.Keys.Where(k => !seen.Contains(k)).ToList()) _lastGood.Remove(gone);
        return byId.Values.Select(v => v.Live).OrderBy(l => l.Id, StringComparer.Ordinal).ToList();
    }

    /// <summary>How much a status matters when two processes hold one session.
    /// Anything that isn't <c>busy</c> or <c>idle</c> ranks highest, the way the
    /// board reads it: <c>waiting</c> means Claude can't go on until you answer,
    /// and a status this reader doesn't know may mean the same — either way the
    /// card should say so rather than wear a spinner.</summary>
    internal static int Rank(string status) => status switch
    {
        "idle" => 0,
        "busy" => 1,
        _ => 2,
    };

    /// <summary>One process file, or null when it can't be read or isn't the shape
    /// expected: a process id, a session id and a status are the least it must say.</summary>
    internal static ProcessFile? TryReadFile(string path)
    {
        try
        {
            // Shared every way: Claude Code may be rewriting or deleting it as we read.
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var doc = JsonDocument.Parse(stream);
            return Parse(doc.RootElement);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            return null;
        }
    }

    internal static ProcessFile? Parse(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object) return null;
        if (Long(root, "pid") is not { } pid || pid <= 0 || pid > int.MaxValue) return null;
        if (Text(root, "sessionId") is not { Length: > 0 } id) return null;
        if (Text(root, "status") is not { Length: > 0 } status) return null;
        // A process id is only this machine's to look up when Claude Code says it
        // is a Windows one. WSL's Claude writes "linux:…" ids into its own config
        // folder, but one set up to share this folder must not be read as ours.
        if (Text(root, "pidDomain") is { Length: > 0 } domain && !domain.StartsWith("win32:", StringComparison.OrdinalIgnoreCase)) return null;
        var waitingFor = Text(root, "waitingFor")?.Trim();
        return new ProcessFile((int)pid, id, status.Trim().ToLowerInvariant(), Long(root, "procStart"), Long(root, "statusUpdatedAt"),
            string.IsNullOrEmpty(waitingFor) ? null : waitingFor);
    }

    // Numbers arrive either way: procStart is a FILETIME, too big for a JavaScript
    // number, so Claude Code writes it as a string; the rest are plain numbers.
    private static long? Long(JsonElement o, string name)
    {
        if (!o.TryGetProperty(name, out var v)) return null;
        if (v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var n)) return n;
        if (v.ValueKind == JsonValueKind.Number && v.TryGetDouble(out var d) && d is >= long.MinValue and <= long.MaxValue) return (long)d;
        if (v.ValueKind == JsonValueKind.String && long.TryParse(v.GetString(), out var s)) return s;
        return null;
    }

    private static string? Text(JsonElement o, string name) =>
        o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    /// <summary>
    /// Whether <paramref name="pid"/> is running and, when <paramref name="procStart"/>
    /// is given, started then. A process this user can't query (one run elevated)
    /// is taken as running: its id is live, and there is no way to say more.
    /// </summary>
    internal static bool ProcessIsRunning(int pid, long? procStart)
    {
        Process p;
        try { p = Process.GetProcessById(pid); }
        catch (ArgumentException) { return false; }         // no such process
        catch (InvalidOperationException) { return false; }
        using (p)
        {
            try
            {
                if (p.HasExited) return false;
                if (procStart is not { } want) return true;
                var started = p.StartTime.ToUniversalTime().ToFileTimeUtc();
                return Math.Abs(started - want) <= ProcStartTolerance;
            }
            catch (InvalidOperationException) { return false; } // exited between the two calls
            catch (Exception) { return true; }                  // access denied: running, and that's all we can tell
        }
    }
}
