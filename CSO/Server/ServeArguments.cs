namespace SessionOrganiser;

/// <summary>
/// The command line that asks for the board to be served to a browser instead of
/// shown in a window: <c>--serve [--port N] [--no-browser]</c>.
/// </summary>
public sealed record ServeArguments(int Port, bool OpenBrowser)
{
    /// <summary>The serve request in <paramref name="args"/>, or null when there
    /// isn't one (the desktop app as usual). <paramref name="error"/> says what was
    /// wrong with a request that can't be honoured — and then the result is null too.</summary>
    public static ServeArguments? Parse(IReadOnlyList<string> args, out string? error)
    {
        error = null;
        if (!args.Contains("--serve", StringComparer.OrdinalIgnoreCase)) return null;

        var port = BoardServer.DefaultPort;
        for (var i = 0; i < args.Count; i++)
        {
            if (!string.Equals(args[i], "--port", StringComparison.OrdinalIgnoreCase)) continue;
            if (i + 1 >= args.Count || !int.TryParse(args[i + 1], out port) || port is < 0 or > 65535)
            {
                error = "--port wants a number from 1 to 65535 (or 0 for any free port).";
                return null;
            }
        }
        return new ServeArguments(port, !args.Contains("--no-browser", StringComparer.OrdinalIgnoreCase));
    }
}
