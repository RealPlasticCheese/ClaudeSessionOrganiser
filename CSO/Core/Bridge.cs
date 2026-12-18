using System.Text.Json;

namespace SessionOrganiser;

/// <summary>
/// The contract with the board, in one place: the message names in both
/// directions (<see cref="Msg"/>, <see cref="Push"/>), the serializer options
/// every payload crosses with, and the envelope. The shapes live next door —
/// <see cref="Inbound"/> for what arrives, the <c>*Payload</c> records for what
/// goes out — and <see cref="BridgeRouter"/> turns an arriving message into a
/// call on <see cref="IBridgeHost"/>. Tests check the names here, the `MSG` /
/// `PUSH` tables in index.html and the two tables in docs/architecture.md agree,
/// and that the payloads carry every property the board reads.
/// </summary>
public static class Bridge
{
    /// <summary>camelCase both ways, so C# property names and the board's line up.</summary>
    public static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
    };

    /// <summary>The JSON every host → UI message travels as: <c>{ type, payload }</c>.</summary>
    public static string Envelope(string type, object payload) =>
        JsonSerializer.Serialize(new { type, payload }, JsonOpts);
}

/// <summary>UI → host message names. Each has a record in <see cref="Inbound"/>
/// named the same in PascalCase, and a method on <see cref="IBridgeHost"/>.</summary>
public static class Msg
{
    public const string AddAllProjects = "addAllProjects";
    public const string Browse = "browse";
    public const string CopySessionPath = "copySessionPath";
    public const string Counts = "counts";
    public const string FindInFiles = "findInFiles";
    public const string FindPr = "findPr";
    public const string ForkSession = "forkSession";
    public const string ForkSessionCopy = "forkSessionCopy";
    public const string GetExchanges = "getExchanges";
    public const string GitDelete = "gitDelete";
    public const string GitInventory = "gitInventory";
    public const string NewVsCodeSession = "newVsCodeSession";
    public const string OpenDocs = "openDocs";
    public const string OpenFileAtLine = "openFileAtLine";
    public const string OpenFolder = "openFolder";
    public const string OpenScratchpad = "openScratchpad";
    public const string OpenStore = "openStore";
    public const string OpenStoreFolder = "openStoreFolder";
    public const string OpenUrl = "openUrl";
    public const string OpenVsCode = "openVsCode";
    public const string PurgeSessions = "purgeSessions";
    public const string Ready = "ready";
    public const string Refresh = "refresh";
    public const string RefreshUsage = "refreshUsage";
    public const string ReloadStore = "reloadStore";
    public const string RemoveRoot = "removeRoot";
    public const string RenameSession = "renameSession";
    public const string RevealPath = "revealPath";
    public const string Save = "save";
    public const string SaveFile = "saveFile";
    public const string SaveImage = "saveImage";
    public const string SaveTextFile = "saveTextFile";
    public const string SetRoot = "setRoot";
    public const string SetZoom = "setZoom";
    public const string Snapshot = "snapshot";
    public const string StoreStats = "storeStats";
}

/// <summary>Host → UI message names. See <see cref="Msg"/>.</summary>
public static class Push
{
    public const string Clipboard = "clipboard";
    public const string Exchanges = "exchanges";
    public const string FindResults = "findResults";
    public const string Flush = "flush";
    public const string GitDelete = "gitDelete";
    public const string GitInventory = "gitInventory";
    public const string ImageSaved = "imageSaved";
    public const string Live = "live";
    public const string Notice = "notice";
    public const string PurgeSessions = "purgeSessions";
    public const string Sessions = "sessions";
    public const string State = "state";
    public const string StoreStats = "storeStats";
    public const string Title = "title";
    public const string Usage = "usage";
    public const string Zoom = "zoom";
}
