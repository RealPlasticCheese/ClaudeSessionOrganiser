namespace SessionOrganiser;

/// <summary>
/// The part of hosting the board that depends on where it is shown: the desktop
/// app's window (WebView2) or a browser tab the web host serves. Everything else —
/// every handler, the scans, the watchers, the saves — is <see cref="BoardHost"/>,
/// the same under both; it calls through here for the few things only the surface
/// around the page can do.
/// </summary>
public interface IBoardShell
{
    /// <summary>Deliver one host → UI message, already wrapped by
    /// <see cref="Bridge.Envelope"/>. Called from any thread.</summary>
    void Post(string json);

    /// <summary>The board's counts and the usage windows: the window's title bar,
    /// or the tab's title. Called from any thread.</summary>
    void SetTitle(string title);

    /// <summary>Put text on the clipboard of whoever is looking at the board.</summary>
    void CopyText(string text);

    /// <summary>Ask for a sessions folder, starting in <paramref name="initialDirectory"/>.
    /// Null when the user cancels, or when this surface has no picker — the browser
    /// asks for the path itself and sends it with the message.</summary>
    string? PickFolder(string? initialDirectory);

    /// <summary>Ask where to save a text the board built (a report export). Null
    /// when the user cancels, or when the surface saves it itself — the browser
    /// downloads it and never sends the message.</summary>
    string? PickSaveFile(string suggestedName);

    /// <summary>Apply the zoom factor the board's buttons asked for. The browser
    /// keeps its own zoom, so the web host ignores it.</summary>
    void SetZoom(double factor);

    /// <summary>Open the manual in the board's theme preference.</summary>
    void OpenDocs(string theme);
}
