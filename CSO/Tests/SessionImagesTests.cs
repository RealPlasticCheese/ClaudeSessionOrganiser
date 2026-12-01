using System.Text.Json;

namespace SessionOrganiser.Tests;

/// <summary>
/// T12: pasted images lifted out of a transcript — the cache
/// (<see cref="SessionImages"/>) and what <see cref="SessionReader.LastExchanges"/>
/// puts in a prompt when it is given one.
/// </summary>
public class SessionImagesTests
{
    // 1x1 PNGs, distinct so they hash differently.
    private const string PngA = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    private const string PngB = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    private static object Img(string data, string media = "image/png") =>
        new { type = "image", source = new { type = "base64", media_type = media, data } };

    private static object Text(string t) => new { type = "text", text = t };

    // ---- the cache ----------------------------------------------------------

    [Fact]
    public void Save_writes_the_bytes_under_the_session_and_returns_the_path()
    {
        using var dir = new TempDir();
        var store = new SessionImages(dir.Path);

        var path = store.Save("sess-1", PngA, "image/png");

        Assert.NotNull(path);
        Assert.True(File.Exists(path));
        Assert.Equal(Path.Combine(dir.Path, "sess-1"), Path.GetDirectoryName(path));
        Assert.Equal(".png", Path.GetExtension(path));
        Assert.Equal(Convert.FromBase64String(PngA), File.ReadAllBytes(path!));
    }

    /// <summary>Notes link to these files by name, so the name must never drift. The
    /// expected values are the first 16 hex characters of each content's SHA-256,
    /// worked out outside .NET (<c>sha256sum</c>).</summary>
    [Fact]
    public void Names_are_the_content_hash_and_never_change()
    {
        using var dir = new TempDir();
        var store = new SessionImages(dir.Path);

        Assert.Equal("c414cd0e204de974.png", Path.GetFileName(store.Save("s", PngA, "image/png")));

        var (uri, error) = store.SaveFileForNotes("item-1", "report.pdf", B64("pdf bytes"));
        Assert.Null(error);
        Assert.Equal("d1cb546b102fab83", Path.GetFileName(Path.GetDirectoryName(new Uri(uri!).LocalPath)));
    }

    [Fact]
    public void Save_is_content_addressed_so_the_same_image_lands_once()
    {
        using var dir = new TempDir();
        var store = new SessionImages(dir.Path);

        var first = store.Save("s", PngA, "image/png");
        var again = store.Save("s", PngA, "image/png");
        var other = store.Save("s", PngB, "image/png");

        Assert.Equal(first, again);
        Assert.NotEqual(first, other);
        Assert.Equal(2, Directory.GetFiles(Path.Combine(dir.Path, "s")).Length);
    }

    [Fact]
    public void Save_refuses_an_unsafe_session_id_and_survives_junk()
    {
        using var dir = new TempDir();
        var store = new SessionImages(dir.Path);

        Assert.Null(store.Save(@"..\..\escape", PngA, "image/png"));
        Assert.Null(store.Save("s/sub", PngA, "image/png"));
        Assert.Null(store.Save("s", "not base64 at all !!", "image/png"));
        Assert.Null(store.Save("s", "", "image/png"));
    }

    [Fact]
    public void An_unrecognised_media_type_is_not_pretended_to_be_a_picture()
    {
        Assert.Equal(".png", SessionImages.ExtensionFor("image/png"));
        Assert.Equal(".jpg", SessionImages.ExtensionFor("IMAGE/JPEG"));
        Assert.Equal(".bin", SessionImages.ExtensionFor("application/pdf"));
        Assert.Equal(".bin", SessionImages.ExtensionFor(null));
    }

    [Fact]
    public void Prune_drops_stale_folders_but_never_one_a_note_points_at()
    {
        using var dir = new TempDir();
        var store = new SessionImages(dir.Path);

        var fresh = store.Save("recent", PngA, "image/png")!;
        var stale = store.Save("stale", PngB, "image/png")!;
        var cited = store.Save("cited", PngA, "image/png")!;
        foreach (var old in new[] { stale, cited })
            File.SetLastWriteTimeUtc(old, DateTime.UtcNow.AddDays(-90));

        var notes = new[] { "some notes with ![image](file:///x/" + Path.GetFileName(cited) + ") in them" };
        store.Prune(notes, TimeSpan.FromDays(60));

        Assert.True(File.Exists(fresh), "a recently written image is not a candidate");
        Assert.True(File.Exists(cited), "an image a card's notes name is never aged out");
        Assert.False(File.Exists(stale), "an old image nothing points at goes");
        Assert.False(Directory.Exists(Path.Combine(dir.Path, "stale")));
    }

    [Fact]
    public void Prune_on_a_cache_that_was_never_written_is_a_no_op()
    {
        using var dir = new TempDir();
        new SessionImages(Path.Combine(dir.Path, "nothing-here")).Prune(Array.Empty<string>(), TimeSpan.Zero);
    }

    // ---- pictures pasted or dropped into a card's notes ---------------------

    [Fact]
    public void SaveForNotes_hands_back_a_reference_the_board_will_draw()
    {
        using var dir = new TempDir();
        var store = new SessionImages(dir.Path);

        var (uri, error) = store.SaveForNotes("item-1727000000000-42", PngA, "image/png");

        Assert.Null(error);
        Assert.NotNull(uri);
        // imgSrc only draws a reference that starts with the root the host sends
        // it, spelled by the same encoder — anything else would stay a link.
        Assert.StartsWith(store.RootUri, uri!, StringComparison.OrdinalIgnoreCase);
        Assert.EndsWith(".png", uri);
        var path = new Uri(uri!).LocalPath;
        Assert.Equal(Path.Combine(dir.Path, "item-1727000000000-42"), Path.GetDirectoryName(path));
        Assert.Equal(Convert.FromBase64String(PngA), File.ReadAllBytes(path));

        // Content-addressed like everything else in the store: the same picture
        // pasted twice is one file and one reference.
        Assert.Equal(uri, store.SaveForNotes("item-1727000000000-42", PngA, "image/png").Uri);
    }

    [Fact]
    public void SaveForNotes_says_why_when_it_will_not_save()
    {
        using var dir = new TempDir();
        var store = new SessionImages(dir.Path);

        Assert.Contains("card", store.SaveForNotes(@"..\escape", PngA, "image/png").Error);
        Assert.Contains("card", store.SaveForNotes(null, PngA, "image/png").Error);
        // Only what the board draws: an SVG or a PDF would land as .bin, a link to a
        // file nothing here can show.
        Assert.Contains("PNG", store.SaveForNotes("s", PngA, "image/svg+xml").Error);
        Assert.Contains("PNG", store.SaveForNotes("s", PngA, "application/pdf").Error);
        Assert.Contains("PNG", store.SaveForNotes("s", PngA, null).Error);
        Assert.Contains("empty", store.SaveForNotes("s", "", "image/png").Error);
        Assert.NotNull(store.SaveForNotes("s", "not base64 at all !!", "image/png").Error);

        // Every refusal comes with no reference and leaves nothing on disk.
        Assert.Null(store.SaveForNotes("s", "", "image/png").Uri);
        Assert.Empty(Directory.GetFileSystemEntries(dir.Path));
    }

    [Fact]
    public void A_picture_saved_for_the_notes_outlives_the_prune_for_as_long_as_a_note_names_it()
    {
        // It is the only copy — no transcript to write it out again from — so the
        // one thing keeping it is the note that names it.
        using var dir = new TempDir();
        var store = new SessionImages(dir.Path);
        var uri = store.SaveForNotes("s1", PngB, "image/png").Uri!;
        var path = new Uri(uri).LocalPath;
        File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddDays(-400));

        store.Prune(new[] { "Before\n\n![image](" + uri + ")\n\nafter" }, TimeSpan.FromDays(60));
        Assert.True(File.Exists(path), "a picture a note names is kept however old it is");

        store.Prune(new[] { "the reference has been taken out" }, TimeSpan.FromDays(60));
        Assert.False(File.Exists(path), "once nothing names it, it ages out like the cache");
    }

    // ---- any other file dropped on a card's notes ---------------------------

    private static string B64(string text) => Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(text));

    [Fact]
    public void SaveFileForNotes_keeps_the_name_in_a_folder_named_by_content()
    {
        using var dir = new TempDir();
        var store = new SessionImages(dir.Path);

        var (uri, error) = store.SaveFileForNotes("item-1727000000000-42", "Quarterly report (final).pdf", B64("pdf bytes"));

        Assert.Null(error);
        Assert.NotNull(uri);
        // It goes into the note between ( and ), so a parenthesis in the name must
        // not survive into the URI and end the link early.
        Assert.DoesNotContain("(", uri);
        Assert.DoesNotContain(")", uri);
        var path = new Uri(uri!).LocalPath;
        Assert.Equal("Quarterly report (final).pdf", Path.GetFileName(path));
        var hashDir = Path.GetDirectoryName(path)!;
        Assert.Matches("^[0-9a-f]{16}$", Path.GetFileName(hashDir));
        Assert.Equal(Path.Combine(dir.Path, "item-1727000000000-42"), Path.GetDirectoryName(hashDir));
        Assert.Equal("pdf bytes", File.ReadAllText(path));

        // Following the link shows the file selected in its folder — never runs it.
        Assert.Equal($"/select,\"{path}\"", Shell.RevealArgument(uri));

        // The same file dropped twice is one file; a different one of the same name
        // gets a folder of its own and overwrites nothing.
        Assert.Equal(uri, store.SaveFileForNotes("item-1727000000000-42", "Quarterly report (final).pdf", B64("pdf bytes")).Uri);
        var other = new Uri(store.SaveFileForNotes("item-1727000000000-42", "Quarterly report (final).pdf", B64("other bytes")).Uri!).LocalPath;
        Assert.NotEqual(path, other);
        Assert.Equal("pdf bytes", File.ReadAllText(path));
        Assert.Equal("other bytes", File.ReadAllText(other));
    }

    [Fact]
    public void SaveFileForNotes_says_why_when_it_will_not_save()
    {
        using var dir = new TempDir();
        var store = new SessionImages(dir.Path);

        Assert.Contains("card", store.SaveFileForNotes(@"..\escape", "a.txt", B64("x")).Error);
        Assert.Contains("card", store.SaveFileForNotes(null, "a.txt", B64("x")).Error);
        Assert.Contains("empty", store.SaveFileForNotes("s", "a.txt", "").Error);
        Assert.Contains("garbled", store.SaveFileForNotes("s", "a.txt", "not base64 at all !!").Error);

        Assert.Null(store.SaveFileForNotes("s", "a.txt", "").Uri);
        Assert.Empty(Directory.GetFileSystemEntries(dir.Path));
    }

    [Theory]
    [InlineData("report.pdf", "report.pdf")]
    [InlineData(@"..\..\escape.txt", "escape.txt")]          // only the last segment, ever
    [InlineData("C:/Windows/win.ini", "win.ini")]
    [InlineData("what?.txt", "what_.txt")]
    [InlineData("a\nb.txt", "a_b.txt")]
    [InlineData("trailing. . ", "trailing")]                // Windows would drop these silently
    [InlineData("CON.txt", "_CON.txt")]
    [InlineData("nul", "_nul")]
    [InlineData("com1.log", "_com1.log")]
    [InlineData("console.txt", "console.txt")]
    [InlineData("PRN", "_PRN")]
    [InlineData("aux.json", "_aux.json")]
    [InlineData("LPT9.txt", "_LPT9.txt")]
    [InlineData("Com3", "_Com3")]
    [InlineData("nul.tar.gz", "_nul.tar.gz")]                // the name before the first dot is what counts
    [InlineData("con .txt", "_con .txt")]                    // ...with its trailing spaces ignored
    [InlineData("COM", "COM")]                               // COM and LPT need their digit
    [InlineData("LPT.txt", "LPT.txt")]
    [InlineData("COM10.txt", "COM10.txt")]
    [InlineData(".gitignore", ".gitignore")]
    [InlineData("..", "file")]
    [InlineData("   ", "file")]
    [InlineData(null, "file")]
    public void SafeFileName_makes_a_dropped_name_fit_to_create(string? name, string expected) =>
        Assert.Equal(expected, SessionImages.SafeFileName(name));

    [Fact]
    public void SafeFileName_cuts_a_long_name_down_and_keeps_its_extension()
    {
        var s = SessionImages.SafeFileName(new string('a', 300) + ".xlsx");
        Assert.Equal(100, s.Length);
        Assert.EndsWith("a.xlsx", s);
    }

    [Fact]
    public void A_dropped_file_outlives_the_prune_for_as_long_as_a_note_links_to_it()
    {
        using var dir = new TempDir();
        var store = new SessionImages(dir.Path);
        var uri = store.SaveFileForNotes("s1", "My notes.txt", B64("hello")).Uri!;
        var path = new Uri(uri).LocalPath;

        // Freshly written and named by nothing: a card folder holding only documents
        // is not mistaken for an empty one.
        store.Prune(Array.Empty<string>(), TimeSpan.FromDays(60));
        Assert.True(File.Exists(path), "a file just dropped is not a candidate");

        // The link carries the name percent-encoded; its hash folder is what's found.
        File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddDays(-400));
        Assert.Contains("My%20notes.txt", uri);
        store.Prune(new[] { "See [My notes.txt](" + uri + ")" }, TimeSpan.FromDays(60));
        Assert.True(File.Exists(path), "a file a note links to is kept however old it is");

        store.Prune(new[] { "the link has been taken out" }, TimeSpan.FromDays(60));
        Assert.False(Directory.Exists(Path.Combine(dir.Path, "s1")), "once nothing links to it, it ages out like the cache");
    }

    // ---- what the reader puts in a prompt -----------------------------------

    [Fact]
    public void Without_a_store_the_reader_still_only_counts_the_images()
    {
        using var dir = new TempDir();
        var file = new TranscriptBuilder()
            .UserBlocks("2026-01-01T00:00:00Z", @"C:\build", Text("two shots"), Img(PngA), Img(PngB))
            .Assistant("ok")
            .WriteTo(dir.Sub("t"));

        var ex = SessionReader.LastExchanges(file, 5, 0, out _);

        Assert.Equal("two shots\n\n[2 images]", Assert.Single(ex).Prompt);
    }

    [Fact]
    public void With_a_store_each_image_is_written_out_and_named_as_a_markdown_image()
    {
        using var dir = new TempDir();
        var images = new SessionImages(dir.Sub("cache"));
        var file = new TranscriptBuilder()
            .UserBlocks("2026-01-01T00:00:00Z", @"C:\build", Text("two shots"), Img(PngA), Img(PngB))
            .Assistant("ok")
            .WriteTo(dir.Sub("t"), "sess-9");

        var prompt = Assert.Single(SessionReader.LastExchanges(file, 5, 0, out _, images)).Prompt!;

        Assert.StartsWith("two shots\n\n", prompt);
        var written = Directory.GetFiles(Path.Combine(images.Root, "sess-9"));
        Assert.Equal(2, written.Length);
        foreach (var w in written)
            Assert.Contains("(" + SessionReader.FileUri(w) + ")", prompt);
        Assert.Contains("![image 1](file:///", prompt);
        Assert.Contains("![image 2](file:///", prompt);
    }

    [Fact]
    public void A_single_image_is_named_in_the_singular()
    {
        using var dir = new TempDir();
        var images = new SessionImages(dir.Sub("cache"));
        var file = new TranscriptBuilder()
            .UserBlocks("2026-01-01T00:00:00Z", @"C:\build", Img(PngA))
            .Assistant("ok")
            .WriteTo(dir.Sub("t"), "sess-1");

        var prompt = Assert.Single(SessionReader.LastExchanges(file, 5, 0, out _, images)).Prompt!;

        Assert.StartsWith("![image](file:///", prompt);
        Assert.DoesNotContain("image 1", prompt);
    }

    [Fact]
    public void An_image_riding_with_a_tool_result_is_the_tools_and_is_never_written()
    {
        using var dir = new TempDir();
        var images = new SessionImages(dir.Sub("cache"));
        var file = new TranscriptBuilder()
            .User("a real prompt", "2026-01-01T00:00:00Z")
            .Assistant("ok", "2026-01-01T00:00:01Z")
            .UserBlocks("2026-01-01T00:00:02Z", @"C:\build",
                        new { type = "tool_result", tool_use_id = "toolu_1", content = "ok" }, Img(PngA))
            .WriteTo(dir.Sub("t"), "sess-2");

        var ex = SessionReader.LastExchanges(file, 5, 0, out _, images);

        Assert.Equal("a real prompt", Assert.Single(ex).Prompt);
        Assert.False(Directory.Exists(Path.Combine(images.Root, "sess-2")));
    }

    [Fact]
    public void An_image_that_cannot_be_written_is_named_rather_than_lost()
    {
        using var dir = new TempDir();
        var file = new TranscriptBuilder()
            .UserBlocks("2026-01-01T00:00:00Z", @"C:\build", Text("look"), Img(PngA), Img(PngB))
            .Assistant("ok")
            .WriteTo(dir.Sub("t"), "sess-3");

        var prompt = Assert.Single(SessionReader.LastExchanges(file, 5, 0, out _, new RefusingStore())).Prompt!;

        Assert.Equal("look\n\n[image 1] [image 2]", prompt);
    }

    [Fact]
    public void The_backward_and_forward_reads_agree_about_images()
    {
        using var dir = new TempDir();
        var images = new SessionImages(dir.Sub("cache"));
        var file = new TranscriptBuilder()
            .UserBlocks("2026-01-01T00:00:00Z", @"C:\build", Text("shot"), Img(PngA))
            .Assistant("ok")
            .WriteTo(dir.Sub("t"), "sess-4");

        // count >= 1 reads from the end; count 0 ("Max") walks forward.
        var backward = SessionReader.LastExchanges(file, 5, 0, out _, images);
        var forward = SessionReader.LastExchanges(file, 0, 0, out _, images);

        Assert.Equal(backward[0].Prompt, forward[0].Prompt);
    }

    [Fact]
    public void The_tail_cache_does_not_hand_an_imageless_read_to_a_caller_that_asked_for_images()
    {
        using var dir = new TempDir();
        var images = new SessionImages(dir.Sub("cache"));
        var file = new TranscriptBuilder()
            .UserBlocks("2026-01-01T00:00:00Z", @"C:\build", Img(PngA))
            .Assistant("ok")
            .WriteTo(dir.Sub("t"), "sess-5");

        var plain = SessionReader.LastExchanges(file, 5, 0, out _)[0].Prompt;
        var rich = SessionReader.LastExchanges(file, 5, 0, out _, images)[0].Prompt;

        Assert.Equal("[image]", plain);
        Assert.StartsWith("![image](file:///", rich);
    }

    [Fact]
    public void A_file_uri_keeps_brackets_out_of_the_markdown_target()
    {
        var uri = SessionReader.FileUri(@"C:\tmp\a (copy)\x.png");
        Assert.DoesNotContain("(", uri);
        Assert.DoesNotContain(")", uri);
        Assert.StartsWith("file:///C:/tmp/", uri);
    }

    /// <summary>A store that can't write — a full disk, a locked folder. The reader
    /// must name the images rather than drop them.</summary>
    private sealed class RefusingStore : IImageStore
    {
        public string? Save(string sessionId, string base64, string? mediaType) => null;
    }
}
