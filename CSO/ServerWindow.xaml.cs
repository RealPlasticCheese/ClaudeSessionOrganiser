using System.ComponentModel;
using System.IO;
using System.Windows;

namespace SessionOrganiser;

/// <summary>
/// What the desktop app shows instead of the board when it runs with <c>--serve</c>:
/// the address the board is served at, a way into it, and the off switch. The
/// board itself — and its host — belong to <see cref="BoardServer"/>; closing this
/// window stops it, with the same last save the board window makes on close.
/// </summary>
public partial class ServerWindow : Window
{
    private readonly Store _storeFile;
    private readonly ServeArguments _arguments;
    private BoardServer? _server;
    private bool _stopping, _stopped;

    public ServerWindow(Store storeFile, ServeArguments arguments)
    {
        InitializeComponent();
        _storeFile = storeFile;
        _arguments = arguments;
        Loaded += OnLoaded;
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            _server = await BoardServer.StartAsync(new BoardServerOptions
            {
                Store = _storeFile,
                WebRoot = Path.Combine(AppContext.BaseDirectory, "wwwroot"),
                Port = _arguments.Port,
            });
        }
        catch (Exception ex)
        {
            Log.Warn("ServerWindow.OnLoaded", ex);
            Heading.Text = "The board's web server could not start.";
            Detail.Text = ex.Message + (ex is IOException
                ? "\n\nIf something else is using that port, start the organiser again with --port and another number."
                : "");
            return;
        }

        Log.Info("Server", $"serving {_server.BaseUrl} from {_storeFile.StorePath}");
        Heading.Text = "The board is being served at";
        Address.Text = _server.BaseUrl.ToString();
        Address.Visibility = Visibility.Visible;
        Detail.Text = "Only this machine can reach it. Open in browser, Open as app and Copy link carry the board's access token; "
                    + "once a browser has used it, the address on its own is enough. Open as app gives the board a window of its own, "
                    + "with no tabs or address bar. One tab drives the board at a time. Close this window to stop the server.";
        OpenButton.IsEnabled = CopyButton.IsEnabled = true;
        _appBrowser = Shell.ResolveAppBrowser();
        AppButton.IsEnabled = _appBrowser is not null;
        AppButton.ToolTip = _appBrowser is null
            ? "Needs Chrome or Edge, which can show a page in a window of its own."
            : $"Open the board in a window of its own — no tabs, no address bar — so it looks like the desktop app.\n{_appBrowser}";
        if (_arguments.OpenBrowser) OpenInBrowser();
    }

    /// <summary>The Chromium browser that opens the board as an app window, if there is one.</summary>
    private string? _appBrowser;

    /// <summary>The board in a browser window with nothing but a title bar — Chrome's
    /// (or Edge's) app window, in the person's own browser profile.</summary>
    public void OpenAsApp()
    {
        if (_server is not null && _appBrowser is not null)
            Shell.Start(Shell.AppWindowLaunch(_appBrowser, _server.LaunchUrl.ToString()), "ServerWindow.OpenAsApp");
    }

    private void OnOpenApp(object sender, RoutedEventArgs e) => OpenAsApp();

    /// <summary>The board in the default browser. Also what a second launch of the
    /// app asks for, so starting it again while it serves just opens the board.</summary>
    public void OpenInBrowser()
    {
        if (_server is not null)
            Shell.Launch(_server.LaunchUrl.ToString(), "ServerWindow.OpenInBrowser");
    }

    private void OnOpen(object sender, RoutedEventArgs e) => OpenInBrowser();

    private void OnCopy(object sender, RoutedEventArgs e)
    {
        if (_server is null) return;
        try { Clipboard.SetText(_server.LaunchUrl.ToString()); }
        catch (Exception ex) { Log.Warn("ServerWindow.OnCopy", ex); }
    }

    private void OnStop(object sender, RoutedEventArgs e) => Close();

    protected override void OnClosing(CancelEventArgs e)
    {
        if (_stopped || _server is null)
        {
            base.OnClosing(e);
            return;
        }
        // Come back once the server has had the page's last save and written it —
        // once: a second close while that runs just waits for it.
        e.Cancel = true;
        if (_stopping) return;
        _stopping = true;
        _ = StopThenCloseAsync();
    }

    private async Task StopThenCloseAsync()
    {
        Heading.Text = "Stopping…";
        OpenButton.IsEnabled = AppButton.IsEnabled = CopyButton.IsEnabled = StopButton.IsEnabled = false;
        try
        {
            await _server!.DisposeAsync();
        }
        catch (Exception ex)
        {
            Log.Warn("ServerWindow.StopThenCloseAsync", ex);
        }
        _stopped = true;
        Close();
    }
}
