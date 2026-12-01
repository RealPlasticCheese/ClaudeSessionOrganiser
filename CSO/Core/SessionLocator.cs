using System.IO;
using System.Text.Json;

namespace SessionOrganiser;

/// <summary>
/// Everything about finding a session on disk from its id: the id check every
/// id-driven action runs first, the file behind the id under the watched folders
/// and patterns, which folder — which Claude Code project — a file belongs to,
/// the working directory its transcript records, and the scratchpad folder
/// Claude Code keeps for it. Built from the store's scan settings at the moment
/// of use (<see cref="For"/>) — they can change while the app runs — and cheap
/// enough to build per call.
/// </summary>
public sealed class SessionLocator
{
    public SessionLocator(IEnumerable<string?>? roots, IEnumerable<string>? patterns, bool recursive)
    {
        Roots = OrganiserStore.NormaliseRoots(roots);
        Patterns = OrganiserStore.NormalisePatterns(patterns);
        Recursive = recursive;
    }

    /// <summary>A locator over one folder.</summary>
    public SessionLocator(string? root, IEnumerable<string>? patterns, bool recursive)
        : this(root is null ? null : new[] { root }, patterns, recursive) { }

    /// <summary>A locator for the store's current scan settings.</summary>
    public static SessionLocator For(OrganiserStore store) =>
        new(store.Roots, store.SessionFilePatterns, store.SessionSearchRecursive);

    /// <summary>The watched folders, in the order the board lists them.</summary>
    public IReadOnlyList<string> Roots { get; }

    /// <summary>The first watched folder; empty when none is configured.</summary>
    public string Root => Roots.Count > 0 ? Roots[0] : "";

    /// <summary>The file patterns sessions are discovered with (never empty).</summary>
    public IReadOnlyList<string> Patterns { get; }

    /// <summary>Whether discovery looks into subfolders of each root.</summary>
    public bool Recursive { get; }

    /// <summary>The first folder's project name (see <see cref="ProjectNameOf"/>).</summary>
    public string ProjectName => ProjectNameOf(Root);

    /// <summary>
    /// The name Claude Code derives a project's temp folder from: the last segment
    /// of its sessions folder (<c>C--build</c> for <c>…\.claude\projects\C--build</c>).
    /// Empty for an empty path.
    /// </summary>
    public static string ProjectNameOf(string root) =>
        Path.GetFileName((root ?? "").TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));

    /// <summary>
    /// Whether an id may be used at all. Session ids back file names, shell-outs
    /// (<c>explorer.exe</c>, <c>vscode://</c> URIs) and folder names, so they must
    /// never carry shell or path metacharacters. Claude's current GUID shape is
    /// not assumed — any future id passes as long as it stays in a safe set:
    /// letters, digits, dash, underscore, dot, no traversal, at most 128 long.
    /// This deliberately excludes quotes, spaces, slashes, '&amp;', '|', ';' and
    /// control characters.
    /// </summary>
    public static bool IsSafeId(string? id)
    {
        if (string.IsNullOrEmpty(id) || id.Length > 128) return false;
        if (id.Contains("..", StringComparison.Ordinal)) return false;
        foreach (var c in id)
        {
            var ok = c is (>= '0' and <= '9')
                      or (>= 'a' and <= 'z')
                      or (>= 'A' and <= 'Z')
                      or '-' or '_' or '.';
            if (!ok) return false;
        }
        return true;
    }

    /// <summary>
    /// The on-disk file for a session id: the exact <c>&lt;id&gt;.jsonl</c> in the
    /// first folder that has one, else the first file in any folder matching one of
    /// the patterns whose base name is the id (case-insensitive), looking into
    /// subfolders when configured to. Null for an unsafe id, no folders, or nothing
    /// matching; a pattern or folder that can't be enumerated is skipped rather
    /// than thrown.
    /// </summary>
    public string? Resolve(string? id)
    {
        if (!IsSafeId(id) || Roots.Count == 0) return null;

        foreach (var root in Roots)
        {
            var jsonl = Path.Combine(root, id + ".jsonl");
            if (File.Exists(jsonl)) return jsonl;
        }

        var option = Recursive ? SearchOption.AllDirectories : SearchOption.TopDirectoryOnly;
        foreach (var root in Roots)
        {
            foreach (var pattern in Patterns)
            {
                try
                {
                    foreach (var path in Directory.EnumerateFiles(root, pattern, option))
                    {
                        if (string.Equals(Path.GetFileNameWithoutExtension(path), id, StringComparison.OrdinalIgnoreCase))
                            return path;
                    }
                }
                catch (Exception ex)
                {
                    Log.Warn("SessionLocator.Resolve", ex);
                    // A bad pattern, or a folder that has gone: try the next.
                }
            }
        }
        return null;
    }

    /// <summary>Where the file for <paramref name="id"/> would be if nothing on disk
    /// says otherwise: <c>&lt;first folder&gt;\&lt;id&gt;.jsonl</c>. What "copy path"
    /// falls back to for a session whose file has yet to be written.</summary>
    public string ConventionalPath(string id) => Path.Combine(Root, id + ".jsonl");

    /// <summary>The watched folder <paramref name="file"/> lies under, or null when
    /// it lies under none of them.</summary>
    public string? RootOf(string? file)
    {
        if (string.IsNullOrWhiteSpace(file)) return null;
        string full;
        try { full = Path.GetFullPath(file); }
        catch { return null; }
        foreach (var root in Roots)
        {
            string canon;
            try { canon = Path.GetFullPath(root); }
            catch { continue; }
            canon = canon.Length > 3 ? canon.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) : canon;
            if (full.Length > canon.Length &&
                full.StartsWith(canon, StringComparison.OrdinalIgnoreCase) &&
                (full[canon.Length] == Path.DirectorySeparatorChar || full[canon.Length] == Path.AltDirectorySeparatorChar || canon.Length <= 3))
                return root;
        }
        return null;
    }

    /// <summary>The Claude Code project <paramref name="file"/> belongs to — the
    /// leaf name of the watched folder it lies under — or null.</summary>
    public string? ProjectOf(string? file) => RootOf(file) is { } root ? ProjectNameOf(root) : null;

    /// <summary>
    /// The working directory a session ran in, read from its transcript — every
    /// record carries a <c>cwd</c>. Only the first few lines are scanned: the value
    /// is on line one in practice, and a transcript can be tens of megabytes.
    /// Null when nothing readable carries one.
    /// </summary>
    public static string? ReadCwd(string file)
    {
        try
        {
            var scanned = 0;
            foreach (var line in File.ReadLines(file))
            {
                if (++scanned > 25) break;
                if (string.IsNullOrWhiteSpace(line)) continue;
                try
                {
                    using var doc = JsonDocument.Parse(line);
                    if (doc.RootElement.ValueKind == JsonValueKind.Object &&
                        doc.RootElement.TryGetProperty("cwd", out var cwdEl) &&
                        cwdEl.ValueKind == JsonValueKind.String &&
                        cwdEl.GetString() is { Length: > 0 } cwd)
                        return cwd;
                }
                catch (JsonException)
                {
                    // A malformed line — keep scanning.
                }
            }
        }
        catch (Exception ex)
        {
            Log.Warn("SessionLocator.ReadCwd", ex);
            // Unreadable file: the caller launches anyway; the CLI reports its own errors.
        }
        return null;
    }

    /// <summary>
    /// A session's temp workspace in project <paramref name="project"/> —
    /// <c>&lt;temp&gt;\claude\&lt;project&gt;\&lt;id&gt;</c>, where Claude Code keeps the
    /// scratchpad and friends — whether or not it exists. Null for an unsafe id or
    /// an empty project. <paramref name="tempRoot"/> defaults to <c>%TEMP%</c>, the
    /// base Claude Code uses.
    /// </summary>
    public string? TempWorkspaceIn(string? project, string id, string? tempRoot = null)
    {
        if (string.IsNullOrEmpty(project) || !IsSafeId(id)) return null;
        return Path.Combine(tempRoot ?? Path.GetTempPath(), "claude", project, id);
    }

    /// <summary>
    /// The temp workspace of session <paramref name="id"/>: in the project of the
    /// folder its file is found under — or, when the file can't be found and only
    /// one folder is watched, that folder's project. Null otherwise.
    /// </summary>
    public string? TempWorkspace(string id, string? tempRoot = null)
    {
        if (!IsSafeId(id)) return null;
        var project = ProjectOf(Resolve(id)) ?? (Roots.Count == 1 ? ProjectName : null);
        return TempWorkspaceIn(project, id, tempRoot);
    }

    /// <summary>
    /// The folder to show for a session's scratchpad: the deepest segment of its
    /// temp workspace that exists — the scratchpad itself, else the session
    /// folder, else the project's temp folder, else the claude temp root — so a
    /// session that never wrote a scratchpad still lands somewhere sensible. Null
    /// when nothing of it exists, the id is unsafe, or the project can't be told.
    /// </summary>
    public string? ScratchpadFor(string id, string? tempRoot = null)
    {
        var sessionDir = TempWorkspace(id, tempRoot);
        if (sessionDir is null) return null;
        var projectDir = Path.GetDirectoryName(sessionDir)!;
        var tempClaude = Path.GetDirectoryName(projectDir)!;
        var scratchpad = Path.Combine(sessionDir, "scratchpad");

        return Directory.Exists(scratchpad) ? scratchpad
             : Directory.Exists(sessionDir) ? sessionDir
             : Directory.Exists(projectDir) ? projectDir
             : Directory.Exists(tempClaude) ? tempClaude
             : null;
    }

    /// <summary>
    /// Every subfolder of <paramref name="projectsDirectory"/> (Claude Code's
    /// <c>%UserProfile%\.claude\projects</c>) that holds at least one file matching
    /// <paramref name="patterns"/> at its top level — one per project that has had
    /// a session — sorted by name. Empty when the folder isn't there. Never throws.
    /// </summary>
    public static List<string> ProjectFolders(string projectsDirectory, IEnumerable<string>? patterns)
    {
        var found = new List<string>();
        try
        {
            if (!Directory.Exists(projectsDirectory)) return found;
            var pats = OrganiserStore.NormalisePatterns(patterns);
            foreach (var dir in Directory.EnumerateDirectories(projectsDirectory))
            {
                try
                {
                    if (pats.Any(p => Directory.EnumerateFiles(dir, p, SearchOption.TopDirectoryOnly).Any()))
                        found.Add(dir);
                }
                catch (Exception ex)
                {
                    Log.Warn("SessionLocator.ProjectFolders", ex);
                    // One unreadable folder doesn't hide the rest.
                }
            }
        }
        catch (Exception ex)
        {
            Log.Warn("SessionLocator.ProjectFolders", ex);
        }
        found.Sort(StringComparer.OrdinalIgnoreCase);
        return found;
    }
}
