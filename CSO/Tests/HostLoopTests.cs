namespace SessionOrganiser.Tests;

/// <summary>H01: the web host's stand-in for the WPF dispatcher — one thread, work
/// in order, awaits that come back to it — and the debouncer that replaced the
/// window's DispatcherTimers.</summary>
public class HostLoopTests
{
    /// <summary>Cancelled when the run is, so a waiting test stops promptly.</summary>
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Posted_work_runs_in_order_on_one_thread()
    {
        using var loop = new HostLoopThread();
        var seen = new List<(int N, int Thread)>();
        for (var i = 0; i < 50; i++)
        {
            var n = i;
            loop.Post(() => seen.Add((n, Environment.CurrentManagedThreadId)));
        }
        await loop.InvokeAsync(() => { });

        Assert.Equal(Enumerable.Range(0, 50), seen.Select(s => s.N));
        Assert.Single(seen.Select(s => s.Thread).Distinct());
        Assert.NotEqual(Environment.CurrentManagedThreadId, seen[0].Thread);
    }

    [Fact]
    public async Task An_await_begun_on_the_loop_resumes_on_it()
    {
        using var loop = new HostLoopThread();
        var (before, after, pool) = await loop.InvokeAsync(async () =>
        {
            var b = Environment.CurrentManagedThreadId;
            var p = await Task.Run(() => Environment.CurrentManagedThreadId);
            return (b, Environment.CurrentManagedThreadId, p);
        }).Unwrap();

        Assert.Equal(before, after);
        Assert.NotEqual(before, pool);
    }

    [Fact]
    public async Task InvokeAsync_of_a_task_completes_when_that_task_does()
    {
        using var loop = new HostLoopThread();
        var steps = new List<string>();
        await loop.InvokeAsync(async () =>
        {
            steps.Add("start");
            await Task.Delay(30);
            steps.Add("end");
        });
        Assert.Equal(new[] { "start", "end" }, steps);
    }

    [Fact]
    public async Task Work_that_throws_is_logged_and_the_loop_carries_on()
    {
        using var loop = new HostLoopThread();
        loop.Post(() => throw new InvalidOperationException("boom"));
        Assert.Equal(42, await loop.InvokeAsync(() => 42));
        await Assert.ThrowsAsync<InvalidOperationException>(() => loop.InvokeAsync<int>(() => throw new InvalidOperationException("passed back")));
    }

    [Fact]
    public async Task A_burst_of_triggers_runs_the_action_once_after_the_quiet()
    {
        using var loop = new HostLoopThread();
        var runs = 0;
        var thread = 0;
        using var d = new Debouncer(loop, TimeSpan.FromMilliseconds(80), () => { runs++; thread = Environment.CurrentManagedThreadId; });
        var loopThread = await loop.InvokeAsync(() => Environment.CurrentManagedThreadId);

        for (var i = 0; i < 10; i++) { d.Trigger(); await Task.Delay(10, Ct); }
        Assert.Equal(0, await loop.InvokeAsync(() => runs));   // still inside the burst
        await Task.Delay(300, Ct);

        Assert.Equal(1, await loop.InvokeAsync(() => runs));
        Assert.Equal(loopThread, thread);
    }

    [Fact]
    public async Task Bursts_apart_run_apart()
    {
        using var loop = new HostLoopThread();
        var runs = 0;
        using var d = new Debouncer(loop, TimeSpan.FromMilliseconds(40), () => runs++);
        d.Trigger();
        await Task.Delay(250, Ct);
        d.Trigger();
        await Task.Delay(250, Ct);
        Assert.Equal(2, await loop.InvokeAsync(() => runs));
    }

    [Fact]
    public async Task A_disposed_debouncer_never_runs()
    {
        using var loop = new HostLoopThread();
        var runs = 0;
        var d = new Debouncer(loop, TimeSpan.FromMilliseconds(40), () => runs++);
        d.Trigger();
        d.Dispose();
        d.Trigger();
        await Task.Delay(200, Ct);
        Assert.Equal(0, await loop.InvokeAsync(() => runs));
    }
}
