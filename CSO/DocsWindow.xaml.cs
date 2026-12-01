using System.Diagnostics;
using System.IO;
using System.Windows;
using Microsoft.Web.WebView2.Core;

namespace SessionOrganiser;

/// <summary>
/// The documentation viewer: a second window hosting a WebView2 pointed at
/// wwwroot/docs.html, which renders the Markdown manual shipped alongside the
/// exe (the build copies README.md + docs\** to wwwroot\docs\, so the viewer
/// can fetch them same-origin over the existing app.local virtual host).
/// The main window opens (or re-activates) it via the "openDocs" bridge message.
/// </summary>
public partial class DocsWindow : Window
{
    private readonly string _theme;
    private readonly string _webViewProfileDirectory;

    /// <param name="theme">The organiser's current theme preference
    /// ("system" | "light" | "dark"), passed through so the manual opens in the
    /// same colours as the board.</param>
    /// <param name="webViewProfileDirectory">The main window's WebView2 user-data
    /// folder (<see cref="Store.WebViewProfileDirectory"/>), shared so the two
    /// WebViews run in one browser process.</param>
    public DocsWindow(string theme, string webViewProfileDirectory)
    {
        InitializeComponent();
        _theme = theme is "light" or "dark" ? theme : "system";
        _webViewProfileDirectory = webViewProfileDirectory;
        Loaded += OnLoaded;
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            await InitWebViewAsync();
        }
        catch (Exception ex)
        {
            // The main window has already shown the runtime advice if that's the
            // cause; here it is enough not to take the process down.
            Log.Warn("DocsWindow.OnLoaded", ex);
            Close();
        }
    }

    private async Task InitWebViewAsync()
    {
        // Same user-data folder as the main window — the two WebViews share one
        // browser process, so this is cheap and keeps caches in one place.
        var udf = _webViewProfileDirectory;
        Directory.CreateDirectory(udf);
        var env = await CoreWebView2Environment.CreateAsync(null, udf);
        await Web.EnsureCoreWebView2Async(env);

        var uiDir = Path.Combine(AppContext.BaseDirectory, "wwwroot");
        Web.CoreWebView2.SetVirtualHostNameToFolderMapping(
            "app.local", uiDir, CoreWebView2HostResourceAccessKind.Allow);
        Web.CoreWebView2.Settings.AreDevToolsEnabled = true;

        // External links in the manual render with target=_blank, which lands
        // here — hand them to the system browser instead of spawning a bare
        // WebView2 popup.
        Web.CoreWebView2.NewWindowRequested += (_, args) =>
        {
            args.Handled = true;
            var uri = args.Uri;
            if (uri != null &&
                (uri.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                 uri.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) &&
                !uri.StartsWith("https://app.local/", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
                }
                catch (Exception ex)
                {
                    Log.Warn("DocsWindow.InitWebViewAsync", ex);
                    // Best-effort — never crash the viewer because a browser didn't launch.
                }
            }
        };

        Web.CoreWebView2.Navigate($"https://app.local/docs.html?theme={_theme}");
    }
}
