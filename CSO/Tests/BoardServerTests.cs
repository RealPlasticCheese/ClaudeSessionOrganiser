using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace SessionOrganiser.Tests;

/// <summary>
/// W01: the board served to a browser. The way in — loopback only, the token that
/// becomes a strict cookie, the Host and Origin checks — and the bridge behind it:
/// the same messages as the desktop app over a WebSocket, one tab at a time, and a
/// stop that asks the page for its last save. A real server on a free port, over a
/// temp store and the repo's own wwwroot.
/// </summary>
public class BoardServerTests
{
    private static string WebRoot => Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "wwwroot"));

    /// <summary>Cancelled when the run is, so a waiting test stops promptly.</summary>
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private sealed class Rig : IAsyncDisposable
    {
        public TempDir Dir { get; } = new();
        public string Sessions { get; }
        public string StoreDir { get; }
        public Store StoreFile { get; }
        public BoardServer Server { get; private set; } = null!;
        public string SessionId { get; }
        private bool _stopped;

        private Rig()
        {
            Sessions = Dir.Sub("sessions");
            StoreDir = Dir.Sub("store");
            var t = new TranscriptBuilder().User("served prompt", cwd: Sessions).Assistant("served reply", cwd: Sessions).CustomTitle("Served session");
            t.WriteTo(Sessions);
            SessionId = t.SessionId;
            Assert.True(new Store(StoreDir).Save(OrganiserStore.CreateDefault(Sessions)));
            StoreFile = new Store(StoreDir);
        }

        public static async Task<Rig> StartAsync()
        {
            var rig = new Rig();
            rig.Server = await BoardServer.StartAsync(new BoardServerOptions
            {
                Store = rig.StoreFile,
                WebRoot = WebRoot,
                Port = 0,
                Host = new BoardHostOptions
                {
                    FetchUsage = () => Task.FromResult(new ClaudeUsage.UsageSnapshot(null, null, null, "not in tests")),
                    ProjectsDirectory = rig.Dir.Sub("projects"),
                    LiveSessionsDirectory = rig.Dir.Sub("live"),
                    FolderDebounce = TimeSpan.FromMilliseconds(50),
                    StoreDebounce = TimeSpan.FromMilliseconds(50),
                },
            });
            return rig;
        }

        public int Port => Server.BaseUrl.Port;
        public string Origin => $"http://127.0.0.1:{Port}";
        public string CookieName => $"cso-{Port}";

        /// <summary>An HTTP client that doesn't follow redirects, with the cookie or without.</summary>
        public HttpClient Http(bool withCookie = true)
        {
            var handler = new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false };
            var client = new HttpClient(handler) { BaseAddress = Server.BaseUrl };
            if (withCookie) client.DefaultRequestHeaders.Add("Cookie", $"{CookieName}={Server.Token}");
            return client;
        }

        public async Task<Board> Connect(bool withCookie = true, string? origin = null)
        {
            var ws = new ClientWebSocket();
            ws.Options.SetRequestHeader("Origin", origin ?? Origin);
            if (withCookie) ws.Options.SetRequestHeader("Cookie", $"{CookieName}={Server.Token}");
            await ws.ConnectAsync(new Uri($"ws://127.0.0.1:{Port}/ws"), CancellationToken.None);
            return new Board(ws);
        }

        public async Task StopAsync()
        {
            if (_stopped) return;
            _stopped = true;
            await Server.DisposeAsync();
        }

        public async ValueTask DisposeAsync()
        {
            await StopAsync();
            Dir.Dispose();
        }
    }

    /// <summary>The page's end of the socket: what it has been sent, and a way to talk back.</summary>
    private sealed class Board : IDisposable
    {
        private readonly ClientWebSocket _ws;
        private readonly List<(string Type, JsonElement Payload)> _received = [];
        private readonly Task _reading;

        public Board(ClientWebSocket ws)
        {
            _ws = ws;
            _reading = Task.Run(ReadAsync);
        }

        public WebSocketCloseStatus? CloseStatus => _ws.CloseStatus;

        private async Task ReadAsync()
        {
            var buffer = new byte[64 * 1024];
            var message = new MemoryStream();
            try
            {
                while (true)
                {
                    var r = await _ws.ReceiveAsync(buffer, CancellationToken.None);
                    if (r.MessageType == WebSocketMessageType.Close)
                    {
                        await _ws.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "", CancellationToken.None);
                        return;
                    }
                    message.Write(buffer, 0, r.Count);
                    if (!r.EndOfMessage) continue;
                    using var doc = JsonDocument.Parse(message.ToArray());
                    lock (_received) _received.Add((doc.RootElement.GetProperty("type").GetString()!, doc.RootElement.GetProperty("payload").Clone()));
                    message.SetLength(0);
                }
            }
            catch (Exception ex) when (ex is WebSocketException or ObjectDisposedException) { }
        }

        public Task Send(object message) => Send(JsonSerializer.Serialize(message, Bridge.JsonOpts));

        public Task Send(string json) =>
            _ws.SendAsync(Encoding.UTF8.GetBytes(json), WebSocketMessageType.Text, true, CancellationToken.None);

        public async Task<JsonElement> WaitFor(string type, Func<JsonElement, bool>? where = null, int timeoutMs = 15000)
        {
            var until = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (true)
            {
                lock (_received)
                    foreach (var (t, p) in _received)
                        if (t == type && (where is null || where(p))) return p;
                if (DateTime.UtcNow > until) throw new TimeoutException($"no '{type}' arrived");
                await Task.Delay(20);
            }
        }

        public async Task Closed(int timeoutMs = 10000) => await _reading.WaitAsync(TimeSpan.FromMilliseconds(timeoutMs));

        public void Dispose() => _ws.Dispose();
    }

    // ---- The way in ----------------------------------------------------------

    [Fact]
    public async Task Without_the_cookie_nothing_is_served()
    {
        await using var rig = await Rig.StartAsync();
        using var http = rig.Http(withCookie: false);

        foreach (var path in new[] { "/", "/index.html", "/js/01-state.js", "/js/00-host.js", "/img/x.png", "/ws" })
            Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync(path, Ct)).StatusCode);
    }

    [Fact]
    public async Task The_token_link_becomes_a_strict_http_only_cookie_and_leaves_the_address_bar()
    {
        await using var rig = await Rig.StartAsync();
        using var http = rig.Http(withCookie: false);

        var r = await http.GetAsync("/?token=" + rig.Server.Token, Ct);

        Assert.Equal(HttpStatusCode.Redirect, r.StatusCode);
        Assert.Equal("/", r.Headers.Location!.OriginalString);
        var cookie = Assert.Single(r.Headers.GetValues("Set-Cookie"));
        Assert.StartsWith($"{rig.CookieName}={rig.Server.Token};", cookie);
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(new Uri($"http://127.0.0.1:{rig.Port}/?token={rig.Server.Token}"), rig.Server.LaunchUrl);
    }

    [Fact]
    public async Task A_wrong_token_is_refused_and_sets_no_cookie()
    {
        await using var rig = await Rig.StartAsync();
        using var http = rig.Http(withCookie: false);

        var r = await http.GetAsync("/?token=" + new string('0', 64), Ct);

        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        Assert.False(r.Headers.Contains("Set-Cookie"));
    }

    [Theory]
    [InlineData("evil.example")]
    [InlineData("192.168.1.10")]
    public async Task A_host_name_that_is_not_loopback_is_refused_even_with_the_cookie(string host)
    {
        await using var rig = await Rig.StartAsync();
        using var http = rig.Http();

        var request = new HttpRequestMessage(HttpMethod.Get, "/");
        request.Headers.Host = $"{host}:{rig.Port}";

        Assert.Equal(HttpStatusCode.BadRequest, (await http.SendAsync(request, Ct)).StatusCode);
    }

    [Fact]
    public async Task With_the_cookie_the_page_is_served_with_its_guard_headers_and_the_host_script_turns_the_browser_bridge_on()
    {
        await using var rig = await Rig.StartAsync();
        using var http = rig.Http();

        var page = await http.GetAsync("/", Ct);
        Assert.Equal(HttpStatusCode.OK, page.StatusCode);
        Assert.Contains("js/00-web-bridge.js", await page.Content.ReadAsStringAsync(Ct));
        Assert.Equal("DENY", Assert.Single(page.Headers.GetValues("X-Frame-Options")));
        Assert.Equal("nosniff", Assert.Single(page.Headers.GetValues("X-Content-Type-Options")));
        Assert.Equal("no-referrer", Assert.Single(page.Headers.GetValues("Referrer-Policy")));

        var hostScript = await http.GetStringAsync("/js/00-host.js", Ct);
        Assert.Equal(BoardServer.HostScript, hostScript);
        // The board script's tests load the page the way this serves it.
        var harness = File.ReadAllText(Path.Combine(WebRoot, "..", "Tests", "js", "harness.js"));
        Assert.Contains(hostScript.Split('\n')[1], harness);
        Assert.Contains("window.CSO_HOST=null", File.ReadAllText(Path.Combine(WebRoot, "js", "00-host.js")));
        Assert.Equal(HttpStatusCode.OK, (await http.GetAsync("/js/02-bridge.js", Ct)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync("/no-such-file.js", Ct)).StatusCode);
    }

    [Fact]
    public async Task It_listens_on_loopback_and_nowhere_else()
    {
        await using var rig = await Rig.StartAsync();
        Assert.Equal("127.0.0.1", rig.Server.BaseUrl.Host);

        var elsewhere = (await Dns.GetHostAddressesAsync(Dns.GetHostName(), Ct))
            .Where(a => a.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(a))
            .ToList();
        foreach (var address in elsewhere)
        {
            using var tcp = new TcpClient();
            var reached = false;
            try { await tcp.ConnectAsync(address, rig.Port, Ct).AsTask().WaitAsync(TimeSpan.FromSeconds(3), Ct); reached = true; }
            catch (Exception ex) when (ex is SocketException or TimeoutException) { }
            Assert.False(reached, $"the server answered on {address}");
        }
    }

    [Fact]
    public async Task A_socket_from_another_origin_or_without_the_cookie_is_refused()
    {
        await using var rig = await Rig.StartAsync();

        await Assert.ThrowsAsync<WebSocketException>(() => rig.Connect(origin: "http://evil.example"));
        await Assert.ThrowsAsync<WebSocketException>(() => rig.Connect(origin: "null"));
        await Assert.ThrowsAsync<WebSocketException>(() => rig.Connect(withCookie: false));
    }

    [Fact]
    public async Task Pictures_in_the_image_cache_are_served_and_nothing_else_is()
    {
        await using var rig = await Rig.StartAsync();
        var card = Directory.CreateDirectory(Path.Combine(rig.StoreDir, "Images", "item-1")).FullName;
        File.WriteAllBytes(Path.Combine(card, "abc.png"), [0x89, 0x50, 0x4E, 0x47]);
        Directory.CreateDirectory(Path.Combine(card, "f00d"));
        File.WriteAllText(Path.Combine(card, "f00d", "notes.txt"), "a dropped file");
        using var http = rig.Http();

        var png = await http.GetAsync("/img/item-1/abc.png", Ct);
        Assert.Equal(HttpStatusCode.OK, png.StatusCode);
        Assert.Equal("image/png", png.Content.Headers.ContentType!.MediaType);
        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync("/img/item-1/f00d/notes.txt", Ct)).StatusCode);
        foreach (var sneaky in new[] { "/img/../organiser.json", "/img/%2e%2e/organiser.json", "/img/..%2forganiser.json", "/organiser.json", "/server-token" })
        {
            var r = await http.GetAsync(sneaky, Ct);
            Assert.NotEqual(HttpStatusCode.OK, r.StatusCode);
            Assert.DoesNotContain(rig.Server.Token, await r.Content.ReadAsStringAsync(Ct));
        }
    }

    // ---- The bridge --------------------------------------------------------------

    [Fact]
    public async Task Over_the_socket_the_board_gets_its_state_and_its_saves_reach_the_disk()
    {
        await using var rig = await Rig.StartAsync();
        using var board = await rig.Connect();

        await board.Send(new { type = Msg.Ready });
        var state = await board.WaitFor(Push.State);
        Assert.Equal(rig.SessionId, state.GetProperty("sessions")[0].GetProperty("id").GetString());
        Assert.Equal("/img/", state.GetProperty("imagesBase").GetString());

        var store = JsonNode.Parse(state.GetProperty("store").GetRawText())!.AsObject();
        store["cards"]![rig.SessionId] = new JsonObject { ["bucket"] = "b0", ["notes"] = "written from the browser" };
        await board.Send(new JsonObject { ["type"] = Msg.Save, ["store"] = store }.ToJsonString());

        var until = DateTime.UtcNow.AddSeconds(10);
        while (!File.ReadAllText(rig.StoreFile.StorePath).Contains("written from the browser"))
        {
            Assert.True(DateTime.UtcNow < until, "the save never reached organiser.json");
            await Task.Delay(50, Ct);
        }
    }

    [Fact]
    public async Task The_title_and_the_clipboard_come_to_the_page_as_messages()
    {
        await using var rig = await Rig.StartAsync();
        using var board = await rig.Connect();

        var title = await board.WaitFor(Push.Title);
        Assert.StartsWith("Claude Session Organiser", title.GetProperty("text").GetString());

        await board.Send(new { type = Msg.CopySessionPath, id = rig.SessionId });
        var clip = await board.WaitFor(Push.Clipboard);
        Assert.Equal(Path.Combine(rig.Sessions, rig.SessionId + ".jsonl"), clip.GetProperty("text").GetString());
    }

    [Fact]
    public async Task A_second_tab_takes_the_board_and_the_first_is_told_it_was_superseded()
    {
        await using var rig = await Rig.StartAsync();
        using var first = await rig.Connect();
        await first.WaitFor(Push.Title);

        using var second = await rig.Connect();
        await first.Closed();

        Assert.Equal((WebSocketCloseStatus)BoardServer.SupersededStatus, first.CloseStatus);
        await second.Send(new { type = Msg.Ready });
        await second.WaitFor(Push.State);
    }

    [Fact]
    public async Task Stopping_asks_the_page_for_its_last_save_writes_it_and_then_closes_the_page()
    {
        await using var rig = await Rig.StartAsync();
        using var board = await rig.Connect();
        await board.Send(new { type = Msg.Ready });
        var state = await board.WaitFor(Push.State);

        var stopping = rig.StopAsync();
        await board.WaitFor(Push.Flush);
        var store = JsonNode.Parse(state.GetProperty("store").GetRawText())!.AsObject();
        store["cards"]![rig.SessionId] = new JsonObject { ["bucket"] = "b0", ["notes"] = "the last keystrokes" };
        await board.Send(new JsonObject { ["type"] = Msg.Save, ["store"] = store }.ToJsonString());
        await stopping;
        await board.Closed();

        Assert.Equal(WebSocketCloseStatus.EndpointUnavailable, board.CloseStatus);
        Assert.Contains("the last keystrokes", File.ReadAllText(rig.StoreFile.StorePath));
    }

    // ---- The token and the command line --------------------------------------------

    [Fact]
    public void The_token_is_kept_beside_the_store_and_a_bad_one_is_replaced()
    {
        using var dir = new TempDir();
        var first = BoardServer.ReadOrCreateToken(dir.Path);
        Assert.Matches("^[0-9a-f]{64}$", first);
        Assert.Equal(first, BoardServer.ReadOrCreateToken(dir.Path));
        Assert.Equal(first, File.ReadAllText(Path.Combine(dir.Path, BoardServer.TokenFileName)));

        File.WriteAllText(Path.Combine(dir.Path, BoardServer.TokenFileName), "short");
        var second = BoardServer.ReadOrCreateToken(dir.Path);
        Assert.Matches("^[0-9a-f]{64}$", second);
        Assert.NotEqual(first, second);
    }

    [Fact]
    public void Without_serve_the_command_line_is_the_desktop_app()
    {
        Assert.Null(ServeArguments.Parse(Array.Empty<string>(), out var error));
        Assert.Null(error);
        Assert.Null(ServeArguments.Parse(new[] { "--allow-multiple", "--port", "5000" }, out error));
        Assert.Null(error);
    }

    [Theory]
    [InlineData(new[] { "--serve" }, BoardServer.DefaultPort, true)]
    [InlineData(new[] { "--SERVE", "--no-browser" }, BoardServer.DefaultPort, false)]
    [InlineData(new[] { "--serve", "--port", "5000" }, 5000, true)]
    [InlineData(new[] { "--port", "0", "--serve", "--allow-multiple" }, 0, true)]
    public void Serve_takes_a_port_and_whether_to_open_the_browser(string[] args, int port, bool open)
    {
        Assert.Equal(new ServeArguments(port, open), ServeArguments.Parse(args, out var error));
        Assert.Null(error);
    }

    [Theory]
    [InlineData("--serve", "--port")]
    [InlineData("--serve", "--port", "http")]
    [InlineData("--serve", "--port", "70000")]
    [InlineData("--serve", "--port", "-1")]
    public void A_port_that_is_not_one_is_an_error(params string[] args)
    {
        Assert.Null(ServeArguments.Parse(args, out var error));
        Assert.Contains("--port", error);
    }
}
