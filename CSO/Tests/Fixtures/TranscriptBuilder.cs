using System.Text;
using System.Text.Json;

namespace SessionOrganiser.Tests.Fixtures;

/// <summary>
/// Emits <c>.jsonl</c> lines in Claude Code's real record shape (field set copied
/// from a live transcript) so parser tests read what the app reads, not a
/// simplified stand-in.
/// </summary>
public sealed class TranscriptBuilder
{
    private readonly List<string> _lines = [];
    public string SessionId { get; } = Guid.NewGuid().ToString();

    private static string J(object o) => JsonSerializer.Serialize(o);

    private object Env(string type, string? ts, string? cwd, object? message, bool side = false) => new
    {
        parentUuid = (string?)null,
        isSidechain = side,
        type,
        message,
        uuid = Guid.NewGuid().ToString(),
        timestamp = ts,
        cwd,
        gitBranch = "HEAD",
        sessionId = SessionId,
        version = "2.1.251",
    };

    public TranscriptBuilder User(string text, string ts = "2026-01-01T00:00:00.000Z", string cwd = @"C:\build", bool side = false)
        => Add(Env("user", ts, cwd, new { role = "user", content = new object[] { new { type = "text", text } } }, side));

    /// <summary>Older format: <c>content</c> is a bare string rather than blocks.</summary>
    public TranscriptBuilder UserString(string text, string ts = "2026-01-01T00:00:00.000Z", string cwd = @"C:\build")
        => Add(Env("user", ts, cwd, new { role = "user", content = text }));

    public TranscriptBuilder UserBlocks(string ts, string cwd, params object[] blocks)
        => Add(Env("user", ts, cwd, new { role = "user", content = blocks }));

    public TranscriptBuilder ToolResult(string ts = "2026-01-01T00:00:01.000Z", string cwd = @"C:\build")
        => UserBlocks(ts, cwd, new { type = "tool_result", tool_use_id = "toolu_1", content = "ok" });

    public TranscriptBuilder ImageOnly(string ts = "2026-01-01T00:00:00.000Z", string cwd = @"C:\build")
        => UserBlocks(ts, cwd, new { type = "image", source = new { type = "base64", media_type = "image/png", data = "AAAA" } });

    public TranscriptBuilder Assistant(string text, string ts = "2026-01-01T00:00:02.000Z", string cwd = @"C:\build", bool side = false)
        => Add(Env("assistant", ts, cwd, new { role = "assistant", content = new object[] { new { type = "text", text } } }, side));

    /// <summary>An assistant record carrying Claude Code's <c>usage</c> block. Records
    /// sharing <paramref name="messageId"/> are one streamed message.</summary>
    public TranscriptBuilder AssistantUsage(string text, string ts, string model, long input, long output, long cacheRead, long cacheWrite, string messageId, bool side = false)
        => Add(Env("assistant", ts, @"C:\build", new
        {
            id = messageId, role = "assistant", model,
            content = new object[] { new { type = "text", text } },
            usage = new { input_tokens = input, output_tokens = output, cache_read_input_tokens = cacheRead, cache_creation_input_tokens = cacheWrite },
        }, side));

    public TranscriptBuilder AssistantToolUse(string ts = "2026-01-01T00:00:01.500Z", string cwd = @"C:\build")
        => Add(Env("assistant", ts, cwd, new { role = "assistant", content = new object[] { new { type = "tool_use", id = "toolu_1", name = "Read", input = new { } } } }));

    public TranscriptBuilder CustomTitle(string t) => Add(new { type = "custom-title", customTitle = t, sessionId = SessionId });
    public TranscriptBuilder AiTitle(string t) => Add(new { type = "ai-title", aiTitle = t, sessionId = SessionId });
    public TranscriptBuilder Summary(string t) => Add(new { type = "summary", summary = t, leafUuid = "x" });

    /// <summary>A record that is not a conversation turn (<c>queue-operation</c>,
    /// <c>attachment</c>, <c>file-history-snapshot</c>, <c>last-prompt</c>, …). It
    /// carries a timestamp and cwd like every record, which is exactly what the
    /// parser must ignore.</summary>
    public TranscriptBuilder Bookkeeping(string type, string ts, string cwd = @"C:\elsewhere") => Add(Env(type, ts, cwd, null));

    public TranscriptBuilder RawLine(string line) { _lines.Add(line); return this; }

    private TranscriptBuilder Add(object o) { _lines.Add(J(o)); return this; }

    public string Text(bool trailingNewline = true) => string.Join("\n", _lines) + (trailingNewline ? "\n" : "");

    public string WriteTo(string dir, string? id = null, bool trailingNewline = true)
    {
        var p = Path.Combine(dir, (id ?? SessionId) + ".jsonl");
        File.WriteAllText(p, Text(trailingNewline), new UTF8Encoding(false));
        return p;
    }
}
