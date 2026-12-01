namespace SessionOrganiser;

/// <summary>
/// Versioned upgrades of organiser.json. Until now every shape change was
/// handled by the web UI on load (stacks, the VS Code MRU, enum coercion), which
/// worked but left no record of which build had last written the file — and no
/// way for an older build to know it was about to overwrite something newer.
/// Each step here takes a store from version N to N+1; <see cref="Apply"/> runs
/// the ones that are due and reports whether anything changed so the caller can
/// save, and refuses a file written by a build newer than this one.
/// </summary>
public static class Migrations
{
    /// <summary>The shape this build writes.</summary>
    public const int Current = 2;

    private static readonly (int From, Action<OrganiserStore> Apply)[] Steps =
    [
        (0, V0ToV1),
        (1, V1ToV2),
    ];

    /// <summary>Bring <paramref name="s"/> up to <see cref="Current"/>. Returns true
    /// when a step ran. Throws <see cref="NewerSchemaException"/> when the file is
    /// from a build this one doesn't understand.</summary>
    public static bool Apply(OrganiserStore s)
    {
        if (s.SchemaVersion > Current) throw new NewerSchemaException(s.SchemaVersion);
        var changed = false;
        foreach (var (from, apply) in Steps)
        {
            if (s.SchemaVersion != from) continue;
            apply(s);
            s.SchemaVersion = from + 1;
            changed = true;
        }
        return changed;
    }

    /// <summary>Version 2: several sessions folders. The single root a v1 file
    /// carried has already become the first entry of <see cref="OrganiserStore.Roots"/>
    /// on deserialisation (see <see cref="OrganiserStore.Root"/>); this normalises the
    /// list and marks the file, so an older build opens it read-only.</summary>
    private static void V1ToV2(OrganiserStore s)
    {
        s.Roots = OrganiserStore.NormaliseRoots(s.Roots);
    }

    /// <summary>Version 0 is everything written before versioning: the migrations
    /// the UI used to perform silently on every load, done once here instead.</summary>
    private static void V0ToV1(OrganiserStore s)
    {
        s.Buckets ??= [];
        s.Tags ??= [];
        s.Cards ??= [];
        s.VsCodeMru ??= [];

        // Layout: every bucket carries a numeric stack (its horizontal slot). An old
        // store has none — give each its own column, preserving order; a bucket
        // added later gets a new column at the far right.
        if (s.Buckets.Any(b => b.Stack is null))
        {
            if (s.Buckets.All(b => b.Stack is null))
                for (var i = 0; i < s.Buckets.Count; i++) s.Buckets[i].Stack = i;
            else
            {
                var mx = s.Buckets.Where(b => b.Stack is not null).Max(b => b.Stack!.Value);
                foreach (var b in s.Buckets.Where(b => b.Stack is null)) b.Stack = ++mx;
            }
        }

        // Resume-in-VS-Code history: the old single id becomes the head of the MRU.
        if (s.VsCodeMru.Count == 0 && !string.IsNullOrEmpty(s.LastVsCodeId)) s.VsCodeMru.Add(s.LastVsCodeId!);
        if (s.VsCodeMru.Count > 10) s.VsCodeMru.RemoveRange(10, s.VsCodeMru.Count - 10);

        if (s.TypeFilter is not ("all" or "items" or "sessions")) s.TypeFilter = "all";
        if (!new[] { 1, 3, 5, 10, 15, 20, 0 }.Contains(s.ReportExchanges)) s.ReportExchanges = 1;
        if (s.SortMode is not ("claude" or "edited" or "tokens" or "user")) s.SortMode = "claude";
        if (s.SortDir is not ("asc" or "desc")) s.SortDir = "desc";
        if (s.Theme is not ("system" or "light" or "dark")) s.Theme = "system";
        if (s.Zoom <= 0 || double.IsNaN(s.Zoom)) s.Zoom = 1.0;

        var bucketIds = s.Buckets.Select(b => b.Id).ToHashSet(StringComparer.Ordinal);
        foreach (var c in s.Cards.Values)
        {
            c.Tags ??= [];
            c.Description ??= "";
            c.Notes ??= "";
            if (string.IsNullOrEmpty(c.Bucket) || !bucketIds.Contains(c.Bucket)) c.Bucket = "b0";
        }
    }
}

public sealed class NewerSchemaException : Exception
{
    public int Version { get; }
    public NewerSchemaException(int version)
        : base($"organiser.json is schema v{version}; this build understands v{Migrations.Current}.") => Version = version;
}
