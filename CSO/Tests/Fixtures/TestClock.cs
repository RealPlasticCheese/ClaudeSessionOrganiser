namespace SessionOrganiser.Tests.Fixtures;

/// <summary>A clock the test moves by hand. Its local zone is UTC, so the stamps
/// the store writes into file names read straight back as the instant set here.</summary>
public sealed class TestClock : TimeProvider
{
    private DateTimeOffset _now;

    public TestClock(DateTimeOffset now) => _now = now;

    public TestClock() : this(new DateTimeOffset(2026, 3, 10, 15, 0, 0, TimeSpan.Zero)) { }

    public override DateTimeOffset GetUtcNow() => _now;

    public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;

    public void Advance(TimeSpan by) => _now += by;
}
