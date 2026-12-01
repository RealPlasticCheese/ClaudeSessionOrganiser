using System.Net.WebSockets;
using System.Text;

namespace SessionOrganiser.Tests;

/// <summary>
/// W02: the web shell's hold on the board, without a server. One tab at a time: the
/// newest wins and the one it replaced is closed as superseded, messages go to the
/// holder only, and a replaced tab leaving unseats no one — taken in turn, and from
/// many threads at once. Each tab's socket writes its frames to memory.
/// </summary>
public class WebBoardShellTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private sealed class Tab
    {
        private readonly MemoryStream _wire = new();

        public Tab()
        {
            var socket = WebSocket.CreateFromStream(_wire, new WebSocketCreationOptions { IsServer = true, KeepAliveInterval = TimeSpan.Zero });
            Connection = new BoardConnection(socket);
            Sending = Connection.RunSendLoopAsync();
        }

        public BoardConnection Connection { get; }

        /// <summary>The send loop: it finishes once the tab has been closed.</summary>
        public Task Sending { get; }

        /// <summary>What was sent, once <see cref="Sending"/> has finished. A server's
        /// frames are unmasked, and nothing here runs past a 16-bit length.</summary>
        public List<(int Opcode, byte[] Payload)> Frames()
        {
            var bytes = _wire.ToArray();
            var frames = new List<(int, byte[])>();
            for (var i = 0; i < bytes.Length;)
            {
                var opcode = bytes[i] & 0x0F;
                var length = bytes[i + 1] & 0x7F;
                i += 2;
                if (length == 126) { length = bytes[i] << 8 | bytes[i + 1]; i += 2; }
                frames.Add((opcode, bytes[i..(i + length)]));
                i += length;
            }
            return frames;
        }

        public List<string> Texts() => Frames().Where(f => f.Opcode == 0x1).Select(f => Encoding.UTF8.GetString(f.Payload)).ToList();

        /// <summary>The status of the close frame, which must be the last one sent.</summary>
        public int CloseStatus()
        {
            var last = Frames()[^1];
            Assert.Equal(0x8, last.Opcode);
            return last.Payload[0] << 8 | last.Payload[1];
        }

        public async Task Finish()
        {
            Connection.Complete();
            await Sending.WaitAsync(TimeSpan.FromSeconds(5), Ct);
        }
    }

    [Fact]
    public async Task The_newest_tab_holds_the_board_and_the_one_it_replaced_is_closed_as_superseded()
    {
        var shell = new WebBoardShell();
        var first = new Tab();
        var second = new Tab();
        Assert.False(shell.HasClient);

        shell.Attach(first.Connection);
        Assert.True(shell.IsActive(first.Connection));
        shell.Attach(second.Connection);

        await first.Sending.WaitAsync(TimeSpan.FromSeconds(5), Ct);
        Assert.Equal(BoardServer.SupersededStatus, first.CloseStatus());
        Assert.False(shell.IsActive(first.Connection));
        Assert.True(shell.IsActive(second.Connection));
        Assert.False(second.Sending.IsCompleted);
        await second.Finish();
    }

    [Fact]
    public async Task Messages_go_to_the_holder_only_and_a_replaced_tab_leaving_unseats_no_one()
    {
        var shell = new WebBoardShell();
        var first = new Tab();
        var second = new Tab();
        shell.Attach(first.Connection);
        shell.Post("one");
        shell.Attach(second.Connection);
        shell.Post("two");

        shell.Detach(first.Connection);
        Assert.True(shell.HasClient);
        Assert.True(shell.IsActive(second.Connection));
        shell.Post("three");

        shell.Detach(second.Connection);
        Assert.False(shell.HasClient);
        shell.Post("nobody");                             // no holder: dropped
        shell.CloseActive(4000, "nobody to close");       // likewise

        await first.Sending.WaitAsync(TimeSpan.FromSeconds(5), Ct);
        await second.Finish();
        Assert.Equal(new[] { "one" }, first.Texts());
        Assert.Equal(new[] { "two", "three" }, second.Texts());
    }

    [Fact]
    public async Task CloseActive_closes_the_holder_with_the_status_given()
    {
        var shell = new WebBoardShell();
        var tab = new Tab();
        shell.Attach(tab.Connection);
        shell.Post("last words");
        shell.CloseActive((int)WebSocketCloseStatus.EndpointUnavailable, "stopping");

        await tab.Sending.WaitAsync(TimeSpan.FromSeconds(5), Ct);
        Assert.Equal(new[] { "last words" }, tab.Texts());
        Assert.Equal((int)WebSocketCloseStatus.EndpointUnavailable, tab.CloseStatus());
    }

    /// <summary>The hand-over is one step under the lock, so however the attaches
    /// interleave they form a single line: one tab is left holding the board, and
    /// every other is replaced exactly once.</summary>
    [Fact]
    public async Task Tabs_attaching_from_many_threads_at_once_leave_one_holder_and_close_every_other_once()
    {
        var shell = new WebBoardShell();
        var tabs = Enumerable.Range(0, 32).Select(_ => new Tab()).ToArray();

        await Task.WhenAll(tabs.Select(t => Task.Run(() => shell.Attach(t.Connection), Ct)));

        var holder = Assert.Single(tabs, t => shell.IsActive(t.Connection));
        var replaced = tabs.Where(t => t != holder).ToList();
        await Task.WhenAll(replaced.Select(t => t.Sending)).WaitAsync(TimeSpan.FromSeconds(10), Ct);
        Assert.All(replaced, t =>
        {
            Assert.Single(t.Frames());
            Assert.Equal(BoardServer.SupersededStatus, t.CloseStatus());
        });
        Assert.False(holder.Sending.IsCompleted);

        await Task.WhenAll(replaced.Select(t => Task.Run(() => shell.Detach(t.Connection), Ct)));
        Assert.True(shell.IsActive(holder.Connection));
        shell.Detach(holder.Connection);
        Assert.False(shell.HasClient);
        await holder.Finish();
    }
}
