namespace SessionOrganiser.Tests;

/// <summary>B06: the tiered snapshot planner.</summary>
public class SnapshotRetentionTests
{
    private static string Name(DateTime local) => $@"C:\b\organiser-{local:yyyyMMdd-HHmmss}.json";

    [Fact]
    public void Everything_in_last_two_hours_is_kept()
    {
        var now = new DateTime(2026, 3, 10, 15, 0, 0);
        var files = Enumerable.Range(0, 24).Select(i => Name(now.AddMinutes(-5 * i))).ToList();
        Assert.Empty(Store.PlanPrune(files, now));
    }

    [Fact]
    public void Older_than_two_hours_thins_to_one_per_hour_then_day_then_week()
    {
        var now = new DateTime(2026, 3, 10, 15, 0, 0);
        // 200 snapshots, every 10.8 hours back over 90 days
        var files = Enumerable.Range(0, 200).Select(i => Name(now.AddMinutes(-i * 648))).ToList();
        var deleted = Store.PlanPrune(files, now);
        var kept = files.Except(deleted).ToList();

        Assert.True(kept.Count < files.Count);
        Assert.True(kept.Count <= 24 + 24 + 30 + 52);
        // Nothing newer than a day was dropped (10.8 h spacing puts at most one per hour bucket).
        Assert.DoesNotContain(deleted, f => (now - Parse(f)).TotalHours < 24);
        // Day tier: one keeper per calendar-day bucket between 1 and 30 days.
        var dayTier = kept.Where(f => (now - Parse(f)).TotalDays is > 1 and <= 30).ToList();
        Assert.Equal(dayTier.Count, dayTier.Select(f => Parse(f).Ticks / TimeSpan.TicksPerDay).Distinct().Count());
        Assert.InRange(dayTier.Count, 28, 30);
        // Week tier: 30–90 days ago is ~8.6 weeks, so 8–10 keepers depending on bucket alignment.
        var weekTier = kept.Count(f => (now - Parse(f)).TotalDays > 30);
        Assert.InRange(weekTier, 8, 10);
        // Newest first is preserved for recovery order (filenames still sort chronologically).
        Assert.Equal(kept.OrderByDescending(f => f).ToList(), kept.OrderByDescending(Parse).ToList());
    }

    [Fact]
    public void Newest_in_bucket_is_the_keeper()
    {
        var now = new DateTime(2026, 3, 10, 15, 0, 0);
        var a = Name(now.AddHours(-5).AddMinutes(-10));   // 14 Mar bucket 09:xx, older
        var b = Name(now.AddHours(-5).AddMinutes(-2));    // same hour bucket, newer
        var deleted = Store.PlanPrune(new[] { a, b }, now);
        Assert.Equal(new[] { a }, deleted);
    }

    [Fact]
    public void Beyond_a_year_is_deleted_and_unstamped_names_are_ignored()
    {
        var now = new DateTime(2026, 3, 10, 15, 0, 0);
        var old = Name(now.AddDays(-400));
        var junk = @"C:\b\organiser-notastamp.json";
        var deleted = Store.PlanPrune(new[] { old, junk, Name(now) }, now);
        Assert.Equal(new[] { old }, deleted);
    }

    private static DateTime Parse(string path) =>
        DateTime.ParseExact(Path.GetFileNameWithoutExtension(path).Substring("organiser-".Length), "yyyyMMdd-HHmmss", null);
}
