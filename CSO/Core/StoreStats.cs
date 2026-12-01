using System.IO;

namespace SessionOrganiser;

/// <summary>
/// What the store folder is carrying, for the maintenance panel: the file, its
/// snapshots, the image cache and the log, measured on demand (a folder walk, so
/// the host asks off the UI thread). Never throws; a folder that isn't there
/// counts as empty.
/// </summary>
public static class StoreStats
{
    public static StoreStatsPayload Compute(Store store)
    {
        var (snapshotCount, snapshotBytes) = Measure(store.BackupDirectory, "organiser-*.json", recursive: false);
        var (imageCount, imageBytes) = Measure(store.ImagesDirectory, "*", recursive: true);
        var (_, logBytes) = Measure(store.LogDirectory, "cso-*.log", recursive: false);
        return new StoreStatsPayload(
            SizeOf(store.StorePath), store.StorePath,
            snapshotCount, snapshotBytes, store.BackupDirectory,
            imageCount, imageBytes, logBytes);
    }

    private static long SizeOf(string file)
    {
        try
        {
            var fi = new FileInfo(file);
            return fi.Exists ? fi.Length : 0;
        }
        catch (Exception ex)
        {
            Log.Warn("StoreStats.SizeOf", ex);
            return 0;
        }
    }

    private static (int Count, long Bytes) Measure(string dir, string pattern, bool recursive)
    {
        try
        {
            if (!Directory.Exists(dir)) return (0, 0);
            var count = 0;
            long bytes = 0;
            foreach (var f in Directory.EnumerateFiles(dir, pattern, recursive ? SearchOption.AllDirectories : SearchOption.TopDirectoryOnly))
            {
                count++;
                bytes += new FileInfo(f).Length;
            }
            return (count, bytes);
        }
        catch (Exception ex)
        {
            Log.Warn("StoreStats.Measure", ex);
            return (0, 0);
        }
    }
}
