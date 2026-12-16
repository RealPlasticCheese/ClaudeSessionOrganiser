namespace SessionOrganiser.Tests;

/// <summary>R03/T07: the pure half of <see cref="Shell"/> — what would run, never
/// running it.</summary>
public class ShellTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    [Fact]
    public void VsCode_uri_encodes_each_segment_and_keeps_drive_and_separators()
    {
        Assert.Equal("vscode://file/C:/tmp/a%20b%23c%26d%20%C3%A9/x%3Fy.jsonl:12:3", Shell.BuildVsCodeFileUri(@"C:\tmp\a b#c&d é\x?y.jsonl", 12, 3));
    }

    [Fact]
    public void VsCode_uri_floors_line_and_column_at_one_and_encodes_percent()
    {
        Assert.Equal("vscode://file/D:/p%25q/f.jsonl:1:1", Shell.BuildVsCodeFileUri(@"D:\p%q\f.jsonl", 0, -5));
    }

    [Fact]
    public void VsCode_uri_keeps_unc_lead()
    {
        Assert.Equal("vscode://file///server/share/a%20b.jsonl:1:1", Shell.BuildVsCodeFileUri(@"\\server\share\a b.jsonl", 1, 1));
    }

    [Fact]
    public void VsCode_session_uri_resumes_by_id_or_starts_fresh()
    {
        Assert.Equal("vscode://anthropic.claude-code/open?session=abc", Shell.VsCodeSessionUri("abc"));
        Assert.Equal("vscode://anthropic.claude-code/open", Shell.VsCodeSessionUri(null));
        Assert.Equal("vscode://anthropic.claude-code/open", Shell.VsCodeSessionUri(""));
    }

    [Theory]
    [InlineData("https://x.y/z", true)]
    [InlineData("http://x.y", true)]
    [InlineData("mailto:a@b.c", true)]
    [InlineData("file:///C:/x.exe", false)]
    [InlineData("javascript:alert(1)", false)]
    [InlineData("vscode://x", false)]
    [InlineData("ms-settings:display", false)]
    [InlineData("/relative", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void Only_web_and_mail_links_may_open(string? url, bool ok)
    {
        Assert.Equal(ok, Shell.IsAllowedExternalUrl(url, out var uri));
        Assert.Equal(ok, uri is not null);
    }

    [Fact]
    public void Reveal_selects_a_file_opens_a_folder_and_walks_up_to_what_exists()
    {
        var file = Path.Combine(_dir.Path, "note.txt");
        File.WriteAllText(file, "");
        Assert.Equal($"/select,\"{file}\"", Shell.RevealArgument(file));
        Assert.Equal($"\"{_dir.Path}\"", Shell.RevealArgument(_dir.Path));
        Assert.Equal($"\"{_dir.Path}\"", Shell.RevealArgument(_dir.Path + "\\"));                          // trailing separator trimmed
        Assert.Equal($"\"{_dir.Path}\"", Shell.RevealArgument(Path.Combine(_dir.Path, "gone", "deeper.txt")));
        Assert.Equal($"/select,\"{file}\"", Shell.RevealArgument(new Uri(file).AbsoluteUri));               // a file: URI names a path
        Assert.Equal("\"C:\\\"", Shell.RevealArgument(@"C:\"));                                              // a bare root keeps its separator
    }

    [Theory]
    [InlineData(@"C:\x\a""b")]
    [InlineData("C:\\x\\a\tb")]
    [InlineData(@"relative\path")]
    [InlineData("https://x.y/z")]
    [InlineData("")]
    [InlineData(null)]
    public void Reveal_refuses_what_it_cannot_trust(string? path) => Assert.Null(Shell.RevealArgument(path));

    [Fact]
    public void Fork_prompt_is_normalised_capped_and_flattened_for_cmd()
    {
        Assert.Equal("a\nb\nc", Shell.NormaliseForkPrompt(" a\r\nb\rc \n"));
        Assert.Equal("", Shell.NormaliseForkPrompt(null));
        Assert.Equal(4000, Shell.NormaliseForkPrompt(new string('x', 5000)).Length);
        Assert.Equal("say 'hi' 2\\ ", Shell.FlattenForCmd("say \"hi\"\n2\\"));
    }

    [Theory]
    [InlineData(@"C:\Users\you\.claude\projects\C--build\4d9ffa08.jsonl", @"C:\Users\you\.claude\projects\C--build\4d9ffa08.jsonl")]
    [InlineData(@"C:\Users\Some One\.claude\x.jsonl", "\"C:\\Users\\Some One\\.claude\\x.jsonl\"")]
    [InlineData(@"C:\R&D\x.jsonl", "\"C:\\R&D\\x.jsonl\"")]
    [InlineData(@"C:\Users\me (old)\x.jsonl", "\"C:\\Users\\me (old)\\x.jsonl\"")]
    [InlineData(@"\\server\share\x.jsonl", @"\\server\share\x.jsonl")]
    public void A_path_is_quoted_only_when_a_command_line_would_need_it(string path, string expected)
    {
        Assert.Equal(expected, Shell.QuotePathIfNeeded(path));
    }

    [Fact]
    public void Fork_through_an_exe_keeps_the_prompt_intact_in_the_argument_list()
    {
        var psi = Shell.ForkLaunch(@"C:\tools\claude.exe", "a", "b", "line one\nline two", _dir.Path);
        Assert.Equal(@"C:\tools\claude.exe", psi.FileName);
        Assert.False(psi.UseShellExecute);
        Assert.Equal(new[] { "--resume", "a", "--fork-session", "--session-id", "b", "line one\nline two" }, psi.ArgumentList);
        Assert.Equal(_dir.Path, psi.WorkingDirectory);

        var noPrompt = Shell.ForkLaunch(@"C:\tools\claude.exe", "a", "b", "  ", Path.Combine(_dir.Path, "missing"));
        Assert.Equal(5, noPrompt.ArgumentList.Count);
        Assert.Equal("", noPrompt.WorkingDirectory);                 // a cwd that is gone is not used
    }

    [Fact]
    public void Fork_through_a_cmd_shim_goes_via_cmd_k_with_the_documented_quoting()
    {
        var psi = Shell.ForkLaunch(@"C:\npm\claude.cmd", "a", "b", "say \"hi\"\n2\\", null);
        Assert.Equal("cmd.exe", psi.FileName);
        Assert.True(psi.UseShellExecute);
        Assert.Equal("/k \"\"C:\\npm\\claude.cmd\" --resume a --fork-session --session-id b \"say 'hi' 2\\ \"\"", psi.Arguments);

        Assert.Equal("/k \"\"claude\" --resume a --fork-session --session-id b\"", Shell.ForkLaunch("claude", "a", "b", null, null).Arguments);
    }

    [Fact]
    public void The_cli_is_found_on_path_first_then_in_the_newest_extension_else_the_bare_word()
    {
        var bin = _dir.Sub("bin");
        var ext = _dir.Sub("ext");
        Assert.Equal("claude", Shell.ResolveClaudeCli(pathVariable: $"{_dir.Path};;{bin}", extensionsDir: ext));

        var old = Path.Combine(ext, "anthropic.claude-code-2.1.9-win32-x64", "resources", "native-binary");
        var newer = Path.Combine(ext, "anthropic.claude-code-2.1.100-win32-x64", "resources", "native-binary");
        var empty = Path.Combine(ext, "anthropic.claude-code-3.0.0-win32-x64");       // no binary inside: skipped
        Directory.CreateDirectory(old); Directory.CreateDirectory(newer); Directory.CreateDirectory(empty);
        File.WriteAllText(Path.Combine(old, "claude.exe"), ""); File.WriteAllText(Path.Combine(newer, "claude.exe"), "");
        Assert.Equal(Path.Combine(newer, "claude.exe"), Shell.ResolveClaudeCli(pathVariable: bin, extensionsDir: ext));

        File.WriteAllText(Path.Combine(bin, "claude.cmd"), "");
        Assert.Equal(Path.Combine(bin, "claude.cmd"), Shell.ResolveClaudeCli(pathVariable: $"{_dir.Path};{bin}", extensionsDir: ext));
        File.WriteAllText(Path.Combine(bin, "claude.exe"), "");
        Assert.Equal(Path.Combine(bin, "claude.exe"), Shell.ResolveClaudeCli(pathVariable: bin, extensionsDir: ext));   // the exe wins within a folder

        Assert.Equal("claude", Shell.ResolveClaudeCli(pathVariable: "", extensionsDir: Path.Combine(_dir.Path, "nowhere")));
    }

    [Fact]
    public void The_app_window_browser_is_the_first_candidate_that_exists()
    {
        var chrome = Path.Combine(_dir.Sub("chrome"), "chrome.exe");
        var edge = Path.Combine(_dir.Sub("edge"), "msedge.exe");
        File.WriteAllText(edge, "");
        Assert.Equal(edge, Shell.ResolveAppBrowser(new[] { null, "", Path.Combine(_dir.Path, "nowhere.exe"), chrome, edge }));

        File.WriteAllText(chrome, "");
        Assert.Equal(chrome, Shell.ResolveAppBrowser(new[] { "\"" + chrome + "\"", edge }));   // App Paths may quote it
        Assert.Null(Shell.ResolveAppBrowser(new[] { Path.Combine(_dir.Path, "nowhere.exe") }));
    }

    [Fact]
    public void An_app_window_is_the_url_as_one_app_argument_without_a_shell()
    {
        var psi = Shell.AppWindowLaunch(@"C:\Program Files\Google\Chrome\Application\chrome.exe", "http://127.0.0.1:47380/?token=ab12");
        Assert.Equal(@"C:\Program Files\Google\Chrome\Application\chrome.exe", psi.FileName);
        Assert.False(psi.UseShellExecute);
        Assert.Equal(new[] { "--app=http://127.0.0.1:47380/?token=ab12" }, psi.ArgumentList);
    }

    [Fact]
    public void Extension_versions_compare_numerically()
    {
        Assert.Equal(new Version(2, 1, 251), Shell.ExtensionVersion(@"C:\x\anthropic.claude-code-2.1.251-win32-x64"));
        Assert.True(Shell.ExtensionVersion(@"x\anthropic.claude-code-2.1.100-win32-x64") > Shell.ExtensionVersion(@"x\anthropic.claude-code-2.1.9-win32-x64"));
        Assert.Equal(new Version(0, 0), Shell.ExtensionVersion(@"x\something-else"));
    }

    [Theory]
    [InlineData(@"x\anthropic.claude-code-1.2.3.4-win32-x64", "1.2.3.4")]
    [InlineData(@"x\anthropic.claude-code-2.1-win32-x64", "2.1")]
    [InlineData("anthropic.claude-code-2.0.0", "2.0.0")]
    [InlineData(@"x\anthropic.claude-code-1.2.3-beta.4", "1.2.3")]           // the version stops at the first non-digit
    [InlineData(@"x\anthropic.claude-code-7-win32-x64", "0.0")]             // a version needs a dot
    [InlineData(@"C:\anthropic.claude-code-9.9.9\other", "0.0")]             // only the folder's own name counts
    [InlineData(@"x\Anthropic.Claude-Code-1.2.3", "0.0")]                  // the prefix is matched exactly
    [InlineData(@"x\anthropic.claude-code-99999999999.1.0", "0.0")]         // too big for a Version
    [InlineData("", "0.0")]
    public void Extension_version_reads_the_folder_name_or_falls_back_to_zero(string dir, string expected) =>
        Assert.Equal(Version.Parse(expected), Shell.ExtensionVersion(dir));

    [Fact]
    public void Launchers_refuse_quietly()
    {
        Shell.OpenUrl("javascript:alert(1)");                 // must neither open nor throw
        Shell.RevealPath("relative");
        Shell.OpenUrl(null);
    }
}
