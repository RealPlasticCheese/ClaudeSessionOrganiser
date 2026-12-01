namespace SessionOrganiser.Tests;

/// <summary>E08: one scan over several sessions folders — each session knows its
/// folder and project, the diagnostics add up, and the cache spans them all.</summary>
public class ScanFoldersTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    private static readonly string[] Jsonl = ["*.jsonl"];

    private (string A, string B) TwoRoots()
    {
        var a = _dir.Sub(Path.Combine("projects", "C--build"));
        var b = _dir.Sub(Path.Combine("projects", "c--other"));
        new TranscriptBuilder().User("in a", "2026-01-01T10:00:00.000Z").WriteTo(a, "sa");
        new TranscriptBuilder().User("in b", "2026-01-02T10:00:00.000Z").WriteTo(b, "sb");
        return (a, b);
    }

    [Fact]
    public void Sessions_from_every_folder_come_back_together_each_knowing_its_folder_and_project()
    {
        var (a, b) = TwoRoots();
        var scan = SessionReader.ScanFolders(new[] { a, b }, Jsonl, false, new ParseCache());

        Assert.Equal(new[] { "sb", "sa" }, scan.Sessions.Select(s => s.Id));      // newest activity first, across folders
        Assert.Equal((a, "C--build"), (scan.Sessions[1].Root, scan.Sessions[1].Project));
        Assert.Equal((b, "c--other"), (scan.Sessions[0].Root, scan.Sessions[0].Project));

        var d = scan.Diagnostic;
        Assert.True(d.RootSet);
        Assert.True(d.RootExists);
        Assert.Equal(2, d.MatchedFiles);
        Assert.Equal(new[] { (a, true, 1), (b, true, 1) }, d.Roots.Select(r => (r.Path, r.Exists, r.MatchedFiles)));
    }

    [Fact]
    public void A_missing_folder_is_reported_beside_the_others_and_no_folders_means_root_unset()
    {
        var (a, _) = TwoRoots();
        var missing = Path.Combine(_dir.Path, "gone");
        var scan = SessionReader.ScanFolders(new[] { missing, a }, Jsonl, false, new ParseCache());
        Assert.Single(scan.Sessions);
        Assert.True(scan.Diagnostic.RootExists);
        Assert.Equal(new[] { (missing, false, 0), (a, true, 1) }, scan.Diagnostic.Roots.Select(r => (r.Path, r.Exists, r.MatchedFiles)));

        var none = SessionReader.ScanFolders(Array.Empty<string>(), Jsonl, false, new ParseCache());
        Assert.False(none.Diagnostic.RootSet);
        Assert.Empty(none.Sessions);

        var blank = SessionReader.ScanFolders(new[] { "", "  " }, Jsonl, false, new ParseCache());
        Assert.False(blank.Diagnostic.RootSet);
    }

    [Fact]
    public void An_empty_folder_is_probed_for_unrecognised_files_and_the_totals_add_up()
    {
        var (a, _) = TwoRoots();
        var odd = _dir.Sub("odd");
        File.WriteAllText(Path.Combine(odd, "notes.txt"), "");
        File.WriteAllText(Path.Combine(odd, "more.md"), "");
        var scan = SessionReader.ScanFolders(new[] { a, odd }, Jsonl, false, new ParseCache());
        Assert.Equal(1, scan.Diagnostic.MatchedFiles);
        Assert.Equal(2, scan.Diagnostic.OtherFiles);
        Assert.Equal(2, scan.Diagnostic.Roots.Single(r => r.Path == odd).OtherFiles);
    }

    [Fact]
    public void A_session_id_under_two_folders_keeps_the_first()
    {
        var (a, b) = TwoRoots();
        new TranscriptBuilder().User("twin in a", "2026-01-03T10:00:00.000Z").WriteTo(a, "twin");
        new TranscriptBuilder().User("twin in b", "2026-01-04T10:00:00.000Z").WriteTo(b, "twin");
        var scan = SessionReader.ScanFolders(new[] { a, b }, Jsonl, false, new ParseCache());
        var twin = Assert.Single(scan.Sessions, s => s.Id == "twin");
        Assert.Equal("twin in a", twin.Title);
        Assert.Equal(a, twin.Root);
        Assert.Equal(3, scan.Sessions.Count);
    }

    [Fact]
    public void The_cache_keeps_every_folder_s_files_between_scans()
    {
        var (a, b) = TwoRoots();
        var cache = new ParseCache();
        SessionReader.ScanFolders(new[] { a, b }, Jsonl, false, cache);
        Assert.Equal(2, cache.Count);
        SessionReader.ScanFolders(new[] { a, b }, Jsonl, false, cache);
        Assert.Equal((2, 0), (cache.Hits, cache.Parsed));          // nothing was dropped by the other folder's pass

        // Dropping a folder drops its entries.
        SessionReader.ScanFolders(new[] { a }, Jsonl, false, cache);
        Assert.Equal(1, cache.Count);
    }

    [Fact]
    public void ScanFolder_is_ScanFolders_with_one_root()
    {
        var (a, _) = TwoRoots();
        var one = SessionReader.ScanFolder(a, Jsonl, false, new ParseCache());
        Assert.Equal((a, "C--build"), (one.Sessions.Single().Root, one.Sessions.Single().Project));
        Assert.Single(one.Diagnostic.Roots);
    }
}
