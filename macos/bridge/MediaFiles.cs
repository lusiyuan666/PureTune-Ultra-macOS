using CloudLitePlayer.Models;
using CloudLitePlayer.Services;

internal sealed partial class Core
{
    readonly SongFileStore songFiles = new(AppPaths.DataDirectory);
    readonly SemaphoreSlim fileGate = new(1, 1);
    FreeSnapshotStore? snapshots;
    int mediaGeneration;
    CancellationTokenSource? transfer;
    string? transferStatus, lastTransfer;
    bool autoTransfer;
    readonly string snapshotDirectory = Path.Combine(AppPaths.DataDirectory, "FreeSnapshots");
    OfflineOwners CacheOwners() => new(net.OfflineOwner, OfflineOwners.Scope(MusicSource.QQ, qq.AccountId));
    string SnapshotOwner() => FreeSnapshotStore.ScopeOwner(MusicSource.Netease, Account(MusicSource.Netease));
    bool FreeAccount => net.CurrentUser is { IsLoggedIn: true, MembershipKnown: true, VipType: 0 };
    bool FreeEnabled => FreeAccount && settings.NeteaseFreeListenScope != FreeListenScope.Off;
    static void ProxyAlert() => Notice("代理连接失败，请检查系统代理。偏好设置中可选择只读请求直连重试。");
    void InitMedia()
    {
        ReadFallback.ProxyFailure += ProxyAlert;
        CleanupWma();
        OpenSnapshots();
    }
    void OpenSnapshots()
    {
        if (SessionFile.Key == null || snapshots != null) return;
        snapshots = new(snapshotDirectory, AppPaths.AudioTempDirectory);
    }
    void InvalidateMedia()
    {
        ++mediaGeneration;
        CancelAdvance();
        player.InvalidatePreload();
        preloaded = null; nextInfo = null;
        foreach (var key in tracks.Where(x => x.Value.OfflineOnly).Select(x => x.Key).ToArray()) tracks.Remove(key);
        Event("offlineChanged", null);
    }
    void MediaAccountChanged(MusicSource source)
    {
        transfer?.Cancel();
        if (source == MusicSource.Netease) ResetFree();
        InvalidateMedia();
        if (player.CurrentTrack is { } t && t.Source == source && (t.OfflineOnly || t.CloudSongId > 0 ||
            confirmed is { Cached: true } || resolving))
        {
            var position = Position;
            Cancel();
            player.StopImmediatelyForSwitch();
            resume = position;
            Confirm(t, null); Changed();
        }
    }
    void CleanupMedia()
    {
        ReadFallback.ProxyFailure -= ProxyAlert;
        qualityLookup?.Cancel(); transfer?.Cancel(); ResetFree();
        snapshots?.CleanupTemporaryFiles();
        snapshots?.Dispose();
    }

    static void ReleaseTemporary(string file)
    {
        if (!OwnWma(file) && (Path.GetDirectoryName(file) != AppPaths.AudioTempDirectory || !Path.GetFileName(file).StartsWith("pts-play-", StringComparison.Ordinal))) return;
        try { File.Delete(file); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }
    async Task<Media?> ReadCached(TrackItem song, CancellationToken ct)
    {
        if (settings.SongCacheLimitMb == 0 || song.Fee != 0 || !PublicSongFile.Supported(song)) return null;
        var owner = CacheOwners().For(song.Source);
        int generation = mediaGeneration;
        try
        {
            var file = await Task.Run(() => songFiles.FindAsync(song, ct, owner), ct);
            ct.ThrowIfCancellationRequested();
            if (file != null && generation == mediaGeneration && owner == CacheOwners().For(song.Source))
                return new(file, true, "本机缓存 · 标准", null, new(song.Source, AudioQuality.Standard, "本机缓存 · 标准", null, true));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException)
        { DiagnosticLogger.Warn("Offline", ex.GetType().Name); }
        return null;
    }
    async Task<Media> ResolveWithCache(TrackItem song, CancellationToken ct, bool match, bool refresh)
    {
        int generation = mediaGeneration;
        if ((!refresh || song.OfflineOnly) && song.CloudSongId == 0 && song.Source == MusicSource.Netease &&
            snapshots is { IsAvailable: true } store && SnapshotOwner() is { } owner && owner != "guest")
        {
            var file = await Task.Run(() => store.Materialize(song, owner, ct), ct);
            if (file != null)
            {
                if (ct.IsCancellationRequested || generation != mediaGeneration || owner != SnapshotOwner())
                {
                    ReleaseTemporary(file);
                    throw new OperationCanceledException(ct);
                }
                return new(file, true, "网易云 · 本机快照", null, new(song.Source, null, "网易云 · 本机快照", null, true), true);
            }
        }
        if (song.OfflineOnly || (!refresh && preference[(int)song.Source] == AudioQuality.Standard))
        {
            if (await ReadCached(song, ct) is { } cached) return cached;
            if (song.OfflineOnly) throw new UserError("缓存已失效或当前账号无权读取，请从原歌单播放");
        }
        return await ResolveOnline(song, ct, match, refresh);
    }

    async Task<object> OfflineList()
    {
        var owners = CacheOwners();
        var snapshotOwner = SnapshotOwner();
        var store = snapshots;
        var generation = mediaGeneration;
        bool enabled = settings.SongCacheLimitMb > 0;
        var rows = await Task.Run(() =>
        {
            var result = store?.ListOffline(new(snapshotOwner, "")) ?? [];
            if (enabled) result.AddRange(songFiles.ListOffline(owners));
            return result;
        });
        if (generation != mediaGeneration || owners != CacheOwners() || snapshotOwner != SnapshotOwner())
            throw new UserError("账号或缓存已变化，请刷新");
        return Songs(rows);
    }

    async Task<object> MediaStatus()
    {
        SongCacheUsage usage = default;
        bool busy = transfer != null;
        if (await fileGate.WaitAsync(0))
        {
            try { usage = await Task.Run(() => songFiles.Prune(settings.SongCacheLimitMb)); }
            finally { fileGate.Release(); }
        }
        return new
        {
            settings.SongCacheLimitMb,
            settings.FreeSnapshotLimitMb,
            settings.NeteaseAutoOfflineCache,
            settings.FreeSnapshotAuto,
            settings.ShowFreeListenCountdown,
            settings.NeteaseFreeListenScope,
            settings.DirectReadRetry,
            settings.RetryForSession,
            folder = Path.GetFileName(settings.DownloadFolder),
            buffer = Path.GetFileName(settings.BufferFolder),
            watch = Path.GetFileName(settings.WatchedFolder),
            watching = watcher != null,
            busy,
            transferStatus,
            lastTransfer,
            usage,
            snapshotUsage = snapshots?.Usage ?? default,
            snapshotAvailable = snapshots?.IsAvailable == true,
            freeAccount = FreeAccount,
            membership = !net.CurrentUser.IsLoggedIn ? "未登录网易云" : !net.CurrentUser.MembershipKnown ? "会员身份待确认" :
                net.CurrentUser.VipType > 0 ? "会员账号" : "非会员账号",
            free = FreeStatus()
        };
    }
    async Task<object?> MediaCommand(string op, Options a)
    {
        switch (op)
        {
            case "mediaStatus": return await MediaStatus();
            case "networkCheck": return await NetworkStatus();
            case "offlineList": return await OfflineList();
            case "cancelTransfer": transfer?.Cancel(); return true;
            case "clearOffline":
                if (transfer != null) throw new UserError("请先停止正在进行的缓存任务");
                InvalidateMedia();
                await fileGate.WaitAsync();
                try
                {
                    if (a.Flag)
                    {
                        if (snapshots is not { IsAvailable: true } store) throw new UserError(FreeSnapshotStore.UnavailableMessage);
                        await Task.Run(store.Clear);
                        autoOwner = null;
                    }
                    else await Task.Run(() => songFiles.Prune(0));
                    lastTransfer = null;
                }
                finally { fileGate.Release(); }
                return true;
            case "songFiles":
                if (a.Text is not ("cache" or "download" or "all" or "snapshots")) throw new UserError("请选择缓存方式");
                if (transfer != null) throw new UserError("已有下载或缓存任务正在进行");
                var songs = a.Keys.Length > 0 ? a.Keys.Distinct().Select(SongFor).ToArray() : a.Key != "" ? [SongFor(a.Key)] : player.Queue.ToArray();
                if (a.Text != "snapshots" && songs.Length == 0) throw new UserError("没有可以缓存的歌曲");
                if (a.Text == "download" && songs.Length != 1) throw new UserError("请逐首确认下载");
                if (a.Text == "snapshots" && (!FreeEnabled || snapshots?.IsAvailable != true))
                    throw new UserError("请先确认网易云收听状态和快照目录");
                if (a.Text is "cache" or "all" && settings.SongCacheLimitMb == 0 && !FreeEnabled)
                    throw new UserError("播放缓存已关闭，请先在偏好设置中开启");
                _ = Transfer(songs, a.Text, false);
                return true;
            case "listenDetails": return await CompareRecording(a);
            case "checkListening":
                if (!FreeEnabled) throw new UserError("仅已确认的网易云非会员账号可核对免费听歌");
                if ((a.Key != "" ? SongFor(a.Key) : player.CurrentTrack) is not { } t || !CanInspect(t))
                    throw new UserError("仅支持核对网易云在线曲目的原曲权限");
                if (!Eligible(t)) return await InspectOnce(t);
                ObserveFree(t, true); return true;
            case "originalReplay": return await ReplayOriginal(a.Key);
            case "listenCode": return ListeningCode();
            case "listenFocus": WakeProbe(); return true;
            case "mediaOption":
                switch (a.Key)
                {
                    case "retryForSession":
                        settings.RetryForSession = a.Flag && !settings.DirectReadRetry;
                        settings.Apply();
                        return await MediaStatus();
                    case "retry":
                        settings.RetryForSession = false;
                        settings.DirectReadRetry = a.Flag;
                        break;
                    case "scope" when a.Value is 0 or 1 or 2:
                        settings.NeteaseFreeListenScope = (FreeListenScope)(int)a.Value;
                        if (a.Value == 0) { ResetFree(); if (autoTransfer) transfer?.Cancel(); }
                        else if (player.CurrentTrack is { } now && Eligible(now)) ObserveFree(now);
                        Changed();
                        break;
                    case "countdown": settings.ShowFreeListenCountdown = a.Flag; break;
                    case "auto": settings.NeteaseAutoOfflineCache = a.Flag; break;
                    case "snapshots": settings.FreeSnapshotAuto = a.Flag; if (!a.Flag && autoTransfer) transfer?.Cancel(); break;
                    case "limit" when a.Value is 0 or >= 256 and <= 102400:
                    case "snapshotLimit" when a.Value is >= 256 and <= 102400:
                        if (transfer != null) throw new UserError("请在缓存任务结束后再调整容量");
                        if (a.Key == "limit") settings.SongCacheLimitMb = (int)a.Value;
                        else settings.FreeSnapshotLimitMb = (int)a.Value;
                        settings.Save();
                        InvalidateMedia();
                        if (a.Key == "snapshotLimit" && snapshots is { IsAvailable: true } storage)
                            await Task.Run(() => storage.PruneAsync(settings.FreeSnapshotLimitMb));
                        break;
                    default: throw new UserError("请检查选项和容量范围");
                }
                settings.Save(); return await MediaStatus();
            // The folder arguments are supplied exclusively by native file pickers.
            case "mediaFolder":
                if (a.Text.Length != 0 && (!Directory.Exists(a.Text) || !Path.IsPathFullyQualified(a.Text))) throw new UserError("请选择有效的目录");
                if (a.Key == "download") settings.DownloadFolder = a.Text == "" ? "" : songFiles.DownloadFolder(a.Text);
                else if (a.Key == "buffer") settings.BufferFolder = a.Text;
                else if (a.Key == "watch") await SetWatch(a.Text);
                else throw new UserError("未知目录");
                settings.Save(); return true;
            case "openDownloads":
                var folder = songFiles.DownloadFolder(settings.DownloadFolder);
                Directory.CreateDirectory(folder);
                return folder;
            default: throw new UserError("未知操作");
        }
    }
}
