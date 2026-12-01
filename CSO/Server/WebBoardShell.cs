using System.Net.WebSockets;
using System.Text;
using System.Threading.Channels;

namespace SessionOrganiser;

/// <summary>
/// The browser as the board's shell. Messages go to whichever tab holds the board;
/// the title and the clipboard become messages too, because only the page can
/// reach them. The rest of what a window does — pick a folder, save a file, zoom,
/// open the manual — the page does for itself (see wwwroot/js/00-web-bridge.js),
/// so those are no-ops here.
/// </summary>
internal sealed class WebBoardShell : IBoardShell
{
    private readonly Lock _gate = new();
    private BoardConnection? _active;

    public bool HasClient { get { lock (_gate) return _active is not null; } }

    /// <summary>Make <paramref name="connection"/> the tab that holds the board,
    /// telling the one before it that it has been taken over.</summary>
    public void Attach(BoardConnection connection)
    {
        BoardConnection? before;
        lock (_gate)
        {
            before = _active;
            _active = connection;
        }
        before?.Close(BoardServer.SupersededStatus, "the board was opened in another tab");
    }

    public void Detach(BoardConnection connection)
    {
        lock (_gate)
            if (ReferenceEquals(_active, connection)) _active = null;
    }

    public bool IsActive(BoardConnection connection)
    {
        lock (_gate) return ReferenceEquals(_active, connection);
    }

    public void CloseActive(int status, string reason)
    {
        BoardConnection? active;
        lock (_gate) active = _active;
        active?.Close(status, reason);
    }

    public void Post(string json)
    {
        BoardConnection? active;
        lock (_gate) active = _active;
        active?.Send(json);
    }

    public void SetTitle(string title) => Post(Bridge.Envelope(Push.Title, new TitlePayload(title)));
    public void CopyText(string text) => Post(Bridge.Envelope(Push.Clipboard, new ClipboardPayload(text)));
    public string? PickFolder(string? initialDirectory) => null;
    public string? PickSaveFile(string suggestedName) => null;
    public void SetZoom(double factor) { }
    public void OpenDocs(string theme) { }
}

/// <summary>
/// One tab's WebSocket. A socket takes one send at a time, and the host posts from
/// any thread, so sends queue here and a single loop writes them out in order; the
/// close travels the same queue, after whatever was already on its way.
/// </summary>
internal sealed class BoardConnection
{
    private readonly WebSocket _socket;
    private readonly Channel<string> _outgoing = Channel.CreateUnbounded<string>(new UnboundedChannelOptions { SingleReader = true });
    private int _closeStatus = (int)WebSocketCloseStatus.NormalClosure;
    private string _closeReason = "";

    public BoardConnection(WebSocket socket) => _socket = socket;

    public void Send(string json) => _outgoing.Writer.TryWrite(json);

    /// <summary>Send what is queued, then close with this status.</summary>
    public void Close(int status, string reason)
    {
        _closeStatus = status;
        _closeReason = reason;
        _outgoing.Writer.TryComplete();
    }

    /// <summary>No more to send; close normally once the queue is out.</summary>
    public void Complete() => _outgoing.Writer.TryComplete();

    public async Task RunSendLoopAsync()
    {
        try
        {
            await foreach (var json in _outgoing.Reader.ReadAllAsync())
                await _socket.SendAsync(Encoding.UTF8.GetBytes(json), WebSocketMessageType.Text, endOfMessage: true, CancellationToken.None);
            if (_socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
                await _socket.CloseOutputAsync((WebSocketCloseStatus)_closeStatus, _closeReason, CancellationToken.None);
        }
        catch (Exception ex) when (ex is WebSocketException or ObjectDisposedException or InvalidOperationException or IOException)
        {
            // The tab is gone; there is no one left to tell.
        }
    }

    /// <summary>Hand each text message to <paramref name="onMessage"/> until the tab
    /// closes, the handler says stop, or a message runs past <paramref name="maxBytes"/>
    /// (which closes the socket: the board never sends one that big).</summary>
    public async Task ReceiveAsync(Func<string, bool> onMessage, long maxBytes, CancellationToken cancellationToken)
    {
        var buffer = new byte[64 * 1024];
        using var message = new MemoryStream();
        while (_socket.State == WebSocketState.Open)
        {
            var r = await _socket.ReceiveAsync(buffer.AsMemory(), cancellationToken);
            if (r.MessageType == WebSocketMessageType.Close)
            {
                Complete();
                return;
            }
            message.Write(buffer, 0, r.Count);
            if (message.Length > maxBytes)
            {
                Close((int)WebSocketCloseStatus.MessageTooBig, "message too big");
                return;
            }
            if (!r.EndOfMessage) continue;
            if (r.MessageType == WebSocketMessageType.Text &&
                !onMessage(Encoding.UTF8.GetString(message.GetBuffer(), 0, (int)message.Length)))
                return;
            message.SetLength(0);
        }
    }
}
