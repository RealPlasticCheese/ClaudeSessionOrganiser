using System.Net;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;

namespace SessionOrganiser;

/// <summary>What a <see cref="BoardServer"/> serves, and where.</summary>
public sealed class BoardServerOptions
{
    /// <summary>The store the board persists to (see <see cref="Store"/>); the
    /// access token lives beside it.</summary>
    public required Store Store { get; init; }

    /// <summary>The folder holding index.html and the board script.</summary>
    public required string WebRoot { get; init; }

    /// <summary>The port on 127.0.0.1; 0 asks the OS for a free one.</summary>
    public int Port { get; init; } = BoardServer.DefaultPort;

    /// <summary>The host's own options (tests); its <see cref="BoardHostOptions.ImagesBase"/>
    /// is always the server's image route.</summary>
    public BoardHostOptions? Host { get; init; }
}

/// <summary>
/// The board served to a browser: the same <see cref="BoardHost"/> the desktop
/// window wraps, behind a WebSocket instead of WebView2's message channel, with the
/// page, the board script and the image cache served alongside it.
/// <para>
/// The host can rename transcripts, delete branches, write files and launch
/// programs, and a WebView2 page was the only thing that could ask it to. A local
/// web server can be reached by any page in any browser on the machine — a
/// WebSocket isn't covered by CORS — so this one lets nothing in that hasn't
/// proved it was given the link:
/// </para>
/// <list type="bullet">
/// <item>it listens on 127.0.0.1 only, configured in code, never from settings or
/// the environment;</item>
/// <item>every request needs a cookie carrying the access token (kept beside the
/// store), which the link the app opens sets — HttpOnly, SameSite=Strict, so no
/// other site's page can send it, and the token leaves the address bar at once;</item>
/// <item>a Host header that isn't this machine's loopback name is refused, which
/// is what stops a DNS-rebinding page from reaching it under a name of its own;</item>
/// <item>the WebSocket also wants an Origin of this server's own address.</item>
/// </list>
/// <para>
/// One page drives the board at a time. Two tabs on one store would each send the
/// whole store on every change and the last would silently win — the desktop app's
/// single-instance lock exists for the same reason — so a new tab takes the board
/// over and the old one is told so (close status <see cref="SupersededStatus"/>).
/// </para>
/// </summary>
public sealed class BoardServer : IAsyncDisposable
{
    /// <summary>The port used unless told otherwise; fixed, so a bookmark keeps working.</summary>
    public const int DefaultPort = 47380;

    /// <summary>The page's host configuration. The page loads <c>js/00-host.js</c>;
    /// the copy in wwwroot is what the desktop app and the standalone preview get,
    /// and this server answers with this instead, which turns the browser bridge on.</summary>
    internal const string HostScriptPath = "/js/00-host.js";
    internal const string HostScript = "// Served by the web host in place of wwwroot/js/00-host.js.\nwindow.CSO_HOST={kind:'web'};\n";

    /// <summary>The close status a tab gets when another tab takes the board.</summary>
    internal const int SupersededStatus = 4001;

    /// <summary>The largest message the board may send: a dropped file is up to
    /// 32 MB, which is about 43 MB as base64.</summary>
    internal const long MaxMessageBytes = 64L * 1024 * 1024;

    internal const string ImagesRoute = "/img";
    internal const string TokenFileName = "server-token";

    private readonly WebApplication _app;
    private readonly HostLoopThread _loop;
    private readonly WebBoardShell _shell;
    private readonly BoardHost _host;
    private readonly byte[] _token;
    private HashSet<string> _hosts = new(StringComparer.OrdinalIgnoreCase);
    private HashSet<string> _origins = new(StringComparer.OrdinalIgnoreCase);
    private string _cookieName = "cso";
    private bool _disposed;

    /// <summary>Where the board is served, e.g. <c>http://127.0.0.1:47380/</c>.</summary>
    public Uri BaseUrl { get; private set; } = null!;

    /// <summary>This store's access token.</summary>
    public string Token { get; }

    /// <summary>The link that lets a browser in: the board's address with the token,
    /// which the server swaps for the cookie on first use.</summary>
    public Uri LaunchUrl => new(BaseUrl, "?token=" + Token);

    private BoardServer(BoardServerOptions options, string token, HostLoopThread loop, WebBoardShell shell, BoardHost host)
    {
        Token = token;
        _token = Encoding.ASCII.GetBytes(token);
        _loop = loop;
        _shell = shell;
        _host = host;
        _app = Build(options);
    }

    /// <summary>Load the store, start listening, and start the host's watchers.
    /// Throws when the port can't be had (an <see cref="IOException"/>, with
    /// Kestrel's own words for why).</summary>
    public static async Task<BoardServer> StartAsync(BoardServerOptions options, CancellationToken cancellationToken = default)
    {
        var token = ReadOrCreateToken(options.Store.Directory);
        var loop = new HostLoopThread("BoardServer");
        var shell = new WebBoardShell();
        var hostOptions = (options.Host ?? new BoardHostOptions()) with { ImagesBase = ImagesRoute + "/" };
        BoardHost host;
        try
        {
            host = await loop.InvokeAsync(() => new BoardHost(options.Store, shell, loop, hostOptions));
        }
        catch
        {
            loop.Dispose();
            throw;
        }

        var server = new BoardServer(options, token, loop, shell, host);
        try
        {
            await server._app.StartAsync(cancellationToken);
            server.Listening();
            await loop.InvokeAsync(host.Start);
        }
        catch
        {
            await server.DisposeAsync();
            throw;
        }
        return server;
    }

    private WebApplication Build(BoardServerOptions options)
    {
        var webRoot = Path.GetFullPath(options.WebRoot);
        var images = _host.ImagesDirectory;
        Directory.CreateDirectory(images);

        // The empty builder reads no settings file and no environment, so nothing
        // outside this method can add an endpoint; Kestrel listens where it is told
        // here and nowhere else.
        var builder = WebApplication.CreateEmptyBuilder(new WebApplicationOptions { ContentRootPath = webRoot, WebRootPath = webRoot });
        builder.WebHost.UseKestrelCore().ConfigureKestrel(k =>
        {
            k.AddServerHeader = false;
            k.Listen(IPAddress.Loopback, options.Port);
        });

        var app = builder.Build();
        app.Use(Guard);
        app.UseWebSockets(new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(30) });
        app.Use(Routes);

        var site = new PhysicalFileProvider(webRoot);
        app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = site });
        // The image cache: pictures only, the types the board puts in an <img>. A
        // file dropped on a card's notes lives in the same folder, but the board only
        // ever reveals one in a file manager, so nothing else is served from it.
        app.UseStaticFiles(new StaticFileOptions
        {
            RequestPath = ImagesRoute,
            FileProvider = new PhysicalFileProvider(images),
            ContentTypeProvider = Types(".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"),
        });
        var siteTypes = new FileExtensionContentTypeProvider();
        siteTypes.Mappings[".md"] = "text/markdown; charset=utf-8";
        app.UseStaticFiles(new StaticFileOptions { FileProvider = site, ContentTypeProvider = siteTypes });
        app.Run(ctx => { ctx.Response.StatusCode = StatusCodes.Status404NotFound; return Task.CompletedTask; });
        return app;
    }

    private static FileExtensionContentTypeProvider Types(params string[] extensions)
    {
        var all = new FileExtensionContentTypeProvider();
        var only = new FileExtensionContentTypeProvider();
        only.Mappings.Clear();
        foreach (var ext in extensions) only.Mappings[ext] = all.Mappings[ext];
        return only;
    }

    /// <summary>The port is known now (it may have been the OS's choice): fix the
    /// address, the names it answers to, and the cookie's name — per port, because
    /// a browser shares cookies across every port of a host.</summary>
    private void Listening()
    {
        var address = _app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
        var port = new Uri(address).Port;
        BaseUrl = new Uri($"http://127.0.0.1:{port}/");
        _hosts = new HashSet<string>(new[] { $"127.0.0.1:{port}", $"localhost:{port}", $"[::1]:{port}" }, StringComparer.OrdinalIgnoreCase);
        _origins = new HashSet<string>(_hosts.Select(h => "http://" + h), StringComparer.OrdinalIgnoreCase);
        _cookieName = $"cso-{port}";
    }

    // ---- The way in --------------------------------------------------------

    private async Task Guard(HttpContext ctx, RequestDelegate next)
    {
        var headers = ctx.Response.Headers;
        headers["X-Content-Type-Options"] = "nosniff";
        headers["X-Frame-Options"] = "DENY";
        headers["Content-Security-Policy"] = "frame-ancestors 'none'";
        headers["Referrer-Policy"] = "no-referrer";
        headers["Cache-Control"] = "no-store";

        if (!_hosts.Contains(ctx.Request.Host.Value ?? ""))
        {
            await Refuse(ctx, StatusCodes.Status400BadRequest, "This server only answers to 127.0.0.1 and localhost.");
            return;
        }

        if (ctx.Request.Query.TryGetValue("token", out var given))
        {
            if (!Matches(given.ToString()))
            {
                await Refuse(ctx, StatusCodes.Status403Forbidden, "That link's token is not this board's. Open the board from the Session Organiser's window again.");
                return;
            }
            // Swap the token for the cookie, and take it out of the address bar,
            // the history and anything the page might pass on.
            ctx.Response.Cookies.Append(_cookieName, Token, new CookieOptions
            {
                HttpOnly = true,
                SameSite = SameSiteMode.Strict,
                Path = "/",
                MaxAge = TimeSpan.FromDays(400),
                IsEssential = true,
            });
            ctx.Response.Redirect(ctx.Request.PathBase + ctx.Request.Path);
            return;
        }

        if (!ctx.Request.Cookies.TryGetValue(_cookieName, out var cookie) || !Matches(cookie))
        {
            await Refuse(ctx, StatusCodes.Status401Unauthorized,
                "Open the board with the link the Session Organiser shows: it carries this machine's access token. After that, this address is enough.");
            return;
        }

        await next(ctx);
    }

    private bool Matches(string? candidate) =>
        candidate is not null && CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(candidate), _token);

    private static Task Refuse(HttpContext ctx, int status, string why)
    {
        ctx.Response.StatusCode = status;
        ctx.Response.ContentType = "text/html; charset=utf-8";
        return ctx.Response.WriteAsync(
            "<!DOCTYPE html><meta charset=utf-8><title>Claude Session Organiser</title>"
            + "<body style=\"font:15px system-ui,sans-serif;max-width:36em;margin:4em auto;padding:0 16px\">"
            + "<h1 style=\"font-size:20px\">Claude Session Organiser</h1><p>" + WebUtility.HtmlEncode(why) + "</p>");
    }

    private async Task Routes(HttpContext ctx, RequestDelegate next)
    {
        if (ctx.Request.Path == "/ws")
        {
            await Socket(ctx);
            return;
        }
        if (ctx.Request.Path == HostScriptPath)
        {
            ctx.Response.ContentType = "text/javascript; charset=utf-8";
            await ctx.Response.WriteAsync(HostScript);
            return;
        }
        await next(ctx);
    }

    // ---- The bridge --------------------------------------------------------

    private async Task Socket(HttpContext ctx)
    {
        if (!ctx.WebSockets.IsWebSocketRequest)
        {
            ctx.Response.StatusCode = StatusCodes.Status400BadRequest;
            return;
        }
        if (!_origins.Contains(ctx.Request.Headers.Origin.ToString()))
        {
            ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
            return;
        }

        using var socket = await ctx.WebSockets.AcceptWebSocketAsync();
        var connection = new BoardConnection(socket);
        var sending = connection.RunSendLoopAsync();
        _shell.Attach(connection);
        _loop.Post(_host.ClientConnected);
        Log.Info("Server", "a board connected");
        try
        {
            // A message is checked against the active page as it arrives, not when
            // it runs: one that arrived before another tab took over is handled in
            // order ahead of that tab's "ready", so its edit is in the state the new
            // tab gets rather than lost.
            await connection.ReceiveAsync(json =>
            {
                if (!_shell.IsActive(connection)) return false;
                _loop.Post(() => _ = BridgeRouter.Dispatch(_host, json));
                return true;
            }, MaxMessageBytes, ctx.RequestAborted);
        }
        catch (Exception ex) when (ex is WebSocketException or OperationCanceledException or IOException)
        {
            // The tab went away without saying goodbye.
        }
        finally
        {
            _shell.Detach(connection);
            connection.Complete();
            await sending;
        }
    }

    // ---- Stopping ------------------------------------------------------------

    /// <summary>
    /// Stop: ask the page to send any save still waiting out its debounce, and wait
    /// a moment for it — the web version of the desktop window's close handshake —
    /// then tell the page the server has gone, shut the host down (the last save,
    /// the emergency copy if it failed, the parse cache) and stop listening.
    /// </summary>
    public async ValueTask DisposeAsync()
    {
        if (_disposed) return;
        _disposed = true;
        try
        {
            if (_shell.HasClient)
            {
                var seen = await _loop.InvokeAsync<Task>(_host.NextSave);
                _shell.Post(Bridge.Envelope(Push.Flush, new FlushPayload()));
                await Task.WhenAny(seen, Task.Delay(700));
            }
            _shell.CloseActive((int)WebSocketCloseStatus.EndpointUnavailable, "the Session Organiser stopped");
            await _loop.InvokeAsync(_host.Shutdown);
        }
        catch (Exception ex)
        {
            Log.Warn("BoardServer.DisposeAsync", ex);
        }
        try
        {
            using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            await _app.StopAsync(stop.Token);
            await _app.DisposeAsync();
        }
        catch (Exception ex)
        {
            Log.Warn("BoardServer.DisposeAsync", ex);
        }
        _loop.Dispose();
    }

    /// <summary>
    /// The store's access token: read from beside the store, or made (32 random
    /// bytes, as hex) and written there the first time. Kept rather than made per
    /// run so the browser's cookie — and a bookmark — keep working across restarts;
    /// any process that can read the file can read organiser.json too, so keeping it
    /// there gives nothing away. Owner-only where the OS has such a thing.
    /// </summary>
    internal static string ReadOrCreateToken(string directory)
    {
        var path = Path.Combine(directory, TokenFileName);
        try
        {
            if (File.Exists(path))
            {
                var existing = File.ReadAllText(path).Trim();
                if (existing.Length >= 32 && existing.All(Uri.IsHexDigit)) return existing;
            }
        }
        catch (Exception ex)
        {
            Log.Warn("BoardServer.ReadOrCreateToken", ex);
        }

        var token = RandomNumberGenerator.GetHexString(64, lowercase: true);
        Directory.CreateDirectory(directory);
        File.WriteAllText(path, token);
        if (!OperatingSystem.IsWindows())
            File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        return token;
    }
}
