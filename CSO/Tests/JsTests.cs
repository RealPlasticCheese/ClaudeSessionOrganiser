using System.Diagnostics;

namespace SessionOrganiser.Tests;

/// <summary>Runs the board's JavaScript unit tests (Tests/js, `node --test`) as
/// part of `dotnet test`, when Node is on the PATH. See Tests/README.md.</summary>
public class JsTests
{
    [Fact]
    public void Board_script_unit_tests_pass_under_node()
    {
        var jsDir = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "js"));
        Assert.SkipWhen(!Directory.Exists(jsDir), "Tests/js not found next to the test project");

        ProcessStartInfo psi;
        try
        {
            var files = string.Join(" ", Directory.GetFiles(jsDir, "*.test.js").Select(f => "\"" + Path.GetFileName(f) + "\""));
            psi = new ProcessStartInfo("node", "--test " + files)
            {
                WorkingDirectory = jsDir, RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false,
            };
        }
        catch { Assert.Skip("node not available"); return; }

        Process p;
        try { p = Process.Start(psi)!; }
        catch (Exception ex) { Assert.Skip("node not available: " + ex.Message); return; }

        var stdout = p.StandardOutput.ReadToEnd();
        var stderr = p.StandardError.ReadToEnd();
        Assert.True(p.WaitForExit(120_000), "node --test did not finish");
        Assert.True(p.ExitCode == 0, "node --test failed:\n" + stdout + "\n" + stderr);
    }
}
