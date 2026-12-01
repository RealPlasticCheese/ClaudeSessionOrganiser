using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;

namespace SessionOrganiser;

/// <summary>
/// Reads the Claude subscription usage windows — the same 5-hour and 7-day
/// numbers Claude Code's own usage panel shows — from api.anthropic.com,
/// authenticated with the OAuth access token Claude Code has already stored in
/// its config directory.
///
/// Strictly read-only. We never write the credentials file and never refresh
/// the token: Claude Code owns that file and refreshes it with a compare-and-swap,
/// so racing it would risk clobbering a live token. If the stored token has
/// expired the request simply fails and we report "unavailable" until Claude
/// Code refreshes it on its next run.
/// </summary>
public static class ClaudeUsage
{
    private const string UsageUrl = "https://api.anthropic.com/api/oauth/usage";

    // Required alongside the OAuth bearer token; matches what Claude Code sends.
    private const string OAuthBeta = "oauth-2025-04-20";

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };

    /// <summary>
    /// One usage window. Percent is 0-100 (the API already reports it that way).
    /// ResetsAt is Unix epoch seconds — the API sends an ISO 8601 instant, which
    /// we normalise here so the UI can just do new Date(x * 1000) in local time.
    /// </summary>
    public sealed record UsageWindow(double Percent, long? ResetsAt);

    /// <summary>A window as the title bar shows it — <c>5h 84% (13:30)</c>, the
    /// 7-day one weekday-prefixed — or null when there is no figure. The reset is a
    /// wall-clock time rather than a countdown, so it doesn't shift between polls.</summary>
    public static string? UsagePart(string label, UsageWindow? w, bool withDay)
    {
        if (w is null) return null;
        var pct = (int)Math.Floor(Math.Clamp(w.Percent, 0, 100));
        var when = UsageClock(w.ResetsAt, withDay);
        return $"{label} {pct}%" + (when is null ? "" : $" ({when})");
    }

    /// <summary>An epoch-seconds reset instant as local <c>HH:mm</c>, with the
    /// weekday in front when asked; null for none.</summary>
    public static string? UsageClock(long? epochSeconds, bool withDay)
    {
        if (epochSeconds is null) return null;
        var local = DateTimeOffset.FromUnixTimeSeconds(epochSeconds.Value).ToLocalTime();
        var day = withDay ? local.ToString("ddd") + " " : "";
        return day + local.ToString("HH:mm");
    }

    /// <summary>
    /// A reading of the windows. Either named window may be null (the API omits
    /// windows it has no figure for). Raw is the response body exactly as it
    /// arrived — the title bar shows only the two headline windows, and the JSON
    /// viewer behind the toolbar's {} button shows everything else the response
    /// carries (per-model caps, the credit pool, unreleased codenames) without
    /// this reader having to track a key set that changes as models ship.
    /// Unavailable is non-null when the whole reading failed, and carries a short
    /// reason for the UI's tooltip.
    /// </summary>
    public sealed record UsageSnapshot(UsageWindow? FiveHour, UsageWindow? SevenDay,
        string? Raw, string? Unavailable);

    public static async Task<UsageSnapshot> FetchAsync()
    {
        var token = ReadAccessToken();
        if (token is null)
            return new UsageSnapshot(null, null, null, "No Claude sign-in found — usage is only available to Claude subscribers.");

        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, UsageUrl);
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            req.Headers.TryAddWithoutValidation("anthropic-beta", OAuthBeta);

            using var resp = await Http.SendAsync(req).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode)
            {
                // 401 is the ordinary case: the stored token expired and Claude
                // Code hasn't run since. It'll sort itself out on the next poll.
                var why = (int)resp.StatusCode == 401
                    ? "Claude sign-in has expired — run Claude Code once to refresh it."
                    : $"Usage request failed ({(int)resp.StatusCode}).";
                return new UsageSnapshot(null, null, null, why);
            }

            var body = await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
            return Parse(body);
        }
        catch (Exception ex)
        {
            return new UsageSnapshot(null, null, null, $"Could not read usage: {ex.Message}");
        }
    }

    /// <summary>The response body as a snapshot: the two headline windows, plus the
    /// body itself for the JSON viewer.</summary>
    internal static UsageSnapshot Parse(string body)
    {
        using var doc = JsonDocument.Parse(body);
        var root = doc.RootElement;

        // The top-level windows are being retired in favour of the newer limits[]
        // array: the server has started sending seven_day: null on accounts that
        // still have a weekly cap, and reports it only in the array. Read the old
        // key first (it is the richer one while it lasts) and fall back to the new.
        var five = ReadWindow(root, "five_hour") ?? ReadLimit(root, "session");
        var seven = ReadWindow(root, "seven_day") ?? ReadLimit(root, "weekly");
        return new UsageSnapshot(five, seven, body, null);
    }

    /// <summary>
    /// The matching row from the newer limits[] array. Only an account-wide row
    /// counts - one carrying a scope is a narrower cap (a single surface or model)
    /// and must not stand in for the headline figure.
    /// </summary>
    private static UsageWindow? ReadLimit(JsonElement root, string group)
    {
        if (!root.TryGetProperty("limits", out var limits) || limits.ValueKind != JsonValueKind.Array) return null;

        foreach (var row in limits.EnumerateArray())
        {
            if (row.ValueKind != JsonValueKind.Object) continue;
            if (!row.TryGetProperty("group", out var g) || g.ValueKind != JsonValueKind.String) continue;
            if (!string.Equals(g.GetString(), group, StringComparison.Ordinal)) continue;
            if (row.TryGetProperty("scope", out var scope) && scope.ValueKind == JsonValueKind.Object) continue;
            if (!row.TryGetProperty("percent", out var p) || p.ValueKind != JsonValueKind.Number) continue;

            return new UsageWindow(p.GetDouble(), ReadResetsAt(row));
        }
        return null;
    }

    /// <summary>
    /// Claude Code's config directory — CLAUDE_CONFIG_DIR when set, else ~/.claude.
    /// </summary>
    private static string CredentialsPath()
    {
        var dir = Environment.GetEnvironmentVariable("CLAUDE_CONFIG_DIR");
        if (string.IsNullOrWhiteSpace(dir))
            dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".claude");
        return Path.Combine(dir, ".credentials.json");
    }

    private static string? ReadAccessToken()
    {
        try
        {
            var path = CredentialsPath();
            if (!File.Exists(path)) return null;

            using var doc = JsonDocument.Parse(File.ReadAllText(path));
            if (!doc.RootElement.TryGetProperty("claudeAiOauth", out var oauth)) return null;
            if (!oauth.TryGetProperty("accessToken", out var tok)) return null;

            var value = tok.GetString();
            return string.IsNullOrWhiteSpace(value) ? null : value;
        }
        catch (Exception ex)
        {
            Log.Warn("ClaudeUsage.ReadAccessToken", ex);
            // Unreadable or mid-write (Claude Code rewrites this on refresh) —
            // treat as "no token" and try again on the next poll.
            return null;
        }
    }

    /// <summary>
    /// Reads one window. The API nulls out whole windows that don't apply to the
    /// account, and a present window can still carry a null utilization — both
    /// mean "no figure", not "zero", so we return null and the UI omits it.
    /// </summary>
    private static UsageWindow? ReadWindow(JsonElement root, string name)
    {
        if (!root.TryGetProperty(name, out var w) || w.ValueKind != JsonValueKind.Object) return null;
        if (!w.TryGetProperty("utilization", out var u) || u.ValueKind != JsonValueKind.Number) return null;

        return new UsageWindow(u.GetDouble(), ReadResetsAt(w));
    }

    /// <summary>
    /// resets_at is an ISO 8601 instant (e.g. "2026-08-25T09:29:59.8+00:00").
    /// We also accept a bare number in case the shape ever changes back.
    /// </summary>
    private static long? ReadResetsAt(JsonElement window)
    {
        if (!window.TryGetProperty("resets_at", out var r)) return null;

        if (r.ValueKind == JsonValueKind.Number) return r.GetInt64();

        if (r.ValueKind == JsonValueKind.String
            && DateTimeOffset.TryParse(r.GetString(), out var when))
            return when.ToUnixTimeSeconds();

        return null;
    }
}
