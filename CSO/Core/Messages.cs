using System.Text.Json;

namespace SessionOrganiser;

/// <summary>
/// What the board sends, typed: one record per <see cref="Msg"/> name (the same
/// name in PascalCase), carrying the fields the board puts in that message — see
/// the <c>send(MSG.x, {...})</c> calls in index.html. <see cref="Parse"/> turns
/// the raw JSON into one of these, or into null for an unknown name, malformed
/// JSON, a field of the wrong shape, or a message missing something its action
/// can't do without — and says which in the log. The host never sees a
/// half-built message and never parses JSON itself.
/// </summary>
public abstract record Inbound
{
    /// <summary>False when a field the action can't proceed without is absent.
    /// Records with nothing required keep the default.</summary>
    public virtual bool IsComplete => true;

    public sealed record Ready : Inbound;
    public sealed record Refresh : Inbound;
    public sealed record RefreshUsage : Inbound;
    /// <summary>Add a sessions folder: the one in <paramref name="Path"/> when the
    /// board sends one (a browser has no folder picker, so it asks for the path),
    /// else whichever the host's picker comes back with.</summary>
    public sealed record Browse(string? Path = null) : Inbound;

    /// <summary>Watch every project folder under Claude Code's projects directory
    /// that holds a session file.</summary>
    public sealed record AddAllProjects : Inbound;
    public sealed record NewVsCodeSession : Inbound;
    public sealed record OpenStore : Inbound;
    public sealed record OpenDocs : Inbound;
    public sealed record OpenStoreFolder : Inbound;
    public sealed record ReloadStore : Inbound;

    /// <summary>Write a snapshot of organiser.json now — the maintenance panel asks
    /// before it removes cards.</summary>
    public sealed record Snapshot : Inbound;

    /// <summary>Measure the store folder for the maintenance panel.</summary>
    public sealed record StoreStats : Inbound;

    /// <summary>The maintenance panel's purge: send these hidden sessions' files to
    /// the Recycle Bin, each only if it is still hidden, untouched for more than
    /// <paramref name="OlderThanDays"/> days and not running (see <see cref="SessionPurger"/>).</summary>
    public sealed record PurgeSessions(List<string?>? Ids, int OlderThanDays = 0) : Inbound
    {
        public override bool IsComplete => Ids is not null && OlderThanDays > 0;
    }

    /// <summary>The board's "N sessions / M items" readout for the title bar.</summary>
    public sealed record Counts(string? Text) : Inbound;

    /// <summary>Replace the watched folders with this one.</summary>
    public sealed record SetRoot(string? Path) : Inbound
    {
        public override bool IsComplete => Path is not null;
    }

    /// <summary>Stop watching one folder; its cards stay in the store.</summary>
    public sealed record RemoveRoot(string? Path) : Inbound
    {
        public override bool IsComplete => Path is not null;
    }

    public sealed record OpenFolder(string? Id) : Inbound
    {
        public override bool IsComplete => Id is not null;
    }

    /// <summary>Copy the session's .jsonl path. With a <paramref name="Prefix"/> (the
    /// ⋯ menu's "Copy ID, Title and .jsonl path" sends the card's "id - title") the
    /// clipboard gets <c>prefix (path)</c>, the path quoted if it needs to be.</summary>
    public sealed record CopySessionPath(string? Id, string? Prefix = null) : Inbound
    {
        public override bool IsComplete => Id is not null;
    }

    public sealed record OpenVsCode(string? Id) : Inbound
    {
        public override bool IsComplete => Id is not null;
    }

    public sealed record OpenScratchpad(string? Id) : Inbound
    {
        public override bool IsComplete => Id is not null;
    }

    /// <summary>Fork in a terminal through the CLI. The board chose <paramref name="NewId"/>
    /// so it could seed the fork's card before the file exists.</summary>
    public sealed record ForkSession(string? Id, string? NewId, string? Prompt) : Inbound
    {
        public override bool IsComplete => Id is not null && NewId is not null;
    }

    public sealed record ForkSessionCopy(string? Id, string? NewId) : Inbound
    {
        public override bool IsComplete => Id is not null && NewId is not null;
    }

    public sealed record RenameSession(string? Id, string? Title) : Inbound
    {
        public override bool IsComplete => Id is not null;
    }

    public sealed record SetZoom(double? Factor) : Inbound
    {
        public override bool IsComplete => Factor is not null;
    }

    /// <summary>Search these sessions' transcripts. The board owns "visible", so it
    /// sends the exact ids; an empty query is answered with an empty result.</summary>
    public sealed record FindInFiles(string? Query, List<string?>? Ids, bool MatchCase = false, bool Regex = false, bool WholeWord = false) : Inbound;

    public sealed record OpenFileAtLine(string? Id, int Line = 1, int Col = 1) : Inbound
    {
        public override bool IsComplete => Id is not null;
    }

    /// <summary>The last <paramref name="Count"/> exchanges of a session (0 = every
    /// one). <paramref name="Tag"/> is echoed back so the board can tell a report
    /// section's read from a pull into a card's notes. <paramref name="OneSession"/>
    /// is a report on that session alone, which may send far more of it.</summary>
    public sealed record GetExchanges(string? Id, int Count = 1, string? Tag = null, bool OneSession = false) : Inbound
    {
        public override bool IsComplete => Id is not null;
    }

    public sealed record OpenUrl(string? Url) : Inbound
    {
        public override bool IsComplete => Url is not null;
    }

    public sealed record RevealPath(string? Path) : Inbound
    {
        public override bool IsComplete => Path is not null;
    }

    public sealed record GitInventory(List<string?>? Roots) : Inbound
    {
        public override bool IsComplete => Roots is not null;
    }

    /// <summary>The branches report's delete. <paramref name="Force"/> is only ever
    /// set by the board's second, informed confirmation.</summary>
    public sealed record GitDelete(string? Kind, string? Root, string? Branch, string? Path, bool Force = false) : Inbound;

    public sealed record FindPr(string? Branch, string? RepoRoot, string? Path, string? Sha) : Inbound
    {
        public override bool IsComplete => Branch is not null;
    }

    public sealed record SaveTextFile(string? SuggestedName, string? Text) : Inbound;

    /// <summary>A picture pasted or dropped into card <paramref name="Id"/>'s notes;
    /// <paramref name="Token"/> comes back on the answer so the board can resolve
    /// the placeholder waiting in the note.</summary>
    public sealed record SaveImage(string? Token, string? Id, string? Base64, string? MediaType) : Inbound;

    /// <summary>Any other file dropped on card <paramref name="Id"/>'s notes, by its
    /// own <paramref name="Name"/>. Answered like <see cref="SaveImage"/>, token and
    /// all.</summary>
    public sealed record SaveFile(string? Token, string? Id, string? Name, string? Base64) : Inbound;

    /// <summary>The whole organiser state, sent back on every change.</summary>
    public sealed record Save(OrganiserStore? Store) : Inbound
    {
        public override bool IsComplete => Store is not null;
    }

    /// <summary>The typed message in <paramref name="json"/>, or null (logged) when
    /// there isn't one to be had.</summary>
    public static Inbound? Parse(string json)
    {
        JsonDocument doc;
        try { doc = JsonDocument.Parse(json); }
        catch (JsonException ex)
        {
            Log.Warn("Bridge.Parse", ex, "the board sent something that is not JSON");
            return null;
        }

        using (doc)
        {
            var root = doc.RootElement;
            var type = root.ValueKind == JsonValueKind.Object &&
                       root.TryGetProperty("type", out var t) && t.ValueKind == JsonValueKind.String
                ? t.GetString()
                : null;
            if (type is null)
            {
                Log.Warn("Bridge.Parse", null, "a message without a type");
                return null;
            }

            Inbound? message;
            try { message = Read(type, root); }
            catch (JsonException ex)
            {
                Log.Warn("Bridge.Parse", ex, $"'{type}' carried a field of the wrong shape");
                return null;
            }

            if (message is null)
            {
                Log.Warn("Bridge.Parse", null, $"unknown message '{type}'");
                return null;
            }
            if (!message.IsComplete)
            {
                Log.Warn("Bridge.Parse", null, $"'{type}' is missing a field it needs");
                return null;
            }
            return message;
        }
    }

    /// <summary>One line per <see cref="Msg"/> name. A new message is added here,
    /// as a record above, and as a method on <see cref="IBridgeHost"/> — and a
    /// test walks the names to make sure none was forgotten.</summary>
    private static Inbound? Read(string type, JsonElement root) => type switch
    {
        Msg.Ready => new Ready(),
        Msg.Refresh => new Refresh(),
        Msg.RefreshUsage => new RefreshUsage(),
        Msg.Browse => As<Browse>(root),
        Msg.AddAllProjects => new AddAllProjects(),
        Msg.NewVsCodeSession => new NewVsCodeSession(),
        Msg.OpenStore => new OpenStore(),
        Msg.OpenDocs => new OpenDocs(),
        Msg.OpenStoreFolder => new OpenStoreFolder(),
        Msg.ReloadStore => new ReloadStore(),
        Msg.Snapshot => new Snapshot(),
        Msg.StoreStats => new StoreStats(),
        Msg.PurgeSessions => As<PurgeSessions>(root),
        Msg.Counts => As<Counts>(root),
        Msg.SetRoot => As<SetRoot>(root),
        Msg.RemoveRoot => As<RemoveRoot>(root),
        Msg.OpenFolder => As<OpenFolder>(root),
        Msg.CopySessionPath => As<CopySessionPath>(root),
        Msg.OpenVsCode => As<OpenVsCode>(root),
        Msg.OpenScratchpad => As<OpenScratchpad>(root),
        Msg.ForkSession => As<ForkSession>(root),
        Msg.ForkSessionCopy => As<ForkSessionCopy>(root),
        Msg.RenameSession => As<RenameSession>(root),
        Msg.SetZoom => As<SetZoom>(root),
        Msg.FindInFiles => As<FindInFiles>(root),
        Msg.OpenFileAtLine => As<OpenFileAtLine>(root),
        Msg.GetExchanges => As<GetExchanges>(root),
        Msg.OpenUrl => As<OpenUrl>(root),
        Msg.RevealPath => As<RevealPath>(root),
        Msg.GitInventory => As<GitInventory>(root),
        Msg.GitDelete => As<GitDelete>(root),
        Msg.FindPr => As<FindPr>(root),
        Msg.SaveTextFile => As<SaveTextFile>(root),
        Msg.SaveImage => As<SaveImage>(root),
        Msg.SaveFile => As<SaveFile>(root),
        Msg.Save => As<Save>(root),
        _ => null,
    };

    private static T? As<T>(JsonElement root) where T : Inbound => root.Deserialize<T>(Bridge.JsonOpts);
}
