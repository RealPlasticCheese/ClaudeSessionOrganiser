namespace SessionOrganiser.Tests;

/// <summary>E05: measuring what the store folder holds.</summary>
public class StoreStatsTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    private static void Write(string path, int bytes)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllBytes(path, new byte[bytes]);
    }

    [Fact]
    public void Counts_and_sizes_each_part_of_the_folder()
    {
        var store = new Store(_dir.Path);
        Write(store.StorePath, 1000);
        Write(Path.Combine(store.BackupDirectory, "organiser-20260101-100000.json"), 300);
        Write(Path.Combine(store.BackupDirectory, "organiser-20260102-100000.json"), 400);
        Write(Path.Combine(store.BackupDirectory, "notes.txt"), 99);                         // not a snapshot
        Write(Path.Combine(store.ImagesDirectory, "s1", "a.png"), 10);
        Write(Path.Combine(store.ImagesDirectory, "s2", "b.png"), 20);
        Write(Path.Combine(store.LogDirectory, "cso-20260101.log"), 5);
        Write(Path.Combine(store.LogDirectory, "other.txt"), 7);                             // not a log

        var s = StoreStats.Compute(store);

        Assert.Equal(1000, s.StoreBytes);
        Assert.Equal(store.StorePath, s.StorePath);
        Assert.Equal((2, 700L), (s.SnapshotCount, s.SnapshotBytes));
        Assert.Equal(store.BackupDirectory, s.BackupDirectory);
        Assert.Equal((2, 30L), (s.ImageCount, s.ImageBytes));
        Assert.Equal(5, s.LogBytes);
    }

    [Fact]
    public void An_empty_or_missing_folder_measures_as_zero()
    {
        var s = StoreStats.Compute(new Store(Path.Combine(_dir.Path, "nothing-here")));
        Assert.Equal((0L, 0, 0L, 0, 0L, 0L), (s.StoreBytes, s.SnapshotCount, s.SnapshotBytes, s.ImageCount, s.ImageBytes, s.LogBytes));
    }
}
