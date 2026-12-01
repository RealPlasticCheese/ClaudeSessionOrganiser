using System.Text;
using System.Text.Json;

namespace SessionOrganiser.Tests;

/// <summary>T06: the one write this app makes into a Claude transcript.</summary>
public class SessionWriterTests : IDisposable
{
    private readonly TempDir _dir = new();
    public void Dispose() => _dir.Dispose();

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Appends_exactly_one_lf_terminated_record_without_a_bom(bool trailingNewline)
    {
        var p = new TranscriptBuilder().User("q").WriteTo(_dir.Path, "sid", trailingNewline);

        Assert.True(SessionWriter.AppendCustomTitle(p, "sid", "New \"name\""));

        var bytes = File.ReadAllBytes(p);
        Assert.False(bytes.Take(3).SequenceEqual(new byte[] { 0xEF, 0xBB, 0xBF }));
        var text = Encoding.UTF8.GetString(bytes);
        Assert.DoesNotContain("\r", text);
        Assert.EndsWith("\n", text);
        var lines = text.Split('\n', StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal(2, lines.Length);
        Assert.Equal("{\"type\":\"custom-title\",\"customTitle\":\"New \\u0022name\\u0022\",\"sessionId\":\"sid\"}", lines[1]);
    }

    [Fact]
    public void An_empty_file_gets_just_the_record()
    {
        var p = Path.Combine(_dir.Path, "e.jsonl");
        File.WriteAllText(p, "");
        Assert.True(SessionWriter.AppendCustomTitle(p, "e", "t"));
        Assert.Equal("{\"type\":\"custom-title\",\"customTitle\":\"t\",\"sessionId\":\"e\"}\n", File.ReadAllText(p));
    }

    [Fact]
    public void Unicode_and_backslashes_survive_the_round_trip()
    {
        var p = new TranscriptBuilder().User("q").WriteTo(_dir.Path, "u");
        const string title = "Ünïcödé \\ path 日本 <tag> & 'quote'";

        Assert.True(SessionWriter.AppendCustomTitle(p, "u", title));

        using var doc = JsonDocument.Parse(File.ReadAllLines(p)[^1]);
        Assert.Equal("custom-title", doc.RootElement.GetProperty("type").GetString());
        Assert.Equal(title, doc.RootElement.GetProperty("customTitle").GetString());
        Assert.Equal("u", doc.RootElement.GetProperty("sessionId").GetString());
    }

    [Fact]
    public void Refuses_bad_arguments_and_a_locked_file_without_throwing()
    {
        var p = new TranscriptBuilder().User("q").WriteTo(_dir.Path, "l");

        Assert.False(SessionWriter.AppendCustomTitle(Path.Combine(_dir.Path, "missing.jsonl"), "x", "t"));
        Assert.False(SessionWriter.AppendCustomTitle(p, "l", ""));
        Assert.False(SessionWriter.AppendCustomTitle(p, " ", "t"));
        Assert.False(SessionWriter.AppendCustomTitle("", "l", "t"));
        using (new FileStream(p, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
            Assert.False(SessionWriter.AppendCustomTitle(p, "l", "t"));

        Assert.Single(File.ReadAllLines(p));     // nothing was written by any of them
    }

    [Fact]
    public void A_file_the_cli_still_holds_open_can_be_renamed()
    {
        var p = new TranscriptBuilder().User("q").WriteTo(_dir.Path, "o");
        using (new FileStream(p, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite))
            Assert.True(SessionWriter.AppendCustomTitle(p, "o", "t"));
        Assert.Equal(2, File.ReadAllLines(p).Length);
    }

    [Theory]
    [InlineData("  Hello\nworld  ", "Hello world")]
    [InlineData("a\r\nb", "a  b")]
    [InlineData("\n \r", null)]
    [InlineData("", null)]
    [InlineData(null, null)]
    public void CleanTitle_flattens_line_breaks_trims_and_drops_empties(string? raw, string? expected) =>
        Assert.Equal(expected, SessionWriter.CleanTitle(raw));

    [Fact]
    public void CleanTitle_caps_at_200_characters() => Assert.Equal(200, SessionWriter.CleanTitle(new string('x', 500))!.Length);

    [Fact]
    public void The_appended_title_is_what_the_scan_then_reports()
    {
        var p = new TranscriptBuilder().User("first prompt").WriteTo(_dir.Path, "s");
        Assert.Equal("first prompt", SessionReader.ScanFolder(_dir.Path, new[] { "*.jsonl" }, false).Sessions.Single().Title);

        Assert.True(SessionWriter.AppendCustomTitle(p, "s", "Renamed"));

        Assert.Equal("Renamed", SessionReader.ScanFolder(_dir.Path, new[] { "*.jsonl" }, false).Sessions.Single().Title);
    }
}
