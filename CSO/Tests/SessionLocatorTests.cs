namespace SessionOrganiser.Tests;

/// <summary>R03/T07: from a session id to its files — the id check, the transcript
/// under the root, its working directory, its scratchpad.</summary>
public class SessionLocatorTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    private SessionLocator Locator(bool recursive = false, params string[] patterns) =>
        new(_dir.Path, patterns.Length == 0 ? null : patterns, recursive);

    [Theory]
    [InlineData("11111111-2222-3333-4444-555555555555", true)]
    [InlineData("item-1700000000000-123", true)]
    [InlineData("a.b_c-D9", true)]
    [InlineData("", false)]
    [InlineData(null, false)]
    [InlineData("..", false)]
    [InlineData("a..b", false)]
    [InlineData("a/b", false)]
    [InlineData("a\\b", false)]
    [InlineData("a b", false)]
    [InlineData("a\"b", false)]
    [InlineData("a&b", false)]
    [InlineData("a|b", false)]
    [InlineData("a;b", false)]
    [InlineData("é", false)]
    public void Ids_are_held_to_a_safe_character_set(string? id, bool ok) => Assert.Equal(ok, SessionLocator.IsSafeId(id));

    [Fact]
    public void Ids_longer_than_128_characters_are_refused()
    {
        Assert.True(SessionLocator.IsSafeId(new string('a', 128)));
        Assert.False(SessionLocator.IsSafeId(new string('a', 129)));
    }

    [Fact]
    public void Resolve_takes_the_exact_jsonl_first_then_other_patterns_case_insensitively()
    {
        File.WriteAllText(Path.Combine(_dir.Path, "abc.jsonl"), "");
        File.WriteAllText(Path.Combine(_dir.Path, "ABC.txt"), "");
        File.WriteAllText(Path.Combine(_dir.Path, "def.txt"), "");
        var locator = Locator(false, "*.jsonl", "*.txt");

        Assert.Equal(Path.Combine(_dir.Path, "abc.jsonl"), locator.Resolve("abc"));
        Assert.Equal(Path.Combine(_dir.Path, "def.txt"), locator.Resolve("DEF"));
        Assert.Null(Locator(false, "*.jsonl").Resolve("def"));
        Assert.Null(locator.Resolve("nothing"));
    }

    [Fact]
    public void Resolve_looks_into_subfolders_only_when_asked_and_refuses_bad_input()
    {
        var sub = _dir.Sub("nested");
        File.WriteAllText(Path.Combine(sub, "deep.jsonl"), "");

        Assert.Null(Locator().Resolve("deep"));
        Assert.Equal(Path.Combine(sub, "deep.jsonl"), Locator(recursive: true).Resolve("deep"));
        Assert.Null(new SessionLocator(Path.Combine(_dir.Path, "missing"), null, true).Resolve("deep"));   // a root that is gone
        Assert.Null(Locator().Resolve("../deep"));                                                           // an unsafe id never touches the disk
        Assert.Null(Locator().Resolve(null));
        Assert.Null(new SessionLocator("", null, false).Resolve("deep"));                                    // no root configured
    }

    [Fact]
    public void Conventional_path_and_project_name_come_off_the_root()
    {
        var locator = new SessionLocator(@"C:\Users\me\.claude\projects\C--build\", null, false);
        Assert.Equal(@"C:\Users\me\.claude\projects\C--build\abc.jsonl", locator.ConventionalPath("abc"));
        Assert.Equal("C--build", locator.ProjectName);
        Assert.Equal("", new SessionLocator((string?)null, null, false).ProjectName);
        Assert.Equal(new[] { "*.jsonl" }, locator.Patterns);                              // absent patterns fall back to the default
    }

    [Fact]
    public void For_a_store_copies_its_scan_settings()
    {
        var store = OrganiserStore.CreateDefault(@"C:\root");
        store.SessionFilePatterns = [" *.jsonl ", "*.txt", "*.TXT", ""];
        store.SessionSearchRecursive = true;
        var locator = SessionLocator.For(store);
        Assert.Equal(@"C:\root", locator.Root);
        Assert.Equal(new[] { "*.jsonl", "*.txt" }, locator.Patterns);
        Assert.True(locator.Recursive);
    }

    [Fact]
    public void Several_folders_are_searched_in_order_and_a_file_knows_its_project()
    {
        var a = _dir.Sub(Path.Combine("projects", "C--build"));
        var b = _dir.Sub(Path.Combine("projects", "c--other"));
        File.WriteAllText(Path.Combine(b, "only-in-b.jsonl"), "");
        File.WriteAllText(Path.Combine(a, "in-both.jsonl"), "");
        File.WriteAllText(Path.Combine(b, "in-both.jsonl"), "");
        var temp = Path.Combine(_dir.Path, "t");
        var locator = new SessionLocator(new[] { a, b }, null, false);

        Assert.Equal(Path.Combine(b, "only-in-b.jsonl"), locator.Resolve("only-in-b"));
        Assert.Equal(Path.Combine(a, "in-both.jsonl"), locator.Resolve("in-both"));            // the first folder wins
        Assert.Equal(b, locator.RootOf(Path.Combine(b, "only-in-b.jsonl")));
        Assert.Equal("c--other", locator.ProjectOf(Path.Combine(b, "only-in-b.jsonl")));
        Assert.Null(locator.ProjectOf(Path.Combine(_dir.Path, "elsewhere.jsonl")));
        Assert.Null(locator.ProjectOf(null));
        Assert.Equal(Path.Combine(temp, "claude", "c--other", "only-in-b"), locator.TempWorkspace("only-in-b", temp));
        Assert.Equal(Path.Combine(temp, "claude", "c--other", "new-id"), locator.TempWorkspaceIn("c--other", "new-id", temp));
        Assert.Null(locator.TempWorkspace("nowhere", temp));                                     // two folders, no file: no way to choose
        Assert.Null(locator.TempWorkspaceIn("", "x", temp));
    }

    [Fact]
    public void Project_folders_are_the_subfolders_holding_a_session_file()
    {
        var projects = _dir.Sub("projects");
        File.WriteAllText(Path.Combine(_dir.Sub(Path.Combine("projects", "b-proj")), "x.jsonl"), "");
        _dir.Sub(Path.Combine("projects", "empty"));
        File.WriteAllText(Path.Combine(_dir.Sub(Path.Combine("projects", "a-proj")), "y.jsonl"), "");
        File.WriteAllText(Path.Combine(_dir.Sub(Path.Combine("projects", "notes")), "readme.txt"), "");

        Assert.Equal(new[] { Path.Combine(projects, "a-proj"), Path.Combine(projects, "b-proj") },
            SessionLocator.ProjectFolders(projects, new[] { "*.jsonl" }));
        Assert.Empty(SessionLocator.ProjectFolders(Path.Combine(_dir.Path, "missing"), new[] { "*.jsonl" }));
    }

    [Fact]
    public void ReadCwd_takes_the_first_stamped_record_and_skips_what_is_not_json()
    {
        var p = new TranscriptBuilder()
            .RawLine("not json")
            .RawLine("")
            .RawLine("{\"type\":\"x\"}")
            .User("q", cwd: @"C:\work\here")
            .User("later", cwd: @"C:\elsewhere")
            .WriteTo(_dir.Path);
        Assert.Equal(@"C:\work\here", SessionLocator.ReadCwd(p));
    }

    [Fact]
    public void ReadCwd_gives_up_after_25_lines_and_on_a_missing_file()
    {
        var b = new TranscriptBuilder();
        for (var i = 0; i < 25; i++) b.RawLine("{\"type\":\"x\"}");
        var p = b.User("q", cwd: @"C:\late").WriteTo(_dir.Path);
        Assert.Null(SessionLocator.ReadCwd(p));
        Assert.Null(SessionLocator.ReadCwd(Path.Combine(_dir.Path, "missing.jsonl")));
    }

    [Fact]
    public void The_scratchpad_is_the_deepest_segment_of_the_temp_workspace_that_exists()
    {
        var locator = new SessionLocator(Path.Combine(_dir.Path, "projects", "C--build"), null, false);
        var temp = _dir.Sub("temp");
        var claude = Path.Combine(temp, "claude");
        var project = Path.Combine(claude, "C--build");
        var session = Path.Combine(project, "abc");
        var scratchpad = Path.Combine(session, "scratchpad");

        Assert.Equal(session, locator.TempWorkspace("abc", temp));
        Assert.Null(locator.ScratchpadFor("abc", temp));                      // nothing exists yet

        Directory.CreateDirectory(scratchpad);
        Assert.Equal(scratchpad, locator.ScratchpadFor("abc", temp));
        Directory.Delete(scratchpad);
        Assert.Equal(session, locator.ScratchpadFor("abc", temp));
        Directory.Delete(session);
        Assert.Equal(project, locator.ScratchpadFor("abc", temp));
        Directory.Delete(project);
        Assert.Equal(claude, locator.ScratchpadFor("abc", temp));

        Assert.Null(locator.ScratchpadFor("../abc", temp));                   // an unsafe id
        Assert.Null(new SessionLocator("", null, false).ScratchpadFor("abc", temp));
        Assert.Null(new SessionLocator("", null, false).TempWorkspace("abc", temp));
    }
}
