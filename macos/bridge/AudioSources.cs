using CloudLitePlayer.Models;
using CloudLitePlayer.Services;

internal sealed partial class Core
{
    bool smartSource = true;
    int sourceVersion;
    bool warnedQQ;
    void InvalidateSources()
    {
        sourceVersion++;
        preloaded = null;
        player.InvalidatePreload();
        warnedQQ = false;
        sharedLyrics = null;
        chorusLookup?.Cancel();
    }

    async Task<(string? Url, string Label, string? Error)> Provider(TrackItem t, CancellationToken ct)
    {
        var quality = preference[(int)t.Source];
        if (t.Source == MusicSource.QQ)
        {
            var (url, actual, error) = await qq.GetSongUrlAsync(t.ExternalId, quality, t.MediaMid, ct);
            if (!warnedQQ && qq.NeedsLogin)
            {
                warnedQQ = true;
                Event("loginExpired", 1);
            }
            return (url != null && PlaybackPreparation.IsQqCdnUrl(url) ? url : null,
                actual?.ToBadgeText(t.Source) ?? "QQ 音乐", error);
        }
        var (address, level, _) = await net.GetSongUrlAsync(t.Id, quality, ct);
        return (address, AudioQualityExtensions.FromApiLevel(level)?.ToBadgeText() ?? "网易云音乐", null);
    }
    async Task<(string Url, bool File, string Label, ListenTarget? Listener)> ResolveOnline(TrackItem t, CancellationToken ct, bool match)
    {
        int stamp = sourceVersion;
        var listener = Capture(t);
        var (url, label, error) = await Provider(t, ct);
        ct.ThrowIfCancellationRequested();
        if (!string.IsNullOrEmpty(url) && stamp == sourceVersion) return (url, false, label, listener);
        if (smartSource && match && stamp == sourceVersion && t.DurationMs > 0 && !string.IsNullOrWhiteSpace(t.Name))
        {
            try
            {
                string query = $"{t.Name} {t.PrimaryArtistName}".Trim();
                var candidates = t.Source == MusicSource.QQ ? await net.SearchSongsAsync(query, 12, ct)
                    : await qq.SearchSongsAsync(query, 12, ct);
                foreach (var alt in RecordingMatcher.Rank(t, candidates))
                {
                    ct.ThrowIfCancellationRequested();
                    if (!smartSource || stamp != sourceVersion) break;
                    var alternate = Capture(alt);
                    var candidate = await Provider(alt, ct);
                    if (smartSource && stamp == sourceVersion && !string.IsNullOrWhiteSpace(candidate.Url))
                        return (candidate.Url, false, (alt.Source == MusicSource.QQ ? "QQ 音乐" : "网易云音乐") +
                            " · 补全 · " + candidate.Label, alternate);
                }
            }
            catch (Exception) when (!ct.IsCancellationRequested) { /* Retain the original failure. */ }
        }
        ct.ThrowIfCancellationRequested();
        if (stamp != sourceVersion) throw new UserError("音源设置或账号已变化，请重新播放");
        throw new UserError(error ?? "暂无可用音源，请检查登录状态和播放权限");
    }

    // The lyric page and the estimator share one request. Keep at most the current track.
    (string Key, Task<List<LyricLine>> Task)? sharedLyrics;
    Task<List<LyricLine>> SharedLyrics(TrackItem t)
    {
        if (sharedLyrics is { } current && current.Key == Key(t) && !current.Task.IsFaulted &&
            !current.Task.IsCanceled && (!current.Task.IsCompletedSuccessfully || current.Task.Result.Count > 0))
            return current.Task;
        var task = qq.GetLyricsAsync(t.ExternalId, -t.Id);
        sharedLyrics = (Key(t), task);
        return task;
    }
    CancellationTokenSource? chorusLookup;
    readonly Dictionary<(long, long), long> references = [];
    async Task<object?> Chorus(string key)
    {
        chorusLookup?.Cancel();
        chorusLookup?.Dispose();
        chorusLookup = null;
        if (key.Length == 0) return null;
        var track = SongFor(key);
        if (track.IsLocal || track.Id == 0 || track.DurationMs <= 0) return null;
        chorusLookup = new CancellationTokenSource(TimeSpan.FromSeconds(12));
        var ct = chorusLookup.Token;
        object? Marker(long ms, string reason) =>
            !ct.IsCancellationRequested && ChorusLocator.InRange(ms, track.DurationMs)
                ? new { start = ms / 1000d, reason } : null;
        try
        {
            if (track.Source == MusicSource.Netease)
            {
                var stamp = await net.GetSongChorusAsync(track.Id, ct);
                return stamp == null ? null : Marker(stamp.Value.StartMs, "网易云音乐");
            }
            var cacheKey = (track.Id, track.DurationMs);
            if (references.TryGetValue(cacheKey, out var cached)) return Marker(cached, "同录音参考");
            await Task.Delay(350, ct);
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(3000);
                var token = timeout.Token;
                var found = await net.SearchSongsAsync($"{track.Name} {track.PrimaryArtistName}".Trim(), 12, token);
                token.ThrowIfCancellationRequested();
                var same = RecordingMatcher.Rank(track, found)
                    .FirstOrDefault(t => t.Id > 0 && Math.Abs(t.DurationMs - track.DurationMs) <= 1500);
                if (same != null && await net.GetSongChorusAsync(same.Id, token) is { } reference &&
                    !token.IsCancellationRequested && Marker(reference.StartMs, "同录音参考") is { } marker)
                {
                    if (references.Count >= 128) references.Clear();
                    references[cacheKey] = reference.StartMs;
                    return marker;
                }
            }
            catch (Exception) when (!ct.IsCancellationRequested) { /* Estimate from timed lyrics below. */ }
            ct.ThrowIfCancellationRequested();
            var lines = await SharedLyrics(track).WaitAsync(ct);
            var estimate = await Task.Run(() => ChorusLocator.Estimate(lines, track.DurationMs), ct);
            return estimate is long start ? Marker(start, "歌词估算") : null;
        }
        catch (Exception) { return null; }
    }
}
