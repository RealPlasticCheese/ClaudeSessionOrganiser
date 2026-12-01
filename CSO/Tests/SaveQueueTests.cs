using System.Text.Json;

namespace SessionOrganiser.Tests;

/// <summary>P06 (lite): the single background writer behind the store — bursts
/// coalesce to one write of the latest state, outcomes are reported, and a flush
/// waits for the disk.</summary>
public class SaveQueueTests : IDisposable
{
    private readonly TempDir _dir = new();
    private readonly Store _store;
    private readonly SaveQueue _queue;

    public SaveQueueTests()
    {
        _store = new Store(_dir.Path, new TestClock());
        _queue = new SaveQueue(_store);
    }

    public void Dispose() => _dir.Dispose();

    private static OrganiserStore Sample(string note)
    {
        var s = OrganiserStore.CreateDefault(@"C:\root");
        s.Cards["abc"] = new CardState { Notes = note };
        return s;
    }

    private string NoteOnDisk() =>
        JsonDocument.Parse(File.ReadAllText(_store.StorePath)).RootElement.GetProperty("cards").GetProperty("abc").GetProperty("notes").GetString()!;

    [Fact]
    public async Task A_burst_of_saves_lands_as_few_writes_ending_with_the_latest_state()
    {
        for (var i = 0; i < 30; i++) _queue.Enqueue(Sample("note " + i));
        await _queue.FlushAsync();

        Assert.Equal("note 29", NoteOnDisk());
        Assert.InRange(_queue.Written, 1, 29);
        Assert.Equal(30, _queue.Written + _queue.Coalesced);
        Assert.True(_queue.LastWriteOk);
    }

    [Fact]
    public async Task Each_write_is_reported_and_a_failure_says_why()
    {
        var outcomes = new List<(bool Ok, string? Error)>();
        _queue.Completed += (ok, err) => { lock (outcomes) outcomes.Add((ok, err)); };

        _queue.Enqueue(Sample("one"));
        await _queue.FlushAsync();
        Assert.Equal((true, (string?)null), Assert.Single(outcomes));

        File.Delete(_store.StorePath);
        Directory.CreateDirectory(_store.StorePath);                 // a folder where the file should be
        _queue.Enqueue(Sample("two"));
        await _queue.FlushAsync();
        Assert.Equal(2, outcomes.Count);
        Assert.False(outcomes[1].Ok);
        Assert.False(string.IsNullOrEmpty(outcomes[1].Error));
        Assert.False(_queue.LastWriteOk);
    }

    [Fact]
    public async Task Flush_is_complete_when_nothing_is_queued_and_a_later_save_starts_a_new_drain()
    {
        Assert.True(_queue.FlushAsync().IsCompleted);
        _queue.Enqueue(Sample("a"));
        await _queue.FlushAsync();
        _queue.Enqueue(Sample("b"));
        await _queue.FlushAsync();
        Assert.Equal("b", NoteOnDisk());
        Assert.Equal(2, _queue.Written);
    }

    [Fact]
    public async Task Concurrent_callers_never_leave_a_torn_file()
    {
        Parallel.For(0, 64, i => _queue.Enqueue(Sample("n" + i)));
        await _queue.FlushAsync();
        var note = NoteOnDisk();
        Assert.StartsWith("n", note);
        Assert.False(File.Exists(_store.StorePath + ".tmp"));
        Assert.Equal(64, _queue.Written + _queue.Coalesced);
    }

    /// <summary>The drain decides to stop under the lock, so a save arriving as it
    /// stops either joins it or starts the next one — never neither.</summary>
    [Fact]
    public async Task A_save_racing_the_end_of_a_drain_is_never_lost()
    {
        for (var round = 0; round < 100; round++)
        {
            _queue.Enqueue(Sample("first " + round));
            await Task.Run(() => _queue.Enqueue(Sample("last " + round)), TestContext.Current.CancellationToken);
            await _queue.FlushAsync();
            Assert.Equal("last " + round, NoteOnDisk());
        }
        Assert.Equal(200, _queue.Written + _queue.Coalesced);
    }

    [Fact]
    public async Task A_read_only_store_reports_every_save_as_failed()
    {
        File.WriteAllText(_store.StorePath, "{\"schemaVersion\":99,\"root\":\"C:\\\\x\",\"buckets\":[{\"id\":\"b0\",\"name\":\"B\"}],\"cards\":{}}");
        _store.Load();
        Assert.True(_store.ReadOnly);
        string? why = null;
        _queue.Completed += (ok, err) => { if (!ok) why = err; };
        _queue.Enqueue(Sample("x"));
        await _queue.FlushAsync();
        Assert.Contains("v99", why);
        Assert.Equal(0, _queue.Written);
    }

    [Fact]
    public void Serialize_then_SaveJson_is_Save()
    {
        var json = _store.Serialize(Sample("same"));
        Assert.True(_store.SaveJson(json, out var error));
        Assert.Null(error);
        Assert.Equal("same", NoteOnDisk());
        Assert.Equal("same", _store.Load().Cards["abc"].Notes);
    }
}
