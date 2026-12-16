using System.Diagnostics;
using System.IO;
using System.Runtime.Versioning;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace SessionOrganiser;

/// <summary>
/// The app's shell-outs, in two halves. The pure half decides what would run —
/// which URLs may reach the browser, what a note's path becomes as an
/// <c>explorer.exe</c> argument, the <c>vscode://</c> URIs, the Claude CLI
/// command line — and is tested. The launchers hand those to the OS, log a
/// refusal, and never throw: a link that didn't open is not worth crashing the
/// board over.
/// </summary>
public static partial class Shell
{
    // ---- What would run --------------------------------------------------------

    /// <summary>
    /// Whether a link from a card's notes may be opened. Notes are user-authored
    /// text, often pasted, so the URL is untrusted: only http, https and mailto
    /// ever reach the shell. Anything else — a scheme that could launch a program,
    /// a relative path — is refused. Local and UNC paths take the other door,
    /// <see cref="RevealArgument"/>, which shows them without running them.
    /// </summary>
    public static bool IsAllowedExternalUrl(string? url, out Uri? uri)
    {
        uri = null;
        if (string.IsNullOrWhiteSpace(url) || !Uri.TryCreate(url, UriKind.Absolute, out var parsed)) return false;
        if (parsed.Scheme != Uri.UriSchemeHttp &&
            parsed.Scheme != Uri.UriSchemeHttps &&
            parsed.Scheme != Uri.UriSchemeMailto) return false;
        uri = parsed;
        return true;
    }

    /// <summary>
    /// The <c>explorer.exe</c> argument that shows a local or UNC path from a
    /// card's notes, or null if the path can't be trusted. The thing at the end
    /// of a pasted path can be an .exe, a .ps1 or a .lnk, so it is never handed to
    /// the shell to <i>open</i>: a file is revealed with <c>/select</c>
    /// (highlighted in its folder, not run), a folder is opened, and a path that
    /// no longer exists falls back to the nearest folder above it that does. A
    /// quote would close the quoted argument and let the rest become further
    /// arguments; a control character has no business in a path; a relative path
    /// has no meaning here — none of those is worth trying to sanitise.
    /// </summary>
    public static string? RevealArgument(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        path = path.Trim();

        // A file: URI names a path; anything else with a scheme is not our business.
        if (path.StartsWith("file:", StringComparison.OrdinalIgnoreCase))
        {
            if (!Uri.TryCreate(path, UriKind.Absolute, out var fileUri) || !fileUri.IsFile) return null;
            path = fileUri.LocalPath;
        }

        foreach (var ch in path)
            if (ch == '"' || char.IsControl(ch)) return null;
        if (path.IndexOfAny(Path.GetInvalidPathChars()) >= 0) return null;
        if (!Path.IsPathRooted(path)) return null;

        string full;
        try { full = Path.GetFullPath(path); }
        catch (Exception ex) { Log.Warn("Shell.RevealArgument", ex); return null; }

        if (File.Exists(full)) return $"/select,\"{full}\"";

        // Walk up until something exists. A note often outlives the file it names,
        // and its folder is still where you wanted to be.
        var dir = Directory.Exists(full) ? full : Path.GetDirectoryName(full);
        while (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) dir = Path.GetDirectoryName(dir);
        if (string.IsNullOrEmpty(dir)) return null;
        // "C:\tmp\" would escape its own closing quote — trim the separator off
        // anything longer than a bare root.
        if (dir.Length > 3) dir = dir.TrimEnd('\\', '/');
        return $"\"{dir}\"";
    }

    /// <summary>
    /// A path wrapped in double quotes when it has to be to survive being pasted on
    /// a command line: any whitespace, or one of the characters <c>cmd /?</c> lists
    /// as needing quotes (<c>&amp;()[]{}^=;!'+,`~</c>). Anything else comes back
    /// as it is, so an ordinary path stays as plain to read as the bare copy.
    /// </summary>
    public static string QuotePathIfNeeded(string path)
    {
        foreach (var ch in path)
            if (char.IsWhiteSpace(ch) || "&()[]{}^=;!'+,`~".Contains(ch))
                return $"\"{path}\"";
        return path;
    }

    /// <summary>
    /// <c>vscode://file/&lt;path&gt;:&lt;line&gt;:&lt;col&gt;</c> with every path segment
    /// percent-encoded (spaces, #, ?, &amp;, +, non-ASCII — the root is user-chosen, so
    /// any of them can appear). The drive letter's colon and the separators stay
    /// literal; backslashes become forward slashes, which VS Code's handler expects.
    /// Line and column are floored at 1.
    /// </summary>
    public static string BuildVsCodeFileUri(string fullPath, int line, int col)
    {
        if (line < 1) line = 1;
        if (col < 1) col = 1;
        var unc = fullPath.StartsWith(@"\\", StringComparison.Ordinal);
        var parts = fullPath.Split('\\', '/');
        var sb = new StringBuilder("vscode://file/");
        for (var i = 0; i < parts.Length; i++)
        {
            if (i > 0) sb.Append('/');
            var isDrive = i == 0 && parts[i].Length == 2 && parts[i][1] == ':';
            var isUncLead = unc && i < 2 && parts[i].Length == 0;
            sb.Append(isDrive || isUncLead ? parts[i] : Uri.EscapeDataString(parts[i]));
        }
        return sb.Append(':').Append(line).Append(':').Append(col).ToString();
    }

    /// <summary>
    /// The Claude Code extension's URI: with an id, VS Code focuses its window and
    /// resumes that session in the extension panel; without one it starts a fresh
    /// conversation. If VS Code isn't running, the dispatch launches it.
    /// </summary>
    public static string VsCodeSessionUri(string? id) =>
        "vscode://anthropic.claude-code/open" + (string.IsNullOrEmpty(id) ? "" : "?session=" + id);

    /// <summary>The fork dialog allows a multi-line prompt: line endings are
    /// normalised and the whole thing kept comfortably inside Windows' command-line
    /// limits.</summary>
    public static string NormaliseForkPrompt(string? prompt)
    {
        var p = (prompt ?? "").Replace("\r\n", "\n").Replace('\r', '\n').Trim();
        if (p.Length > 4000) p = p[..4000].Trim();
        return p;
    }

    /// <summary>
    /// A prompt as it can travel through <c>cmd.exe</c>, whose quoting has no safe
    /// escapes: flattened to one line, double quotes turned to singles, and a
    /// trailing backslash — which would swallow the closing quote under the CLI's
    /// MSVC-style argument parsing — given a space after it. (A literal %VAR% can
    /// still expand if such a variable exists; harmless for a prompt.)
    /// </summary>
    public static string FlattenForCmd(string prompt)
    {
        var flat = prompt.Replace('\n', ' ').Replace('"', '\'').Trim();
        if (flat.EndsWith('\\')) flat += " ";
        return flat;
    }

    /// <summary>
    /// How to start <c>claude --resume &lt;id&gt; --fork-session --session-id &lt;newId&gt; ["prompt"]</c>
    /// in a terminal of its own. A real executable is launched directly, with
    /// ArgumentList doing the escaping — the only route that carries a multi-line
    /// prompt intact (cmd treats a newline as end-of-command); a console app started
    /// from a GUI process gets its own console window, which closes when the CLI
    /// exits. An npm-style <c>claude.cmd</c> shim (or the bare word, when nothing
    /// was found) has to go through <c>cmd /k</c>, which keeps the window open so
    /// cmd's own "not recognized" stays readable; the whole command is wrapped in an
    /// extra pair of quotes, cmd's documented rule for a command line that itself
    /// starts with one. The terminal starts in <paramref name="cwd"/> when that
    /// folder exists, so the fork keeps working on the same project.
    /// </summary>
    public static ProcessStartInfo ForkLaunch(string claude, string id, string newId, string? prompt, string? cwd)
    {
        var text = NormaliseForkPrompt(prompt);
        ProcessStartInfo psi;
        if (claude.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
        {
            psi = new ProcessStartInfo(claude) { UseShellExecute = false };
            psi.ArgumentList.Add("--resume");
            psi.ArgumentList.Add(id);
            psi.ArgumentList.Add("--fork-session");
            psi.ArgumentList.Add("--session-id");
            psi.ArgumentList.Add(newId);
            if (text.Length > 0) psi.ArgumentList.Add(text);
        }
        else
        {
            var flat = FlattenForCmd(text);
            var args = $"--resume {id} --fork-session --session-id {newId}";
            if (flat.Length > 0) args += $" \"{flat}\"";
            psi = new ProcessStartInfo("cmd.exe", $"/k \"\"{claude}\" {args}\"") { UseShellExecute = true };
        }
        if (cwd != null && Directory.Exists(cwd))
            psi.WorkingDirectory = cwd;
        return psi;
    }

    /// <summary>
    /// Locate the Claude CLI. A standalone install on PATH wins; otherwise the
    /// newest installed Claude Code VS Code extension, which bundles the same
    /// binary at <c>resources\native-binary\claude.exe</c>. If neither is found,
    /// the bare word "claude" is returned and cmd prints its own "not recognized"
    /// into the kept-open window — the clearest failure signal available without a
    /// dialog. The two roots can be supplied for a test; they default to the
    /// process PATH and <c>%UserProfile%\.vscode\extensions</c>.
    /// </summary>
    public static string ResolveClaudeCli(string? pathVariable = null, string? extensionsDir = null)
    {
        foreach (var dir in (pathVariable ?? Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            if (string.IsNullOrWhiteSpace(dir)) continue;
            foreach (var name in new[] { "claude.exe", "claude.cmd" })
            {
                try
                {
                    var p = Path.Combine(dir.Trim(), name);
                    if (File.Exists(p)) return p;
                }
                catch (Exception ex)
                {
                    Log.Warn("Shell.ResolveClaudeCli", ex);
                    // A malformed PATH entry — skip it.
                }
            }
        }

        try
        {
            var ext = extensionsDir ?? Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".vscode", "extensions");
            var best = Directory.EnumerateDirectories(ext, "anthropic.claude-code-*")
                .Select(d => new { Dir = d, Exe = Path.Combine(d, "resources", "native-binary", "claude.exe") })
                .Where(x => File.Exists(x.Exe))
                .OrderByDescending(x => ExtensionVersion(x.Dir))
                .FirstOrDefault();
            if (best != null) return best.Exe;
        }
        catch (Exception ex)
        {
            Log.Warn("Shell.ResolveClaudeCli", ex);
            // No extensions folder — fall through to the bare word.
        }

        return "claude";
    }

    /// <summary>
    /// The version embedded in a Claude Code extension folder name
    /// ("anthropic.claude-code-2.1.251-win32-x64" → 2.1.251), so folders compare
    /// as versions rather than strings (where "2.1.9" would beat "2.1.100").
    /// </summary>
    public static Version ExtensionVersion(string dir)
    {
        var m = ExtensionFolderVersion.Match(Path.GetFileName(dir));
        return m.Success && Version.TryParse(m.Groups[1].Value, out var v) ? v : new Version(0, 0);
    }

    [GeneratedRegex(@"claude-code-(\d+(?:\.\d+)+)")]
    private static partial Regex ExtensionFolderVersion { get; }

    /// <summary>
    /// A Chromium browser that can show a page as an app window (<see cref="AppWindowLaunch"/>):
    /// no tabs and no address bar, just a title bar — as close as a browser comes to
    /// the desktop app's own window. Chrome first — a <c>CSO_CHROME</c> override, then
    /// where Windows says it is installed, then the usual folders — and then Edge,
    /// which every Windows 11 machine has. Null when there is neither.
    /// <paramref name="candidates"/> replaces the search, for a test.
    /// </summary>
    public static string? ResolveAppBrowser(IEnumerable<string?>? candidates = null)
    {
        foreach (var candidate in candidates ?? AppBrowserCandidates())
        {
            var path = candidate?.Trim().Trim('"');
            if (!string.IsNullOrEmpty(path) && File.Exists(path)) return path;
        }
        return null;
    }

    private static IEnumerable<string?> AppBrowserCandidates()
    {
        var roots = new[] { Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.LocalApplicationData };

        yield return Environment.GetEnvironmentVariable("CSO_CHROME");
        if (OperatingSystem.IsWindows())
        {
            yield return RegisteredAppPath(Registry.CurrentUser, "chrome.exe");
            yield return RegisteredAppPath(Registry.LocalMachine, "chrome.exe");
        }
        foreach (var root in roots)
            yield return Path.Combine(Environment.GetFolderPath(root), "Google", "Chrome", "Application", "chrome.exe");
        if (OperatingSystem.IsWindows())
        {
            yield return RegisteredAppPath(Registry.CurrentUser, "msedge.exe");
            yield return RegisteredAppPath(Registry.LocalMachine, "msedge.exe");
        }
        foreach (var root in roots)
            yield return Path.Combine(Environment.GetFolderPath(root), "Microsoft", "Edge", "Application", "msedge.exe");
    }

    /// <summary>Where Windows' App Paths say <paramref name="exe"/> is installed.</summary>
    [SupportedOSPlatform("windows")]
    private static string? RegisteredAppPath(RegistryKey hive, string exe)
    {
        try
        {
            using var key = hive.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + exe);
            return key?.GetValue(null) as string;
        }
        catch (Exception ex)
        {
            Log.Warn("Shell.RegisteredAppPath", ex);
            return null;
        }
    }

    /// <summary>
    /// How to open <paramref name="url"/> in an app window of <paramref name="browser"/>:
    /// <c>--app=&lt;url&gt;</c> as one argument, quoted by ArgumentList, never through
    /// a shell. It goes to the browser the person already runs, so the window shares
    /// that profile — and the board's cookie with it, once the link has been used.
    /// </summary>
    public static ProcessStartInfo AppWindowLaunch(string browser, string url)
    {
        var psi = new ProcessStartInfo(browser) { UseShellExecute = false };
        psi.ArgumentList.Add("--app=" + url);
        return psi;
    }

    // ---- Running it ---------------------------------------------------------------

    /// <summary>Open an allowed link in the default browser; anything else is dropped.</summary>
    public static void OpenUrl(string? url)
    {
        if (IsAllowedExternalUrl(url, out var uri))
            Launch(uri!.AbsoluteUri, "Shell.OpenUrl");
    }

    /// <summary>Show a path from a note in Explorer, never running it.</summary>
    public static void RevealPath(string? path)
    {
        if (RevealArgument(path) is { } argument)
            OpenInExplorer(argument);
    }

    /// <summary>Run <c>explorer.exe</c> with an argument built by this class.</summary>
    public static void OpenInExplorer(string argument) =>
        Start(new ProcessStartInfo("explorer.exe", argument) { UseShellExecute = true }, "Shell.OpenInExplorer");

    /// <summary>Hand a file or URI to the shell to open with whatever handles it.</summary>
    public static void Launch(string target, string area) =>
        Start(new ProcessStartInfo(target) { UseShellExecute = true }, area);

    /// <summary>Start a process, best-effort: a failure is logged under
    /// <paramref name="area"/> and never thrown.</summary>
    public static void Start(ProcessStartInfo psi, string area)
    {
        try
        {
            Process.Start(psi);
        }
        catch (Exception ex)
        {
            Log.Warn(area, ex);
        }
    }
}
