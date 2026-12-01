using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32;

namespace SessionOrganiser;

/// <summary>
/// The desktop shell: a WPF window around one WebView2 page. The board's host —
/// every message handler, the scans, the watchers, the saves — is
/// <see cref="BoardHost"/>, shared with the web host; this window does only what
/// a window can: serve the page, deliver its messages, the title bar, the
/// clipboard, the dialogs, zoom, the manual's window, the close handshake and
/// where the window sits on screen. The window's own thread is the host's loop.
/// </summary>
public partial class MainWindow : Window, IBoardShell
{
    private readonly Store _storeFile;
    private readonly BoardHost _host;
    // Close handshake (see OnClosing): the UI debounces its "save" by 350 ms, so a
    // close that lands inside that window would persist a store 350 ms stale. The
    // first close request is cancelled, the UI is asked to flush, and the close is
    // re-issued once the flushed save has been processed (or a short wait expires).
    private bool _closeFlushed;

    /// <param name="storeFile">The store this window persists to, built once at
    /// startup (see <see cref="App"/>) so every path — the file, its backups, the
    /// image cache, the WebView2 profile — comes from one place.</param>
    public MainWindow(Store storeFile)
    {
        InitializeComponent();
        _storeFile = storeFile;
        _host = new BoardHost(storeFile, this, new DispatcherLoop(Dispatcher));
        Loaded += OnLoaded;
    }

    /// <summary>
    /// Fires once the native window handle exists but before the window is shown,
    /// which is the only point SetWindowPlacement can position it. Re-applies the
    /// saved placement; on first run (none saved) the XAML's CenterScreen wins.
    /// </summary>
    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        RestoreWindowPlacement();
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        // An async void handler that throws takes the process down with no
        // message. The likely failure is a machine without the WebView2 runtime,
        // which deserves to be told what to install rather than a blank window.
        try
        {
            await InitWebViewAsync();
        }
        catch (Exception ex)
        {
            Log.Warn("MainWindow.OnLoaded", ex);
            ShowStartupFailure(ex);
            Close();
        }
    }

    private void ShowStartupFailure(Exception ex)
    {
        var udf = _storeFile.WebViewProfileDirectory;
        var text = $"The board could not start.\n\n{ex.Message}\n\n"
                 + "Most likely fix: install the Microsoft Edge WebView2 Runtime (Evergreen):\n"
                 + "https://developer.microsoft.com/microsoft-edge/webview2/\n\n"
                 + $"Browser profile folder: {udf}\nLog folder: {Log.Directory}\n\n"
                 + "Open the troubleshooting guide in your browser?";
        try
        {
            var open = MessageBox.Show(this, text, "Claude Session Organiser", MessageBoxButton.YesNo, MessageBoxImage.Error);
            if (open == MessageBoxResult.Yes)
            {
                var doc = Path.Combine(AppContext.BaseDirectory, "wwwroot", "docs", "docs", "troubleshooting.md");
                Shell.Launch(File.Exists(doc) ? doc : "https://developer.microsoft.com/microsoft-edge/webview2/", "MainWindow.ShowStartupFailure");
            }
        }
        catch (Exception ex2)
        {
            Log.Warn("MainWindow.ShowStartupFailure", ex2);
        }
    }

    private async Task InitWebViewAsync()
    {
        // Asks the runtime for its version first: a missing runtime surfaces as a
        // WebView2RuntimeNotFoundException with a precise message, rather than the
        // less helpful failure CreateAsync would give.
        CoreWebView2Environment.GetAvailableBrowserVersionString();

        // Keep the WebView2 user-data folder out of the install dir.
        var udf = _storeFile.WebViewProfileDirectory;
        Directory.CreateDirectory(udf);
        var env = await CoreWebView2Environment.CreateAsync(null, udf);
        await Web.EnsureCoreWebView2Async(env);

        Web.CoreWebView2.WebMessageReceived += OnWebMessage;

        // Restore the saved zoom and keep it in sync. Ctrl+/- and Ctrl+scroll change
        // ZoomFactor natively (bypassing the UI), so we listen for those and echo the
        // new factor back to the WebView, which persists it. The +/- buttons take the
        // reverse path: a "setZoom" message reaches the host, which hands it to SetZoom.
        Web.ZoomFactor = ClampZoom(_host.Store.Zoom);
        Web.ZoomFactorChanged += (_, _) => OnZoomFactorChanged();

        // Serve the local UI. index.html sits next to the exe under wwwroot.
        var uiDir = Path.Combine(AppContext.BaseDirectory, "wwwroot");
        Web.CoreWebView2.SetVirtualHostNameToFolderMapping(
            "app.local", uiDir, CoreWebView2HostResourceAccessKind.Allow);
        // A second host for the image cache, so a screenshot lifted out of a
        // transcript has an address the page can put in an <img src>. It is a
        // mapping rather than a file:// URL because the board is served from a
        // real origin and a page there can't load one; and it is its own host,
        // not a folder under wwwroot, so the only thing outside the install dir
        // the WebView can reach is the cache. BoardHostOptions.ImagesBase is the
        // same host, as the URL the board builds.
        var imgDir = _host.ImagesDirectory;
        Directory.CreateDirectory(imgDir);
        Web.CoreWebView2.SetVirtualHostNameToFolderMapping(
            ImageHost, imgDir, CoreWebView2HostResourceAccessKind.Allow);
        Web.CoreWebView2.Settings.AreDevToolsEnabled = true;
        Web.CoreWebView2.Navigate("https://app.local/index.html");

        _host.Start();
    }

    /// <summary>The virtual host the image cache is served from: the host part of
    /// <see cref="BoardHostOptions.ImagesBase"/>'s default.</summary>
    private const string ImageHost = "img.local";

    // ---- Messaging ---------------------------------------------------------
    //
    // Everything the board sends goes to the host (BridgeRouter parses it and calls
    // the matching BoardHost method), on this window's thread — the thread that
    // owns the store.

    private async void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        string raw;
        try { raw = e.TryGetWebMessageAsString(); }
        catch (Exception ex) { Log.Warn("MainWindow.OnWebMessage", ex); return; }
        await BridgeRouter.Dispatch(_host, raw);
    }

    // ---- IBoardShell ---------------------------------------------------------

    void IBoardShell.Post(string json) => Dispatcher.Invoke(() =>
    {
        if (Web.CoreWebView2 != null)
            Web.CoreWebView2.PostWebMessageAsJson(json);
    });

    void IBoardShell.SetTitle(string title) => Dispatcher.Invoke(() => Title = title);

    void IBoardShell.CopyText(string text)
    {
        try
        {
            Clipboard.SetText(text);
        }
        catch (Exception ex)
        {
            Log.Warn("MainWindow.CopyText", ex);
            // Best-effort — the clipboard can be locked by another process; never
            // crash the app over a copy.
        }
    }

    string? IBoardShell.PickFolder(string? initialDirectory)
    {
        var dlg = new OpenFolderDialog
        {
            Title = "Add a Claude sessions folder",
            InitialDirectory = initialDirectory ?? "",
        };
        return dlg.ShowDialog(this) == true ? dlg.FolderName : null;
    }

    string? IBoardShell.PickSaveFile(string suggestedName)
    {
        var dlg = new SaveFileDialog
        {
            Filter = "Markdown|*.md|Text|*.txt|All files|*.*",
            FileName = suggestedName,
            DefaultExt = ".md",
            AddExtension = true,
        };
        return dlg.ShowDialog(this) == true ? dlg.FileName : null;
    }

    void IBoardShell.SetZoom(double factor) => ApplyZoom(factor);

    void IBoardShell.OpenDocs(string theme) => OpenDocsWindow(theme);

    // ---- Zoom --------------------------------------------------------------

    // WebView2 enforces its own zoom bounds; we mirror a sane range so the
    // +/- buttons and a stale stored value can't drive it somewhere unusable.
    private const double ZoomMin = 0.5;
    private const double ZoomMax = 3.0;

    // When we set ZoomFactor ourselves (button press / restore), the resulting
    // ZoomFactorChanged is our own echo — skip it so we don't bounce a message
    // back to the UI it just told us about. NaN = "no programmatic set pending".
    private double _selfSetZoom = double.NaN;

    internal static double ClampZoom(double z) => Math.Clamp(double.IsNaN(z) || z <= 0 ? 1.0 : z, ZoomMin, ZoomMax);

    /// <summary>Apply a zoom factor requested by the UI's +/- buttons.</summary>
    private void ApplyZoom(double factor)
    {
        var z = ClampZoom(factor);
        _selfSetZoom = z;
        Web.ZoomFactor = z;   // the UI already updated its own label + saved this value
    }

    /// <summary>
    /// Fires for every ZoomFactor change. The button path sets it through
    /// ApplyZoom (which we filter out via _selfSetZoom); anything left is a
    /// native Ctrl+/- or Ctrl+scroll, which the UI doesn't know about — so we
    /// tell it, and it updates the label and persists the new value.
    /// </summary>
    private void OnZoomFactorChanged()
    {
        var z = Web.ZoomFactor;
        if (!double.IsNaN(_selfSetZoom) && Math.Abs(z - _selfSetZoom) < 0.001)
        {
            _selfSetZoom = double.NaN;
            return;
        }
        ((IBoardShell)this).Post(Bridge.Envelope(Push.Zoom, new ZoomPayload(z)));
    }

    // ---- The manual --------------------------------------------------------

    // The documentation viewer window. One at a time: clicking Docs again
    // re-activates the open window instead of spawning another.
    private DocsWindow? _docsWindow;

    /// <summary>
    /// Open (or re-activate) the manual viewer — a second WebView2 window
    /// rendering the Markdown docs shipped beside the exe. Deliberately not an
    /// owned window, so it can sit side-by-side with (or behind) the board.
    /// </summary>
    private void OpenDocsWindow(string theme)
    {
        if (_docsWindow is { IsLoaded: true })
        {
            if (_docsWindow.WindowState == WindowState.Minimized)
                _docsWindow.WindowState = WindowState.Normal;
            _docsWindow.Activate();
            return;
        }

        _docsWindow = new DocsWindow(theme, _storeFile.WebViewProfileDirectory);
        _docsWindow.Closed += (_, _) => _docsWindow = null;
        _docsWindow.Show();
    }

    // ---- Closing -----------------------------------------------------------

    protected override void OnClosing(System.ComponentModel.CancelEventArgs e)
    {
        if (!_closeFlushed)
        {
            // Come back once the UI has flushed its debounced save; without this
            // the placement save below would roll a stale store over the edit the
            // user made in the last third of a second.
            e.Cancel = true;
            _ = FlushUiThenCloseAsync();
            return;
        }

        // Capture placement while the native handle is still alive (it's gone by
        // OnClosed). Best-effort: a failure here must never block the close.
        SaveWindowPlacement();
        base.OnClosing(e);
    }

    /// <summary>
    /// Ask the UI to send any pending "save" now and wait for it to be processed,
    /// then close for real. The save message arrives on this same (UI) thread, so
    /// awaiting here lets it through. Bounded, so a wedged WebView can't hold the
    /// window open: if nothing was pending, or the reply is slow, we close anyway.
    /// </summary>
    private async Task FlushUiThenCloseAsync()
    {
        try
        {
            if (Web.CoreWebView2 != null)
            {
                var saveSeen = _host.NextSave();
                var flushTask = Web.CoreWebView2.ExecuteScriptAsync(
                    "typeof flushSave==='function' ? flushSave() : false");
                // ExecuteScriptAsync returns the JSON-encoded result, hence "true".
                var flushed = await Task.WhenAny(flushTask, Task.Delay(500)) == flushTask &&
                              flushTask.Result == "true";
                if (flushed)
                    await Task.WhenAny(saveSeen, Task.Delay(500));
            }
            // Whatever the board sent is queued by now; give the writer a moment to
            // land it before the window goes.
            await Task.WhenAny(_host.FlushSavesAsync(), Task.Delay(2000));
        }
        catch (Exception ex)
        {
            Log.Warn("MainWindow.FlushUiThenCloseAsync", ex);
            // Best-effort: close regardless.
        }
        _closeFlushed = true;
        Close();
    }

    protected override void OnClosed(EventArgs e)
    {
        _host.Shutdown();
        // The docs viewer is unowned (so it doesn't sit on top of the board),
        // which means it wouldn't close with us — and the app's shutdown mode
        // (OnLastWindowClose) would keep the process alive for it. Close it.
        _docsWindow?.Close();
        base.OnClosed(e);
    }

    // ---- Window placement (Win32) -----------------------------------------
    //
    // We persist placement via the OS WINDOWPLACEMENT rather than raw WPF
    // Left/Top/Width/Height because the OS solves the three hard cases for us:
    //   - normalPosition is always the *restored* (un-maximized) rect, so a
    //     window closed while maximized reopens maximized but un-maximizes to
    //     the right size and spot;
    //   - SetWindowPlacement clamps a rect that lands off every current monitor
    //     back onto a visible one (undocking a second screen can't strand it);
    //   - the rect is physical pixels, sidestepping the DIP/pixel mismatch this
    //     PerMonitorV2 app would otherwise hit across mixed-DPI monitors.

    private const int SW_SHOWNORMAL = 1;
    private const int SW_SHOWMAXIMIZED = 3;

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct WINDOWPLACEMENT
    {
        public int length;
        public int flags;
        public int showCmd;
        public POINT minPosition;
        public POINT maxPosition;
        public RECT normalPosition;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT lpwndpl);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool GetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT lpwndpl);

    private void RestoreWindowPlacement()
    {
        var saved = _host.Store.Window;
        if (saved == null || saved.Width <= 0 || saved.Height <= 0)
            return; // first run / bad data — let the XAML default position it

        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd == IntPtr.Zero)
            return;

        var wp = new WINDOWPLACEMENT
        {
            length = Marshal.SizeOf<WINDOWPLACEMENT>(),
            flags = 0,
            // Never reopen minimized; restore to the normal or maximized state.
            showCmd = saved.Maximized ? SW_SHOWMAXIMIZED : SW_SHOWNORMAL,
            minPosition = new POINT { X = -1, Y = -1 },
            maxPosition = new POINT { X = -1, Y = -1 },
            normalPosition = new RECT
            {
                Left = saved.Left,
                Top = saved.Top,
                Right = saved.Left + saved.Width,
                Bottom = saved.Top + saved.Height,
            },
        };
        SetWindowPlacement(hwnd, ref wp); // ignore failure — keeps the default placement
    }

    private void SaveWindowPlacement()
    {
        try
        {
            var hwnd = new WindowInteropHelper(this).Handle;
            if (hwnd == IntPtr.Zero)
                return;

            var wp = new WINDOWPLACEMENT { length = Marshal.SizeOf<WINDOWPLACEMENT>() };
            if (!GetWindowPlacement(hwnd, ref wp))
                return;

            var r = wp.normalPosition; // the restored bounds, even if currently maximized
            // Queued like every other save; OnClosed's Shutdown waits for the writer
            // and parks the store for Load to adopt next start if the last write failed.
            _host.SetWindowPlacement(new WindowPlacement
            {
                Left = r.Left,
                Top = r.Top,
                Width = r.Right - r.Left,
                Height = r.Bottom - r.Top,
                Maximized = wp.showCmd == SW_SHOWMAXIMIZED,
            });
        }
        catch (Exception ex)
        {
            Log.Warn("MainWindow.SaveWindowPlacement", ex);
            // Best-effort — never block the window close over a failed save.
        }
    }
}

/// <summary>The WPF dispatcher as the host's loop: the window's own thread owns
/// the store, exactly as it did before the host moved out of the window.</summary>
internal sealed class DispatcherLoop : IHostLoop
{
    private readonly Dispatcher _dispatcher;

    public DispatcherLoop(Dispatcher dispatcher) => _dispatcher = dispatcher;

    public void Post(Action action) => _dispatcher.BeginInvoke(action);
}
