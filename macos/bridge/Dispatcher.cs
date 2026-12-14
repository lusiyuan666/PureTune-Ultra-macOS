using System.Collections.Concurrent;

namespace PureTune.Mac;

// Keep the shared queue and all asynchronous continuations on one owner thread.
// The stdin reader and native audio callbacks only enqueue work here.
internal sealed class Dispatcher : SynchronizationContext
{
    private readonly BlockingCollection<Action> jobs = new();
    private readonly int thread = Environment.CurrentManagedThreadId;
    public static Dispatcher CurrentDispatcher => (Dispatcher)Current!;
    public override void Post(SendOrPostCallback d, object? state) => BeginInvoke(() => d(state));
    public void BeginInvoke(Action action)
    {
        try { jobs.Add(action); }
        catch (InvalidOperationException) when (jobs.IsAddingCompleted) { }
    }
    public void VerifyAccess()
    {
        if (Environment.CurrentManagedThreadId != thread) throw new InvalidOperationException("Not on player thread");
    }
    public void Run()
    {
        foreach (var job in jobs.GetConsumingEnumerable()) job();
    }
    public void Finish() => jobs.CompleteAdding();
}

internal enum DispatcherPriority { Input }
internal sealed class DispatcherTimer
{
    private readonly Timer timer;
    private TimeSpan interval;
    private bool active;
    private int pending;
    public event EventHandler? Tick;
    public DispatcherTimer(DispatcherPriority priority, Dispatcher dispatcher)
    {
        timer = new Timer(_ =>
        {
            if (Interlocked.Exchange(ref pending, 1) == 0)
                dispatcher.BeginInvoke(() =>
                {
                    Interlocked.Exchange(ref pending, 0);
                    if (active) Tick?.Invoke(this, EventArgs.Empty);
                });
        });
    }
    public TimeSpan Interval
    {
        get => interval;
        set { interval = value; if (active) Start(); }
    }
    public void Start() { active = true; timer.Change(interval, interval); }
    public void Stop() { active = false; timer.Change(-1, -1); }
}
