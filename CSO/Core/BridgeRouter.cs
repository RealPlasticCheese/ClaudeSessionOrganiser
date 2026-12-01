namespace SessionOrganiser;

/// <summary>
/// What a host must be able to do for the board: one method per message, each
/// taking that message's record. <c>MainWindow</c> implements it; the compiler
/// makes sure a new message gets a handler, and <see cref="BridgeRouter.Route"/> a
/// line, before anything builds. Every method returns a Task so a handler that
/// has to read a transcript can do so off the UI thread and still be awaited.
/// </summary>
public interface IBridgeHost
{
    Task Ready(Inbound.Ready m);
    Task Refresh(Inbound.Refresh m);
    Task RefreshUsage(Inbound.RefreshUsage m);
    Task Counts(Inbound.Counts m);
    Task Browse(Inbound.Browse m);
    Task AddAllProjects(Inbound.AddAllProjects m);
    Task SetRoot(Inbound.SetRoot m);
    Task RemoveRoot(Inbound.RemoveRoot m);
    Task OpenFolder(Inbound.OpenFolder m);
    Task CopySessionPath(Inbound.CopySessionPath m);
    Task OpenVsCode(Inbound.OpenVsCode m);
    Task OpenScratchpad(Inbound.OpenScratchpad m);
    Task NewVsCodeSession(Inbound.NewVsCodeSession m);
    Task ForkSession(Inbound.ForkSession m);
    Task ForkSessionCopy(Inbound.ForkSessionCopy m);
    Task RenameSession(Inbound.RenameSession m);
    Task SetZoom(Inbound.SetZoom m);
    Task FindInFiles(Inbound.FindInFiles m);
    Task OpenFileAtLine(Inbound.OpenFileAtLine m);
    Task GetExchanges(Inbound.GetExchanges m);
    Task OpenUrl(Inbound.OpenUrl m);
    Task RevealPath(Inbound.RevealPath m);
    Task GitInventory(Inbound.GitInventory m);
    Task GitDelete(Inbound.GitDelete m);
    Task FindPr(Inbound.FindPr m);
    Task OpenStore(Inbound.OpenStore m);
    Task OpenDocs(Inbound.OpenDocs m);
    Task OpenStoreFolder(Inbound.OpenStoreFolder m);
    Task ReloadStore(Inbound.ReloadStore m);
    Task Snapshot(Inbound.Snapshot m);
    Task StoreStats(Inbound.StoreStats m);
    Task SaveTextFile(Inbound.SaveTextFile m);
    Task SaveImage(Inbound.SaveImage m);
    Task SaveFile(Inbound.SaveFile m);
    Task Save(Inbound.Save m);
}

/// <summary>Turns a message from the board into a call on the host.</summary>
public static class BridgeRouter
{
    /// <summary>
    /// Parse the raw message and hand it to the host. Unknown, malformed and
    /// incomplete messages are dropped (and logged by <see cref="Inbound.Parse"/>);
    /// a handler that throws is logged here, so one bad message never takes the
    /// bridge — or the process — down.
    /// </summary>
    public static async Task Dispatch(IBridgeHost host, string json)
    {
        var message = Inbound.Parse(json);
        if (message is null) return;
        try
        {
            await Route(host, message);
        }
        catch (Exception ex)
        {
            Log.Warn("Bridge." + message.GetType().Name, ex);
        }
    }

    /// <summary>The host method for a message. One line per record.</summary>
    public static Task Route(IBridgeHost host, Inbound message) => message switch
    {
        Inbound.Ready m => host.Ready(m),
        Inbound.Refresh m => host.Refresh(m),
        Inbound.RefreshUsage m => host.RefreshUsage(m),
        Inbound.Counts m => host.Counts(m),
        Inbound.Browse m => host.Browse(m),
        Inbound.AddAllProjects m => host.AddAllProjects(m),
        Inbound.SetRoot m => host.SetRoot(m),
        Inbound.RemoveRoot m => host.RemoveRoot(m),
        Inbound.OpenFolder m => host.OpenFolder(m),
        Inbound.CopySessionPath m => host.CopySessionPath(m),
        Inbound.OpenVsCode m => host.OpenVsCode(m),
        Inbound.OpenScratchpad m => host.OpenScratchpad(m),
        Inbound.NewVsCodeSession m => host.NewVsCodeSession(m),
        Inbound.ForkSession m => host.ForkSession(m),
        Inbound.ForkSessionCopy m => host.ForkSessionCopy(m),
        Inbound.RenameSession m => host.RenameSession(m),
        Inbound.SetZoom m => host.SetZoom(m),
        Inbound.FindInFiles m => host.FindInFiles(m),
        Inbound.OpenFileAtLine m => host.OpenFileAtLine(m),
        Inbound.GetExchanges m => host.GetExchanges(m),
        Inbound.OpenUrl m => host.OpenUrl(m),
        Inbound.RevealPath m => host.RevealPath(m),
        Inbound.GitInventory m => host.GitInventory(m),
        Inbound.GitDelete m => host.GitDelete(m),
        Inbound.FindPr m => host.FindPr(m),
        Inbound.OpenStore m => host.OpenStore(m),
        Inbound.OpenDocs m => host.OpenDocs(m),
        Inbound.OpenStoreFolder m => host.OpenStoreFolder(m),
        Inbound.ReloadStore m => host.ReloadStore(m),
        Inbound.Snapshot m => host.Snapshot(m),
        Inbound.StoreStats m => host.StoreStats(m),
        Inbound.SaveTextFile m => host.SaveTextFile(m),
        Inbound.SaveImage m => host.SaveImage(m),
        Inbound.SaveFile m => host.SaveFile(m),
        Inbound.Save m => host.Save(m),
        _ => throw new ArgumentOutOfRangeException(nameof(message), message.GetType().Name, "no route for this message"),
    };
}
