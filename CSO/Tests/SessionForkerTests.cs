namespace SessionOrganiser.Tests;

/// <summary>R03: forking a session by copying its files.</summary>
public class SessionForkerTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    [Fact]
    public void Copies_the_transcript_under_the_new_id_rewriting_every_occurrence()
    {
        var b = new TranscriptBuilder().User("q").Assistant("a").CustomTitle("t");
        var file = b.WriteTo(_dir.Path);
        var oldId = b.SessionId;
        var newId = Guid.NewGuid().ToString();
        var occurrences = File.ReadAllText(file).Split(oldId).Length - 1;
        Assert.True(occurrences >= 3);

        var target = SessionForker.CopyFork(file, oldId, newId);

        Assert.Equal(Path.Combine(_dir.Path, newId + ".jsonl"), target);
        var text = File.ReadAllText(target!);
        Assert.DoesNotContain(oldId, text);
        Assert.Equal(occurrences, text.Split(newId).Length - 1);
        Assert.Equal(File.ReadAllLines(file).Length, File.ReadAllLines(target!).Length);
        Assert.Contains(oldId, File.ReadAllText(file));                       // the original is untouched
    }

    [Fact]
    public void Copies_the_sidecar_and_temp_workspace_without_overwriting_what_is_there()
    {
        var b = new TranscriptBuilder().User("q");
        var file = b.WriteTo(_dir.Path);
        var oldId = b.SessionId;
        const string newId = "new-fork-id";
        File.WriteAllText(Path.Combine(_dir.Sub(Path.Combine(oldId, "tool-results")), "r1.txt"), "result");
        var temp = _dir.Sub("temp");
        var oldTemp = Path.Combine(temp, "claude", "proj", oldId);
        var newTemp = Path.Combine(temp, "claude", "proj", newId);
        Directory.CreateDirectory(Path.Combine(oldTemp, "scratchpad"));
        File.WriteAllText(Path.Combine(oldTemp, "scratchpad", "notes.md"), "scratch");
        File.WriteAllText(Path.Combine(oldTemp, "scratchpad", "keep.md"), "old");
        Directory.CreateDirectory(Path.Combine(newTemp, "scratchpad"));
        File.WriteAllText(Path.Combine(newTemp, "scratchpad", "keep.md"), "already here");

        Assert.NotNull(SessionForker.CopyFork(file, oldId, newId, oldTemp, newTemp));

        Assert.Equal("result", File.ReadAllText(Path.Combine(_dir.Path, newId, "tool-results", "r1.txt")));
        Assert.Equal("scratch", File.ReadAllText(Path.Combine(newTemp, "scratchpad", "notes.md")));
        Assert.Equal("already here", File.ReadAllText(Path.Combine(newTemp, "scratchpad", "keep.md")));
    }

    [Fact]
    public void Refuses_an_existing_fork_unsafe_ids_the_same_id_and_a_missing_file()
    {
        var b = new TranscriptBuilder().User("q");
        var file = b.WriteTo(_dir.Path);
        File.WriteAllText(Path.Combine(_dir.Path, "taken.jsonl"), "existing");

        Assert.Null(SessionForker.CopyFork(file, b.SessionId, "taken"));
        Assert.Equal("existing", File.ReadAllText(Path.Combine(_dir.Path, "taken.jsonl")));
        Assert.Null(SessionForker.CopyFork(file, b.SessionId, "../escape"));
        Assert.Null(SessionForker.CopyFork(file, "bad id", "fine"));
        Assert.Null(SessionForker.CopyFork(file, b.SessionId, b.SessionId.ToUpperInvariant()));
        Assert.Null(SessionForker.CopyFork(Path.Combine(_dir.Path, "missing.jsonl"), "abc", "def"));
        Assert.False(File.Exists(Path.Combine(_dir.Path, "def.jsonl")));
    }

    [Fact]
    public void The_transcript_can_be_copied_while_the_cli_holds_it_open()
    {
        var b = new TranscriptBuilder().User("q");
        var file = b.WriteTo(_dir.Path);
        using (new FileStream(file, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite))
            Assert.NotNull(SessionForker.CopyFork(file, b.SessionId, "copied-while-open"));
    }
}
