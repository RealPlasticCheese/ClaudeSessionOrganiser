using System.IO;
using System.Text.Json;

namespace SessionOrganiser;

/// <summary>
/// Loads and saves the organiser.json sidecar. This is the ONLY file the app
/// writes. It lives in %AppData%\ClaudeSessionOrganiser, well away from the
/// .claude session data, so nothing here ever changes what Claude reads.
///
/// One instance per store folder: the app builds one at startup from
/// <see cref="DefaultDirectory"/> (see <c>App</c>) and hands it to the window;
/// tests build their own against a temp folder and a <see cref="TimeProvider"/>
/// they control, so the snapshot throttle and the stamps in file names can be
/// driven rather than waited for.
///
/// Durability strategy (so the board can be rescued if the live file is lost
/// or corrupted):
///   A. A corrupt organiser.json is renamed to organiser.corrupt-&lt;stamp&gt;.json
///      on load rather than silently overwritten, so it survives for manual repair.
///   B. Every write is atomic (File.Replace on NTFS) and rolls the previous good
///      copy into organiser.json.bak — a free one-generation undo.
///   C. Point-in-time snapshots are kept in Backups\: one baseline per app start,
///      plus a throttled snapshot at most once per 5 minutes of active use. They
///      are thinned by age (see RetentionTiers): all of the last two hours, then
///      hourly for a day, daily for a month, weekly for a year.
///   D. On corruption we recover from the newest valid .bak / snapshot before
///      ever falling back to a blank board.
/// </summary>
public sealed class Store
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
    };

    /// <summary>At most one point-in-time snapshot per this window during active use.</summary>
    private static readonly TimeSpan SnapshotWindow = TimeSpan.FromMinutes(5);

    /// <summary>
    /// Snapshot retention, as (age ceiling, bucket width): a snapshot younger than
    /// the ceiling of a tier is kept if it is the newest one in its bucket of that
    /// width. Tiers are tried in order, so the first whose ceiling covers the
    /// snapshot's age decides. "Newest 20" covered about two and a half hours of
    /// an active afternoon and nothing from yesterday; this keeps every recent
    /// snapshot and thins them as they age, so a mistake noticed the next day
    /// (or the next month) still has a copy to go back to. About 60 files at most.
    /// </summary>
    internal static readonly (TimeSpan Upto, TimeSpan Bucket)[] RetentionTiers =
    [
        (TimeSpan.FromHours(2),  TimeSpan.Zero),           // everything from the last two hours
        (TimeSpan.FromDays(1),   TimeSpan.FromHours(1)),   // one per hour for a day
        (TimeSpan.FromDays(30),  TimeSpan.FromDays(1)),    // one per day for a month
        (TimeSpan.FromDays(365), TimeSpan.FromDays(7)),    // one per week for a year
    ];

    private readonly TimeProvider _clock;
    private DateTimeOffset _lastSnapshot = DateTimeOffset.MinValue;

    /// <param name="directory">The folder the store lives in. Created on the first save.</param>
    /// <param name="clock">What "now" is, for the snapshot throttle and the stamps
    /// in file names. Defaults to the system clock.</param>
    public Store(string directory, TimeProvider? clock = null)
    {
        if (string.IsNullOrWhiteSpace(directory))
            throw new ArgumentException("A store needs a folder.", nameof(directory));
        Directory = directory.Trim();
        _clock = clock ?? TimeProvider.System;
    }

    /// <summary>
    /// Where the store lives unless told otherwise: <c>CSO_STORE_DIR</c> when set
    /// (a build run against a copy of a real store, without touching the live
    /// one), else <c>%AppData%\ClaudeSessionOrganiser</c>. Everything else — the
    /// WebView2 profile, the image cache, the log — lives under the same folder.
    /// </summary>
    public static string DefaultDirectory
    {
        get
        {
            var env = Environment.GetEnvironmentVariable("CSO_STORE_DIR");
            return string.IsNullOrWhiteSpace(env)
                ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "ClaudeSessionOrganiser")
                : env.Trim();
        }
    }

    /// <summary>Where Claude Code keeps one sessions folder per project.</summary>
    public static string ProjectsDirectory =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".claude", "projects");

    /// <summary>The sessions folder a brand-new store points at.</summary>
    public static string DefaultRoot => Path.Combine(ProjectsDirectory, "C--build");

    /// <summary>The folder everything below lives in.</summary>
    public string Directory { get; }

    public string StorePath => Path.Combine(Directory, "organiser.json");

    public string BackupPath => StorePath + ".bak";

    public string BackupDirectory => Path.Combine(Directory, "Backups");

    /// <summary>The image cache (see <see cref="SessionImages"/>).</summary>
    public string ImagesDirectory => Path.Combine(Directory, "Images");

    /// <summary>The diagnostic log (see <see cref="Log"/>).</summary>
    public string LogDirectory => Path.Combine(Directory, "logs");

    /// <summary>The reader's persisted parse cache (see <see cref="ParseCache"/>). Safe
    /// to delete: it is rebuilt by the next scan.</summary>
    public string ParseCachePath => Path.Combine(Directory, "scan-cache.json");

    /// <summary>The WebView2 user-data folder, kept beside the store so a run
    /// against another store gets its own browser profile too.</summary>
    public string WebViewProfileDirectory => Path.Combine(Directory, "WebView2");

    /// <summary>
    /// Identity (length, last-write) of the live file as this instance last wrote
    /// it. The host watches organiser.json for hand edits, and this is how it
    /// tells one of those from the echo of its own save.
    /// </summary>
    public (long Length, DateTime WriteUtc)? LastWritten { get; private set; }

    /// <summary>Set when the file on disk was written by a newer build than this
    /// one: it is loaded for reading but never saved over, so switching builds
    /// can't destroy fields this one doesn't know. See <see cref="Migrations"/>.</summary>
    public bool ReadOnly { get; private set; }
    public string? ReadOnlyReason { get; private set; }

    public OrganiserStore Load()
    {
        // A save that failed at exit leaves an emergency copy behind (see
        // WriteEmergencyCopy). If it is newer than the live file it holds edits
        // the live file doesn't; adopt it, then clear it out.
        if (TryAdoptEmergencyCopy(out var rescued))
        {
            Migrate(rescued);
            Save(rescued);
            return rescued;
        }

        if (File.Exists(StorePath))
        {
            // Happy path: the live file parses. Take a baseline snapshot for this launch.
            if (TryReadStore(StorePath, out var store))
            {
                WriteSnapshot();                       // the pre-migration shape is in Backups\ before anything is rewritten
                if (Migrate(store)) Save(store);
                return store;
            }

            // (A) Corrupt — preserve the bad file for manual rescue instead of clobbering it.
            PreserveCorruptFile();

            // (D) Try to recover from the last good copy before going blank.
            if (TryRecoverFromBackups(out var recovered))
            {
                Migrate(recovered);
                Save(recovered);
                return recovered;
            }
        }

        var fresh = OrganiserStore.CreateDefault(DefaultRoot);
        Migrate(fresh);
        Save(fresh);
        return fresh;
    }

    /// <summary>Run due migrations; a file from a newer build puts the store into
    /// read-only mode instead. Returns whether the store changed.</summary>
    private bool Migrate(OrganiserStore store)
    {
        try
        {
            ReadOnly = false;
            ReadOnlyReason = null;
            return Migrations.Apply(store);
        }
        catch (NewerSchemaException ex)
        {
            Log.Warn("Store.Migrate", ex);
            ReadOnly = true;
            ReadOnlyReason = ex.Message + " Changes made here will not be saved.";
            return false;
        }
    }

    public bool Save(OrganiserStore store) => Save(store, out _);

    /// <summary>
    /// Persist the store. Never throws: a failed write returns false with the
    /// reason in <paramref name="error"/> so the host can tell the user (a
    /// silently dropped save looked exactly like a successful one). One retry
    /// after a short pause, because the common failure is a transient lock from
    /// a sync client or editor touching the file.
    /// </summary>
    public bool Save(OrganiserStore store, out string? error) => SaveJson(Serialize(store), out error);

    /// <summary>The store as the bytes a save writes, invariants applied. Cheap
    /// enough for the thread that owns the object; the write itself
    /// (<see cref="SaveJson"/>) can then happen on any other — see <see cref="SaveQueue"/>.</summary>
    public string Serialize(OrganiserStore store)
    {
        EnsureInvariants(store);
        return JsonSerializer.Serialize(store, JsonOpts);
    }

    /// <summary>Write store JSON that <see cref="Serialize"/> produced. The same
    /// contract as <see cref="Save(OrganiserStore, out string?)"/>: never throws,
    /// one retry after a short pause, false with the reason on failure. One writer
    /// at a time — the temp file is shared.</summary>
    public bool SaveJson(string json, out string? error)
    {
        error = null;
        if (ReadOnly)
        {
            error = ReadOnlyReason;
            return false;
        }
        for (var attempt = 0; attempt < 2; attempt++)
        {
            try
            {
                WriteOnce(json);
                return true;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                if (attempt == 0) Thread.Sleep(250);
            }
        }
        return false;
    }

    private void WriteOnce(string json)
    {
        System.IO.Directory.CreateDirectory(Directory);

        // Write to a temp file first so a crash mid-write can't corrupt the live file.
        var tmp = StorePath + ".tmp";
        File.WriteAllText(tmp, json);

        // (B) Promote atomically. File.Replace is atomic on NTFS and rolls the
        // previous good copy into .bak. It requires the destination to exist,
        // so on first-ever write we just move the temp into place.
        if (File.Exists(StorePath))
            File.Replace(tmp, StorePath, BackupPath);
        else
            File.Move(tmp, StorePath);

        var written = new FileInfo(StorePath);
        LastWritten = (written.Length, written.LastWriteTimeUtc);

        // (C) Throttled point-in-time snapshot.
        MaybeSnapshot();
    }

    /// <summary>
    /// Last resort when a save fails as the app exits: park the in-memory store
    /// under a distinct name so nothing is lost, for <see cref="Load"/> to adopt
    /// next start. Plain write (no temp/replace dance) — at this point the
    /// atomic path has already failed twice.
    /// </summary>
    public void WriteEmergencyCopy(OrganiserStore store)
    {
        try
        {
            System.IO.Directory.CreateDirectory(Directory);
            File.WriteAllText(Path.Combine(Directory, $"organiser.unsaved-{Stamp()}.json"),
                JsonSerializer.Serialize(store, JsonOpts));
        }
        catch (Exception ex)
        {
            Log.Warn("Store.WriteEmergencyCopy", ex);
            // Nothing further to fall back on.
        }
    }

    /// <summary>The newest parseable emergency copy, if it is newer than the live
    /// file. Every emergency copy is deleted once one is adopted (or when none
    /// beats the live file), so they can't pile up or be adopted twice.</summary>
    private bool TryAdoptEmergencyCopy(out OrganiserStore store)
    {
        store = null!;
        try
        {
            if (!System.IO.Directory.Exists(Directory)) return false;
            var copies = System.IO.Directory.GetFiles(Directory, "organiser.unsaved-*.json")
                .OrderByDescending(f => f)     // stamped names sort chronologically
                .ToList();
            if (copies.Count == 0) return false;

            var liveWrite = File.Exists(StorePath) ? File.GetLastWriteTimeUtc(StorePath) : DateTime.MinValue;
            var adopted = false;
            foreach (var copy in copies)
            {
                if (!adopted && File.GetLastWriteTimeUtc(copy) > liveWrite && TryReadStore(copy, out var s))
                {
                    store = s;
                    adopted = true;
                }
            }
            foreach (var copy in copies)
            {
                try { File.Delete(copy); } catch { /* best-effort */ }
            }
            return adopted;
        }
        catch (Exception ex)
        {
            Log.Warn("Store.TryAdoptEmergencyCopy", ex);
            return false;
        }
    }

    /// <summary>Reads and deserialises a store file. Returns false on any failure.</summary>
    public static bool TryReadStore(string path, out OrganiserStore store)
    {
        store = null!;
        try
        {
            var json = File.ReadAllText(path);
            var loaded = JsonSerializer.Deserialize<OrganiserStore>(json, JsonOpts);
            if (loaded == null)
                return false;
            EnsureInvariants(loaded);
            store = loaded;
            return true;
        }
        catch (Exception ex)
        {
            Log.Warn("Store.TryReadStore", ex);
            return false;
        }
    }

    /// <summary>(A) Rename a corrupt live file aside so it can be repaired by hand.</summary>
    private void PreserveCorruptFile()
    {
        try
        {
            var dest = Path.Combine(Directory, $"organiser.corrupt-{Stamp()}.json");
            if (!File.Exists(dest))
                File.Move(StorePath, dest);
        }
        catch (Exception ex)
        {
            Log.Warn("Store.PreserveCorruptFile", ex);
            // If we can't even rename it, leave it be — Load will fall through to a default.
        }
    }

    /// <summary>(D) Recover from the newest valid backup: .bak first, then snapshots.</summary>
    private bool TryRecoverFromBackups(out OrganiserStore store)
    {
        store = null!;

        // 1) The last-write backup is the freshest good copy.
        if (File.Exists(BackupPath) && TryReadStore(BackupPath, out var fromBak))
        {
            store = fromBak;
            return true;
        }

        // 2) Walk point-in-time snapshots newest-first until one parses.
        try
        {
            if (System.IO.Directory.Exists(BackupDirectory))
            {
                var snapshots = System.IO.Directory
                    .GetFiles(BackupDirectory, "organiser-*.json")
                    .OrderByDescending(f => f); // timestamped names sort chronologically
                foreach (var snap in snapshots)
                {
                    if (TryReadStore(snap, out var fromSnap))
                    {
                        store = fromSnap;
                        return true;
                    }
                }
            }
        }
        catch (Exception ex)
        {
            Log.Warn("Store.TryRecoverFromBackups", ex);
            // Ignore — fall through to "not recovered".
        }

        return false;
    }

    /// <summary>(C) Snapshot only once the throttle window has elapsed.</summary>
    private void MaybeSnapshot()
    {
        if (_clock.GetUtcNow() - _lastSnapshot < SnapshotWindow)
            return;
        WriteSnapshot();
    }

    /// <summary>A point-in-time snapshot now, whatever the throttle says — the
    /// maintenance panel asks for one before it removes cards. The file name, or
    /// null when there is no store file yet or the copy failed.</summary>
    public string? SnapshotNow() => WriteSnapshot();

    /// <summary>Copy the current live file into Backups\ and thin the older ones.
    /// Returns the snapshot's file name, or null when nothing was written.</summary>
    private string? WriteSnapshot()
    {
        try
        {
            if (!File.Exists(StorePath))
                return null;

            System.IO.Directory.CreateDirectory(BackupDirectory);
            var dest = Path.Combine(BackupDirectory, $"organiser-{Stamp()}.json");
            if (!File.Exists(dest))
                File.Copy(StorePath, dest);

            _lastSnapshot = _clock.GetUtcNow();
            PruneSnapshots();
            return Path.GetFileName(dest);
        }
        catch (Exception ex)
        {
            Log.Warn("Store.WriteSnapshot", ex);
            return null;                                   // snapshots are best-effort
        }
    }

    /// <summary>Delete the snapshots <see cref="PlanPrune"/> says have aged out of
    /// their tier.</summary>
    private void PruneSnapshots()
    {
        try
        {
            foreach (var f in PlanPrune(System.IO.Directory.GetFiles(BackupDirectory, "organiser-*.json"), LocalNow))
                File.Delete(f);
        }
        catch (Exception ex)
        {
            Log.Warn("Store.PruneSnapshots", ex);
            // Pruning is best-effort.
        }
    }

    /// <summary>
    /// Which of these snapshot files to delete, given "now" (local, because the
    /// filename stamps are local time). Pure, so the tiering is unit-testable
    /// without a disk. Files whose names don't carry a stamp are left alone.
    /// </summary>
    internal static List<string> PlanPrune(IEnumerable<string> paths, DateTime nowLocal)
    {
        var dated = paths
            .Select(p => (Path: p, At: ParseSnapshotStamp(Path.GetFileName(p))))
            .Where(x => x.At != null)
            .OrderByDescending(x => x.At)          // newest first, so the first seen per bucket is the keeper
            .ToList();

        var keep = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var seenBucket = new HashSet<(int Tier, long Bucket)>();
        foreach (var (path, at) in dated)
        {
            var age = nowLocal - at!.Value;
            for (var i = 0; i < RetentionTiers.Length; i++)
            {
                var (upto, bucket) = RetentionTiers[i];
                if (age > upto) continue;
                var key = (i, bucket == TimeSpan.Zero ? at.Value.Ticks : at.Value.Ticks / bucket.Ticks);
                if (seenBucket.Add(key)) keep.Add(path);
                break;                              // first tier that covers the age decides
            }
        }
        return dated.Select(x => x.Path).Where(p => !keep.Contains(p)).ToList();
    }

    /// <summary>The local time in a snapshot's name, organiser-yyyyMMdd-HHmmss.json.</summary>
    private static DateTime? ParseSnapshotStamp(string fileName)
    {
        const string prefix = "organiser-", suffix = ".json";
        if (!fileName.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ||
            !fileName.EndsWith(suffix, StringComparison.OrdinalIgnoreCase))
            return null;
        var stamp = fileName.Substring(prefix.Length, fileName.Length - prefix.Length - suffix.Length);
        return DateTime.TryParseExact(stamp, "yyyyMMdd-HHmmss", System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.AssumeLocal, out var d) ? d : null;
    }

    /// <summary>Wall-clock time per the clock, in its local zone — the stamps in
    /// file names are local so they read naturally in Explorer.</summary>
    private DateTime LocalNow => _clock.GetLocalNow().DateTime;

    private string Stamp() => LocalNow.ToString("yyyyMMdd-HHmmss");

    /// <summary>Guarantees a Backlog bucket exists and the folder list is tidy.</summary>
    private static void EnsureInvariants(OrganiserStore store)
    {
        store.Roots = OrganiserStore.NormaliseRoots(store.Roots);
        store.Buckets ??= [];
        store.Tags ??= [];
        store.Cards ??= [];

        if (!store.Buckets.Any(b => b.Id == "b0"))
            store.Buckets.Insert(0, new Bucket { Id = "b0", Name = "Backlog" });
    }
}
