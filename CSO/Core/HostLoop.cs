using System.Collections.Concurrent;
using System.Runtime.ExceptionServices;

namespace SessionOrganiser;

/// <summary>
/// The thread that owns the store. Everything that reads or writes the host's
/// state — a message from the board, a watcher tick, a timer, the continuation of
/// a read that ran on the pool — runs there, one thing at a time, so none of it
/// needs a lock. In the desktop app it is the window's WPF dispatcher; the web host
/// has no window, so it runs a <see cref="HostLoopThread"/> instead. Either way an
/// <c>await</c> that starts on the owning thread comes back to it.
/// </summary>
public interface IHostLoop
{
    /// <summary>Queue <paramref name="action"/> to run on the owning thread and
    /// return at once. Safe from any thread.</summary>
    void Post(Action action);
}

/// <summary>
/// A dedicated thread that runs posted work in order, with a
/// <see cref="SynchronizationContext"/> of its own installed so an <c>await</c>
/// begun on it resumes on it — the promise the WPF dispatcher makes, which is what
/// lets <see cref="BoardHost"/> run unchanged under either host. A posted action
/// that throws (an <c>async void</c> handler's exception arrives the same way) is
/// logged, and the loop carries on.
/// </summary>
public sealed class HostLoopThread : IHostLoop, IDisposable
{
    private readonly BlockingCollection<(SendOrPostCallback Callback, object? State)> _queue = new();
    private readonly Thread _thread;

    public HostLoopThread(string name = "HostLoop")
    {
        var context = new LoopContext(this);
        _thread = new Thread(() => Run(context)) { IsBackground = true, Name = name };
        _thread.Start();
    }

    /// <summary>Whether the caller is on the loop's own thread.</summary>
    public bool IsCurrent => Thread.CurrentThread == _thread;

    public void Post(Action action) => Enqueue(_ => action(), null);

    /// <summary>Run <paramref name="action"/> on the loop; the task completes when it has.</summary>
    public Task InvokeAsync(Action action) => InvokeAsync(() => { action(); return true; });

    /// <summary>Run <paramref name="func"/> on the loop and hand back its result.</summary>
    public Task<T> InvokeAsync<T>(Func<T> func)
    {
        var done = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        Enqueue(_ =>
        {
            try { done.TrySetResult(func()); }
            catch (Exception ex) { done.TrySetException(ex); }
        }, null);
        return done.Task;
    }

    /// <summary>Start <paramref name="func"/> on the loop; the task completes when the
    /// task it returns does, its awaits having come back to the loop.</summary>
    public Task InvokeAsync(Func<Task> func) => InvokeAsync<Task>(func).Unwrap();

    private void Enqueue(SendOrPostCallback callback, object? state)
    {
        try { _queue.Add((callback, state)); }
        catch (InvalidOperationException) { /* disposed: work posted after shutdown is dropped */ }
    }

    private void Run(SynchronizationContext context)
    {
        SynchronizationContext.SetSynchronizationContext(context);
        foreach (var (callback, state) in _queue.GetConsumingEnumerable())
        {
            try { callback(state); }
            catch (Exception ex) { Log.Warn("HostLoop", ex); }
        }
    }

    /// <summary>Stop taking work, let what is queued run, and wait (briefly) for the
    /// thread to finish it.</summary>
    public void Dispose()
    {
        _queue.CompleteAdding();
        if (!IsCurrent) _thread.Join(TimeSpan.FromSeconds(10));
    }

    private sealed class LoopContext : SynchronizationContext
    {
        private readonly HostLoopThread _loop;

        public LoopContext(HostLoopThread loop) => _loop = loop;

        public override void Post(SendOrPostCallback d, object? state) => _loop.Enqueue(d, state);

        public override void Send(SendOrPostCallback d, object? state)
        {
            if (_loop.IsCurrent) { d(state); return; }
            using var done = new ManualResetEventSlim();
            Exception? error = null;
            _loop.Enqueue(_ =>
            {
                try { d(state); }
                catch (Exception ex) { error = ex; }
                finally { done.Set(); }
            }, null);
            done.Wait();
            if (error is not null) ExceptionDispatchInfo.Throw(error);
        }

        public override SynchronizationContext CreateCopy() => this;
    }
}

/// <summary>
/// Runs an action on the host loop once things have gone quiet: every
/// <see cref="Trigger"/> restarts the wait, so a burst of events becomes one call
/// made <c>delay</c> after the last of them. It stands in for the DispatcherTimer
/// the window used to stop and restart on each event, and keeps its rule that the
/// action runs on the thread that owns the store.
/// </summary>
public sealed class Debouncer : IDisposable
{
    private readonly IHostLoop _loop;
    private readonly TimeSpan _delay;
    private readonly Action _action;
    private readonly ITimer _timer;
    private int _generation;
    private volatile bool _disposed;

    public Debouncer(IHostLoop loop, TimeSpan delay, Action action, TimeProvider? clock = null)
    {
        _loop = loop;
        _delay = delay;
        _action = action;
        _timer = (clock ?? TimeProvider.System).CreateTimer(_ => Fire(), null, Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
    }

    /// <summary>Start, or restart, the wait. Safe from any thread.</summary>
    public void Trigger()
    {
        if (_disposed) return;
        // Restart first, then move the generation on: a fire already on its way
        // carries the old generation and stands down, and the restarted timer
        // makes the call for the burst this trigger belongs to.
        try { _timer.Change(_delay, Timeout.InfiniteTimeSpan); }
        catch (ObjectDisposedException) { return; }   // disposed between the check and here: a watcher event racing shutdown
        Interlocked.Increment(ref _generation);
    }

    private void Fire()
    {
        var due = Volatile.Read(ref _generation);
        _loop.Post(() =>
        {
            if (_disposed || due != Volatile.Read(ref _generation)) return;
            _action();
        });
    }

    public void Dispose()
    {
        _disposed = true;
        _timer.Dispose();
    }
}
