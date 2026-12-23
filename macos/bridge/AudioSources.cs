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
        CancelAdvance();
        qualityLookup?.Cancel();
        preloaded = null;
        player.InvalidatePreload();
        warnedQQ = false;
        sharedLyrics = null;
        chorusLookup?.Cancel();
    }

    sealed record ProviderResult(string? Url, AudioQuality? Quality, string? Error = null, string? Note = null);
    async Task<ProviderResult> Provider(TrackItem t, CancellationToken ct, bool refresh)
    {
        var quality = preference[(int)t.Source];
        if (t.Source == MusicSource.QQ)
        {
            var stream = await qq.ResolveAudioAsync(t.ExternalId, quality, t.MediaMid, ct, refresh);
            if (!warnedQQ && qq.NeedsLogin)
            {
                warnedQQ = true;
                Event("loginExpired", 1);
            }
            return new(stream.Url != null && PlaybackPreparation.IsQqCdnUrl(stream.Url) ? stream.Url : null,
                stream.ActualQuality, stream.Error, stream.QualityNote);
        }
        long account = net.CurrentUser.UserId;
        var session = net.SessionRevision;
        if (t.CloudSongId > 0 && (t.CloudOwnerId <= 0 || t.CloudOwnerId != account))
            throw new UserError("请使用此云盘歌曲所属的网易云账号");
        if (t.CloudSongId == 0 && t.Fee == 1 && FreeAccount) refresh = true;
        foreach (long id in t.CloudSongId > 0 && t.CloudSongId != t.Id ? new[] { t.CloudSongId, t.Id } : new[] { t.Id })
        {
            ct.ThrowIfCancellationRequested();
            var (url, level, _) = refresh ? await net.RefreshSongUrlAsync(id, quality, ct) : await net.GetSongUrlAsync(id, quality, ct);
            if (session != net.SessionRevision || t.CloudSongId > 0 && net.CurrentUser.UserId != account)
                throw new UserError("网易云账号已变化，请重新播放");
            if (!string.IsNullOrEmpty(url)) return new(url, AudioQualityExtensions.FromApiLevel(level));
        }
        return new(null, null, "网易云未返回可播放的音源，请检查登录和歌曲权限");
    }

    static Media OnlineMedia(TrackItem t, ProviderResult result, ListenTarget? listener, bool alternate)
    {
        var label = result.Quality?.ToBadgeText(t.Source) ?? "音质未确认";
        if (alternate) label = (t.Source == MusicSource.QQ ? "QQ 音乐" : "网易云音乐") + " · 补全 · " + label;
        return new(result.Url!, false, label, listener, new(t.Source, result.Quality, label, result.Note, false));
    }

    async Task<Media> ResolveOnline(TrackItem t, CancellationToken ct, bool match, bool refresh = false)
    {
        if (t.OfflineOnly) throw new UserError("此离线记录已不可用，请从原歌单播放");
        int stamp = sourceVersion;
        var listener = Capture(t);
        ProviderResult original;
        try { original = await Provider(t, ct, refresh); }
        catch (Exception e) when (NeteaseApiClient.LoginFailure(e))
        { original = new(null, null, "网易云登录已失效，请重新扫码"); }
        catch (Exception e) when (!ct.IsCancellationRequested && e is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException)
        { original = new(null, null, ReadFallback.Explain(e)); }
        ct.ThrowIfCancellationRequested();
        bool Valid() => stamp == sourceVersion && !ct.IsCancellationRequested;
        if (!refresh && (original.Url == null || original.Quality == AudioQuality.Standard) &&
            await ReadCached(t, ct) is { } cached && Valid()) return cached;
        if (!string.IsNullOrEmpty(original.Url) && Valid()) return OnlineMedia(t, original, listener, false);
        if (smartSource && match && Valid() && t.CloudSongId == 0 && !settings.SourceLocks.Contains(DevicePlaylistStore.Key(t)) &&
            t.DurationMs > 0 && !string.IsNullOrWhiteSpace(t.Name))
        {
            try
            {
                string query = $"{t.Name} {t.PrimaryArtistName}".Trim();
                var candidates = t.Source == MusicSource.QQ ? await net.SearchSongsAsync(query, 12, ct)
                    : await qq.SearchSongsAsync(query, 12, ct);
                foreach (var alt in RecordingMatcher.Rank(t, candidates))
                {
                    if (!smartSource || !Valid()) break;
                    var alternate = Capture(alt);
                    var candidate = await Provider(alt, ct, refresh);
                    if (smartSource && Valid() && !string.IsNullOrWhiteSpace(candidate.Url))
                        return OnlineMedia(alt, candidate, alternate, true);
                }
            }
            catch (Exception) when (!ct.IsCancellationRequested) { /* Retain the original failure. */ }
        }
        ct.ThrowIfCancellationRequested();
        if (!Valid()) throw new UserError("音源设置或账号已变化，请重新播放");
        throw new UserError(original.Error ?? "暂无可用音源，请检查登录状态和播放权限");
    }

    CancellationTokenSource? qualityLookup, autoAdvance;
    async Task<object> QualityDetails(string key)
    {
        var t = SongFor(key);
        qualityLookup?.Cancel();
        using var request = qualityLookup = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        try
        {
            if (t is { Source:MusicSource.Netease, Id:>0, CloudSongId:0, ReportedTiers:0, OfflineOnly:false })
            {
                try { (t.ReportedTiers,t.HiResSampleRate) = await net.GetSongTiersAsync(t.Id,request.Token); }
                catch (Exception e) when (e is HttpRequestException or OperationCanceledException or System.Text.Json.JsonException) { }
            }
            var tiers = Enum.GetValues<AudioQuality>().Select(q => t.Source == MusicSource.QQ ? qq.HasFileTier(t.ExternalId, q) :
                t.ReportedTiers == 0 ? (bool?)null : (t.ReportedTiers & (1 << (int)q)) != 0).ToArray();
            return new { key, tiers, t.HiResSampleRate, locked=settings.SourceLocks.Contains(DevicePlaylistStore.Key(t)),
                format = CurrentKey(player.CurrentTrack)==key && player.IsCurrentTrackLoaded ? player.DecodedFormat : "",
                vip=t.Source==MusicSource.QQ?qq.IsVip:net.CurrentUser.VipType>0, superVip=t.Source==MusicSource.QQ && qq.IsSuperVip };
        }
        finally { if(qualityLookup==request)qualityLookup=null; }
    }

    void CancelAdvance() { autoAdvance?.Cancel(); autoAdvance = null; }
    // Automatic transitions get a bounded search. A user-selected song never silently skips.
    async Task AdvanceAsync()
    {
        CancelAdvance();
        var before = player.CurrentTrack;
        var candidates = player.AutomaticCandidates();
        if (before == null || candidates.Count == 0) return;
        using var pending = autoAdvance = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var stamp = sourceVersion;
        bool Active() => pending == autoAdvance && before == player.CurrentTrack && stamp == sourceVersion;
        try
        {
            for (int i=0; i<candidates.Count && Active(); i++)
            {
                var t = candidates[i];
                Media next;
                try { next = await Resolve(t, pending.Token).WaitAsync(pending.Token); }
                catch (Exception) when (!pending.IsCancellationRequested) { continue; }
                if (!Active() || pending.IsCancellationRequested) { if(next.Temporary)ReleaseTemporary(next.Url);return; }
                autoAdvance = null;
                for (int k=0;k<i;k++) player.ConsumeSkippedNext(candidates[k]);
                if (i>0) Notice($"已跳过 {i} 首暂时无法播放的歌曲");
                await Play(t, ready:next);
                return;
            }
            if (Active()) Notice($"接下来的 {candidates.Count} 首歌都无法播放，已停止自动切歌");
        }
        catch (OperationCanceledException) { if (Active()) Notice("下一首加载超时，已停止自动切歌"); }
        catch (Exception) { if (Active()) Notice("无法自动切歌，请手动选歌"); }
        finally { if(autoAdvance==pending)autoAdvance=null; }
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
