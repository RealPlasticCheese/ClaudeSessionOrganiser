using System.Text.RegularExpressions;
using System.Text;
using System.IO;

namespace SessionOrganiser;

/// <summary>
/// Plain-text "find in files" over Claude session .jsonl transcripts. Strictly
/// read-only: it scans a file line-by-line and reports the 1-based line numbers
/// (and a trimmed snippet) where a query substring occurs. The line numbers are
/// the file's real lines, so they can be handed straight to VS Code's
/// <c>vscode://file/&lt;path&gt;:&lt;line&gt;:&lt;col&gt;</c> open-at-position URI.
/// Each .jsonl line is one JSON record, so a match is reported against the raw
/// record text — which is exactly what the user sees when the file opens there.
/// </summary>
public static class SessionSearcher
{
    /// <summary>A single hit: where in the file it is and a snippet around it.</summary>
    /// <summary>How a query is interpreted. Regex takes the query as a .NET pattern;
    /// WholeWord wraps it in word boundaries.</summary>
    public sealed record SearchOptions(bool MatchCase, bool Regex = false, bool WholeWord = false);

    public sealed class LineMatch
    {
        /// <summary>Whose words the match is in: <c>you</c>, <c>claude</c>, <c>tool</c>
        /// (a tool result), or <c>raw</c> for a line that isn't a decodable record.</summary>
        public string Role { get; set; } = "raw";

        /// <summary>[start, length] pairs of every hit inside <see cref="Snippet"/>,
        /// so the UI highlights what the host matched — a regex hit can't be found
        /// again by searching for the query text.</summary>
        public List<int[]> Spans { get; set; } = [];

        /// <summary>1-based line number in the file (counts blank lines too, so it
        /// matches what an editor shows).</summary>
        public int Line { get; set; }

        /// <summary>1-based column of the first match within the line — fed to the
        /// VS Code open URI so the caret lands on the match.</summary>
        public int Col { get; set; }

        /// <summary>A short window of the line around the first match, with leading
        /// ellipsis when the line was trimmed on either side.</summary>
        public string Snippet { get; set; } = "";

        /// <summary>The record's "timestamp" field (raw ISO-8601, UTC) when the
        /// matched line is a JSON record that carries one; null otherwise. The UI
        /// converts it to local time for display. Kept as the raw string so the
        /// browser owns the UTC→local conversion, matching the rest of the app.</summary>
        public string? Timestamp { get; set; }
    }

    /// <summary>Hits in one file plus whether the per-file cap was reached.</summary>
    public sealed class FileResult
    {
        public List<LineMatch> Matches { get; } = [];

        /// <summary>True when more matches exist than <c>maxMatches</c> returned —
        /// the UI shows a "+" so the count doesn't read as exhaustive.</summary>
        public bool Truncated { get; set; }

        /// <summary>Set instead of matches when the query itself was unusable (an
        /// invalid regular expression).</summary>
        public string? Error { get; set; }
    }

    /// <summary>The query as a compiled pattern, or null with a reason. A plain
    /// query is escaped so it matches literally; whole-word adds boundaries. The
    /// timeout guards against a pathological pattern stalling the search thread.</summary>
    public static Regex? Compile(string query, SearchOptions o, out string? error)
    {
        error = null;
        var pattern = o.Regex ? query : Regex.Escape(query);
        if (o.WholeWord) pattern = $@"\b(?:{pattern})\b";
        try
        {
            return new Regex(pattern,
                (o.MatchCase ? RegexOptions.None : RegexOptions.IgnoreCase) | RegexOptions.CultureInvariant,
                TimeSpan.FromSeconds(2));
        }
        catch (ArgumentException ex)
        {
            error = "Invalid regular expression: " + ex.Message;
            return null;
        }
    }

    /// <summary>
    /// Search <paramref name="path"/> with <paramref name="re"/>, matching against
    /// the <em>decoded</em> text of each record where there is one — the words the
    /// person and Claude actually exchanged, not their JSON-escaped form, so a
    /// query with quotes or backslashes finds what was typed. Lines that aren't
    /// conversation records are matched raw. Line numbers always point at the raw
    /// line for the editor; the column is the raw index of the matched text when it
    /// can be found there, else 1.
    /// </summary>
    public static FileResult SearchFile(string path, Regex re, int maxMatches)
    {
        var result = new FileResult();
        try
        {
            int lineNo = 0;
            foreach (var line in File.ReadLines(path))
            {
                lineNo++;
                var (text, role) = DecodedText(line);
                var m = re.Match(text);
                if (!m.Success) continue;

                var rawIdx = role == "raw" ? m.Index : line.IndexOf(m.Value, StringComparison.Ordinal);
                result.Matches.Add(MakeMatch(text, line, lineNo, m, re, rawIdx < 0 ? 0 : rawIdx, role));
                if (result.Matches.Count >= maxMatches)
                {
                    result.Truncated = true;
                    break;
                }
            }
        }
        catch (Exception ex)
        {
            Log.Warn("SessionSearcher.SearchFile", ex);
            // Unreadable / mid-write file — return what we have rather than failing the whole search.
        }
        return result;
    }

    /// <summary>The searchable text of one line: for a user or assistant record,
    /// its text blocks (and any tool result's content) decoded; otherwise the raw
    /// line. Never throws.</summary>
    internal static (string Text, string Role) DecodedText(string line)
    {
        if (line.Length == 0 || line[0] != '{' || !line.Contains("\"message\"", StringComparison.Ordinal)) return (line, "raw");
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(line);
            var el = doc.RootElement;
            if (el.ValueKind != System.Text.Json.JsonValueKind.Object) return (line, "raw");
            var type = el.TryGetProperty("type", out var t) && t.ValueKind == System.Text.Json.JsonValueKind.String ? t.GetString() : null;
            if (type is not ("user" or "assistant") ||
                !el.TryGetProperty("message", out var msg) || msg.ValueKind != System.Text.Json.JsonValueKind.Object ||
                !msg.TryGetProperty("content", out var content))
                return (line, "raw");

            var role = type == "user" ? "you" : "claude";
            if (content.ValueKind == System.Text.Json.JsonValueKind.String) return (content.GetString() ?? "", role);
            if (content.ValueKind != System.Text.Json.JsonValueKind.Array) return (line, "raw");

            var sb = new StringBuilder();
            foreach (var b in content.EnumerateArray())
            {
                if (b.ValueKind != System.Text.Json.JsonValueKind.Object) continue;
                var bt = b.TryGetProperty("type", out var bte) && bte.ValueKind == System.Text.Json.JsonValueKind.String ? bte.GetString() : null;
                if (bt == "text" && b.TryGetProperty("text", out var tx) && tx.ValueKind == System.Text.Json.JsonValueKind.String)
                    sb.Append(tx.GetString()).Append('\n');
                else if (bt == "tool_result")
                {
                    role = "tool";
                    if (b.TryGetProperty("content", out var c))
                    {
                        if (c.ValueKind == System.Text.Json.JsonValueKind.String) sb.Append(c.GetString()).Append('\n');
                        else if (c.ValueKind == System.Text.Json.JsonValueKind.Array)
                            foreach (var part in c.EnumerateArray())
                                if (part.ValueKind == System.Text.Json.JsonValueKind.Object && part.TryGetProperty("text", out var pt) && pt.ValueKind == System.Text.Json.JsonValueKind.String)
                                    sb.Append(pt.GetString()).Append('\n');
                    }
                }
            }
            return sb.Length == 0 ? (line, "raw") : (sb.ToString(), role);
        }
        catch (Exception ex)
        {
            Log.Warn("SessionSearcher.DecodedText", ex);
            return (line, "raw");
        }
    }

    /// <summary>
    /// Search <paramref name="path"/> for <paramref name="query"/>, stopping after
    /// <paramref name="maxMatches"/> hits (then flagging <see cref="FileResult.Truncated"/>).
    /// Never throws: an unreadable file degrades to whatever was found before the error.
    /// </summary>
    public static FileResult SearchFile(string path, string query, bool matchCase, int maxMatches)
    {
        var result = new FileResult();
        if (string.IsNullOrEmpty(query)) return result;
        var re = Compile(query, new SearchOptions(matchCase), out var error);
        if (re is null) { result.Error = error; return result; }
        return SearchFile(path, re, maxMatches);
    }

    /// <summary>The original raw-line search, kept for the equivalence test in
    /// Tests/: the decoded path must find every raw hit that lies in message text.</summary>
    internal static FileResult SearchFileRaw(string path, string query, bool matchCase, int maxMatches)
    {
        var result = new FileResult();
        if (string.IsNullOrEmpty(query)) return result;

        var cmp = matchCase ? StringComparison.Ordinal : StringComparison.OrdinalIgnoreCase;
        try
        {
            int lineNo = 0;
            foreach (var line in File.ReadLines(path))
            {
                lineNo++;
                int idx = line.IndexOf(query, cmp);
                if (idx < 0) continue;

                result.Matches.Add(MakeMatch(line, lineNo, idx, query.Length));
                result.Matches[^1].Spans.Add([Math.Min(idx, SnippetPad) + (idx > SnippetPad ? 1 : 0), query.Length]);
                if (result.Matches.Count >= maxMatches)
                {
                    result.Truncated = true;
                    break;
                }
            }
        }
        catch (Exception ex)
        {
            Log.Warn("SessionSearcher.SearchFile", ex);
            // Unreadable / mid-write file — return what we have rather than failing the whole search.
        }
        return result;
    }

    /// <summary>How many characters of context to keep on each side of the match.</summary>
    private const int SnippetPad = 60;

    private const string TimestampKey = "\"timestamp\":\"";

    private static LineMatch MakeMatch(string line, int lineNo, int idx, int queryLen)
    {
        int start = Math.Max(0, idx - SnippetPad);
        int end = Math.Min(line.Length, idx + queryLen + SnippetPad);
        var snippet = line.Substring(start, end - start).Replace("\t", " ");
        if (start > 0) snippet = "…" + snippet;
        if (end < line.Length) snippet += "…";
        return new LineMatch { Line = lineNo, Col = idx + 1, Snippet = snippet, Timestamp = ExtractTimestamp(line) };
    }

    /// <summary>A match on decoded text: the snippet is cut around the first hit
    /// and every hit inside that window is recorded as a span; newlines in the
    /// decoded text read as spaces.</summary>
    private static LineMatch MakeMatch(string text, string rawLine, int lineNo, Match first, Regex re, int rawIdx, string role)
    {
        int start = Math.Max(0, first.Index - SnippetPad);
        int end = Math.Min(text.Length, first.Index + first.Length + SnippetPad);
        var window = text.Substring(start, end - start);
        var prefix = start > 0 ? "…" : "";
        var snippet = prefix + window.Replace('\t', ' ').Replace("\r\n", " ").Replace('\n', ' ').Replace('\r', ' ') + (end < text.Length ? "…" : "");
        var spans = new List<int[]>();
        try
        {
            for (var m = first; m.Success && m.Index < end; m = m.NextMatch())
            {
                if (m.Length == 0) break;
                var s = m.Index - start + prefix.Length;
                var len = Math.Min(m.Length, snippet.Length - s);
                if (len > 0) spans.Add([s, len]);
            }
        }
        catch (RegexMatchTimeoutException) { /* the first hit is enough */ }
        return new LineMatch { Line = lineNo, Col = rawIdx + 1, Snippet = snippet, Timestamp = ExtractTimestamp(rawLine), Role = role, Spans = spans };
    }

    /// <summary>
    /// Pull the "timestamp" field out of a matched .jsonl record. Each line is one
    /// JSON object and Claude's conversation records carry an ISO-8601 UTC
    /// timestamp; we return it verbatim (the UI localises it). Non-JSON or
    /// timestamp-less lines return null and simply show no time. Never throws.
    /// </summary>
    internal static string? ExtractTimestamp(string line)
    {
        var trimmed = line.TrimStart();
        if (trimmed.Length == 0 || trimmed[0] != '{') return null;

        // Fast path: the stamp is a top-level string that Claude writes as
        // "timestamp":"2026-…Z", so a bounded text search finds it without
        // parsing the (often very long) record. Loosely validated — an ISO date
        // shape — and the full parse is kept for anything odd.
        var i = line.IndexOf(TimestampKey, StringComparison.Ordinal);
        if (i >= 0)
        {
            var start = i + TimestampKey.Length;
            var end = line.IndexOf('"', start);
            var len = end - start;
            if (len >= 19 && len < 40 && char.IsDigit(line[start]) && line[start + 4] == '-')
                return line.Substring(start, len);
        }
        if (!line.Contains("\"timestamp\"", StringComparison.Ordinal)) return null;

        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(line);
            if (doc.RootElement.ValueKind == System.Text.Json.JsonValueKind.Object &&
                doc.RootElement.TryGetProperty("timestamp", out var ts) &&
                ts.ValueKind == System.Text.Json.JsonValueKind.String)
                return ts.GetString();
        }
        catch
        {
            // Partial / non-JSON line — no timestamp to show.
        }
        return null;
    }
}
