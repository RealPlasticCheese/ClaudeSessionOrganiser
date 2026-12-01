using System.IO;

namespace SessionOrganiser;

/// <summary>
/// A rolling diagnostic log for the failures the app deliberately swallows.
/// "Degrade, don't throw" is the right policy for a tool that sits beside
/// Claude's files, but forty silent catch blocks meant a rename that didn't
/// take, a reflog that couldn't be read or a save that failed left no trace
/// anywhere. Each of those now writes one line here.
/// <para>
/// One file per day under <c>&lt;store folder&gt;\logs</c>, kept for seven days.
/// Thread-safe, never throws, and rate-limited per (area, message) so a failure
/// that repeats on every watcher tick costs one line per half minute rather than
/// a disk full of them. Stack traces only for exception types that aren't the
/// expected I/O kind — those are the ones somebody will need to look into.
/// </para>
/// </summary>
public static class Log
{
    /// <summary>Where the files go: <c>&lt;store folder&gt;\logs</c>. The app sets
    /// it once at startup from the store it runs on (so a run against a copied
    /// store logs beside that copy); until then it follows the default store
    /// folder, so a line written before that choice still lands somewhere sensible.</summary>
    public static string Directory { get; set; } = Path.Combine(Store.DefaultDirectory, "logs");

    private static readonly Lock Gate = new();
    private static readonly Dictionary<string, DateTime> LastSeen = new(StringComparer.Ordinal);
    private static readonly TimeSpan RateWindow = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan KeepFor = TimeSpan.FromDays(7);
    private static DateTime _lastPrune = DateTime.MinValue;

    public static void Info(string area, string message) => Write("INFO", area, message, null);

    public static void Warn(string area, Exception? ex, string? detail = null) =>
        Write("WARN", area, detail ?? ex?.Message ?? "", ex);

    private static void Write(string level, string area, string message, Exception? ex)
    {
        try
        {
            var now = DateTime.UtcNow;
            var key = area + "|" + message;
            lock (Gate)
            {
                if (LastSeen.TryGetValue(key, out var seen) && now - seen < RateWindow) return;
                LastSeen[key] = now;
                if (LastSeen.Count > 512) LastSeen.Clear();          // bounded; a miss just costs one extra line

                var dir = Directory;
                System.IO.Directory.CreateDirectory(dir);
                var line = $"{now:yyyy-MM-dd HH:mm:ss.fff}Z {level} {area}: {message}";
                if (ex is not null)
                {
                    line += $" [{ex.GetType().Name}] {ex.Message}";
                    if (ex is not IOException and not UnauthorizedAccessException)
                        line += Environment.NewLine + ex.StackTrace;
                }
                File.AppendAllText(Path.Combine(dir, $"cso-{now:yyyyMMdd}.log"), line + Environment.NewLine);

                if (now - _lastPrune > TimeSpan.FromHours(1))
                {
                    _lastPrune = now;
                    Prune(dir, now);
                }
            }
        }
        catch
        {
            // Logging must never be the thing that fails.
        }
    }

    private static void Prune(string dir, DateTime nowUtc)
    {
        foreach (var f in System.IO.Directory.EnumerateFiles(dir, "cso-*.log"))
            if (File.GetLastWriteTimeUtc(f) < nowUtc - KeepFor) File.Delete(f);
    }

    /// <summary>Test seam: forget the rate-limit history.</summary>
    internal static void ResetRateLimit()
    {
        lock (Gate) LastSeen.Clear();
    }
}
