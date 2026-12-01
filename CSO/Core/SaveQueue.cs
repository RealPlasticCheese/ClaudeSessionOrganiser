namespace SessionOrganiser;

/// <summary>
/// One writer for the store, off the UI thread. The board sends the whole store
/// on every change, and a keystroke's worth of edits can arrive faster than the
/// disk turns a 900 KB file over (write, atomic replace, snapshot copy), so
/// saves are queued: the latest state wins — a burst of five edits is one write
/// — and a single background task drains the queue. Serialising happens on the
/// caller's thread, which owns the store object; only the bytes travel, so the
/// UI thread can go on editing while the disk catches up. Outcomes are reported
/// through <see cref="Completed"/> on a pool thread; the host marshals them.
/// <see cref="FlushAsync"/> waits for everything queued so far to land, which is
/// what the close handshake needs.
/// </summary>
public sealed class SaveQueue
{
    private readonly Store _store;
    private readonly Lock _gate = new();
    private string? _pending;                     // the latest JSON not yet written
    private bool _draining;
    private TaskCompletionSource<bool>? _idle;    // completes when the current drain runs dry
    private int _written, _coalesced;
    private volatile bool _lastWriteOk = true;

    public SaveQueue(Store store) => _store = store;

    /// <summary>After each write attempt, on a pool thread: whether it landed and,
    /// if not, why. The same failure repeats on every attempt until it is fixed.</summary>
    public event Action<bool, string?>? Completed;

    /// <summary>Writes that reached the disk.</summary>
    public int Written => Volatile.Read(ref _written);

    /// <summary>States that were replaced by a newer one before they were written.</summary>
    public int Coalesced => Volatile.Read(ref _coalesced);

    /// <summary>Whether the most recent write succeeded (true before any write).</summary>
    public bool LastWriteOk => _lastWriteOk;

    /// <summary>Queue the store as it is now and return at once.</summary>
    public void Enqueue(OrganiserStore store)
    {
        var json = _store.Serialize(store);
        lock (_gate)
        {
            if (_pending is not null) _coalesced++;
            _pending = json;
            if (!_draining)
            {
                _draining = true;
                _idle = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                _ = Task.Run(Drain);
            }
        }
    }

    /// <summary>A task that completes once everything queued before the call has
    /// been written or has failed. Already complete when nothing is queued.</summary>
    public Task FlushAsync()
    {
        lock (_gate)
            return _draining ? _idle!.Task : Task.CompletedTask;
    }

    private void Drain()
    {
        while (true)
        {
            string json;
            TaskCompletionSource<bool> idle;
            lock (_gate)
            {
                if (_pending is null)
                {
                    // Decided under the lock, so an Enqueue racing this exit either
                    // sees the drain still running and leaves its state for the loop
                    // above, or sees it stopped and starts another.
                    _draining = false;
                    _idle!.TrySetResult(true);
                    return;
                }
                json = _pending;
                _pending = null;
                idle = _idle!;
            }

            var ok = _store.SaveJson(json, out var error);
            if (ok) Interlocked.Increment(ref _written);
            _lastWriteOk = ok;
            try { Completed?.Invoke(ok, error); }
            catch (Exception ex) { Log.Warn("SaveQueue.Completed", ex); }
            _ = idle;
        }
    }
}
