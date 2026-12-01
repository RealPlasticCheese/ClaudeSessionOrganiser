namespace SessionOrganiser.Tests;

/// <summary>T07: the formatting helpers behind the window title and the zoom
/// bounds. Nothing here opens a window.</summary>
public class HostHelperTests
{
    [Theory]
    [InlineData(double.NaN, 1.0)]
    [InlineData(0, 1.0)]
    [InlineData(-2, 1.0)]
    [InlineData(0.1, 0.5)]
    [InlineData(9, 3.0)]
    [InlineData(1.3, 1.3)]
    public void Zoom_is_clamped_and_nonsense_means_100_percent(double z, double expected) => Assert.Equal(expected, MainWindow.ClampZoom(z));

    [Fact]
    public void Usage_parts_floor_and_clamp_the_percentage_and_add_the_reset_clock()
    {
        Assert.Null(ClaudeUsage.UsagePart("5h", null, withDay: false));
        Assert.Equal("5h 84%", ClaudeUsage.UsagePart("5h", new ClaudeUsage.UsageWindow(84.9, null), withDay: false));
        Assert.Equal("5h 100%", ClaudeUsage.UsagePart("5h", new ClaudeUsage.UsageWindow(150, null), withDay: false));
        Assert.Equal("5h 0%", ClaudeUsage.UsagePart("5h", new ClaudeUsage.UsageWindow(-3, null), withDay: false));
        Assert.Matches(@"^5h 84% \(\d\d:\d\d\)$", ClaudeUsage.UsagePart("5h", new ClaudeUsage.UsageWindow(84, 1_800_000_000), withDay: false));
        Assert.Matches(@"^7d 84% \(.+ \d\d:\d\d\)$", ClaudeUsage.UsagePart("7d", new ClaudeUsage.UsageWindow(84, 1_800_000_000), withDay: true));
    }

    [Fact]
    public void Usage_clock_converts_the_epoch_to_local_time()
    {
        const long epoch = 1_800_000_000L;
        var local = DateTimeOffset.FromUnixTimeSeconds(epoch).ToLocalTime();
        Assert.Equal(local.ToString("HH:mm"), ClaudeUsage.UsageClock(epoch, withDay: false));
        Assert.Equal(local.ToString("ddd") + " " + local.ToString("HH:mm"), ClaudeUsage.UsageClock(epoch, withDay: true));
        Assert.Null(ClaudeUsage.UsageClock(null, withDay: true));
    }
}
