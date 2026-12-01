using System.Runtime.CompilerServices;

namespace SessionOrganiser.Tests.Fixtures;

/// <summary>
/// Points the diagnostic log at a scratch folder for the whole test run, before
/// any test executes. A test that exercises a failure path (a locked transcript,
/// a bad reflog) writes a line to <see cref="Log.Directory"/>; without this it
/// would land beside the real organiser.json.
/// </summary>
public static class TestLog
{
    public static string Directory { get; } =
        Path.Combine(Path.GetTempPath(), "cso-tests", "logs-" + Guid.NewGuid().ToString("N"));

    [ModuleInitializer]
    internal static void Redirect() => Log.Directory = Directory;
}
