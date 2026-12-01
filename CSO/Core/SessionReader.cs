using System.Collections.Concurrent;
using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace SessionOrganiser;

/// <summary>
/// Reads Claude Code session files from a folder and extracts a display title +
/// modified time for each. Strictly read-only. The file patterns and search
/// depth are no longer baked in here — callers pass them (sourced from
/// <see cref="OrganiserStore"/>) so a Claude format change can be handled by
/// configuration rather than a code change.
/// </summary>
public static class SessionReader
{
    /// <summary>Upper bound on the "are there other files here?" probe so a huge
    /// folder can't stall the scan. Beyond this we just report "capped".</summary>
    private const int OtherFilesProbeCap = 1000;

    /// <summary>
    /// Bump when the rules below change in a way that alters what a pass yields — a
    /// new title source, a different activity gate — so a <see cref="ParseCache"/>
    /// written by an older build is rebuilt rather than trusted.
    /// </summary>
    public const int ReaderVersion = 1;

    /// <summary>
    /// What one pass over a session file yielded, plus the pass's own working
    /// state, so a later scan can pick up where this one stopped and a restart can
    /// start from it instead of from nothing (<see cref="ParseCache"/>). Carries
    /// the identity of the file it was read from. Shared by every scan that reuses
    /// it, so it is never mutated once it lands in the cache — an update builds a
    /// new one, and the per-scan <see cref="SessionInfo"/> is rebuilt around it
    /// each time (<see cref="GitTrees"/> only reads <see cref="Cwds"/>).
    /// </summary>
    public sealed class ParsedFile
    {
        public DateTime LastWriteUtc { get; set; }
        public long Length { get; set; }

        /// <summary>Where the pass stopped: the byte just past the last newline it
        /// consumed. A later pass over a file that has only grown starts here. Zero
        /// when the pass didn't come through the byte reader (the slow path).</summary>
        public long Offset { get; set; }

        /// <summary>The last few bytes before <see cref="Offset"/>, base64. They must
        /// still be there for a resume to be trusted: a file rewritten to a longer
        /// length is parsed from the start instead.</summary>
        public string? Anchor { get; set; }

        /// <summary>A final line with no newline that the pass did read (a complete
        /// record written without one): its length and hash, so the next pass —
        /// which starts before it, at <see cref="Offset"/> — skips it rather than
        /// counting it twice. Zero when there was none, or it didn't parse.</summary>
        public int TailLength { get; set; }
        public ulong TailHash { get; set; }

        /// <summary>The title candidates, in the reader's preference order: the last
        /// custom-title, ai-title and summary record seen, and the first genuine prompt.</summary>
        public string? LastCustomTitle { get; set; }
        public string? LastAiTitle { get; set; }
        public string? LastSummary { get; set; }
        public string? FirstUser { get; set; }

        /// <summary>The earliest and latest genuine turn, as the raw ISO-8601 stamps
        /// (ordinal order is chronological, so they compare without parsing).</summary>
        public string? EarliestTs { get; set; }
        public string? LatestTs { get; set; }

        /// <summary>The last assistant message id whose usage was counted; a streamed
        /// message's blocks all carry it, and the message is counted once.</summary>
        public string? LastMessageId { get; set; }

        public Dictionary<string, CwdUse> Cwds { get; set; } = new(StringComparer.OrdinalIgnoreCase);
        public UsageTotals? Usage { get; set; }

        /// <summary>The display title — custom, ai, summary, first prompt — flattened
        /// to one line and capped. Null leaves the caller to fall back to the id.</summary>
        [JsonIgnore]
        public string? Title
        {
            get
            {
                var t = LastCustomTitle ?? LastAiTitle ?? LastSummary ?? FirstUser;
                if (string.IsNullOrWhiteSpace(t)) return null;
                t = t.Replace("\r", " ").Replace("\n", " ").Trim();
                return t.Length > 120 ? t.Substring(0, 117) + "…" : t;
            }
        }

        [JsonIgnore] public DateTime? FirstActivityUtc => ParseUtc(EarliestTs);
        [JsonIgnore] public DateTime? LatestActivityUtc => ParseUtc(LatestTs);
    }

    /// <summary>
    /// The file's state from the cache when the file is the one the cache read, else
    /// a fresh pass.
    /// <para>
    /// Identity is last-write time <b>and</b> length together, because neither is
    /// sufficient alone: NTFS defers the last-write update while a handle is open
    /// for writing — which is exactly the state of the transcript Claude is
    /// appending to right now — so a growing file can keep a stale stamp, and the
    /// length catches it. Length alone would miss an edit that happened to keep
    /// the size, which the stamp catches. A session file is append-only in
    /// practice, so the pair is decisive.
    /// </para>
    /// </summary>
    private static ParsedFile ScanCached(string path, FileInfo fi, ParseCache cache)
    {
        var lastWrite = fi.LastWriteTimeUtc;
        var length = fi.Length;
        if (cache.TryGet(path, lastWrite, length, out var hit)) return hit;

        // A transcript is append-only in practice, and the live one grows by a
        // record or two per tick; re-reading its 40 MB for each of them was most of
        // what a scan cost. So when the previous pass's stopping point is still in
        // place, the new bytes are parsed on top of its state.
        var previous = cache.Previous(path);
        var resume = previous is not null && UseFastReader && CanResume(path, previous, length);
        var fresh = ScanInto(resume ? previous! : new ParsedFile(), path, UseFastReader,
            resume ? previous!.Offset : 0, resume ? previous!.TailLength : 0, resume ? previous!.TailHash : 0);
        fresh.LastWriteUtc = lastWrite;
        fresh.Length = length;
        cache.Put(path, fresh, resume);
        return fresh;
    }

    /// <summary>How many bytes before the offset are remembered to prove the file
    /// is the same one a pass stopped in.</summary>
    private const int AnchorBytes = 64;

    /// <summary>
    /// Whether <paramref name="previous"/> can be continued over the file as it is
    /// now: it stopped somewhere (a slow-path state has no offset), the file is at
    /// least that long, and the bytes just before the stopping point are the ones
    /// it remembers. A truncated or rewritten file fails one of these and is read
    /// from the start.
    /// </summary>
    private static bool CanResume(string path, ParsedFile previous, long length)
    {
        if (previous.Offset <= 0 || length < previous.Offset || string.IsNullOrEmpty(previous.Anchor)) return false;
        try
        {
            var expected = Convert.FromBase64String(previous.Anchor);
            if (expected.Length == 0 || expected.Length > previous.Offset) return false;
            var actual = new byte[expected.Length];
            using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            fs.Seek(previous.Offset - expected.Length, SeekOrigin.Begin);
            var read = 0;
            while (read < actual.Length)
            {
                var n = fs.Read(actual, read, actual.Length - read);
                if (n <= 0) return false;
                read += n;
            }
            return actual.AsSpan().SequenceEqual(expected);
        }
        catch (Exception ex)
        {
            Log.Warn("SessionReader.CanResume", ex);
            return false;
        }
    }

    /// <summary>The bytes ending at <paramref name="offset"/> that a later pass checks
    /// before resuming there, or null if they can't be read.</summary>
    private static string? ReadAnchor(string path, long offset)
    {
        if (offset <= 0) return null;
        try
        {
            var n = (int)Math.Min(AnchorBytes, offset);
            var buf = new byte[n];
            using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            fs.Seek(offset - n, SeekOrigin.Begin);
            var read = 0;
            while (read < n)
            {
                var got = fs.Read(buf, read, n - read);
                if (got <= 0) return null;
                read += got;
            }
            return Convert.ToBase64String(buf);
        }
        catch (Exception ex)
        {
            Log.Warn("SessionReader.ReadAnchor", ex);
            return null;
        }
    }

    /// <summary>Sessions discovered in the watched folders plus why the result looks
    /// the way it does (see <see cref="FolderDiagnostic"/>).</summary>
    public sealed class FolderScan
    {
        public List<SessionInfo> Sessions { get; } = [];
        public FolderDiagnostic Diagnostic { get; } = new();
    }

    /// <summary>One folder's worth: <see cref="ScanFolders"/> over a single root.</summary>
    public static FolderScan ScanFolder(string root, IReadOnlyList<string> patterns, bool recursive, ParseCache? cache = null) =>
        ScanFolders(new[] { root }, patterns, recursive, cache);

    /// <summary>
    /// Discover and read session files under each of <paramref name="roots"/> — one
    /// folder per Claude Code project — matching any of <paramref name="patterns"/>
    /// (a file matched by several patterns is read once). Each session carries the
    /// folder it was found under and that folder's leaf name as its project; a
    /// session id that turns up under two folders keeps the first and logs the
    /// second. Files whose identity <paramref name="cache"/> already holds are
    /// taken from it (the process-wide <see cref="ParseCache.Shared"/> when none is
    /// given). Never throws: discovery and per-file errors degrade to a smaller
    /// result rather than failing the load.
    /// </summary>
    public static FolderScan ScanFolders(IReadOnlyList<string> roots, IReadOnlyList<string> patterns, bool recursive, ParseCache? cache = null)
    {
        cache ??= ParseCache.Shared;
        cache.BeginScan();
        var scan = new FolderScan();
        var d = scan.Diagnostic;
        d.Recursive = recursive;

        // Normalise here too, so a caller that bypasses OrganiserStore's helpers
        // still can't match nothing or scan a folder twice.
        var pats = OrganiserStore.NormalisePatterns(patterns);
        d.Patterns = pats;
        var folders = OrganiserStore.NormaliseRoots(roots);
        d.RootSet = folders.Count > 0;

        var option = recursive ? SearchOption.AllDirectories : SearchOption.TopDirectoryOnly;
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);     // every file, across folders: what the cache keeps
        var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var root in folders)
        {
            var rd = new RootDiagnostic { Path = root, Exists = Directory.Exists(root) };
            d.Roots.Add(rd);
            if (!rd.Exists) continue;
            d.RootExists = true;

            var paths = Discover(root, pats, option, seen);
            rd.MatchedFiles = paths.Count;
            d.MatchedFiles += paths.Count;

            var project = SessionLocator.ProjectNameOf(root);
            foreach (var s in ReadAll(paths, cache))
            {
                s.Root = root;
                s.Project = project;
                if (ids.Add(s.Id)) scan.Sessions.Add(s);
                else Log.Warn("SessionReader.ScanFolders", null, $"session {s.Id} is under more than one folder; keeping the first, ignoring the copy in {root}");
            }

            // Only when a folder matched nothing do we ask "is it actually empty, or
            // full of files we no longer recognise?" — the latter is the signature
            // of a Claude format change, and the UI calls it out explicitly.
            if (paths.Count == 0)
            {
                try
                {
                    var others = Directory.EnumerateFiles(root, "*", option).Take(OtherFilesProbeCap + 1).Count();
                    rd.OtherFilesCapped = others > OtherFilesProbeCap;
                    rd.OtherFiles = rd.OtherFilesCapped ? OtherFilesProbeCap : others;
                    d.OtherFiles += rd.OtherFiles;
                    d.OtherFilesCapped |= rd.OtherFilesCapped;
                }
                catch (Exception ex)
                {
                    Log.Warn("SessionReader.ScanFolders", ex);
                    // Probe is best-effort; leave OtherFiles at 0.
                }
            }
        }

        // Forget files this scan didn't enumerate — deleted, or left behind by a
        // change of folders or patterns.
        cache.Keep(seen);

        // Newest real activity first, by the latest in-file "timestamp" — not the
        // OS file-write time, which bumps on metadata-only writes (mode / ai-title
        // lines) and so doesn't reflect actual conversation. Falls back to mtime
        // only for the rare file with no timestamped line at all (e.g. caught
        // mid-creation), keeping it sensibly placed rather than dumped last.
        scan.Sessions.Sort((a, b) =>
            (b.LatestActivityUtc ?? b.ModifiedUtc).CompareTo(a.LatestActivityUtc ?? a.ModifiedUtc));
        return scan;
    }

    /// <summary>The session files under one folder, in discovery order, that
    /// <paramref name="seen"/> hasn't got yet (it takes them). A pattern that can't
    /// be enumerated is skipped, not fatal.</summary>
    private static List<string> Discover(string root, IReadOnlyList<string> patterns, SearchOption option, HashSet<string> seen)
    {
        var paths = new List<string>();
        foreach (var pattern in patterns)
        {
            IEnumerable<string> files;
            try
            {
                files = Directory.EnumerateFiles(root, pattern, option);
            }
            catch (Exception ex)
            {
                Log.Warn("SessionReader.Discover", ex);
                // A single malformed pattern shouldn't sink the whole scan.
                continue;
            }

            foreach (var path in files)
                if (seen.Add(path)) paths.Add(path);
        }
        return paths;
    }

    /// <summary>
    /// The sessions in <paramref name="paths"/>, read in parallel: each is
    /// independent (a pass touches no shared state, and the cache is concurrent),
    /// and a cold scan of a few hundred megabytes is otherwise a single core's
    /// worth of JSON for several seconds. One core is left free so the UI thread
    /// stays smooth. An unreadable file is skipped rather than failing the load.
    /// </summary>
    private static List<SessionInfo> ReadAll(List<string> paths, ParseCache cache)
    {
        var results = new ConcurrentBag<SessionInfo>();
        Parallel.ForEach(paths,
            new ParallelOptions { MaxDegreeOfParallelism = Math.Max(2, Environment.ProcessorCount - 1) },
            path =>
            {
                try
                {
                    var fi = new FileInfo(path);
                    var parsed = ScanCached(path, fi, cache);
                    results.Add(new SessionInfo
                    {
                        Id = Path.GetFileNameWithoutExtension(path),
                        Title = parsed.Title ?? Path.GetFileNameWithoutExtension(path),
                        ModifiedUtc = fi.LastWriteTimeUtc,
                        FirstActivityUtc = parsed.FirstActivityUtc,
                        LatestActivityUtc = parsed.LatestActivityUtc,
                        CwdCounts = parsed.Cwds,
                        Usage = parsed.Usage,
                    });
                }
                catch (Exception ex)
                {
                    Log.Warn("SessionReader.ReadAll", ex);
                }
            });
        return results.ToList();
    }

    internal static (string? Title, DateTime? FirstActivityUtc, DateTime? LatestActivityUtc,
        Dictionary<string, CwdUse> Cwds, UsageTotals? Usage) ScanWith(string path, bool fast)
    {
        var p = ScanInto(new ParsedFile(), path, fast, 0, 0, 0);
        return (p.Title, p.FirstActivityUtc, p.LatestActivityUtc, p.Cwds, p.Usage);
    }

    /// <summary>
    /// Which line reader a pass uses. The fast one reads the file as UTF-8 bytes and
    /// skims each record with <see cref="Utf8JsonReader"/>, never building a DOM for
    /// the assistant messages that make up most of a transcript's bytes; the slow
    /// one is the original <see cref="JsonDocument"/> pass, kept so a test can prove
    /// the two agree on every real transcript. Both feed the same
    /// <see cref="Accumulator"/>, so the rules live in one place.
    /// </summary>
    internal static bool UseFastReader = true;

    /// <summary>
    /// Feed the records of <paramref name="path"/> from byte <paramref name="start"/>
    /// on into an accumulator seeded from <paramref name="seed"/> — an empty
    /// <see cref="ParsedFile"/> and offset zero for a full parse, the previous state
    /// and its offset for a resume — and hand back the new state, stamped with where
    /// it stopped. <paramref name="skipLength"/> / <paramref name="skipHash"/> name
    /// an unterminated tail the previous pass already fed, so it isn't fed again.
    /// Never throws: an unreadable file yields whatever the pass had gathered by
    /// then, so the title it found so far and the cwds it did see still name and
    /// place the session until the next scan.
    /// </summary>
    private static ParsedFile ScanInto(ParsedFile seed, string path, bool fast, long start, int skipLength, ulong skipHash)
    {
        var acc = new Accumulator(seed);
        var cursor = new LineCursor { Consumed = start };
        try
        {
            foreach (var rec in fast ? SkimRecords(path, start, cursor, skipLength, skipHash) : ParseRecords(path))
                acc.Feed(rec);
        }
        catch (Exception ex)
        {
            Log.Warn("SessionReader.Scan", ex);
        }
        var result = acc.Finish();
        if (fast)
        {
            result.Offset = cursor.Consumed;
            result.Anchor = ReadAnchor(path, cursor.Consumed);
            result.TailLength = cursor.TailFed ? cursor.TailLength : 0;
            result.TailHash = cursor.TailFed ? cursor.TailHash : 0;
        }
        return result;
    }

    /// <summary>
    /// The rules, applied one record at a time to a running <see cref="ParsedFile"/>:
    ///   • the title candidates, in VS Code's preference order — the last
    ///     "custom-title" (renamed in VS Code), the last "ai-title", the last
    ///     "summary" (older format), the first user message's typed text;
    ///   • the earliest and latest "timestamp" — but only from genuine conversation
    ///     turns (an assistant message, or a user message carrying real prompt text).
    ///     Everything else is skipped: bookkeeping records (attachment, ai-title, mode,
    ///     last-prompt, queue-operation, file-history-*; the set grows with Claude
    ///     Code, so only "user" and "assistant" are recognised rather than the rest
    ///     enumerated), machine-only user records (a bare tool_result, a harness tag
    ///     with nothing typed), and sub-agent traffic (isSidechain). These can be
    ///     written days after the conversation ended, so counting them made the
    ///     "Claude last timestamp" jump ahead of VS Code's list;
    ///   • a tally of the "cwd" each of those turns was stamped with — where the
    ///     session was working, which the host resolves to git trees (see
    ///     <see cref="GitTrees"/>) — each keeping its timestamps, folded into spans of
    ///     continuous activity at the end. Gated the same way: bookkeeping records
    ///     carry a cwd too, and one written days later from another folder would
    ///     misreport where the conversation happened. (The records also carry a
    ///     "gitBranch", but it's the literal "HEAD" whenever the start folder isn't a
    ///     repository — every session on a board rooted at a folder of repositories —
    ///     and the tree history answers better anyway.)
    ///   • token usage from each assistant message's "usage" block, counted once per
    ///     message id (Claude Code writes one record per streamed block, each
    ///     repeating the same figures).
    /// Built from a seed and never writes into it: the seed may be the cached state
    /// of a previous pass, still shared with the sessions that pass produced.
    /// </summary>
    private sealed class Accumulator
    {
        private readonly ParsedFile _s;
        private readonly Dictionary<string, CwdSpan> _cwds = new(StringComparer.OrdinalIgnoreCase);

        public Accumulator(ParsedFile seed)
        {
            _s = new ParsedFile
            {
                LastCustomTitle = seed.LastCustomTitle,
                LastAiTitle = seed.LastAiTitle,
                LastSummary = seed.LastSummary,
                FirstUser = seed.FirstUser,
                EarliestTs = seed.EarliestTs,
                LatestTs = seed.LatestTs,
                LastMessageId = seed.LastMessageId,
                Usage = seed.Usage is null ? null : new UsageTotals
                {
                    InputTokens = seed.Usage.InputTokens,
                    OutputTokens = seed.Usage.OutputTokens,
                    CacheReadTokens = seed.Usage.CacheReadTokens,
                    CacheWriteTokens = seed.Usage.CacheWriteTokens,
                    Turns = seed.Usage.Turns,
                    OutputByModel = new Dictionary<string, long>(seed.Usage.OutputByModel, StringComparer.Ordinal),
                },
            };
            foreach (var (cwd, use) in seed.Cwds)
                _cwds[cwd] = new CwdSpan { Records = use.Records, Spans = new List<ActivitySpan>(use.Spans) };
        }

        public void Feed(in Rec rec)
        {
            // A sub-agent's conversation rides in the same file. It isn't the user's,
            // so it neither dates the session nor places it — the same gate
            // LastExchanges applies.
            if (rec.Sidechain) return;

            var type = rec.Type;

            // The typed part of a user record, or null for a machine-only one (a
            // bare tool_result, a slash command's <command-name> envelope, a
            // compaction summary) — which is exactly what we want to exclude from
            // the activity timestamp and the title.
            var userText = type == "user" ? CleanPrompt(rec.UserText) : null;

            if (type == "assistant" && rec.Usage is { } u && rec.MessageId != _s.LastMessageId)
            {
                _s.LastMessageId = rec.MessageId;
                _s.Usage ??= new UsageTotals();
                _s.Usage.Turns++;
                _s.Usage.InputTokens += u.Input;
                _s.Usage.OutputTokens += u.Output;
                _s.Usage.CacheReadTokens += u.CacheRead;
                _s.Usage.CacheWriteTokens += u.CacheWrite;
                if (rec.Model is { Length: > 0 } model)
                    _s.Usage.OutputByModel[model] = _s.Usage.OutputByModel.GetValueOrDefault(model) + u.Output;
            }

            // Only genuine conversation turns count toward the activity stamps.
            if (type == "assistant" || (type == "user" && userText != null))
            {
                var ts = rec.Timestamp;
                if (!string.IsNullOrWhiteSpace(ts))
                {
                    // ISO-8601 UTC sorts lexicographically in chronological order,
                    // so the max is the latest and the min the earliest, whatever
                    // the line order.
                    if (_s.LatestTs == null || string.CompareOrdinal(ts, _s.LatestTs) > 0) _s.LatestTs = ts;
                    if (_s.EarliestTs == null || string.CompareOrdinal(ts, _s.EarliestTs) < 0) _s.EarliestTs = ts;
                }

                var cwd = rec.Cwd;
                if (!string.IsNullOrWhiteSpace(cwd))
                {
                    if (!_cwds.TryGetValue(cwd!, out var span))
                        _cwds[cwd!] = span = new CwdSpan();
                    span.Records++;
                    if (!string.IsNullOrWhiteSpace(ts)) span.Stamps.Add(ts!);
                }
            }

            if (type == "custom-title")
            {
                if (!string.IsNullOrWhiteSpace(rec.CustomTitle)) _s.LastCustomTitle = rec.CustomTitle;
                return;
            }
            if (type == "ai-title")
            {
                if (!string.IsNullOrWhiteSpace(rec.AiTitle)) _s.LastAiTitle = rec.AiTitle;
                return;
            }
            if (type == "summary")
            {
                if (!string.IsNullOrWhiteSpace(rec.Summary)) _s.LastSummary = rec.Summary;
                return;
            }

            // The typed text only: a first prompt that arrived with editor context
            // in front of it would otherwise title the session with that context,
            // and a record that was nothing but machinery is passed over for the
            // first one that isn't.
            if (_s.FirstUser == null && type == "user")
                _s.FirstUser = userText;
        }

        public ParsedFile Finish()
        {
            _s.Cwds = Uses(_cwds);
            return _s;
        }
    }

    /// <summary>The handful of fields one transcript record contributes to a scan.
    /// <see cref="UserText"/> is the raw text of a user record (harness tags and
    /// all; <see cref="CleanPrompt"/> is applied by the consumer) and null for every
    /// other type.</summary>
    private readonly record struct Rec(string? Type, string? Timestamp, string? Cwd, bool Sidechain,
        string? CustomTitle, string? AiTitle, string? Summary, string? UserText,
        string? MessageId = null, string? Model = null, TokenUsage? Usage = null);

    /// <summary>One assistant record's <c>message.usage</c> block.</summary>
    private readonly record struct TokenUsage(long Input, long Output, long CacheRead, long CacheWrite);

    private static long GetLong(JsonElement el, string name) =>
        el.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var x) ? x : 0;

    private static TokenUsage? UsageOf(JsonElement msg) =>
        msg.ValueKind == JsonValueKind.Object && msg.TryGetProperty("usage", out var u) && u.ValueKind == JsonValueKind.Object
            ? new TokenUsage(GetLong(u, "input_tokens"), GetLong(u, "output_tokens"),
                             GetLong(u, "cache_read_input_tokens"), GetLong(u, "cache_creation_input_tokens"))
            : null;

    /// <summary>The original producer: one <see cref="JsonDocument"/> per line.</summary>
    private static IEnumerable<Rec> ParseRecords(string path)
    {
        foreach (var line in File.ReadLines(path))
        {
            if (string.IsNullOrWhiteSpace(line)) continue;

            JsonDocument doc;
            try { doc = JsonDocument.Parse(line); }
            catch { continue; }

            using (doc)
            {
                var el = doc.RootElement;
                if (el.ValueKind != JsonValueKind.Object) continue;
                var type = GetString(el, "type");
                var hasMsg = el.TryGetProperty("message", out var msg);
                var assistant = type == "assistant" && hasMsg && msg.ValueKind == JsonValueKind.Object;
                yield return new Rec(
                    type, GetString(el, "timestamp"), GetString(el, "cwd"),
                    el.TryGetProperty("isSidechain", out var sc) && sc.ValueKind == JsonValueKind.True,
                    GetString(el, "customTitle"), GetString(el, "aiTitle"), GetString(el, "summary"),
                    type == "user" && hasMsg ? ExtractUserText(msg) : null,
                    assistant ? GetString(msg, "id") : null,
                    assistant ? GetString(msg, "model") : null,
                    assistant ? UsageOf(msg) : null);
            }
        }
    }

    /// <summary>
    /// The fast producer: the file as UTF-8 bytes, each line skimmed with a
    /// forward-only <see cref="Utf8JsonReader"/>. Only the top-level scalars are
    /// read; the <c>message</c> object is materialised for user records (a prompt
    /// is small) and skipped outright for everything else — and that is where the
    /// bytes are: assistant turns carrying tool calls and tool results. A line the
    /// reader can't make sense of is skipped, exactly as a failed
    /// <see cref="JsonDocument.Parse(string, JsonDocumentOptions)"/> was.
    /// </summary>
    private static IEnumerable<Rec> SkimRecords(string path, long start, LineCursor cursor, int skipLength, ulong skipHash)
    {
        var first = true;
        foreach (var line in ReadLinesUtf8(path, start, cursor))
        {
            // The previous pass read a final record that had no newline yet and
            // stopped before it; if it is still there, it has been counted.
            if (first && skipLength > 0 && line.Length == skipLength && Fnv1a(line.Span) == skipHash) { first = false; continue; }
            first = false;
            var skimmed = TrySkim(line.Span, out var rec);
            if (cursor.AtTail) cursor.TailFed = skimmed;
            if (skimmed) yield return rec;
        }
    }

    /// <summary>What the byte-line reader has handed out so far: the byte just past
    /// the last newline (where a later pass may resume), and the unterminated final
    /// line, if there was one, by length and hash.</summary>
    private sealed class LineCursor
    {
        public long Consumed;
        public bool AtTail;
        public int TailLength;
        public ulong TailHash;
        public bool TailFed;
    }

    /// <summary>FNV-1a, 64-bit — enough to recognise the same line again.</summary>
    private static ulong Fnv1a(ReadOnlySpan<byte> data)
    {
        var h = 14695981039346656037UL;
        foreach (var b in data) { h ^= b; h *= 1099511628211UL; }
        return h;
    }

    private static bool TrySkim(ReadOnlySpan<byte> line, out Rec rec)
    {
        rec = default;
        JsonDocument? message = null;
        try
        {
            var r = new Utf8JsonReader(line, isFinalBlock: true, state: default);
            if (!r.Read() || r.TokenType != JsonTokenType.StartObject) return false;

            string? type = null, ts = null, cwd = null, custom = null, ai = null, summary = null, userText = null;
            string? msgId = null, model = null;
            TokenUsage? tokens = null;
            var side = false;
            var sawType = false;

            while (r.Read() && r.TokenType == JsonTokenType.PropertyName)
            {
                if (r.ValueTextEquals("type"u8))
                {
                    r.Read(); sawType = true;
                    type = r.TokenType == JsonTokenType.String ? r.GetString() : null;
                    // The message arrived before the type said whose it was: drop
                    // it now if it turns out to belong to neither conversation role.
                    if (message is not null && type is not ("user" or "assistant")) { message.Dispose(); message = null; }
                }
                else if (r.ValueTextEquals("timestamp"u8)) { r.Read(); ts = r.TokenType == JsonTokenType.String ? r.GetString() : null; }
                else if (r.ValueTextEquals("cwd"u8)) { r.Read(); cwd = r.TokenType == JsonTokenType.String ? r.GetString() : null; }
                else if (r.ValueTextEquals("isSidechain"u8)) { r.Read(); side = r.TokenType == JsonTokenType.True; }
                else if (r.ValueTextEquals("customTitle"u8)) { r.Read(); custom = r.TokenType == JsonTokenType.String ? r.GetString() : null; }
                else if (r.ValueTextEquals("aiTitle"u8)) { r.Read(); ai = r.TokenType == JsonTokenType.String ? r.GetString() : null; }
                else if (r.ValueTextEquals("summary"u8)) { r.Read(); summary = r.TokenType == JsonTokenType.String ? r.GetString() : null; }
                else if (r.ValueTextEquals("message"u8))
                {
                    r.Read();
                    // A user record's message is skimmed for its text blocks — not
                    // materialised, because tool results ride in user records too
                    // and can be a file's worth of bytes. Claude writes "type"
                    // before "message", but nothing promises it; until the type
                    // is known the message has to be kept whole.
                    if (sawType && type == "user") userText = SkimUserText(ref r);
                    else if (sawType && type == "assistant") SkimAssistantMeta(ref r, out msgId, out model, out tokens);
                    else if (!sawType) message = JsonDocument.ParseValue(ref r);
                    else r.Skip();
                }
                else { r.Read(); r.Skip(); }
            }

            if (message is not null)
            {
                if (type == "user") userText = ExtractUserText(message.RootElement);
                else if (type == "assistant" && message.RootElement.ValueKind == JsonValueKind.Object)
                {
                    msgId = GetString(message.RootElement, "id");
                    model = GetString(message.RootElement, "model");
                    tokens = UsageOf(message.RootElement);
                }
            }
            rec = new Rec(type, ts, cwd, side, custom, ai, summary, userText, msgId, model, tokens);
            return true;
        }
        catch (JsonException)
        {
            return false;
        }
        finally
        {
            message?.Dispose();
        }
    }

    /// <summary>An assistant record's message id, model and usage block, read off a
    /// forward-only reader positioned at the <c>message</c> value; the content —
    /// the bulk of the bytes — is skipped.</summary>
    private static void SkimAssistantMeta(ref Utf8JsonReader r, out string? id, out string? model, out TokenUsage? usage)
    {
        id = null; model = null; usage = null;
        if (r.TokenType != JsonTokenType.StartObject) { r.Skip(); return; }
        while (r.Read() && r.TokenType == JsonTokenType.PropertyName)
        {
            if (r.ValueTextEquals("id"u8)) { r.Read(); id = r.TokenType == JsonTokenType.String ? r.GetString() : null; }
            else if (r.ValueTextEquals("model"u8)) { r.Read(); model = r.TokenType == JsonTokenType.String ? r.GetString() : null; }
            else if (r.ValueTextEquals("usage"u8))
            {
                r.Read();
                if (r.TokenType != JsonTokenType.StartObject) { r.Skip(); continue; }
                long input = 0, output = 0, cr = 0, cw = 0;
                while (r.Read() && r.TokenType == JsonTokenType.PropertyName)
                {
                    if (r.ValueTextEquals("input_tokens"u8)) { r.Read(); input = r.TokenType == JsonTokenType.Number && r.TryGetInt64(out var v) ? v : 0; }
                    else if (r.ValueTextEquals("output_tokens"u8)) { r.Read(); output = r.TokenType == JsonTokenType.Number && r.TryGetInt64(out var v) ? v : 0; }
                    else if (r.ValueTextEquals("cache_read_input_tokens"u8)) { r.Read(); cr = r.TokenType == JsonTokenType.Number && r.TryGetInt64(out var v) ? v : 0; }
                    else if (r.ValueTextEquals("cache_creation_input_tokens"u8)) { r.Read(); cw = r.TokenType == JsonTokenType.Number && r.TryGetInt64(out var v) ? v : 0; }
                    else { r.Read(); r.Skip(); }
                }
                usage = new TokenUsage(input, output, cr, cw);
            }
            else { r.Read(); r.Skip(); }
        }
    }

    /// <summary>
    /// <see cref="ExtractUserText"/> over a forward-only reader positioned at a
    /// record's <c>message</c> value: the same text, the same image marker, the
    /// same null for a machine-only record, without building a DOM — a tool
    /// result's payload is walked past, never allocated.
    /// </summary>
    private static string? SkimUserText(ref Utf8JsonReader r)
    {
        if (r.TokenType != JsonTokenType.StartObject) { r.Skip(); return null; }
        string? result = null;
        while (r.Read() && r.TokenType == JsonTokenType.PropertyName)
        {
            if (!r.ValueTextEquals("content"u8)) { r.Read(); r.Skip(); continue; }
            r.Read();
            if (r.TokenType == JsonTokenType.String) { result = r.GetString(); continue; }
            if (r.TokenType != JsonTokenType.StartArray) { r.Skip(); continue; }

            var parts = new List<string>();
            int images = 0, toolResults = 0;
            while (r.Read() && r.TokenType != JsonTokenType.EndArray)
            {
                if (r.TokenType != JsonTokenType.StartObject) { r.Skip(); continue; }
                string? kind = null, text = null;
                while (r.Read() && r.TokenType == JsonTokenType.PropertyName)
                {
                    if (r.ValueTextEquals("type"u8)) { r.Read(); kind = r.TokenType == JsonTokenType.String ? r.GetString() : null; }
                    else if (r.ValueTextEquals("text"u8)) { r.Read(); text = r.TokenType == JsonTokenType.String ? r.GetString() : null; }
                    else { r.Read(); r.Skip(); }
                }
                if (kind == "image") images++;
                else if (kind == "tool_result") toolResults++;
                else if (kind == "text" && !string.IsNullOrWhiteSpace(text)) parts.Add(text!);
            }
            if (images > 0 && toolResults == 0)
                parts.Add(images == 1 ? "[image]" : $"[{images} images]");
            result = parts.Count == 0 ? null : string.Join("\n\n", parts);
        }
        return result;
    }

    /// <summary>
    /// Each line of a file from byte <paramref name="start"/> on, as UTF-8 bytes,
    /// without decoding to a string. The memory handed out is a window on the
    /// reader's buffer and is valid only until the next line is asked for. A final
    /// line with no newline is still yielded (a complete record written without one
    /// parses; a half-written one fails to skim and is skipped, as before) — flagged
    /// on the <paramref name="cursor"/>, which also tracks the byte past the last
    /// newline seen, the point a later pass can resume from. Shared read access,
    /// because Claude holds the live transcript open for append.
    /// </summary>
    private static IEnumerable<ReadOnlyMemory<byte>> ReadLinesUtf8(string path, long start, LineCursor cursor)
    {
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 1 << 16, FileOptions.SequentialScan);
        if (start > 0) fs.Seek(start, SeekOrigin.Begin);
        var position = start;                                   // file offset of buf[0]
        var buf = new byte[1 << 18];
        var len = 0;
        int n;
        while ((n = fs.Read(buf, len, buf.Length - len)) > 0)
        {
            len += n;
            var lineStart = 0;
            int nl;
            while ((nl = Array.IndexOf(buf, (byte)'\n', lineStart, len - lineStart)) >= 0)
            {
                var end = nl > lineStart && buf[nl - 1] == (byte)'\r' ? nl - 1 : nl;
                cursor.Consumed = position + nl + 1;
                if (end > lineStart) yield return new ReadOnlyMemory<byte>(buf, lineStart, end - lineStart);
                lineStart = nl + 1;
            }
            if (lineStart == 0 && len == buf.Length)
            {
                Array.Resize(ref buf, buf.Length * 2);          // one line longer than the buffer
            }
            else
            {
                Buffer.BlockCopy(buf, lineStart, buf, 0, len - lineStart);
                position += lineStart;
                len -= lineStart;
            }
        }
        if (len > 0)
        {
            var end = buf[len - 1] == (byte)'\r' ? len - 1 : len;
            if (end > 0)
            {
                cursor.AtTail = true;
                cursor.TailLength = end;
                cursor.TailHash = Fnv1a(new ReadOnlySpan<byte>(buf, 0, end));
                yield return new ReadOnlyMemory<byte>(buf, 0, end);
            }
        }
    }

    /// <summary>Per-cwd tally while the pass runs: the count, the spans a previous
    /// pass had already folded (when resuming from its state), and every new
    /// timestamp as its raw ISO string — so each record costs an append, not a
    /// parse. The folding into activity spans happens once, at the end.</summary>
    private sealed class CwdSpan
    {
        public int Records;
        public List<ActivitySpan> Spans = [];
        public List<string> Stamps = [];
    }

    /// <summary>
    /// The finished pass's tallies, each cwd's timestamps folded into merged
    /// <see cref="ActivitySpan"/>s: parsed once each, sorted, and records within
    /// <see cref="ActivitySpan.MergeGapMinutes"/> of each other joined into one
    /// stretch. Spans rather than a single first-to-last window because a window
    /// spans the idle days between two visits, and everything that happened in the
    /// tree in between — checkouts, commits — would be credited to a session that
    /// wasn't there. A resumed pass folds its new stamps into the spans the previous
    /// pass left: the same closure, reached in two steps. Nothing here writes into a
    /// span object it was handed — the previous scan's sessions still hold those.
    /// </summary>
    private static Dictionary<string, CwdUse> Uses(Dictionary<string, CwdSpan> spans)
    {
        var gap = TimeSpan.FromMinutes(ActivitySpan.MergeGapMinutes);
        var result = new Dictionary<string, CwdUse>(spans.Count, StringComparer.OrdinalIgnoreCase);
        foreach (var (cwd, s) in spans)
        {
            var points = new List<ActivitySpan>(s.Spans.Count + s.Stamps.Count);
            points.AddRange(s.Spans);
            foreach (var iso in s.Stamps)
                if (ParseUtc(iso) is DateTime t) points.Add(new ActivitySpan { FirstUtc = t, LastUtc = t });
            points.Sort((a, b) => a.FirstUtc.CompareTo(b.FirstUtc));

            var merged = new List<ActivitySpan>();
            foreach (var p in points)
            {
                if (merged.Count > 0 && p.FirstUtc - merged[^1].LastUtc <= gap)
                {
                    if (p.LastUtc > merged[^1].LastUtc)
                        merged[^1] = new ActivitySpan { FirstUtc = merged[^1].FirstUtc, LastUtc = p.LastUtc };
                }
                else merged.Add(new ActivitySpan { FirstUtc = p.FirstUtc, LastUtc = p.LastUtc });
            }
            result[cwd] = new CwdUse { Records = s.Records, Spans = merged };
        }
        return result;
    }

    /// <summary>A record's ISO-8601 timestamp as UTC, or null when it's missing or
    /// unparseable. An offset is honoured; a stamp without one is read as UTC, which
    /// is what Claude writes.</summary>
    private static DateTime? ParseUtc(string? ts)
    {
        if (string.IsNullOrWhiteSpace(ts)) return null;
        return DateTimeOffset.TryParse(ts, System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal,
            out var dto)
            ? dto.UtcDateTime
            : null;
    }

    /// <summary>
    /// Every "text" block of one user record, joined with a blank line — the raw
    /// text, harness machinery included; <see cref="CleanPrompt"/> reduces it to the
    /// typed part. Null when the record carries no text at all (a bare
    /// <c>tool_result</c>), which is what marks it machine-only.
    /// <para>
    /// All the blocks, not the first. A prompt sent with a selection in the editor,
    /// or straight after opening a file there, arrives as two — the IDE's
    /// <c>&lt;ide_selection&gt;</c> / <c>&lt;ide_opened_file&gt;</c> context first
    /// and the typed text second. Taking the first block alone handed that context
    /// to the caller as the prompt; once stripped, nothing was left, so the record
    /// read as machinery and the exchange it began was lost — its reply folded into
    /// the exchange before it.
    /// </para>
    /// </summary>
    private static string? ExtractUserText(JsonElement msg, ImageSink? images = null) =>
        ExtractText(msg, trimBlocks: false, images);

    /// <summary>
    /// One session's corner of the image cache, handed to the extractor by the
    /// reads that are allowed to write images out. It exists so the two callers
    /// can be told apart at a glance: the folder scan passes nothing — it runs on
    /// every watcher tick over every transcript, and must not so much as look at a
    /// <c>source</c> block — while the on-demand exchange read passes one, and gets
    /// pictures instead of a count.
    /// </summary>
    private sealed class ImageSink
    {
        private readonly IImageStore _store;
        private readonly string _sessionId;
        public ImageSink(IImageStore store, string sessionId) { _store = store; _sessionId = sessionId; }
        public string? Save(string base64, string? mediaType) => _store.Save(_sessionId, base64, mediaType);
    }

    /// <summary>The sink for one transcript, or null when the caller didn't ask for
    /// images. The session id is the file's own name, which is what the board keys
    /// everything else off too.</summary>
    private static ImageSink? SinkFor(string path, IImageStore? store) =>
        store is null ? null : new ImageSink(store, Path.GetFileNameWithoutExtension(path));

    /// <summary>
    /// What stands in for the image blocks of one record. Without a sink, the count
    /// that has always been there — <c>[image]</c>, <c>[3 images]</c>. With one,
    /// each image is written to the cache and named as a Markdown image pointing at
    /// the file, so the same string renders as a picture in the report, survives
    /// being pulled into a card's notes, and still says what it is when the markup
    /// is stripped off. An image that couldn't be written falls back to being
    /// named, so one failure doesn't cost the others.
    /// </summary>
    private static string ImageMarkers(int count, List<JsonElement>? blocks, ImageSink? sink)
    {
        if (sink is null || blocks is null || blocks.Count == 0)
            return count == 1 ? "[image]" : $"[{count} images]";

        var marks = new List<string>(blocks.Count);
        for (var i = 0; i < blocks.Count; i++)
        {
            var label = blocks.Count == 1 ? "image" : "image " + (i + 1);
            string? saved = null;
            if (blocks[i].TryGetProperty("source", out var src) && src.ValueKind == JsonValueKind.Object &&
                GetString(src, "type") == "base64")
                saved = sink.Save(GetString(src, "data") ?? "", GetString(src, "media_type"));
            marks.Add(saved is null ? $"[{label}]" : $"![{label}]({FileUri(saved)})");
        }
        return string.Join(" ", marks);
    }

    /// <summary>
    /// A path as a <c>file:///</c> URI fit to sit inside <c>](…)</c>: brackets are
    /// percent-encoded on top of what <see cref="Uri"/> does, because a closing
    /// parenthesis anywhere in the path would otherwise end the link early.
    /// </summary>
    internal static string FileUri(string path)
    {
        try
        {
            return new Uri(path).AbsoluteUri.Replace("(", "%28", StringComparison.Ordinal)
                                            .Replace(")", "%29", StringComparison.Ordinal);
        }
        catch { return path; }
    }

    /// <summary>
    /// The text blocks of a <c>message</c>, joined with a blank line. User blocks
    /// are kept verbatim (<see cref="CleanPrompt"/> trims once it has stripped the
    /// harness tags); assistant blocks are trimmed individually, because the caller
    /// wants the whole response readable as it was written. Null when the message
    /// carries no text at all.
    /// </summary>
    private static string? ExtractText(JsonElement msg, bool trimBlocks, ImageSink? images = null)
    {
        if (msg.ValueKind != JsonValueKind.Object) return null;

        if (!msg.TryGetProperty("content", out var content)) return null;

        // content may be a plain string or an array of blocks
        if (content.ValueKind == JsonValueKind.String)
            return content.GetString();

        if (content.ValueKind != JsonValueKind.Array) return null;

        var parts = new List<string>();
        // The image blocks themselves, but only when somebody is going to write
        // them out. They are held rather than saved on sight because a tool_result
        // later in the same array disowns them, and nothing should hit the disk for
        // an image that turns out not to be yours.
        List<JsonElement>? shots = images is null ? null : [];
        int imageCount = 0, toolResults = 0;
        foreach (var block in content.EnumerateArray())
        {
            if (block.ValueKind != JsonValueKind.Object) continue;
            var kind = GetString(block, "type");
            if (kind == "image") { imageCount++; shots?.Add(block); continue; }
            if (kind == "tool_result") { toolResults++; continue; }
            if (kind != "text") continue;
            var t = GetString(block, "text");
            if (!string.IsNullOrWhiteSpace(t)) parts.Add(trimBlocks ? t!.Trim() : t!);
        }
        // A pasted screenshot with nothing typed is still a prompt — the person
        // sent it and Claude answered it — so it is named rather than dropped;
        // dropping it folded the reply into the exchange before. Images that ride
        // along with a tool_result are the tool's, not the person's.
        if (imageCount > 0 && toolResults == 0)
            parts.Add(ImageMarkers(imageCount, shots, images));
        return parts.Count == 0 ? null : string.Join("\n\n", parts);
    }

    /// <summary>One turn of the conversation: what you asked, and everything Claude
    /// said in reply before you spoke again.</summary>
    public sealed class Exchange
    {
        /// <summary>The prompt text, or null for replies that precede any prompt in
        /// the file (a resumed session can open mid-conversation).</summary>
        public string? Prompt { get; init; }
        public string? PromptTimestampUtc { get; init; }

        /// <summary>Every assistant text turn that followed the prompt, joined with
        /// blank lines. Empty when the prompt is the last thing in the file.</summary>
        public string Reply { get; init; } = "";
        public string? ReplyTimestampUtc { get; init; }

        /// <summary>How many separate assistant turns the reply was joined from. One
        /// prompt usually draws several — Claude speaks, runs a tool, speaks again.</summary>
        public int ReplyTurns { get; init; }
    }

    /// <summary>
    /// The last <paramref name="count"/> exchanges in a session file, newest first.
    /// <para>
    /// An exchange is one prompt plus all the assistant text that followed it, which
    /// is the unit a person reads in — the final assistant turn on its own would be
    /// the tail of a reply rather than the reply, and without the prompt above it
    /// there is nothing to say what the reply was answering. Machine-only user
    /// records (a bare <c>tool_result</c>) don't start an exchange, and sub-agent
    /// traffic (<c>isSidechain</c>) is skipped entirely: it's Claude talking to
    /// itself, not to you. The context the harness puts in front of a prompt — a
    /// system reminder, what was selected or open in the editor — is stripped
    /// (<see cref="CleanPrompt"/>), so a prompt sent with a selection attached is
    /// read as the prompt it is rather than as machinery.
    /// </para>
    /// <para>
    /// The file is walked once, front to back, holding at most
    /// <paramref name="count"/> exchanges, because the read is the expensive part and
    /// not the keeping. Never throws: an unreadable or half-written file yields
    /// whatever was found before the error.
    /// </para>
    /// <para>
    /// <paramref name="count"/> of zero or less means "every exchange in the file" —
    /// what the report's <b>Max</b> setting asks for. That can't be taken literally
    /// on a transcript of any size, so <paramref name="maxChars"/> bounds the text
    /// held: once over, the oldest exchanges are dropped until it fits, and how many
    /// went is returned in <paramref name="dropped"/> so the caller can say so rather
    /// than quietly showing less than it was asked for. The newest exchange is always
    /// kept, however big it is on its own.
    /// </para>
    /// <para>
    /// Pass an <paramref name="images"/> store and the pasted screenshots in a
    /// prompt are written out to it and named as Markdown images pointing at the
    /// files, instead of being counted (<c>[3 images]</c>). It is a parameter and
    /// not a default because the folder scan shares this file's extractor and must
    /// never do it: the scan re-reads every transcript on every watcher tick, and
    /// decoding a third of a megabyte of base64 per screenshot would be the most
    /// expensive thing it does.
    /// </para>
    /// </summary>
    public static List<Exchange> LastExchanges(string path, int count, int maxChars, out int dropped, IImageStore? images = null)
    {
        // A bounded request reads from the end of the file and stops as soon as it
        // has enough — the common case (one exchange for a card, a handful for the
        // report) on a 40 MB transcript is then a few kilobytes of I/O, not the
        // whole file. Unlimited ("Max") still walks front to back.
        if (count >= 1) return LastExchangesBackward(path, count, maxChars, out dropped, images);

        var sink = SinkFor(path, images);

        var unlimited = count < 1;

        // Built in file order and trimmed from the front, so at no point do we hold
        // more than `count` of them — or, when that's unlimited, more than `maxChars`
        // of text — however long the transcript is.
        var open = new LinkedList<Builder>();
        var chars = 0L;
        var seen = 0;              // every exchange the file turned out to hold

        // Drop the oldest until the list is back inside both bounds. The last one
        // standing is the newest, and it is never dropped: a reply that is on its own
        // over budget is still the thing you asked for. What each removal was *for*
        // isn't worth attributing here — an exchange dropped early for size might
        // have fallen outside the count later anyway — so the shortfall is worked out
        // once at the end, against what was asked for.
        void Trim()
        {
            while (open.Count > 1 &&
                   ((!unlimited && open.Count > count) || (maxChars > 0 && chars > maxChars)))
            {
                chars -= open.First!.Value.Chars;
                open.RemoveFirst();
            }
        }

        try
        {
            foreach (var line in File.ReadLines(path))
            {
                if (string.IsNullOrWhiteSpace(line)) continue;

                JsonDocument doc;
                try { doc = JsonDocument.Parse(line); }
                catch { continue; }

                using (doc)
                {
                    var rootEl = doc.RootElement;
                    if (rootEl.ValueKind != JsonValueKind.Object) continue;

                    // A sub-agent's conversation rides in the same file. It isn't
                    // yours, so it neither starts an exchange nor joins one.
                    if (rootEl.TryGetProperty("isSidechain", out var sc) &&
                        sc.ValueKind == JsonValueKind.True) continue;

                    var type = GetString(rootEl, "type");

                    if (type == "user")
                    {
                        var prompt = CleanPrompt(UserTextOf(rootEl, sink));
                        if (string.IsNullOrWhiteSpace(prompt)) continue;   // tool_result and friends

                        open.AddLast(new Builder
                        {
                            Prompt = prompt,
                            PromptTs = GetString(rootEl, "timestamp"),
                            Chars = prompt!.Length,
                        });
                        chars += prompt.Length;
                        seen++;
                        Trim();
                    }
                    else if (type == "assistant")
                    {
                        var t = ExtractAssistantText(rootEl);
                        if (string.IsNullOrWhiteSpace(t)) continue;        // a tool-call-only turn

                        // Text before the first prompt in the file — a session
                        // resumed mid-conversation. It still reads as a reply.
                        if (open.Count == 0) { open.AddLast(new Builder()); seen++; }

                        var b = open.Last!.Value;
                        var part = t!.Trim();
                        b.Parts.Add(part);
                        b.Chars += part.Length;
                        chars += part.Length;
                        b.ReplyTs = GetString(rootEl, "timestamp");
                        Trim();
                    }
                }
            }
        }
        catch (Exception ex)
        {
            Log.Warn("SessionReader.LastExchanges", ex);
            // Unreadable / mid-write file — return what we have.
        }

        // What was asked for, minus what came back. Asking for more than the file
        // holds isn't a shortfall — you got the lot.
        var wanted = unlimited ? seen : Math.Min(count, seen);
        dropped = Math.Max(0, wanted - open.Count);

        var result = new List<Exchange>(open.Count);
        for (var node = open.Last; node != null; node = node.Previous)   // newest first
        {
            var b = node.Value;
            result.Add(new Exchange
            {
                Prompt = b.Prompt,
                PromptTimestampUtc = b.PromptTs,
                Reply = string.Join("\n\n", b.Parts),
                ReplyTimestampUtc = b.ReplyTs,
                ReplyTurns = b.Parts.Count,
            });
        }
        return result;
    }

    private static string? UserTextOf(JsonElement rootEl, ImageSink? images = null) =>
        rootEl.TryGetProperty("message", out var msg) ? ExtractUserText(msg, images) : null;

    /// <summary>
    /// Results of bounded reads, keyed by file and count and validated by the
    /// file's length and write stamp — reopening a report section or pulling the
    /// same card's exchange twice doesn't re-read the tail. Small and simply
    /// emptied when it grows past its bound.
    /// </summary>
    private static readonly ConcurrentDictionary<string, (long Length, DateTime WriteUtc, List<Exchange> Result, int Dropped)>
        TailCache = new(StringComparer.OrdinalIgnoreCase);
    private const int TailCacheMax = 32;

    /// <summary>
    /// <see cref="LastExchanges"/> for a bounded <paramref name="count"/>, reading
    /// the file from the end. Records arrive newest first, so an assistant turn is
    /// prepended to the reply being gathered and a user prompt closes that
    /// exchange. The same rules as the forward pass apply — sub-agent records and
    /// machine-only user records are skipped, harness context is stripped — and the
    /// character budget is honoured the same way: the newest exchange is always
    /// kept, older ones only while they fit. When the budget stops the read early
    /// the pass goes on counting prompts (not reading replies) until it knows
    /// whether the file held <paramref name="count"/> of them, so
    /// <paramref name="dropped"/> means exactly what the forward pass would report.
    /// </summary>
    internal static List<Exchange> LastExchangesBackward(string path, int count, int maxChars, out int dropped, IImageStore? images = null)
    {
        dropped = 0;
        var sink = SinkFor(path, images);
        // Whether images were asked for is part of the key: the same file read the
        // two ways yields different prompt text, and a hit from the wrong one would
        // hand a caller markers it didn't ask for (or lose the pictures).
        var key = path + "|" + count + "|" + maxChars + "|" + (sink is null ? "0" : "1");
        FileInfo? fi = null;
        try
        {
            fi = new FileInfo(path);
            if (fi.Exists && TailCache.TryGetValue(key, out var hit) &&
                hit.Length == fi.Length && hit.WriteUtc == fi.LastWriteTimeUtc)
            {
                dropped = hit.Dropped;
                return hit.Result;
            }
        }
        catch (Exception ex) { Log.Warn("SessionReader.LastExchangesBackward", ex); }

        var result = new List<Exchange>(count);
        var parts = new List<string>();      // the reply being gathered, newest turn first
        string? replyTs = null;
        var partsChars = 0;
        var chars = 0L;
        var seen = 0;                        // prompts met so far (exchanges), including ones not kept
        var full = false;                    // budget reached: only counting from here on
        var replyWhileFull = false;          // assistant text met above the last counted prompt

        try
        {
            foreach (var line in ReadLinesBackward(path))
            {
                if (string.IsNullOrWhiteSpace(line)) continue;

                JsonDocument doc;
                try { doc = JsonDocument.Parse(line); }
                catch { continue; }

                using (doc)
                {
                    var el = doc.RootElement;
                    if (el.ValueKind != JsonValueKind.Object) continue;
                    if (el.TryGetProperty("isSidechain", out var sc) && sc.ValueKind == JsonValueKind.True) continue;

                    var type = GetString(el, "type");
                    if (type == "assistant")
                    {
                        var t = ExtractAssistantText(el);
                        if (string.IsNullOrWhiteSpace(t)) continue;        // a tool-call-only turn
                        if (full) { replyWhileFull = true; continue; }
                        var part = t!.Trim();
                        parts.Insert(0, part);
                        partsChars += part.Length;
                        replyTs ??= GetString(el, "timestamp");            // the last turn's stamp, met first
                    }
                    else if (type == "user")
                    {
                        var prompt = CleanPrompt(UserTextOf(el, sink));
                        if (string.IsNullOrWhiteSpace(prompt)) continue;   // tool_result and friends
                        seen++;
                        replyWhileFull = false;
                        if (full)
                        {
                            if (seen >= count) break;                      // enough known to settle `dropped`
                            continue;
                        }
                        var cost = prompt!.Length + partsChars;
                        if (result.Count > 0 && maxChars > 0 && chars + cost > maxChars)
                        {
                            // Doesn't fit; nothing older will either. Keep counting.
                            full = true;
                            parts.Clear(); partsChars = 0; replyTs = null;
                            if (seen >= count) break;
                            continue;
                        }
                        result.Add(new Exchange
                        {
                            Prompt = prompt,
                            PromptTimestampUtc = GetString(el, "timestamp"),
                            Reply = string.Join("\n\n", parts),
                            ReplyTimestampUtc = replyTs,
                            ReplyTurns = parts.Count,
                        });
                        chars += cost;
                        parts = []; partsChars = 0; replyTs = null;
                        if (result.Count >= count) break;
                    }
                }
            }

            // Reply text above the first prompt in the file — a session resumed
            // mid-conversation. It still reads as an exchange, as in the forward pass.
            if (!full && parts.Count > 0 && result.Count < count)
            {
                seen++;
                if (result.Count == 0 || maxChars <= 0 || chars + partsChars <= maxChars)
                    result.Add(new Exchange { Prompt = null, Reply = string.Join("\n\n", parts), ReplyTimestampUtc = replyTs, ReplyTurns = parts.Count });
            }
            else if (full && replyWhileFull)
            {
                seen++;                                                    // the forward pass counts that opening reply too
            }
        }
        catch (Exception ex)
        {
            Log.Warn("SessionReader.LastExchangesBackward", ex);
            // Unreadable / mid-write file — return what we have.
        }

        dropped = Math.Max(0, Math.Min(count, seen) - result.Count);

        if (fi is { Exists: true })
        {
            if (TailCache.Count >= TailCacheMax) TailCache.Clear();
            TailCache[key] = (fi.Length, fi.LastWriteTimeUtc, result, dropped);
        }
        return result;
    }

    /// <summary>
    /// The file's lines from the end backwards, decoded as UTF-8. Reads in 64 KB
    /// blocks; a line that straddles two blocks is stitched from the carry. The
    /// final line is included whether or not it ends in a newline, matching the
    /// forward reader.
    /// </summary>
    private static IEnumerable<string> ReadLinesBackward(string path)
    {
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 1 << 16);
        const int Block = 1 << 16;
        var pos = fs.Length;
        var carry = Array.Empty<byte>();     // the start of a line whose end was in the block after
        while (pos > 0)
        {
            var take = (int)Math.Min(Block, pos);
            pos -= take;
            var buf = new byte[take + carry.Length];
            fs.Seek(pos, SeekOrigin.Begin);
            fs.ReadExactly(buf, 0, take);
            Buffer.BlockCopy(carry, 0, buf, take, carry.Length);

            var end = buf.Length;            // exclusive end of the line currently being cut
            for (var i = take - 1; i >= 0; i--)
            {
                if (buf[i] != (byte)'\n') continue;
                var s = i + 1;
                var e = end > s && buf[end - 1] == (byte)'\r' ? end - 1 : end;
                if (e > s) yield return System.Text.Encoding.UTF8.GetString(buf, s, e - s);
                end = i;
            }
            carry = buf[..end];
        }
        if (carry.Length > 0)
        {
            var e = carry[^1] == (byte)'\r' ? carry.Length - 1 : carry.Length;
            if (e > 0) yield return System.Text.Encoding.UTF8.GetString(carry, 0, e);
        }
    }

    private sealed class Builder
    {
        public string? Prompt;
        public string? PromptTs;
        public string? ReplyTs;
        public List<string> Parts = [];

        /// <summary>Text held by this exchange, kept as it is built so trimming to a
        /// character budget doesn't have to re-measure the whole list.</summary>
        public int Chars;
    }

    /// <summary>
    /// Strip the machinery the harness injects into a user turn — the
    /// <c>&lt;system-reminder&gt;</c> blocks, the IDE's <c>&lt;ide_selection&gt;</c>
    /// and <c>&lt;ide_opened_file&gt;</c> context (what was selected or open in the
    /// editor when the prompt was sent), a slash command's <c>&lt;command-name&gt;</c>
    /// envelope and its <c>&lt;local-command-stdout&gt;</c> echo, a background task's
    /// <c>&lt;task-notification&gt;</c> — so what's shown is what the person actually
    /// typed. Returns null if nothing but machinery was there.
    /// <para>
    /// Two further rules catch what the tag list can't name in advance. A record
    /// whose remaining text is nothing but <c>&lt;tag&gt;…&lt;/tag&gt;</c> spans is
    /// machinery whatever the tags are called — the harness invents new ones, and
    /// a person doesn't type angle-bracket envelopes. And the summary Claude Code
    /// writes as a user turn when it compacts a long conversation ("This session
    /// is being continued…") is machine text too: it would otherwise title a
    /// resumed session and open the report with a page of recap. Both are treated
    /// the same as a bare tool_result — no title, no exchange, and no activity,
    /// because VS Code's session list doesn't move on compaction either.
    /// </para>
    /// </summary>
    internal static string? CleanPrompt(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var s = text!;
        foreach (var tag in HarnessTags) s = StripTag(s, tag);
        s = s.Trim();
        if (s.Length == 0) return null;
        foreach (var prefix in MachinePrefixes)
            if (s.StartsWith(prefix, StringComparison.Ordinal)) return null;
        if (s[0] == '<' && IsOnlyTagSpans(s)) return null;
        return s;
    }

    /// <summary>The tags <see cref="CleanPrompt"/> removes. Each wraps text the
    /// harness or the IDE put around a prompt, never text the person typed.</summary>
    private static readonly string[] HarnessTags =
    [
        "system-reminder", "ide_selection", "ide_opened_file",
        "command-name", "command-message", "command-args",
        "local-command-stdout", "local-command-stderr", "local-command-caveat",
        "task-notification",
    ];

    /// <summary>Openers of user records the harness writes in the person's name.</summary>
    private static readonly string[] MachinePrefixes =
    [
        "This session is being continued from a previous conversation",
    ];

    /// <summary>True when the whole string is one or more <c>&lt;x …&gt;…&lt;/x&gt;</c>
    /// blocks with nothing but whitespace between them — an envelope with no
    /// letter inside.</summary>
    internal static bool IsOnlyTagSpans(string s)
    {
        var i = 0;
        while (i < s.Length)
        {
            while (i < s.Length && char.IsWhiteSpace(s[i])) i++;
            if (i >= s.Length) return true;
            if (s[i] != '<') return false;
            var nameEnd = s.IndexOfAny([' ', '>', '\n', '\r', '\t', '/'], i + 1);
            if (nameEnd < 0) return false;
            var name = s.Substring(i + 1, nameEnd - i - 1);
            if (name.Length == 0 || !char.IsLetter(name[0])) return false;
            var close = s.IndexOf("</" + name + ">", nameEnd, StringComparison.Ordinal);
            if (close < 0) return false;
            i = close + name.Length + 3;
        }
        return true;
    }

    /// <summary>Remove every &lt;tag&gt;…&lt;/tag&gt; span, including unclosed ones
    /// (a truncated record), without pulling in a regex engine.</summary>
    private static string StripTag(string s, string tag)
    {
        var open = "<" + tag;
        var close = "</" + tag + ">";
        while (true)
        {
            var i = s.IndexOf(open, StringComparison.OrdinalIgnoreCase);
            if (i < 0) return s;
            var j = s.IndexOf(close, i, StringComparison.OrdinalIgnoreCase);
            s = j < 0 ? s.Substring(0, i) : s.Remove(i, j + close.Length - i);
        }
    }

    /// <summary>Every "text" block of one assistant record, joined with a blank
    /// line — the assistant-side use of <see cref="ExtractText"/>, blocks trimmed.</summary>
    private static string? ExtractAssistantText(JsonElement rootEl) =>
        rootEl.TryGetProperty("message", out var msg) ? ExtractText(msg, trimBlocks: true) : null;

    private static string? GetString(JsonElement el, string name) =>
        el.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String
            ? v.GetString()
            : null;

}
