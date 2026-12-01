using System.IO;
using System.Text;
using System.Text.Json;

namespace SessionOrganiser;

/// <summary>
/// The one place this app writes back to Claude's own session files. Renaming a
/// session is done exactly the way Claude Code's VS Code extension does it: by
/// appending a "custom-title" record to the session's .jsonl transcript. The
/// extension (and our own <see cref="SessionReader"/>) takes the LAST such record
/// as the display title, so a fresh append always wins — and lands at the end of
/// the file, inside the 64KB tail the VS Code session picker scans, so the rename
/// shows up there too.
///
/// We append rather than rewrite on purpose: JSONL is append-only by nature, an
/// append tolerates VS Code holding the file open, and it can't corrupt earlier
/// records. Everything is best-effort — a failed write degrades to "rename didn't
/// take" rather than throwing into the UI.
/// </summary>
public static class SessionWriter
{
    /// <summary>
    /// A title as it may be written: CR and LF become spaces (a record is one
    /// line), trimmed, at most 200 characters. Null when nothing is left — the UI
    /// treats an empty rename as a cancel, and so does the host.
    /// </summary>
    public static string? CleanTitle(string? title)
    {
        var t = (title ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        if (t.Length > 200) t = t.Substring(0, 200).Trim();
        return t.Length == 0 ? null : t;
    }

    /// <summary>
    /// Append a custom-title record naming <paramref name="title"/> for the
    /// session backed by <paramref name="path"/>. Returns false (without throwing)
    /// if the write couldn't be completed. <paramref name="title"/> is assumed to
    /// already be sanitised by the caller (no CR/LF, trimmed, length-bounded);
    /// JSON escaping of any remaining characters is handled here.
    /// </summary>
    public static bool AppendCustomTitle(string path, string sessionId, string title)
    {
        if (string.IsNullOrWhiteSpace(path) || string.IsNullOrWhiteSpace(sessionId)) return false;
        if (string.IsNullOrEmpty(title)) return false;

        // Property names are written verbatim by the serializer; this matches the
        // extension's record shape exactly: {"type":..,"customTitle":..,"sessionId":..}.
        // Key order is cosmetic — both readers key by name — but we mirror the
        // current extension output anyway.
        var record = JsonSerializer.Serialize(new
        {
            type = "custom-title",
            customTitle = title,
            sessionId = sessionId,
        });

        try
        {
            // FileShare.ReadWrite so an append still succeeds while VS Code has the
            // transcript open mid-session.
            using var fs = new FileStream(
                path, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite);

            // Claude's transcripts are LF-terminated with no trailing blank line, so
            // a clean append is just "\n"+record... but if a file is ever caught
            // mid-write without its closing newline, we'd otherwise glue our record
            // onto the tail of the last line. So only add the leading newline when
            // the file doesn't already end with one.
            bool needsLeadingNewline = false;
            if (fs.Length > 0)
            {
                fs.Seek(-1, SeekOrigin.End);
                needsLeadingNewline = fs.ReadByte() != '\n';
            }

            fs.Seek(0, SeekOrigin.End);
            // UTF-8 without BOM, LF line endings — matching the files on disk.
            using var sw = new StreamWriter(fs, new UTF8Encoding(false));
            if (needsLeadingNewline) sw.Write('\n');
            sw.Write(record);
            sw.Write('\n');
            sw.Flush();
            return true;
        }
        catch (Exception ex)
        {
            Log.Warn("SessionWriter.AppendCustomTitle", ex);
            // Best-effort — a locked or vanished file just means the rename didn't
            // take, not a crash.
            return false;
        }
    }
}
