using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using SessionOrganiser;

const string usage = "Usage: session-organiser --serve [--port N] [--no-browser]";

if (args.Length == 0 || args.Contains("--help", StringComparer.OrdinalIgnoreCase))
{
    Console.WriteLine(usage);
    return 0;
}

var arguments = ServeArguments.Parse(args, out var error);
if (arguments is null)
{
    Console.Error.WriteLine(error ?? usage);
    return 2;
}

if (!OperatingSystem.IsLinux())
{
    Console.Error.WriteLine("This launcher runs on Linux.");
    return 1;
}

using var shutdown = new CancellationTokenSource();
using var interrupt = PosixSignalRegistration.Create(PosixSignal.SIGINT, Stop);
using var terminate = PosixSignalRegistration.Create(PosixSignal.SIGTERM, Stop);

try
{
    var store = new Store(GetStoreDirectory());
    Directory.CreateDirectory(store.Directory, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);

    // Different ports can still target the same board. Keep one writer per store.
    var lockPath = Path.Combine(store.Directory, ".launcher.lock");
    using var instance = new FileStream(lockPath, new FileStreamOptions
    {
        Mode = FileMode.OpenOrCreate,
        Access = FileAccess.ReadWrite,
        Share = FileShare.None,
        UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite,
    });

    var projectsDirectory = Environment.GetEnvironmentVariable("CSO_PROJECTS_DIR");
    if (string.IsNullOrWhiteSpace(projectsDirectory))
        projectsDirectory = Store.ProjectsDirectory;

    if (!Directory.EnumerateFileSystemEntries(store.Directory).Any(path => path != lockPath))
        SetInitialSessionFolders(store, projectsDirectory);

    await using var server = await BoardServer.StartAsync(new BoardServerOptions
    {
        Store = store,
        WebRoot = Path.Combine(AppContext.BaseDirectory, "wwwroot"),
        Port = arguments.Port,
        Host = new BoardHostOptions { ProjectsDirectory = projectsDirectory },
    }, shutdown.Token);

    Console.WriteLine($"Board listening on {server.BaseUrl}  Press Ctrl+C to stop.");
    if (!arguments.OpenBrowser || !OpenBrowser(server.LaunchUrl))
        Console.WriteLine($"Open the board: {server.LaunchUrl}");

    await Task.Delay(Timeout.InfiniteTimeSpan, shutdown.Token);
    return 0;
}
catch (OperationCanceledException) when (shutdown.IsCancellationRequested)
{
    return 0;
}
catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidOperationException)
{
    Console.Error.WriteLine($"Claude Session Organiser could not start: {ex.Message}");
    return 1;
}

void Stop(PosixSignalContext context)
{
    context.Cancel = true;
    shutdown.Cancel();
}

static string GetStoreDirectory()
{
    var configured = Environment.GetEnvironmentVariable("CSO_STORE_DIR");
    if (!string.IsNullOrWhiteSpace(configured))
        return Path.GetFullPath(configured);

    var configHome = Environment.GetEnvironmentVariable("XDG_CONFIG_HOME");
    if (string.IsNullOrWhiteSpace(configHome) || !Path.IsPathFullyQualified(configHome))
        configHome = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".config");

    return Path.Combine(configHome, "ClaudeSessionOrganiser");
}

static void SetInitialSessionFolders(Store store, string projectsDirectory)
{
    var board = OrganiserStore.CreateDefault("");
    board.Roots = SessionLocator.ProjectFolders(projectsDirectory, board.EffectiveSessionPatterns());
    board.Root = board.Roots.FirstOrDefault() ?? "";

    if (!store.Save(board, out var error))
        throw new IOException(error ?? "Could not save the first-run settings.");
}

static bool OpenBrowser(Uri launchUrl)
{
    try
    {
        var start = new ProcessStartInfo("xdg-open")
        {
            UseShellExecute = false,
            ArgumentList = { launchUrl.AbsoluteUri },
        };
        using var browser = Process.Start(start);
        return browser is not null;
    }
    catch (Win32Exception)
    {
        return false;
    }
}
