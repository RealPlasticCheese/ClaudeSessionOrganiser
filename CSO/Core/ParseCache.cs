using System.Collections.Concurrent;
using System.IO;
using System.Text.Json;

namespace SessionOrganiser;

/// <summary>
/// Every transcript's last parse, keyed by full path, kept across scans and —
/// through <see cref="Save"/> and <see cref="Load"/> — across restarts. A scan
/// runs on every file-watcher tick, but a tick means one transcript grew; the
/// other hundred are byte-for-byte what they were, and re-reading them was
/// costing seconds of JSON for nothing. Persisting the same entries means a
/// cold start reads a few hundred kilobytes of cache instead of half a gigabyte
/// of transcripts, and parses only what changed while the app was closed.
/// <para>
/// An entry is trusted only while the file's identity (length and last-write
/// stamp) still matches, and a whole file is discarded when it was written by a
/// build with different parsing rules (<see cref="SessionReader.ReaderVersion"/>).
/// Concurrent because scans read files in parallel; the worst a race costs is one
/// file parsed twice. Never throws: a cache that can't be read or written is a
/// cache that didn't help this once.
/// </para>
/// </summary>
public sealed class ParseCache
{
    /// <summary>The shape of the file on disk; bump on a change to it.</summary>
    public const int Format = 1;

    /// <summary>The process-wide cache used when a caller passes none.</summary>
    public static readonly ParseCache Shared = new();

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
    };

    private readonly ConcurrentDictionary<string, SessionReader.ParsedFile> _files = new(StringComparer.OrdinalIgnoreCase);
    private int _dirty, _hits, _parsed, _resumed;

    /// <summary>Entries held.</summary>
    public int Count => _files.Count;

    /// <summary>Something changed since the last <see cref="Save"/> (or load).</summary>
    public bool Dirty => Volatile.Read(ref _dirty) != 0;

    /// <summary>Files the current scan found unchanged and took from the cache.</summary>
    public int Hits => Volatile.Read(ref _hits);

    /// <summary>Files the current scan parsed from the start.</summary>
    public int Parsed => Volatile.Read(ref _parsed);

    /// <summary>Files the current scan parsed from where the last pass stopped.</summary>
    public int Resumed => Volatile.Read(ref _resumed);

    /// <summary>Zero the per-scan tallies; the reader calls it as a scan begins.</summary>
    public void BeginScan()
    {
        Volatile.Write(ref _hits, 0);
        Volatile.Write(ref _parsed, 0);
        Volatile.Write(ref _resumed, 0);
    }

    /// <summary>The entry for <paramref name="path"/> if it was read from a file of
    /// exactly this identity.</summary>
    public bool TryGet(string path, DateTime lastWriteUtc, long length, out SessionReader.ParsedFile hit)
    {
        if (_files.TryGetValue(path, out var p) && p.LastWriteUtc == lastWriteUtc && p.Length == length)
        {
            Interlocked.Increment(ref _hits);
            hit = p;
            return true;
        }
        hit = null!;
        return false;
    }

    /// <summary>The last state held for <paramref name="path"/>, whatever the file
    /// looks like now — what a resumed pass starts from.</summary>
    public SessionReader.ParsedFile? Previous(string path) => _files.TryGetValue(path, out var p) ? p : null;

    /// <summary>Record a pass's result for <paramref name="path"/>.</summary>
    public void Put(string path, SessionReader.ParsedFile parsed, bool resumed)
    {
        _files[path] = parsed;
        Interlocked.Increment(ref resumed ? ref _resumed : ref _parsed);
        Volatile.Write(ref _dirty, 1);
    }

    /// <summary>Forget every path not in <paramref name="paths"/> — deleted, or left
    /// behind by a change of root or patterns. Their entries would never be looked
    /// up again, so this is purely about not holding them forever.</summary>
    public void Keep(ISet<string> paths)
    {
        foreach (var stale in _files.Keys.Where(k => !paths.Contains(k)).ToList())
            if (_files.TryRemove(stale, out _)) Volatile.Write(ref _dirty, 1);
    }

    /// <summary>
    /// Adopt the entries in <paramref name="file"/>, if it exists, was written in
    /// this format by a reader with these rules, and parses. Anything else leaves
    /// the cache as it was — empty, on a first start — and says why in the log.
    /// </summary>
    public void Load(string file)
    {
        try
        {
            if (!File.Exists(file)) return;
            var doc = JsonSerializer.Deserialize<CacheFile>(File.ReadAllText(file), JsonOpts);
            if (doc is null) return;
            if (doc.Format != Format || doc.Reader != SessionReader.ReaderVersion)
            {
                Log.Info("ParseCache", $"ignoring {Path.GetFileName(file)} (format {doc.Format}, reader {doc.Reader}); this build is format {Format}, reader {SessionReader.ReaderVersion}");
                return;
            }
            foreach (var (path, parsed) in doc.Files)
                if (!string.IsNullOrEmpty(path) && parsed is not null) _files[path] = parsed;
            Volatile.Write(ref _dirty, 0);
            Log.Info("ParseCache", $"{_files.Count} entries loaded");
        }
        catch (Exception ex)
        {
            Log.Warn("ParseCache.Load", ex);
            _files.Clear();
        }
    }

    /// <summary>
    /// Write the entries to <paramref name="file"/> if anything changed since the
    /// last save. Atomic (a temp file moved into place), so a crash mid-write can't
    /// leave a half-cache that the next start would rightly refuse. Returns whether
    /// a write happened.
    /// </summary>
    public bool Save(string file)
    {
        if (Interlocked.Exchange(ref _dirty, 0) == 0) return false;      // cleared first: a Put during the write re-dirties
        try
        {
            var doc = new CacheFile
            {
                Format = Format,
                Reader = SessionReader.ReaderVersion,
                Files = _files.ToDictionary(kv => kv.Key, kv => kv.Value, StringComparer.OrdinalIgnoreCase),
            };
            Directory.CreateDirectory(Path.GetDirectoryName(file)!);
            var tmp = file + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(doc, JsonOpts));
            File.Move(tmp, file, overwrite: true);
            return true;
        }
        catch (Exception ex)
        {
            Log.Warn("ParseCache.Save", ex);
            Volatile.Write(ref _dirty, 1);                                 // still owed
            return false;
        }
    }

    /// <summary>Test seam: forget everything.</summary>
    internal void Clear()
    {
        _files.Clear();
        Volatile.Write(ref _dirty, 0);
    }

    private sealed class CacheFile
    {
        public int Format { get; set; }
        public int Reader { get; set; }
        public Dictionary<string, SessionReader.ParsedFile> Files { get; set; } = new(StringComparer.OrdinalIgnoreCase);
    }
}
