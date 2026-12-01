using System.IO;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

namespace SessionOrganiser;

/// <summary>
/// Somewhere to put an image that arrived in a transcript, and the address to
/// reach it by afterwards. An interface because <see cref="SessionReader"/> must
/// not care where the bytes go — the scan passes nothing at all and keeps its
/// old "[2 images]" marker, the on-demand exchange read passes
/// <see cref="SessionImages"/>, and a test passes its own.
/// </summary>
public interface IImageStore
{
    /// <summary>
    /// Write one base64 image block out, and hand back the absolute path it landed
    /// at — or null if it couldn't be written, in which case the caller names the
    /// image rather than showing it. Never throws.
    /// </summary>
    string? Save(string sessionId, string base64, string? mediaType);
}

/// <summary>
/// The image cache: pasted screenshots lifted out of a transcript and written to
/// disk, so the board can show them instead of counting them.
/// <para>
/// A transcript carries a pasted image as base64 inside the JSON — a screenshot
/// is a third of a megabyte of it — and that is no use to anything downstream: it
/// can't be an <c>&lt;img src&gt;</c> without pushing the whole payload across the
/// WebView bridge, and it can't survive in a card's notes at all. So the bytes are
/// written once to <c>%AppData%\ClaudeSessionOrganiser\Images\&lt;session&gt;\</c>
/// and everything after that deals in a file path.
/// </para>
/// <para>
/// Content-addressed: the filename is a hash of the bytes, so writing is
/// idempotent — re-reading the same exchange, or the same screenshot pasted into
/// two sessions, costs one file and one existence check, and a path already
/// written into somebody's notes keeps pointing at the same image. It also means
/// nothing here ever overwrites: a name that exists is, by construction, already
/// the right content.
/// </para>
/// <para>
/// It also holds the pictures pasted or dropped into a card's summary notes
/// (<see cref="SaveForNotes"/>), and any other file dropped there
/// (<see cref="SaveFileForNotes"/>), under the card's id. Those are not a cache —
/// there is no transcript to write them out again from — and that is safe only
/// because <see cref="Prune"/> never sweeps a file a note names, which each of
/// them is from the moment it is saved.
/// </para>
/// </summary>
public sealed partial class SessionImages : IImageStore
{
    /// <param name="root">The cache folder: the store's
    /// <see cref="Store.ImagesDirectory"/> in the app, a temp folder in tests.</param>
    public SessionImages(string root) => Root = root;

    /// <summary>The cache folder.</summary>
    public string Root { get; }

    /// <summary>
    /// The cache folder as a <c>file:///</c> URI ending in a slash — the prefix the
    /// UI strips to turn a stored path back into a URL it can load. Sent to the
    /// board with the opening state.
    /// </summary>
    public string RootUri
    {
        get
        {
            var dir = Root;
            if (dir.Length > 0 && dir[^1] != Path.DirectorySeparatorChar) dir += Path.DirectorySeparatorChar;
            // Through the same encoder the markers go through, or a bracket anywhere
            // in the path would leave the two spellings of the same folder unable to
            // recognise each other and no image would ever draw.
            return SessionReader.FileUri(dir);
        }
    }

    /// <summary>Bigger than this and we leave it in the transcript, or refuse it for
    /// the notes, picture or document alike (the board checks the same number before
    /// sending one). A pasted screenshot is under a megabyte; anything at this size
    /// is a mistake, and decoding it would cost more than showing it is worth.</summary>
    private const int MaxImageBytes = 32 * 1024 * 1024;

    /// <inheritdoc/>
    public string? Save(string sessionId, string base64, string? mediaType)
    {
        if (string.IsNullOrEmpty(base64) || !SafeId(sessionId)) return null;
        // Base64 is 4 characters per 3 bytes, so the encoded length bounds the
        // decoded one — checked before decoding, not after.
        if ((long)base64.Length / 4 * 3 > MaxImageBytes) return null;

        try
        {
            var bytes = Convert.FromBase64String(base64);
            if (bytes.Length == 0 || bytes.Length > MaxImageBytes) return null;
            return WriteOnce(Path.Combine(Root, sessionId, HashName(bytes) + ExtensionFor(mediaType)), bytes);
        }
        catch (Exception ex)
        {
            Log.Warn("SessionImages.Save", ex);
            return null;            // a malformed block, a full disk — name the image instead
        }
    }

    /// <summary>The first 16 hex characters of the bytes' SHA-256: what a picture is
    /// named, and the folder a document is put in.</summary>
    private static string HashName(byte[] bytes) =>
        Convert.ToHexStringLower(SHA256.HashData(bytes).AsSpan(..8));

    /// <summary>
    /// Write <paramref name="bytes"/> to <paramref name="path"/>, a content-addressed
    /// name, and hand the path back — or null if it isn't there afterwards. Throws
    /// on a failure the caller should log.
    /// </summary>
    private static string? WriteOnce(string path, byte[] bytes)
    {
        // Content-addressed, so an existing file of the right size is already
        // these bytes — there is nothing to write and nothing to compare. It is
        // touched rather than left alone, because being read is what
        // <see cref="Prune"/> ages a file on: without this, an image looked at
        // today could still be swept tomorrow for not having been written to in
        // 60 days.
        var fi = new FileInfo(path);
        if (fi.Exists && fi.Length == bytes.Length)
        {
            try { File.SetLastWriteTimeUtc(path, DateTime.UtcNow); } catch { /* read-only or locked: it just ages */ }
            return path;
        }

        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        // Through a temp name, so a half-written file can never be served: the
        // move is atomic, and two readers racing on the same image both end up
        // with the same bytes under the same name.
        var tmp = path + "." + Environment.CurrentManagedThreadId + ".tmp";
        File.WriteAllBytes(tmp, bytes);
        try { File.Move(tmp, path, overwrite: true); }
        catch { try { File.Delete(tmp); } catch { /* the other racer won */ } }
        return File.Exists(path) ? path : null;
    }

    /// <summary>
    /// Save a picture pasted or dropped into a card's summary notes, and hand back
    /// the reference the note should hold in its place — the same <c>file:///</c>
    /// URI a transcript's screenshot is written down as, so the board draws both
    /// the same way — or, failing that, why not, in words for the status line.
    /// <para>
    /// The checks <see cref="Save"/> would make silently are made here out loud,
    /// because someone is waiting on this one: they pasted something and it didn't
    /// appear. Only the types the board will draw are taken — anything else would
    /// land as <c>.bin</c> and could only ever be a link. Never throws.
    /// </para>
    /// </summary>
    public (string? Uri, string? Error) SaveForNotes(string? cardId, string? base64, string? mediaType)
    {
        if (!SafeId(cardId)) return (null, "that card can't hold an image");
        if (ExtensionFor(mediaType) == ".bin") return (null, "only PNG, JPEG, GIF, WebP and BMP images can go in the notes");
        if (string.IsNullOrEmpty(base64)) return (null, "the image was empty");
        if ((long)base64.Length / 4 * 3 > MaxImageBytes) return (null, $"it is over {MaxImageBytes / (1024 * 1024)} MB");

        var path = Save(cardId!, base64, mediaType);
        return path is null
            ? (null, "it couldn't be written to the image folder")
            : (SessionReader.FileUri(path), null);
    }

    /// <summary>
    /// Save any other file dropped on a card's summary notes — a PDF, a spreadsheet,
    /// a log — and hand back the <c>file:///</c> URI the note should link to, or why
    /// not, in words for the status line. The board can't draw one, so the note
    /// holds a link, and following it shows the file in Explorer
    /// (<see cref="Shell.RevealArgument"/>) — it is never opened from the board.
    /// <para>
    /// The file keeps its own name, because that is what you'll be looking for when
    /// Explorer opens on it, and goes in a folder named by its content hash:
    /// <c>Images\&lt;card&gt;\&lt;hash&gt;\&lt;name&gt;</c>. That keeps everything that
    /// made the pictures safe to store — the same file dropped twice costs nothing,
    /// two different files of the same name never collide, and nothing is ever
    /// overwritten — and it gives <see cref="Prune"/> sixteen hex characters to find
    /// in the note, where the file's own name arrives percent-encoded. Never throws.
    /// </para>
    /// </summary>
    public (string? Uri, string? Error) SaveFileForNotes(string? cardId, string? fileName, string? base64)
    {
        if (!SafeId(cardId)) return (null, "that card can't hold a file");
        if (string.IsNullOrEmpty(base64)) return (null, "the file was empty");
        if ((long)base64.Length / 4 * 3 > MaxImageBytes) return (null, $"it is over {MaxImageBytes / (1024 * 1024)} MB");

        try
        {
            var bytes = Convert.FromBase64String(base64);
            if (bytes.Length == 0) return (null, "the file was empty");
            var path = WriteOnce(Path.Combine(Root, cardId!, HashName(bytes), SafeFileName(fileName)), bytes);
            return path is null
                ? (null, "it couldn't be written to the image folder")
                : (SessionReader.FileUri(path), null);
        }
        catch (FormatException)
        {
            return (null, "it arrived garbled");
        }
        catch (Exception ex)
        {
            Log.Warn("SessionImages.SaveFileForNotes", ex);
            return (null, "it couldn't be written to the image folder");
        }
    }

    /// <summary>
    /// Drop cached images nothing needs any more: a session folder is deleted once
    /// it has gone <paramref name="keepFor"/> without being touched <b>and</b> no
    /// text in <paramref name="referenced"/> names a file inside it.
    /// <para>
    /// The second half is what makes a pulled exchange safe to keep. The cache is
    /// a cache — re-read the transcript and the image comes back — but a card's
    /// notes are not: once an image is written into them, deleting it would leave
    /// a hole in a document somebody wrote. So the notes are consulted, and an
    /// image a note points at is never aged out from under it.
    /// </para>
    /// Best-effort and never throws; a locked file just survives to the next run.
    /// </summary>
    public void Prune(IEnumerable<string> referenced, TimeSpan keepFor)
    {
        try
        {
            var root = Root;
            if (!Directory.Exists(root)) return;

            // One haystack rather than a search per file: a board's worth of notes
            // is a few hundred kilobytes, and the names looked for are 16 hex
            // characters — distinctive enough that a substring test is decisive.
            var notes = string.Join("\n", referenced ?? Array.Empty<string>());
            var cutoff = DateTime.UtcNow - keepFor;

            foreach (var dir in Directory.GetDirectories(root))
            {
                try
                {
                    // Every level down: a document dropped on the notes sits in a
                    // folder of its own, and a card folder holding only documents
                    // would otherwise look empty and go, documents and all.
                    var files = Directory.GetFiles(dir, "*", SearchOption.AllDirectories);
                    var live = files.Any(f =>
                        File.GetLastWriteTimeUtc(f) > cutoff ||
                        notes.Contains(NameInNotes(dir, f), StringComparison.OrdinalIgnoreCase));
                    if (!live) Directory.Delete(dir, recursive: true);
                }
                catch (Exception ex) { Log.Warn("SessionImages.Prune(dir)", ex); }
            }
        }
        catch (Exception ex)
        {
            Log.Warn("SessionImages.Prune", ex);
        }
    }

    /// <summary>What a note pointing at <paramref name="file"/> is sure to contain: a
    /// picture's own name, which is its hash; for a document, the hash folder it sits
    /// in (<see cref="SaveFileForNotes"/>), because its own name can reach the note
    /// percent-encoded.</summary>
    private static string NameInNotes(string cardDir, string file)
    {
        var parent = Path.GetDirectoryName(file);
        return string.Equals(parent, cardDir, StringComparison.OrdinalIgnoreCase)
            ? Path.GetFileName(file)
            : Path.GetFileName(parent)!;
    }

    /// <summary>
    /// The extension for a block's <c>media_type</c>. Unknown types get
    /// <c>.bin</c> rather than a hopeful <c>.png</c>: the board only embeds
    /// extensions it recognises, so an unknown type shows as a link to the file
    /// instead of a picture that won't load.
    /// </summary>
    internal static string ExtensionFor(string? mediaType) => (mediaType ?? "").Trim().ToLowerInvariant() switch
    {
        "image/png" => ".png",
        "image/jpeg" or "image/jpg" => ".jpg",
        "image/gif" => ".gif",
        "image/webp" => ".webp",
        "image/bmp" => ".bmp",
        _ => ".bin",
    };

    /// <summary>A session id is about to become a folder name, so it is held to the
    /// same safe set the shell-outs use (<see cref="SessionLocator.IsSafeId"/>).</summary>
    internal static bool SafeId(string? id) => SessionLocator.IsSafeId(id);

    /// <summary>Long enough for any name worth keeping, short enough that the path
    /// under <c>%AppData%</c> stays well inside what Explorer copes with.</summary>
    private const int MaxNameLength = 100;

    private static readonly char[] InvalidNameChars = Path.GetInvalidFileNameChars();

    [GeneratedRegex(@"^(CON|PRN|AUX|NUL|COM\d|LPT\d)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex DeviceName { get; }

    /// <summary>
    /// A dropped file's name, made fit to create. It comes from the page, so it is
    /// not trusted: only its last segment is kept, anything Windows won't take in a
    /// name becomes <c>_</c>, the trailing dots and spaces Windows would quietly drop
    /// are taken off, a device name (<c>CON</c>, <c>NUL</c>, <c>COM1</c>…) is
    /// defused, and a long name is cut down with its extension kept. Never empty.
    /// </summary>
    internal static string SafeFileName(string? name)
    {
        var s = Path.GetFileName(name ?? "");
        s = new string(s.Select(c => Array.IndexOf(InvalidNameChars, c) >= 0 ? '_' : c).ToArray())
            .Trim().TrimEnd('.', ' ');
        if (s.Length == 0) return "file";

        if (DeviceName.IsMatch(s.Split('.')[0].TrimEnd())) s = "_" + s;

        if (s.Length > MaxNameLength)
        {
            var ext = Path.GetExtension(s);
            if (ext.Length > 16) ext = "";               // a dot late in a long name, not an extension
            var keep = MaxNameLength - ext.Length;
            if (char.IsHighSurrogate(s[keep - 1])) keep--;   // never split a character in two
            s = s[..keep].TrimEnd('.', ' ') + ext;
        }
        return s;
    }
}
