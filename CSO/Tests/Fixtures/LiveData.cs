namespace SessionOrganiser.Tests.Fixtures;

/// <summary>Opt-in pointers at real data, read-only. See Tests/README.md.</summary>
public static class LiveData
{
    public static string? Transcripts => Environment.GetEnvironmentVariable("CSO_LIVE_TRANSCRIPTS");
    public static string? Store => Environment.GetEnvironmentVariable("CSO_LIVE_STORE");

    public static void RequireTranscripts() =>
        Assert.SkipWhen(string.IsNullOrEmpty(Transcripts) || !Directory.Exists(Transcripts), "set CSO_LIVE_TRANSCRIPTS to a Claude projects folder");

    public static void RequireStore() =>
        Assert.SkipWhen(string.IsNullOrEmpty(Store) || !Directory.Exists(Store), "set CSO_LIVE_STORE to a copy of the organiser store folder");
}
