using System.Security.Cryptography;
using System.Text;
using System.Windows;
using System.Windows.Threading;

namespace SessionOrganiser;

public partial class App : Application
{
    // Single-instance guard. Two copies of the app share one organiser.json and
    // each writes the whole store on every change, so the last writer silently
    // wins and the other's edits vanish. A second launch instead wakes the first
    // window and exits. The mutex name is per store folder, so a run against a
    // different store (CSO_STORE_DIR, or --allow-multiple's -dev folder) is a
    // different instance and is allowed alongside.
    private Mutex? _mutex;
    private EventWaitHandle? _activate;
    private RegisteredWaitHandle? _activateWait;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        // --serve [--port N] [--no-browser]: serve the board to a browser on this
        // machine instead of showing it in a window. Anything else is the window.
        var serve = ServeArguments.Parse(e.Args, out var serveError);
        if (serveError is not null)
        {
            MessageBox.Show(serveError, "Claude Session Organiser", MessageBoxButton.OK, MessageBoxImage.Warning);
            Shutdown();
            return;
        }

        // The one place the store folder is decided. CSO_STORE_DIR points a build
        // at a copy of a real store; --allow-multiple is the development
        // convenience of running beside the installed copy without sharing its
        // store (not a way to run two copies on one store). Everything that
        // persists — the file, the log, the image cache, the browser profile —
        // hangs off this one instance.
        var directory = Store.DefaultDirectory;
        if (e.Args.Contains("--allow-multiple", StringComparer.OrdinalIgnoreCase))
            directory += "-dev";
        var storeFile = new Store(directory);
        Log.Directory = storeFile.LogDirectory;

        var key = "ClaudeSessionOrganiser-" + Convert.ToHexString(
            SHA1.HashData(Encoding.UTF8.GetBytes(storeFile.Directory.ToLowerInvariant())));
        var activateName = @"Local\" + key + "-activate";

        bool createdNew;
        try
        {
            _mutex = new Mutex(true, @"Local\" + key, out createdNew);
        }
        catch (Exception ex)
        {
            // If the mutex can't be created (odd ACLs), running is better than not.
            Log.Warn("App.OnStartup", ex, "single-instance mutex unavailable; continuing");
            createdNew = true;
        }

        if (!createdNew)
        {
            try { EventWaitHandle.OpenExisting(activateName).Set(); }
            catch (Exception ex) { Log.Warn("App.OnStartup", ex, "could not signal the running instance"); }
            Log.Info("App", "second instance redirected to the running one");
            Shutdown();
            return;
        }

        // Last resort for anything that escapes the best-effort catches: say so
        // and log it rather than vanishing. Handled = true keeps the window up; the
        // in-memory store is intact and the next change still saves.
        DispatcherUnhandledException += (_, args) =>
        {
            Log.Warn("App.Unhandled", args.Exception);
            try
            {
                MessageBox.Show($"Something went wrong:\n\n{args.Exception.Message}\n\nDetails are in {Log.Directory}.",
                    "Claude Session Organiser", MessageBoxButton.OK, MessageBoxImage.Warning);
            }
            catch { /* nothing left to do */ }
            args.Handled = true;
        };

        Log.Info("App", $"start v{typeof(App).Assembly.GetName().Version} store={storeFile.StorePath}{(serve is null ? "" : " (serving)")}");

        // Served or windowed, it is one instance per store: the two would fight
        // over organiser.json exactly as two windows would.
        Window win = serve is null ? new MainWindow(storeFile) : new ServerWindow(storeFile, serve);
        try
        {
            _activate = new EventWaitHandle(false, EventResetMode.AutoReset, activateName);
            _activateWait = ThreadPool.RegisterWaitForSingleObject(_activate, (_, _) => Dispatcher.BeginInvoke(() =>
            {
                if (win.WindowState == WindowState.Minimized) win.WindowState = WindowState.Normal;
                win.Activate();
                win.Topmost = true; win.Topmost = false;        // the reliable way to take focus on Windows
                // Serving, the board is in the browser: a second launch opens it there.
                (win as ServerWindow)?.OpenInBrowser();
            }), null, -1, false);
        }
        catch (Exception ex)
        {
            Log.Warn("App.OnStartup", ex, "activation handle unavailable; a second launch will just exit");
        }
        win.Show();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        try { _activateWait?.Unregister(null); } catch { }
        try { _mutex?.ReleaseMutex(); } catch { }
        _mutex?.Dispose();
        _activate?.Dispose();
        base.OnExit(e);
    }
}
