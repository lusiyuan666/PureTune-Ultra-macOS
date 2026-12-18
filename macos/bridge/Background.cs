internal sealed partial class Core
{
    bool background, saver = true;
    long lastCollection, heapBaseline, commitBaseline, lastCheckpoint;

    // Checkpoint without reserializing a potentially very large queue.
    readonly string checkpointPath = Path.Combine(CloudLitePlayer.Services.AppPaths.DataDirectory, "progress.json");
    record Progress(string? Key, double Seconds, long QueueWrite);
    void Checkpoint(double seconds)
    {
        try
        {
            var progress = new Progress(CurrentKey(player.CurrentTrack), seconds, File.GetLastWriteTimeUtc(path).Ticks);
            File.WriteAllText(checkpointPath + ".tmp", System.Text.Json.JsonSerializer.Serialize(progress));
            File.Move(checkpointPath + ".tmp", checkpointPath, true);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
    double RestoreProgress(Snapshot saved)
    {
        try
        {
            if (File.Exists(checkpointPath) && System.Text.Json.JsonSerializer.Deserialize<Progress>(
                File.ReadAllText(checkpointPath)) is { } p && p.Key == saved.Current &&
                p.QueueWrite == File.GetLastWriteTimeUtc(path).Ticks && p.Seconds >= 0) return p.Seconds;
        }
        catch (Exception e) when(e is IOException or UnauthorizedAccessException or System.Text.Json.JsonException) { }
        return saved.Position;
    }

    // Called on the dispatcher. The delayed callback in main is cancelled on
    // restore, and the core checks its own budget again before any collection.
    int TrimBackground()
    {
        if (!background || !saver) return 0;
        const int interval = 30000, MiB = 1024 * 1024;
        long elapsed = Environment.TickCount64 - lastCollection;
        if (lastCollection != 0 && elapsed < interval) return (int)Math.Max(1000, interval-elapsed);
        var heap = GC.GetTotalMemory(false);
        var committed = GC.GetGCMemoryInfo().TotalCommittedBytes;
        if ((heap < heapBaseline + 12*MiB && committed < commitBaseline + 12*MiB) ||
            (heap < 28*MiB && committed < 24*MiB)) return interval;
        if (player.ExclusiveActive) return interval;
        if (resolving || player.IsFadingOut || switchingOutput) return 5000;
        if (player.IsPlaying && (!player.IsCurrentTrackLoaded || Position < 2 ||
            player.Duration.TotalSeconds - Position <= Math.Max(3, player.CrossfadeSeconds+1))) return 5000;

        // Never force a compacting pause in the CoreAudio playback path.
        if (player.IsPlaying)
            GC.Collect(GC.MaxGeneration, GCCollectionMode.Optimized, blocking:false, compacting:false);
        else
            GC.Collect(GC.MaxGeneration, GCCollectionMode.Aggressive, blocking:true, compacting:true);
        lastCollection = Environment.TickCount64;
        heapBaseline = GC.GetTotalMemory(false);
        commitBaseline = GC.GetGCMemoryInfo().TotalCommittedBytes;
        return interval;
    }
}
